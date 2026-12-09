import type { AnyStateMachine, EventObject, PromiseActorLogic } from 'xstate';
import { type PlaybookSemanticContradiction, type PlaybookSemanticReading, type PlaybookSemanticOutcomeSpec, type PlaybookSemanticValueShape, type PlaybookSemanticValueShapes } from './xstate-runtime.js';
import type { CaptainResult, JsonValue, PlaybookBossExchange, PlaybookEffectBoundary, PlaybookEffectBoundaryStart, PlaybookEffectLedger, PlaybookEffectLedgerCapability, NormalizedError, PlaybookFailureCause, PlaybookPendingBossQuestion, PlaybookPorts, PlaybookRepositoryReceipt, PlaybookRuntimeFactory, PlaybookScriptConfirmation, PlaybookSession, PlaybookState, PlaybookNoOutcomeReply, PlayerBackgroundTask, PlayerResult } from './runtime.js';
export interface PlaybookPendingBossQuestionContext {
    questionId: string;
    resumeStateId: string;
    sourceItem: string;
    asker: {
        kind: 'captain';
    } | {
        kind: 'role';
        roleId: string;
    };
    question: string;
}
export interface PlaybookPlayerInput {
    stateId: string;
    role: string;
    sourceItem: string;
    prompt: string;
    result: Readonly<Record<string, string>>;
    pendingBossQuestion?: {
        readonly question: string;
    };
    bossReply?: string;
}
export interface PlaybookCaptainInput {
    stateId: string;
    sourceItem: string;
    prompt: string;
    result: Readonly<Record<string, string>>;
    allowedTools?: readonly string[];
    pendingBossQuestion?: {
        readonly question: string;
    };
    bossReply?: string;
}
export interface PlaybookScriptInput {
    stateId: string;
    sourceItem: string;
    command: string;
    result: Readonly<Record<string, string>>;
    confirmOnZero?: PlaybookScriptConfirmation;
}
/** Adjudicated actor output: the selected guard plus payload fields. */
export type PlaybookActorOutput = Record<string, unknown> & {
    guard: string;
};
export type JudgePurpose = 'boss-input-classification' | 'player-output-adjudication' | 'captain-output-adjudication';
/**
 * Traced runtime boundary used by the provided actors. The factory's runtime
 * implements it; standalone helpers accept it optionally so verification can
 * exercise composition/adjudication without a live runtime.
 */
export interface RuntimeBoundaryCalls {
    callPlayer(input: PlaybookPlayerInput, roleId: string, prompt: string, signal: AbortSignal, 
    /**
     * call-continuation-1: the open call this exchange belongs to, and, for a
     * later exchange, the follow-up it carries, or Boss's own words routed to
     * it in place of a follow-up (call-continuation-11).
     */
    exchange?: {
        readonly call: OpenPlayerCall;
        readonly followUp?: string;
        readonly bossWords?: string;
        /**
         * call-continuation-10: the call's exchange before this one ended in
         * error or aborted and returned no reply, so this one gives the step's
         * prompt again whichever session it runs on.
         */
        readonly replyLost?: boolean;
    }): Promise<PlayerResult>;
    /**
     * Return the host-acknowledged adjudication performed while a governed
     * repository claim was still held. The value is consumable once.
     */
    takeGovernedPlayerOutput?(result: PlayerResult): GovernedPlayerSettlement | undefined;
    recordGovernedPlayerOutput?(result: PlayerResult, output: PlaybookActorOutput): void;
    /**
     * playbook-runtime-77: before a commit outcome resolved by the commit
     * already at HEAD is delivered, record that commit as `namedCommit` on the
     * boundary whose final text named it, once.
     */
    recordNamedCommit?(result: PlayerResult, settlement: GovernedPlayerSettlement): Promise<void>;
    /**
     * DR-063 §2: decorate the failure the bridge builds for a non-`ok` result
     * with the cause the boundary decided at the call itself, where the role,
     * the resolved player, and the reported error are known.
     */
    markPlayerResultFailure?(error: Error, result?: PlayerResult): Error;
    /**
     * call-continuation-7: build the failure of a call that stops with no
     * outcome, its `no-outcome` cause attached and retained.
     */
    markNoOutcome?(message: string, evidence: {
        readonly reply: PlaybookNoOutcomeReply;
        readonly account?: string;
    }): Error;
    /**
     * call-continuation-15 / -16: the call this player invocation runs — the
     * open call a retry continues, with the follow-up its next exchange
     * carries, or the call a Boss answer continues, or a fresh one.
     */
    openCall?(input: PlaybookPlayerInput): {
        readonly call: OpenPlayerCall;
        readonly followUp?: string;
        /** call-continuation-11: Boss's words in place of the follow-up. */
        readonly bossWords?: string;
        readonly automatic?: boolean;
        /** call-continuation-10: the parked exchange returned no reply. */
        readonly replyLost?: boolean;
    };
    /**
     * call-continuation-16: give the call's next exchange its place, name the
     * call on the invocation checkpoint at the count it has, and save the
     * position the exchange starts from. The exchange starts only where its
     * host admits it, in `callPlayer`: there it is counted and recorded with
     * the allowance it spends, and Boss's words it carries are accepted.
     */
    startExchange?(input: PlaybookPlayerInput, call: OpenPlayerCall, allowance: boolean, signal: AbortSignal): Promise<void>;
    /**
     * call-continuation-3: the check before a further exchange of the turn.
     * It rejects with the hold's failure, the call held, where a call that
     * keeps a baseline finds the repository not as it last observed.
     */
    checkBeforeFurtherExchange?(call: OpenPlayerCall, signal: AbortSignal): Promise<void>;
    /**
     * call-continuation-16: record an exchange that delivered no output. An
     * exchange refused before its host admitted it has not started: its place
     * and the allowance it would have spent are given back and nothing is
     * recorded.
     */
    settleExchange?(input: PlaybookPlayerInput, call: OpenPlayerCall, settlement: PlayerExchangeSettlement, account?: string): Promise<void>;
    /**
     * call-continuation-17: the cancellation of the cohort a member's call
     * belongs to until the cohort settles, carried by its later exchanges.
     */
    cohortCancellation?(call: OpenPlayerCall): AbortSignal | undefined;
    /**
     * call-continuation-17: a cohort member's later exchange runs exclusively —
     * it waits for the one before it among its cohort's members to settle and
     * resolves to the release of its own turn; undefined for a call that is no
     * member of an unsettled cohort. It rejects, starting nothing, where the
     * signal or the cohort's cancellation aborts while it waits.
     */
    takeCohortTurn?(call: OpenPlayerCall, signal: AbortSignal): Promise<() => void> | undefined;
    /**
     * call-continuation-17: a member's outcome waits until every member of its
     * cohort has one; it rejects with the cohort's failure where one fails.
     */
    deliverCohortMember?(call: OpenPlayerCall): Promise<void> | undefined;
    /**
     * call-continuation-17 / playbook-runtime-90: a member's call that ended
     * without an outcome fails its cohort as a whole; resolves to the cohort's
     * failure, or undefined for a call that belongs to no unsettled cohort.
     */
    failCohortMember?(call: OpenPlayerCall, error: unknown): Promise<unknown> | undefined;
    callJudge(purpose: JudgePurpose, stateId: string | undefined, prompt: string, signal: AbortSignal): Promise<string>;
    callCaptain?(input: PlaybookCaptainInput, prompt: string, signal: AbortSignal, callOptions?: XStateCaptainCallOptions): Promise<CaptainResult>;
}
/** Host-acknowledged outcome of one governed player reconciliation. */
type GovernedPlayerSettlement = {
    readonly status: 'resolved';
    readonly output: PlaybookActorOutput;
    /**
     * playbook-runtime-77: the commit already at HEAD by which the outcome
     * resolved, recorded as the boundary's `namedCommit` before delivery.
     */
    readonly namedCommit?: string;
} | {
    readonly status: 'reading';
    readonly reading: PlaybookSemanticReading;
} | {
    readonly status: 'unresolved';
    readonly error: unknown;
    /** A declared outcome whose effect the receipt contradicts. */
    readonly contradiction?: PlaybookSemanticContradiction;
    /**
     * call-continuation-3 / -6: the exchange failed the repository check,
     * so its reply stays unread and the call is held.
     */
    readonly held?: true;
};
/**
 * call-continuation-1: one step's open call of a player, owned by one bridge
 * invocation. The boundary appends each exchange; the bridge spends the
 * allowance before each exchange the Captain's side starts.
 */
export interface OpenPlayerCall {
    /**
     * The call's stable identity: the logical operation it continues where
     * Boss's answer re-enters the step, else a fresh UUID. Any logical
     * operation the call binds takes it as its `operationId`.
     */
    id: string;
    /**
     * The logical operation that keeps the call's baseline, set once the
     * acknowledged ledger shows an exchange's boundary bound to it
     * (call-continuation-1); a later exchange then continues that operation.
     */
    operationId?: string;
    /** This turn of Boss's exchanges of the call, in order (call-continuation-16). */
    readonly exchanges: PlayerCallExchange[];
    /** What is left of the allowance in this turn of Boss (call-continuation-12). */
    allowance: number;
    /**
     * The count of the call's exchanges started, across turns of Boss and
     * restarts (call-continuation-16); those not in `exchanges` belong to an
     * earlier turn and a reading counts them among those it leaves out.
     */
    started: number;
    /**
     * Where earlier exchanges are not kept: the step's instruction as the
     * player received it and the account the call kept (call-continuation-8).
     */
    earlier?: {
        readonly instruction: string;
        readonly account?: string;
    };
}
/**
 * call-continuation-16: how an exchange that delivered no output to the
 * machine settled, as its journal result records it.
 */
type PlayerExchangeSettlement = 'not-yet' | 'none-can-fit' | 'empty' | 'contradicted' | 'failed' | 'aborted' | 'held';
/** call-continuation-12: exchanges the Captain's side may start in a turn. */
export declare const PLAYER_CALL_ALLOWANCE = 2;
/** call-continuation-6: the fixed request after an empty reply. */
export declare const PLAYER_GO_ON_REQUEST = "Go on with the step and reply with its result.";
/** call-continuation-6: the stated finding after a contradicted outcome. */
export declare function playerContradictionFinding(required: PlaybookSemanticContradiction['required'], observed: PlaybookSemanticContradiction['observed'], afterHead: string | undefined): string;
/** call-continuation-10: the Captain's own mark before a follow-up. */
export declare const CAPTAIN_FOLLOW_UP_MARK = "Captain \u27F6";
export declare function captainFollowUpBlock(text: string): string;
/**
 * Presentation selection for one traced direct-Captain call
 * (slc/link.md §Captain adjudication). `'visible'` (the default) is the
 * workflow form: the port receives `{ visibility: 'visible', resume: false }`
 * and the trace pair carries both members. `'hidden'` is the controller form
 * (DR-029): the port receives `{ visibility: 'hidden', resume: false }`
 * while the host's session-Captain wrapper owns the actual durable-conversation
 * resume selection, so the trace pair carries `visibility: 'hidden'` and no
 * `resume` member — the pinned token never enters runtime telemetry.
 */
export interface XStateCaptainCallOptions {
    visibility?: 'visible' | 'hidden';
}
export interface ScheduledStatus {
    message: string;
    data?: JsonValue;
}
/** Boss-facing identity for one FSM state whose invoked actor is `player`. */
export interface XStateRoleStateStatus {
    role: string;
    label: string;
}
/** Invocation-scoped lookup exposed only while composing a player prompt. */
export type XStatePromptIdentity = (roleId: string) => string;
export interface XStateBossEventFieldSpec {
    /** The judge supplies routing data; the runtime supplies exact Boss text. */
    source: 'judge' | 'text';
    /** Judge-authored fields are optional unless explicitly required. */
    required?: boolean;
    /** Optional closed set for a string-valued judge field. */
    values?: readonly string[];
}
export interface XStateBossEventSpec {
    type: string;
    fields?: Readonly<Record<string, XStateBossEventFieldSpec>>;
}
export declare const BOSS_REPLY_ERRORS: {
    readonly missingQuestion: "needsBossReply outcome missing 'question' field";
    readonly unregisteredState: (stateId: string) => string;
};
export declare const ABORTED_FAILURE_CAUSE: PlaybookFailureCause;
export declare function runtimeDefectCause(reason: string): PlaybookFailureCause;
export declare function playerFailureCause(input: {
    readonly roleId: string;
    readonly playerId?: string;
    readonly error: unknown;
}): PlaybookFailureCause;
/**
 * DR-063 §1: the cause of an unresolved governed settlement. A reconciled
 * mismatch supplies its own receipt-read cause; the reasons a runtime owns map
 * to adjudication, abort, and runtime-defect codes. Exported so linked
 * machinery of an artifact's own decides the same reasons.
 */
export declare function governedSettlementCause(reason: string, error: unknown, aborted: boolean, supplied: PlaybookFailureCause | undefined): PlaybookFailureCause;
/**
 * DR-063 §2: the causes decided for thrown values that cannot carry the
 * marker — a string, a frozen error — and for the record a machine keeps in
 * place of the thrown value, kept by identity for as long as the failure
 * stands, so every surface that reads the FSM's own `lastError` publishes the
 * cause decided for exactly that failure, whatever turn reads it. A value
 * that carries the marker answers from it; the map is bounded, since only
 * values that lack the marker need an entry.
 */
export interface PlaybookFailureCauseRetention {
    retain(error: unknown, cause: PlaybookFailureCause): void;
    causeOf(error: unknown): PlaybookFailureCause | undefined;
}
export declare function createFailureCauseRetention(): PlaybookFailureCauseRetention;
interface XStateRepositoryOperationSettlement<T> {
    readonly status: 'fulfilled';
    readonly value: T;
}
interface XStateRepositoryOperationRejection {
    readonly status: 'rejected';
    readonly reason: unknown;
}
interface XStateRepositoryExclusiveCompletion<T> {
    readonly boundary: PlaybookEffectBoundary;
    readonly operation: XStateRepositoryOperationSettlement<T> | XStateRepositoryOperationRejection;
    readonly receipt: PlaybookRepositoryReceipt;
    /** Physical receipt for an ordinary call; cumulative receipt for a chain. */
    readonly outcomeReceipt: PlaybookRepositoryReceipt;
    /** What the host's repository check found at this exchange's end (DR-115). */
    readonly check?: 'passed' | 'failed';
}
interface XStateDeferredBinding {
    readonly operationId: string;
    readonly pendingQuestion?: PlaybookPendingBossQuestion;
    readonly playerContinuation: JsonValue;
}
interface XStateRepositoryCompletionEvidence {
    readonly finalText?: string;
    readonly semanticCandidate?: JsonValue;
    readonly deferred?: XStateDeferredBinding;
    readonly unresolved?: true;
}
interface XStateRepositoryExclusiveResult<T> {
    readonly operation: XStateRepositoryOperationSettlement<T> | XStateRepositoryOperationRejection;
    readonly receipt: PlaybookRepositoryReceipt;
    readonly check?: 'passed' | 'failed';
    readonly effectLedger: PlaybookEffectLedger;
    readonly deferredStatus?: 'bound' | 'unresolved';
}
interface XStateRepositoryDeferredContinuationResult<T> {
    readonly status: 'continued';
    readonly operation: XStateRepositoryOperationSettlement<T> | XStateRepositoryOperationRejection;
    readonly receipt: PlaybookRepositoryReceipt;
    readonly logicalReceipt?: PlaybookRepositoryReceipt;
    readonly check?: 'passed' | 'failed';
    readonly effectLedger: PlaybookEffectLedger;
    readonly deferredStatus?: 'bound' | 'unresolved';
}
interface XStateRepositoryDeferredCheckpointMismatch {
    readonly status: 'checkpoint-mismatch' | 'ineligible';
    readonly effectLedger: PlaybookEffectLedger;
}
interface XStateRepositoryDeferredParked {
    readonly status: 'parked';
    readonly effectLedger: PlaybookEffectLedger;
}
interface XStateRepositoryDeferredRestoreResult {
    readonly status: 'restored' | 'checkpoint-mismatch' | 'ineligible';
    readonly effectLedger: PlaybookEffectLedger;
}
type XStateEffectBoundarySeed = Omit<PlaybookEffectBoundaryStart, 'playbookId' | 'canonicalWorktree' | 'baseline' | 'cohortId'>;
/** One member's completion inside a repository cohort (DR-067 §1). */
type XStateRepositoryCohortCompletion<T> = XStateRepositoryExclusiveCompletion<T> & {
    readonly roleId: string;
};
interface XStateRepositoryCohortResult<T> {
    readonly baseline: PlaybookRepositoryReceipt['baseline'];
    readonly invocationId: string;
    readonly operations: Readonly<Record<string, XStateRepositoryOperationSettlement<T> | XStateRepositoryOperationRejection>>;
    readonly receipts: Readonly<Record<string, PlaybookRepositoryReceipt>>;
    readonly check?: 'passed' | 'failed';
    readonly effectLedger: PlaybookEffectLedger;
}
export interface XStateRepositoryCapability {
    prepareEntry?: import('@sublang/playbook/host-capabilities').WorktreeRepositoryCapability['prepareEntry'];
    observe?(): Promise<PlaybookRepositoryReceipt['baseline']>;
    acquire?(options: {
        readonly signal: AbortSignal;
    }): Promise<{
        assertOwner(): Promise<void>;
        release(): Promise<void>;
    }>;
    runExclusive<T>(options: {
        readonly signal: AbortSignal;
        readonly effectBoundary: XStateEffectBoundarySeed;
        readonly operation: (context: {
            readonly baseline: PlaybookRepositoryReceipt['baseline'];
            readonly identity: unknown;
        }) => Promise<T>;
        readonly completeEffectBoundary: (completion: XStateRepositoryExclusiveCompletion<T>) => XStateRepositoryCompletionEvidence | Promise<XStateRepositoryCompletionEvidence>;
    }): Promise<XStateRepositoryExclusiveResult<T>>;
    runDeferred<T>(options: {
        readonly mode: 'continue';
        readonly signal: AbortSignal;
        readonly operationId: string;
        readonly effectBoundary: XStateEffectBoundarySeed;
        readonly operation: (context: {
            readonly baseline: PlaybookRepositoryReceipt['baseline'];
            readonly identity: unknown;
            readonly playerContinuation: JsonValue;
        }) => Promise<T>;
        readonly completeEffectBoundary: (completion: XStateRepositoryExclusiveCompletion<T>) => XStateRepositoryCompletionEvidence | Promise<XStateRepositoryCompletionEvidence>;
    }): Promise<XStateRepositoryDeferredContinuationResult<T> | XStateRepositoryDeferredCheckpointMismatch>;
    runDeferred(options: {
        readonly mode: 'park' | 'restore';
        readonly signal: AbortSignal;
        readonly operationId: string;
    }): Promise<XStateRepositoryDeferredParked | XStateRepositoryDeferredRestoreResult>;
    /**
     * DR-067 §1 / PBRT-73: one repository claim over the working leaves of a
     * parallel state entered together — every member an `unchanged` boundary
     * of one cohort, the operations run concurrently under that claim, and
     * one completion callback per member. Required for an artifact that
     * declares a parallel state.
     */
    runCohort?<T>(options: {
        readonly signal: AbortSignal;
        readonly invocationId: string;
        readonly roleIds: readonly string[];
        readonly dispositionsByRole: Readonly<Record<string, readonly ['unchanged']>>;
        readonly effectBoundaries: Readonly<Record<string, XStateEffectBoundarySeed>>;
        readonly operations: Readonly<Record<string, (context: {
            readonly baseline: PlaybookRepositoryReceipt['baseline'];
            readonly identity: unknown;
            readonly invocationId: string;
            readonly roleId: string;
        }) => Promise<T>>>;
        readonly completeEffectBoundary: (completion: XStateRepositoryCohortCompletion<T>) => XStateRepositoryCompletionEvidence | Promise<XStateRepositoryCompletionEvidence>;
    }): Promise<XStateRepositoryCohortResult<T>>;
}
type PreparePlayerEntry = (entry: {
    readonly sourceStateId: string;
    readonly signal: AbortSignal;
}) => Promise<void>;
/**
 * call-continuation-18: the fixed instruction every player prompt carries on
 * the line after its role line.
 */
export declare const PLAYER_FINISH_INSTRUCTION: string;
/** The runtime ABI this engine implements (DR-022). */
export declare const RUNTIME_ABI = 1;
/** The linked-artifact schema versions this engine accepts (DR-022). */
export declare const SUPPORTED_ARTIFACT_SCHEMAS: readonly number[];
/** A linked artifact's declared link-time compatibility values (DR-022). */
export interface XStatePlaybookRuntimeCompat {
    /** The artifact schema version the linker emitted. */
    artifactSchema: number;
    /** The engine ABI the artifact was linked against. */
    runtimeAbi: number;
}
/** Authority for one schema-3 delegated-player outcome payload field. */
export type XStateOutcomeFieldAuthority = 'presentation' | 'semantic' | 'effect' | 'runtime';
/** Repository disposition required by one schema-3 outcome arm. */
export type XStateRepositoryDisposition = 'unchanged' | 'one-descendant-commit' | 'deferred';
/** Closed authority and repository contract for one governed outcome. */
export interface XStateGovernedOutcomeSpec {
    readonly fields: Readonly<Record<string, XStateOutcomeFieldAuthority>>;
    readonly repositoryDisposition: XStateRepositoryDisposition;
    readonly runtimeFieldSources?: PlaybookSemanticOutcomeSpec['runtimeFieldSources'];
}
/**
 * Schema-3 authority metadata, keyed first by player state and then by its
 * declared outcome. A roleless artifact supplies an explicitly empty
 * `governedPlayerStates` object.
 */
export interface XStateOutcomeAuthoritySpec {
    readonly governedPlayerStates: Readonly<Record<string, Readonly<Record<string, XStateGovernedOutcomeSpec>>>>;
}
/**
 * Schema-3 factory input composed by a registry from persisted configured
 * options and live current-host capabilities. The engine snapshots only the
 * first member and never places the second in machine input or persistence.
 */
export interface XStatePlaybookRuntimeConstruction<ConfiguredOptions, HostCapabilities extends object> {
    readonly configuredOptions: ConfiguredOptions;
    readonly hostCapabilities: HostCapabilities & {
        readonly repository: XStateRepositoryCapability;
        readonly effectLedger: PlaybookEffectLedgerCapability;
        readonly preparePlayerEntry?: PreparePlayerEntry;
    };
}
export type XStatePlaybookRuntimeFactoryOptions<ConfiguredOptions, HostCapabilities extends object> = XStatePlaybookRuntimeConstruction<ConfiguredOptions, HostCapabilities>;
/** Shared XState factory with its captured, validated artifact compatibility. */
export type XStatePlaybookRuntimeFactory<Options = unknown, ArtifactSchema extends 3 = 3> = PlaybookRuntimeFactory<Options> & {
    readonly compat: Readonly<{
        readonly artifactSchema: ArtifactSchema;
        readonly runtimeAbi: typeof RUNTIME_ABI;
    }>;
};
/**
 * One direct-Captain actor invocation handed to a spec's `captainStrategy`
 * (slc/link.md §Captain adjudication, controller form). The engine owns
 * signal combination, emission draining, trace pairing, the shared
 * Captain/judge lane, and control-plane latching; the strategy owns the
 * playbook-specific call pipeline — e.g. the controller's hidden decision
 * call, `{ action, … }` control-JSON validation with its single corrective
 * re-ask, and controller-port submission.
 */
export interface XStateCaptainStrategyRun<TOptions> {
    input: PlaybookCaptainInput;
    /** The prompt composed by the spec's Captain composer for `input`. */
    prompt: string;
    /** Combined invocation-lifetime + active-boundary abort signal. */
    signal: AbortSignal;
    /** The immutable validated runtime options. */
    options: TOptions;
    /** The bound immutable playbook session identity. */
    session: PlaybookSession;
    /**
     * One traced Captain call through the shared serialized lane; every call —
     * initial or corrective — emits its own paired `captain.call.started` /
     * `captain.call.finished` boundary. Throws the boundary's authoritative
     * failure for non-`ok` and empty-`ok` results exactly as the default
     * pipeline does.
     */
    callCaptain(prompt: string, callOptions?: XStateCaptainCallOptions): Promise<CaptainResult>;
    /**
     * DR-028: true when `error` is the boundary's re-askable empty-`ok`
     * marker; the strategy may re-issue the same composed call exactly once.
     */
    isEmptyOkRetry(error: unknown): boolean;
    /**
     * Mark `error` as a recoverable FSM-result failure: it travels the invoked
     * actor's XState `onError` path without being latched as a control-plane
     * error, so the machine's authored recovery arms can route it.
     */
    recoverableFailure<E extends Error>(error: E): E;
}
export type XStateCaptainStrategy<TOptions> = (run: XStateCaptainStrategyRun<TOptions>) => Promise<PlaybookActorOutput>;
interface XStatePlaybookRuntimeSpecBase<TOptions> {
    /** Diagnostic label used in internal invariant errors. Default 'playbook'. */
    label?: string;
    /** Validate and JSON-snapshot the caller's per-run options. */
    snapshotOptions: (value: unknown) => TOptions;
    /** Derive the FSM machine input from validated options. Default: identity. */
    machineInput?: (options: TOptions, session: PlaybookSession) => unknown;
    /**
     * Deterministic textual entry event (slc/link.md §Boss-event mapping):
     * where the ready or reconstructed terminal machine accepts exactly one
     * ordinary textual entry event, send it without a judge call, carrying the
     * exact Boss text in `textField`. Absent: every non-empty turn classifies.
     */
    entryEvent?: {
        type: string;
        textField: string;
        /** @deprecated Step checkpoints now carry the accepted input directly. */
        contextField?: string;
    };
    /** Private text entry declared by the FSM for a freshly called child. */
    nestedEntryEvent?: {
        type: string;
        textField: string;
    };
    /**
     * Exact flat Boss-event contracts whose non-text fields the judge may
     * select. `entryEvent` and scalar `BOSS_REPLY` contracts are supplied by
     * the factory; linkers emit entries here for additional typed events such
     * as `BOSS_INTERRUPT` when their erased payload cannot be recovered from
     * the XState machine alone.
     */
    bossEvents?: readonly XStateBossEventSpec[];
    /** Boss-input classifier override; default: generic parked-state classifier. Receives the bound validated options last so a fully deterministic controller mapping can consult host-supplied option members (slc/link.md §Boss-event mapping). */
    classifyBossText?: (text: string, ports: PlaybookPorts, signal: AbortSignal, snapshotOrState: unknown, boundary?: RuntimeBoundaryCalls, options?: TOptions) => Promise<EventObject | undefined>;
    /**
     * Direct-Captain actor strategy override (slc/link.md §Captain
     * adjudication, controller form): replaces the default visible-call +
     * hidden-judge pipeline for every `captain` state of this machine. The
     * engine still composes the prompt, combines signals, traces each call as
     * its own pair, and latches control-plane errors; failures the strategy
     * marks with `recoverableFailure` travel the actor's `onError` path as
     * recoverable FSM-result failures instead.
     */
    captainStrategy?: XStateCaptainStrategy<TOptions>;
    /** Status line emitted after classification; metadata defaults to the event type. */
    classificationStatus?: (event: EventObject) => string | undefined;
    /** Complete FSM-derived Boss-facing metadata for every `player` state. */
    roleStates?: Readonly<Record<string, XStateRoleStateStatus>>;
    /** Compose the player prompt. Default: continuation blocks + `<field>` placeholder substitution. */
    composePlayerPrompt?: (input: PlaybookPlayerInput, promptIdentity: XStatePromptIdentity, resuming?: boolean) => string;
    /** Compose the direct-Captain prompt. Default: continuation blocks + placeholder substitution with deterministic JSON rendering. */
    composeCaptainPrompt?: (input: PlaybookCaptainInput) => string;
    /** Linker-known exceptions to the default kebab-token → camel-field mapping. */
    placeholderFields?: Readonly<Record<string, string>>;
    /** Adjudicator prompt for delegated players. Default: generic guard menu. */
    buildJudgePrompt?: (input: PlaybookPlayerInput, finalText: string) => string;
    /** Required-payload-field extraction from a `result` description. Default: bilingual `Output shall include` clause scan. */
    extractRequiredFields?: (description: string) => string[];
    /** Required fields carried verbatim from the player's finalText instead of judge JSON. Default: none. */
    verbatimPayloadFields?: ReadonlySet<string>;
    /**
     * DR-029 / PBRT-52: the runtime-authored ControlView context
     * projection — the exact FSM context members `describe()` may expose,
     * in the order the view lists them. Only this artifact knows which of
     * its context members are safe and relevant for a controller prompt, so
     * the engine exports what is named here and nothing else: a member the
     * artifact has not named stays private, and a member added to the FSM
     * later stays private until someone names it. Absent or empty: the view
     * carries no context at all. `pendingBossQuestion` and `lastError` are
     * surfaced first-class by the view and shall not be named here.
     */
    controlContextFields?: readonly string[];
    /** Root final states whose terminal outcome leaves unfinished work. Default: none. */
    unfinishedFinalStateIds?: ReadonlySet<string>;
    /** States that may suspend for a Boss reply. Default: targets of the FSM's `awaitBossReply` BOSS_REPLY transitions. */
    resumableStateIds?: ReadonlySet<string>;
    /** Human status lines for a root transition. Default: guard, declared-player, question, and failure lines. */
    statusesForState?: (state: PlaybookState, context: Record<string, unknown>, event: unknown) => readonly ScheduledStatus[];
    /** Detached JSON-safe transition-event descriptor. Default: `type` + `transitionEventFields` strings + validated output + normalized error. */
    normalizeTransitionEvent?: (event: unknown) => JsonValue | undefined;
    /** String payload fields the default transition-event descriptor copies. */
    transitionEventFields?: readonly string[];
    /** Working directory for `script` actors. Default: the validated options' string `cwd`, else the process working directory. */
    scriptCwd?: (options: TOptions) => string | undefined;
}
export interface XStatePlaybookRuntimeSpec<TOptions> extends XStatePlaybookRuntimeSpecBase<TOptions> {
    compat: XStatePlaybookRuntimeCompat & {
        artifactSchema: 3;
    };
    outcomeAuthority: XStateOutcomeAuthoritySpec;
}
/** Schema-3 shared-engine spec with required exact outcome authority metadata. */
export type XStatePlaybookRuntimeSpecV3<TOptions> = XStatePlaybookRuntimeSpec<TOptions>;
/** Strip a single Markdown code fence that wraps the whole string. */
export declare function stripCodeFence(text: string): string;
export declare function extractJsonValue(text: string, start: number, repair: boolean): string | undefined;
export declare function parseJudgeJson(raw: string): unknown;
export declare function normalizeErrorCompact(err: unknown): Omit<NormalizedError, 'stack'> | undefined;
export declare function normalizeErrorFull(err: unknown): NormalizedError | undefined;
/** Read the FSM context's single pending Boss question, when well-formed. */
export declare function pendingBossQuestionFromContext(context: Record<string, unknown>): PlaybookPendingBossQuestionContext | undefined;
/** Add clarification context without repeating the question in a live conversation. */
export declare function composePlayerContinuation(input: Pick<PlaybookPlayerInput, 'pendingBossQuestion' | 'bossReply'>, body: string, resuming?: boolean): string;
/**
 * The block for one governed call, or `undefined` where the call is not
 * effect-authorized — a call whose declared outcomes carry no
 * `one-descendant-commit` disposition may commit nothing, so it is told
 * nothing.
 */
export declare function effectAuthorizedPreExistingBlock(effectBoundary: Pick<PlaybookEffectBoundaryStart, 'dispositions'>, baseline: PlaybookRepositoryReceipt['baseline'] | undefined, preparationAdmitted?: boolean): string | undefined;
/**
 * Default player-prompt composer (slc/link.md §Player prompt composition).
 * One callback-based pass substitutes each `<fieldName>` placeholder whose
 * typed input field is a string; replacement text is literal, and
 * placeholder-looking text inside a value is never re-substituted. The
 * continuation preamble and Q/A blocks precede the domain body on resume.
 */
export declare function defaultComposePlayerPrompt(input: PlaybookPlayerInput, placeholderFields?: Readonly<Record<string, string>>, resuming?: boolean): string;
/**
 * Default direct-Captain prompt composer (slc/link.md §Captain prompt
 * composition). Placeholder substitution is presence-based: string fields
 * substitute verbatim; JSON-safe arrays/objects render as deterministic JSON
 * with lexicographically sorted keys at every depth.
 */
export declare function defaultComposeCaptainPrompt(input: PlaybookCaptainInput, placeholderFields?: Readonly<Record<string, string>>): string;
/**
 * Default required-field extraction (slc/link.md §Captain adjudication).
 * Limited to the description's `Output shall include` / `输出应包含` clause;
 * recognizes both the bare backticked name and the annotated `name: <...>`
 * form.
 */
export declare function defaultExtractRequiredFields(description: string): string[];
/** Default delegated-player adjudicator prompt. */
export declare function defaultBuildJudgePrompt(input: PlaybookPlayerInput, finalText: string): string;
/**
 * Judge-facing rendering of one governed outcome (DR-040 §1). The artifact's
 * description is not altered: its meaning is carried through verbatim, while
 * its `Output shall include` clause — authored for the complete actor output
 * — is replaced by the reply contract `outcomeAuthority` gives the judge:
 * exactly `guard` plus the outcome's semantic-owned fields, each keeping the
 * placeholder or guidance the clause authors for it, and every
 * presentation-, effect-, or runtime-owned field named as runtime-supplied
 * so the judge omits it. Rendering the clause verbatim asked the judge for
 * `question`, `planningResult`, or `evaluatedRevision`, which the reconciler
 * rejects as a structural error, spending the single correction on a
 * self-inflicted defect. Exported so linked machinery of an artifact's own
 * renders the identical contract instead of restating it.
 */
export declare function renderGovernedOutcomeContract(guard: string, description: string, outcome: XStateGovernedOutcomeSpec | undefined, shapes?: Readonly<Record<string, PlaybookSemanticValueShape>>): string[];
/** One exchange of a player step's call: the message sent and its reply. */
export interface PlayerCallExchange {
    readonly message: string;
    readonly reply: string;
}
/**
 * call-continuation-8: the further evidence a governed reading is given
 * beside the player output and the declared outcomes.
 */
export interface GovernedReadingEvidence {
    /** Every exchange of this call so far, in order; the last one's reply is the output read. */
    readonly exchanges: readonly PlayerCallExchange[];
    readonly bossExchanges: readonly PlaybookBossExchange[];
    readonly finding: {
        readonly commits: readonly string[] | 'not determined';
        readonly uncommitted: 'yes' | 'no' | 'not determined';
        readonly mayChange: boolean;
    };
    readonly backgroundTasks?: readonly PlayerBackgroundTask[];
    readonly followUpsLeft: number;
    /**
     * The call's exchanges of an earlier turn of Boss that `exchanges` does not
     * keep, with the step's instruction and the account the call kept
     * (call-continuation-8, -16).
     */
    readonly earlier?: {
        readonly count: number;
        readonly instruction: string;
        readonly account?: string;
    };
}
/** call-continuation-9: the instruction every follow-up is written under. */
export declare const PLAYER_FOLLOW_UP_INSTRUCTION: readonly string[];
/**
 * call-continuation-10: what a new session is told the call has already
 * done, in fixed words, from the receipt in force.
 */
export declare function playerReceiptAccount(exchanges: number, made: readonly string[] | {
    readonly from: string;
    readonly to: string;
}, uncommitted: boolean): string;
export interface PlayerAdjudicationSpec {
    buildJudgePrompt?: (input: PlaybookPlayerInput, finalText: string) => string;
    extractRequiredFields?: (description: string) => string[];
    verbatimPayloadFields?: ReadonlySet<string>;
}
/**
 * LLM-judge adjudicator for delegated players. Coerces the player's
 * finalText into one of the state's declared guards, extracts every required
 * payload field from the judge reply, and fails loudly (throws) on a missing
 * JSON object, an undeclared guard, or a missing required field. Fields in
 * `verbatimPayloadFields` carry `finalText.trim()` rather than round-tripping
 * long-form prose through judge JSON.
 */
export declare function adjudicatePlayerOutput(spec: PlayerAdjudicationSpec, input: PlaybookPlayerInput, finalText: string, ports: PlaybookPorts, signal: AbortSignal, boundary?: RuntimeBoundaryCalls): Promise<PlaybookActorOutput>;
interface PlayerBridgeSpec {
    resolveRoleId: (input: PlaybookPlayerInput) => string;
    validateInput?: (input: PlaybookPlayerInput) => void;
    composePlayerPrompt: (input: PlaybookPlayerInput) => string;
    adjudication: PlayerAdjudicationSpec;
    resumableStateIds: ReadonlySet<string>;
    /**
     * Whether the exchange that ended with this result may be followed by a
     * further exchange of the same call (call-continuation-2).
     */
    allowsFurtherExchange?: (result: PlayerResult, call: OpenPlayerCall) => boolean;
    run?: (input: PlaybookPlayerInput, signal: AbortSignal, execute: () => Promise<PlaybookActorOutput>) => Promise<PlaybookActorOutput>;
}
export declare function createPlayerBridge(spec: PlayerBridgeSpec, ports: PlaybookPorts, getActiveSignal?: () => AbortSignal | undefined, boundary?: RuntimeBoundaryCalls, onControlPlaneError?: (error: unknown) => void): PromiseActorLogic<PlaybookActorOutput, PlaybookPlayerInput>;
/**
 * Default direct-Captain adjudicator prompt (DR-025). The single statement of
 * the `{ guard, …structuralPayloadFields }` reply contract, shared with the
 * compiled default Captain artifact so the wording cannot drift. Each declared
 * key keeps its description verbatim and gains the exact reply it takes
 * (DR-089): `guard` plus the structural fields its `Output shall include`
 * clause names, each with its authored placeholder, while the visible
 * `question` and `response` fields are named as runtime-supplied. A
 * `correction` restates a structurally invalid first reply and its
 * validation error for the one corrective adjudication.
 */
export declare function defaultBuildCaptainJudgePrompt(input: {
    readonly stateId: string;
    readonly sourceItem: string;
    readonly result: Readonly<Record<string, string>>;
}, finalText: string, correction?: {
    readonly reply: string;
    readonly error: string;
}): string;
/**
 * Targets of the FSM's `awaitBossReply` BOSS_REPLY transitions, plus — for
 * the parallel shape gears2fsm compiles (DR-067) — the targets of each
 * region wait leaf's branch-local BOSS_REPLY arms, resolved to state ids.
 */
export declare function resumableStateIdsFromMachine(machine: AnyStateMachine): ReadonlySet<string>;
/**
 * Source state descriptions by state key, node id, and `meta.playbook`
 * state id, read from `machine.config`. Control actions are labeled from
 * these descriptions (DR-029); a state without one has no entry.
 */
export declare function stateDescriptionsFromMachine(machine: AnyStateMachine): ReadonlyMap<string, string>;
/**
 * DR-048: each root final state's declared terminal kind, read from
 * `meta.playbook.terminal` in `machine.config`. The kind is compiled
 * metadata — the compiler derives it from the Source's own outcome wording,
 * exactly as it derives the state's description — so a caller learns whether
 * a completed child succeeded from the machine it reached, never from the
 * child's output fields or an agent's prose.
 *
 * A machine whose final states declare no kind yields an empty map and keeps
 * the pre-DR-048 delivery. A `terminal` on a non-final state, or a value
 * other than `success` or `failure`, is a malformed artifact and throws.
 */
export declare function terminalOutcomesFromMachine(machine: AnyStateMachine, label?: string): ReadonlyMap<string, 'success' | 'failure'>;
/**
 * DR-089: the JSON value shape the compiled machine admits for each
 * semantic-owned field of each governed outcome, keyed by state id and then
 * by outcome. A field, outcome, or state the probe reveals no shape for is
 * left out (DR-091). Exported so linked machinery of an artifact's own reads
 * the same contract the shared factory enforces.
 */
export declare function inferSemanticValueShapes(machine: AnyStateMachine, authority: XStateOutcomeAuthoritySpec): ReadonlyMap<string, PlaybookSemanticValueShapes>;
/**
 * Build a `PlaybookRuntimeFactory` that interprets the given FSM artifact
 * under the slc/link.md contract. The factory provides every actor kind the
 * machine declares — `player`, `script`, `captain`, and nested `playbook`
 * (literal and dynamic) — and implements the full runtime lifecycle including
 * the optional parked-session snapshot capability (DR-031 §7) and the retained-
 * snapshot adoption capability (DR-038).
 *
 * Scope: flat single-region machines — every root state's
 * `meta.playbook.stateId` equal to its state key, so each snapshot exposes
 * exactly one playbook state id — plus the parallel profile of DR-067: root
 * `type: 'parallel'` states of the shape gears2fsm compiles, whose regions
 * run as one all-`unchanged` repository cohort with keyed pending questions.
 * A machine declaring a parallel state omits `adopt`.
 */
export declare function createXStatePlaybookRuntime<TOptions, THostCapabilities extends object>(machine: AnyStateMachine, spec: XStatePlaybookRuntimeSpecV3<TOptions>): XStatePlaybookRuntimeFactory<XStatePlaybookRuntimeConstruction<TOptions, THostCapabilities>, 3>;
export {};
