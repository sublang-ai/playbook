<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# recovery: Prepare and resume interrupted work

## Intent

Save work before execution, restore interrupted runs without repeating work, and let Boss choose a bounded preparation or continuation ([DR-069](../decisions/069-captain-prepares-step-recovery.md)).

## External Behavior

### recovery-1

Before starting a player, direct-Captain or script invocation, the shared runtime shall capture a detached checkpoint containing its source state, complete composed prompt or command, persisted invocation machine including accepted Boss input, and current effect-ledger boundary prefix.
The runtime's `PlaybookStepRecord` shall contain `id`, `kind:'player'|'captain'|'script'`, `stateId` and optional JSON `result`.
The optional `recordStep(step, position?)` port shall receive a fresh UUID start and a runtime-owned restorable failed position before execution, then the same start with its JSON actor result before the next transition.
A failed start save shall start no work; a failed result save shall stop further work while retaining the known output for drained settlement.
While failed or waiting for Boss, the runtime shall export its checkpoint as optional `recoveryCheckpoint` and restore without execution [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)].
A non-JSON context or invocation inside a parallel region shall remain executable with an explicit unavailable position; no single-invocation checkpoint shall be invented for a group.
After a parallel group joins, ordinary sequential invocations shall capture checkpoints under the same rule.
The checkpoint shall be replaced by the next invocation and omitted in other states.
When the invocation's output returns to the machine — a fresh actor result, with or without a step record, or a consumed saved result — the runtime shall retain the start checkpoint without its result and with `delivered: true`, preserved through export and restore, so a later authored failure or question keeps its ordinary controls while that output is never offered for assessment again [[recovery-10](#recovery-10)].
Before each exchange of a player invocation's call starts, the runtime shall retain the start checkpoint with `call` naming that call's stable UUID and the count of its exchanges started [[call-continuation-16](call-continuation.md#call-continuation-16)], and as optional `held` the cause under which the check before its next exchange holds it [[call-continuation-3](call-continuation.md#call-continuation-3)], preserved through export and restore and carried into the checkpoint the retry that continues the call captures.
Only the internal step-start capture shall synthesize an interrupted position; public `exportSnapshot({child?})` shall export the actual position.

### recovery-2

When validating a checkpoint, the runtime shall require `stateId`, `prompt`, `machine`, and `boundaryPrefix`, with nonempty strings, a JSON machine active at that source state, and a nonnegative prefix not exceeding the ledger; optional members shall be UUID `id`, JSON `result`, `delivered` accepting only literal `true`, and for a player invocation `call:{operationId,exchanges}`, the stable UUID of its call, which is the `operationId` of any logical operation the call is bound to [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)], and the count of that call's exchanges started, zero until its host admits the first [[call-continuation-16](call-continuation.md#call-continuation-16)], each carried into the frozen checkpoint.
A player checkpoint saved without `call` shall remain valid.
The host and runtime shall recognize a saved player invocation when `machine.children` has exactly one child and that child's `src` is `'player'`.
Restoration shall require exactly one current player, direct-Captain or script invocation with the declared actor and matching `input.stateId`.
A saved result shall name a declared guard and supply its required fields; a script result shall contain exactly `guard` and integer `exitStatus` consistent with its declared exit mapping.
Invalid checkpoints shall reject before execution.

When restoring or adopting a player checkpoint saved without `call`, the runtime shall fill only the absent `call` from the invocation and the admitted ledger, retaining the filled `call` through export and restore [[recovery-1](#recovery-1)] ([DR-114](../decisions/114-a-call-continues-until-its-step-has-an-outcome.md)):

- Use the current ledger after the equality check on restore [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)] or the extension and ownership checks on adoption [[playbook-runtime-75](playbook-runtime.md#playbook-runtime-75)].
- Examine boundaries in ledger order after `boundaryPrefix`, starting with the last boundary of that prefix if it is the final boundary of a logical operation without `logicalReceipt`. Require the checkpoint's source state, the same playbook and either the frame's runtime session or its retained effect source [[playbook-runtime-75](playbook-runtime.md#playbook-runtime-75)].
- For the first such boundary naming a logical operation without `logicalReceipt` [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], take that operation's `operationId` and set `exchanges` to the length of its complete `boundaryIds` list.
- Otherwise set `exchanges` to one and `operationId` to the lowercase UUIDv5 [[1]] in namespace `3ee0269a-caa8-4854-b4fb-aa9ec0b01c49` whose name is the UTF-8 encoding of `JSON.stringify([sessionId, stateId, boundaryPrefix, id ?? null])`. Use the frame's `sessionId` on restore and the adoption context's `sourceSessionId` on adoption [[playbook-runtime-65](playbook-runtime.md#playbook-runtime-65)], with the checkpoint's `stateId`, `boundaryPrefix` and optional step `id`.

### recovery-3

While failed behind no unresolved-effect fence, the runtime shall advertise retry only with a valid checkpoint when the step calls no player and every later boundary belongs to that runtime and is unchanged, when a saved result exists and every later boundary belongs to that runtime and source state, when a player step was interrupted at its recorded zero-exchange position including repository-entry failure [[playbook-runtime-9](playbook-runtime.md#playbook-runtime-9)], or, whatever its later boundaries show, when a player step's call started an exchange and has stopped or is parked open.
When retrying a player step without a saved result, the runtime shall return only to that checkpointed invocation, preserving completed predecessor work, and either start a fresh call with the original step prompt and no continuation follow-up where zero exchanges started [[call-continuation-16](call-continuation.md#call-continuation-16)] or continue the same call at its next exchange [[call-continuation-15](call-continuation.md#call-continuation-15)].
It shall advertise none while the ledger still binds a pending question to an operation of that runtime's boundaries, its source's included: the answer that question awaits reached no player, and a retry would call the player afresh without it.
The action shall retain `retry:<ENTRY_EVENT>` when the entry targets that source, otherwise use `retry:step`, and label the source description, explicitly naming a saved result when present.
Applying it to a step that calls no player, or to a saved result, shall rebuild only that invocation, preserving session identity, counters, player continuity, original input and completed predecessor context, consuming a saved output without repeating work [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)] only after any required guard check [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
New Boss text that enters work shall use the full causal-attempt checks for live failures [[playbook-runtime-71](playbook-runtime.md#playbook-runtime-71)], not the narrower invocation-retry suffix, while Boss's words routed to a call parked open are that call's next exchange [[call-continuation-11](call-continuation.md#call-continuation-11)].
Step-start capture shall retain that attempt’s boundary prefix; restoration shall derive its single attempt identity from the current ledger, leaving mixed or unknown ownership unable to accept a new entry.
A missing or unsafe checkpoint, including an old failed snapshot or a failed nested call, shall authorize no retry; the runtime shall not fall back to restarting the playbook.

### recovery-5

While a leaf has an invocation checkpoint and either a pending Boss question or a ready step retry, verified-restoration retry, or saved-result assessment, its control view shall offer `recovery` containing the captured `prompt`, optional source-state `description`, optional `preparation` text stating the conditions the runtime will verify, optional JSON `evidence` containing saved player text, declared result choices and repository receipts, and a runtime-owned `continuation` of exactly `{kind:'reply'}` or `{kind:'runtime',actionId}`.

### recovery-6

When the default Captain selects preparation under [[captain-playbook-4](captain-playbook.md#captain-playbook-4)], its selection shall be the payload-free `{action:'recover'}` through the ordinary controller port [[captain-playbook-9](captain-playbook.md#captain-playbook-9)].
An ordinary answer shall select `deliver`; a requested advertised retry needing no preparation shall select `runtime`; a request to repair prerequisites and continue shall select `recover` only when preparation is available.

### recovery-7

Where the host supplies cancellation of admitted calls, when executing `recover`, the shell shall hold the worktree's exclusive claim and, unless the open call's check before a preparation refuses it [[call-continuation-4](call-continuation.md#call-continuation-4)], make exactly one fresh, hidden Captain preparation call on its existing serialized queue, using configured permissions and tools, the exact current Boss text, the offered step prompt, pending question, and structured failure, with the run's outline, record, and earlier diagnoses where the host supplies that record [[troubleshooting-14](troubleshooting.md#troubleshooting-14)]:

- inspect and repair only prerequisites necessary for that continuation;
- decide first whether every required Boss choice is already supplied; if any is missing, report blocked before tools, even when no preparation or repair is otherwise needed;
- preserve a waiting player's tracked and non-ignored repository checkpoint; report blocked when preparation requires changing it;
- preserve a recoverable copy before removing or replacing unexpected files;
- preserve Boss's work and constraints; do not discard changes or rewrite history without explicit Boss authorization;
- establish that replay cannot duplicate an external effect before declaring ready; repository receipts alone do not establish this;
- do not perform remaining specialist steps, invent outcomes, change session records or effect evidence, or choose another machine state;
- return exactly `{status:'ready'|'blocked',summary:<nonempty text>,followUp?:<nonempty text>}` describing the preparation or remaining blocker, with `followUp` only on `ready` where the continuation is the retry that continues a player step's call [[call-continuation-15](call-continuation.md#call-continuation-15)], never where it delivers Boss's answer or assesses a saved result: what it found that the player needs, written under the instruction of [[call-continuation-9](call-continuation.md#call-continuation-9)].

A host without cancellation shall not offer or start preparation.
The shell shall read the reply's one recoverable JSON object as the compiled Captain reads a decision [[captain-playbook-18](captain-playbook.md#captain-playbook-18)], so prose or a code fence around it is ignored, and shall treat a reply without one as a failed preparation.
The call shall use no durable Captain or player conversation token, publish no returned token, make no corrective or transport retry, and receive a cancellation signal with a 150-second preparation limit starting after the working stack is saved; expiry shall cancel and drain the host turn and its admitted calls, while removing the deadline before the subsequent specialist step.
A failed, aborted, malformed, or blocked result shall leave the leaf parked and attribute its outcome to recovery, preserving earlier action outcomes and accumulated counts [[playbook-captain-20](playbook-captain.md#playbook-captain-20)] [[playbook-captain-35](playbook-captain.md#playbook-captain-35)].
A preparation that the open call's check refuses shall make no Captain call, leave the call held [[call-continuation-3](call-continuation.md#call-continuation-3)], and attribute its outcome to recovery in the same way.

### recovery-8

After a successful preparation, the shell shall release its repository claim, re-read the same leaf's recovery offer, and continue exactly once only if its continuation still matches: deliver the original Boss text for `reply`, or apply the currently advertised runtime action through its ordinary receipt path [[playbook-captain-8](playbook-captain.md#playbook-captain-8)], passing with it the preparation's `followUp` where it wrote one [[recovery-7](#recovery-7)].
Preparation shall grant no bypass of unresolved-effect reconciliation [[playbook-runtime-79](playbook-runtime.md#playbook-runtime-79)].
The preparation and continuation shall settle as one `recover` turn through the durable uncertainty boundary [[playbook-cli-23](playbook-cli.md#playbook-cli-23)]; process loss shall require reporting before Boss chooses further work [[recovery-27](#recovery-27)].

### recovery-10

While the failed invocation checkpoint has no saved actor result, has not delivered its output [[recovery-1](#recovery-1)], and identifies exactly one owned boundary, that of its call's only exchange, whether standalone or bound to that call's logical operation [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)], with a complete single-commit receipt, saved nonempty player text, no spent correction budget, and either no semantic candidate or an already resolved one, the runtime shall advertise `retry:adjudication` as `Retry assessment of the saved result`, provided no other unresolved boundary or retained or deferred fence exists, the operation that boundary belongs to not counting as one; where it is advertised, the recovery offer [[recovery-5](#recovery-5)] shall name it as its continuation in place of the call's next exchange, which stays advertised where the call is parked open [[call-continuation-14](call-continuation.md#call-continuation-14)].
The action shall adjudicate the saved text once through the ordinary tool-free judge only when its semantic candidate is missing, require that candidate to reconcile as resolved against the existing receipt, which for a bound boundary is equally its operation's cumulative receipt [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)], and durably append every valid candidate without replacing physical evidence, including a candidate that remains unresolved.
For a newly assessed or retained candidate the runtime shall check the complete proposed result against the reconstructed invocation before treating it as resolved [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
When the guard refuses the candidate, the runtime shall keep the assessment parked under `judge-failed` [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] without completing the logical operation, delivering a result or starting a corrective call.
A candidate so resolved for a boundary bound to a logical operation shall complete that operation in the same acknowledged update, which writes its cumulative `logicalReceipt` and clears its bound group [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], so the next presented reply tells what of the step's commits and carried changes its exchanges did not prove [[playbook-captain-97](playbook-captain.md#playbook-captain-97)].
A reading that is no declared outcome shall replace the old failure explanation with its account, start no follow-up, leave its candidate unresolved and an open call parked with its continuation [[call-continuation-14](call-continuation.md#call-continuation-14)], and remove the saved-assessment retry; it shall authorize no invented transition [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)].
It shall then deliver the acknowledged result to the checkpoint's invocation through ordinary reconstruction, without calling the player or creating another physical boundary; a failed judgment shall leave the invocation parked, and restoration after acknowledgement shall consume the saved resolved candidate without another judge call.

### recovery-12

While a held call [[call-continuation-3](call-continuation.md#call-continuation-3)] of a step that may change nothing has one owned standalone read-only boundary that failed its repository check, with a complete receipt and unchanged HEAD, the runtime shall offer preparation to restore the repository and continue that call, provided repository observation and exclusive acquisition are available and no other unresolved, deferred, or retained work exists.
The action shall be `retry:restored-step`, labeled `Restore the repository and retry the read-only step`.
When that action runs, the runtime shall hold the repository claim, verify that the current observation equals exactly the call's last observation that passed the check, its baseline where none did, and append immutable optional `restored` evidence equal to that observation before the call's next exchange and recheck it under that exchange’s claim; a mismatch shall start no player and preserve the paused step.
The recheck shall be confined to that call; after a successful check, the call's next exchange shall tell the player that the repository was returned to that state.
The boundary's original receipt and semantic evidence shall remain unchanged; restoration shall exclude that boundary from unresolved-work blocking and authorize the call's next exchange only, never acceptance of its old result.
The effect-ledger validators shall reject restoration on a writable, cohort, deferred, incomplete, or commit-moving boundary, and reject replacement or removal of existing restoration evidence [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)].

### recovery-14

When an operation of this turn returns `failed` or `quiescent`, the shell shall record that frame's stop and consume it before automatic preparation and continuation, at most twice per turn and, for a player's open call, within that call's allowance and never where its exchange ended aborted or no declared outcome can fit [[call-continuation-13](call-continuation.md#call-continuation-13)].
The operations are input delivery, return to a parent, and an accepted runtime action's recorded `run` result, including a failed receipt with that result; a thrown operation without a result authorizes no automatic recovery.
A resumed or adopted old stop, refused input, refused or blocked preparation, cancellation, unavailable offer, or unsuccessful continuation shall trigger no further automatic recovery; a conversation-only request or explicit stop shall trigger none.
For a pending question, the host shall first make one fresh tool-free check on the same serialized Captain queue, without a repository claim or step record, using the hidden-control envelope of [[playbook-captain-31](playbook-captain.md#playbook-captain-31)].
The root frame shall retain its exact handed-off request as optional nonempty `request`, through capture, restore and adoption; the root shall also retain optional `inputs`, an array of nonempty exact texts subsequently delivered to this engagement, while a child shall carry neither member; older snapshots omitting them remain valid.
The check shall receive only that request as `{label:"Current engagement request",instruction:<exact request>}`, or an empty list when no request was saved or that exact request has already been delivered again.
Later delivered Boss input and the current turn instruction, excluding the entire turn that started that task even after automatic preparation, shall be provided as context that cannot be selected; when any bears on the question, the check shall return null rather than override it with the original request.
It shall return exactly `{instructionIndex:null}` for missing input, or `{instructionIndex:N}` selecting an in-range integer index, read as the reply's one recoverable JSON object; an absent, out-of-range, malformed, or failed selection shall preserve the original question and outcome without claiming blocked preparation.
A previous answer or another engagement's task shall not be a candidate.
A selected instruction shall be delivered exactly; the live outcome and Captain's closing reply shall record the asker, question and instruction reused, and record the selected questions and exact instruction before delivery; interrupted reporting derives those facts [[recovery-18](#recovery-18)].
A selected existing instruction may be delivered once under the same continuation checks [[recovery-8](#recovery-8)]; a missing product decision, new authority, or contradictory or missing workflow transition shall be explained to Boss without inventing an answer, transition, or completion.

### recovery-16

When an unexpected child-runtime exception or cancellation after the runtime accepts its initial request leaves an exportable parked leaf, the host shall preserve that leaf and its suspended parents for a later valid reply or recovery instead of treating the exception as an authored completed child result; initialization, visibility and pre-acceptance failures shall retain ordinary child disposal [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)].

### recovery-29

When a runtime calls `handleBossInput.onAccepted` [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)], the shell shall record the frame's start, its delivery facts and the root's delivered `inputs` [[recovery-14](#recovery-14)] at that callback and shall pause parent cancellation only for a child that accepted:

- the shared runtime calls it for ordinary and deferred answers, a bound deferred continuation included;
- for a runtime that does not call it, an outcome other than `no-action` or `aborted` counts as acceptance.

### recovery-18

Before external work, a durable host shall atomically save the uncertain attempt's progress as `{snapshot,steps,positionStepId,priorDelivery?,confirmedCompletionId?}` ([DR-073](../decisions/073-durable-step-progress.md)):

- `snapshot` is the runtime-owned full working stack, or `null` when a frame cannot represent its position; the shell joins parent/child identities without interpreting machine context;
- the snapshot retains the preceding settled Captain, journal and sequences, the current ledger, player ledger, issued identities, and accepted runtime input;
- `positionStepId` names the new unfinished step saved with a non-null snapshot, or is null for every other snapshot write; result-only writes preserve it; older omission means null, and a non-null value must name an existing step;
- when `snapshot` is null, optional `priorDelivery:{ownerSessionId,path}` identifies the working frame by UUID and a nonempty prefix of the pre-turn frames by ordered `{scopeId,relay?:true}` entries. Compare frame identities and scope UUIDs before admitting work. For a returned child, use the scopes confirmed at handoff while its caller remains in the same scope. End the path at the first unmatched frame or scope. Set `relay:true` only between included frames when the bound runtime identifies the exact saved suspended edge as a relay [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)]. Each position write replaces or clears `priorDelivery`. Result-only writes preserve it.
- optional `confirmedCompletionId` names the attempt's last step, the `completion` of its root, as the shell confirms it for a turn that requires success [[playbook-captain-106](playbook-captain.md#playbook-captain-106)] ([DR-129](../decisions/129-a-headless-turn-can-require-success.md)). That step's terminal outcome shall be of kind `success`, and the saved `snapshot` shall be a chat position with no frames and a null `positionStepId`. That position's issued identities shall include the root's, which shall be the root of the pre-turn frames or an identity that the pre-turn snapshot had not issued, and never the Captain's. The confirmation is a write of its own; a later write of a step, or of a position other than chat, removes it, a later chat position and a retry of the attempt keep it, and settlement and discard drop it with the progress. An attempt that does not require success holds no such member;
- `steps` contains unique UUID starts with exactly `id`, `kind:'player'|'captain'|'script'|'preparation'|'investigation'|'completion'|'answer'`, `stateId`, `runtimeSessionId`, `playbookId`, and optional JSON `result`, host-owned `workerEvidence:{boundaryId,playerId}`, and `exchange:{operationId,ordinal,allowance}`; the evidence reference may appear only with an accepted player result, shall name that step’s exact acknowledged producing boundary and configured player, and shall become immutable with the result; external work requires a start before its result, identities never change, and an acknowledged result is immutable;
- a `player` start for an exchange of a call [[call-continuation-16](call-continuation.md#call-continuation-16)] carries `exchange`, naming the call's stable operation UUID, the exchange's one-based place in it, and whether it spent the turn's allowance; an `investigation` start names the root of the run it reaches and that run's current or final state, and its result holds the diagnosis or the failure [[troubleshooting-9](troubleshooting.md#troubleshooting-9)];
- `completion` stores the final root state, optional authored description and terminal outcome, and the runtime's retention decision (`clear` or `keep`, with older omission meaning `clear`); `answer` stores the pending asker/question objects and exact selected instruction; these known facts are written once with their results;
- preparation saves its parked position before tools; custom runtime calls without a supplied position record starts and returned status with an unavailable position;
- a result save does not move the saved position; after work drains, an optional save advances to the actual stopped stack or completed root without changing the action result on failure;
- progress changes no durable retained generations, unresolved effects or reported evidence; a progress write applies only already-decided retention updates — pending updates and decided root clears, never a capture of the live root — to the in-memory offer catalog, and settlement alone captures the live root; the record remains token-free [[session-storage-7](session-storage.md#session-storage-7)]; all lease writes serialize;
- required save failure stops further work; atomic write loss preserves either the previous complete record or the next complete record;
- the shared exported `isUncertainTurnDiscardable(record)` shall allow an uncertain turn only with no abandonment, no recorded steps and a ledger equal to its pre-turn snapshot; store discard, CLI/SDK guidance and no-work restoration shall use it; retry never chooses discard automatically, and a stopped snapshot alone does not forbid discard.

The shell shall export `ProgressChange` for `recordProgress`, containing optional `snapshot`, `step`, `priorDelivery` and `confirmedCompletionId`, with the same shapes defined above; `abortPreparation(reason?)` shall cancel the active turn on a preparation deadline or required save failure.

The host shall store no continuation selection or copied report.

### recovery-20

When a turn throws or its signal is aborted while progress exists, including cancellation after reply emission followed by a normal shell return, after admitted calls drain the shared host shall settle its current exportable stack and acknowledged evidence before disposal, preserving completed results and preparation edits and allowing a new Boss instruction [[playbook-cli-23](playbook-cli.md#playbook-cli-23)].
A reply that the turn returned and this settlement withholds shall leave its facts unreported where the abort preceded the turn's settlement export [[playbook-captain-97](playbook-captain.md#playbook-captain-97)].
Settlement failure shall preserve the original failure and attempt safe disposal, the record staying uncertain unless the store kept the complete settled one [[playbook-cli-23](playbook-cli.md#playbook-cli-23)]; process loss shall retain acknowledged progress [[recovery-18](#recovery-18)].

### recovery-21

When a stopped turn settles under [[recovery-20](#recovery-20)], the interactive pane shall remain open, headless failure shall explain that work is saved, and SDK disposal shall await settlement and its reporting.
The notice and callbacks shall identify only the current admitted attempt, never a prior settlement or a turn that was not admitted.

### recovery-22

When an application opens a controller with `mode:'recover'`, its asynchronous `recover()` shall restore and report the uncertain attempt without new input or execution [[recovery-27](#recovery-27)]; `recover(input)` for a settled pause shall require nonempty Boss text and route it through an ordinary Captain turn.
Busy or closing controllers shall reject with that state first.
A live controller newly left uncertain shall require disposal and explicit reopening with `mode:'recover'` before further input or recovery.

### recovery-27

When explicit uncertain retry opens an interrupted attempt, the shared host shall restore and report only, never automatically repeat work or run preparation, even when receipts show no repository change ([DR-073](../decisions/073-durable-step-progress.md)):

- reconstruct incomplete receipts and require monotonic ledger evidence before restoration; a failed check retains uncertainty [[playbook-cli-23](playbook-cli.md#playbook-cli-23)];
- when the attempt meets the shared discard predicate [[recovery-18](#recovery-18)], restore the exact pre-turn stack and pending questions, explaining that the last message was not processed;
- otherwise restore a saved supported stack with the current ledger, attaching a completed result only for the checkpoint named by `positionStepId`, with matching step, runtime, playbook and source identity, and rebuilding the causal attempt for that checkpoint and for a frame whose saved attempt names none, as the position saved before an exchange's boundary does [[call-continuation-16](call-continuation.md#call-continuation-16)]; every other frame keeps its position unchanged;
- absent a supported position, restore Captain conversation in chat, preserve files and repository evidence, and clear only retained generations containing current or adopted-source identities owning the attempt's changed evidence or steps;
- derive retained-root clears from completion records that decided `clear` and from the lost-position owner rule above, applying them only in the report settlement; an unfinished final state that decided `keep` preserves its preceding generation;
- admit the recorded attempt and report through the shell without a Captain decision, player, script or preparation call, and without writing progress; the Captain conversation shall catch up on its next ordinary turn;
- report changed boundaries and logical operations in ledger order, counting logical chains once, through the bounded evidence projection [[playbook-captain-58](playbook-captain.md#playbook-captain-58)];
- derive completed roots, unfinished calls, preparation and selected answers from the journal, stating of a selected answer that is the attempt's last step while the ledger still binds the question under the session that owns its run's effects, an adopted run's source, that it did not reach the player, and either that the question is pending again, where the restored position holds it, or that the restored run no longer holds its question, the published controls saying what Boss may do, leaving commits and carried Boss edits to the lines the shell adds to the report [[playbook-captain-97](playbook-captain.md#playbook-captain-97)]; preserve complete pending questions and validate no host-written evidence as model prose;
- tell the shell, as evidence for the reporting turn's result [[playbook-captain-106](playbook-captain.md#playbook-captain-106)], that the interrupted run ended in success, only where the complete record that the store kept holds a valid `confirmedCompletionId` [[recovery-18](#recovery-18)], whatever its save returned. Without it nothing establishes how the attempt's action ended, whether its message was never processed, its run ended, or its run waits in the restored position, and the turn that reports it shall read as not succeeded;
- record a truthful report outcome through the ordinary single-reply failure path;
- for a restored stop, project delivery [[delivered-runs-2](delivered-runs.md#delivered-runs-2)] from the restored position. For a lost position, read the uncertain record's immutable pre-turn shell snapshot (`record.snapshot`) [[playbook-cli-23](playbook-cli.md#playbook-cli-23)] before replacing its frames with chat. Read the scope path in `priorDelivery` [[recovery-18](#recovery-18)] only when a non-investigation step or changed effect identifies its owner, including an adopted frame’s effect source. Use the saved frame records [[playbook-runtime-113](playbook-runtime.md#playbook-runtime-113)] and ledger, counting a child's milestones only across matching suspended calls whose bound artifacts declare relay [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)]. Omit evidence of uncertain ownership or from a superseded scope;
- lead with any resulting projection [[delivered-runs-3](delivered-runs.md#delivered-runs-3)], explain the restored position or, on loss, that proof extends only to the pre-turn snapshot and later delivery is unknown, and publish controls for the actual shell position [[playbook-captain-62](playbook-captain.md#playbook-captain-62)];
- if a new boundary in the interrupted attempt consumed the run's bound `deferred` question on the same logical operation [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)], check the recovered ledger even when the step has no `exchange` metadata [[recovery-18](#recovery-18)]. Where that operation lacks `logicalReceipt`, `checkpoint`, `pendingQuestion` and `playerContinuation` and has `checkpointRestorationEligible: false`, the shared host shall explain in plain language that it accepted the answer for delivery, the player may have acted, and unresolved effects prevent retry. Explain that reconciliation cannot restore the call and that Boss can select `Abandon unresolved workflow attempt` [[playbook-runtime-79](playbook-runtime.md#playbook-runtime-79)] to end the run [[playbook-captain-58](playbook-captain.md#playbook-captain-58)] and keep the files.
- require Boss to check outside actions and stop any surviving worker before repeating unfinished work;
- only a later explicit Boss input or action may continue; a second crash follows the same rule.

The shell shall export `InterruptedReport` for `selectInterruptedReport(input, report)`, containing `text`, ordered `effects`, optional `retentionUpdates` and `unresolvedEffects`, optional `attempt` of `succeeded` carrying the evidence above for the turn's result, and optional `delivery` carrying the lost position's projection [[delivered-runs-2](delivered-runs.md#delivered-runs-2)]; the host selects it before admitting the exact recorded input.
The shell shall take the whole report as it is at that selection, unaffected by later changes to the host's object or anything in it, and shall reject a selection before its initialization or restore has completed, the last read of the run record included, another `attempt` value, and `succeeded` while a run is engaged.
A missing result shall mean unfinished work, never evidence of no effect; a repository observation shall not prove that an outside action did not occur or that a worker has stopped.

## Verification

### recovery-32

When integration tests reopen interrupted attempts, they shall verify the restored close control:

- With an engaged root parked on failure, complete delivery proof, and no unresolved repository effects, the report leads with restored proof before the failure and controls and advertises close as delivered, with no calls or work [[recovery-27](#recovery-27)].
- With partial or missing proof, unresolved repository effects, or an engagement only waiting on a question, restore omits the control and reports any applicable stop evidence [[recovery-27](#recovery-27)].
- Lose the position of an attempt whose pre-turn stack proves a relayed PR milestone and an attributable commit. The journal and telemetry preserve that snapshot's projection after the frames are gone. The report leads with it, marks later delivery unknown and offers no close from chat. Repeat with a later unconfirmed merge claim, an unrelated pre-turn root and a superseded scope: the claim adds no milestone and neither unrelated nor superseded evidence enters the projection [[recovery-27](#recovery-27)].

### recovery-19

When integration tests interrupt preparation, they shall reopen the store and report without rerunning tools, preserve the exact leaf and parents, refuse discard, strip provider hints, and block tools after a refused start save [[recovery-18](#recovery-18)] [[recovery-27](#recovery-27)].

### recovery-23

When integration tests cancel or fail a turn with saved progress, they shall verify drained settlement through CLI, interactive and SDK, including immediate disposal, completed results and retained-root changes surviving closing cancellation, cancellation after reply emission even when the shell returns normally, whose settlement leaves the withheld reply's facts unreported where the abort preceded the turn's settlement export, settlement failure preserving both errors, and no report of an earlier attempt [[recovery-20](#recovery-20)] [[recovery-21](#recovery-21)].

### recovery-24

When system tests kill real hosts during ordinary and nested player or script work, before receipts, between a first exchange's boundary and its start record, before and after atomic publication, during preparation, after completion, at a clearing completion's write after an answered question, before the first step from a pending question, after a deferred question is consumed with no restorable checkpoint or final receipt, after Captain selected an answer that reached no player, with and without the question in the restored position and with no retry advertised over a repeated question still bound, in an adopted run included [[recovery-3](#recovery-3)], and during a second recovery, they shall verify no calls on reopen or reporting, accepted input preservation, a report explaining acceptance without assuming player execution, why that unresolved answer permits neither retry nor restoration through reconciliation, and how Boss can select `Abandon unresolved workflow attempt` to end the run and keep the files [[recovery-27](#recovery-27)], reuse of saved outputs without duplicated effects, no automatic recovery from an old stop [[recovery-14](#recovery-14)], reserved words in questions, completed-root reporting, configured command names, exact untrimmed answer and completion text in the saved records and the report, unchanged-attempt input acceptance, the exact consumed-result control list without saved-result assessment [[recovery-10](#recovery-10)], report loss at settlement, owned and adopted-source clears, the clearing completion's retained generation absent after the report settlement, byte-exact discard after give-up, and mandatory change reports [[recovery-1](#recovery-1)] [[recovery-18](#recovery-18)] [[recovery-27](#recovery-27)].

### recovery-28

When system tests kill root and nested DECIDE runs during parallel proposals without a supported position, they shall verify preserved commits and evidence, no stale runtime or player execution, and an explained safe exit to Captain [[recovery-27](#recovery-27)].
When a system test kills a host after a step's receipt proves a commit that carried a pre-existing file and before any reply, it shall verify that the retried report leads with the attributable commit as delivery status and states each new ledger fact once in the appended lines, with the commit and file absent from the intervening prose [[recovery-27](#recovery-27)].
When loss instead occurs in the sequential step after the join, they shall verify restoration of that step without repeating its proposals [[recovery-1](#recovery-1)] [[recovery-27](#recovery-27)].

### recovery-33

When integration tests reopen an interrupted attempt, or give the shell the report of one, they shall verify the evidence for the reporting turn's result [[recovery-27](#recovery-27)]:

| Attempt | Required observation |
| --- | --- |
| Under a required success, killed at the closing reply after its root ended at a terminal of kind `success`: one root, also killed between that reply and the settlement, one whose question was answered automatically, one whose confirmation was stored by a save that then rejected, a run that had waited, a clean switch, and a clean nested call | The progress holds `confirmedCompletionId`, naming that root's completion [[recovery-18](#recovery-18)], and the report carries `attempt: 'succeeded'` [[recovery-27](#recovery-27)] |
| The same root, killed between its completion and the confirmation, or whose confirmation could not be saved, or run without requiring success | No `confirmedCompletionId` [[recovery-18](#recovery-18)] and no `attempt` [[recovery-27](#recovery-27)] |
| The same root, killed at the closing reply after a failed close of the run it switched from, alone and with its question then answered automatically, after its nested child failed to close, returning at once and returning from a wait, after its caller rejected a child's delivery, and after its counts could not be stated | No `confirmedCompletionId` [[recovery-18](#recovery-18)] and no `attempt`, and the turn that reports it reads as not succeeded, as the live turn did [[recovery-27](#recovery-27)] |
| The same failed closes, and Boss input to a new and a waiting run, each rejecting with no value and with `false` | No `attempt`, and the turn that reports it reads as not succeeded [[recovery-27](#recovery-27)] |
| The same root, killed at the closing reply after the line for its child's return failed: with an error, within the call that started the child and after a wait, and with no value in both | `attempt: 'succeeded'` for the first alone, whose caller was given a failed call [[recovery-27](#recovery-27)] |
| A completion of kind `success` saved with a null position, and with a position that never issued its root | A confirmation is refused [[recovery-18](#recovery-18)], and the report restores without an `attempt` [[recovery-27](#recovery-27)] |
| A healthy waiting run, killed as it stopped and at the closing reply after a clean start, after a failed close of the run it switched from, after its counts could not be stated, and after its investigation failed, and one whose message was never processed | No `attempt`; the turn that reports it reads as not succeeded, and a turn of talk after that report reads as waiting [[recovery-27](#recovery-27)] |
| A report whose `attempt` or unresolved effects its host changes after selecting it, one with another `attempt` value, one claiming success while a run is engaged, and one selected before the shell is ready, during the last read of initialization and of restore too | The first keeps what was selected; the others are rejected [[recovery-27](#recovery-27)] |

### recovery-25

When integration tests validate progress, they shall isolate controller, journal, identity, current-ledger, monotonic extension, step kind, playbook id, completion and answer shape, position-step and confirmed-completion identity, a confirmation's kind, place, position and root and what a later write keeps of it, an earlier release's refusal of it, exact current-turn worker-evidence references, duplicate-reference rejection and immutable-result checks with otherwise-valid snapshots and verify that failed optional stopped-position saves preserve the action result [[recovery-18](#recovery-18)].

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

- A live and a JSON-round-tripped restored runtime advertise and retry only the failed invocation, with its original context where it calls no player and as the same call's next exchange where a player call already started an exchange [[recovery-1](#recovery-1)] [[recovery-3](#recovery-3)]. Restore makes no calls [[recovery-1](#recovery-1)].
- Malformed or incompatible checkpoints fail before execution, including a `delivered` member other than literal `true` and a `call` without a UUID or a nonnegative integer exchange count [[recovery-2](#recovery-2)].
- On restore and adoption, each checkpoint equals its saved value except for the addition of a missing `call` to a player checkpoint. An existing `call` is unchanged, and script and direct Captain checkpoints gain no member [[recovery-2](#recovery-2)].
- Where an owned boundary names an operation without `logicalReceipt`, a player checkpoint saved without `call` restores with that operation's UUID and boundary count, two after a question answered once [[recovery-2](#recovery-2)].
- Without such a boundary, independent restores of the original checkpoint, adoption into a fresh session with the same ledger, and a further export and restore yield the same UUID derived from the source frame's session id and one exchange, both with and without a step id [[recovery-2](#recovery-2)].

With repository entry stopped before the first exchange, tests shall verify that the zero count survives restore and that a selected retry, live or restored, admits the first exchange under a fresh call identity with the original step prompt and no continuation follow-up, without replaying the successful predecessor [[recovery-3](#recovery-3)].
Tests shall verify that a completed earlier commit does not block the retry of an unchanged failed invocation that calls no player, while a changed, incomplete, foreign, or unresolved boundary after its checkpoint does [[recovery-3](#recovery-3)].

### recovery-9

When integration tests recover an interrupted real leaf through the Captain session host, they shall verify that only an advertised offer exposes preparation context [[recovery-5](#recovery-5)], explicit repair intent selects recovery while ordinary answers retain exact delivery [[recovery-6](#recovery-6)], and one isolated preparation call repairs an actual prerequisite under the worktree claim without changing routing-call permissions, and none is made where the open call's check before it fails [[recovery-7](#recovery-7)].
The tests shall verify that model-selected ready preparation continues the same restored leaf once, its prompt requires missing Boss choices to block before tools, while blocked, malformed, aborted, stale, and unresolved cases remain parked with a truthful settlement [[recovery-8](#recovery-8)].

### recovery-11

When integration tests interrupt adjudication after a real commit, they shall verify that live and restored runtimes, the commit's boundary bound to its call's operation, offer the assessment as the recovery's continuation with the call's next exchange still advertised, recover the saved result with one judge call, completing that operation with its cumulative `logicalReceipt` and no further boundary, preserve the commit and receipt, run no duplicate player call, retain valid unresolved candidates without continuing, reject malformed candidates, and continue from an acknowledged candidate after interrupted delivery [[recovery-10](#recovery-10)].
With a context-dependent guard, tests shall verify a new assessment and an already retained candidate each require admission at the original invocation [[recovery-10](#recovery-10)], as does consumption of a saved player output [[recovery-3](#recovery-3)].
On refusal in each case the tests shall observe the invocation parked with cause `judge-failed` and reason `saved semantic candidate is invalid`, an unchanged receipt and no completion, delivery, corrective judgment or repeated player work [[recovery-10](#recovery-10)] [[recovery-3](#recovery-3)].
The suite shall verify that a preparation's `followUp` is taken only where the continuation is the retry that continues a player step's call, and is refused with Boss's answer and with a saved-result assessment [[recovery-7](#recovery-7)].
The suite shall verify that a live and a restored runtime, with and without a step record and after consuming a saved result, offer no assessment of an output the machine already received while preserving the checkpoint's `delivered` fact [[recovery-10](#recovery-10)] [[recovery-1](#recovery-1)].

### recovery-13

When a real read-only invocation creates an unexpected file after an earlier committed step, the integration suite shall verify that live and restored sessions reject retry before exact restoration, then append restoration evidence and continue only the held call with one further exchange that tells the player of the restoration, preserve the earlier commit and original receipt, and never accept the old failed result [[recovery-12](#recovery-12)].
Otherwise-valid commit-moving, writable changed and unchanged, incomplete, ambiguous, two-member cohort and logical-operation ledgers shall fail only after restoration evidence is added [[recovery-12](#recovery-12)].

### recovery-15

When the real Captain host encounters an interrupted step or pending question, the integration suite shall verify bounded automatic repair, exact task-input reuse from the current root after restore or adoption, truthful automatic-answer reporting, rejected malformed, out-of-range and failed question checks, the two-attempt bound, no repeated automatic delivery of the root request, later Boss input as nonselectable context, quoted-question protection, empty candidates for old snapshots, invalid root and child request/input fields, exact action attribution, no recovery on chat or cancellation, no automatic preparation or player work after a cancelled stop, an old stop resumed in a later turn, or an adopted stop, and a specific blocked explanation for missing Boss input or an unavailable transition [[recovery-14](#recovery-14)]; preparation timeout shall leave the step paused without timing out later specialist work [[recovery-7](#recovery-7)].

### recovery-17

When a nested runtime throws while preserving an exportable parked state, the integration suite shall verify that its caller remains suspended and the same leaf can continue after repair, while an ordinary pre-acceptance error disposes even an otherwise exportable child [[recovery-16](#recovery-16)].
The suite shall verify that cancellation before the child accepts its initial input disposes the child, while cancellation during a shared-runtime child's initial and later real player calls preserves that child under its suspended parent with an available recovery action [[recovery-16](#recovery-16)].
Cancelling the real DECIDE runtime's first proposal call after it accepted the input shall preserve the child under its suspended parent and record delivery rather than refusal in the outcome facts [[recovery-16](#recovery-16)] [[recovery-29](#recovery-29)].
The suite shall verify that a shared-runtime bound deferred continuation calls `onAccepted` exactly once, before its player call [[recovery-29](#recovery-29)].

## References

[1]: https://www.rfc-editor.org/rfc/rfc9562.html#section-5.5 "RFC 9562 §5.5, UUID Version 5"
