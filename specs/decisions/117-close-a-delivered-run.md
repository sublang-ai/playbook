<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-117: Close a delivered run as delivered

## Status

Accepted (2026-12-09); revised (2026-12-09).
Amends [DR-029](029-session-scoped-conversational-captain.md), [DR-038](038-universal-run-resumption.md), [DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md), [DR-063](063-failures-explain-themselves.md), [DR-112](112-the-captain-troubleshoots-a-stopped-run.md).
Amended by [DR-124](124-a-finished-run-reports-its-own-result.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

A DEV run merged its pull request, then stopped because no declared outcome matched a later reply.
Boss saw a failure and two choices: retry work that had shipped, or give it up.
The step had failed, but neither its failure nor a successful local checkout determines whether GitHub merged the requested change ([DR-116](116-end-to-end-development.md)).

## Decision

- **The selected path owns the proof.** A Source may declare delivery milestones on its accepted outcomes, validated child results and script exits. CODE, DECIDE, PR and DEV declare theirs in their own Sources, and the compiler definitions state none for them ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)). An opening report identifies the pull request but proves nothing of its remote state; only the successful exact-merge observation confirms delivery, at the revision PR's own steps observed. On DEV's plain path the accepted verified CODE result suffices. Scope evidence to the current request and relay a child's milestones only at a declared call, before a failure in the caller can lose them; starting the workflow over is not continuing the same request ([DR-050](050-pull-request-delivery.md)).
- **Show delivery before the defect.** On a failure or other unsuccessful ending, lead with the milestones the run's record establishes. A bounded, fixed-English prefix distinguishes progress from completed delivery even when no provider is available; it precedes rather than changes the appended marks of [DR-090](090-every-role-hears-the-boss.md). It is state, stated again by each reply that carries it ([DR-063](063-failures-explain-themselves.md)).
- **Make closing a Boss decision.** Offer a host-selected shell control only between turns for an engaged failure-parked root with complete proof. Do not end an already disposed root again. Revalidate the particular offer; a typed request gets an explanation, never a dismissal. Close without a model call or replay. Without proof, keep the existing recovery choices ([DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md)).
- **Separate a run's ending from a step's outcome.** The shell records a successful ending of kind `delivered` with the proved delivery meaning. It neither enters a final state nor manufactures a terminal result for the runtime or a caller ([DR-037](037-terminal-result-meaning.md), [DR-048](048-typed-terminal-outcomes.md)). The failed step stays in history; neither that diagnostic nor a given-up ending stands for the run's settlement.

## Consequences

- Before closure a host can distinguish “delivered, stopped afterward” from “delivery failed”; after closure it can display success from the durable ending, without parsing chat or suppressing the diagnostic.
- A host stages the close's success reply, status and event until the ordinary atomic settlement saves the ending and clears retention together.
- A Source that declares no milestones is valid and establishes none. Every compile carries a Source's declarations into its artifact, so regeneration cannot lose them.
- No merge is inferred for an old or incomplete record. No checkout, cleanup, branch deletion or merge-commit identity is claimed just because the PR merged.
- A runtime snapshot omits `delivery` when its milestone list is empty. All hosts sharing or synchronizing a store must upgrade together before the first write containing `delivery` ([DR-022](022-runtime-compatibility-contract.md)).
- A run that stopped midway reports no commit unless its playbook declared or returned it ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
- The delivery PR must tell the Spex IDE to coordinate its embedded reader and writer upgrade with the other hosts sharing the store, show proved delivery before the stop, offer the advertised control, and display the successful ending and its meaning both live and on reopen.
