<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-129: Settle the two bounded-review wording findings

## Status

Coder completed the single correction task on `fix/review-bound-does-not-fail-dev`.
The third implementation review finished at `7bef8020`.
Boss accepted the implementation apart from these two wording corrections.
The final report records the independent review after the correction commit.

## Intent

Settle the two minor wording findings in one local correction commit and review that commit once.
Give Boss the compilation history and the released SLC check results for each workflow whose Source changed on the branch.
Boss retains manual publication.

## Deliverables

- [x] The four cited spec items corrected in one commit, preserving their intended behavior.
- [x] Compilation provenance and verbatim SLC 0.24.0 output collected for all five changed workflows for the final report.
- [ ] One independent review limited to the correction commit, with any new out-of-scope findings listed for follow-up.

## Tasks

1. [x] **Apply findings 8 and 6 from the third-round Reviewer report.** Use Spex session `ab937deb-75df-4d24-8cd1-f1cecf64c891`, Reviewer reply at replay sequence 5948. Make only these wording corrections and record their verification.
   - **8.** Delete the last bullet of [[playbook-45](../packages/playbook.md#playbook-45)], which calls an unoptimized PR compile valid. The same item already requires optimization for the recording step’s zero-exit confirmation.
   - **6.** Start [[review-27](../../reference/sdlc/review.playbook/review.gears.md#review-27)] with “When the entry requests independent verification of a design report, a `review` run shall:”. Use one bullet for clean or ready success identifying the source checked in the first implementation commit and at the evaluated revision, and one for a missing check or reversed correction preventing either success. Retain the citation to `review-25`.
   - Start [[code-31](../../reference/sdlc/code.playbook/code.gears.md#code-31)] with “When a nested CODE run receives a design report [[code-29]], a `code` run shall establish these facts:”, preserving the existing Markdown link and bullets. Start [[pr-48](../../reference/sdlc/pr.playbook/pr.gears.md#pr-48)] with “When a `pr` run proceeds through opening, recording and repair, it shall resolve each case as follows:”, preserving the table.

## Verification

- Compare the correction diff to replay sequence 5948. Run `spex lint`, `pnpm check:links` and `git diff --cached --check`.
- For each `w` in `review decide code dev pr`, run `node scripts/check-slc-source-gears.mjs reference/sdlc/$w.md reference/sdlc/$w.playbook/$w.gears.md` and `pnpm exec vitest run reference/sdlc/$w.playbook/$w.gears-fsm.test.ts`.
- Establish the Source list with `git diff --name-only 296712a2 HEAD -- ':(glob)reference/sdlc/*.md'`, using the branch's merge base. Captain’s host changed, but its workflow Source is outside this list.
- For each changed Source, inspect its branch commits, the corresponding Coder session exchanges, and any retained SLC invocation, exit status and output artifacts. Match inputs and outputs to the workflow revisions. Report any SLC compilation and its outcome, whether the maintained GEARS and FSM were reconciled by hand, and any gap in the evidence. Distinguish full compilation from Source comparisons, TypeScript builds, link materialization and standalone checks.
- Use the published `@sublang/slc@0.24.0` executable on its supported Node version and confirm `slc --version` prints `slc 0.24.0`. From the repository root, confirm both files exist for each `w` above, then run `slc check fsm reference/sdlc/$w.playbook/$w.gears.md reference/sdlc/$w.playbook/$w.fsm.ts`. Capture stdout, stderr and exit status per workflow, continue through all five, and verify that the checked file blobs match the correction commit at HEAD. Report each verdict and its findings verbatim, including any execution error. These diagnostics are report-only.
- After the correction commit, limit the single independent review to its parent-to-commit diff. Record the verdict and put any new finding outside that diff on the final report’s follow-up list. Work locally on the current branch, leave the IDE-owned files out of the commit and preserve Boss’s manual publication route without a PR, release, tag or version bump.
