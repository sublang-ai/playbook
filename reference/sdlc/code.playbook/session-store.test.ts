// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { writeFileSync, type StatOptions } from 'node:fs';
import { createHash } from 'node:crypto';
import { manifestFromRecovery, recoveryFromManifest, contextFromRecovery, attachSessionHints, attachRetainedHints } from './bin/portable-codec.js';
import { readFixtureManifest, decodeFixtureManifest, readFixtureReplay, writeFixtureReplay, writeFixtureFile } from './test-support/session-persistence.js';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  truncate,
  unlink,
  writeFile,
} from 'node:fs/promises';
import * as nodeFs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertCaptainSessionExecutionCompatible,
  assertReplayAppendArguments,
  captainSessionSelectedMembers,
  createCaptainSessionStore,
  defaultCaptainSessionsDir,
  isUncertainTurnDiscardable,
  projectCaptainSessionStructure,
  sanitizeReplayRecord,
  validateCaptainSessionExecutionProjection,
  validateCaptainSessionRecord,
  validateCaptainSessionStructuralProjection,
} from './bin/session-store.js';

const tempDirs: string[] = [];
const sessionId = '90000000-0000-4000-8000-000000000021';
const secondSessionId = '90000000-0000-4000-8000-000000000025';
const attempt1 = '90000000-0000-4000-8000-000000000022';
const attempt2 = '90000000-0000-4000-8000-000000000023';
const attempt3 = '90000000-0000-4000-8000-000000000024';
const tokenO = 'a0000000-0000-4000-8000-000000000001';
const tokenN = 'a0000000-0000-4000-8000-000000000002';
const tokenR = 'a0000000-0000-4000-8000-000000000003';
const tokenThird = 'a0000000-0000-4000-8000-000000000004';
const tempId = 'b0000000-0000-4000-8000-000000000001';
const instant = new Date('2026-08-11T21:00:00.000Z');
const captainRuntimeId = '80000000-0000-4000-8000-000000000001';
const frameRuntimeId = '80000000-0000-4000-8000-000000000002';
const childFrameRuntimeId = '80000000-0000-4000-8000-000000000003';
const reviewRootRuntimeId = '80000000-0000-4000-8000-000000000004';
const replayFixtureSessionId = '93000000-0000-4000-8000-000000000001';
const replayFixtureUrl = new URL(
  `./fixtures/${replayFixtureSessionId}.records.jsonl`,
  import.meta.url,
);

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function fixtureDir() {
  const root = await mkdtemp(join(tmpdir(), 'captain-session-store-'));
  tempDirs.push(root);
  return { root, sessionsDir: join(root, 'sessions') };
}

// DR-111: a replay stream is the session's segment log; these cases use
// its first segment.
function replayStreamPath(sessionsDir: string, id = sessionId) {
  return join(sessionsDir, `${id}.replay`, '000000000001.jsonl');
}

function replayEnvelope(
  seq: number,
  record: Record<string, unknown> = { type: `record-${seq}` },
  role?: string,
) {
  return {
    v: 1,
    seq,
    ...(role === undefined ? {} : { role }),
    record,
  };
}

function replayLine(value: unknown) {
  return `${JSON.stringify(value)}\n`;
}

async function writeReplayStream(
  sessionsDir: string,
  text: string,
  id = sessionId,
) {
  await mkdir(sessionsDir, { recursive: true, mode: 0o700 });
  await chmod(sessionsDir, 0o700);
  const path = replayStreamPath(sessionsDir, id);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await chmod(dirname(path), 0o700);
  await writeFile(path, text, { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
}

type ReplayReadEvent = {
  position: number;
  length: number;
  bytesRead: number;
};

function observedReplayFs(
  streamPath: string,
  events: ReplayReadEvent[],
  hooks: {
    onPath?: (operation: 'lstat' | 'open', path: string) => void;
    afterRead?: (readNumber: number) => void | Promise<void>;
  } = {},
) {
  let readNumber = 0;
  return {
    async lstat(path: string, options?: StatOptions) {
      hooks.onPath?.('lstat', path);
      return lstat(path, options);
    },
    async open(path: string, flags: string | number, mode?: number) {
      hooks.onPath?.('open', path);
      const handle = await open(path, flags as any, mode);
      if (path !== streamPath) return handle;
      return {
        stat: (options?: StatOptions) => handle.stat(options),
        async read(
          buffer: Buffer,
          offset: number,
          length: number,
          position: number,
        ) {
          const result = await handle.read(buffer, offset, length, position);
          events.push({ position, length, bytesRead: result.bytesRead });
          readNumber += 1;
          await hooks.afterRead?.(readNumber);
          return result;
        },
        close: () => handle.close(),
      };
    },
  };
}

type ReplayMutationEvent = {
  call: number;
  path: string;
};

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

function observedReplayMutationFs(
  sessionsDir: string,
  streamPath: string,
  hooks: {
    beforeReplayWrite?: (
      event: ReplayMutationEvent,
    ) => void | Promise<void>;
    afterReplayWrite?: (
      event: ReplayMutationEvent,
    ) => void | Promise<void>;
    beforeReplaySync?: (
      event: ReplayMutationEvent,
    ) => void | Promise<void>;
    beforeSessionsSync?: (
      event: ReplayMutationEvent,
    ) => void | Promise<void>;
    beforeReplayStat?: (
      event: ReplayMutationEvent,
    ) => void | Promise<void>;
  } = {},
) {
  // DR-111: every segment of the session's log is replay; a directory sync
  // of the sessions or replay directory publishes a new segment's name.
  const replayDir = join(sessionsDir, `${sessionId}.replay`);
  const isReplayPath = (path: string) => path === streamPath || path.startsWith(`${replayDir}/`) || path.startsWith(`${replayDir}\\`);
  let replayWrites = 0;
  let replaySyncs = 0;
  let sessionsSyncs = 0;
  let ownerOpens = 0;
  let replayOpens = 0;
  let replayPathStats = 0;
  let replayHandleStats = 0;
  let replayCloses = 0;
  let sessionsDirStats = 0;
  const observeWrite = async <T>(operation: () => Promise<T>) => {
    replayWrites += 1;
    const event = { call: replayWrites, path: streamPath };
    await hooks.beforeReplayWrite?.(event);
    const result = await operation();
    await hooks.afterReplayWrite?.(event);
    return result;
  };
  return {
    counts: () => ({
      replayWrites,
      replaySyncs,
      sessionsSyncs,
      ownerOpens,
      replayOpens,
      replayPathStats,
      replayHandleStats,
      replayCloses,
      sessionsDirStats,
    }),
    reset() {
      replayWrites = 0;
      replaySyncs = 0;
      sessionsSyncs = 0;
      ownerOpens = 0;
      replayOpens = 0;
      replayPathStats = 0;
      replayHandleStats = 0;
      replayCloses = 0;
      sessionsDirStats = 0;
    },
    fsOps: {
      async lstat(path: string, options?: StatOptions) {
        if (isReplayPath(path)) { replayPathStats += 1; await hooks.beforeReplayStat?.({ call: replayPathStats, path }); }
        if (path === sessionsDir) sessionsDirStats += 1;
        return lstat(path, options);
      },
      async open(path: string, flags: string | number, mode?: number) {
        if (path.endsWith('/owner.json')) ownerOpens += 1;
        const handle = await open(path, flags as any, mode);
        if (isReplayPath(path)) {
          replayOpens += 1;
          return new Proxy(handle as any, {
            get(target, property) {
              if (property === 'stat') {
                return (...args: unknown[]) => {
                  replayHandleStats += 1;
                  return target.stat(...args);
                };
              }
              if (property === 'write') {
                return (...args: unknown[]) =>
                  observeWrite(() => target.write(...args));
              }
              if (property === 'writeFile') {
                return (...args: unknown[]) =>
                  observeWrite(() => target.writeFile(...args));
              }
              if (property === 'appendFile') {
                return (...args: unknown[]) =>
                  observeWrite(() => target.appendFile(...args));
              }
              if (property === 'sync') {
                return async () => {
                  replaySyncs += 1;
                  await hooks.beforeReplaySync?.({
                    call: replaySyncs,
                    path,
                  });
                  return target.sync();
                };
              }
              if (property === 'close') {
                return (...args: unknown[]) => {
                  replayCloses += 1;
                  return target.close(...args);
                };
              }
              const value = Reflect.get(target, property, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        }
        if (path === sessionsDir || path === replayDir) {
          return new Proxy(handle as any, {
            get(target, property) {
              if (property === 'sync') {
                return async () => {
                  sessionsSyncs += 1;
                  await hooks.beforeSessionsSync?.({
                    call: sessionsSyncs,
                    path,
                  });
                  return target.sync();
                };
              }
              const value = Reflect.get(target, property, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        }
        return handle;
      },
    },
  };
}

function executionProjection(
  options: {
    captainModel?: string;
    playerModel?: string;
    playerId?: string;
  } = {},
) {
  const playerId = options.playerId ?? 'dev.coder';
  return {
    schemaVersion: 2,
    captain: {
      adapter: 'claude',
      model:
        options.captainModel === undefined
          ? { kind: 'provider-default' }
          : { kind: 'value', value: options.captainModel },
      effort: { kind: 'provider-default' },
      permissions: { mode: 'auto' },
    },
    players: [
      {
        id: playerId,
        adapter: 'codex',
        model:
          options.playerModel === undefined
            ? { kind: 'provider-default' }
            : { kind: 'value', value: options.playerModel },
        effort: { kind: 'value', value: 'high' },
        permissions: { fileWrite: 'ask' },
      },
    ],
    catalog: {
      code: {
        id: 'code',
        from: '@sublang/playbook/code/registry',
        manifestCommand: 'code',
        command: 'code',
        intent: 'Implement a requested change.',
        artifactSchema: 4,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
        roles: {
          coder: {
            playerId,
            model:
              options.playerModel === undefined
                ? { kind: 'provider-default' }
                : { kind: 'value', value: options.playerModel },
            effort: { kind: 'value', value: 'high' },
          },
        },
        options: {},
      },
    },
  };
}

function parkedState(stateId = 'routing') {
  return {
    value: stateId,
    activeStateIds: [stateId],
    tags: ['playbook.parked'],
    status: 'active',
    quiescent: true,
    stateId,
  };
}

function suspendedState(stateId = 'waitingForReview') {
  return {
    value: stateId,
    activeStateIds: [stateId],
    tags: ['playbook.suspended'],
    status: 'active',
    quiescent: true,
    stateId,
  };
}

function runtimeSnapshot(playbookId = 'captain', turn = 0) {
  const state = parkedState();
  return {
    schemaVersion: 5,
    playbookId,
    machine: { value: state.value, status: state.status },
    roleResumeTokens: {},
    sequences: {
      trace: 0,
      turn,
      judgeCall: 0,
      playerCall: 0,
      playbookCall: 0,
      captainCall: 0,
    },
    state,
    pendingBossQuestions: [],
  };
}

function shellSnapshot(
  execution = executionProjection(),
  turn = 0,
  token = `captain-token-${turn}`,
) {
  const structural = projectCaptainSessionStructure(execution);
  const journal = Array.from({ length: turn }, (_, index) => ({
    seq: index + 1,
    turnId: index + 1,
    kind: 'boss',
    payload: `turn-${index + 1}`,
  }));
  return {
    schemaVersion: 5,
    captain: {
      sessionId: captainRuntimeId,
      runtime: runtimeSnapshot('captain', turn),
      agent: structural.captain,
      conversation:
        turn === 0
          ? { kind: 'unopened' }
          : { kind: 'pinned', token },
    },
    playerSessions: Object.fromEntries(
      structural.players.map(({ id, ...agent }: any) => [id, agent]),
    ),
    issuedSessionIds: [captainRuntimeId],
    sequences: { turn, journal: journal.length },
    journal,
    ...(turn === 0
      ? {}
      : { lastAction: 'respond', lastSettlementStatus: 'ok' }),
    mode: 'chat',
  };
}

function freshBoundary(execution = executionProjection()) {
  return {
    cwd: process.cwd(),
    structuralProjection: projectCaptainSessionStructure(execution),
    executionProjection: execution,
    snapshot: shellSnapshot(execution),
  };
}

function engagedSnapshot(execution = executionProjection()) {
  const snapshot = shellSnapshot(execution);
  return {
    ...snapshot,
    issuedSessionIds: [captainRuntimeId, frameRuntimeId],
    mode: 'engaged.parked',
    frames: [
      {
        playbookId: 'code',
        sessionId: frameRuntimeId,
        rootSessionId: frameRuntimeId,
        depth: 0,
        options: { normalizedByRegistry: true },
        roleBindings: { coder: 'dev.coder' },
        runtime: runtimeSnapshot('code'),
      },
    ],
  };
}

function retentionExecutionProjection(
  options: Parameters<typeof executionProjection>[0] = {},
) {
  const execution = executionProjection(options);
  return {
    ...execution,
    catalog: {
      ...execution.catalog,
      review: {
        id: 'review',
        from: '@sublang/playbook/review/registry',
        manifestCommand: 'review',
        command: 'review',
        intent: 'Review completed work.',
        artifactSchema: 4,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
        roles: {
          coder: { ...execution.catalog.code.roles.coder },
        },
        options: {},
      },
    },
  };
}

function retainedCodeGeneration(childStateId = 'reviewing') {
  const rootState = suspendedState();
  const childState = parkedState(childStateId);
  return {
    frames: [
      {
        playbookId: 'code',
        sessionId: frameRuntimeId,
        rootSessionId: frameRuntimeId,
        depth: 0,
        options: {},
        roleBindings: { coder: 'dev.coder' },
        runtime: {
          ...runtimeSnapshot('code', 1),
          machine: { value: rootState.value, status: rootState.status },
          sequences: {
            ...runtimeSnapshot('code', 1).sequences,
            playbookCall: 1,
          },
          state: rootState,
          suspendedCall: {
            callId: 'code:review:1',
            stateId: 'waitingForReview',
            playbookId: 'review',
            text: 'Review the implementation.',
            childSessionId: childFrameRuntimeId,
            turnId: 1,
          },
        },
      },
      {
        playbookId: 'review',
        sessionId: childFrameRuntimeId,
        rootSessionId: frameRuntimeId,
        depth: 1,
        parentSessionId: frameRuntimeId,
        parentCallId: 'code:review:1',
        options: {},
        roleBindings: { coder: 'dev.coder' },
        runtime: {
          ...runtimeSnapshot('review', 1),
          machine: { value: childState.value, status: childState.status },
          state: childState,
        },
      },
    ],
    rootStateDescription: 'CODE is waiting for REVIEW to finish.',
  };
}

function retainedReviewGeneration(stateId = 'reviewing') {
  const state = parkedState(stateId);
  return {
    frames: [
      {
        playbookId: 'review',
        sessionId: reviewRootRuntimeId,
        rootSessionId: reviewRootRuntimeId,
        depth: 0,
        options: {},
        roleBindings: { coder: 'dev.coder' },
        runtime: {
          ...runtimeSnapshot('review', 1),
          machine: { value: state.value, status: state.status },
          state,
        },
      },
    ],
  };
}

function fixedStore(
  sessionsDir: string,
  ownerToken: string,
  options: Record<string, unknown> = {},
) {
  return createCaptainSessionStore({
    sessionsDir,
    now: () => instant,
    hostname: 'test-host',
    pid: 101,
    createLeaseToken: () => ownerToken,
    ...options,
  });
}

function adoptionSessionId(index: number) {
  return `91000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function adoptionLeaseToken(index: number) {
  return `a1000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function sequencedStore(
  sessionsDir: string,
  tokenStart = 1,
  options: Record<string, unknown> = {},
) {
  let nextToken = tokenStart;
  return createCaptainSessionStore({
    sessionsDir,
    now: () => instant,
    hostname: 'test-host',
    pid: 101,
    createLeaseToken: () => adoptionLeaseToken(nextToken++),
    ...options,
  });
}

async function writeRecordFixture(
  sessionsDir: string,
  record: Record<string, unknown>,
) {
  await mkdir(sessionsDir, { recursive: true, mode: 0o700 });
  await chmod(sessionsDir, 0o700);
  const validated = validateCaptainSessionRecord(record);
  const path = join(sessionsDir, `${validated.sessionId}.json`);
  const context = contextFromRecovery(validated);
  context.timestamp = Date.parse(validated.updatedAt);
  const stream = `${JSON.stringify({v:1,seq:1,record:context})}\n`;
  await writeFixtureReplay(join(sessionsDir,`${validated.sessionId}.replay.json`), stream);
  const manifest = manifestFromRecovery(validated, {seq:1,sha256:createHash('sha256').update(stream).digest('hex'),incomplete:false},1);
  await writeFixtureFile(path, `${JSON.stringify(manifest)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
}

function retainedSettledRecord({
  id,
  execution = retentionExecutionProjection(),
  retainedGenerations = {
    code: retainedCodeGeneration(),
    review: retainedReviewGeneration(),
  },
  cwd = process.cwd(),
  updatedAt = '2026-08-11T21:00:00.020Z',
}: {
  id: string;
  execution?: ReturnType<typeof retentionExecutionProjection>;
  retainedGenerations?: Record<string, unknown>;
  cwd?: string;
  updatedAt?: string;
}) {
  return settledRecord({
    sessionId: id,
    createdAt: '2026-08-11T21:00:00.000Z',
    updatedAt,
    cwd,
    structuralProjection: projectCaptainSessionStructure(execution),
    lastAppliedExecutionProjection: execution,
    snapshot: shellSnapshot(execution, 1, `source-${id}`),
    retainedGenerations,
  });
}

// Real published checkpoints with one live/retained root, another retained
// root, and a configured player whose child has already returned.
async function jobHintFixture(sessionsDir: string, active = true) {
  const execution = retentionExecutionProjection();
  execution.players.push({ ...execution.players[0], id: 'review.only' });
  execution.catalog.review.roles.coder.playerId = 'review.only';
  const code: any = retainedCodeGeneration();
  code.frames = [structuredClone(engagedSnapshot(execution).frames[0])];
  const review = retainedReviewGeneration();
  review.frames[0].roleBindings.coder = 'review.only';
  const chat = shellSnapshot(execution, 1, 'source-captain');
  const snapshot = active ? {
    ...chat, mode: 'engaged.parked',
    issuedSessionIds: [captainRuntimeId, frameRuntimeId],
    frames: structuredClone(code.frames),
  } : chat;
  const record = retainedSettledRecord({ id: sessionId, execution, retainedGenerations: { code, review } });
  record.snapshot = snapshot;
  const path = await writeRecordFixture(sessionsDir, record);
  const jobs = {
    [frameRuntimeId]: { 'dev.coder': 'code-player-secret', 'review.only': 'returned-child-secret' },
    [reviewRootRuntimeId]: { 'dev.coder': 'other-job-secret', 'review.only': 'review-player-secret' },
  };
  const hintPath = join(sessionsDir, `${sessionId}.hints.json`);
  const hints = { v: 2, sessionId, checkpointSha256: createHash('sha256').update(await readFile(path)).digest('hex'), jobs, captain: { kind: 'pinned', token: 'source-captain' } };
  await writeFile(hintPath, `${JSON.stringify(hints)}\n`, { mode: 0o600 });
  return { execution, record, path, hintPath, hints };
}

async function hintedLeaseRecord(lease: any) {
  const record = await lease.read();
  const hints = await lease.readHints();
  return { ...record, snapshot: attachSessionHints(record.snapshot, hints), retainedGenerations: attachRetainedHints(record.retainedGenerations, hints) };
}

function freshAdoptionTargetRecord({
  id,
  execution = retentionExecutionProjection(),
  state = 'settled',
  cwd = process.cwd(),
  timestamp = '2026-08-11T21:00:00.030Z',
}: {
  id: string;
  execution?: ReturnType<typeof retentionExecutionProjection>;
  state?: 'settled' | 'uncertain';
  cwd?: string;
  timestamp?: string;
}) {
  const structuralProjection = projectCaptainSessionStructure(execution);
  if (state === 'uncertain') {
    return uncertainRecord({
      sessionId: id,
      updatedAt: timestamp,
      cwd,
      structuralProjection,
      lastAppliedExecutionProjection: execution,
      snapshot: shellSnapshot(execution),
      retainedGenerations: {},
      uncertain: {
        baseUpdatedAt: '2026-08-11T21:00:00.001Z',
        input: 'adopt retained work',
        attemptId: attempt1,
        markedAt: timestamp,
        attemptedExecutionProjection: execution,
      },
    });
  }
  return settledRecord({
    sessionId: id,
    createdAt: '2026-08-11T21:00:00.028Z',
    updatedAt: timestamp,
    cwd,
    structuralProjection,
    lastAppliedExecutionProjection: execution,
    snapshot: shellSnapshot(execution),
    retainedGenerations: {},
  });
}

function withCodeReviewer(
  execution: ReturnType<typeof retentionExecutionProjection>,
  concurrentRoleSets: string[][] = [],
) {
  const reviewer = {
    id: 'dev.reviewer',
    adapter: 'codex',
    model: { kind: 'provider-default' },
    effort: { kind: 'value', value: 'high' },
    permissions: { fileWrite: 'ask' },
  };
  return {
    ...execution,
    players: [...execution.players, reviewer],
    catalog: {
      ...execution.catalog,
      code: {
        ...execution.catalog.code,
        requiredRoleIds: ['coder', 'reviewer'],
        concurrentRoleSets,
        roles: {
          ...execution.catalog.code.roles,
          reviewer: {
            playerId: reviewer.id,
            model: reviewer.model,
            effort: reviewer.effort,
          },
        },
      },
    },
  };
}

function retainedCodeGenerationWithReviewer() {
  const generation = structuredClone(retainedCodeGeneration());
  (generation.frames[0]!.roleBindings as Record<string, string>).reviewer =
    'dev.reviewer';
  return generation;
}

function processError(code: string) {
  return Object.assign(new Error(`process probe ${code}`), { code });
}

function settledRecord(overrides: Record<string, unknown> = {}) {
  const execution = executionProjection();
  return {
    schemaVersion: 8,
    kind: 'captain-session',
    state: 'settled',
    sessionId,
    createdAt: '2026-08-11T21:00:00.000Z',
    updatedAt: '2026-08-11T21:00:00.001Z',
    cwd: process.cwd(),
    structuralProjection: projectCaptainSessionStructure(execution),
    lastAppliedExecutionProjection: execution,
    snapshot: shellSnapshot(execution),
    retainedGenerations: {},
    ...overrides,
  };
}

// DR-111, DR-128: a record in an earlier format is refused by the number and
// the summary it states; nothing else in it is read.
function earlierRecord(
  schemaVersion: number,
  overrides: Record<string, unknown> = {},
) {
  return {
    schemaVersion,
    kind: 'captain-session',
    state: 'settled',
    sessionId,
    createdAt: '2026-08-11T21:00:00.000Z',
    updatedAt: '2026-08-11T21:00:00.001Z',
    cwd: process.cwd(),
    ...overrides,
  };
}

function uncertainRecord(overrides: Record<string, unknown> = {}) {
  const execution = executionProjection();
  return {
    schemaVersion: 8,
    kind: 'captain-session',
    state: 'uncertain',
    sessionId,
    createdAt: '2026-08-11T21:00:00.000Z',
    updatedAt: '2026-08-11T21:00:00.002Z',
    cwd: process.cwd(),
    structuralProjection: projectCaptainSessionStructure(execution),
    lastAppliedExecutionProjection: execution,
    snapshot: shellSnapshot(execution),
    retainedGenerations: {},
    uncertain: {
      baseUpdatedAt: '2026-08-11T21:00:00.001Z',
      input: 'next input',
      attemptId: attempt1,
      markedAt: '2026-08-11T21:00:00.002Z',
      attemptedExecutionProjection: execution,
    },
    ...overrides,
  };
}

function leaseOwner(
  ownerToken = tokenO,
  overrides: Record<string, unknown> = {},
) {
  return {
    schemaVersion: 1,
    kind: 'captain-session-lease',
    sessionId,
    ownerToken,
    pid: 101,
    hostname: 'test-host',
    acquiredAt: '2026-08-11T21:00:00.000Z',
    ...overrides,
  };
}

describe('durable Captain session records (PBCLI-23/24/51/52/53/54)', () => {
  it('atomically initializes one validated turn-zero settled record without replacement', async () => {
    const { sessionsDir } = await fixtureDir();
    const store = fixedStore(sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    const execution = executionProjection();
    const structural = projectCaptainSessionStructure(execution);

    await expect(
      lease.initializeSettledWithPredecessor({
        cwd: process.cwd(),
        structuralProjection: structural,
        executionProjection: execution,
        snapshot: shellSnapshot(
          executionProjection({ playerId: 'dev.other' }),
        ),
      }),
    ).rejects.toThrow(/player ledger differs/);
    await expect(store.read(sessionId)).rejects.toThrow(/does not exist/);

    const settled = await lease.initializeSettledWithPredecessor({
      cwd: process.cwd(),
      structuralProjection: structural,
      executionProjection: execution,
      snapshot: shellSnapshot(execution),
    });
    expect(settled).toMatchObject({
      schemaVersion: 8,
      state: 'settled',
      createdAt: '2026-08-11T21:00:00.000Z',
      updatedAt: '2026-08-11T21:00:00.001Z',
      structuralProjection: { schemaVersion: 1 },
      lastAppliedExecutionProjection: { schemaVersion: 2 },
      snapshot: { schemaVersion: 5 },
      retainedGenerations: {},
    });
    const recordPath = join(sessionsDir, `${sessionId}.json`);
    const bytes = await readFile(recordPath, 'utf8');
    await expect(
      lease.initializeSettledWithPredecessor({
        cwd: process.cwd(),
        structuralProjection: structural,
        executionProjection: execution,
        snapshot: shellSnapshot(execution),
      }),
    ).rejects.toThrow(/already exists/);
    expect(await readFile(recordPath, 'utf8')).toBe(bytes);
    expect((await readdir(sessionsDir)).some((name) => name.endsWith('.tmp')))
      .toBe(false);
    await lease.release();
  });

  it.each([3, 4, 5, 6] as const)(
    'refuses a record of storage schema %s before any lease and leaves it unchanged (DR-111)',
    async (schemaVersion) => {
      const { sessionsDir } = await fixtureDir();
      await mkdir(sessionsDir, { recursive: true, mode: 0o700 });
      await chmod(sessionsDir, 0o700);
      const recordPath = join(sessionsDir, `${sessionId}.json`);
      const bytes = `${JSON.stringify(earlierRecord(schemaVersion))}\n`;
      await writeFile(recordPath, bytes, { mode: 0o600 });
      await expect(fixedStore(sessionsDir, tokenN).acquire(sessionId)).rejects.toThrow(
        new RegExp(`storage schema ${schemaVersion} is unsupported`),
      );
      expect(await readFile(recordPath, 'utf8')).toBe(bytes);
      expect((await readdir(sessionsDir)).filter((name) => name.includes('.lock'))).toEqual([]);
    },
  );

  it('validates closed execution and structural projections before effects', () => {
    const execution = executionProjection({
      captainModel: 'captain-current',
      playerModel: 'coder-current',
    });
    const validated = validateCaptainSessionExecutionProjection(execution);
    const structural = projectCaptainSessionStructure(validated);

    expect(Object.isFrozen(validated)).toBe(true);
    expect(validateCaptainSessionStructuralProjection(structural)).toEqual(
      structural,
    );
    expect(captainSessionSelectedMembers(structural)).toEqual({
      playbookIds: ['code'],
      playerIds: ['dev.coder'],
    });
    expect(
      assertCaptainSessionExecutionCompatible(
        structural,
        executionProjection({
          captainModel: 'next-captain',
          playerModel: 'next-coder',
        }),
      ),
    ).toMatchObject({ captain: { model: { value: 'next-captain' } } });
    expect(validated.catalog.code.artifactSchema).toBe(4);
    expect(structural.catalog.code.artifactSchema).toBe(4);
    const retunedEffort = {
      ...execution,
      captain: {
        ...execution.captain,
        effort: { kind: 'value', value: 'high' },
      },
      players: [
        {
          ...execution.players[0],
          effort: { kind: 'provider-default' },
        },
      ],
      catalog: {
        code: {
          ...execution.catalog.code,
          roles: {
            coder: {
              ...execution.catalog.code.roles.coder,
              effort: { kind: 'provider-default' },
            },
          },
        },
      },
    };
    expect(
      assertCaptainSessionExecutionCompatible(structural, retunedEffort),
    ).toMatchObject({
      captain: { effort: { kind: 'value', value: 'high' } },
      players: [{ effort: { kind: 'provider-default' } }],
      catalog: {
        code: {
          roles: { coder: { effort: { kind: 'provider-default' } } },
        },
      },
    });

    expect(validated.captain).not.toHaveProperty('fastMode');
    const fastModeExecution: any = structuredClone(execution);
    fastModeExecution.captain.fastMode = false;
    fastModeExecution.players[0].fastMode = true;
    fastModeExecution.catalog.code.roles.coder.fastMode = false;
    const validatedFastMode = validateCaptainSessionExecutionProjection(
      fastModeExecution,
    );
    expect(validatedFastMode).toMatchObject({
      captain: { fastMode: false },
      players: [{ fastMode: true }],
      catalog: { code: { roles: { coder: { fastMode: false } } } },
    });
    const fastModeStructure = projectCaptainSessionStructure(
      validatedFastMode,
    );
    expect(fastModeStructure.captain).not.toHaveProperty('fastMode');
    expect(fastModeStructure.players[0]).not.toHaveProperty('fastMode');
    expect(fastModeStructure.catalog.code.roles.coder).not.toHaveProperty(
      'fastMode',
    );

    const ultracodeExecution: any = structuredClone(execution);
    ultracodeExecution.captain.ultracode = true;
    ultracodeExecution.players[0].ultracode = false;
    ultracodeExecution.catalog.code.roles.coder.ultracode = true;
    const validatedUltracode = validateCaptainSessionExecutionProjection(ultracodeExecution);
    expect(validatedUltracode).toMatchObject({
      captain: { ultracode: true }, players: [{ ultracode: false }],
      catalog: { code: { roles: { coder: { ultracode: true } } } },
    });
    const ultracodeStructure = projectCaptainSessionStructure(validatedUltracode);
    expect(JSON.stringify(ultracodeStructure)).not.toContain('ultracode');
    expect(assertCaptainSessionExecutionCompatible(ultracodeStructure, execution)).toEqual(execution);
    ultracodeExecution.captain.ultracode = 'yes';
    expect(() => validateCaptainSessionExecutionProjection(ultracodeExecution)).toThrow(/ultracode must be a boolean/);

    // The subagent model is tuning too (DR-075): optional in the execution
    // projection, erased from the structure, and free to change on reopen.
    const subagentExecution: any = structuredClone(execution);
    subagentExecution.captain.subagentModel = 'captain-subagents';
    subagentExecution.players[0].subagentModel = 'player-subagents';
    subagentExecution.catalog.code.roles.coder.subagentModel = 'role-subagents';
    const validatedSubagent = validateCaptainSessionExecutionProjection(
      subagentExecution,
    );
    expect(validatedSubagent).toMatchObject({
      captain: { subagentModel: 'captain-subagents' },
      players: [{ subagentModel: 'player-subagents' }],
      catalog: {
        code: { roles: { coder: { subagentModel: 'role-subagents' } } },
      },
    });
    const subagentStructure = projectCaptainSessionStructure(validatedSubagent);
    expect(JSON.stringify(subagentStructure)).not.toContain('subagentModel');
    expect(subagentStructure).toEqual(structural);
    const retunedSubagent: any = structuredClone(subagentExecution);
    retunedSubagent.captain.subagentModel = 'retuned-subagents';
    delete retunedSubagent.players[0].subagentModel;
    delete retunedSubagent.catalog.code.roles.coder.subagentModel;
    const reopenedSubagent = assertCaptainSessionExecutionCompatible(
      structural,
      retunedSubagent,
    );
    expect(reopenedSubagent.captain.subagentModel).toBe('retuned-subagents');
    expect(reopenedSubagent.players[0]).not.toHaveProperty('subagentModel');
    expect(reopenedSubagent.catalog.code.roles.coder).not.toHaveProperty(
      'subagentModel',
    );
    expect(() =>
      validateCaptainSessionStructuralProjection({
        ...structural,
        captain: { ...structural.captain, subagentModel: 'structural' },
      }),
    ).toThrow(/unknown field "subagentModel"/);

    // DR-076: the subagent effort and the `inherit` literal are tuning as
    // well; a 17.2 record without either still validates unchanged.
    expect(validateCaptainSessionExecutionProjection(execution)).toEqual(
      execution,
    );
    const subagentEffortExecution: any = structuredClone(execution);
    subagentEffortExecution.captain.subagentModel = 'inherit';
    subagentEffortExecution.captain.subagentEffort = 'low';
    subagentEffortExecution.players[0].subagentModel = 'inherit';
    subagentEffortExecution.players[0].subagentEffort = 'medium';
    subagentEffortExecution.catalog.code.roles.coder.subagentModel = 'inherit';
    subagentEffortExecution.catalog.code.roles.coder.subagentEffort = 'high';
    const validatedSubagentEffort = validateCaptainSessionExecutionProjection(
      subagentEffortExecution,
    );
    expect(validatedSubagentEffort).toMatchObject({
      captain: { subagentModel: 'inherit', subagentEffort: 'low' },
      players: [{ subagentModel: 'inherit', subagentEffort: 'medium' }],
      catalog: {
        code: {
          roles: {
            coder: { subagentModel: 'inherit', subagentEffort: 'high' },
          },
        },
      },
    });
    const subagentEffortStructure = projectCaptainSessionStructure(validatedSubagentEffort);
    expect(JSON.stringify(subagentEffortStructure)).not.toContain('subagent');
    expect(subagentEffortStructure).toEqual(structural);
    const retunedSubagentEffort: any = structuredClone(subagentEffortExecution);
    retunedSubagentEffort.captain.subagentEffort = 'max';
    delete retunedSubagentEffort.players[0].subagentEffort;
    retunedSubagentEffort.catalog.code.roles.coder.subagentEffort = 'minimal';
    const reopenedSubagentEffort = assertCaptainSessionExecutionCompatible(
      structural,
      retunedSubagentEffort,
    );
    expect(reopenedSubagentEffort.captain.subagentEffort).toBe('max');
    expect(reopenedSubagentEffort.players[0]).not.toHaveProperty('subagentEffort');
    expect(reopenedSubagentEffort.catalog.code.roles.coder.subagentEffort).toBe(
      'minimal',
    );
    expect(() =>
      validateCaptainSessionStructuralProjection({
        ...structural,
        players: [{ ...structural.players[0], subagentEffort: 'high' }],
      }),
    ).toThrow(/unknown field "subagentEffort"/);

    const zhExecution: any = structuredClone(execution);
    zhExecution.players.push({ ...zhExecution.players[0], id: 'dev.reviewer' });
    zhExecution.catalog.code.requiredRoleIds = ['编码者', '审查者'];
    zhExecution.catalog.code.roles = {
      编码者: zhExecution.catalog.code.roles.coder,
      审查者: {
        ...zhExecution.catalog.code.roles.coder,
        playerId: 'dev.reviewer',
      },
    };
    const validatedZh = validateCaptainSessionExecutionProjection(zhExecution);
    expect(validatedZh.catalog.code.requiredRoleIds).toEqual([
      '编码者',
      '审查者',
    ]);
    const zhStructure = validateCaptainSessionStructuralProjection(
      projectCaptainSessionStructure(validatedZh),
    );
    expect(Object.keys(zhStructure.catalog.code.roles)).toEqual([
      '编码者',
      '审查者',
    ]);
    expect(captainSessionSelectedMembers(zhStructure)).toEqual({
      playbookIds: ['code'],
      playerIds: ['dev.coder', 'dev.reviewer'],
    });

    const roleIdMutation = (roleId: string) => {
      const mutated: any = structuredClone(execution);
      mutated.catalog.code.requiredRoleIds = [roleId];
      mutated.catalog.code.roles = {
        [roleId]: mutated.catalog.code.roles.coder,
      };
      return mutated;
    };

    const mutations: Array<[string, any, RegExp]> = [
      [
        'uppercase role id',
        roleIdMutation('Coder'),
        /must contain distinct canonical local role ids/,
      ],
      [
        'whitespace role id',
        roleIdMutation('code r'),
        /must contain distinct canonical local role ids/,
      ],
      [
        'reserved role id',
        roleIdMutation('captain'),
        /must contain distinct canonical local role ids/,
      ],
      [
        'unknown field',
        { ...execution, extra: true },
        /unknown field "extra"/,
      ],
      [
        'unknown adapter',
        { ...execution, captain: { ...execution.captain, adapter: 'other' } },
        /adapter.*not supported/,
      ],
      [
        'non-boolean Captain fast mode',
        {
          ...execution,
          captain: { ...execution.captain, fastMode: 'yes' },
        },
        /fastMode.*boolean/,
      ],
      [
        'non-boolean player fast mode',
        {
          ...execution,
          players: [{ ...execution.players[0], fastMode: 'yes' }],
        },
        /fastMode.*boolean/,
      ],
      [
        'non-boolean role fast mode',
        {
          ...execution,
          catalog: {
            code: {
              ...execution.catalog.code,
              roles: {
                coder: {
                  ...execution.catalog.code.roles.coder,
                  fastMode: 'yes',
                },
              },
            },
          },
        },
        /fastMode.*boolean/,
      ],
      [
        'blank Captain subagent model',
        {
          ...execution,
          captain: { ...execution.captain, subagentModel: ' ' },
        },
        /captain\.subagentModel must be a nonblank string/,
      ],
      [
        'non-string player subagent model',
        {
          ...execution,
          players: [{ ...execution.players[0], subagentModel: false }],
        },
        /subagentModel must be a nonblank string/,
      ],
      [
        'non-string role subagent model',
        {
          ...execution,
          catalog: {
            code: {
              ...execution.catalog.code,
              roles: {
                coder: {
                  ...execution.catalog.code.roles.coder,
                  subagentModel: 7,
                },
              },
            },
          },
        },
        /roles\.coder\.subagentModel must be a nonblank string/,
      ],
      [
        'blank Captain subagent effort',
        {
          ...execution,
          captain: { ...execution.captain, subagentEffort: '' },
        },
        /captain\.subagentEffort must be a nonblank string/,
      ],
      [
        'non-string role subagent effort',
        {
          ...execution,
          catalog: {
            code: {
              ...execution.catalog.code,
              roles: {
                coder: {
                  ...execution.catalog.code.roles.coder,
                  subagentEffort: false,
                },
              },
            },
          },
        },
        /roles\.coder\.subagentEffort must be a nonblank string/,
      ],
      [
        'adapter-incompatible effort',
        {
          ...execution,
          captain: {
            ...execution.captain,
            effort: { kind: 'value', value: 'on' },
          },
        },
        /effort.*claude/i,
      ],
      [
        'path-shaped stored module',
        {
          ...execution,
          catalog: {
            code: { ...execution.catalog.code, from: '../unsafe.js' },
          },
        },
        /canonical module specifier/,
      ],
      [
        'noncanonical command',
        {
          ...execution,
          catalog: {
            code: { ...execution.catalog.code, command: ' code' },
          },
        },
        /canonical trimmed form/,
      ],
      [
        'unsupported artifact schema',
        {
          ...execution,
          catalog: {
            code: { ...execution.catalog.code, artifactSchema: 3 },
          },
        },
        /artifactSchema must be 4/,
      ],
      [
        'future artifact schema',
        {
          ...execution,
          catalog: {
            code: { ...execution.catalog.code, artifactSchema: 5 },
          },
        },
        /artifactSchema must be 4/,
      ],
      [
        'extra roster member',
        {
          ...execution,
          players: [
            ...execution.players,
            { ...execution.players[0], id: 'dev.extra' },
          ],
        },
        /players must equal the ordered player ids/,
      ],
    ];
    for (const [name, mutation, expected] of mutations) {
      expect(
        () => validateCaptainSessionExecutionProjection(mutation),
        name,
      ).toThrow(expected);
    }

    expect(() =>
      assertCaptainSessionExecutionCompatible(structural, {
        ...execution,
        captain: {
          ...execution.captain,
          permissions: { mode: 'bypass' },
        },
      }),
    ).toThrow(/does not reproduce/);
    expect(() =>
      validateCaptainSessionRecord({ ...settledRecord(), schemaVersion: 7 }),
    ).toThrow(/schemaVersion must be 8/);
  });

  it('rejects an uncertain boundary with no settled turn before it', () => {
    expect(() =>
      validateCaptainSessionRecord(
        uncertainRecord({
          uncertain: { ...uncertainRecord().uncertain, baseUpdatedAt: null },
        }),
      ),
    ).toThrow(/baseUpdatedAt/);
  });

  it('rejects a continued marker whose baseline is not after creation', () => {
    const execution = executionProjection();
    expect(() =>
      validateCaptainSessionRecord({
        ...uncertainRecord(),
        updatedAt: '2026-08-11T21:00:00.002Z',
        snapshot: shellSnapshot(execution, 1),
        uncertain: {
          ...uncertainRecord().uncertain,
          baseUpdatedAt: '2026-08-11T21:00:00.000Z',
          markedAt: '2026-08-11T21:00:00.002Z',
        },
      }),
    ).toThrow(/baseUpdatedAt must identify an earlier settled boundary/);
  });

  it('crosslinks shell identity while leaving option normalization to the registry', () => {
    const execution = executionProjection();
    const structural = projectCaptainSessionStructure(execution);
    expect(
      validateCaptainSessionRecord(
        settledRecord({
          structuralProjection: structural,
          lastAppliedExecutionProjection: execution,
          snapshot: engagedSnapshot(execution),
        }),
      ).snapshot,
    ).toMatchObject({
      mode: 'engaged.parked',
      frames: [{ options: { normalizedByRegistry: true } }],
    });

    const snapshot = shellSnapshot(execution);
    expect(() =>
      validateCaptainSessionRecord(
        settledRecord({
          snapshot: {
            ...snapshot,
            captain: {
              ...snapshot.captain,
              agent: { adapter: 'codex' },
            },
          },
        }),
      ),
    ).toThrow(/Captain envelope differs/);
  });

  it('uses Spex home and advances fresh, retry, settle, and exact discard boundaries', async () => {
    expect(
      defaultCaptainSessionsDir(
        { SPEX_HOME: '/state', HOME: '/home' },
        '/home',
      ),
    ).toBe('/state/sessions');
    expect(defaultCaptainSessionsDir({ HOME: '/home' }, '/home')).toBe(
      '/home/.spex/sessions',
    );
    expect(defaultCaptainSessionsDir({ SPEX_HOME: '  ', HOME: '/home' }, '/home')).toBe('/home/.spex/sessions');

    const { sessionsDir } = await fixtureDir();
    const firstStore = fixedStore(sessionsDir, tokenO);
    const firstLease = await firstStore.acquire(sessionId);
    const initialExecution = retentionExecutionProjection();
    const canonicalLease = join(sessionsDir, `.${sessionId}.lock`);
    expect((await stat(canonicalLease)).mode & 0o777).toBe(0o700);
    expect(await readdir(canonicalLease)).toEqual(['owner.json']);
    expect((await stat(join(canonicalLease, 'owner.json'))).mode & 0o777)
      .toBe(0o600);
    const initialized =
      await firstLease.initializeSettledWithPredecessor(
        freshBoundary(initialExecution),
      );
    const uncertain = await firstLease.beginTurn({
      input: '  exact input\n',
      attemptId: attempt1,
      attemptedExecutionProjection: initialExecution,
    });
    expect(uncertain).toMatchObject({
      schemaVersion: 8,
      kind: 'captain-session',
      state: 'uncertain',
      sessionId,
      retainedGenerations: {},
      uncertain: {
        baseUpdatedAt: initialized.updatedAt,
        input: '  exact input\n',
        attemptId: attempt1,
        attemptedExecutionProjection: { schemaVersion: 2 },
      },
    });
    expect(Object.isFrozen(uncertain)).toBe(true);
    const firstSettled = await firstLease.settle({
      attemptId: attempt1,
      snapshot: shellSnapshot(initialExecution, 1),
      retentionUpdates: [
        {
          kind: 'retain',
          rootPlaybookId: 'code',
          generation: retainedCodeGeneration(),
        },
      ],
    });
    expect(firstSettled.state).toBe('settled');
    expect(firstSettled).not.toHaveProperty('uncertain');
    expect(firstSettled.retainedGenerations).toEqual({
      code: retainedCodeGeneration(),
    });
    await firstLease.release();

    const recordPath = join(sessionsDir, `${sessionId}.json`);
    const settledBytes = await readFile(recordPath, 'utf8');
    expect((await stat(sessionsDir)).mode & 0o777).toBe(0o700);
    expect((await stat(recordPath)).mode & 0o777).toBe(0o600);
    expect(await readdir(sessionsDir)).toContain(
      `.${sessionId}.lock.retired.${tokenO}`,
    );
    const firstTombstone = join(
      sessionsDir,
      `.${sessionId}.lock.retired.${tokenO}`,
    );
    expect((await stat(firstTombstone)).mode & 0o777).toBe(0o700);
    expect(await readdir(firstTombstone)).toEqual(['owner.json']);
    expect((await stat(join(firstTombstone, 'owner.json'))).mode & 0o777)
      .toBe(0o600);

    const secondStore = fixedStore(sessionsDir, tokenN);
    const secondLease = await secondStore.acquire(sessionId);
    expect((await secondStore.read(sessionId)).retainedGenerations).toEqual(
      firstSettled.retainedGenerations,
    );
    const continued = await secondLease.beginTurn({
      input: 'continued',
      attemptId: attempt2,
      attemptedExecutionProjection: retentionExecutionProjection({
        captainModel: 'captain-current',
        playerModel: 'coder-current',
      }),
    });
    expect(continued.retainedGenerations).toEqual(
      firstSettled.retainedGenerations,
    );
    expect(continued.uncertain).toMatchObject({
      baseUpdatedAt: firstSettled.updatedAt,
      attemptedExecutionProjection: {
        captain: { model: { kind: 'value', value: 'captain-current' } },
        players: [
          { model: { kind: 'value', value: 'coder-current' } },
        ],
      },
    });
    const retried = await secondLease.beginRetry({
      expectedAttemptId: attempt2,
      nextAttemptId: attempt3,
    });
    expect(retried.uncertain).toMatchObject({
      input: 'continued',
      attemptId: attempt3,
      baseUpdatedAt: firstSettled.updatedAt,
    });
    expect(retried.retainedGenerations).toEqual(
      firstSettled.retainedGenerations,
    );
    await secondLease.discard({ attemptId: attempt3 });
    const restored = await readFixtureManifest(recordPath);
    const original = await decodeFixtureManifest(settledBytes, recordPath);
    expect({ ...restored, replay: original.replay }).toEqual(original);
    expect(restored.replay.seq).toBeGreaterThan(original.replay.seq);
    await secondLease.release();

    const collisionLease = await fixedStore(
      sessionsDir,
      tokenR,
    ).acquire(sessionId);
    await expect(
      collisionLease.initializeSettledWithPredecessor(
        freshBoundary(initialExecution),
      ),
    ).rejects.toThrow(/already exists/);
    expect(await readFixtureManifest(recordPath)).toEqual(restored);
    expect((await readdir(sessionsDir)).some((name) => name.endsWith('.tmp')))
      .toBe(false);
    await collisionLease.release();
  });

  it('replaces and clears one retained generation without disturbing another root', async () => {
    const { sessionsDir } = await fixtureDir();
    const store = fixedStore(sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    const execution = retentionExecutionProjection();
    await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    await lease.beginTurn({
      input: 'retain two roots',
      attemptId: attempt1,
      attemptedExecutionProjection: execution,
    });
    const first = await lease.settle({
      attemptId: attempt1,
      snapshot: shellSnapshot(execution, 1),
      retentionUpdates: [
        {
          kind: 'retain',
          rootPlaybookId: 'code',
          generation: retainedCodeGeneration(),
        },
        {
          kind: 'retain',
          rootPlaybookId: 'review',
          generation: retainedReviewGeneration(),
        },
      ],
    });
    expect(Object.isFrozen(first.retainedGenerations.code)).toBe(true);
    expect(Object.keys(first.retainedGenerations)).toEqual(['code', 'review']);
    expect(first.retainedGenerations.code.rootStateDescription).toBe(
      'CODE is waiting for REVIEW to finish.',
    );
    expect(first.retainedGenerations.review).not.toHaveProperty(
      'rootStateDescription',
    );

    await lease.beginTurn({
      input: 'replace code',
      attemptId: attempt2,
      attemptedExecutionProjection: execution,
    });
    const replaced = await lease.settle({
      attemptId: attempt2,
      snapshot: shellSnapshot(execution, 2),
      retentionUpdates: [
        {
          kind: 'retain',
          rootPlaybookId: 'code',
          generation: retainedCodeGeneration('reviewFailed'),
        },
      ],
    });
    expect(replaced.retainedGenerations).toEqual({
      code: retainedCodeGeneration('reviewFailed'),
      review: retainedReviewGeneration(),
    });

    await lease.beginTurn({
      input: 'complete code cleanly',
      attemptId: attempt3,
      attemptedExecutionProjection: execution,
    });
    const cleared = await lease.settle({
      attemptId: attempt3,
      snapshot: shellSnapshot(execution, 3),
      retentionUpdates: [
        { kind: 'clear', rootPlaybookId: 'code' },
      ],
    });
    expect(cleared.retainedGenerations).toEqual({
      review: retainedReviewGeneration(),
    });
    await lease.release();
  });

  it(
    'selects the newest settled same-cwd predecessor, empty as it is, without older fallback',
    async () => {
      const { sessionsDir } = await fixtureDir();
      const olderId = adoptionSessionId(1);
      const emptyId = adoptionSessionId(2);
      const uncertainId = adoptionSessionId(3);
      const otherCwdId = adoptionSessionId(4);
      const targetId = adoptionSessionId(5);
      const older = retainedSettledRecord({
        id: olderId,
        updatedAt: '2026-08-11T21:00:00.040Z',
      });
      const empty: any = retainedSettledRecord({
        id: emptyId,
        retainedGenerations: {},
        updatedAt: '2026-08-11T21:00:00.040Z',
      });
      const uncertain = freshAdoptionTargetRecord({
        id: uncertainId,
        state: 'uncertain',
        timestamp: '2026-08-11T21:00:00.060Z',
      });
      const otherCwd = retainedSettledRecord({
        id: otherCwdId,
        cwd: join(process.cwd(), 'other-working-directory'),
        updatedAt: '2026-08-11T21:00:00.080Z',
      });
      const target = freshAdoptionTargetRecord({
        id: targetId,
        timestamp: '2026-08-11T21:00:00.070Z',
      });
      for (const record of [older, empty, uncertain, otherCwd]) {
        await writeRecordFixture(sessionsDir, record);
      }
      const paths = [olderId, emptyId].map((id) =>
        join(sessionsDir, `${id}.json`),
      );
      const before = await Promise.all(
        paths.map((path) => readFile(path, 'utf8')),
      );

      const store = sequencedStore(sessionsDir);
      const lease = await store.acquire(targetId);
      const initialized = await lease.initializeSettledWithPredecessor({
        cwd: target.cwd,
        structuralProjection: target.structuralProjection,
        executionProjection: target.lastAppliedExecutionProjection,
        snapshot: target.snapshot,
      });
      expect(initialized).toMatchObject({
        sessionId: targetId,
        retainedGenerations: {},
      });
      expect(Date.parse(initialized.updatedAt)).toBeGreaterThan(
        Date.parse(empty.updatedAt),
      );
      await lease.release();

      expect(
        await Promise.all(paths.map((path) => readFile(path, 'utf8'))),
      ).toEqual(before);
      expect((await store.read(olderId)).retainedGenerations).toEqual({
        code: retainedCodeGeneration(),
        review: retainedReviewGeneration(),
      });
      expect(await store.read(targetId)).toEqual(initialized);
    },
  );

  it('declines a live newest predecessor without falling through to older work', async () => {
    const { sessionsDir } = await fixtureDir();
    const olderId = adoptionSessionId(60);
    const liveId = adoptionSessionId(61);
    const targetId = adoptionSessionId(62);
    const older = retainedSettledRecord({
      id: olderId,
      updatedAt: '2026-08-11T21:00:00.020Z',
    });
    const live = retainedSettledRecord({
      id: liveId,
      updatedAt: '2026-08-11T21:00:00.040Z',
    });
    const olderPath = await writeRecordFixture(sessionsDir, older);
    const livePath = await writeRecordFixture(sessionsDir, live);
    const before = await Promise.all(
      [olderPath, livePath].map((path) => readFile(path, 'utf8')),
    );
    const store = sequencedStore(sessionsDir, 60, {
      probeProcess: async () => {},
    });
    const liveLease = await store.acquire(liveId);
    const targetLease = await store.acquire(targetId);
    const targetTemplate = freshAdoptionTargetRecord({ id: targetId });

    const initialized =
      await targetLease.initializeSettledWithPredecessor({
        cwd: targetTemplate.cwd,
        structuralProjection: targetTemplate.structuralProjection,
        executionProjection: targetTemplate.lastAppliedExecutionProjection,
        snapshot: targetTemplate.snapshot,
      });

    expect(initialized.retainedGenerations).toEqual({});
    expect(
      await Promise.all(
        [olderPath, livePath].map((path) => readFile(path, 'utf8')),
      ),
    ).toEqual(before);
    expect((await store.read(olderId)).retainedGenerations).not.toEqual({});
    expect((await store.read(liveId)).retainedGenerations).not.toEqual({});
    expect((await store.latest()).sessionId).toBe(targetId);
    await targetLease.release();
    await liveLease.release();
  });

  it.each(['foreign', 'permission unknown'] as const)(
    'fails closed when predecessor lease ownership is %s',
    async (ownership) => {
      const { sessionsDir } = await fixtureDir();
      const sourceId = adoptionSessionId(73);
      const targetId = adoptionSessionId(74);
      const sourcePath = await writeRecordFixture(
        sessionsDir,
        retainedSettledRecord({ id: sourceId }),
      );
      const sourceBytes = await readFile(sourcePath, 'utf8');
      const ownerStore = sequencedStore(sessionsDir, 120);
      const sourceLease = await ownerStore.acquire(sourceId);
      const targetStore = sequencedStore(sessionsDir, 130, {
        ...(ownership === 'foreign' ? { hostname: 'other-host' } : {}),
        probeProcess: async () => {
          throw Object.assign(new Error('permission denied'), {
            code: 'EPERM',
          });
        },
      });
      const targetTemplate = freshAdoptionTargetRecord({ id: targetId });
      const targetLease = await targetStore.acquire(targetId);

      await expect(
        targetLease.initializeSettledWithPredecessor({
          cwd: targetTemplate.cwd,
          structuralProjection: targetTemplate.structuralProjection,
          executionProjection:
            targetTemplate.lastAppliedExecutionProjection,
          snapshot: targetTemplate.snapshot,
        }),
      ).rejects.toThrow(
        ownership === 'foreign'
          ? /owned by foreign host/
          : /owner process cannot be ruled dead/,
      );
      expect(await readFile(sourcePath, 'utf8')).toBe(sourceBytes);
      await expect(targetStore.read(targetId)).rejects.toThrow(
        /does not exist/,
      );
      await targetLease.release();
      await sourceLease.release();
    },
  );

  it.each(['disappeared', 'superseded', 'invalid'] as const)(
    'declines when the nominated predecessor is %s before authoritative read',
    async (race) => {
      const { sessionsDir } = await fixtureDir();
      const sourceId = adoptionSessionId(70);
      const newerId = adoptionSessionId(71);
      const targetId = adoptionSessionId(72);
      const source = retainedSettledRecord({
        id: sourceId,
        updatedAt: '2026-08-11T21:00:00.040Z',
      });
      const newer = retainedSettledRecord({
        id: newerId,
        updatedAt: '2026-08-11T21:00:00.060Z',
      });
      const sourcePath = await writeRecordFixture(sessionsDir, source);
      const sourceBytes = await readFile(sourcePath, 'utf8');
      const sourceLeasePath = join(sessionsDir, `.${sourceId}.lock`);
      let raced = false;
      const store = sequencedStore(sessionsDir, 110, {
        fsOps: {
          async rename(from: string, to: string) {
            await rename(from, to);
            if (to !== sourceLeasePath || raced) return;
            raced = true;
            if (race === 'disappeared') {
              await unlink(sourcePath);
            } else if (race === 'invalid') {
              await writeFile(
                join(sessionsDir, `${newerId}.json`),
                '{not-json\n',
                { mode: 0o600 },
              );
            } else {
              await writeRecordFixture(sessionsDir, newer);
            }
          },
        },
      });
      const targetTemplate = freshAdoptionTargetRecord({ id: targetId });
      const lease = await store.acquire(targetId);
      const invalidRecords: unknown[] = [];

      const initialized =
        await lease.initializeSettledWithPredecessor({
          cwd: targetTemplate.cwd,
          structuralProjection: targetTemplate.structuralProjection,
          executionProjection:
            targetTemplate.lastAppliedExecutionProjection,
          snapshot: targetTemplate.snapshot,
          onInvalidRecord: (record: unknown) => invalidRecords.push(record),
        });

      expect(initialized.retainedGenerations).toEqual({});
      expect(Date.parse(initialized.updatedAt)).toBeGreaterThan(
        Date.parse(race === 'superseded' ? newer.updatedAt : source.updatedAt),
      );
      if (race === 'disappeared') {
        await expect(store.read(sourceId)).rejects.toThrow(/does not exist/);
      } else {
        expect(await readFile(sourcePath, 'utf8')).toBe(sourceBytes);
        if (race === 'invalid') {
          expect(invalidRecords).toEqual([
            {
              sessionId: newerId,
              path: join(sessionsDir, `${newerId}.json`),
              reason: expect.stringMatching(/not valid JSON/),
            },
          ]);
          expect(
            await readFile(join(sessionsDir, `${newerId}.json`), 'utf8'),
          ).toBe('{not-json\n');
        } else {
          expect((await store.read(newerId)).retainedGenerations).not.toEqual(
            {},
          );
        }
      }
      if (race !== 'invalid') {
        expect((await store.latest()).sessionId).toBe(targetId);
      }
      await lease.release();
    },
  );

  it(
    'declines incompatible root options before publishing an empty target',
    async () => {
      const { sessionsDir } = await fixtureDir();
      const sourceId = adoptionSessionId(63);
      const targetId = adoptionSessionId(64);
      const source = retainedSettledRecord({ id: sourceId });
      const sourcePath = await writeRecordFixture(sessionsDir, source);
      const sourceBytes = await readFile(sourcePath, 'utf8');
      const targetExecution: any = retentionExecutionProjection();
      targetExecution.catalog.code.options = { incompatible: true };
      const targetTemplate = freshAdoptionTargetRecord({
        id: targetId,
        execution: targetExecution,
      });
      const store = sequencedStore(sessionsDir, 70);
      const lease = await store.acquire(targetId);

      const initialized = await lease.initializeSettledWithPredecessor({
        cwd: targetTemplate.cwd,
        structuralProjection: targetTemplate.structuralProjection,
        executionProjection: targetTemplate.lastAppliedExecutionProjection,
        snapshot: targetTemplate.snapshot,
      });

      expect(initialized.retainedGenerations).toEqual({});
      expect(await readFile(sourcePath, 'utf8')).toBe(sourceBytes);
      expect(await store.read(targetId)).toEqual(initialized);
      await lease.release();
    },
  );

  it('skips an invalid record while publishing an empty fresh target', async () => {
    const { sessionsDir } = await fixtureDir();
    const corruptId = adoptionSessionId(65);
    const targetId = adoptionSessionId(66);
    await mkdir(sessionsDir, { recursive: true, mode: 0o700 });
    await writeFile(join(sessionsDir, `${corruptId}.json`), '{broken\n', {
      mode: 0o600,
    });
    const targetTemplate = freshAdoptionTargetRecord({ id: targetId });
    const store = sequencedStore(sessionsDir, 80);
    const lease = await store.acquire(targetId);

    const initialized = await lease.initializeSettledWithPredecessor({
      cwd: targetTemplate.cwd,
      structuralProjection: targetTemplate.structuralProjection,
      executionProjection: targetTemplate.lastAppliedExecutionProjection,
      snapshot: targetTemplate.snapshot,
    });
    expect(initialized).toMatchObject({
      sessionId: targetId,
      retainedGenerations: {},
    });
    expect(await store.read(targetId)).toEqual(initialized);
    await lease.release();
  });

  it('requires current target ownership immediately before guarded publication', async () => {
    const { sessionsDir } = await fixtureDir();
    const legacyId = adoptionSessionId(75);
    const targetId = adoptionSessionId(76);
    await mkdir(sessionsDir, { recursive: true, mode: 0o700 });
    await writeFile(
      join(sessionsDir, `${legacyId}.json`),
      `${JSON.stringify(
        earlierRecord(2, { sessionId: legacyId }),
      )}\n`,
      { mode: 0o600 },
    );
    const store = sequencedStore(sessionsDir, 140);
    const lease = await store.acquire(targetId);
    const ownerPath = join(sessionsDir, `.${targetId}.lock`, 'owner.json');
    const owner = JSON.parse(await readFile(ownerPath, 'utf8'));
    const targetTemplate = freshAdoptionTargetRecord({ id: targetId });

    await expect(
      lease.initializeSettledWithPredecessor({
        cwd: targetTemplate.cwd,
        structuralProjection: targetTemplate.structuralProjection,
        executionProjection: targetTemplate.lastAppliedExecutionProjection,
        snapshot: targetTemplate.snapshot,
        async onLegacyRecord() {
          await writeFile(
            ownerPath,
            `${JSON.stringify({
              ...owner,
              ownerToken: adoptionLeaseToken(999),
            })}\n`,
            'utf8',
          );
        },
      }),
    ).rejects.toThrow(/owned by a different token/);
    await expect(store.read(targetId)).rejects.toThrow(/does not exist/);
    await writeFile(ownerPath, `${JSON.stringify(owner)}\n`, 'utf8');
    await lease.release();
  });

  it('requires target ownership before clearing a transferable predecessor', async () => {
    const { sessionsDir } = await fixtureDir();
    const sourceId = adoptionSessionId(78);
    const targetId = adoptionSessionId(79);
    const sourcePath = await writeRecordFixture(
      sessionsDir,
      retainedSettledRecord({ id: sourceId }),
    );
    const sourceBytes = await readFile(sourcePath, 'utf8');
    const sourceLeasePath = join(sessionsDir, `.${sourceId}.lock`);
    const targetOwnerPath = join(
      sessionsDir,
      `.${targetId}.lock`,
      'owner.json',
    );
    let targetOwner: any;
    let ownerChanged = false;
    const store = sequencedStore(sessionsDir, 145, {
      fsOps: {
        async rename(from: string, to: string) {
          await rename(from, to);
          if (to !== sourceLeasePath || ownerChanged) return;
          ownerChanged = true;
          await writeFile(
            targetOwnerPath,
            `${JSON.stringify({
              ...targetOwner,
              ownerToken: adoptionLeaseToken(999),
            })}\n`,
            'utf8',
          );
        },
      },
    });
    const lease = await store.acquire(targetId);
    targetOwner = JSON.parse(await readFile(targetOwnerPath, 'utf8'));
    const target = freshAdoptionTargetRecord({ id: targetId });

    await expect(
      lease.initializeSettledWithPredecessor({
        cwd: target.cwd,
        structuralProjection: target.structuralProjection,
        executionProjection: target.lastAppliedExecutionProjection,
        snapshot: target.snapshot,
      }),
    ).rejects.toThrow(/owned by a different token/);
    expect(await readFile(sourcePath, 'utf8')).toBe(sourceBytes);
    await expect(store.read(targetId)).rejects.toThrow(/does not exist/);
    await writeFile(
      targetOwnerPath,
      `${JSON.stringify(targetOwner)}\n`,
      'utf8',
    );
    await lease.release();
  });

  it('rechecks target ownership before abandoning an exact empty boundary', async () => {
    const { sessionsDir } = await fixtureDir();
    const targetId = adoptionSessionId(77);
    const targetPath = join(sessionsDir, `${targetId}.json`);
    const ownerPath = join(sessionsDir, `.${targetId}.lock`, 'owner.json');
    let owner;
    let armOwnerLoss = false;
    const store = sequencedStore(sessionsDir, 150, {
      fsOps: {
        async open(path: string, flags: string | number, mode?: number) {
          const handle = await open(path, flags as any, mode);
          if (path !== targetPath || !armOwnerLoss) return handle;
          return {
            stat: () => handle.stat(),
            async readFile(encoding: BufferEncoding) {
              const value = await handle.readFile(encoding);
              armOwnerLoss = false;
              await writeFile(
                ownerPath,
                `${JSON.stringify({
                  ...owner,
                  ownerToken: adoptionLeaseToken(999),
                })}\n`,
                'utf8',
              );
              return value;
            },
            close: () => handle.close(),
          };
        },
      },
    });
    const lease = await store.acquire(targetId);
    const targetTemplate = freshAdoptionTargetRecord({ id: targetId });
    const initialized =
      await lease.initializeSettledWithPredecessor({
        cwd: targetTemplate.cwd,
        structuralProjection: targetTemplate.structuralProjection,
        executionProjection: targetTemplate.lastAppliedExecutionProjection,
        snapshot: targetTemplate.snapshot,
      });
    owner = JSON.parse(await readFile(ownerPath, 'utf8'));
    armOwnerLoss = true;

    await expect(
      lease.abandonFreshSettled({ expected: initialized }),
    ).rejects.toThrow(/owned by a different token/);
    expect(await store.read(targetId)).toEqual(initialized);
    await writeFile(ownerPath, `${JSON.stringify(owner)}\n`, 'utf8');
    await lease.release();
  });

  it('preserves an empty target after a post-publication durability failure', async () => {
    const { sessionsDir } = await fixtureDir();
    const targetId = adoptionSessionId(69);
    const targetPath = join(sessionsDir, `${targetId}.json`);
    const targetTemplate = freshAdoptionTargetRecord({ id: targetId });
    let targetPublished = false;
    let syncFailed = false;
    const store = sequencedStore(sessionsDir, 100, {
      fsOps: {
        async link(from: string, to: string) {
          await link(from, to);
          if (to === targetPath) targetPublished = true;
        },
        async open(
          path: string,
          flags: string | number,
          mode?: number,
        ) {
          const handle = await open(path, flags as any, mode);
          if (path !== sessionsDir || flags !== 'r') return handle;
          return {
            async sync() {
              if (targetPublished && !syncFailed) {
                syncFailed = true;
                throw new Error('synthetic empty-target sync failure');
              }
              await handle.sync();
            },
            close: () => handle.close(),
          };
        },
      },
    });
    const lease = await store.acquire(targetId);

    await expect(
      lease.initializeSettledWithPredecessor({
        cwd: targetTemplate.cwd,
        structuralProjection: targetTemplate.structuralProjection,
        executionProjection: targetTemplate.lastAppliedExecutionProjection,
        snapshot: targetTemplate.snapshot,
      }),
    ).rejects.toThrow(/cannot publish empty Captain session adoption target/);
    expect(await store.read(targetId)).toMatchObject({
      state: 'settled',
      retainedGenerations: {},
    });
    expect(
      (await readdir(sessionsDir)).some((name) => name.endsWith('.tmp')),
    ).toBe(false);
    await lease.release();
  });

  it('reports a monolithic schema-7 session unsupported and declines adoption past it', async () => {
    const { sessionsDir } = await fixtureDir();
    const olderId = adoptionSessionId(70);
    const legacyId = adoptionSessionId(71);
    const targetId = adoptionSessionId(72);
    const olderPath = await writeRecordFixture(sessionsDir, retainedSettledRecord({
      id: olderId, updatedAt: '2026-08-11T21:00:00.020Z',
    }));
    const legacyPath = await writeRecordFixture(sessionsDir, retainedSettledRecord({
      id: legacyId, updatedAt: '2026-08-11T21:00:00.060Z',
    }));
    const manifest = { ...await readFixtureManifest(legacyPath), schemaVersion: 7 };
    const replay = await readFixtureReplay(join(sessionsDir, `${legacyId}.replay.json`));
    await writeFile(legacyPath, JSON.stringify(manifest), { mode: 0o600 });
    await writeFile(join(sessionsDir, `${legacyId}.records.jsonl`), replay, { mode: 0o600 });
    await rm(join(sessionsDir, `${legacyId}.replay`), { recursive: true });
    const legacyBytes = await readFile(legacyPath);
    const olderBytes = await readFile(olderPath);
    const store = sequencedStore(sessionsDir, 70);
    // DR-111: the store reads only schema 9; the earlier format is reported
    // and left for the conversion command.
    await expect(store.read(legacyId)).rejects.toThrow(/storage schema 7 is unsupported; convert it/);
    await expect(store.validate(legacyId)).rejects.toThrow(/storage schema 7 is unsupported/);
    const skipped: any[] = [];
    expect((await store.latest({ onLegacyRecord: (value: any) => skipped.push(value) })).sessionId).toBe(olderId);
    expect(skipped).toEqual([expect.objectContaining({ sessionId: legacyId, schemaVersion: 7, reason: expect.stringMatching(/playbook sessions upgrade/) })]);
    const target = freshAdoptionTargetRecord({ id: targetId });
    const lease = await store.acquire(targetId);
    try {
      skipped.length = 0;
      // Its stated place in the predecessor order declines adoption past it.
      const initialized = await lease.initializeSettledWithPredecessor({
        cwd: target.cwd, structuralProjection: target.structuralProjection,
        executionProjection: target.lastAppliedExecutionProjection, snapshot: target.snapshot,
        onLegacyRecord: (value: any) => skipped.push(value),
      });
      expect(initialized.retainedGenerations).toEqual({});
      expect(skipped).toHaveLength(1);
      expect(await readFile(legacyPath)).toEqual(legacyBytes);
      expect(await readFile(join(sessionsDir, `${legacyId}.records.jsonl`))).toEqual(replay);
      expect(await readFile(olderPath)).toEqual(olderBytes);
    } finally { await lease.release(); }
  });

  it.each(['settled', 'uncertain'] as const)(
    'declines older adoption past a newer %s session an earlier Playbook saved (DR-128)',
    async (state) => {
      const { sessionsDir } = await fixtureDir();
      const olderId = adoptionSessionId(73);
      const earlierId = adoptionSessionId(74);
      const targetId = adoptionSessionId(75);
      const olderPath = await writeRecordFixture(sessionsDir, retainedSettledRecord({
        id: olderId, updatedAt: '2026-08-11T21:00:00.020Z',
      }));
      const earlierPath = await writeRecordFixture(sessionsDir, state === 'settled'
        ? retainedSettledRecord({ id: earlierId, updatedAt: '2026-08-11T21:00:00.060Z' })
        : freshAdoptionTargetRecord({ id: earlierId, state, timestamp: '2026-08-11T21:00:00.060Z' }));
      await writeFixtureFile(earlierPath, `${JSON.stringify({ ...await readFixtureManifest(earlierPath), schemaVersion: 7 })}\n`, { mode: 0o600 });
      const before = await Promise.all([olderPath, earlierPath].map((path) => readFile(path)));
      const store = sequencedStore(sessionsDir, 73);
      const target = freshAdoptionTargetRecord({ id: targetId });
      const lease = await store.acquire(targetId);
      const initialized = await lease.initializeSettledWithPredecessor({
        cwd: target.cwd, structuralProjection: target.structuralProjection,
        executionProjection: target.lastAppliedExecutionProjection, snapshot: target.snapshot,
      });
      expect(initialized.retainedGenerations).toEqual({});
      expect(Date.parse(initialized.updatedAt)).toBeGreaterThan(Date.parse('2026-08-11T21:00:00.060Z'));
      await lease.release();
      expect(await Promise.all([olderPath, earlierPath].map((path) => readFile(path)))).toEqual(before);
    },
  );

  it.each(['malformed', 'unknown schema', 'unsafe'] as const)(
    'reports a %s canonical record and declines older adoption during fresh discovery',
    async (shape) => {
      const { sessionsDir } = await fixtureDir();
      const targetId = adoptionSessionId(7);
      const corruptId = adoptionSessionId(8);
      const olderId = adoptionSessionId(9);
      const target = freshAdoptionTargetRecord({ id: targetId });
      const corruptPath = join(sessionsDir, `${corruptId}.json`);
      const olderPath = await writeRecordFixture(
        sessionsDir,
        retainedSettledRecord({
          id: olderId,
          updatedAt: '2026-08-11T21:00:00.020Z',
        }),
      );
      const olderBytes = await readFile(olderPath, 'utf8');
      await mkdir(sessionsDir, { recursive: true, mode: 0o700 });
      if (shape === 'unsafe') {
        await writeRecordFixture(
          sessionsDir,
          retainedSettledRecord({ id: corruptId }),
        );
        await chmod(corruptPath, 0o644);
      } else {
        await writeFile(
          corruptPath,
          shape === 'malformed'
            ? '{not-json\n'
            : '{"schemaVersion":99}\n',
          { mode: 0o600 },
        );
      }
      const corruptBytes = await readFile(corruptPath, 'utf8');
      const store = sequencedStore(sessionsDir, 7);
      const lease = await store.acquire(targetId);
      const invalidRecords: any[] = [];
      const initialized = await lease.initializeSettledWithPredecessor({
        cwd: target.cwd,
        structuralProjection: target.structuralProjection,
        executionProjection: target.lastAppliedExecutionProjection,
        snapshot: target.snapshot,
        onInvalidRecord: (record: any) => invalidRecords.push(record),
      });
      expect(initialized).toMatchObject({
        sessionId: targetId,
        retainedGenerations: {},
      });
      expect(invalidRecords).toEqual([
        {
          sessionId: corruptId,
          path: corruptPath,
          reason: expect.stringMatching(
            shape === 'malformed'
              ? /not valid JSON/
              : shape === 'unknown schema'
                ? /schema 99/
                : /0600/,
          ),
        },
      ]);
      expect(await store.read(targetId)).toEqual(initialized);
      expect(Date.parse(initialized.updatedAt)).toBeGreaterThan(
        Date.parse('2026-08-11T21:00:00.020Z'),
      );
      expect(await readFile(corruptPath, 'utf8')).toBe(corruptBytes);
      expect(await readFile(olderPath, 'utf8')).toBe(olderBytes);
      expect((await store.read(olderId)).retainedGenerations).not.toEqual({});
      await lease.release();
      await unlink(corruptPath);
      expect((await store.latest()).sessionId).toBe(targetId);
    },
  );

  it('orders validated legacy records without globally fencing adoption', async () => {
    const { sessionsDir } = await fixtureDir();
    const sourceId = adoptionSessionId(13);
    const olderLegacyId = adoptionSessionId(14);
    const foreignLegacyId = adoptionSessionId(15);
    const targetId = adoptionSessionId(16);
    const source = retainedSettledRecord({
      id: sourceId,
      updatedAt: '2026-08-11T21:00:00.060Z',
    });
    const olderLegacy = earlierRecord(3, {
      sessionId: olderLegacyId,
      updatedAt: '2026-08-11T21:00:00.040Z',
    });
    const foreignLegacy = earlierRecord(2, {
      sessionId: foreignLegacyId,
      cwd: join(process.cwd(), 'other-working-directory'),
      updatedAt: '2026-08-11T21:00:00.080Z',
    });
    const sourcePath = await writeRecordFixture(sessionsDir, source);
    const olderLegacyPath = join(sessionsDir, `${olderLegacyId}.json`);
    const foreignLegacyPath = join(sessionsDir, `${foreignLegacyId}.json`);
    const olderLegacyBytes = `${JSON.stringify(olderLegacy)}\n`;
    const foreignLegacyBytes = `${JSON.stringify(foreignLegacy)}\n`;
    await writeFile(olderLegacyPath, olderLegacyBytes, { mode: 0o600 });
    await writeFile(foreignLegacyPath, foreignLegacyBytes, { mode: 0o600 });
    const target = freshAdoptionTargetRecord({ id: targetId });
    const store = sequencedStore(sessionsDir, 15);
    const lease = await store.acquire(targetId);
    const legacyRecords: unknown[] = [];

    const targetAfter = await lease.initializeSettledWithPredecessor({
      cwd: target.cwd,
      structuralProjection: target.structuralProjection,
      executionProjection: target.lastAppliedExecutionProjection,
      snapshot: target.snapshot,
      onLegacyRecord: (record: unknown) => legacyRecords.push(record),
    });

    expect(targetAfter.retainedGenerations).toEqual(
      source.retainedGenerations,
    );
    expect((await store.read(sourceId)).retainedGenerations).toEqual({});
    expect(await readFile(sourcePath, 'utf8')).not.toEqual(
      `${JSON.stringify(source)}\n`,
    );
    expect(await readFile(olderLegacyPath, 'utf8')).toBe(olderLegacyBytes);
    expect(await readFile(foreignLegacyPath, 'utf8')).toBe(
      foreignLegacyBytes,
    );
    expect(legacyRecords).toHaveLength(2);
    expect(legacyRecords).toEqual(
      expect.arrayContaining([
        {
          sessionId: olderLegacyId,
          path: olderLegacyPath,
          schemaVersion: 3,
          reason: expect.stringMatching(/storage schema 3 is unsupported/),
        },
        {
          sessionId: foreignLegacyId,
          path: foreignLegacyPath,
          schemaVersion: 2,
          reason: expect.stringMatching(/storage schema 2 is unsupported/),
        },
      ]),
    );
    await lease.release();
  });

  it('transfers descendant option drift without changing the generation', async () => {
    const { sessionsDir } = await fixtureDir();
    const sourceId = adoptionSessionId(13);
    const targetId = adoptionSessionId(14);
    const sourceExecution = retentionExecutionProjection();
    const targetExecution: any = structuredClone(sourceExecution);
    targetExecution.catalog.review.options = { targetVariant: 'current' };
    const generation = retainedCodeGeneration();
    const source = retainedSettledRecord({
      id: sourceId,
      execution: sourceExecution,
      retainedGenerations: { code: generation },
    });
    const target = freshAdoptionTargetRecord({
      id: targetId,
      execution: targetExecution,
    });
    await writeRecordFixture(sessionsDir, source);

    const store = sequencedStore(sessionsDir, 25);
    const lease = await store.acquire(targetId);
    const result = await lease.initializeSettledWithPredecessor({
      cwd: target.cwd,
      structuralProjection: target.structuralProjection,
      executionProjection: target.lastAppliedExecutionProjection,
      snapshot: target.snapshot,
    });

    expect(result.retainedGenerations).toEqual({ code: generation });
    expect((await store.read(sourceId)).retainedGenerations).toEqual({});
    expect((await store.read(targetId))).toMatchObject({
      structuralProjection: {
        catalog: {
          review: { options: { targetVariant: 'current' } },
        },
      },
      retainedGenerations: {
        code: { frames: [{}, { options: {} }] },
      },
    });
    await lease.release();
  });

  it.each([
    'registry module',
    'manifest command',
    'raw options',
    'required roles',
    'concurrent roles',
    'descendant catalog',
  ] as const)(
    'declines an incompatible adoption %s envelope into an empty target',
    async (mismatch) => {
      const { sessionsDir } = await fixtureDir();
      const sourceId = adoptionSessionId(20);
      const targetId = adoptionSessionId(21);
      let sourceExecution: any = retentionExecutionProjection();
      let targetExecution: any = structuredClone(sourceExecution);
      let generation: any = retainedCodeGeneration();
      if (mismatch === 'registry module') {
        targetExecution.catalog.code.from = '@example/code/registry';
      } else if (mismatch === 'manifest command') {
        targetExecution.catalog.code.manifestCommand = 'other-code';
      } else if (mismatch === 'raw options') {
        targetExecution.catalog.code.options = { variant: 'other' };
      } else if (mismatch === 'required roles') {
        targetExecution = withCodeReviewer(targetExecution);
      } else if (mismatch === 'concurrent roles') {
        sourceExecution = withCodeReviewer(sourceExecution);
        targetExecution = withCodeReviewer(
          structuredClone(retentionExecutionProjection()),
          [['coder', 'reviewer']],
        );
        generation = retainedCodeGenerationWithReviewer();
      } else {
        delete targetExecution.catalog.review;
      }
      const source = retainedSettledRecord({
        id: sourceId,
        execution: sourceExecution,
        retainedGenerations: { code: generation },
      });
      const target = freshAdoptionTargetRecord({
        id: targetId,
        execution: targetExecution,
      });
      const sourcePath = await writeRecordFixture(sessionsDir, source);
      const sourceBytes = await readFile(sourcePath, 'utf8');

      const store = sequencedStore(sessionsDir, 30);
      const lease = await store.acquire(targetId);
      const initialized = await lease.initializeSettledWithPredecessor({
        cwd: target.cwd,
        structuralProjection: target.structuralProjection,
        executionProjection: target.lastAppliedExecutionProjection,
        snapshot: target.snapshot,
      });
      expect(initialized.retainedGenerations).toEqual({});
      expect(Date.parse(initialized.updatedAt)).toBeGreaterThan(
        Date.parse(source.updatedAt),
      );
      expect(await readFile(sourcePath, 'utf8')).toBe(sourceBytes);
      expect(await store.read(targetId)).toEqual(initialized);
      await lease.release();
    },
  );

  it('lets two concurrent guarded contenders leave one generation owner', async () => {
    const { sessionsDir } = await fixtureDir();
    const sourceId = adoptionSessionId(35);
    const firstTargetId = adoptionSessionId(36);
    const secondTargetId = adoptionSessionId(37);
    const source = retainedSettledRecord({
      id: sourceId,
      updatedAt: '2026-08-11T21:00:00.040Z',
    });
    await writeRecordFixture(sessionsDir, source);

    const sourceLeasePath = join(sessionsDir, `.${sourceId}.lock`);
    let sourceLeasePublished: () => void = () => {};
    const sourceLeasePublication = new Promise<void>((resolvePromise) => {
      sourceLeasePublished = resolvePromise;
    });
    let continueFirst: () => void = () => {};
    const firstMayContinue = new Promise<void>((resolvePromise) => {
      continueFirst = resolvePromise;
    });
    let sourceLeasePaused = false;
    const store = sequencedStore(sessionsDir, 45, {
      probeProcess: async () => {},
      fsOps: {
        async rename(from: string, to: string) {
          await rename(from, to);
          if (to !== sourceLeasePath || sourceLeasePaused) return;
          sourceLeasePaused = true;
          sourceLeasePublished();
          await firstMayContinue;
        },
      },
    });
    const firstLease = await store.acquire(firstTargetId);
    const secondLease = await store.acquire(secondTargetId);
    const target = freshAdoptionTargetRecord({ id: firstTargetId });
    const firstInitialization =
      firstLease.initializeSettledWithPredecessor({
        cwd: target.cwd,
        structuralProjection: target.structuralProjection,
        executionProjection: target.lastAppliedExecutionProjection,
        snapshot: target.snapshot,
      });
    await sourceLeasePublication;
    try {
      const second = await secondLease.initializeSettledWithPredecessor({
        cwd: target.cwd,
        structuralProjection: target.structuralProjection,
        executionProjection: target.lastAppliedExecutionProjection,
        snapshot: target.snapshot,
      });
      expect(second.retainedGenerations).toEqual({});
    } finally {
      continueFirst();
    }
    const first = await firstInitialization;
    expect(first.retainedGenerations).toEqual({});
    const owners = await Promise.all(
      [sourceId, firstTargetId, secondTargetId].map(async (id) => ({
        id,
        retained: Object.keys(
          (await store.read(id)).retainedGenerations ?? {},
        ).length,
      })),
    );
    expect(owners.filter(({ retained }) => retained > 0)).toEqual([
      { id: sourceId, retained: 2 },
    ]);
    await firstLease.release();
    await secondLease.release();
  });

  it.each([
    'source pre-publication',
    'source post-publication',
    'target pre-publication',
    'target post-publication',
  ] as const)(
    'keeps at most one complete generation owner after a %s fault',
    async (boundary) => {
      const { sessionsDir } = await fixtureDir();
      const sourceId = adoptionSessionId(50);
      const targetId = adoptionSessionId(51);
      const source = retainedSettledRecord({ id: sourceId });
      const target = freshAdoptionTargetRecord({ id: targetId });
      const sourcePath = await writeRecordFixture(sessionsDir, source);
      const targetPath = join(sessionsDir, `${targetId}.json`);
      const sourceBytes = await readFile(sourcePath, 'utf8');
      let sourcePublished = false;
      let targetPublished = false;
      let syncFailed = false;
      const store = sequencedStore(sessionsDir, 60, {
        fsOps: {
          async rename(from: string, to: string) {
            if (
              from.endsWith('.tmp') &&
              boundary === 'source pre-publication' &&
              to === sourcePath
            ) {
              throw new Error(`synthetic ${boundary} failure`);
            }
            await rename(from, to);
            if (from.endsWith('.tmp') && to === sourcePath) {
              sourcePublished = true;
            }
          },
          async link(from: string, to: string) {
            if (
              boundary === 'target pre-publication' &&
              to === targetPath
            ) {
              throw new Error(`synthetic ${boundary} failure`);
            }
            await link(from, to);
            if (to === targetPath) targetPublished = true;
          },
          async open(
            path: string,
            flags: string | number,
            mode?: number,
          ) {
            const handle = await open(path, flags as any, mode);
            if (path !== sessionsDir || flags !== 'r') return handle;
            return {
              async sync() {
                const failAfterSource =
                  boundary === 'source post-publication' &&
                  sourcePublished &&
                  !targetPublished;
                const failAfterTarget =
                  boundary === 'target post-publication' && targetPublished;
                if (!syncFailed && (failAfterSource || failAfterTarget)) {
                  syncFailed = true;
                  throw new Error(`synthetic ${boundary} failure`);
                }
                await handle.sync();
              },
              close: () => handle.close(),
            };
          },
        },
      });
      const lease = await store.acquire(targetId);
      await expect(
        lease.initializeSettledWithPredecessor({
          cwd: target.cwd,
          structuralProjection: target.structuralProjection,
          executionProjection: target.lastAppliedExecutionProjection,
          snapshot: target.snapshot,
        }),
      ).rejects.toThrow(/cannot (?:clear|install) Captain session adoption/);

      const sourceAfterBytes = await readFile(sourcePath, 'utf8');
      const sourceAfter = recoveryFromManifest(
        await decodeFixtureManifest(sourceAfterBytes, sourcePath),
      );
      let targetAfter;
      let targetAfterBytes;
      try {
        targetAfterBytes = await readFile(targetPath, 'utf8');
        targetAfter = recoveryFromManifest(
          await decodeFixtureManifest(targetAfterBytes, targetPath),
        );
      } catch (error: any) {
        expect(error).toMatchObject({ code: 'ENOENT' });
      }
      const owners = [sourceAfter, targetAfter].filter(
        (record) => record !== undefined,
      ).filter(
        (record) => Object.keys(record.retainedGenerations ?? {}).length > 0,
      );
      expect(owners.length).toBeLessThanOrEqual(1);
      if (
        boundary === 'source pre-publication' ||
        boundary === 'target pre-publication'
      ) {
        expect(sourceAfterBytes).toBe(sourceBytes);
        expect(targetAfter).toBeUndefined();
      } else if (boundary === 'source post-publication') {
        expect(sourceAfter.retainedGenerations).toEqual({});
        expect(targetAfter).toBeUndefined();
      } else {
        expect(sourceAfter.retainedGenerations).toEqual({});
        expect(targetAfter?.retainedGenerations).toEqual(
          source.retainedGenerations,
        );
      }
      expect(
        (await readdir(sessionsDir)).some((name) => name.endsWith('.tmp')),
      ).toBe(false);
      await lease.release();
    },
  );

  it('rejects malformed or dangling retained generations before persistence', async () => {
    const execution = retentionExecutionProjection();
    const base = settledRecord({
      structuralProjection: projectCaptainSessionStructure(execution),
      lastAppliedExecutionProjection: execution,
      snapshot: shellSnapshot(execution, 1),
      retainedGenerations: { code: retainedCodeGeneration() },
    });
    const mutations: Array<[string, (value: any) => void]> = [
      ['unknown root', (value) => {
        value.retainedGenerations.unknown = value.retainedGenerations.code;
        delete value.retainedGenerations.code;
      }],
      ['empty stack', (value) => {
        value.retainedGenerations.code.frames = [];
      }],
      ['blank root-state description', (value) => {
        value.retainedGenerations.code.rootStateDescription = '  ';
      }],
      ['root mismatch', (value) => {
        value.retainedGenerations.code.frames[0].playbookId = 'review';
      }],
      ['final snapshot', (value) => {
        value.retainedGenerations.code.frames[1].runtime.state.status = 'done';
        value.retainedGenerations.code.frames[1].runtime.machine.status = 'done';
      }],
      ['nonquiescent snapshot', (value) => {
        value.retainedGenerations.code.frames[1].runtime.state.quiescent = false;
      }],
      ['dangling bridge', (value) => {
        value.retainedGenerations.code.frames[1].parentCallId = 'wrong-call';
      }],
      ['missing role binding', (value) => {
        delete value.retainedGenerations.code.frames[1].roleBindings.coder;
      }],
      ['duplicate session', (value) => {
        value.retainedGenerations.review = retainedReviewGeneration();
        const frame = value.retainedGenerations.review.frames[0];
        frame.sessionId = frameRuntimeId;
        frame.rootSessionId = frameRuntimeId;
      }],
      ['cyclic object', (value) => {
        value.retainedGenerations.code.frames[0].options =
          value.retainedGenerations.code;
      }],
      ['playbook cycle', (value) => {
        value.retainedGenerations.code.frames[0].runtime.suspendedCall.playbookId =
          'code';
        value.retainedGenerations.code.frames[1].playbookId = 'code';
        value.retainedGenerations.code.frames[1].runtime.playbookId = 'code';
      }],
    ];
    for (const [label, mutate] of mutations) {
      const candidate = structuredClone(base);
      mutate(candidate);
      expect(
        () => validateCaptainSessionRecord(candidate),
        label,
      ).toThrow();
    }

    const { sessionsDir } = await fixtureDir();
    const store = fixedStore(sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    await lease.beginTurn({
      input: 'invalid retention update',
      attemptId: attempt1,
      attemptedExecutionProjection: execution,
    });
    await expect(
      lease.settle({
        attemptId: attempt1,
        snapshot: shellSnapshot(execution, 1),
        retentionUpdates: [
          { kind: 'clear', rootPlaybookId: 'unknown' },
        ],
      }),
    ).rejects.toThrow(/unknown stored playbook/);
    const uncertainBytes = await readFile(
      join(sessionsDir, `${sessionId}.json`),
      'utf8',
    );
    const malformed = retainedCodeGeneration();
    (malformed.frames[1]!.runtime.state as any).status = 'done';
    for (const retentionUpdates of [
      [
        { kind: 'clear' as const, rootPlaybookId: 'code' },
        { kind: 'clear' as const, rootPlaybookId: 'code' },
      ],
      [
        {
          kind: 'retain' as const,
          rootPlaybookId: 'code',
          generation: malformed,
        },
      ],
    ]) {
      await expect(
        lease.settle({
          attemptId: attempt1,
          snapshot: shellSnapshot(execution, 1),
          retentionUpdates,
        }),
      ).rejects.toThrow();
      expect(await readFile(join(sessionsDir, `${sessionId}.json`), 'utf8'))
        .toBe(uncertainBytes);
    }
    expect((await store.read(sessionId)).state).toBe('uncertain');
    await lease.release();
  });

  it('discards a turn only while it recorded no step (recovery-32)', async () => {
    const { sessionsDir } = await fixtureDir();
    const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
    const execution = executionProjection();
    const settled = await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    const step = {
      id: '60000000-0000-4000-8000-0000000000c1', kind: 'script',
      stateId: 'validate', runtimeSessionId: frameRuntimeId, playbookId: 'code',
    };

    // A position alone is no recorded work: the turn may still be discarded.
    await lease.beginTurn({ input: 'nothing ran', attemptId: attempt1, attemptedExecutionProjection: execution });
    await lease.recordProgress({ snapshot: null });
    expect(isUncertainTurnDiscardable(await lease.read())).toBe(true);
    const discarded = await lease.discard({ attemptId: attempt1 });
    expect(discarded).toMatchObject({ state: 'settled', updatedAt: settled.updatedAt, snapshot: settled.snapshot });

    // A step's start is recorded before its work, and is enough to refuse.
    await lease.beginTurn({ input: 'a script ran', attemptId: attempt2, attemptedExecutionProjection: execution });
    await lease.recordProgress({ snapshot: null, step });
    const recorded = await lease.read();
    expect(isUncertainTurnDiscardable(recorded)).toBe(false);
    await expect(lease.discard({ attemptId: attempt2 })).rejects.toThrow(/Recorded work must be restored/);
    expect(await lease.read()).toEqual(recorded);
    await lease.release();
  });

  it('settles a turn, its retained roots and the end of its journal in one manifest write', async () => {
    const { sessionsDir } = await fixtureDir();
    const recordPath = join(sessionsDir, `${sessionId}.json`);
    let published = 0;
    const store = fixedStore(sessionsDir, tokenO, {
      fsOps: {
        async rename(from: string, to: string) {
          if (to === recordPath) published += 1;
          await rename(from, to);
        },
      },
    });
    const lease = await store.acquire(sessionId);
    const execution = retentionExecutionProjection();
    await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    await lease.beginTurn({ input: 'work', attemptId: attempt1, attemptedExecutionProjection: execution });
    await lease.recordProgress({ snapshot: null, step: {
      id: '60000000-0000-4000-8000-0000000000c2', kind: 'script',
      stateId: 'validate', runtimeSessionId: frameRuntimeId, playbookId: 'code',
    } });
    published = 0;
    const settled = await lease.settle({
      attemptId: attempt1,
      snapshot: shellSnapshot(execution, 1),
      retentionUpdates: [
        { kind: 'retain', rootPlaybookId: 'code', generation: retainedCodeGeneration() },
      ],
    });
    expect(published).toBe(1);
    expect(settled).not.toHaveProperty('uncertain');
    expect(await store.read(sessionId)).toEqual(settled);
    await lease.release();
  });

  it('validates the exact union of settled and uncertain records', () => {
    expect(validateCaptainSessionRecord(uncertainRecord())).toMatchObject({ state: 'uncertain' });
    for (const field of ['effectLedger', 'unresolvedEffects', 'settledAbandonment']) {
      expect(() =>
        validateCaptainSessionRecord({ ...settledRecord(), [field]: [] }),
      ).toThrow(/unknown field/);
    }
    expect(() =>
      validateCaptainSessionRecord(uncertainRecord({
        uncertain: { ...uncertainRecord().uncertain, attemptNumber: 1 },
      })),
    ).toThrow(/unknown field/);
    expect(() =>
      validateCaptainSessionRecord(settledRecord({ state: 'unknown' })),
    ).toThrow(/state.*not supported/);
    expect(() =>
      validateCaptainSessionRecord({ ...settledRecord(), internal: true }),
    ).toThrow(/unknown field/);
    expect(() =>
      validateCaptainSessionRecord({
        ...settledRecord({
          state: 'uncertain',
          updatedAt: '2026-08-11T21:00:00.002Z',
        }),
        uncertain: {
          baseUpdatedAt: '2026-08-11T21:00:00.001Z',
          input: 'work',
          attemptId: attempt1,
          markedAt: '2026-08-11T21:00:00.009Z',
          attemptedExecutionProjection: executionProjection(),
        },
      }),
    ).toThrow(/markedAt must equal updatedAt/);
    expect(() =>
      validateCaptainSessionRecord({
        ...settledRecord(),
        config: { invalid: undefined },
      }),
    ).toThrow(/JSON/);

    let getterCalls = 0;
    const config = {};
    Object.defineProperty(config, 'unsafe', {
      enumerable: true,
      get() {
        getterCalls += 1;
        return 'value';
      },
    });
    expect(() =>
      validateCaptainSessionRecord({ ...settledRecord(), config }),
    ).toThrow(/data propert|accessor/i);
    expect(getterCalls).toBe(0);
  });

  it('admits concurrent ownership checks and drains them before release', async () => {
    const { sessionsDir } = await fixtureDir();
    const store = fixedStore(sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    await lease.initializeSettledWithPredecessor(freshBoundary());
    const checks = Array.from({ length: 4 }, () => lease.assertOwner());
    const writing = lease.beginTurn({ input: 'work', attemptId: attempt1, attemptedExecutionProjection: executionProjection() });
    await Promise.all([...checks, writing]);
    const lastChecks = [lease.assertOwner(), lease.assertOwner()];
    const released = lease.release();
    await expect(lease.assertOwner()).rejects.toThrow(/releasing/);
    await Promise.all([...lastChecks, released]);
    await expect(lease.assertOwner()).rejects.toThrow(/released/);
    expect((await store.read(sessionId)).state).toBe('uncertain');
  });

  it('requires the current owner and exact uncertain attempt for every mutation', async () => {
    const { sessionsDir } = await fixtureDir();
    const store = fixedStore(sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    await lease.initializeSettledWithPredecessor(freshBoundary());
    await lease.beginTurn({
      input: 'work',
      attemptId: attempt1,
      attemptedExecutionProjection: executionProjection(),
    });
    await expect(
      lease.settle({
        attemptId: attempt2,
        snapshot: { marker: 'wrong' },
      }),
    ).rejects.toThrow(/attempt id changed/);
    expect((await store.read(sessionId)).state).toBe('uncertain');

    const ownerPath = join(sessionsDir, `.${sessionId}.lock`, 'owner.json');
    const owner = JSON.parse(await readFile(ownerPath, 'utf8'));
    await writeFile(
      ownerPath,
      `${JSON.stringify({ ...owner, ownerToken: tokenN })}\n`,
      'utf8',
    );
    await expect(lease.assertOwner()).rejects.toThrow(/different token/);
    await expect(
      lease.settle({
        attemptId: attempt1,
        snapshot: { marker: 'blocked' },
      }),
    ).rejects.toThrow(/different token/);
    await expect(lease.release()).rejects.toThrow(/different token/);
    expect((await store.read(sessionId)).state).toBe('uncertain');
  });

  it('cleans unpublished record temps after file-sync and no-replace publication failures', async () => {
    for (const boundary of ['file-sync', 'link'] as const) {
      const { sessionsDir } = await fixtureDir();
      const store = fixedStore(sessionsDir, tokenO, {
        createTempId: () => tempId,
        fsOps:
          boundary === 'link'
            ? {
                async link() {
                  throw new Error('synthetic record link failure');
                },
              }
            : {
                async open(
                  path: string,
                  flags: string | number,
                  mode?: number,
                ) {
                  const handle = await open(path, flags as any, mode);
                  if (flags !== 'wx' || !String(path).endsWith('.tmp')) {
                    return handle;
                  }
                  return {
                    chmod: (value: number) => handle.chmod(value),
                    stat: () => handle.stat(),
                    writeFile: (value: string, encoding: BufferEncoding) =>
                      handle.writeFile(value, encoding),
                    async sync() {
                      throw new Error('synthetic record file sync failure');
                    },
                    close: () => handle.close(),
                  };
                },
              },
      });
      const lease = await store.acquire(sessionId);
      const execution = executionProjection();
      await expect(
        lease.initializeSettledWithPredecessor({
          cwd: process.cwd(),
          structuralProjection: projectCaptainSessionStructure(execution),
          executionProjection: execution,
          snapshot: shellSnapshot(execution),
        }),
      ).rejects.toThrow(
        boundary === 'link'
          ? /synthetic record link failure/
          : /synthetic record file sync failure/,
      );
      const names = await readdir(sessionsDir);
      expect(names).not.toContain(`${sessionId}.json`);
      expect(names.some((name) => name.endsWith('.tmp'))).toBe(false);
      await lease.release();
    }
  });

  it('keeps prior bytes and cleans its temp when a replacement rename fails', async () => {
    const { sessionsDir } = await fixtureDir();
    const firstLease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
    const execution = retentionExecutionProjection();
    await firstLease.initializeSettledWithPredecessor(freshBoundary(execution));
    await firstLease.beginTurn({
      input: 'first',
      attemptId: attempt1,
      attemptedExecutionProjection: execution,
    });
    await firstLease.settle({
      attemptId: attempt1,
      snapshot: shellSnapshot(execution, 1, 'settled'),
      retentionUpdates: [
        {
          kind: 'retain',
          rootPlaybookId: 'code',
          generation: retainedCodeGeneration(),
        },
      ],
    });
    await firstLease.release();
    const recordPath = join(sessionsDir, `${sessionId}.json`);
    let failRename = false;

    const failing = fixedStore(sessionsDir, tokenN, {
      createTempId: () => tempId,
      fsOps: {
        async rename(from: string, to: string) {
          if (failRename && from.endsWith('.tmp') && to === recordPath) {
            throw new Error('synthetic record rename failure');
          }
          return rename(from, to);
        },
      },
    });
    const lease = await failing.acquire(sessionId);
    await lease.beginTurn({
      input: 'must not replace',
      attemptId: attempt2,
      attemptedExecutionProjection: execution,
    });
    const before = await readFile(recordPath, 'utf8');
    failRename = true;
    await expect(
      lease.settle({
        attemptId: attempt2,
        snapshot: shellSnapshot(execution, 2, 'replacement'),
        retentionUpdates: [
          {
            kind: 'retain',
            rootPlaybookId: 'code',
            generation: retainedCodeGeneration('replacement'),
          },
        ],
      }),
    ).rejects.toThrow(/synthetic record rename failure/);
    expect(await readFile(recordPath, 'utf8')).toBe(before);
    expect(await decodeFixtureManifest(before, recordPath)).toMatchObject({
      state: 'uncertain',
      snapshot: { sequences: { turn: 1 } },
      retainedGenerations: {
        code: {
          frames: [
            {},
            { runtime: { state: { stateId: 'reviewing' } } },
          ],
        },
      },
    });
    expect((await readdir(sessionsDir)).some((name) => name.endsWith('.tmp')))
      .toBe(false);
    await lease.release();
  });

  it('reports a directory-sync failure after publishing a complete record', async () => {
    const { sessionsDir } = await fixtureDir();
    let failSessionSync = false;
    const store = fixedStore(sessionsDir, tokenO, {
      createTempId: () => tempId,
      fsOps: {
        async open(path: string, flags: string | number, mode?: number) {
          const handle = await open(path, flags as any, mode);
          if (path !== sessionsDir || flags !== 'r') return handle;
          return {
            async sync() {
              if (failSessionSync) {
                throw new Error('synthetic record directory sync failure');
              }
              await handle.sync();
            },
            close: () => handle.close(),
          };
        },
      },
    });
    const lease = await store.acquire(sessionId);
    await lease.initializeSettledWithPredecessor(freshBoundary());
    failSessionSync = true;
    await expect(
      lease.beginTurn({
        input: 'published before sync',
        attemptId: attempt1,
        attemptedExecutionProjection: executionProjection(),
      }),
    ).rejects.toThrow(/synthetic record directory sync failure/);
    expect((await store.read(sessionId)).state).toBe('uncertain');
    expect((await readdir(sessionsDir)).some((name) => name.endsWith('.tmp')))
      .toBe(false);
    failSessionSync = false;
    await lease.release();
  });

  it('reports post-settlement sync failure while exposing only a complete settled replacement', async () => {
    const { sessionsDir } = await fixtureDir();
    let failSessionSync = false;
    const store = fixedStore(sessionsDir, tokenO, {
      fsOps: {
        async open(path: string, flags: string | number, mode?: number) {
          const handle = await open(path, flags as any, mode);
          if (path !== sessionsDir || flags !== 'r') return handle;
          return {
            async sync() {
              if (failSessionSync) {
                throw new Error('synthetic settlement directory sync failure');
              }
              await handle.sync();
            },
            close: () => handle.close(),
          };
        },
      },
    });
    const lease = await store.acquire(sessionId);
    const execution = retentionExecutionProjection();
    await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    await lease.beginTurn({
      input: 'first turn',
      attemptId: attempt1,
      attemptedExecutionProjection: execution,
    });
    await lease.settle({
      attemptId: attempt1,
      snapshot: shellSnapshot(execution, 1, 'first settled'),
      retentionUpdates: [
        {
          kind: 'retain',
          rootPlaybookId: 'code',
          generation: retainedCodeGeneration(),
        },
      ],
    });
    await lease.beginTurn({
      input: 'second turn',
      attemptId: attempt2,
      attemptedExecutionProjection: execution,
    });
    failSessionSync = true;
    await expect(
      lease.settle({
        attemptId: attempt2,
        snapshot: shellSnapshot(execution, 2, 'replacement settled'),
        retentionUpdates: [
          {
            kind: 'retain',
            rootPlaybookId: 'code',
            generation: retainedCodeGeneration('reviewFailed'),
          },
        ],
      }),
    ).rejects.toThrow(/synthetic settlement directory sync failure/);
    failSessionSync = false;
    expect(await store.read(sessionId)).toMatchObject({
      state: 'settled',
      snapshot: {
        sequences: { turn: 2 },
        captain: { conversation: { kind: 'needsSeeding' } },
      },
      retainedGenerations: {
        code: {
          frames: [
            {},
            { runtime: { state: { stateId: 'reviewFailed' } } },
          ],
        },
      },
    });
    await lease.release();
  });

  it('skips nonresumable records and fails closed on corruption', async () => {
    const { sessionsDir } = await fixtureDir();
    for (const [id, token, attempt] of [
      [sessionId, tokenO, attempt1],
      [secondSessionId, tokenN, attempt2],
    ] as const) {
      const lease = await fixedStore(sessionsDir, token).acquire(id);
      await lease.initializeSettledWithPredecessor(freshBoundary());
      await lease.beginTurn({
        input: `turn for ${id}`,
        attemptId: attempt,
        attemptedExecutionProjection: executionProjection(),
      });
      await lease.settle({
        attemptId: attempt,
        snapshot: shellSnapshot(executionProjection(), 1, id),
      });
      await lease.release();
    }
    const store = fixedStore(sessionsDir, tokenR);
    expect((await store.latest()).sessionId).toBe(secondSessionId);
    const secondPath = join(sessionsDir, `${secondSessionId}.json`);
    const wrongEmbeddedId = await readFixtureManifest(secondPath);
    await writeFixtureFile(
      secondPath,
      `${JSON.stringify({ ...wrongEmbeddedId, sessionId })}\n`,
      'utf8',
    );
    await expect(store.read(secondSessionId)).rejects.toThrow(
      /contains record/,
    );
    // DR-111: an earlier format is not validated; its stated summary alone
    // reports it, and one without a summary fails closed.
    for (const schemaVersion of [2, 3, 4, 5, 6]) {
      await writeFile(secondPath, `${JSON.stringify(earlierRecord(schemaVersion, {
        sessionId: secondSessionId,
        createdAt: wrongEmbeddedId.createdAt,
        updatedAt: wrongEmbeddedId.updatedAt,
        cwd: wrongEmbeddedId.cwd,
      }))}\n`, 'utf8');
      const legacyRecords: unknown[] = [];
      expect((await store.latest({
        onLegacyRecord: (record: unknown) => legacyRecords.push(record),
      })).sessionId).toBe(sessionId);
      expect(legacyRecords).toEqual([{
        sessionId: secondSessionId,
        path: secondPath,
        schemaVersion,
        reason: expect.stringMatching(new RegExp(`storage schema ${schemaVersion} is unsupported`)),
      }]);
      await expect(store.read(secondSessionId)).rejects.toThrow(
        new RegExp(`${secondSessionId}.*${secondSessionId}\\.json.*schema ${schemaVersion}`),
      );
    }

    await writeFile(secondPath, '{"schemaVersion":2}\n', 'utf8');
    await expect(store.latest()).rejects.toThrow(
      new RegExp(`${secondSessionId}.*${secondSessionId}\\.json.*schema 2`),
    );

    await writeFile(secondPath, '{"schemaVersion":99}\n', 'utf8');
    await expect(store.latest()).rejects.toThrow(
      new RegExp(`${secondSessionId}.*${secondSessionId}\\.json.*schema 99`),
    );

    await writeFile(secondPath, '{"schemaVersion":3}\n', 'utf8');
    await expect(store.latest()).rejects.toThrow(
      new RegExp(`${secondSessionId}.*${secondSessionId}\\.json.*schema 3`),
    );

    await writeFile(secondPath, '{"schemaVersion":4}\n', 'utf8');
    await expect(store.latest()).rejects.toThrow(
      new RegExp(`${secondSessionId}.*${secondSessionId}\\.json.*schema 4`),
    );

    await writeFile(secondPath, '{not-json\n', 'utf8');
    await expect(store.latest()).rejects.toThrow(
      new RegExp(`${secondSessionId}.*${secondSessionId}\\.json.*valid JSON`),
    );
  });

  it('rejects symlink storage and non-private record boundaries', async () => {
    const first = await fixtureDir();
    const target = join(first.root, 'real-sessions');
    await mkdir(target, { mode: 0o700 });
    await symlink(target, first.sessionsDir);
    await expect(
      fixedStore(first.sessionsDir, tokenO).acquire(sessionId),
    ).rejects.toThrow(/unsafe|not a real directory/);

    const second = await fixtureDir();
    const store = fixedStore(second.sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    await lease.initializeSettledWithPredecessor(freshBoundary());
    await lease.beginTurn({
      input: 'private record',
      attemptId: attempt1,
      attemptedExecutionProjection: executionProjection(),
    });
    await lease.settle({
      attemptId: attempt1,
      snapshot: shellSnapshot(executionProjection(), 1, 'settled'),
    });
    await lease.release();
    const recordPath = join(second.sessionsDir, `${sessionId}.json`);
    await symlink(
      `${sessionId}.json`,
      join(second.sessionsDir, `${secondSessionId}.json`),
    );
    await expect(store.read(secondSessionId)).rejects.toThrow(/cannot read/);
    await chmod(recordPath, 0o644);
    await expect(store.read(sessionId)).rejects.toThrow(/0600/);
    await chmod(recordPath, 0o600);
    await chmod(second.sessionsDir, 0o500);
    await expect(store.read(sessionId)).rejects.toThrow(/0700/);
    await chmod(second.sessionsDir, 0o700);
  });
});

describe('shared replay stream codec and reader (PBCLI-74/75/79/80/82)', () => {
  it('reads the cross-host fixture semantically across key and checkout modes', async () => {
    const fixtureText = await readFile(replayFixtureUrl, 'utf8');
    const fixtureStat = await stat(replayFixtureUrl);
    const lines = fixtureText.split('\n');
    expect(fixtureStat.isFile()).toBe(true);
    expect(lines.at(-1)).toBe('');
    expect(lines.slice(0, -1).every((line) => line.length > 0)).toBe(true);
    const expected = lines.slice(0, -1).map((line) => JSON.parse(line));
    expect(expected.map(({ v, seq }) => ({ v, seq }))).toEqual(
      [1, 2, 3, 4, 5].map((seq) => ({ v: 1, seq })),
    );
    expect(Object.keys(expected[2])).toEqual(['v', 'seq', 'record', 'role']);
    expect(expected[3].record.type).toBe('peer_future_record');

    const { sessionsDir } = await fixtureDir();
    await writeReplayStream(
      sessionsDir,
      fixtureText,
      replayFixtureSessionId,
    );
    const result = await fixedStore(
      sessionsDir,
      tokenO,
    ).readStream(replayFixtureSessionId);
    expect(result).toEqual({ entries: expected, lastReadableSeq: 5 });

    const rewritten = `${result.entries
      .map(({ v, seq, role, record }: any) =>
        JSON.stringify({
          v,
          seq,
          ...(role === undefined ? {} : { role }),
          record,
        }),
      )
      .join('\n')}\n`;
    expect(rewritten).not.toBe(fixtureText);
    expect(rewritten.endsWith('\n')).toBe(true);
    expect(
      rewritten
        .split('\n')
        .slice(0, -1)
        .map((line) => JSON.parse(line)),
    ).toEqual(expected);

    const trace = expected[0].record.payload;
    const roleOmittingPrompt = expected[1];
    expect(roleOmittingPrompt).not.toHaveProperty('role');
    expect(roleOmittingPrompt.record.playerId).toBe(trace.payload.playerId);
    expect(trace).toMatchObject({
      type: 'player.call.started',
      payload: { playerId: 'dev.coder', roleId: 'coder', resume: false },
    });
    expect(await readFile(replayFixtureUrl, 'utf8')).toBe(fixtureText);
    expect((await stat(replayFixtureUrl)).mode).toBe(fixtureStat.mode);
  });

  it('separates append arguments from recursive credential sanitization', () => {
    const unsafeRemovedToken = () => 'must not be traversed';
    const source = {
      type: 'opaque_record',
      resumeToken: unsafeRemovedToken,
      resume: 'root-provider-token',
      nested: {
        resumeToken: 'nested-provider-token',
        resume: 'nested-provider-selection',
        optional: undefined,
        retained: {
          resume: false,
          value: 7,
        },
      },
      entries: [
        { resumeToken: 'array-token', keep: true },
        { resume: 'array-provider-selection', keep: 'yes' },
        { resume: false },
      ],
    };

    expect(sanitizeReplayRecord(source)).toEqual({
      type: 'opaque_record',
      nested: { retained: { resume: false, value: 7 } },
      entries: [{ keep: true }, { keep: 'yes' }, { resume: false }],
    });
    expect(source.resumeToken).toBe(unsafeRemovedToken);
    expect(source.nested.resumeToken).toBe('nested-provider-token');
    expect(source.entries[2]).toEqual({ resume: false });

    for (const value of [null, 1, 'record', () => undefined, []]) {
      expect(() => assertReplayAppendArguments(value, undefined)).toThrow();
    }
    expect(() => assertReplayAppendArguments({}, '')).toThrow();
    expect(() => assertReplayAppendArguments({}, 1)).toThrow();
    expect(() => assertReplayAppendArguments(source, 'coder')).not.toThrow();

    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() =>
      assertReplayAppendArguments(new Date(), undefined),
    ).not.toThrow();
    expect(() => assertReplayAppendArguments(cyclic, undefined)).not.toThrow();
    expect(() => sanitizeReplayRecord(new Date())).toThrow();
    expect(() => sanitizeReplayRecord(cyclic)).toThrow();
    expect(() => sanitizeReplayRecord({ entries: [undefined] })).toThrow();
  });

  it('reads absent, empty, and torn streams without adopting host files', async () => {
    const { sessionsDir } = await fixtureDir();
    await mkdir(sessionsDir, { mode: 0o700 });
    const sidecarPath = join(sessionsDir, `${sessionId}.spex.json`);
    const sidecar = '{"host":"spex","opaque":true}\n';
    await writeFile(sidecarPath, sidecar, { mode: 0o600 });
    const unrelatedPath = replayStreamPath(sessionsDir, secondSessionId);
    const unrelated = '{not-a-playbook-stream}\n';
    await mkdir(dirname(unrelatedPath), { mode: 0o700 });
    await writeFile(unrelatedPath, unrelated, { mode: 0o600 });
    const store = fixedStore(sessionsDir, tokenO);

    expect(await store.readStream(sessionId)).toEqual({
      entries: [],
      lastReadableSeq: 0,
    });
    const streamPath = await writeReplayStream(sessionsDir, '');
    expect(await store.readStream(sessionId, { afterSeq: 0 })).toEqual({
      entries: [],
      lastReadableSeq: 0,
    });

    const first = replayEnvelope(1, { type: 'complete' });
    const torn = '{"v":1,"seq":2,"record":{"type":"partial"';
    const bytes = `${replayLine(first)}${torn}`;
    await writeFile(streamPath, bytes, 'utf8');
    expect(await store.readStream(sessionId)).toEqual({
      entries: [first],
      lastReadableSeq: 1,
    });
    expect(
      await store.readStream(sessionId, { afterSeq: undefined }),
    ).toEqual({
      entries: [first],
      lastReadableSeq: 1,
    });
    expect(await store.readStream(sessionId, { afterSeq: 1 })).toEqual({
      entries: [],
      lastReadableSeq: 1,
    });
    expect(await readFile(streamPath, 'utf8')).toBe(bytes);
    expect(await readFile(sidecarPath, 'utf8')).toBe(sidecar);
    expect(await readFile(unrelatedPath, 'utf8')).toBe(unrelated);

    await expect(
      store.readStream(sessionId, { afterSeq: 2 }),
    ).rejects.toThrow();
    await expect(
      store.readStream(sessionId, { afterSeq: -1 }),
    ).rejects.toThrow();
    await expect(
      store.readStream(sessionId, { afterSeq: null } as any),
    ).rejects.toThrow();
    await expect(
      store.readStream(sessionId, { afterSeq: 0, extra: true } as any),
    ).rejects.toThrow();
  });

  it('rejects closed-envelope, payload, and sequence faults atomically', async () => {
    const validFirst = replayLine(replayEnvelope(1));
    const cases = [
      {
        name: 'missing version',
        text: replayLine({ seq: 1, record: { type: 'missing-v' } }),
      },
      {
        name: 'unknown version',
        text: replayLine({ v: 2, seq: 1, record: { type: 'future-v' } }),
      },
      {
        name: 'missing sequence',
        text: replayLine({ v: 1, record: { type: 'missing-seq' } }),
      },
      {
        name: 'missing record',
        text: replayLine({ v: 1, seq: 1 }),
      },
      {
        name: 'unknown envelope member',
        text: replayLine({
          v: 1,
          seq: 1,
          record: { type: 'closed-envelope' },
          extra: true,
        }),
      },
      {
        name: 'null payload',
        text: replayLine({ v: 1, seq: 1, record: null }),
      },
      {
        name: 'array payload',
        text: replayLine({ v: 1, seq: 1, record: [] }),
      },
      {
        name: 'primitive payload',
        text: replayLine({ v: 1, seq: 1, record: 'record' }),
      },
      {
        name: 'non-string role',
        text: replayLine({ v: 1, seq: 1, role: false, record: {} }),
      },
      {
        name: 'nonpositive sequence',
        text: replayLine(replayEnvelope(0)),
      },
      {
        name: 'duplicate sequence',
        text: `${validFirst}${replayLine(replayEnvelope(1))}`,
      },
      {
        name: 'missing sequence in prefix',
        text: `${validFirst}${replayLine(replayEnvelope(3))}`,
      },
      {
        name: 'prefix does not start at one',
        text: replayLine(replayEnvelope(2)),
      },
      {
        name: 'malformed completed line',
        text: '{"v":1,"seq":1,"record":}\n',
      },
    ] as const;

    for (const row of cases) {
      const { sessionsDir } = await fixtureDir();
      const streamPath = await writeReplayStream(sessionsDir, row.text);
      const sidecarPath = join(sessionsDir, `${sessionId}.spex.json`);
      const sidecar = `host sidecar for ${row.name}\n`;
      await writeFile(sidecarPath, sidecar, { mode: 0o600 });
      await expect(
        fixedStore(sessionsDir, tokenO).readStream(sessionId),
        row.name,
      ).rejects.toThrow();
      expect(await readFile(streamPath, 'utf8'), row.name).toBe(row.text);
      expect(await readFile(sidecarPath, 'utf8'), row.name).toBe(sidecar);
    }
  });

  it('rejects unsafe directory and stream boundaries without mutation', async () => {
    const symlinkedDirectory = await fixtureDir();
    const realSessions = join(symlinkedDirectory.root, 'real-sessions');
    await mkdir(realSessions, { mode: 0o700 });
    await symlink(realSessions, symlinkedDirectory.sessionsDir);
    await expect(
      fixedStore(symlinkedDirectory.sessionsDir, tokenO).readStream(sessionId),
    ).rejects.toThrow();

    const publicDirectory = await fixtureDir();
    await mkdir(publicDirectory.sessionsDir, { mode: 0o700 });
    await chmod(publicDirectory.sessionsDir, 0o755);
    await expect(
      fixedStore(publicDirectory.sessionsDir, tokenO).readStream(sessionId),
    ).rejects.toThrow();
    await chmod(publicDirectory.sessionsDir, 0o700);

    const symlinkedStream = await fixtureDir();
    await mkdir(symlinkedStream.sessionsDir, { mode: 0o700 });
    const target = join(symlinkedStream.root, 'stream-target');
    const targetBytes = replayLine(replayEnvelope(1));
    await writeFile(target, targetBytes, { mode: 0o600 });
    const symlinkPath = replayStreamPath(symlinkedStream.sessionsDir);
    await mkdir(dirname(symlinkPath), { mode: 0o700 });
    await symlink(target, symlinkPath);
    await expect(
      fixedStore(symlinkedStream.sessionsDir, tokenO).readStream(sessionId),
    ).rejects.toThrow();
    expect(await readFile(target, 'utf8')).toBe(targetBytes);

    const nonRegularStream = await fixtureDir();
    await mkdir(nonRegularStream.sessionsDir, { mode: 0o700 });
    const directoryStream = replayStreamPath(nonRegularStream.sessionsDir);
    await mkdir(directoryStream, { recursive: true, mode: 0o700 });
    await expect(
      fixedStore(nonRegularStream.sessionsDir, tokenO).readStream(sessionId),
    ).rejects.toThrow();

    const publicStream = await fixtureDir();
    const publicPath = await writeReplayStream(
      publicStream.sessionsDir,
      targetBytes,
    );
    await chmod(publicPath, 0o644);
    await expect(
      fixedStore(publicStream.sessionsDir, tokenO).readStream(sessionId),
    ).rejects.toThrow();
    expect(await readFile(publicPath, 'utf8')).toBe(targetBytes);
  });

  it('validates only monotonic suffixes across lease-path turnover', async () => {
    const { sessionsDir } = await fixtureDir();
    const first = replayLine(replayEnvelope(1, { type: 'first' }));
    const second = replayLine(replayEnvelope(2, { type: 'second' }));
    const third = replayLine(replayEnvelope(3, { type: 'third' }));
    const streamPath = await writeReplayStream(sessionsDir, first);
    const reads: ReplayReadEvent[] = [];
    let leasePathReads = 0;
    const canonicalLease = join(sessionsDir, `.${sessionId}.lock`);
    const store = fixedStore(sessionsDir, tokenO, {
      fsOps: observedReplayFs(streamPath, reads, {
        onPath(_operation, path) {
          if (path.startsWith(canonicalLease)) leasePathReads += 1;
        },
      }),
    });

    expect(await store.readStream(sessionId)).toEqual({
      entries: [replayEnvelope(1, { type: 'first' })],
      lastReadableSeq: 1,
    });
    expect(reads.some(({ position }) => position === 0)).toBe(true);

    reads.length = 0;
    await mkdir(canonicalLease, { mode: 0o700 });
    await writeFile(streamPath, `${first}${second}`, 'utf8');
    expect(await store.readStream(sessionId, { afterSeq: 1 })).toEqual({
      entries: [replayEnvelope(2, { type: 'second' })],
      lastReadableSeq: 2,
    });
    expect(reads.length).toBeGreaterThan(0);
    expect(
      reads.every(({ position }) => position >= Buffer.byteLength(first)),
    ).toBe(true);

    reads.length = 0;
    await rename(canonicalLease, `${canonicalLease}.retired.${tokenO}`);
    await mkdir(canonicalLease, { mode: 0o700 });
    await writeFile(streamPath, `${first}${second}${third}`, 'utf8');
    expect(await store.readStream(sessionId, { afterSeq: 2 })).toEqual({
      entries: [replayEnvelope(3, { type: 'third' })],
      lastReadableSeq: 3,
    });
    expect(reads.length).toBeGreaterThan(0);
    expect(
      reads.every(
        ({ position }) =>
          position >= Buffer.byteLength(`${first}${second}`),
      ),
    ).toBe(true);
    expect(leasePathReads).toBe(0);
  });

  it('does not advance its cursor when a completed suffix is invalid', async () => {
    const { sessionsDir } = await fixtureDir();
    const first = replayLine(replayEnvelope(1, { type: 'first' }));
    const invalid = replayLine(replayEnvelope(3, { type: 'suffix' }));
    const corrected = replayLine(replayEnvelope(2, { type: 'suffix' }));
    expect(Buffer.byteLength(invalid)).toBe(Buffer.byteLength(corrected));
    const streamPath = await writeReplayStream(sessionsDir, first);
    const reads: ReplayReadEvent[] = [];
    const store = fixedStore(sessionsDir, tokenO, {
      fsOps: observedReplayFs(streamPath, reads),
    });
    await store.readStream(sessionId);

    reads.length = 0;
    await writeFile(streamPath, `${first}${invalid}`, 'utf8');
    await expect(
      store.readStream(sessionId, { afterSeq: 1 }),
    ).rejects.toThrow();
    expect(reads.length).toBeGreaterThan(0);
    expect(
      reads.every(({ position }) => position >= Buffer.byteLength(first)),
    ).toBe(true);

    reads.length = 0;
    await writeFile(streamPath, `${first}${corrected}`, 'utf8');
    expect(await store.readStream(sessionId, { afterSeq: 1 })).toEqual({
      entries: [replayEnvelope(2, { type: 'suffix' })],
      lastReadableSeq: 2,
    });
    expect(reads.length).toBeGreaterThan(0);
    expect(
      reads.every(({ position }) => position >= Buffer.byteLength(first)),
    ).toBe(true);
  });

  it('pins its captured length while a lawful append grows the stream', async () => {
    const { sessionsDir } = await fixtureDir();
    const first = replayLine(replayEnvelope(1, { type: 'captured' }));
    const second = replayLine(replayEnvelope(2, { type: 'later' }));
    const streamPath = await writeReplayStream(sessionsDir, first);
    const reads: ReplayReadEvent[] = [];
    let grew = false;
    const store = fixedStore(sessionsDir, tokenO, {
      fsOps: observedReplayFs(streamPath, reads, {
        async afterRead() {
          if (grew) return;
          grew = true;
          await writeFile(streamPath, second, { flag: 'a' });
        },
      }),
    });

    expect(await store.readStream(sessionId)).toEqual({
      entries: [replayEnvelope(1, { type: 'captured' })],
      lastReadableSeq: 1,
    });
    expect(grew).toBe(true);
    expect(
      reads.reduce((total, { bytesRead }) => total + bytesRead, 0),
    ).toBe(Buffer.byteLength(first));
    expect(await readFile(streamPath, 'utf8')).toBe(`${first}${second}`);

    reads.length = 0;
    expect(await store.readStream(sessionId, { afterSeq: 1 })).toEqual({
      entries: [replayEnvelope(2, { type: 'later' })],
      lastReadableSeq: 2,
    });
    expect(
      reads.every(({ position }) => position >= Buffer.byteLength(first)),
    ).toBe(true);
  });

  it('restarts after replacement or truncation and rejects in-read replacement', async () => {
    const first = replayLine(replayEnvelope(1, { type: 'old-first' }));
    const second = replayLine(replayEnvelope(2, { type: 'old-second' }));
    const third = replayLine(replayEnvelope(3, { type: 'new-third' }));
    const fourth = replayLine(replayEnvelope(4, { type: 'new-fourth' }));
    const { sessionsDir } = await fixtureDir();
    const streamPath = await writeReplayStream(
      sessionsDir,
      `${first}${second}`,
    );
    const reads: ReplayReadEvent[] = [];
    const store = fixedStore(sessionsDir, tokenO, {
      fsOps: observedReplayFs(streamPath, reads),
    });
    await store.readStream(sessionId);

    const replacementPath = `${streamPath}.replacement`;
    await writeFile(
      replacementPath,
      `${first}${second}${third}`,
      { mode: 0o600 },
    );
    await chmod(replacementPath, 0o600);
    await rename(replacementPath, streamPath);
    reads.length = 0;
    expect(await store.readStream(sessionId, { afterSeq: 2 })).toEqual({
      entries: [replayEnvelope(3, { type: 'new-third' })],
      lastReadableSeq: 3,
    });
    expect(reads.some(({ position }) => position === 0)).toBe(true);

    const changedPrefixPath = `${streamPath}.changed-prefix`;
    await writeFile(
      changedPrefixPath,
      `${replayLine(replayEnvelope(1, { type: 'changed-first' }))}${second}${third}`,
      { mode: 0o600 },
    );
    await chmod(changedPrefixPath, 0o600);
    await rename(changedPrefixPath, streamPath);
    await expect(store.readStream(sessionId)).rejects.toThrow();

    const restoredPath = `${streamPath}.restored`;
    await writeFile(restoredPath, `${first}${second}${third}`, {
      mode: 0o600,
    });
    await chmod(restoredPath, 0o600);
    await rename(restoredPath, streamPath);
    await store.readStream(sessionId);

    await truncate(streamPath, Buffer.byteLength(`${first}${second}`));
    reads.length = 0;
    await expect(store.readStream(sessionId)).rejects.toThrow();
    expect(reads.some(({ position }) => position === 0)).toBe(true);

    await writeFile(streamPath, `${first}${second}${third}${fourth}`, 'utf8');
    reads.length = 0;
    expect(await store.readStream(sessionId, { afterSeq: 3 })).toEqual({
      entries: [replayEnvelope(4, { type: 'new-fourth' })],
      lastReadableSeq: 4,
    });
    expect(reads.some(({ position }) => position === 0)).toBe(true);

    const inRead = await fixtureDir();
    const inReadPath = await writeReplayStream(
      inRead.sessionsDir,
      replayLine(replayEnvelope(1, { type: 'original-snapshot' })),
    );
    const inReadEvents: ReplayReadEvent[] = [];
    let replaced = false;
    const mutatingStore = fixedStore(inRead.sessionsDir, tokenN, {
      fsOps: observedReplayFs(inReadPath, inReadEvents, {
        async afterRead() {
          if (replaced) return;
          replaced = true;
          const nextPath = `${inReadPath}.during-read`;
          await writeFile(
            nextPath,
            replayLine(replayEnvelope(2, { type: 'invalid-replacement' })),
            { mode: 0o600 },
          );
          await chmod(nextPath, 0o600);
          await rename(nextPath, inReadPath);
        },
      }),
    });
    await expect(mutatingStore.readStream(sessionId)).rejects.toThrow();
    expect(replaced).toBe(true);
    expect(inReadEvents.some(({ position }) => position === 0)).toBe(true);
  });
});

describe('lease-bound replay mutation (PBCLI-73/75/76/79/80/83)', () => {

  function boundedStreamPath(sessionsDir: string) {
    return join(sessionsDir, `${sessionId}.replay`, '000000000001.jsonl');
  }
  async function writeBoundedReplay(sessionsDir: string, bytes: string) {
    await mkdir(sessionsDir, { recursive: true, mode: 0o700 });
    await chmod(sessionsDir, 0o700);
    const path = boundedStreamPath(sessionsDir);
    await writeFixtureReplay(path, bytes);
    return path;
  }

  it('opens a log, repairing only an unfinished final line, and leaves damaged bytes unchanged', async () => {
    const empty = await fixtureDir();
    const emptyLease = await fixedStore(empty.sessionsDir, tokenO).acquire(sessionId);
    expect(emptyLease.streamStatus()).toEqual({ lastReadableSeq: 0, lastDurableSeq: 0, incomplete: false });
    await emptyLease.release();
    const first = replayLine(replayEnvelope(1, { type: 'retained' }));
    const validTail = '{ "record": {"type":"valid-tail","bytes":"\\u2603"}, "seq":2, "v":1, "role":"coder" }';
    const complete = await fixtureDir();
    const completePath = await writeBoundedReplay(complete.sessionsDir, `${first}${validTail}\n`);
    const lease = await fixedStore(complete.sessionsDir, tokenO).acquire(sessionId);
    expect(lease.streamStatus()).toEqual({ lastReadableSeq: 2, lastDurableSeq: 2, incomplete: false });
    expect(await readFixtureReplay(completePath, 'utf8')).toBe(`${first}${validTail}\n`);
    await lease.append({ type: 'successor' });
    expect((await lease.readStream()).entries.map(({seq}: any) => seq)).toEqual([1,2,3]);
    await expect(lease.release()).resolves.toEqual({ lastReadableSeq: 3, lastDurableSeq: 3, incomplete: false });
    // An unfinished final line no manifest binds was never acknowledged: a
    // lease truncates it, even one that would parse once completed.
    for (const bytes of [`${first}${validTail}`, `${first}{"v":1,"seq":2,"record":`]) {
      const torn = await fixtureDir();
      const path = await writeBoundedReplay(torn.sessionsDir, bytes);
      expect((await fixedStore(torn.sessionsDir, tokenN).readHistory(sessionId)).pendingTail).toBe(true);
      const held = await fixedStore(torn.sessionsDir, tokenO).acquire(sessionId);
      expect(held.streamStatus()).toEqual({ lastReadableSeq: 1, lastDurableSeq: 1, incomplete: false });
      expect(await readFile(path, 'utf8')).toBe(first);
      await held.append({ type: 'after-repair' });
      await held.release();
      expect((await fixedStore(torn.sessionsDir, tokenN).readStream(sessionId)).entries.map(({seq}: any) => seq)).toEqual([1, 2]);
    }
    // A complete damaged line is not repaired: replay stays unavailable.
    const damagedBytes = `${first}{"v":1,"seq":5,"record":{}}\n`;
    const damaged = await fixtureDir();
    const damagedPath = await writeBoundedReplay(damaged.sessionsDir, damagedBytes);
    const held = await fixedStore(damaged.sessionsDir, tokenO).acquire(sessionId);
    expect(held.streamStatus()).toEqual({ lastReadableSeq: null, lastDurableSeq: null, incomplete: true });
    await held.append({ type: 'suppressed' });
    await expect(held.readStream()).rejects.toThrow();
    await held.release();
    expect(await readFile(damagedPath, 'utf8')).toBe(damagedBytes);
    const history = await fixedStore(damaged.sessionsDir, tokenN).readHistory(sessionId);
    expect(history.entries.map(({seq}: any) => seq)).toEqual([1]);
    expect(history.incomplete).toBe(true);
  });

  it('ignores follower cursor state and isolates invalid initialization', async () => {
    const { sessionsDir } = await fixtureDir();
    const valid = replayLine(replayEnvelope(1, { type: 'valid' }));
    const invalid = replayLine(replayEnvelope(2, { type: 'other' }));
    expect(Buffer.byteLength(invalid)).toBe(Buffer.byteLength(valid));
    const streamPath = await writeBoundedReplay(sessionsDir, valid);
    const store = fixedStore(sessionsDir, tokenO);
    await store.readStream(sessionId);
    await writeFixtureReplay(streamPath, invalid);

    const lease = await store.acquire(sessionId);
    expect(lease.streamStatus()).toEqual({
      lastReadableSeq: null,
      lastDurableSeq: null,
      incomplete: true,
    });
    await expect(lease.append({ type: 'suppressed' })).resolves.toBeUndefined();
    await expect(lease.readStream()).rejects.toThrow();
    const execution = executionProjection();
    await expect(
      lease.initializeSettledWithPredecessor(freshBoundary(execution)),
    ).rejects.toThrow(/cannot persist session execution context/);
    await expect(lease.release()).resolves.toEqual({
      lastReadableSeq: null,
      lastDurableSeq: null,
      incomplete: true,
    });
    expect(await readFixtureReplay(streamPath, 'utf8')).toBe(invalid);

    const successor = await fixedStore(sessionsDir, tokenN).acquire(sessionId);
    expect(successor.streamStatus()).toEqual({
      lastReadableSeq: null,
      lastDurableSeq: null,
      incomplete: true,
    });
    await expect(successor.release()).resolves.toEqual({
      lastReadableSeq: null,
      lastDurableSeq: null,
      incomplete: true,
    });
    expect(await readFixtureReplay(streamPath, 'utf8')).toBe(invalid);
  });

  it('advances readability on append and durability on settlement and release', async () => {
    const { sessionsDir } = await fixtureDir();
    const streamPath = boundedStreamPath(sessionsDir);
    const observed = observedReplayMutationFs(sessionsDir, streamPath);
    const store = fixedStore(sessionsDir, tokenO, {
      fsOps: observed.fsOps,
    });
    const lease = await store.acquire(sessionId);
    const execution = executionProjection();
    await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    await lease.beginTurn({
      input: 'checkpoint replay at settlement',
      attemptId: attempt1,
      attemptedExecutionProjection: execution,
    });
    const directorySyncsBeforeAppend = observed.counts().sessionsSyncs;
    const replaySyncsBeforeAppend = observed.counts().replaySyncs;

    await expect(
      lease.append(
        { type: 'player_event', resumeToken: 'removed', resume: false },
        'coder',
      ),
    ).resolves.toBeUndefined();
    // DR-111: the line is synced before the append resolves; the open
    // segment's name was published earlier.
    expect(observed.counts().replaySyncs).toBe(replaySyncsBeforeAppend + 1);
    expect(observed.counts().sessionsSyncs).toBe(directorySyncsBeforeAppend);
    expect(lease.streamStatus()).toEqual({
      lastReadableSeq: 2,
      lastDurableSeq: 1,
      incomplete: false,
    });
    expect(await lease.readStream({afterSeq:1})).toEqual({
      entries: [
        replayEnvelope(
          2,
          { type: 'player_event', resume: false },
          'coder',
        ),
      ],
      lastReadableSeq: 2,
      lastDurableSeq: 1,
      incomplete: false,
    });

    await expect(
      lease.settle({
        attemptId: attempt1,
        snapshot: shellSnapshot(execution, 1),
      }),
    ).resolves.toMatchObject({ state: 'settled' });
    expect(lease.streamStatus()).toEqual({
      lastReadableSeq: 2,
      lastDurableSeq: 2,
      incomplete: false,
    });
    const settlementSyncs = observed.counts().replaySyncs;
    const settlementDirectorySyncs = observed.counts().sessionsSyncs;

    // Settlement sealed the segment: the next line starts a new one, whose
    // name is synced before the append resolves.
    await lease.append({ type: 'captain_reply', text: 'done' });
    expect(observed.counts().replaySyncs).toBe(settlementSyncs + 1);
    expect(observed.counts().sessionsSyncs).toBe(settlementDirectorySyncs + 1);
    expect(lease.streamStatus()).toEqual({
      lastReadableSeq: 3,
      lastDurableSeq: 2,
      incomplete: false,
    });
    await expect(lease.release()).resolves.toEqual({
      lastReadableSeq: 3,
      lastDurableSeq: 3,
      incomplete: false,
    });
    expect(observed.counts().replaySyncs).toBe(settlementSyncs + 1);
  });

  it('appends each steady line to the open segment with one write and one sync', async () => {
    const { sessionsDir } = await fixtureDir();
    const streamPath = boundedStreamPath(sessionsDir);
    const observed = observedReplayMutationFs(sessionsDir, streamPath);
    const lease = await fixedStore(sessionsDir, tokenO, { fsOps: observed.fsOps }).acquire(sessionId);
    await lease.append({ type: 'first-publication' });
    const before = await stat(streamPath);
    observed.reset();
    await lease.append({ type: 'steady-state' });
    expect(observed.counts().replayWrites).toBe(1);
    expect(observed.counts().replaySyncs).toBe(1);
    expect(observed.counts().sessionsSyncs).toBe(0);
    expect(observed.counts().replayOpens).toBe(0);
    expect(observed.counts().ownerOpens).toBeGreaterThan(0);
    const after = await stat(streamPath);
    expect(after.ino).toBe(before.ino);
    expect(after.nlink).toBe(1);
    expect(after.mode & 0o777).toBe(0o600);
    expect((await lease.readStream()).entries.map(({seq}: any) => seq)).toEqual([1,2]);
    await expect(lease.release()).resolves.toEqual({ lastReadableSeq: 2, lastDurableSeq: 2, incomplete: false });
  });

  it('detects canonical stream replacement at the next checkpoint', async () => {
    const { sessionsDir } = await fixtureDir();
    const streamPath = boundedStreamPath(sessionsDir);
    const displacedPath = `${streamPath}.displaced`;
    const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
    await lease.append({ type: 'held-inode' });
    const bytes = await readFile(streamPath);

    await rename(streamPath, displacedPath);
    await writeFile(streamPath, bytes, { mode: 0o600 });
    await chmod(streamPath, 0o600);

    await expect(lease.release()).resolves.toEqual({
      lastReadableSeq: 1,
      lastDurableSeq: 0,
      incomplete: true,
    });
    expect(await readFile(streamPath)).toEqual(bytes);
  });

  it('serializes overlapping appends and makes release an admission barrier', async () => {
    const { sessionsDir } = await fixtureDir();
    const streamPath = boundedStreamPath(sessionsDir);
    const entered = deferred();
    const unblock = deferred();
    const observed = observedReplayMutationFs(sessionsDir, streamPath, {
      async beforeReplayWrite({ call }) {
        if (call !== 1) return;
        entered.resolve();
        await unblock.promise;
      },
    });
    const lease = await fixedStore(sessionsDir, tokenO, {
      fsOps: observed.fsOps,
    }).acquire(sessionId);

    let secondSettled = false;
    let releaseSettled = false;
    const first = lease.append({ type: 'first' });
    await entered.promise;
    const second = lease.append({ type: 'second' }).finally(() => {
      secondSettled = true;
    });
    const releasing = lease.release().finally(() => {
      releaseSettled = true;
    });
    await expect(lease.append({ type: 'after-release' })).rejects.toThrow();
    await Promise.resolve();
    expect(secondSettled).toBe(false);
    expect(releaseSettled).toBe(false);
    expect(lease.streamStatus()).toEqual({
      lastReadableSeq: 0,
      lastDurableSeq: 0,
      incomplete: false,
    });

    unblock.resolve();
    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    await expect(releasing).resolves.toEqual({
      lastReadableSeq: 2,
      lastDurableSeq: 2,
      incomplete: false,
    });
    expect(
      (await fixedStore(sessionsDir, tokenN).readStream(sessionId)).entries,
    ).toEqual([
      replayEnvelope(1, { type: 'first' }),
      replayEnvelope(2, { type: 'second' }),
    ]);
  });

  it('drains admitted work after a held pre-byte append failure', async () => {
    const { sessionsDir } = await fixtureDir();
    const streamPath = boundedStreamPath(sessionsDir);
    const entered = deferred();
    const fail = deferred();
    const observed = observedReplayMutationFs(sessionsDir, streamPath, {
      async beforeReplayWrite({ call }) {
        if (call !== 1) return;
        entered.resolve();
        await fail.promise;
        throw new Error('synthetic pre-byte replay failure');
      },
    });
    const lease = await fixedStore(sessionsDir, tokenO, {
      fsOps: observed.fsOps,
    }).acquire(sessionId);
    const first = lease.append({ type: 'fails' });
    await entered.promise;
    let successorSettled = false;
    let releaseSettled = false;
    const successor = lease.append({ type: 'queued' }).finally(() => {
      successorSettled = true;
    });
    const releasing = lease.release().finally(() => {
      releaseSettled = true;
    });
    await Promise.resolve();
    expect(successorSettled).toBe(false);
    expect(releaseSettled).toBe(false);

    fail.resolve();
    await expect(first).rejects.toThrow(/pre-byte replay failure/);
    await expect(successor).resolves.toBeUndefined();
    await expect(releasing).resolves.toEqual({
      lastReadableSeq: 0,
      lastDurableSeq: 0,
      incomplete: true,
    });
    expect(await fixedStore(sessionsDir, tokenN).readStream(sessionId)).toEqual({
      entries: [],
      lastReadableSeq: 0,
    });
    expect(observed.counts().replayWrites).toBe(1);
    expect(observed.counts().replaySyncs).toBe(0);
  });

  it('classifies raw arguments before sanitization and leaves retry eligible', async () => {
    const cases: readonly [string, unknown, unknown?][] = [
      ['null', null],
      ['number', 7],
      ['string', 'record'],
      ['callable', () => undefined],
      ['array', [{ type: 'array-entry' }]],
      ['empty role', { type: 'record' }, ''],
      ['non-string role', { type: 'record' }, 7],
    ];
    for (const [name, value, role] of cases) {
      const { sessionsDir } = await fixtureDir();
      const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
      const before = lease.streamStatus();
      await expect((lease.append as any)(value, role), name).rejects.toThrow();
      expect(lease.streamStatus(), name).toEqual(before);
      expect(await fixedStore(sessionsDir, tokenN).readStream(sessionId), name)
        .toEqual({ entries: [], lastReadableSeq: 0 });
      await expect(lease.append({ type: `corrected-${name}` }), name).resolves
        .toBeUndefined();
      expect(
        (await lease.readStream()).entries.map(({ seq }: any) => seq),
        name,
      ).toEqual([1]);
      await lease.release();
    }
  });

  it('latches sanitizer failures only for the live lease', async () => {
    const cyclic: Record<string, unknown> = { type: 'cyclic' };
    cyclic.self = cyclic;
    for (const [name, value] of [
      ['date', new Date('2026-08-11T21:00:00.000Z')],
      ['cycle', cyclic],
      ['nested callable', { type: 'callable', nested: () => undefined }],
      ['throw undefined', new Proxy({ type: 'invalid-enumeration' }, { ownKeys() { throw undefined; } })],
    ] as const) {
      const { sessionsDir } = await fixtureDir();
      const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
      if (name === 'throw undefined') await expect(lease.append(value), name).rejects.toBeUndefined();
      else await expect(lease.append(value), name).rejects.toThrow();
      expect(lease.streamStatus(), name).toEqual({
        lastReadableSeq: 0,
        lastDurableSeq: 0,
        incomplete: true,
      });
      await expect(lease.append({ type: 'suppressed' }), name).resolves
        .toBeUndefined();
      expect(await fixedStore(sessionsDir, tokenN).readStream(sessionId), name)
        .toEqual({ entries: [], lastReadableSeq: 0 });
      await expect(lease.release(), name).resolves.toEqual({
        lastReadableSeq: 0,
        lastDurableSeq: 0,
        incomplete: true,
      });

      const successor = await fixedStore(
        sessionsDir,
        tokenN,
      ).acquire(sessionId);
      expect(successor.streamStatus(), name).toEqual({
        lastReadableSeq: 0,
        lastDurableSeq: 0,
        incomplete: false,
      });
      await successor.append({ type: `successor-${name}` });
      await successor.release();
      expect(
        (await fixedStore(sessionsDir, tokenR).readStream(sessionId)).entries,
        name,
      ).toEqual([replayEnvelope(1, { type: `successor-${name}` })]);
    }
  });

  it('isolates segment-name, post-write, checkpoint, and release failures', async () => {
    // A new segment's name is synced before its first line is acknowledged.
    const publication = await fixtureDir();
    const publicationPath = boundedStreamPath(publication.sessionsDir);
    let failPublication = false;
    const publicationFs = observedReplayMutationFs(
      publication.sessionsDir,
      publicationPath,
      {
        async beforeSessionsSync() {
          if (failPublication) {
            failPublication = false;
            throw new Error('synthetic segment name sync failure');
          }
        },
      },
    );
    const publicationLease = await fixedStore(
      publication.sessionsDir,
      tokenO,
      { fsOps: publicationFs.fsOps },
    ).acquire(sessionId);
    failPublication = true;
    await expect(publicationLease.append({ type: 'published' })).rejects
      .toThrow(/segment name sync failure/);
    expect(publicationLease.streamStatus()).toEqual({
      lastReadableSeq: 1,
      lastDurableSeq: 0,
      incomplete: true,
    });
    await publicationLease.append({ type: 'suppressed' });
    expect((await publicationLease.readStream()).entries).toEqual([
      replayEnvelope(1, { type: 'published' }),
    ]);
    await expect(publicationLease.release()).resolves.toEqual({
      lastReadableSeq: 1,
      lastDurableSeq: 0,
      incomplete: true,
    });

    // A line written before its sync failed stays visible, never rolled back.
    const visible = await fixtureDir();
    const visiblePath = boundedStreamPath(visible.sessionsDir);
    let failAfterWrite = false;
    const visibleFs = observedReplayMutationFs(
      visible.sessionsDir,
      visiblePath,
      {
        afterReplayWrite() {
          if (failAfterWrite) {
            throw new Error('synthetic post-write replay failure');
          }
        },
      },
    );
    const visibleLease = await fixedStore(visible.sessionsDir, tokenO, {
      fsOps: visibleFs.fsOps,
    }).acquire(sessionId);
    failAfterWrite = true;
    await expect(visibleLease.append({ type: 'complete-but-failed' })).rejects
      .toThrow(/post-write replay failure/);
    expect(visibleLease.streamStatus()).toEqual({
      lastReadableSeq: 1,
      lastDurableSeq: 0,
      incomplete: true,
    });
    expect(
      await fixedStore(visible.sessionsDir, tokenN).readStream(sessionId),
    ).toEqual({
      entries: [replayEnvelope(1, { type: 'complete-but-failed' })],
      lastReadableSeq: 1,
    });
    await visibleLease.release();

    // A checkpoint that cannot prove its open segment latches replay while
    // progress and settlement still publish the last proven prefix.
    const checkpoint = await fixtureDir();
    const checkpointPath = boundedStreamPath(checkpoint.sessionsDir);
    let failCheckpoint = false;
    const checkpointFs = observedReplayMutationFs(
      checkpoint.sessionsDir,
      checkpointPath,
      {
        beforeReplayStat() {
          if (failCheckpoint) {
            failCheckpoint = false;
            throw new Error('synthetic replay checkpoint failure');
          }
        },
      },
    );
    const checkpointLease = await fixedStore(checkpoint.sessionsDir, tokenO, {
      fsOps: checkpointFs.fsOps,
    }).acquire(sessionId);
    const execution = executionProjection();
    await checkpointLease.initializeSettledWithPredecessor(
      freshBoundary(execution),
    );
    await checkpointLease.beginTurn({
      input: 'fail replay checkpoint only',
      attemptId: attempt1,
      attemptedExecutionProjection: execution,
    });
    await checkpointLease.append({ type: 'checkpointed' });
    failCheckpoint = true;
    await expect(checkpointLease.recordProgress({ snapshot: null })).resolves.toBeUndefined();
    await expect(
      checkpointLease.settle({
        attemptId: attempt1,
        snapshot: shellSnapshot(execution, 1),
      }),
    ).resolves.toMatchObject({ state: 'settled' });
    expect(checkpointLease.streamStatus()).toEqual({
      lastReadableSeq: 2,
      lastDurableSeq: 1,
      incomplete: true,
    });
    const checkpointSyncs = checkpointFs.counts().replaySyncs;
    await checkpointLease.append({ type: 'suppressed' });
    await expect(checkpointLease.release()).resolves.toEqual({
      lastReadableSeq: 2,
      lastDurableSeq: 1,
      incomplete: true,
    });
    expect(checkpointFs.counts().replaySyncs).toBe(checkpointSyncs);
    expect((await fixedStore(checkpoint.sessionsDir, tokenN).readManifest(sessionId)).replay).toMatchObject({ seq: 1, incomplete: true });

    const release = await fixtureDir();
    const releasePath = boundedStreamPath(release.sessionsDir);
    let failRelease = false;
    const releaseFs = observedReplayMutationFs(
      release.sessionsDir,
      releasePath,
      {
        beforeReplayStat() {
          if (failRelease) {
            failRelease = false;
            throw new Error('synthetic replay release checkpoint failure');
          }
        },
      },
    );
    const releaseLease = await fixedStore(release.sessionsDir, tokenO, {
      fsOps: releaseFs.fsOps,
    }).acquire(sessionId);
    await releaseLease.append({ type: 'release-checkpoint' });
    failRelease = true;
    await expect(releaseLease.release()).resolves.toEqual({
      lastReadableSeq: 1,
      lastDurableSeq: 0,
      incomplete: true,
    });

  });

  it('refuses replay mutation without exact canonical ownership', async () => {
    const { sessionsDir } = await fixtureDir();
    const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
    const ownerPath = join(
      sessionsDir,
      `.${sessionId}.lock`,
      'owner.json',
    );
    const ownerBytes = await readFile(ownerPath, 'utf8');
    const owner = JSON.parse(ownerBytes);
    await writeFile(
      ownerPath,
      `${JSON.stringify({ ...owner, ownerToken: tokenN })}\n`,
      'utf8',
    );
    await expect(lease.append({ type: 'not-owner' })).rejects.toThrow(
      /different token|ownership/,
    );
    expect(lease.streamStatus()).toEqual({
      lastReadableSeq: 0,
      lastDurableSeq: 0,
      incomplete: false,
    });
    expect(await fixedStore(sessionsDir, tokenR).readStream(sessionId)).toEqual({
      entries: [],
      lastReadableSeq: 0,
    });
    await writeFile(ownerPath, ownerBytes, 'utf8');

    let changedDuringSanitization = false;
    const record = new Proxy(
      { type: 'owner-changes-during-sanitization' },
      {
        getPrototypeOf(target) {
          if (!changedDuringSanitization) {
            changedDuringSanitization = true;
            writeFileSync(
              ownerPath,
              `${JSON.stringify({ ...owner, ownerToken: tokenN })}\n`,
              'utf8',
            );
          }
          return Reflect.getPrototypeOf(target);
        },
      },
    );
    await expect(lease.append(record)).rejects.toThrow(
      /different token|ownership/,
    );
    expect(changedDuringSanitization).toBe(true);
    expect(lease.streamStatus()).toEqual({
      lastReadableSeq: 0,
      lastDurableSeq: 0,
      incomplete: false,
    });
    expect(await fixedStore(sessionsDir, tokenR).readStream(sessionId)).toEqual({
      entries: [],
      lastReadableSeq: 0,
    });
    await writeFile(ownerPath, ownerBytes, 'utf8');
    await lease.release();

  });
});

describe('writer-verified checkpoints (SP-9, SP-14)', () => {

  const rootPathOf = (sessionsDir: string) => join(sessionsDir, `${sessionId}.replay.json`);
  const replayDirOf = (sessionsDir: string) => join(sessionsDir, `${sessionId}.replay`);
  const recordPathOf = (sessionsDir: string) => join(sessionsDir, `${sessionId}.json`);
  const digestThrough = (bytes: Buffer, seq: number) => {
    let end = 0;
    for (let line = 0; line < seq; line++) end = bytes.indexOf(10, end) + 1;
    return createHash('sha256').update(bytes.subarray(0, end)).digest('hex');
  };

  it('publishes the replay boundary and context a complete read derives across context changes, assets and a latch (SP-14)', async () => {
    const { sessionsDir } = await fixtureDir();
    let failRootPublication = false;
    const lease = await fixedStore(sessionsDir, tokenO, {
      fsOps: {
        async open(path: string, flags: any, mode?: number) {
          const handle = await nodeFs.open(path, flags, mode);
          if (!String(path).startsWith(replayDirOf(sessionsDir))) return handle;
          return new Proxy(handle, { get(target, key) {
            if (key === 'write' && failRootPublication) {
              return async () => { failRootPublication = false; throw Object.assign(new Error('injected replay append failure'), { code: 'EIO' }); };
            }
            const value = Reflect.get(target, key, target);
            return typeof value === 'function' ? value.bind(target) : value;
          } });
        },
      },
    }).acquire(sessionId);
    const first = executionProjection();
    const second = executionProjection({ playerModel: 'second-model' });
    // An independent store reads and verifies the complete chain.
    const expectDerived = async (configuration: unknown, incomplete = false) => {
      const reader = fixedStore(sessionsDir, tokenN);
      const manifest = await reader.readManifest(sessionId);
      const history = await reader.readHistory(sessionId);
      const bytes = await readFixtureReplay(rootPathOf(sessionsDir));
      const seq = lease.streamStatus().lastDurableSeq;
      const applicable = history.entries.filter(({ seq: entrySeq, record }: any) =>
        entrySeq <= seq && record.type === 'session_context' && isDeepStrictEqual(record.configuration, configuration)).at(-1);
      expect(manifest.replay).toEqual({ seq, sha256: digestThrough(bytes, seq), incomplete });
      expect(manifest.contextSeq).toBe(applicable.seq);
      return manifest;
    };

    await lease.initializeSettledWithPredecessor(freshBoundary(first));
    const firstContextSeq = (await expectDerived(first)).contextSeq;
    await lease.append({ type: 'player_event', timestamp: 1 }, 'coder');
    await lease.beginTurn({ input: 'second configuration', attemptId: attempt1, attemptedExecutionProjection: second });
    const secondContextSeq = (await expectDerived(second)).contextSeq;
    expect(secondContextSeq).toBeGreaterThan(firstContextSeq);
    await lease.append({ type: 'player_event', timestamp: 2 }, 'coder');
    await lease.recordProgress({ snapshot: null });
    await expectDerived(second);
    const readable = lease.streamStatus().lastReadableSeq;
    expect(await lease.recordContext(contextFromRecovery(await lease.read()))).toBe(secondContextSeq);
    expect(lease.streamStatus().lastReadableSeq).toBe(readable);
    await lease.settle({ attemptId: attempt1, snapshot: shellSnapshot(second, 1) });
    await expectDerived(second);
    await lease.beginTurn({ input: 'first configuration again', attemptId: attempt2, attemptedExecutionProjection: first });
    expect((await expectDerived(first)).contextSeq).toBe(firstContextSeq);
    const asset = await lease.importAsset({ bytes: Buffer.from('progress evidence'), mimeType: 'text/plain' });
    await lease.append({ type: 'player_event', timestamp: 3 }, 'coder');
    await lease.recordProgress({ snapshot: null });
    expect((await expectDerived(first)).assets.entries.map(({ assetId }: any) => assetId)).toEqual([asset.assetId]);
    await lease.append({ type: 'player_event', timestamp: 4 }, 'coder');
    failRootPublication = true;
    await expect(lease.append({ type: 'player_event', timestamp: 5 }, 'coder')).rejects.toThrow(/injected/);
    const latched = lease.streamStatus();
    expect(latched).toMatchObject({ incomplete: true });
    expect(latched.lastReadableSeq).toBeGreaterThan(latched.lastDurableSeq);
    await lease.recordProgress({ snapshot: null });
    await expectDerived(first, true);
    await lease.release();
  });

  it('keeps the digest of the written bytes when a segment is corrupted during the lease, and the next open refuses (SP-9)', async () => {
    const { sessionsDir } = await fixtureDir();
    const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
    const execution = executionProjection();
    await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    await lease.beginTurn({ input: 'corrupted during the lease', attemptId: attempt1, attemptedExecutionProjection: execution });
    for (let timestamp = 1; timestamp <= 3; timestamp++) await lease.append({ type: 'player_event', timestamp }, 'coder');
    const written = await readFixtureReplay(rootPathOf(sessionsDir));
    const corruptedPath = join(replayDirOf(sessionsDir), (await readdir(replayDirOf(sessionsDir))).sort()[0]);
    const original = await readFile(corruptedPath);
    const corrupted = Buffer.from(original);
    corrupted[corrupted.length - 3] ^= 1;
    await writeFile(corruptedPath, corrupted);

    await lease.recordProgress({ snapshot: null });
    const seq = lease.streamStatus().lastDurableSeq;
    expect((await fixedStore(sessionsDir, tokenN).readManifest(sessionId)).replay).toEqual({
      seq, sha256: digestThrough(written, seq), incomplete: false,
    });
    await lease.release();
    expect((await fixedStore(sessionsDir, tokenR).validate(sessionId)).integrityValid).toBe(false);

    await writeFile(corruptedPath, original);
    expect(await fixedStore(sessionsDir, tokenThird).validate(sessionId)).toMatchObject({ integrityValid: true, resumable: true });
  });
});

describe('exclusive Captain session leases (PBCLI-23/24)', () => {
  it('fails closed for live, foreign, and permission-unknown owners and reclaims only ESRCH', async () => {
    const { sessionsDir } = await fixtureDir();
    const ownerStore = fixedStore(sessionsDir, tokenO, {
      hostname: 'shared-host',
      pid: 111,
    });
    await ownerStore.acquire(sessionId);
    const ownerPath = join(
      sessionsDir,
      `.${sessionId}.lock`,
      'owner.json',
    );
    const ancientOwner = JSON.parse(await readFile(ownerPath, 'utf8'));
    await writeFile(
      ownerPath,
      `${JSON.stringify({
        ...ancientOwner,
        acquiredAt: '2000-01-01T00:00:00.000Z',
      })}\n`,
      'utf8',
    );

    await expect(
      fixedStore(sessionsDir, tokenN, {
        hostname: 'shared-host',
        pid: 222,
        probeProcess: async () => {},
      }).acquire(sessionId),
    ).rejects.toThrow(/active in process 111/);
    await expect(
      fixedStore(sessionsDir, tokenN, {
        hostname: 'other-host',
        pid: 222,
      }).acquire(sessionId),
    ).rejects.toThrow(/foreign host/);
    await expect(
      fixedStore(sessionsDir, tokenN, {
        hostname: 'shared-host',
        pid: 222,
        probeProcess: async () => {
          throw processError('EPERM');
        },
      }).acquire(sessionId),
    ).rejects.toThrow(/cannot be ruled dead/);

    const successor = await fixedStore(sessionsDir, tokenN, {
      hostname: 'shared-host',
      pid: 222,
      probeProcess: async () => {
        throw processError('ESRCH');
      },
    }).acquire(sessionId);
    await successor.assertOwner();
    expect(await readdir(sessionsDir)).toContain(
      `.${sessionId}.lock.retired.${tokenO}`,
    );
    await successor.release();
  });

  it('rejects malformed canonical leases before probing and cleans its own stage', async () => {
    const cases = [
      {
        name: 'missing owner',
        expected: /incomplete or malformed/,
        mutate: async (_root: string, _lock: string, ownerPath: string) => {
          await rm(ownerPath);
        },
      },
      {
        name: 'extra entry',
        expected: /incomplete or malformed/,
        mutate: async (_root: string, lock: string) => {
          await writeFile(join(lock, 'extra'), 'unexpected\n', { mode: 0o600 });
        },
      },
      {
        name: 'invalid owner JSON',
        expected: /not valid JSON/,
        mutate: async (_root: string, _lock: string, ownerPath: string) => {
          await writeFile(ownerPath, '{invalid\n', 'utf8');
        },
      },
      {
        name: 'non-private owner',
        expected: /0600/,
        mutate: async (_root: string, _lock: string, ownerPath: string) => {
          await chmod(ownerPath, 0o644);
        },
      },
      {
        name: 'symlink owner',
        expected: /real regular file/,
        mutate: async (root: string, _lock: string, ownerPath: string) => {
          const target = join(root, 'owner-target');
          await writeFile(target, `${JSON.stringify(leaseOwner())}\n`, {
            mode: 0o600,
          });
          await rm(ownerPath);
          await symlink(target, ownerPath);
        },
      },
      {
        name: 'non-private lock',
        expected: /private real directory/,
        mutate: async (_root: string, lock: string) => {
          await chmod(lock, 0o755);
        },
      },
    ] as const;

    for (const row of cases) {
      const { root, sessionsDir } = await fixtureDir();
      await mkdir(sessionsDir, { mode: 0o700 });
      const lock = join(sessionsDir, `.${sessionId}.lock`);
      await mkdir(lock, { mode: 0o700 });
      const ownerPath = join(lock, 'owner.json');
      await writeFile(ownerPath, `${JSON.stringify(leaseOwner())}\n`, {
        mode: 0o600,
      });
      await row.mutate(root, lock, ownerPath);
      let probes = 0;
      await expect(
        fixedStore(sessionsDir, tokenN, {
          probeProcess: async () => {
            probes += 1;
          },
        }).acquire(sessionId),
        row.name,
      ).rejects.toThrow(row.expected);
      expect(probes, row.name).toBe(0);
      expect(await readdir(sessionsDir), row.name).toContain(
        `.${sessionId}.lock`,
      );
      expect(
        (await readdir(sessionsDir)).some((name) => name.includes('.stage.')),
        row.name,
      ).toBe(false);
    }
  });

  it('cleans lease stages when owner creation or either stage sync fails', async () => {
    for (const boundary of [
      'owner-open',
      'owner-sync',
      'stage-directory-sync',
    ] as const) {
      const { sessionsDir } = await fixtureDir();
      const store = fixedStore(sessionsDir, tokenO, {
        fsOps: {
          async open(path: string, flags: string | number, mode?: number) {
            const isStageOwner =
              path.includes('.lock.stage.') && path.endsWith('/owner.json');
            const isStageDirectory =
              path.includes('.lock.stage.') && flags === 'r';
            if (boundary === 'owner-open' && isStageOwner && flags === 'wx') {
              throw new Error('synthetic lease owner open failure');
            }
            const handle = await open(path, flags as any, mode);
            if (boundary === 'owner-sync' && isStageOwner && flags === 'wx') {
              return {
                chmod: (value: number) => handle.chmod(value),
                stat: () => handle.stat(),
                writeFile: (value: string, encoding: BufferEncoding) =>
                  handle.writeFile(value, encoding),
                async sync() {
                  throw new Error('synthetic lease owner sync failure');
                },
                close: () => handle.close(),
              };
            }
            if (boundary === 'stage-directory-sync' && isStageDirectory) {
              return {
                async sync() {
                  throw new Error('synthetic lease directory sync failure');
                },
                close: () => handle.close(),
              };
            }
            return handle;
          },
        },
      });
      await expect(store.acquire(sessionId)).rejects.toThrow(
        new RegExp(`synthetic lease .* ${boundary.endsWith('sync') ? 'sync' : 'open'} failure`),
      );
      expect(await readdir(sessionsDir)).toEqual([]);
    }
  });

  it('rejects unsafe canonical locks, malformed retired guards, and token reuse', async () => {
    const first = await fixtureDir();
    await mkdir(first.sessionsDir, { mode: 0o700 });
    const target = join(first.root, 'target-lock');
    await mkdir(target, { mode: 0o700 });
    await symlink(target, join(first.sessionsDir, `.${sessionId}.lock`));
    await expect(
      fixedStore(first.sessionsDir, tokenO).acquire(sessionId),
    ).rejects.toThrow(/private real directory/);

    const second = await fixtureDir();
    await mkdir(second.sessionsDir, { mode: 0o700 });
    await mkdir(
      join(second.sessionsDir, `.${sessionId}.lock.retired.not-a-uuid`),
      { mode: 0o700 },
    );
    await expect(
      fixedStore(second.sessionsDir, tokenO).acquire(sessionId),
    ).rejects.toThrow(/retired lease token.*UUID|must be a UUID/);

    const third = await fixtureDir();
    const store = fixedStore(third.sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    await lease.release();
    await expect(
      fixedStore(third.sessionsDir, tokenO).acquire(sessionId),
    ).rejects.toThrow(/already retired/);

    const tombstone = join(
      third.sessionsDir,
      `.${sessionId}.lock.retired.${tokenO}`,
    );
    const retiredOwnerPath = join(tombstone, 'owner.json');
    const retiredOwner = JSON.parse(await readFile(retiredOwnerPath, 'utf8'));
    await writeFile(
      retiredOwnerPath,
      `${JSON.stringify({ ...retiredOwner, ownerToken: tokenN })}\n`,
      'utf8',
    );
    await expect(
      fixedStore(third.sessionsDir, tokenThird).acquire(sessionId),
    ).rejects.toThrow(/retired lease owner token is mismatched/);
    await chmod(tombstone, 0o755);
    await expect(
      fixedStore(third.sessionsDir, tokenN).acquire(sessionId),
    ).rejects.toThrow(/private real directory/);
  });

  it('retires its own canonical lease when failure follows publication', async () => {
    const { sessionsDir } = await fixtureDir();
    await mkdir(sessionsDir, { mode: 0o700 });
    let sessionSyncs = 0;
    const failing = fixedStore(sessionsDir, tokenO, {
      fsOps: {
        async open(path: string, flags: string | number, mode?: number) {
          if (path === sessionsDir && flags === 'r') {
            const handle = await open(path, flags as any, mode);
            return {
              async sync() {
                sessionSyncs += 1;
                if (sessionSyncs === 1) {
                  throw new Error('synthetic post-publication sync failure');
                }
                await handle.sync();
              },
              close: () => handle.close(),
            };
          }
          return open(path, flags as any, mode);
        },
      },
    });
    await expect(failing.acquire(sessionId)).rejects.toThrow(
      /post-publication sync failure/,
    );
    const names = await readdir(sessionsDir);
    expect(names).not.toContain(`.${sessionId}.lock`);
    expect(names).toContain(`.${sessionId}.lock.retired.${tokenO}`);

    const successor = await fixedStore(sessionsDir, tokenN).acquire(sessionId);
    await successor.assertOwner();
    await successor.release();
  });

  it('keeps old-token retirement occupied against a delayed second reclaimer', async () => {
    const { sessionsDir } = await fixtureDir();
    await fixedStore(sessionsDir, tokenO, {
      hostname: 'shared-host',
      pid: 111,
    }).acquire(sessionId);

    let announcePaused!: () => void;
    const paused = new Promise<void>((resolve) => {
      announcePaused = resolve;
    });
    let resumeRename!: () => void;
    const resume = new Promise<void>((resolve) => {
      resumeRename = resolve;
    });
    const canonical = join(sessionsDir, `.${sessionId}.lock`);
    const retiredO = join(
      sessionsDir,
      `.${sessionId}.lock.retired.${tokenO}`,
    );
    let held = false;
    const delayedStore = fixedStore(sessionsDir, tokenR, {
      hostname: 'shared-host',
      pid: 333,
      probeProcess: async () => {
        throw processError('ESRCH');
      },
      fsOps: {
        async rename(from: string, to: string) {
          if (!held && from === canonical && to === retiredO) {
            held = true;
            announcePaused();
            await resume;
          }
          return rename(from, to);
        },
      },
    });
    const delayed = delayedStore.acquire(sessionId);
    await paused;

    const successor = await fixedStore(sessionsDir, tokenN, {
      hostname: 'shared-host',
      pid: 222,
      probeProcess: async () => {
        throw processError('ESRCH');
      },
    }).acquire(sessionId);
    resumeRename();
    await expect(delayed).rejects.toThrow(/changed before retirement|occupied/);
    await successor.assertOwner();
    expect(await readdir(sessionsDir)).toContain(
      `.${sessionId}.lock.retired.${tokenO}`,
    );

    await expect(
      fixedStore(sessionsDir, tokenThird, {
        hostname: 'shared-host',
        pid: 444,
        probeProcess: async () => {},
      }).acquire(sessionId),
    ).rejects.toThrow(/active in process 222/);
    await successor.release();
  });
});

describe('player exchanges in the progress journal (recovery-18, call-continuation-16)', () => {
  const operationId = '70000000-0000-4000-8000-0000000000e1';
  const step = (id: string, ordinal: number, allowance: boolean) => ({
    id, kind: 'player', stateId: 'implement', runtimeSessionId: frameRuntimeId, playbookId: 'code',
    exchange: { operationId, ordinal, allowance },
  });
  const first = step('60000000-0000-4000-8000-0000000000e1', 1, false);
  const second = step('60000000-0000-4000-8000-0000000000e2', 2, true);

  it('keeps each exchange with its settlement and the accepted result, and refuses a malformed one', async () => {
    const { sessionsDir } = await fixtureDir();
    const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
    const execution = executionProjection();
    await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    await lease.beginTurn({ input: 'exchanges', attemptId: attempt1, attemptedExecutionProjection: execution });
    await lease.recordProgress({ snapshot: null, step: first });
    const notYet = { ...first, result: { exchange: 'not-yet', account: 'The edits are not committed.' } };
    await lease.recordProgress({ step: notYet });
    await lease.recordProgress({ snapshot: null, step: second });
    const accepted = { ...second, result: { guard: 'done' } };
    await lease.recordProgress({ step: accepted });
    const saved = await lease.read();
    expect(saved.uncertain.progress.steps).toEqual([notYet, accepted]);
    // A second reader sees the same durable journal.
    await lease.release();
    expect((await fixedStore(sessionsDir, tokenN).read(sessionId)).uncertain.progress.steps).toEqual([notYet, accepted]);

    const next = await fixedStore(sessionsDir, tokenR).acquire(sessionId);
    const freshId = '60000000-0000-4000-8000-0000000000e3';
    const { exchange: _exchange, ...withoutExchange } = second;
    for (const [invalid, reason] of [
      [{ snapshot: null, step: { ...step(freshId, 3, true), kind: 'captain' } }, /Only a player step records an exchange/],
      [{ snapshot: null, step: { ...step(freshId, 3, true), exchange: { operationId, ordinal: 3 } } }, /Player exchange/],
      [{ snapshot: null, step: { ...step(freshId, 3, true), exchange: { operationId, ordinal: 3, allowance: true, extra: 1 } } }, /Player exchange/],
      [{ snapshot: null, step: { ...step(freshId, 3, true), exchange: { operationId: 'not-a-uuid', ordinal: 3, allowance: true } } }, /operation/],
      [{ snapshot: null, step: step(freshId, 0, true) }, /positive integer/],
      [{ snapshot: null, step: step(freshId, 3.5, true) }, /positive integer/],
      [{ snapshot: null, step: { ...step(freshId, 3, true), exchange: { operationId, ordinal: 3, allowance: 'yes' } } }, /boolean/],
      // The exchange's place rises within its call.
      [{ snapshot: null, step: step(freshId, 2, false) }, /rise/],
      [{ step: { ...second, result: { guard: 'other' } } }, /cannot be replaced/],
      [{ step: { ...withoutExchange, result: { guard: 'done' } } }, /cannot be replaced/],
    ] as const) {
      await expect(next.recordProgress(invalid as any)).rejects.toThrow(reason);
    }
    const third = step(freshId, 3, true);
    await next.recordProgress({ snapshot: null, step: third });
    for (const result of [
      { exchange: 'unknown' },
      { exchange: 'not-yet', account: '   ' },
      { exchange: 'empty', extra: true },
      'not-yet',
    ]) {
      await expect(next.recordProgress({ step: { ...third, result } as any })).rejects.toThrow(/exchange/i);
    }
    expect((await next.read()).uncertain.progress.steps).toEqual([notYet, accepted, third]);
    await next.release();
  });
});

describe('an investigation in the progress journal (recovery-18, troubleshooting-9)', () => {
  const start = {
    id: '60000000-0000-4000-8000-0000000000f1', kind: 'investigation', stateId: 'failed',
    runtimeSessionId: frameRuntimeId, playbookId: 'code',
  };

  it('keeps its start and its diagnosis or failure, and refuses any other result', async () => {
    const { sessionsDir } = await fixtureDir();
    const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
    const execution = executionProjection();
    await lease.initializeSettledWithPredecessor(freshBoundary(execution));
    await lease.beginTurn({ input: 'why did it stop?', attemptId: attempt1, attemptedExecutionProjection: execution });
    await lease.recordProgress({ snapshot: null, step: start });
    expect((await lease.read()).uncertain.progress.steps).toEqual([start]);
    for (const [result, reason] of [
      [{ diagnosis: 'one', failure: 'two' }, /diagnosis or its failure/],
      [{}, /diagnosis or its failure/],
      [{ diagnosis: '   ' }, /diagnosis/i],
      [{ failure: '' }, /failure/i],
      [{ summary: 'not an investigation result' }, /Investigation result/],
      ['a diagnosis', /Investigation result/],
    ] as const) {
      await expect(lease.recordProgress({ step: { ...start, result } as any })).rejects.toThrow(reason);
    }
    const second = { ...start, id: '60000000-0000-4000-8000-0000000000f2' };
    await expect(lease.recordProgress({ snapshot: null, step: { ...second, exchange: { operationId: '70000000-0000-4000-8000-0000000000f1', ordinal: 1, allowance: false } } as any })).rejects.toThrow(/exchange/);
    const diagnosed = { ...start, result: { diagnosis: 'The lint tool is missing.' } };
    await lease.recordProgress({ step: diagnosed });
    await lease.recordProgress({ snapshot: null, step: second });
    const failed = { ...second, result: { failure: 'the investigation returned no diagnosis' } };
    await lease.recordProgress({ step: failed });
    await lease.release();
    // Another reader sees the same durable journal.
    expect((await fixedStore(sessionsDir, tokenN).read(sessionId)).uncertain.progress.steps).toEqual([diagnosed, failed]);
  });
});

describe('checkpoint-bound job hints (DR-119)', () => {
  it.each([
    { kind: 'needsSeeding' },
    { kind: 'pinned', token: 'unacknowledged' },
    { kind: 'needsCatchUp', resume: 'unacknowledged', afterJournalSeq: 1 },
  ])('drops an acknowledged Captain token incompatible with $kind settlement', async (conversation) => {
    const { sessionsDir } = await fixtureDir();
    const { execution, hints } = await jobHintFixture(sessionsDir);
    const lease = await fixedStore(sessionsDir, tokenO).acquire(sessionId);
    const { snapshot } = await hintedLeaseRecord(lease);
    await lease.beginTurn({ input: 'try again', attemptId: attempt1, attemptedExecutionProjection: execution });
    await lease.clearHint('captain');
    lease.acknowledgeHint('captain', 'rejected-reply');
    snapshot.captain.conversation = conversation;
    snapshot.sequences.turn = 2;
    snapshot.sequences.journal = 2;
    snapshot.journal.push({ seq: 2, turnId: 2, kind: 'boss', payload: 'try again' });
    await lease.settle({ attemptId: attempt1, snapshot });
    expect(await lease.readHints()).toEqual({ jobs: hints.jobs });
    await lease.beginTurn({ input: 'no Captain call', attemptId: attempt2, attemptedExecutionProjection: execution });
    await lease.settle({ attemptId: attempt2, snapshot });
    await lease.release();
    const reopened = await fixedStore(sessionsDir, tokenN).acquire(sessionId);
    expect(await reopened.readHints()).toEqual({ jobs: hints.jobs });
    expect((await hintedLeaseRecord(reopened)).snapshot.captain.conversation).toEqual({ kind: 'needsSeeding' });
    await reopened.release();
  });

  it('keeps failed hint publication unavailable through later captures and reopen', async () => {
    const { sessionsDir } = await fixtureDir();
    const { execution, hintPath } = await jobHintFixture(sessionsDir);
    let failHints = false;
    const store = fixedStore(sessionsDir, tokenO, { fsOps: {
      rename: async (from: string, to: string) => {
        if (failHints && to === hintPath) throw Object.assign(new Error('hint publication failed'), { code: 'EIO' });
        await rename(from, to);
      },
    } });
    const lease = await store.acquire(sessionId);
    const stale = await hintedLeaseRecord(lease);
    await lease.clearHint('dev.coder', frameRuntimeId);
    await lease.beginTurn({ input: 'acknowledged result', attemptId: attempt1, attemptedExecutionProjection: execution });
    lease.acknowledgeHint('dev.coder', 'new-acknowledged-secret', frameRuntimeId);
    failHints = true;
    await lease.settle({ attemptId: attempt1, snapshot: stale.snapshot });
    expect(await lease.readHints()).toEqual({ jobs: {} });
    failHints = false;
    await lease.beginTurn({ input: 'capture again', attemptId: attempt2, attemptedExecutionProjection: execution });
    await lease.settle({ attemptId: attempt2, snapshot: stale.snapshot, retentionUpdates: [
      { kind: 'retain', rootPlaybookId: 'code', generation: stale.retainedGenerations.code },
    ] });
    expect(await lease.readHints()).toEqual({ jobs: {} });
    await lease.release();
    const reopened = await fixedStore(sessionsDir, tokenN).acquire(sessionId);
    expect(await reopened.readHints()).toEqual({ jobs: {} });
    expect((await hintedLeaseRecord(reopened)).snapshot.playerSessions['dev.coder']).not.toHaveProperty('resumeToken');
    expect(JSON.stringify(await store.readManifest(sessionId))).not.toMatch(/secret|playerResumeTokens/);
    await reopened.release();
  });

  it('isolates jobs, projects the active root only, and consumes a live/retained pair before a crash', async () => {
    const { sessionsDir } = await fixtureDir();
    const { hintPath, hints } = await jobHintFixture(sessionsDir);
    const store = fixedStore(sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    const before = await readFile(hintPath);
    expect(await lease.readHints()).toEqual({ jobs: hints.jobs, captain: hints.captain });
    expect(await lease.readHints()).toEqual({ jobs: hints.jobs, captain: hints.captain });
    expect(await readFile(hintPath)).toEqual(before);
    const restored = await hintedLeaseRecord(lease);
    expect(restored.snapshot.playerSessions['dev.coder'].resumeToken).toBe('code-player-secret');
    expect(restored.snapshot.playerSessions['review.only'].resumeToken).toBe('returned-child-secret');
    expect(restored.snapshot.frames[0].runtime.roleResumeTokens).toEqual({ coder: 'code-player-secret' });
    expect(restored.retainedGenerations.code.playerResumeTokens).toEqual(hints.jobs[frameRuntimeId]);
    expect(restored.retainedGenerations.review.playerResumeTokens).toEqual(hints.jobs[reviewRootRuntimeId]);
    expect(restored.retainedGenerations.review.frames[0].runtime.roleResumeTokens).toEqual({});

    await lease.clearHint('dev.coder', frameRuntimeId);
    const disk = JSON.parse(await readFile(hintPath, 'utf8'));
    expect(disk.jobs[frameRuntimeId]).toEqual({ 'review.only': 'returned-child-secret' });
    expect(disk.jobs[reviewRootRuntimeId]).toEqual(hints.jobs[reviewRootRuntimeId]);
    expect(disk.captain).toEqual(hints.captain);
    const consumed = await hintedLeaseRecord(lease);
    expect(consumed.snapshot.playerSessions['dev.coder']).not.toHaveProperty('resumeToken');
    expect(consumed.retainedGenerations.code.playerResumeTokens).not.toHaveProperty('dev.coder');

    // No release or further checkpoint runs in the old process after the
    // provider call starts. A new lease must observe the synchronized removal.
    const successor = await fixedStore(sessionsDir, tokenN, {
      pid: 202,
      probeProcess: async () => { throw Object.assign(new Error('dead'), { code: 'ESRCH' }); },
    }).acquire(sessionId);
    expect((await successor.readHints()).jobs[frameRuntimeId]).toEqual({ 'review.only': 'returned-child-secret' });
    expect((await successor.readHints()).jobs[reviewRootRuntimeId]['dev.coder']).toBe('other-job-secret');
    await successor.clearHint('captain');
    expect(JSON.parse(await readFile(hintPath, 'utf8'))).not.toHaveProperty('captain');
    await successor.release();
  });

  it('does not resurrect consumed selections from capture, replacement, discard, or adoption', async () => {
    const { sessionsDir } = await fixtureDir();
    const { execution, hintPath, hints } = await jobHintFixture(sessionsDir);
    const store = fixedStore(sessionsDir, tokenO);
    const lease = await store.acquire(sessionId);
    const stale = await hintedLeaseRecord(lease);
    await lease.clearHint('dev.coder', frameRuntimeId);
    await lease.clearHint('review.only', reviewRootRuntimeId);
    await lease.beginTurn({ input: 'capture stale in-memory work', attemptId: attempt1, attemptedExecutionProjection: execution });
    await lease.settle({
      attemptId: attempt1, snapshot: stale.snapshot,
      retentionUpdates: [{ kind: 'retain', rootPlaybookId: 'code', generation: stale.retainedGenerations.code }],
    });
    expect((await lease.readHints()).jobs[frameRuntimeId]).toEqual({ 'review.only': 'returned-child-secret' });
    expect((await lease.readHints()).jobs[reviewRootRuntimeId]).toEqual({ 'dev.coder': 'other-job-secret' });
    await lease.beginTurn({ input: 'discard', attemptId: attempt2, attemptedExecutionProjection: execution });
    await lease.discard({ attemptId: attempt2 });
    expect((await lease.readHints()).jobs[frameRuntimeId]).not.toHaveProperty('dev.coder');

    // The shell reports a successful same-session adoption before it asks
    // the lease to move the proven selections to the adopted root UUID.
    const adoptedRoot = '80000000-0000-4000-8000-000000000005';
    const adopted: any = structuredClone(stale.retainedGenerations.review);
    adopted.frames[0].sessionId = adoptedRoot;
    adopted.frames[0].rootSessionId = adoptedRoot;
    lease.moveHints(reviewRootRuntimeId, adoptedRoot);
    const snapshot: any = structuredClone(stale.snapshot);
    snapshot.issuedSessionIds.push(adoptedRoot);
    snapshot.frames = adopted.frames;
    snapshot.playerSessions['dev.coder'].resumeToken = hints.jobs[reviewRootRuntimeId]['dev.coder'];
    snapshot.playerSessions['review.only'].resumeToken = 'review-player-secret';
    snapshot.frames[0].runtime.roleResumeTokens = { coder: 'review-player-secret' };
    await lease.beginTurn({ input: 'adopt review', attemptId: attempt3, attemptedExecutionProjection: execution });
    await lease.settle({ attemptId: attempt3, snapshot, retentionUpdates: [{ kind: 'retain', rootPlaybookId: 'review', generation: adopted }] });
    const moved = await lease.readHints();
    expect(moved.jobs).not.toHaveProperty(reviewRootRuntimeId);
    expect(moved.jobs[adoptedRoot]).toEqual({ 'dev.coder': 'other-job-secret' });
    expect((await hintedLeaseRecord(lease)).snapshot.playerSessions['review.only']).not.toHaveProperty('resumeToken');
    expect(await readFile(join(sessionsDir, `${sessionId}.json`), 'utf8')).not.toMatch(/secret|playerResumeTokens|roleResumeTokens.*secret/);
    expect(JSON.stringify(await store.readManifest(sessionId))).not.toMatch(/secret|playerResumeTokens/);
    expect(JSON.parse(await readFile(hintPath, 'utf8')).jobs).toEqual(moved.jobs);

    await lease.beginTurn({ input: 'clear review', attemptId: adoptionSessionId(99), attemptedExecutionProjection: execution });
    await lease.settle({ attemptId: adoptionSessionId(99), snapshot: shellSnapshot(execution, 2), retentionUpdates: [{ kind: 'clear', rootPlaybookId: 'review' }] });
    expect((await lease.readHints()).jobs).toEqual({ [frameRuntimeId]: { 'review.only': 'returned-child-secret' } });
    await lease.release();
  });

  it.each(['earlier version', 'wrong checkpoint', 'wrong session', 'unknown job', 'unknown player', 'unknown field', 'blank Captain token', 'empty token'])(
    'opens token-free work with %s hints without damaging history', async (shape) => {
      const { sessionsDir } = await fixtureDir();
      const { hintPath, hints } = await jobHintFixture(sessionsDir);
      const sidecar: any = structuredClone(hints);
      if (shape === 'earlier version') {
        sidecar.v = 1; sidecar.players = { 'dev.coder': 'unscoped-secret' }; delete sidecar.jobs;
      } else if (shape === 'wrong checkpoint') sidecar.checkpointSha256 = '0'.repeat(64);
      else if (shape === 'wrong session') sidecar.sessionId = secondSessionId;
      else if (shape === 'unknown job') sidecar.jobs[secondSessionId] = { 'dev.coder': 'unknown-root-secret' };
      else if (shape === 'unknown player') sidecar.jobs[frameRuntimeId].unknown = 'unknown-player-secret';
      else if (shape === 'unknown field') sidecar.players = {};
      else if (shape === 'blank Captain token') sidecar.captain = { kind: 'pinned', token: ' ' };
      else sidecar.jobs[frameRuntimeId]['dev.coder'] = '';
      await writeFile(hintPath, `${JSON.stringify(sidecar)}\n`, { mode: 0o600 });
      const store = fixedStore(sessionsDir, tokenO);
      const lease = await store.acquire(sessionId);
      expect(await lease.readHints()).toEqual({ jobs: {} });
      const restored = await hintedLeaseRecord(lease);
      expect(restored.snapshot.playerSessions['dev.coder']).not.toHaveProperty('resumeToken');
      expect(restored.snapshot.frames[0].runtime.roleResumeTokens).toEqual({});
      expect(restored.retainedGenerations.code.playerResumeTokens ?? {}).toEqual({});
      expect(restored.snapshot.captain.conversation).toEqual({ kind: 'needsSeeding' });
      expect((await store.readHistory(sessionId)).damage).toBeUndefined();
      expect((await store.validate(sessionId)).resumable).toBe(true);
      await lease.release();
    },
  );

  it.each([true, false])('moves portable generations across sessions and rebinds only hints still owned by the source (live root: %s)', async (active) => {
    const { sessionsDir } = await fixtureDir();
    const { execution, hints, hintPath } = await jobHintFixture(sessionsDir, active);
    const store = sequencedStore(sessionsDir, 51);
    const lease = await store.acquire(secondSessionId);
    const fresh = freshAdoptionTargetRecord({ id: secondSessionId, execution });
    const installed = await lease.initializeSettledWithPredecessor({ cwd: fresh.cwd, structuralProjection: fresh.structuralProjection, executionProjection: execution, snapshot: fresh.snapshot });
    expect(Object.keys(installed.retainedGenerations)).toEqual(['code', 'review']);
    expect(await lease.readHints()).toEqual({ jobs: {} });
    expect(JSON.stringify(installed)).not.toMatch(/secret|source-captain|playerResumeTokens/);
    await lease.release();
    const source = await store.acquire(sessionId);
    expect(await source.readHints()).toEqual({ jobs: active ? { [frameRuntimeId]: hints.jobs[frameRuntimeId] } : {}, captain: hints.captain });
    expect((await source.read()).retainedGenerations).toEqual({});
    expect(JSON.parse(await readFile(hintPath, 'utf8')).checkpointSha256).toBe(createHash('sha256').update(await readFile(join(sessionsDir, `${sessionId}.json`))).digest('hex'));
    await source.release();
  });
});
