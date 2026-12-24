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
- Handoff: decisions of the owner in their own words, open questions, ready pull requests, and the list of sessions with their addresses. The successor gives its address to the running sessions and starts the schedule again. Only one coordinator is active at a time.
