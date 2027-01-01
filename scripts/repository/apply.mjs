import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { parse } from 'yaml';
import { compare, describeLine, show } from './compare.mjs';
import { NOT_AVAILABLE, RULESET_NAME } from './github.mjs';

const REPOSITORY_FIELDS = {
  'merge.squash': 'allow_squash_merge',
  'merge.mergeCommit': 'allow_merge_commit',
  'merge.rebase': 'allow_rebase_merge',
  'merge.squashTitle': 'squash_merge_commit_title',
  'merge.squashMessage': 'squash_merge_commit_message',
  'merge.deleteBranchOnMerge': 'delete_branch_on_merge',
  'merge.autoMerge': 'allow_auto_merge',
  'features.issues': 'has_issues',
  'features.wiki': 'has_wiki',
  'features.projects': 'has_projects',
  'features.discussions': 'has_discussions',
  homepage: 'homepage'
};
const SCANNING_FIELDS = { 'security.secretScanning': 'secret_scanning', 'security.pushProtection': 'secret_scanning_push_protection' };
const PROTECTED_FIELDS = ['full_name', 'private', 'visibility', 'archived', 'default_branch'];
const READ_ONLY_FIELDS = /^(?:id|node_id|source|source_type|created_at|current_user_can_bypass|selected_actions_url|_links\..*)$/u; // not worth a line
const RULESET_FIELDS = ['name', 'target', 'enforcement', 'bypass_actors', 'conditions', 'rules'];
const EMPTY_RULESET = {
  name: RULESET_NAME, target: 'branch', enforcement: 'disabled', bypass_actors: [], conditions: { ref_name: { include: [], exclude: [] } }, rules: []
};

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const pick = (object, keys) => Object.fromEntries(keys.filter((key) => Object.hasOwn(object, key)).map((key) => [key, object[key]]));
const decode = (file) => Buffer.from(file.content, 'base64').toString('utf8');

// True when `live` has everything of `wanted`. GitHub may add fields, and may order a list in its own way.
function contains(live, wanted) {
  if (Array.isArray(wanted)) return Array.isArray(live) && live.length === wanted.length && wanted.every((item) => live.some((other) => contains(other, item)));
  if (isObject(wanted)) return isObject(live) && Object.entries(wanted).every(([key, value]) => contains(live[key], value));
  return live === wanted;
}

// The newest result of a check of GitHub Actions on the head of the default branch: green, failed, running or missing.
export async function readCheck(github, repository, name) {
  const { check_runs: all } = await github.request('GET', `repos/${repository}/commits/HEAD/check-runs?per_page=100`);
  const runs = all.filter((run) => run.name === name && run.app?.slug === 'github-actions');
  const green = runs.find(({ conclusion }) => conclusion === 'success');
  if (green) return { state: 'green', run: green };
  if (runs.length === 0) return { state: 'missing' };
  return { state: runs.some(({ status }) => status !== 'completed') ? 'running' : 'failed' };
}

// A required check that never starts blocks every merge, so it is set only when this gives no `reason`.
async function requiredCheck(github, repository, name) {
  const { state, run } = await readCheck(github, repository, name);
  if (state !== 'green') return { reason: `the check ${name} is ${state} on the default branch; make it green first` };
  const id = /\/actions\/runs\/(\d+)/u.exec(run.details_url)?.[1];
  const { path } = await github.request('GET', `repos/${repository}/actions/runs/${id}`);
  const on = parse(decode(await github.request('GET', `repos/${repository}/contents/${path}`)))?.on;
  const events = isObject(on) ? Object.keys(on) : [on].flat();
  if (!events.includes('pull_request')) return { reason: `${path} does not run on pull_request; add it` };
  const filter = isObject(on) ? on.pull_request : null;
  if (filter?.paths || filter?.['paths-ignore']) return { reason: `${path} has a path filter for pull_request; remove it` };
  return { check: { context: name, integration_id: run.app.id } };
}

// The actions in the workflows without a full commit SHA. A reusable workflow (`uses` of a job) is exempt at GitHub.
async function unpinnedActions(github, repository, paths) {
  const unpinned = [];
  for (const file of paths.filter((entry) => /^\.github\/workflows\/[^/]+\.ya?ml$/u.test(entry))) {
    const workflow = parse(decode(await github.request('GET', `repos/${repository}/contents/${file}`)));
    for (const { uses } of Object.values(workflow?.jobs ?? {}).flatMap(({ steps }) => steps ?? [])) {
      if (uses && !/^\.\/|@[0-9a-f]{40}$|^docker:\/\/.*@sha256:[0-9a-f]{64}$/u.test(uses)) unpinned.push(`${uses} in ${file}`);
    }
  }
  return unpinned;
}

// The live ruleset with only the missing protection added. What is stricter or unknown to the standard stays.
async function buildRuleset(github, repository, live, lines, notes) {
  if (live && !Array.isArray(live.bypass_actors)) throw new Error(`${repository}: GitHub hides the bypass list; use the login of the owner`);
  const body = structuredClone(pick(live ?? EMPTY_RULESET, RULESET_FIELDS));
  const find = (type) => body.rules.find((rule) => rule.type === type);
  const rule = (type, parameters) => {
    if (!find(type)) body.rules.push({ type, ...(parameters && { parameters }) });
    return find(type);
  };
  const pullRequest = () => rule('pull_request', {
    required_approving_review_count: 0,
    dismiss_stale_reviews_on_push: false,
    require_code_owner_review: false,
    require_last_push_approval: false,
    required_review_thread_resolution: false
  }).parameters;
  const change = {
    enforcement: () => { body.enforcement = 'active'; },
    branch: () => {
      const { include } = body.conditions.ref_name;
      body.conditions.ref_name = { include: include.includes('~DEFAULT_BRANCH') ? include : [...include, '~DEFAULT_BRANCH'], exclude: [] };
    },
    pullRequestRequired: () => { pullRequest(); },
    approvals: (expected) => { pullRequest().required_approving_review_count = expected; },
    resolvedThreadsRequired: () => { pullRequest().required_review_thread_resolution = true; },
    requiredCheck: async (expected) => {
      const { check, reason } = await requiredCheck(github, repository, expected);
      if (reason) return reason;
      rule('required_status_checks', { strict_required_status_checks_policy: false, required_status_checks: [] }).parameters.required_status_checks.push(check);
      return undefined;
    },
    upToDateBranchRequired: () => {
      const status = find('required_status_checks');
      if (!status) return 'GitHub keeps it in the rule of the required check; that comes first';
      status.parameters.strict_required_status_checks_policy = true;
      return undefined;
    },
    linearHistory: () => { rule('required_linear_history'); },
    forcePush: () => { rule('non_fast_forward'); },
    deletion: () => { rule('deletion'); },
    bypass: () => 'an entry is shown, not removed; look at it in the browser'
  };
  for (const { key, expected } of lines) {
    const reason = await change[key.replace('branchRules.', '')](expected);
    if (reason) notes.push({ key, reason });
  }
  return body;
}

// Leaves of an object as [path, value]; the rules of a ruleset are named by their type.
function leaves(value, prefix = '') {
  if (prefix === 'rules') return value.flatMap(({ type, parameters }) => [[`rules.${type}`, 'on'], ...leaves(parameters ?? {}, `rules.${type}`)]);
  if (isObject(value)) return Object.entries(value).flatMap(([key, item]) => leaves(item, prefix ? `${prefix}.${key}` : key));
  return [[prefix, value]];
}

// What `apply` would write, and why it leaves the other differences.
export async function makePlan({ github, repository, settings, manifest }) {
  const base = `repos/${repository}`;
  const state = await github.readState(repository, RULESET_NAME);
  const { repo, ruleset } = state;
  if (repo.full_name !== repository || repo.archived || repo.fork) throw new Error(`${repository}: renamed, archived or a fork`);
  const lines = compare(state, settings, manifest);
  const differs = lines.filter(({ result }) => result === 'differs');
  const find = (key) => differs.find((line) => line.key === key);
  const writes = [];
  const notes = [];
  // `before` and `body` are shown and go into the plan number. `read` gives the object after the write, `wanted` is what it must have.
  const add = (title, method, path, { body, before = null, read, wanted }) => writes.push({ title, method, path: `${base}${path}`, body, before, read, wanted });

  if (ruleset !== NOT_AVAILABLE && differs.some(({ key }) => key.startsWith('branchRules'))) {
    const missing = ruleset === null;
    const rules = compare({ ...state, ruleset: ruleset ?? EMPTY_RULESET }, settings, manifest)
      .filter(({ key, result }) => key.startsWith('branchRules.') && result === 'differs');
    const body = await buildRuleset(github, repository, ruleset, rules, notes);
    const { updated_at: ignored, ...before } = ruleset ?? {};
    if (missing) {
      add(`branch rule "${RULESET_NAME}"`, 'POST', '/rulesets', { body, wanted: body, read: ({ id }) => github.request('GET', `${base}/rulesets/${id}`) });
    } else if (JSON.stringify(body) !== JSON.stringify(pick(ruleset, RULESET_FIELDS))) {
      add(`branch rule "${RULESET_NAME}"`, 'PUT', `/rulesets/${ruleset.id}`, {
        body, before, wanted: { ...before, ...body }, read: () => github.request('GET', `${base}/rulesets/${ruleset.id}`)
      });
    }
  }

  const fields = Object.fromEntries(Object.entries(REPOSITORY_FIELDS).filter(([key]) => find(key)).map(([key, field]) => [field, find(key).expected]));
  // GitHub takes the title and the message of a squash commit only together.
  if (fields.squash_merge_commit_title || fields.squash_merge_commit_message) {
    fields.squash_merge_commit_title ??= repo.squash_merge_commit_title;
    fields.squash_merge_commit_message ??= repo.squash_merge_commit_message;
  }
  if (find('description') && !repo.private) fields.description = find('description').expected;
  const scanning = Object.entries(SCANNING_FIELDS).filter(([key]) => find(key)?.expected === true).map(([, field]) => field);
  if (scanning.length > 0) fields.security_and_analysis = Object.fromEntries(scanning.map((field) => [field, { status: 'enabled' }]));
  if (Object.keys(fields).length > 0) {
    const before = pick(repo, Object.keys(fields));
    if (scanning.length > 0) before.security_and_analysis = pick(repo.security_and_analysis ?? {}, scanning);
    add('settings of the repository', 'PATCH', '', {
      body: fields,
      before,
      wanted: { ...pick(repo, PROTECTED_FIELDS), ...fields },
      read: async () => {
        const live = await github.request('GET', base);
        return { ...live, homepage: live.homepage ?? '' };
      }
    });
  }
  if (find('topics')) {
    const body = { names: find('topics').expected };
    add('topics', 'PUT', '/topics', { body, before: { names: repo.topics }, wanted: body, read: () => github.request('GET', `${base}/topics`) });
  }

  if (find('actions.pinToCommit')?.expected === true) {
    const unpinned = await unpinnedActions(github, repository, state.paths);
    if (unpinned.length > 0) notes.push({ key: 'actions.pinToCommit', reason: `pin these to a full commit SHA first: ${unpinned.join(', ')}` });
    else {
      const body = { ...pick(state.actions, ['enabled', 'allowed_actions']), sha_pinning_required: true };
      add('permissions of Actions', 'PUT', '/actions/permissions', {
        body, before: state.actions, wanted: { ...state.actions, ...body }, read: () => github.request('GET', `${base}/actions/permissions`)
      });
    }
  }
  if (find('actions.defaultToken') || find('actions.canApprovePullRequests')) {
    const body = {
      default_workflow_permissions: find('actions.defaultToken')?.expected ?? state.workflowToken.default_workflow_permissions,
      can_approve_pull_request_reviews: find('actions.canApprovePullRequests')?.expected ?? state.workflowToken.can_approve_pull_request_reviews
    };
    add('token of Actions', 'PUT', '/actions/permissions/workflow', {
      body, before: state.workflowToken, wanted: { ...state.workflowToken, ...body }, read: () => github.request('GET', `${base}/actions/permissions/workflow`)
    });
  }

  for (const { key, live, expected } of differs.filter((line) => line.key.startsWith('label '))) {
    const name = key.slice('label '.length);
    const read = async () => {
      const label = (await github.request('GET', `${base}/labels?per_page=100`)).flat().find((entry) => entry.name === name);
      return label && { ...label, color: label.color.toLowerCase() };
    };
    if (live === 'missing') add(key, 'POST', '/labels', { body: { name, ...expected }, wanted: { name, ...expected }, read });
    else add(key, 'PATCH', `/labels/${encodeURIComponent(name)}`, { body: expected, before: live, wanted: { name, ...expected }, read });
  }

  // Alerts first: GitHub needs them for the updates.
  for (const [key, path, read] of [
    ['security.privateVulnerabilityReports', '/private-vulnerability-reporting', () => github.vulnerabilityReports(repository, repo.private)],
    ['security.dependabotAlerts', '/vulnerability-alerts', () => github.dependabotAlerts(repository)],
    ['security.dependabotUpdates', '/automated-security-fixes', () => github.dependabotUpdates(repository)]
  ]) if (find(key)?.expected === true) add(key, 'PUT', path, { before: false, wanted: true, read });

  for (const line of differs) {
    if (/^(?:file |CI workflow|AGENTS\.md|CLAUDE\.md|record )/u.test(line.key)) notes.push({ key: line.key, reason: 'needs a pull request' });
    else if (line.key === 'description' && repo.private) notes.push({ key: line.key, reason: 'the owner writes it on GitHub' });
  }
  const number = createHash('sha256')
    .update(JSON.stringify([repository, lines, notes, writes.map(({ method, path, before, body }) => [method, path, before, body ?? null])]))
    .digest('hex').slice(0, 12);
  return { repository, lines, writes, notes, number };
}

export function printPlan({ repository, lines, writes, notes, number }, out) {
  out(repository);
  for (const { title, before, body } of writes) {
    out(`  change: ${title}`);
    const old = new Map(body ? leaves(before ?? {}).filter(([key]) => !READ_ONLY_FIELDS.test(key)) : [['switch', 'off']]);
    const next = new Map(body ? leaves(body) : [['switch', 'on']]);
    for (const key of new Set([...old.keys(), ...next.keys()])) {
      if (next.has(key) && show(old.get(key)) !== show(next.get(key))) out(`    ${key}: ${old.has(key) ? show(old.get(key)) : 'missing'} -> ${show(next.get(key))}`);
      else out(`    ${key}: ${show(old.get(key))} (stays)`);
    }
  }
  for (const line of lines) {
    if (line.result === 'stricter') out(`  stricter, left alone: ${line.key} is ${show(line.live)}, the standard has ${show(line.expected)}`);
    else if (['not available', 'by hand'].includes(line.result)) out(`  ${describeLine(line)}`);
  }
  for (const { key, reason } of notes) out(`  not changed: ${key}: ${reason}`);
  out(`plan ${number}: ${writes.length} ${writes.length === 1 ? 'write' : 'writes'}`);
}

// Makes the writes of a plan. Each object is read again; GitHub gets a few seconds to show the new value.
export async function runPlan({ writes }, github, out, sleep = delay) {
  for (const { title, method, path, body, read, wanted } of writes) {
    const answer = await github.write(method, path, body);
    for (let attempt = 1; !contains(await read(answer), wanted); attempt += 1) {
      if (attempt === 3) throw new Error(`${title}: after the write GitHub shows another value than the plan; stopped`);
      await sleep(2000);
    }
    out(`done: ${title}`);
  }
}
