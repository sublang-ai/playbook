import { defaultComposeCaptainPrompt } from '@sublang/playbook/xstate-runtime';
import type { XStatePlaybookRuntimeFactory } from '@sublang/playbook/xstate-runtime';
import type { CaptainCallOptions, CaptainResult, PlaybookCallRequest, PlaybookCallResult, PlaybookCallStart, PlaybookPorts, PlaybookRunResult, PlaybookRuntime, PlaybookRuntimeFactory, PlaybookSession, PlaybookState, PlaybookStateValue, PlaybookTraceEvent, PlayerCallOptions, PlayerResult, PlayerSessionStore } from '@sublang/playbook/runtime';
import type { ControllerSettlement, EnabledPlaybook } from './captain.fsm.js';
export type { CaptainCallOptions, CaptainResult, PlaybookCallRequest, PlaybookCallResult, PlaybookCallStart, PlaybookPorts, PlaybookRunResult, PlaybookRuntime, PlaybookRuntimeFactory, PlaybookSession, PlaybookState, PlaybookStateValue, PlaybookTraceEvent, PlayerCallOptions, PlayerResult, PlayerSessionStore, };
export type { EnabledPlaybook };
/** One validated selection of a turn, as the controller port takes it. */
export type CaptainControllerSelection = {
    action: 'respond';
    text: string;
} | {
    action: 'resume';
    playbookId: string;
} | {
    action: 'start' | 'switch';
    playbookId: string;
    input: string;
    attachmentIds?: readonly string[];
} | {
    action: 'dismiss' | 'recover';
} | {
    action: 'deliver';
    attachmentIds?: readonly string[];
} | {
    action: 'runtime';
    actionId: string;
};
/** The host's deterministic command-parse resolution of one Boss turn. */
export type CaptainParsedResolution = {
    kind: 'respond';
} | {
    kind: 'action';
    decision: Extract<CaptainControllerSelection, {
        action: 'resume' | 'start' | 'switch' | 'deliver';
    }>;
} | {
    kind: 'shutdown';
};
export interface SettlementReceiptEvidence {
    disposition: 'executed' | 'rejected' | 'failed';
    reason?: string;
    error?: {
        name: string;
        message: string;
    };
}
/** The settlement the host returns for one submitted selection. */
export interface SettlementEvidence {
    status: 'ok' | 'rejected' | 'failed';
    facts: readonly string[];
    reason?: string;
    receipt?: SettlementReceiptEvidence;
    leafStateSummary?: string;
}
/** The host-supplied controller port: the one live member of the options. */
export interface CaptainControllerPort {
    submit(selection: CaptainControllerSelection, signal: AbortSignal): Promise<SettlementEvidence>;
    resolveParsedTurn?(text: string): CaptainParsedResolution | undefined;
}
export interface PlaybookRuntimeOptions {
    enabledPlaybooks: readonly EnabledPlaybook[];
    controller: CaptainControllerPort;
}
/**
 * Validates the configured options without constructing a runtime. Every
 * member but the live controller port is captured as detached plain JSON; the
 * port's shape is checked and its reference kept.
 */
export declare function validateOptions(value: unknown): PlaybookRuntimeOptions;
type SelectionParse = {
    readonly selection: CaptainControllerSelection;
} | {
    readonly fault: string;
};
declare function parseDecisionReply(reply: string, declared: Readonly<Record<string, string>>, catalog: readonly EnabledPlaybook[], selfPlaybookId: string): SelectionParse;
/** The one corrective re-ask: the rejection reason and the restated reply contract. */
declare function composeCorrectivePrompt(prompt: string, fault: string): string;
/**
 * Validates the host's settlement in exactly the `SettlementEvidence` form and
 * returns it as the settlement the decision state's result carries. Any other
 * form is a control-plane failure.
 */
declare function settlementFromEvidence(value: unknown): ControllerSettlement;
export declare const createPlaybookRuntime: XStatePlaybookRuntimeFactory<PlaybookRuntimeOptions, 4>;
export default createPlaybookRuntime;
export declare const _internal: {
    composeCaptainPrompt: typeof defaultComposeCaptainPrompt;
    composeCorrectivePrompt: typeof composeCorrectivePrompt;
    parseDecisionReply: typeof parseDecisionReply;
    settlementFromEvidence: typeof settlementFromEvidence;
    VERBATIM_PAYLOAD_FIELDS: ReadonlySet<string>;
    UNFINISHED_FINAL_STATE_IDS: ReadonlySet<string>;
};
