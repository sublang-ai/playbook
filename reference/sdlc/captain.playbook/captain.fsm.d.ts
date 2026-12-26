export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
/** One entry of the host's immutable catalog of enabled callable playbooks (captain-10). */
export interface EnabledPlaybook {
    readonly id: string;
    readonly command: string;
    readonly intent: string;
}
/** Host-owned configuration, immutable for the session (captain-10, captain-30). */
export interface CaptainMachineInput {
    readonly enabledPlaybooks: readonly EnabledPlaybook[];
    readonly selfPlaybookId: string;
}
export type ControllerAction = 'respond' | 'resume' | 'start' | 'switch' | 'dismiss' | 'deliver' | 'runtime' | 'recover';
export type ControllerActingAction = Exclude<ControllerAction, 'respond'>;
/** An acting decision the host's deterministic command parse injects (captain-33). */
export type ControllerActingDecision = {
    readonly action: 'resume';
    readonly playbookId: string;
} | {
    readonly action: 'start';
    readonly playbookId: string;
    readonly input: string;
    readonly attachmentIds?: readonly string[];
} | {
    readonly action: 'switch';
    readonly playbookId: string;
    readonly input: string;
    readonly attachmentIds?: readonly string[];
} | {
    readonly action: 'dismiss';
} | {
    readonly action: 'deliver';
    readonly attachmentIds?: readonly string[];
} | {
    readonly action: 'runtime';
    readonly actionId: string;
} | {
    readonly action: 'recover';
};
export type ControllerSettlementStatus = 'ok' | 'rejected' | 'failed';
/** The optional structured receipt of a settlement (captain-36). */
export type ControllerReceipt = {
    readonly [key: string]: JsonValue;
} & {
    readonly disposition: string;
};
/** The settlement the controller port returns for one submitted selection (captain-36). */
export interface ControllerSettlement {
    readonly status: ControllerSettlementStatus;
    readonly outcomeReport: JsonValue;
    readonly rejectionReason?: string;
    readonly receipt?: ControllerReceipt;
    readonly leafState: JsonValue;
}
/** The only parts of a settlement the machine retains (captain-38). */
export interface ControllerEvidence {
    readonly status: ControllerSettlementStatus;
    readonly outcomeReport: JsonValue;
    readonly rejectionReason?: string;
    readonly receipt?: {
        readonly disposition: string;
        readonly reason?: string;
        readonly error?: {
            readonly name: string;
            readonly message: string;
        };
    };
    readonly leafState: JsonValue;
}
export interface JsonError {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
}
export type CaptainStateId = 'deciding' | 'answeringCommand' | 'closing';
export interface CaptainInput {
    readonly stateId: CaptainStateId;
    readonly sourceItem: string;
    readonly prompt: string;
    readonly result: Readonly<Record<string, string>>;
    /** Every Captain call of this playbook is tool-free (captain-29). */
    readonly allowedTools: readonly [];
    /** The exact Boss text of the current turn (captain-11). */
    readonly bossText?: string;
    /** Present only on a parse-resolved acting turn: no decision call occurs (captain-33). */
    readonly parsedDecision?: ControllerActingDecision;
    /** Present only on the closing reply: the retained settlement evidence (captain-3). */
    readonly settlement?: ControllerEvidence;
}
export type CaptainOutput = {
    readonly guard: 'respond';
    readonly text: string;
} | {
    readonly guard: 'resume';
    readonly playbookId: string;
    readonly settlement: ControllerSettlement;
} | {
    readonly guard: 'start';
    readonly playbookId: string;
    readonly input: string;
    readonly attachmentIds?: readonly string[];
    readonly settlement: ControllerSettlement;
} | {
    readonly guard: 'switch';
    readonly playbookId: string;
    readonly input: string;
    readonly attachmentIds?: readonly string[];
    readonly settlement: ControllerSettlement;
} | {
    readonly guard: 'dismiss';
    readonly settlement: ControllerSettlement;
} | {
    readonly guard: 'deliver';
    readonly attachmentIds?: readonly string[];
    readonly settlement: ControllerSettlement;
} | {
    readonly guard: 'runtime';
    readonly actionId: string;
    readonly settlement: ControllerSettlement;
} | {
    readonly guard: 'recover';
    readonly settlement: ControllerSettlement;
} | {
    readonly guard: 'done';
};
export type CaptainEvent = {
    readonly type: 'BOSS_TURN';
    readonly bossText: string;
} | {
    readonly type: 'PARSED_RESPOND';
    readonly bossText: string;
} | {
    readonly type: 'PARSED_ACTION';
    readonly bossText: string;
    readonly decision: ControllerActingDecision;
} | {
    readonly type: 'SHUTDOWN';
};
export interface CaptainContext {
    readonly enabledPlaybooks: readonly EnabledPlaybook[];
    readonly selfPlaybookId: string;
    readonly bossText?: string;
    readonly parsedDecision?: ControllerActingDecision;
    readonly settlement?: ControllerEvidence;
    readonly lastError?: JsonError;
}
/** This playbook declares no parallel group. */
export declare const concurrentRoleSets: readonly (readonly string[])[];
/** Strict JSON validation: plain data only, no cycles, holes, accessors, or symbols. */
export declare function isJsonValue(value: unknown): value is JsonValue;
export declare const captainMachine: import("xstate").StateMachine<CaptainContext, {
    readonly type: "BOSS_TURN";
    readonly bossText: string;
} | {
    readonly type: "PARSED_RESPOND";
    readonly bossText: string;
} | {
    readonly type: "PARSED_ACTION";
    readonly bossText: string;
    readonly decision: ControllerActingDecision;
} | {
    readonly type: "SHUTDOWN";
}, {
    [x: string]: import("xstate").ActorRefFromLogic<import("xstate").PromiseActorLogic<CaptainOutput, CaptainInput, import("xstate").EventObject>> | undefined;
}, {
    src: "captain";
    logic: import("xstate").PromiseActorLogic<CaptainOutput, CaptainInput, import("xstate").EventObject>;
    id: string | undefined;
}, {
    type: "recordSettlement";
    params: {
        readonly action: ControllerActingAction;
    };
} | {
    type: "beginUndecidedTurn";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "beginParsedActingTurn";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberMalformedOutput";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberCaptainError";
    params: import("xstate").NonReducibleUnknown;
}, {
    type: "actingSelected";
    params: {
        readonly action: ControllerActingAction;
    };
} | {
    type: "undecidedTurn";
    params: unknown;
} | {
    type: "parsedRespondTurn";
    params: unknown;
} | {
    type: "parsedActingTurn";
    params: unknown;
} | {
    type: "respondSelected";
    params: unknown;
} | {
    type: "behaviorDone";
    params: unknown;
}, never, "failed" | "ready" | "deciding" | "answeringCommand" | "closing" | "shutdown", string, CaptainMachineInput, import("xstate").NonReducibleUnknown, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "captain";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly deciding: {
            id: "deciding";
        };
        readonly answeringCommand: {
            id: "answeringCommand";
        };
        readonly closing: {
            id: "closing";
        };
        readonly failed: {
            id: "failed";
        };
        readonly shutdown: {
            id: "shutdown";
        };
    };
}>;
