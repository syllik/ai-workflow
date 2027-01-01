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

English. A translation is a file of its own, such as `README.ru.md`, with a line of language links at the top of each. `syllik/ai-workflow` itself is
English only.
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

## Releases and first tasks

- A project that people can use has releases: a tag such as `v1.0.0` and notes for its users.
- A project that looks for help has two or three Issues with the label `good first issue`.

## Before a repository becomes public

Look through the files and the whole history for secrets, personal data and names of private projects. What was public
once cannot be taken back.
