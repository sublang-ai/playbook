<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-141: Simple solutions within the original intent

## Status

Planned on `simple-solutions-within-original-intent` at `d4577130` (2026-12-21).
Task 1 stated both rules in the five playbooks, their specs and their tests, which completes Coder's work.
Independent review of the whole delivery and the pull request remain pending.
Boss approved editing the human-owned Sources under `reference/sdlc` for this change.
Delivery is authorized through one PR to `sublang-ai/playbook` targeting `main`, merged on green, with no issue to close, no release and no version change.
The PR text describes only the change, with no tool or session footer.

## Intent

Make the SDLC playbooks state two rules strongly enough that agents act on them:

- **Simple and reliable first.** Choose the simplest solution that reliably does what was asked. Replace a design that keeps needing exceptions or patches.
- **The original intent bounds the work.** The original request is the limit on scope as well as the goal at every step and in every called playbook. Unrequested work is a defect, just like missing work.

Every prompt already quotes the original request, so only the instructions beside it change.

## Deliverables

- [x] The DEV, DECIDE, CODE, REVIEW and PR prompts carry the obligations in Task 1.
- [x] Specs, Sources, GEARS, FSMs and tests agree and pass the checks below.

## Tasks

1. [x] **State both rules in the five playbooks.** In one commit, update the Sources, their compiled `gears.md`, `fsm.ts` and `fsm.js`, the specs and the affected tests:

   | Prompt | Obligation |
   | --- | --- |
   | DEV planning | Keep the plan and its note within the request. The note adds no work. |
   | DECIDE proposals and synthesis | Give both prompts both rules, with the topic as the limit. |
   | CODE, every phase | Treat the request as goal and limit. Choose the simplest reliable solution, replace a design that keeps needing exceptions, and leave out unrequested work. Keep a new IR to the fewest tasks the request needs. |
   | REVIEW, every Reviewer round | Report unrequested work and needless complexity as findings. No finding asks for work beyond the request. |
   | REVIEW, Coder disposition | Fix the root cause in the simplest way within the request. Replace the design when fixes keep adding exceptions or patches. |
   | PR check diagnosis and its call to CODE | Choose the simplest remedy that fixes the cause within the request. |

   - Use a few short, plain sentences and replace weaker wording where possible, such as “Keep to the original intent and follow what it asks” in CODE and “Avoid unnecessary complexity in code and tests” in REVIEW.
   - Keep each prompt's opening line, which integration tests use to recognize the step.
   - Extend [[playbook-68](../packages/playbook.md#playbook-68)] and its test item [[playbook-69](../packages/playbook.md#playbook-69)] from DECIDE's proposals to these prompts instead of adding items. Correct other items only where they conflict.
   - Revise [DR-118](../decisions/118-review-at-the-round-bound.md) in place where it limits the simplicity instruction to the proposers and calls the other prompts sufficient. Update its `map.md` summary.
   - Assert the new wording in each playbook's existing prompt tests. The DECIDE suite currently asserts that synthesis omits the simplicity instruction, so reverse that assertion.
   - Add no outcome, state, result field, round, check or configuration. Preserve routing, delivery and commit behavior. Leave Captain, INSPECT and BRANCH unchanged.

## Verification

Run these on the staged Task 1 change and leave the full suites to CI.

- Run `spex lint` and `npm run build`. For each `id` in `dev`, `decide`, `code`, `review` and `pr`, run `node scripts/check-slc-source-gears.mjs "reference/sdlc/$id.md" "reference/sdlc/$id.playbook/$id.gears.md"`.
- Run `npx --no-install vitest run dev.playbook/ decide.playbook/ review.playbook/ code.playbook/code.prompt-contract code.playbook/code.gears-fsm code.playbook/code.playbook.test pr.playbook/pr.prompt-contract pr.playbook/pr.gears-fsm`. Confirm the new assertions cover every row of the Task 1 table.
- Run `npx --no-install vitest run src/slc-source-contract src/compiler-prompt-prefix src/compiler-prompt-relays src/compiler-results src/compiler-nested-calls src/cross-references`.
- Run `npx --no-install vitest run pr.playbook/pr.playbook.test -t 'diagnoses and publishes successive repairs'` and `npx --no-install vitest run code-intent-review -t "on the 'pr' route"`. These drive the changed prompts through DEV, DECIDE, CODE, REVIEW and PR, including a repair.
- Run `git diff --cached --exit-code d4577130 -- slc package.json reference/sdlc/{captain,inspect,branch}.md reference/sdlc/{captain,inspect,branch}.playbook '*.d.ts' '*.registry.ts' '*.playbook.ts'`. An empty diff shows that the exclusions, public contracts, types and configuration are unchanged.
- Read `git diff --cached d4577130 -- '*.fsm.ts'` and confirm that only prompt text changed.
- Run `git diff --exit-code -- '*.js' '*.d.ts'` and `git diff --cached --check`. Confirm that `git status --short` shows only staged files.
