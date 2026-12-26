<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Text-to-GEARS Transformation

First phase of a playbook (a state-machine agent orchestrating other agents).
Transforms a user's procedure description into normative GEARS [[1]] spec items.

- Source: free-form natural-language description.
- Target: a spec package of GEARS items that a person reviews and confirms ([Target package](#target-package)).

The second phase (spec items → state machine) is out of scope.

Where the Source starts with SPDX license and copyright comments, copy
those two comments verbatim before the target heading. Preserve them
through prefix placement for the downstream artifacts.

## Formats

| Role   | Format | Extension |
| ------ | ------ | --------- |
| source | text   | .md       |
| target | gears  | .md       |

## Roles

Roles name playbook-local delegated work functions.

Two fixed actors remain outside the role list:

- Boss: the human user
- Captain: the coordinating agent

Source may declare delegated roles in an opening `Roles:` section.
Each role shall be unique and shall not alias another role; concrete player selection and sharing belong to explicit host configuration.
Role names shall also be unique after canonical lowercase-id derivation, so declarations such as `Coder` and `coder` reject rather than collapse to one manifest role.
E.g.:

- Coder
- Reviewer

Each role name shall be one capitalized word — an uppercase letter, or a letter of a script without case, followed only by letters and digits — so a two-word role is written as one word, e.g. `RiskOfficer`, never `Risk Officer`.
Quote non-English names (e.g., `作者`) when needed to distinguish from prose.

## Target package

Target is a spec package that a person reviews and confirms, in the form the GEARS definition [[1]] gives a spec package, departing from it in these: a peer playbook is bound by its id, not by a citation ([Citations](#citations)); an intent record that Source names is named as Source names it ([Requirement items](#requirement-items)); the package identifier follows the Source's basename while the file keeps its name, and an action item may carry a `Parallel group:` label before its statement ([Items](#items)).
The state machine a later phase builds implements the package and cites its action items; the package never names a state, a transition, or any other part of that machine.

### Layout

Target shall contain, in this order and with no other `##` section:

| Part | Content |
| --- | --- |
| `# <pack>: <Title>` | `<pack>` is the package identifier ([Items](#items)); `<Title>` is the Source's title |
| `## Intent` | one to three sentences stating what the workflow is for and when it ends, then the `Roles:` list where Source declares roles; no requirement |
| `## External Behavior` | requirement items a caller, Boss, or a calling playbook may rely on: the caller's input, each terminal return and failure report, each delivery milestone, and guarantees about what the workflow leaves behind and Boss questions |
| `## Internal Behavior` | the action items in workflow order, then the requirement items that govern them: routing, bounds, evidence rules, identity authority |
| `## Verification` | test items |

Nothing but the Intent sentences and the `Roles:` list shall stand outside an item.
The four section headings follow the matching localization of [[1]]'s section list.

### Items

Every item shall use the exact Markdown heading form `### <pack>-<N>`, lowercase, with `<N>` a positive integer unique in the package.
The package identifier `<pack>` is derived from the Source's basename without its extension: lowercase its ASCII letters, replace every run of characters other than ASCII letters and digits with one hyphen, and drop a leading or trailing hyphen; where the result is empty or begins with a digit, put `pack` before it, joined by a hyphen unless the result is empty.
So `review` gives `review`, `my.flow` gives `my-flow`, `workflow.zh` gives `workflow-zh`, and a basename with no ASCII letter or digit gives `pack`.
`<pack>` names the package's items and nothing else: every artifact name, playbook id, and registry entry keeps the Source's basename as it is.
An item heading at `##`, `####`, or another level is not GEARS item syntax and will not be visible to downstream compilers or verification.
Where the phase host supplies a prior Target, an item that keeps its concern shall keep its number where its prior ID is `<pack>-<N>` in any letter case, and is written with the lowercase `<pack>`.
An item that is new, whose prior ID has another prefix, or whose number another kept item already holds takes the next number above every number in the prior Target, prior items first and in their order; no prior ID is carried over in another form, so two items never share a heading.
A machine built over the prior package still resolves an ID that changed only in letter case; any other change to an ID a state cites leaves that citation unresolved, which conformance reports, so the machine is rebuilt from the recompiled package before the two are used together.

Keep each fixed command as the entire prompt on its mechanical action.
Preserve the Source's guard names and outcome meanings. For a command
decided by exit status alone, state zero first and nonzero second in
Results, with no output field but the one that keeps what it prints
([Script behaviors](#script-behaviors)). Cite every incoming action in a shared
trigger, including repeated executions of the same command.

Where a condition controls one line of a delegated input, keep the
whole authored line in a single template. State its inclusion condition
as a requirement citing the call. Do not split the call by variant.

Each item shall be exactly one GEARS statement, `[Where <static precondition>] [While <run state>] [When <one event>] <subject> shall <behavior>`, standing first in the item, followed only by the attachments its closing colon introduces.
The one line that may precede the statement is an action item's `Parallel group:` label ([Parallel behaviors](#parallel-behaviors)).

| Kind | Section | Subject | Attachments |
| --- | --- | --- | --- |
| Action | Internal Behavior | `Captain`, in one of the acting clauses [Behaviors](#behaviors) defines | the prompt blockquote, then `Results:` where [Result contracts](#result-contracts) requires one |
| Requirement | External or Internal Behavior | the workflow by its backticked id, a role, Boss, the caller, or the host | an optional plain list or table |
| Test | Verification | the run or the workflow | an optional plain list or table |

- `Captain shall` shall appear only in an action item's statement, on one line; a Captain obligation that is not an action takes the workflow as its subject.
- A requirement or test item shall carry no blockquote and no `Results:` label, and no bullet of the result-bullet shape.
- `When` holds one event, `While` holds run state such as a round count or a selected path, and `Where` holds static configuration; an invariant is a requirement item of its own, never a clause of another item's statement.
- A statement states one requirement: what the workflow is for stands in `Intent` alone and is not restated as an item, and a guarantee that holds throughout the run is an item of its own, not a trailing clause of another.
- Where one action is entered from several paths, its one `When` clause lists the entry paths.

### Requirement items

Every requirement Source states that is not itself an action or the content of a prompt shall become one requirement item, stated once:

- the caller's input;
- each terminal return or failure report, with its condition;
- each rule on what follows an action's outcome that is not already the trigger of the next action: loop bounds, completion, what follows a nested call's return, resumption after Boss answers;
- each invariant, such as identity authority or what supports an outcome;
- each delivery milestone, in the form of [Delivery milestones](#delivery-milestones).

A requirement item shall keep the Source's own wording where that wording is already a requirement, and shall add no obligation Source does not state: it adds a citation, never a scope, a qualifier, or an output field name that Source does not give.
Where the Source's wording names a machine part, such as a transition, the item states the same rule as what follows in the run.
What a workflow operates on is its behavior and keeps the Source's name for it: a coding workflow that creates and works through intent records names them as its Source does.
That differs from a reference of the compiler's own: text2gears writes no reference to a particular intent record that Source does not supply, and it keeps every record identifier Source does supply — a decision an authored prompt names, for instance — exactly as Source writes it, in a prompt or a requirement alike.
Where that identifier is an intent record's, Target departs from the GEARS definition's rule that no spec names one: the record is what the workflow acts on, and dropping it would change the workflow.

### Citations

Every reliance of one item on another shall be an inline citation of the form `[[<pack>-<N>](#<pack>-<N>)]` at the phrase that relies on it: an action whose trigger is another action's outcome cites that action, and a requirement cites each action or requirement it governs.
The GEARS definition binds a peer package by a citation of its External Behavior; Target departs from that rule, because a package compiles without its peers' packages and cannot know their item IDs.
Another playbook shall be named by its backticked id, the machine syntax of [Nested playbook calls](#nested-playbook-calls), and not by a link into that playbook's package.
The item that relies on another playbook shall state what it takes from that playbook's result, so that no reliance rests on the missing link.
Where Source requires a called playbook's result to prove its success, states anything else the caller requires of that result, or has the caller take a value from it, one requirement item shall state what the caller requires of the result once, in Source's terms, citing the call — for several playbooks together where Source states it for them together — and every item that speaks of that playbook's success shall cite it.
Where Source requires the result to prove success without saying what proves it, that item gives this definition's reading: the called playbook succeeds when it returns a result that is a success under its authored result contract, whichever playbook the call is bound to.
The item requires the result to carry each value the caller takes from it, adds what else Source says the caller requires, and restates nothing else of the called playbook's result contract.
Where Source does none of these, the items say only that the playbook succeeds.

### Test items

Target shall carry, under `## Verification`, test items that together cite every action and requirement item at least once.
Each test item states one end-to-end flow or one case matrix that a run shows from outside — who is prompted, in what order, what Boss is asked, and what the workflow returns — and cites each behavior at the assertion that verifies it.
A test item maps its scenario as Given-When-Then: what has already happened or currently holds is `While` or `Where`, the one event under test is `When`, and what the run shows follows `shall`; the cases of a matrix are case labels in its attachment, never further clauses of the statement.
A test item shall assert that a prompt was delivered by citing its action item, and shall not restate what the prompt instructs: an agent's conduct inside its own turn is asserted only where a requirement item states it.
A test item shall name no state, guard, or other machine part, and shall assert nothing Source does not state.

### Machine-facing text

A prompt blockquote and a `Results:` block are payloads a running workflow delivers, to the acting agent and to the adjudicator respectively.
They are carried whole on every action item that uses them ([Composition](#composition)), their lines follow the Source's authored line structure, and they are not requirement items: the rule that a requirement is stated once does not apply to them.

## Behaviors

Each action item names a condition, one behavior kind, and the complete prompt
for that behavior.
The behavior kind shall be one of:

- direct Captain work, written `Captain shall <behavior>:` without naming a
  delegated role;
- delegated-role work, written `Captain shall prompt <Role>:` or the
  existing `Captain shall relay ... to <Role> ...:` form; or
- a literal or dynamic nested playbook call as defined below.

Direct Captain work means the coordinating Captain performs the behavior
itself. It shall not be rewritten as `Captain shall prompt Captain`, because
Captain is a distinct runtime actor rather than a role binding.
Delegated work shall name the declared role that receives the prompt.
Prompts shall be blockquoted, one point per line.
When Source already supplies the complete blockquoted acting prompt for a
behavior, text2gears shall preserve those prompt lines exactly (apart from the
documented Markdown unescaping) and shall not promote surrounding conditions,
invariants, result fields, or continuation mechanics into that blockquote.
Those requirements remain in the item's condition, its `Results:` metadata, or requirement items.
Adding control-oriented prompt lines merely to restate them changes the
Boss-visible contract and is nonconformant.

### Authored prompt fragments

For long commands, copy the original line ranges mechanically, including
every occurrence of a repeated command. Keep their contents out of summaries
and correction requests. Preserve the caller's placeholders. Emit each marked
[command Captain runs](#script-behaviors), and nothing else, as a script item.

Source may compose one acting prompt from authored Markdown instruction blocks and runtime context that it explicitly marks as relayed in quotes.
The relay marker is a backticked `>` in ASCII or full-width parentheses, `` (`>`) `` or `` （`>`） ``, in the prose introducing the blockquote; the words around it, such as "in quotes" or "以引用形式", are prose in the Source's language.
A fenced `markdown` block introduced as an instruction or prompt is an authored static prompt fragment: its fence delimiters are Source syntax, while every interior line and blank line is prompt content preserved after documented Markdown unescaping.

An instruction fence and a relayed-context fragment that apply to one behavior shall appear in the target blockquote in their Source order.
Distinct non-empty fragments shall be separated by one blank prompt line unless Source explicitly supplies a different boundary.
text2gears shall not move a shared instruction ahead of behavior-specific context, move quoted evidence after an instruction that Source says follows the evidence, or otherwise regroup fragments for convenience.

Where Source marks a runtime value as relayed in quotes, the leading `>` is prompt content rather than Source-only blockquote syntax.
If Source supplies a blockquoted template for that relay, text2gears shall keep one literal leading `>` on every quoted line; the target GEARS line therefore uses its outer blockquote marker followed by the literal marker, such as `> > Coder output: <coder-output>`.
If Source names the relayed value but supplies no template, text2gears shall emit a bare quoted prompt-content line, exactly `> <token>`, written as `> > <token>` in the GEARS file because the first marker encloses the prompt and the second is literal content, without an added label or surrounding prose, and shall not summarize, paraphrase, or invent the relayed value.
An ordinary Source blockquote that specifies a complete acting prompt without requiring quoted relay retains the existing rule above: its one leading marker is Source syntax and is not prompt content.

Apply each Source-authored relay to every acting behavior it governs, including relays described only in prose.
Mentioning a value in a condition, result contract, or machine context does not deliver it to the acting role; its complete prompt blockquote shall carry the required quoted placeholder.

An acting prompt whose instructions refer to a runtime value the acting role cannot otherwise observe — for example the Boss input task that triggered the workflow — shall relay that value as a quoted `<placeholder>` line appended to the prompt even when Source states no explicit relay.
A prompt that references an undelivered value asks its player to act on data it never received; omitting the relay is a compilation defect, not a faithful rendering of Source.

Source statements that assign active-leaf routing, call identity, suspension,
or return matching to the host describe execution preconditions rather than
behaviors for Captain to perform. text2gears shall state such a statement as a
requirement item with the host as its subject, or as a condition on an actual
behavior when needed, and shall not emit a
direct-Captain item that asks Captain to implement host stack bookkeeping.
The same applies to a host-owned input catalog's immutability: state it as a
requirement item cited by the behaviors that consume the catalog, never as an LLM
action that can replace or mutate host configuration.
Opening source invariants consumed by later behaviors shall remain explicit as
requirement items or in the emitted prompts rather than being summarized away. In
particular, preserve the declared exact entry shape of a structured host
catalog and any progress invariant that makes a decide-call-observe plan
finite, such as `remainingPlan` containing only calls after the selected call
and strictly shrinking on continuation.
Likewise, a source invariant that restricts a nested-call target to a
non-empty member of an input catalog is a requirement item citing that call item, not a
separate Captain rejection behavior, unless Source requires an observable
response distinct from taking or skipping the call.

E.g.:

```markdown
### code-10

When Reviewer is about to review any change, Captain shall prompt Reviewer:

> Flag any issues or improvements (numbered; no duplication).
> Think thoroughly — don't just approve or reject.
> If the change is ready to commit or push, don't raise nitpicks.
> Do not edit files or commit; report findings only.
```

Direct Captain example:

```markdown
### route-1

When Boss gives an intent, Captain shall decide how to handle it:

> Preserve Boss's intended outcome and constraints.
> Ask one question only when its answer would materially change routing.
```

### Result contracts

When Source gives an acting behavior more than one possible outcome,
text2gears shall emit its machine-facing result contract immediately after the
complete blockquote, outside the acting prompt, in this exact form:

```markdown
Results:
- `question`: Captain asked one material question. Output shall include `question: <verbatim final text>`.
- `delegation`: Captain selected a call. Output shall include `remainingPlan: <JSON-safe array>`, `nextPlaybookId: <stable id>`, and `nextPlaybookInput: <complete request>`.
```

A `Results:` block continues until the next item or section heading; after the label, emit only result bullets and blank lines.
An action item carries nothing but its statement, its prompt blockquote, and its `Results:` block: state its other conditions and invariants as requirement items, never as prose before the blockquote, between the blockquote and `Results:`, or after its bullets.
Nested-call items remain without `Results:`, and what follows the child's return is stated by requirement items that cite the call item.

`Results:` shall be a plain label rather than a heading.
Every result shall occupy one bullet with exactly a backtick-delimited guard
name, a colon, and a non-empty description.
The guard name shall match the ASCII identifier pattern
`[A-Za-z_$][A-Za-z0-9_$]*`.
The bullet order is authoritative, guard names are unique within the item, and
the description shall name every required output property with its exact
case-sensitive identifier.
After `Output shall include`, reserve backticks for output-field declarations.
The literal `Output shall include` is fixed parser syntax in every Source language; never translate this prefix.
For each Source-required terminal returned field and condition, preserve a workflow-output requirement citing its producing action and a canonical declared producer field.
Do not leave a returned value only in prompt prose or verification examples.
When Source-to-GEARS return correspondence cannot be established, request clarification instead of asserting completeness.
Keep each declaration outside plain-text parentheses; explanatory symbols in
parenthetical guidance use plain text, never separate backticks, because those
backticks would declare extra required fields. Guidance may instead occur
inside a field's complete annotation, including any parentheses there.
For example, use `` `pageUrl` (address of the new page) `` or
`` `pageUrl: <page address>` ``, without backticks around page.
An output property name shall match the same ASCII identifier pattern as a
guard name: a kebab-case Source placeholder such as `<coder-output>` names the
property `coderOutput` through the canonical kebab-token-to-camel-field mapping
of [link](link.md), never a quoted kebab-case key, because downstream artifacts
and calling playbooks consume these properties by name.
A result shall declare an output property only where a consumer requires it:
a later item's `<placeholder>`, a condition on a command's kept output, a
delivery milestone, or the workflow's terminal return.
A script item's output property carries the command's own standard output
([Script behaviors](#script-behaviors)), not text an agent wrote, so its name
shall not also be a verbatim final-text property of an agent's result.
A detail the acting agent reports only within its final text — a reason, a
summary, a list — travels in the result's verbatim final-text property and is
not a separate judge-authored property.

A value Source assigns to the received Boss input or reply is already runtime
input, not a value the acting agent produces. Where Source requires that
complete value retained for later calls, preserve the exact input's retention
and the Source's acceptance condition in a requirement item; do not declare
a Judge-extracted echo property for it. The semantic approval or refusal stays
in the acting result contract.

When the Source explicitly retains a copy of a result under a different
context name for a later input, that copy is derived. Declare the original
property exactly once on each producing outcome. State the assignment to the
retained name as a requirement citing the producer. Never add the copy as a second result field. Preserve
a Source-declared exhaustive field set even when later placeholders name
copies, selected values or history built from those fields.

A produced value consumed later shall have a declared producer: where any
later item's blockquote reads a value through a `<placeholder>`, the item
whose behavior produces that value shall declare the `Results:` contract
whose relevant description names the produced output property, using the
placeholder's exact identifier — this is what lets the FSM thread the value
through typed context.
A single-outcome producer then declares exactly one bullet naming the
property; this consumed-output case, an outcome that establishes a delivery
milestone, and the qualified-outcome case below are those in which a
single-outcome behavior carries a `Results:` label.
A placeholder the Source defines as a labelled section of another relayed
value, naming the label that opens the section and the labels that end it —
`<original-intent>` as the `Original intent:` section of the caller's request,
which runs to the `Review scope:` line or to the end of the request, for
instance — is derived, not produced: text2gears shall state that definition
in a requirement item that keeps the Source's defining words, name the placeholder as the Source does, and declare no
result property for it, because no player produces the value and
[gears2fsm](gears2fsm.md#context-and-prompts) derives it from the relayed text.

Where a later prompt relays a delegated player's whole final response as quoted context, the producer shall declare that property in the exact annotated form `` `<field>: <verbatim final text>` ``.
The annotation makes the field runtime-owned: the adjudicator selects the result guard, while the linked runtime carries the player's canonical final text into that field instead of asking a judge to reproduce it.
A distinct typed field extracted from that response remains judge-authored even when a later prompt quotes its exact value; quoting a field does not turn it into the player's whole final response.
One property name shall not be annotated as verbatim in one result contract and judge-authored in another; text2gears shall choose distinct properties or report that the Source cannot be represented by the current contract.

A Source statement that qualifies an authored domain outcome's evidence — what affirmatively
supports it, what supports no outcome, such as "a progress report, status
update, or promise of a later result supports no review outcome" — shall be
carried in that outcome's result description, the only text the adjudicator
reads when it selects the guard; stated only in a requirement item, it reaches no
judge.
The qualification is also a requirement of the workflow: text2gears shall state it once as a requirement item citing the actions it governs.

Result metadata is compiler control data, not part of the acting agent's
prompt.
text2gears shall not put guard names, result-property schema, JSON control
instructions, or adjudicator instructions inside the blockquote unless Source
explicitly requires the acting agent to show that machine syntax to the user.
It shall move Source's outcome contract into `Results:` while preserving the
human domain instructions in the blockquote.
It shall not emit the framework-owned `needsBossReply` result; gears2fsm adds
that universal result with its standard description for every Captain- or player-invoking state.
The framework-owned question is interpreted under the runtime's current-call
adjudication rule; it is not an authored domain outcome whose description
Source overrides.

Where Source restricts an initial Captain to routing, text2gears shall preserve
only the authored question and delegation outcomes and shall not infer a
direct-answer or terminal result merely because Captain is the acting agent.

A single-outcome behavior whose output no later item consumes and whose
outcome Source leaves unqualified carries no `Results:` label; downstream,
[gears2fsm](gears2fsm.md#setup) gives its state the default single-outcome
contract, so text2gears shall not invent a one-bullet `Results:` block for it.
When a later item does consume its output, the produced-value rule above
applies instead; when Source qualifies the one authored domain outcome's evidence — what
affirmatively supports it, what supports no outcome — the behavior carries
exactly one `Results:` bullet naming that outcome and carrying the
qualification, with an output property only where a consumer requires one,
because the adjudicator reads the qualification nowhere else.

When Source requires a terminal return to the caller, preserve every returned value or fact and its return condition as an explicit workflow output obligation in GEARS.
Merely naming a value in a completion predicate or an acting result does not state that the workflow returns it.
State it as a requirement item under `## External Behavior`, outside prompt blockquotes and result descriptions; do not create a Captain action solely to restate the return.

### Delivery milestones

A delivery milestone tells Boss, when a run ends or stops, what it has already delivered.
Source alone declares one, on an outcome of a delegated step, a script's zero exit, or a called playbook's result; a direct-Captain outcome and a nonzero exit establish none.
The declaration is a marker in the prose that names the outcome, then the milestone's meaning in quotes (`"…"`, `“…”` or `「…」`), then the placeholder of every value that identifies what was delivered, each named once:

```markdown
- When the upload succeeds, the release is published (`complete milestone: release`): "Release published", identified by <version> and <page-url>.
```

- The marker is `` (`complete milestone: <key>`) `` where the outcome completes what Boss asked for, else `` (`partial milestone: <key>`) ``, in ASCII or full-width parentheses and in these English words whatever the Source's language.
- The meaning runs to the closing mark of its own quotes and holds no `"`, which Target cannot write.
- `<key>` matches `[a-z][a-z0-9-]*`. A later milestone replaces an earlier partial one under the same key.
- The declaration ends at the next marker or at the end of its paragraph or list item, stands outside blockquotes and fences, and does not share a paragraph with the `` (`$`) `` marker.
- Where a called playbook's milestones are the caller's own, Source marks the prose of that call `` (`relay milestones`) ``.

Target shall state each declaration as one requirement item under `## External Behavior`, on one line, in exactly one of these forms, which are fixed machine syntax in every Source language:

```markdown
When [[release-4](#release-4)] ends with `published`, `release` shall establish the complete delivery milestone `release`, "Release published", identified by `version`, `pageUrl`.

`release` shall relay the delivery milestones of [[release-5](#release-5)].
```

- The citation names the action item, and the subject is the workflow's backticked id. `complete` or `partial`, the key, the meaning's words, and the order of the values are Source's.
- After `ends with`, a delegated or script item names one of its declared guards in backticks, for a script the zero-exit guard, then any further condition of Source in words; a nested call states Source's condition on its result in words.
- Each value is the placeholder's camel-case field, never a verbatim final text. A delegated outcome declares every value itself, so that its reply proves them; a script item names values the run retains, its own kept output among them where the zero exit keeps it; a nested call names those or the called playbook's own output properties. A kept output identifies as printed, untrimmed, so Source's command prints that value alone, as with `printf %s`.
- A declaration whose prose covers several outcomes or calls takes one item for each.
- A milestone adds no action or terminal return, and its words stay out of prompts and result descriptions.

A declaration that lacks its meaning or a value, that names a value again before it ends, or that no such item can state, is an unrepresentable Source: leave Target unwritten and report the line.
A Source that marks none declares none, and text2gears never infers one.

### Boss-reply continuation

Where a direct-Captain or delegated-player behavior may ask Boss a question
and wait, Boss's answer resumes that same behavior with continuation context;
it is not a distinct behavior item. text2gears shall keep the question result
and the wait on the originating action item even
when the answer changes its complete runtime prompt, and shall state the
answer-dependent continuation as one requirement item citing that action. It shall not emit a
second action item solely for "Boss answers," "after the question," or clearing the
consumed question/reply. The FSM and linker own the same-leaf suspension,
continuation blocks, and consumed-context cleanup.
Outside the decide-call-observe routing contract, an authored Boss question
is the framework-owned `needsBossReply` outcome that
[gears2fsm](gears2fsm.md#boss-reply-suspension) adds to every Captain- or
player-invoking state: text2gears shall keep the question's conditions in the
prompt and its continuation in that requirement item and shall declare no result
for it, because a second guard for the same wait would give the adjudicator
two equivalent outcomes.
Only the routing contract's own `question` and `followUpQuestion` results
declare the question, as `question: <verbatim final text>`; there, the result
name or prose saying that a question is asked is not the field declaration.

This rule is an exception to splitting by accumulated prompt content below.
Split only when Source requires a genuinely different acting behavior after
the reply, not when the same decision or task continues with Boss's answer.

The same consolidation applies when Source says a fresh directive interrupts
parked work and *restarts the same behavior* with cleared context. When the
acting prompt and result contract are identical, name the interrupt among the
entry paths of the originating action's `When` clause; do not duplicate that item solely to
describe the restart. Split only when the fresh directive invokes genuinely
different acting work or a different prompt/result contract.

### Parallel behaviors

Where two or more delegated-player items share one trigger and Source requires
them to run independently before later work uses all results, text2gears shall
place `Parallel group: <stable-kebab-case-id>` immediately below each item
heading.
Every item in one parallel group shall receive the same completed-prior-group
inputs; no item prompt may depend on another member's result from the current
group.
Every member shall delegate to a distinct named role; a group that repeats one canonical role is malformed because one role resolves to one player.
Direct-Captain work shares one
Captain session and nested calls share one pending-child stack slot, so neither
kind may receive parallel-group metadata.
If Source explicitly requires either
unsupported kind to run concurrently, text2gears shall report that the source
cannot be represented rather than silently serialize it or emit metadata the
next phase cannot compile.

Example:

```markdown
### decide-1

Parallel group: initial-proposals

When Boss gives a topic, Captain shall prompt Coder:

> Propose your design independently.
```

### Nested playbook calls

Where Source requires one playbook to call a statically known playbook,
text2gears shall emit an item whose behavior uses
`Captain shall call playbook <playbook-id>:` and whose blockquote is the
complete JSON-safe request template for that call.
The literal target id shall be a stable configured playbook id, not a slash
command or module specifier.
In both literal and dynamic nested-call forms, the behavior's verb phrase shall
be exact: `Captain shall call playbook ...:`.
Text2gears shall not insert sequencing words such as `first`, `then`, `next`,
or `finally` between `shall` and `call`, and no other words between the target and the colon; required sequencing belongs in the
`When` or `While` clause or in a requirement item that cites the call.
A nested-call item shall carry no `Results:` label: the child's terminal result
is its outcome, so Source's continuation after child success, abort, or failure
is stated by requirement items that cite the call item, from which
[gears2fsm](gears2fsm.md#nested-playbook-calls) routes
`invoke.onDone` and `invoke.onError`; a `Results:` block on a nested-call item
is malformed.

Example:

```markdown
### release-8

When implementation is ready for review, Captain shall call playbook `code-review`:

> Review these changes:
> <changes>
```

Where Source selects the target at runtime, text2gears shall instead emit the
first-class dynamic form
``Captain shall call playbook selected by `<playbook-id-context>`:``.
The backtick-delimited name identifies a typed FSM context field whose runtime
value is the target playbook id; it is not itself a target id.
The blockquote shall be exactly one placeholder naming the typed context field
whose runtime string supplies the complete child request.

Example:

```markdown
### captain-2

When Captain selects a next call, Captain shall call playbook selected by `nextPlaybookId`:

> <nextPlaybookInput>
```

Here `nextPlaybookId` and `nextPlaybookInput` are stable context-field names.
The dynamic form shall not use a slash command, module specifier, opaque
expression, or prose from which a downstream compiler would have to infer
either field.

### Script behaviors

A GEARS package may also contain deterministic script behaviors, written
`Captain shall run:` followed by a blockquote whose lines are the exact POSIX
shell script to execute.
A script item comes only from a command Source states; text2gears infers no
command from a step written as prose.

Source states a command by marking the paragraph directly before its
blockquote with a backticked `$` in ASCII or full-width parentheses,
`` (`$`) `` or `` （`$`） ``; the words around it are prose in the Source's
language.
A list item is a paragraph of its own.
A marked paragraph introduces exactly one blockquote and does not also carry the
quoted-relay marker. The `>` of a command's or prompt's blockquote stands at the
start of its line.
Where the step keeps what the command prints, that same paragraph names the
value by its placeholder, and it carries no other placeholder, so a lost value
can be told from the text alone.
text2gears shall emit such a step as one script item whose blockquote is the
authored command verbatim, in every compile. It shall not hand the command to
an agent, add to it, merge it with another, or split it.
An unmarked blockquote stays an acting prompt, even where it holds a command.
Where a marked step cannot be a script item under the rules below, leave the
Target unwritten and report a finding that names the step and the rule it
breaks: no blockquote follows the marker, a second one follows the first with
only blank lines between, a line without `>` follows it with no blank line
between, the paragraph also carries the quoted-relay marker or more than one
placeholder, Source keeps what the command prints without naming the value
there, the command is empty, a placeholder stands anywhere but in its opening
assignment lines, Source requires an outcome that the exit status does not
decide, or Source requires a question to Boss, a judged field or more than one
kept value from the command itself.

A script item's blockquote is static shell text apart from the
`<placeholder>` forms an acting prompt may carry, which relay a runtime value
the machine already retains.
A Markdown escape resolves only in a placeholder, `\<token\>` becoming
`<token>`, in the Source's command as in the item's; every other character is
the shell's as written, so `[ "$a" \> "$b" ]` keeps its backslash.
A script reads no conversation, so a placeholder supplies data and never
program text or a matter for judgment; the runtime puts it in place of the
quoted word ([link "Script execution"](link.md#script-execution)).

A placeholder shall be the whole value of a variable assignment on a line of
its own, exactly `name='<token>'`, and such lines shall come before every other
line of the command, blank lines and comments included. The command then uses
the variable, as in `"$name"`.
Nothing precedes those lines, so no quotation, comment, or here-document can
contain them. Any other text of the placeholder form in the command, escaped or
not, refuses the compile, a word boundary such as `\<word\>` included.
The value may be any text the machine retains, an earlier command's kept output
included.

A script item shall carry a `Results:` label with exactly two bullets in this
fixed interpretation: the first guard reports the script exiting with status
zero, the second reports a nonzero exit status.
No other result, and no `needsBossReply`, applies to a script item — a script
has no agent to surface questions.

Where Source keeps what a command prints as a value, for a later prompt or
command, a condition, or a returned field, the item shall declare it as one
output property with the `Output shall include` syntax of
[Result contracts](#result-contracts), annotated `<standard output>`, on each
of its two results that supplies the value.
The value is the command's complete standard output, unchanged, final newline
included; standard error is no part of it.
A script item shall declare at most one such property, by one name, and no
agent's result shall carry that annotation.
A script item that keeps no output declares none: what the command prints is
then diagnostic alone, and no later item may depend on it.
A kept value is retained and relayed through its placeholder like any output
property a player supplies.

Examples:

From the Source step "Captain checks the package (`$`)" and its blockquote:

```markdown
### code-1

When the workflow starts, Captain shall run:

> npm test

Results:
- `ok`: The command exited with status zero.
- `failed`: The command exited with a nonzero status.
```

From the Source step "Captain observes the working tree (`$`) and keeps what
the command prints as `<observation>`" and its blockquote:

```markdown
### code-2

When the working tree needs observing, Captain shall run:

> git status --porcelain=v2 --branch

Results:
- `observed`: The command exited with status zero. Output shall include `observation: <standard output>`.
- `failed`: The command exited with a nonzero status.
```

A later stated command that reads the value:

```markdown
### code-3

When the working tree was observed, Captain shall run:

> observation='<observation>'
> printf %s "$observation" | grep -q '^# branch.head main$'

Results:
- `onMain`: The command exited with status zero.
- `elsewhere`: The command exited with a nonzero status.
```

Target shall be written in the same language as Source: every statement,
acting prompt, and result description follows the Source language,
read per the matching localization of the GEARS definition [[1]].
The four `Captain shall` acting-clause forms defined above (direct,
delegated, nested playbook call, and script), item IDs, guard names, and the
`Roles:`, `Parallel group:`, and `Results:` labels are fixed machine syntax and stay in this
exact English form regardless of Source language.

## Transformation-spec sources

A Source may itself be the normative specification of a transformation — e.g., a compiler phase definition, as when a meta pipeline compiles this file.
Such a Source declares no roles and prompts none; Captain performs the specified transformation on request.
The [Target package](#target-package) layout does not apply to it: its Target is the Captain-acting items alone.
Where such a Source carries a `## Compiled execution` section, text2gears shall compile it from that section alone: the section is the Source's complete behavior — its acting item, prompt, and `Results:` contract — and the remaining definition text is relayed content, not behaviors to transcribe, so the composition below applies only to a Source without that section.
That section's blockquote is complete as authored: text2gears shall emit it verbatim and shall append no relay line to it — the `<definition>` placeholder is its only runtime value, and the undelivered-value rule above does not add `<boss-intent>` or any other placeholder to it.
Compose Captain-acting spec items for it: when a transformation request names the specification's source and target, Captain shall carry out the transformation as specified.
Prompts shall carry the specification's normative requirements as instructions to Captain — deduplicated, one point per line — without inventing roles, triggers, or requirements the specification does not state.

## Composition

Source snippets may overlap or duplicate.
When composing them into an action item, text2gears shall deduplicate identical prompt lines.
It shall not deduplicate across distinct authored fragments when doing so would erase a fragment boundary or change the Source-ordered prompt.

Each action item addresses one behavior and carries its full final prompt (the static part).
Duplication of prompt lines across action items is acceptable: a prompt is a payload delivered whole, and Source is what users maintain.

Test: a human shall be able to simulate a run by copying any single action item's prompt verbatim — no cross-item composition needed.

### Placeholders vs literals

Use `<placeholder>` for dynamic values in blockquoted prompts.
Everything else inside a blockquote is static text, not an example; examples belong in surrounding prose.

Markdown escaping is Source syntax, not content: extraction shall resolve escapes (e.g. `\<placeholder\>` becomes `<placeholder>`), so compiled artifacts carry plain text; in a [command](#script-behaviors) only a placeholder's escapes are Source syntax.

### Split by content discriminator

Partition action items by every variable that determines prompt content — including accumulated state when the trigger alone doesn't.

Conversely, do not split by trigger alone: where two or more triggers lead to one behavior whose prompt Source authors once, with the same acting clause and result contract — a nested call Source says a later path makes "with the same input as" an earlier path's, for instance — text2gears shall emit one action item whose one `When` clause lists the entry paths and shall state each path's continuation as a requirement item citing it.
An action item per trigger duplicates an identical prompt without a content difference.
Two behaviors that Source states separately, each with its own trigger and its own authored prompt fragment, are two action items even where the fragments are the same text: every authored fragment is carried at least as many times as Source authors it, and each behavior keeps the outcomes Source gives it.

### Prune dead disjuncts

Drop disjunctive branches incompatible with the rest of an item's condition or prompt.
Dead branches mislead readers and downstream phases.

## Compiled execution

This section governs compiled execution of this phase; the rules above remain the transformation's normative content for both execution paths.

Where the phase host supplies `<definition>` as the exact bytes of the definition file the request names, when a transformation request names a `text` Source (`.md`) and a `gears` Target (`.md`), Captain shall carry out the text-to-GEARS transformation as specified:

> Follow the definition relayed between the `--- DEFINITION ---` and `--- END DEFINITION ---` lines exactly, adding no rules of your own: read the named Source and write the named Target as the definition specifies.
> If the Source cannot be transformed under the definition, do not guess: leave the Target unwritten and report the concrete reason.
> --- DEFINITION ---
> \<definition\>
> --- END DEFINITION ---

Results:
- `compiled`: Captain wrote the named Target as the relayed definition specifies.
- `rejected`: Captain reported that the Source cannot be transformed under the relayed definition and left the Target unwritten.

## References

[1]: GEARS definition shipped by the installed `@sublang/spex` package: `@sublang/spex/scaffold/specs/meta.md` (English) and `@sublang/spex/scaffold/i18n/zh/specs/meta.md` (Chinese); canonical renditions [GEARS: AI-Ready Spec Syntax](https://sublang.ai/ref/gears-ai-ready-spec-syntax) (en) and [GEARS：面向 AI 的规约语法](https://sublang.ai/zh/ref/gears-ai-ready-spec-syntax) (zh)
