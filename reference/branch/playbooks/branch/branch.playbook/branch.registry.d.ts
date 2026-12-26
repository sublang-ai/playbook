import { type PlaybookRuntime } from './branch.playbook.js';
export interface PlaybookSummaryPolicy {
    stateCountLabels: Readonly<Record<string, string>>;
    copyPasteGuardNames: readonly string[];
    savedCountsLine(counts: {
        interruptions: number;
        copyPastes: number;
    }, rounds: number): string;
}
export type BranchOptions = Readonly<Record<string, never>>;
export interface BranchPlaybookRegistryEntry {
    id: 'branch';
    command: 'branch';
    intent: string;
    artifactSchema: 4;
    runtimeProfile: {
        readonly kind: 'shared-factory';
        readonly compat: {
            readonly artifactSchema: 4;
            readonly runtimeAbi: number;
        };
    };
    requiredRoleIds: readonly ['coder'];
    concurrentRoleSets: readonly [];
    summaryPolicy: PlaybookSummaryPolicy;
    validateOptions(optionSlice: unknown): BranchOptions;
    createRuntime(options: BranchOptions): PlaybookRuntime;
}
export declare const branchStateCountLabels: {
    readonly nameBranch: "branching round";
};
export declare const branchCopyPasteGuardNames: readonly ["newBranch", "continueBranch"];
export declare function branchSavedCountsLine(counts: {
    interruptions: number;
    copyPastes: number;
}, rounds: number): string;
export declare const branchSummaryPolicy: PlaybookSummaryPolicy;
export declare function validateBranchOptions(optionSlice: unknown): BranchOptions;
export declare const branchPlaybookRegistryEntry: BranchPlaybookRegistryEntry;
export default branchPlaybookRegistryEntry;
