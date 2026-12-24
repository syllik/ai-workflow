# Model tiers

Roles reference capability tiers, not model names. A model name never grants a role or authority. Subagents stay within the parent session's provider. Pick the cheapest tier that fits the task; escalate one tier only after the lower tier visibly failed, and say so in the report.

- `frontier` — only on the owner's explicit request: a new product spec, a hard audit or synthesis. Never orchestrates or executes; may use read-only `fast` subagents.
- `deep` — architecture and spec review, high-risk review (money, auth, security, data loss), debugging after a `standard` attempt failed.
- `standard` — every orchestrator session (plan approved or not), the lead coordinator (`high` effort), Executor, normal review. Review is never `routine` or `fast`.
- `routine` — reports, docs and copy edits, mechanical edits from an exact spec; never an orchestrator. Tiers grant no authority: GitHub/Issues/Projects mutations stay with the roles and task authority defined in `global/core.md` and `global/publisher.md`, never with a subagent.
- `fast` — search, reading, running tests, summarizing logs; never writes code.
- Release QA (2026-12-21): `qa-tester` runs on `routine` (checks checklist lines with throwaway test accounts and returns a report); `qa-verifier` runs on `standard` (re-runs every product failure before a bug is filed). Neither files bugs or writes to GitHub; parallel testers get separate run files and accounts. Exception to the read-only rule for test subagents in `global/core.md`: these two may create and delete test data on staging/preview hosts with the run's own throwaway test accounts only, never repository or GitHub writes and never production; definitions in `agents/qa-tester.md` and `agents/qa-verifier.md`.

Session defaults: a new session starts on `standard`. The orchestrator is always `standard`, whether or not the plan is approved; never `routine`, `fast`, `deep` or `frontier`. A rotation or handoff successor that continues orchestration is `standard` too. Architecture review the orchestrator needs goes to a read-only `deep` subagent or a separate session. A `frontier` session ends with a handoff to a `standard` orchestrator. Session rotation by context size is triggered by the DDF context-budget rule ([`docs/orchestrator/handoff.md#context-budget`](https://github.com/syllik/deep-dark-factory/blob/HEAD/docs/orchestrator/handoff.md#context-budget)): at the soft limit hand off at the next checkpoint, at the hard limit finish the current step, hand off and stop. A session watched by a lead coordinator does not stop there: it clears itself and continues from its handoff (`global/coordinator.md`, "Rotation of the sessions it watches"). The lead coordinator (`global/coordinator.md`) has its own limit in the local harness configuration and does not hand off before it.

Effort: `medium` by default; `high` only for `deep` and for the lead coordinator, which stays on `standard`; `low` for `fast`; higher levels only on the owner's request.

Subagent calls always set the tier explicitly; a subagent never inherits a `frontier` parent. When `fast` is insufficient, escalate to `routine`. Claude Code tier agents with tool allowlists live in `agents/`; `hooks/agent-tier-guard.mjs` denies a `deep` review without a high-risk subject and an untiered subagent without a model (`global/settings-guard.md`).

## Provider mapping

Add a provider row when it is first used. A session whose provider has no row uses no subagents until the row is added.

The table and the `agents/` definitions name the model family only, never a version: agents use the harness alias (`model: opus`), which selects the version. A harness that needs a full model ID pins it in its own local config, not here.

| Provider | `frontier` | `deep` | `standard` | `routine` | `fast` |
| --- | --- | --- | --- | --- | --- |
| Anthropic | Fable, medium effort | Opus, high effort | Opus, medium effort | Sonnet, medium effort | Haiku, low effort |
