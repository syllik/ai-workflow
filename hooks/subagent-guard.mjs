#!/usr/bin/env node
// Claude Code PreToolUse hook: subagents never push, merge or make external writes.
// Issue syllik/ai-workflow#97. Install as a global PreToolUse hook (see global/settings-guard.md).
//
// Hook contract, from https://code.claude.com/docs/en/hooks:
// - stdin is JSON with `tool_name` and `tool_input` (Bash: `tool_input.command`).
// - "When a subagent calls a tool, tool events such as PreToolUse and PostToolUse fire the same
//   configured hooks as in the main conversation, and the input carries the agent_id and agent_type
//   common input fields that identify the subagent." `agent_id` is the subagent's unique id;
//   `agent_type` alone also appears in a main session started with `--agent`, so only `agent_id`
//   marks a subagent caller here.
// - To block, print `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny",
//   "permissionDecisionReason":"..."}}` and exit 0; the reason is shown to Claude.
// - MCP tool names follow `mcp__<server>__<tool>`.
// Unparsable input fails open (exit 0, no decision) and is logged to stderr; a hook that fails to
// start is covered by `"onFailure": "block"` in the registration.
//
// Bash commands are split by a small quote-aware tokenizer: separators (; && || | & newline and
// parentheses) count only outside quotes, `$(...)`, `<(...)` and backtick bodies are checked as
// commands of their own, and `sh|bash|zsh|dash -c '<string>'`, `eval` and `env -S` strings are
// parsed again. Here-document bodies are skipped up to their delimiter line; with an unquoted
// delimiter only their `$(...)` and backtick bodies are checked. `$'...'` honours backslash
// escapes. Input nested deeper than MAX_DEPTH is denied as uninspectable. It is a guard against
// mistakes, not a sandbox: values built at run time (for example `g=git; $g push`) are not resolved.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MAX_DEPTH = 8;
const TOO_DEEP = '\u0000too-deep';
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}', 'fi', 'done', 'coproc']);
// Wrapper programs and their options that take a separate argument.
const WRAPPERS = new Map([
  ['sudo', ['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U', '-T', '--user', '--group', '--host',
    '--prompt', '--chdir', '--role', '--type', '--other-user', '--close-from', '--command-timeout']],
  ['doas', ['-u', '-C']],
  ['nice', ['-n', '--adjustment']],
  ['env', ['-u', '--unset', '-C', '--chdir']],
  ['timeout', ['-s', '--signal', '-k', '--kill-after']],
  ['stdbuf', ['-i', '-o', '-e', '--input', '--output', '--error']],
  ['xargs', ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a', '--max-args', '--max-procs', '--delimiter',
    '--arg-file', '--replace', '--max-lines', '--eof', '--max-chars']],
  ['exec', ['-a']],
  ['time', ['-f', '-o', '--format', '--output']],
  ['command', []], ['builtin', []], ['nohup', []], ['noglob', []], ['nocorrect', []]
].map(([name, opts]) => [name, new Set(opts)]));
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const GIT_OPTS_WITH_ARG = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
const GH_OPTS_WITH_ARG = new Set(['-R', '--repo', '--hostname']);
const GH_READ_GROUPS = new Set(['search', 'status', 'help', 'version']);
const GH_READ_ACTIONS = new Set(['view', 'list', 'status', 'diff', 'checks', 'search', 'help', 'watch', 'checkout',
  'clone', 'download']);
const HELP = new Set(['-h', '--help']);
const GH_API_OPTS_WITH_ARG = new Set(['-H', '--header', '-q', '--jq', '-t', '--template', '--hostname', '--cache',
  '-p', '--preview']);
// MCP write verbs, matched as a whole `_`- or `-`-separated word of the tool part.
const MCP_WRITE_VERBS = new Set(['send', 'reply', 'forward', 'create', 'update', 'delete', 'set', 'edit', 'buy', 'batch',
  'add', 'merge', 'push', 'fork', 'request', 'run', 'rerun', 'cancel', 'submit', 'assign', 'dismiss', 'star', 'unstar',
  'start', 'stop', 'archive', 'bind', 'unbind', 'write', 'open']);
// A tool whose first word is a read verb (or whose last word is `read`) is a read, unless it is an
// `x_or_y` combination such as `get_or_create_drive`.
const MCP_READ_VERBS = new Set(['get', 'list', 'read', 'search', 'find', 'query', 'count', 'aggregate', 'fetch',
  'describe', 'view', 'whoami', 'wait']);
// Local session UI tools with no external effect.
const MCP_LOCAL_SERVERS = new Set(['ccd_turn']);

const base = (token) => token.split('/').pop();

// Reads `$'...'` from `start` (just after the opening quote); returns [text, index after the closing quote].
function readAnsiC(src, start) {
  let text = '';
  let j = start;
  while (j < src.length && src[j] !== "'") {
    if (src[j] === '\\' && j + 1 < src.length) {
      const e = src[j + 1];
      text += "'\"\\?".includes(e) ? e : e === 'n' ? '\n' : e === 't' ? '\t' : `\\${e}`;
      j += 2;
      continue;
    }
    text += src[j];
    j += 1;
  }
  return [text, j + 1];
}

// Reads a here-document operator's delimiter word; `start` is just after `<<`. Returns null for a
// missing word, else { delim, strip, quoted, next }.
function readHeredocDelim(src, start) {
  let j = start;
  const strip = src[j] === '-';
  if (strip) j += 1;
  while (src[j] === ' ' || src[j] === '\t') j += 1;
  let delim = '';
  let quoted = false;
  while (j < src.length && !' \t\r\n;&|<>()'.includes(src[j])) {
    const c = src[j];
    if (c === "'") {
      quoted = true;
      const k = src.indexOf("'", j + 1);
      const end = k < 0 ? src.length : k;
      delim += src.slice(j + 1, end);
      j = end + 1;
    } else if (c === '"') {
      quoted = true;
      j += 1;
      while (j < src.length && src[j] !== '"') {
        if (src[j] === '\\' && j + 1 < src.length) j += 1;
        delim += src[j];
        j += 1;
      }
      j += 1;
    } else if (c === '\\') {
      quoted = true;
      delim += src[j + 1] ?? '';
      j += 2;
    } else {
      delim += c;
      j += 1;
    }
  }
  return delim === '' ? null : { delim, strip, quoted, next: j };
}

// Skips a here-document body starting at `start` (just after the newline that ends the operator's
// line); returns [body, index after the delimiter line]. A body without a delimiter line runs to
// the end of the input, as in bash.
function readHeredocBody(src, start, { delim, strip }) {
  let body = '';
  let pos = start;
  while (pos < src.length) {
    const k = src.indexOf('\n', pos);
    const end = k < 0 ? src.length : k;
    const line = src.slice(pos, end);
    if ((strip ? line.replace(/^\t+/, '') : line) === delim) return [body, end + 1];
    body += `${line}\n`;
    pos = end + 1;
  }
  return [body, src.length];
}

// True at `<<` that starts a here-document (not the `<<<` here-string).
const heredocAt = (src, j) => src[j] === '<' && src[j + 1] === '<' && src[j + 2] !== '<';

function readBalanced(src, start) {
  // `start` is just after `$(`; returns [body, index after the matching `)`].
  let depth = 1;
  let j = start;
  let pending = [];
  while (j < src.length) {
    const c = src[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '$' && src[j + 1] === "'") { j = readAnsiC(src, j + 2)[1]; continue; }
    if (c === "'") { const k = src.indexOf("'", j + 1); j = k < 0 ? src.length : k + 1; continue; }
    if (c === '"') { j += 1; while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1; j += 1; continue; }
    if (heredocAt(src, j)) {
      const h = readHeredocDelim(src, j + 2);
      if (h) { pending.push(h); j = h.next; continue; }
    }
    if (c === '\n' && pending.length) {
      j += 1;
      for (const h of pending) j = readHeredocBody(src, j, h)[1];
      pending = [];
      continue;
    }
    if (c === '(') depth += 1;
    else if (c === ')') { depth -= 1; if (depth === 0) return [src.slice(start, j), j + 1]; }
    j += 1;
  }
  return [src.slice(start), src.length];
}

function readBacktick(src, start) {
  let body = '';
  let j = start;
  while (j < src.length && src[j] !== '`') {
    if (src[j] === '\\' && j + 1 < src.length) { body += src[j + 1]; j += 2; continue; }
    body += src[j];
    j += 1;
  }
  return [body, j + 1];
}

// Splits a shell command line into simple commands (arrays of words, quotes removed). Input nested
// deeper than MAX_DEPTH yields the TOO_DEEP marker command.
export function parse(src, depth = 0) {
  if (depth > MAX_DEPTH) return [[TOO_DEEP]];
  const commands = [];
  let words = [];
  let word = '';
  let inWord = false;
  let dropNext = false;
  let pending = [];
  const endWord = () => {
    if (inWord) {
      if (dropNext) dropNext = false; else words.push(word);
    }
    word = '';
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    dropNext = false;
    if (words.length) commands.push(words);
    words = [];
  };
  const sub = (body) => commands.push(...parse(body, depth + 1));
  const nested = (body) => {
    sub(body);
    word += '$(...)';
    inWord = true;
  };
  // An unquoted-delimiter here-document body expands `$(...)` and backticks only.
  const scanHeredoc = (body) => {
    let j = 0;
    while (j < body.length) {
      if (body[j] === '\\') j += 2;
      else if (body[j] === '$' && body[j + 1] === '(') { const [inner, next] = readBalanced(body, j + 2); sub(inner); j = next; }
      else if (body[j] === '`') { const [inner, next] = readBacktick(body, j + 1); sub(inner); j = next; }
      else j += 1;
    }
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      if (src[i + 1] !== '\n') { word += src[i + 1] ?? ''; inWord = true; }
      i += 2;
    } else if (c === '$' && src[i + 1] === "'") {
      const [text, next] = readAnsiC(src, i + 2);
      word += text;
      inWord = true;
      i = next;
    } else if (c === "'") {
      const k = src.indexOf("'", i + 1);
      const end = k < 0 ? src.length : k;
      word += src.slice(i + 1, end);
      inWord = true;
      i = end + 1;
    } else if (c === '"') {
      inWord = true;
      i += 1;
      while (i < src.length && src[i] !== '"') {
        const d = src[i];
        if (d === '\\' && '"\\$`\n'.includes(src[i + 1] ?? '')) { word += src[i + 1]; i += 2; }
        else if (d === '$' && src[i + 1] === '(') { const [body, next] = readBalanced(src, i + 2); nested(body); i = next; }
        else if (d === '`') { const [body, next] = readBacktick(src, i + 1); nested(body); i = next; }
        else { word += d; i += 1; }
      }
      i += 1;
    } else if ((c === '$' || c === '<' || c === '>') && src[i + 1] === '(') {
      const [body, next] = readBalanced(src, i + 2);
      nested(body);
      i = next;
    } else if (c === '`') {
      const [body, next] = readBacktick(src, i + 1);
      nested(body);
      i = next;
    } else if (c === '#' && !inWord) {
      const k = src.indexOf('\n', i);
      i = k < 0 ? src.length : k;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
      i += 1;
    } else if (c === '\n' && pending.length) {
      endCommand();
      i += 1;
      for (const h of pending) {
        const [body, next] = readHeredocBody(src, i, h);
        if (!h.quoted) scanHeredoc(body);
        i = next;
      }
      pending = [];
    } else if (';&|\n()'.includes(c)) {
      endCommand();
      i += 1;
    } else if (heredocAt(src, i) && readHeredocDelim(src, i + 2)) {
      const h = readHeredocDelim(src, i + 2);
      if (inWord && /^\d+$/.test(word)) { word = ''; inWord = false; } else endWord();
      pending.push(h);
      i = h.next;
    } else if (c === '>' || c === '<') {
      if (inWord && /^\d+$/.test(word)) { word = ''; inWord = false; } else endWord();
      i += 1;
      while (i < src.length && '<>&|'.includes(src[i])) i += 1;
      dropNext = true;
    } else {
      word += c;
      inWord = true;
      i += 1;
    }
  }
  endCommand();
  return commands;
}

function skipOptions(tokens, start, withArg) {
  let i = start;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    if (tokens[i] === '--') return i + 1;
    i += withArg.has(tokens[i]) ? 2 : 1;
  }
  return i;
}

// Strips keywords, assignments and wrappers; returns { words, scripts } where scripts are strings
// that run as commands of their own (`sh -c`, `eval`, `env -S`).
function resolve(tokens) {
  const scripts = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    const name = base(t);
    if (KEYWORDS.has(t)) { i += 1; continue; }
    if (/^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(t)) { i += 1; continue; }
    if (name === 'eval') { scripts.push(tokens.slice(i + 1).join(' ')); return { words: [], scripts }; }
    if (SHELLS.has(name)) {
      let j = i + 1;
      let hasC = false;
      while (j < tokens.length && tokens[j].startsWith('-')) {
        if (/^-[A-Za-z]*c[A-Za-z]*$/.test(tokens[j])) hasC = true;
        if (tokens[j] === '-o' || tokens[j] === '-O' || tokens[j] === '+O') j += 1;
        j += 1;
      }
      if (hasC && j < tokens.length) scripts.push(tokens[j]);
      return { words: hasC ? [] : tokens.slice(i), scripts };
    }
    if (WRAPPERS.has(name)) {
      const withArg = WRAPPERS.get(name);
      i += 1;
      while (i < tokens.length && tokens[i].startsWith('-')) {
        const opt = tokens[i];
        if (opt === '--') { i += 1; break; }
        if (name === 'env' && (opt === '-S' || opt === '--split-string')) { scripts.push(tokens[i + 1] ?? ''); i += 2; continue; }
        if (name === 'env' && /^(-S|--split-string=)./.test(opt)) { scripts.push(opt.replace(/^(-S|--split-string=)/, '')); i += 1; continue; }
        i += withArg.has(opt) ? 2 : 1;
      }
      if (name === 'env') while (i < tokens.length && tokens[i].includes('=')) i += 1;
      if (name === 'timeout' && i < tokens.length) i += 1; // duration
      continue;
    }
    break;
  }
  return { words: tokens.slice(i), scripts };
}

function gitReason(tokens) {
  const i = skipOptions(tokens, 1, GIT_OPTS_WITH_ARG);
  return tokens[i] === 'push' ? 'git push' : null;
}

function ghApiReason(args) {
  let method = null;
  let endpoint = null;
  let input = false;
  const fields = [];
  for (let k = 0; k < args.length; k += 1) {
    const a = args[k];
    let m;
    if (a === '-X' || a === '--method') { method = args[k + 1] ?? ''; k += 1; }
    else if ((m = /^(?:-X=?|--method=)(.+)$/.exec(a))) method = m[1];
    else if (a === '-f' || a === '-F' || a === '--field' || a === '--raw-field') { fields.push(args[k + 1] ?? ''); k += 1; }
    else if ((m = /^(?:-[fF]=?|--field=|--raw-field=)(.+)$/.exec(a))) fields.push(m[1]);
    else if (a === '--input') { input = true; k += 1; }
    else if (a.startsWith('--input=')) input = true;
    else if (GH_API_OPTS_WITH_ARG.has(a)) k += 1;
    else if (!a.startsWith('-') && endpoint === null) endpoint = a;
  }
  if (endpoint === 'graphql') {
    if (input) return 'gh api graphql with --input';
    for (const field of fields) {
      const eq = field.indexOf('=');
      if (eq < 0 || field.slice(0, eq) !== 'query') continue;
      const value = field.slice(eq + 1);
      if (value.startsWith('@')) return 'gh api graphql query from a file';
      if (/\bmutation\b/.test(value)) return 'gh api graphql mutation';
    }
    return null;
  }
  if (method !== null) {
    const upper = method.toUpperCase();
    return upper === 'GET' || upper === 'HEAD' ? null : `gh api ${upper}`;
  }
  return fields.length || input ? 'gh api write (fields imply POST)' : null;
}

function ghReason(tokens) {
  const i = skipOptions(tokens, 1, GH_OPTS_WITH_ARG);
  const group = tokens[i];
  if (group === undefined || GH_READ_GROUPS.has(group)) return null;
  if (group === 'api') return ghApiReason(tokens.slice(i + 1));
  // Help counts only directly after the group or the action, never as a later option's value.
  if (HELP.has(tokens[i + 1])) return null;
  const a = skipOptions(tokens, i + 1, GH_OPTS_WITH_ARG);
  const action = tokens[a];
  if (action === undefined) return null;
  if (HELP.has(tokens[a + 1])) return null;
  if (group === 'auth') return action === 'status' ? null : `gh auth ${action}`;
  return GH_READ_ACTIONS.has(action) || action.endsWith('-list') ? null : `gh ${group} ${action}`;
}

export function bashReason(command, depth = 0) {
  for (const raw of parse(command, depth)) {
    if (raw[0] === TOO_DEEP) return `command nested deeper than ${MAX_DEPTH} levels (uninspectable)`;
    const { words, scripts } = resolve(raw);
    for (const script of scripts) {
      const reason = bashReason(script, depth + 1);
      if (reason) return reason;
    }
    if (words.length === 0) continue;
    const program = base(words[0]);
    const reason = program === 'git' ? gitReason(words) : program === 'gh' ? ghReason(words) : null;
    if (reason) return reason;
  }
  return null;
}

export function mcpReason(toolName, toolInput) {
  if (!toolName.startsWith('mcp__')) return null;
  const parts = toolName.split('__');
  const server = parts[1] ?? '';
  const tool = parts.slice(2).join('__');
  if (MCP_LOCAL_SERVERS.has(server)) return null;
  if (tool === 'run_in_terminal') {
    const command = toolInput?.command;
    if (typeof command !== 'string') return `terminal command without an inspectable command (${toolName})`;
    const reason = bashReason(command);
    return reason ? `${reason} via ${toolName}` : null;
  }
  const words = tool.toLowerCase().split(/[_-]+/).filter(Boolean);
  const isRead = (MCP_READ_VERBS.has(words[0]) || words.at(-1) === 'read') && !words.includes('or');
  if (isRead) return null;
  return words.some((w) => MCP_WRITE_VERBS.has(w)) ? `MCP tool ${toolName}` : null;
}

export function decide(input) {
  if (!input || typeof input !== 'object') return null;
  if (typeof input.agent_id !== 'string' || input.agent_id === '') return null;
  const toolName = String(input.tool_name ?? '');
  const reason = toolName === 'Bash'
    ? bashReason(String(input.tool_input?.command ?? ''))
    : mcpReason(toolName, input.tool_input);
  if (!reason) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `subagent-guard: ${reason} is an external write by a subagent `
        + `(agent_type ${input.agent_type ?? 'unknown'}). Subagents never push, merge or make external `
        + 'writes (GitHub, sessions, terminals); report back to the parent session instead (global/core.md).'
    }
  };
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let input;
  try {
    input = JSON.parse(raw);
  } catch (error) {
    process.stderr.write(`subagent-guard: unparsable hook input, allowing: ${error.message}\n`);
    return;
  }
  const decision = decide(input);
  if (decision) process.stdout.write(`${JSON.stringify(decision)}\n`);
}

function isEntryPoint() {
  // realpath on both sides, so a symlinked install (~/.claude/hooks -> repo) still runs.
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((error) => {
    process.stderr.write(`subagent-guard: internal error, allowing: ${error.message}\n`);
  });
}
