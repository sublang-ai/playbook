import type { AnyStateMachine, EventObject, PromiseActorLogic } from 'xstate';
import { type PlaybookNoOutcomeEvidence } from './recovery-checkpoint.js';
import { type PlaybookSemanticReconciliation, type PlaybookSemanticValueShape, type PlaybookSemanticValueShapes } from './xstate-runtime.js';
import type { CaptainResult, JsonValue, PlaybookBossExchange, NormalizedError, PlaybookFailureCause, PlaybookPorts, PlaybookRuntimeFactory, PlaybookSession, PlaybookState, PlayerBackgroundTask, PlayerResult } from './runtime.js';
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
    /**
     * The text of each placeholder `command` carries, by its name: the runtime
     * puts each in as one single-quoted literal, and refuses a step that carries
     * no such record (playbook-runtime-118).
     */
    values: Readonly<Record<string, string | undefined>>;
    result: Readonly<Record<string, string>>;
    /**
     * Return the command's complete standard output as `stdout` beside `guard`
     * and `exitStatus`, or reject the step (playbook-runtime-116).
     */
    keepStdout?: true;
}
/** Adjudicated actor output: the selected guard plus payload fields. */
export type PlaybookActorOutput = Record<string, unknown> & {
    guard: string;
};
export type JudgePurpose = 'boss-input-classification' | 'player-output-adjudication' | 'captain-output-adjudication';
/**
 * Traced runtime boundary used by the provided actors, implemented by the
 * factory's runtime.
 */
export interface RuntimeBoundaryCalls {
    /**
     * call-continuation-15 / -16: the call this player invocation runs — the
     * open call a retry continues, with the follow-up its next exchange
     * carries, or the call a Boss answer continues, or a fresh one.
     */
    openCall(input: PlaybookPlayerInput): {
        readonly call: OpenPlayerCall;
        readonly followUp?: string;
        /** call-continuation-11: Boss's words in place of the follow-up. */
        readonly bossWords?: string;
        readonly automatic?: boolean;
        /** call-continuation-10: the parked exchange returned no reply. */
        readonly replyLost?: boolean;
    };
    /**
     * call-continuation-16: run the call's next exchange. The exchange is
     * counted and its start saved, with the position it starts from and the
     * allowance it spends, before the player is called; a failed save calls no
     * player.
     */
    callPlayer(input: PlaybookPlayerInput, roleId: string, prompt: string, signal: AbortSignal, exchange: {
        readonly call: OpenPlayerCall;
        /** Whether the Captain's side starts this exchange by itself. */
        readonly allowance: boolean;
        /** What a later exchange carries in place of the step's prompt. */
        readonly followUp?: string;
        /** call-continuation-11: Boss's words in place of a follow-up. */
        readonly bossWords?: string;
        /**
         * call-continuation-10: the call's exchange before this one ended in
         * error or aborted and returned no reply, so this one gives the step's
         * prompt again whichever session it runs on.
         */
        readonly replyLost?: boolean;
        /**
         * external-steps-1: the invocation's own signal, without the boundary
         * that started it, which a step held pending follows alone.
         */
        readonly stepSignal?: AbortSignal;
    }): Promise<PlayerResult>;
    /**
     * call-continuation-5: judge the reply the call's last exchange returned:
     * the declared outcome it is, or the reading that it is none. A judging
     * that fails rejects with its cause attached.
     */
    judgeReply(input: PlaybookPlayerInput, call: OpenPlayerCall, result: PlayerResult, signal: AbortSignal): Promise<PlaybookSemanticReconciliation>;
    /** call-continuation-16: record an exchange that delivered no output. */
    settleExchange(call: OpenPlayerCall, settlement: PlayerExchangeSettlement, account?: string): Promise<void>;
    /**
     * DR-063 §2: decorate the failure the bridge builds for a non-`ok` result
     * with the cause the boundary decided at the call itself, where the role,
     * the resolved player, and the reported error are known.
     */
    markPlayerResultFailure(error: Error, result: PlayerResult): Error;
    /**
     * call-continuation-7: build the failure of a call that stops with no
     * outcome, its `no-outcome` cause attached and retained.
     */
    markNoOutcome(evidence: PlaybookNoOutcomeEvidence): Error;
    callJudge(purpose: JudgePurpose, stateId: string | undefined, prompt: string, signal: AbortSignal): Promise<string>;
    callCaptain?(input: PlaybookCaptainInput, prompt: string, signal: AbortSignal, callOptions?: XStateCaptainCallOptions): Promise<CaptainResult>;
}
/**
 * call-continuation-1: one step's open call of a player, owned by one bridge
 * invocation. The boundary appends each exchange; the bridge spends the
 * allowance before each exchange the Captain's side starts.
 */
export interface OpenPlayerCall {
    /**
     * The call's stable identity: the call Boss's answer or a retry continues,
     * else a fresh UUID.
     */
    id: string;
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
type PlayerExchangeSettlement = 'not-yet' | 'none-can-fit' | 'empty' | 'failed' | 'aborted';
/** call-continuation-12: exchanges the Captain's side may start in a turn. */
export declare const PLAYER_CALL_ALLOWANCE = 2;
/** call-continuation-6: the fixed request after an empty reply. */
export declare const PLAYER_GO_ON_REQUEST = "Go on with the step and reply with its result.";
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
 * DR-063 §1: the cause of a reply that could not be judged: adjudication,
 * abort, or a runtime defect. Exported so linked machinery of an artifact's
 * own decides the same reasons.
 */
export declare function governedSettlementCause(reason: string, error: unknown, aborted: boolean): PlaybookFailureCause;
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
/** Who supplies one payload field of a delegated-player outcome. */
export type XStateOutcomeFieldAuthority = 'presentation' | 'semantic';
/** Closed field authority of one governed outcome. */
export interface XStateGovernedOutcomeSpec {
    readonly fields: Readonly<Record<string, XStateOutcomeFieldAuthority>>;
}
/**
 * The outcome declaration, keyed first by player state and then by its
 * declared outcome. A roleless artifact supplies an explicitly empty
 * `governedPlayerStates` object.
 */
export interface XStateOutcomeAuthoritySpec {
    readonly governedPlayerStates: Readonly<Record<string, Readonly<Record<string, XStateGovernedOutcomeSpec>>>>;
}
/** Shared XState factory with its captured, validated artifact compatibility. */
export type XStatePlaybookRuntimeFactory<Options = unknown, ArtifactSchema extends 4 = 4> = PlaybookRuntimeFactory<Options> & {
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
}
export interface XStatePlaybookRuntimeSpec<TOptions> extends XStatePlaybookRuntimeSpecBase<TOptions> {
    compat: XStatePlaybookRuntimeCompat & {
        artifactSchema: 4;
    };
    outcomeAuthority: XStateOutcomeAuthoritySpec;
}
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
/**
 * Judge-facing rendering of one governed outcome (DR-040 §1). The artifact's
 * description is not altered: its meaning is carried through verbatim, while
 * its `Output shall include` clause — authored for the complete actor output
 * — is replaced by the reply contract `outcomeAuthority` gives the judge:
 * exactly `guard` plus the outcome's semantic-owned fields, each keeping the
 * placeholder or guidance the clause authors for it, and every
 * presentation-owned field named as runtime-supplied so the judge omits it.
 * Rendering the clause verbatim asked the judge for `question` or
 * `planningResult`, which the reconciler rejects as a structural error,
 * spending the single correction on a self-inflicted defect. Exported so linked machinery of an artifact's own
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
    readonly backgroundTasks?: readonly PlayerBackgroundTask[];
    readonly followUpsLeft: number;
    /**
     * The call's exchanges that `exchanges` does not keep, of an earlier turn of
     * Boss or before a restart, with the step's instruction and the account the call kept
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
interface PlayerBridgeSpec {
    resolveRoleId: (input: PlaybookPlayerInput) => string;
    validateInput?: (input: PlaybookPlayerInput) => void;
    composePlayerPrompt: (input: PlaybookPlayerInput) => string;
    run?: (input: PlaybookPlayerInput, signal: AbortSignal, execute: (signal: AbortSignal) => Promise<PlaybookActorOutput>) => Promise<PlaybookActorOutput>;
}
export declare function createPlayerBridge(spec: PlayerBridgeSpec, boundary: RuntimeBoundaryCalls, getActiveSignal?: () => AbortSignal | undefined, onControlPlaneError?: (error: unknown) => void): PromiseActorLogic<PlaybookActorOutput, PlaybookPlayerInput>;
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
 * `type: 'parallel'` states of the shape gears2fsm compiles, with keyed
 * pending questions.
 * A machine declaring a parallel state omits `adopt`.
 */
export declare function createXStatePlaybookRuntime<TOptions>(machine: AnyStateMachine, spec: XStatePlaybookRuntimeSpec<TOptions>): XStatePlaybookRuntimeFactory<TOptions>;
export {};
