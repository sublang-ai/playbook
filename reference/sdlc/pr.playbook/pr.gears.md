<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# pr: PR

## Intent

`pr` delivers a reviewed branch into the repository default branch through a GitHub pull request: it publishes the branch, waits for the pull request's checks, diagnoses failed checks and calls `code` for each supported repair, and merges.
It completes once the pull request is merged, whether or not the local default branch could then be fast-forwarded, and fails where the delivery stops earlier.

Roles:

- Coder

## External Behavior

### pr-8

When a caller starts `pr`, the caller shall supply the original request, including any named issue, and may also supply:

- the issue summary;
- the branch to deliver and the base revision it was created from;
- the last `code`-owned commit and the exact evaluated repository revision;
- the intended GitHub remote repository and its default base branch;
- relevant context.

### pr-9

When the local update ends [[pr-7](#pr-7)], whether or not it fast-forwarded the local default branch, `pr` shall complete and return:

- the pull request number and URL [[pr-1](#pr-1)];
- the fact that the pull request is merged;
- whether the local default branch was fast-forwarded to the merged head.

### pr-10

When Coder reports that the branch or its pull request was not published [[pr-1](#pr-1)], `pr` shall fail and report Coder's complete result with its reason to its caller.

### pr-11

When `code` returns an authored abort or failure, or a terminal result that does not prove its success [[pr-3](#pr-3)] [[pr-39](#pr-39)], `pr` shall fail relaying that canonical result and leave the pull request open.

### pr-12

When the nested `code` call [[pr-3](#pr-3)] fails outside its authored result contract, `pr` shall park as failed and retain the control-plane error instead of reporting an authored outcome.

### pr-13

When the fix is not published [[pr-4](#pr-4)], `pr` shall fail with an authored failure that leaves the pull request open.

### pr-14

When diagnosis is blocked or the same head's extra wait is spent [[pr-40](#pr-40)], `pr` shall leave the pull request open and return checks failed with Coder's complete diagnosis.

### pr-15

When the merge is refused [[pr-6](#pr-6)], `pr` shall fail with an authored failure that leaves the pull request in the state GitHub reports, in each of these cases:

- the checkout no longer infers the published pull request [[pr-28](#pr-28)];
- the pull request targets another branch [[pr-28](#pr-28)];
- GitHub refused the merge for a conflict, a branch protection, a forbidden merge method, or a head that moved;
- the merge may have landed while its confirmation [[pr-29](#pr-29)], the local switch to the default branch, or the branch deletion failed.

### pr-16

`pr` shall report a refused merge [[pr-6](#pr-6)] as an unconfirmed merge rather than as not merged, because a refused merge does not establish that the pull request is unmerged.

### pr-17

`pr` shall claim in no outcome that a branch was deleted, because `gh` skips the remote deletion [[pr-6](#pr-6)] for a pull request from another repository or one already merged and exits zero anyway.

### pr-18

`pr` shall change no files and own no repository commit, each repair it requests [[pr-3](#pr-3)] being owned by `code`.

### pr-19

`pr` shall keep the repository exact in every outcome of the publication [[pr-1](#pr-1)]: pushing a branch and opening a pull request change neither HEAD's commit nor the working tree.
`pr` shall also preserve the index in every outcome of the publication [[pr-1](#pr-1)].

### pr-20

`pr` shall merge [[pr-6](#pr-6)] by creating a merge commit on the repository default branch, requesting deletion of the remote and local branch, and checking out the local default branch: GitHub closes the linked issue on merge.

## Internal Behavior

### pr-1

When the caller gives its input [[pr-8](#pr-8)], Captain shall relay the complete caller input in quotes (`>`) to Coder, along with the following instruction:

> Publish the branch and open its pull request without changing any file or making any commit.
> Preserve HEAD, the index, and all staged, unstaged, and untracked content exactly as found.
> Identify the attached non-default branch and its full HEAD OID. On direct entry use them as the candidate branch and revision. Refuse a detached or default-branch checkout.
> Resolve the intended GitHub remote repository and its default base branch. Require each supplied branch, evaluated revision, repository, and default base branch to match. Resolve any supplied base revision and last CODE-owned commit and confirm they occur in that order in the candidate's ancestry. If no base revision was supplied, use the merge base with the intended default branch to identify the proposed changes.
> Before pushing, check for any open pull request for the delivery branch. If it exists, require its base repository and branch and its head repository and branch to match the intended delivery. Refuse publication before pushing if any of these pins differ.
> Resolve the merge policy before pushing or opening anything. Use `merge`, `squash`, or `rebase` when Boss, the target repository, or both in agreement require that method. Check that current GitHub rules allow a required method. Use `repository` when neither source requires a method, leaving the choice to the base rules at merge time.
> Ask Boss one question before pushing or opening anything if the issue, branch, or target is unresolved, Boss and the repository require different methods, or current GitHub rules prevent a required method. Name the choice or conflict and the available alternatives.
> Before pushing, confirm independent review of the proposed scope and recorded passing verification for the exact candidate OID, including fresh results for any verification inputs changed by a review fix. Direct entry requires the same evidence.
> Refuse publication before pushing if the observed checkout or destination conflicts with the supplied values, a supplied revision cannot be resolved or does not match, or the review or verification evidence is missing or stale.
> Push the full candidate OID to the delivery branch ref on the confirmed remote, set the branch's upstream, and never force-push.
> Reuse the matching open pull request, or open one against the confirmed default base with `gh pr create`. Give a new pull request a title naming the change and a body summarizing the committed changes from the base revision through the evaluated revision, the verification the commits report, and a `Closes #N` line when the request names issue N.
> Confirm in GitHub that the open pull request has the intended base repository and branch, and that its head repository, branch, and full OID match the publication. Wait for GitHub to show the exact head before reporting success.
> Report the pull request number and URL exactly. Include the confirmed GitHub repository as hostname/owner/name, the exact base and delivery branch names, the confirmed head OID, the review and verification evidence for that OID, and the merge policy resolved before publication. Include the original IR identity and its Verification obligations when applicable, and the verification record from the supplied last CODE-owned commit.
> If the push is rejected or the pull request cannot be opened or confirmed, open nothing further and report the failure with its reason.
>
> > Original request: <caller-input>

Results:
- `opened`: Coder's result affirmatively supports that the exact head had independent review and current passing verification, the merge policy was resolved before publication, and GitHub confirmed that head, the intended repository, the base branch, and the delivery branch on the open pull request. Output shall include `pullRequest: <exact pull request number>`, `pullRequestUrl: <exact pull request URL>`, `pullRequestRepository: <exact GitHub repository as hostname/owner/name>`, `pullRequestBase: <exact base branch name>`, `deliveryBranch: <exact head branch name>`, `mergePolicy: <one of repository, merge, squash, or rebase>`, `publishedHead: <full observed HEAD OID from the matching unchanged repository receipt>`, and `coderOutput: <verbatim final text>`.
- `notPublished`: Coder's result affirmatively supports that the branch or its pull request could not be published and confirmed; the workflow fails and returns Coder's complete result with its reason to its caller. Output shall include `coderOutput: <verbatim final text>`.

### pr-2

When the pull request opens [[pr-1](#pr-1)] or a diagnosis permits another wait [[pr-40](#pr-40)], Captain shall run:

> node -e '
> const { execFileSync } = require("node:child_process");
> const [number, url, repository, base, branch, head] = process.argv.slice(1);
> const [host, owner, name] = repository.split("/");
> if (!/^[1-9][0-9]*$/.test(number) || !/^[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i.test(repository) ||
>     url !== "https://" + repository + "/pull/" + number || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||
>     !base || !branch || base === branch) process.exit(1);
> for (const ref of [base, branch]) execFileSync("git", ["check-ref-format", "refs/heads/" + ref]);
> const query = `query($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {
>   repository(owner:$owner, name:$name) {
>     url
>     pullRequest(number:$number) {
>       number url state baseRefName headRefName headRefOid headRepository { url } mergeStateStatus
>       baseRef {
>         refUpdateRule { requiredStatusCheckContexts }
>         rules(first:100, after:$rulesAfter) { pageInfo { hasNextPage endCursor } nodes { type parameters {
>           ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }
>         } } }
>       }
>       commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {
>         totalCount pageInfo { hasNextPage endCursor } nodes {
>           ... on CheckRun { name isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }
>           ... on StatusContext { context isRequired(pullRequestNumber:$number) }
>         }
>       } } } } }
>     }
>   }
> }`;
> function observe(cursorField, cursor) {
>   const args = ["api", "graphql", "--hostname", host, "-f", "owner=" + owner, "-f", "name=" + name,
>     "-F", "number=" + number, "-f", "query=" + query];
>   if (cursorField) args.push("-f", cursorField + "=" + cursor);
>   const response = JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
>   if (response.errors?.length) process.exit(1);
>   const repo = response.data.repository;
>   const pr = repo.pullRequest;
>   const commit = pr.commits.nodes[0].commit;
>   if (repo.url !== "https://" + repository || pr.number !== Number(number) || pr.url !== url ||
>       pr.state !== "OPEN" || pr.baseRefName !== base || pr.headRepository?.url !== repo.url ||
>       pr.headRefName !== branch || pr.headRefOid !== head || commit.oid !== head) process.exit(1);
>   const rollup = commit.statusCheckRollup;
>   return { pr, rollup };
> }
> function* nodes(connection, nextPage) {
>   const seen = new Set();
>   for (;;) {
>     yield* connection.nodes;
>     if (connection.pageInfo.hasNextPage === false) return;
>     const cursor = connection.pageInfo.endCursor;
>     if (!cursor || seen.has(cursor)) process.exit(1);
>     seen.add(cursor);
>     connection = nextPage(cursor);
>   }
> }
> function requiredChecksSatisfied(pr, rollup) {
>   function page(field, cursor) {
>     const next = observe(field, cursor);
>     if (next.rollup?.state !== rollup?.state || next.rollup?.contexts.totalCount !== rollup?.contexts.totalCount) process.exit(1);
>     return next;
>   }
>   const { refUpdateRule, rules } = pr.baseRef;
>   let required = refUpdateRule === null ? [] : refUpdateRule.requiredStatusCheckContexts.map(context => ({ context }));
>   for (const rule of nodes(rules, cursor => page("rulesAfter", cursor).pr.baseRef.rules)) {
>     if (rule.type === "REQUIRED_STATUS_CHECKS") required.push(...rule.parameters.requiredStatusChecks);
>     if (["WORKFLOWS", "REQUIRED_WORKFLOW_STATUS_CHECKS", "CODE_SCANNING"].includes(rule.type)) return false;
>   }
>   if (!required.length) return true;
>   if (!rollup || !rollup.contexts.totalCount) return false;
>   const reported = nodes(rollup.contexts, cursor => page("checksAfter", cursor).rollup.contexts);
>   for (const check of reported) {
>     if (!check.isRequired) continue;
>     required = required.filter(({ context, integrationId }) =>
>       context !== (check.name ?? check.context) || (integrationId != null && check.checkSuite?.app?.databaseId !== integrationId));
>     if (!required.length) return true;
>   }
>   return false;
> }
> let empty = 0;
> for (;;) {
>   const { pr, rollup } = observe();
>   if (rollup === null || (rollup.contexts.totalCount === 0 && rollup.state === "SUCCESS")) {
>     if (++empty === 6) process.exit(requiredChecksSatisfied(pr, rollup) ? 0 : 1);
>   } else {
>     empty = 0;
>     if (!Number.isInteger(rollup.contexts.totalCount) || rollup.contexts.totalCount <= 0) process.exit(1);
>     if (rollup.state === "SUCCESS") process.exit(pr.mergeStateStatus === "CLEAN" || requiredChecksSatisfied(pr, rollup) ? 0 : 1);
>     if (rollup.state !== "PENDING" && rollup.state !== "EXPECTED") process.exit(1);
>   }
>   execFileSync("sleep", ["10"]);
> }
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>'

Results:
- `checksPassed`: The command exited with status zero: the exact published head passed its checks, or six observations ten seconds apart confirmed no checks and no outstanding requirement.
- `checksFailed`: The command exited with a nonzero status: the checks failed.

### pr-40

When either check wait exits nonzero [[pr-2](#pr-2)] [[pr-5](#pr-5)], Captain shall relay the delivery and its repair history in quotes (`>`) to Coder, along with the following instruction:

> Diagnose the check wait on the pinned pull request and published head. Preserve HEAD, the index, and the working tree.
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
- `actionable`: Coder confirms the delivery pins and identifies a failing check, repository cause, and a new remedy supported by evidence. Output shall include `coderOutput: <verbatim final text>`.
- `waitAgain`: Coder reports evidence of pending checks on the same head or a cleared transient cause. Output shall include `coderOutput: <verbatim final text>`.
- `blocked`: Coder identifies an external blocker, mismatched or missing evidence, or absence of a new remedy. Output shall include `coderOutput: <verbatim final text>`.

### pr-3

When Coder diagnoses an actionable failure [[pr-40](#pr-40)], Captain shall call playbook `code`:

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
> > Coding request: Reconfirm the pinned pull request, attached delivery branch and published HEAD before changing files, including after suspension. Fix only the diagnosed repository cause. Preserve the original verification obligations and IR reference, run the required checks, and have CODE review the complete repair. Return the canonical CODE result for the verified, reviewed revision.

### pr-4

When `code` succeeds [[pr-3](#pr-3)] [[pr-39](#pr-39)], Captain shall run:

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
> const gitOptions = { encoding: "utf8", env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "/dev/null" } };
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
>       pr.state !== "OPEN" || pr.baseRefName !== base || pr.headRepository?.url !== repoUrl || pr.headRefName !== branch ||
>       (pr.headRefOid !== prior && pr.headRefOid !== candidate)) refuse("the pull request no longer matches the delivery pins");
>   return pr.headRefOid;
> }
> const initialHead = pullRequestHead();
>
> function config(args) {
>   const result = spawnSync("git", ["config", "--null", ...args], gitOptions);
>   if (result.status === 1 && result.stdout === "" && result.stderr === "") return [];
>   if (result.status !== 0 || !result.stdout.endsWith("\0")) refuse("could not read Git configuration");
>   return result.stdout.slice(0, -1).split("\0");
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
> const targets = upstream && upstream !== "." ? pushUrls([], upstream) : pushUrls(fallback, remote);
> const sshPath = host + "/" + owner + "/" + name;
> const scpPath = "git@" + host + ":" + owner + "/" + name;
> const target = targets[0];
> if (targets.length !== 1 ||
>     ![repoUrl, "ssh://git@" + sshPath, scpPath].some(path => target === path || target === path + ".git")) {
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
>   const row = git([...transport, "ls-remote", "--exit-code", "--refs", "--", remote, ref]);
>   if (row === prior + "\t" + ref + "\n") return prior;
>   if (row === candidate + "\t" + ref + "\n") return candidate;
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
- `fixPublished`: The command exited with status zero: GitHub and the pinned remote head ref both confirm the exact reviewed revision.
- `fixNotPublished`: The command exited with a nonzero status: the fix is not published, an authored failure of the workflow that leaves the pull request open.

### pr-5

When the fix is published [[pr-4](#pr-4)], Captain shall run:

> node -e '
> const { execFileSync } = require("node:child_process");
> const [number, url, repository, base, branch, head] = process.argv.slice(1);
> const [host, owner, name] = repository.split("/");
> if (!/^[1-9][0-9]*$/.test(number) || !/^[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i.test(repository) ||
>     url !== "https://" + repository + "/pull/" + number || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||
>     !base || !branch || base === branch) process.exit(1);
> for (const ref of [base, branch]) execFileSync("git", ["check-ref-format", "refs/heads/" + ref]);
> const query = `query($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {
>   repository(owner:$owner, name:$name) {
>     url
>     pullRequest(number:$number) {
>       number url state baseRefName headRefName headRefOid headRepository { url } mergeStateStatus
>       baseRef {
>         refUpdateRule { requiredStatusCheckContexts }
>         rules(first:100, after:$rulesAfter) { pageInfo { hasNextPage endCursor } nodes { type parameters {
>           ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }
>         } } }
>       }
>       commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {
>         totalCount pageInfo { hasNextPage endCursor } nodes {
>           ... on CheckRun { name isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }
>           ... on StatusContext { context isRequired(pullRequestNumber:$number) }
>         }
>       } } } } }
>     }
>   }
> }`;
> function observe(cursorField, cursor) {
>   const args = ["api", "graphql", "--hostname", host, "-f", "owner=" + owner, "-f", "name=" + name,
>     "-F", "number=" + number, "-f", "query=" + query];
>   if (cursorField) args.push("-f", cursorField + "=" + cursor);
>   const response = JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
>   if (response.errors?.length) process.exit(1);
>   const repo = response.data.repository;
>   const pr = repo.pullRequest;
>   const commit = pr.commits.nodes[0].commit;
>   if (repo.url !== "https://" + repository || pr.number !== Number(number) || pr.url !== url ||
>       pr.state !== "OPEN" || pr.baseRefName !== base || pr.headRepository?.url !== repo.url ||
>       pr.headRefName !== branch || pr.headRefOid !== head || commit.oid !== head) process.exit(1);
>   const rollup = commit.statusCheckRollup;
>   return { pr, rollup };
> }
> function* nodes(connection, nextPage) {
>   const seen = new Set();
>   for (;;) {
>     yield* connection.nodes;
>     if (connection.pageInfo.hasNextPage === false) return;
>     const cursor = connection.pageInfo.endCursor;
>     if (!cursor || seen.has(cursor)) process.exit(1);
>     seen.add(cursor);
>     connection = nextPage(cursor);
>   }
> }
> function requiredChecksSatisfied(pr, rollup) {
>   function page(field, cursor) {
>     const next = observe(field, cursor);
>     if (next.rollup?.state !== rollup?.state || next.rollup?.contexts.totalCount !== rollup?.contexts.totalCount) process.exit(1);
>     return next;
>   }
>   const { refUpdateRule, rules } = pr.baseRef;
>   let required = refUpdateRule === null ? [] : refUpdateRule.requiredStatusCheckContexts.map(context => ({ context }));
>   for (const rule of nodes(rules, cursor => page("rulesAfter", cursor).pr.baseRef.rules)) {
>     if (rule.type === "REQUIRED_STATUS_CHECKS") required.push(...rule.parameters.requiredStatusChecks);
>     if (["WORKFLOWS", "REQUIRED_WORKFLOW_STATUS_CHECKS", "CODE_SCANNING"].includes(rule.type)) return false;
>   }
>   if (!required.length) return true;
>   if (!rollup || !rollup.contexts.totalCount) return false;
>   const reported = nodes(rollup.contexts, cursor => page("checksAfter", cursor).rollup.contexts);
>   for (const check of reported) {
>     if (!check.isRequired) continue;
>     required = required.filter(({ context, integrationId }) =>
>       context !== (check.name ?? check.context) || (integrationId != null && check.checkSuite?.app?.databaseId !== integrationId));
>     if (!required.length) return true;
>   }
>   return false;
> }
> let empty = 0;
> for (;;) {
>   const { pr, rollup } = observe();
>   if (rollup === null || (rollup.contexts.totalCount === 0 && rollup.state === "SUCCESS")) {
>     if (++empty === 6) process.exit(requiredChecksSatisfied(pr, rollup) ? 0 : 1);
>   } else {
>     empty = 0;
>     if (!Number.isInteger(rollup.contexts.totalCount) || rollup.contexts.totalCount <= 0) process.exit(1);
>     if (rollup.state === "SUCCESS") process.exit(pr.mergeStateStatus === "CLEAN" || requiredChecksSatisfied(pr, rollup) ? 0 : 1);
>     if (rollup.state !== "PENDING" && rollup.state !== "EXPECTED") process.exit(1);
>   }
>   execFileSync("sleep", ["10"]);
> }
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>'

Results:
- `checksPassed`: The command exited with status zero: the exact published head passed its checks, or six observations ten seconds apart confirmed no checks and no outstanding requirement.
- `checksFailed`: The command exited with a nonzero status: the checks failed.

### pr-6

When the pull request's checks pass on either wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], Captain shall run:

> pr=$(gh pr view --json url --jq .url) || exit 1
> [ "$pr" = '<pull-request-url>' ] || exit 1
> base=$(gh repo view --json defaultBranchRef --jq .defaultBranchRef.name) || exit 1
> [ -n "$base" ] || exit 1
> [ "$(gh pr view "$pr" --json baseRefName --jq .baseRefName)" = "$base" ] || exit 1
> gh pr merge --merge --delete-branch --match-head-commit "$(git rev-parse HEAD)" || exit 1
> [ "$(gh pr view "$pr" --json state --jq .state)" = MERGED ] || exit 1
> [ "$(git branch --show-current)" = "$base" ]

Results:
- `merged`: The command exited with status zero: the pull request is merged.
- `mergeRefused`: The command exited with a nonzero status: the merge is refused, an authored failure of the workflow that leaves the pull request in the state GitHub reports, because the checkout no longer infers the published pull request, the pull request targets another branch, GitHub refused the merge for a conflict, a branch protection, a forbidden merge method, or a head that moved, or the merge may have landed while its confirmation, the local switch to the default branch, or the branch deletion failed; a refused merge does not establish that the pull request is unmerged, so the workflow reports it as an unconfirmed merge rather than as not merged.

### pr-7

When the pull request is merged [[pr-6](#pr-6)], Captain shall run:

> git pull --ff-only

Results:
- `localDefaultUpdated`: The command exited with status zero: the local default branch is updated; the workflow completes, returning the pull request number and URL, the fact that the pull request is merged, and that the local default branch was fast-forwarded to the merged head.
- `localDefaultNotUpdated`: The command exited with a nonzero status: the local default branch is not updated; the workflow completes, since the pull request is merged either way, returning the pull request number and URL, the fact that the pull request is merged, and that the local default branch was not fast-forwarded to the merged head.

### pr-21

PR shall relay the complete opening report and its receipt's original evaluated revision [[pr-1](#pr-1)] through every diagnosis [[pr-40](#pr-40)] and repair [[pr-3](#pr-3)].
PR shall call CODE for each supported new remedy [[pr-3](#pr-3)] and keep the prior head, complete diagnosis and confirmed repair revision for later diagnoses [[pr-40](#pr-40)].
On a wait-again diagnosis, PR shall record the published OID before repeating the wait once and return checks failed with the current report if that OID has already consumed its wait, including after restore.

### pr-22

`pr` shall publish the fix [[pr-4](#pr-4)] and wait for the checks again [[pr-5](#pr-5)] only after `code` succeeds [[pr-3](#pr-3)] [[pr-39](#pr-39)].

### pr-23

`pr` shall perform the check waits [[pr-2](#pr-2)] [[pr-5](#pr-5)], the fix publication [[pr-4](#pr-4)], the merge [[pr-6](#pr-6)] and the local update [[pr-7](#pr-7)] as mechanical steps, each of which:

- runs exactly its one fixed command in the repository, with no other action;
- has exactly two outcomes, decided by the command's exit status alone, without reading its output;
- reads no conversation and produces no prose.

### pr-24

`pr` shall query the pinned open pull request and exact published commit at each observation of either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)]. Both waits shall use the current published head, initially from the opening receipt and updated only after publication confirms the reviewed repair [[pr-4](#pr-4)] [[pr-39](#pr-39)]. It shall count an empty rollup as passed only after six consecutive observations ten seconds apart and confirmation that the base has no outstanding required check.

### pr-25

`pr` shall carry the confirmed pull request URL [[pr-1](#pr-1)] into the fix publication [[pr-4](#pr-4)] and the merge [[pr-6](#pr-6)].

### pr-26

`pr` shall bind each delivery identity needed for a check wait [[pr-24](#pr-24)], fix publication or merge [[pr-25](#pr-25)] as an inert single-quoted shell literal.

### pr-27

Before pushing a repair [[pr-4](#pr-4)], PR shall confirm the pinned open pull request and remote ref still have the prior head, the reviewed candidate strictly descends from it, and the checkout is on the delivery branch at that candidate.
It shall push only that OID to the pinned branch and repository.

### pr-28

`pr` shall refuse the merge [[pr-6](#pr-6)], before the irreversible merge command runs, unless the checked-out branch still infers exactly the pull request it published [[pr-25](#pr-25)] and that pull request targets the repository default branch.

### pr-29

When the merge command of the merge step [[pr-6](#pr-6)] succeeds, `pr` shall confirm that the pull request it published [[pr-25](#pr-25)] is in the merged state and that the local default branch is checked out: a queued pull request is not a merged result.

### pr-30

`pr` shall select an outcome of the publication [[pr-1](#pr-1)] only on affirmative support in Coder's result, never on a fixed presentation format of Coder's reply.

### pr-31

PR shall count the fix as published [[pr-4](#pr-4)] only when both the pinned open pull request and its remote head ref confirm the reviewed candidate.
On re-entry or lost push acknowledgement it shall observe the publication, with at most twelve confirmation queries five seconds apart and no repeated push of a candidate already present at the remote ref.

### pr-39

`pr` shall take the terminal result of the `code` call [[pr-3](#pr-3)] as proving that `code` succeeded only where that result is a success under `code`'s authored result contract.

## Verification

### pr-32

While Coder has reported the pull request open, its checks have passed on the first wait and the merge has succeeded, when the local update succeeds, a `pr` run shall:

- relay the caller's complete input to Coder once [[pr-1](#pr-1)] [[pr-8](#pr-8)] and call `code` never [[pr-3](#pr-3)];
- change no file, make no commit of its own, and leave HEAD's commit and the working tree as they were through the publication [[pr-18](#pr-18)] [[pr-19](#pr-19)];
- run the check wait, the merge and the local update in that order [[pr-2](#pr-2)] [[pr-6](#pr-6)] [[pr-7](#pr-7)], each as its one fixed command decided by the exit status alone [[pr-23](#pr-23)];
- leave a merge commit on the repository default branch and the local default branch checked out [[pr-20](#pr-20)];
- complete, returning the pull request number and URL, the fact that it is merged, and that the local default branch was fast-forwarded [[pr-9](#pr-9)], with no claim that a branch was deleted [[pr-17](#pr-17)].

### pr-33

A `pr` run shall observe check registration and local update outcomes as follows:

| Case | Observable result |
| --- | --- |
| Six observations ten seconds apart confirm no checks for the pinned head and no outstanding required check | The run goes on to the merge as for passed checks [[pr-24](#pr-24)] |
| GitHub returns an error, a stale commit, different delivery identities, or no checks with an outstanding requirement | The wait exits nonzero [[pr-24](#pr-24)] |
| The local update fails after the pull request is merged | The run completes, returning the pull request number and URL, the fact that it is merged, and that the local default branch was not fast-forwarded [[pr-9](#pr-9)] |

### pr-34

When Coder's result does not affirmatively support that the pull request is open, a `pr` run shall wait for no checks [[pr-2](#pr-2)] and treat that result as follows:

| Case | Observable result |
| --- | --- |
| Coder reports that the branch or its pull request was not published | `pr` fails, reporting Coder's complete result with its reason to its caller [[pr-10](#pr-10)] |
| Coder identifies an unresolved target or conflicting merge requirements | The run awaits one answer before publication and resumes the same governed call [[pr-1](#pr-1)] |
| Coder supports neither a publication outcome nor a question | `pr` selects no outcome from it, whatever its presentation format [[pr-30](#pr-30)] |

### pr-35

While the checks have failed on the first wait and `code` has succeeded [[pr-39](#pr-39)], when the checks pass on the second wait, a `pr` run shall:

- call `code` once, with the original request, the opening verification, delivery pins, diagnosis, prior attempts and coding request [[pr-3](#pr-3)] [[pr-21](#pr-21)];
- publish the fix only after `code` succeeds [[pr-4](#pr-4)] [[pr-22](#pr-22)];
- wait for the checks again only once the pull request's head is the pushed commit [[pr-5](#pr-5)] [[pr-31](#pr-31)];
- merge, update the local default branch and complete as for checks that passed on the first wait [[pr-6](#pr-6)] [[pr-7](#pr-7)] [[pr-9](#pr-9)].

### pr-36

When a repair or subsequent wait encounters a failure, a `pr` run shall handle it as follows:

| Case | Observable result |
| --- | --- |
| `code` returns an authored abort or failure, or a terminal result that does not prove its success [[pr-39](#pr-39)] | `pr` fails relaying that result, the pull request left open and no fix published [[pr-11](#pr-11)] [[pr-22](#pr-22)] |
| The nested `code` call fails outside its authored result contract | `pr` parks as failed with the control-plane error retained and no authored outcome reported [[pr-12](#pr-12)] |
| The push fails, or the pull request's head does not become the pushed commit | `pr` fails with the pull request left open and waits for no checks again [[pr-13](#pr-13)] [[pr-31](#pr-31)] |
| A different failure has a new remedy | Coder diagnoses the new head, and CODE receives the original verification and previous attempts [[pr-40](#pr-40)] [[pr-3](#pr-3)] |
| Coder reports an external blocker or no new remedy, or requests a second extra wait on one head after restore | PR returns that report and leaves the pull request open [[pr-14](#pr-14)] [[pr-21](#pr-21)] |

### pr-37

A `pr` run shall act in the fix publication and the merge only on the pull request it published, as follows:

| Case | Observable result |
| --- | --- |
| The repair still requires a push and the suspended `code` call left another branch checked out | Nothing is pushed, no other branch is published to, and `pr` fails with the pull request left open [[pr-27](#pr-27)] [[pr-13](#pr-13)] |
| At the merge, the checkout no longer infers the published pull request | No merge is attempted, and `pr` fails as for a refused merge [[pr-28](#pr-28)] [[pr-15](#pr-15)] |
| The published pull request targets a branch other than the repository default branch | No merge is attempted, and `pr` fails as for a refused merge [[pr-28](#pr-28)] [[pr-15](#pr-15)] |
| The reported pull request URL holds shell syntax | Both commands receive the URL as one literal argument [[pr-25](#pr-25)], compared as data with nothing in it executed [[pr-26](#pr-26)] |

### pr-38

When the merge is refused, a `pr` run shall fail, leaving the pull request in the state GitHub reports [[pr-15](#pr-15)] and reporting an unconfirmed merge rather than a pull request not merged [[pr-16](#pr-16)], in each of these cases:

- GitHub refuses the merge for a conflict, a branch protection, a forbidden merge method, or a head that moved;
- the merge command succeeds while the pull request is only queued [[pr-29](#pr-29)];
- the merge lands but the local default branch is not checked out afterwards [[pr-29](#pr-29)].
