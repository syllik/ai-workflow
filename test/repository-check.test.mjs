import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { run } from '../scripts/repository/cli.mjs';
import { compare } from '../scripts/repository/compare.mjs';
import { createGitHub, NOT_AVAILABLE } from '../scripts/repository/github.mjs';
import { DEFAULT_STANDARD_PATH, loadStandard, settingsFor, validateStandard } from '../scripts/repository/settings.mjs';
import { renderAgentsBlock, renderClaudeBlock } from '../scripts/workspace/render.mjs';
import { DEFAULT_MANIFEST_PATH, loadManifest } from '../scripts/workspace/manifest.mjs';

const manifest = loadManifest(DEFAULT_MANIFEST_PATH);
const standard = loadStandard(DEFAULT_STANDARD_PATH);
standard.repositories = [{ repository: 'syllik/example', description: 'An example', homepage: '', topics: [], overrides: {} }];
validateStandard(standard);

const settings = (isPrivate = false) => structuredClone(settingsFor(standard, 'syllik/example', isPrivate));

function goodState() {
  return {
    repo: {
      private: false, is_template: false, default_branch: 'master', description: 'An example', homepage: null, topics: [],
      allow_squash_merge: true, allow_merge_commit: false, allow_rebase_merge: false, squash_merge_commit_title: 'PR_TITLE',
      squash_merge_commit_message: 'BLANK', delete_branch_on_merge: true, allow_auto_merge: false,
      has_issues: true, has_wiki: false, has_projects: false, has_discussions: false,
      security_and_analysis: { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'enabled' } }
    },
    actions: { enabled: true, sha_pinning_required: true },
    workflowToken: { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false },
    labels: [...standard.defaults.labels.map((label) => ({ ...label, color: label.color.toUpperCase() })), { name: 'extra', color: '000000', description: null }],
    ruleset: {
      enforcement: 'active',
      bypass_actors: [],
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
      rules: [
        { type: 'deletion' }, { type: 'non_fast_forward' }, { type: 'required_linear_history' },
        { type: 'pull_request', parameters: { required_approving_review_count: 0, required_review_thread_resolution: true } },
        { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'ci' }] } }
      ]
    },
    vulnerabilityReports: true,
    dependabotAlerts: true,
    dependabotUpdates: true,
    paths: ['README.md', 'LICENSE', '.gitignore', '.gitleaks.toml', '.gitattributes', '.editorconfig', 'AGENTS.md', 'CLAUDE.md', '.ai/context.md'],
    agents: `# Rules\n\n## A human decides\n\n${renderAgentsBlock(manifest)}`,
    claude: renderClaudeBlock()
  };
}

const notOk = (state, expected = settings()) => compare(state, expected, manifest)
  .filter(({ result }) => result !== 'ok').map(({ key, result }) => `${result}: ${key}`);
const picture = 'by hand: picture for links';

describe('compare', () => {
  test('a repository that follows the standard has only the picture left', () => {
    assert.deepEqual(notOk(goodState()), [picture]);
  });

  test('shows weaker settings as differences', () => {
    const state = goodState();
    state.repo.allow_merge_commit = true;
    state.repo.has_wiki = true;
    state.repo.description = 'Other';
    state.repo.topics = ['one'];
    state.repo.security_and_analysis.secret_scanning.status = 'disabled';
    state.workflowToken.default_workflow_permissions = 'write';
    state.actions.sha_pinning_required = false;
    state.dependabotAlerts = false;
    state.vulnerabilityReports = false;
    state.labels = state.labels.filter(({ name }) => name !== 'bug').map((label) => (label.name === 'question' ? { ...label, color: 'ffffff' } : label));
    assert.deepEqual(notOk(state), [
      'differs: merge.mergeCommit', 'differs: features.wiki', 'differs: actions.defaultToken', 'differs: actions.pinToCommit',
      'differs: label bug', 'differs: label question', 'differs: security.secretScanning', 'differs: security.privateVulnerabilityReports',
      'differs: security.dependabotAlerts', 'differs: description', 'differs: topics', picture
    ]);
  });

  test('a ruleset that protects nothing is not ok', () => {
    const state = goodState();
    state.ruleset.enforcement = 'disabled';
    state.ruleset.conditions.ref_name.include = ['refs/heads/other'];
    state.ruleset.rules = [];
    delete state.ruleset.bypass_actors; // GitHub hides it from a login without admin rights
    assert.deepEqual(notOk(state), [
      ...['enforcement', 'branch', 'pullRequestRequired', 'resolvedThreadsRequired', 'requiredCheck', 'upToDateBranchRequired',
        'linearHistory', 'forcePush', 'deletion', 'bypass'].map((key) => `differs: branchRules.${key}`), picture
    ]);
    state.ruleset = null;
    assert.deepEqual(notOk(state), ['differs: branchRules', picture]);
  });

  test('a bypass entry and an excluded branch are differences', () => {
    const state = goodState();
    state.ruleset.bypass_actors = [{ actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' }];
    state.ruleset.conditions.ref_name.exclude = ['refs/heads/master'];
    assert.deepEqual(notOk(state), ['differs: branchRules.branch', 'differs: branchRules.bypass', picture]);
  });

  test('a stricter live value is not a difference', () => {
    const state = goodState();
    const expected = settings();
    state.ruleset.rules.find(({ type }) => type === 'pull_request').parameters.required_approving_review_count = 1;
    state.ruleset.rules.find(({ type }) => type === 'required_status_checks').parameters.required_status_checks.push({ context: 'lint' });
    expected.actions.pinToCommit = false;
    expected.publicOnly.branchRules.forcePush = true;
    assert.deepEqual(notOk(state, expected), [
      'stricter: actions.pinToCommit', 'stricter: branchRules.approvals', 'stricter: branchRules.requiredCheck', 'stricter: branchRules.forcePush', picture
    ]);
  });

  test('a setting that is null is not compared', () => {
    const state = goodState();
    const expected = settings();
    state.ruleset.rules = state.ruleset.rules.filter(({ type }) => type !== 'required_status_checks');
    state.repo.has_wiki = true;
    Object.assign(expected.publicOnly.branchRules, { requiredCheck: null, upToDateBranchRequired: null });
    expected.features = null;
    assert.deepEqual(notOk(state, expected), [picture]);
  });

  test('a private repository shows what the plan does not have and needs only a description', () => {
    const state = goodState();
    Object.assign(state.repo, { private: true, description: 'Any text', topics: ['any'], security_and_analysis: undefined });
    Object.assign(state, { ruleset: NOT_AVAILABLE, vulnerabilityReports: NOT_AVAILABLE });
    const unavailable = ['not available: branchRules', 'not available: security.privateVulnerabilityReports'];
    assert.deepEqual(notOk(state, settings(true)), unavailable);
    state.repo.description = null;
    assert.deepEqual(notOk(state, settings(true)), [...unavailable, 'differs: description']);
  });

  test('a public repository without a record and with another default branch', () => {
    const state = goodState();
    state.repo.default_branch = 'main';
    assert.deepEqual(notOk(state, { ...settings(), texts: null }), ['by hand: defaultBranch', 'differs: record in standard.yaml', picture]);
  });

  test('files: a template needs no licence, CI is asked only from code', () => {
    const state = goodState();
    state.paths = state.paths.filter((file) => file !== 'LICENSE' && file !== '.editorconfig');
    assert.deepEqual(notOk(state), ['differs: file LICENSE', 'differs: file .editorconfig', picture]);
    state.repo.is_template = true;
    state.paths.push('app/package.json');
    assert.deepEqual(notOk(state), ['differs: file .editorconfig', 'differs: CI workflow', 'differs: file .github/dependabot.yml', picture]);
    state.paths.push('.github/workflows/ci.yml', '.github/dependabot.yml');
    assert.deepEqual(notOk(state), ['differs: file .editorconfig', picture]);
  });

  test('managed blocks: missing, old and Windows line ends', () => {
    const state = goodState();
    state.claude = '@AGENTS.md\n';
    state.agents = state.agents.replace('Canonical root', 'Old root').replace('## A human decides', '');
    assert.deepEqual(notOk(state), ['differs: AGENTS.md, list "A human decides"', 'differs: AGENTS.md, managed block', 'differs: CLAUDE.md, managed block', picture]);
    state.agents = goodState().agents.replaceAll('\n', '\r\n');
    state.claude = renderClaudeBlock();
    assert.deepEqual(notOk(state), [picture]);
  });
});

describe('check command', () => {
  function fakeGitHub(change = () => {}) {
    const state = goodState();
    change(state);
    const base = 'repos/syllik/example';
    const content = (text) => ({ encoding: 'base64', content: Buffer.from(text).toString('base64') });
    // The text of the example in this fake is the one of a real public record.
    const record = loadStandard(DEFAULT_STANDARD_PATH).repositories.find(({ repository }) => repository === 'syllik/syllik');
    const answers = {
      [base]: { ...state.repo, description: record.description, homepage: record.homepage },
      [`${base}/actions/permissions`]: state.actions,
      [`${base}/actions/permissions/workflow`]: state.workflowToken,
      [`${base}/labels?per_page=100`]: [state.labels],
      [`${base}/rulesets?per_page=100`]: [{ id: 7, name: 'master protect' }],
      [`${base}/rulesets/7`]: { ...state.ruleset, rules: JSON.parse(JSON.stringify(state.ruleset.rules).replace('"ci"', '"profile-ci"')) },
      [`${base}/private-vulnerability-reporting`]: { enabled: true },
      [`${base}/vulnerability-alerts`]: '',
      [`${base}/automated-security-fixes`]: { enabled: true, paused: false },
      [`${base}/git/trees/HEAD?recursive=1`]: { truncated: false, tree: state.paths.map((file) => ({ path: file, type: 'blob' })) },
      [`${base}/contents/AGENTS.md`]: content(state.agents),
      [`${base}/contents/CLAUDE.md`]: content(state.claude)
    };
    return createGitHub(async (args) => {
      if (args[0] === 'repo') return JSON.stringify([{ nameWithOwner: 'syllik/syllik' }, { nameWithOwner: 'syllik/deep-dark-factory' }]);
      const answer = answers[args[3].replace('repos/syllik/syllik', base)];
      if (answer === undefined) throw Object.assign(new Error('Command failed'), { stderr: 'gh: Server Error (HTTP 500)' });
      return typeof answer === 'string' ? answer : JSON.stringify(answer);
    });
  }

  async function check(args, github) {
    const output = [];
    const errors = [];
    const code = await run(args, { github, out: (line) => output.push(line), err: (line) => errors.push(line) });
    return { code, output, errors };
  }

  test('exit 0: skips the repositories of `skip`, names the picture once', async () => {
    const { code, output, errors } = await check(['check'], fakeGitHub());
    assert.deepEqual(errors, []);
    assert.equal(code, 0);
    assert.equal(output.length, 2);
    assert.match(output[0], /^by hand: picture for links .*: syllik\/syllik$/u);
    assert.match(output[1], /^1 repository: \d+ ok, 0 differs, 0 stricter, 0 not available, 1 by hand$/u);
  });

  test('exit 1: prints the line that differs', async () => {
    const { code, output } = await check(['check', '--repository', 'syllik/syllik'], fakeGitHub((state) => { state.repo.has_wiki = true; }));
    assert.equal(code, 1);
    assert.deepEqual(output.slice(0, 2), ['syllik/syllik', '  differs: features.wiki is true, expected false']);
  });

  test('exit 2: a failed call, a wrong argument, a repository outside the list', async () => {
    const failed = await check(['check'], createGitHub(async (args) => {
      if (args[0] === 'repo') return '[{"nameWithOwner":"syllik/example"}]';
      throw Object.assign(new Error('Command failed'), { stderr: 'gh: Server Error (HTTP 500)' });
    }));
    assert.equal(failed.code, 2);
    assert.match(failed.errors[0], /^syllik\/example: .*HTTP 500/u);
    for (const args of [[], ['apply'], ['check', '--yes'], ['check', '--repository'], ['check', '--repository', 'syllik/deep-dark-factory'], ['check', '--standard', '/nowhere']]) {
      assert.equal((await check(args, fakeGitHub())).code, 2, args.join(' '));
    }
  });
});
