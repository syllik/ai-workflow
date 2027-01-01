# gpg-signed-commits

## Repository

[`syllik/gpg-signed-commits`](https://github.com/syllik/gpg-signed-commits)

## Purpose

A project related to setting up and using GPG-signed Git commits.

## Current state

The source of truth is the current default branch of the target repository. This context does not
contain a copy of the README, code, keys or credentials.

## Architecture and conventions

Current conventions and the supported workflow are determined from the target repository
for a specific task. Do not record guesses as project context.

## Workflow constraints

- Never save private keys, passphrases, tokens, credentials or `.env`.
- Before changes, read the target `AGENTS.md` and other repository-local instructions.
- Check signing and verification instructions directly in the target repository.
- No subagents in this project.

## Canonical files in target repository

- `AGENTS.md` and other local instructions — work rules, if they exist.
- `README.md` — setup and usage, if the file exists.
- Current scripts, configuration and tests — the source of the actual state.
