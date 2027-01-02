<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-145: External step execution

## Status

Done.

## Intent

Carry out [DR-129](../decisions/129-a-steps-work-may-be-done-outside-the-host.md): a program runs a compiled playbook, gets each player step with its prompt and outcomes, saves the run, and gives the step's result later in another process.

## Deliverables

- [x] [DR-129](../decisions/129-a-steps-work-may-be-done-outside-the-host.md) and the package items state a pending step that lists every outcome its step declares, with no `unavailableOutcomes` member and no compiler change.
- [x] A host can defer player steps, read each pending step, and save and restore the run in another process, a parallel group keeping its membership.
- [x] A host can submit a step's outcome and answer an identified Boss question, the machine's guards admitting or refusing.
- [x] `docs/embedding.md` describes the interface for its users, and `CHANGELOG.md` names the change.

## Obligations

| Obligation from the request | Task |
| --- | --- |
| Drop `unavailableOutcomes` and every compiler change that came with it, in the decision record and the items, with what only served it | 1 |
| A pending step lists every outcome its step declares, as the host's judge is offered; an outcome the workflow does not admit then is refused with its reason, the step staying pending | 1 states it, 2 implements the refusal |
| Parallel group membership survives a restore, as [[playbook-runtime-90](../packages/playbook-runtime.md#playbook-runtime-90)] requires | 1 |
| Implement the rest of the decision, leaving out what the goal in Intent does not need | 1, 2 |
| Document the interface for its users | 2 |
| Run locally only the checks this change reaches | 2, by Verification |

## Tasks

1. [x] **Hold, describe, save and restore a deferred step.**
   Specs first: in [DR-129](../decisions/129-a-steps-work-may-be-done-outside-the-host.md), `external-steps`, `playbook-runtime`, `compiler-source-state` and `map.md`, remove `unavailableOutcomes` and everything that only served it, so that `compiler-source-state` and playbook-runtime-10 read as on `main`, a pending step describes every guard key of its invocation's `result` map, and a submission the guards do not admit is refused as `not-admitted` with the step still pending.
   State in external-steps-4 how a snapshot keeps which working states form each unreleased parallel group, so that a restored group releases its results as the group that was entered together does, a single region resumed after its Boss reply staying a group of one.
   Then the engine, on the artifacts as compiled: the `deferred` player status, the pending step and its description, the `step` run result, quiescence and settlement with pending steps, `pendingSteps` and `stepGroups` in the snapshot, its validator, `restore` and the control view, the refusal of `adopt`, and the matching text of `slc/link.md`.
   Tests run shipped artifacts: a flat run deferred and restored from parsed JSON, and a parallel group restored with one member's result held and its sibling pending.
2. [x] **Submit outcomes, answer questions, and document the interface.**
   `submitStep` with its ordered checks and refusal codes, `answerQuestion`, the refusal of Boss text while a step is pending, and the ways a pending step ends, in the engine and `slc/link.md`.
   The tests of external-steps-8 to external-steps-11 in full.
   A section of `docs/embedding.md` that takes a user from a deferring `callPlayer` through a saved run to a submission in another process, and a `CHANGELOG.md` entry naming the members added to `PlayerResult`, `PlaybookRunResult` and `PlaybookRuntime`.

## Verification

Run from the repository root at the final commit; CI runs every other check.

- `spex lint` reports no error.
- `pnpm check:links` passes.
- `pnpm build` passes.
- `pnpm exec vitest run src/external-steps.integration.test.ts src/external-steps-composed.integration.test.ts src/runtime.test.ts src/package-surface.test.ts src/xstate-runtime.test.ts src/xstate-playbook-runtime.test.ts src/call-continuation.integration.test.ts src/step-recovery.integration.test.ts src/durable-step.integration.test.ts src/slc-source-contract.test.ts` passes, with any other suite the changed files are imported by.
- `grep -rn unavailableOutcomes specs slc src docs` prints nothing outside this record.
- `git diff origin/main...HEAD --stat -- reference` prints nothing: no artifact was recompiled.
