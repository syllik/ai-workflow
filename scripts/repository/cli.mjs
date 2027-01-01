#!/usr/bin/env node

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MANIFEST_PATH, loadManifest } from '../workspace/manifest.mjs';
import { makePlan, printPlan, runPlan } from './apply.mjs';
import { compare, describeLine, PICTURE } from './compare.mjs';
import { create, readRequest } from './create.mjs';
import { createGit } from './git.mjs';
import { createGitHub, createWriter, RULESET_NAME } from './github.mjs';
import { DEFAULT_STANDARD_PATH, loadStandard, settingsFor } from './settings.mjs';

const USAGE = `Usage: node scripts/repository/cli.mjs <command>
  check [--repository <owner>/<name>] [--standard <path>]
  apply --repository <owner>/<name> [--yes <plan number>]
  create --name <name> --description <purpose> --visibility public|private --license <license> [--topics <a,b>] [--homepage <url>] [--yes]`;
const RESULTS = ['ok', 'differs', 'stricter', 'not available', 'by hand'];
const OPTIONS = {
  check: ['repository', 'standard'],
  apply: ['repository', 'yes'],
  create: ['name', 'description', 'visibility', 'license', 'topics', 'homepage', 'yes']
};

function parseArgs([command, ...args]) {
  const options = {};
  if (!Object.hasOwn(OPTIONS, command ?? '')) throw new Error(USAGE);
  while (args.length > 0) {
    const word = args.shift();
    const name = word.slice(2);
    if (!word.startsWith('--') || !OPTIONS[command].includes(name) || Object.hasOwn(options, name)) throw new Error(USAGE);
    if (command === 'create' && name === 'yes') options.yes = true;
    else {
      options[name] = args.shift();
      if (!options[name] || options[name].startsWith('--')) throw new Error(USAGE);
    }
  }
  if (command === 'apply' && !options.repository) throw new Error(USAGE);
  return { command, options };
}

async function listRepositories(github, standard, only) {
  const repositories = (await github.list(standard.owner)).filter((name) => !standard.skip.includes(name)).sort();
  if (!only) return repositories;
  if (!repositories.includes(only)) throw new Error(`${only}: not found, archived, a fork or in \`skip\``);
  return [only];
}

// Names of private repositories go to the screen only: this command writes no file.
async function runCheck(options, { standard, manifest, github, out, err }) {
  const repositories = await listRepositories(github, standard, options.repository);
  const totals = Object.fromEntries(RESULTS.map((result) => [result, 0]));
  const pictures = [];
  let failed = false;
  for (const repository of repositories) {
    try {
      const state = await github.readState(repository, RULESET_NAME);
      const lines = compare(state, settingsFor(standard, repository, state.repo.private), manifest);
      for (const { result } of lines) totals[result] += 1;
      if (lines.some(({ key }) => key === PICTURE)) pictures.push(repository);
      const shown = lines.filter(({ key, result }) => result !== 'ok' && key !== PICTURE);
      if (shown.length > 0) [repository, ...shown.map((line) => `  ${describeLine(line)}`)].forEach((text) => out(text));
    } catch (error) {
      failed = true;
      err(`${repository}: ${error.message}`);
    }
  }
  if (pictures.length > 0) out(`by hand: ${PICTURE} (GitHub has no API for it): ${pictures.join(', ')}`);
  out(`${repositories.length} ${repositories.length === 1 ? 'repository' : 'repositories'}: ${RESULTS.map((result) => `${totals[result]} ${result}`).join(', ')}`);
  if (failed) return 2;
  return totals.differs > 0 ? 1 : 0;
}

async function runApply({ repository, yes }, { standard, manifest, gh, out, sleep }) {
  if (repository.split('/')[0] !== standard.owner) throw new Error(`${repository}: not a repository of ${standard.owner}`);
  if (manifest.projects.some((entry) => entry.repository === repository && entry.access === 'read-only')) throw new Error(`${repository}: read-only in workspace.yaml`);
  const github = createWriter(gh, { repository });
  const { login } = await github.request('GET', 'user');
  if (login !== standard.owner) throw new Error(`gh is logged in as ${login}, not ${standard.owner}`);
  await listRepositories(github, standard, repository);
  const plan = async () => {
    const repo = await github.request('GET', `repos/${repository}`);
    return makePlan({ github, repository, settings: settingsFor(standard, repository, repo.private), manifest });
  };
  const current = await plan();
  const differs = ({ lines }) => (lines.some(({ result }) => result === 'differs') ? 1 : 0);
  printPlan(current, out);
  if (yes === undefined) {
    if (current.writes.length > 0) out(`Nothing was written. After the owner's yes: apply --repository ${repository} --yes ${current.number}`);
    return differs(current);
  }
  if (yes !== current.number) throw new Error(`The plan is ${current.number} now, not ${yes}. Nothing was written; show the new plan to the owner.`);
  await runPlan(current, github, out, sleep);
  const after = await plan();
  after.lines.filter(({ result }) => result === 'differs').forEach((line) => out(`left: ${describeLine(line)}`));
  return differs(after);
}

function runCreate({ yes, ...options }, { standard, manifest, gh, git, out, sleep, home }) {
  const request = readRequest(options, standard, manifest);
  return create(request, {
    github: createWriter(gh, { repository: request.repository, create: true, record: !request.isPrivate }),
    git: createGit(git, 'master', request.repository),
    recordGit: request.isPrivate ? null : createGit(git, `chore/register-${request.name}`, `${standard.owner}/ai-workflow`),
    manifest,
    confirmed: yes === true,
    out,
    sleep,
    home
  });
}

// `gh`, `git`, `sleep`, `home` and `standard` are replaced in the tests.
export async function run(args, { gh, git, sleep, home, standard, github = createGitHub(gh), out = console.log, err = console.error } = {}) {
  try {
    const { command, options } = parseArgs(args);
    const context = {
      standard: standard ?? loadStandard(options.standard ?? DEFAULT_STANDARD_PATH), manifest: loadManifest(DEFAULT_MANIFEST_PATH), gh, git, sleep, home, out, err
    };
    if (command === 'check') return await runCheck(options, { ...context, github });
    if (command === 'apply') return await runApply(options, context);
    return await runCreate(options, context);
  } catch (error) {
    err(error.message);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await run(process.argv.slice(2));
