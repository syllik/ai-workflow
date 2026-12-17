import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { decide } from '../hooks/agent-tier-guard.mjs';

const hook = fileURLToPath(new URL('../hooks/agent-tier-guard.mjs', import.meta.url));

function run(stdin) {
  const result = spawnSync(process.execPath, [hook], {
    input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin), encoding: 'utf8'
  });
  assert.equal(result.status, 0, result.stderr);
  return { decision: result.stdout.trim() ? JSON.parse(result.stdout) : null, stderr: result.stderr };
}

const agent = (tool_input) => ({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input });

function assertDenied({ decision }, pattern) {
  assert.equal(decision?.hookSpecificOutput?.hookEventName, 'PreToolUse');
  assert.equal(decision.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(decision.hookSpecificOutput.permissionDecisionReason, pattern);
}

test('deep-reviewer without a high-risk subject is denied', () => {
  for (const prompt of ['Review the diff of the button padding.', 'Re-review commit abc123.', 'Review PR 12: spacing']) {
    assertDenied(run(agent({ subagent_type: 'deep-reviewer', description: 'Review PR', prompt })), /reviewer/);
  }
});

test('deep-reviewer with a high-risk subject or an explicit reason passes', () => {
  const allowed = [
    'Review the OTP sign-in flow.',
    'Security review of the webhook handler.',
    'Check the payment refund path.',
    'Review the settle-up ledger rounding.',
    'Data loss risk in the migration.',
    'Spec review of the Workers move.',
    'Architecture review of the queue design.',
    'Проверь авторизацию и безопасность.',
    'Re-review commit abc123.\nDeep review reason: fix to the refund rounding',
  ];
  for (const prompt of allowed) {
    assert.equal(run(agent({ subagent_type: 'deep-reviewer', description: 'Review', prompt })).decision, null, prompt);
  }
});

test('a generic "spec" mention does not qualify for deep review', () => {
  assert.notEqual(decide(agent({ subagent_type: 'deep-reviewer', description: 'R1', prompt: 'Check the diff against the spec.' })), null);
});

test('general-purpose, claude or no subagent_type without model is denied', () => {
  for (const subagent_type of ['general-purpose', 'claude', undefined, '']) {
    assertDenied(run(agent({ subagent_type, description: 'x', prompt: 'do y' })), /tier agent/);
  }
});

test('general-purpose with model, tier agents and other built-ins pass', () => {
  const inputs = [
    { subagent_type: 'general-purpose', model: 'sonnet' },
    { model: 'haiku' },
    { subagent_type: 'executor' },
    { subagent_type: 'reviewer' },
    { subagent_type: 'scout' },
    { subagent_type: 'fork' },
    { subagent_type: 'Explore' },
  ];
  for (const input of inputs) {
    assert.equal(run(agent({ description: 'x', prompt: 'do y', ...input })).decision, null, JSON.stringify(input));
  }
});

test('other tools and bad input are allowed', () => {
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'ls' } }).decision, null);
  const bad = run('not json');
  assert.equal(bad.decision, null);
  assert.match(bad.stderr, /unparsable input, allowing/);
});
