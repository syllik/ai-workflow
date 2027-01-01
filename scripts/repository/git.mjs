import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const URL = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\.git$/u;
const FILE = /^(?!-)[A-Za-z0-9._/-]+$/u;
const BRANCH = /^chore\/register-[A-Za-z0-9._-]{1,100}$/u;

export const urlOf = (repository) => `https://github.com/${repository}.git`;

async function runGit(args) {
  const { stdout } = await promisify(execFile)('git', args, { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return stdout;
}

// The only place that calls `git`. `branch` of `repository` is all that may be pushed, and only to its exact URL,
// because `origin` may have another push address. There is no force and no delete.
export function createGit(exec = runGit, branch = null, repository = null) {
  const inFolder = {
    config: ([key, name, ...rest]) => key === '--get' && name === 'remote.origin.url' && rest.length === 0,
    status: (rest) => rest.join(' ') === '--porcelain -z --untracked-files=all',
    'rev-parse': (rest) => ['HEAD', 'HEAD^'].includes(rest.join(' ')),
    'ls-tree': (rest) => rest.join(' ') === '-r -z HEAD',
    branch: (rest) => rest.join(' ') === `--remotes --list origin/${branch}`,
    switch: ([option, name, ...rest]) => option === '--create' && name === branch && BRANCH.test(name) && rest.length === 0,
    show: ([object, ...rest]) => object.startsWith(`origin/${branch}:`) && FILE.test(object.split(':')[1]) && rest.length === 0,
    diff: (rest) => rest.join(' ') === `--name-only origin/master...origin/${branch}`,
    add: ([separator, ...files]) => separator === '--' && files.length > 0 && files.every((file) => FILE.test(file)),
    commit: ([option, message, ...rest]) => option === '--message' && Boolean(message) && rest.length === 0,
    push: (rest) => (branch === 'master' || BRANCH.test(branch)) && rest.join(' ') === `${urlOf(repository)} HEAD:refs/heads/${branch}`
  };

  return async function git(folder, command, ...rest) {
    const allowed = folder === null
      ? command === 'clone' && rest.length === 3 && rest[0] === '--' && URL.test(rest[1])
      : Object.hasOwn(inFolder, command) && inFolder[command](rest);
    if (!allowed) throw new Error(`Call not allowed: git ${command} ${rest.join(' ')}`);
    try {
      return await exec([...(folder === null ? [] : ['-C', folder]), command, ...rest]);
    } catch (error) {
      throw new Error(`git ${command}: ${String(error.stderr || error.message).trim()}`);
    }
  };
}
