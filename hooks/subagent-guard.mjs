#!/usr/bin/env node
// Claude Code PreToolUse hook: subagents never push, merge or write to GitHub.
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
// Unparsable input fails open (exit 0, no decision) and is logged to stderr.

import { pathToFileURL } from 'node:url';

const SEPARATORS = /&&|\|\||;|\||&|\n|\$\(|`|\(|\)|\{|\}/;
const WRAPPERS = new Set(['sudo', 'command', 'exec', 'nohup', 'time', 'builtin', 'xargs', 'nice']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);
const GIT_OPTS_WITH_ARG = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
const GH_OPTS_WITH_ARG = new Set(['-R', '--repo', '--hostname']);
const GH_PR_WRITES = new Set(['create', 'edit', 'comment', 'close', 'merge', 'review', 'ready']);
const GH_ISSUE_WRITES = new Set(['create', 'edit', 'comment', 'close', 'reopen', 'delete']);
const WRITE_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const MCP_WRITE_PREFIX = /^(create_|update_|add_|merge_|delete_|push_)/;
const MCP_WRITE_NAMES = new Set(['issue_write', 'sub_issue_write', 'pull_request_review_write']);

const base = (token) => token.split('/').pop();

function segments(command) {
  // Quotes are dropped so `bash -c 'git push'` is checked as `bash -c git push`.
  return command.replace(/['"\\]/g, ' ').split(SEPARATORS)
    .map((part) => part.trim().split(/\s+/).filter(Boolean))
    .filter((tokens) => tokens.length > 0);
}

function stripPrefix(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) { i += 1; continue; }
    if (base(t) === 'env') { i += 1; while (i < tokens.length && (tokens[i].startsWith('-') || tokens[i].includes('='))) i += 1; continue; }
    if (base(t) === 'timeout') { i += 1; while (i < tokens.length && /^(-|\d)/.test(tokens[i])) i += 1; continue; }
    if (WRAPPERS.has(base(t))) { i += 1; while (i < tokens.length && tokens[i].startsWith('-')) i += 1; continue; }
    if (SHELLS.has(base(t))) { i += 1; while (i < tokens.length && tokens[i].startsWith('-')) i += 1; continue; }
    break;
  }
  return tokens.slice(i);
}

function skipOptions(tokens, start, withArg) {
  let i = start;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    i += withArg.has(tokens[i]) ? 2 : 1;
  }
  return i;
}

function gitReason(tokens) {
  const i = skipOptions(tokens, 1, GIT_OPTS_WITH_ARG);
  return tokens[i] === 'push' ? 'git push' : null;
}

function ghApiWrites(args) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '-X' || a === '--method') {
      if (WRITE_METHODS.has(String(args[i + 1] ?? '').toUpperCase())) return true;
    } else if (/^-X/.test(a) || a.startsWith('--method=')) {
      if (WRITE_METHODS.has(a.replace(/^(-X=?|--method=)/, '').toUpperCase())) return true;
    } else if (/^(-f|-F|--field|--raw-field|--input)(=|$)/.test(a) || /^-[fF]./.test(a)) {
      return true;
    }
  }
  return false;
}

function ghReason(tokens) {
  const i = skipOptions(tokens, 1, GH_OPTS_WITH_ARG);
  const group = tokens[i];
  const action = tokens[skipOptions(tokens, i + 1, GH_OPTS_WITH_ARG)];
  if (group === 'pr' && GH_PR_WRITES.has(action)) return `gh pr ${action}`;
  if (group === 'issue' && GH_ISSUE_WRITES.has(action)) return `gh issue ${action}`;
  if (group === 'api' && ghApiWrites(tokens.slice(i + 1))) return 'gh api write';
  return null;
}

export function bashReason(command) {
  for (const raw of segments(command)) {
    const tokens = stripPrefix(raw);
    if (tokens.length === 0) continue;
    const program = base(tokens[0]);
    const reason = program === 'git' ? gitReason(tokens) : program === 'gh' ? ghReason(tokens) : null;
    if (reason) return reason;
  }
  return null;
}

export function mcpReason(toolName) {
  if (!toolName.startsWith('mcp__')) return null;
  const tool = toolName.split('__').pop();
  return MCP_WRITE_PREFIX.test(tool) || MCP_WRITE_NAMES.has(tool) ? `MCP write tool ${toolName}` : null;
}

export function decide(input) {
  if (!input || typeof input !== 'object') return null;
  if (typeof input.agent_id !== 'string' || input.agent_id === '') return null;
  const toolName = String(input.tool_name ?? '');
  const reason = toolName === 'Bash'
    ? bashReason(String(input.tool_input?.command ?? ''))
    : mcpReason(toolName);
  if (!reason) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `subagent-guard: ${reason} is not allowed from a subagent `
        + `(agent_type ${input.agent_type ?? 'unknown'}). Subagents never push, merge or write to GitHub; `
        + 'report back to the parent session instead (global/core.md).'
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`subagent-guard: internal error, allowing: ${error.message}\n`);
  });
}
