#!/usr/bin/env node
// Claude Code hook: limits how many subagents run at once by the plan limits that are left.
// Install: global/settings-guard.md#limits-balancer. One file for four events:
// - PostToolUse: stores the answer of the usage tool; frees the place of a subagent stopped by TaskStop; on other tools marks the session as active and,
//   when limits are short, tells a session of worse rank to wind down. Runs after every tool call: keep it cheap.
// - SubagentStart / SubagentStop: registry of running subagents over all sessions.
// - PreToolUse on Agent|Task: allows or denies the launch.
// A cost rule, not a security control: any error allows the call and writes one line to stderr.
// Contract: https://code.claude.com/docs/en/hooks
import {
  closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE_TOOL = 'mcp__ccd_session_mgmt__get_usage';
const MIN = 60_000;
const HOUR = 60 * MIN;
const FRESH = 10 * MIN; // age of usage data
const RESET_SOON = 20 * MIN;
const ACTIVE = 15 * MIN;
const RESERVED = 2 * MIN;
const RUNNING = 2 * HOUR;
const ASK_AGAIN = 5 * MIN;
const SAME_MESSAGE = 3_000; // launches this close to the first refusal belong to the same message
const NOTE_EVERY = 30 * MIN;
const RETRY = 15 * MIN;
const SKEW = 5_000; // a parallel hook may have written a little later than our `now`; anything beyond is a clock set back
const LENGTH = { fiveHour: 5 * HOUR, weekly: 168 * HOUR };
const LEVELS = ['OK', 'FAST', 'LOW', 'EMPTY'];
const PLACES = { OK: 5, FAST: 4, LOW: 2, EMPTY: 1 }; // OK: per session; the others: over all sessions

export const placesFor = (level) => PLACES[level];

function windowLevel(name, { used, resetsAt }, now) {
  const left = resetsAt - now;
  if (resetsAt && left <= RESET_SOON) return 'OK';
  const elapsed = resetsAt ? Math.max(1 - left / LENGTH[name], 0.001) : 1;
  const pace = used / 100 / elapsed;
  if (name === 'fiveHour') {
    if (used >= 95) return 'EMPTY';
    if (used >= 85) return 'LOW';
    return used >= 70 && pace > 1.1 ? 'FAST' : 'OK';
  }
  if (used >= 97) return 'EMPTY';
  if (used >= 90 || (used >= 80 && pace > 1.5)) return 'LOW';
  return used >= 40 && pace > 1.25 ? 'FAST' : 'OK';
}

/** The worse window decides; resetsAt is the time when the last window of that level resets. */
export function assess(windows, now) {
  const rated = Object.keys(LENGTH).filter((name) => windows[name])
    .map((name) => ({ rank: LEVELS.indexOf(windowLevel(name, windows[name], now)), resetsAt: windows[name].resetsAt }));
  const worst = Math.max(0, ...rated.map((x) => x.rank));
  return { level: LEVELS[worst], resetsAt: Math.max(0, ...rated.filter((x) => x.rank === worst).map((x) => x.resetsAt)) };
}

/** Finds `plan.windows[]` in a string, an object or content blocks. The shape for MCP tools is not documented. */
export function findWindows(value, depth = 0) {
  if (depth > 6 || value == null) return null;
  if (typeof value === 'string') {
    const json = value.slice(value.indexOf('{'), value.lastIndexOf('}') + 1);
    try { return json ? findWindows(JSON.parse(json), depth + 1) : null; } catch { return null; }
  }
  if (typeof value !== 'object') return null;
  if (Array.isArray(value.plan?.windows)) {
    const found = {};
    for (const item of value.plan.windows) {
      const name = /^5-hour/i.test(item?.label) ? 'fiveHour' : /^weekly.*all models/i.test(item?.label) ? 'weekly' : null;
      const used = Number(item?.percentUsed ?? NaN);
      if (name && Number.isFinite(used)) found[name] = { used, resetsAt: new Date(item.resetsAt).getTime() || 0 }; // 0: not known
    }
    return Object.keys(found).length ? found : null;
  }
  for (const item of Object.values(value)) {
    const found = findWindows(item, depth + 1);
    if (found) return found;
  }
  return null;
}

const isRecent = (at, now, limit) => at <= now + SKEW && now - at < limit;
const isStale = (usage, now) =>
  !usage || !isRecent(usage.at, now, FRESH + 1) || Object.values(usage.windows).some((x) => x.resetsAt && x.resetsAt <= now);

function localTime(ms) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
const percents = ({ fiveHour, weekly }) => `5-hour ${fiveHour?.used ?? '?'}%, weekly ${weekly?.used ?? '?'}%`;
const wakeUp = 'if you end your turn now, first set a one-shot CronCreate for that time: an idle session does not wake by itself after a reset';

/** Decides one launch. agents: live entries; asked: time of the last "refresh the data" refusal; active: session ids. */
export function decide({ session, now, usage, agents, asked, active, who }) {
  const held = (id) => agents.filter((x) => x.session === id).length;
  const own = held(session);
  const stale = isStale(usage, now);
  // Use only grows until a window resets, so old data still gives a lower bound for the windows that have not.
  const windows = Object.fromEntries(Object.entries(usage?.windows ?? {}).filter(([, x]) => !stale || x.resetsAt > now));
  const known = Object.keys(windows).length > 0;
  const { level, resetsAt } = known ? assess(windows, now) : { level: 'unknown' };
  const refuse = (why, retryAt) => {
    const counts = {};
    for (const x of agents) counts[who.name(x.session)] = (counts[who.name(x.session)] ?? 0) + 1;
    const holders = Object.entries(counts).map(([name, n]) => `${name} ${n}`).join(', ') || 'nobody';
    return {
      deny: `Subagent limit, level ${level}${known ? `${stale ? ' from old data' : ''} (${percents(windows)})` : ''}: ${why}. Places held: ${holders}. ` +
        `Try again when a place is free, or at ${localTime(retryAt)} local time; ${wakeUp}.`,
    };
  };
  const soon = now + RETRY;

  const cap = who.cap(session);
  if (own >= cap) return refuse(`this session has a cap of ${cap}`, soon);
  if (stale && !(asked && now - asked >= SAME_MESSAGE)) {
    return {
      ask: !asked,
      deny: `Plan limits data is missing or old: call ${USAGE_TOOL} (load it with ToolSearch if needed), then repeat this launch. ` +
        'If this session does not have the tool, repeat the launch.',
    };
  }
  if (!known) return { unknown: true };
  const places = PLACES[level];
  if (level === 'OK') return own >= places ? refuse(`${places} per session`, soon) : {};
  const rank = who.rank(session);
  if (level === 'EMPTY' && rank > 1) return refuse('the only place is for a session of rank 1', resetsAt || soon);
  const free = places - agents.length;
  if (free <= 0) return refuse(`${places} over all sessions`, soon);
  if (free === 1 && active.some((id) => who.rank(id) < rank && held(id) < who.cap(id))) {
    return refuse(`${places} over all sessions, the last one is kept for an active session of better rank`, soon);
  }
  return {};
}

// --- files ---

function readJson(path, warn) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') warn(`ignoring unreadable ${path} (${e.message})`);
    return null;
  }
}

function readUsage(stateDir, warn) {
  const usage = readJson(join(stateDir, 'usage.json'), warn);
  return usage?.at && usage.windows ? usage : null;
}

function writeJson(path, value) {
  const temp = `${path}.${process.pid}`;
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
  renameSync(temp, path);
}

function withLock(stateDir, action) {
  const lock = join(stateDir, 'lock');
  const deadline = Date.now() + 2_000;
  for (;;) {
    try {
      closeSync(openSync(lock, 'wx', 0o600));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    try {
      if (Math.abs(Date.now() - statSync(lock).mtimeMs) > 5_000) unlinkSync(lock); // its owner died
    } catch { /* released in the meantime */ }
    if (Date.now() > deadline) throw new Error('lock is busy');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
  try {
    return action();
  } finally {
    try { unlinkSync(lock); } catch { /* taken over */ }
  }
}

/** Runs change(state) on the registry without expired entries and stores the result. */
function updateState(stateDir, now, warn, change) {
  return withLock(stateDir, () => {
    const path = join(stateDir, 'state.json');
    const saved = readJson(path, warn);
    const state = {
      agents: (Array.isArray(saved?.agents) ? saved.agents : []).filter((x) => x && isRecent(x.at, now, x.id ? RUNNING : RESERVED)),
      asks: Object.fromEntries(Object.entries(saved?.asks ?? {}).filter(([, at]) => isRecent(at, now, ASK_AGAIN))),
    };
    const result = change(state);
    writeJson(path, state);
    return result;
  });
}

// sessions/<id>: mtime = last seen, content = time of the last note.
const sessionFile = (stateDir, session) => join(stateDir, 'sessions', session);

function markSeen(stateDir, session, now) {
  const path = sessionFile(stateDir, session);
  try {
    utimesSync(path, now / 1000, now / 1000);
  } catch {
    mkdirSync(join(stateDir, 'sessions'), { recursive: true, mode: 0o700 });
    writeFileSync(path, '', { mode: 0o600 });
    utimesSync(path, now / 1000, now / 1000);
  }
}

function activeSessions(stateDir, now) {
  return readdirSync(join(stateDir, 'sessions')).filter((id) => {
    const age = now - statSync(sessionFile(stateDir, id)).mtimeMs;
    if (age > 24 * HOUR) unlinkSync(sessionFile(stateDir, id));
    return age >= -SKEW && age <= ACTIVE;
  });
}

/** Roles from the config and the head of each journal; without them every session has rank 1 and no cap. */
function loadRoles(configPath, warn) {
  const config = readJson(configPath, warn);
  const roles = {};
  let known = false;
  try {
    if (config?.journalsDir) {
      const folder = config.journalsDir.replace(/^~(?=\/)/, homedir());
      const head = Buffer.alloc(2048);
      for (const file of readdirSync(folder).filter((name) => name.endsWith('.md'))) {
        const fd = openSync(join(folder, file), 'r');
        const text = head.toString('utf8', 0, readSync(fd, head, 0, head.length, 0));
        closeSync(fd);
        const id = /^Session: *([\w-]+)/m.exec(text)?.[1];
        if (id) roles[id] = file.slice(0, -3);
      }
      known = true;
    }
  } catch (e) {
    warn(`ignoring the config: journalsDir is unreadable (${e.message})`);
  }
  return {
    name: (id) => roles[id] ?? id.slice(0, 8),
    rank: (id) => (known ? config.rank?.[roles[id]] ?? config.defaultRank ?? 99 : 1),
    cap: (id) => (known ? config.caps?.[roles[id]] ?? Infinity : Infinity),
  };
}

// --- events ---

function preToolUse(input, { now, stateDir, configPath, warn }) {
  const session = input.session_id;
  markSeen(stateDir, session, now);
  const usage = readUsage(stateDir, warn);
  const who = loadRoles(configPath, warn);
  const active = activeSessions(stateDir, now);
  const result = updateState(stateDir, now, warn, (state) => {
    const decision = decide({ session, now, usage, agents: state.agents, asked: state.asks[session], active, who });
    if (decision.ask) state.asks[session] = now;
    if (!decision.deny) state.agents.push({ session, at: now }); // reservation: no id yet
    return decision;
  });
  if (result.unknown) warn('no fresh usage data, allowing');
  return result.deny
    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: result.deny } }
    : null;
}

function subagentEvent(input, { now, stateDir, warn }) {
  const { session_id: session, agent_id: id } = input;
  if (!id) return;
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  updateState(stateDir, now, warn, (state) => {
    const known = state.agents.findIndex((x) => x.id === id);
    if (known >= 0) state.agents.splice(known, 1);
    if (input.hook_event_name === 'SubagentStop') return;
    const reserved = known >= 0 ? -1 : state.agents.findIndex((x) => !x.id && x.session === session);
    if (reserved >= 0) state.agents.splice(reserved, 1);
    state.agents.push({ id, session, at: now });
  });
}

function postToolUse(input, { now, stateDir, configPath, warn }) {
  const session = input.session_id;
  markSeen(stateDir, session, now);
  if (input.tool_name === USAGE_TOOL) {
    const windows = findWindows(input.tool_response);
    if (windows) writeJson(join(stateDir, 'usage.json'), { at: now, windows });
    else warn('usage answer not understood');
    return null;
  }
  if (input.tool_name === 'TaskStop') {
    // A subagent stopped this way fires no SubagentStop. The id may also be a shell or an agent name: no match, no change.
    const id = input.tool_input?.task_id ?? input.tool_input?.shell_id; // shell_id: deprecated alias
    if (id) updateState(stateDir, now, warn, (state) => { state.agents = state.agents.filter((x) => x.id !== id); });
  }
  if (input.agent_id) return null;
  const usage = readUsage(stateDir, warn);
  if (!usage) return null;
  // Older data still counts here until its window resets: the used share only grows.
  const windows = Object.fromEntries(Object.entries(usage.windows).filter(([, x]) => !x.resetsAt || x.resetsAt > now));
  const { level, resetsAt } = assess(windows, now);
  if (level !== 'LOW' && level !== 'EMPTY') return null;
  const path = sessionFile(stateDir, session);
  const noted = () => isRecent(Number(readFileSync(path, 'utf8')), now, NOTE_EVERY + 1);
  if (noted()) return null;
  const who = loadRoles(configPath, warn);
  const rank = who.rank(session);
  if (!activeSessions(stateDir, now).some((id) => who.rank(id) < rank)) return null;
  const first = withLock(stateDir, () => {
    if (noted()) return false; // a parallel tool call was faster
    writeFileSync(path, String(now));
    utimesSync(path, now / 1000, now / 1000);
    return true;
  });
  if (!first) return null;
  const additionalContext =
    `Plan limits are short, level ${level} (${percents(usage.windows)}), and a session of better rank is active. ` +
    `Finish the step, save your state and stop until the reset${resetsAt ? ` at ${localTime(resetsAt)} local time` : ''}; ${wakeUp}.`;
  return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } };
}

export function handle(input, options) {
  const event = input?.hook_event_name;
  const isLaunch = event === 'PreToolUse' && (input.tool_name === 'Agent' || input.tool_name === 'Task');
  if (isLaunch && input.agent_id) return null;
  if (!isLaunch && event !== 'PostToolUse' && event !== 'SubagentStart' && event !== 'SubagentStop') return null;
  if (!/^[\w-]{1,100}$/.test(input.session_id ?? '')) throw new Error('no usable session_id'); // it becomes a file name
  if (isLaunch) return preToolUse(input, options);
  if (event === 'PostToolUse') return postToolUse(input, options);
  subagentEvent(input, options);
  return null;
}

function main() {
  const warn = (line) => process.stderr.write(`limits-balancer: ${line}\n`);
  try {
    const output = handle(JSON.parse(readFileSync(0, 'utf8')), {
      now: Date.now(),
      stateDir: join(homedir(), '.cache', 'limits-balancer'),
      configPath: join(homedir(), '.claude', 'limits-balancer.json'),
      warn,
    });
    if (output) process.stdout.write(JSON.stringify(output));
  } catch (e) {
    warn(`error, allowing (${e.message})`);
  }
}

function isEntryPoint() {
  // realpath on both sides, so a symlinked install or a path with spaces still runs.
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) main();
