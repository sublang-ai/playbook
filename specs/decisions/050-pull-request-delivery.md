<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-050: Pull-request delivery through BRANCH and PR

## Status

Accepted (2026-09-12).
Amends [DR-009](009-generic-playbook-cli-and-registry.md), [DR-016](016-script-actors-and-optimize-pass.md), [DR-044](044-dev-planning-workflow.md).
Amended by [DR-108](108-compiled-gears-is-a-spec-package.md), [DR-116](116-end-to-end-development.md), [DR-118](118-review-at-the-round-bound.md).

## Context

Preparing a branch and describing its change require judgment.
Waiting for checks, pushing a reviewed fix and merging an identified pull request are mechanical operations.
Because nested work can suspend across Boss turns, each operation has to address the branch and pull request established by this run.

## Decision

- BRANCH and PR are maintained schema-3 workflows with one local Coder role each, compiled through the shared flat runtime factory. Both can be entered directly. DEV calls BRANCH before implementation or design and PR after a clean CODE result for the proposed delivery under [DR-116](116-end-to-end-development.md).
- BRANCH reads a named issue and its comments, checks GitHub authentication and refuses a local or remote branch-name collision. It creates and checks out `issue-N-short-kebab-slug`, or a short request slug, at the current commit. Every arm declares `unchanged`. The Coder supplies the branch name and issue or request summary, and the receipt supplies the base revision under [DR-045](045-unchanged-receipt-revision-authority.md).
- PR's governed Coder opens or reuses the delivery branch's PR against the repository default branch, with a summary, verification evidence and a closing reference for a named issue [[1]]. The Coder reports the PR identity. CODE owns a requested repair and its final REVIEW covers the proposed delivery at the repaired revision.
- The maintained PR artifact compiles its check waits, fix publication, merge and local update as script states using the optimize pass under [DR-016](016-script-actors-and-optimize-pass.md). Each command uses retained identities as single-quoted literal data and routes by exit status. A wait gives newly registered checks time to appear [[2]]. Publication confirms the remote PR head after pushing [[3]]. The merge specifies the expected head [[4]].
- Each child supplies its canonical commit, revision, branch or PR identities through its structured result. The typed terminals under [DR-048](048-typed-terminal-outcomes.md) distinguish publication, checks, repair, merge confirmation and local update. PR claims no merge-commit identity or branch deletion.
- The starter enables BRANCH and PR through their public registries and binds both Coder roles to the existing `dev.coder` player under [DR-032](032-explicit-roles-session-players.md). The package ships both registries, their playbooks and the `/branch` and `/pr` commands.

## Consequences

- A rerun of PR can reuse its open pull request. A new BRANCH run cannot appropriate a branch already using its chosen name.
- Check waits honor the turn's abort signal so an interruption can leave a published PR available for continuation.
- GitHub authentication is a prerequisite for BRANCH, PR and reading a named issue. The conditions for running locally, handling pre-existing changes and repairing a failed check are set by [DR-116](116-end-to-end-development.md).

## References

[1]: https://cli.github.com/manual/gh_pr_create "GitHub CLI pull-request creation and closing references"
[2]: https://cli.github.com/manual/gh_pr_checks "GitHub CLI pull-request check status"
[3]: https://cli.github.com/manual/gh_pr_view "GitHub CLI pull-request head and base fields"
[4]: https://cli.github.com/manual/gh_pr_merge "GitHub CLI merge with an expected head commit"
