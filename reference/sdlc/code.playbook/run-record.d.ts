import type { PlaybookEffectLedger } from '../../../src/runtime.js';
/**
 * DR-112 §2–§3: a run's record read from the session's replay record
 * (troubleshooting-1), scoped to one run (troubleshooting-2), and the bounded
 * outline every decision digest carries (troubleshooting-5).
 *
 * The module is pure. The index folds replay envelopes incrementally and
 * keeps only what the outline needs — identities, state ids, roles, players,
 * results, causes, and script commands and exit statuses — never a prompt, a
 * final text, a player event, or a command's output.
 */
/** One replay envelope as the host's record read returns it (playbook-cli-74). */
export interface RunRecordEntry {
    readonly seq: number;
    readonly role?: string;
    readonly record: unknown;
}
/** What the host's read-only record dependency returns (troubleshooting-1). */
export interface RunRecordRead {
    readonly entries: readonly RunRecordEntry[];
    readonly incomplete?: boolean;
}
type CallPhase = 'started' | 'finished';
/** One event of one runtime session the outline reads. */
export type RunRecordEvent = {
    readonly kind: 'player';
    readonly seq: number;
    readonly sequence: number;
    readonly phase: CallPhase;
    readonly callId: string;
    readonly stateId?: string;
    readonly roleId?: string;
    readonly playerId?: string;
} | {
    readonly kind: 'captain';
    readonly seq: number;
    readonly sequence: number;
    readonly phase: CallPhase;
    readonly callId: string;
    readonly stateId?: string;
    readonly visible: boolean;
} | {
    readonly kind: 'nested';
    readonly seq: number;
    readonly sequence: number;
    readonly phase: CallPhase;
    readonly callId: string;
    readonly stateId?: string;
    readonly playbookId: string;
    readonly status?: string;
    readonly terminalKind?: string;
} | {
    readonly kind: 'outcome';
    readonly seq: number;
    readonly sequence: number;
    readonly source: string;
    readonly acceptedOutcome: string;
} | {
    readonly kind: 'transition';
    readonly seq: number;
    readonly sequence: number;
    readonly failed: boolean;
    readonly causeCode?: string;
    readonly waiting: boolean;
} | {
    readonly kind: 'script';
    readonly seq: number;
    /** The trace sequence of the run's status event for this step. */
    readonly sequence: number;
    readonly stateId: string;
    readonly command?: string;
    readonly exitStatus: number;
};
/** One runtime session as its trace identifies it. */
export interface RunRecordSession {
    readonly sessionId: string;
    readonly rootSessionId: string;
    readonly parentSessionId?: string;
    readonly parentCallId?: string;
    readonly depth: number;
    readonly playbookId: string;
    stateDescriptions?: Readonly<Record<string, string>>;
    adoption?: {
        readonly sourceSessionId: string;
        readonly sourceSequence?: number;
    };
    readonly events: RunRecordEvent[];
}
export interface RunRecordIndex {
    /** Fold `read`'s entries; an entry at or below `lastSeq` is skipped. */
    add(read: RunRecordRead): void;
    /** The last envelope sequence folded, the next read's `afterSeq`. */
    readonly lastSeq: number;
    /** Whether the latest read reported the record incomplete. */
    readonly incomplete: boolean;
    /** Entries carrying no run identity that no run's event places. */
    readonly unattributed: number;
    readonly sessions: ReadonlyMap<string, RunRecordSession>;
}
export declare function createRunRecordIndex(): RunRecordIndex;
/** One run's sessions, each with the last trace sequence that is the run's. */
export interface ScopedRun {
    readonly rootSessionId: string;
    readonly index: RunRecordIndex;
    /** By session id, the last of its trace sequences the run admits. */
    readonly bounds: ReadonlyMap<string, number>;
    /** An adoption named a source without a capture point. */
    readonly unattributableSource: boolean;
    /** An adoption named a source the record does not hold. */
    readonly missingSource: boolean;
}
/**
 * troubleshooting-2: the sessions that are one run's — the root's and its
 * descendants' entirely; an adoption's source up to its capture point, with
 * the source's own sources and the descendants whose call into them started
 * within that bound; a source named without a capture point is not the run's.
 */
export declare function scopeRun(index: RunRecordIndex, rootSessionId: string): ScopedRun;
/** The ledger facts' commits, or their absence, are the effect ledger's alone. */
export interface RunOutlineOptions {
    readonly ledger: PlaybookEffectLedger;
    /** The leaf's current failure cause code; it prevails for the run's last step. */
    readonly liveFailure?: {
        readonly code: string;
        readonly sessionId?: string;
    };
    /** The bounded, escaped one-line rendering of a value the shell did not author. */
    readonly quote: (value: string) => string;
    /** How a called playbook is named, by its id. */
    readonly describePlaybook?: (playbookId: string) => string;
}
/** The outline's bound in rendered characters (troubleshooting-5). */
export declare const RUN_OUTLINE_LIMIT = 8192;
export declare const NO_PUBLISHED_DESCRIPTION = "a step with no published description";
/**
 * troubleshooting-5: the run's steps in record order, one line each — name,
 * who acted, result or failure cause code, and the commits the effect ledger
 * proves — with what the record lacks stated in fixed words
 * (troubleshooting-4). `undefined` while the run has no step and nothing is
 * missing.
 */
export declare function renderRunOutline(scoped: ScopedRun, options: RunOutlineOptions): string | undefined;
export {};
