import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';
import { assess, findWindows, handle, placesFor } from '../hooks/limits-balancer.mjs';

const hook = fileURLToPath(new URL('../hooks/limits-balancer.mjs', import.meta.url));
const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2030-01-10T12:00:00Z');
const USAGE_TOOL = 'mcp__ccd_session_mgmt__get_usage';

let dir, stateDir, configPath, now, warnings;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'limits balancer '));
  stateDir = join(dir, 'state');
  configPath = join(dir, 'config.json');
  now = T0;
  warnings = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const send = (input) => handle(input, { now, stateDir, configPath, warn: (line) => warnings.push(line) });
const launch = (session_id, extra = {}) =>
  send({ hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id, tool_input: { subagent_type: 'scout' }, ...extra });
const start = (session_id, agent_id) => send({ hook_event_name: 'SubagentStart', session_id, agent_id, agent_type: 'scout' });
const stop = (session_id, agent_id) => send({ hook_event_name: 'SubagentStop', session_id, agent_id, agent_type: 'scout' });
const tool = (session_id, extra = {}) =>
  send({ hook_event_name: 'PostToolUse', tool_name: 'Read', session_id, tool_response: {}, ...extra });
const plan = (five, week, fiveLeft = 2 * HOUR, weekLeft = 84 * HOUR) => ({
  plan: {
    windows: [
      { label: '5-hour limit', percentUsed: five, resetsAt: new Date(now + fiveLeft).toISOString() },
      { label: 'Weekly · all models', percentUsed: week, resetsAt: new Date(now + weekLeft).toISOString() },
      { label: 'Weekly · one model', percentUsed: 99, resetsAt: new Date(now + weekLeft).toISOString() },
    ],
  },
});
const usage = (...args) => tool('reader', { tool_name: USAGE_TOOL, tool_response: plan(...args) });
const OK = [10, 10], FAST = [75, 10], LOW = [86, 10], EMPTY = [96, 10];
const reason = (out) => {
  assert.equal(out?.hookSpecificOutput?.permissionDecision, 'deny');
  return out.hookSpecificOutput.permissionDecisionReason;
};
const allowed = (out) => assert.equal(out, null);
const state = () => JSON.parse(readFileSync(join(stateDir, 'state.json'), 'utf8'));

function configure(config = { rank: { release: 1, app: 2 }, caps: { site: 1 }, defaultRank: 3 }) {
  const journalsDir = join(dir, 'journals');
  mkdirSync(journalsDir, { recursive: true });
  for (const role of ['release', 'app', 'site']) {
    writeFileSync(join(journalsDir, `${role}.md`), `# ${role}\nSession: ${role}-session (any note)\n`);
  }
  writeFileSync(configPath, JSON.stringify({ journalsDir, ...config }));
}

const level = (five, fiveLeft, week, weekLeft) =>
  assess({ fiveHour: { used: five, resetsAt: T0 + fiveLeft }, weekly: { used: week, resetsAt: T0 + weekLeft } }, T0).level;

test('levels: the three checks of the design', () => {
  assert.equal(level(91, 62 * MIN, 0, 84 * HOUR), 'LOW');
  assert.equal(level(0, 2 * HOUR, 66, 106.5 * HOUR), 'FAST');
  assert.equal(level(0, 2 * HOUR, 40, 98 * HOUR), 'OK');
});

test('levels: thresholds, pace, close reset, the worse window', () => {
  const quietWeek = [0, 84 * HOUR];
  const quietFive = [0, 2 * HOUR];
  for (const [used, left, expected] of [
    [69, 4 * HOUR, 'OK'], [70, 2 * HOUR, 'FAST'], [70, HOUR, 'OK'], [84, HOUR, 'OK'], [85, HOUR, 'LOW'],
    [94, HOUR, 'LOW'], [95, HOUR, 'EMPTY'], [99, 20 * MIN, 'OK'], [99, 21 * MIN, 'EMPTY'],
  ]) assert.equal(level(used, left, ...quietWeek), expected, `5-hour ${used} ${left / MIN}`);
  for (const [used, left, expected] of [
    [39, 160 * HOUR, 'OK'], [40, 130 * HOUR, 'FAST'], [80, 84 * HOUR, 'LOW'], [80, 60 * HOUR, 'OK'],
    [90, HOUR, 'LOW'], [97, HOUR, 'EMPTY'], [99, 20 * MIN, 'OK'],
  ]) assert.equal(level(...quietFive, used, left), expected, `weekly ${used} ${left / HOUR}`);
  assert.equal(level(86, HOUR, 97, 10 * HOUR), 'EMPTY');
  assert.deepEqual(['OK', 'FAST', 'LOW', 'EMPTY'].map(placesFor), [5, 4, 2, 1]);
});

test('a window without a reset time is rated by the used share', () => {
  const windows = findWindows({ plan: { windows: [{ label: '5-hour limit', percentUsed: 96, resetsAt: null }] } });
  assert.deepEqual(assess(windows, T0), { level: 'EMPTY', resetsAt: 0 });
});

test('the usage answer is found in a string, an object and content blocks', () => {
  const answer = plan(...OK);
  const text = JSON.stringify(answer);
  for (const response of [
    answer, text, `Usage:\n${text}\n`, [{ type: 'text', text }], { content: [{ type: 'text', text }] }, { structuredContent: answer },
  ]) {
    const windows = findWindows(response);
    assert.equal(windows?.fiveHour.used, 10);
    assert.equal(windows.weekly.used, 10);
    assert.equal(windows.fiveHour.resetsAt, now + 2 * HOUR);
  }
  for (const response of [null, 'error', '{broken', [], { plan: { windows: [] } }, { plan: { windows: [null] } }]) {
    assert.equal(findWindows(response), null);
  }
  tool('a', { tool_name: USAGE_TOOL, tool_response: 'Tool failed' });
  assert.match(warnings.join(), /not understood/);
  assert.equal(existsSync(join(stateDir, 'usage.json')), false);
});

test('OK: 5 per session, sessions do not count against each other', () => {
  usage(...OK);
  for (let i = 0; i < 5; i++) allowed(launch('a'));
  assert.match(reason(launch('a')), /level OK/);
  allowed(launch('b'));
});

test('FAST 4, LOW 2 and EMPTY 1 are shared by all sessions', () => {
  for (const [numbers, places, name] of [[FAST, 4, 'FAST'], [LOW, 2, 'LOW'], [EMPTY, 1, 'EMPTY']]) {
    rmSync(stateDir, { recursive: true, force: true });
    usage(...numbers);
    for (let i = 0; i < places; i++) allowed(launch(`session-${i}`));
    const text = reason(launch('late'));
    assert.match(text, new RegExp(`level ${name}`));
    assert.match(text, new RegExp(`5-hour ${numbers[0]}%, weekly ${numbers[1]}%`));
    assert.match(text, /session- \d/);
    assert.match(text, /Try again .*20\d\d-\d\d-\d\d \d\d:\d\d/);
    assert.match(text, /CronCreate/);
  }
});

test('the last free place is kept for an active session of better rank', () => {
  configure();
  usage(...LOW);
  tool('release-session');
  allowed(launch('app-session'));
  assert.match(reason(launch('app-session')), /better rank/);
  allowed(launch('release-session'));
  assert.match(reason(launch('release-session')), /app 1, release 1/);

  rmSync(stateDir, { recursive: true });
  usage(...LOW);
  tool('release-session');
  now += 9 * MIN;
  usage(...LOW);
  now += 7 * MIN; // release was last seen 16 minutes ago
  allowed(launch('app-session'));
  allowed(launch('app-session'));
});

test('EMPTY serves rank 1 only', () => {
  configure();
  usage(...EMPTY);
  assert.match(reason(launch('app-session')), /rank 1/);
  allowed(launch('release-session'));
});

test('a cap holds on every level, also without data, and grants nothing', () => {
  configure({ caps: { site: 1, app: 9 } });
  usage(...OK);
  allowed(launch('site-session'));
  assert.match(reason(launch('site-session')), /cap .*1/);
  for (let i = 0; i < 5; i++) allowed(launch('app-session'));
  reason(launch('app-session'));
  now += 11 * MIN;
  start('site-session', 's1');
  assert.match(reason(launch('site-session')), /cap .*1/);
});

test('SubagentStart replaces the reservation, SubagentStop frees the place', () => {
  usage(...LOW);
  allowed(launch('a'));
  allowed(launch('a'));
  start('a', 'one');
  start('a', 'two');
  assert.deepEqual(state().agents.map((x) => x.id), ['one', 'two']);
  reason(launch('b'));
  stop('a', 'one');
  allowed(launch('b'));
  start('b', 'three');
  start('b', 'three');
  assert.equal(state().agents.length, 2);
});

test('TaskStop by id frees the place, an unknown id changes nothing', () => {
  const stopTask = (tool_input, extra) => tool('a', { tool_name: 'TaskStop', tool_input, ...extra });
  usage(...LOW);
  start('a', 'a1');
  start('b', 'b1');
  reason(launch('a'));
  const before = state().agents;
  for (const input of [{ task_id: 'shell-1' }, { shell_id: 'shell-1' }, {}, undefined]) stopTask(input);
  assert.deepEqual(state().agents, before);
  stopTask({ task_id: 'a1' });
  assert.deepEqual(state().agents.map((x) => x.id), ['b1']);
  allowed(launch('a'));
  stopTask({ shell_id: 'b1' }, { agent_id: 'parent' });
  assert.deepEqual(state().agents.map((x) => x.id), [undefined]); // the reservation stays
  stopTask({});
  assert.equal(state().agents.length, 1);
});

test('a reservation expires after 2 minutes, a running entry after 2 hours', () => {
  usage(...EMPTY);
  allowed(launch('a'));
  now += 2 * MIN - 1;
  reason(launch('b'));
  now += 2;
  allowed(launch('b'));
  start('b', 'one');
  now += 2 * HOUR - MIN;
  usage(...EMPTY);
  reason(launch('c'));
  now += MIN + 1;
  allowed(launch('c'));
});

test('stale data: asked once, then allowed; the asking repeats after 5 minutes', () => {
  assert.match(reason(launch('a')), /call mcp__ccd_session_mgmt__get_usage \(load it with ToolSearch if needed\), then repeat/);
  reason(launch('a')); // second launch of the same message
  now += 10_000;
  allowed(launch('a'));
  assert.match(warnings.join(), /no fresh usage data/);
  reason(launch('b'));
  now += 5 * MIN;
  reason(launch('a'));
  usage(...OK);
  allowed(launch('a'));
  now += 10 * MIN + 1;
  reason(launch('a'));
});

test('a repeat on stale data is decided by the last known level until the window resets', () => {
  configure();
  usage(...EMPTY);
  now += 11 * MIN;
  assert.match(reason(launch('app-session')), /get_usage/);
  now += 10_000;
  assert.match(reason(launch('app-session')), /level EMPTY from old data \(5-hour 96%, weekly 10%\)/);
  reason(launch('release-session'));
  now += 10_000;
  allowed(launch('release-session'));

  now = T0 + 2 * HOUR + MIN; // the 5-hour window has reset, the weekly one is OK
  reason(launch('app-session'));
  now += 10_000;
  for (let i = 0; i < 5; i++) allowed(launch('app-session'));
  assert.match(reason(launch('app-session')), /5 per session/);

  now = T0 + 85 * HOUR; // both have reset
  reason(launch('app-session'));
  now += 10_000;
  for (let i = 0; i < 6; i++) allowed(launch('app-session'));
});

test('clock set back: marks from the future are dropped, the stale refusal still comes once', () => {
  configure();
  usage(...LOW);
  tool('release-session');
  assert.notEqual(tool('app-session'), null);
  start('app-session', 'one');
  allowed(launch('release-session'));
  now -= HOUR;
  assert.match(reason(launch('app-session')), /get_usage/); // data from the future is stale
  assert.deepEqual(state().agents, []);
  now -= HOUR; // the refusal itself is now in the future
  assert.match(reason(launch('app-session')), /get_usage/);
  now += 10_000;
  allowed(launch('app-session'));
  usage(...LOW);
  allowed(launch('app-session')); // the last place: release was seen in the future only
  tool('release-session');
  assert.notEqual(tool('app-session'), null); // the old note does not count either
});

test('an entry that a parallel launch wrote a moment later still counts', () => {
  usage(...EMPTY);
  now += 1_000;
  allowed(launch('a'));
  now -= 500;
  reason(launch('b'));
});

test('no place is kept for a better session that has reached its cap', () => {
  configure({ rank: { release: 1, app: 2 }, caps: { release: 1 }, defaultRank: 3 });
  usage(...FAST);
  tool('release-session');
  for (let i = 0; i < 3; i++) allowed(launch('app-session'));
  assert.match(reason(launch('app-session')), /better rank/);

  rmSync(stateDir, { recursive: true });
  usage(...FAST);
  allowed(launch('release-session'));
  for (let i = 0; i < 3; i++) allowed(launch('app-session'));
});

test('a window that has been reset makes the data stale', () => {
  usage(96, 10, 5 * MIN);
  now += 6 * MIN;
  assert.match(reason(launch('a')), /get_usage/);
});

test('a call from inside a subagent is always allowed', () => {
  allowed(launch('a', { agent_id: 'one' }));
  usage(...EMPTY);
  allowed(launch('a'));
  allowed(launch('a', { agent_id: 'one' }));
});

test('note on LOW and EMPTY: worse rank only, once per 30 minutes, not to subagents', () => {
  configure();
  usage(...LOW);
  assert.equal(tool('release-session'), null);
  assert.equal(tool('app-session', { agent_id: 'one' }), null);
  const out = tool('app-session');
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.match(out.hookSpecificOutput.additionalContext, /finish the step.*save.*stop.*CronCreate/is);
  now += 29 * MIN;
  tool('release-session');
  assert.equal(tool('app-session'), null);
  now += MIN + 1;
  assert.notEqual(tool('app-session'), null);
  usage(...FAST);
  now += 31 * MIN;
  tool('release-session');
  assert.equal(tool('app-session'), null);
});

test('missing, broken or unreadable config means the same rank for all', () => {
  usage(...EMPTY);
  tool('b');
  assert.equal(tool('a'), null);
  allowed(launch('a'));
  for (const text of ['{broken', 'null', JSON.stringify({ journalsDir: join(dir, 'absent'), rank: { release: 1 }, defaultRank: 3 })]) {
    rmSync(stateDir, { recursive: true });
    writeFileSync(configPath, text);
    usage(...EMPTY);
    allowed(launch('a'));
  }
  assert.match(warnings.join(), /config/);
});

test('broken state and usage files do not block', () => {
  usage(...OK);
  for (const text of ['{broken', 'null', '{"agents":[null,5],"asks":7}']) {
    writeFileSync(join(stateDir, 'state.json'), text);
    allowed(launch('a'));
    assert.equal(state().agents.length, 1);
  }
  for (const text of ['{broken', 'null', '{"at":1}']) {
    writeFileSync(join(stateDir, 'usage.json'), text);
    assert.equal(tool('a'), null);
  }
});

test('files are private; an abandoned lock is taken over, a fresh one is respected', () => {
  usage(...OK);
  const lock = join(stateDir, 'lock');
  writeFileSync(lock, '');
  assert.throws(() => launch('a'), /lock/);
  utimesSync(lock, new Date(0), new Date(0));
  allowed(launch('a'));
  assert.equal(existsSync(lock), false);
  for (const name of ['state.json', 'usage.json', 'sessions/a']) assert.equal(statSync(join(stateDir, name)).mode & 0o777, 0o600, name);
  assert.deepEqual(readdirSync(stateDir).sort(), ['sessions', 'state.json', 'usage.json']);
});

test('as a process: denies, counts parallel launches, fails open', async () => {
  const env = { ...process.env, HOME: dir };
  const run = (input) => {
    const result = spawnSync(process.execPath, [hook], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env });
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  now = Date.now();
  run({ hook_event_name: 'PostToolUse', tool_name: USAGE_TOOL, session_id: 'a', tool_response: plan(...LOW) });
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: 'a', tool_input: {} };
  const { spawn } = await import('node:child_process');
  const outputs = await Promise.all(Array.from({ length: 5 }, () => new Promise((resolve) => {
    const child = spawn(process.execPath, [hook], { env });
    let text = '';
    child.stdout.on('data', (chunk) => { text += chunk; });
    child.on('close', () => resolve(text));
    child.stdin.end(JSON.stringify(input));
  })));
  assert.equal(outputs.filter((text) => text === '').length, 2);
  assert.equal(JSON.parse(outputs.find(Boolean)).hookSpecificOutput.permissionDecision, 'deny');

  assert.match(run('not json').stderr, /limits-balancer: .*allowing/);
  assert.equal(run('null').stdout, '');
  assert.match(run({ ...input, session_id: '../x' }).stderr, /session_id/);
  rmSync(join(dir, '.cache'), { recursive: true });
  writeFileSync(join(dir, '.cache'), 'a file in the way');
  const blocked = run(input);
  assert.equal(blocked.stdout, '');
  assert.match(blocked.stderr, /allowing/);
});
