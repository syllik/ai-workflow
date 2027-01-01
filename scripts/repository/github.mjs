import { execFile } from 'node:child_process';

export const NOT_AVAILABLE = 'not available';
export const RULESET_NAME = 'master protect';

const REPOSITORY = String.raw`repos/[A-Za-z0-9-]+/(?!\.{1,2}(?:/|$))[A-Za-z0-9._-]{1,100}`;
const SHA = '[0-9a-f]{40}';
const repositoryPath = (path) => new RegExp(`^${REPOSITORY}${path}$`, 'u');
const READ_PATHS = [
  '',
  '/actions/permissions',
  '/actions/permissions/workflow',
  String.raw`/labels\?per_page=100`,
  String.raw`/rulesets\?per_page=100`,
  '/rulesets/[0-9]+',
  '/private-vulnerability-reporting',
  '/vulnerability-alerts',
  '/automated-security-fixes',
  String.raw`/git/trees/HEAD\?recursive=1`,
  String.raw`/contents/(?:AGENTS|CLAUDE)\.md`
].map(repositoryPath);
// What `apply` and `create` read in addition.
const MORE_READ_PATHS = [
  /^user$/u,
  /^licenses\/(?:mit|apache-2\.0|cc-by-4\.0)$/u,
  ...[
    '/topics',
    String.raw`/commits/HEAD/check-runs\?per_page=100`,
    '/actions/runs/[0-9]+',
    String.raw`/contents/\.github/workflows/[A-Za-z0-9._-]+\.ya?ml`,
    String.raw`/commits\?per_page=100`,
    String.raw`/git/trees/${SHA}\?recursive=1`,
    String.raw`/contents/(?:AGENTS|CLAUDE)\.md\?ref=${SHA}`,
    String.raw`/pulls\?state=all&per_page=100&head=[A-Za-z0-9-]+:chore/register-[A-Za-z0-9._-]+`
  ].map(repositoryPath)
];

const isBoolean = (value) => typeof value === 'boolean';
const isText = (value) => typeof value === 'string' && value.length > 0;
const isString = (value) => typeof value === 'string';
const isList = Array.isArray;
const isObject = (value) => value !== null && typeof value === 'object' && !isList(value);
const is = (...values) => (value) => values.includes(value);
const switchedOn = (value) => isObject(value) && Object.keys(value).join() === 'status' && value.status === 'enabled';
const SCANNING_KEYS = ['secret_scanning', 'secret_scanning_push_protection'];

const RULESET_BODY = {
  name: is(RULESET_NAME), target: is('branch'), enforcement: is('active'), bypass_actors: isList, conditions: isObject, rules: isList
};
// The allowed writes to the one repository of the command: method, path, and each key of the body with a check of its
// value. Every key must be there, except with `partial`. No keys: no body.
const WRITES = [
  {
    method: 'PATCH',
    path: '',
    partial: true,
    keys: {
      allow_squash_merge: isBoolean,
      allow_merge_commit: isBoolean,
      allow_rebase_merge: isBoolean,
      allow_auto_merge: isBoolean,
      delete_branch_on_merge: isBoolean,
      squash_merge_commit_title: isText,
      squash_merge_commit_message: isText,
      has_issues: isBoolean,
      has_wiki: isBoolean,
      has_projects: isBoolean,
      has_discussions: isBoolean,
      description: isText,
      homepage: isString,
      security_and_analysis: (value) => isObject(value) && Object.entries(value).every(([key, item]) => SCANNING_KEYS.includes(key) && switchedOn(item))
    }
  },
  { method: 'PUT', path: '/topics', keys: { names: isList } },
  { method: 'PUT', path: '/actions/permissions', partial: true, keys: { enabled: isBoolean, allowed_actions: isText, sha_pinning_required: is(true) } },
  { method: 'PUT', path: '/actions/permissions/workflow', keys: { default_workflow_permissions: is('read', 'write'), can_approve_pull_request_reviews: isBoolean } },
  { method: 'POST', path: '/labels', keys: { name: isText, color: isText, description: isText } },
  { method: 'PATCH', path: "/labels/(?:[A-Za-z0-9_!~*'()-]|%[0-9A-F]{2})+", keys: { color: isText, description: isText } },
  { method: 'POST', path: '/rulesets', keys: RULESET_BODY },
  { method: 'PUT', path: '/rulesets/[0-9]+', keys: RULESET_BODY },
  { method: 'PUT', path: '/private-vulnerability-reporting' },
  { method: 'PUT', path: '/vulnerability-alerts' },
  { method: 'PUT', path: '/automated-security-fixes' }
];

function bodyAllowed({ keys, partial = false }, body) {
  if (!keys) return body === undefined;
  if (!isObject(body) || Object.keys(body).length === 0) return false;
  return Object.entries(body).every(([key, value]) => Object.hasOwn(keys, key) && keys[key](value))
    && (partial || Object.keys(keys).every((key) => Object.hasOwn(body, key)));
}

function runGh(args, input = '') {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, { maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr }));
      else resolve(stdout);
    });
    child.stdin.on('error', () => {}); // gh ended before it read the body; its exit code tells why
    child.stdin.end(input);
  });
}

async function call(gh, args, input) {
  try {
    return await gh(args, input);
  } catch (error) {
    const message = String(error.stderr || error.message).trim();
    throw Object.assign(new Error(message), { status: Number(/\(HTTP (\d+)\)/u.exec(message)?.[1]) });
  }
}

const parseBody = (text) => (text === '' ? null : JSON.parse(text));

function createReader(gh, paths) {
  async function request(method, path) {
    if (method !== 'GET' || !paths.some((allowed) => allowed.test(path))) throw new Error(`Call not allowed: ${method} ${path}`);
    const pages = path.endsWith('/labels?per_page=100') ? ['--paginate', '--slurp'] : [];
    return parseBody(await call(gh, ['api', '--method', 'GET', path, ...pages]));
  }

  async function list(owner) {
    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/u.test(owner)) throw new Error(`Call not allowed: list of ${owner}`);
    const body = await call(gh, ['repo', 'list', owner, '--no-archived', '--source', '--limit', '1000', '--json', 'nameWithOwner']);
    return JSON.parse(body).map(({ nameWithOwner }) => nameWithOwner);
  }

  // The object, null when there is no ruleset with this name, or NOT_AVAILABLE. Only the single object shows the bypass list.
  async function ruleset(repository, name) {
    let rulesets;
    try {
      rulesets = await request('GET', `repos/${repository}/rulesets?per_page=100`);
    } catch (error) {
      if (error.status === 403 && error.message.includes('Upgrade to GitHub Pro')) return NOT_AVAILABLE;
      throw error;
    }
    const found = rulesets.find((entry) => entry.name === name);
    return found ? request('GET', `repos/${repository}/rulesets/${found.id}`) : null;
  }

  async function vulnerabilityReports(repository, isPrivate) {
    try {
      return (await request('GET', `repos/${repository}/private-vulnerability-reporting`)).enabled;
    } catch (error) {
      if (error.status === 404 && isPrivate) return NOT_AVAILABLE;
      throw error;
    }
  }

  async function dependabotAlerts(repository) {
    try {
      await request('GET', `repos/${repository}/vulnerability-alerts`);
      return true;
    } catch (error) {
      if (error.status === 404 && error.message.includes('Vulnerability alerts are disabled')) return false;
      throw error;
    }
  }

  async function dependabotUpdates(repository) {
    const { enabled, paused } = await request('GET', `repos/${repository}/automated-security-fixes`);
    return enabled && !paused;
  }

  async function files(repository) {
    const tree = await request('GET', `repos/${repository}/git/trees/HEAD?recursive=1`);
    if (tree.truncated) throw new Error('GitHub did not return the full list of files');
    const paths = tree.tree.map((entry) => entry.path);
    const text = async (file) => (paths.includes(file)
      ? Buffer.from((await request('GET', `repos/${repository}/contents/${file}`)).content, 'base64').toString('utf8')
      : null);
    const [agents, claude] = await Promise.all([text('AGENTS.md'), text('CLAUDE.md')]);
    return { paths, agents, claude };
  }

  async function readState(repository, rulesetName) {
    const base = `repos/${repository}`;
    const repo = await request('GET', base);
    const [actions, workflowToken, labels, rules, reports, alerts, updates, content] = await Promise.all([
      request('GET', `${base}/actions/permissions`),
      request('GET', `${base}/actions/permissions/workflow`),
      request('GET', `${base}/labels?per_page=100`),
      ruleset(repository, rulesetName),
      vulnerabilityReports(repository, repo.private),
      dependabotAlerts(repository),
      dependabotUpdates(repository),
      files(repository)
    ]);
    return {
      repo,
      actions,
      workflowToken,
      labels: labels.flat(),
      ruleset: rules,
      vulnerabilityReports: reports,
      dependabotAlerts: alerts,
      dependabotUpdates: updates,
      ...content
    };
  }

  return { request, list, ruleset, vulnerabilityReports, dependabotAlerts, dependabotUpdates, readState };
}

// This file is the only place that calls `gh`. This one is for `check`: it reads, there is no way to write through it.
export const createGitHub = (gh = runGh) => createReader(gh, READ_PATHS);

// For `apply` and `create`: reads, and the listed writes to one repository. `create` adds the call that creates exactly
// this repository from the template, `record` the pull request with its record in ai-workflow.
export function createWriter(gh, { repository, create = false, record = false }) {
  const [owner, name] = repository.split('/');
  const text = (wanted) => (value) => value === wanted;
  const allowed = WRITES.map((entry) => ({ ...entry, path: new RegExp(`^${entry.path}$`, 'u'), base: `repos/${repository}` }));
  if (create) {
    allowed.push({
      method: 'POST',
      base: `repos/${owner}/repository-template`,
      path: /^\/generate$/u,
      keys: { owner: text(owner), name: text(name), description: isText, private: isBoolean, include_all_branches: text(false) }
    });
  }
  if (record) {
    allowed.push({
      method: 'POST',
      base: `repos/${owner}/ai-workflow`,
      path: /^\/pulls$/u,
      keys: { title: isText, head: text(`chore/register-${name}`), base: text('master'), body: isText }
    });
  }

  async function write(method, path, body) {
    const entry = allowed.find((item) => item.method === method && path.startsWith(item.base) && item.path.test(path.slice(item.base.length)));
    if (!entry) throw new Error(`Call not allowed: ${method} ${path}`);
    if (!bodyAllowed(entry, body)) throw new Error(`Body not allowed: ${method} ${path} with ${JSON.stringify(body)}`);
    const input = body === undefined ? [] : ['--input', '-'];
    return parseBody(await call(gh ?? runGh, ['api', '--method', method, path, ...input], body && JSON.stringify(body)));
  }

  return { ...createReader(gh ?? runGh, [...READ_PATHS, ...MORE_READ_PATHS]), write };
}
