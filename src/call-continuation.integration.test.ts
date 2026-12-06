// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
import { createWorktreeHostCapabilities } from '../reference/sdlc/code.playbook/host-capabilities.js';
import type {
  PlaybookPorts,
  PlaybookSession,
  PlaybookTraceEvent,
  PlayerCallOptions,
  PlayerResult,
} from './runtime.js';

// call-continuation-20, -21, -8, -9, -25: one writable step's call of its
// player, continued across exchanges on a real Git worktree.

const metadata = (stateId: string, description: string, role?: string) => ({
  playbook: { stateId, description, ...(role ? { role } : {}) },
});

const OUTCOMES = {
  committed: "The step's work is committed.",
  needsBossReply:
    'The player asked Boss a question. Output shall include `question: <verbatim question>`.',
} as const;

const machine = createMachine(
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
              guard: ({ event }) =>
                (event.output as { guard: string }).guard === 'needsBossReply',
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
                    questionId: 'q-1',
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

const createRuntime = createXStatePlaybookRuntime(machine, {
  label: 'continuation-flow',
  compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: { work: { role: 'worker', label: 'Make the step commit' } },
  outcomeAuthority: {
    governedPlayerStates: {
      work: {
        committed: { fields: {}, repositoryDisposition: 'one-descendant-commit' },
        needsBossReply: {
          fields: { question: 'presentation' },
          repositoryDisposition: 'unchanged',
        },
      },
    },
  },
});

type PlayerScript = (
  prompt: string,
  options: PlayerCallOptions,
) => Promise<PlayerResult> | PlayerResult;
type JudgeScript = (prompt: string) => string;

interface Harness {
  readonly cwd: string;
  readonly runtime: ReturnType<typeof createRuntime>;
  readonly hostCapabilities: Awaited<
    ReturnType<typeof createWorktreeHostCapabilities>
  >;
  readonly playerCalls: Array<{ prompt: string; options: PlayerCallOptions }>;
  readonly judgePrompts: string[];
  readonly traces: PlaybookTraceEvent[];
  git(...args: string[]): string;
  turn(text: string): ReturnType<ReturnType<typeof createRuntime>['handleBossInput']>;
}

const CLASSIFIER = 'Classify the following Boss message';

async function withHarness(
  players: PlayerScript[],
  judges: JudgeScript[],
  run: (harness: Harness) => Promise<void>,
): Promise<void> {
  const cwd = await mkdtemp(join(tmpdir(), 'playbook-call-continuation-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  let runtime: ReturnType<typeof createRuntime> | undefined;
  try {
    git('init', '-q');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'user.name', 'Continuation Test');
    git('config', 'user.email', 'test@example.invalid');
    await writeFile(join(cwd, 'file.txt'), 'initial\n');
    git('add', '.');
    git('commit', '-qm', 'initial');
    const hostCapabilities = await createWorktreeHostCapabilities({
      cwd,
      playbookId: 'continuation-flow',
      requiredRoleIds: ['worker'],
    });
    const playerCalls: Harness['playerCalls'] = [];
    const judgePrompts: string[] = [];
    const traces: PlaybookTraceEvent[] = [];
    const ports: PlaybookPorts = {
      callPlayer: async (_role, prompt, _signal, options) => {
        playerCalls.push({ prompt, options });
        const next = players.shift();
        if (next === undefined) throw new Error('unexpected player call');
        return next(prompt, options);
      },
      callJudge: async (prompt) => {
        if (prompt.includes(CLASSIFIER)) {
          return '{"type":"BOSS_REPLY","questionId":"q-1"}';
        }
        judgePrompts.push(prompt);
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
      emitStatus: async () => {},
      emitTelemetry: async (event) => {
        if (event.topic === 'playbook.trace') {
          traces.push(event.payload as PlaybookTraceEvent);
        }
      },
    };
    const id = randomUUID();
    const session: PlaybookSession = {
      sessionId: id,
      rootSessionId: id,
      playbookId: 'continuation-flow',
      depth: 0,
      ports,
    };
    runtime = createRuntime({ configuredOptions: {}, hostCapabilities });
    await runtime.init(session);
    const bound = runtime;
    await run({
      cwd,
      runtime: bound,
      hostCapabilities,
      playerCalls,
      judgePrompts,
      traces,
      git,
      turn: (text) =>
        bound.handleBossInput({ text, signal: new AbortController().signal }),
    });
  } finally {
    await runtime?.dispose();
    await rm(cwd, { recursive: true, force: true });
  }
}

const ROLE_BLOCK = `Role: worker\n${PLAYER_FINISH_INSTRUCTION}`;
const FOLLOW_UP =
  'Wait for your subagents, verify their work, and report the step\'s result.';
const notYet = (account: string, followUp?: string): JudgeScript => () =>
  JSON.stringify({
    reading: 'not-yet',
    account,
    ...(followUp === undefined ? {} : { followUp }),
  });
const guard = (name: string): JudgeScript => () => JSON.stringify({ guard: name });
const commitStep = (git: () => Harness['git'], cwd: () => string, text: string): PlayerScript =>
  async () => {
    await writeFile(join(cwd(), 'file.txt'), 'completed\n');
    git()('add', '.');
    git()('commit', '-qm', 'the step');
    return { status: 'ok', finalText: text, resumeToken: 'session-2' };
  };

function fenced(text: string): string {
  return `\`\`\`\n${text}\n\`\`\``;
}

describe('a player step call continued across exchanges (call-continuation)', () => {
  it('follows up a reply that changed nothing on the player session and accepts the commit on its own receipt (call-continuation-20)', async () => {
    let harness: Harness | undefined;
    const firstReply =
      'My subagents are still working on the change; I will report once they finish.';
    await withHarness(
      [
        () => ({ status: 'ok', finalText: 'Which file should I change?', resumeToken: 'session-1' }),
        () => ({ status: 'ok', finalText: firstReply, resumeToken: 'session-1' }),
        commitStep(() => harness!.git, () => harness!.cwd, 'Committed the change after verifying the subagents.'),
      ],
      [
        guard('needsBossReply'),
        notYet('The subagents have not finished and nothing is committed.', FOLLOW_UP),
        guard('committed'),
      ],
      async (h) => {
        harness = h;
        const asked = await h.turn('change the file');
        expect(asked.state.stateId).toBe('awaitBossReply');
        const ledgerBefore = h.hostCapabilities.effectLedger.snapshot().boundaries.length;
        const tracesBefore = h.traces.length;

        const result = await h.turn('file.txt');
        expect(result.outcome).toBe('terminal');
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
        const firstStart = turnTraces.indexOf(started[0]!);
        const secondStart = turnTraces.indexOf(started[1]!);
        expect(
          turnTraces
            .slice(firstStart, secondStart)
            .filter(({ type }) => type === 'fsm.transition'),
        ).toEqual([]);
        const secondFinish = turnTraces.findIndex(
          (event, index) =>
            index > secondStart &&
            event.type === 'player.call.finished' &&
            event.callId === started[1]!.callId,
        );
        expect(
          turnTraces
            .slice(firstStart, secondFinish)
            .filter(({ type }) => type === 'fsm.transition'),
        ).toEqual([]);

        // The follow-up resumes the player's own session with the role
        // block, the run's Boss exchange, and the follow-up alone.
        const [, first, second] = h.playerCalls;
        expect(first!.options.resume).toBe('session-1');
        expect(second!.options.resume).toBe('session-1');
        expect(second!.prompt).toBe(
          [
            ROLE_BLOCK,
            '? ⟶\nWhich file should I change?',
            'Boss ⟶\nfile.txt',
            `${CAPTAIN_FOLLOW_UP_MARK}\n${FOLLOW_UP}`,
          ].join('\n\n'),
        );
        expect(second!.prompt).not.toContain('Make the commit:');
        for (const { prompt } of h.playerCalls) {
          expect(prompt.startsWith(`${ROLE_BLOCK}\n\n`)).toBe(true);
        }
        expect(startedPayload(started[1]!).prompt).toBe(second!.prompt);
        expect(startedPayload(started[1]!).resume).toBe('session-1');

        // The outcome is accepted on the second exchange's own receipt.
        const boundaries = h.hostCapabilities.effectLedger
          .snapshot()
          .boundaries.slice(ledgerBefore);
        expect(boundaries.map(({ physicalReceipt }) => physicalReceipt?.classification)).toEqual([
          'unchanged',
          'one-descendant-commit',
        ]);
        expect(boundaries[0]!.semanticCandidate).toMatchObject({ reading: 'not-yet' });
        expect(boundaries[1]!.semanticCandidate).toEqual({ guard: 'committed' });
        expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);

        // The readings were given the call's exchanges and the finding.
        const [, firstReading, secondReading] = h.judgePrompts;
        expect(firstReading).toContain(
          "The step's instruction, as the player received it:\n\n" + fenced(first!.prompt),
        );
        expect(firstReading).not.toContain("This call's exchanges");
        expect(firstReading).toContain("The run's exchanges with Boss:\n? ⟶\nWhich file should I change?\nBoss ⟶\nfile.txt");
        expect(firstReading).toContain('- Commits this call made: none\n- Work left uncommitted: no\n- This step may change the repository: yes');
        expect(firstReading).toContain(`Follow-ups left for this call in this turn: ${PLAYER_CALL_ALLOWANCE}`);
        expect(secondReading).toContain(
          "The step's instruction, as the player received it:\n\n" + fenced(first!.prompt),
        );
        expect(secondReading).toContain(
          "This call's exchanges, in order (2 so far; the output above is the reply to the last):",
        );
        expect(secondReading).toContain(`Reply 1:\n\n${fenced(firstReply)}`);
        expect(secondReading).toContain(`Message 2:\n\n${fenced(second!.prompt)}`);
        expect(secondReading).not.toContain('Reply 2:');
        const head = h.git('rev-parse', 'HEAD');
        expect(secondReading).toContain(`- Commits this call made: ${head}\n- Work left uncommitted: not determined`);
        expect(secondReading).toContain('Follow-ups left for this call in this turn: 1');
        expect(secondReading).toContain(
          PLAYER_FOLLOW_UP_INSTRUCTION.map((line) => `> ${line}`).join('\n'),
        );
      },
    );
  });

  describe('each row of an exchange that ends (call-continuation-21)', () => {
    const still = (): PlayerResult => ({
      status: 'ok',
      finalText: 'Still working on it.',
      resumeToken: 'session-1',
    });

    it.each([
      {
        row: 'a reading of not yet with no follow-up',
        judges: [notYet('Nothing is committed yet.')],
        players: 1,
        cause: { code: 'no-outcome', evidence: { reply: 'not-yet', account: 'Nothing is committed yet.' } },
      },
      {
        row: 'a reading that no outcome can fit',
        judges: [
          () => '{"reading":"none-can-fit","account":"Only Boss can choose, and no outcome asks him."}',
        ],
        players: 1,
        cause: {
          code: 'no-outcome',
          evidence: { reply: 'none-can-fit', account: 'Only Boss can choose, and no outcome asks him.' },
        },
      },
      {
        row: 'a player that never finishes',
        judges: [
          notYet('Still unfinished.', 'Finish the step now.'),
          notYet('Still unfinished.', 'Finish the step now.'),
          notYet('Still unfinished after two follow-ups.', 'Finish the step now.'),
        ],
        players: 3,
        cause: {
          code: 'no-outcome',
          evidence: { reply: 'not-yet', account: 'Still unfinished after two follow-ups.' },
        },
      },
    ])('stops $row under no-outcome', async ({ judges, players, cause }) => {
      await withHarness(
        Array.from({ length: players }, () => still),
        [...judges],
        async (h) => {
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(players);
          expect(h.runtime.describe!().lastError?.cause).toEqual(cause);
          if (players === 3) {
            expect(h.judgePrompts.map((prompt) =>
              /Follow-ups left for this call in this turn: (\d)/.exec(prompt)?.[1],
            )).toEqual(['2', '1', '0']);
            for (const call of h.playerCalls.slice(1)) {
              expect(call.prompt).toBe(
                `${ROLE_BLOCK}\n\n${CAPTAIN_FOLLOW_UP_MARK}\nFinish the step now.`,
              );
            }
          }
          // An `unchanged` boundary is no unresolved effect.
          expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
        },
      );
    });

    it('states the contradiction once and stops on the second under its own cause', async () => {
      const claim = (): PlayerResult => ({
        status: 'ok',
        finalText: 'Committed the change.',
        resumeToken: 'session-1',
      });
      await withHarness([claim, claim], [guard('committed'), guard('committed')], async (h) => {
        const result = await h.turn('change the file');
        expect(result.outcome).toBe('failed');
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.prompt).toBe(
          `${ROLE_BLOCK}\n\n${CAPTAIN_FOLLOW_UP_MARK}\n` +
            'The repository does not bear out your reply: the step should have left one new commit and the repository shows no change.\n' +
            PLAYER_GO_ON_REQUEST,
        );
        expect(h.runtime.describe!().lastError?.cause).toMatchObject({
          code: 'commit-missing',
        });
      });
    });

    it('stops after a second empty reply with one fixed request between', async () => {
      const empty = (): PlayerResult => ({ status: 'ok', finalText: '  ', resumeToken: 'session-1' });
      await withHarness([empty, empty], [], async (h) => {
        const result = await h.turn('change the file');
        expect(result.outcome).toBe('failed');
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.prompt).toBe(
          `${ROLE_BLOCK}\n\n${CAPTAIN_FOLLOW_UP_MARK}\n${PLAYER_GO_ON_REQUEST}`,
        );
        expect(h.judgePrompts).toEqual([]);
        expect(h.runtime.describe!().lastError?.cause).toEqual({
          code: 'no-outcome',
          evidence: { reply: 'empty' },
        });
      });
    });

    it.each([
      ['aborted', { status: 'aborted' as const }, 'aborted'],
      ['errored', { status: 'error' as const, error: 'player crashed' }, 'player-failed'],
    ])('follows an %s exchange with none', async (_label, first, code) => {
      await withHarness([() => first], [], async (h) => {
        const result = await h.turn('change the file');
        expect(result.outcome).toBe('failed');
        expect(h.playerCalls).toHaveLength(1);
        expect(h.judgePrompts).toEqual([]);
        expect(h.runtime.describe!().lastError?.cause).toMatchObject({ code });
      });
    });

    it('starts no further exchange after a reading over a boundary that left a change', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          async () => {
            await writeFile(join(harness!.cwd, 'partial.txt'), 'partial\n');
            return { status: 'ok', finalText: 'Still working; partial edits are in place.', resumeToken: 'session-1' };
          },
        ],
        [notYet('The edits are not committed.', 'Commit the edits and report.')],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(1);
          expect(
            h.hostCapabilities.effectLedger.snapshot().boundaries[0]?.physicalReceipt?.classification,
          ).toBe('worktree-only-change');
          expect(h.runtime.describe!().lastError?.cause).toEqual({
            code: 'no-outcome',
            evidence: { reply: 'not-yet', account: 'The edits are not committed.' },
          });
          // The boundary that left a change stays unresolved and fences.
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
        },
      );
    });
  });

  it('corrects a structurally invalid reading once through the existing correction path', async () => {
    const still = (): PlayerResult => ({ status: 'ok', finalText: 'Still working.', resumeToken: 'session-1' });
    await withHarness(
      [still],
      [
        () => '{"reading":"not-yet","account":"   "}',
        () => '{"reading":"none-can-fit","account":"No declared outcome fits the reply."}',
      ],
      async (h) => {
        const result = await h.turn('change the file');
        expect(result.outcome).toBe('failed');
        expect(h.judgePrompts).toHaveLength(2);
        expect(h.judgePrompts[1]).toContain('Your first reply was structurally invalid:');
        expect(h.judgePrompts[1]).toContain('reading must contain a nonblank account');
        expect(h.runtime.describe!().lastError?.cause).toEqual({
          code: 'no-outcome',
          evidence: { reply: 'none-can-fit', account: 'No declared outcome fits the reply.' },
        });
        expect(h.hostCapabilities.effectLedger.snapshot().boundaries[0]?.correctionBudget.spent).toBe(true);
      },
    );
  });

  describe("the reading's evidence (call-continuation-8, -9, -25)", () => {
    it('keeps the latest exchanges within 24,000 characters and says how many it leaves out', async () => {
      const long = (marker: string): PlayerScript => () => ({
        status: 'ok',
        finalText: `${marker} ${'x'.repeat(13_000)}`,
        resumeToken: 'session-1',
      });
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
          () => ({ status: 'ok', finalText: 'Still waiting.', resumeToken: 'session-1' }),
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
});
