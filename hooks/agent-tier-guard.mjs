#!/usr/bin/env node
// Claude Code PreToolUse hook for the Agent tool: enforces the subagent tier rules of global/models.md
// Install: global/settings-guard.md#agent-tier-guard.
// 1. `deep-reviewer` only for money / auth / security / data-loss code or spec / architecture review.
//    The brief must name such a subject, or carry an explicit line `Deep review reason: <why>`.
// 2. `general-purpose`, `claude` or no subagent_type must pass `model` (no silent model inheritance).
// Kept apart from subagent-guard.mjs (the security guard) on purpose: this one is about cost and
// fails open on bad input, so a bug here can never weaken the security hook.
// Contract (https://code.claude.com/docs/en/hooks): stdin JSON with tool_name and tool_input; to block,
// print a PreToolUse permissionDecision "deny" with a reason and exit 0.
import { readFileSync } from 'node:fs';

export const DEEP_SUBJECT = new RegExp(
  [
    // money
    'money', 'payment', 'payout', 'billing', 'invoice', 'refund', 'charge', 'wallet', 'withdraw', 'deposit',
    'currency conversion', 'settle[- ]?up', 'ledger', 'subscription', 'pricing',
    // auth
    'auth', 'login', 'log[- ]?in', 'sign[- ]?in', 'sign[- ]?up', 'otp', 'session cookie', 'jwt', 'oauth',
    'password', 'credential', 'access token', 'api key', 'permission', 'rbac', 'role check',
    // security
    'security', 'secur', 'vulnerab', 'xss', 'csrf', 'ssrf', 'injection', 'exploit', 'secret', 'encrypt',
    'sandbox escape', 'threat model', 'cve',
    // data loss
    'data[- ]loss', 'migration', 'backup', 'restore', 'delete data', 'destructive', 'irreversib',
    // spec / architecture
    'spec review', 'review (of )?(the |this )?spec\\b', 'spec/architecture', 'specification review', 'architecture',
    '\\badr\\b', 'system design',
    // Russian
    'деньг', 'денеж', 'оплат', 'платеж', 'платёж', 'выплат', 'возврат', 'баланс', 'долг', 'авториз',
    'аутентиф', 'логин', 'пароль', 'безопасн', 'уязвим', 'секрет', 'шифр', 'миграц', 'потер[яи] данных',
    'бэкап', 'бекап', 'архитектур', 'ревью спек',
  ].join('|'),
  'i',
);
export const DEEP_REASON = /deep review reason\s*:\s*\S/i;
const NEEDS_MODEL = new Set(['general-purpose', 'claude', '']);

export function decide(input) {
  if (!input || (input.tool_name !== 'Agent' && input.tool_name !== 'Task')) return null;
  const ti = input.tool_input ?? {};
  const type = String(ti.subagent_type ?? '').trim();
  const text = `${ti.description ?? ''}\n${ti.prompt ?? ''}`;
  if (type === 'deep-reviewer' && !DEEP_SUBJECT.test(text) && !DEEP_REASON.test(text)) {
    return (
      'deep-reviewer (Opus high) is only for money, auth, security, data-loss code or spec/architecture review ' +
      '(ai-workflow global/models.md). Use subagent_type "reviewer" for this review, or, if it really is high-risk, ' +
      'add a line "Deep review reason: <why>" to the brief.'
    );
  }
  if (NEEDS_MODEL.has(type) && !ti.model) {
    return (
      `subagent_type "${type || '(none)'}" would inherit the session model. Name a tier agent ` +
      '(executor, reviewer, deep-reviewer, routine, scout, design-critic) or pass `model` (ai-workflow global/models.md).'
    );
  }
  return null;
}

function main() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch (e) {
    process.stderr.write(`agent-tier-guard: unparsable input, allowing (${e.message})\n`);
    return;
  }
  let reason = null;
  try {
    reason = decide(input);
  } catch (e) {
    process.stderr.write(`agent-tier-guard: internal error, allowing (${e.message})\n`);
    return;
  }
  if (reason) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
      }),
    );
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
