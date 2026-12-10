// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';
import { assertWorkflowTerminal } from '../../../scripts/test-support/workflow-contracts.mjs';

import { decodeReviewHandoff } from '../../../src/review-handoff.js';
import type {
  PlaybookStepRecord,
  PlayerResult,
  PlayerSessionStore,
  PlaybookEffectBoundary,
  PlaybookEffectLedger,
  PlaybookEffectLedgerCommandBatch,
  PlaybookRepositoryReceipt,
} from '../../../src/runtime.js';
import createLinkedPlaybookRuntime, {
  type PlayerCallOptions,
  type PlaybookCallRequest,
  type PlaybookCallResult,
  type PlaybookPorts,
  type PlaybookRunResult,
  type PlaybookRuntimeSnapshot,
  type PlaybookSession,
  type PlaybookTraceEvent,
} from './decide.playbook.ts';
import decideRegistry from './decide.registry.js';
import reviewRegistry from '../review.playbook/review.registry.js';
import { createSessionStore } from '../code.playbook/session-store.js';
import { openSessionHost } from '../code.playbook/session-host.js';
import { executionConfigFromPlan } from '../code.playbook/bin/run.js';
import { loadLaunchPlan } from '../code.playbook/bin/launch-config.js';
import { createRunRecordIndex, renderRunOutline, scopeRun } from '../code.playbook/run-record.js';

const signal = (): AbortSignal => new AbortController().signal;

const distinctBindings = {
  coder: { playerId: 'dev.coder', promptIdentity: 'GPT-5.6 Sol' },
  reviewer: {
    playerId: 'dev.reviewer',
    promptIdentity: 'Claude Opus 5',
  },
} as const;

interface PlayerCallRecord {
  roleId: string;
  prompt: string;
  options: PlayerCallOptions;
}

interface TelemetryRecord {
  topic: string;
  payload: unknown;
}

function playbookTraces(records: readonly TelemetryRecord[]): PlaybookTraceEvent[] {
  return records
    .filter(({ topic }) => topic === 'playbook.trace')
    .map(({ payload }) => payload as PlaybookTraceEvent);
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function createPlayerSessionStore(): PlayerSessionStore & {
  readonly tokens: Map<string, string>;
} {
  const tokens = new Map<string, string>();
  return {
    tokens,
    select: (roleId) => tokens.get(roleId) ?? false,
    update: (roleId, resumeToken) => {
      if (resumeToken === undefined) tokens.delete(roleId);
      else tokens.set(roleId, resumeToken);
    },
    snapshot: () => Object.fromEntries(tokens),
    restore: (restored) => {
      tokens.clear();
      for (const [roleId, resumeToken] of Object.entries(restored)) {
        tokens.set(roleId, resumeToken);
      }
    },
  };
}

function session(
  ports: PlaybookPorts,
  playerSessions = createPlayerSessionStore(),
  roleBindings?: PlaybookSession['roleBindings'],
): PlaybookSession {
  return {
    sessionId: DECIDE_TEST_SESSION_ID,
    playbookId: 'decide',
    rootSessionId: DECIDE_TEST_SESSION_ID,
    depth: 0,
    playerSessions,
    ...(roleBindings === undefined ? {} : { roleBindings }),
    ports,
  };
}

const DECIDE_TEST_SESSION_ID = '30000000-0000-4000-8000-000000000000';
const REPLAY_SESSION_ID = '30000000-0000-4000-8000-000000000001';

function replayObservation(projection: Record<string, unknown> = {}) {
  return {
    worktree: '/repo',
    gitDir: '/repo/.git',
    head: '1'.repeat(40),
    projection,
    projectionDigest: `sha256:${createHash('sha256')
      .update(JSON.stringify(projection))
      .digest('hex')}`,
  };
}

const REPLAY_BASELINE = replayObservation();
const DEFAULT_COMMIT_OID = `${'0'.repeat(39)}b`;
const EVALUATED_REVISION = 'd'.repeat(40);
const DESIGN_REVIEW_RESULT = {
  status: 'ready-with-findings',
  reviewKind: 'design',
  evaluatedRevision: EVALUATED_REVISION,
  sourceReviewId: '30000000-0000-4000-8000-000000000002',
  reviewerOutput: 'The design is ready. CODE can repair the stale citation.',
} as const;

function replayLedger(
  boundaries: readonly PlaybookEffectBoundary[],
): PlaybookEffectLedger {
  return {
    schemaVersion: 1,
    revision: boundaries.length === 0 ? 0 : boundaries.length,
    boundaries,
    logicalOperations: [],
  };
}

type TestReceiptClassification =
  | 'unchanged'
  | 'one-descendant-commit'
  | 'worktree-only-change'
  | 'concurrent-or-foreign-change'
  | 'observation-ambiguous';

interface TestEffectHostOptions {
  readonly exclusiveClassifications?: readonly TestReceiptClassification[];
  readonly cohortClassifications?: readonly TestReceiptClassification[];
  readonly sessionId?: string;
  readonly baseline?: Record<string, unknown>;
}

function createTestEffectHost(options: TestEffectHostOptions = {}) {
  let ledger = replayLedger([]);
  let observation = replayObservation(options.baseline);
  let boundarySequence = 0;
  let attemptSequence = 0;
  let cohortSequence = 0;
  let commitSequence = 10;
  // Like the real host, one host attempt spans every boundary a public turn
  // starts — its proposal cohort and its merge alike.
  const attemptIdsByTurn = new Map<string, string>();
  const exclusiveClassifications = [
    ...(options.exclusiveClassifications ?? []),
  ];
  const cohortClassifications = [...(options.cohortClassifications ?? [])];

  const writeAhead = async (
    commands: PlaybookEffectLedgerCommandBatch,
  ): Promise<PlaybookEffectLedger> => {
    const boundaries = [...ledger.boundaries] as PlaybookEffectBoundary[];
    const logicalOperations = [...ledger.logicalOperations];
    for (const command of commands) {
      if (command.kind === 'start-boundaries') {
        const turnKey = `${command.boundaries[0].runtimeSessionId}:${command.boundaries[0].turnId}`;
        let attemptId = attemptIdsByTurn.get(turnKey);
        if (attemptId === undefined) {
          attemptId = `61000000-0000-4000-8000-${String(++attemptSequence).padStart(12, '0')}`;
          attemptIdsByTurn.set(turnKey, attemptId);
        }
        for (const seed of command.boundaries) {
          boundaries.push({
            sequence: ++boundarySequence,
            attemptId,
            attemptNumber: 1,
            ...seed,
          });
        }
        continue;
      }
      if (command.kind === 'replace-boundaries') {
        for (const { expected, next } of command.replacements) {
          const index = boundaries.findIndex(
            ({ boundaryId }) => boundaryId === expected.boundaryId,
          );
          if (
            index < 0 ||
            JSON.stringify(boundaries[index]) !== JSON.stringify(expected)
          ) {
            throw new Error('DECIDE test effect boundary replacement is stale');
          }
          boundaries[index] = next;
        }
        continue;
      }
      if (command.kind === 'append-logical-operations') {
        for (const operation of command.operations) {
          logicalOperations.push({
            sequence: logicalOperations.length + 1,
            ...operation,
          });
        }
        continue;
      }
      for (const { expected, next } of command.replacements) {
        const index = logicalOperations.findIndex(
          ({ operationId }) => operationId === expected.operationId,
        );
        if (
          index < 0 ||
          JSON.stringify(logicalOperations[index]) !== JSON.stringify(expected)
        ) {
          throw new Error(
            'DECIDE test logical-operation replacement is stale',
          );
        }
        logicalOperations[index] = next;
      }
    }
    ledger = {
      schemaVersion: 1,
      revision: ledger.revision + 1,
      boundaries,
      logicalOperations,
    };
    return ledger;
  };

  const receipt = (
    baseline: typeof REPLAY_BASELINE,
    classification: TestReceiptClassification,
  ): PlaybookRepositoryReceipt => {
    if (classification === 'unchanged') {
      return { classification, baseline, after: baseline };
    }
    if (classification === 'one-descendant-commit') {
      const commitOid = (++commitSequence).toString(16).padStart(40, '0');
      const after = { ...baseline, head: commitOid };
      return { classification, baseline, after, commitOid };
    }
    const after = replayObservation({ foreign: String(++commitSequence) });
    return { classification, baseline, after };
  };

  const settle = async (operation: (context: any) => Promise<unknown>, context: any) => {
    try {
      return { status: 'fulfilled' as const, value: await operation(context) };
    } catch (reason) {
      return { status: 'rejected' as const, reason };
    }
  };

  const completedBoundary = (
    current: PlaybookEffectBoundary,
    physicalReceipt: PlaybookRepositoryReceipt,
    completion: any,
    logicalOperationId?: string,
  ): PlaybookEffectBoundary => ({
    ...current,
    ...(physicalReceipt.after === undefined
      ? {}
      : { after: physicalReceipt.after }),
    physicalReceipt,
    ...(completion.finalText === undefined
      ? {}
      : { finalText: completion.finalText }),
    ...(completion.semanticCandidate === undefined
      ? {}
      : { semanticCandidate: completion.semanticCandidate }),
    ...(logicalOperationId === undefined ? {} : { logicalOperationId }),
  });

  const repository = {
    identity: { worktree: '/repo', gitDir: '/repo/.git' },
    observe: async () => observation,
    acquire: async () => ({}),
    async runExclusive(raw: any) {
      const baseline = observation;
      const seed = {
        ...raw.effectBoundary,
        playbookId: 'decide',
        canonicalWorktree: repository.identity,
        baseline,
      };
      await writeAhead([{ kind: 'start-boundaries', boundaries: [seed] }]);
      const started = ledger.boundaries.find(
        ({ boundaryId }) => boundaryId === seed.boundaryId,
      )!;
      const operation = await settle(raw.operation, {
        baseline,
        identity: repository.identity,
      });
      const defaultClassification: TestReceiptClassification =
        seed.sourceStateId === 'synthesizeCommit'
          ? operation.status === 'fulfilled' &&
            /\?|question/i.test(String((operation.value as any)?.finalText ?? ''))
            ? 'unchanged'
            : 'one-descendant-commit'
          : 'unchanged';
      const physicalReceipt = receipt(
        baseline,
        exclusiveClassifications.shift() ?? defaultClassification,
      );
      observation = physicalReceipt.after ?? baseline;
      const completion = await raw.completeEffectBoundary({
        boundary: started,
        operation,
        receipt: physicalReceipt,
        outcomeReceipt: physicalReceipt,
      });
      const current = ledger.boundaries.find(
        ({ boundaryId }) => boundaryId === seed.boundaryId,
      )!;
      const operationId = completion.deferred?.operationId;
      const commands: any[] = [
        {
          kind: 'replace-boundaries',
          replacements: [
            {
              expected: current,
              next: completedBoundary(
                current,
                physicalReceipt,
                completion,
                operationId,
              ),
            },
          ],
        },
      ];
      if (completion.deferred !== undefined) {
        commands.push({
          kind: 'append-logical-operations',
          operations: [
            {
              operationId,
              playbookId: 'decide',
              runtimeSessionId: current.runtimeSessionId,
              boundaryIds: [current.boundaryId],
              originalBaseline: current.baseline,
              checkpoint: physicalReceipt.after,
              pendingQuestion: completion.deferred.pendingQuestion,
              playerContinuation: completion.deferred.playerContinuation,
              checkpointRestorationEligible: false,
            },
          ],
        });
      }
      const effectLedger = await writeAhead(
        commands as PlaybookEffectLedgerCommandBatch,
      );
      return {
        operation,
        receipt: physicalReceipt,
        effectLedger,
        ...(completion.deferred === undefined
          ? {}
          : { deferredStatus: 'bound' as const }),
      };
    },
    async runCohort(raw: any) {
      const baseline = observation;
      const cohortId = `62000000-0000-4000-8000-${String(++cohortSequence).padStart(12, '0')}`;
      const roleIds = [...raw.roleIds] as Array<'coder' | 'reviewer'>;
      const seeds = roleIds.map((roleId) => ({
        ...raw.effectBoundaries[roleId],
        playbookId: 'decide',
        canonicalWorktree: repository.identity,
        baseline,
        cohortId,
      }));
      await writeAhead([{ kind: 'start-boundaries', boundaries: seeds }]);
      const operations = Object.fromEntries(
        await Promise.all(
          roleIds.map(async (roleId) => [
            roleId,
            await settle(raw.operations[roleId], {
              baseline,
              identity: repository.identity,
              invocationId: raw.invocationId,
              roleId,
            }),
          ]),
        ),
      ) as Record<'coder' | 'reviewer', any>;
      const physicalReceipt = receipt(
        baseline,
        cohortClassifications.shift() ?? 'unchanged',
      );
      observation = physicalReceipt.after ?? baseline;
      const completions = await Promise.all(
        roleIds.map((roleId) => {
          const boundary = ledger.boundaries.find(
            ({ boundaryId }) =>
              boundaryId === raw.effectBoundaries[roleId].boundaryId,
          )!;
          return raw.completeEffectBoundary({
            boundary,
            operation: operations[roleId],
            receipt: physicalReceipt,
            outcomeReceipt: physicalReceipt,
            roleId,
          });
        }),
      );
      const replacements = roleIds.map((roleId, index) => {
        const current = ledger.boundaries.find(
          ({ boundaryId }) =>
            boundaryId === raw.effectBoundaries[roleId].boundaryId,
        )!;
        return {
          expected: current,
          next: completedBoundary(
            current,
            physicalReceipt,
            completions[index],
          ),
        };
      });
      const effectLedger = await writeAhead([
        { kind: 'replace-boundaries', replacements },
      ]);
      const receipts = Object.fromEntries(
        roleIds.map((roleId) => [roleId, physicalReceipt]),
      );
      return {
        baseline,
        invocationId: raw.invocationId,
        operations,
        receipts,
        effectLedger,
      };
    },
    async runDeferred() {
      throw new Error('unexpected default DECIDE deferred continuation');
    },
  };

  const hostCapabilities = {
    authority: {
      playbookId: 'decide',
      artifactSchema: 3 as const,
      cwd: '/repo',
      sessionId: options.sessionId ?? DECIDE_TEST_SESSION_ID,
      leaseOwnerToken: '64000000-0000-4000-8000-000000000001',
      canonicalWorktree: repository.identity,
      requiredRoleIds: ['coder', 'reviewer'] as const,
      concurrentRoleSets: [['coder', 'reviewer']] as const,
    },
    repository,
    effectLedger: { snapshot: () => ledger, writeAhead },
  };
  return { hostCapabilities, readEffectLedger: () => ledger };
}

function createPlaybookRuntime(
  options: unknown = {},
  host = createTestEffectHost(),
) {
  return createLinkedPlaybookRuntime({
    configuredOptions: options as Record<string, never>,
    hostCapabilities: host.hostCapabilities,
  });
}

const DEFERRED_ATTEMPT_ID = '50000000-0000-4000-8000-000000000002';

function createDeferredRepositoryHarness(
  options: { readonly baseline?: Record<string, unknown> } = {},
) {
  const harnessBaseline = replayObservation(options.baseline);
  let ledger: PlaybookEffectLedger = replayLedger([]);
  let checkpointMatches = true;
  let restorationMatches = true;
  let failBindCompletion = false;
  let failContinuationCompletion = false;
  // The engine's deferred continuation operation settles `null` and hands
  // the player's result to the FSM only after the host acknowledges it
  // (PBRT-69), so this fake observes the player's text at the port, as a
  // real host observes the repository.
  let lastPlayerFinalText: string | undefined;
  const calls: Array<{ mode: string; operationId?: string }> = [];

  const replaceOperation = (
    operationId: string,
    update: (operation: PlaybookEffectLedger['logicalOperations'][number]) =>
      PlaybookEffectLedger['logicalOperations'][number],
  ): void => {
    ledger = {
      ...ledger,
      revision: ledger.revision + 1,
      logicalOperations: ledger.logicalOperations.map((operation) =>
        operation.operationId === operationId ? update(operation) : operation,
      ),
    };
  };
  const writeAhead = async (
    commands: PlaybookEffectLedgerCommandBatch,
  ): Promise<PlaybookEffectLedger> => {
    const boundaries = [...ledger.boundaries];
    const logicalOperations = [...ledger.logicalOperations];
    for (const command of commands) {
      if (command.kind === 'replace-boundaries') {
        for (const { expected, next } of command.replacements) {
          const index = boundaries.findIndex(
            ({ boundaryId }) => boundaryId === expected.boundaryId,
          );
          if (
            index < 0 ||
            JSON.stringify(boundaries[index]) !== JSON.stringify(expected)
          ) {
            throw new Error(
              'DECIDE deferred boundary replacement is stale',
            );
          }
          boundaries[index] = next;
        }
      } else if (command.kind === 'replace-logical-operations') {
        for (const { expected, next } of command.replacements) {
          const index = logicalOperations.findIndex(
            ({ operationId }) => operationId === expected.operationId,
          );
          if (
            index < 0 ||
            JSON.stringify(logicalOperations[index]) !==
              JSON.stringify(expected)
          ) {
            throw new Error(
              'DECIDE deferred logical-operation replacement is stale',
            );
          }
          logicalOperations[index] = next;
        }
      } else {
        throw new Error(
          `unexpected DECIDE deferred write-ahead command ${command.kind}`,
        );
      }
    }
    ledger = {
      ...ledger,
      revision: ledger.revision + 1,
      boundaries,
      logicalOperations,
    };
    return ledger;
  };
  const boundaryFrom = (
    seed: Record<string, unknown>,
    options: {
      baseline: ReturnType<typeof replayObservation>;
      after: ReturnType<typeof replayObservation>;
      receipt: PlaybookEffectBoundary['physicalReceipt'];
      finalText?: string;
      semanticCandidate?: unknown;
      operationId: string;
    },
  ): PlaybookEffectBoundary => ({
    ...(seed as unknown as Omit<
      PlaybookEffectBoundary,
      | 'sequence'
      | 'attemptId'
      | 'attemptNumber'
      | 'playbookId'
      | 'canonicalWorktree'
      | 'baseline'
      | 'after'
      | 'physicalReceipt'
      | 'logicalOperationId'
    >),
    sequence: ledger.boundaries.length + 1,
    attemptId: DEFERRED_ATTEMPT_ID,
    attemptNumber: 1,
    playbookId: 'decide',
    canonicalWorktree: { worktree: '/repo', gitDir: '/repo/.git' },
    baseline: options.baseline,
    after: options.after,
    physicalReceipt: options.receipt,
    ...(options.finalText === undefined
      ? {}
      : { finalText: options.finalText }),
    ...(options.semanticCandidate === undefined
      ? {}
      : { semanticCandidate: options.semanticCandidate as never }),
    logicalOperationId: options.operationId,
  });

  const repository = {
    identity: { worktree: '/repo', gitDir: '/repo/.git' },
    observe: async () => harnessBaseline,
    acquire: async () => ({}),
    async runCohort(options: any) {
      calls.push({ mode: 'cohort' });
      const cohortId = '51000000-0000-4000-8000-000000000001';
      const roleIds = [...options.roleIds] as Array<'coder' | 'reviewer'>;
      const started = Object.fromEntries(
        roleIds.map((roleId) => {
          const seed = options.effectBoundaries[roleId];
          return [
            roleId,
            {
              ...seed,
              sequence: ledger.boundaries.length + roleIds.indexOf(roleId) + 1,
              attemptId: DEFERRED_ATTEMPT_ID,
              attemptNumber: 1,
              playbookId: 'decide',
              canonicalWorktree: repository.identity,
              baseline: harnessBaseline,
              cohortId,
            },
          ];
        }),
      ) as Record<'coder' | 'reviewer', PlaybookEffectBoundary>;
      ledger = {
        ...ledger,
        revision: ledger.revision + 1,
        boundaries: [
          ...ledger.boundaries,
          ...roleIds.map((roleId) => started[roleId]),
        ],
      };
      const operations = Object.fromEntries(
        await Promise.all(
          roleIds.map(async (roleId) => [
            roleId,
            await Promise.resolve()
              .then(() =>
                options.operations[roleId]({
                  baseline: harnessBaseline,
                  identity: repository.identity,
                  invocationId: options.invocationId,
                  roleId,
                }),
              )
              .then(
                (value) => ({ status: 'fulfilled' as const, value }),
                (reason) => ({ status: 'rejected' as const, reason }),
              ),
          ]),
        ),
      ) as Record<'coder' | 'reviewer', any>;
      const receipt = {
        classification: 'unchanged' as const,
        baseline: harnessBaseline,
        after: harnessBaseline,
      };
      const completions = await Promise.all(
        roleIds.map((roleId) =>
          options.completeEffectBoundary({
            boundary: started[roleId],
            operation: operations[roleId],
            receipt,
            outcomeReceipt: receipt,
            roleId,
          }),
        ),
      );
      ledger = {
        ...ledger,
        revision: ledger.revision + 1,
        boundaries: ledger.boundaries.map((boundary) => {
          const index = roleIds.findIndex(
            (roleId) => started[roleId].boundaryId === boundary.boundaryId,
          );
          if (index < 0) return boundary;
          const completion = completions[index];
          return {
            ...boundary,
            after: harnessBaseline,
            physicalReceipt: receipt,
            ...(completion.finalText === undefined
              ? {}
              : { finalText: completion.finalText }),
            ...(completion.semanticCandidate === undefined
              ? {}
              : { semanticCandidate: completion.semanticCandidate }),
          };
        }),
      };
      return {
        baseline: harnessBaseline,
        invocationId: options.invocationId,
        operations,
        receipts: { coder: receipt, reviewer: receipt },
        effectLedger: ledger,
      };
    },
    async runExclusive(options: any) {
      calls.push({ mode: 'exclusive' });
      const operation = await Promise.resolve()
        .then(() =>
          options.operation({
            baseline: harnessBaseline,
            identity: { worktree: '/repo', gitDir: '/repo/.git' },
          }),
        )
        .then(
          (value) => ({ status: 'fulfilled' as const, value }),
          (reason) => ({ status: 'rejected' as const, reason }),
        );
      const after = harnessBaseline;
      const receipt = {
        classification: 'unchanged' as const,
        baseline: harnessBaseline,
        after,
      };
      const provisional = boundaryFrom(options.effectBoundary, {
        baseline: harnessBaseline,
        after,
        receipt,
        operationId: '50000000-0000-4000-8000-000000000001',
      });
      const completion = await options.completeEffectBoundary({
        boundary: provisional,
        operation,
        receipt,
        outcomeReceipt: receipt,
      });
      const operationId = completion.deferred?.operationId;
      if (typeof operationId !== 'string') {
        throw new Error('initial DECIDE question did not bind its operation');
      }
      if (failBindCompletion) {
        failBindCompletion = false;
        throw new Error('injected deferred bind completion failure');
      }
      const boundary = boundaryFrom(options.effectBoundary, {
        baseline: harnessBaseline,
        after,
        receipt,
        finalText: completion.finalText,
        semanticCandidate: completion.semanticCandidate,
        operationId,
      });
      ledger = {
        ...ledger,
        revision: ledger.revision + 1,
        boundaries: [...ledger.boundaries, boundary],
        logicalOperations: [
          ...ledger.logicalOperations,
          {
            sequence: ledger.logicalOperations.length + 1,
            operationId,
            playbookId: 'decide',
            runtimeSessionId: boundary.runtimeSessionId,
            boundaryIds: [boundary.boundaryId],
            originalBaseline: harnessBaseline,
            checkpoint: after,
            pendingQuestion: completion.deferred.pendingQuestion,
            playerContinuation: completion.deferred.playerContinuation,
            checkpointRestorationEligible: false,
          },
        ],
      };
      return {
        operation,
        receipt,
        effectLedger: ledger,
        deferredStatus: 'bound' as const,
      };
    },

    async runDeferred(options: any) {
      calls.push({ mode: options.mode, operationId: options.operationId });
      const current = ledger.logicalOperations.find(
        ({ operationId }) => operationId === options.operationId,
      );
      if (current === undefined) throw new Error('missing deferred operation');
      if (options.mode === 'park') {
        replaceOperation(options.operationId, (operation) => {
          const {
            checkpoint: _checkpoint,
            pendingQuestion: _pendingQuestion,
            playerContinuation: _playerContinuation,
            ...withoutBinding
          } = operation;
          return {
            ...withoutBinding,
            checkpointRestorationEligible: false,
          };
        });
        return { status: 'parked' as const, effectLedger: ledger };
      }
      if (options.mode === 'restore') {
        if (!current.checkpointRestorationEligible) {
          return { status: 'ineligible' as const, effectLedger: ledger };
        }
        if (!restorationMatches) {
          return {
            status: 'checkpoint-mismatch' as const,
            effectLedger: ledger,
          };
        }
        replaceOperation(options.operationId, (operation) => ({
          ...operation,
          checkpointRestorationEligible: false,
        }));
        return { status: 'restored' as const, effectLedger: ledger };
      }
      if (!checkpointMatches) {
        replaceOperation(options.operationId, (operation) => ({
          ...operation,
          checkpointRestorationEligible: true,
        }));
        return {
          status: 'checkpoint-mismatch' as const,
          effectLedger: ledger,
        };
      }

      const baseline = current.checkpoint!;
      const operation = await Promise.resolve()
        .then(() =>
          options.operation({
            baseline,
            identity: { worktree: '/repo', gitDir: '/repo/.git' },
            playerContinuation: current.playerContinuation,
          }),
        )
        .then(
          (value) => ({ status: 'fulfilled' as const, value }),
          (reason) => ({ status: 'rejected' as const, reason }),
        );
      const committed =
        operation.status === 'fulfilled' &&
        lastPlayerFinalText === 'Committed proposal';
      const after = committed
        ? { ...baseline, head: 'b'.repeat(40) }
        : baseline;
      const receipt = committed
        ? {
            classification: 'one-descendant-commit' as const,
            baseline,
            after,
            commitOid: 'b'.repeat(40),
          }
        : {
            classification: 'unchanged' as const,
            baseline,
            after,
          };
      const provisional = boundaryFrom(options.effectBoundary, {
        baseline,
        after,
        receipt,
        operationId: options.operationId,
      });
      const outcomeReceipt = committed
        ? {
            classification: 'one-descendant-commit' as const,
            baseline: current.originalBaseline,
            after,
            commitOid: 'b'.repeat(40),
          }
        : {
            classification: 'unchanged' as const,
            baseline: current.originalBaseline,
            after,
          };
      const completion = await options.completeEffectBoundary({
        boundary: provisional,
        operation,
        receipt,
        outcomeReceipt,
      });
      if (failContinuationCompletion) {
        failContinuationCompletion = false;
        throw new Error('injected deferred continuation completion failure');
      }
      const boundary = boundaryFrom(options.effectBoundary, {
        baseline,
        after,
        receipt,
        finalText: completion.finalText,
        semanticCandidate: completion.semanticCandidate,
        operationId: options.operationId,
      });
      const logicalReceipt = committed ? outcomeReceipt : undefined;
      ledger = {
        ...ledger,
        revision: ledger.revision + 1,
        boundaries: [...ledger.boundaries, boundary],
        logicalOperations: ledger.logicalOperations.map((candidate) =>
          candidate.operationId !== options.operationId
            ? candidate
            : completion.deferred
              ? {
                  ...candidate,
                  boundaryIds: [...candidate.boundaryIds, boundary.boundaryId],
                  checkpoint: after,
                  pendingQuestion: completion.deferred.pendingQuestion,
                  playerContinuation: completion.deferred.playerContinuation,
                  checkpointRestorationEligible: false,
                }
              : (() => {
                  const {
                    checkpoint: _checkpoint,
                    pendingQuestion: _pendingQuestion,
                    playerContinuation: _playerContinuation,
                    ...withoutBinding
                  } = candidate;
                  return {
                    ...withoutBinding,
                    boundaryIds: [
                      ...candidate.boundaryIds,
                      boundary.boundaryId,
                    ],
                    ...(logicalReceipt === undefined
                      ? {}
                      : { logicalReceipt }),
                    checkpointRestorationEligible: false,
                  };
                })(),
        ),
      };
      return {
        status: 'continued' as const,
        baseline,
        operation,
        receipt,
        ...(logicalReceipt === undefined ? {} : { logicalReceipt }),
        effectLedger: ledger,
        ...(completion.deferred
          ? { deferredStatus: 'bound' as const }
          : {}),
      };
    },
  };

  const effectLedger = {
    snapshot: () => ledger,
    writeAhead,
  };
  const hostCapabilities = {
    authority: {
      playbookId: 'decide',
      artifactSchema: 3 as const,
      cwd: '/repo',
      sessionId: REPLAY_SESSION_ID,
      leaseOwnerToken: '52000000-0000-4000-8000-000000000001',
      canonicalWorktree: repository.identity,
      requiredRoleIds: ['coder', 'reviewer'] as const,
      concurrentRoleSets: [['coder', 'reviewer']] as const,
    },
    repository,
    effectLedger,
  };

  return {
    repository,
    effectLedger,
    hostCapabilities,
    calls,
    readEffectLedger: () => ledger,
    setCheckpointMatches(value: boolean) {
      checkpointMatches = value;
    },
    setRestorationMatches(value: boolean) {
      restorationMatches = value;
    },
    failNextBindCompletion() {
      failBindCompletion = true;
    },
    failNextContinuationCompletion() {
      failContinuationCompletion = true;
    },
    recordPlayerFinalText(finalText: string) {
      lastPlayerFinalText = finalText;
    },
  };
}

function replaySession(ports: PlaybookPorts): PlaybookSession {
  return {
    ...session(ports),
    sessionId: REPLAY_SESSION_ID,
    rootSessionId: REPLAY_SESSION_ID,
  };
}

function completePorts(overrides: Partial<PlaybookPorts>): PlaybookPorts {
  return {
    callPlayer: async () => {
      throw new Error('unexpected player call');
    },
    callCaptain: async () => {
      throw new Error('unexpected direct Captain call');
    },
    callJudge: async () => {
      throw new Error('unexpected judge call');
    },
    callPlaybook: async () => {
      throw new Error('unexpected nested playbook call');
    },
    emitStatus: async () => {},
    emitTelemetry: async () => {},
    ...overrides,
  };
}

// The shared engine's governed judge prompt names the acting role and the
// state's declared outcomes; read back the source item it adjudicates.
function sourceItemOf(
  prompt: string,
): 'DECIDE-1' | 'DECIDE-2' | 'DECIDE-3' | undefined {
  if (!prompt.startsWith('This is hidden control work.')) return undefined;
  if (prompt.includes('\n- `committed` — ')) return 'DECIDE-3';
  if (prompt.includes('The reviewer role just produced this output:')) {
    return 'DECIDE-2';
  }
  if (prompt.includes('The coder role just produced this output:')) {
    return 'DECIDE-1';
  }
  return undefined;
}

/** The player output a governed judge prompt reads, without its further evidence. */
function judgedOutput(prompt: string): string {
  return (
    /just produced this output:\n\n```\n([\s\S]*?)\n```/.exec(prompt)?.[1] ??
    prompt
  );
}

function isClassifierPrompt(prompt: string): boolean {
  return prompt.startsWith('Classify the following Boss message');
}

function judgeReply(prompt: string): string {
  if (sourceItemOf(prompt) === 'DECIDE-1') {
    return JSON.stringify({ guard: 'proposed' });
  }
  if (sourceItemOf(prompt) === 'DECIDE-2') {
    return JSON.stringify({ guard: 'proposed' });
  }
  if (sourceItemOf(prompt) === 'DECIDE-3') {
    return JSON.stringify({ guard: 'committed' });
  }
  throw new Error(`unexpected judge prompt: ${prompt}`);
}

function createAcceptedOutcomeDecideRuntime() {
  return createPlaybookRuntime({});
}

interface ReviewBoundary {
  runtime: ReturnType<typeof createPlaybookRuntime>;
  request: PlaybookCallRequest;
  telemetry: TelemetryRecord[];
  host: ReturnType<typeof createTestEffectHost>;
}

async function runToReview(
  onTelemetry?: (record: TelemetryRecord) => void | Promise<void>,
  turnSignal: AbortSignal = signal(),
): Promise<ReviewBoundary> {
  const playerCounts = new Map<string, number>();
  const telemetry: TelemetryRecord[] = [];
  let request: PlaybookCallRequest | undefined;
  const ports = completePorts({
    callPlayer: async (roleId) => {
      const count = (playerCounts.get(roleId) ?? 0) + 1;
      playerCounts.set(roleId, count);
      return {
        status: 'ok',
        resumeToken: `${roleId}-token-${count}`,
        finalText:
          roleId === 'coder' && count === 1
            ? 'Coder proposal'
            : roleId === 'reviewer'
              ? 'Reviewer proposal'
              : 'Committed proposal',
      };
    },
    callJudge: async (prompt) => judgeReply(prompt),
    callPlaybook: async (nestedRequest) => {
      request = nestedRequest;
      return { state: 'suspended', childSessionId: 'review-child' };
    },
    emitTelemetry: async (record) => {
      telemetry.push(record);
      await onTelemetry?.(record);
    },
  });
  const host = createTestEffectHost();
  const runtime = createPlaybookRuntime({}, host);
  await runtime.init(session(ports));
  const result = await runtime.handleBossInput({
    text: 'Choose the durable design.',
    signal: turnSignal,
  });
  expect(result).toMatchObject({ outcome: 'suspended' });
  if (!request) throw new Error('DECIDE did not call REVIEW');
  return { runtime, request, telemetry, host };
}

async function startWithCommitOutput(
  commitOutput: string,
  callPlaybook: PlaybookPorts['callPlaybook'] = async () => ({
    state: 'suspended',
    childSessionId: 'review-child',
  }),
): Promise<{
  runtime: ReturnType<typeof createPlaybookRuntime>;
  result: Promise<PlaybookRunResult>;
  nestedRequests: PlaybookCallRequest[];
}> {
  let coderCalls = 0;
  const nestedRequests: PlaybookCallRequest[] = [];
  const ports = completePorts({
    callPlayer: async (roleId) => {
      if (roleId === 'reviewer') {
        return {
          status: 'ok',
          resumeToken: 'reviewer-token-1',
          finalText: 'Reviewer proposal',
        };
      }
      coderCalls += 1;
      return {
        status: 'ok',
        resumeToken: `coder-token-${coderCalls}`,
        finalText: coderCalls === 1 ? 'Coder proposal' : commitOutput,
      };
    },
    callJudge: async (prompt) =>
      sourceItemOf(prompt) === 'DECIDE-3'
        ? JSON.stringify({ guard: 'committed' })
        : judgeReply(prompt),
    callPlaybook: async (request, boundarySignal) => {
      nestedRequests.push(request);
      return callPlaybook(request, boundarySignal);
    },
  });
  const runtime = createPlaybookRuntime({});
  await runtime.init(session(ports));
  return {
    runtime,
    result: runtime.handleBossInput({
      text: 'Choose the durable design.',
      signal: signal(),
    }),
    nestedRequests,
  };
}

describe('DECIDE parallel proposals and nested REVIEW handoff', () => {
  it('keeps its internal runtime id distinct from logical host authority', async () => {
    const host = createTestEffectHost({
      sessionId: '30000000-0000-4000-8000-000000000099',
    });
    const runtime = createPlaybookRuntime({}, host);

    await expect(runtime.init(session(completePorts({})))).resolves.toBe(
      undefined,
    );
    expect(runtime.exportSnapshot()).toMatchObject({ playbookId: 'decide' });

    await runtime.dispose();
  });

  it('keeps proposals blind, resumes mapped roles, and suspends on exact REVIEW input', async () => {
    const coderProposal = 'Coder proposal with literal <caller-topic> token.';
    const reviewerProposal = 'Reviewer private alternative.';
    const callerTopic = [
      'Choose <coder-llm> behavior.',
      'Keep mapped roles shared.',
      'Run the role-mapping check before using the design to compare deployment options.',
    ].join('\n');
    const simplicityInstruction = [
      'Prefer the simplest design that reliably meets the request.',
      'If each caller or case needs its own exception, replace the underlying design and remove the exceptions.',
    ].join('\n');
    const proposalResults = {
      coder: deferred<{
        status: 'ok';
        resumeToken: string;
        finalText: string;
      }>(),
      reviewer: deferred<{
        status: 'ok';
        resumeToken: string;
        finalText: string;
      }>(),
    };
    const playerCalls: PlayerCallRecord[] = [];
    const playerCounts = new Map<string, number>();
    const telemetry: TelemetryRecord[] = [];
    const statuses: string[] = [];
    const nestedRequests: PlaybookCallRequest[] = [];
    const playerSessions = createPlayerSessionStore();
    let activeProposalCalls = 0;
    let maximumActiveProposalCalls = 0;

    const ports = completePorts({
      callPlayer: async (roleId, prompt, _signal, options) => {
        playerCalls.push({ roleId, prompt, options: { ...options } });
        const count = (playerCounts.get(roleId) ?? 0) + 1;
        playerCounts.set(roleId, count);
        if (count === 1) {
          activeProposalCalls += 1;
          maximumActiveProposalCalls = Math.max(
            maximumActiveProposalCalls,
            activeProposalCalls,
          );
          try {
            return await proposalResults[roleId as 'coder' | 'reviewer']
              .promise;
          } finally {
            activeProposalCalls -= 1;
          }
        }
        expect(roleId).toBe('coder');
        return {
          status: 'ok',
          resumeToken: 'coder-token-2',
          finalText: 'Committed the synthesis with literal <decide-commit> token.',
        };
      },
      callJudge: async (prompt) => judgeReply(prompt),
      callPlaybook: async (request) => {
        nestedRequests.push(request);
        return { state: 'suspended', childSessionId: 'review-child' };
      },
      emitStatus: async (message) => {
        statuses.push(message);
      },
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    });
    const runtime = createPlaybookRuntime({});
    await runtime.init(session(ports, playerSessions, distinctBindings));

    const running = runtime.handleBossInput({
      text: callerTopic,
      signal: signal(),
    });
    await vi.waitFor(() => {
      expect(playerCalls).toHaveLength(2);
    });

    expect(maximumActiveProposalCalls).toBe(2);
    expect(playerCalls.map(({ roleId }) => roleId).sort()).toEqual([
      'coder',
      'reviewer',
    ]);
    for (const call of playerCalls) {
      expect(call.prompt).toContain(
        '> Original topic: Choose <coder-llm> behavior.\n> Keep mapped roles shared.',
      );
      expect(call.prompt.split(simplicityInstruction)).toHaveLength(2);
      expect(call.prompt).not.toContain(coderProposal);
      expect(call.prompt).not.toContain(reviewerProposal);
      expect(call.options.resume).toBe(false);
    }

    proposalResults.coder.resolve({
      status: 'ok',
      resumeToken: 'coder-token-1',
      finalText: coderProposal,
    });
    proposalResults.reviewer.resolve({
      status: 'ok',
      resumeToken: 'reviewer-token-1',
      finalText: reviewerProposal,
    });

    const result = await running;
    expect(result).toMatchObject({
      outcome: 'suspended',
      pendingCall: {
        callId: 'playbook-1',
        playbookId: 'review',
        childSessionId: 'review-child',
      },
    });
    expect(playerCalls).toHaveLength(3);
    expect(playerCalls[2]).toMatchObject({
      roleId: 'coder',
      options: { resume: 'coder-token-1' },
    });
    // Both proposals are complete, so the synthesis call may now read
    // Reviewer's proposal under its own label — and both prompt identities.
    expect(playerCalls[2].prompt).toContain(
      "Synthesize your independent proposal with Reviewer's proposal below.",
    );
    expect(playerCalls[2].prompt).not.toContain(simplicityInstruction);
    expect(playerCalls[2].prompt).toContain(
      'Credit every AI that contributed to this commit: Coder GPT-5.6 Sol and Reviewer Claude Opus 5, whose proposal it carries.',
    );
    expect(playerCalls[2].prompt).toContain(
      '> Original topic: Choose <coder-llm> behavior.\n> Keep mapped roles shared.',
    );
    expect(playerCalls[2].prompt).toContain(
      `> Reviewer's independent proposal: ${reviewerProposal}`,
    );
    expect(playerCalls[2].prompt).not.toContain(
      'Include exactly one final-response line beginning `Commit: `, followed only by the exact commit identity; other final-response content may appear on other lines.',
    );
    expect(nestedRequests).toEqual([
      {
        callId: 'playbook-1',
        playbookId: 'review',
        text: [
          'SDLC-Review/1 {"kind":"review-design"}',
          'Independently assess whether the decision meets the original intent, accounts for the supplied proposal and settles the choices the topic requires.',
          'Apply any criteria and required checks in the original intent and assess readiness for its stated use, if supplied.',
          '',
          '> Original intent: Choose <coder-llm> behavior.',
          '> Keep mapped roles shared.',
          '> Run the role-mapping check before using the design to compare deployment options.',
          `> Review scope: the \`decide\`-owned commit ${DEFAULT_COMMIT_OID} and its resulting repository state.`,
          "> Coder's independent proposal: Coder proposal with literal <caller-topic> token.",
          '> Coder output: Committed the synthesis with literal <decide-commit> token.',
        ].join('\n'),
      },
    ]);
    // REVIEW receives Coder's own proposal verbatim, never Reviewer's.
    expect(nestedRequests[0].text).not.toContain(reviewerProposal);
    expect(nestedRequests[0].text).toContain(coderProposal);
    expect(Object.fromEntries(playerSessions.tokens)).toEqual({
      coder: 'coder-token-2',
      reviewer: 'reviewer-token-1',
    });
    const playerTraces = playbookTraces(telemetry).filter(({ type }) =>
      type.startsWith('player.call.'),
    );
    expect(playerTraces).toHaveLength(6);
    for (const trace of playerTraces) {
      expect(trace.schemaVersion).toBe(4);
      const payload = trace.payload as Record<string, unknown>;
      expect(payload.roleId).toMatch(/^(coder|reviewer)$/);
      expect(payload.playerId).toBe(
        payload.roleId === 'coder' ? 'dev.coder' : 'dev.reviewer',
      );
      expect(payload).not.toHaveProperty('purpose');
    }
    const snapshot = runtime.exportSnapshot?.();
    expect(snapshot).toMatchObject({
      schemaVersion: 4,
      roleResumeTokens: {
        coder: 'coder-token-2',
        reviewer: 'reviewer-token-1',
      },
    });
    expect(JSON.stringify(snapshot)).not.toContain('dev.coder');
    expect(JSON.stringify(snapshot)).not.toContain('dev.reviewer');
    expect(JSON.stringify(snapshot)).not.toContain('GPT-5.6 Sol');
    expect(JSON.stringify(snapshot)).not.toContain('Claude Opus 5');
    // DECIDE-1 declares `coderProposal`, which DECIDE-4 relays to REVIEW, so
    // the machine context keeps both promoted proposals verbatim.
    const machineContext = (
      snapshot as unknown as { machine: { context: Record<string, unknown> } }
    ).machine.context;
    expect(machineContext).toMatchObject({
      coderProposal,
      reviewerProposal,
    });
    expect(statuses).toContain('START_DECIDE');
    expect(statuses).toContain(
      '⤷ coder: Coder is independently proposing a design for the topic.',
    );
    expect(statuses).toContain(
      '⤷ reviewer: Reviewer is independently proposing a design for the topic.',
    );
    expect(statuses).toContain(
      '⤷ coder: Coder synthesizes both proposals into the necessary DRs and/or spec items and commits the result as one new commit.',
    );
    expect(statuses).not.toContain(
      'The review playbook examines the decide-owned commit.',
    );

    const fsmPayloads = telemetry
      .filter(({ topic }) => topic === 'playbook.fsm.state')
      .map(({ payload }) => payload as Record<string, unknown>);
    const initial = fsmPayloads[0];
    expect(initial.from).toBeNull();
    expect(initial.previousState).toBeNull();
    expect(fsmPayloads).toContainEqual(
      expect.objectContaining({
        event: {
          type: 'START_DECIDE',
          callerTopic,
        },
      }),
    );

    await runtime.dispose();
  });

  it.each([
    ['missing', 'Committed proposal.'],
    ['glued', 'Committed proposal. Commit:deadbeef'],
    ['fenced', '```text\nCommit: deadbeef\n```'],
    ['quoted', '> Commit: deadbeef'],
    [
      'duplicated',
      'Committed proposal.\nCommit: old\nCommit: deadbeef',
    ],
    [
      'misleading',
      'This prose says Commit: definitely-not-the-repository-oid.',
    ],
  ])('ignores %s Commit prose under equal effect evidence', async (_label, output) => {
    const { runtime, result, nestedRequests } =
      await startWithCommitOutput(output);
    await expect(result).resolves.toMatchObject({
      outcome: 'suspended',
      state: { stateId: 'reviewCommit' },
    });
    expect(nestedRequests).toHaveLength(1);
    await runtime.dispose();
  });

  it('restarts both proposal branches with the exact interrupted topic', async () => {
    const playerCalls: PlayerCallRecord[] = [];
    const counts = new Map<string, number>();
    const ports = completePorts({
      callPlayer: async (roleId, prompt, _signal, options) => {
        playerCalls.push({ roleId, prompt, options: { ...options } });
        const count = (counts.get(roleId) ?? 0) + 1;
        counts.set(roleId, count);
        return {
          status: 'ok',
          resumeToken: `${roleId}-token-${count}`,
          finalText:
            count === 1
              ? `Need ${roleId} input`
              : roleId === 'coder' && count === 3
                ? 'Committed replacement proposal'
                : `${roleId} replacement proposal`,
        };
      },
      callJudge: async (prompt) => {
        if (isClassifierPrompt(prompt)) {
          return JSON.stringify({
            type: 'BOSS_INTERRUPT',
            targetId: 'independentProposals',
          });
        }
        if (
          sourceItemOf(prompt) === 'DECIDE-1' ||
          sourceItemOf(prompt) === 'DECIDE-2'
        ) {
          const match = prompt.match(/Need (coder|reviewer) input/);
          return match
            ? JSON.stringify({ guard: 'needsBossReply' })
            : JSON.stringify({ guard: 'proposed' });
        }
        return JSON.stringify({ guard: 'committed' });
      },
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'review-child',
      }),
    });
    const runtime = createPlaybookRuntime({});
    await runtime.init(session(ports));

    await expect(
      runtime.handleBossInput({ text: 'Old topic', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'quiescent' });
    expect(playerCalls).toHaveLength(2);

    await expect(
      runtime.handleBossInput({ text: 'New topic', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'suspended' });
    const restarted = playerCalls.slice(2, 4);
    expect(restarted.map(({ roleId }) => roleId).sort()).toEqual([
      'coder',
      'reviewer',
    ]);
    for (const call of restarted) {
      expect(call.prompt).toContain('> Original topic: New topic');
      expect(call.prompt).not.toContain('> Old topic');
      expect(call.options.resume).toBe(`${call.roleId}-token-1`);
    }

    await runtime.dispose();
  });

  it('rejects aliased parallel roles before a second host call', async () => {
    const hostCalls = vi.fn(
      (_roleId: string, _prompt: string, invocationSignal: AbortSignal) =>
        new Promise<{
          status: 'aborted';
        }>((resolve) => {
          invocationSignal.addEventListener(
            'abort',
            () => resolve({ status: 'aborted' }),
            { once: true },
          );
        }),
    );
    const telemetry: TelemetryRecord[] = [];
    const runtime = createPlaybookRuntime({});
    await runtime.init(
      session(
        completePorts({
          callPlayer: hostCalls,
          emitTelemetry: async (record) => {
            telemetry.push(record);
          },
        }),
        createPlayerSessionStore(),
        {
          coder: { playerId: 'dev.shared', promptIdentity: 'Coder' },
          reviewer: {
            playerId: 'dev.shared',
            promptIdentity: 'Reviewer',
          },
        },
      ),
    );

    await expect(
      runtime.handleBossInput({ text: 'Compare designs.', signal: signal() }),
    ).resolves.toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
    });
    expect(hostCalls).toHaveBeenCalledTimes(1);
    const collision = playbookTraces(telemetry).find(
      ({ type, payload }) =>
        type === 'player.call.finished' &&
        (payload as Record<string, unknown>).status === 'error',
    );
    expect(collision?.payload).toMatchObject({
      playerId: 'dev.shared',
      error: {
        message: 'simultaneous calls to player key dev.shared are not allowed',
      },
    });

    await runtime.dispose();
  });

  it('snapshots parallel questions with local-role askers', async () => {
    const runtime = createPlaybookRuntime({});
    const statuses: string[] = [];
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId) => ({
            status: 'ok',
            resumeToken: `${roleId}-thread`,
            finalText: `Need ${roleId} clarification`,
          }),
          callJudge: async (prompt) => {
            const roleId = prompt.includes('Need coder clarification')
              ? 'coder'
              : 'reviewer';
            return JSON.stringify({ guard: 'needsBossReply' });
          },
          emitStatus: async (message) => {
            statuses.push(message);
          },
        }),
      ),
    );
    await expect(
      runtime.handleBossInput({ text: 'Compare designs.', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'quiescent' });
    expect(runtime.exportSnapshot?.()).toMatchObject({
      schemaVersion: 4,
      roleResumeTokens: {
        coder: 'coder-thread',
        reviewer: 'reviewer-thread',
      },
      pendingBossQuestions: [
        {
          questionId: 'askCoderProposal',
          asker: { kind: 'role', roleId: 'coder' },
          question: 'Need coder clarification',
          sourceItem: 'DECIDE-1',
        },
        {
          questionId: 'askReviewerProposal',
          asker: { kind: 'role', roleId: 'reviewer' },
          question: 'Need reviewer clarification',
          sourceItem: 'DECIDE-2',
        },
      ],
    });
    expect(statuses).toEqual(
      expect.arrayContaining([
        'coder asks: Need coder clarification',
        '◆ awaiting Boss reply · askCoderProposal · coder · DECIDE-1',
        'reviewer asks: Need reviewer clarification',
        '◆ awaiting Boss reply · askReviewerProposal · reviewer · DECIDE-2',
      ]),
    );

    await runtime.dispose();
  });

  // PBRT-45: a question pends only while its authored reply-wait state is
  // active — the exported snapshot and the control view agree, and a branch
  // that was answered and completed drops out while its sibling still waits.
  it('counts a question as pending only in its own active authored wait', async () => {
    let coderCalls = 0;
    const runtime = createPlaybookRuntime({});
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId) => {
            if (roleId === 'coder') coderCalls += 1;
            return {
              status: 'ok',
              resumeToken: `${roleId}-thread`,
              finalText:
                roleId === 'coder' && coderCalls > 1
                  ? 'Coder proposal'
                  : `Need ${roleId} clarification`,
            };
          },
          callJudge: async (prompt) => {
            if (isClassifierPrompt(prompt)) {
              return JSON.stringify({
                type: 'BOSS_REPLY',
                questionId: 'askCoderProposal',
              });
            }
            return JSON.stringify({
              guard: prompt.includes('```\nCoder proposal\n```')
                ? 'proposed'
                : 'needsBossReply',
            });
          },
        }),
      ),
    );
    const pendingIds = () => ({
      snapshot: runtime
        .exportSnapshot?.()
        ?.pendingBossQuestions.map(({ questionId }) => questionId),
      view: runtime
        .describe?.()
        .pendingQuestions.map(({ questionId }) => questionId),
    });

    await expect(
      runtime.handleBossInput({ text: 'Compare designs.', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'quiescent' });
    expect(pendingIds()).toEqual({
      snapshot: ['askCoderProposal', 'askReviewerProposal'],
      view: ['askCoderProposal', 'askReviewerProposal'],
    });

    await expect(
      runtime.handleBossInput({ text: 'Use approach A.', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'quiescent' });
    // The compiled regions carry their own stable state ids, so they are
    // active states of the public snapshot beside their leaves.
    expect(runtime.exportSnapshot?.()?.state.activeStateIds).toEqual([
      'awaitReviewerProposalReply',
      'coderProposalRegion',
      'coderProposalStaged',
      'independentProposals',
      'reviewerProposalRegion',
    ]);
    expect(pendingIds()).toEqual({
      snapshot: ['askReviewerProposal'],
      view: ['askReviewerProposal'],
    });
    expect(coderCalls).toBe(2);

    await runtime.dispose();
  });

  it('drops an answered branch question from telemetry while its sibling still waits', async () => {
    const telemetry: TelemetryRecord[] = [];
    let coderCalls = 0;
    const runtime = createPlaybookRuntime({});
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId) => {
            if (roleId === 'coder') coderCalls += 1;
            return {
              status: 'ok',
              resumeToken: `${roleId}-thread`,
              finalText: `Need ${roleId} clarification`,
            };
          },
          callJudge: async (prompt) => {
            if (isClassifierPrompt(prompt)) {
              return JSON.stringify({
                type: 'BOSS_REPLY',
                questionId: 'askCoderProposal',
              });
            }
            const roleId = prompt.includes('Need coder clarification')
              ? 'coder'
              : 'reviewer';
            return JSON.stringify({ guard: 'needsBossReply' });
          },
          emitTelemetry: async (record) => {
            telemetry.push(record);
          },
        }),
      ),
    );

    await runtime.handleBossInput({ text: 'Compare designs.', signal: signal() });
    const parkedPayloads = telemetry.filter(
      ({ topic }) => topic === 'playbook.fsm.state',
    ).length;

    // Boss answers the coder's question; the reviewer's stays open. Every
    // transition of the resumed turn — the branch re-entering its player
    // state included — reports only the question still awaiting its reply,
    // never the answered one riding the context for the resumed prompt.
    await runtime.handleBossInput({
      text: 'Use approach A.',
      signal: signal(),
    });
    const resumedPayloads = telemetry
      .filter(({ topic }) => topic === 'playbook.fsm.state')
      .slice(parkedPayloads)
      .map(({ payload }) => payload as Record<string, unknown>);
    expect(resumedPayloads.length).toBeGreaterThan(1);
    const resumeTransition = resumedPayloads[0] as {
      pendingBossQuestions?: Array<{ questionId: string }>;
    };
    expect(
      resumeTransition.pendingBossQuestions?.map(
        ({ questionId }) => questionId,
      ),
    ).toEqual(['askReviewerProposal']);

    // The resumed coder asked again, so the turn parks with two genuinely
    // pending questions — the snapshot and the final transition agree.
    const parkedAgain = resumedPayloads.at(-1) as {
      pendingBossQuestions?: Array<{ questionId: string }>;
    };
    expect(
      parkedAgain.pendingBossQuestions?.map(({ questionId }) => questionId),
    ).toEqual(expect.arrayContaining(['askCoderProposal', 'askReviewerProposal']));
    expect(coderCalls).toBe(2);
    expect(
      runtime.exportSnapshot?.()?.pendingBossQuestions?.map(
        ({ questionId }) => questionId,
      ),
    ).toEqual(['askCoderProposal', 'askReviewerProposal']);

    await runtime.dispose();
  });
});

describe('DECIDE governed adjudicator prompt', () => {
  it('asks the governed judge only for the fields it owns', async () => {
    // The shared engine's regression (src/role-runtime-transition.test.ts):
    // a judge shown the authored "Output shall include `reviewerProposal:
    // <verbatim final text>`" clause verbatim returned the presentation-owned
    // field, the reconciler rejected it as a structural error, and the single
    // correction was spent on a self-inflicted defect. DECIDE's former
    // runtime built its own prompt with the same flaw; DECIDE now adjudicates
    // through the shared engine, whose prompt renders every arm that way.
    const judgePrompts: string[] = [];
    const playerPrompts: string[] = [];
    const nestedRequests: PlaybookCallRequest[] = [];
    let coderCalls = 0;
    const host = createTestEffectHost();
    const runtime = createPlaybookRuntime({}, host);
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId, prompt) => {
            playerPrompts.push(prompt);
            if (roleId === 'reviewer') {
              return { status: 'ok', finalText: 'Reviewer proposal' };
            }
            coderCalls += 1;
            return {
              status: 'ok',
              finalText:
                coderCalls === 1 ? 'Coder proposal' : 'Committed proposal',
            };
          },
          callJudge: async (prompt) => {
            judgePrompts.push(prompt);
            return judgeReply(prompt);
          },
          callPlaybook: async (request) => {
            nestedRequests.push(request);
            return { state: 'suspended', childSessionId: 'review-child' };
          },
        }),
      ),
    );

    await expect(
      runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      outcome: 'suspended',
      state: { stateId: 'reviewCommit' },
    });

    // One judge per governed boundary: a guard-only reply resolves each arm
    // without spending the corrective re-ask.
    expect(judgePrompts).toHaveLength(3);
    const promptFor = (sourceItem: string): string => {
      const prompt = judgePrompts.find((candidate) =>
        sourceItemOf(candidate) === sourceItem,
      );
      if (prompt === undefined) {
        throw new Error(`no judge prompt for ${sourceItem}`);
      }
      return prompt;
    };
    for (const prompt of judgePrompts) {
      expect(prompt).not.toContain('Output shall include');
      expect(prompt).toContain(
        "- `needsBossReply` — The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone.\n" +
          '  Reply exactly: { "guard": "needsBossReply" }\n' +
          '  Runtime-supplied, do not include: `question` (presentation-owned)',
      );
      expect(prompt).toContain(
        'A field listed as runtime-supplied is owned by presentation, effect, or runtime evidence; the runtime fills it itself, and a reply that includes one is structurally invalid.',
      );
    }
    expect(promptFor('DECIDE-1')).toContain(
      '- `proposed` — Coder affirmatively provided a complete design proposal; a progress report, status update, or promise of a later proposal supports no proposal outcome.\n' +
        '  Reply exactly: { "guard": "proposed" }\n' +
        '  Runtime-supplied, do not include: `coderProposal` (presentation-owned)',
    );
    expect(promptFor('DECIDE-2')).toContain(
      '- `proposed` — Reviewer affirmatively provided a complete design proposal; a progress report, status update, or promise of a later proposal supports no proposal outcome.\n' +
        '  Reply exactly: { "guard": "proposed" }\n' +
        '  Runtime-supplied, do not include: `reviewerProposal` (presentation-owned)',
    );
    expect(promptFor('DECIDE-3')).toContain(
      '- `committed` — Coder synthesized the proposals into the necessary DRs and/or spec items and committed the result as one new commit.\n' +
        '  Reply exactly: { "guard": "committed" }\n' +
        '  Runtime-supplied, do not include: `coderOutput` (presentation-owned), `latestCommit` (effect-owned)',
    );

    expect(
      host
        .readEffectLedger()
        .boundaries.map(
          ({ sourceStateId, semanticCandidate, correctionBudget }) => ({
            sourceStateId,
            semanticCandidate,
            correctionBudget,
          }),
        )
        .sort((left, right) =>
          left.sourceStateId.localeCompare(right.sourceStateId),
        ),
    ).toEqual([
      {
        sourceStateId: 'askCoderProposal',
        semanticCandidate: { guard: 'proposed' },
        correctionBudget: { limit: 1, spent: false },
      },
      {
        sourceStateId: 'askReviewerProposal',
        semanticCandidate: { guard: 'proposed' },
        correctionBudget: { limit: 1, spent: false },
      },
      {
        sourceStateId: 'synthesizeCommit',
        semanticCandidate: { guard: 'committed' },
        correctionBudget: { limit: 1, spent: false },
      },
    ]);
    // The runtime supplies the omitted fields itself: each presentation
    // field from the player's final text and `latestCommit` from the merge
    // receipt's exact OID.
    expect(playerPrompts).toHaveLength(3);
    expect(playerPrompts[2]).toContain(
      "> Reviewer's independent proposal: Reviewer proposal",
    );
    expect(nestedRequests).toHaveLength(1);
    expect(nestedRequests[0].text).toContain(
      `> Review scope: the \`decide\`-owned commit ${DEFAULT_COMMIT_OID} and its resulting repository state.`,
    );
    expect(nestedRequests[0].text).toContain(
      "> Coder's independent proposal: Coder proposal",
    );
    expect(nestedRequests[0].text).toContain(
      '> Coder output: Committed proposal',
    );
    await runtime.dispose();
  });
});

describe('DECIDE accepted-outcome consumer', () => {
  it.each(['coder', 'reviewer'] as const)(
    'publishes executed parallel outcomes when %s finishes first and drains them before settlement',
    async (firstRole) => {
      const secondRole = firstRole === 'coder' ? 'reviewer' : 'coder';
      const telemetry: TelemetryRecord[] = [];
      const statuses: string[] = [];
      const acceptedObserved = deferred<void>();
      const releaseAccepted = deferred<void>();
      const coderProposal = deferred<PlayerResult>();
      const reviewerProposal = deferred<PlayerResult>();
      let coderCalls = 0;
      let proposalCalls = 0;
      let settled = false;
      const ports = completePorts({
        callPlayer: async (roleId) => {
          if (roleId === 'reviewer') {
            proposalCalls += 1;
            return reviewerProposal.promise;
          }
          coderCalls += 1;
          if (coderCalls === 1) {
            proposalCalls += 1;
            return coderProposal.promise;
          }
          return {
            status: 'ok',
            finalText: 'Committed proposal',
          };
        },
        callJudge: async (prompt) => judgeReply(prompt),
        callPlaybook: async () => ({
          state: 'suspended',
          childSessionId: 'review-child',
        }),
        emitStatus: async (message) => {
          statuses.push(message);
        },
        emitTelemetry: async (record) => {
          telemetry.push(record);
          if (
            record.topic === 'playbook.trace' &&
            (record.payload as { type?: string }).type === 'outcome.accepted' &&
            !settled
          ) {
            acceptedObserved.resolve();
            await releaseAccepted.promise;
          }
        },
      });
      const runtime = createAcceptedOutcomeDecideRuntime();
      await runtime.init(session(ports));

      const running = runtime
        .handleBossInput({ text: 'Choose the durable design.', signal: signal() })
        .then((result) => {
          settled = true;
          return result;
        });
      await vi.waitFor(() => {
        expect(proposalCalls).toBe(2);
      });
      const proposals = { coder: coderProposal, reviewer: reviewerProposal };
      proposals[firstRole].resolve({
        status: 'ok',
        finalText: `${firstRole} proposal`,
      });
      await Promise.resolve();

      expect(settled).toBe(false);
      expect(
        playbookTraces(telemetry).filter(
          ({ type }) => type === 'outcome.accepted',
        ),
      ).toEqual([]);
      expect(statuses.some((status) => status.startsWith('→ '))).toBe(false);
      proposals[secondRole].resolve({
        status: 'ok',
        finalText: `${secondRole} proposal`,
      });
      await acceptedObserved.promise;
      expect(settled).toBe(false);
      expect(statuses.some((status) => status.startsWith('→ '))).toBe(false);
      releaseAccepted.resolve();
      await expect(running).resolves.toMatchObject({ outcome: 'suspended' });

      const acceptedTraces = playbookTraces(telemetry).filter(
        ({ type }) => type === 'outcome.accepted',
      );
      expect(acceptedTraces).toHaveLength(3);
      const proposalTrace = (roleId: 'coder' | 'reviewer', first: boolean) => ({
        schemaVersion: 4,
        payload: {
          source:
            roleId === 'coder' ? 'askCoderProposal' : 'askReviewerProposal',
          target: first
            ? roleId === 'coder'
              ? 'coderProposalStaged'
              : 'reviewerProposalStaged'
            : 'synthesizeCommit',
          acceptedOutcome: 'proposed',
        },
      });
      expect(
        acceptedTraces.map(({ schemaVersion, payload }) => ({
          schemaVersion,
          payload,
        })),
      ).toEqual([
        proposalTrace(firstRole, true),
        proposalTrace(secondRole, false),
        {
          schemaVersion: 4,
          payload: {
            source: 'synthesizeCommit',
            target: 'reviewCommit',
            acceptedOutcome: 'committed',
          },
        },
      ]);
      expect(statuses.filter((status) => status === '→ proposed')).toHaveLength(
        2,
      );
      expect(statuses.filter((status) => status === '→ committed')).toHaveLength(
        1,
      );
      await runtime.dispose();
    },
  );

  it('publishes no accepted outcome when DECIDE selects its fallback arm', async () => {
    const telemetry: TelemetryRecord[] = [];
    const statuses: string[] = [];
    const runtime = createAcceptedOutcomeDecideRuntime();
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId) => ({
            status: 'ok',
            finalText: `${roleId} proposal`,
          }),
          callJudge: async () =>
            JSON.stringify({ guard: 'needsBossReply', question: 42 }),
          emitStatus: async (message) => {
            statuses.push(message);
          },
          emitTelemetry: async (record) => {
            telemetry.push(record);
          },
        }),
      ),
    );

    await expect(
      runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
    });
    expect(
      playbookTraces(telemetry).filter(
        ({ type }) => type === 'outcome.accepted',
      ),
    ).toEqual([]);
    expect(statuses.some((status) => status.startsWith('→ '))).toBe(false);
    // Unchanged receipts permit the ordinary failure path, but the parallel
    // proposals have no single saved invocation to retry (recovery-3).
    expect(runtime.describe?.().actions).toEqual([]);
    expect(runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
    await runtime.dispose();
  });

  it.each([
    ['proposal', 'concurrent-or-foreign-change', 2, 'proposed'],
    ['proposal', 'observation-ambiguous', 2, 'proposed'],
    ['merge', 'worktree-only-change', 3, 'committed'],
    ['merge', 'observation-ambiguous', 3, 'committed'],
  ] as const)(
    'parks a %s outcome under %s evidence without another player call',
    async (boundary, classification, expectedPlayerCalls, rejectedOutcome) => {
      const statuses: string[] = [];
      let coderCalls = 0;
      let reviewCalls = 0;
      const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async (roleId) => {
        if (roleId === 'reviewer') {
          return { status: 'ok', finalText: 'Reviewer proposal' };
        }
        coderCalls += 1;
        return {
          status: 'ok',
          finalText:
            coderCalls === 1 ? 'Coder proposal' : 'Committed proposal',
        };
      });
      const host = createTestEffectHost({
        ...(boundary === 'proposal'
          ? { cohortClassifications: [classification] }
          : { exclusiveClassifications: [classification] }),
      });
      const runtime = createLinkedPlaybookRuntime({
        configuredOptions: {},
        hostCapabilities: host.hostCapabilities,
      });
      await runtime.init(
        session(
          completePorts({
            callPlayer,
            callJudge: async (prompt) => judgeReply(prompt),
            callPlaybook: async () => {
              reviewCalls += 1;
              return { state: 'suspended', childSessionId: 'review-child' };
            },
            emitStatus: async (message) => {
              statuses.push(message);
            },
          }),
        ),
      );

      await expect(
        runtime.handleBossInput({
          text: 'Choose the durable design.',
          signal: signal(),
        }),
      ).resolves.toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      expect(callPlayer).toHaveBeenCalledTimes(expectedPlayerCalls);
      expect(reviewCalls).toBe(0);
      expect(statuses).not.toContain(`→ ${rejectedOutcome}`);
      const unresolvedView = runtime.describe?.();
      expect(unresolvedView).not.toHaveProperty('stateDescription');
      expect(unresolvedView?.pendingQuestions).toEqual([]);
      expect(unresolvedView?.actions).toEqual([
        {
          id: 'reconcile:unresolved-effect',
          label: 'Retry unresolved effect reconciliation',
          // DR-063 §3: re-reading the host ledger over a complete
          // receipt resolves nothing, so the control says so.
          standing: 'no-op',
          reason: 'receipt-complete',
        },
        {
          id: 'abandon:unresolved-effect',
          label: 'Abandon unresolved workflow attempt',
          standing: 'ready',
        },
      ]);
      expect(runtime.unresolvedEffectEnvelopes?.()).toHaveLength(
        boundary === 'proposal' ? 2 : 1,
      );

      await expect(
        runtime.apply?.({
          actionId: 'reconcile:unresolved-effect',
          key: 'retry-unresolved-effect',
          signal: signal(),
        }),
      ).resolves.toMatchObject({
        disposition: 'executed',
        run: { outcome: 'no-action', state: { stateId: 'failed' } },
      });
      expect(callPlayer).toHaveBeenCalledTimes(expectedPlayerCalls);
      expect(reviewCalls).toBe(0);

      const unresolvedState = runtime.describe?.().state;
      const abandonment = await runtime.apply?.({
        actionId: 'abandon:unresolved-effect',
        key: 'abandon-unresolved-effect',
        signal: signal(),
      });
      expect(abandonment).toEqual({
        disposition: 'executed',
        run: { outcome: 'unresolved-effect', state: unresolvedState },
      });
      if (abandonment?.disposition === 'executed') {
        expect(Object.keys(abandonment.run).sort()).toEqual([
          'outcome',
          'state',
        ]);
      }
      expect(callPlayer).toHaveBeenCalledTimes(expectedPlayerCalls);
      expect(reviewCalls).toBe(0);
      await runtime.dispose();
    },
  );
});

describe('DECIDE automatic-replay effect fence', () => {
  it.each([
    ['an unchanged exact receipt', 'unchanged', true],
    [
      'a nonzero exact receipt',
      'concurrent-or-foreign-change',
      false,
    ],
  ] as const)(
    'permits empty-ok correction under %s only when durably unchanged',
    async (_label, classification, expectedCorrection) => {
      let coderCalls = 0;
      let reviewCalls = 0;
      const ports = completePorts({
        callPlayer: async (roleId) => {
          if (roleId === 'reviewer') {
            return {
              status: 'ok',
              finalText: 'Reviewer proposal',
            };
          }
          coderCalls += 1;
          return {
            status: 'ok',
            finalText:
              coderCalls === 1
                ? ''
                : coderCalls === 2
                  ? 'Coder proposal'
                  : 'Committed proposal',
          };
        },
        callJudge: async (prompt) => judgeReply(prompt),
        callPlaybook: async () => {
          reviewCalls += 1;
          return { state: 'suspended', childSessionId: 'review-child' };
        },
      });
      const host = createTestEffectHost({
        sessionId: REPLAY_SESSION_ID,
        cohortClassifications: [classification],
      });
      const runtime = createLinkedPlaybookRuntime({
        configuredOptions: {},
        hostCapabilities: host.hostCapabilities,
      });
      await runtime.init(replaySession(ports));

      const result = await runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      });

      if (expectedCorrection) {
        expect(result).toMatchObject({ outcome: 'suspended' });
        expect(coderCalls).toBe(3);
        expect(reviewCalls).toBe(1);
      } else {
        expect(result).toMatchObject({
          outcome: 'failed',
          state: { stateId: 'failed' },
          error: {
            message: expect.stringContaining(
              'repository-disposition-mismatch',
            ),
          },
        });
        expect(coderCalls).toBe(1);
        expect(reviewCalls).toBe(0);
      }

      await runtime.dispose();
    },
  );

  it.each([
    ['an all-unchanged host attempt', 'unchanged', true],
    [
      'a nonzero host attempt',
      'concurrent-or-foreign-change',
      false,
    ],
  ] as const)(
    'permits failed-state restart under %s only when the whole attempt is safe',
    async (_label, classification, expectedRestart) => {
      let firstAttemptCalls = 0;
      let playerCalls = 0;
      let attemptNumber = 1;
      const ports = completePorts({
        callPlayer: async () => {
          playerCalls += 1;
          if (attemptNumber === 1) {
            firstAttemptCalls += 1;
          }
          return {
            status: 'error',
            error: `attempt ${attemptNumber} failed`,
          };
        },
      });
      const host = createTestEffectHost({
        sessionId: REPLAY_SESSION_ID,
        cohortClassifications: [classification],
      });
      const runtime = createLinkedPlaybookRuntime({
        configuredOptions: {},
        hostCapabilities: host.hostCapabilities,
      });
      await runtime.init(replaySession(ports));
      await expect(
        runtime.handleBossInput({ text: 'First topic.', signal: signal() }),
      ).resolves.toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      expect(firstAttemptCalls).toBe(2);
      const callsBeforeRetry = playerCalls;
      attemptNumber = 2;

      const retry = await runtime.handleBossInput({
        text: 'Try a new topic.',
        signal: signal(),
      });

      if (expectedRestart) {
        expect(retry).toMatchObject({
          outcome: 'failed',
          state: { stateId: 'failed' },
        });
        expect(playerCalls).toBeGreaterThan(callsBeforeRetry);
      } else {
        expect(retry).toMatchObject({
          outcome: 'no-action',
          state: { stateId: 'failed' },
        });
        expect(playerCalls).toBe(callsBeforeRetry);
      }

      await runtime.dispose();
    },
  );

  // Both the saved-step retry and the authored synthesis jump keep the
  // completed proposals. Changed repository evidence forbids both.
  it.each([
    ['saved-step retry', 'unchanged', true, 'retry:step'],
    ['authored jump', 'unchanged', true, 'jump:synthesizeCommit'],
    ['changed work', 'one-descendant-commit', false, 'retry:step'],
  ] as const)(
    'preserves the completed proposals when handling %s after a failed merge',
    async (_label, classification, expectedJump, actionId) => {
      const calls: PlayerCallRecord[] = [];
      let coderCalls = 0;
      const host = createTestEffectHost({
        exclusiveClassifications: [classification],
      });
      const runtime = createPlaybookRuntime({}, host);
      await runtime.init(
        session(
          completePorts({
            callPlayer: async (roleId, prompt, _signal, options) => {
              calls.push({ roleId, prompt, options: { ...options } });
              if (roleId === 'reviewer') {
                return { status: 'ok', finalText: 'Reviewer proposal' };
              }
              coderCalls += 1;
              return coderCalls === 1
                ? { status: 'ok', finalText: 'Coder proposal' }
                : coderCalls === 2
                  ? { status: 'error', error: 'merge agent stopped' }
                  : { status: 'ok', finalText: 'Committed proposal' };
            },
            callJudge: async (prompt) => judgeReply(prompt),
            callPlaybook: async () => ({
              state: 'suspended',
              childSessionId: 'review-child',
            }),
          }),
        ),
      );

      await expect(
        runtime.handleBossInput({
          text: 'Choose the durable design.',
          signal: signal(),
        }),
      ).resolves.toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      const actionIds = runtime.describe?.().actions.map(({ id }) => id);
      if (!expectedJump) {
        expect(actionIds).not.toContain('jump:synthesizeCommit');
        expect(actionIds?.some((id) => id.startsWith('retry:'))).toBe(false);
        await runtime.dispose();
        return;
      }
      expect(actionIds).toEqual(['retry:step', 'jump:synthesizeCommit']);
      await expect(
        runtime.apply?.({
          actionId,
          key: 'rerun-synthesis',
          signal: signal(),
        }),
      ).resolves.toMatchObject({
        disposition: 'executed',
        run: { outcome: 'suspended', state: { stateId: 'reviewCommit' } },
      });
      // Only the synthesis re-ran, still carrying Reviewer's promoted proposal.
      expect(calls).toHaveLength(4);
      expect(calls.slice(2).map(({ roleId }) => roleId)).toEqual([
        'coder',
        'coder',
      ]);
      expect(calls.at(-1)?.prompt).toContain(
        "> Reviewer's independent proposal: Reviewer proposal",
      );
      await runtime.dispose();
    },
  );
});

describe('DECIDE deferred effect continuation', () => {
  function stagedFixture(
    harness = createDeferredRepositoryHarness(),
  ) {
    const playerSessions = createPlayerSessionStore();
    const playerCalls: PlayerCallRecord[] = [];
    const statuses: string[] = [];
    let coderCalls = 0;
    let reviewerCalls = 0;
    let judgeCalls = 0;
    const ports = completePorts({
      callPlayer: async (roleId, prompt, _signal, options) => {
        playerCalls.push({ roleId, prompt, options: { ...options } });
        if (roleId === 'reviewer') {
          reviewerCalls += 1;
          return {
            status: 'ok',
            resumeToken: `reviewer-token-${reviewerCalls}`,
            finalText: 'Reviewer proposal',
          };
        }
        coderCalls += 1;
        const finalText =
          coderCalls === 1
            ? 'Coder proposal'
            : coderCalls === 2
              ? 'Approve this checkpoint?'
              : coderCalls === 3
                ? 'Approve the second checkpoint?'
                : 'Committed proposal';
        harness.recordPlayerFinalText(finalText);
        return {
          status: 'ok',
          resumeToken: `coder-token-${coderCalls}`,
          finalText,
        };
      },
      callJudge: async (prompt) => {
        judgeCalls += 1;
        if (isClassifierPrompt(prompt)) {
          if (prompt.includes('Not an answer')) {
            return JSON.stringify({ type: 'NO_ACTION' });
          }
          if (prompt.includes('Take a new direction')) {
            return JSON.stringify({
              type: 'BOSS_INTERRUPT',
              targetId: 'independentProposals',
            });
          }
          return JSON.stringify({
            type: 'BOSS_REPLY',
            questionId: 'synthesizeCommit',
          });
        }
        if (sourceItemOf(prompt) === 'DECIDE-1') {
          return JSON.stringify({ guard: 'proposed' });
        }
        if (sourceItemOf(prompt) === 'DECIDE-2') {
          return JSON.stringify({ guard: 'proposed' });
        }
        if (judgedOutput(prompt).includes('Approve the second checkpoint?')) {
          return JSON.stringify({ guard: 'needsBossReply' });
        }
        if (judgedOutput(prompt).includes('Approve this checkpoint?')) {
          return JSON.stringify({ guard: 'needsBossReply' });
        }
        return JSON.stringify({ guard: 'committed' });
      },
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'review-child',
      }),
      emitStatus: async (message) => {
        statuses.push(message);
      },
    });
    const runtime = createLinkedPlaybookRuntime({
      configuredOptions: {},
      hostCapabilities: harness.hostCapabilities,
    });
    return {
      harness,
      playerSessions,
      playerCalls,
      statuses,
      runtime,
      counts: () => ({ coderCalls, reviewerCalls, judgeCalls }),
      init: () =>
        runtime.init({ ...replaySession(ports), playerSessions }),
      restore: (snapshot: PlaybookRuntimeSnapshot) =>
        runtime.restore?.(
          { ...replaySession(ports), playerSessions },
          snapshot,
        ),
    };
  }

  it("binds the player identity and continues with the store's current token", async () => {
    const fixture = stagedFixture();
    await fixture.init();

    await expect(
      fixture.runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      outcome: 'quiescent',
      state: { stateId: 'awaitBossReply' },
    });
    const firstLedger = fixture.harness.readEffectLedger();
    const operationId = firstLedger.logicalOperations[0]?.operationId;
    expect(operationId).toMatch(/^[0-9a-f-]{36}$/);
    // PBRT-69: the durable binding names the player, never its token.
    expect(firstLedger.logicalOperations[0]).toMatchObject({
      originalBaseline: REPLAY_BASELINE,
      pendingQuestion: { question: 'Approve this checkpoint?' },
      playerContinuation: { v: 1, playerId: 'coder' },
    });
    expect(fixture.statuses).toContain(
      'coder asks: Approve this checkpoint?',
    );

    const callsBeforeInvalid = fixture.playerCalls.length;
    const ledgerBeforeInvalid = JSON.stringify(firstLedger);
    await expect(
      fixture.runtime.handleBossInput({
        text: 'Not an answer',
        signal: signal(),
      }),
    ).resolves.toMatchObject({ outcome: 'no-action' });
    expect(fixture.playerCalls).toHaveLength(callsBeforeInvalid);
    expect(JSON.stringify(fixture.harness.readEffectLedger())).toBe(
      ledgerBeforeInvalid,
    );

    // PBRT-69: the token-free binding names the player; the resume token
    // is the one the player session store holds when the continuation runs.
    fixture.playerSessions.update('coder', 'foreign-token');
    await expect(
      fixture.runtime.handleBossInput({
        text: 'Yes, continue.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      outcome: 'quiescent',
      state: { stateId: 'awaitBossReply' },
    });
    expect(fixture.playerCalls.at(-1)?.options.resume).toBe('foreign-token');
    const repeated = fixture.harness.readEffectLedger();
    expect(repeated.logicalOperations[0]).toMatchObject({
      operationId,
      originalBaseline: REPLAY_BASELINE,
      pendingQuestion: { question: 'Approve the second checkpoint?' },
      playerContinuation: { v: 1, playerId: 'coder' },
    });
    expect(repeated.logicalOperations[0]?.boundaryIds).toHaveLength(2);

    await expect(
      fixture.runtime.handleBossInput({
        text: 'Yes, finish.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({ outcome: 'suspended' });
    expect(fixture.playerCalls.at(-1)?.options.resume).toBe('coder-token-3');
    const continuations = fixture.playerCalls.filter(
      ({ roleId }) => roleId === 'coder',
    ).slice(2);
    expect(continuations).toHaveLength(2);
    for (const call of continuations) {
      for (const prompt of [call.prompt, call.options.freshPrompt].filter(
        (value) => value !== undefined,
      )) {
        expect(prompt).toContain('> Original topic: Choose the durable design.');
        expect(prompt).toContain(
          "> Reviewer's independent proposal: Reviewer proposal",
        );
      }
    }
    const finalLedger = fixture.harness.readEffectLedger();
    expect(finalLedger.logicalOperations[0]).toMatchObject({
      operationId,
      logicalReceipt: {
        classification: 'one-descendant-commit',
        baseline: REPLAY_BASELINE,
      },
    });
    expect(finalLedger.logicalOperations[0]?.boundaryIds).toHaveLength(3);
    expect(
      fixture.harness.calls
        .filter(({ mode }) => mode === 'continue')
        .map(({ operationId: id }) => id),
    ).toEqual([operationId, operationId]);

    await fixture.runtime.dispose();
  });

  it('ends the deferred continuation with the pre-existing changes of its baseline', async () => {
    const block = [
      '> Uncommitted changes present before this call, belonging to the Boss:',
      '> - modified: notes.md',
      "> Leave them exactly as they are unless the task or the Boss's request requires building on them; never revert or delete them; when you commit any of them, name them in your final report.",
    ].join('\n');
    const fixture = stagedFixture(
      createDeferredRepositoryHarness({
        baseline: { 'notes.md': { kind: 'ordinary', xy: '.M' } },
      }),
    );
    await fixture.init();
    await expect(
      fixture.runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({ state: { stateId: 'awaitBossReply' } });
    await expect(
      fixture.runtime.handleBossInput({
        text: 'Yes, continue.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({ state: { stateId: 'awaitBossReply' } });

    expect(fixture.playerCalls).toHaveLength(4);
    for (const call of fixture.playerCalls.slice(0, 2)) {
      expect(call.prompt).not.toContain(
        'Uncommitted changes present before this call',
      );
    }
    const [merge, continuation] = fixture.playerCalls.slice(2);
    expect(merge.prompt.endsWith(`\n\n${block}`)).toBe(true);
    expect(continuation.prompt.endsWith(`\n\n${block}`)).toBe(true);
    expect(continuation.options.freshPrompt?.endsWith(`\n\n${block}`)).toBe(
      true,
    );
    await fixture.runtime.dispose();
  });

  it('publishes no advanced question state when a durable completion rejects', async () => {
    // PBRT-73: a deferred settlement the host did not durably acknowledge
    // is indeterminate, so the runtime closes every state surface until the
    // host recovers its write-ahead record instead of rewinding.
    const bindFailure = stagedFixture();
    bindFailure.harness.failNextBindCompletion();
    await bindFailure.init();
    await expect(
      bindFailure.runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      }),
    ).rejects.toThrow('injected deferred bind completion failure');
    expect(bindFailure.statuses).not.toContain(
      'coder asks: Approve this checkpoint?',
    );
    expect(bindFailure.runtime.exportSnapshot?.()).toBeUndefined();
    await bindFailure.runtime.dispose();

    const continuationFailure = stagedFixture();
    await continuationFailure.init();
    await continuationFailure.runtime.handleBossInput({
      text: 'Choose the durable design.',
      signal: signal(),
    });
    const statusesBeforeContinuation = continuationFailure.statuses.length;
    continuationFailure.harness.failNextContinuationCompletion();
    await expect(
      continuationFailure.runtime.handleBossInput({
        text: 'Yes, continue.',
        signal: signal(),
      }),
    ).rejects.toThrow('injected deferred continuation completion failure');
    expect(continuationFailure.runtime.exportSnapshot?.()).toBeUndefined();
    expect(
      continuationFailure.statuses.slice(statusesBeforeContinuation),
    ).not.toContain('coder asks: Approve the second checkpoint?');
    await continuationFailure.runtime.dispose();
  });

  it('parks mismatches and exits, then restores only the exact saved wait', async () => {
    const fixture = stagedFixture();
    await fixture.init();
    await fixture.runtime.handleBossInput({
      text: 'Choose the durable design.',
      signal: signal(),
    });
    const callsAtWait = fixture.playerCalls.length;
    fixture.harness.setCheckpointMatches(false);

    await expect(
      fixture.runtime.handleBossInput({
        text: 'Yes, continue.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      outcome: 'no-action',
      state: { stateId: 'awaitBossReply' },
    });
    expect(fixture.playerCalls).toHaveLength(callsAtWait);
    expect(fixture.runtime.exportSnapshot?.()?.pendingBossQuestions).toEqual(
      [],
    );
    expect(
      fixture.harness.readEffectLedger().logicalOperations[0],
    ).toMatchObject({
      checkpointRestorationEligible: true,
      pendingQuestion: { question: 'Approve this checkpoint?' },
      playerContinuation: { v: 1, playerId: 'coder' },
    });

    const parkedSnapshot = fixture.runtime.exportSnapshot?.();
    expect(parkedSnapshot).toBeDefined();
    await fixture.runtime.dispose();

    const restoredFixture = stagedFixture(fixture.harness);
    await restoredFixture.restore(parkedSnapshot!);
    const beforeRestore = restoredFixture.counts();
    await expect(
      restoredFixture.runtime.apply?.({
        actionId: 'reconcile:unresolved-effect',
        key: 'restore-deferred-checkpoint',
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      disposition: 'executed',
      run: {
        outcome: 'quiescent',
        state: { stateId: 'awaitBossReply' },
      },
    });
    expect(restoredFixture.counts()).toEqual(beforeRestore);
    expect(
      restoredFixture.runtime.exportSnapshot?.()?.pendingBossQuestions,
    ).toMatchObject([
      {
        questionId: 'synthesizeCommit',
        question: 'Approve this checkpoint?',
      },
    ]);

    await restoredFixture.runtime.handleBossInput({
      text: 'Take a new direction',
      signal: signal(),
    });
    expect(restoredFixture.playerCalls).toHaveLength(0);
    const parked = fixture.harness.readEffectLedger().logicalOperations[0];
    expect(parked).not.toHaveProperty('pendingQuestion');
    expect(parked).not.toHaveProperty('playerContinuation');
    expect(parked).not.toHaveProperty('checkpoint');
    expect(
      restoredFixture.runtime.exportSnapshot?.()?.pendingBossQuestions,
    ).toEqual([]);

    await restoredFixture.runtime.dispose();
  });
});

describe('DECIDE suspended REVIEW persistence', () => {
  it.each([
    ['framed review', 'done'],
    ['legacy review with clean approval', 'done'],
    ['legacy review with a findings report', 'reportedReviewFailure'],
  ] as const)('restores a suspended %s without replay and resumes its trace once', async (mode, stateId) => {
    const {
      runtime: source,
      request,
      telemetry: sourceTelemetry,
      host,
    } = await runToReview();
    const snapshot = source.exportSnapshot?.();
    if (
      snapshot?.schemaVersion !== 4 ||
      snapshot.suspendedCall === undefined
    ) {
      throw new Error('DECIDE did not export its suspended REVIEW call');
    }
    expect(snapshot.suspendedCall).toEqual({
      ...request,
      stateId: 'reviewCommit',
      childSessionId: 'review-child',
      turnId: 1,
      effectBoundaryPrefixSequence: 0,
    });
    expect(snapshot.state).toMatchObject({
      stateId: 'reviewCommit',
      status: 'active',
      quiescent: true,
      tags: expect.arrayContaining(['playbook.suspended']),
    });

    const roundTripped = JSON.parse(
      JSON.stringify(snapshot),
    ) as PlaybookRuntimeSnapshot;
    const savedCall = roundTripped.suspendedCall;
    if (savedCall === undefined) throw new Error('The copied REVIEW call is missing');
    if (mode !== 'framed review') {
      const ordinaryRequest = decodeReviewHandoff('review', request.text).request;
      const machine = roundTripped.machine as unknown as {
        context: { reviewHandoff?: unknown };
        children: Record<string, { snapshot: { input?: { text?: string } } }>;
      };
      const invocation = Object.values(machine.children).find(
        ({ snapshot }) => snapshot.input?.text === request.text,
      );
      if (invocation?.snapshot.input === undefined) {
        throw new Error('The persisted REVIEW actor has no matching input');
      }
      delete machine.context.reviewHandoff;
      invocation.snapshot.input.text = ordinaryRequest;
      roundTripped.suspendedCall = { ...savedCall, text: ordinaryRequest };
    }
    const nestedRequests: PlaybookCallRequest[] = [];
    const restoredStatuses: string[] = [];
    const restoredTelemetry: TelemetryRecord[] = [];
    const restored = createPlaybookRuntime({}, host);
    const restoredPorts = completePorts({
      callPlaybook: async (nestedRequest) => {
        nestedRequests.push(nestedRequest);
        throw new Error('restore must not restart REVIEW');
      },
      emitStatus: async (message) => {
        restoredStatuses.push(message);
      },
      emitTelemetry: async (record) => {
        restoredTelemetry.push(record);
      },
    });
    if (!restored.restore) throw new Error('DECIDE restore is unavailable');
    await restored.restore(session(restoredPorts), roundTripped);

    expect(nestedRequests).toEqual([]);
    expect(restoredStatuses).toEqual([]);
    expect(restoredTelemetry).toEqual([]);
    const restoredSnapshot = restored.exportSnapshot?.();
    expect(restoredSnapshot?.schemaVersion).toBe(4);
    expect(restoredSnapshot?.suspendedCall).toEqual(roundTripped.suspendedCall);
    expect(restoredSnapshot?.state).toEqual(snapshot.state);

    const childResult = {
      status: 'ok',
      playbookId: 'review',
      childSessionId: 'review-child',
      output: mode === 'legacy review with a findings report' ? DESIGN_REVIEW_RESULT : {
        evaluatedRevision: EVALUATED_REVISION,
        noUnsettledFindings: true,
      },
    } satisfies PlaybookCallResult;
    await expect(
      restored.resumePlaybookCall({
        callId: request.callId,
        result: childResult,
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      outcome: 'terminal',
      terminal: { stateId, kind: stateId === 'done' ? 'success' : 'failure' },
    });

    const sourceStarts = playbookTraces(sourceTelemetry).filter(
      ({ type }) => type === 'playbook.call.started',
    );
    const restoredTraces = playbookTraces(restoredTelemetry);
    const restoredStarts = restoredTraces.filter(
      ({ type }) => type === 'playbook.call.started',
    );
    const restoredFinishes = restoredTraces.filter(
      ({ type }) => type === 'playbook.call.finished',
    );
    expect(sourceStarts).toHaveLength(1);
    expect(restoredStarts).toHaveLength(0);
    expect(restoredFinishes).toHaveLength(1);
    expect(sourceStarts[0]).toMatchObject({
      callId: request.callId,
      turnId: 1,
      payload: {
        stateId: 'reviewCommit',
        playbookId: 'review',
        text: request.text,
      },
    });
    expect(restoredFinishes[0]).toMatchObject({
      callId: request.callId,
      turnId: 1,
      payload: {
        stateId: 'reviewCommit',
        playbookId: 'review',
        text: roundTripped.suspendedCall?.text,
        result: childResult,
      },
    });
    expect(restoredFinishes[0].sequence).toBeGreaterThan(
      sourceStarts[0].sequence,
    );
    expect(
      restoredTraces.some(
        ({ type, sequence }) =>
          type === 'fsm.transition' &&
          sequence > restoredFinishes[0].sequence,
      ),
    ).toBe(true);

    await expect(
      restored.resumePlaybookCall({
        callId: request.callId,
        result: childResult,
        signal: signal(),
      }),
    ).rejects.toThrow(`unknown or stale playbook call id ${request.callId}`);
    await restored.dispose();
    await source.dispose();
  });

  it.each([
    [
      'descriptor disagrees with the restored invoke input',
      (snapshot: PlaybookRuntimeSnapshot): PlaybookRuntimeSnapshot => {
        if (
          snapshot.schemaVersion !== 4 ||
          snapshot.suspendedCall === undefined
        ) {
          throw new Error('expected a suspended schema-4 snapshot');
        }
        return {
          ...snapshot,
          suspendedCall: {
            ...snapshot.suspendedCall,
            text: `${snapshot.suspendedCall.text} (forged)`,
          },
        };
      },
      /text does not match its persisted input/,
    ],
    [
      'public state disagrees with the restored actor',
      (snapshot: PlaybookRuntimeSnapshot): PlaybookRuntimeSnapshot => ({
        ...snapshot,
        state: { ...snapshot.state, value: 'forgedReviewCommit' },
      }),
      /restored actor state does not match snapshot state/,
    ],
    [
      'effect ledger differs from the current host mirror',
      (snapshot: PlaybookRuntimeSnapshot): PlaybookRuntimeSnapshot => ({
        ...snapshot,
        effectLedger: { ...snapshot.effectLedger, revision: 1 },
      }),
      /does not equal the current host mirror/,
    ],
  ] as const)(
    'rolls back a failed restore when the %s',
    async (_label, mutate, expectedError) => {
      const { runtime: source, host } = await runToReview();
      const snapshot = source.exportSnapshot?.();
      if (!snapshot) throw new Error('DECIDE did not export a snapshot');
      const invalidSnapshot = mutate(
        JSON.parse(JSON.stringify(snapshot)) as PlaybookRuntimeSnapshot,
      );
      const nestedRequests: PlaybookCallRequest[] = [];
      const statuses: string[] = [];
      const telemetry: TelemetryRecord[] = [];
      const playerSessions = createPlayerSessionStore();
      playerSessions.update('coder', 'keep-me');
      const restored = createPlaybookRuntime({}, host);
      const restoredPorts = completePorts({
        callPlaybook: async (request) => {
          nestedRequests.push(request);
          throw new Error('failed restore must not restart REVIEW');
        },
        emitStatus: async (message) => {
          statuses.push(message);
        },
        emitTelemetry: async (record) => {
          telemetry.push(record);
        },
      });
      if (!restored.restore) throw new Error('DECIDE restore is unavailable');

      await expect(
        restored.restore(
          session(restoredPorts, playerSessions),
          invalidSnapshot,
        ),
      ).rejects.toThrow(expectedError);
      expect(nestedRequests).toEqual([]);
      expect(statuses).toEqual([]);
      expect(telemetry).toEqual([]);
      expect(Object.fromEntries(playerSessions.tokens)).toEqual({
        coder: 'keep-me',
      });

      await restored.dispose();
      await source.dispose();
    },
  );

  it.each([1, 2, 3])(
    'rejects legacy schema-%i snapshots without invoking a child',
    async (schemaVersion) => {
      const source = createPlaybookRuntime({});
      await source.init(session(completePorts({})));
      const snapshot = source.exportSnapshot?.();
      if (!snapshot) throw new Error('DECIDE did not export a snapshot');
      const legacySnapshot = {
        ...snapshot,
        schemaVersion,
      } as unknown as PlaybookRuntimeSnapshot;
      const nestedRequests: PlaybookCallRequest[] = [];
      const statuses: string[] = [];
      const telemetry: TelemetryRecord[] = [];
      const restored = createPlaybookRuntime({});
      const restoredPorts = completePorts({
        callPlaybook: async (request) => {
          nestedRequests.push(request);
          throw new Error('legacy restore must not call a child');
        },
        emitStatus: async (message) => {
          statuses.push(message);
        },
        emitTelemetry: async (record) => {
          telemetry.push(record);
        },
      });
      if (!restored.restore) throw new Error('DECIDE restore is unavailable');
      await expect(
        restored.restore(session(restoredPorts), legacySnapshot),
      ).rejects.toThrow(
        `schemaVersion ${schemaVersion} is not supported (expected 4)`,
      );

      expect(nestedRequests).toEqual([]);
      expect(statuses).toEqual([]);
      expect(telemetry).toEqual([]);
      expect(restored.exportSnapshot?.()).toBeUndefined();

      await restored.dispose();
      await source.dispose();
    },
  );
});

describe('DECIDE local-role continuation', () => {
  it.each(['aborted', 'error'] as const)(
    'preserves a prior token when a resolved %s result omits one',
    async (status) => {
      const playerSessions = createPlayerSessionStore();
      playerSessions.update('coder', 'coder-prior');
      const runtime = createPlaybookRuntime({});
      await runtime.init(
        session(
          completePorts({
            callPlayer: async (roleId) =>
              roleId === 'coder'
                ? {
                    status,
                    ...(status === 'error' ? { error: 'failed' } : {}),
                  }
                : {
                    status: 'ok',
                    finalText: 'Reviewer proposal',
                  },
            callJudge: async (prompt) => judgeReply(prompt),
          }),
          playerSessions,
        ),
      );

      await expect(
        runtime.handleBossInput({ text: 'Compare designs.', signal: signal() }),
      ).resolves.toMatchObject({ outcome: 'failed' });
      expect(playerSessions.tokens.get('coder')).toBe('coder-prior');

      await runtime.dispose();
    },
  );

  it('clears a prior token only for a validated ok result that omits one', async () => {
    const playerSessions = createPlayerSessionStore();
    playerSessions.update('coder', 'coder-prior');
    const runtime = createPlaybookRuntime({});
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId) =>
            roleId === 'coder'
              ? { status: 'ok', finalText: 'Coder proposal' }
              : {
                  status: 'ok',
                  resumeToken: 'reviewer-next',
                  finalText: 'Need reviewer clarification',
                },
          callJudge: async (prompt) =>
            sourceItemOf(prompt) === 'DECIDE-1'
              ? JSON.stringify({ guard: 'proposed' })
              : JSON.stringify({ guard: 'needsBossReply' }),
        }),
        playerSessions,
      ),
    );

    await expect(
      runtime.handleBossInput({ text: 'Compare designs.', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'quiescent' });
    expect(Object.fromEntries(playerSessions.tokens)).toEqual({
      reviewer: 'reviewer-next',
    });

    await runtime.dispose();
  });
});

describe('DECIDE terminal settlement from REVIEW', () => {
  it.each([
    ['eligible design correction', 'readyWithFindings', 'passedWithFindings'],
    ['blocking design decision', 'hasFindings', 'unsettled'],
  ] as const)('runs one bounded design REVIEW for %s', async (_label, verdict, reviewTerminal) => {
    const root = await mkdtemp(join(tmpdir(), 'decide-design-review-'));
    const cwd = join(root, 'repo');
    const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    const commitDesign = async (content: string, message: string) => {
      await writeFile(join(cwd, 'design.md'), content);
      git('add', 'design.md');
      git('commit', '-qm', message);
      return git('rev-parse', 'HEAD');
    };
    const topic = 'Choose the repository policy.\nKeep <caller-topic> literal.';
    const report = verdict === 'readyWithFindings'
      ? 'Implementation may proceed.\n\nCODE can replace the stale citation and check the link.\n> Keep <review-kind> literal.'
      : 'Implementation is blocked.\n\nThe two rules still prescribe opposite outcomes. Boss must choose which applies.';
    const reviewScript = [
      { role: 'reviewer', text: 'Three citations refer to a retired section.', guard: 'hasFindings' },
      { role: 'coder', text: 'Corrected the first retired citation.', guard: 'committed' },
      { role: 'reviewer', text: 'Two citations still refer to a retired section.', guard: 'hasFindings' },
      { role: 'coder', text: 'Corrected the second retired citation.', guard: 'committed' },
      { role: 'reviewer', text: report, guard: verdict },
    ] as const;
    const guards = new Map<string, string>(reviewScript.map(({ text, guard }) => [text, guard]));
    const reviewCalls: Array<{ role: string; prompt: string }> = [];
    const decideRuns: PlaybookRunResult[] = [];
    const reviewRuns: PlaybookRunResult[] = [];
    let decideCommit: string | undefined;
    const observeRegistry = (
      registry: typeof decideRegistry | typeof reviewRegistry,
      results: PlaybookRunResult[],
    ) => ({
      ...registry,
      createRuntime(...args: Parameters<typeof decideRegistry.createRuntime>) {
        const runtime = registry.createRuntime(...args);
        const handleBossInput = runtime.handleBossInput.bind(runtime);
        vi.spyOn(runtime, 'handleBossInput').mockImplementation(async (input) => {
          const result = await handleBossInput(input);
          results.push(result);
          return result;
        });
        return runtime;
      },
    });
    const linkedDecideRegistry: typeof decideRegistry = {
      ...decideRegistry,
      createRuntime(configuredOptions, hostCapabilities) {
        return createLinkedPlaybookRuntime({ configuredOptions, hostCapabilities });
      },
    };
    const modules = new Map([
      ['mod://decide', observeRegistry(linkedDecideRegistry, decideRuns)],
      ['mod://review', observeRegistry(reviewRegistry, reviewRuns)],
    ]);
    const loadModule = async (specifier: string) => {
      const registry = modules.get(specifier);
      if (registry === undefined) throw new Error(`Unexpected module ${specifier}`);
      return { default: registry };
    };
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: { model?: string }) {
        let text: string;
        if (prompt.includes('An action just settled for the current Boss turn')) {
          text = 'The design review finished.';
        } else if (prompt.includes('Select exactly one action from the closed set')) {
          text = '{"action":"respond","text":"Choose how to continue."}';
        } else if (prompt.includes('This is hidden control work.')) {
          const control = prompt.slice(prompt.indexOf('This is hidden control work.'));
          const guard = guards.get(judgedOutput(control));
          text = guard === undefined ? judgeReply(control) : JSON.stringify({ guard });
        } else {
          const role = options?.model === 'reviewer-model' ? 'reviewer' : 'coder';
          if (prompt.includes('> Next step:')) {
            const step = reviewScript[reviewCalls.length];
            expect(step?.role).toBe(role);
            if (step === undefined) throw new Error('Unexpected additional REVIEW call');
            reviewCalls.push({ role, prompt });
            if (step.guard === 'committed') {
              await commitDesign(`Design after editing ${step.text}\n`, step.text);
            }
            text = step.text;
          } else if (prompt.includes('Synthesize your independent proposal')) {
            decideCommit = await commitDesign('Synthesized design\n', 'Synthesize the design');
            text = 'Committed the synthesized design.';
          } else {
            text = `${role} proposes the design.`;
          }
        }
        yield {
          type: 'done',
          agent: this.agent,
          timestamp: Date.now(),
          sessionId: 'fixture',
          payload: { status: 'success', result: text, usage: { toolUses: 0 }, durationMs: 1, resumeToken: 'token' },
        };
      }
      async isAvailable() {
        return true;
      }
    }
    let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
    try {
      await mkdir(cwd);
      git('init', '-q');
      git('config', 'user.name', 'Test');
      git('config', 'user.email', 'test@example.invalid');
      git('config', 'commit.gpgsign', 'false');
      git('commit', '--allow-empty', '-qm', 'baseline');
      const configPath = join(root, 'playbook.config.yaml');
      await writeFile(configPath, [
        'captain: {adapter: claude, model: captain-model}',
        'players:',
        '  coder: {adapter: claude, model: coder-model}',
        '  reviewer: {adapter: claude, model: reviewer-model}',
        'playbooks:',
        '  decide: {from: "mod://decide", roles: {coder: coder, reviewer: reviewer}}',
        '  review: {from: "mod://review", roles: {coder: coder, reviewer: reviewer}}',
        '',
      ].join('\n'));
      const config = executionConfigFromPlan(await loadLaunchPlan({
        userConfigPath: configPath,
        loadModule,
        prepareRegistryModule: undefined,
        selectedMembers: undefined,
        modules: undefined,
      }));
      controller = await openSessionHost({
        store: createSessionStore({ sessionsDir: join(root, 'sessions') }),
        mode: 'new',
        cwd,
        config,
        loadModule,
        adapterImports: { claude: async () => Adapter } as never,
      });
      const settled = await controller.handleBossTurn(`/decide ${topic}`);

      expect(decideRuns).toHaveLength(1);
      expect(reviewRuns).toHaveLength(1);
      const [decideRun] = decideRuns;
      const [reviewRun] = reviewRuns;
      if (decideRun?.outcome !== 'terminal' || reviewRun?.outcome !== 'terminal') {
        throw new Error('DECIDE and REVIEW must both terminate');
      }
      if (decideCommit === undefined) throw new Error('DECIDE must commit its design');
      expect(reviewCalls.map(({ role }) => role)).toEqual(['reviewer', 'coder', 'reviewer', 'coder', 'reviewer']);
      for (const { prompt } of reviewCalls) {
        expect(prompt).toMatch(/^> Next step: .*first implementation task/im);
        expect(prompt).toContain('Choose the repository policy.\n> > Keep <caller-topic> literal.');
        expect(prompt).toContain(decideCommit);
        expect(prompt).not.toContain('SDLC-Review/');
      }
      expect(decideCommit).toBe(git('rev-parse', 'HEAD~2'));
      const evaluatedRevision = git('rev-parse', 'HEAD');
      const closing = settled.effectLedger.boundaries.at(-1);
      const sourceReviewId: unknown = closing?.boundaryId;
      if (typeof sourceReviewId !== 'string') throw new Error('REVIEW must record its final evaluation');
      expect(closing).toMatchObject({
        playbookId: 'review',
        roleId: 'reviewer',
        finalText: report,
        physicalReceipt: { classification: 'unchanged', after: { head: evaluatedRevision } },
      });
      expect(reviewRun).toMatchObject({
        terminal: { stateId: reviewTerminal },
        output: { evaluatedRevision, sourceReviewId, reviewerOutput: report },
      });
      assertWorkflowTerminal('decide', decideRun);
      if (verdict === 'hasFindings') {
        expect(reviewRun).toMatchObject({ terminal: { kind: 'failure' } });
        expect(decideRun).toMatchObject({
          terminal: { stateId: 'reportedReviewFailure', kind: 'failure' },
          output: { lastDecideCommit: decideCommit, reviewStatus: 'error', noUnsettledFindings: false },
        });
      } else {
        expect(reviewRun).toMatchObject({ terminal: { kind: 'success' }, output: { reviewKind: 'design' } });
        expect(decideRun).toMatchObject({ terminal: { stateId: 'passedWithFindings', kind: 'success' } });
        expect(decideRun.output).toEqual({
          status: 'ready-with-findings',
          decideCommit,
          evaluatedRevision,
          sourceReviewId,
          reviewerOutput: report,
        });
      }
    } finally {
      await controller?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  }, 45_000);

  it.each(['success', 'aborted'] as const)('matches the public output catalog after actual %s settlement', async (mode) => {
    const { runtime, request } = await runToReview();
    try {
      const result = await runtime.resumePlaybookCall({
        callId: request.callId,
        result: mode === 'success'
          ? { status: 'ok', playbookId: 'review', childSessionId: 'review-child', output: { evaluatedRevision: EVALUATED_REVISION, noUnsettledFindings: true } }
          : { status: 'aborted', playbookId: 'review', childSessionId: 'review-child' },
        signal: signal(),
      });
      assertWorkflowTerminal('decide', result);
    } finally {
      await runtime.dispose();
    }
  });

  it('completes only on the evaluated revision and no-unsettled-findings facts, returning the decide-owned commit and that revision', async () => {
    const { runtime, request } = await runToReview();
    await expect(
      runtime.resumePlaybookCall({
        callId: request.callId,
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'review-child',
          output: {
            evaluatedRevision: EVALUATED_REVISION,
            noUnsettledFindings: true,
          },
        },
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      outcome: 'terminal',
      stateDescription:
        'DECIDE completed: review established no unsettled findings for the decide-owned commit at the reported evaluated revision.',
      output: {
        decideCommit: DEFAULT_COMMIT_OID,
        evaluatedRevision: EVALUATED_REVISION,
        noUnsettledFindings: true,
      },
    });
    await runtime.dispose();
  });

  it.each([
    [
      'abort',
      {
        status: 'aborted',
        playbookId: 'review',
        childSessionId: 'review-child',
      } satisfies PlaybookCallResult,
      'aborted',
    ],
    [
      'failure',
      {
        status: 'error',
        playbookId: 'review',
        childSessionId: 'review-child',
        error: { name: 'ReviewError', message: 'Review could not finish.' },
      } satisfies PlaybookCallResult,
      'error',
    ],
    [
      'failure terminal with approval-shaped output',
      {
        status: 'ok',
        playbookId: 'review',
        childSessionId: 'review-child',
        terminal: { stateId: 'unsettled', kind: 'failure' },
        output: { evaluatedRevision: EVALUATED_REVISION, noUnsettledFindings: true },
      } satisfies PlaybookCallResult,
      'error',
    ],
  ] as const)(
    'reports an authored REVIEW %s with the last DECIDE commit',
    async (_label, childResult, reviewStatus) => {
      const { runtime, request } = await runToReview();
      await expect(
        runtime.resumePlaybookCall({
          callId: request.callId,
          result: childResult,
          signal: signal(),
        }),
      ).resolves.toMatchObject({
        outcome: 'terminal',
        terminal: { stateId: 'reportedReviewFailure', kind: 'failure' },
        stateDescription:
          "DECIDE reported review's abort, failure, or unestablished result to its caller with the last decide-owned commit.",
        output: {
          lastDecideCommit: DEFAULT_COMMIT_OID,
          noUnsettledFindings: false,
          reviewStatus,
        },
      });
      await runtime.dispose();
    },
  );

  it.each([
    [
      'the retired approved-latest shape',
      { approvedCommit: 'latest', noUnsettledFindings: true },
    ],
    [
      'a blank evaluated revision',
      { evaluatedRevision: '   ', noUnsettledFindings: true },
    ],
    [
      'a result missing the no-unsettled-findings fact',
      { evaluatedRevision: EVALUATED_REVISION },
    ],
    [
      'an implementation handoff',
      { ...DESIGN_REVIEW_RESULT, reviewKind: 'implementation' },
    ],
    [
      'a design handoff with an implementation witness',
      {
        ...DESIGN_REVIEW_RESULT,
        verifiedDesign: {
          sourceReviewId: DESIGN_REVIEW_RESULT.sourceReviewId,
          designRevision: EVALUATED_REVISION,
          firstImplementationCommit: DEFAULT_COMMIT_OID,
        },
      },
    ],
    [
      'a design handoff with a malformed source ID',
      { ...DESIGN_REVIEW_RESULT, sourceReviewId: 'review-child' },
    ],
    [
      'a design handoff with an abbreviated revision',
      { ...DESIGN_REVIEW_RESULT, evaluatedRevision: EVALUATED_REVISION.slice(0, 7) },
    ],
    [
      'a design result missing its evaluated revision',
      {
        status: DESIGN_REVIEW_RESULT.status,
        reviewKind: DESIGN_REVIEW_RESULT.reviewKind,
        sourceReviewId: DESIGN_REVIEW_RESULT.sourceReviewId,
        reviewerOutput: DESIGN_REVIEW_RESULT.reviewerOutput,
      },
    ],
    [
      'a whitespace-only design report',
      { ...DESIGN_REVIEW_RESULT, reviewerOutput: '  \n\t' },
    ],
    [
      'a design result missing its report',
      {
        status: DESIGN_REVIEW_RESULT.status,
        reviewKind: DESIGN_REVIEW_RESULT.reviewKind,
        evaluatedRevision: DESIGN_REVIEW_RESULT.evaluatedRevision,
        sourceReviewId: DESIGN_REVIEW_RESULT.sourceReviewId,
      },
    ],
    [
      'a design handoff asserting clean approval',
      { ...DESIGN_REVIEW_RESULT, noUnsettledFindings: true },
    ],
  ] as const)(
    'reports %s as a terminal protocol failure',
    async (_label, output) => {
      const { runtime, request } = await runToReview();
      const result = await runtime.resumePlaybookCall({
        callId: request.callId,
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'review-child',
          output,
        },
        signal: signal(),
      });
      expect(result).toMatchObject({
        outcome: 'terminal',
        terminal: { stateId: 'reportedReviewFailure', kind: 'failure' },
        stateDescription:
          "DECIDE reported review's abort, failure, or unestablished result to its caller with the last decide-owned commit.",
        output: {
          lastDecideCommit: DEFAULT_COMMIT_OID,
          noUnsettledFindings: false,
          reviewStatus: 'error',
          error: { name: 'ReviewNotEstablished' },
        },
      } satisfies Partial<PlaybookRunResult>);
      await runtime.dispose();
    },
  );

  it('cannot consume a valid design report from a different REVIEW session', async () => {
    const { runtime, request, telemetry } = await runToReview();
    try {
      await expect(
        runtime.resumePlaybookCall({
          callId: request.callId,
          result: {
            status: 'ok',
            playbookId: 'review',
            childSessionId: 'other-review',
            output: DESIGN_REVIEW_RESULT,
          },
          signal: signal(),
        }),
      ).rejects.toThrow(/child session other-review does not match review-child/);
      expect(runtime.exportSnapshot?.()?.suspendedCall).toMatchObject({
        callId: request.callId,
        childSessionId: 'review-child',
      });
      expect(playbookTraces(telemetry).map(({ type }) => type)).not.toContain(
        'playbook.call.finished',
      );
    } finally {
      await runtime.dispose();
    }
  });

  // DECIDE-4's acceptance is the Source's predicate on REVIEW's declared
  // fields (gears2fsm: the shared bridge correlates the scope): a result that
  // gives the evaluated revision and affirms no unsettled findings completes
  // DECIDE even beside an undeclared member, which never reaches DECIDE's
  // catalog-exact output. The previous hand-maintained FSM also demanded the
  // exact key set and reported such a result as a protocol failure.
  it('completes on the declared REVIEW facts without relaying an undeclared member', async () => {
    const { runtime, request } = await runToReview();
    const result = await runtime.resumePlaybookCall({
      callId: request.callId,
      result: {
        status: 'ok',
        playbookId: 'review',
        childSessionId: 'review-child',
        output: {
          evaluatedRevision: EVALUATED_REVISION,
          noUnsettledFindings: true,
          approvedCommit: 'latest',
        },
      },
      signal: signal(),
    });
    expect(result).toMatchObject({
      outcome: 'terminal',
      stateDescription:
        'DECIDE completed: review established no unsettled findings for the decide-owned commit at the reported evaluated revision.',
    });
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      decideCommit: DEFAULT_COMMIT_OID,
      evaluatedRevision: EVALUATED_REVISION,
      noUnsettledFindings: true,
    });
    await runtime.dispose();
  });

  it('parks when the nested REVIEW call rejects outside its result contract', async () => {
    const transportError = new Error('REVIEW transport failed.');
    const { runtime, result, nestedRequests } = await startWithCommitOutput(
      'Committed proposal.',
      async () => {
        throw transportError;
      },
    );
    await expect(result).rejects.toBe(transportError);
    expect(nestedRequests).toHaveLength(1);
    expect(runtime.exportSnapshot?.()).toMatchObject({
      state: { stateId: 'failed', status: 'active', quiescent: true },
    });
    await runtime.dispose();
  });
});

describe('DECIDE abort classification', () => {
  // slc/link.md §Abort: cancellation is causal identity (Object.is) with the
  // applicable signal reason, never bare `signal.aborted`. A distinct player
  // failure observed while the turn signal is aborted remains a non-abort
  // control error that takes precedence over the coincident abort.
  it('refuses pre-aborted Boss text before classification or host work', async () => {
    const abortReason = new Error('Boss cancelled before delivery.');
    const controller = new AbortController();
    controller.abort(abortReason);
    const calls = { captain: 0, judge: 0, player: 0, playbook: 0 };
    const telemetry: TelemetryRecord[] = [];
    const runtime = createPlaybookRuntime({});
    await runtime.init(
      session(
        completePorts({
          callCaptain: async () => {
            calls.captain += 1;
            throw new Error('unexpected Captain call');
          },
          callJudge: async () => {
            calls.judge += 1;
            throw new Error('unexpected judge call');
          },
          callPlayer: async () => {
            calls.player += 1;
            throw new Error('unexpected player call');
          },
          callPlaybook: async () => {
            calls.playbook += 1;
            throw new Error('unexpected nested playbook call');
          },
          emitTelemetry: async (record) => telemetry.push(record),
        }),
      ),
    );
    const traceCountBefore = playbookTraces(telemetry).length;

    await expect(
      runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: controller.signal,
      }),
    ).resolves.toMatchObject({
      outcome: 'aborted',
      state: { stateId: 'ready' },
      error: { message: abortReason.message },
    });
    expect(calls).toEqual({ captain: 0, judge: 0, player: 0, playbook: 0 });
    expect(
      playbookTraces(telemetry)
        .slice(traceCountBefore)
        .map(({ type }) => type),
    ).toEqual(['boss.input.received', 'boss.input.settled']);

    await runtime.dispose();
  });

  it('holds the public-boundary sentinel through settlement delivery', async () => {
    const settlementEntered = deferred<void>();
    const releaseSettlement = deferred<void>();
    let blockSettlement = true;
    const runtime = createPlaybookRuntime({});
    await runtime.init(
      session(
        completePorts({
          emitTelemetry: async (record) => {
            if (record.topic !== 'playbook.trace') return;
            const trace = record.payload as PlaybookTraceEvent;
            if (trace.type !== 'boss.input.settled' || !blockSettlement) return;
            settlementEntered.resolve();
            await releaseSettlement.promise;
          },
        }),
      ),
    );

    const first = runtime.handleBossInput({ text: '   ', signal: signal() });
    await settlementEntered.promise;
    await expect(
      runtime.handleBossInput({ text: '', signal: signal() }),
    ).rejects.toThrow(/another runtime turn is active/);

    blockSettlement = false;
    releaseSettlement.resolve();
    await expect(first).resolves.toMatchObject({ outcome: 'no-action' });
    await expect(
      runtime.handleBossInput({ text: '', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'no-action' });

    await runtime.dispose();
  });

  it('keeps invocation cancellation applicable while a fresh resume settles', async () => {
    const invocation = new AbortController();
    const resume = new AbortController();
    const invocationReason = new Error('original invocation cancelled');
    let rejectFinish = false;
    const finishes: PlaybookTraceEvent[] = [];
    const { runtime, request } = await runToReview(
      (record) => {
        if (!rejectFinish || record.topic !== 'playbook.trace') return;
        const trace = record.payload as PlaybookTraceEvent;
        if (trace.type !== 'playbook.call.finished') return;
        finishes.push(trace);
        if (finishes.length === 1) {
          invocation.abort(invocationReason);
          throw invocationReason;
        }
      },
      invocation.signal,
    );
    rejectFinish = true;

    await expect(
      runtime.resumePlaybookCall({
        callId: request.callId,
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'review-child',
          output: {
            evaluatedRevision: EVALUATED_REVISION,
            noUnsettledFindings: true,
          },
        },
        signal: resume.signal,
      }),
    ).resolves.toMatchObject({
      outcome: 'aborted',
      error: { message: invocationReason.message },
    });
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toMatchObject({
      payload: { result: { status: 'ok' } },
    });

    rejectFinish = false;
    await runtime.dispose();
  });

  it('does not forgive a stored distinct failure under a later resume abort', async () => {
    const deliveryFailure = new Error('pending observer failed');
    const { runtime, request } = await runToReview();
    const bridge = (
      runtime as unknown as {
        _getNestedBridge(): {
          subscribePendingCall(
            listener: (pending: unknown) => void,
          ): () => void;
        };
      }
    )._getNestedBridge();
    const unsubscribe = bridge.subscribePendingCall(() => {
      throw deliveryFailure;
    });
    unsubscribe();

    const later = new AbortController();
    later.abort(deliveryFailure);
    await expect(
      runtime.resumePlaybookCall({
        callId: request.callId,
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'review-child',
          output: {
            evaluatedRevision: EVALUATED_REVISION,
            noUnsettledFindings: true,
          },
        },
        signal: later.signal,
      }),
    ).rejects.toBe(deliveryFailure);
    await runtime.dispose();
  });

  it('does not forgive a stored distinct failure under a later abort', async () => {
    const invocation = new AbortController();
    const invocationReason = new Error('suspended invocation cancelled');
    const deliveryFailure = new Error('background delivery failed');
    const transitionRejected = deferred<void>();
    let rejectTransition = false;
    const { runtime } = await runToReview(
      (record) => {
        if (!rejectTransition || record.topic !== 'playbook.trace') return;
        const trace = record.payload as PlaybookTraceEvent;
        if (trace.type !== 'fsm.transition') return;
        rejectTransition = false;
        transitionRejected.resolve();
        throw deliveryFailure;
      },
      invocation.signal,
    );

    rejectTransition = true;
    invocation.abort(invocationReason);
    await transitionRejected.promise;
    await new Promise((tick) => setTimeout(tick, 0));

    const later = new AbortController();
    later.abort(deliveryFailure);
    await expect(
      runtime.handleBossInput({ text: '', signal: later.signal }),
    ).rejects.toBe(deliveryFailure);
    await runtime.dispose();
  });

  it('does not carry a background invocation cancellation into the next turn', async () => {
    const invocation = new AbortController();
    const invocationReason = new Error('suspended invocation cancelled');
    const transitionRejected = deferred<void>();
    let rejectTransition = false;
    const { runtime } = await runToReview(
      (record) => {
        if (!rejectTransition || record.topic !== 'playbook.trace') return;
        const trace = record.payload as PlaybookTraceEvent;
        if (trace.type !== 'fsm.transition') return;
        rejectTransition = false;
        transitionRejected.resolve();
        throw invocationReason;
      },
      invocation.signal,
    );

    rejectTransition = true;
    invocation.abort(invocationReason);
    await transitionRejected.promise;
    // Let the serialized background emission observe its rejection before
    // the unrelated boundary drains the lane.
    await new Promise((tick) => setTimeout(tick, 0));

    await expect(
      runtime.handleBossInput({ text: '', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'no-action' });
    await runtime.dispose();
  });

  it('forgives a parallel sibling finish rejection owned only by its invocation signal', async () => {
    const coderResult = deferred<PlayerResult>();
    let reviewerSignal: AbortSignal | undefined;
    let reviewerFinishRejected = false;
    const playerCalls: string[] = [];
    const host = createTestEffectHost();
    const runtime = createPlaybookRuntime({}, host);
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId, _prompt, invocationSignal) => {
            playerCalls.push(roleId);
            if (roleId === 'coder') return coderResult.promise;
            reviewerSignal = invocationSignal;
            return await new Promise<PlayerResult>((_resolve, reject) => {
              invocationSignal.addEventListener(
                'abort',
                () => reject(invocationSignal.reason),
                { once: true },
              );
            });
          },
          emitTelemetry: async (record) => {
            if (record.topic !== 'playbook.trace') return;
            const trace = record.payload as PlaybookTraceEvent;
            const payload = trace.payload as {
              roleId?: string;
              status?: string;
            };
            if (
              trace.type === 'player.call.finished' &&
              payload.roleId === 'reviewer' &&
              payload.status === 'aborted'
            ) {
              reviewerFinishRejected = true;
              throw reviewerSignal!.reason;
            }
          },
        }),
      ),
    );

    const running = runtime.handleBossInput({
      text: 'Choose the durable design.',
      signal: signal(),
    });
    await vi.waitFor(() => expect(playerCalls).toHaveLength(2));
    coderResult.resolve({
      status: 'error',
      error: 'coder proposal failed',
    });

    await expect(running).resolves.toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
    });
    expect(reviewerSignal?.aborted).toBe(true);
    expect(reviewerFinishRejected).toBe(true);
    expect(host.readEffectLedger().boundaries).toHaveLength(2);
    for (const boundary of host.readEffectLedger().boundaries) {
      expect(boundary).not.toHaveProperty('finalText');
      expect(boundary.physicalReceipt?.classification).toBe('unchanged');
    }
    await runtime.dispose();
  });

  it('reports a distinct post-abort player rejection as an error, not an abort', async () => {
    const abortReason = new Error('Boss cancelled the turn.');
    const distinctFailure = new Error('player transport failed after abort');
    const telemetry: TelemetryRecord[] = [];
    const playerCalls: string[] = [];
    let rejectCoder!: (error: unknown) => void;
    const ports = completePorts({
      callPlayer: (roleId, _prompt, invocationSignal) => {
        playerCalls.push(roleId);
        if (roleId === 'coder') {
          return new Promise<never>((_resolve, reject) => {
            rejectCoder = reject;
          });
        }
        return new Promise<{ status: 'aborted' }>((resolve) => {
          invocationSignal.addEventListener(
            'abort',
            () => resolve({ status: 'aborted' }),
            { once: true },
          );
        });
      },
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    });
    const runtime = createPlaybookRuntime({});
    await runtime.init(session(ports));
    const controller = new AbortController();
    const running = runtime.handleBossInput({
      text: 'Choose the durable design.',
      signal: controller.signal,
    });
    await vi.waitFor(() => {
      expect(playerCalls).toHaveLength(2);
    });

    controller.abort(abortReason);
    rejectCoder(distinctFailure);

    await expect(running).rejects.toBe(distinctFailure);
    const finishes = playbookTraces(telemetry).filter(
      ({ type }) => type === 'player.call.finished',
    );
    const coderFinish = finishes.find(
      ({ payload }) => (payload as Record<string, unknown>).roleId === 'coder',
    );
    expect(coderFinish?.payload).toMatchObject({
      status: 'error',
      error: { message: distinctFailure.message },
    });
    // The sibling that rejected with the exact reason stays an abort.
    const reviewerFinish = finishes.find(
      ({ payload }) =>
        (payload as Record<string, unknown>).roleId === 'reviewer',
    );
    expect(reviewerFinish?.payload).toMatchObject({ status: 'aborted' });

    await runtime.dispose();
  });

  // slc/link.md §Abort: a rejection that IS the exact signal reason settles
  // as an ordinary abort — a cancellation-aware trace sink rejecting with
  // the abort reason itself must not recast the aborted turn as a failure
  // or reject the public boundary with that reason.
  it('settles aborted when a trace sink rejects with exactly the abort reason', async () => {
    const abortReason = new Error('Boss cancelled the turn.');
    const controller = new AbortController();
    let sinkRejects = false;
    const playerCalls: string[] = [];
    const ports = completePorts({
      callPlayer: (roleId, _prompt, invocationSignal) => {
        playerCalls.push(roleId);
        return new Promise<{ status: 'aborted' }>((resolve) => {
          invocationSignal.addEventListener(
            'abort',
            () => resolve({ status: 'aborted' }),
            { once: true },
          );
        });
      },
      emitTelemetry: async () => {
        if (sinkRejects) throw abortReason;
      },
    });
    const runtime = createPlaybookRuntime({});
    await runtime.init(session(ports));
    const running = runtime.handleBossInput({
      text: 'Choose the durable design.',
      signal: controller.signal,
    });
    await vi.waitFor(() => {
      expect(playerCalls).toHaveLength(2);
    });

    controller.abort(abortReason);
    sinkRejects = true;

    await expect(running).resolves.toMatchObject({
      outcome: 'aborted',
      error: { message: abortReason.message },
    });

    sinkRejects = false;
    await runtime.dispose();
  });

  // DR-036 §4: a started-trace sink rejection causally identical to the
  // boundary reason is the abort's own evidence — the turn settles aborted
  // and the pair's best-effort finish records status 'aborted', never a
  // lying 'error'.
  it('finishes the started pair aborted when its sink aborts with the rethrown reason', async () => {
    const abortReason = new Error('Boss cancelled the turn.');
    const controller = new AbortController();
    const telemetry: TelemetryRecord[] = [];
    let abortedStartCallId: string | undefined;
    const ports = completePorts({
      callPlayer: (_roleId, _prompt, invocationSignal) =>
        new Promise<{ status: 'aborted' }>((resolve) => {
          invocationSignal.addEventListener(
            'abort',
            () => resolve({ status: 'aborted' }),
            { once: true },
          );
        }),
      emitTelemetry: async (record) => {
        telemetry.push(record);
        if (record.topic !== 'playbook.trace') return;
        const trace = record.payload as PlaybookTraceEvent;
        if (
          trace.type === 'player.call.started' &&
          abortedStartCallId === undefined
        ) {
          abortedStartCallId = trace.callId;
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createPlaybookRuntime({});
    await runtime.init(session(ports));
    await expect(
      runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: controller.signal,
      }),
    ).resolves.toMatchObject({
      outcome: 'aborted',
      error: { message: abortReason.message },
    });
    expect(abortedStartCallId).toBeDefined();
    const pairFinish = playbookTraces(telemetry).find(
      (trace) =>
        trace.type === 'player.call.finished' &&
        trace.callId === abortedStartCallId,
    );
    expect(pairFinish?.payload).toMatchObject({
      status: 'aborted',
      error: { message: abortReason.message },
    });
    await runtime.dispose();
  });

  // DR-036 §3: terminal completion outranks a coincident abort. A sink that
  // aborts the resume with its own rethrown reason while handling the final
  // done transition must neither hide the completed machine behind an
  // aborted settlement nor reject the boundary with the abort's evidence.
  it('settles terminal when the done-transition sink aborts with the rethrown reason', async () => {
    const abortReason = new Error('Boss cancelled during settlement.');
    const controller = new AbortController();
    let doneSinkTriggered = false;
    const { runtime, request } = await runToReview((record) => {
      if (doneSinkTriggered || record.topic !== 'playbook.trace') return;
      const trace = record.payload as PlaybookTraceEvent;
      const payload = trace.payload as { state?: { status?: string } };
      if (
        trace.type === 'fsm.transition' &&
        payload.state?.status === 'done'
      ) {
        doneSinkTriggered = true;
        controller.abort(abortReason);
        throw abortReason;
      }
    });
    await expect(
      runtime.resumePlaybookCall({
        callId: request.callId,
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'review-child',
          output: {
            evaluatedRevision: EVALUATED_REVISION,
            noUnsettledFindings: true,
          },
        },
        signal: controller.signal,
      }),
    ).resolves.toMatchObject({
      outcome: 'terminal',
      output: {
        decideCommit: DEFAULT_COMMIT_OID,
        evaluatedRevision: EVALUATED_REVISION,
        noUnsettledFindings: true,
      },
    });
    expect(doneSinkTriggered).toBe(true);
    await runtime.dispose();
  });
});

describe('DECIDE unresolved apply settlement', () => {
  async function unresolvedApplyFixture(
    onTelemetry?: (record: TelemetryRecord) => void | Promise<void>,
  ) {
    const telemetry: TelemetryRecord[] = [];
    const host = createTestEffectHost({
      cohortClassifications: ['concurrent-or-foreign-change'],
    });
    const runtime = createPlaybookRuntime({}, host);
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId) => ({
            status: 'ok',
            finalText:
              roleId === 'coder' ? 'Coder proposal' : 'Reviewer proposal',
          }),
          callJudge: async (prompt) => judgeReply(prompt),
          emitTelemetry: async (record) => {
            telemetry.push(record);
            await onTelemetry?.(record);
          },
        }),
      ),
    );
    await expect(
      runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
    });
    expect(runtime.describe?.().actions.map(({ id }) => id)).toEqual([
      'reconcile:unresolved-effect',
      'abandon:unresolved-effect',
    ]);
    return { runtime, telemetry };
  }

  it.each([
    ['a rejected start sink', false, 'error'],
    ['an abort while the start sink drains', true, 'aborted'],
  ] as const)(
    'finishes %s before acceptance and leaves its key reusable',
    async (_label, abortAtStart, expectedStatus) => {
      const controller = new AbortController();
      const failure = new Error(
        abortAtStart ? 'apply cancelled during start' : 'apply start sink failed',
      );
      let armed = false;
      const { runtime, telemetry } = await unresolvedApplyFixture(
        async (record) => {
          if (!armed || record.topic !== 'playbook.trace') return;
          const trace = record.payload as PlaybookTraceEvent;
          if (trace.type !== 'apply.started') return;
          armed = false;
          if (abortAtStart) controller.abort(failure);
          else throw failure;
        },
      );
      armed = true;

      await expect(
        runtime.apply!({
          actionId: 'reconcile:unresolved-effect',
          key: 'pre-acceptance',
          signal: controller.signal,
        }),
      ).rejects.toBe(failure);

      const pair = playbookTraces(telemetry).filter(
        ({ type }) => type === 'apply.started' || type === 'apply.finished',
      );
      expect(pair.map(({ type, callId }) => ({ type, callId }))).toEqual([
        { type: 'apply.started', callId: 'apply-1' },
        { type: 'apply.finished', callId: 'apply-1' },
      ]);
      expect(pair[1]?.payload).toMatchObject({
        actionId: 'reconcile:unresolved-effect',
        key: 'pre-acceptance',
        disposition: 'rejected',
        reason: abortAtStart
          ? 'aborted before acceptance'
          : 'apply.started trace sink rejected',
        status: expectedStatus,
        error: { message: failure.message },
      });
      expect(pair[1]?.payload).not.toHaveProperty('stateId');

      await expect(
        runtime.apply!({
          actionId: 'reconcile:unresolved-effect',
          key: 'pre-acceptance',
          signal: signal(),
        }),
      ).resolves.toMatchObject({ disposition: 'executed' });
      await runtime.dispose();
    },
  );

  it.each([
    ['drops the exact apply abort reason', true],
    ['re-latches a distinct delivery failure', false],
  ] as const)(
    '%s after receipt publication',
    async (_label, identical) => {
      const controller = new AbortController();
      const abortReason = new Error('apply cancelled after publication');
      const deliveryFailure = identical
        ? abortReason
        : new Error('apply finish sink failed');
      let armed = false;
      const { runtime } = await unresolvedApplyFixture(async (record) => {
        if (!armed || record.topic !== 'playbook.trace') return;
        const trace = record.payload as PlaybookTraceEvent;
        if (trace.type !== 'apply.finished') return;
        armed = false;
        controller.abort(abortReason);
        throw deliveryFailure;
      });
      armed = true;

      await expect(
        runtime.apply!({
          actionId: 'reconcile:unresolved-effect',
          key: 'published-receipt',
          signal: controller.signal,
        }),
      ).resolves.toMatchObject({ disposition: 'executed' });

      const nextTurn = runtime.handleBossInput({ text: '', signal: signal() });
      if (identical) {
        await expect(nextTurn).resolves.toMatchObject({ outcome: 'no-action' });
      } else {
        await expect(nextTurn).rejects.toBe(deliveryFailure);
      }
      await runtime.dispose();
    },
  );
});

describe('DECIDE pre-existing changes (DR-062 §4)', () => {
  it('tells only the committing Coder which changes pre-exist, in the prompt the trace records', async () => {
    const block = [
      '> Uncommitted changes present before this call, belonging to the Boss:',
      '> - modified: notes.md',
      '> - untracked: seed.txt',
      "> Leave them exactly as they are unless the task or the Boss's request requires building on them; never revert or delete them; when you commit any of them, name them in your final report.",
    ].join('\n');
    const playerCalls: PlayerCallRecord[] = [];
    const telemetry: TelemetryRecord[] = [];
    let coderCalls = 0;
    const runtime = createPlaybookRuntime(
      {},
      createTestEffectHost({
        baseline: {
          'notes.md': { kind: 'ordinary', xy: '.M' },
          'seed.txt': { kind: 'untracked' },
        },
      }),
    );
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId, prompt, _signal, options) => {
            playerCalls.push({ roleId, prompt, options: { ...options } });
            if (roleId === 'reviewer') {
              return { status: 'ok', finalText: 'Reviewer proposal' };
            }
            coderCalls += 1;
            return {
              status: 'ok',
              finalText:
                coderCalls === 1 ? 'Coder proposal' : 'Committed proposal',
            };
          },
          callJudge: async (prompt) => judgeReply(prompt),
          callPlaybook: async () => ({
            state: 'suspended',
            childSessionId: 'review-child',
          }),
          emitTelemetry: async (record) => {
            telemetry.push(record);
          },
        }),
      ),
    );
    await expect(
      runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      }),
    ).resolves.toMatchObject({ outcome: 'suspended' });

    expect(playerCalls).toHaveLength(3);
    // The proposals are declared exclusively `unchanged`: they may commit
    // nothing, so they are told nothing.
    for (const call of playerCalls.slice(0, 2)) {
      expect(call.prompt).not.toContain(
        'Uncommitted changes present before this call',
      );
    }
    expect(playerCalls[2].prompt.endsWith(`\n\n${block}`)).toBe(true);
    const traced = playbookTraces(telemetry)
      .filter(({ type }) => type === 'player.call.started')
      .map(({ payload }) => (payload as { prompt: string }).prompt);
    expect([...traced].sort()).toEqual(
      playerCalls.map(({ prompt }) => prompt).sort(),
    );
    await runtime.dispose();
  });
});

// DR-088 §2: the merge declares no unchanged outcome, so a merge whose
// synthesis already stands at HEAD takes that commit when the Coder names it.
describe('DECIDE merge over the commit already at HEAD (DR-088)', () => {
  it.each([
    ['names', `The synthesis was already committed as ${'1'.repeat(7)}.`, true],
    ['does not name', 'The synthesis was already committed.', false],
  ] as const)(
    'reconciles a merge that %s the commit already at HEAD',
    async (_label, mergeText, accepted) => {
      const statuses: string[] = [];
      const requests: PlaybookCallRequest[] = [];
      let coderCalls = 0;
      const coderPrompts: string[] = [];
      const runtime = createLinkedPlaybookRuntime({
        configuredOptions: {},
        // The merge's exchange and the follow-up that states the
        // contradiction both leave the repository unchanged.
        hostCapabilities: createTestEffectHost({
          exclusiveClassifications: ['unchanged', 'unchanged'],
        }).hostCapabilities,
      });
      await runtime.init(
        session(
          completePorts({
            callPlayer: async (roleId, prompt) => {
              if (roleId === 'reviewer') {
                return { status: 'ok', finalText: 'Reviewer proposal' };
              }
              coderCalls += 1;
              coderPrompts.push(prompt);
              return {
                status: 'ok',
                finalText: coderCalls === 1 ? 'Coder proposal' : mergeText,
              };
            },
            callJudge: async (prompt) => judgeReply(prompt),
            callPlaybook: async (request) => {
              requests.push(request);
              return { state: 'suspended', childSessionId: 'review-child' };
            },
            emitStatus: async (message) => {
              statuses.push(message);
            },
          }),
        ),
      );
      const result = await runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      });
      if (accepted) {
        expect(result).toMatchObject({ outcome: 'suspended' });
        expect(statuses).toContain('→ committed');
        expect(requests).toHaveLength(1);
        expect(requests[0]?.text).toContain('1'.repeat(40));
      } else {
        expect(result).toMatchObject({
          outcome: 'failed',
          state: { stateId: 'failed' },
          error: { cause: { code: 'commit-missing' } },
        });
        expect(statuses).not.toContain('→ committed');
        expect(requests).toEqual([]);
        // playbook-37 (verifying playbook-36): before stopping, the merge's
        // call is told the runtime's finding once as its next exchange, and
        // stops only when that exchange names no commit again.
        expect(coderCalls).toBe(3);
        expect(coderPrompts[2]).toContain(
          'The repository does not bear out your reply: the step should have left one new commit and the repository shows no change.',
        );
        expect(coderPrompts[1]).not.toContain('does not bear out your reply');
      }
      await runtime.dispose();
    },
  );
});

describe('DECIDE failure causes (DR-063)', () => {
  interface Cause {
    code: string;
    evidence: Record<string, unknown>;
  }
  interface StatusRecord {
    message: string;
    data?: unknown;
  }
  type CauseCarrier = { lastError?: { cause?: Cause } } | undefined;

  const failureCauses = (
    runtime: ReturnType<typeof createPlaybookRuntime>,
    statuses: readonly StatusRecord[],
    run: PlaybookRunResult | undefined,
  ) => ({
    view: runtime.describe?.().lastError?.cause,
    status: (
      statuses.findLast(({ message }) =>
        message.startsWith('◆ workflow failed'),
      )?.data as CauseCarrier
    )?.lastError?.cause,
    result: run?.outcome === 'failed' ? run.error?.cause : undefined,
    snapshot: (
      runtime.exportSnapshot?.()?.machine as
        | { context?: CauseCarrier }
        | undefined
    )?.context?.lastError?.cause,
  });

  async function failedRun(
    overrides: Partial<PlaybookPorts>,
    host = createTestEffectHost(),
  ) {
    const statuses: StatusRecord[] = [];
    let coderCalls = 0;
    const runtime = createPlaybookRuntime({}, host);
    await runtime.init(
      session(
        completePorts({
          callPlayer: async (roleId) => {
            if (roleId === 'reviewer') {
              return { status: 'ok', finalText: 'Reviewer proposal' };
            }
            coderCalls += 1;
            return {
              status: 'ok',
              finalText:
                coderCalls === 1 ? 'Coder proposal' : 'Committed proposal',
            };
          },
          callJudge: async (prompt) => judgeReply(prompt),
          callPlaybook: async () => ({
            state: 'suspended',
            childSessionId: 'review-child',
          }),
          emitStatus: async (message, data) => {
            statuses.push({ message, data });
          },
          ...overrides,
        }),
      ),
    );
    let run: PlaybookRunResult | undefined;
    let rejection: unknown;
    try {
      run = await runtime.handleBossInput({
        text: 'Choose the durable design.',
        signal: signal(),
      });
    } catch (error) {
      rejection = error;
    }
    return { runtime, statuses, run, rejection, host };
  }

  it('names a non-`ok` merge result by the role that reported it, on every surface', async () => {
    let coderCalls = 0;
    const { runtime, statuses, run } = await failedRun({
      callPlayer: async (roleId) => {
        if (roleId === 'reviewer') {
          return { status: 'ok', finalText: 'Reviewer proposal' };
        }
        coderCalls += 1;
        return coderCalls === 1
          ? { status: 'ok', finalText: 'Coder proposal' }
          : { status: 'error', error: 'coder refused' };
      },
    });
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    const cause: Cause = {
      code: 'player-failed',
      evidence: {
        roleId: 'coder',
        error: { name: 'Error', message: 'coder refused' },
      },
    };
    expect(failureCauses(runtime, statuses, run)).toEqual({
      view: cause,
      status: cause,
      result: cause,
      snapshot: cause,
    });
    await runtime.dispose();
  });

  it('names a rejected merge port and keeps its cause across export and restore', async () => {
    let coderCalls = 0;
    const { runtime, statuses, run, rejection, host } = await failedRun({
      callPlayer: async (roleId) => {
        if (roleId === 'reviewer') {
          return { status: 'ok', finalText: 'Reviewer proposal' };
        }
        coderCalls += 1;
        if (coderCalls === 1) return { status: 'ok', finalText: 'Coder proposal' };
        // A thrown string refuses the cause marker; the runtime's own slot
        // supplies the cause live, in the snapshot, and after restore.
        throw 'coder is down';
      },
    });
    expect(run).toBeUndefined();
    expect(rejection).toBe('coder is down');
    const cause: Cause = {
      code: 'player-failed',
      evidence: {
        roleId: 'coder',
        error: { name: 'Error', message: 'coder is down' },
      },
    };
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: cause,
      status: cause,
      snapshot: cause,
    });
    // A later turn that leaves the failure in place keeps the cause bound to
    // it: the runtime's memory is per failure, not per turn.
    await expect(
      runtime.handleBossInput({ text: '', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'no-action' });
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: cause,
      snapshot: cause,
    });
    const snapshot = runtime.exportSnapshot?.();
    await runtime.dispose();

    const restored = createPlaybookRuntime({}, host);
    if (!restored.restore) throw new Error('DECIDE restore is unavailable');
    await restored.restore(session(completePorts({})), snapshot!);
    expect(restored.describe?.().lastError?.cause).toEqual(cause);
    await restored.dispose();
  });

  it('names a refused merge adjudication a judge failure, with its transport error', async () => {
    const { runtime, statuses, run, rejection } = await failedRun({
      callJudge: async (prompt) => {
        if (sourceItemOf(prompt) === 'DECIDE-3') {
          throw new Error('judge is down');
        }
        return judgeReply(prompt);
      },
    });
    const cause: Cause = {
      code: 'judge-failed',
      evidence: {
        reason: 'judge transport failed',
        error: { name: 'Error', message: 'judge is down' },
      },
    };
    // A refused governed adjudication settles the turn as failed rather than
    // rejecting it, and every surface publishes the cause.
    expect(rejection).toBeUndefined();
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(failureCauses(runtime, statuses, run)).toEqual({
      view: cause,
      status: cause,
      result: cause,
      snapshot: cause,
    });
    await runtime.dispose();
  });

  it.each([
    [
      'rejects',
      async (): Promise<PlayerResult> => {
        throw 'reviewer is down';
      },
      { name: 'Error', message: 'reviewer is down' },
    ],
    [
      'returns a malformed result',
      async (): Promise<PlayerResult> =>
        ({ status: 'bogus' }) as unknown as PlayerResult,
      { name: 'TypeError' },
    ],
    [
      'returns a non-`ok` result',
      async (): Promise<PlayerResult> => ({
        status: 'error',
        error: 'reviewer non-ok',
      }),
      { name: 'Error', message: 'reviewer non-ok' },
    ],
  ] as const)(
    'names the proposal that %s while its sibling is still running, not the cancellation',
    async (_label, reviewerResult, error) => {
      const { runtime, statuses, run } = await failedRun({
        callPlayer: async (roleId, _prompt, callSignal) => {
          if (roleId === 'reviewer') return reviewerResult();
          // The sibling stays in flight until the cohort cancels it, and then
          // rejects with the cancellation's own reason, as a port should.
          return new Promise<PlayerResult>((_resolve, reject) => {
            callSignal.addEventListener(
              'abort',
              () => reject(callSignal.reason),
              { once: true },
            );
          });
        },
      });
      expect(run?.outcome).not.toBe('aborted');
      const cause = {
        code: 'player-failed',
        evidence: { roleId: 'reviewer', error },
      };
      expect(failureCauses(runtime, statuses, run)).toMatchObject({
        view: cause,
        status: cause,
        snapshot: cause,
      });
      await runtime.dispose();
    },
  );

  it('keeps a proposal adjudication failure across the no-op turn that follows it', async () => {
    // A frozen error refuses the cause marker, so the cause lives only in the
    // runtime's own memory — which must outlast the turn that decided it.
    const judgeError = Object.freeze(new Error('judge is down'));
    const { runtime, statuses, run, rejection } = await failedRun({
      callJudge: async (prompt) => {
        if (sourceItemOf(prompt) === 'DECIDE-1') throw judgeError;
        return judgeReply(prompt);
      },
    });
    expect(rejection).toBeUndefined();
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    const cause: Cause = {
      code: 'judge-failed',
      evidence: {
        reason: 'judge transport failed',
        error: { name: 'Error', message: 'judge is down' },
      },
    };
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: cause,
      status: cause,
      snapshot: cause,
    });
    // The parallel proposals have no single invocation checkpoint, so the
    // failure offers no retry. A no-op turn still preserves its cause.
    expect(runtime.describe?.().actions).toEqual([]);
    await expect(
      runtime.handleBossInput({ text: '', signal: signal() }),
    ).resolves.toMatchObject({ outcome: 'no-action' });
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: cause,
      snapshot: cause,
    });
    await runtime.dispose();
  });

  it('names a refused proposal adjudication when both proposals refuse', async () => {
    const { runtime, statuses, run } = await failedRun({
      callJudge: async (prompt) => {
        const item = sourceItemOf(prompt);
        if (item === 'DECIDE-1' || item === 'DECIDE-2') {
          throw new Error('judge is down');
        }
        return judgeReply(prompt);
      },
    });
    const cause: Cause = {
      code: 'judge-failed',
      evidence: {
        reason: 'judge transport failed',
        error: { name: 'Error', message: 'judge is down' },
      },
    };
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: cause,
      status: cause,
      snapshot: cause,
    });
    await runtime.dispose();
  });

  it('reads a repository mismatch shared by both proposals as the receipt cause it proves', async () => {
    const { runtime, statuses, run } = await failedRun(
      {},
      createTestEffectHost({ cohortClassifications: ['concurrent-or-foreign-change'] }),
    );
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    const cause = { code: 'foreign-change', evidence: { required: 'unchanged' } };
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: cause,
      status: cause,
      result: cause,
      snapshot: cause,
    });
    await runtime.dispose();
  });

  it('attributes a repeated failure value to the player that failed this time', async () => {
    let attempt = 1;
    const { runtime, statuses, run } = await failedRun({
      callPlayer: async (roleId) => {
        const failing = attempt === 1 ? 'coder' : 'reviewer';
        if (roleId === failing) throw 'provider down';
        return { status: 'ok', finalText: `${roleId} proposal` };
      },
    });
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: { code: 'player-failed', evidence: { roleId: 'coder' } },
    });
    attempt = 2;
    const retry = await runtime
      .handleBossInput({ text: 'Choose again.', signal: signal() })
      .catch((error: unknown) => ({ rejected: error }));
    expect(retry).not.toMatchObject({ outcome: 'no-action' });
    const cause = { code: 'player-failed', evidence: { roleId: 'reviewer' } };
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: cause,
      status: cause,
      snapshot: cause,
    });
    await runtime.dispose();
  });

  it('names the adjudication that failed first, not the player that finished first', async () => {
    const judged: string[] = [];
    const { runtime, statuses, run, rejection } = await failedRun({
      callPlayer: async (roleId) => {
        // Reviewer's player finishes first; both adjudications then refuse,
        // Coder's before Reviewer's.
        if (roleId === 'coder') await new Promise((resolve) => setTimeout(resolve, 5));
        return { status: 'ok', finalText: `${roleId} proposal` };
      },
      callJudge: async (prompt) => {
        const sourceItem = sourceItemOf(prompt);
        const item =
          sourceItem === 'DECIDE-1' || sourceItem === 'DECIDE-2'
            ? sourceItem
            : undefined;
        if (item === undefined) return judgeReply(prompt);
        judged.push(item);
        throw new Error(`${item} judge is down`);
      },
    });
    expect(judged).toEqual(['DECIDE-1', 'DECIDE-2']);
    expect(rejection).toBeUndefined();
    expect(run).toMatchObject({
      outcome: 'failed',
      error: { message: 'DECIDE-1 judge is down' },
    });
    const cause: Cause = {
      code: 'judge-failed',
      evidence: {
        reason: 'judge transport failed',
        error: { name: 'Error', message: 'DECIDE-1 judge is down' },
      },
    };
    expect(failureCauses(runtime, statuses, run)).toMatchObject({
      view: cause,
      status: cause,
      snapshot: cause,
    });
    await runtime.dispose();
  });

  it.each([
    ['a shared string', () => 'provider down'],
    ['a frozen Error', () => Object.freeze(new Error('provider down'))],
    ['an ordinary Error', () => new Error('provider down')],
  ] as const)(
    'names the proposal that failed first when both fail at once with %s',
    async (_label, thrown) => {
      const shared = thrown();
      const { runtime, statuses, run } = await failedRun({
        // Both ports reject in the same tick, Coder's first, so both failures
        // are decided before the cohort cancels either.
        callPlayer: async () => {
          throw shared;
        },
      });
      const cause = { code: 'player-failed', evidence: { roleId: 'coder' } };
      expect(failureCauses(runtime, statuses, run)).toMatchObject({
        view: cause,
        status: cause,
        snapshot: cause,
      });
      await runtime.dispose();
    },
  );

  it('reads a mismatched merge receipt as the repository cause the receipt proves', async () => {
    const { runtime, statuses, run } = await failedRun(
      {},
      // The merge and the follow-up stating the contradiction both leave
      // the repository unchanged.
      createTestEffectHost({
        exclusiveClassifications: ['unchanged', 'unchanged'],
      }),
    );
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    const cause: Cause = {
      code: 'commit-missing',
      evidence: {
        required: 'one-descendant-commit',
        observed: 'unchanged',
        baselineHead: '1'.repeat(40),
        afterHead: '1'.repeat(40),
        paths: { uncommitted: [] },
      },
    };
    expect(failureCauses(runtime, statuses, run)).toEqual({
      view: cause,
      status: cause,
      result: cause,
      snapshot: cause,
    });
    await runtime.dispose();
  });
});

// call-continuation-24 / playbook-runtime-43: DECIDE's proposal cohort through
// its real linked runtime, each member a call of its own until it settles.
describe('DECIDE proposal cohort members as calls of their own', () => {
  const STILL = 'Still working on the proposal.';
  const notYet = (account: string) =>
    JSON.stringify({ reading: 'not-yet', account, followUp: 'Give the proposal now.' });
  const finishes = (telemetry: readonly { topic: string; payload: unknown }[]) =>
    telemetry
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .filter(({ type }) => type === 'player.call.finished')
      .map(({ payload }) => {
        const { roleId, status } = payload as { roleId: string; status: string };
        return { roleId, status };
      });
  const activeLeaves = (telemetry: readonly { topic: string; payload: unknown }[]) =>
    telemetry
      .filter(({ topic }) => topic === 'playbook.fsm.state')
      .flatMap(({ payload }) => (payload as { state: { activeStateIds: string[] } }).state.activeStateIds);
  const noContinuation = (runtime: ReturnType<typeof createPlaybookRuntime>) => {
    expect(runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toBeUndefined();
    expect(runtime.describe!().actions.filter(({ id }) => id.startsWith('retry:'))).toEqual([]);
  };

  it("follows up the Coder exclusively and accepts its proposal, then fails the cohort under the Reviewer's cause once its allowance is spent, advertising no continuation (call-continuation-24)", async () => {
    const calls = { coder: 0, reviewer: 0 };
    const judged: Array<{ role: string; reply: string }> = [];
    let inFlight = 0;
    const overlaps: number[] = [];
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const host = createTestEffectHost();
    const runtime = createPlaybookRuntime({}, host);
    await runtime.init(session(completePorts({
      callPlayer: async (roleId) => {
        const count = ++calls[roleId as 'coder' | 'reviewer'];
        inFlight += 1;
        overlaps.push(inFlight);
        // The Coder's follow-up settles well before the Reviewer's next one
        // starts: a sibling's follow-up still in flight refuses it.
        await new Promise((resolve) => setTimeout(resolve, roleId === 'coder' ? 2 : 15));
        inFlight -= 1;
        if (roleId === 'coder') {
          return { status: 'ok', finalText: count === 1 ? STILL : 'Coder proposal' };
        }
        return { status: 'ok', finalText: STILL };
      },
      callJudge: async (prompt) => {
        const item = sourceItemOf(prompt);
        const role = item === 'DECIDE-1' ? 'coder' : item === 'DECIDE-2' ? 'reviewer' : 'other';
        const reply = judgedOutput(prompt) === STILL
          ? notYet(role === 'coder' ? 'The proposal is promised, not given.' : 'Still no proposal.')
          : judgeReply(prompt);
        judged.push({ role, reply });
        return reply;
      },
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    const cause = { code: 'no-outcome', evidence: { reply: 'not-yet', account: 'Still no proposal.' } };
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' }, error: { cause } });
    expect(runtime.describe!().lastError?.cause).toEqual(cause);
    // The Coder's one follow-up, accepted as a proposal; the Reviewer's two.
    expect(calls).toEqual({ coder: 2, reviewer: 3 });
    expect(judged.filter(({ role }) => role === 'coder').map(({ reply }) => JSON.parse(reply)))
      .toEqual([
        { reading: 'not-yet', account: 'The proposal is promised, not given.', followUp: 'Give the proposal now.' },
        { guard: 'proposed' },
      ]);
    // The first exchanges ran together; every later one ran as an exclusive
    // exchange of its own member, outside the cohort, a boundary that may
    // change nothing.
    expect(overlaps.slice(0, 2)).toEqual([1, 2]);
    const boundaries = host.readEffectLedger().boundaries;
    expect(boundaries.filter(({ cohortId }) => cohortId !== undefined)).toHaveLength(2);
    const later = boundaries.filter(({ cohortId }) => cohortId === undefined);
    expect(later.map(({ roleId }) => roleId).sort()).toEqual(['coder', 'reviewer', 'reviewer']);
    for (const boundary of later) expect(boundary.dispositions).toEqual(['unchanged']);
    // The cohort failed as a whole: no proposal reached the join, no merge ran.
    expect(activeLeaves(telemetry)).not.toContain('synthesizeCommit');
    noContinuation(runtime);
    await runtime.dispose();
  });

  it.each([
    {
      name: 'stops',
      host: () => createTestEffectHost(),
      reviewerLater: (): PlayerResult => ({ status: 'error', error: 'reviewer crashed' }),
      cause: { code: 'player-failed', evidence: { roleId: 'reviewer' } },
    },
    {
      name: 'is held',
      // The cohort's receipt, then the Reviewer's later exchange: a foreign change.
      host: () => createTestEffectHost({ exclusiveClassifications: ['concurrent-or-foreign-change'] }),
      reviewerLater: (): PlayerResult => ({ status: 'ok', finalText: 'Reviewer proposal' }),
      cause: { code: 'foreign-change', evidence: { required: 'unchanged' } },
    },
  ])("fails the cohort and never starts the Coder's follow-up waiting its turn where the Reviewer's call $name (playbook-runtime-43)", async ({ host: makeHost, reviewerLater, cause }) => {
    const calls = { coder: 0, reviewer: 0 };
    let coderSignal: AbortSignal | undefined;
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const host = makeHost();
    const runtime = createPlaybookRuntime({}, host);
    await runtime.init(session(completePorts({
      callPlayer: async (roleId, _prompt, callSignal) => {
        const count = ++calls[roleId as 'coder' | 'reviewer'];
        if (count === 1) {
          // The Reviewer finishes first, is read first, and follows up first;
          // the Coder's follow-up waits its turn behind it (call-continuation-17).
          if (roleId === 'coder') await new Promise((resolve) => setTimeout(resolve, 10));
          return { status: 'ok', finalText: STILL };
        }
        if (roleId === 'reviewer') {
          await new Promise((resolve) => setTimeout(resolve, 2));
          return reviewerLater();
        }
        coderSignal = callSignal;
        return await new Promise<PlayerResult>((_resolve, reject) => {
          callSignal.addEventListener('abort', () => reject(callSignal.reason), { once: true });
        });
      },
      callJudge: async (prompt) =>
        judgedOutput(prompt) === STILL ? notYet('The proposal is promised, not given.') : judgeReply(prompt),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(runtime.describe!().lastError?.cause).toMatchObject(cause);
    // The Coder's follow-up, decided but waiting its turn, never started.
    expect(calls).toEqual({ coder: 1, reviewer: 2 });
    expect(coderSignal).toBeUndefined();
    expect(finishes(telemetry).filter(({ roleId }) => roleId === 'coder')).toEqual([
      { roleId: 'coder', status: 'ok' },
    ]);
    expect(activeLeaves(telemetry)).not.toContain('synthesizeCommit');
    noContinuation(runtime);
    await runtime.dispose();
  });

  it("fails the cohort and stops the Coder's follow-up in flight where the Reviewer's call parks at its first reading (playbook-runtime-43)", async () => {
    const calls = { coder: 0, reviewer: 0 };
    let coderSignal: AbortSignal | undefined;
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({}, createTestEffectHost());
    await runtime.init(session(completePorts({
      callPlayer: async (roleId, _prompt, callSignal) => {
        const count = ++calls[roleId as 'coder' | 'reviewer'];
        if (count === 1) {
          return { status: 'ok', finalText: roleId === 'coder' ? STILL : 'I will not propose.' };
        }
        coderSignal = callSignal;
        return await new Promise<PlayerResult>((_resolve, reject) => {
          callSignal.addEventListener('abort', () => reject(callSignal.reason), { once: true });
        });
      },
      // The Reviewer's call parks only once the record of its settlement is
      // saved, by which time the Coder's follow-up is in flight.
      recordStep: async (step) => {
        if (step.result?.exchange !== 'none-can-fit') return;
        while (coderSignal === undefined) {
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
      },
      callJudge: async (prompt) =>
        judgedOutput(prompt) === STILL
          ? notYet('The proposal is promised, not given.')
          : JSON.stringify({ reading: 'none-can-fit', account: 'It refuses the step.' }),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(runtime.describe!().lastError?.cause).toEqual({
      code: 'no-outcome',
      evidence: { reply: 'none-can-fit', account: 'It refuses the step.' },
    });
    expect(calls).toEqual({ coder: 2, reviewer: 1 });
    expect(coderSignal?.aborted).toBe(true);
    expect(finishes(telemetry).filter(({ roleId }) => roleId === 'coder').at(-1)).toEqual({
      roleId: 'coder',
      status: 'aborted',
    });
    expect(activeLeaves(telemetry)).not.toContain('synthesizeCommit');
    noContinuation(runtime);
    await runtime.dispose();
  });

  // troubleshooting-5 / troubleshooting-16: the cohort's telemetry through the
  // real run record and outline, each member a step of its own.
  const outlineLines = (telemetry: readonly { topic: string; payload: unknown }[]) => {
    const index = createRunRecordIndex();
    index.add({
      entries: telemetry.map((record, i) => ({ seq: i + 1, record: { type: 'captain_telemetry', ...record } })),
    });
    return renderRunOutline(scopeRun(index, DECIDE_TEST_SESSION_ID), {
      ledger: replayLedger([]),
      quote: (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(),
    })!.split('\n');
  };
  const CODER_STEP = '- Coder is independently proposing a design for the topic. — role coder, player not recorded';
  const REVIEWER_STEP = '- Reviewer is independently proposing a design for the topic. — role reviewer, player not recorded';

  it('outlines each member that runs together with its own accepted result, the Coder\'s accepted while the Reviewer, started later, is under way (troubleshooting-16)', async () => {
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({});
    await runtime.init(session(completePorts({
      callPlayer: async (roleId) => {
        if (roleId === 'reviewer') await new Promise((resolve) => setTimeout(resolve, 20));
        return { status: 'ok', finalText: roleId === 'reviewer' ? 'Reviewer proposal' : 'Coder proposal' };
      },
      // The merge goes no further than its own step: no nested REVIEW.
      callJudge: async (prompt) =>
        sourceItemOf(prompt) === 'DECIDE-3' ? JSON.stringify({ guard: 'needsBossReply' }) : judgeReply(prompt),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    expect(outlineLines(telemetry).slice(0, 2)).toEqual([
      `${CODER_STEP}; result proposed`,
      `${REVIEWER_STEP}; result proposed`,
    ]);
    await runtime.dispose();
  });

  it("outlines the call-continuation-24 cohort as two steps, each with its own exchanges, the cause naming no role on the step of the latest call (troubleshooting-16)", async () => {
    const calls = { coder: 0, reviewer: 0 };
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({}, createTestEffectHost());
    await runtime.init(session(completePorts({
      callPlayer: async (roleId) => {
        const count = ++calls[roleId as 'coder' | 'reviewer'];
        await new Promise((resolve) => setTimeout(resolve, roleId === 'coder' ? 2 : 15));
        if (roleId === 'coder') {
          return { status: 'ok', finalText: count === 1 ? STILL : 'Coder proposal' };
        }
        return { status: 'ok', finalText: STILL };
      },
      callJudge: async (prompt) =>
        judgedOutput(prompt) === STILL
          ? notYet(sourceItemOf(prompt) === 'DECIDE-1' ? 'The proposal is promised, not given.' : 'Still no proposal.')
          : judgeReply(prompt),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    expect(run).toMatchObject({ outcome: 'failed', error: { cause: { code: 'no-outcome' } } });
    expect(calls).toEqual({ coder: 2, reviewer: 3 });
    // The Coder's proposal never reached an accepted outcome, the cohort
    // failing as a whole; the `no-outcome` cause names no role, so it stands
    // on the step of the latest call, the Reviewer's that spent its allowance.
    expect(outlineLines(telemetry)).toEqual([
      `${CODER_STEP}, 2 exchanges; no result recorded`,
      `${REVIEWER_STEP}, 3 exchanges; failed: no-outcome`,
    ]);
    await runtime.dispose();
  });

  it.each([
    { name: "the Coder's adjudication alone", refused: ['DECIDE-1'] },
    { name: 'both adjudications, the Coder\'s first', refused: ['DECIDE-1', 'DECIDE-2'] },
  ])('names the member whose failure failed the cohort in the failed transition and outlines the failure on it, though the cause names no role, where $name refuses (playbook-runtime-90, troubleshooting-5)', async ({ refused }) => {
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({}, createTestEffectHost());
    await runtime.init(session(completePorts({
      callPlayer: async (roleId) => {
        // The Reviewer's player finishes first; the Coder's adjudication is
        // still the one refused first.
        if (roleId === 'coder') await new Promise((resolve) => setTimeout(resolve, 5));
        return { status: 'ok', finalText: `${roleId} proposal` };
      },
      callJudge: async (prompt) => {
        const item = sourceItemOf(prompt);
        if (item !== undefined && refused.includes(item)) throw new Error(`${item} judge is down`);
        return judgeReply(prompt);
      },
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    expect(run).toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
      error: { cause: { code: 'judge-failed' } },
    });
    expect((run as { error?: { cause?: { evidence?: object } } }).error?.cause?.evidence).not.toHaveProperty('roleId');
    const trace = telemetry
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload as PlaybookTraceEvent);
    // The Coder's call is not the one started last: the old rule, the step of
    // the latest call, would have named the Reviewer.
    const started = trace
      .filter(({ type }) => type === 'player.call.started')
      .map(({ payload }) => (payload as { stateId: string }).stateId);
    expect(started).toEqual(['askCoderProposal', 'askReviewerProposal']);
    const failedTransitions = trace.filter(
      ({ type, payload }) =>
        type === 'fsm.transition' &&
        (payload as { state?: { stateId?: string } }).state?.stateId === 'failed',
    );
    expect(failedTransitions).toHaveLength(1);
    expect(failedTransitions[0]!.payload).toMatchObject({ failedStateId: 'askCoderProposal' });
    expect(outlineLines(telemetry)).toEqual([
      `${CODER_STEP}; failed: judge-failed`,
      `${REVIEWER_STEP}; no result recorded`,
    ]);
    await runtime.dispose();
  });

  it("names the Reviewer's member in the failed transition of the call-continuation-24 cohort, whose cause names no role (playbook-runtime-90)", async () => {
    const calls = { coder: 0, reviewer: 0 };
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({}, createTestEffectHost());
    await runtime.init(session(completePorts({
      callPlayer: async (roleId) => {
        const count = ++calls[roleId as 'coder' | 'reviewer'];
        await new Promise((resolve) => setTimeout(resolve, roleId === 'coder' ? 2 : 15));
        if (roleId === 'coder') {
          return { status: 'ok', finalText: count === 1 ? STILL : 'Coder proposal' };
        }
        return { status: 'ok', finalText: STILL };
      },
      callJudge: async (prompt) =>
        judgedOutput(prompt) === STILL
          ? notYet(sourceItemOf(prompt) === 'DECIDE-1' ? 'The proposal is promised, not given.' : 'Still no proposal.')
          : judgeReply(prompt),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    expect(run).toMatchObject({ outcome: 'failed', error: { cause: { code: 'no-outcome' } } });
    const failed = telemetry
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .filter(({ type, payload }) =>
        type === 'fsm.transition' &&
        (payload as { state?: { stateId?: string } }).state?.stateId === 'failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]!.payload).toMatchObject({ failedStateId: 'askReviewerProposal' });
    await runtime.dispose();
  });

  it("records the exchange Boss's answer to a member's question starts under a new UUID at the first place (call-continuation-24)", async () => {
    let coderCalls = 0;
    const starts: Array<{ step: PlaybookStepRecord }> = [];
    const runtime = createPlaybookRuntime({});
    await runtime.init(session(completePorts({
      recordStep: async (step) => {
        if (step.exchange !== undefined && step.result === undefined) {
          starts.push(JSON.parse(JSON.stringify({ step })));
        }
      },
      callPlayer: async (roleId) => {
        if (roleId === 'coder') coderCalls += 1;
        return {
          status: 'ok',
          resumeToken: `${roleId}-thread`,
          finalText: roleId === 'reviewer' ? 'Reviewer proposal' : coderCalls > 1 ? 'Coder proposal' : 'Which store should it use?',
        };
      },
      callJudge: async (prompt) => {
        if (isClassifierPrompt(prompt)) return JSON.stringify({ type: 'BOSS_REPLY', questionId: 'askCoderProposal' });
        return judgedOutput(prompt) === 'Which store should it use?'
          ? JSON.stringify({ guard: 'needsBossReply' })
          : JSON.stringify({ guard: 'proposed' });
      },
    })));
    await runtime.handleBossInput({ text: 'Compare designs.', signal: signal() });
    await runtime.handleBossInput({ text: 'Use the file store.', signal: signal() });
    // No checkpoint keeps a member's identity: the answer's exchange is a new
    // call, its count beginning again.
    const [asking, answer] = starts
      .filter(({ step }) => step.stateId === 'askCoderProposal')
      .map(({ step }) => step.exchange!);
    expect(answer).toEqual({ operationId: expect.any(String), ordinal: 1, allowance: false });
    expect(answer!.operationId).not.toBe(asking!.operationId);
    await runtime.dispose();
  });

  // troubleshooting-5: the current stop governs who waits on Boss. Both
  // members ask; Boss answers only the Coder, whose resumed exchange then
  // fails or asks again. The Reviewer's question is no longer among the
  // steps under way once the Coder is resumed alone.
  const bothAskThenCoderResumed = async (resumed: 'fails' | 'asks') => {
    let coderCalls = 0;
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({});
    await runtime.init(session(completePorts({
      callPlayer: async (roleId) => {
        if (roleId === 'coder') coderCalls += 1;
        if (roleId === 'coder' && coderCalls > 1 && resumed === 'fails') {
          return { status: 'error', error: 'Coder transport lost' };
        }
        return { status: 'ok', resumeToken: `${roleId}-thread`, finalText: `Need ${roleId} clarification` };
      },
      callJudge: async (prompt) =>
        isClassifierPrompt(prompt)
          ? JSON.stringify({ type: 'BOSS_REPLY', questionId: 'askCoderProposal' })
          : JSON.stringify({ guard: 'needsBossReply' }),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    await runtime.handleBossInput({ text: 'Compare designs.', signal: signal() });
    const asked = outlineLines(telemetry);
    const run = await runtime.handleBossInput({ text: 'Use approach A.', signal: signal() });
    await runtime.dispose();
    return { asked, run, after: outlineLines(telemetry), coderCalls };
  };

  it('outlines both members waiting on Boss once both have asked (troubleshooting-5)', async () => {
    const { asked } = await bothAskThenCoderResumed('asks');
    // The turn parks on a transition whose pending questions name both states.
    expect(asked).toEqual([
      `${CODER_STEP}; waiting on Boss`,
      `${REVIEWER_STEP}; waiting on Boss`,
    ]);
  });

  it("leaves no step waiting on Boss once the Coder's resumed exchange fails, the Reviewer's question no longer under way (troubleshooting-5)", async () => {
    const { run, after, coderCalls } = await bothAskThenCoderResumed('fails');
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' }, error: { cause: { code: 'player-failed' } } });
    expect(coderCalls).toBe(2);
    expect(after.some((line) => line.includes('waiting on Boss'))).toBe(false);
    expect(after).toEqual([
      `${CODER_STEP}; result needsBossReply`,
      `${REVIEWER_STEP}; result needsBossReply`,
      `${CODER_STEP}; failed: player-failed`,
    ]);
  });

  it("outlines both members waiting on Boss again where the Coder's resumed exchange asks again (troubleshooting-5)", async () => {
    const { run, after, coderCalls } = await bothAskThenCoderResumed('asks');
    expect(run).toMatchObject({ outcome: 'quiescent' });
    expect(coderCalls).toBe(2);
    // The final transition's pending questions name both states.
    expect(after).toEqual([
      `${CODER_STEP}; result needsBossReply`,
      `${REVIEWER_STEP}; waiting on Boss`,
      `${CODER_STEP}; waiting on Boss`,
    ]);
  });
});

// playbook-29 (verifying playbook-28): through the real shell, its
// repository-effect host and a real Git worktree, a DECIDE proposal call that
// leaves a stray file and replies empty fails its repository check, so the
// fixed request after an empty `ok` reply is not asked, no automatic player
// call starts, and the evidence is retained. Its flat counterpart, a call's
// own uncommitted work passing the check, is driven in
// src/call-continuation.integration.test.ts.
describe('DECIDE empty reply over a stray file through the real shell (playbook-29)', () => {
  it("asks no fixed request after an empty reply over the proposal call's stray file", async () => {
    const root = await mkdtemp(join(tmpdir(), 'decide-empty-stray-'));
    const cwd = join(root, 'repo');
    await mkdir(cwd);
    const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    git('init', '-q');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    await writeFile(join(cwd, 'source.txt'), 'baseline');
    git('add', '.');
    git('commit', '-qm', 'baseline');
    const calls = { coder: 0, reviewer: 0, judge: 0 };
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: { model?: string }) {
        let text: string;
        if (prompt.includes('Select exactly one action from the closed set')) text = '{"action":"respond","text":"Choose how to continue."}';
        else if (prompt.includes('An action just settled for the current Boss turn')) text = 'The proposal step stopped.';
        else if (prompt.includes('This is hidden control work.')) {
          calls.judge += 1;
          text = JSON.stringify({ guard: 'proposed' });
        } else if (options?.model === 'reviewer-model') {
          calls.reviewer += 1;
          text = 'Reviewer proposal';
        } else {
          calls.coder += 1;
          await writeFile(join(cwd, 'stray.txt'), 'stray\n');
          text = '';
        }
        yield {
          type: 'done',
          agent: this.agent,
          timestamp: Date.now(),
          sessionId: 'fixture',
          payload: { status: 'success', result: text, usage: { toolUses: 0 }, durationMs: 1, resumeToken: 'token' },
        };
      }
      async isAvailable() {
        return true;
      }
    }
    const configPath = join(root, 'playbook.config.yaml');
    await writeFile(
      configPath,
      'captain: {adapter: claude, model: captain-model}\nplayers:\n  coder: {adapter: claude, model: coder-model}\n  reviewer: {adapter: claude, model: reviewer-model}\nplaybooks:\n  decide:\n    from: mod://decide\n    roles: {coder: coder, reviewer: reviewer}\n',
    );
    const loadModule = async () => ({ default: decideRegistry });
    const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
    const store = createSessionStore({ sessionsDir: join(root, 'sessions') });
    const controller = await openSessionHost({
      store,
      mode: 'new',
      cwd,
      config,
      loadModule,
      adapterImports: { claude: async () => Adapter } as never,
    });
    try {
      const settled = await controller.handleBossTurn('/decide Choose a durable design.');
      // One proposal exchange each; the Coder's empty reply over its stray
      // file starts no further exchange — no fixed request, no player call.
      expect(calls.coder).toBe(1);
      expect(calls.reviewer).toBe(1);
      expect(calls.judge).toBe(0);
      const coder = settled.effectLedger.boundaries.filter(({ roleId }) => roleId === 'coder');
      expect(coder).toHaveLength(1);
      // Within the cohort the host cannot attribute the file: the receipt is
      // complete but changed, and the check fails.
      expect(coder[0]!.physicalReceipt?.classification).not.toBe('unchanged');
      expect(Object.keys(coder[0]!.physicalReceipt?.after?.projection ?? {})).toEqual(['stray.txt']);
      expect(coder[0]!.check).toBe('failed');
      expect(coder[0]!.finalText).toBe('');
      // The evidence is retained: the stray file stays and the run stops
      // short of the merge.
      expect(git('status', '--porcelain')).toContain('stray.txt');
      expect(settled.effectLedger.boundaries.map(({ sourceStateId }) => sourceStateId)).not.toContain('decide.synthesizeCommit');
      expect(settled.snapshot.frames?.[0]?.runtime.state.stateId).not.toBe('awaitBossReply');
    } finally {
      await controller.dispose();
      await rm(root, { recursive: true, force: true });
    }
  });
});

// call-continuation-17 / playbook-runtime-43: with both members read not yet,
// each member is followed up within its own allowance in turn — at most one
// later exchange among the cohort's members in flight, the next starting once
// the one before it settles — whatever the timing of their first exchanges.
describe('DECIDE cohort member follow-ups beside a sibling still following up', () => {
  const STILL = 'Still working on the proposal.';
  const notYet = (account: string) =>
    JSON.stringify({ reading: 'not-yet', account, followUp: 'Give the proposal now.' });
  const activeLeaves = (telemetry: readonly { topic: string; payload: unknown }[]) =>
    telemetry
      .filter(({ topic }) => topic === 'playbook.fsm.state')
      .flatMap(({ payload }) => (payload as { state: { activeStateIds: string[] } }).state.activeStateIds);
  const finishes = (telemetry: readonly { topic: string; payload: unknown }[]) =>
    telemetry
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .filter(({ type }) => type === 'player.call.finished')
      .map(({ payload }) => {
        const { roleId, status } = payload as { roleId: string; status: string };
        return { roleId, status };
      });

  it("fails the cohort under the Reviewer's no-outcome cause once its allowance is spent after the Coder's follow-up answers late, its proposal not delivered", async () => {
    const calls = { coder: 0, reviewer: 0 };
    const later: string[] = [];
    let laterInFlight = 0;
    let laterMost = 0;
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({}, createTestEffectHost());
    await runtime.init(session(completePorts({
      callPlayer: async (roleId) => {
        const count = ++calls[roleId as 'coder' | 'reviewer'];
        if (count === 1) {
          await new Promise((resolve) => setTimeout(resolve, 2));
          return { status: 'ok', finalText: STILL };
        }
        later.push(roleId);
        laterMost = Math.max(laterMost, ++laterInFlight);
        try {
          await new Promise((resolve) => setTimeout(resolve, roleId === 'coder' ? 60 : 2));
        } finally {
          laterInFlight -= 1;
        }
        return { status: 'ok', finalText: roleId === 'coder' ? 'Coder proposal' : STILL };
      },
      callJudge: async (prompt) =>
        judgedOutput(prompt) === STILL ? notYet('Still no proposal.') : judgeReply(prompt),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(runtime.describe!().lastError?.cause).toEqual({
      code: 'no-outcome',
      evidence: { reply: 'not-yet', account: 'Still no proposal.' },
    });
    // The Coder, read first, follows up first; the Reviewer's follow-ups wait
    // for it to settle, then spend the Reviewer's own allowance.
    expect(calls).toEqual({ coder: 2, reviewer: 3 });
    expect(later).toEqual(['coder', 'reviewer', 'reviewer']);
    expect(laterMost).toBe(1);
    // The Coder's accepted proposal is not delivered: no join, no merge.
    expect(activeLeaves(telemetry)).not.toContain('synthesizeCommit');
    await runtime.dispose();
  });

  it("holds the Reviewer's follow-up behind the Coder's follow-up that never answers, starting none of it before Boss cancels the turn", async () => {
    const calls = { coder: 0, reviewer: 0 };
    let coderSignal: AbortSignal | undefined;
    const controller = new AbortController();
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({}, createTestEffectHost());
    await runtime.init(session(completePorts({
      callPlayer: async (roleId, _prompt, callSignal) => {
        const count = ++calls[roleId as 'coder' | 'reviewer'];
        if (count === 1 || roleId === 'reviewer') {
          await new Promise((resolve) => setTimeout(resolve, 2));
          return { status: 'ok', finalText: STILL };
        }
        coderSignal = callSignal;
        // Long enough for the Reviewer's reading and its follow-up to run,
        // were it not waiting its turn.
        setTimeout(() => controller.abort(new Error('Boss cancelled')), 40);
        return await new Promise<PlayerResult>((_resolve, reject) => {
          callSignal.addEventListener('abort', () => reject(callSignal.reason), { once: true });
        });
      },
      callJudge: async (prompt) =>
        judgedOutput(prompt) === STILL ? notYet('Still no proposal.') : judgeReply(prompt),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({
      text: 'Choose the durable design.',
      signal: controller.signal,
    });
    expect(run).toMatchObject({ outcome: 'aborted' });
    // The Coder's follow-up was first in turn; the Reviewer's, waiting behind
    // it, never started.
    expect(calls).toEqual({ coder: 2, reviewer: 1 });
    expect(coderSignal?.aborted).toBe(true);
    expect(finishes(telemetry).filter(({ roleId }) => roleId === 'coder').at(-1)).toEqual({
      roleId: 'coder',
      status: 'aborted',
    });
    expect(activeLeaves(telemetry)).not.toContain('synthesizeCommit');
    await runtime.dispose();
  });

  it.each([
    { name: 'the Coder', first: 'coder' as const },
    { name: 'the Reviewer', first: 'reviewer' as const },
  ])('settles the cohort and delivers both proposals where each is read not yet once and $name finishes its first exchange first', async ({ first }) => {
    const calls = { coder: 0, reviewer: 0 };
    const later: Array<{ roleId: string; event: 'start' | 'finish' }> = [];
    let laterInFlight = 0;
    let laterMost = 0;
    let commitPrompt: string | undefined;
    const telemetry: Array<{ topic: string; payload: unknown }> = [];
    const runtime = createPlaybookRuntime({}, createTestEffectHost());
    await runtime.init(session(completePorts({
      callPlayer: async (roleId, prompt) => {
        const count = ++calls[roleId as 'coder' | 'reviewer'];
        if (count === 1) {
          await new Promise((resolve) => setTimeout(resolve, roleId === first ? 2 : 15));
          return { status: 'ok', finalText: STILL };
        }
        if (roleId === 'coder' && count === 3) {
          commitPrompt = prompt;
          return { status: 'ok', finalText: 'Committed proposal' };
        }
        later.push({ roleId, event: 'start' });
        laterMost = Math.max(laterMost, ++laterInFlight);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
        } finally {
          laterInFlight -= 1;
          later.push({ roleId, event: 'finish' });
        }
        return {
          status: 'ok',
          finalText: roleId === 'coder' ? 'Coder proposal' : 'Reviewer proposal',
        };
      },
      callJudge: async (prompt) =>
        judgedOutput(prompt) === STILL ? notYet('Still no proposal.') : judgeReply(prompt),
      callPlaybook: async () => ({ state: 'suspended', childSessionId: 'review-child' }),
      emitTelemetry: async (record) => {
        telemetry.push(record);
      },
    })));
    const run = await runtime.handleBossInput({ text: 'Choose the durable design.', signal: signal() });
    // Both proposals reached the join and the Coder's commit, which carries
    // the Reviewer's (the Coder's own is on its session); no defect.
    expect(run).toMatchObject({ outcome: 'suspended' });
    expect(runtime.describe!().lastError).toBeUndefined();
    expect(calls).toEqual({ coder: 3, reviewer: 2 });
    expect(activeLeaves(telemetry)).toContain('synthesizeCommit');
    expect(commitPrompt).toContain("> Reviewer's independent proposal: Reviewer proposal");
    // The later exchanges never overlapped, the member read first going first.
    expect(laterMost).toBe(1);
    const second = first === 'coder' ? 'reviewer' : 'coder';
    expect(later).toEqual([
      { roleId: first, event: 'start' },
      { roleId: first, event: 'finish' },
      { roleId: second, event: 'start' },
      { roleId: second, event: 'finish' },
    ]);
    await runtime.dispose();
  });
});
