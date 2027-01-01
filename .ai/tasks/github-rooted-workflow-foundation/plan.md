# GitHub-rooted Workflow Foundation — Implementation Plan

> **For Luna xhigh:** perform the tasks sequentially and without subagents. This file is meant for a quick human review; the executable requirements are in `prompt.md`.

**Goal:** create in `syllik/ai-workflow` a declarative foundation: manifest, token budgets, safe generator/validator, new bootstrap and local `.ai` contract.

**Architecture:** `workspace.yaml` is the only intended workspace mapping. A small Node.js CLI loads and checks the manifest, builds deterministic Markdown/routing blocks, plans safe local operations and applies only clone/scaffold/update inside managed regions. Project facts stay in the target repositories.

**Tech Stack:** Node.js 22.23.2, ESM, `node:test`, the `yaml` package, Markdown, YAML.

**Spec:** `.ai/tasks/github-rooted-agent-architecture/plan.md`

## Global constraints

- Target repository: `syllik/ai-workflow`.
- Base branch: `master`; approved base SHA: `1c2d4831ff84aea7a4d63135dc2c2ff4952e4c46`.
- Authorized branch: `task/github-rooted-agent-architecture`.
- Do not change other repositories in Phase 1A.
- Do not run a real `workspace apply` against `~/Desktop/WORK`.
- Backend stays `read-only`; Tangem and the other excluded repositories are absent from the manifest.
- Do not delete the old `projects/` in this phase: mark it as legacy and stop loading it.
- Do not store personal memory, conversation dumps, secrets or credentials.
- Do not use subagents.
- Do not merge, do not enable auto-merge and do not push to `master`.
- Each implementation step starts with a failing test and ends with a check.
- All executable agent files are written in English; this plan stays in Russian.
- Hard budgets from the spec are mandatory and are measured in UTF-8 bytes.

## File map

Create:

- `workspace.yaml` — schema version, canonical root, budgets and eight allowlisted projects.
- `package.json`, `package-lock.json` — Node 22.23.2 and reproducible scripts.
- `scripts/workspace/manifest.mjs` — parse/normalize/schema validation.
- `scripts/workspace/budgets.mjs` — deterministic UTF-8 byte checks.
- `scripts/workspace/render.mjs` — pure render functions for the project index and managed blocks.
- `scripts/workspace/operations.mjs` — safe plan and apply operations.
- `scripts/workspace/cli.mjs` — `check|plan|apply` command boundary.
- `test/fixtures/workspace/` — isolated repositories and collision fixtures.
- `test/manifest.test.mjs`, `budgets.test.mjs`, `render.test.mjs`, `operations.test.mjs`, `cli.test.mjs`.
- `global/core.md`, `global/architect.md`, `global/executor.md`.
- `projects/README.md` — legacy boundary.
- `.ai/context.md`, `.ai/decisions.md`.
- Pre-existing inputs: `.ai/tasks/github-rooted-workflow-foundation/{prompt,state}.md`.

Change:

- `FLOW.md` — GitHub-only lazy-loading bootstrap of no more than 2 KB.
- `AGENTS.md` — compact managed routing block plus local repository rules.
- `README.md` — current structure and commands.
- `projects/index.md` — generated compact route/status index.
- `.gitignore` — only real local/generated artifacts, without ignoring canonical files.

Shorten `global/context.md` and `global/workflow.md` to migration pointers without a copy of the workflow.

---

### Task 1: Node foundation and canonical manifest

**Files:**

- Create: `package.json`
- Create: `package-lock.json`
- Create: `workspace.yaml`
- Create: `scripts/workspace/manifest.mjs`
- Create: `test/manifest.test.mjs`

**Interfaces:**

- Produces: `loadManifest(path): Promise<WorkspaceManifest>`
- Produces: `validateManifest(value): WorkspaceManifest`
- Produces normalized projects with `id`, `repository`, `localPath`, `group`, `access`, `status`, `contextPath`.

- [ ] **Step 1: add failing schema tests**

Cover a valid manifest and rejection for duplicates, unsafe paths, unknown fields, invalid access/status and `read-only` with `contextPath`.

```js
test("rejects a managed active project without contextPath", () => {
  assert.throws(
    () => validateManifest(fixture({ access: "managed", status: "active", contextPath: null })),
    /contextPath/
  );
});

test("rejects duplicate normalized local paths", () => {
  assert.throws(() => validateManifest(duplicatePathFixture()), /duplicate localPath/);
});
```

- [ ] **Step 2: confirm RED**

Run: `node --test test/manifest.test.mjs`\
Expected: FAIL, because the module/functions are absent.

- [ ] **Step 3: create a minimal package and parser**

Use ESM, Node `22.23.2`, `node:test` and exact locked `yaml`. Reject unknown keys and unsafe/non-POSIX relative paths.

- [ ] **Step 4: fill in the manifest**

Include seven `managed` repositories and backend `read-only`. Only `ai-workflow` gets `status: active` in Phase 1A; the other writable projects — `onboarding`; backend — `active/read-only`. Do not include Tangem or `syllik.github.io`.

- [ ] **Step 5: confirm GREEN**

Run: `npm test -- --test-name-pattern="manifest"`\
Expected: PASS.

- [ ] **Step 6: commit**

```bash
git add package.json package-lock.json workspace.yaml scripts/workspace/manifest.mjs test/manifest.test.mjs
git commit -m "feat: add canonical workspace manifest"
```

### Task 2: Hard budget validation

**Files:**

- Create: `scripts/workspace/budgets.mjs`
- Create: `test/budgets.test.mjs`
- Modify: `workspace.yaml`

**Interfaces:**

- Consumes: normalized `budgets` from manifest.
- Produces: `utf8Bytes(text): number`
- Produces: `checkBudget({kind, path, content}, budgets): BudgetFinding | null`
- Produces stable findings sorted by repository/path.

- [ ] **Step 1: add failing byte-limit tests**

Cover UTF-8, exact/over boundary and unknown artifact kind.

```js
test("blocks content one byte over the configured limit", () => {
  assert.deepEqual(
    checkBudget({ kind: "state", path: "state.md", content: "12345" }, { state: 4 }),
    { code: "BUDGET_EXCEEDED", path: "state.md", actual: 5, maximum: 4 }
  );
});
```

- [ ] **Step 2: confirm RED**

Run: `node --test test/budgets.test.mjs`\
Expected: FAIL.

- [ ] **Step 3: implement deterministic checks**

Use `Buffer.byteLength(content, "utf8")`. Limits are set in bytes: `AI.md=1024`, `FLOW.md=2048`, global role `6144`, managed AGENTS block `1024`, context `8192`, decision `4096`, prompt `8192`, state `2048`, result `4096`, plan `16384`.

- [ ] **Step 4: confirm GREEN**

Run: `node --test test/budgets.test.mjs`\
Expected: PASS.

- [ ] **Step 5: commit**

```bash
git add workspace.yaml scripts/workspace/budgets.mjs test/budgets.test.mjs
git commit -m "feat: enforce AI context budgets"
```

### Task 3: Deterministic rendering

**Files:**

- Create: `scripts/workspace/render.mjs`
- Create: `test/render.test.mjs`
- Modify: `projects/index.md`

**Interfaces:**

- Produces: `renderProjectIndex(manifest): string`
- Produces: `renderProfileNavigation(manifest): string`
- Produces: `renderAgentsBlock(project): string`
- Produces: `replaceManagedBlock(source, marker, rendered): string`
- Managed markers: `<!-- ai-workflow:<name>:start -->` and `<!-- ai-workflow:<name>:end -->`.

- [ ] **Step 1: add failing renderer tests**

Check stable order, labels, canonical links, final LF, idempotency and malformed/duplicate markers.

- [ ] **Step 2: confirm RED**

Run: `node --test test/render.test.mjs`\
Expected: FAIL.

- [ ] **Step 3: implement pure renderers**

The renderer stays pure. `replaceManagedBlock` changes only the single valid marker pair; absence of markers plans an insert, malformed markers block.

- [ ] **Step 4: generate the new project index**

The index links to the target `.ai/context.md`, shows `managed/read-only` and `onboarding/active`. Legacy contexts are not part of the reading route.

- [ ] **Step 5: confirm GREEN and no drift**

Run: `node --test test/render.test.mjs`\
Run: `node scripts/workspace/cli.mjs check --manifest-only` after Task 5.\
Expected: tests PASS; generated index exact.

- [ ] **Step 6: commit**

```bash
git add scripts/workspace/render.mjs test/render.test.mjs projects/index.md
git commit -m "feat: render workspace routes deterministically"
```

### Task 4: Safe plan/apply engine

**Files:**

- Create: `scripts/workspace/operations.mjs`
- Create: `scripts/workspace/cli.mjs`
- Create: `test/operations.test.mjs`
- Create: `test/cli.test.mjs`
- Create: `test/fixtures/workspace/`

**Interfaces:**

- Produces: `planWorkspace({manifest, root, fs, git}): Promise<Operation[]>`
- Produces: `applyOperations({operations, fs, git}): Promise<ApplyResult>`
- Operation kinds limited to `clone`, `create-file`, `replace-managed-block`.
- Exit codes: `0` success/no drift, `1` validation or drift, `2` blocked unsafe state.

- [ ] **Step 1: add failing safety tests**

Cover clone/no-op, wrong remote, collision, dirty/multi-worktree, path escape, read-only, populated context, bad markers and idempotency.

```js
test("never creates operations for a read-only project", async () => {
  const operations = await planWorkspace(readOnlyFixture());
  assert.deepEqual(operations, []);
});

test("blocks a destination with the wrong origin", async () => {
  await assert.rejects(() => planWorkspace(wrongOriginFixture()), /REMOTE_MISMATCH/);
});
```

- [ ] **Step 2: confirm RED**

Run: `node --test test/operations.test.mjs test/cli.test.mjs`\
Expected: FAIL.

- [ ] **Step 3: implement the planner**

Before a mutation, check canonical-root containment, destination, `.git`, origin, clean status and worktrees. Do not plan move/delete/reset/clean/stash.

- [ ] **Step 4: implement apply**

Apply accepts only typed operations, repeats the preconditions before a mutation and safe-stops on drift. Files are created only when absent; updates are limited to managed markers.

- [ ] **Step 5: implement the CLI**

```text
node scripts/workspace/cli.mjs check [--root <path>] [--manifest-only]
node scripts/workspace/cli.mjs plan --root <path>
node scripts/workspace/cli.mjs apply --root <path>
```

Do not accept implicit `~` expansion inside Node: the shell passes a resolved path, or the CLI uses `os.homedir()` only for the canonical configured root.

- [ ] **Step 6: confirm GREEN and idempotency**

Run: `node --test test/operations.test.mjs test/cli.test.mjs`\
Expected: PASS; second apply fixture reports zero operations.

- [ ] **Step 7: commit**

```bash
git add scripts/workspace/operations.mjs scripts/workspace/cli.mjs test/operations.test.mjs test/cli.test.mjs test/fixtures
git commit -m "feat: add safe workspace plan and apply"
```

### Task 5: GitHub-only workflow documents and local contract

**Files:**

- Create: `global/core.md`
- Create: `global/architect.md`
- Create: `global/executor.md`
- Create: `projects/README.md`
- Create: `.ai/context.md`
- Create: `.ai/decisions.md`
- Modify: `FLOW.md`
- Modify: `AGENTS.md`
- Modify: `global/context.md`
- Modify: `global/workflow.md`
- Modify: `README.md`
- Modify: `.gitignore`
- Test: `test/budgets.test.mjs`
- Test: `test/render.test.mjs`

**Interfaces:**

- `FLOW.md` sets the exact Sol reading order.
- `global/core.md` stores the invariant policy.
- `global/architect.md` stores risk classification and handoff rules.
- `global/executor.md` is the source for the compact Luna execution contract.
- Root `AGENTS.md` contains one managed routing block and local repository rules.

- [ ] **Step 1: extend the failing tests to the real canonical files**

Tests read repository files, check hard budgets, absence of forbidden memory wording, absence of duplicate active workflow blocks and the exact generated index.

- [ ] **Step 2: confirm RED**

Run: `npm test`\
Expected: FAIL until the canonical files are rewritten.

- [ ] **Step 3: write compact English agent documents**

Keep without duplication: GitHub source of truth, no memory/subagents, explicit match, read-only, risk classes, immutable handoff, bounded failure, no merge/auto-merge.

- [ ] **Step 4: make the legacy boundary explicit**

Mark the old central contexts as migration-only, outside the reading order; leave short compatibility pointers. Delete nothing.

- [ ] **Step 5: update the local AI contract**

`.ai/context.md` records the repository purpose, Node commands, the `master` PR target and the local completion gate `npm run verify`. `.ai/decisions.md` contains only durable foundation decisions.

- [ ] **Step 6: confirm GREEN and budgets**

Run: `npm test`\
Run: `node scripts/workspace/cli.mjs check --manifest-only`\
Expected: PASS; each canonical artifact fits within its limit.

- [ ] **Step 7: commit**

```bash
git add FLOW.md AGENTS.md README.md .gitignore global projects .ai/context.md .ai/decisions.md test
git commit -m "docs: establish GitHub-only agent routing"
```

### Task 6: Completion gate and bounded review

**Files:**

- Modify: `package.json`
- Modify: `.ai/tasks/github-rooted-workflow-foundation/state.md`
- Create after completion: `.ai/tasks/github-rooted-workflow-foundation/result.md`

- [ ] **Step 1: define the full gate**

`npm run verify` runs, in sequence, tests, manifest-only validation, generated drift check and `git diff --check`.

- [ ] **Step 2: run targeted and full verification**

```bash
npm test
node scripts/workspace/cli.mjs check --manifest-only
npm run verify
```

Expected: all commands exit 0. Do not run a real `apply` on `~/Desktop/WORK`.

- [ ] **Step 3: check the full task-owned diff**

Review batches: schema/budgets; render/markers; filesystem safety; reading order; exclusions. Then a cross-file pass `workspace.yaml → CLI → index → FLOW.md → AGENTS.md`.

- [ ] **Step 4: update state/result**

`state.md` must replace the initial state with the final `READY_FOR_HUMAN_MERGE`. `result.md` lists changes, exact checks and remaining issues without raw logs.

- [ ] **Step 5: final commit and push**

```bash
git add package.json package-lock.json .ai/tasks/github-rooted-workflow-foundation
git commit -m "chore: finalize workflow foundation"
git push -u origin task/github-rooted-agent-architecture
```

If there are no changes after the previous commit, do not create an empty commit.

- [ ] **Step 6: open a PR**

Create or update a PR from `task/github-rooted-agent-architecture` into `master`. Check the required CI. Do not merge and do not enable auto-merge. Final status: `READY_FOR_HUMAN_MERGE`.
