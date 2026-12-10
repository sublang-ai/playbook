import { type AnyActorRef, type PromiseActorLogic, type SnapshotFrom } from 'xstate';
import type { CaptainResult, JsonValue, NormalizedError, PlaybookFailureCause, PlaybookCallRequest, PlaybookCallResult, PlaybookCallStart, PlaybookPendingCall, PlaybookChildDelivery, PlaybookDeliveryRecord, PlaybookEffectBoundary, PlaybookEffectLedger, PlaybookRepositoryDisposition, PlaybookRepositoryReceipt, PlaybookRuntimeSnapshot, PlaybookScriptConfirmation, PlaybookSession, PlaybookState, PlaybookSuspendedCall, PlayerResult } from './runtime.js';
export * from './xstate-playbook-runtime.js';
export { encodeReviewHandoff, decodeReviewHandoff } from './review-handoff.js';
export type { ReviewHandoff, ReviewReport } from './review-handoff.js';
/**
 * Immutable cancellation provenance for one runtime operation. The captured
 * signal identities do not change when a mutable runtime advances to another
 * public boundary, while each signal's eventual reason remains observable.
 */
interface AbortReasonClassifier {
    isAbortReason(error: unknown): boolean;
}
/**
 * Compose invocation-lifetime and imperative-boundary cancellation without
 * installing a second forwarding listener in each generated runtime.
 */
export declare function combineAbortSignals(...signals: readonly (AbortSignal | undefined)[]): AbortSignal;
/**
 * Register host cleanup started synchronously by an invocation abort.
 * The nested bridge drains these promises before it publishes the matching
 * call-finish boundary, without widening the public six-port contract.
 */
export declare function registerPlaybookAbortCleanup(signal: AbortSignal, cleanup: Promise<unknown>): void;
/** Reject values that would be changed, omitted, or rejected by JSON. */
export declare function assertJsonSafe(value: unknown, path?: string, ancestors?: ReadonlySet<object>): asserts value is JsonValue;
/** Validate, detach, and recursively freeze host-owned JSON input. */
export declare function snapshotJsonValue(value: unknown, path?: string): JsonValue;
/** Validate session causality and detach its immutable identity from the host. */
export declare function snapshotPlaybookSession(session: PlaybookSession): PlaybookSession;
export declare function hiddenControlEnvelope(prompt: string): string;
/**
 * Attach one validated failure cause to an error object, returning it. A cause
 * the closed validator rejects is dropped rather than published, and an error
 * that refuses the property keeps its own cause-free identity (DR-063 §1).
 */
export declare function attachPlaybookFailureCause<E>(error: E, cause: unknown): E;
export declare function normalizeError(error: unknown): NormalizedError;
export interface PlaybookStateMetadata {
    stateId: string;
    description?: string;
}
/** Read stable state identity without consulting XState's private `_nodes`. */
export declare function activePlaybookStateMetadata(snapshot: unknown): readonly PlaybookStateMetadata[];
export interface SnapshotNormalizationOptions {
    pendingCall?: PlaybookPendingCall;
}
export declare function normalizePlaybookSnapshot(snapshot: unknown, options?: SnapshotNormalizationOptions): PlaybookState;
export declare function detachPersistedMachineSnapshot(persisted: unknown, completion?: {
    readonly lastError?: NormalizedError;
}): JsonValue;
/** Validate and detach evidence carried by an accepted recording result. */
export declare function assertPlaybookScriptConfirmation(value: unknown, path?: string): PlaybookScriptConfirmation;
/** Authority for one governed delegated-player output field (DR-040 §1). */
export type PlaybookSemanticFieldAuthority = 'presentation' | 'semantic' | 'effect' | 'runtime';
/** One already-validated state-local governed outcome declaration. */
export interface PlaybookSemanticOutcomeSpec {
    readonly fields: Readonly<Record<string, PlaybookSemanticFieldAuthority>>;
    readonly repositoryDisposition: PlaybookRepositoryDisposition;
    readonly runtimeFieldSources?: Readonly<Record<string, 'acceptedPhysicalBoundaryId'>>;
}
/**
 * The JSON value shape revealed by probing the compiled machine's guards for
 * one semantic-owned field (DR-089). If the probe reveals no shape, the field
 * has no recorded shape (DR-091).
 */
export type PlaybookSemanticValueShape = 'string' | 'string-array' | 'number-array' | 'string-or-number-array' | 'number' | 'string-or-number' | 'boolean';
/**
 * Per outcome, the shapes of its semantic-owned fields; a field left out has
 * no revealed shape and takes any JSON value, the machine's own validator
 * deciding it (DR-091).
 */
export type PlaybookSemanticValueShapes = Readonly<Record<string, Readonly<Record<string, PlaybookSemanticValueShape>>>>;
/** The words a judge prompt or validation error uses for one value shape. */
export declare function describePlaybookSemanticValueShape(shape: PlaybookSemanticValueShape): string;
/** Evidence available when one governed semantic candidate is reconciled. */
export interface PlaybookSemanticEvidenceInput {
    readonly outcomes: Readonly<Record<string, PlaybookSemanticOutcomeSpec>>;
    readonly semanticCandidate: unknown;
    readonly finalText?: unknown;
    readonly receipt?: unknown;
    readonly runtimeFields?: unknown;
    /** The expected exchange and its independently acknowledged ledger entry. */
    readonly producingBoundary?: {
        readonly expectedBoundaryId: string;
        readonly boundary: PlaybookEffectBoundary;
    };
    /**
     * What the repository check found at the exchange's end
     * (call-continuation-2): a `deferred` arm beside a commit arm matches
     * where it `passed`, whatever the call committed or edited. Absent on a
     * boundary recorded before the check, where the arm keeps requiring the
     * same HEAD with at most a worktree change.
     */
    readonly check?: unknown;
    /**
     * DR-089: the shape the compiled machine admits for each semantic-owned
     * field, keyed by outcome; a field it leaves out takes any JSON value
     * (DR-091).
     */
    readonly semanticValueShapes?: PlaybookSemanticValueShapes;
}
/** The exact detached actor output admitted to FSM delivery. */
export type PlaybookReconciledSemanticOutput = Readonly<Record<string, JsonValue>> & {
    readonly guard: string;
};
/** Retained presentation and semantic evidence, kept separate from output. */
export interface PlaybookRetainedSemanticEvidence {
    readonly finalText?: string;
    readonly semanticCandidate: Readonly<Record<string, JsonValue>>;
}
export type PlaybookSemanticReconciliationReason = 'missing-presentation-evidence' | 'missing-repository-receipt' | 'invalid-repository-receipt' | 'repository-disposition-mismatch' | 'missing-effect-evidence' | 'missing-runtime-evidence' | 'inconsistent-runtime-evidence';
/**
 * A governed reading that a reply is no declared outcome (call-continuation-6,
 * PBRT-10): not yet an outcome, with the Captain's optional follow-up for the
 * player, or one no declared outcome can fit. Its account is what Boss is told
 * when the call stops.
 */
export interface PlaybookSemanticReading {
    readonly kind: 'not-yet' | 'none-can-fit';
    readonly account: string;
    readonly followUp?: string;
}
/** What a receipt showed against what the accepted outcome required. */
export interface PlaybookSemanticContradiction {
    readonly required: PlaybookRepositoryDisposition;
    readonly observed: PlaybookRepositoryReceipt['classification'];
    readonly afterHead?: string;
}
/** A fail-closed semantic/effect reconciliation decision. */
export type PlaybookSemanticReconciliation = {
    readonly status: 'resolved' | 'deferred';
    readonly output: PlaybookReconciledSemanticOutput;
    readonly evidence: PlaybookRetainedSemanticEvidence;
    /**
     * PBRT-77 / DR-115: the commit already at HEAD by which a commit
     * outcome resolved, which the reconciled boundary's own final text
     * named; absent for every other resolution.
     */
    readonly namedCommit?: string;
} | {
    readonly status: 'reading';
    readonly reading: PlaybookSemanticReading;
    readonly evidence: PlaybookRetainedSemanticEvidence;
} | {
    readonly status: 'unresolved';
    readonly reason: PlaybookSemanticReconciliationReason;
    /** DR-063 §1: why it stays unresolved, as a closed structured cause. */
    readonly cause: PlaybookFailureCause;
    readonly evidence: PlaybookRetainedSemanticEvidence;
    /** A declared outcome whose effect the receipt contradicts. */
    readonly contradiction?: PlaybookSemanticContradiction;
};
/** A declared repository disposition, as what the step was to leave. */
export declare function playbookRequiredDispositionLabel(disposition: PlaybookRepositoryDisposition): string;
/** A receipt classification, as what the step left. */
export declare function playbookObservedReceiptLabel(classification: PlaybookRepositoryReceipt['classification'], afterHead: string | undefined): string;
/**
 * A judge candidate is structurally invalid, rather than merely awaiting or
 * conflicting with effect evidence. Callers use this distinction to spend at
 * most one durable correction budget before asking another hidden judge.
 */
export declare class PlaybookSemanticCandidateStructureError extends TypeError {
    constructor(message: string);
}
/**
 * DR-063 §1: the cause of an unresolved repository-disposition mismatch, read
 * from the disposition the accepted arm required and the receipt the host
 * proved. The receipt states the failure; nothing here infers one. It is also
 * the cause a call holds under where its exchange failed the repository check
 * (call-continuation-3, -6).
 */
export declare function playbookRepositoryFailureCause(required: PlaybookRepositoryDisposition, receipt: PlaybookRepositoryReceipt): PlaybookFailureCause;
/**
 * Reconcile one exact semantic candidate with host-owned effect evidence.
 * Presentation prose remains opaque: it is retained verbatim and only its
 * trimmed value is copied into linker-declared presentation fields. No
 * repository fact is inferred from that prose or from the semantic candidate;
 * the prose may only name, as the work, the commit an `unchanged` receipt
 * observed at HEAD (DR-088 §2).
 */
export declare function reconcilePlaybookSemanticEvidence(input: PlaybookSemanticEvidenceInput): PlaybookSemanticReconciliation;
/** Return the canonical empty host-owned effect-ledger mirror. */
export declare function emptyPlaybookEffectLedger(): PlaybookEffectLedger;
/** Validate, detach, and recursively freeze one effect-ledger mirror. */
export declare function assertPlaybookEffectLedger(value: unknown, path?: string): PlaybookEffectLedger;
/** Whether current preserves every durable fact in baseline and only extends it. */
export declare function isPlaybookEffectLedgerMonotonicExtension(baselineValue: unknown, currentValue: unknown): boolean;
export interface PlaybookRuntimeSnapshotValidationOptions {
    /**
     * Opt in only when the restore path will prepare and confirm the suspended
     * call transaction. The default is fail-closed so a legacy restore cannot
     * reopen or ignore it.
     */
    allowSuspendedCall?: boolean;
}
/** Validate and detach evidence from a live runtime against its host ledger. */
export declare function assertPlaybookDeliveryRecord(value: unknown, effectLedger: PlaybookEffectLedger): PlaybookDeliveryRecord;
export declare function assertPlaybookRuntimeSnapshot(value: unknown, expectedPlaybookId: string, options?: PlaybookRuntimeSnapshotValidationOptions): PlaybookRuntimeSnapshot;
export interface NestedPlaybookInput {
    stateId: string;
    playbookId: string;
    text: string;
}
export interface PlaybookCallStarted {
    callId: string;
    stateId: string;
    playbookId: string;
    text: string;
}
export interface PlaybookCallFinished extends PlaybookCallStarted {
    result: PlaybookCallResult;
}
export interface NestedPlaybookBridgeOptions {
    /** The caller's scope and the host's actual child frame at return. */
    delivery?: {
        callerScopeId(): string;
        relays(stateId: string): boolean;
        readChild(callId: string): PlaybookChildDelivery | undefined;
        ledger(): PlaybookEffectLedger;
        accept(child: PlaybookDeliveryRecord, relay: boolean): void;
    };
    nextCallId(): string;
    /** Active public runtime boundary whose abort also owns a new child call. */
    getBoundarySignal?(): AbortSignal | undefined;
    callPlaybook(request: PlaybookCallRequest, signal: AbortSignal): Promise<PlaybookCallStart>;
    emitStarted(event: PlaybookCallStarted, aborts?: AbortReasonClassifier): Promise<void>;
    emitFinished(event: PlaybookCallFinished, aborts?: AbortReasonClassifier): Promise<void>;
    drain(aborts?: AbortReasonClassifier): Promise<void>;
    bindResumeSignal?(signal: AbortSignal, aborts?: AbortReasonClassifier): void;
    /** Bind provenance to the root transition caused by this child result. */
    bindActorSettlement?(aborts: AbortReasonClassifier): void;
    onControlPlaneError?(error: unknown, aborts?: AbortReasonClassifier): void;
    onBackgroundError?(error: unknown, aborts?: AbortReasonClassifier): void;
}
export declare class NestedPlaybookCallError extends Error {
    readonly result: PlaybookCallResult;
    constructor(result: PlaybookCallResult);
}
export interface PendingCallObserver {
    getPendingCall(): PlaybookPendingCall | undefined;
    subscribePendingCall(listener: (pendingCall: PlaybookPendingCall) => void): () => void;
}
export interface NestedPlaybookBridge<TInput extends NestedPlaybookInput = NestedPlaybookInput> extends PendingCallObserver {
    actorLogic: PromiseActorLogic<JsonValue | undefined, TInput>;
    /** Arm fail-closed actor startup for a snapshot with zero or one nested call. */
    prepareRestore(call?: PlaybookSuspendedCall): void;
    /**
     * Commit restore startup after the persisted machine recreated exactly the
     * expected zero or one nested invocation.
     */
    confirmRestore(): void;
    /** Complete durable identity; undefined until a normal or restored call suspends. */
    getSuspendedCall(): PlaybookSuspendedCall | undefined;
    getDeliveryRelay(): PlaybookPendingCall | undefined;
    acceptChildDelivery(input: PlaybookChildDelivery): void;
    checkpointCall(child: PlaybookPendingCall): PlaybookSuspendedCall | undefined;
    resume(input: {
        callId: string;
        result: PlaybookCallResult;
        signal: AbortSignal;
    }): Promise<void>;
    abortPending(error?: unknown): Promise<void>;
    dispose(): Promise<void>;
}
/** Validate, detach, and freeze a host direct-Captain result. */
export declare function validateCaptainResult(value: unknown, path?: string): CaptainResult;
/** Validate, detach, and freeze a host delegated-player result. */
export declare function validatePlayerResult(value: unknown, path?: string): PlayerResult;
export declare function validatePlaybookCallResult(result: unknown, expectedPlaybookId: string, expectedChildSessionId?: string): PlaybookCallResult;
export declare function validatePlaybookCallStart(start: unknown, expectedPlaybookId: string): PlaybookCallStart;
export declare function createNestedPlaybookBridge<TInput extends NestedPlaybookInput = NestedPlaybookInput>(options: NestedPlaybookBridgeOptions): NestedPlaybookBridge<TInput>;
export interface WaitForPlaybookQuiescenceOptions {
    signal?: AbortSignal;
    timeout?: number;
    pendingCalls?: PendingCallObserver;
}
/**
 * Wait at the imperative runtime boundary; workflow waiting remains in XState.
 * A pending-call notification covers the case where the suspended state was
 * entered before its host returned the child session id.
 */
export declare function waitForPlaybookQuiescence<TActorRef extends AnyActorRef>(actor: TActorRef, options?: WaitForPlaybookQuiescenceOptions): Promise<SnapshotFrom<TActorRef>>;
