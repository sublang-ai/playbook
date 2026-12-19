<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-124: A finished run reports its own result

## Status

Accepted (2026-12-18).
Amends [DR-035](035-truthful-terminal-meaning.md), [DR-037](037-terminal-result-meaning.md), [DR-117](117-close-a-delivered-run.md).

## Context

DEV finished with PR's successful result, but the Captain told Boss the merge was pending.
The Coder had said so before the scripts ran.
DEV's final description said only that its chosen path succeeded.
PR's terminal description distinguished the two local update outcomes, and its confirmed delivery identified the merged pull request.
Neither fact reached the closing call.

## Decision

- **State the result the run established.** Keep the root's published terminal meaning and give the Captain the bounded meanings of recent child returns in the finishing turn ([DR-037](037-terminal-result-meaning.md), [DR-048](048-typed-terminal-outcomes.md)). Attribute each return to its call. Only the caller decides what it accepts.
- **Identify completed delivery on success.** Lead the closing evidence and the reply, including fallback, with the current path's complete milestones and their identifiers ([DR-117](117-close-a-delivered-run.md)). The root's terminal meaning tells how the run ended. Its milestones tell what it delivered.
- **Read a player report as of its step.** Later established results take precedence over earlier accounts of progress or remaining work. Preserve attributed findings and answers under [DR-077](077-portable-assets-and-inspection.md).

## Consequences

- A confirmed merge remains a merge even where the local update was unconfirmed. An opening report alone cannot establish either outcome.
- Opaque output can contain verbatim player prose. Publishing it as fact would give that prose the authority of the run. The existing terminal records and declared milestones need no new output contract, caller knowledge or command-specific interpretation.
- A run without complete milestones still reports its terminal meaning where available. Delivery lines describe current state outside the ledger's event accounting ([DR-115](115-boss-is-told-what-the-ledger-proves.md)). Ordinary completion creates no stop or host-selected closure.
- If the process ends after root completion but before the turn settles, the separate recovery report [[recovery-27](../packages/recovery.md#recovery-27)] can still give the saved root meaning, but the completion record [[recovery-18](../packages/recovery.md#recovery-18)] carries neither delivery milestones nor child meanings.
