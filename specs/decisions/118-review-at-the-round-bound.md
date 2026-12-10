<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-118: The caller states what a review is for

## Status

Accepted (2026-12-09); revised (2026-12-10).
Amends [DR-004](004-link-code-fsm-to-playbook-runtime.md), [DR-035](035-truthful-terminal-meaning.md), [DR-045](045-unchanged-receipt-revision-authority.md), [DR-048](048-typed-terminal-outcomes.md), [DR-102](102-code-reviews-the-intent-once.md), [DR-116](116-end-to-end-development.md).

## Context

Two design reviews stopped development after three rounds, one on a stale citation and one on an untestable clause.
The intended rule was settled in both cases, and Boss assigned the correction to the first implementation task.
The number of rounds established neither readiness to implement nor readiness to publish.

## Decision

A called playbook defines its work without identifying or inferring who called it.
Its Source can name the playbooks it calls and the roles it uses.
Only the caller knows how it will use a result.
It supplies the scope, criteria, required checks and intended use in ordinary language, and owns the decision to continue.

REVIEW applies the same instructions on direct and nested entry.
It reviews the cumulative committed scope and tests each remaining finding against the requested use.
A fix or rebuttal settles a finding only when the evidence resolves it.
A clean review can finish on any round.
Every finding before the third round goes to Coder for disposition under [DR-102](102-code-reviews-the-intent-once.md).
At the bound REVIEW returns the assessment without another fix round or approval wait.

Every completed assessment returns one record with a verdict, the full canonical Reviewer report and the revision observed by the final round's unchanged repository receipt under [DR-040](040-outcome-authority-effect-reconciliation.md) and [DR-045](045-unchanged-receipt-revision-authority.md).

| Verdict | Finding at the evaluated revision |
| --- | --- |
| `clean` | The requested review is complete, every required check has passing evidence, and no finding remains. |
| `ready-with-findings` | The stated use can proceed, every required check has passing evidence, and the report accounts for every remaining finding and what would settle it. |
| `blocked` | A remaining finding prevents or has not been shown to permit the stated use, required verification is missing, failed or stale, or findings remain and no use was supplied. |

Each verdict reaches a distinct success terminal describing the assessment under [DR-035](035-truthful-terminal-meaning.md).
This delivers even a blocking assessment to a caller collecting a diagnosis.
A clean-only caller can reject either verdict with findings through its own result predicate.
An abort or execution failure still follows the existing nested-call error path under [DR-048](048-typed-terminal-outcomes.md).

DECIDE requests independent review of the decision against the topic and proposals supplied for review.
CODE requests one review of all phase commits, the request's obligations and the verification evidence at the final revision.
Each passes through the use given in its own request.
DEV owns the choice to proceed on a design whose only remaining corrections implement already settled decisions.
It assigns those corrections to the first implementation task and requires independent verification at that commit and at the final revision.
DEV requires clean implementation for both local and PR delivery, and PR requires it for publication and repair.
When DECIDE or CODE rejects an assessment, it returns the findings with its last owned commit.

DECIDE gives both independent proposers one shared instruction.

> Prefer the simplest design that reliably meets the request.
> If each caller or case needs its own exception, replace the underlying design and remove the exceptions.

The synthesis prompt already selects essential proposals, and the Reviewer and review-fix prompts already address unnecessary complexity and root causes.

## Consequences

- Replace the `SDLC-Review/1` codec, all five handoff kinds and their literal escape with the ordinary request on every entry. Remove the private nested entry, `firstReviewUnclassified`, the `review-design`, `review-implementation` and `verify-design` modes, and their caller-specific prompts.
- A consumer that treated successful review execution as approval must adopt its verdict predicate before using the revised interface. An older consumer can keep its matching REVIEW artifact.
- Replace `noUnsettledFindings` variants in REVIEW and the `verifiedDesign` witness with the generic verdict and the caller's acceptance of the independent review. The caller can supply commit-specific obligations as ordinary instructions. Commit and revision identities still come from receipts.
- Remove the `sourceReviewId` binding, report-specific Captain events, storage and replay extensions, PR follow-up body recording, its failure terminal and its zero-exit confirmation. The full report travels in the workflow result. Boss-facing excerpts retain their existing bounds. The existing compatibility checks govern restoration of a saved machine against the new contract.
- In the workflow Sources, BRANCH reads any supplied destination, CODE reads the request's IR and verification requirements, and PR checks review evidence for its candidate regardless of sender. DEV describes its child sequence once, which already gives the design a single review. INSPECT already takes an independent request and the session Captain selects children by catalog intent.
- PR's 890 lines include 740 lines of inline commands and two byte-identical 106-line check waits. Defer the larger rewrite. Its simpler form authors the wait and delivery pins once and factors the deterministic Git/GitHub operations into reusable commands while preserving exact-head checks, repository merge policy, cancellation, retry and safe local update. Limit this change to the retired recording path, review admission and repair requests.
- Share CODE's repeated IR-task instructions and DEV's repeated result provenance where their requirements agree. The unreleased documentation workflow can likewise state its commit convention once and select the review scope in its request. Its format guide is a dependency. These wording cleanups require no new protocol.
- Measure the Source reduction against `203b953e` using `wc -w`. Every Source edited for this change must shrink, and REVIEW must name no other playbook. Record actual before/after counts, compile with the available SLC where possible, and identify every hand-reconciled workflow with its exact `slc check fsm` result. Keep existing acceptance and checker requirements.
