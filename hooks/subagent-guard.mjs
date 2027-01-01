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
// Unparsable input fails open (exit 0, no decision) and is logged to stderr; an internal error
// while checking denies a subagent call (safeDecide) and allows a main-session one; a hook that
// fails to start is covered by `"onFailure": "block"` in the registration.
//
// Bash commands are split by a small quote-aware tokenizer: separators (; && || | & newline and
// parentheses) count only outside quotes, `$(...)`, `<(...)`, zsh `=(...)` and backtick bodies are
// checked as commands of their own, and `sh|bash|zsh|dash -c '<string>'`, `eval` and `env -S`
// strings are parsed again. Here-document bodies are skipped up to their delimiter line; with an
// unquoted delimiter only their `$(...)` and backtick bodies are checked. A shell without `-c` that
// reads its script from stdin (no script file, `-s`, or a script file `/dev/stdin`, `/dev/fd/0` or
// `/proc/<pid>/fd/0` after `//`, `/./` and `..` are resolved; also `source`/`.` of those files) and
// has a here-document or here-string on its own command, or a pipe from `cat <<EOF`, `echo` or
// `printf`, has that text parsed as a script; stdin text built at run time (`$`, a backtick, a
// printf `%` format, an escape other than `\n`/`\t`, a `< <(...)` redirect), more than one stdin
// redirect, a script file that is a process substitution (`bash <(...)`, `bash =(...)`,
// `source <(...)`), a script file that is a file descriptor other than stdin (`/dev/fd/3`), a script
// file glob, brace expansion or zsh range that may expand to stdin or such a descriptor
// (`/dev/std?`, `/dev/fd/<->`), a `-c` script that is exactly one command substitution (`sh -c "$(curl ...)"`,
// surrounding whitespace ignored) and a pipe from any other program or an unknown left side
// (`(...) | sh`) are denied; a shell run by `xargs` does not read the pipe. A pipe reaches the next
// command across a newline or a comment, and every command of a `(...)` subshell or `{ ...; }`
// group it feeds. A command name, git subcommand or gh group/action with a brace expansion
// (`{a,b}`, `{a..b}`; not `${...}`) is denied. zsh `=cmd` runs the program `cmd`. `<<` inside
// arithmetic (`((...))`, `$((...))`, `$[...]`) is not a here-document. `$'...'` escapes are
// decoded as bash does, and `$"..."` is quoted like `"..."`. Input nested deeper than MAX_DEPTH is
// denied as uninspectable. `scripts/repository/cli.mjs create` and `apply`, run directly or with node and its
// relatives, also behind another program (`caffeinate -i node ...`), are denied; `check` is not. It is a guard against mistakes, not a sandbox: values built at run time
// (for example `g=git; $g push`) are not resolved.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MAX_DEPTH = 8;
const TOO_DEEP = '\u0000too-deep';
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}', 'fi', 'done', 'coproc']);
// Wrapper programs and their options that take a separate argument; `-` is the zsh precommand
// modifier (`- git push` runs `git push`).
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
  ['command', []], ['builtin', []], ['nohup', []], ['noglob', []], ['nocorrect', []], ['-', []]
].map(([name, opts]) => [name, new Set(opts)]));
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
// Long shell options that take a separate argument; in a short cluster each `o`/`O` takes one.
const SHELL_LONG_OPTS_WITH_ARG = new Set(['--rcfile', '--init-file']);
const GIT_OPTS_WITH_ARG = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
const GH_OPTS_WITH_ARG = new Set(['-R', '--repo', '--hostname']);
const GH_READ_GROUPS = new Set(['search', 'status', 'help', 'version']);
const GH_READ_ACTIONS = new Set(['view', 'list', 'status', 'diff', 'checks', 'search', 'help', 'watch', 'checkout',
  'clone', 'download']);
const GH_API_OPTS_WITH_ARG = new Set(['-H', '--header', '-q', '--jq', '-t', '--template', '--hostname', '--cache',
  '-p', '--preview']);
// MCP write verbs, matched as a whole `_`- or `-`-separated word of the tool part.
const MCP_WRITE_VERBS = new Set(['send', 'reply', 'forward', 'create', 'update', 'delete', 'set', 'edit', 'buy', 'batch',
  'add', 'merge', 'push', 'fork', 'request', 'run', 'rerun', 'cancel', 'submit', 'assign', 'dismiss', 'star', 'unstar',
  'start', 'stop', 'archive', 'bind', 'unbind', 'write', 'open', 'schedule', 'trash', 'untrash', 'remove', 'patch',
  'put', 'upsert', 'replace', 'upload', 'approve', 'revoke', 'pause', 'unpause', 'unarchive', 'clear', 'label',
  'unlabel', 'mark', 'unmark', 'rename', 'react', 'invalidate', 'restore', 'rollback', 'promote', 'kill', 'extend',
  'verify', 'activate', 'authorize', 'accept', 'retry', 'complete', 'change', 'import', 'apply', 'detach', 'pin',
  'unpin', 'reprioritize', 'manage', 'transfer']);
// A tool whose first word is a read verb (or whose last word is `read`) is a read, unless it is an
// `x_or_y` combination such as `get_or_create_drive`.
const MCP_READ_VERBS = new Set(['get', 'list', 'read', 'search', 'find', 'query', 'count', 'aggregate', 'fetch',
  'describe', 'view', 'whoami', 'wait', 'download']);
// Local tools with no external effect.
const MCP_LOCAL_SERVERS = new Set(['ccd_turn', 'ccd_host', 'ccd_directory', 'ccd_sidebar']);
const MCP_LOCAL_TOOLS = new Set(['mcp__ccd_session__mark_chapter']);
// Local tools that delete data: denied for subagents even on a local server.
const MCP_DENIED_TOOLS = new Set(['mcp__ccd_host__discard_kept_worktree', 'mcp__ccd_host__clean_up_worktrees']);
// Servers that reach other sessions or a shell: every tool that is not a read is denied.
const MCP_DEFAULT_DENY_SERVERS = new Set(['ccd_session', 'ccd_session_mgmt', 'terminal']);
// Programs whose stdin text a following `| sh` runs as a script.
const STDIN_SOURCES = new Set(['cat', 'echo', 'printf']);
// Programs that run a script file: `scripts/repository/cli.mjs create` and `apply` are denied under them.
const RUNNERS = /^(?:node(?:js)?[\d.-]*|bun|deno|tsx|npx|npm|pnpm|yarn)$/;
// Programs that only read or print their words, so a runner among these words does not run.
const MENTIONS = /^(?:cat|echo|grep|printf|rg)$/;
// stdinScript result for stdin text that is built at run time (denied).
const RUNTIME = false;

// A script file name that may be the shell's own stdin, judged by its ending after `//`, `/./` and
// `..` are resolved, whatever comes before (relative, `~`, `$HOME`, `/proc/self/task/<tid>`): the
// last component is `stdin`, or is all zeros with the parent component `fd` (`/dev/fd/00`).
function isStdinFile(token) {
  const parts = pathParts(token);
  const last = parts.at(-1);
  return last === 'stdin' || (/^0+$/.test(last ?? '') && parts.at(-2) === 'fd');
}

// Path components after `//`, `/./` and `..` are resolved.
function pathParts(token) {
  const parts = [];
  for (const part of token.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '' && part !== '.') parts.push(part);
  }
  return parts;
}

// A glob character in a word: `*`, `?`, `[`, and the zsh EXTENDED_GLOB operators `#`, `^` and a
// `~` that does not start the word. Quoting is not tracked, so a quoted one counts too.
const hasGlob = (token) => /[*?[#^]/.test(token) || /.~/.test(token);

// Next-position tables for one component, so each bracketEnd step is constant time: close[k] is
// the first `]` at or after k, cls[k] the first `[:`, `[=` or `[.` at or after k, and term[x][k]
// the first `x]` at or after k (n when there is none).
function bracketTables(component) {
  const n = component.length;
  const close = new Int32Array(n + 2).fill(n);
  const cls = new Int32Array(n + 2).fill(n);
  const term = { ':': new Int32Array(n + 2).fill(n), '=': new Int32Array(n + 2).fill(n), '.': new Int32Array(n + 2).fill(n) };
  for (let k = n - 1; k >= 0; k -= 1) {
    const c = component[k];
    const next = component[k + 1];
    close[k] = c === ']' ? k : close[k + 1];
    cls[k] = c === '[' && ':=.'.includes(next ?? '') ? k : cls[k + 1];
    for (const x of ':=.') term[x][k] = c === x && next === ']' ? k : term[x][k + 1];
  }
  return { close, cls, term };
}

// End of the bracket expression that opens at `start`, found as POSIX does: a leading `!` or `^`,
// then a leading `]`, then `[:...:]`, `[=...=]` and `[.....]` are part of it; a `[:`, `[=` or `[.`
// without its closing `:]`, `=]` or `.]` is an ordinary member. -1 when unterminated.
function bracketEnd(component, start, tables) {
  const n = component.length;
  let k = start + 1;
  if (component[k] === '!' || component[k] === '^') k += 1;
  if (component[k] === ']') k += 1;
  while (k < n) {
    const close = tables.close[k];
    const cls = tables.cls[k];
    if (close >= n && cls >= n) return -1;
    if (close < cls) return close;
    const t = tables.term[component[cls + 1]][cls + 2];
    k = t >= n ? cls + 1 : t + 2;
  }
  return -1;
}

// Components longer than this are taken to match any name (fail closed), which keeps the
// bracket scan below cheap.
const MAX_GLOB_COMPONENT = 4096;

// A glob path component as a list of pieces: a literal character, ONE (any one character) or ANY
// (any run). It over-approximates the names the component can match: every bracket expression is
// ONE, runs of `*` collapse into one ANY, zsh `x#`/`x##` turn the piece before into ANY, a
// non-leading `~` (exclusion) drops the rest, and `^` (negation) or a component longer than
// MAX_GLOB_COMPONENT makes it match anything (null).
const ONE = { one: true };
const ANY = { any: true };
function globPieces(component) {
  if (component.length > MAX_GLOB_COMPONENT) return null;
  const tables = bracketTables(component);
  const pieces = [];
  const add = (piece) => { if (piece !== ANY || pieces.at(-1) !== ANY) pieces.push(piece); };
  for (let k = 0; k < component.length; k += 1) {
    const c = component[k];
    if (c === '^') return null;
    if (c === '~' && k > 0) break;
    if (c === '*') add(ANY);
    else if (c === '?') add(ONE);
    else if (c === '#') { pieces.pop(); add(ANY); }
    else if (c === '[') {
      const end = bracketEnd(component, k, tables);
      if (end < 0) add(c);
      else { add(ONE); k = end; }
    } else add(c);
  }
  return pieces;
}

// True when a glob path component can match `name` (a short fixed name such as `stdin`): one pass
// over the pieces with the set of name positions reached so far, no regular expression.
function globMatches(component, name) {
  const pieces = globPieces(component);
  if (pieces === null) return true;
  let reached = [0];
  for (const piece of pieces) {
    if (piece === ANY) {
      const from = Math.min(...reached);
      reached = [];
      for (let p = from; p <= name.length; p += 1) reached.push(p);
    } else {
      reached = reached.filter((p) => p < name.length && (piece === ONE || name[p] === piece)).map((p) => p + 1);
    }
    if (reached.length === 0) return false;
  }
  return reached.includes(name.length);
}

// True when a glob path component can match some all-digit name.
function globMatchesDigits(component) {
  const pieces = globPieces(component);
  return pieces === null || (pieces.length > 0 && pieces.every((p) => p === ANY || p === ONE || /^\d$/.test(p)));
}

// A word with its complete `${...}` parameter expansions removed, so their `#`, `^`, `,` and `~`
// operators are not taken for glob characters; their values are not known before run time. An
// unterminated `${` and everything after it stay in place.
function withoutParams(word) {
  let out = '';
  for (let k = 0; k < word.length; k += 1) {
    if (word[k] !== '$' || word[k + 1] !== '{') { out += word[k]; continue; }
    let depth = 0;
    let end = -1;
    for (let m = k + 1; m < word.length; m += 1) {
      if (word[m] === '{') depth += 1;
      else if (word[m] === '}' && (depth -= 1) === 0) { end = m; break; }
    }
    if (end < 0) return out + word.slice(k);
    k = end;
  }
  return out;
}

// The words a brace expansion (`{a,b}`; `{x..y}` counts as `*`) yields, or null past 64 words.
function braceWords(token) {
  const out = [];
  const stack = [token];
  while (stack.length) {
    const s = stack.pop();
    const group = firstBraceGroup(s);
    if (!group) { out.push(s); if (out.length > 64) return null; continue; }
    for (const alt of group.alts) stack.push(s.slice(0, group.start) + alt + s.slice(group.end + 1));
    if (stack.length > 64) return null;
  }
  return out;
}

// The first brace group to close that is a brace expansion: { start, end, alts }. One pass with a
// stack of open braces; a `${...}` parameter expansion is not one, and `{x..y}` yields `*`.
function firstBraceGroup(s) {
  const open = [];
  for (let k = 0; k < s.length; k += 1) {
    const c = s[k];
    if (c === '{') open.push({ start: k, param: s[k - 1] === '$', commas: [], seq: false });
    else if (c === '}' && open.length) {
      const group = open.pop();
      if (group.param) continue;
      if (group.commas.length) {
        const cuts = [group.start, ...group.commas, k];
        return { start: group.start, end: k, alts: cuts.slice(1).map((cut, n) => s.slice(cuts[n] + 1, cut)) };
      }
      if (group.seq && /^(-?\d+|[A-Za-z])\.\.(-?\d+|[A-Za-z])(\.\.-?\d+)?$/.test(s.slice(group.start + 1, k))) {
        return { start: group.start, end: k, alts: ['*'] };
      }
    } else if (open.length && c === ',') open.at(-1).commas.push(k);
    else if (open.length && c === '.' && s[k + 1] === '.') open.at(-1).seq = true;
  }
  return null;
}

// Why a shell or `source`/`.` script file is uninspectable, or null. A script file that is a file
// descriptor other than stdin (`/dev/fd/3`, `/proc/self/fd/3`: the last component all digits, not
// all zeros, under `fd`) carries text the guard cannot see. A script file with a glob, a brace
// expansion, a zsh numeric range (`<->`) or a glob group (`(...)`, `@(...)`) mid-word (`globWord`)
// is denied when it may expand to such a file or to stdin: judged by its ending as isStdinFile
// does, the last component can match `stdin`, or can match an all-digit name under a parent that
// can match `fd` (`/dev/std?`, `/dev/*/0`, `/dev/fd/[3]`, `/dev/std{in,}`), with every bracket
// expression taken as any one character and zsh EXTENDED_GLOB operators over-approximated
// (globPieces). Globs that cannot reach one (`scripts/*.sh`) are allowed.
function scriptFileReason(token, globWord) {
  if (globWord) return 'shell script file uses a zsh glob range or group (uninspectable)';
  const brace = hasBraceExpansion(token);
  const words = brace ? braceWords(token) : [token];
  if (words === null) return 'shell script file has too many brace expansions (uninspectable)';
  for (const expanded of words) {
    // Candidates, each judged on its own: the word as written, the word without its complete
    // `${...}` spans, and that word cut at its first `~` that does not start it (a zsh `~`
    // exclusion may span `/`). Each only adds denials.
    const plain = withoutParams(expanded);
    const tilde = plain.indexOf('~', 1);
    const candidates = [expanded, plain, ...(tilde > 0 ? [plain.slice(0, tilde)] : [])];
    for (const word of candidates) {
      const parts = pathParts(word);
      if (/^\d+$/.test(parts.at(-1) ?? '') && !/^0+$/.test(parts.at(-1)) && parts.at(-2) === 'fd') {
        return 'shell reads its script from a file descriptor (uninspectable)';
      }
    }
    if (brace && isStdinFile(expanded)) return 'shell script file built by brace expansion may be stdin (uninspectable)';
    // Glob characters inside a complete `${...}` are its operators, not globs, so the word as
    // written is not glob-checked; the other candidates are.
    if (!hasGlob(plain)) continue;
    for (const word of candidates.slice(1)) {
      const parts = pathParts(word);
      const last = parts.at(-1) ?? '';
      const parent = parts.at(-2);
      const fdParent = parent !== undefined && globMatches(parent, 'fd');
      if (globMatches(last, 'stdin') || (fdParent && globMatchesDigits(last))) {
        return 'shell script file glob may expand to stdin or a file descriptor (uninspectable)';
      }
    }
  }
  return null;
}

const base = (token) => token.split('/').pop();
// A command word's program name; zsh `=cmd` expands to the path of `cmd` (not `=(...)`).
const commandName = (token) => base(token.startsWith('=') && !token.startsWith('=(') ? token.slice(1) : token);
// A word that is a process substitution: `<(...)`, or zsh `=(...)` at the start of the word.
const isProcSub = (token) => token.includes('<(...)') || token.startsWith('=(...)');
// A word with a brace expansion (`{a,b}`, `{a..b}`), which bash expands at run time. `${...}`
// parameter expansions and the `$(...)`/`<(...)`/`$[...]` placeholders are not brace expansions;
// one linear pass with a stack of open braces.
function hasBraceExpansion(token) {
  const text = token.replace(/[$<>=]\(\.\.\.\)|\$\[\.\.\.\]/g, '');
  const open = [];
  for (let k = 0; k < text.length; k += 1) {
    const c = text[k];
    if (c === '{') open.push({ param: text[k - 1] === '$', sep: false });
    else if (c === '}' && open.length) {
      const group = open.pop();
      if (group.sep && !group.param) return true;
    } else if (open.length && (c === ',' || (c === '.' && text[k + 1] === '.'))) open.at(-1).sep = true;
  }
  return false;
}

const ANSI_C_SIMPLE = { a: '\u0007', b: '\b', e: '\u001b', E: '\u001b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
  '\\': '\\', "'": "'", '"': '"', '?': '?' };
// [pattern with the digits as group 1, radix, mask]; bash keeps only the low byte of octal and
// `\x` values. The braced `\x{H...}` takes every hex digit and an optional closing `}`, and only
// its last two digits (the low byte) are decoded, so a long run of digits loses no precision.
const ANSI_C_NUMERIC = [[/^([0-7]{1,3})/, 8, 0xff], [/^x\{([0-9A-Fa-f]*)\}?/, 16, 0xff],
  [/^x([0-9A-Fa-f]{1,2})/, 16, 0xff], [/^u([0-9A-Fa-f]{1,4})/, 16, null], [/^U([0-9A-Fa-f]{1,8})/, 16, null]];

// Reads `$'...'` from `start` (just after the opening quote); returns [text, index after the closing quote].
// Escapes are decoded as bash does: the single-character ones, octal `\NNN`, `\xHH`, `\x{H...}`,
// `\uHHHH`, `\UHHHHHHHH` and `\cX`; an unknown escape keeps its backslash, and a NUL ends the text.
function readAnsiC(src, start) {
  let text = '';
  let ended = false;
  let j = start;
  while (j < src.length && src[j] !== "'") {
    let piece = src[j];
    let step = 1;
    if (src[j] === '\\' && j + 1 < src.length) {
      const rest = src.slice(j + 1);
      const e = rest[0];
      const numeric = ANSI_C_NUMERIC.map(([re, radix, mask]) => [re.exec(rest), radix, mask]).find(([m]) => m);
      if (Object.hasOwn(ANSI_C_SIMPLE, e)) { piece = ANSI_C_SIMPLE[e]; step = 2; }
      else if (numeric) {
        const [m, radix, mask] = numeric;
        const digits = m[0].startsWith('x{') ? m[1].slice(-2) : m[1];
        const value = Number.parseInt(digits || '0', radix);
        const code = mask === null ? value : value & mask;
        piece = code > 0x10ffff ? '�' : String.fromCodePoint(code);
        step = 1 + m[0].length;
      } else if (e === 'c' && rest.length > 1) { piece = String.fromCharCode(rest.charCodeAt(1) & 0x1f); step = 3; }
      else { piece = `\\${e}`; step = 2; }
    }
    if (piece === '\u0000') ended = true;
    if (!ended) text += piece;
    j += step;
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

// Reads `$[...]` from `start` (just after `$[`); returns [body, index after the matching `]`].
function readBracket(src, start) {
  let depth = 1;
  let j = start;
  while (j < src.length) {
    if (src[j] === '[') depth += 1;
    else if (src[j] === ']') { depth -= 1; if (depth === 0) return [src.slice(start, j), j + 1]; }
    j += 1;
  }
  return [src.slice(start), src.length];
}

function readBalanced(src, start) {
  // `start` is just after `$(`; returns [body, index after the matching `)`].
  let depth = 1;
  let j = start;
  let pending = [];
  // Paren depth at which an arithmetic `((` opened (`$((` opens one at once); `<<` there is a shift.
  let arithAt = src[start] === '(' ? 0 : null;
  while (j < src.length) {
    const c = src[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '$' && src[j + 1] === '[') { j = readBracket(src, j + 2)[1]; continue; }
    if (c === '$' && src[j + 1] === "'") { j = readAnsiC(src, j + 2)[1]; continue; }
    if (c === "'") { const k = src.indexOf("'", j + 1); j = k < 0 ? src.length : k + 1; continue; }
    if (c === '"') { j += 1; while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1; j += 1; continue; }
    if (arithAt === null && heredocAt(src, j)) {
      const h = readHeredocDelim(src, j + 2);
      if (h) { pending.push(h); j = h.next; continue; }
    }
    if (c === '\n' && pending.length) {
      j += 1;
      for (const h of pending) j = readHeredocBody(src, j, h)[1];
      pending = [];
      continue;
    }
    if (c === '(') {
      if (arithAt === null && src[j + 1] === '(') arithAt = depth;
      depth += 1;
    } else if (c === ')') {
      depth -= 1;
      if (depth === 0) return [src.slice(start, j), j + 1];
      if (arithAt !== null && depth <= arithAt) arithAt = null;
    }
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

// Splits a shell command line into simple commands (arrays of words, quotes removed). A command
// array may carry `stdin` (its here-document or here-string text), `stdinLiteral` (a quoted
// here-document delimiter), `stdinProc` (a `<` redirect from a process substitution), `stdinDup`
// (stdin duplicated from another descriptor, `<&3`, or redirected from a file that is or may
// glob to one, `< /dev/fd/3`) and
// `pipedFrom` (the command piped into it; an empty array when the left side is unknown, such as a
// `(...)` subshell) and `globWords` (indexes of words cut short by a mid-word zsh range `<->` or a
// glob group `(...)`). Input nested deeper than MAX_DEPTH yields the TOO_DEEP marker command. With
// `arith`, the whole input is arithmetic and `<<` is never a here-document.
export function parse(src, depth = 0, arith = false) {
  if (depth > MAX_DEPTH) return [[TOO_DEEP]];
  const commands = [];
  let words = [];
  let word = '';
  let inWord = false;
  let dropNext = false;
  let hereString = false;
  let redirIn = false;
  let stdinDup = false; // `<&N` / `0<&N` duplicating stdin from another descriptor
  let pipedFrom = null;
  let pending = [];
  let parens = 0;
  let braces = 0;
  let arithAt = null; // paren depth at which an arithmetic `((` opened
  // `(...)` subshells and `{ ...; }` groups fed by a pipe: every command inside reads that pipe.
  const groups = [];
  const countStdin = () => { words.stdinCount = (words.stdinCount ?? 0) + 1; };
  // The word being read continues as a zsh glob range or group the tokenizer splits off.
  const markGlobWord = () => { (words.globWords ??= new Set()).add(words.length); };
  const endWord = () => {
    if (inWord) {
      if (dropNext) {
        if (hereString) words.stdin = word;
        else if (redirIn && isProcSub(word)) words.stdinProc = true;
        else if (stdinDup ? !/^(0+|-)$/.test(word) : redirIn && scriptFileReason(word, false)) words.stdinDup = true;
        dropNext = false;
        hereString = false;
        redirIn = false;
        stdinDup = false;
      } else {
        if (words.length === 0 && word === '{') {
          if (pipedFrom) groups.push({ kind: '{', depth: braces, from: pipedFrom });
          braces += 1;
        } else if (words.length === 0 && word === '}' && braces > 0) {
          braces -= 1;
          if (groups.at(-1)?.kind === '{' && groups.at(-1).depth === braces) groups.pop();
        }
        words.push(word);
      }
    }
    word = '';
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    dropNext = false;
    hereString = false;
    redirIn = false;
    stdinDup = false;
    const done = words.length ? words : null;
    if (done) {
      // A pipe reaches the next command pushed, across a newline or a comment, and every command
      // of a subshell or group it feeds.
      const from = pipedFrom ?? groups.at(-1)?.from;
      if (from) done.pipedFrom = from;
      commands.push(done);
      pipedFrom = null;
    }
    words = [];
    return done;
  };
  const sub = (body, inArith = false) => commands.push(...parse(body, depth + 1, inArith));
  const nested = (body, inArith = false, marker = '$(...)') => {
    sub(body, inArith);
    word += marker;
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
    } else if (c === '$' && src[i + 1] === '"') {
      i += 1; // `$"..."` is a locale string: quoted like `"..."`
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
        else if (d === '$' && src[i + 1] === '(') { const [body, next] = readBalanced(src, i + 2); nested(body, src[i + 2] === '('); i = next; }
        else if (d === '`') { const [body, next] = readBacktick(src, i + 1); nested(body); i = next; }
        else { word += d; i += 1; }
      }
      i += 1;
    } else if ((c === '$' || c === '<' || c === '>' || (c === '=' && !inWord)) && src[i + 1] === '(') {
      // `=(...)` is zsh's temporary-file process substitution where it starts a word.
      const [body, next] = readBalanced(src, i + 2);
      nested(body, c === '$' && src[i + 2] === '(', `${c}(...)`);
      i = next;
    } else if (c === '$' && src[i + 1] === '[') {
      const [body, next] = readBracket(src, i + 2);
      scanHeredoc(body);
      word += '$[...]';
      inWord = true;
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
        h.owner.stdin = body;
        h.owner.stdinLiteral = h.quoted;
        i = next;
      }
      pending = [];
    } else if (c === '|' && src[i + 1] === '|') {
      endCommand();
      i += 2;
    } else if (c === '|') {
      pipedFrom = endCommand() ?? [];
      i += src[i + 1] === '&' ? 2 : 1;
    } else if (';&\n()'.includes(c)) {
      if (c === '(' && inWord && !dropNext) markGlobWord(); // zsh `/dev/std(in)`, bash `@(...)`
      endCommand();
      if (c === '(') {
        if (arithAt === null && src[i + 1] === '(') arithAt = parens;
        if (pipedFrom) groups.push({ kind: '(', depth: parens, from: pipedFrom });
        parens += 1;
      } else if (c === ')') {
        parens -= 1;
        if (arithAt !== null && parens <= arithAt) arithAt = null;
        while (groups.at(-1)?.kind === '(' && groups.at(-1).depth >= parens) groups.pop();
      }
      i += 1;
    } else if (!arith && arithAt === null && heredocAt(src, i) && readHeredocDelim(src, i + 2)) {
      const h = readHeredocDelim(src, i + 2);
      const fd = inWord && /^\d+$/.test(word) ? word : '';
      if (fd) { word = ''; inWord = false; } else endWord();
      if (fd === '' || /^0+$/.test(fd)) countStdin();
      h.owner = words;
      pending.push(h);
      i = h.next;
    } else if (c === '>' || c === '<') {
      const fd = inWord && /^\d+$/.test(word) ? word : '';
      // zsh numeric range glob mid-word (`/dev/fd/<->`); still parsed as a redirect below.
      if (c === '<' && inWord && !fd && !dropNext && /^<\d*-\d*>/.test(src.slice(i, i + 48))) markGlobWord();
      if (fd) { word = ''; inWord = false; } else endWord();
      hereString = !arith && arithAt === null && src.startsWith('<<<', i);
      redirIn = c === '<' && !hereString;
      if (c === '<' && (fd === '' || /^0+$/.test(fd))) countStdin();
      stdinDup = c === '<' && src[i + 1] === '&' && (fd === '' || /^0+$/.test(fd));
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

// Strips keywords, assignments and wrappers; returns { words, scripts, stdinShell } where scripts
// are strings that run as commands of their own (`sh -c`, `eval`, `env -S`) and stdinShell marks a
// shell that reads its script from stdin (no `-c`, and `-s` or no script file; never one run by
// `xargs`, whose stdin is not the pipe; a script file or `source`/`.` file that isStdinFile
// matches, such as `/dev/stdin`, `/dev/fd/0` or `../dev/stdin`, also reads stdin). procScript marks a shell, `source` or `.`
// whose script file is a process substitution (`bash <(curl ...)`, `bash =(curl ...)`).
// runtimeScript marks a `-c` script that is exactly one command substitution (`sh -c "$(curl ...)"`).
// fileReason is set when a shell, `source` or `.` script file is uninspectable (scriptFileReason).
function resolve(tokens) {
  const scripts = [];
  let viaXargs = false;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    const name = commandName(t);
    if (KEYWORDS.has(t)) { i += 1; continue; }
    if (/^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(t)) { i += 1; continue; }
    if (name === 'eval') { scripts.push(tokens.slice(i + 1).join(' ')); return { words: [], scripts }; }
    if (t === 'source' || t === '.') {
      const at = tokens[i + 1] === '--' ? i + 2 : i + 1;
      const file = tokens[at] ?? '';
      if (isProcSub(file)) return { words: tokens.slice(i), scripts, procScript: true };
      const fileReason = scriptFileReason(file, tokens.globWords?.has(at));
      if (fileReason) return { words: tokens.slice(i), scripts, fileReason };
      if (isStdinFile(file)) return { words: tokens.slice(i), scripts, stdinShell: true };
    }
    if (SHELLS.has(name)) {
      let j = i + 1;
      let hasC = false;
      let hasS = false;
      while (j < tokens.length && /^[-+]/.test(tokens[j])) {
        const opt = tokens[j];
        if (opt === '--' || opt === '-') { j += 1; break; }
        if (/^[-+][A-Za-z]*c[A-Za-z]*$/.test(opt)) hasC = true;
        if (/^[-+][A-Za-z]*s[A-Za-z]*$/.test(opt)) hasS = true;
        const short = /^[-+][A-Za-z]+$/.test(opt);
        j += 1 + (short ? (opt.match(/[oO]/g) ?? []).length : SHELL_LONG_OPTS_WITH_ARG.has(opt) ? 1 : 0);
      }
      if (hasC && j < tokens.length) scripts.push(tokens[j]);
      const runtimeScript = hasC && tokens[j]?.trim() === '$(...)';
      const stdinShell = !hasC && !viaXargs && (hasS || j >= tokens.length || isStdinFile(tokens[j]));
      const procScript = !hasC && !hasS && isProcSub(tokens[j] ?? '');
      const fileReason = !hasC && !hasS && j < tokens.length ? scriptFileReason(tokens[j], tokens.globWords?.has(j)) : null;
      return { words: hasC ? [] : tokens.slice(i), scripts, stdinShell, procScript, runtimeScript, fileReason };
    }
    if (WRAPPERS.has(name)) {
      const withArg = WRAPPERS.get(name);
      if (name === 'xargs') viaXargs = true;
      i += 1;
      while (i < tokens.length && tokens[i].startsWith('-')) {
        const opt = tokens[i];
        if (opt === '--') { i += 1; break; }
        if (name === 'env' && (opt === '-S' || opt === '--split-string')) { scripts.push(tokens[i + 1] ?? ''); i += 2; continue; }
        if (name === 'env' && /^(-S|--split-string=)./.test(opt)) { scripts.push(opt.replace(/^(-S|--split-string=)/, '')); i += 1; continue; }
        i += withArg.has(opt) ? 2 : 1;
      }
      if (name === 'env') while (i < tokens.length && tokens[i].includes('=') && !tokens[i].startsWith('=')) i += 1;
      if (name === 'timeout' && i < tokens.length) i += 1; // duration
      continue;
    }
    break;
  }
  return { words: tokens.slice(i), scripts };
}

// Here-document or here-string text; RUNTIME when it may expand (`$`, a backtick) at run time.
const stdinText = (command) => (command.stdinLiteral || !/[$`]/.test(command.stdin) ? command.stdin : RUNTIME);

// The script a stdin shell reads: its own here-document or here-string, or the text piped in by
// `cat <<EOF` (no file arguments), `echo` or `printf`. Null when it is not inspectable (a file,
// another program, an unknown left side); RUNTIME when the text is built at run time.
function stdinScript(command) {
  if (command.stdinProc) return RUNTIME;
  if (typeof command.stdin === 'string') return stdinText(command);
  const from = command.pipedFrom;
  if (!from) return null;
  const { words } = resolve(from);
  const program = commandName(words[0] ?? '');
  if (!STDIN_SOURCES.has(program)) return null;
  const args = words.slice(1);
  if (program === 'cat') {
    const single = typeof from.stdin === 'string' && !from.stdinProc && !(from.stdinCount > 1);
    return args.every((a) => a === '-') && single ? stdinText(from) : null;
  }
  let text;
  if (program === 'echo') {
    while (args.length && /^-[neE]+$/.test(args[0])) args.shift();
    text = args.join(' ');
  } else {
    if (args[0] === '--') args.shift();
    if ((args[0] ?? '').startsWith('-')) return null; // `printf -v` and other options
    text = args[0] ?? '';
    if (text.includes('%')) return RUNTIME;
  }
  text = text.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  return /[$`\\]|<\(/.test(text) ? RUNTIME : text;
}

function gitReason(tokens) {
  const i = skipOptions(tokens, 1, GIT_OPTS_WITH_ARG);
  if (hasBraceExpansion(tokens[i] ?? '')) return 'git subcommand built by brace expansion (uninspectable)';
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
  if (hasBraceExpansion(group)) return 'gh command built by brace expansion (uninspectable)';
  if (group === 'api') return ghApiReason(tokens.slice(i + 1));
  // Help counts only directly after the group or the action, never as a later option's value. In
  // `gh auth`, `-h` followed by a value is `--hostname`, not help.
  const isHelp = (k) => tokens[k] === '--help' || (tokens[k] === '-h'
    && !(group === 'auth' && tokens[k + 1] !== undefined && !tokens[k + 1].startsWith('-')));
  if (isHelp(i + 1)) return null;
  const a = skipOptions(tokens, i + 1, GH_OPTS_WITH_ARG);
  const action = tokens[a];
  if (action === undefined) return null;
  if (hasBraceExpansion(action)) return 'gh command built by brace expansion (uninspectable)';
  if (isHelp(a + 1)) return null;
  if (group === 'auth') return action === 'status' ? null : `gh auth ${action}`;
  return GH_READ_ACTIONS.has(action) || action.endsWith('-list') ? null : `gh ${group} ${action}`;
}

// `scripts/repository/cli.mjs create` and `apply` change GitHub; `check` only reads. The program is known by the end of its
// path, in any letter case, with globs and brace expansions. A bare `cli.mjs` counts too, because the folder of an earlier
// `cd` is not followed.
function isRepositoryProgram(token) {
  const words = braceWords(token.toLowerCase());
  return words === null || words.some((word) => {
    const parts = pathParts(word);
    return parts.length > 0 && globMatches(parts.at(-1), 'cli.mjs') && (parts.length === 1 || globMatches(parts.at(-2), 'repository'));
  });
}

function repositoryReason(words) {
  if (MENTIONS.test(commandName(words[0]))) return null;
  const runner = words.findIndex((word) => RUNNERS.test(commandName(word)));
  const at = words.findIndex((word, k) => (k === 0 || (runner >= 0 && runner < k)) && isRepositoryProgram(word)
    && braceWords(words[k + 1] ?? '')?.every((next) => next !== 'create' && next !== 'apply') !== true);
  return at < 0 ? null : 'scripts/repository/cli.mjs create or apply';
}

export function bashReason(command, depth = 0) {
  for (const raw of parse(command, depth)) {
    if (raw[0] === TOO_DEEP) return `command nested deeper than ${MAX_DEPTH} levels (uninspectable)`;
    const { words, scripts, stdinShell, procScript, runtimeScript, fileReason } = resolve(raw);
    if (fileReason) return fileReason;
    if (procScript) return 'shell runs a script file from a process substitution (uninspectable)';
    if (runtimeScript) return 'shell -c script is a command substitution built at run time (uninspectable)';
    if (stdinShell) {
      if (raw.stdinCount > 1) return 'shell has more than one stdin redirect (uninspectable)';
      if (raw.stdinDup) return 'shell reads its script from another file descriptor (uninspectable)';
      const script = stdinScript(raw);
      if (script === RUNTIME) return 'shell reads a script built at run time from stdin (uninspectable)';
      if (script !== null) scripts.push(script);
      else if (raw.pipedFrom) return 'shell reads its script from a pipe the guard cannot inspect';
    }
    for (const script of scripts) {
      const reason = bashReason(script, depth + 1);
      if (reason) return reason;
    }
    if (words.length === 0) continue;
    if (hasBraceExpansion(words[0])) return 'command name built by brace expansion (uninspectable)';
    const program = commandName(words[0]);
    const reason = program === 'git' ? gitReason(words) : program === 'gh' ? ghReason(words) : repositoryReason(words);
    if (reason) return reason;
  }
  return null;
}

export function mcpReason(toolName, toolInput) {
  if (!toolName.startsWith('mcp__')) return null;
  const parts = toolName.split('__');
  const server = parts[1] ?? '';
  const tool = parts.slice(2).join('__');
  if (MCP_DENIED_TOOLS.has(toolName)) return `MCP tool ${toolName} (deletes worktrees)`;
  if (MCP_LOCAL_SERVERS.has(server) || MCP_LOCAL_TOOLS.has(toolName)) return null;
  if (tool === 'run_in_terminal') {
    const command = toolInput?.command;
    if (typeof command !== 'string') return `terminal command without an inspectable command (${toolName})`;
    const reason = bashReason(command);
    return reason ? `${reason} via ${toolName}` : null;
  }
  if (server === 'Claude_Browser' && tool.startsWith('preview_')) return null;
  const words = tool.toLowerCase().split(/[_-]+/).filter(Boolean);
  const isRead = (MCP_READ_VERBS.has(words[0]) || words.at(-1) === 'read') && !words.includes('or');
  if (isRead) return null;
  if (MCP_DEFAULT_DENY_SERVERS.has(server)) return `MCP tool ${toolName}`;
  return words.some((w) => MCP_WRITE_VERBS.has(w)) ? `MCP tool ${toolName}` : null;
}

export function decide(input) {
  if (!input || typeof input !== 'object') return null;
  if (!isSubagent(input)) return null;
  const toolName = String(input.tool_name ?? '');
  const reason = toolName === 'Bash'
    ? bashReason(String(input.tool_input?.command ?? ''))
    : mcpReason(toolName, input.tool_input);
  return reason ? denyDecision(input, reason) : null;
}

const isSubagent = (input) => Boolean(input) && typeof input.agent_id === 'string' && input.agent_id !== '';

function denyDecision(input, reason) {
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

// decide() that fails closed for a subagent: an internal error (for example input too large for
// the parser) denies the call instead of letting it through. The main session is still allowed.
export function safeDecide(input, inner = decide) {
  try {
    return inner(input);
  } catch (error) {
    const subagent = isSubagent(input);
    process.stderr.write(`subagent-guard: internal error, ${subagent ? 'denying' : 'allowing'}: ${error?.message}\n`);
    return subagent ? denyDecision(input, 'command the guard failed on with an internal error (uninspectable)') : null;
  }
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
  const decision = safeDecide(input);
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
