import type { PlaybookCallResult } from '@sublang/playbook/runtime';
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
export type DevPath = 'code' | 'decideThenCode' | 'codeViaPullRequest' | 'decideThenCodeViaPullRequest';
export type ChildPlaybookId = 'branch' | 'decide' | 'code' | 'pr';
export type ResumableStateId = 'planning';
export type InterruptTargetId = never;
export interface PendingBossQuestion {
    readonly questionId: string;
    readonly resumeStateId: string;
    readonly sourceItem: string;
    readonly asker: {
        readonly kind: 'captain';
    } | {
        readonly kind: 'role';
        readonly roleId: string;
    };
    readonly question: string;
}
export interface NormalizedControlError {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
}
export interface PlayerInput {
    readonly stateId: string;
    readonly role: 'analyst';
    readonly sourceItem: string;
    readonly prompt: string;
    readonly result: Readonly<Record<string, string>>;
    readonly developmentRequest: string;
    readonly discussionContext: string;
    readonly runResults: string;
    readonly pendingBossQuestion?: PendingBossQuestion;
    readonly bossReply?: string;
}
export type PlayerOutput = {
    readonly guard: 'discussionComplete';
} | {
    readonly guard: 'code';
    readonly planningResult: string;
} | {
    readonly guard: 'decideThenCode';
    readonly planningResult: string;
} | {
    readonly guard: 'codeViaPullRequest';
    readonly planningResult: string;
} | {
    readonly guard: 'decideThenCodeViaPullRequest';
    readonly planningResult: string;
} | {
    readonly guard: 'needsBossReply';
    readonly question: string;
};
export interface ScriptInput {
    readonly stateId: string;
    readonly sourceItem: string;
    readonly command: string;
    readonly values: Readonly<Record<string, string | undefined>>;
    readonly result: Readonly<Record<'passed' | 'refused', string>>;
}
export type ScriptOutput = {
    readonly guard: 'passed';
    readonly exitStatus: number;
} | {
    readonly guard: 'refused';
    readonly exitStatus: number;
};
export interface PlaybookInput {
    readonly stateId: string;
    readonly playbookId: string;
    readonly text: string;
    readonly sourceItem?: string;
}
export type PlaybookOutput = JsonValue | undefined;
export interface DevInput {
    readonly developmentRequest?: string;
    readonly runResults?: string;
}
export type DevOutput = {
    readonly status: 'discussion-complete';
} | {
    readonly status: 'complete';
    readonly childPlaybookId: 'code' | 'pr';
    readonly childOutput?: JsonValue;
} | {
    readonly status: 'child-failed';
    readonly childResult: JsonValue;
};
export type DevEvent = {
    type: 'BOSS_INTENT';
    bossIntent: string;
} | {
    type: 'BOSS_REPLY';
    answer: string;
    questionId?: string;
} | {
    type: 'BOSS_INTERRUPT';
    targetId: InterruptTargetId;
};
export interface DevContext {
    developmentRequest?: string | undefined;
    discussionContext: string;
    runResults: string;
    bossReplyReceived: boolean;
    path?: DevPath | undefined;
    planningResult?: string | undefined;
    deliveryScope?: string | undefined;
    issueSummary?: string | undefined;
    branch?: string | undefined;
    baseRevision?: string | undefined;
    decideCommit?: string | undefined;
    evaluatedRevision?: string | undefined;
    designFindings?: string | undefined;
    lastCodeCommit?: string | undefined;
    finalEvaluatedRevision?: string | undefined;
    result?: DevOutput | undefined;
    pendingBossQuestion?: PendingBossQuestion | undefined;
    bossReply?: string | undefined;
    lastError?: NormalizedControlError | undefined;
}
export declare const concurrentRoleSets: readonly (readonly string[])[];
export declare function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined;
export declare const devMachine: import("xstate").StateMachine<DevContext, {
    type: "BOSS_INTENT";
    bossIntent: string;
} | {
    type: "BOSS_REPLY";
    answer: string;
    questionId?: string;
} | {
    type: "BOSS_INTERRUPT";
    targetId: InterruptTargetId;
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
    type: "startFreshRun";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberInvalidReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "askBoss";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptDiscussionComplete";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptPlan";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberMalformedPlanning";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberPlayerError";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptBranch";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptDecide";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptCode";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "completeWithChildResult";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "relayInsufficientSuccess";
    params: {
        playbookId: ChildPlaybookId;
    };
} | {
    type: "relayAuthoredFailure";
    params: {
        playbookId: ChildPlaybookId;
    };
} | {
    type: "rememberHeadRefusal";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberInvalidHeadCheck";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberControlError";
    params: import("xstate").NonReducibleUnknown;
}, {
    type: "asksBoss";
    params: unknown;
} | {
    type: "merged";
    params: unknown;
} | {
    type: "isReplyFor";
    params: {
        stateId: ResumableStateId;
    };
} | {
    type: "canStart";
    params: unknown;
} | {
    type: "hasNewRequest";
    params: unknown;
} | {
    type: "discussionCompleteAfterReply";
    params: unknown;
} | {
    type: "plansCode";
    params: unknown;
} | {
    type: "plansDecideThenCode";
    params: unknown;
} | {
    type: "plansCodeViaPullRequest";
    params: unknown;
} | {
    type: "plansDecideThenCodeViaPullRequest";
    params: unknown;
} | {
    type: "branchedForCode";
    params: unknown;
} | {
    type: "branchedForDecide";
    params: unknown;
} | {
    type: "decided";
    params: unknown;
} | {
    type: "codedOnPlainPath";
    params: unknown;
} | {
    type: "codedOnPullRequestPath";
    params: unknown;
} | {
    type: "headMatches";
    params: unknown;
} | {
    type: "headRefused";
    params: unknown;
} | {
    type: "isAuthoredChildFailure";
    params: {
        playbookId: ChildPlaybookId;
    };
}, never, "done" | "stopped" | "failed" | "awaitBossReply" | "ready" | "discussionComplete" | "planning" | "codeCall" | "decideCall" | "branchCall" | "codeAfterDecideCall" | "checkHead" | "prCall", string, DevInput, {
    readonly status: "discussion-complete";
} | {
    readonly status: "complete";
    readonly childPlaybookId: "code" | "pr";
    readonly childOutput?: JsonValue;
} | {
    readonly status: "child-failed";
    readonly childResult: JsonValue;
}, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "dev";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly planning: {
            id: "planning";
        };
        readonly awaitBossReply: {
            id: "awaitBossReply";
        };
        readonly branchCall: {
            id: "branchCall";
        };
        readonly decideCall: {
            id: "decideCall";
        };
        readonly codeAfterDecideCall: {
            id: "codeAfterDecideCall";
        };
        readonly codeCall: {
            id: "codeCall";
        };
        readonly checkHead: {
            id: "checkHead";
        };
        readonly prCall: {
            id: "prCall";
        };
        readonly failed: {
            id: "failed";
        };
        readonly done: {
            id: "done";
        };
        readonly discussionComplete: {
            id: "discussionComplete";
        };
        readonly stopped: {
            id: "stopped";
        };
    };
}>;
