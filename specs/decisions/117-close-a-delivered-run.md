<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-117: Close a delivered run as delivered

## Status

Accepted (2026-12-09); revised (2026-12-09).
Amends [DR-029](029-session-scoped-conversational-captain.md), [DR-038](038-universal-run-resumption.md), [DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md), [DR-063](063-failures-explain-themselves.md), [DR-112](112-the-captain-troubleshoots-a-stopped-run.md), [DR-115](115-boss-is-told-what-the-ledger-proves.md).
Amended by [DR-124](124-a-finished-run-reports-its-own-result.md).

## Context

A DEV run merged its pull request, then stopped because no declared outcome matched a later reply.
Boss saw a failure and two choices: retry work that had shipped, or give it up.
The step had failed, but neither its failure nor a successful local checkout determines whether GitHub merged the requested change ([DR-116](116-end-to-end-development.md)).

## Decision

- **The selected path owns the proof.** Optional schema-3 artifact declarations identify milestones on existing governed outcomes, validated child results and mechanical script exits. The accepted opening report and its receipt supply PR pins, not independent proof of remote state; only the successful exact-merge observation confirms delivery. On DEV's plain path the accepted verified CODE result suffices. Scope evidence to the current request and relay a child's milestones only at a declared call, before a failure in the caller can lose them; starting the workflow over is not continuing the same request ([DR-050](050-pull-request-delivery.md)).
- **Show delivery before the defect.** On a failure, unresolved-effect stop or other unsuccessful ending, lead with what the run's record establishes, including attributable commits even without a milestone. A bounded, fixed-English prefix distinguishes progress from completed delivery even when no provider is available; it precedes rather than changes the appended event marks of [DR-090](090-every-role-hears-the-boss.md). Restating status reports no new repository event ([DR-115](115-boss-is-told-what-the-ledger-proves.md)).
- **Make closing a Boss decision.** Offer a host-selected shell control only between turns for an engaged failure-parked root with complete proof and no unresolved effect anywhere on its stack. Do not end an already disposed root again. Revalidate the particular offer; a typed request gets an explanation, never a dismissal. Close without a model call, replay or abandonment. Without proof, keep the existing recovery choices ([DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md)).
- **Separate a run's ending from a step's outcome.** The shell records a successful ending of kind `delivered` with the proved delivery meaning. It neither enters a final state nor manufactures a terminal result for the runtime or a caller ([DR-037](037-terminal-result-meaning.md), [DR-048](048-typed-terminal-outcomes.md)). The failed step stays in history; neither that diagnostic nor an abandoned or given-up ending stands for the run's settlement.

## Consequences

- Before closure a host can distinguish “delivered, stopped afterward” from “delivery failed”; after closure it can display success from the durable ending, without parsing chat or suppressing the diagnostic.
- A host stages the close's success reply, status and event until the ordinary atomic settlement saves the ending and clears retention together; it need not implement a second abandonment-style transaction.
- The declarations are artifact annotations, not a new Source or GEARS requirement or an ABI change ([DR-022](022-runtime-compatibility-contract.md)). Protected PR and DEV sources need no edit or recompile for this decision. Maintainers of the shipped artifacts must preserve or reapply their annotations on regeneration; conformance must reject an artifact that loses them. Undeclared artifacts remain valid and establish no milestones.
- No merge is inferred for an old or incomplete record. No checkout, cleanup, branch deletion or merge-commit identity is claimed just because the PR merged.
- A schema-4 runtime snapshot omits `delivery` when both its milestone and boundary-identity lists are empty. An ordinary governed exchange can supply a boundary identity even on an artifact with no delivery declarations. The v20.0.0 reader rejects any snapshot carrying the new member, including snapshots inside retained generations or interrupted progress. All hosts sharing or synchronizing a store must upgrade together before the first write containing `delivery` ([DR-022](022-runtime-compatibility-contract.md), [DR-115](115-boss-is-told-what-the-ledger-proves.md)).
- The delivery PR must tell the Spex IDE to coordinate its embedded reader and writer upgrade with the other hosts sharing the store, show proved delivery before the stop, offer the advertised control, and display the successful ending and its meaning both live and on reopen.
