<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-127: Accept numeric workflow references

## Status

All three Coder tasks are complete. Independent REVIEW, Boss acceptance and manual publication are pending.
DECIDE recorded the design in `efe77c66` and the evaluated revision is `5062b2f5`.

## Intent

Let PR 108 reach its first check wait whether the Judge returns `108` or `"108"`, and apply the reviewed design to CODE's IR and task references.
PR's opening outcome declares six semantic fields, beyond the probe's four-field limit, so [DR-091](../decisions/091-an-unrevealed-shape-is-the-machines-to-judge.md) left the numeric value to the opening guard.
CODE's probed outcomes also need the scalar shape rule in [DR-089](../decisions/089-judge-replies-take-the-machines-shapes.md).
Work locally on `fix/pr-number-reference` for Boss to publish by hand, without a new branch, pull request, release, tag or version bump.
Keep the IDE's `.gitattributes`, `spex.yaml`, `spex.lock` and `spex-packages/` out of commits.

## Deliverables

- [x] PR accepts either supported representation on the first adjudication and carries its canonical string through checks and delivery.
- [x] The shared runtime recognizes a field that admits both scalar shapes and preserves the Judge's original JSON type and value.
- [x] CODE carries numeric IR `48` as `"048"` and task ordinal `2` as `"2"`, preserving supplied text references. The six-workflow audit and regression results are recorded for REVIEW.

## Tasks

Each task is one commit and includes any refinement its implementation requires in the cited specs.

1. [x] **Fix PR opening.** First reproduce the numeric failure through the linked PR runtime. Update the PR Source, GEARS, opening guard and context assignment together, rebuild the shipping artifacts and cover the accepted and rejected cases in [[playbook-49](../packages/playbook.md#playbook-49)] and [[playbook-51](../packages/playbook.md#playbook-51)].
2. [x] **Recognize scalar string-or-number fields.** Update shape inference, Judge guidance, validation and the shipped runtime exports. Exercise the same-outcome probe, strict and unrevealed shapes, correction and preservation of original evidence through the shared factory under [[playbook-runtime-48](../packages/playbook-runtime.md#playbook-runtime-48)], [[playbook-runtime-77](../packages/playbook-runtime.md#playbook-runtime-77)] and [[playbook-runtime-103](../packages/playbook-runtime.md#playbook-runtime-103)].
3. [x] **Carry CODE references through the next phase.** Update CODE's Source, GEARS, FSM and shipping artifacts for every outcome that carries `irNumber` or `irTask`. Test the first and later Coder phases and the handoff to REVIEW under [[playbook-32](../packages/playbook.md#playbook-32)] and [[playbook-33](../packages/playbook.md#playbook-33)]. Complete the audit and run Verification on the final inputs.

## Verification

- Run `pnpm exec vitest run reference/sdlc/pr.playbook/pr-opening.integration.test.ts` with the new regression. In a temporary copy using the same test and dependencies, substitute the PR FSM from `5062b2f5` and confirm numeric `108` fails specifically because the first check wait is never reached. On the candidate, `108`, `"108"` and `"00108"` must each reach `waitForChecks` through the Judge port on one reply, keep the supplied value in the ledger with the correction unspent, and pass `"108"` to both the saved context and the wait command. Use the controlled GitHub fixture.
- Run `pnpm test` with the lockfile dependencies. Require the runtime shape matrix in [[playbook-runtime-103](../packages/playbook-runtime.md#playbook-runtime-103)], the CODE reference cases in [[playbook-33](../packages/playbook.md#playbook-33)] and the PR opening and terminal cases in [[playbook-51](../packages/playbook.md#playbook-51)] to execute and pass.
- For each of `pr` and `code`, substitute the workflow name for `<id>` in `node scripts/check-slc-source-gears.mjs reference/sdlc/<id>.md reference/sdlc/<id>.playbook/<id>.gears.md` and require success. Run `pnpm check:links`.
- With the intended sources and shipping siblings staged, run `pnpm build` and then `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'`. The rebuild must reproduce the staged JavaScript and declarations.
- For BRANCH, PR, CODE, REVIEW, DECIDE and DEV, compare each declared result field with its owner, compiled guard and downstream consumer. Record which fields admit numeric or boolean values, which are textual identities, and which counts or flags come from scripts or the machine. In the final report, explain why DR-091 allowed numeric `pullRequest` to reach the old PR guard and why CODE also needed DR-089's shape change.

### Result-field audit and regression evidence

| Workflow | Result fields, owners and consumers |
| --- | --- |
| BRANCH | DEV receives the textual branch name and issue summary plus the receipt's base revision. The issue number forms part of the request and branch name. |
| PR | Only `pullRequest` admits either numeric form. The URL, repository, base, delivery branch and merge policy are text. The receipt supplies the published head. Scripts consume the retained pins and own check totals and exit statuses. PR derives the boolean `localDefaultUpdated` for DEV. |
| CODE | The five IR-bearing outcomes accept numeric or text IR references and the four task outcomes also accept numeric or text task references. The next Coder phase and REVIEW receive the retained IR string. The task stays in phase context. Commit IDs come from receipts, and CODE derives `allReviewsPassed` from REVIEW's result. |
| REVIEW | Findings and dispositions are presentation text. Receipts supply commit and evaluated revision IDs. The machine counts rounds and returns boolean `noUnsettledFindings` to CODE or DECIDE. |
| DECIDE | The two proposals and the Coder report are presentation text. The commit receipt and REVIEW supply the revision IDs. The terminal returns a boolean review result to DEV. |
| DEV | Planning text accompanies the selected route. DEV checks its children's textual identities and boolean results and relays the selected child's output. |

Across the six workflows, questions and reports are presentation text and each Judge selects an outcome by its declared guard name. No Judge-owned result field requires converting a boolean.
With the opening FSM from `5062b2f5`, numeric `108` produced zero check waits. With the current FSM, `108`, `"108"` and `"00108"` each reached the first wait with `"108"` on one Judge reply.
The linked CODE cases reached the next Coder task or REVIEW with the retained IR string and preserved each supplied value in the ledger.
