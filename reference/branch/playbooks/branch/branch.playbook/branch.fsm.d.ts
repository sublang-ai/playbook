export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
/** `branch` takes no construction input: the caller's request arrives with the entry event. */
export type BranchMachineInput = Readonly<Record<string, never>>;
export type BranchOutput = {
    status: 'branched';
    branch: string;
    baseRevision: string;
    issueSummary: string;
} | {
    status: 'continued';
    branch: string;
    baseRevision: string;
    issueSummary: string;
} | {
    status: 'refused';
    coderOutput: string;
} | {
    status: 'refused';
    reason: 'new-branch-checks-failed' | 'continuation-checks-failed';
} | {
    status: 'checkout-unconfirmed';
    branch: string;
};
export type ResumableStateId = 'nameBranch';
export type InterruptTargetId = 'nameBranch';
export interface PendingBossQuestion {
    questionId: string;
    resumeStateId: ResumableStateId;
    sourceItem: string;
    asker: {
        kind: 'captain';
    } | {
        kind: 'role';
        roleId: string;
    };
    question: string;
}
export interface PlayerInput {
    stateId: string;
    role: 'coder';
    sourceItem: string;
    prompt: string;
    result: Readonly<Record<string, string>>;
    /** Backs the `<caller-input>` placeholder. */
    callerInput: string | undefined;
    pendingBossQuestion?: PendingBossQuestion;
    bossReply?: string;
}
export type PlayerOutput = {
    guard: 'newBranch';
    branch: string;
    issueNumber: number | string;
    issueSummary: string;
    deliveryRemote: string;
    deliveryRepository: string;
    deliveryBase: string;
} | {
    guard: 'continueBranch';
    branch: string;
    issueSummary: string;
    deliveryRemote: string;
    deliveryRepository: string;
    deliveryBase: string;
} | {
    guard: 'refused';
    coderOutput: string;
} | {
    guard: 'needsBossReply';
    question: string;
};
export interface ScriptInput {
    stateId: string;
    sourceItem: string;
    command: string;
    values: Readonly<Record<string, string | undefined>>;
    result: Readonly<Record<string, string>>;
    keepStdout?: true;
}
export type ScriptOutput = {
    guard: 'commitRead';
    exitStatus: number;
    stdout: string;
} | {
    guard: 'noCommit';
    exitStatus: number;
    stdout: string;
} | {
    guard: 'nameAvailable';
    exitStatus: number;
} | {
    guard: 'checksRefused';
    exitStatus: number;
} | {
    guard: 'branched';
    exitStatus: number;
} | {
    guard: 'checkoutUnconfirmed';
    exitStatus: number;
} | {
    guard: 'continued';
    exitStatus: number;
};
export interface BranchContext {
    /** The complete caller input, as received with the entry event. */
    callerInput?: string;
    /** The commit the HEAD read printed: the entry revision. Unset until that command succeeds. */
    baseRevision?: string;
    branch?: string;
    /** Unpadded decimal string, `0` denoting no issue; set for a new branch only. */
    issueNumber?: string;
    issueSummary?: string;
    deliveryRemote?: string;
    deliveryRepository?: string;
    deliveryBase?: string;
    /** The terminal result `branch` returns. */
    result?: BranchOutput;
    pendingBossQuestion?: PendingBossQuestion;
    bossReply?: string;
    lastError?: JsonValue;
}
export type BranchEvent = {
    type: 'BOSS_INTENT';
    bossIntent: string;
} | {
    type: 'BOSS_INTERRUPT';
    targetId: InterruptTargetId;
} | {
    type: 'BOSS_REPLY';
    answer: string;
    questionId?: string;
};
export declare const concurrentRoleSets: readonly (readonly string[])[];
export declare const branchMachine: import("xstate").StateMachine<BranchContext, {
    type: "BOSS_INTENT";
    bossIntent: string;
} | {
    type: "BOSS_INTERRUPT";
    targetId: InterruptTargetId;
} | {
    type: "BOSS_REPLY";
    answer: string;
    questionId?: string;
}, {
    [x: string]: import("xstate").ActorRefFromLogic<import("xstate").PromiseActorLogic<PlayerOutput, PlayerInput, import("xstate").EventObject>> | import("xstate").ActorRefFromLogic<import("xstate").PromiseActorLogic<ScriptOutput, ScriptInput, import("xstate").EventObject>> | undefined;
}, {
    src: "player";
    logic: import("xstate").PromiseActorLogic<PlayerOutput, PlayerInput, import("xstate").EventObject>;
    id: string | undefined;
} | {
    src: "script";
    logic: import("xstate").PromiseActorLogic<ScriptOutput, ScriptInput, import("xstate").EventObject>;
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
    type: "startRequest";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "setPendingBossQuestion";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "clearBossReplyContext";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberActorError";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "storeBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberInvalidReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "prepareInterrupt";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberBaseRevision";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberNewBranch";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberContinuation";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "returnCoderRefusal";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "returnBranched";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "returnContinued";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "returnNewBranchChecksFailed";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "returnContinuationChecksFailed";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "returnCheckoutUnconfirmed";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberHeadReadFailure";
    params: import("xstate").NonReducibleUnknown;
}, {
    type: "entryHasRequest";
    params: unknown;
} | {
    type: "branched";
    params: unknown;
} | {
    type: "continued";
    params: unknown;
} | {
    type: "commitRead";
    params: unknown;
} | {
    type: "noCommit";
    params: unknown;
} | {
    type: "nameAvailable";
    params: unknown;
} | {
    type: "checkoutUnconfirmed";
    params: unknown;
} | {
    type: "interruptTo";
    params: {
        targetId: InterruptTargetId;
    };
} | {
    type: "replyResumes";
    params: {
        stateId: ResumableStateId;
    };
} | {
    type: "newBranchChosen";
    params: unknown;
} | {
    type: "continuationChosen";
    params: unknown;
} | {
    type: "coderRefused";
    params: unknown;
} | {
    type: "coderAsksBoss";
    params: unknown;
} | {
    type: "newBranchChecksRefused";
    params: unknown;
} | {
    type: "continuationChecksRefused";
    params: unknown;
}, never, "failed" | "awaitBossReply" | "ready" | "readHead" | "branched" | "continued" | "nameBranch" | "checkoutUnconfirmed" | "checkNewBranch" | "verifyContinuation" | "refusedByCoder" | "createBranch" | "newBranchChecksFailed" | "continuationChecksFailed", string, Readonly<Record<string, never>>, {
    status: "branched";
    branch: string;
    baseRevision: string;
    issueSummary: string;
} | {
    status: "continued";
    branch: string;
    baseRevision: string;
    issueSummary: string;
} | {
    status: "refused";
    coderOutput: string;
} | {
    status: "refused";
    reason: "new-branch-checks-failed" | "continuation-checks-failed";
} | {
    status: "checkout-unconfirmed";
    branch: string;
}, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "branch";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly readHead: {
            id: "readHead";
        };
        readonly nameBranch: {
            id: "nameBranch";
        };
        readonly checkNewBranch: {
            id: "checkNewBranch";
        };
        readonly createBranch: {
            id: "createBranch";
        };
        readonly verifyContinuation: {
            id: "verifyContinuation";
        };
        readonly awaitBossReply: {
            id: "awaitBossReply";
        };
        readonly failed: {
            id: "failed";
        };
        readonly branched: {
            id: "branched";
        };
        readonly continued: {
            id: "continued";
        };
        readonly refusedByCoder: {
            id: "refusedByCoder";
        };
        readonly newBranchChecksFailed: {
            id: "newBranchChecksFailed";
        };
        readonly continuationChecksFailed: {
            id: "continuationChecksFailed";
        };
        readonly checkoutUnconfirmed: {
            id: "checkoutUnconfirmed";
        };
    };
}>;
