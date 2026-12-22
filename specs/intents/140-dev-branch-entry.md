<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-140: Continue a DEV delivery and script branch preparation

## Status

Planned on `dev-branch-entry` at `96b58d87` (2026-12-21).
DECIDE recorded the design in `5ed85e8c` and resolved both review findings in `96b58d87`.
Task 1 implemented the BRANCH naming decision, script steps, terminal results and integration fixtures.
Task 2 carries fresh creation and explicit continuation through both DEV routes, whole-scope CODE review and PR handoff.
Independent review of the whole delivery, owner acceptance and PR delivery remain pending.
Delivery is authorized through one PR to `sublang-ai/playbook` targeting `main`, with no issue to close and merge on green.
Keep standalone AI footers, session links and session IDs out of commits and the PR [[git-7](../packages/git.md#git-7)] [[git-8](../packages/git.md#git-8)].

## Intent

Implement [DR-050](../decisions/050-pull-request-delivery.md) so Boss can finish a delivery on the named, checked-out branch through DEV with the full review and PR path intact.
Keep the naming judgment short and move deterministic branch preparation into scripts.

## Deliverables

- [x] BRANCH prepares a fresh branch or verifies explicit continuation with the existing safeguards and receipt-owned entry revision [[playbook-43](../packages/playbook.md#playbook-43)] [[playbook-72](../packages/playbook.md#playbook-72)] [[playbook-49](../packages/playbook.md#playbook-49)].
- [x] DEV accepts both successful outcomes on both PR routes and carries the whole authorized change through CODE review and PR [[playbook-38](../packages/playbook.md#playbook-38)] [[playbook-48](../packages/playbook.md#playbook-48)].
- [x] The shipped artifacts, public contract and affected integration tests agree and pass the checks below.

## Tasks

1. [x] **Script BRANCH preparation.** Update the BRANCH source, its registry and the BRANCH output in `slc/workflow-contracts.json` [[compiler-workflow-contracts-1](../packages/compiler-workflow-contracts.md#compiler-workflow-contracts-1)]. Regenerate the workflow and cover naming, script execution, refusal and recovery [[playbook-50](../packages/playbook.md#playbook-50)]. Update affected fixtures that currently create a branch in a simulated Coder call so the real scripts perform the work.
2. [x] **Carry continuation through DEV.** Update DEV planning and branch result handling, regenerate DEV and exercise both routes through review and PR [[playbook-40](../packages/playbook.md#playbook-40)]. Preserve delivery evidence [[delivered-runs-6](../packages/delivered-runs.md#delivered-runs-6)]. Complete Verification and record the commands and results in the final task commit and review handoff.

Each task is one commit including its tests, emitted files and any necessary spec corrections.
Use the existing playbooks and limit changes to BRANCH, DEV's entry and the contracts and tests those changes reach.

## Verification

Run the following against the final staged implementation, leaving full suites to CI.

- Run `spex lint` and `pnpm build`. For each `id` in `branch`, `dev` and `pr`, run `node scripts/check-slc-source-gears.mjs "reference/sdlc/$id.md" "reference/sdlc/$id.playbook/$id.gears.md"`.
- Run `pnpm exec vitest run reference/sdlc/branch.playbook/ reference/sdlc/dev.playbook/ src/compiler-workflow-contracts.test.ts`. Verify the real Git cases in [[playbook-50](../packages/playbook.md#playbook-50)], including dirty trees, failed lookups, name collisions, mismatched or detached HEAD, the default branch and retry after uncertain checkout.
- Run `pnpm exec vitest run src/slc-source-contract.test.ts src/compiler-results.test.ts src/compiler-delivery.integration.test.ts src/compiler-nested-calls.test.ts src/compiler-prompt-relays.test.ts -t 'BRANCH|DEV|maintained dev|names only the workflow|marks every accepted governed arm|maintained nested-call target|conditional delegated input'`.
- Run `pnpm exec vitest run src/xstate-playbook-runtime.test.ts -t 'machine-backed final metadata|BRANCH.? unfinished final|DEV.? unfinished final'`.
- Check PR's branch entry revision wording and ancestry order [[playbook-44](../packages/playbook.md#playbook-44)] with `pnpm exec vitest run reference/sdlc/pr.playbook/pr.prompt-contract.test.ts reference/sdlc/pr.playbook/pr.gears-fsm.test.ts` and `pnpm exec vitest run reference/sdlc/pr.playbook/pr-opening.integration.test.ts -t 'reuses the pinned target'`.
- Run `pnpm exec vitest run reference/sdlc/code.playbook/captain-repository-entry.integration.test.ts -t "direct BRANCH|DEV with a nested BRANCH|issue-less /dev|delivery after a later DEV|reports /'dev' success.*local=false"` and `pnpm exec vitest run reference/sdlc/code.playbook/code-intent-review.integration.test.ts -t "on the 'pr' route"`.
  - In the nested BRANCH suite drive “finish the delivery on branch X” with real Git and controlled GitHub responses through CODE alone and DECIDE then CODE. Confirm no switch, creation or extra permission for work in scope. Assert review includes earlier commits from the target merge base and PR receives the same scope and exact evaluated revision [[playbook-40](../packages/playbook.md#playbook-40)].
  - Verify unrelated outgoing commits prompt a scope question, a refused entry starts no later child and fresh creation still reaches reviewed delivery.
- Run `git diff --exit-code -- '*.js' '*.d.ts'`, `git diff --cached --check` and `git status --short`. Confirm the rebuild leaves no unstaged or untracked outputs.
