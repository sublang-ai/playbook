import { type Captain, type CaptainSession, type TuningSelection } from '@sublang/cligent/tmux-play';
export { isUltracodeSupported } from './ultracode.js';
import type { Effort, ModelDiscovery, PermissionPolicy } from '@sublang/cligent';
import type { JsonValue, PlaybookDeliveryRecord, PlaybookControlAction, PlaybookFailureCause, PlaybookRuntime, PlaybookRuntimeSnapshot, PlaybookStepRecord } from '@sublang/playbook/runtime';
import { type CaptainControllerPort } from '../captain.playbook/captain.playbook.js';
import type { PlaybookSummaryPolicy } from '../../code/playbooks/code/code.playbook/code.registry.js';
import type { Attachment } from '@sublang/cligent';
import type { SessionAssetRef } from './session-assets.js';
import { type RunRecordRead } from './run-record.js';
interface SessionAgent {
    /** Mutable next-turn execution capability; never structural identity. */
    readonly browser?: boolean;
    readonly skills?: readonly string[];
    readonly adapter: string;
    readonly model: TuningSelection;
    readonly effort: TuningSelection<Effort>;
    /** Adapter-scoped fast mode. Absence is the provider default; `false` is a
     * literal request, so this carries no provider-default sentinel. */
    readonly fastMode?: boolean;
    readonly ultracode?: boolean;
    /** The model every subagent of this agent runs on (DR-075), or `inherit`
     * for the agent's own model (DR-076). Absence is the provider default. */
    readonly subagentModel?: string;
    /** The effort every subagent of this agent runs at (DR-076). Absence leaves
     * each subagent's effort to the agent. */
    readonly subagentEffort?: Effort;
    readonly instruction?: string;
    readonly permissions?: PermissionPolicy;
}
/** Per-call tuning: erased from every structural envelope and snapshot. */
type TuningKey = 'model' | 'effort' | 'fastMode' | 'ultracode' | 'subagentModel' | 'subagentEffort';
interface PlayerLedgerEntry {
    readonly adapter: string;
    readonly instruction?: string;
    readonly permissions?: PermissionPolicy;
    resumeToken?: string;
}
type DeepReadonly<T> = T extends (...args: never[]) => unknown ? T : T extends readonly (infer Element)[] ? readonly DeepReadonly<Element>[] : T extends object ? {
    readonly [Key in keyof T]: DeepReadonly<T[Key]>;
} : T;
type SnapshotAgentEnvelope = DeepReadonly<Omit<SessionAgent, TuningKey | 'browser' | 'skills'>>;
type PlayerLedgerSnapshotEntry = DeepReadonly<PlayerLedgerEntry>;
export interface ProgressChange {
    snapshot?: PlaybookCaptainShellSnapshot | null;
    step?: Pick<PlaybookStepRecord, 'id' | 'stateId' | 'result' | 'reply' | 'backgroundTasks' | 'exchange'> & {
        kind: PlaybookStepRecord['kind'] | 'preparation' | 'investigation' | 'completion' | 'answer';
        runtimeSessionId: string;
        playbookId: string;
        /** The player whose reply this step saved. */
        workerEvidence?: {
            playerId: string;
        };
    };
}
export interface InterruptedReport {
    text: string;
    /** troubleshooting-10: the result the interrupted turn's investigation saved, by the run it investigated. */
    investigation?: {
        readonly rootSessionId: string;
        readonly diagnosis?: string;
        readonly failure?: string;
    };
    retentionUpdates?: readonly PlaybookCaptainRetentionUpdate[];
}
export interface PlaybookCaptainDeps {
    /** The session's working directory, absolute, given to every run whatever the process's own. */
    cwd: string;
    /** The host's adapter catalog in the same working directory as its players. */
    discoverModels?: (adapter: string, signal: AbortSignal) => Promise<ModelDiscovery>;
    presentTerminalOutputFor?: string;
    onTurnAttachments?: (references: readonly SessionAssetRef[]) => void;
    beginPreparationMedia?: (runtimeSessionId: string) => () => void;
    resolveAttachments?: (references: readonly SessionAssetRef[], signal: AbortSignal) => Promise<readonly Attachment[]>;
    /** Stop the host's active turn, including admitted tool calls, on preparation expiry or a required save failure. */
    abortPreparation?: (reason?: string) => void;
    recordProgress?: (change: ProgressChange) => Promise<void>;
    /**
     * troubleshooting-1: the session's replay record, read-only, from just after
     * `afterSeq`. Absent, the shell composes no run outline.
     */
    readRunRecord?: (options?: {
        afterSeq?: number;
    }) => Promise<RunRecordRead>;
    continuity?: {
        beforeCall(participantId: string, rootSessionId?: string): Promise<void>;
        acknowledged(participantId: string, token: string, rootSessionId?: string): void;
        adopted?(sourceRootId: string, targetRootId: string): void;
        reset(participantId: string, reason: 'missing_hint' | 'rejected_hint'): Promise<void>;
    };
    loadModule?: (specifier: string) => Promise<unknown>;
    createSessionId?: () => string;
    createCaptainRuntime?: (options: {
        readonly enabledPlaybooks: readonly {
            readonly id: string;
            readonly command: string;
            readonly intent: string;
        }[];
        readonly controller: CaptainControllerPort;
    }) => PlaybookRuntime;
}
export type PlaybookCaptainRuntimeProfile = {
    readonly kind: 'shared-factory';
    readonly compat: {
        readonly artifactSchema: 4;
        readonly runtimeAbi: number;
    };
} | {
    readonly kind: 'bespoke';
    readonly artifactSchema: 4;
};
export interface PlaybookCaptainRegistryEntry {
    id: string;
    command: string;
    intent: string;
    runtimeProfile: PlaybookCaptainRuntimeProfile;
    requiredRoleIds: readonly string[];
    concurrentRoleSets: readonly (readonly string[])[];
    summaryPolicy?: PlaybookSummaryPolicy;
    validateOptions(optionSlice: unknown): unknown;
    artifactSchema: 4;
    createRuntime(configuredOptions: unknown): PlaybookRuntime;
}
type PlaybookCaptainConversationSnapshot = {
    readonly kind: 'unopened';
} | {
    readonly kind: 'pinned';
    readonly token: string;
} | {
    readonly kind: 'needsCatchUp';
    readonly resume: string | false;
    readonly afterJournalSeq: number;
} | {
    readonly kind: 'needsSeeding';
};
interface PlaybookCaptainJournalRecord {
    readonly seq: number;
    readonly turnId: number;
    readonly kind: 'boss' | 'reply' | 'handoff' | 'action' | 'outcome';
    readonly payload: JsonValue;
}
export interface PlaybookCaptainFrameSnapshot {
    readonly playbookId: string;
    readonly sessionId: string;
    readonly rootSessionId: string;
    readonly depth: number;
    readonly parentSessionId?: string;
    readonly parentCallId?: string;
    readonly request?: string;
    readonly inputs?: readonly string[];
    readonly attachments?: readonly SessionAssetRef[];
    readonly options: JsonValue;
    readonly roleBindings: Readonly<Record<string, string>>;
    readonly runtime: DeepReadonly<PlaybookRuntimeSnapshot>;
}
interface PlaybookCaptainShellSnapshotFields {
    readonly schemaVersion: 5;
    readonly captain: {
        readonly sessionId: string;
        readonly runtime: DeepReadonly<PlaybookRuntimeSnapshot>;
        readonly agent: SnapshotAgentEnvelope;
        readonly conversation: PlaybookCaptainConversationSnapshot;
    };
    readonly playerSessions: Readonly<Record<string, PlayerLedgerSnapshotEntry>>;
    /** Every Captain and engagement UUID issued during this logical session. */
    readonly issuedSessionIds: readonly string[];
    readonly sequences: {
        readonly turn: number;
        readonly journal: number;
    };
    readonly journal: readonly PlaybookCaptainJournalRecord[];
    readonly pendingAttachments?: readonly SessionAssetRef[];
    readonly lastAction?: 'respond' | 'start' | 'switch' | 'resume' | 'dismiss' | 'deliver' | 'runtime' | 'recover';
    readonly lastSettlementStatus?: 'ok' | 'rejected' | 'failed';
}
/**
 * Complete JSON-safe durable state for one Captain shell between Boss turns.
 * The discriminated mode keeps chat snapshots free of stale engagement data.
 */
type PlaybookCaptainShellSnapshotValue = PlaybookCaptainShellSnapshotFields & ({
    readonly mode: 'chat';
    readonly frames?: never;
    readonly pendingBossQuestions?: never;
    readonly lastError?: never;
} | {
    readonly mode: 'engaged.parked';
    /** Root-to-leaf engagement order. */
    readonly frames: readonly PlaybookCaptainFrameSnapshot[];
    readonly pendingBossQuestions?: JsonValue;
    /** DR-063 §2: the parked failure's cause travels with its error. */
    readonly lastError?: {
        readonly name: string;
        readonly message: string;
        readonly cause?: PlaybookFailureCause;
    };
});
export type PlaybookCaptainShellSnapshot = DeepReadonly<PlaybookCaptainShellSnapshotValue>;
export interface PlaybookCaptainRetainedGeneration {
    /** Private to this Captain session, never part of portable recovery. */
    readonly playerResumeTokens?: Readonly<Record<string, string>>;
    readonly frames: readonly PlaybookCaptainFrameSnapshot[];
    /** Boss-facing description published for the retained root state, if any. */
    readonly rootStateDescription?: string;
}
export type PlaybookCaptainRetentionUpdate = {
    readonly kind: 'retain';
    readonly rootPlaybookId: string;
    readonly generation: PlaybookCaptainRetainedGeneration;
} | {
    readonly kind: 'clear';
    readonly rootPlaybookId: string;
};
export interface PlaybookCaptainSettlement {
    readonly snapshot: PlaybookCaptainShellSnapshot;
    readonly retentionUpdates: readonly PlaybookCaptainRetentionUpdate[];
}
/** tmux and headless front ends share this one durable Captain shell API. */
export interface PlaybookCaptainShell extends Captain {
    /** Bind already-owned evidence to the next visible Boss turn without changing its text. */
    setTurnAttachments(references: readonly SessionAssetRef[]): void;
    recordMediaEvidence(reference: SessionAssetRef, runtimeSessionId?: string): void;
    installRetainedGenerations(generations: Readonly<Record<string, PlaybookCaptainRetainedGeneration>>): Promise<void>;
    exportSnapshot(): PlaybookCaptainShellSnapshot | undefined;
    exportSettlement(): PlaybookCaptainSettlement | undefined;
    restore(session: CaptainSession, snapshot: PlaybookCaptainShellSnapshot): Promise<void>;
    /**
     * The active leaf's currently advertised runtime actions, as the host's own
     * reading of the control view the ControlView digest reads (CAPTAIN-60).
     * Declared optional because capability absence is member absence: a shell
     * that publishes no reader advertises nothing.
     */
    describeRuntimeActions?(): readonly PlaybookControlAction[];
    /** The active root's scoped proof, folded over its currently owned calls. */
    describeRootDelivery?(): PlaybookDeliveryRecord | undefined;
    /**
     * Select one currently advertised runtime action as the next Boss turn's
     * decision and return that turn's Boss text, which the host submits through
     * `handleBossTurn` (CAPTAIN-7).
     */
    submitRuntimeAction?(actionId: string): string;
    /**
     * The controls the shell effects on its own behalf, disjoint from the leaf's
     * advertised runtime actions (CAPTAIN-62). Declared optional for the same
     * reason: a shell that publishes no reader advertises nothing.
     */
    describeShellActions?(): readonly PlaybookControlAction[];
    /**
     * Select one currently advertised shell control as the next Boss turn's
     * decision and return that turn's Boss text, which the host submits through
     * `handleBossTurn` (CAPTAIN-7).
     */
    submitShellAction?(actionId: string): string;
    /** Report an interrupted attempt without dispatching work. */
    selectInterruptedReport?(input: string, report: InterruptedReport): void;
}
/**
 * Whether words may stand outside a code span in a statement the shell says
 * (CAPTAIN-9); the pure renderer accepts everything, and the shell passes its
 * guard.
 */
type Speakable = (text: string) => boolean;
/**
 * What the shell recorded of a failure: an error, which may carry the cause
 * the runtime decided (DR-063 §2), or that cause alone.
 */
interface RecordedFailure {
    readonly message?: string;
    readonly cause?: unknown;
}
type DescribePlaybook = (playbookId: string) => string;
/**
 * CAPTAIN-71: the one way a failure is put into words — `<Subject> failed:
 * <reason>.` — `subject` naming what failed in the Boss's words and `failure`
 * the error or cause the shell recorded.
 */
declare function failureStatement(subject: string, failure: RecordedFailure | undefined, describePlaybook?: DescribePlaybook, speakable?: Speakable): string;
/**
 * The two kinds of statement a report the shell says holds (CAPTAIN-69): a
 * listed fact and the failure line.
 */
type StatementKind = 'fact' | 'failure';
/** A statement the report assembly weighs. */
interface BossStatement {
    readonly text: string;
    /** Its kind, which decides what may drop it; a fact where absent. */
    readonly kind?: StatementKind;
    /** The reason a failure line states (CAPTAIN-67). */
    readonly reason?: string;
}
/** The statements of `statements` that stay, as CAPTAIN-69 assembles them. */
declare function bossReport(statements: readonly (string | BossStatement)[], reasons?: Iterable<string>): string[];
/** Validate, detach, and freeze one untrusted shell snapshot. */
export declare function assertPlaybookCaptainShellSnapshot(value: unknown): PlaybookCaptainShellSnapshot;
export declare function createPlaybookCaptainShell(options: unknown, deps: PlaybookCaptainDeps): PlaybookCaptainShell;
export declare const _internal: {
    failureStatement: typeof failureStatement;
    bossReport: typeof bossReport;
    RUNTIME_REASON_PHRASES: Readonly<Record<string, string>>;
    INVESTIGATION_INSTRUCTION: readonly string[];
    PREPARATION_RECORD_LINE: string;
};
export default createPlaybookCaptainShell;
