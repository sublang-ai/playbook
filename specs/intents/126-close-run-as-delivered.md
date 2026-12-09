<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-126: Close a delivered run as delivered

## Status

Tasks 1–8 and 10 are implemented on `close-run-as-delivered`.
Cumulative review settlement, owner acceptance and PR delivery remain pending.
Task 1 corrected citation finding 16 against the design Boss accepted through `70f64ee2`.
Task 2 records delivery evidence in one runtime and preserves it across restore and adoption.
Task 3 carries that evidence across owned nested calls, including same-drive returns and child restarts.
Task 4 binds DEV and PR delivery evidence to their existing branch, code, publication, repair and merge outcomes.
Task 5 reports attributable delivery before the stop diagnostic and records the same evidence in live telemetry and journal replay.
Task 6 restores delivery proof from the saved position or, after position loss, from the attributable scopes of the pre-turn snapshot.
Task 7 lets a host close a failure-parked root with complete proof and no unresolved effects, and hands its delivered ending and root retention clear to the host for settlement.
Task 8 publishes the delivered event, status and reply after the store acknowledges the ending and retention clear. Reopening recovers the saved outcome even if acknowledgement or display was lost.
Boss deferred task 9 until the SLC coverage checker is fixed in its own repository.
Task 10 verified the later PR and caller stops with real Git, including a refused merge, an unrelayed merge, close after reopen, and interruption before the close was saved.

## Intent

Implement [DR-117](../decisions/117-close-a-delivered-run.md) so Boss sees what shipped before what failed and can close a proved delivery as a success without repeating work.
After the final task, CODE calls REVIEW once over the cumulative implementation.
After REVIEW settles, the standalone PR run delivers this same branch to `sublang-ai/playbook` against `main` and merges on green.
Its PR description identifies the deferred task 9 behaviors, including the risk that typing the close label can dismiss the run, and tells Spex IDE how to show delivery first, offer the advertised control, recognize success live and on reopen, and coordinate the shared-store upgrade.
Keep the IDE's `.gitattributes`, `spex.yaml`, `spex.lock` and `spex-packages/` out of every commit and keep release, tag and version changes outside this intent.

## Deliverables

- [x] Finding 16 corrected throughout the approved design's package citations.
- [x] Request-scoped runtime proof and shipped DEV and PR declarations, with compatibility and conformance coverage.
- [x] Delivery-first stop reports, recovery and host-visible stop evidence.
- [x] A host-selected, durable `delivered` success with the proved terminal meaning and the later step's diagnostic.
- [x] Passing integration and acceptance evidence for the final implementation inputs.
- [ ] Task 9 in a later delivery will have Captain explain prose and typed close requests [[captain-playbook-1](../packages/captain-playbook.md#captain-playbook-1)] [[captain-playbook-16](../packages/captain-playbook.md#captain-playbook-16)], skip the decision-port request on host close [[captain-playbook-6](../packages/captain-playbook.md#captain-playbook-6)], and give investigations authorized delivery proof and close availability for their recommendations [[troubleshooting-8](../packages/troubleshooting.md#troubleshooting-8)] [[troubleshooting-13](../packages/troubleshooting.md#troubleshooting-13)]. This delivery does not depend on that work.

## Tasks

Each task is one commit with its integration tests and any corresponding spec or shipping-artifact updates.

1. [x] **Correct finding 16.** Audit the design's changed citations and incoming references to items whose rules moved in `70f64ee2`. Bind each affected phrase to the item that now states it, including close eligibility in `troubleshooting-8` and `troubleshooting-13`. Compare source and target text under [[meta-14](../meta.md#meta-14)] and retain the accepted behavior.
2. [x] **Record proof in one runtime.** Implement declared arm validation and capture, boundary ownership, scope changes, the control view and snapshot export, restore and adoption. Cover missing pins, rejected arms, path resets, same-scope retries, and legacy, empty and receipt-only snapshots. [[playbook-runtime-112](../packages/playbook-runtime.md#playbook-runtime-112)] [[playbook-runtime-113](../packages/playbook-runtime.md#playbook-runtime-113)]
3. [x] **Carry proof across a call.** Implement live projection and handoff through the nested runtime bridge. Test immediate return, later routing failure, undeclared relay, child restart and stale handoff on the same edge. [[playbook-runtime-114](../packages/playbook-runtime.md#playbook-runtime-114)] [[playbook-runtime-115](../packages/playbook-runtime.md#playbook-runtime-115)]
4. [x] **Bind the shipped delivery points.** Annotate the existing DEV and PR artifact arms and add conformance tests for the declared meanings, pins, completeness and relay. Exercise local CODE completion, PR opening, repair, exact-head merge and unconfirmed merge. Preserve the protected PR and DEV sources. [[delivered-runs-6](../packages/delivered-runs.md#delivered-runs-6)]
5. [x] **Report delivery at a stop.** Project attributable commits and milestones before losing frames. Wire the bounded prefix into model and fallback replies, result-phase facts, telemetry and the journal. Test partial proof, previously reported commits, multiple roots in a switch, same-mode stops and replay. [[delivered-runs-2](../packages/delivered-runs.md#delivered-runs-2)] [[delivered-runs-3](../packages/delivered-runs.md#delivered-runs-3)] [[playbook-captain-101](../packages/playbook-captain.md#playbook-captain-101)]
6. [x] **Restore the right evidence.** Report proof from a restored position or from the attributable pre-turn snapshot when the position is lost. Test a relayed PR, a later unconfirmed claim, unrelated and superseded scopes, and the controls available after recovery. [[recovery-27](../packages/recovery.md#recovery-27)] [[recovery-32](../packages/recovery.md#recovery-32)]
7. [x] **Settle the shell control.** Implement advertisement, host selection and revalidation, stack disposal, deterministic replies, the journal ending and root-specific retention clear. Exercise successful, stale, fenced, repeated and failed selections with providers unavailable. Check that retry and give-up keep their standing for undelivered runs. [[playbook-captain-62](../packages/playbook-captain.md#playbook-captain-62)] [[playbook-captain-99](../packages/playbook-captain.md#playbook-captain-99)] [[playbook-captain-100](../packages/playbook-captain.md#playbook-captain-100)]
8. [x] **Publish success after persistence.** Wire the shared session host, CLI and SDK observers to release the close event, lifecycle line and reply after the atomic settlement. Test write failure, lost acknowledgement, lost display and reopen against a real store. Document the host surface and shared-store compatibility in the embedding guide. [[playbook-cli-114](../packages/playbook-cli.md#playbook-cli-114)] [[playbook-cli-115](../packages/playbook-cli.md#playbook-cli-115)]
9. **Deferred to a later delivery — teach Captain to explain closure.** Compile and test Captain's guidance for prose requests and typed labels with and without an offer. Skip the compiled Captain's decision-port request on host selection. Give investigations the run's proof and close availability, and let Boss ask about the diagnostic after closure. Tasks 7 and 8 already supply provider-free host selection and durable settlement for task 10. [[captain-playbook-6](../packages/captain-playbook.md#captain-playbook-6)] [[captain-playbook-28](../packages/captain-playbook.md#captain-playbook-28)] [[captain-playbook-29](../packages/captain-playbook.md#captain-playbook-29)] [[troubleshooting-22](../packages/troubleshooting.md#troubleshooting-22)]
10. [x] **Prove the reported regression end to end.** Compose the shipped machines with real Git and a controlled GitHub remote. Inject a local-update invocation fault after confirmed merge, and a no-matching-outcome step in a fixture caller after PR returns. Pair these with open or queued PRs and an ordinary nonzero local-update result. Complete both verification matrices, run the checks below and record results for REVIEW. [[delivered-runs-7](../packages/delivered-runs.md#delivered-runs-7)] [[delivered-runs-8](../packages/delivered-runs.md#delivered-runs-8)]

## Verification

- Inspect the finding-16 citation diff against each destination item's text. Run `pnpm check:links` for relative links and `bash scripts/check-spdx.sh` for tracked headers.
- Run `pnpm test` with lockfile-resolved dependencies. In the composed tests, require the proved PR and head before the diagnostic and controls, zero provider or work calls during host close, one durable success after reopen, and no close for the otherwise identical unmerged PR. Exercise the prior-stop and committed-ending sides of interrupted settlement.
- Run `node scripts/check-slc-source-gears.mjs reference/sdlc/captain.md reference/sdlc/captain.playbook/captain.gears.md`, `pnpm build`, and the emitted-sibling parity check from `.github/workflows/ci.yml` against the intended implementation tree. Run `npm run prepush`.
- Run `pnpm exec vitest run --config vitest.acceptance.config.ts acceptance/captain-recovery.acceptance.test.ts -t 'real-model missing-transition interruption'` with the configured Claude and Codex services. Require the selected case to execute, preserve the first step's commit and report the later missing outcome.
