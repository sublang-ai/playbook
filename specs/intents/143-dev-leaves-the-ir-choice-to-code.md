<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-143: DEV leaves the IR choice to CODE

## Status

Planned on `let-code-decide-intent-records` (2026-12-22).
Commit `ee53f3eb` settled the specs, and Task 1 brought DEV, its tests and the docs into line, which completes Coder's work.
Independent review of the whole delivery and the pull request remain pending.
Boss approved editing the human-owned DEV Source for this change.
Delivery is one PR to `sublang-ai/playbook` targeting `main`, merged on green, with no issue to close and no release.
The PR text describes only the change, with no tool or session footer.

## Intent

Bring the DEV playbook, its tests and the user docs into agreement with [DR-116](../decisions/116-end-to-end-development.md) and [[playbook-38](../packages/playbook.md#playbook-38)], which leave the choice between a direct change and an IR to CODE.

## Deliverables

- [x] DEV's Source and compiled files carry no IR requirement.
- [x] Tests, the live DEV case and user docs match the specs, and the checks below pass.

## Tasks

1. [x] **Remove the IR requirement from DEV.** In one commit:

   - In `dev.md`, `dev.gears.md`, `dev.fsm.ts` and the built `dev.fsm.js`, delete the `Implementation requirement` line. Shorten the design corrections line to "Settle these findings in the first implementation task", keeping its verification sentence.
   - Remove the overview's "under an intent record", the IR wording in `dev-27` and `dev-28`, and "an intent record" from the registry intent in `dev.registry.ts` and `.js`.
   - Update the DEV suites that pin the old text.
   - In `code-intent-review`, assert that DEV's request omits the requirement, and rename the constant that now stands for a caller asking for an IR.
   - In `captain-repository-entry`, make the issue-less delivery a direct change [[playbook-40](../packages/playbook.md#playbook-40)] and keep the case that continues an unfinished IR. Have the request in `pr-delivery-scenario.ts` ask for its IR.
   - Make the live DEV case and `check-acceptance-dev.mjs` expect one direct commit [[release-24](../packages/release.md#release-24)] [[release-25](../packages/release.md#release-25)].
   - Correct `README.md` and `docs/cli.md`. Add an Unreleased changelog entry that also says saved sessions including DEV do not reopen after the upgrade, because its registry intent changed.
   - Leave every other playbook, the public contracts and the package versions unchanged.

## Verification

Run these on the Task 1 change with `NO_COLOR`, `FORCE_COLOR` and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` unset, and leave the full suites to CI.
The integration cases have fixed time limits, so rerun any that time out on a busy machine and count only the passing run.

- `npx --no-install spex lint`, `node scripts/check-links.mjs`, `bash scripts/check-spdx.sh` and `npm run build`. The build leaves no unstaged change.
- `node scripts/check-slc-source-gears.mjs reference/dev/playbooks/dev/dev.md reference/dev/playbooks/dev/dev.playbook/dev.gears.md` and `node scripts/check-reference-packages.mjs`.
- `npx --no-install vitest run dev.playbook/ src/compiler-prompt-relays src/compiler-nested-calls src/compiler-results src/slc-source-contract`.
- `npx --no-install vitest run code-intent-review`.
- `npx --no-install vitest run captain-repository-entry -t 'nested BRANCH|issue-less /dev change|later DEV or PR step stops|finished shipped delivery'`.
- `npx --no-install vitest run --config vitest.acceptance.config.ts acceptance/playbook-live -t 'runs /dev headlessly'`, once. It makes real model calls and is the only check that shows a real Coder taking the direct path through DEV.
- `git grep -nE 'Create or continue an IR|Record these findings in the IR' -- reference/dev README.md docs/cli.md` prints nothing.
- `git diff --cached --stat ee53f3eb -- slc package.json 'reference/*/meta.yaml' reference/{branch,code,decide,inspect,pr,review} 'reference/sdlc/captain*' 'reference/sdlc/inspect*' '*.d.ts'` prints nothing.
- Read `git diff --cached ee53f3eb -- reference/dev` and confirm that it only removes the IR requirement.
