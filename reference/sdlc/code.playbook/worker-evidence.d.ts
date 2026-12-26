export declare const QUOTED_EVIDENCE_LIMIT = 400;
export declare const WORKER_REPORT_LIMIT = 8192;
export declare const WORKER_REPORT_TOTAL_LIMIT = 24576;
/** A report is what a player said, never proof of what it did. */
export declare function workerReportExcerpt(reply: string, playerId: string): string | undefined;
/**
 * The evidence one supplied report holds for relay (DR-113): the report as
 * supplied and the player's text it quotes, decoded from its JSON quoting, so
 * a relay of the player's own words stands in what was supplied.
 */
export declare function workerReportEvidence(report: string): readonly string[];
/**
 * The latest reports that fit the collection's bound (playbook-captain-79):
 * the ones a block supplies, and so the only ones a reply may quote.
 */
export declare function selectedWorkerReports(reports: readonly string[]): readonly string[];
export declare function workerRecoveryReportBlock(reports: readonly string[]): string | undefined;
export declare function workerReportBlock(reports: readonly string[]): string | undefined;
