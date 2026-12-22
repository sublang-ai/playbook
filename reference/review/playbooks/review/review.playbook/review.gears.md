<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->
# review: Review

## Intent

Assess the requested committed scope against the intent, criteria, required checks and intended use supplied in the request.

Roles:

- Coder
- Reviewer

## External Behavior

### review-5

When direct or nested entry receives an ordinary request with a committed HEAD, `review` shall enter `firstReview` with the complete text as `<caller-input>`. Each round shall review the requested committed scope plus all review-fix commits.

### review-6

When an accepted Reviewer assessment declares `noFindings`, `review` shall finish at the success terminal `done` with verdict `clean`.

### review-7

When the third Reviewer round accepts `readyWithFindings` or `hasFindings`, `review` shall finish at the success terminal `passedWithFindings` with verdict `ready-with-findings` or at the success terminal `unsettled` with verdict `blocked`, respectively. Neither terminal starts another disposition, round or approval wait.

### review-11

When `review` completes an assessment, it shall return exactly `{verdict,evaluatedRevision,reviewerOutput}`. The verdict is `clean`, `ready-with-findings` or `blocked`. The evaluated revision is the full lowercase Git OID observed at HEAD by the matching unchanged receipt. The report is the complete nonblank canonical final Reviewer text. No terminal retains an unfinished generation.

## Internal Behavior

### review-1

When a caller starts a review [[review-5](#review-5)], Captain shall prompt Reviewer:

> Begin the review. Read the commit messages in scope for context and rationale.
>
> Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.
> Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.
> Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.
> Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.
> For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.
> Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.
>
> > Original request: <caller-input>

Results:
- `hasFindings`: Reviewer resolved the scope and reported remaining findings without affirmative evidence that every finding permits the stated use. This includes any blocking finding, missing, failed or stale required check evidence (including a pass on uncommitted inputs), unexplained or disputed findings without resolving evidence, and findings with no stated use. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.
- `readyWithFindings`: Reviewer resolved the scope, accounted for prior findings and affirmed that every remaining finding permits the use stated in the request under its criteria, explaining the action and evidence that would settle each. All required checks have passing evidence at the evaluated revision. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.
- `noFindings`: Reviewer resolved the scope, affirmatively completed the requested assessment and reported no remaining findings. Every prior finding is settled by evidence and every required check has passing evidence at the evaluated revision. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.

### review-2

While the round is the first or second, when Reviewer returns either findings outcome [[review-1](#review-1)] [[review-3](#review-3)] [[review-4](#review-4)], Captain shall prompt Coder:

> Accept or rebut each finding against the request. Rebut any that asks for work beyond it. Fix the root cause of every accepted finding in the simplest reliable way, including other material instances in scope. If fixes keep adding exceptions or patches, replace the design instead. Give concrete evidence for each rebuttal. Keep the resolved scope and every disposition in your report.
> Preserve unrelated existing changes. If a fix requires a decision about Boss's changes, ask one question naming the affected paths and alternatives before acting.
> Rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale required checks on inputs matching the review-fix commit. Reuse passes whose definitions and inputs still match. Record the procedures and results in the disposition and commit message, with any applicable reference from the request.
> For accepted findings, make one new review-fix commit following @specs/packages/git.md. Explain the changes and verification and credit Coder <coder-llm> and Reviewer <reviewer-llm> as contributors.
> If rebutting every finding, leave the repository unchanged and report the supporting evidence.
>
> > Original request: <caller-input>
> > Reviewer findings: <reviewer-output>

Results:
- `committed`: Coder disposed of every finding and made one new review-fix commit. The commit and disposition record the passing results for changed or previously unproved required checks on the fix inputs and any applicable request reference. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <receipt-owned commit identity>`.
- `rejectedAll`: Coder rebutted every finding with evidence, changed nothing and made no commit. Output shall include `coderOutput: <verbatim final text>`.

### review-3

When Coder commits a review fix [[review-2](#review-2)], Captain shall prompt Reviewer:

> Review the cumulative committed scope, paying particular attention to the latest review-fix commit and its message.
>
> Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.
> Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.
> Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.
> Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.
> For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.
> Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.
>
> > Original request: <caller-input>
> > Previous findings: <disposition-findings>
> > Coder output: <coder-output>
> > Latest commit: <latest-commit>

Results:
- `hasFindings`: Reviewer resolved the scope and reported remaining findings without affirmative evidence that every finding permits the stated use. This includes any blocking finding, missing, failed or stale required check evidence (including a pass on uncommitted inputs), unexplained or disputed findings without resolving evidence, and findings with no stated use. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.
- `readyWithFindings`: Reviewer resolved the scope, accounted for prior findings and affirmed that every remaining finding permits the use stated in the request under its criteria, explaining the action and evidence that would settle each. All required checks have passing evidence at the evaluated revision. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.
- `noFindings`: Reviewer resolved the scope, affirmatively completed the requested assessment and reported no remaining findings. Every prior finding is settled by evidence and every required check has passing evidence at the evaluated revision. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.

### review-4

When Coder rebuts all findings without a commit [[review-2](#review-2)], Captain shall prompt Reviewer:

> Review the same committed scope with Coder's rebuttals in view.
>
> Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.
> Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.
> Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.
> Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.
> For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.
> Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.
>
> > Original request: <caller-input>
> > Previous findings: <disposition-findings>
> > Coder output: <coder-output>

Results:
- `hasFindings`: Reviewer resolved the scope and reported remaining findings without affirmative evidence that every finding permits the stated use. This includes any blocking finding, missing, failed or stale required check evidence (including a pass on uncommitted inputs), unexplained or disputed findings without resolving evidence, and findings with no stated use. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.
- `readyWithFindings`: Reviewer resolved the scope, accounted for prior findings and affirmed that every remaining finding permits the use stated in the request under its criteria, explaining the action and evidence that would settle each. All required checks have passing evidence at the evaluated revision. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.
- `noFindings`: Reviewer resolved the scope, affirmatively completed the requested assessment and reported no remaining findings. Every prior finding is settled by evidence and every required check has passing evidence at the evaluated revision. The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.

### review-10

While a review is active, each accepted Coder disposition shall retain the exact `<reviewer-output>` Coder received as `<disposition-findings>` and advance one round. Restarting the first round on Boss interruption resets its count to one and clears previous round data while keeping the request. Redoing a later Reviewer round retains its number and preceding disposition with the findings Coder received. Reentering the Coder step requires findings from the current Reviewer round.

### review-12

When a governed outcome is proposed in a Reviewer state, the Judge shall select the guard alone. Reconciliation shall supply canonical `reviewerOutput` and receipt-owned `evaluatedRevision` for completed assessments, and the presentation question for `needsBossReply`. Every Reviewer outcome, including a separately governed answer continuation, shall require an unchanged receipt. A question parks at `awaitBossReply` and a matching answer resumes the same state.

### review-13

When Coder's disposition is reconciled, `committed` shall take the canonical `coderOutput` and receipt-owned `latestCommit` from a matching one-descendant-commit receipt, and `rejectedAll` shall require unchanged and take canonical `coderOutput`. The `needsBossReply` outcome shall present the question from a deferred operation, parking at `awaitBossReply` and resuming the same state only with a matching answer at its exact checkpoint.

## Verification

### review-15

When a review completes, conformance shall verify the three exact terminal outputs [[review-6](#review-6)] [[review-7](#review-7)] [[review-11](#review-11)], the bound and all before-bound dispositions [[review-2](#review-2)] [[review-10](#review-10)], identical direct and nested requests [[review-5](#review-5)], and receipt ownership through interruption and Boss replies [[review-12](#review-12)] [[review-13](#review-13)].
