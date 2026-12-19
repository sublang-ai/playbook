<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-139: Report the final result of a run

## Status

Planned on `captain-report-final-result` at `abb976a5` (2026-12-18).
DECIDE recorded the design and specs in `6e360106` and addressed review in `abb976a5`.
Task 1 implemented the closing report and its integration coverage.
Independent REVIEW, owner acceptance and delivery through a pull request merged after checks pass remain pending.

## Intent

Implement [DR-124](../decisions/124-a-finished-run-reports-its-own-result.md) so Boss hears what a finished run delivered even when a player's last message predates the work that completed it.
In the reported DEV run, Boss should learn which pull request merged and whether the local update was confirmed.

## Deliverables

- [x] Closing prompts distinguish the root's result, bounded child returns and earlier player observations [[playbook-captain-20](../packages/playbook-captain.md#playbook-captain-20)] [[playbook-captain-104](../packages/playbook-captain.md#playbook-captain-104)] [[playbook-captain-79](../packages/playbook-captain.md#playbook-captain-79)].
- [x] Model and fallback replies identify completed delivery without creating a stop or changing ledger accounting [[delivered-runs-9](../packages/delivered-runs.md#delivered-runs-9)] [[playbook-captain-97](../packages/playbook-captain.md#playbook-captain-97)].
- [x] Integration coverage and rebuilt shipping files pass the checks below.

## Tasks

1. [x] **Implement and test the closing report in one commit.** Carry published return meanings and current delivery evidence through the shell's closing prompt, reply and settled history. Keep opaque output private, playbooks independent of their callers and the shell independent of individual commands. Add the integration cases below, rebuild affected JavaScript and declarations, and reconcile any necessary spec or map corrections in the same commit.

## Verification

- Run `pnpm test`, including `spex lint`. Confirm the following cases execute through the real shell:
  - Drive DEV through PR with a stale pending report and both local update outcomes. Inspect the closing prompt, model and fallback prefixes and reopened settlement [[playbook-captain-105](../packages/playbook-captain.md#playbook-captain-105)].
  - Check direct and nested delivery, bounded complete-only prefixes, switches and unchanged stop handling [[delivered-runs-7](../packages/delivered-runs.md#delivered-runs-7)].
  - Verify immediate and resumed returns, exclusions, ordering and bounds. Inspect the prompt when REVIEW succeeds with a blocking verdict and CODE stops [[playbook-captain-30](../packages/playbook-captain.md#playbook-captain-30)] [[captain-playbook-17](../packages/captain-playbook.md#captain-playbook-17)].
- With the intended changes and emitted files staged, run `pnpm build`, `git diff --exit-code -- '*.js' '*.d.ts'` and `git diff --cached --check`. Confirm `git status --short` shows no unstaged or untracked build outputs.
