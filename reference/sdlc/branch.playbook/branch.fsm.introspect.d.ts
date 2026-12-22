import type { BranchContext, PlayerInput, ScriptInput, branchMachine } from '../../branch/playbooks/branch/branch.playbook/branch.fsm.js';
export type TransitionGuard = (args: {
    context: BranchContext;
    event: unknown;
}) => boolean;
export interface InvokingTransition {
    readonly index: number;
    readonly target: string;
    readonly guard?: TransitionGuard;
    readonly actions: unknown;
}
interface InvokingStateInfo<Input> {
    readonly stateId: string;
    readonly sourceItem: string;
    readonly getInput: (context: BranchContext) => Input;
    readonly transitions: readonly InvokingTransition[];
}
export type PlayerStateInfo = InvokingStateInfo<PlayerInput>;
export type ScriptStateInfo = InvokingStateInfo<ScriptInput>;
export interface AwaitBossReplyInfo {
    readonly stateId: 'awaitBossReply';
    readonly bossReplyTransitions: readonly InvokingTransition[];
}
export declare function enumeratePlayerStates(machine: typeof branchMachine): readonly InvokingStateInfo<PlayerInput>[];
export declare function enumerateScriptStates(machine: typeof branchMachine): readonly InvokingStateInfo<ScriptInput>[];
export declare function enumerateAwaitBossReply(machine: typeof branchMachine): AwaitBossReplyInfo;
export declare function enumerateRootEvents(machine: typeof branchMachine): {
    readonly startBranch: {
        readonly target: string;
    };
};
export {};
