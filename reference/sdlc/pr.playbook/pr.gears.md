<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# pr: PR

## Intent

`pr` delivers a reviewed branch into the repository default branch through a GitHub pull request: it identifies or publishes the delivery, requests eligible auto-merge, observes checks, calls `code` for supported repairs and confirms the exact merge. It ends with the specified terminal report or parks as failed on an out-of-contract nested-call error.

Roles:

- Coder

## External Behavior

### pr-8

The caller shall supply the original request, including any named issue, and may also supply:

- the issue summary;
- the branch to deliver and the base revision it was created from;
- the last implementation commit and the exact evaluated repository revision;
- the intended GitHub remote repository and its default base branch;
- relevant context.

### pr-9

`pr` shall make no file edits or commits of its own.

### pr-10

When the opening call [[pr-1](#pr-1)] reports `notPublished`, `pr` shall return status `not-merged`, reason `not-published`, and verbatim `coderOutput` including the refusal or failure reason.

### pr-11

While `checksFailed` is retained under [[pr-27](#pr-27)], when merge confirmation [[pr-6](#pr-6)] exits nonzero, `pr` shall return status `not-merged`, reason `checks-failed`, `pullRequest`, `pullRequestUrl`, and verbatim diagnosis `coderOutput`.

### pr-12

While `fixFailed` is retained under [[pr-29](#pr-29)], when merge confirmation [[pr-6](#pr-6)] exits nonzero, `pr` shall return status `not-merged`, reason `fix-failed`, `pullRequest`, `pullRequestUrl`, and canonical `childResult`.

### pr-13

While `fixNotPublished` is retained under [[pr-34](#pr-34)], when merge confirmation [[pr-6](#pr-6)] exits nonzero, `pr` shall return status `not-merged`, reason `fix-not-published`, `pullRequest`, and `pullRequestUrl`.

### pr-14

While no failure is retained, when merge confirmation [[pr-6](#pr-6)] exits nonzero, `pr` shall return status `merge-unconfirmed`, `pullRequest`, and `pullRequestUrl`.

### pr-15

When the local update [[pr-7](#pr-7)] completes, `pr` shall return status `merged`, `pullRequest`, `pullRequestUrl`, and `localDefaultUpdated` true for exit zero and false for nonzero exit.

### pr-16

`pr` shall supply exactly the terminal results in [[pr-10](#pr-10)], [[pr-11](#pr-11)], [[pr-12](#pr-12)], [[pr-13](#pr-13)], [[pr-14](#pr-14)], [[pr-15](#pr-15)], with `pullRequest` always the normalized string [[pr-20](#pr-20)] and no merge commit field.

### pr-17

When Boss answers a necessary question from the opening call [[pr-1](#pr-1)] or diagnosis [[pr-40](#pr-40)], `pr` shall preserve the pending request and resume that same governed Coder call with the answer.

## Internal Behavior

### pr-1

When the caller gives its input [[pr-8](#pr-8)], Captain shall prompt Coder:

> Identify the delivery on GitHub. Publish the branch and open its pull request only as needed, without changing any file or making any commit.
> Preserve HEAD, the index, and all staged, unstaged, and untracked content exactly as found.
> Use the attached non-default branch and its full HEAD OID as the candidate. Refuse a detached or default-branch checkout.
> Resolve the intended GitHub remote repository and default base branch. Require each supplied branch, evaluated revision, repository, and default base branch to match. Confirm any supplied branch-creation revision and last implementation commit are in the candidate's ancestry, in that order when both are supplied. The proposed delivery is the full change from the merge base with the target branch through the candidate.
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
- `opened`: Affirmatively supported confirmed open delivery, new or reused, even with nothing to push, checks running, passed or failed, or merge already requested; requires verified review, passing verification and resolved merge policy (repository, merge, squash or rebase). Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, and receipt-owned `publishedHead`, and `mergePolicy`.
- `reportedMerged`: Affirmatively supported exact observed merge, including one performed during this call; requires no policy or review evidence. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, and receipt-owned `publishedHead`.
- `notPublished`: Affirmatively supported definitive rejection without matching delivery or publication that cannot be confirmed, with the complete refusal or failure report. Output shall include `coderOutput: <verbatim final text>`.

### pr-2

When Coder reports an open pull request [[pr-1](#pr-1)] or a diagnosis permits another wait [[pr-40](#pr-40)] under [[pr-27](#pr-27)], Captain shall run:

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
>   let registering = ["PENDING", "EXPECTED"].includes(rollup?.state);
>   let unknown = opaque && pr.mergeStateStatus !== "CLEAN";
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
>   if (running || (registering && (unknown || required.length))) return ("pending");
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
>   const { pending, rollup } = observation;
>   if (required === "failed") refuse("required check failed");
>   const absent = rollup === null || (rollup.state === "SUCCESS" && rollup.contexts.totalCount === 0);
>   if (!pending && !absent && !["SUCCESS", "PENDING", "EXPECTED"].includes(rollup.state)) refuse("checks failed");
>   if (pending && required === "passed") process.exit(0);
>   if (!pending && !absent && rollup.state === "SUCCESS" && required === "passed") process.exit(0);
>   empty = !pending && absent ? empty + 1 : 0;
>   if (empty === 6) process.exit(required === "passed" ? 0 : 1);
>   uncertain = (pending || (!absent && rollup.state === "SUCCESS")) && required === "unknown" ? uncertain + 1 : 0;
>   if (uncertain === 6) refuse("required checks not established");
>   execFileSync("sleep", ["10"]);
> }
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-policy>'

Results:
- `checksPassed`: The command exited with status zero for passing checks, confirmed absence or the exact merge.
- `checksFailed`: The command exited with a nonzero status for diagnosis.

### pr-40

When either check wait [[pr-2](#pr-2)] or [[pr-5](#pr-5)] exits nonzero, Captain shall prompt Coder:

> Diagnose the check wait on the pinned pull request and published head. Preserve HEAD, the index, and the working tree.
> First check GitHub for an exact intervening merge of this delivery. If merged, report it immediately for independent confirmation without starting a repair. Otherwise check standing requests, queue entries and withdrawal history for this head. Report incompatible or lost acceptance, or acceptance still unverifiable after six consecutive failed reads in the wait, as blocked. Never repair a nonrequired failure alone while compatible acceptance stands.
> Inspect GitHub's current check results and logs for that exact commit. Confirm the open pull request number, URL, base and head repositories and branches, and the matching attached local branch and HEAD. Consult the opening verification report and prior repairs.
> Report the failing check, its repository cause, and a concrete new remedy when the evidence supports a repair on this checkout. Compare the remedy with earlier attempts and explain what new evidence warrants trying it.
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
- `reportedMerged`: An affirmatively supported exact intervening merge of this delivery, for independent confirmation without repair. Output shall include `coderOutput: <verbatim final text>`.
- `actionable`: Evidence supports a repair on the matching open delivery and checkout, identifying the failing check, repository cause, concrete new remedy and new evidence compared with prior attempts. A nonrequired failure alone does not support repair while compatible acceptance stands. Output shall include `coderOutput: <verbatim final text>`.
- `waitAgain`: Evidence supports progress from another wait for pending same-head checks or a cleared transient cause. Output shall include `coderOutput: <verbatim final text>`.
- `blocked`: The diagnosis identifies a blocker, including incompatible or lost acceptance, acceptance still unverifiable after six consecutive failed reads in the wait, mismatched pins, unavailable evidence, an external requirement or an exhausted remedy. Output shall include `coderOutput: <verbatim final text>`.

### pr-3

When diagnosis [[pr-40](#pr-40)] identifies a supported repair under [[pr-26](#pr-26)], Captain shall call playbook `code`:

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
> > Coding request: Reconfirm the pinned pull request, attached delivery branch and published HEAD before changing files, including after suspension. Fix only the diagnosed repository cause. Preserve the original IR reference and Verification obligations. Require clean independent review of the full proposed delivery from the merge base with the pinned target branch through the final repaired revision. Run all original and repair verification checks at that revision, including checks whose inputs changed during review. Return the canonical clean CODE result for that revision.

### pr-4

When `code` [[pr-3](#pr-3)] succeeds under [[pr-28](#pr-28)], Captain shall run:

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
- `fixPublished`: The command exited with status zero; the fix is published.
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
>   let registering = ["PENDING", "EXPECTED"].includes(rollup?.state);
>   let unknown = opaque && pr.mergeStateStatus !== "CLEAN";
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
>   if (running || (registering && (unknown || required.length))) return ("pending");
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
>   const { pending, rollup } = observation;
>   if (required === "failed") refuse("required check failed");
>   const absent = rollup === null || (rollup.state === "SUCCESS" && rollup.contexts.totalCount === 0);
>   if (!pending && !absent && !["SUCCESS", "PENDING", "EXPECTED"].includes(rollup.state)) refuse("checks failed");
>   if (pending && required === "passed") process.exit(0);
>   if (!pending && !absent && rollup.state === "SUCCESS" && required === "passed") process.exit(0);
>   empty = !pending && absent ? empty + 1 : 0;
>   if (empty === 6) process.exit(required === "passed" ? 0 : 1);
>   uncertain = (pending || (!absent && rollup.state === "SUCCESS")) && required === "unknown" ? uncertain + 1 : 0;
>   if (uncertain === 6) refuse("required checks not established");
>   execFileSync("sleep", ["10"]);
> }
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-policy>'

Results:
- `checksPassed`: The command exited with status zero for passing checks, confirmed absence or the exact merge.
- `checksFailed`: The command exited with a nonzero status for diagnosis.

### pr-6

When either wait [[pr-2](#pr-2)] or [[pr-5](#pr-5)] succeeds or read-only confirmation is required by opening [[pr-1](#pr-1)], diagnosis [[pr-40](#pr-40)] under [[pr-27](#pr-27)], CODE [[pr-3](#pr-3)] under [[pr-29](#pr-29)] or publication [[pr-4](#pr-4)] under [[pr-34](#pr-34)], Captain shall run:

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
- `merged`: The command exited with status zero, independently confirming the exact merge.
- `mergeRefused`: The command exited with a nonzero status.

### pr-7

When merge confirmation [[pr-6](#pr-6)] independently confirms the exact merge, Captain shall run:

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
- `localDefaultUpdated`: The command exited with status zero; the checked-out local default branch includes the verified fetched tip.
- `localDefaultNotUpdated`: The command exited with a nonzero status; the local default update was not confirmed.

### pr-18

`pr` shall use delivery facts regardless of phrasing or additional work performed for the affirmatively supported opening outcomes [[pr-1](#pr-1)], with no fixed reply format and seeking only missing facts on the same call without repeating publication.

### pr-19

Coder shall preserve HEAD, index and worktree for every opening outcome [[pr-1](#pr-1)] and diagnosis [[pr-40](#pr-40)].

### pr-20

When the opening call [[pr-1](#pr-1)] reports either successful outcome, `pr` shall accept `pullRequest` as a JSON integer from 1 through 2,147,483,647 or an ASCII decimal digit string in that range, keep the original Judge candidate in the ledger, and store the number as an unpadded decimal string for all further steps and outputs.

### pr-21

`pr` shall retain `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase` and `deliveryBranch` from [[pr-1](#pr-1)] exactly as confirmed.

### pr-22

`pr` shall take `publishedHead` solely from the unchanged opening receipt's observed HEAD [[pr-1](#pr-1)].

### pr-23

`pr` shall keep the initial `publishedHead` from [[pr-1](#pr-1)] as `originalEvaluatedRevision` and the complete `coderOutput` as `openingReport` for every diagnosis [[pr-40](#pr-40)] and repair [[pr-3](#pr-3)], with neither internal context name appearing as a result field.

### pr-24

`pr` shall treat neither opening success [[pr-1](#pr-1)] as proof of delivery.

### pr-25

`pr` shall send an opening `reportedMerged` [[pr-1](#pr-1)] straight to read-only merge confirmation [[pr-6](#pr-6)].

### pr-26

When diagnosis [[pr-40](#pr-40)] reports `actionable`, `pr` shall retain the complete diagnosis and its new remedy for repair [[pr-3](#pr-3)] only on the matching open delivery.

### pr-27

When diagnosis [[pr-40](#pr-40)] completes, `pr` shall follow its outcome as follows:

- For `reportedMerged`, go directly to read-only merge confirmation [[pr-6](#pr-6)].
- `waitAgain` for pending checks or a cleared transient cause: Record `waitedHead` before repeating the first wait [[pr-2](#pr-2)] once per published OID.
- Another `waitAgain` for that OID even after restore, or `blocked`: Retain `checksFailed` with Coder's complete diagnosis for read-only confirmation [[pr-6](#pr-6)].

### pr-28

`pr` shall require the result of `code` [[pr-3](#pr-3)] to be a canonical clean success with exactly the following fields for fix publication [[pr-4](#pr-4)] governed by [[pr-48](#pr-48)]:

- `status: "complete"`.
- `allReviewsPassed: true`.
- `lastCodeCommit` is a full lowercase 40- or 64-hex OID.
- `finalEvaluatedRevision` is a full lowercase 40- or 64-hex OID.

### pr-29

When `code` [[pr-3](#pr-3)] supplies an authored abort or failure, or a terminal result that does not prove its success under [[pr-28](#pr-28)], `pr` shall retain `fixFailed` with that canonical child result for read-only confirmation [[pr-6](#pr-6)].

### pr-30

When the nested `code` call [[pr-3](#pr-3)] fails outside its authored result contract under [[pr-28](#pr-28)] and [[pr-29](#pr-29)], including non-JSON output such as a nonfinite score, `pr` shall park as failed and retain the control-plane error, JSON-safe for non-JSON output, instead of reporting an authored outcome.

### pr-31

`pr` shall make the check waits [[pr-2](#pr-2)] and [[pr-5](#pr-5)], fix publication [[pr-4](#pr-4)], merge [[pr-6](#pr-6)] and local update [[pr-7](#pr-7)] mechanical steps, each running one fixed command whose exit status alone decides its two outcomes, reading no conversation and producing no prose.

### pr-32

`pr` shall query the pinned repository and pull request directly in each wait [[pr-2](#pr-2)] and [[pr-5](#pr-5)] and each fix publication [[pr-4](#pr-4)], check the attached branch and reviewed HEAD on a fresh push because the checkout can change while CODE is suspended, and use the pinned GitHub pull request and checked OID for the merge [[pr-6](#pr-6)].

### pr-33

`pr` shall bind each command's identities as inert single-quoted shell literals in [[pr-2](#pr-2)], [[pr-4](#pr-4)], [[pr-5](#pr-5)], [[pr-6](#pr-6)] and [[pr-7](#pr-7)], with each required literal selecting only a retained target or a fixed operation already encoded in that command.

### pr-34

When fix publication [[pr-4](#pr-4)] exits nonzero, `pr` shall retain `fixNotPublished` for read-only confirmation [[pr-6](#pr-6)] at the last confirmed published head.

### pr-35

When fix publication [[pr-4](#pr-4)] is confirmed, `pr` shall make `reviewedFixHead`, the candidate OID from the clean `code` result [[pr-3](#pr-3)] under [[pr-28](#pr-28)], the published head before the second wait [[pr-5](#pr-5)] starts.

### pr-36

`pr` shall preserve the other delivery pins, original evaluated revision and verification evidence through repairs [[pr-3](#pr-3)] and [[pr-4](#pr-4)] and resumption.

### pr-37

`pr` shall preserve the ordered repair history across suspension and supply it identically on resumption to diagnosis [[pr-40](#pr-40)] and nested CODE [[pr-3](#pr-3)] as follows:

- After confirmed publication [[pr-4](#pr-4)], append the prior `publishedHead`, its `diagnosis` including remedy, and `finalEvaluatedRevision` from [[pr-28](#pr-28)].
- Serialize the array to a compact JSON string, including `[]` before the first repair.
- Bind `<repair-history>` to that string.

### pr-38

`pr` shall use the same outcomes for both waits [[pr-2](#pr-2)] and [[pr-5](#pr-5)], routing a nonzero exit to Coder for diagnosis [[pr-40](#pr-40)] on the current published head.

### pr-39

`pr` shall select the merge command action and failure context for [[pr-6](#pr-6)] as follows:

- Every success of either wait [[pr-2](#pr-2)] or [[pr-5](#pr-5)], even after a Boss jump: Clear any earlier `retainedFailure` and `childResult` and set `mergeAction` to the retained `mergePolicy` from [[pr-1](#pr-1)].
- Every new `reportedMerged` at opening [[pr-1](#pr-1)] or diagnosis [[pr-40](#pr-40)], including after a Boss jump: Clear any earlier `retainedFailure` and `childResult` and set `mergeAction` to `confirm-only`.
- Only a newly retained failure under [[pr-27](#pr-27)], [[pr-29](#pr-29)] or [[pr-34](#pr-34)]: Set `confirm-only` with that failure and its payload.

### pr-41

`pr` shall preserve `mergeAction`, the retained failure and payload across interruption and retry of [[pr-6](#pr-6)], never default an absent or invalid action to submission, and bind only the pins and this one action to the command.

### pr-42

When merge confirmation [[pr-6](#pr-6)] exits zero, `pr` shall treat that exit alone as independent confirmation of an exact merge, superseding any retained failure and starting the local update [[pr-7](#pr-7)].

### pr-43

When merge confirmation [[pr-6](#pr-6)] exits nonzero, `pr` shall take the retained failure if present, otherwise `mergeUnconfirmed`, and leave any standing request in place.

### pr-44

When either wait [[pr-2](#pr-2)] or [[pr-5](#pr-5)] first confirms an open observation, `pr` shall request auto-merge only for an eligible non-draft at the pinned OID with a permitted method and compatible queue, observing again after any attempt.

### pr-45

`pr` shall never submit a direct merge during a wait [[pr-2](#pr-2)] or [[pr-5](#pr-5)] or replace or withdraw a request; a refusal with no standing request keeps the normal check path.

### pr-46

`pr` shall use required checks alone with compatible acceptance in [[pr-2](#pr-2)] and [[pr-5](#pr-5)], otherwise requiring the full rollup.

### pr-47

`pr` shall apply the observation bounds in either wait [[pr-2](#pr-2)] or [[pr-5](#pr-5)] as follows:

- When requirements are uncertain, running checks or a pending rollup reset the registration count.
- Six consecutive idle, inconclusive observations ten seconds apart lead to diagnosis [[pr-40](#pr-40)].
- Retry an unreadable observation every five seconds without submitting; reset the failure count on a readable observation and diagnose the sixth consecutive read failure [[pr-40](#pr-40)].
- Without acceptance require six observations and no outstanding requirement to establish absence.

### pr-48

`pr` shall authorize fix publication [[pr-4](#pr-4)] only on a canonical clean `code` success [[pr-3](#pr-3)] under [[pr-28](#pr-28)], at its verified and independently reviewed `finalEvaluatedRevision`, a strict descendant of the current published head.

### pr-49

`pr` shall accept a confirmed merge at the candidate OID immediately during fix publication [[pr-4](#pr-4)], even when the remote ref was deleted, otherwise requiring the pinned open pull request and exact remote head ref before pushing, waiting or accepting an existing fix.

### pr-50

`pr` shall require the pinned branch checked out at the reviewed revision for a push in [[pr-4](#pr-4)] and send only that revision to the exact branch ref on the confirmed repository.

### pr-51

`pr` shall check an uncertain push result against the remote in [[pr-4](#pr-4)] and poll up to twelve times, five seconds apart, for GitHub to confirm the reviewed revision on the pinned pull request and remote ref.

### pr-52

When merge confirmation [[pr-6](#pr-6)] is entered or retried, `pr` shall observe the exact delivery first and retry unreadable evidence every five seconds up to six consecutive failures in either mode.

### pr-53

While merge confirmation [[pr-6](#pr-6)] uses confirmation alone, `pr` shall do nothing but check for the exact merge.

### pr-54

While merge confirmation [[pr-6](#pr-6)] uses submission mode, `pr` shall honor the current default base, fixed method or first permitted repository method and required queue with the published OID as precondition.

### pr-55

While merge confirmation [[pr-6](#pr-6)] uses submission mode, `pr` shall poll compatible acceptance without resubmitting through pending checks, reviews, base updates and unknown mergeability.

### pr-56

While merge confirmation [[pr-6](#pr-6)] uses submission mode, `pr` shall stop on a blocker including a failed required check, withdrawn acceptance or changed identity and, without acceptance, recheck unknown mergeability up to six observations before submission.

### pr-57

`pr` shall fetch the exact commit advertised for the pinned default branch in [[pr-7](#pr-7)] without writing a ref or `FETCH_HEAD`, then verify it contains the merge confirmed by GitHub.

### pr-58

`pr` shall check out the local default branch in [[pr-7](#pr-7)], create it at the fetched tip when absent, or fast-forward it when needed, only when those operations preserve local work.

### pr-59

`pr` shall retain the commits of a local default branch already ahead of the fetched tip in [[pr-7](#pr-7)].

### pr-60

`pr` shall permit cleanup in [[pr-7](#pr-7)] to remove the local delivery ref only with evidence that it is unchanged, no worktree or open pull request needs it, and its commits remain reachable from the local default branch.

### pr-61

`pr` shall leave remote branch cleanup under repository control in [[pr-7](#pr-7)].

### pr-62

`pr` shall use the exit status of [[pr-7](#pr-7)] to report whether the checked-out local default branch includes the verified fetched tip, completing with either outcome under [[pr-15](#pr-15)].

### pr-63

`pr` shall require affirmatively supported domain outcomes from [[pr-1](#pr-1)] and [[pr-40](#pr-40)] and carry only Coder's verbatim final text as `coderOutput` for each diagnosis outcome [[pr-40](#pr-40)].

### pr-69

While compatible acceptance stands, `pr` shall never repair a nonrequired failure alone following diagnosis [[pr-40](#pr-40)] through the CODE repair call [[pr-3](#pr-3)].

### pr-70

`pr` shall keep the opening outcome fields from [[pr-1](#pr-1)] exhaustive: every authored outcome carries `coderOutput`, both `opened` and `reportedMerged` also carry `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch` and receipt-owned `publishedHead`, only `opened` adds `mergePolicy`, and the separate question outcome carries the question alone.

### pr-71

`pr` shall validate all fields before accepting either opening delivery outcome [[pr-1](#pr-1)] as follows:

- Apply the pull request number acceptance and normalization in [[pr-20](#pr-20)].
- Require nonblank strings for the URL, base, branch and verbatim `coderOutput`.
- Require exactly three nonempty slash-separated components without whitespace for `pullRequestRepository` (hostname/owner/name); reject a two-component repository even if the URL supplies a host.
- Require a full lowercase 40- or 64-hex receipt OID.

### pr-72

When the opening call [[pr-1](#pr-1)] refuses a delivery, `pr` shall bind nothing and start no command.

### pr-73

When the opening call [[pr-1](#pr-1)] gives a new exact merge report, `pr` shall retain no policy.

### pr-74

`pr` shall allow retry of publication [[pr-4](#pr-4)] from the pins and reviewed fix revision under [[pr-28](#pr-28)] without requiring new evidence from a completed repair [[pr-3](#pr-3)].

### pr-75

`pr` shall copy each diagnosis outcome's complete `coderOutput` from [[pr-40](#pr-40)] into the internal `diagnosis` context field for later inputs to [[pr-3](#pr-3)], with neither that field nor the remedy or repair history adding any output property.

### pr-76

`pr` shall accept only nonnegative integer exit statuses consistent with the zero and nonzero guards, in that order, for the five commands [[pr-2](#pr-2)], [[pr-4](#pr-4)], [[pr-5](#pr-5)], [[pr-6](#pr-6)] and [[pr-7](#pr-7)].

### pr-77

`pr` shall keep the historical `checksFailed` terminal shape from [[pr-11](#pr-11)] without `coderOutput` readable and describe that outcome as “Check diagnosis stopped delivery and the exact merge was not confirmed.”

### pr-78

`pr` shall use the evaluated revision supplied by CODE [[pr-3](#pr-3)] with all repair commits under [[pr-28](#pr-28)].

## Verification

### pr-64

While the caller has supplied the original request and optional context [[pr-8](#pr-8)], when the opening call completes, the run shall show the opening prompt delivered to Coder [[pr-1](#pr-1)] with outcome handling and identity retention matching the following cases:

- Open delivery: The first wait prompt is delivered [[pr-2](#pr-2)] after affirmatively supported review, verification and policy [[pr-1](#pr-1)] [[pr-18](#pr-18)] [[pr-63](#pr-63)].
- Exact merged delivery: Read-only confirmation is delivered [[pr-25](#pr-25)] [[pr-6](#pr-6)] without requiring policy or review evidence [[pr-1](#pr-1)].
- Refusal or failure: The complete report is returned [[pr-10](#pr-10)].
- Identity: The original Judge candidate is retained and PR number normalized [[pr-20](#pr-20)]; confirmed pins [[pr-21](#pr-21)], receipt-owned head [[pr-22](#pr-22)] and original revision/report [[pr-23](#pr-23)] are retained; neither opening arm proves delivery [[pr-24](#pr-24)].
- Validation: The exhaustive opening fields [[pr-70](#pr-70)] satisfy validation [[pr-71](#pr-71)]; refusal binds nothing and starts no command [[pr-72](#pr-72)], and a new exact merge report retains no policy [[pr-73](#pr-73)].
- Boss question: Boss is asked one necessary question and the same call resumes on the answer [[pr-17](#pr-17)].
- Repository: No PR-owned file edit or commit occurs [[pr-9](#pr-9)] and Coder preserves HEAD, index and worktree [[pr-19](#pr-19)].

### pr-65

While an open delivery has entered a check wait, when that wait completes, the run shall show the following check and diagnosis case matrix:

- Wait prompts: The first wait [[pr-2](#pr-2)] and post-publication second wait [[pr-5](#pr-5)] have the same exit-based outcomes [[pr-38](#pr-38)].
- Mechanical execution: The fixed commands run without reading conversation or producing prose [[pr-31](#pr-31)], query the pinned destination [[pr-32](#pr-32)] and bind identities as inert single-quoted literals [[pr-33](#pr-33)] with nonnegative integer exit statuses consistent with the ordered outcomes [[pr-76](#pr-76)].
- Acceptance: Eligible auto-merge is requested and reobserved [[pr-44](#pr-44)] without direct merge, replacement or withdrawal [[pr-45](#pr-45)]; required checks or the full rollup are used as applicable [[pr-46](#pr-46)] with six-observation bounds [[pr-47](#pr-47)].
- Failure: The diagnosis prompt is delivered to Coder [[pr-40](#pr-40)] on the current head [[pr-38](#pr-38)] while preserving local work [[pr-19](#pr-19)].
- Actionable diagnosis: The complete new diagnosis and remedy are retained [[pr-26](#pr-26)], with verbatim diagnosis retained without added output properties [[pr-75](#pr-75)], and the CODE request is delivered [[pr-3](#pr-3)].
- Nonrequired failure alone with compatible acceptance: No CODE repair call [[pr-3](#pr-3)] is made under [[pr-69](#pr-69)].
- Pending or transient diagnosis: The first wait is repeated once per head; a repeated request for another wait or a blocker retains the complete failure diagnosis for confirmation [[pr-27](#pr-27)].
- Merged diagnosis: Read-only confirmation is delivered [[pr-27](#pr-27)] [[pr-6](#pr-6)].
- Boss question: Boss is asked the necessary question and the same diagnosis resumes on the answer [[pr-17](#pr-17)].

### pr-66

While diagnosis has identified a supported repair, when the CODE call completes, the run shall show the following repair case matrix:

- Canonical clean success: The child request was delivered [[pr-3](#pr-3)] and its verified reviewed strict-descendant final revision authorizes publication [[pr-28](#pr-28)] [[pr-48](#pr-48)] with all repair commits in CODE’s supplied revision [[pr-78](#pr-78)]; the fix publication prompt is delivered [[pr-4](#pr-4)].
- Result validation: A valid evaluated revision paired with an invalid last commit does not authorize publication [[pr-28](#pr-28)]; insufficient JSON or absent output fails to prove success [[pr-29](#pr-29)], while non-JSON output such as a nonfinite score parks the run with a JSON-safe control-plane error [[pr-30](#pr-30)].
- Authored unsuccessful result: The canonical child result is retained for read-only confirmation [[pr-29](#pr-29)] and returned if no merge is confirmed [[pr-12](#pr-12)].
- Out-of-contract error: The run parks as failed and retains the control-plane error [[pr-30](#pr-30)].
- Publication: Exact merged candidates succeed immediately, otherwise open pins and remote ref are required [[pr-49](#pr-49)]; a push checks the attached branch and exact revision [[pr-50](#pr-50)] with bounded remote confirmation [[pr-51](#pr-51)].
- Publication success: The published head updates before the second wait [[pr-35](#pr-35)]; other pins and evidence survive [[pr-36](#pr-36)] and repair history is retained [[pr-37](#pr-37)] before the second wait prompt [[pr-5](#pr-5)].
- Retry: Publication resumes from the pins and reviewed fix revision without requiring new evidence from a completed repair [[pr-74](#pr-74)].
- Publication failure: The last confirmed head is retained for read-only confirmation [[pr-34](#pr-34)] and the failure is returned if confirmation fails [[pr-13](#pr-13)].

### pr-67

While either wait has succeeded or read-only confirmation is required, when merge confirmation completes, the run shall show the following confirmation case matrix:

- Entry: The confirmation prompt is delivered [[pr-6](#pr-6)] with the correct retained action [[pr-39](#pr-39)] and preserved action/failure/payload across retries [[pr-41](#pr-41)].
- Observation: The exact delivery is observed first with bounded evidence retries [[pr-52](#pr-52)].
- Read-only mode: Only the exact merge is checked [[pr-53](#pr-53)].
- Submission mode: Current base, method, queue and OID are honored [[pr-54](#pr-54)]; acceptance is polled without resubmission [[pr-55](#pr-55)] and blockers or bounded unknown mergeability are handled [[pr-56](#pr-56)].
- Zero exit: The exact merge independently supersedes any retained failure [[pr-42](#pr-42)] and the local update prompt is delivered [[pr-7](#pr-7)].
- Nonzero exit: The standing request remains and a retained failure or an unconfirmed merge is selected [[pr-43](#pr-43)], returning the checks diagnosis [[pr-11](#pr-11)], canonical child result [[pr-12](#pr-12)], publication failure [[pr-13](#pr-13)] or unconfirmed merge [[pr-14](#pr-14)] as applicable; historical check-diagnosis results without a report remain readable with the required description [[pr-77](#pr-77)].

### pr-68

While GitHub has independently confirmed the exact merge, when the local update completes, the run shall show the local update prompt delivered [[pr-7](#pr-7)] and the following repository and terminal case matrix:

- Fetch: The exact advertised tip is fetched without a ref or FETCH_HEAD write and merge ancestry is verified [[pr-57](#pr-57)].
- Local work: Checkout, creation or fast-forward preserves local work [[pr-58](#pr-58)] and an ahead branch retains its commits [[pr-59](#pr-59)].
- Cleanup: Delivery-ref cleanup requires unchanged, unneeded, reachable evidence [[pr-60](#pr-60)] and remote cleanup remains repository-controlled [[pr-61](#pr-61)].
- Completion: The exit-based update status [[pr-62](#pr-62)] is returned as merged with number, URL and the appropriate boolean [[pr-15](#pr-15)] under the exact terminal interface [[pr-16](#pr-16)].
