<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# branch: Branch

## Intent

`branch` prepares a delivery at the current commit by creating a new branch or verifying explicit continuation on the attached branch.

Roles:

- Coder

## External Behavior

### branch-2

When a caller starts `branch`, the caller shall supply the development request, any intended delivery repository and default branch, and any relevant context, including a named issue number or URL where applicable.

### branch-3

When checkout succeeds [[branch-15](#branch-15)], `branch` shall report creation and return the exact branch name, entry revision [[branch-7](#branch-7)] and issue or request summary.

### branch-17

When continuation is verified [[branch-16](#branch-16)], `branch` shall report continuation and return the exact branch name, entry revision [[branch-7](#branch-7)] and issue or request summary without creating or switching branches.

### branch-4

When Coder refuses [[branch-1](#branch-1)], `branch` shall fail with Coder's complete report and its reason.

### branch-18

When a read-only check fails [[branch-14](#branch-14)] [[branch-16](#branch-16)], `branch` shall refuse the selected operation with its check failure reason and perform no checkout.

### branch-19

When the checkout step fails [[branch-15](#branch-15)], `branch` shall report checkout unconfirmed with the branch name.

### branch-5

`branch` shall preserve the starting HEAD commit, index and all staged, unstaged and untracked content in every outcome without pulling, resetting or stashing.

### branch-13

`branch` shall change no files and own no repository commit.

## Internal Behavior

### branch-1

When the caller gives the request [[branch-2](#branch-2)] or Boss answers Coder's question [[branch-6](#branch-6)], Captain shall relay the complete caller input in quotes (`>`) to Coder, along with the following instruction:

> Name the delivery branch in a short, read-only reply.
> Identify the delivery remote by name, its GitHub repository (HOST/OWNER/REPO) and the requested default branch, or `:default` if no base was supplied. Look up only missing remote or issue context.
> Ask Boss one specific question if the operation, destination, issue or work is ambiguous. Refuse with the reason if the destination conflicts or a named issue is missing or unreadable.
> Use issue and comment facts already read for this request. If missing, read the named issue with `gh issue view --comments --json title,body,comments`. Use its URL as given or resolve a bare number with `--repo` in the delivery repository.
> Choose continuation only when Boss explicitly asks to continue work on a named existing branch. Give its exact name, including any slashes. A mention, the current checkout or a collision alone never authorizes reuse.
> Otherwise propose a new `issue-N-short-kebab-slug` for issue N or a short kebab-case request slug without an issue. Give the issue number or 0 for no issue.
> State the choice and summarize the issue and its comments or the request in one sentence. Leave all checks and checkout to the workflow. Do not change files, refs or commits.
>
> > Original request: <caller-input>

Results:
- `newBranch`: Coder proposes a fresh branch with a short kebab-case slug, prefixed by issue-N- for issue N. Output shall include `branch: <exact proposed name>`, `issueNumber: <nonnegative JSON safe integer or nonempty ASCII decimal digit string, 0 without an issue>`, `baseRevision: <entry revision from repository authority>`, `issueSummary: <concise issue and comment or request summary>`, `deliveryRemote: <Git remote name>`, `deliveryRepository: <HOST/OWNER/REPO>`, and `deliveryBase: <requested default branch or :default when unspecified>`.
- `continueBranch`: Coder identifies an explicit request from Boss to continue on a named existing branch. A mention, a checkout or a collision alone is insufficient. Output shall include `branch: <exact name requested by Boss>`, `baseRevision: <entry revision from repository authority>`, `issueSummary: <concise issue and comment or request summary>`, `deliveryRemote: <Git remote name>`, `deliveryRepository: <HOST/OWNER/REPO>`, and `deliveryBase: <requested default branch or :default when unspecified>`.
- `refused`: Coder reports the reason for refusal, such as a missing or unreadable issue or a conflicting destination. Output shall include `coderOutput: <verbatim final text>`.

### branch-14

When Coder proposes a new branch [[branch-1](#branch-1)], Captain shall run:

> node -e '
> const { spawnSync } = require("node:child_process");
> const [branch, revision, remote, repository, base, issue] = process.argv.slice(1);
> function fail(reason) {
>   console.error(reason);
>   process.exit(1);
> }
> function run(tool, ...args) {
>   const result = spawnSync(tool, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
>   if (result.status !== 0 || result.error) fail(tool + " " + args[0] + " failed");
>   return result.stdout;
> }
> const git = (...args) => run("git", ...args);
> const ref = "refs/heads/" + branch;
> function checkHead() {
>   if (git("rev-parse", "--verify", "HEAD^{commit}") !== revision + "\n") fail("HEAD changed");
> }
> checkHead();
> git("check-ref-format", ref);
> if (git("check-ref-format", "--branch", branch) !== branch + "\n") fail("Invalid branch name");
> if (!/^[a-z0-9][a-z0-9.-]*\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository) ||
>     !remote || remote.startsWith("-") || !base) fail("Invalid destination");
> const [host, owner, name] = repository.split("/");
> const push = git("remote", "get-url", "--push", "--all", "--", remote).replace(/\n$/, "");
> const urls = ["https://" + repository, "ssh://git@" + repository, "git@" + host + ":" + owner + "/" + name];
> if (!urls.some(url => [url, url + ".git"].some(value => value.toLowerCase() === push.toLowerCase())))
>   fail("Push destination mismatch");
> run("gh", "auth", "status", "--hostname", host);
> const repo = JSON.parse(run("gh", "repo", "view", repository, "--json", "nameWithOwner,defaultBranchRef"));
> const target = repo.defaultBranchRef?.name;
> if (typeof repo.nameWithOwner !== "string" || repo.nameWithOwner.toLowerCase() !== (owner + "/" + name).toLowerCase() ||
>     typeof target !== "string" || !target.trim() || (base !== ":default" && base !== target))
>   fail("Repository or default branch mismatch");
> if (!/^(0|[1-9][0-9]*)$/.test(issue) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(branch) ||
>     (issue !== "0" && !branch.startsWith("issue-" + issue + "-"))) fail("Invalid new branch name");
> if (git("for-each-ref", "--format=%(refname)", "--", ref) !== "") fail("Local branch already exists");
> if (git("ls-remote", "--get-url", "--", push) !== push + "\n") fail("Push URL was redirected");
> if (git("ls-remote", "--heads", "--", push, ref) !== "") fail("Remote branch already exists");
> checkHead();
> ' -- '<branch>' '<base-revision>' '<delivery-remote>' '<delivery-repository>' '<delivery-base>' '<issue-number>'

Results:
- `nameAvailable`: The command exited with status zero.
- `checksRefused`: The command exited with a nonzero status.

### branch-15

When the new branch checks pass [[branch-14](#branch-14)], Captain shall run:

> node -e '
> const { spawnSync } = require("node:child_process");
> const [branch, revision, remote, repository, base, issue] = process.argv.slice(1);
> function fail(reason) {
>   console.error(reason);
>   process.exit(1);
> }
> function run(tool, ...args) {
>   const result = spawnSync(tool, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
>   if (result.status !== 0 || result.error) fail(tool + " " + args[0] + " failed");
>   return result.stdout;
> }
> const git = (...args) => run("git", ...args);
> const ref = "refs/heads/" + branch;
> function checkHead() {
>   if (git("rev-parse", "--verify", "HEAD^{commit}") !== revision + "\n") fail("HEAD changed");
> }
> checkHead();
> git("check-ref-format", ref);
> if (git("check-ref-format", "--branch", branch) !== branch + "\n") fail("Invalid branch name");
> if (!/^[a-z0-9][a-z0-9.-]*\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository) ||
>     !remote || remote.startsWith("-") || !base) fail("Invalid destination");
> const [host, owner, name] = repository.split("/");
> const push = git("remote", "get-url", "--push", "--all", "--", remote).replace(/\n$/, "");
> const urls = ["https://" + repository, "ssh://git@" + repository, "git@" + host + ":" + owner + "/" + name];
> if (!urls.some(url => [url, url + ".git"].some(value => value.toLowerCase() === push.toLowerCase())))
>   fail("Push destination mismatch");
> run("gh", "auth", "status", "--hostname", host);
> const repo = JSON.parse(run("gh", "repo", "view", repository, "--json", "nameWithOwner,defaultBranchRef"));
> const target = repo.defaultBranchRef?.name;
> if (typeof repo.nameWithOwner !== "string" || repo.nameWithOwner.toLowerCase() !== (owner + "/" + name).toLowerCase() ||
>     typeof target !== "string" || !target.trim() || (base !== ":default" && base !== target))
>   fail("Repository or default branch mismatch");
> if (!/^(0|[1-9][0-9]*)$/.test(issue) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(branch) ||
>     (issue !== "0" && !branch.startsWith("issue-" + issue + "-"))) fail("Invalid new branch name");
> if (git("for-each-ref", "--format=%(refname)", "--", ref) !== "") fail("Local branch already exists");
> if (git("ls-remote", "--get-url", "--", push) !== push + "\n") fail("Push URL was redirected");
> if (git("ls-remote", "--heads", "--", push, ref) !== "") fail("Remote branch already exists");
> checkHead();
> git("switch", "-c", branch);
> if (git("symbolic-ref", "--quiet", "HEAD") !== ref + "\n") fail("Named branch is not checked out");
> checkHead();
> ' -- '<branch>' '<base-revision>' '<delivery-remote>' '<delivery-repository>' '<delivery-base>' '<issue-number>'

Results:
- `branched`: The command exited with status zero.
- `checkoutUnconfirmed`: The command exited with a nonzero status.

### branch-16

When Coder identifies explicit continuation [[branch-1](#branch-1)], Captain shall run:

> node -e '
> const { spawnSync } = require("node:child_process");
> const [branch, revision, remote, repository, base, issue] = process.argv.slice(1);
> function fail(reason) {
>   console.error(reason);
>   process.exit(1);
> }
> function run(tool, ...args) {
>   const result = spawnSync(tool, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
>   if (result.status !== 0 || result.error) fail(tool + " " + args[0] + " failed");
>   return result.stdout;
> }
> const git = (...args) => run("git", ...args);
> const ref = "refs/heads/" + branch;
> function checkHead() {
>   if (git("rev-parse", "--verify", "HEAD^{commit}") !== revision + "\n") fail("HEAD changed");
> }
> checkHead();
> git("check-ref-format", ref);
> if (git("check-ref-format", "--branch", branch) !== branch + "\n") fail("Invalid branch name");
> if (!/^[a-z0-9][a-z0-9.-]*\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repository) ||
>     !remote || remote.startsWith("-") || !base) fail("Invalid destination");
> const [host, owner, name] = repository.split("/");
> const push = git("remote", "get-url", "--push", "--all", "--", remote).replace(/\n$/, "");
> const urls = ["https://" + repository, "ssh://git@" + repository, "git@" + host + ":" + owner + "/" + name];
> if (!urls.some(url => [url, url + ".git"].some(value => value.toLowerCase() === push.toLowerCase())))
>   fail("Push destination mismatch");
> run("gh", "auth", "status", "--hostname", host);
> const repo = JSON.parse(run("gh", "repo", "view", repository, "--json", "nameWithOwner,defaultBranchRef"));
> const target = repo.defaultBranchRef?.name;
> if (typeof repo.nameWithOwner !== "string" || repo.nameWithOwner.toLowerCase() !== (owner + "/" + name).toLowerCase() ||
>     typeof target !== "string" || !target.trim() || (base !== ":default" && base !== target))
>   fail("Repository or default branch mismatch");
> if (branch === target) fail("Cannot continue on the default branch");
> if (git("symbolic-ref", "--quiet", "HEAD") !== ref + "\n") fail("Named branch is not checked out");
> checkHead();
> ' -- '<branch>' '<base-revision>' '<delivery-remote>' '<delivery-repository>' '<delivery-base>'

Results:
- `continued`: The command exited with status zero.
- `checksRefused`: The command exited with a nonzero status.

### branch-6

When Boss answers Coder's question, `branch` shall resume the naming decision [[branch-1](#branch-1)] with that answer.

### branch-7

`branch` shall take the entry revision from the accepted naming decision's unchanged repository receipt [[branch-1](#branch-1)].
For a new branch, retain the issue number as an unpadded decimal string for both scripts [[branch-14](#branch-14)] [[branch-15](#branch-15)].

### branch-8

`branch` shall require affirmative support in Coder's reply [[branch-1](#branch-1)] regardless of presentation and route each mechanical step solely by its exit status, keeping diagnostics in the script record.

## Verification

### branch-9

On clean and dirty worktrees, a successful run shall use one naming call [[branch-1](#branch-1)] with the full request [[branch-2](#branch-2)], verify creation [[branch-14](#branch-14)] [[branch-15](#branch-15)] or continuation [[branch-16](#branch-16)] and return the corresponding result [[branch-3](#branch-3)] [[branch-17](#branch-17)] with the receipt's revision [[branch-7](#branch-7)], preserving the commit and local work [[branch-5](#branch-5)] [[branch-13](#branch-13)].

### branch-10

A failed run shall distinguish a naming refusal [[branch-4](#branch-4)], failed checks [[branch-18](#branch-18)] and an unconfirmed checkout [[branch-19](#branch-19)], without falling back to the other operation.

### branch-11

When Boss resolves an ambiguity, the run shall repeat the naming decision with the answer [[branch-6](#branch-6)].

### branch-12

The run shall require an explicit choice and the corresponding successful script exits before reporting a prepared branch [[branch-8](#branch-8)].
