<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# branch: Branch

## Intent

`branch` prepares one delivery at the current commit, by creating and attaching a new delivery branch or by verifying explicit continuation on a named existing branch.
It ends when it returns its result to the caller or parks as failed.

Roles:

- Coder

## External Behavior

### branch-2

When the caller starts `branch`, the caller shall supply a development request that names a GitHub issue (number or URL) or, when no issue is named, describes the work, together with any intended delivery repository and base and any other relevant context.

### branch-3

When [[branch-15](#branch-15)] ends with `branched`, `branch` shall return `{status:'branched',branch,baseRevision,issueSummary}` after confirmed creation, with `branch` and `issueSummary` as retained [[branch-24](#branch-24)] and `baseRevision` as [[branch-32](#branch-32)] states.

### branch-17

When [[branch-16](#branch-16)] ends with `continued`, `branch` shall return `{status:'continued',branch,baseRevision,issueSummary}` after verified continuation, with `branch` and `issueSummary` as retained [[branch-24](#branch-24)] and `baseRevision` as [[branch-32](#branch-32)] states.

### branch-4

When [[branch-1](#branch-1)] ends with `refused`, `branch` shall return `{status:'refused',coderOutput}`, with Coder's complete report as `coderOutput`, and stop.

### branch-18

When [[branch-14](#branch-14)] ends with `checksRefused`, `branch` shall refuse the chosen operation without checkout and return `{status:'refused',reason}` with `new-branch-checks-failed` as `reason`.

### branch-21

When [[branch-16](#branch-16)] ends with `checksRefused`, `branch` shall refuse the chosen operation without checkout and return `{status:'refused',reason}` with `continuation-checks-failed` as `reason`.

### branch-19

When [[branch-15](#branch-15)] ends with `checkoutUnconfirmed`, `branch` shall report the branch, leave checkout unconfirmed and return `{status:'checkout-unconfirmed',branch}`, with `branch` as retained [[branch-24](#branch-24)].

### branch-22

When [[branch-20](#branch-20)] ends with `noCommit`, `branch` shall park as failed: "Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry."

### branch-32

`branch` shall return as `baseRevision` the entry revision [[branch-7](#branch-7)], which [[branch-20](#branch-20)] produces as `baseRevision`.

### branch-23

`branch` shall return no result [[branch-3](#branch-3)] [[branch-17](#branch-17)] [[branch-4](#branch-4)] [[branch-18](#branch-18)] [[branch-21](#branch-21)] [[branch-19](#branch-19)] that has another property.

### branch-26

`branch` shall keep what the commands [[branch-14](#branch-14)] [[branch-15](#branch-15)] [[branch-16](#branch-16)] print out of the workflow result.

### branch-5

`branch` shall preserve the index and all staged, unstaged and untracked content.

### branch-13

`branch` shall own no commit and shall never pull, reset, stash or move to a different commit.

## Internal Behavior

### branch-20

When the caller gives the request [[branch-2](#branch-2)], Captain shall run:

> commit=$(git rev-parse -q --verify 'HEAD^{commit}') ||
>   { echo 'Git can read no commit at HEAD: this work needs one.' >&2; exit 1; }
> printf %s "$commit"

Results:
- `commitRead`: The command exited with status zero. Output shall include `baseRevision: <standard output>`.
- `noCommit`: The command exited with a nonzero status.

### branch-1

When [[branch-20](#branch-20)] ends with `commitRead`, Captain shall relay the complete caller input in quotes to Coder, along with the following instruction:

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
- `newBranch`: Coder's reply affirmatively supports, independent of its presentation, the choice of a new branch. Output shall include `branch: <proposed new branch name>`, `issueNumber: <issue number as a nonnegative JSON safe integer or a nonempty string of ASCII decimal digits, 0 for no issue>`, `issueSummary: <one-sentence summary of the issue and its comments or the request>`, `deliveryRemote: <delivery remote name>`, `deliveryRepository: <HOST/OWNER/REPO>`, and `deliveryBase: <requested default branch, or :default if no base was supplied>`.
- `continueBranch`: Coder's reply affirmatively supports, independent of its presentation, the choice of continuation on a named existing branch. Output shall include `branch: <exact name of the existing branch, including any slashes>`, `issueSummary: <one-sentence summary of the issue and its comments or the request>`, `deliveryRemote: <delivery remote name>`, `deliveryRepository: <HOST/OWNER/REPO>`, and `deliveryBase: <requested default branch, or :default if no base was supplied>`.
- `refused`: Coder's reply affirmatively supports, independent of its presentation, a refusal with its reason. Output shall include `coderOutput: <verbatim final text>`.

### branch-14

When [[branch-1](#branch-1)] ends with `newBranch`, Captain shall run:

> branch='<branch>'
> revision='<base-revision>'
> remote='<delivery-remote>'
> repository='<delivery-repository>'
> base='<delivery-base>'
> issue='<issue-number>'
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
> ' -- "$branch" "$revision" "$remote" "$repository" "$base" "$issue"

Results:
- `nameAvailable`: The command exited with status zero.
- `checksRefused`: The command exited with a nonzero status.

### branch-15

When [[branch-14](#branch-14)] ends with `nameAvailable`, Captain shall run:

> branch='<branch>'
> revision='<base-revision>'
> remote='<delivery-remote>'
> repository='<delivery-repository>'
> base='<delivery-base>'
> issue='<issue-number>'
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
> ' -- "$branch" "$revision" "$remote" "$repository" "$base" "$issue"

Results:
- `branched`: The command exited with status zero.
- `checkoutUnconfirmed`: The command exited with a nonzero status.

### branch-16

When [[branch-1](#branch-1)] ends with `continueBranch`, Captain shall run:

> branch='<branch>'
> revision='<base-revision>'
> remote='<delivery-remote>'
> repository='<delivery-repository>'
> base='<delivery-base>'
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
> ' -- "$branch" "$revision" "$remote" "$repository" "$base"

Results:
- `continued`: The command exited with status zero.
- `checksRefused`: The command exited with a nonzero status.

### branch-6

When Boss answers a question Coder asked in [[branch-1](#branch-1)], `branch` shall resume the same naming decision with Boss's answer.

### branch-8

`branch` shall accept from [[branch-1](#branch-1)] only a choice, refusal or question affirmatively supported by Coder's reply, independent of its presentation.

### branch-24

When [[branch-1](#branch-1)] ends with either choice, `branch` shall retain the name, summary and destination.

### branch-7

When [[branch-1](#branch-1)] ends with either choice, `branch` shall take as the entry revision the commit that [[branch-20](#branch-20)] prints.

### branch-25

When [[branch-1](#branch-1)] ends with `newBranch`, `branch` shall accept `issueNumber` as a nonnegative JSON safe integer or a nonempty string of ASCII decimal digits and store its unpadded decimal string for both scripts [[branch-14](#branch-14)] [[branch-15](#branch-15)], with `0` denoting no issue.

### branch-27

`branch` shall never take an existing branch as proof that a previous attempt [[branch-15](#branch-15)] succeeded.

### branch-28

When [[branch-15](#branch-15)] makes an attempt, `branch` shall recheck before that attempt, create and attach the branch, and confirm its identity and commit.

### branch-29

When an input is invalid or a lookup errors in [[branch-14](#branch-14)], [[branch-15](#branch-15)] or [[branch-16](#branch-16)], `branch` shall fail the step.

### branch-30

`branch` shall never fall back between the new branch path [[branch-14](#branch-14)] [[branch-15](#branch-15)] and the continuation path [[branch-16](#branch-16)].

## Verification

### branch-9

While every command exits with status zero, when the caller gives a request [[branch-2](#branch-2)] for which Coder chooses a new branch, the run shall show these, in order:

1. The commit at HEAD is read [[branch-20](#branch-20)] and Coder is prompted once with the complete caller input [[branch-1](#branch-1)].
2. The choice is accepted on Coder's reply [[branch-8](#branch-8)], with the name, summary and destination retained [[branch-24](#branch-24)] and the issue number stored [[branch-25](#branch-25)].
3. The new branch checks run [[branch-14](#branch-14)], then the creation step, which rechecks first [[branch-15](#branch-15)] [[branch-28](#branch-28)].
4. `branch` returns the `branched` result [[branch-3](#branch-3)], whose `baseRevision` is the commit read at the start [[branch-7](#branch-7)] [[branch-32](#branch-32)], with no other property [[branch-23](#branch-23)] and nothing the commands printed [[branch-26](#branch-26)].
5. The index and all staged, unstaged and untracked content are as before [[branch-5](#branch-5)], and nothing was pulled, reset, stashed or moved to a different commit [[branch-13](#branch-13)].

### branch-31

While every command exits with status zero, when the caller gives a request [[branch-2](#branch-2)] for which Coder chooses continuation, the run shall show these, in order:

1. The commit at HEAD is read [[branch-20](#branch-20)] and Coder is prompted once with the complete caller input [[branch-1](#branch-1)].
2. The continuation checks run [[branch-16](#branch-16)], and no new branch command runs [[branch-30](#branch-30)].
3. `branch` returns the `continued` result [[branch-17](#branch-17)], whose `baseRevision` is the commit read at the start [[branch-32](#branch-32)], with no other property [[branch-23](#branch-23)].
4. The index and all staged, unstaged and untracked content are as before [[branch-5](#branch-5)], and nothing was pulled, reset, stashed or moved to a different commit [[branch-13](#branch-13)].

### branch-10

When a step of the run does not succeed, the run shall show the matching case and never fall back to the other path [[branch-30](#branch-30)]:

| Case | What the run shows |
| --- | --- |
| No commit can be read at HEAD | `branch` parks as failed with the stated message and Coder is not prompted [[branch-22](#branch-22)] |
| Coder refuses | `branch` returns `{status:'refused',coderOutput}` with Coder's complete report and stops [[branch-4](#branch-4)] |
| A new branch check fails, an invalid input or lookup error included | the step fails [[branch-29](#branch-29)] and `branch` returns `{status:'refused',reason}` with `new-branch-checks-failed`, without checkout [[branch-18](#branch-18)] |
| A continuation check fails, an invalid input or lookup error included | the step fails [[branch-29](#branch-29)] and `branch` returns `{status:'refused',reason}` with `continuation-checks-failed`, without checkout [[branch-21](#branch-21)] |
| The checkout step is unsuccessful, the branch existing already included | `branch` returns `{status:'checkout-unconfirmed',branch}` [[branch-19](#branch-19)] and the existing branch is not taken as an earlier success [[branch-27](#branch-27)] |

### branch-11

While Coder has asked Boss one specific question, when Boss answers, the run shall resume the same naming decision with Boss's answer [[branch-6](#branch-6)].

### branch-12

When Coder's reply affirmatively supports no choice, refusal or question, the run shall accept none of them [[branch-8](#branch-8)].
