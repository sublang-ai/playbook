// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { TmuxPlayApprovalHandler } from '@sublang/cligent/tmux-play';
export type { TmuxPlayApprovalHandler, TmuxPlayApprovalRequest } from '@sublang/cligent/tmux-play';
import type { SessionTurnInput } from './session-assets.js';
export type { SessionTurnInput, SessionAssetRef, SessionRecord, PlaybookEvidenceRecord } from './session-assets.js';
import type { PlaybookControlAction } from '@sublang/playbook/runtime';
import type { PlaybookCaptainSettlement, PlaybookCaptainShell, PlaybookCaptainShellSnapshot } from './playbook-captain.js';
import type { PlaybookEffectLedger } from './host-capabilities.js';
import type { PlaybookSessionLifecycle, SessionExecutionProjection, SessionStructuralProjection, SessionFreshBoundary, SessionRecovery } from './session-store.js';

export interface SessionHost {
  readonly shell: PlaybookCaptainShell;
  readonly host: {
    runBossTurn(input: string): Promise<void>;
    /** A delivered close has already settled the specified attempt when this returns its record. */
    runBossTurn(input: string, attemptId: string): Promise<{ record: SessionRecovery; settlement: PlaybookCaptainSettlement } | undefined>;
    abortActiveTurn(reason?: string): void;
    dispose(): Promise<void>;
    [key: string]: any;
  };
  readonly snapshot: PlaybookCaptainShellSnapshot;
  reconcileRepositoryEffects(): Promise<PlaybookEffectLedger>;
}
export interface SessionHostOptions {
  /** Ephemeral host callback; persisted turn IDs, no hidden control calls. */
  readonly approvalHandler?: TmuxPlayApprovalHandler;
  readonly config: SessionExecutionProjection;
  readonly sessionId?: string;
  readonly cwd: string;
  readonly sessionLease: PlaybookSessionLifecycle;
  readonly loadModule: (specifier: string) => Promise<any>;
  readonly restoreSnapshot?: PlaybookCaptainShellSnapshot;
  readonly reconcileUncertainTurnReplay?: boolean;
  readonly signal?: AbortSignal;
  readonly [key: string]: any;
}
export declare function createCaptainSessionHost(options: SessionHostOptions): Promise<SessionHost>;
export declare function installRetainedGenerationsForLaunch(options: {
  lease: PlaybookSessionLifecycle;
  shell: PlaybookCaptainShell;
  freshBoundary?: SessionFreshBoundary;
  onFreshRecord?: (record: SessionRecovery | undefined) => void;
  onLegacyRecord?: (record: any) => void | Promise<void>;
  onInvalidRecord?: (record: any) => void | Promise<void>;
  mayAdoptFrom?: SessionFreshBoundary['mayAdoptFrom'];
  retainedGenerations?: Readonly<Record<string, any>>;
  reconcileRepositoryEffects?: () => Promise<PlaybookEffectLedger>;
}): Promise<Readonly<Record<string, any>>>;
export declare function executionConfigFromPlan(plan: any): SessionExecutionProjection;
export declare function validateFrozenExecutionConfig(structural: SessionStructuralProjection, execution: SessionExecutionProjection, dependencies: { loadModule: (specifier: string) => Promise<any>; prepareRegistryModule?: (request: {id: string; from: string; authoredFrom: string}) => Promise<string | void> }): Promise<SessionExecutionProjection>;
export declare function driveHeadlessCaptainTurn(options: any): Promise<any>;
/** Playbook id to registry module specifier, supplied at launch ahead of `playbooks.<id>.from` (DR-083). */
export type PlaybookModuleLocations = Readonly<Record<string, string>>;
export interface LaunchPlanModuleOptions {
  /** Absolute paths become file URLs; file URLs and package specifiers are kept; relative paths are refused. */
  readonly modules?: PlaybookModuleLocations;
  readonly [key: string]: any;
}
export declare function normalizeLaunchPlan(top: any, options?: LaunchPlanModuleOptions): Promise<any>;
export declare function loadLaunchPlan(options: LaunchPlanModuleOptions): Promise<any>;
export declare function composeGenericConfig(top: any, loadModule: (specifier: string) => Promise<any>, configPath?: string): Promise<any>;
export declare function projectTmuxConfig(plan: any): any;
export declare function resolveLaunchSessionsDir(options: any): string;

import type { SharedSessionStore, ReplayStreamStatus, ReplayStreamEntry, SessionGraph } from './session-store.js';
export interface OpenSessionHostOptions {
  /** Live tool approval only; never serialized or restored from replay. */
  readonly approvalHandler?: TmuxPlayApprovalHandler;
  readonly store?: SharedSessionStore;
  readonly sessionsDir?: string;
  readonly sessionId?: string;
  readonly mode?: 'new' | 'continue' | 'retry' | 'recover';
  readonly cwd?: string;
  readonly config?: SessionExecutionProjection;
  readonly plan?: any;
  readonly loadModule?: (specifier: string) => Promise<any>;
  readonly prepareRegistryModule?: (request: {id: string; from: string; authoredFrom: string}) => Promise<string | void>;
  readonly observers?: readonly { onRecord?(record: any): void | Promise<void> }[];
  readonly onStoredRecord?: (record: ReplayStreamEntry, status: ReplayStreamStatus) => void | Promise<void>;
  readonly onCheckpoint?: (record: SessionRecovery) => void | Promise<void>;
  readonly onIncomplete?: () => void | Promise<void>;
  /**
   * Whether a fresh session may take over the unfinished runs of `sessionId`,
   * which rewrites that session. Omit it to admit every session.
   *
   * Asked before a session is leased; one refused then is not changed and the
   * next older one is asked about. Asked again, and awaited, while the chosen
   * session's lease is held: settle promptly and do not call the lease being
   * opened. A refusal then leaves the fresh session empty.
   *
   * It may be asked about any unreadable session in the store, in any working
   * directory: answer `false` rather than throw. A throw, a rejection or any
   * answer but a boolean fails the opening with nothing taken over; what is
   * left of the fresh session goes with `store.delete(sessionId)`.
   */
  readonly mayAdoptFrom?: SessionFreshBoundary['mayAdoptFrom'];
  readonly graphs?: readonly { playbookId: string; graph: SessionGraph | null }[];
  readonly initialVisible?: readonly string[];
  readonly [key: string]: any;
}
export interface SessionHostController {
  readonly sessionId: string;
  readonly host: SessionHost['host'];
  readonly shell: PlaybookCaptainShell;
  readonly lease: PlaybookSessionLifecycle;
  read(): Promise<SessionRecovery | undefined>;
  handleBossTurn(input: string | SessionTurnInput): Promise<SessionRecovery>;
  /**
   * The active leaf's currently advertised runtime actions, read live between
   * turns; empty whenever nothing is advertised, a turn is active, or the
   * leaf's control view cannot be read. Each pair carries the leaf's own
   * `standing` and its `reason`, so a host never draws a control without
   * saying what running it would do (DR-063).
   */
  listRuntimeActions(): readonly PlaybookControlAction[];
  /**
   * Submit one currently advertised runtime action as the session's next turn.
   * The turn is the same durable transaction `handleBossTurn` runs, and its
   * decision is the submitted selection, so no decision model call is made.
   */
  submitRuntimeAction(actionId: string): Promise<SessionRecovery>;
  /**
   * List the shell's advertised controls between turns. An eligible parked
   * run with complete delivery proof offers `close-delivered`. Render its
   * advertised label and standing. `listRuntimeActions` reads the leaf.
   */
  listShellActions(): readonly PlaybookControlAction[];
  /**
   * Submit one currently advertised shell control as the session's next turn.
   * Give-up and close use the shell's decision and reply without a model
   * call. A successful delivered close returns the saved session. Observers
   * receive success after the journal ending and retention clear are durable.
   */
  submitShellAction(actionId: string): Promise<SessionRecovery>;
  retry(): Promise<SessionRecovery>;
  /** Restore and report recorded uncertainty without running work; settled pauses require Boss input. Never discards work.
   * After this live controller becomes uncertain, dispose and reopen with mode:'recover' first. */
  recover(input?: string): Promise<SessionRecovery>;
  dispose(): Promise<void>;
}
export declare function openSessionHost(options: OpenSessionHostOptions): Promise<SessionHostController>;
export declare function discardSessionUncertain(store: SharedSessionStore, sessionId: string): Promise<SessionRecovery | undefined>;
