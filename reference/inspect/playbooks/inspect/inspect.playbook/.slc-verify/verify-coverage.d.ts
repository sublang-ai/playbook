import { type ControllerCompletionContract } from './controller-contract-value.js';
import { type ArtifactSchema, type GearsFsmConformanceOptions, type MachineConfigLike } from './verify.js';
/** The direct-Captain actor name in a compiled Playbook. */
export declare const CAPTAIN_ACTOR = "captain";
/** Legacy settings accepted for input compatibility. */
export interface CoverageBudget {
    maxInvocations?: number;
    maxAttempts?: number;
    maxDurationMs?: number;
}
export declare function resolveCoverageBudget(value?: CoverageBudget): Readonly<Required<CoverageBudget>>;
export declare class FsmCoverageDeadlineError extends Error {
    constructor();
}
type StateConfig = NonNullable<MachineConfigLike['states']>[string] & {
    always?: unknown;
    after?: unknown;
    entry?: unknown;
    exit?: unknown;
};
interface BoundTransition {
    guard?: unknown;
    target?: ResolvedNode[];
    reenter: boolean;
    actions: unknown[];
}
interface ResolvedNode {
    id: string;
    type: string;
    states: Record<string, ResolvedNode>;
    invoke: {
        id: string;
    }[];
    entry: unknown[];
    exit: unknown[];
    transitions: Map<string, BoundTransition[]>;
    always?: BoundTransition[];
    after: (BoundTransition & {
        eventType: string;
        delay: string | number;
    })[];
}
interface MachineLike {
    config: MachineConfigLike & StateConfig;
    provide: unknown;
    root: ResolvedNode;
    implementations?: {
        guards?: Record<string, unknown>;
        actions?: Record<string, unknown>;
    };
}
export declare function findMachine(fsmModule: unknown): MachineLike;
interface CoverageOptions {
    artifactSchema?: ArtifactSchema;
    sourceText?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    coverage?: CoverageBudget;
    controllerCompletionContract?: ControllerCompletionContract;
    machineInput?: Record<string, unknown>;
    onAdvisory?: (finding: string) => void;
}
interface AsyncGearsFsmConformanceOptions extends GearsFsmConformanceOptions, CoverageOptions {
}
export declare function checkFsmCoverage(fsmModule: unknown, options?: CoverageOptions): Promise<string[]>;
export declare function checkGearsFsmConformanceAsync(gears: string, fsmModule: unknown, options?: AsyncGearsFsmConformanceOptions): Promise<string[]>;
export declare function checkGearsFsmArtifact(gears: string, fsmModule: unknown, options?: AsyncGearsFsmConformanceOptions): Promise<string[]>;
/** Legacy timeout API. The local check has no work limits based on settings. */
export declare function fsmCoverageTestTimeout(_fsmModule: unknown, coverage?: CoverageBudget, controllerCompletionContract?: ControllerCompletionContract): number;
export declare function generateFsmCoverageTest(opts: {
    basename: string;
    fsmModule: string;
    /** Physical artifact filename, relative to the suite. */
    fsmSourceFile?: string;
    verifyModule: string;
    artifactSchema?: ArtifactSchema;
    coverage?: CoverageBudget;
    controllerCompletionContract?: ControllerCompletionContract;
}): string;
export declare function emitFsmCoverageTest(opts: {
    artifactDir: string;
    basename: string;
    verifyModule?: string;
    artifactSchema?: ArtifactSchema;
    coverage?: CoverageBudget;
    controllerCompletionContract?: ControllerCompletionContract;
    onAdvisory?: (finding: string) => void;
    write?: (path: string, content: string) => Promise<void>;
}): Promise<{
    path: string;
    diagnostics: string[];
}>;
export {};
