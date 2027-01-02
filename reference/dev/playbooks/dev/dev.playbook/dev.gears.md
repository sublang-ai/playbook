<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# dev: Dev

## Intent

`dev` coordinates design when needed, implementation, verification, review and delivery for a development request, along the path and destination Analyst chooses.
It ends with its final child's successful result, with the canonical result of a child that stopped the path, or without a child call once a Boss reply settles that no repository work should follow.

Roles:

- Analyst

## External Behavior

### dev-7

When a caller starts `dev`, the caller shall supply a development request including any desired outcome, scope, and context.

### dev-47

`dev` shall use its optional string startup option `runResults` as `<run-results>` for Analyst [[dev-1](#dev-1)], with an empty string where none is given.

### dev-48

`dev` shall return exactly one of the three records for discussion complete [[dev-11](#dev-11)], completion [[dev-8](#dev-8)] or a stopped path [[dev-9](#dev-9)].

### dev-8

When the final child call of the selected path succeeds [[dev-35](#dev-35)], `dev` shall return `{status:'complete',childPlaybookId,childOutput}` with `childOutput` equal to that final child's output, omitted where it has none, and `childPlaybookId` as follows:

- `code` on a plain path, with or without a decision before it [[dev-2](#dev-2)] [[dev-4](#dev-4)];
- `pr` on a PR path [[dev-6](#dev-6)].

### dev-9

When a child call [[dev-2](#dev-2)] [[dev-3](#dev-3)] [[dev-4](#dev-4)] [[dev-5](#dev-5)] [[dev-6](#dev-6)] returns an authored abort, a failure or an insufficient success [[dev-35](#dev-35)], `dev` shall stop the path and return `{status:'child-failed',childResult}` with that child's canonical result as `childResult`.

### dev-10

When a child call [[dev-2](#dev-2)] [[dev-3](#dev-3)] [[dev-4](#dev-4)] [[dev-5](#dev-5)] [[dev-6](#dev-6)] fails out of contract, `dev` shall park with its control-plane error.

### dev-52

When the HEAD check [[dev-53](#dev-53)] exits with a nonzero status, `dev` shall park as failed with the message "The commit at HEAD is not the commit that was reviewed, so nothing was published. Put the branch back at the reviewed commit and retry, or end this run and ask again, so that the commits made since are reviewed too."

### dev-11

When `dev` accepts discussion complete [[dev-22](#dev-22)] from Analyst's planning result [[dev-1](#dev-1)], `dev` shall return `{status:'discussion-complete'}` without a child call.

### dev-12

When Analyst's planning result needs a Boss reply [[dev-1](#dev-1)], `dev` shall use the standard Boss-question suspension with Analyst's complete response.

### dev-13

When `dev` suspends on a Boss question [[dev-12](#dev-12)], Boss shall be presented that response by the session Captain.

### dev-14

When Boss answers the question presented by the session Captain [[dev-13](#dev-13)], `dev` shall be resumed by the session Captain with the answer in the same Analyst conversation [[dev-1](#dev-1)], including the previous question only when that conversation must start fresh.

### dev-15

`dev` shall own no commit.

### dev-38

When [[dev-5](#dev-5)] ends with a successful `branch` result [[dev-35](#dev-35)], `dev` shall establish the partial delivery milestone `branch`, "Local branch prepared", identified by `branch`, `baseRevision`.

### dev-39

When [[dev-2](#dev-2)] ends with clean, verified CODE success [[dev-35](#dev-35)] on a plain path, `dev` shall establish the complete delivery milestone `code`, "Reviewed local work", identified by `finalEvaluatedRevision`.

### dev-40

When [[dev-4](#dev-4)] ends with clean, verified CODE success [[dev-35](#dev-35)] on a plain path, `dev` shall establish the complete delivery milestone `code`, "Reviewed local work", identified by `finalEvaluatedRevision`.

### dev-41

When [[dev-2](#dev-2)] ends with clean, verified CODE success [[dev-35](#dev-35)] on a PR path, `dev` shall establish the partial delivery milestone `code`, "Reviewed local work", identified by `finalEvaluatedRevision`.

### dev-42

When [[dev-4](#dev-4)] ends with clean, verified CODE success [[dev-35](#dev-35)] on a PR path, `dev` shall establish the partial delivery milestone `code`, "Reviewed local work", identified by `finalEvaluatedRevision`.

### dev-43

`dev` shall relay the delivery milestones of [[dev-6](#dev-6)].

### dev-44

Boss shall jump to no step.

### dev-49

While a question waits [[dev-12](#dev-12)] or a failure has parked `dev` [[dev-10](#dev-10)] [[dev-52](#dev-52)], when a new request arrives, `dev` shall abandon that question or failure and start anew [[dev-1](#dev-1)] with that request alone, retaining no discussion, plan or child result of the earlier request.

## Internal Behavior

### dev-1

When a caller starts `dev` with its development request [[dev-7](#dev-7)], `dev` resumes after a Boss answer [[dev-14](#dev-14)], or a new request interrupts a waiting question or parked failure [[dev-49](#dev-49)], Captain shall relay the development request, relevant discussion context, and any relevant run results [[dev-47](#dev-47)] [[dev-50](#dev-50)] to Analyst in quotes, along with the following instruction:

> Plan which playbooks run for this request. The called playbooks do the work.
> The original request is both the goal and the limit. The plan and its note add no work to it.
> Read the specs and inspect the repository only as far as the routing choice requires.
> Do not change files or commit while planning or discussing the request.
> If the request names a GitHub issue, read the issue and its comments with `gh issue view --comments` and the issue number.
>
> For authorized work, choose CODE if existing decisions and spec items settle the design. Decisions Boss states in the request are settled too, also where the specs say otherwise: CODE brings the specs in line. Choose DECIDE then CODE if the work depends on a design decision that remains open or contradicted. The size of the change does not determine the path.
> Use `code via pull request` or `decide then code via pull request` by default when the repository has a remote, including when the request names no issue and says nothing about publication.
> Use `code` or `decide then code` only when Boss requests local work or the repository has no remote.
> A PR path prepares a delivery branch, opens or reuses its matching pull request and merges on green.
> Plan a new branch by default. Only when Boss explicitly asks to continue on a named existing branch, carry that request and the exact branch name in the plan. A branch mention or the current checkout alone does not authorize reuse.
> If Boss asks to hold the merge or update an existing PR that this route cannot deliver, ask which route is authorized before branch preparation.
> For PR delivery, resolve the GitHub repository and its default base read-only. Check access and which commits the PR would publish from the current HEAD.
> If the destination is ambiguous, the remote is unsupported, the default base or local HEAD is missing, or access is unavailable, name the obstacle and ask which viable route Boss wants. If publication would include pre-existing commits outside the request, identify those commits and ask whether to include them or take another route. On either branch path, earlier commits within scope need no additional authorization.
>
> Ask one short question only when the answer determines the workflow path, delivery destination, authorized scope of commits, or whether Boss wants work. State the alternatives and any obstacle. Leave design choices to DECIDE and implementation choices to CODE.
> A question or exploratory discussion alone authorizes no repository work. Choose `discussion complete` only after a Boss reply settles that no repository work should follow.
> A reply that chooses a path asks Boss nothing. A reply that asks Boss chooses no path.
>
> Give the chosen path and a planning note of at most ten lines. Name the decisions and spec items that settle the work or the open point DECIDE must settle, the scope, the delivery destination (GitHub repository and default base) or reason for local work, and any facts from a named issue and its comments the playbooks need.
> Leave design, proposals, implementation instructions and file-level findings to the called playbooks.
> Consult @specs/map.md for relevant context and @specs/meta.md for spec requirements, if needed.
>
> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Run results: <run-results>

Results:
- `discussionComplete`: After a Boss reply that settles that no repository work should follow, Analyst's result affirmatively supports discussion complete; absence of a reason to choose another outcome is not support.
- `code`: Analyst's result affirmatively supports the code outcome; absence of a reason to choose another outcome is not support. Output shall include `planningResult: <verbatim final text>`.
- `decideThenCode`: Analyst's result affirmatively supports the decide then code outcome; absence of a reason to choose another outcome is not support. Output shall include `planningResult: <verbatim final text>`.
- `codeViaPullRequest`: Analyst's result affirmatively supports the code via pull request outcome; absence of a reason to choose another outcome is not support. Output shall include `planningResult: <verbatim final text>`.
- `decideThenCodeViaPullRequest`: Analyst's result affirmatively supports the decide then code via pull request outcome; absence of a reason to choose another outcome is not support. Output shall include `planningResult: <verbatim final text>`.

### dev-5

When Analyst's planning result is code via pull request or decide then code via pull request [[dev-1](#dev-1)], Captain shall call playbook `branch`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>

### dev-3

When Analyst's planning result is decide then code [[dev-1](#dev-1)] or `branch` succeeds on the decide then code via pull request path [[dev-5](#dev-5)] [[dev-35](#dev-35)], Captain shall call playbook `decide`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>
>
> > Use: The decision will guide implementation. A design finding whose resolution the report states goes in the first implementation task. Among design findings, only a choice that Boss must make blocks implementation.

### dev-4

When `decide` succeeds [[dev-3](#dev-3)] [[dev-35](#dev-35)], Captain shall call playbook `code`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>
>
> > DECIDE commit: <decide-commit>
> > Evaluated revision: <evaluated-revision>
> > Design corrections: Settle these findings in the first implementation task. Verify each correction independently at that commit and at the final evaluated revision: <design-findings>
>
> > Delivery scope: <delivery-scope>
> > Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.

### dev-2

When Analyst's planning result is code [[dev-1](#dev-1)] or `branch` succeeds on the code via pull request path [[dev-5](#dev-5)] [[dev-35](#dev-35)], Captain shall call playbook `code`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>
>
> > Delivery scope: <delivery-scope>
> > Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.

### dev-53

While the selected path is a PR path, when `code` returns clean, verified success [[dev-2](#dev-2)] [[dev-4](#dev-4)] [[dev-35](#dev-35)] or the failed HEAD check [[dev-52](#dev-52)] is retried [[dev-55](#dev-55)], Captain shall run:

> reviewed='<final-evaluated-revision>'
>
> head=$(git rev-parse -q --verify 'HEAD^{commit}') || head='no commit'
> [ "$head" = "$reviewed" ] ||
>   { echo "HEAD is at $head, not at the reviewed commit $reviewed." >&2; exit 1; }

Results:
- `passed`: The command exited with status zero.
- `refused`: The command exited with a nonzero status.

### dev-6

When the HEAD check [[dev-53](#dev-53)] passes, Captain shall call playbook `pr`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>
>
> > Issue summary: <issue-summary>
> > Branch: <branch>
> > Base revision: <base-revision>
> > Delivery scope: <delivery-scope>
> > CODE commit: <last-code-commit>
> > CODE review: passed
> > Evaluated revision: <final-evaluated-revision>

### dev-50

`dev` shall keep `<run-results>` [[dev-47](#dev-47)] unchanged for Analyst [[dev-1](#dev-1)] across every step, child result and new request [[dev-49](#dev-49)].

### dev-16

Analyst shall choose the path and destination [[dev-1](#dev-1)].

### dev-19

`dev` shall recognize six semantic outcomes of the planning result [[dev-1](#dev-1)]:

- needs Boss reply;
- discussion complete;
- code;
- decide then code;
- code via pull request;
- decide then code via pull request.

### dev-20

`dev` shall accept an outcome [[dev-19](#dev-19)] only on affirmative support in Analyst's result [[dev-1](#dev-1)], absence of a reason to choose another outcome being no support.

### dev-21

`dev` shall make no outcome [[dev-19](#dev-19)] depend on a fixed presentation format of Analyst's reply [[dev-1](#dev-1)].

### dev-22

`dev` shall make discussion complete [[dev-19](#dev-19)] available only after a Boss reply [[dev-14](#dev-14)], when that reply settles that no repository work should follow.

### dev-23

`dev` shall act on the accepted outcome [[dev-20](#dev-20)] itself and shall not return to the session Captain for another routing decision.

### dev-45

When `dev` calls `branch` [[dev-5](#dev-5)], `dev` shall give it the common context including the planned destination.

### dev-34

When `branch` succeeds [[dev-5](#dev-5)] [[dev-35](#dev-35)], `dev` shall continue with the corresponding plain path through implementation [[dev-2](#dev-2)] [[dev-3](#dev-3)] [[dev-4](#dev-4)].

### dev-36

When `dev` calls `code` after `decide` succeeds [[dev-4](#dev-4)], `dev` shall include the `Design corrections:` line only for ready-with-findings [[dev-35](#dev-35)], with the complete report.

### dev-37

`dev` shall give the scope of the entire authorized change as `<delivery-scope>` in the CODE requests [[dev-2](#dev-2)] [[dev-4](#dev-4)] and the PR request [[dev-6](#dev-6)]:

- the scope includes any decision commit and its review fixes through its evaluated revision [[dev-3](#dev-3)];
- for PR delivery, the scope includes the full change from the merge base with the planned target through the candidate, including authorized commits already present at branch entry [[dev-5](#dev-5)];
- the CODE and PR requests use the same scope.

### dev-54

When `dev` is about to call `pr` [[dev-6](#dev-6)], `dev` shall check once [[dev-53](#dev-53)] that the commit at HEAD is the reviewed final revision returned by `code` [[dev-2](#dev-2)] [[dev-4](#dev-4)] [[dev-35](#dev-35)].

### dev-55

While `dev` is parked after a refusal [[dev-52](#dev-52)], when a retry is requested, `dev` shall run the HEAD check [[dev-53](#dev-53)] again and no step before it.

### dev-46

When `dev` calls `pr` [[dev-6](#dev-6)], `dev` shall use CODE's clean result [[dev-35](#dev-35)] as its sole review evidence.

### dev-35

`dev` shall use each child's canonical structured result [[dev-2](#dev-2)] [[dev-3](#dev-3)] [[dev-4](#dev-4)] [[dev-5](#dev-5)] [[dev-6](#dev-6)] as the source of its summary, identities and review evidence, with full lowercase Git OIDs for every revision:

- BRANCH requires exactly `status` of `branched` or `continued`, a nonblank `branch` and `issueSummary`, and the revision at branch entry as `baseRevision`.
- DECIDE gives the sole design assessment before implementation, exactly `{status:'complete',decideCommit,evaluatedRevision}` or `{status:'ready-with-findings',decideCommit,evaluatedRevision,reviewerOutput}`. The nonblank `reviewerOutput` is `<design-findings>`.
- CODE gives the implementation commit and the reviewed final revision, exactly `{status:'complete',lastCodeCommit,finalEvaluatedRevision,allReviewsPassed:true}` on both routes.
- PR proves the merge with `{status:'merged',pullRequest,pullRequestUrl,localDefaultUpdated}`: the number as an unpadded decimal string, the address, and whether the local default branch was updated.

## Verification

### dev-27

While Analyst's planning result is code, when `code` returns clean, verified success, a `dev` run shall:

- prompt Analyst once [[dev-1](#dev-1)] with the caller's development request [[dev-7](#dev-7)], Analyst choosing the path and destination [[dev-16](#dev-16)];
- accept the code outcome, one of the six [[dev-19](#dev-19)], on the affirmative support in Analyst's result [[dev-20](#dev-20)], whatever the presentation format of the reply [[dev-21](#dev-21)];
- call `code` next [[dev-2](#dev-2)] with the scope of the entire authorized change [[dev-37](#dev-37)], without returning to the session Captain for another routing decision [[dev-23](#dev-23)];
- take the success from the canonical structured result of `code` [[dev-35](#dev-35)];
- establish the complete delivery milestone `code` [[dev-39](#dev-39)];
- return the completion record [[dev-48](#dev-48)] with `childPlaybookId` equal to `code` and `childOutput` equal to that child's output, omitted if absent [[dev-8](#dev-8)], owning no commit [[dev-15](#dev-15)].

### dev-28

While Analyst's planning result is decide then code and `decide` has succeeded, when `code` returns clean, verified success, a `dev` run shall:

- call `decide` after the planning result [[dev-3](#dev-3)];
- call `code` after `decide` succeeds [[dev-4](#dev-4)], with the revisions from the canonical structured result of `decide` [[dev-35](#dev-35)];
- include the `Design corrections:` line with the complete report for ready-with-findings and omit it otherwise [[dev-36](#dev-36)];
- give the scope including the decision commit and its review fixes through its evaluated revision [[dev-37](#dev-37)];
- establish the complete delivery milestone `code` [[dev-40](#dev-40)];
- return the completion record [[dev-48](#dev-48)] with `childPlaybookId` equal to `code` and `childOutput` equal to that child's output, omitted if absent [[dev-8](#dev-8)].

### dev-29

While Analyst's planning result is code via pull request or decide then code via pull request and every earlier child has succeeded, when `pr` succeeds, a `dev` run shall:

- call `branch` first [[dev-5](#dev-5)] with the common context including the planned destination [[dev-45](#dev-45)];
- establish the partial delivery milestone `branch` on its success [[dev-38](#dev-38)];
- continue with the corresponding plain path through implementation [[dev-34](#dev-34)], calling `code` [[dev-2](#dev-2)], or `decide` [[dev-3](#dev-3)] and then `code` [[dev-4](#dev-4)];
- establish the partial delivery milestone `code` on clean, verified CODE success, without a decision before it [[dev-41](#dev-41)] or with one [[dev-42](#dev-42)];
- check HEAD once [[dev-53](#dev-53)] against the reviewed final revision [[dev-35](#dev-35)] immediately before calling `pr` [[dev-54](#dev-54)];
- on a match, call `pr` next [[dev-6](#dev-6)] with the summary and identities from the canonical structured results of `branch` and `code` [[dev-35](#dev-35)];
- give `pr` the same scope as `code`, the full change from the merge base with the planned target through the candidate [[dev-37](#dev-37)], and CODE's clean result as its sole review evidence [[dev-46](#dev-46)];
- relay the delivery milestones of `pr` [[dev-43](#dev-43)];
- return the completion record [[dev-48](#dev-48)] with `childPlaybookId` equal to `pr` and `childOutput` equal to that child's output, omitted if absent [[dev-8](#dev-8)].

### dev-56

While either PR path has reached clean, verified CODE success [[dev-35](#dev-35)], when the HEAD check [[dev-53](#dev-53)] refuses publication, a `dev` run shall park as failed with the specified message [[dev-52](#dev-52)] without calling `pr` [[dev-6](#dev-6)] in each case:

- HEAD resolves to a different commit from the reviewed final revision.
- HEAD resolves to no commit.

### dev-57

While a refusal has parked `dev` [[dev-52](#dev-52)] and HEAD is back at the reviewed commit, when a retry is requested, a `dev` run shall repeat only the HEAD check [[dev-53](#dev-53)] [[dev-55](#dev-55)] before calling `pr` [[dev-6](#dev-6)] immediately on success [[dev-54](#dev-54)].

### dev-30

When a child returns a result other than the success its path requires, a `dev` run shall stop the path, call no later child and return `{status:'child-failed',childResult}` with that child's canonical result [[dev-9](#dev-9)] [[dev-48](#dev-48)], in each case:

- an authored abort or failure from `branch`, `decide`, `code`, or `pr`;
- a `branch` success with a `status` other than `branched` or `continued`, a blank `branch` or `issueSummary`, or another field [[dev-35](#dev-35)];
- a `decide` success outside its two exact shapes, or ready-with-findings with a blank `reviewerOutput` [[dev-35](#dev-35)];
- a `code` success outside its exact shape, on either route [[dev-35](#dev-35)];
- a `pr` success outside its exact shape [[dev-35](#dev-35)];
- a success whose revision is not a full lowercase Git OID [[dev-35](#dev-35)].

### dev-31

When a child call fails out of contract, a `dev` run shall park with its control-plane error [[dev-10](#dev-10)].

### dev-32

While Analyst's planning result needed a Boss reply and Boss has replied that no repository work should follow, when Analyst's planning result is discussion complete, a `dev` run shall:

- suspend on the standard Boss question with Analyst's complete response [[dev-12](#dev-12)], calling no child;
- have the session Captain present that response to Boss [[dev-13](#dev-13)];
- be resumed with the answer in the same Analyst conversation, with the previous question only when that conversation must start fresh [[dev-14](#dev-14)];
- prompt Analyst again [[dev-1](#dev-1)];
- accept discussion complete only after that Boss reply [[dev-22](#dev-22)];
- return `{status:'discussion-complete'}` without a child call [[dev-48](#dev-48)] [[dev-11](#dev-11)].

### dev-33

When Analyst's result lacks what an outcome requires, a `dev` run shall not accept that outcome, in each case:

- the result claims discussion complete before any Boss reply [[dev-22](#dev-22)];
- the result gives only the absence of a reason to choose another outcome [[dev-20](#dev-20)].

### dev-51

While a question waits or a failure has parked `dev`, when a new request arrives, a `dev` run shall abandon the interrupted question or failure [[dev-49](#dev-49)] and prompt Analyst anew [[dev-1](#dev-1)] with only the new request, no earlier discussion, plan or child result, and unchanged startup run results [[dev-50](#dev-50)], with no jump by Boss to any step [[dev-44](#dev-44)], in each case:

- A Boss question is waiting [[dev-12](#dev-12)] and Analyst receives the supplied `runResults` string [[dev-47](#dev-47)].
- A child call failure has parked `dev` [[dev-10](#dev-10)] and Analyst receives the empty string for an omitted `runResults` [[dev-47](#dev-47)].
- A refusal of the HEAD check has parked `dev` [[dev-52](#dev-52)].

<!-- Retired item numbers: each was published in v19.0.0 to v21.0.0, stays bound to its concern and is never used for another.
dev-17: when Analyst may ask Boss a question.
dev-18: analysis, design and implementation stay with the called playbooks.
dev-24: a plain path calls neither `branch` nor `pr`.
dev-25: the result of `decide` as the sole design assessment before `code`.
dev-26: commit, revision, branch and pull-request identities come only from each child's result.
-->
