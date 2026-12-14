<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# playbook-runtime: Linked Playbook Runtime

## Intent

This package specifies the host-facing and internal contracts of linked playbook runtimes, including Boss turns, players, Captain calls, composition, tracing, persistence, control, and integration verification.

## External Behavior

### Turn input

#### playbook-runtime-1

Where a fresh nonempty Boss turn reaches CODE, REVIEW, or DECIDE while the runtime is ready, failed, or terminal and has no pending Boss question and no call parked open [[call-continuation-14](call-continuation.md#call-continuation-14)], the runtime shall send the artifact's deterministic initial event with the exact Boss text in its declared input field: `START_CODE.callerInput`, `START_REVIEW.callerInput`, or `START_DECIDE.callerTopic`, except that a governed artifact-schema-3 failure-state retry shall remain unmapped when the automatic-replay fence of [[playbook-runtime-71](#playbook-runtime-71)] does not authorize it.
The runtime shall make no judge call for that entry and shall treat slash-prefixed text that reaches it as ordinary Boss text.

#### playbook-runtime-2

Where a nonempty Boss turn reaches a runtime with one or more pending Boss questions or a call parked open, the runtime shall ask the judge to select `BOSS_REPLY` for one identified question, the continuation of the call parked open [[call-continuation-11](call-continuation.md#call-continuation-11)], an artifact-declared interrupt for a fresh directive, past a call parked open only as [[playbook-runtime-71](#playbook-runtime-71)] allows, or no action, while the runtime itself supplies the Boss text verbatim as the answer or replacement intent.
When the text is empty or whitespace-only, the runtime shall take no FSM action and make no judge call.
When the judge returns no valid event and payload, the runtime shall report the reason and take no FSM action.

### Turn progress

#### playbook-runtime-3

Where a factory-backed artifact supplies linker-emitted `roleStates` and no artifact-specific status override, while a Boss turn is in progress, the runtime shall surface the canonical human-readable status stream below without exposing judge JSON, raw state-id fallbacks, or the Boss text already visible at the prompt:

- Before sending a selected Boss event, emit its bare type such as `START_CODE` as Captain speech.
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
Every configured option slice shall be plain JSON and shall reject the reserved own key `hostCapabilities` before and after registry option validation under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)]; live host construction capabilities are not workflow options.

### Module boundary

#### playbook-runtime-5

Each linked workflow runtime shall import its FSM and the shared runtime contract types from `@sublang/playbook/runtime`, hold no host-specific type, and interact with its host only through `PlaybookPorts`.
Each public workflow module shall default-export a `createPlaybookRuntime(options)` factory and shall re-export rather than redefine the shared runtime types.
Every maintained artifact shall use `createXStatePlaybookRuntime` from `@sublang/playbook/xstate-runtime` — a flat single-region FSM directly and an FSM with compiled parallel groups through the parallel profile of [[playbook-runtime-87](#playbook-runtime-87)] — while an artifact outside this package may supply linked machinery of its own that implements the same public contract per [DR-019](../decisions/019-shared-linked-runtime-factory.md) and [DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md).
The registry shall receive configured options and the artifact-bound current-host capability of [[playbook-runtime-50](#playbook-runtime-50)] separately under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] and shall compose them into the shared factory's exact disjoint construction object only when constructing a fresh, restored, or adopted runtime; this construction shall not widen `PlaybookPorts` or `handleBossInput`.

#### playbook-runtime-34

The package shall provide a module resolvable as
`@sublang/playbook/runtime` whose only values are the closed failure-code list
`PLAYBOOK_FAILURE_CODES` and its validator `assertPlaybookFailureCause`
([[playbook-runtime-96](#playbook-runtime-96)]) and which is the single authored source of the
runtime contract types `PlaybookFailureCode`, `PlaybookFailureCause`,
`PlaybookFailureEvidence`, `PlaybookFailurePaths`, `PlaybookRecoveryCheckpoint`, `PlaybookRecoveryOffer`,
`PlaybookFailureErrorEvidence`, `PlaybookControlStanding`,
`PlaybookDeliveryIdentifier`, `PlaybookDeliveryMilestone`, `PlaybookDeliveryRecord`, `PlaybookDeliveryView`, `PlaybookChildDelivery`,
`PlaybookControlActionReason`, `PlayerResult`, `PlayerCallOptions`,
`PlaybookRoleBinding`, `PlayerSessionStore`, `CaptainResult`, `CaptainCallOptions`,
`JsonValue`, `NormalizedError`,
`PlaybookCallRequest`, `PlaybookCallResult`, `PlaybookCallStart`,
`PlaybookStateValue`, `PlaybookState`, `PlaybookPendingCall`, `PlaybookTerminalOutcome`,
`PlaybookRunResult`, `PlaybookPendingBossQuestion`, `PlaybookRepositoryDisposition`, `PlaybookRepositoryObservation`, `PlaybookRepositoryReceipt`,
`PlaybookEffectBoundary`, `PlaybookEffectBoundaryStart`, `PlaybookEffectLogicalOperation`, `PlaybookEffectLedger`, `PlaybookEffectLedgerCommand`, `PlaybookEffectLedgerCommandBatch`, `PlaybookEffectLedgerCapability`, `PlaybookControlAction`, `PlaybookControlView`,
`PlaybookControlReceipt`, `PlaybookRetainedGenerationMetadata`, `PlaybookAdoptionContext`, `PlaybookPorts`, `PlaybookSession`,
`PlaybookTraceType`, `PlaybookTraceEvent`,
`PlaybookRuntime`, `PlaybookStepRecord`, and `PlaybookRuntimeFactory<Options = unknown>`, as
the TypeScript projection of
[slc/link.md](../../slc/link.md#playbookruntime-contract).
The executable `@sublang/playbook/xstate-runtime` module shall export `assertPlaybookEffectLedger`, `emptyPlaybookEffectLedger`, and `isPlaybookEffectLedgerMonotonicExtension` over those shared contract types, plus `PlaybookSemanticFieldAuthority`, `PlaybookSemanticOutcomeSpec`, `PlaybookSemanticEvidenceInput`, `PlaybookReconciledSemanticOutput`, `PlaybookRetainedSemanticEvidence`, `PlaybookSemanticReconciliationReason`, `PlaybookSemanticReconciliation`, `PlaybookSemanticCandidateStructureError`, and `reconcilePlaybookSemanticEvidence` as the centralized semantic-reconciliation surface of [[playbook-runtime-77](#playbook-runtime-77)].
That module shall also export `renderGovernedOutcomeContract`, the judge-facing governed reply-contract rendering of [[playbook-runtime-10](#playbook-runtime-10)], so linked machinery an artifact supplies of its own under [[playbook-runtime-5](#playbook-runtime-5)] renders the identical contract rather than restating it.
It shall further export `PlaybookSemanticValueShape`, `PlaybookSemanticValueShapes`, `describePlaybookSemanticValueShape`, and `inferSemanticValueShapes`, the machine-admitted semantic shape contract of [[playbook-runtime-48](#playbook-runtime-48)], so that machinery reads, renders, and enforces the same shapes.
`PlaybookPendingBossQuestion` shall carry `questionId`, exact `question`, optional `sourceItem`, and an `asker` discriminated as `{ kind: 'captain' }` or `{ kind: 'role', roleId: string }`; it shall expose no overloaded player field.
`PlayerResult.status` shall be the union `'ok' | 'aborted' | 'error'`,
`PlayerResult` shall expose optional `resumeToken`, `PlayerCallOptions`
shall require `resume: string | false` and permit an optional full-context `freshPrompt: string` for fresh fallback.
The runtime shall supply `continuedCall: true` exactly when `resume` is `false` and the same logical call has already admitted an exchange [[call-continuation-16](call-continuation.md#call-continuation-16)], so the host records a missing hint [[session-storage-8](session-storage.md#session-storage-8)].
`CaptainResult.status` shall be the
same union without a resume token, `CaptainCallOptions` shall require
`visibility: 'visible' | 'hidden'` and `resume: string | false`, and shall
expose optional `allowedTools?: readonly string[]` so an explicit empty list
requests tool isolation while omission preserves the host Captain's configured
tools. `PlaybookRuntime.init` shall
accept a `PlaybookSession` whose optional `roleBindings` maps each local role to `playerId` and `promptIdentity` strings with optional `promptModelScope` [[playbook-runtime-15](#playbook-runtime-15)] and whose optional `playerSessions` implements the exact synchronous store contract in [[playbook-runtime-58](#playbook-runtime-58)], and `PlaybookPorts` shall require
the members `callPlayer`,
`callCaptain`, `callJudge`, `callPlaybook`, `emitStatus`, and
`emitTelemetry`.
`PlaybookPorts` shall expose optional `readChildDelivery?(callId: string): PlaybookChildDelivery | undefined` for synchronous handoff validation [[playbook-runtime-114](#playbook-runtime-114)].
`PlaybookPorts` shall expose optional `recordStep?(step: PlaybookStepRecord, position?: PlaybookRuntimeSnapshot): Promise<void>`, `recordPosition?(position: PlaybookRuntimeSnapshot): Promise<void>`, and `recordUnavailablePosition?(): Promise<void>` for durable invocation progress [[recovery-18](recovery.md#recovery-18)].
Where supplied, the shared runtime shall validate and capture both position ports as own function-valued data properties at session binding.
When the shared runtime records a governed player exchange's position before effect admission, including before the boundary that consumes a bound deferred answer, it shall await `recordPosition` where supplied and a full position can be exported, or `recordUnavailablePosition` where supplied and no full position can be exported, starting no step and stopping admission if the callback fails [[call-continuation-16](call-continuation.md#call-continuation-16)] [[recovery-18](recovery.md#recovery-18)].
`PlaybookRuntime.handleBossInput` shall accept exactly `{ text, signal, onAccepted? }`, calling the optional `onAccepted` synchronously immediately before sending the accepted event, or, for words the next exchange of a parked call carries, where that exchange is admitted [[call-continuation-16](call-continuation.md#call-continuation-16)], at most once and never on refused input:
no FSM event, parsed decision, or other host-decided input shall enter a
runtime through it, so a host's per-turn resolution of a Boss turn reaches a
compiled runtime only as a linker-exposed option member whose type the
artifact itself declares
([slc/link.md](../../slc/link.md#playbookruntime-contract)), which that
runtime's own classification maps to an FSM entry event
([[playbook-runtime-7](#playbook-runtime-7)], [[captain-playbook-9](captain-playbook.md#captain-playbook-9)]).
That keeps the shared contract module free of host and playbook types while
leaving the injection path typed end to end at the artifact.
`PlaybookRunResult` shall include the exact state-only variant `{ outcome: 'unresolved-effect', state: PlaybookState }` governed by [[playbook-runtime-79](#playbook-runtime-79)], with no optional member or bounded repository evidence.
`PlaybookTerminalOutcome` shall contain the nonempty `stateId`, the `kind` union `'success' | 'failure'`, and the optional `description`, and shall appear as the optional member `terminal` on exactly two variants — the `terminal` `PlaybookRunResult` arm and the `ok` `PlaybookCallResult` arm — carrying the compiled terminal record of [[playbook-runtime-83](#playbook-runtime-83)].
`PlaybookRuntime` shall declare the optional host-only method `unresolvedEffectEnvelopes?(): readonly ({ readonly kind: 'boundary'; readonly boundaryId: string } | { readonly kind: 'logical-operation'; readonly operationId: string })[]`, whose exact nonblank durable identities shall name every effect-possible, outcome-unresolved envelope the runtime currently retains so the host can project its own authoritative ledger, and the method shall expose no receipt, repository observation, semantic evidence, prose, or live authority and shall add no member to `PlaybookRunResult`.
`PlaybookRuntime` shall declare the optional read-only retention-classification marker `retainedGenerationMetadata?: PlaybookRetainedGenerationMetadata`, whose value contains exactly the read-only string array `unfinishedFinalStateIds`; absence means the runtime contributes no retained generation, while presence supplies only terminal classification metadata and does not itself supply the independently feature-detected adoption capability.
`PlaybookAdoptionContext` shall contain exactly the nonempty string `sourceSessionId`, the nonempty string `sourceGenerationId` naming the retained stack root frame's `rootSessionId` from [[playbook-captain-41](playbook-captain.md#playbook-captain-41)], the optional nonempty string `targetChildSessionId`, and the optional positive safe integer `sourceSequence` of [[playbook-runtime-65](#playbook-runtime-65)].
`PlaybookRuntime` shall declare the adoption capability as the optional member `adopt?(session: PlaybookSession, snapshot: PlaybookRuntimeSnapshot, context: PlaybookAdoptionContext): Promise<void>`.
`PlaybookRuntime` shall declare the optional control-surface pair —
`describe?(): PlaybookControlView` and
`apply?(input: { actionId: string; key: string; signal: AbortSignal; followUp?: string }):
Promise<PlaybookControlReceipt>` — implemented both or neither
([slc/link.md](../../slc/link.md#control-surface-optional));
`PlaybookControlView` shall carry `state`, the optional
runtime-published `stateDescription` naming what that state means
([[playbook-runtime-52](#playbook-runtime-52)]), the optional JSON-safe
`context` projection its runtime authors ([[playbook-runtime-52](#playbook-runtime-52)]),
`pendingQuestions`, optional `lastError`, the optional delivery view `delivery` [[playbook-runtime-113](#playbook-runtime-113)] [[playbook-runtime-114](#playbook-runtime-114)], the optional preparation offer [[recovery-5](recovery.md#recovery-5)], and `actions` of
`PlaybookControlAction` (`id`, `label`, optional `standing` and `reason`
[[playbook-runtime-97](#playbook-runtime-97)]), and `PlaybookControlReceipt`
shall discriminate exactly `rejected` (with `reason`, before any
effect), `executed` (with the `run` result), and `failed` (with the
normalized `error` and, when the action produced a settled run result, that `run`, after effects may exist).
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
The supported set shall be exactly `[3]` under runtime ABI `1` and shall exclude every legacy artifact schema.
Each successfully constructed shared factory shall expose the exact validated `{ artifactSchema, runtimeAbi }` pair as an immutable own `compat` data property, captured before later mutation of the supplied spec, so a containing registry can declare the factory profile without duplicating or re-reading link-time compatibility.
Schema `3` shall require `outcomeAuthority` as an own exact plain-JSON data property whose `governedPlayerStates` keys exactly cover `roleStates`, or are explicitly empty for a roleless artifact; each governed state shall exactly cover its invoked result outcomes, each outcome shall carry only `fields` and `repositoryDisposition`, and its field keys shall exactly cover the non-`guard` payload fields named by that outcome's result description.
Each schema-3 payload field shall declare exactly one of `presentation`, `semantic`, `effect`, or `runtime` authority: `question` and every linker-declared verbatim field shall be presentation-owned, `latestCommit` shall be effect-owned, and `irNumber` and `irTask` shall be semantic-owned, while the outcome key owns the semantic discriminator.
Each schema-3 outcome shall declare exactly one repository disposition from `unchanged`, `one-descendant-commit`, or `deferred`; effect-owned fields shall occur only on `one-descendant-commit` or `unchanged` ([DR-045](../decisions/045-unchanged-receipt-revision-authority.md)), and `deferred` shall occur only on `needsBossReply` with a presentation-owned question and a sibling `one-descendant-commit` outcome.
The linker shall derive that disposition from the source-derived operation and the outcome's required repository effect independently of payload-field presence; a commit-required completion shall declare `one-descendant-commit` even for a generic `done` arm with `fields: {}`, and absence of an effect-owned field shall not justify `unchanged`.
For a Captain-hosted schema-3 artifact, the host capability shall contain exactly `{ authority, repository, effectLedger, preparePlayerEntry? }`: `authority` shall contain the artifact id and schema `3`, current working directory, logical Captain-session id, current lease-owner token, canonical `{ worktree, gitDir }` identity, and detached exact required-role and concurrent-role-set declarations; `repository` shall contain that identical canonical identity plus the observation operation of [[playbook-runtime-67](#playbook-runtime-67)] and the host-bound claim-acquisition, exclusive-call, declared-cohort, and deferred-operation transaction of [[playbook-runtime-73](#playbook-runtime-73)] assembled under [[playbook-cli-20](playbook-cli.md#playbook-cli-20)], each bound against caller replacement of host-owned worktree, cohort, or deferred-operation authority; and `effectLedger` shall contain the synchronous detached current mirror and current host's atomic `writeAhead(commands)` operation of [[playbook-runtime-69](#playbook-runtime-69)].
The shell shall supply the optional `preparePlayerEntry(entry: { sourceStateId: string, signal: AbortSignal }): Promise<void>` callback for a nonempty entry declaration in the loaded registry under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] and [[playbook-cli-109](playbook-cli.md#playbook-cli-109)], and the repository capability may expose `prepareEntry(mode, signal)` for that host adapter.
When either optional member is present, capability validation shall require it to be an own callable data property without invoking an accessor, and shall reject any inherited, accessor, or noncallable value before execution.
The schema-3 shared factory shall accept one exact construction object `{ configuredOptions, hostCapabilities }`, snapshot and pass only the configured options to FSM input, require the capability member to be a non-null live object, and exclude that member, every nested callback, lease token, and live claim or store handle from `PlaybookPorts`, machine input and context, runtime snapshots, launch projections, and continuation equality.
Only the detached ledger data and canonical identities acknowledged by the ledger channel may enter the versioned snapshot mirror of [[playbook-runtime-45](#playbook-runtime-45)].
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

### Repository effect observation

#### playbook-runtime-67

Where a current host observes a Git worktree for a governed delegated-player boundary, the repository observer shall resolve the canonical real worktree root and capture the exact detached immutable `{ worktree, gitDir, head, branch?, projection, projectionDigest }`, where `head` is a canonical 40- or 64-lowercase-hex Git OID — the all-zero null OID when HEAD names no commit — `branch` is the short name of the branch HEAD names, absent for a detached HEAD or a directory that is not a repository yet and read by no receipt, only by the repository check [[call-continuation-2](call-continuation.md#call-continuation-2)], the verification that returns a held call [[call-continuation-3](call-continuation.md#call-continuation-3)], and the admission of a preparation's change [[call-continuation-4](call-continuation.md#call-continuation-4)] ([DR-090](../decisions/090-every-role-hears-the-boss.md) §4), `projection` is the path-keyed content-addressed projection relative to that HEAD, and `projectionDigest` is exactly `sha256:` plus the lowercase SHA-256 identity of the canonical JSON projection ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §2).
The projection shall contain index entries that differ from the HEAD tree with their modes and blob identities, tracked worktree entries that differ from the index with their modes and content identities, and every non-ignored untracked path with its mode and content identity; it shall recursively content-address a reported nested Git worktree and shall exclude ignored-only paths, Git administrative data, and timestamps.
An observation that changes while it is sampled, encounters an index flag suppressing tracked-worktree inspection, or cannot represent a reported path and its content identity losslessly shall fail closed as ambiguous rather than publish a mixed or lossy projection.
For receipt classification, a call is effect-authorized exactly when at least one declared outcome carries `one-descendant-commit`, and it is declared exclusively `unchanged` exactly when every declared outcome carries `unchanged`, using the repository-disposition contract under [[playbook-runtime-50](#playbook-runtime-50)].
When a complete after observation is reconciled with a baseline, the observer shall classify exactly:

- `unchanged` only when HEAD and the complete projection are byte-equal;
- `one-descendant-commit`, carrying the after OID, only when after HEAD descends from baseline HEAD by one or more new commits — those reachable from after HEAD and not from baseline HEAD, every reachable commit for the null HEAD, so a first root commit qualifies — and every baseline projection entry is preserved, absorbed by those commits, or altered and carried by them, with no other entry in the after projection ([DR-062](../decisions/062-pre-existing-changes-are-context.md), [DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md));
- `rewritten-or-non-descendant` for ancestry loss, including an after HEAD that names no commit;
- `worktree-only-change` for a same-HEAD projection delta from an effect-authorized call only when every baseline projection entry is preserved or altered, none lost;
- `concurrent-or-foreign-change` for any delta from a call declared exclusively `unchanged`; and
- `observation-ambiguous` for an unstable or lossy observation, a baseline entry lost, a baseline entry altered but left uncommitted beside a commit, post-commit residual, cohort overlap, or other delta that cannot be attributed uniquely.

For every classification, a preparation's admitted change [[call-continuation-4](call-continuation.md#call-continuation-4)] shall count as part of the baseline projection: a receipt of the call completed after that change records as its baseline the kept baseline with the admitted entries in its projection, its HEAD and branch unchanged, and the change itself is read from the call's observations and stored nowhere else.

The observer shall produce no `multiple-commits` receipt; one recorded before [DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md) shall stay a readable classification of more than one descendant commit.
A baseline projection entry is *preserved* when the after projection holds its byte-equal entry, *absorbed* when it is gone from the after projection and the after HEAD tree carries the content the baseline recorded for that path — the worktree content of a modified or untracked entry, the index content of a staged entry, the absence of a deleted one — *altered* when it stands in the after projection as a different entry — a worktree deletion only where the index or the after HEAD tree still holds the content the baseline recorded — or the commit carries the path with other content, and *lost* when the Boss's content is nowhere — the after projection holds the path as a worktree deletion with that content in neither the index nor the after HEAD tree, or the entry is gone from the after projection and the commit does not carry the path's change, which a commit that drops the path never does; a rename, an unmerged path, a submodule, or a nested worktree is preserved when byte-equal and otherwise lost, and content is compared by the projection's own content addressing, never by Git object id alone.
Receipt classification shall compare the complete projections and ancestry without a post-hoc path filter, shall treat byte- and mode-identical pre-existing dirt as zero delta, shall record the absorbed, altered, and lost paths on the receipt [[playbook-runtime-69](#playbook-runtime-69)], and shall not claim that cooperative observation excludes or identifies every foreign writer.

### Durable effect ledger

#### playbook-runtime-69

Where a schema-3 delegated-player boundary is governed by [[playbook-runtime-50](#playbook-runtime-50)], the current host's effect ledger shall be an exact detached plain-JSON value `{ schemaVersion: 1, revision, boundaries, logicalOperations }` whose nonnegative `revision` is zero if and only if both ordered ledgers are empty and otherwise advances once for each accepted non-idempotent batch, whose `boundaries` have contiguous positive `sequence` in physical order from one, and whose `logicalOperations` have their own contiguous positive `sequence` from one in first-physical-boundary order ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §2-§4).
Each physical boundary shall contain exactly `sequence`, UUID `boundaryId`, UUID `attemptId`, positive `attemptNumber`, `playbookId`, UUID `runtimeSessionId`, positive `turnId`, nonempty `callId`, `roleId`, and `sourceStateId`, exact detached plain-JSON `sourceOutcomeSchema`, the nonempty deduplicated ordered `dispositions` supplied from the schema-3 authority already validated under [[playbook-runtime-50](#playbook-runtime-50)], canonical `{ worktree, gitDir }`, detached `baseline`, optional detached `after`, optional `physicalReceipt`, optional immutable `restored` observation permitting only verified read-only replay [[recovery-12](recovery.md#recovery-12)], optional opaque `finalText`, optional plain-JSON `semanticCandidate`, optional plain-JSON `initialSemanticCandidate`, exact `correctionBudget: { limit: 1, spent: boolean }`, optional host-owned UUID `cohortId`, optional UUID `logicalOperationId`, optional `check`, exactly `passed` or `failed`, optional `callReceipt`, and optional `namedCommit`, a canonical Git OID; `initialSemanticCandidate` shall occur only after one spent correction replaces `semanticCandidate`, shall equal that prior candidate, and shall then remain immutable with the replacement.
A boundary's `check` shall record what the repository check found at that exchange's end [[call-continuation-2](call-continuation.md#call-continuation-2)], shall be written with its `physicalReceipt` in the same atomic update and never changed after it, and shall be absent only on a boundary completed without that check, as one completed in recovery or by a release before this member is ([DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md)).
A boundary's `callReceipt` shall be the complete receipt that reconciles its logical operation's original baseline with what was observed after its own exchange, in the form of a physical receipt but for that baseline and so `observation-ambiguous` without `after` where that exchange has no after observation, shall occur only on a boundary of a logical operation that is not the operation's first, shall be written on every such boundary with its `physicalReceipt` in the same atomic update, by a live completion and by recovery alike, and never changed after it, and shall be absent from one only where a release before this member completed it, so what a call had proved at each exchange is read without the repository ([DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md)).
A boundary's `namedCommit` shall record the commit already at HEAD by which the reconciler resolved a commit outcome over that boundary's final text [[playbook-runtime-77](#playbook-runtime-77)], shall equal its after HEAD, shall occur only on a complete boundary whose dispositions include `one-descendant-commit` and not `unchanged`, and shall be written once, with its receipt or in the later update that precedes that outcome's delivery, and never changed after it ([DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md)).
A `cohortId` shall occur on every and only member of one contiguous all-`unchanged` group, shall be unique to that group, and shall bind distinct roles whose order is one artifact-declared concurrent role set; every member shall share attempt, playbook, runtime-session, turn, canonical-worktree, and baseline identity and shall be uniformly started or uniformly complete, complete members shall carry the identical after observation, receipt, and `check`, and no later boundary may reuse the id.
A complete physical receipt shall contain exactly `classification` from [[playbook-runtime-67](#playbook-runtime-67)], the exact `baseline`, optional complete `after`, optional `commitOid`, an optional `commits` list of every new commit's OID — two or more, unique, none the baseline HEAD, oldest first and ending at `commitOid` — present exactly when a `one-descendant-commit` receipt's HEAD advanced by more than one commit ([DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md)), and an optional closed `preExisting` member `{ absorbed, altered, lost }` of sorted unique pairwise-disjoint baseline projection paths, present exactly when one list is nonempty and only on `one-descendant-commit`, `worktree-only-change`, or `observation-ambiguous` ([DR-062](../decisions/062-pre-existing-changes-are-context.md)); its observations shall equal the enclosing boundary members, a boundary `after` shall occur only with that receipt in the same atomic update, `after` shall be absent only for `observation-ambiguous`, `commitOid` shall occur if and only if it proves `one-descendant-commit` and shall equal `after.head`, and a started boundary with no after and receipt is effect-possible and shall never be represented as completed.
Each logical operation shall contain exactly `sequence`, UUID `operationId`, `playbookId`, UUID `runtimeSessionId`, a nonempty physical-order unique `boundaryIds` list, `originalBaseline`, optional latest `checkpoint`, optional exact pending question with nonempty exact identity and nonblank content, optional exact token-free `playerContinuation: {v:1,playerId:string}`, boolean `checkpointRestorationEligible`, and optional cumulative `logicalReceipt`; its first boundary, original baseline, prior boundary-id prefix, and completed receipt shall remain fixed; every named boundary shall exist, reciprocally name that operation, share its playbook and runtime-session identity, use the first boundary's exact baseline as the operation's original baseline and its canonical worktree, and after the first start from the checkpoint its start consumes; its checkpoint shall equal its latest boundary's after observation, that boundary's baseline where its end failed the call's repository check [[call-continuation-3](call-continuation.md#call-continuation-3)], or the observation after a later admitted change of a preparation [[call-continuation-4](call-continuation.md#call-continuation-4)]; the checkpoint and player continuation shall occur together or both be absent, and a pending question only with them; and eligibility shall require that bound group.
A replacement may append physical-order boundary ids and replace or clear the complete current bound group together with eligibility, while an existing logical receipt remains immutable. The optional receipt shall require every physical receipt and reconcile the original baseline with the final after observation rather than replace any physical receipt ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §4).
No boundary or logical operation shall carry a capability function, abort signal, lease-owner token, repository-claim handle, session-store handle, or other live object.
The capability shall expose its complete current mirror synchronously and one atomic `writeAhead` accepting a nonempty ordered batch drawn from exactly four nonempty command variants: `start-boundaries`, whose `PlaybookEffectBoundaryStart` inputs omit store-owned `sequence`, `attemptId`, and `attemptNumber` plus completion-only `after`, `physicalReceipt`, `check`, `callReceipt`, `namedCommit`, `restored`, `finalText`, `semanticCandidate`, and `initialSemanticCandidate`; `replace-boundaries`, whose `replacements` entries carry an exact expected and next boundary under one identity; `append-logical-operations`, whose `operations` inputs omit store-owned `sequence`; and `replace-logical-operations`, whose `replacements` entries carry an exact expected and next operation under one identity.
The host shall apply the batch's commands in order as one ledger transition, validate the final cross-reference graph after the complete batch, and acknowledge only one atomic persistence and revision increment; an exact start or append replay under the same boundary or operation identities and payload shall return the same detached frozen acknowledgement without advancing revision, while conflicting identity reuse, a stale replace `expected` value, a changed immutable member, non-prefix start, nonmonotonic replacement, or final cross-reference violation shall reject the complete batch without mutation. A spent correction may replace `semanticCandidate` exactly once only while adding `initialSemanticCandidate` equal to the prior candidate; neither candidate may then change.
A replacement may add `namedCommit` to a complete boundary once, and it may not then change.
The runtime shall replace its synchronous mirror only with the detached frozen ledger acknowledged after the host's atomic durable write, and every linked workflow runtime construction, restore, and adoption shall require that full mirror to equal the current host mirror; the internal compiled Captain runtime shall instead use the canonical empty version-1 ledger at revision zero.
Before a player begins, the coordinator shall persist one started boundary containing the captured baseline; a declared cohort shall assign one fresh shared `cohortId` and persist every member's start in one batch before any member begins.
After the operation settles and while the cooperative claim remains held, the coordinator shall persist the complete after observation, physical receipt, available envelope evidence, and any logical-operation update; an optional live completion mapper may supply only `finalText`, `semanticCandidate`, `logicalOperationId`, additional typed ledger commands for that same atomic completion, one `deferred` binding carrying optional UUID `operationId`, exact `playerContinuation`, and the exact `pendingQuestion` where the call waits on one, or literal `unresolved: true`, where `deferred` shall be mutually exclusive with `unresolved`, `logicalOperationId`, and commands under [[playbook-runtime-73](#playbook-runtime-73)]; the mapper shall never itself enter persisted data, and a cohort shall persist all member receipts in one batch before release.
Every successfully completed governed-call transaction—an exclusive call, deferred continuation, or cohort—shall return the acknowledged ledger and its exact completed-boundary `physicalReceipt` values, and a completed chain of a logical operation shall additionally return that acknowledged operation's exact `logicalReceipt`; no pre-persistence capture or divergent receipt shall become runtime reconciliation evidence.
Where that post-operation persistence fails or is indeterminate, the current host shall quarantine the repository claim together with the exact proposed completion batch, and authoritative same-process recovery shall retry that batch or retire an already acknowledged claim. Where the operation has started but receipt capture, completion mapping, or detached-batch construction fails before an exact batch exists, the live claim shall remain quarantined and same-process recovery shall neither synthesize evidence nor release it; only process death shall permit a successor to reconstruct missing evidence from the persisted baseline, and no path shall release the claim around an unrecorded effect.

### Automatic replay fence

#### playbook-runtime-71

Where a delegated-player boundary is governed by an artifact-schema-3 outcome contract [[playbook-runtime-50](#playbook-runtime-50)], the runtime shall authorize either of the following forms of governed player reentry only from the current host-acknowledged durable effect ledger of [[playbook-runtime-69](#playbook-runtime-69)] under [DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §4:

- An exchange of an open call after its first, the fixed request after an empty reply [[playbook-runtime-9](#playbook-runtime-9)] included, may start only after its preceding physical boundary occurs in the acknowledged mirror with a complete `physicalReceipt` and the call passes its repository check [[call-continuation-2](call-continuation.md#call-continuation-2)].
- New Boss text mapped to the failure-state entry event of [[playbook-runtime-1](#playbook-runtime-1)], an interrupt for a fresh directive selected past a call parked open [[playbook-runtime-2](#playbook-runtime-2)], and every explicit-state jump out of that failure state [[playbook-runtime-52](#playbook-runtime-52)] may be mapped, advertised, or accepted only when every governed physical boundary in the failed host attempt's `attemptId` group occurs in that mirror with a complete `physicalReceipt` whose `classification` is exactly `unchanged`, and only while its authoritative ledger has no open logical operation owned by the runtime or its retained source lineage [[playbook-runtime-73](#playbook-runtime-73)], whose boundaries may lie in earlier attempts.

A missing boundary, missing receipt, or incomplete boundary shall start no further exchange, and it or any classification other than `unchanged` shall suppress entry events and explicit-state jumps derived from that attempt and retain the acknowledged ledger evidence unchanged for later reconciliation.
The invocation-local checkpoint retry of a step that calls no player shall instead establish replay safety from its own boundary prefix [[recovery-3](recovery.md#recovery-3)], while the retry of a player step whose call started an exchange shall continue that call under its check [[call-continuation-15](call-continuation.md#call-continuation-15)], after a separately verified restoration where the step may change nothing [[recovery-12](recovery.md#recovery-12)].
When a governed runtime enters its failure state, it shall bind the retry decision to every effect-ledger boundary appended since the causal public boundary began, including a nested or sibling runtime's boundary: an exportable failed snapshot shall carry `failedEffectAttempt` with the exact pre-boundary `boundaryPrefix` and the one causal host-attempt UUID as `attemptId`, use `null` as that attempt id only when the ledger suffix after the prefix is empty, or omit the member when the causal attempt is unknown; restore shall preserve those three meanings, and an unknown or multi-attempt causal set shall authorize no replay.
Where that public boundary suspends a nested playbook call before it can fail, the suspended-call snapshot shall preserve the same prefix as nonnegative `effectBoundaryPrefixSequence`, use explicit `null` when the prefix observation is unknown, and restore it for the eventual child-result boundary; a legacy snapshot that omits it shall conservatively use the complete ledger.
The fence shall not alter nongoverned delegated calls or direct-Captain corrective re-asks, and an authored Boss-reply continuation shall pass only the repository check of the first form.

### Deferred Boss continuation

#### playbook-runtime-73

Where an artifact-schema-3 delegated-player candidate selects a `deferred` `needsBossReply` arm under [[playbook-runtime-50](#playbook-runtime-50)] and passes admission [[playbook-runtime-77](#playbook-runtime-77)], the runtime and current host shall maintain one logical operation under [[playbook-runtime-69](#playbook-runtime-69)] for the complete authored question chain ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §4).
The first or a repeated question shall become pending, emit status, or enter an exportable wait only after its physical boundary has a complete after observation that passes the call's repository check [[call-continuation-2](call-continuation.md#call-continuation-2)], a commit with work left beside it included, and while the same-worktree claim remains held the host has atomically bound that boundary to the operation's stable UUID, immutable original baseline, full physical-order boundary chain, latest after checkpoint, exact pending question, and exact token-free player descriptor `{v:1,playerId}`, with provider continuity selected separately from the current player store when the call starts [[session-storage-7](session-storage.md#session-storage-7)].
Where a later nonblank Boss turn classifies as a valid reply to that exact pending question, the host shall reacquire the exclusive same-worktree claim, compare one current observation with the complete saved checkpoint, and start exactly one authored question-and-answer player continuation only when they are equal; before the player begins, one acknowledged atomic ledger update shall append and reciprocally link its new physical boundary and clear the consumed checkpoint, question, continuation, and restoration eligibility without persisting the Boss answer.
Once that start is acknowledged and the runtime sends the authored continuation event, the classification status, that transition, and every later transition, accepted outcome, and status of the continuation shall publish in causal order under [[playbook-runtime-37](#playbook-runtime-37)] — ahead of the continued player call and of any nested playbook call a target state starts — while an exit that starts no player publishes none of them.
A valid reply shall resume the working state of the player that asked: where the machine's transition for it enters no such state, the runtime shall refuse the reply with an error naming that state, before the host is asked to start, leaving the exact wait and logical operation unchanged and starting no player, script, or nested playbook.
Where that start is acknowledged and the machine comes to rest with the continuation's player call never begun, the save of its exchange's position [[call-continuation-16](call-continuation.md#call-continuation-16)] failing, the continuation shall settle with no player called: its boundary completes and its call stays open as after an exchange that ended in error [[call-continuation-6](call-continuation.md#call-continuation-6)], and a step that failed keeps the failure that kept the call from beginning.
The answer shall authorize that one player call alone: once its host has returned, no player shall be called under its boundary again, and where the host failed to save the completion the settlement shall close before the machine is told, so no state it then enters starts a player, script, or nested playbook until its host recovers the ledger.
Where that continuation produces another admissible `deferred` candidate, the host shall replace the bound checkpoint, question, and continuation before claim release or publication while preserving the operation id, original baseline, and every physical receipt; where it produces a final semantic candidate, only the complete cumulative `logicalReceipt` from the original baseline through the final after observation shall reconcile that arm, and the last physical receipt shall remain checkpoint evidence rather than outcome authority.
An empty, malformed, unknown-question, guard-rejected, or otherwise invalid reply shall leave the exact wait and logical operation unchanged and start no player.
A valid reply whose current observation differs from the checkpoint shall start no player, persist neither the answer nor a new boundary, preserve the exact bound wait, and atomically set only that operation's `checkpointRestorationEligible` to true before entering unresolved reconciliation; any fresh directive or other exit from the wait shall likewise start no player but shall clear the bound checkpoint, question, and continuation with eligibility false before entering unresolved reconciliation.
Where an explicit reconciliation retry addresses a still-bound eligible operation, the host shall reacquire the exclusive claim and compare the current observation with the call's last passing observation, its baseline where none passed; equality shall atomically consume eligibility and return the call to where it stood [[call-continuation-3](call-continuation.md#call-continuation-3)], republishing the identical stable pending question or parking the call open as [[call-continuation-14](call-continuation.md#call-continuation-14)] states, without a player call, judge call, or semantic-candidate delivery, while inequality or any other retry shall leave the operation unresolved and unchanged and start no call.
The open logical-operation states shall therefore remain distinguishable after restore: a complete bound triple with eligibility false is the ordinary wait, that same triple with eligibility true is a checkpoint-restorable unresolved wait, a checkpoint and continuation with no question is an open call that waits on none, held and restorable where its eligibility is true, an absent group with eligibility false is a nonrestorable unresolved exit, and a `logicalReceipt` is a completed chain.
Where an artifact-schema-3 governed outcome supplies a presentation-owned question, declares `unchanged`, and enters the authored Boss-reply wait, the runtime shall publish the question only after its exact matching physical receipt is acknowledged under [[playbook-runtime-77](#playbook-runtime-77)], shall create no logical operation and therefore no operation-owned checkpoint, pending-question copy, player-continuation copy, or restoration eligibility, and shall route a later valid answer under [[playbook-runtime-7](#playbook-runtime-7)] through the ordinary authored Boss-reply continuation as a new separately governed physical boundary under a baseline of its own, its message saying so in fixed words where the repository is not as the call last observed it [[call-continuation-2](call-continuation.md#call-continuation-2)].
Where a governed player call stays open after an exchange without a pending question — followed up, stopped, or parked open [[call-continuation-6](call-continuation.md#call-continuation-6)] — and belongs to no logical operation, an exchange whose complete receipt is exactly `unchanged` shall leave it so, its next exchange a new separately governed boundary as an `unchanged` question's answer is, while any other receipt that passes the check shall bind that exchange's boundary, and each later one of the call, as one logical operation as a `deferred` arm's are, under the call's stable UUID, with that boundary's baseline as its original baseline, its checkpoint and player continuation, and no pending question; an exchange that both leaves a change and is accepted is proved by its own physical receipt and binds none.
Each later exchange of a call bound to an operation shall pass the same comparison, append its boundary, and be proved only by the cumulative `logicalReceipt`, as a deferred continuation is.
Where a call bound to an operation is held [[call-continuation-3](call-continuation.md#call-continuation-3)], after an authored answer's continuation as after any other exchange, the host shall keep every boundary with its receipt, leave the operation's player continuation bound with the last passing observation as its checkpoint, binding both again where a start consumed them, and set that operation's eligibility as for a refused answer: that observation is the latest boundary's baseline where its end failed the check and the checkpoint still bound in every other hold.
Where that shared-factory wait [[playbook-runtime-45](#playbook-runtime-45)] resumes a state that also declares a `deferred` `needsBossReply` arm, the runtime shall retain the deferred-binding requirement unless its current authoritative ledger [[playbook-runtime-69](#playbook-runtime-69)] has no open logical operation owned by the runtime or its retained source lineage and its latest physical boundary owned by either identity matches the pending resume state and role, has no logical-operation identity, carries a complete `unchanged` receipt, and revalidates under [[playbook-runtime-77](#playbook-runtime-77)] as a resolved `unchanged` outcome whose question equals the exact pending text.
The runtime shall neither substitute an older matching boundary for that latest owned boundary nor infer the selected disposition from the state's outcome menu, and missing, mismatched, or unresolved origin evidence shall preserve the existing deferred protections across live continuation and restore.
Nongoverned Boss-question paths shall retain their existing continuation behavior.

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
- a compact call carries its full prompt as `PlayerCallOptions.freshPrompt`, which the host uses if the selected conversation is definitively rejected [[session-storage-8](session-storage.md#session-storage-8)]; runtime traces and host observations record the respective prompts actually sent;
- an old composer that ignores the optional argument retains its complete prompt;
- a direct-Captain call after a Boss reply receives the marked verbatim question and reply before its composed prompt in the same way.

#### playbook-runtime-104

While a run has heard a Boss reply, when composing a player call, the runtime shall place the run's Boss exchanges so far, in order, before the composed prompt, whatever the call's role and whether or not its Source retains them ([DR-090](../decisions/090-every-role-hears-the-boss.md) §1):

- a run begins, with no exchange, when the runtime sends a deterministic entry or an event declared on the initial parked state itself, including a classified entry from recoverable failure, or restarts a finished machine; a reply or a global interrupt alone is not an entry, and a refused event starts no run;
- each `BOSS_REPLY` the runtime sends for a pending question appends one exchange — that question's text as asked and the Boss text verbatim — before the machine receives it, a deferred continuation only once its host has started it [[playbook-runtime-73](#playbook-runtime-73)];
- each exchange reads as the marked question and reply blocks of [[playbook-runtime-92](#playbook-runtime-92)], after the role line of [[playbook-runtime-105](#playbook-runtime-105)] and before the call's own marked continuation;
- a call whose input carries a question and reply omits the one exchange equal to them, which its own continuation blocks carry;
- an exchange for Boss's words routed to a call that asked nothing [[call-continuation-11](call-continuation.md#call-continuation-11)] holds no question and reads as its reply block alone;
- the exported snapshot carries the exchanges as `bossExchanges`, a nonempty list of exact `{ question?, reply }` nonblank strings omitted when there is none, and `restore` and adoption take them back, a snapshot without the member holding none.

#### playbook-runtime-105

When composing a player call, the runtime shall open with `Role: <roleId>`, appending ` · Model: <model>` only for a model known for that call [[playbook-runtime-15](#playbook-runtime-15)] ([DR-090](../decisions/090-every-role-hears-the-boss.md) §3), followed in that block only by the instruction of [[call-continuation-18](call-continuation.md#call-continuation-18)].

#### playbook-runtime-9

Where the host supplies `preparePlayerEntry` [[playbook-runtime-50](#playbook-runtime-50)], when an admitted sequential governed player invocation is about to start its first fresh exchange, the runtime shall await that callback with exactly the compiled invocation's source state id as `sourceStateId` and active invocation signal as `signal`, after durably saving its zero-exchange invocation checkpoint [[recovery-1](recovery.md#recovery-1)] [[call-continuation-16](call-continuation.md#call-continuation-16)] and before acquiring a player effect claim, capturing a player baseline, recording a player-call start, or dispatching the player.
The host adapter shall decide whether entry applies to that source state [[playbook-cli-109](playbook-cli.md#playbook-cli-109)].
The runtime shall bypass the callback when delivering a saved or reconstructed result, when the invocation already has a baseline or a started exchange, and when restoring a retained invocation without executing a selected retry.
When the callback rejects with the active invocation signal's exact abort reason, the runtime shall settle through its ordinary cancellation rules [[playbook-runtime-13](#playbook-runtime-13)] with cause `aborted` [[playbook-runtime-96](#playbook-runtime-96)].
For any other rejection carrying a valid `repository-entry-failed` cause [[playbook-runtime-96](#playbook-runtime-96)], the runtime shall settle as `failed` with the same leaf parked at that zero-exchange checkpoint, preserving completed predecessor work and starting no player call, player-call trace pair, or effect-ledger boundary.
When an explicitly selected eligible retry of that checkpoint begins a fresh call [[recovery-3](recovery.md#recovery-3)], the runtime shall run the callback again before the first exchange.

While driving a Boss turn, for each FSM player invocation the
runtime shall consume the canonical local role id unchanged ([[playbook-runtime-8](#playbook-runtime-8)]), compose
the player prompt ([[playbook-5](playbook.md#playbook-5)] and
[[playbook-6](playbook.md#playbook-6)]), and call
`callPlayer(roleId, prompt, signal, options)` with the explicit
resume selection required by [[playbook-runtime-38](#playbook-runtime-38)]. When the result status is
`ok` with a non-empty, non-whitespace-only `finalText`, the
runtime shall adjudicate that text
([[playbook-runtime-10](#playbook-runtime-10)]) and, only where the exchange settles as an accepted outcome or as a question for Boss [[call-continuation-6](call-continuation.md#call-continuation-6)], return the adjudicated `CaptainOutput`
so the FSM advances on that outcome or enters its authored wait, every other settlement delivering no output, the FSM staying at the step for the call's next exchange or taking its error path as stated below. When the result status is `ok` but
`finalText` is missing, empty, or whitespace-only, the runtime
shall settle the exchange as an empty reply [[call-continuation-6](call-continuation.md#call-continuation-6)], subject for a governed artifact-schema-3 boundary to the fence of [[playbook-runtime-71](#playbook-runtime-71)]
([DR-028](../decisions/028-empty-ok-result-re-ask.md)): one fixed
request to go on with the step and reply with its result, as the
call's next exchange within its allowance [[call-continuation-12](call-continuation.md#call-continuation-12)], with resume
selection again per [[playbook-runtime-38](#playbook-runtime-38)] — continuing the player
session when the first result carried a resume token, on a new session composed per [[call-continuation-10](call-continuation.md#call-continuation-10)] when
it cleared one — traced as its own
player-call pair, and its result interpreted under these same
rules, a second empty reply in the turn of Boss stopping the call under `no-outcome`. When the result status is not `ok`, the runtime shall
start no further exchange by itself. A call that so stops or parks, or that is held while the FSM stands at the step [[call-continuation-3](call-continuation.md#call-continuation-3)],
routes the FSM through its error path to the failure state and stays open [[call-continuation-14](call-continuation.md#call-continuation-14)]. A rejecting
player-call trace emission shall trigger no corrective re-ask; it
remains a control-plane error for the turn's drain, as at the
direct-Captain boundary ([[playbook-runtime-47](#playbook-runtime-47)]).

#### playbook-runtime-94

When the runtime composes the step's prompt for an effect-authorized player call whose baseline projection [[playbook-runtime-67](#playbook-runtime-67)] is nonempty, the prompt shall end with a pre-existing-changes block ([DR-062](../decisions/062-pre-existing-changes-are-context.md)): the paths of the baseline in force [[call-continuation-1](call-continuation.md#call-continuation-1)], with those of a preparation's admitted change [[call-continuation-4](call-continuation.md#call-continuation-4)] and never those of the call's own earlier exchanges, grouped as staged, modified, deleted, untracked, renamed, unmerged, and other, at most 40 paths in all with the count of any remainder, followed by the rule that they are not the player's own, having been there before its work as the Boss's or as a preparation's for this call, are left exactly as they are unless the task or the Boss's request requires building on them, are never reverted or deleted, and are named in the final report when committed:

- the block is composed from that baseline observation, so the prompt the trace records is the prompt sent;
- an exchange after the first whose own baseline is not as the call last observed [[call-continuation-2](call-continuation.md#call-continuation-2)] carries the block for that baseline with its message;
- the block's first line names a preparation beside the Boss wherever a preparation may have made a listed entry: with a preparation's admitted change of a call that keeps a baseline, and in every exchange after the first of a call that keeps none;
- an empty baseline projection adds nothing, and a call declared exclusively `unchanged` receives no block.

#### playbook-runtime-47

While driving a Boss turn, for each FSM direct-Captain invocation, when
`callCaptain` returns a host result whose status is not `ok` or whose
`finalText` is missing, empty, or whitespace-only — the same empty
predicate the delegated-player bridge applies ([[playbook-runtime-9](#playbook-runtime-9)]) — the
runtime shall record that failure on that call's single
`captain.call.finished` trace.
For the not-`ok` status the runtime shall then throw the failure from the
invoked actor with no corrective re-ask.
That failure shall carry the cause [[playbook-runtime-96](#playbook-runtime-96)] decides for the result's status — `aborted` for an `aborted` result, as for a player's, so a host reads the Boss's own stop as a stop rather than a runtime defect, and `runtime-defect` carrying the host's reported error, or the runtime's own status message where the host reports none, as its reason for an `error` result.
For the empty `ok` result the runtime shall first issue exactly one
corrective re-ask
([DR-028](../decisions/028-empty-ok-result-re-ask.md)) — the same
direct-Captain call repeated through the same boundary with the
originating call's continuity policy unchanged (DR-028's retry-continuity
bullet), traced as its own
`captain.call.started` / `captain.call.finished` pair — and interpret the
second result under these same rules, except that a second missing, empty,
or whitespace-only `ok` `finalText` shall throw with no further re-ask.
Either throw shall route the FSM through its error path to the failure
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
runtime shall issue no corrective re-ask and shall keep the host-result
failure as the invoked actor's error so
the failure state records it, while the non-abort emission failure remains the
control-plane error the turn's drain surfaces ([[playbook-runtime-41](#playbook-runtime-41)]).

### Adjudication

#### playbook-runtime-10

When adjudicating a player's `finalText`, the runtime shall call `callJudge` with a prompt that names the invoked player, includes the player's output verbatim, and lists every guard key of the FSM state's `result` map with its description.
For a matching outcome it shall require a JSON object reply carrying a `guard` field equal to one of those keys.
The prompt shall direct the judge to classify the invoked role's current call at call end from the full output and declared outcome meanings: an earlier interim question explicitly resolved or superseded by later affirmative completion is no longer outstanding, and a prerequisite only for a later workflow stage does not block an affirmatively completed current call, while a genuinely unanswered question needed to finish the current call remains outstanding and a commit statement alone establishes no semantic completion or permission to force contradictory or insufficient evidence into success.
For a governed call whose output is no declared outcome, the prompt shall instead permit exactly `{reading:'not-yet',account:<nonempty text>,followUp?:<nonempty text>}` or `{reading:'none-can-fit',account:<nonempty text>}` [[call-continuation-8](call-continuation.md#call-continuation-8)]; reconciliation shall retain that reply and settle the exchange by its reading [[call-continuation-6](call-continuation.md#call-continuation-6)], without correcting the reply or delivering an FSM outcome.
For a nongoverned delegated-player call, each description is rendered verbatim.
For a governed delegated-player call, each description's meaning before its `Output shall include` clause is rendered verbatim, while that clause — authored for the complete actor output — is replaced by the reply contract derived from the outcome's declared field authority under [[playbook-runtime-50](#playbook-runtime-50)]: exactly `guard` plus the outcome's semantic-owned fields, each keeping the placeholder or guidance its clause authors — a field without an authored placeholder shown as `<string>` where its shape recorded under [[playbook-runtime-48](#playbook-runtime-48)] is a string, as that shape's words where another is recorded, and as `<value>` where none is recorded — with every presentation-, effect-, and runtime-owned field named as runtime-supplied to omit, and with every semantic-owned field whose recorded shape is not a string named with that shape, so the judge is never asked for a field it does not own or a shape the machine refuses while the artifact's description text stays unaltered.
For a nongoverned delegated-player call, the reply shall carry a string value for every payload field the
chosen guard's description marks as required, except for each field
marked `<verbatim final text>` — for such a field the runtime shall carry
`finalText.trim()` into the resulting `CaptainOutput` regardless of any
judge-supplied value, so player prose is not round-tripped through judge JSON.
For those calls, other declared fields shall stay judge-extracted and type-validated.
The judge prompt shall direct the judge not to populate verbatim fields. It shall identify the call as
hidden control work, prohibit tool use, file inspection, and external evidence,
direct the judge to decide only from the supplied player output, the further evidence a governed call's reading is given [[call-continuation-8](call-continuation.md#call-continuation-8)], and declared
outcomes, and require exactly one JSON object with no prose.
A governed delegated-player call shall validate and assemble that reply under [[playbook-runtime-77](#playbook-runtime-77)].
The runtime shall parse the judge reply tolerantly before
validating it: it shall recover the intended JSON object even when
that object is wrapped in surrounding prose or a Markdown code
fence — including when the surrounding prose contains other
bracketed fragments (an aside such as `see [1]` shall not mask the
real object) — carries a trailing comma before a closing brace or
bracket, or is truncated with an unterminated string or an unclosed
object/array (completing the unclosed structures). When the reply
contains more than one recoverable JSON object, the runtime shall
return the first in document order, preferring a strict parse at
each candidate position and only then a repaired one, so an earlier
intended object that needs repair is not overridden by a later,
cleanly-formed object. A reply is malformed only when no JSON value
can be recovered from it.
For a nongoverned delegated-player call, a reply that is malformed, names an undeclared guard, or omits a required extracted non-verbatim field shall cause the runtime to throw; a governed delegated-player call shall follow the bounded correction and parking contract of [[playbook-runtime-77](#playbook-runtime-77)].

#### playbook-runtime-77

Where an artifact-schema-3 delegated-player boundary is governed by [[playbook-runtime-50](#playbook-runtime-50)], the shared engine shall apply the hidden adjudication and JSON-recovery boundary of [[playbook-runtime-10](#playbook-runtime-10)] through one semantic reconciler that admits to FSM delivery only a detached plain-JSON candidate containing exactly one declared `guard` plus every and only semantic-owned field required by that outcome, each of the shape recorded for it under [[playbook-runtime-48](#playbook-runtime-48)] or, where none is recorded, any JSON value subject to its machine's own guard admission below ([DR-091](../decisions/091-an-unrevealed-shape-is-the-machines-to-judge.md)), rejects a missing, extra, wrongly owned, invalid, wrongly shaped, or mutually inconsistent field before FSM delivery with a validation error naming a non-string field's shape, preserves the exact nonempty `finalText` as opaque presentation evidence, supplies each presentation-owned field only from its canonical trimmed value, supplies every effect-owned field independently of its name from the matching receipt's exact new-descendant OID on `one-descendant-commit`, or observed HEAD OID on `unchanged` — for an `unchanged` arm, or for a commit arm resolved by the commit already at HEAD — under [[playbook-runtime-67](#playbook-runtime-67)] ([DR-045](../decisions/045-unchanged-receipt-revision-authority.md)), and supplies any runtime-owned field only from explicit runtime evidence ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §1 and §3).
The reconciler shall deliver the accepted candidate's semantic fields with their original JSON types and values, including either representation of a field recorded as `string-or-number` [[playbook-runtime-48](#playbook-runtime-48)].
Where a governed player proposes a result, the runtime shall determine from the declared actions alone whether any done arm for that invocation declares a `playbook.acceptedOutcome` action whose literal parameters name the source state and proposed outcome [[playbook-runtime-81](#playbook-runtime-81)].
For such a marked outcome, the runtime shall check admission after field and disposition checks and before recording acceptance, binding a deferred question or delivering a result [DR-123](../decisions/123-check-the-outcome-before-delivery.md):

- Evaluate only the guards with the complete proposed done event and reconciled output. Use the current context of the exact invocation for an ordinary exchange, including a continuation. For a recovered result use the matching source invocation and its reconstructed context. Until that position is available, keep the result parked.
- Execute no action and create no receipt, binding, accepted-outcome evidence or status. A refused `deferred` question binds no pending question, checkpoint or continuation on its own authority. Preserve the ordinary recording of changes for a call left open without a question [[playbook-runtime-73](#playbook-runtime-73)].
- The selected arm must itself declare that source and outcome, with any allowed target. No transition, an unmarked fallback or a different marker is a refusal.
- In ordinary live adjudication, refusal is a structural error under the existing correction budget. The correction may give a reading that is no outcome [[playbook-runtime-10](#playbook-runtime-10)].
- Check every proposed delivery from saved-result assessment [[recovery-10](recovery.md#recovery-10)], saved actor output [[recovery-3](recovery.md#recovery-3)] or unresolved-effect reconciliation [[playbook-runtime-79](#playbook-runtime-79)]. On refusal keep the invocation parked with `judge-failed`, reason `saved semantic candidate is invalid` [[playbook-runtime-96](#playbook-runtime-96)], preserving any fence and retained evidence. Deliver nothing, spend no correction and start no replacement call. A checkpoint return with no outcome to deliver requires no guard check.
- If a guard throws or selection cannot run at the matching position, fail with the runtime cause [[playbook-runtime-96](#playbook-runtime-96)] without asking the judge to correct it. Keep existing routing for outcomes without a matching marked arm and for direct Captain calls. Start no new adjudication on restore.

For `unchanged` and `one-descendant-commit`, the reconciler shall resolve only when the complete physical receipt, or for a call that keeps a baseline across exchanges its cumulative logical receipt [[call-continuation-1](call-continuation.md#call-continuation-1)], exactly matches the selected outcome's declared repository disposition, except that a `one-descendant-commit` outcome shall also resolve over such an `unchanged` receipt whose HEAD names a commit — the commit already at HEAD — when no outcome of that call declares `unchanged` and the trimmed `finalText` names that commit as a word, by its full OID or by an abbreviation of at least seven of its leading hex digits in either case, bounded by no letter, digit, or underscore ([DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md)); for `deferred`, it shall admit only the already-valid effect-authorized `needsBossReply` arm from a complete receipt of a call that passes its repository check [[call-continuation-2](call-continuation.md#call-continuation-2)], whatever that call has committed or edited, and the actor output shall become deliverable only after the host durably binds the checkpoint and continuation under [[playbook-runtime-73](#playbook-runtime-73)].
Where a `one-descendant-commit` outcome resolves by the commit already at HEAD, the evidence update that precedes its delivery shall record that commit as `namedCommit` on the boundary whose final text names it [[playbook-runtime-69](#playbook-runtime-69)], so no reader works that resolution out again from a text or a candidate ([DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md)).
In ordinary live adjudication, after a first structurally invalid semantic reply, the runtime shall make at most one corrective hidden judge call over the identical original adjudication evidence and outcome schema with the invalid reply and validation error restated, and shall start that call only after it has awaited an exact durable compare-and-swap acknowledgement changing that physical boundary's correction budget from unspent to spent while retaining its physical receipt, opaque presentation, and recoverable invalid candidate through [[playbook-runtime-69](#playbook-runtime-69)] and has rechecked the live abort signal under [[playbook-runtime-13](#playbook-runtime-13)].
A failed, indeterminate, stale, or mismatched spend, a previously spent budget, or an abort before the corrective call begins shall start no corrective judge and shall never replenish the budget across restart; a second structurally invalid reply shall receive no further correction and shall fail with `judge-failed` under [[playbook-runtime-96](#playbook-runtime-96)], subject to this item's existing unresolved-effect and failure precedence; an initial or corrective judge transport or result-shape failure shall trigger no corrective or third call respectively; and a player abort, error, non-`ok` result, or missing nonempty `finalText` shall trigger no adjudication under [[playbook-runtime-9](#playbook-runtime-9)].
Only a complete authority-consistent envelope shall deliver its exact frozen reconciled output once to the FSM after the applicable evidence update is durably acknowledged; completion shall retain the opaque presentation and the latest recoverable detached plain-JSON semantic candidate, including a structurally invalid candidate, without parsing either for a repository fact, and when correction replaces that candidate it shall preserve the first candidate immutably as `initialSemanticCandidate`, while a malformed reply from which no JSON value can be recovered may omit both candidates, evidence that fails the call's repository check shall deliver no output and remain parked for reconciliation [[call-continuation-3](call-continuation.md#call-continuation-3)], a disposition the receipt contradicts or a reading that is no outcome shall deliver none and be settled inside the call [[call-continuation-6](call-continuation.md#call-continuation-6)], and retained evidence shall start no replacement player or judge after restart.
A standalone boundary whose complete physical receipt is exactly `unchanged` excludes any effect: missing, invalid, or inconsistent semantic evidence over it — a judge transport or result-shape failure, an exhausted correction budget, or a disposition mismatch that stands after the runtime has stated its finding to the player [[call-continuation-6](call-continuation.md#call-continuation-6)] — shall instead fail that boundary into the ordinary failure path, entering no unresolved reconciliation, exposing no unresolved-effect envelope or control, and leaving saved-step retry to [[recovery-3](recovery.md#recovery-3)] and new entry or jump actions to the fence of [[playbook-runtime-71](#playbook-runtime-71)]; a boundary inside a logical operation of [[playbook-runtime-73](#playbook-runtime-73)] is judged by the operation's cumulative evidence rather than by its own step.
The runtime shall keep a complete retained envelope parked until restoration reaches its exact matching source state and the result passes the applicable admission check, then permit one reconciliation and delivery without another player or judge.

#### playbook-runtime-48

When the shared factory constructs a schema-3 runtime, it shall read once, for every semantic-owned field of every governed outcome of [[playbook-runtime-50](#playbook-runtime-50)], the JSON value shape the compiled machine admits for it, so the judge contract and the reconciler of [[playbook-runtime-77](#playbook-runtime-77)] follow the machine's own validator ([DR-089](../decisions/089-judge-replies-take-the-machines-shapes.md) §1):

- It presents the outcome to the machine's transition selection from that state's resolved snapshot, evaluating guards only and running no action, as that state's player done event carrying `guard`, a sample text for each presentation- and runtime-owned field, a sample commit OID for each effect-owned field, and one sample per semantic-owned field drawn from the closed shapes `string`, `string-array`, `number-array`, `number`, and `boolean`.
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
— and only then return. Before returning it shall drain pending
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
A public boundary shall settle on the machine's state at its quiescence point, in this precedence: a suspended pending call, then a distinct actor error, then terminal completion, then a distinct repository-entry failure from this boundary under [[playbook-runtime-9](#playbook-runtime-9)], then a coincident abort, then the recoverable failure state; an abort observed after the outcome is computed shall not rewrite it, and a settlement-channel rejection causally identical to the abort reason is forgiven ([DR-036](../decisions/036-coherent-abort-settlement.md)).
An already-aborted resume is the entry-refusal exception defined by [[playbook-runtime-42](#playbook-runtime-42)]: it reports `aborted` while preserving its suspended pending call, and the suspended-call precedence above applies only after delivery begins.
A `handleBossInput` boundary entered with an already-aborted signal shall record only its received/settled boundary, classify no text, start no host call or script, leave the machine state unchanged, and report `aborted`.
A start-channel rejection causally identical to the applicable abort reason shall start no host call or effect and shall latch no control error; when the start was recorded, it shall receive one best-effort `aborted` finish. A `handleBossInput` or `resumePlaybookCall` boundary shall then settle through the precedence above, while a pre-acceptance `apply` shall reject with that exact reason, record no receipt, and leave its key reusable.
After a host call or effect starts but before its finish or outcome is recorded, a host, abort-cleanup, observer, or in-flight-emission rejection causally identical to an applicable abort reason shall remain cancellation evidence: invocation-owned cleanup completes, a started trace pair receives one `aborted` finish, and the ordinary boundary settles through the precedence above. Every distinct rejection in that phase shall remain a control failure, produce the applicable error finish, and take distinct-error precedence.
When a call finish has already been recorded but the enclosing non-apply outcome has not been computed, an identical finish-sink or drain rejection shall leave that finish unchanged, emit no corrective second finish, latch nothing, and let the enclosing boundary settle through the precedence above.
After apply acceptance but before receipt publication, every settlement failure — including the exact apply abort reason — shall fold into the current `failed` receipt instead of throwing or becoming a later delivery failure, as [[playbook-runtime-52](#playbook-runtime-52)] specifies.
After a non-apply outcome is computed or an apply receipt is published, an identical rejection shall be dropped without rewriting the outcome or receipt and without poisoning a later boundary. A distinct non-apply settlement rejection shall retain current-boundary control-error precedence; a distinct post-publication apply rejection shall retain the published receipt and travel on the delivery-failure channel to the next boundary that drains.
When a script actor's invocation aborts — whenever the abort lands before the invocation settles, an abort observed only after the shell's own exit included — the runtime shall terminate the detached shell's entire process group, SIGTERM then SIGKILL after a bounded grace, and the actor shall reject with the exact signal reason only after the shell has exited and an `ESRCH` liveness probe confirms that the group stopped being signalable; the enclosing public run boundary shall then settle through the precedence above. The same bounded grace caps the post-SIGKILL teardown wait, and abort ownership spans the whole invocation rather than the spawn-to-exit window. If the bound expires while the group remains signalable, or the probe fails without `ESRCH`, the boundary shall reject with a distinct teardown control error rather than report a clean abort over unconfirmed cleanup.
An abort observed only after the shell's exit shall additionally reject before guard resolution and before starting any script emission not already in flight; an emission already started when the abort lands completes through the ordinary serialized channel; a descendant that has left the process group is beyond the kill scope.
The public boundary shall not resolve while its invocation is still running:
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

Where an artifact supplies schema `3`, every linked runtime shall recognize only a root-machine XState action whose type is exactly `playbook.acceptedOutcome` and whose exact plain-data params are `{ source, target, acceptedOutcome }`, require `source` and `acceptedOutcome` to name a declared governed outcome of [[playbook-runtime-50](#playbook-runtime-50)], and retain it privately until the corresponding next public root snapshot confirms `source` in the prior snapshot and `target` in the new snapshot under [DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §6.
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
| `command` | the invocation's command as the shell ran it, every placeholder bound |
| `exitStatus` | the shell's exit status, or `1` when it ended without one |
| `durationMs` | the whole milliseconds from spawning the shell to its exit, never negative |
| `output` | the last 16384 captured bytes of what the command wrote to stdout and stderr, as the one text of [[playbook-runtime-111](#playbook-runtime-111)] |
| `outputTruncated` | whether captured bytes before those were dropped |

- The command's stdout and stderr shall share one pipe, so `output` keeps the order of the writes and not their stream.
- The command shall be able to open that pipe again by path, as through `/dev/stdout` and `/dev/stderr`.
- Where the runtime can make that pipe itself, the command shall run as the runtime's own child; on native Windows, and where the temporary directory admits no FIFO, the step's shell shall make the pipe, and the command shall run as that shell's child and, where a signal ends it, report the status that shell gives it.
- Capture shall end when every byte written has reached the runtime and the pipe's last writer has closed it, or 250 ms after the shell's exit, 2 s on native Windows, whichever comes first; a byte that has not reached the runtime by then shall go unrecorded, and `outputTruncated` shall not count it.
- A descendant that holds the pipe open past the shell's exit shall keep a working stdout and stderr: its later write shall succeed, unrecorded, whether or not the host process still runs.
- The capture shall need `cat` beside `sh` on the host's `PATH`; without `cat`, a command's write to stdout or stderr shall fail.
- The runtime shall put the output into nothing else: no actor result, machine context, saved step result, player or judge prompt, status line, `playbook.trace` payload, or run result; a shell lets an investigation and a preparation alone read it [[troubleshooting-8](troubleshooting.md#troubleshooting-8)], and the Captain's other calls receive it only as a quote within a diagnosis [[troubleshooting-11](troubleshooting.md#troubleshooting-11)].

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

- `fresh` makes the name usable only for that role's fresh prompt, including a fresh fallback.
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
Each player-call trace pair shall carry the local `roleId`, where the host supplied binding metadata, the resolved `playerId`, as `call`, the stable UUID of the call that the exchange is one of [[call-continuation-16](call-continuation.md#call-continuation-16)], and, as `boundary`, the identifier of the effect boundary the exchange runs under, where it runs under one; its start and finish shall retain the same values.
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
A rejected call carrying no result shall preserve the prior token and shall not trigger a runtime-level fresh retry; the shared host alone handles a classified pre-execution session rejection within the same logical call [[session-storage-8](session-storage.md#session-storage-8)].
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

Where a linked machine declares a root `type: 'parallel'` state, the shared factory shall interpret it only in the parallel group shape of [gears2fsm](../../slc/gears2fsm.md#parallel-groups) — each region a compound state holding exactly one working leaf that invokes the typed `player` actor and carries `playbook.busy`, exactly one wait leaf tagged `playbook.parked` whose `BOSS_REPLY` arms resume that working leaf, and exactly one `type: 'final'` leaf, every leaf carrying a stable `meta.playbook.stateId` distinct from every other state's, the regions' working roles pairwise distinct, and the parent's `onDone` the join — deriving the regions, their leaves, and the cohort of working leaves from the machine itself with no further link declaration, and rejecting construction when the host's schema-3 authority supplies concurrent role sets none of which is those regions' roles in region order ([DR-067](../decisions/067-parallel-proposals-through-the-shared-factory.md) §1).

#### playbook-runtime-88

Where a machine declares a parallel state of [[playbook-runtime-87](#playbook-runtime-87)], the shared factory shall read pending Boss questions as the keyed `context.pendingBossQuestions` records of [gears2fsm](../../slc/gears2fsm.md#boss-reply-suspension), each pending only while a wait state whose `BOSS_REPLY` resumes its `resumeStateId` is active, and shall carry every such question in the plural `pendingBossQuestions` of its state telemetry, exported snapshot, and control view, offer each to the Boss-input classifier of [[playbook-runtime-7](#playbook-runtime-7)], and require the answered known `questionId` when more than one is pending, while a flat machine's singular pendingness and observable output stay unchanged.

#### playbook-runtime-89

Where a machine declares a parallel state of [[playbook-runtime-87](#playbook-runtime-87)], the shared factory shall schedule its default statuses for each newly entered Boss-relevant state — each player state's role line, each wait state's question lines, and the failure line — by comparing the new snapshot's active state ids with the previous snapshot's, so a sibling that is still running or still waiting is not announced again.

#### playbook-runtime-90

When the working leaves of one parallel state of [[playbook-runtime-87](#playbook-runtime-87)] are entered together, the shared factory shall run them, at most once per public boundary, as one declared all-`unchanged` cohort through the host's cohort transaction of [[playbook-runtime-73](#playbook-runtime-73)], adjudicating each member's result through the one reconciler of [[playbook-runtime-77](#playbook-runtime-77)] in serial, replacing every member's boundary in one acknowledged batch when one member spends its correction because [[playbook-runtime-69](#playbook-runtime-69)] admits no half-complete cohort, acknowledging members and releasing their results in completion order so each accepted-outcome marker of [[playbook-runtime-81](#playbook-runtime-81)] names the target the machine reached, cancelling every sibling of a member that fails, and failing the cohort with the cause of [[playbook-runtime-96](#playbook-runtime-96)] decided first, a cancellation the runtime itself issued deciding none:

- A member's later exchange and a single region resuming after its Boss reply run through the exclusive transaction, as a flat call does.
- A member failure is a rejected or colliding player call, a call that stops or parks [[call-continuation-17](call-continuation.md#call-continuation-17)], an unresolved governed settlement, or an unacknowledged completion.
- The failure's `fsm.transition` trace names the state of the member whose failure became the cohort's as `failedStateId`, and carries none where no one member's did.

#### playbook-runtime-91

Where a machine declares a parallel state of [[playbook-runtime-87](#playbook-runtime-87)], the shared factory shall classify abort evidence per player call, so a trace sink rejecting with a sibling's cancellation is forgiven for that call alone, shall queue concurrent actor settlements in order rather than hold one slot, and shall settle each public boundary only after every player, judge, and nested call it started has settled, a cancelled sibling whose port ignores its signal included.

#### playbook-runtime-41

Where a linked runtime observes an XState snapshot, the runtime shall
normalize it as a JSON-safe descriptor carrying the structured state
value, active stable state ids, tags, actor status, and quiescence.
Working states shall carry `playbook.busy`, Boss-waiting states shall
carry `playbook.parked`, and nested-call states shall carry
`playbook.suspended`.
The runtime shall use XState `waitFor` to settle its imperative drive
boundary only when no busy state remains or the actor is terminal or in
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
`PlaybookRunResult` shall use its discriminated outcome exactly as defined in [slc/link.md](../../slc/link.md#playbookruntime-contract): only `suspended` shall carry a required pending call, only `terminal` may carry output or `stateDescription`, only `failed` or `aborted` may carry an error, `unresolved-effect` shall carry only the current state, `failed` shall mean a recoverable FSM failure state, and control-plane errors shall reject the runtime method.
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
- a final state declaring no kind shall publish no record, and a boundary that withholds its published meaning under [[playbook-runtime-79](#playbook-runtime-79)] shall withhold the record with it;
- a declared kind other than `success` or `failure`, a declaration on a state that is not final, or a delivered record whose members are not exactly a nonempty `stateId`, that same kind union, and an optional string `description` shall be a control-plane error rather than an authored child outcome, refused at runtime construction for the artifact's own declaration and at the delivery boundary for a received one.

#### playbook-runtime-84

Where a compiled FSM recovers from a nested call rather than parking, its `invoke.onError` first arm shall accept exactly an `Error` carrying a validated public child result that is `status: 'aborted' | 'error'` or `status: 'ok'` whose terminal kind is `failure` [[playbook-runtime-42](#playbook-runtime-42)], and shall record the child's own evidence — the compact error for the first two shapes and the child's output for the third — while a later fallback arm retains the control-plane error and routes to the recoverable failure state.
`invoke.onDone` shall prove only successful bridge delivery without a declared child failure and shall deliver the child's output for the caller's explicit source-authored acceptance or relay predicates, which the caller shall enforce before continuing.
A caller shall neither invent predicates from a callee's implementation nor use output fields to override the child's compiled terminal kind.

### Delivery evidence

#### playbook-runtime-112

Where a schema-`3` artifact declares a delivery milestone, the runtime shall establish it only on the declared completion arm that actually executes, with identities captured at acceptance:

- The declaration is an action on a specific invoked actor's `onDone` arm, `{ type: 'playbook.deliveryMilestone', params: { key, meaning, complete, identifiers, scriptExit? } }`. The local `key` matches `[a-z][a-z0-9-]*`, `meaning` is nonblank authored text, and `complete` is a boolean. The ordered `identifiers` list contains at least one exact `{ name, from, path }` selector, with distinct nonblank string names, `from` equal to `'context'` or `'result'`, and a nonempty list of nonblank string path segments. Each segment selects an own data property of a plain object.
- A governed player arm qualifies only when its `playbook.acceptedOutcome` is confirmed on that same arm [[playbook-runtime-81](#playbook-runtime-81)]. A `result` selector there may read only the reconciled non-presentation fields [[playbook-runtime-77](#playbook-runtime-77)] or their members. Context identities on that arm shall come from those fields or previously validated pins.
- A script arm qualifies only when it is guarded on a declared script result and receives that result for a successful exit. Its declaration requires `scriptExit: 0`, a member forbidden on other arms. Its identifiers shall read pinned context rather than command text, stdout or stderr [[playbook-runtime-108](#playbook-runtime-108)].
- A nested playbook arm qualifies only after the bridge accepts its result [[playbook-runtime-42](#playbook-runtime-42)] and the arm's guard validates the caller's declared success and result contract [[playbook-runtime-84](#playbook-runtime-84)]. A `result` selector reads the child's validated output, including nested fields. Relaying the child's existing milestones is a separate declaration [[playbook-runtime-114](#playbook-runtime-114)].
- Apply the selectors upon confirmation of the declared transition, after its context assignments and before downstream work or public settlement. A missing, non-string, blank or unvalidated identity prevents the entire milestone. Retain earlier accepted evidence through later failure, including a failure during publication, within the same scope [[playbook-runtime-113](#playbook-runtime-113)]. State entry, a rejected guard, a reopened snapshot, a remote lookup outside the declared arm or a return from an undeclared call proves no milestone by itself.
- The shared factory shall validate and detach the exact plain-data declarations before interpreting the machine and reject a malformed declaration, an unsupported actor or an action outside its permitted arm. Milestone declarations are optional artifact metadata under schema `3`, ABI `1` [[playbook-runtime-50](#playbook-runtime-50)]. They create no Source or GEARS syntax or requirement, and absence in an artifact asserts no milestone.

#### playbook-runtime-113

Where a linked runtime exposes delivery evidence, it shall keep the current run and delivery path's detached, recursively frozen `PlaybookDeliveryRecord` with exactly `{ scopeId, milestones, boundaryIds }` and make it available independently of terminal results:

- `scopeId` is an opaque UUID, fresh on each admitted new run [[playbook-runtime-104](#playbook-runtime-104)], including an admitted `START_DEV` from failure, and on a selected transition carrying the exact action `{ type: 'playbook.resetDelivery' }`. The reset action is schema-`3`, ABI-`1` artifact metadata [[playbook-runtime-50](#playbook-runtime-50)], with no Source or GEARS syntax. An artifact shall put that action on an in-run transition that selects a different delivery path or destination. Install that fresh scope with both lists empty before the new path proves anything or starts work. Retry, a refused entry, and a Boss reply do not reset the record unless the accepted transition explicitly replaces the path.
- `milestones` is a list of exact `{ key, meaning, complete, identifiers }` records. The published `key` is the URI-component-encoded playbook id followed by `/` and the local key of [[playbook-runtime-112](#playbook-runtime-112)]. Each identifier has exactly `{ name, value }`, both nonblank strings, in declared order with unique names. In one scope the latest accepted milestone per key replaces the prior entry and moves to the end of the list. Once that key is complete, an incomplete occurrence cannot replace it, and a conflicting complete identity has no standing without a path reset. Any complete milestone proves completion for that scope.
- `boundaryIds` is the ordered, deduplicated list of UUIDs of this scope's acknowledged effect-ledger boundaries [[playbook-runtime-69](#playbook-runtime-69)], including ids handed off from its child calls [[playbook-runtime-114](#playbook-runtime-114)]. Record each id once, at acknowledged admission or handoff. A receipt derived from more than one boundary is attributable only when every contributing boundary is in scope, under the ledger's existing commit-proof rules [[playbook-captain-83](playbook-captain.md#playbook-captain-83)]. The boundary ids alone establish no milestone completeness.
- On every schema-version-`4` snapshot export [[playbook-runtime-45](#playbook-runtime-45)], including recovery captures [[recovery-1](recovery.md#recovery-1)], omit the `delivery` member when both `milestones` and `boundaryIds` are empty. Include the entire record when either list is nonempty, including when only `boundaryIds` has entries.
- Before binding a restore [[playbook-runtime-45](#playbook-runtime-45)] or retained adoption [[playbook-runtime-65](#playbook-runtime-65)], validate any supplied record's closed shape, unique keys and ids, and the ids' membership in the snapshot ledger. Restore a nonempty record with exactly its captured scope and evidence. A snapshot without `delivery`, including an older schema-`4` snapshot, or with a valid record whose lists are both empty shall restore no proof in a fresh scope. Actor reconstruction and same-scope retry shall neither infer proof from live context or unscoped ledger entries nor discard accepted evidence by restoring an invocation checkpoint [[recovery-3](recovery.md#recovery-3)].
- The optional host-only `describeDelivery(): PlaybookDeliveryView` returns exactly `{ record, relay? }`, with `relay` as specified in [[playbook-runtime-114](#playbook-runtime-114)]. It exposes the last committed record without side effects from initialization until disposal begins, including when both lists are empty, during an active boundary and after its rejection. When the runtime implements `describe()` [[playbook-runtime-52](#playbook-runtime-52)], it shall expose that same live view as `delivery` at the same position. The shared factory shall provide both the delivery view and the handoff where its artifact declares milestones or can invoke a governed player or nested playbook, so even an undeclared path can carry its receipts. Other runtimes may omit both and publish no live delivery member when they do.

#### playbook-runtime-114

Where the shell owns a child frame under a runtime call [[playbook-captain-29](playbook-captain.md#playbook-captain-29)], the runtime and shell shall project its current delivery record through that call and hand it off before return routing or frame disposal:

- An invoked `playbook` state may declare the exact metadata `meta.playbook.delivery: { relay: true }` under schema `3`, ABI `1` [[playbook-runtime-50](#playbook-runtime-50)] where the child's delivery is the caller's. Without that declaration the call credits only its attributable boundary ids. The relay creates no Source or GEARS syntax. The shared factory shall reject any other relay shape or a declaration on a state without the nested invocation.
- While a child remains on the stack, it owns its current record. The parent's delivery view publishes `relay` only for a declared relay with a suspended edge, as `{ callId, playbookId, childSessionId }` with the bridge-owned identities. The shell folds the exact active frame links from leaf to root, appending the child's boundary ids after the parent's across each edge and appending its milestones unchanged only across declared relay edges. The same fold and key rules apply on handoff [[playbook-runtime-113](#playbook-runtime-113)].
- Where supplied, `readChildDelivery` [[playbook-runtime-34](#playbook-runtime-34)] shall synchronously return exactly `{ callId, playbookId, childSessionId, delivery }` for the calling frame’s current direct child linked by that call id. The `delivery` is the current fold rooted at that child, including an empty record, and the port returns `undefined` if the edge or a valid child record is absent.
- The optional host-only `acceptChildDelivery(input: PlaybookChildDelivery): void` accepts the same `PlaybookChildDelivery` shape. While the caller remains engaged, the shell shall capture and hand off the departing child's current record without an intervening child drive or restart, before it releases the frame or routes a result or error. This includes completion in the opening drive, a resumed call, an abort and a control-plane rejection. A return with no valid child record contributes none. When disposing the whole root, capture the live fold once before teardown; no caller handoff or resumption is needed.
- The handoff shall match the bridge-owned call and caller scope, using the shell's actual child frame for the opening call and requiring the exact bound child session for a suspended call. The shared bridge shall validate the shape and the boundary ids against the current ledger, require the detached handoff to equal the current `readChildDelivery` value, and reject if the port or its value is absent. Repeating the identical handoff on the same live edge is idempotent. A stale, mismatched or conflicting handoff shall leave the record untouched and reject as a control-plane error. A subsequent malformed child result does not undo proof already handed off by the matching owned frame.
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
`PlaybookRuntimeSnapshot` carrying schema version `4`, the session's playbook
id, the persisted machine snapshot
with any raw `Error` context value normalized to `{ name, message,
stack? }`, the exact effect-ledger mirror of [[playbook-runtime-69](#playbook-runtime-69)], the `roleResumeTokens` local-role resume-token projection, the trace/turn/judge-call/
player-call/playbook-call sequence counters, the direct-Captain-call
counter when the runtime supports direct Captain calls, the current normalized
state descriptor, the governed failure-attempt member of [[playbook-runtime-71](#playbook-runtime-71)] when applicable, and the pending Boss questions as `{ questionId, asker, question, sourceItem? }` entries whose `asker` is exactly `{ kind: 'captain' }` or `{ kind: 'role', roleId }`.
A question shall count as pending only while the machine awaits its reply in an authored reply-wait state, under one pendingness shared with the state telemetry a host ledger mirrors, so the ledger and this snapshot cannot disagree about the same fact: for a flat machine the shared factory interprets that wait is the singular canonical `awaitBossReply` state, for a machine it interprets through the parallel profile each keyed question pends only while its own authored wait is active under [[playbook-runtime-88](#playbook-runtime-88)], DECIDE's parallel branch waits included, and a context question a later state retains — the recoverable failure a resumed player reached included — shall export as no pending question, while linked machinery of an artifact's own counts the questions awaiting replies in its own authored wait states.
Where exactly one nested playbook call is suspended, that snapshot shall also carry its bridge-owned `callId`, `stateId`, `playbookId`, exact `text`, and `childSessionId`, enriched with the matching call-to-turn owner when present and the governed replay prefix of [[playbook-runtime-71](#playbook-runtime-71)] when applicable; export shall return `undefined` if the pending bridge identity, complete descriptor, or recorded call-to-turn ownership is absent or inconsistent.
Where no nested playbook call is suspended, the schema-version-4 snapshot shall omit `suspendedCall`; at any other unsafe capture point `exportSnapshot` shall return `undefined`.
Public `exportSnapshot({child})` shall capture an exact bridge-owned child call during startup as well as suspension, without running the actor.
A direct-Captain-capable runtime shall persist the `captainCall` member of `sequences` in every exported schema-version-4 snapshot.
The public `PlaybookRuntimeSnapshot` contract shall admit only schema version `4`, shall require `effectLedger`, shall name its token member `roleResumeTokens`, shall permit `failedEffectAttempt` only on the failed state as an exact `{ boundaryPrefix, attemptId }` object whose nonnegative prefix does not exceed the ledger and whose suffix is either nonempty and wholly owned by its canonical UUID attempt id or empty for an explicit `null`, shall permit `retainedEffectSourceSessionId` only as the canonical UUID of the original adopted source runtime, shall permit `retainedEffectReconciliation` only as an exact `{ sourceSessionId, checkpoint }` object whose source identity equals that separately retained lineage and whose valid checkpoint is a monotonic baseline of `effectLedger`, shall permit the optional invocation checkpoint [[recovery-1](recovery.md#recovery-1)] validated before restoration [[recovery-2](recovery.md#recovery-2)], shall permit the optional `bossExchanges` of [[playbook-runtime-104](#playbook-runtime-104)], and shall permit an optional `suspendedCall` descriptor carrying `callId`, `stateId`, `playbookId`, exact `text`, `childSessionId`, optional positive `turnId`, and optional nonnegative-or-null `effectBoundaryPrefixSequence` that does not exceed the ledger; schemas `1` and `2` shall reject before binding because their token and pending-question identities are ambiguous under [DR-032](../decisions/032-explicit-roles-session-players.md), while schema `3` shall reject because it cannot prove effect-ledger authority.
The shared snapshot validator shall capture the complete supplied value once as detached frozen JSON and reject accessors and undeclared snapshot, sequence, pending-question, asker, exchange, or suspended-call fields.
The optional `delivery` member shall be captured and validated with that same snapshot [[playbook-runtime-113](#playbook-runtime-113)].
The validator shall apply [[playbook-runtime-69](#playbook-runtime-69)] to the ledger and shall reject a schema-version-4 suspended call unless its caller explicitly opts into handling it, its playbook-call counter is positive, its optional turn id does not exceed the turn counter, and its normalized state is active, quiescent, tagged `playbook.suspended`, and contains the descriptor's source state among its active state ids.
Conversely, the validator shall reject any snapshot whose normalized state is tagged `playbook.suspended` without a schema-version-4 suspended-call descriptor.
When `restore` is called on an unused runtime instance with the same
immutable session identity the snapshot was exported under, the runtime
shall validate the snapshot's schema version and that its playbook id
equals `session.playbookId` — module identity stays a host check
([[playbook-cli-23](playbook-cli.md#playbook-cli-23)]) — bind the session, restore the
current detached `session.roleBindings`, require the snapshot's complete effect ledger to equal the current capability mirror, restore the local-role token projection and the failure-attempt meaning of [[playbook-runtime-71](#playbook-runtime-71)],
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
Before actor construction or any player-session-store, port, trace, status, or telemetry effect, adoption shall validate and detach the target session, the exact `PlaybookAdoptionContext` of [[playbook-runtime-65](#playbook-runtime-65)], and the runtime-visible portion of the structural envelope: a supported schema-version-4 snapshot satisfying the retained-ledger fence of [[playbook-runtime-75](#playbook-runtime-75)], the target session's exact playbook id, the factory's already-validated artifact contract, and any supplied local-role binding set against the artifact's declared roles.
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

#### playbook-runtime-75

Where a schema-3 runtime adopts a retained generation, the retained runtime snapshot's `effectLedger` shall be its detached capture-time checkpoint and the current host mirror shall be either exact or a monotonic extension under [[playbook-runtime-69](#playbook-runtime-69)]; a malformed checkpoint, a checkpoint containing an incomplete physical boundary, changed durable fact, nonmonotonic ledger, or current mirror that precedes the checkpoint shall reject before actor, player-session-store, port, trace, status, telemetry, or repository work ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §4).
The runtime shall bind `retainedEffectSourceSessionId` to the snapshot's existing original source lineage or otherwise to the adoption context's source session id of [[playbook-runtime-65](#playbook-runtime-65)], preserve that value through every safe and fenced export, restore, and later adoption, stamp each later governed physical boundary with that durable original source identity while falling back to the current session before any adoption, and use both its fresh target identity and that original source identity when resolving a deferred logical operation of [[playbook-runtime-73](#playbook-runtime-73)]; a conflicting saved lineage shall reject during preflight.
Exact equality shall preserve ordinary adoption, while a strict extension shall authorize a detached in-memory rebase and ordinary work only when the physical-boundary prefix through the checkpoint length and the complete `logicalOperations` list remain deep-equal and every appended physical boundary carries a complete receipt classified exactly `unchanged`.
An incomplete boundary, any other classification, deferred logical-operation progress, or inconsistent extension shall instead bind `retainedEffectReconciliation` to the original source runtime identity and checkpoint, use the current authoritative ledger only as the live and exported mirror, and reenter effect-possible unresolved reconciliation without replaying the retained input, player, adjudicator, Captain, nested-call result, or FSM event.
While that fence remains, the runtime shall publish no ordinary pending Boss question or state description, shall map, advertise, or accept no ordinary action, and shall expose only the exact reconciliation and abandonment controls of [[playbook-runtime-79](#playbook-runtime-79)]; completing later receipt reconstruction shall not by itself deliver retained semantic evidence or clear a non-`unchanged` fence.
Every fenced export, same-engagement restore, and later adoption shall preserve and revalidate the reconciliation marker's exact source identity and original checkpoint until reconciliation proves the complete suffix safe or a later reconciliation task disposes or resolves it; a safe all-`unchanged` suffix shall clear the process-local fence and omit only that marker without truncating the separately durable source lineage, checkpoint evidence, or current ledger.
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
For each registered resumable state whose `BOSS_INTERRUPT` with `targetId` and no optional text is accepted, guards included, the runtime shall advertise `jump:<stateId>`, subject from a governed failure state to the failed-attempt fence [[playbook-runtime-71](#playbook-runtime-71)].
Each action shall have a stable id, standing [[playbook-runtime-97](#playbook-runtime-97)], and label from the actual source or jump-target description; `apply` shall neither invent free text nor classify Boss input.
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
when the action is not currently advertised, when it carries a `followUp` that is blank or accompanies any action but the retry that continues a player step's call, whose next exchange carries it as its follow-up [[call-continuation-15](call-continuation.md#call-continuation-15)], or when it carries an `automatic` that is not `true`, that accompanies any action but that retry, or that finds the call's allowance spent or no declared outcome able to fit [[call-continuation-12](call-continuation.md#call-continuation-12)]; an accepted action shall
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

#### playbook-runtime-79

At the safe control-capture point of [[playbook-runtime-52](#playbook-runtime-52)], while a schema-3 runtime has effect-possible outcome evidence unresolved under [[playbook-runtime-73](#playbook-runtime-73)], [[playbook-runtime-75](#playbook-runtime-75)], or [[playbook-runtime-77](#playbook-runtime-77)], its control view shall omit every pending Boss question and state description and shall advertise `reconcile:unresolved-effect` labeled `Retry unresolved effect reconciliation` and `abandon:unresolved-effect` labeled `Abandon unresolved workflow attempt`, each with its standing [[playbook-runtime-97](#playbook-runtime-97)], additionally offering the narrowly eligible saved-result assessment [[recovery-10](recovery.md#recovery-10)] or verified read-only restoration and retry [[recovery-12](recovery.md#recovery-12)] and no ordinary player retry or jump ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §4).
Where reconciliation would deliver an outcome, the runtime shall apply the admission check [[playbook-runtime-77](#playbook-runtime-77)] before resolving the envelope.
On guard refusal the runtime shall return `no-action` for the reconciliation and preserve the unresolved episode while the parked invocation publishes `judge-failed` with reason `saved semantic candidate is invalid` [[playbook-runtime-77](#playbook-runtime-77)] [[playbook-runtime-96](#playbook-runtime-96)].
Applying `reconcile:unresolved-effect` shall use only the current host's authoritative effect ledger under [[playbook-runtime-69](#playbook-runtime-69)] for any reconciliation refresh and shall start no player; where the unresolved episode is a checkpoint-restoration-eligible open call, it shall perform the exclusive exact-checkpoint return of [[playbook-runtime-73](#playbook-runtime-73)] without a player, judge, or semantic-candidate delivery.
An exact return shall put the call back where it stood [[call-continuation-3](call-continuation.md#call-continuation-3)], its identical bound wait with its stable pending question republished through an ordinary nonterminal run result, or parked open as [[call-continuation-14](call-continuation.md#call-continuation-14)] states, a held call that belongs to no logical operation returning the same way where the current observation equals its last passing observation, its baseline where none passed, and its failed boundary admits restoration evidence [[recovery-12](recovery.md#recovery-12)], while an unequal checkpoint or other still-unresolved evidence shall remain parked and return `no-action` without consuming the unresolved episode.
Applying `abandon:unresolved-effect` shall move no FSM state, start no player, judge, Captain, script, or child call, and settle the accepted control action with exactly `{ outcome: 'unresolved-effect', state }`, where `state` is the current normalized nonfinal state.
The `unresolved-effect` arm shall carry no `stateDescription`, output, pending call, error, repository receipt, effect ledger, semantic evidence, or other bounded effect fact, shall not represent an authored final state, and shall claim neither workflow outcome nor completion.

#### playbook-runtime-96

The runtime shall decide one failure cause `{ code, evidence }` where each failure is decided and attach it to the error it marks as the FSM failure, so a parked failure is never unexplained ([DR-063](../decisions/063-failures-explain-themselves.md)):

| Code | Decided when | Evidence |
| --- | --- | --- |
| `commit-missing` | a required commit was not made | `required`, `observed`, `baselineHead`, `afterHead`, `paths.uncommitted` |
| `commit-residual` | a commit left an uncommitted or altered delta beside it | `required`, `observed`, `baselineHead`, `afterHead`, `commitOid?`, `paths.uncommitted`, `paths.altered` |
| `pre-existing-lost` | the receipt names a lost baseline entry | `required`, `observed`, `baselineHead`, `afterHead?`, `paths.lost` |
| `commits-more-than-one` | the receipt proves more than one new commit: `multiple-commits`, or a `one-descendant-commit` receipt listing its `commits`, whose `observed` then reads `multiple-commits` ([DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md)) | `required`, `observed`, `baselineHead`, `afterHead` |
| `history-rewritten` | the receipt proves `rewritten-or-non-descendant` | `required`, `observed`, `baselineHead`, `afterHead` |
| `foreign-change` | the receipt proves `concurrent-or-foreign-change`, or the check before an exchange of a call that keeps a baseline finds the repository not as the call last observed it [[call-continuation-3](call-continuation.md#call-continuation-3)], read then from that observation and the one the check made, with the step's required disposition and `observed` as `concurrent-or-foreign-change` | `required`, `observed`, `baselineHead`, `afterHead`, `paths.changed` |
| `observation-unstable` | an ambiguous receipt carries no after observation | `required`, `observed`, `baselineHead` |
| `attribution-ambiguous` | any other mismatching receipt | `required`, `observed`, `baselineHead`, `afterHead?` |
| `receipt-missing` | a boundary holds no complete receipt | `baselineHead` |
| `repository-entry-failed` | repository entry for the admitted player invocation fails before the first exchange [[playbook-runtime-9](#playbook-runtime-9)] | `phase` (`resolve`, `claim`, `init`, `root`, or `target`) and nonblank string `reason` |
| `judge-failed` | adjudication transport failed or its candidate stayed invalid | `reason`, `error?` |
| `no-outcome` | a player's call stopped or parked after an empty reply, a reply read as not yet an outcome, or one no outcome can fit [[call-continuation-7](call-continuation.md#call-continuation-7)] | `reply`, `account?` |
| `player-failed` | a player call errored or reported an `error` result | `roleId`, `playerId?`, `error`, `errorCode?` |
| `aborted` | the turn's signal aborted the work, or a player or Captain call reported an `aborted` result | none |
| `child-failed` | a nested playbook's failed result reaches its caller [[playbook-runtime-42](#playbook-runtime-42)] | `playbookId`, `cause?` |
| `runtime-defect` | any failure with no more specific cause | `reason` |

- `required` is a declared repository disposition of [[playbook-runtime-50](#playbook-runtime-50)] and `observed` a receipt classification of [[playbook-runtime-67](#playbook-runtime-67)]; a receipt-based cause is read from the outcome's required disposition and the host-proved receipt, never inferred from prose.
- Each `paths` list holds sorted unique repository paths bounded to 32, with `truncated` carrying the omitted count; `error` is `{ name, message }`, `reason` a nonempty string, `reply` one of `empty`, `not-yet`, and `none-can-fit`, `account` the reading's nonempty text, and a `child-failed` `cause` nests at most four deep.
- `assertPlaybookFailureCause` shall accept exactly the members its code names and reject every other value, so an unrecognized shape is omitted rather than published.
- The `aborted` cause is decided once per player, direct-Captain, or script step, wherever within the step the signal's own stop lands — its entry drain, repository entry, its started trace, the host call, its adjudication, or its progress record — so the failure the step parks on that reason carries it whichever call it ends.
- A normalized error shall carry `cause` exactly when its underlying error carries one the validator accepts, so the cause reaches the failed state's status data [[playbook-runtime-3](#playbook-runtime-3)], its transition and settled-input telemetry [[playbook-runtime-14](#playbook-runtime-14)] [[playbook-runtime-37](#playbook-runtime-37)], the run result and control view [[playbook-runtime-52](#playbook-runtime-52)], and the exported snapshot [[playbook-runtime-45](#playbook-runtime-45)] a restart reads; where the thrown value itself cannot carry the cause, or the machine keeps a value of its own in its place as `lastError` — such as a compiled machine's JSON-safe `{ name, message }` record — each of those surfaces still publishes the cause the runtime decided for the error whose transition parked the machine, for as long as that failure stands.

#### playbook-runtime-97

Each action a control view advertises shall read as one standing — `ready`, `no-op`, or `blocked` — declared by its optional `standing` member and `ready` when that member is absent, with `reason` from a closed list present exactly when the standing is not `ready`, so no host draws a control without saying what running it would do while a runtime declaring none keeps advertising what it always did ([DR-063](../decisions/063-failures-explain-themselves.md)):

- `reconcile:unresolved-effect` [[playbook-runtime-79](#playbook-runtime-79)] shall be `no-op` with reason `receipt-complete` when reconciliation can return no call — no checkpoint restoration is eligible and no held call stands outside a logical operation — and every unresolved envelope's boundary already holds a complete `physicalReceipt` in the ledger mirror the view just refreshed [[playbook-runtime-69](#playbook-runtime-69)], and `ready` otherwise.
- `abandon:unresolved-effect`, `retry:<EVENT_TYPE>`, `retry:step`, `retry:adjudication`, `retry:restored-step` [[recovery-3](recovery.md#recovery-3)] [[recovery-10](recovery.md#recovery-10)] [[recovery-12](recovery.md#recovery-12)], and `jump:<stateId>` [[playbook-runtime-52](#playbook-runtime-52)] shall be `ready`, since the runtime cannot see whether the Boss changed the outside world.


## Verification

### playbook-runtime-115

When an integration suite drives schema-`3` linked machines through the shared runtime and nested bridge, it shall verify this delivery evidence matrix:

| Scenario | Required observation |
| --- | --- |
| Accepted governed arm, zero-exit script arm with an assignment to a context pin, and a validated child success arm going directly to final | Each authored milestone captures only its selected identities after assignment or from validated output, before later work or public settlement [[playbook-runtime-112](#playbook-runtime-112)] [[playbook-runtime-113](#playbook-runtime-113)]. |
| Undeclared or rejected arm leading to the same state, missing pin, forged text or stdout, script exit failing or aborted, invalid child output, and malformed artifact declaration | No unproved milestone is recorded and malformed declarations are rejected before execution [[playbook-runtime-112](#playbook-runtime-112)]. |
| Partial publication followed by repair and confirmed delivery, then a fixture step parked by a no-outcome failure or a control-plane rejection | The view and exported snapshot at a safe position retain the scoped, immutable record, updated identities and sticky completion, with receipts indexed by their owned boundary ids and no synthetic terminal evidence [[playbook-runtime-113](#playbook-runtime-113)] [[playbook-runtime-114](#playbook-runtime-114)]. |
| Child on the stack, returned in the opening drive, or resumed later, including a child that proved delivery but whose subsequent boundary or bridge result is rejected | A live relay and its matching handoff project the same evidence before routing on each path, carry boundary ids independently of relay, and leave unchanged the original result or control-plane rejection [[playbook-runtime-114](#playbook-runtime-114)]. |
| Restore and adopt an owned suspended edge, then restart its child before any new proof | The captured evidence follows its owning frame on restore and adoption. The same call and child session identities survive restart, and the live fold and current handoff carry only the child's new scope. Handoff validation reads the current record through `readChildDelivery` [[playbook-runtime-34](#playbook-runtime-34)], accepts the new empty record, and rejects evidence from the prior scope [[playbook-runtime-114](#playbook-runtime-114)]. |
| Read child delivery through the Captain shell across two nested edges and child return | The port returns the matching direct child's identities and current delivery and returns `undefined` for an unowned or returned call [[playbook-runtime-34](#playbook-runtime-34)] [[playbook-runtime-114](#playbook-runtime-114)]. |
| Export and round-trip safe and recovery snapshots for empty, milestone-only, boundary-only and combined records | An empty record remains visible through the read-only live view and exports without a `delivery` member. Each nonempty case exports and restores the exact captured scope, milestone order and boundary ids. Boundary-only evidence supplies no complete milestone [[playbook-runtime-113](#playbook-runtime-113)]. |
| Restore and adopt a legacy schema-`4` snapshot without `delivery` and one with a valid explicitly empty record, with existing ledger history and a prior proof-bound offer | Both reconstruct an empty live record in a fresh scope, infer no proof from ledger history or machine context, omit `delivery` on re-export and invalidate the prior offer [[playbook-runtime-113](#playbook-runtime-113)]. |
| Retry, refuse a new entry or accept a Boss reply on the same path, then separately admit `START_DEV` from failure, start another run in the same runtime or take a declared path reset | Same-path operations retain the scope and evidence, including through checkpoint reconstruction. Each admitted reset replaces the scope and both lists before new work, leaving any prior proof-bound offer stale and omitting `delivery` at the next safe export if the new record is still empty [[playbook-runtime-113](#playbook-runtime-113)]. |
| Malformed snapshot record, unowned ledger ids or a runtime without the optional capability | Invalid records are refused before state binding and an absent capability contributes no delivery proof [[playbook-runtime-113](#playbook-runtime-113)]. |

### playbook-runtime-93

When the integration suite resumes maintained players after clarification, it shall verify the selected live conversation receives no repeated pending question, a fresh conversation receives the correctly attributed question, labeled original task text occurs once, all supplied task-context relays remain on both paths, the full fallback prompt survives the runtime/host boundary, and emitted call traces match the prompt sent [[playbook-runtime-92](#playbook-runtime-92)].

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
- A schema-3 factory-backed fixture with missing or incomplete `roleStates` rejects during construction even when a status override exists, before machine interpretation or a host call (verifying [[playbook-runtime-57](#playbook-runtime-57)]).

#### playbook-runtime-109

When the runtime suite runs real commands through a player-and-script machine, it shall fail unless every case in this matrix holds:

| Command | Required record | Verifying |
| --- | --- | --- |
| Writes alternately to stdout and stderr, exiting zero or nonzero | One `playbook.script` event after the status line, with exactly the seven fields, the command as the machine's context bound it, the writes in order, `outputTruncated` false, that exit status, and a whole non-negative `durationMs` | [[playbook-runtime-108](#playbook-runtime-108)] |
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

#### playbook-runtime-68

When the repository-observation integration suite drives real temporary Git worktrees, it shall fail unless staged, tracked-worktree, mode-only, non-ignored-untracked, and nested-worktree dirty-content changes alter the detached content-addressed projection while ignored-only and timestamp-only changes do not; unchanged pre-existing dirt proves `unchanged`; exactly one call-created descendant commit that preserves the complete baseline projection proves `one-descendant-commit` with the exact OID, as does a worktree's first root commit from a baseline whose unborn HEAD observed as the null OID; two call-created commits, and two commits from the null HEAD, prove `one-descendant-commit` with the after OID and list both, oldest first, while a residual beside them stays `observation-ambiguous` with neither; an observation on a branch records that branch's name and one at a detached HEAD records none; one commit that absorbs a modified, untracked, staged, or deleted pre-existing entry, or alters one and carries it, proves `one-descendant-commit` with that path recorded as absorbed or altered while an untouched neighbour stays unrecorded; an altered pre-existing entry left uncommitted at the same HEAD proves `worktree-only-change` with the path recorded as altered; a pre-existing entry reverted or deleted by the call is recorded as lost and stays fail-closed; and residual changes beside a commit, rewritten or non-descendant history, declared-zero deltas, inspection-suppressing index flags, unreadable reported content, non-lossless path data, and mutation during observation receive their exact fail-closed classifications without a path-attribution filter (verifying [[playbook-runtime-67](#playbook-runtime-67)]).

#### playbook-runtime-70

When the effect-ledger integration suite drives a synthetic schema-3 runtime through real observation, coordination, and a durable host writer, it shall fail unless one exclusive call persists its detached baseline and started envelope before the player begins, persists its after observation and exact receipt before releasing the claim, advances revision once per accepted batch, and exports one schema-version-4 snapshot carrying the complete acknowledged ledger mirror (verifying [[playbook-runtime-69](#playbook-runtime-69)]).
The suite shall fail unless every successfully completed exclusive call, deferred continuation, and cohort returns the exact acknowledged physical receipt values from its returned ledger and a completed deferred chain returns that ledger's exact logical receipt (verifying [[playbook-runtime-69](#playbook-runtime-69)]).
The suite shall fail unless one declared cohort persists every start before either member begins, persists every receipt in one batch before release, and gives each member the same complete acknowledged mirror (verifying [[playbook-runtime-69](#playbook-runtime-69)]).
The suite shall fail unless every completion by a live exchange writes `check` with its receipt, `passed` or `failed` as the repository check found, alike on every member of a cohort, a later boundary of a logical operation gains in that update a `callReceipt` from the operation's original baseline, `observation-ambiguous` without `after` where its exchange has no after observation, and the validator rejects any other `check` value, a `check`, `callReceipt` or `namedCommit` on a started boundary, any of them changed once written, a `callReceipt` on a boundary of no logical operation or on an operation's first, and a `namedCommit` that differs from its boundary's after HEAD or stands on a boundary whose dispositions lack `one-descendant-commit` or include `unchanged`, while it accepts one replacement that adds `namedCommit` to a complete boundary (verifying [[playbook-runtime-69](#playbook-runtime-69)]).
The validator matrix shall reject missing, extra, accessor-backed, non-JSON, duplicate, out-of-order, cross-reference-inconsistent, invalid-receipt, projection-digest-mismatched, partial-cohort, replenished-budget, invalid candidate-correction provenance, and live-authority values; exact start and append identity-and-payload replay shall return the prior acknowledgement without another revision, an indeterminate same-lease completion retry shall recognize its acknowledgement, and conflicting identity reuse, a stale replace `expected` value, or an unlawful replacement shall leave the ledger unchanged (verifying [[playbook-runtime-69](#playbook-runtime-69)]).
The snapshot matrix shall prove that every linked workflow runtime frame receives and exports the complete current-host mirror while the internal Captain runtime receives and exports the canonical empty ledger; restore shall reject a mirror mismatch and adoption shall reject any mismatch not admitted by the retained-ledger fence before actor, store, port, trace, status, or telemetry work (verifying [[playbook-runtime-45](#playbook-runtime-45)] and [[playbook-runtime-69](#playbook-runtime-69)]).
The recovery matrix shall fail unless a completion write that rejects before or after acknowledgement preserves available envelope evidence, retries or recognizes the exact proposed batch under the still-owned live claim, retires that claim only after the durable receipt is complete, and starts no player during recovery (verifying [[playbook-runtime-69](#playbook-runtime-69)]).

#### playbook-runtime-72

When the automatic-replay integration matrix drives governed artifact-schema-3 calls through the shared factory and a current-host effect-ledger capability, it shall fail unless an intentionally blocked start acknowledgement prevents the first player call, a blocked completion acknowledgement after an empty first result prevents a second call, an acknowledged complete receipt of a call that passes its repository check, its own commit or uncommitted edit included, then permits exactly one further exchange and records it as its own physical boundary, and an absent or incomplete receipt plus each classification that fails that check permits no further exchange and settles the FSM in its failure state with the call still open [[playbook-runtime-9](#playbook-runtime-9)].
The matrix shall fail unless a failure reached through a player error, a second empty-`ok` result, or adjudication failure maps no entry event and exposes no explicit-state jump from either `describe` or `apply` whenever any governed boundary in its host attempt is missing, incomplete, or non-`unchanged`, including an earlier nonzero boundary followed by a complete `unchanged` boundary in a legacy snapshot without an invocation checkpoint; unless all-complete-`unchanged` attempts whose ledger holds no open logical operation map, advertise, and accept them; unless a parent failure binds a foreign-runtime boundary in the same attempt while a proven pre-effect failure remains retryable; and unless failure snapshots and nested-call suspension across export and restore preserve each decision without a restore-time player call.
The matrix shall fail unless a failure state whose live snapshot accepts an explicit-state jump to a described resumable state advertises no `jump:` action, refuses that jump from `apply`, and starts no player whenever its host attempt holds a boundary without a complete `unchanged` receipt, or its call parked open is bound to a logical operation though the attempt itself appended only an `unchanged` boundary or none, an interrupt for a fresh directive being refused in both cases, while an all-complete-`unchanged` attempt whose ledger holds no open logical operation advertises the jump beside the retry and applying it starts the target's player call (verifying [[playbook-runtime-71](#playbook-runtime-71)] and [[playbook-runtime-52](#playbook-runtime-52)]).
The matrix shall further fail unless `apply` refuses a `followUp` that is blank or accompanies any action but the retry that continues a player step's call, including refusal on a zero-exchange retry, and that a continuing retry's next exchange carries an accepted one as its follow-up (verifying [[playbook-runtime-52](#playbook-runtime-52)]).
The matrix shall further fail unless nongoverned delegated-player correction, direct-Captain correction, and authored Boss-reply continuation fixtures retain their existing behavior (verifying [[playbook-runtime-71](#playbook-runtime-71)]).

#### playbook-runtime-74

When the deferred-continuation integration matrix drives a governed artifact-schema-3 question chain through real observation, coordination, and an acknowledged effect-ledger capability, it shall fail unless the initial question remains unpublished until its boundary receipt and bound logical operation are durable; the operation carries the exact original baseline, first checkpoint, pending question, token-free `{v:1,playerId}` binding, and reciprocal physical link; and an exact-checkpoint valid answer atomically consumes that wait and persists its next started boundary before exactly one player call (verifying [[playbook-runtime-73](#playbook-runtime-73)]).
The matrix shall fail unless a restored bound operation selects the current player store token or `false` without persisting a provider token or changing its operation identity or original baseline, while a mismatched player binding rejects before a new boundary or call.
The matrix shall fail unless repeated questions replace only the latest bound triple while preserving the operation identity, original baseline, ordered physical receipts, and bound continuation; a final arm consumes only the cumulative logical receipt; an invalid answer leaves the bytes and call count unchanged; another exit clears the bound triple and parks without a call; and a valid-answer checkpoint mismatch preserves the exact wait, marks it eligible, stores no answer, and starts no player (verifying [[playbook-runtime-73](#playbook-runtime-73)]).
The matrix shall fail unless, once a valid answer starts its continuation, the trace sequences the classification status and the authored transition before the continued player call, and the transition into a nested-call target state before that nested call's start, with trace sequence numbers in that same order (verifying [[playbook-runtime-73](#playbook-runtime-73)] and [[playbook-runtime-37](#playbook-runtime-37)]).
The matrix shall fail unless a bound call whose exchange ends failing its repository check keeps that boundary with its receipt, holds its continuation bound again with that boundary's baseline as its checkpoint and eligibility true, and returns only where the repository equals that observation (verifying [[playbook-runtime-73](#playbook-runtime-73)] and [[playbook-runtime-69](#playbook-runtime-69)]).
A real-host integration test shall fail unless a valid answer whose exchange's position save fails once its start is acknowledged ends the turn as a failure with that cause, calls no player, and leaves the boundary with its receipt and the call open under its operation, bound again with no pending question, a retry then running as the call's next exchange with Boss's answer, and the suite shall fail unless a reply whose transition enters a failure state, another state, or a nested playbook call instead of the asking player's state is refused with the question still pending, the ledger unchanged and nothing started, while a machine that enters the bound player state again after a failed entry makes the call once and one whose real host fails to save the completion, the claim still held, starts no player and no nested playbook from its error transition (verifying [[playbook-runtime-73](#playbook-runtime-73)]).
Across live execution and export-and-restore, an unequal reconciliation retry shall preserve eligibility and make no call, while restoration of the exact checkpoint shall durably consume eligibility and republish the same question id and content without a player, judge, or semantic-candidate delivery, after which only a later valid answer may start one continuation; rejected or indeterminate start, completion, bind, eligibility, or restoration writes shall publish no unsafe state and shall retain the applicable claim-recovery evidence (verifying [[playbook-runtime-73](#playbook-runtime-73)] and [[playbook-runtime-69](#playbook-runtime-69)]).
The matrix shall further fail unless an artifact-schema-3 governed question outcome declared `unchanged` publishes only after a matching complete physical receipt, creates no logical operation or restoration state, and routes one valid answer through the ordinary authored continuation as a second separately governed boundary, past a foreign edit made between them, the answer's message saying in fixed words that the repository is not as last observed, while a nonmatching initial receipt publishes no question and starts no continuation; nongoverned Boss-question fixtures shall retain their existing behavior (verifying [[playbook-runtime-73](#playbook-runtime-73)] and [[playbook-runtime-77](#playbook-runtime-77)]).
When one source state offers both an authored `unchanged` question and canonical `deferred` question, the real-host restore matrix shall fail unless both selected outcomes continue correctly with a saved player token and with fresh fallback, only the deferred outcome retains a cumulative operation, a newer owned boundary blocks use of older matching evidence, role or runtime-ownership mismatch and changed retained question text authorize no continuation, an existing open operation retains its authority despite a later matching standalone boundary, checkpoint mismatch starts no player, and a missing canonical operation remains rejected (verifying [[playbook-runtime-73](#playbook-runtime-73)]).

#### playbook-runtime-76

When the retained-adoption integration matrix supplies a schema-3 runtime snapshot and current host ledger, it shall fail unless exact equality adopts normally and a monotonic extension whose boundary prefix and logical operations remain exact and whose appended boundaries all carry complete `unchanged` receipts rebases only the detached restore view, resumes ordinary work once, and preserves the complete current ledger and original source-session lineage without a reconciliation marker (verifying [[playbook-runtime-75](#playbook-runtime-75)]).
The matrix shall exercise an incomplete appended boundary, one completed `observation-ambiguous` appended boundary, and an earlier incomplete boundary followed by a later complete `unchanged` boundary; it shall fail unless each unsafe valid extension installs one durable `retainedEffectReconciliation` fence, while an incomplete capture checkpoint and retained-snapshot values with conflicting source lineage, nonmonotonic checkpoint evidence, or undeclared fields reject before runtime work (verifying [[playbook-runtime-75](#playbook-runtime-75)]).
Across immediate export, same-engagement restore, and a later retained adoption, the suite shall fail unless the current ledger stays authoritative, the original source identity and checkpoint remain exact, ordinary descriptions, actions, Boss input, and nested results remain fenced, and only an applicable reconciliation action can be exposed; a later all-`unchanged` reconstruction may clear the fence marker without truncating evidence or source lineage, while a separately unresolved deferred operation remains parked (verifying [[playbook-runtime-75](#playbook-runtime-75)]).
The matrix shall prove that an original-source deferred logical operation remains discoverable after a safe export, restore, and second adoption under fresh target identities, and shall further fail unless an exact pre-effect adoption fixture retains its existing behavior while omitting both retained-effect members (verifying [[playbook-runtime-75](#playbook-runtime-75)]).

#### playbook-runtime-78

When the semantic-reconciliation integration matrix drives the exported shared surface of [[playbook-runtime-34](#playbook-runtime-34)] and a synthetic governed artifact-schema-3 runtime, it shall fail unless the reconciler's field check accepts exactly the declared semantic-owned fields of their recorded shapes, and any JSON value for a field with no recorded shape subject to marked-outcome admission, presentation fields contain only canonical trimmed `finalText`, the exact matching receipt alone supplies every effect-owned field with its new-descendant OID on `one-descendant-commit` or observed HEAD OID on `unchanged` independently of the field's name, explicit exact runtime evidence alone supplies runtime-owned fields, and the retained evidence preserves the original opaque presentation and detached semantic candidate without deriving repository facts (verifying [[playbook-runtime-77](#playbook-runtime-77)]).
The matrix shall exercise malformed or unknown candidates, missing semantic fields, extra and wrongly owned fields, a non-string value for a field recorded as a string, and accessor-backed evidence; it shall fail unless each raises the distinct structural error before actor delivery, the first such live reply starts one corrective judge only after the exact unspent-to-spent ledger update is acknowledged, a valid correction may then reconcile, and a second invalid reply parks with no third call while retaining its recoverable detached candidate (verifying [[playbook-runtime-77](#playbook-runtime-77)] and [[playbook-runtime-69](#playbook-runtime-69)]).
The matrix shall drive a governed state whose result descriptions name presentation-owned, effect-owned, and semantic-owned fields in their `Output shall include` clauses, in both the annotated and the bare-name-with-guidance forms, and shall fail unless each judge prompt carries no such clause, requests exactly `guard` plus the semantic-owned fields with their authored placeholders or guidance, names the presentation- and effect-owned fields only as runtime-supplied fields to omit, and a reply carrying only the owned fields resolves with an unspent correction budget while the runtime supplies the omitted fields (verifying [[playbook-runtime-10](#playbook-runtime-10)] and [[playbook-runtime-77](#playbook-runtime-77)]).
The live matrix shall fail unless a rejected or indeterminate correction-budget write starts no corrective judge, abort after an acknowledged spend preserves the spent budget and recoverable first candidate while starting no corrective judge, successful correction preserves that first candidate immutably beside the latest candidate, initial and corrective judge transport or result-shape failures over effect-possible evidence park without an unauthorized later call and retain the latest recoverable candidate when one exists, malformed no-value replies may omit one, player abort, error, non-`ok`, and missing-final-text paths start no semantic adjudication, and export and restart preserve the one-way spend and start neither a replacement player nor judge (verifying [[playbook-runtime-77](#playbook-runtime-77)] and [[playbook-runtime-69](#playbook-runtime-69)]).
With a context-dependent guard whose shape the probe cannot reveal, the live matrix shall verify admission by the real engine and its acknowledged ledger:

- With a marked outcome whose guards select no transition, verify the same correction as for a selected unmarked fallback. Over an unchanged first exchange refuse a `deferred` `needsBossReply` twice and observe no question, checkpoint binding or continuation, including after restore. With work left by the exchange, preserve only the open call’s ordinary change record without a pending question [[playbook-runtime-77](#playbook-runtime-77)] [[playbook-runtime-73](#playbook-runtime-73)].
- A refused value gets one correction with the original evidence and error. The check uses the active invocation, current context and complete event. Only delivery executes actions, once, with the corrected value's original type. A correction to a no-outcome reading settles without delivery or further correction [[playbook-runtime-77](#playbook-runtime-77)].
- Two refusals yield `judge-failed` subject to reconciliation and fence precedence. Both candidates survive, but neither produces a transition, acceptance evidence or status [[playbook-runtime-77](#playbook-runtime-77)] [[playbook-runtime-69](#playbook-runtime-69)].
- Transport failure, a no-outcome reading, receipt mismatch and a throwing or unavailable live guard spend no correction for machine admission. Restore preserves the evidence and correction spend without another player or judge call [[playbook-runtime-77](#playbook-runtime-77)] [[playbook-runtime-69](#playbook-runtime-69)].

The live matrix shall further fail unless a judge transport failure or a claimed-commit disposition mismatch over a standalone boundary whose complete receipt is exactly `unchanged` parks as an ordinary failure with no unresolved-effect envelope or control, advertising its retry — a player step's being its call's continuation, whose application starts that call's next exchange — and refusing new entry text when its failed attempt proves a commit (verifying [[playbook-runtime-77](#playbook-runtime-77)] and [[playbook-runtime-71](#playbook-runtime-71)]).
The evidence matrix shall fail unless a commit outcome resolved by the commit already at HEAD records that commit as `namedCommit` before its output is delivered, while a candidate the reconciler rejects over a final text that names HEAD records none (verifying [[playbook-runtime-77](#playbook-runtime-77)]).
The evidence matrix shall fail unless exact matching receipts resolve, missing or malformed presentation, semantic, effect, or runtime evidence and a receipt that fails the call's repository check deliver no output, the reconciler correcting no semantic value, a host acknowledgement cannot change the receipt used for reconciliation or omit proposed retained evidence from either a resolved or unresolved envelope, a deferred `needsBossReply` is eligible for every complete receipt of a call that passes that check, after the call's own commit and with an edit left beside it included, and publishes nothing before its durable binding, and a semantic candidate can never establish or alter the repository result (verifying [[playbook-runtime-77](#playbook-runtime-77)] and [[playbook-runtime-73](#playbook-runtime-73)]).
The evidence matrix shall further fail unless a receipt listing two new commits resolves a commit arm with its last commit while against an `unchanged` arm it reads as `commits-more-than-one` with `observed` `multiple-commits`, a commit list that is single, repeated, holds the baseline HEAD, holds a malformed OID, does not end at the commit OID, or rides another classification is an invalid receipt, and a commit arm over an `unchanged` receipt resolves with that HEAD when the final text names it by its full OID or by an abbreviation of seven or more digits in either case, while naming no commit, six digits, digits inside a longer word, another commit, or an unborn HEAD, standing beside uncommitted changes, or a call declaring an `unchanged` outcome keeps `commit-missing` (verifying [[playbook-runtime-77](#playbook-runtime-77)], [[playbook-runtime-69](#playbook-runtime-69)], and [[playbook-runtime-96](#playbook-runtime-96)]).
Across live completion and reconstruction at the matching persisted source state, the suite shall fail unless one complete consistent envelope delivers one frozen output exactly once after acknowledgement and starts no replacement player or judge, while incomplete evidence delivers no output and remains parked (verifying [[playbook-runtime-77](#playbook-runtime-77)]).
When a guard refuses a newly assessed or retained candidate during saved-result assessment or refuses a saved player output, the suite shall verify that the invocation stays parked with cause `judge-failed` and reason `saved semantic candidate is invalid`, without delivery, correction or a replacement call [[playbook-runtime-77](#playbook-runtime-77)] [[playbook-runtime-96](#playbook-runtime-96)].

When no declared result matches, the integration suite shall verify that live and restored governed runtimes retain the judge’s reading and its account without a structural correction or successful transition (verifying [[playbook-runtime-10](#playbook-runtime-10)]).

#### playbook-runtime-101

When the integration suite drives the shared factory over a governed one-commit player state whose compiled machine admits only a list of intent numbers for its semantic field, replaying a judge that first answers with that list and then with a string, it shall fail unless the judge prompt names the field's array shape, the first list reply resolves with an unspent correction budget and delivers the list beside the receipt's commit OID to the machine with no second judge call, and a first string reply instead makes one corrective judge call whose prompt restates the validation error naming that shape before the corrected list resolves with the string retained as the initial candidate (verifying [[playbook-runtime-48](#playbook-runtime-48)], [[playbook-runtime-10](#playbook-runtime-10)], and [[playbook-runtime-77](#playbook-runtime-77)]).

#### playbook-runtime-103

When the integration suite drives the shared factory over a machine whose one-commit outcome occurs in two player states, entering the second, it shall verify the recorded field shape at both states and adjudication at the entered state:

| Machine guard | Required result |
| --- | --- |
| Admits a list of intent numbers | Both states record the list shape [[playbook-runtime-48](#playbook-runtime-48)]. |
| Admits that list only after the task fills its context | Neither state records a shape [[playbook-runtime-48](#playbook-runtime-48)]. The machine accepts the first list reply with its correction budget unspent [[playbook-runtime-77](#playbook-runtime-77)]. |
| Admits only a string | Both states record `string` [[playbook-runtime-48](#playbook-runtime-48)]. A list reply earns one correction naming the required string, and the corrected string resolves [[playbook-runtime-77](#playbook-runtime-77)]. |
| Admits only a number | Both states record `number` [[playbook-runtime-48](#playbook-runtime-48)]. The machine receives `108` as a number on the first reply, and `"108"` earns a correction [[playbook-runtime-77](#playbook-runtime-77)]. |
| Admits both the string and number samples on the same marked outcome, or admits the number and its decimal string while refusing the ordinary string sample | Both cases record `string-or-number` at both states [[playbook-runtime-48](#playbook-runtime-48)] and the judge prompt names both types [[playbook-runtime-10](#playbook-runtime-10)]. First replies of `"108"` and `108` each reach the machine in their original type with one judge call and an unspent correction budget [[playbook-runtime-77](#playbook-runtime-77)]. A boolean reply earns one correction naming both types [[playbook-runtime-77](#playbook-runtime-77)]. |
| Replacing the accepted string sample with a number reaches another marked outcome, or reaches the expected outcome only if a companion field also changes | The field records `string` [[playbook-runtime-48](#playbook-runtime-48)]. A number reply for that outcome earns a correction naming the required string [[playbook-runtime-77](#playbook-runtime-77)]. |

#### playbook-runtime-80

When the unresolved-effect control matrix drives live, restored, and retained-adopted schema-3 runtimes at the safe control-capture point of [[playbook-runtime-52](#playbook-runtime-52)], it shall fail unless every unresolved view omits its pending questions and state description and, outside eligible saved-result assessment and verified-restoration cases, advertises exactly `reconcile:unresolved-effect` and `abandon:unresolved-effect`, with no ordinary retry or jump, while a resolved runtime advertises neither action (verifying [[playbook-runtime-79](#playbook-runtime-79)]).
When reconciliation can deliver a retained candidate, the suite shall verify admission against the reconstructed source, exactly one delivery on acceptance and, on refusal, `no-action`, an intact fence and evidence, no new judge, action or player and no malformed-output fallback [[playbook-runtime-79](#playbook-runtime-79)] [[playbook-runtime-77](#playbook-runtime-77)].
On refusal the suite shall verify that the parked invocation publishes cause `judge-failed` with reason `saved semantic candidate is invalid` [[playbook-runtime-77](#playbook-runtime-77)] [[playbook-runtime-96](#playbook-runtime-96)].
The matrix shall fail unless an unequal deferred-checkpoint reconciliation retains the unresolved operation and starts no player or judge, while exact checkpoint restoration consumes eligibility, republishes the identical stable question and bound wait, returns an ordinary nonterminal run result, and likewise starts no player, judge, or semantic-candidate delivery (verifying [[playbook-runtime-79](#playbook-runtime-79)] and [[playbook-runtime-73](#playbook-runtime-73)]).
The matrix shall fail unless abandonment moves no actor state and returns one accepted control receipt whose run is exactly `{ outcome: 'unresolved-effect', state }`, whose state remains active, quiescent, and nonfinal, and whose run carries no state description, output, pending call, error, repository receipt, effect ledger, semantic evidence, or unresolved-effects projection; replaying its idempotency key shall return that receipt without another action boundary (verifying [[playbook-runtime-79](#playbook-runtime-79)] and [[playbook-runtime-52](#playbook-runtime-52)]).
The public-contract matrix shall fail unless the SLC, authored runtime source, committed declaration, and packaged declaration all expose that exact state-only arm while preserving the distinct terminal, suspended, failure, abort, quiescent, and no-action shapes (verifying [[playbook-runtime-34](#playbook-runtime-34)], [[playbook-runtime-41](#playbook-runtime-41)], and [[playbook-runtime-79](#playbook-runtime-79)]).

#### playbook-runtime-82

When the accepted-outcome integration matrix drives the shared factory's flat runtime and the real artifact-schema-3 DECIDE runtime over its parallel profile, it shall fail unless an executed declared marker produces exactly one `outcome.accepted` trace and one canonical accepted-outcome status only after adjacent public root snapshots confirm its source and target, every such emission drains before settlement, and multiple simultaneously confirmed parallel markers retain their exact source, target, outcome, and execution order (verifying [[playbook-runtime-81](#playbook-runtime-81)]).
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
- the adjudicator prompt keeps the complete role output and distinguishes the current call's affirmative completion, superseded interim questions and later-stage prerequisites from genuine outstanding current-call questions, while forbidding forced completion from a commit statement or contradictory or insufficient evidence;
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
- a `callJudge` reply that is malformed JSON, names an undeclared
  guard, or omits a required extracted non-verbatim payload field
  lets XState route internally to the
  failure state for cleanup but then rejects the public runtime method with
  the original adjudicator control error;
- a `callJudge` reply that omits a field marked `<verbatim final text>` does _not_ throw: the runtime
  substitutes the player's `finalText.trim()` into that field
  and the FSM advances under the guard that reply names; any judge-supplied value for those
  fields is overwritten by the verbatim text.

#### playbook-runtime-51


When the delegated-player bridge and the direct-Captain actor are
each driven under fake ports whose scripted first result is an
`ok` result with missing, `''`, or whitespace-only `finalText` —
or, for the final bullet, an `aborted` or `error` result — the
test suite shall fail unless (verifying [[playbook-runtime-9](#playbook-runtime-9)], [[playbook-runtime-47](#playbook-runtime-47)]):

- a second scripted `ok` result with non-empty `finalText` lets
  the turn recover after exactly two host calls — the player path
  adjudicates the second text, reads it as a declared outcome, and advances through `onDone`, and
  the direct-Captain path resolves the second result — with each
  call traced as its own started/finished pair;
- a second scripted empty result routes the FSM to the failure
  state through `onError` after exactly two host calls, a player
  step under `no-outcome` with its call still open, and
  `handleBossInput` resolves the structured `failed` outcome
  rather than rejecting;
- both boundaries treat `''` and whitespace-only `finalText`
  exactly like a missing `finalText`;
- a first `status='aborted'` or `status='error'` result triggers
  no second host call;
- an abort that lands while the corrective call's own started emission
  drains (fired from the trace sink) triggers no second host call at
  either boundary: the corrective pair finishes `aborted` and the turn
  settles as an abort;
- the corrective call's prompt is byte-equal to the first call's
  prompt at the direct-Captain boundary, and at the player boundary
  is the fixed request, without the step's prompt again on the player's own session and after it on a new one;
- the corrective player call's resume selection follows
  [[playbook-runtime-38](playbook-runtime.md#playbook-runtime-38)]: it resumes the
  token the empty result carried and starts fresh when that result
  cleared the stored token.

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


When a runtime is driven at its idle entry, a recoverable failure state that leaves no call parked open and no logical operation open in its ledger, and its reconstructed terminal with nonempty ordinary or slash-prefixed text and with empty or whitespace-only text, the test suite shall fail unless every nonempty input enters through the artifact's deterministic event with no classifier call and every empty input produces only the received and settled trace pair (verifying [[playbook-runtime-1](#playbook-runtime-1)] and [[playbook-runtime-7](#playbook-runtime-7)]).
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
`PlayerResult.status` admits exactly the members `ok`, `aborted`, and
`error`, and `PlaybookPorts` declares exactly the members `callPlayer`,
`callCaptain`, `callJudge`, `callPlaybook`, `emitStatus`, and
`emitTelemetry`.
The test suite shall additionally fail unless the module exports
the role-binding, player-call, pending-question, player-session-store, adoption-context, Captain-call, nested-call, repository-observation, effect-receipt, effect-ledger, JSON value/error, structured-state,
session, trace, run-result, runtime, and runtime-factory contract types,
unless `PlayerResult`
exposes optional `resumeToken`, unless `callPlayer` requires explicit
resume options and permits the optional `freshPrompt` and `continuedCall` fields, unless `CaptainResult.status` admits `ok`, `aborted`, and
`error` without exposing a player resume token, unless `CaptainCallOptions`
requires visible-or-hidden visibility plus explicit resume selection and
exposes an optional tool allowlist whose omission is distinct from an explicit
empty list,
unless `PlaybookRuntime.init` accepts a causal
`PlaybookSession` with optional exact `PlaybookRoleBinding` metadata and the optional `PlayerSessionStore` whose four methods have the exact synchronous signatures and local-role snapshot shape of [[playbook-runtime-58](#playbook-runtime-58)], unless pending Boss questions use the exact asker union without a player field, and unless `handleBossInput` and
`resumePlaybookCall` return `PlaybookRunResult` whose terminal variant alone exposes optional `stateDescription` and whose `unresolved-effect` variant is exactly state-only, and unless `PlaybookAdoptionContext` and `adopt` have the exact source, target-child, session, snapshot, and context shapes; its import graph
includes no CODE or FSM module (verifying [[playbook-runtime-34](#playbook-runtime-34)], [[playbook-runtime-41](#playbook-runtime-41)], [[playbook-runtime-58](#playbook-runtime-58)], and [[playbook-runtime-61](#playbook-runtime-61)]).
The contract suite shall fail unless the module declares no value beyond the closed failure-code list and its validator, `NormalizedError` exposes the optional `cause`, and `PlaybookControlAction` exposes the optional `standing` and `reason` (verifying [[playbook-runtime-34](#playbook-runtime-34)], [[playbook-runtime-96](#playbook-runtime-96)], and [[playbook-runtime-97](#playbook-runtime-97)]).
The contract suite shall fail unless `PlaybookRuntime.unresolvedEffectEnvelopes` is optional and returns only the exact read-only boundary-or-logical-operation identity union, malformed or evidence-bearing identities are rejected at the host boundary, and the state-only `unresolved-effect` run-result arm remains free of that identity list and every bounded repository fact (verifying [[playbook-runtime-34](#playbook-runtime-34)]).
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
The suite shall fail unless every shell-hosted player-call pair retains both its semantic `roleId` and resolved `playerId`, while a standalone call retains its role without inventing a host player id, and unless the pairs of one call's exchanges carry one `call` and those of another call another, each exchange's pair, those of steps that run together included, carrying as `boundary` the identifier of its own boundary on the effect ledger; restoring under compatible changed model tuning shall also make the next composed prompt use the current `promptIdentity` rather than a value persisted in machine context (verifying [[playbook-runtime-15](#playbook-runtime-15)] and [[playbook-runtime-37](#playbook-runtime-37)]).
The suite shall fail unless a standalone runtime without bindings starts each local role fresh, resumes and rotates that role's validated token in `roleResumeTokens`, clears an omitted token only on `ok`, preserves the prior token when `aborted` or `error` omits one, keeps different roles independent, preserves continuity across parked turns, and discards it on disposal; with bindings but no external store, two sequential roles mapped to one player id shall select and rotate one shared private token while the snapshot projects that token back to both local-role keys (verifying [[playbook-runtime-38](#playbook-runtime-38)] and [[playbook-runtime-45](#playbook-runtime-45)]).
Host results shall fail unless they are validated, detached, and frozen before any final text, error, or resume token is consumed, and a late result after abort shall not mutate continuity or trace success (verifying [[playbook-runtime-37](#playbook-runtime-37)] and [[playbook-runtime-38](#playbook-runtime-38)]).

#### playbook-runtime-60

When the integration suite initializes a runtime with valid and malformed `PlaybookSession.roleBindings`, it shall verify that:

- the runtime detaches the exact local-role map, rejects blank names and missing or extra roles, and ignores subsequent caller mutation [[playbook-runtime-6](#playbook-runtime-6)];
- the role line and lookup omit a literal `default` and give a fresh-only name on a fresh call and fresh fallback but omit it on resume [[playbook-runtime-15](#playbook-runtime-15)] [[playbook-runtime-105](#playbook-runtime-105)];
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

#### playbook-runtime-95

When the runtime integration suite drives an effect-authorized call over a baseline projection holding staged, modified, and untracked pre-existing entries, it shall fail unless the recorded call prompt ends with the pre-existing-changes block naming each path under its group and the rule, an empty baseline projection yields no block, a baseline of more than 40 paths names 40 and the remainder count, and an exclusively-`unchanged` call receives no block (verifying [[playbook-runtime-94](#playbook-runtime-94)]).

### Structured and Composed Execution Coverage

#### playbook-runtime-43


Where the integration suite drives DECIDE through its real linked
runtime with gated Coder and Reviewer ports, the test suite shall
fail unless both independent proposals start before either result is required, both completion orders yield the same joined inputs, neither proposal prompt contains the other's output, and the Coder commit starts only after both finish.
The test suite shall fail unless one or two branch-local Boss questions
park and resume independently without restarting a completed or still
waiting sibling, a branch whose call is held, stops, or parks stops its sibling and reaches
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

Where the integration suite drives the shared factory over a synthetic two-region machine of the compiled parallel shape under fake ports and a host double whose effect ledger runs the real validation on every write, it shall fail unless:

- construction accepts that shape and omits `adopt`, and rejects a region without a wait leaf, a wait leaf resuming its sibling region, a reused state id, a missing join, a host repository without `runCohort`, and region roles outside the host's declared concurrent role sets (verifying [[playbook-runtime-61](#playbook-runtime-61)] and [[playbook-runtime-87](#playbook-runtime-87)]);
- the entered working leaves reach exactly one `runCohort` with every member `unchanged`, both player calls overlap, adjudication never overlaps, the member that finished first completes its region first, each role line is announced once, and no role status trace names a state id while both run (verifying [[playbook-runtime-41](#playbook-runtime-41)], [[playbook-runtime-89](#playbook-runtime-89)], and [[playbook-runtime-90](#playbook-runtime-90)]);
- one member's correction spend rewrites both members' boundaries in one acknowledged batch the ledger validation accepts (verifying [[playbook-runtime-90](#playbook-runtime-90)]);
- a member's rejected call or non-`ok` result cancels its sibling, whose finish records `aborted`, and the turn fails with that member's cause on the run result and control view and that member's state on the failure's trace (verifying [[playbook-runtime-90](#playbook-runtime-90)] and [[playbook-runtime-91](#playbook-runtime-91)]);
- two branch questions pend together in state telemetry, the exported snapshot, and the control view, a classifier reply naming no question moves nothing, and a reply naming one resumes only its region through the exclusive transaction (verifying [[playbook-runtime-88](#playbook-runtime-88)] and [[playbook-runtime-90](#playbook-runtime-90)]);
- an unsupported invocation position awaits the unavailable-position callback before cohort admission, without saving a step or invoking the full-position callback, a rejection admits no boundary, and a supported sequential position after the join invokes only the full-position callback (verifying [[playbook-runtime-34](#playbook-runtime-34)]);
- a parked parallel state exports and restores with every pending question (verifying [[playbook-runtime-88](#playbook-runtime-88)]); and
- a Boss interrupt restarts both regions as a new cohort (verifying [[playbook-runtime-90](#playbook-runtime-90)]).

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
schema version `4` without a suspended-call descriptor, the playbook id, the parked state descriptor, the exact canonical empty effect ledger, the
recorded local-role resume token, the live sequence counters, and one
pending Boss question with a discriminated role asker and verbatim question
text (verifying [[playbook-runtime-45](#playbook-runtime-45)]).
The test suite shall fail unless a fresh runtime instance created by
the same factory `restore`s that snapshot under the original session
identity without emitting `session.started`, and a following Boss reply
re-enters the recorded resume state, passes the pre-park resume token
to the resumed player call, and continues the trace with contiguous
sequence numbers across the export/restore boundary (verifying [[playbook-runtime-45](#playbook-runtime-45)]).
Where the integration suite exports a shared-factory runtime suspended behind a nested playbook and restores it in a fresh instance, the suite shall fail unless the schema-version-4 descriptor and ledger preserve the original call, child, input, turn, and effect ownership; restore reattaches the reconstructed promise actor without another host call or start trace; exact resume emits one finish under the original call and turn before continuing the parent; and a failed pre-confirm state comparison rolls back without a finish and permits exact retry (verifying [[playbook-runtime-42](#playbook-runtime-42)] and [[playbook-runtime-45](#playbook-runtime-45)]).
Where a schema-1, schema-2, or schema-3 snapshot is supplied directly, the suite shall fail unless restore rejects before actor construction, host child invocation, or another start or finish (verifying [[playbook-runtime-42](#playbook-runtime-42)] and [[playbook-runtime-45](#playbook-runtime-45)]).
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

Where the integration suite exercises retained-snapshot adoption, it shall fail unless every shared-factory runtime exposes `adopt` even without retained-generation metadata, a fresh runtime adopts a parked schema-version-4 snapshot with the exact current effect-ledger mirror under a distinct valid engagement identity and continues from the persisted state without initial classification, that successful adoption closes all three initialization paths, and a capability-less runtime — the shared factory's parallel DECIDE runtime included — remains valid with the member absent (verifying [[playbook-runtime-61](#playbook-runtime-61)] and [[playbook-runtime-65](#playbook-runtime-65)]).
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
Where the suite validates public runtime snapshots, it shall fail unless schemas `1` through `3` reject before binding, schema version `4` requires a valid effect ledger and explicit suspended-call support on the handling path, Captain and role question askers are discriminated exactly, the returned snapshot, ledger, and descriptor are detached and frozen, and malformed ownership, impossible state/counter combinations, undeclared fields, accessors, and current-host mirror mismatches are rejected (verifying [[playbook-runtime-45](#playbook-runtime-45)] and [[playbook-runtime-69](#playbook-runtime-69)]).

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

The legacy event-retry cases below shall run without an invocation checkpoint; checkpoint-bearing cases shall instead assert the interrupted-step behavior [[playbook-runtime-52](#playbook-runtime-52)].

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
artifact built on the shared factory declares a `controlContextFields`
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
`phase` when present and no `context` when `phase` is absent, without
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

Where the integration suite constructs a linked artifact against the real shared engine, when its shared-factory declaration is absent, malformed, schema `1`, schema `2`, or disagrees with the loaded engine, the suite shall fail unless runtime construction rejects before any machine interpretation or agent call with a diagnostic naming the offending declaration and supported value; the real artifact-schema-3 shared-factory profiles, DECIDE's included, shall each preserve local roles without creating a host binding (verifying [[playbook-runtime-50](#playbook-runtime-50)]).
The suite shall also fail unless the engine exports the frozen supported set `[3]`; exposes each successfully constructed schema-3 shared factory's exact validated `{ artifactSchema, runtimeAbi }` pair as an immutable own `compat` data property whose frozen value remains identical after later mutation of the supplied spec; accepts valid governed and explicit roleless-empty schema-3 metadata; rejects missing, extra, accessor, unknown, wrongly owned, inconsistent, or FSM-mismatched state, outcome, payload-field, authority, and disposition declarations before a player call; requires an exact accessor-free schema-3 construction object with a live capability object; and proves configured option snapshotting, FSM context, runtime snapshots, launch projections, and continuation identity contain no capability member or nested authority value (verifying [[playbook-runtime-29](#playbook-runtime-29)] and [[playbook-runtime-50](#playbook-runtime-50)]).
The suite shall verify that each optional entry capability is accepted as an own callable data property, that an omitted member is allowed, and that an inherited, accessor, or noncallable member rejects before execution without invoking an accessor [[playbook-runtime-50](#playbook-runtime-50)].

#### playbook-runtime-98

When the failure-cause suite drives the closed validator, the shared factory over the real CODE artifact, a flat direct-Captain machine, a flat player-and-script machine, the real compiled Captain artifact, a progress-record port, a nested-call fixture, and the reconciliation entry point, it shall fail unless the validator accepts exactly one detached frozen shape per declared code and rejects a non-object, an unknown or missing code, an extra top-level member, a missing or foreign evidence member, an undeclared disposition or classification, an empty reason, an unsorted, duplicated, or over-32 path list, a fractional truncated count, a stack-bearing error record, and a nested cause five deep or not a cause (verifying [[playbook-runtime-96](#playbook-runtime-96)]).
The suite shall verify acceptance of all five repository-entry failure phases and rejection of an unknown phase, a whitespace-only reason, or any extra entry evidence member [[playbook-runtime-96](#playbook-runtime-96)].
When the suite drives the real shared factory with an entry callback, it shall verify that the compiled source state id and active invocation signal reach the callback only for a fresh sequential governed call after its zero-exchange checkpoint is durably recorded and before any player claim, baseline, call-start trace, or dispatch, with no callback on a saved or reconstructed result, an invocation with a prior baseline or started exchange including a retry that continues an open call, or a restore without retry [[playbook-runtime-9](#playbook-runtime-9)].
It shall verify that a repository-entry failure parks the current leaf at that checkpoint with `repository-entry-failed`, preserving predecessor work and adding no player trace or effect boundary, that a selected retry live or after restore invokes entry again before starting the fresh call's first exchange, and that only an exact active-signal rejection settles as `aborted` and starts no exchange [[playbook-runtime-9](#playbook-runtime-9)] [[playbook-runtime-13](#playbook-runtime-13)] [[playbook-runtime-96](#playbook-runtime-96)].
The suite shall fail unless a rejected player port, an `error` player result, a refused adjudication, an aborted turn — at a player call, at a direct-Captain state, and at the compiled Captain's own decision state alike, at each whether the host then settles the call `aborted` or rejects with the signal's reason, and at a direct-Captain state also when the stop lands in the started-trace sink, before the host call begins, or in the output adjudication, and at a player call also when it lands in the started-trace sink, at a script step when the turn aborts while its command runs, and at any step when the stop lands in its progress record — an `aborted` player result on a live signal, an `aborted` Captain result on a live signal at both Captain states, an `error` Captain result with and without a host error string publishing `runtime-defect` whose reason is that error or the runtime's own status message, a nested playbook's failed result, and a failure the runtime marks with nothing more specific each publish their own code with its bounded evidence, unless an unresolved disposition mismatch reads its repository code and paths from the required disposition and the host-proved receipt across each classification, bounding every list to 32 with the omitted count, and unless every other unresolved reason publishes `runtime-defect` carrying that reason (verifying [[playbook-runtime-96](#playbook-runtime-96)], [[playbook-runtime-47](#playbook-runtime-47)], and [[playbook-runtime-77](#playbook-runtime-77)]).
The suite shall fail unless one such cause reaches the failed state's status data, its transition and settled-input telemetry, the run result, the control view, and the exported machine snapshot alike — for a thrown value that refuses the cause as for one that carries it — and unless a later Boss turn that leaves the parked failure in place, a restored snapshot, and an adopted retained generation still publish the cause their source runtime decided (verifying [[playbook-runtime-96](#playbook-runtime-96)], [[playbook-runtime-3](#playbook-runtime-3)], [[playbook-runtime-14](#playbook-runtime-14)], and [[playbook-runtime-52](#playbook-runtime-52)]).
The suite shall fail unless, over a flat machine whose `lastError` keeps a JSON-safe `{ name, message }` record in place of the thrown value, a rejected player port, an `error` player result, a refused adjudication, and a nested playbook's failed result each publish their own code from the failed state's status data, its transition telemetry, the control view, the exported snapshot, and — where the turn settles rather than rejects — the run result, and unless a later Boss turn that leaves that failure in place and a restored snapshot still publish it (verifying [[playbook-runtime-96](#playbook-runtime-96)]).

#### playbook-runtime-99

When the control-standing suite drives live, restored, and retained-adopted schema-3 runtimes at the safe control-capture point of [[playbook-runtime-52](#playbook-runtime-52)], it shall fail unless reconciliation stands `no-op` with reason `receipt-complete` over unresolved envelopes whose boundaries all hold a complete receipt, stands `ready` where a checkpoint restoration is eligible or a held call stands outside a logical operation, unless abandonment, every advertised retry, and every advertised jump stand `ready` with no reason, and unless an action declaring no standing reads as `ready` (verifying [[playbook-runtime-97](#playbook-runtime-97)] and [[playbook-runtime-79](#playbook-runtime-79)]).
