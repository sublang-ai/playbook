import type { PlaybookCallResult } from '@sublang/playbook/runtime';
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
export type MergePolicy = 'repository' | 'merge' | 'squash' | 'rebase';
export type MergeAction = MergePolicy | 'confirm-only';
export type RetainedFailure = 'checksFailed' | 'fixFailed' | 'fixNotPublished';
export type ResumableStateId = 'opening' | 'diagnosis';
export type InterruptTargetId = 'opening' | 'diagnosis';
export interface PendingBossQuestion {
    questionId: ResumableStateId;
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
export interface RepairRecord {
    readonly publishedHead: string;
    readonly diagnosis: string;
    readonly finalEvaluatedRevision: string;
}
export type PrOutcome = 'notPublished' | 'checksFailed' | 'fixFailed' | 'fixNotPublished' | 'mergeUnconfirmed' | 'mergedLocalUpdated' | 'mergedLocalNotUpdated';
export interface PrContext {
    callerInput?: string;
    openingOutcome?: 'opened' | 'reportedMerged';
    pullRequest?: string;
    pullRequestUrl?: string;
    pullRequestRepository?: string;
    pullRequestBase?: string;
    deliveryBranch?: string;
    mergePolicy?: MergePolicy;
    openingReport?: string;
    publishedHead?: string;
    originalEvaluatedRevision?: string;
    waitedHead?: string;
    diagnosis?: string;
    actionableAccepted?: boolean;
    reviewedFixHead?: string;
    repairHistory: readonly RepairRecord[];
    mergeAction?: MergeAction;
    retainedFailure?: RetainedFailure;
    childResult?: JsonValue;
    notPublishedReport?: string;
    outcome?: PrOutcome;
    pendingBossQuestion?: PendingBossQuestion;
    bossReply?: string;
    lastError?: JsonValue;
}
export type PrMachineInput = Readonly<Record<string, never>>;
export type PrEvent = {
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
export type PrOutput = {
    status: 'not-merged';
    reason: 'not-published';
    coderOutput: string;
} | {
    status: 'not-merged';
    reason: 'checks-failed';
    pullRequest: string;
    pullRequestUrl: string;
    coderOutput?: string;
} | {
    status: 'not-merged';
    reason: 'fix-failed';
    pullRequest: string;
    pullRequestUrl: string;
    childResult: JsonValue;
} | {
    status: 'not-merged';
    reason: 'fix-not-published';
    pullRequest: string;
    pullRequestUrl: string;
} | {
    status: 'merge-unconfirmed';
    pullRequest: string;
    pullRequestUrl: string;
} | {
    status: 'merged';
    pullRequest: string;
    pullRequestUrl: string;
    localDefaultUpdated: boolean;
};
interface PlayerInputBase {
    stateId: ResumableStateId;
    role: 'coder';
    sourceItem: string;
    prompt: string;
    result: Readonly<Record<string, string>>;
    callerInput: string | undefined;
    pendingBossQuestion?: PendingBossQuestion;
    bossReply?: string;
}
export interface OpeningPlayerInput extends PlayerInputBase {
    stateId: 'opening';
    publishedHead: string | undefined;
}
export interface DiagnosisPlayerInput extends PlayerInputBase {
    stateId: 'diagnosis';
    openingReport: string | undefined;
    originalEvaluatedRevision: string | undefined;
    pullRequestUrl: string | undefined;
    pullRequest: string | undefined;
    pullRequestRepository: string | undefined;
    pullRequestBase: string | undefined;
    deliveryBranch: string | undefined;
    publishedHead: string | undefined;
    repairHistory: string;
}
export type PlayerInput = OpeningPlayerInput | DiagnosisPlayerInput;
export type PlayerOutput = {
    guard: 'opened';
    coderOutput: string;
    pullRequest: number | string;
    pullRequestUrl: string;
    pullRequestRepository: string;
    pullRequestBase: string;
    deliveryBranch: string;
    mergePolicy: MergePolicy;
} | {
    guard: 'reportedMerged';
    coderOutput: string;
    pullRequest: number | string;
    pullRequestUrl: string;
    pullRequestRepository: string;
    pullRequestBase: string;
    deliveryBranch: string;
} | {
    guard: 'notPublished';
    coderOutput: string;
} | {
    guard: 'reportedMerged';
    coderOutput: string;
} | {
    guard: 'actionable';
    coderOutput: string;
} | {
    guard: 'waitAgain';
    coderOutput: string;
} | {
    guard: 'blocked';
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
    guard: 'headRead';
    exitStatus: number;
    stdout: string;
} | {
    guard: 'headNotRead';
    exitStatus: number;
    stdout: string;
} | {
    guard: 'checksPassed';
    exitStatus: number;
} | {
    guard: 'checksFailed';
    exitStatus: number;
} | {
    guard: 'fixPublished';
    exitStatus: number;
} | {
    guard: 'fixNotPublished';
    exitStatus: number;
} | {
    guard: 'merged';
    exitStatus: number;
} | {
    guard: 'mergeRefused';
    exitStatus: number;
} | {
    guard: 'localDefaultUpdated';
    exitStatus: number;
} | {
    guard: 'localDefaultNotUpdated';
    exitStatus: number;
};
export interface PlaybookInput {
    stateId: string;
    playbookId: string;
    text: string;
    sourceItem?: string;
}
export type PlaybookOutput = JsonValue | undefined;
export declare const concurrentRoleSets: readonly (readonly string[])[];
export declare function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined;
export declare const prMachine: import("xstate").StateMachine<PrContext, {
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
    [x: string]: import("xstate").ActorRefFromLogic<import("xstate").PromiseActorLogic<PlayerOutput, PlayerInput, import("xstate").EventObject>> | import("xstate").ActorRefFromLogic<import("xstate").PromiseActorLogic<ScriptOutput, ScriptInput, import("xstate").EventObject>> | import("xstate").ActorRefFromLogic<import("xstate").PromiseActorLogic<PlaybookOutput, PlaybookInput, import("xstate").EventObject>> | undefined;
}, {
    src: "player";
    logic: import("xstate").PromiseActorLogic<PlayerOutput, PlayerInput, import("xstate").EventObject>;
    id: string | undefined;
} | {
    src: "script";
    logic: import("xstate").PromiseActorLogic<ScriptOutput, ScriptInput, import("xstate").EventObject>;
    id: string | undefined;
} | {
    src: "playbook";
    logic: import("xstate").PromiseActorLogic<PlaybookOutput, PlaybookInput, import("xstate").EventObject>;
    id: string | undefined;
}, {
    type: "playbook.acceptedOutcome";
    params: {
        source: string;
        target: string;
        acceptedOutcome: string;
    };
} | {
    type: "playbook.deliveryMilestone";
    params: JsonValue;
} | {
    type: "rememberBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "prepareInterrupt";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberError";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "discardMergeContext";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "startRun";
    params: import("xstate").NonReducibleUnknown;
}, {
    type: "canResume";
    params: {
        stateId: ResumableStateId;
    };
} | {
    type: "canInterrupt";
    params: {
        targetId: InterruptTargetId;
    };
} | {
    type: "hasIntent";
    params: unknown;
}, never, "failed" | "awaitBossReply" | "ready" | "diagnosis" | "readHead" | "checksFailed" | "fixFailed" | "fixNotPublished" | "opening" | "notPublished" | "mergeUnconfirmed" | "mergedLocalUpdated" | "mergedLocalNotUpdated" | "checkWait" | "confirmMerge" | "repair" | "publishFix" | "localUpdate", string, Readonly<Record<string, never>>, {
    status: "not-merged";
    reason: "not-published";
    coderOutput: string;
} | {
    status: "not-merged";
    reason: "checks-failed";
    pullRequest: string;
    pullRequestUrl: string;
    coderOutput?: string;
} | {
    status: "not-merged";
    reason: "fix-failed";
    pullRequest: string;
    pullRequestUrl: string;
    childResult: JsonValue;
} | {
    status: "not-merged";
    reason: "fix-not-published";
    pullRequest: string;
    pullRequestUrl: string;
} | {
    status: "merge-unconfirmed";
    pullRequest: string;
    pullRequestUrl: string;
} | {
    status: "merged";
    pullRequest: string;
    pullRequestUrl: string;
    localDefaultUpdated: boolean;
}, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "pr";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly opening: {
            id: "opening";
        };
        readonly readHead: {
            id: "readHead";
        };
        readonly checkWait: {
            id: "checkWait";
        };
        readonly diagnosis: {
            id: "diagnosis";
        };
        readonly repair: {
            id: "repair";
        };
        readonly publishFix: {
            id: "publishFix";
        };
        readonly confirmMerge: {
            id: "confirmMerge";
        };
        readonly localUpdate: {
            id: "localUpdate";
        };
        readonly awaitBossReply: {
            id: "awaitBossReply";
        };
        readonly failed: {
            id: "failed";
        };
        readonly notPublished: {
            id: "notPublished";
        };
        readonly checksFailed: {
            id: "checksFailed";
        };
        readonly fixFailed: {
            id: "fixFailed";
        };
        readonly fixNotPublished: {
            id: "fixNotPublished";
        };
        readonly mergeUnconfirmed: {
            id: "mergeUnconfirmed";
        };
        readonly mergedLocalUpdated: {
            id: "mergedLocalUpdated";
        };
        readonly mergedLocalNotUpdated: {
            id: "mergedLocalNotUpdated";
        };
    };
}>;
export {};
