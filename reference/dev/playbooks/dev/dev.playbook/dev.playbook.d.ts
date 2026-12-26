import { type XStatePromptIdentity, type PlaybookPlayerInput, type XStatePlaybookRuntimeFactory } from '@sublang/playbook/xstate-runtime';
export type { PlayerResult, PlayerCallOptions, PlayerSessionStore, CaptainResult, CaptainCallOptions, JsonValue, NormalizedError, PlaybookCallRequest, PlaybookCallResult, PlaybookCallStart, PlaybookStateValue, PlaybookState, PlaybookPendingCall, PlaybookRunResult, PlaybookRuntime, PlaybookRuntimeFactory, PlaybookRuntimeSnapshot, PlaybookSession, PlaybookPorts, PlaybookTraceEvent, PlaybookTraceType, PlaybookControlReceipt, PlaybookControlView, } from '@sublang/playbook/runtime';
export interface PlaybookRuntimeOptions {
    readonly "developmentRequest"?: string;
    readonly "runResults"?: string;
}
export declare function validateOptions(value: unknown): PlaybookRuntimeOptions;
export declare const _internal: {
    composePlayerPrompt: (input: PlaybookPlayerInput, promptIdentity: XStatePromptIdentity, resuming?: boolean) => string;
    RESUMABLE_STATE_IDS: ReadonlySet<string>;
    UNFINISHED_FINAL_STATE_IDS: ReadonlySet<string>;
    VERBATIM_PAYLOAD_FIELDS: ReadonlySet<string>;
};
declare const createPlaybookRuntime: XStatePlaybookRuntimeFactory<PlaybookRuntimeOptions, 4>;
export default createPlaybookRuntime;
