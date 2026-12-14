<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-138: Recognize pull request delivery

## Status

Planned on `recognize-pr-delivery` at `bcc0619e` (2026-12-14).
The design comprises `7ad034aa`, `d2f2dcff` and `bcc0619e` over `7807f4a9`.
The request reports three nonblocking findings from round three.
When task 1 ran, the available review text ended at round two. Task 1 applied three reconstructed corrections to the specs.
Implementation review supplied the actual round-three findings. The review fix addresses them below.
Task 2 added live guard admission and the reading instructions.
Task 3 applied guard admission to recovered outcomes and preserved the invocation, evidence and fences on refusal.
Task 4 added the stopping-turn explanation and grounded later diagnosis in the run's delivery evidence and available controls.
Task 5 reproduced the PR compiler limit and verified generation of the action IDs, delivery milestones and relay on a scratch DEV build.
Task 6 rebuilt the linked PR workflow with both opening routes, early auto-merge, independent confirmation and updated opening and conformance tests.
Task 7 exercised direct and nested publication, interrupted waits and repairs, exact merge confirmation and successful closure after a later fault.
Task 8 updated the 21.0.0 release records and verified the corrected local package.
The task 8 commit records the commands, results and tarball SHA-256.
Independent REVIEW found changes to make. Reassessment, owner acceptance, delivery and release qualification remain pending.

## Intent

Implement [DR-122](../decisions/122-pr-follows-github.md) and [DR-123](../decisions/123-check-the-outcome-before-delivery.md) in the unreleased 21.0.0.
An opening call that publishes, reuses or goes beyond its assignment should continue from the delivery GitHub shows.
Boss should be able to see what stands, act on a genuine stop and close proved delivery without repeating work.

## Deliverables

- [x] Three reconstructed corrections in task 1 and the three relayed findings in the review fix.
- [x] Guarded live and recovered outcomes, actionable stop reports and preserved delivery closure.
- [x] Pipeline-generated PR workflow with early auto-merge, exact confirmation and scripted integration coverage of every opening state.
- [x] Verified 21.0.0 candidate, final evidence for all three corrections, changelog and corrected-pack checklist.

## Tasks

Each task is one commit.
Keep the affected specs, tests and shipping files in sync within the owning task.
Use the repository pipeline for every affected playbook and never hand-edit compiled output.
For each rebuild, record `slc --version` and copy this checkout's `slc/` contents into `$scratch/playbook/`.
From a scratch directory containing the Source, run `SLC_PIPELINE_PATH="$scratch" slc playbook "$id.md" --rebuild --link "$checkout/src/runtime.ts"` with normal optimization, where `$checkout` is the absolute repository root and `$id` is the workflow name.
Record the selected inputs, command, stages and SHA-256 hashes of the inputs and generated files.

1. [x] **Settle the three review corrections in the specs.** Record each disposition and its item locations in the commit.
   - Extend the opening identifier cases in [[playbook-51](../packages/playbook.md#playbook-51)] to both arms of [[playbook-49](../packages/playbook.md#playbook-49)], including normalization, correction and routing to read-only confirmation for `reportedMerged`.
   - Make the fixed English explanation explicit in [[playbook-captain-102](../packages/playbook-captain.md#playbook-captain-102)] and verify it alongside a reply in Boss's language in [[playbook-captain-103](../packages/playbook-captain.md#playbook-captain-103)], with the fallback reason stated once.
   - Clarify the distinction between the `no-action` reconciliation result and the parked invocation's published `judge-failed` cause in [[playbook-runtime-79](../packages/playbook-runtime.md#playbook-runtime-79)]. Align the saved-result assertions in [[recovery-11](../packages/recovery.md#recovery-11)] with the refusal reason `saved semantic candidate is invalid` in [[playbook-runtime-77](../packages/playbook-runtime.md#playbook-runtime-77)].
2. [x] **Check live outcomes before delivery.** Implement guard selection on the reconciled event without executing actions or binding a question. Exercise the single durable correction, readings with no outcome, actual transition evidence and unaffected unmarked arms [[playbook-runtime-78](../packages/playbook-runtime.md#playbook-runtime-78)] [[playbook-runtime-82](../packages/playbook-runtime.md#playbook-runtime-82)]. Update the reading instructions and continuation tests [[call-continuation-8](../packages/call-continuation.md#call-continuation-8)].
3. [x] **Apply admission on recovery.** Cover fresh and retained assessments, saved player output, reconciliation and checkpoint return at the reconstructed invocation [[recovery-11](../packages/recovery.md#recovery-11)] [[playbook-runtime-80](../packages/playbook-runtime.md#playbook-runtime-80)]. Preserve receipts, fences and the correction budget across rejection and restart.
4. [x] **Explain genuine stops.** Implement the result-phase instructions, deterministic shell report and later diagnosis [[playbook-captain-103](../packages/playbook-captain.md#playbook-captain-103)] [[troubleshooting-13](../packages/troubleshooting.md#troubleshooting-13)]. Test direct and nested causes, model and fallback replies, evidence attribution and available actions. Reuse [DR-117](../decisions/117-close-a-delivered-run.md) for delivery reporting and closure.
5. [x] **Make regeneration preserve delivery evidence.** Reproduce the documented PR compilation limits in scratch. Resolve generation gaps in the repository's maintained inputs and pipeline, including the declarations required by [[playbook-1](../packages/playbook.md#playbook-1)] and [[delivered-runs-6](../packages/delivered-runs.md#delivered-runs-6)]. Exercise the generation path with the candidate definitions, catalog and runtime. Preserve compiler checks and the public workflow contracts.
6. [x] **Compile the corrected PR workflow.** Update `reference/sdlc/pr.md` and regenerate the complete linked workflow. Implement entry, continuation, publication and diagnosis [[playbook-44](../packages/playbook.md#playbook-44)] [[playbook-46](../packages/playbook.md#playbook-46)], both waits, repair publication, merge and confirmation-only routing [[playbook-45](../packages/playbook.md#playbook-45)] [[playbook-70](../packages/playbook.md#playbook-70)] [[playbook-47](../packages/playbook.md#playbook-47)]. Update artifact conformance and opening tests together. Preserve caller independence under [DR-118](../decisions/118-review-at-the-round-bound.md).
7. [x] **Prove the composed paths.** Complete the direct and nested scripted matrix [[playbook-71](../packages/playbook.md#playbook-71)]. Exercise repair races, interrupted waits, loss of acknowledgement, delivery relay, restored reports and successful closure after a later fault [[delivered-runs-7](../packages/delivered-runs.md#delivered-runs-7)] [[delivered-runs-8](../packages/delivered-runs.md#delivered-runs-8)].
8. [x] **Verify the corrected 21.0.0 pack.** Keep the version unchanged. Update `CHANGELOG.md` and `docs/releases/21.0.0-preparation.md`, distinguishing earlier artifacts, fresh evidence and checks still to repeat. Run all Verification on the intended tree and record results and the pack digest in the commit.

Independent REVIEW of the full change, Boss acceptance, PR delivery with auto-merge and release qualification remain separate milestones.
Before pushing, run `npm run prepush` [[release-42](../packages/release.md#release-42)] and name the corrected-pack reruns in the PR description.

## Verification

- Run `spex lint` and `node_modules/.bin/vitest run src/cross-references.test.ts`. Check the three task 1 corrections against their cited items and final integration cases.
- For each affected workflow, compare the final inputs and shipped GEARS, FSM and linked files with the hashes from its successful pipeline run. Rebuild on drift. Run `node scripts/check-slc-source-gears.mjs "reference/sdlc/$id.md" "reference/sdlc/$id.playbook/$id.gears.md"`. A failed stage or manual reconciliation cannot qualify the pack.
- Run `pnpm test` with the lockfile dependencies. Use real Git worktrees, the shipped workflows, scripted players and a scripted Git host under [[release-43](../packages/release.md#release-43)]. Exercise new publication, up-to-date reuse, registering, running, passed and failed checks, prior or intervening merge, closed unmerged PRs and a Coder who already acted. Vary wording independently of host state. Assert destinations, exact heads, progress and absence of duplicate writes.
- Exercise enabled, unavailable, refused, pending and withdrawn auto-merge, compatible queues and repaired heads. Verify pending acceptance survives transient read failures, the six-read bound, late required failures and exact merge precedence. Verify the recovery and reporting matrices in tasks 2–4, including an attributed PR and commits, no publication inferred from a local commit, and one durable close without repeating work.
- With intended outputs staged, run `pnpm build`, `git diff --exit-code -- '*.js' '*.d.ts'` and `git ls-files --others --exclude-standard -- '*.js' '*.d.ts'`. Require no drift or untracked outputs. Run `pnpm check:links`, `bash scripts/check-spdx.sh`, `git diff --cached --check` and `pnpm smoke:release`. Run `npm pack --pack-destination "$scratch"`, record the tarball's SHA-256 and compare its affected shipped files with the verified tree.
- Check both release records name the corrected-pack reruns, including the scripted suites, build drift, smoke, installed 20.0.0 job upgrades, CI and artifact policy, live acceptance, manual terminal checks, managed installation and paired CLI/SDK qualification [[release-10](../packages/release.md#release-10)] [[release-46](../packages/release.md#release-46)] [[release-36](../packages/release.md#release-36)].

## Evidence for the three reconstructed corrections

- [Opening identifiers](../../reference/sdlc/pr.playbook/pr.playbook.test.ts) exercise numeric and padded PR numbers, correction and rejection on both opening arms. A reported merge enters read-only confirmation without publication or a check wait.
- [Stopping replies](../../reference/sdlc/code.playbook/captain-stop-delivery.integration.test.ts) put fixed English guidance before the Spanish model reply and give the fallback reason once. The cases distinguish local commits, reported progress and confirmed delivery.
- [Reconciliation](../../src/role-runtime-transition.test.ts) returns `no-action` while the invocation retains `judge-failed` with reason `saved semantic candidate is invalid`. [Step recovery](../../src/step-recovery.integration.test.ts) checks saved results, receipts and the correction budget across restart.

## Review corrections

- Captain stop reports [[playbook-captain-102](../packages/playbook-captain.md#playbook-captain-102)] apply whenever the leaf actually stops, including a retry or a refused saved result. [Integration cases](../../reference/sdlc/code.playbook/captain-stop-delivery.integration.test.ts) distinguish a new stop from a later turn that leaves the step parked.
- The result-phase prompt and shell lines [[playbook-captain-103](../packages/playbook-captain.md#playbook-captain-103)] have separate assertions for refused identities, publication and unsupported accounts. The scripted reply supplies no evidence of model compliance.
- Both check waits [[playbook-70](../packages/playbook.md#playbook-70)] retry unreadable evidence five seconds apart, reset after a readable observation and stop on the sixth consecutive failure. [Scripted GitHub cases](../../reference/sdlc/pr.playbook/pr.playbook.test.ts) cover both heads, including a lost enable response and two groups of five failures.

## Task 5 compiler evidence

These scratch runs exercised generation without replacing a shipping workflow.
Each used SLC 0.24.0 built at `73bda504`, normal optimization and the rebuild command under Tasks, with the copied pipeline in `$scratch/playbook` and both runtime package roots resolving to this checkout.
The compiler and reviewer used Codex `gpt-6.1-sol` at medium effort.
Both DEV builds completed `text2gears`, `optimize`, `prefix`, `gears2fsm`, `link` and the lifecycle check.
The tables record SLC's selected inputs and the files each stage left behind.

- **PR** used `pr.md` and the definitions at `0635562e`. The Source check at `text2gears` read 34 ordinary returns as caller outputs. The correction needed 2,028,951 characters against a limit of 1,048,576. Only a draft was produced. The separate shipped FSM check passed with advisory messages about expanded inputs.
- **Control** ran SLC's return checker against shipped PR GEARS. The Source copy used “supplies” for “returns” on lines 20, 51 and 206, “routes to Coder” on line 447 and parentheses around the 30 JavaScript return expressions mistaken for fields. All five command syntax trees matched after stripping parentheses. Findings fell from 34 to zero. Adding `Always return missingCallerOutput to the caller.` still failed. Task 6 must apply the convention to the corrected Source and pass the full pipeline.
- **D1 and D2** used a copy of `dev.md` with “shall not return to the session Captain” rephrased as “shall not go back to the session Captain” for the same check. D1 used interim definitions and passed SLC through linking. It split the optional corrections line into a separate CODE call, yielding seven actions and eight milestones.
- **D2** used the final definitions. It preserved `dev-1` through `dev-6`, both BRANCH and all four clean CODE milestones and only the PR relay. The linked factory loaded and constructed a runtime with both delivery methods. Both builds passed the Source, FSM, link and entry checks. The FSM checks reported advisory gaps in proving expanded inputs and transition coverage (55 in D1, 47 in D2). Neither build qualifies a shipping PR pack.

| Run | Input | SHA-256 |
| --- | --- | --- |
| All | `materialize-link.mjs` | `60d4254c37d64454da9160fbb0d8f63911ca73a78fe927be94ee2073646c12d1` |
| All | `meta.md (Chinese)` | `78e528aee1d8f5b4946c53e119a81c7548df53bd09f8458152c2c2aaa386cd82` |
| All | `meta.md (English)` | `ed90e3e82e18d3893e52d18e80d795406bc9a0b5915416ee73295a4d7c7ff52a` |
| All | `optimize.md` | `3c1d305691bcf6a776916d99fccf3921fda018bedef33c9be51edb3e8f2d6576` |
| All | `prefix-prompts.mjs` | `a79f8de13ce25185b908fbc0ef5f848db35f100c25086d9033ddcaf9f3f96470` |
| All | `prefix.md` | `e693100fe59af46d63d6a2e1bb3aaa1ff841d2396a9f0cfb384aa4a0e2152abe` |
| All | `slc.pin-inputs.json` | `1c6715399f7951d423aabbd48a9b7f3a97e580c43a866d233892687888fc7ee3` |
| All | `src/runtime.ts` | `52929a9d89d0d20a8617581e55ed4f2e46ef02c361eb011b221bcc5067ea2287` |
| All | `workflow-contracts.json` | `21ed0590a4e04e0308fdb2fedca73fcd6291386937db824b0ed3531fb46bca05` |
| D1, D2 | `dev.md` | `7e60fd685817ce985a7127b24ccfdbe75dacf3c365e098fdbe849f536973c0ae` |
| D1, D2 | `link.md` | `c9a1b7a341b6071c2e04bdeed27b31209b2eb01f22a7a610a70b9e03c5ee9a7b` |
| control | `PR checker control` | `70c3bef32261169c9a99edc525f6d4a7aa61fe441525cb93e180035a283a48f3` |
| D1 | `gears2fsm.md` | `f8a56f54156d5d2c03643e47d940acc6dd50d6762184655cdaec8084108ae152` |
| D2 | `gears2fsm.md` | `daa6e8a60e8db1d51cb5f007267c7347725bf3520cacedb87a29ae920318fc72` |
| PR | `gears2fsm.md` | `b9d473437885632b8cf4e45e53e5ed1e4dc3c2480b975b42747d437b2caf0e6f` |
| PR | `link.md` | `0f5668e91c3d9d94d3686ef52d0baa6cd6a59dc6b6dc391dbe4626bce2d5eacf` |
| PR | `pr.md` | `7b99e3a7dce67701de721aceeb321134029fa0506095219beddea8307b1995c5` |
| D1 | `text2gears.md` | `35447a9a8ae38bb4988af7f581ec84574f586f74f492ae402c73cb2e05bb6876` |
| D2 | `text2gears.md` | `fe40cc1b3b96907c301313a11713d0e3666051548cdd53e507f83666805ab50d` |
| PR | `text2gears.md` | `f7263ce0015dcb590bc67e6b9bd29d0bfe51fb99adbb9d17a248288ab61ba75e` |

| Run | Output (grouped by digest) | SHA-256 |
| --- | --- | --- |
| PR | `pr.gears.raw.md` | `c7670c64001bbead7e12c95e78e3d2307f13cb743ffbe30081787e362decfa56` |
| D1, D2 | `.slc-verify/controller-contract-value.d.ts` | `fde12064556496889a540f469d724519eb4249f80b86ea5eb7602685a00f1175` |
| D1, D2 | `.slc-verify/controller-contract-value.js` | `dbb6f2dc042fbf76901d4fd3d0705b7deb8a50ac6418e95a87d9263bfbfcbd0d` |
| D1, D2 | `.slc-verify/hash.d.ts` | `bc0a8ba0f9f256c2e19b84a6814e68a7322691d0b9acc001259d021be654de0f` |
| D1, D2 | `.slc-verify/hash.js` | `9546165b310e9863bd029747ba99dbd94006f8cd8c97e9d40e50531ca05273d3` |
| D1, D2 | `.slc-verify/verify-coverage.d.ts` | `8fee51274776a72319ca7bed81cfa4b0c0a47160fa1c8c12169a345f875a7302` |
| D1, D2 | `.slc-verify/verify-coverage.js` | `8c32cfc97bc93ac43e2fff56ebfeb69cb9846ea84acee5926caf9d5729f33285` |
| D1, D2 | `.slc-verify/verify-literal-child.d.ts` | `3a8d43a9d0270f78fbb168b3e77cf80072f7e8aa1ed766060bf8e19c844ccd75` |
| D1, D2 | `.slc-verify/verify-literal-child.js` | `bc7c977b61e2f3049711e96dc968029786196f55402aca39b4af9d03c8193388` |
| D1, D2 | `.slc-verify/verify.d.ts` | `0efd526bfcd25965cf5ef668bead7e907d08470024e4ab0c9c84790a21860e7e` |
| D1, D2 | `.slc-verify/verify.js` | `e07a4e05ca15fdef677ae8e957990fb51b492cdbd116a676b7a3f02baefded1b` |
| D1 | `build-manifest.json` | `7510ff66ddda9780c1a95a66f553bf2ee50d179e7026ac0f3edeaf29a3ffb199` |
| D1, D2 | `dev.fsm.coverage.test.ts` | `06091e4e1e56e2b824e862f8ae59553f7159ea9ca45db6b6b821caae6f874f40` |
| D1 | `dev.fsm.introspect.test.ts` | `01b8e49e89976aec04cd1992e4136d9d3afd059328e6b64aa47a8a61b1151352` |
| D1 | `dev.fsm.ts` | `4b3620dfb3c13b51cb28611a77ab1ad49038fa6037c7cf0852f4bb971fc87414` |
| D1, D2 | `dev.gears-fsm.test.ts` | `2fc7c36ea51b283d3e2de255b332e2ec8011609e7890d806ea8c96ab2f9c6acc` |
| D1 | `dev.gears.md` | `b614f8eb728728d59f3ab6aca6a8c129e6eb102e8269c18ad170da66a2ddb1c1` |
| D1 | `dev.gears.opt1.md`, `dev.gears.raw.md` | `d7da33af7d93f0508f9e68ea02bcb8700294a614d4f4b48bf9863404eb9f9063` |
| D1 | `dev.playbook.ts` | `c87624fcdcdc3b1afd306cbec7bba06dd9aeb5c45b4a0bfb8b589200a10b3280` |
| D1 | `dev.prompt-contract.test.ts` | `85300222cc8144594f5b8ca05a633f7b0a2c62c10b2b422608586419e1548348` |
| D1, D2 | `../dev.mjs` | `a8a70e0b77551f5576b5948d0ae06d5ea141e390bf213f2dace198ed9590f515` |
| D2 | `build-manifest.json` | `527012f0d995f68a4cc15546caab979202285653b0f9a32b1d5b31a81de8e5a4` |
| D2 | `dev.fsm.introspect.test.ts` | `5b90bf715e1a5900a42f69bd37f7d6099948ea3e436d550c5ca6e03eeaaaa84b` |
| D2 | `dev.fsm.ts` | `a0dcb8fea7fbff3e7ccd0e0d641dc0fbb0101576428edfa32f4946eb58781b10` |
| D2 | `dev.gears.md` | `3ea1bba272ef57ac8dd283b1e0f3d6d13a98a55ab080d3efdd124dadb0191f51` |
| D2 | `dev.gears.opt1.md`, `dev.gears.raw.md` | `3dce4fb1aec21d3768ad86dc8b6d7a84748e374a89bf6da7a8dabbe569672ba6` |
| D2 | `dev.playbook.ts` | `27c855c785d09d78a047a803cd52395cd2d165a6f180d8f748f2734667f02573` |
| D2 | `dev.prompt-contract.test.ts` | `ada2e6c6c684780f7d6561b95ca0623250efc47394736892cf700fc959daa736` |

## Task 6 compiler evidence

All runs used the PR Source, SLC 0.24.0 at `73bda504`, the pipeline copy and the normal rebuild command under Tasks.
The runtime and XState package roots resolved to this checkout and its lockfile installation.
The compiler and reviewer used Codex `gpt-6.1-sol` at medium effort.
The tables include the selected SLC inputs, intermediate artifacts and the files emitted for this workflow.
Run G supplied the GEARS, machine and link at task 8. The review rebuild below supersedes it.

- **A** reached `gears2fsm`. I stopped it after optimization left three mechanical commands with Captain. The pass now treats a validated operation selector as data.
- **B** preserved all five commands as scripts. I stopped it during machine review when an actor probe admitted a repository without a hostname.
- **C** passed the machine gate and all 16 opening probes. The SLC link gate rejected the JavaScript sibling emitted by a scratch TypeScript build because it checks the TypeScript machine directly. Tests on the provisional artifacts also exposed a malformed repair commit accepted for publication, an uncovered non-JSON child result, a NUL passed to process creation and an extra constructor option.
- **D** and **E** stopped during `text2gears` as the remaining binding, constructor and license requirements from those probes were incorporated. Neither supplied an accepted stage.
- **F** failed the machine gate. SLC compares each initial command to its GEARS template, and the new empty-string rule for absent pins contradicted that contract. The corrected definition preserves unbound placeholders, substitutes only once and passes an empty argument for a supplied value containing NUL.
- **G** completed `text2gears`, `optimize`, `prefix`, `gears2fsm`, `link` and the lifecycle check. The linked module imports the verified TypeScript machine. The package build rewrites that import to the emitted JavaScript sibling. The authored test suites remain in the repository and the compiler's temporary verification files stay in scratch.
The final Source comparison, FSM, link and entry checks passed with zero findings.
The FSM checker listed 61 informational proof gaps. The authored suites exercise the actual transitions and command bindings.

| Run | Input | SHA-256 |
| --- | --- | --- |
| A | `gears2fsm.md` | `aae7274a6cbdf9a8720c7f606747792e14233e958793f73b880e4e0471f5b3e5` |
| B | `gears2fsm.md` | `fdfd931cc03493e14c8fa91907e803c6d3a3133caa6910922814aad07a147a17` |
| C | `gears2fsm.md` | `c184ebd0046adc3847a27281b0ff950edb13861ff3173221418ca8c2559075aa` |
| D | `gears2fsm.md` | `5030f456d8748ccf2f8f372a2806f1f6a29b33dbb6dafb334d12fe7e45696cf9` |
| E | `gears2fsm.md` | `8b10ab2e389df1b0a4de61ee4db98798994a3856a48d4c527491992e266ef722` |
| F | `gears2fsm.md` | `0b7dc134f1077ac79c15a8139b822c72e561edfbe8644f2b256815492cd509f6` |
| G | `gears2fsm.md` | `59d79334c2ecf38062e90b786dfc77647215fecca23f71e2f1625a3a230ddfb4` |
| A, B, C, D, E | `link.md` | `c9a1b7a341b6071c2e04bdeed27b31209b2eb01f22a7a610a70b9e03c5ee9a7b` |
| F, G | `link.md` | `e2e8b9b3f9f513142ac118c3924bb989a10c5c46a11d9277ba4d38e7fafe9ddd` |
| A–G | `materialize-link.mjs` | `60d4254c37d64454da9160fbb0d8f63911ca73a78fe927be94ee2073646c12d1` |
| A–G | `meta.md (Chinese)` | `78e528aee1d8f5b4946c53e119a81c7548df53bd09f8458152c2c2aaa386cd82` |
| A–G | `meta.md (English)` | `ed90e3e82e18d3893e52d18e80d795406bc9a0b5915416ee73295a4d7c7ff52a` |
| A | `optimize.md` | `3c1d305691bcf6a776916d99fccf3921fda018bedef33c9be51edb3e8f2d6576` |
| B, C, D, E, F, G | `optimize.md` | `62b153f4d4f58c75edfc648ae28f65db2152d2d027cfbb9db618f261b63376b8` |
| A–G | `pr.md` | `7b0aaa82b7a3ec98a5af52c318d69a6cea87391dcca5be09697d11b2f29a684e` |
| A–G | `prefix-prompts.mjs` | `a79f8de13ce25185b908fbc0ef5f848db35f100c25086d9033ddcaf9f3f96470` |
| A–G | `prefix.md` | `e693100fe59af46d63d6a2e1bb3aaa1ff841d2396a9f0cfb384aa4a0e2152abe` |
| A–G | `slc.pin-inputs.json` | `1c6715399f7951d423aabbd48a9b7f3a97e580c43a866d233892687888fc7ee3` |
| A–G | `src/runtime.ts` | `52929a9d89d0d20a8617581e55ed4f2e46ef02c361eb011b221bcc5067ea2287` |
| A | `text2gears.md` | `dfbc59e2b80848ba670565e5c5b7dff6d828bb9107b84b055ab2e8f762f65083` |
| B, C, D, E | `text2gears.md` | `d1de019aac10f833145277badebdd7d8481161c7cc4764b253b4f58ea16a929c` |
| F, G | `text2gears.md` | `c6549cc3a115f50ad9f3cb6cf12615275629353d6837725c08cc874cc603f5db` |
| build | `tsconfig.json` | `cea3e916e0360565351a78c682118c1f89432ac30aad8da1f135e64b191cb514` |
| A–G | `workflow-contracts.json` | `21ed0590a4e04e0308fdb2fedca73fcd6291386937db824b0ed3531fb46bca05` |

| Run | Output | SHA-256 |
| --- | --- | --- |
| G | `../pr.mjs` | `353e5ba96d4a80a9f19a2ccad9074eee6de6df3077c7ea349914a0251b7c12fe` |
| G | `.slc-verify/controller-contract-value.d.ts` | `fde12064556496889a540f469d724519eb4249f80b86ea5eb7602685a00f1175` |
| G | `.slc-verify/controller-contract-value.js` | `dbb6f2dc042fbf76901d4fd3d0705b7deb8a50ac6418e95a87d9263bfbfcbd0d` |
| G | `.slc-verify/hash.d.ts` | `bc0a8ba0f9f256c2e19b84a6814e68a7322691d0b9acc001259d021be654de0f` |
| G | `.slc-verify/hash.js` | `9546165b310e9863bd029747ba99dbd94006f8cd8c97e9d40e50531ca05273d3` |
| G | `.slc-verify/verify-coverage.d.ts` | `8fee51274776a72319ca7bed81cfa4b0c0a47160fa1c8c12169a345f875a7302` |
| G | `.slc-verify/verify-coverage.js` | `8c32cfc97bc93ac43e2fff56ebfeb69cb9846ea84acee5926caf9d5729f33285` |
| G | `.slc-verify/verify-literal-child.d.ts` | `3a8d43a9d0270f78fbb168b3e77cf80072f7e8aa1ed766060bf8e19c844ccd75` |
| G | `.slc-verify/verify-literal-child.js` | `bc7c977b61e2f3049711e96dc968029786196f55402aca39b4af9d03c8193388` |
| G | `.slc-verify/verify.d.ts` | `0efd526bfcd25965cf5ef668bead7e907d08470024e4ab0c9c84790a21860e7e` |
| G | `.slc-verify/verify.js` | `e07a4e05ca15fdef677ae8e957990fb51b492cdbd116a676b7a3f02baefded1b` |
| G | `build-manifest.json` | `a65d201c5ab754f26be0874bc387b94659bfa0e74313b090647ac6346df16db3` |
| G | `pr.fsm.coverage.test.ts` | `8035f8cc8e3029bde1d82a1264eeade010ed9f1ae4816d5cb70fabb9ebe89e86` |
| build | `pr.fsm.d.ts` | `7baee031dcd74edd8a4ed7c6b31f8bc464b12b615f55d80e48fded84a56b83a3` |
| G | `pr.fsm.introspect.test.ts` | `0b5e769515462251ea6b519170c28a17a3ed407c2aa0afa28607677023658f7e` |
| C | `pr.fsm.js` | `f1c10352e064bdcac7974fad7d32096230aca6b9445c6c0fd76a12a51397f11f` |
| build | `pr.fsm.js` | `8127afc0dd091f1e90a018bd196920ba185fb8efb31c87d7a1fd7599c0ace163` |
| B | `pr.fsm.ts` | `7283f29e9c5e649ca8ee7b08b83f272aba06422143efb3ac78d4e9b5a1f221a3` |
| C | `pr.fsm.ts` | `a214d4bb7d3e436b33845f96ea2e1ea61ba9674db5966ae9a99818afc979bf0c` |
| F | `pr.fsm.ts` | `a2f8afd1045ceab1623dbf5a51675f592e0f78bb0db6d88552059aa7660ca2ad` |
| G | `pr.fsm.ts` | `e3cad5833d4c93d40983d61a458cb1a35a0a6ec45e6082b6c0358800f3f13f9c` |
| G | `pr.gears-fsm.test.ts` | `e65101808f2c936fb2870f15153a765be754fc21175c28787a5efb0b00f9cd4a` |
| A | `pr.gears.md` | `49cb62f641a58262d12e68e518bcab00439b96fb71162e00fd2571fd3c74bc84` |
| B | `pr.gears.md` | `b338ed7042312e0a2be0f1816d87873842d9ce2699a99bc4fa5425402753d30f` |
| C | `pr.gears.md` | `e7efb1e96484f55236c4481ad59456ecee623fbb400c5795346baa795859f839` |
| F | `pr.gears.md` | `da8890b707a6672e3e0a47c4a70c560eed7fda6582f36824f4773d317dec89ae` |
| G | `pr.gears.md` | `847d5d15a803e8abba0d571b69aede039a5dd8e7f14cf20fca4e903910620aaf` |
| A | `pr.gears.opt1.md` | `3c7dbec45304e75d68ef180fd9158b6767e92c4a11d421508c241b0b34bde355` |
| B | `pr.gears.opt1.md` | `7dd5b9a6e66ab13e1abe0891b18e656f2d429f3628b4e9078b12a98b7a3c79a3` |
| C | `pr.gears.opt1.md` | `e6a87d32cffd6ca83a7dfa988a1536b3f550803d64e168b2e41d540968159787` |
| F | `pr.gears.opt1.md` | `ae9a51fc7a9a5f2758323c7d86840743d8f461f09becf7f27ac825a629f59f19` |
| G | `pr.gears.opt1.md` | `c5d9f8bd6898a43e87c30bc3143aeb2ca8a354cf63393b86c3fc7069013182bd` |
| A | `pr.gears.raw.md` | `9dbcee7feee7ca6fb54c166bd73e815810d19dca276c923f6dd00c67e520a6e8` |
| B | `pr.gears.raw.md` | `725e5ddf8a002b3fb17b00fba475d8914e79aae41912f5121bb7e352377dba86` |
| C | `pr.gears.raw.md` | `d9659c8cf1798b907da5be3a013d70278dbbb5c4eb4253fd0644855a65450f67` |
| D | `pr.gears.raw.md` | `1978423fa9777977a41a4dbd9dd0843178c254e574e7bae8f3e91221a3f19030` |
| F | `pr.gears.raw.md` | `096dd389b4c76754852489556f7f93e0729248de2f738443b48dc17538fe8f6e` |
| G | `pr.gears.raw.md` | `72db9645101fbe15ed707c0b9415ac5628838518bfa6d4ebb88029d0a25a059f` |
| build | `pr.playbook.d.ts` | `893b5fb92849b1eb2f7f14130614e34e77b748979907be9b8ecd87fe9a07ce18` |
| build | `pr.playbook.js` | `aa5229188fd59ce11eb54839558ad3223470f953c0ed3572008e2e865d01e4cb` |
| C | `pr.playbook.ts` | `4ce1ef0317ad9a3a604e73b0a6a3ff3251decfb8b1de762554b4825db19116a7` |
| G | `pr.playbook.ts` | `246993559efb80e83651c96c14f35b9856172483cccffb600c98afcdc754525b` |
| G | `pr.prompt-contract.test.ts` | `f31e194901d7a93c2013f1bb00da97e70ba1044777bb4529ae197aeef2bdc3e6` |

## Review rebuild

Review covered the nine IR-138 commits from `2271d176` through `e4f7ef79`.
Runs H–K used the task 6 compiler, runtime roots, model settings and full rebuild command under Tasks.
For I–K the scratch target directory started with run G's raw, optimized and prefixed GEARS, FSM and link, with the hashes recorded above.
Each invocation used `--rebuild` without cached phase history.

- **H** reached the FSM gate. The preview changed saved identifiers and optional context fields. I stopped it before accepting the link.
- **I** stopped during the first phase to cover the same stale failure when diagnosis reports a merge. Neither I nor J replaced a target.
- **J** stopped because the Source required GEARS to specify machine internals. The shared compiler now preserves existing interface conventions generically. PR owns its pin checks, repair eligibility and failure routing.
- **K** regenerated the raw, optimized and prefixed GEARS, the machine and the linked module. The lifecycle check passed. The FSM, link and entry checks returned no findings. The FSM checker reported 61 informational proof gaps. The generated suites and the scripted opening and jump cases passed.

Run K supplied the GEARS, FSM and link at the first review fix. The build rows record their emitted JavaScript and declarations.
The generated test files were checked in scratch. The repository keeps its authored conformance suites.

| Run | Input | SHA-256 |
| --- | --- | --- |
| H | `gears2fsm.md` | `afccb7565f7b1766ccd04691574d0b8bc0fb0253e23d32026c76be2771618b8c` |
| I, J | `gears2fsm.md` | `a9d3ea3dfe28f7deec4ceff419a3bdb793ccba294e823b710beed1d4f58448ab` |
| K | `gears2fsm.md` | `f5de85f9f1ed4f32272a588733e67b23e722c329284e6c5064da20abde30edb8` |
| H, I, J, K | `link.md` | `ca64e02895f298543886f5f0ec868d0955200b15003e789010c69f636548ea94` |
| H, I, J, K | `materialize-link.mjs` | `60d4254c37d64454da9160fbb0d8f63911ca73a78fe927be94ee2073646c12d1` |
| H, I, J, K | `meta.md (Chinese)` | `78e528aee1d8f5b4946c53e119a81c7548df53bd09f8458152c2c2aaa386cd82` |
| H, I, J, K | `meta.md (English)` | `ed90e3e82e18d3893e52d18e80d795406bc9a0b5915416ee73295a4d7c7ff52a` |
| H, I, J, K | `optimize.md` | `0a46445c9518a0899960ae01df67f5ebf730e31330f2b34b1863a69987c800ff` |
| H | `pr.md` | `f7e7f83019c7d3641eaf836dd7337e974f3db9ddb45b2307e0fca8223065cc56` |
| I | `pr.md` | `ce7d04289571c61bbc37ea3a6e825fb509714773cb46e9d8c1490d73b2c878a3` |
| J | `pr.md` | `1d8b8f4c9581e858be4f26da926f678deb4f7368eb58d295d25041db58bcecb2` |
| K | `pr.md` | `b44a1d02638efcbf37773935b614f647bcd8994b2526a683c034474dddb65110` |
| H, I, J, K | `prefix-prompts.mjs` | `a79f8de13ce25185b908fbc0ef5f848db35f100c25086d9033ddcaf9f3f96470` |
| H, I, J, K | `prefix.md` | `e693100fe59af46d63d6a2e1bb3aaa1ff841d2396a9f0cfb384aa4a0e2152abe` |
| H, I, J, K | `slc.pin-inputs.json` | `1c6715399f7951d423aabbd48a9b7f3a97e580c43a866d233892687888fc7ee3` |
| H, I, J, K | `src/runtime.ts` | `52929a9d89d0d20a8617581e55ed4f2e46ef02c361eb011b221bcc5067ea2287` |
| H | `text2gears.md` | `65dea81541551c19ab9512621e7d6e791b048ee4b12327940ef4ab599dc9f305` |
| I, J, K | `text2gears.md` | `9e3f1519fd97a406893b247aba9e912a4cdf40877e1d0075609090e99c80faaf` |
| build | `tsconfig.json` | `cea3e916e0360565351a78c682118c1f89432ac30aad8da1f135e64b191cb514` |
| H, I, J, K | `workflow-contracts.json` | `21ed0590a4e04e0308fdb2fedca73fcd6291386937db824b0ed3531fb46bca05` |

| Run | Output | SHA-256 |
| --- | --- | --- |
| K | `../pr.mjs` | `353e5ba96d4a80a9f19a2ccad9074eee6de6df3077c7ea349914a0251b7c12fe` |
| K | `.slc-verify/controller-contract-value.d.ts` | `fde12064556496889a540f469d724519eb4249f80b86ea5eb7602685a00f1175` |
| K | `.slc-verify/controller-contract-value.js` | `dbb6f2dc042fbf76901d4fd3d0705b7deb8a50ac6418e95a87d9263bfbfcbd0d` |
| K | `.slc-verify/hash.d.ts` | `bc0a8ba0f9f256c2e19b84a6814e68a7322691d0b9acc001259d021be654de0f` |
| K | `.slc-verify/hash.js` | `9546165b310e9863bd029747ba99dbd94006f8cd8c97e9d40e50531ca05273d3` |
| K | `.slc-verify/verify-coverage.d.ts` | `8fee51274776a72319ca7bed81cfa4b0c0a47160fa1c8c12169a345f875a7302` |
| K | `.slc-verify/verify-coverage.js` | `8c32cfc97bc93ac43e2fff56ebfeb69cb9846ea84acee5926caf9d5729f33285` |
| K | `.slc-verify/verify-literal-child.d.ts` | `3a8d43a9d0270f78fbb168b3e77cf80072f7e8aa1ed766060bf8e19c844ccd75` |
| K | `.slc-verify/verify-literal-child.js` | `bc7c977b61e2f3049711e96dc968029786196f55402aca39b4af9d03c8193388` |
| K | `.slc-verify/verify.d.ts` | `0efd526bfcd25965cf5ef668bead7e907d08470024e4ab0c9c84790a21860e7e` |
| K | `.slc-verify/verify.js` | `e07a4e05ca15fdef677ae8e957990fb51b492cdbd116a676b7a3f02baefded1b` |
| K | `build-manifest.json` | `0c690318beadb3fbdd6e8f9b6f8914a6a6b67c54ba0ec0f80e399371d5a4039a` |
| K | `pr.fsm.coverage.test.ts` | `8035f8cc8e3029bde1d82a1264eeade010ed9f1ae4816d5cb70fabb9ebe89e86` |
| build | `pr.fsm.d.ts` | `81eea435d479dda052d495b8e9502d796af22fa1c6d2663e3e212727a3173564` |
| K | `pr.fsm.introspect.test.ts` | `0b5e769515462251ea6b519170c28a17a3ed407c2aa0afa28607677023658f7e` |
| build | `pr.fsm.js` | `796a58c76989abe55dab265371cc408ec050cfd500771919a130d637aa2663a5` |
| H | `pr.fsm.ts` | `26d46e2e19ea2ed6b01b14689839bc6c3b0ff6d755781a1a5e5d796a6f386465` |
| K | `pr.fsm.ts` | `262f5a6d06d43c6abdcadd7ec9fc4a2d164ce6b4a61d026b498ec117bb3634a0` |
| K | `pr.gears-fsm.test.ts` | `e65101808f2c936fb2870f15153a765be754fc21175c28787a5efb0b00f9cd4a` |
| H | `pr.gears.md` | `63e12cc8df6930a018fee9e22a46e59779f90688230ff214771443b53425148c` |
| K | `pr.gears.md` | `b700174a5b32157339a11dc4a79b2ab67bc5c67084cd76216c46651e80e48c50` |
| H | `pr.gears.opt1.md` | `4da4c66f58e32d6ab85bffcf4ffb3df551a6e661d2075679d56221c3fd363837` |
| K | `pr.gears.opt1.md` | `82073359f09ff65464b7db5ac86f1ef974c70c87d53611e3336bf52cf48e1df0` |
| H | `pr.gears.raw.md` | `238e44c259a6c643092a43a4daf5f20214544bf6bcc193033a5d4afabdbbe594` |
| K | `pr.gears.raw.md` | `6bbf40f2884514201c81ffa287648e8f8ccc2756a57eb8134f0ec0ba1bcd38c6` |
| build | `pr.playbook.d.ts` | `f17aac164ab5c479f6edd02807309d22ed74a2e7160662a562c39cd03d88e852` |
| build | `pr.playbook.js` | `aa5229188fd59ce11eb54839558ad3223470f953c0ed3572008e2e865d01e4cb` |
| K | `pr.playbook.ts` | `9e1dd43f1bba96b67ce7beba1c84e8785b78a315af7664ccf2be49fec2d44910` |
| K | `pr.prompt-contract.test.ts` | `f31e194901d7a93c2013f1bb00da97e70ba1044777bb4529ae197aeef2bdc3e6` |

## Second review rebuild

The second review covered the nine commits above and `db23cf59`.
Runs L and M used the task 6 compiler, model settings, runtime roots and full rebuild command, starting with run K's five targets and no phase history.
Run L stopped during text2gears without replacing a target.
A runtime identity mismatch in the adjacent installation stopped a preliminary invocation before compilation.
Run M used the verified compiler build with the checkout's runtime, completed text2gears, optimize, prefix, gears2fsm, link and the lifecycle check, and supplied the second review fix.
The FSM, link and entry checks verified with no findings and 60 informational FSM proof gaps.
All eight generated tests passed in scratch.

The tables list every change from the run K and build hashes above.
The other selected inputs and generated files retain their corresponding hashes from that run.

| Run | Input | SHA-256 |
| --- | --- | --- |
| L, M | `link.md` | `abcfdf40a593eecc054ab8961024bc8d9376d7706ad1b57c74ccafe3e089d25d` |
| L, M | `pr.md` | `2c851ab23dee03fe6f8b1a533e3c548b5569445a7636332263b81d75373eed01` |

| Run | Output | SHA-256 |
| --- | --- | --- |
| M | `build-manifest.json` | `02c01cbdec79d0c74ef5a1955483b97afecc6c749c108fafdc4c7ab06c6d8fc6` |
| build | `pr.fsm.d.ts` | `e2906e5aef7207026e6896586a1f5dee59475f87cc494635077facb1a27f0e87` |
| M | `pr.fsm.introspect.test.ts` | `a49da12b3b89a024ba8cd935490473228ed48fa6b38611dfe31d9c84545eaf78` |
| build | `pr.fsm.js` | `f46ca14834fd135ec14dc13e94b980055631fbd4bf520009fbe8bb41e08bfb75` |
| M | `pr.fsm.ts` | `5f1b360264ca0e87bccb56acf64d0bcdf14c1d1b509d3d6923c150ab3c46bd0b` |
| M | `pr.gears.md` | `66d074a828637da4a3e64432cdf2fa6dd30b639cbe15cecbe5a5ade59ee9abf8` |
| M | `pr.gears.opt1.md` | `e715f168e41b1ca9fdb348be441f320eff6e1965275d84db858a50d71572a101` |
| M | `pr.gears.raw.md` | `a71b94e2613b156723a6abb4c408cafe8d960e6ac2e989bc6134313f8bb00901` |
| M | `pr.playbook.ts` | `b5675eb7c24a1794fa7d08837c6343ab32376e585c2fb5ab75b61deec7f20989` |

## Direct-fix rebuild

Runs N and O follow the second review fix at `04ca4d18`. Both started from run M's five targets without cached phase history and used the task 6 compiler, runtime roots, model settings and full rebuild command.
Both completed text2gears, optimize, prefix, gears2fsm, link and the lifecycle check.
Run N left an extra blank line at the end of the generated GEARS and failed `git diff --check`.
Run O repeated the build with a scratch formatting instruction to end generated targets with one newline and no trailing blank line (`source/AGENTS.md` SHA-256 `59b86acbf5cf33c832b3dddc9075437dd3ef2b3fbb10ed9a7361fcdd58580654`).
Run O supplies the shipping PR artifacts and the build rows below.
The FSM, link and entry checks verified with no findings and 60 informational FSM proof gaps.
All eight generated tests passed in scratch.

The tables list the changes from run M and its build. All other inputs and outputs retain the hashes recorded for that run.

| Run | Input | SHA-256 |
| --- | --- | --- |
| N, O | `pr.md` | `237c8fc847ad1e274d0e60b13942109bd4188330fdfe728c49005ec09952f3ed` |

| Run | Output | SHA-256 |
| --- | --- | --- |
| N | `build-manifest.json` | `4f5996144bd65df1918882e3e440a568ed348307d90836d777ac5240cfa9e8f6` |
| O | `build-manifest.json` | `36cd2d71cc98c0de55c6d4f149fae766ebecc299eb23c6080375aaae35772e80` |
| build | `pr.fsm.js` | `aa0203999a49d8a010cbaec14b7b00e96e2d722203fa15abb9faf7e60c204f5a` |
| N, O | `pr.fsm.ts` | `a5a9e78c834a3bf1b3fbd0d6658e9197f30b960ef340e8ef130efdb97803c4e5` |
| N | `pr.gears.md` | `006648e657b26f629eac19e5bac612b74ecb04141b9590063f77d3f2ce36ac22` |
| O | `pr.gears.md` | `ef14de692aebb37c514190662f308296f970c330059bec4d37f8c471adfd1b29` |
| N | `pr.gears.opt1.md` | `d0f2ddc5b5458ae8e3e3a82b251d263090863b6d4c76c85620bd277d9adc1058` |
| O | `pr.gears.opt1.md` | `6938cbd5d0183ad66a951d8cbcd98c6c7e49016a500e6c6b9a0ef0f11e8354ef` |
| N | `pr.gears.raw.md` | `61e2a56004caedff4b756e35e06ae958165bfd53308ae848ffb42a65f7732fd0` |
| O | `pr.gears.raw.md` | `9cb45461434521c67f32115d1fa92e130064d4f679219308a8a205422ee22bdd` |
