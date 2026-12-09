<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-117: Close a delivered run as delivered

## Status

Accepted (2026-12-09).
Amends [DR-029](029-session-scoped-conversational-captain.md), [DR-038](038-universal-run-resumption.md), [DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md), [DR-063](063-failures-explain-themselves.md), [DR-112](112-the-captain-troubleshoots-a-stopped-run.md), [DR-115](115-boss-is-told-what-the-ledger-proves.md).

## Context

A DEV run merged its pull request, then stopped because no declared outcome matched a later reply.
Boss saw a failure and two choices: retry work that had shipped, or give it up.
The step had failed, but neither its failure nor a successful local checkout determines whether GitHub merged the requested change ([DR-116](116-end-to-end-development.md)).

## Decision

- **The selected path owns the proof.** A workflow declares which accepted result establishes a delivery milestone, what it means, and which confirmed identities it names. The run records that evidence before later work or caller routing can fail. A caller may count a child's milestone as its own only to the extent its selected path declares. On DEV's PR path a reviewed commit and an open PR are progress; only GitHub's confirmation of the pinned merge is delivery. On its local path the accepted verified CODE result suffices. Neither a model's claim nor a host's reading of a status line is proof ([DR-050](050-pull-request-delivery.md)).
- **Show delivery before the defect.** A stop report leads with what this request's record establishes, even if Boss already heard it: commits with their actual standing, branch, PR, and confirmed merge as available. Then explain the stop and the choices. This is a statement of current delivery, not another occurrence of a repository event ([DR-115](115-boss-is-told-what-the-ledger-proves.md)).
- **Make closing a Boss decision.** Offer a shell control, like host-selected give-up, only for a stopped request with complete delivery proof and no unresolved repository-effect fence. Accept only the still-advertised selection for that run. Close without a decision or result model call, replay, or dismissal. Without proof, keep the existing recovery choices ([DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md)).
- **Separate a run's ending from a step's outcome.** The shell records a successful ending of kind `delivered` with the proved delivery meaning. It neither enters a final state nor manufactures a terminal result for the runtime or a caller ([DR-037](037-terminal-result-meaning.md), [DR-048](048-typed-terminal-outcomes.md)). The failed step stays in history; neither that diagnostic nor an abandoned or given-up ending stands for the run's settlement.

## Consequences

- Before closure a host can distinguish “delivered, stopped afterward” from “delivery failed”; after closure it can display success from the durable ending, without parsing chat or suppressing the diagnostic.
- No merge is inferred for an old or incomplete record. No checkout, cleanup, branch deletion or merge-commit identity is claimed just because the PR merged.
- The Spex IDE is a separate consumer: the delivery PR must tell it to show proved delivery before the stop, offer the advertised control, and display the successful ending and its meaning on both live update and reopen.
