<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-095: Merge on Green

## Status

Accepted (2026-10-23); revised (2026-12-22).
Amended by [DR-126](126-full-checks-before-the-tag.md).

## Context

The owner directed that merging be made timely while several people and agents land work on `main` at once: several branches now land on `main` in one day.
A pull request's checks run against the pull request merged with `main` as it stands, so a run goes stale the moment `main` moves, and waiting for a fresh run before each merge gives `main` time to move again.
`main` is not protected: a merge needs no check, so a red test or a duplicate spec item ID merged into `main` turns every open pull request red.
Every push to a pull request's branch queues a full run beside the runs it supersedes.
Deleting a base branch can close the pull requests stacked on it.
The suites spawn real CLI and Git processes and sync durable storage, so an assumption the CI runner does not share fails only there, a full round after the push.
A wall-clock bound is one such assumption: CPU-count scheduling once pushed four existing deadlines past their limits until the suite's workers were capped at two.
Credits naming settings as models and session links inserted by tools forced two rewrites of `main` in one week.
Commits made on GitHub bypass the local pre-push check.

## Decision

- `main` is protected: a merge into it requires the merge checks of [DR-126](126-full-checks-before-the-tag.md) and the artifact-policy status to have passed on the pull request's head, with no requirement that the branch be up to date with `main`, so a green run stands until the branch itself changes.
- A pull request merges with a merge commit by GitHub's auto-merge once its checks pass, the maintainer having asked for the merge when the pull request was ready, so no interval stands between green and merged for `main` to move in.
- The CI workflow runs one run per pull-request head: a push to the branch cancels the run of the head it supersedes, while a push to `main` cancels nothing.
- A base branch is never deleted while a pull request still targets it.
- Before a push, the developer/agent runs the pre-push check — no conflict marker left in the tree, valid messages on outgoing commits, `spex lint` and the type check — so a push never carries what the first CI minute would refuse.
- A shared Node.js validator checks outgoing commits locally and validates introduced commits, PR text and release notes in trusted workflows.
  AI credits must name the versioned model that actually ran.
- A pull request description may carry AI attribution footers: it enters no commit or release, and agent tools add such a footer on every edit, so rejecting it blocks merges without protecting history.
  Titles, which become merge commit messages, and the rest of the description keep the release notes' rules.
- A test a change adds or changes is deterministic by construction: it takes no order from a tool's or a directory's listing but sorts both sides or reads the order its subject promises, bounds no step by wall-clock time but by the event the behavior names, counts no tool's calls exactly but asserts where they went, and scripts a fault to outlast every call that may consume it before the call under test.

## Consequences

- A red test on `main` blocks every merge until `main` is fixed, which is what keeps `main` green: a fix for `main` is a pull request like any other, and it merges once its own checks pass.
- A conflicting pull request waits until its branch merges `main` and passes again; a merely stale one does not.
- The merge checks report under one job name, `checks`, which the merge-gate audit pins: renaming it needs the branch protection to follow, since the old name never reports and blocks every merge.
- Existing tests are not swept for the determinism rule; a test that breaks it comes under it when a change touches it.
- The artifact-policy status checks PR text on edits independently of CI.
  The operator adds the status to the required checks for `main`.
- The `release` merge-gate audit checks cancellation, required statuses, refusal of conflict markers and both paths through the commit message check.
  A review audits each added or changed test for determinism.
- The branch protection on `main` and the repository's permission to auto-merge are the operator's to set; the record names them so a person can check them against the specs.
