# Architecture of the GitHub-rooted AI workflow

**Status:** approved by the user\
**Date:** 2026-09-03\
**Target repository:** `syllik/ai-workflow`\
**Task:** `github-rooted-agent-architecture`

## Goal

Make `https://github.com/syllik` a permanent and sufficient entry point for GPT-5.6 Sol. Sol performs architecture, planning, research and validation using the current task and canonical GitHub files, then hands an immutable execution contract to the local Luna xhigh through the GitHub Issue queue.

Built-in GPT memory is not a source of truth and must not be required for work. Only workflow, technical decisions and project contexts are saved in GitHub. Personal memory, conversations and sensitive information are excluded.

## Main decisions

- One Git repository is one project unit.
- `syllik/syllik` — public entry point and human navigation.
- `syllik/ai-workflow` — global workflow, manifest, templates, generator and validator.
- Each writable target repository owns its project context, decisions and task history.
- A new repository is added only after explicit confirmation from the user.
- All approved writable repositories get a single AI contract.
- `ChipIn-one/chipin-backend` has a strict `read-only` mode.
- Subagents are forbidden.
- Monorepo and Git submodules are not used.
- Human performs the merge; Luna never merges and does not enable auto-merge.
- Trello may be only an optional mirror, not a source of truth.

## Entry and routing

Permanent bootstrap:

```text
https://github.com/syllik + user task
→ syllik/syllik/AI.md
→ syllik/ai-workflow/FLOW.md
→ workspace.yaml
→ target repository AGENTS.md
→ target .ai/context.md
```

`syllik/syllik/README.md` contains a prominent `🤖 AI entry point` link. The short `AI.md` directs Sol to `ai-workflow/FLOW.md` and forbids assuming that conversation history or built-in memory exists.

Sol loads only the information necessary for the selected target. It does not read all projects, decisions, tasks or repositories.

## File ownership

`syllik/ai-workflow` stores:

```text
FLOW.md
workspace.yaml
global/
templates/
scripts/
```

Project facts and new task histories are not stored in the central repository.

Each `managed` repository stores:

```text
AGENTS.md
.ai/
├── context.md
├── decisions.md
└── tasks/<task-id>/
    ├── plan.md
    ├── prompt.md
    ├── state.md
    └── result.md
```

Purpose:

- `plan.md` — approved plan in Russian, only for the user.
- `prompt.md` — self-contained English execution contract for Luna.
- `state.md` — short English mutable checkpoint for resume.
- `result.md` — English terminal outcome up to `READY_FOR_HUMAN_MERGE`.

Luna does not read `plan.md`. On resume it reads `prompt.md`, `state.md` and checks the actual state of Git.

An existing `AGENTS.md` is not overwritten. The generator manages only a compact routing block and keeps repository-local rules.

## Canonical manifest

`workspace.yaml` — the only source of the intended workspace mapping. One record contains:

- a stable `id`;
- canonical `repository` in the format `owner/name`;
- `localPath` relative to `~/Desktop/WORK`;
- purpose-first `group`;
- `access: managed | read-only`;
- `status: onboarding | active`;
- `contextPath: .ai/context.md` only for `managed`.

Default branch, integration branch, completion gates and project-specific conventions are stored in the target `.ai/context.md`, not duplicated in the manifest.

A new approved managed repository starts with `status: onboarding`: the generator may prepare the contract, but the runner does not accept tasks for it. After the onboarding PR is merged and a check succeeds, the status changes to `active`. Queue is allowed only for `access: managed` together with `status: active`.

Repositories outside the explicit allowlist are not discovered and not added automatically. Tangem repositories and any other excluded repositories are not moved, changed or documented by the new workflow.

## Read-only backend

For `ChipIn-one/chipin-backend`:

- Sol may perform only necessary reading;
- the generator does not create `.ai/` and does not change `AGENTS.md`;
- the runner rejects backend as a write target before a paid run;
- Luna does not create a branch, files, commit, push, PR or Issue in backend;
- the backend repository remains the only source of its actual state;
- no separate copy of backend technical memory is created.

## Workspace reproducibility

The generator in `syllik/ai-workflow` provides:

- `workspace check` — schema, duplicates, routes, budgets and generated drift;
- `workspace plan` — read-only list of intended operations;
- `workspace apply` — clone of missing allowlisted repositories and scaffold of a missing managed AI contract.

`workspace apply`:

- works only from the explicit manifest;
- does not perform delete, move, reset, clean, stash or overwrite;
- stops on a path, remote, branch or worktree collision;
- does not change `read-only` repositories;
- does not replace filled context/decisions;
- is idempotent: a repeated run on a consistent workspace creates no diff.

Profile navigation and the compact project index are generated from the manifest and are not edited by hand.

## Lazy-loading contract

Sol reads:

1. profile `AI.md`;
2. `ai-workflow/FLOW.md`;
3. matching manifest entry;
4. global architect rules;
5. target `AGENTS.md` and `.ai/context.md`;
6. only relevant decisions and repository files.

Luna reads:

1. target `AGENTS.md`;
2. task `prompt.md`;
3. `state.md` only on resume;
4. the indicated code areas and the full task-owned diff.

Luna does not read the whole manifest, global storage, human `plan.md` or task history.

## Hard context budgets

The validator measures UTF-8 bytes and blocks the queue handoff on exceeding:

| Artifact | Maximum |
| --- | ---: |
| profile `AI.md` | 1 KB |
| `FLOW.md` | 2 KB |
| one global role file | 6 KB |
| managed routing block in `AGENTS.md` | 1 KB |
| `.ai/context.md` | 8 KB |
| one decision record | 4 KB |
| `prompt.md` | 8 KB |
| `state.md` | 2 KB |
| `result.md` | 4 KB |
| human-only `plan.md` | 16 KB |

An excess is removed by deleting duplication or splitting into addressable files. Splitting does not allow an agent to read all fragments automatically.

If the available context window can be estimated, Sol warns the user at about 70%, saves the already approved state to GitHub and does not rely on further conversation history.

## Risk classification and approval

Sol assigns one mode:

- `routine` — bounded change within the existing architecture; the handoff is published without separate approval;
- `approval-required` — the user first approves the Russian plan.

`approval-required` is mandatory for changes to architecture, public API, auth/security, data or migrations, dependencies, CI/deployment, several repositories, destructive operations or undefined scope.

After the necessary approval Sol automatically:

1. creates the authorized task branch;
2. writes `plan.md`, `prompt.md` and the initial `state.md`;
3. records the immutable handoff commit;
4. creates the central queue Issue.

## Queue contract

The central Issue in `syllik/codex-local-runner` contains only:

```yaml
task: <task-id>
repository: <owner/name>
branch: <task-branch>
handoffCommit: <immutable-sha>
prompt: .ai/tasks/<task-id>/prompt.md
```

Before a paid run the runner checks:

- the target has manifest `access: managed` and `status: active`;
- SHA, branch and prompt exist and are consistent;
- the base is not stale;
- hard budgets are met;
- the task is not yet claimed;
- the target is not `read-only`.

Claim is performed atomically: `agent:ready → agent:running`. Exactly one Luna xhigh execution is allowed per queuing; there is no automatic retry.

## Luna lifecycle

Luna:

1. consumes the approved prompt without broad replanning;
2. preserves unrelated work;
3. updates `state.md` only at meaningful boundaries;
4. implements the bounded scope;
5. runs targeted checks and the full local completion gate;
6. reviews the full task-owned diff;
7. performs stage/commit/push only in the authorized task branch;
8. opens or updates a PR into the explicitly set integration branch;
9. checks the required remote CI;
10. stops at `READY_FOR_HUMAN_MERGE`.

Luna never pushes directly to protected integration/release branches, does not merge and does not enable auto-merge.

On stale base, contract mismatch, ambiguity, inability to prove a GitHub transition or a failure after one obvious bounded task-local fix, the runner performs a safe stop. Resuming requires an explicit decision by Sol or the user.

Task MD state ends at `READY_FOR_HUMAN_MERGE`. After the human merge the GitHub PR/Issue is the only source of the actual status. The queue Issue is closed without rewriting task files.

## Phased rollout

### Phase 1A — Workflow foundation

In `syllik/ai-workflow`:

- add the manifest, global role files, generator and validator;
- add the new `.ai/` contract;
- temporarily keep the old `projects/` as explicitly not loaded legacy storage;
- prepare deterministic profile/workspace outputs from manifest.

Phase 1A is performed by one manual Luna xhigh session and a separate PR.

### Phase 1B — Profile entry

In `syllik/syllik`:

- add the profile `AI.md`;
- apply the generated profile/workspace navigation;
- check that `https://github.com/syllik` leads deterministically to the new workflow.

Phase 1B is performed by a second manual Luna xhigh session and a separate PR after the human merge of Phase 1A. The current runner is not used because it is still tied to `chipin-frontend`.

### Phase 2 — Generalize runner

- remove the fixed target;
- implement the immutable Issue contract;
- allow only manifest `managed` targets;
- check budgets, base SHA, branch and prompt;
- carry the lifecycle through to push, PR, required CI and `READY_FOR_HUMAN_MERGE`;
- keep the single-run, safe-stop, no-merge and no-auto-merge invariants.

### Phase 3 — Repository onboarding

Create a separate onboarding PR for each writable repository:

- `syllik/syllik`;
- `syllik/ai-workflow`;
- `syllik/codex-local-runner`;
- `syllik/chatgpt-archive-cleanup`;
- `syllik/youtube-metadata-translator`;
- `syllik/gpg-signed-commits`;
- `ChipIn-one/chipin-frontend`.

For each, `AGENTS.md`, `.ai/context.md` and `.ai/decisions.md` are added or extended. After a confirmed migration the active legacy project routing is removed from `ai-workflow`.

`ChipIn-one/chipin-backend` is only checked as `read-only`; no write operations are performed.

Each repository task uses a separate branch and PR. Phase 1B starts only after the actual check and human merge of Phase 1A; the following phases are also performed sequentially.

## Verification

Mandatory:

- manifest schema and duplicate tests;
- generator idempotency;
- checks for the absence of delete/move/overwrite;
- negative tests for `read-only` backend;
- generated Markdown drift check;
- hard budget tests;
- immutable Issue contract tests;
- atomic claim tests;
- stale-base rejection before the Luna invocation;
- fixture tests without changing real repositories;
- a full dry-run from profile bootstrap to the point of calling Luna;
- bounded full diff review for each phase.

## Non-goals

- storing personal GPT memory or conversation dumps;
- automatic addition of GitHub repositories;
- changing backend;
- changing excluded repositories;
- monorepo or submodules;
- automatic merge or auto-merge;
- uncontrolled retries;
- a mandatory dependency on Trello;
- copying the full global workflow into each repository.

## Architecture readiness criteria

The architecture is complete when a new Sol session can receive only `https://github.com/syllik` and a task, deterministically find the target context without built-in memory, create a bounded immutable handoff, and the generalized runner can safely hand it to Luna. Adding an approved project is done with one manifest entry and a safe generator flow; a repeated `workspace apply` creates no changes.
