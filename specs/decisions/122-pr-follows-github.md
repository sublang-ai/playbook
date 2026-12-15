<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-122: PR follows the delivery GitHub shows

## Status

Accepted (2026-12-14), revised (2026-12-14).
Amends [DR-050](050-pull-request-delivery.md), [DR-116](116-end-to-end-development.md).

## Context

Four opening steps stopped on published work.
An earlier attempt had already pushed the branch, or the pull request had merged while the step was running.
Requiring a newly opened, still open pull request made the result depend on timing.
Waiting for green before asking for auto-merge also left a published change dependent on a running session.

## Decision

- Identify the delivery by destination, base, head repository, branch and reviewed revision, retaining the pull request number and URL once known.
  Look across open, closed and merged pull requests before any write and again on continuation.
  Reuse work already done.
  Ask Boss before replacing a closed delivery or reusing a branch with ambiguous history.
- Coder's opening report identifies the work, whatever word Coder used for it.
  PR reads GitHub to decide whether to wait, diagnose, merge or finish.
  A report of a completed merge warrants a read-only check even when the original review evidence cannot be reconstructed.
  It authorizes no publication or merge.
  Every new publication and merge request still requires the clean review and verification of [DR-116](116-end-to-end-development.md).
- Ask GitHub for auto-merge immediately on each confirmed publication where it can enforce the required conditions [[1]].
  Supply the expected head and honor the same method and queue rules as for a checked merge [[2]].
  GitHub gates an accepted request on its required reviews and checks, including the full gate for this repository under [DR-095](095-merge-on-green.md).
  Without acceptance, keep the existing check and merge path.
- Observe a compatible pending request through outstanding checks, reviews and base updates.
  Recognize the exact merge during waits and diagnosis and before reporting any failure of checks, repair or repair publication.
  Only the existing merge confirmation establishes delivery under [DR-117](117-close-a-delivered-run.md).
  The caller receives the same result on direct and nested use under [DR-118](118-review-at-the-round-bound.md).

## Consequences

- PR leaves a standing request in place on interruption, cancellation and every ending without merge confirmation.
  GitHub can merge it after PR has reported that the work was not merged.
  The next PR entry checks GitHub again and confirms an exact intervening merge before attempting further publication.
  Its expected head guards submission and gives no assurance about a later push.
  Recheck identity on every observation and never credit another head, override a withdrawal or cancel someone else's request.
- A green rollup, a queue entry and an accepted request each leave delivery outstanding.
  Confirmation after a lost reply or an early merge repeats neither publication nor submission.

## References

[1]: https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request "GitHub auto-merge and required checks"
[2]: https://docs.github.com/en/graphql/reference/pulls#enablepullrequestautomergeinput "GitHub auto-merge request inputs and queue behavior"
