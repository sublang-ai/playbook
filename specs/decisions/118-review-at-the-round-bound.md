<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-118: REVIEW hands off findings the next step can settle

## Status

Accepted and revised (2026-12-09).
Amends [DR-016](016-script-actors-and-optimize-pass.md), [DR-029](029-session-scoped-conversational-captain.md), [DR-035](035-truthful-terminal-meaning.md), [DR-037](037-terminal-result-meaning.md), [DR-045](045-unchanged-receipt-revision-authority.md), [DR-048](048-typed-terminal-outcomes.md), [DR-063](063-failures-explain-themselves.md), [DR-073](073-durable-step-progress.md), [DR-077](077-portable-assets-and-inspection.md), [DR-090](090-every-role-hears-the-boss.md), [DR-102](102-code-reviews-the-intent-once.md), [DR-116](116-end-to-end-development.md).

## Context

Two unattended design reviews exhausted their three rounds with one correction left.
Playbook's findings fell from 12 to 3 to 1, leaving citations to items that no longer stated the rule.
SLC's fell from 4 to 1 to 1, leaving a test-item clause that no test could check.
Both designs already settled what CODE should build.
Both runs stopped until Boss started DEV again and assigned the correction as CODE's first task.

## Decision

### The verdict at the bound

REVIEW keeps the three Reviewer rounds and two Coder dispositions of [DR-102](102-code-reviews-the-intent-once.md).
DECIDE declares a design review for CODE’s first implementation task.
CODE declares an implementation review for delivery, even when the committed work consists entirely of specs or IR edits.
Each round evaluates the declared next step.
Only a review without a declaration infers its next step from the requested scope.
Both declared and undeclared reviews require a committed HEAD before the first Reviewer call.
Before the bound, every finding goes to Coder for the usual fix or rebuttal.
A rebuttal settles a finding only when the evidence resolves it.
A count of rebuttals proves nothing about correctness, so a blocker still in dispute at round three stops any REVIEW caller at `unsettled`.

| Final verdict | Result at the third round |
| --- | --- |
| The scope is clean. | Finish with the existing clean approval. |
| Reviewer affirmatively finds the work otherwise ready and assigns every remaining finding to a receiver that can settle it. | Finish successfully with findings, the full Reviewer report and the receipt-proven evaluated revision. The report identifies each finding, its receiver and what would settle it. |
| Any finding blocks, is unclassified, or lacks that handoff. | End at `unsettled` with the full report and evaluated revision. Callers stop and Boss sees what requires attention. |

A missing or contradictory design decision blocks implementation.
A self-contained correction whose intent is already decided may go to CODE.
At implementation review, a known self-contained correction can proceed as an open follow-up when deferral preserves intended behavior, interfaces, explicit acceptance requirements and passing required verification.
A stale citation to an otherwise correct rule can qualify in both design and implementation.
Unverified inherited design obligations and missing, failed or stale required checks block delivery.
“Minor,” a declining count, silence and an incomplete review establish no readiness.
Boss decides how to proceed from a blocked stop.
REVIEW adds no approval wait or extra round.

### Who settles the finding

- **Design to implementation.** DEV hands CODE the complete design report. The first actual implementation task accounts for every item in its commit. CODE's one independent REVIEW must affirm that the corrections hold both in that commit and at the final evaluated revision. A successful CODE result identifies the verified source report and both commit locations. A new IR records the obligations before implementation begins.
- **Implementation to delivery.** The complete report names each open correction and how to check it. Local delivery records that report in Boss's settled reply. PR delivery records only the implementation report in the description of the pinned new or existing PR. A single mechanical step preserves other PR text, verifies the exact report at its published head and records the URL. A clean repair has no pending report. A conditional repair supplies its own. Recording fulfills the delivery obligation. The correction itself remains open.
- **Standalone use.** REVIEW and DECIDE can return the report for a later authorized step. A local run that Boss will publish by hand completes with the local report. A later direct PR start uses independent review and passing verification at its candidate without importing an earlier run’s obligations or claiming its report was recorded on that PR.

Each relayed report is identified by its producing Reviewer boundary and evaluated revision.
The design report keeps the revision returned by DECIDE through CODE’s verification request.
The implementation report carries the final evaluated revision returned by CODE to delivery.
Compiled callers check their child’s result and receipt-owned pins, then frame the handoff in the initial nested request.
The receiving machine decodes that frame once.
Direct Boss requests and later replies remain ordinary text.
The runtime takes the source report identity from its declared evidence source, the acknowledged Reviewer exchange, independent of the output field’s name.
Conditional REVIEW, DECIDE and CODE successes have distinct terminal meanings and omit the clean assertions required by older callers.
The typed child bridge continues to route authored failures under [DR-048](048-typed-terminal-outcomes.md).

### What Boss sees

The host ties the complete findings to the accepted Reviewer exchange, its unchanged receipt and the reached final state.
Under [DR-029](029-session-scoped-conversational-captain.md) and [DR-077](077-portable-assets-and-inspection.md), model-facing evidence keeps its existing excerpt limits.
Only the host’s deterministic Boss-facing block quotes the complete escaped report, including on fallback and restore.
This block stands outside the failure renderer's word checks under [DR-063](063-failures-explain-themselves.md) and the commit, failure and control marks under [DR-090](090-every-role-hears-the-boss.md).
The authored state description remains the source of the terminal completion fact under [DR-037](037-terminal-result-meaning.md).
The host reports verified design work from the matching CODE success and local recording from the settled delivery reply.
PR’s Source names the pending report and publication pins its recording step confirms.
The compiler preserves that declaration on the script’s zero-exit result under [DR-016](016-script-actors-and-optimize-pass.md).
The runtime publishes those values with the accepted step result, giving the host checkable evidence before PR continues.
One report-level disposition covers all listed items because the verifier checks the whole report.
The full original text and typed events survive caller failure, interruption and resumption.
A reply acknowledges its review events only at durable settlement, separately from the repository-effect identities of [DR-115](115-boss-is-told-what-the-ledger-proves.md).
Hosts sharing session storage must upgrade together before writing these optional recovery fields under [DR-073](073-durable-step-progress.md).

## Consequences

Both reported designs can reach implementation in the original DEV run while Boss can audit the corrections.
A fourth round triggered by a falling count would admit only the first sequence and make the result depend on how Reviewer groups findings.
Checking the PR description at publication bounds the claim to the head and time actually observed.
Subsequent edits to that description do not trigger another review or merge gate.
