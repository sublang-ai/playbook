<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# playbook-runtime: Linked Playbook Runtime

## Intent

This package specifies the host-facing and internal contracts of linked playbook runtimes, including Boss turns, players, Captain calls, composition, tracing, persistence, control, and integration verification.

## External Behavior

### Turn input

#### playbook-runtime-1

Where a fresh nonempty Boss turn reaches CODE, REVIEW, or DECIDE while the runtime is ready, failed, or terminal and has no pending Boss question and no call parked open [[call-continuation-14](call-continuation.md#call-continuation-14)], the runtime shall send the artifact's deterministic initial event with the exact Boss text in its declared input field: `BOSS_INTENT.bossIntent` for CODE and DECIDE and `BOSS_TASK.callerInput` for REVIEW.
The runtime shall make no judge call for that entry and shall treat slash-prefixed text that reaches it as ordinary Boss text.

#### playbook-runtime-2

Where a nonempty Boss turn reaches a runtime with one or more pending Boss questions or a call parked open, and no pending step [[external-steps-12](external-steps.md#external-steps-12)], the runtime shall ask the judge to select `BOSS_REPLY` for one identified question, the continuation of the call parked open [[call-continuation-11](call-continuation.md#call-continuation-11)], an artifact-declared interrupt for a fresh directive, or no action, while the runtime itself supplies the Boss text verbatim as the answer or replacement intent.
When the text is empty or whitespace-only, the runtime shall take no FSM action and make no judge call.
When the judge returns no valid event and payload, the runtime shall report the reason and take no FSM action.
A selected `BOSS_REPLY` with a blank answer, a question id that names no pending question, or a guard that refuses it shall leave every question standing and start no player call, while any other selected event goes to the machine as it is.

### Turn progress

#### playbook-runtime-3

Where a factory-backed artifact supplies linker-emitted `roleStates` and no artifact-specific status override, while a Boss turn is in progress, the runtime shall surface the canonical human-readable status stream below without exposing judge JSON, raw state-id fallbacks, or the Boss text already visible at the prompt:

- Before sending a selected Boss event, emit its bare type such as `BOSS_INTENT` as Captain speech.
- Emit exact `→ <acceptedOutcome>` with no payload tally, rider, or leading whitespace only from the confirmed accepted-outcome evidence of [[playbook-runtime-81](#playbook-runtime-81)].
- On entry to a state named by `roleStates`, emit `⤷ <Role>: <label>` from that metadata with no source-item or context rider.
- On entry to a Boss-reply wait, mark both status lines with `{ kind: "boss-question" }` status data and emit the untruncated `<asker> asks: <question>` as Captain speech followed by `◆ awaiting Boss reply · <resumeStateId> · <asker> · <sourceItem>` with no question excerpt, rendering the Captain asker as `Captain` and a role asker by its local role id.
- On entry to failure, emit `◆ workflow failed; awaiting Boss recovery.` with the compact normalized error, carrying its cause [[playbook-runtime-96](#playbook-runtime-96)], as status data.
- Emit no canonical status on entry to an idle, terminal, or other unlisted state.

The runtime shall compose only each line's meaningful content, while the host owns speaker chrome, wrapping, and visual nesting and keeps judge calls hidden per [[playbook-runtime-15](#playbook-runtime-15)].

### Host configuration

#### playbook-runtime-4

Where CODE, REVIEW, or DECIDE runs through the Playbook Captain shell, the shell shall bind each local role through that frame's explicit player id and route each player call to the resulting host player per [[playbook-captain-10](playbook-captain.md#playbook-captain-10)].
The CODE registry shall require `coder`, and the REVIEW and DECIDE registries shall require `coder` and `reviewer`.

#### playbook-runtime-29

The current CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT registries accept no workflow-specific options and shall reject every nonempty option slice.
Host-observable agent, layout, notification, permission, and presentation settings shall remain host configuration rather than workflow options.
Every configured option slice shall be plain JSON, validated by the registry under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)].

### Module boundary

#### playbook-runtime-5

Each linked workflow runtime shall import its FSM and the shared runtime contract types from `@sublang/playbook/runtime`, hold no host-specific type, and interact with its host only through `PlaybookPorts`.
Each public workflow module shall default-export a `createPlaybookRuntime(options)` factory and shall re-export rather than redefine the shared runtime types.
Every maintained artifact shall use `createXStatePlaybookRuntime` from `@sublang/playbook/xstate-runtime` — a flat single-region FSM directly and an FSM with compiled parallel groups through the parallel profile of [[playbook-runtime-87](#playbook-runtime-87)] — while an artifact outside this package may supply linked machinery of its own that implements the same public contract per [DR-019](../decisions/019-shared-linked-runtime-factory.md) and [DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md).
The registry shall pass the validated configured options to that factory as its only argument [[playbook-runtime-50](#playbook-runtime-50)], so no live host object reaches an artifact except through `PlaybookPorts` and the session.

#### playbook-runtime-34

The package shall provide a module resolvable as
`@sublang/playbook/runtime` whose only values are the closed failure-code list
`PLAYBOOK_FAILURE_CODES` and its validator `assertPlaybookFailureCause`
([[playbook-runtime-96](#playbook-runtime-96)]) and which is the single authored source of the
runtime contract types `PlaybookFailureCode`, `PlaybookFailureCause`,
`PlaybookFailureEvidence`, `PlaybookRecoveryCheckpoint`, `PlaybookRecoveryOffer`,
`PlaybookFailureErrorEvidence`,
`PlaybookDeliveryIdentifier`, `PlaybookDeliveryMilestone`, `PlaybookDeliveryRecord`, `PlaybookDeliveryView`, `PlaybookChildDelivery`,
`PlayerResult`, `PlayerCallOptions`,
`PlaybookRoleBinding`, `PlayerSessionStore`, `CaptainResult`, `CaptainCallOptions`,
`JsonValue`, `NormalizedError`,
`PlaybookCallRequest`, `PlaybookCallResult`, `PlaybookCallStart`,
`PlaybookStateValue`, `PlaybookState`, `PlaybookPendingCall`, `PlaybookTerminalOutcome`,
`PlaybookRunResult`, `PlaybookPendingBossQuestion`, `PlaybookControlAction`, `PlaybookControlView`,
`PlaybookControlReceipt`, `PlaybookRetainedGenerationMetadata`, `PlaybookAdoptionContext`, `PlaybookPorts`, `PlaybookSession`,
`PlaybookTraceType`, `PlaybookTraceEvent`,
`PlaybookRuntime`, `PlaybookStepRecord`, `PlaybookPendingStep`, `PlaybookPendingStepOutcome`, `PlaybookPendingStepField`, `PlaybookPendingStepEntry`, `PlaybookStepGroup`, `PlaybookStepRefusal`, and `PlaybookRuntimeFactory<Options = unknown>`, as
the TypeScript projection of
[slc/link.md](../../slc/link.md#playbookruntime-contract).
The executable `@sublang/playbook/xstate-runtime` module shall export `PlaybookSemanticFieldAuthority`, `PlaybookSemanticOutcomeSpec`, `PlaybookSemanticEvidenceInput`, `PlaybookReconciledSemanticOutput`, `PlaybookSemanticReconciliation`, `PlaybookSemanticCandidateStructureError`, and `reconcilePlaybookSemanticEvidence` as the centralized semantic-reconciliation surface of [[playbook-runtime-77](#playbook-runtime-77)].
That module shall also export `renderGovernedOutcomeContract`, the judge-facing reply-contract rendering of [[playbook-runtime-10](#playbook-runtime-10)], so linked machinery an artifact supplies of its own under [[playbook-runtime-5](#playbook-runtime-5)] renders the identical contract rather than restating it.
It shall further export `PlaybookSemanticValueShape`, `PlaybookSemanticValueShapes`, `describePlaybookSemanticValueShape`, and `inferSemanticValueShapes`, the machine-admitted semantic shape contract of [[playbook-runtime-48](#playbook-runtime-48)], so that machinery reads, renders, and enforces the same shapes.
`PlaybookPendingBossQuestion` shall carry `questionId`, exact `question`, optional `sourceItem`, and an `asker` discriminated as `{ kind: 'captain' }` or `{ kind: 'role', roleId: string }`; it shall expose no overloaded player field.
`PlayerResult.status` shall be the union `'ok' | 'aborted' | 'error' | 'deferred'`, `deferred` asking the runtime to hold the step pending [[external-steps-1](external-steps.md#external-steps-1)],
`PlayerResult` shall expose optional `resumeToken`, and `PlayerCallOptions`
shall require `resume: string | false`.
The runtime shall supply `continuedCall: true` exactly when `resume` is `false` and the same logical call has already admitted an exchange [[call-continuation-16](call-continuation.md#call-continuation-16)], so the host records a missing hint [[session-storage-8](session-storage.md#session-storage-8)].
`CaptainResult.status` shall be the
union `'ok' | 'aborted' | 'error'` without a resume token, `CaptainCallOptions` shall require
`visibility: 'visible' | 'hidden'` and `resume: string | false`, and shall
expose optional `allowedTools?: readonly string[]` so an explicit empty list
requests tool isolation while omission preserves the host Captain's configured
tools. `PlaybookRuntime.init` shall
accept a `PlaybookSession` whose optional `roleBindings` maps each local role to `playerId` and `promptIdentity` strings with optional `promptModelScope` [[playbook-runtime-15](#playbook-runtime-15)] and whose optional `playerSessions` implements the exact synchronous store contract in [[playbook-runtime-58](#playbook-runtime-58)], and `PlaybookPorts` shall require
the members `callPlayer`,
`callCaptain`, `callJudge`, `callPlaybook`, `emitStatus`, and
`emitTelemetry`.
`PlaybookPorts` shall expose optional `readChildDelivery?(callId: string): PlaybookChildDelivery | undefined` for synchronous handoff validation [[playbook-runtime-114](#playbook-runtime-114)].
`PlaybookPorts` shall expose optional `recordStep?(step: PlaybookStepRecord, position?: PlaybookRuntimeSnapshot): Promise<void>` for durable invocation progress [[recovery-18](recovery.md#recovery-18)], and no other progress port.
`PlaybookSession` shall carry the optional absolute `cwd` a script step runs in [[playbook-runtime-120](#playbook-runtime-120)].
`PlaybookRuntime.handleBossInput` shall accept exactly `{ text, signal, onAccepted? }`, calling the optional `onAccepted` synchronously immediately before sending the accepted event, or, for words the next exchange of a parked call carries, once that exchange is saved as started [[call-continuation-16](call-continuation.md#call-continuation-16)], at most once and never on refused input:
no FSM event, parsed decision, or other host-decided input shall enter a
runtime through it, so a host's per-turn resolution of a Boss turn reaches a
compiled runtime only as a linker-exposed option member whose type the
artifact itself declares
([slc/link.md](../../slc/link.md#playbookruntime-contract)), which that
runtime's own classification maps to an FSM entry event
([[playbook-runtime-7](#playbook-runtime-7)], [[captain-playbook-9](captain-playbook.md#captain-playbook-9)]).
That keeps the shared contract module free of host and playbook types while
leaving the injection path typed end to end at the artifact.
`PlaybookTerminalOutcome` shall contain the nonempty `stateId`, the `kind` union `'success' | 'failure'`, and the optional `description`, and shall appear as the optional member `terminal` on exactly two variants — the `terminal` `PlaybookRunResult` arm and the `ok` `PlaybookCallResult` arm — carrying the compiled terminal record of [[playbook-runtime-83](#playbook-runtime-83)].
`PlaybookRuntime` shall declare the optional read-only retention-classification marker `retainedGenerationMetadata?: PlaybookRetainedGenerationMetadata`, whose value contains exactly the read-only string array `unfinishedFinalStateIds`; absence means the runtime contributes no retained generation, while presence supplies only terminal classification metadata and does not itself supply the independently feature-detected adoption capability.
`PlaybookAdoptionContext` shall contain exactly the nonempty string `sourceSessionId`, the nonempty string `sourceGenerationId` naming the retained stack root frame's `rootSessionId` from [[playbook-captain-41](playbook-captain.md#playbook-captain-41)], the optional nonempty string `targetChildSessionId`, and the optional positive safe integer `sourceSequence` of [[playbook-runtime-65](#playbook-runtime-65)].
`PlaybookRuntime` shall declare the adoption capability as the optional member `adopt?(session: PlaybookSession, snapshot: PlaybookRuntimeSnapshot, context: PlaybookAdoptionContext): Promise<void>`.
`PlaybookRuntime` shall declare the optional control-surface pair —
`describe?(): PlaybookControlView` and
`apply?(input: { actionId: string; key: string; signal: AbortSignal; followUp?: string; automatic?: true }):
Promise<PlaybookControlReceipt>` — implemented both or neither
([slc/link.md](../../slc/link.md#control-surface-optional));
`PlaybookControlView` shall carry `state`, the optional
runtime-published `stateDescription` naming what that state means
([[playbook-runtime-52](#playbook-runtime-52)]), the optional JSON-safe
`context` projection its runtime authors ([[playbook-runtime-52](#playbook-runtime-52)]),
`pendingQuestions`, optional `lastError`, the optional delivery view `delivery` [[playbook-runtime-113](#playbook-runtime-113)] [[playbook-runtime-114](#playbook-runtime-114)], the optional preparation offer [[recovery-5](recovery.md#recovery-5)], and `actions` of
`PlaybookControlAction` (exactly `id` and `label`), and `PlaybookControlReceipt`
shall discriminate exactly `rejected` (with `reason`, before any
effect), `executed` (with the `run` result), and `failed` (with the
normalized `error` and, when the action produced a settled run result, that `run`, after effects may exist).
`PlaybookRuntime` shall declare the optional pair `submitStep?(input: { stepId: string; outcome: string; reply: string; fields?: Record<string, JsonValue>; signal: AbortSignal }): Promise<PlaybookRunResult>` [[external-steps-5](external-steps.md#external-steps-5)] and `answerQuestion?(input: { questionId: string; answer: string; signal: AbortSignal }): Promise<PlaybookRunResult>` [[external-steps-6](external-steps.md#external-steps-6)], implemented both or neither, the shared factory implementing both.
`PlaybookStepRefusal` shall carry `code`, `detail` and optional `stepId`, and `PlaybookControlView` shall carry the optional `pendingSteps` of [[external-steps-4](external-steps.md#external-steps-4)].
`PlaybookTraceType` shall include the paired `apply.started` and
`apply.finished` members alongside the existing boundary pairs.
The module shall import no CODE or FSM types, directly or
transitively, so it carries no dependency on any specific playbook;
the dependency runs one way, from `code.playbook` to this module
([[playbook-runtime-5](#playbook-runtime-5)]).
The module shall carry only type declarations and shall add no runtime
engine, linker, or host primitives.

#### playbook-runtime-58

Where `PlaybookSession.playerSessions` is supplied, the `PlayerSessionStore` shall expose exactly four synchronous operations keyed by the runtime-resolved frame-local role id:

| Operation | Contract |
| --- | --- |
| `select(roleId: string): string \| false` | Return the current nonempty resume token for that local role or `false` when none exists. |
| `update(roleId: string, resumeToken?: string): void` | Replace that local role's token with the supplied nonempty token, or clear it when the validated `ok` result authorizes an omitted token; aborted/error omission does not call `update`. |
| `snapshot(): Readonly<Record<string, string>>` | Return the complete current view as local-role keys mapped to nonempty tokens. |
| `restore(tokens: Readonly<Record<string, string>>): void` | Replace the complete current view by clearing every binding visible to the frame and then installing exactly the supplied local-role entries. |
| Host-provided frame view | Reject an unknown local role, map every accepted local role through the frame's explicit player binding before accessing that root call’s player ledger under [[playbook-captain-26](playbook-captain.md#playbook-captain-26)], reject inconsistent restored tokens when two local roles map to one player, and leave players outside that frame view unchanged during `restore`. |

### Runtime compatibility

#### playbook-runtime-50

The shared `@sublang/playbook/xstate-runtime` engine surface shall
export its compatibility self-report
([DR-022](../decisions/022-runtime-compatibility-contract.md)): the
integer `RUNTIME_ABI` it implements and the read-only integer array
`SUPPORTED_ARTIFACT_SCHEMAS` it accepts.
The supported set shall be exactly `[4]` under runtime ABI `1` and shall exclude every legacy artifact schema.
Each successfully constructed shared factory shall expose the exact validated `{ artifactSchema, runtimeAbi }` pair as an immutable own `compat` data property, captured before later mutation of the supplied spec, so a containing registry can declare the factory profile without duplicating or re-reading link-time compatibility.
Schema `4` shall require `outcomeAuthority` as an own exact plain-JSON data property whose `governedPlayerStates` keys exactly cover the player states of `roleStates`, or are explicitly empty for a roleless artifact; each such state shall exactly cover its invoked result outcomes, each outcome shall carry only `fields`, and its field keys shall exactly cover the non-`guard` payload fields named by that outcome's result description.
Each payload field shall declare exactly one of `presentation` or `semantic` authority: `question` and every linker-declared verbatim field shall be presentation-owned, while the outcome key owns the semantic discriminator.
A player state that declares `needsBossReply` shall declare its presentation-owned `question` and be registered as resumable, so Boss's answer can return to it; the factory shall refuse construction otherwise.
The factory shall accept the artifact's configured options as its only argument, detach them, and pass them to FSM input ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).
When `createXStatePlaybookRuntime(machine, spec)` is called with a
`spec.compat` declaration `{ artifactSchema, runtimeAbi }`, the factory
shall check that declaration against the self-report of the engine
instance actually loaded, before any machine interpretation: when
`artifactSchema` is not a member of `SUPPORTED_ARTIFACT_SCHEMAS`,
construction shall throw a `TypeError` naming the declared schema and
the supported set, also when `runtimeAbi` simultaneously disagrees;
when the schema is supported but `runtimeAbi` differs from
`RUNTIME_ABI`, construction shall throw a `TypeError` naming the
declared and the implemented value; when `compat` is present but not an
object carrying integer `artifactSchema` and `runtimeAbi` members,
construction shall throw a `TypeError` naming the offending member.
When `spec.compat` is absent, the factory shall reject the declaration-free
artifact because its legacy player metadata has no safe session-player
interpretation.

### Session lifecycle

#### playbook-runtime-6

When `init({ sessionId, playbookId, rootSessionId, parentSessionId,
parentCallId, depth, roleBindings, playerSessions, ports })` is called with valid identity fields, the
runtime shall bind that identity and detached optional binding metadata immutably for its lifetime, validate an exact local-role key set with nonempty player ids and nonempty model names where supplied, construct the FSM actor from options that contain no host identity, and start it,
leaving the FSM in its idle
state. When `dispose()` is called, the runtime shall stop the
actor, abort a pending nested call, and drain any pending port
emissions; stopping the actor shall emit no status, no FSM-state
telemetry, and no state-transition trace, so the only boundary
disposal reports for a runtime parked outside a final state is its
own session disposal. Root sessions shall require
`rootSessionId === sessionId`,
no parent fields, and depth zero; child sessions shall require matching
parent session/call fields, positive depth, and a session id distinct from
both the root and immediate parent ids. When `handleBossInput`
or `resumePlaybookCall` is called before `init`, the runtime shall throw.

### Boss-event classification

#### playbook-runtime-7

When a runtime receives empty or whitespace-only Boss text, it shall record and settle the input trace but shall produce no event, judge call, player call, status emission, or FSM transition.
While a step is pending, nonblank text shall likewise be classified by no rule below and refused [[external-steps-12](external-steps.md#external-steps-12)].
When no Boss question is pending and no call is parked open [[call-continuation-14](call-continuation.md#call-continuation-14)], the current CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT runtimes shall use their deterministic initial event under [[playbook-runtime-1](#playbook-runtime-1)].
When no Boss question is pending, no call is parked open, and the machine is parked outside [[playbook-runtime-1](#playbook-runtime-1)]'s deterministic entries — an authored mid-workflow checkpoint — the runtime shall classify nonempty ordinary and slash-prefixed text alike against that state's configured Boss-event contracts: through the artifact's own declared deterministic classifier where it supplies one, as the compiled Captain's parked mapping does ([[captain-playbook-9](captain-playbook.md#captain-playbook-9)]), and otherwise through `callJudge` with the exact, unmodified Boss message in a clearly labelled block of the classifier prompt.
While one or more Boss questions are pending or a call is parked open, the runtime shall call `callJudge` with the current structured state, every pending question and stable id, the call parked open named by its step, and the artifact-declared reply, continuation, interrupt, and no-action contracts.
A question is pending here on the reply-wait terms of [[playbook-runtime-45](#playbook-runtime-45)]: outside an authored reply-wait state the classifier prompt shall carry no question context and offer no reply contract, however long the machine's context retains the answered question.
The runtime shall accept an omitted `questionId` only when exactly one question is pending, attach the Boss text verbatim to the selected event, and clear pending context abandoned by an interrupt.
The runtime shall parse the judge reply with the tolerance of [[playbook-runtime-10](#playbook-runtime-10)] and shall emit one status with no FSM event when the reply is malformed or invalid for the live state.
Where an initial entry requires judge-selected routing fields, the runtime shall classify those fields under the artifact's declared contracts while attaching its textual fields verbatim, rather than treating the entry as deterministic.
At a finished machine, classification shall use the initial parked state's own entry transitions and guards with the bound machine input, evaluating pure initialization on detached input without running returned executable actions, starting actors or discarding the finished actor; no-action, invalid or rejected classification shall preserve that actor.

### Player binding

#### playbook-runtime-8

When resolving a compiled workflow's player invocation, the runtime shall use the invocation's compiler-supplied canonical local role id unchanged — `coder` for Coder and `reviewer` for Reviewer in the current workflows — while leaving the host to resolve that local role to the frame's effective binding per [[playbook-captain-10](playbook-captain.md#playbook-captain-10)].

### Captain bridge

#### playbook-runtime-92

When composing a player call after a Boss reply, the runtime shall select the clarification prompt from the actual continuation choice, marking a question by a `? ⟶` line and a reply by a `Boss ⟶` line, each followed by its verbatim text and framed by no other words ([DR-090](../decisions/090-every-role-hears-the-boss.md) §2):

- a selected conversation receives the marked verbatim Boss reply and the task context without repeating the player's pending question;
- a fresh conversation receives that context and the marked verbatim pending question before the reply;
- the runtime places these marked blocks before the composed prompt and hands the composer the call's input without its question and reply, so a compiled composer's own labelled continuation never reaches the player;
- the composer receives an optional invocation-local `resuming` boolean, never stored in FSM state; absent means fresh;
- runtime traces and host observations record the prompt actually sent;
- an old composer that ignores the optional argument retains its complete prompt;
- a direct-Captain call after a Boss reply receives the marked verbatim question and reply before its composed prompt in the same way.

#### playbook-runtime-104

While a run has heard a Boss reply, when composing a player call, the runtime shall place the run's Boss exchanges so far, in order, before the composed prompt, whatever the call's role and whether or not its Source retains them ([DR-090](../decisions/090-every-role-hears-the-boss.md) §1):

- a run begins, with no exchange, when the runtime sends a deterministic entry or an event declared on the initial parked state itself, including a classified entry from recoverable failure, or restarts a finished machine; a reply or a global interrupt alone is not an entry, and a refused event starts no run;
- each `BOSS_REPLY` the runtime sends for a pending question appends one exchange — that question's text as asked and the Boss text verbatim — before the machine receives it;
- each exchange reads as the marked question and reply blocks of [[playbook-runtime-92](#playbook-runtime-92)], after the role line of [[playbook-runtime-105](#playbook-runtime-105)] and before the call's own marked continuation;
- a call whose input carries a question and reply omits the one exchange equal to them, which its own continuation blocks carry;
- an exchange for Boss's words routed to a call that asked nothing [[call-continuation-11](call-continuation.md#call-continuation-11)] holds no question, reads as its reply block alone, and is appended before the start of the exchange that carries the words is saved, so the position saved with that start holds it, and withdrawn where that save fails;
- the exported snapshot carries the exchanges as `bossExchanges`, a nonempty list of exact `{ question?, reply }` nonblank strings omitted when there is none, and `restore` and adoption take them back, a snapshot without the member holding none.

#### playbook-runtime-105

When composing a player call, the runtime shall open with `Role: <roleId>`, appending ` · Model: <model>` only for a model known for that call [[playbook-runtime-15](#playbook-runtime-15)] ([DR-090](../decisions/090-every-role-hears-the-boss.md) §3), followed in that block only by the instruction of [[call-continuation-18](call-continuation.md#call-continuation-18)].

#### playbook-runtime-9

While driving a Boss turn, for each FSM player invocation the runtime shall consume the canonical local role id unchanged [[playbook-runtime-8](#playbook-runtime-8)], compose the player prompt [[playbook-5](playbook.md#playbook-5)] [[playbook-6](playbook.md#playbook-6)], and call `callPlayer(roleId, prompt, signal, options)` with the explicit resume selection required by [[playbook-runtime-38](#playbook-runtime-38)].
When the result status is `ok` with a non-blank `finalText`, the runtime shall save and adjudicate that text [[playbook-runtime-10](#playbook-runtime-10)] and return the adjudicated `CaptainOutput` only where the exchange settles as an accepted outcome or as a question for Boss [[call-continuation-6](call-continuation.md#call-continuation-6)]; every other settlement delivers no output, the FSM staying at the step for the call's next exchange or taking its error path as stated below.
When the result status is `ok` but `finalText` is missing or blank, the runtime shall settle the exchange as an empty reply [[call-continuation-6](call-continuation.md#call-continuation-6)] ([DR-028](../decisions/028-empty-ok-result-re-ask.md)): one fixed request to go on with the step and reply with its result, as the call's next exchange within its allowance [[call-continuation-12](call-continuation.md#call-continuation-12)], on the player session that the first result's resume token names [[playbook-runtime-38](#playbook-runtime-38)], traced as its own player-call pair and interpreted under these same rules, a second empty reply in the turn of Boss, or a first one without that token, stopping the call under `no-outcome`.
When the result status is `deferred`, the runtime shall hold the step pending [[external-steps-1](external-steps.md#external-steps-1)].
When the result status is any other than `ok`, the runtime shall start no further exchange by itself.
A call that so stops or parks routes the FSM through its error path to the failure state and stays open [[call-continuation-14](call-continuation.md#call-continuation-14)].
A rejecting player-call trace emission shall trigger no corrective re-ask; it remains a control-plane error for the turn's drain, as at the direct-Captain boundary [[playbook-runtime-47](#playbook-runtime-47)].

#### playbook-runtime-47

While driving a Boss turn, for each FSM direct-Captain invocation, when
`callCaptain` returns a host result whose status is not `ok` or whose
`finalText` is missing, empty, or whitespace-only — the same empty
predicate the delegated-player bridge applies ([[playbook-runtime-9](#playbook-runtime-9)]) — the
runtime shall record that failure on that call's single
`captain.call.finished` trace.
The runtime shall then throw the failure from the invoked actor with no
corrective re-ask, since a step the Captain performs itself has tools and what
its first call did is not known ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).
That failure shall carry the cause [[playbook-runtime-96](#playbook-runtime-96)] decides for the result's status — `aborted` for an `aborted` result, as for a player's, so a host reads the Boss's own stop as a stop rather than a runtime defect, and `runtime-defect` carrying the host's reported error, or the runtime's own status message where the host reports none, as its reason for an `error` result.
That throw shall route the FSM through its error path to the failure
state and shall not be treated as a control-plane error.
`handleBossInput` shall therefore resolve the structured `failed` outcome
carrying that failure as the state's error, exactly as it does for the
equivalent delegated-player result ([[playbook-runtime-9](#playbook-runtime-9)]), rather than reject
([[playbook-runtime-41](#playbook-runtime-41)]).
A non-abort thrown `callCaptain` port, a malformed host result, and a rejecting
trace sink remain control-plane errors ([[playbook-runtime-41](#playbook-runtime-41)]) and shall trigger
no corrective re-ask; a transport or trace-sink
failure causally identical to the active signal's reason remains ordinary abort
settlement ([[playbook-runtime-13](#playbook-runtime-13)]), the failure it parks carrying the `aborted` cause [[playbook-runtime-96](#playbook-runtime-96)].

Where the required `captain.call.finished` emission itself rejects, the
runtime shall keep the host-result
failure as the invoked actor's error so
the failure state records it, while the non-abort emission failure remains the
control-plane error the turn's drain surfaces ([[playbook-runtime-41](#playbook-runtime-41)]).

### Adjudication

#### playbook-runtime-10

When adjudicating a player's `finalText`, the runtime shall call `callJudge` with a prompt that names the invoked player, includes the player's output verbatim, and lists every guard key of the FSM state's `result` map with its description.
For a matching outcome it shall require a JSON object reply carrying a `guard` field equal to one of those keys.
The prompt shall direct the judge to classify the invoked role's current call at call end from the full output and declared outcome meanings: an earlier interim question explicitly resolved or superseded by later affirmative completion is no longer outstanding, and a prerequisite only for a later workflow stage does not block an affirmatively completed current call, while a genuinely unanswered question needed to finish the current call remains outstanding and contradictory or insufficient evidence is never forced into success.
For an output that is no declared outcome, the prompt shall instead permit exactly `{reading:'not-yet',account:<nonempty text>,followUp?:<nonempty text>}` or `{reading:'none-can-fit',account:<nonempty text>}` [[call-continuation-8](call-continuation.md#call-continuation-8)]; the runtime shall settle the exchange by that reading [[call-continuation-6](call-continuation.md#call-continuation-6)], without correcting the reply or delivering an FSM outcome.
Each description's meaning before its `Output shall include` clause is rendered verbatim, while that clause — authored for the complete actor output — is replaced by the reply contract derived from the outcome's declared field authority under [[playbook-runtime-50](#playbook-runtime-50)]: exactly `guard` plus the outcome's semantic-owned fields, each keeping the placeholder or guidance its clause authors — a field without an authored placeholder shown as `<string>` where its shape recorded under [[playbook-runtime-48](#playbook-runtime-48)] is a string, as that shape's words where another is recorded, and as `<value>` where none is recorded — with every presentation-owned field named as runtime-supplied to omit, and with every semantic-owned field whose recorded shape is not a string named with that shape, so the judge is never asked for a field it does not own or a shape the machine refuses while the artifact's description text stays unaltered.
The judge prompt shall identify the call as hidden control work, prohibit tool use, file inspection, and external evidence, direct the judge to decide only from the supplied player output, the further evidence its reading is given [[call-continuation-8](call-continuation.md#call-continuation-8)], and declared outcomes, and require exactly one JSON object with no prose.
The runtime shall parse the judge reply tolerantly before validating it: it shall recover the intended JSON object even when that object is wrapped in surrounding prose or a Markdown code fence — including when the surrounding prose contains other bracketed fragments (an aside such as `see [1]` shall not mask the real object) — carries a trailing comma before a closing brace or bracket, or is truncated with an unterminated string or an unclosed object/array (completing the unclosed structures).
When the reply contains more than one recoverable JSON object, the runtime shall return the first in document order, preferring a strict parse at each candidate position and only then a repaired one, so an earlier intended object that needs repair is not overridden by a later, cleanly-formed object.
A reply is malformed only when no JSON value can be recovered from it.
The runtime shall validate and assemble the reply under [[playbook-runtime-77](#playbook-runtime-77)], a malformed reply included.

#### playbook-runtime-77

When a player's nonempty reply is judged, live or from its saved text [[recovery-10](recovery.md#recovery-10)], the runtime shall deliver to the FSM only an output that one judging has validated and the machine admits ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §1, [DR-123](../decisions/123-check-the-outcome-before-delivery.md)):

- The judge's reply [[playbook-runtime-10](#playbook-runtime-10)] shall be a plain-JSON object with exactly one declared `guard` and every and only semantic-owned field of that outcome [[playbook-runtime-50](#playbook-runtime-50)], each of the shape recorded for it under [[playbook-runtime-48](#playbook-runtime-48)] or, where none is recorded, any JSON value ([DR-091](../decisions/091-an-unrevealed-shape-is-the-machines-to-judge.md)). A missing, extra, wrongly owned or wrongly shaped field is invalid, with an error naming a non-string field's shape.
- The output shall carry the reply's semantic values with their JSON types unchanged, including either representation of a `string-or-number` field, and shall take every presentation-owned field from the trimmed `finalText` alone.
- Where a done arm of that invocation declares a `playbook.acceptedOutcome` action whose literal parameters name the source state and the outcome [[playbook-runtime-81](#playbook-runtime-81)], the runtime shall evaluate the guards alone with the complete proposed done event, in the current context for a live reply and in the checkpoint's for a saved one, executing no action. The selected arm shall itself declare that source and outcome; no transition, an unmarked fallback or a different marker is a refusal. An outcome without such an arm keeps the machine's ordinary routing.
- After a first invalid reply or refusal, the runtime shall make one corrective judge call over the same evidence and outcomes with that reply and its error restated. It counts for this judging alone and nothing records it, since a saved reply may always be judged again. The correction may give a reading that is no outcome.
- A second invalid reply or refusal, or a failed judge call, shall end the judging with `judge-failed`, and a guard that throws with the runtime's own cause and no correction [[playbook-runtime-96](#playbook-runtime-96)]. An abort shall start no corrective call [[playbook-runtime-13](#playbook-runtime-13)].
- A saved, undelivered result shall pass the same guard check before it is consumed [[recovery-3](recovery.md#recovery-3)]. A refusal shall keep the step parked under `judge-failed` with the reason `saved result does not satisfy its guard`, starting no judge or player call.

#### playbook-runtime-48

When the shared factory constructs a runtime, it shall read once, for every semantic-owned field of every declared outcome of [[playbook-runtime-50](#playbook-runtime-50)], the JSON value shape the compiled machine admits for it, so the judge contract and the reconciler of [[playbook-runtime-77](#playbook-runtime-77)] follow the machine's own validator ([DR-089](../decisions/089-judge-replies-take-the-machines-shapes.md) §1):

- It presents the outcome to the machine's transition selection from that state's resolved snapshot, evaluating guards only and running no action, as that state's player done event carrying `guard`, a sample text for each presentation-owned field, and one sample per semantic-owned field drawn from the closed shapes `string`, `string-array`, `number-array`, `number`, and `boolean`.
- It takes the first combination, fewest non-string fields first, whose selected transition carries that outcome's accepted-outcome marker from that state, and records each field's shape, including `string`.
- Holding the other fields fixed, it records `string-or-number` if replacing a string sample with the number sample, or a number sample with its decimal string, still selects that marked outcome. It likewise widens `string-array` to `string-or-number-array` when the number-array sample selects that outcome.
- A field whose shape no combination reveals — no marked arm, a guard that throws or reads context the sample does not satisfy, more than four semantic fields, or an unresolvable state — has no recorded shape ([DR-091](../decisions/091-an-unrevealed-shape-is-the-machines-to-judge.md)).

#### playbook-runtime-49

When the runtime adjudicates a direct-Captain call's visible `finalText`, its hidden `captain-output-adjudication` prompt shall keep each declared result key's description verbatim and state under it the exact reply that key takes — `guard` plus every structural field its `Output shall include` clause names with its authored placeholder — naming `question` and `response` as runtime-supplied, and the runtime shall inject the visible text into those fields ([DR-089](../decisions/089-judge-replies-take-the-machines-shapes.md) §2):

- a reply from which no object is recoverable, or that names no or an undeclared guard, carries an undeclared field, or omits a required structural field, is a structural error that makes exactly one corrective adjudication over the same visible output restating that reply and its validation error, starting none after an abort;
- a second structural error shall route the invocation to its FSM failure state as a recoverable failure carrying a `judge-failed` cause [[playbook-runtime-96](#playbook-runtime-96)] with reason `corrective semantic candidate is invalid`, so `handleBossInput` resolves `failed` rather than reject;
- a judge transport failure shall remain a control-plane error with no corrective adjudication.

### Drive to quiescence

#### playbook-runtime-11

When `handleBossInput` sends a classified event to the FSM, the
runtime shall use XState `waitFor` to drive the actor until no state
tagged `playbook.busy` is active — the idle state, the failure state,
the terminal state, a nested-call suspension, or the
`awaitBossReply` Boss-reply suspension state (per
[slc/gears2fsm.md "Boss-reply suspension"](../../slc/gears2fsm.md#boss-reply-suspension))
— or the machine is quiescent with pending steps [[external-steps-2](external-steps.md#external-steps-2)] — and only then return. Before returning it shall drain pending
port emissions and return the matching `PlaybookRunResult`.

#### playbook-runtime-12

When `handleBossInput` is called while the actor is in the
terminal state, the runtime shall leave the actor untouched for empty input and shall
dispose and reconstruct it only after a nonempty input produces the artifact's valid
initial event under [[playbook-runtime-7](#playbook-runtime-7)], so that event starts from the idle state.
Under the Playbook Captain shell, final root engagements are
disposed per [[playbook-captain-11](playbook-captain.md#playbook-captain-11)], so this
item remains the direct-runtime behavior.

### Abort

#### playbook-runtime-13

The runtime shall forward `handleBossInput`'s `signal` to every
`callPlayer`, `callCaptain`, and `callJudge` call by combining it with each
XState invocation-lifetime signal. On abort the runtime shall
take no synthetic FSM action: a cancelled player or direct-Captain call's
failure propagates through its invoked actor and the FSM's error path to the
failure state, whose `lastError` the runtime surfaces per
[[playbook-runtime-14](#playbook-runtime-14)].
A player, direct-Captain, or judge host call shall not start once its
combined signal has aborted — including an abort that lands while that
call's own started-trace emission drains: the already-started pair
finishes `aborted` with no host call made.
The runtime shall forward the XState playbook invocation's lifetime
signal to `callPlaybook`; after a later child return it shall forward
`resumePlaybookCall.signal` to any newly resumed player, Captain, or judge work.
The runtime shall classify a rejection as cancellation only by exact identity with the applicable signal's reason — the invocation-lifetime combined signal, and during a resume that boundary's own signal; an `AbortError`-named failure that is not that exact reason, and any distinct failure observed while the signal is aborted, remains a non-abort control error under [[playbook-runtime-41](#playbook-runtime-41)]'s precedence.
Classification shall live at each latch or report site, so a failure causally identical to the applicable reason is handled there under the phase rules below — never mislabeled as a distinct failure and never carried to an unrelated later boundary ([DR-036](../decisions/036-coherent-abort-settlement.md)).
The runtime shall classify a root-actor error and a latched emission failure by that same exact identity: one causally identical to the boundary signal's reason settles as the abort it evidences; any other shall reject the boundary and shall never escape it as an unobserved actor error.
A public boundary shall settle on the machine's state at its quiescence point, in this precedence: a suspended pending call or pending steps [[external-steps-2](external-steps.md#external-steps-2)], then a distinct actor error, then terminal completion, then a coincident abort, then the recoverable failure state; an abort observed after the outcome is computed shall not rewrite it, and a settlement-channel rejection causally identical to the abort reason is forgiven ([DR-036](../decisions/036-coherent-abort-settlement.md)).
An already-aborted resume is the entry-refusal exception defined by [[playbook-runtime-42](#playbook-runtime-42)]: it reports `aborted` while preserving its suspended pending call, and the suspended-call precedence above applies only after delivery begins.
A `handleBossInput` boundary entered with an already-aborted signal shall record only its received/settled boundary, classify no text, start no host call or script, leave the machine state unchanged, and report `aborted`.
A start-channel rejection causally identical to the applicable abort reason shall start no host call or effect and shall latch no control error; when the start was recorded, it shall receive one best-effort `aborted` finish. A `handleBossInput` or `resumePlaybookCall` boundary shall then settle through the precedence above, while a pre-acceptance `apply` shall reject with that exact reason, record no receipt, and leave its key reusable.
After a host call or effect starts but before its finish or outcome is recorded, a host, abort-cleanup, observer, or in-flight-emission rejection causally identical to an applicable abort reason shall remain cancellation evidence: invocation-owned cleanup completes, a started trace pair receives one `aborted` finish, and the ordinary boundary settles through the precedence above. Every distinct rejection in that phase shall remain a control failure, produce the applicable error finish, and take distinct-error precedence.
When a call finish has already been recorded but the enclosing non-apply outcome has not been computed, an identical finish-sink or drain rejection shall leave that finish unchanged, emit no corrective second finish, latch nothing, and let the enclosing boundary settle through the precedence above.
After apply acceptance but before receipt publication, every settlement failure — including the exact apply abort reason — shall fold into the current `failed` receipt instead of throwing or becoming a later delivery failure, as [[playbook-runtime-52](#playbook-runtime-52)] specifies.
After a non-apply outcome is computed or an apply receipt is published, an identical rejection shall be dropped without rewriting the outcome or receipt and without poisoning a later boundary. A distinct non-apply settlement rejection shall retain current-boundary control-error precedence; a distinct post-publication apply rejection shall retain the published receipt and travel on the delivery-failure channel to the next boundary that drains.
When a script actor's invocation aborts — whenever the abort lands before the invocation settles, an abort observed only after the shell's own exit included — the runtime shall terminate the detached shell's entire process group, SIGTERM then SIGKILL after a bounded grace, and the actor shall reject with the exact signal reason only after the shell has exited and an `ESRCH` liveness probe confirms that the group stopped being signalable; the enclosing public run boundary shall then settle through the precedence above. The same bounded grace caps the post-SIGKILL teardown wait, and abort ownership spans the whole invocation rather than the spawn-to-exit window. If the bound expires while the group remains signalable, or the probe fails without `ESRCH`, the boundary shall reject with a distinct teardown control error rather than report a clean abort over unconfirmed cleanup.
An abort observed only after the shell's exit shall additionally reject before guard resolution and before starting any script emission not already in flight; an emission already started when the abort lands completes through the ordinary serialized channel; a descendant that has left the process group is beyond the kill scope.
The public boundary shall not resolve while its invocation is still running, a pending step [[external-steps-1](external-steps.md#external-steps-1)] being none:
it shall await the natural error transition, quiescence, all paired finish
traces, and all ordered emissions so no work from the turn mutates state after
return.

### Status and telemetry

#### playbook-runtime-14

On every FSM transition the runtime shall call `emitTelemetry`
with topic `playbook.fsm.state` and a payload carrying structured
`from`, `to`, `event`, `previousState`, and `state` fields per
[[playbook-runtime-41](#playbook-runtime-41)].
Before that state telemetry, the runtime shall emit the corresponding
`playbook.trace` `fsm.transition` event per [[playbook-runtime-37](#playbook-runtime-37)].
Where the transition is a failed-transition event carrying an
`error` field (e.g., `xstate.error.actor.*`), the runtime shall
normalize that `event.error` to a full `{ name, message, stack }`
shape; on entry to the failure state it shall additionally
include the context-level `lastError` in the telemetry payload
in the same full `{ name, message, stack }` shape carrying its cause
[[playbook-runtime-96](#playbook-runtime-96)], so observers
can debug fail-stop paths without losing the original stack.
`context.lastError` itself stays unchanged as the original Error
instance for downstream FSM consumers; normalization happens only
at emission boundaries.

Where a factory-backed artifact supplies linker-emitted `roleStates` and no artifact-specific status override, the runtime shall emit the canonical stream of [[playbook-runtime-3](#playbook-runtime-3)]: the selected event type before dispatch, exact `→ <acceptedOutcome>` from confirmed evidence, metadata-derived role entry, failure, and two-line Boss-wait statuses, with no payload tally or raw state-id fallback.
The canonical failure status shall carry `lastError` as compact `{ name, message, cause }` data rather than a raw Error.
The corresponding Boss-wait telemetry shall carry the selected pending question verbatim alongside the other transition fields so a non-tmux host can render it.

All trace, status, and state-telemetry emissions shall use one runtime-owned
concurrency-one queue, be issued in order, each awaited before the next, and
never dropped. Sequence allocation and enqueueing shall be atomic; every public
runtime method shall drain the queue before resolving or rejecting.

#### playbook-runtime-81

Every linked runtime shall recognize only a root-machine XState action whose type is exactly `playbook.acceptedOutcome` and whose exact plain-data params are `{ source, target, acceptedOutcome }`, require `source` and `acceptedOutcome` to name a declared governed outcome of [[playbook-runtime-50](#playbook-runtime-50)], and retain it privately until the corresponding next public root snapshot confirms `source` in the prior snapshot and `target` in the new snapshot under [DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §3.
Each confirmed marker shall produce one trace-schema-4 `outcome.accepted` event carrying those exact three fields per [[playbook-runtime-37](#playbook-runtime-37)] and, where the canonical status profile applies, one exact `→ <acceptedOutcome>` status per [[playbook-runtime-3](#playbook-runtime-3)]; markers confirmed together shall retain their XState execution order, and all such emissions shall drain before the public boundary settles.
A valid unmarked transition shall settle normally without accepted-outcome evidence or claimed-outcome status only where the marked-outcome admission requirement of [[playbook-runtime-77](#playbook-runtime-77)] does not apply; that requirement shall not replace confirmation of the executed marker.
An executed marker that is malformed, undeclared, or unconfirmed by those adjacent snapshots, or a batch that instruments one governed source more than once regardless of target or outcome, shall clear that entire pending marker batch and fail the current public boundary after retaining the ordinary transitioned state but before public settlement, accepted-outcome evidence, or claimed-outcome status; the runtime shall use only public XState inspection events and root snapshots rather than underscore-prefixed inspection fields.
#### playbook-runtime-57

Where a factory-backed artifact supplies an artifact-specific status override, the runtime shall still require complete local-role `roleStates` metadata; missing metadata shall reject at construction instead of selecting metadata-absent legacy status defaults.

#### playbook-runtime-108

When a script actor's shell exits with no abort observed, the runtime shall emit through the ordered emission queue [[playbook-runtime-14](#playbook-runtime-14)], before resolving the guard, the status `Executed script for <stateId> (exit <status>).` and then one `playbook.script` telemetry event with exactly this payload ([DR-106](../decisions/106-a-script-step-records-its-output.md), [DR-107](../decisions/107-a-script-steps-command-is-on-record.md)):

| Field | Value |
| --- | --- |
| `stateId`, `sourceItem` | the invocation's own |
| `command` | the invocation's command as the shell ran it, every value in place [[playbook-runtime-118](#playbook-runtime-118)] |
| `exitStatus` | the shell's exit status, or `1` when it ended without one |
| `durationMs` | the whole milliseconds from spawning the shell to its exit, never negative |
| `output` | the last 16384 captured bytes of what the command wrote to stdout and stderr, or to stderr alone where the step keeps its standard output [[playbook-runtime-116](#playbook-runtime-116)], as the one text of [[playbook-runtime-111](#playbook-runtime-111)] |
| `outputTruncated` | whether captured bytes before those were dropped |

- The command's stdout and stderr shall share one pipe, so `output` keeps the order of the writes and not their stream; a standard output that the step keeps shall stand apart from that pipe and from the promises below about it [[playbook-runtime-116](#playbook-runtime-116)].
- The command shall be able to open that pipe again by path, as through `/dev/stdout` and `/dev/stderr`.
- Where the runtime can make that pipe itself, the command shall run as the runtime's own child; on native Windows, and where the temporary directory admits no FIFO, the step's shell shall make the pipe, and the command shall run as that shell's child and, where a signal ends it, report the status that shell gives it.
- Capture shall end when every byte written has reached the runtime and the pipe's last writer has closed it, or 250 ms after the shell's exit, 2 s on native Windows, whichever comes first; a byte that has not reached the runtime by then shall go unrecorded, and `outputTruncated` shall not count it.
- A descendant that holds the pipe open past the shell's exit shall keep a working stdout and stderr: its later write shall succeed, unrecorded, whether or not the host process still runs.
- The capture shall need `cat` beside `sh` on the host's `PATH`; without `cat`, a command's write to stdout or stderr shall fail.
- The runtime shall put this `output` into nothing else: no actor result, machine context, saved step result, player or judge prompt, status line, `playbook.trace` payload, or run result; a shell lets an investigation and a preparation alone read it [[troubleshooting-8](troubleshooting.md#troubleshooting-8)], and the Captain's other calls receive it only as a quote within a diagnosis [[troubleshooting-11](troubleshooting.md#troubleshooting-11)].

#### playbook-runtime-118

When a script step starts, the runtime shall put each value of its input's `values`, a plain record from placeholder name to text, into the input's `command` in one pass and run the result ([DR-016](../decisions/016-script-actors.md)):

- Each `'<name>'`, with its quotes and wherever it stands in the command, shall become the value of that name written as one single-quoted shell literal that keeps every character, and text put in shall not be read for placeholders again.
- A step is a script step by the actor its state invokes and never by the names in its input, so a player or direct-Captain step whose input has a field named `command` or `role` composes its own prompt.
- A name is an ASCII letter, `_`, `$` or `#`, then any number of these, digits and `-`.
- The value is data only where the shell reads `'<name>'` as a quoted word, and not within double quotes, a comment or a here-document; that placement is the command's own.
- An empty string is a value.
- Before it records the step as started [[recovery-1](recovery.md#recovery-1)] or starts any process, the runtime shall reject an input without that record, whatever its command, and, naming the placeholder, one where a value the command names is absent, is not a string or holds a NUL.

#### playbook-runtime-120

Where a machine runs a script step, when `init`, `restore` or `adopt` binds a session without a `cwd`, the runtime shall refuse it before any other effect, since the session is the only source of the directory its commands run in; a supplied `cwd` that is not an absolute path is refused for every machine ([DR-016](../decisions/016-script-actors.md) §3).

#### playbook-runtime-122

When a script step's shell cannot start because the session's `cwd` no longer exists or because `PATH` holds no `sh`, the runtime shall reject the step with the one sentence that names what is missing:

| Missing | Sentence |
| --- | --- |
| The session's `cwd`, whether or not `sh` is found | `The session's folder <cwd> no longer exists.` |
| `sh` alone | `The shell sh was not found on PATH.` |

#### playbook-runtime-116

Where a script invocation's input carries `keepStdout: true`, when the command's shell exits with no abort observed, the runtime shall return the command's complete standard output unchanged as the string `stdout` beside `guard` and `exitStatus`, whatever the exit status ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

- Standard output shall reach the runtime apart from standard error, which alone goes to the record of [[playbook-runtime-108](#playbook-runtime-108)].
- The bytes shall be read as strict UTF-8 with nothing removed, replaced or added: a byte order mark, a carriage return and a final newline are part of the value, an empty output is the empty string, and no host code page applies.
- After emitting that record, the invocation shall reject with the first reason that applies and yield no result where standard output:

| Rejected output | Case |
| --- | --- |
| Unread to its end | The runtime did not read the stream to its end: a descendant still holds it 5 s after the shell's exit, a read fails, or the stream closes early |
| Too long | It exceeds 16384 bytes |
| Not text | It is not valid UTF-8, or it holds a NUL |

- The command shall write its standard output to the runtime directly, with no process between them, so it writes by descriptor and cannot count on opening the stream again by path, and a descendant's write to it may fail once the step has settled or the host process has ended.
- An output past the bound shall not end the command, whose effects complete before the step is rejected.
- The value shall be ordinary actor output: the runtime shall save it with the step's result [[recovery-1](recovery.md#recovery-1)], deliver it to the machine, and carry it wherever a player's result goes, traces included.
- A script invocation whose input carries no `keepStdout` shall yield exactly `guard` and `exitStatus`.

#### playbook-runtime-111

The runtime shall read the bytes of a `playbook.script` event's `output` [[playbook-runtime-108](#playbook-runtime-108)] as text line by line, each line in one encoding, and remove every NUL from that text ([DR-106](../decisions/106-a-script-step-records-its-output.md) §2):

| Line | Read as |
| --- | --- |
| Valid UTF-8, or holding a NUL, or on a host with no code page for script output | UTF-8, each invalid sequence replaced by U+FFFD |
| Any other | The host's code page for script output |

- A host shall have a code page for script output where it runs on native Windows, its registry names one of the code pages 874, 932, 936, 949, 950, and 1258 as both `ACP` and `OEMCP`, and the runtime reads those values and holds that page's decoder.
- A line shall end with its newline byte, and a NUL directly after a newline shall be part of that newline, as in UTF-16LE, and of neither line.
- Where captured bytes before the kept ones were dropped, the first kept line shall be read as the rest of the one line the cut fell in: in the encoding that whole line takes, the bytes before the cut counted, and from that line's first character boundary at or after the cut, so the character the cut split is dropped and no other.

### Host adapter and registry

#### playbook-runtime-15

Where the shell constructs CODE, REVIEW, or DECIDE, the initialized runtime shall receive each local role's resolved player id and prompt identity only through the host-supplied `PlaybookSession.roleBindings` of [[playbook-captain-10](playbook-captain.md#playbook-captain-10)]; the runtime and registry shall neither derive nor override those host identities and shall not copy model or player identity into runtime options, machine input, or persisted FSM context.
Prompt composition shall read the current role binding at invocation time, so restoring an opaque machine snapshot under compatible changed model tuning cannot retain the earlier model identity in a player prompt.
The runtime shall treat `promptIdentity` as a model name unless restricted by the binding's transient `promptModelScope`, never accepting a setting such as `default` as a model:

- `fresh` makes the name usable only for that role's fresh prompt.
- `none` means the identity is the local role id and supplies no model.

For a factory-backed artifact, `composePlayerPrompt` shall receive only an invocation-scoped `promptIdentity(roleId)` lookup as its second argument.
The lookup shall give the same model as the role line, `(role only)` for a bound role without a known model, or the canonical local role id without bindings.
It shall reject undeclared roles, expose no player id or binding map, and remain absent from runtime options, machine input, FSM context, and snapshots.
Each registry shall publish only the summary labels and handoff guards its current FSM owns, with CODE excluding REVIEW's child rounds, REVIEW labeling its review and rebuttal rounds, and DECIDE labeling its independent-proposal round.

#### playbook-runtime-16

Where CODE, REVIEW, or DECIDE runs through composed config, the host Captain module shall be `@sublang/playbook/playbook-captain` and the enabled entry shall use the matching public `@sublang/playbook/<id>/registry` module per [[playbook-captain-16](playbook-captain.md#playbook-captain-16)] and [[playbook-captain-17](playbook-captain.md#playbook-captain-17)].
Each registry shall map a dispatched Boss turn to `runtime.handleBossInput` with the input of [[playbook-runtime-34](#playbook-runtime-34)] and shall expose no direct tmux-play adapter.

#### playbook-runtime-30

During shell initialization, each CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT registry shall accept an absent or empty object as its option slice and shall reject a non-object or any unknown key with a diagnostic naming `captain.options.playbooks.<id>.options` and the offending key when present.
The registry shall validate only the option slice the shell passes it and shall retain the validated value for later runtime construction.

### Session trace and player continuation

#### playbook-runtime-37

Where a host initializes a linked playbook runtime with a
`PlaybookSession`, the runtime shall emit telemetry topic
`playbook.trace` carrying the immutable session and playbook ids and
trace schema version `4` defined by [slc/link.md](../../slc/link.md#playbook-trace), retaining the session causality introduced by [DR-011](../decisions/011-composable-playbook-execution.md) §5, the trace-schema-3 player identity split from [DR-010](../decisions/010-playbook-session-tracing-and-resume.md) §2, and the accepted-outcome evidence of [[playbook-runtime-81](#playbook-runtime-81)].
The trace sequence shall be contiguous and one-based for that session;
Boss turns and player/Captain/judge calls shall receive one-based ids, and a
call's started and finished events shall share its call id.
When a `*.call.started` sink records the event and then rejects with a
failure that is not causally identical to the applicable signal's
reason, no host
call shall begin and the runtime shall make one best-effort paired error
finish preserving the start's call id and prompt metadata before
rejecting with the original sink error, latched as the control-plane
error ([slc/link.md](../../slc/link.md#playbook-trace)).
A start-sink rejection causally identical to that reason is the
cancellation itself: no host call begins, the best-effort paired finish
carries `status: 'aborted'`, nothing is latched, and the turn settles as
an abort ([[playbook-runtime-13](#playbook-runtime-13)], [DR-036](../decisions/036-coherent-abort-settlement.md)).
The runtime shall trace session start/disposal, exact Boss input and
settlement, exact player, Captain, and judge prompts and results, normalized
errors, every FSM transition, every confirmed accepted outcome, and every status emission.
The `session.started` payload shall carry optional `stateDescriptions`, an object giving by state id the nonempty description each state of the machine declares, omitted where no state declares one.
No trace event with schema version below `4` shall be accepted as authority-bearing accepted-outcome evidence.
Where a runtime starts through retained-snapshot adoption, its trace shall begin with the ordinary `session.started` boundary under the fresh target causality and the adoption-lineage payload of [[playbook-runtime-65](#playbook-runtime-65)], rather than continue the source trace sequence or introduce a second session-start type.
Each player-call trace pair shall carry the local `roleId`, where the host supplied binding metadata, the resolved `playerId`, and, as `call`, the stable UUID of the call that the exchange is one of [[call-continuation-16](call-continuation.md#call-continuation-16)]; its start and finish shall retain the same values.
Direct Captain calls shall use paired `captain.call.started` and
`captain.call.finished` events carrying state identity, exact prompt,
visibility, status, final text, and normalized error without player identity or
resume selection.
Trace emissions shall be awaited and shall precede the boundary call,
status, or state telemetry they describe; trace payloads shall never be
copied into Boss-visible status text.
Absent optional trace fields shall be omitted rather than stored as own
properties with value `undefined`, and one session shall never have two host
emissions in flight concurrently.
Empty Boss input shall still produce its received and settled trace
events while producing no judge call, player call, status emission, or
FSM action.
If initialization fails after binding the session and attempting
`session.started`, the runtime shall stop the actor, drain owned work, make one
best-effort `session.disposed` attempt, preserve the original initialization
error, clear the failed binding, and permit a fresh `init` attempt.
A root-actor error observed during startup — an initial entry action or a
synchronously failing initial invocation — is part of `init` and `restore`:
the boundary shall reject with that original error after the failed-start
cleanup, never resolving over an errored actor
([DR-036](../decisions/036-coherent-abort-settlement.md)).

#### playbook-runtime-38

Where a standalone linked runtime invokes a local role within one playbook
session, when no resume token is recorded for that role, the runtime
shall call `PlaybookPorts.callPlayer` with `{ resume: false }`; when a
token is recorded, it shall pass that exact token.
After every resolved call, before interpreting its status, the runtime
shall replace the role's token with a non-empty `PlayerResult.resumeToken`, clear it only when an `ok` result omits one, and preserve it when an `aborted` or `error` result omits one.
A rejected call carrying no result shall preserve the prior token and shall not trigger a runtime-level fresh retry; the shared host alone handles a classified pre-execution session rejection [[session-storage-8](session-storage.md#session-storage-8)].
Before any of those reads or mutations, the runtime shall validate the host
result as the exact declared JSON-safe shape, detach it from caller mutation,
and freeze the accepted snapshot. After the host promise resolves, it shall
re-check the combined invocation/public signal before validation or token
adoption, so a late result from a port that ignored abort cannot mutate
continuity or be traced as success.
The standalone runtime shall key its private fallback tokens by resolved player id when binding metadata is supplied and by local role id otherwise, so equal bound ids share sequential continuity while distinct keys remain independent; it shall preserve the map across parked turns and actor reconstruction within that runtime session and discard it on dispose, while a supplied store shall override that lifetime under [[playbook-runtime-55](#playbook-runtime-55)].

#### playbook-runtime-55

Where `PlaybookSession.playerSessions` is supplied, when a linked runtime invokes a role, the runtime shall call the synchronous store with that frame-local role id, select continuity before the player-start trace and host call, then replace from a validated returned token or clear only for a validated `ok` omission before the player-finish trace and result interpretation; an aborted/error omission shall leave the store untouched.
Where the runtime exports or restores its parked snapshot with that store supplied, it shall use the store's snapshot and restore operations instead of a private token map.
Where no store is supplied, the runtime shall retain the private per-runtime-session continuity of [[playbook-runtime-38](#playbook-runtime-38)].

### Structured and composed execution

#### playbook-runtime-40

Where an FSM contains a fixed set of independent player tasks whose
results join before later work, when the linked runtime drives that
state, the FSM shall represent the tasks as XState parallel regions
whose working leaves invoke their declared `player` actor and whose local final states join
through the parallel parent's `onDone` transition, per
[DR-011](../decisions/011-composable-playbook-execution.md) §1.
The runtime shall key in-flight delegated calls by resolved player id when explicit binding metadata is supplied and by local role id otherwise, permit calls to distinct keys to overlap, reject a second concurrent call to the same key before crossing the host port, and
shall serialize its concurrent hidden `callJudge` operations through one local
abort-aware FIFO with concurrency one. The host shall additionally serialize
all direct `callCaptain` and hidden `callJudge` port operations together
through its one Captain-session FIFO.
DECIDE's independent-proposal state shall invoke Coder and Reviewer in parallel, stage their results separately, and join only after both finish so neither prompt receives the other's proposal.
When a Boss interrupt replaces the topic during that state, DECIDE shall restart the complete parallel pair with the new topic and shall retain neither prior branch result.
Where one parallel branch needs a Boss reply, that branch shall park independently while its sibling continues, and a reply shall resume only the identified branch.

#### playbook-runtime-87

Where a linked machine declares a root `type: 'parallel'` state, the shared factory shall interpret it only in the parallel group shape of [gears2fsm](../../slc/gears2fsm.md#parallel-groups) — each region a compound state holding exactly one working leaf that invokes the typed `player` actor and carries `playbook.busy`, exactly one wait leaf tagged `playbook.parked` whose `BOSS_REPLY` arms resume that working leaf, and exactly one `type: 'final'` leaf, every leaf carrying a stable `meta.playbook.stateId` distinct from every other state's, the regions' working roles pairwise distinct, and the parent's `onDone` the join — deriving the regions, their leaves, and the group of working leaves from the machine itself with no further link declaration ([DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md) §1).

#### playbook-runtime-88

Where a machine declares a parallel state of [[playbook-runtime-87](#playbook-runtime-87)], the shared factory shall read pending Boss questions as the keyed `context.pendingBossQuestions` records of [gears2fsm](../../slc/gears2fsm.md#boss-reply-suspension), each pending only while a wait state whose `BOSS_REPLY` resumes its `resumeStateId` is active, and shall carry every such question in the plural `pendingBossQuestions` of its state telemetry, exported snapshot, and control view, offer each to the Boss-input classifier of [[playbook-runtime-7](#playbook-runtime-7)], and require the answered known `questionId` when more than one is pending, while a flat machine's singular pendingness and observable output stay unchanged.

#### playbook-runtime-89

Where a machine declares a parallel state of [[playbook-runtime-87](#playbook-runtime-87)], the shared factory shall schedule its default statuses for each newly entered Boss-relevant state — each player state's role line, each wait state's question lines, and the failure line — by comparing the new snapshot's active state ids with the previous snapshot's, so a sibling that is still running or still waiting is not announced again.

#### playbook-runtime-90

When the working leaves of one parallel state of [[playbook-runtime-87](#playbook-runtime-87)] are entered together, the shared factory shall run them as one group ([DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md) §1): their player calls overlap, each member's reply is judged by [[playbook-runtime-77](#playbook-runtime-77)] in serial, and once every member's call has ended their results are released in completion order, so each accepted-outcome marker of [[playbook-runtime-81](#playbook-runtime-81)] names the target the machine reached, or, where a member failed, the group fails with the first failure and the cause of [[playbook-runtime-96](#playbook-runtime-96)] decided for it:

- A single region resuming after its Boss reply is a group of one, also while an earlier group still holds a pending step: members join a group only as they are entered together.
- A member held as a pending step is neither judged nor failed, and its call ends when its submission is accepted [[external-steps-5](external-steps.md#external-steps-5)].
- A member fails where its player call is rejected or collides with another on the same player, its call stops or parks [[call-continuation-17](call-continuation.md#call-continuation-17)], or its judging fails.
- The first failure cancels every sibling, one that has not yet called its player starting none, and that cancellation decides no cause.
- The failure's `fsm.transition` trace names the state of the member that failed first as `failedStateId`.

#### playbook-runtime-91

Where a machine declares a parallel state of [[playbook-runtime-87](#playbook-runtime-87)], the shared factory shall classify abort evidence per player call, so a trace sink rejecting with a sibling's cancellation is forgiven for that call alone, shall queue concurrent actor settlements in order rather than hold one slot, and shall settle each public boundary only after every player, judge, and nested call it started has settled or is held as a pending step [[external-steps-1](external-steps.md#external-steps-1)], a cancelled sibling whose port ignores its signal included.

#### playbook-runtime-41

Where a linked runtime observes an XState snapshot, the runtime shall
normalize it as a JSON-safe descriptor carrying the structured state
value, active stable state ids, tags, actor status, and quiescence.
Working states shall carry `playbook.busy`, Boss-waiting states shall
carry `playbook.parked`, and nested-call states shall carry
`playbook.suspended`.
The runtime shall use XState `waitFor` to settle its imperative drive
boundary only when no busy state remains, the machine is quiescent with pending steps [[external-steps-2](external-steps.md#external-steps-2)], or the actor is terminal or in
error; it shall not model workflow waiting with a polling loop, async
action, or runtime-owned join.
FSM telemetry and the matching `fsm.transition` trace shall carry
structured `from` and `to` values plus previous/current descriptors.
The described FSM telemetry payload shall be detached and recursively frozen
before delivery and shall not share its state object with the runtime's
authoritative previous-state record.
Session, status, and Boss-settlement trace payloads shall include the
current descriptor and may include `stateId` only when one
Boss-relevant state id is active.
`PlaybookRunResult` shall use its discriminated outcome exactly as defined in [slc/link.md](../../slc/link.md#playbookruntime-contract): only `suspended` shall carry a required pending call, only `step` shall carry the required pending `steps` [[external-steps-2](external-steps.md#external-steps-2)], any outcome may carry the `refusal` of a refused submission, answer or text [[external-steps-5](external-steps.md#external-steps-5)] [[external-steps-6](external-steps.md#external-steps-6)] [[external-steps-12](external-steps.md#external-steps-12)], only `terminal` may carry output or `stateDescription`, only `failed` or `aborted` may carry an error, `failed` shall mean a recoverable FSM failure state, and control-plane errors shall reject the runtime method.
Where the reached final state declares a nonempty description, a terminal result shall carry that exact authored text as `stateDescription`; the runtime shall omit the field when none is declared and shall never substitute a state id or derive prose from opaque output ([DR-037](../decisions/037-terminal-result-meaning.md)).
Every JSON boundary shall reject cycles, non-plain instances, accessors, symbol
keys, undefined or sparse values, and non-finite numbers instead of accepting a
value that serialization would change. The linked runtime shall use the shared
`@sublang/playbook/xstate-runtime` normalization helpers rather than weaker
per-artifact copies.
`handleBossInput` and `resumePlaybookCall` shall share one active-boundary
sentinel and drain and clear their error latches on every exit. Disposal shall
reject without starting while that sentinel is active, shall coalesce idle
concurrent requests onto one teardown promise, and shall prevent later public
work once teardown begins. A first non-abort control error shall take
precedence over a coincident abort or later emission failure while the runtime
still attempts the required finish and settlement boundaries exactly once.
Disposal requested during initialization shall wait for that initialization's
success or failure cleanup and emit at most one session-disposal trace;
disposal before initialization shall be terminal and retain the same teardown
promise for every later call.

#### playbook-runtime-42

Where an FSM invokes its provided `playbook` actor with a registered
child playbook id and JSON-safe input, when the child call starts, the
linked runtime shall allocate one stable call id, emit
`playbook.call.started`, and call `PlaybookPorts.callPlaybook` with that
id, target, input, and the invocation's abort signal.
When the port returns or is resumed with a successful call that carries either a `success` terminal record or none at all, the invoked actor shall
complete through `invoke.onDone`; when it returns or is resumed with an
aborted or error result, or with a successful call whose terminal kind is `failure` [[playbook-runtime-83](#playbook-runtime-83)], the actor shall reject through `invoke.onError` with an `Error` whose public `result` is that same exact validated public result, so an authored abort, an authored error, and a completed failure terminal stay distinguishable to the caller.
When the port returns a suspended child session, the runtime shall keep
the actor pending and return a `PlaybookRunResult` with outcome
`suspended` and the matching pending-call identity instead of holding
the Boss turn open.
Where a host later calls `resumePlaybookCall` with the pending call id,
the runtime shall validate the pending target and child session, bind the new
turn signal, emit and drain the paired `playbook.call.finished`, settle that
invocation, and drive the parent until it
is quiescent, suspended, failed, aborted, or terminal.
A resume whose signal is already aborted after identity and result validation
shall deliver nothing: no resume signal is bound, no deferred settles, no call
finish is emitted, and the pending call survives — the boundary settles
`{ outcome: 'aborted' }` with the signal's reason while the suspended state
and pending identity remain, so a later resume with the same call id and a
fresh signal still delivers ([DR-036](../decisions/036-coherent-abort-settlement.md)).
That resume boundary shall not allocate a new Boss-input turn id; the matching
finish and parent continuation shall retain the call-start turn id.
The runtime shall reject an unknown, stale, or already settled call id,
a result whose playbook id differs from the pending target, or a result
whose child session id differs from the suspended child session;
shall preserve the parent's local-role resume-token projection while suspended;
and shall finish an outstanding call as aborted before parent session
disposal.
It shall use the shared nested bridge to validate the start discriminant,
target and child-session identity, state and normalized error shapes, and
JSON-safe output. Every path after `playbook.call.started` — including a thrown
port, malformed start/result, invocation abort, and disposal while opening —
shall drain exactly one matching finish event; validation failures shall reject
as control-plane errors without creating pending state or ordinary child
evidence.
Before starting an actor reconstructed from a runtime snapshot, the restore path shall arm the shared nested bridge with `prepareRestore`, supplying either the snapshot's complete suspended-call descriptor or no descriptor when the snapshot owns no suspended child.
While restore remains prepared, the bridge shall not allocate a call id, drain start emissions, emit `playbook.call.started`, invoke `callPlaybook`, publish pending identity, or attach ordinary child-abort settlement.
Where a suspended-call descriptor was supplied, exactly one reconstructed `playbook` actor shall claim its call id, source state, target playbook, exact handed-off text, child session id, and optional positive turn id; a mismatched or second claim shall reject as a control-plane error.
Where no suspended-call descriptor was supplied, any reconstructed `playbook` actor invocation shall reject rather than opening a child.
Only `confirmRestore` after complete actor validation shall publish the claimed pending identity and arm its ordinary resume and abort behavior; it shall reject an unclaimed descriptor or a prior failed claim, while a prepared zero-call restore shall confirm only when no nested actor appeared.
Before confirmation, `abortPending`, disposal, or an aborted reconstructed invocation shall roll back a provisional claim locally, reject its actor logic, and release its provisional used call id without emitting a finish boundary or aborting the authoritative child.
After confirmation, the eventual exact child result shall use the ordinary resume path, emit the one matching `playbook.call.finished` under the original call and turn ownership, and settle the reconstructed actor exactly once.
If child abort cleanup rejects while the call is suspended, the bridge shall
drop each rejection exactly identical to an applicable abort reason; if any
distinct rejection remains, it shall emit the paired error finish and reject
parent disposal with the original distinct cleanup error, or the aggregate of
multiple distinct failures, rather than swallowing it as an ordinary
nested-call rejection.
The delivery handoff has its own validation and precedes this result's routing [[playbook-runtime-114](#playbook-runtime-114)].

#### playbook-runtime-83

Where a linked runtime settles a public boundary at a final state whose `meta.playbook` declares `terminal`, the runtime shall publish that state's compiled terminal record on the terminal run result — its `stateId`, the declared `kind`, and its authored description when the state declares one [[playbook-runtime-41](#playbook-runtime-41)] — for the host to relay onto that child's `ok` call result [[playbook-captain-29](playbook-captain.md#playbook-captain-29)]:

- the kind is artifact metadata read from the reached state, never from an agent reply, the child's output, or a runtime-invented classification;
- a final state declaring no kind shall publish no record;
- a declared kind other than `success` or `failure`, a declaration on a state that is not final, or a delivered record whose members are not exactly a nonempty `stateId`, that same kind union, and an optional string `description` shall be a control-plane error rather than an authored child outcome, refused at runtime construction for the artifact's own declaration and at the delivery boundary for a received one.

#### playbook-runtime-84

Where a compiled FSM recovers from a nested call rather than parking, its `invoke.onError` first arm shall accept exactly an `Error` carrying a validated public child result that is `status: 'aborted' | 'error'` or `status: 'ok'` whose terminal kind is `failure` [[playbook-runtime-42](#playbook-runtime-42)], and shall record the child's own evidence — the compact error for the first two shapes and the child's output for the third — while a later fallback arm retains the control-plane error and routes to the recoverable failure state.
`invoke.onDone` shall prove only successful bridge delivery without a declared child failure and shall deliver the child's output for the caller's explicit source-authored acceptance or relay predicates, which the caller shall enforce before continuing.
A caller shall neither invent predicates from a callee's implementation nor use output fields to override the child's compiled terminal kind.

### Delivery evidence

#### playbook-runtime-112

Where a schema-`4` artifact declares a delivery milestone, the runtime shall establish it only on the declared completion arm that actually executes, with identities captured at acceptance:

- The declaration is an action on a specific invoked actor's `onDone` arm, `{ type: 'playbook.deliveryMilestone', params: { key, meaning, complete, identifiers, scriptExit? } }`. The local `key` matches `[a-z][a-z0-9-]*`, `meaning` is nonblank authored text, and `complete` is a boolean. The ordered `identifiers` list contains at least one exact `{ name, from, path }` selector, with distinct nonblank string names, `from` equal to `'context'` or `'result'`, and a nonempty list of nonblank string path segments. Each segment selects an own data property of a plain object.
- A governed player arm qualifies only when its `playbook.acceptedOutcome` is confirmed on that same arm [[playbook-runtime-81](#playbook-runtime-81)]. A `result` selector there may read only the reconciled non-presentation fields [[playbook-runtime-77](#playbook-runtime-77)] or their members. Context identities on that arm shall come from those fields or previously validated pins.
- A script arm qualifies only when it is guarded on a declared script result and receives that result for a successful exit. Its declaration requires `scriptExit: 0`, a member forbidden on other arms. Its identifiers shall read pinned context, which may hold the standard output that arm keeps [[playbook-runtime-116](#playbook-runtime-116)], and never the command text or its diagnostic record [[playbook-runtime-108](#playbook-runtime-108)].
- A nested playbook arm qualifies only after the bridge accepts its result [[playbook-runtime-42](#playbook-runtime-42)] and the arm's guard validates the caller's declared success and result contract [[playbook-runtime-84](#playbook-runtime-84)]. A `result` selector reads the child's validated output, including nested fields. Relaying the child's existing milestones is a separate declaration [[playbook-runtime-114](#playbook-runtime-114)].
- Apply the selectors upon confirmation of the declared transition, after its context assignments and before downstream work or public settlement. A missing, non-string, blank or unvalidated identity prevents the entire milestone. Retain earlier accepted evidence through later failure, including a failure during publication, within the same scope [[playbook-runtime-113](#playbook-runtime-113)]. State entry, a rejected guard, a reopened snapshot, a remote lookup outside the declared arm or a return from an undeclared call proves no milestone by itself.
- The shared factory shall validate and detach the exact plain-data declarations before interpreting the machine and reject a malformed declaration, an unsupported actor or an action outside its permitted arm. Milestone declarations are optional artifact metadata under schema `4`, ABI `1` [[playbook-runtime-50](#playbook-runtime-50)]. Their absence in an artifact asserts no milestone.

#### playbook-runtime-113

Where a linked runtime exposes delivery evidence, it shall keep the current run's detached, recursively frozen `PlaybookDeliveryRecord` with exactly `{ scopeId, milestones }` and make it available independently of terminal results:

- `scopeId` is an opaque UUID, fresh on each admitted new run [[playbook-runtime-104](#playbook-runtime-104)], including a new request admitted from failure. Install that fresh scope with no milestone before the new run proves anything or starts work. Retry, a refused entry, and a Boss reply keep the record.
- `milestones` is a list of exact `{ key, meaning, complete, identifiers }` records. The published `key` is the URI-component-encoded playbook id followed by `/` and the local key of [[playbook-runtime-112](#playbook-runtime-112)]. Each identifier has exactly `{ name, value }`, both nonblank strings, in declared order with unique names. In one scope the latest accepted milestone per key replaces the prior entry and moves to the end of the list. Once that key is complete, an incomplete occurrence cannot replace it, and a conflicting complete identity has no standing. Any complete milestone proves completion for that scope.
- On every snapshot export [[playbook-runtime-45](#playbook-runtime-45)], including recovery captures [[recovery-1](recovery.md#recovery-1)], include the record exactly when it holds a milestone.
- Before binding a restore [[playbook-runtime-45](#playbook-runtime-45)] or retained adoption [[playbook-runtime-65](#playbook-runtime-65)], validate any supplied record's closed shape and unique keys. Restore a nonempty record with exactly its captured scope and evidence. A snapshot without `delivery`, or with a valid record that holds no milestone, shall restore no proof in a fresh scope. Actor reconstruction and same-scope retry shall neither infer proof from live context nor discard accepted evidence by restoring an invocation checkpoint [[recovery-3](recovery.md#recovery-3)].
- The optional host-only `describeDelivery(): PlaybookDeliveryView` returns exactly `{ record, relay? }`, with `relay` as specified in [[playbook-runtime-114](#playbook-runtime-114)]. It exposes the last committed record without side effects from initialization until disposal begins, including when it holds no milestone, during an active boundary and after its rejection. When the runtime implements `describe()` [[playbook-runtime-52](#playbook-runtime-52)], it shall expose that same live view as `delivery` at the same position. The shared factory shall provide both the delivery view and the handoff where its artifact declares milestones or can invoke a nested playbook. Other runtimes may omit both and publish no live delivery member when they do.

#### playbook-runtime-114

Where the shell owns a child frame under a runtime call [[playbook-captain-29](playbook-captain.md#playbook-captain-29)], the runtime and shell shall project its current delivery record through that call and hand it off before return routing or frame disposal:

- An invoked `playbook` state may declare the exact metadata `meta.playbook.delivery: { relay: true }` under schema `4`, ABI `1` [[playbook-runtime-50](#playbook-runtime-50)] where the child's delivery is the caller's. Without that declaration the call credits nothing. The shared factory shall reject any other relay shape or a declaration on a state without the nested invocation.
- While a child remains on the stack, it owns its current record. The parent's delivery view publishes `relay` only for a declared relay with a suspended edge, as `{ callId, playbookId, childSessionId }` with the bridge-owned identities. The shell folds the exact active frame links from leaf to root, appending the child's milestones unchanged across declared relay edges. The same fold and key rules apply on handoff [[playbook-runtime-113](#playbook-runtime-113)].
- Where supplied, `readChildDelivery` [[playbook-runtime-34](#playbook-runtime-34)] shall synchronously return exactly `{ callId, playbookId, childSessionId, delivery }` for the calling frame’s current direct child linked by that call id. The `delivery` is the current fold rooted at that child, including an empty record, and the port returns `undefined` if the edge or a valid child record is absent.
- The optional host-only `acceptChildDelivery(input: PlaybookChildDelivery): void` accepts the same `PlaybookChildDelivery` shape. While the caller remains engaged, the shell shall capture and hand off the departing child's current record without an intervening child drive or restart, before it releases the frame or routes a result or error. This includes completion in the opening drive, a resumed call, an abort and a control-plane rejection. A return with no valid child record contributes none. When disposing the whole root, capture the live fold once before teardown; no caller handoff or resumption is needed.
- The handoff shall match the bridge-owned call and caller scope, using the shell's actual child frame for the opening call and requiring the exact bound child session for a suspended call. The shared bridge shall validate the shape, require the detached handoff to equal the current `readChildDelivery` value, and reject if the port or its value is absent. Repeating the identical handoff on the same live edge is idempotent. A stale, mismatched or conflicting handoff shall leave the record untouched and reject as a control-plane error. A subsequent malformed child result does not undo proof already handed off by the matching owned frame.
- Restore or adoption carries the captured evidence with its owning frame [[playbook-runtime-113](#playbook-runtime-113)] and uses the reconstructed call and child identities [[playbook-runtime-42](#playbook-runtime-42)] [[playbook-runtime-65](#playbook-runtime-65)]. A new run admitted inside the same still-engaged child replaces its scope [[playbook-runtime-113](#playbook-runtime-113)] while retaining the call and child session identities. Project and hand off only the child's new current record, even when empty, and reject a handoff from its previous scope even if the edge identities still match. Another call starts a distinct child frame and cannot accept a handoff under the earlier call's identity.
- Delivery handoff and live projection shall neither populate a `PlaybookCallResult` or `PlaybookRunResult` from proof nor alter whether a result resolves, rejects, suspends or resumes the actor [[playbook-runtime-41](#playbook-runtime-41)] [[playbook-runtime-42](#playbook-runtime-42)] [[playbook-runtime-83](#playbook-runtime-83)].

### Parked-session snapshot

#### playbook-runtime-45

Where a linked runtime implements the optional durable-session
capability of `@sublang/playbook/runtime`
([DR-031](../decisions/031-shared-captain-session-front-ends.md) §7),
the runtime shall implement `exportSnapshot` and `restore` together.
When `exportSnapshot` is called at a safe capture point — initialized,
not disposing or disposed, no active public boundary, and the root actor
quiescent with actor status `active` — it shall return a JSON-safe
`PlaybookRuntimeSnapshot` carrying schema version `5`, the session's playbook
id, the persisted machine snapshot
with any raw `Error` context value normalized to `{ name, message,
stack? }` and any record member whose value is `undefined` left out, the `roleResumeTokens` local-role resume-token projection, the trace/turn/judge-call/
player-call/playbook-call sequence counters, the direct-Captain-call
counter when the runtime supports direct Captain calls, the current normalized
state descriptor, and the pending Boss questions as `{ questionId, asker, question, sourceItem? }` entries whose `asker` is exactly `{ kind: 'captain' }` or `{ kind: 'role', roleId }`.
A question shall count as pending only while the machine awaits its reply in an authored reply-wait state, under one pendingness shared with the state telemetry a host ledger mirrors, so the ledger and this snapshot cannot disagree about the same fact: for a flat machine the shared factory interprets that wait is the singular canonical `awaitBossReply` state, for a machine it interprets through the parallel profile each keyed question pends only while its own authored wait is active under [[playbook-runtime-88](#playbook-runtime-88)], DECIDE's parallel branch waits included, and a context question a later state retains — the recoverable failure a resumed player reached included — shall export as no pending question, while linked machinery of an artifact's own counts the questions awaiting replies in its own authored wait states.
Where exactly one nested playbook call is suspended, that snapshot shall also carry its bridge-owned `callId`, `stateId`, `playbookId`, exact `text`, and `childSessionId`, enriched with the matching call-to-turn owner when present; export shall return `undefined` if the pending bridge identity, complete descriptor, or recorded call-to-turn ownership is absent or inconsistent.
Where no nested playbook call is suspended, the snapshot shall omit `suspendedCall`; at any other unsafe capture point `exportSnapshot` shall return `undefined`.
Public `exportSnapshot({child})` shall capture an exact bridge-owned child call during startup as well as suspension, without running the actor.
A direct-Captain-capable runtime shall persist the `captainCall` member of `sequences` in every exported snapshot.
The public `PlaybookRuntimeSnapshot` contract shall admit only schema version `5`, refusing any other by its number before binding, shall name its token member `roleResumeTokens`, shall permit the optional invocation checkpoint [[recovery-1](recovery.md#recovery-1)] validated before restoration [[recovery-2](recovery.md#recovery-2)], shall permit the optional `bossExchanges` of [[playbook-runtime-104](#playbook-runtime-104)], shall permit the optional `pendingSteps` and `stepGroups` of [[external-steps-4](external-steps.md#external-steps-4)], and shall permit an optional `suspendedCall` descriptor carrying `callId`, `stateId`, `playbookId`, exact `text`, `childSessionId`, and optional positive `turnId`.
The shared snapshot validator shall capture the complete supplied value once as detached frozen JSON and reject accessors and undeclared snapshot, sequence, pending-question, asker, exchange, pending-step, step-group, or suspended-call fields.
The optional `delivery` member shall be captured and validated with that same snapshot [[playbook-runtime-113](#playbook-runtime-113)].
The validator shall reject a suspended call unless its caller explicitly opts into handling it, its playbook-call counter is positive, its optional turn id does not exceed the turn counter, and its normalized state is active, quiescent, tagged `playbook.suspended`, and contains the descriptor's source state among its active state ids.
Conversely, the validator shall reject any snapshot whose normalized state is tagged `playbook.suspended` without a suspended-call descriptor.
When `restore` is called on an unused runtime instance with the same
immutable session identity the snapshot was exported under, the runtime
shall validate the snapshot's schema version and that its playbook id
equals `session.playbookId` — module identity stays a host check
([[playbook-cli-23](playbook-cli.md#playbook-cli-23)]) — bind the session, restore the
current detached `session.roleBindings`, the local-role token projection,
sequence counters, and prior-state descriptor, reconstruct the actor
from the persisted machine snapshot, and start it without emitting
`session.started`, transition traces, or human status, so the next
public boundary continues the session's contiguous trace sequence.
Before actor construction, `restore` shall prepare the shared nested bridge with the snapshot's suspended-call descriptor or an explicit absence and shall restore any descriptor's call-to-turn ownership before actor startup.
After actor startup, `restore` shall normalize the actual actor state using the prepared descriptor as pending identity, require it to equal the detached persisted state exactly, drain all suppressed startup work, and call `confirmRestore` as its final fallible step.
`restore` shall reject a schema or playbook-id mismatch, a snapshot
whose restored actor is not `active`, a persisted/actual state mismatch, an unclaimed or mismatched suspended call, an opaque nested invocation without a descriptor, and reuse of an initialized,
disposing, or disposed runtime, following the same failed-start cleanup
as `init` so provisional nested ownership rolls back without a duplicate start or finish and `dispose` remains callable.
The compiled default Captain runtime shall expose the shared factory's snapshot methods, while the Playbook Captain shell shall embed and restore that runtime snapshot only as part of its complete logical-session snapshot ([[playbook-captain-41](playbook-captain.md#playbook-captain-41)], [[playbook-captain-42](playbook-captain.md#playbook-captain-42)], [DR-031](../decisions/031-shared-captain-session-front-ends.md)).

### Retained-snapshot adoption

#### playbook-runtime-61

Where a linked runtime implements the optional adoption capability of `@sublang/playbook/runtime`, `adopt(session, snapshot, context)` shall be a third initialization path, distinct from `init` and same-engagement `restore`, that may bind a valid fresh `PlaybookSession` identity to the retained machine generation.
Every runtime the shared `createXStatePlaybookRuntime` factory constructs for a flat machine shall expose `adopt`, regardless of whether that artifact supplies retained-generation classification metadata; every runtime it constructs for a machine that declares a parallel state shall omit it, as linked machinery of an artifact's own may, and member absence shall be the capability boundary ([DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md) §2).
Before actor construction or any player-session-store, port, trace, status, or telemetry effect, adoption shall validate and detach the target session, the exact `PlaybookAdoptionContext` of [[playbook-runtime-65](#playbook-runtime-65)], and the runtime-visible portion of the structural envelope: a supported snapshot [[playbook-runtime-45](#playbook-runtime-45)], the target session's exact playbook id, the factory's already-validated artifact contract, and any supplied local-role binding set against the artifact's declared roles.
The host remains responsible for the generation envelope it alone owns — working directory, complete catalog-entry structure, and every retained frame's artifact schema — before it calls the runtime capability ([DR-038](../decisions/038-universal-run-resumption.md) §3).
After preflight, adoption shall reconstruct the actor from the persisted machine snapshot with inspection effects suppressed and shall rebuild a suspended nested call through the same prepared bridge transaction as live restore, except that [[playbook-runtime-65](#playbook-runtime-65)] supplies fresh target call and child identity instead of restoring source call-to-turn ownership: prepare and claim the rebased descriptor during actor startup, require an active normalized actor state equal to the retained state under that rebase, drain suppressed work, and confirm the bridge only as the final fallible step.
Adoption shall treat the retained snapshot's `roleResumeTokens` as inert during initialization: it shall neither pass them to a supplied `PlayerSessionStore.restore` nor seed runtime-private continuation from them ([[playbook-runtime-58](#playbook-runtime-58)], [DR-038](../decisions/038-universal-run-resumption.md) §4).
Any envelope, actor-state, or bridge mismatch on an otherwise unused runtime shall reject without a child-host call or playbook-call start/finish boundary, roll provisional ownership back through failed-start cleanup, and leave that runtime reusable after successful cleanup.
A successful adoption shall close `init`, `restore`, and `adopt` under the ordinary one-start runtime lifecycle.
Fresh adoption identity, counters, and trace lineage shall follow [[playbook-runtime-65](#playbook-runtime-65)].

#### playbook-runtime-63

When an adopted runtime invokes a local role, it shall take the player id and prompt identity from the target role binding [[playbook-runtime-15](#playbook-runtime-15)] and select continuation immediately before the start trace and host call from the supplied frame view of the adopted job’s ledger [[playbook-runtime-55](#playbook-runtime-55)] [[playbook-captain-47](playbook-captain.md#playbook-captain-47)].
The start trace and host call shall use the selected token or explicit `false` [[playbook-runtime-37](#playbook-runtime-37)], and a validated replacement token shall update that same view [[playbook-runtime-58](#playbook-runtime-58)].
The retained runtime snapshot’s role-token projection shall remain inert [[playbook-runtime-61](#playbook-runtime-61)].
Where the target session supplies no `PlayerSessionStore`, adoption shall leave runtime-private continuation empty, so the first post-adoption call starts fresh ([[playbook-runtime-38](#playbook-runtime-38)]).

#### playbook-runtime-65

Where a runtime adopts a retained snapshot under [[playbook-runtime-61](#playbook-runtime-61)], the required `PlaybookAdoptionContext` shall be a detached closed-schema value whose `sourceSessionId` names that retained frame's source runtime session, whose `sourceGenerationId` names the retained stack root frame's source `rootSessionId` from [[playbook-captain-41](playbook-captain.md#playbook-captain-41)], whose `targetChildSessionId` is present exactly when the snapshot carries a suspended call, and whose optional `sourceSequence` is a positive safe integer.
The target `sessionId` and `rootSessionId` shall differ respectively from those source identities, `sourceSessionId` shall equal `sourceGenerationId` exactly when the target session is a root frame, and a supplied target child identity shall differ from every source and target identity visible to that frame; an empty, accessor-backed, unknown, missing, extra, or inconsistent adoption-context member shall reject during [[playbook-runtime-61](#playbook-runtime-61)] preflight.
Adoption shall not restore any source sequence counter: the fresh target trace, turn, judge-call, player-call, supported direct-Captain-call, playbook-call, and apply-call counter spaces shall start at zero.
Before its session-start trace, a retained snapshot with no suspended call shall leave the target playbook-call counter at zero; where it has one, adoption shall consume the fresh `playbook-1` target call id, replace the descriptor's source child id with `targetChildSessionId`, omit the source `turnId`, and set the target playbook-call counter to one, without changing the opaque persisted machine state or invoking the child host.
The target runtime shall emit exactly one `session.started` trace as sequence `1` before actor startup, carrying its adopted normalized `state` and optional `stateId` plus the exact nested `adoption` object below, with no `turnId`; a suspended adoption shall additionally carry target call id `playbook-1` as the event's top-level `callId`:

| Adoption shape | Exact `adoption` payload |
| --- | --- |
| No suspended call | `{ sourceSessionId, sourceGenerationId }` |
| Suspended call | `{ sourceSessionId, sourceGenerationId, sourceCallId, sourceChildSessionId, targetCallId: 'playbook-1', targetChildSessionId }` |

Either payload shall also carry optional `sourceSequence`, the source session's trace sequence at which the adopted generation was captured, a positive safe integer taken from the adoption context where it supplies one [[troubleshooting-2](troubleshooting.md#troubleshooting-2)].

Only after that start trace shall actor startup and bridge confirmation commit the adopted state; a later reconstruction mismatch shall perform failed-start cleanup with one best-effort target `session.disposed`, while a preflight rejection shall emit no target trace.
After successful adoption, the immediate export shall therefore carry trace sequence `1`, zero fresh turn, judge, and player counters, zero direct-Captain counter when supported, and playbook-call sequence zero or one according to the table; every later target boundary shall allocate from those fresh counters rather than continue any source id or sequence ([DR-038](../decisions/038-universal-run-resumption.md) §5).
Same-engagement `restore` shall remain trace-silent and shall preserve the snapshot's exact identities and counters under [[playbook-runtime-45](#playbook-runtime-45)].

### Control surface

#### playbook-runtime-52

Where a linked runtime implements the optional control-surface
capability of `@sublang/playbook/runtime` —
[DR-029](../decisions/029-session-scoped-conversational-captain.md)
and [slc/link.md](../../slc/link.md#control-surface-optional) — it
shall implement `describe` and `apply` together, and every runtime the
shared `createXStatePlaybookRuntime` factory constructs shall implement
the pair. The capability shall be feature-detected by member presence
like the parked-session snapshot capability, changing no runtime ABI
and no artifact or snapshot schema ([[playbook-runtime-50](#playbook-runtime-50)]); a runtime
without the pair advertises no actions and plain text delivery is the
only verb against it.
Per [DR-019](../decisions/019-shared-linked-runtime-factory.md) and [DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md), the
shared factory supports flat single-region FSMs plus the root parallel states of [[playbook-runtime-87](#playbook-runtime-87)]: it shall reject at
construction any machine that declares no root states, any `type: 'parallel'` state not of that compiled shape, any other compound state,
and any root state
whose `meta.playbook.stateId` is not a string equal to its state key —
a missing identity included — so every
snapshot outside a parallel state exposes exactly one playbook state id under the one identity
the factory's state lookups index by.
The shared factory shall also reject at construction any supplied `unfinishedFinalStateIds` member containing an id that does not name a root `type: 'final'` state, without inferring which final outcomes leave the procedure unfinished ([slc/link.md](../../slc/link.md#output)).
When that member is supplied, every runtime the shared factory constructs shall expose `retainedGenerationMetadata` ([[playbook-runtime-34](#playbook-runtime-34)]) as an immutable copy whose `unfinishedFinalStateIds` preserve the declaration exactly, including an explicitly empty set; when the member is omitted, the marker shall be absent, so the link declaration by itself grants no runtime capability.
A state whose source declares no description remains fully usable: the
runtime shall normalize, enter, and settle it like any described state,
merely carrying no `stateDescription` downstream.
`describe()` shall be side-effect free — no trace, status, telemetry,
or machine movement — and shall throw before `init`, while another
public boundary is active, and once disposal begins. It shall return a
detached view carrying the current normalized state descriptor, the
state description defined below, the
runtime-authored context projection defined below, the pending Boss
questions with their stable ids — pending on the same Boss-reply-wait
terms as the exported snapshot ([[playbook-runtime-45](#playbook-runtime-45)]), so a failure
reached after an answered question describes none — the last recorded
error in normalized
`{ name, message, stack? }` form, carrying its cause at the failure state
[[playbook-runtime-96](#playbook-runtime-96)], and the currently valid actions.
The view's `stateDescription` shall be the runtime's own Boss-facing
statement of what its current state means, written from the same source
state descriptions the action labels are written from, so a controller
host has grounding it can speak from without reading an internal
identifier ([[captain-playbook-5](captain-playbook.md#captain-playbook-5)],
[[playbook-captain-9](playbook-captain.md#playbook-captain-9)]). A state whose source
declares no description shall carry no `stateDescription`: the runtime
shall not promote a state id into a description, so a host is never
handed an identifier dressed as meaning.
The view's `context` shall be an explicit projection the linked
runtime authors — the FSM context members it names, in the order it
names them — and shall never be an allow-by-default serialization of
the FSM context. Only the runtime knows which of its context members
are safe and relevant for a controller prompt, while the host that
receives the view cannot inspect an opaque blob for the player
rosters, option values, and raw player output its own prompts must
exclude ([[playbook-captain-9](playbook-captain.md#playbook-captain-9)]); exporting by
default therefore makes the two obligations unsatisfiable together,
and every member added to an FSM later inherits the wrong default. A
runtime that names no member shall carry no `context`, so a member is
private until an artifact names it. A named member shall still be
sanitized — raw `Error` values normalized, a value that cannot be made
JSON-safe dropped rather than thrown — and the two members the view
surfaces first-class, the pending Boss question and the last error,
shall not be nameable; a projection naming either shall fail runtime
construction rather than be silently ignored.
Actions shall derive from the live snapshot only at the safe capture point [[playbook-runtime-45](#playbook-runtime-45)] and shall be empty elsewhere.
A failed invocation shall offer only the checkpoint-based retry [[recovery-3](recovery.md#recovery-3)], which continues a player step's open call only after an exchange has started [[call-continuation-15](call-continuation.md#call-continuation-15)]; no captured position means no retry, and legacy `entryEvent.contextField` metadata shall have no effect.
For each registered resumable state whose `BOSS_INTERRUPT` with `targetId` and no optional text is accepted, guards included, the runtime shall advertise `jump:<stateId>`, a failed attempt that did work included.
Where the assessment of a saved reply is offered [[recovery-10](recovery.md#recovery-10)], it shall be listed before the retry.
Each action shall be exactly a stable id and a label from the actual source or jump-target description; `apply` shall neither invent free text nor classify Boss input.
A label shall never fall back to an identifier, and a candidate whose
label could only be one shall be excluded on the same terms as one whose
payload cannot be sourced. The label is the only Boss-facing name the
action has: a controller host is required to name an executed or refused
action by it and never by the action id
([[playbook-captain-34](playbook-captain.md#playbook-captain-34)]), so a label that
*is* the target id or the replayed event type makes that substitution a
no-op and puts a machine identifier into Boss-facing text
([[captain-playbook-5](captain-playbook.md#captain-playbook-5)]). A jump whose
target publishes no description shall therefore not be advertised —
borrowing another state's description would name the wrong state — and a
retry shall not be advertised when its invocation source has no description.
`apply({ actionId, key, signal, followUp?, automatic? })` shall revalidate against the live
state and settle `{ disposition: 'rejected', reason }` with no effect
when the action is not currently advertised, when it carries a `followUp` that is blank or accompanies any action but the retry that continues a player step's call, whose next exchange carries it as its follow-up [[call-continuation-15](call-continuation.md#call-continuation-15)], or when it carries an `automatic` that is not `true`, that accompanies a jump or a step which waits for Boss [[recovery-33](recovery.md#recovery-33)], or that finds the allowance of the call it would continue spent [[call-continuation-12](call-continuation.md#call-continuation-12)]; an accepted action shall
execute at most once per idempotency `key`, driving the validated event
through the same actor drive, boundaries, and emissions as a Boss turn,
and settle `executed` with the projected run result or `failed` with
the normalized error when the run parks in the failure state, aborts,
or a post-acceptance control-plane error lands (effects may exist).
The receipt shall be recorded under its key at acceptance, before the
settlement emissions, and a repeated key shall return the recorded
receipt verbatim with no revalidation, no execution, and no new trace
pair.
Acceptance is also the line past which `apply` shall not throw: the
action may have run, and a caller handed an exception instead of a
receipt is left with an effect it cannot record and a key it will not
reuse. Publication — the `apply.finished` emission — is the second such
line, and it is what decides which post-acceptance settlement failures
may change the receipt. A settlement failure after acceptance and
*before* publication — a rejecting emission drain — is one of the
post-acceptance control-plane errors above and shall settle the
`failed` receipt carrying its normalized error, replacing the receipt
recorded at acceptance, so that the finish trace, the returned receipt,
and any later replay of the key all report the same settlement.
A settlement failure at or after publication — a rejecting
`apply.finished` sink, or a drain that rejects after it — shall not
change the receipt: the disposition is already emitted, so no rewrite
can make the trace and the return agree, and a receipt is a statement
about the effect rather than about its telemetry. Such a failure is a
delivery failure, the run having succeeded and the ledger not having
heard of it — unless it is causally identical to the apply signal's own
abort reason, in which case it evidences the cancellation and is
dropped, not latched ([DR-036](../decisions/036-coherent-abort-settlement.md)); otherwise the runtime shall keep the published receipt, shall
return and replay exactly that receipt, and shall carry the delivery
failure on its emission-failure channel so it surfaces from the next
public boundary that drains rather than being discarded. Only
failures before acceptance surface by throwing, where no effect exists
and no receipt is owed. Only accepted receipts (`executed` or
`failed`) shall be recorded
and final for their key: a `rejected` receipt settles before acceptance
and shall record nothing, so a later call with that key revalidates
against the live state, traces its own pair, and may execute once the
action is advertised — while a call that threw before acceptance
(lifecycle misuse, invalid input, a pre-acceptance abort, or a rejected
start sink) shall likewise record nothing, so a later call with that
key may execute.
An abort that lands while the `apply.started` emission drains shall
settle before acceptance — no execution, no receipt, the machine
unmoved — with the pair finished `aborted` carrying the abort's
normalized error together with the canonical
rejected-before-any-effect receipt disposition and its reason, since
every apply finish adds the receipt disposition
([slc/link.md](../../slc/link.md#playbook-trace)).
A rejected `apply.started` sink shall likewise finish the pair
canonically: the best-effort `apply.finished` shall carry that same
rejected-before-any-effect disposition with its reason alongside the
transport error, and no apply finish shall carry a start-only field
such as `stateId`.
When the trace sink rejects that abort finish, the sink failure shall
surface from the boundary in place of the abort reason — matching the
settlement-drain precedence of the other public boundaries — while
the call still settles pre-acceptance: no receipt recorded, the key
free to execute later. `apply`
shall share the single active-boundary sentinel with `handleBossInput`
and `resumePlaybookCall`, shall honor its `AbortSignal` exactly as a
Boss-turn signal, and shall trace as the paired `apply.started` /
`apply.finished` events of
[slc/link.md](../../slc/link.md#playbook-trace) carrying the action id,
idempotency key, and — on finish — the receipt disposition with its
reason, normalized error, or projected run result, under a
session-unique `apply-<n>` call id whose counter restores from the
persisted trace floor. Recorded receipts and the recorded last
classified event shall stay process-local: the durable runtime snapshot
persists neither.

#### playbook-runtime-96

The runtime shall decide one failure cause `{ code, evidence }` where each failure is decided and attach it to the error it marks as the FSM failure, so a parked failure is never unexplained ([DR-063](../decisions/063-failures-explain-themselves.md)):

| Code | Decided when | Evidence |
| --- | --- | --- |
| `judge-failed` | a judge call failed, its reply stayed invalid or refused after one correction, or the machine's guard refused a saved result | `reason`, `error?` |
| `no-outcome` | a player's call stopped or parked after an empty reply, a reply read as not yet an outcome, or one no outcome can fit [[call-continuation-7](call-continuation.md#call-continuation-7)] | `reply`, `account?` |
| `player-failed` | a player call errored or reported an `error` result | `roleId`, `playerId?`, `error`, `errorCode?` |
| `aborted` | the turn's signal aborted the work, or a player or Captain call reported an `aborted` result | none |
| `child-failed` | a nested playbook's failed result reaches its caller [[playbook-runtime-42](#playbook-runtime-42)] | `playbookId`, `cause?` |
| `runtime-defect` | any failure with no more specific cause | `reason` |

- `error` is `{ name, message }`, `reason` a nonempty string, `reply` one of `empty`, `not-yet`, and `none-can-fit`, `account` the reading's nonempty text, and a `child-failed` `cause` nests at most four deep.
- `assertPlaybookFailureCause` shall accept exactly the members its code names and reject every other value, so an unrecognized shape is omitted rather than published.
- The `aborted` cause is decided once per player, direct-Captain, or script step, wherever within the step the signal's own stop lands — its entry drain, its started trace, the host call, its adjudication, or its progress record — so the failure the step parks on that reason carries it whichever call it ends.
- A normalized error shall carry `cause` exactly when its underlying error carries one the validator accepts, so the cause reaches the failed state's status data [[playbook-runtime-3](#playbook-runtime-3)], its transition and settled-input telemetry [[playbook-runtime-14](#playbook-runtime-14)] [[playbook-runtime-37](#playbook-runtime-37)], the run result and control view [[playbook-runtime-52](#playbook-runtime-52)], and the exported snapshot [[playbook-runtime-45](#playbook-runtime-45)] a restart reads; where the thrown value itself cannot carry the cause, or the machine keeps a value of its own in its place as `lastError` — such as a compiled machine's JSON-safe `{ name, message }` record — each of those surfaces still publishes the cause the runtime decided for the error whose transition parked the machine, for as long as that failure stands.

## Verification

### playbook-runtime-115

When an integration suite drives schema-`4` linked machines through the shared runtime and nested bridge, it shall verify this delivery evidence matrix:

| Scenario | Required observation |
| --- | --- |
| Accepted player arm, zero-exit script arm with an assignment to a context pin, and a validated child success arm going directly to final | Each authored milestone captures only its selected identities after assignment or from validated output, before later work or public settlement [[playbook-runtime-112](#playbook-runtime-112)] [[playbook-runtime-113](#playbook-runtime-113)]. |
| Undeclared or rejected arm leading to the same state, missing pin, forged text or standard output the step does not keep, script exit failing or aborted, invalid child output, and malformed artifact declaration | No unproved milestone is recorded and malformed declarations are rejected before execution [[playbook-runtime-112](#playbook-runtime-112)]. |
| Partial publication followed by repair and confirmed delivery, then a fixture step parked by a no-outcome failure or a control-plane rejection | The view and exported snapshot at a safe position retain the scoped, immutable record, updated identities and sticky completion, with no synthetic terminal evidence [[playbook-runtime-113](#playbook-runtime-113)] [[playbook-runtime-114](#playbook-runtime-114)]. |
| Child on the stack, returned in the opening drive, or resumed later, including a child that proved delivery but whose subsequent boundary or bridge result is rejected | A live relay and its matching handoff project the same evidence before routing on each path, and leave unchanged the original result or control-plane rejection [[playbook-runtime-114](#playbook-runtime-114)]. |
| Restore and adopt an owned suspended edge, then restart its child before any new proof | The captured evidence follows its owning frame on restore and adoption. The same call and child session identities survive restart, and the live fold and current handoff carry only the child's new scope. Handoff validation reads the current record through `readChildDelivery` [[playbook-runtime-34](#playbook-runtime-34)], accepts the new empty record, and rejects evidence from the prior scope [[playbook-runtime-114](#playbook-runtime-114)]. |
| Read child delivery through the Captain shell across two nested edges and child return | The port returns the matching direct child's identities and current delivery and returns `undefined` for an unowned or returned call [[playbook-runtime-34](#playbook-runtime-34)] [[playbook-runtime-114](#playbook-runtime-114)]. |
| Export and round-trip safe and recovery snapshots for an empty record and one with milestones | An empty record remains visible through the read-only live view and exports without a `delivery` member. The other exports and restores the exact captured scope and milestone order [[playbook-runtime-113](#playbook-runtime-113)]. |
| Restore and adopt a snapshot without `delivery` and one with a valid explicitly empty record, with a prior proof-bound offer | Both reconstruct an empty live record in a fresh scope, infer no proof from machine context, omit `delivery` on re-export and invalidate the prior offer [[playbook-runtime-113](#playbook-runtime-113)]. |
| Retry, refuse a new entry or accept a Boss reply, then separately admit a new request from failure or start another run in the same runtime | The first three retain the scope and evidence, including through checkpoint reconstruction. Each admitted run replaces the scope and its milestones before new work, leaving any prior proof-bound offer stale and omitting `delivery` at the next safe export if the new record is still empty [[playbook-runtime-113](#playbook-runtime-113)]. |
| Malformed snapshot record or a runtime without the optional capability | Invalid records are refused before state binding and an absent capability contributes no delivery proof [[playbook-runtime-113](#playbook-runtime-113)]. |

### playbook-runtime-93

When the integration suite resumes maintained players after clarification, it shall verify the selected live conversation receives no repeated pending question, a fresh conversation receives the correctly attributed question, labeled original task text occurs once, all supplied task-context relays remain on both paths, and emitted call traces match the prompt sent [[playbook-runtime-92](#playbook-runtime-92)].

### Runtime

#### playbook-runtime-17

When a fresh nonempty turn is driven through CODE, REVIEW, or DECIDE with fake ports, the test suite shall fail unless the runtime sends its deterministic initial event with the exact Boss text, makes no classifier call, and drives to a quiescent, suspended, failed, aborted, or terminal result (verifying [[playbook-runtime-1](#playbook-runtime-1)] and [[playbook-runtime-11](#playbook-runtime-11)]).

#### playbook-runtime-18

When the per-turn `signal` aborts mid-`callPlayer`, the test suite
shall fail unless the runtime drives the FSM to the failure state
with `lastError` populated, the port-observed combined signal aborts, and the
method waits for quiescence and paired emissions before returning. A deferred
Captain call and deferred child opening shall prove that no later state,
status, or trace mutation occurs after return.
When the abort lands while a classifier judge call's own
`judge.call.started` emission drains (fired from the trace sink), the
suite shall fail unless no host judge call starts, the pair finishes
`aborted`, the FSM stays unmoved, and the turn settles as an abort (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When the aborted turn's player port rejects with a fresh error that is not the exact signal reason — `AbortError`-named or not — the suite shall fail unless the public method rejects with that error and the call pair finishes `error`; when the rejection is the exact signal reason, the suite shall fail unless the turn settles as an abort (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
Before a turn's outcome is computed, when its trace sink rejects with the exact signal reason, the suite shall fail unless the turn settles as an abort; when the sink rejects with a distinct failure, the suite shall fail unless the public method rejects with that failure (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When an FSM action throws a distinct error synchronously — abort coincident or not — the suite shall fail unless the public method rejects with that error and no unhandled actor error escapes after the method returns (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When a turn aborts while a script actor's command runs, the suite shall fail unless the turn settles as an abort only after the detached shell has exited, every process-group member is dead at settlement, and no script-executed status was emitted — both when the shell itself traps `SIGTERM` so only the escalated group `SIGKILL` ends it, and when the shell exits cooperatively on the group `SIGTERM` while a backgrounded descendant ignores it; when the abort lands only after the shell's exit — a `TERM`-immune same-group descendant having outlived that exit — the suite shall fail unless the public turn resolves with the structured `aborted` outcome only after every group member is dead, the machine does not reach its terminal state, and no script telemetry is emitted; the suite shall not require suppression of a script emission already in flight when the abort landed. The suite shall further fail unless only `ESRCH` confirms disappearance and a persistent signalable group, `EPERM`, or another liveness-probe failure produces a distinct bounded teardown control error instead of the exact abort reason (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When a started-trace sink cancels the turn and rejects with the exact signal reason at the player, judge, Captain, or nested-playbook boundary, the suite shall fail unless no host call begins, the pair finishes `aborted`, and the turn settles as an abort rather than rejecting (verifying [[playbook-runtime-13](#playbook-runtime-13)] and [[playbook-runtime-37](#playbook-runtime-37)]).
When a call's `ok` finish was recorded before its sink cancelled the turn and rejected with the exact applicable reason, the suite shall fail unless that recorded `ok` finish remains the pair's only finish and the enclosing turn settles through ordinary abort precedence rather than latching the sink rejection (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When a nested invocation starts under signal A and later settles under resume signal B, the suite shall fail unless its immutable classifier recognizes either signal's exact reason at every finish, drain, control, background, and actor-settlement latch; it shall further fail unless an exact-reason abort-cleanup rejection is filtered before distinct cleanup failures are preserved or aggregated (verifying [[playbook-runtime-13](#playbook-runtime-13)] and [[playbook-runtime-42](#playbook-runtime-42)]).
When an invocation-owned background transition emission rejects, the suite shall fail unless an exact invocation reason is dropped and the next unrelated boundary settles cleanly, while a distinct stored rejection surfaces from the next drain even if that later boundary uses the same object as its abort reason (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When a machine completes to its terminal state while the turn or resume signal also aborts, the suite shall fail unless the boundary settles `terminal` with the machine's output rather than `aborted` (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When the `boss.input.settled` sink aborts the boundary and rejects with that exact reason after the outcome is computed, the suite shall fail unless the computed outcome is returned unchanged and the next unrelated boundary settles cleanly (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When `resumePlaybookCall` is invoked with an already-aborted signal, the suite shall fail unless the child result is not delivered, the pending call survives, the boundary settles `aborted`, and a later resume with the same call id and a fresh signal delivers to terminal (verifying [[playbook-runtime-42](#playbook-runtime-42)]).
When `handleBossInput` is invoked with an already-aborted signal, the suite shall fail unless only the received/settled Boss boundary is recorded, no text is classified, no host call or script starts, the machine stays unchanged, and the boundary settles `aborted` (verifying [[playbook-runtime-13](#playbook-runtime-13)]).
When an apply has been accepted but a settlement sink rejects before receipt publication, the suite shall fail unless the exact apply abort reason and a distinct rejection alike fold into the current `failed` receipt, which is published, returned, and replayed without carrying either failure to a later boundary (verifying [[playbook-runtime-52](#playbook-runtime-52)]).
When an `apply.finished` delivery rejection is causally identical to the apply signal's abort reason, the suite shall fail unless the published receipt stands and the next unrelated public boundary settles cleanly; a distinct delivery failure shall still surface from that next boundary's drain (verifying [[playbook-runtime-52](#playbook-runtime-52)]).
When a machine's initial state entry action throws during `init`, the suite shall fail unless `init` rejects with that error, one best-effort `session.disposed` boundary follows the attempted `session.started`, and a subsequent `init` whose start does not throw succeeds (verifying [[playbook-runtime-37](#playbook-runtime-37)]).
Where a linked runtime builds its own actor rather than using the shared factory, when the abort-settlement verification runs, the suite shall drive that runtime's applicable exact-identity classification, ordinary settlement precedence, immutable invocation-and-resume provenance, pre-aborted entry refusal, active-boundary lifetime, and emission-ownership cases and shall fail unless each satisfies [[playbook-runtime-13](#playbook-runtime-13)], [[playbook-runtime-37](#playbook-runtime-37)], [[playbook-runtime-41](#playbook-runtime-41)], and [[playbook-runtime-42](#playbook-runtime-42)].

#### playbook-runtime-19

When a Boss turn is classified as `BOSS_INTERRUPT` with a valid
`targetId`, the test suite shall fail unless the FSM is redirected
to the named state and `handleBossInput` returns (verifying [[playbook-runtime-11](#playbook-runtime-11)]).

#### playbook-runtime-20

When the integration suite drives transition and status profiles, it shall fail unless every case in this matrix holds:

- Every runtime emits `playbook.fsm.state` telemetry for each transition, normalizes transition and failure errors, and preserves enqueue order, single-flight emission, contiguous trace sequence, and trace-before-actor-call ordering (verifying [[playbook-runtime-14](#playbook-runtime-14)]).
- A factory-backed fixture with complete `roleStates` and no status override emits the bare classification before dispatch, only metadata-backed `⤷ <Role>: <label>` entries, exact `→ <acceptedOutcome>` from confirmed evidence with no tally, rider, or leading whitespace, the compact-data failure marker, and both exact Boss-wait lines, while idle, terminal, and unlisted states produce no canonical fallback (verifying [[playbook-runtime-3](#playbook-runtime-3)] and [[playbook-runtime-14](#playbook-runtime-14)]).
- A factory-backed fixture with missing or incomplete `roleStates` rejects during construction even when a status override exists, before machine interpretation or a host call (verifying [[playbook-runtime-57](#playbook-runtime-57)]).

#### playbook-runtime-109

When the runtime suite runs real commands through a player-and-script machine, it shall fail unless every case in this matrix holds:

| Command | Required record | Verifying |
| --- | --- | --- |
| Writes alternately to stdout and stderr, exiting zero or nonzero | One `playbook.script` event after the status line, with exactly the seven fields, the command as the shell ran it, the writes in order, `outputTruncated` false, that exit status, and a whole non-negative `durationMs` | [[playbook-runtime-108](#playbook-runtime-108)] |
| Writes to `/dev/stderr` and to `/dev/stdout` by path | Exit status zero and both texts in `output` | [[playbook-runtime-108](#playbook-runtime-108)] |
| Prints its parent, writes to both paths, and exits nonzero, under a host process of its own that can make the pipe and under one whose temporary directory does not exist | That exit status and both texts under either host; off native Windows, the host as the parent under the first alone | [[playbook-runtime-108](#playbook-runtime-108)] |
| Is ended by a signal, on a host other than native Windows | `exitStatus` `1`, the earlier write recorded, and the nonzero guard | [[playbook-runtime-108](#playbook-runtime-108)] |
| Writes exactly 16384 bytes, and one byte more | Those bytes with `outputTruncated` false, and the last 16384 with it true | [[playbook-runtime-108](#playbook-runtime-108)] |
| Leaves a descendant holding the pipe that writes again only once the step has settled | Only the earlier write recorded, and the later write succeeding | [[playbook-runtime-108](#playbook-runtime-108)] |
| The same, under each of those two hosts, which exits when the run ends, the descendant writing only after that exit | The later write succeeding | [[playbook-runtime-108](#playbook-runtime-108)] |
| Writes a marker text and exits nonzero, then runs again on the next turn | The marker absent from every player and judge prompt, status line, other telemetry event including `playbook.trace`, run result, saved step record, and exported snapshot | [[playbook-runtime-108](#playbook-runtime-108)] |
| Writes more than 16384 bytes ending in multibyte characters | Exactly the last 16384 bytes less a leading partial character, with `outputTruncated` true | [[playbook-runtime-108](#playbook-runtime-108)], [[playbook-runtime-111](#playbook-runtime-111)] |
| Writes invalid UTF-8 and NUL bytes | U+FFFD for each invalid sequence and no NUL | [[playbook-runtime-111](#playbook-runtime-111)] |
| Writes a byte that is not UTF-8 and then, on the same line, more than 16384 bytes of multibyte characters, on a host with no code page for script output | The kept whole characters alone: the one the cut split is dropped and leaves no U+FFFD | [[playbook-runtime-111](#playbook-runtime-111)] |

#### playbook-runtime-119

When the runtime suite runs real commands through a machine whose script invocations carry the command as written, it shall fail unless every case in this matrix holds (verifying [[playbook-runtime-118](#playbook-runtime-118)]):

| Invocation | Required outcome |
| --- | --- |
| Values, under names of letters, `-` and `#`, holding quotes, command substitutions, backslashes, newlines, `$&` and another placeholder of the command, one of them named twice, and an empty value | The command receives each exactly and runs none of it, and the `playbook.script` event carries the command as executed |
| A value the command names is absent, is `null`, is a number, or holds a NUL | The step rejects naming the placeholder, with no start recorded, no process started, no file written and no `playbook.script` event |
| A value the command does not name is absent | The command runs |
| None: a player step whose prompt names `<command>` beside an input of that name, and a direct-Captain step whose input is named `role` | The agent and the step's checkpoint receive the composed prompt, and no process starts |
| No `values`, with and without a placeholder in the command, or a list as `values` | The step rejects naming the missing record, with the same effects absent |
| A step rejected for an absent value, or one with a saved result, restored from its checkpoint | Restoration accepts the invocation; the retry rejects the first again and delivers the second's result without running its command |

#### playbook-runtime-121

When the integration suite binds a session without a `cwd` to a machine that runs a script step, it shall verify that the runtime refuses it before the command, any trace or any other host call, that a machine without one accepts it, and that a relative `cwd` is refused for both (verifying [[playbook-runtime-120](#playbook-runtime-120)]).

#### playbook-runtime-123

When the runtime suite runs a script step in a session whose folder was removed, and one with no `sh` on `PATH`, under a host that can make the pipes and under one whose temporary directory does not exist, it shall verify that each step rejects with its exact sentence and emits no `playbook.script` event (verifying [[playbook-runtime-122](#playbook-runtime-122)]).

#### playbook-runtime-117

When the runtime suite runs real commands whose script invocation keeps its standard output, under a host that can make the pipes and under one whose temporary directory does not exist, it shall fail unless every case in this matrix holds (verifying [[playbook-runtime-116](#playbook-runtime-116)]):

| Command | Required outcome |
| --- | --- |
| Writes to both streams by descriptor, and to standard error also by path, exiting zero or nonzero | `stdout` holds the standard output alone, beside that status and its guard, and the event's `output` holds the standard error alone |
| Writes nothing, or a byte order mark, CRLF line ends, multibyte text and trailing newlines | `stdout` equals those bytes read as UTF-8 |
| Writes exactly 16384 bytes, and one byte more | The first is kept whole; the second rejects the step after the command's later effect and the event |
| Writes an invalid UTF-8 sequence, or a NUL | The step rejects after the event |
| Leaves a descendant that closes the stream after the shell's exit, one that holds it past 5 s, and one that closes it past 5 s while the host still takes the step's status line | The first is kept whole; the others reject the step though the bytes read end in a NUL |
| Leaves a descendant that writes to both streams after the capture of [[playbook-runtime-108](#playbook-runtime-108)] has ended and then closes them | `stdout` is kept whole, and the event's `output` lacks the late standard error (verifying [[playbook-runtime-108](#playbook-runtime-108)]) |
| Writes text that ends in a NUL and goes on after the stream failed or closed early in the runtime | The step rejects as unread to its end |
| Goes on after the process that copies its standard error was killed | `stdout` is kept whole |
| Is aborted while it runs | The invocation rejects with the signal's reason |

When the same suite relays a kept output through the machine, it shall verify the exact value in a later player prompt and as one shell word in a later command, in the saved step record, and after a restart from that record that runs the command no second time; it shall verify that restoration refuses a saved result whose `stdout` is missing, not a string, past 16384 bytes, not well-formed text, holding a NUL, or present where the invocation keeps none (verifying [[playbook-runtime-116](#playbook-runtime-116)]).

#### playbook-runtime-110

Where the suite runs on native Windows whose system locale has one of the code pages 874, 932, 936, 949, 950, and 1258 as both its ANSI and OEM code page, when scripts write in that code page, it shall fail unless every case in this matrix holds (verifying [[playbook-runtime-111](#playbook-runtime-111)]):

| Command writes | Required `output` |
| --- | --- |
| A UTF-8 line, a code-page line, and a UTF-16 line of non-ASCII text | The first two lines as their text and the third as UTF-8 with U+FFFD for its invalid bytes |
| A UTF-16 line of ASCII text and then a code-page line | Both lines as their text |
| More than 16384 bytes of one code-page character whose every byte is a UTF-8 continuation byte, cut between two characters | That character alone, every kept one intact |
| The same, cut inside a character | The same, less the partial character |
| The same followed by ASCII letters and a newline, cut inside a character | That character and the ASCII, less the partial character |
| One such character and a newline, then ASCII to the bound, cut just before that character | The character, the newline, and the ASCII, nothing dropped |
| More than 16384 bytes ending in a UTF-8 line and a code-page line, cut inside a UTF-8 character | Both lines as their text, less the partial character |

#### playbook-runtime-78

When the integration suite judges a player's reply through the exported field check of [[playbook-runtime-34](#playbook-runtime-34)] and through a synthetic linked runtime, it shall verify each case:

| Case | Required result |
| --- | --- |
| A reply with exactly the declared semantic fields in their recorded shapes, and any JSON value for a field without one | The output carries those values unchanged and each presentation field as the trimmed `finalText` [[playbook-runtime-77](#playbook-runtime-77)] |
| Result descriptions that name presentation- and semantic-owned fields in their `Output shall include` clauses, annotated or as a bare name with guidance | The judge prompt carries no such clause, requests exactly `guard` plus the semantic-owned fields, names the presentation-owned ones as runtime-supplied to omit, and a reply with only the owned fields is accepted at once [[playbook-runtime-10](#playbook-runtime-10)] [[playbook-runtime-77](#playbook-runtime-77)] |
| A malformed or unknown reply, a missing, extra, wrongly owned or wrongly shaped field, or accessor-backed evidence | One corrective judge call restating the reply and its error, whose valid reply is accepted, and `judge-failed` after a second invalid one, with no third call and no refused reply kept [[playbook-runtime-77](#playbook-runtime-77)] |
| A context-dependent guard that selects no transition, an unmarked fallback or a different marker for a marked outcome, Boss's question included | The same correction; after two refusals no transition, question, acceptance evidence or status [[playbook-runtime-77](#playbook-runtime-77)] |
| A failed judge call, a reading that is no outcome, or a guard that throws | No corrective call [[playbook-runtime-77](#playbook-runtime-77)] |
| An abort after the first reply is read | No corrective call [[playbook-runtime-77](#playbook-runtime-77)] |
| A player abort, error, or missing `finalText` | No judge call [[playbook-runtime-9](#playbook-runtime-9)] |
| Export and restart around a judgment | No replacement player or judge call by itself [[playbook-runtime-45](#playbook-runtime-45)] |
| A saved, undelivered result, admitted or refused by the guard | Delivered once with no player or judge call, or kept parked under `judge-failed` with the reason `saved result does not satisfy its guard` [[playbook-runtime-77](#playbook-runtime-77)] |

When no declared result matches, the suite shall verify that live and restored runtimes keep the judge's reading and its account without a correction or a transition (verifying [[playbook-runtime-10](#playbook-runtime-10)]).

#### playbook-runtime-101

When the integration suite drives the shared factory over a player state whose compiled machine admits only a list of intent numbers for its semantic field, replaying a judge that first answers with that list and then with a string, it shall fail unless the judge prompt names the field's array shape, the first list reply resolves and delivers the list to the machine with no second judge call, and a first string reply instead makes one corrective judge call whose prompt restates the validation error naming that shape before the corrected list resolves (verifying [[playbook-runtime-48](#playbook-runtime-48)], [[playbook-runtime-10](#playbook-runtime-10)], and [[playbook-runtime-77](#playbook-runtime-77)]).

#### playbook-runtime-103

When the integration suite drives the shared factory over a machine whose marked outcome occurs in two player states, entering the second, it shall verify the recorded field shape at both states and adjudication at the entered state:

| Machine guard | Required result |
| --- | --- |
| Admits a list of intent numbers | Both states record the list shape [[playbook-runtime-48](#playbook-runtime-48)]. |
| Admits that list only after the task fills its context | Neither state records a shape [[playbook-runtime-48](#playbook-runtime-48)]. The machine accepts the first list reply with one judge call [[playbook-runtime-77](#playbook-runtime-77)]. |
| Admits only a string | Both states record `string` [[playbook-runtime-48](#playbook-runtime-48)]. A list reply earns one correction naming the required string, and the corrected string resolves [[playbook-runtime-77](#playbook-runtime-77)]. |
| Admits only a number | Both states record `number` [[playbook-runtime-48](#playbook-runtime-48)]. The machine receives `108` as a number on the first reply, and `"108"` earns a correction [[playbook-runtime-77](#playbook-runtime-77)]. |
| Admits both the string and number samples on the same marked outcome, or admits the number and its decimal string while refusing the ordinary string sample | Both cases record `string-or-number` at both states [[playbook-runtime-48](#playbook-runtime-48)] and the judge prompt names both types [[playbook-runtime-10](#playbook-runtime-10)]. First replies of `"108"` and `108` each reach the machine in their original type with one judge call [[playbook-runtime-77](#playbook-runtime-77)]. A boolean reply earns one correction naming both types [[playbook-runtime-77](#playbook-runtime-77)]. |
| Replacing the accepted string sample with a number reaches another marked outcome, or reaches the expected outcome only if a companion field also changes | The field records `string` [[playbook-runtime-48](#playbook-runtime-48)]. A number reply for that outcome earns a correction naming the required string [[playbook-runtime-77](#playbook-runtime-77)]. |

#### playbook-runtime-82

When the accepted-outcome integration matrix drives the shared factory's flat runtime and the real DECIDE runtime over its parallel profile, it shall fail unless an executed declared marker produces exactly one `outcome.accepted` trace and one canonical accepted-outcome status only after adjacent public root snapshots confirm its source and target, every such emission drains before settlement, and multiple simultaneously confirmed parallel markers retain their exact source, target, outcome, and execution order (verifying [[playbook-runtime-81](#playbook-runtime-81)]).
A legitimate unmarked outcome shall settle without accepted evidence [[playbook-runtime-81](#playbook-runtime-81)].
With a marked outcome, the matrix shall verify refusal before actions or acceptance evidence for an unmarked fallback or differently marked selection, and admission of each target for the same source and outcome when selected [[playbook-runtime-77](#playbook-runtime-77)].
The matrix shall fail unless an initial-entry marker with no prior root snapshot, an unconfirmed source or target, malformed or undeclared marker data, a malformed-then-valid action batch, and duplicate instrumentation fail the boundary without evidence, no stale marker can attach to a later snapshot, and a rejected accepted-outcome trace sink emits no claimed status (verifying [[playbook-runtime-3](#playbook-runtime-3)] and [[playbook-runtime-81](#playbook-runtime-81)]).

### Host adapter

#### playbook-runtime-21

When CODE, REVIEW, and DECIDE are driven through the shell from their real registry modules, the test suite shall fail unless each registry declares its current required roles, player calls reach the frame's effective host bindings, host-supplied prompt identities reach the compiled placeholders unchanged, hidden adjudication reaches the shared Captain queue, and each registry exposes only its own current summary labels and handoff guards (verifying [[playbook-runtime-4](#playbook-runtime-4)], [[playbook-runtime-15](#playbook-runtime-15)], and [[playbook-runtime-16](#playbook-runtime-16)]).

#### playbook-runtime-32

When the Playbook Captain shell adapter is driven end to end
against a real `createTmuxPlayRuntime` instance — over fake player
and captain adapters with a `RecordObserver` capturing the full
record trace — through a workflow turn that triggers adjudication,
the test suite shall fail unless every judge Captain-call record (`captain_prompt`,
`captain_event`, `captain_finished`) carries `visibility: 'hidden'`
and no Boss-pane-visible record carries a raw judge reply.
Hidden-tagged records are exactly the ones the tmux pane presenter
skips, so this is the standing proof that the judge's JSON, outside a quote within a diagnosis, never
reaches the Boss pane — only the runtime-composed status lines do
([[playbook-runtime-3](playbook-runtime.md#playbook-runtime-3)]) (verifying [[playbook-runtime-15](#playbook-runtime-15)]).

### Lifecycle and captain bridge

#### playbook-runtime-22

When the runtime is constructed by `createPlaybookRuntime`, `init`
is awaited, `handleBossInput` is invoked before `init` on a
separate runtime instance, and `dispose` is called on a started
runtime, the test suite shall fail unless `init` starts the actor
at the idle state, the pre-`init` `handleBossInput` call rejects,
`dispose` stops the actor, and `dispose` awaits any pending port
emissions before resolving (verifying [[playbook-runtime-6](#playbook-runtime-6)]).

When `dispose` is called on a runtime parked outside a final
state, the test suite shall fail unless the disposal emits no
status and no `playbook.fsm.state` telemetry, and the only trace it
appends is `session.disposed`. When a host disposes such a runtime
through a real Playbook Captain shell — the dismiss and switch
paths both do — the test suite shall fail unless the runtime emits
no further status for that disposal, so the parked state's line
reaches the host exactly once for that engagement.
The rule binds every linked runtime, not the shared factory alone, so
the suite shall drive the same disposal against each runtime that
builds its own actor and shall fail unless that
disposal likewise appends only `session.disposed`. Because the
omission is a per-runtime convention rather than a shared code path,
the suite shall additionally discover, rather than enumerate, every
runtime source that constructs an actor and shall fail unless each
stops its actor at exactly one site that suppresses inspection
emissions first, so a later fat artifact is covered without amending
the check.

#### playbook-runtime-23

When the runtime's captain bridge is driven as an xstate actor
under fake ports, the test suite shall fail unless (verifying [[playbook-runtime-9](#playbook-runtime-9)], [[playbook-runtime-10](#playbook-runtime-10)]):

- the adjudicator prompt identifies hidden control work, prohibits tool use,
  file inspection, and external evidence, and requires exactly one JSON object
  with no prose;
- the adjudicator prompt keeps the complete role output and distinguishes the current call's affirmative completion, superseded interim questions and later-stage prerequisites from genuine outstanding current-call questions, while forbidding forced completion from contradictory or insufficient evidence;
- `PlayerResult` `status='ok'` with non-empty `finalText` that the adjudication reads as a declared outcome advances
  the FSM through `onDone`, and one it reads as not yet an outcome delivers no output and runs the Captain's follow-up as the call's next exchange, the step still active;
- `status='aborted'` and `status='error'` each route the FSM to
  the failure state through `onError`, the call still open, with no repeated
  `callPlayer` call;
- `status='ok'` without non-empty `finalText` routes the FSM to
  the failure state through `onError` under `no-outcome`, only after the
  single fixed request of
  [[playbook-runtime-9](playbook-runtime.md#playbook-runtime-9)] returns a second
  such result;
- a `callJudge` reply that is malformed JSON, names an undeclared guard, or omits a semantic field earns one corrective call, and a second such reply routes the FSM to the failure state through `onError` under `judge-failed` (verifying [[playbook-runtime-77](#playbook-runtime-77)]);
- a `callJudge` reply that omits a presentation-owned field is accepted as it is: the runtime fills that field from the player's trimmed `finalText`, and the FSM advances under the guard that reply names.

#### playbook-runtime-51

When the delegated-player bridge and the direct-Captain actor are
each driven under fake ports whose scripted first result is an
`ok` result with missing, `''`, or whitespace-only `finalText` —
or, for the final bullet, an `aborted` or `error` result — the
test suite shall fail unless (verifying [[playbook-runtime-9](#playbook-runtime-9)], [[playbook-runtime-47](#playbook-runtime-47)]):

- at the player boundary, where the first result carries a resume token, a second scripted `ok` result with non-empty `finalText` lets
  the turn recover after exactly two host calls, the second text
  adjudicated, read as a declared outcome and advancing through `onDone`, with each
  call traced as its own started/finished pair;
- a second scripted empty player result routes the FSM to the failure
  state through `onError` after exactly two host calls under `no-outcome` with its call still open, and
  `handleBossInput` resolves the structured `failed` outcome
  rather than rejecting;
- an empty direct-Captain result, and an empty player result that carries no resume token, routes the FSM to that state after exactly one host call;
- both boundaries treat `''` and whitespace-only `finalText`
  exactly like a missing `finalText`;
- a first `status='aborted'` or `status='error'` result triggers
  no second host call;
- an abort that lands while the corrective player call's own started emission
  drains (fired from the trace sink) triggers no second host call: the corrective pair finishes `aborted` and the turn
  settles as an abort;
- the corrective player call's prompt is the fixed request without the step's prompt again, and it resumes the
  token the empty result carried.

#### playbook-runtime-33

When the runtime is driven through a Boss turn whose `callJudge`
reply carries a valid JSON object that is wrapped in surrounding
prose (including prose containing other bracketed fragments),
wrapped in a Markdown code fence amid prose, carries a trailing
comma before a closing brace or bracket, or is truncated with an
unclosed object or an unterminated string, the test suite shall
fail unless the runtime recovers the intended object and advances:
a messy adjudication reply driven through the captain bridge advances
the FSM under the named guard, and a messy pending-question classifier
reply maps to the named reply or interrupt event. When a reply carries no
recoverable JSON value, the test suite shall fail unless
adjudication driven through the captain bridge lets the FSM settle at the
failure state and then rejects the public runtime method, while pending-question classification produces exactly one `emitStatus` call, makes no
player call, sends no event, and leaves the actor unmoved (verifying [[playbook-runtime-7](#playbook-runtime-7)], [[playbook-runtime-10](#playbook-runtime-10)]).

#### playbook-runtime-102

When the integration suite drives a direct-Captain state that reads a go/no-go answer under fake ports, replaying a judge that adds a field the selected outcome does not declare, it shall fail unless the first judge prompt keeps each description and states each key's exact reply with `question` named as runtime-supplied, the undeclared field makes exactly one corrective adjudication whose prompt restates that reply and its validation error before the corrected reply settles the declared outcome, and a second structural error — an undeclared field or a judge-supplied `response` — resolves `failed` in the failure state with a `judge-failed` cause rather than rejecting the turn (verifying [[playbook-runtime-49](#playbook-runtime-49)]).

### Classification and flow

#### playbook-runtime-24

When the integration suite drives a fresh nonempty Boss turn through CODE, REVIEW, and DECIDE, it shall fail unless each runtime sends its declared deterministic initial event with the exact Boss text and no judge call (verifying [[playbook-runtime-1](#playbook-runtime-1)]).

#### playbook-runtime-25

When a runtime is driven at its idle entry, a recoverable failure state that leaves no call parked open, and its reconstructed terminal with nonempty ordinary or slash-prefixed text and with empty or whitespace-only text, the test suite shall fail unless every nonempty input enters through the artifact's deterministic event with no classifier call and every empty input produces only the received and settled trace pair (verifying [[playbook-runtime-1](#playbook-runtime-1)] and [[playbook-runtime-7](#playbook-runtime-7)]).
The suite shall further fail unless an authored mid-workflow checkpoint — parked, no pending question, not one of the three entries, like the acceptance notes fixture's `outline` — classifies its nonempty ordinary and slash-prefixed text alike under its own Boss-event contracts, the classifier prompt carrying no pending-question context and offering no reply contract even while the machine's context retains an answered question, while empty or whitespace-only input there produces the same trace-only no-action as every state: no event, judge call, player call, status emission, or FSM transition (verifying [[playbook-runtime-7](#playbook-runtime-7)]).
The suite shall further fail unless text delivered at the recoverable failure state a resumed player reached after an answered Boss question, its call parked open, enters through no deterministic event and is classified with that call named, its continuation among the judge's choices, and no reply contract for the retained question, and starts no work where the judge selects no action (verifying [[playbook-runtime-1](#playbook-runtime-1)], [[playbook-runtime-2](#playbook-runtime-2)] and [[playbook-runtime-7](#playbook-runtime-7)]).
When the integration suite drives a shared-factory machine whose initial event requires a classified mode through an actual Boss question, reply and failure, it shall fail unless a new valid entry clears the run's exchanges while a mid-workflow interrupt and refused classification retain them (verifying [[playbook-runtime-104](#playbook-runtime-104)]).
When that machine finishes, the suite shall fail unless a valid classified entry restarts it with the exact text and chosen mode, while empty text, no-action, malformed fields, invalid initial guards, a global interrupt, classifier rejection and an already-aborted turn leave the finished actor and its history untouched without starting work (verifying [[playbook-runtime-7](#playbook-runtime-7)], [[playbook-runtime-12](#playbook-runtime-12)] and [[playbook-runtime-13](#playbook-runtime-13)]).

#### playbook-runtime-26

When the CODE, REVIEW, and DECIDE suites drive every delegated-role state, they shall fail unless each player invocation reaches `callPlayer` with the compiler-supplied canonical local role id unchanged — `coder` for every Coder invocation and `reviewer` for every Reviewer invocation (verifying [[playbook-runtime-8](#playbook-runtime-8)]).

#### playbook-runtime-27

When the runtime is driven to the FSM's terminal state and a
further Boss turn is submitted, the test suite shall fail unless
the runtime leaves the terminal actor unchanged for empty input and disposes and reconstructs it only for the artifact's valid initial event so the new nonempty turn is processed from idle.
The direct runtime test verifies [[playbook-runtime-12](#playbook-runtime-12)].

#### playbook-runtime-28

When the runtime is driven through `handleBossInput` while the actor
has one scalar or one or more branch-local pending Boss questions, with
text that the classifier names
as `BOSS_REPLY`, with text that the classifier names as a fresh
directive event, with a classifier reply that is invalid for the
current state, with text beginning with `/`, and with empty or
whitespace-only text, the test suite shall fail unless every
non-empty text routes through `callJudge`, `BOSS_REPLY` carries the
verbatim answer and resumes only the identified pending task, a sole
pending question permits an omitted id, multiple questions require a
known id, a fresh directive exits the wait and clears its relevant
pending reply context, text beginning with `/` receives no special parsing,
invalid replies surface one `emitStatus` call and leave the FSM
unmoved, and empty text makes no judge call, player call, status
emission, or FSM transition while still emitting the received/settled
session trace.
The classifier prompt shall carry the exact pending question ids, questions,
and discriminated Captain-or-role askers; an initial or post-child answer shall resume the matching
task with the same original intent, plan, completed results, and exactly ordered
Q+A continuation blocks (verifying [[playbook-runtime-2](#playbook-runtime-2)], [[playbook-runtime-7](#playbook-runtime-7)]).

### Options validation

#### playbook-runtime-31

When the shell initializes each real CODE, REVIEW, and DECIDE registry with an absent slice, `{}`, a non-object, and an object carrying an unknown key, the test suite shall fail unless only the absent and empty slices pass and every rejection names that playbook's option path and offending key when present (verifying [[playbook-runtime-29](#playbook-runtime-29)] and [[playbook-runtime-30](#playbook-runtime-30)]).

### Runtime contract module

#### playbook-runtime-35

The test suite shall fail unless the `@sublang/playbook/runtime`
contract agrees with
[slc/link.md](../../slc/link.md#playbookruntime-contract):
`PlayerResult.status` admits exactly the members `ok`, `aborted`,
`error`, and `deferred`, and `PlaybookPorts` declares exactly the members `callPlayer`,
`callCaptain`, `callJudge`, `callPlaybook`, `emitStatus`, and
`emitTelemetry`.
The test suite shall additionally fail unless the module exports
the role-binding, player-call, pending-question, player-session-store, adoption-context, Captain-call, nested-call, JSON value/error, structured-state,
session, trace, run-result, runtime, and runtime-factory contract types,
unless `PlayerResult`
exposes optional `resumeToken`, unless `callPlayer` requires explicit
resume options and permits the optional `continuedCall` field, unless `CaptainResult.status` admits `ok`, `aborted`, and
`error` without exposing a player resume token, unless `CaptainCallOptions`
requires visible-or-hidden visibility plus explicit resume selection and
exposes an optional tool allowlist whose omission is distinct from an explicit
empty list,
unless `PlaybookRuntime.init` accepts a causal
`PlaybookSession` with optional exact `PlaybookRoleBinding` metadata and the optional `PlayerSessionStore` whose four methods have the exact synchronous signatures and local-role snapshot shape of [[playbook-runtime-58](#playbook-runtime-58)], unless pending Boss questions use the exact asker union without a player field, and unless `handleBossInput` and
`resumePlaybookCall` return `PlaybookRunResult` whose terminal variant alone exposes optional `stateDescription`, and unless `PlaybookAdoptionContext` and `adopt` have the exact source, target-child, session, snapshot, and context shapes; its import graph
includes no CODE or FSM module (verifying [[playbook-runtime-34](#playbook-runtime-34)], [[playbook-runtime-41](#playbook-runtime-41)], [[playbook-runtime-58](#playbook-runtime-58)], and [[playbook-runtime-61](#playbook-runtime-61)]).
The contract suite shall fail unless the module declares no value beyond the closed failure-code list and its validator, `NormalizedError` exposes the optional `cause`, and `PlaybookControlAction` exposes only `id` and `label` (verifying [[playbook-runtime-34](#playbook-runtime-34)] and [[playbook-runtime-96](#playbook-runtime-96)]).
The test suite shall additionally fail unless the linker contract
itself still states the clauses the shipped artifacts depend on, since
that contract is the source they are generated from and a rule stated
only in an artifact is one the next re-link can undo: its control
surface section shall state that the view's `context` is a projection
the linked runtime authors, shall name the `controlContextFields` spec
member that carries it, shall state that a runtime naming no member
carries no `context`, and shall no longer describe the view as a
sanitized serialization of the FSM context; and its output section
shall list `controlContextFields` and complete `roleStates` among the members an emitted module
supplies, shall state that the context projection's default is nothing rather than
everything, and shall require the `_internal` composers the artifact's
own machine uses rather than a fixed player-and-Captain pair.
Matching type shapes shall not satisfy this: the retired text declared
the same optional `context` while describing the behavior the
projection replaced (verifying [[playbook-runtime-34](#playbook-runtime-34)] and [[playbook-runtime-58](#playbook-runtime-58)]).

#### playbook-runtime-36

The test suite shall fail unless each public CODE, REVIEW, and DECIDE playbook module obtains and re-exports its shared player, player-session-store, Captain-call, nested-call, state, session, trace, result, and runtime contract types from `@sublang/playbook/runtime` rather than declaring its own.
The check shall rest on observable declaration evidence in each shipped `*.playbook.d.ts` and not on mutual assignability alone.
A
mutual-assignability check alone shall not satisfy this item, because
TypeScript's structural typing makes a same-shaped local redefinition
assignable to the shared types and would therefore pass while an artifact still violated [[playbook-runtime-5](#playbook-runtime-5)] (verifying [[playbook-runtime-5](#playbook-runtime-5)]).

### Session Trace and Player Continuation Coverage

#### playbook-runtime-39

Across initial dispatch, Retry, follow-up and Boss replies, the integration suite shall verify that the player options include `continuedCall: true` exactly when an earlier exchange of the same call was admitted and the current selection is fresh [[playbook-runtime-34](#playbook-runtime-34)].
Where the integration suite drives CODE, REVIEW, DECIDE, and a direct-Captain runtime through complete sessions, it shall fail unless every emitted trace event has schema version `4`, session identity is immutable, causality is validated, trace sequences are contiguous and boundary-complete, each `session.started` carries exactly the descriptions its machine's states declare by state id, initialization and disposal faults preserve their first causal error, and every started call has exactly one finish — a started-boundary sink that records and then rejects with a distinct error included: the pair finishes `error` with no host call begun and the public method rejects with the original sink error, while a sink that cancels the turn and rejects with the exact signal reason instead finishes the pair `aborted` with no host call and the turn settles as an abort (verifying [[playbook-runtime-37](#playbook-runtime-37)]).
When a maintained shared-factory runtime, DECIDE included, reaches a final state, the integration suite shall fail unless its terminal result carries that state's exact authored description and never a state-id or output-derived fallback (verifying [[playbook-runtime-41](#playbook-runtime-41)]).
The suite shall fail unless every shell-hosted player-call pair retains both its semantic `roleId` and resolved `playerId`, while a standalone call retains its role without inventing a host player id, and unless the pairs of one call's exchanges carry one `call` and those of another call another; restoring under compatible changed model tuning shall also make the next composed prompt use the current `promptIdentity` rather than a value persisted in machine context (verifying [[playbook-runtime-15](#playbook-runtime-15)] and [[playbook-runtime-37](#playbook-runtime-37)]).
The suite shall fail unless a standalone runtime without bindings starts each local role fresh, resumes and rotates that role's validated token in `roleResumeTokens`, clears an omitted token only on `ok`, preserves the prior token when `aborted` or `error` omits one, keeps different roles independent, preserves continuity across parked turns, and discards it on disposal; with bindings but no external store, two sequential roles mapped to one player id shall select and rotate one shared private token while the snapshot projects that token back to both local-role keys (verifying [[playbook-runtime-38](#playbook-runtime-38)] and [[playbook-runtime-45](#playbook-runtime-45)]).
Host results shall fail unless they are validated, detached, and frozen before any final text, error, or resume token is consumed, and a late result after abort shall not mutate continuity or trace success (verifying [[playbook-runtime-37](#playbook-runtime-37)] and [[playbook-runtime-38](#playbook-runtime-38)]).

#### playbook-runtime-60

When the integration suite initializes a runtime with valid and malformed `PlaybookSession.roleBindings`, it shall verify that:

- the runtime detaches the exact local-role map, rejects blank names and missing or extra roles, and ignores subsequent caller mutation [[playbook-runtime-6](#playbook-runtime-6)];
- the role line and lookup omit a literal `default` and give a fresh-only name on a fresh call but omit it on resume [[playbook-runtime-15](#playbook-runtime-15)] [[playbook-runtime-105](#playbook-runtime-105)];
- the invocation-scoped lookup returns the current model or role fallback, rejects undeclared roles and exposes no player id or binding map, and FSM options, input, context and snapshots contain no host player id or prompt identity [[playbook-runtime-15](#playbook-runtime-15)].

#### playbook-runtime-56

Where the integration suite initializes a runtime with a fake `PlayerSessionStore` and drives a host-mapped nested frame, it shall fail unless the declared store methods have the exact synchronous signatures of [[playbook-runtime-58](#playbook-runtime-58)], every call uses the frame-local role key, the host view maps that key to the bound player in the root call’s ledger, selection occurs before the player-start trace and call, replacement or authorized `ok` clearing occurs before the player-finish trace and adjudication, aborted/error omission performs no update, snapshot returns local-role keys, aliased roles cannot restore conflicting tokens, restore replaces exactly the frame view without clearing another player, and a rejected host call preserves the prior selection (verifying [[playbook-runtime-55](#playbook-runtime-55)] and [[playbook-runtime-58](#playbook-runtime-58)]).

#### playbook-runtime-106

When the runtime integration suite drives a shared-factory run whose first role asks the Boss twice before a second role is called, it shall fail unless:

- every player prompt opens with `Role: <roleId>` and adds ` · Model: <model>` only for a known model (verifying [[playbook-runtime-105](#playbook-runtime-105)]);
- the resumed asking role reads its marked question and the marked verbatim reply, with no English framing sentence, and its second continuation carries the first exchange before its own (verifying [[playbook-runtime-92](#playbook-runtime-92)] and [[playbook-runtime-104](#playbook-runtime-104)]);
- the second role, whose Source retains nothing, reads both exchanges in order before its body (verifying [[playbook-runtime-104](#playbook-runtime-104)]);
- a snapshot exported while parked carries `bossExchanges`, a restored run's next call reads them, a snapshot without the member restores none, a malformed list rejects, and a new entry event starts a run whose call reads none (verifying [[playbook-runtime-104](#playbook-runtime-104)] and [[playbook-runtime-45](#playbook-runtime-45)]).

#### playbook-runtime-107

When the runtime integration suite restores a direct-Captain run parked on its own question and answers it, it shall fail unless the resumed Captain prompt opens with the marked question and the marked verbatim reply and holds no English continuation sentence (verifying [[playbook-runtime-92](#playbook-runtime-92)]).

### Structured and Composed Execution Coverage

#### playbook-runtime-43

Where the integration suite drives DECIDE through its real linked
runtime with gated Coder and Reviewer ports, the test suite shall
fail unless both independent proposals start before either result is required, both completion orders yield the same joined inputs, neither proposal prompt contains the other's output, and the Coder commit starts only after both finish.
The test suite shall fail unless one or two branch-local Boss questions
park and resume independently without restarting a completed or still
waiting sibling, a branch whose call stops or parks stops its sibling and reaches
`failed` [[playbook-runtime-90](#playbook-runtime-90)], roles bound to distinct player ids overlap, roles bound to the same player id reject overlap, and distinct local roles overlap when binding metadata is omitted (verifying [[playbook-runtime-40](#playbook-runtime-40)]), and
direct Captain and hidden judge calls never overlap.
It shall fail unless a Boss interrupt restarts both proposal branches with the replacement topic, clears both prior branch results and questions, and does not target an individual branch or wait state.
Structured state telemetry and trace shall remain JSON-safe, identify
all active leaves and tags, contain no `[object Object]` classifier
state, use contiguous trace sequence numbers, and settle only after all
in-flight calls and emissions from the turn drain.
Mutating or attempting to mutate described state telemetry shall not alter a
later transition's authoritative `from` state.
Strict JSON cases shall reject dates, maps, class/accessor/symbol objects,
undefined or sparse values, non-finite numbers, and cycles across options,
child output, trace payload, and terminal output rather than silently changing
them.
Disposal shall fail rather than race an active turn, concurrent idle disposal
shall share one teardown, and a canceled branch whose host ignores abort shall
finish draining before the turn settles without mutating its player token (verifying [[playbook-runtime-40](#playbook-runtime-40)], [[playbook-runtime-41](#playbook-runtime-41)]).

#### playbook-runtime-100

Where the integration suite drives the shared factory over a synthetic two-region machine of the compiled parallel shape under fake ports, it shall fail unless:

- construction accepts that shape and omits `adopt`, and rejects a region without a wait leaf, a wait leaf resuming its sibling region, a reused state id, and a missing join (verifying [[playbook-runtime-61](#playbook-runtime-61)] and [[playbook-runtime-87](#playbook-runtime-87)]);
- both player calls of the entered working leaves overlap, adjudication never overlaps, the member that finished first completes its region first, each role line is announced once, and no role status trace names a state id while both run (verifying [[playbook-runtime-41](#playbook-runtime-41)], [[playbook-runtime-89](#playbook-runtime-89)], and [[playbook-runtime-90](#playbook-runtime-90)]);
- one member's invalid judgment earns that member alone one correction, and both members' results are delivered (verifying [[playbook-runtime-90](#playbook-runtime-90)]);
- a member's rejected call or `aborted` or `error` result cancels its sibling, whose finish records `aborted`, and the turn fails with that member's cause on the run result and control view and that member's state on the failure's trace, though the sibling rejects with the same value (verifying [[playbook-runtime-90](#playbook-runtime-90)] and [[playbook-runtime-91](#playbook-runtime-91)]);
- a cancelled sibling whose port ignores its signal holds the turn open until it returns, and its late result changes neither its player's token nor the failure (verifying [[playbook-runtime-91](#playbook-runtime-91)]);
- two members bound to one player start at most one player call, and the group fails (verifying [[playbook-runtime-90](#playbook-runtime-90)]);
- two branch questions pend together in state telemetry, the exported snapshot, and the control view, a classifier reply naming no question moves nothing, and a reply naming one resumes only its region (verifying [[playbook-runtime-88](#playbook-runtime-88)] and [[playbook-runtime-90](#playbook-runtime-90)]);
- a parked parallel state exports and restores with every pending question (verifying [[playbook-runtime-88](#playbook-runtime-88)]); and
- a Boss interrupt restarts both regions as a new group (verifying [[playbook-runtime-90](#playbook-runtime-90)]).

#### playbook-runtime-44

Where the integration suite drives a test linked parent and child
through the real Playbook Captain shell and the parent's XState machine
invokes the `playbook` actor, the test suite shall fail unless
an immediately completed child reaches parent `onDone`, a parked child
returns parent outcome `suspended` without holding the Boss turn open,
and a later matching resume drives the parent from the child output.
The test suite shall fail unless child aborted/error results reach
parent `onError`, unknown or duplicate call ids reject, parent disposal
aborts a pending call, the parent's local-role token projection survives
suspension, and `playbook.call.started` / `playbook.call.finished` form
one causally ordered trace pair around the child session, with the finish
event preceding the parent transition caused by that return and retaining the
start event's turn id across a later resume.
Wrong immediate targets, empty suspended session ids, unknown start states,
malformed normalized errors, non-JSON output, and thrown ports shall each
reject as control-plane errors, create no stale pending identity, and still
pair every emitted call start exactly once. Disposal during a deferred opening
or suspended child shall order child disposal before parent call finish before
parent session disposal.
An exceptional resume shall drain its emissions, preserve the call-start turn
id, surface the first current-boundary control error, and clear its latches so
the next Boss turn cannot inherit that failure. Concurrent idle disposal shall
share one outcome, while disposal requested during a live public boundary
shall reject without starting teardown.
Suspended-child abort cleanup shall filter every rejection exactly identical
to an applicable abort reason; any remaining distinct failure shall still
emit the matching error finish and reject disposal as the original failure or
distinct-failure aggregate (verifying [[playbook-runtime-42](#playbook-runtime-42)]).

#### playbook-runtime-46

Where the integration suite drives the real CODE linked runtime through
scripted ports to `awaitBossReply` and calls `exportSnapshot`, the test
suite shall fail unless the snapshot is JSON-round-trip safe and carries
schema version `5` without a suspended-call descriptor, the playbook id, the parked state descriptor, the
recorded local-role resume token, the live sequence counters, and one
pending Boss question with a discriminated role asker and verbatim question
text (verifying [[playbook-runtime-45](#playbook-runtime-45)]).
The test suite shall fail unless a fresh runtime instance created by
the same factory `restore`s that snapshot under the original session
identity without emitting `session.started`, and a following Boss reply
re-enters the recorded resume state, passes the pre-park resume token
to the resumed player call, and continues the trace with contiguous
sequence numbers across the export/restore boundary (verifying [[playbook-runtime-45](#playbook-runtime-45)]).
Where the integration suite exports a shared-factory runtime suspended behind a nested playbook and restores it in a fresh instance, the suite shall fail unless the descriptor preserves the original call, child, input, and turn ownership; restore reattaches the reconstructed promise actor without another host call or start trace; exact resume emits one finish under the original call and turn before continuing the parent; and a failed pre-confirm state comparison rolls back without a finish and permits exact retry (verifying [[playbook-runtime-42](#playbook-runtime-42)] and [[playbook-runtime-45](#playbook-runtime-45)]).
Where a snapshot of schema version `1`, `2`, `3`, or `4` is supplied directly, the suite shall fail unless restore rejects before actor construction, host child invocation, or another start or finish (verifying [[playbook-runtime-42](#playbook-runtime-42)] and [[playbook-runtime-45](#playbook-runtime-45)]).
It shall fail unless `exportSnapshot` returns `undefined` during an
active turn and after disposal; unless `restore` rejects a
schema-version mismatch, a playbook-id mismatch, and an already
initialized instance; and unless the DECIDE linked runtime round-trips
a parked branch question through the same export/restore surface (verifying [[playbook-runtime-45](#playbook-runtime-45)]).
It shall fail unless a failure reached after a Boss reply resumed the
work exports and describes no pending question, while the Boss-reply
wait itself exports and describes it (verifying [[playbook-runtime-45](#playbook-runtime-45)] and [[playbook-runtime-52](#playbook-runtime-52)]).
It shall fail unless DECIDE's telemetry and snapshot count a question
by its own active authored wait across all three reply paths — an
answered branch or commit question disappearing from every transition
of the resumed turn while an unanswered sibling branch question
remains reported (verifying [[playbook-runtime-45](#playbook-runtime-45)]).
The suite shall also fail unless the compiled default Captain exposes both snapshot methods and the real Playbook Captain shell embeds its exported runtime snapshot in, and restores it from, one complete shell snapshot without calling `init` on the restored runtime (verifying [[playbook-runtime-45](#playbook-runtime-45)]).

#### playbook-runtime-62

Where the integration suite exercises retained-snapshot adoption, it shall fail unless every shared-factory runtime exposes `adopt` even without retained-generation metadata, a fresh runtime adopts a parked snapshot under a distinct valid engagement identity and continues from the persisted state without initial classification, that successful adoption closes all three initialization paths, and a capability-less runtime — the shared factory's parallel DECIDE runtime included — remains valid with the member absent (verifying [[playbook-runtime-61](#playbook-runtime-61)] and [[playbook-runtime-65](#playbook-runtime-65)]).
It shall fail unless adopting a suspended nested snapshot reconstructs the exact persisted invocation under fresh target call, child, and counter ownership without another host child call or `playbook.call.started` trace, then resumes the parent exactly once; unless schema, playbook-id, local-role binding, and adoption-context preflight mismatches reject before any player-session-store or host effect; unless successful adoption leaves retained role-token projections unapplied through both a supplied store whose `restore` rejects and the runtime-private fallback; unless, in that suspended case, persisted-state and bridge mismatches produce no child-host call or playbook-call boundary and clean up the attempted target session; and unless failed reconstruction rolls provisional bridge ownership back so the same unused runtime accepts an exact retry (verifying [[playbook-runtime-61](#playbook-runtime-61)], [[playbook-runtime-65](#playbook-runtime-65)], and [[playbook-runtime-42](#playbook-runtime-42)]).

#### playbook-runtime-64

Where the integration suite adopts one parked snapshot into fresh target sessions, it shall fail unless a bound player selects its exact token from the adopted job’s store even when its retained frame projects an older token, and a target binding with a `false` selection starts fresh with its current player and prompt identities even when the retained frame projects a token (verifying [[playbook-runtime-63](#playbook-runtime-63)]).
For every supplied-store case, it shall fail unless adoption itself performs no selection, restore, or update (verifying [[playbook-runtime-61](#playbook-runtime-61)] and [[playbook-runtime-63](#playbook-runtime-63)]).
It shall fail unless the first resumed player invocation selects exactly once before its start trace and host call, the start trace names the target player and selected continuation, and a validated result carrying a replacement token updates that same target store (verifying [[playbook-runtime-55](#playbook-runtime-55)] and [[playbook-runtime-63](#playbook-runtime-63)]).
It shall also fail unless the storeless adoption path starts fresh rather than seeding private continuation from the retained projection (verifying [[playbook-runtime-61](#playbook-runtime-61)] and [[playbook-runtime-63](#playbook-runtime-63)]).

#### playbook-runtime-66

Where the integration suite adopts parked snapshots that collectively carry nonzero source trace, turn, judge, player, playbook, and supported direct-Captain counters, it shall fail unless every target session and generation identity differs from its source context, the only adoption-time telemetry for each is one target `session.started` at sequence `1` carrying the exact state and lineage payload of [[playbook-runtime-65](#playbook-runtime-65)], every immediate target snapshot carries fresh counters, and the next target turn plus every applicable judge, player, direct-Captain, and apply call allocate id `1` with a contiguous target trace rather than a source continuation (verifying [[playbook-runtime-65](#playbook-runtime-65)]).
Where the source snapshot is suspended behind a child, the suite shall fail unless adoption requires a fresh target child identity, exposes target `playbook-1` with no source turn id in both its session-start lineage and exported descriptor, resumes that edge once with its finish at target sequence `2` without another host child call or `playbook.call.started`, and allocates a later target nested call as `playbook-2` rather than colliding with the adopted edge (verifying [[playbook-runtime-65](#playbook-runtime-65)]).
The suite shall fail unless absent, extra, empty, accessor-backed, source-equal, frame-depth-inconsistent, target-child-aliasing, or suspended-shape-inconsistent adoption context rejects before actor, store, port, status, or telemetry effects; and unless a reconstruction failure after the target start trace emits one best-effort target disposal, releases provisional call ownership, and permits an exact snapshot-and-context retry under a fresh target identity whose trace begins at sequence `1` (verifying [[playbook-runtime-61](#playbook-runtime-61)] and [[playbook-runtime-65](#playbook-runtime-65)]).
It shall also fail unless same-engagement restore of those snapshots remains trace-silent and preserves their exact source counters, suspended call, child, and turn ownership (verifying [[playbook-runtime-45](#playbook-runtime-45)] and [[playbook-runtime-65](#playbook-runtime-65)]).

#### playbook-runtime-59

Where the integration suite arms the shared nested bridge and starts a real XState parent in its nested promise actor's invoking state, the test suite shall fail unless an exact descriptor remains unpublished before confirmation, confirms without allocating or emitting a second start or invoking the host port, preserves its detached full identity, and eventually emits one finish before the parent's `onDone` transition.
The suite shall fail unless mismatched state, target, or text, a second claim, an invoke without a descriptor, and an unclaimed descriptor each reject; unless a failed or aborted pre-confirmation attempt emits no finish and leaves its call id reusable; and unless a confirmed call id remains spent after exact resume (verifying [[playbook-runtime-42](#playbook-runtime-42)]).
Where the suite validates public runtime snapshots, it shall fail unless schemas `1` through `4` reject by their number before binding, schema version `5` requires explicit suspended-call support on the handling path, Captain and role question askers are discriminated exactly, the returned snapshot and descriptor are detached and frozen, and malformed ownership, impossible state/counter combinations, undeclared fields, and accessors are rejected (verifying [[playbook-runtime-45](#playbook-runtime-45)]).

#### playbook-runtime-85

Where the integration suite drives one shared-factory fixture that declares both a success final state and a failure final state and routes its own nested call's outcome, the test suite shall fail unless each delivered child result produces its listed caller outcome and the run settles with the reached final state's exact published terminal record (verifying [[playbook-runtime-83](#playbook-runtime-83)], [[playbook-runtime-42](#playbook-runtime-42)], and [[playbook-runtime-84](#playbook-runtime-84)]):

| Delivered child result | Caller outcome |
| --- | --- |
| `ok` with a `success` terminal record | resolves through `onDone` with the child's output |
| `ok` with a `failure` terminal record, settled or resumed from suspension | rejects through `onError` carrying that exact public result, with the paired finish trace still recording `status: 'ok'` and the same record |
| `ok` with no terminal record | resolves through `onDone`, and a fixture declaring no kind publishes no record of its own |

When the maintained CODE runtime receives a correlated REVIEW assessment, the integration matrix shall verify that all three verdicts from a declared `success` terminal reach `onDone` with the exact public assessment and terminal record, both on immediate return and on resumption after restoring the suspended call [[playbook-runtime-42](#playbook-runtime-42)].
The matrix shall verify that an absent terminal record also reaches CODE's output guards, which validate the assessment and route solely by verdict [[playbook-runtime-84](#playbook-runtime-84)].
It shall verify completion for `clean`, conditional success for `ready-with-findings`, and a stop carrying the exact assessment for `blocked` [[playbook-runtime-84](#playbook-runtime-84)].
Varying valid report text shall leave the route unchanged, and a malformed assessment shall stop through the invalid-result path [[playbook-runtime-84](#playbook-runtime-84)].

#### playbook-runtime-86

When the integration suite constructs a shared-factory runtime over an artifact whose `meta.playbook.terminal` declares a value that is not a kind or declares one on a state that is not final, and when it delivers a child result whose terminal record is malformed, the test suite shall fail unless each is refused as a control-plane error rather than accepted as a terminal meaning or an authored child outcome (verifying [[playbook-runtime-83](#playbook-runtime-83)]).

### Control Surface Coverage

#### playbook-runtime-53

Where the integration suite drives shared-factory runtimes — synthetic
workflow machines plus the real linked CODE runtime, under fake ports
with scripted per-call results — the test suite shall fail unless every
factory-built runtime exposes `describe` and `apply` together, and
unless both members throw before `init`, during an active boundary,
and after disposal.
The suite shall also fail unless factory construction accepts the real
DECIDE FSM and rejects a synthetic parallel state not of the compiled shape of [[playbook-runtime-87](#playbook-runtime-87)], a synthetic non-parallel
machine that declares a compound state, a synthetic flat machine
whose `meta.playbook.stateId` differs from its state key, a synthetic
flat machine with a root state declaring no string
`meta.playbook.stateId`, and a machine declaring no root states.
The suite shall also fail unless factory construction accepts `unfinishedFinalStateIds` naming a root final state, exposes it on each constructed runtime as an exact frozen retention descriptor, leaves that descriptor absent when the declaration is absent, and rejects the declaration when it names an existing non-final root state or an unknown state (verifying [[playbook-runtime-52](#playbook-runtime-52)]).
The suite shall fail unless a state whose source declares no
description can become active — an `init` whose initial state declares
none and a turn entering such a state both succeed — with the turn
settling normally, the runtime remaining usable, and `describe()` and
the exported state carrying no `stateDescription`.
The suite shall fail unless `describe()` is side-effect free (no
trace, status, or telemetry; back-to-back views deep-equal; the
machine snapshot unmoved) and its view carries the normalized state,
the state description its source publishes for that state — verbatim,
on synthetic machines and on the real CODE runtime parked at `failed`
alike — the runtime-authored context projection, the pending Boss
question with its stable id, and the last error as
`{ name, message }`-bearing normalized form.
The suite shall discover every linked playbook artifact in the
repository rather than listing them, and shall fail unless each
artifact built on the shared factory other than the session Captain, whose own view no controller reads, declares a `controlContextFields`
projection, and each
artifact's `_internal` exposes the prompt composers
its own machine uses, preserving the invocation arguments of the runtime seam, including the player identity lookup and optional third resume flag of [[playbook-runtime-92](#playbook-runtime-92)] — the player composer where and only where that
playbook calls players — so a re-link or a newly linked artifact cannot
ship without the declarations the privacy and cross-process recovery
contracts rest on
([slc/link.md](../../slc/link.md#output)).
The projection shall fail unless a factory runtime that declares no
context members carries no `context` at all while its FSM context is
populated; unless a runtime that declares members exports exactly
those, in declaration order, with a declared member that is absent or
not JSON-safe dropped and a declared raw `Error` normalized; unless
the real CODE runtime parked at `failed` exports only its declared
`irNumber` and `irTask` when present and no `context` when both are absent, without
exposing the resolved player roster, option value, or player-authored
members its live context holds; and unless naming a first-class-surfaced
member fails runtime construction.
Action derivation shall verify exact interrupted-step retry before and after restoration, including accepted Boss answers and non-first guarded entry targets, without depending on legacy entry-context metadata [[playbook-runtime-52](#playbook-runtime-52)].
The suite shall verify no retry without a JSON invocation checkpoint, no retry outside failure, source-description labels with no identifier fallback, guarded jumps appearing only when their required context is present, and jump events carrying no invented text [[playbook-runtime-52](#playbook-runtime-52)].
Receipts shall fail unless the A29-17 engine-level twins hold against
real `apply()`: an advertised retry from `failed` settles
`executed` with the run result; the same `actionId` re-applied after
the state moved on settles `rejected` with a reason before any effect
— snapshot unchanged, zero player calls; a scripted player `error`
mid-action settles `failed` with the normalized error while its
effects stay visible in traces; and a repeated idempotency key returns
the recorded receipt with exactly one execution in total.
The suite shall also fail unless a key whose call threw before
acceptance (a pre-aborted signal, or an abort landing while the
`apply.started` emission drains — the machine unmoved, no host call,
the pair finished `aborted` with the canonical `rejected` disposition
and its reason) records no receipt and may execute later; unless a
finish sink rejecting that abort finish surfaces its failure from the
boundary in place of the abort reason, the call still recording no
receipt and its key still executing later; unless a key first settled
`rejected` while its action was not
advertised records no receipt and executes when re-applied after the
action becomes advertisable, each of the two calls tracing its own
pair; unless a settlement failure after acceptance settles rather than
throws, discriminated by whether the receipt was already published: both a
distinct rejecting emission drain over an otherwise clean run and its twin
that aborts the apply signal and rejects with that exact reason, landing before
the finish emission, shall resolve with a `failed` receipt carrying the
sink's normalized error while the effects stay visible, each
`apply.finished` pair shall carry that same `failed` disposition rather
than the pre-fold one, and the replayed key shall return that receipt
verbatim with no re-execution and no new pair — while a rejecting
`apply.finished` sink over an executed action shall leave the receipt
`executed`, the emitted disposition and the returned one shall be the
same value, the replayed key shall return that same `executed` receipt,
and the sink failure shall surface from the next public boundary that
drains rather than being discarded or recorded as the effect's
settlement; unless an abort mid-execution settles
a `failed` receipt whose error reflects the abort while the boundary
drains cleanly; and unless every executed or rejected `apply` traces
as one paired `apply.started`/`apply.finished` carrying the action id,
idempotency key, and receipt disposition under a session-unique
`apply-<n>` call id, with no new pair on a replayed key.
The suite shall assert those payloads over every `apply.finished` the
trace holds, never over a disposition-filtered subset: the executed
and rejected settlements, the pre-acceptance abort finish, and the
best-effort finish a rejected `apply.started` sink emits shall each
carry the receipt disposition with its reason, normalized error, or
projected run result and no start-only field, `stateId` appearing on
`apply.started` alone
([slc/link.md](../../slc/link.md#playbook-trace)) (verifying [[playbook-runtime-52](#playbook-runtime-52)]).

#### playbook-runtime-54

Where the integration suite constructs a linked artifact against the real shared engine, when its shared-factory declaration is absent, malformed, of schema `1`, `2`, or `3`, or disagrees with the loaded engine, the suite shall fail unless runtime construction rejects before any machine interpretation or agent call with a diagnostic naming the offending declaration and supported value (verifying [[playbook-runtime-50](#playbook-runtime-50)]).
The suite shall also fail unless the engine exports the frozen supported set `[4]`; exposes each successfully constructed shared factory's exact validated `{ artifactSchema, runtimeAbi }` pair as an immutable own `compat` data property whose frozen value remains identical after later mutation of the supplied spec; accepts valid and explicit roleless-empty outcome metadata; rejects missing, extra, accessor, unknown, wrongly owned, or FSM-mismatched state, outcome, payload-field, and authority declarations, an `effect` or `runtime` authority and a `repositoryDisposition` included, before a player call; rejects a player state that declares `needsBossReply` without a presentation-owned question or without being resumable; and proves the configured options reach FSM input as a detached copy (verifying [[playbook-runtime-50](#playbook-runtime-50)]).

#### playbook-runtime-98

When the failure-cause suite drives the closed validator, the shared factory over the real CODE artifact, a flat direct-Captain machine, a flat player-and-script machine, the real compiled Captain artifact, a progress-record port, and a nested-call fixture, it shall fail unless the validator accepts exactly one detached frozen shape per declared code and rejects a non-object, an unknown or missing code, an extra top-level member, a missing or foreign evidence member, an empty reason, a stack-bearing error record, and a nested cause five deep or not a cause (verifying [[playbook-runtime-96](#playbook-runtime-96)]).
The suite shall fail unless a rejected player port, an `error` player result, a refused adjudication, an aborted turn — at a player call, at a direct-Captain state, and at the compiled Captain's own decision state alike, at each whether the host then settles the call `aborted` or rejects with the signal's reason, and at a direct-Captain state also when the stop lands in the started-trace sink, before the host call begins, or in the output adjudication, and at a player call also when it lands in the started-trace sink, at a script step when the turn aborts while its command runs, and at any step when the stop lands in its progress record — an `aborted` player result on a live signal, an `aborted` Captain result on a live signal at both Captain states, an `error` Captain result with and without a host error string publishing `runtime-defect` whose reason is that error or the runtime's own status message, a nested playbook's failed result, and a failure the runtime marks with nothing more specific each publish their own code with its bounded evidence (verifying [[playbook-runtime-96](#playbook-runtime-96)], [[playbook-runtime-47](#playbook-runtime-47)], and [[playbook-runtime-77](#playbook-runtime-77)]).
The suite shall fail unless one such cause reaches the failed state's status data, its transition and settled-input telemetry, the run result, the control view, and the exported machine snapshot alike — for a thrown value that refuses the cause as for one that carries it — and unless a later Boss turn that leaves the parked failure in place, a restored snapshot, and an adopted retained generation still publish the cause their source runtime decided (verifying [[playbook-runtime-96](#playbook-runtime-96)], [[playbook-runtime-3](#playbook-runtime-3)], [[playbook-runtime-14](#playbook-runtime-14)], and [[playbook-runtime-52](#playbook-runtime-52)]).
The suite shall fail unless, over a flat machine whose `lastError` keeps a JSON-safe `{ name, message }` record in place of the thrown value, a rejected player port, an `error` player result, a refused adjudication, and a nested playbook's failed result each publish their own code from the failed state's status data, its transition telemetry, the control view, the exported snapshot, and — where the turn settles rather than rejects — the run result, and unless a later Boss turn that leaves that failure in place and a restored snapshot still publish it (verifying [[playbook-runtime-96](#playbook-runtime-96)]).
