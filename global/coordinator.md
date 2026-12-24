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
- It has a context limit of its own, set by the owner in the local harness configuration, and does not hand off or rotate before it; at the limit it finishes the current step, hands off and stops. If no own limit is set, the general context-budget rule applies.
- Rotation of the coordinator itself: the owner starts its successor. It is the only session the owner restarts by hand.
- Handoff: decisions of the owner in their own words, open questions, ready pull requests, and the list of sessions with their addresses. The successor gives its address to the running sessions and starts the schedule again. Only one coordinator is active at a time.

## Rotation of the sessions it watches

Where the harness lets a session clear its own conversation, a watched session that reaches its hard context limit keeps its address and starts over with an empty context. No successor session is created.

1. **The session**, a main session and never a subagent, finishes the current step and waits for its running subagents, or stops one that cannot finish and lists it under `Running:`. It records what exists only in its chat: owner decisions and approvals go to their Issue or PR in the owner's words. It stops its watchers, background commands and schedules, because a clear stops them anyway and an unread result would be lost. Then it posts the handoff, which names its role and has four marked points, each at the start of its own line, `none` when empty: `Decisions:` (each owner decision of this chat with the link where it is recorded), `Running:` (every schedule, watcher, background command and subagent to start again), `Unpushed:` (worktrees and branches with local work) and `Next:` (the first step). A message or result that comes later goes into the handoff before the next step. It sends the coordinator one message: `ROTATE`, its role and the link to the handoff. If the message cannot be sent, it does not clear. Then it clears itself, starts nothing more and ends the turn.
2. **The coordinator** sends that session nothing but the brief: a message that arrives first cancels the clear or takes the place of the brief. It checks that the conversation is empty, then sends the brief to the same address. The first line is `You are the <role> orchestrator.`, or the plain role for another session. The rest is the coordinator's address, the link to the handoff, and "read your project rules, then continue from its Next section". It does not open the handoff or retell it.
3. **The coordinator** checks that the session has started to work and tells the owner in one line.

- The brief is not an approval. The session relies only on approvals recorded in an Issue or PR, under the rules of its project, and asks the owner for the rest.
- Where the harness has a guard hook for the clear, it refuses while something still runs, a message is unread, the handoff is older than the last message, or one of the four points is missing, and it names what is missing. The session fixes that and repeats its `ROTATE` and the clear. Below the hard limit it goes on working. If the check itself fails, or the session cannot fix what is named, it does not clear, tells the coordinator and rotates as before (next item). The guard is part of the owner's local harness configuration; no session weakens it or works around it.
- If the conversation is not empty after a few minutes, the coordinator asks once for the reason. A cancelled clear is repeated by the session. Any other refusal, by the harness or its safety check, is never bypassed: the coordinator does not clear the session for it. The session then rotates as before: it starts a successor where the harness allows it, or leaves the owner a card to start one.
- Cleared sessions get their briefs one at a time, in the order of their `ROTATE` messages. The coordinator's own handoff lists the sessions that wait for a brief, and its successor briefs them first.
- The permission for a session to clear itself is the owner's own setting in the harness. No session adds it.
