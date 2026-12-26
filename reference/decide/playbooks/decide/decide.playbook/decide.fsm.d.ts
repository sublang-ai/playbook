import type { PlaybookCallResult } from '@sublang/playbook/runtime';
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | {
    readonly [key: string]: JsonValue;
};
export type RoleId = 'coder' | 'reviewer';
export type ResumableStateId = 'coderProposal' | 'reviewerProposal' | 'synthesis' | 'correcting';
export type InterruptTargetId = 'proposals' | 'synthesis';
export declare const concurrentRoleSets: readonly (readonly RoleId[])[];
export type BossQuestionAsker = {
    readonly kind: 'captain';
} | {
    readonly kind: 'role';
    readonly roleId: string;
};
export type PendingBossQuestion = {
    readonly questionId: ResumableStateId;
    readonly resumeStateId: ResumableStateId;
    readonly sourceItem: string;
    readonly asker: BossQuestionAsker;
    readonly question: string;
};
export type CompactError = {
    readonly name: string;
    readonly message: string;
};
export type RetainedError = {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
};
export type ReviewVerdict = 'clean' | 'ready-with-findings' | 'blocked';
export type ReviewAssessment = {
    readonly verdict: ReviewVerdict;
    readonly evaluatedRevision: string;
    readonly reviewerOutput: string;
};
export interface DecideInput {
    readonly callerTopic?: string | undefined;
}
export type DecideEvent = {
    type: 'BOSS_INTENT';
    bossIntent: string;
} | {
    type: 'BOSS_INTERRUPT';
    targetId: InterruptTargetId;
    bossIntent?: string;
} | {
    type: 'BOSS_REPLY';
    questionId: ResumableStateId;
    answer: string;
};
export type DecideOutput = {
    readonly status: 'complete';
    readonly decideCommit: string;
    readonly evaluatedRevision: string;
} | {
    readonly status: 'ready-with-findings';
    readonly decideCommit: string;
    readonly evaluatedRevision: string;
    readonly reviewerOutput: string;
} | {
    readonly status: 'review-blocked';
    readonly lastDecideCommit: string;
    readonly assessment: ReviewAssessment;
} | {
    readonly status: 'review-failed';
    readonly lastDecideCommit: string;
    readonly reviewStatus: 'aborted' | 'error';
    readonly error?: CompactError;
};
export interface PlayerInput {
    stateId: ResumableStateId;
    role: RoleId;
    sourceItem: string;
    prompt: string;
    result: Readonly<Record<string, string>>;
    callerTopic?: string;
    reviewerProposal?: string;
    checkResult?: string;
    pendingBossQuestion?: PendingBossQuestion;
    bossReply?: string;
}
export type PlayerOutput = {
    guard: 'proposed';
    coderProposal: string;
} | {
    guard: 'proposed';
    reviewerProposal: string;
} | {
    guard: 'synthesized';
    coderOutput: string;
} | {
    guard: 'replied';
} | {
    guard: 'needsBossReply';
    question: string;
};
export interface ScriptInput {
    stateId: 'setup' | 'observing' | 'checking';
    sourceItem: string;
    command: string;
    values: Readonly<Record<string, string | undefined>>;
    result: Readonly<Record<string, string>>;
    keepStdout?: true;
}
export type ScriptOutput = {
    guard: 'ready';
    exitStatus: number;
    stdout: string;
} | {
    guard: 'observed';
    exitStatus: number;
    stdout: string;
} | {
    guard: 'passed';
    exitStatus: number;
    stdout: string;
} | {
    guard: 'refused';
    exitStatus: number;
    stdout: string;
};
export interface PlaybookInput {
    stateId: 'reviewing';
    playbookId: string;
    text: string;
    sourceItem?: string;
}
export type PlaybookOutput = JsonValue | undefined;
export interface DecideContext {
    callerTopic?: string | undefined;
    baseCommit?: string | undefined;
    observed?: string | undefined;
    before?: string | undefined;
    stagedCoderProposal?: string | undefined;
    stagedReviewerProposal?: string | undefined;
    coderProposal?: string | undefined;
    reviewerProposal?: string | undefined;
    coderOutput?: string | undefined;
    checkResult?: string | undefined;
    decideCommit?: string | undefined;
    corrected: boolean;
    terminalResult?: DecideOutput | undefined;
    pendingBossQuestions: Partial<Record<ResumableStateId, PendingBossQuestion>>;
    bossReplies: Partial<Record<ResumableStateId, string>>;
    lastError?: RetainedError | undefined;
}
export declare function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined;
export declare const decideMachine: import("xstate").StateMachine<DecideContext, {
    type: "BOSS_INTENT";
    bossIntent: string;
} | {
    type: "BOSS_INTERRUPT";
    targetId: InterruptTargetId;
    bossIntent?: string;
} | {
    type: "BOSS_REPLY";
    questionId: ResumableStateId;
    answer: string;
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
    type: "applyBossInterrupt";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "storeBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "startCall";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rejectBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "clearStagedProposals";
    params: import("xstate").NonReducibleUnknown;
}, never, never, "failed" | "complete" | "awaitBossReply" | "ready" | "reviewBlocked" | "setup" | "reviewFailed" | "readyWithFindings" | "synthesis" | "correcting" | "observing" | "checking" | "reviewing" | {
    proposals: {
        coderProposalRegion: "coderProposal" | "coderProposalDone" | "coderProposalWait";
        reviewerProposalRegion: "reviewerProposal" | "reviewerProposalDone" | "reviewerProposalWait";
    };
}, string, DecideInput, {
    readonly status: "complete";
    readonly decideCommit: string;
    readonly evaluatedRevision: string;
} | {
    readonly status: "ready-with-findings";
    readonly decideCommit: string;
    readonly evaluatedRevision: string;
    readonly reviewerOutput: string;
} | {
    readonly status: "review-blocked";
    readonly lastDecideCommit: string;
    readonly assessment: ReviewAssessment;
} | {
    readonly status: "review-failed";
    readonly lastDecideCommit: string;
    readonly reviewStatus: "aborted" | "error";
    readonly error?: CompactError;
}, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "decide";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly setup: {
            id: "setup";
        };
        readonly observing: {
            id: "observing";
        };
        readonly proposals: {
            id: "proposals";
            states: {
                readonly coderProposalRegion: {
                    id: "coderProposalRegion";
                    states: {
                        readonly coderProposal: {
                            id: "coderProposal";
                        };
                        readonly coderProposalWait: {
                            id: "coderProposalWait";
                        };
                        readonly coderProposalDone: {
                            id: "coderProposalDone";
                        };
                    };
                };
                readonly reviewerProposalRegion: {
                    id: "reviewerProposalRegion";
                    states: {
                        readonly reviewerProposal: {
                            id: "reviewerProposal";
                        };
                        readonly reviewerProposalWait: {
                            id: "reviewerProposalWait";
                        };
                        readonly reviewerProposalDone: {
                            id: "reviewerProposalDone";
                        };
                    };
                };
            };
        };
        readonly synthesis: {
            id: "synthesis";
        };
        readonly checking: {
            id: "checking";
        };
        readonly correcting: {
            id: "correcting";
        };
        readonly reviewing: {
            id: "reviewing";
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
        readonly readyWithFindings: {
            id: "readyWithFindings";
        };
        readonly reviewBlocked: {
            id: "reviewBlocked";
        };
        readonly reviewFailed: {
            id: "reviewFailed";
        };
    };
}>;
