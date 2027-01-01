# Correction 4 plan: project index generation

## Problem

`projects/index.md` is declared to be derived from `workspace.yaml`. The check detects
its desynchronization, but `plan/apply` does not create an update operation. After
adding a new project the automatic process cannot reach a state without
drift.

## Solution

1. Add a strictly limited operation for writing a generated file, only for the
   central `projects/index.md`.
2. Plan it from `renderProjectIndex(manifest)` only after checking that the
   manifest is in the expected `syllik/ai-workflow` checkout inside the canonical
   workspace root.
3. Before writing, check again real-path containment, repository cleanliness,
   the initial fingerprint, the exact path and the exact renderer content.
4. Include the write result in the already existing same-process fingerprint
   mechanism, so that one `apply` finishes without a false `DIRTY_REPOSITORY`.
5. Do not give the operation the ability to overwrite other files and do not change
   `workspace.yaml`, the project list or target repositories outside the usual
   existing behaviour.

## Check

- A new valid manifest record + stale index → `apply` updates the index,
  creates an acceptable target and finishes without drift.
- A repeated `plan` contains no operations; `check` passes.
- Path/content substitution, an index change after plan, a wrong manifest
  checkout, a dirty repository and symlink escape are blocked before writing.
- Read-only backend stays completely unchanged.
- `npm test`, `npm run verify` and `git diff --check` pass.

## Constraints

- Work only in `syllik/ai-workflow`, in the existing branch and PR #4.
- Do not run a real `apply` for `/Users/mihaildovgun/Desktop/WORK`.
- Merge, auto-merge, force-push and direct push to `master` are forbidden.
- Luna does not read this file; the executable contract is in `prompt.md`.
