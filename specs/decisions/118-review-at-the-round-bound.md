<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-118: The caller states what a review is for

## Status

Accepted (2026-12-09); revised (2027-01-02).
Amends [DR-004](004-link-code-fsm-to-playbook-runtime.md), [DR-035](035-truthful-terminal-meaning.md), [DR-048](048-typed-terminal-outcomes.md), [DR-050](050-pull-request-delivery.md), [DR-102](102-code-reviews-the-intent-once.md), [DR-116](116-end-to-end-development.md).
Amended by [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

Two design reviews stopped development after three rounds, one on a stale citation and one on an untestable clause.
The intended rule was settled in both cases, and Boss assigned the correction to the first implementation task.
The number of rounds established neither readiness to implement nor readiness to publish.

Three later design reviews again stopped development at the third round.
Review fixes had added rules for rare cases, which later rounds faulted.
One review left a choice open for Boss, and another had written a resolution that Boss accepted unchanged, yet both were blocked.

## Decision

A called playbook defines its work without identifying or inferring who called it.
Its Source, registry intent and public contract describe its own behavior, the playbooks it calls and the roles it uses.
Only the caller knows how it will use a result.
It supplies the scope, criteria, required checks and intended use in ordinary language, and owns the decision to continue.

REVIEW applies the same instructions on direct and nested entry.
It reviews the cumulative committed scope and tests each remaining finding against the requested use.
A fix or rebuttal settles a finding only when the evidence resolves it.
A clean review can finish on any round.
Every finding before the third round goes to Coder for disposition under [DR-102](102-code-reviews-the-intent-once.md).
At the bound REVIEW returns the assessment without another fix round or approval wait.

Every completed assessment returns one record with a verdict, the full canonical Reviewer report and the commit under review, which REVIEW's own steps read at HEAD when it starts and after each fix that passes its check, never one reported ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).

| Verdict | Finding at the evaluated revision |
| --- | --- |
| `clean` | The requested review is complete and no finding remains. |
| `ready-with-findings` | The stated use can proceed and the report accounts for every remaining finding and what would settle it. |
| `blocked` | A remaining finding prevents the stated use, lacks evidence that it permits that use, or has no stated use against which to assess it. |

Required verification contributes findings under [[playbook-64](../packages/playbook.md#playbook-64)].
Each verdict reaches a distinct success terminal describing the assessment under [DR-035](035-truthful-terminal-meaning.md).
This delivers even a blocking assessment to a caller collecting a diagnosis.
A clean-only caller can reject either verdict with findings through its own result predicate.
An abort or execution failure still follows the existing nested-call error path under [DR-048](048-typed-terminal-outcomes.md).
Every completed direct assessment clears the retained REVIEW run, so resumption cannot repeat a spent round.
Its recorded evidence remains in session history, and the idle Captain can investigate the latest run that actually ended short of success, including a caller that stopped on a blocking assessment.

DECIDE requests independent review of the decision against the topic and proposals supplied for review, holding it to the choices the topic requires and no others.
CODE requests one review of the full scope supplied in the request and all phase commits, with the required checks at the final revision.
Each passes through the use given in its own request.
Both route the validated record by verdict alone.
The verdicts `clean` and `ready-with-findings` succeed, and `blocked` ends the caller with its last owned commit and the complete blocking assessment.
Their public status distinguishes these three outcomes from failure to obtain an assessment.
DEV owns the choice to proceed on a design, and proceeds with every remaining design finding whose resolution the report states.
Among design findings, only a choice that Boss must make blocks implementation, and required verification stays binding.
DEV assigns those resolutions to the first implementation task and requires independent verification at that commit and at the final revision.
DEV requires one clean final assessment of the entire authorized delivery, including design work and its review fixes, on both local and PR paths.
For publication DEV supplies this CODE result as its sole review evidence, with the scope reviewed and the exact candidate revision.
PR applies the same scope, revision and verification requirements on every entry and after a repair.

Three rules govern the prompts that plan, design, implement, review and repair a change, each prompt stating what its step needs under [[playbook-68](../packages/playbook.md#playbook-68)].

- Choose the simplest solution that reliably does what was asked, and replace a design that keeps needing exceptions or patches.
- The original request is the limit on scope as well as the goal. Unrequested work is a defect, just like missing work, and no review finding may ask for it.
- Where the request is met without what a finding faults, the finding asks for its removal, and a review fix prefers removing a rule, case or check to adding one.

DECIDE gives both independent proposers one shared instruction and repeats it for the synthesis that writes the design.

## Consequences

- Ordinary requests replace the typed review handoffs, with their codec, compiler rules, engine mapping, publication recorder and stored report events. Ordinary worker evidence and bounded Boss-facing excerpts stay, and the complete report travels in the result.
- Replace `noUnsettledFindings` in the affected public contracts. Callers consuming the revised REVIEW, CODE or DECIDE must use the matching verdict or status discriminator. Previously compiled consumers can keep matching artifacts. Revise declarations and linked artifacts together.
- Remove the publication and local-report assumptions from `review.md`, the next-implementation wording in `decide.registry.ts` and the implementation-only REVIEW registry intent. BRANCH reads a supplied destination without a planning label, CODE takes IR and verification obligations from the request, and PR admits the same evidence from any sender. DEV owns the child sequence. INSPECT already takes an independent request and the session Captain selects by catalog intent.
- Share CODE's repeated IR-task instructions and DEV's repeated result provenance where their requirements agree. The unreleased documentation workflow can likewise state its commit convention once and select the review scope in its request. Its format guide is a dependency. These wording cleanups require no new protocol.
- Rewrite the live `review at the round bound` case in `acceptance/playbook-live.acceptance.test.ts` against [[playbook-35](../packages/playbook.md#playbook-35)]. Retain real Reviewer and Judge runs for both incidents and a material blocker. Assert the three-field assessment, observed revision and third-round stop for each, including successful return of the blocking verdict. Retire assertions for the old kinds, report ID, host recording and failure terminal.
