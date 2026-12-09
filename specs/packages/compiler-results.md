<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler-results: GEARS Result Preservation

## Intent

This package specifies the text-to-GEARS producer's acting-result boundary, preservation of source-authored terminal returns, authored Boss-question field declarations, and the separation of separately stated behaviors into their own action items, without changing prompts or outcomes.
The package also reserves output-clause backticks for unambiguous field declarations.
It covers how gears2fsm and link preserve a result field’s declared source for the producing boundary’s UUID.
The Results-boundary guidance is retained after a matched phase comparison; it does not guarantee a compilation-time reduction.

## External Behavior

### compiler-results-1

When emitting an action item's `Results:` contract, text2gears shall place the label immediately after the complete acting blockquote and emit only result bullets and blank lines until the next item or section heading.
An action item shall carry nothing but its statement, its prompt blockquote, and its `Results:` block, and its `Parallel group:` label where it has one: text2gears shall state the item's other conditions and invariants as requirement items, never as prose before the blockquote, between the blockquote and label, or after its result bullets [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md).
Nested-playbook items shall remain without `Results:`, and what follows the child's return shall be stated by requirement items that cite the call item.

### compiler-results-3

When Source requires a terminal return to its caller, text2gears shall preserve every returned value or fact and its return condition as an explicit workflow output obligation in GEARS; merely naming a value in a completion predicate or acting result shall not substitute for that obligation.
The terminal-return requirement shall be one requirement item under `## External Behavior`, outside prompt blockquotes and result descriptions [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md), without a new Captain action solely to restate it.
Where that return consumes an acting result value, text2gears shall also declare its producing result field, using the verbatim-final-text ownership rule [[compiler-results-9](#compiler-results-9)], and submit this mapping to the invoking compiler's Source-aware producer gate before GEARS acceptance, returning its concrete omission findings to the producer rather than leaving their first discovery to linking.

### compiler-results-5

When Source gives a direct-Captain or delegated-player behavior a Boss question that waits for the answer before the same behavior resumes, text2gears shall preserve the authored prompt and the wait on the originating action item and state the answer-dependent continuation as one requirement item citing that action [[playbook-runtime-11](playbook-runtime.md#playbook-runtime-11)] [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md), and shall declare no result for that question outside the decide-call-observe routing contract: the question is the framework-owned `needsBossReply` outcome that [gears2fsm's Boss-reply suspension](../../slc/gears2fsm.md#boss-reply-suspension) adds to every such state with its standard description [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)], interpreted under the runtime's current-call adjudication rule [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)], and a second guard for the same wait would give the adjudicator two equivalent outcomes.
Where the behavior is Captain's routing decision under that contract, whose `question` and `followUpQuestion` results are fixed compiler vocabulary, text2gears shall declare the routing question's `question` output property in the annotated `question: <verbatim final text>` form [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)], and the result name or prose alone shall not satisfy that declaration.

### compiler-results-9

When declaring a result's output properties, text2gears shall declare a property only where a consumer requires its value — a later item's placeholder, the workflow's terminal return [[compiler-results-3](#compiler-results-3)], or the workflow's declared public interface [[compiler-workflow-contracts-6](compiler-workflow-contracts.md#compiler-workflow-contracts-6)] — and shall carry a detail the acting agent reports only within its final text, such as a reason, a summary, or a list, in that result's verbatim final-text property rather than as a separate judge-authored property ([DR-066](../decisions/066-compiled-builtins-keep-their-public-interface.md)).

### compiler-results-11

Where a later prompt reads the commit an earlier call itself created through a Source-named placeholder, text2gears shall declare that producer's property as `latestCommit`, the effect-owned name every linked runtime fills from the repository receipt [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)], and gears2fsm shall bind the placeholder to a typed context field assigned from that accepted `latestCommit`, so the Source keeps its own placeholder while one effect-owned name serves every workflow ([DR-066](../decisions/066-compiled-builtins-keep-their-public-interface.md)).

### compiler-results-13

When Source qualifies an authored domain outcome's evidence — what affirmatively supports it, or what supports no outcome — text2gears shall carry that qualification in the outcome's result description, which the hidden adjudicator reads when it selects the guard [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)], rather than only in a requirement item, which reaches no judge, and shall also state it once as a requirement item citing the actions it governs [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md); a behavior with one qualified outcome therefore carries exactly one `Results:` bullet naming it, with an output property only where a consumer requires one.

### compiler-results-15

When gears2fsm compiles an accepted `onDone` arm of an artifact-schema-3 governed delegated-player state, it shall place first among the arm's actions the root-machine `playbook.acceptedOutcome` action with exact plain params `{ source, target, acceptedOutcome }` naming that state, the state the next public snapshot shows for the arm — the arm's own target, or the parallel parent's `onDone` target where the arm's target is a region's final leaf that completes that parent, an arm that completes the join only when every sibling region is already final being split into two arms guarded on that condition — and the accepted guard, and shall declare the action in the machine setup as a no-op typing those params, so the linked runtime confirms and publishes the accepted outcome [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)]; the malformed-output fallback carries none.

### compiler-results-7

When emitting a result description with an `Output shall include` clause, text2gears shall reserve complete backticked spans after that marker for output-field declarations [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)] outside plain-text parentheses, placing explanatory symbols in plain guidance text or inside the declaration's complete annotation rather than in separate backticks within parenthetical guidance, while retaining bare declarations with plain parenthetical guidance and parentheses inside a complete backticked annotation.

### compiler-results-20

Where Source states two acting behaviors separately, each with its own trigger and its own authored prompt fragment, when text2gears emits GEARS, it shall emit one action item for each, carrying every authored fragment at least as many times as Source authors it and each behavior's own outcomes even where the fragments are the same text, and shall share one action item among several paths [[compiler-nested-calls-4](compiler-nested-calls.md#compiler-nested-calls-4)] only where Source authors the prompt once ([DR-108](../decisions/108-compiled-gears-is-a-spec-package.md)).

### compiler-results-17

Where Source requires the complete received Boss input or reply retained for a later call, when text2gears emits GEARS, it shall state that input-owned retention and its Source-authored acceptance condition in a requirement item, without declaring a Judge-extracted echo property; the acting result contract retains the semantic approval or refusal ([DR-082](../decisions/082-retain-input-owned-boss-replies.md), [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md)).

### compiler-results-22

Where Source requires a delegated-player result field to carry the UUID of its accepted producing physical boundary, the compiler phases shall preserve the binding through to the linked artifact as follows:

| Phase | Required behavior |
| --- | --- |
| text2gears | Use the authored field name in the form `fieldName: <accepted physical boundary ID>` within a complete backticked field declaration [[compiler-results-7](#compiler-results-7)]. |
| gears2fsm | Preserve the annotation in the corresponding result description and declare the field as a string in that arm's actor output type. For an annotated player whose invocation computes its input, use the same constant result map for the input and the state's `meta.playbook.result` so the factory can check the declaration before execution. |
| [link](../../slc/link.md) | Direct the linker to emit `fields[fieldName] = 'runtime'` and `runtimeFieldSources[fieldName] = 'acceptedPhysicalBoundaryId'` on exactly the annotated state and outcome, independently of the field name [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)]. Require link conformance to compare the field authorities and source maps to the exact compiled result annotations, rejecting missing or additional mappings, unknown sources, and maps on fields of another authority before artifact acceptance. Omit the map for unannotated outcomes and keep their existing runtime field sources [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]. |

## Verification

### compiler-results-8

When the integration suite gives annotated and bare output declarations with plain parenthetical guidance to the supplied SLC parser and the real runtime field extractor, it shall verify identical intended field sets and unchanged result descriptions while rejecting separate backticked explanatory symbols nested in output-clause parentheses without changing field extraction [[compiler-results-7](#compiler-results-7)].

### compiler-results-2

When the integration suite checks candidate GEARS through the supplied SLC installation's actual result-contract parser, it shall verify these cases while preserving the same acting prompt and declared outcomes [[compiler-results-1](#compiler-results-1)]:

| Prose placement | Expected result |
| --- | --- |
| Item invariant as a requirement item after the action item's result bullets | Accepted. |
| Item invariant between the acting blockquote and `Results:` | Rejected as misplaced results. |
| Item invariant after the result bullets, before the next heading | Rejected as a malformed result entry. |
| Child continuation as a requirement item after a nested-call item without `Results:` | Accepted. |

### compiler-results-4

When the integration suite parses terminal-return fixtures through the supplied SLC installation, it shall verify that a terminal-return requirement item beside a delegated action item or a nested-call item leaves the authored prompt, action-item count, and acting result contract unchanged [[compiler-results-3](#compiler-results-3)].
The suite shall additionally drive the supplied compiler's actual producer boundary with complete and deliberately omitted success-message/failure-reason obligations, producer fields and return conditions, verifying producer correction or failure before downstream phases, rather than treating parser representation or prompt inspection alone as evidence that the omission is caught [[compiler-results-3](#compiler-results-3)].
The suite shall claim this explicit regression coverage, not complete semantic detection of arbitrary natural-language omissions.

### compiler-results-6

When the integration suite parses an authored routing-question result through the supplied SLC installation, it shall verify that the annotated `question: <verbatim final text>` field is represented as runtime-supplied whole-final-text metadata when the runtime contract is given an explicit `question` presentation-owned outcome-authority mapping, while the prompt, guard name, and wait semantics remain unchanged, and when it reads the shipped text2gears definition, it shall verify that a delegated player's authored Boss question declares no result beside the framework-owned `needsBossReply` [[compiler-results-5](#compiler-results-5)].
It shall also verify that a separate unannotated typed extracted field remains judge-owned through the explicit semantic outcome-authority mapping, and shall not claim that representation proves automatic inference from annotation, detection of semantic omissions, or model success [[compiler-results-5](#compiler-results-5)].

### compiler-results-10

When the integration suite reads the shipped text2gears definition, it shall verify that its result-contract rules confine output properties to consumed values — a later placeholder, the terminal return, or the declared public interface — and name the verbatim final-text property as the carrier of detail the acting agent reports only in its final text [[compiler-results-9](#compiler-results-9)].

### compiler-results-12

When the integration suite reads the shipped definitions and the maintained CODE and DECIDE GEARS, it shall verify that text2gears states the `latestCommit` exception with gears2fsm's binding, that gears2fsm states the binding, and that each committing result of CODE and DECIDE declares `latestCommit` while the review call relays `<code-commit>` or `<decide-commit>` [[compiler-results-11](#compiler-results-11)].

### compiler-results-14

When the integration suite reads the shipped text2gears definition, it shall verify that it directs an authored domain outcome's evidence qualification into the result description, keeps the framework-owned Boss question under the compiler and runtime's shared rule [[compiler-results-5](#compiler-results-5)], and names a requirement item as text the adjudicator never reads while stating the qualification once as one [[compiler-results-13](#compiler-results-13)].

### compiler-results-16

When the integration suite reads the shipped gears2fsm definition and each maintained workflow FSM, it shall verify that the definition requires the accepted-outcome marker on every accepted governed arm and that each maintained FSM with a governed delegated-player state declares the `playbook.acceptedOutcome` action and carries it on its accepted arms, an arm that completes a parallel parent naming the join's target [[compiler-results-15](#compiler-results-15)].

### compiler-results-18

When the integration suite drives a question/reply workflow through the shared factory's closed acting-result contract, it shall verify that the semantic approval remains a guard-only result, a refusal remains distinct, and an added echo field is rejected rather than substituted for the canonical input [[compiler-results-17](#compiler-results-17)].
The suite shall also verify that the shipped text2gears guidance preserves input-owned retention without an echo declaration [[compiler-results-17](#compiler-results-17)]; scripted judgments shall not claim model approval accuracy.

### compiler-results-21

When the integration suite reads the shipped text2gears definition and compares the maintained PR Source with its GEARS, it shall verify that the definition permits a shared action item only for a prompt authored once and that the two separately authored check waits remain separate action items, each with its own trigger, complete command and authored outcomes, even when both failures lead to diagnosis [[compiler-results-20](#compiler-results-20)].

### compiler-results-19

When the conformance suite parses every published reference GEARS artifact, compares CODE's real FSM result maps with its GEARS, and evaluates every maintained non-controller workflow's acting-state inputs, it shall verify that no GEARS result declares the framework-owned `needsBossReply`, that CODE's domain result maps equal its authored GEARS results, and that every acting state retains the compiler's exact standard Boss-question description [[compiler-results-5](#compiler-results-5)].

### compiler-results-23

When the integration suite drives the published SLC phases over a delegated outcome needing the producing boundary's UUID, it shall verify the linked binding in each case [[compiler-results-22](#compiler-results-22)]:

| Case | Required result |
| --- | --- |
| An arbitrary authored field name | The annotation survives from Source through GEARS and typed FSM output, the shipped link definition requires and checks the exact authority and source map, and the linked result supplies the physical boundary's UUID through the shared engine. |
| An old artifact with `sourceReviewId` declared as runtime-owned without the annotation | The linked field keeps its previous evidence contract and has no implicit source mapping. |
| Missing, extra, unknown, or wrongly owned source binding | Link conformance rejects the artifact. |
