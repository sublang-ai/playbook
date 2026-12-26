export type ResumableStateId = 'inspecting';
export type BossQuestionAsker = {
    readonly kind: 'captain';
} | {
    readonly kind: 'role';
    readonly roleId: string;
};
export interface PendingBossQuestion {
    readonly questionId: string;
    readonly resumeStateId: ResumableStateId;
    readonly sourceItem: string;
    readonly asker: BossQuestionAsker;
    readonly question: string;
}
export interface NormalizedError {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
}
/** Machine input: optional seeds only; the entry event supplies the request. */
export interface InspectMachineInput {
    readonly inspectionRequest?: string;
    readonly discussionContext?: string;
}
/** Terminal result of `inspect` (inspect-4, inspect-5). */
export type InspectMachineOutput = {
    readonly status: 'complete';
    readonly report: string;
} | {
    readonly status: 'unavailable';
    readonly report: string;
};
export interface InspectContext {
    inspectionRequest: string | undefined;
    discussionContext: string;
    status: 'complete' | 'unavailable' | undefined;
    report: string | undefined;
    pendingBossQuestion: PendingBossQuestion | undefined;
    bossReply: string | undefined;
    lastError: NormalizedError | undefined;
}
export type InspectEvent = {
    type: 'BOSS_INTENT';
    inspectionRequest: string;
    discussionContext?: string;
} | {
    type: 'BOSS_INTERRUPT';
    targetId: 'inspecting';
} | {
    type: 'BOSS_REPLY';
    answer: string;
    questionId?: string;
};
export interface PlayerInput {
    readonly stateId: string;
    readonly role: string;
    readonly sourceItem: string;
    readonly prompt: string;
    readonly result: Readonly<Record<string, string>>;
    readonly inspectionRequest: string | undefined;
    readonly discussionContext: string;
    readonly pendingBossQuestion?: PendingBossQuestion;
    readonly bossReply?: string;
}
export type PlayerOutput = {
    readonly guard: 'completed';
    readonly status: 'complete';
    readonly report: string;
} | {
    readonly guard: 'unavailable';
    readonly status: 'unavailable';
    readonly report: string;
} | {
    readonly guard: 'needsBossReply';
    readonly question: string;
};
/** No parallel group is declared. */
export declare const concurrentRoleSets: readonly (readonly string[])[];
export declare const inspectMachine: import("xstate").StateMachine<InspectContext, {
    type: "BOSS_INTENT";
    inspectionRequest: string;
    discussionContext?: string;
} | {
    type: "BOSS_INTERRUPT";
    targetId: "inspecting";
} | {
    type: "BOSS_REPLY";
    answer: string;
    questionId?: string;
}, {
    [x: string]: import("xstate").ActorRefFromLogic<import("xstate").PromiseActorLogic<PlayerOutput, PlayerInput, import("xstate").EventObject>> | undefined;
}, {
    src: "player";
    logic: import("xstate").PromiseActorLogic<PlayerOutput, PlayerInput, import("xstate").EventObject>;
    id: string | undefined;
}, {
    type: "playbook.acceptedOutcome";
    params: {
        source: string;
        target: string;
        acceptedOutcome: string;
    };
} | {
    type: "rememberMalformedOutput";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "setPendingBossQuestion";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "clearBossReplyContext";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberInvalidReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberPlayerError";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "clearForRestart";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "startInspection";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberCompleted";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberUnavailable";
    params: import("xstate").NonReducibleUnknown;
}, {
    type: "canResume";
    params: {
        stateId: string;
    };
} | {
    type: "canInterruptTo";
    params: {
        targetId: string;
    };
} | {
    type: "hasInspectionRequest";
    params: unknown;
} | {
    type: "isCompleted";
    params: unknown;
} | {
    type: "isUnavailable";
    params: unknown;
} | {
    type: "isBossQuestion";
    params: unknown;
}, never, "failed" | "complete" | "awaitBossReply" | "ready" | "unavailable" | "inspecting", string, InspectMachineInput, {
    readonly status: "complete";
    readonly report: string;
} | {
    readonly status: "unavailable";
    readonly report: string;
}, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "inspect";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly inspecting: {
            id: "inspecting";
        };
        readonly awaitBossReply: {
            id: "awaitBossReply";
        };
        readonly failed: {
            id: "failed";
        };
        readonly complete: {
            id: "complete";
        };
        readonly unavailable: {
            id: "unavailable";
        };
    };
}>;
