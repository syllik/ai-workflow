# Luna execution prompt: workspace structure and GitHub navigation

You are Luna xhigh, the only executor, coder and reviewer of this task.

Work locally on the user's MacBook. Do not use subagents, ChatGPT Work, browser automation or web research. Use only the local filesystem, Git and the authorized GitHub CLI `gh`.

## Task

Organize the user's independent Git repositories into a purpose-first structure inside `~/Desktop/Work`, rename two repositories, create a single Markdown navigation in the profile `syllik/syllik` and synchronize the canonical AI workflow documentation.

Do not combine the code of different projects. Do not create a monorepo or Git submodules.

## Canonical workflow

Before any changes, find the current local checkout of `syllik/my-prompt-storage` and read the strictly necessary context in the following order:

1. `FLOW.md`
2. `global/context.md`
3. `global/workflow.md`
4. `projects/index.md`
5. `AGENTS.md`
6. `prompts/implementation.md`
7. relevant project contexts:

   * `projects/youtube-video-meta-translator/context.md`
   * `projects/gpg-signed-commits/context.md`
   * `projects/chipin/context.md`
   * `projects/chipin/decisions.md`
8. target-repository `AGENTS.md` and local rules only in repositories where tracked files will be changed.

Do not read unrelated project history and do not repeat Sol's architectural research.

## Approved architecture

Canonical local root:

```text
~/Desktop/Work/
```

Approved purpose-first structure:

```text
~/Desktop/Work/
├── profile/
│   └── syllik/
├── products/
│   └── chipin/
│       ├── chipin-frontend/
│       └── chipin-backend/
├── tools/
│   ├── ai/
│   │   ├── chatgpt-archive-cleanup/
│   │   └── codex-local-runner/
│   └── content/
│       └── youtube-metadata-translator/
├── workflows/
│   └── ai/
│       └── ai-workflow/
└── guides/
    └── git/
        └── gpg-signed-commits/
```

Each leaf directory remains an independent Git repository with its own `.git`, history, branches, remotes, visibility and workflow.

## Repository mapping

| Target local path                           | Canonical GitHub repository          | Visibility |
| ------------------------------------------- | ------------------------------------ | ---------- |
| `profile/syllik`                            | `syllik/syllik`                      | Public     |
| `products/chipin/chipin-frontend`           | `ChipIn-one/chipin-frontend`         | Public     |
| `products/chipin/chipin-backend`            | `ChipIn-one/chipin-backend`          | Private    |
| `tools/ai/chatgpt-archive-cleanup`          | `syllik/chatgpt-archive-cleanup`     | Public     |
| `tools/ai/codex-local-runner`               | `syllik/codex-local-runner`          | Private    |
| `tools/content/youtube-metadata-translator` | `syllik/youtube-metadata-translator` | Public     |
| `workflows/ai/ai-workflow`                  | `syllik/ai-workflow`                 | Public     |
| `guides/git/gpg-signed-commits`             | `syllik/gpg-signed-commits`          | Public     |

## Repository renames

Exactly two GitHub renames are allowed:

```text
syllik/Youtube-video-meta-translator
→ syllik/youtube-metadata-translator

syllik/my-prompt-storage
→ syllik/ai-workflow
```

Before the rename, check via `gh repo view` that the new names are not yet taken. After the rename, check the canonical URL, visibility and default branch.

Update the `origin` of the corresponding local checkouts. Keep the current transport:

* an SSH remote must stay SSH;
* an HTTPS remote must stay HTTPS.

Do not treat old GitHub redirects as canonical URLs.

Do not change visibility, default branches, licenses, topics, repository descriptions or other GitHub settings.

## Repositories excluded from the task

Completely excluded:

```text
syllik/tangem-app-android
syllik/tangem-app-android-new
syllik/syllik.github.io
```

Do not move their local checkouts, do not edit, rename, archive or mention them in the new profile navigation or workspace documentation.

## Expected remote baselines

Planning snapshot:

```text
syllik/syllik
branch: master
SHA: 63d7ccd86b8c589e3168c9e6b118c1f4bb6f38d0

syllik/my-prompt-storage
branch: master
SHA: 20a035b893c23db3466e2457f391e631ccfa7d30

syllik/Youtube-video-meta-translator
branch: main
SHA: ac5517e556c8304a3b82516719e6669dcb209c52
```

First run `git fetch --prune`. The actual current remote SHA after the fetch is the source of truth.

If the SHA has changed, check only the new commit range for a conflict with the task. If the changes affect workflow rules, structure or documents being edited, stop and tell the user. If the advancement does not conflict, record the actual base SHA in the persisted task state and continue.

## Persistence mode

Mode: `persisted`.

Canonical task directory after the rename:

```text
~/Desktop/Work/workflows/ai/ai-workflow/projects/syllik/tasks/workspace-navigation/
```

Before the first GitHub rename or local move, create the task branch `task/workspace-navigation` in the current `my-prompt-storage` checkout from the current `origin/master`.

Create:

```text
projects/syllik/tasks/workspace-navigation/
├── plan.md
├── prompt.md
├── state.md
└── result.md
```

Also create the durable project context:

```text
projects/syllik/context.md
```

Contents:

* `plan.md` — the approved purpose-first architecture, repository mapping, renames, documentation structure, exclusions and publication policy from this prompt;
* `prompt.md` — a full saved copy of this execution prompt;
* `state.md` — only the short sections `Phase`, `Completed`, `Changed or reviewed files`, `Validation`, `Confirmed findings`, `Next`, `Blockers`;
* `result.md` — the final outcome following the structure of the existing `templates/result.md`;
* `projects/syllik/context.md` — the purpose of `syllik/syllik` as the profile repository and canonical entry point for workspace navigation.

Do not save reasoning dumps, raw logs, the full diff or secrets.

After creating the initial persisted state, make a separate checkpoint commit and push the task branch, so that the state survives an interruption. Do not open a PR before the substantive changes are finished.

Update `state.md` only after meaningful boundaries:

1. the read-only audit is finished;
2. the GitHub renames are done;
3. the local move is finished;
4. the canonical documentation is updated;
5. review and validation are finished;
6. before the final commits/PR.

## Phase 1: read-only audit

First move to a stable directory:

```bash
cd ~/Desktop/Work
```

Do not keep the current shell working directory inside a directory that will be moved.

Find Git repositories only inside `~/Desktop/Work`. For each found checkout, establish:

* absolute path;
* `origin`;
* current branch;
* upstream;
* `git status --porcelain=v1`;
* `git worktree list --porcelain`;
* presence of uncommitted or untracked files;
* match to one of the approved repositories.

Match repositories by normalized `origin`, not by local folder name.

Before changes, check:

```bash
gh auth status
gh repo view syllik/codex-local-runner
gh repo view ChipIn-one/chipin-backend
```

Stop before any mutations if at least one of the following is found:

* tracked or untracked user work;
* a merge, rebase, cherry-pick or bisect in progress;
* more than one linked worktree;
* duplicate checkouts of one repository;
* an unknown Git remote;
* a conflicting non-empty target directory;
* the target repository is unavailable;
* the target rename name is already taken by another repository;
* continuing requires delete, overwrite, reset, clean or stash.

Do not delete anything and do not fix on assumptions. Return to the user an exact table blocker → repository → path → required decision.

If an approved repository is absent locally, this is not a blocker: after the audit it can be cloned straight into the canonical target path.

## Phase 2: initialize persisted task

In the clean `my-prompt-storage`:

1. create `task/workspace-navigation` from the current `origin/master`;
2. create the persisted task files and `projects/syllik/context.md`;
3. update `projects/index.md`, adding a mapping for `syllik/syllik`;
4. make a checkpoint commit:

```text
docs: initialize workspace navigation task
```

5. push only `task/workspace-navigation`.

Do not push directly to `master`.

## Phase 3: GitHub renames

Perform only the two approved renames via `gh`.

After each rename:

1. check the new `nameWithOwner`;
2. check visibility and default branch;
3. update the local `origin`;
4. run `git fetch --prune`;
5. check that the task branch and history are preserved;
6. update `state.md`.

If a rename is partially done, do not try to roll it back on assumptions. Record the actual state and stop for the user's decision.

## Phase 4: local workspace migration

Create only the necessary parent directories inside `~/Desktop/Work`.

Move existing clean checkouts with an ordinary filesystem move together with their `.git`. Do not copy contents and do not create nested repositories manually.

If an approved repository is absent, clone it via `gh repo clone` directly into the canonical target path.

After each move/clone, check:

```text
git rev-parse --show-toplevel
git remote get-url origin
git branch --show-current
git status --short
```

Check that the remote matches the mapping and the checkout remains an independent repository.

Do not change branches or tracked files in the following repositories — they only need correct local placement:

```text
ChipIn-one/chipin-frontend
ChipIn-one/chipin-backend
syllik/chatgpt-archive-cleanup
syllik/codex-local-runner
syllik/gpg-signed-commits
```

## Phase 5: profile documentation

Repository:

```text
~/Desktop/Work/profile/syllik
```

Base branch: current `origin/master`.

Authorized task branch:

```text
task/workspace-navigation
```

PR target:

```text
master
```

Create or update:

```text
README.md
docs/README.md
docs/workspace.md
docs/repositories.md
docs/conventions.md
```

### README.md

Keep the existing identity/profile introduction, support and contact information if they do not conflict with the new structure. Do not do an unrelated rewrite.

Make `README.md` the main entry point. Add a short documentation link and nested clickable Markdown navigation in the following logical order:

1. Profile
2. Products

   * ChipIn
3. Tools

   * AI
   * Content
4. Workflows

   * AI
5. Guides

   * Git

Include all eight approved repositories. Show private repositories with the `🔒 Private` mark. This is explicitly approved by the user.

Do not use a code block as the only navigation: repository links must be clickable.

Do not create separate entries for Tangem or `syllik.github.io`.

### docs/README.md

A short documentation hub with links to:

* `workspace.md`
* `repositories.md`
* `conventions.md`
* return to the profile `README.md`

### docs/workspace.md

Record:

* canonical root `~/Desktop/Work`;
* the exact approved tree;
* the purpose-first rule;
* independence of Git histories;
* absence of monorepo and submodules;
* the leaf folder matching the repository name;
* excluded repositories;
* the safe way to add a new project.

### docs/repositories.md

Create a registry of all eight approved repositories with columns:

* Purpose;
* GitHub repository;
* Local path;
* Visibility;
* Default branch;
* GitHub state.

Use the actual values after the rename. Do not invent product lifecycle status. `GitHub state` means only archived/not archived.

### docs/conventions.md

Record:

* lowercase kebab-case for new repository and leaf directory names;
* purpose-first top-level categories;
* leaf directory matches the repository name;
* private repositories are marked `🔒 Private`;
* a new project requires updating the profile navigation, `workspace.md` and the repository registry;
* documentation filenames and technical identifiers — English;
* no secrets or credentials;
* archive/reference repositories are included only by an explicit user decision.

### Documentation language

The user's direct decision for this task overrides the global language default:

* all new profile/workspace documentation is written in English;
* the final report to the user — in Russian;
* emoji are used moderately and only as meaningful markers.

## Phase 6: update `ai-workflow`

After the rename of the canonical repository:

```text
syllik/ai-workflow
```

Continue on the already created branch:

```text
task/workspace-navigation
```

PR target:

```text
master
```

Update the canonical references:

1. Root `README.md` and its repository title/description wording must match the name `ai-workflow`.
2. Web bootstrap URL:

   * old `https://github.com/syllik/my-prompt-storage`
   * replace with `https://github.com/syllik/ai-workflow`.
3. In `projects/index.md`:

   * replace the old YouTube repository URL with the new one;
   * update the project-context path;
   * add `syllik/syllik` → `projects/syllik/context.md`.
4. Move the context directory:

```text
projects/youtube-video-meta-translator/
→ projects/youtube-metadata-translator/
```

5. Update the heading and repository URL inside the corresponding `context.md`.
6. Find the other canonical tracked references to the two old repository names/URLs and update only real links or identifiers.
7. Do not rewrite historical migration wording inside the current persisted `plan.md` and `prompt.md`, where the old name is necessary to explain the rename.

Do not change the global workflow architecture and do not perform unrelated cleanup.

## Phase 7: `youtube-metadata-translator`

After the GitHub rename, check tracked files for canonical self-references to the old repository URL/name.

If there are no stale references, do not create a branch and do not commit.

If they exist:

* read the repository `AGENTS.md`;
* create `task/workspace-navigation` from the current `origin/main`;
* update only repository name/path/URL references;
* do not change application behavior, translations or generated content;
* PR target: `main`.

If only Markdown/path wording is affected, run:

```bash
git diff --check
git diff --cached --check
```

If Python or configuration is affected, additionally run the full credential-free gate from `docs/development.md`:

```bash
python -m unittest discover -s tests -v
python -m compileall -q streamlit_app.py pages models.py language_catalog.py language_labels.py llm_localization_package.py codex_localization_runner.py codex_localization_generator.py generation_controller.py generate_codex_localizations.py services state ui youtube_account.py localizations.py localization_service.py tests
python -m pip check
```

Do not run live YouTube, Codex generation or other credential/quota-consuming smoke tests.

## Review strategy

Split the review into coherent areas:

1. GitHub rename state and local remotes;
2. local filesystem mapping;
3. profile README and documentation;
4. `ai-workflow` canonical references and persisted task files;
5. YouTube repository references, only if a diff appeared there.

After reviewing each area, update the short `state.md`.

Then do a cross-file integration pass:

* each profile URL corresponds to the actual repository;
* each local path corresponds to the approved tree;
* renamed repositories are used under the new canonical names;
* private labels are correct;
* docs indexes contain no broken relative links;
* excluded repositories are not added anywhere;
* old canonical names do not remain outside the migration task history.

View the full task-owned diff of each changed repository.

## Local completion gates

### Local workspace

Check all eight canonical target directories:

* the directory exists;
* is a Git worktree;
* has the expected `origin`;
* is not nested inside another repository;
* `git status --short` is clean after the commit;
* there are no duplicate checkouts inside `~/Desktop/Work`.

### `syllik/syllik`

```bash
git diff --check
git diff --cached --check
```

Also check the existence of all four files in `docs/` and all relative links.

### `syllik/ai-workflow`

```bash
git diff --check
git diff --cached --check
```

Run a stale-reference search over the tracked workspace, excluding the current persisted migration history. The old canonical names must not remain in active documentation:

```text
Youtube-video-meta-translator
my-prompt-storage
```

Historical references inside the current `projects/syllik/tasks/workspace-navigation/plan.md` and `prompt.md` are acceptable only as a description of the migration source.

### GitHub links

Via `gh repo view`, check all eight canonical repositories after the rename. For private repositories the check is performed in an authorized session.

## Git publication policy

Allowed: stage, commit, push task branches and open/update PR.

Not allowed:

* direct push to `master`, `main`, `develop` or `dev`;
* merge;
* auto-merge;
* force push;
* delete branch;
* changing visibility or default branch.

Use commits:

```text
ai-workflow:
docs: align workflow repository structure

syllik:
docs: add workspace navigation

youtube-metadata-translator, only if changed:
docs: update repository references
```

If the initial persisted checkpoint already created a separate commit, keep it and add the final substantive commit.

Open or update the PR:

```text
syllik/ai-workflow
task/workspace-navigation → master

syllik/syllik
task/workspace-navigation → master

syllik/youtube-metadata-translator
task/workspace-navigation → main
only if the repository has a tracked diff
```

PR descriptions must briefly list the scope, local validation and explicitly say that merge stays manual.

If GitHub shows required deterministic checks, wait for green. If there are no required checks, PR + the performed local gates are enough for `READY FOR HUMAN MERGE`.

Never merge and do not enable auto-merge.

## Bounded failure diagnosis

On a validation or CI failure:

1. read stdout/stderr;
2. check `git status`, the task-owned diff and the directly related file;
3. make no more than one obvious task-local correction;
4. repeat the specific check;
5. if the problem remains or requires broad research, stop.

In the report state the failing check, key error, suspected cause, the checks performed, attempted correction and the reason for escalation.

## Safety constraints

Forbidden:

* `rm`, destructive overwrite or deleting repositories;
* `git reset`, `git clean`, `git stash`, discard user changes;
* combining Git histories;
* creating a monorepo;
* creating submodules;
* changing project code outside targeted canonical reference updates;
* working outside `~/Desktop/Work`, except read-only GitHub CLI authentication;
* saving credentials, tokens, private keys or `.env`;
* using subagents;
* using ChatGPT Work;
* repeated broad research;
* unrelated refactoring.

## Stop conditions

Stop and ask for the user's decision on:

* unknown or dirty user work;
* linked worktrees;
* duplicate repository checkout;
* conflicting target directory;
* repository rename collision;
* missing access to a private repository;
* material remote-base drift;
* conflicting target instructions;
* a need to delete/overwrite;
* a partially completed rename that cannot be safely continued based on the actual state.

## Definition of done

The task is complete only when:

1. the two GitHub repositories have the new canonical names;
2. the eight independent repositories are at the approved local paths;
3. `.git` history and remotes are preserved;
4. Tangem and `syllik.github.io` are not touched;
5. `syllik/syllik` contains the approved profile navigation and four documentation files;
6. private repositories are shown with `🔒 Private`;
7. `ai-workflow` contains the updated canonical references, project context and persisted task state;
8. stale canonical references are eliminated outside the migration history;
9. the full task-owned diff is reviewed;
10. the local completion gates are passed;
11. task-owned changes are committed and pushed only to authorized task branches;
12. PRs are opened into the declared targets;
13. required CI is green, if it exists;
14. `result.md` contains the final outcome;
15. the user receives a short report in Russian:

    * what was renamed;
    * which directories were moved or cloned;
    * which files were changed;
    * validation results;
    * commit hashes;
    * PR URLs;
    * blockers or remaining issues;
    * an explicit `READY FOR HUMAN MERGE` mark, if all gates are passed.
