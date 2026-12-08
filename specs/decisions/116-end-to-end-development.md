<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-116: DEV carries a change to a verified merge

## Status

Accepted (2026-12-08).
Amends [DR-044](044-dev-planning-workflow.md), [DR-046](046-public-worktree-host-capabilities.md), [DR-050](050-pull-request-delivery.md), [DR-061](061-dev-analyst-plans-the-path.md), [DR-102](102-code-reviews-the-intent-once.md).

## Context

Boss wants to state a goal and audit the result of a development run.
Ordinary requests ended locally, CODE could finish without executing all the tests in the intent record, and a PR stopped after one unsuccessful repair.
The first attempt at this change stopped at BRANCH because the Spex IDE had created three untracked files in the project.
Switching to a new branch at the same commit would have preserved all three.

## Decision

### Delivery

DEV keeps its six planning outcomes.
The Analyst chooses CODE or DECIDE then CODE according to whether the work needs a design decision.
For either choice, the pull-request path is the default.
The plain path applies only when Boss requests local work or the repository has no remote.
A named issue supplies context from the issue and its comments.
A delivery obstacle goes to Boss only when there is a choice to make, such as identifying the intended remote, authorizing otherwise unrelated local commits in the PR, restoring GitHub access or choosing local work.
Discussion alone authorizes no repository change.

### Intent and verification

On both delivery paths CODE creates or continues an IR, even for one task.
Standalone CODE keeps its direct path for a one-commit change.
Before completing implementation, the Coder fixes failures and records passing results for every test the IR's Verification names, using inputs that represent the committed change without depending on unrelated local edits.
The final phase commit identifies the IR and records the checks.
CODE calls REVIEW once over all its implementation commits.
A review fix that changes test inputs requires fresh evidence within that REVIEW, so the passing results cover the exact revision delivered.
DECIDE retains its independent design review.

### Repository entry

Direct and nested packaged SDLC workflows use the same host entry rule and the nearest enclosing worktree.
Before the first authorized CODE authoring phase or DECIDE synthesis in a folder without a commit, it establishes an empty root commit, initializing Git at the prospective root only when there is no enclosing worktree.
Host setup has its own attribution and precedes the player's baseline.
It preserves the real index and files, including staged content in an unborn repository.
Planning, discussion and inspection need no commit.
BRANCH needs a real base, REVIEW needs a committed scope and PR needs a reviewed branch.
Entry reports a missing target in those cases.

### Pre-existing work

BRANCH and PR can operate with staged, unstaged and untracked changes.
BRANCH starts at the current commit.
PR publishes the exact reviewed commit.
Both preserve the local changes.
A player builds on those changes only as the task requires and Boss sees what a commit carried under [DR-062](062-pre-existing-changes-are-context.md).
When inclusion or displacement requires a choice of scope, ask one question naming the affected work and alternatives.

### Checks and merge

PR opens or reuses the intended pull request, watches the published head and diagnoses a failed wait against that same head.
An actionable failure goes to CODE with the original verification obligations.
A successful repair is pushed and checked again.
For an external blocker or a repeated failure with no new remedy, PR reports the reason and the pull-request URL.
Merge requires the verified head, the intended default base and passing checks.
A queued merge remains in progress until GitHub confirms the intended PR merged or reports an obstacle.
GitHub's confirmation establishes delivery.
Safe local checkout, fast-forward and cleanup have a separate outcome so a blocked checkout cannot obscure a completed merge.

## Consequences

- A local run and a PR run produce the same reviewed, verified implementation. Publication starts only on the PR route and only after that evidence exists.
- A new project can start with existing files. Its first project-content commit records the files the task needs, and unrelated files can remain local throughout delivery.
- A CI repair is another coding request with its own review. Each coding run receives its one review after implementation finishes.
