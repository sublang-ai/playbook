type ScriptStateId = 'checkNewBranch' | 'switchNewBranch' | 'checkContinuation';
type ScriptSourceItem = 'BRANCH-14' | 'BRANCH-15' | 'BRANCH-16';
export type BranchStateId = 'createBranch' | ScriptStateId;
export type BranchSourceItem = 'BRANCH-1' | ScriptSourceItem;
/**
 * Stable working-leaf ids that may suspend on a Boss question and be resumed
 * by `BOSS_REPLY`. The machine has at most one active player task, so the
 * scalar Boss-reply form applies.
 */
declare const RESUMABLE_STATE_IDS: readonly ["createBranch"];
export type ResumableStateId = (typeof RESUMABLE_STATE_IDS)[number];
/** JSON-safe normalization of a rejected invocation, retained for inspection. */
export type NormalizedError = {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
};
/** Question record raised by the suspended Coder working leaf. */
export type PendingBossQuestion = {
    readonly questionId: ResumableStateId;
    readonly resumeStateId: ResumableStateId;
    readonly sourceItem: BranchSourceItem;
    readonly asker: {
        readonly kind: 'role';
        readonly roleId: 'coder';
    };
    readonly question: string;
};
/** Typed input for the delegated `player` actor. */
export type PlayerInput = {
    readonly stateId: 'createBranch';
    readonly role: 'coder';
    readonly sourceItem: 'BRANCH-1';
    readonly prompt: string;
    readonly result: Readonly<Record<string, string>>;
    /** Backs the prompt's `<caller-input>` placeholder with the exact caller input. */
    readonly callerInput: string;
    readonly pendingBossQuestion?: PendingBossQuestion;
    readonly bossReply?: string;
};
type BranchEvidence = {
    readonly branch: string;
    readonly baseRevision: string;
    readonly issueSummary: string;
};
type NamingDecision = BranchEvidence & {
    readonly deliveryRemote: string;
    readonly deliveryRepository: string;
    readonly deliveryBase: string;
} & ({
    readonly guard: 'newBranch';
    readonly issueNumber: string | number;
} | {
    readonly guard: 'continueBranch';
});
export type PlayerOutput = NamingDecision | {
    readonly guard: 'refused';
    readonly coderOutput: string;
} | {
    readonly guard: 'needsBossReply';
    readonly question: string;
};
export type ScriptInput = {
    readonly stateId: ScriptStateId;
    readonly sourceItem: ScriptSourceItem;
    readonly command: string;
    readonly result: Readonly<Record<string, string>>;
};
export type ScriptOutput = {
    readonly guard: 'nameAvailable';
    readonly exitStatus: number;
} | {
    readonly guard: 'checksRefused';
    readonly exitStatus: number;
} | {
    readonly guard: 'branched';
    readonly exitStatus: number;
} | {
    readonly guard: 'checkoutUnconfirmed';
    readonly exitStatus: number;
} | {
    readonly guard: 'continued';
    readonly exitStatus: number;
};
type CheckFailure = 'new-branch-checks-failed' | 'continuation-checks-failed';
export type BranchPlaybookOutput = ({
    readonly status: 'branched' | 'continued';
} & BranchEvidence) | {
    readonly status: 'refused';
    readonly coderOutput: string;
} | {
    readonly status: 'refused';
    readonly reason: CheckFailure;
} | {
    readonly status: 'checkout-unconfirmed';
    readonly branch: string;
};
export type BranchInput = Readonly<Record<never, never>>;
export type BranchCompletion = 'branched' | 'continued' | 'refused' | 'checksRefused' | 'checkoutUnconfirmed';
export type BranchContext = Partial<BranchEvidence> & {
    readonly callerInput?: string;
    readonly deliveryRemote?: string;
    readonly deliveryRepository?: string;
    readonly deliveryBase?: string;
    readonly issueNumber?: string;
    readonly reason?: CheckFailure;
    readonly coderOutput?: string;
    readonly completion?: BranchCompletion;
    readonly lastError?: NormalizedError;
    readonly pendingBossQuestion?: PendingBossQuestion;
    readonly bossReply?: string;
};
/** Typed Boss surfaces: the caller's entry event and the Boss reply. */
export type BranchEvent = {
    readonly type: 'START_BRANCH';
    readonly callerInput: string;
} | {
    readonly type: 'BOSS_REPLY';
    readonly answer: string;
    readonly questionId?: ResumableStateId;
};
/** No parallel group in this playbook. */
export declare const concurrentRoleSets: readonly (readonly string[])[];
export declare const branchMachine: import("xstate").StateMachine<BranchContext, {
    readonly type: "START_BRANCH";
    readonly callerInput: string;
} | {
    readonly type: "BOSS_REPLY";
    readonly answer: string;
    readonly questionId?: ResumableStateId;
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
        readonly source: string;
        readonly target: string;
        readonly acceptedOutcome: string;
    };
} | {
    type: "rememberActorError";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberMalformedPlayerOutput";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "clearBossReplyContext";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "setPendingBossQuestion";
    params: {
        readonly stateId: ResumableStateId;
        readonly sourceItem: BranchSourceItem;
    };
} | {
    type: "rememberMalformedBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "acceptBossReply";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "startBranch";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberDecision";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberBranched";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberContinued";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberCheckoutUnconfirmed";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "refuseNewBranch";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "refuseContinuation";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberRefused";
    params: import("xstate").NonReducibleUnknown;
} | {
    type: "rememberMalformedScriptOutput";
    params: import("xstate").NonReducibleUnknown;
}, {
    type: "needsBossReply";
    params: {
        readonly stateId: ResumableStateId;
    };
} | {
    type: "canResume";
    params: {
        readonly stateId: ResumableStateId;
    };
} | {
    type: "givesRequest";
    params: unknown;
} | {
    type: "isNewBranch";
    params: unknown;
} | {
    type: "isContinueBranch";
    params: unknown;
} | {
    type: "isNameAvailable";
    params: unknown;
} | {
    type: "isChecksRefused";
    params: unknown;
} | {
    type: "isBranched";
    params: unknown;
} | {
    type: "isCheckoutUnconfirmed";
    params: unknown;
} | {
    type: "isContinued";
    params: unknown;
} | {
    type: "isRefused";
    params: unknown;
}, never, "failed" | "ready" | "refused" | "continued" | "awaitBossReply" | "createBranch" | "branched" | "checkNewBranch" | "switchNewBranch" | "checkContinuation" | "checksRefused" | "checkoutUnconfirmed", string, Readonly<Record<never, never>>, ({
    readonly status: "branched" | "continued";
} & BranchEvidence) | {
    readonly status: "refused";
    readonly coderOutput: string;
} | {
    readonly status: "refused";
    readonly reason: CheckFailure;
} | {
    readonly status: "checkout-unconfirmed";
    readonly branch: string;
}, import("xstate").EventObject, import("xstate").MetaObject, {
    id: "branch";
    states: {
        readonly ready: {
            id: "ready";
        };
        readonly createBranch: {
            id: "createBranch";
        };
        readonly checkNewBranch: {
            id: "checkNewBranch";
        };
        readonly switchNewBranch: {
            id: "switchNewBranch";
        };
        readonly checkContinuation: {
            id: "checkContinuation";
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
        readonly checksRefused: {
            id: "checksRefused";
        };
        readonly checkoutUnconfirmed: {
            id: "checkoutUnconfirmed";
        };
        readonly refused: {
            id: "refused";
        };
    };
}>;
export default branchMachine;
