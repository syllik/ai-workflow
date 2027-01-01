import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { parse, stringify } from 'yaml';
import { validateManifest } from '../workspace/manifest.mjs';
import { markerState, renderAgentsBlock, renderClaudeBlock, renderContextScaffold, renderProjectIndex, replaceManagedBlock } from '../workspace/render.mjs';
import { makePlan, readCheck, runPlan } from './apply.mjs';
import { compare, describeLine } from './compare.mjs';
import { urlOf } from './git.mjs';
import { RULESET_NAME } from './github.mjs';
import { settingsFor, validateStandard } from './settings.mjs';

const HOLDER = 'Syllik';
const RESERVED = 'all rights reserved';
const LICENSES = { MIT: 'mit', 'Apache-2.0': 'apache-2.0', 'CC-BY-4.0': 'cc-by-4.0', [RESERVED]: null };
const RECORD_FILES = ['workspace.yaml', 'standard.yaml', 'projects/index.md'];
// The owner does not name a group; he may change it in the pull request.
const GROUP = 'projects';
// What the template must have, with the managed block of the file.
const TEMPLATE_FILES = { 'AGENTS.md': 'agents-routing', 'CLAUDE.md': 'claude-routing', '.github/workflows/ci.yml': null };

// The words of the owner -> what will be created. Throws before any call when something is missing or wrong.
export function readRequest(options, standard, manifest) {
  const missing = ['name', 'description', 'visibility', 'license'].filter((key) => !options[key]?.trim());
  if (missing.length > 0) throw new Error(`Missing: ${missing.map((key) => `--${key}`).join(', ')}. Ask the owner; nothing was created.`);
  const { name, description, visibility, license } = options;
  const repository = `${standard.owner}/${name}`;
  if (!/^[A-Za-z0-9._-]{1,100}$/u.test(name) || name === '.' || name === '..') throw new Error('--name: only letters, digits, ".", "_" and "-", up to 100');
  if (!['public', 'private'].includes(visibility)) throw new Error('--visibility: public or private');
  if (!Object.hasOwn(LICENSES, license)) throw new Error(`--license: ${Object.keys(LICENSES).join(', ')}`);
  if (/\p{Cc}/u.test(description) || description !== description.trim()) throw new Error('--description: one line');
  if (description.length > standard.limits.description) throw new Error(`--description: longer than ${standard.limits.description}`);
  if (standard.skip.includes(repository)) throw new Error(`${repository}: in \`skip\` of standard.yaml`);
  const isPrivate = visibility === 'private';
  if (isPrivate) {
    if (options.topics || options.homepage) throw new Error('--topics and --homepage: only for a public repository');
    return { repository, name, description, isPrivate, license, standard };
  }
  const project = manifest.projects.find((entry) => entry.repository === repository);
  if (project?.access === 'read-only') throw new Error(`${repository}: read-only in workspace.yaml`);
  const record = {
    repository,
    description,
    homepage: options.homepage ?? '',
    topics: options.topics?.split(',').map((topic) => topic.trim()) ?? [],
    overrides: standard.repositories.find((entry) => entry.repository === repository)?.overrides ?? {}
  };
  const others = standard.repositories.filter((entry) => entry.repository !== repository);
  return { repository, name, description, isPrivate, license, record, standard: validateStandard({ ...standard, repositories: [...others, record] }) };
}

const blobId = (text) => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex');
const sameFiles = (left, right) => left.size === right.size && [...left].every(([file, id]) => right.get(file) === id);

// Adds one item to the list `key`, the last one of the file. The rest of the file, comments too, stays as it is.
function appendItem(text, key, item) {
  const value = parse(text);
  const block = stringify([item], { lineWidth: 0 }).trimEnd().replaceAll(/^/gmu, '  ');
  const next = `${text.trimEnd()}\n${block}\n`;
  if (!isDeepStrictEqual(parse(next), { ...value, [key]: [...value[key], item] })) throw new Error(`${key}: is not the last list of the file`);
  return next;
}

// The three files of ai-workflow with the record of a public project.
export function recordFiles({ workspace, standard }, { repository, name, record }) {
  const project = {
    id: repository, repository, localPath: repository, group: GROUP, access: 'managed', status: 'active', integrationBranch: 'master', contextPath: '.ai/context.md'
  };
  const has = (list) => list.some((entry) => entry.repository === repository);
  const files = {
    'workspace.yaml': has(parse(workspace).projects) ? workspace : appendItem(workspace, 'projects', project),
    'standard.yaml': has(parse(standard).repositories) ? standard : appendItem(standard, 'repositories', record)
  };
  const manifest = parse(files['workspace.yaml']);
  const { valid, findings } = validateManifest(manifest);
  if (!valid) throw new Error(`workspace.yaml with ${name}: ${JSON.stringify(findings)}`);
  validateStandard(parse(files['standard.yaml']));
  return { ...files, 'projects/index.md': renderProjectIndex(manifest) };
}

// Creates one repository, or goes on where the same command stopped. Each step looks at GitHub first. Nothing is deleted.
// `git` may push only `master` of the new repository, `recordGit` only the branch with its record in ai-workflow.
export async function create(request, { github, git, recordGit, manifest, confirmed, out, sleep = delay, home = homedir() }) {
  const { repository, name, description, isPrivate, license, record, standard } = request;
  const { owner } = standard;
  const template = `${owner}/repository-template`;
  const base = `repos/${repository}`;
  const folder = path.join(manifest.canonicalRoot.replace(/^~/u, home), owner, name);
  const visibility = isPrivate ? 'private' : 'public';
  const settings = settingsFor(standard, repository, isPrivate);
  const get = (suffix) => github.request('GET', `${base}${suffix}`);
  const stop = (reason) => { throw new Error(`${repository}: ${reason}`); };

  async function readRepository() {
    try {
      return await get('');
    } catch (error) {
      if (error.status === 404) return null;
      throw error;
    }
  }

  // Stops on a repository that this command did not make. The visibility is read here before every push and before the record.
  async function readOwn() {
    const repo = await readRepository();
    if (repo === null) return null;
    if (repo.private !== isPrivate) stop(`is ${repo.private ? 'private' : 'public'} on GitHub, not ${visibility}; stopped, nothing more was sent`);
    if (repo.full_name !== repository || repo.archived || repo.fork || repo.template_repository?.full_name !== template || repo.description !== description) {
      stop('exists and was not made by this command');
    }
    if (repo.default_branch !== 'master') stop(`the default branch is ${repo.default_branch}, not master`);
    return repo;
  }

  async function readTree(source, commit) {
    const { truncated, tree } = await github.request('GET', `repos/${source}/git/trees/${commit}?recursive=1`);
    if (truncated) stop('GitHub did not return the full list of files');
    return new Map(tree.filter(({ type }) => type !== 'tree').map((entry) => [entry.path, `${entry.mode} ${entry.sha}`]));
  }

  const readText = async (url) => Buffer.from((await github.request('GET', url)).content, 'base64').toString('utf8');

  async function checkTemplate() {
    const files = await readTree(template, 'HEAD');
    for (const [file, block] of Object.entries(TEMPLATE_FILES)) {
      if (!files.has(file)) stop(`${template} has no ${file}`);
      if (block && markerState(await readText(`repos/${template}/contents/${file}`), block).kind !== 'valid') stop(`${template} has no managed block in ${file}`);
    }
  }

  async function bootstrapFiles(first) {
    const textOf = (file) => readText(`${base}/contents/${file}?ref=${first.sha}`);
    const year = first.commit.committer.date.slice(0, 4);
    const notice = `Copyright (c) ${year} ${HOLDER}`;
    const key = LICENSES[license];
    const text = key
      ? (await github.request('GET', `licenses/${key}`)).body.replace('[year]', year).replace('[fullname]', HOLDER)
      : `${notice}. All rights reserved.\n\nNobody may use, copy, change or share this work without written permission of the owner.\n`;
    const facts = [
      'Status: `active`. Access: managed. Integration branch: `master`.',
      '',
      `License: ${license}, chosen by the owner before the repository was created.`
    ].join('\n');
    return {
      'README.md': `# ${name}\n\n${description}\n\n## Status\n\nIn development.\n\n## License\n\n[${license}](LICENSE). ${notice}.\n`,
      LICENSE: text,
      'AGENTS.md': replaceManagedBlock(await textOf('AGENTS.md'), 'agents-routing', renderAgentsBlock(manifest)),
      'CLAUDE.md': replaceManagedBlock(await textOf('CLAUDE.md'), 'claude-routing', renderClaudeBlock()),
      '.ai/context.md': renderContextScaffold({ repository })
        .replace('## Purpose\n', () => `## Purpose\n\n${description}\n`)
        .replace('## Current state\n', () => `## Current state\n\n${facts}\n`)
    };
  }

  // null: GitHub still copies the template. Otherwise the first commit, the files of the bootstrap and whether it is pushed.
  async function readHistory() {
    let commits;
    try {
      commits = await get('/commits?per_page=100');
    } catch (error) {
      if (error.status === 409 || error.status === 404) return null; // still empty
      throw error;
    }
    if (commits.length === 0) return null;
    if (commits.length === 100) stop('has 100 commits or more; this command is only for a new repository');
    const [second, first] = [commits.at(-2), commits.at(-1)];
    const known = await github.request('GET', `repos/${template}/commits?per_page=100`);
    if (first.parents.length > 0 || !known.some(({ commit }) => commit.tree.sha === first.commit.tree.sha)) stop('the first commit is not the one of the template');
    const files = await bootstrapFiles(first);
    const expected = await readTree(repository, first.sha);
    for (const [file, text] of Object.entries(files)) expected.set(file, `100644 ${blobId(text)}`);
    if (second && !(second.parents.length === 1 && second.parents[0].sha === first.sha && sameFiles(await readTree(repository, second.sha), expected))) {
      stop('the second commit is not the one of this command');
    }
    return { first, files, expected, pushed: Boolean(second) };
  }

  async function pushBootstrap({ first, files, expected }) {
    const head = (await git(folder, 'rev-parse', 'HEAD')).trim();
    const changed = (await git(folder, 'status', '--porcelain', '-z', '--untracked-files=all')).split('\0').filter(Boolean).map((line) => line.slice(3));
    const foreign = changed.filter((file) => !Object.hasOwn(files, file) || !existsSync(path.join(folder, file)) || readFileSync(path.join(folder, file), 'utf8') !== files[file]);
    if (foreign.length > 0) stop(`${folder} has changes of somebody else: ${foreign.join(', ')}`);
    if (head === first.sha) {
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
        writeFileSync(path.join(folder, file), text);
      }
      await git(folder, 'add', '--', ...Object.keys(files));
      await git(folder, 'commit', '--message', `chore: start ${name}`);
    }
    const committed = new Map((await git(folder, 'ls-tree', '-r', '-z', 'HEAD')).split('\0').filter(Boolean).map((line) => {
      const [, mode, id, file] = /^(\d+) \w+ ([0-9a-f]+)\t(.*)$/su.exec(line);
      return [file, `${mode} ${id}`];
    }));
    if ((await git(folder, 'rev-parse', 'HEAD^')).trim() !== first.sha || !sameFiles(committed, expected)) stop(`${folder} has a commit that is not the one of this command`);
    await readOwn();
    await git(folder, 'push', urlOf(repository), 'HEAD:refs/heads/master');
  }

  async function waitForCheck(check) {
    for (let attempt = 0; ; attempt += 1) {
      const { state } = await readCheck(github, repository, check);
      if (state === 'green' || state === 'failed' || attempt === 40) return state;
      await sleep(15_000);
    }
  }

  async function registerProject() {
    const central = `${owner}/ai-workflow`;
    const branch = `chore/register-${name}`;
    await readOwn(); // the owner may have made it private while CI ran
    const [pull] = await github.request('GET', `repos/${central}/pulls?state=all&per_page=100&head=${owner}:${branch}`);
    if (pull) return pull.merged_at ? null : `${pull.state === 'open' ? 'merge' : 'closed without a merge, decide about'} ${pull.html_url}`;
    const temporary = mkdtempSync(path.join(tmpdir(), 'repository-record-'));
    try {
      await recordGit(null, 'clone', '--', urlOf(central), temporary);
      const read = (file) => readFileSync(path.join(temporary, file), 'utf8');
      const files = recordFiles({ workspace: read('workspace.yaml'), standard: read('standard.yaml') }, request);
      if (RECORD_FILES.every((file) => files[file] === read(file))) return null;
      if ((await recordGit(temporary, 'branch', '--remotes', '--list', `origin/${branch}`)).trim()) {
        const changed = (await recordGit(temporary, 'diff', '--name-only', `origin/master...origin/${branch}`)).trim().split('\n');
        const list = async (file, key) => parse(await recordGit(temporary, 'show', `origin/${branch}:${file}`))[key].find((entry) => entry.repository === repository);
        const own = isDeepStrictEqual(await list('standard.yaml', 'repositories'), record) && (await list('workspace.yaml', 'projects'))?.status === 'active';
        if (!own || changed.some((file) => !RECORD_FILES.includes(file))) stop(`the branch ${branch} of ${central} is not the one of this command`);
      } else {
        await recordGit(temporary, 'switch', '--create', branch);
        for (const file of RECORD_FILES) writeFileSync(path.join(temporary, file), files[file]);
        await recordGit(temporary, 'add', '--', ...RECORD_FILES);
        await recordGit(temporary, 'commit', '--message', `chore: register ${name}`);
        await readOwn();
        await recordGit(temporary, 'push', urlOf(central), `HEAD:refs/heads/${branch}`);
      }
      await readOwn();
      const { html_url: url } = await github.write('POST', `repos/${central}/pulls`, {
        title: `chore: register ${name}`,
        head: branch,
        base: 'master',
        body: `Adds https://github.com/${repository} to the list of projects and its texts to \`standard.yaml\`.`
      });
      return `merge ${url}`;
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }

  // 1. Only reads.
  const { login } = await github.request('GET', 'user');
  if (login !== owner) stop(`gh is logged in as ${login}, not ${owner}`);
  const source = await github.request('GET', `repos/${template}`);
  if (!source.is_template || source.default_branch !== 'master') stop(`${template} is not a template with the default branch master`);
  await checkTemplate();
  const existing = await readOwn();
  let history = existing && await readHistory();
  const cloned = existsSync(folder);
  if (cloned && (!existing || (await git(folder, 'config', '--get', 'remote.origin.url')).trim() !== urlOf(repository))) stop(`${folder} is taken`);
  const done = (value) => (value ? ' (done)' : '');
  const steps = [
    `${visibility} repository ${repository} from ${template}${done(existing)}`,
    `clone to ${folder}${done(cloned)}`,
    `one direct push of the start commit: README, license (${license}), routing, status active${done(history?.pushed)}`,
    `${isPrivate ? '' : 'branch rule, '}settings, labels${isPrivate ? '' : ', texts'} and security of standard.yaml`,
    `wait for the check of CI${isPrivate ? '' : ' and make it required'}`,
    ...(isPrivate ? [] : ['one pull request in ai-workflow with the record of the project']),
    'check'
  ];
  out(`purpose: ${description}`);
  if (record) out(`homepage: ${record.homepage || 'none'}; topics: ${record.topics.join(', ') || 'none'}`);
  steps.forEach((step, index) => out(`${index + 1}. ${step}`));
  if (!confirmed) {
    out('Nothing was written. With --yes the command does these steps.');
    return 0;
  }

  // 2. The repository, and the template commit in it.
  if (!existing) {
    await github.write('POST', `repos/${template}/generate`, { owner, name, description, private: isPrivate, include_all_branches: false });
    out('done: repository');
  }
  for (let attempt = 0; !history; attempt += 1) {
    if (attempt === 12) stop('GitHub did not copy the template in one minute; repeat the command');
    if (attempt > 0) await sleep(5000);
    history = await readOwn() && await readHistory();
  }

  // 3 and 4. The clone and the only direct push.
  if (!cloned) {
    mkdirSync(path.dirname(folder), { recursive: true });
    await git(null, 'clone', '--', urlOf(repository), folder);
  }
  if (!history.pushed) {
    await pushBootstrap(history);
    out('done: start commit');
  }

  // 5 and 6. The same code as `apply`; the required check comes when it is green.
  const applyStandard = async () => runPlan(await makePlan({ github, repository, settings, manifest }), github, out, sleep);
  await applyStandard();
  const check = isPrivate ? standard.defaults.publicOnly.branchRules.requiredCheck : settings.publicOnly?.branchRules?.requiredCheck;
  if (check) {
    const state = await waitForCheck(check);
    out(`check ${check}: ${state}`);
    if (!isPrivate) {
      if (state !== 'green') stop(`the check ${check} is ${state} on master. It is made required only when green: repair it and repeat the command`);
      await applyStandard();
    }
  }

  // 7 and 8. The record of a public project, and what is left.
  const left = isPrivate ? null : await registerProject();
  const lines = compare(await github.readState(repository, RULESET_NAME), settings, manifest).filter(({ result }) => result !== 'ok');
  lines.forEach((line) => out(describeLine(line)));
  out(`${repository} is ready: https://github.com/${repository}, ${folder}`);
  if (left) out(`for the owner: ${left}`);
  return lines.some(({ result }) => result === 'differs') ? 1 : 0;
}
