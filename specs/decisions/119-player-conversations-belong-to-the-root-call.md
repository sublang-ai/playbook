<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-119: Player conversations belong to the root playbook call

## Status

Accepted (2026-12-10).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-010](010-playbook-session-tracing-and-resume.md), [DR-011](011-composable-playbook-execution.md), [DR-031](031-shared-captain-session-front-ends.md), [DR-032](032-explicit-roles-session-players.md), [DR-038](038-universal-run-resumption.md), [DR-049](049-portable-session-contract.md), [DR-111](111-a-session-is-a-manifest-and-a-replay-log.md).

## Context

Boss can start DEV, then REVIEW, then DEV again in one Captain session.
One Coder conversation grew to about 150,000 tokens per call across unrelated jobs.
Within DEV, its nested CODE and REVIEW can bind their Coder roles to the same player and use the work already in that conversation.

## Decision

One job begins when the shell admits a fresh root playbook through `start` or the start half of `switch`, whether Boss used a command or asked in conversation.
Every player’s first call in that job explicitly selects `resume: false`.
All frames under the root share each explicitly bound player’s latest acknowledged conversation, including after a child returns.
The shell supplies that scope through the existing frame store, so a playbook’s Source and instructions are independent of its caller [[playbook-captain-26](../packages/playbook-captain.md#playbook-captain-26)] [[playbook-66](../packages/playbook.md#playbook-66)].

A Boss answer, further input to an engaged playbook, Retry, and reopening or resuming the same job in its Captain session keep that scope.
Retry follows the invocation checkpoint, so a step whose first exchange never started still uses any conversation its player established in an earlier step [[recovery-3](../packages/recovery.md#recovery-3)].
The Captain keeps its session-long conversation and journal across all these jobs [DR-029](029-session-scoped-conversational-captain.md).

Keep one set of working-player continuations for each live or retained job, including players whose only frame has returned.
The root’s existing UUID identifies the set even when the same job has both a live stack and a retained generation.
A successful same-session adoption moves the eligible continuations to the new root UUID.
Releasing the last live or retained reference ends ownership [[playbook-captain-44](../packages/playbook-captain.md#playbook-captain-44)] [[playbook-captain-47](../packages/playbook-captain.md#playbook-captain-47)].
The root start and parent links identify the call tree, and adoption lineage links the resumed execution to its source.
Player traces record the explicit resume selection, and portable replay keeps the fresh selection and strips token values [[playbook-runtime-37](../packages/playbook-runtime.md#playbook-runtime-37)] [[playbook-cli-75](../packages/playbook-cli.md#playbook-cli-75)].

Provider hints stay private to one Captain session and its exact checkpoint.
A run adopted into a different Captain session carries its saved work and starts its provider conversations fresh.
Hosts sharing a store upgrade together.
They reopen the token-free checkpoint, accept a matching legacy Captain hint and drop unscoped legacy player hints, whose player IDs alone cannot establish a job even when a root is parked [[session-storage-6](../packages/session-storage.md#session-storage-6)] [[release-35](../packages/release.md#release-35)].

## Consequences

A second DEV starts its players with the new request.
Resuming the first DEV after other work recovers its usable conversations.
Clearing one session-wide ledger on each start would lose a stopped job’s conversations.
Reconstructing them from surviving frames would lose players used only by a returned child.
An upgraded or transferred run whose hint is unavailable continues from its saved step, clarifications and effect evidence, with only the context those records preserve [[session-storage-8](../packages/session-storage.md#session-storage-8)].
