import { type ReviewEvent, type ReviewEventIdentity, type validateReviewState } from './review-events.js';
type LocalRecording = Extract<ReviewEvent, {
    kind: 'local-recorded';
}>;
interface ReviewReport {
    readonly lines: readonly string[];
    readonly localRecorded: readonly LocalRecording[];
    readonly reported: readonly ReviewEventIdentity[];
}
/** Project the reply and the corresponding changes to apply only on settlement. */
export declare function projectReviewReport(state: ReturnType<typeof validateReviewState>): ReviewReport;
export {};
