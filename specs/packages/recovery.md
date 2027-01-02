<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# recovery: Prepare and resume interrupted work

## Intent

Save work before execution, restore interrupted runs without repeating work, and let Boss choose a bounded preparation or continuation ([DR-069](../decisions/069-captain-prepares-step-recovery.md)).

## External Behavior

### recovery-1

Before starting a player, direct-Captain or script invocation, the shared runtime shall capture a detached checkpoint containing its source state, complete composed prompt or command, and persisted invocation machine including accepted Boss input.
The runtime's `PlaybookStepRecord` shall contain `id`, `kind:'player'|'captain'|'script'`, `stateId`, optional JSON `result` and, for a player step, the `exchange` it starts [[call-continuation-16](call-continuation.md#call-continuation-16)] and optional string `reply`, beside which the optional nonempty `backgroundTasks` holds the work the player's runtime reported that the exchange left running [[call-continuation-19](call-continuation.md#call-continuation-19)], absent where it reported none.
The optional `recordStep(step, position?)` port shall receive a fresh UUID start and a runtime-owned restorable failed position before execution, then the same start with its JSON actor result before the next transition.
When an exchange returns `ok`, the port shall receive that exchange's start with `reply`, the exact text returned or an empty string where it returned none, and any `backgroundTasks`, before the runtime reads the reply for an outcome, for a member of a parallel group as for any player, when that member's reply returns; every later record of the step shall carry both unchanged.
A failed start save shall start no work; a failed reply save shall fail the invocation with the reply unjudged; a failed result save shall stop further work while retaining the known output for drained settlement.
A runtime that no shared factory constructs supplies neither position nor reply, so a loss of its process ends as a lost position [[recovery-27](#recovery-27)].
While failed, waiting for Boss or holding a pending step [[external-steps-4](external-steps.md#external-steps-4)], the runtime shall export its checkpoint as optional `recoveryCheckpoint` and restore without execution [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)].
A non-JSON context or invocation inside a parallel region shall remain executable with an explicit unavailable position; no single-invocation checkpoint shall be invented for a group.
After a parallel group joins, ordinary sequential invocations shall capture checkpoints under the same rule.
The checkpoint shall be replaced by the next invocation and omitted in other states.
When the invocation's output returns to the machine — a fresh actor result, with or without a step record, or a consumed saved result — the runtime shall retain the start checkpoint without its result and with `delivered: true`, preserved through export and restore, so a later authored failure or question keeps its ordinary controls while that output is never offered for assessment again [[recovery-10](#recovery-10)].
Before each exchange of a player invocation's call starts, the runtime shall retain the start checkpoint with `call` naming that call's stable UUID and the count of its exchanges started, that exchange included [[call-continuation-16](call-continuation.md#call-continuation-16)], preserved through export and restore and carried into the checkpoint the retry that continues the call captures.
When an exchange returns `ok`, the runtime shall keep its reply on the start checkpoint as `reply`, with any `backgroundTasks` beside it, with or without the port and whatever becomes of its save, preserved through export and restore, until a result is accepted from it, a retry continues the call, its next exchange starts or the call ends; what is kept is thus always of the call's latest exchange.
Only the internal step-start capture shall synthesize an interrupted position; public `exportSnapshot({child?})` shall export the actual position.

### recovery-2

When validating a checkpoint, the runtime shall require nonempty strings `stateId` and `prompt` and a JSON `machine` active at that source state; optional members shall be UUID `id`, JSON `result`, `delivered` accepting only literal `true`, string `reply` only beside a `call` and beside neither `result` nor `delivered`, `backgroundTasks` of the player result's form [[call-continuation-19](call-continuation.md#call-continuation-19)] only beside a `reply`, and for a player invocation `call:{operationId,exchanges}`, the stable UUID of its call and the count of that call's exchanges started, at least one [[call-continuation-16](call-continuation.md#call-continuation-16)], each carried into the frozen checkpoint.
A player checkpoint without `call` shall mean that no exchange of the step started.
The runtime shall recognize a saved player invocation when `machine.children` has exactly one child and that child's `src` is `'player'`.
Restoration shall require exactly one current player, direct-Captain or script invocation with the declared actor and matching `input.stateId`.
A saved result shall name a declared guard and supply its required fields; a script result shall contain exactly `guard` and nonnegative integer `exitStatus` consistent with its declared exit mapping, and `stdout` exactly where its invocation keeps the standard output, as a string that a live step could have kept: at most 16384 bytes of UTF-8 text with no lone surrogate and no NUL [[playbook-runtime-116](playbook-runtime.md#playbook-runtime-116)].
Invalid checkpoints shall reject before execution.

### recovery-3

While failed, the runtime shall advertise a retry exactly where it holds a valid checkpoint and the checkpointed step publishes a description, whatever the failed attempt did, since what goes on without Boss is decided by [[recovery-33](#recovery-33)] alone ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

- The action shall be `retry:<ENTRY_EVENT>` when the entry targets that step, otherwise `retry:step`, labelled `Continue from saved result: <description>` where the checkpoint holds a result, `Retry in a new conversation with the step's whole instruction: <description>` where a player step's call already had an exchange and its role holds no conversation, and `Retry: <description>` otherwise.
- Applying it shall rebuild only that invocation, preserving session identity, counters, player continuity, original input and completed predecessor work.
- A saved result shall be delivered without repeating the work, only after any required guard check [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
- A player step whose call started no exchange, or ended with a result that the machine received, shall start a fresh call with the original step prompt and no follow-up, and any other shall continue the same call at its next exchange [[call-continuation-15](call-continuation.md#call-continuation-15)].
- Boss's words routed to a call parked open are that call's next exchange [[call-continuation-11](call-continuation.md#call-continuation-11)].
- Without a checkpoint, as after a failed nested call, the runtime shall advertise no retry and shall not fall back to restarting the playbook.

### recovery-5

While a leaf has an invocation checkpoint and either a pending Boss question or a ready step retry or saved-reply assessment, its control view shall offer `recovery` containing the captured `prompt`, optional source-state `description`, optional JSON `evidence` containing the step's declared result choices and the checkpoint's saved reply [[recovery-1](#recovery-1)], and a runtime-owned `continuation` of exactly `{kind:'reply'}` or `{kind:'runtime',actionId}`.

### recovery-6

When the default Captain selects preparation under [[captain-playbook-4](captain-playbook.md#captain-playbook-4)], its selection shall be the payload-free `{action:'recover'}` through the ordinary controller port [[captain-playbook-9](captain-playbook.md#captain-playbook-9)].
An ordinary answer shall select `deliver`; a requested advertised retry needing no preparation shall select `runtime`; a request to repair prerequisites and continue shall select `recover` only when preparation is available.

### recovery-7

Where the host supplies cancellation of admitted calls, when executing `recover`, the shell shall make exactly one fresh, hidden Captain preparation call on its existing serialized queue, using configured permissions and tools, the exact current Boss text, the offered step prompt, pending question, and structured failure, with the run's outline, record, and earlier diagnoses where the host supplies that record [[troubleshooting-14](troubleshooting.md#troubleshooting-14)]:

- inspect and repair only prerequisites necessary for that continuation;
- decide first whether every required Boss choice is already supplied; if any is missing, report blocked before tools, even when no preparation or repair is otherwise needed;
- preserve the files a waiting player left; report blocked when preparation requires changing them;
- preserve a recoverable copy before removing or replacing unexpected files;
- preserve Boss's work and constraints, and never discard existing work without explicit Boss authorization;
- establish that replay cannot duplicate an external effect before declaring ready;
- do not perform remaining specialist steps, invent outcomes, change session records, or choose another machine state;
- return exactly `{status:'ready'|'blocked',summary:<nonempty text>,followUp?:<nonempty text>}` describing the preparation or remaining blocker, with `followUp` only on `ready` where the continuation is the retry that continues a player step's call [[call-continuation-15](call-continuation.md#call-continuation-15)], never where it delivers Boss's answer or assesses a saved result: what it found that the player needs, written under the instruction of [[call-continuation-9](call-continuation.md#call-continuation-9)].

A host without cancellation shall not offer or start preparation.
The shell shall read the reply's one recoverable JSON object as the compiled Captain reads a decision [[captain-playbook-18](captain-playbook.md#captain-playbook-18)], so prose or a code fence around it is ignored, and shall treat a reply without one as a failed preparation.
The call shall use no durable Captain or player conversation token, publish no returned token, make no corrective or transport retry, and receive a cancellation signal with a 150-second preparation limit starting after the working stack is saved; expiry shall cancel and drain the host turn and its admitted calls, while removing the deadline before the subsequent specialist step.
A failed, aborted, malformed, or blocked result shall leave the leaf parked and attribute its outcome to recovery, preserving earlier action outcomes and accumulated counts [[playbook-captain-20](playbook-captain.md#playbook-captain-20)] [[playbook-captain-35](playbook-captain.md#playbook-captain-35)].

### recovery-8

After a successful preparation, the shell shall re-read the same leaf's recovery offer, and continue exactly once only if its continuation still matches: deliver the original Boss text for `reply`, or apply the currently advertised runtime action through its ordinary receipt path [[playbook-captain-8](playbook-captain.md#playbook-captain-8)], passing with it the preparation's `followUp` where it wrote one [[recovery-7](#recovery-7)].
The preparation and continuation shall settle as one `recover` turn through the durable uncertainty boundary [[playbook-cli-23](playbook-cli.md#playbook-cli-23)]; process loss shall require reporting before Boss chooses further work [[recovery-27](#recovery-27)].

### recovery-10

While the failed step's checkpoint holds a nonblank saved reply and neither a result nor `delivered` [[recovery-1](#recovery-1)], and the failure's cause is not `no-outcome`, the runtime shall advertise `retry:adjudication` as `Retry assessment of the saved result`, which the recovery offer [[recovery-5](#recovery-5)] shall name as its continuation in place of the call's next exchange, that exchange staying advertised:

- The action shall judge that reply as a live one is judged, given the work saved with it as left running [[call-continuation-8](call-continuation.md#call-continuation-8)], with its one correction [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)], against the machine as the checkpoint holds it, calling no player and counting no exchange.
- What this turn of Boss does not keep of the call shall be told the judge from the checkpoint, the step's instruction and how many exchanges are left out, alike in the process that saved the reply and after a restart [[call-continuation-8](call-continuation.md#call-continuation-8)].
- An accepted outcome shall be delivered to the checkpoint's invocation through ordinary reconstruction, and an accepted question asked of Boss.
- A reading that is no declared outcome shall park the call under `no-outcome` with that account and its continuation, start no exchange, and end this offer.
- A judging that fails shall leave the step parked under `judge-failed` with the offer standing, since a saved reply may always be judged again.

### recovery-14

When an operation of this turn returns `failed` or `quiescent`, the shell shall record that frame's stop and consume it before automatic preparation and continuation, at most twice per turn, only where the stopped step may go on without Boss [[recovery-33](#recovery-33)] and, for a player's open call, within that call's allowance [[call-continuation-13](call-continuation.md#call-continuation-13)].
The operations are input delivery, return to a parent, and an accepted runtime action's recorded `run` result, including a failed receipt with that result; a thrown operation without a result authorizes no automatic recovery.
A resumed or adopted old stop, refused input, refused or blocked preparation, cancellation, unavailable offer, or unsuccessful continuation shall trigger no further automatic recovery; a conversation-only request or explicit stop shall trigger none.
For a pending question, the host shall first make one fresh tool-free check on the same serialized Captain queue, without a step record, using the hidden-control envelope of [[playbook-captain-31](playbook-captain.md#playbook-captain-31)].
The root frame shall retain its exact handed-off request as optional nonempty `request`, through capture, restore and adoption; the root shall also retain optional `inputs`, an array of nonempty exact texts subsequently delivered to this engagement, while a child shall carry neither member; older snapshots omitting them remain valid.
The check shall receive only that request as `{label:"Current engagement request",instruction:<exact request>}`, or an empty list when no request was saved or that exact request has already been delivered again.
Later delivered Boss input and the current turn instruction, excluding the entire turn that started that task even after automatic preparation, shall be provided as context that cannot be selected; when any bears on the question, the check shall return null rather than override it with the original request.
It shall return exactly `{instructionIndex:null}` for missing input, or `{instructionIndex:N}` selecting an in-range integer index, read as the reply's one recoverable JSON object; an absent, out-of-range, malformed, or failed selection shall preserve the original question and outcome without claiming blocked preparation.
A previous answer or another engagement's task shall not be a candidate.
A selected instruction shall be delivered exactly; the live outcome and Captain's closing reply shall record the asker, question and instruction reused, and record the selected questions and exact instruction before delivery; interrupted reporting derives those facts [[recovery-18](#recovery-18)].
A selected existing instruction may be delivered once under the same continuation checks [[recovery-8](#recovery-8)]; a missing product decision, new authority, or contradictory or missing workflow transition shall be explained to Boss without inventing an answer, transition, or completion.

### recovery-33

When a step has stopped, one rule over its exported position shall decide whether it goes on without Boss, for the runtime's `apply` under `automatic` [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)] and for the shell before it prepares, checks a question or continues ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)), by the first row that applies:

| The stopped step | Goes on without Boss |
| --- | --- |
| Has the assessment of its saved reply as its continuation [[recovery-10](#recovery-10)] | Yes |
| Waits on a question | Only where every asker is a role whose conversation is held |
| Has no checkpoint | No |
| Has an accepted result not yet delivered [[recovery-1](#recovery-1)] | Yes, with that result |
| Is a script step or a step the Captain performs itself | No |
| Delivered its result before the run failed | No |
| Has started no exchange | Yes |
| Has an exchange with no saved reply, or a role that holds no conversation | No |
| Gave a reply that no declared outcome can fit [[call-continuation-6](call-continuation.md#call-continuation-6)] | No |
| Gave any other saved reply | Yes, in the same conversation |

- Where it does not go on, no Captain preparation, question check or step starts, and the run stays stopped with its controls for Boss.
- Where a question stops for Boss because the conversation of a role that asked it is not held, the closing reply shall say that his answer begins a new conversation with the step's whole instruction.
- Boss's own words, and an action he or a host selects, are no continuation without Boss.

### recovery-16

When an unexpected child-runtime exception or cancellation after the runtime accepts its initial request leaves an exportable parked leaf, the host shall preserve that leaf and its suspended parents for a later valid reply or recovery instead of treating the exception as an authored completed child result; initialization, visibility and pre-acceptance failures shall retain ordinary child disposal [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)].

### recovery-29

When a runtime calls `handleBossInput.onAccepted` [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)], the shell shall record the frame's start, its delivery facts and the root's delivered `inputs` [[recovery-14](#recovery-14)] at that callback and shall pause parent cancellation only for a child that accepted:

- the shared runtime calls it for ordinary input, for answers and for words routed to a parked call;
- for a runtime that does not call it, an outcome other than `no-action` or `aborted` counts as acceptance.

### recovery-18

Before external work, a durable host shall atomically save the uncertain attempt's progress as `{snapshot,steps,positionStepId}` ([DR-073](../decisions/073-durable-step-progress.md)):

- `snapshot` is the runtime-owned full working stack, or `null` when a frame cannot represent its position; the shell joins parent/child identities without interpreting machine context;
- the snapshot retains the preceding settled Captain, journal and sequences, the player ledger, issued identities, and accepted runtime input;
- `positionStepId` names the new unfinished step saved with a non-null snapshot, or is null for every other snapshot write; result-only writes preserve it; older omission means null, and a non-null value must name an existing step;
- `steps` contains unique UUID starts with exactly `id`, `kind:'player'|'captain'|'script'|'preparation'|'investigation'|'completion'|'answer'`, `stateId`, `runtimeSessionId`, `playbookId`, and optional JSON `result`, `exchange:{operationId,ordinal,allowance}`, string `reply`, `backgroundTasks`, and host-owned `workerEvidence:{playerId}`; external work requires a start before its result, identities never change, and an acknowledged result is immutable;
- a `reply` appears only on a step that carries `exchange`, is added once to its saved start in a write of its own before any result, is never replaced or removed, and is nonblank where a result with a `guard` was accepted from it; `workerEvidence`, naming the configured player that returned it, and any `backgroundTasks` are saved with it and become immutable with it;
- a `player` start for an exchange of a call [[call-continuation-16](call-continuation.md#call-continuation-16)] carries `exchange`, naming the call's stable operation UUID, the exchange's one-based place in it, and whether it spent the turn's allowance; an `investigation` start names the root of the run it reaches and that run's current or final state, and its result holds the diagnosis or the failure [[troubleshooting-9](troubleshooting.md#troubleshooting-9)];
- `completion` stores the final root state, optional authored description and terminal outcome, and the runtime's retention decision (`clear` or `keep`, with older omission meaning `clear`); `answer` stores the pending asker/question objects and exact selected instruction; these known facts are written once with their results;
- preparation saves its parked position before tools; a runtime outside the shared factory saves no reply and no position: the shell records its calls' starts and returned status, and a crash there leaves the stopping point unsaved;
- a reply or result save does not move the saved position; after work drains, an optional save advances to the actual stopped stack or completed root without changing the action result on failure;
- progress changes no durable retained generations; a progress write applies only already-decided retention updates — pending updates and decided root clears, never a capture of the live root — to the in-memory offer catalog, and settlement alone captures the live root; the record remains token-free [[session-storage-7](session-storage.md#session-storage-7)]; all lease writes serialize;
- required save failure stops further work; atomic write loss preserves either the previous complete record or the next complete record;
- the shared exported `isUncertainTurnDiscardable(record)` shall allow an uncertain turn only with no recorded step, which proves that no work began because every start is saved before its work; store discard, CLI/SDK guidance and no-work restoration shall use it; retry never chooses discard automatically, and a stopped snapshot alone does not forbid discard.

The shell shall export `ProgressChange` for `recordProgress`, containing optional `snapshot` and `step`, with the same shapes defined above; `abortPreparation(reason?)` shall cancel the active turn on a preparation deadline or required save failure.

The host shall store no continuation selection or copied report.

### recovery-20

When a turn throws or its signal is aborted while progress exists, including cancellation after reply emission followed by a normal shell return, after admitted calls drain the shared host shall settle its current exportable stack and acknowledged evidence before disposal, preserving completed results and preparation edits and allowing a new Boss instruction [[playbook-cli-23](playbook-cli.md#playbook-cli-23)].
Settlement failure shall preserve the original failure and attempt safe disposal, the record staying uncertain unless the store kept the complete settled one [[playbook-cli-23](playbook-cli.md#playbook-cli-23)]; process loss shall retain acknowledged progress [[recovery-18](#recovery-18)].

### recovery-21

When a stopped turn settles under [[recovery-20](#recovery-20)], the interactive pane shall remain open, headless failure shall explain that work is saved, and SDK disposal shall await settlement and its reporting.
The notice and callbacks shall identify only the current admitted attempt, never a prior settlement or a turn that was not admitted.

### recovery-22

When an application opens a controller with `mode:'recover'`, its asynchronous `recover()` shall restore and report the uncertain attempt without new input or execution [[recovery-27](#recovery-27)]; `recover(input)` for a settled pause shall require nonempty Boss text and route it through an ordinary Captain turn.
Busy or closing controllers shall reject with that state first.
A live controller newly left uncertain shall require disposal and explicit reopening with `mode:'recover'` before further input or recovery.

### recovery-27

When explicit uncertain retry opens an interrupted attempt, the shared host shall restore and report only, never automatically repeat work or run preparation ([DR-073](../decisions/073-durable-step-progress.md)):

- when the attempt meets the shared discard predicate [[recovery-18](#recovery-18)], restore the exact pre-turn stack and pending questions, explaining that the last message was not processed;
- otherwise restore a saved supported stack, attaching a completed result, or without one the step's saved reply with its `backgroundTasks` and, where that reply was read as no outcome, the reading's `no-outcome` cause and account as the stop's own [[call-continuation-7](call-continuation.md#call-continuation-7)], only for the checkpoint named by `positionStepId`, with matching step, runtime, playbook and source identity; every other frame keeps its position unchanged;
- absent a supported position, restore the Captain conversation in chat, keep every retained generation that no completion cleared, and state "The exact stopping point was not saved. Files are left as they are; no work was repeated.", naming no cause;
- derive retained-root clears only from completion records that decided `clear`, applying them only in the report settlement; an unfinished final state that decided `keep` preserves its preceding generation;
- admit the recorded attempt and report through the shell without a Captain decision, player, script or preparation call, and without writing progress; the Captain conversation shall catch up on its next ordinary turn;
- derive completed roots, unfinished calls, preparation and selected answers from the journal, stating of an exchange without a result whether its reply was saved, and stating of a selected answer that is the attempt's last step that it did not reach the player, and either that the question is pending again, where the restored position holds it, or that the restored run no longer holds its question, the published controls saying what Boss may do; preserve complete pending questions and validate no host-written evidence as model prose;
- record a truthful report outcome through the ordinary single-reply failure path;
- for a restored stop, project delivery [[delivered-runs-2](delivered-runs.md#delivered-runs-2)] from the restored position;
- lead with any resulting projection [[delivered-runs-3](delivered-runs.md#delivered-runs-3)], explain the restored position or its loss, and publish controls for the actual shell position [[playbook-captain-62](playbook-captain.md#playbook-captain-62)];
- require Boss to check outside actions and stop any surviving worker before repeating unfinished work;
- only a later explicit Boss input or action may continue; a second crash follows the same rule.

The shell shall export `InterruptedReport` for `selectInterruptedReport(input, report)`, containing `text` and optional `retentionUpdates`; the host selects it before admitting the exact recorded input.
A missing result shall mean unfinished work, never evidence that nothing was done or that a worker has stopped.

## Verification

### recovery-32

When integration tests reopen interrupted attempts, they shall verify the restored close control:

- With an engaged root parked on failure, and complete delivery proof, the report leads with restored proof before the failure and controls and advertises close as delivered, with no calls or work [[recovery-27](#recovery-27)].
- With partial or missing proof, or an engagement only waiting on a question, restore omits the control and reports any applicable stop evidence [[recovery-27](#recovery-27)].
- Lose the position of an attempt whose saved run holds a PR milestone. The report states the lost position without a delivery line or an offer to close, and the run remains offered at its last settled position [[recovery-27](#recovery-27)].

### recovery-19

When integration tests interrupt preparation, they shall reopen the store and report without rerunning tools, preserve the exact leaf and parents, refuse discard, strip provider hints, and block tools after a refused start save [[recovery-18](#recovery-18)] [[recovery-27](#recovery-27)].

### recovery-23

When integration tests cancel or fail a turn with saved progress, they shall verify drained settlement through CLI, interactive and SDK, including immediate disposal, completed results and retained-root changes surviving closing cancellation, cancellation after reply emission even when the shell returns normally, settlement failure preserving both errors, and no report of an earlier attempt [[recovery-20](#recovery-20)] [[recovery-21](#recovery-21)].

### recovery-24

When system tests kill real hosts during ordinary and nested player or script work, after a saved start, a saved reply and an accepted result, before and after atomic publication, during preparation, after completion, at a clearing completion's write after an answered question, before the first step from a pending question, after Captain selected an answer that reached no player, with and without the question in the restored position, in an adopted run included, and during a second recovery, they shall verify no calls on reopen or reporting, accepted input preservation, a report explaining acceptance without assuming player execution [[recovery-27](#recovery-27)], reuse of saved outputs without duplicated effects, no automatic recovery from an old stop [[recovery-14](#recovery-14)], reserved words in questions, completed-root reporting, configured command names, exact untrimmed answer and completion text in the saved records and the report, unchanged-attempt input acceptance, the exact consumed-result control list without saved-result assessment [[recovery-10](#recovery-10)], report loss at settlement, the clearing completion's retained generation absent after the report settlement, and byte-exact discard after give-up [[recovery-1](#recovery-1)] [[recovery-18](#recovery-18)] [[recovery-27](#recovery-27)].

### recovery-28

When system tests kill root and nested DECIDE runs during parallel proposals without a supported position, they shall verify untouched files, no stale runtime or player execution, the stated lost position and a continuing Captain conversation [[recovery-27](#recovery-27)].
When loss instead occurs in the sequential step after the join, they shall verify restoration of that step without repeating its proposals [[recovery-1](#recovery-1)] [[recovery-27](#recovery-27)].
When the position of an attempt that resumed or replaced a retained run is lost, they shall verify that run still offered at its last settled position [[recovery-27](#recovery-27)].

### recovery-25

When integration tests validate progress, they shall isolate controller, journal, identity, step kind, playbook id, completion and answer shape, position-step identity, a reply without its start, on a step without `exchange`, blank beside an accepted result, together with or after a result, replaced or removed, a worker reference naming no player of the playbook, and immutable-result checks with otherwise-valid snapshots, allow discard of an uncertain turn with no step and refuse it with one, and verify that failed optional stopped-position saves preserve the action result [[recovery-18](#recovery-18)].

### recovery-26

When integration tests use SDK recovery, they shall verify rejection of new input before uncertain recovery, ordinary routing of a settled pause's answer and a busy-controller rejection before uncertainty guidance and an explicit reopen instruction for any live controller newly left uncertain [[recovery-22](#recovery-22)].

### recovery-30

When the bounded policy model explores starts, results, positions, reporting and Boss choices, it shall reject each deliberate violation below, with the corresponding implementation covered by integration or system tests [[recovery-1](#recovery-1)] [[recovery-18](#recovery-18)] [[recovery-27](#recovery-27)]:

| Explored rule | Deliberate violation | Executable evidence |
| --- | --- | --- |
| Starts and results survive atomic loss; completed work makes durable progress | `never-save-result`, `skip-final-result` | `durable-progress.integration.test.ts`: player-before-change, script-before-rename, script-after-rename |
| Reporting writes no progress and starts no work | `report-writes-progress` | `durable-progress.integration.test.ts`: second-crash, lost-position-second-crash |
| Reopening restores the saved position or exits safely | `lose-base`, `wrong-position`, `stale-unsupported` | `durable-progress.integration.test.ts`: player-before-change, later-step; `captain-process-loss.integration.test.ts`: root and nested DECIDE |
| Boss chooses before a saved result is accepted or unfinished work repeats | `auto-accept`, `auto-retry` | `durable-progress.integration.test.ts`: player-result, preparation, second-crash |

The same-turn stop rule, input acceptance and consumed results lie outside the model and rest on the named integration tests: `durable-progress.integration.test.ts` cancelled-stop, old-stop, resume-stop and consumed-result; `captain-recovery-progress.integration.test.ts` answer-failure and child-cancel; `playbook-captain.test.ts` input-abort and input-abort-describe; and `role-runtime-transition.test.ts` 'traces a continued transition before the player and nested calls it causes'.

### recovery-31

When an integration test drives a live SDK session whose root's player asks a question the automatic check answers from the task, commits, and reaches an unfinished final state in the same turn, it shall verify that the settled record retains no generation for that root, that resuming that root in the same live session is rejected without adoption, and that an earlier dismissed generation of the same root is instead adopted and remains stored [[recovery-18](#recovery-18)].

### recovery-4

When integration tests fail a later invocation after an earlier one succeeds, they shall verify the following cases:

- A live and a JSON-round-tripped restored runtime advertise and retry only the failed invocation, with its original context where it calls no player and as the same call's next exchange where a player call already started an exchange [[recovery-1](#recovery-1)] [[recovery-3](#recovery-3)], the retry's label naming a new conversation exactly where that call's role holds none [[recovery-3](#recovery-3)]. Restore makes no calls [[recovery-1](#recovery-1)].
- Malformed or incompatible checkpoints fail before execution, including a `delivered` member other than literal `true`, a `reply` that is not a string or stands without a `call`, beside a result or beside `delivered`, a `call` without a UUID or a positive integer exchange count, a script result whose `exitStatus` is negative, one whose `stdout` is missing, not a string, past the bound, holding a lone surrogate or a NUL where its invocation keeps the standard output or present where it does not, and a direct-Captain result without its required field though its input carries `keepStdout` [[recovery-2](#recovery-2)].
- On restore and adoption, each checkpoint equals its saved value, one without `call` included [[recovery-2](#recovery-2)].

For a player step that failed before its first exchange, tests shall verify that the checkpoint without `call` survives restore and that a selected retry, live or restored, starts the first exchange of a fresh call with the original step prompt and no follow-up, without replaying the successful predecessor [[recovery-3](#recovery-3)].
Tests shall verify that a failed attempt of any step, its command or player having run, keeps its retry [[recovery-3](#recovery-3)].

### recovery-9

When integration tests recover an interrupted real leaf through the Captain session host, they shall verify that only an advertised offer exposes preparation context [[recovery-5](#recovery-5)], explicit repair intent selects recovery while ordinary answers retain exact delivery [[recovery-6](#recovery-6)], and one isolated preparation call repairs an actual prerequisite without changing routing-call permissions [[recovery-7](#recovery-7)].
The tests shall verify that model-selected ready preparation continues the same restored leaf once, its prompt requires missing Boss choices to block before tools, while blocked, malformed, aborted, and stale cases remain parked with a truthful settlement [[recovery-8](#recovery-8)].

### recovery-11

When integration tests drive a player step's judgment, they shall verify:

- Each reply reaches `recordStep` after its exchange's start and before its judge call, on the same step, and again unchanged with the result [[recovery-1](#recovery-1)].
- A failed reply save fails the step with no judge call, and the reply stays on the checkpoint [[recovery-1](#recovery-1)].
- With the reply saved, the judgment failed, the turn settled in the session store and the process replaced, the reopened session judges the reply on the checkpoint and completes the step with one player call in all [[recovery-1](#recovery-1)] [[recovery-10](#recovery-10)].
- With the process ended while the judge ran, the reopened session reports the saved reply without a call and judges it when Boss chooses to, with one player call in all [[recovery-18](#recovery-18)] [[recovery-27](#recovery-27)] [[recovery-10](#recovery-10)].
- Work reported left running is told to the live judge and, from the checkpoint and from the step alone, to the one that judges the saved reply, and a saved reply without it is judged without it [[recovery-1](#recovery-1)] [[recovery-10](#recovery-10)] [[recovery-27](#recovery-27)].
- The judge of a saved reply is given the same evidence, the step's instruction with it, in the process that saved the reply and in a restarted one [[recovery-10](#recovery-10)].
- With the reply absent no assessment is offered [[recovery-10](#recovery-10)].
- When a later exchange ends without a reply, the checkpoint and the recovery evidence hold no reply, while the earlier exchange's step keeps its own [[recovery-1](#recovery-1)] [[recovery-5](#recovery-5)].
- An assessment makes at most one correction, one that accepts a question leaves it pending and Boss's answer continues the same player conversation, one after unreadable judgments stays offered until a readable one completes the step, and one that reads no outcome is offered no more, also after a restart, the call's next exchange completing the step [[recovery-10](#recovery-10)].
- With a context-dependent guard, an assessment is admitted against the original invocation, and a saved player output is guard-checked before delivery, a refusal parking the step under `judge-failed` with no delivery and no player call [[recovery-10](#recovery-10)] [[recovery-3](#recovery-3)].
- A preparation's `followUp` is taken only where the continuation is the retry that continues a player step's call, and is refused on a script step's retry, with Boss's answer and with an assessment [[recovery-7](#recovery-7)].
- A live and a restored runtime, with and without a step record and after consuming a saved result, offer no assessment of an output the machine already received while preserving the checkpoint's `delivered` fact, and rerun no delivered step by themselves, Boss's retry of a delivered player step starting a fresh call [[recovery-10](#recovery-10)] [[recovery-1](#recovery-1)] [[recovery-33](#recovery-33)] [[recovery-3](#recovery-3)].

### recovery-15

When the real Captain host encounters an interrupted step or pending question, the integration suite shall verify bounded automatic repair, exact task-input reuse from the current root after restore or adoption, truthful automatic-answer reporting, rejected malformed, out-of-range and failed question checks, the two-attempt bound, no repeated automatic delivery of the root request, later Boss input as nonselectable context, quoted-question protection, empty candidates for old snapshots, invalid root and child request/input fields, exact action attribution, no recovery on chat or cancellation, no automatic preparation or player work after a cancelled stop, an old stop resumed in a later turn, or an adopted stop, and a specific blocked explanation for missing Boss input or an unavailable transition [[recovery-14](#recovery-14)]; preparation timeout shall leave the step paused without timing out later specialist work [[recovery-7](#recovery-7)].

### recovery-34

When integration tests stop a run at each row of [[recovery-33](#recovery-33)] and count the calls its players, judge, scripts and Captain receive, they shall verify:

- `apply` under `automatic` is refused with no call where the row says no, and makes only that row's work where it says yes [[recovery-33](#recovery-33)].
- In a live turn of the real shell, an exchange that fails, a conversation refused, also under Boss's own retry, a reply without a token, a failed script and a failed or empty step of the Captain's own each stop with no preparation and no second call, a question whose asker holds no conversation is relayed with the statement that its answer begins a new one, while a judged reply that is not yet an outcome is followed up in the same conversation [[recovery-33](#recovery-33)].
- With the host process killed after each of an exchange's start, its reply, its accepted result and a script's start, a reopened session makes no call until Boss chooses, and his choice makes only the row's work [[recovery-33](#recovery-33)].
- With the process killed after a reading of no outcome was saved, a reopened session holds that reading and its account, offers no assessment of the reply, and goes on with the call when Boss chooses [[recovery-27](#recovery-27)] [[recovery-10](#recovery-10)].

### recovery-17

When a nested runtime throws while preserving an exportable parked state, the integration suite shall verify that its caller remains suspended and the same leaf can continue after repair, while an ordinary pre-acceptance error disposes even an otherwise exportable child [[recovery-16](#recovery-16)].
The suite shall verify that cancellation before the child accepts its initial input disposes the child, while cancellation during a shared-runtime child's initial and later real player calls preserves that child under its suspended parent with an available recovery action [[recovery-16](#recovery-16)].
Cancelling the real DECIDE runtime's first proposal call after it accepted the input shall preserve the child under its suspended parent and record delivery rather than refusal in the outcome facts [[recovery-16](#recovery-16)] [[recovery-29](#recovery-29)].
The suite shall verify that a shared-runtime answer to a pending question calls `onAccepted` exactly once, before its player call [[recovery-29](#recovery-29)].
