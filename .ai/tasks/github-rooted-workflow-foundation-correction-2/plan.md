# Correction 2 of the GitHub-rooted workflow foundation

**Status:** approved by the user\
**Date:** 2026-09-03\
**Repository:** `syllik/ai-workflow`\
**Branch:** `task/github-rooted-agent-architecture`\
**PR:** #4\
**Initial head:** `656d3d4cefddef771c2aa205c878009b5fd8eff0`

## Goal

Eliminate the five remaining Phase 1A blockers so that the canonical `check/apply` actually works, target repositories get correct GitHub routing, and a filled project context remains durable project memory.

## Fixes

1. **Project context.** If `.ai/context.md` is absent, create a scaffold. If it exists, do not overwrite it, do not compare it with the empty template and do not block because of filled content. Check the file type and the 8 KB limit. Delete the test that pins `POPULATED_CONTEXT`.
2. **GitHub routing.** The generated target `AGENTS.md` must use absolute links to `syllik/ai-workflow/FLOW.md`, manifest, index and role files. Only the target `AGENTS.md`, `.ai/context.md`, decisions and task files remain local. The profile renderer also uses the absolute canonical route.
3. **Single-pass apply.** For a missing managed repository, one `workspace apply` command must safely perform the clone, check the repository and create the contract. Success is allowed only after a final plan with no pending operations. A read-only repository stays without writes after the clone.
4. **Targeted budget check.** Do not walk and do not read the whole of `~/Desktop/WORK`. Check only known artifacts: central `AI.md`, `FLOW.md`, `global/*`, task Markdown next to the manifest and the corresponding `AGENTS.md`/`.ai` files of managed repositories. Include the human `plan.md` in the 16 KB check.
5. **Human-only plan.** Remove from the README and agent rules the instruction for Luna to read `plan.md`. Luna executes only the English `prompt.md` and uses `state.md` for resume; the Russian plan stays only for the user.

## Execution

- For each problem, first write a failing test, then a minimal fix.
- Do not change dependencies, the manifest project list or the approved architecture.
- Do not run a real apply against `/Users/mihaildovgun/Desktop/WORK`.
- Do not change other repositories; backend stays strictly read-only.
- Use the same branch and PR #4.
- Mark the previous correction state/result as superseded.
- Run focused tests, `npm test`, `npm run verify`, `git diff --check` and a full diff review.
- Do not use subagents, reset, rebase, stash, force-push, merge or auto-merge.

## Readiness criteria

- a filled context does not cause drift/block and is preserved unchanged;
- target routing works directly from any managed repository;
- one apply brings a missing managed repo to a fully created contract;
- a read-only clone produces no writes;
- the validator does not read unrelated workspace files and checks all approved Markdown budgets;
- Luna is nowhere required to read the Russian plan;
- PR #4 ends in `READY_FOR_HUMAN_MERGE` for a repeat Sol review.
