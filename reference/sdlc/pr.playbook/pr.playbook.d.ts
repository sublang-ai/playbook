import { type XStatePromptIdentity, type PlaybookPlayerInput, type XStateRepositoryCapability, type XStatePlaybookRuntimeConstruction, type XStatePlaybookRuntimeFactory } from '@sublang/playbook/xstate-runtime';
import type { PlaybookEffectLedgerCapability } from '@sublang/playbook/runtime';
export type { PlayerResult, PlayerCallOptions, PlayerSessionStore, CaptainResult, CaptainCallOptions, JsonValue, NormalizedError, PlaybookCallRequest, PlaybookCallResult, PlaybookCallStart, PlaybookStateValue, PlaybookState, PlaybookPendingCall, PlaybookRunResult, PlaybookRuntime, PlaybookRuntimeFactory, PlaybookRuntimeSnapshot, PlaybookSession, PlaybookPorts, PlaybookTraceEvent, PlaybookTraceType, PlaybookControlReceipt, PlaybookControlView, } from '@sublang/playbook/runtime';
export interface PlaybookRuntimeOptions {
    readonly "cwd"?: string;
}
interface PrHostAuthority {
    readonly playbookId: string;
    readonly artifactSchema: 3;
    readonly cwd: string;
    readonly sessionId: string;
    readonly leaseOwnerToken: string;
    readonly canonicalWorktree: {
        readonly worktree: string;
        readonly gitDir: string;
    };
    readonly requiredRoleIds: readonly string[];
    readonly concurrentRoleSets: readonly (readonly string[])[];
}
export type PlaybookHostCapabilities = {
    readonly authority: PrHostAuthority;
    readonly repository: XStateRepositoryCapability;
    readonly effectLedger: PlaybookEffectLedgerCapability;
    readonly preparePlayerEntry?: (entry: {
        readonly sourceStateId: string;
        readonly signal: AbortSignal;
    }) => Promise<void>;
};
export declare function validateOptions(value: unknown): PlaybookRuntimeOptions;
export declare const _internal: {
    composePlayerPrompt: (input: PlaybookPlayerInput, promptIdentity: XStatePromptIdentity, resuming?: boolean) => string;
    RESUMABLE_STATE_IDS: ReadonlySet<string>;
    UNFINISHED_FINAL_STATE_IDS: ReadonlySet<string>;
    VERBATIM_PAYLOAD_FIELDS: ReadonlySet<string>;
};
declare const createPlaybookRuntime: XStatePlaybookRuntimeFactory<XStatePlaybookRuntimeConstruction<PlaybookRuntimeOptions, PlaybookHostCapabilities>, 3>;
export default createPlaybookRuntime;
