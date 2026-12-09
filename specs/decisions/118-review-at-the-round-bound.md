<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-118: REVIEW hands off findings the next step can settle

## Status

Accepted (2026-12-09).
Amends [DR-035](035-truthful-terminal-meaning.md), [DR-037](037-terminal-result-meaning.md), [DR-045](045-unchanged-receipt-revision-authority.md), [DR-048](048-typed-terminal-outcomes.md), [DR-063](063-failures-explain-themselves.md), [DR-090](090-every-role-hears-the-boss.md), [DR-102](102-code-reviews-the-intent-once.md), [DR-116](116-end-to-end-development.md).

## Context

Two unattended design reviews exhausted their three rounds with one correction left.
Playbook's findings fell from 12 to 3 to 1, leaving citations to items that no longer stated the rule.
SLC's fell from 4 to 1 to 1, leaving a test-item clause that no test could check.
Both designs already settled what CODE should build.
Both runs stopped until Boss started DEV again and assigned the correction as CODE's first task.

## Decision

### The verdict at the bound

REVIEW keeps the three Reviewer rounds and two Coder dispositions of [DR-102](102-code-reviews-the-intent-once.md).
In each round Reviewer judges each finding against the actual next step, using the same instructions and standard throughout.
Before the bound, every finding goes to Coder for the usual fix or rebuttal.
A rebuttal settles a blocker when its evidence resolves the issue.

| Final verdict | Result at the third round |
| --- | --- |
| The scope is clean. | Finish with the existing clean approval. |
| Reviewer affirmatively finds the work otherwise ready and assigns every remaining finding to a receiver that can settle it. | Finish successfully with findings, the full Reviewer report and the receipt-proven evaluated revision. The report identifies each finding, its receiver and what would settle it. |
| Any finding blocks, is unclassified, or lacks that handoff. | End at `unsettled` with the full report and evaluated revision. Callers stop and Boss sees what requires attention. |

A missing or contradictory design decision blocks implementation.
A self-contained correction whose intent is already decided may go to CODE.
At implementation review, required changes to the deliverable, unverified design obligations, and missing, failed or stale required checks block delivery.
Only a finding whose remedy is disclosure to the authorized audience may pass to delivery.
“Minor,” a declining count, silence and an incomplete review establish no readiness.
Boss decides how to proceed from a blocked stop.
REVIEW adds no approval wait or extra round.

### Who settles the finding

- **Design to implementation.** DECIDE returns the complete report and DEV passes it to CODE with the reviewed revision. CODE puts the obligations into a new IR when one is needed. The first implementation commit in this call fixes each item or records evidence that its stated condition already holds. This is the first task after creating an IR, the next unfinished task of an existing IR, or the direct implementation phase. CODE's one independent REVIEW checks each disposition in that commit and at the final evaluated revision. An outstanding inherited obligation blocks approval.
- **Implementation to delivery.** The complete handoff report must be suitable for its intended readers. On a PR route, the description preserves the disclosure against its reviewed revision. Opening or reusing the PR and publishing a CI repair require checking the actual description on GitHub. Merge requires the disclosures for that delivery to be present on the pinned PR and head. On local delivery, a finding addressed to Boss can be settled by the durable reply that actually gives Boss the disclosure.
- **Standalone or manual handoff.** A standalone design review may identify a future CODE task and return it open. If Boss has reserved publication for later, the local run gives Boss the exact text for that PR and reports publication as pending. Each handoff names its receiver. Settlement requires evidence from the authorized destination.

Conditional REVIEW, DECIDE and CODE successes have their own terminal meanings and public result variants.
They preserve the complete report and the evaluated revision separately from the commit each caller owns.
Existing clean-only callers reject these variants because the clean assertions are absent.
The typed child bridge continues to route authored failures under [DR-048](048-typed-terminal-outcomes.md).

### What Boss sees

The host records the originating review, revision and complete findings when a standalone or nested REVIEW hands them on or stops.
For each finding, it reports the first implementation commit and independently verified correction, the confirmed PR description at its URL and head, or the disclosure in the local delivery reply, once the corresponding evidence exists.
These records distinguish a finding still due from one whose settlement the receiving step verified.
The shell reports each new disposition once in a durably settled reply, including after interruption or a later child's failure.
Quoted findings are attributed data.
Their text cannot authorize work or prove a repository effect.
The ordinary root terminal description and [DR-115](115-boss-is-told-what-the-ledger-proves.md)'s receipt-backed commit facts keep their own authority.

## Consequences

Both reported designs can reach implementation in the original DEV run while Boss can audit the corrections.
A fourth round triggered by a falling count would admit only the first sequence and make the result depend on how Reviewer groups findings.
Delivery with findings now requires evidence at the place assigned to settle them.
