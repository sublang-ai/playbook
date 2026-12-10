<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-130: Merge main and check REVIEW continuations

## Status

Task 1 merged the branch tip `2ae27c54` (the plan over `f563b39d`) with the fetched `origin/main` tip `1eeff496` on `fix/review-bound-does-not-fail-dev`, from merge base `296712a2`.
Task 2 traced all five findings to the released checker's synthetic context.
Both Coder tasks are complete.
The independent REVIEW covered the plan `2ae27c54`, merge `82f99525`, diagnosis `12e06287`, their resulting tree and the external note.
Coder accepted both findings and corrected the Task 2 record and note.

## Intent

Bring main’s delivered-run close and the branch’s bounded review handoffs together in a local merge commit.
Determine whether the five REVIEW continuation findings from released SLC 0.24.0 describe a reachable runtime exception, and correct the responsible behavior or document the required checker change.
Boss retains publication; this work uses the current branch without a rebase, pull request, release, tag or version bump.

## Deliverables

- [x] A two-parent merge preserving both changes, main’s numbering and every citation’s intended target.
- [x] A code-backed disposition for all five REVIEW states, with a linked-machine regression and fix for any real throw, or the requested SLC probe note for a checker limitation.
- [x] One independent review of the merge and the diagnosis outcome together.

## Tasks

1. [x] **Merge and reconcile.** Fetch `origin/main`, record both tips, and merge it into the current branch with `git merge --no-ff --no-commit origin/main`. Resolve all conflicts, including the 19 at the planned tips. Reconcile the decisions, spec packages, map, implementation and tests; regenerate shipping JavaScript and declarations from the resolved sources. Preserve delivered-close eligibility and reporting on the bounded review paths, including conditional success and failure. Keep main’s assigned IDs. Compare additions since the merge base and released reservations under [[meta-11](../meta.md#meta-11)] and [[meta-12](../meta.md#meta-12)]. At the planned tips, renumber this branch’s `playbook-captain` items 99–101 to 104–106 and its `playbook-runtime` items 112–113 to 116–117, respectively. Repoint citations, anchors and test references by the concern they name under [[meta-16](../meta.md#meta-16)]. Check DR and IR numbers by record kind under [[meta-22](../meta.md#meta-22)]; no record collision exists at the planned tips. Commit the resolution as the merge itself. Keep the IDE’s `.gitattributes`, `spex.yaml`, `spex.lock` and `spex-packages/` out of every commit.
2. [x] **Diagnose the REVIEW continuation inputs.** Trace `firstReview`, `firstReviewUnclassified`, `fixFindings`, `reviewAfterFix` and `reviewAfterRejection` from their linked entries through a Boss question and answer. Compare the runtime context supplied to each `invoke.input` with the released checker’s probe context. If a supported continuation throws, reproduce the exception on the linked machine before fixing its cause; commit the regression, fix, affected specs and shipping artifacts together. If the probe creates an unreachable input, write the exact required SLC change to `/Users/basicthinker/Projects/SubLang/.spex-rsi/slc-review-continuation-probe.md`. Include the offending input, its runtime counterpart, the responsible checker code, the proposed algorithm and a regression that still detects a genuinely broken continuation. Record the evidence and outcome in this IR. Other workflows’ static findings are outside this task.

## Verification

- Verify the merge parents against the recorded tips with `git rev-list --parents -n 1 <merge>`. Compare the merged package headings and numbered record filenames with both parents and the public release tags. Inspect references to each reused or reassigned number in specs, tests and other tracked text; confirm that each points to the same concern as on its originating side. Run `spex lint`, `pnpm check:links` and `git diff --cached --check`.
- Run `pnpm build`, stage the intended shipping outputs and repeat the build. Check `git diff --exit-code -- ':(glob)**/*.js' ':(glob)**/*.d.ts'` and check for untracked emitted siblings. Run `pnpm test` with the lockfile dependencies and `npm run prepush`. Verify both incident handoffs, the blocking stop, delivered-close eligibility and reopen behavior. Exercise a conditional CODE success with its report and delivery proof, and a stopped run with an unmerged PR; confirm that Boss receives the appropriate evidence and close is offered only with completed delivery.
- With the same published `@sublang/slc@0.24.0` executable, Node version and dependencies, run `slc --version` and `slc check fsm reference/sdlc/review.playbook/review.gears.md reference/sdlc/review.playbook/review.fsm.ts` on isolated copies of `f563b39d`, the fetched main parent and the merged candidate. Record the input blob IDs, exit status, stdout and stderr for each. Repeat on the final inputs if a fix changes them.
- Drive the linked REVIEW machine using scripted players and Judge, starting through the ordinary and declared nested entries as applicable. For each named state, reach it by valid transitions, park on its question, deliver the matching Boss answer and inspect the resumed player input or exact exception. Include a valid inherited design report and its first-commit pin, and ordinary input without a report. Run `pnpm exec vitest run reference/sdlc/review.playbook/review.playbook.test.ts reference/sdlc/review.playbook/review.gears-fsm.test.ts`. For a checker-only outcome, verify the note at the requested path against the released probe and the observed linked-machine behavior. For a runtime fix, show the linked regression failing before the fix and passing afterwards.
- After both tasks, review the merge resolutions and the diagnosis, including the external note if written, in one independent review.

## Task 2 evidence

Published `@sublang/slc@0.24.0` ran on isolated Git exports with Node 25.8.0 and the same dependencies (lockfile blob `a0f63354046b36876a3d05b7b1c83979ab4a0f74`).
Each `slc --version` exited 0 with stdout `slc 0.24.0`.
All version and check stderr streams were empty.
The REVIEW-only check in Verification produced these results.

| Revision | REVIEW GEARS blob | REVIEW FSM blob | Check exit and stdout |
| --- | --- | --- | --- |
| Branch before plan, `f563b39d` | `e1df92e0f133bd08825cde70571f62e4cf8039ed` | `6720da4b5ab697d1c5c864a1c0633c191330fe48` | 1, branch output below |
| Main parent, `1eeff496` | `bb77ae58fb0bc84c9c1e18bfda3b26992ed9aed7` | `f87317b529f7ddb11ff51244c1b3d42483c99644` | 0, main output below |
| Merge, `82f99525` | `e1df92e0f133bd08825cde70571f62e4cf8039ed` | `6720da4b5ab697d1c5c864a1c0633c191330fe48` | 1, byte-identical to branch |

Main stdout

```json
{"schema":"sublang.slc.check.v1","status":"verified","findings":[]}
```

Branch and merge stdout

```json
{"schema":"sublang.slc.check.v1","status":"failed","category":"artifact","findings":["firstReview: invoke.input threw on a continuation turn: Cannot read properties of undefined (reading 'reviewerOutput')","firstReviewUnclassified: invoke.input threw on a continuation turn: Cannot read properties of undefined (reading 'reviewerOutput')","fixFindings: invoke.input threw on a continuation turn: Cannot read properties of undefined (reading 'reviewerOutput')","reviewAfterFix: invoke.input threw on a continuation turn: Cannot read properties of undefined (reading 'reviewerOutput')","reviewAfterRejection: invoke.input threw on a continuation turn: Cannot read properties of undefined (reading 'reviewerOutput')"]}
```

Each of the five mappers calls `reviewRelays`.
SLC's `ordinaryTurnContext` turns a read of the initially absent `verifyDesign` into the string `"«verifyDesign»"`.
The released `probeContinuationInput` passes it to the mapper alongside the schema-3 question and answer.
Its missing `report` causes the exception at `context.verifyDesign?.report.reviewerOutput`.
Replaying each captured call with just `verifyDesign` restored to undefined preserved both question and answer.

On the linked machine, an ordinary start reaches `firstReviewUnclassified` and a declared nested start reaches `firstReview`.
Findings reach `fixFindings`.
A committed fix or a rejection reaches `reviewAfterFix` or `reviewAfterRejection`, respectively.
Scripted players and Judge parked each reachable state on its own question and resumed it with the matching Boss reply.
Every resumed mapper passed the exact parked record and answer to the correct role.
Entries without a report produced empty design relays.
With a valid `verify-design` handoff, the verbatim inherited report and first implementation commit reached the resumed player together.
The linked entries and resume actions never assign a string to `verifyDesign`.

The compiler change and its positive and negative regression cases are recorded in `/Users/basicthinker/Projects/SubLang/.spex-rsi/slc-review-continuation-probe.md`.
It specifies how to distinguish a reached mapper exception or dropped question/answer from an unverified path.
The five reported continuation exceptions require a checker correction only.

### What the released command checks next

On the branch and merge, `fsmConformanceFindings` returns the five continuation findings before calling `checkGearsFsmArtifact`, which in turn runs bounded coverage only after GEARS-to-FSM mapping succeeds.
Run the following command from each of the three isolated exports above, with `SLC_DIST` exported as the absolute `dist` directory of the published 0.24.0 package.
It checks mapping and runs coverage independently on the same TypeScript FSM and source text, with the released default limits of eight invocations, 64 attempts and 300,000 ms.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const slc = await import(process.env.SLC_DIST + '/verify.js')
const base = './reference/sdlc/review.playbook/review'
const fsm = await slc.loadFsmModule(base + '.fsm.ts')
const config = slc.findMachineConfig(fsm)
const options = { artifactSchema: 3, sourceText: readFileSync(base + '.fsm.ts', 'utf8') }
const { findings: mapping } = slc.prepareGearsFsmConformance(
  readFileSync(base + '.gears.md', 'utf8'), config,
  { ...options, concurrentRoleSets: slc.findConcurrentRoleSets(fsm) })
const coverage = await slc.checkFsmCoverage(fsm, options)
console.log(JSON.stringify({ mapping, coverage, witnesses: Object.hasOwn(fsm, 'coverageWitnesses') }, null, 2))
JS
```

| Revision | Mapping findings | Coverage findings | Exported `coverageWitnesses` |
| --- | ---: | ---: | --- |
| Branch `f563b39d` | 1 | 41 | absent |
| Main `1eeff496` | 0 | 0 | absent |
| Merge `82f99525` | 1 | 41 | absent |

The mapping finding is `GEARS item review-1 maps to 2 FSM states (expected exactly one: firstReview, firstReviewUnclassified)`.
Both states cite `REVIEW-1`, and the declared and undeclared entries require their distinct first states under [[playbook-34](../packages/playbook.md#playbook-34)].
[DR-108](../decisions/108-compiled-gears-is-a-spec-package.md) and the [GEARS-to-FSM definition](../../slc/gears2fsm.md) require exactly one implementing state per action item, while [[playbook-1](../packages/playbook.md#playbook-1)] fixes REVIEW's four action items.
These Playbook requirements conflict even with a correct continuation probe.

Of the 41 coverage findings, four concern `BOSS_INTERRUPT` targets and 37 concern results or transition arms across the five acting states.
For example, `BOSS_INTERRUPT target firstReview: exhausted 8-invocation path depth; exhausted 64-attempt path budget` and `state firstReviewUnclassified: onDone arm 0 remains unproved: exhausted 64-attempt path budget`.
The cause of these unproved paths remains unclassified.
Boss retains the decision on follow-up for the mapping conflict and coverage findings.
