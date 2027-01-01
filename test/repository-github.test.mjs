import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createGitHub, NOT_AVAILABLE } from '../scripts/repository/github.mjs';

const failure = (message, status) => Object.assign(new Error('Command failed'), { stderr: `gh: ${message} (HTTP ${status})\n` });

function fake(answers, calls = []) {
  return createGitHub(async (args) => {
    calls.push(args);
    const answer = answers[args[3]] ?? failure('Not Found', 404);
    if (answer instanceof Error) throw answer;
    return typeof answer === 'string' ? answer : JSON.stringify(answer);
  });
}

describe('GitHub calls', () => {
  test('only GET and only the listed paths reach gh', async () => {
    const calls = [];
    const github = fake({ 'repos/syllik/example': { private: false } }, calls);
    assert.deepEqual(await github.request('GET', 'repos/syllik/example'), { private: false });
    assert.deepEqual(calls, [['api', '--method', 'GET', 'repos/syllik/example']]);
    for (const [method, path] of [
      ['POST', 'repos/syllik/example'],
      ['DELETE', 'repos/syllik/example'],
      ['GET', 'user'],
      ['GET', 'repos/syllik/..'],
      ['GET', 'repos/syllik/example/actions/secrets'],
      ['GET', 'repos/syllik/example/contents/.env'],
      ['GET', 'repos/syllik/example/rulesets/1/../2'],
      ['GET', 'repos/syllik/example\n--method=POST'],
      ['GET', '--method=POST']
    ]) await assert.rejects(github.request(method, path), /Call not allowed/u);
    assert.equal(calls.length, 1);
  });

  test('the list leaves out archived repositories and forks', async () => {
    const calls = [];
    const github = createGitHub(async (args) => { calls.push(args); return '[{"nameWithOwner":"syllik/example"}]'; });
    assert.deepEqual(await github.list('syllik'), ['syllik/example']);
    assert.equal(calls[0].includes('--no-archived') && calls[0].includes('--source'), true);
    await assert.rejects(github.list('--help'), /Call not allowed/u);
  });

  test('"not available" is only the known answers', async () => {
    const upgrade = failure('Upgrade to GitHub Pro or make this repository public to enable this feature.', 403);
    const rulesets = 'repos/syllik/example/rulesets?per_page=100';
    assert.equal(await fake({ [rulesets]: upgrade }).ruleset('syllik/example', 'master protect'), NOT_AVAILABLE);
    await assert.rejects(fake({ [rulesets]: failure('Forbidden', 403) }).ruleset('syllik/example', 'master protect'), /HTTP 403/u);
    await assert.rejects(fake({}).ruleset('syllik/example', 'master protect'), /HTTP 404/u);

    assert.equal(await fake({}).vulnerabilityReports('syllik/example', true), NOT_AVAILABLE);
    await assert.rejects(fake({}).vulnerabilityReports('syllik/example', false), /HTTP 404/u);
  });

  test('the ruleset is read by its id', async () => {
    const github = fake({
      'repos/syllik/example/rulesets?per_page=100': [{ id: 1, name: 'tags' }, { id: 2, name: 'master protect' }],
      'repos/syllik/example/rulesets/2': { id: 2, rules: [] }
    });
    assert.deepEqual(await github.ruleset('syllik/example', 'master protect'), { id: 2, rules: [] });
    assert.equal(await github.ruleset('syllik/example', 'other'), null);
  });

  test('Dependabot alerts are off only with the known answer', async () => {
    const path = 'repos/syllik/example/vulnerability-alerts';
    assert.equal(await fake({ [path]: '' }).dependabotAlerts('syllik/example'), true);
    assert.equal(await fake({ [path]: failure('Vulnerability alerts are disabled.', 404) }).dependabotAlerts('syllik/example'), false);
    await assert.rejects(fake({}).dependabotAlerts('syllik/example'), /HTTP 404/u);
  });

  test('paused Dependabot updates are off', async () => {
    const path = 'repos/syllik/example/automated-security-fixes';
    assert.equal(await fake({ [path]: { enabled: true, paused: false } }).dependabotUpdates('syllik/example'), true);
    assert.equal(await fake({ [path]: { enabled: true, paused: true } }).dependabotUpdates('syllik/example'), false);
  });
});
