// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, createMachine } from 'xstate';
import { expect, it, vi } from 'vitest';

import type {
  PlayerResult,
  PlayerSessionStore,
  PlaybookPorts,
  PlaybookSession,
} from './runtime.js';
import {
  createXStatePlaybookRuntime,
  RUNTIME_ABI,
} from './xstate-playbook-runtime.js';

const PLAYBOOK_ID = 'question-origin-fixture';
const ROLE_ID = 'coder';
const STATE_ID = 'work';
const SOURCE_ITEM = 'QO-1';
const QUESTION = 'Which format should I use?';
const SESSION_ID = '30000000-0000-4000-8000-000000000001';

const stateMeta = (stateId: string, description: string) => ({
  playbook: { stateId, description },
});

const roleMeta = (stateId: string, role: string, description: string) => ({
  playbook: { stateId, role, description },
});

const pendingQuestion = (question = QUESTION) => ({
  questionId: STATE_ID,
  resumeStateId: STATE_ID,
  sourceItem: SOURCE_ITEM,
  asker: { kind: 'role' as const, roleId: ROLE_ID },
  question,
});

const resultDescriptions = {
  question:
    "The acting agent asks Boss and waits. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
  needsBossReply:
    "The acting agent needs Boss input before completing the task. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
  complete: 'The task is complete. Output shall include no additional fields.',
};

const questionOriginMachine = createMachine({
  id: PLAYBOOK_ID,
  context: {
    task: '',
    pendingBossQuestion: undefined as
      ReturnType<typeof pendingQuestion> | undefined,
    bossReply: undefined as string | undefined,
  },
  initial: 'ready',
  states: {
    ready: {
      meta: stateMeta('ready', 'Waiting for work.'),
      tags: ['playbook.parked'],
      on: {
        START: {
          target: STATE_ID,
          actions: assign({
            task: ({ event }) => (event as { task: string }).task,
            pendingBossQuestion: () => undefined,
            bossReply: () => undefined,
          }),
        },
      },
    },
    [STATE_ID]: {
      meta: roleMeta(STATE_ID, ROLE_ID, 'Resolve the question-origin fixture.'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: STATE_ID,
          role: ROLE_ID,
          sourceItem: SOURCE_ITEM,
          prompt: `Resolve ${context.task}.`,
          result: resultDescriptions,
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
              'question',
            target: 'awaitBossReply',
            actions: assign({
              pendingBossQuestion: ({ event }) =>
                pendingQuestion(
                  (event as { output: { question: string } }).output.question,
                ),
              bossReply: () => undefined,
            }),
          },
          {
            guard: ({ event }) =>
              (event as { output?: { guard?: string } }).output?.guard ===
              'needsBossReply',
            target: 'awaitBossReply',
            actions: assign({
              pendingBossQuestion: ({ event }) =>
                pendingQuestion(
                  (event as { output: { question: string } }).output.question,
                ),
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
          target: STATE_ID,
          reenter: true,
          actions: assign({
            bossReply: ({ event }) => (event as { answer: string }).answer,
          }),
        },
      },
    },
  },
});

const createRuntime = createXStatePlaybookRuntime(questionOriginMachine, {
  label: 'QUESTION-ORIGIN',
  compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'task' },
  roleStates: {
    [STATE_ID]: {
      role: ROLE_ID,
      label: 'Resolve the question-origin fixture.',
    },
  },
  classifyBossText: async (text) => ({
    type: 'BOSS_REPLY',
    questionId: STATE_ID,
    answer: text,
  }),
  verbatimPayloadFields: new Set(['question']),
  resumableStateIds: new Set([STATE_ID]),
  outcomeAuthority: {
    governedPlayerStates: {
      [STATE_ID]: {
        question: {
          fields: { question: 'presentation' },
        },
        needsBossReply: {
          fields: { question: 'presentation' },
        },
        complete: {
          fields: {},
        },
      },
    },
  },
});

function bossTurn(text: string) {
  return { text, signal: new AbortController().signal };
}

function makePlayerStore(
  initial: string | false = false,
): PlayerSessionStore {
  let token = initial;
  return {
    select: () => token,
    update: (_roleId, next) => {
      token = next ?? false;
    },
    snapshot: () => (token === false ? {} : { [ROLE_ID]: token }),
    restore: (tokens) => {
      token = tokens[ROLE_ID] ?? false;
    },
  };
}

function portsFor(result: PlayerResult, guard: string) {
  const callPlayer = vi.fn<PlaybookPorts['callPlayer']>(async () => result);
  const ports: PlaybookPorts = {
    callPlayer,
    callJudge: async () => JSON.stringify({ guard }),
    callCaptain: async () => { throw new Error('unexpected Captain call'); },
    callPlaybook: async () => { throw new Error('unexpected child call'); },
    emitStatus: async () => undefined,
    emitTelemetry: async () => undefined,
  };
  return { ports, callPlayer };
}

function session(
  ports: PlaybookPorts,
  playerSessions: PlayerSessionStore,
): PlaybookSession {
  return {
    sessionId: SESSION_ID,
    playbookId: PLAYBOOK_ID,
    rootSessionId: SESSION_ID,
    depth: 0,
    roleBindings: {
      [ROLE_ID]: { playerId: ROLE_ID, promptIdentity: ROLE_ID },
    },
    playerSessions,
    ports,
  };
}

it.each([
  ['question', 'backend-token'],
  ['question', false],
  ['needsBossReply', 'backend-token'],
  ['needsBossReply', false],
] as const)('answers a restored %s in the role conversation %s', async (guard, token) => {
  const asked = portsFor({ status: 'ok', finalText: QUESTION, resumeToken: 'question-token' }, guard);
  const first = createRuntime({});
  await first.init(session(asked.ports, makePlayerStore()));
  await expect(first.handleBossInput(bossTurn('original task'))).resolves.toMatchObject({
    outcome: 'quiescent',
    state: { stateId: 'awaitBossReply' },
  });
  const snapshot = first.exportSnapshot!()!;
  await first.dispose();

  const answered = portsFor({ status: 'ok', finalText: 'Done.', resumeToken: 'complete-token' }, 'complete');
  const restored = createRuntime({});
  await restored.restore!(session(answered.ports, makePlayerStore(token)), {
    ...snapshot,
    roleResumeTokens: token === false ? {} : { [ROLE_ID]: token },
  });
  await expect(restored.handleBossInput(bossTurn('Use Markdown.'))).resolves.toMatchObject({
    outcome: 'quiescent',
    state: { stateId: 'ready' },
  });
  expect(answered.callPlayer).toHaveBeenCalledOnce();
  const [, prompt, , options] = answered.callPlayer.mock.calls[0]!;
  expect(options.resume).toBe(token);
  expect(prompt).toContain('Use Markdown.');
  if (token === false) expect(prompt).toContain(QUESTION);
  else expect(prompt).not.toContain(QUESTION);
  await restored.dispose();
});
