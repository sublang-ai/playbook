import type { PlaybookCallResult } from '@sublang/playbook/runtime';
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
export type PrInput = Readonly<Record<string, never>>;
export type MergePolicy = 'repository' | 'merge' | 'squash' | 'rebase';
export type MergeAction = MergePolicy | 'confirm-only';
type CompactError = {
    name: string;
    message: string;
};
export type CompletedCodeResult = {
    playbookId: 'code';
    status: 'ok';
    output?: JsonValue;
} | {
    playbookId: 'code';
    status: 'aborted' | 'error';
    error: CompactError;
};
export type PrPlaybookOutput = {
    status: 'merged';
    pullRequest: string;
    pullRequestUrl: string;
    localDefaultUpdated: boolean;
} | {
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
    childResult: CompletedCodeResult;
} | {
    status: 'not-merged';
    reason: 'fix-not-published';
    pullRequest: string;
    pullRequestUrl: string;
} | {
    status: 'merge-unconfirmed';
    pullRequest: string;
    pullRequestUrl: string;
};
export type ResumableStateId = 'openPullRequest' | 'diagnoseChecks';
export type PendingBossQuestion = {
    questionId: ResumableStateId;
    resumeStateId: ResumableStateId;
    sourceItem: 'PR-1' | 'PR-40';
    asker: {
        kind: 'role';
        roleId: 'coder';
    };
    question: string;
};
export type PrEvent = {
    type: 'START_PR';
    callerInput: string;
} | {
    type: 'BOSS_REPLY';
    answer: string;
    questionId?: string;
} | {
    type: 'BOSS_INTERRUPT';
    targetId: JumpableStateId;
};
type Pins = {
    pullRequest: number | string;
    pullRequestUrl: string;
    pullRequestRepository: string;
    pullRequestBase: string;
    deliveryBranch: string;
    publishedHead: string;
};
type QuestionOutput = {
    guard: 'needsBossReply';
    question: string;
};
type OpeningOutput = (Pins & {
    guard: 'opened';
    coderOutput: string;
    mergePolicy: MergePolicy;
}) | (Pins & {
    guard: 'reportedMerged';
    coderOutput: string;
}) | {
    guard: 'notPublished';
    coderOutput: string;
};
type DiagnosisOutput = {
    [Guard in 'reportedMerged' | 'actionable' | 'waitAgain' | 'blocked']: {
        guard: Guard;
        coderOutput: string;
    };
}['reportedMerged' | 'actionable' | 'waitAgain' | 'blocked'];
export type PlayerOutput = OpeningOutput | DiagnosisOutput | QuestionOutput;
export type PlayerInput = {
    stateId: ResumableStateId;
    sourceItem: 'PR-1' | 'PR-40';
    role: 'coder';
    prompt: string;
    result: Readonly<Record<string, string>>;
    callerInput: string;
    openingReport?: string;
    originalEvaluatedRevision?: string;
    pullRequest?: string;
    pullRequestUrl?: string;
    pullRequestRepository?: string;
    pullRequestBase?: string;
    deliveryBranch?: string;
    publishedHead?: string;
    repairHistory?: string;
    pendingBossQuestion?: PendingBossQuestion;
    bossReply?: string;
};
export type PlaybookInput = {
    stateId: 'fixChecks';
    sourceItem?: string;
    playbookId: 'code';
    text: string;
};
export type PlaybookOutput = JsonValue | undefined;
export type ScriptInput = {
    stateId: ScriptStateId;
    sourceItem: string;
    command: string;
    result: Readonly<Record<string, string>>;
};
export type ScriptOutput = {
    [Guard in 'checksPassed' | 'fixPublished' | 'merged' | 'localDefaultUpdated' | 'checksFailed' | 'fixNotPublished' | 'mergeRefused' | 'localDefaultNotUpdated']: {
        guard: Guard;
        exitStatus: number;
    };
}['checksPassed' | 'fixPublished' | 'merged' | 'localDefaultUpdated' | 'checksFailed' | 'fixNotPublished' | 'mergeRefused' | 'localDefaultNotUpdated'];
type RepairHistoryEntry = {
    publishedHead: string;
    diagnosis: string;
    finalEvaluatedRevision: string;
};
export type PrContext = {
    callerInput?: string;
    openingReport?: string;
    originalEvaluatedRevision?: string;
    pullRequest?: string;
    pullRequestUrl?: string;
    pullRequestRepository?: string;
    pullRequestBase?: string;
    deliveryBranch?: string;
    publishedHead?: string;
    mergePolicy?: MergePolicy;
    waitedHead?: string;
    diagnosis?: string;
    reviewedFixHead?: string;
    mergeAction?: MergeAction;
    repairHistory: readonly RepairHistoryEntry[];
    mergeConfirmed?: boolean;
    retainedFailure?: 'checksFailed' | 'fixFailed' | 'fixNotPublished';
    childResult?: CompletedCodeResult;
    coderOutput?: string;
    pendingBossQuestion?: PendingBossQuestion;
    bossReply?: string;
    lastResult?: JsonValue;
    lastError?: JsonValue;
    terminalOutput?: PrPlaybookOutput;
};
type ScriptStateId = 'waitForChecks' | 'publishFix' | 'waitForFixChecks' | 'mergePullRequest' | 'updateLocalDefault';
type JumpableStateId = ResumableStateId | ScriptStateId | 'ready' | 'failed';
export declare const concurrentRoleSets: readonly (readonly string[])[];
export declare function isJsonValue(value: unknown, path?: Set<object>): value is JsonValue;
export declare function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined;
export declare function bindScript(template: string, values: Readonly<Record<string, string | undefined>>): string;
export declare const prMachine: import("xstate").StateMachine<PrContext, {
    type: "START_PR";
    callerInput: string;
} | {
    type: "BOSS_REPLY";
    answer: string;
    questionId?: string;
} | {
    type: "BOSS_INTERRUPT";
    targetId: JumpableStateId;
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
    params: undefined;
} | {
    type: "clearBossReplyContext";
    params: undefined;
} | {
    type: "fixPublished";
    params: unknown;
} | {
    type: "startPr";
    params: undefined;
} | {
    type: "clearPreConfirmationContext";
    params: undefined;
} | {
    type: "askOpeningQuestion";
    params: undefined;
} | {
    type: "askDiagnosisQuestion";
    params: undefined;
} | {
    type: "rememberError";
    params: undefined;
} | {
    type: "rememberMalformedReply";
    params: undefined;
} | {
    type: "rememberOpening";
    params: undefined;
} | {
    type: "rememberNotPublished";
    params: undefined;
} | {
    type: "rememberDiagnosis";
    params: undefined;
} | {
    type: "recordWait";
    params: undefined;
} | {
    type: "retainChecksFailed";
    params: undefined;
} | {
    type: "confirmationOnly";
    params: undefined;
} | {
    type: "mergeWithPolicy";
    params: undefined;
} | {
    type: "rememberCleanCode";
    params: unknown;
} | {
    type: "retainInsufficientCode";
    params: unknown;
} | {
    type: "retainRejectedCode";
    params: unknown;
} | {
    type: "retainUnpublishedFix";
    params: undefined;
} | {
    type: "confirmMerge";
    params: undefined;
} | {
    type: "finishChecksFailed";
    params: unknown;
} | {
    type: "finishFixFailed";
    params: unknown;
} | {
    type: "finishFixNotPublished";
    params: unknown;
} | {
    type: "finishMergeUnconfirmed";
    params: unknown;
} | {
    type: "finishMergedUpdated";
    params: unknown;
} | {
    type: "finishMergedNotUpdated";
    params: unknown;
}, never, never, "failed" | "ready" | "awaitBossReply" | "openPullRequest" | "diagnoseChecks" | "waitForChecks" | "publishFix" | "waitForFixChecks" | "mergePullRequest" | "updateLocalDefault" | "notPublished" | "fixChecks" | "checksFailed" | "fixNotPublished" | "fixFailed" | "mergeUnconfirmed" | "mergedLocalUpdated" | "mergedLocalNotUpdated", string, Readonly<Record<string, never>>, {
    status: "merged";
    pullRequest: string;
    pullRequestUrl: string;
    localDefaultUpdated: boolean;
} | {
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
    childResult: CompletedCodeResult;
} | {
    status: "not-merged";
    reason: "fix-not-published";
    pullRequest: string;
    pullRequestUrl: string;
} | {
    status: "merge-unconfirmed";
    pullRequest: string;
    pullRequestUrl: string;
}, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "pr";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly openPullRequest: {
            id: "openPullRequest";
        };
        readonly waitForChecks: {
            id: "waitForChecks";
        };
        readonly diagnoseChecks: {
            id: "diagnoseChecks";
        };
        readonly fixChecks: {
            id: "fixChecks";
        };
        readonly publishFix: {
            id: "publishFix";
        };
        readonly waitForFixChecks: {
            id: "waitForFixChecks";
        };
        readonly mergePullRequest: {
            id: "mergePullRequest";
        };
        readonly updateLocalDefault: {
            id: "updateLocalDefault";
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
export default prMachine;
