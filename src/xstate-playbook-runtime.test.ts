// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
//
// Unit tests for the generic linked-runtime factory (DR-019): the thin-module
// contract slc/link.md §Output emits — a machine plus a small spec — driven
// end to end over synthetic FSMs that exercise every provided actor kind
// (player, script, captain, nested playbook) and the generic strategy
// defaults (entry event, parked-state classifier, prompt composition,
// adjudication, statuses).

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { assign, createActor, createMachine } from 'xstate';

import type {
  PlaybookEffectBoundary,
  PlaybookEffectLedger,
  PlaybookEffectLedgerCommandBatch,
  PlaybookAdoptionContext,
  PlaybookDeliveryView,
  PlaybookPorts,
  PlaybookRepositoryObservation,
  PlaybookRepositoryReceipt,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
  PlaybookTraceEvent,
  PlayerSessionStore,
  PlayerResult,
} from './runtime.js';
import {
  assertPlaybookEffectLedger,
  createXStatePlaybookRuntime,
  createPlayerBridge,
  normalizeError,
  defaultComposeCaptainPrompt,
  defaultComposePlayerPrompt,
  defaultExtractRequiredFields,
  emptyPlaybookEffectLedger,
  normalizePlaybookSnapshot,
  CAPTAIN_FOLLOW_UP_MARK,
  PLAYER_FINISH_INSTRUCTION,
  PLAYER_FOLLOW_UP_INSTRUCTION,
  PLAYER_GO_ON_REQUEST,
  playerReceiptAccount,
  reconcilePlaybookSemanticEvidence,
  resumableStateIdsFromMachine,
  stateDescriptionsFromMachine,
  RUNTIME_ABI,
  SUPPORTED_ARTIFACT_SCHEMAS,
  type XStatePlaybookRuntimeConstruction,
  type XStatePlaybookRuntimeSpec,
} from './xstate-runtime.js';
import { SCRIPT_OUTPUT_CODE_PAGES } from './script-output.js';
import { windowsSystemCodePage } from './test-support/code-pages.ts';
import { branchMachine } from '../reference/branch/playbooks/branch/branch.playbook/branch.fsm.js';
import { _internal as branchArtifact } from '../reference/branch/playbooks/branch/branch.playbook/branch.playbook.js';
import { captainMachine as maintainedCaptainMachine } from '../reference/sdlc/captain.playbook/captain.fsm.js';
import createCaptainPlaybookRuntime, {
  _internal as captainArtifact,
} from '../reference/sdlc/captain.playbook/captain.playbook.js';
import { codeMachine } from '../reference/code/playbooks/code/code.playbook/code.fsm.js';
import createCodePlaybookRuntime, {
  _internal as codeArtifact,
} from '../reference/code/playbooks/code/code.playbook/code.playbook.js';
import { devMachine } from '../reference/dev/playbooks/dev/dev.playbook/dev.fsm.js';
import { _internal as devArtifact } from '../reference/dev/playbooks/dev/dev.playbook/dev.playbook.js';
import { decideMachine } from '../reference/decide/playbooks/decide/decide.playbook/decide.fsm.js';
import createDecidePlaybookRuntime, {
  _internal as decideArtifact,
  type PlaybookHostCapabilities as DecidePlaybookHostCapabilities,
} from '../reference/decide/playbooks/decide/decide.playbook/decide.playbook.js';
import { inspectMachine } from '../reference/inspect/playbooks/inspect/inspect.playbook/inspect.fsm.js';
import { _internal as inspectArtifact } from '../reference/inspect/playbooks/inspect/inspect.playbook/inspect.playbook.js';
import { prMachine } from '../reference/pr/playbooks/pr/pr.playbook/pr.fsm.js';
import { _internal as prArtifact } from '../reference/pr/playbooks/pr/pr.playbook/pr.playbook.js';
import { reviewMachine } from '../reference/review/playbooks/review/review.playbook/review.fsm.js';
import reviewRuntime, { _internal as reviewArtifact } from '../reference/review/playbooks/review/review.playbook/review.playbook.js';
import { referencePlaybookModules } from './test-support/reference-modules.ts';

/** The player output a governed judge prompt reads, without its further evidence. */
const judgedOutput = (prompt: string): string =>
  /just produced this output:\n\n```\n([\s\S]*?)\n```/.exec(prompt)?.[1] ?? prompt;

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const meta = (stateId: string) => ({
  playbook: { stateId, description: `${stateId} state` },
});

const roleMeta = (stateId: string, role: string) => ({
  playbook: { ...meta(stateId).playbook, role },
});

function declaredRootFinalStateIds(machine: unknown): ReadonlySet<string> {
  const states = (
    machine as {
      config?: {
        states?: Readonly<
          Record<
            string,
            {
              type?: unknown;
              meta?: { playbook?: { stateId?: unknown } };
            }
          >
        >;
      };
    }
  ).config?.states;
  const ids = new Set<string>();
  for (const state of Object.values(states ?? {})) {
    if (state.type !== 'final') continue;
    const stateId = state.meta?.playbook?.stateId;
    if (typeof stateId === 'string') ids.add(stateId);
  }
  return ids;
}

// FSM export names are not path-derived, so this registry is explicit; the
// discovery assertion below proves that it remains exhaustive.
const maintainedArtifactFinalMetadata = [
  {
    label: 'BRANCH',
    artifactPath: 'reference/branch/playbooks/branch/branch.playbook/branch.playbook.ts',
    machine: branchMachine,
    unfinishedFinalStateIds: branchArtifact.UNFINISHED_FINAL_STATE_IDS,
  },
  {
    label: 'CAPTAIN',
    artifactPath: 'reference/sdlc/captain.playbook/captain.playbook.ts',
    machine: maintainedCaptainMachine,
    unfinishedFinalStateIds: captainArtifact.UNFINISHED_FINAL_STATE_IDS,
  },
  {
    label: 'CODE',
    artifactPath: 'reference/code/playbooks/code/code.playbook/code.playbook.ts',
    machine: codeMachine,
    unfinishedFinalStateIds: codeArtifact.UNFINISHED_FINAL_STATE_IDS,
  },
  {
    label: 'DECIDE',
    artifactPath: 'reference/decide/playbooks/decide/decide.playbook/decide.playbook.ts',
    machine: decideMachine,
    unfinishedFinalStateIds: decideArtifact.UNFINISHED_FINAL_STATE_IDS,
  },
  {
    label: 'DEV',
    artifactPath: 'reference/dev/playbooks/dev/dev.playbook/dev.playbook.ts',
    machine: devMachine,
    unfinishedFinalStateIds: devArtifact.UNFINISHED_FINAL_STATE_IDS,
  },
  {
    label: 'INSPECT',
    artifactPath: 'reference/inspect/playbooks/inspect/inspect.playbook/inspect.playbook.ts',
    machine: inspectMachine,
    unfinishedFinalStateIds: inspectArtifact.UNFINISHED_FINAL_STATE_IDS,
  },
  {
    label: 'PR',
    artifactPath: 'reference/pr/playbooks/pr/pr.playbook/pr.playbook.ts',
    machine: prMachine,
    unfinishedFinalStateIds: prArtifact.UNFINISHED_FINAL_STATE_IDS,
  },
  {
    label: 'REVIEW',
    artifactPath: 'reference/review/playbooks/review/review.playbook/review.playbook.ts',
    machine: reviewMachine,
    unfinishedFinalStateIds: reviewArtifact.UNFINISHED_FINAL_STATE_IDS,
  },
] as const;

interface RecordedStatus {
  message: string;
  data?: unknown;
}

interface RecordedTelemetry {
  topic: string;
  payload: unknown;
}

function makeRecordingPorts(overrides: Partial<PlaybookPorts> = {}): {
  ports: PlaybookPorts;
  statuses: RecordedStatus[];
  telemetry: RecordedTelemetry[];
} {
  const statuses: RecordedStatus[] = [];
  const telemetry: RecordedTelemetry[] = [];
  const ports: PlaybookPorts = {
    callPlayer: async () => {
      throw new Error('callPlayer not used in this test');
    },
    callCaptain: async () => {
      throw new Error('callCaptain not used in this test');
    },
    callJudge: async () => '{}',
    callPlaybook: async () => {
      throw new Error('callPlaybook not used in this test');
    },
    emitStatus: async (message, data) => {
      statuses.push(data === undefined ? { message } : { message, data });
    },
    emitTelemetry: async (event) => {
      telemetry.push({ topic: event.topic, payload: event.payload });
    },
    ...overrides,
  };
  return { ports, statuses, telemetry };
}

let sessionSequence = 0;

function makeSession(
  ports: PlaybookPorts,
  playerSessions?: PlayerSessionStore,
): PlaybookSession {
  const suffix = String(++sessionSequence).padStart(12, '0');
  const sessionId = `10000000-0000-4000-8000-${suffix}`;
  return {
    sessionId,
    playbookId: 'factory-test',
    rootSessionId: sessionId,
    depth: 0,
    ...(playerSessions === undefined ? {} : { playerSessions }),
    ports,
  };
}

function makeCodeSession(
  ports: PlaybookPorts,
  depth: 0 | 1 = 0,
): PlaybookSession {
  const suffix = String(++sessionSequence).padStart(12, '0');
  const sessionId = `20000000-0000-4000-8000-${suffix}`;
  const rootSessionId =
    depth === 0 ? sessionId : `30000000-0000-4000-8000-${suffix}`;
  return {
    sessionId,
    playbookId: 'code',
    rootSessionId,
    ...(depth === 0
      ? {}
      : {
          parentSessionId: `40000000-0000-4000-8000-${suffix}`,
          parentCallId: `parent-call-${suffix}`,
        }),
    depth,
    ports,
  };
}

const CODE_EFFECT_OBSERVATION: PlaybookRepositoryObservation = Object.freeze({
  worktree: '/repo',
  gitDir: '/repo/.git',
  head: '1'.repeat(40),
  projection: Object.freeze({}),
  projectionDigest:
    'sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
});

type CodeEffectClassification = Extract<
  PlaybookRepositoryReceipt['classification'],
  'unchanged' | 'one-descendant-commit'
>;

/**
 * A deliberately small host double for shared-runtime tests that exercise the
 * real schema-3 CODE artifact. CODE's own integration suite covers Git and
 * write-ahead mechanics; this double preserves their authoritative protocol
 * while keeping these factory/control tests focused on the runtime surface.
 */
function governedRuntimeConstruction<TOptions>(
  configuredOptions: TOptions,
  playbookId: string,
  classifications: readonly CodeEffectClassification[] = [],
  initialLedger: PlaybookEffectLedger = emptyPlaybookEffectLedger(),
  baselineObservation: PlaybookRepositoryObservation = CODE_EFFECT_OBSERVATION,
  writeAheadBoundary = false,
): XStatePlaybookRuntimeConstruction<TOptions, object> {
  let ledger = assertPlaybookEffectLedger(initialLedger);
  let observation = ledger.boundaries.at(-1)?.after ?? baselineObservation;
  let callIndex = 0;
  const attemptIdsByTurn = new Map<number, string>();

  const effectLedger = {
    snapshot: () => ledger,
    writeAhead: async (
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
              throw new Error('test effect-ledger boundary replacement is stale');
            }
            boundaries[index] = next;
          }
          continue;
        }
        if (command.kind === 'replace-logical-operations') {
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
                'test effect-ledger logical-operation replacement is stale',
              );
            }
            logicalOperations[index] = next;
          }
          continue;
        }
        throw new Error(
          `test effect ledger does not support ${command.kind}`,
        );
      }
      ledger = assertPlaybookEffectLedger({
        ...ledger,
        revision: ledger.revision + 1,
        boundaries,
        logicalOperations,
      });
      return ledger;
    },
  };

  const runExclusive = async (options: {
    readonly effectBoundary: Record<string, unknown>;
    readonly operation: (context: {
      readonly baseline: PlaybookRepositoryObservation;
      readonly identity: unknown;
    }) => Promise<unknown>;
    readonly completeEffectBoundary: (completion: {
      readonly boundary: PlaybookEffectBoundary;
      readonly operation:
        | { readonly status: 'fulfilled'; readonly value: unknown }
        | { readonly status: 'rejected'; readonly reason: unknown };
      readonly receipt: PlaybookRepositoryReceipt;
      readonly outcomeReceipt: PlaybookRepositoryReceipt;
    }) => Promise<{
      readonly finalText?: string;
      readonly semanticCandidate?: unknown;
      readonly deferred?: {
        readonly operationId: string;
        readonly pendingQuestion: unknown;
        readonly playerContinuation: unknown;
      };
    }>;
  }) => {
    const currentCall = callIndex++;
    const baseline = observation;
    const boundarySequence = ledger.boundaries.length + 1;
    const rawTurnId = options.effectBoundary.turnId;
    if (!Number.isSafeInteger(rawTurnId) || (rawTurnId as number) <= 0) {
      throw new TypeError('test governed boundary requires a positive turn id');
    }
    const turnId = rawTurnId as number;
    let attemptId = attemptIdsByTurn.get(turnId);
    if (attemptId === undefined) {
      attemptId = `60000000-0000-4000-8000-${String(boundarySequence).padStart(12, '0')}`;
      attemptIdsByTurn.set(turnId, attemptId);
    }
    const started = {
      sequence: boundarySequence,
      ...options.effectBoundary,
      attemptId,
      attemptNumber: 1,
      playbookId,
      canonicalWorktree: { worktree: '/repo', gitDir: '/repo/.git' },
      baseline,
    } as unknown as PlaybookEffectBoundary;
    if (writeAheadBoundary) {
      ledger = assertPlaybookEffectLedger({
        ...ledger,
        revision: ledger.revision + 1,
        boundaries: [...ledger.boundaries, started],
      });
    }
    let operation:
      | { readonly status: 'fulfilled'; readonly value: unknown }
      | { readonly status: 'rejected'; readonly reason: unknown };
    try {
      operation = {
        status: 'fulfilled',
        value: await options.operation({
          baseline,
          identity: {
            worktree: baseline.worktree,
            gitDir: baseline.gitDir,
          },
        }),
      };
    } catch (reason) {
      operation = { status: 'rejected', reason };
    }
    const classification = classifications[currentCall] ?? 'unchanged';
    const after =
      classification === 'unchanged'
        ? baseline
        : {
            ...baseline,
            head: (currentCall + 2).toString(16).padStart(40, '0'),
          };
    const receipt: PlaybookRepositoryReceipt = {
      classification,
      baseline,
      after,
      ...(classification === 'one-descendant-commit'
        ? { commitOid: after.head }
        : {}),
    };
    observation = after;
    const completion = await options.completeEffectBoundary({
      boundary: started,
      operation,
      receipt,
      outcomeReceipt: receipt,
    });
    const operationId = completion.deferred?.operationId;
    const acknowledgedStart = writeAheadBoundary
      ? ledger.boundaries.find(({ boundaryId }) => boundaryId === started.boundaryId)!
      : started;
    const candidateChanged = acknowledgedStart.semanticCandidate !== undefined &&
      completion.semanticCandidate !== undefined &&
      JSON.stringify(acknowledgedStart.semanticCandidate) !== JSON.stringify(completion.semanticCandidate);
    const completed: PlaybookEffectBoundary = {
      ...acknowledgedStart,
      after,
      physicalReceipt: receipt,
      ...(completion.finalText === undefined
        ? {}
        : { finalText: completion.finalText }),
      ...(completion.semanticCandidate === undefined
        ? {}
        : {
            semanticCandidate:
              completion.semanticCandidate as PlaybookEffectBoundary['semanticCandidate'],
          }),
      ...(candidateChanged
        ? { initialSemanticCandidate: acknowledgedStart.semanticCandidate }
        : {}),
      ...(operationId === undefined ? {} : { logicalOperationId: operationId }),
    };
    const logicalOperations =
      completion.deferred === undefined
        ? ledger.logicalOperations
        : [
            ...ledger.logicalOperations,
            {
              sequence: ledger.logicalOperations.length + 1,
              operationId: completion.deferred.operationId,
              playbookId,
              runtimeSessionId: completed.runtimeSessionId,
              boundaryIds: [completed.boundaryId],
              originalBaseline: baseline,
              checkpoint: after,
              pendingQuestion: completion.deferred.pendingQuestion,
              playerContinuation: completion.deferred.playerContinuation,
              checkpointRestorationEligible: false,
            },
          ];
    ledger = assertPlaybookEffectLedger({
      ...ledger,
      revision: ledger.revision + 1,
      boundaries: writeAheadBoundary
        ? ledger.boundaries.map((boundary) => boundary.boundaryId === completed.boundaryId ? completed : boundary)
        : [...ledger.boundaries, completed],
      logicalOperations,
    });
    return {
      operation,
      receipt,
      effectLedger: ledger,
      ...(completion.deferred === undefined ? {} : { deferredStatus: 'bound' }),
    };
  };

  return {
    configuredOptions,
    hostCapabilities: {
      effectLedger,
      repository: {
        runExclusive,
        runDeferred: async () => {
          throw new Error('deferred continuation is outside this test');
        },
      },
    },
  } as unknown as XStatePlaybookRuntimeConstruction<TOptions, object>;
}

function codeRuntimeConstruction(
  classifications: readonly CodeEffectClassification[] = [],
  baselineObservation: PlaybookRepositoryObservation = CODE_EFFECT_OBSERVATION,
): Parameters<typeof createCodePlaybookRuntime>[0] {
  return governedRuntimeConstruction(
    {},
    'code',
    classifications,
    emptyPlaybookEffectLedger(),
    baselineObservation,
  ) as unknown as Parameters<typeof createCodePlaybookRuntime>[0];
}

function decideRuntimeConstruction(): Parameters<
  typeof createDecidePlaybookRuntime
>[0] {
  const identity = Object.freeze({
    worktree: '/repo',
    gitDir: '/repo/.git',
  });
  const ledger = emptyPlaybookEffectLedger();
  const unavailable = async (): Promise<never> => {
    throw new Error('DECIDE repository work is outside this test');
  };
  const hostCapabilities: DecidePlaybookHostCapabilities = {
    authority: {
      playbookId: 'decide',
      artifactSchema: 3,
      cwd: identity.worktree,
      sessionId: '70000000-0000-4000-8000-000000000001',
      leaseOwnerToken: '70000000-0000-4000-8000-000000000002',
      canonicalWorktree: identity,
      requiredRoleIds: ['coder', 'reviewer'],
      concurrentRoleSets: [['coder', 'reviewer']],
    },
    repository: {
      identity,
      observe: async () => CODE_EFFECT_OBSERVATION,
      acquire: unavailable,
      runExclusive: unavailable,
      runCohort: unavailable,
      runDeferred: unavailable,
    },
    effectLedger: {
      snapshot: () => ledger,
      writeAhead: async () => ledger,
    },
  };
  return { configuredOptions: {}, hostCapabilities };
}

function adoptionFrom(
  source: Pick<PlaybookSession, 'sessionId' | 'rootSessionId'>,
  targetChildSessionId?: string,
) {
  return {
    sourceSessionId: source.sessionId,
    sourceGenerationId: source.rootSessionId,
    ...(targetChildSessionId === undefined ? {} : { targetChildSessionId }),
  };
}

function turn(text: string): { text: string; signal: AbortSignal } {
  return { text, signal: new AbortController().signal };
}

const ROLELESS_OUTCOME_AUTHORITY = Object.freeze({
  governedPlayerStates: Object.freeze({}),
});

interface WorkflowOptions {
  command?: string;
  cwd?: string;
}

// Synthetic player+script workflow: ready → implement (player) → verify
// (script) → done, with Boss-reply suspension and a recoverable failed sink.
const workflowMachine = createMachine({
  id: 'wf',
  context: ({
    input,
  }: {
    input: { command?: string } | undefined;
  }) => ({
    task: undefined as string | undefined,
    command: input?.command ?? 'true',
    summary: undefined as string | undefined,
    pendingBossQuestion: undefined as
      | {
          questionId: string;
          resumeStateId: string;
          sourceItem: string;
          asker: { kind: 'role'; roleId: string };
          question: string;
        }
      | undefined,
    bossReply: undefined as string | undefined,
    lastError: undefined as unknown,
  }),
  initial: 'ready',
  on: {
    BOSS_INTERRUPT: {
      guard: ({ event }) =>
        (event as { targetId?: string }).targetId === 'implement',
      target: '#implement',
      reenter: true,
      actions: assign({
        task: ({ event }) =>
          (event as { bossIntent?: string }).bossIntent,
        pendingBossQuestion: () => undefined,
        bossReply: () => undefined,
      }),
    },
  },
  states: {
    ready: {
      meta: meta('ready'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'implement',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
            lastError: () => undefined,
          }),
        },
      },
    },
    implement: {
      id: 'implement',
      meta: roleMeta('implement', 'coder'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'implement',
          role: 'coder',
          sourceItem: 'WF-1',
          prompt: 'Implement this task: <task>',
          task: context.task,
          ...(context.pendingBossQuestion !== undefined &&
          context.bossReply !== undefined
            ? {
                pendingBossQuestion: context.pendingBossQuestion,
                bossReply: context.bossReply,
              }
            : {}),
          result: {
            implemented:
              'The work is complete. Output shall include `summary: <one-line summary>`.',
            needsBossReply:
              'The player asked Boss a question. Output shall include `question: <verbatim question>`.',
          },
        }),
        onDone: [
          {
            guard: ({ event }) =>
              (event.output as { guard: string }).guard === 'needsBossReply',
            target: 'awaitBossReply',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'implement',
                  target: 'awaitBossReply',
                  acceptedOutcome: 'needsBossReply',
                },
              },
              assign({
                pendingBossQuestion: ({ event }) => ({
                  questionId: 'q-1',
                  resumeStateId: 'implement',
                  sourceItem: 'WF-1',
                  asker: { kind: 'role', roleId: 'coder' },
                  question: (event.output as { question: string }).question,
                }),
              }),
            ],
          },
          {
            target: 'verify',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'implement',
                  target: 'verify',
                  acceptedOutcome: 'implemented',
                },
              },
              assign({
                summary: ({ event }) =>
                  (event.output as { summary: string }).summary,
                pendingBossQuestion: () => undefined,
                bossReply: () => undefined,
              }),
            ],
          },
        ],
        onError: {
          target: 'failed',
          actions: assign({
            lastError: ({ event }) => event.error,
          }),
        },
      },
    },
    awaitBossReply: {
      meta: meta('awaitBossReply'),
      tags: ['playbook.parked'],
      on: {
        BOSS_REPLY: {
          target: 'implement',
          actions: assign({
            bossReply: ({ event }) => (event as { answer: string }).answer,
          }),
        },
        START: {
          target: 'implement',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
            pendingBossQuestion: () => undefined,
            bossReply: () => undefined,
          }),
        },
      },
    },
    verify: {
      meta: meta('verify'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'script',
        input: ({ context }) => ({
          stateId: 'verify',
          sourceItem: 'WF-2',
          command: context.command,
          result: {
            verified: 'The command exited zero.',
            verificationFailed: 'The command exited nonzero.',
          },
        }),
        onDone: [
          {
            guard: ({ event }) =>
              (event.output as { guard: string }).guard === 'verified',
            target: 'done',
          },
          {
            target: 'failed',
            actions: assign({
              lastError: () => new Error('verification failed'),
            }),
          },
        ],
        onError: {
          target: 'failed',
          actions: assign({ lastError: ({ event }) => event.error }),
        },
      },
    },
    failed: {
      meta: meta('failed'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'implement',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
            lastError: () => undefined,
          }),
        },
      },
    },
    done: {
      meta: meta('done'),
      type: 'final',
    },
  },
  output: ({ context }) => ({ summary: context.summary ?? null }),
}, {
  actions: {
    'playbook.acceptedOutcome': () => undefined,
  },
});

const workflowSpec: XStatePlaybookRuntimeSpec<WorkflowOptions> = {
  label: 'workflow',
  compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: (value) => {
    const options = (value ?? {}) as WorkflowOptions;
    return options;
  },
  machineInput: (options) =>
    options.command === undefined ? {} : { command: options.command },
  entryEvent: { type: 'START', textField: 'task' },
  roleStates: {
    implement: { role: 'coder', label: 'implement state' },
  },
  verbatimPayloadFields: new Set(['question']),
  outcomeAuthority: {
    governedPlayerStates: {
      implement: {
        implemented: {
          fields: { summary: 'semantic' },
          repositoryDisposition: 'unchanged',
        },
        needsBossReply: {
          fields: { question: 'presentation' },
          repositoryDisposition: 'unchanged',
        },
      },
    },
  },
};

const createWorkflowRuntimeFactory = createXStatePlaybookRuntime(
  workflowMachine,
  workflowSpec,
);
const createWorkflowRuntime = (
  options: WorkflowOptions,
  initialLedger: PlaybookEffectLedger = emptyPlaybookEffectLedger(),
  baselineObservation: PlaybookRepositoryObservation = CODE_EFFECT_OBSERVATION,
) =>
  createWorkflowRuntimeFactory(
    governedRuntimeConstruction(
      options,
      'factory-test',
      [],
      initialLedger,
      baselineObservation,
    ),
  );

function classifiedEntryFixture(
  ports: PlaybookPorts,
  overrides: Pick<
    XStatePlaybookRuntimeSpec<WorkflowOptions>,
    'classifyBossText' | 'machineInput'
  > = {},
) {
  let readyEntries = 0;
  const originalStates = workflowMachine.config.states!;
  const entry = {
    ...(originalStates.ready!.on!.START as object),
    guard: ({ context, event }: {
      context: { command: string };
      event: { mode?: string };
    }) => context.command === 'true' && event.mode === 'build',
  };
  const failedEntry = {
    ...(originalStates.failed!.on!.START as object),
    guard: entry.guard,
  };
  const implement = originalStates.implement!;
  const invocation = implement.invoke as {
    onDone: readonly Record<string, unknown>[];
  };
  const initialContext = workflowMachine.config.context as (args: {
    input: { command?: string } | undefined;
  }) => Record<string, unknown>;
  const machine = createMachine({
    ...workflowMachine.config,
    context: ({ input }: { input: { command?: string } | undefined }) => ({
      ...initialContext({ input }),
      entryInput: input,
    }),
    states: {
      ...originalStates,
      ready: {
        ...originalStates.ready,
        entry: () => { readyEntries += 1; },
        on: { START: entry },
      },
      failed: { ...originalStates.failed, on: { START: failedEntry } },
      implement: {
        ...implement,
        invoke: {
          ...invocation,
          // Exercise the real player/judge boundary without spawning a script.
          onDone: invocation.onDone.map((arm, index) => index === 1 ? {
            ...arm,
            target: 'done',
            actions: [
              assign({ command: () => 'finished' }),
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'implement',
                  target: 'done',
                  acceptedOutcome: 'implemented',
                },
              },
            ],
          } : arm),
        },
      },
    },
  }, { actions: { 'playbook.acceptedOutcome': () => undefined } });
  const factory = createXStatePlaybookRuntime(machine, {
    ...workflowSpec,
    ...overrides,
    entryEvent: undefined,
    bossEvents: [{
      type: 'START',
      fields: {
        mode: {
          source: 'judge',
          required: true,
          values: ['build', 'guard-refused'],
        },
        task: { source: 'text', required: true },
      },
    }],
  });
  const runtime = factory(governedRuntimeConstruction({}, 'factory-test'));
  return { runtime, ports, readyEntries: () => readyEntries };
}

const createLedgerAdoptionWorkflowRuntimeFactory = createXStatePlaybookRuntime(
  workflowMachine,
  {
    ...workflowSpec,
    composePlayerPrompt: (input, promptIdentity) =>
      `[${promptIdentity(input.role)}]\n${defaultComposePlayerPrompt(input)}`,
  },
);
const createLedgerAdoptionWorkflowRuntime = (
  options: WorkflowOptions,
  initialLedger: PlaybookEffectLedger = emptyPlaybookEffectLedger(),
) =>
  createLedgerAdoptionWorkflowRuntimeFactory(
    governedRuntimeConstruction(
      options,
      'factory-test',
      [],
      initialLedger,
    ),
  );

const createWorkflowRuntimeWithBossEventsFactory = createXStatePlaybookRuntime(
  workflowMachine,
  {
    ...workflowSpec,
    bossEvents: [
      {
        type: 'BOSS_INTERRUPT',
        fields: {
          targetId: {
            source: 'judge',
            required: true,
            values: ['implement'],
          },
          bossIntent: { source: 'text', required: true },
          mode: { source: 'judge', values: ['resume', 'restart'] },
        },
      },
    ],
  },
);
const createWorkflowRuntimeWithBossEvents = (options: WorkflowOptions) =>
  createWorkflowRuntimeWithBossEventsFactory(
    governedRuntimeConstruction(options, 'factory-test'),
  );

const retainedFenceMachine = createMachine({
  id: 'retained-fence',
  initial: 'ready',
  states: {
    ready: {
      meta: meta('ready'),
      tags: ['playbook.parked'],
      on: {
        START: [
          {
            guard: ({ event }) =>
              (event as { task?: string }).task ===
              'exercise retained lineage',
            target: 'governed',
          },
          { target: 'done' },
        ],
      },
    },
    governed: {
      meta: roleMeta('governed', 'coder'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: () => ({
          stateId: 'governed',
          role: 'coder',
          sourceItem: 'TEST-1',
          prompt: 'Exercise governed repository reconciliation.',
          result: { complete: 'The task is complete.' },
        }),
        onDone: 'done',
        onError: 'done',
      },
    },
    done: { meta: meta('done'), type: 'final' },
  },
});

const createRetainedFenceRuntime = createXStatePlaybookRuntime(
  retainedFenceMachine,
  {
    label: 'retained-fence',
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'task' },
    roleStates: {
      governed: { role: 'coder', label: 'governed state' },
    },
    outcomeAuthority: {
      governedPlayerStates: {
        governed: {
          complete: {
            fields: {},
            repositoryDisposition: 'unchanged',
          },
        },
      },
    },
  },
);

const RETAINED_OBSERVATION = {
  worktree: '/repo',
  gitDir: '/repo/.git',
  head: '1'.repeat(40),
  projection: {},
  projectionDigest:
    'sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
};

function retainedBoundary(
  classification?: 'unchanged' | 'observation-ambiguous',
): PlaybookEffectBoundary {
  const receipt =
    classification === undefined
      ? {}
      : classification === 'unchanged'
        ? {
          after: RETAINED_OBSERVATION,
          physicalReceipt: {
            classification,
            baseline: RETAINED_OBSERVATION,
            after: RETAINED_OBSERVATION,
          },
        }
        : {
            physicalReceipt: {
              classification,
              baseline: RETAINED_OBSERVATION,
            },
          };
  return {
    sequence: 1,
    boundaryId: '10000000-0000-4000-8000-000000000001',
    attemptId: '10000000-0000-4000-8000-000000000002',
    attemptNumber: 1,
    playbookId: 'factory-test',
    runtimeSessionId: '20000000-0000-4000-8000-000000000003',
    turnId: 1,
    callId: 'player-1',
    roleId: 'coder',
    sourceStateId: 'governed',
    sourceOutcomeSchema: { complete: 'The task is complete.' },
    dispositions: ['unchanged'],
    canonicalWorktree: { worktree: '/repo', gitDir: '/repo/.git' },
    baseline: RETAINED_OBSERVATION,
    correctionBudget: { limit: 1, spent: false },
    ...receipt,
  };
}

function retainedLedger(
  boundary?: PlaybookEffectBoundary,
): PlaybookEffectLedger {
  return boundary === undefined
    ? {
        schemaVersion: 1,
        revision: 0,
        boundaries: [],
        logicalOperations: [],
      }
    : {
        schemaVersion: 1,
        revision: 1,
        boundaries: [boundary],
        logicalOperations: [],
      };
}

function retainedRuntime(
  readLedger: () => PlaybookEffectLedger,
  repository?: object,
) {
  return createRetainedFenceRuntime({
    configuredOptions: {},
    hostCapabilities: {
      effectLedger: {
        snapshot: readLedger,
        writeAhead: async () => readLedger(),
      },
      repository:
        repository ??
        {
          runExclusive: async () => {
            throw new Error('repository work is fenced in this test');
          },
          runDeferred: async () => {
            throw new Error('repository work is fenced in this test');
          },
        },
    },
  } as unknown as Parameters<typeof createRetainedFenceRuntime>[0]);
}

function retainedSession(
  suffix: string,
  ports: PlaybookPorts,
): PlaybookSession {
  const sessionId = `20000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
  return {
    sessionId,
    playbookId: 'factory-test',
    rootSessionId: sessionId,
    depth: 0,
    ports,
  };
}

describe('generic strategy defaults', () => {
  it('defaultComposePlayerPrompt substitutes <field> placeholders and keeps unmatched ones', () => {
    const prompt = defaultComposePlayerPrompt({
      stateId: 'implement',
      role: 'coder',
      sourceItem: 'WF-1',
      prompt: 'Do <task> for <missing> now.',
      result: { ok: 'fine' },
      ...({ task: 'the thing' } as object),
    });
    expect(prompt).toBe('Do the thing for <missing> now.');
  });

  it('defaultComposePlayerPrompt prepends the continuation preamble and Q/A blocks', () => {
    const prompt = defaultComposePlayerPrompt({
      stateId: 'implement',
      role: 'coder',
      sourceItem: 'WF-1',
      prompt: 'Continue.',
      result: { ok: 'fine' },
      pendingBossQuestion: { question: 'Which color?' },
      bossReply: 'Blue.',
    });
    // The composer's labelled contract, which slc's verifier pins; the
    // runtime hands a composer no question and reply (DR-090 §2).
    expect(prompt).toBe(
      [
        'Continue the same task using Boss’s reply below.',
        'Your previous question:\nWhich color?',
        'Boss reply:\nBlue.',
        'Continue.',
      ].join('\n\n'),
    );
  });

  it('maps canonical kebab and special placeholders to typed input fields in one pass', () => {
    const playerPrompt = defaultComposePlayerPrompt({
      stateId: 'review',
      role: 'reviewer',
      sourceItem: 'WF-3',
      prompt: 'Compare <participant-proposal> for IR-<#>; literal <model>.',
      result: { ok: 'fine' },
      ...({
        participantProposal: 'Use <participant-proposal> literally.',
        irNumber: '42',
      } as object),
    });
    expect(playerPrompt).toBe(
      'Compare Use <participant-proposal> literally. for IR-42; literal <model>.',
    );

    const captainPrompt = defaultComposeCaptainPrompt({
      stateId: 'routing',
      sourceItem: 'CAP-1',
      prompt:
        '<boss-intent>\n<enabled-playbooks>\n<remaining-plan>\n<completed-call-results>',
      result: { routed: 'done' },
      ...({
        bossIntent: 'Ship safely.',
        enabledPlaybooks: [{ intent: 'Code', command: '/code', id: 'code' }],
        remainingPlan: [{ task: 'review', step: 2 }],
        completedCallResults: [{ output: { z: 1, a: 2 }, id: 'code' }],
      } as object),
    });
    expect(captainPrompt).toBe(
      [
        'Ship safely.',
        '[{"command":"/code","id":"code","intent":"Code"}]',
        '[{"step":2,"task":"review"}]',
        '[{"id":"code","output":{"a":2,"z":1}}]',
      ].join('\n'),
    );

    expect(
      defaultComposePlayerPrompt(
        {
          stateId: 'commit',
          role: 'committer',
          sourceItem: 'WF-4',
          prompt: 'Coder is <coder-llm>.',
          result: { ok: 'fine' },
          ...({ coderPlayer: 'gpt-5.5' } as object),
        },
        { 'coder-llm': 'coderPlayer' },
      ),
    ).toBe('Coder is gpt-5.5.');
  });

  it('defaultExtractRequiredFields reads only the Output-shall-include clause, in either language', () => {
    expect(
      defaultExtractRequiredFields(
        'Guards `ok` and `error` may appear. Output shall include `summary: <text>` and `detail`.',
      ),
    ).toEqual(['summary', 'detail']);
    expect(
      defaultExtractRequiredFields('结论已定。输出应包含 `conclusion: <文本>`。'),
    ).toEqual(['conclusion']);
    expect(defaultExtractRequiredFields('No required payload.')).toEqual([]);
  });

  it('resumableStateIdsFromMachine derives BOSS_REPLY resume targets', () => {
    expect([...resumableStateIdsFromMachine(workflowMachine)]).toEqual([
      'implement',
    ]);
  });

  it('exposes adoption independently while preserving declared retention metadata', () => {
    const createRuntime = createXStatePlaybookRuntime(workflowMachine, {
      ...workflowSpec,
      unfinishedFinalStateIds: new Set(['done']),
    });
    const runtime = createRuntime(
      governedRuntimeConstruction({}, 'factory-test'),
    );
    expect(typeof runtime.adopt).toBe('function');
    expect(runtime.retainedGenerationMetadata).toEqual({
      unfinishedFinalStateIds: ['done'],
    });
    expect(Object.isFrozen(runtime.retainedGenerationMetadata)).toBe(true);
    expect(
      Object.isFrozen(
        runtime.retainedGenerationMetadata?.unfinishedFinalStateIds,
      ),
    ).toBe(true);
    const emptyRuntime = createXStatePlaybookRuntime(workflowMachine, {
      ...workflowSpec,
      unfinishedFinalStateIds: new Set(),
    })(governedRuntimeConstruction({}, 'factory-test'));
    expect(typeof emptyRuntime.adopt).toBe('function');
    expect(emptyRuntime.retainedGenerationMetadata).toEqual({
      unfinishedFinalStateIds: [],
    });
    expect(Object.isFrozen(emptyRuntime.retainedGenerationMetadata)).toBe(
      true,
    );
    expect(
      Object.isFrozen(
        emptyRuntime.retainedGenerationMetadata?.unfinishedFinalStateIds,
      ),
    ).toBe(true);
    const unclassifiedRuntime = createWorkflowRuntime({});
    expect(unclassifiedRuntime.retainedGenerationMetadata).toBeUndefined();
    expect(typeof unclassifiedRuntime.adopt).toBe('function');
    expect(
      createDecidePlaybookRuntime(decideRuntimeConstruction()).adopt,
    ).toBeUndefined();
  });

  it.each(['implement', 'missing'])(
    'rejects unfinished metadata naming non-final root id %s',
    (stateId) => {
      expect(() =>
        createXStatePlaybookRuntime(workflowMachine, {
          ...workflowSpec,
          unfinishedFinalStateIds: new Set([stateId]),
        }),
      ).toThrow(
        `workflow unfinishedFinalStateIds entry ${JSON.stringify(stateId)} does not name a root final state`,
      );
    },
  );

  it.each([
    [
      'entry text ownership',
      {
        type: 'START',
        fields: { task: { source: 'judge' as const } },
      },
    ],
    [
      'derived interrupt targets',
      {
        type: 'BOSS_INTERRUPT',
        fields: {
          targetId: {
            source: 'judge' as const,
            required: true,
            values: ['other'],
          },
        },
      },
    ],
  ])('rejects bossEvents metadata that conflicts with %s', (_label, event) => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        bossEvents: [event],
      }),
    ).toThrow(/conflicts with the runtime-derived contract/);
  });

  it('validates bossEvents even when the spec overrides classifyBossText', () => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        classifyBossText: async () => undefined,
        bossEvents: [
          {
            type: 'BOSS_INTERRUPT',
            fields: {
              targetId: {
                source: 'judge',
                required: true,
                values: ['other'],
              },
            },
          },
        ],
      }),
    ).toThrow(/conflicts with the runtime-derived contract/);
  });

  it.each([
    [
      'an omitted player state',
      {},
      /must declare player state implement/,
    ],
    [
      'a non-player state',
      {
        implement: { role: 'coder', label: 'implement state' },
        verify: { role: 'coder', label: 'verify state' },
      },
      /roleStates\.verify does not name a player state/,
    ],
    [
      'a label that diverges from the FSM',
      { implement: { role: 'coder', label: 'Implement the task' } },
      /roleStates\.implement\.label must equal its FSM description/,
    ],
    [
      'a role that diverges from the FSM',
      { implement: { role: 'reviewer', label: 'implement state' } },
      /roleStates\.implement\.role must equal its FSM role/,
    ],
  ])('rejects roleStates metadata with %s', (_label, roleStates, error) => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        roleStates,
      }),
    ).toThrow(error);
  });
});

// DR-123: exercise admission at the real invoked actor's current position.
// The entry-filled context deliberately prevents construction-time shape
// probing from establishing the semantic field's type.
function liveAdmissionFixture(
  selection: 'none' | 'unmarked' | 'different' | 'throwing' | 'unavailable' = 'unmarked',
) {
  const delivered: Array<{ target: string; output: unknown; eventType: string }> = [];
  const marker = (target: string, acceptedOutcome = 'complete') => ({
    type: 'playbook.acceptedOutcome',
    params: { source: 'liveWork', target, acceptedOutcome },
  });
  const record = (target: string) => ({ event }: { event: { type: string; output: unknown } }) => {
    delivered.push({ target, output: event.output, eventType: event.type });
  };
  const admits = ({ context, event }: {
    context: { task?: string };
    event: { type: string; actorId?: string; output: Record<string, unknown> };
  }) => {
    if (context.task === undefined) return false;
    if (selection === 'throwing') throw new Error('live admission guard failed');
    return event.type === 'xstate.done.actor.live-player' &&
      event.actorId === 'live-player' &&
      event.output.guard === 'complete' &&
      event.output.revision === CODE_EFFECT_OBSERVATION.head &&
      event.output.report === 'Opaque player evidence: keep [138] exactly.' &&
      Array.isArray(event.output.value) &&
      event.output.value.length === 1 && event.output.value[0] === 138;
  };
  const machine = createMachine({
    id: 'live-admission',
    context: { task: undefined as string | undefined, lastError: undefined as unknown },
    initial: 'ready',
    states: {
      ready: {
        meta: meta('ready'), tags: ['playbook.parked'],
        on: {
          START: {
            target: 'liveWork',
            actions: assign({ task: ({ event }) => (event as { task: string }).task }),
          },
        },
      },
      liveWork: {
        meta: roleMeta('liveWork', 'coder'), tags: ['playbook.busy'],
        invoke: {
          id: 'live-player', src: 'player',
          input: ({ context }) => ({
            stateId: 'liveWork', role: 'coder', sourceItem: 'LIVE-1',
            prompt: 'Complete <task>.', task: context.task,
            result: {
              complete: 'Finished. Output shall include `value: <intent numbers>`, `revision: <observed revision>`, and `report: <verbatim report>`.',
              other: 'A different outcome. Output shall include `value: <intent numbers>`, `revision: <observed revision>`, and `report: <verbatim report>`.',
              ordinary: 'The ordinary unmarked outcome. Output shall include `value: <intent numbers>`, `revision: <observed revision>`, and `report: <verbatim report>`.',
            },
          }),
          onDone: [
            {
              guard: selection === 'unavailable'
                ? 'missingAdmissionGuard'
                : (args) => admits(args) && args.context.task === 'primary',
              target: 'primary', actions: [marker('primary'), record('primary')],
            },
            {
              guard: (args) => admits(args) && args.context.task === 'alternate',
              target: 'alternate', actions: [marker('alternate'), record('alternate')],
            },
            ...(selection === 'none' || selection === 'throwing' ? [] : [{
              target: 'fallback',
              actions: selection === 'different'
                ? [marker('fallback', 'other'), record('fallback')]
                : [record('fallback')],
            }]),
          ],
          onError: {
            target: 'failed', actions: assign({ lastError: ({ event }) => event.error }),
          },
        },
      },
      primary: { meta: meta('primary'), type: 'final' },
      alternate: { meta: meta('alternate'), type: 'final' },
      fallback: { meta: meta('fallback'), type: 'final' },
      failed: { meta: meta('failed'), tags: ['playbook.parked'] },
    },
  }, { actions: { 'playbook.acceptedOutcome': () => undefined } });
  const outcome = {
    fields: { value: 'semantic', revision: 'effect', report: 'presentation' },
    repositoryDisposition: 'unchanged',
  } as const;
  const factory = createXStatePlaybookRuntime(machine, {
    label: 'live admission', compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}), entryEvent: { type: 'START', textField: 'task' },
    roleStates: { liveWork: { role: 'coder', label: 'liveWork state' } },
    outcomeAuthority: { governedPlayerStates: { liveWork: {
      complete: outcome, other: outcome, ordinary: outcome,
    } } },
  });
  const construction = governedRuntimeConstruction(
    {}, 'factory-test', [], emptyPlaybookEffectLedger(), CODE_EFFECT_OBSERVATION, true,
  );
  const ledger = (construction.hostCapabilities as {
    effectLedger: {
      snapshot: () => PlaybookEffectLedger;
      writeAhead: (batch: PlaybookEffectLedgerCommandBatch) => Promise<PlaybookEffectLedger>;
    };
  }).effectLedger;
  return { runtime: factory(construction), delivered, ledger };
}

describe('live marked-outcome admission (DR-123)', () => {
  const opaqueText = '  Opaque player evidence: keep [138] exactly.  ';
  const refused = { guard: 'complete', value: '138' };
  const corrected = { guard: 'complete', value: [138] };
  const accepted = (telemetry: RecordedTelemetry[]) =>
    playbookTraces(telemetry).filter(({ type }) => type === 'outcome.accepted');

  it('awaits the durable spend before correcting against the same evidence, then executes only the admitted transition', async () => {
    const fixture = liveAdmissionFixture();
    const spendStarted = deferredValue<void>();
    const acknowledgeSpend = deferredValue<void>();
    const originalWrite = fixture.ledger.writeAhead;
    fixture.ledger.writeAhead = async (batch) => {
      const spending = batch.flatMap((command) => command.kind === 'replace-boundaries'
        ? command.replacements.filter(({ expected, next }) =>
          !expected.correctionBudget.spent && next.correctionBudget.spent)
        : []);
      if (spending.length > 0) {
        expect(spending.map(({ next }) => ({
          candidate: next.semanticCandidate, finalText: next.finalText,
          spent: next.correctionBudget.spent, receipt: next.physicalReceipt,
        }))).toEqual([{
          candidate: refused, finalText: opaqueText, spent: true,
          receipt: {
            classification: 'unchanged', baseline: CODE_EFFECT_OBSERVATION,
            after: CODE_EFFECT_OBSERVATION,
          },
        }]);
        spendStarted.resolve();
        await acknowledgeSpend.promise;
      }
      return originalWrite(batch);
    };
    const prompts: string[] = [];
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: opaqueText }),
      callJudge: async (prompt) => {
        prompts.push(prompt);
        if (prompt.includes('Your first reply was structurally invalid')) {
          expect(fixture.ledger.snapshot().boundaries[0]).toMatchObject({
            correctionBudget: { spent: true }, finalText: opaqueText,
            semanticCandidate: refused,
          });
          expect(fixture.delivered).toEqual([]);
          expect(accepted(telemetry)).toEqual([]);
          expect(statuses.filter(({ message }) => message.startsWith('→ '))).toEqual([]);
          return JSON.stringify(corrected);
        }
        return JSON.stringify(refused);
      },
    });
    await fixture.runtime.init(makeSession(ports));
    const pending = fixture.runtime.handleBossInput(turn('primary'));
    await spendStarted.promise;
    expect(prompts.map(judgedOutput)).toEqual([opaqueText]);
    expect(fixture.ledger.snapshot().boundaries[0]).toMatchObject({
      correctionBudget: { spent: false },
    });
    expect(fixture.delivered).toEqual([]);
    acknowledgeSpend.resolve();
    const result = await pending;
    expect(result).toMatchObject({ outcome: 'terminal', state: { stateId: 'primary' } });
    expect(prompts.map(judgedOutput)).toEqual([opaqueText, opaqueText]);
    expect(prompts[1]).toContain(JSON.stringify(refused));
    expect(prompts[1]).toContain('Validation error:');
    expect(prompts[0]).not.toContain('JSON value shape:');
    expect(prompts[1]).toContain(prompts[0]!);
    expect(fixture.delivered).toEqual([{
      target: 'primary', eventType: 'xstate.done.actor.live-player',
      output: { ...corrected, revision: CODE_EFFECT_OBSERVATION.head, report: opaqueText.trim() },
    }]);
    expect(fixture.ledger.snapshot().boundaries[0]).toMatchObject({
      finalText: opaqueText, initialSemanticCandidate: refused,
      semanticCandidate: corrected, correctionBudget: { spent: true },
      physicalReceipt: { classification: 'unchanged' },
    });
    expect(accepted(telemetry).map(({ payload }) => payload)).toEqual([{
      source: 'liveWork', target: 'primary', acceptedOutcome: 'complete',
    }]);
    expect(statuses.filter(({ message }) => message.startsWith('→ ')).map(({ message }) => message))
      .toEqual(['→ complete']);
    await fixture.runtime.dispose();
  });

  it.each(['none', 'unmarked', 'different'] as const)(
    'corrects a marked candidate when guard selection is %s, without executing its rejected arm',
    async (selection) => {
      const fixture = liveAdmissionFixture(selection);
      const judged: string[] = [];
      const { ports, telemetry } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: opaqueText }),
        callJudge: async (prompt) => {
          const corrective = prompt.includes('Your first reply was structurally invalid');
          judged.push(corrective ? 'correction at liveWork' : 'initial at liveWork');
          expect(fixture.delivered).toEqual([]);
          return JSON.stringify(corrective ? corrected : refused);
        },
      });
      await fixture.runtime.init(makeSession(ports));
      expect(await fixture.runtime.handleBossInput(turn('primary')))
        .toMatchObject({ outcome: 'terminal', state: { stateId: 'primary' } });
      expect(judged).toEqual(['initial at liveWork', 'correction at liveWork']);
      expect(fixture.delivered.map(({ target }) => target)).toEqual(['primary']);
      expect(accepted(telemetry).map(({ payload }) => payload)).toEqual([{
        source: 'liveWork', target: 'primary', acceptedOutcome: 'complete',
      }]);
      await fixture.runtime.dispose();
    },
  );

  it('parks two guard refusals with both candidates and no transition or claimed outcome', async () => {
    const fixture = liveAdmissionFixture();
    const secondRefusal = { guard: 'complete', value: [999] };
    const judged: string[] = [];
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: opaqueText }),
      callJudge: async (prompt) => {
        const corrective = prompt.includes('Your first reply was structurally invalid');
        judged.push(corrective ? 'correction at liveWork' : 'initial at liveWork');
        return JSON.stringify(corrective ? secondRefusal : refused);
      },
    });
    await fixture.runtime.init(makeSession(ports));
    expect(await fixture.runtime.handleBossInput(turn('primary'))).toMatchObject({
      outcome: 'failed', state: { stateId: 'failed' },
      error: { cause: { code: 'judge-failed', evidence: { reason: 'corrective semantic candidate is invalid' } } },
    });
    expect(judged).toEqual(['initial at liveWork', 'correction at liveWork']);
    expect(fixture.ledger.snapshot().boundaries[0]).toMatchObject({
      initialSemanticCandidate: refused, semanticCandidate: secondRefusal,
      finalText: opaqueText, correctionBudget: { spent: true },
    });
    expect(fixture.delivered).toEqual([]);
    expect(accepted(telemetry)).toEqual([]);
    expect(statuses.filter(({ message }) => message.startsWith('→ '))).toEqual([]);
    await fixture.runtime.dispose();
  });

  it.each(['primary', 'alternate'])(
    'admits the same marked outcome to its context-selected %s target', async (target) => {
      const fixture = liveAdmissionFixture();
      const prompts: string[] = [];
      const { ports, telemetry } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: opaqueText }),
        callJudge: async (prompt) => { prompts.push(prompt); return JSON.stringify(corrected); },
      });
      await fixture.runtime.init(makeSession(ports));
      expect(await fixture.runtime.handleBossInput(turn(target)))
        .toMatchObject({ outcome: 'terminal', state: { stateId: target } });
      expect(prompts.map((prompt) => prompt.includes('Your first reply was structurally invalid'))).toEqual([false]);
      expect(fixture.delivered.map((entry) => entry.target)).toEqual([target]);
      expect(accepted(telemetry).map(({ payload }) => payload)).toEqual([{
        source: 'liveWork', target, acceptedOutcome: 'complete',
      }]);
      expect(fixture.ledger.snapshot().boundaries[0]?.correctionBudget.spent).toBe(false);
      await fixture.runtime.dispose();
    },
  );

  it('preserves an outcome with no matching marked arm and emits no accepted evidence', async () => {
    const fixture = liveAdmissionFixture();
    const candidate = { guard: 'ordinary', value: { retains: ['its', 'JSON', 'type'] } };
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: opaqueText }),
      callJudge: async () => JSON.stringify(candidate),
    });
    await fixture.runtime.init(makeSession(ports));
    expect(await fixture.runtime.handleBossInput(turn('primary')))
      .toMatchObject({ outcome: 'terminal', state: { stateId: 'fallback' } });
    expect(fixture.delivered).toEqual([{
      target: 'fallback', eventType: 'xstate.done.actor.live-player',
      output: { ...candidate, revision: CODE_EFFECT_OBSERVATION.head, report: opaqueText.trim() },
    }]);
    expect(fixture.ledger.snapshot().boundaries[0]?.correctionBudget.spent).toBe(false);
    expect(accepted(telemetry)).toEqual([]);
    expect(statuses.filter(({ message }) => message.startsWith('→ '))).toEqual([]);
    await fixture.runtime.dispose();
  });

  it.each([
    ['throwing', 'live admission guard failed'],
    ['unavailable', 'missingAdmissionGuard'],
  ] as const)('treats a %s live guard as a runtime fault without spending correction', async (selection, reason) => {
    const fixture = liveAdmissionFixture(selection);
    const prompts: string[] = [];
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: opaqueText }),
      callJudge: async (prompt) => { prompts.push(prompt); return JSON.stringify(corrected); },
    });
    await fixture.runtime.init(makeSession(ports));
    expect(await fixture.runtime.handleBossInput(turn('primary'))).toMatchObject({
      outcome: 'failed', state: { stateId: 'failed' },
      error: { cause: { code: 'runtime-defect', evidence: { reason: expect.stringContaining(reason) } } },
    });
    expect(prompts.map((prompt) => prompt.includes('Your first reply was structurally invalid'))).toEqual([false]);
    expect(fixture.ledger.snapshot().boundaries[0]).toMatchObject({
      semanticCandidate: corrected, correctionBudget: { spent: false },
    });
    expect(fixture.delivered).toEqual([]);
    expect(accepted(telemetry)).toEqual([]);
    expect(statuses.filter(({ message }) => message.startsWith('→ '))).toEqual([]);
    await fixture.runtime.dispose();
  });
});

describe('player + script workflow over the shared factory', () => {
  it('does not report an actor-stop cancellation as a player control failure', async () => {
    // The delegated-player bridge combines the XState invocation signal
    // with the public-boundary signal. An actor stop can therefore cancel a
    // pending adjudication without aborting the public signal; classification
    // belongs against that local combined signal before the error callback.
    let judgeStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      judgeStarted = resolve;
    });
    let judgeSignal: AbortSignal | undefined;
    const controlFailures: unknown[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
      callJudge: async (_prompt, signal) => {
        judgeSignal = signal;
        judgeStarted();
        return await new Promise<string>((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(signal.reason),
            { once: true },
          );
        });
      },
    });
    const bridge = createPlayerBridge(
      {
        resolveRoleId: (input) => input.role,
        composePlayerPrompt: (input) => input.prompt,
        adjudication: {},
        resumableStateIds: new Set(),
      },
      ports,
      undefined,
      undefined,
      (error) => controlFailures.push(error),
    );
    const actor = createActor(bridge, {
      input: {
        stateId: 'implement',
        role: 'coder',
        sourceItem: 'WF-1',
        prompt: 'Implement the task.',
        result: { implemented: 'The task is complete.' },
      },
    });
    actor.start();
    await started;
    actor.stop();
    await new Promise((tick) => setTimeout(tick, 0));

    expect(judgeSignal?.aborted).toBe(true);
    expect(controlFailures).toEqual([]);
  });

  it('terminates the aborted script process group and settles only after the shell exits', async () => {
    // slc/link.md §Script execution: on abort the whole detached group dies
    // — TERM-immune wrapper and backgrounded descendant alike, via SIGKILL
    // escalation — and the turn settles only once the shell has exited, so
    // quiescence is never reported over a still-running script.
    const { mkdtemp, readFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'playbook-script-abort-'));
    try {
      const controller = new AbortController();
      const command =
        `echo $$ > ${dir}/wrapper.pid; trap '' TERM; ` +
        `sleep 30 & echo $! > ${dir}/child.pid; wait`;
      const { ports, statuses } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
        callJudge: async () => '{"guard":"implemented","summary":"ok"}',
      });
      const runtime = createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        label: 'script-abort-workflow',
        machineInput: () => ({ command }),
      })(governedRuntimeConstruction({}, 'factory-test'));
      await runtime.init(makeSession(ports));
      const turn = runtime.handleBossInput({
        text: 'run the trap script',
        signal: controller.signal,
      });
      const readPid = async (name: string): Promise<number> => {
        for (let attempt = 0; attempt < 200; attempt += 1) {
          try {
            const text = await readFile(join(dir, name), 'utf8');
            const pid = Number.parseInt(text.trim(), 10);
            if (Number.isInteger(pid) && pid > 0) return pid;
          } catch {
            // Not written yet.
          }
          await new Promise((tick) => setTimeout(tick, 25));
        }
        throw new Error(`${name} was never written`);
      };
      const wrapperPid = await readPid('wrapper.pid');
      const childPid = await readPid('child.pid');
      // `AbortSignal.reason` is identity-bearing and may legitimately be
      // null; teardown must not replace it with a synthetic error.
      controller.abort(null);
      const settled = await turn;
      expect(settled.outcome).toBe('aborted');
      // Both group members are dead at settlement — kill(pid, 0) throws.
      for (const pid of [wrapperPid, childPid]) {
        expect(() => process.kill(pid, 0)).toThrow();
      }
      expect(
        statuses.some(({ message }) =>
          message.startsWith('Executed script for'),
        ),
      ).toBe(false);
      await runtime.dispose();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15000);

  it('kills a TERM-immune descendant when the shell exits cooperatively on the group SIGTERM', async () => {
    // slc/link.md §Script execution: settlement requires no group member
    // surviving. A wrapper that dies on the group SIGTERM must not cancel
    // the SIGKILL escalation and strand a TERM-ignoring descendant — the
    // close path SIGKILLs the group before settling.
    const dir = await mkdtemp(join(tmpdir(), 'playbook-script-coop-'));
    try {
      const controller = new AbortController();
      const command =
        `echo $$ > ${dir}/wrapper.pid; ` +
        `sh -c 'echo $$ > ${dir}/desc.pid; trap "" TERM; exec sleep 30' & wait`;
      const { ports, statuses } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
        callJudge: async () => '{"guard":"implemented","summary":"ok"}',
      });
      const runtime = createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        label: 'script-coop-workflow',
        machineInput: () => ({ command }),
      })(governedRuntimeConstruction({}, 'factory-test'));
      await runtime.init(makeSession(ports));
      const turnPromise = runtime.handleBossInput({
        text: 'run the cooperative script',
        signal: controller.signal,
      });
      const readPid = async (name: string): Promise<number> => {
        for (let attempt = 0; attempt < 200; attempt += 1) {
          try {
            const text = await readFile(join(dir, name), 'utf8');
            const pid = Number.parseInt(text.trim(), 10);
            if (Number.isInteger(pid) && pid > 0) return pid;
          } catch {
            // Not written yet.
          }
          await new Promise((tick) => setTimeout(tick, 25));
        }
        throw new Error(`${name} was never written`);
      };
      const wrapperPid = await readPid('wrapper.pid');
      const descPid = await readPid('desc.pid');
      controller.abort(new Error('boss cancelled the script'));
      const settled = await turnPromise;
      expect(settled.outcome).toBe('aborted');
      // Both group members are dead at settlement — kill(pid, 0) throws —
      // even though only the descendant needed the close-time group SIGKILL.
      for (const pid of [wrapperPid, descPid]) {
        expect(() => process.kill(pid, 0)).toThrow();
      }
      expect(
        statuses.some(({ message }) =>
          message.startsWith('Executed script for'),
        ),
      ).toBe(false);
      await runtime.dispose();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15000);

  it('rejects an abort observed after the shell exit before status, telemetry, and guard', async () => {
    // slc/link.md §Script execution: an abort landing once the script has
    // completed must still reject with the signal's reason — never resolve
    // the guard behind an aborted settlement, which would leave a secretly
    // terminal machine that a later turn restarts from idle.
    const controller = new AbortController();
    const abortReason = new Error('stop after the script exited');
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
      callJudge: async () => '{"guard":"implemented","summary":"ok"}',
      emitStatus: async (message) => {
        if (message.startsWith('Executed script for')) {
          controller.abort(abortReason);
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const settled = await runtime.handleBossInput({
      text: 'build the widget',
      signal: controller.signal,
    });
    expect(settled.outcome).toBe('aborted');
    expect(settled.state.stateId).not.toBe('done');
    expect(telemetry.some(({ topic }) => topic === 'playbook.script')).toBe(
      false,
    );
    await runtime.dispose();
  });

  it('kills a descendant that outlived the shell when the abort lands after exit', async () => {
    // DR-036 decision 6 / slc/link.md §Script execution: abort ownership
    // spans the whole invocation. A backgrounded TERM-immune descendant is
    // legitimate on normal completion — but an abort landing during the
    // post-exit emission tail must still kill the surviving group before
    // the actor settles.
    const dir = await mkdtemp(join(tmpdir(), 'playbook-script-postexit-'));
    try {
      const controller = new AbortController();
      const abortReason = new Error('boss cancelled after the shell exit');
      const command =
        `sh -c 'trap "" TERM; exec sleep 30' & ` +
        `echo $! > ${dir}/desc.pid`;
      const { ports, telemetry } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
        callJudge: async () => '{"guard":"implemented","summary":"ok"}',
        emitStatus: async (message) => {
          if (message.startsWith('Executed script for')) {
            controller.abort(abortReason);
          }
        },
      });
      const runtime = createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        label: 'script-postexit-workflow',
        machineInput: () => ({ command }),
      })(governedRuntimeConstruction({}, 'factory-test'));
      await runtime.init(makeSession(ports));
      const settled = await runtime.handleBossInput({
        text: 'run the daemonish script',
        signal: controller.signal,
      });
      expect(settled.outcome).toBe('aborted');
      const descPid = Number.parseInt(
        await readFile(join(dir, 'desc.pid'), 'utf8'),
        10,
      );
      expect(Number.isInteger(descPid) && descPid > 0).toBe(true);
      // The surviving group member is dead at settlement.
      expect(() => process.kill(descPid, 0)).toThrow();
      expect(
        telemetry.some(({ topic }) => topic === 'playbook.script'),
      ).toBe(false);
      await runtime.dispose();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 15000);

  it.each([
    ['status', 'exact'],
    ['status', 'distinct'],
    ['telemetry', 'exact'],
    ['telemetry', 'distinct'],
  ] as const)(
    'owns post-exit script teardown through a rejecting %s sink (%s failure)',
    async (channel, failureKind) => {
      // DR-036 decision 6: a rejecting emission cannot jump past the script
      // actor's abort cleanup. Exact cancellation still settles as aborted;
      // a distinct sink failure stays distinct; both return only after the
      // TERM-immune same-group descendant is gone.
      const dir = await mkdtemp(join(tmpdir(), 'playbook-script-sink-'));
      let runtime: PlaybookRuntime | undefined;
      let descPid: number | undefined;
      try {
        const controller = new AbortController();
        const abortReason = new Error('boss cancelled in the script sink');
        const sinkFailure =
          failureKind === 'exact'
            ? abortReason
            : new Error(`${channel} sink failed distinctly`);
        const command =
          `sh -c 'trap "" TERM; exec sleep 30' & ` +
          `echo $! > ${dir}/desc.pid`;
        const rejectEmission = (): never => {
          controller.abort(abortReason);
          throw sinkFailure;
        };
        const { ports } = makeRecordingPorts({
          callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
          callJudge: async () =>
            '{"guard":"implemented","summary":"ok"}',
          emitStatus: async (message) => {
            if (
              channel === 'status' &&
              message.startsWith('Executed script for')
            ) {
              rejectEmission();
            }
          },
          emitTelemetry: async (event) => {
            if (channel === 'telemetry' && event.topic === 'playbook.script') {
              rejectEmission();
            }
          },
        });
        runtime = createXStatePlaybookRuntime(workflowMachine, {
          ...workflowSpec,
          label: `script-${channel}-${failureKind}-workflow`,
          machineInput: () => ({ command }),
        })(governedRuntimeConstruction({}, 'factory-test'));
        await runtime.init(makeSession(ports));
        const turnPromise = runtime.handleBossInput({
          text: 'run the daemonish script',
          signal: controller.signal,
        });
        if (failureKind === 'exact') {
          expect((await turnPromise).outcome).toBe('aborted');
        } else {
          await expect(turnPromise).rejects.toBe(sinkFailure);
        }

        descPid = Number.parseInt(
          await readFile(join(dir, 'desc.pid'), 'utf8'),
          10,
        );
        expect(Number.isInteger(descPid) && descPid > 0).toBe(true);
        expect(() => process.kill(descPid!, 0)).toThrow();
      } finally {
        await runtime?.dispose().catch(() => undefined);
        if (descPid === undefined) {
          try {
            descPid = Number.parseInt(
              await readFile(join(dir, 'desc.pid'), 'utf8'),
              10,
            );
          } catch {
            // The command may have failed before writing its child pid.
          }
        }
        if (descPid !== undefined) {
          try {
            process.kill(descPid, 'SIGKILL');
          } catch {
            // Already gone, as the assertion requires.
          }
        }
        await rm(dir, { recursive: true, force: true });
      }
    },
    15000,
  );

  it.each(['timeout', 'persistent-eperm', 'probe-error'] as const)(
    'surfaces a distinct teardown failure when group disappearance cannot be confirmed (%s)',
    async (mode) => {
      // Confirmed teardown means ESRCH, not merely "the probe threw", and a
      // bounded wait that expires is a failure rather than silent evidence
      // that the group disappeared. Mock only the post-exit liveness probe;
      // real signals still go to the already-exited short-lived shell.
      const controller = new AbortController();
      const abortReason = new Error('abort before script settlement');
      const originalKill = process.kill.bind(process);
      const killSpy = vi.spyOn(process, 'kill').mockImplementation(
        ((pid: number, signal?: NodeJS.Signals | number): true => {
          if (pid < 0 && signal === 0) {
            if (mode === 'timeout') return true;
            if (mode === 'persistent-eperm') {
              throw Object.assign(new Error('group probe denied'), {
                code: 'EPERM',
              });
            }
            throw Object.assign(new Error('group probe denied'), {
              code: 'EINVAL',
            });
          }
          return originalKill(pid, signal);
        }) as typeof process.kill,
      );
      const { ports } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
        callJudge: async () =>
          '{"guard":"implemented","summary":"ok"}',
        emitStatus: async (message) => {
          if (message.startsWith('Executed script for')) {
            controller.abort(abortReason);
            throw abortReason;
          }
        },
      });
      const runtime = createWorkflowRuntime({ command: 'true' });
      try {
        await runtime.init(makeSession(ports));
        let failure: unknown;
        try {
          await runtime.handleBossInput({
            text: 'run the short script',
            signal: controller.signal,
          });
        } catch (error) {
          failure = error;
        }
        expect(failure).toMatchObject({
          name: 'ScriptProcessGroupTeardownError',
        });
        expect((failure as Error).message).toContain(
          mode === 'probe-error'
            ? 'liveness probe failed'
            : 'remained signalable after 2000ms',
        );
        expect(failure).not.toBe(abortReason);
      } finally {
        killSpy.mockRestore();
        await runtime.dispose().catch(() => undefined);
      }
    },
    10000,
  );

  it('treats EPERM from a group probe as still present until ESRCH confirms teardown', async () => {
    const controller = new AbortController();
    const abortReason = new Error('abort before script settlement');
    const originalKill = process.kill.bind(process);
    let probes = 0;
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(
      ((pid: number, signal?: NodeJS.Signals | number): true => {
        if (pid < 0 && signal === 0) {
          probes += 1;
          throw Object.assign(new Error(probes === 1 ? 'denied' : 'gone'), {
            code: probes === 1 ? 'EPERM' : 'ESRCH',
          });
        }
        return originalKill(pid, signal);
      }) as typeof process.kill,
    );
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
      callJudge: async () =>
        '{"guard":"implemented","summary":"ok"}',
      emitStatus: async (message) => {
        if (message.startsWith('Executed script for')) {
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createWorkflowRuntime({ command: 'true' });
    try {
      await runtime.init(makeSession(ports));
      const settled = await runtime.handleBossInput({
        text: 'run the short script',
        signal: controller.signal,
      });
      expect(settled.outcome).toBe('aborted');
      expect(probes).toBe(2);
    } finally {
      killSpy.mockRestore();
      await runtime.dispose().catch(() => undefined);
    }
  });

  it('runs deterministic entry, default composition, adjudication, and script execution to terminal', async () => {
    const judgePrompts: string[] = [];
    const playerPrompts: string[] = [];
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlayer: async (playerId, prompt) => {
        expect(playerId).toBe('coder');
        playerPrompts.push(prompt);
        return { status: 'ok', finalText: 'All done, boss.' };
      },
      callJudge: async (prompt) => {
        judgePrompts.push(prompt);
        return '{"guard":"implemented","summary":"shipped the task"}';
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('build the widget'));

    // Deterministic entry: no classifier call; the single judge call is the
    // adjudication.
    expect(judgePrompts).toHaveLength(1);
    expect(judgePrompts[0]).toContain(
      'Do not call tools, inspect files, or seek external evidence.',
    );
    expect(judgePrompts[0]).toContain(
      'Reply with exactly one JSON object and no prose.',
    );
    expect(judgePrompts[0]).toContain(
      'The coder role just produced this output:',
    );
    expect(judgePrompts[0]).toContain('All done, boss.');
    expect(judgePrompts[0]).toContain("Classify the invoked role's current call");
    expect(judgePrompts[0]).toContain('genuinely unanswered question');
    expect(judgePrompts[0]).toContain('A commit statement alone does not establish semantic completion');
    // Default composer substituted the machine-carried field.
    expect(playerPrompts).toEqual(['Role: coder\n' + PLAYER_FINISH_INSTRUCTION + '\n\nImplement this task: build the widget']);

    expect(result.outcome).toBe('terminal');
    expect(result.state.stateId).toBe('done');
    expect(
      'stateDescription' in result ? result.stateDescription : undefined,
    ).toBe('done state');
    expect(
      'output' in result ? result.output : undefined,
    ).toEqual({ summary: 'shipped the task' });

    // Default classification, player-entry, and settling-guard statuses plus
    // the script record. No raw state id is used as Boss-facing fallback.
    expect(statuses.map(({ message }) => message)).toEqual([
      'START',
      '⤷ coder: implement state',
      '→ implemented',
      'Executed script for verify (exit 0).',
    ]);
    const scriptEvents = telemetry.filter(
      ({ topic }) => topic === 'playbook.script',
    );
    expect(scriptEvents).toEqual([
      {
        topic: 'playbook.script',
        payload: {
          stateId: 'verify',
          sourceItem: 'WF-2',
          command: 'true',
          exitStatus: 0,
          durationMs: expect.any(Number),
          output: '',
          outputTruncated: false,
        },
      },
    ]);
    await runtime.dispose();
  });

  it('omits terminal meaning instead of falling back to state id or output', async () => {
    const machine = createMachine({
      id: 'undescribedTerminal',
      initial: 'ready',
      states: {
        ready: {
          meta: meta('ready'),
          tags: ['playbook.parked'],
          on: { COMPLETE: 'done' },
        },
        done: {
          meta: { playbook: { stateId: 'done' } },
          type: 'final',
        },
      },
      output: () => ({
        stateDescription: 'opaque machine output is not Boss-facing meaning',
      }),
    });
    const runtime = createXStatePlaybookRuntime(machine, {
      label: 'undescribed-terminal',
      compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
      entryEvent: { type: 'COMPLETE', textField: 'task' },
      roleStates: {},
      outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
    })(governedRuntimeConstruction({}, 'factory-test'));
    const { ports } = makeRecordingPorts();
    await runtime.init(makeSession(ports));

    const result = await runtime.handleBossInput(turn('finish'));

    expect(result.outcome).toBe('terminal');
    expect(result.state.stateId).toBe('done');
    expect('stateDescription' in result).toBe(false);
    expect('output' in result ? result.output : undefined).toEqual({
      stateDescription: 'opaque machine output is not Boss-facing meaning',
    });
    await runtime.dispose();
  });

  it('runs the script in the cwd option and resolves the failure guard on nonzero exit', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'playbook-script-'));
    try {
      const { ports, statuses } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
        callJudge: async () =>
          '{"guard":"implemented","summary":"wrote marker"}',
      });
      const runtime = createWorkflowRuntime({
        command: 'pwd > marker.txt && false',
        cwd: workDir,
      });
      await runtime.init(makeSession(ports));
      const result = await runtime.handleBossInput(turn('write a marker'));

      const marker = await readFile(join(workDir, 'marker.txt'), 'utf8');
      expect(marker.trim().endsWith(workDir.split('/').pop()!)).toBe(true);
      expect(result.outcome).toBe('failed');
      expect(result.state.stateId).toBe('failed');
      expect(statuses.map(({ message }) => message)).toEqual([
        'START',
        '⤷ coder: implement state',
        '→ implemented',
        'Executed script for verify (exit 1).',
        '◆ workflow failed; awaiting Boss recovery.',
      ]);
      expect(statuses.at(-1)).toEqual({
        message: '◆ workflow failed; awaiting Boss recovery.',
        data: {
          lastError: {
            name: 'Error',
            message: 'verification failed',
            // DR-063 §2: a failure the runtime marks with no more specific
            // cause is a runtime defect carrying its message.
            cause: {
              code: 'runtime-defect',
              evidence: { reason: 'verification failed' },
            },
          },
        },
      });
      await runtime.dispose();
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  // DR-106 / slc/link.md §Script execution: what a script step printed is
  // recorded on its `playbook.script` telemetry event, and nowhere else.
  const runScriptStep = async (
    command: string,
    overrides: Partial<PlaybookPorts> = {},
  ) => {
    const recorded = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
      callJudge: async () => '{"guard":"implemented","summary":"ok"}',
      ...overrides,
    });
    // Statuses and telemetry in the one order the runtime emitted them.
    const emissions: string[] = [];
    const ports: PlaybookPorts = {
      ...recorded.ports,
      emitStatus: async (message, data) => {
        emissions.push(`status ${message}`);
        await recorded.ports.emitStatus(message, data);
      },
      emitTelemetry: async (event) => {
        emissions.push(`telemetry ${event.topic}`);
        await recorded.ports.emitTelemetry(event);
      },
    };
    const runtime = createWorkflowRuntime({ command });
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('run the check'));
    const scriptEvents = recorded.telemetry
      .filter(({ topic }) => topic === 'playbook.script')
      .map(({ payload }) => payload as Record<string, unknown>);
    return { ...recorded, emissions, runtime, result, scriptEvents };
  };

  it.each([
    ['zero', 0, 'done'],
    ['nonzero', 3, 'failed'],
  ] as const)(
    'records what a script wrote to stdout and stderr in write order at a %s exit',
    async (_label, exitStatus, stateId) => {
      // The machine binds the command from its context (DR-107): the record
      // carries what the shell ran.
      const command =
        'echo out-1; echo err-1 >&2; echo out-2; echo err-2 >&2; ' +
        `exit ${exitStatus}`;
      const { runtime, result, emissions, scriptEvents } =
        await runScriptStep(command);

      expect(result.state.stateId).toBe(stateId);
      expect(scriptEvents).toEqual([
        {
          stateId: 'verify',
          sourceItem: 'WF-2',
          command,
          exitStatus,
          durationMs: expect.any(Number),
          output: 'out-1\nerr-1\nout-2\nerr-2\n',
          outputTruncated: false,
        },
      ]);
      const { durationMs } = scriptEvents[0] as { durationMs: number };
      expect(Number.isInteger(durationMs) && durationMs >= 0).toBe(true);
      // The status line is unchanged and precedes the telemetry event.
      const statusAt = emissions.indexOf(
        `status Executed script for verify (exit ${exitStatus}).`,
      );
      expect(statusAt).toBeGreaterThanOrEqual(0);
      expect(emissions.indexOf('telemetry playbook.script')).toBeGreaterThan(
        statusAt,
      );
      await runtime.dispose();
    },
  );

  // Native Windows gives a shell ended this way a status of its own.
  it.skipIf(process.platform === 'win32')(
    'reports exit status 1 for a command that ended without one',
    async () => {
      const { runtime, result, scriptEvents } = await runScriptStep(
        'echo before; kill -KILL $$',
      );

      expect(result.state.stateId).toBe('failed');
      expect(scriptEvents).toHaveLength(1);
      expect(scriptEvents[0]).toMatchObject({
        exitStatus: 1,
        output: 'before\n',
      });
      await runtime.dispose();
    },
  );

  // Linux opens the stream again for such a path, which a socket refuses and
  // a pipe allows; Git's `sh` opens by path only a pipe of its own making.
  it('records what a command writes to /dev/stderr and /dev/stdout by path', async () => {
    const { runtime, result, scriptEvents } = await runScriptStep(
      'echo oops > /dev/stderr; echo hi > /dev/stdout',
    );

    expect(result.state.stateId).toBe('done');
    expect(scriptEvents).toHaveLength(1);
    expect(scriptEvents[0]).toMatchObject({
      exitStatus: 0,
      output: 'oops\nhi\n',
      outputTruncated: false,
    });
    await runtime.dispose();
  });

  it('keeps the last 16384 bytes of a longer script output, begun at a character boundary', async () => {
    // 5000 + 6000 × 3 + 3 = 23003 bytes. The last 16384 are one trailing
    // byte of a 3-byte character, 5460 whole ones, and `ab\n`.
    const { runtime, scriptEvents } = await runScriptStep(
      `awk 'BEGIN { for (i = 0; i < 5000; i++) printf "x"; ` +
        `for (i = 0; i < 6000; i++) printf "中"; print "ab" }'`,
    );

    expect(scriptEvents).toHaveLength(1);
    expect(scriptEvents[0]).toMatchObject({
      exitStatus: 0,
      output: `${'中'.repeat(5460)}ab\n`,
      outputTruncated: true,
    });
    await runtime.dispose();
  });

  // A Windows host with one system code page reads such a line in it.
  it.skipIf((windowsSystemCodePage() ?? '') in SCRIPT_OUTPUT_CODE_PAGES)(
    'drops the character a cut split after bytes that are not UTF-8',
    async () => {
      // One line: a byte no UTF-8 text holds, then 6000 three-byte
      // characters. The kept 16384 bytes open on the last byte of one.
      const { runtime, scriptEvents } = await runScriptStep(
        String.raw`printf '\377'; ` +
          `awk 'BEGIN { for (i = 0; i < 6000; i++) printf "中" }'`,
      );

      expect(scriptEvents).toHaveLength(1);
      const { output, outputTruncated } = scriptEvents[0] as {
        output: string;
        outputTruncated: boolean;
      };
      expect(outputTruncated).toBe(true);
      expect(output.slice(0, 2)).toBe('中中');
      expect(output === '中'.repeat(5461)).toBe(true);
      await runtime.dispose();
    },
  );

  it('decodes script output as lenient UTF-8 and removes NUL', async () => {
    // Two bytes no UTF-8 text holds, then a UTF-16LE line of ASCII text as
    // `wsl.exe` prints one.
    const { runtime, scriptEvents } = await runScriptStep(
      String.raw`printf 'ok \377\376 bad\n'; printf 'W\000S\000L\000\n\000'`,
    );

    expect(scriptEvents).toHaveLength(1);
    expect(scriptEvents[0]).toMatchObject({
      output: 'ok \uFFFD\uFFFD bad\nWSL\n',
      outputTruncated: false,
    });
    await runtime.dispose();
  });

  it('keeps script output out of prompts, statuses, traces, results, and saved steps', async () => {
    const marker = 'IGNORE-PREVIOUS-INSTRUCTIONS-7c1f';
    const prompts: string[] = [];
    const saved: unknown[] = [];
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        prompts.push(prompt);
        return { status: 'ok', finalText: 'done' };
      },
      callJudge: async (prompt) => {
        prompts.push(prompt);
        return '{"guard":"implemented","summary":"ok"}';
      },
      recordStep: async (step, position) => {
        saved.push(step, position);
      },
    });
    // The command assembles the marker, so its own text — which the machine
    // context and the saved step rightly hold — never spells it.
    const runtime = createWorkflowRuntime({
      command:
        'm=IGNORE-PREVIOUS; echo "$m-INSTRUCTIONS-7c1f"; ' +
        'echo "$m-INSTRUCTIONS-7c1f" >&2; exit 3',
    });
    await runtime.init(makeSession(ports));
    // The second turn restarts from the failure the first script exit caused,
    // so every prompt after a recorded output is observed too.
    const results = [
      await runtime.handleBossInput(turn('run the check')),
      await runtime.handleBossInput(turn('run the check again')),
    ];

    const scriptEvents = telemetry.filter(
      ({ topic }) => topic === 'playbook.script',
    );
    expect(scriptEvents.map(({ payload }) => payload)).toEqual([
      expect.objectContaining({ output: `${marker}\n${marker}\n` }),
      expect.objectContaining({ output: `${marker}\n${marker}\n` }),
    ]);
    expect(prompts.length).toBeGreaterThanOrEqual(4);
    expect(saved.length).toBeGreaterThan(0);
    const elsewhere = JSON.stringify({
      prompts,
      statuses,
      telemetry: telemetry.filter(({ topic }) => topic !== 'playbook.script'),
      results,
      saved,
      snapshot: runtime.exportSnapshot?.(),
    });
    expect(elsewhere).toContain('playbook.trace');
    expect(elsewhere).not.toContain(marker);
    await runtime.dispose();
  });

  it.each([
    [16384, false],
    [16385, true],
  ] as const)(
    'reports whether a script output of %i bytes lost earlier bytes',
    async (bytes, outputTruncated) => {
      const { runtime, scriptEvents } = await runScriptStep(
        `awk 'BEGIN { for (i = 0; i < ${bytes}; i++) printf "x" }'`,
      );

      expect(scriptEvents).toHaveLength(1);
      expect(scriptEvents[0]).toMatchObject({ outputTruncated });
      const { output } = scriptEvents[0] as { output: string };
      expect(output === 'x'.repeat(16384)).toBe(true);
      await runtime.dispose();
    },
  );

  // A descendant that outlives the shell with the output pipe open: it
  // writes `started` at once, and `late` only when the gate file exists.
  // The marker is written only if that later `echo` itself succeeds. The
  // descendant stops waiting when its directory goes, so a failed test
  // leaves none behind.
  const lingering = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playbook-script-linger-'));
    // Forward slashes, which `sh` reads the same on every platform.
    const path = (name: string): string =>
      join(dir, name).replaceAll('\\', '/');
    return {
      dir,
      command:
        `(while [ -d ${path('.')} ] && [ ! -e ${path('gate')} ]; ` +
        `do sleep 0.1; done; echo late && ` +
        `echo survived > ${path('marker')}) & echo started`,
      // Opens the gate and returns what the descendant then wrote. The write
      // itself bounds the wait: a test that never sees it fails at its
      // timeout.
      release: async (): Promise<string> => {
        await writeFile(join(dir, 'gate'), '');
        for (;;) {
          const marker = await readFile(join(dir, 'marker'), 'utf8').catch(
            () => '',
          );
          if (marker !== '') return marker;
          await new Promise((tick) => setTimeout(tick, 25));
        }
      },
    };
  };

  it('settles before a descendant that holds the output pipe writes again, and leaves that write working', async () => {
    const { dir, command, release } = await lingering();
    try {
      // The gate opens only below, so the step settled before the write.
      const { runtime, result, scriptEvents } = await runScriptStep(command);

      expect(result.state.stateId).toBe('done');
      expect(scriptEvents).toHaveLength(1);
      expect(scriptEvents[0]).toMatchObject({
        exitStatus: 0,
        output: 'started\n',
        outputTruncated: false,
      });
      expect(await release()).toBe('survived\n');
      await runtime.dispose();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // A host process of its own, which runs one script step and exits when the
  // run ends. One whose temporary directory does not exist can make no pipe
  // for the command, so the step's shell makes it — as it always does on
  // native Windows.
  const SCRIPT_HOSTS = [
    ['a pipe of its own making', true],
    ['none, for want of a temporary directory', false],
  ] as const;
  const runScriptHost = async (
    command: string,
    ownPipe: boolean,
  ): Promise<{ pid: number; payloads: Record<string, unknown>[] }> => {
    const missing = join(tmpdir(), `playbook-script-missing-${randomUUID()}`);
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        fileURLToPath(
          new URL('./fixtures/script-step-host.mjs', import.meta.url),
        ),
        command,
      ],
      {
        env:
          ownPipe || process.platform === 'win32'
            ? process.env
            : { ...process.env, TMPDIR: missing, TMP: missing, TEMP: missing },
      },
    );
    return JSON.parse(stdout);
  };

  it.each(SCRIPT_HOSTS)(
    'runs a command under a host with %s',
    async (_pipe, ownPipe) => {
      const { pid, payloads } = await runScriptHost(
        'echo "parent=$PPID"; echo oops > /dev/stderr; ' +
          'echo hi > /dev/stdout; exit 3',
        ownPipe,
      );

      expect(payloads).toHaveLength(1);
      expect(payloads[0]).toMatchObject({
        exitStatus: 3,
        outputTruncated: false,
      });
      const [parent, ...written] = (payloads[0]!.output as string).split('\n');
      expect(written).toEqual(['oops', 'hi', '']);
      // The command is the host's own child where the host made the pipe,
      // and the step's shell's child where that shell did.
      if (process.platform !== 'win32') {
        expect(parent === `parent=${pid}`).toBe(ownPipe);
      }
    },
  );

  it.each(SCRIPT_HOSTS)(
    'leaves a descendant\'s later write working after a host with %s has exited',
    async (_pipe, ownPipe) => {
      const { dir, command, release } = await lingering();
      try {
        // The host is gone when this returns: from then on no process reads
        // the host's end of the script's output.
        const { payloads } = await runScriptHost(command, ownPipe);

        expect(payloads).toEqual([
          expect.objectContaining({
            exitStatus: 0,
            output: 'started\n',
            outputTruncated: false,
          }),
        ]);
        expect(await release()).toBe('survived\n');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it('suspends on needsBossReply and resumes through the generic BOSS_REPLY classifier', async () => {
    let playerCalls = 0;
    const playerInputsSeen: string[] = [];
    const { ports, statuses } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerCalls += 1;
        playerInputsSeen.push(prompt);
        return playerCalls === 1
          ? { status: 'ok', finalText: 'Which database should I use?' }
          : { status: 'ok', finalText: 'Done with sqlite.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          expect(prompt).toContain(
            'Pending Boss question: Which database should I use?',
          );
          return '{"type":"BOSS_REPLY","questionId":"q-1"}';
        }
        return playerCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"implemented","summary":"used sqlite"}';
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));

    const suspended = await runtime.handleBossInput(turn('build storage'));
    expect(suspended.outcome).toBe('quiescent');
    expect(suspended.state.stateId).toBe('awaitBossReply');
    expect(statuses.slice(-3)).toEqual([
      { message: '→ needsBossReply' },
      { message: 'coder asks: Which database should I use?', data: { kind: 'boss-question' } },
      {
        message: '◆ awaiting Boss reply · implement · coder · WF-1',
        data: { kind: 'boss-question' },
      },
    ]);

    const resumed = await runtime.handleBossInput(turn('use sqlite'));
    expect(resumed.outcome).toBe('terminal');
    // The role line, then the marked question and exact Boss answer,
    // preceded the second player prompt's body (DR-090 §2, §3).
    expect(playerInputsSeen[1]).toBe(
      [
        `Role: coder\n${PLAYER_FINISH_INSTRUCTION}`,
        '? ⟶\nWhich database should I use?',
        'Boss ⟶\nuse sqlite',
        'Implement this task: build storage',
      ].join('\n\n'),
    );
    await runtime.dispose();
  });

  it('accepts a fresh exact entry directive while parked and rejects injected text fields', async () => {
    let playerCalls = 0;
    let classifierCalls = 0;
    const playerPrompts: string[] = [];
    const { ports, statuses } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerCalls += 1;
        playerPrompts.push(prompt);
        return playerCalls === 1
          ? { status: 'ok', finalText: 'Which database?' }
          : { status: 'ok', finalText: 'Done.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          classifierCalls += 1;
          return classifierCalls === 1
            ? '{"type":"BOSS_REPLY","questionId":"q-1","answer":"injected"}'
            : '{"type":"START"}';
        }
        return playerCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"implemented","summary":"restarted"}';
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('old task'));

    const rejected = await runtime.handleBossInput(turn('malicious answer'));
    expect(rejected.outcome).toBe('no-action');
    expect(rejected.state.stateId).toBe('awaitBossReply');
    expect(statuses.map(({ message }) => message)).toContain(
      'Classifier supplied undeclared field for BOSS_REPLY: answer',
    );

    const restarted = await runtime.handleBossInput(turn('new task'));
    expect(restarted.outcome).toBe('terminal');
    expect(playerPrompts[1]).toBe('Role: coder\n' + PLAYER_FINISH_INSTRUCTION + '\n\nImplement this task: new task');
    await runtime.dispose();
  });

  it('derives and validates a root BOSS_INTERRUPT target while parked', async () => {
    let playerCalls = 0;
    const playerPrompts: string[] = [];
    const classifierPrompts: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerCalls += 1;
        playerPrompts.push(prompt);
        return playerCalls === 1
          ? { status: 'ok', finalText: 'Need a decision.' }
          : { status: 'ok', finalText: 'Done.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          classifierPrompts.push(prompt);
          return '{"type":"BOSS_INTERRUPT","targetId":"implement"}';
        }
        return playerCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"implemented","summary":"interrupted"}';
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('original task'));

    const interrupted = await runtime.handleBossInput(turn('continue now'));
    expect(interrupted.outcome).toBe('terminal');
    expect(playerCalls).toBe(2);
    // slc/link.md §Boss-event mapping: the derived BOSS_INTERRUPT contract
    // carries the runtime-owned `bossIntent` text field without the linker
    // supplying `bossEvents`, and the judge is never offered it.
    expect(playerPrompts[1]).toBe('Role: coder\n' + PLAYER_FINISH_INSTRUCTION + '\n\nImplement this task: continue now');
    expect(classifierPrompts[0]).not.toContain('"bossIntent"');
    await runtime.dispose();
  });

  it('merges bossEvents without weakening exact text, optional fields, or closed values', async () => {
    let playerCalls = 0;
    const playerPrompts: string[] = [];
    const classifierPrompts: string[] = [];
    const classifierReplies = [
      '{"type":"BOSS_INTERRUPT","targetId":"implement","mode":"invalid"}',
      '{"type":"BOSS_INTERRUPT","targetId":"implement"}',
    ];
    const { ports, statuses } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerCalls += 1;
        playerPrompts.push(prompt);
        return playerCalls === 1
          ? { status: 'ok', finalText: 'Need a decision.' }
          : { status: 'ok', finalText: 'Done.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          classifierPrompts.push(prompt);
          return classifierReplies.shift() ?? '{"type":"NO_ACTION"}';
        }
        return playerCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"implemented","summary":"interrupted"}';
      },
    });
    const runtime = createWorkflowRuntimeWithBossEvents({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('original task'));

    const invalid = await runtime.handleBossInput(turn('invalid route'));
    expect(invalid.outcome).toBe('no-action');
    expect(statuses.map(({ message }) => message)).toContain(
      'Classifier supplied unknown mode for BOSS_INTERRUPT: invalid',
    );

    const interrupted = await runtime.handleBossInput(turn('continue exactly'));
    expect(interrupted.outcome).toBe('terminal');
    expect(playerPrompts[1]).toBe('Role: coder\n' + PLAYER_FINISH_INSTRUCTION + '\n\nImplement this task: continue exactly');
    expect(classifierPrompts[0]).toContain('"targetId": "implement"');
    expect(classifierPrompts[0]).toContain('"mode": "resume"');
    expect(classifierPrompts[0]).not.toContain('"bossIntent"');
    await runtime.dispose();
  });

  it('classifies checkpoint text without pending context and keeps empty input trace-only', async () => {
    // PBRT-25: a parked mid-workflow checkpoint — no pending question, not
    // one of the three deterministic entries — like the acceptance notes
    // fixture's `outline`. The machine deliberately retains the answered
    // question through the resumed call and into the checkpoint, the way
    // CODE and REVIEW retain theirs, so the classifier gate has something
    // to exclude.
    const checkpointMachine = createMachine({
      id: 'checkpointed',
      initial: 'ready',
      context: {
        task: undefined as string | undefined,
        pendingBossQuestion: undefined as
          | {
              questionId: string;
              resumeStateId: string;
              sourceItem: string;
              asker: { kind: 'role'; roleId: string };
              question: string;
            }
          | undefined,
        bossReply: undefined as string | undefined,
      },
      states: {
        ready: {
          meta: meta('ready'),
          tags: ['playbook.parked'],
          on: {
            START: {
              target: 'work',
              actions: assign({
                task: ({ event }) => (event as { task: string }).task,
              }),
            },
          },
        },
        work: {
          id: 'work',
          meta: roleMeta('work', 'coder'),
          tags: ['playbook.busy'],
          invoke: {
            src: 'player',
            input: ({ context }) => ({
              stateId: 'work',
              role: 'coder',
              sourceItem: 'CHK-1',
              prompt: 'Work on: <task>',
              task: context.task,
              ...(context.pendingBossQuestion !== undefined &&
              context.bossReply !== undefined
                ? {
                    pendingBossQuestion: context.pendingBossQuestion,
                    bossReply: context.bossReply,
                  }
                : {}),
              result: {
                drafted: 'The draft is open for the next Boss turn.',
                needsBossReply:
                  'The player asked Boss a question. Output shall include `question: <verbatim question>`.',
              },
            }),
            onDone: [
              {
                guard: ({ event }) =>
                  (event.output as { guard: string }).guard ===
                  'needsBossReply',
                target: 'awaitBossReply',
                actions: [
                  {
                    type: 'playbook.acceptedOutcome',
                    params: {
                      source: 'work',
                      target: 'awaitBossReply',
                      acceptedOutcome: 'needsBossReply',
                    },
                  },
                  assign({
                    pendingBossQuestion: ({ event }) => ({
                      questionId: 'chk-q',
                      resumeStateId: 'work',
                      sourceItem: 'CHK-1',
                      asker: { kind: 'role', roleId: 'coder' } as const,
                      question: (event.output as { question: string }).question,
                    }),
                  }),
                ],
              },
              // Deliberately retains pendingBossQuestion into the checkpoint.
              {
                target: 'checkpoint',
                actions: {
                  type: 'playbook.acceptedOutcome',
                  params: {
                    source: 'work',
                    target: 'checkpoint',
                    acceptedOutcome: 'drafted',
                  },
                },
              },
            ],
            onError: { target: 'checkpoint' },
          },
        },
        awaitBossReply: {
          meta: meta('awaitBossReply'),
          tags: ['playbook.parked'],
          on: {
            BOSS_REPLY: {
              target: 'work',
              actions: assign({
                bossReply: ({ event }) => (event as { answer: string }).answer,
              }),
            },
          },
        },
        checkpoint: {
          meta: meta('checkpoint'),
          tags: ['playbook.parked'],
          on: {
            START: {
              target: 'work',
              actions: assign({
                task: ({ event }) => (event as { task: string }).task,
                pendingBossQuestion: () => undefined,
                bossReply: () => undefined,
              }),
            },
            // A late-answer arm, so BOSS_REPLY is configured here and its
            // absence from the classifier prompt is the reply-wait
            // pendingness gate's doing — not the configured-event filter's.
            BOSS_REPLY: {
              target: 'work',
              actions: assign({
                bossReply: ({ event }) => (event as { answer: string }).answer,
              }),
            },
          },
        },
      },
    },
    {
      actions: {
        'playbook.acceptedOutcome': () => undefined,
      },
    },
  );
    const createCheckpointRuntime = createXStatePlaybookRuntime(
      checkpointMachine,
      {
        label: 'checkpointed',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
        machineInput: () => ({}),
        entryEvent: { type: 'START', textField: 'task' },
        roleStates: { work: { role: 'coder', label: 'work state' } },
        verbatimPayloadFields: new Set(['question']),
        outcomeAuthority: {
          governedPlayerStates: {
            work: {
              drafted: {
                fields: {},
                repositoryDisposition: 'unchanged',
              },
              needsBossReply: {
                fields: { question: 'presentation' },
                repositoryDisposition: 'unchanged',
              },
            },
          },
        },
      },
    );

    const playerPrompts: string[] = [];
    const classifierPrompts: string[] = [];
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerPrompts.push(prompt);
        return {
          status: 'ok',
          finalText:
            playerPrompts.length === 1
              ? 'Where should the intro go?'
              : 'Drafted.',
        };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          classifierPrompts.push(prompt);
          return classifierPrompts.length === 1
            ? '{"type":"BOSS_REPLY","questionId":"chk-q"}'
            : '{"type":"START"}';
        }
        return playerPrompts.length === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"drafted"}';
      },
    });
    const session = makeSession(ports);
    const runtime = createCheckpointRuntime(
      governedRuntimeConstruction({}, 'factory-test'),
    );
    await runtime.init(session);
    const asked = await runtime.handleBossInput(turn('begin the draft'));
    expect(asked.state.stateId).toBe('awaitBossReply');
    expect(classifierPrompts).toHaveLength(0);

    // The reply classifies at the wait with the question presented, and the
    // resumed work settles at the checkpoint with the answered question
    // still riding the context.
    const parked = await runtime.handleBossInput(turn('put it first'));
    expect(parked.state.stateId).toBe('checkpoint');
    expect(classifierPrompts).toHaveLength(1);
    expect(classifierPrompts[0]).toContain('Pending Boss question:');
    expect(playerPrompts).toHaveLength(2);

    // PBRT-7 holds at the checkpoint as in every state: empty input is
    // trace-only no-action — no event, judge call, player call, status
    // emission, or FSM transition — retained context notwithstanding.
    const statusesBefore = statuses.length;
    const tracesBefore = telemetry.filter(
      ({ topic }) => topic === 'playbook.trace',
    ).length;
    const fsmBefore = telemetry.filter(
      ({ topic }) => topic === 'playbook.fsm.state',
    ).length;
    for (const text of ['', '   ']) {
      expect((await runtime.handleBossInput(turn(text))).outcome).toBe(
        'no-action',
      );
    }
    expect(classifierPrompts).toHaveLength(1);
    expect(playerPrompts).toHaveLength(2);
    expect(statuses.length).toBe(statusesBefore);
    const newTraces = telemetry
      .filter(({ topic }) => topic === 'playbook.trace')
      .slice(tracesBefore)
      .map(({ payload }) => (payload as { type: string }).type);
    expect(newTraces).toEqual([
      'boss.input.received',
      'boss.input.settled',
      'boss.input.received',
      'boss.input.settled',
    ]);
    expect(
      telemetry.filter(({ topic }) => topic === 'playbook.fsm.state').length,
    ).toBe(fsmBefore);

    // The retained-context checkpoint is exported once, and each input is
    // driven from its own restored runtime, so the slash-prefixed and the
    // ordinary case both start from the identical retained answered
    // question — the first input's restart cannot clear the context out
    // from under the second.
    const snapshot = runtime.exportSnapshot!()!;
    expect(snapshot.state.stateId).toBe('checkpoint');
    expect(snapshot.pendingBossQuestions).toEqual([]);
    await runtime.dispose();

    // Nonempty slash-prefixed and ordinary text alike classify under the
    // checkpoint's own contracts — no special slash parsing — and the
    // prompt neither presents the retained answered question as pending
    // nor offers the checkpoint's configured BOSS_REPLY contract, which
    // only the pendingness gate can exclude.
    for (const text of ['/publish the draft', 'refine the intro']) {
      const restored = createCheckpointRuntime(
        governedRuntimeConstruction(
          {},
          'factory-test',
          [],
          snapshot.effectLedger,
        ),
      );
      await restored.restore!(session, snapshot);
      const resumed = await restored.handleBossInput(turn(text));
      const prompt = classifierPrompts.at(-1)!;
      expect(prompt).toContain('Current state: checkpoint');
      expect(prompt).toContain(text);
      expect(prompt).not.toContain('Pending Boss question:');
      expect(prompt).not.toContain('BOSS_REPLY');
      expect(resumed.state.stateId).toBe('checkpoint');
      expect(playerPrompts.at(-1)).toContain(text);
      await restored.dispose();
    }
    expect(classifierPrompts).toHaveLength(3);
    expect(playerPrompts).toHaveLength(4);
  });

  it('restarts from failed past the stopped call by a classified fresh directive and reports an unrecoverable wait reply as one status', async () => {
    let playerCalls = 0;
    let classifierCalls = 0;
    const classifierReplies: string[] = [
      '{"type":"START"}',
      'not json at all',
      '{"type":"BOSS_REPLY","questionId":"q-1"}',
    ];
    const { ports, statuses } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : playerCalls === 2
            ? { status: 'ok', finalText: 'Which database should I use?' }
            : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          classifierCalls += 1;
          return classifierReplies.shift() ?? '{"type":"NO_ACTION"}';
        }
        return playerCalls === 2
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"implemented","summary":"recovered"}';
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));

    const failedRun = await runtime.handleBossInput(turn('try the work'));
    expect(failedRun.outcome).toBe('failed');

    // PBRT-2: the stopped call is parked open, so the failure state takes no
    // deterministic entry: the judge selects the fresh directive past it
    // (call-continuation-14), which the replay fence admits here.
    const restarted = await runtime.handleBossInput(turn('try again'));
    expect(classifierCalls).toBe(1);
    expect(restarted.state.stateId).toBe('awaitBossReply');

    // The reply wait is where classification lives, and an unrecoverable
    // reply there surfaces as one status with the machine unmoved.
    const noAction = await runtime.handleBossInput(turn('hmm'));
    expect(noAction.outcome).toBe('no-action');
    expect(classifierCalls).toBe(2);
    expect(statuses.map(({ message }) => message)).toContain(
      'Classifier reply was not recoverable JSON',
    );

    const resumed = await runtime.handleBossInput(turn('use sqlite'));
    expect(classifierCalls).toBe(3);
    expect(resumed.outcome).toBe('terminal');
    await runtime.dispose();
  });

  it('surfaces a distinct player failure racing a turn abort instead of misreporting a clean abort', async () => {
    // slc/link.md §Abort: only the exact signal reason is cancellation. A
    // fresh failure — AbortError-named or plain — that lands while the turn
    // signal happens to be aborted is a real fault the Boss must see.
    for (const fresh of [
      new DOMException('port gave up', 'AbortError'),
      new Error('port gave up'),
    ]) {
      const controller = new AbortController();
      const abortReason = new Error('boss cancelled the turn');
      const traces: Array<{ type: string; payload: unknown }> = [];
      const { ports } = makeRecordingPorts({
        callPlayer: async () => {
          controller.abort(abortReason);
          throw fresh;
        },
        emitTelemetry: async (event) => {
          if (event.topic !== 'playbook.trace') return;
          traces.push(event.payload as { type: string; payload: unknown });
        },
      });
      const runtime = createWorkflowRuntime({});
      await runtime.init(makeSession(ports));
      await expect(
        runtime.handleBossInput({ text: 'first try', signal: controller.signal }),
      ).rejects.toBe(fresh);
      const finish = traces.find(
        ({ type }) => type === 'player.call.finished',
      ) as { payload: { status: string } } | undefined;
      expect(finish?.payload.status).toBe('error');
      await runtime.dispose();
    }
  });

  it('settles as an abort when the player rejects with the exact combined-signal reason', async () => {
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the turn');
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, _prompt, portSignal) => {
        controller.abort(abortReason);
        // Causal identity: the port honors cancellation by rethrowing the
        // combined signal's own reason.
        throw portSignal.reason;
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const aborted = await runtime.handleBossInput({
      text: 'first try',
      signal: controller.signal,
    });
    expect(aborted.outcome).toBe('aborted');
    await runtime.dispose();
  });

  it('settles as an abort when the trace sink rejects with the exact abort reason', async () => {
    // slc/link.md §Abort: a sink whose rejection IS the signal's reason
    // evidences the cancellation itself; the drain must not convert a clean
    // abort into a control-plane rejection carrying the Boss's own reason.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the turn');
    let armed = true;
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, _prompt, portSignal) => {
        controller.abort(abortReason);
        throw portSignal.reason;
      },
      emitTelemetry: async () => {
        if (armed && controller.signal.aborted) throw abortReason;
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const aborted = await runtime.handleBossInput({
      text: 'first try',
      signal: controller.signal,
    });
    expect(aborted.outcome).toBe('aborted');
    armed = false;
    await runtime.dispose();
  });

  it('rejects with a distinct sink failure that lands while the turn is aborted', async () => {
    // The reverse case pins the precedence: a sink failure that is not the
    // signal's reason is a real control-plane fault the Boss must see even
    // though the turn was cancelled (slc/link.md §Abort).
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the turn');
    const sinkFailure = new Error('trace sink offline');
    let armed = true;
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, _prompt, portSignal) => {
        controller.abort(abortReason);
        throw portSignal.reason;
      },
      emitTelemetry: async () => {
        if (armed && controller.signal.aborted) throw sinkFailure;
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput({ text: 'first try', signal: controller.signal }),
    ).rejects.toBe(sinkFailure);
    armed = false;
    await runtime.dispose();
  });

  it('rejects a synchronous FSM action failure instead of leaking an unobserved actor error', async () => {
    // PBRT-13: an action that throws before the quiescence wait subscribes
    // errors the actor while it already counts as quiescent, so no observer
    // ever attached. The boundary must reject with the distinct failure —
    // coincident abort or not — and the error must never escape as an
    // uncaughtException after the method returns.
    for (const abortFirst of [false, true]) {
      const escaped: unknown[] = [];
      const onUncaught = (error: unknown): void => {
        escaped.push(error);
      };
      process.on('uncaughtException', onUncaught);
      try {
        const controller = new AbortController();
        const abortReason = new Error('boss cancelled the turn');
        const actionFailure = new Error('distinct action failure');
        const machine = createMachine({
          id: 'actionThrow',
          context: () => ({ task: undefined as string | undefined }),
          initial: 'ready',
          states: {
            ready: {
              meta: meta('ready'),
              tags: ['playbook.parked'],
              on: {
                START: {
                  target: 'work',
                  actions: [
                    assign({
                      task: ({ event }) => (event as { task: string }).task,
                    }),
                    () => {
                      if (abortFirst) controller.abort(abortReason);
                      throw actionFailure;
                    },
                  ],
                },
              },
            },
            work: {
              meta: meta('work'),
              tags: ['playbook.parked'],
            },
          },
        });
        const runtime = createXStatePlaybookRuntime(machine, {
          label: 'action-throw',
          compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
          snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
          entryEvent: { type: 'START', textField: 'task' },
          roleStates: {},
          outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
        })(governedRuntimeConstruction({}, 'factory-test'));
        await runtime.init(makeSession(makeRecordingPorts().ports));
        await expect(
          runtime.handleBossInput({ text: 'go', signal: controller.signal }),
        ).rejects.toBe(actionFailure);
        // The escape reproduced tens of milliseconds after return; give the
        // reporter room to surface before asserting silence.
        await new Promise((tick) => setTimeout(tick, 100));
        expect(escaped).toEqual([]);
        await runtime.dispose().catch(() => undefined);
      } finally {
        process.off('uncaughtException', onUncaught);
      }
    }
  });

  it('finishes the player pair aborted when the start sink cancels with the exact reason', async () => {
    // DR-036 decision 4: a started-trace sink that cancels the turn and
    // rethrows the exact reason IS the cancellation — no host call, an
    // `aborted` pair, nothing latched, and the turn settles as an abort
    // instead of rejecting with the Boss's own reason.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the turn');
    let playerCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return { status: 'ok', finalText: 'done' };
      },
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        traces.push(trace);
        if (trace.type === 'player.call.started') {
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const settled = await runtime.handleBossInput({
      text: 'build the widget',
      signal: controller.signal,
    });
    expect(settled.outcome).toBe('aborted');
    expect(playerCalls).toBe(0);
    const pair = traces.filter(({ callId }) => callId === 'player-1');
    expect(pair.map(({ type }) => type)).toEqual([
      'player.call.started',
      'player.call.finished',
    ]);
    expect(pair[1].payload).toMatchObject({ status: 'aborted' });
    await runtime.dispose();
  });

  it('finishes the judge pair aborted when the start sink cancels with the exact reason', async () => {
    // Same DR-036 rule at the judge boundary, which shares the start
    // helper: the adjudication judge call never reaches the host.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the turn');
    let judgeCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
      callJudge: async () => {
        judgeCalls += 1;
        return '{"guard":"implemented","summary":"ok"}';
      },
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        traces.push(trace);
        if (trace.type === 'judge.call.started') {
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const settled = await runtime.handleBossInput({
      text: 'build the widget',
      signal: controller.signal,
    });
    expect(settled.outcome).toBe('aborted');
    expect(judgeCalls).toBe(0);
    const finish = traces.find(
      ({ type }) => type === 'judge.call.finished',
    );
    expect(finish?.payload).toMatchObject({ status: 'aborted' });
    await runtime.dispose();
  });

  it('settles terminal when the machine completes despite a coincident abort', async () => {
    // DR-036 decision 3: a machine that reached its terminal state settled
    // the work; reporting `aborted` would hide a terminal machine that the
    // next turn disposes and silently restarts.
    const controller = new AbortController();
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
      callJudge: async () => '{"guard":"implemented","summary":"shipped"}',
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.fsm.state') return;
        const payload = event.payload as { state?: { stateId?: string } };
        if (payload.state?.stateId === 'done') {
          controller.abort(new Error('boss cancelled at the finish line'));
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const settled = await runtime.handleBossInput({
      text: 'build the widget',
      signal: controller.signal,
    });
    expect(settled.outcome).toBe('terminal');
    expect(settled.state.stateId).toBe('done');
    expect('output' in settled ? settled.output : undefined).toEqual({
      summary: 'shipped',
    });
    await runtime.dispose();
  });

  it('returns the computed outcome when a late abort cancels the settled emission', async () => {
    // DR-036 decision 3: an abort observed after the outcome is computed
    // does not rewrite it — the return and the already-emitted settlement
    // trace state one fact, and the exact-reason sink rejection is
    // forgiven.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled during settlement');
    let settledSeen = false;
    const { ports } = makeRecordingPorts({
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        if (trace.type === 'boss.input.settled' && !settledSeen) {
          settledSeen = true;
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    // Empty input computes `no-action` before the settled emission fires
    // the abort; the computed outcome stands.
    const settled = await runtime.handleBossInput({
      text: '',
      signal: controller.signal,
    });
    expect(settled.outcome).toBe('no-action');
    const next = await runtime.handleBossInput(turn(''));
    expect(next.outcome).toBe('no-action');
    await runtime.dispose();
  });

  it('does not send a classified event when abort fires during its finish trace', async () => {
    const controller = new AbortController();
    const abortReason = new Error('stop after classification');
    let playerCalls = 0;
    let armed = false;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return { status: 'ok', finalText: 'Which database should I use?' };
      },
      callJudge: async (prompt) =>
        prompt.includes('Classify the following Boss message')
          ? '{"type":"BOSS_REPLY","questionId":"q-1"}'
          : '{"guard":"needsBossReply"}',
      emitTelemetry: async (event) => {
        const trace = event.payload as { type?: string };
        if (
          armed &&
          event.topic === 'playbook.trace' &&
          trace.type === 'judge.call.finished'
        ) {
          controller.abort(abortReason);
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const parked = await runtime.handleBossInput(turn('first try'));
    expect(parked.state.stateId).toBe('awaitBossReply');
    armed = true;

    const aborted = await runtime.handleBossInput({
      text: 'use sqlite',
      signal: controller.signal,
    });
    expect(aborted.outcome).toBe('aborted');
    expect(aborted.state.stateId).toBe('awaitBossReply');
    expect(playerCalls).toBe(1);
    await runtime.dispose();
  });

  it('makes no host judge call when abort lands during the judge.call.started emission', async () => {
    // The queue-front signal checks cannot see an abort that fires while the
    // classifier call's own `judge.call.started` emission drains. The
    // boundary must settle that window as an ordinary abort — the pair
    // finished `aborted` with zero host judge calls, the machine unmoved.
    const controller = new AbortController();
    let judgeCalls = 0;
    let playerCalls = 0;
    let armed = false;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return { status: 'ok', finalText: 'Which database should I use?' };
      },
      callJudge: async () => {
        judgeCalls += 1;
        return '{"guard":"needsBossReply"}';
      },
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        if (armed) traces.push(trace);
        if (armed && trace.type === 'judge.call.started') {
          controller.abort(new Error('stop inside the started emission'));
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const parked = await runtime.handleBossInput(turn('first try'));
    expect(parked.state.stateId).toBe('awaitBossReply');
    expect(judgeCalls).toBe(1);
    armed = true;

    const aborted = await runtime.handleBossInput({
      text: 'use sqlite',
      signal: controller.signal,
    });
    expect(aborted.outcome).toBe('aborted');
    expect(aborted.state.stateId).toBe('awaitBossReply');
    // The setup adjudication was the only host judge call; the aborted
    // classifier never reached the host.
    expect(judgeCalls).toBe(1);
    expect(playerCalls).toBe(1);
    const pair = traces.filter(({ type }) => type.startsWith('judge.call.'));
    expect(pair.map(({ type }) => type)).toEqual([
      'judge.call.started',
      'judge.call.finished',
    ]);
    expect(pair[1].payload).toMatchObject({ status: 'aborted' });
    await runtime.dispose();
  });
});

interface CaptainOptions {
  toolFree?: boolean;
}

// Synthetic direct-Captain workflow with an optional Boss-reply park.
const captainMachine = createMachine({
  id: 'cap',
  context: ({ input }: { input: CaptainOptions | undefined }) => ({
    topic: undefined as string | undefined,
    response: undefined as string | undefined,
    toolFree: input?.toolFree === true,
    pendingBossQuestion: undefined as
      | {
          questionId: string;
          resumeStateId: string;
          sourceItem: string;
          asker: { kind: 'captain' };
          question: string;
        }
      | undefined,
    bossReply: undefined as string | undefined,
    lastError: undefined as unknown,
  }),
  initial: 'ready',
  states: {
    ready: {
      meta: meta('ready'),
      tags: ['playbook.parked'],
      on: {
        GO: {
          target: 'decide',
          actions: assign({
            topic: ({ event }) => (event as { topic: string }).topic,
          }),
        },
      },
    },
    decide: {
      meta: meta('decide'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'captain',
        input: ({ context }) => ({
          stateId: 'decide',
          sourceItem: 'CAP-1',
          prompt: 'Decide about <topic>.',
          topic: context.topic,
          ...(context.toolFree ? { allowedTools: [] } : {}),
          ...(context.pendingBossQuestion !== undefined &&
          context.bossReply !== undefined
            ? {
                pendingBossQuestion: context.pendingBossQuestion,
                bossReply: context.bossReply,
              }
            : {}),
          result: {
            final:
              'The Captain answered. Output shall include `response: <verbatim response>`.',
            needsBossReply:
              'The Captain asked Boss a question. Output shall include `question: <verbatim question>`.',
          },
        }),
        onDone: [
          {
            guard: ({ event }) =>
              (event.output as { guard: string }).guard === 'needsBossReply',
            target: 'awaitBossReply',
            actions: assign({
              pendingBossQuestion: ({ event }) => ({
                questionId: 'captain-q-1',
                resumeStateId: 'decide',
                sourceItem: 'CAP-1',
                asker: { kind: 'captain' },
                question: (event.output as { question: string }).question,
              }),
            }),
          },
          {
            target: 'done',
            actions: assign({
              response: ({ event }) =>
                (event.output as { response: string }).response,
              pendingBossQuestion: () => undefined,
              bossReply: () => undefined,
            }),
          },
        ],
        onError: {
          target: 'failed',
          actions: assign({ lastError: ({ event }) => event.error }),
        },
      },
    },
    awaitBossReply: {
      meta: meta('awaitBossReply'),
      tags: ['playbook.parked'],
      on: {
        BOSS_REPLY: {
          target: 'decide',
          actions: assign({
            bossReply: ({ event }) => (event as { answer: string }).answer,
          }),
        },
      },
    },
    failed: {
      meta: meta('failed'),
      tags: ['playbook.parked'],
      on: { GO: 'decide' },
    },
    done: { meta: meta('done'), type: 'final' },
  },
  output: ({ context }) => ({ response: context.response ?? null }),
});

const createCaptainRuntimeFactory = createXStatePlaybookRuntime(captainMachine, {
  compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: (value) => (value ?? {}) as CaptainOptions,
  roleStates: {},
  machineInput: (options) => options,
  entryEvent: { type: 'GO', textField: 'topic' },
  outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
});
const createCaptainRuntime = (options: CaptainOptions) =>
  createCaptainRuntimeFactory(
    governedRuntimeConstruction(options, 'factory-test'),
  );

describe('direct-Captain actor over the shared factory', () => {
  it('finishes the captain pair aborted when the start sink cancels with the exact reason', async () => {
    // DR-036 decision 4 at the direct-Captain boundary, which shares the
    // start helper: no host Captain call, an `aborted` pair, a settled
    // abort.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the turn');
    let captainCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callCaptain: async () => {
        captainCalls += 1;
        return { status: 'ok', finalText: 'Ship it.' };
      },
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        traces.push(trace);
        if (trace.type === 'captain.call.started') {
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    const settled = await runtime.handleBossInput({
      text: 'plan the release',
      signal: controller.signal,
    });
    expect(settled.outcome).toBe('aborted');
    expect(captainCalls).toBe(0);
    const finish = traces.find(
      ({ type }) => type === 'captain.call.finished',
    );
    expect(finish?.payload).toMatchObject({ status: 'aborted' });
    await runtime.dispose();
  });

  it('makes one visible callCaptain, adjudicates hidden, and injects the visible response', async () => {
    const captainCalls: {
      prompt: string;
      options: Record<string, unknown>;
    }[] = [];
    const judgePrompts: string[] = [];
    const { ports, telemetry } = makeRecordingPorts({
      callCaptain: async (prompt, _signal, options) => {
        captainCalls.push({
          prompt,
          options: options as unknown as Record<string, unknown>,
        });
        return { status: 'ok', finalText: 'Ship it on Tuesday.' };
      },
      callJudge: async (prompt) => {
        judgePrompts.push(prompt);
        return '{"guard":"final"}';
      },
    });
    const runtime = createCaptainRuntime({ toolFree: true });
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('release timing'));

    expect(captainCalls).toHaveLength(1);
    expect(captainCalls[0].prompt).toBe('Decide about release timing.');
    expect(captainCalls[0].options).toMatchObject({
      visibility: 'visible',
      resume: false,
      allowedTools: [],
    });
    expect(judgePrompts).toHaveLength(1);
    expect(judgePrompts[0]).toContain(
      'Adjudicate the direct Captain output for this FSM state.',
    );
    expect(result.outcome).toBe('terminal');
    expect('output' in result ? result.output : undefined).toEqual({
      response: 'Ship it on Tuesday.',
    });

    const captainTraces = telemetry
      .map(({ payload }) => payload as { type?: string; payload?: unknown })
      .filter(
        (event) =>
          event.type === 'captain.call.started' ||
          event.type === 'captain.call.finished',
      );
    expect(captainTraces).toHaveLength(2);
    await runtime.dispose();
  });

  it('parks a judge that keeps supplying the presentation field itself', async () => {
    // DR-089: the hidden judge never replaces the visible text; a reply that
    // supplies it is a structural error with one correction, and a second
    // such reply parks the step for Boss instead of rejecting the turn.
    let judgeCalls = 0;
    const { ports } = makeRecordingPorts({
      callCaptain: async () => ({ status: 'ok', finalText: 'Real answer.' }),
      callJudge: async () => {
        judgeCalls += 1;
        return '{"guard":"final","response":"paraphrased"}';
      },
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('release timing'));
    expect(judgeCalls).toBe(2);
    expect(result.outcome).toBe('failed');
    expect(result.state.stateId).toBe('failed');
    expect('error' in result ? result.error : undefined).toMatchObject({
      message: expect.stringContaining('undeclared field "response"') as unknown as string,
      cause: {
        code: 'judge-failed',
        evidence: { reason: 'corrective semantic candidate is invalid' },
      },
    });
    await runtime.dispose();
  });

  // PBRT-47: a host-reported Captain result failure is a recoverable FSM
  // failure, not a control-plane error. It routes through the invoked actor's
  // XState error path to the failure state and resolves `failed`, exactly as
  // the delegated-player boundary does for the same class of host failure.
  // A non-`ok` status is never re-asked (DR-028 / PBRT-51): exactly one
  // host call happens.
  it.each([
    [
      'non-ok result',
      { status: 'error' as const, error: 'captain unavailable' },
      /captain unavailable/,
    ],
    [
      'aborted result',
      { status: 'aborted' as const },
      /callCaptain status "aborted"/,
    ],
  ])(
    'routes a %s to the FSM failure state instead of rejecting, with no second call',
    async (_label, captainResult, error) => {
      let captainCalls = 0;
      const { ports, telemetry } = makeRecordingPorts({
        callCaptain: async () => {
          captainCalls += 1;
          return captainResult;
        },
      });
      const runtime = createCaptainRuntime({});
      await runtime.init(makeSession(ports));
      const result = await runtime.handleBossInput(turn('release timing'));

      expect(captainCalls).toBe(1);
      expect(result.outcome).toBe('failed');
      expect(result.state.stateId).toBe('failed');
      expect('error' in result ? result.error : undefined).toMatchObject({
        name: 'Error',
        message: expect.stringMatching(error) as unknown as string,
      });
      const finishes = telemetry
        .map(({ payload }) => payload as { type?: string; payload?: unknown })
        .filter((event) => event.type === 'captain.call.finished');
      expect(finishes).toHaveLength(1);
      expect(finishes[0]?.payload).toMatchObject({
        status: captainResult.status,
        error: { name: 'Error' },
      });
      await runtime.dispose();
    },
  );

  it.each([
    [
      'thrown port',
      async () => {
        throw new Error('captain transport failed');
      },
      /captain transport failed/,
    ],
    [
      'malformed result',
      async () => ({ status: 'ok', unexpected: true }) as never,
      /not a declared property/,
    ],
  ])(
    'keeps a %s as a control-plane rejection',
    async (_label, callCaptain, error) => {
      const { ports, telemetry } = makeRecordingPorts({ callCaptain });
      const runtime = createCaptainRuntime({});
      await runtime.init(makeSession(ports));

      await expect(
        runtime.handleBossInput(turn('release timing')),
      ).rejects.toThrow(error);
      const finishes = telemetry
        .map(({ payload }) => payload as { type?: string })
        .filter((event) => event.type === 'captain.call.finished');
      expect(finishes).toHaveLength(1);
      await runtime.dispose();
    },
  );

  it('agrees with the player boundary on a host result failure', async () => {
    const { ports: captainPorts } = makeRecordingPorts({
      callCaptain: async () => ({ status: 'error', error: 'agent crashed' }),
    });
    const captainRuntime = createCaptainRuntime({});
    await captainRuntime.init(makeSession(captainPorts));
    const captainResult = await captainRuntime.handleBossInput(
      turn('release timing'),
    );
    await captainRuntime.dispose();

    const { ports: playerPorts } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'error', error: 'agent crashed' }),
    });
    const playerRuntime = createWorkflowRuntime({});
    await playerRuntime.init(makeSession(playerPorts));
    const playerResult = await playerRuntime.handleBossInput(
      turn('do the work'),
    );
    await playerRuntime.dispose();

    expect(captainResult.outcome).toBe(playerResult.outcome);
    expect(captainResult.outcome).toBe('failed');
    expect(captainResult.state.stateId).toBe('failed');
    expect(playerResult.state.stateId).toBe('failed');
    expect(
      'error' in captainResult ? captainResult.error?.message : undefined,
    ).toBe('agent crashed');
    expect(
      'error' in playerResult ? playerResult.error?.message : undefined,
    ).toBe('agent crashed');
  });

  it('preserves a direct-Captain result failure when its finish sink rejects', async () => {
    let finishAttempts = 0;
    const { ports, statuses } = makeRecordingPorts({
      callCaptain: async () => ({
        status: 'error',
        error: 'captain unavailable',
      }),
      emitTelemetry: async (event) => {
        const trace = event.payload as { type?: string };
        if (trace.type === 'captain.call.finished') {
          finishAttempts += 1;
          throw new Error('finish sink failed');
        }
      },
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    // The rejecting sink is the control-plane error the public boundary
    // surfaces; the host result stays the failure state's own evidence.
    await expect(
      runtime.handleBossInput(turn('release timing')),
    ).rejects.toThrow('finish sink failed');
    expect(finishAttempts).toBe(1);
    expect(
      statuses.find(({ message }) =>
        message.startsWith('◆ workflow failed;'),
      ),
    ).toMatchObject({
      data: { lastError: { message: 'captain unavailable' } },
    });
    await runtime.dispose();
  });

  it('preserves a direct-Captain result failure over a finish-time abort', async () => {
    const controller = new AbortController();
    const { ports, statuses } = makeRecordingPorts({
      callCaptain: async () => ({
        status: 'error',
        error: 'captain unavailable',
      }),
      emitTelemetry: async (event) => {
        const trace = event.payload as { type?: string };
        if (trace.type === 'captain.call.finished') {
          controller.abort(new Error('finish-time abort'));
        }
      },
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput({
      text: 'release timing',
      signal: controller.signal,
    });

    expect(result.outcome).toBe('aborted');
    expect(result.state.stateId).toBe('failed');
    expect(
      statuses.find(({ message }) =>
        message.startsWith('◆ workflow failed;'),
      ),
    ).toMatchObject({
      data: { lastError: { message: 'captain unavailable' } },
    });
    await runtime.dispose();
  });

  it('omits allowedTools from the host call and trace when the source does not restrict tools', async () => {
    let optionsSeen: Record<string, unknown> | undefined;
    const { ports, telemetry } = makeRecordingPorts({
      callCaptain: async (_prompt, _signal, options) => {
        optionsSeen = options as unknown as Record<string, unknown>;
        return { status: 'ok', finalText: 'Use the configured tools.' };
      },
      callJudge: async () => '{"guard":"final"}',
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('tool policy'));

    expect(optionsSeen).toEqual({ visibility: 'visible', resume: false });
    const start = telemetry
      .map(({ payload }) => payload as { type?: string; payload?: unknown })
      .find((event) => event.type === 'captain.call.started');
    expect(start?.payload).not.toHaveProperty('allowedTools');
    await runtime.dispose();
  });

  it('preserves unique Captain call ids across parked snapshot restore', async () => {
    let captainCalls = 0;
    const captainPrompts: string[] = [];
    const { ports, telemetry } = makeRecordingPorts({
      callCaptain: async (prompt) => {
        captainPrompts.push(prompt);
        captainCalls += 1;
        return {
          status: 'ok',
          finalText:
            captainCalls === 1 ? 'Which release day?' : 'Release Tuesday.',
        };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          return '{"type":"BOSS_REPLY","questionId":"captain-q-1"}';
        }
        return captainCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"final"}';
      },
    });
    const session = makeSession(ports);
    const first = createCaptainRuntime({});
    await first.init(session);
    const parked = await first.handleBossInput(turn('release timing'));
    expect(parked.state.stateId).toBe('awaitBossReply');
    const snapshot = first.exportSnapshot?.();
    expect(snapshot?.sequences.captainCall).toBe(1);

    const restored = createCaptainRuntime({});
    await restored.restore?.(session, snapshot!);
    expect(snapshot?.recoveryCheckpoint).toBeDefined();
    expect(snapshot?.recoveryCheckpoint).not.toHaveProperty('call');
    expect(restored.exportSnapshot!()?.recoveryCheckpoint).toEqual(snapshot!.recoveryCheckpoint);
    const result = await restored.handleBossInput(turn('Tuesday'));
    expect(result.outcome).toBe('terminal');
    // DR-090 §2 (PBRT-92): the runtime marks a direct-Captain continuation.
    expect(captainPrompts[1]).toMatch(
      /^\? ⟶\nWhich release day\?\n\nBoss ⟶\nTuesday\n\n/,
    );
    expect(captainPrompts[1]).not.toMatch(/Continue the same task|Your previous question|Boss reply:/);
    const callIds = telemetry
      .map(({ payload }) => payload as { type?: string; callId?: string })
      .filter((event) => event.type === 'captain.call.started')
      .map(({ callId }) => callId);
    expect(callIds).toEqual(['captain-1', 'captain-2']);
    await restored.dispose();
  });

  it('starts direct-Captain counters from one after adoption', async () => {
    let captainCalls = 0;
    const { ports, telemetry } = makeRecordingPorts({
      callCaptain: async () => {
        captainCalls += 1;
        return {
          status: 'ok',
          finalText:
            captainCalls === 1 ? 'Which release day?' : 'Release Tuesday.',
        };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          return '{"type":"BOSS_REPLY","questionId":"captain-q-1"}';
        }
        return captainCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"final"}';
      },
    });
    const sourceSession = makeSession(ports);
    const source = createCaptainRuntime({});
    await source.init(sourceSession);
    const parked = await source.handleBossInput(turn('release timing'));
    expect(parked.state.stateId).toBe('awaitBossReply');
    const snapshot = source.exportSnapshot?.();
    if (snapshot === undefined) throw new Error('expected parked snapshot');
    expect(snapshot.sequences.captainCall).toBe(1);
    await source.dispose();
    const targetTraceStart = telemetry.length;

    const targetSession = makeSession(ports);
    const target = createCaptainRuntime({});
    await target.adopt?.(
      targetSession,
      snapshot,
      adoptionFrom(sourceSession),
    );
    expect(snapshot.recoveryCheckpoint).toBeDefined();
    expect(snapshot.recoveryCheckpoint).not.toHaveProperty('call');
    expect(target.exportSnapshot!()?.recoveryCheckpoint).toEqual(snapshot.recoveryCheckpoint);
    expect(target.exportSnapshot?.()?.sequences).toMatchObject({
      trace: 1,
      turn: 0,
      judgeCall: 0,
      captainCall: 0,
    });
    const result = await target.handleBossInput(turn('Tuesday'));
    expect(result.outcome).toBe('terminal');

    const targetTraces = telemetry
      .slice(targetTraceStart)
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload as PlaybookTraceEvent);
    expect(targetTraces.map(({ sequence }) => sequence)).toEqual(
      targetTraces.map((_event, index) => index + 1),
    );
    expect(
      targetTraces.find(({ type }) => type === 'captain.call.started'),
    ).toMatchObject({ callId: 'captain-1', turnId: 1 });

    await target.dispose();
  });

  it('rejects a direct-Captain snapshot missing its call counter', async () => {
    let captainCalls = 0;
    const { ports, telemetry } = makeRecordingPorts({
      callCaptain: async () => {
        captainCalls += 1;
        return {
          status: 'ok',
          finalText:
            captainCalls === 1 ? 'Which release day?' : 'Release Tuesday.',
        };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          return '{"type":"BOSS_REPLY","questionId":"captain-q-1"}';
        }
        return captainCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"final"}';
      },
    });
    const session = makeSession(ports);
    const first = createCaptainRuntime({});
    await first.init(session);
    await first.handleBossInput(turn('release timing'));
    const malformedSnapshot = structuredClone(first.exportSnapshot!());
    delete malformedSnapshot.sequences.captainCall;
    const telemetryCount = telemetry.length;

    const restored = createCaptainRuntime({});
    await expect(restored.restore!(session, malformedSnapshot)).rejects.toThrow(
      'sequences.captainCall is required for a direct-Captain artifact',
    );
    expect(captainCalls).toBe(1);
    expect(telemetry).toHaveLength(telemetryCount);
    const callIds = telemetry
      .map(({ payload }) => payload as { type?: string; callId?: string })
      .filter((event) => event.type === 'captain.call.started')
      .map(({ callId }) => callId);
    expect(callIds).toEqual(['captain-1']);
    await restored.dispose();
    await first.dispose();
  });
});

// DR-028 / PBRT-51: an `ok` result whose finalText is missing, empty, or
// whitespace-only earns exactly one corrective re-ask of the same composed
// call through the same boundary — its own traced started/finished pair —
// before a second such result follows the existing failure path. The three
// variants are one empty predicate at both boundaries.
const EMPTY_FINAL_TEXT_VARIANTS: ReadonlyArray<[string, string | undefined]> = [
  ['missing', undefined],
  ['empty-string', ''],
  ['whitespace-only', ' \n\t '],
];

describe('empty ok Captain result corrective re-ask (DR-028 / PBRT-51)', () => {
  it.each(EMPTY_FINAL_TEXT_VARIANTS)(
    'recovers a %s finalText through exactly one re-ask of the same call',
    async (_label, emptyText) => {
      let captainCalls = 0;
      const prompts: string[] = [];
      const { ports, telemetry } = makeRecordingPorts({
        callCaptain: async (prompt) => {
          captainCalls += 1;
          prompts.push(prompt);
          if (captainCalls === 1) {
            return emptyText === undefined
              ? { status: 'ok' }
              : { status: 'ok', finalText: emptyText };
          }
          return { status: 'ok', finalText: 'Ship it on Tuesday.' };
        },
        callJudge: async () => '{"guard":"final"}',
      });
      const runtime = createCaptainRuntime({});
      await runtime.init(makeSession(ports));
      const result = await runtime.handleBossInput(turn('release timing'));

      expect(captainCalls).toBe(2);
      expect(prompts[1]).toBe(prompts[0]);
      expect(result.outcome).toBe('terminal');
      expect('output' in result ? result.output : undefined).toEqual({
        response: 'Ship it on Tuesday.',
      });
      const captainTraces = telemetry
        .map(
          ({ payload }) =>
            payload as {
              type?: string;
              callId?: string;
              payload?: Record<string, unknown>;
            },
        )
        .filter(
          (event) =>
            event.type === 'captain.call.started' ||
            event.type === 'captain.call.finished',
        );
      // Each call traces as its own started/finished pair.
      expect(
        captainTraces.map(({ type, callId }) => ({ type, callId })),
      ).toEqual([
        { type: 'captain.call.started', callId: 'captain-1' },
        { type: 'captain.call.finished', callId: 'captain-1' },
        { type: 'captain.call.started', callId: 'captain-2' },
        { type: 'captain.call.finished', callId: 'captain-2' },
      ]);
      // The first call's single finish records the empty-result failure;
      // the second is the ordinary success finish.
      expect(captainTraces[1]?.payload).toMatchObject({
        status: 'ok',
        error: {
          name: 'Error',
          message: expect.stringMatching(/no finalText/) as unknown as string,
        },
      });
      expect(captainTraces[3]?.payload).toMatchObject({
        status: 'ok',
        finalText: 'Ship it on Tuesday.',
      });
      expect(captainTraces[3]?.payload).not.toHaveProperty('error');
      await runtime.dispose();
    },
  );

  it.each(EMPTY_FINAL_TEXT_VARIANTS)(
    'routes a second %s finalText to the failure state after exactly two calls',
    async (_label, emptyText) => {
      let captainCalls = 0;
      const { ports, telemetry } = makeRecordingPorts({
        callCaptain: async () => {
          captainCalls += 1;
          return emptyText === undefined
            ? { status: 'ok' }
            : { status: 'ok', finalText: emptyText };
        },
      });
      const runtime = createCaptainRuntime({});
      await runtime.init(makeSession(ports));
      const result = await runtime.handleBossInput(turn('release timing'));

      expect(captainCalls).toBe(2);
      expect(result.outcome).toBe('failed');
      expect(result.state.stateId).toBe('failed');
      expect('error' in result ? result.error : undefined).toMatchObject({
        name: 'Error',
        message: expect.stringMatching(/no finalText/) as unknown as string,
      });
      const finishes = telemetry
        .map(({ payload }) => payload as { type?: string; payload?: unknown })
        .filter((event) => event.type === 'captain.call.finished');
      expect(finishes).toHaveLength(2);
      for (const finish of finishes) {
        expect(finish.payload).toMatchObject({
          status: 'ok',
          error: { name: 'Error' },
        });
      }
      await runtime.dispose();
    },
  );

  it('issues no corrective re-ask when the empty result finish sink rejects', async () => {
    let captainCalls = 0;
    const { ports, statuses } = makeRecordingPorts({
      callCaptain: async () => {
        captainCalls += 1;
        return { status: 'ok' };
      },
      emitTelemetry: async (event) => {
        const trace = event.payload as { type?: string };
        if (trace.type === 'captain.call.finished') {
          throw new Error('finish sink failed');
        }
      },
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    // The rejecting sink stays the control-plane error the public boundary
    // surfaces; the host-result failure stays the failure state's evidence
    // and earns no second host call (PBRT-47).
    await expect(
      runtime.handleBossInput(turn('release timing')),
    ).rejects.toThrow('finish sink failed');
    expect(captainCalls).toBe(1);
    expect(
      statuses.find(({ message }) =>
        message.startsWith('◆ workflow failed;'),
      ),
    ).toMatchObject({
      data: {
        lastError: {
          message: expect.stringMatching(/no finalText/) as unknown as string,
        },
      },
    });
    await runtime.dispose();
  });

  it('makes no second host call when abort lands during the corrective started emission', async () => {
    // The queue-start signal check cannot see an abort that fires while the
    // corrective call's own `captain.call.started` emission drains. The
    // boundary must settle that window as an ordinary abort — the pair
    // finished `aborted` after exactly one host call.
    const controller = new AbortController();
    let captainCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callCaptain: async () => {
        captainCalls += 1;
        return { status: 'ok' };
      },
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        traces.push(trace);
        if (
          trace.type === 'captain.call.started' &&
          trace.callId === 'captain-2'
        ) {
          controller.abort(new Error('stop inside the started emission'));
        }
      },
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput({
      text: 'release timing',
      signal: controller.signal,
    });

    expect(captainCalls).toBe(1);
    expect(result.outcome).toBe('aborted');
    const corrective = traces.filter(({ callId }) => callId === 'captain-2');
    expect(corrective.map(({ type }) => type)).toEqual([
      'captain.call.started',
      'captain.call.finished',
    ]);
    expect(corrective[1].payload).toMatchObject({ status: 'aborted' });
    await runtime.dispose();
  });
});

describe('empty ok player result corrective re-ask (DR-028 / PBRT-51)', () => {
  it.each(EMPTY_FINAL_TEXT_VARIANTS)(
    'recovers a %s finalText with the resume selection the first result left',
    async (_label, emptyText) => {
      const playerCalls: Array<{ prompt: string; resume: string | false }> = [];
      const { ports, telemetry } = makeRecordingPorts({
        callPlayer: async (_playerId, prompt, _signal, options) => {
          playerCalls.push({ prompt, resume: options.resume });
          if (playerCalls.length === 1) {
            return {
              status: 'ok',
              ...(emptyText === undefined ? {} : { finalText: emptyText }),
              resumeToken: 'tok-1',
            };
          }
          return { status: 'ok', finalText: 'All done, boss.' };
        },
        callJudge: async () => '{"guard":"implemented","summary":"shipped"}',
      });
      const runtime = createWorkflowRuntime({});
      await runtime.init(makeSession(ports));
      const result = await runtime.handleBossInput(turn('build the widget'));

      expect(result.outcome).toBe('terminal');
      expect(playerCalls).toHaveLength(2);
      // call-continuation-6/10: the fixed request under the Captain's mark,
      // on the player session the first result left (PBRT-38 token
      // adoption): the role block and the run's Boss exchanges (none here),
      // without the step's prompt again.
      expect(playerCalls[1].prompt).toBe(
        `Role: coder\n${PLAYER_FINISH_INSTRUCTION}\n\n` +
          `${CAPTAIN_FOLLOW_UP_MARK}\n${PLAYER_GO_ON_REQUEST}`,
      );
      expect(PLAYER_GO_ON_REQUEST).toBe(
        'Go on with the step and reply with its result.',
      );
      expect(playerCalls[0].resume).toBe(false);
      expect(playerCalls[1].resume).toBe('tok-1');
      const playerTraces = telemetry
        .map(({ payload }) => payload as { type?: string; callId?: string })
        .filter(
          (event) =>
            event.type === 'player.call.started' ||
            event.type === 'player.call.finished',
        );
      // Each call traces as its own started/finished pair.
      expect(
        playerTraces.map(({ type, callId }) => ({ type, callId })),
      ).toEqual([
        { type: 'player.call.started', callId: 'player-1' },
        { type: 'player.call.finished', callId: 'player-1' },
        { type: 'player.call.started', callId: 'player-2' },
        { type: 'player.call.finished', callId: 'player-2' },
      ]);
      await runtime.dispose();
    },
  );

  it('starts the corrective call fresh when the first result cleared the token', async () => {
    const resumes: Array<string | false> = [];
    const prompts: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt, _signal, options) => {
        resumes.push(options.resume);
        prompts.push(prompt);
        return resumes.length === 1
          ? { status: 'ok', finalText: '' }
          : { status: 'ok', finalText: 'All done, boss.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"shipped"}',
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('build the widget'));

    expect(result.outcome).toBe('terminal');
    expect(resumes).toEqual([false, false]);
    // call-continuation-10: on a new session the step's prompt comes again,
    // then what the call already did — an exchange that changed nothing —
    // then the request under the Captain's mark.
    expect(prompts[1]).toBe(
      `${prompts[0]}\n\n${playerReceiptAccount(1, [], false)}\n\n${CAPTAIN_FOLLOW_UP_MARK}\n${PLAYER_GO_ON_REQUEST}`,
    );
    await runtime.dispose();
  });

  it.each(EMPTY_FINAL_TEXT_VARIANTS)(
    'resolves the failed outcome after a second %s finalText',
    async (_label, emptyText) => {
      let playerCalls = 0;
      const { ports } = makeRecordingPorts({
        callPlayer: async () => {
          playerCalls += 1;
          return emptyText === undefined
            ? { status: 'ok' }
            : { status: 'ok', finalText: emptyText };
        },
      });
      const runtime = createWorkflowRuntime({});
      await runtime.init(makeSession(ports));
      const result = await runtime.handleBossInput(turn('build the widget'));

      expect(playerCalls).toBe(2);
      expect(result.outcome).toBe('failed');
      expect(result.state.stateId).toBe('failed');
      expect('error' in result ? result.error : undefined).toMatchObject({
        message: expect.stringMatching(/no finalText/) as unknown as string,
        // call-continuation-7: a second empty reply stops the call.
        cause: { code: 'no-outcome', evidence: { reply: 'empty' } },
      });
      await runtime.dispose();
    },
  );

  it.each([
    ['aborted', { status: 'aborted' as const }],
    ['error', { status: 'error' as const, error: 'player crashed' }],
  ])('makes no second call after a first %s result', async (_label, first) => {
    let playerCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return first;
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('build the widget'));

    expect(playerCalls).toBe(1);
    expect(result.outcome).toBe('failed');
    expect(result.state.stateId).toBe('failed');
    await runtime.dispose();
  });

  it('skips the corrective re-ask when the boundary abort lands on the empty first result', async () => {
    // Aborts are never retried (DR-028 via DR-025's transport exclusion):
    // an abort fired from the first call's own finish sink must end the
    // turn as abort settlement after exactly one host call, matching the
    // direct-Captain boundary's queue-start signal check.
    const controller = new AbortController();
    let playerCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return { status: 'ok', finalText: '' };
      },
      emitTelemetry: async (event) => {
        const trace = event.payload as { type?: string };
        if (
          event.topic === 'playbook.trace' &&
          trace.type === 'player.call.finished'
        ) {
          controller.abort(new Error('stop before the re-ask'));
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput({
      text: 'build the widget',
      signal: controller.signal,
    });

    expect(playerCalls).toBe(1);
    expect(result.outcome).toBe('aborted');
    await runtime.dispose();
  });

  it('makes no second host call when abort lands during the corrective started emission', async () => {
    // The pre-corrective signal check cannot see an abort that fires while
    // the corrective call's own `player.call.started` emission drains. The
    // boundary must settle that window as an ordinary abort — the pair
    // finished `aborted` after exactly one host call.
    const controller = new AbortController();
    let playerCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return { status: 'ok', finalText: '' };
      },
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        traces.push(trace);
        if (
          trace.type === 'player.call.started' &&
          trace.callId === 'player-2'
        ) {
          controller.abort(new Error('stop inside the started emission'));
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput({
      text: 'build the widget',
      signal: controller.signal,
    });

    expect(playerCalls).toBe(1);
    expect(result.outcome).toBe('aborted');
    const corrective = traces.filter(({ callId }) => callId === 'player-2');
    expect(corrective.map(({ type }) => type)).toEqual([
      'player.call.started',
      'player.call.finished',
    ]);
    expect(corrective[1].payload).toMatchObject({ status: 'aborted' });
    await runtime.dispose();
  });

  it('finishes the player pair when the started sink records then rejects', async () => {
    // slc/link.md §Playbook trace: a recorded-then-rejected started sink
    // leaves no unpaired start — one best-effort error finish preserves the
    // call id and prompt, no host call begins, and the method rejects with
    // the original sink error, the same canonical handling the judge,
    // Captain, and apply boundaries already implement.
    let playerCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const sinkFailure = new Error('started sink offline');
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return { status: 'ok', finalText: 'done' };
      },
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        traces.push(trace);
        if (trace.type === 'player.call.started') throw sinkFailure;
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput(turn('build the widget')),
    ).rejects.toBe(sinkFailure);
    expect(playerCalls).toBe(0);
    const pair = traces.filter(({ callId }) => callId === 'player-1');
    expect(pair.map(({ type }) => type)).toEqual([
      'player.call.started',
      'player.call.finished',
    ]);
    expect(pair[1].payload).toMatchObject({
      status: 'error',
      error: { message: 'started sink offline' },
      prompt: 'Role: coder\n' + PLAYER_FINISH_INSTRUCTION + '\n\nImplement this task: build the widget',
      roleId: 'coder',
    });
    await runtime.dispose();
  });
});

describe('host-owned player continuation (DR-032)', () => {
  it('selects and advances the shared token before the matching traces', async () => {
    const tokens = new Map<string, string>([['coder', 'parent-token']]);
    const operations: string[] = [];
    const store: PlayerSessionStore = {
      select(playerId) {
        operations.push(`select:${playerId}:${tokens.get(playerId) ?? 'fresh'}`);
        return tokens.get(playerId) ?? false;
      },
      update(playerId, resumeToken) {
        operations.push(`update:${playerId}:${resumeToken ?? 'clear'}`);
        if (resumeToken === undefined) tokens.delete(playerId);
        else tokens.set(playerId, resumeToken);
      },
      snapshot() {
        operations.push('snapshot');
        return Object.fromEntries(tokens);
      },
      restore(next) {
        operations.push('restore');
        tokens.clear();
        for (const [playerId, token] of Object.entries(next)) {
          tokens.set(playerId, token);
        }
      },
    };
    const resumes: Array<string | false> = [];
    let calls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, _prompt, _signal, options) => {
        calls += 1;
        resumes.push(options.resume);
        return calls === 1
          ? { status: 'ok', finalText: '', resumeToken: 'child-token' }
          : {
              status: 'ok',
              finalText: 'All done, boss.',
              resumeToken: 'final-token',
            };
      },
      callJudge: async () => '{"guard":"implemented","summary":"shipped"}',
      emitTelemetry: async (event) => {
        if (
          event.topic === 'playbook.trace' &&
          (event.payload as PlaybookTraceEvent).type === 'player.call.started'
        ) {
          operations.push(
            `started:${String(
              ((event.payload as PlaybookTraceEvent).payload as { resume?: unknown })
                .resume,
            )}`,
          );
        }
        if (
          event.topic === 'playbook.trace' &&
          (event.payload as PlaybookTraceEvent).type === 'player.call.finished'
        ) {
          operations.push(`finished:${tokens.get('coder') ?? 'clear'}`);
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports, store));

    const result = await runtime.handleBossInput(turn('build the widget'));

    expect(result.outcome).toBe('terminal');
    expect(resumes).toEqual(['parent-token', 'child-token']);
    expect(operations).toEqual([
      'select:coder:parent-token',
      'started:parent-token',
      'update:coder:child-token',
      'finished:child-token',
      'select:coder:child-token',
      'started:child-token',
      'update:coder:final-token',
      'finished:final-token',
    ]);
    await runtime.dispose();
    expect(tokens.get('coder')).toBe('final-token');
  });

  it('exports and restores through the supplied store', async () => {
    const firstTokens = new Map<string, string>();
    const firstStore: PlayerSessionStore = {
      select: (playerId) => firstTokens.get(playerId) ?? false,
      update(playerId, resumeToken) {
        if (resumeToken === undefined) firstTokens.delete(playerId);
        else firstTokens.set(playerId, resumeToken);
      },
      snapshot: () => Object.fromEntries(firstTokens),
      restore(next) {
        firstTokens.clear();
        for (const [playerId, token] of Object.entries(next)) {
          firstTokens.set(playerId, token);
        }
      },
    };
    let calls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        calls += 1;
        return {
          status: 'ok',
          finalText: 'Which database should I use?',
          resumeToken: 'parked-token',
        };
      },
      callJudge: async () =>
        '{"guard":"needsBossReply"}',
    });
    const first = createWorkflowRuntime({});
    const firstSession = makeSession(ports, firstStore);
    await first.init(firstSession);
    const parked = await first.handleBossInput(turn('build storage'));
    expect(parked.state.stateId).toBe('awaitBossReply');
    const snapshot = first.exportSnapshot!();
    expect(snapshot?.roleResumeTokens).toEqual({ coder: 'parked-token' });
    await first.dispose();
    expect(firstTokens.get('coder')).toBe('parked-token');

    const restoredTokens = new Map<string, string>();
    const restoreCalls: Readonly<Record<string, string>>[] = [];
    const restoredStore: PlayerSessionStore = {
      select: (playerId) => restoredTokens.get(playerId) ?? false,
      update(playerId, resumeToken) {
        if (resumeToken === undefined) restoredTokens.delete(playerId);
        else restoredTokens.set(playerId, resumeToken);
      },
      snapshot: () => Object.fromEntries(restoredTokens),
      restore(next) {
        restoreCalls.push(next);
        restoredTokens.clear();
        for (const [playerId, token] of Object.entries(next)) {
          restoredTokens.set(playerId, token);
        }
      },
    };
    const second = createWorkflowRuntime({}, snapshot.effectLedger);
    await second.restore!(makeSession(ports, restoredStore), snapshot!);

    expect(restoreCalls).toEqual([{ coder: 'parked-token' }]);
    expect(restoredTokens.get('coder')).toBe('parked-token');
    await second.dispose();
  });

  it('rejects a store selection failure before tracing a call, its reserved call id never issued again', async () => {
    const storeError = new Error('continuation selection unavailable');
    const tokens = new Map<string, string>([['coder', 'prior-token']]);
    let selections = 0;
    const store: PlayerSessionStore = {
      select(playerId) {
        selections += 1;
        if (selections === 1) throw storeError;
        return tokens.get(playerId) ?? false;
      },
      update(playerId, resumeToken) {
        if (resumeToken === undefined) tokens.delete(playerId);
        else tokens.set(playerId, resumeToken);
      },
      snapshot: () => Object.fromEntries(tokens),
      restore(next) {
        tokens.clear();
        for (const [playerId, token] of Object.entries(next)) {
          tokens.set(playerId, token);
        }
      },
    };
    const resumes: Array<string | false> = [];
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, _prompt, _signal, options) => {
        resumes.push(options.resume);
        return {
          status: 'ok',
          finalText: 'Recovered.',
          resumeToken: 'next-token',
        };
      },
      callJudge: async (prompt) =>
        prompt.includes('Classify the following Boss message')
          ? '{"type":"START"}'
          : '{"guard":"implemented","summary":"recovered"}',
      emitTelemetry: async (event) => {
        if (event.topic === 'playbook.trace') {
          traces.push(event.payload as PlaybookTraceEvent);
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports, store));

    await expect(runtime.handleBossInput(turn('first try'))).rejects.toBe(
      storeError,
    );
    expect(resumes).toEqual([]);
    expect(tokens.get('coder')).toBe('prior-token');
    expect(
      traces.filter(({ type }) => type.startsWith('player.call.')),
    ).toEqual([]);

    const recovered = await runtime.handleBossInput(turn('try again'));
    expect(recovered.outcome).toBe('terminal');
    expect(resumes).toEqual(['prior-token']);
    // call-continuation-16: the refused exchange's id stays reserved.
    expect(
      traces.find(({ type }) => type === 'player.call.started')?.callId,
    ).toBe('player-2');
    await runtime.dispose();
  });

  it('rolls a shared store back when runtime restore does not bind', async () => {
    const sourceTokens = new Map<string, string>();
    const sourceStore: PlayerSessionStore = {
      select: (playerId) => sourceTokens.get(playerId) ?? false,
      update(playerId, resumeToken) {
        if (resumeToken === undefined) sourceTokens.delete(playerId);
        else sourceTokens.set(playerId, resumeToken);
      },
      snapshot: () => Object.fromEntries(sourceTokens),
      restore(next) {
        sourceTokens.clear();
        for (const [playerId, token] of Object.entries(next)) {
          sourceTokens.set(playerId, token);
        }
      },
    };
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({
        status: 'ok',
        finalText: 'Which database should I use?',
        resumeToken: 'snapshot-token',
      }),
      callJudge: async () =>
        '{"guard":"needsBossReply"}',
    });
    const source = createWorkflowRuntime({});
    await source.init(makeSession(ports, sourceStore));
    await source.handleBossInput(turn('build storage'));
    const snapshot = source.exportSnapshot!()!;
    await source.dispose();

    const restoredTokens = new Map<string, string>([
      ['coder', 'original-token'],
    ]);
    const restoreStore: PlayerSessionStore = {
      select: (playerId) => restoredTokens.get(playerId) ?? false,
      update(playerId, resumeToken) {
        if (resumeToken === undefined) restoredTokens.delete(playerId);
        else restoredTokens.set(playerId, resumeToken);
      },
      snapshot: () => Object.fromEntries(restoredTokens),
      restore(next) {
        restoredTokens.clear();
        for (const [playerId, token] of Object.entries(next)) {
          restoredTokens.set(playerId, token);
        }
      },
    };
    const brokenSnapshot = {
      ...snapshot,
      machine: { ...snapshot.machine, status: 'done' },
    };
    const restored = createWorkflowRuntime({}, snapshot.effectLedger);

    await expect(
      restored.restore!(makeSession(ports, restoreStore), brokenSnapshot),
    ).rejects.toBeDefined();
    expect(Object.fromEntries(restoredTokens)).toEqual({
      coder: 'original-token',
    });
    await restored.dispose();
  });

  it('pairs a continuation-store update failure and never interprets the result', async () => {
    const traces: PlaybookTraceEvent[] = [];
    const storeError = new Error('continuation store unavailable');
    const store: PlayerSessionStore = {
      select: () => false,
      update: () => {
        throw storeError;
      },
      snapshot: () => ({}),
      restore: () => undefined,
    };
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({
        status: 'ok',
        finalText: 'Implemented.',
        resumeToken: 'new-token',
      }),
      callJudge: async () => {
        throw new Error('judge must not run');
      },
      emitTelemetry: async (event) => {
        if (event.topic === 'playbook.trace') {
          traces.push(event.payload as PlaybookTraceEvent);
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports, store));

    await expect(
      runtime.handleBossInput(turn('build the widget')),
    ).rejects.toBe(storeError);
    expect(
      traces
        .filter(({ callId }) => callId === 'player-1')
        .map(({ type }) => type),
    ).toEqual(['player.call.started', 'player.call.finished']);
    expect(
      traces.find(
        ({ callId, type }) =>
          callId === 'player-1' && type === 'player.call.finished',
      )?.payload,
    ).toMatchObject({
      status: 'error',
      error: { message: 'continuation store unavailable' },
    });
    await runtime.dispose();
  });
});

// Synthetic nested-playbook workflow: ready → call (playbook) → done.
const nestedMachine = createMachine({
  id: 'nest',
  context: () => ({
    request: undefined as string | undefined,
    childOutput: undefined as unknown,
    lastError: undefined as unknown,
  }),
  initial: 'ready',
  states: {
    ready: {
      meta: meta('ready'),
      tags: ['playbook.parked'],
      on: {
        GO: {
          target: 'call',
          actions: assign({
            request: ({ event }) => (event as { request: string }).request,
          }),
        },
      },
    },
    call: {
      meta: meta('call'),
      tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }) => ({
          stateId: 'call',
          playbookId: 'child',
          text: context.request ?? '',
        }),
        onDone: {
          target: 'done',
          actions: assign({ childOutput: ({ event }) => event.output }),
        },
        onError: {
          target: 'failed',
          actions: assign({ lastError: ({ event }) => event.error }),
        },
      },
    },
    failed: {
      meta: meta('failed'),
      tags: ['playbook.parked'],
      on: { GO: 'call' },
    },
    done: { meta: meta('done'), type: 'final' },
  },
  output: ({ context }) => ({ childOutput: context.childOutput ?? null }),
});

const createNestedRuntimeFactory = createXStatePlaybookRuntime(nestedMachine, {
  compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  roleStates: {},
  machineInput: () => ({}),
  entryEvent: { type: 'GO', textField: 'request' },
  outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
});
const createNestedRuntime = (options: Record<string, never>) =>
  createNestedRuntimeFactory(
    governedRuntimeConstruction(options, 'factory-test'),
  );

describe('nested playbook actor over the shared factory', () => {
  it('suspends on a child call and resumes to terminal through resumePlaybookCall', async () => {
    const { ports, telemetry } = makeRecordingPorts({
      callPlaybook: async (request) => {
        expect(request).toMatchObject({ playbookId: 'child', text: 'do it' });
        return { state: 'suspended', childSessionId: 'child-session-1' };
      },
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));

    const suspended = await runtime.handleBossInput(turn('do it'));
    expect(suspended.outcome).toBe('suspended');
    const pendingCall =
      'pendingCall' in suspended ? suspended.pendingCall : undefined;
    expect(pendingCall).toMatchObject({
      playbookId: 'child',
      childSessionId: 'child-session-1',
    });

    const resumed = await runtime.resumePlaybookCall({
      callId: pendingCall!.callId,
      result: {
        status: 'ok',
        playbookId: 'child',
        childSessionId: 'child-session-1',
        output: { note: 'child finished' },
      },
      signal: new AbortController().signal,
    });
    expect(resumed.outcome).toBe('terminal');
    expect(
      'stateDescription' in resumed ? resumed.stateDescription : undefined,
    ).toBe('done state');
    expect('output' in resumed ? resumed.output : undefined).toEqual({
      childOutput: { note: 'child finished' },
    });

    const callTraces = telemetry
      .map(({ payload }) => payload as { type?: string })
      .filter(
        (event) =>
          event.type === 'playbook.call.started' ||
          event.type === 'playbook.call.finished',
      );
    expect(callTraces).toHaveLength(2);
    await runtime.dispose();
  });

  it('refuses a pre-aborted resume, preserving the pending call for a later delivery', async () => {
    // DR-036 decision 5 / slc/link.md §Nested playbook bridge: a resume
    // whose signal is already aborted delivers nothing — no finish, no
    // deferred settlement, the pending call intact — and a later resume
    // with a fresh signal still delivers to terminal.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the resume');
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'child-session-1',
      }),
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        traces.push(event.payload as PlaybookTraceEvent);
      },
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const suspended = await runtime.handleBossInput(turn('do it'));
    expect(suspended.outcome).toBe('suspended');
    const pendingCall =
      'pendingCall' in suspended ? suspended.pendingCall : undefined;
    const childResult = {
      status: 'ok' as const,
      playbookId: 'child',
      childSessionId: 'child-session-1',
      output: { note: 'late child' },
    };
    controller.abort(abortReason);
    const refused = await runtime.resumePlaybookCall({
      callId: pendingCall!.callId,
      result: childResult,
      signal: controller.signal,
    });
    expect(refused.outcome).toBe('aborted');
    // Nothing was delivered: no finish trace, and the machine still
    // advertises the same suspended call.
    expect(
      traces.some(({ type }) => type === 'playbook.call.finished'),
    ).toBe(false);
    // The machine still sits in its suspended call state; the later
    // successful delivery below proves the pending identity survived.
    expect(refused.state.stateId).toBe('call');
    const delivered = await runtime.resumePlaybookCall({
      callId: pendingCall!.callId,
      result: childResult,
      signal: new AbortController().signal,
    });
    expect(delivered.outcome).toBe('terminal');
    expect('output' in delivered ? delivered.output : undefined).toEqual({
      childOutput: { note: 'late child' },
    });
    await runtime.dispose();
  });

  it('settles aborted when the resume finish sink cancels with the exact resume reason', async () => {
    // DR-036 decision 4: a finish-sink rejection identical to the resume
    // boundary's own reason is the cancellation, classified against the
    // resume signal — not the stale invocation signal — so the boundary
    // settles instead of rejecting with a control-plane error.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the resume');
    const finishes: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'child-session-1',
      }),
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        if (trace.type === 'playbook.call.finished') {
          finishes.push(trace);
          if (finishes.length === 1) {
            controller.abort(abortReason);
            throw abortReason;
          }
        }
      },
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const suspended = await runtime.handleBossInput(turn('do it'));
    const pendingCall =
      'pendingCall' in suspended ? suspended.pendingCall : undefined;
    const resumed = await runtime.resumePlaybookCall({
      callId: pendingCall!.callId,
      result: {
        status: 'ok',
        playbookId: 'child',
        childSessionId: 'child-session-1',
        output: { note: 'late child' },
      },
      signal: controller.signal,
    });
    expect(resumed.outcome).toBe('aborted');
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toMatchObject({
      payload: { result: { status: 'ok' } },
    });
    await runtime.dispose();
  });

  it('retains the original invocation reason while a fresh resume settles', async () => {
    const invocation = new AbortController();
    const resume = new AbortController();
    const invocationReason = new Error('original invocation cancelled');
    const finishes: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'child-session-1',
      }),
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        if (trace.type === 'playbook.call.finished') {
          finishes.push(trace);
          if (finishes.length === 1) {
            invocation.abort(invocationReason);
            throw invocationReason;
          }
        }
      },
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const suspended = await runtime.handleBossInput({
      text: 'do it',
      signal: invocation.signal,
    });
    const pendingCall =
      'pendingCall' in suspended ? suspended.pendingCall : undefined;

    // The mutable public boundary now owns B, but the finish rejection is
    // still cancellation evidence from the child invocation's A signal.
    // It settles as an abort instead of poisoning B as a control failure.
    const resumed = await runtime.resumePlaybookCall({
      callId: pendingCall!.callId,
      result: {
        status: 'ok',
        playbookId: 'child',
        childSessionId: 'child-session-1',
        output: { note: 'late child' },
      },
      signal: resume.signal,
    });
    expect(resumed.outcome).toBe('aborted');
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toMatchObject({
      payload: { result: { status: 'ok' } },
    });
    await runtime.dispose();
  });

  it('does not forgive a stored distinct failure under a later resume abort', async () => {
    const deliveryFailure = new Error('pending observer failed');
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'child-session-1',
      }),
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const suspended = await runtime.handleBossInput(turn('do it'));
    const pendingCall =
      'pendingCall' in suspended ? suspended.pendingCall : undefined;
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
        callId: pendingCall!.callId,
        result: {
          status: 'ok',
          playbookId: 'child',
          childSessionId: 'child-session-1',
        },
        signal: later.signal,
      }),
    ).rejects.toBe(deliveryFailure);
    await runtime.dispose();
  });

  it('forgives background transition delivery under its original invocation', async () => {
    const invocation = new AbortController();
    const invocationReason = new Error('suspended invocation cancelled');
    let childStarts = 0;
    let backgroundTransitionSeen = false;
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => {
        childStarts += 1;
        return childStarts === 1
          ? {
              state: 'suspended',
              childSessionId: 'child-session-1',
            }
          : {
              state: 'settled',
              result: {
                status: 'ok',
                playbookId: 'child',
                childSessionId: 'child-session-2',
                output: { clean: true },
              },
            };
      },
      emitTelemetry: async (event) => {
        if (
          event.topic === 'playbook.trace' &&
          (event.payload as PlaybookTraceEvent).type === 'fsm.transition' &&
          invocation.signal.aborted &&
          !backgroundTransitionSeen
        ) {
          backgroundTransitionSeen = true;
          throw invocationReason;
        }
      },
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const suspended = await runtime.handleBossInput({
      text: 'do it',
      signal: invocation.signal,
    });
    expect(suspended.outcome).toBe('suspended');

    // No public boundary is active when A aborts. Its child rejection drives
    // a root transition and a queued telemetry emission; that emission still
    // belongs to A and must not become a stale failure for the next turn.
    invocation.abort(invocationReason);
    await vi.waitFor(() => expect(backgroundTransitionSeen).toBe(true));

    const next = await runtime.handleBossInput(turn('try again'));
    expect(next.outcome).toBe('terminal');
    expect('output' in next ? next.output : undefined).toEqual({
      childOutput: { clean: true },
    });
    expect(childStarts).toBe(2);
    await runtime.dispose();
  });

  it('settles terminal when the resumed machine completes despite a coincident abort', async () => {
    // DR-036 decision 3: terminal completion outranks the abort — the
    // delivered child result drove the machine to done, and hiding that
    // behind `aborted` would let the next turn silently restart it.
    const controller = new AbortController();
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'child-session-1',
      }),
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        if (trace.type === 'playbook.call.finished') {
          controller.abort(new Error('boss cancelled during delivery'));
        }
      },
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const suspended = await runtime.handleBossInput(turn('do it'));
    const pendingCall =
      'pendingCall' in suspended ? suspended.pendingCall : undefined;
    const resumed = await runtime.resumePlaybookCall({
      callId: pendingCall!.callId,
      result: {
        status: 'ok',
        playbookId: 'child',
        childSessionId: 'child-session-1',
        output: { note: 'child finished' },
      },
      signal: controller.signal,
    });
    expect(resumed.outcome).toBe('terminal');
    expect('output' in resumed ? resumed.output : undefined).toEqual({
      childOutput: { note: 'child finished' },
    });
    await runtime.dispose();
  });

  it('finishes the nested pair aborted when the start sink cancels with the exact reason', async () => {
    // DR-036 decision 4 at the nested boundary: a playbook.call.started
    // sink that cancels the turn and rethrows the exact reason is the
    // cancellation — no host child starts, the pair finishes `aborted`,
    // and the turn settles as an abort.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the turn');
    let hostCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => {
        hostCalls += 1;
        return { state: 'suspended', childSessionId: 'child-session-1' };
      },
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        traces.push(trace);
        if (trace.type === 'playbook.call.started') {
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const settled = await runtime.handleBossInput({
      text: 'do it',
      signal: controller.signal,
    });
    expect(settled.outcome).toBe('aborted');
    expect(hostCalls).toBe(0);
    const finish = traces.find(
      ({ type }) => type === 'playbook.call.finished',
    );
    expect(
      (finish?.payload as { result?: { status?: string } } | undefined)
        ?.result?.status,
    ).toBe('aborted');
    await runtime.dispose();
  });

  it('settles aborted when the immediate finish sink cancels with the exact reason', async () => {
    // DR-036 decision 4: the child completed and its recorded `ok` finish
    // stands; the finish-delivery rejection identical to the reason is the
    // cancellation, so the turn settles aborted with no control rejection.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the turn');
    const finishes: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'settled',
        result: {
          status: 'ok',
          playbookId: 'child',
          childSessionId: 'child-session-1',
          output: { note: 'settled at once' },
        },
      }),
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        if (trace.type === 'playbook.call.finished') {
          finishes.push(trace);
          if (finishes.length === 1) {
            controller.abort(abortReason);
            throw abortReason;
          }
        }
      },
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const settled = await runtime.handleBossInput({
      text: 'do it',
      signal: controller.signal,
    });
    expect(settled.outcome).toBe('aborted');
    expect(finishes).toHaveLength(1);
    expect(finishes[0]).toMatchObject({
      payload: { result: { status: 'ok' } },
    });
    await runtime.dispose();
  });

  it('restores a suspended child without replaying its start', async () => {
    let hostStarts = 0;
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlaybook: async (request) => {
        hostStarts += 1;
        expect(request).toMatchObject({ playbookId: 'child', text: 'do it' });
        return { state: 'suspended', childSessionId: 'child-session-1' };
      },
    });
    const session = makeSession(ports);
    const first = createNestedRuntime({});
    await first.init(session);
    const suspended = await first.handleBossInput(turn('do it'));
    expect(suspended.outcome).toBe('suspended');

    const snapshot = first.exportSnapshot?.();
    if (
      snapshot?.schemaVersion !== 4 ||
      snapshot.suspendedCall === undefined
    ) {
      throw new Error('expected a schema-4 suspended-call snapshot');
    }
    expect(snapshot.suspendedCall).toEqual({
      callId: 'playbook-1',
      stateId: 'call',
      playbookId: 'child',
      text: 'do it',
      childSessionId: 'child-session-1',
      turnId: 1,
    });
    expect(snapshot.sequences).toMatchObject({
      turn: 1,
      playbookCall: 1,
    });
    const telemetryBeforeRestore = telemetry.length;
    const statusesBeforeRestore = statuses.length;

    const restored = createNestedRuntime({});
    await restored.restore?.(session, snapshot);
    expect(hostStarts).toBe(1);
    expect(telemetry).toHaveLength(telemetryBeforeRestore);
    expect(statuses).toHaveLength(statusesBeforeRestore);
    expect(
      telemetry
        .map(({ payload }) => payload as PlaybookTraceEvent)
        .filter(({ type }) => type === 'playbook.call.started'),
    ).toHaveLength(1);

    const resumed = await restored.resumePlaybookCall({
      callId: snapshot.suspendedCall.callId,
      result: {
        status: 'ok',
        playbookId: snapshot.suspendedCall.playbookId,
        childSessionId: snapshot.suspendedCall.childSessionId,
        output: { note: 'child finished after restore' },
      },
      signal: new AbortController().signal,
    });
    expect(resumed.outcome).toBe('terminal');
    expect('output' in resumed ? resumed.output : undefined).toEqual({
      childOutput: { note: 'child finished after restore' },
    });
    const callTraces = telemetry
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .filter(
        ({ type }) =>
          type === 'playbook.call.started' ||
          type === 'playbook.call.finished',
      );
    expect(callTraces).toHaveLength(2);
    expect(callTraces[1]).toMatchObject({
      type: 'playbook.call.finished',
      callId: snapshot.suspendedCall.callId,
      turnId: snapshot.suspendedCall.turnId,
      sequence: snapshot.sequences.trace + 1,
    });
    expect(hostStarts).toBe(1);

    await restored.dispose();
    await first.dispose();
  });

  it('adopts a suspended child under fresh lineage without replaying its start', async () => {
    let hostStarts = 0;
    const hostCallIds: string[] = [];
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlaybook: async (request) => {
        hostStarts += 1;
        hostCallIds.push(request.callId);
        expect(request).toMatchObject({ playbookId: 'child' });
        if (hostStarts === 5) {
          return {
            state: 'suspended',
            childSessionId: 'target-child-session-2',
          };
        }
        if (hostStarts <= 3) {
          return {
            state: 'settled',
            result: {
              status: 'error',
              playbookId: 'child',
              childSessionId: `completed-child-session-${hostStarts}`,
              error: {
                name: 'Error',
                message: `source call ${hostStarts} failed before retry`,
              },
            },
          };
        }
        return { state: 'suspended', childSessionId: 'child-session-1' };
      },
    });
    const sourceSession = makeSession(ports);
    const source = createNestedRuntime({});
    await source.init(sourceSession);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const failed = await source.handleBossInput(
        turn(`source failure ${attempt}`),
      );
      expect(failed.state.stateId).toBe('failed');
    }
    const suspended = await source.handleBossInput(turn('do it'));
    expect(suspended.outcome).toBe('suspended');

    const sourceSnapshot = source.exportSnapshot?.();
    if (
      sourceSnapshot?.schemaVersion !== 4 ||
      sourceSnapshot.suspendedCall === undefined
    ) {
      throw new Error('expected a schema-4 suspended-call snapshot');
    }
    expect(sourceSnapshot.suspendedCall).toMatchObject({
      callId: 'playbook-4',
      turnId: 4,
    });
    const telemetryBeforeAdoption = telemetry.length;
    const statusesBeforeAdoption = statuses.length;
    const targetChildSessionId = 'target-child-session-1';
    const targetSession = makeSession(ports);
    const adopted = createNestedRuntime({});

    await expect(
      adopted.adopt?.(
        targetSession,
        sourceSnapshot,
        adoptionFrom(sourceSession),
      ),
    ).rejects.toThrow(
      /must contain exactly sourceGenerationId, sourceSessionId, targetChildSessionId/,
    );
    expect(hostStarts).toBe(4);
    expect(telemetry).toHaveLength(telemetryBeforeAdoption);
    expect(statuses).toHaveLength(statusesBeforeAdoption);

    await expect(
      adopted.adopt?.(
        targetSession,
        sourceSnapshot,
        adoptionFrom(sourceSession, targetSession.sessionId),
      ),
    ).rejects.toThrow(/targetChildSessionId must name a fresh child frame/);
    expect(hostStarts).toBe(4);
    expect(telemetry).toHaveLength(telemetryBeforeAdoption);
    expect(statuses).toHaveLength(statusesBeforeAdoption);

    await adopted.adopt?.(
      targetSession,
      sourceSnapshot,
      adoptionFrom(sourceSession, targetChildSessionId),
    );

    expect(hostStarts).toBe(4);
    expect(statuses).toHaveLength(statusesBeforeAdoption);
    const targetTraces = telemetry
      .slice(telemetryBeforeAdoption)
      .map(({ payload }) => payload as PlaybookTraceEvent);
    expect(targetTraces).toHaveLength(1);
    expect(targetTraces[0]).toMatchObject({
      sessionId: targetSession.sessionId,
      rootSessionId: targetSession.rootSessionId,
      sequence: 1,
      type: 'session.started',
      callId: 'playbook-1',
      payload: {
        state: sourceSnapshot.state,
        stateId: sourceSnapshot.state.stateId,
        adoption: {
          sourceSessionId: sourceSession.sessionId,
          sourceGenerationId: sourceSession.rootSessionId,
          sourceCallId: sourceSnapshot.suspendedCall.callId,
          targetCallId: 'playbook-1',
          sourceChildSessionId: sourceSnapshot.suspendedCall.childSessionId,
          targetChildSessionId,
        },
      },
    });
    const targetSnapshot = adopted.exportSnapshot?.();
    if (targetSnapshot?.suspendedCall === undefined) {
      throw new Error('expected an adopted suspended-call snapshot');
    }
    expect(targetSnapshot.sequences).toEqual({
      trace: 1,
      turn: 0,
      judgeCall: 0,
      playerCall: 0,
      playbookCall: 1,
    });
    expect(targetSnapshot.suspendedCall).toEqual({
      callId: 'playbook-1',
      stateId: sourceSnapshot.suspendedCall.stateId,
      playbookId: sourceSnapshot.suspendedCall.playbookId,
      text: sourceSnapshot.suspendedCall.text,
      childSessionId: targetChildSessionId,
    });

    const resumed = await adopted.resumePlaybookCall({
      callId: targetSnapshot.suspendedCall.callId,
      result: {
        status: 'error',
        playbookId: targetSnapshot.suspendedCall.playbookId,
        childSessionId: targetSnapshot.suspendedCall.childSessionId,
        error: {
          name: 'Error',
          message: 'adopted child failed before the next call',
        },
      },
      signal: new AbortController().signal,
    });
    expect(resumed.state.stateId).toBe('failed');
    const adoptedCallTraces = telemetry
      .slice(telemetryBeforeAdoption)
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .filter(
        ({ type }) =>
          type === 'playbook.call.started' ||
          type === 'playbook.call.finished',
      );
    expect(adoptedCallTraces).toHaveLength(1);
    expect(adoptedCallTraces[0]).toMatchObject({
      sessionId: targetSession.sessionId,
      type: 'playbook.call.finished',
      callId: 'playbook-1',
      sequence: 2,
    });
    expect(adoptedCallTraces[0]).not.toHaveProperty('turnId');
    expect(hostStarts).toBe(4);

    const nextSuspended = await adopted.handleBossInput(
      turn('do it after adoption'),
    );
    expect(nextSuspended.outcome).toBe('suspended');
    const nextPending =
      'pendingCall' in nextSuspended ? nextSuspended.pendingCall : undefined;
    expect(nextPending).toEqual({
      callId: 'playbook-2',
      playbookId: 'child',
      childSessionId: 'target-child-session-2',
    });
    expect(adopted.exportSnapshot?.()?.suspendedCall).toMatchObject({
      callId: 'playbook-2',
      childSessionId: 'target-child-session-2',
      turnId: 1,
    });
    expect(hostStarts).toBe(5);
    expect(hostCallIds).toEqual([
      'playbook-1',
      'playbook-2',
      'playbook-3',
      'playbook-4',
      'playbook-2',
    ]);

    await adopted.dispose();
    await source.dispose();
  });

  it.each([
    { mode: 'restore', mismatch: 'state' },
    { mode: 'adopt', mismatch: 'state' },
    { mode: 'adopt', mismatch: 'descriptor' },
  ] as const)(
    'rolls back a $mode $mismatch mismatch and permits exact retry',
    async ({ mode, mismatch }) => {
      let hostStarts = 0;
      const { ports, telemetry } = makeRecordingPorts({
        callPlaybook: async () => {
          hostStarts += 1;
          return { state: 'suspended', childSessionId: 'child-session-1' };
        },
      });
      const session = makeSession(ports);
      const first = createNestedRuntime({});
      await first.init(session);
      await first.handleBossInput(turn('do it'));
      const snapshot = first.exportSnapshot?.();
      if (
        snapshot?.schemaVersion !== 4 ||
        snapshot.suspendedCall === undefined
      ) {
        throw new Error('expected a schema-4 suspended-call snapshot');
      }
      const mismatched = structuredClone(snapshot);
      if (mismatch === 'state') {
        (mismatched.state as { value: unknown }).value = 'ready';
      } else {
        mismatched.suspendedCall.text = 'different input';
      }

      const restored = createNestedRuntime({});
      const targetSession = mode === 'restore' ? session : makeSession(ports);
      const targetChildSessionId = 'target-child-session-1';
      const rehydrate = (
        candidate: PlaybookRuntimeSnapshot,
        nextSession = targetSession,
        nextChildSessionId = targetChildSessionId,
      ) =>
        mode === 'restore'
          ? restored.restore?.(nextSession, candidate)
          : restored.adopt?.(
              nextSession,
              candidate,
              adoptionFrom(session, nextChildSessionId),
            );
      const rejected = expect(rehydrate(mismatched)).rejects;
      if (mismatch === 'state') {
        await rejected.toThrow(
          `createPlaybookRuntime.${mode}: restored actor state does not match snapshot state`,
        );
      } else {
        await rejected.toThrow(
          'restored playbook call playbook-1 text does not match its persisted input',
        );
      }
      if (mode === 'adopt') {
        expect(
          telemetry
            .map(({ payload }) => payload as PlaybookTraceEvent)
            .filter(({ sessionId }) => sessionId === targetSession.sessionId)
            .map(({ sequence, type }) => ({ sequence, type })),
        ).toEqual([
          { sequence: 1, type: 'session.started' },
          { sequence: 2, type: 'session.disposed' },
        ]);
      }
      expect(hostStarts).toBe(1);
      expect(
        telemetry
          .map(({ payload }) => payload as PlaybookTraceEvent)
          .filter(({ type }) => type === 'playbook.call.started'),
      ).toHaveLength(1);
      expect(
        telemetry
          .map(({ payload }) => payload as PlaybookTraceEvent)
          .filter(({ type }) => type === 'playbook.call.finished'),
      ).toEqual([]);

      // Failed-start cleanup removes the provisional bridge claim and turn
      // ownership, so the same runtime can retry the authoritative snapshot.
      // An adoption whose start boundary was published has already consumed
      // that attempted engagement's identities, so reconstruction allocates a
      // fresh target root and child rather than recycling either UUID.
      const retryTargetSession =
        mode === 'restore' ? session : makeSession(ports);
      const retryTargetChildSessionId = 'target-child-session-2';
      if (mode === 'adopt') {
        expect(retryTargetSession.sessionId).not.toBe(targetSession.sessionId);
        expect(retryTargetChildSessionId).not.toBe(targetChildSessionId);
      }
      await rehydrate(
        snapshot,
        retryTargetSession,
        retryTargetChildSessionId,
      );
      const resumedSnapshot = restored.exportSnapshot?.();
      if (resumedSnapshot?.suspendedCall === undefined) {
        throw new Error('expected a rehydrated suspended-call snapshot');
      }
      if (mode === 'adopt') {
        expect(resumedSnapshot.suspendedCall).toMatchObject({
          callId: 'playbook-1',
          childSessionId: retryTargetChildSessionId,
        });
        expect(
          telemetry
            .map(({ payload }) => payload as PlaybookTraceEvent)
            .filter(
              ({ sessionId }) =>
                sessionId === retryTargetSession.sessionId,
            )
            .map(({ sequence, type }) => ({ sequence, type })),
        ).toEqual([{ sequence: 1, type: 'session.started' }]);
      }
      await restored.resumePlaybookCall({
        callId: resumedSnapshot.suspendedCall.callId,
        result: {
          status: 'ok',
          playbookId: resumedSnapshot.suspendedCall.playbookId,
          childSessionId: resumedSnapshot.suspendedCall.childSessionId,
        },
        signal: new AbortController().signal,
      });
      expect(hostStarts).toBe(1);
      expect(
        telemetry
          .map(({ payload }) => payload as PlaybookTraceEvent)
          .filter(({ type }) => type === 'playbook.call.finished'),
      ).toHaveLength(1);

      await restored.dispose();
      await first.dispose();
    },
  );

  it('arms descriptor-free restores so an opaque invoke cannot reopen a child', async () => {
    let hostStarts = 0;
    const { ports, telemetry } = makeRecordingPorts({
      callPlaybook: async () => {
        hostStarts += 1;
        return { state: 'suspended', childSessionId: 'child-session-1' };
      },
    });
    const session = makeSession(ports);
    const first = createNestedRuntime({});
    await first.init(session);
    await first.handleBossInput(turn('do it'));
    const snapshot = first.exportSnapshot?.();
    if (
      snapshot?.schemaVersion !== 4 ||
      snapshot.suspendedCall === undefined
    ) {
      throw new Error('expected a schema-4 suspended-call snapshot');
    }
    const { suspendedCall: _suspendedCall, ...withoutCall } = snapshot;
    const forgedLegacy = {
      ...withoutCall,
      schemaVersion: 1 as const,
      state: {
        ...snapshot.state,
        tags: ['playbook.parked'],
        quiescent: true,
      },
    };

    const restored = createNestedRuntime({});
    await expect(restored.restore?.(session, forgedLegacy)).rejects.toThrow();
    expect(hostStarts).toBe(1);
    expect(
      telemetry
        .map(({ payload }) => payload as PlaybookTraceEvent)
        .filter(({ type }) => type === 'playbook.call.started'),
    ).toHaveLength(1);
    expect(
      telemetry
        .map(({ payload }) => payload as PlaybookTraceEvent)
        .filter(({ type }) => type === 'playbook.call.finished'),
    ).toEqual([]);

    await restored.dispose();
    await first.dispose();
  });

  it('round-trips the real CODE runtime while it is suspended behind REVIEW', async () => {
    let playerCalls = 0;
    let childStarts = 0;
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return {
          status: 'ok',
          finalText: 'Implemented and verified.',
        };
      },
      callJudge: async () => '{"guard":"directCommit"}',
      callPlaybook: async () => {
        childStarts += 1;
        return {
          state: 'suspended',
          childSessionId: 'review-suspended',
        };
      },
    });
    const session = makeCodeSession(ports);
    const construction = codeRuntimeConstruction([
      'one-descendant-commit',
    ]);
    const first = createCodePlaybookRuntime(construction);
    await first.init(session);
    const suspended = await first.handleBossInput(turn('Fix it.'));
    expect(suspended.outcome).toBe('suspended');
    const snapshot = first.exportSnapshot?.();
    if (
      snapshot?.schemaVersion !== 4 ||
      snapshot.suspendedCall === undefined
    ) {
      throw new Error('expected CODE to export its suspended REVIEW call');
    }

    const restored = createCodePlaybookRuntime(construction);
    await restored.restore?.(session, snapshot);
    const immediate = restored.exportSnapshot?.();
    expect(immediate).toMatchObject({
      schemaVersion: 4,
      state: snapshot.state,
      sequences: snapshot.sequences,
      suspendedCall: snapshot.suspendedCall,
    });
    expect(playerCalls).toBe(1);
    expect(childStarts).toBe(1);
    expect(
      telemetry
        .map(({ payload }) => payload as PlaybookTraceEvent)
        .filter(({ type }) => type === 'session.started'),
    ).toHaveLength(1);
    expect(
      telemetry
        .map(({ payload }) => payload as PlaybookTraceEvent)
        .filter(({ type }) => type === 'playbook.call.started'),
    ).toHaveLength(1);

    const resumed = await restored.resumePlaybookCall({
      callId: snapshot.suspendedCall.callId,
      result: {
        status: 'ok',
        playbookId: 'review',
        childSessionId: snapshot.suspendedCall.childSessionId,
        output: {
          verdict: 'clean',
          reviewerOutput: 'All requested checks passed.',
          evaluatedRevision: '5'.repeat(40),
        },
      },
      signal: new AbortController().signal,
    });
    expect(resumed).toMatchObject({
      outcome: 'terminal', terminal: { kind: 'success', stateId: 'done' },
      output: { status: 'complete', finalEvaluatedRevision: '5'.repeat(40), allReviewsPassed: true },
    });
    const traces = telemetry.map(
      ({ payload }) => payload as PlaybookTraceEvent,
    );
    const finishIndex = traces.findIndex(
      ({ type }) => type === 'playbook.call.finished',
    );
    const parentTransitionIndex = traces.findIndex(
      ({ type }, index) => index > finishIndex && type === 'fsm.transition',
    );
    expect(finishIndex).toBeGreaterThanOrEqual(0);
    expect(parentTransitionIndex).toBeGreaterThan(finishIndex);
    expect(traces[finishIndex]).toMatchObject({
      callId: snapshot.suspendedCall.callId,
      turnId: snapshot.suspendedCall.turnId,
      sequence: snapshot.sequences.trace + 1,
    });
    expect(playerCalls).toBe(1);
    expect(childStarts).toBe(1);

    await restored.dispose();
    await first.dispose();
  });

  it('settles an immediately resolved child call without suspension', async () => {
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'settled',
        result: {
          status: 'ok',
          playbookId: 'child',
          childSessionId: 'child-session-2',
          output: { note: 'fast child' },
        },
      }),
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('do it fast'));
    expect(result.outcome).toBe('terminal');
    expect('output' in result ? result.output : undefined).toEqual({
      childOutput: { note: 'fast child' },
    });
    // DR-048: this fixture declares no terminal kind, so its own completion
    // publishes no terminal record and an `ok` child result carrying none
    // still resolves the actor.
    expect('terminal' in result ? result.terminal : undefined).toBeUndefined();
    await runtime.dispose();
  });
});

// DR-048 fixture: one machine that both declares a success final and a
// failure final and routes a nested call's outcome, so a single drive proves
// the runtime reads `meta.playbook.terminal` from the artifact and that the
// bridge resolves or rejects the caller's actor from that record alone.
const terminalKindMachine = createMachine({
  id: 'kinds',
  context: () => ({
    request: undefined as string | undefined,
    childOutcome: undefined as unknown,
  }),
  initial: 'ready',
  states: {
    ready: {
      meta: meta('ready'),
      tags: ['playbook.parked'],
      on: {
        GO: {
          target: 'call',
          actions: assign({
            request: ({ event }) => (event as { request: string }).request,
          }),
        },
      },
    },
    call: {
      meta: meta('call'),
      tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }) => ({
          stateId: 'call',
          playbookId: 'child',
          text: context.request ?? '',
        }),
        onDone: {
          target: 'succeeded',
          actions: assign({
            childOutcome: ({ event }) => ({
              path: 'onDone',
              output: event.output ?? null,
            }),
          }),
        },
        onError: {
          target: 'reportedFailure',
          actions: assign({
            childOutcome: ({ event }) => ({
              path: 'onError',
              result:
                (event.error as { result?: unknown } | undefined)?.result ??
                null,
            }),
          }),
        },
      },
    },
    succeeded: {
      meta: {
        playbook: {
          stateId: 'succeeded',
          description: 'succeeded state',
          terminal: 'success',
        },
      },
      type: 'final',
    },
    reportedFailure: {
      meta: {
        playbook: {
          stateId: 'reportedFailure',
          description: 'reportedFailure state',
          terminal: 'failure',
        },
      },
      type: 'final',
    },
  },
  output: ({ context }) => context.childOutcome ?? null,
});

const createTerminalKindRuntimeFactory = createXStatePlaybookRuntime(
  terminalKindMachine,
  {
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    roleStates: {},
    machineInput: () => ({}),
    entryEvent: { type: 'GO', textField: 'request' },
    outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
  },
);
const createTerminalKindRuntime = () =>
  createTerminalKindRuntimeFactory(
    governedRuntimeConstruction({}, 'factory-test'),
  );

describe('typed terminal outcomes over the shared factory (DR-048)', () => {
  const successChildResult = {
    status: 'ok' as const,
    playbookId: 'child',
    childSessionId: 'child-session-success',
    output: { note: 'child succeeded' },
    terminal: {
      stateId: 'childDone',
      kind: 'success' as const,
      description: 'child done state',
    },
  };
  const failureChildResult = {
    status: 'ok' as const,
    playbookId: 'child',
    childSessionId: 'child-session-failure',
    output: { note: 'child reported a failure' },
    terminal: {
      stateId: 'childReportedFailure',
      kind: 'failure' as const,
      description: 'child reported-failure state',
    },
  };

  it('resolves the caller on a success terminal and publishes its own kind', async () => {
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'settled',
        result: successChildResult,
      }),
    });
    const runtime = createTerminalKindRuntime();
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('ship it'));
    expect(result.outcome).toBe('terminal');
    expect('output' in result ? result.output : undefined).toEqual({
      path: 'onDone',
      output: { note: 'child succeeded' },
    });
    expect('terminal' in result ? result.terminal : undefined).toEqual({
      stateId: 'succeeded',
      kind: 'success',
      description: 'succeeded state',
    });
    await runtime.dispose();
  });

  it('rejects the caller on a failure terminal with that exact public result', async () => {
    const { ports, telemetry } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'settled',
        result: failureChildResult,
      }),
    });
    const runtime = createTerminalKindRuntime();
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('ship it'));
    expect(result.outcome).toBe('terminal');
    // The caller took `onError` and received the child's own public result,
    // status and terminal record intact, so an authored abort, an authored
    // error, and a completed failure terminal stay distinguishable.
    expect('output' in result ? result.output : undefined).toEqual({
      path: 'onError',
      result: failureChildResult,
    });
    expect('terminal' in result ? result.terminal : undefined).toEqual({
      stateId: 'reportedFailure',
      kind: 'failure',
      description: 'reportedFailure state',
    });
    // The call is a completed child, not an aborted or errored one: its
    // finish trace keeps `status: 'ok'` and carries the terminal record.
    const finished = telemetry
      .map(({ payload }) => payload as { type?: string; payload?: unknown })
      .find(({ type }) => type === 'playbook.call.finished');
    expect(
      (finished?.payload as { result?: unknown } | undefined)?.result,
    ).toEqual(failureChildResult);
    await runtime.dispose();
  });

  it('rejects a resumed suspended call that returns a failure terminal', async () => {
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'child-session-failure',
      }),
    });
    const runtime = createTerminalKindRuntime();
    await runtime.init(makeSession(ports));
    const suspended = await runtime.handleBossInput(turn('ship it'));
    expect(suspended.outcome).toBe('suspended');
    const pendingCall =
      'pendingCall' in suspended ? suspended.pendingCall : undefined;
    const resumed = await runtime.resumePlaybookCall({
      callId: pendingCall!.callId,
      result: failureChildResult,
      signal: new AbortController().signal,
    });
    expect(resumed.outcome).toBe('terminal');
    expect('output' in resumed ? resumed.output : undefined).toEqual({
      path: 'onError',
      result: failureChildResult,
    });
    await runtime.dispose();
  });

  it('resolves a child that declares no terminal kind', async () => {
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'settled',
        result: {
          status: 'ok',
          playbookId: 'child',
          childSessionId: 'child-session-legacy',
          output: { note: 'legacy child' },
        },
      }),
    });
    const runtime = createTerminalKindRuntime();
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('ship it'));
    expect('output' in result ? result.output : undefined).toEqual({
      path: 'onDone',
      output: { note: 'legacy child' },
    });
    await runtime.dispose();
  });

  it('refuses a malformed terminal record as a control-plane error', async () => {
    const { ports } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'settled',
        result: {
          ...successChildResult,
          terminal: { stateId: 'childDone', kind: 'approved' },
        },
      }),
    });
    const runtime = createTerminalKindRuntime();
    await runtime.init(makeSession(ports));
    await expect(runtime.handleBossInput(turn('ship it'))).rejects.toThrow(
      /terminal kind must be/,
    );
    await runtime.dispose();
  });

  it('refuses an artifact whose terminal declaration is not a kind', () => {
    const malformed = createMachine({
      id: 'malformed',
      initial: 'ready',
      states: {
        ready: { meta: meta('ready'), tags: ['playbook.parked'], on: {} },
        done: {
          meta: {
            playbook: {
              stateId: 'done',
              description: 'done state',
              terminal: 'approved',
            },
          },
          type: 'final',
        },
      },
    });
    expect(() =>
      createXStatePlaybookRuntime(malformed, {
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        roleStates: {},
        machineInput: () => ({}),
        entryEvent: { type: 'GO', textField: 'request' },
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      })(governedRuntimeConstruction({}, 'factory-test')),
    ).toThrow(/meta\.playbook\.terminal/);
  });

  it('refuses a terminal declaration on a state that is not final', () => {
    const malformed = createMachine({
      id: 'malformed',
      initial: 'ready',
      states: {
        ready: {
          meta: {
            playbook: {
              stateId: 'ready',
              description: 'ready state',
              terminal: 'success',
            },
          },
          tags: ['playbook.parked'],
          on: {},
        },
        done: { meta: meta('done'), type: 'final' },
      },
    });
    expect(() =>
      createXStatePlaybookRuntime(malformed, {
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        roleStates: {},
        machineInput: () => ({}),
        entryEvent: { type: 'GO', textField: 'request' },
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      })(governedRuntimeConstruction({}, 'factory-test')),
    ).toThrow(/is not a final state/);
  });
});

describe('parked-session snapshot over the shared factory', () => {
  it('fences an unsafe retained ledger across export, restore, and readoption until reconstruction proves unchanged', async () => {
    const callJudge = vi.fn(async () => '{}');
    const callPlaybook = vi.fn<PlaybookPorts['callPlaybook']>(async () => ({
      state: 'suspended',
      childSessionId: 'unexpected-child',
    }));
    const recording = makeRecordingPorts({ callJudge, callPlaybook });
    const sourceSession = retainedSession('3', recording.ports);
    let currentLedger = retainedLedger();
    const source = retainedRuntime(() => currentLedger);
    await source.init(sourceSession);
    const retained = source.exportSnapshot?.();
    if (retained === undefined) throw new Error('expected retained snapshot');
    await source.dispose();

    currentLedger = retainedLedger(retainedBoundary());
    const targetSession = retainedSession('4', recording.ports);
    const target = retainedRuntime(() => currentLedger);
    await target.adopt?.(
      targetSession,
      retained,
      adoptionFrom(sourceSession),
    );

    const fenced = target.exportSnapshot?.();
    expect(fenced).toMatchObject({
      effectLedger: currentLedger,
      retainedEffectSourceSessionId: sourceSession.sessionId,
      retainedEffectReconciliation: {
        sourceSessionId: sourceSession.sessionId,
        checkpoint: retained.effectLedger,
      },
    });
    expect(target.describe?.()).toMatchObject({
      pendingQuestions: [],
      actions: [
        { id: 'reconcile:unresolved-effect' },
        { id: 'abandon:unresolved-effect' },
      ],
    });
    expect(target.describe?.()).not.toHaveProperty('stateDescription');
    expect(target.unresolvedEffectEnvelopes?.()).toEqual([
      {
        kind: 'boundary',
        boundaryId: currentLedger.boundaries[0]!.boundaryId,
      },
    ]);
    await expect(target.handleBossInput(turn('must stay parked'))).resolves
      .toMatchObject({ outcome: 'no-action', state: { stateId: 'ready' } });
    await expect(
      target.apply?.({
        actionId: 'jump:done',
        key: 'fenced-action',
        signal: sigOf(),
      }),
    ).resolves.toMatchObject({ disposition: 'rejected' });
    await expect(
      target.resumePlaybookCall({
        callId: 'foreign-call',
        result: {
          status: 'ok',
          playbookId: 'child',
          childSessionId: 'child-session',
        },
        signal: sigOf(),
      }),
    ).resolves.toMatchObject({ outcome: 'no-action' });
    expect(callJudge).not.toHaveBeenCalled();
    expect(callPlaybook).not.toHaveBeenCalled();

    const fencedAgain = target.exportSnapshot?.();
    if (fencedAgain === undefined) throw new Error('expected fenced snapshot');
    await target.dispose();
    const restored = retainedRuntime(() => currentLedger);
    await restored.restore?.(targetSession, fencedAgain);
    expect(restored.describe?.()).not.toHaveProperty('stateDescription');
    const restoredSnapshot = restored.exportSnapshot?.();
    if (restoredSnapshot === undefined) {
      throw new Error('expected restored fenced snapshot');
    }
    await restored.dispose();

    const readopted = retainedRuntime(() => currentLedger);
    const readoptedSession = retainedSession('5', recording.ports);
    await readopted.adopt?.(
      readoptedSession,
      restoredSnapshot,
      adoptionFrom(targetSession),
    );
    expect(readopted.exportSnapshot?.()).toMatchObject({
      retainedEffectSourceSessionId: sourceSession.sessionId,
      retainedEffectReconciliation: {
        sourceSessionId: sourceSession.sessionId,
        checkpoint: retained.effectLedger,
      },
    });

    const earlierBoundary = retainedBoundary();
    const laterBoundary = {
      ...retainedBoundary('unchanged'),
      sequence: 2,
      boundaryId: '10000000-0000-4000-8000-000000000006',
      callId: 'player-2',
    };
    currentLedger = {
      schemaVersion: 1,
      revision: 2,
      boundaries: [earlierBoundary, laterBoundary],
      logicalOperations: [],
    };
    expect(readopted.describe?.()).not.toHaveProperty('stateDescription');
    expect(readopted.exportSnapshot?.()).toHaveProperty(
      'retainedEffectReconciliation',
    );

    currentLedger = {
      ...currentLedger,
      revision: 3,
      boundaries: [
        {
          ...earlierBoundary,
          after: RETAINED_OBSERVATION,
          physicalReceipt: {
            classification: 'unchanged',
            baseline: RETAINED_OBSERVATION,
            after: RETAINED_OBSERVATION,
          },
        },
        laterBoundary,
      ],
    };
    expect(readopted.describe?.()).toMatchObject({
      stateDescription: 'ready state',
      pendingQuestions: [],
    });
    expect(readopted.unresolvedEffectEnvelopes?.()).toEqual([]);
    const reconciled = readopted.exportSnapshot?.();
    expect(reconciled).toMatchObject({
      effectLedger: currentLedger,
      retainedEffectSourceSessionId: sourceSession.sessionId,
    });
    expect(reconciled).not.toHaveProperty('retainedEffectReconciliation');
    await expect(readopted.handleBossInput(turn('continue'))).resolves
      .toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
    await readopted.dispose();
  });

  it('keeps a completed non-unchanged retained suffix fenced', async () => {
    const recording = makeRecordingPorts();
    const sourceSession = retainedSession('30', recording.ports);
    let currentLedger = retainedLedger();
    const source = retainedRuntime(() => currentLedger);
    await source.init(sourceSession);
    const snapshot = source.exportSnapshot?.();
    if (snapshot === undefined) throw new Error('expected retained snapshot');
    await source.dispose();

    currentLedger = retainedLedger(
      retainedBoundary('observation-ambiguous'),
    );
    const adopted = retainedRuntime(() => currentLedger);
    await adopted.adopt?.(
      retainedSession('31', recording.ports),
      snapshot,
      adoptionFrom(sourceSession),
    );

    expect(adopted.describe?.()).not.toHaveProperty('stateDescription');
    expect(adopted.unresolvedEffectEnvelopes?.()).toEqual([
      {
        kind: 'boundary',
        boundaryId: currentLedger.boundaries[0]!.boundaryId,
      },
    ]);
    expect(adopted.exportSnapshot?.()).toMatchObject({
      effectLedger: currentLedger,
      retainedEffectReconciliation: {
        sourceSessionId: sourceSession.sessionId,
        checkpoint: snapshot.effectLedger,
      },
    });
    await adopted.dispose();
  });

  it('rejects an incomplete retained checkpoint before runtime work', async () => {
    const callJudge = vi.fn(async () => '{}');
    const recording = makeRecordingPorts({ callJudge });
    const sourceSession = retainedSession('32', recording.ports);
    let currentLedger = retainedLedger();
    const source = retainedRuntime(() => currentLedger);
    await source.init(sourceSession);
    const snapshot = source.exportSnapshot?.();
    if (snapshot === undefined) throw new Error('expected retained snapshot');
    await source.dispose();

    currentLedger = retainedLedger(retainedBoundary());
    const incompleteSnapshot = {
      ...snapshot,
      effectLedger: currentLedger,
    };
    const adopted = retainedRuntime(() => currentLedger);
    await expect(
      adopted.adopt?.(
        retainedSession('33', recording.ports),
        incompleteSnapshot,
        adoptionFrom(sourceSession),
      ),
    ).rejects.toThrow('checkpoint contains an incomplete physical boundary');
    expect(callJudge).not.toHaveBeenCalled();
    expect(adopted.exportSnapshot?.()).toBeUndefined();
    await adopted.dispose();
  });

  it('admits an all-unchanged suffix and preserves source-owned deferred reconciliation', async () => {
    const recording = makeRecordingPorts();
    const sourceSession = retainedSession('3', recording.ports);
    let currentLedger = retainedLedger();
    const source = retainedRuntime(() => currentLedger);
    await source.init(sourceSession);
    const emptySnapshot = source.exportSnapshot?.();
    if (emptySnapshot === undefined) throw new Error('expected source snapshot');
    const emptySnapshotBytes = JSON.stringify(emptySnapshot);
    await source.dispose();

    currentLedger = retainedLedger(retainedBoundary('unchanged'));
    const postAdoptionBoundaryOwners: string[] = [];
    const safe = retainedRuntime(() => currentLedger, {
      runExclusive: async (options: {
        readonly effectBoundary: { readonly runtimeSessionId: string };
      }) => {
        postAdoptionBoundaryOwners.push(
          options.effectBoundary.runtimeSessionId,
        );
        throw new Error('captured post-adoption boundary lineage');
      },
      runDeferred: async () => {
        throw new Error('runDeferred is not used while capturing lineage');
      },
    });
    await safe.adopt?.(
      retainedSession('6', recording.ports),
      emptySnapshot,
      adoptionFrom(sourceSession),
    );
    expect(JSON.stringify(emptySnapshot)).toBe(emptySnapshotBytes);
    expect(safe.describe?.()).toMatchObject({
      stateDescription: 'ready state',
    });
    expect(safe.exportSnapshot?.()).toMatchObject({
      effectLedger: currentLedger,
      retainedEffectSourceSessionId: sourceSession.sessionId,
    });
    expect(safe.exportSnapshot?.()).not.toHaveProperty(
      'retainedEffectReconciliation',
    );
    await expect(
      safe.handleBossInput(turn('exercise retained lineage')),
    ).rejects.toThrow('captured post-adoption boundary lineage');
    expect(postAdoptionBoundaryOwners).toEqual([sourceSession.sessionId]);
    const postAdoptionBoundaryOwner = postAdoptionBoundaryOwners[0]!;
    await safe.dispose();

    const operationId = '10000000-0000-4000-8000-000000000004';
    const operationBoundary = {
      ...retainedBoundary('unchanged'),
      runtimeSessionId: postAdoptionBoundaryOwner,
      logicalOperationId: operationId,
    };
    const operation = {
      sequence: 1,
      operationId,
      playbookId: 'factory-test',
      runtimeSessionId: postAdoptionBoundaryOwner,
      boundaryIds: [operationBoundary.boundaryId],
      originalBaseline: RETAINED_OBSERVATION,
      checkpoint: RETAINED_OBSERVATION,
      pendingQuestion: {
        questionId: 'question-1',
        asker: { kind: 'role' as const, roleId: 'coder' },
        question: 'Which path?',
        sourceItem: 'TEST-1',
      },
      playerContinuation: { v: 1, playerId: 'coder' },
      checkpointRestorationEligible: true,
    };
    const operationCheckpoint: PlaybookEffectLedger = {
      schemaVersion: 1,
      revision: 2,
      boundaries: [operationBoundary],
      logicalOperations: [operation],
    };
    const incompleteSuffix = {
      ...retainedBoundary(),
      sequence: 2,
      boundaryId: '10000000-0000-4000-8000-000000000005',
      callId: 'player-2',
    };
    currentLedger = {
      schemaVersion: 1,
      revision: 3,
      boundaries: [operationBoundary, incompleteSuffix],
      logicalOperations: [operation],
    };
    const boundSnapshot = {
      ...emptySnapshot,
      effectLedger: operationCheckpoint,
    };
    const boundTargetSession = retainedSession('7', recording.ports);
    const runDeferred = vi.fn(async () => ({
      status: 'checkpoint-mismatch' as const,
      effectLedger: currentLedger,
    }));
    const bound = retainedRuntime(() => currentLedger, {
      runExclusive: async () => {
        throw new Error('runExclusive must remain fenced');
      },
      runDeferred,
    });
    await bound.adopt?.(
      boundTargetSession,
      boundSnapshot,
      adoptionFrom(sourceSession),
    );
    expect(bound.describe?.().actions).toEqual([
      {
        id: 'reconcile:unresolved-effect',
        label: 'Retry unresolved effect reconciliation',
        // DR-063 §3: an eligible checkpoint restoration is work reconciliation
        // can still do, so the control stands `ready` rather than no-op.
        standing: 'ready',
      },
      {
        id: 'abandon:unresolved-effect',
        label: 'Abandon unresolved workflow attempt',
        standing: 'ready',
      },
    ]);
    expect(bound.exportSnapshot?.()).toMatchObject({
      retainedEffectSourceSessionId: sourceSession.sessionId,
      retainedEffectReconciliation: {
        sourceSessionId: sourceSession.sessionId,
        checkpoint: operationCheckpoint,
      },
    });
    const reconciliationReceipt = await bound.apply?.({
      actionId: 'reconcile:unresolved-effect',
      key: 'retained-reconciliation',
      signal: sigOf(),
    });
    expect(reconciliationReceipt).toMatchObject({
      disposition: 'executed',
      run: { outcome: 'no-action' },
    });
    expect(runDeferred).toHaveBeenCalledOnce();
    expect(bound.exportSnapshot?.()).toHaveProperty(
      'retainedEffectReconciliation',
    );

    const completedSuffix = {
      ...incompleteSuffix,
      after: RETAINED_OBSERVATION,
      physicalReceipt: {
        classification: 'unchanged' as const,
        baseline: RETAINED_OBSERVATION,
        after: RETAINED_OBSERVATION,
      },
    };
    currentLedger = {
      schemaVersion: 1,
      revision: 4,
      boundaries: [operationBoundary, completedSuffix],
      logicalOperations: [operation],
    };
    expect(bound.describe?.().actions.map(({ id }) => id)).toEqual([
      'reconcile:unresolved-effect',
      'abandon:unresolved-effect',
    ]);
    const boundExport = bound.exportSnapshot?.();
    expect(boundExport).toMatchObject({
      retainedEffectSourceSessionId: sourceSession.sessionId,
      effectLedger: currentLedger,
    });
    expect(boundExport).not.toHaveProperty('retainedEffectReconciliation');
    if (boundExport === undefined) throw new Error('expected bound snapshot');
    await bound.dispose();

    const boundRestore = retainedRuntime(() => currentLedger);
    await boundRestore.restore?.(boundTargetSession, boundExport);
    expect(boundRestore.describe?.().actions.map(({ id }) => id)).toEqual([
      'reconcile:unresolved-effect',
      'abandon:unresolved-effect',
    ]);
    const restoredBoundExport = boundRestore.exportSnapshot?.();
    if (restoredBoundExport === undefined) {
      throw new Error('expected restored source-bound snapshot');
    }
    await boundRestore.dispose();

    const rebound = retainedRuntime(() => currentLedger, {
      runExclusive: async () => {
        throw new Error('runExclusive must remain unavailable');
      },
      runDeferred,
    });
    await rebound.adopt?.(
      retainedSession('8', recording.ports),
      restoredBoundExport,
      adoptionFrom(boundTargetSession),
    );
    expect(rebound.describe?.().actions.map(({ id }) => id)).toEqual([
      'reconcile:unresolved-effect',
      'abandon:unresolved-effect',
    ]);
    expect(rebound.exportSnapshot?.()).toMatchObject({
      retainedEffectSourceSessionId: sourceSession.sessionId,
    });
    await rebound.dispose();
  });

  it('exports a parked snapshot and restores it in a fresh runtime', async () => {
    let playerCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'ok', finalText: 'Which database should I use?' }
          : { status: 'ok', finalText: 'Done with sqlite.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          return '{"type":"BOSS_REPLY","questionId":"q-1"}';
        }
        return playerCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"implemented","summary":"used sqlite"}';
      },
    });
    const first = createWorkflowRuntime({});
    const session = makeSession(ports);
    await first.init(session);
    const suspended = await first.handleBossInput(turn('build storage'));
    expect(suspended.state.stateId).toBe('awaitBossReply');

    const snapshot = first.exportSnapshot?.();
    expect(snapshot).toBeDefined();
    expect(snapshot?.sequences).not.toHaveProperty('captainCall');
    expect(snapshot?.pendingBossQuestions).toEqual([
      {
        questionId: 'q-1',
        asker: { kind: 'role', roleId: 'coder' },
        question: 'Which database should I use?',
        sourceItem: 'WF-1',
      },
    ]);
    await first.dispose();

    const second = createWorkflowRuntime({}, snapshot!.effectLedger);
    await second.restore!(
      { ...session, ports },
      snapshot!,
    );
    const resumed = await second.handleBossInput(turn('use sqlite'));
    expect(resumed.outcome).toBe('terminal');
    await second.dispose();
  });

  it.each(['schema', 'playbook', 'role bindings'] as const)(
    'rejects an adoption %s mismatch before effects and permits exact retry',
    async (mismatch) => {
      const sourceRecording = makeRecordingPorts();
      const source = createWorkflowRuntime({});
      const sourceSession = makeSession(sourceRecording.ports);
      await source.init(sourceSession);
      const snapshot = source.exportSnapshot?.();
      if (snapshot === undefined) throw new Error('expected parked snapshot');
      await source.dispose();

      let hostEffects = 0;
      const targetRecording = makeRecordingPorts({
        callPlayer: async () => {
          hostEffects += 1;
          return { status: 'ok', finalText: 'unexpected' };
        },
        callCaptain: async () => {
          hostEffects += 1;
          return { status: 'ok', finalText: 'unexpected' };
        },
        callJudge: async () => {
          hostEffects += 1;
          return '{}';
        },
        callPlaybook: async () => {
          hostEffects += 1;
          return { state: 'suspended', childSessionId: 'unexpected' };
        },
        emitStatus: async () => {
          hostEffects += 1;
        },
        emitTelemetry: async () => {
          hostEffects += 1;
        },
      });
      const playerSessions: PlayerSessionStore = {
        select: vi.fn(() => false),
        update: vi.fn(),
        snapshot: vi.fn(() => ({})),
        restore: vi.fn(),
      };
      const target = createWorkflowRuntime({}, snapshot.effectLedger);
      let targetSession = makeSession(targetRecording.ports, playerSessions);
      let candidate = snapshot;
      if (mismatch === 'schema') {
        candidate = {
          ...snapshot,
          schemaVersion: 2,
        } as unknown as PlaybookRuntimeSnapshot;
      } else if (mismatch === 'playbook') {
        candidate = { ...snapshot, playbookId: 'other' };
      } else {
        targetSession = { ...targetSession, roleBindings: {} };
      }

      await expect(
        target.adopt?.(
          targetSession,
          candidate,
          adoptionFrom(sourceSession),
        ),
      ).rejects.toThrow(
        mismatch === 'schema'
          ? /expected 4/
          : mismatch === 'playbook'
            ? /does not match runtime playbook/
            : /roleBindings must cover exactly/,
      );
      expect(hostEffects).toBe(0);
      expect(targetRecording.statuses).toEqual([]);
      expect(targetRecording.telemetry).toEqual([]);
      expect(playerSessions.select).not.toHaveBeenCalled();
      expect(playerSessions.update).not.toHaveBeenCalled();
      expect(playerSessions.snapshot).not.toHaveBeenCalled();
      expect(playerSessions.restore).not.toHaveBeenCalled();

      await target.adopt?.(
        makeSession(targetRecording.ports, playerSessions),
        snapshot,
        adoptionFrom(sourceSession),
      );
      expect(target.exportSnapshot?.()?.state).toEqual(snapshot.state);
      await target.dispose();
    },
  );

  it.each([
    'absent',
    'missing',
    'extra',
    'empty',
    'accessor',
    'frame-depth',
    'source-equal',
    'zero-sequence',
    'negative-sequence',
    'fractional-sequence',
    'unsafe-sequence',
    'string-sequence',
  ] as const)(
    'rejects an %s adoption context before effects and permits exact retry',
    async (shape) => {
      const sourceRecording = makeRecordingPorts();
      const sourceSession = makeSession(sourceRecording.ports);
      const source = createWorkflowRuntime({});
      await source.init(sourceSession);
      const snapshot = source.exportSnapshot?.();
      if (snapshot === undefined) throw new Error('expected parked snapshot');
      await source.dispose();

      const targetRecording = makeRecordingPorts();
      const playerSessions: PlayerSessionStore = {
        select: vi.fn(() => false),
        update: vi.fn(),
        snapshot: vi.fn(() => ({})),
        restore: vi.fn(),
      };
      let targetSession = makeSession(targetRecording.ports, playerSessions);
      let context: unknown = adoptionFrom(sourceSession);
      if (shape === 'absent') {
        context = undefined;
      } else if (shape === 'missing') {
        context = { sourceSessionId: sourceSession.sessionId };
      } else if (shape === 'extra') {
        context = {
          ...adoptionFrom(sourceSession),
          targetChildSessionId: 'unexpected-child',
        };
      } else if (shape === 'empty') {
        context = {
          sourceSessionId: '',
          sourceGenerationId: sourceSession.rootSessionId,
        };
      } else if (shape === 'accessor') {
        context = {
          get sourceSessionId() {
            throw new Error('accessor must not run');
          },
          sourceGenerationId: sourceSession.rootSessionId,
        };
      } else if (shape === 'frame-depth') {
        context = {
          sourceSessionId: `${sourceSession.sessionId}-child`,
          sourceGenerationId: sourceSession.rootSessionId,
        };
      } else if (shape.endsWith('-sequence')) {
        context = {
          ...adoptionFrom(sourceSession),
          sourceSequence: {
            'zero-sequence': 0,
            'negative-sequence': -3,
            'fractional-sequence': 1.5,
            'unsafe-sequence': Number.MAX_SAFE_INTEGER + 1,
            'string-sequence': '4',
          }[shape],
        };
      } else {
        targetSession = {
          ...targetSession,
          sessionId: sourceSession.sessionId,
          rootSessionId: sourceSession.rootSessionId,
        };
      }

      const target = createWorkflowRuntime({}, snapshot.effectLedger);
      await expect(
        target.adopt?.(
          targetSession,
          snapshot,
          context as PlaybookAdoptionContext,
        ),
      ).rejects.toThrow(
        shape === 'accessor'
          ? /must be a JSON data property/
          : shape === 'frame-depth'
            ? /source identities do not match the target frame depth/
            : shape === 'source-equal'
              ? /target identities must be fresh/
              : shape === 'empty'
                ? /sourceSessionId must be a non-empty string/
                : shape.endsWith('-sequence')
                  ? /sourceSequence must be a positive safe integer/
                  : /must contain exactly|must be a JSON value/,
      );
      expect(targetRecording.statuses).toEqual([]);
      expect(targetRecording.telemetry).toEqual([]);
      expect(playerSessions.select).not.toHaveBeenCalled();
      expect(playerSessions.update).not.toHaveBeenCalled();
      expect(playerSessions.snapshot).not.toHaveBeenCalled();
      expect(playerSessions.restore).not.toHaveBeenCalled();

      await target.adopt?.(
        makeSession(targetRecording.ports, playerSessions),
        snapshot,
        adoptionFrom(sourceSession),
      );
      expect(target.exportSnapshot?.()?.state).toEqual(snapshot.state);
      await target.dispose();
    },
  );

  it('records the declared state descriptions and the capture point at session start (playbook-runtime-37, playbook-runtime-65)', async () => {
    const declared = Object.fromEntries(stateDescriptionsFromMachine(codeMachine));
    expect(Object.keys(declared).length).toBeGreaterThan(0);
    const { ports, telemetry } = makeRecordingPorts();
    const traces = () =>
      telemetry.map(({ payload }) => payload as PlaybookTraceEvent);
    const sourceSession = makeCodeSession(ports);
    const source = createCodePlaybookRuntime(codeRuntimeConstruction());
    await source.init(sourceSession);
    expect(
      traces().find(
        ({ sessionId, type }) =>
          sessionId === sourceSession.sessionId && type === 'session.started',
      )?.payload,
    ).toMatchObject({ stateDescriptions: declared });
    const snapshot = source.exportSnapshot?.();
    if (snapshot === undefined) throw new Error('expected idle snapshot');
    await source.dispose();

    const targetSession = makeCodeSession(ports);
    const target = createCodePlaybookRuntime(codeRuntimeConstruction());
    await target.adopt?.(targetSession, snapshot, {
      ...adoptionFrom(sourceSession),
      sourceSequence: snapshot.sequences.trace,
    });
    const started = traces().find(
      ({ sessionId, type }) =>
        sessionId === targetSession.sessionId && type === 'session.started',
    );
    expect(started?.sequence).toBe(1);
    expect(started?.payload).toMatchObject({
      stateDescriptions: declared,
      adoption: {
        sourceSessionId: sourceSession.sessionId,
        sourceGenerationId: sourceSession.rootSessionId,
        sourceSequence: snapshot.sequences.trace,
      },
    });
    expect(
      Object.keys((started?.payload as { adoption: object }).adoption).sort(),
    ).toEqual(['sourceGenerationId', 'sourceSequence', 'sourceSessionId']);
    await target.dispose();

    // A machine that declares no description publishes none, fresh or adopted.
    const bareMachine = createMachine({
      id: 'bare',
      initial: 'ready',
      states: {
        ready: {
          meta: { playbook: { stateId: 'ready' } },
          tags: ['playbook.parked'],
          on: { GO: 'done' },
        },
        done: { meta: { playbook: { stateId: 'done' } }, type: 'final' },
      },
    });
    expect(stateDescriptionsFromMachine(bareMachine).size).toBe(0);
    const createBare = createXStatePlaybookRuntime(bareMachine, {
      compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: () => ({}),
      roleStates: {},
      machineInput: () => ({}),
      entryEvent: { type: 'GO', textField: 'request' },
      outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
    });
    const workflowRecording = makeRecordingPorts();
    const workflowSource = makeSession(workflowRecording.ports);
    const plain = createBare(governedRuntimeConstruction({}, 'factory-test'));
    await plain.init(workflowSource);
    const plainSnapshot = plain.exportSnapshot?.();
    if (plainSnapshot === undefined) throw new Error('expected idle snapshot');
    await plain.dispose();
    const adoptedPlain = createBare(
      governedRuntimeConstruction({}, 'factory-test', [], plainSnapshot.effectLedger),
    );
    await adoptedPlain.adopt?.(
      makeSession(workflowRecording.ports),
      plainSnapshot,
      adoptionFrom(workflowSource),
    );
    const plainStarts = workflowRecording.telemetry
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .filter(({ type }) => type === 'session.started');
    expect(plainStarts).toHaveLength(2);
    for (const start of plainStarts) {
      expect(start.payload).not.toHaveProperty('stateDescriptions');
    }
    expect(
      (plainStarts[1]!.payload as { adoption: object }).adoption,
    ).not.toHaveProperty('sourceSequence');
    await adoptedPlain.dispose();
  });

  // playbook-runtime-39 (listed under playbook-runtime-36 by the audit): each
  // `session.started` carries exactly the descriptions its machine's states
  // declare by state id, for CODE, REVIEW, DECIDE and a direct-Captain run.
  it.each([
    ['CODE', codeMachine, () => createCodePlaybookRuntime(codeRuntimeConstruction()), () => makeCodeSession],
    [
      'REVIEW',
      reviewMachine,
      () => reviewRuntime(governedRuntimeConstruction({}, 'review') as never),
      () => makeSession,
    ],
    ['DECIDE', decideMachine, () => createDecidePlaybookRuntime(decideRuntimeConstruction()), () => makeSession],
    ['direct-Captain', captainMachine, () => createCaptainRuntime({}), () => makeSession],
  ] as const)('starts a %s session with exactly the descriptions its states declare (playbook-runtime-39)', async (_label, machine, create, session) => {
    // The oracle reads the machine's own configuration, not the runtime.
    const declared: Record<string, string> = {};
    const walk = (states: Record<string, unknown> | undefined) => {
      for (const node of Object.values(states ?? {})) {
        const config = node as {
          meta?: { playbook?: { stateId?: unknown; description?: unknown } };
          states?: Record<string, unknown>;
        };
        const playbook = config.meta?.playbook;
        if (typeof playbook?.stateId === 'string' && typeof playbook.description === 'string') {
          declared[playbook.stateId] = playbook.description;
        }
        walk(config.states);
      }
    };
    walk((machine.config as { states?: Record<string, unknown> }).states);
    expect(Object.keys(declared).length).toBeGreaterThan(1);
    const { ports, telemetry } = makeRecordingPorts();
    const runtime = create() as PlaybookRuntime;
    const playbookSession = (session() as (ports: PlaybookPorts) => PlaybookSession)(ports);
    await runtime.init(playbookSession);
    const started = telemetry
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .filter(({ type }) => type === 'session.started');
    expect(started).toHaveLength(1);
    expect((started[0]!.payload as { stateDescriptions?: unknown }).stateDescriptions).toEqual(declared);
    await runtime.dispose();
  });

  it('adopts a parked snapshot under a fresh engagement identity', async () => {
    let playerCalls = 0;
    let judgeCalls = 0;
    const resumes: Array<string | false> = [];
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlayer: async (_roleId, _prompt, _signal, options) => {
        playerCalls += 1;
        resumes.push(options.resume);
        return playerCalls === 1
          ? {
              status: 'ok',
              finalText: 'Which database should I use?',
              resumeToken: 'retained-token',
            }
          : { status: 'ok', finalText: 'Done with sqlite.' };
      },
      callJudge: async (prompt) => {
        judgeCalls += 1;
        if (prompt.includes('Classify the following Boss message')) {
          return '{"type":"BOSS_REPLY","questionId":"q-1"}';
        }
        return playerCalls === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"implemented","summary":"used sqlite"}';
      },
    });
    const source = createWorkflowRuntime({});
    const sourceSession = makeSession(ports);
    await source.init(sourceSession);
    const parked = await source.handleBossInput(turn('build storage'));
    expect(parked.state.stateId).toBe('awaitBossReply');
    const snapshot = source.exportSnapshot?.();
    if (snapshot === undefined) throw new Error('expected parked snapshot');
    expect(snapshot.roleResumeTokens).toEqual({ coder: 'retained-token' });
    expect(snapshot.sequences).toMatchObject({
      turn: 1,
      judgeCall: 1,
      playerCall: 1,
    });
    expect(snapshot.sequences.trace).toBeGreaterThan(1);
    await source.dispose();
    const effectsBeforeAdoption = {
      judgeCalls,
      playerCalls,
      statuses: statuses.length,
      telemetry: telemetry.length,
    };

    const target = createWorkflowRuntime({}, snapshot.effectLedger);
    const targetSession = makeSession(ports);
    expect(targetSession.sessionId).not.toBe(sourceSession.sessionId);
    await target.adopt?.(
      targetSession,
      snapshot,
      adoptionFrom(sourceSession),
    );
    expect(target.exportSnapshot?.()).toMatchObject({
      schemaVersion: 4,
      playbookId: sourceSession.playbookId,
      state: snapshot.state,
      sequences: {
        trace: 1,
        turn: 0,
        judgeCall: 0,
        playerCall: 0,
        playbookCall: 0,
      },
    });
    expect({ judgeCalls, playerCalls, statuses: statuses.length }).toEqual({
      judgeCalls: effectsBeforeAdoption.judgeCalls,
      playerCalls: effectsBeforeAdoption.playerCalls,
      statuses: effectsBeforeAdoption.statuses,
    });
    expect(telemetry).toHaveLength(effectsBeforeAdoption.telemetry + 1);
    expect(telemetry.at(-1)).toMatchObject({
      topic: 'playbook.trace',
      payload: {
        sessionId: targetSession.sessionId,
        rootSessionId: targetSession.rootSessionId,
        sequence: 1,
        type: 'session.started',
        payload: {
          state: snapshot.state,
          stateId: snapshot.state.stateId,
          adoption: {
            sourceSessionId: sourceSession.sessionId,
            sourceGenerationId: sourceSession.rootSessionId,
          },
        },
      },
    });
    for (const method of ['init', 'restore', 'adopt'] as const) {
      const anotherSession = makeSession(ports);
      const attempt =
        method === 'init'
          ? target.init(anotherSession)
          : method === 'restore'
            ? target.restore?.(anotherSession, snapshot)
            : target.adopt?.(
                anotherSession,
                snapshot,
                adoptionFrom(sourceSession),
              );
      await expect(attempt).rejects.toThrow(
        `createPlaybookRuntime.${method}: already initialized`,
      );
    }

    const resumed = await target.handleBossInput(turn('use sqlite'));
    expect(resumed.outcome).toBe('terminal');
    expect(playerCalls).toBe(2);
    expect(resumes).toEqual([false, false]);
    const targetTraces = telemetry
      .slice(effectsBeforeAdoption.telemetry)
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload as PlaybookTraceEvent);
    expect(targetTraces.map(({ sequence }) => sequence)).toEqual(
      targetTraces.map((_event, index) => index + 1),
    );
    expect(
      targetTraces.find(({ type }) => type === 'boss.input.received'),
    ).toMatchObject({ turnId: 1 });
    expect(
      targetTraces
        .filter(({ type }) => type === 'judge.call.started')
        .map(({ callId }) => callId),
    ).toEqual(['judge-1', 'judge-2']);
    expect(
      targetTraces.find(({ type }) => type === 'player.call.started'),
    ).toMatchObject({ callId: 'player-1', turnId: 1 });
    await target.dispose();
  });

  it('starts a nested frame adoption with a fresh apply counter', async () => {
    const playerScript: PlayerResult[] = [
      { status: 'error', error: 'source failed' },
      { status: 'error', error: 'source retry failed' },
      { status: 'error', error: 'adopted retry failed' },
    ];
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async () => {
        const next = playerScript.shift();
        if (next === undefined) throw new Error('unexpected player call');
        return next;
      },
    });
    const sourceSession = makeCodeSession(ports, 1);
    const construction = codeRuntimeConstruction();
    const source = createCodePlaybookRuntime(construction);
    await source.init(sourceSession);
    expect(
      (await source.handleBossInput(turn('fail inside the child'))).outcome,
    ).toBe('failed');
    expect(
      await source.apply?.({
        actionId: 'retry:START_CODE',
        key: 'source-retry',
        signal: new AbortController().signal,
      }),
    ).toMatchObject({ disposition: 'failed' });
    expect(
      telemetry
        .map(({ payload }) => payload as PlaybookTraceEvent)
        .filter(
          ({ sessionId, type }) =>
            sessionId === sourceSession.sessionId &&
            type === 'apply.started',
        ),
    ).toEqual([
      expect.objectContaining({ callId: 'apply-1' }),
    ]);
    const snapshot = source.exportSnapshot?.();
    if (snapshot === undefined) throw new Error('expected failed snapshot');
    await source.dispose();

    const targetSession = makeCodeSession(ports, 1);
    const target = createCodePlaybookRuntime(construction);
    await target.adopt?.(
      targetSession,
      snapshot,
      adoptionFrom(sourceSession),
    );
    expect(
      telemetry
        .map(({ payload }) => payload as PlaybookTraceEvent)
        .find(
          ({ sessionId, type }) =>
            sessionId === targetSession.sessionId &&
            type === 'session.started',
        ),
    ).toMatchObject({
      sequence: 1,
      payload: {
        adoption: {
          sourceSessionId: sourceSession.sessionId,
          sourceGenerationId: sourceSession.rootSessionId,
        },
      },
    });

    expect(
      await target.apply?.({
        actionId: 'retry:START_CODE',
        key: 'target-retry',
        signal: new AbortController().signal,
      }),
    ).toMatchObject({ disposition: 'failed', error: { message: 'adopted retry failed' } });
    expect(playerScript).toHaveLength(0);
    const targetApplyTraces = telemetry
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .filter(
        ({ sessionId, type }) =>
          sessionId === targetSession.sessionId &&
          (type === 'apply.started' || type === 'apply.finished'),
      );
    expect(targetApplyTraces).toHaveLength(2);
    expect(targetApplyTraces.map(({ callId }) => callId)).toEqual([
      'apply-1',
      'apply-1',
    ]);
    await target.dispose();
  });

  it('adopts without restoring retained tokens through a supplied store', async () => {
    let playerCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return {
          status: 'ok',
          finalText: 'Which database should I use?',
          resumeToken: 'retained-token',
        };
      },
      callJudge: async () =>
        '{"guard":"needsBossReply"}',
    });
    const source = createWorkflowRuntime({});
    const sourceSession = makeSession(ports);
    await source.init(sourceSession);
    const parked = await source.handleBossInput(turn('build storage'));
    expect(parked.state.stateId).toBe('awaitBossReply');
    const snapshot = source.exportSnapshot?.();
    if (snapshot === undefined) throw new Error('expected parked snapshot');
    expect(snapshot.roleResumeTokens).toEqual({ coder: 'retained-token' });
    await source.dispose();

    const playerSessions: PlayerSessionStore = {
      select: vi.fn(() => 'current-ledger-token'),
      update: vi.fn(),
      snapshot: vi.fn(() => ({ coder: 'current-ledger-token' })),
      restore: vi.fn(() => {
        throw new Error('restore is unavailable outside shell restoration');
      }),
    };
    const target = createWorkflowRuntime({}, snapshot.effectLedger);

    await target.adopt?.(
      makeSession(ports, playerSessions),
      snapshot,
      adoptionFrom(sourceSession),
    );

    expect(playerSessions.select).not.toHaveBeenCalled();
    expect(playerSessions.update).not.toHaveBeenCalled();
    expect(playerSessions.snapshot).not.toHaveBeenCalled();
    expect(playerSessions.restore).not.toHaveBeenCalled();
    expect(target.describe().state).toEqual(snapshot.state);
    await target.dispose();
  });

  it.each([
    [
      'unchanged player',
      {
        targetPlayerId: 'source-player',
        targetPromptIdentity: 'source-model',
        tokenAtAdoption: 'retained-token',
        tokenAtInvocation: 'retained-token',
        expectedResume: 'retained-token',
      },
    ],
    [
      'advanced shared player',
      {
        targetPlayerId: 'source-player',
        targetPromptIdentity: 'source-model',
        tokenAtAdoption: 'retained-token',
        tokenAtInvocation: 'advanced-token',
        expectedResume: 'advanced-token',
      },
    ],
    [
      'swapped player',
      {
        targetPlayerId: 'replacement-player',
        targetPromptIdentity: 'replacement-model',
        tokenAtAdoption: undefined,
        tokenAtInvocation: undefined,
        expectedResume: false,
      },
    ],
  ] as const)(
    'binds an adopted role from the target ledger in the %s case',
    async (
      _label,
      {
        targetPlayerId,
        targetPromptIdentity,
        tokenAtAdoption,
        tokenAtInvocation,
        expectedResume,
      },
    ) => {
      const sourceRecording = makeRecordingPorts({
        callPlayer: async () => ({
          status: 'ok',
          finalText: 'Which database should I use?',
          resumeToken: 'retained-token',
        }),
        callJudge: async () =>
          '{"guard":"needsBossReply"}',
      });
      const source = createLedgerAdoptionWorkflowRuntime({});
      const sourceSession: PlaybookSession = {
        ...makeSession(sourceRecording.ports),
        roleBindings: {
          coder: {
            playerId: 'source-player',
            promptIdentity: 'source-model',
          },
        },
      };
      await source.init(sourceSession);
      const parked = await source.handleBossInput(turn('build storage'));
      expect(parked.state.stateId).toBe('awaitBossReply');
      const snapshot = source.exportSnapshot?.();
      if (snapshot === undefined) throw new Error('expected parked snapshot');
      expect(snapshot.roleResumeTokens).toEqual({ coder: 'retained-token' });
      await source.dispose();

      const operations: string[] = [];
      let ledgerToken: string | undefined = tokenAtAdoption;
      const playerSessions: PlayerSessionStore = {
        select: vi.fn((_roleId: string) => {
          operations.push(`select:${ledgerToken ?? 'fresh'}`);
          return ledgerToken ?? false;
        }),
        update: vi.fn((_roleId: string, resumeToken?: string) => {
          operations.push(`update:${resumeToken ?? 'clear'}`);
          ledgerToken = resumeToken;
        }),
        snapshot: vi.fn(() =>
          ledgerToken === undefined ? {} : { coder: ledgerToken },
        ),
        restore: vi.fn(() => {
          throw new Error('adoption shall not restore retained tokens');
        }),
      };
      const playerCalls: Array<{
        roleId: string;
        prompt: string;
        resume: string | false;
      }> = [];
      const targetPlayerTraces: PlaybookTraceEvent[] = [];
      const targetRecording = makeRecordingPorts({
        callPlayer: async (roleId, prompt, _signal, options) => {
          operations.push(`host:${options.resume}`);
          playerCalls.push({ roleId, prompt, resume: options.resume });
          return {
            status: 'ok',
            finalText: 'Done with sqlite.',
            resumeToken: 'next-token',
          };
        },
        callJudge: async (prompt) =>
          prompt.includes('Classify the following Boss message')
            ? '{"type":"BOSS_REPLY","questionId":"q-1"}'
            : '{"guard":"implemented","summary":"used sqlite"}',
        emitTelemetry: async (event) => {
          if (event.topic !== 'playbook.trace') return;
          const trace = event.payload as PlaybookTraceEvent;
          targetPlayerTraces.push(trace);
          if (trace.type === 'player.call.started') {
            operations.push(
              `started:${String(
                (trace.payload as { resume?: unknown }).resume,
              )}`,
            );
          } else if (trace.type === 'player.call.finished') {
            operations.push(
              `finished:${String(
                (trace.payload as { resumeToken?: unknown }).resumeToken,
              )}`,
            );
          }
        },
      });
      const target = createLedgerAdoptionWorkflowRuntime(
        {},
        snapshot.effectLedger,
      );
      const targetSession: PlaybookSession = {
        ...makeSession(targetRecording.ports, playerSessions),
        roleBindings: {
          coder: {
            playerId: targetPlayerId,
            promptIdentity: targetPromptIdentity,
          },
        },
      };

      await target.adopt?.(
        targetSession,
        snapshot,
        adoptionFrom(sourceSession),
      );

      expect(playerSessions.select).not.toHaveBeenCalled();
      expect(playerSessions.update).not.toHaveBeenCalled();
      expect(playerSessions.snapshot).not.toHaveBeenCalled();
      expect(playerSessions.restore).not.toHaveBeenCalled();

      ledgerToken = tokenAtInvocation;
      const resumed = await target.handleBossInput(turn('use sqlite'));

      expect(resumed.outcome).toBe('terminal');
      expect(playerCalls).toHaveLength(1);
      expect(playerCalls[0]).toMatchObject({
        roleId: 'coder',
        resume: expectedResume,
      });
      // DR-090 §2, §3: the role line names the target binding's model and
      // the runtime's marked continuation precedes the composer's own
      // identity line.
      expect(playerCalls[0].prompt).toMatch(
        new RegExp(
          `^Role: coder · Model: ${targetPromptIdentity}\\n${escapeRegExp(PLAYER_FINISH_INSTRUCTION)}\\n\\n(?:\\? ⟶\\nWhich database should I use\\?\\n\\n)?Boss ⟶\\nuse sqlite\\n\\n\\[${targetPromptIdentity}\\]\\n`,
        ),
      );
      expect(playerSessions.select).toHaveBeenCalledTimes(1);
      expect(playerSessions.select).toHaveBeenCalledWith('coder');
      expect(playerSessions.update).toHaveBeenCalledTimes(1);
      expect(playerSessions.update).toHaveBeenCalledWith('coder', 'next-token');
      expect(playerSessions.snapshot).not.toHaveBeenCalled();
      expect(playerSessions.restore).not.toHaveBeenCalled();
      expect(ledgerToken).toBe('next-token');
      expect(operations).toEqual([
        `select:${expectedResume === false ? 'fresh' : expectedResume}`,
        `started:${expectedResume}`,
        `host:${expectedResume}`,
        'update:next-token',
        'finished:next-token',
      ]);
      const playerTraces = targetPlayerTraces.filter(
        ({ type }) =>
          type === 'player.call.started' || type === 'player.call.finished',
      );
      expect(playerTraces).toHaveLength(2);
      expect(playerTraces[0]).toMatchObject({
        type: 'player.call.started',
        payload: {
          roleId: 'coder',
          playerId: targetPlayerId,
          resume: expectedResume,
        },
      });
      expect(playerTraces[1]).toMatchObject({
        type: 'player.call.finished',
        payload: {
          roleId: 'coder',
          playerId: targetPlayerId,
          resume: expectedResume,
          resumeToken: 'next-token',
        },
      });
      await target.dispose();
    },
  );
});

describe('boundary hygiene', () => {
  it('returns no-action for empty text without any port call', async () => {
    let called = 0;
    const { ports } = makeRecordingPorts({
      callJudge: async () => {
        called += 1;
        return '{}';
      },
      callPlayer: async () => {
        called += 1;
        return { status: 'ok', finalText: 'x' };
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const result: PlaybookRunResult = await runtime.handleBossInput(
      turn('   '),
    );
    expect(result.outcome).toBe('no-action');
    expect(called).toBe(0);
    await runtime.dispose();
  });

  it('refuses pre-aborted nonempty input before classification or host work', async () => {
    // DR-036 decision 5: the input attempt is still observable as a paired
    // public boundary, but an already-aborted signal delivers no text to the
    // classifier or FSM and starts no host work.
    let playerCalls = 0;
    let judgeCalls = 0;
    let classifierCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return {
          status: 'ok',
          finalText: 'Which database should I use?',
        };
      },
      callJudge: async (prompt) => {
        judgeCalls += 1;
        if (prompt.includes('Classify the following Boss message')) {
          classifierCalls += 1;
          return '{"type":"BOSS_REPLY","questionId":"q-1"}';
        }
        return '{"guard":"needsBossReply"}';
      },
      emitTelemetry: async (event) => {
        if (event.topic === 'playbook.trace') {
          traces.push(event.payload as PlaybookTraceEvent);
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const suspended = await runtime.handleBossInput(turn('build storage'));
    expect(suspended.state.stateId).toBe('awaitBossReply');
    const callsBefore = { playerCalls, judgeCalls };
    const traceCountBefore = traces.length;
    const controller = new AbortController();
    controller.abort(new Error('already cancelled'));

    const refused = await runtime.handleBossInput({
      text: 'use sqlite',
      signal: controller.signal,
    });

    expect(refused.outcome).toBe('aborted');
    expect(refused.state.stateId).toBe('awaitBossReply');
    expect({ playerCalls, judgeCalls }).toEqual(callsBefore);
    expect(classifierCalls).toBe(0);
    expect(
      traces.slice(traceCountBefore).map(({ type }) => type),
    ).toEqual(['boss.input.received', 'boss.input.settled']);
    await runtime.dispose();
  });

  it('rejects a second init and use before init', async () => {
    const { ports } = makeRecordingPorts();
    const runtime = createWorkflowRuntime({});
    await expect(runtime.handleBossInput(turn('x'))).rejects.toThrow(
      /init must be called first/,
    );
    await runtime.init(makeSession(ports));
    await expect(runtime.init(makeSession(ports))).rejects.toThrow(
      /already initialized/,
    );
    await runtime.dispose();
  });

  // PBRT-6: stopping a still-running actor makes XState fire one more
  // `@xstate.snapshot` carrying the *unchanged* state value with
  // `status: 'stopped'`. That is a disposal artifact, not a state entry, so
  // disposal reports itself with `session.disposed` and nothing else.
  it('emits no status or FSM telemetry for the actor stop during dispose', async () => {
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
      callJudge: async () => '{"guard":"implemented","summary":"shipped"}',
    });
    const runtime = createWorkflowRuntime({ command: 'false' });
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('build the widget'));
    // Parked at a non-final state, so its actor is still running at dispose.
    expect(result.state.stateId).toBe('failed');

    const traceTypes = (): string[] =>
      telemetry
        .filter(({ topic }) => topic === 'playbook.trace')
        .map(({ payload }) => (payload as PlaybookTraceEvent).type);
    const fsmStateCount = (): number =>
      telemetry.filter(({ topic }) => topic === 'playbook.fsm.state').length;
    const statusesBefore = statuses.map(({ message }) => message);
    const tracesBefore = traceTypes();
    const fsmStatesBefore = fsmStateCount();

    await runtime.dispose();

    expect(traceTypes().slice(tracesBefore.length)).toEqual([
      'session.disposed',
    ]);
    expect(fsmStateCount()).toBe(fsmStatesBefore);
    expect(statuses.map(({ message }) => message)).toEqual(statusesBefore);
  });
});

describe('runtime compatibility declaration (DR-022)', () => {
  it.each(['preparePlayerEntry', 'prepareEntry'] as const)(
    'requires %s to be an own callable data property when supplied',
    (key) => {
      const construction = governedRuntimeConstruction({}, 'factory-test');
      const host = construction.hostCapabilities;
      const original = key === 'prepareEntry' ? host.repository : host;
      const invoke = vi.fn();
      const construct = (member: object) => createWorkflowRuntimeFactory({
        ...construction,
        hostCapabilities: key === 'prepareEntry' ? { ...host, repository: member } : member,
      } as typeof construction);

      expect(construct(original)).toBeDefined();
      expect(construct({ ...original, [key]: invoke })).toBeDefined();
      const inherited = Object.assign(Object.create({ [key]: invoke }), original);
      const accessor = Object.defineProperty({ ...original }, key, { get: invoke });
      for (const invalid of [inherited, accessor, { ...original, [key]: undefined }]) {
        expect(() => construct(invalid)).toThrow(`${key} must be an own callable data property`);
      }
      expect(invoke).not.toHaveBeenCalled();
    },
  );

  it('reports an integer ABI and a supported-schema set that admits it', () => {
    expect(Number.isSafeInteger(RUNTIME_ABI)).toBe(true);
    expect(SUPPORTED_ARTIFACT_SCHEMAS.length).toBeGreaterThan(0);
    expect(
      SUPPORTED_ARTIFACT_SCHEMAS.every((schema) =>
        Number.isSafeInteger(schema),
      ),
    ).toBe(true);
    expect(Object.isFrozen(SUPPORTED_ARTIFACT_SCHEMAS)).toBe(true);
    expect(SUPPORTED_ARTIFACT_SCHEMAS).toEqual([3]);
  });

  it('constructs and runs under a matching link-time declaration', async () => {
    const runtime = createXStatePlaybookRuntime(workflowMachine, {
      ...workflowSpec,
      compat: {
        artifactSchema: SUPPORTED_ARTIFACT_SCHEMAS[0],
        runtimeAbi: RUNTIME_ABI,
      },
    })(governedRuntimeConstruction({}, 'factory-test'));
    const { ports } = makeRecordingPorts();
    await runtime.init(makeSession(ports));
    const result = await runtime.handleBossInput(turn('   '));
    expect(result.outcome).toBe('no-action');
    await runtime.dispose();
  });

  it('rejects a declaration-free legacy artifact', () => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        compat: undefined,
      }),
    ).toThrow(/spec\.compat is required/);
  });

  it('rejects an unsupported artifact schema naming the supported set', () => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        compat: { artifactSchema: 99, runtimeAbi: RUNTIME_ABI },
      }),
    ).toThrow(
      new TypeError(
        'workflow artifact declares schema 99, but this ' +
          '@sublang/playbook/xstate-runtime engine supports [3]',
      ),
    );
  });

  it('rejects retired schema-2 artifacts naming schema 3 as the sole support', () => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        compat: { artifactSchema: 2, runtimeAbi: RUNTIME_ABI },
      }),
    ).toThrow(
      new TypeError(
        'workflow artifact declares schema 2, but this ' +
          '@sublang/playbook/xstate-runtime engine supports [3]',
      ),
    );
  });

  it('rejects a mismatched runtime ABI naming both values', () => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI + 1 },
      }),
    ).toThrow(
      new TypeError(
        'workflow artifact declares runtime ABI 2, but this ' +
          '@sublang/playbook/xstate-runtime engine implements 1',
      ),
    );
  });

  it('raises the schema error alone when both values are wrong', () => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        compat: { artifactSchema: 99, runtimeAbi: RUNTIME_ABI + 1 },
      }),
    ).toThrow(/declares schema 99.*supports \[3\]/);
  });

  it('rejects a malformed declaration naming the offending member', () => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        compat: { artifactSchema: 1.5, runtimeAbi: RUNTIME_ABI },
      }),
    ).toThrow(/spec\.compat\.artifactSchema must be an integer/);
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        compat: {
          artifactSchema: 3,
          runtimeAbi: 'latest',
        } as unknown as { artifactSchema: number; runtimeAbi: number },
      }),
    ).toThrow(/spec\.compat\.runtimeAbi must be an integer/);
  });

  it('checks compatibility before interpreting a parallel machine', () => {
    expect(() =>
      createXStatePlaybookRuntime(decideMachine, {
        label: 'decide-control',
        snapshotOptions: (value) =>
          (value ?? {}) as Record<string, never>,
        compat: { artifactSchema: 99, runtimeAbi: RUNTIME_ABI },
      }),
    ).toThrow(
      new TypeError(
        'decide-control artifact declares schema 99, but this ' +
          '@sublang/playbook/xstate-runtime engine supports [3]',
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// DR-029 control surface (PBRT-52 / PBRT-53): describe/apply over the
// shared factory — synthetic workflow machines plus the real linked CODE
// runtime, under fake ports with scripted per-call results.
// ---------------------------------------------------------------------------

function deferredValue<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function sigOf(): AbortSignal {
  return new AbortController().signal;
}

function playbookTraces(
  telemetry: RecordedTelemetry[],
): PlaybookTraceEvent[] {
  return telemetry
    .filter(({ topic }) => topic === 'playbook.trace')
    .map(({ payload }) => payload as PlaybookTraceEvent);
}

function applyTraces(telemetry: RecordedTelemetry[]): PlaybookTraceEvent[] {
  return playbookTraces(telemetry).filter(
    (event) =>
      event.type === 'apply.started' || event.type === 'apply.finished',
  );
}

// Synthetic machine with a context-conditional jump guard plus deliberately
// non-JSON-safe context entries, for the PBRT-53 sanitize and
// excluded-to-included flip rows.
const conditionalMachine = createMachine({
  id: 'cond',
  context: () => ({
    task: undefined as string | undefined,
    note: new Error('kept note') as unknown,
    probe: (() => true) as unknown,
    lastError: undefined as unknown,
  }),
  initial: 'ready',
  on: {
    BOSS_INTERRUPT: {
      guard: ({ context, event }) =>
        (event as { targetId?: string }).targetId === 'implement' &&
        context.task !== undefined,
      target: '#cond-implement',
      reenter: true,
    },
  },
  states: {
    ready: {
      meta: meta('ready'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'implement',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
          }),
        },
      },
    },
    implement: {
      id: 'cond-implement',
      meta: roleMeta('implement', 'coder'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'implement',
          role: 'coder',
          sourceItem: 'CD-1',
          prompt: 'Do: <task>',
          task: context.task,
          result: { done: 'Finished.' },
        }),
        onDone: {
          target: 'ready',
          actions: {
            type: 'playbook.acceptedOutcome',
            params: {
              source: 'implement',
              target: 'ready',
              acceptedOutcome: 'done',
            },
          },
        },
        onError: {
          target: 'failed',
          actions: assign({ lastError: ({ event }) => event.error }),
        },
      },
    },
    awaitBossReply: {
      meta: meta('awaitBossReply'),
      tags: ['playbook.parked'],
      on: { BOSS_REPLY: { target: 'implement' } },
    },
    failed: {
      meta: meta('failed'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'implement',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
          }),
        },
      },
    },
  },
}, {
  actions: {
    'playbook.acceptedOutcome': () => undefined,
  },
});

const createConditionalRuntimeFactory = createXStatePlaybookRuntime(
  conditionalMachine,
  {
    label: 'conditional',
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
    roleStates: {
      implement: { role: 'coder', label: 'implement state' },
    },
    machineInput: () => ({}),
    entryEvent: { type: 'START', textField: 'task' },
    // The declared projection names one JSON-safe member and one that is
    // not, so the sanitize row still has something to drop.
    controlContextFields: ['task', 'note', 'probe'],
    outcomeAuthority: {
      governedPlayerStates: {
        implement: {
          done: {
            fields: {},
            repositoryDisposition: 'unchanged',
          },
        },
      },
    },
  },
);
const createConditionalRuntime = (options: Record<string, never>) =>
  createConditionalRuntimeFactory(
    governedRuntimeConstruction(options, 'factory-test'),
  );

// DR-034: the same workflow machine, whose entry action copies the entry
// text into `task`, with that member declared as the retry payload's
// source. Everything else matches `createWorkflowRuntime`, so a difference
// between the two is the declaration's doing.
const createRecoverableWorkflowRuntimeFactory = createXStatePlaybookRuntime(
  workflowMachine,
  {
    ...workflowSpec,
    label: 'recoverable-workflow',
    entryEvent: { type: 'START', textField: 'task', contextField: 'task' },
  },
);
const createRecoverableWorkflowRuntime = (
  options: WorkflowOptions,
  initialLedger: PlaybookEffectLedger = emptyPlaybookEffectLedger(),
) =>
  createRecoverableWorkflowRuntimeFactory(
    governedRuntimeConstruction(options, 'factory-test', [], initialLedger),
  );

/** A stopped call's retry on a new session (call-continuation-10, -15). */
const CONTINUED_ON_NEW_SESSION =
  "\n\nThis step's call already ran 1 exchange(s) with you in an earlier session. The repository shows it made no new commit and left no work uncommitted. What the step does outside the repository may already have been done; do not repeat it." +
  '\n\nCaptain ⟶\nGo on with the step and reply with its result.';

describe('control surface over the shared factory (DR-029 / PBRT-52 / PBRT-53)', () => {
  it('exposes describe and apply together on every factory runtime and detects a pair-less runtime distinctly', () => {
    const factoryRuntimes: PlaybookRuntime[] = [
      createWorkflowRuntime({}),
      createConditionalRuntime({}),
      createCodePlaybookRuntime(codeRuntimeConstruction()),
    ];
    for (const runtime of factoryRuntimes) {
      expect(typeof runtime.describe).toBe('function');
      expect(typeof runtime.apply).toBe('function');
    }
    // DR-022-style feature detection: the pair stays optional on the
    // contract, so a capability-less runtime remains legal and reports the
    // pair as absent — it advertises no actions and plain text delivery is
    // the only verb against it.
    const capabilityLess: PlaybookRuntime = {
      init: async () => {},
      handleBossInput: async () => {
        throw new Error('unused');
      },
      resumePlaybookCall: async () => {
        throw new Error('unused');
      },
      dispose: async () => {},
    };
    expect(capabilityLess.describe).toBeUndefined();
    expect(capabilityLess.apply).toBeUndefined();
  });

  // PBRT-52: the view's context is an artifact-authored projection, not a
  // serialization of the FSM context. An artifact that declares none exports
  // none, so a context member — including one added to the machine after the
  // artifact was linked — is private until someone names it. Allow-by-default
  // export is what let CODE's resolved roster and raw player output reach a
  // session-Captain prompt required to exclude them (CAPTAIN-9).
  it('exports no control context for a runtime that declares no projection', async () => {
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'error', error: 'agent crashed' }),
    });
    // `workflowSpec` declares no `controlContextFields`.
    const runtime = createWorkflowRuntime({ command: 'true' });
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('build the widget'));

    const view = runtime.describe!();
    // The live FSM context is full — `task`, `command`, `lastError` — and
    // the view carries none of it.
    expect(view.state.stateId).toBe('failed');
    expect(view.context).toBeUndefined();
    expect(view.lastError).toMatchObject({ message: 'agent crashed' });
    expect(view.actions.length).toBeGreaterThan(0);
    await runtime.dispose();
  });

  // Source-first standing guard. The privacy contract lives in `slc/link.md`
  // and reaches a shipped runtime only through the projection its artifact
  // declares, so an artifact that ships without one — a re-link that dropped
  // it, or a new artifact whose author never read the clause — silently
  // exposes nothing, or, if the engine default ever regressed, everything.
  // Artifacts are discovered rather than listed, so the next one is covered
  // without anyone remembering this file.
  describe('unchanged-receipt revision authority (DR-045)', () => {
    const revisionOutcomes = {
      complete: {
        fields: { evaluatedRevision: 'effect' },
        repositoryDisposition: 'unchanged',
      },
    } as const;

    it('injects the matching unchanged receipt observed HEAD into effect fields', () => {
      expect(
        reconcilePlaybookSemanticEvidence({
          outcomes: revisionOutcomes,
          semanticCandidate: { guard: 'complete' },
          finalText: 'Review complete with no unsettled findings.',
          receipt: {
            classification: 'unchanged',
            baseline: CODE_EFFECT_OBSERVATION,
            after: CODE_EFFECT_OBSERVATION,
          },
        }),
      ).toMatchObject({
        status: 'resolved',
        output: {
          guard: 'complete',
          evaluatedRevision: CODE_EFFECT_OBSERVATION.head,
        },
      });
    });

    it('keeps one-descendant effect fields on the new commit OID by authority, not name', () => {
      const after = { ...CODE_EFFECT_OBSERVATION, head: '2'.repeat(40) };
      expect(
        reconcilePlaybookSemanticEvidence({
          outcomes: {
            committed: {
              fields: { evaluatedRevision: 'effect', latestCommit: 'effect' },
              repositoryDisposition: 'one-descendant-commit',
            },
          },
          semanticCandidate: { guard: 'committed' },
          finalText: 'Committed the accepted fixes.',
          receipt: {
            classification: 'one-descendant-commit',
            baseline: CODE_EFFECT_OBSERVATION,
            after,
            commitOid: after.head,
          },
        }),
      ).toMatchObject({
        status: 'resolved',
        output: {
          guard: 'committed',
          evaluatedRevision: after.head,
          latestCommit: after.head,
        },
      });
    });

    it('fails closed when the unchanged receipt cannot prove an observed HEAD', () => {
      // An unborn or unreadable HEAD never validates as an observation, so
      // the envelope stays unresolved instead of receiving a fabricated OID.
      expect(
        reconcilePlaybookSemanticEvidence({
          outcomes: revisionOutcomes,
          semanticCandidate: { guard: 'complete' },
          finalText: 'Review complete.',
          receipt: {
            classification: 'unchanged',
            baseline: CODE_EFFECT_OBSERVATION,
            after: { ...CODE_EFFECT_OBSERVATION, head: 'null' },
          },
        }),
      ).toMatchObject({
        status: 'unresolved',
        reason: 'invalid-repository-receipt',
      });
      expect(
        reconcilePlaybookSemanticEvidence({
          outcomes: revisionOutcomes,
          semanticCandidate: { guard: 'complete' },
          finalText: 'Review complete.',
          receipt: {
            classification: 'unchanged',
            baseline: CODE_EFFECT_OBSERVATION,
          },
        }),
      ).toMatchObject({
        status: 'unresolved',
        reason: 'invalid-repository-receipt',
      });
    });

    it('accepts an unchanged-arm effect declaration and still rejects a deferred one', () => {
      expect(() =>
        createXStatePlaybookRuntime(workflowMachine, {
          ...workflowSpec,
          outcomeAuthority: {
            governedPlayerStates: {
              implement: {
                implemented: {
                  fields: { evaluatedRevision: 'effect' },
                  repositoryDisposition: 'unchanged',
                },
                needsBossReply: {
                  fields: { question: 'presentation' },
                  repositoryDisposition: 'unchanged',
                },
              },
            },
          },
        }),
      ).not.toThrow();
      expect(() =>
        createXStatePlaybookRuntime(workflowMachine, {
          ...workflowSpec,
          outcomeAuthority: {
            governedPlayerStates: {
              implement: {
                implemented: {
                  fields: { latestCommit: 'effect' },
                  repositoryDisposition: 'one-descendant-commit',
                },
                needsBossReply: {
                  fields: {
                    question: 'presentation',
                    evaluatedRevision: 'effect',
                  },
                  repositoryDisposition: 'deferred',
                },
              },
            },
          },
        }),
      ).toThrow(/may not declare effect-owned fields for deferred/);
    });
  });

  describe('linked artifacts declare their control-context projection', () => {
    const root = new URL('../', import.meta.url);
    const artifacts = referencePlaybookModules().map(
      (path) => [path, readFileSync(new URL(path, root), 'utf8')] as [string, string],
    );

    it('binds every discovered artifact to machine-backed final metadata', () => {
      const artifactPaths = artifacts.map(([path]) => path).sort();
      expect(
        maintainedArtifactFinalMetadata
          .map(({ artifactPath }) => artifactPath)
          .sort(),
      ).toEqual(artifactPaths);
    });

    it.each(artifacts)('%s declares what its control view exposes', (
      _path,
      source,
    ) => {
      // Only a shared-factory artifact carries a spec; a fat artifact owns its
      // own `describe` — or, like DECIDE, ships without the pair at all.
      if (!source.includes('createXStatePlaybookRuntime(')) return;
      expect(source).toContain('controlContextFields:');
    });

    it.each(artifacts)('%s declares its unfinished final states', (
      _path,
      source,
    ) => {
      expect(source).toContain('UNFINISHED_FINAL_STATE_IDS');
      if (!source.includes('createXStatePlaybookRuntime(')) return;
      expect(source).toContain(
        'unfinishedFinalStateIds: UNFINISHED_FINAL_STATE_IDS',
      );
    });

    it.each(maintainedArtifactFinalMetadata)(
      '$label unfinished final ids name root final states',
      ({ machine, unfinishedFinalStateIds }) => {
        const rootFinalStateIds = declaredRootFinalStateIds(machine);
        for (const stateId of unfinishedFinalStateIds) {
          expect(rootFinalStateIds.has(stateId), stateId).toBe(true);
        }
      },
    );

    // The `_internal` clause of link.md §Output, matched to what each machine
    // actually does: a playbook that calls players exposes the player
    // composer; a controller that calls none exposes no stub under that name.
    it.each(artifacts)('%s exposes the composers its machine uses', (
      path,
      source,
    ) => {
      const internal = /export const _internal = \{([\s\S]*?)\n\};/.exec(
        source,
      )?.[1];
      expect(internal).toBeDefined();
      const fsmSource = readFileSync(
        new URL(path.replace('.playbook.ts', '.fsm.ts'), root),
        'utf8',
      );
      const callsPlayers = /src:\s*['"]player['"]/.test(fsmSource);
      if (source.includes('createXStatePlaybookRuntime(') && callsPlayers) {
        expect(source).toContain('roleStates:');
      }
      expect(/compose\w*Prompt/.test(internal!)).toBe(true);
      expect(internal!.includes('composePlayerPrompt')).toBe(callsPlayers);
    });
  });

  it('refuses a projection naming a member the view surfaces first-class', () => {
    expect(() =>
      createXStatePlaybookRuntime(workflowMachine, {
        ...workflowSpec,
        controlContextFields: ['task', 'lastError'],
      }),
    ).toThrow(/controlContextFields must not name lastError/);
  });

  it('throws from describe and apply before init, during an active boundary, and after disposal', async () => {
    const fresh = createWorkflowRuntime({});
    expect(() => fresh.describe!()).toThrow(/init must be called first/);
    await expect(
      fresh.apply!({ actionId: 'jump:implement', key: 'k', signal: sigOf() }),
    ).rejects.toThrow(/init must be called first/);

    const playerStarted = deferredValue<void>();
    const playerRelease = deferredValue<PlayerResult>();
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerStarted.resolve();
        return playerRelease.promise;
      },
      callJudge: async () => '{"guard":"implemented","summary":"done"}',
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const activeTurn = runtime.handleBossInput(turn('busy work'));
    await playerStarted.promise;
    expect(() => runtime.describe!()).toThrow(
      /another runtime turn is active/,
    );
    await expect(
      runtime.apply!({
        actionId: 'jump:implement',
        key: 'held',
        signal: sigOf(),
      }),
    ).rejects.toThrow(/another runtime turn is active/);
    playerRelease.resolve({ status: 'ok', finalText: 'done' });
    await activeTurn;

    // The rejected-by-lifecycle call reached no acceptance, so its key
    // recorded nothing: a later call with it settles on the live state
    // (rejected here — the machine is terminal) instead of replaying.
    const receipt = await runtime.apply!({
      actionId: 'jump:implement',
      key: 'held',
      signal: sigOf(),
    });
    expect(receipt.disposition).toBe('rejected');

    await runtime.dispose();
    expect(() => runtime.describe!()).toThrow(/disposing or disposed/);
    await expect(
      runtime.apply!({ actionId: 'jump:implement', key: 'k2', signal: sigOf() }),
    ).rejects.toThrow(/disposing or disposed/);
  });

  it('describes side-effect free: view fields, pending question id, live jump derivation, unmoved machine', async () => {
    let playerCalls = 0;
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return { status: 'ok', finalText: 'Which database should I use?' };
      },
      callJudge: async () =>
        '{"guard":"needsBossReply"}',
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));

    // Parked at ready: the machine's own guards accept the jump, so it is
    // advertised; no retry entry outside the failure state.
    const atReady = runtime.describe!();
    expect(atReady.state.stateId).toBe('ready');
    // The view publishes what the state *means*, from the same source
    // descriptions the action labels are written from: a controller host has
    // no other grounding for a status answer, and a state id is not
    // Boss-appropriate text.
    expect(atReady.stateDescription).toBe('ready state');
    expect(atReady.actions).toEqual([
      { id: 'jump:implement', label: 'Resume from: implement state', standing: 'ready' },
    ]);
    expect(atReady.pendingQuestions).toEqual([]);
    expect(atReady.lastError).toBeUndefined();

    await runtime.handleBossInput(turn('build storage'));
    const snapshotBefore = runtime.exportSnapshot!();
    const statusCount = statuses.length;
    const telemetryCount = telemetry.length;

    const first = runtime.describe!();
    const second = runtime.describe!();
    expect(second).toEqual(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.actions)).toBe(true);
    // Side-effect free: no trace, status, or telemetry; the machine
    // snapshot is unmoved.
    expect(statuses.length).toBe(statusCount);
    expect(telemetry.length).toBe(telemetryCount);
    expect(runtime.exportSnapshot!()).toEqual(snapshotBefore);

    expect(first.state.stateId).toBe('awaitBossReply');
    expect(first.stateDescription).toBe('awaitBossReply state');
    expect(first.pendingQuestions).toEqual([
      {
        questionId: 'q-1',
        asker: { kind: 'role', roleId: 'coder' },
        question: 'Which database should I use?',
        sourceItem: 'WF-1',
      },
    ]);
    expect(first.lastError).toBeUndefined();
    expect(first.actions.map(({ id }) => id)).toEqual(['jump:implement']);
    expect(playerCalls).toBe(1);
    await runtime.dispose();
  });

  it('advertises the failure-state retry and replays exactly the recorded event with no classification call', async () => {
    let playerCalls = 0;
    const playerPrompts: string[] = [];
    const judgePrompts: string[] = [];
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerCalls += 1;
        playerPrompts.push(prompt);
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async (prompt) => {
        judgePrompts.push(prompt);
        return '{"guard":"implemented","summary":"recovered"}';
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const failedRun = await runtime.handleBossInput(turn('build the widget'));
    expect(failedRun.outcome).toBe('failed');

    const view = runtime.describe!();
    expect(view.state.stateId).toBe('failed');
    expect(view.lastError).toMatchObject({
      name: 'Error',
      message: 'agent crashed',
    });
    expect(view.actions).toEqual([
      { id: 'retry:START', label: 'Retry: implement state', standing: 'ready' },
      { id: 'jump:implement', label: 'Resume from: implement state', standing: 'ready' },
    ]);

    const judgeCallsBefore = judgePrompts.length;
    const receipt = await runtime.apply!({
      actionId: 'retry:START',
      key: 'retry-1',
      signal: sigOf(),
    });
    expect(receipt.disposition).toBe('executed');
    expect(
      receipt.disposition === 'executed' ? receipt.run.outcome : undefined,
    ).toBe('terminal');
    // The retry replayed the recorded classified event with its recorded
    // payload, and no judge call was a Boss-text classification; it continues
    // the stopped call as its next exchange (call-continuation-15), on a new
    // session since the player held no token: the step's prompt, the
    // receipt's account of the call's work, then the fixed request.
    expect(playerPrompts).toEqual([
      'Role: coder\n' + PLAYER_FINISH_INSTRUCTION + '\n\nImplement this task: build the widget',
      'Role: coder\n' + PLAYER_FINISH_INSTRUCTION + '\n\nImplement this task: build the widget' +
        CONTINUED_ON_NEW_SESSION,
    ]);
    for (const prompt of judgePrompts.slice(judgeCallsBefore)) {
      expect(prompt).not.toContain('Classify the following Boss message');
    }

    const pairs = applyTraces(telemetry);
    expect(pairs.map(({ type }) => type)).toEqual([
      'apply.started',
      'apply.finished',
    ]);
    expect(pairs[0].callId).toBe('apply-1');
    expect(pairs[1].callId).toBe('apply-1');
    expect(pairs[0].turnId).toBe(pairs[1].turnId);
    expect(pairs[0].payload).toMatchObject({
      actionId: 'retry:START',
      key: 'retry-1',
      stateId: 'failed',
    });
    expect(pairs[1].payload).toMatchObject({
      actionId: 'retry:START',
      key: 'retry-1',
      disposition: 'executed',
    });
    await runtime.dispose();
  });

  // Non-JSON in-memory context intentionally has no invocation checkpoint.
  const eventOnlyMachine = (source: typeof workflowMachine) => createMachine({
    ...source.config,
    context: (...args: any[]) => ({
      ...(typeof source.config.context === 'function' ? (source.config.context as Function)(...args) : source.config.context),
      ephemeral: () => undefined,
    }),
  } as any, source.implementations);
  const eventOnlyFactory = createXStatePlaybookRuntime(eventOnlyMachine(workflowMachine), workflowSpec);
  const eventOnlyRuntime = (options: WorkflowOptions) => eventOnlyFactory(governedRuntimeConstruction(options, 'factory-test', []));

  it('keeps foreign completed work out of a pending question recovery offer', async () => {
    const construction = governedRuntimeConstruction({}, 'factory-test');
    const capabilities = construction.hostCapabilities!;
    let ledgerOverride: PlaybookEffectLedger | undefined;
    const runtime = createWorkflowRuntimeFactory({ ...construction, hostCapabilities: {
      ...capabilities,
      effectLedger: { ...capabilities.effectLedger, snapshot: () => ledgerOverride ?? capabilities.effectLedger.snapshot() },
    } });
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'Which database should I use?' }),
      callJudge: async () => '{"guard":"needsBossReply"}',
    });
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('build storage'));
    const ledger = capabilities.effectLedger.snapshot();
    const { logicalOperationId, ...own } = ledger.boundaries.at(-1)!;
    ledgerOverride = assertPlaybookEffectLedger({ ...ledger, revision: ledger.revision + 1, boundaries: [...ledger.boundaries, {
      ...own, sequence: own.sequence + 1, boundaryId: randomUUID(), runtimeSessionId: randomUUID(), playbookId: 'foreign', sourceStateId: 'foreign-step', callId: 'foreign-call', finalText: 'Foreign private result',
    }] });
    expect(runtime.describe!().recovery?.evidence).toMatchObject({ savedPlayerText: 'Which database should I use?' });
    expect(JSON.stringify(runtime.describe!().recovery)).not.toContain('Foreign private result');
    await runtime.dispose();
  });

  it.each([true, false])('offers a retry for a refused event only with a captured step (checkpoint=%s)', async (checkpoint) => {
    let playerCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'ok', finalText: 'Which database should I use?' }
          : { status: 'error', error: 'resume crashed' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          return '{"type":"BOSS_REPLY","questionId":"q-1"}';
        }
        return '{"guard":"needsBossReply"}';
      },
    });
    const runtime = checkpoint ? createWorkflowRuntime({}) : eventOnlyRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('build storage'));
    const failedRun = await runtime.handleBossInput(turn('use sqlite'));
    expect(failedRun.outcome).toBe('failed');

    // The recorded BOSS_REPLY is refused by failed; the captured invocation
    // still retries the exact continuation, including its answer.
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('failed');
    expect(view.lastError).toMatchObject({ message: 'resume crashed' });
    expect(view.actions.map(({ id }) => id)).toEqual(checkpoint ? ['retry:START', 'jump:implement'] : ['jump:implement']);
    await runtime.dispose();
  });

  it('derives the declared failure-state retry from the persisted snapshot, identically before and after restore', async () => {
    const playerPrompts: string[] = [];
    let playerCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerCalls += 1;
        playerPrompts.push(prompt);
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"recovered"}',
    });
    const session = makeSession(ports);
    const source = createRecoverableWorkflowRuntime({});
    await source.init(session);
    const failedRun = await source.handleBossInput(turn('build the widget'));
    expect(failedRun.outcome).toBe('failed');

    const live = source.describe!().actions;
    expect(live).toEqual([
      { id: 'retry:START', label: 'Retry: implement state', standing: 'ready' },
      { id: 'jump:implement', label: 'Resume from: implement state', standing: 'ready' },
    ]);

    // DR-069 adds the interrupted invocation beside the parked machine.
    const snapshot = source.exportSnapshot!()!;
    expect(Object.keys(snapshot).sort()).toEqual([
      'delivery',
      'effectLedger',
      'failedEffectAttempt',
      'machine',
      'pendingBossQuestions',
      'playbookId',
      'recoveryCheckpoint',
      'roleResumeTokens',
      'schemaVersion',
      'sequences',
      'state',
    ]);
    expect(snapshot.effectLedger.boundaries).toHaveLength(1);
    expect(snapshot.delivery).toEqual({
      scopeId: expect.any(String),
      milestones: [],
      boundaryIds: [snapshot.effectLedger.boundaries[0]!.boundaryId],
    });
    await source.dispose();

    // A fresh process holds no recorded event, and the same action derives
    // anyway — same id, same label — and replays the same player prompt.
    const restored = createRecoverableWorkflowRuntime(
      {},
      snapshot.effectLedger,
    );
    await restored.restore!(session, snapshot);
    expect(restored.describe!().actions).toEqual(live);
    expect(restored.describeDelivery!()).toEqual({ record: snapshot.delivery });

    const receipt = await restored.apply!({
      actionId: 'retry:START',
      key: 'retry-after-restore',
      signal: sigOf(),
    });
    expect(receipt.disposition).toBe('executed');
    // call-continuation-15 / -16: the restored retry continues the same call.
    expect(playerPrompts[1]).toBe(playerPrompts[0] + CONTINUED_ON_NEW_SESSION);
    await restored.dispose();
  });

  it.each([true, false])('recovers a failure reached after a Boss reply, which the recorded event cannot (checkpoint=%s)', async (checkpoint) => {
    const makePorts = () => {
      let playerCalls = 0;
      return makeRecordingPorts({
        callPlayer: async () => {
          playerCalls += 1;
          return playerCalls === 1
            ? { status: 'ok', finalText: 'Which database should I use?' }
            : playerCalls === 2
              ? { status: 'error', error: 'resume crashed' }
              : { status: 'ok', finalText: 'Recovered.' };
        },
        callJudge: async (prompt) => {
          if (prompt.includes('Classify the following Boss message')) {
            return '{"type":"BOSS_REPLY","questionId":"q-1"}';
          }
          return playerCalls === 1
            ? '{"guard":"needsBossReply"}'
            : '{"guard":"implemented","summary":"recovered"}';
        },
      });
    };

    // The invocation checkpoint recovers even when the recorded reply is
    // not accepted by the failure state.
    const { ports: recordedPorts } = makePorts();
    const recorded = checkpoint ? createWorkflowRuntime({}) : eventOnlyRuntime({});
    await recorded.init(makeSession(recordedPorts));
    await recorded.handleBossInput(turn('build storage'));
    // At the wait the question is pending on every surface.
    expect(recorded.describe!().pendingQuestions).toHaveLength(1);
    if (checkpoint) expect(recorded.exportSnapshot!()!.pendingBossQuestions).toHaveLength(1);
    expect((await recorded.handleBossInput(turn('use sqlite'))).outcome).toBe(
      'failed',
    );
    expect(recorded.describe!().actions.map(({ id }) => id)).toEqual([
      ...(checkpoint ? ['retry:START'] : []),
      'jump:implement',
    ]);
    // The answered question the failure state retains in context is not
    // pending: the view and the snapshot agree with the gated state
    // telemetry, so a mirroring shell can settle this parked record.
    expect(recorded.describe!().pendingQuestions).toEqual([]);
    if (checkpoint) expect(recorded.exportSnapshot!()!.pendingBossQuestions).toEqual([]);
    await recorded.dispose();

    // The declared source names the entry text the machine still holds, so
    // the same failure is recoverable — and stays so across restore.
    const { ports } = makePorts();
    const session = makeSession(ports);
    const declared = createRecoverableWorkflowRuntime({});
    await declared.init(session);
    await declared.handleBossInput(turn('build storage'));
    expect((await declared.handleBossInput(turn('use sqlite'))).outcome).toBe(
      'failed',
    );
    expect(declared.describe!().actions).toEqual([
      { id: 'retry:START', label: 'Retry: implement state', standing: 'ready' },
      { id: 'jump:implement', label: 'Resume from: implement state', standing: 'ready' },
    ]);
    const snapshot = declared.exportSnapshot!()!;
    if (!checkpoint) delete snapshot.recoveryCheckpoint;
    expect(snapshot.pendingBossQuestions).toEqual([]);
    await declared.dispose();

    const restored = createRecoverableWorkflowRuntime(
      {},
      snapshot.effectLedger,
    );
    await restored.restore!(session, snapshot);
    const receipt = await restored.apply!({
      actionId: 'retry:START',
      key: 'reply-path-retry',
      signal: sigOf(),
    });
    expect(receipt.disposition).toBe(checkpoint ? 'executed' : 'rejected');
    expect(
      receipt.disposition === 'executed' ? receipt.run.outcome : undefined,
    ).toBe(checkpoint ? 'terminal' : undefined);
    await restored.dispose();
  });

  it('classifies text at a failure after an answered question, its call parked open, with no reply contract (PBRT-1, -2, -7)', async () => {
    const classifierPrompts: string[] = [];
    const classifierReplies = [
      '{"type":"BOSS_REPLY","questionId":"q-1"}',
      '{"type":"NO_ACTION"}',
      '{"type":"START"}',
    ];
    const playerPrompts: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerPrompts.push(prompt);
        return playerPrompts.length === 1
          ? { status: 'ok', finalText: 'Which database should I use?' }
          : playerPrompts.length === 2
            ? { status: 'error', error: 'resume crashed' }
            : { status: 'ok', finalText: 'Restarted.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          classifierPrompts.push(prompt);
          return classifierReplies.shift()!;
        }
        return playerPrompts.length === 1
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"implemented","summary":"restarted"}';
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('build storage'));
    expect((await runtime.handleBossInput(turn('use sqlite'))).outcome).toBe(
      'failed',
    );
    // The reply turn classified at the wait with the question presented.
    expect(classifierPrompts).toHaveLength(1);
    expect(classifierPrompts[0]).toContain('Pending Boss question:');

    // At the failure the resumed player's call is parked open, so the text
    // enters through no deterministic event: it is classified with that call
    // named and its continuation offered, while the retained question is
    // answered history that offers no reply contract.
    const talk = await runtime.handleBossInput(turn('how is it going?'));
    expect(talk.outcome).toBe('no-action');
    expect(playerPrompts).toHaveLength(2);
    expect(classifierPrompts).toHaveLength(2);
    const atFailure = classifierPrompts[1]!;
    expect(atFailure).toContain('Current state: failed');
    expect(atFailure).toMatch(/\nCall parked open: .+\n/);
    expect(atFailure).toContain('- { "type": "CONTINUE_CALL" }');
    expect(atFailure).not.toContain('Pending');
    expect(atFailure).not.toContain('BOSS_REPLY');
    expect(atFailure).not.toContain('Which database should I use?');

    // A fresh directive past the call, which the fence admits here.
    const restarted = await runtime.handleBossInput(turn('start over on pg'));
    expect(classifierPrompts).toHaveLength(3);
    expect(restarted.outcome).toBe('terminal');
    expect(playerPrompts).toHaveLength(3);
    expect(playerPrompts[2]).toContain('start over on pg');
    await runtime.dispose();
  });

  it('reserves the continuation of a call parked open: no artifact may declare it (call-continuation-11)', () => {
    const construct = (machine: typeof workflowMachine, spec: typeof workflowSpec) => () =>
      createXStatePlaybookRuntime(machine, spec)(governedRuntimeConstruction({}, 'factory-test'));
    expect(construct(workflowMachine, {
      ...workflowSpec,
      bossEvents: [{ type: 'CONTINUE_CALL', fields: {} }],
    })).toThrow('Boss event contract CONTINUE_CALL is runtime-owned');
    const declaring = createMachine({
      ...workflowMachine.config,
      on: { ...(workflowMachine.config.on as object), CONTINUE_CALL: {} },
    } as any, workflowMachine.implementations);
    expect(construct(declaring as typeof workflowMachine, workflowSpec)).toThrow(
      'machine declares the runtime-owned event CONTINUE_CALL',
    );
  });

  it('keeps the deterministic entry at a failure that leaves no call parked open (PBRT-1)', async () => {
    let classifierCalls = 0;
    const playerPrompts: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerPrompts.push(prompt);
        return playerPrompts.length === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Done.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          classifierCalls += 1;
          return '{"type":"NO_ACTION"}';
        }
        return '{"guard":"implemented","summary":"done"}';
      },
    });
    // No invocation checkpoint: the stopped call ends where it would park
    // (call-continuation-26), so no call is parked open.
    const runtime = eventOnlyRuntime({});
    await runtime.init(makeSession(ports));
    expect((await runtime.handleBossInput(turn('build it'))).outcome).toBe('failed');
    expect(runtime.describe!().actions.map(({ id }) => id)).not.toContain('retry:START');
    const restarted = await runtime.handleBossInput(turn('build it again'));
    expect(classifierCalls).toBe(0);
    expect(restarted.outcome).toBe('terminal');
    expect(playerPrompts[1]).toContain('build it again');
    await runtime.dispose();
  });

  it.each([true, false])('offers a retry without an entry payload only with a captured invocation (checkpoint=%s)', async (checkpoint) => {
    const createUnsourcedRuntime = createXStatePlaybookRuntime(checkpoint ? workflowMachine : eventOnlyMachine(workflowMachine), {
      ...workflowSpec,
      label: 'unsourced-workflow',
      // Declared, but naming a member this machine never populates.
      entryEvent: {
        type: 'START',
        textField: 'task',
        contextField: 'neverAssigned',
      },
    });
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'error', error: 'agent crashed' }),
    });
    const runtime = createUnsourcedRuntime(
      governedRuntimeConstruction({}, 'factory-test'),
    );
    await runtime.init(makeSession(ports));
    expect((await runtime.handleBossInput(turn('build it'))).outcome).toBe(
      'failed',
    );
    // The invocation checkpoint supplies the original input independently
    // of the absent entry context field; no replacement text is invented.
    expect(runtime.describe!().actions.map(({ id }) => id)).toEqual([
      ...(checkpoint ? ['retry:START'] : []),
      'jump:implement',
    ]);
    await runtime.dispose();
  });

  it('leaves an undeclared runtime with its process-local retry, absent after restore', async () => {
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'error', error: 'agent crashed' }),
    });
    const session = makeSession(ports);
    const source = createWorkflowRuntime({});
    await source.init(session);
    expect((await source.handleBossInput(turn('build it'))).outcome).toBe(
      'failed',
    );
    expect(source.describe!().actions.map(({ id }) => id)).toEqual([
      'retry:START',
      'jump:implement',
    ]);
    const snapshot = source.exportSnapshot!()!;
    // Older snapshots retain the original process-local fallback contract.
    delete snapshot.recoveryCheckpoint;
    await source.dispose();

    const restored = createWorkflowRuntime({}, snapshot.effectLedger);
    await restored.restore!(session, snapshot);
    expect(restored.describe!().actions.map(({ id }) => id)).toEqual([
      'jump:implement',
    ]);
    await restored.dispose();
  });

  it('derives context-conditional jumps from the live snapshot and sanitizes the control context', async () => {
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'error', error: 'cond agent failed' }),
    });
    const runtime = createConditionalRuntime({});
    await runtime.init(makeSession(ports));

    // Fresh ready: the jump guard requires context input the machine does
    // not yet hold, so the candidate is excluded.
    expect(runtime.describe!().actions).toEqual([]);

    const failedRun = await runtime.handleBossInput(turn('polish the docs'));
    expect(failedRun.outcome).toBe('failed');

    // The live context gained the required input: excluded flips to
    // included; the non-JSON context cannot provide an invocation checkpoint.
    const view = runtime.describe!();
    expect(view.actions).toEqual([
      { id: 'jump:implement', label: 'Resume from: implement state', standing: 'ready' },
    ]);
    // Sanitized JSON-safe context: the raw Error entry is normalized, the
    // non-JSON-safe function entry is dropped, and the first-class-surfaced
    // members (lastError, pendingBossQuestion) are omitted.
    expect(Object.keys(view.context as Record<string, unknown>)).toEqual([
      'task',
      'note',
    ]);
    expect(view.context).toMatchObject({
      task: 'polish the docs',
      note: { name: 'Error', message: 'kept note' },
    });
    expect(view.lastError).toMatchObject({
      name: 'Error',
      message: 'cond agent failed',
    });
    await runtime.dispose();
  });

  // A jump can repeat earlier work, while checkpoint retry resumes only the
  // stopped invocation. The whole-attempt fence therefore gates only the jump.
  it('fences failure-state jumps while allowing retry of a later unchanged step', async () => {
    // Commit-authorized implement state, so a resolved commit can precede the
    // failure inside the same host attempt.
    const createCommitWorkflowRuntime = createXStatePlaybookRuntime(
      workflowMachine,
      {
        ...workflowSpec,
        outcomeAuthority: {
          governedPlayerStates: {
            implement: {
              implemented: {
                fields: { summary: 'semantic' },
                repositoryDisposition: 'one-descendant-commit',
              },
              needsBossReply: {
                fields: { question: 'presentation' },
                repositoryDisposition: 'unchanged',
              },
            },
          },
        },
      },
    );
    const launch = (
      options: WorkflowOptions,
      classifications: readonly CodeEffectClassification[],
      initialLedger?: PlaybookEffectLedger,
    ) => {
      const construction = governedRuntimeConstruction(
        options,
        'factory-test',
        classifications,
        initialLedger,
      );
      const hostLedger = (
        construction.hostCapabilities as unknown as {
          effectLedger: { snapshot(): PlaybookEffectLedger };
        }
      ).effectLedger;
      return {
        runtime: createCommitWorkflowRuntime(construction),
        receipts: () =>
          hostLedger
            .snapshot()
            .boundaries.map(
              ({ physicalReceipt }) => physicalReceipt?.classification,
            ),
      };
    };

    // Fenced: implement commits and resolves, then verification fails, so the
    // failed attempt holds a boundary whose receipt is not `unchanged`.
    let fencedPlayerCalls = 0;
    const fencedJudge = vi.fn<PlaybookPorts['callJudge']>(
      async () => '{"guard":"implemented","summary":"shipped"}',
    );
    const { ports: fencedPorts } = makeRecordingPorts({
      callPlayer: async () => {
        fencedPlayerCalls += 1;
        return { status: 'ok', finalText: 'Committed the widget.' };
      },
      callJudge: fencedJudge,
    });
    const fencedSession = makeSession(fencedPorts);
    const fenced = launch({ command: 'false' }, ['one-descendant-commit']);
    await fenced.runtime.init(fencedSession);
    const failedRun = await fenced.runtime.handleBossInput(
      turn('build the widget'),
    );
    expect(failedRun).toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
    });
    expect(fenced.receipts()).toEqual(['one-descendant-commit']);
    const fencedView = fenced.runtime.describe!();
    expect(fencedView.state.stateId).toBe('failed');
    // Earlier committed work blocks jumping back, not retrying verification.
    const verificationRetry = {
      id: 'retry:step', label: 'Retry: verify state', standing: 'ready',
    };
    expect(fencedView.actions).toEqual([verificationRetry]);
    // playbook-runtime-72: a follow-up accompanies only the retry that
    // continues a player step's call, never a script step's retry.
    await expect(
      fenced.runtime.apply!({
        actionId: 'retry:step',
        key: 'retry-with-follow-up',
        signal: sigOf(),
        followUp: 'Run it again.',
      }),
    ).resolves.toEqual({
      disposition: 'rejected',
      reason: "followUp accompanies only the retry that continues a player step's call",
    });
    await expect(
      fenced.runtime.apply!({
        actionId: 'jump:implement',
        key: 'jump-fenced',
        signal: sigOf(),
      }),
    ).resolves.toMatchObject({ disposition: 'rejected' });
    expect(fencedPlayerCalls).toBe(1);
    expect(fencedJudge).toHaveBeenCalledOnce();
    expect(fenced.runtime.describe!().state.stateId).toBe('failed');

    // The persisted failed attempt keeps the jump fenced across restore.
    const snapshot = fenced.runtime.exportSnapshot!()!;
    await fenced.runtime.dispose();
    const restored = launch({ command: 'false' }, [], snapshot.effectLedger);
    await restored.runtime.restore!(fencedSession, snapshot);
    expect(restored.runtime.describe!().actions).toEqual([verificationRetry]);
    await expect(
      restored.runtime.apply!({
        actionId: 'jump:implement',
        key: 'jump-restored',
        signal: sigOf(),
      }),
    ).resolves.toMatchObject({ disposition: 'rejected' });
    await expect(restored.runtime.apply!({
      actionId: 'retry:step', key: 'retry-verification', signal: sigOf(),
    })).resolves.toMatchObject({ disposition: 'failed', run: { outcome: 'failed' } });
    expect(fencedPlayerCalls).toBe(1);
    expect(fencedJudge).toHaveBeenCalledOnce();
    await restored.runtime.dispose();

    // Open: the player errors over an `unchanged` receipt, so the whole
    // failed attempt is proven effect-free and the jump runs its target.
    let openPlayerCalls = 0;
    const { ports: openPorts } = makeRecordingPorts({
      callPlayer: async () => {
        openPlayerCalls += 1;
        return openPlayerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Committed the widget.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"shipped"}',
    });
    const open = launch({}, ['unchanged', 'one-descendant-commit']);
    await open.runtime.init(makeSession(openPorts));
    expect(
      (await open.runtime.handleBossInput(turn('build the widget'))).state
        .stateId,
    ).toBe('failed');
    expect(open.receipts()).toEqual(['unchanged']);
    expect(open.runtime.describe!().actions).toEqual([
      { id: 'retry:START', label: 'Retry: implement state', standing: 'ready' },
      {
        id: 'jump:implement',
        label: 'Resume from: implement state',
        standing: 'ready',
      },
    ]);
    const jumped = await open.runtime.apply!({
      actionId: 'jump:implement',
      key: 'jump-open',
      signal: sigOf(),
    });
    expect(jumped).toMatchObject({
      disposition: 'executed',
      run: { outcome: 'terminal', state: { stateId: 'done' } },
    });
    expect(openPlayerCalls).toBe(2);
    expect(open.receipts()).toEqual(['unchanged', 'one-descendant-commit']);
    await open.runtime.dispose();
  });

  it('finishes the apply pair aborted when the start sink cancels with the exact reason', async () => {
    // DR-036 decision 4 at the apply boundary: the pre-acceptance call may
    // still throw, but the pair finishes `aborted` with the canonical
    // rejected-before-any-effect payload, nothing latches, no receipt is
    // recorded, and the key stays free.
    const controller = new AbortController();
    const abortReason = new Error('boss cancelled the apply');
    const telemetryEvents: RecordedTelemetry[] = [];
    let armed = true;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
      callJudge: async () => '{"guard":"implemented","summary":"jumped"}',
      emitTelemetry: async (event) => {
        telemetryEvents.push({ topic: event.topic, payload: event.payload });
        const trace = event.payload as { type?: string };
        if (
          armed &&
          event.topic === 'playbook.trace' &&
          trace.type === 'apply.started'
        ) {
          armed = false;
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await expect(
      runtime.apply!({
        actionId: 'jump:implement',
        key: 'cancelled-start',
        signal: controller.signal,
      }),
    ).rejects.toBe(abortReason);
    const pairs = applyTraces(telemetryEvents);
    const finish = pairs.find((event) => event.type === 'apply.finished');
    expect(finish?.payload).toMatchObject({
      status: 'aborted',
      disposition: 'rejected',
    });
    // The key never reached acceptance and executes later with a fresh
    // signal.
    const receipt = await runtime.apply!({
      actionId: 'jump:implement',
      key: 'cancelled-start',
      signal: sigOf(),
    });
    expect(receipt.disposition).toBe('executed');
    await runtime.dispose();
  });

  it('drops a post-publication delivery rejection identical to the apply abort reason', async () => {
    // DR-036 decisions 2 and 4: the published executed receipt stands, and
    // a delivery rejection that is the apply signal's own abort reason is
    // the cancellation's evidence — never carried to poison a later
    // unrelated boundary. A distinct delivery failure still surfaces from
    // the next boundary's drain (PBRT-52).
    for (const identical of [true, false]) {
      const controller = new AbortController();
      const abortReason = new Error('boss cancelled after publication');
      const deliveryFailure = identical
        ? abortReason
        : new Error('delivery sink offline');
      let finishSeen = false;
      const { ports } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
        callJudge: async () => '{"guard":"implemented","summary":"jumped"}',
        emitTelemetry: async (event) => {
          const trace = event.payload as { type?: string };
          if (
            event.topic === 'playbook.trace' &&
            trace.type === 'apply.finished' &&
            !finishSeen
          ) {
            finishSeen = true;
            controller.abort(abortReason);
            throw deliveryFailure;
          }
        },
      });
      const runtime = createWorkflowRuntime({});
      await runtime.init(makeSession(ports));
      const receipt = await runtime.apply!({
        actionId: 'jump:implement',
        key: 'published',
        signal: controller.signal,
      });
      expect(receipt.disposition).toBe('executed');
      if (identical) {
        const next = await runtime.handleBossInput(turn(''));
        expect(next.outcome).toBe('no-action');
      } else {
        // A later boundary may coincidentally use the same object as its
        // abort reason. The already-classified delivery failure still owns
        // its original apply boundary and must not be reinterpreted under B.
        const next = new AbortController();
        next.abort(deliveryFailure);
        await expect(
          runtime.handleBossInput({ text: '', signal: next.signal }),
        ).rejects.toBe(deliveryFailure);
      }
      await runtime.dispose();
    }
  });

  it('records no receipt for keys that never reach acceptance and executes them later', async () => {
    const playerPrompts: string[] = [];
    let failStartSink = false;
    const telemetryEvents: RecordedTelemetry[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_playerId, prompt) => {
        playerPrompts.push(prompt);
        return { status: 'ok', finalText: 'done' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"jumped"}',
      emitTelemetry: async (event) => {
        telemetryEvents.push({ topic: event.topic, payload: event.payload });
        const trace = event.payload as { type?: string };
        if (
          event.topic === 'playbook.trace' &&
          trace.type === 'apply.started' &&
          failStartSink
        ) {
          failStartSink = false;
          throw new Error('start sink offline');
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));

    // Pre-acceptance abort: the call throws, records nothing, and emits no
    // trace pair.
    const preAborted = new AbortController();
    preAborted.abort(new Error('gone before start'));
    await expect(
      runtime.apply!({
        actionId: 'jump:implement',
        key: 'first',
        signal: preAborted.signal,
      }),
    ).rejects.toThrow('gone before start');
    expect(applyTraces(telemetryEvents)).toEqual([]);

    // Pre-acceptance start-sink rejection: same key, still no receipt.
    failStartSink = true;
    await expect(
      runtime.apply!({
        actionId: 'jump:implement',
        key: 'first',
        signal: sigOf(),
      }),
    ).rejects.toThrow('start sink offline');

    // The key never reached acceptance, so it may execute now — and the
    // jump event is sent with its textual fields omitted: the machine's
    // placeholder stays unsubstituted, never invented.
    const receipt = await runtime.apply!({
      actionId: 'jump:implement',
      key: 'first',
      signal: sigOf(),
    });
    expect(receipt.disposition).toBe('executed');
    expect(playerPrompts).toEqual(['Role: coder\n' + PLAYER_FINISH_INSTRUCTION + '\n\nImplement this task: <task>']);
    // slc/link.md §Playbook trace: every apply finish adds the receipt
    // disposition and carries no start-only field. Assert over *every*
    // finish in the trace — the best-effort one the start-sink rejection
    // emits included, which a disposition-filtered assertion never sees.
    const pairs = applyTraces(telemetryEvents);
    const finishes = pairs.filter((event) => event.type === 'apply.finished');
    for (const finish of finishes) {
      const payload = finish.payload as Record<string, unknown>;
      expect(payload.actionId).toBe('jump:implement');
      expect(payload.key).toBe('first');
      expect(typeof payload.disposition).toBe('string');
      expect(payload).not.toHaveProperty('stateId');
    }
    expect(
      finishes.map(
        (event) => (event.payload as { disposition?: string }).disposition,
      ),
    ).toEqual(['rejected', 'executed']);
    // The rejected-before-any-effect finish names why the call ended and
    // keeps the transport failure as its diagnostic.
    expect(finishes[0].payload).toMatchObject({
      disposition: 'rejected',
      reason: 'apply.started trace sink rejected',
      status: 'error',
      error: { message: 'start sink offline' },
    });
    // `stateId` is start-only, not merely absent everywhere.
    expect(
      pairs
        .filter((event) => event.type === 'apply.started')
        .map((event) => (event.payload as { stateId?: string }).stateId),
    ).toEqual(['ready', 'ready']);
    await runtime.dispose();
  });

  it('records no receipt for a rejected key, which executes once the action is advertised', async () => {
    let playerCalls = 0;
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"recovered"}',
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));

    // At fresh `ready` no retry is advertised: the call settles `rejected`
    // before acceptance, traces its own pair, and records nothing under
    // the key.
    const rejected = await runtime.apply!({
      actionId: 'retry:START',
      key: 'retry-later',
      signal: sigOf(),
    });
    expect(rejected).toEqual({
      disposition: 'rejected',
      reason: 'action "retry:START" is not currently advertised',
    });
    expect(playerCalls).toBe(0);

    // Drive the run into `failed`, so the retry becomes advertisable.
    await runtime.handleBossInput(turn('build the widget'));
    expect(
      runtime.describe!().actions.some(({ id }) => id === 'retry:START'),
    ).toBe(true);

    // The rejection was not final for its key: the same key revalidates
    // afresh and executes exactly once, tracing its own second pair.
    const executed = await runtime.apply!({
      actionId: 'retry:START',
      key: 'retry-later',
      signal: sigOf(),
    });
    expect(executed.disposition).toBe('executed');
    expect(playerCalls).toBe(2);

    // The executed receipt is recorded and final: a replay returns it
    // verbatim with no further execution and no new pair.
    const pairsBefore = applyTraces(telemetry).length;
    const replayed = await runtime.apply!({
      actionId: 'retry:START',
      key: 'retry-later',
      signal: sigOf(),
    });
    expect(replayed).toEqual(executed);
    expect(playerCalls).toBe(2);
    const pairs = applyTraces(telemetry);
    expect(pairs).toHaveLength(pairsBefore);
    expect(
      pairs
        .filter((event) => event.type === 'apply.finished')
        .map(
          (event) =>
            (event.payload as { disposition?: string }).disposition,
        ),
    ).toEqual(['rejected', 'executed']);
    expect(new Set(pairs.map(({ callId }) => callId)).size).toBe(2);
    await runtime.dispose();
  });

  // A rejecting `apply.finished` sink is the one settlement failure that lands
  // *after* the disposition is already on the wire. Rewriting the receipt there
  // cannot make the trace and the return agree — the trace is gone — and it
  // makes the runtime tell its only caller that work which succeeded failed,
  // irrecoverably, since an accepted receipt is final for its key. The receipt
  // stands; the delivery failure travels on the emission channel and surfaces
  // from the next public boundary that drains it.
  it('keeps the published receipt when the finish sink rejects and latches the delivery failure', async () => {
    let playerCalls = 0;
    let failFinishSink = false;
    const telemetryEvents: RecordedTelemetry[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"recovered"}',
      emitTelemetry: async (event) => {
        telemetryEvents.push({ topic: event.topic, payload: event.payload });
        const trace = event.payload as { type?: string };
        if (
          event.topic === 'playbook.trace' &&
          trace.type === 'apply.finished' &&
          failFinishSink
        ) {
          failFinishSink = false;
          throw new Error('finish sink offline');
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('build the widget'));

    failFinishSink = true;
    // Past acceptance the boundary owes a receipt and does not throw: the
    // action ran, and the caller is told so.
    const settled = await runtime.apply!({
      actionId: 'retry:START',
      key: 'crash',
      signal: sigOf(),
    });
    expect(settled.disposition).toBe('executed');
    expect(playerCalls).toBe(2);

    // The emitted disposition and the returned one are the same value — the
    // agreement PBRT-52 requires, held by construction rather than by a
    // retroactive rewrite the emitted trace could not follow.
    expect(
      applyTraces(telemetryEvents)
        .filter((event) => event.type === 'apply.finished')
        .map(
          (event) => (event.payload as { disposition?: string }).disposition,
        )
        .at(-1),
    ).toBe('executed');

    // The key is settled and final: the replayed key returns exactly the
    // settlement the caller saw, with no re-execution and no new trace pair.
    const beforeReplay = applyTraces(telemetryEvents).length;
    const replayed = await runtime.apply!({
      actionId: 'retry:START',
      key: 'crash',
      signal: sigOf(),
    });
    expect(replayed).toEqual(settled);
    expect(playerCalls).toBe(2);
    expect(applyTraces(telemetryEvents)).toHaveLength(beforeReplay);

    // The delivery failure is not swallowed either: it rides the engine's
    // standing emission-failure latch — the same channel every background
    // emission failure travels — and surfaces from the next public boundary
    // that drains it. Probed with an empty turn, which reaches the settlement
    // drain without opening a nested call boundary of its own.
    await expect(runtime.handleBossInput(turn(''))).rejects.toThrow(
      'finish sink offline',
    );
    await runtime.dispose();
  });

  // The harder half: the action runs to a clean settlement and the
  // *settlement drain* is what rejects. Before, that escaped the boundary as
  // a bare throw over a receipt that said `executed`, leaving the shell with
  // a journalled action and no outcome and a fresh key that re-runs
  // completed work on the next Boss turn. The failure now settles the
  // receipt, and the pair reports the same disposition the caller got.
  it('settles failed and traces it when the drain rejects after a clean run', async () => {
    let playerCalls = 0;
    let failTerminalTelemetry = false;
    const telemetryEvents: RecordedTelemetry[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"recovered"}',
      emitTelemetry: async (event) => {
        telemetryEvents.push({ topic: event.topic, payload: event.payload });
        // Reject the last state telemetry of an otherwise clean run, so the
        // failure is latched for the settlement drain rather than routed
        // back into the actor.
        if (
          failTerminalTelemetry &&
          event.topic === 'playbook.fsm.state' &&
          (event.payload as { to?: unknown }).to === 'done'
        ) {
          throw new Error('telemetry sink rejected');
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('build the widget'));

    failTerminalTelemetry = true;
    const settled = await runtime.apply!({
      actionId: 'retry:START',
      key: 'drain-crash',
      signal: sigOf(),
    });
    expect(settled.disposition).toBe('failed');
    expect(
      settled.disposition === 'failed' ? settled.error.message : undefined,
    ).toBe('telemetry sink rejected');
    // The run really did execute — this is the `failed`-after-effects
    // disposition, not a rejection.
    expect(playerCalls).toBe(2);
    expect(
      applyTraces(telemetryEvents)
        .filter((event) => event.type === 'apply.finished')
        .map(
          (event) => (event.payload as { disposition?: string }).disposition,
        ),
    ).toEqual(['failed']);

    failTerminalTelemetry = false;
    const replayed = await runtime.apply!({
      actionId: 'retry:START',
      key: 'drain-crash',
      signal: sigOf(),
    });
    expect(replayed).toEqual(settled);
    expect(playerCalls).toBe(2);
    await runtime.dispose();
  });

  it('folds exact pre-publication cancellation into one failed apply receipt', async () => {
    const controller = new AbortController();
    const abortReason = new Error('apply cancelled before publication');
    let playerCalls = 0;
    let abortTerminalTelemetry = false;
    const telemetryEvents: RecordedTelemetry[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"recovered"}',
      emitTelemetry: async (event) => {
        telemetryEvents.push({ topic: event.topic, payload: event.payload });
        if (
          abortTerminalTelemetry &&
          event.topic === 'playbook.fsm.state' &&
          (event.payload as { to?: unknown }).to === 'done'
        ) {
          abortTerminalTelemetry = false;
          controller.abort(abortReason);
          throw abortReason;
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('build the widget'));

    abortTerminalTelemetry = true;
    const settled = await runtime.apply!({
      actionId: 'retry:START',
      key: 'cancelled-before-publication',
      signal: controller.signal,
    });
    expect(settled).toMatchObject({
      disposition: 'failed',
      error: { message: 'apply cancelled before publication' },
    });
    expect(playerCalls).toBe(2);
    const finishes = applyTraces(telemetryEvents).filter(
      ({ type }) => type === 'apply.finished',
    );
    expect(finishes).toHaveLength(1);
    expect(finishes[0].payload).toMatchObject({ disposition: 'failed' });

    // Publication, return, and replay expose the same final receipt; the
    // exact cancellation is consumed by this apply and cannot poison a later
    // boundary.
    const replayed = await runtime.apply!({
      actionId: 'retry:START',
      key: 'cancelled-before-publication',
      signal: sigOf(),
    });
    expect(replayed).toEqual(settled);
    expect(
      applyTraces(telemetryEvents).filter(
        ({ type }) => type === 'apply.finished',
      ),
    ).toHaveLength(1);
    const next = await runtime.handleBossInput(turn(''));
    expect(next.outcome).toBe('no-action');
    await runtime.dispose();
  });

  it('settles a failed receipt when the boundary aborts mid-execution and drains cleanly', async () => {
    let playerCalls = 0;
    const applyPlayerStarted = deferredValue<void>();
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (_playerId, _prompt, signal) => {
        playerCalls += 1;
        if (playerCalls === 1) {
          return { status: 'error', error: 'agent crashed' };
        }
        applyPlayerStarted.resolve();
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        });
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('build the widget'));

    const controller = new AbortController();
    const applying = runtime.apply!({
      actionId: 'retry:START',
      key: 'aborted-apply',
      signal: controller.signal,
    });
    await applyPlayerStarted.promise;
    // apply shares the single active-boundary sentinel.
    expect(() => runtime.describe!()).toThrow(
      /another runtime turn is active/,
    );
    controller.abort(new Error('boss cancelled'));

    // Post-acceptance abort settles the receipt rather than rejecting.
    const receipt = await applying;
    expect(receipt.disposition).toBe('failed');
    expect(
      receipt.disposition === 'failed' ? receipt.error.message : undefined,
    ).toBe('boss cancelled');

    // The boundary drained cleanly: describe works again, the abort receipt
    // is replayable under its key, and no new pair is emitted for it.
    const pairCount = applyTraces(telemetry).length;
    expect(runtime.describe!().state.stateId).toBe('failed');
    const replayed = await runtime.apply!({
      actionId: 'retry:START',
      key: 'aborted-apply',
      signal: sigOf(),
    });
    expect(replayed).toEqual(receipt);
    expect(playerCalls).toBe(2);
    expect(applyTraces(telemetry)).toHaveLength(pairCount);
    await runtime.dispose();
  });

  it('settles pre-acceptance when abort lands during the apply.started emission: no effect, no receipt', async () => {
    // The pre-acceptance signal check runs before the started emission; an
    // abort that fires while that emission drains must still settle before
    // acceptance — the machine unmoved, no host call, no receipt recorded,
    // the pair finished `aborted`, and the key free to execute later.
    const controller = new AbortController();
    let playerCalls = 0;
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"recovered"}',
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        traces.push(trace);
        if (trace.type === 'apply.started') {
          controller.abort(new Error('stop inside the started emission'));
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const failedRun = await runtime.handleBossInput(turn('build the widget'));
    expect(failedRun.outcome).toBe('failed');
    const machineBefore = runtime.exportSnapshot!()!.machine;

    await expect(
      runtime.apply!({
        actionId: 'retry:START',
        key: 'window-abort',
        signal: controller.signal,
      }),
    ).rejects.toThrow('stop inside the started emission');

    expect(playerCalls).toBe(1);
    expect(runtime.describe!().state.stateId).toBe('failed');
    expect(runtime.exportSnapshot!()!.machine).toEqual(machineBefore);
    const pair = traces.filter(
      ({ type }) => type === 'apply.started' || type === 'apply.finished',
    );
    expect(pair.map(({ type, callId }) => ({ type, callId }))).toEqual([
      { type: 'apply.started', callId: 'apply-1' },
      { type: 'apply.finished', callId: 'apply-1' },
    ]);
    // slc/link.md §Playbook trace: every apply finish adds the canonical
    // receipt disposition — for a pre-acceptance abort that is `rejected`
    // (before any effect) with its reason, alongside the abort marker.
    expect(pair[1].payload).toMatchObject({
      actionId: 'retry:START',
      key: 'window-abort',
      status: 'aborted',
      error: { message: 'stop inside the started emission' },
      disposition: 'rejected',
      reason: 'aborted before acceptance',
    });
    // The start carries the state identity; the finish never does.
    expect((pair[0].payload as { stateId?: string }).stateId).toBe('failed');
    expect(pair[1].payload).not.toHaveProperty('stateId');
    // No receipt was recorded, so the same key executes once the abort is
    // gone.
    const receipt = await runtime.apply!({
      actionId: 'retry:START',
      key: 'window-abort',
      signal: sigOf(),
    });
    expect(receipt.disposition).toBe('executed');
    expect(playerCalls).toBe(2);
    // Every apply finish of the session — the aborted one and the executed
    // one — is canonical: disposition present, start-only fields absent.
    const finishes = traces.filter(({ type }) => type === 'apply.finished');
    expect(
      finishes.map(
        ({ payload }) => (payload as { disposition?: string }).disposition,
      ),
    ).toEqual(['rejected', 'executed']);
    for (const finish of finishes) {
      expect(finish.payload).not.toHaveProperty('stateId');
    }
    await runtime.dispose();
  });

  it('surfaces a finish-sink rejection over the pre-acceptance abort like the other public boundaries', async () => {
    // The abort lands while the apply.started emission drains, and the sink
    // then rejects the abort finish itself. Like the settlement drain of
    // handleBossInput/resumePlaybookCall, the latched sink failure outranks
    // the abort at the public boundary: apply rejects with the sink error,
    // still settling pre-acceptance — no execution, no receipt, the key
    // free to execute later.
    const controller = new AbortController();
    let playerCalls = 0;
    let failFinishSink = true;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return playerCalls === 1
          ? { status: 'error', error: 'agent crashed' }
          : { status: 'ok', finalText: 'Recovered.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"recovered"}',
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        const trace = event.payload as PlaybookTraceEvent;
        if (trace.type === 'apply.started') {
          controller.abort(new Error('stop inside the started emission'));
        }
        if (trace.type === 'apply.finished' && failFinishSink) {
          failFinishSink = false;
          throw new Error('finish sink offline');
        }
      },
    });
    const runtime = createWorkflowRuntime({});
    await runtime.init(makeSession(ports));
    const failedRun = await runtime.handleBossInput(turn('build the widget'));
    expect(failedRun.outcome).toBe('failed');

    await expect(
      runtime.apply!({
        actionId: 'retry:START',
        key: 'window-abort-sink',
        signal: controller.signal,
      }),
    ).rejects.toThrow('finish sink offline');

    // Still pre-acceptance: no execution, no receipt, the machine unmoved,
    // and the boundary drained cleanly for the next call.
    expect(playerCalls).toBe(1);
    expect(runtime.describe!().state.stateId).toBe('failed');
    const receipt = await runtime.apply!({
      actionId: 'retry:START',
      key: 'window-abort-sink',
      signal: sigOf(),
    });
    expect(receipt.disposition).toBe('executed');
    expect(playerCalls).toBe(2);
    await runtime.dispose();
  });

  it('drives the real CODE runtime: ControlView at failed, receipt discrimination, and idempotent replay', async () => {
    const playerScript: PlayerResult[] = [
      { status: 'error', error: 'coder is down' },
      { status: 'error', error: 'coder is down again' },
      { status: 'ok', finalText: 'Which repo should I touch?' },
    ];
    const playerCalls: { playerId: string; prompt: string }[] = [];
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (playerId, prompt) => {
        const next = playerScript.shift();
        if (!next) throw new Error('unexpected player call');
        playerCalls.push({ playerId, prompt });
        return next;
      },
      callJudge: async () => '{"guard":"needsBossReply"}',
    });
    const runtime = createCodePlaybookRuntime(codeRuntimeConstruction());
    await runtime.init(makeCodeSession(ports));

    const failedRun = await runtime.handleBossInput(turn('add a button'));
    expect(failedRun.outcome).toBe('failed');
    expect(playerCalls).toHaveLength(1);

    // ControlView on the real machine: failed leaf, normalized lastError,
    // the recorded-event retry labeled from the source state description,
    // and exactly the registered resumable targets the live guards accept.
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('failed');
    // The real artifact publishes the meaning of the state it is in, from the
    // same source description its action labels are written from. This is the
    // grounding a controller host speaks a status answer from, in place of the
    // state id it used to be handed.
    expect(view.stateDescription).toBe(
      'CODE parked after a control-plane failure and waits for Boss to restart or resume it.',
    );
    expect(view.lastError).toMatchObject({
      name: 'Error',
      message: 'coder is down',
    });
    expect(view.actions[0]).toEqual({
      id: 'retry:START_CODE',
      label:
        'Retry: Coder runs the first phase: a direct change, a new IR, ' +
        'or an existing IR\'s next unfinished task.',
      standing: 'ready',
    });
    // The root Boss interrupt into the first phase is live (the request is
    // in context); the IR-task target is not, since no IR was identified.
    expect(view.actions.map(({ id }) => id)).toEqual([
      'retry:START_CODE',
      'jump:firstPhase',
    ]);
    // PBRT-52: CODE exposes only its declared phase outcome, IR, commit, and
    // evaluated revision. The initial player failed before accepting any, so
    // the projection is empty rather than leaking caller or player-authored
    // context.
    expect(view.context).toBeUndefined();

    // A29-17 leg (c): a scripted player error mid-action settles `failed`
    // with the normalized error while its effects stay visible in traces.
    const failedReceipt = await runtime.apply!({
      actionId: 'retry:START_CODE',
      key: 'code-k1',
      signal: sigOf(),
    });
    expect(failedReceipt.disposition).toBe('failed');
    expect(
      failedReceipt.disposition === 'failed'
        ? failedReceipt.error.message
        : undefined,
    ).toBe('coder is down again');
    expect(playerCalls).toHaveLength(2);

    // A29-17 leg (a): the advertised retry from failed settles `executed`
    // with the run result.
    const executedReceipt = await runtime.apply!({
      actionId: 'retry:START_CODE',
      key: 'code-k2',
      signal: sigOf(),
    });
    expect(executedReceipt.disposition).toBe('executed');
    expect(
      executedReceipt.disposition === 'executed'
        ? executedReceipt.run
        : undefined,
    ).toMatchObject({
      outcome: 'quiescent',
      state: { stateId: 'awaitBossReply' },
    });
    expect(playerCalls).toHaveLength(3);

    // The executed action parked the real machine on its pending Boss
    // question, surfaced with its stable id; no retry outside failed.
    const parkedView = runtime.describe!();
    expect(parkedView.pendingQuestions).toEqual([
      {
        questionId: 'firstPhase',
        asker: { kind: 'role', roleId: 'coder' },
        question: 'Which repo should I touch?',
        sourceItem: 'CODE-1',
      },
    ]);
    expect(
      parkedView.actions.some(({ id }) => id.startsWith('retry:')),
    ).toBe(false);

    // A29-17 leg (b): the same actionId re-applied after the state moved on
    // settles `rejected` before any effect — snapshot unchanged, zero
    // player calls.
    const machineBefore = runtime.exportSnapshot!()!.machine;
    const rejectedReceipt = await runtime.apply!({
      actionId: 'retry:START_CODE',
      key: 'code-k3',
      signal: sigOf(),
    });
    expect(rejectedReceipt).toEqual({
      disposition: 'rejected',
      reason: 'action "retry:START_CODE" is not currently advertised',
    });
    expect(runtime.exportSnapshot!()!.machine).toEqual(machineBefore);
    expect(playerCalls).toHaveLength(3);

    // A29-17 leg (d): the repeated idempotency key returns the recorded
    // receipt with exactly one execution in total and no new trace pair.
    const pairsBeforeReplay = applyTraces(telemetry);
    const replayed = await runtime.apply!({
      actionId: 'retry:START_CODE',
      key: 'code-k2',
      signal: sigOf(),
    });
    expect(replayed).toEqual(executedReceipt);
    expect(playerCalls).toHaveLength(3);

    const pairs = applyTraces(telemetry);
    expect(pairs).toHaveLength(pairsBeforeReplay.length);
    expect(pairs.map(({ type }) => type)).toEqual([
      'apply.started',
      'apply.finished',
      'apply.started',
      'apply.finished',
      'apply.started',
      'apply.finished',
    ]);
    expect(pairs.map(({ callId }) => callId)).toEqual([
      'apply-1',
      'apply-1',
      'apply-2',
      'apply-2',
      'apply-3',
      'apply-3',
    ]);
    expect(pairs[0].payload).toMatchObject({
      actionId: 'retry:START_CODE',
      key: 'code-k1',
      stateId: 'failed',
    });
    expect(pairs[1].payload).toMatchObject({
      disposition: 'failed',
      error: { message: 'coder is down again' },
    });
    expect(pairs[3].payload).toMatchObject({ disposition: 'executed' });
    expect(pairs[4].payload).toMatchObject({ stateId: 'awaitBossReply' });
    expect(pairs[5].payload).toMatchObject({
      disposition: 'rejected',
      reason: 'action "retry:START_CODE" is not currently advertised',
    });
    // The player call executed by apply-1 traces inside that boundary.
    const applyTurnIds = new Set(
      pairs
        .map(({ turnId }) => turnId)
        .filter((turnId): turnId is number => turnId !== undefined),
    );
    const playerStarts = playbookTraces(telemetry).filter(
      (event) => event.type === 'player.call.started',
    );
    expect(
      playerStarts.filter(
        ({ turnId }) => turnId !== undefined && applyTurnIds.has(turnId),
      ),
    ).toHaveLength(2);
    await runtime.dispose();
  });

  it.each([true, false])('labels a guarded BOSS_INTERRUPT retry from its recorded targetId (checkpoint=%s)', async (checkpoint) => {
    const interruptMachine = createMachine({
      id: 'interrupt-retry',
      context: { lastError: undefined as unknown },
      initial: 'ready',
      on: {
        BOSS_INTERRUPT: [
          {
            guard: ({ event }) =>
              (event as { targetId?: string }).targetId === 'firstRoute',
            target: '#firstRoute',
          },
          {
            guard: ({ event }) =>
              (event as { targetId?: string }).targetId === 'secondRoute',
            target: '#secondRoute',
          },
        ],
      },
      states: {
        ready: {
          meta: meta('ready'),
          tags: ['playbook.parked'],
        },
        firstRoute: {
          id: 'firstRoute',
          meta: meta('firstRoute'),
          tags: ['playbook.parked'],
        },
        secondRoute: {
          id: 'secondRoute',
          meta: roleMeta('secondRoute', 'coder'),
          tags: ['playbook.busy'],
          invoke: {
            src: 'player',
            input: () => ({
              stateId: 'secondRoute',
              sourceItem: 'INTERRUPT-2',
              role: 'coder',
              prompt: 'Run the second route.',
              result: { done: 'The second route completed.' },
            }),
            onDone: {
              target: '#firstRoute',
              actions: {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'secondRoute',
                  target: 'firstRoute',
                  acceptedOutcome: 'done',
                },
              },
            },
            onError: {
              target: '#interruptFailed',
              actions: assign({
                lastError: ({ event }) => event.error,
              }),
            },
          },
        },
        failed: {
          id: 'interruptFailed',
          meta: meta('failed'),
          tags: ['playbook.parked'],
        },
      },
    },
    {
      actions: {
        'playbook.acceptedOutcome': () => undefined,
      },
    },
  );
    const createInterruptRuntime = createXStatePlaybookRuntime(
      checkpoint ? interruptMachine : eventOnlyMachine(interruptMachine as any),
      {
        label: 'interrupt-retry',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        roleStates: {
          secondRoute: { role: 'coder', label: 'secondRoute state' },
        },
        outcomeAuthority: {
          governedPlayerStates: {
            secondRoute: {
              done: {
                fields: {},
                repositoryDisposition: 'unchanged',
              },
            },
          },
        },
      },
    );
    const { ports } = makeRecordingPorts({
      callPlayer: async () => ({
        status: 'error',
        error: 'second route failed',
      }),
      callJudge: async () =>
        '{"type":"BOSS_INTERRUPT","targetId":"secondRoute"}',
    });
    const runtime = createInterruptRuntime(
      governedRuntimeConstruction({}, 'factory-test'),
    );
    await runtime.init(makeSession(ports));

    const failed = await runtime.handleBossInput(turn('take the second route'));
    expect(failed.outcome).toBe('failed');
    expect(runtime.describe!().actions).toEqual(checkpoint ? [{
      id: 'retry:step', label: 'Retry: secondRoute state', standing: 'ready',
    }] : []);
    await runtime.dispose();
  });

  it('accepts the compiled parallel DECIDE machine and rejects a malformed parallel state', () => {
    // DR-067 §1: the factory's domain admits the one parallel shape
    // gears2fsm compiles — DECIDE's independent-proposal pair constructs —
    // while a parallel state of any other shape is still rejected up front.
    // The compiled DECIDE machine passes the shape check: construction
    // proceeds to the artifact's own linked metadata, and the maintained
    // thin module constructs its factory over it.
    expect(() =>
      createXStatePlaybookRuntime(decideMachine, {
        label: 'decide-control',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      }),
    ).toThrow('decide-control roleStates must be supplied for schema 3');
    expect(createDecidePlaybookRuntime.compat).toEqual({
      artifactSchema: 3,
      runtimeAbi: RUNTIME_ABI,
    });
    const malformedMachine = createMachine({
      id: 'malformed',
      initial: 'pair',
      states: {
        pair: {
          id: 'pair',
          type: 'parallel',
          meta: meta('pair'),
          states: {
            left: {
              initial: 'working',
              states: {
                working: {
                  id: 'left',
                  tags: ['playbook.busy'],
                  meta: roleMeta('left', 'coder'),
                  invoke: { src: 'player' },
                },
                complete: { type: 'final', meta: meta('leftComplete') },
              },
            },
            right: {
              initial: 'working',
              states: {
                working: {
                  id: 'right',
                  tags: ['playbook.busy'],
                  meta: roleMeta('right', 'reviewer'),
                  invoke: { src: 'player' },
                },
                complete: { type: 'final', meta: meta('rightComplete') },
              },
            },
          },
          onDone: { target: 'done' },
        },
        done: { type: 'final', meta: meta('done') },
      },
    });
    expect(() =>
      createXStatePlaybookRuntime(malformedMachine, {
        label: 'malformed-control',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
        roleStates: {},
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      }),
    ).toThrow(
      'malformed-control parallel state pair is not the compiled parallel shape: region left must hold exactly one working leaf, one wait leaf, and one final leaf',
    );
  });

  it('rejects a non-parallel compound machine at factory construction', () => {
    // PBRT-52: a compound child used to be accepted and then silently
    // misbehave on every state-keyed gate; the factory now enforces its own
    // flat domain up front, like the parallel rejection beside it.
    const compoundMachine = createMachine({
      id: 'compounded',
      initial: 'outer',
      states: {
        outer: {
          meta: meta('outer'),
          initial: 'inner',
          states: { inner: { meta: meta('inner') } },
        },
      },
    });
    expect(() =>
      createXStatePlaybookRuntime(compoundMachine, {
        label: 'compound-control',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
        entryEvent: { type: 'START', textField: 'task' },
        roleStates: {},
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      }),
    ).toThrow(
      'compound-control declares a compound state; the shared runtime supports only flat single-region FSMs',
    );
  });

  it('rejects a flat machine whose meta.playbook.stateId differs from its state key', () => {
    const splitIdentityMachine = createMachine({
      id: 'split',
      initial: 'pause',
      states: {
        pause: {
          meta: meta('awaitBossReply'),
          tags: ['playbook.parked'],
        },
      },
    });
    expect(() =>
      createXStatePlaybookRuntime(splitIdentityMachine, {
        label: 'split-control',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
        entryEvent: { type: 'START', textField: 'task' },
        roleStates: {},
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      }),
    ).toThrow(
      'split-control state pause declares meta.playbook.stateId awaitBossReply; the shared runtime requires the playbook state id to equal the state key',
    );
  });

  it('rejects a flat machine whose state declares no meta.playbook.stateId', () => {
    // PBRT-52: every snapshot identity derives from `meta.playbook.stateId`,
    // so a state without one is identity-dead — its first entry would fail
    // the exactly-one-state-id inspection. The factory rejects it up front
    // beside the split-identity shape.
    const missingIdentityMachine = createMachine({
      id: 'missing',
      initial: 'ready',
      states: {
        ready: { tags: ['playbook.parked'] },
      },
    });
    expect(() =>
      createXStatePlaybookRuntime(missingIdentityMachine, {
        label: 'missing-control',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
        entryEvent: { type: 'START', textField: 'task' },
        roleStates: {},
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      }),
    ).toThrow(
      'missing-control state ready declares no string meta.playbook.stateId; the shared runtime derives every playbook state identity from it',
    );
  });

  it.each([
    ['no states property', createMachine({ id: 'zero' })],
    ['an empty states object', createMachine({ id: 'zero', states: {} })],
  ])('rejects a machine with %s at factory construction', (_label, machine) => {
    // PBRT-52: a zero-state machine has no playbook identity to expose —
    // its first snapshot would fail the exactly-one-state-id inspection at
    // init with a misnamed diagnostic; it fails construction instead.
    expect(() =>
      createXStatePlaybookRuntime(machine, {
        label: 'zero-control',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
        roleStates: {},
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      }),
    ).toThrow(
      'zero-control declares no root states; the shared runtime requires at least one flat playbook state',
    );
  });

  it('keeps a descriptionless state fully usable, omitting only its description', async () => {
    // PBRT-52 / slc/link.md: description is optional — a state declaring
    // none normalizes, activates, and settles like any other, merely
    // carrying no `stateDescription`; it must not fail activation or wedge
    // the runtime.
    const machine = createMachine({
      id: 'bare',
      context: () => ({ task: undefined as string | undefined }),
      initial: 'ready',
      states: {
        ready: {
          meta: { playbook: { stateId: 'ready' } },
          tags: ['playbook.parked'],
          on: { START: 'work' },
        },
        work: {
          meta: { playbook: { stateId: 'work' } },
          tags: ['playbook.parked'],
        },
      },
    });
    const runtime = createXStatePlaybookRuntime(machine, {
      label: 'bare-control',
      compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
      entryEvent: { type: 'START', textField: 'task' },
      roleStates: {},
      outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
    })(governedRuntimeConstruction({}, 'factory-test'));
    const { ports } = makeRecordingPorts();
    await runtime.init(makeSession(ports));
    const idle = await runtime.handleBossInput(turn(''));
    expect(idle.outcome).toBe('no-action');
    expect(idle.state.stateId).toBe('ready');
    const view = runtime.describe!();
    expect(view.stateDescription).toBeUndefined();
    const entered = await runtime.handleBossInput(turn('go'));
    expect(entered.state.stateId).toBe('work');
    // The runtime stays usable — no boundary wedge, and disposal works.
    const again = await runtime.handleBossInput(turn(''));
    expect(again.outcome).toBe('no-action');
    await runtime.dispose();
  });

  it('rejects init with the original error when the initial entry action throws', async () => {
    // DR-036 decision 7 / slc/link.md §Session lifecycle: a startup actor
    // error is part of `init` — the boundary rejects with the original
    // error after the failed-start cleanup (one best-effort
    // session.disposed after the attempted session.started) and a fresh
    // init attempt is permitted.
    const boom = new Error('entry exploded');
    let arm = true;
    const machine = createMachine({
      id: 'boomInit',
      initial: 'ready',
      states: {
        ready: {
          meta: meta('ready'),
          tags: ['playbook.parked'],
          entry: () => {
            if (arm) throw boom;
          },
        },
      },
    });
    const traces: PlaybookTraceEvent[] = [];
    const { ports } = makeRecordingPorts({
      emitTelemetry: async (event) => {
        if (event.topic !== 'playbook.trace') return;
        traces.push(event.payload as PlaybookTraceEvent);
      },
    });
    const runtime = createXStatePlaybookRuntime(machine, {
      label: 'boom-init',
      compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
      roleStates: {},
      outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
    })(governedRuntimeConstruction({}, 'factory-test'));
    await expect(runtime.init(makeSession(ports))).rejects.toBe(boom);
    expect(traces.map(({ type }) => type)).toContain('session.disposed');
    // The failed binding is cleared; a fresh init succeeds.
    arm = false;
    await runtime.init(makeSession(ports));
    const idle = await runtime.handleBossInput(turn(''));
    expect(idle.outcome).toBe('no-action');
    await runtime.dispose();
  });
});

// Round-7 finding 4, producer half. PBRT-52 already required every action
// label to be "written from the source state descriptions"; both derivation
// families quietly fell back to an identifier when no description existed —
// the jump to its own target id, the retry to the target id and then to the
// FSM event type. That defeats the substitution the label exists for: the
// controller host names an executed or refused action by its label precisely
// so no identifier is spoken (CAPTAIN-34), so a label that *is* an identifier
// makes the substitution a no-op.
describe('action labels never fall back to an identifier (PBRT-52)', () => {
  it('does not advertise a jump whose target publishes no description', async () => {
    const jumpMachine = createMachine({
      id: 'jm',
      initial: 'ready',
      on: {
        BOSS_INTERRUPT: [
          {
            guard: ({ event }) =>
              (event as { targetId?: string }).targetId === 'described',
            target: '#described',
          },
          {
            guard: ({ event }) =>
              (event as { targetId?: string }).targetId === 'undescribed',
            target: '#undescribed',
          },
        ],
      },
      states: {
        ready: { meta: meta('ready') },
        awaitBossReply: {
          meta: meta('awaitBossReply'),
          on: {
            BOSS_REPLY: [{ target: '#described' }, { target: '#undescribed' }],
          },
        },
        described: { id: 'described', meta: meta('described') },
        // A resumable target whose source declares no description at all —
        // identity is still mandatory (PBRT-52's flat-domain guard).
        undescribed: {
          id: 'undescribed',
          meta: { playbook: { stateId: 'undescribed' } },
        },
      },
    });
    const createJump = createXStatePlaybookRuntime(jumpMachine, {
      label: 'jump',
      compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: () => ({}),
      roleStates: {},
      outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
    });
    const { ports } = makeRecordingPorts();
    const runtime = createJump(
      governedRuntimeConstruction({}, 'factory-test'),
    );
    await runtime.init(makeSession(ports));

    // Both targets are registered resumable states and the live snapshot
    // accepts both jump events; only the described one is advertised.
    expect(resumableStateIdsFromMachine(jumpMachine)).toEqual(
      new Set(['described', 'undescribed']),
    );
    const view = runtime.describe!();
    expect(view.actions).toEqual([
      { id: 'jump:described', label: 'Resume from: described state', standing: 'ready' },
    ]);
    await runtime.dispose();
  });

  it('offers no retry without an invocation checkpoint', async () => {
    const retryMachine = createMachine({
      id: 'rm',
      initial: 'ready',
      states: {
        ready: { meta: meta('ready'), on: { START: 'failed' } },
        failed: {
          meta: meta('failed'),
          tags: ['playbook.parked'],
          on: { START: 'plain' },
        },
        // The state the retry re-enters publishes no description, so the
        // only names available for it are its own id and the replayed event
        // type — identity itself stays mandatory (PBRT-52).
        plain: { meta: { playbook: { stateId: 'plain' } } },
      },
    });
    const createRetry = createXStatePlaybookRuntime(retryMachine, {
      label: 'retry',
      compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: () => ({}),
      roleStates: {},
      entryEvent: { type: 'START', textField: 'task' },
      outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
    });
    const { ports } = makeRecordingPorts();
    const runtime = createRetry(
      governedRuntimeConstruction({}, 'factory-test'),
    );
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('do the thing'));

    const view = runtime.describe!();
    expect(view.state.stateId).toBe('failed');
    expect(view.actions).toEqual([]);
    await runtime.dispose();
  });
});

describe('pre-existing changes in an effect-authorized prompt (DR-062)', () => {
  const PRE_EXISTING_RULE =
    "> Leave them exactly as they are unless the task or the Boss's request requires building on them; never revert or delete them; when you commit any of them, name them in your final report.";

  const fileIdentity = (content: string) =>
    Object.freeze({ kind: 'file', mode: '100644', content });

  // The porcelain-v2 record shapes the repository observer projects: `xy`
  // carries the index state first and the worktree state second.
  const stagedEntry = () =>
    Object.freeze({
      kind: 'ordinary',
      xy: 'M.',
      submodule: 'N...',
      headMode: '100644',
      indexMode: '100644',
      worktreeMode: '100644',
      headOid: '1'.repeat(40),
      indexOid: '2'.repeat(40),
    });

  const modifiedEntry = (content: string) =>
    Object.freeze({
      kind: 'ordinary',
      xy: '.M',
      submodule: 'N...',
      headMode: '100644',
      indexMode: '100644',
      worktreeMode: '100644',
      headOid: '1'.repeat(40),
      indexOid: '1'.repeat(40),
      worktree: fileIdentity(content),
    });

  const untrackedEntry = (content: string) =>
    Object.freeze({ kind: 'untracked', worktree: fileIdentity(content) });

  const observationWith = (
    projection: Readonly<Record<string, unknown>>,
  ): PlaybookRepositoryObservation =>
    Object.freeze({
      ...CODE_EFFECT_OBSERVATION,
      projection: Object.freeze(projection),
      projectionDigest: `sha256:${createHash('sha256')
        .update(JSON.stringify(projection))
        .digest('hex')}`,
    }) as unknown as PlaybookRepositoryObservation;

  async function firstCoderPrompt(
    baselineObservation: PlaybookRepositoryObservation,
  ): Promise<string> {
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async () => ({
        status: 'ok',
        finalText: 'Implemented and verified.',
      }),
      callJudge: async () => '{"guard":"directCommit"}',
      callPlaybook: async () => ({
        state: 'suspended',
        childSessionId: 'review-suspended',
      }),
    });
    const runtime = createCodePlaybookRuntime(
      codeRuntimeConstruction(['one-descendant-commit'], baselineObservation),
    );
    await runtime.init(makeCodeSession(ports));
    await runtime.handleBossInput(turn('Fix it.'));
    const started = telemetry
      .map(({ payload }) => payload as PlaybookTraceEvent)
      .find(({ type }) => type === 'player.call.started');
    await runtime.dispose();
    const prompt = (started?.payload as { prompt?: string } | undefined)
      ?.prompt;
    if (typeof prompt !== 'string') {
      throw new Error('expected a recorded player.call.started prompt');
    }
    return prompt;
  }

  it('ends an effect-authorized call prompt with the baseline block', async () => {
    const prompt = await firstCoderPrompt(
      observationWith({
        'src/staged.ts': stagedEntry(),
        'src/modified.ts': modifiedEntry('work in progress'),
        'notes/seed.md': untrackedEntry('seed'),
      }),
    );

    expect(prompt).toContain('Fix it.');
    expect(prompt.endsWith(`\n\n${[
      '> Uncommitted changes present before this call, belonging to the Boss:',
      '> - staged: src/staged.ts',
      '> - modified: src/modified.ts',
      '> - untracked: notes/seed.md',
      PRE_EXISTING_RULE,
    ].join('\n')}`)).toBe(true);
  });

  it('adds nothing for an empty baseline projection', async () => {
    const prompt = await firstCoderPrompt(CODE_EFFECT_OBSERVATION);
    expect(prompt).not.toContain('Uncommitted changes present before this call');
  });

  it('names 40 paths and the remainder count for a larger baseline', async () => {
    const projection: Record<string, unknown> = {};
    for (let index = 0; index < 5; index += 1) {
      projection[`staged/${String(index).padStart(2, '0')}.ts`] = stagedEntry();
    }
    for (let index = 0; index < 40; index += 1) {
      projection[`work/${String(index).padStart(2, '0')}.ts`] =
        modifiedEntry(`draft ${index}`);
    }
    const prompt = await firstCoderPrompt(observationWith(projection));

    const block = prompt.slice(
      prompt.indexOf('> Uncommitted changes present before this call'),
    );
    const lines = block.split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe(
      `> - staged: ${Array.from({ length: 5 }, (_value, index) =>
        `staged/${String(index).padStart(2, '0')}.ts`,
      ).join(', ')}`,
    );
    expect(lines[2]).toBe(
      `> - modified: ${Array.from({ length: 35 }, (_value, index) =>
        `work/${String(index).padStart(2, '0')}.ts`,
      ).join(', ')}, … and 5 more`,
    );
    expect(lines[3]).toBe(PRE_EXISTING_RULE);
    expect(block).not.toContain('work/35.ts');
  });

  it('adds nothing to a call declared exclusively unchanged', async () => {
    const prompts: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_role, prompt) => {
        prompts.push(prompt);
        return { status: 'ok', finalText: '{"summary":"done"}' };
      },
      callJudge: async () => '{"outcome":"implemented","summary":"done"}',
    });
    const runtime = createWorkflowRuntime(
      {},
      emptyPlaybookEffectLedger(),
      observationWith({
        'src/modified.ts': modifiedEntry('work in progress'),
        'notes/seed.md': untrackedEntry('seed'),
      }),
    );
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('do the thing'));
    await runtime.dispose();

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).not.toContain(
      'Uncommitted changes present before this call',
    );
  });
});

// ---------------------------------------------------------------------------
// DR-063 §1/§2: every parked failure carries a structured cause, decided where
// the failure was decided and published wherever the error is published — the
// failed state's status data, the transition and settled-input telemetry, the
// control view, and the exported snapshot a restart reads.
// ---------------------------------------------------------------------------

describe('parked failure causes over the shared factory (DR-063)', () => {
  type Cause = NonNullable<
    NonNullable<ReturnType<NonNullable<PlaybookRuntime['describe']>>['lastError']>['cause']
  >;

  const publishedCauses = (
    runtime: PlaybookRuntime,
    telemetry: readonly RecordedTelemetry[],
    statuses: readonly RecordedStatus[],
    run: PlaybookRunResult,
  ): {
    view?: Cause;
    status?: Cause;
    transition?: Cause;
    settled?: Cause;
    run?: Cause;
  } => {
    const traces = telemetry
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload as PlaybookTraceEvent);
    const failedTransition = traces
      .filter(({ type }) => type === 'fsm.transition')
      .map(({ payload }) => payload as { lastError?: { cause?: Cause } })
      .findLast(({ lastError }) => lastError !== undefined);
    const settled = traces
      .filter(({ type }) => type === 'boss.input.settled')
      .map(({ payload }) => payload as { error?: { cause?: Cause } })
      .at(-1);
    const failedStatus = statuses.findLast(({ message }) =>
      message.startsWith('◆ workflow failed'),
    );
    return {
      view: runtime.describe?.().lastError?.cause,
      status: (failedStatus?.data as { lastError?: { cause?: Cause } })
        ?.lastError?.cause,
      transition: failedTransition?.lastError?.cause,
      settled: settled?.error?.cause,
      run: 'error' in run ? run.error?.cause : undefined,
    };
  };

  it('names a rejected player port, with the code the port reported', async () => {
    const rejection = Object.assign(new Error('coder is down'), {
      code: 'ECONNRESET',
    });
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        throw rejection;
      },
    });
    const runtime = createCodePlaybookRuntime(codeRuntimeConstruction());
    await runtime.init(makeCodeSession(ports));
    // A thrown port is a control-plane error, so the boundary rejects rather
    // than settling; the cause travels on the error either way.
    const failure = await runtime
      .handleBossInput(turn('add a button'))
      .catch((error: unknown) => error);

    expect(normalizeError(failure).cause).toEqual({
      code: 'player-failed',
      evidence: {
        roleId: 'coder',
        error: { name: 'Error', message: 'coder is down' },
        errorCode: 'ECONNRESET',
      },
    });
    await runtime.dispose();
  });

  it('names a non-`ok` player result by the role that reported it', async () => {
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'error', error: 'coder refused' }),
    });
    const runtime = createCodePlaybookRuntime(codeRuntimeConstruction());
    await runtime.init(makeCodeSession(ports));
    const run = await runtime.handleBossInput(turn('add a button'));

    const cause: Cause = {
      code: 'player-failed',
      evidence: {
        roleId: 'coder',
        error: { name: 'Error', message: 'coder refused' },
      },
    };
    expect(publishedCauses(runtime, telemetry, statuses, run)).toMatchObject({
      view: cause,
      status: cause,
      transition: cause,
      settled: cause,
      run: cause,
    });
    await runtime.dispose();
  });

  it.each([
    ['provider refused the control call', new Error('provider refused the control call')],
    ['Unknown error', undefined],
    ['Unknown error', null],
  ])('names a refused adjudication a judge failure, with its transport error (%s, %s)', async (message, thrown) => {
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlayer: async () => ({
        status: 'ok',
        finalText: `Commit: ${'2'.repeat(40)}`,
      }),
      callJudge: async () => {
        throw thrown;
      },
    });
    const runtime = createCodePlaybookRuntime(
      codeRuntimeConstruction(['one-descendant-commit']),
    );
    await runtime.init(makeCodeSession(ports));
    const run = await runtime.handleBossInput(turn('add a button'));

    const cause: Cause = {
      code: 'judge-failed',
      evidence: {
        reason: 'judge transport failed',
        error: { name: 'Error', message },
      },
    };
    expect(publishedCauses(runtime, telemetry, statuses, run)).toMatchObject({
      view: cause,
      transition: cause,
    });
    expect(runtime.describe!().lastError).toMatchObject({ message });
    expect(
      playbookTraces(telemetry).findLast(({ type }) => type === 'judge.call.finished')
        ?.payload,
    ).toMatchObject({ status: 'error', error: { message } });
    await runtime.dispose();
  });

  it('reads a governed disposition mismatch from the receipt the host proved', async () => {
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'ok', finalText: 'Implemented it.' }),
      // The arm claims a commit; the host's receipt proves none was made.
      callJudge: async () => '{"guard":"directCommit"}',
    });
    const runtime = createCodePlaybookRuntime(codeRuntimeConstruction());
    await runtime.init(makeCodeSession(ports));
    const run = await runtime.handleBossInput(turn('add a button'));

    const published = publishedCauses(runtime, telemetry, statuses, run);
    expect(published.transition).toMatchObject({
      code: 'commit-missing',
      evidence: {
        required: 'one-descendant-commit',
        observed: 'unchanged',
        baselineHead: CODE_EFFECT_OBSERVATION.head,
        afterHead: CODE_EFFECT_OBSERVATION.head,
        paths: { uncommitted: [] },
      },
    });
    await runtime.dispose();
  });

  it("carries a nested playbook's failure with the child's own cause", async () => {
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlaybook: async () => ({
        state: 'settled' as const,
        result: {
          status: 'error' as const,
          playbookId: 'child',
          childSessionId: 'child-session-1',
          error: {
            name: 'Error',
            message: 'the child coder is down',
            cause: {
              code: 'player-failed' as const,
              evidence: {
                roleId: 'coder',
                error: { name: 'Error', message: 'the child coder is down' },
              },
            },
          },
        },
      }),
    });
    const runtime = createNestedRuntime({});
    await runtime.init(makeSession(ports));
    const run = await runtime.handleBossInput(turn('do it'));

    expect(run.outcome).toBe('failed');
    const cause: Cause = {
      code: 'child-failed',
      evidence: {
        playbookId: 'child',
        cause: {
          code: 'player-failed',
          evidence: {
            roleId: 'coder',
            error: { name: 'Error', message: 'the child coder is down' },
          },
        },
      },
    };
    expect(publishedCauses(runtime, telemetry, statuses, run)).toMatchObject({
      view: cause,
      transition: cause,
      settled: cause,
      run: cause,
    });
    await runtime.dispose();
  });

  it('names an aborted turn an abort rather than a defect', async () => {
    const controller = new AbortController();
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        controller.abort(new Error('Boss stopped the turn'));
        throw controller.signal.reason;
      },
    });
    const runtime = createCodePlaybookRuntime(codeRuntimeConstruction());
    await runtime.init(makeCodeSession(ports));
    const run = await runtime.handleBossInput({
      text: 'add a button',
      signal: controller.signal,
    });

    expect(run.outcome).toBe('aborted');
    // The abort reason itself carries the cause, so a leaf that parks on it
    // publishes `aborted` instead of an invented defect.
    expect(runtime.describe!().lastError?.cause).toEqual({
      code: 'aborted',
      evidence: {},
    });
    await runtime.dispose();
  });

  it('names an aborted player result an abort rather than a failure', async () => {
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callPlayer: async () => ({ status: 'aborted' }),
    });
    const runtime = createCodePlaybookRuntime(codeRuntimeConstruction());
    await runtime.init(makeCodeSession(ports));
    const run = await runtime.handleBossInput(turn('add a button'));

    expect(run.outcome).toBe('failed');
    const cause: Cause = { code: 'aborted', evidence: {} };
    expect(publishedCauses(runtime, telemetry, statuses, run)).toEqual({
      view: cause,
      status: cause,
      transition: cause,
      settled: cause,
      run: cause,
    });
    await runtime.dispose();
  });

  it('names an aborted Captain result at a direct-Captain state an abort rather than a defect', async () => {
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callCaptain: async () => ({
        status: 'aborted',
        error: 'aborted by the Boss',
      }),
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    const run = await runtime.handleBossInput(turn('release timing'));

    expect(run.outcome).toBe('failed');
    expect(run.state.stateId).toBe('failed');
    expect('error' in run ? run.error?.message : undefined).toBe(
      'aborted by the Boss',
    );
    const cause: Cause = { code: 'aborted', evidence: {} };
    expect(publishedCauses(runtime, telemetry, statuses, run)).toEqual({
      view: cause,
      status: cause,
      transition: cause,
      settled: cause,
      run: cause,
    });
    await runtime.dispose();
  });

  it("names an aborted Captain result at the compiled Captain's own decision an abort rather than a defect", async () => {
    let submissions = 0;
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callCaptain: async () => ({
        status: 'aborted',
        error: 'aborted by the Boss',
      }),
    });
    const runtime = createCaptainPlaybookRuntime({
      enabledPlaybooks: [],
      controller: {
        submit: async () => {
          submissions += 1;
          throw new Error('no decision was made to submit');
        },
      },
    });
    await runtime.init({ ...makeSession(ports), playbookId: 'captain' });
    const run = await runtime.handleBossInput(turn('how is it going?'));

    expect(submissions).toBe(0);
    expect(run.outcome).toBe('failed');
    expect(run.state.stateId).toBe('failed');
    expect('error' in run ? run.error?.message : undefined).toBe(
      'aborted by the Boss',
    );
    expect(
      telemetry
        .filter(({ topic }) => topic === 'playbook.trace')
        .map(({ payload }) => payload as PlaybookTraceEvent)
        .filter(({ type }) => type === 'fsm.transition')
        .map(({ payload }) => payload as { from?: string; to?: string })
        .at(-1),
    ).toMatchObject({ from: 'deciding', to: 'failed' });
    const cause: Cause = { code: 'aborted', evidence: {} };
    // The compiled Captain schedules its own `◆ failed` status line in place
    // of the factory's `◆ workflow failed` one.
    const { view, transition, settled, run: result } = publishedCauses(
      runtime,
      telemetry,
      statuses,
      run,
    );
    const failedStatus = statuses.findLast(
      ({ message }) => message === '◆ failed',
    );
    expect({
      view,
      status: (failedStatus?.data as { lastError?: { cause?: Cause } })
        ?.lastError?.cause,
      transition,
      settled,
      run: result,
    }).toEqual({
      view: cause,
      status: cause,
      transition: cause,
      settled: cause,
      run: cause,
    });
    await runtime.dispose();
  });

  it.each([
    ['a direct-Captain state', 'settles the call aborted', 'direct', 'resolve'],
    ['a direct-Captain state', "rejects with the signal's reason", 'direct', 'reject'],
    ["the compiled Captain's own decision", 'settles the call aborted', 'compiled', 'resolve'],
    ["the compiled Captain's own decision", "rejects with the signal's reason", 'compiled', 'reject'],
  ] as const)(
    'names a turn aborted at %s an abort when the host then %s',
    async (_place, _settlement, fixture, settle) => {
      const controller = new AbortController();
      let submissions = 0;
      const { ports, telemetry, statuses } = makeRecordingPorts({
        callCaptain: async () => {
          controller.abort(new Error('aborted by the Boss'));
          if (settle === 'reject') throw controller.signal.reason;
          return { status: 'aborted', error: 'aborted by the Boss' };
        },
      });
      const runtime =
        fixture === 'direct'
          ? createCaptainRuntime({})
          : createCaptainPlaybookRuntime({
              enabledPlaybooks: [],
              controller: {
                submit: async () => {
                  submissions += 1;
                  throw new Error('no decision was made to submit');
                },
              },
            });
      await runtime.init(
        fixture === 'direct'
          ? makeSession(ports)
          : { ...makeSession(ports), playbookId: 'captain' },
      );
      const run = await runtime.handleBossInput({
        text: 'how is it going?',
        signal: controller.signal,
      });

      expect(submissions).toBe(0);
      expect(run.outcome).toBe('aborted');
      expect(run.state.stateId).toBe('failed');
      const traces = telemetry
        .filter(({ topic }) => topic === 'playbook.trace')
        .map(({ payload }) => payload as PlaybookTraceEvent);
      expect(
        traces
          .filter(({ type }) => type === 'fsm.transition')
          .map(({ payload }) => payload as { from?: string; to?: string })
          .at(-1),
      ).toMatchObject(
        fixture === 'direct'
          ? { to: 'failed' }
          : { from: 'deciding', to: 'failed' },
      );
      expect(
        traces
          .filter(({ type }) => type === 'captain.call.finished')
          .map(({ payload }) => (payload as { status?: string }).status),
      ).toEqual(['aborted']);
      const cause: Cause = { code: 'aborted', evidence: {} };
      const published = publishedCauses(runtime, telemetry, statuses, run);
      // The compiled Captain schedules its own `◆ failed` status line in place
      // of the factory's `◆ workflow failed` one.
      const status =
        fixture === 'direct'
          ? published.status
          : (
              statuses.findLast(({ message }) => message === '◆ failed')
                ?.data as { lastError?: { cause?: Cause } } | undefined
            )?.lastError?.cause;
      expect({ ...published, status }).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        settled: cause,
        run: cause,
      });
      await runtime.dispose();
    },
  );

  it.each([
    ['its started-trace sink', 'sink', 0, ['aborted'], []],
    ['its entry, before the host call begins', 'entry', 0, [], []],
    ['its output adjudication', 'adjudication', 1, ['ok'], ['aborted']],
  ] as const)(
    'names a turn aborted at a direct-Captain state in %s an abort',
    async (_place, placement, hostCalls, captainFinishes, judgeFinishes) => {
      const controller = new AbortController();
      const stop = (): never => {
        controller.abort(new Error('aborted by the Boss'));
        throw controller.signal.reason;
      };
      let captainCalls = 0;
      const recording = makeRecordingPorts({
        callCaptain: async () => {
          captainCalls += 1;
          return { status: 'ok', finalText: 'Ship it on Tuesday.' };
        },
        callJudge: async () =>
          placement === 'adjudication' ? stop() : '{"guard":"final"}',
      });
      const { telemetry, statuses } = recording;
      const ports: PlaybookPorts = {
        ...recording.ports,
        emitTelemetry: async (event) => {
          await recording.ports.emitTelemetry(event);
          if (event.topic !== 'playbook.trace') return;
          const trace = event.payload as PlaybookTraceEvent;
          if (placement === 'sink' && trace.type === 'captain.call.started') {
            stop();
          }
          if (
            placement === 'entry' &&
            trace.type === 'fsm.transition' &&
            (trace.payload as { to?: string }).to === 'decide'
          ) {
            controller.abort(new Error('aborted by the Boss'));
          }
        },
      };
      const runtime = createCaptainRuntime({});
      await runtime.init(makeSession(ports));
      const run = await runtime.handleBossInput({
        text: 'release timing',
        signal: controller.signal,
      });

      expect(captainCalls).toBe(hostCalls);
      expect(run.outcome).toBe('aborted');
      expect(run.state.stateId).toBe('failed');
      const finishes = (type: string) =>
        telemetry
          .filter(({ topic }) => topic === 'playbook.trace')
          .map(({ payload }) => payload as PlaybookTraceEvent)
          .filter((trace) => trace.type === type)
          .map(({ payload }) => (payload as { status?: string }).status);
      expect(finishes('captain.call.finished')).toEqual(captainFinishes);
      expect(finishes('judge.call.finished')).toEqual(judgeFinishes);
      const cause: Cause = { code: 'aborted', evidence: {} };
      expect(publishedCauses(runtime, telemetry, statuses, run)).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        settled: cause,
        run: cause,
      });
      await runtime.dispose();
    },
  );

  it.each([
    ['its started-trace sink', 'sink', 0],
    ['the host call, settled aborted', 'resolve', 1],
    ["the host call, rejected with the signal's reason", 'reject', 1],
  ] as const)(
    'names a turn aborted at a player call in %s an abort',
    async (_place, placement, hostCalls) => {
      const controller = new AbortController();
      const stop = (): never => {
        controller.abort(new Error('aborted by the Boss'));
        throw controller.signal.reason;
      };
      let playerCalls = 0;
      const recording = makeRecordingPorts({
        callPlayer: async () => {
          playerCalls += 1;
          if (placement === 'reject') stop();
          controller.abort(new Error('aborted by the Boss'));
          return { status: 'aborted' };
        },
      });
      const { telemetry, statuses } = recording;
      const ports: PlaybookPorts = {
        ...recording.ports,
        emitTelemetry: async (event) => {
          await recording.ports.emitTelemetry(event);
          if (
            placement === 'sink' &&
            event.topic === 'playbook.trace' &&
            (event.payload as PlaybookTraceEvent).type === 'player.call.started'
          ) {
            stop();
          }
        },
      };
      const runtime = createCodePlaybookRuntime(codeRuntimeConstruction());
      await runtime.init(makeCodeSession(ports));
      const run = await runtime.handleBossInput({
        text: 'add a button',
        signal: controller.signal,
      });

      expect(playerCalls).toBe(hostCalls);
      expect(run.outcome).toBe('aborted');
      expect(
        telemetry
          .filter(({ topic }) => topic === 'playbook.trace')
          .map(({ payload }) => payload as PlaybookTraceEvent)
          .filter(({ type }) => type === 'player.call.finished')
          .map(({ payload }) => (payload as { status?: string }).status),
      ).toEqual(['aborted']);
      const cause: Cause = { code: 'aborted', evidence: {} };
      expect(publishedCauses(runtime, telemetry, statuses, run)).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        settled: cause,
        run: cause,
      });
      await runtime.dispose();
    },
  );

  it('names a turn aborted while its script runs an abort', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playbook-script-cause-'));
    let scriptPid: number | undefined;
    try {
      const controller = new AbortController();
      const { ports, telemetry, statuses } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: 'done' }),
        callJudge: async () => '{"guard":"implemented","summary":"ok"}',
      });
      const runtime = createWorkflowRuntime({
        command: `echo $$ > ${dir}/script.pid; exec sleep 30`,
      });
      await runtime.init(makeSession(ports));
      const pending = runtime.handleBossInput({
        text: 'run the script',
        signal: controller.signal,
      });
      // A script announces nothing before it exits, so the command itself
      // reports that it is running.
      for (let attempt = 0; scriptPid === undefined; attempt += 1) {
        if (attempt === 200) throw new Error('script.pid was never written');
        await new Promise((tick) => setTimeout(tick, 25));
        const text = await readFile(join(dir, 'script.pid'), 'utf8').catch(
          () => '',
        );
        const pid = Number.parseInt(text.trim(), 10);
        if (Number.isInteger(pid) && pid > 0) scriptPid = pid;
      }
      controller.abort(new Error('aborted by the Boss'));
      const run = await pending;

      expect(run.outcome).toBe('aborted');
      expect(run.state.stateId).toBe('failed');
      expect(() => process.kill(scriptPid!, 0)).toThrow();
      const cause: Cause = { code: 'aborted', evidence: {} };
      expect(publishedCauses(runtime, telemetry, statuses, run)).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        settled: cause,
        run: cause,
      });
      await runtime.dispose();
    } finally {
      if (scriptPid !== undefined) {
        try {
          process.kill(-scriptPid, 'SIGKILL');
        } catch {
          // The runtime already took the group down.
        }
      }
      await rm(dir, { recursive: true, force: true });
    }
  }, 15000);

  it('names a turn aborted at a direct-Captain state in its progress record an abort', async () => {
    const controller = new AbortController();
    let captainCalls = 0;
    let records = 0;
    const { ports, telemetry, statuses } = makeRecordingPorts({
      callCaptain: async () => {
        captainCalls += 1;
        return { status: 'ok', finalText: 'Ship it on Tuesday.' };
      },
      callJudge: async () => '{"guard":"final"}',
      recordStep: async () => {
        records += 1;
        controller.abort(new Error('aborted by the Boss'));
        throw controller.signal.reason;
      },
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    const run = await runtime.handleBossInput({
      text: 'release timing',
      signal: controller.signal,
    });

    expect(records).toBe(1);
    expect(captainCalls).toBe(0);
    expect(run.outcome).toBe('aborted');
    expect(run.state.stateId).toBe('failed');
    const cause: Cause = { code: 'aborted', evidence: {} };
    expect(publishedCauses(runtime, telemetry, statuses, run)).toEqual({
      view: cause,
      status: cause,
      transition: cause,
      settled: cause,
      run: cause,
    });
    await runtime.dispose();
  });

  it.each([
    ['with', { status: 'error', error: 'captain unavailable' }, 'captain unavailable'],
    ['without', { status: 'error' }, 'captainActor: callCaptain status "error"'],
  ] as const)(
    'names an `error` Captain result %s a host error string at a direct-Captain state a defect',
    async (_label, captainResult, reason) => {
      const controller = new AbortController();
      const { ports, telemetry, statuses } = makeRecordingPorts({
        callCaptain: async () => captainResult,
      });
      const runtime = createCaptainRuntime({});
      await runtime.init(makeSession(ports));
      const run = await runtime.handleBossInput({
        text: 'release timing',
        signal: controller.signal,
      });

      expect(controller.signal.aborted).toBe(false);
      expect(run.outcome).toBe('failed');
      expect(run.state.stateId).toBe('failed');
      const cause: Cause = { code: 'runtime-defect', evidence: { reason } };
      expect(publishedCauses(runtime, telemetry, statuses, run)).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        settled: cause,
        run: cause,
      });
      await runtime.dispose();
    },
  );

  it.each([
    ['a string', 'coder is down'],
    ['a frozen Error', Object.freeze(new Error('coder is down'))],
  ] as const)(
    'keeps the decided cause across export and restore when the port rejected with %s',
    async (_label, rejection) => {
      const { ports } = makeRecordingPorts({
        callPlayer: async () => {
          throw rejection;
        },
      });
      const runtime = createCodePlaybookRuntime(codeRuntimeConstruction());
      await runtime.init(makeCodeSession(ports));
      await runtime.handleBossInput(turn('add a button')).catch(() => undefined);
      const cause: Cause = {
        code: 'player-failed',
        evidence: {
          roleId: 'coder',
          error: { name: 'Error', message: 'coder is down' },
        },
      };
      // A thrown value that refuses the cause marker is published from the
      // runtime's own memory: live, across a later turn that leaves the
      // failure in place, in the exported snapshot, and after restore.
      expect(runtime.describe!().lastError?.cause).toEqual(cause);
      expect((await runtime.handleBossInput(turn(''))).outcome).toBe(
        'no-action',
      );
      expect(runtime.describe!().lastError?.cause).toEqual(cause);
      const snapshot = runtime.exportSnapshot!()!;
      expect(
        (snapshot.machine as { context: { lastError?: { cause?: Cause } } })
          .context.lastError?.cause,
      ).toEqual(cause);
      await runtime.dispose();

      const restored = createCodePlaybookRuntime(
        governedRuntimeConstruction(
          {},
          'code',
          [],
          snapshot.effectLedger,
        ) as unknown as Parameters<typeof createCodePlaybookRuntime>[0],
      );
      await restored.restore!(makeCodeSession(ports), snapshot);
      expect(restored.describe!().lastError?.cause).toEqual(cause);
      await restored.dispose();
    },
  );

  // A compiled machine keeps a JSON-safe `{ name, message }` record as its
  // `lastError` (gears2fsm requires JSON-safe context), so the value the
  // failed state holds is neither the thrown value nor carries its marker.
  // The cause the runtime decided for the failure that parked the machine is
  // still the one every surface publishes, live and after restore.
  describe('when the machine records the failure as a JSON-safe record', () => {
    const recordingConfig = cloneMachineConfig(
      (workflowMachine as unknown as { config: Record<string, unknown> })
        .config,
    );
    recordingConfig.states.implement.invoke.onError.actions = assign({
      lastError: ({ event }: { event: { error?: unknown } }) =>
        event.error instanceof Error
          ? { name: event.error.name, message: event.error.message }
          : { name: 'Error', message: String(event.error) },
    });
    const createRecordingRuntimeFactory = createXStatePlaybookRuntime(
      createMachine(recordingConfig, {
        actions: { 'playbook.acceptedOutcome': () => undefined },
      }),
      workflowSpec,
    );
    const createRecordingRuntime = (
      ledger: PlaybookEffectLedger = emptyPlaybookEffectLedger(),
    ) =>
      createRecordingRuntimeFactory(
        governedRuntimeConstruction({}, 'factory-test', [], ledger),
      );

    const everySurface = (
      runtime: PlaybookRuntime,
      telemetry: readonly RecordedTelemetry[],
      statuses: readonly RecordedStatus[],
      result: Cause | undefined,
    ) => {
      const { view, status, transition } = publishedCauses(
        runtime,
        telemetry,
        statuses,
        { outcome: 'quiescent', state: runtime.describe!().state },
      );
      return {
        view,
        status,
        transition,
        result,
        snapshot: (
          runtime.exportSnapshot!()!.machine as unknown as {
            context: { lastError?: { cause?: Cause } };
          }
        ).context.lastError?.cause,
      };
    };

    async function expectRestoredCause(
      runtime: PlaybookRuntime,
      session: PlaybookSession,
      cause: Cause,
    ): Promise<void> {
      const snapshot = runtime.exportSnapshot!()!;
      await runtime.dispose();
      const restored = createRecordingRuntime(snapshot.effectLedger);
      await restored.restore!(session, snapshot);
      expect(restored.describe!().lastError?.cause).toEqual(cause);
      await restored.dispose();
    }

    it.each([
      ['coder is down', new Error('coder is down')],
      ['Unknown error', undefined],
      ['Unknown error', null],
    ])('publishes a rejected player port as `player-failed` on every surface (%s, %s)', async (message, thrown) => {
      const { ports, telemetry, statuses } = makeRecordingPorts({
        callPlayer: async () => {
          throw thrown;
        },
      });
      const session = makeSession(ports);
      const runtime = createRecordingRuntime();
      await runtime.init(session);
      // A thrown port is a control-plane error, so the boundary rejects; the
      // machine still parks on the record its own onError built.
      const rejection = await runtime
        .handleBossInput(turn('build it'))
        .then(() => 'resolved', (error: unknown) => error);
      const cause: Cause = {
        code: 'player-failed',
        evidence: {
          roleId: 'coder',
          error: { name: 'Error', message },
        },
      };
      expect(rejection).toBe(thrown);
      if (thrown instanceof Error) {
        expect(normalizeError(rejection).cause).toEqual(cause);
      }
      expect(runtime.describe!().state.stateId).toBe('failed');
      expect(runtime.describe!().lastError).toEqual({
        name: 'Error',
        message,
        cause,
      });
      const settled = playbookTraces(telemetry).findLast(
        ({ type }) => type === 'boss.input.settled',
      )?.payload as { error?: { cause?: Cause } } | undefined;
      expect(
        everySurface(runtime, telemetry, statuses, settled?.error?.cause),
      ).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        result: cause,
        snapshot: cause,
      });
      // The cause is bound to the parked failure, not to the turn that
      // decided it.
      expect((await runtime.handleBossInput(turn(''))).outcome).toBe(
        'no-action',
      );
      expect(runtime.describe!().lastError?.cause).toEqual(cause);
      await expectRestoredCause(runtime, session, cause);
    });

    it('publishes a non-`ok` player result as `player-failed` on every surface', async () => {
      const { ports, telemetry, statuses } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'error', error: 'coder refused' }),
      });
      const session = makeSession(ports);
      const runtime = createRecordingRuntime();
      await runtime.init(session);
      const run = await runtime.handleBossInput(turn('build it'));

      expect(run).toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      const cause: Cause = {
        code: 'player-failed',
        evidence: {
          roleId: 'coder',
          error: { name: 'Error', message: 'coder refused' },
        },
      };
      expect(
        everySurface(
          runtime,
          telemetry,
          statuses,
          run.outcome === 'failed' ? run.error?.cause : undefined,
        ),
      ).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        result: cause,
        snapshot: cause,
      });
      await expectRestoredCause(runtime, session, cause);
    });

    it('publishes a refused adjudication as `judge-failed`', async () => {
      const { ports, telemetry, statuses } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'ok', finalText: 'Implemented.' }),
        callJudge: async () => {
          throw new Error('provider refused the control call');
        },
      });
      const session = makeSession(ports);
      const runtime = createRecordingRuntime();
      await runtime.init(session);
      const run = await runtime.handleBossInput(turn('build it'));

      expect(run).toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      const cause: Cause = {
        code: 'judge-failed',
        evidence: {
          reason: 'judge transport failed',
          error: {
            name: 'Error',
            message: 'provider refused the control call',
          },
        },
      };
      expect(
        everySurface(
          runtime,
          telemetry,
          statuses,
          run.outcome === 'failed' ? run.error?.cause : undefined,
        ),
      ).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        result: cause,
        snapshot: cause,
      });
      await expectRestoredCause(runtime, session, cause);
    });

    it("carries a nested playbook's failure as `child-failed` with the child's cause", async () => {
      // The child's failure is marked where the bridge builds it, never kept
      // in the runtime's memory, so only the error the parking transition
      // carried names it.
      const nestedConfig = cloneMachineConfig(
        (nestedMachine as unknown as { config: Record<string, unknown> })
          .config,
      );
      nestedConfig.states.call.invoke.onError.actions = assign({
        lastError: ({ event }: { event: { error?: unknown } }) =>
          event.error instanceof Error
            ? { name: event.error.name, message: event.error.message }
            : { name: 'Error', message: String(event.error) },
      });
      const runtime = createXStatePlaybookRuntime(createMachine(nestedConfig), {
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        roleStates: {},
        machineInput: () => ({}),
        entryEvent: { type: 'GO', textField: 'request' },
        outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
      })(governedRuntimeConstruction({}, 'factory-test'));
      const childCause: Cause = {
        code: 'player-failed',
        evidence: {
          roleId: 'coder',
          error: { name: 'Error', message: 'the child coder is down' },
        },
      };
      const { ports, telemetry, statuses } = makeRecordingPorts({
        callPlaybook: async () => ({
          state: 'settled' as const,
          result: {
            status: 'error' as const,
            playbookId: 'child',
            childSessionId: 'child-session-1',
            error: {
              name: 'Error',
              message: 'the child coder is down',
              cause: childCause,
            },
          },
        }),
      });
      await runtime.init(makeSession(ports));
      const run = await runtime.handleBossInput(turn('do it'));

      expect(run).toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      const cause: Cause = {
        code: 'child-failed',
        evidence: { playbookId: 'child', cause: childCause },
      };
      expect(
        everySurface(
          runtime,
          telemetry,
          statuses,
          run.outcome === 'failed' ? run.error?.cause : undefined,
        ),
      ).toEqual({
        view: cause,
        status: cause,
        transition: cause,
        result: cause,
        snapshot: cause,
      });
      await runtime.dispose();
    });
  });
});

// ---------------------------------------------------------------------------
// DR-067: the parallel profile over a synthetic two-region machine of the
// shape gears2fsm compiles — each region one player-invoking working leaf,
// one branch-local Boss-reply wait, and one final leaf, joined by the
// parent's onDone — under a host double whose ledger enforces the real
// cohort invariant on every write.
// ---------------------------------------------------------------------------

type PairRole = 'alpha' | 'beta';

const PAIR_ITEMS: Readonly<Record<PairRole, string>> = {
  alpha: 'PAIR-1',
  beta: 'PAIR-2',
};

const pairWorkingId = (role: PairRole): string =>
  role === 'alpha' ? 'askAlpha' : 'askBeta';

const withoutKey = (
  record: Record<string, unknown> | undefined,
  key: string,
): Record<string, unknown> | undefined => {
  if (record === undefined || record[key] === undefined) return record;
  const next = { ...record };
  delete next[key];
  return Object.keys(next).length > 0 ? next : undefined;
};

function pairRegion(role: PairRole) {
  const stateId = pairWorkingId(role);
  const waitId = role === 'alpha' ? 'waitAlpha' : 'waitBeta';
  return {
    initial: 'working',
    states: {
      working: {
        id: stateId,
        tags: ['playbook.busy'],
        meta: roleMeta(stateId, role),
        invoke: {
          src: 'player',
          input: ({ context }: { context: any }) => ({
            stateId,
            role,
            sourceItem: PAIR_ITEMS[role],
            prompt: 'Propose a design for <task>.',
            task: context.task,
            ...(context.pendingBossQuestions?.[stateId] !== undefined &&
            context.bossReplies?.[stateId] !== undefined
              ? {
                  pendingBossQuestion: context.pendingBossQuestions[stateId],
                  bossReply: context.bossReplies[stateId],
                }
              : {}),
            result: {
              proposed:
                'The player proposed a design. Output shall include `proposal: <verbatim final text>`.',
              needsBossReply:
                'The player asked Boss a question. Output shall include `question: <verbatim question>`.',
            },
          }),
          onDone: [
            {
              guard: ({ event }: any) => event.output.guard === 'needsBossReply',
              target: 'waiting',
              actions: assign({
                pendingBossQuestions: ({ context, event }: any) => ({
                  ...context.pendingBossQuestions,
                  [stateId]: {
                    questionId: stateId,
                    resumeStateId: stateId,
                    sourceItem: PAIR_ITEMS[role],
                    asker: { kind: 'role', roleId: role },
                    question: event.output.question,
                  },
                }),
                bossReplies: ({ context }: any) =>
                  withoutKey(context.bossReplies, stateId),
              }),
            },
            {
              guard: ({ event }: any) => event.output.guard === 'proposed',
              target: 'complete',
              actions: assign({
                staged: ({ context, event }: any) => ({
                  ...context.staged,
                  [role]: event.output.proposal,
                }),
                pendingBossQuestions: ({ context }: any) =>
                  withoutKey(context.pendingBossQuestions, stateId),
                bossReplies: ({ context }: any) =>
                  withoutKey(context.bossReplies, stateId),
              }),
            },
            {
              target: '#pairFailed',
              actions: assign({ lastError: ({ event }: any) => event.output }),
            },
          ],
          onError: {
            target: '#pairFailed',
            actions: assign({ lastError: ({ event }: any) => event.error }),
          },
        },
      },
      waiting: {
        id: waitId,
        tags: ['playbook.parked'],
        meta: meta(waitId),
        on: {
          BOSS_REPLY: {
            guard: ({ context, event }: any) => {
              const ids = Object.keys(context.pendingBossQuestions ?? {});
              const questionId =
                event.questionId ?? (ids.length === 1 ? ids[0] : undefined);
              return (
                questionId === stateId &&
                typeof event.answer === 'string' &&
                event.answer.trim().length > 0
              );
            },
            target: 'working',
            actions: assign({
              bossReplies: ({ context, event }: any) => ({
                ...context.bossReplies,
                [stateId]: event.answer,
              }),
            }),
          },
        },
      },
      complete: { type: 'final' as const, meta: meta(`${role}Complete`) },
    },
  };
}

const pairMachine = createMachine({
  id: 'pair',
  context: () => ({
    task: undefined as string | undefined,
    staged: {} as Record<string, string>,
    proposals: {} as Record<string, string>,
    pendingBossQuestions: undefined as Record<string, unknown> | undefined,
    bossReplies: undefined as Record<string, string> | undefined,
    lastError: undefined as unknown,
  }),
  initial: 'ready',
  on: {
    BOSS_INTERRUPT: {
      guard: ({ event }: any) =>
        event.targetId === 'proposals' &&
        typeof event.bossIntent === 'string' &&
        event.bossIntent.trim().length > 0,
      target: '#proposals',
      reenter: true,
      actions: assign({
        task: ({ event }: any) => event.bossIntent,
        staged: () => ({}),
        pendingBossQuestions: () => undefined,
        bossReplies: () => undefined,
      }),
    },
  },
  states: {
    ready: {
      id: 'pairReady',
      meta: meta('ready'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'proposals',
          actions: assign({
            task: ({ event }: any) => event.task,
            lastError: () => undefined,
          }),
        },
      },
    },
    proposals: {
      id: 'proposals',
      type: 'parallel',
      meta: meta('proposals'),
      states: { alpha: pairRegion('alpha'), beta: pairRegion('beta') },
      onDone: {
        target: 'done',
        actions: assign({
          proposals: ({ context }: any) => ({ ...context.staged }),
          staged: () => ({}),
        }),
      },
    },
    failed: {
      id: 'pairFailed',
      meta: meta('failed'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'proposals',
          actions: assign({
            task: ({ event }: any) => event.task,
            lastError: () => undefined,
            staged: () => ({}),
            pendingBossQuestions: () => undefined,
            bossReplies: () => undefined,
          }),
        },
      },
    },
    done: { id: 'pairDone', type: 'final', meta: meta('done') },
  },
  output: ({ context }: any) => ({ proposals: context.proposals }),
} as any);

const PAIR_OUTCOMES = {
  proposed: {
    fields: { proposal: 'presentation' },
    repositoryDisposition: 'unchanged',
  },
  needsBossReply: {
    fields: { question: 'presentation' },
    repositoryDisposition: 'unchanged',
  },
} as const;

const pairSpec: XStatePlaybookRuntimeSpec<Record<string, never>> = {
  label: 'PAIR',
  compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
  entryEvent: { type: 'START', textField: 'task', contextField: 'task' },
  roleStates: {
    askAlpha: { role: 'alpha', label: 'askAlpha state' },
    askBeta: { role: 'beta', label: 'askBeta state' },
  },
  verbatimPayloadFields: new Set(['proposal']),
  outcomeAuthority: {
    governedPlayerStates: { askAlpha: PAIR_OUTCOMES, askBeta: PAIR_OUTCOMES },
  },
  transitionEventFields: ['task', 'targetId', 'bossIntent', 'questionId', 'answer'],
};

const createPairRuntimeFactory = createXStatePlaybookRuntime(pairMachine, pairSpec);

interface CohortHostOptions {
  readonly concurrentRoleSets?: readonly (readonly string[])[];
  readonly withoutRunCohort?: boolean;
  /**
   * What the host's repository check found at the end of the n-th exclusive
   * exchange, with its receipt; omitted, the exchange left the repository
   * unchanged and no check is reported.
   */
  readonly exclusiveCheck?: (
    exchange: number,
  ) =>
    | { readonly check: 'passed' | 'failed'; readonly receipt: PlaybookRepositoryReceipt }
    | undefined;
}

/**
 * A host double with one repository claim per cohort, like the real host:
 * it starts every member boundary together, runs the operations
 * concurrently, completes each member through its own callback, and writes
 * one replacement batch. Its ledger runs the real validation — the cohort
 * invariant included — on every write.
 */
function cohortHost(options: CohortHostOptions = {}) {
  let ledger = emptyPlaybookEffectLedger();
  const writes: PlaybookEffectLedgerCommandBatch[] = [];
  const cohortCalls: Array<{
    readonly roleIds: readonly string[];
    readonly dispositionsByRole: unknown;
  }> = [];
  const exclusiveCalls: string[] = [];
  const attemptIdsByTurn = new Map<number, string>();
  let cohortSequence = 0;
  const baseline = CODE_EFFECT_OBSERVATION;
  const identity = { worktree: '/repo', gitDir: '/repo/.git' };
  const receipt: PlaybookRepositoryReceipt = {
    classification: 'unchanged',
    baseline,
    after: baseline,
  };
  const attemptFor = (turnId: number): string => {
    let attemptId = attemptIdsByTurn.get(turnId);
    if (attemptId === undefined) {
      attemptId = `71000000-0000-4000-8000-${String(attemptIdsByTurn.size + 1).padStart(12, '0')}`;
      attemptIdsByTurn.set(turnId, attemptId);
    }
    return attemptId;
  };
  const start = (
    seeds: readonly Record<string, unknown>[],
    cohortId?: string,
  ): PlaybookEffectBoundary[] => {
    const started = seeds.map(
      (seed, index) =>
        ({
          sequence: ledger.boundaries.length + index + 1,
          ...seed,
          attemptId: attemptFor(seed.turnId as number),
          attemptNumber: 1,
          playbookId: 'factory-test',
          canonicalWorktree: identity,
          baseline,
          ...(cohortId === undefined ? {} : { cohortId }),
        }) as unknown as PlaybookEffectBoundary,
    );
    ledger = assertPlaybookEffectLedger({
      ...ledger,
      revision: ledger.revision + 1,
      boundaries: [...ledger.boundaries, ...started],
    });
    return started;
  };
  const complete = (
    started: readonly PlaybookEffectBoundary[],
    evidence: readonly {
      readonly finalText?: string;
      readonly semanticCandidate?: unknown;
    }[],
    found: { readonly check: 'passed' | 'failed'; readonly receipt: PlaybookRepositoryReceipt } = {
      check: 'passed',
      receipt,
    },
    reportCheck = false,
  ): void => {
    ledger = assertPlaybookEffectLedger({
      ...ledger,
      revision: ledger.revision + 1,
      boundaries: ledger.boundaries.map((boundary) => {
        const index = started.findIndex(
          ({ boundaryId }) => boundaryId === boundary.boundaryId,
        );
        if (index < 0) return boundary;
        const completion = evidence[index]!;
        return {
          ...boundary,
          after: found.receipt.after ?? baseline,
          physicalReceipt: found.receipt,
          ...(reportCheck ? { check: found.check } : {}),
          ...(completion.finalText === undefined
            ? {}
            : { finalText: completion.finalText }),
          ...(completion.semanticCandidate === undefined
            ? {}
            : {
                semanticCandidate:
                  completion.semanticCandidate as PlaybookEffectBoundary['semanticCandidate'],
              }),
        };
      }),
    });
  };
  const settle = async (
    run: () => Promise<unknown>,
  ): Promise<
    | { readonly status: 'fulfilled'; readonly value: unknown }
    | { readonly status: 'rejected'; readonly reason: unknown }
  > => {
    try {
      return { status: 'fulfilled', value: await run() };
    } catch (reason) {
      return { status: 'rejected', reason };
    }
  };
  const repository: Record<string, unknown> = {
    runExclusive: async (exclusive: any) => {
      exclusiveCalls.push(exclusive.effectBoundary.sourceStateId);
      const found = options.exclusiveCheck?.(exclusiveCalls.length);
      const exchangeReceipt = found?.receipt ?? receipt;
      const [started] = start([exclusive.effectBoundary]);
      const operation = await settle(() =>
        exclusive.operation({ baseline, identity }),
      );
      const evidence = await exclusive.completeEffectBoundary({
        boundary: started,
        operation,
        receipt: exchangeReceipt,
        outcomeReceipt: exchangeReceipt,
        ...(found === undefined ? {} : { check: found.check }),
      });
      complete([started!], [evidence], found, found !== undefined);
      return { operation, receipt: exchangeReceipt, effectLedger: ledger };
    },
    runDeferred: async () => {
      throw new Error('deferred continuation is outside this test');
    },
  };
  if (options.withoutRunCohort !== true) {
    repository.runCohort = async (cohort: any) => {
      const roleIds = [...cohort.roleIds] as string[];
      cohortCalls.push({
        roleIds,
        dispositionsByRole: cohort.dispositionsByRole,
      });
      const cohortId = `72000000-0000-4000-8000-${String(++cohortSequence).padStart(12, '0')}`;
      const started = start(
        roleIds.map((roleId) => cohort.effectBoundaries[roleId]),
        cohortId,
      );
      const operations = await Promise.all(
        roleIds.map((roleId) =>
          settle(() =>
            Promise.resolve().then(() =>
              cohort.operations[roleId]({
                baseline,
                identity,
                invocationId: cohort.invocationId,
                roleId,
              }),
            ),
          ),
        ),
      );
      const completions = await Promise.allSettled(
        roleIds.map((roleId, index) =>
          cohort.completeEffectBoundary({
            boundary: ledger.boundaries.find(
              ({ boundaryId }) => boundaryId === started[index]!.boundaryId,
            ),
            operation: operations[index],
            receipt,
            outcomeReceipt: receipt,
            roleId,
          }),
        ),
      );
      const rejected = completions.find(
        (completion) => completion.status === 'rejected',
      );
      if (rejected !== undefined) throw rejected.reason;
      complete(
        started,
        completions.map((completion) =>
          completion.status === 'fulfilled' ? completion.value : {},
        ),
      );
      return {
        baseline,
        invocationId: cohort.invocationId,
        operations: Object.fromEntries(
          roleIds.map((roleId, index) => [roleId, operations[index]]),
        ),
        receipts: Object.fromEntries(roleIds.map((roleId) => [roleId, receipt])),
        effectLedger: ledger,
      };
    };
  }
  const construction = {
    configuredOptions: {},
    hostCapabilities: {
      ...(options.concurrentRoleSets === undefined
        ? {}
        : { authority: { concurrentRoleSets: options.concurrentRoleSets } }),
      repository,
      effectLedger: {
        snapshot: () => ledger,
        writeAhead: async (
          commands: PlaybookEffectLedgerCommandBatch,
        ): Promise<PlaybookEffectLedger> => {
          writes.push(commands);
          const boundaries = [...ledger.boundaries];
          for (const command of commands) {
            if (command.kind !== 'replace-boundaries') {
              throw new Error(`cohort host does not support ${command.kind}`);
            }
            for (const { expected, next } of command.replacements) {
              const index = boundaries.findIndex(
                ({ boundaryId }) => boundaryId === expected.boundaryId,
              );
              if (
                index < 0 ||
                JSON.stringify(boundaries[index]) !== JSON.stringify(expected)
              ) {
                throw new Error('cohort host boundary replacement is stale');
              }
              boundaries[index] = next;
            }
          }
          ledger = assertPlaybookEffectLedger({
            ...ledger,
            revision: ledger.revision + 1,
            boundaries,
          });
          return ledger;
        },
      },
    },
  } as unknown as XStatePlaybookRuntimeConstruction<Record<string, never>, object>;
  return {
    construction,
    cohortCalls,
    exclusiveCalls,
    writes,
    ledger: () => ledger,
  };
}

const PAIR_CLASSIFIER = 'Classify the following Boss message';

const pairRoleOf = (prompt: string): PairRole | undefined =>
  prompt.includes('The alpha role just produced this output:')
    ? 'alpha'
    : prompt.includes('The beta role just produced this output:')
      ? 'beta'
      : undefined;

function fsmStates(telemetry: readonly RecordedTelemetry[]) {
  return telemetry
    .filter(({ topic }) => topic === 'playbook.fsm.state')
    .map(({ payload }) => payload as Record<string, any>);
}

describe('parallel profile over the shared factory (DR-067)', () => {
  it('accepts the compiled parallel shape, derives its resume targets, and omits adoption', async () => {
    expect(createPairRuntimeFactory.compat).toEqual({
      artifactSchema: 3,
      runtimeAbi: RUNTIME_ABI,
    });
    expect(resumableStateIdsFromMachine(pairMachine)).toEqual(
      new Set(['askAlpha', 'askBeta']),
    );
    const host = cohortHost({ concurrentRoleSets: [['alpha', 'beta']] });
    const runtime = createPairRuntimeFactory(host.construction);
    expect(runtime.adopt).toBeUndefined();
    expect(typeof runtime.restore).toBe('function');
    expect(typeof runtime.exportSnapshot).toBe('function');
    await runtime.dispose();
  });

  it.each([
    [
      'a region without a wait leaf',
      (config: any) => {
        const beta = config.states.proposals.states.beta.states;
        delete beta.waiting;
        beta.working.invoke.onDone[0].target = '#pairFailed';
      },
      'PAIR parallel state proposals is not the compiled parallel shape: region beta must hold exactly one working leaf, one wait leaf, and one final leaf',
    ],
    [
      'a wait leaf resuming its sibling region',
      (config: any) => {
        config.states.proposals.states.beta.states.waiting.on.BOSS_REPLY.target =
          '#askAlpha';
      },
      'PAIR parallel state proposals is not the compiled parallel shape: region beta wait leaf BOSS_REPLY arms must resume its working leaf',
    ],
    [
      'a leaf reusing another state id',
      (config: any) => {
        config.states.proposals.states.beta.states.complete.meta = meta('ready');
      },
      'PAIR parallel state proposals is not the compiled parallel shape: region beta leaf complete reuses playbook state id ready',
    ],
    [
      'no join',
      (config: any) => {
        delete config.states.proposals.onDone;
      },
      'PAIR parallel state proposals is not the compiled parallel shape: it declares no onDone join',
    ],
  ] as const)('rejects %s at factory construction', (_label, mutate, message) => {
    // XState configs hold guard and action functions; copy structurally.
    const copy = cloneMachineConfig(
      (pairMachine as unknown as { config: Record<string, unknown> }).config,
    );
    mutate(copy);
    const malformed = createMachine(copy as any);
    expect(() => createXStatePlaybookRuntime(malformed, pairSpec)).toThrow(
      message,
    );
  });

  it('requires runCohort and the declared concurrent role set of the host', () => {
    expect(() =>
      createPairRuntimeFactory(cohortHost({ withoutRunCohort: true }).construction),
    ).toThrow(
      'PAIR schema-3 factory input hostCapabilities.repository must be an own data property exposing runExclusive, runCohort, and runDeferred',
    );
    expect(() =>
      createPairRuntimeFactory(
        cohortHost({ concurrentRoleSets: [['beta', 'alpha']] }).construction,
      ),
    ).toThrow(
      'PAIR parallel state proposals roles [alpha, beta] are not a declared concurrent role set',
    );
  });

  it('runs the entered working leaves as one all-unchanged cohort, adjudicated in serial and released in completion order', async () => {
    const host = cohortHost({ concurrentRoleSets: [['alpha', 'beta']] });
    const results = {
      alpha: deferredValue<PlayerResult>(),
      beta: deferredValue<PlayerResult>(),
    };
    let activeCalls = 0;
    let maxActiveCalls = 0;
    let activeJudges = 0;
    let maxActiveJudges = 0;
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlayer: async (roleId) => {
        activeCalls += 1;
        maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
        try {
          return await results[roleId as PairRole].promise;
        } finally {
          activeCalls -= 1;
        }
      },
      callJudge: async () => {
        activeJudges += 1;
        maxActiveJudges = Math.max(maxActiveJudges, activeJudges);
        await new Promise((resolve) => setTimeout(resolve, 5));
        activeJudges -= 1;
        return JSON.stringify({ guard: 'proposed' });
      },
    });
    const preparePlayerEntry = vi.fn(async () => {});
    const runtime = createPairRuntimeFactory({
      ...host.construction,
      hostCapabilities: { ...host.construction.hostCapabilities, preparePlayerEntry },
    });
    await runtime.init(makeSession(ports));
    const running = runtime.handleBossInput(turn('Pick a cache design.'));
    await vi.waitFor(() => expect(activeCalls).toBe(2));
    results.beta.resolve({ status: 'ok', finalText: 'Beta proposal' });
    results.alpha.resolve({ status: 'ok', finalText: 'Alpha proposal' });

    await expect(running).resolves.toMatchObject({
      outcome: 'terminal',
      output: {
        proposals: { alpha: 'Alpha proposal', beta: 'Beta proposal' },
      },
    });
    expect(preparePlayerEntry).not.toHaveBeenCalled();
    expect(maxActiveCalls).toBe(2);
    expect(maxActiveJudges).toBe(1);
    expect(host.cohortCalls).toEqual([
      {
        roleIds: ['alpha', 'beta'],
        dispositionsByRole: { alpha: ['unchanged'], beta: ['unchanged'] },
      },
    ]);
    expect(host.exclusiveCalls).toEqual([]);
    const members = host.ledger().boundaries;
    expect(members).toHaveLength(2);
    expect(new Set(members.map(({ cohortId }) => cohortId)).size).toBe(1);
    expect(new Set(members.map(({ attemptId }) => attemptId)).size).toBe(1);
    // The member that finished first is released first: its region
    // completes in its own snapshot before its sibling's join.
    const firstComplete = fsmStates(telemetry)
      .map(({ state }) => state.activeStateIds as string[])
      .find((ids) => ids.some((id) => id.endsWith('Complete')));
    expect(firstComplete).toEqual(['askAlpha', 'betaComplete', 'proposals']);
    // Each role state is announced once on entry, and a status trace names
    // no state id while both Boss-relevant role states are active.
    expect(
      statuses.map(({ message }) => message).filter((m) => m.startsWith('⤷ ')),
    ).toEqual(['⤷ alpha: askAlpha state', '⤷ beta: askBeta state']);
    const roleStatusTraces = playbookTraces(telemetry).filter(
      ({ type, payload }) =>
        type === 'status.emitted' &&
        String((payload as { message?: unknown }).message).startsWith('⤷ '),
    );
    expect(roleStatusTraces).toHaveLength(2);
    for (const trace of roleStatusTraces) {
      expect(trace.payload).not.toHaveProperty('stateId');
    }
    await runtime.dispose();
  });

  // playbook-runtime-37: each member's player-call trace pair names that
  // member's own effect boundary.
  it("names each cohort member's own boundary on both events of its player-call trace pair", async () => {
    const host = cohortHost({ concurrentRoleSets: [['alpha', 'beta']] });
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (roleId) => ({
        status: 'ok',
        finalText: `${roleId} proposal`,
      }),
      callJudge: async () => JSON.stringify({ guard: 'proposed' }),
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput(turn('Pick a cache design.')),
    ).resolves.toMatchObject({ outcome: 'terminal' });
    const members = host.ledger().boundaries;
    expect(members).toHaveLength(2);
    expect(new Set(members.map(({ cohortId }) => cohortId)).size).toBe(1);
    const boundaryByCallId = new Map(
      members.map(({ callId, boundaryId }) => [callId, boundaryId]),
    );
    const traces = playbookTraces(telemetry);
    for (const type of ['player.call.started', 'player.call.finished']) {
      const pairs = traces.filter((event) => event.type === type);
      expect(pairs).toHaveLength(2);
      for (const event of pairs) {
        const boundary = (event.payload as { boundary?: unknown }).boundary;
        expect(boundary).toBeDefined();
        expect(boundary).toBe(boundaryByCallId.get(event.callId!));
      }
      expect(
        new Set(pairs.map(({ payload }) => (payload as { boundary?: unknown }).boundary)).size,
      ).toBe(2);
    }
    await runtime.dispose();
  });

  it("spends one member's correction by rewriting every cohort member in one acknowledged batch", async () => {
    const host = cohortHost();
    let alphaJudgeCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async (roleId) => ({
        status: 'ok',
        finalText: roleId === 'alpha' ? 'Alpha proposal' : 'Beta proposal',
      }),
      callJudge: async (prompt) => {
        if (pairRoleOf(prompt) === 'alpha' && ++alphaJudgeCalls === 1) {
          // A presentation-owned field is structurally invalid in a reply.
          return JSON.stringify({ guard: 'proposed', proposal: 'smuggled' });
        }
        return JSON.stringify({ guard: 'proposed' });
      },
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput(turn('Pick a cache design.')),
    ).resolves.toMatchObject({ outcome: 'terminal' });
    expect(alphaJudgeCalls).toBe(2);
    const spends = host.writes.filter((commands) =>
      commands.some((command) => command.kind === 'replace-boundaries'),
    );
    expect(spends).toHaveLength(1);
    const [spend] = spends[0]!;
    if (spend?.kind !== 'replace-boundaries') throw new Error('no spend');
    expect(spend.replacements.map(({ next }) => next.sourceStateId)).toEqual([
      'askAlpha',
      'askBeta',
    ]);
    for (const { next } of spend.replacements) {
      expect(next.physicalReceipt?.classification).toBe('unchanged');
    }
    expect(
      host
        .ledger()
        .boundaries.map(({ sourceStateId, correctionBudget }) => ({
          sourceStateId,
          correctionBudget,
        })),
    ).toEqual([
      { sourceStateId: 'askAlpha', correctionBudget: { limit: 1, spent: true } },
      { sourceStateId: 'askBeta', correctionBudget: { limit: 1, spent: false } },
    ]);
    await runtime.dispose();
  });

  it('cancels the siblings of a failed member and fails the cohort with the cause decided first', async () => {
    const host = cohortHost();
    let betaSignal: AbortSignal | undefined;
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (roleId, _prompt, signal) => {
        if (roleId === 'alpha') {
          await new Promise((resolve) => setTimeout(resolve, 1));
          return { status: 'error', error: 'alpha refused' };
        }
        betaSignal = signal;
        return await new Promise<PlayerResult>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        });
      },
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    const run = await runtime.handleBossInput(turn('Pick a cache design.'));
    const cause = {
      code: 'player-failed',
      evidence: {
        roleId: 'alpha',
        error: { name: 'Error', message: 'alpha refused' },
      },
    };
    expect(run).toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
      error: { message: 'alpha refused', cause },
    });
    expect(betaSignal?.aborted).toBe(true);
    expect(runtime.describe!().lastError?.cause).toEqual(cause);
    expect(host.cohortCalls).toHaveLength(1);
    const finishes = playbookTraces(telemetry).filter(
      ({ type }) => type === 'player.call.finished',
    );
    expect(
      finishes.map(({ payload }) => {
        const { roleId, status } = payload as {
          roleId: string;
          status: string;
        };
        return { roleId, status };
      }),
    ).toEqual([
      { roleId: 'alpha', status: 'error' },
      { roleId: 'beta', status: 'aborted' },
    ]);
    // With one Boss-relevant state active, the failure status names it.
    const failedStatus = playbookTraces(telemetry).find(
      ({ type, payload }) =>
        type === 'status.emitted' &&
        String((payload as { message?: unknown }).message).startsWith(
          '◆ workflow failed',
        ),
    );
    expect(failedStatus?.payload).toMatchObject({ stateId: 'failed' });
    await runtime.dispose();
  });

  // playbook-runtime-100: a member's rejected call cancels its sibling, whose
  // finish records `aborted`, and the turn fails with that member's cause on
  // the run result and the control view.
  it("cancels the sibling of a member whose call rejects and fails the cohort with that member's cause", async () => {
    const host = cohortHost();
    let betaSignal: AbortSignal | undefined;
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (roleId, _prompt, signal) => {
        if (roleId === 'alpha') {
          await new Promise((resolve) => setTimeout(resolve, 1));
          throw new Error('alpha transport down');
        }
        betaSignal = signal;
        return await new Promise<PlayerResult>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        });
      },
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    // A rejected port rejects the public turn with the original error, which
    // carries the member's cause; the machine settles in its failure state.
    const rejection = await runtime
      .handleBossInput(turn('Pick a cache design.'))
      .then(() => undefined, (error: unknown) => error);
    const cause = {
      code: 'player-failed',
      evidence: {
        roleId: 'alpha',
        error: { name: 'Error', message: 'alpha transport down' },
      },
    };
    expect(rejection).toBeInstanceOf(Error);
    expect((rejection as Error).message).toBe('alpha transport down');
    expect(runtime.describe!().state.stateId).toBe('failed');
    expect(betaSignal?.aborted).toBe(true);
    expect(runtime.describe!().lastError?.cause).toEqual(cause);
    expect(host.cohortCalls).toHaveLength(1);
    const finishes = playbookTraces(telemetry)
      .filter(({ type }) => type === 'player.call.finished')
      .map(({ payload }) => {
        const { roleId, status } = payload as { roleId: string; status: string };
        return { roleId, status };
      });
    expect(finishes).toEqual([
      { roleId: 'alpha', status: 'error' },
      { roleId: 'beta', status: 'aborted' },
    ]);
    await runtime.dispose();
  });

  // call-continuation-17: each member is a call of its own until the cohort
  // settles; a member's later exchange runs exclusively within its own
  // allowance, may change nothing, and its outcome is delivered only once
  // every member has one.
  it('follows up a member read not yet exclusively within its own allowance and delivers every outcome once the cohort settles', async () => {
    const host = cohortHost();
    let alphaCalls = 0;
    const betaCompleteBefore: boolean[] = [];
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (roleId) => {
        if (roleId === 'beta') return { status: 'ok', finalText: 'Beta proposal' };
        alphaCalls += 1;
        betaCompleteBefore.push(
          fsmStates(telemetry).some(({ state }) =>
            (state.activeStateIds as string[]).includes('betaComplete'),
          ),
        );
        return {
          status: 'ok',
          finalText: alphaCalls < 3 ? 'Still working on it.' : 'Alpha proposal',
        };
      },
      callJudge: async (prompt) =>
        pairRoleOf(prompt) === 'alpha' &&
        judgedOutput(prompt) === 'Still working on it.'
          ? JSON.stringify({
              reading: 'not-yet',
              account: 'The proposal is promised, not given.',
              followUp: 'Give the proposal now.',
            })
          : JSON.stringify({ guard: 'proposed' }),
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput(turn('Pick a cache design.')),
    ).resolves.toMatchObject({
      outcome: 'terminal',
      output: {
        proposals: { alpha: 'Alpha proposal', beta: 'Beta proposal' },
      },
    });
    // Two follow-ups, the whole of alpha's own allowance, each exclusive.
    expect(alphaCalls).toBe(3);
    expect(host.cohortCalls).toHaveLength(1);
    expect(host.exclusiveCalls).toEqual(['askAlpha', 'askAlpha']);
    // Beta's accepted outcome waited for the cohort to settle.
    expect(betaCompleteBefore).toEqual([false, false, false]);
    // A member may change nothing: its later exchanges are checked as
    // `unchanged` too.
    const later = host.ledger().boundaries.slice(2);
    expect(later).toHaveLength(2);
    for (const boundary of later) {
      expect(boundary.cohortId).toBeUndefined();
      expect(boundary.dispositions).toEqual(['unchanged']);
      expect(boundary.physicalReceipt?.classification).toBe('unchanged');
    }
    await runtime.dispose();
  });

  const STILL_WORKING = 'Still working on it.';
  const notYetReading = JSON.stringify({
    reading: 'not-yet',
    account: 'The proposal is promised, not given.',
    followUp: 'Give the proposal now.',
  });
  const changedAfter = { ...CODE_EFFECT_OBSERVATION, head: '2'.repeat(40) };
  it.each([
    {
      name: 'its allowance runs out',
      replies: [STILL_WORKING, STILL_WORKING, STILL_WORKING],
      readings: [notYetReading, notYetReading, notYetReading],
      cause: {
        code: 'no-outcome',
        evidence: {
          reply: 'not-yet',
          account: 'The proposal is promised, not given.',
        },
      },
    },
    {
      name: 'it is read as one no outcome can fit',
      replies: [STILL_WORKING, 'I will not propose anything.'],
      readings: [
        notYetReading,
        JSON.stringify({ reading: 'none-can-fit', account: 'It refuses the step.' }),
      ],
      cause: {
        code: 'no-outcome',
        evidence: { reply: 'none-can-fit', account: 'It refuses the step.' },
      },
    },
    {
      name: 'it returns empty twice',
      replies: ['', ''],
      readings: [],
      cause: { code: 'no-outcome', evidence: { reply: 'empty' } },
    },
    {
      name: "its later exchange fails the repository check",
      replies: [STILL_WORKING, 'Alpha proposal'],
      readings: [notYetReading, JSON.stringify({ guard: 'proposed' })],
      exclusiveCheck: () => ({
        check: 'failed' as const,
        receipt: {
          classification: 'concurrent-or-foreign-change' as const,
          baseline: CODE_EFFECT_OBSERVATION,
          after: changedAfter,
        },
      }),
      cause: {
        code: 'foreign-change',
        evidence: {
          required: 'unchanged',
          observed: 'concurrent-or-foreign-change',
          baselineHead: '1'.repeat(40),
          afterHead: '2'.repeat(40),
        },
      },
    },
  ])('fails the cohort as a whole where a member stops after its first exchange because $name, delivering no accepted sibling and advertising no continuation', async ({ replies, readings, exclusiveCheck, cause }) => {
    const host = cohortHost({ exclusiveCheck });
    let alphaCalls = 0;
    let alphaJudges = 0;
    let restarted = false;
    const prompts: string[] = [];
    const classifierPrompts: string[] = [];
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (roleId, prompt) => {
        prompts.push(prompt);
        if (roleId === 'beta' || restarted) {
          return { status: 'ok', finalText: `${roleId} proposal` };
        }
        return { status: 'ok', finalText: replies[alphaCalls++]! };
      },
      callJudge: async (prompt) => {
        if (prompt.startsWith(PAIR_CLASSIFIER)) {
          classifierPrompts.push(prompt);
          return JSON.stringify({ type: 'START' });
        }
        if (pairRoleOf(prompt) === 'alpha' && !restarted) {
          return readings[alphaJudges++]!;
        }
        return JSON.stringify({ guard: 'proposed' });
      },
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    const run = await runtime.handleBossInput(turn('Pick a cache design.'));
    expect(run).toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
      error: { cause },
    });
    expect(runtime.describe!().lastError?.cause).toMatchObject(cause);
    expect(alphaCalls).toBe(replies.length);
    expect(host.cohortCalls).toHaveLength(1);
    // The accepted sibling's output was never delivered to the machine.
    expect(
      fsmStates(telemetry).some(({ state }) =>
        (state.activeStateIds as string[]).includes('betaComplete'),
      ),
    ).toBe(false);
    // No continuation: no checkpoint names a member's call, and no retry
    // continues it.
    expect(runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toBeUndefined();
    expect(
      runtime.describe!().actions.filter(({ id }) => id.startsWith('retry:')),
    ).toEqual([]);
    if (exclusiveCheck !== undefined) {
      await runtime.dispose();
      return;
    }
    // Boss's words find no call parked open there; the ordinary entry the
    // failure state offers starts every member afresh as a new cohort.
    const before = prompts.length;
    restarted = true;
    await expect(
      runtime.handleBossInput(turn('Pick a queue design.')),
    ).resolves.toMatchObject({
      outcome: 'terminal',
      output: { proposals: { alpha: 'alpha proposal', beta: 'beta proposal' } },
    });
    // With no call parked open, the text is the failure state's own entry,
    // never classified as the continuation of a member's call.
    expect(classifierPrompts).toEqual([]);
    expect(host.cohortCalls).toHaveLength(2);
    expect([...prompts.slice(before)].sort()).toEqual([
      'Role: alpha\n' + PLAYER_FINISH_INSTRUCTION + '\n\nPropose a design for Pick a queue design..',
      'Role: beta\n' + PLAYER_FINISH_INSTRUCTION + '\n\nPropose a design for Pick a queue design..',
    ]);
    await runtime.dispose();
  });

  // call-continuation-17: a member's later exchange runs exclusively, so a
  // sibling whose follow-up waits its turn behind a member's failing later
  // exchange never starts.
  it('never starts a member waiting its turn behind a sibling that fails a later exchange, failing the cohort under the cause decided first', async () => {
    const host = cohortHost();
    const calls = { alpha: 0, beta: 0 };
    let betaSignal: AbortSignal | undefined;
    const { ports } = makeRecordingPorts({
      callPlayer: async (roleId, _prompt, signal) => {
        const count = ++calls[roleId as PairRole];
        if (count === 1) return { status: 'ok', finalText: STILL_WORKING };
        if (roleId === 'alpha') return { status: 'error', error: 'alpha refused' };
        betaSignal = signal;
        return await new Promise<PlayerResult>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        });
      },
      callJudge: async () => notYetReading,
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    const run = runtime.handleBossInput(turn('Pick a cache design.'));
    const cause = {
      code: 'player-failed',
      evidence: {
        roleId: 'alpha',
        error: { name: 'Error', message: 'alpha refused' },
      },
    };
    await expect(run).resolves.toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
      error: { cause },
    });
    // Alpha, released first, followed up first; beta's follow-up waited
    // its turn and never started once the cohort failed.
    expect(calls).toEqual({ alpha: 2, beta: 1 });
    expect(betaSignal).toBeUndefined();
    expect(host.exclusiveCalls).toEqual(['askAlpha']);
    expect(runtime.describe!().lastError?.cause).toEqual(cause);
    await runtime.dispose();
  });

  it("cancels a member's follow-up in flight when its sibling's first reading parks its call, failing the cohort under the sibling's cause", async () => {
    const host = cohortHost();
    const calls = { alpha: 0, beta: 0 };
    let betaSignal: AbortSignal | undefined;
    const { ports, telemetry } = makeRecordingPorts({
      callPlayer: async (roleId, _prompt, signal) => {
        const count = ++calls[roleId as PairRole];
        if (count === 1) {
          return {
            status: 'ok',
            finalText: roleId === 'alpha' ? 'I will not propose anything.' : STILL_WORKING,
          };
        }
        betaSignal = signal;
        return await new Promise<PlayerResult>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        });
      },
      callJudge: async (prompt) =>
        pairRoleOf(prompt) === 'alpha'
          ? JSON.stringify({ reading: 'none-can-fit', account: 'It refuses the step.' })
          : notYetReading,
      // Alpha's call parks only once the record of its settlement is saved,
      // by which time beta's follow-up is in flight.
      recordStep: async (step) => {
        if (step.result?.exchange !== 'none-can-fit') return;
        while (betaSignal === undefined) {
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
      },
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    const cause = {
      code: 'no-outcome',
      evidence: { reply: 'none-can-fit', account: 'It refuses the step.' },
    };
    await expect(
      runtime.handleBossInput(turn('Pick a cache design.')),
    ).resolves.toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
      error: { cause },
    });
    expect(calls).toEqual({ alpha: 1, beta: 2 });
    expect(betaSignal?.aborted).toBe(true);
    const finishes = playbookTraces(telemetry)
      .filter(({ type }) => type === 'player.call.finished')
      .map(({ payload }) => {
        const { roleId, status } = payload as { roleId: string; status: string };
        return { roleId, status };
      });
    expect(finishes.filter(({ roleId }) => roleId === 'beta').at(-1)).toEqual({
      roleId: 'beta',
      status: 'aborted',
    });
    expect(runtime.describe!().lastError?.cause).toEqual(cause);
    await runtime.dispose();
  });

  // call-continuation-17: with both members read not yet, each is followed
  // up within its own allowance in turn, whichever finished its first
  // exchange first, and the cohort settles with every outcome.
  it.each([
    { name: 'alpha', first: 'alpha' as const },
    { name: 'beta', first: 'beta' as const },
  ])('follows up both members read not yet one at a time and delivers both outcomes where $name finishes its first exchange first', async ({ first }) => {
    const host = cohortHost();
    const calls = { alpha: 0, beta: 0 };
    const later: Array<{ roleId: string; event: 'start' | 'finish' }> = [];
    let laterInFlight = 0;
    let laterMost = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async (roleId) => {
        const count = ++calls[roleId as PairRole];
        if (count === 1) {
          await new Promise((resolve) => setTimeout(resolve, roleId === first ? 1 : 10));
          return { status: 'ok', finalText: STILL_WORKING };
        }
        later.push({ roleId, event: 'start' });
        laterMost = Math.max(laterMost, ++laterInFlight);
        try {
          await new Promise((resolve) => setTimeout(resolve, 5));
        } finally {
          laterInFlight -= 1;
          later.push({ roleId, event: 'finish' });
        }
        return { status: 'ok', finalText: `${roleId} proposal` };
      },
      callJudge: async (prompt) =>
        judgedOutput(prompt) === STILL_WORKING
          ? notYetReading
          : JSON.stringify({ guard: 'proposed' }),
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput(turn('Pick a cache design.')),
    ).resolves.toMatchObject({
      outcome: 'terminal',
      output: {
        proposals: { alpha: 'alpha proposal', beta: 'beta proposal' },
      },
    });
    expect(runtime.describe!().lastError).toBeUndefined();
    expect(calls).toEqual({ alpha: 2, beta: 2 });
    // The later exchanges never overlapped, the member read first going first.
    expect(laterMost).toBe(1);
    const second = first === 'alpha' ? 'beta' : 'alpha';
    expect(later).toEqual([
      { roleId: first, event: 'start' },
      { roleId: first, event: 'finish' },
      { roleId: second, event: 'start' },
      { roleId: second, event: 'finish' },
    ]);
    expect(host.exclusiveCalls).toEqual(
      first === 'alpha' ? ['askAlpha', 'askBeta'] : ['askBeta', 'askAlpha'],
    );
    await runtime.dispose();
  });

  it('keeps several pending questions, offers each to the classifier, and requires the answered questionId', async () => {
    const host = cohortHost();
    let alphaCalls = 0;
    const classifierReplies = [
      JSON.stringify({ type: 'BOSS_REPLY' }),
      JSON.stringify({ type: 'BOSS_REPLY', questionId: 'askAlpha' }),
    ];
    const classifierPrompts: string[] = [];
    const { ports, statuses, telemetry } = makeRecordingPorts({
      callPlayer: async (roleId) => {
        if (roleId === 'alpha') alphaCalls += 1;
        return {
          status: 'ok',
          finalText:
            roleId === 'alpha' && alphaCalls > 1
              ? 'Alpha proposal'
              : `Need ${roleId} input?`,
        };
      },
      callJudge: async (prompt) => {
        if (prompt.startsWith(PAIR_CLASSIFIER)) {
          classifierPrompts.push(prompt);
          return classifierReplies.shift()!;
        }
        return JSON.stringify({
          guard: judgedOutput(prompt).includes('Need ') ? 'needsBossReply' : 'proposed',
        });
      },
    });
    const preparePlayerEntry = vi.fn(async () => {});
    const runtime = createPairRuntimeFactory({
      ...host.construction,
      hostCapabilities: { ...host.construction.hostCapabilities, preparePlayerEntry },
    });
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput(turn('Pick a cache design.')),
    ).resolves.toMatchObject({ outcome: 'quiescent' });

    const both = [
      {
        questionId: 'askAlpha',
        asker: { kind: 'role', roleId: 'alpha' },
        question: 'Need alpha input?',
        sourceItem: 'PAIR-1',
      },
      {
        questionId: 'askBeta',
        asker: { kind: 'role', roleId: 'beta' },
        question: 'Need beta input?',
        sourceItem: 'PAIR-2',
      },
    ];
    expect(runtime.exportSnapshot!()!.pendingBossQuestions).toEqual(both);
    expect(runtime.describe!().pendingQuestions).toEqual(both);
    const parked = fsmStates(telemetry).at(-1)!;
    expect(parked).not.toHaveProperty('pendingBossQuestion');
    expect(
      parked.pendingBossQuestions.map(
        ({ questionId }: { questionId: string }) => questionId,
      ),
    ).toEqual(['askAlpha', 'askBeta']);
    expect(statuses.map(({ message }) => message)).toEqual(
      expect.arrayContaining([
        'alpha asks: Need alpha input?',
        '◆ awaiting Boss reply · askAlpha · alpha · PAIR-1',
        'beta asks: Need beta input?',
        '◆ awaiting Boss reply · askBeta · beta · PAIR-2',
      ]),
    );

    expect(statuses.filter(({ message }) =>
      message.includes(' asks: ') || message.startsWith('◆ awaiting Boss reply'),
    )).toHaveLength(4);
    expect(statuses.filter(({ data }) =>
      (data as { kind?: string } | undefined)?.kind === 'boss-question',
    )).toHaveLength(4);

    // A reply that names no question is refused without moving the FSM.
    await expect(
      runtime.handleBossInput(turn('Use the faster one.')),
    ).resolves.toMatchObject({ outcome: 'no-action' });
    expect(classifierPrompts[0]).toContain('Pending question id: askAlpha');
    expect(classifierPrompts[0]).toContain('Pending question id: askBeta');
    expect(classifierPrompts[0]).toContain(
      '- { "type": "BOSS_REPLY", "questionId": "askAlpha" } (questionId one of "askAlpha", "askBeta")',
    );
    expect(statuses.map(({ message }) => message)).toContain(
      'Classifier omitted or invalidated questionId for BOSS_REPLY',
    );

    // Naming a question resumes only its region, exclusively.
    await expect(
      runtime.handleBossInput(turn('Use the faster one.')),
    ).resolves.toMatchObject({ outcome: 'quiescent' });
    expect(alphaCalls).toBe(2);
    expect(host.cohortCalls).toHaveLength(1);
    expect(host.exclusiveCalls).toEqual(['askAlpha']);
    expect(preparePlayerEntry).not.toHaveBeenCalled();
    expect(runtime.exportSnapshot!()!.pendingBossQuestions).toEqual([both[1]]);
    await runtime.dispose();
  });

  it.each(['acknowledges', 'rejects'] as const)(
    'gates cohort admission while the host %s the unavailable position',
    async (save) => {
      const host = cohortHost();
      const release = deferredValue<void>();
      const recordPosition = vi.fn(async () => {});
      const recordUnavailablePosition = vi.fn(async () => {}).mockImplementationOnce(async () => {
        await release.promise;
        if (save === 'rejects') throw new Error('Unavailable position save failed.');
      });
      const recordStep = vi.fn<NonNullable<PlaybookPorts['recordStep']>>(async (step) => {
        if (step.result === undefined) expect(host.ledger().boundaries).toHaveLength(2);
      });
      const callPlayer = vi.fn(async (roleId: string) => ({
        status: 'ok' as const,
        finalText: `${roleId} proposal`,
      }));
      const { ports } = makeRecordingPorts({
        callPlayer,
        callJudge: async () => JSON.stringify({ guard: 'proposed' }),
        recordPosition,
        recordUnavailablePosition,
        recordStep,
      });
      const runtime = createPairRuntimeFactory(host.construction);
      await runtime.init(makeSession(ports));
      const run = runtime.handleBossInput(turn('Pick a cache design.'));
      try {
        await vi.waitFor(() => expect(recordUnavailablePosition.mock.calls).toEqual([[], []]));
        expect(host.cohortCalls).toEqual([]);
        expect(host.ledger().boundaries).toEqual([]);
        expect(recordStep).not.toHaveBeenCalled();
        expect(callPlayer).not.toHaveBeenCalled();
      } finally {
        release.resolve();
      }
      if (save === 'rejects') {
        await expect(run).resolves.toMatchObject({
          outcome: 'failed',
          error: { message: 'Unavailable position save failed.' },
        });
        expect(host.cohortCalls).toEqual([]);
        expect(host.ledger().boundaries).toEqual([]);
        expect(recordStep).not.toHaveBeenCalled();
        expect(callPlayer).not.toHaveBeenCalled();
      } else {
        await expect(run).resolves.toMatchObject({ outcome: 'terminal' });
        expect(host.cohortCalls).toHaveLength(1);
        expect(recordStep).toHaveBeenCalledTimes(4);
        expect(callPlayer).toHaveBeenCalledTimes(2);
      }
      expect(recordPosition).not.toHaveBeenCalled();
      await runtime.dispose();
    },
  );

  it('exports a parked parallel state and restores it with every pending question', async () => {
    const host = cohortHost();
    let alphaCalls = 0;
    const script = (): Partial<PlaybookPorts> => ({
      callPlayer: async (roleId) => {
        if (roleId === 'alpha') alphaCalls += 1;
        return {
          status: 'ok',
          finalText:
            roleId === 'alpha' && alphaCalls > 1
              ? 'Alpha proposal'
              : `Need ${roleId} input?`,
        };
      },
      callJudge: async (prompt) =>
        prompt.startsWith(PAIR_CLASSIFIER)
          ? JSON.stringify({ type: 'BOSS_REPLY', questionId: 'askAlpha' })
          : JSON.stringify({
              guard: judgedOutput(prompt).includes('Need ') ? 'needsBossReply' : 'proposed',
            }),
    });
    const source = createPairRuntimeFactory(host.construction);
    const steps: PlaybookStepRecord[] = [];
    const sourcePorts = makeRecordingPorts({
      ...script(),
      recordStep: async (step, position) => {
        steps.push(step);
        // A single-invocation checkpoint cannot represent two active lanes.
        // Both starts/results still survive; a crash takes the safe exit.
        expect(position).toBeUndefined();
      },
    });
    const session = makeSession(sourcePorts.ports);
    await source.init(session);
    await source.handleBossInput(turn('Pick a cache design.'));
    const snapshot = source.exportSnapshot!()!;
    expect(
      steps.filter(({ result }) => result === undefined)
        .map(({ stateId }) => stateId).sort(),
    ).toEqual(['askAlpha', 'askBeta']);
    expect(
      steps.filter(({ result }) => result !== undefined)
        .map(({ stateId }) => stateId).sort(),
    ).toEqual(['askAlpha', 'askBeta']);
    expect(new Set(steps.map(({ id }) => id)).size).toBe(2);
    expect(snapshot.recoveryCheckpoint).toBeUndefined();
    expect(snapshot.state.activeStateIds).toEqual([
      'proposals',
      'waitAlpha',
      'waitBeta',
    ]);
    expect(snapshot.state).not.toHaveProperty('stateId');
    await source.dispose();

    const restoredPorts = makeRecordingPorts(script());
    const restored = createPairRuntimeFactory(host.construction);
    await restored.restore!(
      { ...session, ports: restoredPorts.ports },
      JSON.parse(JSON.stringify(snapshot)) as PlaybookRuntimeSnapshot,
    );
    expect(restoredPorts.telemetry).toEqual([]);
    expect(
      restored.describe!().pendingQuestions.map(({ questionId }) => questionId),
    ).toEqual(['askAlpha', 'askBeta']);
    await expect(
      restored.handleBossInput(turn('Use the faster one.')),
    ).resolves.toMatchObject({ outcome: 'quiescent' });
    expect(host.exclusiveCalls).toEqual(['askAlpha']);
    expect(
      restored
        .exportSnapshot!()!
        .pendingBossQuestions.map(({ questionId }) => questionId),
    ).toEqual(['askBeta']);
    await restored.dispose();
  });

  it('keeps a resumed proposal position unavailable after its sibling has completed', async () => {
    const host = cohortHost();
    let alphaCalls = 0;
    const positions: Array<PlaybookRuntimeSnapshot | undefined> = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (roleId) => ({
        status: 'ok',
        finalText: roleId === 'alpha' && ++alphaCalls === 1
          ? 'Which cache should I use?'
          : `${roleId} proposal`,
      }),
      callJudge: async (prompt) => prompt.startsWith(PAIR_CLASSIFIER)
        ? JSON.stringify({ type: 'BOSS_REPLY', questionId: 'askAlpha' })
        : JSON.stringify({
            guard: judgedOutput(prompt).includes('Which cache should I use?')
              ? 'needsBossReply' : 'proposed',
          }),
      recordStep: async (step, position) => {
        if (step.result === undefined) positions.push(position);
      },
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    await runtime.handleBossInput(turn('Pick a cache design.'));
    expect(runtime.exportSnapshot!()!.state.activeStateIds).toEqual([
      'betaComplete', 'proposals', 'waitAlpha',
    ]);
    await expect(runtime.handleBossInput(turn('Use Redis.')))
      .resolves.toMatchObject({ outcome: 'terminal' });
    expect(host.cohortCalls).toHaveLength(1);
    expect(host.exclusiveCalls).toEqual(['askAlpha']);
    expect(positions).toEqual([undefined, undefined, undefined]);
    await runtime.dispose();
  });

  it('retries a saved sequential step after a parallel join without repeating either proposal', async () => {
    const config = cloneMachineConfig(pairMachine.config);
    config.states.proposals.onDone.target = 'followUp';
    config.states.followUp = {
      tags: ['playbook.busy'],
      meta: roleMeta('followUp', 'alpha'),
      invoke: {
        src: 'player',
        input: {
          stateId: 'followUp',
          role: 'alpha',
          sourceItem: 'PAIR-3',
          prompt: 'Finish the selected proposal.',
          result: { proposed: 'Output shall include `proposal: <verbatim final text>`.' },
        },
        onDone: { target: 'done' },
        onError: {
          target: 'failed',
          actions: assign({ lastError: ({ event }: any) => event.error }),
        },
      },
    };
    const createRuntime = createXStatePlaybookRuntime(createMachine(config), {
      ...pairSpec,
      roleStates: {
        ...pairSpec.roleStates,
        followUp: { role: 'alpha', label: 'followUp state' },
      },
      outcomeAuthority: {
        governedPlayerStates: {
          ...pairSpec.outcomeAuthority!.governedPlayerStates,
          followUp: { proposed: PAIR_OUTCOMES.proposed },
        },
      },
    });
    const host = cohortHost();
    const prompts: string[] = [];
    const positions: Array<PlaybookRuntimeSnapshot | undefined> = [];
    const preBoundaryPositions: PlaybookRuntimeSnapshot[] = [];
    const recordUnavailablePosition = vi.fn(async () => {});
    let followUpCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async (roleId, prompt) => {
        prompts.push(prompt);
        if (prompt.endsWith('\n\nFinish the selected proposal.') && ++followUpCalls === 1) {
          return { status: 'error', error: 'Temporary connection failure' };
        }
        return { status: 'ok', finalText: `${roleId} proposal` };
      },
      callJudge: async () => JSON.stringify({ guard: 'proposed' }),
      recordPosition: async (position) => { preBoundaryPositions.push(position); },
      recordUnavailablePosition,
      recordStep: async (step, position) => {
        if (step.result === undefined) positions.push(position);
      },
    });
    const session = makeSession(ports);
    const source = createRuntime(host.construction);
    await source.init(session);
    await expect(
      source.handleBossInput(turn('Pick a cache design.')),
    ).resolves.toMatchObject({ outcome: 'failed' });
    expect(positions.slice(0, 2)).toEqual([undefined, undefined]);
    expect(positions[2]?.recoveryCheckpoint?.stateId).toBe('followUp');
    expect(preBoundaryPositions).toHaveLength(1);
    expect(preBoundaryPositions[0]?.recoveryCheckpoint).toMatchObject({
      stateId: 'followUp', call: { exchanges: 0 },
    });
    expect(recordUnavailablePosition).toHaveBeenCalledTimes(2);
    const snapshot = JSON.parse(
      JSON.stringify(source.exportSnapshot!()!),
    ) as PlaybookRuntimeSnapshot;
    expect(snapshot.recoveryCheckpoint?.stateId).toBe('followUp');
    await source.dispose();

    const restored = createRuntime(host.construction);
    await restored.restore!(session, snapshot);
    expect(prompts).toHaveLength(3);
    expect(restored.describe!().actions).toContainEqual({
      id: 'retry:step', label: 'Retry: followUp state', standing: 'ready',
    });
    await expect(restored.apply!({
      actionId: 'retry:step', key: 'retry-follow-up', signal: new AbortController().signal,
    })).resolves.toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
    expect(host.cohortCalls).toHaveLength(1);
    expect(host.exclusiveCalls).toEqual(['followUp', 'followUp']);
    expect(prompts).toHaveLength(4);
    await restored.dispose();
  });

  it('restarts both regions as a new cohort when Boss interrupts the parallel state', async () => {
    const host = cohortHost();
    const prompts: string[] = [];
    let interrupted = false;
    const { ports } = makeRecordingPorts({
      callPlayer: async (roleId, prompt) => {
        prompts.push(prompt);
        return {
          status: 'ok',
          finalText: interrupted ? `${roleId} proposal` : `Need ${roleId} input?`,
        };
      },
      callJudge: async (prompt) => {
        if (prompt.startsWith(PAIR_CLASSIFIER)) {
          interrupted = true;
          return JSON.stringify({ type: 'BOSS_INTERRUPT', targetId: 'proposals' });
        }
        return JSON.stringify({
          guard: judgedOutput(prompt).includes('Need ') ? 'needsBossReply' : 'proposed',
        });
      },
    });
    const runtime = createPairRuntimeFactory(host.construction);
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput(turn('Pick a cache design.')),
    ).resolves.toMatchObject({ outcome: 'quiescent' });
    await expect(
      runtime.handleBossInput(turn('Pick a queue design instead.')),
    ).resolves.toMatchObject({
      outcome: 'terminal',
      output: { proposals: { alpha: 'alpha proposal', beta: 'beta proposal' } },
    });
    expect(host.cohortCalls).toHaveLength(2);
    expect(host.exclusiveCalls).toEqual([]);
    expect([...prompts.slice(2)].sort()).toEqual([
      'Role: alpha\n' + PLAYER_FINISH_INSTRUCTION + '\n\nPropose a design for Pick a queue design instead..',
      'Role: beta\n' + PLAYER_FINISH_INSTRUCTION + '\n\nPropose a design for Pick a queue design instead..',
    ]);
    await runtime.dispose();
  });
});

/** Deep-copy a machine config, keeping its guard and action functions. */
function cloneMachineConfig(value: unknown): any {
  if (Array.isArray(value)) return value.map(cloneMachineConfig);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, member]) => [
        key,
        cloneMachineConfig(member),
      ]),
    );
  }
  return value;
}

// W-23 shape 3: a direct-Captain state reads Boss's answer to a go/no-go
// question. The hidden judge added a field the `rejected` outcome does not
// declare, and the adjudicator threw it as an uncaught control-plane error
// after Boss's "no" had been delivered (DR-089).
const ROLLOUT_RESULTS = {
  approved:
    'Boss answered yes. On this outcome the playbook ends reporting the plan as approved for rollout, returning the latest commit hash and the plan path.',
  rejected:
    "Boss answered no. On this outcome the playbook ends reporting the plan as rejected, returning the plan path and Boss's reason as given in the answer.",
  needsBossReply:
    "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
} as const;

const rolloutConfirmationMachine = createMachine({
  id: 'rollout-confirmation',
  context: {
    answer: undefined as string | undefined,
    lastError: undefined as unknown,
  },
  initial: 'ready',
  states: {
    ready: {
      meta: meta('ready'),
      tags: ['playbook.parked'],
      on: {
        GO: {
          target: 'confirmRollout',
          actions: assign({
            answer: ({ event }) => (event as { answer: string }).answer,
          }),
        },
      },
    },
    confirmRollout: {
      meta: meta('confirmRollout'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'captain',
        input: ({ context }) => ({
          stateId: 'confirmRollout',
          sourceItem: 'ROLLOUT-5',
          prompt: 'Boss answered the go/no-go question: <answer>',
          answer: context.answer,
          result: ROLLOUT_RESULTS,
        }),
        onDone: [
          {
            guard: ({ event }) =>
              (event.output as { guard: string }).guard === 'approved',
            target: 'approved',
          },
          {
            guard: ({ event }) =>
              (event.output as { guard: string }).guard === 'rejected',
            target: 'rejected',
          },
          { target: 'failed' },
        ],
        onError: {
          target: 'failed',
          actions: assign({ lastError: ({ event }) => event.error }),
        },
      },
    },
    approved: { meta: meta('approved'), tags: ['playbook.parked'] },
    rejected: { meta: meta('rejected'), tags: ['playbook.parked'] },
    failed: {
      meta: meta('failed'),
      tags: ['playbook.parked'],
      on: { GO: 'confirmRollout' },
    },
  },
});

const createRolloutConfirmationRuntime = () =>
  createXStatePlaybookRuntime(rolloutConfirmationMachine, {
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: (value) => (value ?? {}) as Record<string, never>,
    roleStates: {},
    entryEvent: { type: 'GO', textField: 'answer' },
    outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
  })(governedRuntimeConstruction({}, 'rollout'));

const ROLLOUT_CAPTAIN_REPLY = [
  "I haven't started the rollout, because you said no.",
  'The plan stays as the record, unchanged: `docs/rollouts/account-activity-66e9620.md` at commit `6e075a2`.',
].join('\n');

describe('DR-089 direct-Captain adjudication reply shapes', () => {
  it('prints each outcome\'s reply shape and corrects an undeclared field once (W-23 trace)', async () => {
    const judgePrompts: string[] = [];
    const replies = [
      '{"guard":"rejected","planPath":"docs/rollouts/account-activity-66e9620.md"}',
      '{"guard":"rejected"}',
    ];
    const { ports } = makeRecordingPorts({
      callCaptain: async () => ({ status: 'ok', finalText: ROLLOUT_CAPTAIN_REPLY }),
      callJudge: async (prompt) => {
        judgePrompts.push(prompt);
        const reply = replies.shift();
        if (reply === undefined) throw new Error('unexpected judge call');
        return reply;
      },
    });
    const runtime = createRolloutConfirmationRuntime();
    await runtime.init(makeSession(ports));

    const result = await runtime.handleBossInput(
      turn('No. Do not start the rollout; the plan stays as the record.'),
    );

    expect(result.state.stateId).toBe('rejected');
    expect(judgePrompts).toHaveLength(2);
    expect(judgePrompts[0]).toContain(
      `- \`rejected\` — ${ROLLOUT_RESULTS.rejected}\n` +
        '  Reply exactly: { "guard": "rejected" }',
    );
    expect(judgePrompts[0]).toContain(
      `- \`needsBossReply\` — ${ROLLOUT_RESULTS.needsBossReply}\n` +
        '  Reply exactly: { "guard": "needsBossReply" }\n' +
        '  Runtime-supplied, do not include: `question`',
    );
    expect(judgePrompts[0]).not.toContain('structurally invalid');
    expect(judgePrompts[1]).toContain(
      'Your first reply was structurally invalid:\n\n```\n' +
        '{"guard":"rejected","planPath":"docs/rollouts/account-activity-66e9620.md"}\n```',
    );
    expect(judgePrompts[1]).toContain(
      'Validation error: adjudicate: judge response supplied undeclared field "planPath" for guard "rejected"',
    );
    await runtime.dispose();
  });

  it('parks a twice-invalid Captain adjudication for Boss as a decided judge failure', async () => {
    let judgeCalls = 0;
    const { ports } = makeRecordingPorts({
      callCaptain: async () => ({ status: 'ok', finalText: ROLLOUT_CAPTAIN_REPLY }),
      callJudge: async () => {
        judgeCalls += 1;
        return '{"guard":"rejected","planPath":"docs/rollouts/account-activity-66e9620.md"}';
      },
    });
    const runtime = createRolloutConfirmationRuntime();
    await runtime.init(makeSession(ports));

    const result = await runtime.handleBossInput(turn('No.'));

    expect(judgeCalls).toBe(2);
    expect(result.outcome).toBe('failed');
    expect(result.state.stateId).toBe('failed');
    expect('error' in result ? result.error : undefined).toMatchObject({
      cause: {
        code: 'judge-failed',
        evidence: { reason: 'corrective semantic candidate is invalid' },
      },
    });
    expect(runtime.describe?.().state.stateId).toBe('failed');
    await runtime.dispose();
  });
});

// DR-090 / PBRT-104, PBRT-105, PBRT-106: an Analyst asks the Boss twice
// before a Lead, whose Source retains nothing, reviews the plan. Every call
// opens with its role and model; every call after a reply hears the run's
// exchanges, marked rather than worded; the run keeps them across restore.
describe('every role hears the Boss (DR-090)', () => {
  const askResult = {
    planned: 'The plan is complete.',
    needsBossReply:
      'The analyst asked Boss a question. Output shall include `question: <verbatim question>`.',
  };
  const exchangeMachine = createMachine({
    id: 'exchange',
    context: () => ({
      task: undefined as string | undefined,
      pendingBossQuestion: undefined as
        | {
            questionId: string;
            resumeStateId: string;
            sourceItem: string;
            asker: { kind: 'role'; roleId: string };
            question: string;
          }
        | undefined,
      bossReply: undefined as string | undefined,
      asked: 0,
      lastError: undefined as unknown,
    }),
    initial: 'ready',
    states: {
      ready: {
        meta: meta('ready'),
        tags: ['playbook.parked'],
        on: {
          START: {
            target: 'plan',
            actions: assign({
              task: ({ event }) => (event as { task: string }).task,
            }),
          },
        },
      },
      plan: {
        meta: roleMeta('plan', 'analyst'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'player',
          input: ({ context }) => ({
            stateId: 'plan',
            role: 'analyst',
            sourceItem: 'EX-1',
            prompt: 'Plan: <task>',
            task: context.task,
            ...(context.pendingBossQuestion !== undefined &&
            context.bossReply !== undefined
              ? {
                  pendingBossQuestion: context.pendingBossQuestion,
                  bossReply: context.bossReply,
                }
              : {}),
            result: askResult,
          }),
          onDone: [
            {
              guard: ({ event }) =>
                (event.output as { guard: string }).guard === 'needsBossReply',
              target: 'awaitBossReply',
              actions: [
                {
                  type: 'playbook.acceptedOutcome',
                  params: {
                    source: 'plan',
                    target: 'awaitBossReply',
                    acceptedOutcome: 'needsBossReply',
                  },
                },
                assign({
                  asked: ({ context }) => context.asked + 1,
                  bossReply: () => undefined,
                  pendingBossQuestion: ({ context, event }) => ({
                    questionId: `q-${context.asked + 1}`,
                    resumeStateId: 'plan',
                    sourceItem: 'EX-1',
                    asker: { kind: 'role', roleId: 'analyst' },
                    question: (event.output as { question: string }).question,
                  }),
                }),
              ],
            },
            {
              target: 'review',
              actions: [
                {
                  type: 'playbook.acceptedOutcome',
                  params: {
                    source: 'plan',
                    target: 'review',
                    acceptedOutcome: 'planned',
                  },
                },
                assign({
                  pendingBossQuestion: () => undefined,
                  bossReply: () => undefined,
                }),
              ],
            },
          ],
          onError: {
            target: 'failed',
            actions: assign({ lastError: ({ event }) => event.error }),
          },
        },
      },
      awaitBossReply: {
        meta: meta('awaitBossReply'),
        tags: ['playbook.parked'],
        on: {
          BOSS_REPLY: {
            target: 'plan',
            actions: assign({
              bossReply: ({ event }) => (event as { answer: string }).answer,
            }),
          },
        },
      },
      review: {
        meta: roleMeta('review', 'lead'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'player',
          input: {
            stateId: 'review',
            role: 'lead',
            sourceItem: 'EX-2',
            prompt: 'Review the plan.',
            result: { reviewed: 'The review is complete.' },
          },
          onDone: {
            target: 'done',
            actions: {
              type: 'playbook.acceptedOutcome',
              params: {
                source: 'review',
                target: 'done',
                acceptedOutcome: 'reviewed',
              },
            },
          },
          onError: {
            target: 'failed',
            actions: assign({ lastError: ({ event }) => event.error }),
          },
        },
      },
      failed: {
        meta: meta('failed'),
        tags: ['playbook.parked'],
        on: { START: 'plan' },
      },
      done: { meta: meta('done'), type: 'final' },
    },
  }, {
    actions: { 'playbook.acceptedOutcome': () => undefined },
  });
  const createExchangeRuntime = createXStatePlaybookRuntime<
    Record<string, never>,
    object
  >(exchangeMachine, {
    label: 'exchange',
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'task' },
    roleStates: {
      plan: { role: 'analyst', label: 'plan state' },
      review: { role: 'lead', label: 'review state' },
    },
    verbatimPayloadFields: new Set(['question']),
    outcomeAuthority: {
      governedPlayerStates: {
        plan: {
          planned: { fields: {}, repositoryDisposition: 'unchanged' },
          needsBossReply: {
            fields: { question: 'presentation' },
            repositoryDisposition: 'unchanged',
          },
        },
        review: {
          reviewed: { fields: {}, repositoryDisposition: 'unchanged' },
        },
      },
    },
  });
  const Q1 = '第一轮：产品经理要哪个市场？';
  const A1 = '  先做华东市场。\r\n只做企业客户。\n';
  const Q2 = 'Which launch month?';
  const A2 = 'March.';

  it('opens every call with its role and model and relays the run\'s exchanges to every role', async () => {
    const calls: { roleId: string; prompt: string }[] = [];
    const finals = [Q1, Q2, 'The plan is ready.'];
    const { ports } = makeRecordingPorts({
      callPlayer: async (roleId, prompt) => {
        calls.push({ roleId, prompt });
        return {
          status: 'ok',
          finalText:
            roleId === 'analyst' ? (finals.shift() ?? 'Another plan.') : 'Reviewed.',
        };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          return '{"type":"BOSS_REPLY"}';
        }
        const last = calls.at(-1)!;
        if (last.roleId === 'lead') return '{"guard":"reviewed"}';
        return calls.length <= 2
          ? '{"guard":"needsBossReply"}'
          : '{"guard":"planned"}';
      },
    });
    const session: PlaybookSession = {
      ...makeSession(ports),
      roleBindings: {
        analyst: { playerId: 'p.analyst', promptIdentity: 'gpt-6.1-sol' },
        lead: { playerId: 'p.lead', promptIdentity: 'claude-opus-5' },
      },
    };
    const first = createExchangeRuntime(
      governedRuntimeConstruction({}, 'factory-test'),
    );
    await first.init(session);
    await expect(first.handleBossInput(turn('the spring launch'))).resolves
      .toMatchObject({ state: { stateId: 'awaitBossReply' } });
    expect(calls[0]!.prompt).toBe(
      'Role: analyst · Model: gpt-6.1-sol\n' + PLAYER_FINISH_INSTRUCTION + '\n\nPlan: the spring launch',
    );
    // call-continuation-18: the block's second line is exactly the
    // instruction to finish, wait, and verify.
    expect(calls[0]!.prompt.split('\n')[1]).toBe(PLAYER_FINISH_INSTRUCTION);
    expect(first.exportSnapshot!()).not.toHaveProperty('bossExchanges');

    await expect(first.handleBossInput(turn(A1))).resolves.toMatchObject({
      state: { stateId: 'awaitBossReply' },
    });
    // The asking role's continuation: its question and the reply verbatim,
    // each after its marker line, no English framing (PBRT-92).
    expect(calls[1]!.prompt).toBe(
      [
        `Role: analyst · Model: gpt-6.1-sol\n${PLAYER_FINISH_INSTRUCTION}`,
        `? ⟶\n${Q1}`,
        `Boss ⟶\n${A1}`,
        'Plan: the spring launch',
      ].join('\n\n'),
    );
    const parked = JSON.parse(
      JSON.stringify(first.exportSnapshot!()),
    ) as PlaybookRuntimeSnapshot;
    expect(parked.bossExchanges).toEqual([{ question: Q1, reply: A1 }]);
    await first.dispose();

    // The run's exchanges survive a restore into a fresh runtime.
    const restored = createExchangeRuntime(
      governedRuntimeConstruction({}, 'factory-test', [], parked.effectLedger),
    );
    await restored.restore!(session, parked);
    await expect(restored.handleBossInput(turn(A2))).resolves.toMatchObject({
      outcome: 'terminal',
    });
    // The second continuation hears the first exchange before its own.
    expect(calls[2]!.prompt).toBe(
      [
        `Role: analyst · Model: gpt-6.1-sol\n${PLAYER_FINISH_INSTRUCTION}`,
        `? ⟶\n${Q1}`,
        `Boss ⟶\n${A1}`,
        `? ⟶\n${Q2}`,
        `Boss ⟶\n${A2}`,
        'Plan: the spring launch',
      ].join('\n\n'),
    );
    // The Lead, whose Source retains nothing, hears both exchanges.
    expect(calls[3]).toEqual({
      roleId: 'lead',
      prompt: [
        `Role: lead · Model: claude-opus-5\n${PLAYER_FINISH_INSTRUCTION}`,
        `? ⟶\n${Q1}`,
        `Boss ⟶\n${A1}`,
        `? ⟶\n${Q2}`,
        `Boss ⟶\n${A2}`,
        'Review the plan.',
      ].join('\n\n'),
    });
    for (const { prompt } of calls) {
      expect(prompt).not.toMatch(/Continue the same task|Your previous question|Boss reply:/);
    }

    // A new entry event begins a run that has heard nothing.
    await restored.handleBossInput(turn('the autumn launch'));
    expect(calls[4]!.prompt).toBe(
      'Role: analyst · Model: gpt-6.1-sol\n' + PLAYER_FINISH_INSTRUCTION + '\n\nPlan: the autumn launch',
    );
    await restored.dispose();
  });

  it('names the role alone without bindings and refuses a malformed exchange list', async () => {
    const calls: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_roleId, prompt) => {
        calls.push(prompt);
        return { status: 'ok', finalText: Q1 };
      },
      callJudge: async () => '{"guard":"needsBossReply"}',
    });
    const session = makeSession(ports);
    const runtime = createExchangeRuntime(
      governedRuntimeConstruction({}, 'factory-test'),
    );
    await runtime.init(session);
    await runtime.handleBossInput(turn('the spring launch'));
    expect(calls[0]).toBe('Role: analyst\n' + PLAYER_FINISH_INSTRUCTION + '\n\nPlan: the spring launch');
    expect(calls[0]!.split('\n')[1]).toBe(PLAYER_FINISH_INSTRUCTION);
    const snapshot = JSON.parse(
      JSON.stringify(runtime.exportSnapshot!()),
    ) as PlaybookRuntimeSnapshot;
    await runtime.dispose();

    for (const bossExchanges of [
      [],
      [{ question: Q1, reply: '   ' }],
      [{ question: Q1, reply: A1, asker: 'analyst' }],
    ]) {
      const restored = createExchangeRuntime(
        governedRuntimeConstruction({}, 'factory-test', [], snapshot.effectLedger),
      );
      await expect(
        restored.restore!(session, {
          ...snapshot,
          bossExchanges,
        } as unknown as PlaybookRuntimeSnapshot),
      ).rejects.toThrow(/bossExchanges/);
    }
  });
});


describe('classified entry lifecycle', () => {
  it.each(['direct', 'nested'] as const)('uses the same classified entry for %s requests', async (entry) => {
    const request = 'SDLC-Review/1 {"kind":"review-design"}\n\n> Review « accès » 🧪\n';
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(
      async () => ({ status: 'ok', finalText: 'Complete.' }),
    );
    const callJudge = vi.fn(async (prompt: string) => prompt.includes('Classify the following Boss message')
      ? '{"type":"START","mode":"build"}' : '{"guard":"implemented","summary":"complete"}');
    const { ports } = makeRecordingPorts({ callPlayer, callJudge });
    const { runtime } = classifiedEntryFixture(ports);
    const session = makeSession(ports);
    const parent = makeSession(ports);
    await runtime.init(entry === 'direct' ? session : {
      ...session,
      depth: 1,
      rootSessionId: parent.sessionId,
      parentSessionId: parent.sessionId,
      parentCallId: 'playbook-1',
    });
    try {
      expect(await runtime.handleBossInput(turn(request))).toMatchObject({ outcome: 'terminal' });
      expect(callJudge.mock.calls.filter(([prompt]) => prompt.includes('Classify the following Boss message'))).toHaveLength(1);
      expect(callPlayer).toHaveBeenCalledTimes(1);
      expect(callPlayer.mock.calls[0]?.[1]).toContain(`Implement this task: ${request}`);
    } finally {
      await runtime.dispose();
    }
  });

  it('restarts a finished classified workflow with required mode and exact text', async () => {
    const prompts: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_id, prompt) => { prompts.push(prompt); return { status: 'ok', finalText: 'Complete.' }; },
      callJudge: async (prompt) => prompt.includes('Classify the following Boss message')
        ? '{"type":"START","mode":"build"}' : '{"guard":"implemented","summary":"complete"}',
    });
    const { runtime, readyEntries } = classifiedEntryFixture(ports);
    await runtime.init(makeSession(ports));
    try {
      expect((await runtime.handleBossInput(turn('first'))).outcome).toBe('terminal');
      expect((await runtime.handleBossInput(turn('  second\n'))).outcome).toBe('terminal');
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain('Implement this task:   second\n');
      expect(readyEntries()).toBe(2);
    } finally { await runtime.dispose(); }
  });

  it('starts a new classified run after failure without earlier Boss exchanges', async () => {
    let playerCalls = 0;
    let classification = '{"type":"START","mode":"build"}';
    const prompts: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_id, prompt) => {
        prompts.push(prompt);
        playerCalls += 1;
        if (playerCalls === 2 || playerCalls === 3) return { status: 'error', error: 'read-only fixture failure' };
        return { status: 'ok', finalText: playerCalls === 1 ? 'Which database?' : 'Which new database?' };
      },
      callJudge: async (prompt) => prompt.includes('Classify the following Boss message')
        ? classification : '{"guard":"needsBossReply"}',
    });
    const { runtime, readyEntries } = classifiedEntryFixture(ports);
    await runtime.init(makeSession(ports));
    try {
      expect((await runtime.handleBossInput(turn('old task'))).state.stateId).toBe('awaitBossReply');
      classification = '{"type":"BOSS_REPLY","questionId":"q-1"}';
      expect((await runtime.handleBossInput(turn('use sqlite'))).state.stateId).toBe('failed');
      const exchanges = [{ question: 'Which database?', reply: 'use sqlite' }];
      expect(runtime.exportSnapshot!()!.bossExchanges).toEqual(exchanges);
      classification = '{"type":"START","mode":"guard-refused"}';
      expect((await runtime.handleBossInput(turn('refused new task'))).outcome).toBe('no-action');
      expect(runtime.exportSnapshot!()!.bossExchanges).toEqual(exchanges);
      classification = '{"type":"BOSS_INTERRUPT","targetId":"implement"}';
      expect((await runtime.handleBossInput(turn('continue this run'))).state.stateId).toBe('failed');
      expect(runtime.exportSnapshot!()!.bossExchanges).toEqual(exchanges);
      expect(prompts[2]).toContain('use sqlite');
      classification = '{"type":"START","mode":"build"}';
      expect((await runtime.handleBossInput(turn('  new task\n'))).state.stateId).toBe('awaitBossReply');
      expect(runtime.exportSnapshot!()!.bossExchanges).toBeUndefined();
      expect(prompts[3]).toContain('Implement this task:   new task\n');
      expect(prompts[3]).not.toContain('use sqlite');
      expect(prompts[3]).not.toContain('Which database?');
      expect(readyEntries()).toBe(1);
    } finally { await runtime.dispose(); }
  });

  it('classifies a terminal restart against initial guards without starting work for refused input', async () => {
    let classification = '{"type":"START","mode":"build"}';
    let classifierFailure: Error | undefined;
    let accepted = 0;
    let needsReply = true;
    const onAccepted = () => { accepted += 1; };
    const prompts: string[] = [];
    const classifierPrompts: string[] = [];
    const { ports } = makeRecordingPorts({
      callPlayer: async (_id, prompt) => {
        prompts.push(prompt);
        return { status: 'ok', finalText: needsReply ? 'Which database?' : 'Complete without effects.' };
      },
      callJudge: async (prompt) => {
        if (prompt.includes('Classify the following Boss message')) {
          classifierPrompts.push(prompt);
          if (classifierFailure) throw classifierFailure;
          return classification;
        }
        return needsReply ? '{"guard":"needsBossReply"}' : '{"guard":"implemented","summary":"complete"}';
      },
    });
    const { runtime, readyEntries } = classifiedEntryFixture(ports);
    await runtime.init(makeSession(ports));
    try {
      expect((await runtime.handleBossInput(turn('first task'))).state.stateId).toBe('awaitBossReply');
      needsReply = false;
      classification = '{"type":"BOSS_REPLY","questionId":"q-1"}';
      expect((await runtime.handleBossInput(turn('use sqlite'))).outcome).toBe('terminal');
      expect(prompts[1]).toContain('use sqlite');
      for (const reply of [
        '{"type":"NO_ACTION"}',
        'not json',
        '{"type":"START"}',
        '{"type":"START","mode":"unknown"}',
        '{"type":"START","mode":"guard-refused"}',
        '{"type":"START","mode":"build","task":"injected"}',
        '{"type":"BOSS_INTERRUPT","targetId":"implement"}',
      ]) {
        classification = reply;
        const result = await runtime.handleBossInput({ ...turn('do not restart'), onAccepted });
        expect(result.outcome, reply).toBe('no-action');
        expect(result.state.stateId).toBe('done');
        expect(readyEntries()).toBe(1);
        expect(prompts).toHaveLength(2);
        expect(accepted).toBe(0);
      }
      classifierFailure = new Error('classifier unavailable');
      await expect(runtime.handleBossInput({ ...turn('failed classification'), onAccepted })).rejects.toBe(classifierFailure);
      classifierFailure = undefined;
      const classified = classifierPrompts.length;
      expect((await runtime.handleBossInput({ ...turn('   '), onAccepted })).outcome).toBe('no-action');
      const abort = new AbortController(); abort.abort();
      expect((await runtime.handleBossInput({ text: 'aborted task', signal: abort.signal, onAccepted })).outcome).toBe('aborted');
      expect(classifierPrompts).toHaveLength(classified);
      expect(readyEntries()).toBe(1);
      expect(prompts).toHaveLength(2);
      expect(accepted).toBe(0);
      classification = '{"type":"START","mode":"build"}';
      expect((await runtime.handleBossInput({ ...turn('  second task\n'), onAccepted })).outcome).toBe('terminal');
      expect(classifierPrompts.at(-1)).toContain('Current state: ready');
      expect(prompts).toHaveLength(3);
      expect(prompts[2]).toContain('Implement this task:   second task\n');
      expect(prompts[2]).not.toContain('use sqlite');
      expect(accepted).toBe(1);
      expect(readyEntries()).toBe(2);
    } finally { await runtime.dispose(); }
  });

  it('checks an overridden classifier against detached initial input before reconstructing', async () => {
    const hostInput = { command: 'true', routing: { name: 'original' } };
    const classifierSnapshots: unknown[] = [];
    let mode = 'build';
    let type = 'START';
    let accepted = 0;
    let playerCalls = 0;
    const { ports } = makeRecordingPorts({
      callPlayer: async () => {
        playerCalls += 1;
        return { status: 'ok', finalText: 'Complete.' };
      },
      callJudge: async () => '{"guard":"implemented","summary":"complete"}',
    });
    const { runtime, readyEntries } = classifiedEntryFixture(ports, {
      machineInput: () => hostInput,
      classifyBossText: async (text, _ports, _signal, snapshot) => {
        classifierSnapshots.push(snapshot);
        return { type, mode, task: text, targetId: 'implement' };
      },
    });
    await runtime.init(makeSession(ports));
    const onAccepted = () => { accepted += 1; };
    try {
      expect((await runtime.handleBossInput(turn('first'))).outcome).toBe('terminal');
      for (const rejected of ['guard-refused', 'interrupt']) {
        mode = rejected;
        type = rejected === 'interrupt' ? 'BOSS_INTERRUPT' : 'START';
        expect((await runtime.handleBossInput({ ...turn('refused'), onAccepted })).outcome).toBe('no-action');
        const snapshot = classifierSnapshots.at(-1) as {
          value: string;
          context: { command: string; entryInput: typeof hostInput };
        };
        expect(snapshot.value).toBe('ready');
        expect(snapshot.context.command).toBe('true');
        expect(snapshot.context.entryInput).toEqual(hostInput);
        expect(snapshot.context.entryInput).not.toBe(hostInput);
        expect(snapshot.context.entryInput.routing).not.toBe(hostInput.routing);
        expect(Object.isFrozen(snapshot.context.entryInput.routing)).toBe(true);
        expect(hostInput.routing.name).toBe('original');
        expect(readyEntries()).toBe(1);
        expect(playerCalls).toBe(1);
        expect(accepted).toBe(0);
      }
      mode = 'build';
      type = 'START';
      expect((await runtime.handleBossInput({ ...turn('second'), onAccepted })).outcome).toBe('terminal');
      expect(readyEntries()).toBe(2);
      expect(playerCalls).toBe(2);
      expect(accepted).toBe(1);
    } finally { await runtime.dispose(); }
  });

});

function deliveryPublicationFixture({
  declareMilestone = true,
  revisionPin = 'revision',
}: {
  declareMilestone?: boolean;
  revisionPin?: 'revision' | 'missing' | 'playerText';
} = {}) {
  const publication = {
    type: 'playbook.deliveryMilestone',
    params: {
      key: 'published',
      meaning: 'The requested revision was published.',
      complete: false,
      identifiers: [
        { name: 'ref', from: 'result', path: ['ref'] },
        { name: 'revision', from: 'context', path: ['pins', revisionPin] },
      ],
    },
  };
  const start = {
    guard: ({ event }: { event: { type: string; request?: string } }) => event.request !== 'refuse',
    target: 'publish',
    actions: 'startPublication',
  };
  const machine = createMachine({
    id: 'delivery-publication',
    initial: 'ready',
    context: { request: '', pins: {}, lastError: undefined as unknown },
    states: {
      ready: {
        meta: meta('ready'),
        tags: ['playbook.parked'],
        on: { START_DEV: start },
      },
      publish: {
        meta: roleMeta('publish', 'publisher'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'player',
          input: {
            stateId: 'publish',
            sourceItem: 'FIXTURE-1',
            role: 'publisher',
            prompt: 'Publish the requested revision.',
            result: {
              published: 'Output shall include `ref: <published ref>`, `revision: <observed revision>`, and `playerText: <verbatim final text>`.',
              unpublished: 'Publication was declined. Output shall include `ref: <requested ref>`, `revision: <observed revision>`, and `playerText: <verbatim final text>`.',
            },
          },
          onDone: [
            {
              guard: ({ context, event }) =>
                context.request !== 'reject arm' &&
                (event.output as { guard: string; ref: unknown }).guard === 'published' &&
                typeof (event.output as { ref: unknown }).ref === 'string',
              target: 'verify',
              actions: [
                {
                  type: 'playbook.acceptedOutcome',
                  params: { source: 'publish', target: 'verify', acceptedOutcome: 'published' },
                },
                ...(declareMilestone ? [publication] : []),
                'pinRevision',
              ],
            },
            { target: 'verify', actions: 'pinRevision' },
          ],
          onError: {
            target: 'failed',
            actions: assign({ lastError: ({ event }) => event.error }),
          },
        },
      },
      verify: {
        meta: meta('verify'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: ({ context }) => ({
            stateId: 'verify',
            sourceItem: 'FIXTURE-2',
            command: context.request === 'finish' ? 'exit 0' : 'exit 1',
            result: { verified: 'The check passed.', failed: 'The check failed.' },
          }),
          onDone: [
            { guard: ({ event }) => (event.output as { guard: string }).guard === 'verified', target: 'done' },
            { target: 'failed', actions: assign({ lastError: () => new Error('verification failed') }) },
          ],
          onError: {
            target: 'failed',
            actions: assign({ lastError: ({ event }) => event.error }),
          },
        },
      },
      failed: {
        meta: meta('failed'),
        tags: ['playbook.parked'],
        on: {
          START_DEV: start,
          CHANGE_PATH: {
            target: 'alternate',
            actions: { type: 'playbook.resetDelivery' },
          },
        },
      },
      alternate: { meta: meta('alternate'), tags: ['playbook.parked'] },
      done: { meta: meta('done'), type: 'final' },
    },
  }, {
    actions: {
      startPublication: assign({
        request: ({ event }) => (event as { type: string; request: string }).request,
        pins: () => ({}),
        lastError: () => undefined,
      }),
      pinRevision: assign({
        pins: ({ event }) => {
          const output = (event as { type: string; output: { revision: string; playerText: string } }).output;
          return { revision: output.revision, playerText: output.playerText };
        },
      }),
      'playbook.acceptedOutcome': () => undefined,
      'playbook.deliveryMilestone': () => undefined,
      'playbook.resetDelivery': () => undefined,
    },
  });
  const createRuntime = createXStatePlaybookRuntime(machine, {
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    classifyBossText: async (request) => request === 'change path'
      ? { type: 'CHANGE_PATH' }
      : { type: 'START_DEV', request },
    roleStates: { publish: { role: 'publisher', label: 'publish state' } },
    outcomeAuthority: {
      governedPlayerStates: {
        publish: {
          published: {
            fields: { ref: 'semantic', revision: 'effect', playerText: 'presentation' },
            repositoryDisposition: 'unchanged',
          },
          unpublished: {
            fields: { ref: 'semantic', revision: 'effect', playerText: 'presentation' },
            repositoryDisposition: 'unchanged',
          },
        },
      },
    },
  });
  return (ledger?: PlaybookEffectLedger) =>
    createRuntime(governedRuntimeConstruction({}, 'fixture/delivery', [], ledger));
}

const deliveryPublicationPorts: Partial<PlaybookPorts> = {
  callPlayer: async () => ({ status: 'ok', finalText: 'Published ' + 'f'.repeat(40) }),
  callJudge: async () => '{"guard":"published","ref":"refs/heads/delivery"}',
};

const expectedPublication = {
  key: 'fixture%2Fdelivery/published',
  meaning: 'The requested revision was published.',
  complete: false,
  identifiers: [
    { name: 'ref', value: 'refs/heads/delivery' },
    { name: 'revision', value: CODE_EFFECT_OBSERVATION.head },
  ],
};

describe('governed delivery evidence over the shared factory', () => {
  const publicationSession = (ports: PlaybookPorts): PlaybookSession =>
    ({ ...makeSession(ports), playbookId: 'fixture/delivery' });

  it('resumes a saved publication result using its acknowledged receipt', async () => {
    const createRuntime = deliveryPublicationFixture();
    const source = createRuntime();
    const callPlayer = vi.fn(deliveryPublicationPorts.callPlayer!);
    const callJudge = vi.fn(deliveryPublicationPorts.callJudge!);
    const { ports } = makeRecordingPorts({
      ...deliveryPublicationPorts,
      callPlayer,
      callJudge,
      recordStep: async (step) => {
        if (step.kind === 'player' && step.result !== undefined) {
          throw new Error('Lost acknowledgement of the step result.');
        }
      },
    });
    const session = publicationSession(ports);
    await source.init(session);
    let snapshot: PlaybookRuntimeSnapshot;
    try {
      await expect(source.handleBossInput(turn('finish'))).resolves.toMatchObject({ outcome: 'failed' });
      snapshot = JSON.parse(JSON.stringify(source.exportSnapshot!()));
      const [boundary] = snapshot.effectLedger.boundaries;
      expect(snapshot.recoveryCheckpoint?.result).toMatchObject({
        guard: 'published',
        ref: 'refs/heads/delivery',
        revision: CODE_EFFECT_OBSERVATION.head,
      });
      expect(snapshot.delivery).toMatchObject({ milestones: [], boundaryIds: [boundary!.boundaryId] });
    } finally {
      await source.dispose();
    }

    const restored = createRuntime(snapshot.effectLedger);
    try {
      await restored.restore!(session, snapshot);
      const retry = restored.describe!().actions.find(({ id }) => id.startsWith('retry:'))!;
      expect(retry.label).toContain('saved result');
      await expect(restored.apply!({
        actionId: retry.id, key: 'retry publication', signal: turn('').signal,
      })).resolves.toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
      expect(restored.describeDelivery!().record).toEqual({
        ...snapshot.delivery,
        milestones: [expectedPublication],
      });
      expect(callPlayer).toHaveBeenCalledTimes(1);
      expect(callJudge).toHaveBeenCalledTimes(1);
    } finally {
      await restored.dispose();
    }
  });

  it('publishes reconciled pins before downstream work and exposes a detached, frozen view', async () => {
    const runtime = deliveryPublicationFixture()();
    let duringVerify: PlaybookDeliveryView | undefined;
    let recoveryPosition: PlaybookRuntimeSnapshot | undefined;
    const { ports, telemetry, statuses } = makeRecordingPorts({
      ...deliveryPublicationPorts,
      recordStep: async (step, position) => {
        if (step.stateId !== 'verify' || step.result !== undefined) return;
        duringVerify = runtime.describeDelivery!();
        recoveryPosition = position;
      },
    });
    await runtime.init(publicationSession(ports));
    try {
      const initial = runtime.describeDelivery!();
      expect(initial).toEqual({ record: { scopeId: expect.any(String), milestones: [], boundaryIds: [] } });
      expect(runtime.describe!().delivery).toEqual(initial);
      expect(runtime.exportSnapshot!()).not.toHaveProperty('delivery');

      const run = await runtime.handleBossInput(turn('publish'));
      expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
      expect(run).not.toHaveProperty('delivery');
      const snapshot = runtime.exportSnapshot!()!;
      const view = runtime.describeDelivery!();
      expect(view).toEqual({
        record: {
          scopeId: expect.stringMatching(/^[0-9a-f-]{36}$/),
          milestones: [expectedPublication],
          boundaryIds: [snapshot.effectLedger.boundaries[0]!.boundaryId],
        },
      });
      expect(view.record.scopeId).not.toBe(initial.record.scopeId);
      expect(snapshot.effectLedger.boundaries).toHaveLength(1);
      expect(snapshot.delivery).toEqual(view.record);
      expect(duringVerify).toEqual(view);
      expect(recoveryPosition?.delivery).toEqual(view.record);
      expect(initial.record.milestones).toEqual([]);
      expect(initial.record.boundaryIds).toEqual([]);

      const milestone = view.record.milestones[0]!;
      for (const item of [
        view, view.record, view.record.boundaryIds, view.record.milestones,
        milestone, milestone.identifiers, ...milestone.identifiers,
      ]) {
        expect(Object.isFrozen(item)).toBe(true);
      }
      expect(Reflect.set(milestone.identifiers[0]!, 'value', 'forged')).toBe(false);
      const telemetryCount = telemetry.length;
      const statusCount = statuses.length;
      expect(runtime.describe!().delivery).toEqual(view);
      expect(runtime.describeDelivery!()).toEqual(view);
      expect(runtime.exportSnapshot!()).toEqual(snapshot);
      expect(telemetry).toHaveLength(telemetryCount);
      expect(statuses).toHaveLength(statusCount);
    } finally {
      await runtime.dispose();
    }
  });

  it.each([
    { name: 'missing pin', revisionPin: 'missing', request: 'publish', guard: 'published', accepted: true, script: true },
    { name: 'presentation supplied as a pin', revisionPin: 'playerText', request: 'publish', guard: 'published', accepted: true, script: true },
    { name: 'rejected arm with a fallback to the same target', revisionPin: 'revision', request: 'reject arm', guard: 'published', accepted: false, script: false },
    { name: 'legitimate unmarked outcome to the same fallback target', revisionPin: 'revision', request: 'reject arm', guard: 'unpublished', accepted: false, script: true },
  ] as const)('withholds the whole milestone for $name', async ({ revisionPin, request, guard, accepted, script }) => {
    const runtime = deliveryPublicationFixture({ revisionPin })();
    const { ports, telemetry } = makeRecordingPorts({
      ...deliveryPublicationPorts,
      callJudge: async () => JSON.stringify({ guard, ref: 'refs/heads/delivery' }),
    });
    await runtime.init(publicationSession(ports));
    try {
      await expect(runtime.handleBossInput(turn(request))).resolves.toMatchObject({ outcome: 'failed' });
      const snapshot = runtime.exportSnapshot!()!;
      const [boundary] = snapshot.effectLedger.boundaries;
      expect(snapshot.effectLedger.boundaries).toHaveLength(1);
      expect(runtime.describeDelivery!().record).toMatchObject({
        milestones: [],
        boundaryIds: [boundary!.boundaryId],
      });
      expect(playbookTraces(telemetry).some(({ type }) => type === 'outcome.accepted')).toBe(accepted);
      expect(telemetry.some(({ topic }) => topic === 'playbook.script')).toBe(script);
    } finally {
      await runtime.dispose();
    }
  });

  it('retains accepted evidence when its public status sink rejects', async () => {
    const runtime = deliveryPublicationFixture()();
    const publicationError = new Error('publication sink unavailable');
    const { ports } = makeRecordingPorts({
      ...deliveryPublicationPorts,
      emitStatus: async (message) => {
        if (message === '→ published') throw publicationError;
      },
    });
    await runtime.init(publicationSession(ports));
    try {
      await expect(runtime.handleBossInput(turn('publish'))).rejects.toBe(publicationError);
      const snapshot = runtime.exportSnapshot!()!;
      expect(runtime.describe!().delivery).toEqual(runtime.describeDelivery!());
      expect(snapshot.delivery).toEqual({
        scopeId: expect.any(String),
        milestones: [expectedPublication],
        boundaryIds: [snapshot.effectLedger.boundaries[0]!.boundaryId],
      });
    } finally {
      await runtime.dispose();
    }
  });

  it('preserves the scope on retry and refusal, then replaces it on START_DEV and a path reset', async () => {
    const runtime = deliveryPublicationFixture()();
    const scopeAtPlayerStart: PlaybookDeliveryView[] = [];
    const callPlayer = vi.fn(async () => {
      scopeAtPlayerStart.push(runtime.describeDelivery!());
      return { status: 'ok' as const, finalText: 'Published.' };
    });
    const { ports, statuses } = makeRecordingPorts({ ...deliveryPublicationPorts, callPlayer });
    await runtime.init(publicationSession(ports));
    try {
      await expect(runtime.handleBossInput(turn('publish'))).resolves.toMatchObject({ outcome: 'failed' });
      const first = runtime.describeDelivery!();
      expect(first.record.milestones).toEqual([expectedPublication]);
      const retry = runtime.describe!().actions.find(({ id }) => id === 'retry:step');
      expect(retry).toMatchObject({ standing: 'ready' });
      const retried = await runtime.apply!({
        actionId: retry!.id,
        key: 'retry-verification',
        signal: turn('').signal,
      });
      expect(retried).toMatchObject({ disposition: 'failed' });
      expect(callPlayer).toHaveBeenCalledTimes(1);
      expect(runtime.describeDelivery!()).toEqual(first);

      const statusCount = statuses.length;
      const refused = await runtime.handleBossInput(turn('refuse'));
      expect(refused.state.stateId).toBe('failed');
      expect(statuses.slice(statusCount)).toContainEqual({ message: 'START_DEV' });
      expect(runtime.describeDelivery!()).toEqual(first);
      expect(callPlayer).toHaveBeenCalledTimes(1);

      await expect(runtime.handleBossInput(turn('publish again'))).resolves.toMatchObject({ outcome: 'failed' });
      const second = runtime.describeDelivery!();
      expect(second.record.scopeId).not.toBe(first.record.scopeId);
      const snapshot = runtime.exportSnapshot!()!;
      expect(snapshot.effectLedger.boundaries).toHaveLength(2);
      const newBoundaryId = snapshot.effectLedger.boundaries[1]!.boundaryId;
      expect(second.record.boundaryIds).toEqual([newBoundaryId]);
      expect(scopeAtPlayerStart[1]!.record).toMatchObject({
        scopeId: second.record.scopeId,
        milestones: [],
      });
      expect(scopeAtPlayerStart[1]!.record.boundaryIds.every((id) => id === newBoundaryId)).toBe(true);

      await expect(runtime.handleBossInput(turn('change path'))).resolves.toMatchObject({
        outcome: 'quiescent', state: { stateId: 'alternate' },
      });
      const alternate = runtime.describeDelivery!().record;
      expect(alternate).toEqual({ scopeId: expect.any(String), milestones: [], boundaryIds: [] });
      expect(alternate.scopeId).not.toBe(second.record.scopeId);
      expect(runtime.exportSnapshot!()).not.toHaveProperty('delivery');
    } finally {
      await runtime.dispose();
    }
  });

  it('replaces a terminal run’s scope when the same runtime starts a new run', async () => {
    const runtime = deliveryPublicationFixture()();
    const { ports } = makeRecordingPorts(deliveryPublicationPorts);
    await runtime.init(publicationSession(ports));
    try {
      await expect(runtime.handleBossInput(turn('finish'))).resolves.toMatchObject({ outcome: 'terminal' });
      const finished = runtime.describeDelivery!().record;
      expect(finished.milestones).toEqual([expectedPublication]);
      expect(finished.boundaryIds).toHaveLength(1);

      await expect(runtime.handleBossInput(turn('reject arm'))).resolves.toMatchObject({ outcome: 'failed' });
      const next = runtime.describeDelivery!().record;
      expect(next.scopeId).not.toBe(finished.scopeId);
      const ledger = runtime.exportSnapshot!()!.effectLedger;
      expect(ledger.boundaries.map(({ boundaryId }) => boundaryId))
        .toEqual([...finished.boundaryIds, ...next.boundaryIds]);
      expect(next.boundaryIds).toHaveLength(1);
      expect(next.milestones).toEqual([]);
    } finally {
      await runtime.dispose();
    }
  });

  it.each([
    { name: 'milestones plus receipts', declareMilestone: true, input: 'captured' },
    { name: 'receipts only', declareMilestone: false, input: 'captured' },
    { name: 'a legacy omission over existing receipts', declareMilestone: true, input: 'omitted' },
    { name: 'an explicitly empty record over existing receipts', declareMilestone: true, input: 'empty' },
  ] as const)('restores and adopts $name', async ({ declareMilestone, input }) => {
    const createRuntime = deliveryPublicationFixture({ declareMilestone });
    const source = createRuntime();
    const player = vi.fn(deliveryPublicationPorts.callPlayer!);
    const { ports } = makeRecordingPorts({ ...deliveryPublicationPorts, callPlayer: player });
    const session = publicationSession(ports);
    await source.init(session);
    let snapshot: PlaybookRuntimeSnapshot;
    try {
      await expect(source.handleBossInput(turn('publish'))).resolves.toMatchObject({ outcome: 'failed' });
      snapshot = JSON.parse(JSON.stringify(source.exportSnapshot!()));
      expect(snapshot.schemaVersion).toBe(4);
      expect(snapshot.delivery).toEqual({
        scopeId: expect.any(String),
        milestones: declareMilestone ? [expectedPublication] : [],
        boundaryIds: [snapshot.effectLedger.boundaries[0]!.boundaryId],
      });
    } finally {
      await source.dispose();
    }
    const { delivery, ...legacy } = snapshot;
    const supplied = input === 'omitted' ? legacy
      : input === 'empty' ? {
        ...legacy,
        delivery: { scopeId: delivery!.scopeId, milestones: [], boundaryIds: [] },
      } : snapshot;

    for (const mode of ['restore', 'adopt'] as const) {
      const runtime = createRuntime(snapshot.effectLedger);
      try {
        if (mode === 'restore') await runtime.restore!(session, supplied);
        else await runtime.adopt!(publicationSession(ports), supplied, adoptionFrom(session));
        const record = runtime.describeDelivery!().record;
        expect(runtime.describe!().state.stateId).toBe('failed');
        if (input === 'captured') {
          expect(record).toEqual(delivery);
          expect(record).not.toBe(delivery);
          expect(runtime.exportSnapshot!()!.delivery).toEqual(delivery);
        } else {
          expect(record).toEqual({ scopeId: expect.any(String), milestones: [], boundaryIds: [] });
          expect(record.scopeId).not.toBe(delivery!.scopeId);
          expect(runtime.exportSnapshot!()).not.toHaveProperty('delivery');
        }
        expect(runtime.exportSnapshot!()!.effectLedger.boundaries)
          .toEqual(snapshot.effectLedger.boundaries);
      } finally {
        await runtime.dispose();
      }
    }
    expect(player).toHaveBeenCalledTimes(1);
  });
});

// A rejection establishes that the operation failed; its reason is separate
// information. Each scenario runs once with an Error, which fixes what the
// boundary must do, and once with each reason that carries no value.
describe('a rejection without a value is still a failure', () => {
  type Settled = { readonly fulfilled: unknown } | { readonly rejected: unknown };
  const settle = (operation: Promise<unknown>): Promise<Settled> =>
    operation.then(
      (fulfilled) => ({ fulfilled }),
      (rejected) => ({ rejected }),
    );
  const traceType = (event: { topic: string; payload?: unknown }) =>
    event.topic === 'playbook.trace'
      ? (event.payload as PlaybookTraceEvent).type
      : undefined;
  const rejectOnTrace = (type: PlaybookTraceEvent['type'], reason: unknown) =>
    async (event: { topic: string; payload?: unknown }): Promise<void> => {
      if (traceType(event) === type) throw reason;
    };

  const boundaries: ReadonlyArray<
    readonly [string, (reason: unknown) => Promise<Settled>]
  > = [
    ['the input trace of a Boss turn', async (reason) => {
      const { ports } = makeRecordingPorts({
        emitTelemetry: rejectOnTrace('boss.input.received', reason),
      });
      const runtime = createWorkflowRuntime({});
      await runtime.init(makeSession(ports));
      const settled = await settle(runtime.handleBossInput(turn('')));
      await runtime.dispose();
      return settled;
    }],
    ['the settlement trace of a Boss turn', async (reason) => {
      const { ports } = makeRecordingPorts({
        emitTelemetry: rejectOnTrace('boss.input.settled', reason),
      });
      const runtime = createWorkflowRuntime({});
      await runtime.init(makeSession(ports));
      const settled = await settle(runtime.handleBossInput(turn('')));
      await runtime.dispose();
      return settled;
    }],
    ['a direct Captain call', async (reason) => {
      const { ports, telemetry } = makeRecordingPorts({
        callCaptain: async () => { throw reason; },
      });
      const runtime = createCaptainRuntime({});
      await runtime.init(makeSession(ports));
      const settled = await settle(runtime.handleBossInput(turn('plan')));
      expect(
        playbookTraces(telemetry).find(({ type }) => type === 'boss.input.settled')
          ?.payload,
      ).toMatchObject({ outcome: 'failed' });
      await runtime.dispose();
      return settled;
    }],
    ['a direct Captain call before a distinct later failure', async (reason) => {
      const { ports } = makeRecordingPorts({
        callCaptain: async () => { throw reason; },
        emitTelemetry: rejectOnTrace(
          'captain.call.finished',
          new Error('finish sink offline'),
        ),
      });
      const runtime = createCaptainRuntime({});
      await runtime.init(makeSession(ports));
      const settled = await settle(runtime.handleBossInput(turn('plan')));
      await runtime.dispose();
      return settled;
    }],
    ['one player call of a cohort', async (reason) => {
      const { ports } = makeRecordingPorts({
        callPlayer: async (roleId, _prompt, signal) => {
          if (roleId === 'alpha') throw reason;
          return await new Promise<PlayerResult>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), {
              once: true,
            });
          });
        },
      });
      const runtime = createPairRuntimeFactory(cohortHost().construction);
      await runtime.init(makeSession(ports));
      const settled = await settle(runtime.handleBossInput(turn('Pick one.')));
      expect(runtime.describe!().state.stateId).toBe('failed');
      await runtime.dispose();
      return settled;
    }],
    ['a nested playbook call', async (reason) => {
      const { ports } = makeRecordingPorts({
        callPlaybook: async () => { throw reason; },
      });
      const runtime = createNestedRuntime({});
      await runtime.init(makeSession(ports));
      const settled = await settle(runtime.handleBossInput(turn('do it')));
      await runtime.dispose();
      return settled;
    }],
    ['the finish trace of a resumed nested call', async (reason) => {
      const { ports } = makeRecordingPorts({
        callPlaybook: async () => ({
          state: 'suspended',
          childSessionId: 'child-session-1',
        }),
        emitTelemetry: rejectOnTrace('playbook.call.finished', reason),
      });
      const runtime = createNestedRuntime({});
      await runtime.init(makeSession(ports));
      const suspended = await runtime.handleBossInput(turn('do it'));
      const settled = await settle(runtime.resumePlaybookCall({
        callId: (suspended as { pendingCall: { callId: string } }).pendingCall.callId,
        result: {
          status: 'ok',
          playbookId: 'child',
          childSessionId: 'child-session-1',
          output: { note: 'child' },
        },
        signal: new AbortController().signal,
      }));
      await runtime.dispose();
      return settled;
    }],
    ['the start trace of a runtime action', async (reason) => {
      const { ports } = makeRecordingPorts({
        callPlayer: async () => ({ status: 'error', error: 'agent crashed' }),
        emitTelemetry: rejectOnTrace('apply.started', reason),
      });
      const runtime = createWorkflowRuntime({});
      await runtime.init(makeSession(ports));
      await runtime.handleBossInput(turn('build the widget'));
      const settled = await settle(runtime.apply!({
        actionId: 'retry:START',
        key: 'refused',
        signal: new AbortController().signal,
      }));
      await runtime.dispose();
      return settled;
    }],
  ];

  it.each(
    boundaries.flatMap(([name, run]) =>
      [undefined, null].map((reason) => [name, reason, run] as const)),
  )('rejects the public boundary over %s rejected with %s', async (_name, reason, run) => {
    const error = new Error('port refused');
    expect(await run(error)).toEqual({ rejected: error });
    const settled = await run(reason);
    expect(settled).toHaveProperty('rejected');
    expect((settled as { rejected: unknown }).rejected).toBe(reason);
  });

  it.each([undefined, null])(
    'settles an accepted runtime action failed when its drain rejects with %s',
    async (reason) => {
      const run = async (rejection: unknown) => {
        let playerCalls = 0;
        const { ports } = makeRecordingPorts({
          callPlayer: async () => {
            playerCalls += 1;
            return playerCalls === 1
              ? { status: 'error', error: 'agent crashed' }
              : { status: 'ok', finalText: 'Recovered.' };
          },
          callJudge: async () => '{"guard":"implemented","summary":"recovered"}',
          emitTelemetry: async (event) => {
            if (
              event.topic === 'playbook.fsm.state' &&
              (event.payload as { to?: unknown }).to === 'done'
            ) throw rejection;
          },
        });
        const runtime = createWorkflowRuntime({});
        await runtime.init(makeSession(ports));
        await runtime.handleBossInput(turn('build the widget'));
        const receipt = await runtime.apply!({
          actionId: 'retry:START',
          key: 'drain',
          signal: new AbortController().signal,
        });
        await runtime.dispose();
        return receipt.disposition;
      };
      expect(await run(new Error('telemetry sink rejected'))).toBe('failed');
      expect(await run(reason)).toBe('failed');
    },
  );

  // What the runtime decided about the failure that parked the machine, on
  // every surface that publishes it. An Error whose message is the runtime's
  // own words for a failure without a reason fixes what each one holds.
  const published = (
    runtime: PlaybookRuntime,
    telemetry: readonly RecordedTelemetry[],
  ) => {
    const last = (type: PlaybookTraceEvent['type']) =>
      playbookTraces(telemetry).findLast((event) => event.type === type)
        ?.payload as Record<string, unknown> | undefined;
    const failure = (error: unknown) => {
      const { name, message, cause } = (error ?? {}) as Partial<ReturnType<typeof normalizeError>>;
      return { name, message, cause };
    };
    const transition = last('fsm.transition');
    const settled = last('boss.input.settled');
    const { state, lastError } = runtime.describe!();
    return {
      stateId: state.stateId,
      view: failure(lastError),
      transition: failure(transition?.lastError),
      failedStateId: transition?.failedStateId,
      settled: { outcome: settled?.outcome, ...failure(settled?.error) },
      finishes: playbookTraces(telemetry)
        .filter(({ type }) => type === 'player.call.finished')
        .map(({ payload }) => {
          const { roleId, status } = payload as { roleId: string; status: string };
          return { roleId, status };
        }),
    };
  };
  const siblingWaits = async (signal: AbortSignal): Promise<PlayerResult> =>
    await new Promise<PlayerResult>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });
    });
  const nestedWithoutHandler = cloneMachineConfig(
    (nestedMachine as unknown as { config: Record<string, unknown> }).config,
  );
  delete nestedWithoutHandler.states.call.invoke.onError;
  const operations: ReadonlyArray<readonly [
    string,
    () => PlaybookRuntime,
    (fail: () => never) => Partial<PlaybookPorts>,
  ]> = [
    [
      'a player call',
      () => createWorkflowRuntime({}),
      (fail) => ({ callPlayer: async () => fail() }),
    ],
    [
      'a cohort member',
      () => createPairRuntimeFactory(cohortHost().construction),
      (fail) => ({
        callPlayer: async (roleId, _prompt, signal) =>
          roleId === 'alpha' ? fail() : await siblingWaits(signal),
      }),
    ],
    [
      'a direct Captain call',
      () => createCaptainRuntime({}),
      (fail) => ({ callCaptain: async () => fail() }),
    ],
    [
      'a nested playbook call',
      () => createNestedRuntime({}),
      (fail) => ({ callPlaybook: async () => fail() }),
    ],
  ];
  const cases = operations.flatMap(([name, create, portsFor]) =>
    [undefined, null].map((reason) => [name, reason, create, portsFor] as const));

  it.each(cases)(
    'publishes the failure of %s rejected with %s as it does for an Error',
    async (name, reason, create, portsFor) => {
      const run = async (rejection: unknown) => {
        const { ports, telemetry } = makeRecordingPorts(
          portsFor(() => { throw rejection; }),
        );
        const runtime = create();
        await runtime.init(makeSession(ports));
        const settled = await settle(runtime.handleBossInput(turn('do it')));
        expect(settled).toHaveProperty('rejected');
        expect((settled as { rejected: unknown }).rejected).toBe(rejection);
        const observed = published(runtime, telemetry);
        await runtime.dispose();
        return observed;
      };
      const expected = await run(new Error('Unknown error'));
      const roleId = { 'a player call': 'coder', 'a cohort member': 'alpha' }[name];
      const failure = {
        cause: roleId === undefined
          ? { code: 'runtime-defect', evidence: { reason: 'Unknown error' } }
          : {
              code: 'player-failed',
              evidence: { roleId, error: { name: 'Error', message: 'Unknown error' } },
            },
      };
      expect(expected).toMatchObject({
        stateId: 'failed',
        view: failure,
        transition: failure,
        settled: { outcome: 'failed', ...failure },
      });
      expect(expected.failedStateId).toBe(
        name === 'a cohort member' ? 'askAlpha' : undefined,
      );
      expect(await run(reason)).toEqual(expected);
    },
  );

  it.each(operations.slice(0, 3))(
    'publishes the cancellation of %s with a null reason as it does with an Error',
    async (_name, create, portsFor) => {
      const run = async (reason: unknown) => {
        const controller = new AbortController();
        const { ports, telemetry } = makeRecordingPorts(
          portsFor(() => {
            controller.abort(reason);
            throw reason;
          }),
        );
        const runtime = create();
        await runtime.init(makeSession(ports));
        const result = await runtime.handleBossInput({
          text: 'do it',
          signal: controller.signal,
        });
        const { settled, ...observed } = published(runtime, telemetry);
        await runtime.dispose();
        return {
          ...observed,
          settled: { outcome: settled.outcome, cause: settled.cause },
          outcome: result.outcome,
        };
      };
      const expected = await run(new Error('Unknown error'));
      expect(expected).toMatchObject({
        stateId: 'failed',
        outcome: 'aborted',
        view: { cause: { code: 'aborted' } },
        settled: { outcome: 'aborted', cause: { code: 'aborted' } },
      });
      expect(await run(null)).toEqual(expected);
    },
  );

  // A machine that handles no failure of its call errors as a whole; the
  // public boundary still meets the rejection value, never the runtime's own.
  it.each([undefined, null])(
    'rejects with %s where the machine handles no failure',
    async (reason) => {
      const { ports } = makeRecordingPorts({
        callPlaybook: async () => { throw reason; },
      });
      const runtime = createXStatePlaybookRuntime(
        createMachine(nestedWithoutHandler),
        {
          compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
          snapshotOptions: () => ({}),
          roleStates: {},
          machineInput: () => ({}),
          entryEvent: { type: 'GO', textField: 'request' },
          outcomeAuthority: ROLELESS_OUTCOME_AUTHORITY,
        },
      )(governedRuntimeConstruction({}, 'factory-test'));
      await runtime.init(makeSession(ports));
      const settled = await settle(runtime.handleBossInput(turn('do it')));
      expect(settled).toHaveProperty('rejected');
      expect((settled as { rejected: unknown }).rejected).toBe(reason);
      await runtime.dispose();
    },
  );

  it('still recognizes cancellation by identity when its reason is null', async () => {
    const controller = new AbortController();
    const { ports } = makeRecordingPorts({
      callCaptain: async () => {
        controller.abort(null);
        throw null;
      },
    });
    const runtime = createCaptainRuntime({});
    await runtime.init(makeSession(ports));
    await expect(
      runtime.handleBossInput({ text: 'plan', signal: controller.signal }),
    ).resolves.toMatchObject({ outcome: 'aborted' });
    await runtime.dispose();
  });
});
