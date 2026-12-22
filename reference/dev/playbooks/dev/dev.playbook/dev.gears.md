<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# dev: Dev

## Intent

`dev` carries an authorized development request through design when needed, implementation under an intent record, verification, review and delivery.
It has Analyst choose the path and then coordinates the existing playbooks `code`, `decide`, `branch`, and `pr` along it.
It ends with the result of the last playbook it called, or without repository work once a Boss reply settles that none should follow.

Roles:

- Analyst

## External Behavior

### dev-7

When a caller starts `dev`, the caller shall supply a development request including any desired outcome, scope, and context.

### dev-8

When the final child call of the selected path succeeds [[dev-35](#dev-35)], `dev` shall complete with that call's successful result:

- `code` on the code path [[dev-2](#dev-2)] and on the decide then code path [[dev-4](#dev-4)];
- `pr` on the code via pull request path and on the decide then code via pull request path [[dev-6](#dev-6)].

### dev-9

When a child call [[dev-2](#dev-2)] [[dev-3](#dev-3)] [[dev-4](#dev-4)] [[dev-5](#dev-5)] [[dev-6](#dev-6)] returns an authored abort or failure, or a terminal result that does not prove the success required for the selected path [[dev-35](#dev-35)], `dev` shall start no later child and shall end by relaying that canonical result, a `branch` or `pr` failure included.

### dev-10

When a child call [[dev-2](#dev-2)] [[dev-3](#dev-3)] [[dev-4](#dev-4)] [[dev-5](#dev-5)] [[dev-6](#dev-6)] fails outside its authored result contract, `dev` shall park as failed and retain the control-plane error.

### dev-11

When `dev` accepts discussion complete [[dev-22](#dev-22)] from Analyst's planning result [[dev-1](#dev-1)], `dev` shall complete without a child call or repository change.

### dev-12

When Analyst's planning result needs a Boss reply [[dev-1](#dev-1)], `dev` shall use the standard Boss-question suspension with Analyst's complete response.

### dev-13

When `dev` suspends on a Boss question [[dev-12](#dev-12)], Boss shall receive Analyst's complete response from the session Captain.

### dev-14

When Boss replies to the presented response [[dev-13](#dev-13)], `dev` shall resume through the session Captain in the same Analyst conversation with:

- the answer;
- the previous question as well, only when that conversation must start fresh.

### dev-15

`dev` shall own no repository commit itself.

## Internal Behavior

### dev-1

When a caller starts `dev` with its development request [[dev-7](#dev-7)] or the session Captain resumes `dev` with a Boss reply [[dev-14](#dev-14)], Captain shall relay the development request, relevant discussion context, and any relevant run results to Analyst in quotes (`>`), along with the planning instruction:

> Plan which playbooks run for this request. The called playbooks do the work.
> The original request is both the goal and the limit. The plan and its note add no work to it.
> Read the specs and inspect the repository only as far as the routing choice requires.
> Do not change files or commit while planning or discussing the request.
> If the request names a GitHub issue, read the issue and its comments with `gh issue view --comments` and the issue number.
>
> For authorized work, choose CODE if existing decisions and spec items settle the design. Choose DECIDE then CODE if the work depends on an open or contradicted design decision. The size of the change does not determine the path.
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
- `discussionComplete`: After a Boss reply that settles that no repository work should follow, Analyst concluded the discussion; dev completes without a child call or repository change.
- `code`: Analyst chose local CODE for a settled design because Boss requested local work or the repository has no remote. Output shall include `planningResult: <verbatim final text>`.
- `decideThenCode`: Analyst chose local DECIDE then CODE for an open or contradicted design decision because Boss requested local work or the repository has no remote. Output shall include `planningResult: <verbatim final text>`.
- `codeViaPullRequest`: Analyst chose CODE for a settled design and identified the GitHub repository and default base for authorized PR delivery. Output shall include `planningResult: <verbatim final text>`.
- `decideThenCodeViaPullRequest`: Analyst chose DECIDE then CODE for an open or contradicted design decision and identified the GitHub repository and default base for authorized PR delivery. Output shall include `planningResult: <verbatim final text>`.

### dev-2

When Analyst chooses the code path [[dev-1](#dev-1)] or `branch` succeeds on the code via pull request path [[dev-5](#dev-5)] [[dev-35](#dev-35)], Captain shall call playbook `code`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>
> > Delivery scope: <delivery-scope>
> > Implementation requirement: Create or continue an IR for this change, even for a single task.
> > Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.

### dev-3

When Analyst chooses the decide then code path [[dev-1](#dev-1)] or `branch` succeeds on the decide then code via pull request path [[dev-5](#dev-5)] [[dev-35](#dev-35)], Captain shall call playbook `decide`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>
> > Use: The decision will guide implementation. Corrections whose intent is already settled can go in the first implementation task. A missing, wrong or contradictory decision blocks implementation.

### dev-4

When `decide` succeeds [[dev-3](#dev-3)] [[dev-35](#dev-35)], Captain shall call playbook `code`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>
> > DECIDE commit: <decide-commit>
> > Evaluated revision: <evaluated-revision>
> > Design corrections: Record these findings in the IR and settle them in the first implementation task. Verify each correction independently at that commit and at the final evaluated revision: <design-findings>
> > Delivery scope: <delivery-scope>
> > Implementation requirement: Create or continue an IR for this change, even for a single task.
> > Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.

### dev-5

When Analyst chooses the code via pull request path or the decide then code via pull request path [[dev-1](#dev-1)], Captain shall call playbook `branch`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>

### dev-6

While the selected path is code via pull request or decide then code via pull request, when `code` succeeds [[dev-2](#dev-2)] [[dev-4](#dev-4)] [[dev-35](#dev-35)], Captain shall call playbook `pr`:

> > Original request: <development-request>
> > Prior discussion: <discussion-context>
> > Planning result: <planning-result>
> > Issue summary: <issue-summary>
> > Branch: <branch>
> > Base revision: <base-revision>
> > Delivery scope: <delivery-scope>
> > CODE commit: <last-code-commit>
> > CODE review: passed
> > Evaluated revision: <final-evaluated-revision>

### dev-16

Analyst shall choose the path and give the rationale, scope, destination or reason for local work, and any needed issue facts in a short planning note [[dev-1](#dev-1)].

### dev-17

Analyst shall ask Boss a question [[dev-12](#dev-12)] only to resolve the workflow path, delivery destination, authorized scope of commits, or whether Boss wants work.

### dev-18

`dev` shall leave analysis, design, and implementation to the playbooks it calls [[dev-2](#dev-2)] [[dev-3](#dev-3)] [[dev-4](#dev-4)] [[dev-5](#dev-5)] [[dev-6](#dev-6)].

### dev-19

`dev` shall recognize six semantic outcomes of Analyst's planning result [[dev-1](#dev-1)]:

- needs Boss reply;
- discussion complete;
- code;
- decide then code;
- code via pull request;
- decide then code via pull request.

### dev-20

`dev` shall accept an outcome [[dev-19](#dev-19)] only on affirmative support in Analyst's result, never on the absence of a reason to choose another outcome.

### dev-21

`dev` shall make no outcome [[dev-19](#dev-19)] depend on a fixed presentation format of Analyst's reply.

### dev-22

`dev` shall accept discussion complete [[dev-19](#dev-19)] only after a Boss reply [[dev-14](#dev-14)] that settles that no repository work should follow.

### dev-23

`dev` shall act on the accepted outcome [[dev-20](#dev-20)] itself and shall not return to the session Captain for another routing decision.

### dev-24

While the selected path is code or decide then code, `dev` shall call neither `branch` [[dev-5](#dev-5)] nor `pr` [[dev-6](#dev-6)].

### dev-34

When `branch` succeeds [[dev-5](#dev-5)] [[dev-35](#dev-35)], `dev` shall continue with the `code` call for code via pull request [[dev-2](#dev-2)], or the `decide` call and then the `code` call for decide then code via pull request [[dev-3](#dev-3)] [[dev-4](#dev-4)].

### dev-25

Before calling `code` [[dev-4](#dev-4)], `dev` shall use the result of `decide` [[dev-3](#dev-3)] as its sole design assessment.

### dev-26

`dev` shall consume commit, revision, branch, and pull-request identities only from each child's canonical structured result, never from player prose:

- the `decide`-owned commit and exact evaluated repository revision passed to `code` [[dev-4](#dev-4)], from the result of `decide` [[dev-3](#dev-3)];
- the issue or request summary, branch and base revision passed to `pr` [[dev-6](#dev-6)], from the result of `branch` [[dev-5](#dev-5)];
- the last `code`-owned commit and exact final evaluated repository revision passed to `pr` [[dev-6](#dev-6)], from the result of `code` [[dev-2](#dev-2)] [[dev-4](#dev-4)].

### dev-35

`dev` shall take the terminal result of a child call [[dev-2](#dev-2)] [[dev-3](#dev-3)] [[dev-4](#dev-4)] [[dev-5](#dev-5)] [[dev-6](#dev-6)] as proving the success its path requires only where that result is a success under the child's authored result contract and carries each value `dev` takes from it [[dev-26](#dev-26)]:

- BRANCH requires exactly `status` of `branched` or `continued`, a nonblank `branch` and `issueSummary`, and the revision at branch entry as `baseRevision`.
- DECIDE accepts the exact clean or ready-with-findings shape. The status is `complete` or `ready-with-findings`; the latter requires nonblank Reviewer output.
- CODE requires the exact clean, verified `complete` shape with `allReviewsPassed: true` on both routes.
- All Git revisions, including BRANCH's base revision, must be full lowercase Git OIDs.
- PR success requires a confirmed merge, the pull request number and URL, and whether the local default branch was updated.

### dev-36

When preparing the `code` request following `decide` [[dev-4](#dev-4)], `dev` shall send it according to the accepted DECIDE result [[dev-3](#dev-3)] [[dev-35](#dev-35)]:

On ready-with-findings success include the complete Reviewer output as the design corrections in the ordinary request. Omit that line on clean success.

### dev-37

When preparing a CODE request [[dev-2](#dev-2)] [[dev-4](#dev-4)], `dev` shall specify the entire authorized delivery as its scope.
When DECIDE ran, include its decision commit and review fixes through its evaluated revision [[dev-26](#dev-26)]. For a PR path, include the full change from the merge base with the planned target through the candidate, including authorized commits already present at branch entry [[dev-5](#dev-5)].
When preparing the ordinary PR request [[dev-6](#dev-6)], `dev` shall relay the same scope and CODE's clean result as its sole review evidence [[dev-35](#dev-35)].

## Verification

### dev-27

While Analyst has chosen the code path, when `code` succeeds [[dev-35](#dev-35)], a `dev` run shall:

- prompt Analyst once [[dev-1](#dev-1)], relaying the caller's development request [[dev-7](#dev-7)];
- receive from Analyst a short planning note that names the path and why [[dev-16](#dev-16)];
- accept the code outcome [[dev-19](#dev-19)] that the note affirmatively supports [[dev-20](#dev-20)], whatever the note's presentation format [[dev-21](#dev-21)];
- call `code` next with the request, the discussion context, the planning note and the instruction to create or continue an IR even for one task [[dev-2](#dev-2)], without returning to the session Captain for a routing decision [[dev-23](#dev-23)];
- prompt no other player, leaving analysis, design, and implementation to `code` [[dev-18](#dev-18)];
- call neither `branch` nor `pr` [[dev-24](#dev-24)];
- complete with the successful `code` result [[dev-8](#dev-8)], having made no commit of its own [[dev-15](#dev-15)].

### dev-28

While Analyst has chosen the decide then code path and `decide` has succeeded, when `code` succeeds [[dev-35](#dev-35)], a `dev` run shall:

- call `decide` with the request, the discussion context, the planning note, and how the decision will be used [[dev-3](#dev-3)];
- call `code` after `decide` succeeds [[dev-4](#dev-4)], requiring an IR and adding the `decide`-owned commit and evaluated revision from the canonical structured result of `decide` [[dev-26](#dev-26)];
- send the ordinary CODE call on clean DECIDE success and include the exact DECIDE report on ready-with-findings success [[dev-36](#dev-36)], requiring corrections in the first implementation task and independent verification at that commit and the final evaluated revision [[dev-4](#dev-4)];
- use DECIDE's result as the sole design assessment before CODE [[dev-25](#dev-25)] and call neither `branch` nor `pr` [[dev-24](#dev-24)];
- complete with clean CODE success [[dev-35](#dev-35)] and returning that successful result [[dev-8](#dev-8)].

### dev-29

While Analyst has chosen the code via pull request path or the decide then code via pull request path and every earlier child has succeeded, when `pr` succeeds [[dev-35](#dev-35)], a `dev` run shall:

- call `branch` first [[dev-5](#dev-5)] and accept both fresh creation and explicit continuation [[dev-35](#dev-35)];
- call `code` on the code via pull request path [[dev-2](#dev-2)], or `decide` and then `code` on the decide then code via pull request path [[dev-3](#dev-3)] [[dev-4](#dev-4)], with the planned delivery scope [[dev-37](#dev-37)];
- when DECIDE ran, send the ordinary CODE request on clean success or include the exact DECIDE report on ready-with-findings success [[dev-36](#dev-36)];
- call `pr` after `code` succeeds [[dev-6](#dev-6)], with the verbatim planning note carrying the destination, the issue or request summary, branch and base revision from the result of `branch` and the last `code`-owned commit and final evaluated revision from the result of `code` [[dev-26](#dev-26)];
- send the ordinary PR request with the same delivery scope and only the clean CODE review evidence [[dev-37](#dev-37)];
- complete with the successful `pr` result [[dev-8](#dev-8)] after it proves a merge with the number, URL and local update status [[dev-35](#dev-35)].

### dev-30

When a child returns a result other than the success its path requires, a `dev` run shall start no later child and end by relaying that canonical result [[dev-9](#dev-9)], in each case:

- an authored abort or failure from `branch`, `decide`, `code`, or `pr`;
- a terminal result from `branch`, `decide`, `code`, or `pr` that lacks the facts its path requires [[dev-35](#dev-35)], including these cases:
  - a BRANCH success with blank branch or summary or unexpected fields;
  - a BRANCH, DECIDE or CODE success with invalid Git OIDs;
  - a ready-with-findings DECIDE success with unexpected fields or a blank or nontext report;
  - a ready-with-findings CODE success on either route, with or without DECIDE;
  - a CODE result outside the exact clean shape.

### dev-31

When a child call fails outside its authored result contract, a `dev` run shall park as failed and keep the control-plane error [[dev-10](#dev-10)].

### dev-32

While the request leaves the choice of path to an answer only Boss can give and Boss has answered that no repository work should follow, when Analyst concludes the discussion, a `dev` run shall:

- have Analyst ask Boss a question that resolves whether Boss wants repository work [[dev-17](#dev-17)];
- suspend on a Boss question carrying Analyst's complete response [[dev-12](#dev-12)], calling no child;
- have the session Captain present that response to Boss [[dev-13](#dev-13)];
- be resumed with Boss's answer in the same Analyst conversation, with the previous question only when that conversation must start fresh [[dev-14](#dev-14)];
- prompt Analyst again [[dev-1](#dev-1)];
- complete without a child call or repository change [[dev-11](#dev-11)], accepting discussion complete only after that Boss reply [[dev-22](#dev-22)].

### dev-33

When Analyst replies in one of these ways, a `dev` run shall accept no outcome and call no child:

- the reply claims discussion complete before any Boss reply [[dev-22](#dev-22)];
- the reply gives no affirmative support for any outcome, only the absence of a reason to choose another [[dev-20](#dev-20)].
