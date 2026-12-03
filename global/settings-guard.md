# Global settings guard

Structural limits for Claude Code sessions and their subagents (Issue #97). Add them to
`~/.claude/settings.json` after this file is merged; keep `~/.claude` in sync with this file.

## Deny rules

Rule syntax: https://code.claude.com/docs/en/permissions. `Read(...)` uses gitignore patterns
(`~/` is the home directory; a `**/` pattern matches at any depth under the current
directory). In `Bash(...)`, `*` matches any text, and a deny rule applies to every subcommand of
a compound command.

```json
{
  "permissions": {
    "deny": [
      "Read(~/.ssh/**)",
      "Read(**/.env*)",
      "Read(~/.aws/**)",
      "Read(~/.config/gh/hosts.yml)",
      "Read(~/.netrc)",
      "Read(~/.npmrc)",
      "Read(~/.docker/config.json)",
      "Bash(git push --force*)",
      "Bash(git push -f*)",
      "Bash(git push * --force*)",
      "Bash(git push origin --delete*)"
    ]
  }
}
```

Bash rules match the command text only, not every way to run a program (for example
`git -C . push --force`); the guard hook and review cover the rest. Refspec deletes such as
`git push origin :branch` have no deny rule: a pattern ending in `:*` is the documented
trailing-wildcard form, so `Bash(git push * :*)` would block every `git push` with arguments.

## Subagent guard hook

`hooks/subagent-guard.mjs` denies `git push`, `gh pr merge`, `gh` PR/issue writes, `gh api`
write calls and MCP write tools when the hook input carries `agent_id` (a subagent caller).
Main-session calls pass. Copy the hook to `~/.claude/hooks/` and register it:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|mcp__.*",
        "hooks": [
          { "type": "command", "command": "node ~/.claude/hooks/subagent-guard.mjs" }
        ]
      }
    ]
  }
}
```

## Sandbox

The Claude Code sandbox trial for `executor` subagents is deferred (#97 follow-up).
