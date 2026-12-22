import { type PlaybookHostCapabilities, type PlaybookRuntime } from './code.playbook.js';
import type { PlaybookHostConstructionCapabilities } from '@sublang/playbook/playbook-captain';
export interface PlaybookSummaryPolicy {
    stateCountLabels: Readonly<Record<string, string>>;
    copyPasteGuardNames: readonly string[];
    savedCountsLine(counts: {
        interruptions: number;
        copyPastes: number;
    }, rounds: number): string;
}
export type CodeOptions = Readonly<Record<string, never>>;
export interface CodePlaybookRegistryEntry {
    id: 'code';
    command: 'code';
    intent: string;
    artifactSchema: 3;
    runtimeProfile: {
        readonly kind: 'shared-factory';
        readonly compat: {
            readonly artifactSchema: 3;
            readonly runtimeAbi: number;
        };
    };
    requiredRoleIds: readonly ['coder'];
    concurrentRoleSets: readonly [];
    readonly repositoryEntry: Readonly<{
        firstPhase: 'new-work';
    }>;
    summaryPolicy: PlaybookSummaryPolicy;
    validateOptions(optionSlice: unknown): CodeOptions;
    createRuntime(options: CodeOptions, hostCapabilities: PlaybookHostConstructionCapabilities & PlaybookHostCapabilities): PlaybookRuntime;
}
export declare const codeStateCountLabels: {};
export declare const codeCopyPasteGuardNames: readonly ["directCommit", "irCommit", "moreTasks", "finalTask"];
export declare function codeSavedCountsLine(counts: {
    interruptions: number;
    copyPastes: number;
}, rounds: number): string;
export declare const codeSummaryPolicy: PlaybookSummaryPolicy;
export declare function validateCodeOptions(optionSlice: unknown): CodeOptions;
export declare const codePlaybookRegistryEntry: CodePlaybookRegistryEntry;
export default codePlaybookRegistryEntry;
