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
The output shapes shall preserve the maintained public return contracts [[playbook-22](playbook.md#playbook-22)], [[playbook-20](playbook.md#playbook-20)], [[playbook-24](playbook.md#playbook-24)], [[playbook-25](playbook.md#playbook-25)], [[playbook-26](playbook.md#playbook-26)], [[playbook-62](playbook.md#playbook-62)], [[playbook-67](playbook.md#playbook-67)], [[playbook-44](playbook.md#playbook-44)], [[playbook-48](playbook.md#playbook-48)], [[playbook-49](playbook.md#playbook-49)], [[playbook-58](playbook.md#playbook-58)].

### compiler-workflow-contracts-2

When the selected pipeline supplies the catalog [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)], gears2fsm shall adopt its explicit `literalTargetBindings` as the default nested-target namespace, with an explicit Source or supplied compiler-dependency binding overriding a default and requiring its own public interface; runtime hosts shall honor the compiled dependency bindings as external ABIs.
Where compilation binds a nested target to a cataloged builtin dependency, when deriving an output predicate, gears2fsm shall read that declared interface [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)] and enforce only the caller's source-owned acceptance or relay conditions on its actual fields; the shared bridge's invocation correlation [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)] supplies call identity, and source predicates remain distinct from successful bridge delivery [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].
The compiler shall distinguish clean approval with `noUnsettledFindings: true` from `status: 'ready-with-findings'` with the required findings report [[playbook-26](playbook.md#playbook-26)].
Both attest to the supplied scope at the exact `evaluatedRevision`, which may include REVIEW-owned fixes.
A caller shall use that revision directly, without inventing a `reviewedCommit` field or requiring equality with its own earlier commit.
A caller requiring clean approval shall accept only the clean variant.
A caller that handed a design report to CODE or to CODE's independent REVIEW shall require the matching `verifiedDesign` witness on either success [[playbook-67](playbook.md#playbook-67)].
A local basename or a custom target reusing a builtin's id shall establish no nested-call binding for a caller; the compiled workflow's own interface under that id is governed by [[compiler-workflow-contracts-6](#compiler-workflow-contracts-6)].

### compiler-workflow-contracts-3

Where a source-owned child-output predicate requires an external interface, when that interface is unavailable or inconsistent with its declared dependency, the compilation definition shall report the missing or incompatible compiler input without inventing output fields or asking the author to repair sufficient domain behavior; a missing, contradictory, or materially ambiguous authored behavior remains a source clarification concern.

### compiler-workflow-contracts-6

Where the selected pipeline supplies the catalog [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)] and the compiled Source's basename is one of its `literalTargetBindings`, when text2gears and gears2fsm compile that Source, they shall hold the workflow to that builtin's declared output interface, because callers compiled against the catalog address it by that id: text2gears shall read the catalog as a semantic input and name each result property whose value the interface returns — semantic, presentation, or effect-owned, such as the evaluated revision a clean review round observes — by the interface's property name, leaving only the commit a call itself creates its canonical `latestCommit` for the FSM to project; gears2fsm shall declare the terminal output as exactly the interface's variants, `status` constants, property names, and requiredness, derived from typed context; and where a Source placeholder names such a value otherwise or an authored outcome cannot be expressed by the interface, the definition shall report the inconsistency as an incompatible compiler input [[compiler-workflow-contracts-3](#compiler-workflow-contracts-3)] rather than rename or invent, while a Source outside those ids is named from its own words ([DR-066](../decisions/066-compiled-builtins-keep-their-public-interface.md)).

## Verification

### compiler-workflow-contracts-4

When the integration suite checks the published catalog, it shall verify its declared schema and public-interface-only scope, bidirectional structural agreement with the six exported output types, and acceptance of actual maintained runtime terminal outputs with rejection of altered or missing required fields [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)].

### compiler-workflow-contracts-5

When compiler-input integration checks the package and definition closure, it shall verify independent catalog inclusion, reference discovery and changed catalog identity in the declared semantic inputs [[compiler-workflow-contracts-1](#compiler-workflow-contracts-1)], explicit source-owned predicate and invocation-correlation guidance [[compiler-workflow-contracts-2](#compiler-workflow-contracts-2)], and separate missing-interface versus missing-behavior guidance [[compiler-workflow-contracts-3](#compiler-workflow-contracts-3)].
When a caller compiled to require clean approval receives a canonical success with findings, the integration suite shall verify that the child completes successfully but the caller rejects that result and starts no later step [[compiler-workflow-contracts-2](#compiler-workflow-contracts-2)].
With a relayed design report, both success variants shall pass the compiled caller's check with the matching witness and fail it if the witness is absent or identifies a different report or first implementation commit [[compiler-workflow-contracts-2](#compiler-workflow-contracts-2)].

### compiler-workflow-contracts-7

When the integration suite reads the shipped definitions and sidecar, it shall verify that text2gears cites the catalog and states the interface-name rule for a cataloged basename with its created-commit exception and inconsistency report, that gears2fsm states the terminal-output conformance and its inconsistency report, that the declared semantic-input closure of text2gears names the catalog, and that each maintained GEARS names the semantic and presentation values its interface returns by the catalog's property names [[compiler-workflow-contracts-6](#compiler-workflow-contracts-6)].
