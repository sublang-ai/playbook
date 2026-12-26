<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-058: Optional Deterministic Link Materialization

## Status

Accepted (2026-09-12); revised (2026-12-25).
Amended by [DR-067](067-parallel-proposals-through-the-shared-factory.md).

## Context

The shared factory already owns interpretation under [DR-019](019-shared-linked-runtime-factory.md), but the linking agent still generates repetitive types, option validation, and factory wiring.
The measured minimal baseline spent 158 seconds in linking.
Two shorter link definitions, one with its normative text moved to a companion and one reduced to a recipe for this tool, were each compared with the whole definition and showed no gain, so the definition stays whole.
Some required metadata disappears under TypeScript erasure or belongs to authored policy, so runtime inspection cannot replace semantic linking.
The tool was accepted for the measured flat single-player/script workflow with standalone quoted relays and then for one labelled CODE comparison; isolated linking gains outside those observations remain unproven.

## Decision

An optional Playbook-owned tool materializes the existing thin module from the loaded FSM and a strict declarative descriptor.
Its initial domain is flat ordinary player/script workflows using shared default strategies and primitive options.
An explicit `flat-quoted-relays` profile extends that domain only with deterministic string substitution for standalone `> <token>` lines, keeping shared continuation behavior and the same descriptor keys.
An explicit `flat-labelled-relays` profile extends that domain only for flat player/script/nested-call machines with literal string relays, exact optional-line declarations, and source-declared local-role identity tokens; its descriptor additionally names the exact exported player-input type, the shared factory still owns the nested bridge, and the tool never derives child semantics or changes the FSM.
Under [DR-067](067-parallel-proposals-through-the-shared-factory.md), every profile also accepts root `type: 'parallel'` states in the compiled shape, so a DECIDE link is the same deterministic step as every other maintained link: the tool derives role states from each player-invoking state, region working leaves included, by stable state id, and declares nothing new, since the factory derives the regions and the group from the machine and the FSM's own `concurrentRoleSets` stay its only declaration of concurrent roles; the factory preflight alone validates that shape, and other compound states remain unsupported.
The linker selects a materializer profile only when the source needs that exact supported convention; identity-specific composition outside the labelled profile, structured renderers, and other custom strategies still require ordinary linking.
The agent remains responsible for exact erased and authored metadata and every requirement of the complete link definition.
Unsupported workflows retain ordinary normative linking; invalid descriptors and preflight failures produce diagnostics without replacing the target.
The tool uses the artifact's installed engine, emits no dependency on itself, and belongs to the definition's machine-readable semantic-input closure.
The retained optional mechanism changes no interpreter, engine compatibility declaration, public workflow adoption, or release.

## Consequences

Deterministic output can remove repetitive generation and exact-label mistakes without inventing source semantics.
Factory preflight checks structure but does not prove erased field declarations or prompt fidelity; existing conformance remains mandatory.
The matched fixed-FSM comparison establishes the bounded linking improvement below; the separately recorded cold full compilation establishes the overall demo target once.
The default profile remains byte-compatible with v2, but this pair measures only `flat-quoted-relays` and establishes no independent latency result for other workflows or profiles.

An isolated materializer comparison holds compiler behavior, FSM input, full runtime contract and independent correctness fixes constant while removing only optional helper instructions from the control entry.
The comparison may retain identical unused helper and companion files in the control's conservative semantic-input closure, provided the control definition neither cites nor instructs use of that tool.
Both entries place the existing construction-boundary guidance in their common introduction: the shared factory checks linked metadata and construction shape [[playbook-runtime-50](../packages/playbook-runtime.md#playbook-runtime-50)], while the Captain host validates the registry manifest before runtime construction [[playbook-captain-5](../packages/playbook-captain.md#playbook-captain-5)].
This common placement prevents the comparison from conflating mechanical emission with guidance against auditing host-owned validation at the bare factory; it changes no validation responsibility or runtime behavior.

The [recorded comparison](../../scripts/experiments/materializer-v3-pair-evidence.json) used the same valid FSM, compiler and verification-harness member hashes, dependency lock, GPT-6 low settings, disabled reviewer, and native tool policy; the baseline finished 22,171 ms before the helper run started.
Every declared input matched except `link.md`, whose exact difference was the optional helper section:

| Run | Link compilation | Performing calls | Tool calls | Strict types, link contract and real Git runtime |
| --- | ---: | ---: | ---: | --- |
| `oNiH7r`, ordinary linking | 213,000 ms | 2 | 17 | Pass |
| `YQHwJk`, quoted-relay materializer | 78,679 ms | 1 | 9 | Pass |

The observed reduction is 63.1% for this one sequential pair, not a population estimate; model variation and ordering effects remain possible.
Both real runtime checks preserved the original and copied source, delivered the exact quoted Boss task, performed one player call and one commit in the workflow's own repository, and reached terminal success.
The matching provider command invoked the frozen helper with the exact descriptor and exited successfully; replaying that command's descriptor regenerated all 5,886 bytes of the final linked module exactly, with SHA-256 `9e4c3b7bf85f7ce76e33432e703cab582dd55d0c9050c172779419552b354589`.

The [separate cold measurement](../../scripts/experiments/materializer-v3-cold-evidence.json) compiles the unchanged 292-byte minimal source with Opus 5 at low effort, one compilation agent, the reviewed Boss-task producer, and SLC's frozen v8 compiler.
Generation takes 193,607 ms and the original strict TypeScript, entry import, four generated suites, and real-Git runtime acceptance complete within 196,601 ms total.
The runtime delivers the exact literal Boss task to one delegated call, makes one commit in its own repository, and reaches terminal success.
This one accepted observation uses the default helper profile and demonstrates the five-minute demo target; it supplies neither a general latency guarantee nor an isolated full-compilation or default-profile speed ratio.
The quoted-relay pair's 63.1% improvement remains the separately controlled retention evidence.

The [accepted labelled CODE comparison](../../scripts/experiments/c10-v13-code-link-pair-evidence.json) used the same CODE source, accepted GEARS and FSM, immutable C10 engine, emitted public entry, strict typecheck, import check, all four generated suites and the 18-case runtime profile.
The ordinary linked baseline `c10-v13-code-link-baseline` completed in 638,219 ms total, including 636,735 ms link compilation; the `flat-labelled-relays` materializer candidate `c10-v13-code-link-prefer-materializer` completed in 206,865 ms total, including 205,227 ms link compilation.
The observed reduction for this one pair is 67.59% total and 67.77% link compilation, with provider calls moving from 2 to 1.
This is one paired observation for CODE under the labelled profile; it is not a DEV result, population ratio, cold full-compilation claim, or authorization to widen descriptors, drop custom strategies, alter generated assertions, or weaken verification.
