<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->
<!-- Retired item numbers, never to be used again: pr-5, pr-21, pr-25, pr-27, pr-28, pr-29, pr-36, pr-42, pr-60, pr-67, pr-84, pr-91, pr-124, pr-125 -->

# pr: PR

## Intent

`pr` delivers a reviewed branch into the repository default branch through a GitHub pull request: it identifies or publishes the delivery, requests eligible auto-merge, observes checks, calls `code` for supported repairs and confirms the exact merge. It ends when it supplies one of its terminal results to the caller or parks as failed.

Roles:

- Coder

## External Behavior

### pr-8

The caller shall supply the original request, including any named issue, and may also supply:

- the issue summary;
- the branch to deliver and the revision at branch entry;
- the last implementation commit and the exact evaluated repository revision;
- the intended GitHub remote repository and its default base branch;
- relevant context.

### pr-9

`pr` shall make no file edits or commits of its own [[pr-1](#pr-1)] [[pr-129](#pr-129)] [[pr-2](#pr-2)] [[pr-40](#pr-40)] [[pr-3](#pr-3)] [[pr-4](#pr-4)] [[pr-6](#pr-6)] [[pr-7](#pr-7)].

### pr-130

`pr` shall keep what the commands of the wait [[pr-2](#pr-2)], the fix publication [[pr-4](#pr-4)], the merge [[pr-6](#pr-6)] and the local update [[pr-7](#pr-7)] print out of the workflow result [[pr-18](#pr-18)].

### pr-10

When a necessary question interrupts the opening [[pr-1](#pr-1)] or the diagnosis [[pr-40](#pr-40)], `pr` shall preserve the pending request and resume the same Coder call with Boss's answer.

### pr-131

`pr` shall admit Boss jumps only to the opening [[pr-1](#pr-1)] while `<published-head>` [[pr-129](#pr-129)] is kept and no diagnosis [[pr-40](#pr-40)] has been accepted as `actionable` since the caller gave its input [[pr-8](#pr-8)], or to the diagnosis [[pr-40](#pr-40)] while the pins [[pr-41](#pr-41)], `<published-head>` and `<merge-policy>` [[pr-39](#pr-39)] of an open delivery are retained.

### pr-11

When the opening ends with `notPublished` [[pr-1](#pr-1)], `pr` shall return `notPublished` with status `not-merged`, reason `not-published` and the verbatim `coderOutput` of Coder's complete report, including the refusal or failure reason.

### pr-12

While `checksFailed` is retained with Coder's diagnosis [[pr-64](#pr-64)], when merge confirmation exits nonzero [[pr-6](#pr-6)] [[pr-100](#pr-100)], `pr` shall return `checksFailed` with status `not-merged`, reason `checks-failed`, `pullRequest`, `pullRequestUrl` [[pr-1](#pr-1)] and the verbatim diagnosis `coderOutput` [[pr-40](#pr-40)].

### pr-13

While `fixFailed` is retained [[pr-70](#pr-70)], when merge confirmation exits nonzero [[pr-6](#pr-6)] [[pr-100](#pr-100)], `pr` shall return `fixFailed` with status `not-merged`, reason `fix-failed`, `pullRequest`, `pullRequestUrl` [[pr-1](#pr-1)] and the canonical `childResult` of the `code` call [[pr-3](#pr-3)].

### pr-14

While `fixNotPublished` is retained [[pr-77](#pr-77)], when merge confirmation exits nonzero [[pr-6](#pr-6)] [[pr-100](#pr-100)], `pr` shall return `fixNotPublished` with status `not-merged`, reason `fix-not-published`, `pullRequest` and `pullRequestUrl` [[pr-1](#pr-1)].

### pr-15

While no failure is retained, when merge confirmation exits nonzero [[pr-6](#pr-6)] [[pr-100](#pr-100)], `pr` shall return `mergeUnconfirmed` with status `merge-unconfirmed`, `pullRequest` and `pullRequestUrl` [[pr-1](#pr-1)].

### pr-16

When the local update exits zero [[pr-7](#pr-7)], `pr` shall return `mergedLocalUpdated` with status `merged`, `pullRequest`, `pullRequestUrl` [[pr-1](#pr-1)] and `localDefaultUpdated` true.

### pr-17

When the local update exits nonzero [[pr-7](#pr-7)], `pr` shall return `mergedLocalNotUpdated` with status `merged`, `pullRequest`, `pullRequestUrl` [[pr-1](#pr-1)] and `localDefaultUpdated` false.

### pr-18

`pr` shall supply exactly the terminal results of [[pr-11](#pr-11)] [[pr-12](#pr-12)] [[pr-13](#pr-13)] [[pr-14](#pr-14)] [[pr-15](#pr-15)] [[pr-16](#pr-16)] [[pr-17](#pr-17)] to the caller, with `pullRequest` always the normalized string [[pr-35](#pr-35)] and no merge commit field.

### pr-19

`pr` shall keep the historical `checksFailed` shape without `coderOutput` readable [[pr-12](#pr-12)], describing that outcome as “Check diagnosis stopped delivery and the exact merge was not confirmed.”

### pr-20

When the nested `code` call fails outside its authored result contract [[pr-3](#pr-3)], `pr` shall park as failed and retain the control-plane error instead of reporting an authored outcome.

### pr-132

When the read of HEAD exits nonzero [[pr-129](#pr-129)], `pr` shall park as failed: "Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry."

### pr-133

When [[pr-1](#pr-1)] ends with `opened`, `pr` shall establish the partial delivery milestone `pr`, "PR opening reported and accepted", identified by `pullRequestUrl`.

### pr-134

When [[pr-1](#pr-1)] ends with `reportedMerged`, `pr` shall establish the partial delivery milestone `pr`, "Merge reported, awaiting confirmation", identified by `pullRequestUrl`.

### pr-135

When [[pr-4](#pr-4)] ends with `fixPublished`, `pr` shall establish the partial delivery milestone `pr`, "Repaired PR head confirmed", identified by `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `publishedHead`.

### pr-136

When [[pr-6](#pr-6)] ends with `merged`, `pr` shall establish the complete delivery milestone `pr`, "Pull request merged", identified by `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `publishedHead`.

## Internal Behavior

### pr-129

When the caller gives its input [[pr-8](#pr-8)], Captain shall run:

> commit=$(git rev-parse -q --verify 'HEAD^{commit}') ||
>   { echo 'Git can read no commit at HEAD: this work needs one.' >&2; exit 1; }
> printf %s "$commit"

Results:
- `headRead`: The command exited with status zero. Output shall include `publishedHead: <standard output>`.
- `headNotRead`: The command exited with a nonzero status.

### pr-1

When the commit is read [[pr-129](#pr-129)] or Boss jumps to the opening [[pr-131](#pr-131)] [[pr-138](#pr-138)], Captain shall relay the complete caller input [[pr-8](#pr-8)] and the commit in quotes to Coder, along with the following instruction:

> Identify the delivery on GitHub. Publish the branch and open its pull request only as needed, without changing any file or making any commit.
> Preserve HEAD, the index, and all staged, unstaged, and untracked content exactly as found.
> The candidate is the commit on the `Candidate` line. Use the attached non-default branch as the delivery branch and require its HEAD to be the candidate. Refuse a detached or default-branch checkout, or another commit at HEAD.
> Resolve the intended GitHub remote repository and default base branch. Require each supplied branch, evaluated revision, repository, and default base branch to match. Confirm any supplied branch entry revision and last implementation commit are in the candidate's ancestry, in that order when both are supplied. The proposed delivery is the full change from the merge base with the target branch through the candidate.
> On entry and after every answer or retry, read GitHub before writing. Look across open, closed and merged pull requests for this branch. Keep any number and URL already established for this attempt. Match the base repository and default branch, head repository and branch, and full candidate OID. Refuse a conflicting open destination. Never infer delivery from the branch name, a push acknowledgement, checks or the absence of an open pull request.
> If matches compete, ask Boss which delivery to use. If GitHub shows this exact delivery merged, even with the remote branch removed, report it immediately without pushing, choosing a merge method or reconstructing review evidence.
> Reuse a matching open pull request. Advance an older head only through the verified non-force publication below. If only a closed unmerged pull request or a merge at another head remains, ask Boss whether to publish a new pull request or stop. Wait without reopening, replacing or pushing. An answer authorizing replacement covers only the identified prior pull request. Look again for later work and apply every publication prerequisite.
> For new publication and acceptance of an existing open delivery, apply all of the following rules even when nothing needs pushing.
> Resolve the merge policy before pushing or opening anything. Use `merge`, `squash`, or `rebase` when Boss, the target repository, or both in agreement require that method. Check that current GitHub rules allow a required method. Use `repository` when neither source requires a method, leaving the choice to the base rules at merge time.
> Ask Boss one question before pushing or opening anything if the issue, branch, or target is unresolved, Boss and the repository require different methods, or current GitHub rules prevent a required method. Name the choice or conflict and the available alternatives.
> Before publication, verify both effective fetch and push URLs for the pinned destination use HTTPS, ssh://git@host/owner/repo, or git@host:owner/repo with the literal pinned host, no HTTPS user information and optional .git suffix. Ask Boss for a supported remote if either differs. If Boss requests a hold outside the supported merge policy or updating another PR, ask which supported delivery route Boss authorizes before pushing. Before pushing, confirm clean independent review and recorded passing verification for the full proposed delivery at the exact candidate OID, including fresh results for any verification inputs changed by review fixes. Compare the review request scope with the proposed delivery and the returned evaluated revision with the candidate. A matching revision alone cannot establish scope.
> Refuse publication before pushing if the observed checkout or destination conflicts with the supplied values, a supplied revision cannot be resolved or does not match, the review has findings, or the review or verification evidence is missing, stale, or narrower than the proposed delivery.
> Push the full candidate OID to the delivery branch ref on the confirmed remote only if it does not already carry that OID. Use an ordinary push and never force-push. Ensure the attached branch tracks that remote and ref. After any uncertain write, read GitHub again before attempting the remaining work. Do not repeat a completed write.
> Reuse the matching open pull request, or open one against the confirmed default base with `gh pr create`. Give a new pull request a title naming the change and a body summarizing the full proposed delivery, the verification the commits report, and a `Closes #N` line for an issue in the target repository or `Closes OWNER/REPO#N` for an issue in another repository on the same host.
> Read the resulting pull request on GitHub. Reapply the same identity, merge and closure rules if it changed. Wait for GitHub to show the exact head before reporting success.
> For either open or merged delivery, report the exact number and URL, repository as hostname/owner/name, both repositories and branches, full head OID, observed state and commits GitHub confirms it carries. For an open delivery include the resolved merge policy, clean review scope and verification evidence, the original IR identity and Verification obligations when applicable, and the verification record from the supplied last implementation commit.
> For a definitive rejection without matching delivery, or if publication cannot be confirmed, open nothing further and report the reason. Stop at the report. Do not wait for checks, request a merge, merge or change checkout.
>
> > Original request: <caller-input>
> > Candidate: <published-head>

Results:
- `opened`: Coder's report affirmatively supports a confirmed open delivery, new or reused, even with nothing to push, checks running, passed or failed, or merge already requested, together with the verified review, passing verification and a resolved merge policy of repository, merge, squash or rebase; the delivery facts decide, regardless of phrasing or additional work performed, and no fixed reply format is required. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch` and `mergePolicy`.
- `reportedMerged`: Coder's report affirmatively supports an exact observed merge, including one performed during this call, with no policy or review evidence required; the delivery facts decide, regardless of phrasing or additional work performed, and no fixed reply format is required. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase` and `deliveryBranch`.
- `notPublished`: Coder's complete report affirmatively supports a refusal or failure of publication and includes its reason; the delivery facts decide, regardless of phrasing or additional work performed, and no fixed reply format is required. Output shall include `coderOutput: <verbatim final text>`.

### pr-2

When an opening is accepted as `opened` [[pr-1](#pr-1)] [[pr-137](#pr-137)], a diagnosis permits another wait [[pr-40](#pr-40)] [[pr-63](#pr-63)], or a fix is published [[pr-4](#pr-4)] [[pr-78](#pr-78)], Captain shall run:

> number='<pull-request>'
> url='<pull-request-url>'
> repository='<pull-request-repository>'
> base='<pull-request-base>'
> branch='<delivery-branch>'
> head='<published-head>'
> policy='<merge-policy>'
> node -e '
> const { execFileSync, spawnSync } = require("node:child_process");
> const [number, url, repository, base, branch, head, policy] = process.argv.slice(1);
> const [host, owner, name] = repository.split("/");
> const repoUrl = "https://" + repository;
> const methods = ["MERGE", "SQUASH", "REBASE"];
> function refuse(reason) {
>   console.error("PR: " + reason);
>   process.exit(1);
> }
> if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||
>     !/^[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i.test(repository) ||
>     url !== repoUrl + "/pull/" + number || !base || !branch || base === branch ||
>     !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||
>     !["repository", "merge", "squash", "rebase"].includes(policy)) refuse("invalid delivery pins");
> for (const ref of [base, branch]) execFileSync("git", ["check-ref-format", "refs/heads/" + ref]);
> const api = ["api", "graphql", "--hostname", host];
> const query = `query ObserveChecks($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {
>   repository(owner:$owner, name:$name) {
>     url autoMergeAllowed defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
>     pullRequest(number:$number) {
>       id number url state baseRefName headRefName headRefOid headRepository { url }
>       isDraft mergeStateStatus reviewDecision isMergeQueueEnabled
>       mergeQueue { configuration { mergeMethod } }
>       mergeQueueEntry { state pullRequest { id headRefOid } }
>       autoMergeRequest { mergeMethod }
>       timelineItems(last:1, itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) {
>         nodes { __typename ... on RemovedFromMergeQueueEvent { beforeCommit { oid } } }
>       }
>       commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {
>         totalCount pageInfo { hasNextPage endCursor } nodes {
>           ... on CheckRun { name status conclusion isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }
>           ... on StatusContext { context state creator { __typename login } isRequired(pullRequestNumber:$number) }
>         }
>       } } } } }
>       baseRef {
>         refUpdateRule { requiresLinearHistory requiredStatusCheckContexts }
>         rules(first:100, after:$rulesAfter) {
>           pageInfo { hasNextPage endCursor }
>           nodes { type parameters {
>             ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }
>             ... on PullRequestParameters { allowedMergeMethods }
>             ... on MergeQueueParameters { mergeMethod }
>           } }
>         }
>       }
>     }
>   }
> }`;
> function read(field, cursor) {
>   const args = [...api, "-f", "owner=" + owner, "-f", "name=" + name, "-F", "number=" + number, "-f", "query=" + query];
>   if (field) args.push("-f", field + "=" + cursor);
>   const reply = spawnSync("gh", args, { encoding: "utf8" });
>   let result;
>   try { result = JSON.parse(reply.stdout); } catch { throw Error("GitHub read failed"); }
>   const repo = result.data?.repository;
>   const pr = repo?.pullRequest;
>   const exact = repo?.url === repoUrl && pr?.number === Number(number) && pr.url === url &&
>     pr.baseRefName === base && pr.headRepository?.url === repoUrl && pr.headRefName === branch && pr.headRefOid === head;
>   if (exact && pr.state === "MERGED") process.exit(0);
>   if (reply.status !== 0 || result.errors?.length) throw Error("GitHub read failed");
>   if (!exact || pr.state !== "OPEN" ||
>       repo.defaultBranchRef?.name !== base) refuse("no exact open delivery eligible for submission");
>   return { repo, pr };
> }
> function observe() {
>   const { repo, pr } = read();
>   const flags = [repo.mergeCommitAllowed, repo.squashMergeAllowed, repo.rebaseMergeAllowed];
>   if (!pr.id || !flags.every(flag => typeof flag === "boolean") ||
>       typeof pr.isMergeQueueEnabled !== "boolean" || typeof pr.isDraft !== "boolean" ||
>       !pr.mergeStateStatus || !pr.baseRef || !Object.hasOwn(pr.baseRef, "refUpdateRule")) refuse("base policy unavailable");
>   const commit = pr.commits?.nodes?.[0]?.commit;
>   if (commit?.oid !== head || !Object.hasOwn(commit, "statusCheckRollup")) refuse("checks for wrong or unknown revision");
>   const rollup = commit.statusCheckRollup;
>   function collect(field, connection, select) {
>     const seen = new Set();
>     const items = [];
>     for (;;) {
>       if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean") refuse("incomplete GitHub page");
>       items.push(...connection.nodes);
>       if (!connection.pageInfo.hasNextPage) return (items);
>       const cursor = connection.pageInfo.endCursor;
>       if (!cursor || seen.has(cursor)) refuse("incomplete pagination");
>       seen.add(cursor);
>       const next = read(field, cursor);
>       const other = next.pr.commits?.nodes?.[0]?.commit;
>       if (next.pr.id !== pr.id || other?.oid !== head || other.statusCheckRollup?.state !== rollup?.state ||
>           other.statusCheckRollup?.contexts.totalCount !== rollup?.contexts.totalCount ||
>           JSON.stringify(next.pr.autoMergeRequest) !== JSON.stringify(pr.autoMergeRequest) ||
>           JSON.stringify(next.pr.mergeQueueEntry) !== JSON.stringify(pr.mergeQueueEntry)) refuse("inconsistent observation");
>       connection = select(next.pr);
>     }
>   }
>   let allowed = methods.filter((method, i) => flags[i] && (policy === "repository" || policy.toUpperCase() === method));
>   const protection = pr.baseRef.refUpdateRule;
>   if (protection !== null && (typeof protection.requiresLinearHistory !== "boolean" ||
>       !Array.isArray(protection.requiredStatusCheckContexts))) refuse("branch protection unavailable");
>   const required = (protection?.requiredStatusCheckContexts ?? []).map(context => ({ context }));
>   let linear = protection?.requiresLinearHistory;
>   let opaque = false;
>   for (const rule of collect("rulesAfter", pr.baseRef.rules, p => p.baseRef.rules)) {
>     if (!rule?.type) refuse("missing base rule");
>     if (rule.type === "REQUIRED_LINEAR_HISTORY") linear = true;
>     if (rule.type === "PULL_REQUEST") {
>       const permitted = rule.parameters?.allowedMergeMethods;
>       if (!Array.isArray(permitted)) refuse("missing merge methods");
>       allowed = allowed.filter(method => permitted.includes(method));
>     }
>     if (rule.type === "MERGE_QUEUE") {
>       if (!pr.isMergeQueueEnabled) allowed = [];
>       allowed = allowed.filter(method => method === rule.parameters?.mergeMethod);
>     }
>     if (rule.type === "REQUIRED_STATUS_CHECKS") required.push(...rule.parameters.requiredStatusChecks);
>     if (["WORKFLOWS", "REQUIRED_WORKFLOW_STATUS_CHECKS", "CODE_SCANNING"].includes(rule.type)) opaque = true;
>   }
>   if (linear) allowed = allowed.filter(method => method !== "MERGE");
>   if (pr.isMergeQueueEnabled) allowed = allowed.filter(method => method === pr.mergeQueue?.configuration?.mergeMethod);
>   const entry = pr.mergeQueueEntry;
>   const auto = pr.autoMergeRequest;
>   if (entry !== null && (!pr.isMergeQueueEnabled || entry?.pullRequest?.id !== pr.id || entry.pullRequest.headRefOid !== head ||
>       !["QUEUED", "AWAITING_CHECKS", "MERGEABLE", "LOCKED"].includes(entry.state))) refuse("incompatible queue entry");
>   if (auto !== null && (!auto || (!pr.isMergeQueueEnabled && !allowed.includes(auto.mergeMethod)))) refuse("incompatible auto-merge request");
>   const pending = entry !== null || auto !== null;
>   if (pending && !allowed.length) refuse("merge policy incompatible with current acceptance");
>   const events = pr.timelineItems?.nodes;
>   if (!Array.isArray(events) || events.length > 1 || events.some(event => !event?.__typename)) refuse("acceptance history unavailable");
>   const latest = events[0];
>   if (!pending && (["AutoMergeDisabledEvent", "AutoMergeEnabledEvent", "AddedToMergeQueueEvent"].includes(latest?.__typename) ||
>       (latest?.__typename === "RemovedFromMergeQueueEvent" && (!latest.beforeCommit?.oid || latest.beforeCommit.oid === head)))) {
>     refuse("GitHub reports loss of merge acceptance");
>   }
>   return { repo, pr, method: allowed[0], pending, rollup, required, opaque, collect };
> }
> function requiredState({ rollup, required, opaque, collect, pr, pending }) {
>   const checks = rollup === null ? [] : collect("checksAfter", rollup.contexts, p => p.commits.nodes[0].commit.statusCheckRollup.contexts);
>   if (rollup && checks.length !== rollup.contexts.totalCount) refuse("incomplete check results");
>   function appId(check) {
>     if (check.checkSuite) return (check.checkSuite.app?.databaseId);
>     const login = check.creator?.login;
>     if (check.creator?.__typename !== "Bot" || typeof login !== "string" || !/^[a-z0-9-]+(?:\[bot\])?$/i.test(login)) return;
>     const slug = login.replace(/\[bot\]$/i, "");
>     const app = JSON.parse(execFileSync("gh", ["api", "--hostname", host, "apps/" + slug], { encoding: "utf8" }));
>     return (app.slug === slug ? app.id : undefined);
>   }
>   let running = false;
>   let registering = ["PENDING", "EXPECTED"].includes(rollup?.state);
>   let unknown = !pending && opaque && pr.mergeStateStatus !== "CLEAN";
>   for (const check of checks) {
>     const status = check?.state ?? (check?.status === "COMPLETED" ? check.conclusion : check?.status);
>     const active = ["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"].includes(status);
>     if (active) registering = true;
>     if (check?.isRequired === false) continue;
>     if (check?.isRequired !== true) refuse("required status unavailable");
>     if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"].includes(status)) return ("failed");
>     if (active) running = true;
>     else if (!["SUCCESS", "SKIPPED", "NEUTRAL"].includes(status)) unknown = true;
>     required = required.filter(({ context, integrationId }) =>
>       context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));
>   }
>   if (running || (registering && (unknown || required.length || (pending && opaque)))) return ("pending");
>   if (pending && unknown && !required.length) return ("pending");
>   return (unknown || required.length ? "unknown" : "passed");
> }
> const enable = `mutation EnableAutoMerge($pr:ID!, $head:GitObjectID!, $method:PullRequestMergeMethod!) {
>   enablePullRequestAutoMerge(input:{pullRequestId:$pr, expectedHeadOid: $head, mergeMethod:$method}) { pullRequest { id } }
> }`;
> let first = true;
> let accepted = false;
> let empty = 0;
> let uncertain = 0;
> let unreadable = 0;
> for (;;) {
>   let observation, required;
>   try {
>     observation = observe();
>     const { repo, pr, method, pending } = observation;
>     if (accepted && !pending) refuse("merge acceptance lost");
>     accepted = pending;
>     if (first) {
>       first = false;
>       if (method && !pending && !pr.isDraft && repo.autoMergeAllowed === true && pr.mergeStateStatus !== "DIRTY") {
>         unreadable = 0;
>         spawnSync("gh", [...api, "-f", "pr=" + pr.id, "-f", "head=" + head, "-f", "method=" + method,
>           "-f", "query=" + enable], { stdio: ["ignore", "ignore", "inherit"] });
>         continue;
>       }
>     }
>     required = requiredState(observation);
>     unreadable = 0;
>   } catch {
>     if (++unreadable === 6) refuse("GitHub evidence unavailable");
>     execFileSync("sleep", ["5"]);
>     continue;
>   }
>   const { pending, rollup, opaque } = observation;
>   if (required === "failed") refuse("required check failed");
>   const absent = rollup === null || (rollup.state === "SUCCESS" && rollup.contexts.totalCount === 0);
>   if (!pending && !absent && !["SUCCESS", "PENDING", "EXPECTED"].includes(rollup.state)) refuse("checks failed");
>   if (pending && required === "passed" && !(opaque && absent)) process.exit(0);
>   if (!pending && !absent && rollup.state === "SUCCESS" && required === "passed") process.exit(0);
>   empty = absent && (!pending || required === "passed") ? empty + 1 : 0;
>   if (empty === 6) process.exit(required === "passed" ? 0 : 1);
>   uncertain = (pending || (!absent && rollup.state === "SUCCESS")) && required === "unknown" ? uncertain + 1 : 0;
>   if (uncertain === 6) refuse("required checks not established");
>   execFileSync("sleep", ["10"]);
> }
> ' -- "$number" "$url" "$repository" "$base" "$branch" "$head" "$policy"

Results:
- `checksPassed`: The command exited with status zero.
- `checksFailed`: The command exited with a nonzero status.

### pr-40

When the check wait exits nonzero [[pr-2](#pr-2)] or Boss jumps to the diagnosis [[pr-131](#pr-131)], Captain shall relay the delivery and its repair history in quotes to Coder, along with the following instruction:

> Diagnose the check wait on the pinned pull request and published head. Preserve HEAD, the index, and the working tree.
> First check GitHub for an exact intervening merge of this delivery. If merged, report it immediately for independent confirmation without starting a repair. Otherwise check standing requests, queue entries and withdrawal history for this head. Report incompatible or lost acceptance, or acceptance still unverifiable after six consecutive failed reads in the wait, as blocked. Never repair a nonrequired failure alone while compatible acceptance stands.
> Inspect GitHub's current check results and logs for that exact commit. Confirm the open pull request number, URL, base and head repositories and branches, and the matching attached local branch and HEAD. Consult the opening verification report and prior repairs.
> Report the failing check, its repository cause, and a concrete new remedy when the evidence supports a repair on this checkout. Choose the simplest remedy that reliably fixes the cause within the original request. Compare the remedy with earlier attempts and explain what new evidence warrants trying it.
> Report pending same-head checks or a cleared transient cause only with evidence that another wait can progress. Otherwise report the blocker, including mismatched pins, unavailable evidence, an external requirement, or an exhausted remedy. Name the check when known.
>
> > Original request: <caller-input>
> > Opening verification report: <opening-report>
> > Original evaluated revision: <original-evaluated-revision>
> > Pull request: <pull-request-url>
> > Pull request number: <pull-request>
> > Repository: <pull-request-repository>
> > Base branch: <pull-request-base>
> > Delivery branch: <delivery-branch>
> > Published head: <published-head>
> > Prior repairs: <repair-history>

Results:
- `reportedMerged`: Coder reports an exact intervening merge of this delivery. Output shall include `coderOutput: <verbatim final text>`.
- `actionable`: Coder reports the failing check, its repository cause and a concrete new remedy for a repair on the matching open delivery. Output shall include `coderOutput: <verbatim final text>`.
- `waitAgain`: Coder reports pending checks or a cleared transient cause, so that another wait can progress. Output shall include `coderOutput: <verbatim final text>`.
- `blocked`: Coder reports a blocker to delivery. Output shall include `coderOutput: <verbatim final text>`.

### pr-3

When the diagnosis identifies a supported repair [[pr-40](#pr-40)] [[pr-62](#pr-62)], Captain shall call playbook `code`:

> > Original request: <caller-input>
> > Opening verification report: <opening-report>
> > Original evaluated revision: <original-evaluated-revision>
> > Pull request: <pull-request-url>
> > Pull request number: <pull-request>
> > Repository: <pull-request-repository>
> > Base branch: <pull-request-base>
> > Delivery branch: <delivery-branch>
> > Published head: <published-head>
> > Prior repairs: <repair-history>
> > Diagnosis: <diagnosis>
> > Coding request: Reconfirm the pinned pull request, attached delivery branch and published HEAD before changing files, including after suspension. Fix only the diagnosed repository cause, in the simplest reliable way within the original request. Preserve the original IR reference and Verification obligations. Require clean independent review of the full proposed delivery from the merge base with the pinned target branch through the final repaired revision. Run all original and repair verification checks at that revision, including checks whose inputs changed during review. Return the canonical clean CODE result for that revision.

### pr-4

When `code` succeeds [[pr-68](#pr-68)] following its call [[pr-3](#pr-3)], Captain shall run:

> number='<pull-request>'
> url='<pull-request-url>'
> repository='<pull-request-repository>'
> base='<pull-request-base>'
> branch='<delivery-branch>'
> prior='<published-head>'
> candidate='<reviewed-fix-head>'
> node -e '
> const { execFileSync, spawnSync } = require("node:child_process");
> const [number, url, repository, base, branch, prior, candidate] = process.argv.slice(1);
> const [host, owner, name] = repository.split("/");
> const repoUrl = "https://" + repository;
> const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
> function refuse(message) {
>   console.error("PR fix publication: " + message);
>   process.exit(1);
> }
> if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||
>     !/^[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i.test(repository) ||
>     url !== repoUrl + "/pull/" + number || !base || !branch || base === branch ||
>     !oid.test(prior) || !oid.test(candidate) || prior.length !== candidate.length || prior === candidate) {
>   refuse("invalid delivery pins or reviewed revision");
> }
> const gitOptions = { encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "/dev/null" } };
> const git = args => execFileSync("git", args, gitOptions);
> const ref = "refs/heads/" + branch;
> for (const branchRef of ["refs/heads/" + base, ref]) git(["check-ref-format", branchRef]);
> for (const commit of [prior, candidate]) {
>   if (git(["rev-parse", "--verify", commit + "^{commit}"]) !== commit + "\n") refuse("revision is not an exact commit");
> }
> git(["merge-base", "--is-ancestor", prior, candidate]);
>
> const query = `query($owner:String!, $name:String!, $number:Int!) {
>   repository(owner:$owner, name:$name) {
>     url
>     pullRequest(number:$number) {
>       number url state baseRefName headRefName headRefOid headRepository { url }
>     }
>   }
> }`;
> function pullRequestHead() {
>   const args = ["api", "graphql", "--hostname", host, "-f", "owner=" + owner, "-f", "name=" + name,
>     "-F", "number=" + number, "-f", "query=" + query];
>   const response = JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
>   const repo = response.data?.repository;
>   const pr = repo?.pullRequest;
>   if (response.errors?.length || repo?.url !== repoUrl || pr?.number !== Number(number) || pr.url !== url ||
>       pr.baseRefName !== base || pr.headRepository?.url !== repoUrl || pr.headRefName !== branch ||
>       (pr.headRefOid !== prior && pr.headRefOid !== candidate)) refuse("the pull request no longer matches the delivery pins");
>   if (pr.state === "MERGED" && pr.headRefOid === candidate) process.exit(0);
>   if (pr.state !== "OPEN") refuse("the pull request is not open at a repairable head");
>   return (pr.headRefOid);
> }
> const initialHead = pullRequestHead();
>
> function config(args) {
>   const result = spawnSync("git", ["config", "--null", ...args], gitOptions);
>   if (result.status === 1 && result.stdout === "" && result.stderr === "") return [];
>   if (result.status !== 0 || !result.stdout.endsWith("\0")) refuse("could not read Git configuration");
>   return (result.stdout.slice(0, -1).split("\0"));
> }
> function pushUrls(args, remote) {
>   const prefix = remote + "\t";
>   const suffix = " (push)";
>   return git([...args, "remote", "-v"]).split("\n")
>     .filter(line => line.startsWith(prefix) && line.endsWith(suffix))
>     .map(line => line.slice(prefix.length, -suffix.length));
> }
> const upstreams = config(["--get-all", "branch." + branch + ".remote"]);
> if (upstreams.length > 1 || upstreams[0] === "") refuse("ambiguous delivery branch remote");
> const upstream = upstreams[0];
> const remote = "playbook-fix-" + process.pid;
> if (config(["--get-regexp", "^remote\\." + remote + "\\."]).length) refuse("temporary remote name is already configured");
> const fallback = ["-c", "remote." + remote + ".url=" + repoUrl + ".git"];
> const named = git(["remote"]).trimEnd().split("\n");
> const targets = upstream && !named.includes(upstream) ? [upstream] :
>   upstream ? pushUrls([], upstream) : pushUrls(fallback, remote);
> const sshPath = host + "/" + owner + "/" + name;
> const scpPath = "git@" + host + ":" + owner + "/" + name;
> const target = targets[0];
> if (targets.length !== 1 ||
>     ![repoUrl, "ssh://git@" + sshPath, scpPath].some(path => target.toLowerCase() === path.toLowerCase() || target.toLowerCase() === path.toLowerCase() + ".git")) {
>   refuse("Git push does not resolve to exactly one URL for the pinned repository");
> }
>
> const transport = ["-c", "remote." + remote + ".url=" + target, "-c", "remote." + remote + ".pushurl=" + target];
> if (target.startsWith("https://")) transport.push("-c", "http." + target + ".followRedirects=false");
> const effective = pushUrls(transport, remote);
> if (effective.length !== 1 || effective[0] !== target ||
>     git([...transport, "ls-remote", "--get-url", "--", remote]) !== target + "\n") {
>   refuse("Git rewrites the confirmed repository URL");
> }
> function remoteHead() {
>   const result = spawnSync("git", [...transport, "ls-remote", "--exit-code", "--refs", "--", remote, ref], gitOptions);
>   if (result.status !== 0) {
>     pullRequestHead();
>     refuse("the remote ref is unavailable");
>   }
>   const row = result.stdout;
>   if (row === prior + "\t" + ref + "\n") return (prior);
>   if (row === candidate + "\t" + ref + "\n") return (candidate);
>   refuse("the remote head ref is ambiguous or has moved");
> }
> const initialRemoteHead = remoteHead();
> if (initialHead === candidate) {
>   if (initialRemoteHead !== candidate) refuse("the pull request and remote head ref disagree");
>   process.exit(0);
> }
> if (initialRemoteHead === prior) {
>   if (git(["symbolic-ref", "--quiet", "HEAD"]) !== ref + "\n" ||
>       git(["rev-parse", "--verify", "HEAD"]) !== candidate + "\n") refuse("checkout does not match the reviewed branch and revision");
>   const args = [...transport, "-c", "push.pushOption=", "push", "--porcelain", "--no-follow-tags",
>     "--recurse-submodules=no", "--", remote, candidate + ":" + ref];
>   const pushed = spawnSync("git", args, { ...gitOptions, stdio: ["ignore", "pipe", "inherit"] });
>   if (pushed.stdout) process.stdout.write(pushed.stdout);
>   if (pushed.status !== 0) {
>     pullRequestHead();
>     const observed = remoteHead();
>     if (/^!\t[^\t]+\t\[(?:remote )?rejected\]/m.test(pushed.stdout ?? "") || observed !== candidate) {
>       refuse("Git push was refused or its result could not be established");
>     }
>   }
> }
> for (let poll = 0; poll < 12; poll++) {
>   if (poll) execFileSync("sleep", ["5"]);
>   const head = pullRequestHead();
>   const remote = remoteHead();
>   if (remote !== candidate) refuse("the remote no longer shows the reviewed revision");
>   if (head === candidate) process.exit(0);
> }
> refuse("GitHub did not confirm the reviewed revision");
> ' -- "$number" "$url" "$repository" "$base" "$branch" "$prior" "$candidate"

Results:
- `fixPublished`: The command exited with status zero.
- `fixNotPublished`: The command exited with a nonzero status.

### pr-6

When the wait succeeds [[pr-2](#pr-2)] [[pr-86](#pr-86)], or read-only confirmation is required after an opening is accepted as `reportedMerged` [[pr-1](#pr-1)] [[pr-137](#pr-137)], after an exact merge reported at the diagnosis [[pr-40](#pr-40)] [[pr-61](#pr-61)], for a retained diagnosis failure [[pr-40](#pr-40)] [[pr-64](#pr-64)], for a retained `code` failure [[pr-3](#pr-3)] [[pr-70](#pr-70)], or for a retained fix-publication failure [[pr-4](#pr-4)] [[pr-77](#pr-77)], Captain shall run:

> number='<pull-request>'
> url='<pull-request-url>'
> repository='<pull-request-repository>'
> base='<pull-request-base>'
> branch='<delivery-branch>'
> head='<published-head>'
> action='<merge-action>'
> node -e '
> const { execFileSync, spawnSync } = require("node:child_process");
> const [number, url, repository, base, branch, head, policy] = process.argv.slice(1);
> const [host, owner, name] = repository.split("/");
> const repoUrl = "https://" + repository;
> const methods = ["MERGE", "SQUASH", "REBASE"];
> function refuse(reason) {
>   console.error("PR: " + reason);
>   process.exit(1);
> }
> if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||
>     !/^[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i.test(repository) ||
>     url !== repoUrl + "/pull/" + number || !base || !branch || base === branch ||
>     !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||
>     !["repository", "merge", "squash", "rebase", "confirm-only"].includes(policy)) refuse("invalid delivery pins");
> for (const ref of [base, branch]) execFileSync("git", ["check-ref-format", "refs/heads/" + ref]);
> const api = ["api", "graphql", "--hostname", host];
> const query = policy === "confirm-only" ? `query ObserveMerge($owner:String!, $name:String!, $number:Int!) {
>   repository(owner:$owner, name:$name) {
>     url pullRequest(number:$number) { number url state baseRefName headRefName headRefOid headRepository { url } }
>   }
> }` : `query ObserveMerge($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {
>   repository(owner:$owner, name:$name) {
>     url autoMergeAllowed defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
>     pullRequest(number:$number) {
>       id number url state baseRefName headRefName headRefOid headRepository { url }
>       isDraft mergeStateStatus reviewDecision isMergeQueueEnabled
>       mergeQueue { configuration { mergeMethod } }
>       mergeQueueEntry { state pullRequest { id headRefOid } }
>       autoMergeRequest { mergeMethod }
>       timelineItems(last:1, itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) {
>         nodes { __typename ... on RemovedFromMergeQueueEvent { beforeCommit { oid } } }
>       }
>       commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {
>         totalCount pageInfo { hasNextPage endCursor } nodes {
>           ... on CheckRun { name status conclusion isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }
>           ... on StatusContext { context state creator { __typename login } isRequired(pullRequestNumber:$number) }
>         }
>       } } } } }
>       baseRef {
>         refUpdateRule { requiresLinearHistory requiredStatusCheckContexts }
>         rules(first:100, after:$rulesAfter) {
>           pageInfo { hasNextPage endCursor }
>           nodes { type parameters {
>             ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }
>             ... on PullRequestParameters { allowedMergeMethods }
>             ... on MergeQueueParameters { mergeMethod }
>           } }
>         }
>       }
>     }
>   }
> }`;
> function read(field, cursor) {
>   const args = [...api, "-f", "owner=" + owner, "-f", "name=" + name, "-F", "number=" + number, "-f", "query=" + query];
>   if (field) args.push("-f", field + "=" + cursor);
>   const reply = spawnSync("gh", args, { encoding: "utf8" });
>   let result;
>   try { result = JSON.parse(reply.stdout); } catch { throw Error("GitHub read failed"); }
>   const repo = result.data?.repository;
>   const pr = repo?.pullRequest;
>   const exact = repo?.url === repoUrl && pr?.number === Number(number) && pr.url === url &&
>     pr.baseRefName === base && pr.headRepository?.url === repoUrl && pr.headRefName === branch && pr.headRefOid === head;
>   if (exact && pr.state === "MERGED") process.exit(0);
>   if (reply.status !== 0 || result.errors?.length) throw Error("GitHub read failed");
>   if (!exact || pr.state !== "OPEN" || policy === "confirm-only" ||
>       repo.defaultBranchRef?.name !== base) refuse("no exact open delivery eligible for submission");
>   return { repo, pr };
> }
> function observe() {
>   const { repo, pr } = read();
>   const flags = [repo.mergeCommitAllowed, repo.squashMergeAllowed, repo.rebaseMergeAllowed];
>   if (!pr.id || !flags.every(flag => typeof flag === "boolean") ||
>       typeof pr.isMergeQueueEnabled !== "boolean" || typeof pr.isDraft !== "boolean" ||
>       !pr.mergeStateStatus || !pr.baseRef || !Object.hasOwn(pr.baseRef, "refUpdateRule")) refuse("base policy unavailable");
>   const commit = pr.commits?.nodes?.[0]?.commit;
>   if (commit?.oid !== head || !Object.hasOwn(commit, "statusCheckRollup")) refuse("checks for wrong or unknown revision");
>   const rollup = commit.statusCheckRollup;
>   function collect(field, connection, select) {
>     const seen = new Set();
>     const items = [];
>     for (;;) {
>       if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean") refuse("incomplete GitHub page");
>       items.push(...connection.nodes);
>       if (!connection.pageInfo.hasNextPage) return (items);
>       const cursor = connection.pageInfo.endCursor;
>       if (!cursor || seen.has(cursor)) refuse("incomplete pagination");
>       seen.add(cursor);
>       const next = read(field, cursor);
>       const other = next.pr.commits?.nodes?.[0]?.commit;
>       if (next.pr.id !== pr.id || other?.oid !== head || other.statusCheckRollup?.state !== rollup?.state ||
>           other.statusCheckRollup?.contexts.totalCount !== rollup?.contexts.totalCount ||
>           JSON.stringify(next.pr.autoMergeRequest) !== JSON.stringify(pr.autoMergeRequest) ||
>           JSON.stringify(next.pr.mergeQueueEntry) !== JSON.stringify(pr.mergeQueueEntry)) refuse("inconsistent observation");
>       connection = select(next.pr);
>     }
>   }
>   let allowed = methods.filter((method, i) => flags[i] && (policy === "repository" || policy.toUpperCase() === method));
>   const protection = pr.baseRef.refUpdateRule;
>   if (protection !== null && (typeof protection.requiresLinearHistory !== "boolean" ||
>       !Array.isArray(protection.requiredStatusCheckContexts))) refuse("branch protection unavailable");
>   const required = (protection?.requiredStatusCheckContexts ?? []).map(context => ({ context }));
>   let linear = protection?.requiresLinearHistory;
>   let opaque = false;
>   for (const rule of collect("rulesAfter", pr.baseRef.rules, p => p.baseRef.rules)) {
>     if (!rule?.type) refuse("missing base rule");
>     if (rule.type === "REQUIRED_LINEAR_HISTORY") linear = true;
>     if (rule.type === "PULL_REQUEST") {
>       const permitted = rule.parameters?.allowedMergeMethods;
>       if (!Array.isArray(permitted)) refuse("missing merge methods");
>       allowed = allowed.filter(method => permitted.includes(method));
>     }
>     if (rule.type === "MERGE_QUEUE") {
>       if (!pr.isMergeQueueEnabled) refuse("required queue unavailable");
>       allowed = allowed.filter(method => method === rule.parameters?.mergeMethod);
>     }
>     if (rule.type === "REQUIRED_STATUS_CHECKS") required.push(...rule.parameters.requiredStatusChecks);
>     if (["WORKFLOWS", "REQUIRED_WORKFLOW_STATUS_CHECKS", "CODE_SCANNING"].includes(rule.type)) opaque = true;
>   }
>   if (linear) allowed = allowed.filter(method => method !== "MERGE");
>   if (pr.isMergeQueueEnabled) allowed = allowed.filter(method => method === pr.mergeQueue?.configuration?.mergeMethod);
>   if (!allowed.length) refuse("merge policy incompatible with current base");
>   const entry = pr.mergeQueueEntry;
>   const auto = pr.autoMergeRequest;
>   if (entry !== null && (!pr.isMergeQueueEnabled || entry?.pullRequest?.id !== pr.id || entry.pullRequest.headRefOid !== head ||
>       !["QUEUED", "AWAITING_CHECKS", "MERGEABLE", "LOCKED"].includes(entry.state))) refuse("incompatible queue entry");
>   if (auto !== null && (!auto || (!pr.isMergeQueueEnabled && !allowed.includes(auto.mergeMethod)))) refuse("incompatible auto-merge request");
>   const pending = entry !== null || auto !== null;
>   const events = pr.timelineItems?.nodes;
>   if (!Array.isArray(events) || events.length > 1 || events.some(event => !event?.__typename)) refuse("acceptance history unavailable");
>   const latest = events[0];
>   if (!pending && (["AutoMergeDisabledEvent", "AutoMergeEnabledEvent", "AddedToMergeQueueEvent"].includes(latest?.__typename) ||
>       (latest?.__typename === "RemovedFromMergeQueueEvent" && (!latest.beforeCommit?.oid || latest.beforeCommit.oid === head)))) {
>     refuse("GitHub reports loss of merge acceptance");
>   }
>   return { repo, pr, method: allowed[0], pending, rollup, required, opaque, collect };
> }
> function requiredState({ rollup, required, opaque, collect, pr }) {
>   const checks = rollup === null ? [] : collect("checksAfter", rollup.contexts, p => p.commits.nodes[0].commit.statusCheckRollup.contexts);
>   if (rollup && checks.length !== rollup.contexts.totalCount) refuse("incomplete check results");
>   function appId(check) {
>     if (check.checkSuite) return (check.checkSuite.app?.databaseId);
>     const login = check.creator?.login;
>     if (check.creator?.__typename !== "Bot" || typeof login !== "string" || !/^[a-z0-9-]+(?:\[bot\])?$/i.test(login)) return;
>     const slug = login.replace(/\[bot\]$/i, "");
>     const app = JSON.parse(execFileSync("gh", ["api", "--hostname", host, "apps/" + slug], { encoding: "utf8" }));
>     return (app.slug === slug ? app.id : undefined);
>   }
>   let running = false;
>   let unknown = opaque && pr.mergeStateStatus !== "CLEAN";
>   for (const check of checks) {
>     if (check?.isRequired === false) continue;
>     if (check?.isRequired !== true) refuse("required status unavailable");
>     const status = check.state ?? (check.status === "COMPLETED" ? check.conclusion : check.status);
>     if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"].includes(status)) return ("failed");
>     if (["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"].includes(status)) running = true;
>     else if (!["SUCCESS", "SKIPPED", "NEUTRAL"].includes(status)) unknown = true;
>     required = required.filter(({ context, integrationId }) =>
>       context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));
>   }
>   if (running) return ("pending");
>   return (unknown || required.length ? "unknown" : "passed");
> }
> const enqueue = `mutation EnqueueChecked($pr:ID!, $head:GitObjectID!) {
>   enqueuePullRequest(input:{pullRequestId:$pr, expectedHeadOid: $head}) { mergeQueueEntry { id } }
> }`;
> const merge = `mutation MergeChecked($pr:ID!, $head:GitObjectID!, $method:PullRequestMergeMethod!) {
>   mergePullRequest(input:{pullRequestId:$pr, expectedHeadOid: $head, mergeMethod:$method}) { pullRequest { id } }
> }`;
> let submitted = false;
> let accepted = false;
> let unknown = 0;
> let unreadable = 0;
> for (;;) {
>   let observation;
>   try {
>     observation = observe();
>     if (requiredState(observation) === "failed") refuse("required check failed");
>     unreadable = 0;
>   } catch {
>     if (++unreadable === 6) refuse("GitHub evidence unavailable");
>     execFileSync("sleep", ["5"]);
>     continue;
>   }
>   const { pr, method, pending } = observation;
>   if (pr.isDraft || pr.mergeStateStatus === "DIRTY") refuse("draft or conflict");
>   if (pending) {
>     accepted = true;
>     execFileSync("sleep", ["5"]);
>     continue;
>   }
>   if (accepted || submitted) refuse("merge acceptance lost or submission unconfirmed");
>   if (pr.mergeStateStatus === "UNKNOWN" && ++unknown < 6) {
>     execFileSync("sleep", ["5"]);
>     continue;
>   }
>   const eligible = ["CLEAN", "HAS_HOOKS"].includes(pr.mergeStateStatus) ||
>     (pr.isMergeQueueEnabled && ["BLOCKED", "BEHIND"].includes(pr.mergeStateStatus));
>   if (!eligible || ![null, "APPROVED"].includes(pr.reviewDecision)) refuse("merge requirements are outstanding");
>   const args = [...api, "-f", "pr=" + pr.id, "-f", "head=" + head, "-f", "query=" + (pr.isMergeQueueEnabled ? enqueue : merge)];
>   if (!pr.isMergeQueueEnabled) args.push("-f", "method=" + method);
>   submitted = true;
>   spawnSync("gh", args, { stdio: ["ignore", "ignore", "inherit"] });
> }
> ' -- "$number" "$url" "$repository" "$base" "$branch" "$head" "$action"

Results:
- `merged`: The command exited with status zero.
- `mergeRefused`: The command exited with a nonzero status.

### pr-7

When GitHub has confirmed the merge [[pr-6](#pr-6)] [[pr-99](#pr-99)], Captain shall run:

> number='<pull-request>'
> url='<pull-request-url>'
> repository='<pull-request-repository>'
> base='<pull-request-base>'
> branch='<delivery-branch>'
> head='<published-head>'
> node -e '
> const { execFileSync, spawnSync } = require("node:child_process");
> const { randomUUID } = require("node:crypto");
> const { existsSync } = require("node:fs");
> const [number, url, repository, base, branch, head] = process.argv.slice(1);
> const [host, owner, name] = repository.split("/");
> const repoUrl = "https://" + repository;
> const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
> const baseRef = "refs/heads/" + base;
> const branchRef = "refs/heads/" + branch;
> const remote = "playbook-local-update-" + randomUUID();
> const gitOptions = { encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
>   env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "/dev/null" } };
> const gitArgs = args => ["-c", "core.hooksPath=/dev/null", ...args];
> const git = (args, input) => execFileSync("git", gitArgs(args), { ...gitOptions, input });
> const gitResult = args => spawnSync("git", gitArgs(args), gitOptions);
> const fail = message => { throw new Error(message); };
> const ancestor = (older, newer) => gitResult(["merge-base", "--is-ancestor", older, newer]).status === 0;
> function github(query, ...fields) {
>   const out = execFileSync("gh", ["api", "graphql", "--hostname", host, "-f", "owner=" + owner,
>     "-f", "name=" + name, ...fields, "-f", "query=" + query], { encoding: "utf8" });
>   const response = JSON.parse(out);
>   const repo = response.data?.repository;
>   if (response.errors?.length || repo?.url !== repoUrl) fail("GitHub repository could not be verified");
>   return (repo);
> }
> function mergedCommit() {
>   const repo = github(`query($owner:String!, $name:String!, $number:Int!) {
>     repository(owner:$owner, name:$name) {
>       url defaultBranchRef { name }
>       pullRequest(number:$number) {
>         number url state baseRefName headRefName headRefOid headRepository { url } mergeCommit { oid }
>       }
>     }
>   }`, "-F", "number=" + number);
>   const pr = repo.pullRequest;
>   const merge = pr?.mergeCommit?.oid;
>   if (repo.defaultBranchRef?.name !== base || pr?.number !== Number(number) || pr.url !== url ||
>       pr.state !== "MERGED" || pr.baseRefName !== base || pr.headRefName !== branch ||
>       pr.headRepository?.url !== repoUrl || pr.headRefOid !== head || !oid.test(merge) || merge.length !== head.length) {
>     fail("GitHub did not confirm the same merged delivery and current default branch");
>   }
>   return (merge);
> }
> function config(key) {
>   const result = gitResult(["config", "--null", "--get-all", key]);
>   if (result.status === 1 && result.stdout === "" && result.stderr === "") return (undefined);
>   if (result.status !== 0 || !/^[^\0]+\0$/.test(result.stdout)) fail("ambiguous Git configuration for " + key);
>   return (result.stdout.slice(0, -1));
> }
> function transportForDefault() {
>   const tracking = config("branch." + base + ".remote") ?? config("branch." + branch + ".remote");
>   const named = git(["remote"]).trimEnd().split("\n");
>   const target = tracking && !named.includes(tracking) ? tracking : tracking ? git(["remote", "get-url", "--all", "--", tracking]).slice(0, -1)
>     : repoUrl + ".git";
>   const paths = [repoUrl, "ssh://git@" + repository, "git@" + host + ":" + owner + "/" + name];
>   if (!paths.some(path => target.toLowerCase() === path.toLowerCase() || target.toLowerCase() === path.toLowerCase() + ".git")) fail("Git fetch does not resolve to the pinned repository");
>   const transport = ["-c", "remote." + remote + ".url=" + target];
>   if (target.startsWith("https://")) transport.push("-c", "http." + target + ".followRedirects=false");
>   if (git([...transport, "ls-remote", "--get-url", "--", remote]) !== target + "\n") {
>     fail("Git rewrites the confirmed repository URL");
>   }
>   return (transport);
> }
> function directCommit(ref, allowMissing = false) {
>   if (gitResult(["symbolic-ref", "--quiet", ref]).status !== 1) fail("expected a direct branch ref");
>   if (allowMissing && gitResult(["show-ref", "--verify", "--quiet", "--", ref]).status === 1) return (undefined);
>   const commit = git(["show-ref", "--verify", "--hash", "--", ref]).trim();
>   if (!oid.test(commit) || git(["rev-parse", "--verify", commit + "^{commit}"]) !== commit + "\n") {
>     fail("could not verify a branch commit");
>   }
>   return (commit);
> }
> const worktrees = () => git(["worktree", "list", "--porcelain", "-z"]).split("\0");
> function operationInProgress() {
>   return ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-apply", "rebase-merge", "sequencer", "BISECT_START"]
>     .some(marker => existsSync(git(["rev-parse", "--path-format=absolute", "--git-path", marker]).slice(0, -1)));
> }
> function pathAndParents(path) {
>   const parts = path.replace(/\/$/, "").normalize("NFC").toLowerCase().split("/");
>   return (parts.map((_, index) => parts.slice(0, index + 1).join("/")));
> }
> function checkWork(from, localBase, target) {
>   const status = git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching",
>     "--ignore-submodules=none"]).split("\0").filter(Boolean);
>   const hidden = git(["ls-files", "-v", "-z"]).split("\0").filter(line => /^[a-zS] /.test(line));
>   const protectedPaths = [...status.map(row => pathAndParents(row.slice(3))),
>     ...hidden.map(row => pathAndParents(row.slice(2)))];
>   const protectedExact = new Set(protectedPaths.map(paths => paths.at(-1)));
>   const protectedPrefixes = new Set(protectedPaths.flat());
>   for (const [before, after] of [[from, localBase], [localBase, target]]) {
>     if (before === after) continue;
>     const changed = git(["diff-tree", "-r", "--name-only", "--no-renames", "--no-relative", "-z", before, after, "--"]);
>     for (const path of changed.split("\0").filter(Boolean)) {
>       const parents = pathAndParents(path);
>       if (protectedPrefixes.has(parents.at(-1)) || parents.some(parent => protectedExact.has(parent))) {
>         fail("a checkout or fast-forward would affect a path with local work");
>       }
>     }
>   }
> }
> function update(target) {
>   const checkout = git(["symbolic-ref", "--quiet", "HEAD"]).trim();
>   if (checkout !== baseRef && checkout !== branchRef) fail("the active checkout is unrelated to the delivery");
>   const baseUses = worktrees().filter(row => row === "branch " + baseRef).length;
>   if (baseUses !== Number(checkout === baseRef)) fail("the default branch is in use by another worktree");
>   if (operationInProgress()) fail("a Git operation is already in progress");
>   const from = directCommit(checkout);
>   const localBase = checkout === baseRef ? from : directCommit(baseRef, true);
>   const switchTip = localBase ?? target;
>   let finalTip = target;
>   if (localBase && !ancestor(localBase, target)) {
>     if (!ancestor(target, localBase)) fail("the local default branch cannot fast-forward to the fetched tip");
>     finalTip = localBase;
>   }
>   checkWork(from, switchTip, finalTip);
>   if (checkout !== baseRef) {
>     const args = ["switch", "--no-guess", "--no-overwrite-ignore", "--no-recurse-submodules"];
>     if (localBase) git([...args, "--", base]);
>     else git([...args, "--no-track", "--create", base, "--", target]);
>   }
>   if (git(["symbolic-ref", "--quiet", "HEAD"]) !== baseRef + "\n" || directCommit(baseRef) !== switchTip) {
>     fail("the default checkout changed during the update");
>   }
>   if (finalTip !== switchTip) {
>     git(["-c", "submodule.recurse=false", "-c", "branch." + base + ".mergeOptions=",
>       "merge", "--ff-only", "--no-overwrite-ignore", "--no-autostash", "--no-edit", finalTip]);
>   }
>   if (git(["symbolic-ref", "--quiet", "HEAD"]) !== baseRef + "\n" || directCommit(baseRef) !== finalTip) {
>     fail("the local default branch did not include the fetched tip");
>   }
> }
> function cleanup(transport) {
>   if (directCommit(branchRef, true) !== head) return;
>   const localBase = directCommit(baseRef);
>   if (!ancestor(head, localBase)) return;
>   const reflog = git(["reflog", "show", "--format=%H", branchRef]).trim().split("\n").filter(Boolean);
>   if (reflog.some(commit => !oid.test(commit)) ||
>       git(["rev-list", "--max-count=1", head, ...new Set(reflog), "--not", localBase]) !== "") return;
>   const remoteHead = gitResult([...transport, "ls-remote", "--exit-code", "--refs", "--", remote, branchRef]);
>   if (!(remoteHead.status === 0 && remoteHead.stdout === head + "\t" + branchRef + "\n") &&
>       !(remoteHead.status === 2 && remoteHead.stdout === "" && remoteHead.stderr === "")) return;
>   const repo = github(`query($owner:String!, $name:String!, $branch:String!) {
>     repository(owner:$owner, name:$name) {
>       url pullRequests(states:OPEN, baseRefName:$branch, first:1) { totalCount }
>     }
>   }`, "-f", "branch=" + branch);
>   if (repo.pullRequests?.totalCount !== 0) return;
>   if (worktrees().some(row => row === "branch " + branchRef || row === "detached" || row.startsWith("prunable"))) return;
>   git(["update-ref", "--stdin"], [
>     "start",
>     "option no-deref",
>     "verify " + baseRef + " " + localBase,
>     "option no-deref",
>     "delete " + branchRef + " " + head,
>     "commit",
>     "",
>   ].join("\n"));
>   // Only remove configuration for a branch that is still absent.
>   if (!directCommit(branchRef, true)) {
>     const removed = gitResult(["config", "--local", "--remove-section", "branch." + branch]);
>     if (removed.status !== 0 && !removed.stderr.includes("no such section")) fail("branch configuration cleanup failed");
>   }
> }
> if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||
>     !/^[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i.test(repository) ||
>     url !== repoUrl + "/pull/" + number || !base || !branch || base === branch || !oid.test(head)) {
>   console.error("PR local update: invalid delivery pins");
>   process.exit(1);
> }
> let updated = false;
> try {
>   for (const ref of [baseRef, branchRef]) git(["check-ref-format", ref]);
>   gitOptions.cwd = git(["rev-parse", "--show-toplevel"]).slice(0, -1);
>   const merge = mergedCommit();
>   const transport = transportForDefault();
>   const advertised = git([...transport, "ls-remote", "--exit-code", "--refs", "--", remote, baseRef]);
>   const fetched = advertised.split("\t")[0];
>   if (!oid.test(fetched) || fetched.length !== head.length || advertised !== fetched + "\t" + baseRef + "\n") {
>     fail("Git did not advertise one exact tip for the pinned default branch");
>   }
>   git([...transport, "fetch", "--no-tags", "--no-recurse-submodules", "--no-prune", "--no-prune-tags",
>     "--no-auto-maintenance", "--no-write-commit-graph", "--no-write-fetch-head", "--refmap=", "--",
>     remote, fetched]);
>   if (git(["rev-parse", "--verify", fetched + "^{commit}"]) !== fetched + "\n") fail("the fetched tip is not an exact commit");
>   if (!ancestor(merge, fetched)) fail("the fetched default branch does not contain the verified merge");
>   try {
>     update(fetched);
>     updated = true;
>   } finally {
>     try {
>       cleanup(transport);
>     } catch (error) {
>       console.error("PR branch cleanup: " + error.message);
>     }
>   }
> } catch (error) {
>   console.error("PR local update: " + error.message);
> }
> process.exit(updated ? 0 : 1);
> ' -- "$number" "$url" "$repository" "$base" "$branch" "$head"

Results:
- `localDefaultUpdated`: The command exited with status zero.
- `localDefaultNotUpdated`: The command exited with a nonzero status.

### pr-22

`pr` shall query the pinned repository and pull request directly in the check wait [[pr-2](#pr-2)] and the fix publication [[pr-4](#pr-4)].

### pr-23

When a fresh push is attempted in the fix publication [[pr-4](#pr-4)], `pr` shall also check the attached branch and reviewed HEAD, because the checkout can change while CODE is suspended [[pr-3](#pr-3)].

### pr-24

`pr` shall use the pinned GitHub pull request and the checked OID for the merge [[pr-6](#pr-6)].

### pr-26

`pr` shall allow retry of publication [[pr-4](#pr-4)] from the pins and the reviewed fix revision without requiring new evidence from a completed repair [[pr-3](#pr-3)].

### pr-123

Coder shall report one of four affirmatively supported outcomes from the opening [[pr-1](#pr-1)].

### pr-30

`pr` shall use the delivery facts of Coder's opening report [[pr-1](#pr-1)] regardless of phrasing or additional work performed, requiring no fixed reply format.

### pr-31

When delivery facts are missing from Coder's opening report [[pr-1](#pr-1)], `pr` shall seek only the missing facts on the same call, without repeating publication.

### pr-32

`pr` shall take `opened` from the opening [[pr-1](#pr-1)] to cover a confirmed open delivery, new or reused, even with nothing to push, checks running, passed or failed, or merge already requested, and to require the verified review, passing verification and resolved `mergePolicy` (`repository`, `merge`, `squash` or `rebase`).

### pr-33

`pr` shall take `reportedMerged` from the opening [[pr-1](#pr-1)] to cover an exact observed merge, including one performed during this call, requiring no policy or review evidence.

### pr-34

`pr` shall keep the following opening outcome fields exhaustive [[pr-1](#pr-1)]:

- Every authored outcome carries `coderOutput: <verbatim final text>`.
- Both `opened` and `reportedMerged` also carry `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase` and `deliveryBranch`.
- Only `opened` adds `mergePolicy`.
- The separate question outcome carries the question alone.

### pr-35

When the opening ends with `opened` or `reportedMerged` [[pr-1](#pr-1)], `pr` shall accept `pullRequest` as a JSON integer from 1 through 2,147,483,647 or an ASCII decimal digit string in that range and store the number as an unpadded decimal string for all further steps and outputs.

### pr-37

`pr` shall validate all fields before accepting either opening arm [[pr-1](#pr-1)] [[pr-35](#pr-35)], requiring nonblank strings for the URL, base, branch and verbatim `coderOutput`, and exactly three nonempty slash-separated components without whitespace for `pullRequestRepository` (hostname/owner/name), and rejecting a two-component repository even if the URL supplies a host.

### pr-38

When validation refuses an opening [[pr-37](#pr-37)], `pr` shall bind nothing and start no command [[pr-2](#pr-2)] [[pr-4](#pr-4)] [[pr-6](#pr-6)] [[pr-7](#pr-7)].

### pr-39

When the opening gives a new exact merge report [[pr-1](#pr-1)], `pr` shall retain no policy, only `opened` retaining a `<merge-policy>`.

### pr-41

`pr` shall retain `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase` and `deliveryBranch` exactly as confirmed by the opening [[pr-1](#pr-1)].

### pr-138

When Boss jumps to the opening [[pr-131](#pr-131)] [[pr-1](#pr-1)], `pr` shall keep `<published-head>` [[pr-129](#pr-129)].

### pr-140

`pr` shall read `<published-head>` anew [[pr-129](#pr-129)] only on new caller input [[pr-8](#pr-8)].

### pr-44

`pr` shall take neither opening arm [[pr-1](#pr-1)] as proof of delivery.

### pr-43

`pr` shall keep the initial `publishedHead` [[pr-129](#pr-129)] as `originalEvaluatedRevision` and the complete `coderOutput` of the opening [[pr-1](#pr-1)] as `openingReport` for every diagnosis [[pr-40](#pr-40)] and repair [[pr-3](#pr-3)], these two internal context names never appearing as result fields.

### pr-137

When an opening is accepted [[pr-1](#pr-1)] [[pr-37](#pr-37)], `pr` shall continue as the accepted opening decides:

- After an open delivery, the check wait follows [[pr-2](#pr-2)].
- After an exact merge report, read-only merge confirmation follows [[pr-6](#pr-6)].

### pr-45

`pr` shall give the wait [[pr-2](#pr-2)] exactly two outcomes decided by exit status, zero meaning `checksPassed` for passing checks, confirmed absence or the exact merge, and nonzero meaning `checksFailed` for diagnosis [[pr-40](#pr-40)].

### pr-46

When the wait [[pr-2](#pr-2)] makes its first confirmed open observation, `pr` shall request auto-merge only for an eligible non-draft at the pinned OID with a permitted method and compatible queue.

### pr-47

When the wait [[pr-2](#pr-2)] has made any attempt to request auto-merge [[pr-46](#pr-46)], `pr` shall observe again.

### pr-48

`pr` shall never submit a direct merge during a wait [[pr-2](#pr-2)] or replace or withdraw a request.

### pr-49

When an auto-merge request is refused with no standing request in the wait [[pr-2](#pr-2)], `pr` shall keep the normal check path.

### pr-50

While compatible acceptance stands in the wait [[pr-2](#pr-2)], `pr` shall diagnose a failed required check immediately [[pr-40](#pr-40)] and ignore a nonrequired failure alone.

### pr-51

While acceptance stands in the wait [[pr-2](#pr-2)], `pr` shall let only a missing named required check exhaust the six-observation registration limit.

### pr-126

While a standing request or queue entry has a workflow or code-scanning rule without a named check in the wait [[pr-2](#pr-2)], `pr` shall wait while any check runs or the rollup is pending, even if all named requirements have passed.

### pr-127

While a standing request or queue entry has a workflow or code-scanning rule without a named check and no checks appear in the wait [[pr-2](#pr-2)], `pr` shall require six consecutive observations of absence ten seconds apart with no outstanding named requirement.

### pr-52

While a standing request or queue entry has a workflow or code-scanning rule without a named check in the wait [[pr-2](#pr-2)], when required checks pass and activity stops [[pr-126](#pr-126)] or absence is established [[pr-127](#pr-127)], `pr` shall continue to merge observation [[pr-6](#pr-6)] even when mergeability is blocked, behind or unstable.

### pr-128

While compatible acceptance stands without such a rule [[pr-126](#pr-126)] in the wait [[pr-2](#pr-2)], `pr` shall continue [[pr-6](#pr-6)] as soon as the required checks pass.

### pr-53

While no acceptance stands in the wait [[pr-2](#pr-2)], `pr` shall require the full rollup.

### pr-54

While no acceptance stands and requirements are uncertain in the wait [[pr-2](#pr-2)], `pr` shall reset the registration count on running checks or a pending rollup.

### pr-55

While no acceptance stands in the wait [[pr-2](#pr-2)], when the sixth consecutive idle, inconclusive observation ten seconds apart is made, `pr` shall diagnose [[pr-40](#pr-40)].

### pr-56

When an observation is unreadable in the wait [[pr-2](#pr-2)], `pr` shall retry every five seconds without submitting.

### pr-57

When an observation is readable in the wait [[pr-2](#pr-2)], `pr` shall reset the failure count [[pr-56](#pr-56)].

### pr-58

When the wait [[pr-2](#pr-2)] meets the sixth consecutive read failure [[pr-56](#pr-56)], `pr` shall diagnose [[pr-40](#pr-40)].

### pr-59

While no acceptance stands in the wait [[pr-2](#pr-2)], `pr` shall require six observations and no outstanding requirement to establish absence.

### pr-61

When the diagnosis ends with `reportedMerged` [[pr-40](#pr-40)], `pr` shall go directly to read-only merge confirmation [[pr-6](#pr-6)].

### pr-62

When the diagnosis ends with `actionable` [[pr-40](#pr-40)], `pr` shall retain the complete diagnosis and its new remedy for repair [[pr-3](#pr-3)] only on the matching open delivery.

### pr-63

When the diagnosis ends with `waitAgain` for pending checks or a cleared transient cause [[pr-40](#pr-40)], `pr` shall record `waitedHead` before repeating the wait [[pr-2](#pr-2)] once per published OID.

### pr-64

When the diagnosis ends with another `waitAgain` for that OID [[pr-63](#pr-63)], even after restore, or with `blocked` [[pr-40](#pr-40)], `pr` shall retain `checksFailed` with Coder's complete diagnosis for read-only confirmation [[pr-6](#pr-6)].

### pr-65

`pr` shall carry only Coder's verbatim final text as `coderOutput` on each of the four diagnosis outcomes [[pr-40](#pr-40)].

### pr-66

`pr` shall copy the diagnosis `coderOutput` [[pr-40](#pr-40)] into the internal `diagnosis` context field for later inputs [[pr-3](#pr-3)], neither that field nor the remedy or repair history adding any output property.

### pr-122

`pr` shall take the evaluated revision with all repair commits from CODE [[pr-3](#pr-3)] [[pr-68](#pr-68)].

### pr-68

`pr` shall require a clean result of the `code` call [[pr-3](#pr-3)] to have exactly `status: "complete"`, `allReviewsPassed: true`, `lastCodeCommit` and `finalEvaluatedRevision`, both OIDs being full lowercase 40- or 64-hex strings (an invalid `lastCodeCommit` disqualifies the result even when `finalEvaluatedRevision` is valid), only such a canonical clean success authorizing fix publication [[pr-4](#pr-4)] at its verified and independently reviewed `finalEvaluatedRevision`, a strict descendant of the current published head.

### pr-69

`pr` shall distinguish clean success [[pr-68](#pr-68)], insufficient JSON or absent output, and non-JSON output such as a nonfinite score from the `code` call [[pr-3](#pr-3)], the last case being a control-plane failure with a JSON-safe error [[pr-20](#pr-20)].

### pr-70

When `code` supplies an authored abort or failure, or a terminal result that does not prove its success [[pr-68](#pr-68)], from the call [[pr-3](#pr-3)], `pr` shall retain `fixFailed` with that canonical child result for read-only confirmation [[pr-6](#pr-6)].

### pr-71

When `code` succeeds [[pr-68](#pr-68)] from the call [[pr-3](#pr-3)], `pr` shall retain its `finalEvaluatedRevision` as `reviewedFixHead` (`<reviewed-fix-head>`) for the fix publication [[pr-4](#pr-4)].

### pr-72

`pr` shall use the exact reviewed revision from `code` [[pr-68](#pr-68)] [[pr-71](#pr-71)] in the fix publication [[pr-4](#pr-4)] and require it to descend strictly from the current published revision.

### pr-73

When the fix publication [[pr-4](#pr-4)] finds a confirmed merge at the candidate OID, `pr` shall succeed immediately, even when the remote ref was deleted.

### pr-74

While no merge at the candidate OID is confirmed in the fix publication [[pr-4](#pr-4)], `pr` shall require the pinned open pull request and exact remote head ref before pushing, waiting or accepting an existing fix.

### pr-75

When the fix publication [[pr-4](#pr-4)] pushes, `pr` shall require the pinned branch checked out at the reviewed revision and send only that revision to the exact branch ref on the confirmed repository.

### pr-76

`pr` shall check an uncertain push result of the fix publication [[pr-4](#pr-4)] against the remote and poll up to twelve times, five seconds apart, for GitHub to confirm the reviewed revision on the pinned pull request and remote ref.

### pr-77

When the fix publication exits nonzero [[pr-4](#pr-4)], `pr` shall retain `fixNotPublished` for read-only confirmation [[pr-6](#pr-6)] at the last confirmed published head.

### pr-78

When the fix is published [[pr-4](#pr-4)], `pr` shall make `reviewedFixHead` [[pr-71](#pr-71)] the published head before the check wait starts again [[pr-2](#pr-2)], only confirmed fix publication updating the published head to the candidate OID.

### pr-79

`pr` shall keep the other delivery pins [[pr-41](#pr-41)], original evaluated revision [[pr-43](#pr-43)] and verification evidence through repairs [[pr-3](#pr-3)] [[pr-4](#pr-4)] and resumption.

### pr-80

`pr` shall preserve the ordered repair history across suspension [[pr-40](#pr-40)] [[pr-3](#pr-3)].

### pr-81

`pr` shall append the prior `publishedHead` [[pr-78](#pr-78)], its `diagnosis` including remedy [[pr-66](#pr-66)], and `finalEvaluatedRevision` [[pr-68](#pr-68)] to the repair history [[pr-80](#pr-80)].

### pr-82

`pr` shall serialize the repair-history array [[pr-80](#pr-80)] to a compact JSON string for the diagnosis [[pr-40](#pr-40)] and nested CODE [[pr-3](#pr-3)] inputs, including `[]` before the first repair, and bind `<repair-history>` to that string identically on resumption.

### pr-83

When any step before merge confirmation is re-entered [[pr-1](#pr-1)] [[pr-129](#pr-129)] [[pr-2](#pr-2)] [[pr-40](#pr-40)] [[pr-3](#pr-3)] [[pr-4](#pr-4)], `pr` shall immediately discard the previous `mergeAction`, `retainedFailure` and its failed `childResult` before the step starts.

### pr-85

When a step before merge confirmation is re-entered [[pr-83](#pr-83)], `pr` shall keep the current repair evidence and history [[pr-80](#pr-80)].

### pr-86

When the wait succeeds [[pr-2](#pr-2)], `pr` shall set `mergeAction` to the retained `mergePolicy` [[pr-1](#pr-1)] for merge confirmation [[pr-6](#pr-6)].

### pr-87

When a new `reportedMerged` arrives at the opening [[pr-1](#pr-1)] or at the diagnosis [[pr-40](#pr-40)], `pr` shall set `mergeAction` to `confirm-only` for merge confirmation [[pr-6](#pr-6)].

### pr-88

When a failure is newly retained [[pr-64](#pr-64)] [[pr-70](#pr-70)] [[pr-77](#pr-77)], `pr` shall set `confirm-only` with that failure and its payload for merge confirmation [[pr-6](#pr-6)], only a newly retained failure doing so.

### pr-89

`pr` shall preserve the action and any retained failure and payload across interruption and retry of merge confirmation [[pr-6](#pr-6)].

### pr-90

`pr` shall never default an absent or invalid action to submission in merge confirmation [[pr-6](#pr-6)].

### pr-92

When merge confirmation is entered or retried [[pr-6](#pr-6)], `pr` shall observe the exact delivery first.

### pr-93

When evidence is unreadable in either mode of merge confirmation [[pr-6](#pr-6)], `pr` shall retry every five seconds up to six consecutive failures.

### pr-94

While merge confirmation [[pr-6](#pr-6)] runs in confirmation alone, `pr` shall do nothing but check for the exact merge.

### pr-95

While merge confirmation [[pr-6](#pr-6)] runs in submission mode, `pr` shall honor the current default base, fixed method or first permitted repository method and required queue with the published OID as precondition.

### pr-96

While compatible acceptance stands in submission mode [[pr-6](#pr-6)], `pr` shall poll without resubmitting through pending checks, reviews, base updates and unknown mergeability.

### pr-97

When merge confirmation [[pr-6](#pr-6)] meets a blocker, including a failed required check, withdrawn acceptance or changed identity, `pr` shall stop.

### pr-98

While no acceptance stands in submission mode [[pr-6](#pr-6)], `pr` shall recheck unknown mergeability up to six observations before submission.

### pr-99

When merge confirmation exits zero [[pr-6](#pr-6)], `pr` shall take that exit alone as independent confirmation of an exact merge, superseding any retained failure and starting the local update [[pr-7](#pr-7)].

### pr-100

When merge confirmation exits nonzero [[pr-6](#pr-6)], `pr` shall take the retained failure if present [[pr-12](#pr-12)] [[pr-13](#pr-13)] [[pr-14](#pr-14)], otherwise `mergeUnconfirmed` [[pr-15](#pr-15)].

### pr-101

When merge confirmation exits nonzero [[pr-6](#pr-6)], `pr` shall leave any standing request in place.

### pr-102

`pr` shall fetch the exact commit advertised for the pinned default branch in the local update [[pr-7](#pr-7)] without writing a ref or `FETCH_HEAD`, then verify that it contains the merge confirmed by GitHub [[pr-6](#pr-6)].

### pr-103

`pr` shall check out the local default branch in the local update [[pr-7](#pr-7)], create it at the fetched tip when absent, or fast-forward it when needed, only when those operations preserve local work.

### pr-104

While the local default branch is already ahead of the fetched tip in the local update [[pr-7](#pr-7)], `pr` shall retain its commits.

### pr-105

`pr` shall remove the local delivery ref in the cleanup of the local update [[pr-7](#pr-7)] only with evidence that it is unchanged, no worktree or open pull request needs it, and its commits remain reachable from the local default branch.

### pr-106

`pr` shall leave remote branch cleanup to the repository's control [[pr-7](#pr-7)].

### pr-107

`pr` shall report by the exit status of the local update [[pr-7](#pr-7)] whether the checked-out local default branch includes the verified fetched tip, either outcome completing `pr` with the pull request number, URL, merged status and local update status [[pr-16](#pr-16)] [[pr-17](#pr-17)].

## Verification

### pr-108

While caller inputs and Coder's opening reports vary, when the caller gives its input, the run shall show the following opening cases:

- Input: after a successful read of HEAD [[pr-129](#pr-129)], the commit and the complete caller input [[pr-8](#pr-8)] reach Coder in the opening prompt [[pr-1](#pr-1)].
- No own changes: the run makes no file edit or commit of its own [[pr-9](#pr-9)].
- Report: Coder reports one of the four affirmatively supported outcomes [[pr-123](#pr-123)]; equivalent delivery facts are used whatever the phrasing or additional work, without a fixed reply format [[pr-30](#pr-30)]; missing facts are sought on the same call without repeating publication [[pr-31](#pr-31)].
- Open delivery: a confirmed open delivery, new or reused, is accepted only with the verified review, passing verification and a resolved merge policy [[pr-32](#pr-32)].
- Exact merge: an exact observed merge is accepted without policy or review evidence [[pr-33](#pr-33)].
- Fields: each opening outcome carries exactly its specified fields [[pr-34](#pr-34)].
- Question: a necessary question is put to Boss and the same Coder call resumes with the answer [[pr-10](#pr-10)].
- Not published: the workflow returns the not-published result with Coder's complete report [[pr-11](#pr-11)].

### pr-109

While the fields of Coder's opening report vary, when the opening reports an open or merged delivery, the run shall show the following validation and retention cases:

- Number: integer and ASCII decimal-string numbers at the limits of the allowed range are stored as unpadded decimal strings [[pr-35](#pr-35)].
- Fields: blank strings, whitespace, or a repository of other than three components, a two-component repository with a host in the URL included, fail validation [[pr-37](#pr-37)]; a refusal binds nothing and starts no command [[pr-38](#pr-38)].
- Policy: no policy is retained for a new exact merge report [[pr-39](#pr-39)].
- Pins: URL, repository, base and delivery branch are retained exactly as confirmed [[pr-41](#pr-41)].
- Context: diagnosis and repair receive the initial published head and the opening report under their internal names, which appear in no result [[pr-43](#pr-43)].
- Proof: neither opening arm ends the run as delivered [[pr-44](#pr-44)].

### pr-139

While the caller has supplied its input [[pr-8](#pr-8)], when the read of HEAD [[pr-129](#pr-129)] completes, the run shall show the following cases:

- Success: Coder receives the opening prompt with the caller input and the commit [[pr-1](#pr-1)].
- Open delivery: acceptance establishes the partial milestone "PR opening reported and accepted" identified only by the pull request URL [[pr-133](#pr-133)] and leads directly to the check wait [[pr-137](#pr-137)] [[pr-2](#pr-2)].
- Exact merge report: acceptance establishes the partial milestone "Merge reported, awaiting confirmation" identified only by the pull request URL [[pr-134](#pr-134)] and leads directly to read-only merge confirmation [[pr-137](#pr-137)] [[pr-6](#pr-6)].
- Refusal: after a nonzero exit the run parks as failed with the specified report [[pr-132](#pr-132)].

### pr-110

While a command step is due, when its command runs, the run shall show the following command cases:

- Commands: the read of HEAD [[pr-129](#pr-129)], the check wait [[pr-2](#pr-2)], the fix publication [[pr-4](#pr-4)], the merge confirmation [[pr-6](#pr-6)] and the local update [[pr-7](#pr-7)] each run their command.
- Destination: the wait and the fix publication query the pinned repository and pull request directly [[pr-22](#pr-22)], a fresh push also checks the attached branch and reviewed HEAD [[pr-23](#pr-23)], and the merge uses the pinned pull request and the checked OID [[pr-24](#pr-24)].
- Output: what the commands of the wait, the fix publication, the merge and the local update print appears in no workflow result [[pr-130](#pr-130)].
- Retry: publication is retried from the pins and the reviewed fix revision without new evidence from a completed repair [[pr-26](#pr-26)].

### pr-111

While a confirmed open delivery is being observed, when the check wait runs, the run shall show the following request and evidence cases:

- Entry and result: the wait runs after an open delivery is accepted [[pr-1](#pr-1)], after a diagnosis that permits another wait, and after a published fix [[pr-2](#pr-2)]; zero covers passing checks, confirmed absence or the exact merge, and nonzero leads to the diagnosis prompt [[pr-45](#pr-45)] [[pr-40](#pr-40)].
- Request: only an eligible non-draft at the pinned OID with a permitted method and compatible queue has auto-merge requested on the first confirmed open observation [[pr-46](#pr-46)], and an observation follows any attempt [[pr-47](#pr-47)].
- Write bounds: a wait never submits a direct merge, nor replaces or withdraws a request [[pr-48](#pr-48)]; a refusal with no standing request keeps the normal check path [[pr-49](#pr-49)].
- Accepted delivery: a failed required check is diagnosed immediately and a nonrequired failure alone is ignored [[pr-50](#pr-50)]; only a missing named required check exhausts the six-observation registration limit [[pr-51](#pr-51)].
- Accepted delivery under a workflow or code-scanning rule without a named check: the wait goes on while any check runs or the rollup is pending, even after all named requirements pass [[pr-126](#pr-126)]; with no checks, six consecutive observations of absence ten seconds apart with no outstanding named requirement are required [[pr-127](#pr-127)]; then merge observation follows even when mergeability is blocked, behind or unstable [[pr-52](#pr-52)].
- Accepted delivery without such a rule: merge observation follows as soon as the required checks pass [[pr-128](#pr-128)].
- No acceptance: the full rollup is required [[pr-53](#pr-53)], and absence takes six observations and no outstanding requirement [[pr-59](#pr-59)].

### pr-112

While check observations are uncertain, idle or unreadable, when the check wait observes again, the run shall show the following bounded-wait cases:

- Registration: without acceptance and with uncertain requirements, running checks or a pending rollup reset the registration count [[pr-54](#pr-54)].
- Idle: without acceptance, the sixth consecutive idle, inconclusive observation ten seconds apart leads to the diagnosis prompt [[pr-55](#pr-55)] [[pr-40](#pr-40)].
- Read failure: an unreadable observation is retried every five seconds without submitting [[pr-56](#pr-56)], a readable one resets the failure count [[pr-57](#pr-57)], and the sixth consecutive read failure leads to the diagnosis prompt [[pr-58](#pr-58)] [[pr-40](#pr-40)].

### pr-113

While the check wait has exited nonzero, when Coder's diagnosis ends, the run shall show the following diagnosis cases:

- Prompt: Coder receives the diagnosis prompt [[pr-40](#pr-40)].
- Intervening merge: read-only merge confirmation follows directly [[pr-61](#pr-61)] [[pr-6](#pr-6)].
- Supported repair: the complete diagnosis and its new remedy are retained for repair only on the matching open delivery [[pr-62](#pr-62)], and the `code` call is made [[pr-3](#pr-3)].
- Another wait: for pending checks or a cleared transient cause the wait is repeated once per published OID [[pr-63](#pr-63)] [[pr-2](#pr-2)]; a further such report for that OID, even after restore, or a blocker retains the check failure with Coder's complete diagnosis for read-only confirmation [[pr-64](#pr-64)].
- Final text: each of the four outcomes carries only Coder's verbatim final text [[pr-65](#pr-65)], which later inputs receive as the diagnosis with no further output property [[pr-66](#pr-66)].
- Question: a necessary question is put to Boss and the same diagnosis resumes with the answer [[pr-10](#pr-10)].

### pr-114

While a diagnosis supports a repair, when the `code` call returns, the run shall show the following child-result cases:

- Clean success: exactly the complete status, passed reviews and two full lowercase OIDs, at a verified and independently reviewed strict descendant of the published head, authorize fix publication [[pr-68](#pr-68)] [[pr-4](#pr-4)]; CODE supplies the evaluated revision with all repair commits [[pr-122](#pr-122)], which is retained as the reviewed fix head for publication [[pr-71](#pr-71)].
- Invalid last commit: an invalid last commit with a valid evaluated revision is not a clean success [[pr-68](#pr-68)].
- Insufficient JSON or absent output: the case is told apart from clean success [[pr-69](#pr-69)] and the child result is retained as the fix failure for read-only confirmation [[pr-70](#pr-70)] [[pr-6](#pr-6)].
- Authored abort or failure: the child result is retained for read-only confirmation [[pr-70](#pr-70)] and returned as the fix failure where the exact merge is not confirmed [[pr-13](#pr-13)].
- Non-JSON output: a nonfinite score is a control-plane failure with a JSON-safe error [[pr-69](#pr-69)], and the run parks as failed with that error and no authored outcome [[pr-20](#pr-20)].

### pr-115

While a reviewed repair is ready, when the fix publication runs, the run shall show the following publication cases:

- Revision: the exact reviewed revision from `code` is used and must descend strictly from the current published revision [[pr-72](#pr-72)].
- Already merged: a confirmed merge at the candidate OID succeeds immediately, even with the remote ref deleted [[pr-73](#pr-73)]; otherwise the pinned open pull request and exact remote head ref are required [[pr-74](#pr-74)].
- Push: the pinned branch must be checked out at the reviewed revision, and only that revision goes to the exact branch ref on the confirmed repository [[pr-75](#pr-75)].
- Uncertain push: the result is checked against the remote, with up to twelve polls five seconds apart [[pr-76](#pr-76)].
- Failure: a nonzero exit retains the publication failure for read-only confirmation at the last confirmed published head [[pr-77](#pr-77)], returned where the merge stays unconfirmed [[pr-14](#pr-14)].
- Success: only confirmed publication makes the reviewed fix head the published head before the check wait starts again [[pr-78](#pr-78)] [[pr-2](#pr-2)], Boss is told "Repaired PR head confirmed" as a partial delivery [[pr-135](#pr-135)], and the other pins, original evaluated revision and verification evidence are kept [[pr-79](#pr-79)].

### pr-116

While repairs have been made and the run was suspended, when the run resumes, the run shall show the following repair-history cases:

- Order: the repair history keeps its order across suspension [[pr-80](#pr-80)].
- Entry: each entry holds the prior published head, its diagnosis including remedy, and the final evaluated revision [[pr-81](#pr-81)].
- Inputs: the diagnosis and the `code` call receive the history as one compact JSON string, `[]` before the first repair, bound identically on resumption [[pr-82](#pr-82)].

### pr-117

While work before merge confirmation is interrupted or redirected, when a step is re-entered, the run shall show the following merge-context cases:

- Jump destinations: only the opening and diagnosis are available to Boss [[pr-131](#pr-131)].
- Opening: Coder receives the opening prompt [[pr-1](#pr-1)] on a jump only with a retained published head and no accepted actionable diagnosis since caller input [[pr-131](#pr-131)]. The jump keeps the same candidate [[pr-138](#pr-138)]. Only new caller input causes a fresh read [[pr-140](#pr-140)].
- Diagnosis: a jump prompts Coder [[pr-40](#pr-40)] only with the pins, published head and merge policy of an open delivery retained [[pr-131](#pr-131)].
- Re-entry: the previous merge action, retained failure and failed child result are discarded before the step starts [[pr-83](#pr-83)], and the current repair evidence and history are kept [[pr-85](#pr-85)].
- Passing wait: the retained merge policy becomes the merge action [[pr-86](#pr-86)].
- New exact merge report: the opening or the diagnosis selects confirmation alone [[pr-87](#pr-87)].
- New failure: only a newly retained failure selects confirmation alone with that failure and its payload [[pr-88](#pr-88)].

### pr-118

While merge confirmation is interrupted or retried, when it runs, the run shall show the following confirmation-input cases:

- Retention: the action and any retained failure and payload survive interruption and retry [[pr-89](#pr-89)].
- Action: an absent or invalid action never leads to submission [[pr-90](#pr-90)].
- Observation: the exact delivery is observed first on every entry or retry [[pr-92](#pr-92)], and unreadable evidence is retried every five seconds up to six consecutive failures [[pr-93](#pr-93)].
- Confirmation alone: nothing is done but the check for the exact merge [[pr-94](#pr-94)].

### pr-119

While submission is authorized, when merge confirmation runs, the run shall show the following merge cases:

- Submission: the current default base, the fixed method or first permitted repository method and the required queue are honored with the published OID as precondition [[pr-95](#pr-95)].
- Acceptance: compatible acceptance is polled without resubmitting through pending checks, reviews, base updates and unknown mergeability [[pr-96](#pr-96)].
- Blocker: a failed required check, withdrawn acceptance or changed identity stops the confirmation [[pr-97](#pr-97)].
- Unknown mergeability: without acceptance it is rechecked up to six observations before submission [[pr-98](#pr-98)].
- Standing request: it is left in place on a nonzero exit [[pr-101](#pr-101)].

### pr-120

While a failure may be retained, when the merge confirmation command exits, the run shall show the following terminal cases:

- Exact merge: a zero exit alone confirms the merge, supersedes any retained failure and starts the local update [[pr-99](#pr-99)] [[pr-7](#pr-7)], and Boss is told "Pull request merged" as the complete delivery [[pr-136](#pr-136)].
- No exact merge: a nonzero exit returns the retained failure if present, otherwise the merge-unconfirmed result [[pr-100](#pr-100)].
- Diagnosis failure: the check-failure result carries the pull request number, URL and the diagnosis final text [[pr-12](#pr-12)], and the historical shape without that text stays readable with its specified description [[pr-19](#pr-19)].
- Unconfirmed merge: with no failure retained, the merge-unconfirmed result is returned [[pr-15](#pr-15)].
- Results: the caller receives exactly the specified terminal results, with the normalized pull request string and no merge commit field [[pr-18](#pr-18)].

### pr-121

While GitHub has confirmed the exact merge, when the local update runs, the run shall show the following local-update cases:

- Fetch: the exact commit advertised for the pinned default branch is fetched without writing a ref or FETCH_HEAD and verified to contain the confirmed merge [[pr-102](#pr-102)].
- Local branch: the local default branch is checked out, created at the fetched tip when absent, or fast-forwarded when needed, only when local work is preserved [[pr-103](#pr-103)]; one already ahead of the fetched tip retains its commits [[pr-104](#pr-104)].
- Cleanup: the local delivery ref is removed only with evidence that it is unchanged, unneeded by any worktree or open pull request, and reachable from the local default branch [[pr-105](#pr-105)]; remote branch cleanup is left to the repository [[pr-106](#pr-106)].
- Updated: a zero exit completes the run with merged status and the local update status true [[pr-107](#pr-107)] [[pr-16](#pr-16)].
- Not updated: a nonzero exit completes the run with merged status and the local update status false [[pr-107](#pr-107)] [[pr-17](#pr-17)].
