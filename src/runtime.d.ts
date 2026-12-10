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
    status: 'ok' | 'aborted' | 'error';
    resumeToken?: string;
    finalText?: string;
    error?: string;
    /** Present, and nonempty, only where the agent runtime reported any. */
    backgroundTasks?: readonly PlayerBackgroundTask[];
}
export interface PlayerCallOptions {
    resume: string | false;
    /** Complete task and clarification context if the host must start fresh. */
    freshPrompt?: string;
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
export declare const PLAYBOOK_FAILURE_CODES: readonly ["commit-missing", "commit-residual", "pre-existing-lost", "commits-more-than-one", "history-rewritten", "foreign-change", "observation-unstable", "attribution-ambiguous", "receipt-missing", "repository-entry-failed", "judge-failed", "no-outcome", "player-failed", "aborted", "child-failed", "runtime-defect"];
declare const REPOSITORY_ENTRY_FAILURE_PHASES: readonly ["resolve", "claim", "init", "root", "target"];
/**
 * What a player's last reply was when its call stopped or parked without an
 * outcome (call-continuation-7).
 */
export declare const PLAYBOOK_NO_OUTCOME_REPLIES: readonly ["empty", "not-yet", "none-can-fit"];
export type PlaybookNoOutcomeReply = (typeof PLAYBOOK_NO_OUTCOME_REPLIES)[number];
export type PlaybookFailureCode = (typeof PLAYBOOK_FAILURE_CODES)[number];
/** The bounded path lists one failure code's evidence may carry (DR-063 §1). */
export interface PlaybookFailurePaths {
    /** Paths changed in the worktree that no commit carries. */
    readonly uncommitted?: readonly string[];
    /** Pre-existing baseline paths the call changed before committing. */
    readonly altered?: readonly string[];
    /** Pre-existing baseline paths whose content is nowhere. */
    readonly lost?: readonly string[];
    /** Paths whose entry differs or is missing on either side. */
    readonly changed?: readonly string[];
    /** Paths omitted from the lists above by the 32-path bound. */
    readonly truncated?: number;
}
/** The bounded error record a failure cause may carry (DR-063 §1). */
export interface PlaybookFailureErrorEvidence {
    readonly name: string;
    readonly message: string;
}
/** The closed evidence object of one failure cause (DR-063 §1). */
export interface PlaybookFailureEvidence {
    readonly required?: PlaybookRepositoryDisposition;
    readonly observed?: PlaybookRepositoryReceipt['classification'];
    readonly baselineHead?: string;
    readonly afterHead?: string;
    readonly commitOid?: string;
    readonly paths?: PlaybookFailurePaths;
    /** `repository-entry-failed`: the phase where preparation failed. */
    readonly phase?: (typeof REPOSITORY_ENTRY_FAILURE_PHASES)[number];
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
 * the closed evidence object that code names. Evidence holds repository paths,
 * dispositions, classifications, and revision identities only — never file
 * content, player prose, or internal call and session identities.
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
    effectBoundaryPrefixSequence?: number | null;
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
export type PlaybookRunResult = {
    outcome: 'quiescent' | 'no-action';
    state: PlaybookState;
} | {
    outcome: 'unresolved-effect';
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
};
export interface PlaybookPorts {
    /** Acknowledge the durable start before work and its result before transition. */
    recordStep?(step: PlaybookStepRecord, position?: PlaybookRuntimeSnapshot): Promise<void>;
    /**
     * Acknowledge a position alone, no step started: the runtime saves the
     * position a player exchange starts from before its host admits it, the
     * exchange's step being recorded only once admitted (call-continuation-16).
     */
    recordPosition?(position: PlaybookRuntimeSnapshot): Promise<void>;
    /** Acknowledge an unavailable position before effect admission, with no step started. */
    recordUnavailablePosition?(): Promise<void>;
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
/** One repository disposition declared by a governed outcome arm (DR-040). */
export type PlaybookRepositoryDisposition = 'unchanged' | 'one-descendant-commit' | 'deferred';
/** A detached Git-visible repository observation owned by the effect ledger. */
export interface PlaybookRepositoryObservation {
    readonly worktree: string;
    readonly gitDir: string;
    readonly head: string;
    /**
     * The branch HEAD names, absent where HEAD is detached or the worktree is
     * not a repository yet (DR-090 §4). No receipt and no ledger validation
     * reads it; the repository check of a call that keeps a baseline does.
     */
    readonly branch?: string;
    readonly projection: Readonly<Record<string, JsonValue>>;
    readonly projectionDigest: string;
}
/**
 * The fate of the baseline projection entries a governed call absorbed into
 * its one commit, altered, or lost (DR-062). Each list holds sorted unique
 * baseline paths and the three are pairwise disjoint.
 */
export interface PlaybookRepositoryPreExistingChanges {
    readonly absorbed: readonly string[];
    readonly altered: readonly string[];
    readonly lost: readonly string[];
}
/** The fail-closed classification of one complete physical or logical receipt. */
export interface PlaybookRepositoryReceipt {
    readonly classification: 'unchanged' | 'one-descendant-commit' | 'multiple-commits' | 'rewritten-or-non-descendant' | 'worktree-only-change' | 'concurrent-or-foreign-change' | 'observation-ambiguous';
    readonly baseline: PlaybookRepositoryObservation;
    readonly after?: PlaybookRepositoryObservation;
    readonly commitOid?: string;
    /**
     * Every new commit, oldest first and ending at `commitOid`, present exactly
     * when a `one-descendant-commit` receipt's HEAD advanced by more than one
     * (DR-088).
     */
    readonly commits?: readonly string[];
    readonly preExisting?: PlaybookRepositoryPreExistingChanges;
}
/** One durably ordered physical governed-player boundary (DR-040). */
export interface PlaybookEffectBoundary {
    readonly sequence: number;
    readonly boundaryId: string;
    readonly attemptId: string;
    readonly attemptNumber: number;
    readonly playbookId: string;
    readonly runtimeSessionId: string;
    readonly turnId: number;
    readonly callId: string;
    readonly roleId: string;
    readonly sourceStateId: string;
    readonly sourceOutcomeSchema: JsonValue;
    readonly dispositions: readonly PlaybookRepositoryDisposition[];
    readonly canonicalWorktree: {
        readonly worktree: string;
        readonly gitDir: string;
    };
    readonly baseline: PlaybookRepositoryObservation;
    readonly after?: PlaybookRepositoryObservation;
    readonly physicalReceipt?: PlaybookRepositoryReceipt;
    /** A later exact restoration permits replay of this standalone read-only call. */
    readonly restored?: PlaybookRepositoryObservation;
    readonly finalText?: string;
    readonly semanticCandidate?: JsonValue;
    readonly initialSemanticCandidate?: JsonValue;
    readonly correctionBudget: {
        readonly limit: 1;
        readonly spent: boolean;
    };
    readonly cohortId?: string;
    readonly logicalOperationId?: string;
    /**
     * What the repository check found at this exchange's end, written with the
     * physical receipt and never changed after it (DR-115).
     */
    readonly check?: 'passed' | 'failed';
    /**
     * The receipt from the logical operation's original baseline to this
     * exchange's after observation, on a non-first boundary of an operation.
     */
    readonly callReceipt?: PlaybookRepositoryReceipt;
    /** The commit already at HEAD that resolved a commit outcome (DR-115). */
    readonly namedCommit?: string;
}
/** One physical boundary before the host assigns attempt and sequence data. */
export type PlaybookEffectBoundaryStart = Omit<PlaybookEffectBoundary, 'sequence' | 'attemptId' | 'attemptNumber' | 'after' | 'physicalReceipt' | 'restored' | 'finalText' | 'semanticCandidate' | 'initialSemanticCandidate' | 'check' | 'callReceipt' | 'namedCommit'>;
/** One deferred logical operation spanning its ordered physical boundaries. */
export interface PlaybookEffectLogicalOperation {
    readonly sequence: number;
    readonly operationId: string;
    readonly playbookId: string;
    readonly runtimeSessionId: string;
    readonly boundaryIds: readonly string[];
    readonly originalBaseline: PlaybookRepositoryObservation;
    readonly checkpoint?: PlaybookRepositoryObservation;
    readonly pendingQuestion?: PlaybookPendingBossQuestion;
    readonly playerContinuation?: JsonValue;
    readonly checkpointRestorationEligible: boolean;
    readonly logicalReceipt?: PlaybookRepositoryReceipt;
}
/** Complete detached mirror of one host-owned reconciliation ledger. */
export interface PlaybookEffectLedger {
    readonly schemaVersion: 1;
    readonly revision: number;
    readonly boundaries: readonly PlaybookEffectBoundary[];
    readonly logicalOperations: readonly PlaybookEffectLogicalOperation[];
}
/** One mutation accepted by the host-owned effect-ledger write-ahead boundary. */
export type PlaybookEffectLedgerCommand = {
    readonly kind: 'start-boundaries';
    readonly boundaries: readonly [
        PlaybookEffectBoundaryStart,
        ...PlaybookEffectBoundaryStart[]
    ];
} | {
    readonly kind: 'replace-boundaries';
    readonly replacements: readonly [
        {
            readonly expected: PlaybookEffectBoundary;
            readonly next: PlaybookEffectBoundary;
        },
        ...{
            readonly expected: PlaybookEffectBoundary;
            readonly next: PlaybookEffectBoundary;
        }[]
    ];
} | {
    readonly kind: 'append-logical-operations';
    readonly operations: readonly [
        Omit<PlaybookEffectLogicalOperation, 'sequence'>,
        ...Omit<PlaybookEffectLogicalOperation, 'sequence'>[]
    ];
} | {
    readonly kind: 'replace-logical-operations';
    readonly replacements: readonly [
        {
            readonly expected: PlaybookEffectLogicalOperation;
            readonly next: PlaybookEffectLogicalOperation;
        },
        ...{
            readonly expected: PlaybookEffectLogicalOperation;
            readonly next: PlaybookEffectLogicalOperation;
        }[]
    ];
};
/** A nonempty command batch persisted as one ledger revision. */
export type PlaybookEffectLedgerCommandBatch = readonly [
    PlaybookEffectLedgerCommand,
    ...PlaybookEffectLedgerCommand[]
];
/** Live current-host seam for atomic effect-ledger observation and mutation. */
export interface PlaybookEffectLedgerCapability {
    snapshot(): PlaybookEffectLedger;
    writeAhead(commands: PlaybookEffectLedgerCommandBatch): Promise<PlaybookEffectLedger>;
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
    readonly boundaryIds: readonly string[];
}
export interface PlaybookDeliveryView {
    readonly record: PlaybookDeliveryRecord;
    readonly relay?: PlaybookPendingCall;
}
export interface PlaybookRuntimeSnapshot {
    schemaVersion: 4;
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
    effectLedger: PlaybookEffectLedger;
    readonly delivery?: PlaybookDeliveryRecord;
    /** Original runtime identity retained across schema-3 adoption lineage. */
    retainedEffectSourceSessionId?: string;
    /**
     * Unsafe retained-adoption checkpoint. The marker remains durable until
     * authoritative reconciliation proves its complete suffix replay-safe.
     */
    retainedEffectReconciliation?: {
        readonly sourceSessionId: string;
        readonly checkpoint: PlaybookEffectLedger;
    };
    failedEffectAttempt?: {
        readonly boundaryPrefix: number;
        readonly attemptId: string | null;
    };
    /** Interrupted invocation, captured before its external call (DR-069). */
    recoveryCheckpoint?: PlaybookRecoveryCheckpoint;
    suspendedCall?: PlaybookSuspendedCall;
    /** The run's Boss exchanges so far, in order; absent when there are none (DR-090 §1). */
    bossExchanges?: readonly PlaybookBossExchange[];
}
export interface PlaybookRecoveryCheckpoint {
    readonly id?: string;
    readonly stateId: string;
    readonly prompt: string;
    readonly machine: JsonValue;
    readonly boundaryPrefix: number;
    /** Completed actor output supplied by the execution journal on restore. */
    readonly result?: JsonValue;
    /** The matching event acknowledged with a declared script's saved zero result. */
    readonly confirmation?: PlaybookScriptConfirmation;
    readonly delivered?: true;
    /**
     * call-continuation-16 / recovery-1: a player invocation's call — its
     * stable UUID and the count of its exchanges started, zero until its host
     * admits the first.
     */
    readonly call?: {
        readonly operationId: string;
        readonly exchanges: number;
        /**
         * call-continuation-3: the cause the call is held under where the check
         * before its next exchange failed while the machine stood in its
         * failure state, built from the call's last observation and the one
         * that check made.
         */
        readonly held?: PlaybookFailureCause;
    };
}
export interface PlaybookScriptConfirmation {
    readonly kind: 'pr-recorded';
    readonly sourceReviewId: string;
    readonly evaluatedRevision: string;
    readonly pullRequestUrl: string;
    readonly publishedHead: string;
}
export interface PlaybookStepRecord {
    readonly id: string;
    readonly kind: 'player' | 'captain' | 'script';
    readonly stateId: string;
    readonly result?: JsonValue;
    /** Runtime-issued evidence carried only by a declared script's accepted zero result. */
    readonly confirmation?: PlaybookScriptConfirmation;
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
export type PlaybookControlStanding = 'ready' | 'no-op' | 'blocked';
export type PlaybookControlActionReason = 'receipt-complete';
export interface PlaybookControlAction {
    id: string;
    label: string;
    standing?: PlaybookControlStanding;
    reason?: PlaybookControlActionReason;
}
export interface PlaybookRecoveryOffer {
    prompt: string;
    description?: string;
    /** Runtime-owned conditions to satisfy; these never authorize task completion. */
    preparation?: string;
    /** Saved observations and result choices for diagnosing the stopped step. */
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
    /**
     * Host-only identities of the durable envelopes that still require
     * unresolved-effect settlement. The host owns their bounded projection
     * from its authoritative effect ledger; no repository evidence enters a
     * runtime-owned run result.
     */
    unresolvedEffectEnvelopes?(): readonly ({
        readonly kind: 'boundary';
        readonly boundaryId: string;
    } | {
        readonly kind: 'logical-operation';
        readonly operationId: string;
    })[];
    apply?(input: {
        actionId: string;
        key: string;
        signal: AbortSignal;
        /** call-continuation-15: the follow-up a continued call's next exchange carries. */
        followUp?: string;
        /** call-continuation-12: a continuation that automatic recovery starts. */
        automatic?: true;
    }): Promise<PlaybookControlReceipt>;
    /**
     * recovery-7 / call-continuation-4 optional preparation capability: run
     * `work`, the shell's preparation, under the worktree's exclusive claim at
     * parked quiescence. Where the parked call keeps a baseline and is not
     * held, the runtime observes the repository before and after `work`: one
     * not as the call last observed holds the call and runs nothing
     * (`refused`); after it, the change is admitted or holds the call, and is
     * judged also when `work` throws, which then rethrows. A runtime lacking
     * it leaves the claim to the shell.
     */
    prepare?<T>(options: {
        readonly signal: AbortSignal;
        readonly work: () => Promise<T>;
    }): Promise<{
        readonly status: 'refused';
    } | {
        readonly status: 'done';
        readonly value: T;
    }>;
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
    dispose(): Promise<void>;
}
export type PlaybookRuntimeFactory<Options = unknown> = (options: Options) => PlaybookRuntime;
export {};
