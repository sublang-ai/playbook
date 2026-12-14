import type { PlaybookEffectLedger, PlaybookRecoveryCheckpoint, PlaybookRuntimeSnapshot } from './runtime.js';
/** Read a validated, frozen snapshot against the ledger admitted for this start. */
export declare function restoredCheckpoint(snapshot: PlaybookRuntimeSnapshot, sessionId: string, adoption?: {
    sourceSessionId: string;
    ledger: PlaybookEffectLedger;
}): PlaybookRecoveryCheckpoint | undefined;
