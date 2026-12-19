import type { PlaybookDeliveryRecord, PlaybookEffectLedger } from '../../../src/runtime.js';
interface DeliveryCommit {
    readonly oid: string;
    readonly standing: 'made' | 'gained' | 'already-at';
    readonly branch?: string;
}
export interface DeliveryProjection {
    readonly rootSessionId: string;
    readonly command: string;
    readonly complete: boolean;
    readonly milestones: PlaybookDeliveryRecord['milestones'];
    readonly commits: readonly DeliveryCommit[];
}
/**
 * DR-115 §2: the piece of evidence a fact is read from, named under its own
 * kind — a boundary's complete receipts, a logical operation's complete
 * `logicalReceipt`, or a boundary's `namedCommit`.
 */
export interface LedgerFactEvidence {
    readonly kind: 'boundaries' | 'operations' | 'named';
    readonly id: string;
}
/** One fact the effect ledger proves (CAPTAIN-83, CAPTAIN-65). */
export interface LedgerFact {
    readonly evidence: LedgerFactEvidence;
    readonly kind: 'commit' | 'carried';
    /** The deterministic Boss-visible line the reply carries (DR-090 §5). */
    readonly line: string;
    /** The sentence a settlement fact or a shell-composed reply lists. */
    readonly statement: string;
    /** The commits a commit fact lists, oldest first, where it lists any. */
    readonly commits?: readonly string[];
}
/** At most this many commits or paths are listed per list. */
export declare const LEDGER_FACT_LIST_LIMIT = 24;
/** A commit fact's line listing only the latest `count` of its commits, `count` within the list limit. */
export declare function latestCommitsLine(fact: LedgerFact, count: number): string;
/**
 * DR-115: every fact the effect ledger proves, in boundary order — a
 * boundary's commit fact, its named-commit fact, then its carried-change
 * fact, a logical operation's own following those of its last boundary. The
 * reading is pure: the same ledger yields the same facts under the same
 * evidence identities in any process, before and after a restore.
 *
 * `unplaced` names boundaries a reader cannot place in one run
 * (troubleshooting-2). Such a boundary states nothing, and neither does what
 * a call's exchanges prove together while one of them is unplaced — a later
 * boundary's `callReceipt` and the operation's own receipt; each other
 * boundary still states what its own receipt proves.
 */
export declare function readLedgerFacts(ledger: PlaybookEffectLedger, unplaced?: ReadonlySet<string>): readonly LedgerFact[];
/** Current request proof, in milestone and receipt order (delivered-runs-2). */
export declare function projectDelivery(rootSessionId: string, command: string, record: PlaybookDeliveryRecord | undefined, ledger: PlaybookEffectLedger): DeliveryProjection | undefined;
/** Bounded delivery lines for a stop or a normal finish (delivered-runs-3, -9). */
export declare function renderDelivery(projection: Pick<DeliveryProjection, 'command' | 'milestones' | 'commits'>): string[];
/** DR-115 §3: the identities, by kind, of the evidence a settled reply carried. */
export interface ReportedEvidence {
    readonly boundaries: readonly string[];
    readonly operations: readonly string[];
    readonly named: readonly string[];
}
export declare function emptyReportedEvidence(): ReportedEvidence;
/** Whether `reported` names `evidence` under its own kind. */
export declare function isReportedEvidence(reported: ReportedEvidence, evidence: LedgerFactEvidence): boolean;
/** `reported` with every piece of `evidence` added, each list in first-seen order. */
export declare function addReportedEvidence(reported: ReportedEvidence, evidence: readonly LedgerFactEvidence[]): ReportedEvidence;
/**
 * CAPTAIN-41: the `reportedEvidence` a snapshot from a release before it
 * reads from its `presentedEffectPrefix`, its omission meaning the ledger's
 * boundary count, against the ledger as that snapshot's writer left it — no
 * named commit, each complete operation whose last boundary lies before the
 * prefix, and each complete boundary before it that belongs to no logical
 * operation or to one so named.
 */
export declare function legacyReportedEvidence(ledger: PlaybookEffectLedger, presentedEffectPrefix?: number): ReportedEvidence;
/**
 * CAPTAIN-41: the intrinsic rule for `reportedEvidence` against its ledger —
 * three lists of unique identities, `boundaries` naming complete boundaries,
 * `operations` operations with a complete `logicalReceipt`, and `named`
 * boundaries that record `namedCommit`. Returns a detached copy.
 */
export declare function assertReportedEvidence(value: unknown, ledger: PlaybookEffectLedger, label?: string): ReportedEvidence;
export {};
