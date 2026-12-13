<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-136: Isolate repository entry claims

## Status

Both Coder tasks implemented (2026-12-13) on `fix-repository-entry-claims`.
DECIDE recorded [DR-121](../decisions/121-repository-entry-claims.md) in `872faca8` and refined it through `16423147` and `7ba13b2a`.
Task 1 was committed in `7bd48af5`.
The Task 2 commit records final implementation verification.
Independent REVIEW, Boss acceptance and PR delivery remain pending.

## Intent

Fix the 21.0.0 regression that let two empty scope directories cause 36 failures across unrelated repositories.
Keep the change in the entry coordinator shared by the CLI and embedding hosts.
Preserve the released worktree and session claim protocols.

## Deliverables

- [x] Private account namespace and recoverable admission with isolated process tests.
- [x] Path-based scope selection, ownership checks at publication and retirement without permanent entry guards.
- [x] Regression and concurrency coverage, upgrade guidance and verification results for the final implementation.

## Tasks

Each numbered task is one commit.
Resolve any discrepancy in the affected specs before coding the change, update the map if needed and report any conflict and its resolution.
Never write to the account's real claim stores, including through tests or child processes.

1. [x] **Implement and test admission in isolation.**
   - Build the private namespace selection and admission operations for `reference/sdlc/code.playbook/bin/repository-effects.js` under [[playbook-cli-112](../packages/playbook-cli.md#playbook-cli-112)] and [[playbook-cli-117](../packages/playbook-cli.md#playbook-cli-117)].
   - Give the `repository-entry` suites and their child processes private scratch parents without a public option or environment override. Cover platform selection, concurrent initialization, cleanup, refusal and delayed reclamation [[playbook-cli-118](../packages/playbook-cli.md#playbook-cli-118)].
   - Keep the production switch with Task 2 so there is no mixed protocol.
2. [x] **Switch both entry modes and verify the fix.**
   - Replace the old scan and admission together. Implement overlap selection [[playbook-cli-116](../packages/playbook-cli.md#playbook-cli-116)], ownership checks before Git publication [[playbook-cli-112](../packages/playbook-cli.md#playbook-cli-112)] and scope retirement [[playbook-cli-117](../packages/playbook-cli.md#playbook-cli-117)].
   - Complete the isolated matrix [[playbook-cli-118](../packages/playbook-cli.md#playbook-cli-118)], including two empty scope directories beside a valid claim, interrupted retirement and failed deletion.
   - Update the unreleased entry note in `CHANGELOG.md` with the coordinated upgrade [[release-3](../packages/release.md#release-3)]. Report how damaged overlapping scopes are handled, what the code establishes about active claims and cleanup, and what can remain after retirement.
   - Run Verification and record results in the commit and report.

Keep `.gitattributes`, `spex.yaml`, `spex.lock`, `spex-packages/` and `pnpm-workspace.yaml` out of every commit.
Use actual model IDs in commit credits and check messages with `node scripts/artifact-policy.mjs`.
After independent REVIEW, run `npm run prepush` before pushing and deliver to `sublang-ai/playbook` on `main` by PR with auto-merge.
The PR title and description must pass the artifact policy and contain only the change, without credits, footers or links.
Boss runs live acceptance on the release commit.

## Verification

- Confirm every entry fixture and child in the selected suites uses a disposable namespace outside its worktrees. Check the real platform parent by path resolution alone. Changing `HOME`, `TMPDIR` or XDG settings alone does not isolate the account.
- Run `pnpm exec vitest run reference/sdlc/code.playbook/repository-entry reference/sdlc/code.playbook/repository-effects.test.ts`. Confirm the full entry-claim matrix [[playbook-cli-118](../packages/playbook-cli.md#playbook-cli-118)], serial entry and cancellation [[playbook-cli-113](../packages/playbook-cli.md#playbook-cli-113)] and the unchanged worktree protections [[playbook-cli-61](../packages/playbook-cli.md#playbook-cli-61)].
- With the intended files staged, run `spex lint`, `pnpm check:links`, `pnpm exec tsc --noEmit`, `bash scripts/check-spdx.sh` and `git diff --cached --check`.
