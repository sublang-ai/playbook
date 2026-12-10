<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-102: CODE Reviews the Intent Once, in at Most Three Rounds

## Status

Accepted (2026-11-08).
Amends [DR-004](004-link-code-fsm-to-playbook-runtime.md), [DR-088](088-a-commit-outcome-takes-every-new-commit.md).
Amended by [DR-108](108-compiled-gears-is-a-spec-package.md), [DR-116](116-end-to-end-development.md), [DR-118](118-review-at-the-round-bound.md).

## Context

- CODE called REVIEW after every phase: the new-IR commit and each IR-task commit each received a full nested review, and REVIEW ran its own review-and-fix rounds until the Reviewer reported no unsettled findings, with no bound.
- A review of each task repeats the Reviewer's reading of the intent, the IR, and the specs once per task, and a Reviewer who finds something in task one and again in task two reviews the same design twice; the maintainer measured this as the dominant cost of a multi-task intent (2026-11-08).
- The intent is what the Boss asked for and what the IR records; a task is a commit-sized slice of it, and a finding about one slice is usually a finding about the intent's design, which the final task settles or exposes.
- An unbounded review loop has no terminal of its own: a Reviewer and a Coder who disagree keep exchanging rounds until the Boss interrupts, and the run publishes no meaning for that outcome.
- The former prior-phase review relay existed only because a later task's Coder saw an IR that truthfully said earlier work awaited review; with one review at the end, that statement is simply true until the end.
- Considered and declined:
  - a per-task review that skips REVIEW's fix loop and reviews only at the end: two review protocols for one artifact;
  - counting rounds in CODE: REVIEW owns the rounds and the review-fix commits, so the bound belongs where the loop runs, and DECIDE and standalone REVIEW gain the same bound for free;
  - a Boss-supplied bound: a tuning knob for a workflow property that one number has served every team.

## Decision

### 1. One review per intent

This replaces [DR-004](004-link-code-fsm-to-playbook-runtime.md) §3's review after each commit and [DR-088](088-a-commit-outcome-takes-every-new-commit.md)'s one-commit review request.
CODE shall run its phases — a direct implementation, or a new-IR phase followed by one phase per IR task, or an existing IR's remaining tasks — each ending with one `code`-owned commit, and shall call REVIEW once after the direct phase or the final IR-task phase.
A new-IR or nonfinal IR-task phase continues to the next IR-task phase without a review.
The review request names the original intent, every phase's receipt-owned commit oldest first with the resulting repository state as the scope, the final phase's Coder output, and, for an IR, the IR number.
It states the review criteria, required checks, and intended use under [DR-118](118-review-at-the-round-bound.md).
One direct implementation commit receives one review.
An IR with one task also receives one review, after its task commit.

### 2. Retired prior-phase relay

CODE freezes no prior-phase review record and relays none to a later IR-task phase.
The later IR-task prompt instead tells the Coder that the intent's earlier phases await the one REVIEW that follows its final task, so the Coder neither asks the Boss to review them nor treats an IR's pending-review status as an obstacle.

### 3. REVIEW runs at most three rounds

REVIEW shall run at most three Reviewer rounds: the first review and one further round after each of at most two Coder dispositions, a review-fix commit or an all-rejected rebuttal alike.
A Boss interruption that restarts the first review resets the round count; one that redoes a later round keeps it.
The third round's verdict and its callers' obligations follow [DR-118](118-review-at-the-round-bound.md).

## Consequences

- Reviewer calls per intent fall from one REVIEW call per phase, each unbounded, to one REVIEW call of at most three Reviewer rounds: an intent of one new-IR phase and three tasks moves from four REVIEW calls to one.
- CODE's GEARS carry three action items ([DR-108](108-compiled-gears-is-a-spec-package.md)) — the first phase, the later IR-task phase, and the one REVIEW call — and the FSM has one nested-call state.
- The `code-prior-review` integration suite and spec items `playbook-60` and `playbook-61` retire with the prior-phase relay; their request-scoped record-maintenance case moves into the remaining CODE integration coverage.
