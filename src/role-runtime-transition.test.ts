// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import {
  assign,
  createActor,
  createMachine,
  enqueueActions,
  fromPromise,
  setup,
} from 'xstate';
import { describe, expect, it, vi } from 'vitest';

import {
  ACCEPTED_OUTCOME_ACTION_TYPE,
  createAcceptedOutcomeConsumer,
  type AcceptedOutcomeReceipt,
} from './accepted-outcome.js';
import type {
  PlaybookPorts,
  PlaybookRoleBinding,
  PlaybookSession,
  PlayerResult,
  PlayerSessionStore,
} from './runtime.js';
import {
  createXStatePlaybookRuntime,
  inferSemanticValueShapes,
  normalizePlaybookSnapshot,
  PLAYER_FINISH_INSTRUCTION,
  RUNTIME_ABI,
  SUPPORTED_ARTIFACT_SCHEMAS,
  type PlaybookActorOutput,
  type PlaybookPlayerInput,
  type PlaybookSemanticValueShapes,
  type XStateGovernedOutcomeSpec,
  type XStateOutcomeAuthoritySpec,
  type XStateOutcomeFieldAuthority,
  type XStatePlaybookRuntimeSpec,
} from './xstate-runtime.js';

const stateMeta = (stateId: string, description: string) => ({
  playbook: { stateId, description },
});

const roleMeta = (stateId: string, role: string, description: string) => ({
  playbook: { stateId, role, description },
});

const repeatMachine = createMachine({
  id: 'role-repeat',
  context: { task: '' },
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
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
      meta: roleMeta('work', 'coder', 'Implement the task.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'coder',
          sourceItem: 'ROLE-1',
          prompt: `Implement ${context.task}.`,
          result: { complete: 'The task is complete.' },
        }),
        onDone: {
          target: 'ready',
          actions: {
            type: ACCEPTED_OUTCOME_ACTION_TYPE,
            params: {
              source: 'work',
              target: 'ready',
              acceptedOutcome: 'complete',
            },
          },
        },
        onError: 'ready',
      },
    },
  },
});

const acceptedOutcomeParams = (task: string) => {
  const marker = {
    source: task === 'unconfirmed-source' ? 'other' : 'work',
    target: task === 'mismatch' ? 'fallback' : 'accepted',
    acceptedOutcome: task === 'undeclared' ? 'unknown' : 'complete',
  };
  return task === 'malformed' || task === 'malformed-then-valid'
    ? { ...marker, extra: true }
    : marker;
};

const acceptedOutcomeActions = enqueueActions<
  { task: string },
  { type: string },
  undefined
>(({ context, enqueue }) => {
  const marker = (params: Record<string, unknown>) =>
    enqueue({ type: ACCEPTED_OUTCOME_ACTION_TYPE, params });
  const params = acceptedOutcomeParams(context.task);
  marker(params);
  if (context.task === 'malformed-then-valid') {
    marker({
      source: 'work',
      target: 'accepted',
      acceptedOutcome: 'complete',
    });
  } else if (context.task === 'duplicate') {
    marker({ ...params, target: 'fallback', acceptedOutcome: 'alternate' });
  }
});

const acceptedOutcomeMachine = createMachine({
  id: 'accepted-outcome',
  context: { task: '' },
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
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
      meta: roleMeta('work', 'coder', 'Implement the task.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'coder',
          sourceItem: 'ROLE-OUTCOME-1',
          prompt: `Implement ${context.task}.`,
          result: {
            complete: 'The task is complete.',
            alternate: 'The task took the alternate accepted arm.',
          },
        }),
        onDone: [
          {
            guard: ({ context }) => context.task !== 'fallback',
            target: 'accepted',
            actions: acceptedOutcomeActions,
          },
          { target: 'fallback' },
        ],
        onError: 'fallback',
      },
    },
    accepted: {
      meta: stateMeta('accepted', 'The outcome was accepted.'),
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
    fallback: {
      meta: stateMeta('fallback', 'The stricter guard rejected the outcome.'),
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
  },
});

const semanticEvidenceMachine = createMachine({
  id: 'role-semantic-evidence',
  context: {
    task: '',
    delivered: undefined as Record<string, unknown> | undefined,
  },
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'work',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
            delivered: () => undefined,
          }),
        },
      },
    },
    work: {
      meta: roleMeta('work', 'coder', 'Implement the task.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'coder',
          sourceItem: 'ROLE-SEMANTIC-1',
          prompt: `Implement ${context.task}.`,
          result: {
            complete:
              'The task is complete. Output includes `message` and `irNumber`.',
          },
        }),
        onDone: {
          target: 'delivered',
          actions: assign({
            delivered: ({ event }) =>
              (event as { output: Record<string, unknown> }).output,
          }),
        },
        onError: 'unresolved',
      },
    },
    delivered: {
      meta: stateMeta('delivered', 'The reconciled result was delivered.'),
      tags: ['playbook.parked'],
    },
    unresolved: {
      meta: stateMeta('unresolved', 'Semantic evidence remains unresolved.'),
      tags: ['playbook.parked'],
    },
  },
});

const retryMachine = createMachine({
  id: 'role-retry',
  context: { task: '' },
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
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
      meta: roleMeta('work', 'coder', 'Implement the task.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'coder',
          sourceItem: 'ROLE-1',
          prompt: `Implement ${context.task}.`,
          result: { complete: 'The task is complete.' },
        }),
        onDone: 'ready',
        onError: 'failed',
      },
    },
    failed: {
      meta: stateMeta('failed', 'The task failed.'),
      tags: ['playbook.parked'],
      on: { START: 'work' },
    },
  },
});

const questionMachine = createMachine({
  id: 'role-question',
  context: {
    task: '',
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
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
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
      },
    },
    work: {
      meta: roleMeta('work', 'coder', 'Implement the governed task.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'coder',
          sourceItem: 'ROLE-QUESTION-1',
          prompt: `Implement ${context.task}.`,
          result: {
            complete:
              'The task is complete. Output shall include no additional fields.',
            needsBossReply:
              "The acting agent needs Boss input. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          ...(context.pendingBossQuestion === undefined
            ? {}
            : { pendingBossQuestion: context.pendingBossQuestion }),
          ...(context.bossReply === undefined
            ? {}
            : { bossReply: context.bossReply }),
        }),
        onDone: [
          {
            guard: ({ event }) =>
              (event as { output?: { guard?: string } }).output?.guard ===
              'needsBossReply',
            target: 'awaitBossReply',
            actions: assign({
              pendingBossQuestion: ({ event }) => {
                const output = (event as {
                  output: { guard: string; question: string };
                }).output;
                return {
                  questionId: 'work',
                  resumeStateId: 'work',
                  sourceItem: 'ROLE-QUESTION-1',
                  asker: { kind: 'role' as const, roleId: 'coder' },
                  question: output.question,
                };
              },
              bossReply: () => undefined,
            }),
          },
          {
            target: 'ready',
            actions: assign({
              pendingBossQuestion: () => undefined,
              bossReply: () => undefined,
            }),
          },
        ],
        onError: 'ready',
      },
    },
    awaitBossReply: {
      meta: stateMeta('awaitBossReply', 'Waiting for Boss to answer Coder.'),
      tags: ['playbook.parked'],
      on: {
        BOSS_REPLY: {
          guard: ({ context, event }) => {
            const reply = event as { questionId?: string; answer?: string };
            return (
              typeof reply.answer === 'string' &&
              reply.answer.trim().length > 0 &&
              (reply.questionId === undefined ||
                reply.questionId === context.pendingBossQuestion?.questionId)
            );
          },
          target: 'work',
          reenter: true,
          actions: assign({
            bossReply: ({ event }) =>
              (event as { answer: string }).answer,
          }),
        },
        START: {
          target: 'work',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
            pendingBossQuestion: () => undefined,
            bossReply: () => undefined,
          }),
        },
      },
    },
  },
});

// A governed result description carries its `Output shall include` clause for
// the complete actor output, presentation-owned (`summary`, `question`) and
// semantic-owned (`irNumber`) fields alike. The judge owns only the semantic
// ones; the artifact text stays as authored.
const authorityPromptMachine = createMachine({
  id: 'role-authority-prompt',
  context: {
    task: '',
    delivered: undefined as Record<string, unknown> | undefined,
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
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'work',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
            delivered: () => undefined,
            pendingBossQuestion: () => undefined,
            bossReply: () => undefined,
          }),
        },
      },
    },
    work: {
      meta: roleMeta('work', 'coder', 'Implement the governed task.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'coder',
          sourceItem: 'ROLE-AUTHORITY-1',
          prompt: `Implement ${context.task}.`,
          result: {
            complete:
              'Coder committed the task as one new commit. Output shall include `summary: <verbatim final text>`, `irNumber` identifying the IR, and `irTask: <the implemented task>`.',
            needsBossReply:
              "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          ...(context.pendingBossQuestion === undefined
            ? {}
            : { pendingBossQuestion: context.pendingBossQuestion }),
          ...(context.bossReply === undefined
            ? {}
            : { bossReply: context.bossReply }),
        }),
        onDone: [
          {
            guard: ({ event }) =>
              (event as { output?: { guard?: string } }).output?.guard ===
              'needsBossReply',
            target: 'awaitBossReply',
            actions: assign({
              pendingBossQuestion: ({ event }) => {
                const output = (event as {
                  output: { guard: string; question: string };
                }).output;
                return {
                  questionId: 'work',
                  resumeStateId: 'work',
                  sourceItem: 'ROLE-AUTHORITY-1',
                  asker: { kind: 'role' as const, roleId: 'coder' },
                  question: output.question,
                };
              },
              bossReply: () => undefined,
            }),
          },
          {
            target: 'delivered',
            actions: assign({
              delivered: ({ event }) =>
                (event as { output: Record<string, unknown> }).output,
              pendingBossQuestion: () => undefined,
              bossReply: () => undefined,
            }),
          },
        ],
        onError: 'unresolved',
      },
    },
    awaitBossReply: {
      meta: stateMeta('awaitBossReply', 'Waiting for Boss to answer Coder.'),
      tags: ['playbook.parked'],
      on: {
        BOSS_REPLY: {
          guard: ({ context, event }) => {
            const reply = event as { questionId?: string; answer?: string };
            return (
              typeof reply.answer === 'string' &&
              reply.answer.trim().length > 0 &&
              (reply.questionId === undefined ||
                reply.questionId === context.pendingBossQuestion?.questionId)
            );
          },
          target: 'work',
          reenter: true,
          actions: assign({
            bossReply: ({ event }) =>
              (event as { answer: string }).answer,
          }),
        },
      },
    },
    delivered: {
      meta: stateMeta('delivered', 'The reconciled result was delivered.'),
      tags: ['playbook.parked'],
    },
    unresolved: {
      meta: stateMeta('unresolved', 'Semantic evidence remains unresolved.'),
      tags: ['playbook.parked'],
    },
  },
});

interface EmptyOptions {}

const repeatOutcomeAuthority: XStateOutcomeAuthoritySpec = {
  governedPlayerStates: { work: { complete: { fields: {} } } },
};

function repeatSpec(
  overrides: Partial<XStatePlaybookRuntimeSpec<EmptyOptions>> = {},
): XStatePlaybookRuntimeSpec<EmptyOptions> {
  return {
    label: 'ROLE-REPEAT',
    compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'task' },
    roleStates: { work: { role: 'coder', label: 'Implement the task.' } },
    outcomeAuthority: repeatOutcomeAuthority,
    ...overrides,
  };
}

function semanticEvidenceSpec(): XStatePlaybookRuntimeSpec<EmptyOptions> {
  return repeatSpec({
    label: 'ROLE-SEMANTIC',
    extractRequiredFields: () => ['message', 'irNumber'],
    verbatimPayloadFields: new Set(['message']),
    outcomeAuthority: {
      governedPlayerStates: {
        work: {
          complete: {
            fields: { message: 'presentation', irNumber: 'semantic' },
          },
        },
      },
    },
  });
}

function acceptedOutcomeSpec(): XStatePlaybookRuntimeSpec<EmptyOptions> {
  return repeatSpec({
    label: 'ROLE-OUTCOME',
    classifyBossText: async (text) => ({ type: 'START', task: text }),
    outcomeAuthority: {
      governedPlayerStates: {
        work: { complete: { fields: {} }, alternate: { fields: {} } },
      },
    },
  });
}

function questionSpec(): XStatePlaybookRuntimeSpec<EmptyOptions> {
  return repeatSpec({
    roleStates: { work: { role: 'coder', label: 'Implement the governed task.' } },
    classifyBossText: async (text) => ({
      type: 'BOSS_REPLY',
      questionId: text === 'wrong question' ? 'different-question' : 'work',
      answer: text === 'invalid' ? '' : text,
    }),
    outcomeAuthority: {
      governedPlayerStates: {
        work: {
          complete: { fields: {} },
          needsBossReply: { fields: { question: 'presentation' } },
        },
      },
    },
  });
}

function authorityPromptSpec(): XStatePlaybookRuntimeSpec<EmptyOptions> {
  return {
    ...questionSpec(),
    label: 'ROLE-AUTHORITY',
    verbatimPayloadFields: new Set(['summary', 'question']),
    outcomeAuthority: {
      governedPlayerStates: {
        work: {
          complete: {
            fields: {
              summary: 'presentation',
              irNumber: 'semantic',
              irTask: 'semantic',
            },
          },
          needsBossReply: { fields: { question: 'presentation' } },
        },
      },
    },
  };
}

function recordingPorts(
  callPlayer: PlaybookPorts['callPlayer'],
  telemetry: unknown[] = [],
): PlaybookPorts {
  return {
    callPlayer,
    callCaptain: async () => {
      throw new Error('callCaptain not used');
    },
    callJudge: async () => '{"guard":"complete"}',
    callPlaybook: async () => {
      throw new Error('callPlaybook not used');
    },
    emitStatus: async () => undefined,
    emitTelemetry: async (event) => {
      telemetry.push(event);
    },
  };
}

function scriptedPorts(
  playerResults: PlayerResult[],
  judgeReplies: string[],
) {
  const statuses: string[] = [];
  const telemetry: unknown[] = [];
  const resumes: Array<string | false> = [];
  const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(
    async (_roleId, _prompt, _signal, options) => {
      resumes.push(options.resume);
      const result = playerResults.shift();
      if (result === undefined) throw new Error('unexpected player call');
      return result;
    },
  );
  const callJudge = vi.fn<PlaybookPorts['callJudge']>(async () => {
    const reply = judgeReplies.shift();
    if (reply === undefined) throw new Error('unexpected judge call');
    return reply;
  });
  const ports: PlaybookPorts = {
    ...recordingPorts(callPlayer, telemetry),
    callJudge,
    emitStatus: async (message) => {
      statuses.push(message);
    },
  };
  return { ports, callPlayer, callJudge, resumes, statuses, telemetry };
}

let sessionSequence = 0;

function session(
  ports: PlaybookPorts,
  options: {
    roleBindings?: Readonly<Record<string, PlaybookRoleBinding>>;
    playerSessions?: PlayerSessionStore;
  } = {},
): PlaybookSession {
  sessionSequence += 1;
  const numericSessionId = sessionSequence.toString(16).padStart(12, '0');
  return {
    sessionId: `30000000-0000-4000-8000-${numericSessionId}`,
    playbookId: 'role-fixture',
    rootSessionId: `30000000-0000-4000-8000-${numericSessionId}`,
    depth: 0,
    ...options,
    ports,
  };
}

const bossTurn = (text: string) => ({
  text,
  signal: new AbortController().signal,
});

describe('DR-032 shared role runtime transition', () => {
  it.each(['journalled', 'without recordStep', 'saved result'] as const)(
    'never reassesses delivered output on the %s path',
    async (path) => {
      const machine = createMachine({
        context: { task: '' }, initial: 'ready', states: {
          ready: {
            meta: stateMeta('ready', 'Waiting for a task.'), tags: ['playbook.parked'],
            on: { START: { target: 'work', actions: assign({ task: ({ event }) => (event as { task: string }).task }) } },
          },
          work: {
            meta: roleMeta('work', 'coder', 'Implement the task.'), tags: ['playbook.busy'],
            invoke: {
              src: 'player',
              input: ({ context }) => ({ stateId: 'work', role: 'coder', sourceItem: 'ROLE-1', prompt: `Implement ${context.task}.`, result: { complete: 'The task is complete.' } }),
              // An authored failure after a valid output must not
              // offer that same output for assessment again.
              onDone: 'failed', onError: 'failed',
            },
          },
          failed: { meta: stateMeta('failed', 'The task failed.'), tags: ['playbook.parked'], on: { START: 'work' } },
        },
      });
      const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({ status: 'ok', finalText: 'Implemented and committed.' }));
      const recordStep = vi.fn<NonNullable<PlaybookPorts['recordStep']>>(async (step) => {
        if (path === 'saved result' && step.result !== undefined) throw new Error('Lost result acknowledgement');
      });
      const boundSession = session({ ...recordingPorts(callPlayer), ...(path === 'without recordStep' ? {} : { recordStep }) });
      const createRuntime = () => createXStatePlaybookRuntime<EmptyOptions>(machine, repeatSpec())({});
      let runtime = createRuntime();
      try {
        await runtime.init(boundSession);
        expect(await runtime.handleBossInput(bossTurn('the task'))).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
        if (path === 'saved result') {
          const saved = runtime.exportSnapshot!()!;
          expect(saved.recoveryCheckpoint).toHaveProperty('result');
          expect(saved.recoveryCheckpoint).not.toHaveProperty('delivered');
          await runtime.dispose();
          runtime = createRuntime();
          await runtime.restore!(boundSession, saved);
          const retry = runtime.describe!().actions.find(({ label }) => label.includes('saved result'))!;
          expect(retry).toBeDefined();
          expect(await runtime.apply!({ actionId: retry.id, key: 'Accept saved output', signal: new AbortController().signal })).toMatchObject({ disposition: 'failed' });
        }
        const snapshot = runtime.exportSnapshot!()!;
        expect(snapshot.recoveryCheckpoint).toMatchObject({ stateId: 'work', delivered: true });
        expect(snapshot.recoveryCheckpoint).not.toHaveProperty('result');
        expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
        await runtime.dispose();
        runtime = createRuntime();
        await runtime.restore!(boundSession, snapshot);
        expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
        expect(runtime.exportSnapshot!()!.recoveryCheckpoint).toEqual(snapshot.recoveryCheckpoint);
        expect(callPlayer).toHaveBeenCalledOnce();
        expect(recordStep).toHaveBeenCalledTimes(path === 'without recordStep' ? 0 : 3);
        for (const delivered of ['yes', false, null, 1]) {
          const invalid = structuredClone(snapshot) as any;
          invalid.recoveryCheckpoint.delivered = delivered;
          const rejected = createRuntime();
          try { await expect(rejected.restore!(boundSession, invalid)).rejects.toThrow('recoveryCheckpoint.delivered must be true'); }
          finally { await rejected.dispose(); }
        }
        // A delivered step does not go on by itself; Boss's retry is a call of its own.
        const retry = (key: string, automatic?: true) => runtime.apply!({
          actionId: 'retry:START', key, signal: new AbortController().signal, ...(automatic ? { automatic } : {}),
        });
        expect(await retry('by itself', true)).toMatchObject({ disposition: 'rejected' });
        expect(callPlayer).toHaveBeenCalledOnce();
        await retry('by Boss');
        expect(callPlayer).toHaveBeenCalledTimes(2);
        expect(callPlayer.mock.calls[1]![1]).toBe(callPlayer.mock.calls[0]![1]);
        const delivered = snapshot.recoveryCheckpoint!.call!;
        const fresh = runtime.exportSnapshot!()!.recoveryCheckpoint!.call!;
        expect(fresh.exchanges).toBe(1);
        expect(fresh.operationId).not.toBe(delivered.operationId);
      } finally { await runtime.dispose(); }
    },
  );

  it('advertises artifact schema 4 and rejects legacy declarations', () => {
    expect(SUPPORTED_ARTIFACT_SCHEMAS).toEqual([4]);
    expect(Object.isFrozen(SUPPORTED_ARTIFACT_SCHEMAS)).toBe(true);

    expect(() =>
      createXStatePlaybookRuntime(repeatMachine, {
        ...repeatSpec(),
        compat: undefined,
      }),
    ).toThrow('spec.compat is required');
    expect(() =>
      createXStatePlaybookRuntime(repeatMachine, {
        ...repeatSpec(),
        compat: { artifactSchema: 1, runtimeAbi: RUNTIME_ABI },
      }),
    ).toThrow('supports [4]');
    expect(() =>
      createXStatePlaybookRuntime(repeatMachine, {
        ...repeatSpec(),
        compat: { artifactSchema: 2, runtimeAbi: RUNTIME_ABI },
      } as unknown as XStatePlaybookRuntimeSpec<EmptyOptions>),
    ).toThrow('supports [4]');
    expect(() =>
      createXStatePlaybookRuntime(repeatMachine, {
        ...repeatSpec(),
        roleStates: undefined,
      }),
    ).toThrow('roleStates must be supplied');

    expect(() =>
      createXStatePlaybookRuntime(repeatMachine, {
        ...repeatSpec(),
        playerStates: {
          work: { player: 'Coder', label: 'Implement the task.' },
        },
      } as unknown as XStatePlaybookRuntimeSpec<EmptyOptions>),
    ).toThrow('must supply roleStates, not playerStates');
    expect(() =>
      createXStatePlaybookRuntime(repeatMachine, {
        ...repeatSpec(),
        resolvePlayerId: () => 'coder',
      } as unknown as XStatePlaybookRuntimeSpec<EmptyOptions>),
    ).toThrow('must not derive concrete player bindings');

    const accessorSpec = repeatSpec() as Record<string, unknown>;
    const legacyGetter = vi.fn(() => ({}));
    Object.defineProperty(accessorSpec, 'playerStates', {
      enumerable: true,
      get: legacyGetter,
    });
    expect(() =>
      createXStatePlaybookRuntime(
        repeatMachine,
        accessorSpec as unknown as XStatePlaybookRuntimeSpec<EmptyOptions>,
      ),
    ).toThrow('must supply roleStates, not playerStates');
    expect(legacyGetter).not.toHaveBeenCalled();

    const roleStatesGetter = vi.fn(() => ({
      work: { role: 'coder', label: 'Implement the task.' },
    }));
    const accessorRoleStates = repeatSpec() as Record<string, unknown>;
    Object.defineProperty(accessorRoleStates, 'roleStates', {
      enumerable: true,
      get: roleStatesGetter,
    });
    expect(() =>
      createXStatePlaybookRuntime(
        repeatMachine,
        accessorRoleStates as unknown as XStatePlaybookRuntimeSpec<EmptyOptions>,
      ),
    ).toThrow('roleStates must be an own data property');
    expect(roleStatesGetter).not.toHaveBeenCalled();

    expect(() =>
      createXStatePlaybookRuntime(repeatMachine, {
        ...repeatSpec(),
        roleStates: {
          work: {
            role: 'coder',
            label: 'Implement the task.',
            playerId: 'dev.coder',
          },
        },
      } as unknown as XStatePlaybookRuntimeSpec<EmptyOptions>),
    ).toThrow('roleStates.work.playerId is not allowed');

    const roleGetter = vi.fn(() => 'coder');
    const accessorEntry = { label: 'Implement the task.' } as Record<
      string,
      unknown
    >;
    Object.defineProperty(accessorEntry, 'role', {
      enumerable: true,
      get: roleGetter,
    });
    expect(() =>
      createXStatePlaybookRuntime(repeatMachine, {
        ...repeatSpec(),
        roleStates: { work: accessorEntry },
      } as unknown as XStatePlaybookRuntimeSpec<EmptyOptions>),
    ).toThrow('roleStates.work.role must be a JSON data property');
    expect(roleGetter).not.toHaveBeenCalled();
  });

  it('validates the closed outcome declaration at construction', () => {
    const construct = (
      outcomeAuthority: unknown,
      overrides: Partial<XStatePlaybookRuntimeSpec<EmptyOptions>> = {},
    ) =>
      createXStatePlaybookRuntime(
        repeatMachine,
        repeatSpec({
          ...overrides,
          outcomeAuthority: outcomeAuthority as XStateOutcomeAuthoritySpec,
        }),
      );
    const work = (outcomes: unknown) => ({
      governedPlayerStates: { work: outcomes },
    });
    const missing = 'outcomeAuthority must be an own enumerable data property';
    const { outcomeAuthority: _outcomeAuthority, ...undeclared } = repeatSpec();
    expect(() =>
      createXStatePlaybookRuntime(
        repeatMachine,
        undeclared as unknown as XStatePlaybookRuntimeSpec<EmptyOptions>,
      ),
    ).toThrow(missing);

    for (const [authority, diagnostic] of [
      [
        { governedPlayerStates: {}, extra: true },
        'must contain exactly governedPlayerStates',
      ],
      [{ governedPlayerStates: {} }, 'must declare player state work'],
      [work({}), 'work must declare at least one outcome'],
      [
        work({ complete: { fields: {}, scope: 'any' } }),
        'must contain exactly fields; unknown scope',
      ],
      [work({ complete: {} }), 'missing fields'],
      ...['operator', 'effect', 'runtime'].map((authority) => [
        work({ complete: { fields: { message: authority } } }),
        'must name presentation or semantic authority',
      ]),
      [
        work({ complete: { fields: { guard: 'semantic' } } }),
        'outcome key owns the semantic discriminator',
      ],
      [
        work({ needsBossReply: { fields: { question: 'semantic' } } }),
        'question must use presentation authority',
      ],
      [
        work({ complete: { fields: {} }, needsBossReply: { fields: {} } }),
        'must declare presentation-owned question',
      ],
      [
        {
          governedPlayerStates: {
            work: { complete: { fields: {} } },
            other: { complete: { fields: {} } },
          },
        },
        'other does not name a player state',
      ],
      // Boss's answer to a question from a state that cannot resume would
      // have no step to return to.
      [
        questionSpec().outcomeAuthority,
        'state work declared needsBossReply but is not registered as resumable',
      ],
    ] as [unknown, string][]) {
      expect(() => construct(authority)).toThrow(diagnostic);
    }
    expect(() =>
      createXStatePlaybookRuntime(questionMachine, questionSpec()),
    ).not.toThrow();

    const authorityGetter = vi.fn(() => repeatOutcomeAuthority);
    for (const descriptor of [
      { enumerable: true, get: authorityGetter },
      { enumerable: false, value: repeatOutcomeAuthority },
    ]) {
      expect(() =>
        createXStatePlaybookRuntime(
          repeatMachine,
          Object.defineProperty(repeatSpec(), 'outcomeAuthority', descriptor),
        ),
      ).toThrow(missing);
    }
    expect(authorityGetter).not.toHaveBeenCalled();

    expect(() =>
      construct(work({ complete: { fields: { message: 'semantic' } } }), {
        verbatimPayloadFields: new Set(['message']),
      }),
    ).toThrow('message must use presentation authority');
    expect(() =>
      construct(work({ complete: { fields: { message: 'presentation' } } })),
    ).not.toThrow();
    expect(() =>
      construct(repeatOutcomeAuthority, {
        verbatimPayloadFields: new Set(['unused']),
      }),
    ).toThrow('unused is absent from governed payload fields');

    const rolelessMachine = createMachine({
      id: 'roleless',
      initial: 'ready',
      states: {
        ready: {
          meta: stateMeta('ready', 'Waiting.'),
          tags: ['playbook.parked'],
        },
      },
    });
    expect(() =>
      createXStatePlaybookRuntime(rolelessMachine, {
        label: 'ROLELESS',
        compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        roleStates: {},
        outcomeAuthority: { governedPlayerStates: {} },
      }),
    ).not.toThrow();
  });

  it('publishes confirmed accepted outcomes before settlement', async () => {
    const telemetry: unknown[] = [];
    const statuses: string[] = [];
    let releaseAcceptedOutcome!: () => void;
    let observeAcceptedOutcome!: () => void;
    const acceptedOutcomeBlocked = new Promise<void>((resolve) => {
      releaseAcceptedOutcome = resolve;
    });
    const acceptedOutcomeObserved = new Promise<void>((resolve) => {
      observeAcceptedOutcome = resolve;
    });
    const ports: PlaybookPorts = {
      ...recordingPorts(async () => ({
        status: 'ok',
        finalText: 'Implemented.',
      })),
      emitStatus: async (message) => {
        statuses.push(message);
      },
      emitTelemetry: async (event) => {
        telemetry.push(event);
        const payload = event.payload as Record<string, unknown>;
        if (
          event.topic === 'playbook.trace' &&
          payload.type === 'outcome.accepted'
        ) {
          observeAcceptedOutcome();
          await acceptedOutcomeBlocked;
        }
      },
    };
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      acceptedOutcomeMachine,
      acceptedOutcomeSpec(),
    )({});
    await runtime.init(session(ports));

    let settled = false;
    const turn = runtime.handleBossInput(bossTurn('accept')).then((result) => {
      settled = true;
      return result;
    });
    await acceptedOutcomeObserved;
    await Promise.resolve();

    expect(settled).toBe(false);
    expect(statuses).not.toContain('→ complete');
    releaseAcceptedOutcome();
    await turn;

    expect(statuses).toContain('→ complete');
    const traces = telemetry
      .map((event) => event as { topic: string; payload: Record<string, unknown> })
      .filter(
        ({ topic, payload }) =>
          topic === 'playbook.trace' && payload.type === 'outcome.accepted',
      );
    expect(traces).toHaveLength(1);
    expect(traces[0]?.payload).toMatchObject({
      schemaVersion: 4,
      payload: {
        source: 'work',
        target: 'accepted',
        acceptedOutcome: 'complete',
      },
    });
    await runtime.dispose();
  });

  it('publishes no outcome when a stricter guard selects fallback', async () => {
    const telemetry: unknown[] = [];
    const statuses: string[] = [];
    const ports: PlaybookPorts = {
      ...recordingPorts(async () => ({
        status: 'ok',
        finalText: 'Implemented.',
      }), telemetry),
      emitStatus: async (message) => {
        statuses.push(message);
      },
    };
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      acceptedOutcomeMachine,
      acceptedOutcomeSpec(),
    )({});
    await runtime.init(session(ports));

    await runtime.handleBossInput(bossTurn('fallback'));

    expect(statuses).not.toContain('→ complete');
    expect(
      telemetry.some((event) => {
        const candidate = event as {
          topic?: string;
          payload?: { type?: string };
        };
        return (
          candidate.topic === 'playbook.trace' &&
          candidate.payload?.type === 'outcome.accepted'
        );
      }),
    ).toBe(false);
    await runtime.dispose();
  });

  it('fails closed on invalid markers and clears them before a later snapshot', async () => {
    for (const [task, diagnostic] of [
      ['malformed', 'params must contain exactly'],
      ['malformed-then-valid', 'params must contain exactly'],
      ['undeclared', 'names undeclared outcome work.unknown'],
      ['duplicate', 'source work was instrumented more than once'],
    ] as const) {
      const telemetry: unknown[] = [];
      const statuses: string[] = [];
      const ports: PlaybookPorts = {
        ...recordingPorts(async () => ({
          status: 'ok',
          finalText: 'Implemented.',
        }), telemetry),
        emitStatus: async (message) => {
          statuses.push(message);
        },
      };
      const runtime = createXStatePlaybookRuntime<EmptyOptions>(
        acceptedOutcomeMachine,
        acceptedOutcomeSpec(),
      )({});
      await runtime.init(session(ports));

      await expect(runtime.handleBossInput(bossTurn(task))).rejects.toThrow(
        diagnostic,
      );
      expect(statuses).not.toContain('→ complete');
      expect(JSON.stringify(telemetry)).not.toContain('outcome.accepted');
      await runtime.dispose();
    }

    const telemetry: unknown[] = [];
    const statuses: string[] = [];
    const ports: PlaybookPorts = {
      ...recordingPorts(async () => ({
        status: 'ok',
        finalText: 'Implemented.',
      }), telemetry),
      emitStatus: async (message) => {
        statuses.push(message);
      },
    };
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      acceptedOutcomeMachine,
      acceptedOutcomeSpec(),
    )({});
    await runtime.init(session(ports));

    await expect(runtime.handleBossInput(bossTurn('mismatch'))).rejects.toThrow(
      'target fallback was not confirmed by the public root snapshot',
    );
    expect(JSON.stringify(telemetry)).not.toContain('outcome.accepted');
    const secondTurnStart = telemetry.length;
    await runtime.handleBossInput(bossTurn('accept'));
    const secondTurnTransitions = telemetry
      .slice(secondTurnStart)
      .filter(
        (event) =>
          (event as { topic?: string }).topic === 'playbook.fsm.state',
      ) as Array<{ payload: { previousState?: { stateId?: string } } }>;
    expect(secondTurnTransitions[0]?.payload.previousState?.stateId).toBe(
      'accepted',
    );
    expect(
      telemetry.filter((event) =>
        JSON.stringify(event).includes('outcome.accepted'),
      ),
    ).toHaveLength(1);
    expect(statuses.filter((status) => status === '→ complete')).toHaveLength(1);
    await runtime.dispose();
  });

  it('does not claim a status when accepted trace delivery fails', async () => {
    const statuses: string[] = [];
    const ports: PlaybookPorts = {
      ...recordingPorts(async () => ({
        status: 'ok',
        finalText: 'Implemented.',
      })),
      emitStatus: async (message) => {
        statuses.push(message);
      },
      emitTelemetry: async (event) => {
        const trace = event.payload as { type?: string };
        if (event.topic === 'playbook.trace' && trace.type === 'outcome.accepted') {
          throw new Error('accepted trace unavailable');
        }
      },
    };
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      acceptedOutcomeMachine,
      acceptedOutcomeSpec(),
    )({});
    await runtime.init(session(ports));

    await expect(runtime.handleBossInput(bossTurn('accept'))).rejects.toThrow(
      'accepted trace unavailable',
    );
    expect(statuses).not.toContain('→ complete');
    await runtime.dispose();
  });

  it('rejects an initial-entry marker without a prior public root snapshot', async () => {
    const telemetry: unknown[] = [];
    const statuses: string[] = [];
    const initialMarkerMachine = createMachine({
      id: 'initial-accepted-outcome',
      initial: 'ready',
      states: {
        ready: {
          meta: stateMeta('ready', 'Waiting.'),
          tags: ['playbook.parked'],
          entry: {
            type: ACCEPTED_OUTCOME_ACTION_TYPE,
            params: {
              source: 'work',
              target: 'ready',
              acceptedOutcome: 'complete',
            },
          },
        },
        work: {
          meta: roleMeta('work', 'coder', 'Implement the task.'),
          tags: ['playbook.busy'],
          invoke: {
            src: 'player',
            input: {
              stateId: 'work',
              role: 'coder',
              sourceItem: 'ROLE-OUTCOME-1',
              prompt: 'Implement the task.',
              result: {
                complete: 'The task is complete.',
                alternate: 'The task took the alternate accepted arm.',
              },
            },
            onDone: 'ready',
            onError: 'ready',
          },
        },
      },
    });
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      initialMarkerMachine,
      acceptedOutcomeSpec(),
    )({});

    await expect(
      runtime.init(
        session({
          ...recordingPorts(async () => ({
            status: 'ok',
            finalText: 'unused',
          }), telemetry),
          emitStatus: async (message) => {
            statuses.push(message);
          },
        }),
      ),
    ).rejects.toThrow('marker has no prior public root snapshot');
    expect(JSON.stringify(telemetry)).not.toContain('outcome.accepted');
    expect(statuses).not.toContain('→ complete');
    await runtime.dispose();

    const unconfirmedSourceMachine = createMachine({
      id: 'unconfirmed-source-accepted-outcome',
      initial: 'ready',
      states: {
        ready: {
          meta: stateMeta('ready', 'Waiting.'),
          tags: ['playbook.parked'],
          on: {
            START: {
              target: 'accepted',
              actions: {
                type: ACCEPTED_OUTCOME_ACTION_TYPE,
                params: {
                  source: 'work',
                  target: 'accepted',
                  acceptedOutcome: 'complete',
                },
              },
            },
          },
        },
        accepted: {
          meta: stateMeta('accepted', 'Accepted.'),
          tags: ['playbook.parked'],
        },
        work: {
          meta: roleMeta('work', 'coder', 'Implement the task.'),
          tags: ['playbook.busy'],
          invoke: {
            src: 'player',
            input: {
              stateId: 'work',
              role: 'coder',
              sourceItem: 'ROLE-OUTCOME-1',
              prompt: 'Implement the task.',
              result: {
                complete: 'The task is complete.',
                alternate: 'The task took the alternate accepted arm.',
              },
            },
            onDone: 'accepted',
            onError: 'accepted',
          },
        },
      },
    });
    const unconfirmedSourceRuntime = createXStatePlaybookRuntime<EmptyOptions>(unconfirmedSourceMachine, acceptedOutcomeSpec())({});
    const unconfirmedTelemetry: unknown[] = [];
    await unconfirmedSourceRuntime.init(
      session(
        recordingPorts(
          async () => ({ status: 'ok', finalText: 'unused' }),
          unconfirmedTelemetry,
        ),
      ),
    );
    await expect(
      unconfirmedSourceRuntime.handleBossInput(bossTurn('unconfirmed')),
    ).rejects.toThrow(
      'source work was not confirmed by the prior public root snapshot',
    );
    expect(JSON.stringify(unconfirmedTelemetry)).not.toContain(
      'outcome.accepted',
    );
    await unconfirmedSourceRuntime.dispose();
  });

  it('confirms parallel markers in execution order and rejects duplicates', () => {
    const marker = (
      source: string,
      target: string,
      acceptedOutcome: string,
    ) => ({
      type: ACCEPTED_OUTCOME_ACTION_TYPE,
      params: { source, target, acceptedOutcome },
    });
    const parallelMachine = createMachine({
      id: 'parallel-accepted-outcomes',
      type: 'parallel',
      states: {
        left: {
          initial: 'waiting',
          states: {
            waiting: {
              meta: stateMeta('leftWork', 'Left outcome pending.'),
              on: {
                ACCEPT: {
                  target: 'done',
                  actions: marker('leftWork', 'leftDone', 'leftComplete'),
                },
              },
            },
            done: {
              meta: stateMeta('leftDone', 'Left outcome accepted.'),
            },
          },
        },
        right: {
          initial: 'waiting',
          states: {
            waiting: {
              meta: stateMeta('rightWork', 'Right outcome pending.'),
              on: {
                ACCEPT: {
                  target: 'done',
                  actions: marker('rightWork', 'rightDone', 'rightComplete'),
                },
              },
            },
            done: {
              meta: stateMeta('rightDone', 'Right outcome accepted.'),
            },
          },
        },
      },
    });
    const consumer = createAcceptedOutcomeConsumer(
      (source, outcome) =>
        (source === 'leftWork' && outcome === 'leftComplete') ||
        (source === 'rightWork' && outcome === 'rightComplete'),
    );
    const confirmed: unknown[] = [];
    let previousParallelState:
      | ReturnType<typeof normalizePlaybookSnapshot>
      | undefined;
    let rootActor: ReturnType<typeof createActor>;
    let inspectionError: unknown;
    rootActor = createActor(parallelMachine, {
      inspect: (event) => {
        if (event.actorRef !== rootActor) return;
        try {
          if (event.type === '@xstate.action') {
            consumer.capture(event.action);
          } else if (event.type === '@xstate.snapshot') {
            const state = normalizePlaybookSnapshot(event.snapshot);
            confirmed.push(
              ...consumer.confirm(previousParallelState ?? state, state),
            );
            previousParallelState = state;
          }
        } catch (error) {
          inspectionError = error;
        }
      },
    });
    rootActor.start();
    rootActor.send({ type: 'ACCEPT' });

    expect(inspectionError).toBeUndefined();
    expect(confirmed).toEqual([
      {
        source: 'leftWork',
        target: 'leftDone',
        acceptedOutcome: 'leftComplete',
      },
      {
        source: 'rightWork',
        target: 'rightDone',
        acceptedOutcome: 'rightComplete',
      },
    ]);
    rootActor.stop();

    const duplicateMachine = createMachine({
      id: 'duplicate-accepted-outcome',
      initial: 'waiting',
      states: {
        waiting: {
          meta: stateMeta('work', 'Outcome pending.'),
          on: {
            ACCEPT: {
              target: 'done',
              actions: [
                marker('work', 'done', 'complete'),
                marker('work', 'done', 'complete'),
              ],
            },
          },
        },
        done: { meta: stateMeta('done', 'Outcome accepted.') },
      },
    });
    const duplicateConsumer = createAcceptedOutcomeConsumer(
      (source, outcome) => source === 'work' && outcome === 'complete',
    );
    const duplicateConfirmed: unknown[] = [];
    let previousDuplicateState:
      | ReturnType<typeof normalizePlaybookSnapshot>
      | undefined;
    let duplicateActor: ReturnType<typeof createActor>;
    let duplicateError: unknown;
    duplicateActor = createActor(duplicateMachine, {
      inspect: (event) => {
        if (event.actorRef !== duplicateActor) return;
        try {
          if (event.type === '@xstate.action') {
            duplicateConsumer.capture(event.action);
          } else if (event.type === '@xstate.snapshot') {
            const state = normalizePlaybookSnapshot(event.snapshot);
            duplicateConfirmed.push(
              ...duplicateConsumer.confirm(
                previousDuplicateState ?? state,
                state,
              ),
            );
            previousDuplicateState = state;
          }
        } catch (error) {
          duplicateError = error;
        }
      },
    });
    duplicateActor.start();
    duplicateActor.send({ type: 'ACCEPT' });

    expect(duplicateError).toEqual(
      expect.objectContaining({
        message: expect.stringContaining(
          'source work was instrumented more than once',
        ),
      }),
    );
    expect(duplicateConfirmed).toEqual([]);
    duplicateActor.stop();

    const unconfirmedSourceConsumer = createAcceptedOutcomeConsumer(
      (source, outcome) => source === 'work' && outcome === 'complete',
    );
    unconfirmedSourceConsumer.capture(marker('work', 'done', 'complete'));
    expect(() =>
      unconfirmedSourceConsumer.confirm(
        {
          value: 'other',
          activeStateIds: ['other'],
          tags: [],
          status: 'active',
          quiescent: true,
          stateId: 'other',
        },
        {
          value: 'done',
          activeStateIds: ['done'],
          tags: [],
          status: 'active',
          quiescent: true,
          stateId: 'done',
        },
      ),
    ).toThrow('source work was not confirmed by the prior public root snapshot');

    const initialEntryConsumer = createAcceptedOutcomeConsumer(
      (source, outcome) => source === 'work' && outcome === 'complete',
    );
    initialEntryConsumer.capture(marker('work', 'work', 'complete'));
    expect(() =>
      initialEntryConsumer.confirm(undefined, {
        value: 'work',
        activeStateIds: ['work'],
        tags: [],
        status: 'active',
        quiescent: true,
        stateId: 'work',
      }),
    ).toThrow('marker has no prior public root snapshot');

    const poisonedConsumer = createAcceptedOutcomeConsumer(
      (source, outcome) => source === 'work' && outcome === 'complete',
    );
    expect(() =>
      poisonedConsumer.capture({
        type: ACCEPTED_OUTCOME_ACTION_TYPE,
        params: {
          source: 'work',
          target: 'done',
          acceptedOutcome: 'complete',
          extra: true,
        },
      }),
    ).toThrow('params must contain exactly');
    expect(() =>
      poisonedConsumer.capture(marker('work', 'done', 'complete')),
    ).not.toThrow();
    expect(
      poisonedConsumer.confirm(
        {
          value: 'work',
          activeStateIds: ['work'],
          tags: [],
          status: 'active',
          quiescent: true,
          stateId: 'work',
        },
        {
          value: 'done',
          activeStateIds: ['done'],
          tags: [],
          status: 'active',
          quiescent: true,
          stateId: 'done',
        },
      ),
    ).toEqual([]);
  });

  it('takes the configured options alone and publishes its captured compatibility', async () => {
    interface ConfiguredOptions {
      readonly marker: string;
    }
    const snapshotOptions = vi.fn((value: unknown): ConfiguredOptions => ({
      marker: (value as ConfiguredOptions).marker,
    }));
    const spec = {
      label: 'OPTIONS',
      compat: { artifactSchema: 4 as const, runtimeAbi: RUNTIME_ABI },
      snapshotOptions,
      machineInput: (options: ConfiguredOptions) => ({ configuredOptions: options }),
      roleStates: {},
      outcomeAuthority: { governedPlayerStates: {} },
    };
    const createRuntime = createXStatePlaybookRuntime<ConfiguredOptions>(
      createMachine({
        id: 'configured-options',
        context: ({ input }) => ({ ...(input as object | undefined) }),
        initial: 'ready',
        states: {
          ready: {
            meta: stateMeta('ready', 'Waiting.'),
            tags: ['playbook.parked'],
          },
        },
      }),
      spec,
    );
    expect(createRuntime).toHaveLength(1);
    const { compat } = createRuntime;
    expect(compat).toEqual({ artifactSchema: 4, runtimeAbi: RUNTIME_ABI });
    expect(Object.isFrozen(compat)).toBe(true);
    expect(Object.getOwnPropertyDescriptor(createRuntime, 'compat')).toMatchObject({
      enumerable: true,
      writable: false,
      configurable: false,
    });
    (spec.compat as { artifactSchema: number }).artifactSchema = 2;
    expect(createRuntime.compat).toBe(compat);

    const runtime = createRuntime({ marker: 'configured-marker' });
    expect(snapshotOptions).toHaveBeenCalledExactlyOnceWith({
      marker: 'configured-marker',
    });
    await runtime.init(
      session(
        recordingPorts(async () => {
          throw new Error('roleless runtime must not call a player');
        }),
      ),
    );
    expect(runtime.exportSnapshot?.()?.machine).toMatchObject({
      context: { configuredOptions: { marker: 'configured-marker' } },
    });
    await runtime.dispose();
  });

  it('snapshots linker-declared verbatim fields at factory construction', async () => {
    const mutableVerbatimFields = new Set(['message']);
    const callPlayer = vi.fn(async () => ({
      status: 'ok' as const,
      finalText: 'exact player prose',
    }));
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      repeatMachine,
      repeatSpec({
        extractRequiredFields: () => ['message'],
        verbatimPayloadFields: mutableVerbatimFields,
        outcomeAuthority: {
          governedPlayerStates: {
            work: {
              complete: {
                fields: { message: 'presentation' },
              },
            },
          },
        },
      }),
    )({});
    mutableVerbatimFields.clear();
    await runtime.init(session(recordingPorts(callPlayer)));

    await expect(
      runtime.handleBossInput(bossTurn('the task')),
    ).resolves.toBeDefined();

    expect(callPlayer).toHaveBeenCalledTimes(1);
    await runtime.dispose();
  });

  it('rejects mismatched outcome fields before a player call', async () => {
    const callPlayer = vi.fn(async () => ({
      status: 'ok' as const,
      finalText: 'unused',
    }));
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      repeatMachine,
      repeatSpec({
        outcomeAuthority: {
          governedPlayerStates: {
            work: {
              complete: {
                fields: { message: 'semantic' },
              },
            },
          },
        },
      }),
    )({});
    await runtime.init(session(recordingPorts(callPlayer)));

    await expect(runtime.handleBossInput(bossTurn('the task'))).rejects.toThrow(
      'must exactly match its described output fields',
    );

    expect(callPlayer).not.toHaveBeenCalled();
    await runtime.dispose();

    const mismatchedOutcomeCall = vi.fn(async () => ({
      status: 'ok' as const,
      finalText: 'unused',
    }));
    const mismatchedOutcomeRuntime = createXStatePlaybookRuntime<EmptyOptions>(
      repeatMachine,
      repeatSpec({
        outcomeAuthority: {
          governedPlayerStates: {
            work: {
              other: {
                fields: {},
              },
            },
          },
        },
      }),
    )({});
    await mismatchedOutcomeRuntime.init(
      session(recordingPorts(mismatchedOutcomeCall)),
    );

    await expect(
      mismatchedOutcomeRuntime.handleBossInput(bossTurn('the task')),
    ).rejects.toThrow('must exactly match outcomes other');

    expect(mismatchedOutcomeCall).not.toHaveBeenCalled();
    await mismatchedOutcomeRuntime.dispose();
  });

  it('preserves prototype-shaped authority field identifiers exactly', async () => {
    const callPlayer = vi.fn(async () => ({
      status: 'ok' as const,
      finalText: 'done',
    }));
    const outcomeAuthority = JSON.parse(
      '{"governedPlayerStates":{"work":{"complete":{"fields":{"__proto__":"presentation"}}}}}',
    ) as XStateOutcomeAuthoritySpec;
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      repeatMachine,
      repeatSpec({
        extractRequiredFields: () => ['__proto__'],
        outcomeAuthority,
      }),
    )({});
    await runtime.init(session(recordingPorts(callPlayer)));

    await expect(runtime.handleBossInput(bossTurn('the task'))).resolves.toMatchObject(
      { outcome: 'quiescent', state: { stateId: 'ready' } },
    );

    expect(callPlayer).toHaveBeenCalledTimes(1);
    await runtime.dispose();
  });

  it('reconciles semantic and opaque presentation evidence before FSM delivery', async () => {
    const finalText = 'Implemented.\n\n{"guard":"alternate"}';
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText,
    }));
    const callJudge = vi.fn<PlaybookPorts['callJudge']>(async () =>
      '{"guard":"complete","irNumber":"048"}',
    );
    const createRuntime = () =>
      createXStatePlaybookRuntime<EmptyOptions>(
        semanticEvidenceMachine,
        semanticEvidenceSpec(),
      )({});
    const boundSession = session({ ...recordingPorts(callPlayer), callJudge });
    const runtime = createRuntime();
    await runtime.init(boundSession);

    await expect(runtime.handleBossInput(bossTurn('the task'))).resolves.toMatchObject(
      { state: { stateId: 'delivered' } },
    );

    const snapshot = runtime.exportSnapshot?.();
    expect(snapshot?.machine).toMatchObject({
      context: {
        delivered: {
          guard: 'complete',
          message: finalText,
          irNumber: '048',
        },
      },
    });
    await runtime.dispose();
  });

  it('asks for one correction and keeps only the corrected candidate', async () => {
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: 'Implemented.',
    }));
    const callJudge = vi
      .fn<PlaybookPorts['callJudge']>()
      .mockResolvedValueOnce(
        '{"guard":"complete","irNumber":"048","message":"forged"}',
      )
      .mockResolvedValueOnce('{"guard":"complete","irNumber":"048"}');
    const createRuntime = () =>
      createXStatePlaybookRuntime<EmptyOptions>(
        semanticEvidenceMachine,
        semanticEvidenceSpec(),
      )({});
    const boundSession = session({ ...recordingPorts(callPlayer), callJudge });
    const runtime = createRuntime();
    await runtime.init(boundSession);

    await expect(
      runtime.handleBossInput(bossTurn('the task')),
    ).resolves.toMatchObject({ state: { stateId: 'delivered' } });
    expect(callJudge).toHaveBeenCalledTimes(2);
    expect(callJudge.mock.calls[1]?.[0]).toContain(
      'extra or wrongly owned message',
    );
    await runtime.dispose();
  });

  it('asks the governed judge only for the fields it owns', async () => {
    // A judge shown the authored clause "Output shall include `question:
    // <…>`" verbatim returned `question`; the reconciler rejected the
    // presentation-owned field as a structural error and the single
    // correction went to a self-inflicted defect. The judge-facing
    // contract now derives from `outcomeAuthority` while the artifact's
    // description text stays as authored.
    const harness = scriptedPorts(
      [
        {
          status: 'ok',
          finalText: 'Which IR should this land in?',
          resumeToken: 'thread-question',
        },
        {
          status: 'ok',
          finalText: 'Implemented under IR-048 and committed.',
          resumeToken: 'thread-final',
        },
      ],
      [
        '{"guard":"needsBossReply"}',
        '{"guard":"complete","irNumber":"048","irTask":"Add navigation"}',
      ],
    );
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      authorityPromptMachine,
      authorityPromptSpec(),
    )({});
    await runtime.init(session(harness.ports));

    await expect(
      runtime.handleBossInput(bossTurn('the task')),
    ).resolves.toMatchObject({
      outcome: 'quiescent',
      state: { stateId: 'awaitBossReply' },
    });
    expect(harness.callJudge).toHaveBeenCalledOnce();
    const questionPrompt = harness.callJudge.mock.calls[0]![0];
    expect(questionPrompt).toContain('Which IR should this land in?');
    expect(questionPrompt).not.toContain('Output shall include');
    expect(questionPrompt).toContain(
      "- `needsBossReply` — The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone.\n" +
        '  Reply exactly: { "guard": "needsBossReply" }\n' +
        '  Runtime-supplied, do not include: `question` (presentation-owned)',
    );
    expect(questionPrompt).toContain(
      '- `complete` — Coder committed the task as one new commit.\n' +
        '  Reply exactly: { "guard": "complete", "irNumber": <value>, "irTask": <the implemented task> }\n' +
        '  Semantic fields as authored: `irNumber` identifying the IR; `irTask: <the implemented task>`\n' +
        '  Runtime-supplied, do not include: `summary` (presentation-owned)',
    );
    expect(runtime.describe?.().pendingQuestions).toMatchObject([
      { questionId: 'work', question: 'Which IR should this land in?' },
    ]);

    await expect(
      runtime.handleBossInput(bossTurn('IR-048')),
    ).resolves.toMatchObject({
      outcome: 'quiescent',
      state: { stateId: 'delivered' },
    });
    expect(harness.callJudge).toHaveBeenCalledTimes(2);
    expect(harness.callJudge.mock.calls[1]![0]).not.toContain(
      'Output shall include',
    );
    expect(runtime.exportSnapshot?.()?.machine).toMatchObject({
      context: {
        delivered: {
          guard: 'complete',
          summary: 'Implemented under IR-048 and committed.',
          irNumber: '048',
          irTask: 'Add navigation',
        },
      },
    });
    await runtime.dispose();
  });

  it.each([
    [
      'missing semantic field',
      '{"guard":"complete"}',
    ],
    [
      'wrongly owned presentation field',
      '{"guard":"complete","irNumber":"048","message":"forged"}',
    ],
    [
      'undeclared extra field',
      '{"guard":"complete","irNumber":"048","rogue":"value"}',
    ],
    ['malformed reply', 'not JSON'],
  ])('parks after a second structurally invalid %s candidate', async (
    _label,
    reply,
  ) => {
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: 'Implemented.',
    }));
    const callJudge = vi.fn<PlaybookPorts['callJudge']>(async () => reply);
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      semanticEvidenceMachine,
      semanticEvidenceSpec(),
    )({});
    await runtime.init(
      session({ ...recordingPorts(callPlayer), callJudge }),
    );

    await expect(runtime.handleBossInput(bossTurn('the task'))).resolves.toMatchObject(
      { state: { stateId: 'unresolved' } },
    );

    expect(callJudge).toHaveBeenCalledTimes(2);
    expect(
      (runtime.exportSnapshot?.()?.machine as {
        context?: { delivered?: unknown };
      }).context?.delivered,
    ).toBeUndefined();
    await runtime.dispose();
  });

  it('parks judge transport failures without a correction', async () => {
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: 'Implemented.',
    }));
    const callJudge = vi.fn<PlaybookPorts['callJudge']>(async () => {
      throw new Error('judge transport unavailable');
    });
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      semanticEvidenceMachine,
      semanticEvidenceSpec(),
    )({});
    await runtime.init(
      session({ ...recordingPorts(callPlayer), callJudge }),
    );

    await expect(runtime.handleBossInput(bossTurn('the task'))).resolves.toMatchObject(
      { state: { stateId: 'unresolved' } },
    );
    expect(callJudge).toHaveBeenCalledOnce();
    await runtime.dispose();
  });

  it('parks a non-string judge result without correction or retained candidate', async () => {
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: 'Implemented.',
    }));
    const callJudge = vi.fn<PlaybookPorts['callJudge']>(async () =>
      ({ guard: 'complete' }) as unknown as string,
    );
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      semanticEvidenceMachine,
      semanticEvidenceSpec(),
    )({});
    await runtime.init(session({ ...recordingPorts(callPlayer), callJudge }));

    await expect(runtime.handleBossInput(bossTurn('the task'))).resolves.toMatchObject(
      { state: { stateId: 'unresolved' } },
    );
    expect(callJudge).toHaveBeenCalledOnce();
    await runtime.dispose();
  });

  it.each([
    [
      'aborted result',
      { status: 'aborted', finalText: 'non-authoritative diagnostic' },
      1,
    ],
    [
      'error result',
      {
        status: 'error',
        error: 'player failed',
        finalText: 'non-authoritative diagnostic',
      },
      1,
    ],
    ['missing finalText', { status: 'ok', resumeToken: 'thread-1' }, 2],
  ] as const)(
    'starts no semantic adjudication for a player %s',
    async (_label, playerResult, expectedPlayerCalls) => {
      const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () =>
        playerResult,
      );
      const callJudge = vi.fn<PlaybookPorts['callJudge']>(async () =>
        '{"guard":"complete","irNumber":"048"}',
      );
      const runtime = createXStatePlaybookRuntime<EmptyOptions>(
        semanticEvidenceMachine,
        semanticEvidenceSpec(),
      )({});
      await runtime.init(session({ ...recordingPorts(callPlayer), callJudge }));

      await expect(runtime.handleBossInput(bossTurn('the task'))).resolves.toMatchObject(
        { state: { stateId: 'unresolved' } },
      );
      expect(callPlayer).toHaveBeenCalledTimes(expectedPlayerCalls);
      expect(callJudge).not.toHaveBeenCalled();
      await runtime.dispose();
    },
  );

  it.each(['abort', 'error'] as const)(
    'starts no semantic adjudication for a thrown player %s',
    async (kind) => {
      const controller = new AbortController();
      const failure = new Error(`player ${kind}`);
      const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => {
        if (kind === 'abort') controller.abort(failure);
        throw failure;
      });
      const callJudge = vi.fn<PlaybookPorts['callJudge']>(async () =>
        '{"guard":"complete","irNumber":"048"}',
      );
      const runtime = createXStatePlaybookRuntime<EmptyOptions>(
        semanticEvidenceMachine,
        semanticEvidenceSpec(),
      )({});
      await runtime.init(session({ ...recordingPorts(callPlayer), callJudge }));

      const turn = runtime.handleBossInput({
        text: 'the task',
        signal: controller.signal,
      });
      if (kind === 'abort') {
        await expect(turn).resolves.toMatchObject({ outcome: 'aborted' });
      } else {
        await expect(turn).rejects.toBe(failure);
      }
      expect(callJudge).not.toHaveBeenCalled();
      await runtime.dispose();
    },
  );

  it.each([
    [
      'transport failure',
      async () => {
        throw new Error('corrective judge unavailable');
      },
    ],
    [
      'result-shape failure',
      async () => ({ guard: 'complete' }) as unknown as string,
    ],
  ])('parks a corrective judge %s without keeping the refused candidate', async (
    _label,
    correctiveReply,
  ) => {
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: 'Implemented.',
    }));
    const callJudge = vi
      .fn<PlaybookPorts['callJudge']>()
      .mockResolvedValueOnce('{"guard":"complete"}')
      .mockImplementationOnce(correctiveReply);
    const createRuntime = () =>
      createXStatePlaybookRuntime<EmptyOptions>(
        semanticEvidenceMachine,
        semanticEvidenceSpec(),
      )({});
    const boundSession = session({ ...recordingPorts(callPlayer), callJudge });
    const runtime = createRuntime();
    await runtime.init(boundSession);

    await expect(runtime.handleBossInput(bossTurn('the task'))).resolves.toMatchObject(
      { state: { stateId: 'unresolved' } },
    );
    expect(callJudge).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(runtime.exportSnapshot?.())).not.toContain(
      '"guard":"complete"',
    );
    await runtime.dispose();
  });

  it('does not start a corrective judge once the turn is aborted', async () => {
    const controller = new AbortController();
    const abortReason = new Error('Boss cancelled before the correction');
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: 'Implemented.',
    }));
    const callJudge = vi
      .fn<PlaybookPorts['callJudge']>()
      .mockImplementationOnce(async () => {
        controller.abort(abortReason);
        return '{"guard":"complete"}';
      })
      .mockResolvedValueOnce('{"guard":"complete","irNumber":"048"}');
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      semanticEvidenceMachine,
      semanticEvidenceSpec(),
    )({});
    await runtime.init(
      session({ ...recordingPorts(callPlayer), callJudge }),
    );

    await expect(
      runtime.handleBossInput({ text: 'the task', signal: controller.signal }),
    ).resolves.toMatchObject({ outcome: 'aborted' });
    expect(callJudge).toHaveBeenCalledOnce();
    await runtime.dispose();
  });

  it('uses detached bindings for prompt identity while the port receives the role', async () => {
    const telemetry: unknown[] = [];
    const calls: Array<{ roleId: string; prompt: string; resume: string | false }> = [];
    const mutableBinding = {
      playerId: 'dev.shared',
      promptIdentity: 'GPT-5.6 Sol',
    };
    let retainedLookup: ((roleId: string) => string) | undefined;
    const ports = recordingPorts(async (roleId, prompt, _signal, options) => {
      calls.push({ roleId, prompt, resume: options.resume });
      return { status: 'ok', resumeToken: 'thread-1', finalText: 'done' };
    }, telemetry);
    const createRuntime = createXStatePlaybookRuntime<EmptyOptions>(
      repeatMachine,
      repeatSpec({
        composePlayerPrompt: (input, promptIdentity) => {
          retainedLookup = promptIdentity;
          return `${promptIdentity(input.role)}\n\n${input.prompt}`;
        },
      }),
    );
    const runtime = createRuntime({});
    await runtime.init(
      session(ports, { roleBindings: { coder: mutableBinding } }),
    );
    mutableBinding.playerId = 'mutated.player';
    mutableBinding.promptIdentity = 'mutated model';

    await runtime.handleBossInput(bossTurn('the change'));

    expect(calls).toEqual([
      {
        roleId: 'coder',
        prompt: 'Role: coder · Model: GPT-5.6 Sol\n' + PLAYER_FINISH_INSTRUCTION + '\n\nGPT-5.6 Sol\n\nImplement the change.',
        resume: false,
      },
    ]);
    const playerTraces = telemetry
      .map((event) => event as { topic: string; payload: Record<string, unknown> })
      .filter(
        ({ topic, payload }) =>
          topic === 'playbook.trace' &&
          String(payload.type).startsWith('player.call.'),
      );
    expect(playerTraces).toHaveLength(2);
    for (const { payload } of playerTraces) {
      expect(payload.schemaVersion).toBe(4);
      expect(payload.payload).toMatchObject({
        roleId: 'coder',
        playerId: 'dev.shared',
      });
    }
    const snapshot = runtime.exportSnapshot?.();
    expect(snapshot).toMatchObject({
      schemaVersion: 5,
      roleResumeTokens: { coder: 'thread-1' },
    });
    expect(JSON.stringify(snapshot)).not.toContain('dev.shared');
    expect(JSON.stringify(snapshot)).not.toContain('GPT-5.6 Sol');
    expect(() => retainedLookup?.('coder')).toThrow(
      'prompt identity lookup is no longer active',
    );
    await runtime.dispose();

    const restored = createRuntime({});
    await restored.restore?.(
      session(ports, {
        roleBindings: {
          coder: {
            playerId: 'dev.shared',
            promptIdentity: 'Claude Opus 5',
          },
        },
      }),
      snapshot!,
    );
    await restored.handleBossInput(bossTurn('the follow-up'));
    expect(calls[1]).toEqual({
      roleId: 'coder',
      prompt: 'Role: coder · Model: Claude Opus 5\n' + PLAYER_FINISH_INSTRUCTION + '\n\nClaude Opus 5\n\nImplement the follow-up.',
      resume: 'thread-1',
    });
    expect(JSON.stringify(restored.exportSnapshot?.())).not.toContain(
      'Claude Opus 5',
    );
    expect(() => retainedLookup?.('coder')).toThrow(
      'prompt identity lookup is no longer active',
    );
    await restored.dispose();
  });

  it.each([
    { promptIdentity: 'default' },
    { promptIdentity: 'claude-opus-5-5', promptModelScope: 'fresh' },
  ] as const)(
    'keeps a fresh-only model off resumed calls for %j',
    async identity => {
      const calls: { prompt: string; resume: string | false }[] = [];
      const ports = recordingPorts(async (_role, prompt, _signal, options) => {
        calls.push({ prompt, ...options });
        return { status: 'ok', resumeToken: 'thread-1', finalText: 'done' };
      });
      const runtime = createXStatePlaybookRuntime(repeatMachine, repeatSpec({
        composePlayerPrompt: (input, identity) => `Coder ${identity(input.role)}`,
      }))({});
      await runtime.init(session(ports, {
        roleBindings: { coder: { playerId: 'dev.coder', ...identity } },
      }));
      await runtime.handleBossInput(bossTurn('start'));
      await runtime.handleBossInput(bossTurn('continue'));
      const roleOnly = `Role: coder\n${PLAYER_FINISH_INSTRUCTION}\n\nCoder (role only)`;
      const fresh = identity.promptIdentity === 'default'
        ? roleOnly
        : `Role: coder · Model: claude-opus-5-5\n${PLAYER_FINISH_INSTRUCTION}\n\nCoder claude-opus-5-5`;
      expect(calls[0]).toMatchObject({ resume: false, prompt: fresh });
      expect(calls[1]).toMatchObject({ resume: 'thread-1', prompt: roleOnly });
      await runtime.dispose();
    },
  );

  it('validates exact bindings and limits prompt lookup to declared roles', async () => {
    const port = vi.fn(async () => ({
      status: 'ok' as const,
      finalText: 'done',
    }));
    const ports = recordingPorts(port);
    const createRuntime = createXStatePlaybookRuntime<EmptyOptions>(
      repeatMachine,
      repeatSpec({
        composePlayerPrompt: (_input, promptIdentity) =>
          promptIdentity('reviewer'),
      }),
    );

    for (const roleBindings of [
      {},
      {
        coder: { playerId: 'dev.coder', promptIdentity: 'Coder' },
        reviewer: { playerId: 'dev.reviewer', promptIdentity: 'Reviewer' },
      },
    ]) {
      const runtime = createRuntime({});
      await expect(runtime.init(session(ports, { roleBindings }))).rejects.toThrow(
        'must cover exactly [coder]',
      );
      await runtime.dispose();
    }

    const emptyIdentity = createRuntime({});
    await expect(
      emptyIdentity.init(
        session(ports, {
          roleBindings: { coder: { playerId: 'dev.coder', promptIdentity: ' ' } },
        }),
      ),
    ).rejects.toThrow('promptIdentity must be a non-empty string');
    await emptyIdentity.dispose();

    const lookup = createRuntime({});
    await lookup.init(
      session(ports, {
        roleBindings: {
          coder: { playerId: 'dev.coder', promptIdentity: 'Coder' },
        },
      }),
    );
    await expect(
      lookup.handleBossInput(bossTurn('task')),
    ).rejects.toThrow('lookup rejected undeclared role reviewer');
    expect(port).not.toHaveBeenCalled();
    await lookup.dispose();
  });

  it('preserves, clears, and replaces external continuation only when authorized', async () => {
    const tokens = new Map<string, string>();
    const updates: Array<[string, string | undefined]> = [];
    const store: PlayerSessionStore = {
      select: (roleId) => tokens.get(roleId) ?? false,
      update: (roleId, token) => {
        updates.push([roleId, token]);
        if (token === undefined) tokens.delete(roleId);
        else tokens.set(roleId, token);
      },
      snapshot: () => Object.fromEntries(tokens),
      restore: (next) => {
        tokens.clear();
        for (const [roleId, token] of Object.entries(next)) {
          tokens.set(roleId, token);
        }
      },
    };
    const results: PlayerResult[] = [
      { status: 'ok', resumeToken: 'thread-1', finalText: 'done' },
      { status: 'aborted' },
      { status: 'ok', resumeToken: '   ', finalText: 'invalid' },
      { status: 'error', error: 'failed' },
      { status: 'ok', finalText: 'done' },
      { status: 'ok', resumeToken: 'thread-2', finalText: 'done' },
    ];
    const resumes: Array<string | false> = [];
    const standalonePromptIdentities: string[] = [];
    const ports = recordingPorts(async (_roleId, _prompt, _signal, options) => {
      resumes.push(options.resume);
      return results.shift()!;
    });
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      repeatMachine,
      repeatSpec({
        composePlayerPrompt: (input, promptIdentity) => {
          standalonePromptIdentities.push(promptIdentity(input.role));
          return input.prompt;
        },
      }),
    )({});
    await runtime.init(session(ports, { playerSessions: store }));

    await runtime.handleBossInput(bossTurn('one'));
    await runtime.handleBossInput(bossTurn('two'));
    await expect(runtime.handleBossInput(bossTurn('three'))).rejects.toThrow(
      'resumeToken must be a non-empty string',
    );
    await runtime.handleBossInput(bossTurn('four'));
    await runtime.handleBossInput(bossTurn('five'));
    await runtime.handleBossInput(bossTurn('six'));

    expect(resumes).toEqual([
      false,
      'thread-1',
      'thread-1',
      'thread-1',
      'thread-1',
      false,
    ]);
    expect(updates).toEqual([
      ['coder', 'thread-1'],
      ['coder', undefined],
      ['coder', 'thread-2'],
    ]);
    expect(new Set(standalonePromptIdentities)).toEqual(new Set(['coder']));
    expect(runtime.exportSnapshot?.()?.roleResumeTokens).toEqual({
      coder: 'thread-2',
    });
    await runtime.dispose();
  });

  it('starts each exchange only once its start is saved', async () => {
    const acknowledge: (() => void)[] = [];
    const callPlayer = vi
      .fn<PlaybookPorts['callPlayer']>()
      .mockResolvedValueOnce({ status: 'ok', finalText: '', resumeToken: 'thread-1' })
      .mockResolvedValue({ status: 'ok', finalText: 'done' });
    const runtime = createXStatePlaybookRuntime(repeatMachine, repeatSpec())({});
    await runtime.init(
      session({
        ...recordingPorts(callPlayer),
        recordStep: async (step) => {
          if (step.reply !== undefined || step.result !== undefined) return;
          await new Promise<void>((resolve) => acknowledge.push(resolve));
        },
      }),
    );

    const pending = runtime.handleBossInput(bossTurn('the task'));
    for (const exchange of [1, 2]) {
      await vi.waitFor(() => expect(acknowledge).toHaveLength(exchange));
      expect(callPlayer).toHaveBeenCalledTimes(exchange - 1);
      acknowledge[exchange - 1]!();
    }
    await pending;
    expect(callPlayer).toHaveBeenCalledTimes(2);
    await runtime.dispose();
  });

  it.each([
    ['the saved reply is judged again', 'retry:adjudication', 1],
    ['the step is given again', 'retry:START', 2],
  ])('recovers a reply whose judging was lost: %s', async (_label, actionId, playerCalls) => {
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: 'done',
    }));
    const callJudge = vi
      .fn<PlaybookPorts['callJudge']>()
      .mockRejectedValueOnce(new Error('judge transport unavailable'))
      .mockResolvedValue('{"guard":"complete"}');
    const runtime = createXStatePlaybookRuntime(retryMachine, repeatSpec())({});
    await runtime.init(session({ ...recordingPorts(callPlayer), callJudge }));

    await expect(
      runtime.handleBossInput(bossTurn('the task')),
    ).resolves.toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(callJudge).toHaveBeenCalledOnce();
    const view = runtime.describe?.();
    expect(view?.stateDescription).toBe('The task failed.');
    expect(view?.actions.map(({ id }) => id)).toEqual([
      'retry:adjudication',
      'retry:START',
    ]);

    await expect(
      runtime.apply?.({
        actionId,
        key: 'recover-once',
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({
      disposition: 'executed',
      run: { outcome: 'quiescent', state: { stateId: 'ready' } },
    });
    expect(callPlayer).toHaveBeenCalledTimes(playerCalls);
    expect(callJudge).toHaveBeenCalledTimes(2);
    await runtime.dispose();
  });
});

const questionThenNestedMachine = createMachine({
  id: 'role-question-then-nested',
  context: {
    task: '',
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
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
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
      },
    },
    work: {
      meta: roleMeta('work', 'coder', 'Implement the governed task.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'coder',
          sourceItem: 'ROLE-QUESTION-1',
          prompt: `Implement ${context.task}.`,
          result: {
            complete:
              'The task is complete. Output shall include no additional fields.',
            needsBossReply:
              "The acting agent needs Boss input. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
          },
          ...(context.pendingBossQuestion === undefined
            ? {}
            : { pendingBossQuestion: context.pendingBossQuestion }),
          ...(context.bossReply === undefined
            ? {}
            : { bossReply: context.bossReply }),
        }),
        onDone: [
          {
            guard: ({ event }) =>
              (event as { output?: { guard?: string } }).output?.guard ===
              'needsBossReply',
            target: 'awaitBossReply',
            actions: assign({
              pendingBossQuestion: ({ event }) => {
                const output = (event as {
                  output: { guard: string; question: string };
                }).output;
                return {
                  questionId: 'work',
                  resumeStateId: 'work',
                  sourceItem: 'ROLE-QUESTION-1',
                  asker: { kind: 'role' as const, roleId: 'coder' },
                  question: output.question,
                };
              },
              bossReply: () => undefined,
            }),
          },
          {
            target: 'child',
            actions: assign({
              pendingBossQuestion: () => undefined,
              bossReply: () => undefined,
            }),
          },
        ],
        onError: 'ready',
      },
    },
    awaitBossReply: {
      meta: stateMeta('awaitBossReply', 'Waiting for Boss to answer Coder.'),
      tags: ['playbook.parked'],
      on: {
        BOSS_REPLY: {
          guard: ({ context, event }) => {
            const reply = event as { questionId?: string; answer?: string };
            return (
              typeof reply.answer === 'string' &&
              reply.answer.trim().length > 0 &&
              (reply.questionId === undefined ||
                reply.questionId === context.pendingBossQuestion?.questionId)
            );
          },
          target: 'work',
          reenter: true,
          actions: assign({
            bossReply: ({ event }) =>
              (event as { answer: string }).answer,
          }),
        },
      },
    },
    child: {
      meta: stateMeta('child', 'Waiting for the nested review.'),
      tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }) => ({
          stateId: 'child',
          playbookId: 'review',
          text: context.task,
        }),
        onDone: 'ready',
        onError: 'ready',
      },
    },
  },
});

describe('Boss answers the question a player step asked', () => {
  it('traces a continued transition before the player and nested calls it causes', async () => {
    const harness = scriptedPorts(
      [
        {
          status: 'ok',
          finalText: 'Choose a format.',
          resumeToken: 'thread-question',
        },
        {
          status: 'ok',
          finalText: 'Implemented and committed.',
          resumeToken: 'thread-final',
        },
      ],
      ['{"guard":"needsBossReply"}', '{"guard":"complete"}'],
    );
    const callPlaybook = vi.fn<PlaybookPorts['callPlaybook']>(async () => ({
      state: 'suspended',
      childSessionId: 'review-child',
    }));
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      questionThenNestedMachine,
      questionSpec(),
    )({});
    await runtime.init(session({ ...harness.ports, callPlaybook }));

    await expect(
      runtime.handleBossInput(bossTurn('the task')),
    ).resolves.toMatchObject({
      outcome: 'quiescent',
      state: { stateId: 'awaitBossReply' },
    });
    harness.telemetry.length = 0;
    const onAccepted = vi.fn();

    await expect(
      runtime.handleBossInput({ ...bossTurn('markdown'), onAccepted }),
    ).resolves.toMatchObject({
      outcome: 'suspended',
      state: { stateId: 'child' },
    });
    expect(callPlaybook).toHaveBeenCalledOnce();
    expect(onAccepted).toHaveBeenCalledOnce();
    expect(onAccepted.mock.invocationCallOrder[0]).toBeLessThan(
      harness.callPlayer.mock.invocationCallOrder[1]!,
    );

    // PBRT-37: a trace precedes the boundary call it describes, and the
    // sequence is the observed total order. Each cause must be sequenced
    // ahead of its effect: the classification line and the authored
    // transition before the continued player call, and the transition into
    // the nested-call state before that call starts.
    const traces = harness.telemetry
      .filter(
        (event): event is { topic: string; payload: Record<string, unknown> } =>
          (event as { topic?: unknown }).topic === 'playbook.trace',
      )
      .map(({ payload }) => payload);
    const sequences = traces.map(({ sequence }) => sequence as number);
    expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
    const position = (
      type: string,
      matches: (payload: Record<string, unknown>) => boolean = () => true,
    ): number =>
      traces.findIndex(
        (trace) =>
          trace.type === type &&
          matches(trace.payload as Record<string, unknown>),
      );
    const classification = position(
      'status.emitted',
      ({ message }) => message === 'BOSS_REPLY',
    );
    const resumed = position('fsm.transition', ({ to }) => to === 'work');
    const playerStarted = position('player.call.started');
    const playerFinished = position('player.call.finished');
    const handedOff = position('fsm.transition', ({ to }) => to === 'child');
    const nestedStarted = position('playbook.call.started');
    expect([
      classification,
      resumed,
      playerStarted,
      playerFinished,
      handedOff,
      nestedStarted,
    ]).not.toContain(-1);
    expect(classification).toBeLessThan(resumed);
    expect(resumed).toBeLessThan(playerStarted);
    expect(playerStarted).toBeLessThan(playerFinished);
    expect(playerFinished).toBeLessThan(handedOff);
    expect(handedOff).toBeLessThan(nestedStarted);
    await runtime.dispose();
  });

  it('leaves the question for an answer that is blank or names another question, also after a restart', async () => {
    const harness = scriptedPorts(
      [
        { status: 'ok', finalText: 'First question?', resumeToken: 'thread-1' },
        { status: 'ok', finalText: 'Second question?', resumeToken: 'thread-2' },
        { status: 'ok', finalText: 'done', resumeToken: 'thread-3' },
      ],
      [
        '{"guard":"needsBossReply"}',
        '{"guard":"needsBossReply"}',
        '{"guard":"complete"}',
      ],
    );
    const exchanges: unknown[] = [];
    const boundSession = session({
      ...harness.ports,
      recordStep: async (step) => {
        if (step.reply === undefined && step.result === undefined) exchanges.push(step.exchange);
      },
    });
    const createRuntime = () =>
      createXStatePlaybookRuntime(questionMachine, questionSpec())({});
    let runtime = createRuntime();
    await runtime.init(boundSession);
    await runtime.handleBossInput(bossTurn('the task'));
    const question = {
      questionId: 'work',
      asker: { kind: 'role', roleId: 'coder' },
      question: 'First question?',
      sourceItem: 'ROLE-QUESTION-1',
    };
    const refuseAnswers = async () => {
      for (const text of ['invalid', 'wrong question']) {
        const onAccepted = vi.fn();
        await expect(
          runtime.handleBossInput({ ...bossTurn(text), onAccepted }),
        ).resolves.toMatchObject({ outcome: 'no-action' });
        expect(onAccepted).not.toHaveBeenCalled();
        expect(runtime.describe?.().pendingQuestions).toEqual([question]);
      }
      expect(harness.callPlayer).toHaveBeenCalledOnce();
      expect(harness.callJudge).toHaveBeenCalledOnce();
    };
    await refuseAnswers();
    const snapshot = runtime.exportSnapshot?.();
    await runtime.dispose();
    runtime = createRuntime();
    await runtime.restore?.(boundSession, snapshot!);
    await refuseAnswers();

    await runtime.handleBossInput(bossTurn('first answer'));
    expect(runtime.describe?.().pendingQuestions).toMatchObject([
      { question: 'Second question?' },
    ]);
    await expect(
      runtime.handleBossInput(bossTurn('second answer')),
    ).resolves.toMatchObject({ outcome: 'quiescent', state: { stateId: 'ready' } });
    expect(harness.resumes).toEqual([false, 'thread-1', 'thread-2']);
    // Every answer continues the one call that asked.
    const [{ operationId }] = exchanges as [{ operationId: string }];
    expect(exchanges).toEqual(
      [1, 2, 3].map((ordinal) => ({ operationId, ordinal, allowance: false })),
    );
    await runtime.dispose();
  });

  it.each([false, 'current-device-token'] as const)(
    'answers a restored question on the conversation this device holds (%s)',
    async (currentToken) => {
      const harness = scriptedPorts(
        [
          { status: 'ok', finalText: 'Choose a format.', resumeToken: 'old-device-token' },
          { status: 'ok', finalText: 'Done.', resumeToken: 'finished-token' },
        ],
        ['{"guard":"needsBossReply"}', '{"guard":"complete"}'],
      );
      let token: string | false = false;
      const playerSessions: PlayerSessionStore = {
        select: () => token,
        update: (_role, next) => {
          token = next ?? false;
        },
        snapshot: () => (token === false ? {} : { coder: token }),
        restore: () => {},
      };
      const boundSession = session(harness.ports, { playerSessions });
      const createRuntime = () =>
        createXStatePlaybookRuntime(questionMachine, questionSpec())({});
      const source = createRuntime();
      await source.init(boundSession);
      await source.handleBossInput(bossTurn('original task'));
      const snapshot = source.exportSnapshot!()!;
      await source.dispose();
      token = currentToken;
      const restored = createRuntime();
      await restored.restore!(boundSession, {
        ...snapshot,
        roleResumeTokens: token === false ? {} : { coder: token },
      });
      expect(harness.callPlayer).toHaveBeenCalledOnce();
      await restored.handleBossInput(bossTurn('markdown'));
      expect(harness.resumes).toEqual([false, currentToken]);
      expect(harness.callPlayer.mock.calls[1]?.[1]).toContain('original task');
      expect(harness.callPlayer.mock.calls[1]?.[1]).toContain('markdown');
      await restored.dispose();
    },
  );
});

const aliasMachine = createMachine({
  id: 'role-alias',
  context: {},
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
      tags: ['playbook.parked'],
      on: { START: 'code' },
    },
    code: {
      meta: roleMeta('code', 'coder', 'Draft a proposal.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: {
          stateId: 'code',
          role: 'coder',
          sourceItem: 'ALIAS-1',
          prompt: 'Draft.',
          result: { complete: 'Complete.' },
        },
        onDone: {
          target: 'review',
          actions: {
            type: ACCEPTED_OUTCOME_ACTION_TYPE,
            params: {
              source: 'code',
              target: 'review',
              acceptedOutcome: 'complete',
            },
          },
        },
        onError: 'ready',
      },
    },
    review: {
      meta: roleMeta('review', 'reviewer', 'Review the proposal.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: {
          stateId: 'review',
          role: 'reviewer',
          sourceItem: 'ALIAS-2',
          prompt: 'Review.',
          result: { complete: 'Complete.' },
        },
        onDone: {
          target: 'ready',
          actions: {
            type: ACCEPTED_OUTCOME_ACTION_TYPE,
            params: {
              source: 'review',
              target: 'ready',
              acceptedOutcome: 'complete',
            },
          },
        },
        onError: 'ready',
      },
    },
  },
});

const aliasSpec: XStatePlaybookRuntimeSpec<EmptyOptions> = {
  label: 'ROLE-ALIAS',
  compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'task' },
  roleStates: {
    code: { role: 'coder', label: 'Draft a proposal.' },
    review: { role: 'reviewer', label: 'Review the proposal.' },
  },
  outcomeAuthority: {
    governedPlayerStates: {
      code: {
        complete: { fields: {} },
      },
      review: {
        complete: { fields: {} },
      },
    },
  },
};

describe('DR-032 aliased private continuation', () => {
  it('shares by player privately but projects and restores by local role', async () => {
    const calls: Array<{ roleId: string; resume: string | false }> = [];
    const results: PlayerResult[] = [
      { status: 'ok', resumeToken: 'thread-1', finalText: 'draft' },
      { status: 'ok', resumeToken: 'thread-2', finalText: 'review' },
    ];
    const ports = recordingPorts(async (roleId, _prompt, _signal, options) => {
      calls.push({ roleId, resume: options.resume });
      return results.shift()!;
    });
    const bindings = {
      coder: { playerId: 'dev.shared', promptIdentity: 'Coder' },
      reviewer: { playerId: 'dev.shared', promptIdentity: 'Reviewer' },
    };
    const createRuntime = createXStatePlaybookRuntime<EmptyOptions>(
      aliasMachine,
      aliasSpec,
    );
    const runtime = createRuntime({});
    await runtime.init(session(ports, { roleBindings: bindings }));
    await runtime.handleBossInput(bossTurn('start'));
    expect(calls).toEqual([
      { roleId: 'coder', resume: false },
      { roleId: 'reviewer', resume: 'thread-1' },
    ]);
    const snapshot = runtime.exportSnapshot?.();
    expect(snapshot?.roleResumeTokens).toEqual({
      coder: 'thread-2',
      reviewer: 'thread-2',
    });
    await runtime.dispose();

    const conflicting = structuredClone(snapshot!);
    conflicting.roleResumeTokens = {
      coder: 'thread-a',
      reviewer: 'thread-b',
    };
    const restored = createRuntime({});
    await expect(
      restored.restore?.(
        session(ports, { roleBindings: bindings }),
        conflicting,
      ),
    ).rejects.toThrow('conflicting tokens');
    await restored.dispose();
  });

  it('rejects a one-sided external alias projection', async () => {
    const ports = recordingPorts(async () => ({
      status: 'ok',
      finalText: 'unused',
    }));
    const store: PlayerSessionStore = {
      select: () => false,
      update: () => undefined,
      snapshot: () => ({ coder: 'thread-1' }),
      restore: () => undefined,
    };
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      aliasMachine,
      aliasSpec,
    )({});
    await runtime.init(
      session(ports, {
        roleBindings: {
          coder: { playerId: 'dev.shared', promptIdentity: 'Coder' },
          reviewer: { playerId: 'dev.shared', promptIdentity: 'Reviewer' },
        },
        playerSessions: store,
      }),
    );
    expect(() => runtime.exportSnapshot?.()).toThrow(
      'through every aliased role',
    );
    await runtime.dispose();
  });

  it('rejects an accessor-bearing external projection without invoking it', async () => {
    const tokenGetter = vi.fn(() => 'thread-1');
    const store: PlayerSessionStore = {
      select: () => false,
      update: () => undefined,
      snapshot: () => {
        const projected = {} as Record<string, string>;
        Object.defineProperty(projected, 'coder', {
          enumerable: true,
          get: tokenGetter,
        });
        return projected;
      },
      restore: () => undefined,
    };
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      repeatMachine,
      repeatSpec(),
    )({});
    await runtime.init(
      session(
        recordingPorts(async () => ({
          status: 'ok',
          finalText: 'unused',
        })),
        { playerSessions: store },
      ),
    );

    expect(() => runtime.exportSnapshot?.()).toThrow(
      'player session store snapshot.coder must be a JSON data property',
    );
    expect(tokenGetter).not.toHaveBeenCalled();
    await runtime.dispose();
  });
});

const collisionMachine = createMachine({
  id: 'role-collision',
  context: {},
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for a task.'),
      tags: ['playbook.parked'],
      on: { START: 'work' },
    },
    work: {
      meta: roleMeta('work', 'coder', 'Run simultaneous work.'),
      tags: ['playbook.busy'],
      invoke: [
        {
          id: 'coder-call',
          src: 'player',
          input: {
            stateId: 'work',
            role: 'coder',
            sourceItem: 'COLLISION-1',
            prompt: 'Code.',
            result: { complete: 'Complete.' },
          },
          onDone: 'ready',
          onError: 'ready',
        },
        {
          id: 'reviewer-call',
          src: 'player',
          input: {
            stateId: 'work',
            role: 'reviewer',
            sourceItem: 'COLLISION-2',
            prompt: 'Review.',
            result: { complete: 'Complete.' },
          },
          onDone: 'ready',
          onError: 'ready',
        },
      ],
    },
    reviewerDeclaration: {
      meta: roleMeta(
        'reviewerDeclaration',
        'reviewer',
        'Declare the Reviewer role.',
      ),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: {
          stateId: 'reviewerDeclaration',
          role: 'reviewer',
          sourceItem: 'COLLISION-DECLARATION',
          prompt: 'Unused.',
          result: { complete: 'Complete.' },
        },
        onDone: 'ready',
        onError: 'ready',
      },
    },
  },
});

describe('DR-032 resolved-player concurrency', () => {
  it('rejects an aliased overlap before a second host call', async () => {
    const hostCalls = vi.fn(
      (_roleId: string, _prompt: string, signal: AbortSignal) =>
        new Promise<PlayerResult>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    const telemetry: unknown[] = [];
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      collisionMachine,
      {
        label: 'ROLE-COLLISION',
        compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        entryEvent: { type: 'START', textField: 'task' },
        roleStates: {
          work: { role: 'coder', label: 'Run simultaneous work.' },
          reviewerDeclaration: {
            role: 'reviewer',
            label: 'Declare the Reviewer role.',
          },
        },
        outcomeAuthority: {
          governedPlayerStates: {
            work: {
              complete: { fields: {} },
            },
            reviewerDeclaration: {
              complete: { fields: {} },
            },
          },
        },
      },
    )({});
    await runtime.init(
      session(recordingPorts(hostCalls, telemetry), {
        roleBindings: {
          coder: { playerId: 'dev.shared', promptIdentity: 'Coder' },
          reviewer: { playerId: 'dev.shared', promptIdentity: 'Reviewer' },
        },
      }),
    );

    await runtime.handleBossInput(bossTurn('start'));

    expect(hostCalls).toHaveBeenCalledTimes(1);
    const finishes = telemetry
      .map((entry) => entry as { topic: string; payload: Record<string, unknown> })
      .filter(
        ({ topic, payload }) =>
          topic === 'playbook.trace' && payload.type === 'player.call.finished',
      )
      .map(({ payload }) => payload.payload as Record<string, unknown>);
    expect(finishes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          playerId: 'dev.shared',
          status: 'error',
          error: expect.objectContaining({
            message: expect.stringContaining('player key dev.shared'),
          }),
        }),
      ]),
    );
    await runtime.dispose();
  });
});

// W-23 shape 1: a compiled machine types a semantic field as a list. Its own
// validator admits only a list of intent numbers, while the runtime once
// admitted only strings, so a judge that answered with the list was told to
// answer with a string, which the machine then refused after the commit had
// landed (DR-089).
const SPRINT_PLAN_COMMITTED =
  'Analyst 把全部意图记录写入 specs/intents/ 并提交为一个新提交；规程就此结束，' +
  '向产品经理返回该提交和按依赖顺序排列的意图编号列表。' +
  'Output shall include `report: <verbatim final text>` and ' +
  '`intentNumbers: <按依赖顺序排列的意图编号列表>`.';

const isIntentNumberList = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.every(
    (entry) =>
      (typeof entry === 'string' && entry.trim().length > 0) ||
      (typeof entry === 'number' && Number.isFinite(entry)),
  );

const committedOutput = (
  event: unknown,
): { report: string; intentNumbers: readonly (string | number)[] } | undefined => {
  const output = (event as { output?: Record<string, unknown> }).output;
  return output?.guard === 'committed' &&
    typeof output.report === 'string' &&
    output.report.trim().length > 0 &&
    isIntentNumberList(output.intentNumbers)
    ? (output as {
        report: string;
        intentNumbers: readonly (string | number)[];
      })
    : undefined;
};

const intentNumberListMachine = setup({
  types: {
    context: {} as {
      task: string;
      report?: string;
      intentNumbers?: readonly (string | number)[];
      lastError?: { name: string; message: string };
    },
  },
  actions: {
    [ACCEPTED_OUTCOME_ACTION_TYPE]: () => undefined,
  },
  guards: {
    committed: ({ event }) => committedOutput(event) !== undefined,
  },
}).createMachine({
  id: 'sprint-plan-shape',
  context: { task: '' },
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for an epic.'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: 'finalRevision',
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
          }),
        },
      },
    },
    finalRevision: {
      meta: roleMeta(
        'finalRevision',
        'analyst',
        'Analyst writes and commits the intent records.',
      ),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'finalRevision',
          role: 'analyst',
          sourceItem: 'SPRINT-PLAN-5',
          prompt: `Write and commit the intent records for ${context.task}.`,
          result: { committed: SPRINT_PLAN_COMMITTED },
        }),
        onDone: [
          {
            guard: 'committed',
            target: 'done',
            actions: [
              {
                type: ACCEPTED_OUTCOME_ACTION_TYPE,
                params: {
                  source: 'finalRevision',
                  target: 'done',
                  acceptedOutcome: 'committed',
                },
              },
              assign(({ event }) => {
                const output = committedOutput(event)!;
                return {
                  report: output.report,
                  intentNumbers: output.intentNumbers,
                };
              }),
            ],
          },
          {
            target: 'failed',
            actions: assign({
              lastError: () => ({
                name: 'MalformedActorOutput',
                message:
                  'The acting player returned an unrecognized or incomplete result.',
              }),
            }),
          },
        ],
        onError: 'failed',
      },
    },
    done: {
      meta: stateMeta('done', 'The intent records are committed.'),
      tags: ['playbook.parked'],
    },
    failed: {
      meta: stateMeta('failed', 'A malformed result interrupted the plan.'),
      tags: ['playbook.parked'],
    },
  },
});

function intentNumberListSpec(): XStatePlaybookRuntimeSpec<EmptyOptions> {
  return repeatSpec({
    label: 'SPRINT-PLAN',
    roleStates: {
      finalRevision: {
        role: 'analyst',
        label: 'Analyst writes and commits the intent records.',
      },
    },
    outcomeAuthority: {
      governedPlayerStates: {
        finalRevision: {
          committed: {
            fields: { report: 'presentation', intentNumbers: 'semantic' },
          },
        },
      },
    },
  });
}

const ANALYST_REPORT = [
  '四个文件已与审查通过的正文逐字节核对一致，`spex lint` 检查通过。',
  '已在当前分支 `main` 创建新提交：`90efc1af462f9328d6101daba0397c3fe5a45676`。',
  '',
  '意图编号顺序：`IR-001 → IR-002 → IR-003 → IR-004`。',
].join('\n');

describe('DR-089 semantic fields take the shape the machine admits', () => {
  it('accepts the list a list-typed machine admits on the first judge reply (W-23 trace)', async () => {
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: ANALYST_REPORT,
    }));
    // The trace's two judge replies: the list first, then the string the
    // runtime's string-only rule asked for.
    const callJudge = vi
      .fn<PlaybookPorts['callJudge']>()
      .mockResolvedValueOnce(
        '{"guard":"committed","intentNumbers":["IR-001","IR-002","IR-003","IR-004"]}',
      )
      .mockResolvedValueOnce(
        '{"guard":"committed","intentNumbers":"IR-001 → IR-002 → IR-003 → IR-004"}',
      );
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      intentNumberListMachine,
      intentNumberListSpec(),
    )({});
    await runtime.init(session({ ...recordingPorts(callPlayer), callJudge }));

    await expect(
      runtime.handleBossInput(bossTurn('the quiz epic')),
    ).resolves.toMatchObject({ state: { stateId: 'done' } });

    expect(callJudge).toHaveBeenCalledOnce();
    expect(callJudge.mock.calls[0]![0]).toContain(
      '  Reply exactly: { "guard": "committed", "intentNumbers": <按依赖顺序排列的意图编号列表> }\n' +
        '  JSON value shape: `intentNumbers` is a JSON array of strings or numbers',
    );
    expect(runtime.exportSnapshot?.()?.machine).toMatchObject({
      context: {
        report: ANALYST_REPORT,
        intentNumbers: ['IR-001', 'IR-002', 'IR-003', 'IR-004'],
      },
    });
    await runtime.dispose();
  });

  it('names the admitted shape when the judge answers with a string', async () => {
    const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
      status: 'ok',
      finalText: ANALYST_REPORT,
    }));
    const callJudge = vi
      .fn<PlaybookPorts['callJudge']>()
      .mockResolvedValueOnce(
        '{"guard":"committed","intentNumbers":"IR-001 → IR-002 → IR-003 → IR-004"}',
      )
      .mockResolvedValueOnce(
        '{"guard":"committed","intentNumbers":["IR-001","IR-002","IR-003","IR-004"]}',
      );
    const runtime = createXStatePlaybookRuntime<EmptyOptions>(
      intentNumberListMachine,
      intentNumberListSpec(),
    )({});
    await runtime.init(session({ ...recordingPorts(callPlayer), callJudge }));

    await expect(
      runtime.handleBossInput(bossTurn('the quiz epic')),
    ).resolves.toMatchObject({ state: { stateId: 'done' } });

    expect(callJudge).toHaveBeenCalledTimes(2);
    expect(callJudge.mock.calls[1]![0]).toContain(
      'Validation error: semantic candidate field "intentNumbers" must be a JSON array of strings or numbers',
    );
    expect(callJudge.mock.calls[1]![0]).toContain(
      '  JSON value shape: `intentNumbers` is a JSON array of strings or numbers',
    );
    await runtime.dispose();
  });
});

// W-60: the sprint plan's `committed` outcome rides two player states, and a
// compiled guard may read context the construction probe's sample cannot
// satisfy. Where the probe revealed no shape the runtime once enforced a
// string the machine itself refused, so the judge's list was corrected into a
// string and the run failed after its commit stood (DR-091).
type ShapeProbeContext = {
  task: string;
  delivered?: Record<string, unknown>;
};

const SHAPE_PROBE_DESCRIPTIONS = {
  intentNumbers: SPRINT_PLAN_COMMITTED,
  summary:
    'Analyst writes and commits the intent records. ' +
    'Output shall include `report: <verbatim final text>` and ' +
    '`summary: <one-line summary of the committed records>`.',
  reference:
    'Analyst writes and commits the intent records. ' +
    'Output shall include `report: <verbatim final text>` and ' +
    '`reference: <reference to the committed records>`.',
};

const SHAPE_PROBE_LABELS = {
  finalRevision: 'Analyst writes and commits the revised intent records.',
  commitApproved: 'Analyst writes and commits the approved intent records.',
} as const;

type ShapeProbeAdmission = (
  value: unknown,
  context: ShapeProbeContext,
  referenceFormat: unknown,
) => boolean;

function shapeProbeFixture(
  field: keyof typeof SHAPE_PROBE_DESCRIPTIONS,
  admits: ShapeProbeAdmission,
  mode?: 'alternate-outcome' | 'companion-field',
) {
  const hasAlternate = mode === 'alternate-outcome';
  const hasCompanion = mode === 'companion-field';
  const description = SHAPE_PROBE_DESCRIPTIONS[field];
  const result: Record<string, string> = { committed: description };
  const fields: Record<string, XStateOutcomeFieldAuthority> = {
    report: 'presentation',
    [field]: 'semantic',
  };
  if (hasCompanion) {
    fields.referenceFormat = 'semantic';
    result.committed = `${description.slice(0, -1)} and \`referenceFormat: <format of the reference>\`.`;
  }
  if (hasAlternate) result.committedNumerically = description;
  const committed: XStateGovernedOutcomeSpec = {
    fields,
  };
  const outcomes = Object.fromEntries(Object.keys(result).map((name) => [name, committed]));
  const authority: XStateOutcomeAuthoritySpec = {
    governedPlayerStates: {
      finalRevision: outcomes,
      commitApproved: outcomes,
    },
  };

  const machineSetup = setup({
    types: {
      context: {} as ShapeProbeContext,
      events: {} as { type: 'START'; task: string },
    },
    actors: {
      player: fromPromise<PlaybookActorOutput, PlaybookPlayerInput>(async () => {
        throw new Error('player actor must be provided by the runner');
      }),
    },
    actions: {
      [ACCEPTED_OUTCOME_ACTION_TYPE]: (_args, _params: AcceptedOutcomeReceipt) => undefined,
      startTask: assign({ task: ({ event }) => event.task }),
    },
  });
  const playerState = (stateId: 'finalRevision' | 'commitApproved') => machineSetup.createStateConfig({
    meta: roleMeta(stateId, 'analyst', SHAPE_PROBE_LABELS[stateId]),
    tags: ['playbook.busy'],
    invoke: {
      src: 'player',
      input: ({ context }) => ({
        stateId,
        role: 'analyst',
        sourceItem: stateId === 'finalRevision' ? 'SPRINT-PLAN-5' : 'SPRINT-PLAN-6',
        prompt: `Write and commit the intent records for ${context.task}.`,
        result,
      }),
      onDone: [
        ...(hasAlternate
          ? [{
              guard: ({ event: { output } }: {
                event: { output: PlaybookActorOutput };
              }) =>
                // This arm also intercepts a `committed` reply carrying a number.
                (output.guard === 'committed' || output.guard === 'committedNumerically') &&
                typeof output.report === 'string' &&
                output.report.trim().length > 0 &&
                typeof output[field] === 'number',
              target: 'done',
              actions: {
                type: ACCEPTED_OUTCOME_ACTION_TYPE,
                params: {
                  source: stateId,
                  target: 'done',
                  acceptedOutcome: 'committedNumerically',
                },
              } as const,
            }]
          : []),
        {
          guard: ({ context, event: { output } }) =>
            output.guard === 'committed' &&
            typeof output.report === 'string' &&
            output.report.trim().length > 0 &&
            admits(output[field], context, output.referenceFormat),
          target: 'done',
          actions: [
            {
              type: ACCEPTED_OUTCOME_ACTION_TYPE,
              params: { source: stateId, target: 'done', acceptedOutcome: 'committed' },
            },
            assign({ delivered: ({ event }) => event.output }),
          ],
        },
        { target: 'failed' },
      ],
      onError: 'failed',
    },
  });
  const machine = machineSetup.createMachine({
    id: 'sprint-plan-two-states',
    context: { task: '' },
    initial: 'ready',
    states: {
      ready: {
        meta: stateMeta('ready', 'Waiting for an epic.'),
        tags: ['playbook.parked'],
        on: {
          START: [
            {
              guard: ({ event }) => event.task.startsWith('approved:'),
              target: 'commitApproved',
              actions: 'startTask',
            },
            { target: 'finalRevision', actions: 'startTask' },
          ],
        },
      },
      finalRevision: playerState('finalRevision'),
      commitApproved: playerState('commitApproved'),
      done: {
        meta: stateMeta('done', 'The intent records are committed.'),
        tags: ['playbook.parked'],
      },
      failed: {
        meta: stateMeta('failed', 'A malformed result interrupted the plan.'),
        tags: ['playbook.parked'],
      },
    },
  });

  const spec = repeatSpec({
    label: 'SPRINT-PLAN',
    roleStates: {
      finalRevision: { role: 'analyst', label: SHAPE_PROBE_LABELS.finalRevision },
      commitApproved: { role: 'analyst', label: SHAPE_PROBE_LABELS.commitApproved },
    },
    outcomeAuthority: authority,
  });
  return { machine, spec, authority };
}

const INTENT_LIST = ['IR-007', 'IR-008', 'IR-009', 'IR-010'];

async function runCommitApproved(
  { machine, spec }: ReturnType<typeof shapeProbeFixture>,
  judgeReplies: readonly string[],
) {
  const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => ({
    status: 'ok',
    finalText: ANALYST_REPORT,
  }));
  const callJudge = vi.fn<PlaybookPorts['callJudge']>();
  for (const reply of judgeReplies) callJudge.mockResolvedValueOnce(reply);
  const runtime = createXStatePlaybookRuntime<EmptyOptions>(
    machine,
    spec,
  )({});
  await runtime.init(session({ ...recordingPorts(callPlayer), callJudge }));
  const result = await runtime.handleBossInput(bossTurn('approved: the quiz epic'));
  expect(callPlayer.mock.calls[0]![1]).toContain(
    'Write and commit the intent records for approved: the quiz epic.',
  );
  return { runtime, result, callJudge };
}

describe('DR-091 a field the probe reveals no shape for is left to the machine', () => {
  const listOnly = (value: unknown) => isIntentNumberList(value);
  // The guard reads the started task, which the probe's initial context
  // leaves empty, so no sample reveals the list it admits.
  const listOnceStarted = (value: unknown, context: ShapeProbeContext) =>
    context.task.length > 0 && isIntentNumberList(value);
  const stringOnly = (value: unknown) =>
    typeof value === 'string' && value.trim().length > 0;

  it('reads the same list shape at both player states that carry the outcome', async () => {
    const fixture = shapeProbeFixture('intentNumbers', listOnly);
    const shapes = inferSemanticValueShapes(fixture.machine, fixture.authority);
    for (const stateId of ['finalRevision', 'commitApproved']) {
      expect(shapes.get(stateId)).toEqual({
        committed: { intentNumbers: 'string-or-number-array' },
      });
    }

    const { runtime, result, callJudge } =
      await runCommitApproved(fixture, [
        JSON.stringify({ guard: 'committed', intentNumbers: INTENT_LIST }),
      ]);
    expect(result).toMatchObject({ state: { stateId: 'done' } });
    expect(callJudge).toHaveBeenCalledOnce();
    expect(callJudge.mock.calls[0]![0]).toContain(
      '  JSON value shape: `intentNumbers` is a JSON array of strings or numbers',
    );
    expect(runtime.exportSnapshot?.()?.machine).toMatchObject({
      context: { delivered: { intentNumbers: INTENT_LIST } },
    });
    await runtime.dispose();
  });

  it('delivers the judge\'s list where the probe revealed no shape, and the machine accepts it', async () => {
    const fixture = shapeProbeFixture('intentNumbers', listOnceStarted);
    const shapes = inferSemanticValueShapes(fixture.machine, fixture.authority);
    expect(shapes.get('finalRevision')).toBeUndefined();
    expect(shapes.get('commitApproved')).toBeUndefined();

    // The W-60 trace's two judge replies: the list, then the string the
    // string-only fallback asked for.
    const { runtime, result, callJudge } =
      await runCommitApproved(fixture, [
        JSON.stringify({ guard: 'committed', intentNumbers: INTENT_LIST }),
        JSON.stringify({ guard: 'committed', intentNumbers: INTENT_LIST.join(', ') }),
      ]);
    expect(result).toMatchObject({ state: { stateId: 'done' } });
    expect(callJudge).toHaveBeenCalledOnce();
    expect(callJudge.mock.calls[0]![0]).toContain(
      '  Reply exactly: { "guard": "committed", "intentNumbers": <按依赖顺序排列的意图编号列表> }',
    );
    expect(callJudge.mock.calls[0]![0]).not.toContain('JSON value shape:');
    expect(runtime.exportSnapshot?.()?.machine).toMatchObject({
      context: { delivered: { intentNumbers: INTENT_LIST } },
    });
    await runtime.dispose();
  });

  it('still refuses a list where the machine admits a string', async () => {
    const fixture = shapeProbeFixture('summary', stringOnly);
    const shapes = inferSemanticValueShapes(fixture.machine, fixture.authority);
    for (const stateId of ['finalRevision', 'commitApproved']) {
      expect(shapes.get(stateId)).toEqual({ committed: { summary: 'string' } });
    }

    const { runtime, result, callJudge } =
      await runCommitApproved(fixture, [
        JSON.stringify({ guard: 'committed', summary: INTENT_LIST }),
        JSON.stringify({ guard: 'committed', summary: 'Four intent records.' }),
      ]);
    expect(result).toMatchObject({ state: { stateId: 'done' } });
    expect(callJudge).toHaveBeenCalledTimes(2);
    expect(callJudge.mock.calls[1]![0]).toContain(
      'Validation error: semantic candidate field "summary" must be a string',
    );
    expect(runtime.exportSnapshot?.()?.machine).toMatchObject({
      context: { delivered: { summary: 'Four intent records.' } },
    });
    await runtime.dispose();
  });
});

const strictNumber = (value: unknown) => typeof value === 'number';
const scalarShapeCases: readonly {
  name: string;
  admits: ShapeProbeAdmission;
  mode?: Parameters<typeof shapeProbeFixture>[2];
  shapes: PlaybookSemanticValueShapes;
  firstReplies: readonly [string | number, ...(string | number)[]];
  rejected: string | number | boolean;
  shapeDescription: string;
}[] = [
  {
    name: 'a strict number',
    admits: strictNumber,
    shapes: { committed: { reference: 'number' } },
    firstReplies: [108],
    rejected: '108',
    shapeDescription: 'a JSON number',
  },
  {
    name: 'an ordinary string or number on the same outcome',
    admits: (value) => typeof value === 'string' || strictNumber(value),
    shapes: { committed: { reference: 'string-or-number' } },
    firstReplies: ['108', 108],
    rejected: true,
    shapeDescription: 'a JSON string or number',
  },
  {
    name: 'a number or its decimal string on the same outcome',
    admits: (value) =>
      strictNumber(value) || (typeof value === 'string' && /^\d+$/.test(value)),
    shapes: { committed: { reference: 'string-or-number' } },
    firstReplies: [108, '108'],
    rejected: true,
    shapeDescription: 'a JSON string or number',
  },
  {
    name: 'a number on a different marked outcome',
    mode: 'alternate-outcome',
    admits: (value) => typeof value === 'string',
    shapes: {
      committed: { reference: 'string' },
      committedNumerically: { reference: 'number' },
    },
    firstReplies: ['108'],
    rejected: 108,
    shapeDescription: 'a string',
  },
  {
    name: 'a number only when a companion field also changes',
    mode: 'companion-field',
    admits: (value, _context, referenceFormat) =>
      (typeof value === 'string' && typeof referenceFormat === 'string') ||
      (strictNumber(value) && referenceFormat === true),
    shapes: { committed: { reference: 'string', referenceFormat: 'string' } },
    firstReplies: ['108'],
    rejected: 108,
    shapeDescription: 'a string',
  },
];

describe.each(scalarShapeCases)('playbook-runtime-103 scalar shapes: $name', ({
  admits, mode, shapes, firstReplies, rejected, shapeDescription,
}) => {
  async function checkReply(accepted: string | number, invalid?: string | number | boolean) {
    const fixture = shapeProbeFixture('reference', admits, mode);
    const shapesByState = inferSemanticValueShapes(fixture.machine, fixture.authority);
    expect(shapesByState.get('finalRevision')).toEqual(shapes);
    expect(shapesByState.get('commitApproved')).toEqual(shapes);

    const candidate = (reference: string | number | boolean) => ({
      guard: 'committed',
      reference,
      ...(mode === 'companion-field' ? { referenceFormat: 'decimal' } : {}),
    });
    const acceptedCandidate = candidate(accepted);
    const initialCandidate = invalid === undefined ? undefined : candidate(invalid);
    const replies = initialCandidate === undefined
      ? [acceptedCandidate]
      : [initialCandidate, acceptedCandidate];
    const { runtime, result, callJudge } = await runCommitApproved(
      fixture,
      replies.map((reply) => JSON.stringify(reply)),
    );
    try {
      expect(result).toMatchObject({ state: { stateId: 'done' } });
      expect(callJudge).toHaveBeenCalledTimes(replies.length);
      if (shapes.committed!.reference !== 'string') {
        for (const [prompt] of callJudge.mock.calls) {
          expect(prompt).toContain(`  JSON value shape: \`reference\` is ${shapeDescription}`);
        }
      }
      if (initialCandidate !== undefined) {
        expect(callJudge.mock.calls[1]![0]).toContain(
          `Validation error: semantic candidate field "reference" must be ${shapeDescription}`,
        );
      }

      const machine = runtime.exportSnapshot?.()?.machine as
        { context?: ShapeProbeContext } | undefined;
      expect(machine?.context?.delivered).toEqual({ ...acceptedCandidate, report: ANALYST_REPORT });
    } finally {
      await runtime.dispose();
    }
  }

  it.each(firstReplies)('delivers first reply %j without a correction', async (value) => {
    await checkReply(value);
  });

  it('names the required shape in one correction', async () => {
    await checkReply(firstReplies[0], rejected);
  });
});
