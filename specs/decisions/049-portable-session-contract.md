<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-049: Portable Session Contract

## Status

Accepted (2026-09-05).
Amends [DR-029](029-session-scoped-conversational-captain.md), [DR-031](031-shared-captain-session-front-ends.md), [DR-042](042-shared-session-store-and-replay-stream.md).
Amended by [DR-073](073-durable-step-progress.md), [DR-077](077-portable-assets-and-inspection.md), [DR-094](094-bounded-session-persistence.md), [DR-119](119-player-conversations-belong-to-the-root-call.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

- Spex desktop and the CLI need one durable session and one management path; separate sidecars and private lifecycle writers cannot provide that.
- Git can carry recovery evidence and history, but provider stores and machine paths remain external.
- This gives embedding hosts the lifecycle of [DR-031](031-shared-captain-session-front-ends.md), moves manifest ownership, defaults, durable replay status, and local hints into the store of [DR-042](042-shared-session-store-and-replay-stream.md), keeps an open call's player identity token-free, and limits the immediate fresh retry of [DR-029](029-session-scoped-conversational-captain.md) to definite rejection.

## Decision

- Playbook owns the shared session contract and lifecycle [[session-storage-1](../packages/session-storage.md#session-storage-1)] [[session-storage-11](../packages/session-storage.md#session-storage-11)]; application registries remain host-owned.
- The session manifest binds token-free recovery to a durable replay prefix, in the bounded physical representation of [DR-094](094-bounded-session-persistence.md); context records retain historical participants/settings/graphs under the unchanged v1 envelope [[session-storage-2](../packages/session-storage.md#session-storage-2)] [[session-storage-4](../packages/session-storage.md#session-storage-4)] [[session-storage-5](../packages/session-storage.md#session-storage-5)].
- Local hints belong to an exact checkpoint and are consumed before use, with working-player hints scoped to their root job under [DR-119](119-player-conversations-belong-to-the-root-call.md) [[session-storage-6](../packages/session-storage.md#session-storage-6)].
- An open call binds its player's identity without a provider token [[session-storage-7](../packages/session-storage.md#session-storage-7)].
- Only definite pre-execution session rejection permits one fresh attempt, and only of a call without tools; a player step goes to a new conversation in place of its own only when Boss chooses ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)); ambiguous execution preserves uncertainty [[session-storage-8](../packages/session-storage.md#session-storage-8)].
- The initial format supports no checkpoint path relocation: differing working-directory or module paths permit history only [[session-storage-9](../packages/session-storage.md#session-storage-9)].
- Shared opening removes excess permissions from verified owned entries before strict reads or lease admission; unsafe paths still refuse [[session-storage-1](../packages/session-storage.md#session-storage-1)].
- Portable progress records carry durable step progress, one shared predicate decides discard, and lost progress the saved state cannot represent settles in the shared host ([DR-073](073-durable-step-progress.md)).
- A session owns its immutable assets, which travel with its bundle, deletion, and relocation ([DR-077](077-portable-assets-and-inspection.md)).
- Every host sharing a store upgrades together; mixed old and new writers are unsupported ([DR-073](073-durable-step-progress.md)).
- Shared migration retains ignored originals; deletion keeps retired guards and removes the manifest last [[session-storage-10](../packages/session-storage.md#session-storage-10)] [[session-storage-12](../packages/session-storage.md#session-storage-12)].

## Consequences

- Embedding hosts reuse the recovery code; they do not serialize their own session authority.
- Both Captain and player history travel, including graph definitions; exact provider knowledge does not.
- Historical formats remain readable, with execution limited to provably compatible checkpoints; a session saved under the earlier repository contract is history only ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
- The Spex home catalog is the cross-project review entry point [[1]]; each owning package defines its contract once.

## References

[1]: https://github.com/sublang-ai/spex/blob/main/docs/storage.md "Spex home catalog"
