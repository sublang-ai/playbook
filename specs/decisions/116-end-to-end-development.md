<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-116: DEV carries a change to a verified merge

## Status

Accepted (2026-12-08), revised (2026-12-29).
Amends [DR-044](044-dev-planning-workflow.md), [DR-050](050-pull-request-delivery.md), [DR-061](061-dev-analyst-plans-the-path.md), [DR-102](102-code-reviews-the-intent-once.md).
Amended by [DR-118](118-review-at-the-round-bound.md), [DR-122](122-pr-follows-github.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

Boss wants to state a goal and audit the result of a development run.
Ordinary requests ended locally, CODE could finish without executing all the tests in the intent record, and a PR stopped after one unsuccessful repair.
The first attempt at this change stopped at BRANCH because the Spex IDE had created three untracked files in the project.
Switching to a new branch at the same commit would have preserved all three.
Requiring an intent record for every change later gave a one-line fix a record that only repeated its request and tests, with an extra commit and agent turn.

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

On both delivery paths CODE's own rule decides whether the change carries an IR, and DEV adds no requirement for one.
CODE continues an existing unfinished IR, creates one when the request asks for one or the work needs several commits, and otherwise implements the change directly.
The request sets the task scope under [DR-102](102-code-reviews-the-intent-once.md).
All checks required by the request remain mandatory.
An IR's acceptance criteria and Verification tests apply except where they depend on a deferred task and the request does not require them.
Coder reports each pending criterion or test with the task it depends on, so REVIEW can distinguish it from missing evidence for required work.
Before completing implementation, Coder fixes failures and records passing results for every required check using inputs that represent the committed change without depending on unrelated local edits.
The final phase commit records the checks and identifies the IR where there is one.
DEV requests one final review through CODE of the entire authorized delivery, including any design and review-fix commits as well as CODE's implementation.
A review fix that changes test inputs requires fresh evidence within that REVIEW, so the passing results cover the exact revision delivered.
DEV requests DECIDE's independent design review for the next implementation task and permits that task to take on remaining nonblocking corrections whose intent is settled under [DR-118](118-review-at-the-round-bound.md).
Local and PR delivery require that clean whole-change assessment and passing verification for the exact revision delivered under [DR-118](118-review-at-the-round-bound.md).

### The first commit

In a folder without a commit, CODE and DECIDE establish an empty first commit by their own steps at their start ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
They initialize Git only when there is no enclosing worktree, and preserve the real index and files, including staged content in an unborn repository.
Planning, discussion and inspection need no commit.
BRANCH, REVIEW and PR require an existing commit and check for it themselves.
REVIEW resolves the requested scope and PR confirms the reviewed branch and revision against delivery evidence.

### Pre-existing work

BRANCH and PR can operate with staged, unstaged and untracked changes.
BRANCH starts at the current commit.
PR publishes the exact reviewed commit.
Both preserve the local changes.
A player builds on those changes only as the task requires.
A step that must commit is told to leave each as it is, or to commit it where the work builds on it and name it, and no check judges what became of it ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
When inclusion or displacement requires a choice of scope, ask one question naming the affected work and alternatives.

### Checks and merge

On every PR entry the attached non-default branch and its HEAD are candidates for publication only after a clean assessment and passing verification cover the entire proposed change at that OID.
Before pushing, PR resolves the merge method from Boss's instructions and repository requirements, asking one question if they conflict.
PR identifies the intended pull request and recognizes work already done under [DR-122](122-pr-follows-github.md).
The accepted opening result supplies the GitHub destination and branch, with a merge policy where submission is authorized.
PR's own step reads the head before the opening ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
An actionable check failure goes to CODE with the original delivery scope and verification obligations.
PR requires a clean implementation assessment and passing verification at CODE's exact `finalEvaluatedRevision` under [DR-118](118-review-at-the-round-bound.md).
Only that revision, once pushed and confirmed by GitHub, replaces the published head.
One transient observation may restart the wait per published revision, including across resumption.
Each further repair needs evidence for an actionable remedy that prior attempts have not exhausted.
Different failures can surface in succession, so there is no fixed count of repairs.
When the wait allowance is spent and no actionable remedy remains, PR reports the blocker and pull-request URL.
Direct merge requires the verified head, the intended default base and passing checks.
GitHub enforces the conditions of an earlier auto-merge request under [DR-122](122-pr-follows-github.md).
PR honors a merge method required by Boss or the repository, including this project's merge-commit policy in [DR-095](095-merge-on-green.md).
PR uses the queue where the base requires one.
Outside a queue, when the method is open, PR chooses the first permitted method in the order merge commit, squash, rebase so repositories that restrict merge commits can still accept delivery.
A base rule that changes after publication and prevents the pinned method is a delivery blocker.
A queued merge remains in progress until GitHub confirms the intended PR merged or PR observes a merge blocker [[playbook-47](../packages/playbook.md#playbook-47)].
On re-entry after an interrupted fix push or merge, PR checks GitHub first and acts only on work still outstanding for the pinned head.
GitHub's confirmation establishes delivery.
Safe local checkout, fast-forward and cleanup have a separate outcome so a blocked checkout cannot obscure a completed merge.

## Consequences

- A local run and a PR run produce the same reviewed, verified implementation. Publication starts only on the PR route and only after that evidence exists.
- A new project can start with existing files. Its first project-content commit records the files the task needs, and unrelated files can remain local throughout delivery.
- A CI repair is another coding request with its own review. Each coding run receives its one review after implementation finishes.
