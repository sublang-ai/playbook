export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
export type ReviewVerdict = 'clean' | 'ready-with-findings' | 'blocked';
export type ReviewerStateId = 'firstReview' | 'fixReview' | 'rebuttalReview';
export type ResumableStateId = ReviewerStateId | 'disposition' | 'correction';
export type JumpTargetId = ReviewerStateId | 'disposition';
export type DispositionKind = 'committed' | 'rejectedAll';
export type BossQuestionAsker = {
    readonly kind: 'captain';
} | {
    readonly kind: 'role';
    readonly roleId: string;
};
export interface PendingBossQuestion {
    readonly questionId: string;
    readonly resumeStateId: string;
    readonly sourceItem: string;
    readonly asker: BossQuestionAsker;
    readonly question: string;
}
export interface ReviewError {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
}
export interface ReviewMachineInput {
    readonly callerInput?: string;
}
export interface ReviewOutput {
    readonly verdict: ReviewVerdict;
    readonly evaluatedRevision: string;
    readonly reviewerOutput: string;
}
export interface ReviewContext {
    callerInput: string | undefined;
    round: number;
    evaluatedRevision: string | undefined;
    observed?: string | undefined;
    before: string | undefined;
    checkResult: string | undefined;
    rebuttalCheck?: string | undefined;
    reviewerOutput: string | undefined;
    findingsRound: number | undefined;
    coderOutput: string | undefined;
    dispositionFindings: string | undefined;
    dispositionKind: DispositionKind | undefined;
    correctionSent: boolean;
    verdict: ReviewVerdict | undefined;
    failureReport: string | undefined;
    pendingBossQuestion: PendingBossQuestion | undefined;
    bossReply: string | undefined;
    lastError: ReviewError | undefined;
}
export type ReviewEvent = {
    type: 'BOSS_TASK';
    callerInput?: string;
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
    readonly role: 'coder' | 'reviewer';
    readonly sourceItem: string;
    readonly prompt: string;
    readonly result: Readonly<Record<string, string>>;
    readonly callerInput?: string;
    readonly reviewerOutput?: string;
    readonly dispositionFindings?: string;
    readonly coderOutput?: string;
    readonly evaluatedRevision?: string;
    readonly checkResult?: string;
    readonly pendingBossQuestion?: PendingBossQuestion;
    readonly bossReply?: string;
}
export type PlayerOutput = {
    readonly guard: 'noFindings';
    readonly reviewerOutput: string;
} | {
    readonly guard: 'readyWithFindings';
    readonly reviewerOutput: string;
} | {
    readonly guard: 'hasFindings';
    readonly reviewerOutput: string;
} | {
    readonly guard: 'committed';
    readonly coderOutput: string;
} | {
    readonly guard: 'rejectedAll';
    readonly coderOutput: string;
} | {
    readonly guard: 'replied';
} | {
    readonly guard: 'needsBossReply';
    readonly question: string;
};
export interface ScriptInput {
    readonly stateId: 'readHead' | 'observeFolder' | 'checkFix' | 'checkRebuttal';
    readonly sourceItem: string;
    readonly command: string;
    readonly values: Readonly<Record<string, string | undefined>>;
    readonly result: Readonly<Record<string, string>>;
    readonly keepStdout?: true;
}
export type ScriptOutput = {
    readonly guard: 'read';
    readonly exitStatus: number;
    readonly stdout: string;
} | {
    readonly guard: 'failed';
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
export declare const concurrentRoleSets: readonly (readonly string[])[];
export declare const reviewMachine: import("xstate").StateMachine<ReviewContext, {
    type: "BOSS_TASK";
    callerInput?: string;
} | {
    type: "BOSS_INTERRUPT";
    targetId: JumpTargetId;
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
    params: {
        stateId: string;
    };
} | {
    type: "prepareJump";
    params: {
        targetId: JumpTargetId;
    };
} | {
    type: "setPendingBossQuestion";
    params: {
        stateId: ResumableStateId;
        sourceItem: string;
        roleId: "coder" | "reviewer";
    };
} | {
    type: "clearBossReplyContext";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberActorError";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "recordBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "startReview";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "discardBefore";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "keepEvaluatedRevision";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "keepObservation";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "keepRebuttalCheck";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "keepCheckResult";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "keepRefusalForCorrection";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptAssessment";
    params: {
        verdict: ReviewVerdict;
    };
} | {
    type: "acceptFindings";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptDisposition";
    params: {
        kind: DispositionKind;
    };
} | {
    type: "rememberBlankReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "reportFailure";
    params: {
        report: string;
    };
}, {
    type: "canResume";
    params: {
        stateId: ResumableStateId;
    };
} | {
    type: "asksBoss";
    params: unknown;
} | {
    type: "canInterruptTo";
    params: {
        targetId: JumpTargetId;
    };
} | {
    type: "entryHasRequest";
    params: unknown;
} | {
    type: "headRead";
    params: {
        due: ReviewerStateId;
    };
} | {
    type: "scriptExitedNonzero";
    params: {
        guard: "failed" | "refused";
    };
} | {
    type: "folderObserved";
    params: unknown;
} | {
    type: "rebuttalPassed";
    params: unknown;
} | {
    type: "fixPassed";
    params: unknown;
} | {
    type: "fixRefused";
    params: {
        correctionSent: boolean;
    };
} | {
    type: "reviewerOutcome";
    params: {
        guard: "noFindings" | "readyWithFindings" | "hasFindings";
        bound: "any" | "before" | "at";
    };
} | {
    type: "coderDisposed";
    params: {
        guard: DispositionKind;
    };
} | {
    type: "coderReplied";
    params: unknown;
} | {
    type: "replyMatches";
    params: unknown;
} | {
    type: "replyIsBlank";
    params: unknown;
}, never, "done" | "failed" | "awaitBossReply" | "ready" | "disposition" | "correction" | "passedWithFindings" | "firstReview" | "fixReview" | "rebuttalReview" | "readHead" | "observeFolder" | "checkFix" | "checkRebuttal" | "unsettled", string, ReviewMachineInput, ReviewOutput, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "review";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly readHead: {
            id: "readHead";
        };
        readonly firstReview: {
            id: "firstReview";
        };
        readonly fixReview: {
            id: "fixReview";
        };
        readonly rebuttalReview: {
            id: "rebuttalReview";
        };
        readonly observeFolder: {
            id: "observeFolder";
        };
        readonly disposition: {
            id: "disposition";
        };
        readonly checkFix: {
            id: "checkFix";
        };
        readonly checkRebuttal: {
            id: "checkRebuttal";
        };
        readonly correction: {
            id: "correction";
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
        readonly unsettled: {
            id: "unsettled";
        };
    };
}>;
