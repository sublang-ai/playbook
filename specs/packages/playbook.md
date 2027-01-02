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
The action items shall stand in the order in which source authors their steps: `inspect-1` for INSPECT, and for the other workflows the following:

| Workflow | Ordered action items |
| --- | --- |
| BRANCH | `branch-20`, `branch-1`, `branch-14`, `branch-15`, `branch-16` |
| PR | `pr-129`, `pr-1`, `pr-2`, `pr-40`, `pr-3`, `pr-4`, `pr-6`, `pr-7` |
| REVIEW | `review-28`, `review-1`, `review-3`, `review-4`, `review-29`, `review-2`, `review-30`, `review-31` |
| CODE | `code-38`, `code-39`, `code-1`, `code-2`, `code-40`, `code-41`, `code-3` |
| DEV | `dev-1`, `dev-5`, `dev-3`, `dev-4`, `dev-2`, `dev-53`, `dev-6` |
| DECIDE | `decide-21`, `decide-22`, `decide-1`, `decide-2`, `decide-3`, `decide-23`, `decide-24`, `decide-4` |

Each FSM state that invokes an actor shall cite its action item through `sourceItem`, matching the item ID without regard to ASCII letter case.
Boss and Captain shall remain fixed actors outside `Roles:`, and the source and GEARS shall declare no role alias.
The registry manifest's `requiredRoleIds` under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] shall equal the canonical lowercase local ids derived from that exact `Roles:` list, and source roles that collide after canonicalization shall reject.
The FSM artifact shall export and the registry manifest's `concurrentRoleSets` under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] shall declare the same canonical role-id arrays derived in source order from the GEARS parallel groups: CODE, REVIEW, DEV, BRANCH, PR, and INSPECT shall declare none, and DECIDE shall declare exactly `[['coder', 'reviewer']]`.
The CODE, DECIDE, PR and DEV sources shall declare their delivery milestones, and DEV its relay [[delivered-runs-6](delivered-runs.md#delivered-runs-6)], and their GEARS and shipped artifacts shall carry exactly those, without adding an action for them.
Each maintained artifact, registry, and authored or generated runtime sibling shall declare one artifact schema that the shared engine supports [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] and keep its compatibility declaration, delegated-player state/result topology, and authority metadata mutually exact by declaring every delegated-player state and outcome payload field as that schema requires.

#### playbook-2

Where a delegated-role FSM state cites a GEARS action item through `sourceItem` [[playbook-1](#playbook-1)], its authored prompt body shall equal that item's blockquote body verbatim, including fenced instruction text, quoted relay fragments, and placeholder tokens.

#### playbook-3

Where a delegated-role FSM state cites a GEARS action item [[playbook-1](#playbook-1)], its `input.role` and `meta.playbook.role` shall equal the canonical local id of the `Coder`, `Reviewer`, `Analyst`, or `Inspector` role under which that item is declared — `coder` for BRANCH's naming decision and PR's publication and check diagnosis and `inspector` for INSPECT — and the compiled state metadata shall define no host-binding or player-id field.

#### playbook-4

Where a workflow FSM declares an ordered transition arm, the arm shall be reachable by an input and context that satisfy its guard and falsify every earlier arm under XState first-match semantics.

#### playbook-66

Each SDLC workflow Source shall describe its behavior from the request and its own contract, identifying other playbooks only where it calls them [DR-118](../decisions/118-review-at-the-round-bound.md).
It shall state every output it returns, and every property and value it reads of a called workflow's output, by the exact names the called workflow's Source gives them ([DR-066](../decisions/066-a-playbook-states-its-own-output.md)).
A called workflow shall apply the same contract regardless of sender, with no caller-specific header, prompt, mode, inferred kind or assumed next step.
Its registry intent shall describe the same sender-independent contract.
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
| Every REVIEW Reviewer round [[playbook-21](#playbook-21)] | Work beyond the requested intent and needless complexity are findings. No finding asks for work beyond the request. Where the request is met without what a finding faults, the finding asks for its removal. |
| REVIEW's Coder disposition [[playbook-62](#playbook-62)] | Rebut a finding that asks for work beyond the request. Fix each root cause in the simplest reliable way, prefer a fix that removes a rule, case or check to one that adds one, and replace the design when fixes keep adding exceptions or patches. |
| PR check diagnosis and its coding request [[playbook-46](#playbook-46)] | Choose the simplest remedy that reliably fixes the cause within the original request. |

#### playbook-77

In each CODE phase [[playbook-20](#playbook-20)], DECIDE synthesis [[playbook-22](#playbook-22)], REVIEW disposition [[playbook-62](#playbook-62)] and their corrections [[playbook-74](#playbook-74)], the prompt shall tell Coder to stop at the local commit, report any requested delivery as pending and never push, open a pull request, enable auto-merge or merge, regardless of the original request or a Boss reply.

#### playbook-52

Every DEV prompt that invokes Analyst shall require a reply selecting work to give the chosen development path and a planning note of at most ten lines stating why — the decisions and spec items that settle the work, or the open point a decision must settle — carrying the scope, delivery destination or reason for local work, and any fact from a named issue that the called playbooks need, and shall leave design, proposals, implementation instructions and file-level findings to the called playbooks.
The prompt shall bound Analyst's reading of the specs and the repository to what the routing choice requires.
The prompt shall permit one short question only when Boss's answer determines the workflow path, intended delivery destination, authorized scope of commits for delivery, or whether Boss wants repository work.
The question shall state the alternatives and any obstacle that makes the choice necessary.
The prompt shall require a reply that chooses a path to ask nothing and a reply that asks Boss to choose no path, leaving choices within the selected path to the called playbooks.

### Workflow behavior

#### playbook-65

When a maintained SDLC workflow starts with uncommitted changes in the folder, it shall proceed with them present as Boss's context, leaving unrelated ones as they are ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).
The prompts of every CODE phase, DECIDE's synthesis and REVIEW's Coder disposition shall say in one wording that what is uncommitted when Coder begins was there before it, to be left as it is, or committed where the work builds on it and named, and that Coder leaves nothing of its own uncommitted when it is done.
Where preserving that work leaves a genuine choice about scope, the workflow shall ask Boss one question naming the affected paths and the alternatives before acting on them [[playbook-12](#playbook-12)].

#### playbook-20

When CODE receives a coding request, it shall set up and observe the folder [[playbook-73](#playbook-73)] [[playbook-74](#playbook-74)], complete one direct implementation phase or the required IR phases, each ending with one new commit [[playbook-32](#playbook-32)], and have all requested work reviewed once ([DR-102](../decisions/102-code-reviews-the-intent-once.md)):

- Continue an identified IR one unfinished requested task at a time, in IR order. Without a task limit the request covers every unfinished task. The final IR task for CODE is the last requested task. Where the request leaves tasks for later, keep them and the IR open and limit any completion claim to the requested work.
- For a new change create an IR if the request requires one or the work needs multiple commits. Otherwise implement the change directly.
- Treat documentation or status work implementing no unfinished task as a new change. Never reopen a completed task or infer owner acceptance.
- Record obligations assigned by the request in any new IR, settle them in the assigned task, and report each disposition with its location or evidence in the phase commit.
- After a new IR or nonfinal task, continue to the next unfinished requested task. The later task prompt explains that the requested work receives one independent review after its final task, so Coder asks Boss for no interim review.
- After the direct or final task, check the work [[playbook-74](#playbook-74)] and then call REVIEW once over all requested work, including the commits after the one kept at setup up to the checked one, and the resulting repository state. Relay the original request with its criteria, intended use and required checks [[playbook-63](#playbook-63)], that scope, the final phase's Coder output and any IR number.

#### playbook-73

When CODE receives a request or DECIDE a topic, it shall make sure by a script step, before any player works, that the folder is in a repository with a commit, and keep the commit at HEAD as the start of its review's scope ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

- A repository with no commit gets an empty first commit, with staged content kept.
- An existing commit is kept as it is.
- An empty folder that is in no repository gets one. A folder that holds anything and is in none gets none: the step refuses and says to run `git init` there, leaving the folder as it was.
- A refusal parks the workflow as failed with a failure that names the setup and then, from the next line, gives the reason this refusal printed on standard output unchanged.

#### playbook-74

Where work of CODE, DECIDE or REVIEW must be committed, the workflow shall accept it only on a script step's check of the folder against an observation that an earlier script step kept from before the work ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

| Workflow | Observes | Checks |
| --- | --- | --- |
| CODE | once for a request, before the first phase | once the direct phase or the final IR task is complete, before REVIEW [[playbook-20](#playbook-20)] |
| DECIDE | once for a topic given while no question waits, before the proposals | once the synthesis is complete, before REVIEW [[playbook-22](#playbook-22)] |
| REVIEW | before each Coder disposition, by an observation that refuses unless HEAD is the commit under review [[playbook-62](#playbook-62)] | after a `committed` disposition, before the next round [[playbook-62](#playbook-62)] |

- The check passes on one or more new commits that descend from the observed one, with nothing that Git sees uncommitted except what was uncommitted at the observation and is unchanged since, and with every file that was uncommitted at the observation either as it was then or held otherwise at HEAD than in the observed commit. It gives the commit at HEAD.
- It refuses as lost each file that was uncommitted at the observation and is not as it was then, while HEAD holds of that file what the observed commit held, and prints the command that brings such a file back from the observation, run from the top folder of the worktree with the file's name taken literally. It reads such a file as it is in the folder, also where Git has come to ignore it since. Every other uncommitted file it refuses as left uncommitted.
- The folder it compares is its files as `git add --all` would stage them over HEAD, leaving the index and the files as they are.
- A refusal prints every reason it found, a failure of Git's own included, on standard error for the step's record and on standard output for Coder, there without the oldest lines where they exceed what a step may keep. It names each file on a line of its own as the name is written, whatever the repository sets, or as Git quotes it where the name holds a control character, a quote or a backslash.
- It looks at the folder as it is when it runs, so it answers the same on an unchanged folder, and the failure state's retry passes once the folder is put right. Where a tool of its comparison fails, it refuses.
- The first refusal after a completed phase, synthesis or disposition sends Coder back once, in a step that relays the printed reason and asks to put right what the run left and nothing else, bringing back each file the reason calls lost or committing it where the work builds on what it held. Its completed reply leads to the check again, its question suspends for Boss [[playbook-12](#playbook-12)], and the Coder output of the work stays the one relayed.
- After that correction every further refusal, on a retry too, parks the workflow as failed with a failure that names the check, says that the step's record holds more of a reason that is cut [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)] and then, from the next line, gives the reason this refusal printed on standard output unchanged.
- A refused observation parks the workflow as failed with a failure that names the observation and then, from the next line, gives the reason this refusal printed on standard output unchanged.
- Only an observation that succeeded is kept. An answer, a retry, a correction and a Boss jump keep it, and so does a new topic for DECIDE while it waits for an answer, which restarts both proposals. Boss jumps into no script step and not into the correction, and to a Coder phase, the synthesis or the proposals only once an observation is kept, to CODE's later IR-task phase only once an IR number is kept too.
- Each Source's copy of an observation or a check equals its canonical text in `reference/git-steps/`, where REVIEW's observation is the shared one with the comparison of [[playbook-62](#playbook-62)] added.

#### playbook-63

When CODE receives a coding request, CODE shall require Coder to define and complete implementation verification as follows ([DR-116](../decisions/116-end-to-end-development.md)):

- A new IR names the required checks in its Verification section as runnable commands or reproducible procedures.
- In the final IR task [[playbook-20](#playbook-20)], Coder checks every IR acceptance criterion and executes every test named in the IR's Verification, including tests described as procedures or assertions. Owner decisions and later milestones stay pending until they occur.
- An IR criterion or test that depends on a task left for a later request stays pending unless the request itself requires it. Coder identifies each pending criterion or test and its deferred task in the final phase commit and report. CODE excludes these pending items from the requirements for both phase completion [[playbook-32](#playbook-32)] and the review it requests [[playbook-20](#playbook-20)].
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

CODE shall take `lastCodeCommit` from the passed check of its work [[playbook-74](#playbook-74)] and copy the evaluated revision and report, where returned, verbatim from REVIEW.
An authored child failure or abort, or invalid terminal output, shall return `{status:'review-failed',lastCodeCommit,error}` with the compact error.
A control-plane failure outside the child result contract shall park CODE with that error [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].

#### playbook-21

When REVIEW receives an ordinary request on direct or nested entry, it shall evaluate the requested committed scope against the supplied intent, criteria, checks and intended use [DR-118](../decisions/118-review-at-the-round-bound.md).
Reviewer shall resolve the scope from the request and Git history, asking one specific question when ambiguity prevents review and resuming the same round with the answer [[playbook-12](#playbook-12)].
Each round shall use the original request and the cumulative committed state, including every review-fix commit.
When a review starts REVIEW shall read the commit at HEAD by its own command and keep it as the commit under review, and where Git can read none it shall park as failed before any player works ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).
Only a passed check of a fix [[playbook-74](#playbook-74)] shall replace that commit, by the one the check gives.
Each round shall name the commit under review to Reviewer and ask for the scope as it stands there, whatever HEAD has become.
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
| `evaluatedRevision` | Full lowercase Git OID (40 or 64 hex digits) of the commit under review in the round that gave the verdict [[playbook-21](#playbook-21)], never taken from a report. |
| `reviewerOutput` | Complete, nonblank canonical final text of the accepted Reviewer exchange [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)]. |

All three verdicts shall complete the child successfully under the terminal contract [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)], leaving acceptance to each caller.
An incomplete exchange, abort or execution failure shall supply no assessment.

#### playbook-62

When a Reviewer round finishes, REVIEW shall end on `clean` at any round and otherwise send every finding to Coder before the third round ([DR-102](../decisions/102-code-reviews-the-intent-once.md)).
Coder shall receive the complete request and findings, and make one new review-fix commit for accepted findings or rebut all with evidence and no commit [[playbook-34](#playbook-34)].
Coder shall first receive findings only while the commit at HEAD is the commit under review [[playbook-21](#playbook-21)]: the observation before a disposition [[playbook-74](#playbook-74)] compares the commit it reads with the commit under review before it reads any file, and a difference parks REVIEW as failed, before Coder is called, with a failure that names both commits.
A fix shall pass the check of committed work [[playbook-74](#playbook-74)] before the next round.
A rebuttal of all findings shall pass, before the next round, a script step's check that HEAD is the observed commit and that every file is as the observation holds it, read as it is in the folder also where Git has come to ignore it since. A refusal names each changed file and a moved HEAD and parks REVIEW as failed, with no correction, with a failure that gives the reason this refusal printed; its retry runs the check again and passes once the folder is put back.
Every later round receives the disposition with the findings Coder received.
Each accepted disposition advances one round, and a correction advances none.
At the third round REVIEW shall return the verdict and evidence [[playbook-26](#playbook-26)] with no fourth round, additional disposition or approval wait.
Restarting the first round on Boss interruption clears prior round data, keeps the request and the commit under review [[playbook-21](#playbook-21)] and resets its count to one.
Redoing a later round retains its count and preceding findings and disposition.
A passed check of a fix or of a rebuttal shall discard the observation of the disposition before it. A Boss jump shall enter a Reviewer round only while a commit under review is kept and no observation is, and the disposition only while one is kept and no disposition of the current findings is accepted. From an accepted disposition until its check passes no jump is offered.

#### playbook-22

When DECIDE receives a topic, it shall set up and observe the folder [[playbook-73](#playbook-73)] [[playbook-74](#playbook-74)], obtain concurrent independent proposals [[playbook-36](#playbook-36)], reveal neither until both are complete, and have Coder synthesize them into one decision commit that passes the check [[playbook-74](#playbook-74)].
After that check DECIDE shall call REVIEW once with the original topic and intended use supplied, the commits after the one kept at setup up to the checked one with the resulting state, Coder's independent proposal and synthesis output, asking whether the decision meets the intent and settles the choices the request requires and no others.

#### playbook-25

When REVIEW completes the correlated call [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)], DECIDE shall validate the closed assessment record [[playbook-26](#playbook-26)] and route solely on its verdict:

| Verdict | Exact DECIDE output |
| --- | --- |
| `clean` | `{status:'complete',decideCommit,evaluatedRevision}` |
| `ready-with-findings` | `{status:'ready-with-findings',decideCommit,evaluatedRevision,reviewerOutput}` |
| `blocked` | `{status:'review-blocked',lastDecideCommit,assessment}`, where `assessment` is the entire returned record with `verdict:'blocked'`. |

DECIDE shall take its own commit from the passed check of the synthesis [[playbook-74](#playbook-74)] and copy the evaluated revision and report, where returned, verbatim from REVIEW.
An authored child failure or abort, or invalid terminal output, shall return `{status:'review-failed',lastDecideCommit,reviewStatus,error?}` with `reviewStatus` equal to `aborted` for a child abort and `error` otherwise, and the compact error for an invalid result or execution error, or for an abort that supplies one.
A control-plane failure outside the child result contract shall park DECIDE with that error [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].

#### playbook-38

When DEV receives a development request, DEV shall relay it with relevant discussion and run results to Analyst and accept only an affirmatively supported outcome under [[playbook-39](#playbook-39)].
The Analyst shall choose one of the following outcomes using that input, any named issue and its comments, and the repository facts needed for that choice ([DR-116](../decisions/116-end-to-end-development.md)):

- **Needs Boss reply.** Ask one question under [[playbook-52](#playbook-52)] when a routing choice remains unresolved. If a configured remote cannot support delivery as requested, identify the obstacle and ask for the routing choice that remains.
- **Discussion complete.** After a Boss reply settling that no work is wanted, complete without a child call.
- **Code or decide then code.** Use a plain path only when Boss asks for local work or there is no remote. Take decisions Boss states in the request as settled, also where the specs say otherwise, since CODE brings the specs in line. Choose DECIDE when the work depends on a design decision that remains open or contradicted. Otherwise choose CODE.
- **Code via pull request or decide then code via pull request.** Apply the same design choice when the repository has a remote and Boss has authorized development without limiting delivery to local work. The PR path prepares a delivery branch, opens or reuses its matching PR and merges on green. Carry an explicit continuation request in the plan with the exact branch name [[playbook-43](#playbook-43)]. Ask one route question before branch preparation if a requested existing PR or a hold on merging conflicts with that path. No issue or separate request to publish is required. Resolve the GitHub destination and default base read-only. A missing base, unavailable access or unsupported remote is an obstacle to resolve. For creation and continuation alike, identify any commits the PR would publish outside the requested scope and ask whether to include them or choose a different route. Earlier commits within scope need no further authorization.

DEV shall carry out the selected path itself without returning to the session Captain for another routing decision:

- On a PR path, first call BRANCH with the request, relevant discussion and verbatim planning result carrying the intended destination. Require canonical `branched` or `continued` success [[playbook-48](#playbook-48)] before calling CODE or DECIDE.
- When the route requires design, call DECIDE with the request, discussion and verbatim plan. State that implementation follows, that a design finding whose resolution the report states goes in the first implementation task, and that among design findings only a choice Boss must make blocks implementation.
- Accept either DECIDE success under [[playbook-25](#playbook-25)] and include its decision commit and evaluated revision in the CODE request. For a success with findings, quote the entire report, assign settlement to the first actual implementation task, and require evidence at that commit and the final evaluated revision [[playbook-20](#playbook-20)].
- Call CODE with the request, relevant discussion and verbatim planning result, adding no IR requirement so that CODE's rule decides between a direct change and an IR [[playbook-20](#playbook-20)], and require a clean, verified assessment of the entire authorized change. Include the design commit and its review fixes whenever design ran. For PR delivery specify the full change from the merge base with the intended target through the candidate, including authorized commits already present at branch entry.
- After CODE returns its clean success [[playbook-24](#playbook-24)] with passing verification [[playbook-63](#playbook-63)], complete the local path with that result. On the PR path call PR only after the same clean success and after DEV's own command `dev-53` in the script state `checkHead`, run once immediately before the call, has found the commit at HEAD to be that result's final evaluated revision, parking as failed with nothing published where it is another, a retry running that command again and no step before it ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)). Call it with the request, relevant discussion, verbatim planning result carrying the intended destination, BRANCH's issue or request summary, branch and base revision, the delivery scope DEV supplied to CODE, and CODE's single clean result with the last implementation commit and final evaluated revision. This result supplies the review evidence for PR admission [[playbook-44](#playbook-44)]. DEV completes with PR's canonical success result.
- Take the summary and child-proven identities solely from the respective children's canonical structured results.
- An authored child abort, failure or insufficient success stops the path and relays that result. A child failure outside its authored contract parks DEV with its control-plane error.
- Return exactly `{status:'discussion-complete'}`, `{status:'complete',childPlaybookId,childOutput}` with the output of the last child, or `{status:'child-failed',childResult}` with the canonical result of the child that stopped the path. Omit `childOutput` where that child returned none.

#### playbook-43

When BRANCH receives a development request, it shall read the commit at HEAD by its own command `branch-20` in the script state `readHead` and keep it as `baseRevision`, park as failed before any player works where Git can read none ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)), and relay the complete request in one short, read-only Coder call for the naming decision [DR-050](../decisions/050-pull-request-delivery.md):

- Identify the delivery remote, its GitHub repository and any requested destination and default base. Limit lookup to missing remote and issue context. Leave verification and checkout to scripts [[playbook-72](#playbook-72)].
- Summarize the request or the named issue and its comments. Reuse facts from a successful read for this request when supplied. Otherwise read the issue with `gh issue view --comments --json title,body,comments`, using its URL as given or resolving its number in the delivery repository with `--repo`.
- Require affirmative support for one outcome [[playbook-49](#playbook-49)] without a fixed reply format.
  - **New branch** by default. Choose `issue-N-short-kebab-slug` for issue N or a short kebab-case request slug otherwise.
  - **Continue** only when Boss explicitly asks to continue work on a named existing branch. Retain the exact name, including any slashes. A mention, the current checkout or a name collision alone never authorizes continuation.
  - **Refused** with the complete reason for a missing or unreadable issue or a conflicting destination.
  - **Needs Boss reply** for ambiguity in the operation, destination, issue or work. Ask one specific question before either branch check runs [[playbook-12](#playbook-12)].
- Keep `baseRevision` through a question and its answer, a corrected judgment, a retry of the naming and Boss's jump back to it, and read HEAD again only for a new request.
- Let Boss jump to the naming alone, since every other step needs what an earlier one established.
- Work in the directory the session names, which no option sets [[playbook-runtime-120](playbook-runtime.md#playbook-runtime-120)].
- Preserve the starting commit, index and all staged, unstaged and untracked content throughout branch preparation, without pulling, resetting, stashing or committing [DR-116](../decisions/116-end-to-end-development.md).

#### playbook-72

When BRANCH accepts a new branch or continuation decision [[playbook-43](#playbook-43)], the maintained artifact shall execute the corresponding script steps under [DR-016](../decisions/016-script-actors.md):

- Run one static POSIX command per step, binding only `baseRevision` and the required values from the accepted arm [[playbook-49](#playbook-49)] as inert single-quoted literals in its opening assignments. Invoke no player or judge.
- For either read-only check require HEAD at `baseRevision`, a valid literal Git branch name, a match between the remote's effective push URL and the retained GitHub repository, successful `gh auth status` for its host and a matching `gh repo view HOST/OWNER/REPO --json nameWithOwner,defaultBranchRef` with a nonempty default branch. Enforce every supplied destination constraint.
- Treat missing or invalid inputs and lookup errors as failures. Only a successful lookup proving absence can establish that a name is free. Never fall back between operations.
- Route by exit status alone [[playbook-48](#playbook-48)]. Record the failed check in the script's diagnostics. Keep command output in telemetry [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)].
- On recovery consume an admissible saved result without re-execution [[recovery-3](recovery.md#recovery-3)]. Apply the same write checks on every invocation of `createBranch`. An existing branch at the expected commit never proves a previous attempt succeeded.

| Action and state | Required operation | Zero exit | Nonzero exit |
| --- | --- | --- | --- |
| `branch-14` · `checkNewBranch` | Read-only checks, including the naming rule [[playbook-43](#playbook-43)] and confirmed absence of the exact branch ref both locally and at the push destination | `createBranch` | `newBranchChecksFailed` |
| `branch-15` · `createBranch` | Recheck HEAD, push destination and local and remote name availability immediately before non-overwriting `git switch -c` at the current commit. Confirm the exact attached ref and unchanged commit | `branched` | `checkoutUnconfirmed` |
| `branch-16` · `verifyContinuation` | Read-only checks, including exact equality of symbolic HEAD to `refs/heads/<branch>` and inequality of the branch to the default. Never create or switch | `continued` | `continuationChecksFailed` |

#### playbook-44

When PR has read the candidate of a delivery request [[playbook-76](#playbook-76)], PR shall relay that commit and the complete input to Coder, including any supplied issue summary, branch, base revision, last implementation commit, exact final evaluated revision, and intended destination, in one call that asks Coder to preserve the local HEAD, index and worktree, and accept only an affirmatively supported outcome among opened, reported merged, not published, and needs Boss reply [DR-122](../decisions/122-pr-follows-github.md):

- Coder shall take the attached non-default branch as the delivery branch and refuse a checkout whose HEAD is not the candidate. Any supplied branch, final evaluated revision, repository and target branch must match that delivery. A supplied branch entry revision or last implementation commit must be on the candidate's ancestry, in that order when both are supplied. The proposed scope is the full change from the merge base with the target branch to the candidate.
- On entry and continuation, Coder shall read GitHub before writing, including open, closed and merged pull requests for the delivery branch. Keep any PR number and URL already established for this attempt. Match both repositories, head and default base branches and the full candidate OID. Refuse a conflicting open destination. Never infer delivery from a branch name, a push acknowledgement, a check result or the absence of an open PR.
- For an unambiguous exact merge, even if the branch has since been removed remotely, Coder shall report the identities and observed state without publishing, reconstructing review evidence or choosing a merge method. The `reportedMerged` arm authorizes only independent confirmation [[playbook-47](#playbook-47)].
- Reuse a matching open PR. Advance an older head only by the verified non-force publication below. If only a closed unmerged PR or a merge of a different head remains, use `needsBossReply` to ask whether to publish a new PR or stop. Ask which delivery to use if matches compete. Wait without reopening, replacing or pushing [[playbook-12](#playbook-12)]. A replacement authorization covers only the identified prior PR. Recheck for subsequent work and apply every publication prerequisite. Boss can instead end the run through the host [[playbook-captain-62](playbook-captain.md#playbook-captain-62)].
- For new and reused open deliveries Coder shall resolve `mergePolicy` before publication or acceptance, using a method required by Boss, by the target repository, or by both in agreement. If neither source requires a method, use `repository` and leave the choice to the base rules at submission [[playbook-47](#playbook-47)]. Coder shall check any fixed method against the target's current GitHub rules.
- Before publication or reuse of an open PR, Coder shall ask for a supported remote when either effective fetch or push URL cannot be validated by the repair and cleanup steps. Both accept HTTPS without user information, ssh://git@host/owner/repo, or git@host:owner/repo with the literal pinned host and optional .git suffix.
- Before publication or accepting an existing open delivery, Coder shall confirm clean independent review and recorded passing verification for the proposed scope at that exact OID, including fresh evidence for inputs changed by review fixes [[playbook-63](#playbook-63)] [[playbook-64](#playbook-64)]. Compare the scope of the review request and the returned evaluated revision with the proposal. A matching revision alone cannot establish coverage. Coder shall push that OID to the delivery branch ref on the selected remote by ordinary non-force push only if the remote ref does not already carry it, then ensure the upstream matches. After an uncertain write, read GitHub again before attempting any remaining work.
- Where no matching PR exists and the history permits creation, Coder shall open one against that base with a title naming the change and a body summarizing the proposed change through the evaluated revision, the verification the commits report, and a closing reference to the identified issue, qualified with its owner and repository for a cross-repository issue.
- Coder shall read the resulting PR on GitHub, applying the same identity, merge and closure rules if its state has changed. Report its number, URL, base and head repositories and branches, exact head OID, observed state and the commits GitHub confirms it carries. For an open PR include the resolved policy and original verification evidence [[playbook-46](#playbook-46)]. Stop at the report, without waiting for checks, requesting a merge, merging or changing checkout.
- Match the delivery facts regardless of wording or extra work already done. `opened` covers both new and existing publication with nothing left to push, whatever the checks or pending merge request. Pass its pins [[playbook-49](#playbook-49)], with the candidate as the published head [[playbook-76](#playbook-76)], to the check wait [[playbook-45](#playbook-45)]. An exact merge reported after the Coder went beyond the opening instructions still takes `reportedMerged`. Neither arm proves delivery.
- For not published — including a mismatched checkout or destination, an unresolved or mismatched supplied revision, missing or stale evidence required for publication, a definitively rejected publication with no matching delivery, or a PR that cannot be opened or confirmed — PR terminates with Coder's complete report and its reason, opening nothing further.
- For needs Boss reply, Coder asks one question before pushing or opening anything when the issue, branch or target is unresolved, Boss and repository requirements disagree, the request imposes a hold outside the supported merge policy, or GitHub's current rules prevent the required method. The question names the choice or conflict and available alternatives [[playbook-12](#playbook-12)].
- No particular wording or format of Coder's reply is required. Where a report lacks identifiable facts, seek only the missing evidence under [[call-continuation-9](call-continuation.md#call-continuation-9)] without repeating publication.

#### playbook-76

When PR receives a delivery request, it shall read the commit at HEAD by its own command `pr-129` in the script state `readHead`, before any player works, and keep it as the candidate and published head, taking no revision from a report ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

- Where Git can read no commit at HEAD, PR parks as failed with a failure that says so and that a commit, or the folder of the repository, is needed. The failure state's retry reads again.
- An answer, a retry and a jump to the opening keep the commit [[playbook-44](#playbook-44)]. Only a new delivery request reads HEAD again.
- The commit stays the original evaluated revision through every repair [[playbook-46](#playbook-46)].

#### playbook-45

Where PR waits for checks, publishes a fix, merges, or updates the local default branch, the maintained artifact shall compile that action into one `script` state running exactly one static POSIX command in the repository with zero and nonzero exits and no player, judge or adjudication [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)]:

| Item | Step | Exit zero establishes | Exit nonzero routes |
| --- | --- | --- | --- |
| `pr-2` | check wait, on the first published head and again after a diagnosis that permits it or a published fix | checks passed or the exact head merged [[playbook-70](#playbook-70)] | diagnose the check wait under [[playbook-46](#playbook-46)] |
| `pr-4` | fix publication | the pinned pull request now has the exact newly evaluated head | check for an intervening merge before `fixNotPublished` [[playbook-47](#playbook-47)] |
| `pr-6` | merge and observe acceptance | GitHub confirms `MERGED` for the pinned pull request and exact published head [[playbook-47](#playbook-47)] | retained failure or merge unconfirmed [[playbook-47](#playbook-47)] |
| `pr-7` | safe local update and cleanup | the local default branch was updated to include the merge | local default not updated [[playbook-47](#playbook-47)] |

- The GEARS shall carry `Captain shall run:` in exactly these items and the read of HEAD [[playbook-76](#playbook-76)] and carry no `## Optimizations` section [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md).
- Each step shall take its delivery identities and, for submission, merge policy from the accepted opening arm [[playbook-49](#playbook-49)], using the current published head after a confirmed repair [[playbook-46](#playbook-46)]. It shall bind only required values, as inert single-quoted literals in its opening assignments, pass them as data and refuse missing or invalid values. Script output remains telemetry and does not enter machine context or a prompt [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)].
- For `pr-6` bind the delivery identities plus one required `<merge-action>` word from `mergeAction`. Retain `confirm-only` for a reported merge or a retained failure [[playbook-47](#playbook-47)], otherwise the accepted `mergePolicy` value (`repository`, `merge`, `squash` or `rebase`) after the check wait. Pass no separate policy or failure to the command. Never default a missing or invalid action to submission.
- The FSM shall keep the action and any retained terminal and payload across retry of that confirmation. Re-entering any step before merge confirmation shall immediately clear the old merge action, retained failure and its child result. Only a fresh wait success, merge report or retained failure may set the next action. Route `pr-6` exit zero to local update. On nonzero route to that retained terminal with its payload when present, otherwise to `mergeUnconfirmed` [[playbook-48](#playbook-48)].
- The check wait shall apply [[playbook-70](#playbook-70)] to the exact published head. For an open PR without pending acceptance, require passing checks on that head alone. Six consecutive successful rollups ten seconds apart that cannot establish the requirements cause diagnosis on the sixth observation. An absence of checks counts as passed only with six authoritative observations of no checks ten seconds apart and confirmation that no required check is outstanding.
- Boss shall jump to the opening or the diagnosis alone, into no script step: to the opening only while the published head is kept and no diagnosis has been accepted as actionable since the delivery request, and to the diagnosis only while the identities, published head and merge policy of an open delivery are retained. The failure state's retry runs an interrupted script step again.
- Fix publication shall validate the effective push URL using the supported URL forms checked at opening [[playbook-44](#playbook-44)].
- On entry and on retry without a saved result [[recovery-3](recovery.md#recovery-3)], fix publication shall require the candidate's canonical CODE success and strict descent from the prior published head [[playbook-46](#playbook-46)], then check the pinned PR number, URL, base repository and branch, head repository and branch and head OID. A push also requires the PR to be open and the remote head ref confirmed:
  - When GitHub confirms the exact PR already merged at the candidate OID on entry or during confirmation, exit successfully without another push, even if the remote ref has been removed.
  - For the remaining cases require an open PR. When it and its remote head ref already show the candidate, exit successfully without another push.
  - When the remote head ref shows the candidate and the PR still shows the prior head, wait for PR confirmation without pushing.
  - When both show the prior head, verify the local delivery branch is checked out at the candidate and the push destination is the pinned repository, then push the exact candidate to the pinned branch by ordinary non-force push and wait for confirmation.
  - If the push acknowledgement is lost, observe the remote before settling. For a still open PR, accept only the candidate on the exact PR and its remote head ref, with at most twelve queries five seconds apart.
  - An invalid candidate, identity mismatch, unexpected head, ambiguous observation, rejected push, or unconfirmed publication exits nonzero without starting a check wait.

#### playbook-70

When the check wait starts or resumes [[playbook-45](#playbook-45)], PR shall observe GitHub before acting and keep checking the PR number and URL, both repositories and branches and the published OID on every observation [DR-122](../decisions/122-pr-follows-github.md):

- An exact merge at any observation exits zero immediately for independent merge confirmation [[playbook-47](#playbook-47)]. An identity mismatch, ambiguous observation or closed unmerged PR exits nonzero without submission.
- For unreadable GitHub evidence, retry five seconds apart without submitting, repeating a request or inferring withdrawal, as in [[playbook-47](#playbook-47)]. A readable observation resets the failure count. The sixth consecutive failed observation makes acceptance unverifiable and exits nonzero for diagnosis.
- On the first confirmed open observation, before waiting for checks, request auto-merge for a non-draft PR if the feature is enabled and compatible with the current default base, merge method and required queue [[playbook-47](#playbook-47)]. If GitHub cannot enforce that policy for the expected head, skip enablement. Supply the expected head OID and the permitted method, including the repository choice when no method is fixed. A required queue must enforce a compatible method. Use an operation that can only enable auto-merge. Never substitute a direct merge during the wait.
- Do not submit over a pending request, queue entry, observed withdrawal or incompatible policy. After an attempt, including a lost response, read GitHub again. Never infer acceptance from the command's exit. Unavailable, incompatible or declined enablement with no standing or lost acceptance leaves the ordinary check and merge path in force. Resolve uncertainty by observation before any further submission.
- With compatible acceptance pending, GitHub's required checks govern. Diagnose a failed required check, keep observing pending requirements under ordinary cancellation [[playbook-runtime-13](playbook-runtime.md#playbook-runtime-13)], and start no repair for a nonrequired failure alone. While requirements remain uncertain, any running check or pending rollup resets the registration count, including work not marked required. Only a named required check missing for six consecutive readable, idle observations ten seconds apart triggers registration diagnosis. No acceptance waives identity checks or proves a merge.
- With compatible acceptance and a workflow or code-scanning rule without a named check, keep waiting while any check runs or the rollup is pending, even if all named checks passed. With no checks, require the six observations establishing absence [[playbook-45](#playbook-45)]. Once the required checks pass or absence is established, continue to merge observation without requiring clean mergeability [[playbook-47](#playbook-47)]. With compatible acceptance and no such rule, proceed as soon as the required checks pass.
- With no pending or lost acceptance, running checks wait, passing checks lead to merge and failed checks go to diagnosis [[playbook-46](#playbook-46)]. On a retry or new repair head, re-evaluate current evidence without duplicating or withdrawing a request. If acceptance is incompatible or lost [[playbook-47](#playbook-47)] or unverifiable under the read limit above, exit nonzero for diagnosis [[playbook-46](#playbook-46)] without resubmission.

#### playbook-46

When the check wait exits nonzero, PR shall ask Coder in the diagnosis action `pr-40` [[playbook-49](#playbook-49)] to examine GitHub evidence for the pinned pull request and exact published head, the matching local checkout, and prior repair attempts on that pull request, then act on the affirmatively supported diagnosis [DR-116](../decisions/116-end-to-end-development.md):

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

Where BRANCH or PR runs, its compiled FSM shall declare exactly these final states, each with the terminal kind of [[playbook-41](#playbook-41)] and the output that its entering step proves:

| Workflow | Final state | Kind | Output | Entered by |
| --- | --- | --- | --- | --- |
| BRANCH | `branched` | success | `status: 'branched'`; semantic `branch` and `issueSummary`; `baseRevision` as read at HEAD [[playbook-43](#playbook-43)] | confirmed creation and checkout [[playbook-72](#playbook-72)] |
| BRANCH | `continued` | success | `status: 'continued'`; semantic `branch` and `issueSummary`; `baseRevision` as read at HEAD [[playbook-43](#playbook-43)] | verified continuation on the attached branch [[playbook-72](#playbook-72)] |
| BRANCH | `refusedByCoder` | failure | `status: 'refused'`; verbatim `coderOutput` | refused [[playbook-43](#playbook-43)] |
| BRANCH | `newBranchChecksFailed` | failure | `status: 'refused'`; `reason: 'new-branch-checks-failed'` | nonzero exit of the read-only check for a new branch [[playbook-72](#playbook-72)] |
| BRANCH | `continuationChecksFailed` | failure | `status: 'refused'`; `reason: 'continuation-checks-failed'` | nonzero exit of the read-only check for continuation [[playbook-72](#playbook-72)] |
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
| BRANCH | `branched` for creation and `continued` for continuation, each after its final script succeeds [[playbook-72](#playbook-72)] | `refusedByCoder` for Coder's refusal [[playbook-43](#playbook-43)], `newBranchChecksFailed` and `continuationChecksFailed` for a failed read-only check and `checkoutUnconfirmed` for an unconfirmed switch [[playbook-72](#playbook-72)] |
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
REVIEW shall declare an explicitly empty `unfinishedFinalStateIds` set, and CODE and DECIDE shall each declare only `reviewFailed` [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)].
These declarations govern root retention [[playbook-captain-44](playbook-captain.md#playbook-captain-44)], and the run's ending governs idle investigation reach [[troubleshooting-6](troubleshooting.md#troubleshooting-6)].

#### playbook-32

Where CODE runs, each delegated Coder outcome shall declare and reconcile the exact payload authority and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Source state | Accepted outcome | Payload authority | Target state |
| --- | --- | --- | --- |
| `firstPhase` | `directImplementation` | presentation `coderOutput` | `check` |
| `firstPhase` | `newIr` | semantic `irNumber` | `taskPhase` |
| `firstPhase` | `moreTasks` | semantic `irNumber`, `irTask` | `taskPhase` |
| `firstPhase` | `finalTask` | presentation `coderOutput`; semantic `irNumber`, `irTask` | `check` |
| `firstPhase` | `needsBossReply` | presentation `question` | `awaitBossReply` |
| `taskPhase` | `moreTasks` | semantic `irNumber`, `irTask` | `taskPhase`, reentered |
| `taskPhase` | `finalTask` | presentation `coderOutput`; semantic `irNumber`, `irTask` | `check` |
| `taskPhase` | `needsBossReply` | presentation `question` | `awaitBossReply` |
| `correction` | `replied` | none | `check` |
| `correction` | `needsBossReply` | presentation `question` | `awaitBossReply` |

The script steps shall route on their exit status alone [[playbook-73](#playbook-73)] [[playbook-74](#playbook-74)]:

| Script state | Zero exit | Nonzero exit |
| --- | --- | --- |
| `setup`, entered by every new request | `observe` | `failed` |
| `observe` | `firstPhase` | `failed` |
| `check` | `review` | `correction` at the first refusal after the completed phase, `failed` at every later one |

- `firstPhase` / `directImplementation`: available for a new change that can finish in one commit and carries no requirement to use an IR, regardless of the subject of the change [[playbook-20](#playbook-20)] [[playbook-63](#playbook-63)].

For both phase states, `needsBossReply` shall use the compiler's standard framework-owned description [[compiler-results-5](compiler-results.md#compiler-results-5)] and mean an unanswered clarifying question required to finish the current coding phase at call end, excluding resolved interim questions and prerequisites only for later stages under the runtime's current-call adjudication rule [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)]; contradictory or insufficient completion evidence shall establish no forced commit outcome.
For an IR-task phase in either state, the prompts shall direct Coder to implement exactly the next unfinished task covered by the request [[playbook-20](#playbook-20)] and report in ordinary prose:

- Identify the implemented task and name the next unfinished requested task or state that the requested tasks are complete.
- Identify separately any unfinished tasks left for later requests.

In both states the outcome descriptions shall use `moreTasks` when another requested task still has unfinished Coder work and `finalTask` when the requested tasks are complete, even if other IR tasks remain unfinished [[playbook-20](#playbook-20)].
The Coder prompts shall require exactly one phase-owned commit for each completed phase, but when a required Boss answer prevents completion of the current phase or IR task they shall require asking and returning without committing, preserving permitted uncommitted work for the continuation [[playbook-12](#playbook-12)] rather than creating a partial or blocker-only commit, and making the completed phase's one commit after the answer permits completion.
They shall prescribe no `Commit:` marker or other response formatting, while the reconciler shall treat `coderOutput` as opaque presentation, take the commit only from the passed check, and retain `irNumber`, `irTask` naming the exact implemented task, and the `moreTasks` versus `finalTask` choice as exact semantic evidence under [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
Where the outcome declares `irNumber` or `irTask`, CODE's Source, GEARS and FSM shall agree on the following representations [[playbook-1](#playbook-1)]:

| Field | Accepted judge value | String retained by the accepting arm |
| --- | --- | --- |
| `irNumber` | Nonblank string, or a nonnegative JSON safe integer | The supplied string verbatim, or the integer in decimal padded on the left to at least three digits (`0` gives `"000"`, `48` gives `"048"`). |
| `irTask` | Nonblank string naming the task, or a positive JSON safe integer identifying the task by ordinal | The supplied string verbatim, or the ordinal in unpadded decimal (`2` gives `"2"`). |

Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].

#### playbook-34

Where REVIEW runs, each delegated outcome shall declare and reconcile the exact payload authority and accepted transition in this matrix [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)].
The Reviewer rows apply to each of `firstReview`, `fixReview`, and `rebuttalReview`:

| Source state | Accepted outcome | Payload authority | Target state |
| --- | --- | --- | --- |
| Reviewer state | `noFindings` | presentation `reviewerOutput` | `done` |
| Reviewer state | `hasFindings` | presentation `reviewerOutput` | `observeFolder` before the third round, `unsettled` at it [[playbook-62](#playbook-62)] |
| Reviewer state | `readyWithFindings` | presentation `reviewerOutput` | `observeFolder` before the third round, `passedWithFindings` at it [[playbook-62](#playbook-62)] |
| Reviewer state | `needsBossReply` | presentation `question` | `awaitBossReply` |
| `disposition` | `committed` | presentation `coderOutput` | `checkFix` |
| `disposition` | `rejectedAll` | presentation `coderOutput` | `checkRebuttal` |
| `disposition` | `needsBossReply` | presentation `question` | `awaitBossReply` |
| `correction` | `replied` | none | `checkFix` |
| `correction` | `needsBossReply` | presentation `question` | `awaitBossReply` |

The script steps shall route on their exit status alone [[playbook-21](#playbook-21)] [[playbook-74](#playbook-74)]:

| Script state | Zero exit | Nonzero exit |
| --- | --- | --- |
| `readHead`, entered only when a review starts | `firstReview` | `failed` |
| `observeFolder`, entered only where no observation is kept | `disposition` | `failed` |
| `checkFix` | `fixReview` | `correction` at the first refusal after the disposition, `failed` at every later one |
| `checkRebuttal` | `rebuttalReview` | `failed` |

The readiness guard applies only on affirmative evidence that the caller's stated use and criteria permit all remaining findings to be deferred [[playbook-21](#playbook-21)] [[playbook-62](#playbook-62)].
The judge shall apply the finding rule for required checks [[playbook-64](#playbook-64)] in every round.
It shall choose `hasFindings` when any finding lacks that readiness evidence, including when the caller has stated no use, and `noFindings` only when the requested assessment is complete and every finding is settled [[playbook-26](#playbook-26)].
For a completed Reviewer assessment the judge shall select a declared guard alone, based on the report's meaning and the caller's criteria [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)] [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
The reconciler shall supply the complete nonblank canonical Reviewer text as `reviewerOutput` and treat it, `coderOutput`, and `question` as opaque presentation [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].

#### playbook-36

Where DECIDE runs, each delegated outcome shall declare and reconcile the exact payload authority and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Source state | Accepted outcome | Payload authority | Target state |
| --- | --- | --- | --- |
| `coderProposal` | `proposed` | presentation `coderProposal` | `coderProposalDone` when Coder finishes first; `synthesis` when Coder completes the pair |
| `coderProposal` | `needsBossReply` | presentation `question` | `coderProposalWait` |
| `reviewerProposal` | `proposed` | presentation `reviewerProposal` | `reviewerProposalDone` when Reviewer finishes first; `synthesis` when Reviewer completes the pair |
| `reviewerProposal` | `needsBossReply` | presentation `question` | `reviewerProposalWait` |
| `synthesis` | `synthesized` | presentation `coderOutput` | `checking` |
| `synthesis` | `needsBossReply` | presentation `question` | `awaitBossReply` |
| `correcting` | `replied` | none | `checking` |
| `correcting` | `needsBossReply` | presentation `question` | `awaitBossReply` |

The script steps shall route on their exit status alone [[playbook-73](#playbook-73)] [[playbook-74](#playbook-74)]:

| Script state | Zero exit | Nonzero exit |
| --- | --- | --- |
| `setup`, entered by a topic given while no question waits | `observing` | `failed` |
| `observing` | both proposals at once | `failed` |
| `checking` | `reviewing` | `correcting` at the first refusal after the completed synthesis, `failed` at every later one |

The two proposal calls shall run at the same time through the parallel profile of [[playbook-runtime-87](playbook-runtime.md#playbook-runtime-87)], and `synthesis` shall begin only after both proposals are complete.
A proposal question shall suspend its own region alone, and its answer shall resume that proposal [[playbook-12](#playbook-12)].
The commit prompt shall continue to require one commit but shall prescribe no `Commit:` marker or other response formatting, while the reconciler shall treat `coderOutput` as opaque presentation and take the commit only from the passed check.
No outcome short of a complete proposal shall reveal the other or start the synthesis, and none short of a passed check shall start REVIEW.
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].
The shared factory's hidden adjudicator shall render each arm's judge-facing reply contract from this matrix through the shared renderer of [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)] under [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)], so every arm asks the judge for `guard` alone and names its presentation fields as runtime-supplied.
The DECIDE linked runtime shall be a thin module over the shared factory's parallel profile [[playbook-runtime-87](playbook-runtime.md#playbook-runtime-87)] per [DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md).

#### playbook-39

Where DEV runs, each delegated Analyst outcome shall declare and reconcile the exact payload authority and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Source state | Accepted outcome | Payload authority | Target state |
| --- | --- | --- | --- |
| `planning` | `code` | presentation `planningResult` | `codeCall` |
| `planning` | `decideThenCode` | presentation `planningResult` | `decideCall` |
| `planning` | `codeViaPullRequest` | presentation `planningResult` | `branchCall`, then `codeCall` |
| `planning` | `decideThenCodeViaPullRequest` | presentation `planningResult` | `branchCall`, then `decideCall` |
| `planning` | `discussionComplete` | none | `discussionComplete` |
| `planning` | `needsBossReply` | presentation `question` | `awaitBossReply` |

The reconciler shall treat `planningResult` and `question` as opaque presentation.
That planning changes nothing shall stay an instruction to the Analyst, which no step checks ([DR-044](../decisions/044-dev-planning-workflow.md)).
The nested `branch`, `code`, `decide`, and `pr` calls shall take their outcomes from their children's terminals without declaring arms of their own.
The `codeCall` and `decideCall` states shall compose identical prompts and child inputs for equivalent relay values whether entered from `planning` or from `branchCall`, and the CODE call after DECIDE shall do the same on both routes.
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].
The DEV source, GEARS, FSM, linked runtime, declarations, and registry shall agree on one artifact schema that the shared engine supports [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] while preserving their agreement under [[playbook-1](#playbook-1)].

#### playbook-49

Where BRANCH or PR runs, each delegated Coder outcome shall declare and reconcile the exact payload authority and accepted transition in this matrix under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]:

| Workflow | Source state | Accepted outcome | Payload authority | Target state |
| --- | --- | --- | --- | --- |
| BRANCH | `nameBranch` | `newBranch` | semantic `branch`, `issueNumber`, `issueSummary`, `deliveryRemote`, `deliveryRepository`, `deliveryBase` | `checkNewBranch` |
| BRANCH | `nameBranch` | `continueBranch` | semantic `branch`, `issueSummary`, `deliveryRemote`, `deliveryRepository`, `deliveryBase` | `verifyContinuation` |
| BRANCH | `nameBranch` | `refused` | presentation `coderOutput` | `refusedByCoder` |
| BRANCH | `nameBranch` | `needsBossReply` | presentation `question` | `awaitBossReply` |
| PR | `opening` | `opened` | semantic `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `mergePolicy`; presentation `coderOutput` | `checkWait` |
| PR | `opening` | `reportedMerged` | semantic `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`; presentation `coderOutput` | `confirmMerge` for confirmation alone [[playbook-47](#playbook-47)] |
| PR | `opening` | `notPublished` | presentation `coderOutput` | `notPublished` |
| PR | `opening` | `needsBossReply` | presentation `question` | `awaitBossReply` |
| PR | `diagnosis` | `reportedMerged` | presentation `coderOutput` | `confirmMerge` for confirmation alone [[playbook-47](#playbook-47)] |
| PR | `diagnosis` | `actionable` | presentation `coderOutput` | `repair` |
| PR | `diagnosis` | `waitAgain` | presentation `coderOutput` | `checkWait` once per published OID, `confirmMerge` with `checksFailed` retained thereafter [[playbook-46](#playbook-46)] |
| PR | `diagnosis` | `blocked` | presentation `coderOutput` | `confirmMerge` with `checksFailed` retained [[playbook-46](#playbook-46)] |
| PR | `diagnosis` | `needsBossReply` | presentation `question` | `awaitBossReply` |

PR's script steps shall route on their exit status alone [[playbook-76](#playbook-76)] [[playbook-45](#playbook-45)]:

| Script state | Zero exit | Nonzero exit |
| --- | --- | --- |
| `readHead` | `opening` | `failed` |
| `checkWait` | `confirmMerge` | `diagnosis` |
| `publishFix` | `checkWait` | `confirmMerge` with `fixNotPublished` retained [[playbook-46](#playbook-46)] |
| `confirmMerge` | `localUpdate` | the retained failure's terminal, otherwise `mergeUnconfirmed` |
| `localUpdate` | `mergedLocalUpdated` | `mergedLocalNotUpdated` |

The reconciler shall keep presentation fields opaque and take semantic fields only from the accepted exact candidate [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
PR's published head shall be no payload field [[playbook-76](#playbook-76)].
BRANCH's `baseRevision` shall be no payload field: both successes return the commit read at HEAD before the naming decision [[playbook-43](#playbook-43)] [[playbook-48](#playbook-48)], also after a Boss reply.
BRANCH shall retain the literal branch name, concise summary, remote name, `HOST/OWNER/REPO` and requested base [[playbook-43](#playbook-43)] as nonempty strings, with `:default` denoting an omitted base constraint.
BRANCH's `newBranch` arm shall accept `issueNumber` as a nonnegative JSON safe integer or a nonempty string of ASCII decimal digits, with zero denoting no issue.
It shall retain the unpadded decimal string for both creation scripts [[playbook-72](#playbook-72)].
The runtime shall check each live marked candidate against the machine before delivery using the shared correction allowance [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
PR's Source and GEARS shall describe, and the compiled `opened` and opening `reportedMerged` arms shall accept, a `pullRequest` value that is either a JSON integer from 1 through 2,147,483,647 or a string of ASCII decimal digits representing an integer in that range [[playbook-1](#playbook-1)].
The accepting arm shall store its unpadded decimal string as the pull request number for subsequent steps and for each terminal that returns it [[playbook-48](#playbook-48)].
The other semantic fields shall remain nonempty strings, with the confirmed URL in `pullRequestUrl`, the GitHub host and repository in `pullRequestRepository`, the exact base and attached head branch names in `pullRequestBase` and `deliveryBranch`, and, on `opened` alone, `mergePolicy` one of `repository`, `merge`, `squash`, or `rebase` [[playbook-44](#playbook-44)].
PR's nested `code` call shall take its outcome from the child's terminal without declaring an arm here.
Each accepted matrix arm shall execute one stable `playbook.acceptedOutcome` marker carrying its exact source, target, and accepted outcome under [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)].

### Boss-reply suspension

#### playbook-12

Where a delegated-role state can return `needsBossReply`, the FSM shall declare the result guard, record that local role in the pending question's discriminated asker, and declare a matching `BOSS_REPLY` resume arm that reenters that same state with the answer in context.

#### playbook-13

Where execution leaves a delegated-role state without suspending for its Boss question, or abandons a Boss-reply wait through another transition, the FSM shall clear the pending reply context.

#### playbook-55

Where a maintained workflow runs, its compiled runtime shall decide the failure cause of [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)] where each failure is decided and publish it from the failed state's status data, telemetry, run result, control view, and exported snapshot alike, whether the shared factory interprets a flat machine or DECIDE's machine through its parallel profile of [[playbook-runtime-87](playbook-runtime.md#playbook-runtime-87)].
A cancellation the runtime itself issues — a parallel proposal cancelled because its sibling failed — decides no cause of its own, and the group's failure carries the cause of the member that failed first.

#### playbook-58

When INSPECT receives an inspection request, it shall delegate to its sole Inspector role with the exact request, the discussion context where its configured option supplies one, selected engagement attachments supplied by the host [[playbook-captain-78](playbook-captain.md#playbook-captain-78)], and only configured tools.
It shall suspend for a complete Boss question, continue the same Inspector conversation after the answer with a fresh-conversation fallback carrying the prior question, complete successfully with `{status:'complete',report}` only on an affirmative inspected explanation, or end in an authored failure with `{status:'unavailable',report}` for unavailable required evidence or tools.
The workflow shall have no script step, need no repository and state nothing about changed files ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).
The report shall preserve the complete Inspector explanation, and the authored prompts shall prohibit repository changes, invented observation, and invented file or asset identities.

## Verification

#### playbook-59

When integration tests run compiled INSPECT through its real registry and shared host, they shall verify successful completion in a worktree and in a plain folder that is left without a repository, Boss clarification and fresh continuation, unavailable-evidence failure, and authentic media presentation without a fabricated capture claim [[playbook-58](#playbook-58)].
When they run it on scripted ports, they shall verify the exact relayed request and the discussion context's line with and without one, a question answered in the same and in a fresh conversation after a restart, a failed or interrupted call that reports no inspection and its retry, one corrected judgment and a new assessment of the saved reply, and no command run [[playbook-58](#playbook-58)].


### Source and artifact coverage

#### playbook-7

When the conformance suite loads the shipped PR and DEV artifacts, it shall compare their delivery declarations, relay sites, selectors and exit guards with those of the sources and GEARS and with the maintained artifact contract and fail on a missing, moved or altered proof point [[playbook-1](#playbook-1)].
The suite shall also exercise PR's opening and confirmation declarations through the shared runtime [[playbook-1](#playbook-1)].

When the workflow conformance suites run, they shall fail unless source and GEARS carry the same exact `Roles:` declaration with no Boss, Captain, alias, exact duplicate, or canonical-lowercase collision; the registry manifest declares exactly their canonical local ids; the FSM export and manifest agree on the ordered concurrent role sets derived from every GEARS parallel group; every protected source instruction and acting-result contract appears in at least one corresponding GEARS action item of the required ordered set and every workflow outcome in at least one GEARS requirement item; every FSM state that invokes an actor cites an existing GEARS action item through `sourceItem`, matched without regard to ASCII letter case; no compiled item lacks source authority; and every GEARS-preserved workflow outcome is pinned at the compiled FSM and runtime boundary (verifying [[playbook-1](#playbook-1)]).
The suite shall also fail if any maintained artifact, registry, or authored or generated runtime sibling declares an artifact schema that the shared engine does not support, if a registry and runtime compatibility schema disagree, or if a state, outcome, payload-field, or authority declaration drifts from its FSM contract (verifying [[playbook-1](#playbook-1)]).

#### playbook-8

When the workflow conformance suites run, they shall fail if a delegated-role state's prompt body differs from the GEARS action item it cites, including any fenced instruction, quote marker, relayed blockquote, or placeholder (verifying [[playbook-2](#playbook-2)]).

#### playbook-9

When the workflow conformance suites run, they shall fail if any delegated-role state's `input.role` or `meta.playbook.role` differs from its GEARS role or if its compiled metadata declares a host-binding or player-id field (verifying [[playbook-3](#playbook-3)]).

#### playbook-10

When the workflow conformance suites run, they shall fail if an ordered FSM transition lacks an exercising fixture or a declared fixture is unused (verifying [[playbook-4](#playbook-4)]).

#### playbook-67

When the conformance suite compares the SDLC Sources, rendered maintained prompts and registry intents, it shall verify that each workflow identifies other playbooks only in its own outgoing calls and describes its work without assuming who requested it or what follows [[playbook-1](#playbook-1)] [[playbook-66](#playbook-66)].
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

#### playbook-78

With delivery requested in the original input where relayed and again in a Boss reply, the suite shall verify that each Coder prompt that permits a commit states the stopping point, prohibited actions and pending delivery report [[playbook-77](#playbook-77)] both on entry and on resumption.

#### playbook-53

When the DEV conformance suite composes each Analyst prompt, it shall verify that a reply selecting work must give the chosen path and a note of at most ten lines with the decisions and spec items that settle the work or the open point a decision must settle, the request's scope, the intended delivery destination or reason for local work, and needed facts from a named issue, while excluding design, proposals, implementation instructions and file-level findings [[playbook-52](#playbook-52)].
The suite shall verify that each prompt bounds inspection to the routing choice, allows one short question only when the answer determines the workflow path, delivery destination, authorized scope of commits for delivery, or whether work is wanted, requires it to name the alternatives and any obstacle, and makes choosing a path and asking a question mutually exclusive [[playbook-52](#playbook-52)].

### Workflow coverage

#### playbook-23

When the CODE and DECIDE integration suites drive their nested REVIEW calls, they shall verify these outcomes:

- CODE reaches REVIEW once, after the direct phase or the final IR task. Its scope names the commit kept at setup and the checked commit, which an intent of several phases proves to hold every phase commit between them, and it relays the IR number when present [[playbook-20](#playbook-20)].
- DECIDE preserves blind parallel proposals until both are complete, then reviews the exact synthesis scope [[playbook-22](#playbook-22)].
- Each parent routes valid clean and ready-with-findings assessments by verdict alone, even when quoted text contains a different verdict. Assert each exact success output and distinct terminal, including the complete report on ready-with-findings [[playbook-24](#playbook-24)] [[playbook-25](#playbook-25)] [[playbook-26](#playbook-26)] [[playbook-27](#playbook-27)].
- An authored child abort or failure reaches the parent's review-failure terminal through `onError`. A valid blocked REVIEW assessment reaches `reviewBlocked` through `onDone`, preserving the exact assessment and the parent's owned commit in its `review-blocked` output. A missing or unknown verdict, missing, abbreviated, uppercase or non-hex revision, blank or missing report, or extra field reaches `review-failed` with error evidence and no assessment. Each parent parks on a nested REVIEW control-plane failure without publishing a terminal result [[playbook-24](#playbook-24)] [[playbook-25](#playbook-25)] [[playbook-27](#playbook-27)] [[playbook-41](#playbook-41)].
- Each terminal result carries the exact description of the final state reached [[playbook-27](#playbook-27)].

When a direct CODE run in a real worktree needs Boss to resolve the scope of a pre-existing edit, the suite shall verify that one question names the path and alternatives before the edit is touched, then resume on the answer and verify that unrelated staged and untracked entries survive [[playbook-65](#playbook-65)].

#### playbook-33

When the CODE conformance suites drive its real runtime, they shall fail unless the source, GEARS, and compiled prompts contain no `Commit:` response-format instruction; no presentation parser influences a transition; missing, glued, fenced, quoted, duplicated, or misleading `Commit:` prose leaves the accepted arm unchanged under equal semantic evidence; `lastCodeCommit` is the commit the passed check printed, even when the Coder's text names another; `irNumber`, `irTask`, and `moreTasks` versus `finalTask` come only from exact semantic candidates; a judge-authored commit is rejected; both phase states ask through `needsBossReply` and resume the same phase with the answer; every accepted arm publishes its exact confirmed marker and status while an unaccepted fallback publishes neither; every script state takes its row's target for either exit; and the source, GEARS, FSM, linked runtime, declarations, and registry agree on the matrix of [[playbook-32](#playbook-32)] (verifying [[playbook-1](#playbook-1)], [[playbook-12](#playbook-12)], [[playbook-20](#playbook-20)], and [[playbook-24](#playbook-24)]):

- Caller-requested status update to an IR whose tasks are already complete: `directImplementation`, the check passed on its real commit, the one nested REVIEW whose scope ends at that exact commit, and completion only after the canonical clean REVIEW, with no invented or started IR task (verifying [[playbook-20](#playbook-20)] and [[playbook-32](#playbook-32)]).
- With otherwise valid IR outcomes in the first and later Coder states, numeric IR references `0` and `48`, the padded string `"048"`, numeric task ordinal `2` and a full task name each advance on the first judge reply. The saved result keeps the value as supplied, the task context holds the exact name or `"2"`, and subsequent Coder and REVIEW inputs carry the retained IR string `"000"` or `"048"` [[playbook-32](#playbook-32)] [[playbook-20](#playbook-20)]. A negative or unsafe numeric IR reference and a zero or fractional numeric task ordinal cannot advance the outcome [[playbook-32](#playbook-32)].

The suites shall further fail unless the real CODE runtime preserves full worker text and forwards the existing current-call guidance and the standard framework-owned question description in adjudication, the first existing-IR and later IR-task calls receive the ordinary-prose task-finality instruction, explicit semantic task-finality candidates alone select more versus final tasks, a completed-phase candidate advances — to the check after the direct phase or the final task, to the next IR-task phase otherwise — despite resolved interim questions or later-stage prerequisites, a genuine unanswered current-phase question enters the authored wait whatever its call has committed or edited, and a completion reported as blocked delivers no outcome and reaches no later phase or REVIEW (verifying [[playbook-32](#playbook-32)]).
The suites shall further fail unless both phase states' real invocation prompts require returning uncommitted when a mandatory Boss answer blocks current-phase completion, their waits leave uncommitted changes in place without a partial commit or a premature later phase or REVIEW, and a required current-task question asked after a partial commit waits and reaches no later phase or REVIEW until the answer's continuation finishes the phase (verifying [[playbook-32](#playbook-32)]).
The suites shall further fail unless a multi-task intent through the real CODE and REVIEW factories with actual Git commits reaches one REVIEW after its final task, with a scope that holds every phase commit and the IR number, while a later IR-task prompt carries no prior-phase review and tells Coder that the earlier phases await that one REVIEW, and unless the frozen-record relay of the now-retired `playbook-60` appears in no prompt (verifying [[playbook-20](#playbook-20)]).
When the suites run one-task changes, they shall fail unless a new change whose request requires an IR creates an IR then completes its task, a continued IR starts with its next unfinished task, and the same new change without that requirement can finish in one direct phase [[playbook-20](#playbook-20)].
When the suites run final CODE phases with actual Git commits and runnable fixture checks, they shall fail unless a new IR names runnable checks, the final task executes each required check including a runnable match for an existing prose check, a direct change runs its applicable checks, and a CI repair runs the inherited checks while retaining the original IR reference without reopening it or creating a new IR for a direct repair [[playbook-63](#playbook-63)].
The suites shall further fail unless the final IR-task commit identifies its IR at that revision, the phase commit and REVIEW input record the actual runs and results, and an omitted required check, an unresolved failure, or a pass dependent on uncommitted content blocks the final phase from completing despite its commit [[playbook-63](#playbook-63)].

When the suites drive real CODE and REVIEW with a four-task IR and actual Git commits, they shall verify these cases:

- Start separate runs for task 1 alone and for tasks 1 and 2 together. In each run the prompts and outcome descriptions apply the request's limit, with one Coder call and commit per requested task, `moreTasks` only between them and `finalTask` on the last [[playbook-32](#playbook-32)]. The committed work passes one check [[playbook-74](#playbook-74)] and receives one REVIEW with the IR and remaining tasks still open [[playbook-20](#playbook-20)]. Coder names those tasks separately [[playbook-32](#playbook-32)].
- In those runs, the final commit and REVIEW input identify a pending test and criterion that depend on task 4 and give passing evidence for all required checks [[playbook-63](#playbook-63)]. A clean REVIEW yields `complete` for the request [[playbook-24](#playbook-24)].
- Without a task limit, CODE runs every remaining task before its single REVIEW [[playbook-20](#playbook-20)] and checks every criterion and test, including those that depend on task 4 [[playbook-63](#playbook-63)].

When a composed CODE run receives the DEV instruction in its ordinary request to settle the quoted findings and check the first task and final revision, the suite shall verify, for a direct change and under an IR, that its first implementation task accounts for each finding and its single final REVIEW checks the settlement at that task's commit and at the final evaluated revision. Exercise an omitted finding and a settlement undone by a later commit. Each stops final approval even when the other findings and required checks are settled [[playbook-20](#playbook-20)] [[playbook-38](#playbook-38)] [[playbook-64](#playbook-64)].
When CODE receives a valid `ready-with-findings` assessment, the suite shall verify the ready-with-findings terminal returns exactly `{ status: 'ready-with-findings', lastCodeCommit, finalEvaluatedRevision, reviewerOutput }`, with the commit CODE's check passed, the potentially newer revision REVIEW evaluated, and the complete Reviewer text [[playbook-24](#playbook-24)] [[playbook-26](#playbook-26)] [[playbook-27](#playbook-27)].

#### playbook-35

When the REVIEW integration suites drive its real runtime with real Git histories, they shall verify these cases:

- A question of either role suspends and its answer reenters the same state [[playbook-12](#playbook-12)] [[playbook-34](#playbook-34)]. Every round receives the commit under review and the complete caller request. After a passed check that commit is the one the check gave, and after a rebuttal the same as before, though HEAD moves during a round that ends the review [[playbook-21](#playbook-21)] [[playbook-62](#playbook-62)]. Where a round ends with findings and HEAD is another commit than the one under review, the observation refuses before it reads a file and REVIEW parks before Coder is called, with a failure that names both commits; its retry observes again, refuses while HEAD is elsewhere and goes on once HEAD is back [[playbook-62](#playbook-62)]. After a rebuttal that changed a file from before the work, left a new file, or moved HEAD, also by an empty commit, REVIEW parks with the reason the check printed, starts no round and no correction, and its retry passes with no player call once the folder is put back [[playbook-62](#playbook-62)]. Where the environment names another repository, the first round still receives the commit of the folder's own [[playbook-21](#playbook-21)]. A review without a commit parks before any player works [[playbook-21](#playbook-21)].
- Each completed Reviewer guard accepts a guard-only judge reply and supplies the complete nonblank canonical Reviewer text and the full OID of the commit under review. The report preserves multiline Unicode and Markdown, including misleading identity or revision text. Judge-supplied report or revision fields are structural errors. A blank report cannot advance the review [[playbook-26](#playbook-26)] [[playbook-34](#playbook-34)].
- An identifiable commit set or description proceeds to the requested assessment. An unresolved scope asks one question before findings, completion or a Coder call. A matching Boss answer resumes the same round. Restore a compatible saved later-round wait and confirm that the matching answer still resumes that round with the same stated use and criteria, and that final delivery uses the commit under review in that round and its report. After interruption, restarting the first round resets the count to one and redoing a later round preserves its count, no jump enters a round while a disposition or its check is open or a disposition whose findings Coder has already answered, and a correction leaves the count as it was [[playbook-12](#playbook-12)] [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)].
- Clean initial review, review after fixes, and review after an evidence-backed rebuttal each reach `done` with the exact `clean` record. Every findings report in either earlier round reaches Coder, including a report affirming readiness. Exercise the bound after two fixes, two rebuttals, and one of each. At the bound, a complete report affirming that the stated use permits deferring every remaining finding reaches `passedWithFindings` with `ready-with-findings`. A materially equivalent report with different wording selects the same guard [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)] [[playbook-34](#playbook-34)].
- At the bound, a blocker disputed twice without resolving evidence, an unaccounted-for finding, a report mixing blocking and deferrable findings, or a self-contained correction for which the request gives no use or forbids deferral produces `unsettled` with the exact `blocked` record. Neither findings terminal starts a further Coder disposition, Reviewer round, or Boss approval wait [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)] [[playbook-62](#playbook-62)].
- In CODE's REVIEW, a real fix commit changes one check's inputs and leaves another's unchanged. Coder reruns the affected check against the fix commit's inputs and records the execution and result in the commit and disposition. REVIEW carries forward the unchanged check's pass and the IR association. For missing, failed, stale and uncommitted-input check evidence in separate cases with no other issue, the absent passing evidence is the finding, ending at `blocked` if it persists to the bound [[playbook-64](#playbook-64)] [[playbook-26](#playbook-26)]. On successful re-review, CODE reports the fix revision as `finalEvaluatedRevision` and its own final phase commit as `lastCodeCommit` [[playbook-24](#playbook-24)] [[playbook-26](#playbook-26)] [[playbook-64](#playbook-64)].
- Each accepted row publishes its exact confirmed marker and status. An unaccepted fallback publishes neither. Every script state takes its row's target for either exit. Source, GEARS, FSM, linked runtime, declarations, and registry agree on the matrix [[playbook-1](#playbook-1)] [[playbook-34](#playbook-34)].

When live acceptance runs the maintained Reviewer and adjudicator on the two committed design corrections and a decision still missing, it shall verify the verdict and review history:

- The real prompts and guards admit the two corrections only where the request permits deferral and report the missing decision as blocking [[playbook-21](#playbook-21)] [[playbook-26](#playbook-26)].
- Each history completes on the third Reviewer round after two committed fixes [[playbook-62](#playbook-62)]. The case counts each follow-up within its call, and each fix is a commit its check passed [[playbook-34](#playbook-34)].

#### playbook-37

When the DECIDE conformance suites drive its real runtime, they shall fail unless the source, GEARS, and compiled prompts contain no `Commit:` response-format instruction; no presentation parser influences a transition; missing, glued, fenced, quoted, duplicated, or misleading `Commit:` prose leaves the accepted arm unchanged under equal semantic evidence; both proposal calls overlap without revealing either proposal early; a question of one proposal waits while the other finishes and its answer resumes that proposal alone; the synthesis starts only after both proposals are complete and resumes after its own question; a proposal's stray file stops no proposal and is refused by the check after the synthesis unless Coder has settled it; and REVIEW starts only on the passed check, whose commit is DECIDE's even when Coder's text names another (verifying [[playbook-12](#playbook-12)], [[playbook-22](#playbook-22)], [[playbook-25](#playbook-25)], [[playbook-36](#playbook-36)], and [[playbook-74](#playbook-74)]).
The suites shall further fail unless each accepted matrix row publishes its exact confirmed marker and status, including the completion-order-specific proposal target, while an unaccepted fallback publishes neither, every script state takes its row's target for either exit, and the source, GEARS, FSM, linked runtime, declarations, and registry agree on the matrix of [[playbook-36](#playbook-36)] (verifying [[playbook-1](#playbook-1)]).
The suites shall further fail unless the proposal and synthesis adjudicator prompts carry no `Output shall include` clause, state each arm's exact reply JSON of `guard` alone, name `coderProposal`, `reviewerProposal`, `coderOutput`, and `question` as presentation-owned, runtime-supplied fields to omit, and a guard-only reply resolves each arm with its correction budget unspent while the runtime supplies the omitted fields (verifying [[playbook-36](#playbook-36)]).
The suites shall further fail unless the REVIEW call's input carries Coder's independent proposal and never Reviewer's (verifying [[playbook-22](#playbook-22)]).
When design REVIEW returns `ready-with-findings`, the suite shall verify DECIDE's exact `{ status: 'ready-with-findings', decideCommit, evaluatedRevision, reviewerOutput }` output, with the commit DECIDE's check passed, the potentially newer revision REVIEW evaluated, and the complete Reviewer text [[playbook-25](#playbook-25)] [[playbook-26](#playbook-26)].
When a suspended REVIEW receives a result for a different child session, the suite shall verify that the bridge rejects the result and keeps the pending call for the matching child [[playbook-25](#playbook-25)] [[playbook-41](#playbook-41)].

#### playbook-75

When the CODE, DECIDE and REVIEW suites run their real runtimes and Git commands on scratch repositories with scripted players, they shall fail unless each case that applies to the workflow settles as follows:

| Case | Required outcome |
| --- | --- |
| An empty folder, an unborn repository with staged content, a folder that is in no repository and holds a file, also one whose name is a line break, or cannot be listed, and a repository Git cannot use | The first two get an empty first commit, with the staged content kept. The last two park before any player with the setup's failure and the reason it printed, the third with no repository made and going on by a retry after `git init` [[playbook-73](#playbook-73)] |
| One or several new commits, beside unrelated staged, unstaged and untracked changes from before the work | The check passes on the last commit and those changes are as they were [[playbook-74](#playbook-74)] [[playbook-65](#playbook-65)] |
| A commit beside which a change from before the work is gone, from a file that HEAD holds as the observed commit did, also after commits that changed it and changed it back | The check refuses the file as lost, the correction carries the printed command, and the folder passes once that command has brought the change back [[playbook-74](#playbook-74)] |
| Commits after which HEAD holds otherwise a file that had a change from before the work | The check passes [[playbook-74](#playbook-74)] |
| An untracked file from before the work overwritten or built again, and hidden by a new ignore rule that the work commits | The check refuses the file as lost, and passes once the printed command has brought it back [[playbook-74](#playbook-74)] |
| No new commit, work left uncommitted, or a commit on no descendant of the observed one | The first refusal reaches one correction that carries the exact printed reason, with a name such as `文档.md` as it is written, and a folder put right passes and goes on with the Coder output of the work [[playbook-74](#playbook-74)] |
| The folder is still not right after the correction | The workflow parks with the check's failure and the reason that refusal printed, unchanged by a restart, and starts no review or round. A retry on a folder wrong in another way parks with the new reason alone, and one on the folder put right passes with no player call [[playbook-74](#playbook-74)] |
| A folder that Git cannot stage whole when it is observed, such as one with an unreadable file | The workflow parks with the observation's failure and the reason it printed before the Coder works on it, and offers no jump to a step that needs the observation [[playbook-74](#playbook-74)] |
| A Boss question, a correction and an offered jump between the observation and the check | Each keeps the observation, a commit made before the question counts, no jump enters a script step or the correction, CODE offers its later IR-task phase only with an IR, and a new request observes anew, except that a new topic while DECIDE waits for an answer goes to the proposals with the observation and the setup commit kept [[playbook-74](#playbook-74)] |
| REVIEW installed as a package outside this checkout, whose process ends while the Coder works | A new process takes the saved observation up without observing anew, and the check judges the whole fix by it [[playbook-74](#playbook-74)] |
| The three Sources and the canonical command texts | Every copy equals its text, and the prompts of [[playbook-65](#playbook-65)] carry the same sentences [[playbook-74](#playbook-74)] |

#### playbook-40

When the DEV integration suites drive the maintained workflows through the registered command, they shall verify the following routes and boundaries:

- An issue-less change on a repository with a GitHub remote takes the PR path by default. Start with unrelated untracked IDE files, create the branch at the initial HEAD, implement and verify the change directly in one commit without an IR, review it once and publish that exact revision. Drive a failed check through CODE repair with the original verification, then confirm GitHub merged the passing, reviewed repair head with the IDE files preserved [[playbook-65](#playbook-65)] [[playbook-38](#playbook-38)] [[playbook-20](#playbook-20)] [[playbook-43](#playbook-43)] [[playbook-44](#playbook-44)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)].
- Exercise both decision routes with and without publication. Each PR route begins with BRANCH and waits for canonical BRANCH success. An explicit local request with a remote and a request in a repository without a remote each finish at verified CODE success without BRANCH or PR. A named issue contributes needed facts from its comments to the relayed planning note [[playbook-38](#playbook-38)] [[playbook-52](#playbook-52)].
- On both PR routes, ask to finish delivery on a named, checked-out branch with earlier work in scope. Verify BRANCH returns `continued` without switching or creating a branch [[playbook-72](#playbook-72)] [[playbook-48](#playbook-48)]. Require no extra authorization, one clean CODE review from the target merge base including the earlier commits, and PR handoff of the same scope, branch, entry revision, summary and verified candidate [[playbook-38](#playbook-38)]. With an unrelated outgoing commit require a scope question before branch entry [[playbook-38](#playbook-38)].
- An unresolved destination and an unresolved scope of commits each produce one question even when the playbook path is settled, and a reply resolving the choice resumes the same Analyst conversation. Settled routing proceeds without a Boss question for an open design point that belongs in DECIDE or an implementation choice that belongs in CODE [[playbook-38](#playbook-38)] [[playbook-52](#playbook-52)] [[playbook-12](#playbook-12)].
- Discussion completes only after a Boss reply [[playbook-38](#playbook-38)]. Every accepted arm publishes its exact marker and status, an unaccepted fallback publishes neither, and source, GEARS, FSM, runtime, declarations and registry agree on one artifact schema that the shared engine supports and on the matrix [[playbook-39](#playbook-39)] [[playbook-1](#playbook-1)].
- Across these routes DEV, DECIDE, CODE and PR run with the real workflows they call, so that a name on which a caller and its child disagree fails the route [[playbook-66](#playbook-66)].
- With equivalent request, delivery scope, discussion, planning result, and DECIDE result where applicable, the local and PR routes compose identical prompts and child inputs for the corresponding CODE and DECIDE calls [[playbook-39](#playbook-39)].
- CODE starts after canonical DECIDE success where selected, receiving its commit and evaluated revision solely from DECIDE's structured result. On ready-with-findings DECIDE success, the ordinary request to CODE also carries the complete report for the first implementation task. PR starts only after clean, verified CODE success and receives the relevant discussion and verbatim planning result carrying the intended destination, the branch, base revision and summary solely from BRANCH's canonical structured result, and one clean whole-scope review result with the last implementation commit and final revision solely from CODE. The DECIDE assessment is consumed by the coding request and is absent from the PR review evidence. Conflicting values in player prose have no effect on these child-result handoffs. DEV completes publication with PR's canonical success result [[playbook-38](#playbook-38)].
- On both PR routes, move HEAD after a clean CODE to a later commit, to an earlier one and to a branch without a commit. DEV parks before PR with a failure that says so and with nothing published, and a retry refuses again until the branch is back at the reviewed commit, when it calls PR with the same handoff and no player or earlier step again. With HEAD at the reviewed commit the command runs once before PR, with no player call of its own, and never on a local route [[playbook-38](#playbook-38)].
- Reproduce the citation incident with 12, 3, and 1 findings and the untestable-clause incident with 4, 1, and 1 using real Git commits and scripted exchanges. Run each on the local and PR paths. In each case one DEV invocation reaches DECIDE's ready-with-findings result after three Reviewer rounds and two dispositions, records the remaining obligation in the planning IR, and implements its correction in the first implementation task. Inspect that task's Git commit and the final evaluated revision for the corrected citation or testable clause. Verify that CODE's one final REVIEW covers the complete delivery, including the design and review-fix commits, and checks the corrections at both revisions. DEV delivers locally or PR accepts that clean result alone and publishes the exact verified candidate without another Boss turn [[playbook-20](#playbook-20)] [[playbook-25](#playbook-25)] [[playbook-38](#playbook-38)] [[playbook-62](#playbook-62)] [[playbook-64](#playbook-64)].
- In a blocking control, a material finding left alongside a deferrable finding keeps the design blocked, DECIDE relays the assessment including the complete report, and DEV stops before CODE. Exercise ready-with-findings CODE results for both delivery paths and verify DEV stops and relays the result before local completion or a PR call [[playbook-25](#playbook-25)] [[playbook-38](#playbook-38)] [[playbook-62](#playbook-62)].
- An authored failure or insufficient success from any child starts no later child and relays its canonical result. A control-plane failure parks DEV. Each terminal publishes the meaning reached [[playbook-38](#playbook-38)] [[playbook-27](#playbook-27)].

#### playbook-42

When the maintained conformance suites read each workflow's compiled final states, they shall verify each final has the terminal kind of [[playbook-41](#playbook-41)] and each nonfinal omits a terminal kind.
When those suites instantiate the maintained linked workflows, they shall verify that each runtime exposes its declared `retainedGenerationMetadata.unfinishedFinalStateIds`, including exactly `[]` for REVIEW and `['reviewFailed']` for CODE and for DECIDE [[playbook-41](#playbook-41)].
When the integration suite drives REVIEW through a separately authored caller using the shared nested bridge, it shall verify that all three assessments reach `onDone` with the exact child result, both on immediate completion and after a saved child wait. With the same blocked assessment, a caller accepting it for diagnosis continues to that step and a caller requiring clean stops, while the terminal record retains the same success kind and description [[playbook-26](#playbook-26)] [[playbook-27](#playbook-27)] [[playbook-41](#playbook-41)].
When the DEV integration suite receives an authored child failure, it shall verify `invoke.onError` reaches DEV's failure-relay terminal with the child's own evidence. A resolved insufficient child result, including malformed DECIDE or CODE results, shall reach that same terminal through `onDone` and start no later child [[playbook-38](#playbook-38)] [[playbook-41](#playbook-41)].

#### playbook-50

When the BRANCH conformance suites drive its real runtime with real Git worktrees, they shall fail unless these cases settle as specified:

- In clean and dirty trees, create both naming forms and continue on an explicitly named attached non-default branch containing a slash. Preserve the commit, index and staged, unstaged and untracked content [[playbook-43](#playbook-43)]. Each success returns only its declared fields, with `baseRevision` as read at HEAD before the naming decision and `branch` and `issueSummary` from the exact accepted candidate [[playbook-48](#playbook-48)] [[playbook-49](#playbook-49)].
- Observe one read-only naming call on settled requests, including a bare issue number, an issue URL and previously read issue and comment facts [[playbook-43](#playbook-43)]. Drive the real scripts with a controlled GitHub destination. Verify the exact command bindings with shell-sensitive names, exit routing without further player or judge calls and exclusion of script output from the result [[playbook-72](#playbook-72)].
- Accept numeric and decimal string issue numbers, including zero and padded strings, on the first judge reply. Verify both scripts receive the unpadded value and invalid issue numbers start no script [[playbook-49](#playbook-49)].
- A folder in which Git can read no commit at HEAD, an unborn branch or a folder that is no repository, fails `readHead` with a failure that says so and parks before a player call or branch creation, leaving the folder as it was. A retry once there is a commit goes on with the same request [[playbook-43](#playbook-43)].
- With the process in another directory, every command runs in the directory the session names. An option naming one is refused, as is a session without one [[playbook-43](#playbook-43)].
- An unreadable issue returns Coder's complete refusal. Ambiguity asks one question before either branch check runs [[playbook-43](#playbook-43)] [[playbook-48](#playbook-48)].
- Exercise failed authentication, repository or base mismatch, HEAD drift, a commit Coder made while naming, invalid names, local and remote collisions, failed remote lookup and continuation on a missing, different, detached or default branch. Each failed check returns its scripted refusal without creation, switching or fallback. Include a collision with the current branch absent explicit continuation [[playbook-43](#playbook-43)] [[playbook-72](#playbook-72)] [[playbook-48](#playbook-48)].
- Fail checkout after successful checks and require `checkoutUnconfirmed`. On recovery consume a saved success without switching again and reject a fresh attempt to claim a same-name branch already attached at the expected commit [[playbook-72](#playbook-72)] [[playbook-48](#playbook-48)].
- A question keeps the entry revision, in the same process and in a new one, also where HEAD moves before the answer, and the checks then refuse. A corrected judgment, a retried naming and Boss's jump to it use the same revision without a second reading, a new request reads HEAD again, and the jump to the naming is the only one offered [[playbook-12](#playbook-12)] [[playbook-43](#playbook-43)] [[playbook-72](#playbook-72)]. A judge-authored `baseRevision` is rejected and every accepted matrix row publishes its confirmed marker and status while a fallback publishes neither [[playbook-49](#playbook-49)].
- Every terminal publishes its truthful description, and the source, GEARS, FSM, linked runtime, declarations, and registry agree on the precise outcome matrix [[playbook-1](#playbook-1)] [[playbook-27](#playbook-27)] [[playbook-49](#playbook-49)].

#### playbook-71

When integration tests drive the shipped PR workflow directly and through a caller with real Git worktrees, scripted players and a scripted Git host, they shall verify each row, those of waits on the first and on a repaired published head, varying the wording for the same facts and varying GitHub state after the same report:

| Observation | Required result |
| --- | --- |
| New publication, recovery after a lost push or creation reply, and reuse with “Everything up-to-date” | Use the exact PR, preserving existing work and performing only missing writes. Accept the identity independently of how much Coder did or how it was phrased [[playbook-44](#playbook-44)] [[playbook-49](#playbook-49)]. |
| Open with checks registering, running, passed or failed before the first wait | Wait, continue waiting, reach merge, or diagnose the failure respectively on the exact head, with no second publication [[playbook-45](#playbook-45)] [[playbook-70](#playbook-70)] [[playbook-46](#playbook-46)]. |
| Already merged on entry or retry, including a deleted remote ref, a Coder who waited and merged, and a merge during a wait or diagnosis | Confirm the exact delivery without submission or repair, then attempt the safe local update [[playbook-44](#playbook-44)] [[playbook-49](#playbook-49)] [[playbook-70](#playbook-70)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)]. |
| Closed unmerged, earlier merge at another OID or ambiguous matches | Ask before any write. Exercise ending without publication and an authorized new PR after rechecking prerequisites. No earlier merge counts [[playbook-44](#playbook-44)]. |
| A merge report contradicted by an open, closed or different PR, or still unverified after six failed reads, including after restoring confirmation | No mutation, update or success, even with a persuasive report [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)]. |
| Initial, reused and repaired open heads, with fixed method, repository choice or required queue | Observe the expected head and permitted method in the enable request before waiting. An outstanding request or queue entry, including after a lost response and restart, is observed without resubmission [[playbook-70](#playbook-70)] [[playbook-47](#playbook-47)]. |
| Disabled or refused auto-merge, incompatible rules, withdrawal, changed head and cancellation | With no acceptance or loss, skip disallowed enablement and follow normal checks. A still incompatible method or queue after passing checks leads to `mergeUnconfirmed`. No bypass, duplicate, withdrawal or credit for another head [[playbook-70](#playbook-70)] [[playbook-47](#playbook-47)]. |
| Draft PR and an otherwise identical ready PR | Skip enablement on the draft, and request it on the eligible ready PR [[playbook-70](#playbook-70)]. |
| Acceptance withdrawn, made incompatible or unreadable for six consecutive observations during a wait | Diagnose the blocker, perform read-only confirmation, then preserve `checksFailed` unless the exact merge intervened. No further submission, extra wait or repair [[playbook-70](#playbook-70)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)]. |
| Failed reads during a wait, including after a lost enable response and during acceptance | Retry every five seconds. Recover after five failures, reset the count after a readable observation and diagnose the sixth consecutive failure without duplicate submission [[playbook-70](#playbook-70)]. |
| Required check registers late with acceptance pending in a wait | Keep waiting through more than six observations of other running checks. Diagnose six idle observations without the named required check [[playbook-70](#playbook-70)]. |
| Standing acceptance with unnamed workflow or code-scanning rules in a wait | Keep waiting through running checks or a pending rollup and require six observations to establish absence. Diagnose a late required failure. Once checks pass or absence is established, continue through `BLOCKED`, `BEHIND` or `UNSTABLE` mergeability without resubmission [[playbook-70](#playbook-70)] [[playbook-47](#playbook-47)]. |
| From an interrupted confirmation retaining a failed repair, Boss jumps to diagnosis, which then permits another wait or reports a merge. Where only the wait failed, with no actionable diagnosis, Boss jumps to the opening. After a merge report without a policy, Boss asks for the diagnosis | Clear the prior action, failure and child result on re-entry. Offer no jump into a script step, to the opening once a diagnosis was actionable, nor to the diagnosis without a policy. Bind the policy for a successful wait or `confirm-only` for a reported merge and reach `mergeUnconfirmed` if confirmation fails [[playbook-45](#playbook-45)] [[playbook-48](#playbook-48)]. |
| Fix publication is interrupted before a push or after a lost reply and Boss retries it, or a jump follows confirmation of the repaired head | Publish only if still needed and resume checks on the repaired head without repeating CODE. Offer no jump to publication [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)]. |
| Standing auto-merge or queue acceptance awaiting review, changes, checks or a strict base update, including more than six `UNKNOWN` observations | Keep observing until the exact merge, a merge blocker or cancellation. Exercise each blocker, a switch from auto-merge to queue, and the six-observation `UNKNOWN` limit only without acceptance [[playbook-47](#playbook-47)]. |
| A required check fails after the check wait passed while acceptance stands | End merge observation at `mergeUnconfirmed` without resubmission or local update. An exact merge on the same observation takes precedence [[playbook-47](#playbook-47)] [[playbook-45](#playbook-45)]. |
| Failed reads before submission, after a lost acknowledgement, while observing acceptance and in `confirm-only` mode | Retry five seconds apart without submission. Confirm an exact merge after five failures. While polling, also confirm it after two groups of five failures separated by one readable pending acceptance [[playbook-47](#playbook-47)]. Six consecutive failures exit nonzero without local update, preserving any retained failure and otherwise reaching `mergeUnconfirmed` [[playbook-47](#playbook-47)] [[playbook-45](#playbook-45)]. |
| Compatible acceptance with required checks pending, passing or failing, a nonrequired failure alone, or uncertain requirements | Observe pending work, confirm merge after green, diagnose a required failure, avoid an optional-only repair and respect the observation bound respectively [[playbook-70](#playbook-70)]. |
| Inspect the bound action before and after interrupted merge attempts | Bind each permitted policy for ordinary merge and `confirm-only` for a merge report without policy or a retained failure with policy. Reject missing and unknown actions before mutation. Route nonzero by retained failure or its absence and zero to local update [[playbook-45](#playbook-45)] [[playbook-27](#playbook-27)]. |
| Merge races a blocked diagnosis, failed repair or repair push, including interrupted confirmation | Accept only the last confirmed published head or the exact remotely confirmed candidate. Otherwise retain the original failure and payload without submitting a merge [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)]. |

#### playbook-51

When the PR conformance suites drive its real runtime with Git worktrees, scripted players and a scripted Git host, they shall fail unless the delivery scenarios prove these requirements:

- With an unresolvable or mismatched supplied target, direct and nested PR reach the pre-push refusal [[playbook-44](#playbook-44)] [[playbook-48](#playbook-48)].
- An unborn branch or a folder that is no repository parks PR with the failure of the read, before any player call and with no milestone. A retry once there is a commit goes on with the same request. The opening prompt carries the commit read, which stays the published head where HEAD moves before an answer, a retry or a jump to the opening, and where the report names another. A new request reads HEAD again [[playbook-76](#playbook-76)] [[playbook-44](#playbook-44)].
- PR with no supplied branch or revision uses the current attached non-default branch and HEAD and requires clean independent review and passing verification for new publication or reuse of an open PR at that HEAD. A clean review at the right OID that covered only the final task, an earlier conditional design review, a detached or default-branch checkout, a conflicting pin, a wrong existing PR target, or missing or stale evidence refuses before any push. A definitively rejected push without matching publication stops delivery. Each refusal reaches `notPublished` with `status: 'not-merged'`, `reason: 'not-published'` and Coder's complete report [[playbook-44](#playbook-44)] [[playbook-48](#playbook-48)].
- Publication resolves the merge policy before any push or PR creation. Boss's requirement alone, the target repository's requirement alone, or both in agreement each pin that method. When neither requires a method, the policy is `repository`. A hold outside the supported merge policy, conflicting requirements or a required method ruled out by current GitHub rules each prompt one question naming the conflict and available choices through `needsBossReply`, with no remote mutation, and a resolving answer resumes the same publication call [[playbook-44](#playbook-44)] [[playbook-12](#playbook-12)] [[playbook-49](#playbook-49)].
- Initial publication from a dirty worktree pushes exactly the evaluated revision, including when newer than `lastCodeCommit`, without changing the index or worktree. When GitHub still reports the previous head, no check wait starts. The first wait starts when GitHub confirms the opened or reused pull request has the exact published head on the intended repository, delivery branch, and base. Publication that cannot establish that match reaches `notPublished` [[playbook-44](#playbook-44)] [[playbook-45](#playbook-45)] [[playbook-48](#playbook-48)].
- Every publication and diagnosis question resumes its own call with Boss's answer [[playbook-12](#playbook-12)] [[playbook-49](#playbook-49)]. The `opened` result retains exact semantic `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, and `mergePolicy` with policy limited to `repository`, `merge`, `squash`, or `rebase`, and the published head comes solely from the read of HEAD [[playbook-76](#playbook-76)]. The complete opening report and original evaluated revision survive repairs and restore. Presentation cannot override the pins. Diagnosis reports remain opaque, and only accepted rows emit their confirmed marker and status [[playbook-44](#playbook-44)] [[playbook-49](#playbook-49)].
- Start the compiled PR workflow through its normal runtime entry and supply otherwise valid `opened` and `reportedMerged` replies through the Judge port in separate runs. For each arm, `pullRequest` values `108`, `"108"` and `"00108"` advance on one adjudication. The correction budget stays unspent, and the saved context and the next command carry `"108"` [[playbook-49](#playbook-49)] [[playbook-45](#playbook-45)]. From `opening`, `opened` starts `checkWait` and `reportedMerged` goes to `confirmMerge` in read-only `confirm-only` mode without a merge policy or submission [[playbook-49](#playbook-49)] [[playbook-45](#playbook-45)] [[playbook-47](#playbook-47)].
- For each opening arm above, zero, a negative number, a fraction, an out-of-range integer, a boolean and the string `"#108"` start neither wait nor confirmation [[playbook-49](#playbook-49)]. A single correction to `"00108"` takes that arm's route with `"108"` and the original delivery evidence. A correction to a reading with no outcome parks or follows up, and two refused values never reach the malformed-output fallback [[playbook-49](#playbook-49)].
- The maintained artifact compiles the named mechanical states as source-preserving, exit-status-routed scripts with inert bindings and no player. Both exits are exercised, and missing required values and values containing shell syntax cannot redirect or execute a command [[playbook-45](#playbook-45)].
- For open PRs without pending acceptance, initial and post-push check waits accept only the pinned head's checks or authoritative absence across all six appropriately spaced registration observations with no required check outstanding. An earlier revision's passing result, query error, or changed pull request cannot count as success [[playbook-45](#playbook-45)].
- A nonzero check wait diagnoses the exact head. An affirmative transient diagnosis earns one `waitAgain` per published OID, and restoring the same head after that retry preserves the consumed allowance. A new confirmed OID gets its own allowance. A second repair requires evidence of a genuinely new remedy, and both repairs carry the original scope and committed verification and IR evidence, the exact published head, and prior repair context [[playbook-46](#playbook-46)] [[playbook-49](#playbook-49)].
- External blockers, identity mismatch, a repeated failure with no new remedy, or a second `waitAgain` for the same OID reach `checksFailed` without another wait, repair, or merge. The result carries `status: 'not-merged'`, `reason: 'checks-failed'` and the diagnostic `coderOutput`, and historical outputs without it remain readable [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- PR relays an authored child failure through `invoke.onError` and a resolved insufficient result, including ready-with-findings CODE, through `onDone`, preserving both through read-only confirmation [[playbook-47](#playbook-47)] and, absent an intervening merge, reaching `fixFailed` with `status: 'not-merged'`, `reason: 'fix-failed'` and the exact `childResult`, before any repair push. A control-plane child failure parks with no terminal result [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- Only a canonical CODE success with clean review and passing verification advances a repair, by a non-force push of the exact descendant `finalEvaluatedRevision` from that result, even when `lastCodeCommit` and player prose name other revisions. One whose `lastCodeCommit` is missing or no full commit id is insufficient, though its evaluated revision is valid. The next wait starts only once GitHub confirms that head on the pinned pull request. A checkout changed during suspension pushes nothing, and a rejected push or failure to observe the new head reaches `fixNotPublished` with `status: 'not-merged'` and `reason: 'fix-not-published'` [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- Retry an interrupted fix publication from its saved position without an actor result. A still-current prior head permits the verified non-force push. After a lost acknowledgement, a confirmed candidate, or a candidate already at the remote ref while the PR head catches up, reaches the next check wait without a second push. Pin mismatch, divergence, or ambiguous evidence reaches `fixNotPublished` without another push or a check wait [[playbook-45](#playbook-45)] [[playbook-46](#playbook-46)] [[playbook-48](#playbook-48)].
- An identity or checked-head change prevents merge submission. A required queue is used with the pinned method, and an incompatible queue policy blocks submission. Without a queue, a fixed method is honored and the open method uses the first permitted choice in merge, squash, rebase order. A compatible pending queue or auto-merge request leaves delivery in progress regardless of submission exit status until GitHub confirms the exact merge, a merge blocker ends the wait, or the turn is cancelled. In the absence of an exact merge or compatible pending acceptance, refusal, observed acceptance loss or failure to confirm reaches `mergeUnconfirmed` with `status: 'merge-unconfirmed'` and no local update [[playbook-45](#playbook-45)] [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)].
- Retry an interrupted merge from its saved position without an actor result. In the ordinary merge path, an exact eligible open PR without pending or lost acceptance permits fresh submission. After a lost submission acknowledgement, the exact accepted PR is observed without resubmission, and the exact merged PR reaches local update without submission. Without a retained failure, a changed delivery, an unrelated merge, a closed unmerged PR or observable loss of acceptance reaches `mergeUnconfirmed` without submission or local update [[playbook-45](#playbook-45)] [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)].
- GitHub confirmation of the exact merged delivery reaches `mergedLocalUpdated` or `mergedLocalNotUpdated`, both with `status: 'merged'` and the respective `localDefaultUpdated` value of `true` or `false`. A missing local default can be created at the verified tip, and an ahead default retains its commits. A blocked switch preserves staged, unstaged, untracked and ignored files. An open pull request using the delivered branch as its base prevents cleanup. PR requests no remote branch deletion, and cleanup failure cannot change either reported outcome [[playbook-47](#playbook-47)] [[playbook-48](#playbook-48)].
- Exercise every PR terminal and compare its actual output to the exact declared fields, values, and types, including pinned string `pullRequest` and its URL where declared. Fields appear only on their declared outputs, including `reason`, `localDefaultUpdated`, `childResult` and `coderOutput`. No output claims branch deletion or carries a merge-commit field [[playbook-48](#playbook-48)] [[playbook-47](#playbook-47)]. Every terminal publishes its truthful description, and the source, GEARS, FSM, linked runtime, declarations, and registry agree on one artifact schema that the shared engine supports and on the precise outcome matrix [[playbook-1](#playbook-1)] [[playbook-27](#playbook-27)] [[playbook-49](#playbook-49)].

### Boss-reply suspension coverage

#### playbook-14

When a workflow FSM can receive a delegated-role question, its conformance suite shall fail unless the question parks execution, records that local role as its discriminated asker, and a matching Boss reply reenters only the originating state with the answer in context (verifying [[playbook-12](#playbook-12)]).

#### playbook-15

When a workflow FSM leaves or abandons a Boss-reply path, its conformance suite shall fail unless pending reply context is cleared on every non-resume transition (verifying [[playbook-13](#playbook-13)]).

#### playbook-56

When the DECIDE conformance suites drive its real runtime, they shall fail unless a rejected player port, a non-`ok` player result, and a refused adjudication each publish their own cause from the failed state's status data, the control view, the exported snapshot, and — where the turn settles rather than rejects — the run result; unless a proposal that rejects, returns a malformed result, or returns a non-`ok` result while its sibling is still running publishes that proposal's cause on every surface with no abort; and unless a later Boss turn that leaves the failure in place and a restored snapshot still publish the cause its source runtime decided (verifying [[playbook-55](#playbook-55)]).

#### playbook-57

When the BRANCH and PR conformance suites drive their real runtimes, whose compiled machines keep a JSON-safe record of a failure as `lastError`, they shall fail unless a rejected Coder port and an `error` Coder result each publish `player-failed` naming the Coder role and its bound player from the failed state's status data, the control view, the exported snapshot, and — where the turn settles rather than rejects — the run result (verifying [[playbook-55](#playbook-55)]).
