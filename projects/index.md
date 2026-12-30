# Workspace project index

Generated from `workspace.yaml`. Active managed projects route to context on their integration branch; onboarding records route only to repository source. Context dependencies are explicit read-only sources.

| Repository | Group | Access | Status | Integration branch | GitHub source | Context dependencies |
| --- | --- | --- | --- | --- | --- | --- |
| ChipIn-one/.github | products/chipin | read-only | active | master | [repository source of truth](https://github.com/ChipIn-one/.github/tree/master) | — |
| ChipIn-one/chipin-backend | products/chipin | read-only | active | develop | [repository source of truth](https://github.com/ChipIn-one/chipin-backend/tree/develop) | [ChipIn-one/chipin-knowledge-base](https://github.com/ChipIn-one/chipin-knowledge-base/tree/master) |
| ChipIn-one/chipin-frontend | products/chipin | read-only | active | master | [repository source of truth](https://github.com/ChipIn-one/chipin-frontend/tree/master) | [ChipIn-one/chipin-knowledge-base](https://github.com/ChipIn-one/chipin-knowledge-base/tree/master) |
| ChipIn-one/chipin-knowledge-base | products/chipin | read-only | active | master | [repository source of truth](https://github.com/ChipIn-one/chipin-knowledge-base/tree/master) | — |
| syllik/ai-workflow | workflows/ai | managed | active | master | [.ai/context.md](https://github.com/syllik/ai-workflow/blob/master/.ai/context.md) | — |
| syllik/deep-dark-factory | infrastructure/ai | managed | active | master | [.ai/context.md](https://github.com/syllik/deep-dark-factory/blob/master/.ai/context.md) | — |
| syllik/gpg-signed-commits | guides/git | managed | active | main | [.ai/context.md](https://github.com/syllik/gpg-signed-commits/blob/main/.ai/context.md) | — |
| syllik/life-ops | personal | managed | active | master | [.ai/context.md](https://github.com/syllik/life-ops/blob/master/.ai/context.md) | — |
| syllik/syllik | profile | managed | active | master | [.ai/context.md](https://github.com/syllik/syllik/blob/master/.ai/context.md) | — |
| syllik/syllik.dev | profile | managed | active | master | [.ai/context.md](https://github.com/syllik/syllik.dev/blob/master/.ai/context.md) | — |
| syllik/the-library-we-built | profile | managed | active | master | [.ai/context.md](https://github.com/syllik/the-library-we-built/blob/master/.ai/context.md) | — |
| syllik/translation-core | products | managed | onboarding | master | [onboarding source](https://github.com/syllik/translation-core/tree/master) | — |
| syllik/youtube-metadata-translator | tools/content | managed | active | main | [.ai/context.md](https://github.com/syllik/youtube-metadata-translator/blob/main/.ai/context.md) | — |
| syllik/Zero-Touch-DCA | products | managed | active | master | [.ai/context.md](https://github.com/syllik/Zero-Touch-DCA/blob/master/.ai/context.md) | — |

## Audited Git lifecycle

Canonical source branch: `master`. Normal PR merge: `squash`. Production promotion: `exact-commit`.

Only repositories listed below were audited for this policy task. Other workspace records remain unverified for Git lifecycle state.

| Repository | Deployment profile | Branch state | Default branch | Integration branch | Promotion branch | Exception / follow-up |
| --- | --- | --- | --- | --- | --- | --- |
| ChipIn-one/.github | none | canonical | master | master | — | — |
| ChipIn-one/chipin-backend | production | migration | develop | develop | — | — |
| ChipIn-one/chipin-frontend | production | canonical | master | master | — | — |
| ChipIn-one/chipin-knowledge-base | none | canonical | master | master | — | — |
| syllik/ai-workflow | none | canonical | master | master | — | — |
| syllik/deep-dark-factory | none | canonical | master | master | — | — |
| syllik/syllik | none | canonical | master | master | — | — |
| syllik/Zero-Touch-DCA | none | canonical | master | master | — | — |
