// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { AssetAbortSignal, AssetId, AssetImport, AssetFile, AssetReader, SessionAssetRef } from './asset-types.js';
export type { AssetId, AssetImport, AssetFile, AssetReader, SessionAssetRef, SessionTurnInput } from './asset-types.js';

export interface SessionBundle {
  readonly sessionId: string;
  readonly manifest: Uint8Array;
  readonly replay: Uint8Array;
  readonly assets: readonly AssetFile[];
  /** Verified physical bundle files relative to sessionsDir; replay is a logical prefix. */
  readonly files: readonly { readonly path: string; readonly byteLength: number }[];
}

export declare const RECORDS_STREAM_VERSION: 1;
export declare function defaultSessionsDir(): string;
export declare function openSessionStore(
  sessionsDir: string,
): PlaybookSessionStore;

export type ReplayJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly ReplayJsonValue[]
  | ReplayRecord;
export type ReplayRecord = {
  readonly [key: string]: ReplayJsonValue;
};
export interface ReplayStreamEntry {
  readonly v: 1;
  readonly seq: number;
  readonly role?: string;
  readonly record: ReplayRecord;
}
export interface ReplayStreamReadOptions {
  readonly afterSeq?: number;
}
export interface ReplayStreamReadResult {
  readonly entries: readonly ReplayStreamEntry[];
  readonly lastReadableSeq: number;
}
export interface LeaseReplayStreamReadResult extends ReplayStreamReadResult {
  readonly lastDurableSeq: number;
  readonly incomplete: boolean;
}
export type ReplayStreamStatus =
  | {
      readonly lastReadableSeq: number;
      readonly lastDurableSeq: number;
      readonly incomplete: boolean;
    }
  | {
      readonly lastReadableSeq: null;
      readonly lastDurableSeq: null;
      readonly incomplete: true;
    };
export interface PlaybookSessionSummary {
  readonly schemaVersion: number;
  readonly sessionId: string;
  readonly state: 'settled' | 'uncertain' | 'history-only';
  readonly cwd: string;
  readonly updatedAt: string;
}
export interface SkippedPlaybookSession {
  readonly sessionId: string;
  readonly reason: string;
}
export interface PlaybookSessionListResult {
  readonly sessions: readonly PlaybookSessionSummary[];
  readonly skipped: readonly SkippedPlaybookSession[];
}
export interface PlaybookSessionStore {
  readonly sessionsDir: string;
  list(): Promise<PlaybookSessionListResult>;
  read(sessionId: string): Promise<PlaybookSessionSummary>;
  readStream(
    sessionId: string,
    options?: ReplayStreamReadOptions,
  ): Promise<ReplayStreamReadResult>;
  acquire(sessionId: string): Promise<PlaybookSessionLease>;
}
export interface PlaybookSessionLease {
  readonly sessionId: string;
  readonly ownerToken: string;
  append(record: object, role?: string): Promise<void>;
  readStream(
    options?: ReplayStreamReadOptions,
  ): Promise<LeaseReplayStreamReadResult>;
  streamStatus(): ReplayStreamStatus;
  release(): Promise<ReplayStreamStatus>;
}

/** Recovery data is interpreted by the version-aware codec, not by live runtimes. */
export type SessionSnapshot = Readonly<Record<string, any>>;
export interface SessionEffectLedger {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly boundaries: readonly Readonly<Record<string, any>>[];
  readonly logicalOperations: readonly Readonly<Record<string, any>>[];
}
export interface SessionUnresolvedEffect {
  readonly classification: 'one-descendant-commit' | 'multiple-commits' |
    'rewritten-or-non-descendant' | 'worktree-only-change' |
    'concurrent-or-foreign-change' | 'observation-ambiguous' | 'incomplete';
  readonly baselineHead: string;
  readonly afterHead?: string;
  readonly commitOid?: string;
}
export type SessionRetentionUpdate =
  | { readonly kind: 'retain'; readonly rootPlaybookId: string; readonly generation: Readonly<Record<string, any>> }
  | { readonly kind: 'clear'; readonly rootPlaybookId: string };

export interface SessionExecutionProjection {
  readonly schemaVersion: 2;
  readonly scopedWorkflowId?: string;
  readonly captain: Readonly<Record<string, any>>;
  readonly players: readonly Readonly<Record<string, any>>[];
  readonly catalog: Readonly<Record<string, any>>;
}
export interface SessionStructuralProjection {
  readonly schemaVersion: 1;
  readonly scopedWorkflowId?: string;
  readonly captain: Readonly<Record<string, any>>;
  readonly players: readonly Readonly<Record<string, any>>[];
  readonly catalog: Readonly<Record<string, any>>;
}
export interface SessionStep {
  /** Host-owned exact producing boundary, saved with the accepted result. */
  readonly workerEvidence?: { readonly boundaryId: string; readonly playerId: string };
  readonly id: string;
  readonly kind: 'player' | 'captain' | 'script' | 'preparation' | 'investigation' | 'completion' | 'answer';
  readonly stateId: string;
  readonly runtimeSessionId: string;
  readonly playbookId: string;
  readonly result?: unknown;
}
export interface SessionPriorDelivery {
  /** Live frame owning the loss, possibly absent from the pre-turn snapshot. */
  readonly ownerSessionId: string;
  /** Ordered prefix of pre-turn frame scopes, with relay on a parent-to-child edge. */
  readonly path: readonly { readonly scopeId: string; readonly relay?: true }[];
}
export interface SessionProgressChange {
  readonly snapshot?: SessionSnapshot | null;
  readonly step?: SessionStep;
  /** Loss attribution for a write with an explicit null snapshot. */
  readonly priorDelivery?: SessionPriorDelivery;
  /** Confirms the last saved completion's success; the only member of its write. */
  readonly confirmedCompletionId?: string;
}
export interface SessionRecovery {
  readonly schemaVersion: 6;
  readonly kind: 'captain-session';
  readonly sessionId: string;
  readonly cwd: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly state: 'settled' | 'uncertain';
  readonly structuralProjection: SessionStructuralProjection;
  readonly lastAppliedExecutionProjection: SessionExecutionProjection;
  readonly snapshot: SessionSnapshot;
  readonly effectLedger: SessionEffectLedger;
  readonly unresolvedEffects: readonly SessionUnresolvedEffect[];
  readonly retainedGenerations?: Readonly<Record<string, any>>;
  readonly uncertain?: {
    readonly input: string;
    readonly attachments?: readonly SessionAssetRef[];
    readonly attemptId: string;
    readonly attemptNumber: number;
    readonly baseUpdatedAt: string | null;
    readonly markedAt: string;
    readonly attemptedExecutionProjection: SessionExecutionProjection;
    readonly abandonment?: Readonly<Record<string, any>>;
    readonly progress?: {
      readonly snapshot: SessionSnapshot | null;
      readonly steps: readonly SessionStep[];
      readonly positionStepId?: string | null;
      readonly priorDelivery?: SessionPriorDelivery;
      readonly confirmedCompletionId?: string;
    };
  };
}
export interface SessionReplayCheckpoint {
  readonly seq: number;
  readonly sha256: string;
  readonly incomplete: boolean;
}
export type SessionManifest = Omit<SessionRecovery, 'schemaVersion'> & {
  readonly schemaVersion: 7;
  readonly assets?: { readonly version: 1; readonly entries: readonly SessionAssetRef[] };
  readonly replay: SessionReplayCheckpoint;
  readonly contextSeq: number;
} | {
  readonly schemaVersion: 7;
  readonly assets?: { readonly version: 1; readonly entries: readonly SessionAssetRef[] };
  readonly kind: 'captain-session';
  readonly state: 'history-only';
  readonly sessionId: string;
  readonly cwd: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly replay: SessionReplayCheckpoint;
  readonly contextSeq: number | null;
  readonly reason: string;
};
export type StoredSessionManifest = SessionManifest | {
  readonly schemaVersion: number;
  readonly sessionId: string;
  readonly cwd?: unknown;
  readonly [key: string]: unknown;
};
export interface SessionGraph {
  readonly initial: string;
  readonly nodes: readonly { readonly id: string; readonly kind: 'state' | 'final'; readonly tags: readonly string[]; readonly parent?: string; readonly role?: string; readonly description?: string }[];
  readonly edges: readonly { readonly id: string; readonly from: string; readonly to: string; readonly event: string }[];
}
export interface SessionContext {
  readonly type: 'session_context';
  readonly timestamp: number;
  readonly contextVersion: 1;
  readonly captainId: string;
  readonly configuration: SessionExecutionProjection;
  readonly graphs: readonly { readonly playbookId: string; readonly graph: SessionGraph | null }[];
  readonly initialVisible: readonly string[];
}
export interface SessionHistory extends ReplayStreamReadResult {
  readonly synthetic?: true;
  readonly missing: boolean;
  readonly incomplete: boolean;
  readonly pendingTail: boolean;
  readonly damage?: { readonly seq: number; readonly offset: number; readonly reason: string };
  readonly digests: readonly string[];
  readonly completeBytes: number;
}
export interface SessionValidation {
  readonly integrityValid: boolean;
  readonly sessionId: string;
  readonly resumable: boolean;
  readonly reasons: readonly string[];
  readonly manifest: StoredSessionManifest;
  readonly history: SessionHistory;
}
export interface SessionHints {
  readonly jobs: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly captain?: { readonly kind: 'pinned'; readonly token: string } | { readonly kind: 'needsCatchUp'; readonly resume: string | false; readonly afterJournalSeq: number };
}
export interface SessionFreshBoundary {
  readonly cwd: string;
  readonly structuralProjection: SessionStructuralProjection;
  readonly executionProjection: SessionExecutionProjection;
  readonly snapshot: SessionSnapshot;
  readonly context?: SessionContext;
  readonly onLegacyRecord?: (record: any) => void | Promise<void>;
  readonly onInvalidRecord?: (record: any) => void | Promise<void>;
  /**
   * Whether this fresh session may take over the unfinished runs of `sessionId`. Omit it to admit every session.
   * May be asked about any unreadable session, in any working directory, and is awaited while the chosen session's
   * lease is held: answer `false` rather than throw, and do not call this lease.
   */
  readonly mayAdoptFrom?: (sessionId: string) => boolean | Promise<boolean>;
}
export interface PlaybookSessionLifecycle extends PlaybookSessionLease {
  importAsset(input: AssetImport): Promise<SessionAssetRef>;
  resolveAttachments(references: readonly SessionAssetRef[], options?: { readonly signal?: AssetAbortSignal }): Promise<readonly { readonly path: string; readonly mimeType?: string }[]>;
  readAsset(reference: SessionAssetRef | AssetId, options?: { readonly signal?: AssetAbortSignal }): Promise<Uint8Array>;
  openAsset(reference: SessionAssetRef | AssetId, options?: { readonly signal?: AssetAbortSignal }): Promise<AssetReader>;
  describeAsset(assetId: AssetId): Promise<SessionAssetRef>;
  read(): Promise<SessionRecovery | undefined>;
  readManifest(): Promise<StoredSessionManifest>;
  initializeSettledWithPredecessor(options: SessionFreshBoundary): Promise<SessionRecovery>;
  abandonFreshSettled(options: { expected: SessionRecovery }): Promise<boolean>;
  beginTurn(options: { input: string; attachments?: readonly SessionAssetRef[]; attemptId: string; attemptedExecutionProjection: SessionExecutionProjection }): Promise<SessionRecovery>;
  beginRetry(options: { expectedAttemptId: string; nextAttemptId: string }): Promise<SessionRecovery>;
  recordProgress(change: SessionProgressChange): Promise<void>;
  settle(options: { attemptId: string; snapshot: SessionSnapshot; unresolvedEffects: readonly SessionUnresolvedEffect[]; retentionUpdates?: readonly SessionRetentionUpdate[] }): Promise<SessionRecovery>;
  discard(options: { attemptId: string }): Promise<SessionRecovery | undefined>;
  beginUnresolvedEffectAbandonment(options: any): Promise<any>;
  completeUnresolvedEffectAbandonment(options: any): Promise<any>;
  recoverUnresolvedEffectAbandonment(): Promise<SessionRecovery | undefined>;
  writeEffectLedger(authority: any, commands: readonly Readonly<Record<string, any>>[]): Promise<SessionEffectLedger>;
  assertOwner(): Promise<any>;
  assertContinuable(context?: { cwd?: string; executionProjection?: SessionExecutionProjection }): Promise<SessionValidation>;
  recordContext(context: SessionContext): Promise<number>;
  readHints(): Promise<SessionHints>;
  moveHints(sourceRootId: string, targetRootId: string): void;
  acknowledgeHint(participantId: string, token: string, rootId?: string): void;
  clearHint(participantId: string, rootId?: string): Promise<void>;
}
export interface SharedSessionStore {
  readAsset(sessionId: string, reference: SessionAssetRef | AssetId, options?: { readonly signal?: AssetAbortSignal }): Promise<Uint8Array>;
  openAsset(sessionId: string, reference: SessionAssetRef | AssetId, options?: { readonly signal?: AssetAbortSignal }): Promise<AssetReader>;
  describeAsset(sessionId: string, assetId: AssetId): Promise<SessionAssetRef>;
  exportBundle(sessionId: string): Promise<SessionBundle>;
  readonly sessionsDir: string;
  prepare(): Promise<void>;
  read(sessionId: string): Promise<SessionRecovery>;
  readManifest(sessionId: string): Promise<StoredSessionManifest>;
  /** Observation only; mutations still require acquiring the lease. */
  readLeaseState(sessionId: string): Promise<'active' | 'idle' | 'unknown'>;
  readHistory(sessionId: string, options?: ReplayStreamReadOptions): Promise<SessionHistory>;
  readStream(sessionId: string, options?: ReplayStreamReadOptions): Promise<ReplayStreamReadResult>;
  readSummary(sessionId: string): Promise<PlaybookSessionSummary>;
  listSummaries(): Promise<PlaybookSessionListResult>;
  latest(options?: { preferredCwd?: string; onLegacyRecord?: (record: any) => void | Promise<void> }): Promise<SessionRecovery>;
  acquire(sessionId: string): Promise<PlaybookSessionLifecycle>;
  acquireManagement(sessionId: string): Promise<{ readonly sessionId: string; readonly ownerToken: string; assertOwner(): Promise<unknown>; release(): Promise<void> }>;
  validate(sessionId: string, context?: { cwd?: string; executionProjection?: SessionExecutionProjection }): Promise<SessionValidation>;
  delete(sessionId: string): Promise<void>;
}
export declare function createSessionStore(options?: {
  maxAssetBytes?: number;
  sessionsDir?: string;
  /**
   * Default `true`. `false` refuses, rather than creates, a missing sessions directory or ancestor when preparing
   * session payload, lease, asset or migration directories. Machine-identity provisioning keeps its own rule and may
   * still create its directory, including an ancestor it shares with the sessions directory.
   */
  createSessionsDir?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  homeDir?: string;
  [key: string]: any;
}): SharedSessionStore;
export declare function validateSessionManifest(value: unknown): SessionManifest;
export declare function validateSessionContext(value: unknown): SessionContext;
export declare function projectCaptainSessionStructure(value: SessionExecutionProjection): SessionStructuralProjection;
export declare function validateCaptainSessionExecutionProjection(value: unknown): SessionExecutionProjection;
export declare function validateCaptainSessionStructuralProjection(value: unknown): SessionStructuralProjection;
export declare function assertCaptainSessionExecutionCompatible(structural: SessionStructuralProjection, execution: SessionExecutionProjection): SessionExecutionProjection;
export declare function attachSessionHints(snapshot: SessionSnapshot, hints: SessionHints): SessionSnapshot;

/** Whether discarding an uncertain turn restores its untouched baseline. */
export declare function isUncertainTurnDiscardable(record: SessionRecovery): boolean;
