<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# branch: Branch

## Intent

`branch` prepares pull-request delivery of one development request by having Coder create and check out a new branch at the current commit, and ends when the branch exists or Coder reports why none was created.

Roles:

- Coder

## External Behavior

### branch-2

When a caller starts `branch`, the caller shall supply:

- a development request that names a GitHub issue (number or URL) or, when no issue is named, describes the work;
- any intended delivery repository and base from the request or planning result, and any other relevant context.

### branch-3

When Coder affirmatively reports that it created the new branch from the current commit and checked it out [[branch-1](#branch-1)], `branch` shall complete and return to its caller:

- the exact branch name;
- the exact base revision [[branch-7](#branch-7)];
- the issue summary.

### branch-4

When Coder affirmatively reports that it created no branch and gives the failure with its reason [[branch-1](#branch-1)], `branch` shall fail with no branch created and report Coder's complete result with its reason to its caller.

### branch-5

`branch` shall preserve the starting HEAD commit, the index, and all staged, unstaged, and untracked content in every outcome.

### branch-13

`branch` shall change no files and own no repository commit.

## Internal Behavior

### branch-1

When the caller gives the request [[branch-2](#branch-2)] or Boss answers Coder's question [[branch-6](#branch-6)], Captain shall relay the complete caller input in quotes (`>`) to Coder, along with the following instruction:

> Prepare a new branch for this work without changing any file or making any commit.
> Record the starting HEAD commit. Identify the GitHub repository from the delivery remote's push URL and confirm that `gh` is authenticated for its host.
> Query that repository with `gh repo view HOST/OWNER/REPO --json nameWithOwner,defaultBranchRef`. Confirm that the repository and default branch match any destination in the request or planning result.
> If the destination, issue, or work is ambiguous, ask Boss one specific question before creating anything.
> If an issue is named, read it with `gh issue view --comments --json title,body,comments`. Use the issue URL as given, or resolve a bare issue number in the confirmed repository with `--repo`.
> Name the branch `issue-N-short-kebab-slug` for issue number N, otherwise a short kebab-case slug of the request.
> Check that the name is free both locally and on the delivery remote. If a check fails, the repository or default branch differs from the intended destination, or the name is taken, create nothing and report the reason.
> Create and check out the new branch at the starting HEAD commit. Preserve all staged, unstaged, and untracked changes exactly as found. Do not pull, reset, stash, or move HEAD to another commit.
> Report the exact branch name, the commit it was created from, and a concise summary of the issue and its comments, or of the request when no issue is named.
>
> > Original request: <caller-input>

Results:
- `branched`: Coder affirmatively reported that it created the new branch from the current commit and checked it out, with the exact branch name and a concise summary of the issue and its comments, or of the request when no issue is named; the absence of a reported obstacle is not support. The branch workflow is then complete and returns the exact branch name, the exact base revision taken from repository authority, and the issue summary to its caller. Output shall include `branch: <exact branch name>`, `baseRevision: <exact base revision from repository authority, not from Coder's prose>`, and `issueSummary: <concise summary of the issue and its comments, or of the request when no issue is named>`.
- `refused`: Coder affirmatively reported that it created no branch and gave the failure with its reason, such as missing GitHub authentication, a repository or default branch that conflicts with the intended destination, an unreadable issue, or a branch name already taken locally or on the delivery remote. The branch workflow then fails and reports Coder's complete result with its reason to its caller; no branch was created. Output shall include `coderOutput: <verbatim final text>`.

### branch-6

When Boss answers Coder's question about the destination, issue, or work, `branch` shall resume the behavior that raised the question [[branch-1](#branch-1)] with that answer.

### branch-7

`branch` shall take the base revision from repository authority, not from Coder's prose.

### branch-8

`branch` shall select an outcome [[branch-3](#branch-3)] [[branch-4](#branch-4)] only on affirmative support in Coder's result [[branch-1](#branch-1)]:

- the absence of a reported obstacle is not support for a created branch;
- no outcome depends on a fixed presentation format of Coder's reply.

## Verification

### branch-9

On either a clean or a dirty worktree, when Coder affirmatively reports creating and checking out the branch at the starting HEAD, a `branch` run shall:

- prompt Coder once, relaying the caller's complete input in quotes [[branch-1](#branch-1)] [[branch-2](#branch-2)];
- return the exact branch name, the exact base revision and the issue summary to the caller [[branch-3](#branch-3)];
- take that base revision from repository authority, whatever revision Coder's reply states [[branch-7](#branch-7)];
- preserve the starting commit and all staged, unstaged, and untracked content [[branch-5](#branch-5)];
- change no files and own no repository commit [[branch-13](#branch-13)].

### branch-10

When Coder affirmatively reports that it created no branch because a destination, authentication, issue, or branch-name check failed, a `branch` run shall:

- fail with no branch created and report Coder's complete result with its reason to the caller [[branch-4](#branch-4)];
- leave HEAD's commit and the working tree as they were [[branch-5](#branch-5)].

### branch-11

While Coder is waiting for Boss to resolve an ambiguous destination, issue, or request, when Boss answers, a `branch` run shall prompt Coder again with the same instruction and the caller's complete input [[branch-1](#branch-1)], carrying Boss's answer [[branch-6](#branch-6)].

### branch-12

A `branch` run shall select its outcome on affirmative support in Coder's result alone [[branch-8](#branch-8)]:

- a reply that reports no obstacle without affirming that the branch was created does not complete the run with a branch name;
- the same result in a different presentation format yields the same outcome.
