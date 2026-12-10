<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# pr: PR

## Intent

`pr` delivers a reviewed branch into the repository default branch through a GitHub pull request. It publishes the branch, records any pending CODE follow-up, waits for checks, diagnoses failed checks and calls `code` for each supported repair, and merges.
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
- whether the local default branch was updated to include the merge.

### pr-10

When Coder reports that the branch or its pull request was not published [[pr-1](#pr-1)], `pr` shall fail and report Coder's complete result with its reason to its caller.

### pr-11

When `code` returns an authored abort or failure, or a terminal result that does not prove its success [[pr-3](#pr-3)] [[pr-39](#pr-39)], `pr` shall fail relaying that canonical result and leave the pull request open.

### pr-12

When the nested `code` call [[pr-3](#pr-3)] fails outside its authored result contract, `pr` shall park as failed and retain the control-plane error instead of reporting an authored outcome.

### pr-13

When the fix is not published [[pr-4](#pr-4)], `pr` shall fail with an authored failure that leaves the pull request open.

### pr-44

When follow-up recording exits nonzero [[pr-42](#pr-42)], `pr` shall end at `followUpUnrecorded` before waiting for checks, with the following terminal description and output:

- Description: “The pull request was opened or reused, and recording its CODE follow-up could not be confirmed.”
- Output: `status: 'not-merged'`, `reason: 'follow-up-unrecorded'`, and the retained `pullRequest` and `pullRequestUrl` [[pr-25](#pr-25)].

### pr-14

When diagnosis is blocked or the same head's extra wait is spent [[pr-40](#pr-40)], `pr` shall leave the pull request open and return checks failed with Coder's complete diagnosis.

### pr-15

When the merge step [[pr-6](#pr-6)] encounters a changed delivery identity, incompatible policy, refusal, loss of acceptance, or insufficient confirmation, PR shall report merge unconfirmed and skip the local update [[pr-7](#pr-7)].

### pr-16

PR shall use GitHub's confirmation of the exact delivery [[pr-6](#pr-6)] to establish the merge result, independently of the local update or cleanup [[pr-7](#pr-7)].

### pr-17

PR shall report the local update result [[pr-9](#pr-9)] without claiming branch deletion or returning a merge-commit identity.

### pr-18

`pr` shall change no files and own no repository commit, each repair it requests [[pr-3](#pr-3)] being owned by `code`.

### pr-19

`pr` shall keep the repository exact in every outcome of the publication [[pr-1](#pr-1)]: pushing a branch and opening a pull request change neither HEAD's commit nor the working tree.
`pr` shall also preserve the index in every outcome of the publication [[pr-1](#pr-1)].

### pr-20

PR shall submit only the checked head [[pr-6](#pr-6)], using it as a server-side precondition, and honor the retained policy and current default branch rules.
It shall enqueue when the base requires the queue and otherwise use the fixed method or the first permitted method in merge, squash, rebase order.
GitHub closes a linked issue on merge.

## Internal Behavior

### pr-1

When the caller gives its input [[pr-8](#pr-8)], Captain shall relay the complete ordinary request and applicable delivery context in quotes (`>`) to Coder, including the implementation review revision and full report only when supplied by the typed handoff [[pr-45](#pr-45)] [[pr-46](#pr-46)], along with the following instruction:

> Publish the branch and open its pull request without changing any file or making any commit.
> Preserve HEAD, the index, and all staged, unstaged, and untracked content exactly as found.
> Identify the attached non-default branch and its full HEAD OID. On direct entry use them as the candidate branch and revision. Refuse a detached or default-branch checkout.
> Resolve the intended GitHub remote repository and its default base branch. Require each supplied branch, evaluated revision, repository, and default base branch to match. Resolve any supplied base revision and last CODE-owned commit and confirm they occur in that order in the candidate's ancestry. If no base revision was supplied, use the merge base with the intended default branch to identify the proposed changes.
> Before pushing, check for any open pull request for the delivery branch. If it exists, require its base repository and branch and its head repository and branch to match the intended delivery. Refuse publication before pushing if any of these pins differ.
> Resolve the merge policy before pushing or opening anything. Use `merge`, `squash`, or `rebase` when Boss, the target repository, or both in agreement require that method. Check that current GitHub rules allow a required method. Use `repository` when neither source requires a method, leaving the choice to the base rules at merge time.
> Ask Boss one question before pushing or opening anything if the issue, branch, or target is unresolved, Boss and the repository require different methods, or current GitHub rules prevent a required method. Name the choice or conflict and the available alternatives.
> Before publication, verify both effective fetch and push URLs for the pinned destination use HTTPS, ssh://git@host/owner/repo, or git@host:owner/repo with the literal pinned host, no HTTPS user information and optional .git suffix. Ask Boss for a supported remote if either differs. If Boss requests holding the merge or updating another PR, ask which supported delivery route Boss authorizes before pushing. Accept canonical review results relayed by DEV as evidence of the corresponding reviews. Before pushing, confirm independent review of the proposed scope and recorded passing verification for the exact candidate OID, including fresh results for any verification inputs changed by a review fix. Direct entry requires the same evidence.
> When an implementation follow-up is relayed, confirm before pushing that it covers the proposed delivery scope and that the implementation review revision equals the candidate OID. Refuse publication on either mismatch.
> Refuse publication before pushing if the observed checkout or destination conflicts with the supplied values, a supplied revision cannot be resolved or does not match, or the review or verification evidence is missing or stale.
> Push the full candidate OID to the delivery branch ref on the confirmed remote and never force-push. After the push, explicitly set and verify the upstream for the attached branch using the confirmed remote and branch ref.
> Reuse the matching open pull request, or open one against the confirmed default base with `gh pr create`. Give a new pull request a title naming the change and a body summarizing the committed changes from the base revision through the evaluated revision, the verification the commits report, and a `Closes #N` line for an issue in the target repository or `Closes OWNER/REPO#N` for an issue in another repository on the same host.
> Leave publication of any pending implementation follow-up to the dedicated recording step.
> Confirm in GitHub that the open pull request has the intended base repository and branch, and that its head repository, branch, and full OID match the publication. Wait for GitHub to show the exact head before reporting success.
> Report the pull request number and URL exactly. Include the confirmed GitHub repository as hostname/owner/name, the exact base and delivery branch names, the confirmed head OID, the review and verification evidence for that OID, and the merge policy resolved before publication. Include the original IR identity and its Verification obligations when applicable, and the verification record from the supplied last CODE-owned commit.
> If the push is rejected or the pull request cannot be opened or confirmed, open nothing further and report the failure with its reason.
>
> > Implementation review revision: <implementation-review-revision>
> > Implementation follow-up: <implementation-follow-up>
> > Original request: <caller-input>

Results:
- `opened`: Coder's result affirmatively supports that the exact head had independent review and current passing verification, any pending implementation follow-up matched the delivery scope and exact head before pushing, the merge policy was resolved before publication, and GitHub confirmed that head, the intended repository, the base branch, and the delivery branch on the open pull request. Output shall include `pullRequest: <confirmed pull request number as a JSON integer from 1 through 2147483647 or an ASCII decimal digit string representing an integer in that range>`, `pullRequestUrl: <exact pull request URL>`, `pullRequestRepository: <exact GitHub repository as hostname/owner/name>`, `pullRequestBase: <exact base branch name>`, `deliveryBranch: <exact head branch name>`, `mergePolicy: <one of repository, merge, squash, or rebase>`, `publishedHead: <full observed HEAD OID from the matching unchanged repository receipt>`, and `coderOutput: <verbatim final text>`.
- `notPublished`: Coder's result affirmatively supports that the branch or its pull request could not be published and confirmed; the workflow fails and returns Coder's complete result with its reason to its caller. Output shall include `coderOutput: <verbatim final text>`.

### pr-42

When PR confirms an opening [[pr-1](#pr-1)] or repair publication [[pr-4](#pr-4)] and a CODE follow-up is pending, Captain shall run:

> node -e '
> const { execFileSync, spawnSync } = require("node:child_process");
> const [number, url, repository, base, branch, head, source, revision, report] = process.argv.slice(1);
> const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
> const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
> const repoUrl = "https://" + repository;
> if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||
>     !/^[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i.test(repository) || url !== repoUrl + "/pull/" + number ||
>     !base || !branch || base === branch || !oid.test(head) || revision !== head || !uuid.test(source) || !report?.trim()) {
>   process.exit(1);
> }
> const [host, owner, name] = repository.split("/");
> const api = ["api", "graphql", "--hostname", host];
> const query = `query($owner:String!, $name:String!, $number:Int!) {
>   repository(owner:$owner, name:$name) {
>     url
>     pullRequest(number:$number) {
>       id number url state baseRefName headRefName headRefOid headRepository { url } body
>     }
>   }
> }`;
> function observe() {
>   const args = [...api, "-f", "owner=" + owner, "-f", "name=" + name, "-F", "number=" + number, "-f", "query=" + query];
>   const response = JSON.parse(execFileSync("gh", args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }));
>   const repo = response.data?.repository;
>   const pr = repo?.pullRequest;
>   if (response.errors?.length || repo?.url !== repoUrl || pr?.number !== Number(number) || pr.url !== url ||
>       pr.state !== "OPEN" || pr.baseRefName !== base || pr.headRepository?.url !== repoUrl ||
>       pr.headRefName !== branch || pr.headRefOid !== head || typeof pr.id !== "string" || !pr.id ||
>       typeof pr.body !== "string") process.exit(1);
>   return pr;
> }
> const footer = "\n<!-- /SDLC-PR-Follow-Up/1 -->\n";
> const reportBytes = Buffer.from(report, "utf8").toString("latin1");
> const frame = "\n\n<!-- SDLC-PR-Follow-Up/1 " + source + " " + revision + " " + reportBytes.length +
>   " -->\n### CODE follow-up for `" + revision + "`\n\n" + report + footer;
> function containsReport(body) {
>   // Use one character per UTF-8 byte so offsets also work for Unicode reports.
>   const bytes = Buffer.from(body, "utf8").toString("latin1");
>   const header = /\n\n<!-- SDLC-PR-Follow-Up\/1 ([a-f0-9-]{36}) ([a-f0-9]{40}|[a-f0-9]{64}) ([1-9][0-9]*) -->\n### CODE follow-up for `\2`\n\n/g;
>   for (let match; (match = header.exec(bytes)) !== null;) {
>     const start = header.lastIndex;
>     const size = Number(match[3]);
>     const end = start + size;
>     if (!Number.isSafeInteger(size) || !bytes.startsWith(footer, end)) continue;
>     if (match[1] === source && match[2] === revision && size === reportBytes.length &&
>         bytes.startsWith(reportBytes, start)) return true;
>     // A complete prior frame owns its contents, including any marker look-alikes.
>     header.lastIndex = end + footer.length;
>   }
>   return false;
> }
> try {
>   for (const ref of [base, branch]) execFileSync("git", ["check-ref-format", "refs/heads/" + ref]);
>   const before = observe();
>   const alreadyRecorded = containsReport(before.body);
>   if (!alreadyRecorded) {
>     const mutation = `mutation($id:ID!, $body:String!) {
>       updatePullRequest(input:{pullRequestId:$id, body:$body}) { pullRequest { id } }
>     }`;
>     const input = JSON.stringify({ query: mutation, variables: { id: before.id, body: before.body + frame } });
>     // A lost update acknowledgement says nothing about the saved body.
>     spawnSync("gh", [...api, "--method", "POST", "--input", "-"], { input, stdio: ["pipe", "ignore", "ignore"] });
>   }
>   const after = observe();
>   if (after.id !== before.id || (!alreadyRecorded && !after.body.startsWith(before.body)) || !containsReport(after.body)) {
>     process.exit(1);
>   }
> } catch {
>   process.exit(1);
> }
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<source-review-id>' '<evaluated-revision>' '<reviewer-output>'

Results:
- `followUpRecorded`: The command exited with status zero: GitHub confirmed the complete pending CODE follow-up in the open pull request body at the published head. `confirmOnZero: {kind: 'pr-recorded', sourceReviewId: <source-review-id>, evaluatedRevision: <evaluated-revision>, pullRequestUrl: <pull-request-url>, publishedHead: <published-head>}`
- `followUpUnrecorded`: The command exited with a nonzero status: GitHub did not confirm recording the pending CODE follow-up at the published head.

### pr-2

When the pull request opens [[pr-1](#pr-1)] with no pending follow-up [[pr-46](#pr-46)], opening follow-up recording succeeds [[pr-43](#pr-43)], or a diagnosis permits another wait [[pr-40](#pr-40)], Captain shall run:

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
>           ... on StatusContext { context creator { __typename login } isRequired(pullRequestNumber:$number) }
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
>   function appId(check) {
>     if (check.checkSuite) return check.checkSuite.app?.databaseId;
>     const login = check.creator?.login;
>     if (check.creator?.__typename !== "Bot" || typeof login !== "string" || !/^[a-z0-9-]+(?:\[bot\])?$/i.test(login)) return undefined;
>     const slug = login.replace(/\[bot\]$/i, "");
>     const app = JSON.parse(execFileSync("gh", ["api", "--hostname", host, "apps/" + slug], { encoding: "utf8" }));
>     return app.slug === slug ? app.id : undefined;
>   }
>   for (const check of reported) {
>     if (!check.isRequired) continue;
>     required = required.filter(({ context, integrationId }) =>
>       context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));
>     if (!required.length) return true;
>   }
>   return false;
> }
> let empty = 0;
> let unsatisfied = 0;
> for (;;) {
>   const { pr, rollup } = observe();
>   if (rollup === null || (rollup.contexts.totalCount === 0 && rollup.state === "SUCCESS")) {
>     unsatisfied = 0;
>     if (++empty === 6) process.exit(requiredChecksSatisfied(pr, rollup) ? 0 : 1);
>   } else {
>     empty = 0;
>     if (!Number.isInteger(rollup.contexts.totalCount) || rollup.contexts.totalCount <= 0) process.exit(1);
>     if (rollup.state === "SUCCESS") {
>       if (pr.mergeStateStatus === "CLEAN" || requiredChecksSatisfied(pr, rollup)) process.exit(0);
>       if (++unsatisfied === 6) process.exit(1);
>     } else {
>       unsatisfied = 0;
>       if (rollup.state !== "PENDING" && rollup.state !== "EXPECTED") process.exit(1);
>     }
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

When the fix is published [[pr-4](#pr-4)] with no pending follow-up [[pr-22](#pr-22)], or repair follow-up recording succeeds [[pr-43](#pr-43)], Captain shall run:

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
>           ... on StatusContext { context creator { __typename login } isRequired(pullRequestNumber:$number) }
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
>   function appId(check) {
>     if (check.checkSuite) return check.checkSuite.app?.databaseId;
>     const login = check.creator?.login;
>     if (check.creator?.__typename !== "Bot" || typeof login !== "string" || !/^[a-z0-9-]+(?:\[bot\])?$/i.test(login)) return undefined;
>     const slug = login.replace(/\[bot\]$/i, "");
>     const app = JSON.parse(execFileSync("gh", ["api", "--hostname", host, "apps/" + slug], { encoding: "utf8" }));
>     return app.slug === slug ? app.id : undefined;
>   }
>   for (const check of reported) {
>     if (!check.isRequired) continue;
>     required = required.filter(({ context, integrationId }) =>
>       context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));
>     if (!required.length) return true;
>   }
>   return false;
> }
> let empty = 0;
> let unsatisfied = 0;
> for (;;) {
>   const { pr, rollup } = observe();
>   if (rollup === null || (rollup.contexts.totalCount === 0 && rollup.state === "SUCCESS")) {
>     unsatisfied = 0;
>     if (++empty === 6) process.exit(requiredChecksSatisfied(pr, rollup) ? 0 : 1);
>   } else {
>     empty = 0;
>     if (!Number.isInteger(rollup.contexts.totalCount) || rollup.contexts.totalCount <= 0) process.exit(1);
>     if (rollup.state === "SUCCESS") {
>       if (pr.mergeStateStatus === "CLEAN" || requiredChecksSatisfied(pr, rollup)) process.exit(0);
>       if (++unsatisfied === 6) process.exit(1);
>     } else {
>       unsatisfied = 0;
>       if (rollup.state !== "PENDING" && rollup.state !== "EXPECTED") process.exit(1);
>     }
>   }
>   execFileSync("sleep", ["10"]);
> }
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>'

Results:
- `checksPassed`: The command exited with status zero: the exact published head passed its checks, or six observations ten seconds apart confirmed no checks and no outstanding requirement.
- `checksFailed`: The command exited with a nonzero status: the checks failed.

### pr-6

When the pull request's checks pass on either wait [[pr-2](#pr-2)] [[pr-5](#pr-5)], Captain shall run:

> node -e '
> const { execFileSync, spawnSync } = require("node:child_process");
> const [number, url, repository, base, branch, head, policy] = process.argv.slice(1);
> const [host, owner, name] = repository.split("/");
> const repoUrl = "https://" + repository;
> const methods = ["MERGE", "SQUASH", "REBASE"];
> function refuse(reason) {
>   console.error("PR merge unconfirmed: " + reason);
>   process.exit(1);
> }
> if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||
>     !/^[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i.test(repository) ||
>     url !== repoUrl + "/pull/" + number || !base || !branch || base === branch ||
>     !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||
>     !["repository", "merge", "squash", "rebase"].includes(policy)) refuse("invalid delivery pins");
> const query = `query ObserveMerge($owner:String!, $name:String!, $number:Int!, $rulesAfter:String) {
>   repository(owner:$owner, name:$name) {
>     url defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
>     pullRequest(number:$number) {
>       id number url state baseRefName headRefName headRefOid headRepository { url }
>       isDraft mergeStateStatus reviewDecision isMergeQueueEnabled
>       mergeQueue { configuration { mergeMethod } }
>       mergeQueueEntry { state pullRequest { id headRefOid } }
>       autoMergeRequest { mergeMethod }
>       timelineItems(last:1, itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) {
>         nodes { __typename ... on RemovedFromMergeQueueEvent { beforeCommit { oid } } }
>       }
>       baseRef {
>         refUpdateRule { requiresLinearHistory }
>         rules(first:100, after:$rulesAfter) {
>           pageInfo { hasNextPage endCursor }
>           nodes { type parameters {
>             ... on PullRequestParameters { allowedMergeMethods }
>             ... on MergeQueueParameters { mergeMethod }
>           } }
>         }
>       }
>     }
>   }
> }`;
> const api = ["api", "graphql", "--hostname", host];
> function observe() {
>   let allowed = methods.slice();
>   let requiredQueue = false;
>   const cursors = new Set();
>   let cursor;
>   for (;;) {
>     const args = [...api, "-f", "owner=" + owner, "-f", "name=" + name, "-F", "number=" + number, "-f", "query=" + query];
>     if (cursor) args.push("-f", "rulesAfter=" + cursor);
>     const result = JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
>     const repo = result.data?.repository;
>     const pr = repo?.pullRequest;
>     if (result.errors?.length || !pr || typeof pr.id !== "string" || !pr.id || repo.url !== repoUrl || pr.number !== Number(number) ||
>         pr.url !== url || pr.baseRefName !== base || pr.headRepository?.url !== repoUrl ||
>         pr.headRefName !== branch || pr.headRefOid !== head) refuse("delivery identity changed");
>     if (pr.state === "MERGED") return { merged: true };
>     if (pr.state !== "OPEN" || repo.defaultBranchRef?.name !== base || pr.isDraft !== false ||
>         ![null, "APPROVED"].includes(pr.reviewDecision) || pr.mergeStateStatus === "DIRTY") refuse("pull request cannot merge");
>     const flags = [repo.mergeCommitAllowed, repo.squashMergeAllowed, repo.rebaseMergeAllowed];
>     if (!flags.every(flag => typeof flag === "boolean") || typeof pr.isMergeQueueEnabled !== "boolean" ||
>         !pr.baseRef || !Object.hasOwn(pr.baseRef, "refUpdateRule")) refuse("base policy unavailable");
>     allowed = allowed.filter(method => flags[methods.indexOf(method)]);
>     const linear = pr.baseRef.refUpdateRule?.requiresLinearHistory;
>     if (pr.baseRef.refUpdateRule !== null && typeof linear !== "boolean") refuse("branch protection unavailable");
>     if (linear) allowed = allowed.filter(method => method !== "MERGE");
>     const rules = pr.baseRef.rules;
>     if (!Array.isArray(rules?.nodes) || typeof rules.pageInfo?.hasNextPage !== "boolean") refuse("incomplete base rules");
>     for (const rule of rules.nodes) {
>       if (!rule || typeof rule.type !== "string") refuse("unreadable base rule");
>       if (rule.type === "REQUIRED_LINEAR_HISTORY") allowed = allowed.filter(method => method !== "MERGE");
>       if (rule.type === "PULL_REQUEST") {
>         const permitted = rule.parameters?.allowedMergeMethods;
>         if (!Array.isArray(permitted)) refuse("missing pull request merge methods");
>         allowed = allowed.filter(method => permitted.includes(method));
>       }
>       if (rule.type === "MERGE_QUEUE") {
>         requiredQueue = true;
>         allowed = allowed.filter(method => method === rule.parameters?.mergeMethod);
>       }
>     }
>     if (rules.pageInfo.hasNextPage) {
>       cursor = rules.pageInfo.endCursor;
>       if (!cursor || cursors.has(cursor)) refuse("incomplete base rules");
>       cursors.add(cursor);
>       continue;
>     }
>     if (policy !== "repository") allowed = allowed.filter(method => method === policy.toUpperCase());
>     if (requiredQueue && !pr.isMergeQueueEnabled) refuse("required queue unavailable");
>     if (pr.isMergeQueueEnabled) allowed = allowed.filter(method => method === pr.mergeQueue?.configuration?.mergeMethod);
>     if (!allowed.length) refuse("merge policy is incompatible with the current base");
>     if (!Object.hasOwn(pr, "autoMergeRequest") || !Object.hasOwn(pr, "mergeQueueEntry")) refuse("acceptance unavailable");
>     const entry = pr.mergeQueueEntry;
>     const auto = pr.autoMergeRequest;
>     if (entry !== null && (!pr.isMergeQueueEnabled || entry.pullRequest?.id !== pr.id || entry.pullRequest.headRefOid !== head ||
>         !["QUEUED", "AWAITING_CHECKS", "MERGEABLE", "LOCKED"].includes(entry.state))) refuse("incompatible queue entry");
>     if (auto !== null && !pr.isMergeQueueEnabled && !allowed.includes(auto.mergeMethod)) refuse("incompatible auto-merge method");
>     const events = pr.timelineItems?.nodes;
>     if (!Array.isArray(events) || events.length > 1 || events.some(event => !event?.__typename)) refuse("acceptance history unavailable");
>     const latest = events[0];
>     const lost = latest?.__typename === "AutoMergeDisabledEvent" ||
>       (latest?.__typename === "RemovedFromMergeQueueEvent" && (!latest.beforeCommit?.oid || latest.beforeCommit.oid === head));
>     if (lost) refuse("GitHub reports loss of merge acceptance");
>     return { pr, method: allowed[0], pending: entry !== null || auto !== null };
>   }
> }
> const enqueue = `mutation EnqueueChecked($pr:ID!, $head:GitObjectID!) {
>   enqueuePullRequest(input:{pullRequestId:$pr, expectedHeadOid: $head}) { mergeQueueEntry { id } }
> }`;
> const merge = `mutation MergeChecked($pr:ID!, $head:GitObjectID!, $method:PullRequestMergeMethod!) {
>   mergePullRequest(input:{pullRequestId:$pr, expectedHeadOid: $head, mergeMethod:$method}) { pullRequest { id } }
> }`;
> let submitted = false;
> let sawAcceptance = false;
> let unknown = 0;
> for (;;) {
>   const observed = observe();
>   if (observed.merged) process.exit(0);
>   const { pr, pending, method } = observed;
>   if (pending) {
>     sawAcceptance = true;
>     execFileSync("sleep", ["5"]);
>     continue;
>   }
>   if (sawAcceptance || submitted) refuse("merge acceptance lost or submission unconfirmed");
>   if (pr.mergeStateStatus === "UNKNOWN" && ++unknown < 6) {
>     execFileSync("sleep", ["5"]);
>     continue;
>   }
>   const eligible = ["CLEAN", "HAS_HOOKS"].includes(pr.mergeStateStatus) ||
>     (pr.isMergeQueueEnabled && ["BLOCKED", "BEHIND"].includes(pr.mergeStateStatus));
>   if (!eligible) refuse("merge requirements are outstanding");
>   const args = [...api, "-f", "pr=" + pr.id, "-f", "head=" + head, "-f", "query=" + (pr.isMergeQueueEnabled ? enqueue : merge)];
>   if (!pr.isMergeQueueEnabled) args.push("-f", "method=" + method);
>   submitted = true;
>   // Even a transport failure can follow a successful mutation. Observe before settling.
>   spawnSync("gh", args, { stdio: ["ignore", "ignore", "inherit"] });
> }
> ' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-policy>'

Results:
- `merged`: The command exited with status zero: GitHub confirmed the pinned pull request merged at the checked revision.
- `mergeRefused`: The command exited with a nonzero status: GitHub could not confirm the exact merge, so PR reports merge unconfirmed and skips local update.

### pr-7

When the pull request is merged [[pr-6](#pr-6)], Captain shall run:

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
>   return repo;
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
>   return merge;
> }
> function config(key) {
>   const result = gitResult(["config", "--null", "--get-all", key]);
>   if (result.status === 1 && result.stdout === "" && result.stderr === "") return undefined;
>   if (result.status !== 0 || !/^[^\0]+\0$/.test(result.stdout)) fail("ambiguous Git configuration for " + key);
>   return result.stdout.slice(0, -1);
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
>   return transport;
> }
> function directCommit(ref, allowMissing = false) {
>   if (gitResult(["symbolic-ref", "--quiet", ref]).status !== 1) fail("expected a direct branch ref");
>   if (allowMissing && gitResult(["show-ref", "--verify", "--quiet", "--", ref]).status === 1) return undefined;
>   const commit = git(["show-ref", "--verify", "--hash", "--", ref]).trim();
>   if (!oid.test(commit) || git(["rev-parse", "--verify", commit + "^{commit}"]) !== commit + "\n") {
>     fail("could not verify a branch commit");
>   }
>   return commit;
> }
> const worktrees = () => git(["worktree", "list", "--porcelain", "-z"]).split("\0");
> function operationInProgress() {
>   return ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-apply", "rebase-merge", "sequencer", "BISECT_START"]
>     .some(marker => existsSync(git(["rev-parse", "--path-format=absolute", "--git-path", marker]).slice(0, -1)));
> }
> function pathAndParents(path) {
>   const parts = path.replace(/\/$/, "").normalize("NFC").toLowerCase().split("/");
>   return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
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
- `localDefaultUpdated`: The command exited with status zero: the checked-out local default branch includes the verified fetched tip and the merge.
- `localDefaultNotUpdated`: The command exited with a nonzero status: the local update could not be completed safely. The pull request remains confirmed merged.

### pr-41

When Coder asks for a choice required before publication or repair, PR shall wait for Boss and resume the asking call with the answer [[pr-1](#pr-1)] [[pr-40](#pr-40)].

### pr-21

PR shall relay the complete opening report and its receipt's original evaluated revision [[pr-1](#pr-1)] through every diagnosis [[pr-40](#pr-40)] and repair [[pr-3](#pr-3)].
PR shall call CODE for each supported new remedy [[pr-3](#pr-3)] and keep the prior head, complete diagnosis and confirmed repair revision for later diagnoses [[pr-40](#pr-40)].
On a wait-again diagnosis, PR shall record the published OID before repeating the wait once and return checks failed with the current report if that OID has already consumed its wait, including after restore.

### pr-22

`pr` shall publish the fix [[pr-4](#pr-4)] only after `code` succeeds [[pr-3](#pr-3)] [[pr-39](#pr-39)] and handle the pending report as follows:

- Before publishing a conditional repair, replace the pending report with that repair's complete validated report, source review ID and evaluated revision [[pr-39](#pr-39)].
- Before publishing a clean repair, clear the pending report.
- After confirming publication, replace the published head with the candidate OID and record a pending follow-up before waiting for checks [[pr-42](#pr-42)] [[pr-43](#pr-43)], or wait directly if no report is pending [[pr-5](#pr-5)].

### pr-23

`pr` shall perform follow-up recording [[pr-42](#pr-42)], the check waits [[pr-2](#pr-2)] [[pr-5](#pr-5)], the fix publication [[pr-4](#pr-4)], the merge [[pr-6](#pr-6)] and the local update [[pr-7](#pr-7)] as mechanical steps, each of which:

- runs exactly its one fixed command in the repository, with no other action;
- has exactly two outcomes, decided by the command's exit status alone, without reading its output;
- reads no conversation and produces no prose.

### pr-24

`pr` shall query the pinned open pull request and exact published commit at each observation of either check wait [[pr-2](#pr-2)] [[pr-5](#pr-5)]. Six consecutive successful but unconfirmed rollups ten seconds apart shall end either wait for diagnosis. Both waits shall use the current published head, initially from the opening receipt and updated only after publication confirms the reviewed repair [[pr-4](#pr-4)] [[pr-39](#pr-39)]. It shall count an empty rollup as passed only after six consecutive observations ten seconds apart and confirmation that the base has no outstanding required check.

### pr-25

`pr` shall retain the opening identities and policy [[pr-1](#pr-1)] and use the current published head [[pr-24](#pr-24)] throughout follow-up recording [[pr-42](#pr-42)], fix publication [[pr-4](#pr-4)], merge [[pr-6](#pr-6)] and local update [[pr-7](#pr-7)]:

- When accepting the Judge's `opened` candidate [[pr-1](#pr-1)], preserve the original candidate in the ledger and store its pull request number as an unpadded decimal string for subsequent steps and each terminal that returns it.

### pr-26

`pr` shall bind each delivery identity and report value needed for recording [[pr-42](#pr-42)], a check wait [[pr-24](#pr-24)], fix publication, merge or local update [[pr-25](#pr-25)] as an inert single-quoted shell literal.

### pr-27

Before pushing a repair [[pr-4](#pr-4)], PR shall confirm the pinned open pull request and remote ref still have the prior head, the reviewed candidate strictly descends from it, and the checkout is on the delivery branch at that candidate.
It shall push only that OID to the pinned branch and repository.

### pr-28

On every entry to the merge step [[pr-6](#pr-6)], PR shall observe the pinned pull request before acting, require the exact repositories, branches, number, URL and checked OID, and submit only an eligible open delivery into the current default branch under [[pr-20](#pr-20)].

### pr-29

When GitHub reports compatible queue or auto-merge acceptance for the checked head, PR shall continue observing the same delivery [[pr-6](#pr-6)] without resubmission until confirmed merged, blocked or cancelled.
It shall also observe after a lost submission acknowledgement, accepting only exact merge confirmation or compatible pending acceptance.

### pr-30

`pr` shall select an outcome of the publication [[pr-1](#pr-1)] only on affirmative support in Coder's result, never on a fixed presentation format of Coder's reply.

### pr-31

PR shall count the fix as published [[pr-4](#pr-4)] only when both the pinned open pull request and its remote head ref confirm the reviewed candidate.
On re-entry or lost push acknowledgement it shall observe the publication, with at most twelve confirmation queries five seconds apart and no repeated push of a candidate already present at the remote ref.

### pr-39

`pr` shall take the terminal result of the `code` call [[pr-3](#pr-3)] as proving that `code` succeeded only where that result is a canonical clean or conditional success under `code`'s authored result contract for a repair without inherited design obligations:

- Take the candidate only from that result's verified and independently reviewed `finalEvaluatedRevision`, requiring a strict descendant of the published head before publication [[pr-27](#pr-27)].

### pr-43

When recording the pending report [[pr-42](#pr-42)] exits zero, `pr` shall confirm that report against the retained publication pins using `confirmOnZero: {kind: 'pr-recorded', sourceReviewId: <source-review-id>, evaluatedRevision: <evaluated-revision>, pullRequestUrl: <pull-request-url>, publishedHead: <published-head>}`, then continue as follows:

- When that result is acknowledged or replayed, clear the pending report and go to the check wait for the opening or repair head [[pr-2](#pr-2)] [[pr-5](#pr-5)].

### pr-45

When the caller supplies a request [[pr-8](#pr-8)], `pr` shall establish the ordinary request and any handoff evidence by entry type:

- Typed nested entry: Decode its leading review handoff once, reject unsupported, malformed or inapplicable frames and disagreement with typed delivery pins before any acting call, and retain the ordinary request separately from the handoff evidence.
- Direct entry: Treat the complete text as the ordinary request, including any header look-alike, and import no prior report or report identity.

### pr-46

When opening a pull request [[pr-1](#pr-1)], `pr` shall handle the pending report as follows:

- Accept a pending report only from the validated conditional CODE handoff [[pr-45](#pr-45)], retaining its source review ID, evaluated revision and complete Reviewer text independently of Judge fields and Coder prose.
- When the opening receipt confirms publication, run follow-up recording [[pr-42](#pr-42)] [[pr-43](#pr-43)] for the pending report or enter the first check wait [[pr-2](#pr-2)] if none is pending.

### pr-47

When follow-up recording [[pr-42](#pr-42)] starts or retries without a saved result, `pr` shall record and verify the complete attributed report as follows:

- Require the pending report's evaluated revision to equal the published head and read the actual body after confirming the open pull request's pinned number, URL, base repository and branch, head repository and branch, and published head [[pr-25](#pr-25)].
- When the complete attributed report is absent, append the complete Reviewer text verbatim with its evaluated revision attribution, preserving the existing body and passing all report values as inert data [[pr-26](#pr-26)].
- Confirm the complete attributed report in a separate read of the actual body under the same pins, including after a lost edit acknowledgement, and confirm an already recorded report without another edit or requiring revalidation of earlier reports.

## Verification

### pr-32

While Coder has reported the pull request open with no pending follow-up, its checks have passed on the first wait and the merge has succeeded, when the local update succeeds, a `pr` run shall:

- relay the caller's complete input to Coder once [[pr-1](#pr-1)] [[pr-8](#pr-8)] and call `code` never [[pr-3](#pr-3)];
- change no file, make no commit of its own, and leave HEAD's commit and the working tree as they were through the publication [[pr-18](#pr-18)] [[pr-19](#pr-19)];
- run the check wait, the merge and the local update in that order [[pr-2](#pr-2)] [[pr-6](#pr-6)] [[pr-7](#pr-7)], each as its one fixed command decided by the exit status alone [[pr-23](#pr-23)];
- confirm the pull request merged by the permitted method and the checked-out default branch includes the merge [[pr-20](#pr-20)];
- complete, returning the pull request number and URL, the fact that it is merged, and that the local default branch includes the merge [[pr-9](#pr-9)], with no claim that a branch was deleted [[pr-17](#pr-17)].

### pr-33

A `pr` run shall observe check registration and local update outcomes as follows:

| Case | Observable result |
| --- | --- |
| Six observations ten seconds apart confirm no checks for the pinned head and no outstanding required check | The run goes on to the merge as for passed checks [[pr-24](#pr-24)] |
| GitHub returns an error, a stale commit, different delivery identities, or no checks with an outstanding requirement | The wait exits nonzero [[pr-24](#pr-24)] |
| Local changes block the checkout or fast-forward after confirmed merge | The run preserves the changes and completes with the pull request number and URL, merged status and local update false [[pr-9](#pr-9)] |

### pr-34

When Coder's result does not affirmatively support that the pull request is open, a `pr` run shall wait for no checks [[pr-2](#pr-2)] and treat that result as follows:

| Case | Observable result |
| --- | --- |
| Coder reports that the branch or its pull request was not published | `pr` fails, reporting Coder's complete result with its reason to its caller [[pr-10](#pr-10)] |
| Coder identifies an unresolved target or conflicting merge requirements | The run awaits one answer before publication and resumes the same governed call [[pr-41](#pr-41)] |
| Coder supports neither a publication outcome nor a question | `pr` selects no outcome from it, whatever its presentation format [[pr-30](#pr-30)] |

### pr-35

While the checks have failed on the first wait and `code` has succeeded [[pr-39](#pr-39)], when the checks pass on the second wait, a `pr` run shall:

- call `code` once, with the original request, the opening verification, delivery pins, diagnosis, prior attempts and coding request [[pr-3](#pr-3)] [[pr-21](#pr-21)];
- publish the fix only after `code` succeeds [[pr-4](#pr-4)] [[pr-22](#pr-22)];
- wait for the checks again only once the pull request's head is the pushed commit and any pending repair follow-up is recorded [[pr-5](#pr-5)] [[pr-31](#pr-31)] [[pr-22](#pr-22)];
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
| The checkout changes while the exact pinned PR remains eligible | Submission still targets only that checked GitHub delivery [[pr-28](#pr-28)] |
| The GitHub head, base or other pinned identity changes | PR submits nothing and reports merge unconfirmed [[pr-15](#pr-15)] [[pr-28](#pr-28)] |
| The published pull request targets a branch other than the repository default branch | No merge is attempted, and `pr` fails as for a refused merge [[pr-28](#pr-28)] [[pr-15](#pr-15)] |
| The reported pull request URL holds shell syntax | Both commands receive the URL as one literal argument [[pr-25](#pr-25)], compared as data with nothing in it executed [[pr-26](#pr-26)] |

### pr-38

A PR run shall resolve each merge and local update case as follows:

| Case | Observable result |
| --- | --- |
| A required queue and the pinned policy agree | The checked OID enters the queue and the run waits for GitHub confirmation [[pr-20](#pr-20)] [[pr-29](#pr-29)] |
| A prior submission remains accepted on re-entry or its acknowledgement was lost | The pending delivery is observed without another submission [[pr-28](#pr-28)] [[pr-29](#pr-29)] |
| GitHub confirms the exact delivery already merged on re-entry | The run proceeds to local update without submitting [[pr-6](#pr-6)] [[pr-16](#pr-16)] |
| Merge is refused, acceptance is lost, or the required method is unavailable | The run reports merge unconfirmed and skips local update [[pr-15](#pr-15)] [[pr-20](#pr-20)] |
| Work in this checkout or another worktree blocks local update | The run preserves that work and reports merged with local update false [[pr-7](#pr-7)] [[pr-16](#pr-16)] |
| A branch contains local work, is a base for another open PR, or cleanup safety is unclear | The branch is retained and the merge and local update results stand [[pr-7](#pr-7)] [[pr-17](#pr-17)] |

### pr-48

When the integration suite drives PR through opening, recording and repair, it shall verify the following:

| Case | Observable result |
| --- | --- |
| A new or reused PR opens from a matching conditional CODE handoff | PR records only the complete implementation report at its evaluated revision and confirms the pinned body before starting the initial wait [[pr-46](#pr-46)] [[pr-42](#pr-42)] [[pr-43](#pr-43)] [[pr-47](#pr-47)] |
| A typed handoff is invalid or disagrees with the delivery pins, or its scope or revision conflicts with the candidate | Publication stops before a push [[pr-45](#pr-45)] [[pr-1](#pr-1)] |
| A direct request includes a frame look-alike or a previous report | PR treats the request as ordinary text and can publish with current independent review and passing verification without importing a report [[pr-45](#pr-45)] [[pr-1](#pr-1)] |
| Recording receives a partial or longer report frame, then loses the acknowledgement of its edit | PR preserves the existing body, including earlier reports, and confirms only the complete exact new frame. Retry confirms that frame without another edit [[pr-47](#pr-47)] |
| The PR pins change or the readback cannot confirm the complete report | PR returns the open pull request's number and URL with `follow-up-unrecorded` before starting checks [[pr-47](#pr-47)] [[pr-44](#pr-44)] |
| A conditional opening is followed by a clean repair, including a restored run | The acknowledged opening recording consumes the pending report and the clean repair waits without a new recording [[pr-43](#pr-43)] [[pr-22](#pr-22)] |
| A conditional repair is published | PR records the repair's own report at the newly confirmed head before the post-repair wait [[pr-22](#pr-22)] [[pr-42](#pr-42)] [[pr-43](#pr-43)] |
