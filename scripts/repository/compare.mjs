import { markerState, renderAgentsBlock, renderClaudeBlock } from '../workspace/render.mjs';
import { NOT_AVAILABLE, RULESET_NAME } from './github.mjs';

export const PICTURE = 'picture for links';

const FILES = ['README.md', 'LICENSE', '.gitignore', '.gitleaks.toml', '.gitattributes', '.editorconfig', 'AGENTS.md', 'CLAUDE.md', '.ai/context.md'];
const CODE = /^\.github\/workflows(?:\/|$)|(?:^|\/)(?:package\.json|pyproject\.toml|requirements\.txt|Cargo\.toml|go\.mod|Gemfile|composer\.json|pom\.xml|build\.gradle(?:\.kts)?|Package\.swift|pubspec\.yaml)$/u;

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const isOn = (live) => live === true;
const isOff = (live) => live === false;
const enabled = (setting) => (setting ? setting.status === 'enabled' : undefined);

function line(key, live, expected, stricter = () => false) {
  let result = 'differs';
  if (same(live, expected)) result = 'ok';
  else if (stricter(live, expected)) result = 'stricter';
  return { key, result, live, expected };
}

// Compares the keys of `live`. A setting that is null in the standard is switched off and gives no line.
function section(name, live, expected, stricter = {}) {
  if (expected === null) return [];
  return Object.keys(live)
    .filter((key) => expected[key] !== null)
    .map((key) => line(`${name}.${key}`, live[key], expected[key], stricter[key]));
}

function compareLabels(live, expected) {
  return (expected ?? []).map(({ name, color, description }) => {
    const label = live.find((entry) => entry.name === name);
    return line(`label ${name}`, label ? { color: label.color.toLowerCase(), description: label.description } : 'missing', { color, description });
  });
}

function compareRuleset(ruleset, expected, defaultBranch) {
  if (ruleset === NOT_AVAILABLE) return [{ key: 'branchRules', result: NOT_AVAILABLE }];
  if (!expected) return [];
  if (ruleset === null) return [line('branchRules', 'missing', RULESET_NAME)];
  const rules = new Map(ruleset.rules.map(({ type, parameters }) => [type, parameters]));
  const pullRequest = rules.get('pull_request');
  const status = rules.get('required_status_checks');
  const checks = (status?.required_status_checks ?? []).map(({ context }) => context);
  const { include, exclude } = ruleset.conditions.ref_name;
  const covered = exclude.length === 0 && ['~ALL', '~DEFAULT_BRANCH', `refs/heads/${defaultBranch}`].some((ref) => include.includes(ref));
  return [
    line('branchRules.enforcement', ruleset.enforcement, 'active'),
    line('branchRules.branch', covered ? defaultBranch : { include, exclude }, defaultBranch),
    ...section('branchRules', {
      pullRequestRequired: rules.has('pull_request'),
      approvals: pullRequest?.required_approving_review_count ?? 0,
      resolvedThreadsRequired: pullRequest?.required_review_thread_resolution ?? false,
      requiredCheck: checks.length === 1 ? checks[0] : checks,
      upToDateBranchRequired: status?.strict_required_status_checks_policy ?? false,
      linearHistory: rules.has('required_linear_history'),
      forcePush: !rules.has('non_fast_forward'),
      deletion: !rules.has('deletion'),
      bypass: ruleset.bypass_actors
    }, expected, {
      pullRequestRequired: isOn,
      approvals: (live, wanted) => live > wanted,
      resolvedThreadsRequired: isOn,
      requiredCheck: (live, wanted) => live.includes(wanted) && Array.isArray(live),
      upToDateBranchRequired: isOn,
      linearHistory: isOn,
      forcePush: isOff,
      deletion: isOff
    })
  ];
}

function compareTexts(repo, texts) {
  if (repo.private) return [line('description', repo.description ? 'present' : 'missing', 'present')];
  if (texts === null) return [line('record in standard.yaml', 'missing', 'present')];
  return [
    line('description', repo.description ?? '', texts.description),
    line('homepage', repo.homepage ?? '', texts.homepage),
    line('topics', [...repo.topics].sort(), [...texts.topics].sort())
  ];
}

function compareFiles(paths, isTemplate) {
  const present = (key, found) => line(key, found ? 'present' : 'missing', 'present');
  const lines = FILES.filter((file) => file !== 'LICENSE' || !isTemplate).map((file) => present(`file ${file}`, paths.includes(file)));
  if (!paths.some((file) => CODE.test(file))) return lines;
  return [
    ...lines,
    present('CI workflow', paths.some((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/u.test(file))),
    present('file .github/dependabot.yml', paths.some((file) => /^\.github\/dependabot\.ya?ml$/u.test(file)))
  ];
}

function compareBlock(file, source, name, rendered) {
  if (source === null) return []; // the line of the file already says that it is missing
  const text = source.replaceAll('\r\n', '\n');
  const marker = markerState(text, name);
  let live = marker.kind;
  if (live === 'valid') live = text.slice(marker.startIndex, marker.endIndex + marker.end.length) === rendered.trimEnd() ? 'current' : 'old';
  return [line(`${file}, managed block`, live, 'current')];
}

// Live state of one repository and its settings -> lines { key, result, live, expected }.
export function compare(state, settings, manifest) {
  const { repo } = state;
  const scanning = repo.security_and_analysis;
  const lines = [
    { ...line('defaultBranch', repo.default_branch, settings.defaultBranch), ...(repo.default_branch !== settings.defaultBranch && { result: 'by hand' }) },
    ...section('merge', {
      squash: repo.allow_squash_merge,
      mergeCommit: repo.allow_merge_commit,
      rebase: repo.allow_rebase_merge,
      squashTitle: repo.squash_merge_commit_title,
      squashMessage: repo.squash_merge_commit_message,
      deleteBranchOnMerge: repo.delete_branch_on_merge,
      autoMerge: repo.allow_auto_merge
    }, settings.merge),
    ...section('features', {
      issues: repo.has_issues,
      wiki: repo.has_wiki,
      projects: repo.has_projects,
      discussions: repo.has_discussions
    }, settings.features),
    ...section('actions', {
      defaultToken: state.workflowToken.default_workflow_permissions,
      canApprovePullRequests: state.workflowToken.can_approve_pull_request_reviews,
      pinToCommit: state.actions.sha_pinning_required
    }, settings.actions, { defaultToken: (live) => live === 'read', canApprovePullRequests: isOff, pinToCommit: isOn }),
    ...compareLabels(state.labels, settings.labels),
    ...compareRuleset(state.ruleset, settings.publicOnly?.branchRules, repo.default_branch)
  ];
  if (state.vulnerabilityReports === NOT_AVAILABLE) lines.push({ key: 'security.privateVulnerabilityReports', result: NOT_AVAILABLE });
  else {
    lines.push(...section('security', {
      secretScanning: enabled(scanning?.secret_scanning),
      pushProtection: enabled(scanning?.secret_scanning_push_protection),
      privateVulnerabilityReports: state.vulnerabilityReports
    }, settings.publicOnly?.security ?? null, { secretScanning: isOn, pushProtection: isOn, privateVulnerabilityReports: isOn }));
  }
  lines.push(
    ...section('security', {
      dependabotAlerts: state.dependabotAlerts,
      dependabotUpdates: state.dependabotUpdates
    }, settings.security, { dependabotAlerts: isOn, dependabotUpdates: isOn }),
    ...compareTexts(repo, settings.texts),
    ...compareFiles(state.paths, repo.is_template)
  );
  if (state.agents !== null) lines.push(line('AGENTS.md, list "A human decides"', /^#+ A human decides\s*$/mu.test(state.agents) ? 'present' : 'missing', 'present'));
  lines.push(
    ...compareBlock('AGENTS.md', state.agents, 'agents-routing', renderAgentsBlock(manifest)),
    ...compareBlock('CLAUDE.md', state.claude, 'claude-routing', renderClaudeBlock())
  );
  if (!repo.private) lines.push({ key: PICTURE, result: 'by hand' });
  return lines;
}

export const show = (value) => (typeof value === 'string' && /^[\w ./-]+$/u.test(value) ? value : JSON.stringify(value) ?? 'not visible');

export const describeLine = ({ key, result, live, expected }) => `${result}: ${key}${expected === undefined ? '' : ` is ${show(live)}, expected ${show(expected)}`}`;
