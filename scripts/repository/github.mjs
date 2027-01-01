import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const NOT_AVAILABLE = 'not available';

const REPOSITORY = String.raw`repos/[A-Za-z0-9-]+/(?!\.{1,2}(?:/|$))[A-Za-z0-9._-]{1,100}`;
const ALLOWED_PATHS = [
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
].map((path) => new RegExp(`^${REPOSITORY}${path}$`, 'u'));

async function runGh(args) {
  const { stdout } = await promisify(execFile)('gh', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

// The only place that calls `gh`. It reads; there is no way to write through it.
export function createGitHub(gh = runGh) {
  async function call(args) {
    try {
      return await gh(args);
    } catch (error) {
      const message = String(error.stderr || error.message).trim();
      throw Object.assign(new Error(message), { status: Number(/\(HTTP (\d+)\)/u.exec(message)?.[1]) });
    }
  }

  async function request(method, path) {
    if (method !== 'GET' || !ALLOWED_PATHS.some((allowed) => allowed.test(path))) throw new Error(`Call not allowed: ${method} ${path}`);
    const pages = path.endsWith('/labels?per_page=100') ? ['--paginate', '--slurp'] : [];
    const body = await call(['api', '--method', 'GET', path, ...pages]);
    return body === '' ? null : JSON.parse(body);
  }

  async function list(owner) {
    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/u.test(owner)) throw new Error(`Call not allowed: list of ${owner}`);
    const body = await call(['repo', 'list', owner, '--no-archived', '--source', '--limit', '1000', '--json', 'nameWithOwner']);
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
