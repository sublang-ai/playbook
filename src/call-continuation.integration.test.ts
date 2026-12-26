// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assign, createMachine } from 'xstate';
import { describe, expect, it } from 'vitest';
import {
  CAPTAIN_FOLLOW_UP_MARK,
  createXStatePlaybookRuntime,
  PLAYER_CALL_ALLOWANCE,
  PLAYER_FINISH_INSTRUCTION,
  PLAYER_FOLLOW_UP_INSTRUCTION,
  PLAYER_GO_ON_REQUEST,
  RUNTIME_ABI,
} from './xstate-runtime.js';
import type {
  PlaybookPorts,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
  PlaybookTraceEvent,
  PlayerCallOptions,
  PlayerResult,
} from './runtime.js';

// call-continuation-20, -21, -23, -25: one step's call of its player,
// continued across exchanges.

const metadata = (stateId: string, description: string, role?: string) => ({
  playbook: { stateId, description, ...(role ? { role } : {}) },
});

const OUTCOMES = {
  committed: "The step's work is committed.",
  needsBossReply:
    'The player asked Boss a question. Output shall include `question: <verbatim question>`.',
} as const;

const continuationMachine = (
  questionAllowed: (context: { task: string; bossReply?: string }) => boolean = () => true,
) => createMachine(
  {
    id: 'continuation-flow',
    initial: 'ready',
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
      lastError: undefined as unknown,
    },
    states: {
      ready: {
        tags: ['playbook.parked'],
        meta: metadata('ready', 'Waiting'),
        on: {
          START: {
            target: 'work',
            actions: assign({ task: ({ event }) => event.text }),
          },
        },
      },
      work: {
        tags: ['playbook.busy'],
        meta: metadata('work', 'Make the step commit', 'worker'),
        invoke: {
          src: 'player',
          input: ({ context }) => ({
            stateId: 'work',
            role: 'worker',
            sourceItem: 'FLOW-1',
            prompt: `Make the commit: ${context.task}`,
            ...(context.pendingBossQuestion !== undefined &&
            context.bossReply !== undefined
              ? {
                  pendingBossQuestion: context.pendingBossQuestion,
                  bossReply: context.bossReply,
                }
              : {}),
            result: OUTCOMES,
          }),
          onDone: [
            {
              guard: ({ context, event }) =>
                (event.output as { guard: string }).guard === 'needsBossReply' &&
                questionAllowed(context),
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
                    questionId: 'work',
                    resumeStateId: 'work',
                    sourceItem: 'FLOW-1',
                    asker: { kind: 'role' as const, roleId: 'worker' },
                    question: (event.output as { question: string }).question,
                  }),
                }),
              ],
            },
            {
              target: 'done',
              actions: [
                {
                  type: 'playbook.acceptedOutcome',
                  params: {
                    source: 'work',
                    target: 'done',
                    acceptedOutcome: 'committed',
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
        tags: ['playbook.parked'],
        meta: metadata('awaitBossReply', 'Waiting for Boss'),
        on: {
          BOSS_REPLY: {
            target: 'work',
            actions: assign({
              bossReply: ({ event }) => (event as unknown as { answer: string }).answer,
            }),
          },
        },
      },
      failed: {
        tags: ['playbook.parked'],
        meta: metadata('failed', 'The step needs recovery'),
        on: { START: 'work' },
      },
      done: { type: 'final', meta: metadata('done', 'Finished') },
    },
  },
  { actions: { 'playbook.acceptedOutcome': () => undefined } },
);

const machine = continuationMachine();

const runtimeWith = (flow: typeof machine = machine) =>
  createXStatePlaybookRuntime(flow, {
    label: 'continuation-flow',
    compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'text' },
    resumableStateIds: new Set(['work']),
    roleStates: { work: { role: 'worker', label: 'Make the step commit' } },
    outcomeAuthority: {
      governedPlayerStates: {
        work: {
          committed: { fields: {} },
          needsBossReply: { fields: { question: 'presentation' } },
        },
      },
    },
  });

const createRuntime = runtimeWith();

type PlayerScript = (
  prompt: string,
  options: PlayerCallOptions,
) => Promise<PlayerResult> | PlayerResult;
type JudgeScript = (prompt: string) => string;

interface Harness {
  runtime: ReturnType<typeof createRuntime>;
  /** The progress journal: each recorded step with its position. */
  readonly steps: Array<{ step: PlaybookStepRecord; position?: PlaybookRuntimeSnapshot }>;
  /** Called as each step is saved; a throw rejects that save. */
  onStep?: (step: PlaybookStepRecord) => void;
  /** Disposes the runtime and restores a fresh one from `snapshot`, else its own export. */
  restart(snapshot?: PlaybookRuntimeSnapshot): Promise<void>;
  readonly playerCalls: Array<{ prompt: string; options: PlayerCallOptions }>;
  readonly judgePrompts: string[];
  /** Every Boss-input classification prompt, in order. */
  readonly classifierPrompts: string[];
  /** The classifier's reply; a Boss reply to the pending question by default. */
  classify?: (prompt: string) => string;
  readonly statuses: string[];
  readonly traces: PlaybookTraceEvent[];
  turn(
    text: string,
    onAccepted?: () => void,
  ): ReturnType<ReturnType<typeof createRuntime>['handleBossInput']>;
  apply(
    actionId: string,
    extra?: { followUp?: string; automatic?: true },
  ): Promise<unknown>;
  actions(): string[];
  /** The exchanges whose start was saved, in order. */
  starts(): NonNullable<PlaybookStepRecord['exchange']>[];
}

const CLASSIFIER = 'Classify the following Boss message';
const isStart = (step: PlaybookStepRecord): boolean =>
  step.exchange !== undefined && step.result === undefined && step.reply === undefined;

async function withHarness(
  players: PlayerScript[],
  judges: JudgeScript[],
  run: (harness: Harness) => Promise<void>,
  factory: typeof createRuntime = createRuntime,
): Promise<void> {
  const id = randomUUID();
  const ports: PlaybookPorts = {
    recordStep: async (step, position) => {
      harness.onStep?.(step);
      harness.steps.push({
        step: JSON.parse(JSON.stringify(step)),
        ...(position === undefined ? {} : { position: JSON.parse(JSON.stringify(position)) }),
      });
    },
    callPlayer: async (_role, prompt, _signal, options) => {
      harness.playerCalls.push({ prompt, options });
      const next = players.shift();
      if (next === undefined) throw new Error('unexpected player call');
      return next(prompt, options);
    },
    callJudge: async (prompt) => {
      if (prompt.includes(CLASSIFIER)) {
        harness.classifierPrompts.push(prompt);
        return harness.classify?.(prompt) ?? '{"type":"BOSS_REPLY","questionId":"work"}';
      }
      harness.judgePrompts.push(prompt);
      const next = judges.shift();
      if (next === undefined) throw new Error('unexpected judge call');
      return next(prompt);
    },
    callCaptain: async () => {
      throw new Error('unexpected Captain call');
    },
    callPlaybook: async () => {
      throw new Error('unexpected child');
    },
    emitStatus: async (message) => {
      harness.statuses.push(message);
    },
    emitTelemetry: async (event) => {
      if (event.topic === 'playbook.trace') {
        harness.traces.push(event.payload as PlaybookTraceEvent);
      }
    },
  };
  const session: PlaybookSession = {
    sessionId: id,
    rootSessionId: id,
    playbookId: 'continuation-flow',
    depth: 0,
    ports,
  };
  const harness: Harness = {
    runtime: factory({}),
    steps: [],
    playerCalls: [],
    judgePrompts: [],
    classifierPrompts: [],
    statuses: [],
    traces: [],
    turn: (text, onAccepted) =>
      harness.runtime.handleBossInput({
        text,
        signal: new AbortController().signal,
        ...(onAccepted === undefined ? {} : { onAccepted }),
      }),
    apply: (actionId, extra = {}) =>
      harness.runtime.apply!({
        actionId,
        key: randomUUID(),
        signal: new AbortController().signal,
        ...extra,
      }),
    actions: () => harness.runtime.describe!().actions.map((action) => action.id),
    starts: () => harness.steps.filter(({ step }) => isStart(step)).map(({ step }) => step.exchange!),
    restart: async (snapshot) => {
      const saved =
        snapshot ?? JSON.parse(JSON.stringify(harness.runtime.exportSnapshot!()));
      await harness.runtime.dispose();
      harness.runtime = factory({});
      await harness.runtime.restore!(session, saved);
    },
  };
  try {
    await harness.runtime.init(session);
    await run(harness);
  } finally {
    await harness.runtime.dispose();
  }
}

const ROLE_BLOCK = `Role: worker\n${PLAYER_FINISH_INSTRUCTION}`;
const STEP = 'Make the commit: change the file';
const RETRY_LABEL = 'Retry: Make the step commit';
const NEW_CONVERSATION_LABEL =
  "Retry in a new conversation with the step's whole instruction: Make the step commit";
const FOLLOW_UP =
  'Wait for your subagents, verify their work, and report the step\'s result.';
const notYet = (account: string, followUp?: string): JudgeScript => () =>
  JSON.stringify({
    reading: 'not-yet',
    account,
    ...(followUp === undefined ? {} : { followUp }),
  });
const guard = (name: string): JudgeScript => () => JSON.stringify({ guard: name });
const judgeDown: JudgeScript = () => {
  throw new Error('judge transport unavailable');
};
const replies = (finalText: string, resumeToken = 'session-1'): PlayerScript =>
  () => ({ status: 'ok', finalText, resumeToken });
/** A reply that leaves the player no conversation to continue. */
const repliesWithoutSession = (finalText: string): PlayerScript => () => ({ status: 'ok', finalText });
const earlierExchanges = (count: number): string =>
  `This step's call already ran ${count} exchange(s) with you in an earlier session. What the step does may already have been done; look before you repeat any of it.`;
const captain = (text: string): string => `${CAPTAIN_FOLLOW_UP_MARK}\n${text}`;
const terminal = { disposition: 'executed', run: { outcome: 'terminal' } };

function fenced(text: string): string {
  return `\`\`\`\n${text}\n\`\`\``;
}

// playbook-runtime-37: the call a player-call trace pair names.
const callOf = (event: PlaybookTraceEvent): unknown =>
  (event.payload as { call?: unknown }).call;
const playerPairs = (traces: readonly PlaybookTraceEvent[]) => ({
  started: traces.filter(({ type }) => type === 'player.call.started'),
  finished: traces.filter(({ type }) => type === 'player.call.finished'),
});

const SPENT = 'Still not finished after two follow-ups.';
/** Three exchanges that change nothing: the call parks with its allowance spent. */
const parkedPlayers = (): PlayerScript[] =>
  Array.from({ length: 3 }, () => replies('Still thinking.'));
const parkedJudges = (): JudgeScript[] => [
  notYet('Not done.', 'Finish and report.'),
  notYet('Not done.', 'Finish and report.'),
  notYet(SPENT, 'Finish and report.'),
];

describe('a player step call continued across exchanges (call-continuation)', () => {
  it('follows up an unfinished reply on the player session and accepts the outcome of the next (call-continuation-20)', async () => {
    const unfinished =
      'My subagents are still working on the change; I will report once they finish.';
    await withHarness(
      [
        replies('Which file should I change?'),
        replies(unfinished),
        replies('Committed the change after verifying the subagents.', 'session-2'),
      ],
      [
        guard('needsBossReply'),
        notYet('The subagents have not finished and nothing is committed.', FOLLOW_UP),
        guard('committed'),
      ],
      async (h) => {
        expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
        const tracesBefore = h.traces.length;
        expect((await h.turn('file.txt')).outcome).toBe('terminal');
        const turnTraces = h.traces.slice(tracesBefore);

        // Two exchanges of one call: distinct call ids, one state.
        const started = turnTraces.filter(({ type }) => type === 'player.call.started');
        const startedPayload = (event: PlaybookTraceEvent) =>
          event.payload as { stateId?: string; prompt?: string; resume?: string | false };
        expect(started).toHaveLength(2);
        expect(new Set(started.map(({ callId }) => callId)).size).toBe(2);
        expect(started.map((event) => startedPayload(event).stateId)).toEqual(['work', 'work']);

        // The machine enters the step once and makes no transition between
        // the exchanges; the only transition after them leaves the step.
        const transitions = turnTraces.filter(({ type }) => type === 'fsm.transition');
        expect(
          transitions.filter(
            ({ payload }) => (payload as { state: { stateId?: string } }).state.stateId === 'work',
          ),
        ).toHaveLength(1);
        const secondFinish = turnTraces.findIndex(
          (event) => event.type === 'player.call.finished' && event.callId === started[1]!.callId,
        );
        expect(
          turnTraces
            .slice(turnTraces.indexOf(started[0]!), secondFinish)
            .filter(({ type }) => type === 'fsm.transition'),
        ).toEqual([]);

        // The follow-up resumes the player's own session with the role
        // block, the run's Boss exchange, and the follow-up alone.
        const [, first, second] = h.playerCalls;
        expect(first!.options).toEqual({ resume: 'session-1' });
        expect(second!.options).toEqual({ resume: 'session-1' });
        const exchange = '? ⟶\nWhich file should I change?\n\nBoss ⟶\nfile.txt';
        expect(second!.prompt).toBe([ROLE_BLOCK, exchange, captain(FOLLOW_UP)].join('\n\n'));
        for (const { prompt } of h.playerCalls) {
          expect(prompt.startsWith(`${ROLE_BLOCK}\n\n`)).toBe(true);
        }
        expect(startedPayload(started[1]!).prompt).toBe(second!.prompt);
        expect(startedPayload(started[1]!).resume).toBe('session-1');

        // The readings were given the step's instruction as its checkpoint
        // holds it, and count the asking exchange among those they leave out.
        const instruction =
          "The step's instruction, as the player received it:\n\n" +
          fenced([ROLE_BLOCK, exchange, STEP].join('\n\n'));
        const [, firstReading, secondReading] = h.judgePrompts;
        expect(firstReading).toContain(instruction);
        expect(firstReading).toContain(
          "This call's exchanges, in order (2 so far; the output above is the reply to the last):\n1 earlier exchange(s) of this call are left out.",
        );
        expect(firstReading).toContain(`Message 2:\n\n${fenced(first!.prompt)}`);
        expect(firstReading).toContain("The run's exchanges with Boss:\n? ⟶\nWhich file should I change?\nBoss ⟶\nfile.txt");
        expect(firstReading).toContain(`Follow-ups left for this call in this turn: ${PLAYER_CALL_ALLOWANCE}`);
        expect(secondReading).toContain(instruction);
        expect(secondReading).toContain(
          "This call's exchanges, in order (3 so far; the output above is the reply to the last):",
        );
        expect(secondReading).toContain(`Reply 2:\n\n${fenced(unfinished)}`);
        expect(secondReading).toContain(`Message 3:\n\n${fenced(second!.prompt)}`);
        expect(secondReading).not.toContain('Reply 3:');
        expect(secondReading).toContain('Follow-ups left for this call in this turn: 1');
        expect(secondReading).toContain(
          PLAYER_FOLLOW_UP_INSTRUCTION.map((line) => `> ${line}`).join('\n'),
        );
      },
    );
  });

  describe('each row of an exchange that ends (call-continuation-21)', () => {
    it.each([
      {
        row: 'a reading of not yet with no follow-up',
        judges: [notYet('Nothing is committed yet.')],
        players: 1,
        evidence: { reply: 'not-yet', account: 'Nothing is committed yet.' },
      },
      {
        row: 'a reading that no outcome can fit',
        judges: [
          () => '{"reading":"none-can-fit","account":"Only Boss can choose, and no outcome asks him."}',
        ],
        players: 1,
        evidence: { reply: 'none-can-fit', account: 'Only Boss can choose, and no outcome asks him.' },
      },
      {
        row: 'a player that never finishes',
        judges: parkedJudges(),
        players: 3,
        evidence: { reply: 'not-yet', account: SPENT },
      },
    ])('stops $row under no-outcome', async ({ judges, players, evidence }) => {
      await withHarness(
        Array.from({ length: players }, () => replies('Still working on it.')),
        [...judges],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(players);
          expect(h.runtime.describe!().lastError?.cause).toEqual({ code: 'no-outcome', evidence });
          if (players === 3) {
            expect(h.judgePrompts.map((prompt) =>
              /Follow-ups left for this call in this turn: (\d)/.exec(prompt)?.[1],
            )).toEqual(['2', '1', '0']);
            for (const call of h.playerCalls.slice(1)) {
              expect(call.prompt).toBe(`${ROLE_BLOCK}\n\n${captain('Finish and report.')}`);
            }
          }
        },
      );
    });

    // A player that rejected may never have received the step, whatever it
    // rejected with, so its session is given the step again.
    it.each([undefined, null])('gives the step again to the session of a player call rejected with %s, as after an Error', async (reason) => {
      const retried = async (rejection: unknown) => {
        let calls: Harness['playerCalls'] = [];
        let cause: unknown;
        await withHarness(
          [
            replies('Which file should I change?'),
            () => { throw rejection; },
            replies('Changed.'),
          ],
          [guard('needsBossReply'), guard('committed')],
          async (h) => {
            await h.turn('change the file');
            await expect(h.turn('file.txt').then(
              () => 'resolved',
              (error: unknown) => Object.is(error, rejection),
            )).resolves.toBe(true);
            cause = h.runtime.describe!().lastError?.cause;
            expect(await h.apply('retry:START')).toMatchObject(terminal);
            calls = h.playerCalls;
          },
        );
        return { calls, cause };
      };
      const expected = await retried(new Error('Unknown error'));
      expect(expected.calls).toHaveLength(3);
      expect(expected.calls[2]!.options).toMatchObject({ resume: 'session-1' });
      expect(expected.calls[2]!.prompt).toContain(STEP);
      expect(expected.cause).toMatchObject({ code: 'player-failed' });
      const observed = await retried(reason);
      expect(observed.calls).toEqual(expected.calls);
      expect(observed.cause).toEqual(expected.cause);
    });

    it.each([
      ['refused', new Error('refused')],
      ['Unknown error', undefined],
      ['Unknown error', null],
    ])('names a rejected corrective judge call as the failure (%s, %s)', async (message, reason) => {
      await withHarness(
        [replies('Checked.')],
        [() => 'no JSON', () => { throw reason; }],
        async (h) => {
          expect((await h.turn('a task')).outcome).toBe('failed');
          expect(h.judgePrompts).toHaveLength(2);
          expect(h.runtime.describe!().lastError).toMatchObject({
            message,
            cause: {
              code: 'judge-failed',
              evidence: {
                reason: 'corrective judge failed',
                error: { name: 'Error', message },
              },
            },
          });
        },
      );
    });

    it('stops after a second empty reply with one fixed request between', async () => {
      await withHarness([replies('  '), replies('  ')], [], async (h) => {
        expect((await h.turn('change the file')).outcome).toBe('failed');
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.prompt).toBe(
          `${ROLE_BLOCK}\n\n${captain(PLAYER_GO_ON_REQUEST)}`,
        );
        expect(h.judgePrompts).toEqual([]);
        expect(h.runtime.describe!().lastError?.cause).toEqual({
          code: 'no-outcome',
          evidence: { reply: 'empty' },
        });
      });
    });

    // playbook-runtime-23: `aborted` and `error` each route the FSM to the
    // failure state through `onError`, the call still open, with no repeated
    // `callPlayer` call.
    it.each([
      ['aborted', { status: 'aborted' as const }, 'aborted'],
      ['error', { status: 'error' as const, error: 'player crashed' }, 'player-failed'],
    ])('leaves the call open in the failure state after status=%s, with no repeated player call (playbook-runtime-23)', async (_label, first, code) => {
      await withHarness(
        [() => first, replies('Committed the change.')],
        [guard('committed')],
        async (h) => {
          const result = await h.turn('change the file');
          expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
          expect(h.playerCalls).toHaveLength(1);
          expect(h.judgePrompts).toEqual([]);
          expect(h.runtime.describe!().lastError?.cause).toMatchObject({ code });
          // Reached through the invocation's error path.
          const transition = h.traces.filter(({ type }) => type === 'fsm.transition').at(-1)!;
          expect((transition.payload as { state: { stateId?: string } }).state.stateId).toBe('failed');
          expect((transition.payload as { event?: { type?: string } }).event?.type).toMatch(/^xstate\.error\.actor/);
          // The call is still open: kept on the checkpoint and continued by its retry.
          const { operationId } = h.starts()[0]!;
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toEqual({ operationId, exchanges: 1 });
          expect(h.actions()).toEqual(['retry:START']);
          expect(await h.apply('retry:START')).toMatchObject(terminal);
          expect(h.playerCalls).toHaveLength(2);
          expect(h.starts().at(-1)).toEqual({ operationId, ordinal: 2, allowance: false });
        },
      );
    });

    it.each([false, true])("continues the call that asked with Boss's answer, under its identity at its next place, every trace pair naming it (call-continuation-16; playbook-runtime-37; restored: %s)", async (restored) => {
      await withHarness(
        [
          replies('Which file should I change?'),
          replies('Still working; subagents running.'),
          replies('Committed.'),
        ],
        [guard('needsBossReply'), notYet('Not finished.', FOLLOW_UP), guard('committed')],
        async (h) => {
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          if (restored) await h.restart();
          expect((await h.turn('file.txt')).outcome).toBe('terminal');
          const { operationId } = h.starts()[0]!;
          expect(h.starts()).toEqual([
            { operationId, ordinal: 1, allowance: false },
            { operationId, ordinal: 2, allowance: false },
            { operationId, ordinal: 3, allowance: true },
          ]);
          const { started, finished } = playerPairs(h.traces);
          expect([...started, ...finished].map(callOf)).toEqual(Array(6).fill(operationId));
          expect(new Set(started.map(({ callId }) => callId)).size).toBe(3);
        },
      );
    });

    it('corrects a structurally invalid reading once through the existing correction path', async () => {
      await withHarness(
        [replies('Still working.')],
        [
          () => '{"reading":"not-yet","account":"   "}',
          () => '{"reading":"none-can-fit","account":"No declared outcome fits the reply."}',
        ],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.judgePrompts).toHaveLength(2);
          expect(h.judgePrompts[1]).toContain('Your first reply was structurally invalid:');
          expect(h.judgePrompts[1]).toContain('reading must contain a nonblank account');
          expect(h.runtime.describe!().lastError?.cause).toEqual({
            code: 'no-outcome',
            evidence: { reply: 'none-can-fit', account: 'No declared outcome fits the reply.' },
          });
        },
      );
    });
  });

  describe('a question the machine refuses (playbook-runtime-77)', () => {
    const question = 'Should I publish the change?';
    const expectNoQuestion = (h: Harness): void => {
      const snapshot = h.runtime.exportSnapshot!()!;
      expect(snapshot.pendingBossQuestions).toEqual([]);
      expect((snapshot.machine as { context: { pendingBossQuestion?: unknown } }).context.pendingBossQuestion)
        .toBeUndefined();
      expect(h.runtime.describe!().pendingQuestions).toEqual([]);
      expect(h.traces.filter(({ type }) => type === 'outcome.accepted')).toEqual([]);
      expect(h.statuses.some((status) => status.includes(question))).toBe(false);
    };

    it.each([
      { corrected: 'the same question', judge: guard('needsBossReply'), code: 'judge-failed' },
      { corrected: 'not yet', judge: notYet('The state is unverified.'), code: 'no-outcome' },
      {
        corrected: 'none can fit',
        judge: () => '{"reading":"none-can-fit","account":"The state is unverified."}',
        code: 'no-outcome',
      },
    ])('publishes no question where the one correction reads $corrected, also after a restart', async ({ judge, code }) => {
      await withHarness(
        [replies(question)],
        [guard('needsBossReply'), judge],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.judgePrompts).toHaveLength(2);
          expect(h.judgePrompts[1]).toContain(h.judgePrompts[0]);
          expect(h.judgePrompts[1]).toContain('Your first reply was structurally invalid:');
          expect(h.judgePrompts[1]).toContain('needsBossReply');
          for (const restored of [false, true]) {
            if (restored) await h.restart();
            expectNoQuestion(h);
            expect(h.runtime.describe!().lastError?.cause).toMatchObject({ code });
          }
          expect(h.playerCalls).toHaveLength(1);
          expect(h.judgePrompts).toHaveLength(2);
        },
        runtimeWith(continuationMachine(() => false)),
      );
    });

    it("checks a continued invocation against its current context, holding Boss's answer", async () => {
      const account = 'Boss has already answered; no declared outcome fits this repeated question.';
      await withHarness(
        [replies(question), replies(question)],
        [guard('needsBossReply'), guard('needsBossReply'), () => JSON.stringify({ reading: 'none-can-fit', account })],
        async (h) => {
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          await h.restart();
          expect((await h.turn('Yes, publish it.')).outcome).toBe('failed');
          expect(h.runtime.describe!().pendingQuestions).toEqual([]);
          expect(h.runtime.describe!().lastError?.cause).toEqual({
            code: 'no-outcome', evidence: { reply: 'none-can-fit', account },
          });
          expect(h.playerCalls[1]!.prompt).toContain('Boss ⟶\nYes, publish it.');
          expect(h.traces.filter(({ type }) => type === 'outcome.accepted')).toHaveLength(1);
        },
        runtimeWith(continuationMachine(({ bossReply }) => bossReply === undefined)),
      );
    });
  });

  describe("the reading's evidence (call-continuation-8, -9, -25)", () => {
    it('asks for an actionable account that attributes external delivery reports separately from verified facts', async () => {
      const reply = 'I opened PR #138 from delivery, carrying commit abcdef1; the checks are pending.';
      await withHarness(
        [replies(reply)],
        [notYet('The player reports PR #138; a host read is needed before proceeding.')],
        async (h) => {
          expect((await h.turn('deliver the change')).outcome).toBe('failed');
          const [prompt] = h.judgePrompts;
          expect(prompt).toContain('For either reading, explain in the account what was done, what remains uncertain and what verification or input would allow progress.');
          expect(prompt).toContain('Distinguish verified facts from what the player reports about external work. Attribute reported identifiers and state to the player where given.');
          expect(prompt).toContain(fenced(reply));
        },
      );
    });

    it('keeps the latest exchanges within 24,000 characters and says how many it leaves out', async () => {
      const long = (marker: string) => replies(`${marker} ${'x'.repeat(13_000)}`);
      await withHarness(
        [long('first'), long('second'), long('third')],
        [
          notYet('Unfinished.', 'Go on.'),
          notYet('Unfinished.', 'Go on.'),
          notYet('Unfinished.'),
        ],
        async (h) => {
          await h.turn('change the file');
          const third = h.judgePrompts[2]!;
          expect(third).toContain(
            "This call's exchanges, in order (3 so far; the output above is the reply to the last):\n1 earlier exchange(s) of this call are left out.",
          );
          expect(third).not.toContain('Reply 1:');
          expect(third).toContain('Message 2:');
          expect(third).toContain('Reply 2:\n\n```\nsecond ');
          expect(third).toContain('Message 3:');
          // The step's instruction is kept whatever the bound drops.
          expect(third).toContain("The step's instruction, as the player received it:");
          const second = h.judgePrompts[1]!;
          expect(second).not.toContain('left out');
          expect(second).toContain('Reply 1:\n\n```\nfirst ');
        },
      );
    });

    it('gives the reading the work left running only where the result reported it', async () => {
      await withHarness(
        [
          () => ({
            status: 'ok',
            finalText: 'The suite is still running in a subagent.',
            resumeToken: 'session-1',
            backgroundTasks: [
              { kind: 'subagent', description: 'Run the suite', subagentType: 'general-purpose' },
              { kind: 'shell', description: 'npm test' },
            ],
          }),
          replies('Still waiting.'),
        ],
        [notYet('The suite has not finished.', 'Wait for the suite.'), notYet('Still unfinished.')],
        async (h) => {
          await h.turn('change the file');
          const heading = "Work the player's runtime reported that its turn left running:";
          expect(h.judgePrompts[0]).toContain(
            `${heading}\n- subagent: Run the suite (general-purpose)\n- shell: npm test`,
          );
          expect(h.judgePrompts[1]).not.toContain(heading);
        },
      );
    });

    it('writes follow-ups under the instruction call-continuation-9 states', () => {
      const spec = readFileSync(
        fileURLToPath(new URL('../specs/packages/call-continuation.md', import.meta.url)),
        'utf8',
      );
      const item = spec.split('### call-continuation-9\n')[1]!.split('\n### ')[0]!;
      const quoted = item
        .split('\n')
        .filter((line) => line.startsWith('> '))
        .map((line) => line.slice(2));
      expect(quoted).toHaveLength(6);
      expect([...PLAYER_FOLLOW_UP_INSTRUCTION]).toEqual(quoted);
    });
  });

  describe('a call parked open and continued (call-continuation-12 to -16)', () => {
    it('journals each exchange before it starts with the allowance it spends, at most two by the Captain in a turn, and parks the call open (call-continuation-12, -14, -16)', async () => {
      const order: string[] = [];
      await withHarness(
        parkedPlayers().map((player): PlayerScript => (...args) => {
          order.push('player');
          return player(...args);
        }),
        parkedJudges(),
        async (h) => {
          h.onStep = (step) => {
            order.push(isStart(step) ? 'start' : step.result === undefined ? 'reply' : 'result');
          };
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(order).toEqual(Array.from({ length: 3 }, () => ['start', 'player', 'reply', 'result']).flat());
          const { operationId } = h.starts()[0]!;
          expect(h.starts()).toEqual([
            { operationId, ordinal: 1, allowance: false },
            { operationId, ordinal: 2, allowance: true },
            { operationId, ordinal: 3, allowance: true },
          ]);
          // Each start carries the one position saved for its exchange, the
          // call counted on its checkpoint; no other write carries one.
          expect(h.steps.map(({ step, position }) => [isStart(step), position?.recoveryCheckpoint?.call?.exchanges])).toEqual(
            [1, 2, 3].flatMap((exchanges) => [[true, exchanges], [false, undefined], [false, undefined]]),
          );
          expect(h.steps.flatMap(({ step }) => (step.result === undefined ? [] : [step.result]))).toEqual([
            { exchange: 'not-yet', account: 'Not done.' },
            { exchange: 'not-yet', account: 'Not done.' },
            { exchange: 'not-yet', account: SPENT },
          ]);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toEqual({ operationId, exchanges: 3 });
          expect(h.actions()).toEqual(['retry:START']);
          // An automatic continuation is refused once the allowance is spent.
          expect(await h.apply('retry:START', { automatic: true })).toMatchObject({ disposition: 'rejected' });
          expect(h.playerCalls).toHaveLength(3);
        },
      );
    });

    it.each([false, true])('continues a parked call as its next exchange on the same session, the reading told how many exchanges it leaves out (call-continuation-15, -16, -8; restored: %s)', async (restored) => {
      await withHarness(
        [...parkedPlayers(), replies('Committed the edits.')],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          await h.turn('change the file');
          if (restored) await h.restart();
          expect(h.runtime.describe!().actions).toEqual([
            { id: 'retry:START', label: RETRY_LABEL },
          ]);
          expect(await h.apply('retry:START')).toMatchObject(terminal);
          expect(h.playerCalls).toHaveLength(4);
          // The same session, without the step's prompt again, the kept
          // account as the Captain's follow-up.
          expect(h.playerCalls[3]).toEqual({
            prompt: `${ROLE_BLOCK}\n\n${captain(SPENT)}`,
            options: { resume: 'session-1' },
          });
          // Boss's selection opens a turn: its exchange spends no allowance.
          expect(h.starts().at(-1)).toEqual({
            operationId: h.starts()[0]!.operationId,
            ordinal: 4,
            allowance: false,
          });
          const reading = h.judgePrompts.at(-1)!;
          expect(reading).toContain(STEP);
          expect(reading).toContain("This call's exchanges, in order (4 so far;");
          expect(reading).toContain('3 earlier exchange(s) of this call are left out.');
          expect(reading).toContain(`The account this call kept when it last stopped:\n\n${fenced(SPENT)}`);
        },
      );
    });

    it('carries a selected follow-up and refuses a blank one', async () => {
      await withHarness(
        [...parkedPlayers(), replies('Committed the edits.')],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          await h.turn('change the file');
          for (const followUp of ['', '   ']) {
            expect(await h.apply('retry:START', { followUp })).toMatchObject({ disposition: 'rejected' });
          }
          expect(h.playerCalls).toHaveLength(3);
          expect(await h.apply('retry:START', { followUp: 'Commit the partial edits now.' }))
            .toMatchObject({ disposition: 'executed' });
          expect(h.playerCalls[3]!.prompt).toBe(`${ROLE_BLOCK}\n\n${captain('Commit the partial edits now.')}`);
        },
      );
    });

    it("stops a call whose player holds no conversation, and tells the new session Boss's selection begins the step, how many exchanges ran and the follow-up", async () => {
      await withHarness(
        [repliesWithoutSession('Edited; still verifying.'), repliesWithoutSession('Committed the edit.')],
        [notYet('The edit is not committed.', 'Commit the edit and report.'), guard('committed')],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(1);
          expect(h.runtime.describe!()).toMatchObject({
            lastError: { cause: { code: 'no-outcome', evidence: { reply: 'not-yet' } } },
            actions: [{ id: 'retry:START', label: NEW_CONVERSATION_LABEL }],
          });
          expect(await h.apply('retry:START', { automatic: true })).toMatchObject({ disposition: 'rejected' });
          expect(h.playerCalls).toHaveLength(1);
          expect(await h.apply('retry:START', { followUp: 'Commit the edit and report.' })).toMatchObject(terminal);
          const [first, second] = h.playerCalls;
          expect(first!.options).toEqual({ resume: false });
          expect(second!.options).toEqual({ resume: false, continuedCall: true });
          expect(second!.prompt).toBe(
            [first!.prompt, earlierExchanges(1), captain('Commit the edit and report.')].join('\n\n'),
          );
        },
      );
    });

    it("lets automatic recovery continue a call whose reply was saved, in its conversation and within its allowance, opening a turn on Boss's selection (call-continuation-12, -13)", async () => {
      await withHarness(
        [...parkedPlayers(), replies('Still working.')],
        [judgeDown, judgeDown, judgeDown, judgeDown],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          for (let exchange = 2; exchange <= 3; exchange += 1) {
            expect(await h.apply('retry:START', { automatic: true }))
              .toMatchObject({ disposition: 'failed', run: { outcome: 'failed' } });
          }
          expect(h.playerCalls.slice(1).map(({ options }) => options.resume)).toEqual(['session-1', 'session-1']);
          // Each automatic continuation's exchange spent the allowance.
          expect(h.starts().map(({ ordinal, allowance }) => [ordinal, allowance]))
            .toEqual([[1, false], [2, true], [3, true]]);
          expect(await h.apply('retry:START', { automatic: true })).toMatchObject({ disposition: 'rejected' });
          expect(h.playerCalls).toHaveLength(3);
          // Boss's own selection opens a turn and continues the call.
          expect(await h.apply('retry:START')).toMatchObject({ disposition: 'failed' });
          expect(h.playerCalls).toHaveLength(4);
          expect(h.playerCalls[3]!.prompt).toBe(`${ROLE_BLOCK}\n\n${captain(PLAYER_GO_ON_REQUEST)}`);
          expect(h.starts().at(-1)).toMatchObject({ ordinal: 4, allowance: false });
        },
      );
    });

    it.each([true, false])("refuses automatic recovery after an exchange that saved no reply and takes Boss's selection (recovery-33; conversation held: %s)", async (held) => {
      await withHarness(
        [
          () => ({
            status: 'error',
            error: 'The player process exited.',
            ...(held ? { resumeToken: 'session-1' } : {}),
          }),
          replies('Committed the step.'),
        ],
        [guard('committed')],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.runtime.describe!().actions).toEqual([
            { id: 'retry:START', label: held ? RETRY_LABEL : NEW_CONVERSATION_LABEL },
          ]);
          expect(await h.apply('retry:START', { automatic: true })).toMatchObject({ disposition: 'rejected' });
          expect(h.playerCalls).toHaveLength(1);
          expect(await h.apply('retry:START')).toMatchObject(terminal);
          expect(h.playerCalls).toHaveLength(2);
          expect(h.playerCalls[1]!.options).toEqual(
            held ? { resume: 'session-1' } : { resume: false, continuedCall: true },
          );
          expect(h.playerCalls[1]!.prompt).toContain(STEP);
        },
      );
    });

    it("refuses automatic recovery for a call no outcome can fit and accepts Boss's selection (call-continuation-13)", async () => {
      const account = 'No declared outcome fits this step.';
      await withHarness(
        [replies('I cannot tell which outcome this is.'), replies('Committed the step.')],
        [() => JSON.stringify({ reading: 'none-can-fit', account }), guard('committed')],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.actions()).toEqual(['retry:START']);
          expect(await h.apply('retry:START', { automatic: true })).toMatchObject({ disposition: 'rejected' });
          expect(h.playerCalls).toHaveLength(1);
          expect(await h.apply('retry:START')).toMatchObject(terminal);
          expect(h.playerCalls[1]!.prompt).toBe(`${ROLE_BLOCK}\n\n${captain(account)}`);
        },
      );
    });

    // call-continuation-10: a player that keeps its session across the steps
    // of a run holds a token from an earlier call when this call starts, so
    // an exchange that returned no reply leaves nothing to show that session
    // received the step's prompt.
    describe('after an exchange that returned no reply (call-continuation-10)', () => {
      const asks = replies('Should the file keep its name?');
      /** The step's whole prompt, as a session that may not hold it is told. */
      const whole = [ROLE_BLOCK, '? ⟶\nShould the file keep its name?', 'Boss ⟶\nKeep it.', STEP].join('\n\n');
      const lost = [
        ['errored', { status: 'error' as const, error: 'The adapter failed before the provider answered.' }],
        ['aborted', { status: 'aborted' as const }],
      ] as const;
      /** The exchange Boss's answer starts, the call's second, returns no reply. */
      const parkWithoutReply = async (h: Harness): Promise<string> => {
        expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
        expect((await h.turn('Keep it.')).outcome).toBe('failed');
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.options).toEqual({ resume: 'session-1' });
        return h.starts()[0]!.operationId;
      };

      it.each(lost.flatMap(([label, result]) => [false, true].map((restored) => ({ label, result, restored }))))(
        "gives the step's prompt again on the resumed session where the exchange $label (restored: $restored)",
        async ({ result, restored }) => {
          await withHarness(
            [asks, () => result, replies('Committed the step.')],
            [guard('needsBossReply'), guard('committed')],
            async (h) => {
              const operationId = await parkWithoutReply(h);
              if (restored) await h.restart();
              expect(h.actions()).toEqual(['retry:START']);
              expect(await h.apply('retry:START')).toMatchObject(terminal);
              expect(h.starts().at(-1)).toEqual({ operationId, ordinal: 3, allowance: false });
              const continued = h.playerCalls[2]!;
              expect(continued.options).toEqual({ resume: 'session-1' });
              expect(continued.prompt).toBe(
                [whole, earlierExchanges(2), captain(PLAYER_GO_ON_REQUEST)].join('\n\n'),
              );
              // The trace records the prompt sent.
              expect(playerPairs(h.traces).started.at(-1)!.payload).toMatchObject({ prompt: continued.prompt });
            },
          );
        },
      );

      it("gives the step's prompt before Boss's words routed to such a call (call-continuation-11)", async () => {
        const WORDS = 'Commit the change as it is.';
        await withHarness(
          [asks, () => lost[0][1], replies('Committed the step.')],
          [guard('needsBossReply'), guard('committed')],
          async (h) => {
            await parkWithoutReply(h);
            h.classify = () => '{"type":"CONTINUE_CALL"}';
            expect((await h.turn(WORDS)).outcome).toBe('terminal');
            expect(h.playerCalls[2]).toEqual({
              prompt: [whole, earlierExchanges(2), `Boss ⟶\n${WORDS}`].join('\n\n'),
              options: { resume: 'session-1' },
            });
          },
        );
      });

      it("gives no second copy of the step's prompt after an exchange whose reply was empty", async () => {
        await withHarness(
          [replies(' '), replies(' '), replies('Committed the step.')],
          [guard('committed')],
          async (h) => {
            expect((await h.turn('change the file')).outcome).toBe('failed');
            expect(await h.apply('retry:START')).toMatchObject(terminal);
            expect(h.playerCalls.at(-1)).toEqual({
              prompt: `${ROLE_BLOCK}\n\n${captain(PLAYER_GO_ON_REQUEST)}`,
              options: { resume: 'session-1' },
            });
          },
        );
      });
    });

    it('validates the call on the checkpoint, and enters the step afresh where it names none (call-continuation-16)', async () => {
      await withHarness(
        [...parkedPlayers(), replies('Committed the edits.')],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          await h.turn('change the file');
          const { operationId } = h.starts()[0]!;
          const snapshot = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
          for (const call of [
            { operationId, exchanges: 0 },
            { operationId, exchanges: -1 },
            { operationId, exchanges: 1.5 },
            { operationId: 'not-a-uuid', exchanges: 1 },
            { operationId },
            { operationId, exchanges: 1, extra: true },
          ]) {
            const invalid = structuredClone(snapshot);
            invalid.recoveryCheckpoint.call = call;
            await expect(h.restart(invalid)).rejects.toThrow(/call/);
          }
          const uncalled = structuredClone(snapshot);
          delete uncalled.recoveryCheckpoint.call;
          delete uncalled.recoveryCheckpoint.reply;
          await h.restart(uncalled);
          // recovery-33: a step that started no exchange goes on without Boss.
          expect(await h.apply('retry:START', { automatic: true })).toMatchObject(terminal);
          expect(h.playerCalls[3]!.prompt).toBe(`${ROLE_BLOCK}\n\n${STEP}`);
          const fresh = h.starts().at(-1)!;
          expect(fresh.operationId).not.toBe(operationId);
          expect(fresh).toMatchObject({ ordinal: 1, allowance: false });
        },
      );
    });

    it('calls no player for a follow-up whose start was not saved, and counts its exchange', async () => {
      await withHarness(
        [replies('Still thinking.'), replies('Committed the step.')],
        [notYet('Not done.', FOLLOW_UP), guard('committed')],
        async (h) => {
          h.onStep = (step) => {
            if (isStart(step) && step.exchange!.ordinal === 2) throw new Error('The store is full.');
          };
          await expect(h.turn('change the file')).rejects.toThrow('The store is full.');
          expect(h.playerCalls).toHaveLength(1);
          await h.restart();
          const { operationId } = h.starts()[0]!;
          expect(h.actions()).toEqual(['retry:START']);
          expect(await h.apply('retry:START')).toMatchObject(terminal);
          expect(h.starts().at(-1)).toEqual({ operationId, ordinal: 3, allowance: false });
          expect(h.playerCalls).toHaveLength(2);
        },
      );
    });
  });

  describe("Boss's own words routed to a call parked open (call-continuation-11)", () => {
    const WORDS = 'Commit the partial edits as they are.';
    const CONTINUE = '{"type":"CONTINUE_CALL"}';

    it.each([false, true])("delivers Boss's words unchanged as the next exchange of the call, on its session (restored: %s)", async (restored) => {
      await withHarness(
        [...parkedPlayers(), replies('Committed the edits.')],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          if (restored) await h.restart();
          h.classify = () => CONTINUE;
          const from = h.traces.length;
          expect((await h.turn(WORDS)).outcome).toBe('terminal');
          // The classifier names the call and offers its continuation beside
          // a fresh directive.
          const classifier = h.classifierPrompts.at(-1)!;
          expect(classifier).toContain('Current state: failed');
          expect(classifier).toContain('Call parked open: Make the step commit');
          expect(classifier).toContain('- { "type": "CONTINUE_CALL" }');
          expect(classifier).toContain('"type": "START"');
          expect(classifier).not.toContain('BOSS_REPLY');
          expect(classifier).not.toContain('Pending');
          expect(h.playerCalls).toHaveLength(4);
          expect(h.playerCalls[3]).toEqual({
            prompt: `${ROLE_BLOCK}\n\nBoss ⟶\n${WORDS}`,
            options: { resume: 'session-1' },
          });
          expect(h.starts().at(-1)).toEqual({
            operationId: h.starts()[0]!.operationId,
            ordinal: 4,
            allowance: false,
          });
          // One player call in the turn, an ordinary Boss turn.
          const types = h.traces.slice(from).map(({ type }) => type);
          expect(types[0]).toBe('boss.input.received');
          expect(types.at(-1)).toBe('boss.input.settled');
          expect(types.filter((type) => type === 'player.call.started')).toHaveLength(1);
          expect(types.indexOf('player.call.started')).toBeLessThan(types.indexOf('outcome.accepted'));
          expect(types.some((type) => type.startsWith('apply.'))).toBe(false);
          // The reading heard Boss's words to the call.
          expect(h.judgePrompts.at(-1)).toContain(`Boss ⟶\n${WORDS}`);
        },
      );
    });

    it("delivers Boss's words on a new session after the step's prompt and the exchanges already run (call-continuation-15)", async () => {
      await withHarness(
        [repliesWithoutSession('Still working.'), replies('Committed the edits.')],
        [notYet('Not done.', 'Finish and report.'), guard('committed')],
        async (h) => {
          await h.turn('change the file');
          h.classify = () => CONTINUE;
          expect((await h.turn(WORDS)).outcome).toBe('terminal');
          expect(h.playerCalls).toHaveLength(2);
          expect(h.playerCalls[1]).toEqual({
            prompt: [h.playerCalls[0]!.prompt, earlierExchanges(1), `Boss ⟶\n${WORDS}`].join('\n\n'),
            options: { resume: false, continuedCall: true },
          });
        },
      );
    });

    it('accepts no words whose exchange was not saved, and takes them at the next place once it can be (playbook-runtime-34)', async () => {
      await withHarness(
        [...parkedPlayers(), replies('Committed the edits.')],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          await h.turn('change the file');
          h.classify = () => CONTINUE;
          let accepted = 0;
          h.onStep = (step) => {
            if (isStart(step)) throw new Error('The store is full.');
          };
          await expect(h.turn(WORDS, () => { accepted += 1; })).rejects.toThrow('The store is full.');
          expect(accepted).toBe(0);
          expect(h.playerCalls).toHaveLength(3);
          expect(h.runtime.exportSnapshot!()!.bossExchanges).toBeUndefined();
          h.onStep = undefined;
          expect((await h.turn(WORDS, () => { accepted += 1; })).outcome).toBe('terminal');
          expect(accepted).toBe(1);
          expect(h.playerCalls).toHaveLength(4);
          expect(h.starts().at(-1)).toMatchObject({ ordinal: 5, allowance: false });
        },
      );
    });

    it.each([false, true])('keeps an accepted answer whose exchange was not saved, for the retry to give the player (playbook-runtime-34; restored: %s)', async (restored) => {
      await withHarness(
        [replies('Which file should I change?'), replies('Committed the change.')],
        [guard('needsBossReply'), guard('committed')],
        async (h) => {
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          let accepted = 0;
          h.onStep = (step) => {
            if (isStart(step)) throw new Error('The store is full.');
          };
          await expect(h.turn('file.txt', () => { accepted += 1; })).rejects.toThrow('The store is full.');
          expect(accepted).toBe(1);
          expect(h.playerCalls).toHaveLength(1);
          h.onStep = undefined;
          if (restored) await h.restart();
          expect(h.runtime.exportSnapshot!()!.bossExchanges)
            .toEqual([{ question: 'Which file should I change?', reply: 'file.txt' }]);
          expect(h.actions()).toEqual(['retry:START']);
          expect(await h.apply('retry:START')).toMatchObject(terminal);
          expect(h.playerCalls).toHaveLength(2);
          expect(h.playerCalls[1]!.prompt).toContain('Boss ⟶\nfile.txt');
          expect(h.starts().at(-1)).toEqual({ operationId: h.starts()[0]!.operationId, ordinal: 3, allowance: false });
        },
      );
    });

    it('gives the player the words again on a retry from the position saved with their exchange (playbook-runtime-104)', async () => {
      await withHarness(
        [...parkedPlayers(), () => { throw new Error('The process ended.'); }, replies('Committed the edits.')],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          await h.turn('change the file');
          h.classify = () => CONTINUE;
          await expect(h.turn(WORDS)).rejects.toThrow('The process ended.');
          const { position } = h.steps.findLast(({ step }) => isStart(step))!;
          expect(position!.bossExchanges).toEqual([{ reply: WORDS }]);
          await h.restart(position);
          expect(await h.apply('retry:START')).toMatchObject(terminal);
          expect(h.playerCalls).toHaveLength(5);
          expect(h.playerCalls[4]!.prompt).toContain(`Boss ⟶\n${WORDS}`);
        },
      );
    });

    it('starts the step afresh where the judge selects a fresh directive past the parked call, ending that call (call-continuation-16; playbook-runtime-37)', async () => {
      await withHarness(
        [...parkedPlayers(), replies('Committed the step.')],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          await h.turn('change the file');
          h.classify = () => '{"type":"START"}';
          expect((await h.turn('Do something else instead.')).outcome).toBe('terminal');
          // The fixture's failure-state entry re-enters the step: a fresh
          // call, prompted by the step, not Boss's words to the parked one.
          expect(h.playerCalls[3]!.prompt).toBe(`${ROLE_BLOCK}\n\n${STEP}`);
          const calls = h.starts().map(({ operationId }) => operationId);
          expect(calls[3]).not.toBe(calls[0]);
          expect(calls.slice(0, 3)).toEqual(Array(3).fill(calls[0]));
          expect(h.starts().at(-1)).toMatchObject({ ordinal: 1, allowance: false });
          const { started, finished } = playerPairs(h.traces);
          expect(started.map(callOf)).toEqual(calls);
          expect(finished.map(callOf)).toEqual(calls);
        },
      );
    });

    it('records the words as an exchange with no question, read by a later call as its reply block alone, across export and restore', async () => {
      await withHarness(
        [...parkedPlayers(), replies('Should the file keep its name?'), replies('Committed the step.')],
        [...parkedJudges(), guard('needsBossReply'), guard('committed')],
        async (h) => {
          await h.turn('change the file');
          h.classify = () => CONTINUE;
          expect((await h.turn(WORDS)).state.stateId).toBe('awaitBossReply');
          const exported = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
          expect(exported.bossExchanges).toEqual([{ reply: WORDS }]);
          // An exchange whose question is blank is refused.
          const invalid = structuredClone(exported);
          invalid.bossExchanges = [{ question: ' ', reply: WORDS }];
          await expect(h.restart(invalid)).rejects.toThrow(/bossExchanges\[0\]\.question/);
          await h.restart(exported);
          expect(h.runtime.exportSnapshot!()!.bossExchanges).toEqual([{ reply: WORDS }]);
          h.classify = undefined;
          expect((await h.turn('Keep it.')).outcome).toBe('terminal');
          const answered = h.playerCalls[4]!.prompt;
          expect(answered.startsWith(`${ROLE_BLOCK}\n\nBoss ⟶\n${WORDS}\n\nBoss ⟶\nKeep it.`)).toBe(true);
          expect(answered).not.toContain(`? ⟶\n${WORDS}`);
        },
      );
    });

    it('advertises the jump beside the retry of a call parked open, and refuses a follow-up on it (playbook-runtime-52)', async () => {
      const config = machine.config as unknown as { states: Record<string, Record<string, unknown>> };
      const jumping = createMachine({
        ...(machine.config as object),
        on: {
          BOSS_INTERRUPT: {
            guard: ({ event }: { event: { targetId?: string } }) => event.targetId === 'work',
            target: '#work',
            reenter: true,
            actions: assign({
              task: ({ event }: { event: { bossIntent?: string } }) => event.bossIntent ?? '',
              pendingBossQuestion: () => undefined,
              bossReply: () => undefined,
            }),
          },
        },
        states: { ...config.states, work: { ...config.states.work, id: 'work' } },
      } as unknown as typeof machine.config, machine.implementations as never) as unknown as typeof machine;
      await withHarness(
        [() => ({ status: 'error', error: 'The player process exited.' }), replies('Committed the step.')],
        [guard('committed')],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.actions()).toEqual(['retry:START', 'jump:work']);
          expect(await h.apply('jump:work', { followUp: 'Start from the top.' })).toEqual({
            disposition: 'rejected',
            reason: "followUp accompanies only the retry that continues a player step's call",
          });
          expect(h.playerCalls).toHaveLength(1);
          expect(await h.apply('jump:work')).toMatchObject(terminal);
          expect(h.playerCalls).toHaveLength(2);
        },
        runtimeWith(jumping),
      );
    });

    it("leaves the call's own follow-ups their full allowance after Boss's exchange", async () => {
      await withHarness(
        [...parkedPlayers(), ...parkedPlayers()],
        [...parkedJudges(), ...parkedJudges()],
        async (h) => {
          await h.turn('change the file');
          h.classify = () => CONTINUE;
          expect((await h.turn(WORDS)).outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(6);
          expect(h.starts().slice(3).map(({ ordinal, allowance }) => [ordinal, allowance])).toEqual([
            [4, false],
            [5, true],
            [6, true],
          ]);
          // Parked open again, its continuation advertised.
          expect(h.actions()).toEqual(['retry:START']);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call?.exchanges).toBe(6);
        },
      );
    });

    it('starts no player where the judge selects no action or replies malformed, the call still parked with its retry', async () => {
      await withHarness(parkedPlayers(), parkedJudges(), async (h) => {
        await h.turn('change the file');
        const before = h.runtime.exportSnapshot!();
        h.classify = () => '{"type":"NO_ACTION"}';
        expect((await h.turn('Thanks, that is useful to know.')).outcome).toBe('no-action');
        h.classify = () => 'not json at all';
        const statuses = h.statuses.length;
        expect((await h.turn(WORDS)).outcome).toBe('no-action');
        expect(h.statuses.slice(statuses)).toEqual(['Classifier reply was not recoverable JSON']);
        h.classify = () => '{"type":"CONTINUE_CALL","note":"x"}';
        expect((await h.turn(WORDS)).outcome).toBe('no-action');
        expect(h.playerCalls).toHaveLength(3);
        expect(h.classifierPrompts).toHaveLength(3);
        expect(h.actions()).toEqual(['retry:START']);
        expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint).toEqual(before!.recoveryCheckpoint);
        expect(h.runtime.exportSnapshot!()!.bossExchanges).toBeUndefined();
      });
    });

    it('classifies text at the failure state reached after an answered question with the call named and no reply contract (playbook-runtime-1, -2, -7)', async () => {
      await withHarness(
        [replies('Should the file keep its name?'), ...parkedPlayers()],
        [guard('needsBossReply'), ...parkedJudges()],
        async (h) => {
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          expect((await h.turn('Keep it.')).outcome).toBe('failed');
          h.classify = () => '{"type":"NO_ACTION"}';
          expect(await h.turn('How is it going?')).toMatchObject({
            outcome: 'no-action',
            state: { stateId: 'failed' },
          });
          const classifier = h.classifierPrompts.at(-1)!;
          expect(classifier).toContain('Current state: failed');
          expect(classifier).toContain('Call parked open: Make the step commit');
          expect(classifier).toContain('- { "type": "CONTINUE_CALL" }');
          expect(classifier).not.toContain('Should the file keep its name?');
          expect(classifier).not.toContain('BOSS_REPLY');
          expect(h.playerCalls).toHaveLength(4);
        },
      );
    });
  });

  it("settles where the answered step's input names no declared role, calling no player", async () => {
    const config = machine.config as unknown as {
      states: { work: { invoke: { input: (args: { context: { bossReply?: string } }) => object } } };
    };
    const ghost = createMachine({
      ...(machine.config as object),
      states: {
        ...config.states,
        work: {
          ...config.states.work,
          invoke: {
            ...config.states.work.invoke,
            input: (args: { context: { bossReply?: string } }) => ({
              ...config.states.work.invoke.input(args),
              ...(args.context.bossReply === undefined ? {} : { role: 'ghost' }),
            }),
          },
        },
      },
    } as unknown as typeof machine.config, machine.implementations as never) as unknown as typeof machine;
    await withHarness([replies('Which file?')], [guard('needsBossReply')], async (h) => {
      await h.turn('change the file');
      await expect(h.turn('file.txt')).rejects.toThrow(
        'continuation-flow player input role must name a declared local role',
      );
      expect(h.playerCalls).toHaveLength(1);
      expect(h.runtime.describe!().state.stateId).toBe('failed');
    }, runtimeWith(ghost));
  });
});

// recovery-1: every nonblank reply is on its step, and on the invocation
// checkpoint, before anything reads it; a judging of it is never saved.
describe('the reply of an exchange saved before it is judged (recovery-1)', () => {
  const REPLY = 'Committed the change.';

  it('judges no reply whose save failed, and judges it later from the checkpoint (recovery-10)', async () => {
    await withHarness([replies(REPLY)], [guard('committed')], async (h) => {
      h.onStep = (step) => {
        if (step.reply !== undefined && step.result === undefined) throw new Error('Reply save failed.');
      };
      await expect(h.turn('change the file')).rejects.toThrow('Reply save failed.');
      expect(h.judgePrompts).toEqual([]);
      expect(h.playerCalls).toHaveLength(1);
      const snapshot = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
      expect(snapshot.recoveryCheckpoint.reply).toBe(REPLY);

      // Only a started exchange returned a reply, and only one no result
      // was accepted from is kept (recovery-2).
      for (const edit of [
        (checkpoint: any) => { checkpoint.reply = 1; },
        (checkpoint: any) => { delete checkpoint.call; },
        (checkpoint: any) => { checkpoint.result = { guard: 'committed' }; },
        (checkpoint: any) => { checkpoint.delivered = true; },
      ]) {
        const invalid = structuredClone(snapshot);
        edit(invalid.recoveryCheckpoint);
        await expect(h.restart(invalid)).rejects.toThrow('recoveryCheckpoint.reply');
      }
      const unsaved = structuredClone(snapshot);
      delete unsaved.recoveryCheckpoint.reply;
      await h.restart(unsaved);
      expect(h.actions()).toEqual(['retry:START']);

      await h.restart(snapshot);
      expect(h.actions()).toEqual(['retry:adjudication', 'retry:START']);
      expect(h.runtime.describe!().recovery?.evidence).toMatchObject({ savedPlayerText: REPLY });
      expect(await h.apply('retry:adjudication')).toMatchObject(terminal);
      expect(h.judgePrompts).toHaveLength(1);
      expect(h.judgePrompts[0]).toContain(REPLY);
      expect(h.judgePrompts[0]).not.toContain('left running');
      expect(h.playerCalls).toHaveLength(1);
    });
  });

  it.each([false, true])('tells the judge of a saved reply what work it left running (recovery-10; restored: %s)', async (restored) => {
    const backgroundTasks = [{ kind: 'shell', description: 'npm test' }];
    await withHarness(
      [() => ({ status: 'ok', finalText: REPLY, resumeToken: 'session-1', backgroundTasks })],
      [judgeDown, guard('committed')],
      async (h) => {
        expect((await h.turn('change the file')).outcome).toBe('failed');
        expect(h.steps.find(({ step }) => step.reply !== undefined)!.step).toMatchObject({ reply: REPLY, backgroundTasks });
        const snapshot = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
        expect(snapshot.recoveryCheckpoint).toMatchObject({ reply: REPLY, backgroundTasks });
        if (restored) {
          for (const edit of [
            (checkpoint: any) => { delete checkpoint.reply; },
            (checkpoint: any) => { checkpoint.backgroundTasks = []; },
          ]) {
            const invalid = structuredClone(snapshot);
            edit(invalid.recoveryCheckpoint);
            await expect(h.restart(invalid)).rejects.toThrow('recoveryCheckpoint.backgroundTasks');
          }
          await h.restart(snapshot);
        }
        expect(await h.apply('retry:adjudication')).toMatchObject(terminal);
        const work = "Work the player's runtime reported that its turn left running:\n- shell: npm test";
        expect(h.judgePrompts).toEqual([expect.stringContaining(work), expect.stringContaining(work)]);
      },
    );
  });

  it('gives the judge of a saved reply the same evidence in the process that saved it and in a restarted one (recovery-10, call-continuation-8)', async () => {
    const prompts: string[] = [];
    for (const restored of [false, true]) {
      await withHarness(
        [replies('Still working on it.'), replies(REPLY)],
        [notYet('Not finished.', FOLLOW_UP), judgeDown, guard('committed')],
        async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          if (restored) await h.restart();
          expect(await h.apply('retry:adjudication')).toMatchObject(terminal);
          prompts.push(h.judgePrompts.at(-1)!);
          expect(prompts.at(-1)).toContain(`The step's instruction, as the player received it:\n\n${fenced(h.playerCalls[0]!.prompt)}`);
          expect(prompts.at(-1)).toContain('1 earlier exchange(s) of this call are left out.');
          expect(prompts.at(-1)).toContain(`Follow-ups left for this call in this turn: ${PLAYER_CALL_ALLOWANCE}`);
          expect(h.playerCalls).toHaveLength(2);
        },
      );
    }
    expect(prompts[0]).toBe(prompts[1]);
  });

  it('keeps no reply of an earlier exchange once the next one starts (recovery-1)', async () => {
    await withHarness(
      [replies('Still working on it.'), () => ({ status: 'error', error: 'model overloaded' })],
      [notYet('Not finished.', FOLLOW_UP)],
      async (h) => {
        expect((await h.turn('check')).outcome).toBe('failed');
        expect(h.playerCalls).toHaveLength(2);
        const checkpoint = h.runtime.exportSnapshot!()!.recoveryCheckpoint!;
        expect(checkpoint.call).toMatchObject({ exchanges: 2 });
        expect(checkpoint).not.toHaveProperty('reply');
        expect(h.runtime.describe!().recovery?.evidence).not.toHaveProperty('savedPlayerText');
        // The step of the exchange that returned it keeps it.
        expect(h.steps.filter(({ step }) => step.reply !== undefined).map(({ step }) => [step.exchange!.ordinal, step.reply]))
          .toEqual([[1, 'Still working on it.'], [1, 'Still working on it.']]);
      },
    );
  });

  it('accepts a question from a saved reply and goes on with the answer (recovery-10)', async () => {
    await withHarness(
      [replies('Which file should I check?'), replies('Checked it.')],
      [judgeDown, guard('needsBossReply'), guard('committed')],
      async (h) => {
        expect((await h.turn('check')).outcome).toBe('failed');
        await h.apply('retry:adjudication');
        const view = h.runtime.describe!();
        expect(view.state.stateId).toBe('awaitBossReply');
        expect(view.pendingQuestions).toMatchObject([{ question: 'Which file should I check?' }]);
        expect(h.actions()).not.toContain('retry:adjudication');
        expect(h.playerCalls).toHaveLength(1);
        expect((await h.turn('file.txt')).outcome).toBe('terminal');
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.options).toMatchObject({ resume: 'session-1' });
      },
    );
  });

  it('gives a recovered judging its one correction, and judges the reply again after each that could not read it (recovery-10)', async () => {
    const unreadable: JudgeScript = () => 'no JSON';
    await withHarness(
      [replies('Checked.')],
      [unreadable, unreadable, unreadable, unreadable, unreadable, guard('committed')],
      async (h) => {
        expect((await h.turn('check')).outcome).toBe('failed');
        expect(h.judgePrompts).toHaveLength(2);
        for (const [disposition, judgings] of [['failed', 4], ['executed', 6]] as const) {
          expect(h.actions()).toContain('retry:adjudication');
          expect(await h.apply('retry:adjudication')).toMatchObject({ disposition });
          expect(h.judgePrompts).toHaveLength(judgings);
          expect(h.judgePrompts.at(-1)).toContain('Your first reply was structurally invalid:');
        }
        expect(h.runtime.describe!().state.stateId).toBe('done');
        expect(h.playerCalls).toHaveLength(1);
      },
    );
  });

  it.each([false, true])('does not offer again a saved reply judged as no outcome yet, and leaves the call to go on (recovery-10; restored: %s)', async (restored) => {
    await withHarness(
      [replies(REPLY), replies('Committed it now.')],
      [judgeDown, notYet('Nothing is committed yet.'), guard('committed')],
      async (h) => {
        expect((await h.turn('change the file')).outcome).toBe('failed');
        expect(h.runtime.describe!().recovery?.continuation).toEqual({ kind: 'runtime', actionId: 'retry:adjudication' });
        expect(await h.apply('retry:adjudication')).toMatchObject({ disposition: 'failed' });
        if (restored) await h.restart();
        expect(h.runtime.describe!().lastError?.cause?.code).toBe('no-outcome');
        expect(h.actions()).toEqual(['retry:START']);
        expect(h.playerCalls).toHaveLength(1);
        expect(await h.apply('retry:START')).toMatchObject(terminal);
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.options).toMatchObject({ resume: 'session-1' });
      },
    );
  });
});
