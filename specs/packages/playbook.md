<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# playbook: Compiled Workflow Conformance

## Intent

This package specifies agreement among the maintained CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT sources, their local roles, GEARS and FSM artifacts, and compiled workflow behavior.

## External Behavior

### Source and artifact agreement

#### playbook-1

Where a maintained workflow source declares an opening `Roles:` list, delegated-role instructions, nested playbook calls, acting-result contracts, or workflow outcomes, its compiled GEARS shall be a spec package under [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md) that preserves the exact unique role list and every instruction, contract, and outcome in source order and states each workflow outcome as a requirement item; the compiled FSM and runtime shall implement every preserved outcome.
The compiled GEARS shall carry exactly the respective ordered action items `code-1` through `code-3`, `review-1` through `review-4`, `decide-1` through `decide-4`, `dev-1` through `dev-6`, `branch-1`, PR's sequence (`pr-1`, `pr-42`, `pr-2`, `pr-40`, `pr-3` through `pr-7`), or `inspect-1`.
Each FSM state that invokes an actor shall cite its action item through `sourceItem`, matching the item ID without regard to ASCII letter case.
Boss and Captain shall remain fixed actors outside `Roles:`, and the source and GEARS shall declare no role alias.
The registry manifest's `requiredRoleIds` under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] shall equal the canonical lowercase local ids derived from that exact `Roles:` list, and source roles that collide after canonicalization shall reject.
The FSM artifact shall export and the registry manifest's `concurrentRoleSets` under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] shall declare the same canonical role-id arrays derived in source order from the GEARS parallel groups: CODE, REVIEW, DEV, BRANCH, PR, and INSPECT shall declare none, and DECIDE shall declare exactly `[['coder', 'reviewer']]`.
Each maintained registry's repository entry declaration shall agree with the packaged state and mode table [[playbook-cli-109](playbook-cli.md#playbook-cli-109)] and name only sequential governed player states in its own FSM.
The shipped PR and DEV artifacts shall carry the delivery annotations on their specified existing arms and call sites [[delivered-runs-6](delivered-runs.md#delivered-runs-6)], including after regeneration; these annotations add no Source or GEARS action.
Each maintained artifact, registry, and authored or generated runtime sibling shall declare artifact schema `3` and keep its compatibility declaration, delegated-player state/result topology, and authority metadata mutually exact by declaring every delegated-player state, outcome payload field, and repository disposition under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)].

#### playbook-2

Where a delegated-role FSM state cites a GEARS action item through `sourceItem` [[playbook-1](#playbook-1)], its authored prompt body shall equal that item's blockquote body verbatim, including fenced instruction text, quoted relay fragments, and placeholder tokens.

#### playbook-3

Where a delegated-role FSM state cites a GEARS action item [[playbook-1](#playbook-1)], its `input.role` and `meta.playbook.role` shall equal the canonical local id of the `Coder`, `Reviewer`, `Analyst`, or `Inspector` role under which that item is declared — `coder` for BRANCH's branch preparation and PR's publication and check diagnosis and `inspector` for INSPECT — and the compiled state metadata shall define no host-binding or player-id field.

#### playbook-4

Where a workflow FSM declares an ordered transition arm, the arm shall be reachable by an input and context that satisfy its guard and falsify every earlier arm under XState first-match semantics.

### Prompt composition

#### playbook-5

Where a compiled prompt combines authored instruction blocks and relayed runtime values, the composer shall retain their source order, preserve each quoted relay value as a blockquote with its purpose labeled, and keep a literal quote marker that the source authors outside a substituted value.

#### playbook-6

Where a compiled prompt contains a Source-declared runtime-value placeholder token, the compiler shall bind it to its authorized runtime value according to these cases:

| Case | FSM contract | Composer authority |
| --- | --- | --- |
| Ordinary Source value placeholder | Typed actor-input field backed by typed machine context, using the canonical kebab-token-to-camel-field mapping unless the compiler contract declares an explicit exception. | Substitute exactly that actor-input field. |
| Source-declared local-role prompt-identity placeholder | Preserve the literal token in the FSM prompt without an identity-value field in machine input, options, context, or actor input, whether required or optional. | Resolve only through the invocation-scoped `promptIdentity(roleId)` lookup for the declared local role identified by Source under [[playbook-runtime-15](playbook-runtime.md#playbook-runtime-15)]. |

#### playbook-16

Every REVIEW prompt that invokes Reviewer shall forbid Reviewer from editing files or committing and shall instruct Reviewer to review committed work and report findings only.

#### playbook-18

Where a REVIEW prompt asks Reviewer to assess affected specs, the prompt shall require checks for correctness and coherence, appropriate behavioral scope, minimality, organization, `specs/map.md` accuracy, and `specs/meta.md` conformance without naming a retired spec layout.

#### playbook-52

Every DEV prompt that invokes Analyst shall require a reply selecting work to give the chosen development path and a planning note of at most ten lines stating why — the decisions and spec items that settle the work, or the open point a decision must settle — carrying the scope, delivery destination or reason for local work, and any fact from a named issue that the called playbooks need, and shall leave design, proposals, implementation instructions and file-level findings to the called playbooks.
The prompt shall bound Analyst's reading of the specs and the repository to what the routing choice requires.
The prompt shall permit one short question only when Boss's answer determines the workflow path, intended delivery destination, authorized scope of commits for delivery, or whether Boss wants repository work.
The question shall state the alternatives and any obstacle that makes the choice necessary.
The prompt shall require a reply that chooses a path to ask nothing and a reply that asks Boss to choose no path, leaving choices within the selected path to the called playbooks.

### Workflow behavior

#### playbook-65

When a maintained SDLC workflow starts with pre-existing changes, it shall proceed with those changes present, preserving unrelated entries and using task-required changes as Boss's context under [[playbook-runtime-94](playbook-runtime.md#playbook-runtime-94)] ([DR-062](../decisions/062-pre-existing-changes-are-context.md)).
Where preserving that work leaves a genuine choice about scope, the workflow shall ask Boss one question naming the affected paths and the alternatives before acting on them [[playbook-12](#playbook-12)].

#### playbook-20

When CODE receives a coding request, CODE shall run its first phase as a direct implementation, a new-IR phase, or an existing IR's next unfinished task, continue from a new-IR or nonfinal IR-task phase to the next unfinished IR-task phase with no review between phases, obtain and retain from each qualifying repository receipt the exact Coder commit of every phase in order under [[playbook-32](#playbook-32)], and call REVIEW once after the direct phase or the final IR task for an implementation review whose next step is delivery [[playbook-68](#playbook-68)], with the original intent, the review scope naming every retained commit oldest first with the resulting repository state, the final phase's Coder output, and for an IR its number ([DR-102](../decisions/102-code-reviews-the-intent-once.md)):

- With DEV's requirement to use an IR [[playbook-38](#playbook-38)], a new change starts with a new-IR phase even for one task, and work continuing an identified IR starts at its next unfinished task.
- Without that requirement, a new change is direct where it can be completed well in one commit and starts with a new-IR phase otherwise.
- Documentation or status maintenance that implements no identified unfinished IR task is a new change even when it refers to a completed IR, with no invented or reopened task in the referenced IR and no owner acceptance inferred beyond the caller's request.
- The later IR-task prompt states that the intent's earlier phases await the one REVIEW that follows its final task, so Coder asks Boss for no review of them.
- The review scope renders the receipt-owned commit identifiers as comma-separated text in oldest-first order, including when a retained context predates its derived formatted text.
- Inherited design findings extend the phases and the success results below under [[playbook-67](#playbook-67)].
- A canonical clean REVIEW success [[playbook-26](#playbook-26)] terminates CODE with `{status:'complete',lastCodeCommit,finalEvaluatedRevision,allReviewsPassed:true}`.
- A conditional REVIEW success accepted under [[playbook-24](#playbook-24)] terminates CODE with `{status:'ready-with-findings',lastCodeCommit,finalEvaluatedRevision,sourceReviewId,reviewerOutput}`. CODE takes the report fields from the invoked REVIEW's validated result [[playbook-24](#playbook-24)].
- Both successes take `lastCodeCommit` only from the last CODE-owned phase receipt and `finalEvaluatedRevision` only from the final REVIEW result.

#### playbook-67

When CODE receives a validated design report [[playbook-68](#playbook-68)], CODE shall retain that report through implementation and its one independent REVIEW ([DR-118](../decisions/118-review-at-the-round-bound.md)):

- When creating an IR, record every obligation in it and assign settlement to its first implementation task. For an existing IR, settle them in the next unfinished task. For direct CODE, settle them in the direct phase [[playbook-20](#playbook-20)].
- Before completing that task, Coder accounts for every finding in its commit, locating the correction or the evidence that the stated condition already holds.
- On the first accepted implementation phase (`directCommit`, `moreTasks` or `finalTask`, excluding the IR-creation `irCommit`), CODE retains its receipt-owned `latestCommit` as `firstImplementationCommit` across later tasks and resumption [[playbook-32](#playbook-32)]. It hands REVIEW the original report and this commit using `verify-design` [[playbook-68](#playbook-68)].
- Before approving, Reviewer compares every item in that report to its recorded disposition in the first implementation commit and to the contents of the final evaluated revision. Only an affirmative check of the whole report permits a success guard in this mode. Missing or reversed corrections block approval and cannot become implementation follow-ups [[playbook-21](#playbook-21)].
- In this mode alone, either REVIEW success appends `verifiedDesign:{sourceReviewId,designRevision,firstImplementationCommit}`, copied from the validated incoming design report and phase pin after that check [[playbook-26](#playbook-26)]. CODE accepts either REVIEW success only with an exact match to its retained values and returns the same witness. A caller that supplied the design report accepts either CODE success only with the matching report identity and design revision and a valid first implementation commit. CODE’s `finalEvaluatedRevision` identifies the final checked revision.

#### playbook-68

When CODE, REVIEW, or PR receives a request, the compiled caller and receiver shall use the following review handoff protocol on the typed nested entry [[compiler-nested-calls-5](compiler-nested-calls.md#compiler-nested-calls-5)]:

A framed call starts with `SDLC-Review/1 `, including the trailing space, followed by one single-line JSON object, one LF, and the exact ordinary request.

| Exact object shape | Sender, receiver and meaning |
| --- | --- |
| `{kind:'review-design'}` | DECIDE calls REVIEW with its receipt-owned design scope [[playbook-22](#playbook-22)]. The review kind is design and the next step is CODE's first implementation task. |
| `{kind:'review-implementation'}` | CODE calls its one independent REVIEW with its receipt-owned implementation scope [[playbook-20](#playbook-20)] when it has no inherited design obligations. The review kind is implementation and the next step is delivery. |
| `{kind:'verify-design',report,firstImplementationCommit}` | CODE calls its one independent REVIEW with the original accepted design report and its first actual implementation phase's receipt-owned commit [[playbook-67](#playbook-67)]. The review kind is implementation and the next step is delivery, which requires the independent check of the inherited design obligations. |
| `{kind:'design',report}` | DEV calls CODE with the design report from its accepted conditional DECIDE success [[playbook-22](#playbook-22)] [[playbook-38](#playbook-38)]. |
| `{kind:'implementation',report}` | DEV calls PR with the implementation report from its accepted conditional CODE success [[playbook-20](#playbook-20)] [[playbook-38](#playbook-38)]. |
| `{kind:'literal'}` | An ordinary nested caller to CODE, REVIEW or PR escapes an otherwise unframed request starting with `SDLC-Review/`, preserving it as ordinary text. |

- `report` has exactly `{sourceReviewId,evaluatedRevision,reviewerOutput}`. `sourceReviewId` is the runtime-owned UUID of the accepted terminal Reviewer effect boundary [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)] [[playbook-34](#playbook-34)]. For `design`, take the receipt-proven `evaluatedRevision` [[playbook-26](#playbook-26)] from the conditional DECIDE result’s `evaluatedRevision` and carry it unchanged in `verify-design`. For `implementation`, take it from the conditional CODE result’s `finalEvaluatedRevision`. That revision and `firstImplementationCommit` are full strings of 40 or 64 lowercase hexadecimal digits. `reviewerOutput` is nonblank canonical Reviewer presentation [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)], carried verbatim.
- The maintained caller shall emit the header from those accepted structured values [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)] and stop before invoking the child if a required header cannot be produced with the applicable report, scope and receipt pins. A normal nested call whose text lacks the reserved `SDLC-Review/` prefix takes the ordinary route.
- The receiver shall decode a leading reserved header once before reading quotes, reject an unsupported version, malformed or inapplicable variant, or disagreement with a revision or commit pin already supplied as typed entry data before any acting call or publication, and keep the ordinary request, typed context and report text separate. The independent review checks the design and implementation evidence under [[playbook-67](#playbook-67)], and the PR opening step checks scope and candidate revision under [[playbook-44](#playbook-44)].
- The receiver treats every marker in the decoded request or report as data and renders the report from its text field alone. REVIEW uses the variant's declared review kind and next step under [[playbook-34](#playbook-34)].
- A direct entry shall preserve its full text as the ordinary request, including an apparent header, and import no typed review kind or obligations [[compiler-nested-calls-5](compiler-nested-calls.md#compiler-nested-calls-5)]. A standalone request requires no internal review identifier or durable report lookup.

#### playbook-63

When CODE receives a coding request, CODE shall require Coder to define and complete implementation verification as follows ([DR-116](../decisions/116-end-to-end-development.md)):

- A new IR names the required checks in its Verification section as runnable commands or reproducible procedures.
- In the final IR task, Coder executes every test named in the IR's Verification, including tests described as procedures or assertions. An owner decision or later delivery milestone recorded there stays pending until it occurs.
- In the direct phase, Coder executes the applicable checks or explains why the change has none.
- For PR's CI repair [[playbook-46](#playbook-46)], Coder also executes the original change's relayed checks and retains any original IR reference in the verification record, without reopening the completed IR or creating a repair IR for work that fits a direct phase [[playbook-20](#playbook-20)].
- For a direct phase or final IR task, Coder fixes failures and establishes a passing result for every required check before completing the phase, counting only executions whose repository inputs match the phase commit and excluding any uncommitted content that would affect the result.
- The phase commit and final Coder output relayed to REVIEW [[playbook-20](#playbook-20)] record the executed commands or procedures and their results, and the final IR task's commit identifies the IR unambiguously at that revision.

#### playbook-24

When REVIEW returns an authored abort or failure, or a terminal result that does not establish either success defined by [[playbook-20](#playbook-20)], CODE shall start no later phase and shall terminate with the failure and the exact last CODE-owned commit.
CODE shall accept the correlated REVIEW output only if it has the applicable exact success shape [[playbook-67](#playbook-67)], a valid receipt-proven revision, and for conditional success an implementation-kind report with a valid source ID and nonblank text [[playbook-26](#playbook-26)].
When the nested REVIEW call fails outside that authored result contract, CODE shall park as failed and retain the control-plane error.

#### playbook-21

When REVIEW receives its caller's intent, scope and context and host entry confirms a committed HEAD [[playbook-cli-109](playbook-cli.md#playbook-cli-109)], REVIEW shall have Reviewer use Git history to identify the commits or committed changes the caller requested before evaluating them.
When that evidence leaves the requested scope unresolved, REVIEW shall have Reviewer ask one question identifying the ambiguity before reporting findings or completion, and resume that same round with Boss's answer [[playbook-12](#playbook-12)] [[playbook-34](#playbook-34)].
REVIEW shall have Reviewer evaluate the cumulative committed scope against the original intent and explicitly classify each remaining finding for the named next step on every round ([DR-118](../decisions/118-review-at-the-round-bound.md)):

- For each finding, Reviewer gives a reference that stays stable across the review, states whether the next step can proceed with the finding open, and identifies the action and evidence that would settle it. For a finding that permits proceeding, Reviewer names the receiver and explains why the proposed action suffices.
- Reviewer checks Coder's disposition against each finding in the preceding report. A fix or evidenced rebuttal can settle it. Every finding that still lacks a disposition or whose concern remains must appear in the verdict. Repetition of a rebuttal cannot clear a blocker.
- For design scope, Reviewer may assign CODE a self-contained correction implementing an already clear decision and specify how CODE proves that correction. Standalone DECIDE or REVIEW may report such an obligation as open for future CODE without scheduling it.
- For implementation scope, Reviewer may hand on a self-contained correction whose remedy is known and whose deferral leaves intended behavior, interfaces, explicit acceptance requirements and required verification intact. A stale cross-reference can qualify where the rule it points to is already correctly specified and implemented. The report states what remains to fix and how to check it, in wording suitable for the authorized delivery audience. A change required for intended behavior, interfaces or explicit acceptance requirements blocks delivery, as do an unresolved decision, missing required verification or an unverified inherited design correction [[playbook-64](#playbook-64)] [[playbook-67](#playbook-67)].
- The same criteria apply on each round. REVIEW's own instructions to Reviewer omit the round count and bound. A progress report, status update, or promise of a later result supports no review outcome.

REVIEW shall give each Reviewer and Coder the complete ordinary request and the applicable next step and obligations from the decoded entry [[playbook-68](#playbook-68)].
Before the bound [[playbook-62](#playbook-62)], REVIEW shall send every finding to Coder for disposition by one review-fix commit or an all-rejected rebuttal without a commit.
The next receipt-validated Reviewer round shall receive the preceding findings, Coder's disposition and the receipt-derived identity of any review-fix commit [[playbook-34](#playbook-34)].

#### playbook-64

Where REVIEW is CODE's single review [[playbook-20](#playbook-20)], REVIEW shall carry CODE's verification requirements and results [[playbook-63](#playbook-63)] through every round and require passing verification on the successful round's receipt-proven evaluated revision [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)]:

- When a review fix changes a check's definition or inputs, Coder reruns the check with inputs matching the review-fix commit, resolves failures, and records the execution and result in that commit and relayed disposition, retaining the association with any original IR.
- REVIEW may carry an earlier passing result forward only if the check and its inputs are unchanged.
- Reviewer classifies missing, failed, or stale required verification as blocking under [[playbook-21](#playbook-21)].

#### playbook-26

When Reviewer affirmatively reports the requested review complete with no unsettled findings, REVIEW shall enter `done` and return `{noUnsettledFindings:true,evaluatedRevision}`, taking the evaluated revision from the matching unchanged receipt [DR-045](../decisions/045-unchanged-receipt-revision-authority.md).
When REVIEW passes with findings at the bound [[playbook-62](#playbook-62)], it shall enter `passedWithFindings` and return `{status:'ready-with-findings',reviewKind,sourceReviewId,evaluatedRevision,reviewerOutput}` with the complete canonical report, its source boundary and evaluated revision [[playbook-34](#playbook-34)].
The inherited-design result extension is defined by [[playbook-67](#playbook-67)].

#### playbook-62

Where REVIEW evaluates a scope, REVIEW shall run at most three Reviewer rounds, the first review and one after each of at most two Coder dispositions, counting review-fix commits and all-rejected rebuttals alike ([DR-102](../decisions/102-code-reviews-the-intent-once.md), [DR-118](../decisions/118-review-at-the-round-bound.md)):

- A Boss interruption that restarts the first review resets the round count to one and restores only the caller’s declaration, if any. Redoing a later round preserves its count and review kind.
- Before the bound, every report with findings proceeds to Coder for disposition [[playbook-21](#playbook-21)]. A clean completion can end any round [[playbook-26](#playbook-26)].
- At the third round with findings, when Reviewer affirmatively establishes the scope is otherwise ready for the named next step and every finding explicitly permits that step with the applicable receiver and settlement check [[playbook-21](#playbook-21)], REVIEW passes with findings [[playbook-26](#playbook-26)].
- Every other third-round report establishing that findings remain, including mixed or unclassified findings, enters `unsettled` with `{noUnsettledFindings:false,sourceReviewId,reviewerOutput,evaluatedRevision}` from that round [[playbook-34](#playbook-34)]. Readers accept historical failures without a source ID or evaluated revision. Those failures supply no new report evidence without a matched producing boundary.
- A terminal report with findings starts no further disposition, fourth round, or Boss wait to settle the findings.

#### playbook-22

When DECIDE receives a topic, DECIDE shall request independent Coder and Reviewer proposals concurrently under [[playbook-36](#playbook-36)], reveal neither proposal before both proposal outcomes are receipt-validated complete proposals, then have Coder synthesize both proposals into one DECIDE-owned commit whose identity a qualifying repository receipt proves, invoke REVIEW for a design review whose next step is CODE's first implementation task [[playbook-68](#playbook-68)], with the original intent, the review scope naming that exact commit, Coder's independent proposal, and the Coder output, and accept either canonical REVIEW success for that scope and its receipt-proven evaluated revision ([DR-118](../decisions/118-review-at-the-round-bound.md)):

- For a clean REVIEW [[playbook-26](#playbook-26)], DECIDE terminates successfully with `{ decideCommit, evaluatedRevision, noUnsettledFindings: true }`.
- For conditional success accepted under [[playbook-25](#playbook-25)], DECIDE returns `{status:'ready-with-findings',decideCommit,evaluatedRevision,sourceReviewId,reviewerOutput}`, preserving the complete design report and its identity.
- Both successes take `decideCommit` only from the DECIDE-owned receipt and `evaluatedRevision` only from REVIEW's result.

#### playbook-25

When REVIEW returns an authored abort or failure, or a terminal result that does not establish either success defined by [[playbook-22](#playbook-22)], DECIDE shall terminate with the failure and the exact last DECIDE-owned commit.
DECIDE shall accept conditional success only from its pending REVIEW call as correlated by the shared nested-call bridge [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)], with the declared design kind, valid source ID, exact evaluated revision and nonblank report [[playbook-26](#playbook-26)].
When the nested REVIEW call fails outside that authored result contract, DECIDE shall park as failed and retain the control-plane error.

#### playbook-38

When DEV receives a development request, DEV shall relay it with relevant discussion and run results to Analyst and accept only an affirmatively supported outcome under [[playbook-39](#playbook-39)].
The Analyst shall choose one of the following outcomes using that input, any named issue and its comments, and the repository facts needed for that choice ([DR-116](../decisions/116-end-to-end-development.md)):

- **Needs Boss reply.** Ask one question under [[playbook-52](#playbook-52)] when a routing choice remains unresolved. If a configured remote cannot support delivery as requested, identify the obstacle and ask for the routing choice that remains.
- **Discussion complete.** After a Boss reply settling that no work is wanted, complete without a child call or repository change.
- **Code or decide then code.** Use a plain path only when Boss asks for local work or there is no remote. Choose DECIDE when the work depends on an open or contradicted design decision. Otherwise choose CODE.
- **Code via pull request or decide then code via pull request.** Apply the same design choice when the repository has a remote and Boss has authorized development without limiting delivery to local work. The PR path creates a delivery branch, opens or reuses its matching PR and merges on green. Ask one route question before branching if a requested existing PR or a hold on merging conflicts with that path. No issue or separate request to publish is required. Resolve the GitHub destination and default base read-only. A missing base, unavailable access or unsupported remote is an obstacle to resolve. If branching at the current commit would publish pre-existing commits outside the requested scope, identify them and ask whether to include them or choose a different route.

DEV shall carry out the selected path itself without returning to the session Captain for another routing decision:

- On a PR path, first call BRANCH with the request, relevant discussion and verbatim planning result carrying the intended destination, and wait for canonical BRANCH success before calling CODE or DECIDE.
- On either path, call DECIDE only if selected, with the request, relevant discussion and verbatim planning result. On canonical DECIDE success, give CODE the decision commit and evaluated revision. On conditional success also send the complete design report in the `design` header [[playbook-68](#playbook-68)] and apply the receiving caller's result check [[playbook-67](#playbook-67)]. DECIDE owns review of the design.
- Call CODE with the request, relevant discussion, verbatim planning result and an explicit instruction to create or continue an IR for this change, including a one-task change [[playbook-20](#playbook-20)].
- After CODE has verified and reviewed the change [[playbook-63](#playbook-63)] [[playbook-64](#playbook-64)], return its canonical success on the local path. A local implementation follow-up is recorded in the settled Boss reply [[playbook-captain-105](playbook-captain.md#playbook-captain-105)].
- On the PR path, pass the request, discussion, planning result, BRANCH summary, branch and base, and the successful CODE review with its last commit and evaluated revision. Include the design commit and reviewed revision when DECIDE ran. Only a conditional CODE success supplies the `implementation` report for publication [[playbook-68](#playbook-68)] [[playbook-44](#playbook-44)]. Complete with PR's canonical success.
- Take the summary and child-proven identities solely from the respective children's canonical structured results.
- An authored child abort, failure or insufficient success stops the path and relays that result. A child failure outside its authored contract parks DEV with its control-plane error.

#### playbook-43

When BRANCH receives a development request, BRANCH shall enter through the host's `existing-work` prerequisite for the current commit [[playbook-cli-109](playbook-cli.md#playbook-cli-109)], then relay the complete request to Coder in one governed call and accept only an affirmatively supported outcome among branched, refused, and needs Boss reply [DR-116](../decisions/116-end-to-end-development.md):

- Coder shall require `gh` authenticated for the repository's GitHub remote and confirm that the remote's GitHub repository and default base match any intended destination relayed in the planning result or supplied in a direct request. Coder shall then read the named issue with its comments and create and check out `issue-N-short-kebab-slug` — or a short kebab-case slug of an issue-less request — at the current commit, preserving all staged, unstaged, and untracked work without pulling, resetting, stashing, or moving to another commit.
- For branched, BRANCH terminates successfully with the exact branch name and issue summary from Coder's result and the exact base revision from the matching `unchanged` receipt's observed HEAD [[playbook-49](#playbook-49)].
- For refused — including an unauthenticated `gh`, a destination mismatch, an issue that does not exist or cannot be read, or a local or remote branch-name collision — BRANCH terminates with Coder's complete report and its reason, having created nothing.
- For needs Boss reply, Coder asks about ambiguity in the destination, issue, or work named by the request before creating anything [[playbook-12](#playbook-12)].
- the absence of a reported obstacle supports no outcome, and no outcome depends on a fixed presentation format of Coder's reply.

#### playbook-44

When PR receives a delivery request, PR shall enter through the host's committed-HEAD prerequisite [[playbook-cli-109](playbook-cli.md#playbook-cli-109)], then relay the complete ordinary request and applicable delivery context to Coder, including any supplied issue summary, branch, base revision, last `code`-owned commit, exact final evaluated revision, and intended destination, in one governed call and accept only an affirmatively supported outcome among opened, not published, and needs Boss reply, with the local HEAD, index, and worktree preserved [DR-116](../decisions/116-end-to-end-development.md):

- Coder shall identify the attached non-default branch and its full HEAD OID. On direct entry these are the candidate branch and revision. Each supplied branch, revision, remote repository and default base must match. Supplied base and last `code`-owned commits must occur on the candidate's ancestry in that order. Without an explicit base revision, use the merge base with the intended default branch to identify the proposed changes.
- Coder shall check any open pull request for the delivery branch before pushing. If its repository, head branch, or base differs from the intended destination, Coder shall refuse publication before pushing.
- Coder shall resolve `mergePolicy` before pushing or opening anything, using a method required by Boss, by the target repository, or by both in agreement. If neither source requires a method, use `repository` and leave the choice to the base rules at merge time [[playbook-47](#playbook-47)]. Coder shall check any fixed method against the target's current GitHub rules.
- Before publication, Coder shall ask for a supported remote when either effective fetch or push URL cannot be validated by the repair and cleanup steps. Both accept HTTPS without user information, ssh://git@host/owner/repo, or git@host:owner/repo with the literal pinned host and optional .git suffix. Caller-relayed canonical review results establish the corresponding independent reviews.
- Before publication, Coder shall confirm independent review and recorded passing verification for the proposed scope at that exact OID, including fresh evidence for inputs changed by review fixes [[playbook-63](#playbook-63)] [[playbook-64](#playbook-64)]. Direct entry requires the same evidence. Coder shall push that OID to the delivery branch ref on the selected remote by ordinary non-force push and set its upstream.
- A nested CODE handoff supplies the sole pending implementation report at opening [[playbook-68](#playbook-68)]. PR shall require its scope and evaluated revision to match the candidate before pushing. Direct PR entry uses the independent review and passing verification required above, including a qualified review with follow-ups. It imports no earlier report and claims no PR recording for one.
- If the delivery branch has no open pull request, Coder shall open one against that base with a title naming the change and a body summarizing the committed change from the base revision through the evaluated revision, the verification the commits report, and a closing reference to the identified issue, qualified with its owner and repository for a cross-repository issue. Only the recording step may publish the pending CODE report [[playbook-45](#playbook-45)].
- For opened, Coder shall confirm on GitHub the PR's number, URL, base repository and branch, and that its head repository, branch and OID match the publication. Coder shall report the confirmed delivery identities, resolved merge policy, and the original verification evidence required by [[playbook-46](#playbook-46)]. PR shall accept the pins under [[playbook-49](#playbook-49)] and route through follow-up recording when a report is pending, otherwise directly to the first check wait [[playbook-45](#playbook-45)].
- For not published — including a mismatched checkout or destination, an unresolved or mismatched supplied revision, missing or stale review or verification, a rejected push, or a PR that cannot be opened or confirmed — PR terminates with Coder's complete report and its reason, opening nothing further.
- For needs Boss reply, Coder asks one question before pushing or opening anything when the issue, branch or target is unresolved, Boss and repository requirements disagree, or GitHub's current rules prevent the required method. The question names the choice or conflict and available alternatives [[playbook-12](#playbook-12)].
- no outcome depends on a fixed presentation format of Coder's reply.

#### playbook-45

Where PR records a CODE follow-up, waits for checks, publishes a fix, waits for the new head's checks, merges, or updates the local default branch, the maintained artifact shall compile that action into one `script` state running exactly one static POSIX command in the repository with exit-status-based routing and no player, judge, adjudication, or governance boundary [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)]:

| Item | Step | Exit zero establishes | Exit nonzero routes |
| --- | --- | --- | --- |
| `pr-42` | record a CODE follow-up | the body of the exact open pull request at the published head contains the pending report attributed to its evaluated revision | follow-up unrecorded [[playbook-48](#playbook-48)] |
| `pr-2` | check wait | checks passed for the current published head | diagnose the check wait under [[playbook-46](#playbook-46)] |
| `pr-4` | fix publication | the pinned pull request now has the exact newly evaluated head | fix not published [[playbook-46](#playbook-46)] |
| `pr-5` | check wait after fix publication | checks passed for the newly published head | diagnose the check wait under [[playbook-46](#playbook-46)] |
| `pr-6` | merge and observe acceptance | GitHub confirms `MERGED` for the pinned pull request and exact checked head [[playbook-47](#playbook-47)] | merge unconfirmed [[playbook-47](#playbook-47)] |
| `pr-7` | safe local update and cleanup | the local default branch was updated to include the merge | local default not updated [[playbook-47](#playbook-47)] |

- The maintained PR compile shall run `optimize` to produce the recording step's zero-exit confirmation [[compiler-optimization-4](compiler-optimization.md#compiler-optimization-4)]. The optimized GEARS shall carry `Captain shall run:` in exactly `pr-42`, `pr-2`, `pr-4`, `pr-5`, `pr-6`, and `pr-7` and carry no `## Optimizations` section [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md).
- Each step shall take its delivery identities and merge policy from the accepted `opened` arm [[playbook-49](#playbook-49)], using the current published head after a confirmed repair [[playbook-46](#playbook-46)]. It shall bind only required values as inert single-quoted shell literals, pass them as data and refuse missing or invalid values. Script output remains telemetry and does not enter machine context or a prompt [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)].
- After accepted opening [[playbook-49](#playbook-49)] or a confirmed repair push [[playbook-46](#playbook-46)], enter the single shared `recordFollowUp` state only for a pending CODE report and retain whether the next check wait is initial or post-repair. With no pending report, go directly to that check wait.
- On entry or retry without a saved result [[recovery-3](recovery.md#recovery-3)], the recording script shall first confirm the open PR's pinned number, URL, base repository and branch, head repository and branch, and published head, and read its actual body. If the exact pending report with its evaluated revision attribution is absent, append it verbatim as inert data while preserving the existing body. Read back the actual body under the same pins and accept only if the revision attribution and exact report bytes are present. An already present report is confirmed without a duplicate edit. Earlier body text is preserved without requiring revalidation of earlier reports.
- For `pr-42`, the compiled script invocation declares a zero-exit confirmation from the same pending report and publication pins used by the command [[playbook-runtime-116](playbook-runtime.md#playbook-runtime-116)]. Require the report's evaluated revision to equal the published head before editing the body. Consume and clear the pending report on the acknowledged successful result, including its replay, before entering the check wait. Failure stops before the wait.
- Each check wait shall observe only check results for the pinned pull request and exact published head and require the repository, branch, base, and head still to match before accepting success. Six consecutive successful rollups ten seconds apart that cannot establish the requirements cause diagnosis on the sixth observation. An absence of checks counts as passed only with six authoritative observations of no checks ten seconds apart and confirmation that no required check is outstanding.
- Fix publication shall validate the effective push URL using the supported URL forms checked at opening [[playbook-44](#playbook-44)].
- On entry and on retry without a saved result [[recovery-3](recovery.md#recovery-3)], fix publication shall require the candidate's canonical CODE success and strict descent from the prior published head [[playbook-46](#playbook-46)], then confirm the pinned open PR's number, URL, base repository and branch, head repository and branch, head OID, and remote head ref before any push:
  - When the PR and its remote head ref already show the candidate, confirm the push without repeating it.
  - When the remote head ref shows the candidate and the PR still shows the prior head, wait for PR confirmation without pushing.
  - When both show the prior head, verify the local delivery branch is checked out at the candidate and the push destination is the pinned repository, then push the exact candidate to the pinned branch by ordinary non-force push and wait for confirmation.
  - If the push acknowledgement is lost, observe the remote before settling. In each confirmation wait, accept only the candidate on the exact open PR and its remote head ref, with at most twelve queries five seconds apart.
  - An invalid candidate, identity mismatch, unexpected head, ambiguous observation, rejected push, or unconfirmed push exits nonzero without starting follow-up recording or a check wait.

#### playbook-46

When either check wait exits nonzero, PR shall ask Coder in the `unchanged`-governed diagnosis action `pr-40` [[playbook-49](#playbook-49)] to examine GitHub evidence for the pinned pull request and exact published head, the matching local checkout, and prior repair attempts on that pull request, then act on the affirmatively supported diagnosis [DR-116](../decisions/116-end-to-end-development.md):

- For actionable, Coder identifies the failing check, the repository cause and a remedy supported by current evidence that prior attempts have not exhausted. PR calls nested `code` only while the delivery pins still match and retains the diagnosis, remedy and resulting revision in the repair history used by later diagnoses.
- For `waitAgain`, Coder reports evidence of pending same-head checks or a cleared transient cause. PR records the OID in machine context before repeating the wait once. On a further `waitAgain` for that OID, including after restore, PR routes directly to checks failed with that report [[playbook-49](#playbook-49)].
- For blocked, Coder names the failing check where known and explains the external blocker, missing or mismatched evidence, or absence of a new remedy after a failed repair or an exhausted wait. PR terminates as checks failed with that report and leaves the pull request open.
- Each coding request shall relay the original request, diagnosis, pull request, branch, exact published revision under check, and prior repair attempts. It shall retain the original evaluated OID and verification evidence accepted at opening, including the record from the last `code`-owned commit when supplied and the original IR's identity and Verification obligations when applicable [[playbook-63](#playbook-63)] [[playbook-44](#playbook-44)].
- The coding request shall require `code` to confirm the pinned checkout before making changes, including after a suspension, address only the diagnosed cause in the repository, and carry the original verification obligations into the fixed result [[playbook-63](#playbook-63)].
- PR shall take the candidate repair OID only from the canonical clean or conditional success of `code`, using its `finalEvaluatedRevision`. It qualifies for publication only as a strict descendant of the current published head after verification [[playbook-63](#playbook-63)] and independent review [[playbook-20](#playbook-20)]. Each accepted CODE repair replaces the pending report with that repair's complete validated follow-up and source identity at its evaluated revision, or clears it on clean success, before publishing the new head [[playbook-45](#playbook-45)].
- An authored `code` abort or failure, or a terminal result that does not prove its success, terminates PR as fix failed relaying that canonical result and leaving the pull request open.
- A nested `code` failure outside that authored result contract parks PR as failed retaining the control-plane error.
- A failed fix publication terminates PR as fix not published. Only the success exit confirming GitHub has the candidate OID [[playbook-45](#playbook-45)] assigns that OID to `publishedHead` and routes through follow-up recording for a pending report or directly to the next check wait. The other delivery pins and original verification scope survive repairs and resumption.

#### playbook-47

When the pinned pull request's exact published head has passed its check wait [[playbook-45](#playbook-45)], PR shall observe GitHub's state for the pinned pull request on merge entry and on retry without a saved result [[recovery-3](recovery.md#recovery-3)], matching the number, URL, base repository and branch, and head repository, branch and checked OID against the PR record [DR-116](../decisions/116-end-to-end-development.md):

- When GitHub is computing mergeability (`UNKNOWN`), PR shall reobserve the same pins at five-second intervals for up to six observations before reporting merge unconfirmed.
- Local update shall validate its fetch URL using the supported URL forms checked at opening [[playbook-44](#playbook-44)].
- GitHub confirmation of `MERGED` for that exact delivery establishes success without submission, independently of local checkout and branch cleanup.
- When GitHub shows queue or auto-merge acceptance compatible with the pinned method for that exact head, PR shall observe it without resubmitting. Poll while the merge is pending under ordinary script cancellation [[playbook-runtime-13](playbook-runtime.md#playbook-runtime-13)], requiring the same pins on every observation. Loss of acceptance observed by the script or shown by GitHub evidence reaches the unconfirmed outcome, including when that loss is observable on retry.
- Submit only when GitHub confirms the exact PR is open and eligible to accept a merge request into the current default branch, with no acceptance pending and no evidence of lost acceptance. PR shall use the checked OID as the server-side precondition, honor the retained `mergePolicy` [[playbook-44](#playbook-44)] and current base rules, and use the required GitHub merge queue where applicable. Outside a queue, use the fixed method if specified, otherwise the first permitted method in the order merge commit, squash, rebase. GitHub closes the linked issue on merge. PR shall bypass no protection.
- After submission, including a lost acknowledgement, PR shall observe GitHub for the same delivery and require exact merge confirmation or continue observing a compatible same-head pending acceptance. A zero submission exit alone establishes neither. An incompatible merge policy, an unenforceable head precondition, a changed or ambiguous delivery identity or state, a closed unmerged PR, a refusal or external requirement preventing progress, or inability to confirm the merge reaches the unconfirmed outcome without attempting the local update [[playbook-45](#playbook-45)].
- After confirmed merge, PR shall attempt to check out the local default branch and fast-forward it to include the merge only while it can preserve pre-existing work, without resets, stashes, or forced checkout. PR may create an absent local default at the verified remote tip. A checked-out local default that already contains that tip satisfies the update with its commits preserved. A blocked local update reports `localDefaultUpdated: false` and delivery remains successful.
- PR shall attempt only safe branch cleanup after merge confirmation, preserving a branch whose ref has moved, whose removal could lose local work, or which is still the base of another open pull request, and preserving it whenever cleanup safety cannot be determined. PR leaves remote branch deletion to repository policy. Cleanup does not determine either the merge result or the local update result.
- The merged result reports the pull request number and URL and whether the local default branch was updated. It claims no branch deletion and carries no merge-commit identity.

#### playbook-48

Where BRANCH or PR runs under artifact schema `3`, its compiled FSM shall declare exactly these final states, each with the terminal kind of [[playbook-41](#playbook-41)] and the output that its entering step proves:

| Workflow | Final state | Kind | Output | Entered by |
| --- | --- | --- | --- | --- |
| BRANCH | `branched` | success | `status: 'branched'`; semantic `branch` and `issueSummary`; effect `baseRevision` | branched [[playbook-43](#playbook-43)] |
| BRANCH | `refused` | failure | `status: 'refused'`; verbatim `coderOutput` | refused [[playbook-43](#playbook-43)] |
| PR | `mergedLocalUpdated` | success | `status: 'merged'`; semantic `pullRequest` and `pullRequestUrl`; `localDefaultUpdated: true` | local update exit zero [[playbook-47](#playbook-47)] |
| PR | `mergedLocalNotUpdated` | success | as `mergedLocalUpdated` with `localDefaultUpdated: false` | local update exit nonzero [[playbook-47](#playbook-47)] |
| PR | `notPublished` | failure | `status: 'not-merged'`; `reason: 'not-published'`; verbatim `coderOutput` | not published [[playbook-44](#playbook-44)] |
| PR | `fixFailed` | failure | `status: 'not-merged'`; `reason: 'fix-failed'`; `pullRequest`; `pullRequestUrl`; `childResult` relaying `code`'s canonical result | the authored `code` failure [[playbook-46](#playbook-46)] |
| PR | `fixNotPublished` | failure | `status: 'not-merged'`; `reason: 'fix-not-published'`; `pullRequest`; `pullRequestUrl` | fix publication exit nonzero [[playbook-46](#playbook-46)] |
| PR | `followUpUnrecorded` | failure | `status: 'not-merged'`; `reason: 'follow-up-unrecorded'`; `pullRequest`; `pullRequestUrl` | follow-up recording exits nonzero [[playbook-45](#playbook-45)] |
| PR | `checksFailed` | failure | `status: 'not-merged'`; `reason: 'checks-failed'`; `pullRequest`; `pullRequestUrl`; verbatim `coderOutput` with the diagnosis | blocked diagnosis or exhausted wait [[playbook-46](#playbook-46)] |
| PR | `mergeUnconfirmed` | failure | `status: 'merge-unconfirmed'`; `pullRequest`; `pullRequestUrl` | merge exit nonzero [[playbook-47](#playbook-47)] |

- `pullRequest` is a string, as `irNumber` is, and no final state carries a merge-commit field.
- The `followUpUnrecorded` description states that the pull request was opened or reused and recording its CODE follow-up could not be confirmed.
- Readers shall continue to accept historical `checksFailed` outputs that omit `coderOutput`.
- The recoverable parked `failed` state of either workflow is not final and carries no output.

#### playbook-27

Where a workflow declares more than one authored terminal outcome, its compiled FSM shall declare one `type: 'final'` state per outcome, each carrying a state description true of every arm that enters it and of no other terminal outcome, so a host that can quote only that published description [[playbook-captain-20](playbook-captain.md#playbook-captain-20)] never announces an outcome the run did not reach:

| Workflow | Success terminal state | Failure-relay terminal state |
| --- | --- | --- |
| CODE | distinct clean and findings-bearing terminals entered only by their respective qualifying REVIEW successes [[playbook-20](#playbook-20)] with verification passing at the exact final evaluated revision [[playbook-64](#playbook-64)] | entered on an authored REVIEW abort, failure, or insufficient terminal result [[playbook-24](#playbook-24)] |
| REVIEW | `done` for a clean review and `passedWithFindings` for a review that can proceed [[playbook-26](#playbook-26)] with reported findings at the bound [[playbook-62](#playbook-62)] | `unsettled`, entered only when the final round establishes remaining findings that fail the conditions for `passedWithFindings` [[playbook-62](#playbook-62)] |
| DECIDE | distinct clean and findings-bearing terminals entered only by their respective qualifying REVIEW successes [[playbook-22](#playbook-22)] | entered on an authored REVIEW abort, failure, or insufficient terminal result [[playbook-25](#playbook-25)] |
| DEV | entered only by the final child's proven canonical success, preserving that child's result [[playbook-38](#playbook-38)] | entered on an authored child abort, failure, or insufficient terminal result [[playbook-38](#playbook-38)] |
| BRANCH | `branched`, entered only by an affirmatively supported branched outcome whose receipt proves the repository exact [[playbook-43](#playbook-43)] | `refused`, entered only by an affirmatively supported refusal [[playbook-43](#playbook-43)] |
| PR | `mergedLocalUpdated` and `mergedLocalNotUpdated`, entered only after GitHub confirms the merge and distinguished by the local update's exit status [[playbook-47](#playbook-47)] | `notPublished`, `fixFailed`, `fixNotPublished`, `followUpUnrecorded`, `checksFailed`, and `mergeUnconfirmed`, each entered only from its own step's failure [[playbook-48](#playbook-48)] |

- DEV declares a third terminal state for discussion complete, entered only after a Boss reply with no child call [[playbook-38](#playbook-38)].
- DEV's pull-request paths add no terminal state: on them the success state is entered by `pr`'s proven canonical success, and the failure-relay state relays a `branch` or `pr` failure like any child's [[playbook-38](#playbook-38)].
- The recoverable parked `failed` state is not a terminal outcome: a nested control-plane failure parks there instead [[playbook-24](#playbook-24)], [[playbook-25](#playbook-25)], [[playbook-38](#playbook-38)].
- The declared machine output derives its status and fields from typed context.
- Each maintained runtime's terminal result carries the reached final state's exact description under [[playbook-runtime-41](playbook-runtime.md#playbook-runtime-41)], independently of whether that runtime implements optional control actions.

#### playbook-41

Every maintained workflow's compiled FSM shall declare each of its final states' terminal kind in `meta.playbook.terminal`, so a caller routes a completed child from the machine that child reached rather than from that child's output fields [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)]:

- REVIEW's `done` and `passedWithFindings`, the other success terminals of [[playbook-27](#playbook-27)], and DEV's discussion-complete state declare `success`.
- each failure-relay terminal state of [[playbook-27](#playbook-27)] — BRANCH's `refused`, REVIEW's `unsettled`, and each of PR's `notPublished`, `fixFailed`, `fixNotPublished`, `followUpUnrecorded`, `checksFailed`, and `mergeUnconfirmed` among them — declares `failure`;
- the recoverable parked `failed` state is not final and declares no kind.

A caller's compiled FSM shall therefore route a maintained child's failure terminal through its `invoke.onError` authored-outcome arm [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)], relaying the child's own output as its relayed failure evidence.

#### playbook-28

Where a maintained workflow runs under artifact schema `3`, its compiled runtime shall apply the automatic-replay fence of [[playbook-runtime-71](playbook-runtime.md#playbook-runtime-71)] at every governed delegated-player state, whether the shared factory interprets a flat machine or DECIDE's proposal pair through its parallel profile of [[playbook-runtime-87](playbook-runtime.md#playbook-runtime-87)].

#### playbook-32

Where CODE runs under artifact schema `3`, each delegated Coder outcome shall declare and reconcile the exact authority, repository disposition, and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Source state | Accepted outcome | Payload authority | Repository disposition | Target state |
| --- | --- | --- | --- | --- |
| `firstPhase` | `directCommit` | presentation `coderOutput`; effect `latestCommit` | `one-descendant-commit` | `reviewIntent` |
| `firstPhase` | `irCommit` | presentation `coderOutput`; semantic `irNumber`; effect `latestCommit` | `one-descendant-commit` | `irTaskPhase` |
| `firstPhase` | `moreTasks` | presentation `coderOutput`; semantic `irNumber`, `irTask`; effect `latestCommit` | `one-descendant-commit` | `irTaskPhase` |
| `firstPhase` | `finalTask` | presentation `coderOutput`; semantic `irNumber`, `irTask`; effect `latestCommit` | `one-descendant-commit` | `reviewIntent` |
| `firstPhase` | `needsBossReply` | presentation `question` | `deferred` | `awaitBossReply` |
| `irTaskPhase` | `moreTasks` | presentation `coderOutput`; semantic `irNumber`, `irTask`; effect `latestCommit` | `one-descendant-commit` | `irTaskPhase`, reentered |
| `irTaskPhase` | `finalTask` | presentation `coderOutput`; semantic `irNumber`, `irTask`; effect `latestCommit` | `one-descendant-commit` | `reviewIntent` |
| `irTaskPhase` | `needsBossReply` | presentation `question` | `deferred` | `awaitBossReply` |

- `firstPhase` / `directCommit`: available for a new change that can finish in one commit and carries no requirement to use an IR, including eligible documentation, status maintenance, and CI repair [[playbook-20](#playbook-20)] [[playbook-63](#playbook-63)].

For both Coder states, `needsBossReply` shall use the compiler's standard framework-owned description [[compiler-results-5](compiler-results.md#compiler-results-5)] and mean an unanswered clarifying question required to finish the current coding phase at call end, excluding resolved interim questions and prerequisites only for later stages under the runtime's current-call adjudication rule [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)]; contradictory or insufficient completion evidence shall establish no forced commit outcome.
For an implemented IR task, the Coder prompts shall require ordinary-prose reporting of its identity and whether any IR task still has unfinished Coder work, identifying the next unfinished task if present or stating this was the final IR task's Coder work, distinguishing pending independent REVIEW, owner acceptance and later delivery/workshop steps from that status unless the IR assigns their work to a remaining task, and claiming only facts the IR and completed work establish.
The Coder prompts shall require exactly one phase-owned commit for each completed phase, but when a required Boss answer prevents completion of the current phase or IR task they shall require asking and returning without committing, preserving permitted uncommitted work for the deferred continuation [[playbook-30](#playbook-30)] rather than creating a partial or blocker-only commit, and making the completed phase's one commit after the answer permits completion.
They shall prescribe no `Commit:` marker or other response formatting, while the reconciler shall treat `coderOutput` as opaque presentation, obtain `latestCommit` only from the matching receipt OID, and retain `irNumber`, `irTask` naming the exact implemented task, and the `moreTasks` versus `finalTask` choice as exact semantic evidence under [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
Where the outcome declares `irNumber` or `irTask`, CODE's Source, GEARS and FSM shall agree on the following representations [[playbook-1](#playbook-1)]:

| Field | Accepted judge value | String retained by the accepting arm |
| --- | --- | --- |
| `irNumber` | Nonblank string, or a nonnegative JSON safe integer | The supplied string verbatim, or the integer in decimal padded on the left to at least three digits (`0` gives `"000"`, `48` gives `"048"`). |
| `irTask` | Nonblank string naming the task, or a positive JSON safe integer identifying the task by ordinal | The supplied string verbatim, or the ordinal in unpadded decimal (`2` gives `"2"`). |

Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)], and each deferred arm shall use the checkpoint-bound continuation of [[playbook-30](#playbook-30)].
The CODE source, GEARS, FSM, linked runtime, declarations, and registry shall move atomically to artifact schema `3` under runtime ABI `1` [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] while preserving their agreement under [[playbook-1](#playbook-1)].

#### playbook-34

Where REVIEW runs under artifact schema `3`, each delegated outcome shall declare and reconcile the exact authority, repository disposition, and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Source state | Accepted outcome | Payload authority | Repository disposition | Target state |
| --- | --- | --- | --- | --- |
| `firstReview` | `hasFindings` | presentation `reviewerOutput` | `unchanged` | `fixFindings` |
| `firstReview` | `noFindings` | effect `evaluatedRevision` | `unchanged` | `done` |
| `firstReview` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |
| `firstReviewUnclassified` | `hasFindings` | semantic `reviewKind`, presentation `reviewerOutput` | `unchanged` | `fixFindings` |
| `firstReviewUnclassified` | `noFindings` | effect `evaluatedRevision` | `unchanged` | `done` |
| `firstReviewUnclassified` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |
| `fixFindings` | `committed` | presentation `coderOutput`; effect `latestCommit` | `one-descendant-commit` | `reviewAfterFix` |
| `fixFindings` | `rejectedAll` | presentation `coderOutput` | `unchanged` | `reviewAfterRejection` |
| `fixFindings` | `needsBossReply` | presentation `question` | `deferred` | `awaitBossReply` |
| `reviewAfterFix` | `hasFindings` | presentation `reviewerOutput`, runtime `sourceReviewId`, effect `evaluatedRevision` | `unchanged` | `fixFindings` before the third round, `unsettled` at it [[playbook-62](#playbook-62)] |
| `reviewAfterFix` | `readyWithFindings` | presentation `reviewerOutput`, runtime `sourceReviewId`, effect `evaluatedRevision` | `unchanged` | `fixFindings` before the third round, `passedWithFindings` at it [[playbook-62](#playbook-62)] |
| `reviewAfterFix` | `noFindings` | effect `evaluatedRevision` | `unchanged` | `done` |
| `reviewAfterFix` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |
| `reviewAfterRejection` | `hasFindings` | presentation `reviewerOutput`, runtime `sourceReviewId`, effect `evaluatedRevision` | `unchanged` | `fixFindings` before the third round, `unsettled` at it [[playbook-62](#playbook-62)] |
| `reviewAfterRejection` | `readyWithFindings` | presentation `reviewerOutput`, runtime `sourceReviewId`, effect `evaluatedRevision` | `unchanged` | `fixFindings` before the third round, `passedWithFindings` at it [[playbook-62](#playbook-62)] |
| `reviewAfterRejection` | `noFindings` | effect `evaluatedRevision` | `unchanged` | `done` |
| `reviewAfterRejection` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |

The reconciler shall treat `reviewerOutput`, `coderOutput`, and `question` as opaque presentation and shall require a matching `unchanged` receipt for every Reviewer arm, including each question and its separately governed authored continuation under [[playbook-12](#playbook-12)].
REVIEW declares the source of `sourceReviewId` as `acceptedPhysicalBoundaryId` [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
A declared review [[playbook-68](#playbook-68)] enters `firstReview` with the caller's kind and next step.
An entry without a declaration uses `firstReviewUnclassified` for the same first Reviewer round.
Reviewer identifies the next step from the requested scope, asking for clarification when it cannot be resolved [[playbook-21](#playbook-21)].
For a first verdict with findings, Judge supplies `design` or `implementation` from that assessment.
Both routes then retain the established kind through later rounds, Boss replies and restore, showing Reviewer the corresponding next step.
Both use the same subsequent states and guard-only readiness judgment.
A readiness verdict cannot overwrite that kind.
When the entry is `verify-design`, the success guards additionally require the independent check of every inherited disposition [[playbook-67](#playbook-67)].
The REVIEW judge shall select `readyWithFindings` only when the evidence establishes affirmative readiness, at least one remaining finding, and an explicit nonblocking classification with an eligible settlement for every finding [[playbook-21](#playbook-21)] [[playbook-62](#playbook-62)].
In states offering readiness, `hasFindings` shall apply when the evidence establishes remaining findings and falls short of those conditions.
The judge shall decide from the report's meaning without requiring fixed wording, severity ratings, or a numerical threshold.
The reconciler shall obtain `latestCommit` only from the matching receipt OID and `evaluatedRevision` only from the matching `unchanged` receipt's observed HEAD per [DR-045](../decisions/045-unchanged-receipt-revision-authority.md).
The Coder reconciliation call shall accept `committed` only from a matching `one-descendant-commit` receipt, accept `rejectedAll` only from a matching `unchanged` receipt, and admit `needsBossReply` only through the restricted deferred continuation of [[playbook-30](#playbook-30)].
Missing, incomplete, mismatched, concurrent, foreign, or ambiguous evidence shall deliver no outcome and reach no later step, its call held or settled inside it as [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] states.
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].
The REVIEW source, GEARS, FSM, linked runtime, declarations, and registry shall move atomically to artifact schema `3` under runtime ABI `1` [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] while preserving their agreement under [[playbook-1](#playbook-1)].

#### playbook-36

Where DECIDE runs under artifact schema `3`, each delegated outcome shall declare and reconcile the exact authority, repository disposition, and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Source state | Accepted outcome | Payload authority | Repository disposition | Target state |
| --- | --- | --- | --- | --- |
| `askCoderProposal` | `proposed` | presentation `coderProposal` | `unchanged` | `coderProposalStaged` when Coder finishes first; `synthesizeCommit` when Coder completes the pair |
| `askCoderProposal` | `needsBossReply` | presentation `question` | `unchanged` | `awaitCoderProposalReply` |
| `askReviewerProposal` | `proposed` | presentation `reviewerProposal` | `unchanged` | `reviewerProposalStaged` when Reviewer finishes first; `synthesizeCommit` when Reviewer completes the pair |
| `askReviewerProposal` | `needsBossReply` | presentation `question` | `unchanged` | `awaitReviewerProposalReply` |
| `synthesizeCommit` | `committed` | presentation `coderOutput`; effect `latestCommit` | `one-descendant-commit` | `reviewCommit` |
| `synthesizeCommit` | `needsBossReply` | presentation `question` | `deferred` | `awaitBossReply` |

The two proposal calls shall execute as one declared concurrent all-`unchanged` cohort under [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)] and [[playbook-runtime-90](playbook-runtime.md#playbook-runtime-90)], while `synthesizeCommit` shall begin only after both cohort receipts complete and shall execute through the exclusive host transaction of [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)].
Each proposal `proposed` or `needsBossReply` arm shall require an exact matching `unchanged` receipt under [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] before staging its result or publishing its question.
Each proposal question's authored continuation shall run as a new separately governed `unchanged` boundary under [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)].
The commit prompt shall continue to require one commit but shall prescribe no `Commit:` marker or other response formatting, while the reconciler shall treat `coderOutput` as opaque presentation and obtain `latestCommit` only from the matching receipt OID under [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
Missing, incomplete, mismatched, concurrent, foreign, or ambiguous evidence shall deliver no outcome, its call held or settled inside it as [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] states, without revealing a proposal early or starting REVIEW.
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)], and the deferred merge arm shall use the checkpoint-bound continuation of [[playbook-30](#playbook-30)].
The shared factory's hidden adjudicator shall render each arm's judge-facing reply contract from this matrix through the shared renderer of [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)] under [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)], so every arm asks the judge for `guard` alone and names its presentation and effect fields as runtime-supplied.
The DECIDE source, GEARS, FSM, linked runtime — a thin module over the shared factory's parallel profile of [[playbook-runtime-87](playbook-runtime.md#playbook-runtime-87)] per [DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md) — declarations, and registry shall move atomically to artifact schema `3` under runtime ABI `1` [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] while preserving their agreement under [[playbook-1](#playbook-1)] and their declared parallel role set under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)].

#### playbook-39

Where DEV runs under artifact schema `3`, each delegated Analyst outcome shall declare and reconcile the exact authority, repository disposition, and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Source state | Accepted outcome | Payload authority | Repository disposition | Target state |
| --- | --- | --- | --- | --- |
| `planAnalysis` | `code` | presentation `planningResult` | `unchanged` | `callCode` |
| `planAnalysis` | `decideThenCode` | presentation `planningResult` | `unchanged` | `callDecide` |
| `planAnalysis` | `codeViaPullRequest` | presentation `planningResult` | `unchanged` | `createBranch`, then `callCode` |
| `planAnalysis` | `decideThenCodeViaPullRequest` | presentation `planningResult` | `unchanged` | `createBranch`, then `callDecide` |
| `planAnalysis` | `discussionComplete` | none | `unchanged` | `discussionComplete` |
| `planAnalysis` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |

The reconciler shall treat `planningResult` and `question` as opaque presentation and shall require a matching `unchanged` receipt for every Analyst outcome, including each question and its separately governed authored continuation under [[playbook-12](#playbook-12)], so planning that mutates the repository remains unresolved; reading an issue during planning is not a repository effect.
The nested `branch`, `code`, `decide`, and `pr` calls shall take their outcomes from their children's terminals without declaring arms of their own.
The `callCode` and `callDecide` states shall compose identical prompts and child inputs for equivalent relay values whether entered from `planAnalysis` or from `createBranch`, and the CODE call after DECIDE shall do the same on both routes.
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].
The DEV source, GEARS, FSM, linked runtime, declarations, and registry shall agree on artifact schema `3` under runtime ABI `1` [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] while preserving their agreement under [[playbook-1](#playbook-1)].

#### playbook-49

Where BRANCH or PR runs under artifact schema `3`, each delegated Coder outcome shall declare and reconcile the exact authority, repository disposition, and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Workflow | Source state | Accepted outcome | Payload authority | Repository disposition | Target state |
| --- | --- | --- | --- | --- | --- |
| BRANCH | `createBranch` | `branched` | semantic `branch`, `issueSummary`; effect `baseRevision` | `unchanged` | `branched` |
| BRANCH | `createBranch` | `refused` | presentation `coderOutput` | `unchanged` | `refused` |
| BRANCH | `createBranch` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |
| PR | `openPullRequest` | `opened` | semantic `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `mergePolicy`; effect `publishedHead`; presentation `coderOutput` | `unchanged` | `recordFollowUp` with a pending report, `waitForChecks` otherwise [[playbook-45](#playbook-45)] |
| PR | `openPullRequest` | `notPublished` | presentation `coderOutput` | `unchanged` | `notPublished` |
| PR | `openPullRequest` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |
| PR | `diagnoseChecks` | `actionable` | presentation `coderOutput` | `unchanged` | `fixChecks` |
| PR | `diagnoseChecks` | `waitAgain` | presentation `coderOutput` | `unchanged` | `waitForChecks` once per published OID, `checksFailed` thereafter [[playbook-46](#playbook-46)] |
| PR | `diagnoseChecks` | `blocked` | presentation `coderOutput` | `unchanged` | `checksFailed` |
| PR | `diagnoseChecks` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |

The reconciler shall keep presentation fields opaque and take semantic fields only from the accepted exact candidate [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
Every arm, including each question and its separately governed answer continuation [[playbook-12](#playbook-12)], requires a matching `unchanged` receipt.
Only that receipt's non-null observed HEAD supplies BRANCH's `baseRevision` or PR's initial `publishedHead` under [DR-045](../decisions/045-unchanged-receipt-revision-authority.md).
PR's Source and GEARS shall describe, and the compiled `opened` arm shall accept, a `pullRequest` value that is either a JSON integer from 1 through 2,147,483,647 or a string of ASCII decimal digits representing an integer in that range [[playbook-1](#playbook-1)].
The accepting arm shall store its unpadded decimal string as the pull request number for subsequent steps and for each terminal that returns it [[playbook-48](#playbook-48)].
The other semantic fields shall remain nonempty strings, with the confirmed URL in `pullRequestUrl`, the GitHub host and repository in `pullRequestRepository`, the exact base and attached head branch names in `pullRequestBase` and `deliveryBranch`, and `mergePolicy` one of `repository`, `merge`, `squash`, or `rebase` [[playbook-44](#playbook-44)].
For `opened`, PR shall retain the original verification scope and any validated pending CODE report with its `sourceReviewId` and evaluated revision from the transport [[playbook-68](#playbook-68)] alongside the opening evidence [[playbook-44](#playbook-44)]. These fields are independent of Judge fields and Coder prose.
PR's script states and the nested `code` call shall hold no PR ledger boundary and declare no governed arm here; any default-branch checkout and fast-forward happen outside PR's Coder calls [[playbook-47](#playbook-47)].
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].
The BRANCH and PR sources, GEARS, FSMs, linked runtimes, declarations, and registries shall agree on artifact schema `3` under runtime ABI `1` [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] while preserving their agreement under [[playbook-1](#playbook-1)].

### Boss-reply suspension

#### playbook-12

Where a delegated-role state can return `needsBossReply`, the FSM shall declare the result guard, record that local role in the pending question's discriminated asker, and declare a matching `BOSS_REPLY` resume arm that reenters that same state with the answer in context.

#### playbook-13

Where execution leaves a delegated-role state without suspending for its Boss question, or abandons a Boss-reply wait through another transition, the FSM shall clear the pending reply context.

#### playbook-30

Where a maintained workflow runs under artifact schema `3` and one governed delegated-role arm declares `needsBossReply` with repository disposition `deferred`, its compiled runtime shall apply the checkpoint-bound logical-operation continuation of [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)] identically whether the shared factory interprets a flat machine or DECIDE's machine through its parallel profile of [[playbook-runtime-87](playbook-runtime.md#playbook-runtime-87)].

#### playbook-54

Where a maintained workflow runs under artifact schema `3`, its compiled runtime shall end every effect-authorized player call prompt — the initial call and each deferred continuation — with the pre-existing-changes block of that call's own baseline [[playbook-runtime-94](playbook-runtime.md#playbook-runtime-94)] and shall add none to a call declared exclusively `unchanged`, whether the shared factory interprets a flat machine or DECIDE's machine through its parallel profile of [[playbook-runtime-87](playbook-runtime.md#playbook-runtime-87)].

#### playbook-55

Where a maintained workflow runs under artifact schema `3`, its compiled runtime shall decide the failure cause of [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)] where each failure is decided and publish it from the failed state's status data, telemetry, run result, control view, and exported snapshot alike, whether the shared factory interprets a flat machine or DECIDE's machine through its parallel profile of [[playbook-runtime-87](playbook-runtime.md#playbook-runtime-87)].
A cancellation the runtime itself issues — a parallel proposal cancelled because its sibling failed — decides no cause of its own, and the cohort's failure carries the cause of the member that failed first.

#### playbook-58

When INSPECT receives an inspection request, it shall delegate to its sole Inspector role with the exact request and discussion context, selected engagement attachments supplied by the host [[playbook-captain-78](playbook-captain.md#playbook-captain-78)], and only configured tools, while requiring an unchanged repository for each Inspector call.
It shall suspend for a complete Boss question, continue the same Inspector conversation after the answer with a fresh-conversation fallback carrying the prior question, complete successfully with `{status:'complete',report}` only on an affirmative inspected explanation, or end in an authored failure with `{status:'unavailable',report}` for unavailable required evidence or tools.
The report shall preserve the complete Inspector explanation, and the authored prompts shall prohibit repository changes, invented observation, and invented file or asset identities.

## Verification

#### playbook-59

When integration tests run compiled INSPECT through its real registry and shared host, they shall verify unchanged-repository completion, Boss clarification and fresh continuation, unavailable-evidence failure, and authentic media presentation without a fabricated capture claim [[playbook-58](#playbook-58)].


### Source and artifact coverage

#### playbook-7

When the conformance suite loads the shipped PR and DEV artifacts, it shall compare their delivery declarations, relay sites, selectors and exit guards with the maintained artifact contract and fail on a missing, moved or altered proof point [[playbook-1](#playbook-1)].

When the workflow conformance suites run, they shall fail unless source and GEARS carry the same exact `Roles:` declaration with no Boss, Captain, alias, exact duplicate, or canonical-lowercase collision; the registry manifest declares exactly their canonical local ids; the FSM export and manifest agree on the ordered concurrent role sets derived from every GEARS parallel group; every protected source instruction and acting-result contract appears in at least one corresponding GEARS action item of the required ordered set and every workflow outcome in at least one GEARS requirement item; every FSM state that invokes an actor cites an existing GEARS action item through `sourceItem`, matched without regard to ASCII letter case; no compiled item lacks source authority; and every GEARS-preserved workflow outcome is pinned at the compiled FSM and runtime boundary (verifying [[playbook-1](#playbook-1)]).
For each maintained workflow, the suite shall compare the actual registry's exact entry declarations, including omission, against the required rows and resolve every declared state to a sequential governed player invocation in the compiled FSM [[playbook-1](#playbook-1)].
The suite shall also fail if any maintained artifact, registry, or authored or generated runtime sibling does not declare artifact schema `3`, if a registry and runtime compatibility schema disagree, or if a state, outcome, payload-field, authority, or repository-disposition declaration drifts from its FSM contract (verifying [[playbook-1](#playbook-1)]).

#### playbook-8

When the workflow conformance suites run, they shall fail if a delegated-role state's prompt body differs from the GEARS action item it cites, including any fenced instruction, quote marker, relayed blockquote, or placeholder (verifying [[playbook-2](#playbook-2)]).

#### playbook-9

When the workflow conformance suites run, they shall fail if any delegated-role state's `input.role` or `meta.playbook.role` differs from its GEARS role or if its compiled metadata declares a host-binding or player-id field (verifying [[playbook-3](#playbook-3)]).

#### playbook-10

When the workflow conformance suites run, they shall fail if an ordered FSM transition lacks an exercising fixture or a declared fixture is unused (verifying [[playbook-4](#playbook-4)]).

### Prompt coverage

#### playbook-11

When the workflow prompt-contract suites run, they shall fail if composition reorders an authored fragment, drops or dequotes a relayed value, loses a literal quote marker, or substitutes a placeholder from the wrong field (verifying [[playbook-5](#playbook-5)] and [[playbook-6](#playbook-6)]).

#### playbook-17

When the REVIEW prompt-contract suite runs, it shall fail if a Reviewer prompt permits editing or committing or omits its committed-work review posture (verifying [[playbook-16](#playbook-16)]).

#### playbook-19

When the REVIEW prompt-contract suite runs, it shall fail if an affected-spec review omits a required quality check or names the retired `specs/{user,dev,test}` layout (verifying [[playbook-18](#playbook-18)]).

#### playbook-53

When the DEV prompt-contract suite composes each Analyst prompt, it shall verify that a reply selecting work must give the chosen path and a note of at most ten lines with the decisions and spec items that settle the work or the open point a decision must settle, the request's scope, the intended delivery destination or reason for local work, and needed facts from a named issue, while excluding design, proposals, implementation instructions and file-level findings [[playbook-52](#playbook-52)].
The suite shall verify that each prompt bounds inspection to the routing choice, allows one short question only when the answer determines the workflow path, delivery destination, authorized scope of commits for delivery, or whether work is wanted, requires it to name the alternatives and any obstacle, and makes choosing a path and asking a question mutually exclusive [[playbook-52](#playbook-52)].

### Workflow coverage

#### playbook-23

When the CODE and DECIDE workflow suites drive their nested REVIEW runtimes, they shall verify these composition outcomes:

- CODE reaches REVIEW once, after the direct phase or the final IR task. It names every retained phase commit with byte-identical comma-separated text from current and legacy retained contexts and relays the IR number when present [[playbook-20](#playbook-20)].
- DECIDE preserves blind parallel proposals until both are complete, then reviews its exact synthesis scope [[playbook-22](#playbook-22)].
- Each parent reaches its clean terminal on a clean REVIEW and its distinct findings-bearing terminal on an eligible `passedWithFindings` result, preserving the exact evaluated revision and final report for the latter. Standalone DECIDE keeps the design findings open for future CODE without scheduling work [[playbook-21](#playbook-21)] [[playbook-20](#playbook-20)] [[playbook-22](#playbook-22)] [[playbook-26](#playbook-26)] [[playbook-27](#playbook-27)] [[playbook-62](#playbook-62)].
- Each parent reports an authored child failure or invalid success at its review-failure terminal with its exact last owned commit and starts no further work. Each parent parks on a nested REVIEW control-plane failure without reporting an authored outcome [[playbook-24](#playbook-24)] [[playbook-25](#playbook-25)] [[playbook-27](#playbook-27)].
- Each terminal result carries the exact description of the final state reached [[playbook-27](#playbook-27)].

When a direct CODE run in a real worktree needs Boss to resolve the scope of a pre-existing edit, the suite shall verify that one question names the path and alternatives before the edit is touched, then resume on the answer and verify that unrelated staged and untracked entries survive [[playbook-65](#playbook-65)].

#### playbook-29

When maintained-workflow conformance drives equivalent artifact-schema-3 governed boundaries through the shared factory's flat runtimes and its parallel DECIDE runtime, it shall fail unless both apply the same host-acknowledged gates, starting a further exchange of an open call, the fixed request after an empty `ok` reply included, only over a complete receipt that passes the call's repository check — a flat effect-authorized call's own uncommitted work passing it, a proposal call's stray file failing it — and admitting the failure-state entry event and jumps only over complete `unchanged` receipts and no open logical operation, both retain evidence and start no automatic player call for a missing or incomplete receipt or one that fails that check, and DECIDE's authored and generated runtime siblings stay behaviorally identical (verifying [[playbook-28](#playbook-28)]).

#### playbook-33

When the CODE conformance suites drive its real artifact-schema-3 runtime, they shall fail unless the source, GEARS, and compiled prompts contain no `Commit:` response-format instruction; no presentation parser influences a transition, except that a commit outcome over an unchanged receipt reads whether the final text names the commit already at HEAD; missing, glued, fenced, quoted, duplicated, or misleading `Commit:` prose leaves the accepted arm unchanged under equal semantic and effect evidence; each of the four commit outcomes accepts only a matching `one-descendant-commit` receipt and obtains `latestCommit` from its exact OID; a `directCommit` candidate over two new commits resolves with `latestCommit` from the last and both listed, and one over an `unchanged` receipt whose HEAD the Coder's final text names resolves with that HEAD and reviews it ([DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md)); for a commit candidate every other unchanged, worktree-only, rewritten or non-descendant, or observation-ambiguous receipt, including one caused by post-commit residual worktree state, accepts no commit outcome, its call staying open where the receipt passes the repository check and held where it fails it, while a commit that absorbs pre-existing uncommitted changes resolves with `latestCommit` from its OID; `irNumber`, `irTask`, and `moreTasks` versus `finalTask` come only from exact semantic candidates; a semantic `latestCommit` is rejected; both Coder states exercise deferred `needsBossReply` through an exact-checkpoint authored continuation and cumulative original-baseline receipt; every accepted arm publishes its exact confirmed marker and status while an unaccepted fallback publishes neither; and the source, GEARS, FSM, linked runtime, declarations, and registry agree on schema `3`, runtime ABI `1`, and the matrix of [[playbook-32](#playbook-32)] (verifying [[playbook-1](#playbook-1)], [[playbook-20](#playbook-20)], and [[playbook-30](#playbook-30)]):

- Caller-requested status update to an IR whose tasks are already complete: `directCommit` on its real commit receipt, the one nested REVIEW naming that exact commit, and completion only after the canonical clean REVIEW, with no invented or started IR task (verifying [[playbook-20](#playbook-20)] and [[playbook-32](#playbook-32)]).
- With otherwise valid IR outcomes in the first and later Coder states, numeric IR references `0` and `48`, the padded string `"048"`, numeric task ordinal `2` and a full task name each advance on the first judge reply. The ledger keeps the value as supplied, the task context holds the exact name or `"2"`, and subsequent Coder and REVIEW inputs carry the retained IR string `"000"` or `"048"` [[playbook-32](#playbook-32)] [[playbook-20](#playbook-20)]. A negative or unsafe numeric IR reference and a zero or fractional numeric task ordinal cannot advance the outcome [[playbook-32](#playbook-32)].

The suites shall further fail unless the real CODE runtime and repository-effect host preserve full worker text and forward the existing current-call guidance and the standard framework-owned question description in adjudication, the first existing-IR and later IR-task calls receive the ordinary-prose task-finality instruction, explicit semantic task-finality candidates alone select more versus final tasks, a matching completed-phase candidate advances on its exact one-commit receipt — to REVIEW after the direct phase or the final task, to the next IR-task phase otherwise — despite resolved interim questions or later-stage prerequisites, a genuine unanswered current-phase question enters the authored wait whatever its call has committed or edited, and a completion reported as blocked delivers no outcome and reaches no later phase or REVIEW (verifying [[playbook-32](#playbook-32)]).
The suites shall further fail unless both Coder states' real invocation prompts require returning uncommitted when a mandatory Boss answer blocks current-phase completion, their deferred waits preserve permitted uncommitted changes without a partial commit or a premature later phase or REVIEW, their exact-answer continuations make one cumulative phase-owned commit before the phase ends, and a required current-task question asked after a partial commit waits with its call open and its baseline kept, reaching no later phase or REVIEW until the answer's continuation finishes the phase, which the cumulative receipt from that baseline proves (verifying [[playbook-32](#playbook-32)]).
The suites shall further fail unless a multi-task intent through the real CODE and REVIEW factories with actual Git commits reaches one REVIEW after its final task, naming every phase commit oldest first with the IR number, while a later IR-task prompt carries no prior-phase review and tells Coder that the earlier phases await that one REVIEW, and unless the frozen-record relay of the now-retired `playbook-60` appears in no prompt (verifying [[playbook-20](#playbook-20)]).
When the suites run one-task changes, they shall fail unless a new change with DEV's IR requirement creates an IR then completes its task, a continued IR starts with its next unfinished task, and the same new change in standalone CODE can finish in one direct phase [[playbook-20](#playbook-20)].
When the suites run final CODE phases with actual Git commits and runnable fixture checks, they shall fail unless a new IR names runnable checks, the final task executes each named check including a runnable match for an existing prose check, a direct change runs its applicable checks, and a CI repair runs the inherited checks while retaining the original IR reference without reopening it or creating a new IR for a direct repair [[playbook-63](#playbook-63)].
The suites shall further fail unless the final IR-task commit identifies its IR at that revision, the phase commit and REVIEW input record the actual runs and results, and an omitted check, an unresolved failure, or a pass dependent on uncommitted content blocks the final phase from completing despite a qualifying commit receipt [[playbook-63](#playbook-63)].
When the suites supply inherited design obligations to existing-IR and direct CODE, they shall verify exact relay, accounting in the next unfinished task or direct commit, and an independent final check of each item at that commit and at the final reviewed revision. Incomplete accounting cannot complete the phase, and an obligation undone by a subsequent commit or left evidentially unverified cannot pass the one final REVIEW [[playbook-67](#playbook-67)].
When a compiled CODE receives conditional implementation approval, the suite shall verify its distinct success with the original report ID and text and the receipt-backed phase and reviewed revisions. A wrong review kind, missing report identity, blank text or mismatched verification witness stops the caller before delivery [[playbook-20](#playbook-20)] [[playbook-24](#playbook-24)] [[playbook-67](#playbook-67)].

#### playbook-35

When the REVIEW conformance suites drive its real artifact-schema-3 runtime with real committed history, they shall verify these review flows:

- Each Reviewer outcome accepts only a matching `unchanged` receipt, including each question and separately governed continuation [[playbook-12](#playbook-12)] [[playbook-34](#playbook-34)]. Coder `committed` accepts only `one-descendant-commit`, `rejectedAll` only `unchanged`, and `needsBossReply` uses one exact-checkpoint cumulative deferred operation [[playbook-30](#playbook-30)] [[playbook-34](#playbook-34)]. Matching receipts alone supply `latestCommit` and `evaluatedRevision`, including on findings outcomes. Judge-authored values for either fail structurally, and mismatched or ambiguous evidence delivers no outcome or later round [[playbook-34](#playbook-34)].
- Reviewer is instructed to identify the exact caller-requested scope before evaluating it. An identifiable commit set or description proceeds to review, while an ambiguous description parks Reviewer with a question identifying what is unresolved before any findings, success, or Coder call. The matching answer resumes the same round with clarified scope [[playbook-21](#playbook-21)] [[playbook-12](#playbook-12)] [[playbook-34](#playbook-34)].
- Reviewer and Coder receive the complete caller request. The post-commit round receives the exact receipt OID. REVIEW's own Reviewer instructions call for the same finding-by-finding classification for the named next step, stable finding references and settlement criteria each round, omitting the round count and bound [[playbook-21](#playbook-21)].
- Clean initial review, review after fixes, and review after a rebuttal resolving the underlying concern each reach `done` with the existing exact clean result [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)]. Findings on either earlier round all reach Coder, including `readyWithFindings` on round two after either disposition [[playbook-62](#playbook-62)] [[playbook-34](#playbook-34)].
- After a Boss interruption in a later round, redo that round and verify it retains the round number and the review kind, both with a caller declaration and with first-round inference. Restart the first review and verify it starts again at round one, keeps a caller-declared kind, and, without a declaration, clears the prior inference so the first round can establish a different kind [[playbook-62](#playbook-62)].
- Exercise the bound after two fixes, two rebuttals and one of each. An otherwise ready design correction and a stale implementation citation with the applicable rule and behavior intact each reach `passedWithFindings` with the right review kind, the final boundary UUID, receipt revision and complete report [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)]. A differently worded equivalent verdict selects the same guard [[playbook-34](#playbook-34)].
- Submit the same spec-only change through DECIDE and CODE. Inspect each round's named next step and accept a ready verdict without a Judge-supplied kind. After a suspension, including under `verify-design`, each conditional result keeps its caller's kind. Exercise both inferred kinds through plain REVIEW and verify that an ambiguous next step asks for clarification [[playbook-20](#playbook-20)] [[playbook-22](#playbook-22)] [[playbook-34](#playbook-34)] [[playbook-68](#playbook-68)].
- Leaving an earlier finding unaccounted for cannot qualify a clean or conditional result [[playbook-21](#playbook-21)]. At the bound, a blocker surviving two rebuttals, an unclassified or mixed report, a missing readiness verdict with remaining findings, or an unmet behavior, interface or acceptance requirement reaches the typed `unsettled` failure with the complete final report and receipt-bound identity. Neither findings terminal starts another Coder disposition, fourth round or Boss approval wait [[playbook-62](#playbook-62)] [[playbook-34](#playbook-34)] [[playbook-27](#playbook-27)] [[playbook-41](#playbook-41)].
- In CODE's REVIEW, a real fix commit changes one check's inputs and leaves another's unchanged. Coder reruns the affected check against the fix's inputs and records the execution and result in the commit and disposition. REVIEW carries forward the unchanged check's pass and the IR association. Missing, failed, or stale verification blocks either success at the bound [[playbook-64](#playbook-64)]. An inherited design obligation still unsettled in the final inspection also blocks either success [[playbook-67](#playbook-67)]. On success, CODE reports the fix revision as `finalEvaluatedRevision` and its own final phase commit separately as `lastCodeCommit` [[playbook-20](#playbook-20)] [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)] [[playbook-64](#playbook-64)].
- Each accepted row publishes its exact confirmed marker and status. Unaccepted fallback publishes neither. Source, GEARS, FSM, linked runtime, declarations, and registry agree on schema `3`, runtime ABI `1`, and the governed matrix [[playbook-1](#playbook-1)] [[playbook-34](#playbook-34)].

#### playbook-37

When the DECIDE conformance suites drive its real artifact-schema-3 runtime, they shall fail unless the source, GEARS, and compiled prompts contain no `Commit:` response-format instruction; no presentation parser influences a transition, except that a commit outcome over an unchanged receipt reads whether the final text names the commit already at HEAD; missing, glued, fenced, quoted, duplicated, or misleading `Commit:` prose leaves the accepted arm unchanged under equal semantic and effect evidence; both proposal calls overlap from one common baseline without revealing either proposal early; every proposal `proposed` and `needsBossReply` outcome and every separately governed proposal answer continuation accepts only a matching `unchanged` receipt; the merge waits for both proposal receipts and then runs exclusively; `committed` accepts only a matching `one-descendant-commit` receipt and obtains `latestCommit` from its exact OID, or an `unchanged` receipt whose HEAD the merge's final text names, taking that HEAD and starting REVIEW, while over one naming no commit it is told the runtime's finding and, naming none again, stops as `commit-missing` without REVIEW ([DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md)); every mismatched or ambiguous proposal or merge receipt delivers no outcome and starts no REVIEW; and merge `needsBossReply` uses one exact-checkpoint cumulative deferred operation (verifying [[playbook-12](#playbook-12)], [[playbook-22](#playbook-22)], [[playbook-30](#playbook-30)], and [[playbook-36](#playbook-36)]).
The suites shall further fail unless each accepted matrix row publishes its exact confirmed marker and status, including the completion-order-specific proposal target, while an unaccepted fallback publishes neither, and the source, GEARS, FSM, linked runtime, declarations, and registry agree on schema `3`, runtime ABI `1`, and the matrix of [[playbook-36](#playbook-36)] (verifying [[playbook-1](#playbook-1)]).
The suites shall further fail unless the proposal and merge adjudicator prompts carry no `Output shall include` clause, state each arm's exact reply JSON of `guard` alone, name `coderProposal`, `reviewerProposal`, `coderOutput`, and `question` as presentation-owned and `latestCommit` as effect-owned runtime-supplied fields to omit, and a guard-only reply resolves each arm with its correction budget unspent while the runtime supplies the omitted fields (verifying [[playbook-36](#playbook-36)]).
The suites shall further fail unless the REVIEW call's input carries Coder's independent proposal and never Reviewer's (verifying [[playbook-22](#playbook-22)]).
When the nested design REVIEW succeeds with obligations for CODE's first implementation task, the suites shall verify DECIDE's exact conditional output with the receipt-owned DECIDE commit, REVIEW's potentially newer evaluated revision and the verbatim complete report without a clean flag [[playbook-22](#playbook-22)].
The suites shall verify that a missing or whitespace-only report, a conflicting clean flag, an implementation review kind, an invalid source ID, or a malformed or missing evaluated revision takes the failure path with the last DECIDE-owned commit [[playbook-25](#playbook-25)].
The suites shall verify that the shared nested-call bridge rejects a result from a different child session without settling the pending REVIEW call [[playbook-25](#playbook-25)].

#### playbook-40

When the DEV integration suites drive the maintained workflows through the registered command, they shall verify the following routes and boundaries:

- An issue-less change on a repository with a GitHub remote takes the PR path by default. Start with unrelated untracked IDE files, create the branch at the initial HEAD, create the IR, implement and verify the change, review it once and publish that exact revision. Drive a failed check through CODE repair with the original IR’s verification, then confirm GitHub merged the passing, reviewed repair head with the IDE files preserved [[playbook-65](#playbook-65)] [[playbook-38](#playbook-38)] [[playbook-20](#playbook-20)] [[playbook-43](#playbook-43)] [[playbook-44](#playbook-44)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)].
- Exercise both decision routes with and without publication. Each PR route begins with BRANCH and waits for canonical BRANCH success. An explicit local request with a remote and a request in a repository without a remote each finish at verified CODE success without BRANCH or PR. A named issue contributes needed facts from its comments to the relayed planning note [[playbook-38](#playbook-38)] [[playbook-52](#playbook-52)].
- An unresolved destination and an unresolved scope of commits each produce one question even when the playbook path is settled, and a reply resolving the choice resumes the same Analyst conversation. Settled routing proceeds without a Boss question for an open design point that belongs in DECIDE or an implementation choice that belongs in CODE [[playbook-38](#playbook-38)] [[playbook-52](#playbook-52)] [[playbook-12](#playbook-12)].
- Every Analyst outcome requires a matching `unchanged` receipt, including the answer continuation [[playbook-39](#playbook-39)] [[playbook-12](#playbook-12)]. A mutation starts no child [[playbook-39](#playbook-39)]. Discussion completes only after a Boss reply [[playbook-38](#playbook-38)]. Every accepted arm publishes its exact marker and status, an unaccepted fallback publishes neither, and source, GEARS, FSM, runtime, declarations and registry agree on schema `3`, runtime ABI `1`, and the matrix [[playbook-39](#playbook-39)] [[playbook-1](#playbook-1)].
- With equivalent request, discussion, planning result, and DECIDE result where applicable, the local and PR routes compose identical prompts and child inputs for the corresponding CODE and DECIDE calls [[playbook-39](#playbook-39)].
- CODE starts after canonical DECIDE success where selected, receiving its commit and evaluated revision solely from DECIDE's structured result. PR starts only after canonical verified CODE success and receives the relevant discussion and verbatim planning result carrying the intended destination, the branch, base revision and summary solely from BRANCH's canonical structured result, and the last commit and final evaluated revision solely from CODE's canonical structured result. Conflicting values in player prose have no effect on these child-result handoffs. DEV completes publication with PR's canonical success result [[playbook-38](#playbook-38)].
- Exercise conditional DECIDE and CODE successes on local and PR routes. CODE receives the design header and returns matching verification evidence. PR receives only the implementation follow-up for publication even when both reviews produced reports, and local DEV returns the canonical CODE result [[playbook-38](#playbook-38)] [[playbook-68](#playbook-68)].
- An authored failure or insufficient success from any child starts no later child and relays its canonical result. A control-plane failure parks DEV. Each terminal publishes the meaning reached [[playbook-38](#playbook-38)] [[playbook-27](#playbook-27)].

#### playbook-42

When the maintained conformance suites read each artifact's compiled final states, they shall fail unless each final has exactly the terminal kind of [[playbook-41](#playbook-41)] and no other state declares one.
When the DEV coverage suite delivers an authored child failure, it shall fail unless `invoke.onError` reaches DEV's failure-relay terminal with the child's own output relayed [[playbook-41](#playbook-41)].
When the suite delivers a resolved insufficient child result, including a malformed conditional DECIDE or CODE success, it shall fail unless the `onDone` field check reaches that same terminal and starts no later child [[playbook-38](#playbook-38)].

#### playbook-66

When end-to-end acceptance runs the maintained compiled DEV → DECIDE → REVIEW → CODE → REVIEW chain with real Git commits and scripted agent exchanges, it shall exercise both a citation case with 12, 3, and 1 findings in successive design rounds and an untestable-clause case with 4, 1, and 1, each within one DEV invocation without further Boss direction, and verify the following ([DR-118](../decisions/118-review-at-the-round-bound.md)):

- DECIDE returns the verbatim last report with the exact evaluated revision and a conditional success after three Reviewer rounds and two Coder dispositions. DEV starts CODE with that full report and keeps the conditional meaning [[playbook-62](#playbook-62)] [[playbook-22](#playbook-22)] [[playbook-38](#playbook-38)].
- CODE records the last obligation in the new IR and fixes it with location and evidence in the first implementation commit. The suite inspects that Git commit and the delivered revision for the corrected citation or testable replacement clause, and verifies that CODE's one final REVIEW independently checks the settlement at both revisions with passing required verification. Its result supplies the matching verification witness [[playbook-67](#playbook-67)]. DEV completes locally with CODE's canonical reviewed result [[playbook-38](#playbook-38)].

On a corresponding local delivery with a self-contained stale implementation citation at the bound, the suite shall verify that DEV completes with CODE's conditional result identifying the open follow-up at its reviewed revision [[playbook-21](#playbook-21)] [[playbook-38](#playbook-38)].
As a blocking control, the suite shall retain one material finding alongside a nonblocking one at the third design round and verify that REVIEW returns both, DECIDE and DEV stop, and CODE is never invoked [[playbook-62](#playbook-62)] [[playbook-25](#playbook-25)] [[playbook-38](#playbook-38)].

When live acceptance exercises the maintained REVIEW prompts and actual Reviewer and Judge on committed scopes with those two third-round leftovers and a separate blocker, it shall verify that each eligible leftover can produce a complete handoff for CODE, while a material issue requiring a design choice or implementation or verification change before the next step produces `unsettled`, with no further disposition in any case [[playbook-21](#playbook-21)] [[playbook-62](#playbook-62)] [[playbook-34](#playbook-34)].

#### playbook-69

When the integration suite drives the maintained compiled DEV, DECIDE, CODE, REVIEW and PR workflows through their normal nested calls and direct entries, it shall verify these cases:

- The DECIDE call carries design and CODE's first implementation task. Each CODE review call carries implementation and delivery, including in `verify-design`, even when the ordinary request names a different kind or step [[playbook-68](#playbook-68)].
- Each valid handoff preserves the exact ordinary request, canonical report and pinned revisions across the text boundary, including quoted multiline Unicode, markup, and marker look-alikes in the request and report. A nested literal escape restores its complete colliding request, and an unframed custom nested request takes the ordinary route. The published Reviewer report carries only the report text [[playbook-68](#playbook-68)].
- Direct entry accepts the entire text as the ordinary request, including a valid-looking handoff or a malformed reserved header, without importing obligations or requiring a session review ID. A standalone PR request with independent review and passing verification for its candidate can proceed even with eligible conditional findings and without a prior report in the session [[playbook-68](#playbook-68)] [[playbook-44](#playbook-44)].
- Each required caller path stops before invoking the child when it lacks the applicable header, accepted conditional report or receipt pin. A malformed or unsupported header, wrong variant, missing or blank required field, invalid OID, or disagreement with a pin already supplied as typed entry data stops the nested receiver before any acting call or publication [[playbook-68](#playbook-68)].

#### playbook-50

When the BRANCH conformance suites drive its real artifact-schema-3 runtime with real Git worktrees, they shall fail unless these cases settle as specified:

- A successful branch uses the original HEAD in both clean and dirty trees, preserves staged, unstaged, and untracked content, and reports `baseRevision` only from the receipt's observed HEAD and `branch` and `issueSummary` only from exact semantic candidates [[playbook-43](#playbook-43)] [[playbook-49](#playbook-49)].
- A missing base commit parks the step with cause `repository-entry-failed` at phase `target` before a player call or branch creation [[playbook-43](#playbook-43)].
- Missing authentication, mismatched destination, unreadable issue, or branch-name collision refuses with Coder's complete report, creates no branch, and begins no later work. An ambiguous destination asks one question before branch creation [[playbook-43](#playbook-43)] [[playbook-48](#playbook-48)].
- Every Coder outcome requires a matching `unchanged` receipt, including the question and separately governed answer continuation. A judge-authored `baseRevision` is rejected and every accepted matrix row publishes its confirmed marker and status while a fallback publishes neither [[playbook-12](#playbook-12)] [[playbook-49](#playbook-49)].
- Every terminal publishes its truthful description, and the source, GEARS, FSM, linked runtime, declarations, and registry agree on schema `3`, runtime ABI `1`, and the precise governed outcome matrix [[playbook-1](#playbook-1)] [[playbook-27](#playbook-27)] [[playbook-49](#playbook-49)].

#### playbook-51

When the PR conformance suites drive its real artifact-schema-3 runtime with Git worktrees and controlled GitHub responses, they shall fail unless the delivery scenarios prove these requirements:

- With no current HEAD, direct and nested PR stop before a player or push with the typed `repository-entry-failed` cause for the target [[playbook-44](#playbook-44)]. With a real HEAD and an unresolvable or mismatched supplied target, PR reaches the governed pre-push refusal [[playbook-44](#playbook-44)] [[playbook-48](#playbook-48)].
- Standalone PR with no supplied branch or revision uses the current attached non-default branch and HEAD and requires independent review and passing verification for that exact HEAD. A detached or default-branch checkout, a supplied branch, revision, repository or base that conflicts with the observed delivery target, a wrong existing pull-request target, or missing or stale review or verification refuses before any push. A rejected push stops delivery. Each refusal reaches `notPublished` with `status: 'not-merged'`, `reason: 'not-published'` and Coder's complete report [[playbook-44](#playbook-44)] [[playbook-48](#playbook-48)].
- Publication resolves the merge policy before any push or PR creation. Boss's requirement alone, the target repository's requirement alone, or both in agreement each pin that method. When neither requires a method, the policy is `repository`. Conflicting requirements or a required method ruled out by current GitHub rules ask one question naming the conflict and available choices through `needsBossReply`, with no remote mutation, and a resolving answer resumes the same publication call [[playbook-44](#playbook-44)] [[playbook-12](#playbook-12)] [[playbook-49](#playbook-49)].
- Initial publication from a dirty worktree pushes exactly the evaluated revision, including when newer than `lastCodeCommit`, without changing the index or worktree. When GitHub still reports the previous head, no check wait starts. After GitHub confirms the opened or reused pull request, the clean route starts its wait and the conditional route first records the pending report. If the confirmed head differs from that report’s revision, recording refuses and PR returns the published number and URL at `followUpUnrecorded`. Publication that cannot establish the exact head on the intended repository, delivery branch, and base reaches `notPublished` [[playbook-44](#playbook-44)] [[playbook-45](#playbook-45)] [[playbook-48](#playbook-48)].
- Open and reuse a PR through a nested CODE handoff. Only its implementation report is recorded, even when the ordinary request includes a design report. Stale or wrong-scope handoff evidence refuses before the push, and Judge fields or Coder prose cannot supply a pending report. Start direct PR after local delivery and after a failed PR run with the same candidate and sufficient review and verification evidence. Both can publish without importing a previous report, looking up its UUID or claiming another recording [[playbook-44](#playbook-44)] [[playbook-49](#playbook-49)] [[playbook-68](#playbook-68)].
- Every accepted publication and diagnosis outcome requires a matching `unchanged` receipt, including questions and their separately governed answer continuations [[playbook-12](#playbook-12)] [[playbook-49](#playbook-49)]. The `opened` result retains exact semantic `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, and `mergePolicy` with policy limited to `repository`, `merge`, `squash`, or `rebase`, and `publishedHead` solely from the receipt's observed HEAD. The complete opening report and original evaluated revision survive repairs and restore. Presentation cannot override the pins. Diagnosis reports remain opaque, and only accepted rows emit their confirmed marker and status [[playbook-44](#playbook-44)] [[playbook-49](#playbook-49)].
- Start the compiled PR workflow through its normal runtime entry and supply an otherwise valid `opened` reply through the Judge port. In separate runs, `pullRequest` values `108`, `"108"` and `"00108"` advance from `openPullRequest` to `waitForChecks` on one adjudication. The ledger retains the original candidate and an unspent correction budget, and both the saved wait context and its command carry `"108"` [[playbook-49](#playbook-49)] [[playbook-45](#playbook-45)]. Zero, a negative number, a fraction, an out-of-range integer, a boolean, and the string `"#108"` cannot start the wait [[playbook-49](#playbook-49)].
- The maintained artifact compiles the six named mechanical states as source-preserving, exit-status-routed scripts with inert bindings and no player or governance boundary. The shared `recordFollowUp` state routes back to the appropriate wait after opening or repair. Both exits are exercised, and missing values and values containing shell syntax cannot redirect or execute a command [[playbook-45](#playbook-45)].
- Initial and post-push check waits accept only the pinned head's checks or authoritative absence across all six appropriately spaced registration observations with no required check outstanding. An earlier revision's passing result, query error, or changed pull request cannot count as success [[playbook-45](#playbook-45)].
- A nonzero check wait diagnoses the exact head in a governed call. An affirmative transient diagnosis earns one `waitAgain` per published OID, and restoring the same head after that retry preserves the consumed allowance. A new confirmed OID gets its own allowance. A second repair requires evidence of a genuinely new remedy, and both repairs carry the original scope and committed verification and IR evidence, the exact published head, and prior repair context [[playbook-46](#playbook-46)] [[playbook-49](#playbook-49)].
- External blockers, identity mismatch, a repeated failure with no new remedy, or a second `waitAgain` for the same OID reach `checksFailed` without another wait, repair, or merge. The result carries `status: 'not-merged'`, `reason: 'checks-failed'` and the diagnostic `coderOutput`, and historical outputs without it remain readable [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- PR relays an authored child failure through `invoke.onError` and a resolved insufficient result through `onDone`, both to `fixFailed` with `status: 'not-merged'`, `reason: 'fix-failed'` and the exact `childResult`. A control-plane child failure parks with no terminal result [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- Only a canonical CODE success with review and passing verification advances a repair, by a non-force push of its exact descendant `finalEvaluatedRevision`, even when `lastCodeCommit` and player prose name other revisions. GitHub confirmation of that head routes through recording if the repair carries a follow-up or directly to the next wait otherwise. A checkout changed during suspension pushes nothing, and a rejected push or failure to observe the new head reaches `fixNotPublished` with `status: 'not-merged'` and `reason: 'fix-not-published'` [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- At both opening and repair, record the exact pending CODE report and source revision as inert data after reading the pinned PR body. Preserve existing text, including earlier reports. On retry after a lost body-edit acknowledgement, confirm the already recorded report without another push or edit. A changed pin, unreadable body or failed readback of the current report reaches `followUpUnrecorded` with `status: 'not-merged'`, `reason: 'follow-up-unrecorded'` and the open PR's number and URL, without starting a check wait [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- After a conditional opening followed by a clean CI repair, including across restore, verify exactly one recording at the opening head and none at the repair head. A conditional repair instead records only its own report at its new head [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)].
- Verify that the recording invocation declares the zero-exit confirmation for the pending report and publication pins. An acknowledged success consumes the pending report exactly once, including on replay. A clean route reaches the check wait without invoking the recording step [[playbook-45](#playbook-45)].
- Retry an interrupted fix publication from its saved position without an actor result. A still-current prior head permits the verified non-force push. After a lost acknowledgement, a confirmed candidate, or a candidate already at the remote ref while the PR head catches up, reaches the next check wait without a second push. Pin mismatch, divergence, or ambiguous evidence reaches `fixNotPublished` without another push or a check wait [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- An identity or checked-head change prevents merge submission. A required queue is used with the pinned method, and an incompatible queue policy blocks submission. Without a queue, a fixed method is honored and the open method uses the first permitted choice in merge, squash, rebase order. A zero submission exit with queue or auto-merge pending leaves delivery in progress until GitHub confirms the exact merge, an obstacle ends the wait, or the turn is cancelled. Refusal, observed acceptance loss or failure to confirm reaches `mergeUnconfirmed` with `status: 'merge-unconfirmed'` and no local update [[playbook-45](#playbook-45)] [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)].
- Retry an interrupted merge from its saved position without an actor result. The exact eligible open PR with no acceptance permits fresh submission. After a lost submission acknowledgement, the exact accepted PR is observed without resubmission, and the exact merged PR reaches local update without submission. A changed delivery, an unrelated merge, a closed unmerged PR, or observable loss of acceptance reaches `mergeUnconfirmed` without submission or local update [[playbook-45](#playbook-45)] [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)].
- GitHub confirmation of the exact merged delivery reaches `mergedLocalUpdated` or `mergedLocalNotUpdated`, both with `status: 'merged'` and the respective `localDefaultUpdated` value of `true` or `false`. A missing local default can be created at the verified tip, and an ahead default retains its commits. A blocked switch preserves staged, unstaged, untracked and ignored files. An open pull request using the delivered branch as its base prevents cleanup. PR requests no remote branch deletion, and cleanup failure cannot change either reported outcome [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)].
- Exercise every PR terminal and compare its actual output to the exact declared fields, values, and types, including pinned string `pullRequest` and its URL where declared. Fields appear only on their declared outputs, including `reason`, `localDefaultUpdated`, `childResult` and `coderOutput`. No output claims branch deletion or carries a merge-commit field [[playbook-48](#playbook-48)] [[playbook-47](#playbook-47)]. Every terminal publishes its truthful description, and the source, GEARS, FSM, linked runtime, declarations, and registry agree on schema `3`, runtime ABI `1`, and the precise governed outcome matrix [[playbook-1](#playbook-1)] [[playbook-27](#playbook-27)] [[playbook-49](#playbook-49)].

### Boss-reply suspension coverage

#### playbook-14

When a workflow FSM can receive a delegated-role question, its conformance suite shall fail unless the question parks execution, records that local role as its discriminated asker, and a matching Boss reply reenters only the originating state with the answer in context (verifying [[playbook-12](#playbook-12)]).

#### playbook-15

When a workflow FSM leaves or abandons a Boss-reply path, its conformance suite shall fail unless pending reply context is cleared on every non-resume transition (verifying [[playbook-13](#playbook-13)]).

#### playbook-31

When maintained-workflow conformance drives equivalent artifact-schema-3 deferred question chains through the shared factory's flat runtimes and its parallel DECIDE runtime, it shall fail unless both withhold the question until its logical operation is durable, start one authored continuation only from a valid exact-checkpoint answer, preserve one original baseline and cumulative receipt across repeated questions, keep invalid answers waiting, park another exit or checkpoint mismatch without a player, and restore an eligible exact-checkpoint wait without a player or judge; authored and generated DECIDE runtime siblings shall remain behaviorally identical (verifying [[playbook-30](#playbook-30)]).

#### playbook-56

When the DECIDE conformance suites drive its real artifact-schema-3 runtime over a nonempty baseline projection, they shall fail unless the exclusive merge call and its deferred continuation each end with the pre-existing-changes block naming the baseline's paths under their groups while both proposal calls receive none, and unless the prompt each `player.call.started` trace records is the prompt sent (verifying [[playbook-54](#playbook-54)]).
The suites shall further fail unless a rejected player port, a non-`ok` player result, a refused adjudication, and a mismatched merge receipt each publish their own cause from the failed state's status data, the control view, the exported snapshot, and — where the turn settles rather than rejects — the run result; unless a proposal that rejects, returns a malformed result, or returns a non-`ok` result while its sibling is still running publishes that proposal's cause on every surface with no abort; and unless a later Boss turn that leaves the failure in place and a restored snapshot still publish the cause its source runtime decided (verifying [[playbook-55](#playbook-55)]).

#### playbook-57

When the BRANCH and PR conformance suites drive their real artifact-schema-3 runtimes, whose compiled machines keep a JSON-safe record of a failure as `lastError`, they shall fail unless a rejected Coder port and an `error` Coder result each publish `player-failed` naming the Coder role and its bound player from the failed state's status data, the control view, the exported snapshot, and — where the turn settles rather than rejects — the run result (verifying [[playbook-55](#playbook-55)]).
