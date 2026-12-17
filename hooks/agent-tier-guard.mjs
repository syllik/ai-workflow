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
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Each entry must start at a word start (no letter or digit before it), so "auth" does not match
// "author" and "долг" does not match inside another word. Entries are stems unless they end in a word boundary.
const SUBJECTS = [
  // money
  'money', 'monetar', 'payments?\\b', 'payouts?', 'billing', 'invoic', 'refund', 'charges\\b', 'chargeback',
  'wallet', 'withdraw', 'deposit', 'currency conversion', 'settle[- ]?up', 'ledger', 'subscription', 'pricing',
  'debts?\\b', 'balances?\\b', 'transfers?\\b',
  // auth
  'auth\\b', 'authn', 'authz', 'authentic', 'authoriz', 'log[- ]?in\\b', 'sign[- ]?in\\b', 'sign[- ]?up\\b',
  'otp\\b', 'sessions? (token|cookie|handling|fixation|expiry)', 'jwt', 'oauth', 'passwords?\\b', 'credentials?\\b',
  '(access|refresh|bearer|session|csrf|api) tokens?\\b', 'api keys?\\b', 'rbac', 'roles? (check|based)', 'hmac',
  'signature verif',
  // security
  'security', 'secure\\b', 'vulnerab', 'xss', 'csrf', 'ssrf', 'injection', 'exploit', 'secrets? (handling|management|storage|leak|rotation)',
  'encrypt', 'decrypt', 'sandbox escape', 'threat model', 'cve-\\d', 'privacy', 'pii\\b',
  // data loss
  'data[- ]loss', 'migrations?\\b', 'backups?\\b', 'data restore', '(delete|deletion of|purge|truncate) (data|records|rows|users|accounts)',
  'drop table', 'purge', 'irreversib', 'destructive',
  // spec / architecture review
  'spec review', 'review (of )?(the |this )?spec(ification)?\\b', 'spec/architecture', 'specification review',
  'architecture review', 'architectural', 'adr\\b', 'system design',
  // Russian
  'деньг', 'денеж', 'оплат', 'плат[её]ж', 'выплат', 'возврат(?! к)', 'баланс', 'долг(?!о)', 'авториз', 'аутентиф',
  'вход в (аккаунт|систему)', 'логин', 'парол', 'безопасн', 'уязвим', 'секрет(?!ар)', 'шифр', 'расшифр', 'миграц',
  'потер[яи] данных', 'удалени[ея] данных', 'бэкап', 'бекап', 'резервн', 'архитектур', 'спецификац', 'ревью спек',
  'персональн',
];
export const DEEP_SUBJECT = new RegExp(`(?<![\\p{L}\\p{N}])(?:${SUBJECTS.join('|')})`, 'iu');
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
  if (NEEDS_MODEL.has(type) && (!ti.model || ti.model === 'inherit')) {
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
