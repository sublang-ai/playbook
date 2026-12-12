<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-132: Scope player conversations to the root call

## Status

Implemented on `feat/player-conversations-per-root-call`.
Independent REVIEW, Boss acceptance and manual publication are pending.

## Intent

Implement [DR-119](../decisions/119-player-conversations-belong-to-the-root-call.md) so separate jobs start fresh and nested work keeps its context without a called playbook knowing its caller.

## Deliverables

- [x] One conversation per bound player and root UUID across live and retained work, with one Captain conversation across jobs.
- [x] Checkpoint-bound v2 job hints, token-free portable state and coordinated upgrade instructions.
- [x] Integration coverage for every spec item changed by the decision.

## Tasks

1. [x] **Change conversation ownership end to end in one commit.** Use the root UUID and explicit player binding throughout the shell, frame stores, recovery and persistence. Remove obsolete session-wide player bookkeeping. Update integration tests, packed and live fixtures, shipping outputs and affected documentation together. Reconcile any necessary spec or map corrections in this commit.

## Verification

- Use `git diff 374f941a^1 374f941a -- specs/packages` to identify the changed requirements and match each to its current integration assertions. Run only affected cases during development.
- Through the real host, start two jobs in one session. Check direct and routed starts and a switch. Each player's first call per job selects `resume: false` without a reset. Check one Captain chain, distinct player IDs, and shared bindings through grandchildren, child return and later siblings. Compare direct and nested instructions for caller independence.
- Park and reopen a run. Check Boss input, answers and Retry against the latest safe token, including Retry before a step's first exchange. Exercise cancellation, late updates, live and retained copies, failed and successful adoption, and cleanup on last release.
- With real leases, verify exact-checkpoint consumption per job and player, no stale hint revival, same-session rekeying and fresh cross-session adoption. Check v1 keeps only a matching Captain hint, replay strips tokens and recovery distinguishes missing and rejected hints from ordinary fresh starts.
- Run `pnpm build`, `pnpm smoke:release`, `pnpm check:links`, `bash scripts/check-spdx.sh` and `git diff --cached --check`. Run `pnpm test` once at the end, including `spex lint`. Leave live release qualification and the shared-host version audit to release preparation.
