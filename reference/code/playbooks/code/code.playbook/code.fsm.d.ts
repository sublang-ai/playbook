import type { PlaybookCallResult } from '@sublang/playbook/runtime';
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
export type ResumableStateId = 'firstPhase' | 'taskPhase' | 'correction';
export type JumpTargetId = 'firstPhase' | 'taskPhase';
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
export interface NormalizedMachineError {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
}
export interface CompactError {
    readonly name: string;
    readonly message: string;
}
export interface CodeMachineInput {
    readonly runResults?: string;
}
export type CodeOutput = {
    readonly status: 'complete';
    readonly lastCodeCommit: string;
    readonly finalEvaluatedRevision: string;
    readonly allReviewsPassed: true;
} | {
    readonly status: 'ready-with-findings';
    readonly lastCodeCommit: string;
    readonly finalEvaluatedRevision: string;
    readonly reviewerOutput: string;
} | {
    readonly status: 'review-blocked';
    readonly lastCodeCommit: string;
    readonly assessment: JsonValue;
} | {
    readonly status: 'review-failed';
    readonly lastCodeCommit: string;
    readonly error: CompactError;
};
export interface CodeContext {
    runResults: string;
    callerInput?: string | undefined;
    baseCommit?: string | undefined;
    observed?: string | undefined;
    before?: string | undefined;
    irNumber?: string | undefined;
    irTask?: string | undefined;
    coderOutput?: string | undefined;
    checkResult?: string | undefined;
    correctionSent: boolean;
    pendingBossQuestion?: PendingBossQuestion | undefined;
    bossReply?: string | undefined;
    terminalOutput?: CodeOutput | undefined;
    lastError?: NormalizedMachineError | undefined;
}
export type CodeEvent = {
    type: 'BOSS_INTENT';
    bossIntent: string;
} | {
    type: 'BOSS_INTERRUPT';
    targetId: JumpTargetId;
} | {
    type: 'BOSS_REPLY';
    answer: string;
    questionId?: string;
};
export interface PlayerInput {
    readonly stateId: ResumableStateId;
    readonly role: 'coder';
    readonly sourceItem: string;
    readonly prompt: string;
    readonly result: Readonly<Record<string, string>>;
    readonly callerInput?: string;
    readonly runResults?: string;
    readonly irNumber?: string;
    readonly checkResult?: string;
    readonly pendingBossQuestion?: PendingBossQuestion;
    readonly bossReply?: string;
}
export type PlayerOutput = {
    readonly guard: 'directImplementation';
    readonly coderOutput: string;
} | {
    readonly guard: 'newIr';
    readonly irNumber: string | number;
} | {
    readonly guard: 'moreTasks';
    readonly irNumber: string | number;
    readonly irTask: string | number;
} | {
    readonly guard: 'finalTask';
    readonly coderOutput: string;
    readonly irNumber: string | number;
    readonly irTask: string | number;
} | {
    readonly guard: 'replied';
} | {
    readonly guard: 'needsBossReply';
    readonly question: string;
};
export interface ScriptInput {
    readonly stateId: string;
    readonly sourceItem: string;
    readonly command: string;
    readonly values: Readonly<Record<string, string | undefined>>;
    readonly result: Readonly<Record<string, string>>;
    readonly keepStdout?: true;
}
export type ScriptOutput = {
    readonly guard: 'ready';
    readonly exitStatus: number;
    readonly stdout: string;
} | {
    readonly guard: 'observed';
    readonly exitStatus: number;
    readonly stdout: string;
} | {
    readonly guard: 'passed';
    readonly exitStatus: number;
    readonly stdout: string;
} | {
    readonly guard: 'refused';
    readonly exitStatus: number;
    readonly stdout: string;
};
export interface PlaybookInput {
    readonly stateId: string;
    readonly playbookId: string;
    readonly text: string;
    readonly sourceItem?: string;
}
export type PlaybookOutput = JsonValue | undefined;
export declare const concurrentRoleSets: readonly (readonly string[])[];
export declare function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined;
export declare const codeMachine: import("xstate").StateMachine<CodeContext, {
    type: "BOSS_INTENT";
    bossIntent: string;
} | {
    type: "BOSS_INTERRUPT";
    targetId: JumpTargetId;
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
    type: "rememberMalformedOutput";
    params: {
        stateId: string;
    };
} | {
    type: "prepareJump";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "startRequest";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "setPendingBossQuestion";
    params: {
        stateId: ResumableStateId;
        sourceItem: string;
        roleId: string;
    };
} | {
    type: "clearBossReplyContext";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "keepBaseCommit";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "keepBefore";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptDirectImplementation";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptNewIr";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptMoreTasks";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptFinalTask";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "keepPassedCheck";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "sendCoderBack";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "parkCheckRefusedAgain";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "parkSetupRefused";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "parkObserveRefused";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "finishClean";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "finishReadyWithFindings";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "finishBlocked";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "finishReviewInvalid";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "finishReviewAuthoredFailure";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberActorError";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberReplyError";
    params: import("xstate").NonReducibleUnknown;
}, {
    type: "directImplementation";
    params: unknown;
} | {
    type: "newIr";
    params: unknown;
} | {
    type: "moreTasks";
    params: unknown;
} | {
    type: "finalTask";
    params: unknown;
} | {
    type: "replied";
    params: unknown;
} | {
    type: "observed";
    params: unknown;
} | {
    type: "canJumpTo";
    params: {
        targetId: JumpTargetId;
    };
} | {
    type: "canResume";
    params: {
        stateId: ResumableStateId;
    };
} | {
    type: "validIntent";
    params: unknown;
} | {
    type: "setupReady";
    params: unknown;
} | {
    type: "setupRefused";
    params: unknown;
} | {
    type: "observeRefused";
    params: unknown;
} | {
    type: "asksBoss";
    params: unknown;
} | {
    type: "checkPassed";
    params: unknown;
} | {
    type: "checkRefusedFirst";
    params: unknown;
} | {
    type: "checkRefusedAgain";
    params: unknown;
} | {
    type: "reviewClean";
    params: unknown;
} | {
    type: "reviewReadyWithFindings";
    params: unknown;
} | {
    type: "reviewBlocked";
    params: unknown;
} | {
    type: "reviewInvalid";
    params: unknown;
} | {
    type: "reviewAuthoredFailure";
    params: unknown;
}, never, "done" | "failed" | "awaitBossReply" | "ready" | "firstPhase" | "taskPhase" | "correction" | "review" | "reviewBlocked" | "setup" | "observe" | "check" | "passedWithFindings" | "reviewFailed", string, CodeMachineInput, {
    readonly status: "complete";
    readonly lastCodeCommit: string;
    readonly finalEvaluatedRevision: string;
    readonly allReviewsPassed: true;
} | {
    readonly status: "ready-with-findings";
    readonly lastCodeCommit: string;
    readonly finalEvaluatedRevision: string;
    readonly reviewerOutput: string;
} | {
    readonly status: "review-blocked";
    readonly lastCodeCommit: string;
    readonly assessment: JsonValue;
} | {
    readonly status: "review-failed";
    readonly lastCodeCommit: string;
    readonly error: CompactError;
}, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "code";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly setup: {
            id: "setup";
        };
        readonly observe: {
            id: "observe";
        };
        readonly firstPhase: {
            id: "firstPhase";
        };
        readonly taskPhase: {
            id: "taskPhase";
        };
        readonly check: {
            id: "check";
        };
        readonly correction: {
            id: "correction";
        };
        readonly review: {
            id: "review";
        };
        readonly awaitBossReply: {
            id: "awaitBossReply";
        };
        readonly failed: {
            id: "failed";
        };
        readonly done: {
            id: "done";
        };
        readonly passedWithFindings: {
            id: "passedWithFindings";
        };
        readonly reviewBlocked: {
            id: "reviewBlocked";
        };
        readonly reviewFailed: {
            id: "reviewFailed";
        };
    };
}>;
