<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler-results: GEARS Result Preservation

## Intent

This package specifies the text-to-GEARS producer's acting-result boundary, preservation of source-authored terminal returns, authored Boss-question field declarations, commands that Source states and the output they keep, delivery milestones that Source declares, the tools a direct-Captain call may use, and the separation of separately stated behaviors into their own action items, without changing prompts or outcomes.
The package also reserves output-clause backticks for unambiguous field declarations and keeps retained result copies derived without adding output fields.

## External Behavior

### compiler-results-1

When emitting an action item's `Results:` contract, text2gears shall place the label immediately after the complete acting blockquote and emit only result bullets and blank lines until the next item or section heading.
An action item shall carry nothing but its statement, its prompt blockquote, and its `Results:` block, and its `Parallel group:` label where it has one: text2gears shall state the item's other conditions and invariants as requirement items, never as prose before the blockquote, between the blockquote and label, or after its result bullets [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md).
Nested-playbook items shall remain without `Results:`, and what follows the child's return shall be stated by requirement items that cite the call item.

### compiler-results-3

When Source requires a terminal return to its caller, text2gears shall preserve every returned value or fact and its return condition as an explicit workflow output obligation in GEARS; merely naming a value in a completion predicate or acting result shall not substitute for that obligation.
The terminal-return requirement shall be one requirement item under `## External Behavior`, outside prompt blockquotes and result descriptions [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md), without a new Captain action solely to restate it.
Where that return consumes an acting result value, text2gears shall also declare its producing result field, using the verbatim-final-text ownership rule [[compiler-results-9](#compiler-results-9)].

### compiler-results-5

When Source gives a direct-Captain or delegated-player behavior a Boss question that waits for the answer before the same behavior resumes, text2gears shall preserve the authored prompt and the wait on the originating action item and state the answer-dependent continuation as one requirement item citing that action [[playbook-runtime-11](playbook-runtime.md#playbook-runtime-11)] [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md), and shall declare no result for that question outside the decide-call-observe routing contract: the question is the framework-owned `needsBossReply` outcome that [gears2fsm's Boss-reply suspension](../../slc/gears2fsm.md#boss-reply-suspension) adds to every such state with its standard description [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)], interpreted under the runtime's current-call adjudication rule [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)], and a second guard for the same wait would give the adjudicator two equivalent outcomes.
Where the behavior is Captain's routing decision under that contract, whose `question` and `followUpQuestion` results are fixed compiler vocabulary, text2gears shall declare the routing question's `question` output property in the annotated `question: <verbatim final text>` form [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)], and the result name or prose alone shall not satisfy that declaration.

### compiler-results-9

When declaring a result's output properties, text2gears shall declare a property only where a consumer requires its value — a later item's placeholder, a condition on a command's kept output [[compiler-results-26](#compiler-results-26)], a delivery milestone [[compiler-results-28](#compiler-results-28)], or the workflow's terminal return [[compiler-results-3](#compiler-results-3)] — and shall carry a detail the acting agent reports only within its final text, such as a reason, a summary, or a list, in that result's verbatim final-text property rather than as a separate judge-authored property ([DR-066](../decisions/066-a-playbook-states-its-own-output.md)).

### compiler-results-13

When Source qualifies an authored domain outcome's evidence — what affirmatively supports it, or what supports no outcome — text2gears shall carry that qualification in the outcome's result description, which the hidden adjudicator reads when it selects the guard [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)], rather than only in a requirement item, which reaches no judge, and shall also state it once as a requirement item citing the actions it governs [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md); a behavior with one qualified outcome therefore carries exactly one `Results:` bullet naming it, with an output property only where a consumer requires one.

### compiler-results-15

When gears2fsm compiles an accepted `onDone` arm of an artifact-schema-4 governed delegated-player state, it shall place first among the arm's actions the root-machine `playbook.acceptedOutcome` action with exact plain params `{ source, target, acceptedOutcome }` naming that state, the state the next public snapshot shows for the arm — the arm's own target, or the parallel parent's `onDone` target where the arm's target is a region's final leaf that completes that parent, an arm that completes the join only when every sibling region is already final being split into two arms guarded on that condition — and the accepted guard, and shall declare the action in the machine setup as a no-op typing those params, so the linked runtime confirms and publishes the accepted outcome [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)]; the malformed-output fallback carries none.

### compiler-results-7

When emitting a result description with an `Output shall include` clause, text2gears shall reserve complete backticked spans after that marker for output-field declarations [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)] outside plain-text parentheses, placing explanatory symbols in plain guidance text or inside the declaration's complete annotation rather than in separate backticks within parenthetical guidance, while retaining bare declarations with plain parenthetical guidance and parentheses inside a complete backticked annotation.

### compiler-results-20

Where Source states two acting behaviors separately, each with its own trigger and its own authored prompt fragment, when text2gears emits GEARS, it shall emit one action item for each, carrying every authored fragment at least as many times as Source authors it and each behavior's own outcomes even where the fragments are the same text, and shall share one action item among several paths [[compiler-nested-calls-4](compiler-nested-calls.md#compiler-nested-calls-4)] only where Source authors the prompt once ([DR-108](../decisions/108-compiled-gears-is-a-spec-package.md)).

### compiler-results-17

Where Source requires the complete received Boss input or reply retained for a later call, when text2gears emits GEARS, it shall state that input-owned retention and its Source-authored acceptance condition in a requirement item, without declaring a Judge-extracted echo property; the acting result contract retains the semantic approval or refusal ([DR-082](../decisions/082-retain-input-owned-boss-replies.md), [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md)).

### compiler-results-22

When a later input uses a value derived from an acting result, text2gears shall honor the Source's declarations for retained copies and exhaustive field sets.

- Where Source explicitly retains a copy under another name, declare each original property exactly once per producing outcome and state the assignment in a requirement citing the producer without adding a field for the copy.
- Where Source declares an exhaustive field set, preserve it even when later placeholders name copies, selected values or history derived from those fields.

### compiler-results-24

Where Source's prose introduces a step's blockquote with the command marker — a backticked `$` in ASCII or full-width parentheses — text2gears shall emit that step, and no other, in every compile as a script item whose blockquote is the authored command verbatim, a Markdown escape resolving in a placeholder alone ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

- The step's paragraph is the one directly before the blockquote, a list item being a paragraph of its own, and each `>` of the blockquote stands at the start of its line.
- The item shall be written exactly `Captain shall run:`, then that one blockquote, then exactly two results, the zero-exit guard first and the nonzero-exit guard second.
- A placeholder in the command shall be the whole value of a variable assignment on a line of its own, exactly `name='<token>'`, before every other line of the command; nothing precedes those lines, so no quotation, comment or here-document can contain them.
- gears2fsm shall carry the command as written, and beside it always the text of each placeholder by name, an empty record where the command has none, for the runtime to put in [[playbook-runtime-118](playbook-runtime.md#playbook-runtime-118)].
- Where the marked step cannot be such an item — it has no command or more than one blockquote, a line other than a blank one directly follows its blockquote, its paragraph also carries the quoted-relay marker, its placeholder stands otherwise, or its outcomes are not those two — text2gears shall leave the Target unwritten and report the step and the rule it breaks, never handing the command to an agent.

### compiler-results-26

Where Source keeps a command's output as a value, text2gears shall declare it as the script item's one output property, by one name on each of its results that supplies it, in the form `Output shall include` followed by the backticked field annotated `<standard output>`, which no agent's result shall carry, and gears2fsm shall fill that field from the command's complete standard output [[playbook-runtime-116](playbook-runtime.md#playbook-runtime-116)] ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

- Source shall name the value by the one placeholder of the marked paragraph that states the command [[compiler-results-24](#compiler-results-24)], and text2gears shall leave the Target unwritten and report the step where Source keeps an output without naming it there or names more than one placeholder there.
- The state's input shall carry `keepStdout: true` exactly where its item declares the property, and its typed output shall then carry the required string `stdout`.
- Each transition whose result declares the property shall accept only a string and assign it unchanged to the typed context field of that name.
- Until a transition assigns that field the context shall hold no value for it, an empty output being the empty string, and no transition shall enter a state whose prompt or nested call relays the kept output while it is absent.
- A script item shall declare no second property and no `needsBossReply`, and shall share its property's name with no agent's verbatim final text.

### compiler-results-28

Where Source declares a delivery milestone, text2gears shall state it as one requirement item in the fixed form of the [Delivery milestones](../../slc/text2gears.md#delivery-milestones) section, and shall declare none that Source does not ([DR-117](../decisions/117-close-a-delivered-run.md)) ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

| Part | Rule |
| --- | --- |
| Where Source declares it | In the prose that names a delegated outcome, a script's zero exit or a condition on a called playbook's result, outside blockquotes and fences and apart from a command's marked paragraph. |
| Source form | The marker `complete milestone: <key>` or `partial milestone: <key>`, backticked in ASCII or full-width parentheses, then the meaning in quotes, which holds no straight double quote, then the placeholder of each identifying value, none named twice before the next marker or the end of the paragraph. |
| Item form | The cited action item, its outcome, `complete` or `partial`, the key, the meaning in Source's words and the values' fields in Source's order; one item for each outcome that a declaration covers. |
| Values | A delegated outcome declares every value as its own output property; a script item names values the run retains, its own kept output [[compiler-results-26](#compiler-results-26)] among them where the zero exit keeps it; a nested call names retained values or the child's output properties; no value is a verbatim final text. |
| Relay | The marker `relay milestones` in the prose of a call makes one item for each nested call that prose covers, relaying the cited call's milestones; no other call relays any. |
| Refusal | A declaration without such a meaning or a value, one that names a value twice, or one no such item can state, leaves the Target unwritten with the line reported. |

A milestone adds no action, terminal field or prompt text.

### compiler-results-29

Where a GEARS item establishes or relays delivery milestones [[compiler-results-28](#compiler-results-28)], gears2fsm shall annotate exactly the machine arms and states that realize it with the declarations the linked runtime reads [[playbook-runtime-112](playbook-runtime.md#playbook-runtime-112)] [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)], adding no state, result or output and changing no route:

- The milestone action shall stand last on each guarded `invoke.onDone` arm that accepts the named outcome, after the arm's assignments, with the item's key, meaning, completeness and identifier names in order, each read from the accepted player outcome or the child's validated output where that returns it, else from context, and `scriptExit: 0` on a script arm.
- The relay declaration shall stand on each state that realizes the cited nested call.
- An outcome that no such arm accepts, or a value the machine does not hold there, shall be reported rather than annotated elsewhere.

### compiler-results-32

When gears2fsm compiles an item in which Captain acts directly, it shall put `allowedTools: []` on that call's input exactly where Source keeps the call tool-free, and otherwise no `allowedTools`, which leaves Captain the tools its host configured [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)].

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

### compiler-results-6

When the integration suite parses an authored routing-question result through the supplied SLC installation, it shall verify that the annotated `question: <verbatim final text>` field is represented as runtime-supplied whole-final-text metadata when the runtime contract is given an explicit `question` presentation-owned outcome-authority mapping, while the prompt, guard name, and wait semantics remain unchanged, and when it reads the shipped text2gears definition, it shall verify that a delegated player's authored Boss question declares no result beside the framework-owned `needsBossReply` [[compiler-results-5](#compiler-results-5)].
It shall also verify that a separate unannotated typed extracted field remains judge-owned through the explicit semantic outcome-authority mapping, and shall not claim that representation proves automatic inference from annotation, detection of semantic omissions, or model success [[compiler-results-5](#compiler-results-5)].

### compiler-results-10

When the integration suite reads the shipped text2gears definition, it shall verify that its result-contract rules confine output properties to consumed values — a later placeholder, a delivery milestone, or the terminal return — and name the verbatim final-text property as the carrier of detail the acting agent reports only in its final text [[compiler-results-9](#compiler-results-9)].

### compiler-results-14

When the integration suite reads the shipped text2gears definition, it shall verify that it directs an authored domain outcome's evidence qualification into the result description, keeps the framework-owned Boss question under the compiler and runtime's shared rule [[compiler-results-5](#compiler-results-5)], and names a requirement item as text the adjudicator never reads while stating the qualification once as one [[compiler-results-13](#compiler-results-13)].

### compiler-results-16

When the integration suite reads the shipped gears2fsm definition and each maintained workflow FSM, it shall verify that the definition requires the accepted-outcome marker on every accepted governed arm and that each maintained FSM with a governed delegated-player state declares the `playbook.acceptedOutcome` action and carries it on its accepted arms, an arm that completes a parallel parent naming the join's target [[compiler-results-15](#compiler-results-15)].

### compiler-results-33

When the integration suite reads the shipped gears2fsm definition and the maintained machines, it shall verify that the definition requires the empty tool list exactly where Source keeps a call tool-free, that every call of the session Captain, whose Source keeps its calls tool-free, carries it, and that no maintained workflow's call carries `allowedTools` [[compiler-results-32](#compiler-results-32)].

### compiler-results-18

When the integration suite drives a question/reply workflow through the shared factory's closed acting-result contract, it shall verify that the semantic approval remains a guard-only result, a refusal remains distinct, and an added echo field is rejected rather than substituted for the canonical input [[compiler-results-17](#compiler-results-17)].
The suite shall also verify that the shipped text2gears guidance preserves input-owned retention without an echo declaration [[compiler-results-17](#compiler-results-17)]; scripted judgments shall not claim model approval accuracy.

### compiler-results-21

When the integration suite reads the shipped text2gears definition and compares a Source that states one command for two separately triggered steps with its GEARS, it shall verify that the definition permits a shared action item only for a prompt authored once, that the comparison accepts one action item for each step with its own trigger, complete command and outcomes, and that it refuses one item for both [[compiler-results-20](#compiler-results-20)].

### compiler-results-19

When the conformance suite parses every published reference GEARS artifact, compares CODE's real FSM result maps with its GEARS, and evaluates every maintained non-controller workflow's acting-state inputs, it shall verify that no GEARS result declares the framework-owned `needsBossReply`, that CODE's domain result maps equal its authored GEARS results, and that every acting state retains the compiler's exact standard Boss-question description [[compiler-results-5](#compiler-results-5)].

### compiler-results-23

When the integration suite reads the shipped text2gears definition and parses the maintained PR Source and GEARS through the result parser and runtime field extractor, it shall verify that the definition requires derived retention without a second field, that each opening outcome preserves its exhaustive original fields with no retained-copy fields, that each diagnosis outcome declares only `coderOutput`, and that requirement items assign the published head, opening report and diagnosis to their retained names while citing their producers [[compiler-results-22](#compiler-results-22)].

### compiler-results-25

When the integration suite runs the supplied Source-to-GEARS checker over a Source with marked commands, it shall verify acceptance of the verbatim script items under either marker form and refusal, naming the step and the rule, of a marked command given to an agent, altered, omitted, split, empty, of a script item that no marked command supplies or that holds another blockquote before or after its command, of a clause with a space before its colon, of a marked command followed by a second blockquote or directly followed by a line that lacks its `>`, of a paragraph that also carries the quoted-relay marker, of a placeholder anywhere but on the assignment lines that open the command, and of a third result or a Boss question, that a backslash before an angle bracket outside a placeholder is part of the command, that the shipped gears2fsm definition leaves the placeholders in the command and their values to the runtime, that a marked list item takes nothing from the items beside it, and that an unmarked blockquote stays an acting prompt [[compiler-results-24](#compiler-results-24)].

### compiler-results-27

When the integration suite checks a script item that keeps its output, it shall verify that the checker accepts one property on either or both results and refuses a second property, any annotation but `<standard output>`, that annotation on an agent's result, a name an agent also authors as its verbatim final text, a kept output that is lost or renamed while later items still relay it, one that the marked paragraph does not name and two placeholders in that paragraph, that one command stated twice keeps its output under each of the names Source gives it, that a machine written by hand as the shipped definition states runs a real command and holds its exact standard output in the declared field, and that the shipped gears2fsm definition leaves that field unset until it is assigned and guards the prompts and nested calls that relay it [[compiler-results-26](#compiler-results-26)].

### compiler-results-30

When the integration suite runs the supplied Source-to-GEARS checker over a Source with declared milestones, it shall verify acceptance of the fixed item forms with the markers and quotes of an English and a Chinese sentence, quotes of another style inside the meaning included, on whichever fitting outcome or call the package states them, since only Source's prose tells which it means, that a passing check prints for each milestone the outcome the package states as one to read in Source, and for a called playbook's result, whose condition stands in words, that only runs with it and every other result show the machine establishing the milestone there alone, and refusal, naming the milestone and the rule, of a declaration that is lost, invented or changed, one of two equal declarations included, of a marker that is misspelled, shares a command's paragraph, lacks its meaning or its values, gives a meaning that holds a straight double quote or names one value twice, of an item that names an undeclared outcome, a nonzero exit, an item that calls nothing, a verbatim final text, a value its delegated outcome does not return or a kept output its zero exit does not supply, and of a relay that is lost or cites no nested call, that parenthesized code which only mentions a milestone and a marker inside a fence of backticks or tildes are none, and that the shipped definitions show one milestone in the same words at each stage [[compiler-results-28](#compiler-results-28)].

### compiler-results-31

When the integration suite compiles by hand, as the shipped definitions state, a Source that declares milestones on a delegated outcome, a script's zero exit and a called playbook's result and relays that playbook's own, it shall verify that the supplied checker finds every declared annotation on the machine and no other, evaluating no guard and so taking a script arm for the zero-exit one and any arm of a nested call for the declared one, that a run through the real runtime with a real command establishes each milestone with its key, meaning, completeness and values in order, one that the same command printed and the relayed milestone included, and that another delegated outcome, a nonzero exit and a child result that fails the Source's condition establish none [[compiler-results-28](#compiler-results-28)] [[compiler-results-29](#compiler-results-29)].
