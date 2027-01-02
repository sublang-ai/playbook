<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# external-steps: A step's work done outside the host

## Intent

Let a host run a compiled playbook while each player step's work is done outside it, across host processes, with the workflow's own guards deciding what follows ([DR-129](../decisions/129-a-steps-work-may-be-done-outside-the-host.md)).

## External Behavior

### external-steps-1

When `callPlayer` resolves `{ status: 'deferred' }` with no other member for an exchange, the shared runtime shall hold that exchange open as a pending step at its working state instead of settling it [[call-continuation-6](call-continuation.md#call-continuation-6)]:

- it reads no reply, calls no judge, starts no further exchange and takes no error path;
- the exchange's start stays on record as saved before the call [[recovery-1](recovery.md#recovery-1)], and its start trace stays unpaired until the step ends;
- the pending step stops following the signal of the boundary that started it.

### external-steps-2

While every active working state's call is a pending step or has ended with an accepted result its parallel group still holds [[playbook-runtime-90](playbook-runtime.md#playbook-runtime-90)], at least one being a pending step, the runtime shall count the machine as quiescent, and a public boundary settling there shall resolve `{ outcome: 'step', steps }`:

- `steps` lists every pending step, in the order deferred, each as the description of [[external-steps-3](#external-steps-3)];
- that settlement takes the place of a suspended pending call in the settlement precedence [[playbook-runtime-13](playbook-runtime.md#playbook-runtime-13)];
- a Boss question pending beside the steps stays published as any pending question is [[playbook-runtime-88](playbook-runtime.md#playbook-runtime-88)].

### external-steps-3

When a step becomes pending, the runtime shall describe it as a `PlaybookPendingStep` fixed for as long as it is pending:

| Member | Content |
| --- | --- |
| `stepId` | A fresh UUID, never given to another step |
| `stateId`, `roleId` | The working state and the local role it calls |
| `prompt` | The complete prompt composed for a conversation that holds nothing earlier, with the run's Boss exchanges [[playbook-runtime-104](playbook-runtime.md#playbook-runtime-104)], whatever resume selection the call was offered |
| `outcomes` | One entry per guard key of the invocation's `result` map, in its order, as the host's judge is offered them [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)]; the runtime evaluates no guard to describe a step |

Each outcome entry shall carry `outcome`, its guard key, `meaning`, its description before the `Output shall include` clause verbatim, and `fields`, one entry per payload field its authority declares [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]: its `name`, `from: 'reply'` for a presentation-owned field and `from: 'fields'` for a semantic-owned one, and `guidance`, the placeholder or guidance the clause authors for it, where it authors any.

### external-steps-4

While steps are pending and no public boundary is active, `exportSnapshot` shall be at a safe capture point [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)] and shall carry them as `pendingSteps` and the unreleased parallel groups as `stepGroups`, and `restore` shall bring both back as they were:

- `pendingSteps` is a nonempty list omitted when there is none, in the order deferred, each entry holding the step's description as `step`, its call's identity and exchange count as `call`, the id and allowance of its start record as `stepRecord` where the host records steps, and its trace call and turn identity as `trace`;
- the invocation's start checkpoint, where the step has one [[recovery-1](recovery.md#recovery-1)], a parallel member having none, stays the snapshot's `recoveryCheckpoint`;
- `stepGroups` is a list omitted when empty, one entry per unreleased group of a parallel state [[playbook-runtime-90](playbook-runtime.md#playbook-runtime-90)] in the order entered: `members`, the working states that were entered together, so a region that resumed alone is a group of one whatever else is pending, and `held`, in acceptance order, the `{ stateId, result }` of each member whose call ended with an accepted result, by a submission or by the host's own player;
- `restore` re-creates each pending step and held result at its working state, its invocation keeping the input it was entered with whatever event entered it, without calling `callPlayer` or `callJudge`, saving another start or counting another exchange, so a later reply record, result record and trace finish pair with the original start, and each restored group releases its results as the group that was entered does;
- `restore` rejects a snapshot whose entries do not account for exactly its active working states, whose parallel member is in no group or in more than one, whose pending step names another role or other outcomes and field ownership than its invocation declares, whose held result is not an outcome its invocation's guards admit, or whose pending step has a start record while the session has no `recordStep` port;
- the control view carries the pending steps' descriptions as optional `pendingSteps`;
- `adopt` rejects a snapshot that carries `pendingSteps`.

### external-steps-5

When `submitStep({ stepId, outcome, reply, fields?, signal })` is called, the runtime shall check the submission in the order below before any save or effect, refuse it at the first failing check, and otherwise accept it:

| Check | Refusal code |
| --- | --- |
| `stepId` names a pending step | `unknown-step` |
| `reply` holds text after trimming | `blank-reply` |
| `outcome` is one of the step's described outcomes | `undeclared-outcome` |
| `fields`, omitted meaning none, is a plain object of own enumerable data properties a snapshot can carry as JSON, holding exactly the outcome's semantic-owned fields | `invalid-fields` |
| The invocation's guards, evaluated alone over the complete proposed output as for a judged reply [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)], select an arm marked with that outcome, or the outcome has no marked arm | `not-admitted`, or `guard-fault` where a guard throws |

- The proposed output is `{ guard: outcome }` with the submitted fields unchanged and every presentation-owned field taken from the trimmed `reply`; field ownership is checked as for a judged reply, while the value shapes recorded for the judge's contract are not applied, the guards alone judging the values.
- A refusal resolves the result the unchanged machine settles as, carrying `refusal: { code, detail, stepId }`, with no judge call and no correction.
- An acceptance saves the reply and then the result as for an exchange that returned `ok` [[recovery-1](recovery.md#recovery-1)], finishes the step's trace `ok`, clears the role's resume token as an `ok` result without a token does [[playbook-runtime-58](playbook-runtime.md#playbook-runtime-58)], and returns the output to the invocation, a parallel group releasing it once every member's call has ended [[playbook-runtime-90](playbook-runtime.md#playbook-runtime-90)].
- The boundary then drives the machine to its next settlement under `signal` and resolves that `PlaybookRunResult`.
- A boundary entered with an already-aborted signal changes nothing and reports `aborted`.
- Where an accepted result leaves a working state active with no running invocation and no pending step, the boundary rejects with a control error naming that state instead of waiting.

### external-steps-6

When `answerQuestion({ questionId, answer, signal })` is called, the runtime shall send the `BOSS_REPLY` of the pending question that `questionId` names, with `answer` verbatim, calling no judge, and resolve the `PlaybookRunResult` the machine then settles as:

- the reply records its Boss exchange and takes every other effect of a classified reply [[playbook-runtime-104](playbook-runtime.md#playbook-runtime-104)];
- an `answer` that is blank after trimming, a `questionId` no pending question carries, or a reply the machine's guard refuses, as for a classified reply [[playbook-runtime-2](playbook-runtime.md#playbook-runtime-2)], leaves every question standing, records no exchange, and resolves the result the unchanged machine settles as, carrying `refusal: { code, detail }` with code `blank-answer`, `unknown-question` or `not-admitted`;
- other steps may be pending meanwhile, each staying pending unless the machine then leaves its working state [[external-steps-7](#external-steps-7)];
- a boundary entered with an already-aborted signal changes nothing and reports `aborted`.

### external-steps-7

While a step is pending, the runtime shall keep it until its submission is accepted, and shall end it otherwise only as follows:

- when the machine leaves the step's working state without its accepted result, as when a sibling of its parallel group fails, the step is dropped, its trace finishing `aborted` and its exchange saved as aborted [[call-continuation-6](call-continuation.md#call-continuation-6)] before the boundary that left the state resolves, and a later submission naming it is refused as `unknown-step`;
- when the runtime is disposed, the step is dropped, its trace finishing `aborted` and nothing saved for it, the disposed runtime taking no further call;
- a failed `restore` finishes no trace and saves nothing for the step;
- a snapshot that holds a step that disposal or a failed `restore` dropped continues it in a runtime restored from it.

### external-steps-12

While a step is pending, when `handleBossInput` is called with nonblank text and a signal not already aborted, the runtime shall classify nothing, emit no trace, change nothing and resolve the `step` result carrying `refusal: { code: 'steps-pending', detail }`, a signal already aborted settling the turn `aborted` with its input traces as at any other time ([DR-036](../decisions/036-coherent-abort-settlement.md) §5).

## Verification

### external-steps-8

When an integration test runs the shipped REVIEW artifact on ports whose `callPlayer` always defers, exporting the snapshot after each boundary, parsing it from JSON and restoring it into a new runtime instance before the next, it shall assert:

- the first boundary resolves `step` with one step whose prompt and outcomes equal those an in-process run of the same artifact gives its player and its judge, each outcome's meaning and field guidance equal to the artifact's authored description, and no guard evaluated to describe it [[external-steps-1](#external-steps-1)] [[external-steps-2](#external-steps-2)] [[external-steps-3](#external-steps-3)];
- each restore calls no port, and the restored control view lists the same step [[external-steps-4](#external-steps-4)];
- submissions reach the same states, accepted-outcome records and terminal result as the in-process run given the same outcomes, with `callJudge` never called [[external-steps-5](#external-steps-5)];
- a runtime disposed with its step pending rejects every later `submitStep`, `answerQuestion` and `handleBossInput`, and the snapshot saved before the disposal continues the step in a new runtime to its terminal result [[external-steps-7](#external-steps-7)].

### external-steps-9

When an integration test submits to a pending step, it shall assert each case below on the machine named, the snapshot exported after each refusal equal to the one before it [[external-steps-5](#external-steps-5)]:

| Machine | Case |
| --- | --- |
| Shipped REVIEW | `unknown-step`, `blank-reply`, `undeclared-outcome` and `invalid-fields`, each on its own submission, then the right submission accepted, and that submission again refused as `unknown-step` |
| Shipped DEV | `not-admitted` for an outcome its guards admit only after a Boss reply, and the same outcome and reply accepted for the step that reply starts |
| Flat fixture machine | `invalid-fields` for a missing semantic-owned field, a value JSON cannot carry, a presentation-owned field stated beside it, an accessor, a symbol-keyed member, a non-enumerable member and a non-object, none of their code run |
| Flat fixture machine | A field named `__proto__` delivered as the value given |
| Flat fixture machine | A semantic-owned field given `null` accepted, and, where the save of that result fails, the exported snapshot restored and retried to the terminal result with no further player call |
| Flat fixture machine | `guard-fault` for an outcome whose guard throws by design, and another outcome accepted after it |
| Flat fixture machine | `not-admitted` for a field value its guard does not take |
| Flat fixture machine | An outcome its guards admit only within a limit still described past the limit [[external-steps-3](#external-steps-3)] and refused there as `not-admitted`, the step staying pending |
| Flat fixture machine | An accepted outcome that re-enters no invocation makes the boundary reject with a control error naming the state |
| Parallel fixture machine | The same control error naming the stranded region, its sibling submitted before it, after it, or pending in a group of its own |

### external-steps-10

When an integration test runs the shipped DECIDE artifact on deferring ports across restored runtime instances, it shall assert:

- the proposal boundary resolves two pending steps in one group, and the first accepted submission resolves `step` with the other alone while the machine stays in the group [[external-steps-2](#external-steps-2)] [[external-steps-5](#external-steps-5)];
- a snapshot taken between the two submissions restores the held result, and the second submission joins the group with both, also when the steps are submitted in the reverse of their start order, every start record and start trace pairing with its own reply, result and finish across the restore, and also where one member's own player returned an accepted result before the restore while its sibling stayed pending, and where two regions that resumed one after the other, each after its own Boss reply, are restored as two groups of one [[external-steps-4](#external-steps-4)];
- a submission whose outcome asks Boss leaves a pending question that `answerQuestion` answers without a judge call, the next prompt carrying the exchange, while a blank answer, an unknown question and, on a fixture machine whose reply guard rejects, a refused reply leave the pending questions and Boss exchanges unchanged [[external-steps-6](#external-steps-6)];
- nonblank `handleBossInput` text while a step is pending is refused unchanged with no trace, and settles `aborted` with its input traces where its signal is already aborted [[external-steps-12](#external-steps-12)];
- a step dropped by its sibling's failure has its aborted exchange saved before the boundary resolves, also on a restored runtime and while that save is delayed, its late submission refused as `unknown-step`, and disposing the runtime finishes each pending step's trace `aborted` and saves nothing [[external-steps-7](#external-steps-7)].

### external-steps-13

When an integration test restores a snapshot of a parallel fixture machine, it shall assert that the snapshot as saved restores and takes its submissions to the terminal result where both members are pending, where one is pending and one held, and where one is pending in an invocation a Boss reply entered, whose input relays the answer from that event, that a snapshot of the first, unchanged and holding its steps' start records, is rejected with no port called by a session without `recordStep`, and that each change below to a snapshot of the first two makes `restore` reject with no port called [[external-steps-4](#external-steps-4)]:

| Change to the saved snapshot |
| --- |
| An active member dropped with its invocation |
| An outcome added to a step's description |
| A described field given the other owner |
| A held result with an undeclared outcome, a missing field or an undeclared field |
| A held result of a declared outcome in its declared shape that its invocation's guard refuses |

### external-steps-11

When an integration test runs the shipped CODE artifact with its nested REVIEW child on deferring ports, it shall assert that the child's `step` settlement suspends the parent's call, and that the child's accepted submissions and terminal result resume the parent through `resumePlaybookCall` to the same parent state as an in-process run [[external-steps-2](#external-steps-2)] [[external-steps-5](#external-steps-5)].
