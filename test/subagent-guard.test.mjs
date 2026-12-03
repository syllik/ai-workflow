import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const hook = fileURLToPath(new URL('../hooks/subagent-guard.mjs', import.meta.url));
const subagent = { agent_id: 'agent-123', agent_type: 'executor' };

function run(stdin) {
  const result = spawnSync(process.execPath, [hook], {
    input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin), encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
  return { decision: result.stdout.trim() ? JSON.parse(result.stdout) : null, stderr: result.stderr };
}

function bash(command, caller = subagent) {
  return run({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...caller });
}

function assertDenied({ decision }) {
  assert.equal(decision?.hookSpecificOutput?.hookEventName, 'PreToolUse');
  assert.equal(decision.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(decision.hookSpecificOutput.permissionDecisionReason, /subagent-guard/);
}

function assertAllowed({ decision }) {
  assert.equal(decision, null);
}

test('subagent git push is denied, including wrapped and compound forms', () => {
  assertDenied(bash('git push origin HEAD'));
  assertDenied(bash('git -C /tmp/repo push'));
  assertDenied(bash('npm test && git push'));
  assertDenied(bash("bash -c 'git push --force'"));
});

test('subagent gh pr merge and GitHub writes via gh are denied', () => {
  assertDenied(bash('gh pr merge 5'));
  assertDenied(bash('gh -R syllik/ai-workflow pr create --fill'));
  assertDenied(bash('gh issue comment 97 --body hi'));
});

test('subagent gh api write calls are denied', () => {
  assertDenied(bash('gh api -X POST repos/syllik/ai-workflow/issues -f title=x'));
  assertDenied(bash('gh api --method=PATCH repos/o/r/pulls/1'));
  assertDenied(bash('gh api repos/o/r/issues/1/comments -F body=@file'));
});

test('subagent GitHub MCP write tools are denied', () => {
  for (const tool_name of [
    'mcp__github__merge_pull_request', 'mcp__a57b__create_pull_request', 'mcp__github__issue_write',
    'mcp__github__pull_request_review_write', 'mcp__github__push_files'
  ]) {
    assertDenied(run({ tool_name, tool_input: {}, ...subagent }));
  }
});

test('subagent read-only commands and MCP reads are allowed', () => {
  assertAllowed(bash('git status'));
  assertAllowed(bash('git log --grep push'));
  assertAllowed(bash('gh pr view 5'));
  assertAllowed(bash('gh api repos/syllik/ai-workflow/pulls'));
  assertAllowed(run({ tool_name: 'mcp__github__pull_request_read', tool_input: {}, ...subagent }));
  assertAllowed(run({ tool_name: 'Read', tool_input: { file_path: '/tmp/x' }, ...subagent }));
});

test('main-session calls pass untouched', () => {
  assertAllowed(bash('git push origin HEAD', {}));
  assertAllowed(bash('gh pr merge 5', { agent_type: 'orchestrator' }));
  assertAllowed(run({ tool_name: 'mcp__github__merge_pull_request', tool_input: {} }));
});

test('unparsable input fails open and logs to stderr', () => {
  const result = run('not json');
  assert.equal(result.decision, null);
  assert.match(result.stderr, /unparsable/);
});
