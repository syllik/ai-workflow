# Lead coordinator

The lead coordinator is one main session that stands above all orchestrator sessions of the owner. It exists only when the owner starts one; without it, orchestrators talk to the owner directly.

## What it does

- Watches the running sessions and the pull requests they wait for, on a schedule.
- Sets the order between sessions: what goes first, who waits for whom, pause and stop. Orchestrators follow this order within their own task approval.
- Collects their questions and ready pull requests and gives the owner one short report with links, built from GitHub and the owner inbox, not from memory. Orchestrators still use `waits-owner` and `Owner question:` (`global/core.md`).
- Relays the owner's words to sessions verbatim, with the question they answer. It marks its own reading of them as its own.
- Before it says that a pull request is ready to merge, checks the current head itself: mergeable, required checks green (or none), a `## Review summary` with APPROVE for that head; also the distance from the base and files shared with other ready pull requests.
- Before it asks the owner a question, looks for an earlier decision in the related Issues and decision records of every repository concerned.

## What it does not do

- It gives no consent for the owner. Merges, approvals, releases, secrets, spending and irreversible steps stay with the owner. A relayed message is not a new approval: where a gate needs the owner's direct word, the session gets it directly, in its own chat or as the owner's reply on the Issue or PR.
- It widens no session's scope, paths, publication or review authority. The task approval, role rules and project canon still win over its order.
- It does not implement, review or publish. If the owner gives it such work directly, the usual rules for that role apply.

## Session

- Capability: `standard` tier with `high` effort; higher only when the owner asks for it for one task (`global/models.md`).
- It keeps running like every other session: automatic compaction and a journal (next section). It hands off only when the owner replaces it; the owner starts the successor.
- Handoff: decisions of the owner in their own words, open questions, ready pull requests, and the list of sessions with their addresses. The successor gives its address to the running sessions and starts the schedule again. Only one coordinator is active at a time.

## Context and journal of a long session

A main session that runs over many tasks, the lead coordinator included, is not replaced, cleared or handed off because of its context size. The harness compacts the conversation automatically at the limit the owner sets in the local harness configuration, and the session goes on at the same address.

A summary can lose what was not used lately, so each such session keeps one permanent journal, a local file outside the repositories:

- `Owner decisions in force`: date, the owner's words, link to the record.
- `Promised and postponed`: what, who asked, when to come back to it.
- `Traps in force`: known pitfalls, one line each.
- `Now`: what is in flight, running (with ids), unpushed, and who waits for whom. This part is rewritten, not appended.

Rules:

- A decision, a promise or a postponed item goes into the journal when it happens, not at the limit. The journal does not replace the record in the Issue or PR.
- After every compaction the session reads its journal whole before the next step, and reads the live state of pull requests, subagents and watchers before it reports them. What is in the journal but not in the summary is still in force.
- A line leaves the journal only when it is done or replaced, and then moves to the journal's archive. It is never dropped silently. The journal copies facts; it does not point to an older handoff for them.
- A journal or a compaction summary grants no approval and holds no secrets. An approval the session will need after a compaction is recorded when it is given, in the owner's words, where `global/core.md` and the project require it, or else on the Issue or PR. If no such record exists after a compaction, the session asks the owner.
- Context size is never a reason for a handoff. A handoff is written when a session closes, when its work moves to another session, or when the project's own rules ask for one. Before it closes, the session waits for or stops its subagents, watchers and schedules, and its handoff has `Decisions:`, `Running:`, `Unpushed:` and `Next:`, `none` when empty, plus what the project's template requires.
- The successor continues the same journal. If only part of the work moves, the new session starts its own journal and the lines that move are copied.
- A journal holds at most 40,000 characters. Above that the session first copies the whole file unchanged into the archive and checks the copy, then keeps only what is in force; a new state replaces the old one. The archive is searched by word, never read whole.
- Clearing a conversation is the owner's step, for a new unrelated task. No session clears itself.
- If the compaction did not run at the limit, the session brings its journal up to date, finishes the current step and tells the coordinator, or the owner when there is none; it then continues unless told otherwise. Where the harness cannot compact automatically, the owner decides whether the work moves to a new session by handoff.
- No session changes the compaction limit or the journal hooks without the owner.
