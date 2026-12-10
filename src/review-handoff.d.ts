import type { PlaybookScriptConfirmation } from './runtime.js';
export interface ReviewReport {
    readonly sourceReviewId: string;
    readonly evaluatedRevision: string;
    readonly reviewerOutput: string;
}
export type ReviewHandoff = {
    readonly kind: 'review-design';
} | {
    readonly kind: 'review-implementation';
} | {
    readonly kind: 'verify-design';
    readonly report: ReviewReport;
    readonly firstImplementationCommit: string;
} | {
    readonly kind: 'design';
    readonly report: ReviewReport;
} | {
    readonly kind: 'implementation';
    readonly report: ReviewReport;
};
/** Read a recording declaration before the script checks whether its two pins agree. */
export declare function readScriptConfirmationPins(value: unknown, label?: string): PlaybookScriptConfirmation;
/** Frame a typed nested call, or escape an ordinary request with a reserved prefix. */
export declare function encodeReviewHandoff(target: string, request: string, handoff?: ReviewHandoff): string;
/** Decode once on typed nested entry, before the receiver processes request quotes. */
export declare function decodeReviewHandoff(target: string, text: string, pins?: {
    evaluatedRevision?: string;
    firstImplementationCommit?: string;
}): {
    request: string;
    handoff?: ReviewHandoff;
};
