# Correction 3 of the GitHub-rooted workflow foundation

**Status:** approved by the user\
**Date:** 2026-09-04\
**Repository:** `syllik/ai-workflow`\
**Branch:** `task/github-rooted-agent-architecture`\
**PR:** #4\
**Initial head:** `fcbe029223b0e77d60b1c92918ff99c4170b0958`

## Goal

Close the five remaining Phase 1A safety and contract problems without expanding the architecture.

## Fixes

1. **Clean working tree.** The initial `plan/apply` is blocked on any tracked or untracked changes, including `AGENTS.md`, `.ai/context.md` and `.ai/decisions.md`. Only files created by the current apply process may be temporarily allowed, with exact paths and fingerprint; user files must not be accepted as generated.
2. **Symlink containment.** Forbid a symlink in any path segment between the workspace root and the repository/artifact. For existing and absent targets, check the real path of the nearest existing ancestor. Repeat the check immediately before clone/create/replace. Neither reading nor writing may go outside the root.
3. **Generated drift.** Regenerate the routing block in the current `AGENTS.md` with absolute GitHub URLs. `npm run verify`, run from the `ai-workflow` checkout, must detect a stale or missing central managed block even when no canonical workspace root is passed.
4. **English agent contract.** Remove the remaining recommendation for Luna to use an `approved plan`. Translate reusable agent prompts/templates in `prompts/` and `templates/` to English. Russian is allowed only in the human `plan.md` and the user README; Luna never reads the plan.
5. **Context budget invariant.** For a managed repository only `contextPath: .ai/context.md` is allowed. Any other path is rejected by manifest validation, so the 8 KB limit cannot be bypassed.

## Checks

- an untracked contract file before the run gives `DIRTY_REPOSITORY`, zero operations and is not changed;
- generated artifacts of the current apply are allowed only by exact path/hash, after which the single-pass apply still converges;
- an intermediate symlink pointing outside blocks clone and file operations, and the outside directory stays unchanged;
- the checked-in `AGENTS.md` matches the renderer, and a deliberate stale block breaks `workspace check`;
- executable prompts/templates contain no Cyrillic and no positive instructions to read the human plan;
- a custom managed context path is invalid; a standard oversized context gives `BUDGET_EXCEEDED`;
- the previous 41 tests and the new regression tests pass.

## Constraints

- Do not change dependencies, the project list or the approved architecture.
- Do not run a real apply against `/Users/mihaildovgun/Desktop/WORK`.
- Do not change other repositories; backend strictly read-only.
- Use the same branch and PR #4.
- Mark Correction 2 state/result superseded.
- Do not use subagents, reset, rebase, stash, force-push, merge or auto-merge.
- After focused tests run `npm test`, `npm run verify`, `git diff --check` and a full diff review.

After publication Luna stops at `READY_FOR_HUMAN_MERGE` for a new Sol review.
