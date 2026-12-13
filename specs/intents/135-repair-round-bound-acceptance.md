<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-135: Repair live REVIEW acceptance at the round bound

## Status

Planned on `fix-review-round-bound-acceptance` from `1bb77a75`.
Implementation and verification are pending.

## Intent

Unblock 21.0.0 by making the installed case exercise the published REVIEW contract independently of its callers [DR-118](../decisions/118-review-at-the-round-bound.md).
In `../.spex-rsi/playbook-21-acceptance-attempt1-2727fec5.log`, three scenarios repeat incomplete scripted replies on follow-up.
The first citation scenario reaches a verdict after an extra exchange, which the test's fixed exchange count rejects.

## Deliverables

- [ ] A diagnosis, fix and regression coverage for the two incidents and blocking control, preserving the real final Reviewer and adjudication [[playbook-35](../packages/playbook.md#playbook-35)].
- [ ] Results for every case in a passing full live run on the implementation inputs [[release-24](../packages/release.md#release-24)].

## Tasks

1. [ ] **Repair and verify the round-bound case in one commit.** Compare the log and scripted reports in `acceptance/review-round-bound-run.mjs` and `acceptance/review-round-bound-fixtures.ts` with `reference/sdlc/review.md` and the Captain's reading [[call-continuation-6](../packages/call-continuation.md#call-continuation-6)] [[call-continuation-8](../packages/call-continuation.md#call-continuation-8)] [[call-continuation-9](../packages/call-continuation.md#call-continuation-9)].
   - Correct deficient reports in the fixture. Repair the case design where it cannot answer a follow-up or counts one as a new round in `acceptance/playbook-live.acceptance.test.ts`. Change the generic reading only if it demands more than the step requires.
   - Keep every case and requirement. Reconcile affected specs and map entries in this commit, resolving any conflict before implementation. Report any unsatisfiable clause and the simplest reliable reading used.
   - Run Verification and record the commands and results in the commit and report. Fix later failures of the same kind here. For a different defect, report the exact case, evidence and remaining unrun cases.

Keep `.gitattributes`, `spex.yaml`, `spex.lock`, `spex-packages/` and `pnpm-workspace.yaml` out of commits.
After independent REVIEW, delivery targets `sublang-ai/playbook` on `main` by pull request with auto-merge.
Apply `node scripts/artifact-policy.mjs` to commits and the PR, using real model IDs in commit credits and change-only PR text without credits, footers or links.

## Verification

- Compare each scripted assessment with its request and Git history. Check cumulative scope, prior findings and dispositions, verification status, and a conclusion for each open finding explaining its effect on the intended use and what evidence would settle it [[playbook-21](../packages/playbook.md#playbook-21)] [[playbook-64](../packages/playbook.md#playbook-64)].
- Trace the first citation scenario's extra exchange from the log through the repaired case. Verify that a follow-up can complete the same round without repeating an incomplete reply, adding a disposition or admitting a fourth round.
- Run `pnpm exec vitest run reference/sdlc/code.playbook/code-intent-review.integration.test.ts -t 'model-free review at the round bound'` for the 12/3/1 and 4/1/1 DEV histories and controls [[playbook-40](../packages/playbook.md#playbook-40)].
- With the intended changes staged, run `spex lint`, `pnpm check:links`, `bash scripts/check-spdx.sh` and `git diff --cached --check`.
- Run `PLAYBOOK_ACCEPTANCE_CLAUDE_MODEL=claude-opus-5-5 pnpm test:acceptance` unfiltered in the background with the signed-in Claude and Codex sessions and no API key. Wait for completion. After a provider limit, wait for availability and rerun. Repeat the full gate after fixes until every case passes. Report each of the eight installed tests and every source-hosted investigation, question-relay and recovery case [[release-25](../packages/release.md#release-25)].
- Inspect the four installed round-bound traces. Require three completed Reviewer rounds, two Coder fix commits, and no further round, disposition or approval wait [[playbook-62](../packages/playbook.md#playbook-62)]. Verify the complete final report, unchanged-receipt revision and successful verdict in each result [[playbook-26](../packages/playbook.md#playbook-26)]. Both citation wordings on the same spec tree and the untestable clause must yield `ready-with-findings`. The missing policy decision must yield `blocked`.
