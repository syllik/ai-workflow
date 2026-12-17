import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { decide } from '../hooks/agent-tier-guard.mjs';

const hook = fileURLToPath(new URL('../hooks/agent-tier-guard.mjs', import.meta.url));

function run(stdin, script = hook) {
  const result = spawnSync(process.execPath, [script], {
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

test('word parts do not qualify: author, footprint, discharge, restore button, долго', () => {
  for (const prompt of [
    'Review the author list.', 'Check the bundle footprint.', 'Review the discharge copy.',
    'Restore button styling review.', 'Почему страница долго грузится?', 'Do not commit secrets.', 'Ask the secretary.'
  ]) {
    assert.notEqual(decide(agent({ subagent_type: 'deep-reviewer', description: 'R1', prompt })), null, prompt);
  }
});

test('the Task tool name and model "inherit" are covered', () => {
  assertDenied(run({ tool_name: 'Task', tool_input: { subagent_type: 'deep-reviewer', prompt: 'Review padding' } }), /reviewer/);
  assertDenied(run(agent({ subagent_type: 'general-purpose', model: 'inherit', prompt: 'x' })), /tier agent/);
});

test('runs through a symlink and from a path with spaces', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent tier guard '));
  try {
    const spaced = join(dir, 'with space', 'agent-tier-guard.mjs');
    mkdirSync(join(dir, 'with space'));
    copyFileSync(hook, spaced);
    const link = join(dir, 'link.mjs');
    symlinkSync(hook, link);
    const input = agent({ subagent_type: 'deep-reviewer', prompt: 'Review button padding' });
    assertDenied(run(input, spaced), /reviewer/);
    assertDenied(run(input, link), /reviewer/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
