# youtube-metadata-translator

## Repository

[`syllik/youtube-metadata-translator`](https://github.com/syllik/youtube-metadata-translator)

## Purpose

Tools for preparing, checking and publishing YouTube video metadata and
localizations.

## Current state

The source of truth is the current default branch of the target repository. This context is not
a copy of its README, code or current Git diff.

## Architecture and conventions

Stable conventions and component boundaries are recorded only after checking the
target repository. For a specific task, first read its `AGENTS.md` and
other repository-local instructions, if they exist.

## Workflow constraints

- Do not save credentials, tokens, private keys or `.env` contents.
- Do not expand scope and do not duplicate the responsibilities of other systems without a decision by Sol.
- Check current tests, validation and publish constraints in the target repository.

## Canonical files in target repository

- `AGENTS.md` and other local instructions — work rules.
- `README.md` — user description and entry points, if the file exists.
- Current code, tests and configuration — the source of the actual state.
