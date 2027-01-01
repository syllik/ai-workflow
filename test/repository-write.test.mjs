import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { parse } from 'yaml';
import { run } from '../scripts/repository/cli.mjs';
import { createGit } from '../scripts/repository/git.mjs';
import { createGitHub, createWriter } from '../scripts/repository/github.mjs';
import { DEFAULT_STANDARD_PATH, loadStandard } from '../scripts/repository/settings.mjs';
import { DEFAULT_MANIFEST_PATH, loadManifest } from '../scripts/workspace/manifest.mjs';
import { renderAgentsBlock, renderClaudeBlock, renderManagedBlock, renderProjectIndex } from '../scripts/workspace/render.mjs';

// A fake GitHub: `gh` is a function over objects in memory, the remotes are bare repositories in a temporary folder.
const ROOT = path.resolve(import.meta.dirname, '..');
const PINNED = `actions/checkout@${'a'.repeat(40)}`;
const workflow = (on = '{ push: {}, pull_request: {} }', uses = PINNED) => `on: ${on}\njobs:\n  ci:\n    steps:\n      - uses: ${uses}\n`;
const TEMPLATE_FILES = {
  'README.md': '# Template\n\nThe license comes with the start commit.\n',
  '.gitignore': '.env\n',
  '.gitleaks.toml': 'title = "x"\n',
  '.gitattributes': '* text=auto eol=lf\n',
  '.editorconfig': 'root = true\n',
  'AGENTS.md': `${renderManagedBlock('agents-routing', 'Old text')}\n## A human decides\n\n- CI: \`.github/\`\n`,
  'CLAUDE.md': renderClaudeBlock(),
  '.ai/context.md': '# Project\n',
  '.github/dependabot.yml': 'version: 2\n',
  '.github/workflows/ci.yml': workflow()
};
const EXAMPLE_FILES = {
  ...TEMPLATE_FILES,
  LICENSE: 'x\n',
  'AGENTS.md': `## A human decides\n\n${renderAgentsBlock(loadManifest(DEFAULT_MANIFEST_PATH))}`,
  'CLAUDE.md': renderClaudeBlock()
};
const httpError = (status, message = 'Error') => Object.assign(new Error('Command failed'), { stderr: `gh: ${message} (HTTP ${status})` });
const folders = [];
const remotes = new Map(); // one bare repository for each set of files, copied into every world that needs it
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

function createWorld({ templateFiles = TEMPLATE_FILES } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'repository-write-'));
  folders.push(folder);
  const env = {
    PATH: process.env.PATH,
    HOME: folder,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.${folder}/remotes/.insteadOf`,
    GIT_CONFIG_VALUE_0: 'https://github.com/',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com'
  };
  const git = (...args) => execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const bare = (repository) => path.join(folder, 'remotes', `${repository}.git`);
  const world = { folder, git, bare, repos: {}, pulls: [], calls: [], writes: [], login: 'syllik', check: 'success', onWrite: () => {} };

  function addRemote(repository, files) {
    const key = JSON.stringify(files);
    if (remotes.has(key)) {
      cpSync(remotes.get(key), bare(repository), { recursive: true });
      return;
    }
    const work = mkdtempSync(path.join(folder, 'work-'));
    git('init', '--quiet', '--initial-branch=master', work);
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      writeFileSync(path.join(work, file), text);
    }
    git('-C', work, 'add', '--all');
    git('-C', work, 'commit', '--quiet', '--message', 'Initial commit');
    git('clone', '--quiet', '--bare', work, bare(repository));
    const kept = mkdtempSync(path.join(tmpdir(), 'repository-write-remote-'));
    folders.push(kept);
    cpSync(bare(repository), kept, { recursive: true });
    remotes.set(key, kept);
  }

  world.addRepository = (repository, change = {}, files = templateFiles) => {
    addRemote(repository, files);
    const isPrivate = change.repo?.private ?? false;
    world.repos[repository] = {
      repo: {
        full_name: repository, private: isPrivate, visibility: isPrivate ? 'private' : 'public', archived: false, fork: false, is_template: false,
        default_branch: 'master', description: 'An example', homepage: null, topics: [], template_repository: null,
        allow_squash_merge: true, allow_merge_commit: true, allow_rebase_merge: true, squash_merge_commit_title: 'COMMIT_OR_PR_TITLE',
        squash_merge_commit_message: 'COMMIT_MESSAGES', delete_branch_on_merge: false, allow_auto_merge: false,
        has_issues: true, has_wiki: true, has_projects: true, has_discussions: false,
        security_and_analysis: { secret_scanning: { status: 'disabled' }, secret_scanning_push_protection: { status: 'disabled' }, other: { status: 'disabled' } },
        ...change.repo
      },
      actions: { enabled: true, allowed_actions: 'all', sha_pinning_required: false },
      workflowToken: { default_workflow_permissions: 'write', can_approve_pull_request_reviews: true },
      labels: [{ name: 'bug', color: 'd73a4a', description: "Something isn't working" }, { name: 'good first issue', color: 'FFFFFF', description: null }],
      rulesets: change.rulesets ?? [],
      reports: false, alerts: false, updates: false
    };
  };

  function read(repository, suffix) {
    const live = world.repos[repository];
    if (!live) throw httpError(404, 'Not Found');
    const show = (...args) => git('-C', bare(repository), ...args);
    const tree = (ref) => ({
      truncated: false,
      tree: show('ls-tree', '-r', '-t', ref).trim().split('\n').map((line) => /^(\d+) (\w+) (\w+)\t(.*)$/u.exec(line)).map(([, mode, type, sha, file]) => ({ mode, type, sha, path: file }))
    });
    const content = (ref, file) => ({ content: Buffer.from(show('show', `${ref}:${file}`)).toString('base64') });
    let match;
    if (suffix === '') return live.repo;
    if (suffix === '/topics') return { names: live.repo.topics };
    if (suffix === '/actions/permissions') return live.actions;
    if (suffix === '/actions/permissions/workflow') return live.workflowToken;
    if (suffix === '/labels?per_page=100') return [live.labels];
    if (suffix === '/rulesets?per_page=100') {
      if (live.repo.private) throw httpError(403, 'Upgrade to GitHub Pro or make this repository public to enable this feature.');
      return live.rulesets.map(({ id, name }) => ({ id, name }));
    }
    if ((match = /^\/rulesets\/(\d+)$/u.exec(suffix))) return live.rulesets.find(({ id }) => id === Number(match[1]));
    if (suffix === '/private-vulnerability-reporting') {
      if (live.repo.private) throw httpError(404, 'Not Found');
      return { enabled: live.reports };
    }
    if (suffix === '/vulnerability-alerts') {
      if (!live.alerts) throw httpError(404, 'Vulnerability alerts are disabled.');
      return '';
    }
    if (suffix === '/automated-security-fixes') return { enabled: live.updates, paused: false };
    if (suffix === '/commits/HEAD/check-runs?per_page=100') {
      if (world.check === null) return { check_runs: [] };
      const run = { status: 'completed', conclusion: world.check, app: { id: 15368, slug: 'github-actions' }, details_url: `https://github.com/${repository}/actions/runs/5/job/6` };
      return { check_runs: [{ ...run, name: 'other' }, { ...run, name: 'ci' }] };
    }
    if (suffix === '/actions/runs/5') return { path: '.github/workflows/ci.yml' };
    if (suffix === '/commits?per_page=100') {
      return show('log', '--format=%H %T %cI %P', 'master').trim().split('\n').map((line) => {
        const [sha, treeSha, date, ...parents] = line.split(' ');
        return { sha, commit: { tree: { sha: treeSha }, committer: { date } }, parents: parents.map((parent) => ({ sha: parent })) };
      });
    }
    if ((match = /^\/git\/trees\/(\w+)\?recursive=1$/u.exec(suffix))) return tree(match[1]);
    if ((match = /^\/contents\/([^?]+)(?:\?ref=(\w+))?$/u.exec(suffix))) return content(match[2] ?? 'HEAD', match[1]);
    if (suffix.startsWith('/pulls?state=all')) return world.pulls.filter(({ head }) => suffix.endsWith(`syllik:${head}`));
    throw new Error(`The fake has no answer for ${repository}${suffix}`);
  }

  function change(method, repository, suffix, body) {
    const live = world.repos[repository];
    const call = `${method} ${suffix}`;
    if (call === 'POST /generate') {
      const full = `${body.owner}/${body.name}`;
      world.addRepository(full, { repo: { private: world.visibilityBug ? !body.private : body.private, description: body.description, template_repository: { full_name: repository } } });
      return world.repos[full].repo;
    }
    if (call === 'POST /pulls') {
      world.pulls.push({ ...body, state: 'open', merged_at: null, html_url: 'https://github.com/syllik/ai-workflow/pull/1' });
      return world.pulls.at(-1);
    }
    if (call === 'PATCH ') {
      const { security_and_analysis: scanning, ...rest } = body;
      Object.assign(live.repo, rest);
      Object.assign(live.repo.security_and_analysis, scanning);
    } else if (call === 'PUT /topics') live.repo.topics = body.names;
    else if (call === 'PUT /actions/permissions') live.actions = body;
    else if (call === 'PUT /actions/permissions/workflow') live.workflowToken = body;
    else if (call === 'POST /labels') live.labels.push(body);
    else if (method === 'PATCH') Object.assign(live.labels.find(({ name }) => name === decodeURIComponent(suffix.slice('/labels/'.length))), body);
    else if (call === 'POST /rulesets') {
      live.rulesets.push({ id: 9, updated_at: 'now', ...body });
      return live.rulesets.at(-1);
    } else if (suffix.startsWith('/rulesets/')) Object.assign(live.rulesets.find(({ id }) => suffix.endsWith(`/${id}`)), body, { updated_at: 'later' });
    else if (suffix === '/private-vulnerability-reporting') live.reports = true;
    else if (suffix === '/vulnerability-alerts') live.alerts = true;
    else if (suffix === '/automated-security-fixes') live.updates = true;
    else throw new Error(`The fake cannot do ${call}`);
    return '';
  }

  world.gh = async (args, input) => {
    world.calls.push(args);
    if (args[0] === 'repo') {
      assert.ok(args.includes('--no-archived') && args.includes('--source'));
      return JSON.stringify(Object.values(world.repos).filter(({ repo }) => !repo.archived && !repo.fork).map(({ repo }) => ({ nameWithOwner: repo.full_name })));
    }
    const [, , method, url] = args;
    if (url === 'user') return JSON.stringify({ login: world.login });
    if (url.startsWith('licenses/')) return JSON.stringify({ body: `License ${url}\n\nCopyright (c) [year] [fullname]\n` });
    const [, repository, suffix] = /^repos\/([^/]+\/[^/?]+)(.*)$/u.exec(url);
    let answer;
    if (method === 'GET') answer = read(repository, suffix);
    else {
      const body = input ? JSON.parse(input) : undefined;
      world.writes.push({ call: `${method} ${url}`, body });
      answer = change(method, repository, suffix, body);
      world.onWrite(`${method} ${url}`);
    }
    return typeof answer === 'string' ? answer : JSON.stringify(answer);
  };
  world.gitExec = async (args) => {
    const answer = git(...args);
    const command = args[0] === '-C' ? args[2] : args[0];
    if (['clone', 'commit', 'push'].includes(command)) {
      world.writes.push({ call: command === 'push' ? `push ${args.at(-1)}` : command });
      world.onWrite(`git ${command}`);
    }
    return answer;
  };
  world.run = async (...args) => {
    const output = [];
    const errors = [];
    const code = await run(args, {
      gh: world.gh, git: world.gitExec, home: folder, standard: world.standard, sleep: async () => { world.slept = (world.slept ?? 0) + 1; }, out: (line) => output.push(line), err: (line) => errors.push(line)
    });
    return { code, output: output.join('\n'), errors: errors.join('\n') };
  };
  world.count = (call) => world.writes.filter((entry) => entry.call === call).length;

  world.addRepository('syllik/repository-template', { repo: { is_template: true } });
  const central = Object.fromEntries(['workspace.yaml', 'standard.yaml', 'projects/index.md'].map((file) => [file, readFileSync(path.join(ROOT, file), 'utf8')]));
  world.addRepository('syllik/ai-workflow', {}, central);
  return world;
}

function standardWith(overrides = {}) {
  const standard = loadStandard(DEFAULT_STANDARD_PATH);
  standard.repositories.push({ repository: 'syllik/example', description: 'A better text', homepage: '', topics: [], overrides });
  return standard;
}

const ruleset = (change = {}) => ({
  id: 7, name: 'master protect', target: 'branch', enforcement: 'active', bypass_actors: [], updated_at: 'before', future_field: 'keep me',
  conditions: { ref_name: { include: ['refs/heads/master'], exclude: [] } },
  rules: [{ type: 'deletion' }, {
    type: 'pull_request',
    parameters: { required_approving_review_count: 2, dismiss_stale_reviews_on_push: true, required_review_thread_resolution: false, future_option: true }
  }],
  ...change
});

function exampleWorld({ overrides, files, ...change } = {}) {
  const world = createWorld();
  world.standard = standardWith(overrides);
  world.addRepository('syllik/example', change, { ...EXAMPLE_FILES, ...files });
  return world;
}

async function planNumber(world) {
  const { output, errors } = await world.run('apply', '--repository', 'syllik/example');
  assert.equal(errors, '');
  return /^plan ([0-9a-f]{12}):/mu.exec(output)[1];
}

describe('allowed writes', () => {
  const calls = [];
  const gh = async (args, input) => { calls.push([...args, input]); return ''; };
  const writer = createWriter(gh, { repository: 'syllik/example', create: true, record: true });
  const base = 'repos/syllik/example';
  const rules = { name: 'master protect', target: 'branch', enforcement: 'active', bypass_actors: [], conditions: {}, rules: [] };
  const generate = { owner: 'syllik', name: 'example', description: 'x', private: true, include_all_branches: false };
  const pull = { title: 'x', head: 'chore/register-example', base: 'master', body: 'x' };

  test('check has no way to write', async () => {
    const reader = createGitHub(gh);
    assert.equal(reader.write, undefined);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await assert.rejects(reader.request(method, base), /Call not allowed/u);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await assert.rejects(writer.request(method, base), /Call not allowed/u);
    assert.equal(calls.length, 0);
    const world = exampleWorld();
    await run(['check'], { gh: world.gh, standard: world.standard, out: () => {}, err: () => {} });
    assert.ok(world.calls.length > 20);
    assert.ok(world.calls.every((args) => args[0] === 'repo' || args[2] === 'GET'));
  });

  for (const [method, suffix, body] of [
    ['DELETE', ''], ['DELETE', '/labels/bug'], ['DELETE', '/rulesets/7'], ['DELETE', '/vulnerability-alerts'], ['DELETE', '/git/refs/heads/x'],
    ['POST', '/transfer', { new_owner: 'x' }], ['PUT', '/collaborators/x', {}], ['POST', '/keys', {}], ['PUT', '/actions/secrets/X', {}],
    ['POST', '/actions/variables', {}], ['PUT', '/pulls/1/merge', {}], ['POST', '/pulls', pull], ['POST', '/generate', generate],
    ['PUT', '/rulesets/../../other/rulesets/7', rules], ['PATCH', '/labels/..', { color: 'x', description: 'x' }], ['PATCH', 'x', { has_wiki: false }]
  ]) {
    test(`refuses the call ${method} ${suffix || '/'}`, async () => {
      calls.length = 0;
      await assert.rejects(writer.write(method, `${base}${suffix}`, body), /Call not allowed/u);
      assert.equal(calls.length, 0);
    });
  }

  for (const [method, url, body] of [
    ...[{ private: false }, { private: true }, { visibility: 'public' }, { archived: true }, { default_branch: 'x' }, { name: 'x' }, { has_wiki: false, is_template: true }, {},
      { has_wiki: 'no' }, { security_and_analysis: { secret_scanning: { status: 'disabled' } } }, { security_and_analysis: { other: { status: 'enabled' } } }]
      .map((body) => ['PATCH', base, body]),
    ['PATCH', `${base}/labels/bug`, { new_name: 'x', color: 'x', description: 'x' }],
    ['PUT', `${base}/actions/permissions`, { enabled: true, sha_pinning_required: false }],
    ['POST', `${base}/rulesets`, { ...rules, enforcement: 'disabled' }],
    ['PUT', `${base}/rulesets/7`, { ...rules, name: 'other' }],
    ['PUT', `${base}/rulesets/7`, { ...rules, rules: undefined, extra: 1 }],
    ['PUT', `${base}/vulnerability-alerts`, { enabled: false }],
    ['POST', 'repos/syllik/repository-template/generate', { ...generate, name: 'second' }],
    ['POST', 'repos/syllik/repository-template/generate', { ...generate, owner: 'other' }],
    ['POST', 'repos/syllik/repository-template/generate', { owner: 'syllik', name: 'example', description: 'x', include_all_branches: false }],
    ['POST', 'repos/syllik/ai-workflow/pulls', { ...pull, head: 'other' }],
    ['POST', 'repos/syllik/ai-workflow/pulls', { ...pull, base: 'other' }]
  ]) {
    test(`refuses the body of ${method} ${url}: ${JSON.stringify(body)}`, async () => {
      calls.length = 0;
      await assert.rejects(writer.write(method, url, body), /Body not allowed/u);
      assert.equal(calls.length, 0);
    });
  }

  test('a writer is for one repository; only `create` may create, only a public project gets a record', async () => {
    calls.length = 0;
    const narrow = createWriter(gh, { repository: 'syllik/example' });
    await assert.rejects(narrow.write('PATCH', 'repos/syllik/other', { has_wiki: false }), /Call not allowed/u);
    await assert.rejects(narrow.write('PATCH', 'repos/syllik/example2', { has_wiki: false }), /Call not allowed/u);
    await assert.rejects(narrow.write('POST', 'repos/syllik/repository-template/generate', generate), /Call not allowed/u);
    await assert.rejects(narrow.write('POST', 'repos/syllik/ai-workflow/pulls', pull), /Call not allowed/u);
    assert.equal(calls.length, 0);
    await narrow.write('PATCH', base, { has_wiki: false });
    assert.deepEqual(calls, [['api', '--method', 'PATCH', base, '--input', '-', '{"has_wiki":false}']]);
  });

  test('git: no force, no delete, no other branch, no other command', async () => {
    const seen = [];
    const git = createGit(async (args) => { seen.push(args); return ''; }, 'master', 'syllik/x');
    const url = 'https://github.com/syllik/x.git';
    for (const args of [
      ['push', '--force', url, 'HEAD:refs/heads/master'], ['push', url, '+HEAD:refs/heads/master'], ['push', url, ':refs/heads/master'],
      ['push', url, 'HEAD:refs/heads/other'], ['push', 'origin', 'HEAD:refs/heads/master'], ['push', 'https://github.com/syllik/y.git', 'HEAD:refs/heads/master'], ['push'], ['reset', '--hard'], ['config', 'x', 'y'],
      ['commit', '--amend'], ['add', '--all'], ['clone', '--', 'https://github.com/syllik/x.git', '/x']
    ]) await assert.rejects(git('/x', ...args), /Call not allowed/u, args.join(' '));
    await assert.rejects(git(null, 'clone', '--', 'https://example.com/syllik/x.git', '/x'), /Call not allowed/u);
    await assert.rejects(createGit(async () => '', 'chore/register-x', 'syllik/x')('/x', 'push', url, 'HEAD:refs/heads/master'), /Call not allowed/u);
    assert.equal(seen.length, 0);
    await git('/x', 'push', url, 'HEAD:refs/heads/master');
    assert.deepEqual(seen, [['-C', '/x', 'push', url, 'HEAD:refs/heads/master']]);
  });
});

describe('apply', () => {
  test('without --yes it shows before and after and writes nothing', async () => {
    const world = exampleWorld({ rulesets: [ruleset()] });
    const { code, output } = await world.run('apply', '--repository', 'syllik/example');
    assert.equal(code, 1);
    assert.deepEqual(world.writes, []);
    for (const line of ['has_wiki: true -> false', 'description: An example -> A better text', 'future_field: keep me (stays)',
      'rules.pull_request.future_option: true (stays)', 'rules.pull_request.required_review_thread_resolution: false -> true',
      'stricter, left alone: branchRules.approvals is 2, the standard has 0']) assert.ok(output.includes(line), line);
  });

  test('with the plan number it makes the changes, then nothing differs', async () => {
    const world = exampleWorld({ rulesets: [{ ...ruleset(), id: 3, name: 'tags' }, ruleset()] });
    const other = structuredClone(world.repos['syllik/example'].rulesets[0]);
    const { code, output, errors } = await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world));
    assert.equal(errors, '');
    assert.equal(code, 0, output);
    const live = world.repos['syllik/example'];
    assert.deepEqual(live.rulesets[0], other);
    const [, changed] = live.rulesets;
    assert.equal(changed.future_field, 'keep me');
    assert.deepEqual(changed.rules.find(({ type }) => type === 'pull_request').parameters, {
      required_approving_review_count: 2, dismiss_stale_reviews_on_push: true, required_review_thread_resolution: true, future_option: true
    });
    assert.deepEqual(changed.rules.find(({ type }) => type === 'required_status_checks').parameters, {
      strict_required_status_checks_policy: true, required_status_checks: [{ context: 'ci', integration_id: 15368 }]
    });
    assert.deepEqual(live.actions, { enabled: true, allowed_actions: 'all', sha_pinning_required: true });
    assert.equal(live.labels.length, 7);
    const order = world.writes.map(({ call }) => call);
    assert.ok(order.indexOf('PUT repos/syllik/example/vulnerability-alerts') < order.indexOf('PUT repos/syllik/example/automated-security-fixes'));
    const written = world.writes.length;
    assert.equal((await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world))).code, 0);
    assert.equal(world.writes.length, written);
  });

  test('a repository without a branch rule gets one', async () => {
    const world = exampleWorld();
    assert.equal((await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world))).code, 0);
    const [rule] = world.repos['syllik/example'].rulesets;
    assert.deepEqual(rule.conditions.ref_name, { include: ['~DEFAULT_BRANCH'], exclude: [] });
    assert.deepEqual(rule.rules.map(({ type }) => type).sort(), ['deletion', 'non_fast_forward', 'pull_request', 'required_linear_history', 'required_status_checks']);
  });

  test('a wrong or an old plan number stops before the first write', async () => {
    const world = exampleWorld({ rulesets: [ruleset()] });
    const wrong = await world.run('apply', '--repository', 'syllik/example', '--yes', '000000000000');
    assert.equal(wrong.code, 2);
    assert.match(wrong.errors, /Nothing was written/u);
    for (const change of [
      (live) => { live.repo.has_discussions = true; },
      (live) => { live.rulesets[0].future_field = 'other'; },
      (live) => { live.repo.squash_merge_commit_title = 'PR_TITLE'; }
    ]) {
      const old = await planNumber(world);
      change(world.repos['syllik/example']);
      const { code, errors } = await world.run('apply', '--repository', 'syllik/example', '--yes', old);
      assert.equal(code, 2);
      assert.match(errors, new RegExp(`The plan is [0-9a-f]{12} now, not ${old}`, 'u'));
    }
    assert.deepEqual(world.writes, []);
  });

  test('a stricter value and a bypass entry stay', async () => {
    const bypass = [{ actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' }];
    const world = exampleWorld({ rulesets: [ruleset({ bypass_actors: bypass })], overrides: { actions: { pinToCommit: false, canApprovePullRequests: true, defaultToken: 'write' } } });
    const live = world.repos['syllik/example'];
    live.actions.sha_pinning_required = true;
    live.workflowToken = { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false };
    const { code, output } = await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world));
    assert.equal(code, 1);
    assert.match(output, /not changed: branchRules\.bypass/u);
    assert.deepEqual(live.rulesets[0].bypass_actors, bypass);
    assert.equal(live.actions.sha_pinning_required, true);
    assert.deepEqual(live.workflowToken, { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false });
  });

  test('a hidden bypass list stops the run before the first write', async () => {
    const world = exampleWorld({ rulesets: [ruleset({ bypass_actors: undefined })] });
    const { code, errors } = await world.run('apply', '--repository', 'syllik/example');
    assert.equal(code, 2);
    assert.match(errors, /GitHub hides the bypass list/u);
    assert.deepEqual(world.writes, []);
  });

  test('the allowed actions stay when the pin setting is switched on', async () => {
    const world = exampleWorld();
    world.repos['syllik/example'].actions.allowed_actions = 'selected';
    const { code, errors } = await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world));
    assert.equal(errors, '');
    assert.equal(code, 0);
    assert.deepEqual(world.repos['syllik/example'].actions, { enabled: true, allowed_actions: 'selected', sha_pinning_required: true });
  });

  test('a check that could lock the repository is not required', async () => {
    for (const [change, reason] of [
      [(world) => { world.check = null; }, /the check ci is missing/u],
      [(world) => { world.check = 'failure'; }, /the check ci is failed/u],
      [{ '.github/workflows/ci.yml': workflow('push') }, /does not run on pull_request/u],
      [{ '.github/workflows/ci.yml': workflow('{ pull_request: { paths: [src] } }') }, /has a path filter/u]
    ]) {
      const world = exampleWorld({ files: typeof change === 'function' ? {} : change });
      if (typeof change === 'function') change(world);
      const { code, output } = await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world));
      assert.equal(code, 1);
      assert.match(output, reason);
      assert.equal(world.repos['syllik/example'].rulesets[0].rules.some(({ type }) => type === 'required_status_checks'), false);
    }
  });

  test('an action without a full SHA keeps the pin setting off; a reusable workflow does not', async () => {
    const reusable = 'jobs:\n  call:\n    uses: syllik/x/.github/workflows/y.yml@v1\n';
    const world = exampleWorld({ files: { '.github/workflows/a.yml': reusable, '.github/workflows/b.yml': workflow('push', 'actions/checkout@v4') } });
    const { output } = await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world));
    assert.match(output, /pin these to a full commit SHA first: actions\/checkout@v4 in \.github\/workflows\/b\.yml$/mu);
    assert.equal(world.repos['syllik/example'].actions.sha_pinning_required, false);
  });

  test('a write that GitHub does not keep stops the run', async () => {
    const world = exampleWorld({ rulesets: [ruleset()] });
    const number = await planNumber(world);
    world.onWrite = (call) => { if (call.includes('/rulesets/')) delete world.repos['syllik/example'].rulesets[0].future_field; };
    const { code, errors } = await world.run('apply', '--repository', 'syllik/example', '--yes', number);
    assert.equal(code, 2);
    assert.match(errors, /after the write GitHub shows another value/u);
    assert.equal(world.writes.length, 1);
  });

  test('a private repository: no branch rule, its texts stay', async () => {
    const world = exampleWorld({ repo: { private: true, description: 'Secret text' } });
    assert.equal((await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world))).code, 0);
    const live = world.repos['syllik/example'];
    assert.equal(live.repo.description, 'Secret text');
    assert.equal(live.repo.private, true);
    assert.equal(live.rulesets.length, 0);
    live.repo.description = null;
    const { code, output } = await world.run('apply', '--repository', 'syllik/example', '--yes', await planNumber(world));
    assert.equal(code, 1);
    assert.match(output, /not changed: description: the owner writes it on GitHub/u);
    assert.equal(live.repo.description, null);
  });

  test('refuses another owner, archived, a fork, `skip`, read-only and another login', async () => {
    const world = exampleWorld();
    world.addRepository('syllik/archived', { repo: { archived: true } });
    world.addRepository('syllik/fork', { repo: { fork: true } });
    world.addRepository('syllik/deep-dark-factory');
    world.addRepository('ChipIn-one/chipin-backend');
    for (const repository of ['ChipIn-one/chipin-backend', 'other/example', 'syllik/archived', 'syllik/fork', 'syllik/deep-dark-factory', 'syllik/missing']) {
      const { code, output } = await world.run('apply', '--repository', repository);
      assert.equal(code, 2, repository);
      assert.equal(output, '', repository);
      if (!repository.startsWith('syllik/')) assert.deepEqual(world.calls, []);
    }
    world.login = 'other';
    assert.match((await world.run('apply', '--repository', 'syllik/example')).errors, /logged in as other/u);
    assert.deepEqual(world.writes, []);
    // The list may be wrong; the repository itself is looked at too.
    world.login = 'syllik';
    const lying = async (args, input) => (args[0] === 'repo' ? '[{"nameWithOwner":"syllik/archived"},{"nameWithOwner":"syllik/fork"}]' : world.gh(args, input));
    for (const repository of ['syllik/archived', 'syllik/fork']) {
      const errors = [];
      assert.equal(await run(['apply', '--repository', repository], { gh: lying, out: () => {}, err: (line) => errors.push(line) }), 2);
      assert.match(errors[0], /archived or a fork/u);
    }
  });
});

describe('create', () => {
  const words = (change = {}) => Object.entries({ name: 'fresh', description: 'Does one thing for people', visibility: 'public', license: 'MIT', ...change })
    .flatMap(([key, value]) => (value === undefined ? [] : [`--${key}`, value]));
  const expectReady = (world) => {
    const live = world.repos['syllik/fresh'];
    const show = (file) => world.git('-C', world.bare('syllik/fresh'), 'show', `master:${file}`);
    assert.equal(world.git('-C', world.bare('syllik/fresh'), 'rev-list', '--count', 'master').trim(), '2');
    assert.match(show('LICENSE'), /licenses\/mit[\s\S]*Copyright \(c\) \d{4} Syllik/u);
    assert.match(show('README.md'), /^# fresh\n\nDoes one thing for people\n/u);
    assert.match(show('.ai/context.md'), /Status: `active`/u);
    assert.equal(live.repo.private, false);
    assert.equal(live.rulesets.length, 1);
    assert.ok(live.rulesets[0].rules.some(({ type }) => type === 'required_status_checks'));
    assert.equal(world.count('POST repos/syllik/repository-template/generate'), 1);
    assert.equal(world.count('push HEAD:refs/heads/master'), 1);
    assert.equal(world.count('push HEAD:refs/heads/chore/register-fresh'), 1);
    assert.equal(world.pulls.length, 1);
  };

  for (const missing of ['name', 'description', 'visibility', 'license']) {
    test(`stops without --${missing}, nothing is sent`, async () => {
      const world = createWorld();
      for (const value of [undefined, ' ']) {
        const { code, errors } = await world.run('create', ...words({ [missing]: value }), '--yes');
        assert.equal(code, 2);
        assert.equal(errors, `Missing: --${missing}. Ask the owner; nothing was created.`);
      }
      assert.deepEqual(world.calls, []);
      assert.deepEqual(world.writes, []);
    });
  }

  test('wrong words stop before any call', async () => {
    const world = createWorld();
    for (const change of [{ name: '..' }, { name: 'a/b' }, { name: 'a b' }, { name: 'deep-dark-factory' }, { visibility: 'internal' }, { license: 'GPL' }, { license: 'toString' },
      { description: 'x'.repeat(121) }, { description: 'a\nb' }, { topics: 'one,two' }, { homepage: 'http://x' }, { visibility: 'private', topics: 'a,b,c,d,e,f' }]) {
      assert.equal((await world.run('create', ...words(change), '--yes')).code, 2, JSON.stringify(change));
    }
    assert.deepEqual(world.calls, []);
  });

  test('a word without -- is refused, a stray `yes` does not confirm', async () => {
    const world = createWorld();
    for (const args of [['create', ...words(), 'yes'], ['create', 'name', 'fresh', ...words({ name: undefined })], ['apply', 'repository', 'syllik/example'], ['check', 'standard', 'x']]) {
      const { code, errors } = await world.run(...args);
      assert.equal(code, 2, args.join(' '));
      assert.match(errors, /^Usage:/u);
    }
    assert.deepEqual(world.calls, []);
  });

  test('without --yes it prints the steps and writes nothing', async () => {
    const world = createWorld();
    const { code, output } = await world.run('create', ...words());
    assert.equal(code, 0);
    assert.match(output, /^1\. public repository syllik\/fresh from syllik\/repository-template$/mu);
    assert.deepEqual(world.writes, []);
    assert.equal(existsSync(path.join(world.folder, 'Desktop')), false);
  });

  test('public: the repository, its rule, and one pull request with the record', async () => {
    const world = createWorld();
    const topics = 'one,two,three,four,five,six';
    const { code, output, errors } = await world.run('create', ...words({ topics, homepage: 'https://example.com' }), '--yes');
    assert.equal(errors, '');
    assert.equal(code, 0, output);
    expectReady(world);
    assert.match(output, /for the owner: merge https:\/\/github\.com\/syllik\/ai-workflow\/pull\/1$/u);
    assert.deepEqual(world.writes.find(({ call }) => call.endsWith('/generate')).body, {
      owner: 'syllik', name: 'fresh', description: 'Does one thing for people', private: false, include_all_branches: false
    });
    const show = (file) => world.git('-C', world.bare('syllik/ai-workflow'), 'show', `chore/register-fresh:${file}`);
    const manifest = parse(show('workspace.yaml'));
    assert.equal(manifest.projects.at(-1).repository, 'syllik/fresh');
    assert.equal(manifest.projects.at(-1).status, 'active');
    assert.equal(show('projects/index.md'), renderProjectIndex(manifest));
    assert.ok(show('standard.yaml').startsWith(readFileSync(DEFAULT_STANDARD_PATH, 'utf8')));
    assert.deepEqual(parse(show('standard.yaml')).repositories.at(-1), {
      repository: 'syllik/fresh', description: 'Does one thing for people', homepage: 'https://example.com', topics: topics.split(','), overrides: {}
    });
    // The branch rule comes right after the push, without the check, and the check later.
    const order = world.writes.map(({ call }) => call);
    assert.equal(order[order.indexOf('push HEAD:refs/heads/master') + 1], 'POST repos/syllik/fresh/rulesets');
    assert.equal(world.count('POST repos/syllik/fresh/rulesets'), 1);
  });

  test('private: nothing about it goes to a public repository', async () => {
    const world = createWorld();
    const { code, output, errors } = await world.run('create', ...words({ visibility: 'private', license: 'all rights reserved' }), '--yes');
    assert.equal(errors, '');
    assert.equal(code, 0, output);
    assert.equal(world.repos['syllik/fresh'].repo.private, true);
    assert.match(world.git('-C', world.bare('syllik/fresh'), 'show', 'master:LICENSE'), /All rights reserved/u);
    assert.equal(world.calls.some((args) => args.join(' ').includes('syllik/ai-workflow')), false);
    assert.equal(world.git('-C', world.bare('syllik/ai-workflow'), 'branch').trim(), '* master');
  });

  for (const visibility of ['private', 'public']) {
    test(`asked ${visibility}, GitHub made the other: nothing is pushed`, async () => {
      const world = createWorld();
      world.visibilityBug = true;
      const { code, errors } = await world.run('create', ...words({ visibility }), '--yes');
      assert.equal(code, 2);
      assert.match(errors, new RegExp(`is (?:public|private) on GitHub, not ${visibility}`, 'u'));
      assert.deepEqual(world.writes.map(({ call }) => call), ['POST repos/syllik/repository-template/generate']);
    });
  }

  test('private that becomes public before the push: nothing is pushed', async () => {
    const world = createWorld();
    world.onWrite = (call) => { if (call === 'git commit') world.repos['syllik/fresh'].repo.private = false; };
    assert.equal((await world.run('create', ...words({ visibility: 'private' }), '--yes')).code, 2);
    assert.equal(world.count('push HEAD:refs/heads/master'), 0);
  });

  for (const [moment, call, commits, sent] of [
    ['while the check runs', 'PUT repos/syllik/fresh/rulesets/9', 1, 0],
    ['before the push of the record', 'git commit', 2, 0],
    ['before the pull request', 'git push', 2, 1]
  ]) {
    test(`public that becomes private ${moment}: nothing more goes to the public repository`, async () => {
      const world = createWorld();
      world.check = null; // green after the first round of settings, so the required check is the last write before the record
      world.onWrite = (done) => {
        if (done.endsWith('/automated-security-fixes')) world.check = 'success';
        if (done === call && world.count('commit') === commits) world.repos['syllik/fresh'].repo.private = true;
      };
      const { code, errors } = await world.run('create', ...words(), '--yes');
      assert.equal(code, 2);
      assert.match(errors, /is private on GitHub, not public/u);
      assert.equal(world.count('commit'), commits);
      assert.equal(world.count('push HEAD:refs/heads/chore/register-fresh'), sent);
      assert.deepEqual(world.pulls, []);
      if (commits === 1) assert.equal(world.calls.some((args) => args.join(' ').includes('syllik/ai-workflow')), false);
    });
  }

  // Stops right after the clone; the next run goes on in this folder.
  async function clonedWorld() {
    const world = createWorld();
    world.onWrite = (call) => { if (call === 'git clone') throw new Error('connection lost'); };
    assert.equal((await world.run('create', ...words(), '--yes')).code, 2);
    world.onWrite = () => {};
    return { world, folder: path.join(world.folder, 'Desktop/WORK/syllik/fresh') };
  }

  test('a push address in the clone does not redirect the push', async () => {
    const { world, folder } = await clonedWorld();
    world.addRepository('syllik/other');
    world.git('-C', folder, 'config', 'remote.origin.pushurl', 'https://github.com/syllik/other.git');
    const { code, errors } = await world.run('create', ...words(), '--yes');
    assert.equal(errors, '');
    assert.equal(code, 0);
    expectReady(world);
    assert.equal(world.git('-C', world.bare('syllik/other'), 'rev-list', '--count', 'master').trim(), '1');
  });

  test('a clone of another repository in the folder stops the run', async () => {
    const { world, folder } = await clonedWorld();
    world.addRepository('syllik/other');
    world.git('-C', folder, 'config', 'remote.origin.url', 'https://github.com/syllik/other.git');
    const before = world.writes.length;
    const { code, errors } = await world.run('create', ...words(), '--yes');
    assert.equal(code, 2);
    assert.match(errors, /is taken/u);
    assert.equal(world.writes.length, before);
  });

  test('a local commit that is not ours is not pushed', async () => {
    const { world, folder } = await clonedWorld();
    writeFileSync(path.join(folder, 'mine.txt'), 'x\n');
    world.git('-C', folder, 'add', '--all');
    world.git('-C', folder, 'commit', '--quiet', '--message', 'mine');
    const { code, errors } = await world.run('create', ...words(), '--yes');
    assert.equal(code, 2);
    assert.match(errors, /has a commit that is not the one of this command/u);
    assert.equal(world.count('push HEAD:refs/heads/master'), 0);
  });

  for (const [title, ours] of [['without our record', false], ['with our record and one more file', true]]) {
    test(`a foreign record branch ${title} gets no pull request`, async () => {
      const world = createWorld();
      const branch = 'chore/register-fresh';
      if (ours) {
        world.onWrite = (call) => { if (call === 'git push' && world.count(`push HEAD:refs/heads/${branch}`) === 1) throw new Error('connection lost'); };
        assert.equal((await world.run('create', ...words(), '--yes')).code, 2);
        world.onWrite = () => {};
      }
      const clone = path.join(world.folder, 'other-clone');
      world.git('clone', '--quiet', world.bare('syllik/ai-workflow'), clone);
      world.git('-C', clone, 'switch', '--quiet', ...(ours ? [] : ['--create']), branch);
      // Without our record only an allowed file is changed, so each of the two limits is needed.
      const file = path.join(clone, ours ? 'new.txt' : 'projects/index.md');
      writeFileSync(file, 'foreign\n');
      world.git('-C', clone, 'add', '--all');
      world.git('-C', clone, 'commit', '--quiet', '--message', 'foreign');
      world.git('-C', clone, 'push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`);
      const { code, errors } = await world.run('create', ...words(), '--yes');
      assert.equal(code, 2);
      assert.match(errors, /the branch chore\/register-fresh of syllik\/ai-workflow is not the one of this command/u);
      assert.deepEqual(world.pulls, []);
    });
  }

  test('interrupted after any write, the same command finishes it and repeats nothing', async () => {
    let stops = 0;
    for (let limit = 1; ; limit += 1) {
      const world = createWorld();
      let seen = 0;
      world.onWrite = () => { seen += 1; if (seen === limit) throw new Error('connection lost'); };
      const first = await world.run('create', ...words(), '--yes');
      if (first.code !== 2) break;
      stops += 1;
      world.onWrite = () => {};
      const { code, output, errors } = await world.run('create', ...words(), '--yes');
      assert.equal(errors, '', `after write ${limit}: ${JSON.stringify(world.writes.at(limit - 1))}`);
      assert.equal(code, 0, output);
      expectReady(world);
    }
    assert.ok(stops > 15, String(stops));
  });

  test('a green check comes later: stops, then goes on', async () => {
    const world = createWorld();
    world.check = null;
    const { code, errors } = await world.run('create', ...words(), '--yes');
    assert.equal(code, 2);
    assert.match(errors, /the check ci is missing on master/u);
    assert.equal(world.slept, 40);
    assert.equal(world.repos['syllik/fresh'].rulesets.length, 1);
    world.check = 'success';
    assert.equal((await world.run('create', ...words(), '--yes')).code, 0);
    expectReady(world);
  });

  test('a repository that this command did not make is not touched', async () => {
    const own = { description: 'Does one thing for people', template_repository: { full_name: 'syllik/repository-template' } };
    for (const [repo, files, reason] of [
      [{ ...own, template_repository: null }, undefined, /was not made by this command/u],
      [{ ...own, description: 'Other' }, undefined, /was not made by this command/u],
      [{ ...own, archived: true }, undefined, /was not made by this command/u],
      [{ ...own, full_name: 'syllik/renamed' }, undefined, /was not made by this command/u],
      [{ ...own, private: true }, undefined, /is private on GitHub, not public/u],
      [own, { 'README.md': 'Foreign\n' }, /the first commit is not the one of the template/u]
    ]) {
      const world = createWorld();
      world.addRepository('syllik/fresh', { repo }, files);
      const { code, errors } = await world.run('create', ...words(), '--yes');
      assert.equal(code, 2);
      assert.match(errors, reason);
      assert.deepEqual(world.writes, []);
    }
  });

  test('another second commit stops, later commits on top do not', async () => {
    for (const [message, sameFirst] of [['foreign', false], ['later', true]]) {
      const world = createWorld();
      if (sameFirst) assert.equal((await world.run('create', ...words(), '--yes')).code, 0);
      else world.addRepository('syllik/fresh', { repo: { description: 'Does one thing for people', template_repository: { full_name: 'syllik/repository-template' } } });
      const clone = path.join(world.folder, 'other-clone');
      world.git('clone', '--quiet', world.bare('syllik/fresh'), clone);
      writeFileSync(path.join(clone, 'new.txt'), 'x\n');
      world.git('-C', clone, 'add', '--all');
      world.git('-C', clone, 'commit', '--quiet', '--message', message);
      world.git('-C', clone, 'push', '--quiet', 'origin', 'HEAD:refs/heads/master');
      const before = world.writes.length;
      const { code, errors } = await world.run('create', ...words(), '--yes');
      assert.equal(code, sameFirst ? 0 : 2, errors);
      assert.equal(world.writes.length, before);
    }
  });

  test('a taken folder and a foreign file in the clone stop the run', async () => {
    const world = createWorld();
    const folder = path.join(world.folder, 'Desktop/WORK/syllik/fresh');
    mkdirSync(folder, { recursive: true });
    assert.match((await world.run('create', ...words(), '--yes')).errors, /is taken/u);
    assert.deepEqual(world.writes, []);
    rmSync(folder, { recursive: true });
    world.onWrite = (call) => { if (call === 'git clone') writeFileSync(path.join(folder, 'README.md'), 'My text\n'); };
    assert.match((await world.run('create', ...words(), '--yes')).errors, /changes of somebody else: README\.md/u);
    assert.equal(readFileSync(path.join(folder, 'README.md'), 'utf8'), 'My text\n');
    assert.equal(world.count('push HEAD:refs/heads/master'), 0);
  });

  test('a template without its rules, their managed blocks or its CI stops the run', async () => {
    for (const [file, text] of [['AGENTS.md'], ['CLAUDE.md'], ['.github/workflows/ci.yml'], ['AGENTS.md', '# Rules\n'], ['CLAUDE.md', '@AGENTS.md\n']]) {
      const { [file]: ignored, ...files } = TEMPLATE_FILES;
      const world = createWorld({ templateFiles: text ? { ...files, [file]: text } : files });
      const { code, errors } = await world.run('create', ...words(), '--yes');
      assert.equal(code, 2, file);
      assert.ok(errors.includes(`syllik/repository-template has no ${text ? 'managed block in ' : ''}${file}`), errors);
      assert.deepEqual(world.writes, []);
    }
  });

  test('another login and a template that is not ready stop the run', async () => {
    const world = createWorld();
    world.login = 'other';
    assert.match((await world.run('create', ...words(), '--yes')).errors, /logged in as other/u);
    world.login = 'syllik';
    world.repos['syllik/repository-template'].repo.default_branch = 'main';
    assert.match((await world.run('create', ...words(), '--yes')).errors, /is not a template with the default branch master/u);
    assert.deepEqual(world.writes, []);
  });
});
