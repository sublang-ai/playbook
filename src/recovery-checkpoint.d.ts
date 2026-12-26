import type { PlaybookFailureCause, PlaybookNoOutcomeReply, PlaybookRuntimeSnapshot, PlaybookStepRecord } from './runtime.js';
type StoppedStep = Pick<PlaybookRuntimeSnapshot, 'recoveryCheckpoint' | 'roleResumeTokens'> & Partial<Pick<PlaybookRuntimeSnapshot, 'pendingBossQuestions'>>;
/**
 * recovery-3: a player's conversation is missing where it asked the pending
 * question or its call already had an exchange, and none is held; going on
 * then begins a new one.
 */
export declare function conversationIsMissing({ recoveryCheckpoint, roleResumeTokens, pendingBossQuestions }: StoppedStep): boolean;
/**
 * recovery-33: whether a stopped step may go on without Boss. The engine
 * refuses an `automatic` continuation by it, and the shell starts none
 * without it.
 */
export declare function goesOnWithoutBoss(stopped: StoppedStep, assessesReply: boolean, cause?: PlaybookFailureCause): boolean;
/** What the `no-outcome` cause records of a reply (call-continuation-7). */
export type PlaybookNoOutcomeEvidence = {
    readonly reply: PlaybookNoOutcomeReply;
    readonly account?: string;
};
/** call-continuation-7: what the stop of a call whose last reply is no outcome says. */
export declare function noOutcomeMessage({ reply, account }: PlaybookNoOutcomeEvidence): string;
/**
 * recovery-27: an interrupted position with what the journal holds of its
 * step: the accepted result, else the saved reply, and, where that reply was
 * read as no outcome, that stop in place of the interruption.
 */
export declare function withJournalledStep(position: PlaybookRuntimeSnapshot, { reply, backgroundTasks, result }: Pick<PlaybookStepRecord, 'reply' | 'backgroundTasks' | 'result'>): PlaybookRuntimeSnapshot;
export {};
