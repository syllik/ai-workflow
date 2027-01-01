# Correction of the GitHub-rooted workflow foundation

**Status:** approved by the user\
**Date:** 2026-09-03\
**Repository:** `syllik/ai-workflow`\
**Branch:** `task/github-rooted-agent-architecture`\
**PR:** #4\
**Initial implementation head:** `06b293d9e1de1697c07efec6fd5dc0907c1d025b`

## Goal

Fix seven architectural discrepancies of Phase 1A without expanding scope or changing the approved design. The work is performed by Luna xhigh in the same branch and PR. Merge stays manual.

## What to fix

1. Remove from the validator the hard-coded list of eight repositories. The only allowlist is the entries of `workspace.yaml`; adding a repository remains a user governance decision, not a constant in code.
2. Remove the permanent ban on `workspace apply` for `~/Desktop/WORK`. Do not run a real apply during this task, but the product must support it.
3. Separate the manifest path and the workspace root: the manifest is taken from the `ai-workflow` checkout or an explicit `--manifest`; `--root` means only the workspace root.
4. Plan the `AGENTS.md` and `.ai` contract inside each `managed` target repository, not at the workspace root.
5. Allow cloning a missing allowlisted `read-only` repository for reading, but forbid any scaffold/update/write operations inside it.
6. Generate GitHub links suitable for navigation from GitHub. For a managed repository, point to its `.ai/context.md`; for `ChipIn-one/chipin-backend`, only to the repository, without a non-existent context.
7. Make agent-facing routing English, remove the requirement of separate ChatGPT Project Instructions and fix the false state semantics: the immutable handoff and the current PR head are different values.

## Order

- First add failing tests for each discrepancy.
- Then make minimal changes in `scripts/workspace/*.mjs`, templates/generated Markdown and task state.
- Do not do unrelated refactoring and do not change dependencies.
- Update generated outputs only through the standard deterministic flow.
- Run focused tests, `npm test`, `npm run verify` and a full diff review.
- Update the existing PR #4; do not create a new PR.
- Do not run apply against `/Users/mihaildovgun/Desktop/WORK`.
- Do not change other repositories, especially `ChipIn-one/chipin-backend`.
- Do not use subagents, force-push, merge or auto-merge.

## Result check

The tests must prove:

- an arbitrary new safe manifest entry is accepted without changing source code;
- the canonical workspace root is not forbidden by the engine;
- `--root` does not change the manifest location;
- routing/scaffold is addressed to each managed repository;
- a read-only repository can be cloned but cannot be changed;
- the index uses GitHub URLs and does not create a backend context link;
- agent-facing instructions are English and GitHub is a sufficient entry point;
- state distinguishes the initial immutable handoff and the changing PR head.

After publication Luna stops at `READY_FOR_HUMAN_MERGE`; before merge Sol checks the PR again.
