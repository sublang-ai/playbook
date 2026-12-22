<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# pr: PR

## Intent

`pr` delivers a reviewed branch into the repository default branch through a GitHub pull request: it identifies or publishes the delivery, requests eligible auto-merge, observes checks, calls `code` for supported repairs and confirms the exact merge. The workflow ends with the specified terminal result, or parks as failed on a nested-call control-plane failure.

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

`pr` shall make no file edits or commits of its own throughout the opening [[pr-1](#pr-1)], check waits [[pr-2](#pr-2)] [[pr-5](#pr-5)], diagnosis [[pr-40](#pr-40)], repair call [[pr-3](#pr-3)], fix publication [[pr-4](#pr-4)], merge confirmation [[pr-6](#pr-6)] and local update [[pr-7](#pr-7)].

### pr-10

When a necessary question interrupts the opening [[pr-1](#pr-1)] or diagnosis [[pr-40](#pr-40)], `pr` shall preserve the pending request and resume the same Coder call with Boss's answer.

### pr-11

When Coder reports that publication was refused or failed without confirmed delivery [[pr-1](#pr-1)], `pr` shall return `notPublished` with status `not-merged`, reason `not-published` and verbatim `coderOutput`.

### pr-12

While the check-diagnosis failure is retained [[pr-64](#pr-64)], When read-only merge confirmation exits nonzero [[pr-6](#pr-6)], `pr` shall return `checksFailed` with status `not-merged`, reason `checks-failed`, `pullRequest`, `pullRequestUrl` and verbatim diagnosis `coderOutput`.

### pr-13

While an authored CODE failure or a terminal result that does not prove success is retained [[pr-70](#pr-70)] [[pr-68](#pr-68)] from the call [[pr-3](#pr-3)], When read-only merge confirmation exits nonzero [[pr-6](#pr-6)], `pr` shall return `fixFailed` with status `not-merged`, reason `fix-failed`, `pullRequest`, `pullRequestUrl` and canonical `childResult`.

### pr-14

While the fix-publication failure is retained [[pr-77](#pr-77)], When read-only merge confirmation exits nonzero [[pr-6](#pr-6)], `pr` shall return `fixNotPublished` with status `not-merged`, reason `fix-not-published`, `pullRequest` and `pullRequestUrl`.

### pr-15

When merge confirmation exits nonzero without a retained failure [[pr-6](#pr-6)], `pr` shall return `mergeUnconfirmed` with status `merge-unconfirmed`, `pullRequest` and `pullRequestUrl`.

### pr-16

When the local update exits zero after independently confirmed merge [[pr-7](#pr-7)], `pr` shall return `mergedLocalUpdated` with status `merged`, `pullRequest`, `pullRequestUrl` and `localDefaultUpdated` true.

### pr-17

When the local update exits nonzero after independently confirmed merge [[pr-7](#pr-7)], `pr` shall return `mergedLocalNotUpdated` with status `merged`, `pullRequest`, `pullRequestUrl` and `localDefaultUpdated` false.

### pr-18

`pr` shall supply exactly the terminal results specified in [[pr-11](#pr-11)] [[pr-12](#pr-12)] [[pr-13](#pr-13)] [[pr-14](#pr-14)] [[pr-15](#pr-15)] [[pr-16](#pr-16)] [[pr-17](#pr-17)], with `pullRequest` always the normalized string and no merge commit field.

### pr-19

`pr` shall keep the historical `checksFailed` shape without `coderOutput` readable [[pr-12](#pr-12)], describing that outcome as “Check diagnosis stopped delivery and the exact merge was not confirmed.”

### pr-20

When the nested `code` call fails outside its authored result contract [[pr-3](#pr-3)], `pr` shall park as failed and retain the control-plane error instead of reporting an authored outcome.

### pr-29

Coder shall preserve HEAD, index and worktree in every opening outcome [[pr-1](#pr-1)].

### pr-60

`pr` shall preserve HEAD, index and worktree during diagnosis [[pr-40](#pr-40)].

## Internal Behavior

### pr-1

When the caller gives its input [[pr-8](#pr-8)], Captain shall relay the complete caller input in quotes to Coder, along with the following instruction:

> Identify the delivery on GitHub. Publish the branch and open its pull request only as needed, without changing any file or making any commit.
> Preserve HEAD, the index, and all staged, unstaged, and untracked content exactly as found.
> Use the attached non-default branch and its full HEAD OID as the candidate. Refuse a detached or default-branch checkout.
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

Results:
- `opened`: Coder affirmatively confirms an open delivery, new or reused, even with nothing to push, checks running, passed or failed, or merge already requested, preserving HEAD, index and worktree; verified review, passing verification and a resolved merge policy of repository, merge, squash or rebase are required. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `publishedHead: <receipt-owned observed HEAD from the unchanged receipt>` and `mergePolicy`.
- `reportedMerged`: Coder affirmatively reports an exact observed merge, including one performed during this call, preserving HEAD, index and worktree; no policy or review evidence is required. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch` and `publishedHead: <receipt-owned observed HEAD from the unchanged receipt>`.
- `notPublished`: Coder affirmatively reports definitive rejection without matching delivery or publication that cannot be confirmed, including the refusal or failure reason and preserving HEAD, index and worktree. Output shall include `coderOutput: <verbatim final text>`.

### pr-2

When Coder reports an open pull request [[pr-1](#pr-1)] or diagnosis permits another wait [[pr-40](#pr-40)] [[pr-63](#pr-63)], Captain shall run:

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
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-policy>'

Results:
- `checksPassed`: The command exited with status zero.
- `checksFailed`: The command exited with a nonzero status.

### pr-40

When either check wait exits nonzero [[pr-2](#pr-2)] [[pr-5](#pr-5)], Captain shall relay the delivery and its repair history in quotes to Coder, along with the following instruction:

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
- `reportedMerged`: Coder reports affirmative evidence of an exact intervening merge of this delivery, preserving HEAD, index and worktree. Output shall include `coderOutput: <verbatim final text>`.
- `actionable`: Coder supports repair only on the matching open delivery with the failing check, its repository cause, a concrete new remedy and new evidence compared with earlier attempts, preserving HEAD, index and worktree. A nonrequired failure alone while compatible acceptance stands does not support repair. Output shall include `coderOutput: <verbatim final text>`.
- `waitAgain`: Coder supports pending same-head checks or a cleared transient cause with evidence that another wait can progress, preserving HEAD, index and worktree. Output shall include `coderOutput: <verbatim final text>`.
- `blocked`: Coder reports a blocker, including mismatched pins, unavailable evidence, an external requirement, an exhausted remedy, incompatible or lost acceptance, or acceptance still unverifiable after six consecutive failed reads in the wait, naming the check when known and preserving HEAD, index and worktree. A nonrequired failure alone while compatible acceptance stands does not support repair. Output shall include `coderOutput: <verbatim final text>`.

### pr-3

When diagnosis identifies a supported repair [[pr-40](#pr-40)] [[pr-62](#pr-62)], Captain shall call playbook `code`:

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

When `code` succeeds [[pr-68](#pr-68)] following its call [[pr-3](#pr-3)], publication is retried from retained pins and the reviewed fix revision [[pr-26](#pr-26)], or Boss jumps to publication with an available pinned delivery and reviewed candidate whose `reviewedFixHead` differs from `publishedHead` [[pr-124](#pr-124)], Captain shall run:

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
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<reviewed-fix-head>'

Results:
- `fixPublished`: The command exited with status zero.
- `fixNotPublished`: The command exited with a nonzero status.

### pr-5

When the fix is published [[pr-4](#pr-4)], Captain shall run:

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
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-policy>'

Results:
- `checksPassed`: The command exited with status zero.
- `checksFailed`: The command exited with a nonzero status.

### pr-6

When either wait succeeds [[pr-2](#pr-2)] [[pr-5](#pr-5)], the opening reports an exact merge [[pr-1](#pr-1)] [[pr-33](#pr-33)], diagnosis reports an exact merge [[pr-40](#pr-40)] [[pr-61](#pr-61)] or stops delivery [[pr-64](#pr-64)], `code` returns a result that does not prove success [[pr-3](#pr-3)] [[pr-70](#pr-70)], or fix publication fails [[pr-4](#pr-4)] [[pr-77](#pr-77)], Captain shall run:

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
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-action>'

Results:
- `merged`: The command exited with status zero.
- `mergeRefused`: The command exited with a nonzero status.

### pr-7

When GitHub has independently confirmed the exact merge [[pr-6](#pr-6)], Captain shall run:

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
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>'

Results:
- `localDefaultUpdated`: The command exited with status zero.
- `localDefaultNotUpdated`: The command exited with a nonzero status.

### pr-21

`pr` shall treat the check waits [[pr-2](#pr-2)] [[pr-5](#pr-5)], fix publication [[pr-4](#pr-4)], merge confirmation [[pr-6](#pr-6)] and local update [[pr-7](#pr-7)] as mechanical steps, each running one fixed command whose exit status alone decides its two outcomes, reading no conversation and producing no prose.

### pr-22

`pr` shall query the pinned repository and pull request directly on each wait [[pr-2](#pr-2)] [[pr-5](#pr-5)] and each fix publication [[pr-4](#pr-4)].

### pr-23

When a fresh push is attempted during fix publication [[pr-4](#pr-4)], `pr` shall check the attached branch and reviewed HEAD because the checkout can change while CODE is suspended [[pr-3](#pr-3)].

### pr-24

`pr` shall use the pinned GitHub pull request and checked OID for the merge [[pr-6](#pr-6)].

### pr-25

`pr` shall bind the identities used by each command [[pr-2](#pr-2)] [[pr-4](#pr-4)] [[pr-5](#pr-5)] [[pr-6](#pr-6)] [[pr-7](#pr-7)] as inert single-quoted shell literals.

### pr-26

`pr` shall allow retry of fix publication [[pr-4](#pr-4)] from the pins and reviewed fix revision without requiring new evidence from a completed repair [[pr-3](#pr-3)].

### pr-27

`pr` shall accept only nonnegative integer exit statuses consistent with the zero and nonzero exit outcomes, in that order, for both waits [[pr-2](#pr-2)] [[pr-5](#pr-5)], fix publication [[pr-4](#pr-4)], merge confirmation [[pr-6](#pr-6)] and local update [[pr-7](#pr-7)].

### pr-28

`pr` shall use each required literal in the commands [[pr-2](#pr-2)] [[pr-4](#pr-4)] [[pr-5](#pr-5)] [[pr-6](#pr-6)] [[pr-7](#pr-7)] only to select a retained target or a fixed operation already encoded in that command.

### pr-30

`pr` shall use delivery facts from the opening [[pr-1](#pr-1)] regardless of phrasing or additional work performed, without requiring a fixed reply format.

### pr-31

When opening facts are missing [[pr-1](#pr-1)], `pr` shall seek only the missing facts on the same call without repeating publication.

### pr-32

`pr` shall accept an open delivery from the opening [[pr-1](#pr-1)] only with verified review, passing verification and a resolved `mergePolicy` of `repository`, `merge`, `squash` or `rebase`, whether new or reused and even with nothing to push, checks running, passed or failed, or merge already requested.

### pr-33

When the opening reports an exact observed merge [[pr-1](#pr-1)], `pr` shall require no policy or review evidence and go straight to read-only merge confirmation [[pr-6](#pr-6)].

### pr-34

`pr` shall keep the opening outcome fields exhaustive [[pr-1](#pr-1)]:

- Every authored outcome carries `coderOutput: <verbatim final text>`.
- Both confirmed open and exact merged delivery also carry `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch` and receipt-owned `publishedHead`.
- Only confirmed open delivery adds `mergePolicy`.
- The separate necessary question carries the question alone.

### pr-35

When accepting either a confirmed open or exact merged delivery from the opening [[pr-1](#pr-1)], `pr` shall accept `pullRequest` as a JSON integer from 1 through 2,147,483,647 or an ASCII decimal digit string in that range and store the number as an unpadded decimal string for all further steps and outputs [[pr-18](#pr-18)].

### pr-36

When accepting an opening pull request number [[pr-1](#pr-1)] [[pr-35](#pr-35)], `pr` shall keep the original Judge candidate in the ledger.

### pr-37

`pr` shall validate all fields before accepting either opening delivery [[pr-1](#pr-1)], requiring nonblank strings for the URL, base, branch and verbatim `coderOutput`, exactly three nonempty slash-separated components without whitespace for `pullRequestRepository` (hostname/owner/name), and a full lowercase 40- or 64-hex receipt OID, rejecting a two-component repository even if the URL supplies a host.

### pr-38

When validation refuses an opening delivery [[pr-37](#pr-37)], `pr` shall bind nothing and start no command [[pr-2](#pr-2)] [[pr-4](#pr-4)] [[pr-5](#pr-5)] [[pr-6](#pr-6)] [[pr-7](#pr-7)].

### pr-39

When the opening provides a new exact merge report [[pr-1](#pr-1)], `pr` shall retain no policy.

### pr-41

`pr` shall retain `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase` and `deliveryBranch` exactly as confirmed by the opening [[pr-1](#pr-1)].

### pr-42

`pr` shall take `publishedHead` solely from the unchanged receipt's observed HEAD at the opening [[pr-1](#pr-1)].

### pr-43

`pr` shall keep the initial `publishedHead` from the opening [[pr-1](#pr-1)] as `originalEvaluatedRevision` and the complete `coderOutput` as `openingReport` for every diagnosis [[pr-40](#pr-40)] and repair [[pr-3](#pr-3)], with neither internal context name appearing as a result field.

### pr-44

`pr` shall treat neither opening delivery [[pr-1](#pr-1)] as proof of delivery before independent merge confirmation [[pr-6](#pr-6)].

### pr-45

`pr` shall interpret zero from either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)] as passing checks, confirmed absence or the exact merge, and nonzero as requiring diagnosis [[pr-40](#pr-40)].

### pr-46

When either check wait first confirms an open observation [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall request auto-merge only for an eligible non-draft at the pinned OID with a permitted method and compatible queue.

### pr-47

When either check wait attempts auto-merge [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall observe again after the attempt.

### pr-48

`pr` shall never submit a direct merge or replace or withdraw a request during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)].

### pr-49

When an auto-merge request is refused without a standing request in either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall keep the normal check path.

### pr-50

While compatible acceptance stands during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall diagnose a failed required check immediately and ignore a nonrequired failure alone.

### pr-51

While compatible acceptance stands during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall allow only a missing named required check to exhaust the six-observation registration limit.

### pr-52

While a standing request or queue entry has a workflow or code-scanning rule without a named check during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], when required checks pass and activity stops or absence is established [[pr-127](#pr-127)], `pr` shall continue to merge observation [[pr-6](#pr-6)] even when mergeability is blocked, behind or unstable.

### pr-53

While acceptance is absent during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall require the full rollup.

### pr-54

While acceptance is absent and requirements are uncertain during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall reset the registration count on running checks or a pending rollup.

### pr-55

While acceptance is absent during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], when the wait reaches the sixth consecutive idle, inconclusive observation ten seconds apart, `pr` shall proceed to diagnosis [[pr-40](#pr-40)].

### pr-56

When an observation is unreadable during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall retry every five seconds without submitting.

### pr-57

When an observation becomes readable during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall reset the read-failure count.

### pr-58

When either check wait reaches the sixth consecutive read failure [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall proceed to diagnosis [[pr-40](#pr-40)].

### pr-59

While acceptance is absent during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall require six observations and no outstanding requirement to establish absence.

### pr-61

When diagnosis reports an exact merge [[pr-40](#pr-40)], `pr` shall go directly to read-only merge confirmation [[pr-6](#pr-6)].

### pr-62

When diagnosis identifies an actionable repair [[pr-40](#pr-40)], `pr` shall retain the complete diagnosis and its new remedy for repair [[pr-3](#pr-3)] only on the matching open delivery.

### pr-63

When diagnosis reports pending same-head checks or a cleared transient cause with evidence that another wait can progress [[pr-40](#pr-40)], `pr` shall record `waitedHead` before repeating the first wait [[pr-2](#pr-2)] once per published OID.

### pr-64

When diagnosis requests another wait for an OID already waited again, even after restore, or reports a blocker [[pr-40](#pr-40)], `pr` shall retain `checksFailed` with Coder's complete diagnosis for read-only confirmation [[pr-6](#pr-6)].

### pr-65

`pr` shall carry only Coder's verbatim final text as `coderOutput` on each of the four diagnosis outcomes [[pr-40](#pr-40)].

### pr-66

`pr` shall copy diagnosis `coderOutput` [[pr-40](#pr-40)] into the internal `diagnosis` context field for later inputs [[pr-3](#pr-3)] [[pr-40](#pr-40)], without adding output properties for that field, the remedy or repair history.

### pr-67

`pr` shall require affirmative diagnosis evidence [[pr-40](#pr-40)]:

- Intervening merge report: an exact observed merge.
- Actionable repair: a failing check, its repository cause, a concrete new remedy and new evidence compared with earlier attempts; a nonrequired failure alone while compatible acceptance stands does not support repair.
- Pending same-head checks or a cleared transient cause: evidence that another wait can progress.
- Otherwise: a blocker, including mismatched pins, unavailable evidence, an external requirement or an exhausted remedy, with the check named when known.

### pr-68

`pr` shall require the result of the `code` call [[pr-3](#pr-3)] to prove clean success with exactly `status: "complete"`, `allReviewsPassed: true`, `lastCodeCommit` and `finalEvaluatedRevision`, both OIDs full lowercase 40- or 64-hex strings, with the verified and independently reviewed `finalEvaluatedRevision` a strict descendant of the current published head before authorizing fix publication [[pr-4](#pr-4)].

### pr-69

`pr` shall distinguish clean success under the `code` result requirement [[pr-68](#pr-68)], insufficient JSON or absent output, and non-JSON output such as a nonfinite score from the call [[pr-3](#pr-3)], treating the last case as a control-plane failure with a JSON-safe error [[pr-20](#pr-20)].

### pr-70

When `code` supplies an authored abort or failure or a terminal result that does not prove success [[pr-68](#pr-68)] from the call [[pr-3](#pr-3)], `pr` shall retain `fixFailed` with that canonical child result for read-only confirmation [[pr-6](#pr-6)].

### pr-71

When `code` supplies clean success [[pr-68](#pr-68)] from the call [[pr-3](#pr-3)], `pr` shall retain its `finalEvaluatedRevision` as `reviewedFixHead` for the `<reviewed-fix-head>` input to fix publication [[pr-4](#pr-4)], without declaring the retained name as a result field.

### pr-72

`pr` shall use the exact reviewed revision from `code` [[pr-68](#pr-68)] in fix publication [[pr-4](#pr-4)] and require it to descend strictly from the current published revision.

### pr-73

When fix publication observes a confirmed merge at the candidate OID [[pr-4](#pr-4)], `pr` shall accept publication immediately, even when the remote ref was deleted.

### pr-74

While no merge at the candidate OID is confirmed during fix publication [[pr-4](#pr-4)], `pr` shall require the pinned open pull request and exact remote head ref before pushing, waiting or accepting an existing fix.

### pr-75

When fix publication pushes [[pr-4](#pr-4)], `pr` shall require the pinned branch checked out at the reviewed revision and send only that revision to the exact branch ref on the confirmed repository.

### pr-76

When a push result is uncertain during fix publication [[pr-4](#pr-4)], `pr` shall check it against the remote and poll up to twelve times, five seconds apart, for GitHub to confirm the reviewed revision on the pinned pull request and remote ref.

### pr-77

When fix publication exits nonzero [[pr-4](#pr-4)], `pr` shall retain `fixNotPublished` for read-only confirmation [[pr-6](#pr-6)] at the last confirmed published head.

### pr-78

When fix publication is confirmed [[pr-4](#pr-4)], `pr` shall update the published head to the candidate OID, making `reviewedFixHead` the published head before the second wait [[pr-5](#pr-5)] starts; only confirmed publication updates the published head.

### pr-79

`pr` shall preserve the other delivery pins, original evaluated revision and verification evidence through repairs [[pr-3](#pr-3)] [[pr-4](#pr-4)] and resumption [[pr-10](#pr-10)].

### pr-80

`pr` shall preserve the ordered repair history across suspension of diagnosis [[pr-40](#pr-40)], repair [[pr-3](#pr-3)], publication [[pr-4](#pr-4)] and waits [[pr-2](#pr-2)] [[pr-5](#pr-5)].

### pr-81

When a fix is confirmed published [[pr-4](#pr-4)] before the second wait [[pr-5](#pr-5)], `pr` shall append the prior `publishedHead`, its `diagnosis` including remedy, and `finalEvaluatedRevision` to the ordered repair history [[pr-80](#pr-80)].

### pr-82

`pr` shall serialize the repair-history array [[pr-80](#pr-80)] to a compact JSON string for the diagnosis [[pr-40](#pr-40)] and nested CODE [[pr-3](#pr-3)] inputs, including `[]` before the first repair, and bind `<repair-history>` to that string identically on resumption.

### pr-83

When any step before merge confirmation is re-entered, including a Boss jump, `pr` shall immediately discard the previous `mergeAction`, `retainedFailure` and its failed `childResult` before the opening [[pr-1](#pr-1)], waits [[pr-2](#pr-2)] [[pr-5](#pr-5)], diagnosis [[pr-40](#pr-40)], repair [[pr-3](#pr-3)] or fix publication [[pr-4](#pr-4)] starts.

### pr-84

When a second Boss jump occurs during diagnosis [[pr-40](#pr-40)], a clean CODE repair [[pr-3](#pr-3)] [[pr-68](#pr-68)] or fix publication [[pr-4](#pr-4)], `pr` shall prevent entry to merge confirmation [[pr-6](#pr-6)] using the old action discarded under [[pr-83](#pr-83)].

### pr-85

When a pre-confirmation step is re-entered [[pr-83](#pr-83)], `pr` shall keep the current repair evidence and history [[pr-80](#pr-80)].

### pr-86

When either check wait succeeds [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall set `mergeAction` to the retained `mergePolicy` for merge confirmation [[pr-6](#pr-6)].

### pr-87

When the opening [[pr-1](#pr-1)] or diagnosis [[pr-40](#pr-40)] supplies a new exact merge report, `pr` shall set `mergeAction` to `confirm-only` for merge confirmation [[pr-6](#pr-6)].

### pr-88

When a new failure is retained after diagnosis [[pr-64](#pr-64)], CODE [[pr-70](#pr-70)] or fix publication [[pr-77](#pr-77)], `pr` shall set `mergeAction` to `confirm-only` with that failure and its payload for merge confirmation [[pr-6](#pr-6)]; only a newly retained failure sets that action with a retained failure.

### pr-89

`pr` shall preserve the merge action and any retained failure and payload across interruption and retry of merge confirmation [[pr-6](#pr-6)].

### pr-90

`pr` shall never default an absent or invalid merge action to submission during merge confirmation [[pr-6](#pr-6)].

### pr-91

`pr` shall bind only the pins and the one merge action to the merge-confirmation command [[pr-6](#pr-6)].

### pr-92

When merge confirmation is entered or retried [[pr-6](#pr-6)], `pr` shall observe the exact delivery first.

### pr-93

When evidence is unreadable in either merge-confirmation mode [[pr-6](#pr-6)], `pr` shall retry every five seconds up to six consecutive failures.

### pr-94

While confirmation alone is selected for merge confirmation [[pr-6](#pr-6)], `pr` shall do nothing but check for the exact merge.

### pr-95

While submission is selected for merge confirmation [[pr-6](#pr-6)], `pr` shall honor the current default base, fixed method or first permitted repository method and required queue with the published OID as precondition.

### pr-96

While compatible acceptance stands during merge confirmation [[pr-6](#pr-6)], `pr` shall poll without resubmitting through pending checks, reviews, base updates and unknown mergeability.

### pr-97

When merge confirmation encounters a blocker [[pr-6](#pr-6)], `pr` shall stop, including on a failed required check, withdrawn acceptance or changed identity.

### pr-98

While acceptance is absent during merge confirmation [[pr-6](#pr-6)], `pr` shall recheck unknown mergeability up to six observations before submission.

### pr-99

When merge confirmation exits zero [[pr-6](#pr-6)], `pr` shall treat that exit alone as independently confirming an exact merge, superseding any retained failure and starting the local update [[pr-7](#pr-7)].

### pr-100

When merge confirmation exits nonzero [[pr-6](#pr-6)], `pr` shall take the retained failure if present [[pr-12](#pr-12)] [[pr-13](#pr-13)] [[pr-14](#pr-14)], otherwise `mergeUnconfirmed` [[pr-15](#pr-15)].

### pr-101

`pr` shall leave any standing request in place after merge confirmation [[pr-6](#pr-6)].

### pr-102

`pr` shall fetch the exact commit advertised for the pinned default branch during local update [[pr-7](#pr-7)] without writing a ref or `FETCH_HEAD`, then verify that it contains the merge confirmed by GitHub [[pr-6](#pr-6)].

### pr-103

`pr` shall check out the local default branch during local update [[pr-7](#pr-7)], create it at the fetched tip when absent or fast-forward it when needed, only when those operations preserve local work.

### pr-104

While the local default branch is already ahead of the fetched tip during local update [[pr-7](#pr-7)], `pr` shall retain its commits.

### pr-105

`pr` shall allow local delivery-ref cleanup during local update [[pr-7](#pr-7)] only with evidence that the ref is unchanged, no worktree or open pull request needs it, and its commits remain reachable from the local default branch.

### pr-106

`pr` shall leave remote branch cleanup during local update [[pr-7](#pr-7)] under the repository's control.

### pr-107

`pr` shall use the local-update exit status [[pr-7](#pr-7)] to report whether the checked-out local default branch includes the verified fetched tip, completing with the pull request number, URL, merged status and local update status on either outcome [[pr-16](#pr-16)] [[pr-17](#pr-17)].

### pr-122

`pr` shall take the evaluated revision with all repair commits from CODE through its call [[pr-3](#pr-3)] under the clean-result requirement [[pr-68](#pr-68)].

### pr-123

`pr` shall require affirmatively supported opening outcomes [[pr-1](#pr-1)].

### pr-124

When Boss jumps to fix publication [[pr-4](#pr-4)], `pr` shall admit the jump only when the pinned delivery and reviewed candidate are available and `reviewedFixHead` differs from `publishedHead`.

### pr-125

While `reviewedFixHead` and `publishedHead` match, when Boss jumps to fix publication [[pr-4](#pr-4)], `pr` shall refuse that jump before entering publication and leave the current step unchanged.

### pr-126

While a standing request or queue entry has a workflow or code-scanning rule without a named check during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall wait while any check runs or the rollup is pending, even if all named requirements have passed.

### pr-127

While a standing request or queue entry has a workflow or code-scanning rule without a named check during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], when no checks appear, `pr` shall require six consecutive observations of absence ten seconds apart with no outstanding named requirement.

### pr-128

While compatible acceptance stands without a workflow or code-scanning rule without a named check during either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], `pr` shall continue to merge observation [[pr-6](#pr-6)] as soon as the required checks pass.

## Verification

### pr-108

While caller inputs vary, when the caller starts a run, the run shall show the opening prompt delivered to Coder and the opening input, evidence and report cases handled as follows:

- Input: required original request and any supplied issue, branch, revision, repository and context reach the opening [[pr-8](#pr-8)] [[pr-1](#pr-1)].
- Preservation: the opening produces no PR-owned edits or commits [[pr-9](#pr-9)] and preserves HEAD, index and worktree in every opening outcome [[pr-29](#pr-29)], requiring affirmative support for the outcome [[pr-123](#pr-123)].
- Phrasing: equivalent delivery facts are accepted without a fixed reply format [[pr-30](#pr-30)]; missing facts continue the same call without repeating publication [[pr-31](#pr-31)].
- Open delivery: verified review, passing verification and supported merge policy are required across new, reused, already-pushed and differing-check cases [[pr-32](#pr-32)].
- Exact merged delivery: no policy or review evidence is required and read-only confirmation follows [[pr-33](#pr-33)] [[pr-6](#pr-6)].
- Opening schema: each accepted outcome has exactly its specified fields [[pr-34](#pr-34)]; necessary question suspension resumes the same pending Coder call with Boss's answer [[pr-10](#pr-10)].
- Publication refusal or failure: the complete Coder report is returned in the specified not-published terminal shape [[pr-11](#pr-11)].

### pr-109

While opening delivery fields vary, when Coder reports an opening delivery, the run shall show the following validation and retained-identity cases:

- Number: integer and ASCII decimal-string candidates at the allowed limits normalize to unpadded decimal strings [[pr-35](#pr-35)], retaining the original Judge candidate in the ledger [[pr-36](#pr-36)].
- Fields: blank strings, whitespace or wrong repository-component counts, including two components despite a hosted URL, and invalid receipt OIDs fail validation [[pr-37](#pr-37)]; refusal binds nothing and starts no command [[pr-38](#pr-38)].
- Exact merge: no policy is retained for a new exact merge report [[pr-39](#pr-39)].
- Pins: confirmed URL, repository, base and delivery branch remain exact [[pr-41](#pr-41)]; published head comes solely from the unchanged receipt [[pr-42](#pr-42)].
- Context: diagnosis and repair use the retained initial revision and opening report without alias output fields [[pr-43](#pr-43)]; neither opening delivery proves the merge [[pr-44](#pr-44)].

### pr-110

While a mechanical step is due, when its command executes, the run shall show the following command-isolation and exit-status cases:

- Command delivery: Captain receives the exact first-wait [[pr-2](#pr-2)], publication [[pr-4](#pr-4)], second-wait [[pr-5](#pr-5)], merge-confirmation [[pr-6](#pr-6)] and local-update [[pr-7](#pr-7)] prompts.
- Isolation: one fixed command decides two outcomes by exit status, reads no conversation and produces no prose [[pr-21](#pr-21)]; identities are inert single-quoted literals [[pr-25](#pr-25)] and select only retained targets or fixed operations [[pr-28](#pr-28)].
- Exits: only nonnegative integer exit statuses consistent with the zero-first/nonzero-second outcomes are accepted [[pr-27](#pr-27)].
- Destination: waits and publication query the pinned repository and pull request [[pr-22](#pr-22)], a fresh push checks the attached branch and reviewed HEAD [[pr-23](#pr-23)], and merge uses the pinned pull request and checked OID [[pr-24](#pr-24)].
- Publication retry: retained pins and reviewed revision permit retry without new evidence from completed repair [[pr-26](#pr-26)].

### pr-111

While a confirmed open delivery is being observed, when a check wait runs, the run shall show the following request and evidence cases:

- Entry and result: the first wait prompt is delivered after the opening or a permitted repeat [[pr-2](#pr-2)] and the second after confirmed publication [[pr-5](#pr-5)]; zero covers passing checks, confirmed absence or exact merge, while nonzero delivers the diagnosis prompt [[pr-45](#pr-45)] [[pr-40](#pr-40)].
- Eligible request: only an eligible non-draft, pinned OID, permitted method and compatible queue authorize the first observed auto-merge request [[pr-46](#pr-46)]; each attempt is followed by observation [[pr-47](#pr-47)].
- Write bounds: waits never directly merge, replace or withdraw a request [[pr-48](#pr-48)]; a refused request without standing acceptance preserves the normal check path [[pr-49](#pr-49)].
- Accepted delivery: a failed required check immediately delivers the diagnosis prompt and a nonrequired failure alone is ignored [[pr-50](#pr-50)] [[pr-40](#pr-40)]; only a missing named check exhausts registration [[pr-51](#pr-51)].
- Accepted delivery with an unnamed workflow or code-scanning rule: running checks or a pending rollup keep the wait active even after named requirements pass [[pr-126](#pr-126)]; no checks require six consecutive absence observations ten seconds apart with no outstanding named requirement [[pr-127](#pr-127)]; passed required checks with stopped activity or established absence deliver the merge-observation prompt even through blocked, behind or unstable mergeability [[pr-52](#pr-52)] [[pr-6](#pr-6)].
- Accepted delivery without such a rule: passed required checks immediately deliver the merge-observation prompt [[pr-128](#pr-128)] [[pr-6](#pr-6)].
- Unaccepted delivery: the full rollup is required [[pr-53](#pr-53)] and absence needs six observations with no outstanding requirement [[pr-59](#pr-59)].

### pr-112

While check observations are uncertain, pending or unreadable, when the next observation arrives, the run shall show the following bounded-wait cases:

- Registration without acceptance: running checks or a pending rollup reset the count while requirements are uncertain [[pr-54](#pr-54)].
- Idle evidence without acceptance: the sixth consecutive idle inconclusive observation ten seconds apart delivers the diagnosis prompt [[pr-55](#pr-55)] [[pr-40](#pr-40)].
- Read failure: unreadable observations retry every five seconds without submission [[pr-56](#pr-56)]; a readable observation resets failures [[pr-57](#pr-57)]; the sixth consecutive failure delivers diagnosis [[pr-58](#pr-58)] [[pr-40](#pr-40)].

### pr-113

While either check wait has failed, when diagnosis completes, the run shall show the following diagnosis and continuation cases:

- Prompt and preservation: Coder receives the diagnosis prompt [[pr-40](#pr-40)], preserving HEAD, index and worktree [[pr-60](#pr-60)].
- Affirmative evidence: exact merge, actionable new remedy, progress-capable repeat wait and blocker reports meet their evidence requirements [[pr-67](#pr-67)].
- Intervening merge: read-only confirmation follows immediately [[pr-61](#pr-61)] [[pr-6](#pr-6)].
- Actionable repair: complete diagnosis and new remedy are retained only for the matching open delivery [[pr-62](#pr-62)] and the nested CODE request is delivered [[pr-3](#pr-3)].
- One further wait: pending same-head checks or a cleared transient cause record the head before a single repeat of the first wait [[pr-63](#pr-63)] [[pr-2](#pr-2)]; another request for that OID, including after restore, or a blocker retains check failure for confirmation [[pr-64](#pr-64)].
- Final text: all four outcomes carry only verbatim coder output [[pr-65](#pr-65)], copied to internal diagnosis without remedy or history output properties [[pr-66](#pr-66)]; a necessary question resumes the same call after Boss answers [[pr-10](#pr-10)].

### pr-114

While a diagnosis supports repository repair, when the nested CODE call completes, the run shall show the following child-result cases:

- Clean success: exactly the canonical complete status, passed reviews and two full lowercase OIDs prove success at a verified reviewed strict descendant [[pr-68](#pr-68)], with CODE supplying the evaluated revision with all repair commits [[pr-122](#pr-122)] and the final evaluated revision retained as the publication input without an alias result field [[pr-71](#pr-71)]; Captain receives the publication prompt [[pr-4](#pr-4)].
- Invalid last commit: a valid evaluated revision with an invalid last implementation commit does not prove clean success [[pr-68](#pr-68)].
- Insufficient JSON or absent output: the case is distinguished from clean success [[pr-69](#pr-69)] and retains the canonical failed child result for read-only confirmation [[pr-70](#pr-70)] [[pr-6](#pr-6)].
- Authored abort or failure: the canonical child result is retained for confirmation [[pr-70](#pr-70)] and returned if exact merge is not confirmed [[pr-13](#pr-13)].
- Non-JSON result: a nonfinite score is distinguished and preserved as a JSON-safe control-plane error [[pr-69](#pr-69)]; a failure outside the authored contract parks the run without authored terminal output [[pr-20](#pr-20)].

### pr-115

While a reviewed repair is ready for publication, when fix publication executes, the run shall show the following publication cases:

- Revision: publication uses the exact reviewed strict descendant [[pr-72](#pr-72)].
- Already merged: an exact candidate merge succeeds even after remote-ref deletion [[pr-73](#pr-73)]; otherwise the pinned open pull request and exact remote head ref are required [[pr-74](#pr-74)].
- Push: attached pinned branch at the reviewed revision sends only that revision to the exact confirmed repository ref [[pr-75](#pr-75)].
- Uncertain write: remote verification and at most twelve polls five seconds apart establish publication [[pr-76](#pr-76)].
- Publication failure: retain failure for read-only confirmation at the last confirmed head [[pr-77](#pr-77)] and return the specified publication-failure shape if merge remains unconfirmed [[pr-14](#pr-14)].
- Publication success: only confirmed publication updates the published head before the second-wait prompt is delivered [[pr-78](#pr-78)] [[pr-5](#pr-5)]; other pins, original evaluated revision and verification evidence survive repairs and resumption [[pr-79](#pr-79)].

### pr-116

While repairs or diagnosis are suspended, when the run resumes, the run shall show the following retained-history cases:

- Order: repair history remains ordered across suspension [[pr-80](#pr-80)].
- Append: confirmed publication appends the prior head, complete diagnosis including remedy and final evaluated revision before the second wait [[pr-81](#pr-81)].
- Inputs: diagnosis and nested CODE receive the compact JSON history, including an empty array before the first repair, with identical binding after resumption [[pr-82](#pr-82)].

### pr-117

While work is interrupted or redirected before merge confirmation, when a step is re-entered, the run shall show the following merge-context cases:

- Publication jump: available pinned delivery and reviewed candidate with differing reviewed and published OIDs permit the publication prompt [[pr-124](#pr-124)] [[pr-4](#pr-4)]; matching OIDs refuse the jump before publication and leave the current step unchanged [[pr-125](#pr-125)].
- Fresh entry: previous merge action, retained failure and failed child result are discarded before the step starts [[pr-83](#pr-83)], including Boss jumps; a second jump during diagnosis, clean repair or publication cannot reuse the old action [[pr-84](#pr-84)].
- Repair context: current repair evidence and history remain intact [[pr-85](#pr-85)].
- Passing wait: the retained merge policy becomes the merge action [[pr-86](#pr-86)].
- New exact merge: the opening or diagnosis selects confirmation alone [[pr-87](#pr-87)].
- New failure: only a newly retained failure selects confirmation alone with that failure and payload [[pr-88](#pr-88)].

### pr-118

While merge confirmation is interrupted or retried, when it executes, the run shall show the following confirmation-input cases:

- Retention: the action and retained failure payload survive confirmation interruption and retry [[pr-89](#pr-89)].
- Input authority: absent or invalid actions never default to submission [[pr-90](#pr-90)] and only the pins plus the selected action reach the command [[pr-91](#pr-91)].
- Observation: exact delivery is observed first on every entry or retry [[pr-92](#pr-92)] and unreadable evidence retries every five seconds up to six consecutive failures [[pr-93](#pr-93)].
- Confirmation alone: only the exact merge is checked [[pr-94](#pr-94)].

### pr-119

While submission is authorized or already accepted, when merge confirmation runs, the run shall show the following merge cases:

- Policy: current default base, fixed or first permitted repository method, required queue and published OID precondition govern submission [[pr-95](#pr-95)].
- Accepted request: pending checks, reviews, base updates and unknown mergeability are polled without resubmission [[pr-96](#pr-96)].
- Blocker: failed required check, withdrawn acceptance or changed identity stops confirmation [[pr-97](#pr-97)].
- Unknown mergeability without acceptance: up to six observations precede submission [[pr-98](#pr-98)].
- Standing request: remains in place after confirmation [[pr-101](#pr-101)].

### pr-120

While merge confirmation has a possible retained failure, when its command completes, the run shall show the following terminal-selection cases:

- Exact merge: zero alone independently confirms the merge, supersedes retained failure and delivers the local-update prompt [[pr-99](#pr-99)] [[pr-7](#pr-7)].
- No exact merge: nonzero selects a retained diagnosis, CODE or publication failure, otherwise merge-unconfirmed [[pr-100](#pr-100)].
- Diagnosis failure: the specified check-failure terminal shape carries the diagnosis final text [[pr-12](#pr-12)], while the historical shape without that text remains readable with the specified description [[pr-19](#pr-19)].
- Unconfirmed merge without failure: the specified merge-unconfirmed terminal shape is returned [[pr-15](#pr-15)].
- Output contract: the exhaustive terminal forms use the normalized pull request string and omit a merge commit field [[pr-18](#pr-18)].

### pr-121

While GitHub has confirmed the exact merge, when local update executes, the run shall show the following repository and completion cases:

- Fetch: the exact advertised default-branch commit is fetched without a ref or FETCH_HEAD write and verified to contain the GitHub-confirmed merge [[pr-102](#pr-102)].
- Local branch: checkout, absent-branch creation or needed fast-forward preserves local work [[pr-103](#pr-103)], and an already-ahead default branch retains its commits [[pr-104](#pr-104)].
- Cleanup: local delivery-ref removal requires unchanged identity, no worktree or open-PR need and continued commit reachability [[pr-105](#pr-105)]; the repository controls remote cleanup [[pr-106](#pr-106)].
- Updated: zero reports the checked-out local default contains the fetched tip and returns merged status with true local-update status [[pr-107](#pr-107)] [[pr-16](#pr-16)].
- Not updated: nonzero still completes with merged status and false local-update status [[pr-107](#pr-107)] [[pr-17](#pr-17)].
