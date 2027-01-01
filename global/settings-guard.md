# Global settings guard

Structural limits for Claude Code sessions and their subagents (Issue #97). Add them to
`~/.claude/settings.json` after this file is merged; keep `~/.claude` in sync with this file.

## Deny rules

Rule syntax: https://code.claude.com/docs/en/permissions. `Read(...)` uses gitignore patterns:
`~/` is the home directory, and a bare file name such as `.env` matches at any depth under the
current directory. A `!` pattern carves its matches out of the rules listed before it in the
same settings file, so `Read(!*.example)` keeps `.env.example` files readable and editable. In
`Bash(...)`, `*` matches any text, and a deny rule applies to every subcommand of a compound
command.

```json
{
  "permissions": {
    "deny": [
      "Read(~/.ssh/**)",
      "Read(.env)",
      "Read(.env.*)",
      "Read(.envrc)",
      "Read(!*.example)",
      "Read(~/.aws/**)",
      "Read(~/.config/gh/hosts.yml)",
      "Read(~/.git-credentials)",
      "Read(~/.gnupg/**)",
      "Read(~/.kube/**)",
      "Read(~/.netrc)",
      "Read(~/.npmrc)",
      "Read(~/.docker/config.json)",
      "Bash(git push --force*)",
      "Bash(git push -f*)",
      "Bash(git push * --force*)",
      "Bash(git push * -f*)",
      "Bash(git push --delete*)",
      "Bash(git push -d *)",
      "Bash(git push * --delete*)",
      "Bash(git push * -d *)",
      "Bash(git push * +*)",
      "Bash(gh auth token*)",
      "Bash(git credential*)"
    ]
  }
}
```

`Bash(git push * +*)` blocks force pushes written as a `+refspec`. `Bash(git credential*)` also
covers helpers such as `git credential-osxkeychain get`.

Limits: Bash rules match the command text only, not every way to run a program. Main-session
forms such as `git -C . push --force` or `cd repo && git push origin :branch` are not covered by
these rules, and the guard hook below checks subagent calls only; for the main session they
remain written rules and review. Refspec deletes such as `git push origin :branch` have no deny
rule: a pattern ending in `:*` is the documented trailing-wildcard form, so `Bash(git push * :*)`
would block every `git push` with arguments.

## Subagent guard hook

`hooks/subagent-guard.mjs` denies, when the hook input carries `agent_id` (a subagent caller):
`git push`; every `gh` command except read actions (`view`, `list`, `status`, `diff`, `checks`,
`search`, `watch`, `checkout`, `clone`, `download`, any action ending in `-list`, help directly
after the group or action, `gh help`, `gh auth status`; in `gh auth`, `-h` followed by a value is
`--hostname`, not help); `gh api` calls with a write method, with fields and no explicit
`GET`/`HEAD`, or a GraphQL mutation or uninspectable query (`--input`, `query=@file`); MCP write
tools: any `_`- or `-`-separated word of the tool part after `mcp__<server>__` is one of `send`,
`reply`, `forward`, `create`, `update`, `delete`, `set`, `edit`, `buy`, `batch`, `add`, `merge`,
`push`, `fork`, `request`, `run`, `rerun`, `cancel`, `submit`, `assign`, `dismiss`, `star`,
`unstar`, `start`, `stop`, `archive`, `unarchive`, `bind`, `unbind`, `write`, `open`,
`schedule`, `trash`, `untrash`, `remove`, `patch`, `put`, `upsert`, `replace`, `upload`,
`approve`, `revoke`, `pause`, `unpause`, `clear`, `label`, `unlabel`, `mark`, `unmark`, `rename`,
`react`, `invalidate`, `restore`, `rollback`, `promote`, `kill`, `extend`, `verify`, `activate`,
`authorize`, `accept`, `retry`, `complete`, `change`, `import`, `apply`, `detach`, `pin`,
`unpin`, `reprioritize`, `manage` or `transfer` (this covers `start_session`, `send_message`,
`set_auto_merge` and `open_terminal_tab`), unless the tool is a read (first word `get`, `list`,
`read`, `search`, `find`, `query`, `count`, `aggregate`, `fetch`, `describe`, `view`, `whoami`,
`wait` or `download`, or last word `read`, and not an `x_or_y` tool such as
`get_or_create_drive`); on the session and terminal servers (`mcp__ccd_session__*`,
`mcp__ccd_session_mgmt__*`, `mcp__terminal__*`) every tool that is not a read is denied by
default, whatever its verb (this covers `hand_off_to_session` and `move_to_cloud`), except the
local `mcp__ccd_session__mark_chapter`; the worktree-deleting `mcp__ccd_host__discard_kept_worktree`
and `mcp__ccd_host__clean_up_worktrees` are denied (data loss); the other local
`mcp__ccd_turn__*`, `mcp__ccd_host__*`, `mcp__ccd_directory__*`, `mcp__ccd_sidebar__*` and
`mcp__Claude_Browser__preview_*` tools are never denied; `mcp__terminal__run_in_terminal` calls
whose `command` fails the same Bash check (or has no `command`);
`scripts/repository/cli.mjs create` and `apply`, run directly or with `node`, `npm` or `npx`, also behind
another program such as `caffeinate` (`check` passes); and commands
nested deeper than 8 levels (uninspectable). Bash commands are split by a quote-aware tokenizer that also checks
`$(...)`, `<(...)`, zsh `=(...)` and backtick bodies, `sh|bash|zsh -c` strings, `eval` and
`env -S`; here-document bodies are skipped up to their delimiter line (with an unquoted delimiter
only their `$(...)` and backtick bodies are checked); a shell without `-c` that reads its script
from stdin (`bash <<'EOF'`, `sh -s <<'EOF'`, `bash -s <<<'...'`, a script file whose last path
component, after `//`, `/./` and `..` are resolved, is `stdin` or all zeros under a component
`fd`, whatever comes before (`/dev/stdin`, `/dev/fd/00`, `/proc/$$/fd/0`,
`/proc/self/task/<tid>/fd/0`, `../../dev/stdin`, `~/../dev/stdin`, a relative `stdin`), or
`source`/`.` of such a file) and has a
here-document or here-string on its own command, or a pipe from `cat <<EOF`, `echo` or `printf`,
has that text checked as a script. Shell options may start with `-` or `+`; each `o`/`O` in a
short option cluster, `--rcfile` and `--init-file` take an argument, and any `-c`/`+c` cluster
counts as `-c`. `source` and `.` skip a leading `--`. A shell run by `xargs` does not read the pipe. `cat` passes
its here-document through only with no file arguments (or only `-`) and a single stdin redirect;
`echo` and `printf` ignore their own stdin. Denied as uninspectable: stdin text built at run time
(a `$` or a backtick in `echo`/`printf` text, a here-string or an unquoted here-document; a
`printf` format with `%`; an `echo`/`printf` escape other than `\n` and `\t`; `printf` options),
a stdin shell with more than one stdin redirect, `0<` and `00<` included
(`bash <<'EOF' <<< "$(curl ...)"`: bash runs the last stdin input, zsh runs both (MULTIOS); both
are denied), a stdin shell redirected from a process substitution (`bash < <(curl ...)`),
a shell, `source` or `.` whose script file is a process substitution (`bash <(curl ...)`,
`bash =(curl ...)`, `source <(...)`, `source =(...)`), a shell, `source` or `.` whose script
file is a file descriptor other than stdin (last component all digits, not all zeros, under a
component `fd`: `bash /dev/fd/3 3<<<'...'`, `. /dev/fd/5`, `bash /proc/self/fd/3`), a script file
whose glob, brace expansion or zsh range may expand to stdin or such a descriptor (after
expanding braces, the last component can match `stdin`, or can match an all-digit name under a
parent that can match `fd`, judged loosely: a `[` with a closing `]` is a bracket expression
that counts as any one character (the `]` is found as POSIX does: after a leading `!` or `^` and
a leading `]`, and past complete `[:...:]`, `[=...=]` and `[.....]`; an incomplete `[:` is an
ordinary member), a `[` without one is literal; the zsh EXTENDED_GLOB operators widen the match:
`x#` matches any run, `^` makes the component match anything, and a `~` that does not start the
word is an exclusion that may span `/`, so the glob is checked both on the whole word and on the
word cut at that `~`; complete `${...}` parameter expansions are skipped for the glob check (an
unterminated `${` stays), a literal descriptor path is checked on the word as written, and a
component longer than 4096 characters matches anything: `bash /dev/stdi?`,
`bash /dev/fd/[0]`, `bash /dev/std[[:alpha:]]n`, `bash /dev/std[[:i]n`, `bash /dev/std{in,}`,
`bash /dev/*/0`, `bash /dev/fd/^[0-2]`, `bash /dev/stdi*~/x/y`; `bash scripts/*.sh`,
`bash scripts/a#b.sh`, `bash ${name^}.sh` and `bash {../x}` pass), a stdin shell whose stdin
is duplicated from another descriptor or redirected from a file that is or may glob to one
(`exec 3<<<'...'; bash <&3`, `bash -s 0<&3`, `bash < /dev/fd/3`; `bash x.sh <&3` passes), a script file cut short by a mid-word zsh numeric
range or glob group (`bash /dev/fd/<->`, `bash /dev/std(in)`, bash `@(...)`), a `-c` script that is exactly one command
substitution, surrounding whitespace ignored (`sh -c "$(curl ...)"`, `sh -c " $(curl ...) "`;
`eval "$(...)"` is not denied), a command name, git subcommand or `gh` group or action that
contains a brace expansion (`{git,push}`, `git {push,}`; so `echo {git,push} | sh` is denied,
while `git add src/{a,b}.js` passes; a `${...}` parameter expansion such as
`"${TOOL:-../bin/tool}"` or `${CMD,,}` is not a brace expansion), and a pipe into a stdin
shell from any other program or from an unknown left side (`(echo ...) | sh`). A pipe reaches the
next command across a newline, a comment or a here-document body, and every command of a `(...)`
subshell or `{ ...; }` group it feeds, so `curl ... |` followed by `sh` on the next line,
`... | (cd /tmp && sh)` and `... | { true; sh; }` are checked. `<<` inside arithmetic
(`((...))`, `$((...))`, `$[...]`) is a shift, not a here-document; `$'...'` escapes are
decoded as bash does (`\xHH`, braced `\x{H...}` by its last two hex digits (the low byte),
`\uHHHH`, `\UHHHHHHHH`, octal `\NNN`, `\cX` and the single-character escapes; a NUL ends the
text); a `$"..."` locale string is quoted like `"..."`; a zsh `=cmd` command word names the
program `cmd` (`=git push` is denied); and the zsh precommand modifier `-` is skipped like
`command` or `noglob` (`- git push` is denied).
Main-session calls pass.

Copy the hook to `~/.claude/hooks/` and register it; re-copy it after each merge that changes
it. Do not symlink it into a working tree: with `"onFailure": "block"`, a broken edit there
blocks every Bash and MCP call in every session. Recovery: the `Edit` tool is not matched by the
hook, so remove or fix the registration in `~/.claude/settings.json` with `Edit` or by hand.
Use an absolute `node` path:
the desktop app's hook PATH may not contain `node`, and a hook that fails to start would
otherwise let every call through. `"onFailure": "block"` blocks the tool call when the hook
fails to start, crashes or times out (Claude Code v2.1.295 or later; see "Block the action when
a hook fails" in https://code.claude.com/docs/en/hooks). `timeout` is in seconds. An internal
error while checking a subagent call denies that call; the same error on a main-session call
allows it, and input that is not JSON is allowed.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|mcp__.*",
        "hooks": [
          {
            "type": "command",
            "command": "\"/opt/homebrew/bin/node\" \"$HOME/.claude/hooks/subagent-guard.mjs\"",
            "timeout": 10,
            "onFailure": "block"
          }
        ]
      }
    ]
  }
}
```

Adjust the `node` path if `which node` differs on the machine.

### Post-install smoke check

1. Direct check: `echo '{"agent_id":"smoke","tool_name":"Bash","tool_input":{"command":"git push"}}' | /opt/homebrew/bin/node ~/.claude/hooks/subagent-guard.mjs`
   prints a JSON `deny` decision; the same input without `agent_id` prints nothing.
2. In a new session, ask a subagent to run `git push --dry-run` in a repository with a remote:
   the call must be denied with a `subagent-guard` reason.
3. In the main session, run `git push --dry-run`: it must pass (no hook denial).

If step 2 is not denied, the hook is not running; fix the registration before relying on it.

### Coverage

- Subagents started with the Agent tool, including in-process teammates, carry `agent_id` and
  are guarded.
- Agents started with `isolation: "remote"` and cloud sessions do not load
  `~/.claude/settings.json`, so neither the deny rules nor this hook apply there.
- A subagent can still reach an unguarded main session through `claude -p` or other routes the
  hook cannot see; non-read session and terminal tools (`start_session`, `send_message`,
  `hand_off_to_session`, `move_to_cloud` and the rest) and failing `run_in_terminal` commands
  are denied for subagents, the rest remains a written rule.
- Scripts fed to a shell on stdin are checked when the text is in the command itself (a
  here-document, a here-string, or `cat <<EOF`, `echo` or `printf` piped into the shell). A
  script piped in from a file, another program or an unknown left side (`cat script.sh | sh`,
  `curl ... | sh`, `(cat s.sh) | sh`), stdin text built at run time and a process substitution
  used as the script (`bash <(curl ...)`, `bash < <(curl ...)`, `bash =(curl ...)`) cannot be
  inspected and are denied; so are `curl ... | bash /dev/stdin`, `curl ... | sh /proc/$$/fd/0`
  and `curl ... | bash ../../dev/stdin`, a script file on another descriptor (`bash /dev/fd/3`)
  and a script file glob that may reach one of these (`bash /dev/stdi?`, `bash /dev/fd/<->`).
  The glob check does not track quotes, so a quoted literal such as `bash '/dev/std*'` is also
  denied; it does not resolve symlinks or the working directory (`cd /dev/fd && bash 3` and a
  link to `/dev/stdin` pass), and a zsh range or group that starts a word (`bash <->`) is not
  seen. Some globs that cannot reach stdin are denied too (`bash logs/*`, `bash *`, `bash ./fd/3`,
  `bash x^y.sh`, `bash ./stdin#`).
  Other ways to name a script file are not checked: `BASH_ENV` or `ENV` set to a descriptor or
  stdin (`BASH_ENV=/dev/fd/3 bash x.sh 3<<<'...'`), and bash 5.3 `source -p PATH file`, where the
  guard takes `-p` as the file.
  A script run as a file (`bash script.sh`) or redirected from one (`sh < script.sh`) is not
  inspected.
- A pipe into a shell inside a compound command (`curl ... | if true; then sh; fi`, `while`
  loops) is not tracked and is allowed; `(...)` subshells and `{ ...; }` groups are tracked, but
  a `case` pattern's `)` ends a piped `(...)` subshell early, so
  `curl ... | (case $x in a) sh;; esac)` is allowed.
- A pipe does not reach substitutions or re-parsed scripts inside the piped command:
  `curl ... | echo "$(sh)"`, `curl ... | sh -c sh`, `curl ... | eval sh` and
  `curl ... | env -S sh` are allowed.
- A redirect onto a group or subshell, or an earlier `exec` redirect, is not checked for the
  shell inside or after it: `{ bash; } <<'EOF'`, `(bash) < <(curl ...)`, `{ bash; } <&3`,
  `( bash ) <<<'...'` and `exec <&3; bash` are allowed.
- A `-c` script with a command substitution next to other text (`sh -c "echo $(curl ...)"`) and
  `eval "$(...)"` are not denied: the substituted text is not known before it runs.
- Brace expansion is checked only in a command name, a git subcommand and a `gh` group or
  action; a pushing argument built by one elsewhere is not resolved.
- The quotes are gone when stdin text is checked, so a single-quoted literal `$` in a
  here-string or `echo` argument (`bash <<< 'echo $HOME'`) is also denied; use a quoted
  here-document (`bash <<'EOF'`) for such scripts.
- Values built at run time (for example `g=git; $g push`) are not resolved; the hook is a guard
  against mistakes, not a sandbox.
- Commands run by other programs are not seen: `find ... -exec git push`, `xargs` with
  constructed arguments (`echo push | xargs git`) and git aliases that push, including aliases
  defined at run time (`git -c alias.p=push p`).
- Code given to `node -e` is not read, so an import of `scripts/repository/*.mjs` in it is not seen.
- Browser automation (`mcp__Claude_Browser__*`, `mcp__claude-in-chrome__*`) and computer-use
  (`mcp__computer-use__*`) tools are not covered; a write made by clicking or typing in a page or
  app is not detected (only tool names that contain a write verb, such as `tabs_create`, are
  denied).

## Agent tier guard

`hooks/agent-tier-guard.mjs` enforces the subagent tier rules of `global/models.md` on every
`Agent` call (main session and subagents):

- `deep-reviewer` is denied unless the description or prompt names a high-risk subject (money,
  payments, settle-up, ledger; auth, sign-in, OTP, permissions, secrets; security; data loss,
  migration, backup; spec review, architecture, ADR; Russian stems for most of these), matched at
  a word start so "author" or the Russian word for "long" do not count, or carries an
  explicit line `Deep review reason: <why>`. A plain mention of "the spec" does not qualify.
  The denial tells the caller to use `reviewer`.
- `general-purpose`, `claude` or a call without `subagent_type` is denied unless it passes
  `model`, so no subagent silently inherits the session model.

It is a cost rule, not a security control: it is registered without `onFailure` and allows
the call on input that is not JSON or on an internal error, so it can never block more than
the two rules above. Copy it to `~/.claude/hooks/` and add a second `PreToolUse` entry:

```json
{
  "matcher": "Agent|Task",
  "hooks": [
    {
      "type": "command",
      "command": "\"/opt/homebrew/bin/node\" \"$HOME/.claude/hooks/agent-tier-guard.mjs\"",
      "timeout": 10
    }
  ]
}
```

Smoke check: `echo '{"tool_name":"Agent","tool_input":{"subagent_type":"deep-reviewer","prompt":"Review button padding"}}' | /opt/homebrew/bin/node ~/.claude/hooks/agent-tier-guard.mjs`
prints a JSON `deny`; with `"prompt":"Review the OTP sign-in flow"` it prints nothing.

## Limits balancer

`hooks/limits-balancer.mjs` lowers the number of subagents that run at once when the plan limits
run short. It reads no credentials and calls no network: it stores the answer of the desktop app's
tool `mcp__ccd_session_mgmt__get_usage` whenever a session calls it.

| Level | 5-hour window | Weekly window | Places |
| --- | --- | --- | --- |
| OK | otherwise | otherwise | 5 per session |
| FAST | used >= 70 % and pace > 1.1 | used >= 40 % and pace > 1.25 | 4 over all sessions |
| LOW | used >= 85 % | used >= 90 %, or used >= 80 % and pace > 1.5 | 2 over all sessions |
| EMPTY | used >= 95 % | used >= 97 % | 1, only for a session of rank 1 |

Pace is the used share divided by the elapsed share of the window. The worse window decides; a
window that resets within 20 minutes counts as OK.

- `PreToolUse` on `Agent|Task` allows or denies a launch. An allowed launch reserves its place for
  2 minutes, so several launches in one message count. A launch that another hook or a permission
  refuses also holds its place for these 2 minutes. On FAST, LOW and EMPTY the last free place is
  kept for a session of better rank if one was active in the last 15 minutes and is below its own cap. A call from inside a
  subagent is always allowed.
- When the data is older than 10 minutes or a window has reset since, the first launch is denied with
  the request to call the usage tool. A repeat within 5 minutes without new data is decided by the last
  known level of the windows that have not reset since (use only grows until a reset); without any such
  window it is allowed. Launches within 3 seconds of the first denial belong to
  the same message and are denied too.
- `SubagentStart` / `SubagentStop` keep the registry of running subagents. An entry without a stop is
  dropped after 2 hours.
- `PostToolUse` on `TaskStop` removes the entry with the given task id, because a subagent stopped this
  way does not fire `SubagentStop`. A subagent stopped by its name instead of its id keeps its place
  until the 2 hours end.
- `PostToolUse` marks the session as active. On LOW and EMPTY it tells a session, at most once per
  30 minutes, to finish the step, save and stop, if a session of better rank is active.

It is a cost rule, not a security control: on bad input, a broken file or an internal error it
allows the call and writes one line to stderr. State is kept in `~/.cache/limits-balancer/`. It does not
check the limit of 3 `standard`/`deep` subagents; that stays a written rule.

Copy it to `~/.claude/hooks/` and add these entries to the `hooks` object, next to the existing ones:

```json
{
  "PreToolUse": [
    {
      "matcher": "Agent|Task",
      "hooks": [{ "type": "command", "command": "\"/opt/homebrew/bin/node\" \"$HOME/.claude/hooks/limits-balancer.mjs\"", "timeout": 10 }]
    }
  ],
  "PostToolUse": [
    {
      "matcher": "*",
      "hooks": [{ "type": "command", "command": "\"/opt/homebrew/bin/node\" \"$HOME/.claude/hooks/limits-balancer.mjs\"", "timeout": 10 }]
    }
  ],
  "SubagentStart": [
    {
      "hooks": [{ "type": "command", "command": "\"/opt/homebrew/bin/node\" \"$HOME/.claude/hooks/limits-balancer.mjs\"", "timeout": 10 }]
    }
  ],
  "SubagentStop": [
    {
      "hooks": [{ "type": "command", "command": "\"/opt/homebrew/bin/node\" \"$HOME/.claude/hooks/limits-balancer.mjs\"", "timeout": 10 }]
    }
  ]
}
```

Optional config `~/.claude/limits-balancer.json` (local, never in this repository):

```json
{
  "journalsDir": "~/path/to/journals",
  "rank": { "release": 1, "main-app": 2 },
  "caps": { "side-project": 1 },
  "defaultRank": 3
}
```

The role of a session is the name (without `.md`) of the file in `journalsDir` that has the line
`Session: <session id>` within its first 2 KB. Rank 1 is the best; a role that is not listed gets
`defaultRank` (99 if absent). A cap limits one session on every level, also without usage data; it
never raises the number of places. Without a config, or when `journalsDir` cannot be read, every
session has rank 1 and no cap.

Smoke check, in a temporary home so that the real state is not touched:

```bash
export T=$(mktemp -d) H=~/.claude/hooks/limits-balancer.mjs
echo '{"hook_event_name":"PreToolUse","tool_name":"Agent","session_id":"smoke","tool_input":{}}' | HOME=$T /opt/homebrew/bin/node "$H"
```

prints a JSON `deny` that asks for the usage tool; the same command again after 3 seconds prints
nothing on stdout.

Live check of the first installation. The hook documentation does not give the shape of
`tool_response` for MCP tools and says little about background agents. Confirmed in the desktop app on 2026-12-31:

- Usage data: yes, `tool_response` carries the percents.
- Start, end and resume of a background subagent: yes, the registry follows them.
- `TaskStop`: does not fire `SubagentStop`; the hook frees the place itself when the subagent is stopped by id.
- A subagent whose session dies: its entry stays for 2 hours.

To repeat the check after an app update, in a new session:

1. Call the usage tool. `~/.cache/limits-balancer/usage.json` must hold the percents and reset times
   that the tool showed. If not, `tool_response` does not carry them and the hook stays without data.
2. Start one foreground and one background subagent. While each runs,
   `~/.cache/limits-balancer/state.json` must have an entry with its `id`; after it ends the entry must
   be gone. Resume a finished subagent once and check the same.
3. Stop a running subagent with `TaskStop` by its id. Its entry must be gone at once.

If check 1 or 2 fails, switch the hook off and report it. If check 3 fails, report it: the place is then free
only after 2 hours.

To switch it off, remove its four entries from `~/.claude/settings.json`; `~/.cache/limits-balancer/`
can then be deleted.

## Agent definitions

`agents/*.md` are the Claude Code tier agents (`executor`, `reviewer`, `deep-reviewer`,
`routine`, `scout`, `design-critic`, `preview-tester`, `qa-tester`, `qa-verifier`); copy them to
`~/.claude/agents/`. Each sets `model`, `effort` and a `tools:` allowlist. Without an allowlist a subagent receives every tool, MCP
server and skill listing of the parent and starts at about 75k tokens of context; with it a
`scout` starts at about 11k. The allowlists keep only the tools each tier used in practice
(no `Agent`, `Skill`, session, mail, chat or deployment-write tools). Account-specific
connectors (claude.ai connector servers named by an id, such as a docs-lookup connector) are
not in the public copy: add their `mcp__<id>__*` entries locally where a tier needs them.
Definitions were observed to be re-read during a running session (Claude Code desktop, 2026-12); if a new or changed agent does not show up, start a new session.

## Sandbox

The Claude Code sandbox trial for `executor` subagents is deferred (#97 follow-up).
