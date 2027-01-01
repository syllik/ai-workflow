import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

export const DEFAULT_STANDARD_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../standard.yaml');

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isBoolean = (value) => typeof value === 'boolean';
const isText = (value) => typeof value === 'string' && value.length > 0;
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isTopics = (value) => Array.isArray(value) && value.every((topic) => /^[a-z0-9][a-z0-9-]{0,49}$/u.test(topic));
const oneOf = (...values) => (value) => values.includes(value);
const inOwner = (owner) => (value) => {
  const [first, name, ...rest] = String(value).split('/');
  return first === owner && rest.length === 0 && /^[A-Za-z0-9._-]{1,100}$/u.test(name) && name !== '.' && name !== '..';
};

// A shape is a function that checks a value, an object with a shape for each key, or [shape] for a list.
const DEFAULTS = {
  defaultBranch: isText,
  merge: {
    squash: isBoolean,
    mergeCommit: isBoolean,
    rebase: isBoolean,
    squashTitle: oneOf('PR_TITLE', 'COMMIT_OR_PR_TITLE'),
    squashMessage: oneOf('PR_BODY', 'COMMIT_MESSAGES', 'BLANK'),
    deleteBranchOnMerge: isBoolean,
    autoMerge: isBoolean
  },
  features: { issues: isBoolean, wiki: isBoolean, projects: isBoolean, discussions: isBoolean },
  actions: { defaultToken: oneOf('read', 'write'), canApprovePullRequests: isBoolean, pinToCommit: isBoolean },
  labels: [{ name: isText, color: (value) => /^[0-9a-f]{6}$/u.test(value), description: isText }],
  publicOnly: {
    branchRules: {
      pullRequestRequired: isBoolean,
      approvals: isCount,
      resolvedThreadsRequired: isBoolean,
      requiredCheck: isText,
      upToDateBranchRequired: isBoolean,
      linearHistory: isBoolean,
      forcePush: isBoolean,
      deletion: isBoolean,
      bypass: (value) => Array.isArray(value) && value.length === 0
    },
    security: { secretScanning: isBoolean, pushProtection: isBoolean, privateVulnerabilityReports: isBoolean }
  },
  security: { dependabotAlerts: isBoolean, dependabotUpdates: isBoolean }
};

// `partial` is for `overrides`: a key may be absent, and null switches it off.
function checkShape(value, shape, where, partial = false) {
  if (partial && value === null) return;
  if (typeof shape === 'function') {
    if (!shape(value)) throw new Error(`${where}: wrong value`);
  } else if (Array.isArray(shape)) {
    if (!Array.isArray(value)) throw new Error(`${where}: must be a list`);
    value.forEach((item, index) => checkShape(item, shape[0], `${where}[${index}]`));
  } else {
    if (!isObject(value)) throw new Error(`${where}: must be an object`);
    for (const key of Object.keys(value)) if (!Object.hasOwn(shape, key)) throw new Error(`${where}.${key}: unknown key`);
    for (const key of Object.keys(shape)) {
      if (Object.hasOwn(value, key)) checkShape(value[key], shape[key], `${where}.${key}`, partial);
      else if (!partial) throw new Error(`${where}.${key}: missing`);
    }
  }
}

export function validateStandard(standard) {
  const isRepository = inOwner(standard?.owner);
  checkShape(standard, {
    schemaVersion: oneOf(1),
    owner: (value) => /^[A-Za-z0-9][A-Za-z0-9-]*$/u.test(value),
    defaults: DEFAULTS,
    limits: { description: isCount, topics: { min: isCount, max: isCount } },
    skip: [isRepository],
    repositories: [{
      repository: isRepository,
      description: isText,
      homepage: (value) => value === '' || /^https:\/\/\S+$/u.test(value),
      topics: isTopics,
      overrides: isObject
    }]
  }, 'standard');
  const { limits } = standard;
  const seen = new Set();
  standard.repositories.forEach((record, index) => {
    const where = `standard.repositories[${index}]`;
    checkShape(record.overrides, DEFAULTS, `${where}.overrides`, true);
    if (seen.has(record.repository)) throw new Error(`${where}.repository: listed twice`);
    seen.add(record.repository);
    if (record.description.length > limits.description) throw new Error(`${where}.description: longer than ${limits.description}`);
    const count = record.topics.length;
    if (count > 0 && (count < limits.topics.min || count > limits.topics.max)) {
      throw new Error(`${where}.topics: must be ${limits.topics.min} to ${limits.topics.max}`);
    }
  });
  return standard;
}

export function loadStandard(file) {
  return validateStandard(parse(readFileSync(file, 'utf8')));
}

function merge(base, overrides) {
  if (!isObject(base) || !isObject(overrides)) return overrides;
  const merged = { ...base };
  for (const [key, value] of Object.entries(overrides)) merged[key] = merge(base[key], value);
  return merged;
}

export function settingsFor(standard, repository, isPrivate) {
  const record = standard.repositories.find((entry) => entry.repository === repository);
  const settings = merge(standard.defaults, record?.overrides ?? {});
  if (isPrivate) return { ...settings, publicOnly: null, texts: null };
  if (settings.publicOnly?.branchRules?.requiredCheck === null) {
    settings.publicOnly = merge(settings.publicOnly, { branchRules: { upToDateBranchRequired: null } });
  }
  const texts = record ? { description: record.description, homepage: record.homepage, topics: record.topics } : null;
  return { ...settings, texts };
}
