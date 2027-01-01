#!/usr/bin/env node

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MANIFEST_PATH, loadManifest } from '../workspace/manifest.mjs';
import { compare, PICTURE, RULESET_NAME } from './compare.mjs';
import { createGitHub } from './github.mjs';
import { DEFAULT_STANDARD_PATH, loadStandard, settingsFor } from './settings.mjs';

const USAGE = 'Usage: node scripts/repository/cli.mjs check [--repository <owner>/<name>] [--standard <path>]';
const RESULTS = ['ok', 'differs', 'stricter', 'not available', 'by hand'];

function parseArgs([command, ...args]) {
  const options = {};
  if (command !== 'check') throw new Error(USAGE);
  for (let index = 0; index < args.length; index += 2) {
    const name = { '--repository': 'repository', '--standard': 'standard' }[args[index]];
    const value = args[index + 1];
    if (!name || options[name] || !value || value.startsWith('--')) throw new Error(USAGE);
    options[name] = value;
  }
  return options;
}

const show = (value) => (typeof value === 'string' && /^[\w ./-]+$/u.test(value) ? value : JSON.stringify(value) ?? 'not visible');

function describeLine({ key, result, live, expected }) {
  return `  ${result}: ${key}${expected === undefined ? '' : ` is ${show(live)}, expected ${show(expected)}`}`;
}

// Names of private repositories go to the screen only: this command writes no file.
export async function run(args, { github = createGitHub(), out = console.log, err = console.error } = {}) {
  let standard;
  let manifest;
  let repositories;
  try {
    const options = parseArgs(args);
    standard = loadStandard(options.standard ?? DEFAULT_STANDARD_PATH);
    manifest = loadManifest(DEFAULT_MANIFEST_PATH);
    repositories = (await github.list(standard.owner)).filter((name) => !standard.skip.includes(name)).sort();
    if (options.repository) {
      if (!repositories.includes(options.repository)) throw new Error(`${options.repository}: not found, archived, a fork or in \`skip\``);
      repositories = [options.repository];
    }
  } catch (error) {
    err(error.message);
    return 2;
  }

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
      if (shown.length > 0) [repository, ...shown.map(describeLine)].forEach((text) => out(text));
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

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await run(process.argv.slice(2));
