/**
 * One piece of work a player's turn left running when it ended, as the host's
 * agent runtime reported it (call-continuation-19). The runtime relays it to
 * the reading and decides nothing from it.
 */
export interface PlayerBackgroundTask {
    readonly kind: string;
    readonly description: string;
    readonly subagentType?: string;
}
export interface PlayerResult {
    /**
     * `deferred`, with no other member, asks the runtime to hold the step
     * pending for work done outside the host (DR-129 §1).
     */
    status: 'ok' | 'aborted' | 'error' | 'deferred';
    resumeToken?: string;
    finalText?: string;
    error?: string;
    /** Present, and nonempty, only where the agent runtime reported any. */
    backgroundTasks?: readonly PlayerBackgroundTask[];
}
export interface PlayerCallOptions {
    resume: string | false;
    /** This fresh selection recovers a logical call with a prior exchange. */
    continuedCall?: true;
}
export interface PlayerSessionStore {
    select(roleId: string): string | false;
    update(roleId: string, resumeToken?: string): void;
    snapshot(): Readonly<Record<string, string>>;
    restore(tokens: Readonly<Record<string, string>>): void;
}
export interface PlaybookRoleBinding {
    readonly playerId: string;
    readonly promptIdentity: string;
    /** Absent for a known model. With 'none', promptIdentity is the role id. */
    readonly promptModelScope?: 'fresh' | 'none';
}
export interface CaptainCallOptions {
    visibility: 'visible' | 'hidden';
    resume: string | false;
    allowedTools?: readonly string[];
}
export interface CaptainResult {
    status: 'ok' | 'aborted' | 'error';
    finalText?: string;
    error?: string;
}
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
export declare const PLAYBOOK_FAILURE_CODES: readonly ["judge-failed", "no-outcome", "player-failed", "aborted", "child-failed", "runtime-defect"];
/**
 * What a player's last reply was when its call stopped or parked without an
 * outcome (call-continuation-7).
 */
export declare const PLAYBOOK_NO_OUTCOME_REPLIES: readonly ["empty", "not-yet", "none-can-fit"];
export type PlaybookNoOutcomeReply = (typeof PLAYBOOK_NO_OUTCOME_REPLIES)[number];
export type PlaybookFailureCode = (typeof PLAYBOOK_FAILURE_CODES)[number];
/** The bounded error record a failure cause may carry (DR-063 §1). */
export interface PlaybookFailureErrorEvidence {
    readonly name: string;
    readonly message: string;
}
/** The closed evidence object of one failure cause (DR-063 §1). */
export interface PlaybookFailureEvidence {
    readonly reason?: string;
    /** `no-outcome`: what the call's last reply was. */
    readonly reply?: PlaybookNoOutcomeReply;
    /** `no-outcome`: the reading's account of that reply, where it was read. */
    readonly account?: string;
    readonly error?: PlaybookFailureErrorEvidence;
    readonly errorCode?: string;
    readonly roleId?: string;
    readonly playerId?: string;
    readonly playbookId?: string;
    readonly cause?: PlaybookFailureCause;
}
/**
 * Why a parked workflow failed (DR-063 §1): one code from the closed list and
 * the closed evidence object that code names. Evidence never holds file content,
 * player prose, or an internal call or session identity.
 */
export interface PlaybookFailureCause {
    readonly code: PlaybookFailureCode;
    readonly evidence: PlaybookFailureEvidence;
}
/**
 * Validate, detach, and freeze one failure cause (DR-063 §1). The check is
 * closed per code: exactly the evidence members that code names, nothing else,
 * and a `child-failed` cause nests at most four deep. A value this rejects is
 * not a cause, so a caller omits it rather than publishing an invented one.
 */
export declare function assertPlaybookFailureCause(value: unknown): PlaybookFailureCause;
export interface NormalizedError {
    name: string;
    message: string;
    stack?: string;
    /** DR-063 §2: present exactly when the underlying error carried a valid one. */
    cause?: PlaybookFailureCause;
}
export type PlaybookStateValue = string | {
    readonly [key: string]: PlaybookStateValue;
};
export interface PlaybookState {
    value: PlaybookStateValue;
    activeStateIds: readonly string[];
    tags: readonly string[];
    status: 'active' | 'done' | 'error' | 'stopped';
    quiescent: boolean;
    stateId?: string;
}
export interface PlaybookPendingCall {
    callId: string;
    playbookId: string;
    childSessionId: string;
}
export interface PlaybookChildDelivery extends PlaybookPendingCall {
    readonly delivery: PlaybookDeliveryRecord;
}
export interface PlaybookSuspendedCall extends PlaybookPendingCall {
    stateId: string;
    text: string;
    turnId?: number;
}
export interface PlaybookCallRequest {
    callId: string;
    playbookId: string;
    text: string;
}
export interface PlaybookTerminalOutcome {
    stateId: string;
    kind: 'success' | 'failure';
    description?: string;
}
export type PlaybookCallResult = {
    status: 'ok';
    playbookId: string;
    childSessionId: string;
    state?: PlaybookState;
    output?: JsonValue;
    terminal?: PlaybookTerminalOutcome;
} | {
    status: 'aborted';
    playbookId: string;
    childSessionId?: string;
    state?: PlaybookState;
    error?: NormalizedError;
} | {
    status: 'error';
    playbookId: string;
    childSessionId?: string;
    state?: PlaybookState;
    error: NormalizedError;
};
export type PlaybookCallStart = {
    state: 'settled';
    result: PlaybookCallResult;
} | {
    state: 'suspended';
    childSessionId: string;
};
export type PlaybookRunResult = ({
    outcome: 'quiescent' | 'no-action';
    state: PlaybookState;
} | {
    outcome: 'failed' | 'aborted';
    state: PlaybookState;
    error?: NormalizedError;
} | {
    outcome: 'terminal';
    state: PlaybookState;
    stateDescription?: string;
    terminal?: PlaybookTerminalOutcome;
    output?: JsonValue;
} | {
    outcome: 'suspended';
    state: PlaybookState;
    pendingCall: PlaybookPendingCall;
} | {
    outcome: 'step';
    state: PlaybookState;
    steps: readonly PlaybookPendingStep[];
}) & {
    refusal?: PlaybookStepRefusal;
};
/**
 * Why a submission, an answer or Boss text changed nothing (DR-129 §3): the
 * result beside it is what the unchanged machine settles as.
 */
export interface PlaybookStepRefusal {
    readonly code: 'unknown-step' | 'blank-reply' | 'undeclared-outcome' | 'invalid-fields' | 'not-admitted' | 'guard-fault' | 'blank-answer' | 'unknown-question' | 'steps-pending';
    readonly detail: string;
    /** The pending step a refused submission named. */
    readonly stepId?: string;
}
/** One field of a pending step's outcome and where its value comes from (DR-129 §2). */
export interface PlaybookPendingStepField {
    readonly name: string;
    /** `reply`: the worker's reply text itself; `fields`: stated beside it. */
    readonly from: 'reply' | 'fields';
    /** The placeholder or guidance the outcome's description authors for it. */
    readonly guidance?: string;
}
/** One outcome a pending step declares, as the host's judge is offered it. */
export interface PlaybookPendingStepOutcome {
    readonly outcome: string;
    readonly meaning: string;
    readonly fields: readonly PlaybookPendingStepField[];
}
/** A player step the host deferred, held open for outside work (DR-129). */
export interface PlaybookPendingStep {
    readonly stepId: string;
    readonly stateId: string;
    readonly roleId: string;
    /** Complete for a conversation that holds nothing earlier. */
    readonly prompt: string;
    readonly outcomes: readonly PlaybookPendingStepOutcome[];
}
/** A pending step as a snapshot carries it, with what its later records pair with. */
export interface PlaybookPendingStepEntry {
    readonly step: PlaybookPendingStep;
    readonly call: {
        readonly operationId: string;
        readonly exchanges: number;
    };
    /** The exchange's start record; absent where the host records no steps. */
    readonly stepRecord?: {
        readonly id: string;
        readonly allowance: boolean;
    };
    readonly trace: {
        readonly callId: string;
        readonly turnId?: number;
    };
}
/** One unreleased group of a parallel state's working leaves (DR-067 §1). */
export interface PlaybookStepGroup {
    /** The working states entered together, in entry order. */
    readonly members: readonly string[];
    /** Accepted results the group still holds, in acceptance order. */
    readonly held: readonly {
        readonly stateId: string;
        readonly result: JsonValue;
    }[];
}
export interface PlaybookPorts {
    /**
     * Acknowledge the durable start, and the position it starts from, before
     * work, a player's reply before its judgment and the result before transition.
     */
    recordStep?(step: PlaybookStepRecord, position?: PlaybookRuntimeSnapshot): Promise<void>;
    callPlayer(roleId: string, prompt: string, signal: AbortSignal, options: PlayerCallOptions): Promise<PlayerResult>;
    callCaptain(prompt: string, signal: AbortSignal, options: CaptainCallOptions): Promise<CaptainResult>;
    callJudge(prompt: string, signal: AbortSignal): Promise<string>;
    callPlaybook(request: PlaybookCallRequest, signal: AbortSignal): Promise<PlaybookCallStart>;
    /** Read the actual owned child frame's current identity and record synchronously at handoff. */
    readChildDelivery?(callId: string): PlaybookChildDelivery | undefined;
    /** Mark question presentation with data.kind = "boss-question"; Captain relays it from pendingQuestions. */
    emitStatus(message: string, data?: unknown): Promise<void>;
    emitTelemetry(event: {
        topic: string;
        payload: unknown;
    }): Promise<void>;
}
export interface PlaybookSession {
    sessionId: string;
    playbookId: string;
    rootSessionId: string;
    parentSessionId?: string;
    parentCallId?: string;
    depth: number;
    /** The absolute folder the session works in; required where the playbook runs a command. */
    cwd?: string;
    roleBindings?: Readonly<Record<string, PlaybookRoleBinding>>;
    playerSessions?: PlayerSessionStore;
    ports: PlaybookPorts;
}
export interface PlaybookAdoptionContext {
    readonly sourceSessionId: string;
    readonly sourceGenerationId: string;
    readonly targetChildSessionId?: string;
    /**
     * The source session's trace sequence at which the adopted generation was
     * captured, a positive safe integer (troubleshooting-2).
     */
    readonly sourceSequence?: number;
}
export type PlaybookTraceType = 'session.started' | 'boss.input.received' | 'judge.call.started' | 'judge.call.finished' | 'player.call.started' | 'player.call.finished' | 'captain.call.started' | 'captain.call.finished' | 'playbook.call.started' | 'playbook.call.finished' | 'apply.started' | 'apply.finished' | 'fsm.transition' | 'outcome.accepted' | 'status.emitted' | 'boss.input.settled' | 'session.disposed';
export interface PlaybookTraceEvent {
    schemaVersion: 4;
    sessionId: string;
    playbookId: string;
    rootSessionId: string;
    parentSessionId?: string;
    parentCallId?: string;
    depth: number;
    sequence: number;
    timestamp: number;
    type: PlaybookTraceType;
    turnId?: number;
    callId?: string;
    payload: JsonValue;
}
export interface PlaybookPendingBossQuestion {
    questionId: string;
    asker: {
        kind: 'captain';
    } | {
        kind: 'role';
        roleId: string;
    };
    question: string;
    sourceItem?: string;
}
/** One Boss exchange of a run: the question as asked, none for words routed to a call that asked nothing, and the reply verbatim (DR-090 §1). */
export interface PlaybookBossExchange {
    readonly question?: string;
    readonly reply: string;
}
export interface PlaybookDeliveryIdentifier {
    readonly name: string;
    readonly value: string;
}
export interface PlaybookDeliveryMilestone {
    readonly key: string;
    readonly meaning: string;
    readonly complete: boolean;
    readonly identifiers: readonly PlaybookDeliveryIdentifier[];
}
export interface PlaybookDeliveryRecord {
    readonly scopeId: string;
    readonly milestones: readonly PlaybookDeliveryMilestone[];
}
export interface PlaybookDeliveryView {
    readonly record: PlaybookDeliveryRecord;
    readonly relay?: PlaybookPendingCall;
}
export interface PlaybookRuntimeSnapshot {
    schemaVersion: 5;
    playbookId: string;
    machine: JsonValue;
    roleResumeTokens: {
        readonly [roleId: string]: string;
    };
    sequences: {
        trace: number;
        turn: number;
        judgeCall: number;
        playerCall: number;
        playbookCall: number;
        captainCall?: number;
    };
    state: PlaybookState;
    pendingBossQuestions: readonly PlaybookPendingBossQuestion[];
    readonly delivery?: PlaybookDeliveryRecord;
    /** Interrupted invocation, captured before its external call (DR-069). */
    recoveryCheckpoint?: PlaybookRecoveryCheckpoint;
    suspendedCall?: PlaybookSuspendedCall;
    /** The run's Boss exchanges so far, in order; absent when there are none (DR-090 §1). */
    bossExchanges?: readonly PlaybookBossExchange[];
    /** Steps held open for outside work, in the order deferred; absent when there are none (DR-129 §4). */
    pendingSteps?: readonly PlaybookPendingStepEntry[];
    /** The unreleased parallel groups, in the order entered; absent when there are none. */
    stepGroups?: readonly PlaybookStepGroup[];
}
export interface PlaybookRecoveryCheckpoint {
    readonly id?: string;
    readonly stateId: string;
    readonly prompt: string;
    readonly machine: JsonValue;
    /** Completed actor output supplied by the execution journal on restore. */
    readonly result?: JsonValue;
    /**
     * recovery-1: the player's reply as returned by the latest exchange of
     * `call`, until a result is accepted from it; absent where that exchange
     * returned none.
     */
    readonly reply?: string;
    /** recovery-1: the work reported left running with `reply`; only beside it. */
    readonly backgroundTasks?: readonly PlayerBackgroundTask[];
    readonly delivered?: true;
    /**
     * call-continuation-16 / recovery-1: a player invocation's call — its
     * stable UUID and the count of its exchanges started. Absent before the
     * first one starts.
     */
    readonly call?: {
        readonly operationId: string;
        readonly exchanges: number;
    };
}
export interface PlaybookStepRecord {
    readonly id: string;
    readonly kind: 'player' | 'captain' | 'script';
    readonly stateId: string;
    readonly result?: JsonValue;
    /**
     * recovery-1: the player's reply as returned, recorded once, before
     * anything judges it; only on a step that names its `exchange`.
     */
    readonly reply?: string;
    /** recovery-1: the work reported left running with `reply`; only beside it. */
    readonly backgroundTasks?: readonly PlayerBackgroundTask[];
    /**
     * call-continuation-16: the exchange of a player step's call this record
     * starts, and whether the Captain's side spent its allowance on it.
     */
    readonly exchange?: {
        readonly operationId: string;
        readonly ordinal: number;
        readonly allowance: boolean;
    };
}
export interface PlaybookControlAction {
    id: string;
    label: string;
}
export interface PlaybookRecoveryOffer {
    prompt: string;
    description?: string;
    /** The declared results and the saved reply, for diagnosing the stopped step. */
    evidence?: JsonValue;
    continuation: {
        kind: 'reply';
    } | {
        kind: 'runtime';
        actionId: string;
    };
}
export interface PlaybookControlView {
    state: PlaybookState;
    stateDescription?: string;
    context?: JsonValue;
    pendingQuestions: readonly PlaybookPendingBossQuestion[];
    /** Steps held open for outside work; absent when there are none (DR-129 §4). */
    pendingSteps?: readonly PlaybookPendingStep[];
    lastError?: NormalizedError;
    actions: readonly PlaybookControlAction[];
    readonly delivery?: PlaybookDeliveryView;
    /** Context only for an explicitly authorized Captain preparation call. */
    recovery?: PlaybookRecoveryOffer;
}
export type PlaybookControlReceipt = {
    disposition: 'rejected';
    reason: string;
} | {
    disposition: 'executed';
    run: PlaybookRunResult;
} | {
    disposition: 'failed';
    error: NormalizedError;
    run?: PlaybookRunResult;
};
export interface PlaybookRetainedGenerationMetadata {
    readonly unfinishedFinalStateIds: readonly string[];
}
export interface PlaybookRuntime {
    init(session: PlaybookSession): Promise<void>;
    exportSnapshot?(checkpoint?: {
        child?: PlaybookPendingCall;
    }): PlaybookRuntimeSnapshot | undefined;
    restore?(session: PlaybookSession, snapshot: PlaybookRuntimeSnapshot): Promise<void>;
    adopt?(session: PlaybookSession, snapshot: PlaybookRuntimeSnapshot, context: PlaybookAdoptionContext): Promise<void>;
    readonly retainedGenerationMetadata?: PlaybookRetainedGenerationMetadata;
    describe?(): PlaybookControlView;
    /** Host-only view of the current run's committed local evidence and suspended relay edge. */
    describeDelivery?(): PlaybookDeliveryView;
    /** Host-only admission of the departing child's current delivery record before return routing. */
    acceptChildDelivery?(input: PlaybookChildDelivery): void;
    apply?(input: {
        actionId: string;
        key: string;
        signal: AbortSignal;
        /** call-continuation-15: the follow-up a continued call's next exchange carries. */
        followUp?: string;
        /** call-continuation-12: a continuation that automatic recovery starts. */
        automatic?: true;
    }): Promise<PlaybookControlReceipt>;
    handleBossInput(turn: {
        text: string;
        signal: AbortSignal;
        /** Called synchronously just before accepting the event, at most once. */
        onAccepted?: () => void;
    }): Promise<PlaybookRunResult>;
    resumePlaybookCall(input: {
        callId: string;
        result: PlaybookCallResult;
        signal: AbortSignal;
    }): Promise<PlaybookRunResult>;
    /**
     * DR-129 §3: deliver the outcome of a pending step done outside the host.
     * The machine's guards admit it or the result carries a `refusal`.
     */
    submitStep?(input: {
        stepId: string;
        outcome: string;
        reply: string;
        fields?: Record<string, JsonValue>;
        signal: AbortSignal;
    }): Promise<PlaybookRunResult>;
    /** DR-129 §5: answer an identified pending Boss question without a judge. */
    answerQuestion?(input: {
        questionId: string;
        answer: string;
        signal: AbortSignal;
    }): Promise<PlaybookRunResult>;
    dispose(): Promise<void>;
}
export type PlaybookRuntimeFactory<Options = unknown> = (options: Options) => PlaybookRuntime;
