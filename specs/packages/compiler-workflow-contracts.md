<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler-workflow-contracts: Public Workflow Interfaces

## Intent

This package supplies builtin workflow output interfaces as independently consumable compiler data, per [DR-055](../decisions/055-public-workflow-contracts.md).
It changes neither the shared nested-call protocol nor the maintained workflow implementations.

## External Behavior

### compiler-workflow-contracts-1

When publishing the compiler definitions, Playbook shall include an independently readable `slc/workflow-contracts.json` catalog with schema `sublang.playbook.workflow-contracts.v1`, package identity `@sublang/playbook`, artifact schema `3`, runtime ABI `1` [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)], `literalTargetBindings` mapping `review`, `decide`, `code`, `branch`, `pr`, and `inspect` to their same-named packaged workflows, and their exact public success/failure output shapes, including field meanings and optionality, while excluding prompts, acting results, state identities, transition logic, and implementation imports.
Its JSON-schema vocabulary shall be limited to object properties and required keys, false or schema-valued `additionalProperties`, string/boolean/null/number/array types and array `items`, string or boolean constants, string enums, `anyOf` unions, local `$defs`/`$ref`, and descriptions; its recursive JSON value describes opaque child output rather than a callee implementation.
The output shapes shall preserve the maintained public return contracts for REVIEW's completed assessments [[playbook-26](playbook.md#playbook-26)], DECIDE's returns after design review [[playbook-25](playbook.md#playbook-25)], CODE's returns after implementation review [[playbook-24](playbook.md#playbook-24)], and the remaining workflows [[playbook-44](playbook.md#playbook-44)] [[playbook-48](playbook.md#playbook-48)] [[playbook-49](playbook.md#playbook-49)] [[playbook-58](playbook.md#playbook-58)].

### compiler-workflow-contracts-2

When the selected pipeline supplies the catalog [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)], gears2fsm shall adopt its explicit `literalTargetBindings` as the default nested-target namespace, with an explicit Source or supplied compiler-dependency binding overriding a default and requiring its own public interface; runtime hosts shall honor the compiled dependency bindings as external ABIs.
Where compilation binds a nested target to a cataloged builtin dependency, when deriving an output predicate, gears2fsm shall read that declared interface [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)] and enforce only the caller's source-owned acceptance or relay conditions on its actual fields; the shared bridge's invocation correlation [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)] supplies call identity, and source predicates remain distinct from successful bridge delivery [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].
For a catalog-bound REVIEW completion, the compiler shall preserve the caller's authored acceptance and relay predicates over the single assessment record with `verdict`, `evaluatedRevision`, and `reviewerOutput` [[playbook-26](playbook.md#playbook-26)].
The compiler shall use the exact `evaluatedRevision` supplied with that assessment, which may include REVIEW-owned fixes, without inventing a `reviewedCommit` field or requiring the evaluated revision to equal an earlier caller-owned commit.
A local basename or a custom target reusing a builtin's id shall establish no nested-call binding for a caller; the compiled workflow's own interface under that id is governed by [[compiler-workflow-contracts-6](#compiler-workflow-contracts-6)].

### compiler-workflow-contracts-3

Where a source-owned child-output predicate requires an external interface, when that interface is unavailable or inconsistent with its declared dependency, the compilation definition shall report the missing or incompatible compiler input without inventing output fields or asking the author to repair sufficient domain behavior; a missing, contradictory, or materially ambiguous authored behavior remains a source clarification concern.

### compiler-workflow-contracts-6

Where the selected pipeline supplies the catalog [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)] and the compiled Source's basename is one of its `literalTargetBindings`, when text2gears and gears2fsm compile that Source, they shall hold the workflow to that builtin's declared output interface ([DR-066](../decisions/066-compiled-builtins-keep-their-public-interface.md)).
Text2gears shall read the catalog as a semantic input and use its name for each result property the interface returns, including semantic, presentation and effect-owned values such as a review's evaluated revision.
Text2gears shall keep the canonical `latestCommit` for the commit a call itself creates so the FSM can project it.
Gears2fsm shall derive terminal output from typed context, matching the interface's variants, discriminator values, property names and requiredness exactly.
Where a Source placeholder names a returned value differently or an authored outcome cannot be expressed by the interface, the definition shall report incompatible compiler input [[compiler-workflow-contracts-3](#compiler-workflow-contracts-3)].
Where a Source's basename is outside the catalog's bindings, the compiler shall name outputs from that Source.

## Verification

### compiler-workflow-contracts-4

When the integration suite checks the published catalog, it shall verify its declared schema and public-interface-only scope, bidirectional structural agreement with the six exported output types, and acceptance of actual maintained runtime terminal outputs [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)].
When integration drives the maintained REVIEW, CODE and DECIDE runtimes through correlated calls, the suite shall verify that the catalog accepts REVIEW's exact record for each of the three verdicts and accepts the callers' actual terminal outputs in this matrix [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)]:

| Correlated REVIEW result | Expected CODE and DECIDE outputs |
| --- | --- |
| `clean` | `status: 'complete'` with the exact evaluated revision. |
| `ready-with-findings` | `status: 'ready-with-findings'` with the exact evaluated revision and complete Reviewer report. |
| `blocked` | `status: 'review-blocked'` with an `assessment` equal to the exact REVIEW record, narrowed to `verdict: 'blocked'`. |
| Authored abort with or without an error, or execution error | `status: 'review-failed'`. CODE carries a compact `error`. DECIDE copies the child's status, `aborted` or `error`, into `reviewStatus` and includes the compact `error` only when supplied. |

The suite shall verify that the catalog rejects extra fields, missing required fields, assessments and errors exchanged between blocked and failed variants, and wrong discriminators, including an unknown REVIEW verdict and a nonblocked verdict in a blocked variant's assessment [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)].

### compiler-workflow-contracts-5

When compiler-input integration checks the package and definition closure, it shall verify independent catalog inclusion, reference discovery and changed catalog identity in the declared semantic inputs [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)], explicit source-owned predicate and invocation-correlation guidance [[compiler-workflow-contracts-2](#compiler-workflow-contracts-2)], and separate missing-interface versus missing-behavior guidance [[compiler-workflow-contracts-3](#compiler-workflow-contracts-3)].
When integration drives catalog-bound callers with explicit verdict predicates, one accepting only `clean` and one also accepting `ready-with-findings`, the suite shall verify that `ready-with-findings` continues only the second caller and that `blocked` reaches both callers' output guards through successful delivery and starts neither continuation [[compiler-workflow-contracts-2](#compiler-workflow-contracts-2)].

### compiler-workflow-contracts-7

When the integration suite reads the shipped definitions and sidecar, it shall verify that text2gears cites the catalog and states the interface-name rule for a cataloged basename with its created-commit exception and inconsistency report, that gears2fsm states the terminal-output conformance and its inconsistency report, that the declared semantic-input closure of text2gears names the catalog, and that each maintained GEARS names the semantic and presentation values its interface returns by the catalog's property names [[compiler-workflow-contracts-6](#compiler-workflow-contracts-6)].
