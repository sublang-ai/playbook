<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# playbook: Compiled Workflow Conformance

## Intent

This package specifies agreement among the maintained CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT sources, their local roles, GEARS and FSM artifacts, and compiled workflow behavior.

## External Behavior

### Source and artifact agreement

#### playbook-1

Where a maintained workflow source declares an opening `Roles:` list, delegated-role instructions, nested playbook calls, acting-result contracts, or workflow outcomes, its compiled GEARS shall be a spec package under [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md) that preserves the exact unique role list and every instruction, contract, and outcome in source order and states each workflow outcome as a requirement item.
The compiled FSM and runtime shall implement every preserved outcome.
The ordered action items shall be `code-1` through `code-3`, `review-1` through `review-4`, `decide-1` through `decide-4`, `dev-1` through `dev-6`, BRANCH's sequence (`branch-1`, `branch-14` through `branch-16`), PR’s sequence (`pr-1`, `pr-2`, `pr-40`, `pr-3` through `pr-7`), or `inspect-1`, respectively.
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

Where a delegated-role FSM state cites a GEARS action item [[playbook-1](#playbook-1)], its `input.role` and `meta.playbook.role` shall equal the canonical local id of the `Coder`, `Reviewer`, `Analyst`, or `Inspector` role under which that item is declared — `coder` for BRANCH's naming decision and PR's publication and check diagnosis and `inspector` for INSPECT — and the compiled state metadata shall define no host-binding or player-id field.

#### playbook-4

Where a workflow FSM declares an ordered transition arm, the arm shall be reachable by an input and context that satisfy its guard and falsify every earlier arm under XState first-match semantics.

#### playbook-66

Each SDLC workflow Source shall describe its behavior from the request and its own contract, identifying other playbooks only where it calls them [DR-118](../decisions/118-review-at-the-round-bound.md).
A called workflow shall apply the same contract regardless of sender, with no caller-specific header, prompt, mode, inferred kind or assumed next step.
Its registry intent and public catalog descriptions shall describe the same sender-independent contract.
Names of local roles, the session Captain and Boss retain their ordinary meanings.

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

#### playbook-68

Each prompt below shall carry its listed instruction on simplicity and scope, with the original request as both the goal and the limit [DR-118](../decisions/118-review-at-the-round-bound.md):

| Prompt | Required instruction |
| --- | --- |
| DEV planning [[playbook-52](#playbook-52)] | The plan and its note add no work to the request. |
| DECIDE's two proposals, in one instruction shared by both roles, and its synthesis [[playbook-22](#playbook-22)] | Choose the simplest reliable design, design nothing beyond the request, and replace a design that needs an exception for each caller or case. |
| Every CODE phase [[playbook-20](#playbook-20)] | Unrequested work is a defect, just like missing work. Choose the simplest reliable solution and replace a design that keeps needing exceptions or patches. |
| CODE's first phase [[playbook-20](#playbook-20)] | A new IR uses the fewest tasks the request needs. |
| Every REVIEW Reviewer round [[playbook-21](#playbook-21)] | Work beyond the requested intent and needless complexity are findings. No finding asks for work beyond the request. |
| REVIEW's Coder disposition [[playbook-62](#playbook-62)] | Rebut a finding that asks for work beyond the request. Fix each root cause in the simplest reliable way and replace the design when fixes keep adding exceptions or patches. |
| PR check diagnosis and its coding request [[playbook-46](#playbook-46)] | Choose the simplest remedy that reliably fixes the cause within the original request. |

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

When CODE receives a coding request, it shall complete one direct implementation phase or the required IR phases, taking each phase's commit from its qualifying receipt [[playbook-32](#playbook-32)] ([DR-102](../decisions/102-code-reviews-the-intent-once.md)):

- Continue an identified unfinished IR from its next unfinished task. For a new change create an IR if the request requires one or the work needs multiple commits. Otherwise implement the change directly.
- Treat documentation or status work implementing no unfinished task as a new change. Never reopen a completed task or infer owner acceptance.
- Record obligations assigned by the request in any new IR, settle them in the assigned task, and report each disposition with its location or evidence in the phase commit.
- After a new IR or nonfinal task, continue to the next task. The later task prompt explains that the whole intent receives one independent review after implementation, so Coder asks Boss for no interim review.
- After the direct or final task, call REVIEW once over the full scope supplied in the request and all phase commits. Relay the original request with its criteria, intended use and required checks [[playbook-63](#playbook-63)], the phase commits oldest first as comma-separated text, the resulting repository state, final Coder output and any IR number. Use the receipt-owned sequence even when restored context predates its formatted text.

#### playbook-63

When CODE receives a coding request, CODE shall require Coder to define and complete implementation verification as follows ([DR-116](../decisions/116-end-to-end-development.md)):

- A new IR names the required checks in its Verification section as runnable commands or reproducible procedures.
- In the final IR task, Coder executes every test named in the IR's Verification, including tests described as procedures or assertions. A prerequisite outside the assigned task stays pending until it occurs.
- In the direct phase, Coder executes the applicable checks or explains why the change has none.
- Include every required check supplied by the request and retain its original IR reference where given, applying the ordinary direct or IR rule [[playbook-20](#playbook-20)].
- For a direct phase or final IR task, Coder fixes failures and establishes a passing result for every required check before completing the phase, counting only executions whose repository inputs match the phase commit and excluding any uncommitted content that would affect the result.
- The phase commit and final Coder output relayed to REVIEW [[playbook-20](#playbook-20)] record the executed commands or procedures and their results, and the final IR task's commit identifies the IR unambiguously at that revision.

#### playbook-24

When REVIEW completes the correlated call [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)], CODE shall validate the closed assessment record [[playbook-26](#playbook-26)] and route solely on its verdict:

| Verdict | Exact CODE output |
| --- | --- |
| `clean` | `{status:'complete',lastCodeCommit,finalEvaluatedRevision,allReviewsPassed:true}` |
| `ready-with-findings` | `{status:'ready-with-findings',lastCodeCommit,finalEvaluatedRevision,reviewerOutput}` |
| `blocked` | `{status:'review-blocked',lastCodeCommit,assessment}`, where `assessment` is the entire returned record with `verdict:'blocked'`. |

CODE shall take `lastCodeCommit` from its last accepted phase receipt and copy the evaluated revision and report, where returned, verbatim from REVIEW.
An authored child failure or abort, or invalid terminal output, shall return `{status:'review-failed',lastCodeCommit,error}` with the compact error.
A control-plane failure outside the child result contract shall park CODE with that error [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].

#### playbook-21

When REVIEW receives an ordinary request on direct or nested entry with a committed HEAD [[playbook-cli-109](playbook-cli.md#playbook-cli-109)], it shall evaluate the requested committed scope against the supplied intent, criteria, checks and intended use [DR-118](../decisions/118-review-at-the-round-bound.md).
Reviewer shall resolve the scope from the request and Git history, asking one specific question when ambiguity prevents review and resuming the same round with the answer [[playbook-12](#playbook-12)].
Each round shall use the original request and the cumulative committed state, including every review-fix commit.
For remaining findings Reviewer shall explain the effect on the stated use and what would settle each one, accounting for each prior disposition.
A fix or rebuttal settles a concern only when its evidence resolves it.
Severity labels, finding counts and repeated rebuttals establish no readiness.
A progress report, status update or promise of later work supplies no completed assessment.

#### playbook-64

Where the request requires checks, REVIEW shall require passing evidence for their definitions and repository inputs at the evaluated revision [[playbook-26](#playbook-26)].
Missing, failed or stale evidence for a required check, including a pass dependent on uncommitted inputs, shall itself be a blocking finding.
When making a review fix, Coder shall rerun checks whose inputs or definitions changed, obtain passing results for missing, failed or stale required checks on inputs matching the fix commit, and record the commands or procedures and results in the commit and disposition with any applicable reference from the request.
An earlier pass may carry forward only while its definition and inputs match.

#### playbook-26

When REVIEW finishes an assessment of the cumulative scope [[playbook-21](#playbook-21)], it shall return exactly `{verdict,evaluatedRevision,reviewerOutput}` [DR-118](../decisions/118-review-at-the-round-bound.md):

| Field | Authority and value |
| --- | --- |
| `verdict` | The accepted Reviewer outcome determines `clean` when no finding remains, including verification findings [[playbook-64](#playbook-64)], `ready-with-findings` when every remaining finding affirmatively permits the stated use and its settlement is explained, and `blocked` otherwise. Findings without a stated use yield `blocked`. |
| `evaluatedRevision` | Full lowercase Git OID (40 or 64 hex digits) observed at HEAD in the matching unchanged receipt [DR-045](../decisions/045-unchanged-receipt-revision-authority.md). |
| `reviewerOutput` | Complete, nonblank canonical final text of the accepted Reviewer exchange [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)]. |

All three verdicts shall complete the child successfully under the terminal contract [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)], leaving acceptance to each caller.
An incomplete exchange, abort or execution failure shall supply no assessment.

#### playbook-62

When a Reviewer round finishes, REVIEW shall end on `clean` at any round and otherwise send every finding to Coder before the third round ([DR-102](../decisions/102-code-reviews-the-intent-once.md)).
Coder shall receive the complete request and findings, make one new review-fix commit for accepted findings or rebut all with evidence and no commit, and return the disposition to Reviewer with the receipt-owned commit if any [[playbook-34](#playbook-34)].
At the third round REVIEW shall return the verdict and evidence [[playbook-26](#playbook-26)] with no fourth round, additional disposition or approval wait.
Restarting the first round on Boss interruption clears prior round data and resets its count to one.
Redoing a later round retains its count and preceding findings and disposition.

#### playbook-22

When DECIDE receives a topic, it shall obtain concurrent independent proposals under [[playbook-36](#playbook-36)], reveal neither until both are complete, and have Coder synthesize them into one receipt-proven decision commit.
After synthesis DECIDE shall call REVIEW once with the original topic and intended use supplied, the decision commit and resulting state, Coder's independent proposal and synthesis output, asking whether the decision meets the intent and settles the choices the request requires.

#### playbook-25

When REVIEW completes the correlated call [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)], DECIDE shall validate the closed assessment record [[playbook-26](#playbook-26)] and route solely on its verdict:

| Verdict | Exact DECIDE output |
| --- | --- |
| `clean` | `{status:'complete',decideCommit,evaluatedRevision}` |
| `ready-with-findings` | `{status:'ready-with-findings',decideCommit,evaluatedRevision,reviewerOutput}` |
| `blocked` | `{status:'review-blocked',lastDecideCommit,assessment}`, where `assessment` is the entire returned record with `verdict:'blocked'`. |

DECIDE shall take its own commit from the synthesis receipt and copy the evaluated revision and report, where returned, verbatim from REVIEW.
An authored child failure or abort, or invalid terminal output, shall return `{status:'review-failed',lastDecideCommit,reviewStatus,error?}` with `reviewStatus` equal to `aborted` for a child abort and `error` otherwise, and the compact error for an invalid result or execution error, or for an abort that supplies one.
A control-plane failure outside the child result contract shall park DECIDE with that error [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].

#### playbook-38

When DEV receives a development request, DEV shall relay it with relevant discussion and run results to Analyst and accept only an affirmatively supported outcome under [[playbook-39](#playbook-39)].
The Analyst shall choose one of the following outcomes using that input, any named issue and its comments, and the repository facts needed for that choice ([DR-116](../decisions/116-end-to-end-development.md)):

- **Needs Boss reply.** Ask one question under [[playbook-52](#playbook-52)] when a routing choice remains unresolved. If a configured remote cannot support delivery as requested, identify the obstacle and ask for the routing choice that remains.
- **Discussion complete.** After a Boss reply settling that no work is wanted, complete without a child call or repository change.
- **Code or decide then code.** Use a plain path only when Boss asks for local work or there is no remote. Choose DECIDE when the work depends on an open or contradicted design decision. Otherwise choose CODE.
- **Code via pull request or decide then code via pull request.** Apply the same design choice when the repository has a remote and Boss has authorized development without limiting delivery to local work. The PR path prepares a delivery branch, opens or reuses its matching PR and merges on green. Carry an explicit continuation request in the plan with the exact branch name [[playbook-43](#playbook-43)]. Ask one route question before branch preparation if a requested existing PR or a hold on merging conflicts with that path. No issue or separate request to publish is required. Resolve the GitHub destination and default base read-only. A missing base, unavailable access or unsupported remote is an obstacle to resolve. For creation and continuation alike, identify any commits the PR would publish outside the requested scope and ask whether to include them or choose a different route. Earlier commits within scope need no further authorization.

DEV shall carry out the selected path itself without returning to the session Captain for another routing decision:

- On a PR path, first call BRANCH with the request, relevant discussion and verbatim planning result carrying the intended destination. Require canonical `branched` or `continued` success [[playbook-48](#playbook-48)] before calling CODE or DECIDE.
- When the route requires design, call DECIDE with the request, discussion and verbatim plan. State that implementation follows, that an already decided correction can be assigned to the first implementation task, and that a missing, wrong or contradictory decision blocks implementation.
- Accept either DECIDE success under [[playbook-25](#playbook-25)] and include its decision commit and evaluated revision in the CODE request. For a success with findings, quote the entire report, assign settlement to the first actual implementation task, and require evidence at that commit and the final evaluated revision [[playbook-20](#playbook-20)].
- Call CODE with the request, relevant discussion and verbatim planning result, adding no IR requirement so that CODE's rule decides between a direct change and an IR [[playbook-20](#playbook-20)], and require a clean, verified assessment of the entire authorized change. Include the design commit and its review fixes whenever design ran. For PR delivery specify the full change from the merge base with the intended target through the candidate, including authorized commits already present at branch entry.
- After CODE returns its clean success [[playbook-24](#playbook-24)] with passing verification [[playbook-63](#playbook-63)], complete the local path with that result. On the PR path call PR only after the same clean success, with the request, relevant discussion, verbatim planning result carrying the intended destination, BRANCH's issue or request summary, branch and base revision, the delivery scope DEV supplied to CODE, and CODE's single clean result with the last implementation commit and final evaluated revision. This result supplies the review evidence for PR admission [[playbook-44](#playbook-44)]. DEV completes with PR's canonical success result.
- Take the summary and child-proven identities solely from the respective children's canonical structured results.
- An authored child abort, failure or insufficient success stops the path and relays that result. A child failure outside its authored contract parks DEV with its control-plane error.

#### playbook-43

When BRANCH receives a development request, it shall require an existing commit through the host's `existing-work` entry [[playbook-cli-109](playbook-cli.md#playbook-cli-109)] and relay the complete request in one short, read-only Coder call for the naming decision [DR-050](../decisions/050-pull-request-delivery.md):

- Identify the delivery remote, its GitHub repository and any requested destination and default base. Limit lookup to missing remote and issue context. Leave verification and checkout to scripts [[playbook-72](#playbook-72)].
- Summarize the request or the named issue and its comments. Reuse facts from a successful read for this request when supplied. Otherwise read the issue with `gh issue view --comments --json title,body,comments`, using its URL as given or resolving its number in the delivery repository with `--repo`.
- Require affirmative support for one outcome [[playbook-49](#playbook-49)] without a fixed reply format.
  - **New branch** by default. Choose `issue-N-short-kebab-slug` for issue N or a short kebab-case request slug otherwise.
  - **Continue** only when Boss explicitly asks to continue work on a named existing branch. Retain the exact name, including any slashes. A mention, the current checkout or a name collision alone never authorizes continuation.
  - **Refused** with the complete reason for a missing or unreadable issue or a conflicting destination.
  - **Needs Boss reply** for ambiguity in the operation, destination, issue or work. Ask one specific question before any script runs [[playbook-12](#playbook-12)].
- Preserve the starting commit, index and all staged, unstaged and untracked content throughout branch preparation, without pulling, resetting, stashing or committing [DR-116](../decisions/116-end-to-end-development.md).

#### playbook-72

When BRANCH accepts a new branch or continuation decision [[playbook-43](#playbook-43)], the maintained artifact shall execute the corresponding script steps under [DR-016](../decisions/016-script-actors-and-optimize-pass.md):

- Run one static POSIX command per step, binding only required values from the accepted arm [[playbook-49](#playbook-49)] as inert single-quoted literals. Invoke no player or judge.
- For either read-only check require HEAD at `baseRevision`, a valid literal Git branch name, a match between the remote's effective push URL and the retained GitHub repository, successful `gh auth status` for its host and a matching `gh repo view HOST/OWNER/REPO --json nameWithOwner,defaultBranchRef` with a nonempty default branch. Enforce every supplied destination constraint.
- Treat missing or invalid inputs and lookup errors as failures. Only a successful lookup proving absence can establish that a name is free. Never fall back between operations.
- Route by exit status alone [[playbook-48](#playbook-48)]. Record the failed check in the script's diagnostics. Keep command output in telemetry [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)].
- On recovery consume an admissible saved result without re-execution [[recovery-3](recovery.md#recovery-3)]. Apply the same write checks on every invocation of `switchNewBranch`. An existing branch at the expected commit never proves a previous attempt succeeded.

| Action and state | Required operation | Zero exit | Nonzero exit |
| --- | --- | --- | --- |
| `branch-14` · `checkNewBranch` | Read-only checks, including the naming rule [[playbook-43](#playbook-43)] and confirmed absence of the exact branch ref both locally and at the push destination | `switchNewBranch` | `checksRefused` |
| `branch-15` · `switchNewBranch` | Recheck HEAD, push destination and local and remote name availability immediately before non-overwriting `git switch -c` at the current commit. Confirm the exact attached ref and unchanged commit | `branched` | `checkoutUnconfirmed` |
| `branch-16` · `checkContinuation` | Read-only checks, including exact equality of symbolic HEAD to `refs/heads/<branch>` and inequality of the branch to the default. Never create or switch | `continued` | `checksRefused` |

#### playbook-44

When PR receives a delivery request, PR shall enter through the host's committed-HEAD prerequisite [[playbook-cli-109](playbook-cli.md#playbook-cli-109)], then relay the complete input to Coder, including any supplied issue summary, branch, base revision, last implementation commit, exact final evaluated revision, and intended destination, in one governed call and accept only an affirmatively supported outcome among opened, reported merged, not published, and needs Boss reply, with the local HEAD, index, and worktree preserved [DR-122](../decisions/122-pr-follows-github.md):

- Coder shall take the attached non-default branch and its full HEAD OID as the candidate. Any supplied branch, final evaluated revision, repository and target branch must match that delivery. A supplied branch entry revision or last implementation commit must be on the candidate's ancestry, in that order when both are supplied. The proposed scope is the full change from the merge base with the target branch to the candidate.
- On entry and continuation, Coder shall read GitHub before writing, including open, closed and merged pull requests for the delivery branch. Keep any PR number and URL already established for this attempt. Match both repositories, head and default base branches and the full candidate OID. Refuse a conflicting open destination. Never infer delivery from a branch name, a push acknowledgement, a check result or the absence of an open PR.
- For an unambiguous exact merge, even if the branch has since been removed remotely, Coder shall report the identities and observed state without publishing, reconstructing review evidence or choosing a merge method. The `reportedMerged` arm authorizes only independent confirmation [[playbook-47](#playbook-47)].
- Reuse a matching open PR. Advance an older head only by the verified non-force publication below. If only a closed unmerged PR or a merge of a different head remains, use `needsBossReply` to ask whether to publish a new PR or stop. Ask which delivery to use if matches compete. Wait without reopening, replacing or pushing [[playbook-12](#playbook-12)]. A replacement authorization covers only the identified prior PR. Recheck for subsequent work and apply every publication prerequisite. Boss can instead end the run through the host [[playbook-captain-62](playbook-captain.md#playbook-captain-62)].
- For new and reused open deliveries Coder shall resolve `mergePolicy` before publication or acceptance, using a method required by Boss, by the target repository, or by both in agreement. If neither source requires a method, use `repository` and leave the choice to the base rules at submission [[playbook-47](#playbook-47)]. Coder shall check any fixed method against the target's current GitHub rules.
- Before publication or reuse of an open PR, Coder shall ask for a supported remote when either effective fetch or push URL cannot be validated by the repair and cleanup steps. Both accept HTTPS without user information, ssh://git@host/owner/repo, or git@host:owner/repo with the literal pinned host and optional .git suffix.
- Before publication or accepting an existing open delivery, Coder shall confirm clean independent review and recorded passing verification for the proposed scope at that exact OID, including fresh evidence for inputs changed by review fixes [[playbook-63](#playbook-63)] [[playbook-64](#playbook-64)]. Compare the scope of the review request and the returned evaluated revision with the proposal. A matching revision alone cannot establish coverage. Coder shall push that OID to the delivery branch ref on the selected remote by ordinary non-force push only if the remote ref does not already carry it, then ensure the upstream matches. After an uncertain write, read GitHub again before attempting any remaining work.
- Where no matching PR exists and the history permits creation, Coder shall open one against that base with a title naming the change and a body summarizing the proposed change through the evaluated revision, the verification the commits report, and a closing reference to the identified issue, qualified with its owner and repository for a cross-repository issue.
- Coder shall read the resulting PR on GitHub, applying the same identity, merge and closure rules if its state has changed. Report its number, URL, base and head repositories and branches, exact head OID, observed state and the commits GitHub confirms it carries. For an open PR include the resolved policy and original verification evidence [[playbook-46](#playbook-46)]. Stop at the report, without waiting for checks, requesting a merge, merging or changing checkout.
- Match the delivery facts regardless of wording or extra work already done. `opened` covers both new and existing publication with nothing left to push, whatever the checks or pending merge request. Pass its pins [[playbook-49](#playbook-49)] to the check wait [[playbook-45](#playbook-45)]. An exact merge reported after the Coder went beyond the opening instructions still takes `reportedMerged`. Neither arm proves delivery.
- For not published — including a mismatched checkout or destination, an unresolved or mismatched supplied revision, missing or stale evidence required for publication, a definitively rejected publication with no matching delivery, or a PR that cannot be opened or confirmed — PR terminates with Coder's complete report and its reason, opening nothing further.
- For needs Boss reply, Coder asks one question before pushing or opening anything when the issue, branch or target is unresolved, Boss and repository requirements disagree, the request imposes a hold outside the supported merge policy, or GitHub's current rules prevent the required method. The question names the choice or conflict and available alternatives [[playbook-12](#playbook-12)].
- No particular wording or format of Coder's reply is required. Where a report lacks identifiable facts, seek only the missing evidence under [[call-continuation-9](call-continuation.md#call-continuation-9)] without repeating publication.

#### playbook-45

Where PR waits for checks, publishes a fix, waits for the new head's checks, merges, or updates the local default branch, the maintained artifact shall compile that action into one `script` state running exactly one static POSIX command in the repository with zero and nonzero exits and no player, judge, adjudication, or governance boundary [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)]:

| Item | Step | Exit zero establishes | Exit nonzero routes |
| --- | --- | --- | --- |
| `pr-2` | check wait | checks passed or the exact head merged [[playbook-70](#playbook-70)] | diagnose the check wait under [[playbook-46](#playbook-46)] |
| `pr-4` | fix publication | the pinned pull request now has the exact newly evaluated head | check for an intervening merge before `fixNotPublished` [[playbook-47](#playbook-47)] |
| `pr-5` | check wait after fix publication | checks passed or the exact repaired head merged [[playbook-70](#playbook-70)] | diagnose the check wait under [[playbook-46](#playbook-46)] |
| `pr-6` | merge and observe acceptance | GitHub confirms `MERGED` for the pinned pull request and exact published head [[playbook-47](#playbook-47)] | retained failure or merge unconfirmed [[playbook-47](#playbook-47)] |
| `pr-7` | safe local update and cleanup | the local default branch was updated to include the merge | local default not updated [[playbook-47](#playbook-47)] |

- The optimized GEARS shall carry `Captain shall run:` in exactly `pr-2`, `pr-4`, `pr-5`, `pr-6`, and `pr-7` and carry no `## Optimizations` section [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md).
- Each step shall take its delivery identities and, for submission, merge policy from the accepted opening arm [[playbook-49](#playbook-49)], using the current published head after a confirmed repair [[playbook-46](#playbook-46)]. It shall bind only required values as inert single-quoted shell literals, pass them as data and refuse missing or invalid values. Script output remains telemetry and does not enter machine context or a prompt [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)].
- For `pr-6` bind the delivery identities plus one required `<merge-action>` word from `mergeAction`. Retain `confirm-only` for a reported merge or a retained failure [[playbook-47](#playbook-47)], otherwise the accepted `mergePolicy` value (`repository`, `merge`, `squash` or `rebase`) after the check wait. Pass no separate policy or failure to the command. Never default a missing or invalid action to submission.
- The FSM shall keep the action and any retained terminal and payload across retry of that confirmation. Re-entering any step before merge confirmation, including by a Boss jump, shall immediately clear the old merge action, retained failure and its child result. No jump back to merge may use the previous action. Only a fresh wait success, merge report or retained failure may set the next action. Route `pr-6` exit zero to local update. On nonzero route to that retained terminal with its payload when present, otherwise to `mergeUnconfirmed` [[playbook-48](#playbook-48)].
- Each check wait shall apply [[playbook-70](#playbook-70)] to the exact published head. For an open PR without pending acceptance, require passing checks on that head alone. Six consecutive successful rollups ten seconds apart that cannot establish the requirements cause diagnosis on the sixth observation. An absence of checks counts as passed only with six authoritative observations of no checks ten seconds apart and confirmation that no required check is outstanding.
- PR shall admit a Boss jump to fix publication only while the reviewed candidate differs from the published head. Once publication is confirmed [[playbook-46](#playbook-46)], a jump to publish that candidate again shall leave the current step undisturbed.
- Fix publication shall validate the effective push URL using the supported URL forms checked at opening [[playbook-44](#playbook-44)].
- On entry and on retry without a saved result [[recovery-3](recovery.md#recovery-3)], fix publication shall require the candidate's canonical CODE success and strict descent from the prior published head [[playbook-46](#playbook-46)], then check the pinned PR number, URL, base repository and branch, head repository and branch and head OID. A push also requires the PR to be open and the remote head ref confirmed:
  - When GitHub confirms the exact PR already merged at the candidate OID on entry or during confirmation, exit successfully without another push, even if the remote ref has been removed.
  - For the remaining cases require an open PR. When it and its remote head ref already show the candidate, exit successfully without another push.
  - When the remote head ref shows the candidate and the PR still shows the prior head, wait for PR confirmation without pushing.
  - When both show the prior head, verify the local delivery branch is checked out at the candidate and the push destination is the pinned repository, then push the exact candidate to the pinned branch by ordinary non-force push and wait for confirmation.
  - If the push acknowledgement is lost, observe the remote before settling. For a still open PR, accept only the candidate on the exact PR and its remote head ref, with at most twelve queries five seconds apart.
  - An invalid candidate, identity mismatch, unexpected head, ambiguous observation, rejected push, or unconfirmed publication exits nonzero without starting a check wait.
- An unoptimized compile is a valid GEARS package whose mechanical steps run through the host Captain's own tools, but it is not the maintained artifact.

#### playbook-70

When either check wait starts or resumes [[playbook-45](#playbook-45)], PR shall observe GitHub before acting and keep checking the PR number and URL, both repositories and branches and the published OID on every observation [DR-122](../decisions/122-pr-follows-github.md):

- An exact merge at any observation exits zero immediately for independent merge confirmation [[playbook-47](#playbook-47)]. An identity mismatch, ambiguous observation or closed unmerged PR exits nonzero without submission.
- For unreadable GitHub evidence, retry five seconds apart without submitting, repeating a request or inferring withdrawal, as in [[playbook-47](#playbook-47)]. A readable observation resets the failure count. The sixth consecutive failed observation makes acceptance unverifiable and exits nonzero for diagnosis.
- On the first confirmed open observation, before waiting for checks, request auto-merge for a non-draft PR if the feature is enabled and compatible with the current default base, merge method and required queue [[playbook-47](#playbook-47)]. If GitHub cannot enforce that policy for the expected head, skip enablement. Supply the expected head OID and the permitted method, including the repository choice when no method is fixed. A required queue must enforce a compatible method. Use an operation that can only enable auto-merge. Never substitute a direct merge during the wait.
- Do not submit over a pending request, queue entry, observed withdrawal or incompatible policy. After an attempt, including a lost response, read GitHub again. Never infer acceptance from the command's exit. Unavailable, incompatible or declined enablement with no standing or lost acceptance leaves the ordinary check and merge path in force. Resolve uncertainty by observation before any further submission.
- With compatible acceptance pending, GitHub's required checks govern. Diagnose a failed required check, keep observing pending requirements under ordinary cancellation [[playbook-runtime-13](playbook-runtime.md#playbook-runtime-13)], and start no repair for a nonrequired failure alone. While requirements remain uncertain, any running check or pending rollup resets the registration count, including work not marked required. Only a named required check missing for six consecutive readable, idle observations ten seconds apart triggers registration diagnosis. No acceptance waives identity checks or proves a merge.
- With compatible acceptance and a workflow or code-scanning rule without a named check, keep waiting while any check runs or the rollup is pending, even if all named checks passed. With no checks, require the six observations establishing absence [[playbook-45](#playbook-45)]. Once the required checks pass or absence is established, continue to merge observation without requiring clean mergeability [[playbook-47](#playbook-47)]. With compatible acceptance and no such rule, proceed as soon as the required checks pass.
- With no pending or lost acceptance, running checks wait, passing checks lead to merge and failed checks go to diagnosis [[playbook-46](#playbook-46)]. On a retry or new repair head, re-evaluate current evidence without duplicating or withdrawing a request. If acceptance is incompatible or lost [[playbook-47](#playbook-47)] or unverifiable under the read limit above, exit nonzero for diagnosis [[playbook-46](#playbook-46)] without resubmission.

#### playbook-46

When either check wait exits nonzero, PR shall ask Coder in the `unchanged`-governed diagnosis action `pr-40` [[playbook-49](#playbook-49)] to examine GitHub evidence for the pinned pull request and exact published head, the matching local checkout, and prior repair attempts on that pull request, then act on the affirmatively supported diagnosis [DR-116](../decisions/116-end-to-end-development.md):

- If GitHub now shows the exact PR merged, Coder shall report that observation for read-only confirmation [[playbook-47](#playbook-47)] before any repair.
- Recheck standing requests and the withdrawal and queue history for this head [[playbook-70](#playbook-70)]. Unless the exact merge is now observed, diagnose incompatible or lost acceptance, or acceptance still unverifiable after the wait exhausted its six reads, as `blocked` and retain `checksFailed` for confirmation. Start no repair or extra wait in those cases.
- For actionable, Coder identifies the failing check, the repository cause and a remedy supported by current evidence that prior attempts have not exhausted. PR calls nested `code` only while the PR remains open and the delivery pins still match and retains the diagnosis, remedy and resulting revision in the repair history used by later diagnoses.
- For `waitAgain`, Coder reports evidence of pending same-head checks or a cleared transient cause. PR records the OID in machine context before repeating the wait once. On a further `waitAgain` for that OID, including after restore, PR retains `checksFailed` with that report [[playbook-49](#playbook-49)].
- For blocked, Coder names the failing check where known and explains the external blocker, missing or mismatched evidence, or absence of a new remedy after a failed repair or an exhausted wait. PR retains `checksFailed` with that report.
- Each coding request shall relay the original request, diagnosis, pull request, branch, exact published revision under check, and prior repair attempts. It shall retain the original evaluated OID and verification evidence accepted at opening, including the record from the last `code`-owned commit when supplied and the original IR's identity and Verification obligations when applicable [[playbook-63](#playbook-63)] [[playbook-44](#playbook-44)].
- The coding request shall require `code` to confirm the pinned checkout before making changes, including after a suspension, address only the diagnosed cause in the repository, and obtain a clean independent assessment of the full proposed delivery with the original verification obligations satisfied at the repaired revision [[playbook-63](#playbook-63)].
- PR shall take the candidate repair OID only from the clean `code` result's `finalEvaluatedRevision` [[playbook-24](#playbook-24)]. It qualifies for publication only as a strict descendant of the current published head after verification [[playbook-63](#playbook-63)] and independent review [[playbook-20](#playbook-20)] [[playbook-26](#playbook-26)].
- For an authored `code` abort, failure or insufficient result, retain `fixFailed` and the canonical child result.
- A nested `code` failure outside that authored result contract parks PR as failed retaining the control-plane error.
- On failed fix publication retain `fixNotPublished`. Only the success exit confirming GitHub has the candidate OID [[playbook-45](#playbook-45)] assigns that OID to `publishedHead` and starts the next check wait. The other delivery pins and original verification scope survive repairs and resumption.
- Before returning `checksFailed`, `fixFailed` or `fixNotPublished`, PR shall use the same read-only merge confirmation [[playbook-47](#playbook-47)] with the last confirmed published head, keeping the intended failure and its exact payload across interruption. Unless that head merged, return the retained failure [[playbook-48](#playbook-48)] without altering the pull request.

#### playbook-47

When PR reaches merge after a successful check wait [[playbook-45](#playbook-45)] or for confirmation alone, PR shall observe GitHub on entry and on retry without a saved result [[recovery-3](recovery.md#recovery-3)], matching the number, URL, base repository and branch, and head repository, branch and published OID against the PR record [DR-122](../decisions/122-pr-follows-github.md):

- An exact `MERGED` observation takes precedence, even with unavailable checks or a deleted remote branch. It establishes success without submission, independently of local checkout or cleanup.
- In either mode, including after submission, if GitHub evidence needed for the decision cannot be read, retry the observation every five seconds under ordinary cancellation [[playbook-runtime-13](playbook-runtime.md#playbook-runtime-13)] without submitting or inferring loss of acceptance. Count the first failure and exit nonzero on the sixth consecutive failed observation. A readable observation resets the count.
- In `confirm-only` mode [[playbook-45](#playbook-45)] for `reportedMerged` [[playbook-49](#playbook-49)] or a retained failure [[playbook-46](#playbook-46)], exit nonzero on the first readable observation without an exact merge. Never submit, enqueue or enable anything.
- Otherwise, exit nonzero for a merge blocker. A merge blocker is exactly one of the following conditions:
  - The PR is closed without merging, is a draft or has a merge conflict (`DIRTY`).
  - A delivery pin or the default base changed.
  - The current rules preclude the method or required queue, or a standing request or queue entry is incompatible with them.
  - Acceptance was lost.
  - A required check on the published head has failed, even if it passed during the check wait [[playbook-70](#playbook-70)].
  - A successful read leaves the evidence needed to establish identity, PR state, acceptance or policy missing or ambiguous, or the read retries above are exhausted.
- Acceptance means a standing auto-merge request compatible with the retained policy and current base rules, or an entry for that PR and head in a compatible queue in `QUEUED`, `AWAITING_CHECKS`, `MERGEABLE` or `LOCKED`. Loss means previously observed acceptance has disappeared without replacement or GitHub records a withdrawal or removal applicable to this head with no subsequent acceptance, including on retry.
- While acceptance stands without a merge blocker, poll every five seconds under ordinary script cancellation [[playbook-runtime-13](playbook-runtime.md#playbook-runtime-13)], rechecking the same pins and policy without resubmitting. Outstanding reviews, requested changes, a strict base ahead of the head, pending checks and mergeability `BLOCKED`, `BEHIND` or `UNKNOWN` do not end this wait.
- Only before submission, with neither pending acceptance nor a merge blocker, reobserve `UNKNOWN` mergeability at five-second intervals for at most six observations. On the sixth consecutive `UNKNOWN`, exit nonzero. Re-evaluate the earlier cases first on every observation.
- Local update shall validate its fetch URL using the supported URL forms checked at opening [[playbook-44](#playbook-44)].
- Submit only after passing checks for that head and when GitHub confirms the exact PR is open and eligible to accept a merge request into the current default branch, with no acceptance pending and no evidence of lost acceptance. PR shall use the checked OID as the server-side precondition, honor the retained `mergePolicy` [[playbook-44](#playbook-44)] and current base rules, and use the required GitHub merge queue where applicable. Outside a queue, use the fixed method if specified, otherwise the first permitted method in the order merge commit, squash, rebase. GitHub closes the linked issue on merge. PR shall bypass no protection.
- With no pending acceptance, if submission is ineligible after the preceding checks, exit nonzero. After submission, including a refusal or lost acknowledgement, observe the same delivery again. Only the exact merge or compatible pending acceptance can progress. Otherwise exit nonzero without another submission or local update [[playbook-45](#playbook-45)].
- After confirmed merge, PR shall attempt to check out the local default branch and fast-forward it to include the merge only while it can preserve pre-existing work, without resets, stashes, or forced checkout. PR may create an absent local default at the verified remote tip. A checked-out local default that already contains that tip satisfies the update with its commits preserved. A blocked local update reports `localDefaultUpdated: false` and delivery remains successful.
- PR shall attempt only safe branch cleanup after merge confirmation, preserving a branch whose ref has moved, whose removal could lose local work, or which is still the base of another open pull request, and preserving it whenever cleanup safety cannot be determined. PR leaves remote branch deletion to repository policy. Cleanup does not determine either the merge result or the local update result.
- The merged result reports the pull request number and URL and whether the local default branch was updated. It claims no branch deletion and carries no merge-commit identity.

#### playbook-48

Where BRANCH or PR runs under artifact schema `3`, its compiled FSM shall declare exactly these final states, each with the terminal kind of [[playbook-41](#playbook-41)] and the output that its entering step proves:

| Workflow | Final state | Kind | Output | Entered by |
| --- | --- | --- | --- | --- |
| BRANCH | `branched` | success | `status: 'branched'`; semantic `branch` and `issueSummary`; effect `baseRevision` | confirmed creation and checkout [[playbook-72](#playbook-72)] |
| BRANCH | `continued` | success | `status: 'continued'`; semantic `branch` and `issueSummary`; effect `baseRevision` | verified continuation on the attached branch [[playbook-72](#playbook-72)] |
| BRANCH | `refused` | failure | `status: 'refused'`; verbatim `coderOutput` | refused [[playbook-43](#playbook-43)] |
| BRANCH | `checksRefused` | failure | `status: 'refused'`; `reason: 'new-branch-checks-failed'` or `'continuation-checks-failed'` according to the failed step | read-only check exit nonzero [[playbook-72](#playbook-72)] |
| BRANCH | `checkoutUnconfirmed` | failure | `status: 'checkout-unconfirmed'`; `branch` | creation or checkout could not be confirmed [[playbook-72](#playbook-72)] |
| PR | `mergedLocalUpdated` | success | `status: 'merged'`; semantic `pullRequest` and `pullRequestUrl`; `localDefaultUpdated: true` | local update exit zero [[playbook-47](#playbook-47)] |
| PR | `mergedLocalNotUpdated` | success | as `mergedLocalUpdated` with `localDefaultUpdated: false` | local update exit nonzero [[playbook-47](#playbook-47)] |
| PR | `notPublished` | failure | `status: 'not-merged'`; `reason: 'not-published'`; verbatim `coderOutput` | not published [[playbook-44](#playbook-44)] |
| PR | `fixFailed` | failure | `status: 'not-merged'`; `reason: 'fix-failed'`; `pullRequest`; `pullRequestUrl`; `childResult` relaying `code`'s canonical result | the authored `code` failure or insufficient result [[playbook-46](#playbook-46)] |
| PR | `fixNotPublished` | failure | `status: 'not-merged'`; `reason: 'fix-not-published'`; `pullRequest`; `pullRequestUrl` | fix publication exit nonzero [[playbook-46](#playbook-46)] |
| PR | `checksFailed` | failure | `status: 'not-merged'`; `reason: 'checks-failed'`; `pullRequest`; `pullRequestUrl`; verbatim `coderOutput` with the diagnosis | blocked diagnosis or exhausted wait [[playbook-46](#playbook-46)] |
| PR | `mergeUnconfirmed` | failure | `status: 'merge-unconfirmed'`; `pullRequest`; `pullRequestUrl` | merge exit nonzero with no retained failure [[playbook-47](#playbook-47)] |

- For `checksFailed`, `fixFailed` and `fixNotPublished`, the listed cause selects the terminal only after read-only confirmation rules out or cannot establish an intervening merge [[playbook-47](#playbook-47)]. A reported merge that cannot be confirmed takes `mergeUnconfirmed`.
- `pullRequest` is a string, as `irNumber` is, and no final state carries a merge-commit field.
- Readers shall continue to accept historical `checksFailed` outputs that omit `coderOutput`.
- The recoverable parked `failed` state of either workflow is not final and carries no output.

#### playbook-27

Where a workflow declares more than one authored terminal outcome, its compiled FSM shall declare one `type: 'final'` state per outcome, each carrying a state description true of every arm that enters it and of no other terminal outcome, so the host publishes the meaning of the state reached [[playbook-captain-20](playbook-captain.md#playbook-captain-20)]:

| Workflow | Success terminal states | Failure-relay terminal states |
| --- | --- | --- |
| CODE | Distinct clean and ready-with-findings terminals entered by their respective qualifying REVIEW results [[playbook-24](#playbook-24)], with passing verification at the final evaluated revision [[playbook-64](#playbook-64)] | Distinct failure terminals for a completed blocking assessment (`reviewBlocked`) and failure to obtain a valid assessment, including child abort or error [[playbook-24](#playbook-24)] |
| REVIEW | `done` publishes a clean assessment, `passedWithFindings` publishes readiness for the stated use with remaining findings, and `unsettled` publishes remaining findings that block readiness at the round bound [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)] | — |
| DECIDE | Distinct clean and ready-with-findings terminals entered by their respective qualifying REVIEW results [[playbook-25](#playbook-25)] | Distinct failure terminals for a completed blocking assessment (`reviewBlocked`) and failure to obtain a valid assessment, including child abort or error [[playbook-25](#playbook-25)] |
| DEV | Entered by the last child's canonical success satisfying the selected route, or by discussion complete after a Boss reply with no child call [[playbook-38](#playbook-38)] | Entered on an authored child abort, failure, or insufficient terminal result [[playbook-38](#playbook-38)] |
| BRANCH | `branched` for creation and `continued` for continuation, each after its final script succeeds [[playbook-72](#playbook-72)] | `refused` for Coder's refusal [[playbook-43](#playbook-43)], `checksRefused` for failed checks before creation and `checkoutUnconfirmed` for an unconfirmed switch [[playbook-72](#playbook-72)] |
| PR | `mergedLocalUpdated` and `mergedLocalNotUpdated`, entered only after GitHub confirms the merge and distinguished by the local update's exit status [[playbook-47](#playbook-47)] | `notPublished` from opening refusal. A nonzero merge exit enters the retained `checksFailed`, `fixFailed` or `fixNotPublished` terminal when present and `mergeUnconfirmed` otherwise [[playbook-45](#playbook-45)] [[playbook-48](#playbook-48)] |

- DEV's pull-request paths use the same success and failure-relay terminals, respectively, for PR's canonical success or a child result insufficient for the route [[playbook-38](#playbook-38)].
- A nested control-plane failure parks at the recoverable `failed` state [[playbook-24](#playbook-24)] [[playbook-25](#playbook-25)] [[playbook-38](#playbook-38)].
- The declared machine output derives its status and fields from typed context.
- Each maintained runtime's terminal result carries the reached final state's exact description [[playbook-runtime-41](playbook-runtime.md#playbook-runtime-41)], independently of whether that runtime implements optional control actions.

#### playbook-41

Every maintained workflow's compiled FSM shall declare each success final of [[playbook-27](#playbook-27)] as `success` and each failure final as `failure` in `meta.playbook.terminal`, with no such declaration on nonfinal states [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)].
All three REVIEW finals complete an assessment and resolve through `invoke.onDone`, including `unsettled` with the `blocked` verdict [[playbook-26](#playbook-26)] [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)].
The caller shall apply its authored acceptance rule there, which can admit a blocked assessment for diagnosis or require a clean assessment for continuation [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].
A child's authored abort, error, or failure final shall route through the caller's `invoke.onError` authored-outcome arm, with the child's own evidence retained [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].
REVIEW shall declare an explicitly empty `unfinishedFinalStateIds` set, CODE shall declare only `reviewFailed`, and DECIDE shall declare only `reportedReviewFailure` [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)].
These declarations govern root retention [[playbook-captain-44](playbook-captain.md#playbook-captain-44)], and the run's ending governs idle investigation reach [[troubleshooting-6](troubleshooting.md#troubleshooting-6)].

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

- `firstPhase` / `directCommit`: available for a new change that can finish in one commit and carries no requirement to use an IR, regardless of the subject of the change [[playbook-20](#playbook-20)] [[playbook-63](#playbook-63)].

For both Coder states, `needsBossReply` shall use the compiler's standard framework-owned description [[compiler-results-5](compiler-results.md#compiler-results-5)] and mean an unanswered clarifying question required to finish the current coding phase at call end, excluding resolved interim questions and prerequisites only for later stages under the runtime's current-call adjudication rule [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)]; contradictory or insufficient completion evidence shall establish no forced commit outcome.
For an implemented IR task, the Coder prompts shall require ordinary-prose reporting of its identity and whether any IR task still has unfinished Coder work, identifying the next unfinished task if present or stating this was the final IR task's Coder work, and counting only work assigned to remaining IR tasks.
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

Where REVIEW runs under artifact schema `3`, each delegated outcome shall declare and reconcile the exact authority, repository disposition, and accepted transition in this matrix [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)].
The Reviewer rows apply to each of `firstReview`, `reviewAfterFix`, and `reviewAfterRejection`:

| Source state | Accepted outcome | Payload authority | Repository disposition | Target state |
| --- | --- | --- | --- | --- |
| Reviewer state | `noFindings` | presentation `reviewerOutput`; effect `evaluatedRevision` | `unchanged` | `done` |
| Reviewer state | `hasFindings` | presentation `reviewerOutput`; effect `evaluatedRevision` | `unchanged` | `fixFindings` before the third round, `unsettled` at it [[playbook-62](#playbook-62)] |
| Reviewer state | `readyWithFindings` | presentation `reviewerOutput`; effect `evaluatedRevision` | `unchanged` | `fixFindings` before the third round, `passedWithFindings` at it [[playbook-62](#playbook-62)] |
| Reviewer state | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |
| `fixFindings` | `committed` | presentation `coderOutput`; effect `latestCommit` | `one-descendant-commit` | `reviewAfterFix` |
| `fixFindings` | `rejectedAll` | presentation `coderOutput` | `unchanged` | `reviewAfterRejection` |
| `fixFindings` | `needsBossReply` | presentation `question` | `deferred` | `awaitBossReply` |

The readiness guard applies only on affirmative evidence that the caller's stated use and criteria permit all remaining findings to be deferred [[playbook-21](#playbook-21)] [[playbook-62](#playbook-62)].
The judge shall apply the finding rule for required checks [[playbook-64](#playbook-64)] in every round.
It shall choose `hasFindings` when any finding lacks that readiness evidence, including when the caller has stated no use, and `noFindings` only when the requested assessment is complete and every finding is settled [[playbook-26](#playbook-26)].
For a completed Reviewer assessment the judge shall select a declared guard alone, based on the report's meaning and the caller's criteria [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)] [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
The reconciler shall supply the complete nonblank canonical Reviewer text as `reviewerOutput` and treat it, `coderOutput`, and `question` as opaque presentation [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
Every Reviewer arm requires a matching `unchanged` receipt, including each question and its separately governed authored continuation [[playbook-12](#playbook-12)].
The reconciler shall obtain `latestCommit` only from the matching receipt OID and `evaluatedRevision` only from the matching `unchanged` receipt's observed HEAD [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] ([DR-045](../decisions/045-unchanged-receipt-revision-authority.md)).
The Coder reconciliation call shall accept `committed` only from a matching `one-descendant-commit` receipt, accept `rejectedAll` only from a matching `unchanged` receipt, and admit `needsBossReply` through the restricted deferred continuation [[playbook-30](#playbook-30)].
Missing, incomplete, mismatched, concurrent, foreign, or ambiguous evidence shall deliver no outcome and reach no later step, with the call held or settled inside it [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].
The REVIEW source, GEARS, FSM, linked runtime, declarations, and registry shall agree on artifact schema `3` under runtime ABI `1` [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] and preserve their agreement under [[playbook-1](#playbook-1)].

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
| BRANCH | `createBranch` | `newBranch` | semantic `branch`, `issueNumber`, `issueSummary`, `deliveryRemote`, `deliveryRepository`, `deliveryBase`; effect `baseRevision` | `unchanged` | `checkNewBranch` |
| BRANCH | `createBranch` | `continueBranch` | semantic `branch`, `issueSummary`, `deliveryRemote`, `deliveryRepository`, `deliveryBase`; effect `baseRevision` | `unchanged` | `checkContinuation` |
| BRANCH | `createBranch` | `refused` | presentation `coderOutput` | `unchanged` | `refused` |
| BRANCH | `createBranch` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |
| PR | `openPullRequest` | `opened` | semantic `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `mergePolicy`; effect `publishedHead`; presentation `coderOutput` | `unchanged` | `waitForChecks` |
| PR | `openPullRequest` | `reportedMerged` | semantic `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`; effect `publishedHead`; presentation `coderOutput` | `unchanged` | `mergePullRequest` for confirmation alone [[playbook-47](#playbook-47)] |
| PR | `openPullRequest` | `notPublished` | presentation `coderOutput` | `unchanged` | `notPublished` |
| PR | `openPullRequest` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |
| PR | `diagnoseChecks` | `reportedMerged` | presentation `coderOutput` | `unchanged` | `mergePullRequest` for confirmation alone [[playbook-47](#playbook-47)] |
| PR | `diagnoseChecks` | `actionable` | presentation `coderOutput` | `unchanged` | `fixChecks` |
| PR | `diagnoseChecks` | `waitAgain` | presentation `coderOutput` | `unchanged` | `waitForChecks` once per published OID, `mergePullRequest` with `checksFailed` retained thereafter [[playbook-46](#playbook-46)] |
| PR | `diagnoseChecks` | `blocked` | presentation `coderOutput` | `unchanged` | `mergePullRequest` with `checksFailed` retained [[playbook-46](#playbook-46)] |
| PR | `diagnoseChecks` | `needsBossReply` | presentation `question` | `unchanged` | `awaitBossReply` |

The reconciler shall keep presentation fields opaque and take semantic fields only from the accepted exact candidate [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
Every arm, including each question and its separately governed answer continuation [[playbook-12](#playbook-12)], requires a matching `unchanged` receipt.
Only that receipt's non-null observed HEAD supplies BRANCH's `baseRevision` or PR's initial `publishedHead` under [DR-045](../decisions/045-unchanged-receipt-revision-authority.md).
For both BRANCH successes the entry revision shall be the observed HEAD of the accepted naming decision [[playbook-48](#playbook-48)], including after a Boss reply.
BRANCH shall retain the literal branch name, concise summary, remote name, `HOST/OWNER/REPO` and requested base [[playbook-43](#playbook-43)] as nonempty strings, with `:default` denoting an omitted base constraint.
BRANCH's `newBranch` arm shall accept `issueNumber` as a nonnegative JSON safe integer or a nonempty string of ASCII decimal digits, with zero denoting no issue.
It shall retain the unpadded decimal string for both creation scripts [[playbook-72](#playbook-72)].
The runtime shall check each live marked candidate against the machine before delivery using the shared correction allowance [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
PR's Source and GEARS shall describe, and the compiled `opened` and opening `reportedMerged` arms shall accept, a `pullRequest` value that is either a JSON integer from 1 through 2,147,483,647 or a string of ASCII decimal digits representing an integer in that range [[playbook-1](#playbook-1)].
The accepting arm shall store its unpadded decimal string as the pull request number for subsequent steps and for each terminal that returns it [[playbook-48](#playbook-48)].
The other semantic fields shall remain nonempty strings, with the confirmed URL in `pullRequestUrl`, the GitHub host and repository in `pullRequestRepository`, the exact base and attached head branch names in `pullRequestBase` and `deliveryBranch`, and, on `opened` alone, `mergePolicy` one of `repository`, `merge`, `squash`, or `rebase` [[playbook-44](#playbook-44)].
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
The suite shall also compare the published producer's action IDs and delivery declarations with those artifacts and exercise its opening and confirmation declarations through the shared runtime [[playbook-1](#playbook-1)].

When the workflow conformance suites run, they shall fail unless source and GEARS carry the same exact `Roles:` declaration with no Boss, Captain, alias, exact duplicate, or canonical-lowercase collision; the registry manifest declares exactly their canonical local ids; the FSM export and manifest agree on the ordered concurrent role sets derived from every GEARS parallel group; every protected source instruction and acting-result contract appears in at least one corresponding GEARS action item of the required ordered set and every workflow outcome in at least one GEARS requirement item; every FSM state that invokes an actor cites an existing GEARS action item through `sourceItem`, matched without regard to ASCII letter case; no compiled item lacks source authority; and every GEARS-preserved workflow outcome is pinned at the compiled FSM and runtime boundary (verifying [[playbook-1](#playbook-1)]).
For each maintained workflow, the suite shall compare the actual registry's exact entry declarations, including omission, against the required rows and resolve every declared state to a sequential governed player invocation in the compiled FSM [[playbook-1](#playbook-1)].
The suite shall also fail if any maintained artifact, registry, or authored or generated runtime sibling does not declare artifact schema `3`, if a registry and runtime compatibility schema disagree, or if a state, outcome, payload-field, authority, or repository-disposition declaration drifts from its FSM contract (verifying [[playbook-1](#playbook-1)]).

#### playbook-8

When the workflow conformance suites run, they shall fail if a delegated-role state's prompt body differs from the GEARS action item it cites, including any fenced instruction, quote marker, relayed blockquote, or placeholder (verifying [[playbook-2](#playbook-2)]).

#### playbook-9

When the workflow conformance suites run, they shall fail if any delegated-role state's `input.role` or `meta.playbook.role` differs from its GEARS role or if its compiled metadata declares a host-binding or player-id field (verifying [[playbook-3](#playbook-3)]).

#### playbook-10

When the workflow conformance suites run, they shall fail if an ordered FSM transition lacks an exercising fixture or a declared fixture is unused (verifying [[playbook-4](#playbook-4)]).

#### playbook-67

When the conformance suite compares the SDLC Sources, rendered maintained prompts, registry intents and public catalog descriptions, it shall verify that each workflow identifies other playbooks only in its own outgoing calls and describes its work without assuming who requested it or what follows [[playbook-1](#playbook-1)] [[playbook-66](#playbook-66)].
The suite shall enter the maintained callable workflows directly and from an unrelated nested caller with equivalent ordinary requests and evidence, and verify the same instructions, admission decisions and result contracts across senders [[playbook-66](#playbook-66)]:

- REVIEW passes the supplied request through both roles, treating text resembling a former header literally and adding no playbook name, kind or next step [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)].
- DECIDE relays the supplied use. CODE reviews the requested scope and checks, including a commit-specific obligation only when supplied. Neither assumes a later implementation or delivery step [[playbook-20](#playbook-20)] [[playbook-22](#playbook-22)].
- BRANCH accepts a destination in ordinary request text without a planning label. PR uses the observed candidate with no supplied pins, accepts matching pins, and refuses conflicting pins or insufficient evidence before pushing on either entry [[playbook-43](#playbook-43)] [[playbook-44](#playbook-44)].

### Prompt coverage

#### playbook-11

When the workflow prompt-contract suites run, they shall fail if composition reorders an authored fragment, drops or dequotes a relayed value, loses a literal quote marker, or substitutes a placeholder from the wrong field (verifying [[playbook-5](#playbook-5)] and [[playbook-6](#playbook-6)]).

#### playbook-17

When the REVIEW prompt-contract suite runs, it shall fail if a Reviewer prompt permits editing or committing or omits its committed-work review posture (verifying [[playbook-16](#playbook-16)]).

#### playbook-19

When the REVIEW prompt-contract suite runs, it shall fail if an affected-spec review omits a required quality check or names the retired `specs/{user,dev,test}` layout (verifying [[playbook-18](#playbook-18)]).

#### playbook-69

When the DEV, DECIDE, CODE, REVIEW and PR suites compose or capture the prompts that carry the simplicity and scope instructions, they shall verify that each contains its required instruction and that both DECIDE proposals receive the same one [[playbook-68](#playbook-68)].

#### playbook-53

When the DEV prompt-contract suite composes each Analyst prompt, it shall verify that a reply selecting work must give the chosen path and a note of at most ten lines with the decisions and spec items that settle the work or the open point a decision must settle, the request's scope, the intended delivery destination or reason for local work, and needed facts from a named issue, while excluding design, proposals, implementation instructions and file-level findings [[playbook-52](#playbook-52)].
The suite shall verify that each prompt bounds inspection to the routing choice, allows one short question only when the answer determines the workflow path, delivery destination, authorized scope of commits for delivery, or whether work is wanted, requires it to name the alternatives and any obstacle, and makes choosing a path and asking a question mutually exclusive [[playbook-52](#playbook-52)].

### Workflow coverage

#### playbook-23

When the CODE and DECIDE integration suites drive their nested REVIEW calls, they shall verify these outcomes:

- CODE reaches REVIEW once, after the direct phase or the final IR task. It names every retained phase commit with byte-identical comma-separated text from current and legacy retained contexts and relays the IR number when present [[playbook-20](#playbook-20)].
- DECIDE preserves blind parallel proposals until both are complete, then reviews the exact synthesis scope [[playbook-22](#playbook-22)].
- Each parent routes valid clean and ready-with-findings assessments by verdict alone, even when quoted text contains a different verdict. Assert each exact success output and distinct terminal, including the complete report on ready-with-findings [[playbook-24](#playbook-24)] [[playbook-25](#playbook-25)] [[playbook-26](#playbook-26)] [[playbook-27](#playbook-27)].
- An authored child abort or failure reaches the parent's review-failure terminal through `onError`. A valid blocked REVIEW assessment reaches `reviewBlocked` through `onDone`, preserving the exact assessment and the parent's owned commit in its `review-blocked` output. A missing or unknown verdict, missing, abbreviated, uppercase or non-hex revision, blank or missing report, or extra field reaches `review-failed` with error evidence and no assessment. Each parent parks on a nested REVIEW control-plane failure without publishing a terminal result [[playbook-24](#playbook-24)] [[playbook-25](#playbook-25)] [[playbook-27](#playbook-27)] [[playbook-41](#playbook-41)].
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
When the suites run one-task changes, they shall fail unless a new change whose request requires an IR creates an IR then completes its task, a continued IR starts with its next unfinished task, and the same new change without that requirement can finish in one direct phase [[playbook-20](#playbook-20)].
When the suites run final CODE phases with actual Git commits and runnable fixture checks, they shall fail unless a new IR names runnable checks, the final task executes each named check including a runnable match for an existing prose check, a direct change runs its applicable checks, and a CI repair runs the inherited checks while retaining the original IR reference without reopening it or creating a new IR for a direct repair [[playbook-63](#playbook-63)].
The suites shall further fail unless the final IR-task commit identifies its IR at that revision, the phase commit and REVIEW input record the actual runs and results, and an omitted check, an unresolved failure, or a pass dependent on uncommitted content blocks the final phase from completing despite a qualifying commit receipt [[playbook-63](#playbook-63)].
When a composed CODE run receives the DEV instruction in its ordinary request to settle the quoted findings and check the first task and final revision, the suite shall verify, for a direct change and under an IR, that its first implementation task accounts for each finding and its single final REVIEW checks the settlement at that task's commit and at the final evaluated revision. Exercise an omitted finding and a settlement undone by a later commit. Each stops final approval even when the other findings and required checks are settled [[playbook-20](#playbook-20)] [[playbook-38](#playbook-38)] [[playbook-64](#playbook-64)].
When CODE receives a valid `ready-with-findings` assessment, the suite shall verify the ready-with-findings terminal returns exactly `{ status: 'ready-with-findings', lastCodeCommit, finalEvaluatedRevision, reviewerOutput }`, with the CODE phase's receipt OID, the potentially newer REVIEW receipt OID, and the complete Reviewer text [[playbook-24](#playbook-24)] [[playbook-26](#playbook-26)] [[playbook-27](#playbook-27)].

#### playbook-35

When the REVIEW integration suites drive its real artifact-schema-3 runtime with real Git histories, they shall verify these cases:

- Every Reviewer outcome requires a matching `unchanged` receipt, including a question and its separately governed continuation. Coder `committed` requires `one-descendant-commit`, `rejectedAll` requires `unchanged`, and Coder `needsBossReply` uses one exact-checkpoint cumulative deferred operation [[playbook-12](#playbook-12)] [[playbook-30](#playbook-30)] [[playbook-34](#playbook-34)]. The post-fix round receives the exact receipt OID and each call receives the complete caller request [[playbook-21](#playbook-21)] [[playbook-62](#playbook-62)].
- Each completed Reviewer guard accepts a guard-only judge reply and supplies the complete nonblank canonical Reviewer text and full receipt-proven OID. The report preserves multiline Unicode and Markdown, including misleading identity or revision text. Judge-supplied report or revision fields are structural errors. A blank report or a mismatched or ambiguous receipt cannot advance the review [[playbook-26](#playbook-26)] [[playbook-34](#playbook-34)].
- An identifiable commit set or description proceeds to the requested assessment. An unresolved scope asks one question before findings, completion or a Coder call. A matching Boss answer resumes the same round. Restore a compatible saved later-round wait and confirm that the matching answer still resumes that round with the same stated use and criteria, and that final delivery uses that round's actual receipt and report. After interruption, restarting the first round resets the count to one and redoing a later round preserves its count [[playbook-12](#playbook-12)] [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)].
- Clean initial review, review after fixes, and review after an evidence-backed rebuttal each reach `done` with the exact `clean` record. Every findings report in either earlier round reaches Coder, including a report affirming readiness. Exercise the bound after two fixes, two rebuttals, and one of each. At the bound, a complete report affirming that the stated use permits deferring every remaining finding reaches `passedWithFindings` with `ready-with-findings`. A materially equivalent report with different wording selects the same guard [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)] [[playbook-34](#playbook-34)].
- At the bound, a blocker disputed twice without resolving evidence, an unaccounted-for finding, a report mixing blocking and deferrable findings, or a self-contained correction for which the request gives no use or forbids deferral produces `unsettled` with the exact `blocked` record. Neither findings terminal starts a further Coder disposition, Reviewer round, or Boss approval wait [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)].
- In CODE's REVIEW, a real fix commit changes one check's inputs and leaves another's unchanged. Coder reruns the affected check against the fix commit's inputs and records the execution and result in the commit and disposition. REVIEW carries forward the unchanged check's pass and the IR association. For missing, failed, stale and uncommitted-input check evidence in separate cases with no other issue, the absent passing evidence is the finding, ending at `blocked` if it persists to the bound [[playbook-64](#playbook-64)] [[playbook-26](#playbook-26)]. On successful re-review, CODE reports the fix revision as `finalEvaluatedRevision` and its own final phase commit as `lastCodeCommit` [[playbook-24](#playbook-24)] [[playbook-26](#playbook-26)] [[playbook-64](#playbook-64)].
- Each accepted row publishes its exact confirmed marker and status. An unaccepted fallback publishes neither. Source, GEARS, FSM, linked runtime, declarations, and registry agree on schema `3`, runtime ABI `1`, and the governed matrix [[playbook-1](#playbook-1)] [[playbook-34](#playbook-34)].

When live acceptance runs the maintained Reviewer and adjudicator on the two committed design corrections and a decision still missing, it shall verify the verdict and review history:

- The real prompts and guards admit the two corrections only where the request permits deferral and report the missing decision as blocking [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)].
- Each history completes on the third Reviewer round after two committed fixes [[playbook-62](#playbook-62)]. The case counts each follow-up within its call and checks every exchange's receipt [[playbook-34](#playbook-34)].

#### playbook-37

When the DECIDE conformance suites drive its real artifact-schema-3 runtime, they shall fail unless the source, GEARS, and compiled prompts contain no `Commit:` response-format instruction; no presentation parser influences a transition, except that a commit outcome over an unchanged receipt reads whether the final text names the commit already at HEAD; missing, glued, fenced, quoted, duplicated, or misleading `Commit:` prose leaves the accepted arm unchanged under equal semantic and effect evidence; both proposal calls overlap from one common baseline without revealing either proposal early; every proposal `proposed` and `needsBossReply` outcome and every separately governed proposal answer continuation accepts only a matching `unchanged` receipt; the merge waits for both proposal receipts and then runs exclusively; `committed` accepts only a matching `one-descendant-commit` receipt and obtains `latestCommit` from its exact OID, or an `unchanged` receipt whose HEAD the merge's final text names, taking that HEAD and starting REVIEW, while over one naming no commit it is told the runtime's finding and, naming none again, stops as `commit-missing` without REVIEW ([DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md)); every mismatched or ambiguous proposal or merge receipt delivers no outcome and starts no REVIEW; and merge `needsBossReply` uses one exact-checkpoint cumulative deferred operation (verifying [[playbook-12](#playbook-12)], [[playbook-22](#playbook-22)], [[playbook-30](#playbook-30)], and [[playbook-36](#playbook-36)]).
The suites shall further fail unless each accepted matrix row publishes its exact confirmed marker and status, including the completion-order-specific proposal target, while an unaccepted fallback publishes neither, and the source, GEARS, FSM, linked runtime, declarations, and registry agree on schema `3`, runtime ABI `1`, and the matrix of [[playbook-36](#playbook-36)] (verifying [[playbook-1](#playbook-1)]).
The suites shall further fail unless the proposal and merge adjudicator prompts carry no `Output shall include` clause, state each arm's exact reply JSON of `guard` alone, name `coderProposal`, `reviewerProposal`, `coderOutput`, and `question` as presentation-owned and `latestCommit` as effect-owned runtime-supplied fields to omit, and a guard-only reply resolves each arm with its correction budget unspent while the runtime supplies the omitted fields (verifying [[playbook-36](#playbook-36)]).
The suites shall further fail unless the REVIEW call's input carries Coder's independent proposal and never Reviewer's (verifying [[playbook-22](#playbook-22)]).
When design REVIEW returns `ready-with-findings`, the suite shall verify DECIDE's exact `{ status: 'ready-with-findings', decideCommit, evaluatedRevision, reviewerOutput }` output, with the receipt-owned DECIDE commit, the potentially newer REVIEW receipt OID, and the complete Reviewer text [[playbook-25](#playbook-25)] [[playbook-26](#playbook-26)].
When a suspended REVIEW receives a result for a different child session, the suite shall verify that the bridge rejects the result and keeps the pending call for the matching child [[playbook-25](#playbook-25)] [[playbook-41](#playbook-41)].

#### playbook-40

When the DEV integration suites drive the maintained workflows through the registered command, they shall verify the following routes and boundaries:

- An issue-less change on a repository with a GitHub remote takes the PR path by default. Start with unrelated untracked IDE files, create the branch at the initial HEAD, implement and verify the change directly in one commit without an IR, review it once and publish that exact revision. Drive a failed check through CODE repair with the original verification, then confirm GitHub merged the passing, reviewed repair head with the IDE files preserved [[playbook-65](#playbook-65)] [[playbook-38](#playbook-38)] [[playbook-20](#playbook-20)] [[playbook-43](#playbook-43)] [[playbook-44](#playbook-44)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)].
- Exercise both decision routes with and without publication. Each PR route begins with BRANCH and waits for canonical BRANCH success. An explicit local request with a remote and a request in a repository without a remote each finish at verified CODE success without BRANCH or PR. A named issue contributes needed facts from its comments to the relayed planning note [[playbook-38](#playbook-38)] [[playbook-52](#playbook-52)].
- On both PR routes, ask to finish delivery on a named, checked-out branch with earlier work in scope. Verify BRANCH returns `continued` without switching or creating a branch [[playbook-72](#playbook-72)] [[playbook-48](#playbook-48)]. Require no extra authorization, one clean CODE review from the target merge base including the earlier commits, and PR handoff of the same scope, branch, entry revision, summary and verified candidate [[playbook-38](#playbook-38)]. With an unrelated outgoing commit require a scope question before branch entry [[playbook-38](#playbook-38)].
- An unresolved destination and an unresolved scope of commits each produce one question even when the playbook path is settled, and a reply resolving the choice resumes the same Analyst conversation. Settled routing proceeds without a Boss question for an open design point that belongs in DECIDE or an implementation choice that belongs in CODE [[playbook-38](#playbook-38)] [[playbook-52](#playbook-52)] [[playbook-12](#playbook-12)].
- Every Analyst outcome requires a matching `unchanged` receipt, including the answer continuation [[playbook-39](#playbook-39)] [[playbook-12](#playbook-12)]. A mutation starts no child [[playbook-39](#playbook-39)]. Discussion completes only after a Boss reply [[playbook-38](#playbook-38)]. Every accepted arm publishes its exact marker and status, an unaccepted fallback publishes neither, and source, GEARS, FSM, runtime, declarations and registry agree on schema `3`, runtime ABI `1`, and the matrix [[playbook-39](#playbook-39)] [[playbook-1](#playbook-1)].
- With equivalent request, delivery scope, discussion, planning result, and DECIDE result where applicable, the local and PR routes compose identical prompts and child inputs for the corresponding CODE and DECIDE calls [[playbook-39](#playbook-39)].
- CODE starts after canonical DECIDE success where selected, receiving its commit and evaluated revision solely from DECIDE's structured result. On ready-with-findings DECIDE success, the ordinary request to CODE also carries the complete report for the first implementation task. PR starts only after clean, verified CODE success and receives the relevant discussion and verbatim planning result carrying the intended destination, the branch, base revision and summary solely from BRANCH's canonical structured result, and one clean whole-scope review result with the last implementation commit and final revision solely from CODE. The DECIDE assessment is consumed by the coding request and is absent from the PR review evidence. Conflicting values in player prose have no effect on these child-result handoffs. DEV completes publication with PR's canonical success result [[playbook-38](#playbook-38)].
- Reproduce the citation incident with 12, 3, and 1 findings and the untestable-clause incident with 4, 1, and 1 using real Git commits and scripted exchanges. Run each on the local and PR paths. In each case one DEV invocation reaches DECIDE's ready-with-findings result after three Reviewer rounds and two dispositions, records the remaining obligation in the planning IR, and implements its correction in the first implementation task. Inspect that task's Git commit and the final evaluated revision for the corrected citation or testable clause. Verify that CODE's one final REVIEW covers the complete delivery, including the design and review-fix commits, and checks the corrections at both revisions. DEV delivers locally or PR accepts that clean result alone and publishes the exact verified candidate without another Boss turn [[playbook-20](#playbook-20)] [[playbook-25](#playbook-25)] [[playbook-38](#playbook-38)] [[playbook-62](#playbook-62)] [[playbook-64](#playbook-64)].
- In a blocking control, a material finding left alongside a deferrable finding keeps the design blocked, DECIDE relays the assessment including the complete report, and DEV stops before CODE. Exercise ready-with-findings CODE results for both delivery paths and verify DEV stops and relays the result before local completion or a PR call [[playbook-25](#playbook-25)] [[playbook-38](#playbook-38)] [[playbook-62](#playbook-62)].
- An authored failure or insufficient success from any child starts no later child and relays its canonical result. A control-plane failure parks DEV. Each terminal publishes the meaning reached [[playbook-38](#playbook-38)] [[playbook-27](#playbook-27)].

#### playbook-42

When the maintained conformance suites read each workflow's compiled final states, they shall verify each final has the terminal kind of [[playbook-41](#playbook-41)] and each nonfinal omits a terminal kind.
When those suites instantiate the maintained linked workflows, they shall verify that each runtime exposes its declared `retainedGenerationMetadata.unfinishedFinalStateIds`, including exactly `[]` for REVIEW, `['reviewFailed']` for CODE and `['reportedReviewFailure']` for DECIDE [[playbook-41](#playbook-41)].
When the integration suite drives REVIEW through a separately authored caller using the shared nested bridge, it shall verify that all three assessments reach `onDone` with the exact child result, both on immediate completion and after a saved child wait. With the same blocked assessment, a caller accepting it for diagnosis continues to that step and a caller requiring clean stops, while the terminal record retains the same success kind and description [[playbook-26](#playbook-26)] [[playbook-27](#playbook-27)] [[playbook-41](#playbook-41)].
When the DEV integration suite receives an authored child failure, it shall verify `invoke.onError` reaches DEV's failure-relay terminal with the child's own evidence. A resolved insufficient child result, including malformed DECIDE or CODE results, shall reach that same terminal through `onDone` and start no later child [[playbook-38](#playbook-38)] [[playbook-41](#playbook-41)].

#### playbook-50

When the BRANCH conformance suites drive its real artifact-schema-3 runtime with real Git worktrees, they shall fail unless these cases settle as specified:

- In clean and dirty trees, create both naming forms and continue on an explicitly named attached non-default branch containing a slash. Preserve the commit, index and staged, unstaged and untracked content [[playbook-43](#playbook-43)]. Each success returns only its declared fields, with `baseRevision` from the unchanged receipt and `branch` and `issueSummary` from the exact accepted candidate [[playbook-48](#playbook-48)] [[playbook-49](#playbook-49)].
- Observe one read-only naming call on settled requests, including a bare issue number, an issue URL and previously read issue and comment facts [[playbook-43](#playbook-43)]. Drive the real scripts with a controlled GitHub destination. Verify the exact command bindings with shell-sensitive names, exit routing without further player or judge calls and exclusion of script output from the result [[playbook-72](#playbook-72)].
- Accept numeric and decimal string issue numbers, including zero and padded strings, on the first judge reply. Verify both scripts receive the unpadded value and invalid issue numbers start no script [[playbook-49](#playbook-49)].
- A missing base commit parks the step with cause `repository-entry-failed` at phase `target` before a player call or branch creation [[playbook-43](#playbook-43)].
- An unreadable issue returns Coder's complete refusal. Ambiguity asks one question before any script runs [[playbook-43](#playbook-43)] [[playbook-48](#playbook-48)].
- Exercise failed authentication, repository or base mismatch, HEAD drift, invalid names, local and remote collisions, failed remote lookup and continuation on a missing, different, detached or default branch. Each failed check returns its scripted refusal without creation, switching or fallback. Include a collision with the current branch absent explicit continuation [[playbook-43](#playbook-43)] [[playbook-72](#playbook-72)] [[playbook-48](#playbook-48)].
- Fail checkout after successful checks and require `checkoutUnconfirmed`. On recovery consume a saved success without switching again and reject a fresh attempt to claim a same-name branch already attached at the expected commit [[playbook-72](#playbook-72)] [[playbook-48](#playbook-48)].
- Every Coder outcome requires a matching `unchanged` receipt, including the question and separately governed answer continuation. A judge-authored `baseRevision` is rejected and every accepted matrix row publishes its confirmed marker and status while a fallback publishes neither [[playbook-12](#playbook-12)] [[playbook-49](#playbook-49)].
- Every terminal publishes its truthful description, and the source, GEARS, FSM, linked runtime, declarations, and registry agree on schema `3`, runtime ABI `1`, and the precise governed outcome matrix [[playbook-1](#playbook-1)] [[playbook-27](#playbook-27)] [[playbook-49](#playbook-49)].

#### playbook-71

When integration tests drive the shipped PR workflow directly and through a caller with real Git worktrees, scripted players and a scripted Git host, they shall verify each row, varying the wording for the same facts and varying GitHub state after the same report:

| Observation | Required result |
| --- | --- |
| New publication, recovery after a lost push or creation reply, and reuse with “Everything up-to-date” | Use the exact PR, preserving existing work and performing only missing writes. Accept the identity independently of how much Coder did or how it was phrased [[playbook-44](#playbook-44)] [[playbook-49](#playbook-49)]. |
| Open with checks registering, running, passed or failed before the first wait | Wait, continue waiting, reach merge, or diagnose the failure respectively on the exact head, with no second publication [[playbook-45](#playbook-45)] [[playbook-70](#playbook-70)] [[playbook-46](#playbook-46)]. |
| Already merged on entry or retry, including a deleted remote ref, a Coder who waited and merged, and a merge during either wait or diagnosis | Confirm the exact delivery without submission or repair, then attempt the safe local update [[playbook-44](#playbook-44)] [[playbook-49](#playbook-49)] [[playbook-70](#playbook-70)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)]. |
| Closed unmerged, earlier merge at another OID or ambiguous matches | Ask before any write. Exercise ending without publication and an authorized new PR after rechecking prerequisites. No earlier merge counts [[playbook-44](#playbook-44)]. |
| A merge report contradicted by an open, closed or different PR, or still unverified after six failed reads, including after restoring confirmation | No mutation, update or success, even with a persuasive report [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)]. |
| Initial, reused and repaired open heads, with fixed method, repository choice or required queue | Observe the expected head and permitted method in the enable request before waiting. An outstanding request or queue entry, including after a lost response and restart, is observed without resubmission [[playbook-70](#playbook-70)] [[playbook-47](#playbook-47)]. |
| Disabled or refused auto-merge, incompatible rules, withdrawal, changed head and cancellation | With no acceptance or loss, skip disallowed enablement and follow normal checks. A still incompatible method or queue after passing checks leads to `mergeUnconfirmed`. No bypass, duplicate, withdrawal or credit for another head [[playbook-70](#playbook-70)] [[playbook-47](#playbook-47)]. |
| Draft PR and an otherwise identical ready PR | Skip enablement on the draft, and request it on the eligible ready PR [[playbook-70](#playbook-70)]. |
| Acceptance withdrawn, made incompatible or unreadable for six consecutive observations during either wait | Diagnose the blocker, perform read-only confirmation, then preserve `checksFailed` unless the exact merge intervened. No further submission, extra wait or repair [[playbook-70](#playbook-70)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)]. |
| Failed reads during either wait, including after a lost enable response and during acceptance | Retry every five seconds. Recover after five failures, reset the count after a readable observation and diagnose the sixth consecutive failure without duplicate submission [[playbook-70](#playbook-70)]. |
| Required check registers late with acceptance pending in either wait | Keep waiting through more than six observations of other running checks. Diagnose six idle observations without the named required check [[playbook-70](#playbook-70)]. |
| Standing acceptance with unnamed workflow or code-scanning rules in either wait | Keep waiting through running checks or a pending rollup and require six observations to establish absence. Diagnose a late required failure. Once checks pass or absence is established, continue through `BLOCKED`, `BEHIND` or `UNSTABLE` mergeability without resubmission [[playbook-70](#playbook-70)] [[playbook-47](#playbook-47)]. |
| From an interrupted confirmation retaining a failed repair, Boss re-enters diagnosis and then requests either wait, a fresh merge report or immediate confirmation. The standalone run also exercises `jump:openPullRequest` directly from confirmation | Clear the prior action, failure and child result on re-entry. Refuse confirmation without a fresh action. Bind the policy for a successful wait or `confirm-only` for a reported merge and reach `mergeUnconfirmed` if confirmation fails [[playbook-45](#playbook-45)] [[playbook-48](#playbook-48)]. |
| Boss requests fix publication before a push, after a lost reply or failed publication, or after confirmation of the repaired head | Publish only if still needed, resume checks on the repaired head without repeating CODE and refuse a jump to publish the already confirmed candidate without disturbing the current step [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)]. |
| Standing auto-merge or queue acceptance awaiting review, changes, checks or a strict base update, including more than six `UNKNOWN` observations | Keep observing until the exact merge, a merge blocker or cancellation. Exercise each blocker, a switch from auto-merge to queue, and the six-observation `UNKNOWN` limit only without acceptance [[playbook-47](#playbook-47)]. |
| A required check fails after the check wait passed while acceptance stands | End merge observation at `mergeUnconfirmed` without resubmission or local update. An exact merge on the same observation takes precedence [[playbook-47](#playbook-47)] [[playbook-45](#playbook-45)]. |
| Failed reads before submission, after a lost acknowledgement, while observing acceptance and in `confirm-only` mode | Retry five seconds apart without submission. Confirm an exact merge after five failures. While polling, also confirm it after two groups of five failures separated by one readable pending acceptance [[playbook-47](#playbook-47)]. Six consecutive failures exit nonzero without local update, preserving any retained failure and otherwise reaching `mergeUnconfirmed` [[playbook-47](#playbook-47)] [[playbook-45](#playbook-45)]. |
| Compatible acceptance with required checks pending, passing or failing, a nonrequired failure alone, or uncertain requirements | Observe pending work, confirm merge after green, diagnose a required failure, avoid an optional-only repair and respect the observation bound respectively [[playbook-70](#playbook-70)]. |
| Inspect the bound action before and after interrupted merge attempts | Bind each permitted policy for ordinary merge and `confirm-only` for a merge report without policy or a retained failure with policy. Reject missing and unknown actions before mutation. Route nonzero by retained failure or its absence and zero to local update [[playbook-45](#playbook-45)] [[playbook-27](#playbook-27)]. |
| Merge races a blocked diagnosis, failed repair or repair push, including interrupted confirmation | Accept only the last confirmed published head or the exact remotely confirmed candidate. Otherwise retain the original failure and payload without submitting a merge [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)]. |

#### playbook-51

When the PR conformance suites drive its real artifact-schema-3 runtime with Git worktrees, scripted players and a scripted Git host, they shall fail unless the delivery scenarios prove these requirements:

- With no current HEAD, direct and nested PR stop before a player or push with the typed `repository-entry-failed` cause for the target [[playbook-44](#playbook-44)]. With a real HEAD and an unresolvable or mismatched supplied target, PR reaches the governed pre-push refusal [[playbook-44](#playbook-44)] [[playbook-48](#playbook-48)].
- PR with no supplied branch or revision uses the current attached non-default branch and HEAD and requires clean independent review and passing verification for new publication or reuse of an open PR at that HEAD. A clean review at the right OID that covered only the final task, an earlier conditional design review, a detached or default-branch checkout, a conflicting pin, a wrong existing PR target, or missing or stale evidence refuses before any push. A definitively rejected push without matching publication stops delivery. Each refusal reaches `notPublished` with `status: 'not-merged'`, `reason: 'not-published'` and Coder's complete report [[playbook-44](#playbook-44)] [[playbook-48](#playbook-48)].
- Publication resolves the merge policy before any push or PR creation. Boss's requirement alone, the target repository's requirement alone, or both in agreement each pin that method. When neither requires a method, the policy is `repository`. A hold outside the supported merge policy, conflicting requirements or a required method ruled out by current GitHub rules each prompt one question naming the conflict and available choices through `needsBossReply`, with no remote mutation, and a resolving answer resumes the same publication call [[playbook-44](#playbook-44)] [[playbook-12](#playbook-12)] [[playbook-49](#playbook-49)].
- Initial publication from a dirty worktree pushes exactly the evaluated revision, including when newer than `lastCodeCommit`, without changing the index or worktree. When GitHub still reports the previous head, no check wait starts. The first wait starts when GitHub confirms the opened or reused pull request has the exact published head on the intended repository, delivery branch, and base. Publication that cannot establish that match reaches `notPublished` [[playbook-44](#playbook-44)] [[playbook-45](#playbook-45)] [[playbook-48](#playbook-48)].
- Every accepted publication and diagnosis outcome requires a matching `unchanged` receipt, including questions and their separately governed answer continuations [[playbook-12](#playbook-12)] [[playbook-49](#playbook-49)]. The `opened` result retains exact semantic `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, and `mergePolicy` with policy limited to `repository`, `merge`, `squash`, or `rebase`, and `publishedHead` solely from the receipt's observed HEAD. The complete opening report and original evaluated revision survive repairs and restore. Presentation cannot override the pins. Diagnosis reports remain opaque, and only accepted rows emit their confirmed marker and status [[playbook-44](#playbook-44)] [[playbook-49](#playbook-49)].
- Start the compiled PR workflow through its normal runtime entry and supply otherwise valid `opened` and `reportedMerged` replies through the Judge port in separate runs. For each arm, `pullRequest` values `108`, `"108"` and `"00108"` advance on one adjudication. The ledger retains the original candidate and an unspent correction budget, while the saved context and the next command carry `"108"` [[playbook-49](#playbook-49)] [[playbook-45](#playbook-45)]. From `openPullRequest`, `opened` starts `waitForChecks` and `reportedMerged` goes directly to `mergePullRequest` in read-only `confirm-only` mode without a merge policy or submission [[playbook-49](#playbook-49)] [[playbook-45](#playbook-45)] [[playbook-47](#playbook-47)].
- For each opening arm above, zero, a negative number, a fraction, an out-of-range integer, a boolean and the string `"#108"` start neither wait nor confirmation [[playbook-49](#playbook-49)]. A single correction to `"00108"` takes that arm's route with `"108"` and the original delivery evidence. A correction to a reading with no outcome parks or follows up, and two refused values never reach the malformed-output fallback [[playbook-49](#playbook-49)].
- The maintained artifact compiles the five named mechanical states as source-preserving, exit-status-routed scripts with inert bindings and no player or governance boundary. Both exits are exercised, and missing required values and values containing shell syntax cannot redirect or execute a command [[playbook-45](#playbook-45)].
- For open PRs without pending acceptance, initial and post-push check waits accept only the pinned head's checks or authoritative absence across all six appropriately spaced registration observations with no required check outstanding. An earlier revision's passing result, query error, or changed pull request cannot count as success [[playbook-45](#playbook-45)].
- A nonzero check wait diagnoses the exact head in a governed call. An affirmative transient diagnosis earns one `waitAgain` per published OID, and restoring the same head after that retry preserves the consumed allowance. A new confirmed OID gets its own allowance. A second repair requires evidence of a genuinely new remedy, and both repairs carry the original scope and committed verification and IR evidence, the exact published head, and prior repair context [[playbook-46](#playbook-46)] [[playbook-49](#playbook-49)].
- External blockers, identity mismatch, a repeated failure with no new remedy, or a second `waitAgain` for the same OID reach `checksFailed` without another wait, repair, or merge. The result carries `status: 'not-merged'`, `reason: 'checks-failed'` and the diagnostic `coderOutput`, and historical outputs without it remain readable [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- PR relays an authored child failure through `invoke.onError` and a resolved insufficient result, including ready-with-findings CODE, through `onDone`, preserving both through read-only confirmation [[playbook-47](#playbook-47)] and, absent an intervening merge, reaching `fixFailed` with `status: 'not-merged'`, `reason: 'fix-failed'` and the exact `childResult`, before any repair push. A control-plane child failure parks with no terminal result [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- Only a canonical CODE success with clean review and passing verification advances a repair, by a non-force push of the exact descendant `finalEvaluatedRevision` from that result, even when `lastCodeCommit` and player prose name other revisions. The next wait starts only once GitHub confirms that head on the pinned pull request. A checkout changed during suspension pushes nothing, and a rejected push or failure to observe the new head reaches `fixNotPublished` with `status: 'not-merged'` and `reason: 'fix-not-published'` [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- Retry an interrupted fix publication from its saved position without an actor result. A still-current prior head permits the verified non-force push. After a lost acknowledgement, a confirmed candidate, or a candidate already at the remote ref while the PR head catches up, reaches the next check wait without a second push. Pin mismatch, divergence, or ambiguous evidence reaches `fixNotPublished` without another push or a check wait [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- An identity or checked-head change prevents merge submission. A required queue is used with the pinned method, and an incompatible queue policy blocks submission. Without a queue, a fixed method is honored and the open method uses the first permitted choice in merge, squash, rebase order. A compatible pending queue or auto-merge request leaves delivery in progress regardless of submission exit status until GitHub confirms the exact merge, a merge blocker ends the wait, or the turn is cancelled. In the absence of an exact merge or compatible pending acceptance, refusal, observed acceptance loss or failure to confirm reaches `mergeUnconfirmed` with `status: 'merge-unconfirmed'` and no local update [[playbook-45](#playbook-45)] [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)].
- Retry an interrupted merge from its saved position without an actor result. In the ordinary merge path, an exact eligible open PR without pending or lost acceptance permits fresh submission. After a lost submission acknowledgement, the exact accepted PR is observed without resubmission, and the exact merged PR reaches local update without submission. Without a retained failure, a changed delivery, an unrelated merge, a closed unmerged PR or observable loss of acceptance reaches `mergeUnconfirmed` without submission or local update [[playbook-45](#playbook-45)] [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)].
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
