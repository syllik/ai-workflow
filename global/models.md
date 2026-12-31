# Model tiers

Roles reference capability tiers, not model names. A model name never grants a role or authority. Subagents stay within the parent session's provider. Pick the cheapest tier that fits the task; escalate one tier only after the lower tier visibly failed, and say so in the report.

- `frontier` — only on the owner's explicit request: a new product spec, a hard audit or synthesis. Never orchestrates or executes; may use read-only `fast` subagents.
- `deep` — architecture and spec review, high-risk review (money, auth, security, data loss), debugging after a `standard` attempt failed.
- `standard` — every orchestrator session (plan approved or not), the lead coordinator (`high` effort), Executor, normal review. Review is never `routine` or `fast`.
- `routine` — reports, docs and copy edits, mechanical edits from an exact spec; never an orchestrator. Give it: word and text replacements from a list, documents, removal of unused things from a list, review corrections that name the file, the line and the new text. Logic, tests of behaviour, merge conflicts, money and sign-in stay on `standard`. After one failure of `routine` the piece goes to `standard`. Tiers grant no authority: GitHub/Issues/Projects mutations stay with the roles and task authority defined in `global/core.md` and `global/publisher.md`, never with a subagent.
- `fast` — search, reading, running tests, summarizing logs; never writes code.
- Release QA (2026-12-21): `qa-tester` runs on `routine` (checks checklist lines with throwaway test accounts and returns a report); `qa-verifier` runs on `standard` (re-runs every product failure before a bug is filed). Neither files bugs or writes to GitHub; parallel testers get separate run files and accounts. Exception to the read-only rule for test subagents in `global/core.md`: these two may create and delete test data on staging/preview hosts with the run's own throwaway test accounts only, never repository or GitHub writes and never production; definitions in `agents/qa-tester.md` and `agents/qa-verifier.md`.
- Preview check (2026-12-30): `preview-tester` runs on `routine`. It looks at a finished page of a pull request before the owner does, creates no data and writes nothing to GitHub; definition in `agents/preview-tester.md`. When (owner, 2026-12-31): one run per new page, screen or clearly visible change, last of all checks: after CI is green and the review approved the same head, before the owner sees it. Findings are corrected in one push; then CI again, the review reads only that diff, and the tester repeats only the corrected place. Not for a text or one small fix. iPhone (owner, 2026-12-31): in the same run, last, public pages in Safari of the iPhone Simulator, for the changes named in the agent file; the brief asks for it by name. Once before every release the session that runs release QA starts `preview-tester` for this check alone, on the pinned release preview. One simulator at a time for all sessions of the Mac. It replaces neither the review nor release QA.

Session defaults: a new session starts on `standard`. The orchestrator is always `standard`, whether or not the plan is approved; never `routine`, `fast`, `deep` or `frontier`. A handoff successor that continues orchestration is `standard` too. Architecture review the orchestrator needs goes to a read-only `deep` subagent or a separate session. A `frontier` session ends with a handoff to a `standard` orchestrator. Context size is no reason to hand off, stop or clear a session: it is compacted automatically and keeps a journal (`global/coordinator.md`, "Context and journal of a long session"). For sessions under this canon this replaces the rotation at the soft and hard limits of the DDF context-budget rule. Other handoff occasions a project defines stay in force.

Effort: `medium` by default; `high` only for `deep` and for the lead coordinator, which stays on `standard`; `low` for `fast`; higher levels only on the owner's request.

Subagent calls always set the tier explicitly; a subagent never inherits a `frontier` parent. When `fast` is insufficient, escalate to `routine`. Claude Code tier agents with tool allowlists live in `agents/`; `hooks/agent-tier-guard.mjs` denies a `deep` review without a high-risk subject and an untiered subagent without a model (`global/settings-guard.md`).

Parallel subagents: the maximum is in `global/core.md` (5 per session, of which at most 3 `standard` or `deep`). `hooks/limits-balancer.mjs` lowers it when the plan limits run short: level OK 5 per session, FAST 4 over all sessions, LOW 2 over all sessions, EMPTY 1 and only for a session of rank 1 (thresholds: `global/settings-guard.md`).
The hook grants nothing beyond that maximum. After a refusal wait for a free place or the time it names; do not start the work another way.

Superpowers skills, main sessions only: new feature or spec → `superpowers:brainstorming`; plan with 3+ tasks → `superpowers:writing-plans`; bug after one failed attempt → `superpowers:systematic-debugging`. The agents in `agents/` get no Skill tool; `agents/executor.md` holds the condensed discipline. Project and role rules win.

Review feedback: first check the finding against the code, then fix it; reject a wrong finding with the reason. If the reviewer keeps it, it is disputed and a human decides (`global/reviewer.md`).

## Provider mapping

Add a provider row when it is first used. A session whose provider has no row uses no subagents until the row is added.

The table and the `agents/` definitions name the model family only, never a version: agents use the harness alias (`model: opus`), which selects the version. A harness that needs a full model ID pins it in its own local config, not here.

| Provider | `frontier` | `deep` | `standard` | `routine` | `fast` |
| --- | --- | --- | --- | --- | --- |
| Anthropic | Fable, medium effort | Opus, high effort | Opus, medium effort | Sonnet, medium effort | Haiku, low effort |
