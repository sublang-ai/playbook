import { RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import { openSessionHost } from './session-host.js';
export type Disposition = 'unchanged' | 'one-descendant-commit' | 'deferred';
/** One player step: its `committed` outcome and its Boss question's dispositions. */
export interface ReportStep {
    readonly id: string;
    readonly committed?: Disposition;
    readonly question?: Disposition;
}
export declare const CLOSING = "An action just settled";
export declare const DECISION = "Select exactly one action from the closed set";
export declare const CLASSIFIER = "Classify the following Boss message";
export declare const PREPARATION = "You are Captain preparing an interrupted playbook";
export declare const QUESTION_CHECK = "Check whether existing instructions already answer";
export declare const JUDGE = "This is hidden control work.";
/**
 * A registry entry for `flow`: its steps run in order, each a governed player
 * call of role `worker` that ends `committed` or asks Boss a question, and a
 * failure parks in `failed` keeping a JSON-safe `lastError`.
 */
export declare function reportFlowEntry(steps: readonly ReportStep[]): {
    id: string;
    command: string;
    intent: string;
    artifactSchema: 3;
    runtimeProfile: {
        kind: "shared-factory";
        compat: Readonly<{
            readonly artifactSchema: 3;
            readonly runtimeAbi: typeof RUNTIME_ABI;
        }>;
    };
    requiredRoleIds: string[];
    concurrentRoleSets: readonly [];
    validateOptions: (options: unknown) => {};
    createRuntime: (configuredOptions: unknown, hostCapabilities: any) => import("../captain.playbook/captain.playbook.ts").PlaybookRuntime;
};
export interface PlayerExchange {
    /** The prompt the player received, its role block removed. */
    readonly body: string;
    readonly cwd: string;
    git(...args: string[]): string;
    file(path: string, text: string): Promise<void>;
}
/** One player exchange: acts on the worktree and returns the reply, or throws. */
export type PlayerScript = (exchange: PlayerExchange) => Promise<string> | string;
/** One Captain control reply for a prompt. */
export type CaptainScript = (prompt: string) => string;
export interface LedgerReportOptions {
    readonly steps?: readonly ReportStep[];
    /**
     * A directory an earlier process left, its worktree and session reused and
     * kept; a fresh temporary one, removed afterwards, where absent.
     */
    readonly root?: string;
    /** The session to open, as `mode` opens it; a new session where absent. */
    readonly sessionId?: string;
    readonly mode?: 'new' | 'continue' | 'retry' | 'recover';
    /** Omit the shell's optional replay reader while keeping durable writes. */
    readonly includeRunRecord?: boolean;
    /** Run in the worktree after its baseline commit, before the session opens. */
    readonly prepare?: (h: LedgerReportHarness) => Promise<void> | void;
}
export interface LedgerReportHarness {
    readonly cwd: string;
    git(...args: string[]): string;
    file(path: string, text: string): Promise<void>;
    /** Player exchanges, consumed in order. */
    readonly players: PlayerScript[];
    /** Runtime judge replies (readings and guards), consumed in order. */
    readonly judges: CaptainScript[];
    /** The Captain's decision; `deliver` unless set. */
    decide: CaptainScript;
    /** The Boss-message classifier; a reply to the first step's question unless set. */
    classify: CaptainScript;
    /** A recovery preparation's result; `blocked` unless set. */
    prepare: CaptainScript;
    /** A closing reply's model text. */
    close: CaptainScript;
    /** Every player prompt body, in order. */
    readonly playerPrompts: string[];
    /** Every closing-reply prompt, in order. */
    readonly closingPrompts: string[];
    /** Each durable unresolved-effect abandonment `begin` or `complete`, in order. */
    readonly abandonmentCalls: string[];
    /** Every reply presented to Boss, in order. */
    readonly replies: string[];
    /** Every Captain shell FSM telemetry payload, in order. */
    readonly shellStates: Record<string, unknown>[];
    /** Called after each progress write the session store accepts. */
    afterProgress?: (change: any) => void;
    /** Rewrites each batch of ledger commands before it is written. */
    ledgerCommands?: (commands: any) => any;
    /** Rewrites each progress change and settlement before it is stored. */
    stored?: (value: any) => any;
    /** Rewrites the written ledger as the runtime is given it. */
    ledgerView?: (ledger: any) => any;
    /** Set to cancel the turn whose reply is presented next, once it is emitted. */
    cancelNextReply: boolean;
    /** Set to make every later store write fail, as a process lost mid-turn. */
    crashed: boolean;
    controller: Awaited<ReturnType<typeof openSessionHost>>;
    turn(text: string): ReturnType<LedgerReportHarness['controller']['handleBossTurn']>;
    /** Dispose this controller and open the same session again in `mode`. */
    reopen(mode: 'continue' | 'retry' | 'recover'): Promise<void>;
    /** The replies presented since `from`. */
    since(from: number): string[];
}
/** Runs `body` over one fresh worktree and session, cleaning up after it. */
export declare function withLedgerReports(options: LedgerReportOptions, body: (h: LedgerReportHarness) => Promise<void>): Promise<void>;
/** The `✓`/`~` commit line for `commits` on `branch` (CAPTAIN-83). */
export declare const commitLine: (commits: readonly string[], branch?: string, mark?: string) => string;
/** A player exchange that writes `path` and commits it, replying `reply`. */
export declare const commits: (path: string, reply?: string) => PlayerScript;
export declare const guard: (name: string, fields?: Record<string, unknown>) => CaptainScript;
export declare const notYet: (account: string, followUp?: string) => CaptainScript;
