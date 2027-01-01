# AI workflow

This repository holds the canonical AI workflow, lasting project context,
decisions and short reusable prompts for independent agent roles. Full dumps of
conversations and secrets are not stored here.

Start with [`AI.md`](AI.md), then read [`FLOW.md`](FLOW.md). They give a stable bootstrap and do not replace
a check of the current target GitHub repository.

## GitHub-rooted foundation

`workspace.yaml` is the canonical project manifest and `projects/index.md` is
its generated navigation. Resolve target files from the record's
`integrationBranch`. Active managed projects route to repository context;
onboarding projects are limited to onboarding/alignment until that context
exists. Optional `contextDependencies` are explicit read-only context sources,
loaded only when required. Legacy central project contexts remain migration-only.

The audited Git lifecycle is defined in `workspace.yaml.gitLifecycle` and documented in
[`docs/git-workflow.md`](docs/git-workflow.md). Only listed repositories are lifecycle-audited;
all other workspace records remain unverified for branch/merge migration state.

### Retired runner reference

`syllik/codex-local-runner` was retired on 2026-10-10 and removed from executable
workspace routing. Its original repository remains private and archived; the
separate `codex-local-runner-control` repository was already deleted on 2026-09-06.
The local service account, runner data, GitHub runner registrations and dedicated
runner/publisher Apps were removed.

The public [MIT source archive](https://github.com/syllik/codex-local-runner-archive)
at `tools/ai/codex-local-runner-archive` is historical reference for
[Deep Dark Factory](https://github.com/syllik/deep-dark-factory), with
[reuse lessons](https://github.com/syllik/codex-local-runner-archive/blob/master/docs/DDF-LESSONS.md)
and a [dependency audit](https://github.com/syllik/codex-local-runner-archive/blob/master/docs/DEPENDENCY-AUDIT.md).
It is intentionally excluded from `workspace.yaml`: schema v2 has only active
and onboarding states, neither of which represents a retired runtime. The archive
grants no execution, publication or management authority. Resolve the documented
dependency vulnerabilities before reusing its code in a maintained runtime.

The workspace validator is intentionally bounded:

```text
npm test
npm run verify
node scripts/workspace/cli.mjs check [--root <path>] [--manifest-only]
node scripts/workspace/cli.mjs plan --root <path>
node scripts/workspace/cli.mjs apply --root <path>
```

Phase 1A includes isolated fixture apply tests. The product supports canonical
apply after normal safety checks; canonical apply was not executed in Phase 1A.

## What Planner and Architect read

Planner or Architect reads `AI.md`, `FLOW.md`, one record of `workspace.yaml` / `projects/index.md`,
the relevant role file, then `AGENTS.md` and `.ai/context.md` of the target repository
on the `integrationBranch` named in the record.
`.ai/decisions.md` and task files are read only when relevant. Legacy
central project contexts are kept for migration but are not an active path.

## Handing a task to Executor

Planner prepares one self-contained handoff for the Executor role with scope,
approval, allowed paths, current SHAs and checks. Executor reads the
instructions of the target repository, implements the approved task and stops
at `IMPLEMENTATION_COMPLETE` or `BLOCKED`. Provider, model and runtime
are chosen by capability and risk, not by the name of the role; the choice of a model does not
widen authority. Executor does no self-review, commit, push, PR
publication or merge. A separate Trusted Publisher publishes only explicitly
allowed changes.

For a persisted task Executor uses a durable `state.md` to continue
after compaction, an interruption or in a new session, without depending on the
conversation history.

## How code review works

1. After the local checks an authorized Trusted Publisher creates or updates the PR.
2. Opening the PR, Ready and a push must not start the only review automatically.
3. The required CI that the repository defines must finish green on the exact current head SHA.
4. One independent read-only Reviewer is started explicitly for this SHA. The provider is chosen by capability, availability and risk; Executor, Publisher and Reviewer keep separate authority.
5. Reviewer works only in read-only mode: it calls no branch-mutation commands and does not change the branch; findings come back as one consolidated package.
6. A change of the head invalidates earlier CI and review evidence; a new review needs fresh green CI.
7. Corrections are made by Executor only within the v2 upfront approval (at most two batches), or after a separate human approval for legacy. Disputed findings and going over the limit go to a human.
8. Only a human merges.

## Structure

* [`global/context.md`](global/context.md) — permanent rules for all projects.
* [`global/workflow.md`](global/workflow.md) — roles and the lifecycle of tasks.
* [`projects/index.md`](projects/index.md) — generated GitHub repository registry.
* [`projects/README.md`](projects/README.md) — migration-only legacy storage pointer.
* `.ai/tasks/` — persisted task state for this repository.
* `prompts/` — short reusable prompts.
* `templates/` — minimal starting files for contexts, prompts, task state and results.
* [`templates/repository/`](templates/repository/) — files of a new repository: `.gitignore` and `.gitleaks.toml`.
* [`templates/guide.md`](templates/guide.md) — English scaffold for a user-facing docs hub.
* [`AGENTS.md`](AGENTS.md) — rules for agents that work directly here; [`CLAUDE.md`](CLAUDE.md) imports it for Claude Code.

### Reusable prompts

* [`implementation.md`](prompts/implementation.md) — basic execution rules for the Executor role.
* [`code-review.md`](prompts/code-review.md) — provider-independent prompt for an independent Reviewer.
* [`documentation-review.md`](prompts/documentation-review.md) — compare documentation to actual behavior and `global/documentation.md` within scope.
* [`youtube-zen-source-calibration.md`](prompts/youtube-zen-source-calibration.md) — semantic calibration of title and description before a mass localization of YouTube.

## How to work

### Create a project

1. For a new tool or repository, do current research of existing analogues, libraries, services and forkable projects before the design. Check functional fit, maintenance and license compatibility. If a suitable project can be forked and extended legally and technically correctly, prefer the fork plus the smallest delta over a greenfield implementation.
2. Before the repository is created, ask the human to choose a licensing model and briefly explain the suitable options: permissive (for example MIT/Apache-2.0), copyleft, proprietary/rights-reserved or a deliberate no-license. A private repository does not remove this step.
3. For a greenfield repository, create the chosen `LICENSE` or rights notice in the start commit, right after the commit from the template and before any project content. For a fork/derivative, keep the upstream license, copyright, attribution and other required notices; do not relicense incompatible upstream code.
4. Before the first commit, copy the content of [`templates/repository/`](templates/repository/) (`.gitignore`, `.gitleaks.toml`) into the new repository, and before the first product code go through [`docs/new-repository.md`](docs/new-repository.md) in order: organization, protection against leaked keys before a push, CI, rules, test pull request.
5. For a public project, add or check the record in `workspace.yaml` (the name of a private project is not written there, see `FLOW.md`). If the repository is in the lifecycle-audit scope, add or update its `gitLifecycle` record with the deployment profile and the actual branch state; do not mark a legacy branch as canonical and do not rename a branch as part of an onboarding-policy change.
6. Create `.ai/context.md` in the target repository from [`templates/project.md`](templates/project.md) and record the license/reuse decision.
7. Make sure that the target repository has `AGENTS.md` with the managed block `agents-routing` and `CLAUDE.md` with the managed block `claude-routing` (`@AGENTS.md`), so that Claude Code agents get the same `AGENTS.md` routing as all other agents. `CLAUDE.md` must be a regular file, not a symlink to `AGENTS.md`: a symlink is rejected as `UNSAFE_PATH`. `node scripts/workspace/cli.mjs apply` creates both files for managed projects, and `check` counts their absence as drift.
8. Fill in only lasting facts and, if needed, create `.ai/decisions.md`.

### Create a task

An ordinary small or medium task gets no task directory. Planner
returns one execution prompt by [`templates/prompt.md`](templates/prompt.md),
and Executor carries it out in the target repository.

For a large, architectural, long, cross-session, audit-significant or
context-heavy task, create the minimal structure:

```text
.ai/tasks/<task>/
├── plan.md
├── prompt.md
├── state.md
└── result.md
```

What the files are for:

```text
plan.md   = approved intent, scope and architecture
prompt.md = self-contained execution instructions for Executor
state.md  = short mutable checkpoint for resume
result.md = final outcome of the task
```

`plan.md` is not used as an execution scratchpad.

`state.md` must stay short. It holds only the state that is needed
to continue the work safely: current phase, completed work, changed or
reviewed files, validation status, confirmed findings, necessary task-local
decisions, next action and blockers.

Do not keep reasoning dumps, raw command output, a full diff,
full test output or a conversation transcript in `state.md`. Replace outdated data
with current data instead of collecting a journal history.

`context.md` is optional and is added only when there is a real reason not
to duplicate information in `plan.md`.

### Promotion of a lightweight task

A lightweight task may become persisted if the actual implementation/review
scope turned out much larger than expected and the loss of the conversation context
would make a safe continuation difficult.

Promotion happens only by an unambiguous persisted task path from the
task-specific prompt. Do not create a storage location by guessing.

### Continue a persisted task

After context compaction, an interruption or in a new Executor session:

1. read `prompt.md`;
2. the user checks the human-only `plan.md`; Executor does not read it;
3. read the current `state.md`;
4. check the current `git status` of the target repository and the task-owned diff;
5. continue from `state.md` → `Next`.

Do not repeat finished broad research or already-reviewed areas without
a concrete reason in the current diff or in confirmed findings.

Conversation history is not the source of truth for persisted execution state.

### Save the result

For a persisted task Executor writes to `result.md` what was done, the changed files,
the checks and the remaining problems.

Lasting changes of architecture, workflow or conventions are moved to the
project context or `decisions.md`; `tasks/` stays the history of concrete work,
not a permanent source of truth of the project.

## GitHub-only bootstrap

For software-development tasks the task prompt and the GitHub organization
`https://github.com/syllik` are enough; no external project configuration is needed:

```text
Use this canonical workflow/context storage for software-development tasks:
https://github.com/syllik/ai-workflow

Before planning, read FLOW.md from the current default branch and follow its
reading order. Determine the target project through projects/index.md, load
only relevant project context, and verify the current target GitHub repository
when needed.

Roles are provider-independent: Planner scopes and researches; Architect is
risk-triggered; Executor implements and validates; Reviewer independently
reviews the exact approved PR head; Auditor evaluates evidence. Trusted
Publisher is a separate capability. Select provider/model/runtime by task
capabilities and risk, never by a fixed model-to-role mapping. Preserve
explicit approval, exact provenance, required green CI before review,
bounded corrections, and human-only merge.

Planner supplies a self-contained Executor handoff; persisted task state
supports continuation without depending on conversation history.

Use subagents only under the delegation rules in `global/core.md`; minimize
repeated research and context/token usage.
The task prompt plus this GitHub repository are sufficient bootstrap.
```

The task prompt and `https://github.com/syllik/ai-workflow` are sufficient to
bootstrap the workflow; do not depend on automatic loading of repository files.

Do not store API keys, passwords, access tokens, refresh tokens, private keys,
the content of `.env` or other credentials. See also [`.gitignore`](.gitignore).
