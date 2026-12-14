<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-137: Resume active Playbook 20.0.0 jobs on 21.0.0

## Status

Planned on `fix-v20-job-resume` from `b864450c` (2026-12-13).
DECIDE amended [DR-114](../decisions/114-a-call-continues-until-its-step-has-an-outcome.md) in `e8eaadb7`, reviewed through `5d191dd4` and `b864450c`.
All three implementation tasks are complete.
The task 3 commit records local verification and the installed tarball digest.
Independent REVIEW, Boss acceptance, delivery and release qualification are later steps.

## Intent

Unblock the 21.0.0 upgrade for jobs still waiting for Boss without losing or repeating work.
The downstream “Forward migration blocker” report and `legacy.json` show both `/code` and `/decide` failing before a provider call on `4d215682` because only the restored checkpoint gained `call`.

## Deliverables

- [x] One reading of earlier player checkpoints across runtime, shell and host, with the full pre-turn comparison intact.
- [x] Integration coverage from published 20.0.0 sessions for every migration case, including actionable recovery when a call cannot resume.
- [x] Corrected 21.0.0 changelog and preparation record, with results for the corrected candidate distinguished from outstanding qualification.

## Tasks

Each task is one commit.
Resolve any discrepancy in the affected specs first, record the resolution, and include the corresponding tests and rebuilt shipping files with each code change.
Use disposable absolute `SPEX_HOME` directories for all checks and child processes, never use `~/.spex`, and remove scratch directories afterwards.
Exclude `.gitattributes`, `spex.yaml`, `spex.lock`, `spex-packages/` and ignored workspace files from every commit.

1. [x] **Restore waiting jobs under the full comparison.**
   Share the runtime's checkpoint reading across restore and adoption [[recovery-2](../packages/recovery.md#recovery-2)], shell verification [[playbook-captain-42](../packages/playbook-captain.md#playbook-captain-42)] and host initialization [[playbook-cli-119](../packages/playbook-cli.md#playbook-cli-119)].
   Keep the expected value independent of the export and the public package surface unchanged.
   Build the published-writer fixture, reproduce both waiting-job failures before the fix, then cover their continuation, a second reopen, direct restore and adoption, and shell and host rejection of drift.
2. [x] **Complete the recovery matrix.**
   Extend the fixture to parked failures, interrupted first calls and answers, nested waits, parallel DECIDE proposals, dismissed work and changed definitions.
   Correct any remaining continuation failures and implement the ledger-based interrupted-answer report [[recovery-27](../packages/recovery.md#recovery-27)].
   Verify the offered actions and what happens when Boss selects them.
3. [x] **Record the fix in 21.0.0 and verify the candidate.**
   Update the 21.0.0 entry in `CHANGELOG.md` and `docs/releases/21.0.0-preparation.md`.
   In both, qualify compatibility by recorded definitions and coordinated writer upgrades, explain any nonresumable case and Boss's options, and list the evidence to repeat on the new head.
   Run Verification and record the commands, results and outstanding release gates without crediting evidence from `340b3d8b` or its merge to the corrected candidate.

For later delivery, run `npm run prepush` before pushing [[release-42](../packages/release.md#release-42)] and use a pull request with auto-merge to `sublang-ai/playbook` on `main` [[release-40](../packages/release.md#release-40)].
Check messages with `node scripts/artifact-policy.mjs`, keeping versioned model credits in commits and only the change in the PR title and description.
Keep version 21.0.0 and leave tagging and publishing out of scope.

## Verification

- With scripted providers, create real sessions in scratch using the published `@sublang/playbook@20.0.0` CLI. Stop that writer, preserve the working directory, definitions, module paths and saved files, then reopen by session id with the corrected host and matching engine. Use no hand-written snapshots.
- Run the full integration matrix [[playbook-cli-120](../packages/playbook-cli.md#playbook-cli-120)] under `pnpm test`. Check player inputs and call counts, completed work and effects, and the next saved checkpoint. Exercise the independent runtime and shell checks [[recovery-4](../packages/recovery.md#recovery-4)] [[playbook-captain-43](../packages/playbook-captain.md#playbook-captain-43)] and interruption reporting [[recovery-24](../packages/recovery.md#recovery-24)]. Confirm missing or altered exports fail at the host before any provider runs.
- With intended outputs staged, run `pnpm build`, `git diff --exit-code -- '*.js' '*.d.ts'` and `git ls-files --others --exclude-standard -- '*.js' '*.d.ts'`. Require no drift or untracked shipping files. Run `spex lint`, `pnpm check:links`, `bash scripts/check-spdx.sh`, `git diff --cached --check` and `pnpm smoke:release`.
- Repeat the two waiting-job cases with the installed tarball from `pnpm pack --pack-destination <scratch>`. Record its digest and verify that the same session continues and each answer reaches its player once.
- Check that both release records list the checks to repeat on the new head and leave unperformed gates open. Include CI and artifact policy, tests, compiled drift, smoke, real-agent acceptance and manual terminal checks [[release-10](../packages/release.md#release-10)], managed installation [[release-46](../packages/release.md#release-46)] and downstream qualification of the exact CLI and Spex SDK builds [[release-36](../packages/release.md#release-36)]. The paired check covers recovery and hints in both directions, copied large sessions, active 20.0.0 jobs and old-reader refusal.
