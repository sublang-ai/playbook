import type { PlaybookEffectLedger } from '../../../src/runtime.js';
import { type LedgerFact } from './ledger-facts.js';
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
    /** The call this exchange is one of, where the runtime names it. */
    readonly call?: string;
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
    readonly kind: 'judge';
    readonly seq: number;
    readonly sequence: number;
    readonly phase: CallPhase;
    readonly callId: string;
    readonly stateId?: string;
    readonly purpose?: string;
} | {
    readonly kind: 'transition';
    readonly seq: number;
    readonly sequence: number;
    readonly failed: boolean;
    readonly causeCode?: string;
    /** The failure cause as the transition recorded it, for its one renderer. */
    readonly cause?: unknown;
    /** The state the transition left, where it names one. */
    readonly from?: string;
    readonly waiting: boolean;
    /** The states whose questions wait, where each question names its own. */
    readonly asking?: readonly string[];
    /** The states active after the transition: several where steps run together. */
    readonly active: readonly string[];
    /** The state of the member whose failure failed its group, where the runtime names it. */
    readonly failedStateId?: string;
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
    /** The envelope sequence of this session's latest trace entry. */
    lastSeq: number;
    /** The state this session was last recorded in. */
    lastStateId?: string;
    /** This session's last settlement: a Boss input's, or an executed action's. */
    lastSettlement?: {
        readonly outcome: string;
        readonly terminalKind?: string;
    };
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
    /** Root session ids in order of first appearance in the record. */
    readonly roots: readonly string[];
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
/** One root of the record, as an investigation's reach reads it (troubleshooting-6). */
export interface RecordRoot {
    readonly sessionId: string;
    readonly playbookId: string;
    /** One-based, among the record's roots in order of first appearance. */
    readonly ordinal: number;
    /** The envelope sequence of the run's latest trace entry, its sessions' latest. */
    readonly lastSeq: number;
    readonly lastStateId?: string;
    readonly lastSettlement?: {
        readonly outcome: string;
        readonly terminalKind?: string;
    };
    /** A later session's adoption names this root as its source. */
    readonly adopted: boolean;
}
/**
 * The record's roots in order of first appearance, each with its ordinal and
 * the facts an investigation's reach reads; a root `exclude` names — the
 * session Captain's own, by its reserved playbook id — is neither listed nor
 * counted.
 */
export declare function recordRoots(index: RunRecordIndex, exclude?: (root: RunRecordSession) => boolean): readonly RecordRoot[];
/**
 * troubleshooting-6: while no run is engaged, the run that last ended in this
 * record short of success — among the roots, not one whose run went on under
 * an adopter, and not one whose last settlement reached a success terminal,
 * the one whose last trace entry is latest.
 */
export declare function endedRunWithinReach(roots: readonly RecordRoot[]): RecordRoot | undefined;
/** The roots one run's adoption lineage names: the root and each source it was adopted from. */
export declare function adoptionLineage(index: RunRecordIndex, rootSessionId: string): ReadonlySet<string>;
/**
 * troubleshooting-8: the failure the scoped run stands stopped on — the cause
 * of its latest transition, where that transition failed. A failure the run
 * went on from is its history, never why it stopped.
 */
export declare function lastRecordedFailure(scoped: ScopedRun): {
    readonly cause?: unknown;
} | undefined;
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
/** The player call start the record holds for a ledger boundary. */
interface BoundaryStart {
    readonly sessionId: string;
    readonly callId: string;
    /** The start's trace sequence within its session. */
    readonly sequence: number;
    /** The start's place in the record, which no other entry shares. */
    readonly seq: number;
}
/**
 * troubleshooting-2: receipts the record cannot place in this run or in the
 * other run that shares its session are counted, and what they prove is not
 * stated as this run's.
 */
export declare const unplacedReceiptsStatement: (count: number) => string;
/** What the effect ledger proves for one run, as every surface states it. */
export interface RunReceipts {
    /**
     * The ledger's facts that are the run's, each with the call the record
     * holds for the receipt that proves it, where it holds one.
     */
    readonly facts: readonly {
        readonly fact: LedgerFact;
        readonly start?: BoundaryStart;
    }[];
    /** The receipts under the run's sessions that the record cannot place. */
    readonly unplaced: number;
}
/**
 * troubleshooting-2: the one decision of which ledger facts are a run's.
 *
 * A session only one run records calls under gives its receipts to that run
 * by the session alone. A session an adopted run shares with its source —
 * the source is the effect owner of both, and the adopter's call ids start
 * afresh — gives each receipt to the call of the same owner, call id, state
 * and role, in order, and only where the record holds exactly one start for
 * each receipt of that identity: one start or receipt too many could hand a
 * receipt to the other run's call, so none of that identity is placed. A
 * placed receipt is the run's where its call started within the run's
 * bounds; one whose call started in a source the run adopted with no capture
 * point cannot be placed either.
 *
 * The effect owner of an adopted run is the first source of its adoptions. A
 * source the record does not hold is that owner where the ledger holds
 * receipts under it; where it holds none, the owner is a source of that
 * source, which the record cannot name. Any owner on the ledger may then be
 * that run's, so a receipt is paired with the starts of its call id, state
 * and role in any session, one to one. A run whose owner is named places or
 * counts only the receipts under that owner; one whose owner cannot be named,
 * those under every owner on the ledger.
 *
 * A fact is the run's where the receipt that states it is. A receipt of a
 * call's later exchange also carries what the call proved up to it, and the
 * call's own facts what its exchanges proved together: such a fact is the
 * run's that holds the last of those exchanges, and is not read while any of
 * them cannot be placed. What an exchange's own receipt states — its
 * commits, the movement of HEAD between its own observations, or the commit
 * it names at HEAD — is stated whatever the placement of the others.
 */
export declare function runReceipts(scoped: ScopedRun, ledger: PlaybookEffectLedger): RunReceipts;
/**
 * troubleshooting-5: the run's steps in record order, one line each — name,
 * who acted, result or failure cause code, and the commits the effect ledger
 * proves — with what the record lacks stated in fixed words
 * (troubleshooting-4). `undefined` while the run has no step and nothing is
 * missing.
 */
export declare function renderRunOutline(scoped: ScopedRun, options: RunOutlineOptions): string | undefined;
/** Each text of the record keeps its end within this bound (troubleshooting-8). */
export declare const RUN_RECORD_TEXT_LIMIT = 4000;
/** The `[Run record]` block's bound in characters. */
export declare const RUN_RECORD_LIMIT = 60000;
export interface RunRecordOptions extends RunOutlineOptions {
    /**
     * The reached run stopped on a judge's failure (troubleshooting-11): the
     * judge replies the trace records for that step's failed adjudication may
     * be quoted.
     */
    readonly judgeFailure?: boolean;
}
/** An investigation's evidence drawn from one whole read of the record. */
export interface RunRecordEvidence {
    /** The `[Run record]` block's body. */
    readonly text: string;
    /**
     * Every full text a diagnosis may quote (troubleshooting-11): a player
     * call's prompt and final text, a visible Captain step's, a script's command
     * and output, and the stopped step's judge replies under a judge's failure.
     */
    readonly quotable: readonly string[];
    /** Each session, state, and call identifier the scoped record names. */
    readonly identifiers: {
        readonly sessions: readonly string[];
        readonly states: readonly string[];
        readonly calls: readonly string[];
    };
    /** What Boss told the run, oldest first, as `boss.input.received` holds it. */
    readonly boss: readonly string[];
}
/** The end of a text within the bound, headed by what it leaves out, as one quoted line. */
export declare function boundedRecordText(value: string, limit?: number): string;
/**
 * troubleshooting-1, -2, -8: the bounded rendering of one run's record for an
 * investigation, from a whole read of the host's record. The steps stand
 * latest first, each headed by its outline line, then each of its calls in
 * order — its prompt and its final text or error, labeled by whose it is —
 * and a script step's command, exit status, and recorded output. An entry is
 * admitted by the scope's session and trace-sequence bound; a script record by
 * the index's attribution. No session, call, or state identifier is rendered
 * outside an entry's own text.
 */
export declare function renderRunRecord(read: RunRecordRead, scoped: ScopedRun, options: RunRecordOptions): RunRecordEvidence;
export {};
