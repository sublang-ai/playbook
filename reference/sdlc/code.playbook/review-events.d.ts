import type { AcceptedOutcomeReceipt } from '../../../src/accepted-outcome.js';
import type { ReviewHandoff } from '../../../src/review-handoff.js';
import type { PlaybookEffectLedger, PlaybookRecoveryCheckpoint, PlaybookRunResult, PlaybookScriptConfirmation, PlaybookStepRecord } from '../../../src/runtime.js';
interface ReviewRevision {
    readonly evaluatedRevision: string;
}
interface ReviewSource extends ReviewRevision {
    readonly reviewerOutput: string;
}
type ReviewEventFields = {
    'design-open': ReviewSource;
    'implementation-open': ReviewSource;
    blocked: ReviewSource;
    'design-verified': {
        readonly firstImplementationCommit: string;
        readonly finalEvaluatedRevision: string;
    };
    'pr-recorded': ReviewRevision & {
        readonly pullRequestUrl: string;
        readonly publishedHead: string;
    };
    'local-due': ReviewRevision;
    'local-recorded': ReviewRevision;
};
type ReviewEventKind = keyof ReviewEventFields;
export interface ReviewEventIdentity {
    readonly sourceReviewId: string;
    readonly kind: ReviewEventKind;
    readonly producerId: string;
}
export type ReviewEvent = {
    [Kind in ReviewEventKind]: ReviewEventIdentity & {
        readonly kind: Kind;
    } & ReviewEventFields[Kind];
}[ReviewEventKind];
export declare function isRecordingStep(step: {
    kind: string;
    playbookId: string;
    stateId: string;
}): boolean;
/** A recording step confirms one publication, across recovery and adoption. */
export declare function savedPublication(events: readonly ReviewEvent[], stepId: string): PlaybookScriptConfirmation | undefined;
export declare function assertPublicationCheckpoint(playbookId: string, checkpoint: PlaybookRecoveryCheckpoint | undefined, events: readonly ReviewEvent[]): void;
interface ReviewState {
    readonly reviewEvents: readonly ReviewEvent[];
    readonly reportedReviewEvents: readonly ReviewEventIdentity[];
}
type TerminalResult = Extract<PlaybookRunResult, {
    outcome: 'terminal';
}>;
type ReviewKind = 'design' | 'implementation';
type ReviewerStep = PlaybookStepRecord & {
    readonly runtimeSessionId: string;
    readonly playbookId: string;
    readonly workerEvidence?: {
        readonly boundaryId: string;
        readonly playerId: string;
    };
    readonly operationId?: string;
};
export interface ReviewTerminalEvidence {
    readonly playbookId: string;
    readonly runtimeSessionId: string;
    readonly effectOwnerSessionId?: string;
    readonly root: boolean;
    readonly result: TerminalResult;
    readonly reviewKind?: ReviewKind;
    readonly reviewerPlayerId?: string;
    readonly acceptedTransition?: AcceptedOutcomeReceipt & {
        readonly runtimeSessionId: string;
    };
    readonly workerStep?: ReviewerStep;
    /** The handoff CODE sent to its independent REVIEW, including the first commit pin. */
    readonly verifyDesign?: Extract<ReviewHandoff, {
        kind: 'verify-design';
    }>;
    readonly events: readonly ReviewEvent[];
    readonly ledger: PlaybookEffectLedger;
}
interface RestoredReviewerFrame {
    readonly reviewWorkerEvidence?: ReviewerStep['workerEvidence'];
    readonly sessionId: string;
    readonly playbookId: string;
    readonly roleBindings: Readonly<Record<string, string>>;
    readonly runtime: {
        readonly recoveryCheckpoint?: Pick<PlaybookRecoveryCheckpoint, 'id' | 'stateId' | 'result' | 'call'>;
        readonly effectLedger: PlaybookEffectLedger;
        readonly retainedEffectSourceSessionId?: string;
    };
}
/** Recover the original acknowledged step, without claiming its result reached a terminal. */
export declare function restoredReviewWorkerStep(frame: RestoredReviewerFrame): ReviewerStep | undefined;
/** Qualify a maintained workflow's terminal before the host returns or disposes it. */
export declare function qualifyReviewTerminal(evidence: ReviewTerminalEvidence): readonly ReviewEvent[];
/** Validate saved review history and the identities a settled reply delivered. */
export declare function validateReviewState(events: unknown, reported: unknown, ledger: PlaybookEffectLedger): ReviewState;
/** Omit empty review fields when writing a snapshot or transfer. */
export declare function compactReviewState({ reviewEvents, reportedReviewEvents }: ReviewState): Partial<ReviewState>;
/** Append immutable attempt events in order, acknowledging exact repeats. */
export declare function mergeReviewEvents(base: readonly ReviewEvent[], batch: unknown, ledger: PlaybookEffectLedger): readonly ReviewEvent[];
/** Keep the outstanding evidence in acceptance order, including due local delivery. */
export declare function owedReviewEvents(events: readonly ReviewEvent[], reported: readonly ReviewEventIdentity[]): readonly ReviewEvent[];
export {};
