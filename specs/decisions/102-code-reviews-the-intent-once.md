<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-102: CODE Reviews Each Request Once, in at Most Three Rounds

## Status

Accepted (2026-11-08), revised (2026-12-29).
Amends [DR-004](004-link-code-fsm-to-playbook-runtime.md).
Amended by [DR-108](108-compiled-gears-is-a-spec-package.md), [DR-116](116-end-to-end-development.md), [DR-118](118-review-at-the-round-bound.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

- CODE called REVIEW after every phase: the new-IR commit and each IR-task commit each received a full nested review, and REVIEW ran its own review-and-fix rounds until the Reviewer reported no unsettled findings, with no bound.
- A review of each task repeats the Reviewer's reading of the intent, the IR, and the specs once per task, and a Reviewer who finds something in task one and again in task two reviews the same design twice; the maintainer measured this as the dominant cost of a multi-task intent (2026-11-08).
- Boss can split an IR across requests. When Boss requested only task 1 of 4, CODE counted the three deferred tasks and called Coder again. With no further work authorized, that call had no commit to report and CODE stopped before REVIEW.
- An unbounded review loop has no terminal of its own: a Reviewer and a Coder who disagree keep exchanging rounds until the Boss interrupts, and the run publishes no meaning for that outcome.
- The former prior-phase review relay existed only because a later task's Coder saw an IR that truthfully said earlier work awaited review; with one review at the end, that statement is simply true until the end.
- Considered and declined:
  - a per-task review that skips REVIEW's fix loop and reviews only at the end: two review protocols for one artifact;
  - counting rounds in CODE: REVIEW owns the rounds and the review-fix commits, so the bound belongs where the loop runs, and DECIDE and standalone REVIEW gain the same bound for free;
  - a Boss-supplied bound: a tuning knob for a workflow property that one number has served every team.

## Decision

### 1. One review per request

CODE implements a change directly, creates an IR and then implements its tasks, or continues an existing IR.
When continuing an IR, CODE implements the unfinished tasks selected by the request, or all unfinished tasks if the request sets no limit.
Direct implementation, IR creation and each task are separate phases, each ending with one `code`-owned commit.
The final IR-task phase is the one that completes the last requested task, even if other IR tasks remain open.
CODE calls REVIEW once after the direct phase or the final IR-task phase under [DR-004](004-link-code-fsm-to-playbook-runtime.md).
If the request leaves tasks for later, those tasks and the IR stay open.
The review request names all the requested work, including the commits after the one CODE started from up to the one its check accepted ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)), the resulting repository state, the final phase's Coder output and any IR number.
It states the review criteria, required checks, and intended use under [DR-118](118-review-at-the-round-bound.md).

### 2. Retired prior-phase relay

CODE freezes no prior-phase review record and relays none to a later IR-task phase.
The later IR-task prompt tells Coder that earlier phases of this request await the one REVIEW after its last requested task, so Coder neither asks Boss to review them nor treats an IR's pending-review status as an obstacle.

### 3. REVIEW runs at most three rounds

REVIEW shall run at most three Reviewer rounds: the first review and one further round after each of at most two Coder dispositions, a review-fix commit or an all-rejected rebuttal alike.
A Boss interruption that restarts the first review resets the round count; one that redoes a later round keeps it.
The third round's verdict and its callers' obligations follow [DR-118](118-review-at-the-round-bound.md).

## Consequences

- A request that creates an IR and implements three tasks receives one REVIEW of at most three Reviewer rounds across all four commits.
- CODE's GEARS carry three action items ([DR-108](108-compiled-gears-is-a-spec-package.md)) — the first phase, the later IR-task phase, and the one REVIEW call — and the FSM has one nested-call state.
- The `code-prior-review` integration suite and spec items `playbook-60` and `playbook-61` retire with the prior-phase relay; their request-scoped record-maintenance case moves into the remaining CODE integration coverage.
