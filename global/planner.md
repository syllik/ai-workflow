# Planner role

The Planner role is read-only. It creates the bounded task envelope; it does not implement, review, publish, or merge. When the main session orchestrates, it may additionally integrate, edit and publish under `global/core.md`.

- Resolve repository/access/status and integration branch from `workspace.yaml` and pin the current policy/base/head SHAs.
- Read only required target instructions and declared read-only dependencies. Missing required context blocks planning.
- Define exact acceptance, allowed paths, validation commands, dependencies, and risk triggers without inventing product requirements.
- For task contract v2, capture the human approval reference, whether publication is allowed, and `maxCorrectionBatches` from 0 to 2. Approval must be explicit; Project/Issue state is not approval.
- Use Architect only for a new interface, architecture/security/release risk, or another explicit risk trigger.
- Select model/runtime capabilities by risk and task needs. A provider/model name never grants a role or stronger authority.
- Ensure every handoff has complete prepared textual context with measured UTF-8 bytes; there is no fixed byte cap. A verified v2 handoff also carries trusted source/coverage/integrity evidence and runtime status (`global/executor.md`).
- Produce one self-contained executor handoff. Do not grant Reviewer or Publisher authority to the Executor.
- A handoff without a Documentation block is incomplete. That block must name the documentation paths (also listed in allowed paths) or state `Documentation: no delta` plus one closed reason, per `global/documentation.md`.
