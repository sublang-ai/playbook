<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# review: Review

## Intent

`review` identifies the caller's committed scope, evaluates it against the intent and has Coder answer findings before the three-round bound. At the bound a ready review may pass its complete findings to the named next step. For an implementation from CODE, it checks that passing verification covers the reviewed revision.

Roles:

- Coder
- Reviewer

## External Behavior

### review-5

When a caller starts `review`, the caller shall supply:

- the original intent;
- the review scope in the caller's own words;
- optional relevant context and run results.

### review-6

When Reviewer affirmatively reports that the requested review is complete and no unsettled findings remain [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)], `review` shall return:

- the exact repository revision at which the review scope was evaluated [[review-11](#review-11)];
- the fact that no unsettled findings remain within that scope.

### review-7

While the current review round is the third [[review-10](#review-10)], when Reviewer reports findings without establishing readiness for every item [[review-3](#review-3)] [[review-4](#review-4)], `review` shall end with those findings unsettled, asking Coder for no further disposition, and return:

- the complete canonical Reviewer text, the physical source boundary and evaluated revision [[review-11](#review-11)];
- the fact that unsettled findings remain within that scope under `noUnsettledFindings:false`.

### review-23

On the initial nested request, REVIEW shall decode the SDLC-Review/1 header once, before reading quote layers, preserving ordinary text separately from its typed declaration [[review-5](#review-5)]:

- Accept `review-design` for design and CODE’s first implementation task, `review-implementation` for implementation and delivery, or `verify-design` for implementation and delivery with the validated report and first implementation commit. Reject malformed or inapplicable headers before acting.
- A direct request preserves its text verbatim. It imports no declaration, as with an ordinary unframed or escaped literal nested request.
- A declared review enters `firstReview`; an undeclared review enters `firstReviewUnclassified`. Both require a committed HEAD. For the undeclared state's `hasFindings` contract [[review-1](#review-1)], keep the declared state's verdict criteria and specialize its description as follows:
  - Add before the output sentence: Reviewer resolved the next step as design for implementation or implementation for delivery.
  - Replace the output sentence with: Output shall include `reviewKind: <design or implementation>` and `reviewerOutput: <verbatim final text>`.
- For an undeclared review, Judge takes the kind from Reviewer's assessment. Reviewer asks for clarification when the next step is unresolved. Retain the established kind through later rounds, questions and resumption, subject to first-round restart [[review-10](#review-10)].
- Relay the applicable next step to both roles. Omit the inherited design findings and first implementation commit lines unless supplied by verify-design. Both roles receive the ordinary request, and later Reviewer rounds receive the previous report in addition to Coder's disposition.

### review-24

When Reviewer returns a completed verdict with findings in a later round [[review-3](#review-3)] [[review-4](#review-4)], `review` shall handle it according to the round and verdict [[review-10](#review-10)]:

- Before the bound, send either findings outcome to Coder [[review-2](#review-2)].
- At the bound, `readyWithFindings` ends at the success terminal `passedWithFindings` and returns `{status:'ready-with-findings',reviewKind,sourceReviewId,evaluatedRevision,reviewerOutput}` [[review-11](#review-11)].
- At the bound, every other completed verdict with findings ends at `unsettled` [[review-7](#review-7)], with no further disposition or approval wait.

### review-25

While the entry declares `verify-design` [[review-23](#review-23)], `review` shall require Reviewer's affirmative independent check of the whole report in the first implementation commit and at the final evaluated revision for either success [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)]:

- Classify an unchecked, omitted or reversed correction as a blocking finding.
- After that affirmative check, append `verifiedDesign:{sourceReviewId,designRevision,firstImplementationCommit}` to either success, taking the three values only from the validated incoming report and commit.

### review-8

Before evaluating the work, Reviewer shall identify the requested committed scope from Git history [[review-5](#review-5)], asking Boss one question when the scope or next step is unclear and resuming the same round with the answer [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)].

### review-9

`review` shall review in every round the cumulative committed state: the caller's review scope [[review-5](#review-5)] as the baseline, joined by each review-fix commit as it lands [[review-2](#review-2)].

## Internal Behavior

### review-1

When the caller starts a review with its input [[review-5](#review-5)], Captain shall prompt Reviewer:

> A new review begins for the review scope.
> Keep to the original intent and follow what it asks.
> Read the commit messages in scope for context and rationale.
>
> Understand the full picture and think systematically about the underlying design.
> Use Git history and any clarification from Boss to identify the requested commits or committed changes. If the scope is still unclear, ask Boss one question identifying the ambiguity before reporting findings or completion.
> Evaluate the resolved scope in its cumulative committed state, including each review-fix commit. Name the resolved scope when handing findings to Coder.
> For DECIDE's independent design review, evaluate the design commit against its intent and the supplied proposal.
>
> For CODE's implementation review, trace each required check from the original request, the IR's Verification when present, and the implementation and review-fix commit messages and reports. Include checks inherited from a CI repair and retain the original IR reference.
> Carry forward a passing result only when the check's definition and repository inputs match the revision under review. Treat missing, failed or stale required verification as a finding, including a pass that depended on uncommitted content.
> Missing, failed or stale required verification blocks delivery. Approve an implementation review only when every required check has passing evidence for the evaluated revision.
> When inherited design findings are supplied, independently compare every item with its disposition in the first implementation commit and with the final evaluated revision. Affirm that each holds at both revisions. An omitted, unproved or reversed correction blocks delivery.
>
> Continue to identify issues or improvements, if any, without duplication.
> Number the findings consistently across rounds.
> Flag only what materially affects correctness, behavior, or spec quality — not style, equally valid alternatives, or theoretical threats.
> For specs, flag stale, missing, over-specified, or under-specified ones, if any.
> Avoid unnecessary complexity in code or tests, but flag any fundamental design flaw when leaving it would cost more in later patches than fixing it now.
>
> If an issue represents a class of defect, find every instance within the review scope worth fixing rather than surfacing one or two per round, which drags out the review.
> For any rebuttal, accept or challenge it.
> Account for each previous finding against Coder's disposition. A fix or an evidenced rebuttal settles it only if it resolves the concern. Keep every unaccounted-for or disputed blocker in the report.
> State the next step. For each remaining finding, keep its reference stable, say whether the next step can proceed, and give the action and evidence that would settle it. For each finding that can proceed, name its receiver and explain why that action suffices.
> A design can go to CODE with a self-contained correction to an already clear decision, such as a stale citation or an untestable clause whose intended rule is clear. A missing, wrong or contradictory decision blocks implementation.
> An implementation can go to delivery with a known self-contained follow-up only if deferral preserves intended behavior, interfaces, explicit acceptance requirements and all required verification. Name the open correction and its check for recording in the PR description or local delivery report.
> Affirm readiness for the named next step only when every remaining finding qualifies. An unclassified or mixed report, a severity label or a falling count cannot establish readiness.
>
> Do not re-run tests or builds whose inputs have not changed since any previous reported run.
> Do not edit files or commit; report findings only.
>
> Consult @specs/map.md for context if needed; verify it remains accurate.
> Consult @specs/meta.md for spec requirements if needed; verify affected specs follow it.
>
> > Original request: <caller-input>
> > Next step: <next-step>
> > Inherited design findings: <design-findings>
> > First implementation commit: <first-implementation-commit>

Results:
- `hasFindings`: Reviewer resolved the requested scope and reported findings. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>`.
- `noFindings`: Reviewer resolved the requested scope and affirmatively completed the review with no unsettled findings. All previous findings are accounted for and every required check passes on this revision. When the step's instruction supplies inherited design findings, Reviewer explicitly checked every item at the first implementation commit and the evaluated revision. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `evaluatedRevision: <repository revision>`.

### review-2

While the current review round is the first or the second [[review-10](#review-10)], when Reviewer raises or keeps any finding [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)], Captain shall prompt Coder:

> For each review item, accept or reject it. Apply the same standard to findings the next step could receive.
> Before deciding, understand the full picture and think systematically about the underlying design.
> Keep to the original intent and follow what it asks.
> Reject anything that is not essential or is not worth fixing now.
> If you accept an item, fix its root cause, including any fundamental design flaw — do not patch around it; if it represents a class of defect, find every instance within the review scope worth fixing rather than addressing one or two per round, which drags out the review.
> If you reject an item, give the reasoning and cite code or test output that supports it.
> Reuse previously reported passing tests or builds when their definitions and inputs are unchanged.
>
> Keep the resolved review scope in your disposition. If a fix needs a choice about Boss's existing changes, ask one question naming the affected paths and alternatives before acting on them.
> For a CODE implementation fix, rerun each required check whose definition or inputs changed and obtain a passing result for any check with missing, failed or stale evidence. Run it on inputs matching the review-fix commit, isolating unrelated local edits. Fix failures before committing.
> Record the commands or procedures and their results in both the review-fix commit message and your disposition. Identify the earlier passes carried forward on unchanged inputs and retain any original IR reference.
>
> If you accept any item, make minimal changes and add one new review-fix commit; never rewrite any existing commit.
> Follow @specs/packages/git.md.
> Make the commit message explain concisely what changed and why, including relevant verification.
> Identify every new commit you make.
> Credit every AI that contributed to this commit: Coder <coder-llm> and Reviewer <reviewer-llm>, whose findings it answers.
>
> If you reject every item, change nothing and make no commit.
> Report every disposition, all relevant run results, and every rebuttal.
>
> > Original request: <caller-input>
> > Next step: <next-step>
> > Inherited design findings: <design-findings>
> > First implementation commit: <first-implementation-commit>
> > Reviewer findings: <reviewer-output>

Results:
- `committed`: Coder made one new review-fix commit. For a CODE implementation fix, the commit message and disposition record passing results on the fix inputs for each affected check and identify any earlier passes carried forward and original IR. The outcome does not depend on finding numbering or any fixed presentation format of Coder's reply. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <commit identity>`.
- `rejectedAll`: Coder rejected every finding, changed nothing, and made no commit; the outcome does not depend on finding numbering or any fixed presentation format of Coder's reply. Output shall include `coderOutput: <verbatim final text>`.

### review-3

When Coder makes a new review-fix commit [[review-2](#review-2)], Captain shall prompt Reviewer:

> A new review round begins for the review scope in the cumulative committed state, with particular attention to the latest review-fix commit.
> Keep to the original intent and follow what it asks.
> Read the latest review-fix commit's message and see Coder's feedback below.
>
> Understand the full picture and think systematically about the underlying design.
> Use Git history and any clarification from Boss to identify the requested commits or committed changes. If the scope is still unclear, ask Boss one question identifying the ambiguity before reporting findings or completion.
> Evaluate the resolved scope in its cumulative committed state, including each review-fix commit. Name the resolved scope when handing findings to Coder.
> For DECIDE's independent design review, evaluate the design commit against its intent and the supplied proposal.
>
> For CODE's implementation review, trace each required check from the original request, the IR's Verification when present, and the implementation and review-fix commit messages and reports. Include checks inherited from a CI repair and retain the original IR reference.
> Carry forward a passing result only when the check's definition and repository inputs match the revision under review. Treat missing, failed or stale required verification as a finding, including a pass that depended on uncommitted content.
> Missing, failed or stale required verification blocks delivery. Approve an implementation review only when every required check has passing evidence for the evaluated revision.
> When inherited design findings are supplied, independently compare every item with its disposition in the first implementation commit and with the final evaluated revision. Affirm that each holds at both revisions. An omitted, unproved or reversed correction blocks delivery.
>
> Continue to identify issues or improvements, if any, without duplication.
> Number the findings consistently across rounds.
> Flag only what materially affects correctness, behavior, or spec quality — not style, equally valid alternatives, or theoretical threats.
> For specs, flag stale, missing, over-specified, or under-specified ones, if any.
> Avoid unnecessary complexity in code or tests, but flag any fundamental design flaw when leaving it would cost more in later patches than fixing it now.
>
> If an issue represents a class of defect, find every instance within the review scope worth fixing rather than surfacing one or two per round, which drags out the review.
> For any rebuttal, accept or challenge it.
> Account for each previous finding against Coder's disposition. A fix or an evidenced rebuttal settles it only if it resolves the concern. Keep every unaccounted-for or disputed blocker in the report.
> State the next step. For each remaining finding, keep its reference stable, say whether the next step can proceed, and give the action and evidence that would settle it. For each finding that can proceed, name its receiver and explain why that action suffices.
> A design can go to CODE with a self-contained correction to an already clear decision, such as a stale citation or an untestable clause whose intended rule is clear. A missing, wrong or contradictory decision blocks implementation.
> An implementation can go to delivery with a known self-contained follow-up only if deferral preserves intended behavior, interfaces, explicit acceptance requirements and all required verification. Name the open correction and its check for recording in the PR description or local delivery report.
> Affirm readiness for the named next step only when every remaining finding qualifies. An unclassified or mixed report, a severity label or a falling count cannot establish readiness.
>
> Do not re-run tests or builds whose inputs have not changed since any previous reported run.
> Do not edit files or commit; report findings only.
>
> Consult @specs/map.md for context if needed; verify it remains accurate.
> Consult @specs/meta.md for spec requirements if needed; verify affected specs follow it.
>
> > Original request: <caller-input>
> > Next step: <next-step>
> > Inherited design findings: <design-findings>
> > First implementation commit: <first-implementation-commit>
> > Latest commit: <latest-commit>
> > Previous findings: <reviewer-output>
> > Coder output: <coder-output>

Results:
- `hasFindings`: Reviewer completed the inspection with findings and did not establish a safe handoff for every item. This includes a mixed or unclassified verdict, a prior finding left unaccounted for, a disputed blocker, or missing, failed or stale required verification. An inherited design finding without an affirmative check at both commits blocks delivery. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>`, `sourceReviewId: <accepted physical boundary ID>` and `evaluatedRevision: <repository revision>`.
- `readyWithFindings`: Reviewer affirmatively finds the resolved scope otherwise ready for the named next step. Every previous finding is accounted for and every remaining finding explicitly permits the step, with a named receiver, a sufficient action and a check. Intended behavior, interfaces, explicit acceptance requirements and required passing verification are intact. When the step's instruction supplies inherited design findings, Reviewer explicitly checked every item at the first implementation commit and the evaluated revision. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>`, `sourceReviewId: <accepted physical boundary ID>` and `evaluatedRevision: <repository revision>`.
- `noFindings`: Reviewer resolved the requested scope and affirmatively completed the review with no unsettled findings. All previous findings are accounted for and every required check passes on this revision. When the step's instruction supplies inherited design findings, Reviewer explicitly checked every item at the first implementation commit and the evaluated revision. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `evaluatedRevision: <repository revision>`.

### review-4

When Coder rejects every finding and makes no commit [[review-2](#review-2)], Captain shall prompt Reviewer:

> No new commit was made because Coder rejected every finding.
> See Coder's feedback below.
>
> Understand the full picture and think systematically about the underlying design.
> Use Git history and any clarification from Boss to identify the requested commits or committed changes. If the scope is still unclear, ask Boss one question identifying the ambiguity before reporting findings or completion.
> Evaluate the resolved scope in its cumulative committed state, including each review-fix commit. Name the resolved scope when handing findings to Coder.
> For DECIDE's independent design review, evaluate the design commit against its intent and the supplied proposal.
>
> For CODE's implementation review, trace each required check from the original request, the IR's Verification when present, and the implementation and review-fix commit messages and reports. Include checks inherited from a CI repair and retain the original IR reference.
> Carry forward a passing result only when the check's definition and repository inputs match the revision under review. Treat missing, failed or stale required verification as a finding, including a pass that depended on uncommitted content.
> Missing, failed or stale required verification blocks delivery. Approve an implementation review only when every required check has passing evidence for the evaluated revision.
> When inherited design findings are supplied, independently compare every item with its disposition in the first implementation commit and with the final evaluated revision. Affirm that each holds at both revisions. An omitted, unproved or reversed correction blocks delivery.
>
> Continue to identify issues or improvements, if any, without duplication.
> Number the findings consistently across rounds.
> Flag only what materially affects correctness, behavior, or spec quality — not style, equally valid alternatives, or theoretical threats.
> For specs, flag stale, missing, over-specified, or under-specified ones, if any.
> Avoid unnecessary complexity in code or tests, but flag any fundamental design flaw when leaving it would cost more in later patches than fixing it now.
>
> If an issue represents a class of defect, find every instance within the review scope worth fixing rather than surfacing one or two per round, which drags out the review.
> For any rebuttal, accept or challenge it.
> Account for each previous finding against Coder's disposition. A fix or an evidenced rebuttal settles it only if it resolves the concern. Keep every unaccounted-for or disputed blocker in the report.
> State the next step. For each remaining finding, keep its reference stable, say whether the next step can proceed, and give the action and evidence that would settle it. For each finding that can proceed, name its receiver and explain why that action suffices.
> A design can go to CODE with a self-contained correction to an already clear decision, such as a stale citation or an untestable clause whose intended rule is clear. A missing, wrong or contradictory decision blocks implementation.
> An implementation can go to delivery with a known self-contained follow-up only if deferral preserves intended behavior, interfaces, explicit acceptance requirements and all required verification. Name the open correction and its check for recording in the PR description or local delivery report.
> Affirm readiness for the named next step only when every remaining finding qualifies. An unclassified or mixed report, a severity label or a falling count cannot establish readiness.
>
> Do not re-run tests or builds whose inputs have not changed since any previous reported run.
> Do not edit files or commit; report findings only.
>
> Consult @specs/map.md for context if needed; verify it remains accurate.
> Consult @specs/meta.md for spec requirements if needed; verify affected specs follow it.
>
> > Original request: <caller-input>
> > Next step: <next-step>
> > Inherited design findings: <design-findings>
> > First implementation commit: <first-implementation-commit>
> > Previous findings: <reviewer-output>
> > Coder output: <coder-output>

Results:
- `hasFindings`: Reviewer completed the inspection with findings and did not establish a safe handoff for every item. This includes a mixed or unclassified verdict, a prior finding left unaccounted for, a disputed blocker, or missing, failed or stale required verification. An inherited design finding without an affirmative check at both commits blocks delivery. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>`, `sourceReviewId: <accepted physical boundary ID>` and `evaluatedRevision: <repository revision>`.
- `readyWithFindings`: Reviewer affirmatively finds the resolved scope otherwise ready for the named next step. Every previous finding is accounted for and every remaining finding explicitly permits the step, with a named receiver, a sufficient action and a check. Intended behavior, interfaces, explicit acceptance requirements and required passing verification are intact. When the step's instruction supplies inherited design findings, Reviewer explicitly checked every item at the first implementation commit and the evaluated revision. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>`, `sourceReviewId: <accepted physical boundary ID>` and `evaluatedRevision: <repository revision>`.
- `noFindings`: Reviewer resolved the requested scope and affirmatively completed the review with no unsettled findings. All previous findings are accounted for and every required check passes on this revision. When the step's instruction supplies inherited design findings, Reviewer explicitly checked every item at the first implementation commit and the evaluated revision. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `evaluatedRevision: <repository revision>`.

### review-10

`review` shall continue through at most three review rounds: the first review [[review-1](#review-1)] and one further round after each of at most two Coder dispositions [[review-3](#review-3)] [[review-4](#review-4)], with Boss interruptions handled as follows:

- On restarting the first round, reset its count to one and clear the prior inference, findings and Coder disposition. Retain the original request and any declaration and inherited design obligations. Use the declared or undeclared first-round state according to the original entry [[review-23](#review-23)].
- On redoing a later round, retain its count, established kind, findings and Coder disposition.

### review-11

`review` shall take the evaluated repository revision only from repository authority, with these bindings on either later findings outcome [[review-3](#review-3)] [[review-4](#review-4)]:

- The matching unchanged receipt supplies `evaluatedRevision`.
- `acceptedPhysicalBoundaryId` supplies the runtime-owned `sourceReviewId`.
- Canonical Reviewer presentation supplies `reviewerOutput`.

### review-12

`review` shall use the repository-effect receipt as the authoritative identity of any review-fix commit [[review-2](#review-2)].

### review-13

`review` shall treat a progress report, status update, or promise of a later result as supporting no review outcome [[review-1](#review-1)] [[review-2](#review-2)] [[review-3](#review-3)] [[review-4](#review-4)].

### review-20

`review` shall let what follows either player's reply depend on no numbering or fixed presentation format of that reply [[review-1](#review-1)] [[review-2](#review-2)] [[review-3](#review-3)] [[review-4](#review-4)]: finding numbers are references within this review only.

### review-14

Reviewer shall read the context information [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)] and follow the corresponding instructions.

### review-21

Where `code` calls `review` for its implementation, `review` shall require passing evidence for every required check on the evaluated revision [[review-6](#review-6)] [[review-11](#review-11)]:

- Reviewer reports missing, failed or stale verification as a finding and carries a pass forward only while the check's definition and repository inputs still match [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)].
- Coder runs checks affected by a fix against inputs matching the review-fix commit, obtains any missing pass and records commands or procedures, results, unchanged passes and any original IR in that commit and the disposition [[review-2](#review-2)].

## Verification

### review-15

While the first review round needs no clarification, when Reviewer reports that the review is complete with no unsettled findings, a `review` run shall:

- prompt Reviewer once with the caller's input relayed [[review-1](#review-1)] [[review-5](#review-5)] [[review-14](#review-14)] and prompt Coder never, including for a design commit identified by DECIDE;
- return the evaluated revision taken from repository authority and the fact that no unsettled findings remain [[review-6](#review-6)] [[review-11](#review-11)].

### review-16

While Reviewer has raised a finding and Coder has answered it with one review-fix commit, when Reviewer reports no unsettled findings, a `review` run shall:

- prompt Coder with Reviewer's findings [[review-2](#review-2)];
- identify the new commit from the repository-effect receipt [[review-12](#review-12)];
- prompt Reviewer again with that commit and Coder's output, over the cumulative committed state [[review-3](#review-3)] [[review-8](#review-8)] [[review-9](#review-9)];
- for CODE, confirm the fix refreshed changed checks, preserved valid passes for unchanged inputs, and retained the original IR association [[review-21](#review-21)];
- return the evaluated repository revision and the fact that no unsettled findings remain [[review-6](#review-6)].

### review-17

While Reviewer has raised a finding, when Coder rejects every finding and makes no commit, a `review` run shall prompt Reviewer again with Coder's output and no latest commit [[review-4](#review-4)].

### review-18

While Reviewer has raised or kept a finding in each of the first two rounds, when Reviewer keeps a blocker or cannot classify every finding in the third round, a `review` run shall:

- prompt Reviewer three times and Coder twice [[review-2](#review-2)] [[review-10](#review-10)];
- end after the third round with the findings unsettled and return Reviewer's findings [[review-7](#review-7)].

### review-19

When a player replies, a `review` run shall treat the reply as follows:

- a reply that is a progress report, a status update, or a promise of a later result supports no review outcome [[review-13](#review-13)];
- replies that differ only in finding numbering or presentation format lead to the same next step [[review-20](#review-20)].

### review-22

While the requested committed scope is ambiguous [[review-8](#review-8)], when Boss answers Reviewer's question, a `review` run shall resume that same round over the clarified scope before reporting findings or completion [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)].

### review-26

When either declared or inferred kind reaches the bound with a ready verdict, the run shall return the full report with that kind, its producing boundary and unchanged revision, having sent earlier findings to Coder [[review-23](#review-23)] [[review-24](#review-24)] [[review-11](#review-11)].

### review-27

When the entry requests independent verification of a design report, a `review` run shall:

- Identify the source checked in its first implementation commit and at the evaluated revision on either clean or ready success [[review-25](#review-25)].
- Prevent either success when the check is missing or a correction is reversed [[review-25](#review-25)].

### review-28

When Boss redoes a later round and then restarts the first round, a `review` run shall keep the kind, findings, Coder disposition and count for the redo, clear the old inference and disposition on restart, and use the original entry's declared or undeclared first-round contract at count one [[review-10](#review-10)] [[review-23](#review-23)].
