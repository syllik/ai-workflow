# Repository standard

How syllik repositories look and are set up. The settings are in [`standard.yaml`](../standard.yaml); this page has
the rules for texts and pictures. The order of work for a new project is in [new-repository.md](new-repository.md).
ChipIn repositories follow [their own rules](https://github.com/ChipIn-one/.github/blob/master/docs/workflow/onboarding.md).

## Name and description

- Name: words that people search for, in lower case with hyphens.
- Description: one English phrase of up to 120 characters: what it does and for whom. No slogans.
- Website: only a page that exists.

## Topics

6 to 12 topics: purpose, technology, platform, audience. Each one is true for the project and already has other projects
on its GitHub page. Topics are in `standard.yaml`, not set by hand.

## README

English. A translation is a file of its own, such as `README.ru.md`, with a line of language links at the top of each.
Parts, in this order; leave out a part that makes no sense for the project.

1. Name and one phrase: what it is and which problem it solves.
2. Two to four badges: CI, licence, release.
3. A picture or a short video, if there is something to show.
4. What it can do: 3 to 6 points.
5. Quick start: commands that were copied and run on a clean machine.
6. One example.
7. Status: works, in development or frozen.
8. Links: documentation, plan, how to help, security, licence, author.

Long text goes to `docs/`. Every picture has a text description. No invented numbers or reviews, and no requests for
stars.

| Kind of project | Parts that matter most |
| --- | --- |
| Program or library | all |
| Guide | 1, 4, 6, 7, 8 |
| Text, such as a manifesto | 1, 3, 7, 8 and the translations |
| Research | 1, 4, 7, 8, and how to repeat the result |

## Picture for links

1280×640 pixels, up to 1 MB, one style for all projects. GitHub has no API for it: it is uploaded in the browser, in
**Settings**, **General**, **Social preview**.

## Files

| File | Where |
| --- | --- |
| `README.md`, `LICENSE`, `.gitignore`, `.gitleaks.toml`, `.gitattributes`, `.editorconfig` | in every repository |
| `AGENTS.md` with the list "A human decides", `CLAUDE.md`, `.ai/context.md` | in every repository |
| CI with one final check named `ci`, `dependabot.yml` | in every repository with code |
| `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, issue forms, pull request template | once, in `syllik/.github`; GitHub shows them in every repository without its own |
| `CHANGELOG.md`, `CITATION.cff` | only where they are of use |

The contact address in these files is hi@syllik.dev.

## Check a repository

```sh
node scripts/repository/cli.mjs check
node scripts/repository/cli.mjs check --repository syllik/<name>
```

The command compares GitHub with `standard.yaml`, the table above and the managed blocks of `AGENTS.md` and `CLAUDE.md`. It
only reads. It needs `gh` with the login of the owner; another login does not see all settings. `--standard <path>` takes
another settings file. Lines that are `ok` are only counted.

| Result | Meaning |
| --- | --- |
| `ok` | as in the standard |
| `differs` | not as in the standard |
| `stricter` | safer than the standard; leave it |
| `not available` | the GitHub plan does not have it for a private repository |
| `by hand` | look at it in the browser: another default branch, the picture for links |

Exit code: 0 nothing differs, 1 something differs, 2 error. The output has names of private repositories: do not copy it to
a public place.

Nothing sends changed managed blocks to the repositories yet. They are links to the rules in this repository, so a changed
rule is valid everywhere at once. A command for that is needed only when the text of a block itself changes; `check` then
shows `old` for each block.

## Before the first `apply` or `create`

Both commands change GitHub. Who may run them, and after which words of the owner, is in
[`global/core.md`](../global/core.md). Subagents never do. So, once on each machine:

1. Copy `hooks/subagent-guard.mjs` to `~/.claude/hooks/`, as in [settings-guard.md](../global/settings-guard.md#subagent-guard-hook).
2. Ask a subagent to run each command without `--yes`. Without it they only read, so a mistake costs nothing:

   ```sh
   node scripts/repository/cli.mjs apply --repository syllik/<name>
   node scripts/repository/cli.mjs create
   ```

3. Go on only when both are refused with a `subagent-guard` reason and `check` still runs.

## Apply the standard to a repository

```sh
node scripts/repository/cli.mjs apply --repository syllik/<name>
node scripts/repository/cli.mjs apply --repository syllik/<name> --yes <plan number>
```

The first command writes nothing. It shows each change as `before -> after`, what stays, and a plan number. Show this to
the owner. After his yes, run the second command with this number. It reads GitHub again first: if anything in the plan is
different now, it stops and shows the new plan, which needs a new yes.

- It works on one repository of the owner: not archived, not a fork, not in `skip`, not read-only.
- It never deletes anything and never changes the visibility, the name or the default branch.
- It never makes a repository weaker. A stricter value stays, and so do extra labels, other rulesets and entries of the
  bypass list.
- After each write it reads the value again. If GitHub shows something else, it stops.
- A check becomes required only when it is green on the default branch and runs for every pull request. Actions must be pinned
  only when all of them are. Otherwise the plan says what to repair.
- Files and managed blocks need a pull request; `apply` only names them.

Exit codes are the same as for `check`.

## Create a repository

```sh
node scripts/repository/cli.mjs create --name <name> --description "<purpose>" --visibility public|private \
  --license "MIT|Apache-2.0|CC-BY-4.0|all rights reserved" [--topics a,b,c,d,e,f] [--homepage https://...] [--yes]
```

Name, purpose, visibility and licence come from the owner. If one is missing, the command stops and sends nothing: ask, do
not guess. Without `--yes` it only prints the steps. With `--yes` it does them:

1. Checks that `syllik/repository-template` has its rules with the managed blocks and its CI. Creates the repository from it
   and reads its visibility back. A wrong one stops the run before any push.
2. Clones it to `~/Desktop/WORK/syllik/<name>`.
3. Pushes one start commit: README, licence, managed blocks, `.ai/context.md` with the status `active`.
4. Sets the branch rule and the other settings with the code of `apply`.
5. Waits up to 10 minutes for the check `ci`. A public repository then requires it.
6. For a public project, opens one pull request here with its record in `workspace.yaml`, `standard.yaml` and
   `projects/index.md`. The group of the record is `projects`; the owner may change it before the merge. A private project
   is not named in any public place: the visibility is read again before the record is sent.
7. Runs `check` and says what is left for the owner.

If it stops, repair what it names and repeat the same command: it skips what is done. It never deletes a repository. It
does not touch a repository that it did not make. Topics and a website are only for public repositories.

## Releases and first tasks

- A project that people can use has releases: a tag such as `v1.0.0` and notes for its users.
- A project that looks for help has two or three Issues with the label `good first issue`.

## Before a repository becomes public

Look through the files and the whole history for secrets, personal data and names of private projects. What was public
once cannot be taken back.
