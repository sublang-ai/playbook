import type { PlaybookEffectBoundary } from '../../../src/runtime.js';
export declare const QUOTED_EVIDENCE_LIMIT = 400;
export declare const WORKER_REPORT_LIMIT = 8192;
export declare const WORKER_REPORT_TOTAL_LIMIT = 24576;
/** A report is presentation evidence, never proof of a repository effect. */
export declare function workerReportExcerpt(boundary: PlaybookEffectBoundary, playerId: string, acceptedOutcome: string): string | undefined;
/**
 * The evidence one supplied report holds for relay (DR-113): the report as
 * supplied and the player's text it quotes, decoded from its JSON quoting, so
 * a relay of the player's own words stands in what was supplied.
 */
export declare function workerReportEvidence(report: string): readonly string[];
export declare function workerRecoveryReportBlock(reports: readonly string[]): string | undefined;
export declare function workerReportBlock(reports: readonly string[]): string | undefined;
