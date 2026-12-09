import type { PlaybookEffectLedger, PlaybookRecoveryCheckpoint, PlaybookScriptConfirmation } from '../../../src/runtime.js';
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
/** Validate saved review history and the identities a settled reply delivered. */
export declare function validateReviewState(events: unknown, reported: unknown, ledger: PlaybookEffectLedger): ReviewState;
/** Omit empty review fields when writing a snapshot or transfer. */
export declare function compactReviewState({ reviewEvents, reportedReviewEvents }: ReviewState): Partial<ReviewState>;
/** Append immutable attempt events in order, acknowledging exact repeats. */
export declare function mergeReviewEvents(base: readonly ReviewEvent[], batch: unknown, ledger: PlaybookEffectLedger): readonly ReviewEvent[];
/** Keep the outstanding evidence in acceptance order, including due local delivery. */
export declare function owedReviewEvents(events: readonly ReviewEvent[], reported: readonly ReviewEventIdentity[]): readonly ReviewEvent[];
export {};
