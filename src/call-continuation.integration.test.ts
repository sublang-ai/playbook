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
import { expectedLegacyCallId } from './test-support/legacy-call.js';
import {
  CAPTAIN_FOLLOW_UP_MARK,
  createXStatePlaybookRuntime,
  emptyPlaybookEffectLedger,
  PLAYER_CALL_ALLOWANCE,
  PLAYER_FINISH_INSTRUCTION,
  PLAYER_FOLLOW_UP_INSTRUCTION,
  PLAYER_GO_ON_REQUEST,
  playerReceiptAccount,
  RUNTIME_ABI,
} from './xstate-runtime.js';
import { createWorktreeHostCapabilities } from '../reference/sdlc/code.playbook/host-capabilities.js';
import { createRepositoryEffectCapabilities } from '../reference/sdlc/code.playbook/bin/repository-effects.js';
import { applyEffectLedgerCommands } from '../reference/sdlc/code.playbook/bin/session-store.js';
import { readLedgerFacts } from '../reference/sdlc/code.playbook/ledger-facts.js';
import {
  createRunRecordIndex,
  renderRunOutline,
  scopeRun,
} from '../reference/sdlc/code.playbook/run-record.js';
import type {
  PlaybookPorts,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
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

type Disposition = 'unchanged' | 'one-descendant-commit' | 'deferred';

const runtimeWith = (
  committed: Disposition,
  needsBossReply: Disposition,
  questionAllowed?: (context: { task: string; bossReply?: string }) => boolean,
) =>
  createXStatePlaybookRuntime(questionAllowed === undefined ? machine : continuationMachine(questionAllowed), {
    label: 'continuation-flow',
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'text' },
    roleStates: { work: { role: 'worker', label: 'Make the step commit' } },
    outcomeAuthority: {
      governedPlayerStates: {
        work: {
          committed: { fields: {}, repositoryDisposition: committed },
          needsBossReply: {
            fields: { question: 'presentation' },
            repositoryDisposition: needsBossReply,
          },
        },
      },
    },
  });

const createRuntime = runtimeWith('one-descendant-commit', 'unchanged');
// A writable step whose question keeps the call's baseline (DR-040 §4).
const createDeferredRuntime = runtimeWith('one-descendant-commit', 'deferred');
// A step that may change nothing.
const createReadOnlyRuntime = runtimeWith('unchanged', 'unchanged');

type PlayerScript = (
  prompt: string,
  options: PlayerCallOptions,
) => Promise<PlayerResult> | PlayerResult;
type JudgeScript = (prompt: string) => string;

interface Harness {
  readonly cwd: string;
  runtime: ReturnType<typeof createRuntime>;
  /** The progress journal: each recorded step with its position. */
  readonly steps: Array<{ step: PlaybookStepRecord; position?: PlaybookRuntimeSnapshot }>;
  onStep?: (step: PlaybookStepRecord) => void;
  /** Called as each position is saved alone; a throw rejects that save. */
  onPosition?: (position: PlaybookRuntimeSnapshot) => void;
  /**
   * Each position saved alone, where the harness was asked for the port, with
   * the ledger's boundaries and the journal's length when it was saved.
   */
  readonly positions: Array<{ position: PlaybookRuntimeSnapshot; boundaries: number; steps: number }>;
  /** Disposes the runtime and restores a fresh one from `snapshot`, else its own export. */
  restart(snapshot?: PlaybookRuntimeSnapshot): Promise<void>;
  /** Reads an independent copy without replacing this harness's runtime. */
  readSnapshot(snapshot: PlaybookRuntimeSnapshot, mode: 'restore' | 'adopt'): Promise<PlaybookRuntimeSnapshot>;
  readonly hostCapabilities: Awaited<
    ReturnType<typeof createWorktreeHostCapabilities>
  >;
  readonly playerCalls: Array<{ prompt: string; options: PlayerCallOptions }>;
  readonly judgePrompts: string[];
  /** Every Boss-input classification prompt, in order. */
  readonly classifierPrompts: string[];
  /** The classifier's reply; a Boss reply to the pending question by default. */
  classify?: (prompt: string) => string;
  /** The host's start of a nested playbook; none is expected by default. */
  callPlaybook?: PlaybookPorts['callPlaybook'];
  readonly statuses: string[];
  readonly traces: PlaybookTraceEvent[];
  git(...args: string[]): string;
  turn(text: string): ReturnType<ReturnType<typeof createRuntime>['handleBossInput']>;
}

const CLASSIFIER = 'Classify the following Boss message';

async function withHarness(
  players: PlayerScript[],
  judges: JudgeScript[],
  run: (harness: Harness) => Promise<void>,
  factory: typeof createRuntime = createRuntime,
  prepare?: (cwd: string) => Promise<void>,
  /** What the runtime is given in place of the host's own capabilities. */
  wrap?: (
    capabilities: Harness['hostCapabilities'],
  ) => Harness['hostCapabilities'],
  /** Whether the runtime is given a `recordPosition` port (call-continuation-16). */
  recordPositions = false,
  /** Builds the host's capabilities in place of the lease-free worktree host. */
  createHost?: (cwd: string) => Promise<Harness['hostCapabilities']>,
  id: string = randomUUID(),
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
    await prepare?.(cwd);
    const hostCapabilities =
      (await createHost?.(cwd)) ??
      (await createWorktreeHostCapabilities({
        cwd,
        playbookId: 'continuation-flow',
        requiredRoleIds: ['worker'],
      }));
    const playerCalls: Harness['playerCalls'] = [];
    const judgePrompts: string[] = [];
    const classifierPrompts: string[] = [];
    const statuses: string[] = [];
    const traces: PlaybookTraceEvent[] = [];
    const steps: Harness['steps'] = [];
    const positions: Harness['positions'] = [];
    let harness: Harness | undefined;
    const ports: PlaybookPorts = {
      ...(recordPositions
        ? {
            recordPosition: async (position: PlaybookRuntimeSnapshot) => {
              harness?.onPosition?.(position);
              positions.push({
                position: JSON.parse(JSON.stringify(position)),
                boundaries: hostCapabilities.effectLedger.snapshot().boundaries.length,
                steps: steps.length,
              });
            },
          }
        : {}),
      recordStep: async (step, position) => {
        steps.push({
          step: JSON.parse(JSON.stringify(step)),
          ...(position === undefined ? {} : { position: JSON.parse(JSON.stringify(position)) }),
        });
        harness?.onStep?.(step);
      },
      callPlayer: async (_role, prompt, _signal, options) => {
        playerCalls.push({ prompt, options });
        const next = players.shift();
        if (next === undefined) throw new Error('unexpected player call');
        return next(prompt, options);
      },
      callJudge: async (prompt) => {
        if (prompt.includes(CLASSIFIER)) {
          classifierPrompts.push(prompt);
          return harness?.classify?.(prompt) ?? '{"type":"BOSS_REPLY","questionId":"work"}';
        }
        judgePrompts.push(prompt);
        const next = judges.shift();
        if (next === undefined) throw new Error('unexpected judge call');
        return next(prompt);
      },
      callCaptain: async () => {
        throw new Error('unexpected Captain call');
      },
      callPlaybook: async (request, signal) => {
        if (harness?.callPlaybook !== undefined) {
          return await harness.callPlaybook(request, signal);
        }
        throw new Error('unexpected child');
      },
      emitStatus: async (message) => {
        statuses.push(message);
      },
      emitTelemetry: async (event) => {
        if (event.topic === 'playbook.trace') {
          traces.push(event.payload as PlaybookTraceEvent);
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
    const runtimeCapabilities = wrap?.(hostCapabilities) ?? hostCapabilities;
    runtime = factory({ configuredOptions: {}, hostCapabilities: runtimeCapabilities });
    await runtime.init(session);
    let disposed = false;
    harness = {
      cwd,
      runtime,
      steps,
      positions,
      hostCapabilities,
      playerCalls,
      judgePrompts,
      classifierPrompts,
      statuses,
      traces,
      git,
      turn: (text) =>
        harness!.runtime.handleBossInput({ text, signal: new AbortController().signal }),
      readSnapshot: async (snapshot, mode) => {
        const next = factory({ configuredOptions: {}, hostCapabilities: runtimeCapabilities });
        try {
          const saved = structuredClone(snapshot);
          if (mode === 'restore') {
            await next.restore!(session, saved);
          } else {
            const targetId = randomUUID();
            await next.adopt!({ ...session, sessionId: targetId, rootSessionId: targetId }, saved, {
              sourceSessionId: session.sessionId,
              sourceGenerationId: session.rootSessionId,
            });
          }
          return next.exportSnapshot!()!;
        } finally {
          await next.dispose();
        }
      },
      restart: async (snapshot) => {
        const saved =
          snapshot ?? JSON.parse(JSON.stringify(harness!.runtime.exportSnapshot!()));
        if (!disposed) await harness!.runtime.dispose();
        const next = factory({
          configuredOptions: {},
          hostCapabilities: runtimeCapabilities,
        });
        runtime = next;
        harness!.runtime = next;
        disposed = false;
        try {
          await next.restore!(session, saved);
        } catch (error) {
          await next.dispose();
          disposed = true;
          throw error;
        }
      },
    };
    await run(harness);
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

// call-continuation-16: hosts that refuse an exchange as they admit it. The
// first changes the repository inside its admission of a continuing exchange,
// after the runtime's own check released its claim and before its own.
const refusingHost =
  (change: () => Promise<void> | void) =>
  (capabilities: Harness['hostCapabilities']): Harness['hostCapabilities'] => {
    const { repository } = capabilities;
    const runDeferred = repository.runDeferred as unknown as (options: { mode: string }) => Promise<unknown>;
    return {
      ...capabilities,
      repository: {
        ...repository,
        runDeferred: (async (options: { mode: string }) => {
          if (options.mode === 'continue') await change();
          return await runDeferred.call(repository, options);
        }) as unknown as typeof repository.runDeferred,
      },
    };
  };
// playbook-runtime-37: the call a player-call trace pair names.
const callOf = (event: PlaybookTraceEvent): unknown =>
  (event.payload as { call?: unknown }).call;
const playerPairs = (traces: readonly PlaybookTraceEvent[]) => ({
  started: traces.filter(({ type }) => type === 'player.call.started'),
  finished: traces.filter(({ type }) => type === 'player.call.finished'),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// troubleshooting-5: the run outline as a decision digest carries it, read
// from the harness's own trace and ledger.
const outlineOf = (h: Harness): string | undefined => {
  const index = createRunRecordIndex();
  index.add({
    entries: h.traces.map((payload, i) => ({
      seq: i + 1,
      record: { type: 'captain_telemetry', topic: 'playbook.trace', payload },
    })),
  });
  return renderRunOutline(scopeRun(index, h.traces[0]!.rootSessionId), {
    ledger: h.hostCapabilities.effectLedger.snapshot(),
    quote: (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(),
  });
};
const stepLines = (outline: string | undefined): string[] =>
  (outline ?? '').split('\n').filter((line) => line.includes('Make the step commit'));

// The second omits the optional observe and acquire, so the runtime makes no
// check of its own and the host's admission is the only one.
const withoutOwnCheck = (
  capabilities: Harness['hostCapabilities'],
): Harness['hostCapabilities'] => {
  const { observe: _observe, acquire: _acquire, ...repository } = capabilities.repository;
  return { ...capabilities, repository } as unknown as Harness['hostCapabilities'];
};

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
        expect(first!.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
        expect(second!.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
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

        // One continuing call: the asking exchange, the one Boss's answer
        // starts, and the Captain's follow-up share one identity and take
        // places 1, 2 and 3 (call-continuation-16).
        const exchangeStarts = h.steps
          .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
          .map(({ step }) => step.exchange!);
        expect(exchangeStarts.map(({ ordinal }) => ordinal)).toEqual([1, 2, 3]);
        expect(new Set(exchangeStarts.map(({ operationId }) => operationId)).size).toBe(1);

        // The readings were given the call's exchanges and the finding.
        // call-continuation-16: Boss's answer continues the call that asked,
        // so the readings show the instruction as its invocation checkpoint
        // holds it, with the run's exchange marks, and count the asking
        // exchange among those they leave out.
        const instruction = [
          ROLE_BLOCK,
          '? ⟶\nWhich file should I change?',
          'Boss ⟶\nfile.txt',
          'Make the commit: change the file',
        ].join('\n\n');
        const [, firstReading, secondReading] = h.judgePrompts;
        expect(firstReading).toContain(
          "The step's instruction, as the player received it:\n\n" + fenced(instruction),
        );
        expect(firstReading).toContain(
          "This call's exchanges, in order (2 so far; the output above is the reply to the last):\n1 earlier exchange(s) of this call are left out.",
        );
        expect(firstReading).toContain(`Message 2:\n\n${fenced(first!.prompt)}`);
        expect(firstReading).toContain("The run's exchanges with Boss:\n? ⟶\nWhich file should I change?\nBoss ⟶\nfile.txt");
        expect(firstReading).toContain('- Commits this call made: none\n- Work left uncommitted: no\n- This step may change the repository: yes');
        expect(firstReading).toContain(`Follow-ups left for this call in this turn: ${PLAYER_CALL_ALLOWANCE}`);
        expect(secondReading).toContain(
          "The step's instruction, as the player received it:\n\n" + fenced(instruction),
        );
        expect(secondReading).toContain(
          "This call's exchanges, in order (3 so far; the output above is the reply to the last):",
        );
        expect(secondReading).toContain(`Reply 2:\n\n${fenced(firstReply)}`);
        expect(secondReading).toContain(`Message 3:\n\n${fenced(second!.prompt)}`);
        expect(secondReading).not.toContain('Reply 3:');
        const head = h.git('rev-parse', 'HEAD');
        expect(secondReading).toContain(`- Commits this call made: ${head}\n- Work left uncommitted: no`);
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

    // playbook-runtime-78: a judge transport failure or a claimed-commit
    // disposition mismatch over a standalone boundary whose complete receipt
    // is exactly `unchanged` parks as an ordinary failure, with no
    // unresolved-effect envelope or control, advertising its retry — the
    // call's continuation, whose application starts that call's next exchange.
    it.each([
      {
        failure: 'a judge transport failure',
        players: 1,
        judges: (): JudgeScript[] => [
          () => { throw new Error('judge transport unavailable'); },
          guard('committed'),
        ],
        code: 'judge-failed',
      },
      {
        failure: 'a claimed-commit disposition mismatch',
        players: 2,
        judges: (): JudgeScript[] => [guard('committed'), guard('committed'), guard('committed')],
        code: 'commit-missing',
      },
    ])('parks $failure over an unchanged receipt as an ordinary failure whose retry continues the call (playbook-runtime-78)', async ({ players, judges, code }) => {
      let harness: Harness | undefined;
      const claim = (): PlayerResult => ({ status: 'ok', finalText: 'Committed the change.', resumeToken: 'session-1' });
      await withHarness(
        [
          ...Array.from({ length: players }, () => claim),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the change.'),
        ],
        judges(),
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(players);
          expect(h.runtime.describe!().lastError?.cause?.code).toBe(code);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries.map(({ physicalReceipt }) => physicalReceipt?.classification))
            .toEqual(Array.from({ length: players }, () => 'unchanged'));
          expect(ledger.logicalOperations).toEqual([]);
          expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          const starts = h.steps
            .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
            .map(({ step }) => step.exchange!);
          const callId = starts[0]!.operationId;
          expect(await h.runtime.apply!({
            actionId: 'retry:START',
            key: 'continue',
            signal: new AbortController().signal,
          })).toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          // The retry ran the same call's next exchange on its session.
          expect(h.playerCalls).toHaveLength(players + 1);
          const continued = h.playerCalls.at(-1)!;
          expect(continued.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
          expect(continued.prompt.startsWith(`${ROLE_BLOCK}\n\n${CAPTAIN_FOLLOW_UP_MARK}\n`)).toBe(true);
          const next = h.steps
            .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
            .map(({ step }) => step.exchange!)
            .at(-1)!;
          expect(next).toEqual({ operationId: callId, ordinal: players + 1, allowance: false });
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
            () => ({ status: 'ok', finalText: 'Checked.', resumeToken: 'session-1' }),
            () => { throw rejection; },
            () => ({ status: 'ok', finalText: 'Checked again.', resumeToken: 'session-1' }),
          ],
          [guard('committed'), guard('committed')],
          async (h) => {
            expect((await h.turn('first task')).outcome).toBe('terminal');
            await expect(h.turn('second task').then(
              () => 'resolved',
              (error: unknown) => Object.is(error, rejection),
            )).resolves.toBe(true);
            cause = h.runtime.describe!().lastError?.cause;
            expect(await h.runtime.apply!({
              actionId: 'retry:START',
              key: 'continue',
              signal: new AbortController().signal,
            })).toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
            calls = h.playerCalls.map(({ prompt, options }) => ({ prompt, options }));
          },
          createReadOnlyRuntime,
        );
        return { calls, cause };
      };
      const expected = await retried(new Error('Unknown error'));
      expect(expected.calls).toHaveLength(3);
      expect(expected.calls[2]!.options).toMatchObject({ resume: 'session-1' });
      expect(expected.calls[2]!.prompt).toContain('Make the commit: second task');
      expect(expected.cause).toMatchObject({ code: 'player-failed' });
      const observed = await retried(reason);
      expect(observed.calls).toEqual(expected.calls);
      expect(observed.cause).toEqual(expected.cause);
    }, 20_000);

    it.each([
      ['refused', new Error('refused')],
      ['Unknown error', undefined],
      ['Unknown error', null],
    ])('names a rejected corrective judge call as the failure (%s, %s)', async (message, reason) => {
      await withHarness(
        [() => ({ status: 'ok', finalText: 'Checked.', resumeToken: 'session-1' })],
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
        createReadOnlyRuntime,
      );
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

    // playbook-runtime-23: `aborted` and `error` each route the FSM to the
    // failure state through `onError`, the call still open, with no repeated
    // `callPlayer` call.
    it.each([
      ['aborted', { status: 'aborted' as const }, 'aborted'],
      ['error', { status: 'error' as const, error: 'player crashed' }, 'player-failed'],
    ])('leaves the call open in the failure state after status=%s, with no repeated player call (playbook-runtime-23)', async (_label, first, code) => {
      let harness: Harness | undefined;
      await withHarness(
        [() => first, commitStep(() => harness!.git, () => harness!.cwd, 'Committed the change.')],
        [guard('committed')],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(result.state.stateId).toBe('failed');
          expect(h.playerCalls).toHaveLength(1);
          expect(h.runtime.describe!().lastError?.cause).toMatchObject({ code });
          // Reached through the invocation's error path.
          const transition = h.traces.filter(({ type }) => type === 'fsm.transition').at(-1)!;
          expect((transition.payload as { state: { stateId?: string } }).state.stateId).toBe('failed');
          expect((transition.payload as { event?: { type?: string } }).event?.type).toMatch(/^xstate\.error\.actor/);
          // The call is still open: kept on the checkpoint and continued by its retry.
          const callId = h.steps.find(({ step }) => step.exchange !== undefined)!.step.exchange!.operationId;
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toEqual({ operationId: callId, exchanges: 1 });
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          expect(await h.runtime.apply!({
            actionId: 'retry:START',
            key: 'continue',
            signal: new AbortController().signal,
          })).toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          expect(h.playerCalls).toHaveLength(2);
          expect(h.steps.filter(({ step }) => step.exchange !== undefined && step.result === undefined).at(-1)!.step.exchange)
            .toEqual({ operationId: callId, ordinal: 2, allowance: false });
        },
      );
    });

    it('follows up a reading over a change in a writable step and parks the kept baseline once the allowance is spent', async () => {
      let harness: Harness | undefined;
      let edits = 0;
      const partial = async (): Promise<PlayerResult> => {
        edits += 1;
        await writeFile(join(harness!.cwd, 'partial.txt'), `partial ${edits}\n`);
        return { status: 'ok', finalText: 'Still working; partial edits are in place.', resumeToken: 'session-1' };
      };
      await withHarness(
        [partial, partial, partial],
        [
          notYet('The edits are not committed.', 'Commit the edits and report.'),
          notYet('The edits are not committed.', 'Commit the edits and report.'),
          notYet('Still not committed after two follow-ups.', 'Commit the edits and report.'),
        ],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          // Two follow-ups continue the call's operation; the third reading
          // finds the allowance spent.
          expect(h.playerCalls).toHaveLength(3);
          expect(h.runtime.describe!().lastError?.cause).toEqual({
            code: 'no-outcome',
            evidence: { reply: 'not-yet', account: 'Still not committed after two follow-ups.' },
          });
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries.map(({ physicalReceipt }) => physicalReceipt?.classification)).toEqual([
            'worktree-only-change',
            'worktree-only-change',
            'worktree-only-change',
          ]);
          expect(ledger.boundaries.map(({ check }) => check)).toEqual(['passed', 'passed', 'passed']);
          expect(ledger.logicalOperations).toHaveLength(1);
          const [operation] = ledger.logicalOperations;
          expect(operation!.boundaryIds).toEqual(ledger.boundaries.map(({ boundaryId }) => boundaryId));
          expect(ledger.boundaries.every(({ logicalOperationId }) => logicalOperationId === operation!.operationId)).toBe(true);
          // The operation stays bound to the call, with no question, and
          // its cumulative receipt is still open.
          expect(operation!.checkpoint).toEqual(ledger.boundaries[2]!.after);
          expect(operation!.playerContinuation).toEqual({ v: 1, playerId: 'worker' });
          expect(operation!.pendingQuestion).toBeUndefined();
          expect(operation!.logicalReceipt).toBeUndefined();
          expect(ledger.boundaries[1]!.callReceipt?.classification).toBe('worktree-only-change');
          // call-continuation-14: the call parks open with its allowance
          // spent; it passed its check, so it advertises its continuation
          // and no reconciliation, and lists no unresolved effect.
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
            'retry:START',
          ]);
          expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
        },
      );
    });

    it('starts no further exchange after a reading over a change in a step that may change nothing', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          async () => {
            await writeFile(join(harness!.cwd, 'partial.txt'), 'partial\n');
            return { status: 'ok', finalText: 'Still working; partial edits are in place.', resumeToken: 'session-1' };
          },
        ],
        [notYet('The step changed the repository.', 'Report the step.')],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(1);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries[0]?.physicalReceipt?.classification).toBe(
            'concurrent-or-foreign-change',
          );
          expect(ledger.boundaries[0]?.check).toBe('failed');
          expect(ledger.logicalOperations).toEqual([]);
          // call-continuation-3: the exchange failed its check at its end,
          // so its reply stays unread — no reading is asked for — and the
          // call is held under the cause the receipt proves.
          expect(h.judgePrompts).toEqual([]);
          expect(ledger.boundaries[0]?.finalText).toBe('Still working; partial edits are in place.');
          expect(ledger.boundaries[0]).not.toHaveProperty('semanticCandidate');
          expect(h.runtime.describe!().lastError?.cause).toMatchObject({
            code: 'foreign-change',
            evidence: { required: 'unchanged', observed: 'concurrent-or-foreign-change' },
          });
          expect(h.steps.filter(({ step }) => step.result !== undefined).map(({ step }) => step.result))
            .toEqual([{ exchange: 'held' }]);
          // The boundary that left a change stays unresolved and fences; a
          // step that may change nothing also offers its verified restoration.
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
            'retry:restored-step',
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
        },
        createReadOnlyRuntime,
      );
    });

    for (const restart of [false, true]) {
      it(`continues the call that asked a question that changed nothing with Boss's answer, under its identity at its next place (call-continuation-16; ${restart ? 'restored' : 'live'})`, async () => {
        let harness: Harness | undefined;
        await withHarness(
          [
            () => ({ status: 'ok', finalText: 'Which file should I change?', resumeToken: 'session-1' }),
            () => ({ status: 'ok', finalText: 'Still working; subagents running.', resumeToken: 'session-1' }),
            commitStep(() => harness!.git, () => harness!.cwd, 'Committed.'),
          ],
          [guard('needsBossReply'), notYet('Not finished.', FOLLOW_UP), guard('committed')],
          async (h) => {
            harness = h;
            expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
            if (restart) await h.restart();
            expect((await h.turn('file.txt')).outcome).toBe('terminal');
            const [asking, answer, followUp] = h.steps
              .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
              .map(({ step }) => step.exchange!);
            // The exchange Boss's answer starts is the asking call's second.
            expect(answer).toEqual({ operationId: asking!.operationId, ordinal: 2, allowance: false });
            expect(followUp).toEqual({ operationId: asking!.operationId, ordinal: 3, allowance: true });
            // Its reading accounts for the earlier exchange as for any second one.
            const reading = h.judgePrompts[1]!;
            expect(reading).toContain(
              "This call's exchanges, in order (2 so far; the output above is the reply to the last):\n1 earlier exchange(s) of this call are left out.",
            );
            expect(reading).toContain(`Message 2:\n\n${fenced(h.playerCalls[1]!.prompt)}`);
          },
        );
      });
    }

    it("names one call on every trace pair of the asking exchange, Boss's answer and the follow-up, which the outline lists as one step (call-continuation-16; playbook-runtime-37; troubleshooting-5)", async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          () => ({ status: 'ok', finalText: 'Which file should I change?', resumeToken: 'session-1' }),
          () => ({ status: 'ok', finalText: 'Still working; subagents running.', resumeToken: 'session-1' }),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed.'),
        ],
        [guard('needsBossReply'), notYet('Not finished.', FOLLOW_UP), guard('committed')],
        async (h) => {
          harness = h;
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          expect((await h.turn('file.txt')).outcome).toBe('terminal');
          // playbook-runtime-37: three exchanges, each pair naming one call.
          const { started, finished } = playerPairs(h.traces);
          expect(started).toHaveLength(3);
          expect(finished).toHaveLength(3);
          const call = callOf(started[0]!);
          expect(call).toMatch(UUID);
          expect([...started, ...finished].map(callOf)).toEqual(Array(6).fill(call));
          // Its exchanges' call ids differ; the call they are of does not.
          expect(new Set(started.map(({ callId }) => callId)).size).toBe(3);
          // The call is the one the progress journal names.
          const [asking] = h.steps
            .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
            .map(({ step }) => step.exchange!);
          expect(call).toBe(asking!.operationId);
          // troubleshooting-5: one step of three exchanges, not one before
          // the question and another after Boss's answer.
          const outline = outlineOf(h);
          const lines = stepLines(outline);
          expect(lines).toHaveLength(1);
          expect(lines[0]).toContain('3 exchanges');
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

  describe('machine admission of a deferred question (playbook-runtime-77, -78)', () => {
    const refusesQuestion = runtimeWith('one-descendant-commit', 'deferred', () => false);
    const question = 'Should I publish PR #138 from delivery, carrying commit abcdef1?';
    const questionReply = (): PlayerResult => ({
      status: 'ok', finalText: question, resumeToken: 'session-1',
    });
    const expectNoQuestion = (h: Harness): void => {
      const snapshot = h.runtime.exportSnapshot!()!;
      expect(snapshot.pendingBossQuestions).toEqual([]);
      expect((snapshot.machine as { context: { pendingBossQuestion?: unknown } }).context.pendingBossQuestion)
        .toBeUndefined();
      expect(h.runtime.describe!().pendingQuestions).toEqual([]);
      expect(h.traces.filter(({ type }) => type === 'outcome.accepted')).toEqual([]);
      expect(h.traces
        .filter(({ type }) => type === 'fsm.transition')
        .map(({ payload }) => (payload as { state: { stateId: string } }).state.stateId))
        .not.toContain('awaitBossReply');
      expect(h.statuses.some((status) => status.includes(question))).toBe(false);
      for (const operation of h.hostCapabilities.effectLedger.snapshot().logicalOperations) {
        expect(operation.pendingQuestion).toBeUndefined();
        expect(operation.logicalReceipt).toBeUndefined();
      }
    };

    it.each(['unchanged', 'worktree-only-change'] as const)(
      'refuses a deferred question twice over %s without binding it, and restores only its ordinary call evidence',
      async (classification) => {
        let harness: Harness | undefined;
        await withHarness(
          [async () => {
            if (classification === 'worktree-only-change') {
              await writeFile(join(harness!.cwd, 'file.txt'), 'the call left this edit\n');
            }
            return questionReply();
          }],
          [guard('needsBossReply'), guard('needsBossReply')],
          async (h) => {
            harness = h;
            expect((await h.turn('change the file')).outcome).toBe('failed');
            expectNoQuestion(h);
            const ledger = h.hostCapabilities.effectLedger.snapshot();
            const [boundary] = ledger.boundaries;
            expect(boundary).toMatchObject({
              physicalReceipt: { classification },
              check: 'passed',
              finalText: question,
              semanticCandidate: { guard: 'needsBossReply' },
              correctionBudget: { limit: 1, spent: true },
            });
            expect(h.runtime.describe!().lastError?.cause).toMatchObject({ code: 'judge-failed' });
            expect(h.judgePrompts[1]).toContain(h.judgePrompts[0]);
            expect(h.judgePrompts[1]).toContain('Your first reply was structurally invalid:');
            expect(h.judgePrompts[1]).toContain('needsBossReply');
            expect(playerPairs(h.traces).started.map(({ callId }) => callId)).toEqual([boundary!.callId]);
            expect(h.classifierPrompts).toEqual([]);
            if (classification === 'unchanged') {
              // Refusal alone creates no baseline, checkpoint or continuation binding.
              expect(ledger.logicalOperations).toEqual([]);
              expect(boundary!.logicalOperationId).toBeUndefined();
              expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
            } else {
              // The edit has the ordinary record of a call left open; the
              // refused question grants it no pending-question authority.
              expect(ledger.logicalOperations).toMatchObject([{
                boundaryIds: [boundary!.boundaryId],
                originalBaseline: boundary!.baseline,
                checkpoint: boundary!.after,
                playerContinuation: { v: 1, playerId: 'worker' },
              }]);
              expect(readFileSync(join(h.cwd, 'file.txt'), 'utf8')).toBe('the call left this edit\n');
            }
            const calls = structuredClone({ players: h.playerCalls, judges: h.judgePrompts });
            await h.restart();
            expectNoQuestion(h);
            expect(h.hostCapabilities.effectLedger.snapshot()).toEqual(ledger);
            expect({ players: h.playerCalls, judges: h.judgePrompts }).toEqual(calls);
            expect(h.runtime.describe!().lastError?.cause).toMatchObject({ code: 'judge-failed' });
          },
          refusesQuestion,
        );
      },
    );

    it.each(['not-yet', 'none-can-fit'] as const)(
      'settles a refused deferred question corrected to %s without accepting an outcome or correcting again',
      async (reading) => {
        const account = 'The player reports PR #138 open on delivery carrying abcdef1; its host state is unverified. A host read would allow progress.';
        const corrected = { reading, account };
        await withHarness(
          [questionReply],
          [guard('needsBossReply'), () => JSON.stringify(corrected)],
          async (h) => {
            expect((await h.turn('change the file')).outcome).toBe('failed');
            expectNoQuestion(h);
            expect(h.runtime.describe!().lastError?.cause).toEqual({
              code: 'no-outcome', evidence: { reply: reading, account },
            });
            const ledger = h.hostCapabilities.effectLedger.snapshot();
            expect(ledger.logicalOperations).toEqual([]);
            expect(ledger.boundaries).toMatchObject([{
              physicalReceipt: { classification: 'unchanged' },
              initialSemanticCandidate: { guard: 'needsBossReply' },
              semanticCandidate: corrected,
              correctionBudget: { limit: 1, spent: true },
            }]);
            expect(h.judgePrompts).toHaveLength(2);
            expect(h.judgePrompts[1]).toContain(h.judgePrompts[0]);
            expect(h.judgePrompts[1]).toContain('Your first reply was structurally invalid:');
            expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
            const calls = structuredClone({ players: h.playerCalls, judges: h.judgePrompts });
            await h.restart();
            expectNoQuestion(h);
            expect(h.runtime.describe!().lastError?.cause).toEqual({
              code: 'no-outcome', evidence: { reply: reading, account },
            });
            expect(h.hostCapabilities.effectLedger.snapshot()).toEqual(ledger);
            expect({ players: h.playerCalls, judges: h.judgePrompts }).toEqual(calls);
          },
          refusesQuestion,
        );
      },
    );

    it('checks a continued invocation against its current Boss-answer context before rebinding a deferred question', async () => {
      const continuationGuard = runtimeWith(
        'one-descendant-commit', 'deferred',
        ({ task, bossReply }) => task === 'change the file' && bossReply === undefined,
      );
      const account = 'Boss has already answered; no declared outcome fits this repeated question.';
      await withHarness(
        [questionReply, questionReply],
        [guard('needsBossReply'), guard('needsBossReply'), () => JSON.stringify({ reading: 'none-can-fit', account })],
        async (h) => {
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          await h.restart();
          const first = h.hostCapabilities.effectLedger.snapshot();
          expect(first.logicalOperations[0]!.pendingQuestion?.question).toBe(question);
          expect((await h.turn('Yes, publish it.')).outcome).toBe('failed');
          expect(h.runtime.describe!().pendingQuestions).toEqual([]);
          expect(h.runtime.describe!().lastError?.cause).toEqual({
            code: 'no-outcome', evidence: { reply: 'none-can-fit', account },
          });
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          const continued = ledger.boundaries[1]!;
          expect(ledger.boundaries.map(({ semanticCandidate, correctionBudget }) => ({ semanticCandidate, correctionBudget })))
            .toEqual([
              { semanticCandidate: { guard: 'needsBossReply' }, correctionBudget: { limit: 1, spent: false } },
              { semanticCandidate: { reading: 'none-can-fit', account }, correctionBudget: { limit: 1, spent: true } },
            ]);
          expect(ledger.logicalOperations[0]!.operationId).toBe(first.logicalOperations[0]!.operationId);
          expect(ledger.logicalOperations[0]!.pendingQuestion).toBeUndefined();
          expect(ledger.logicalOperations[0]!.logicalReceipt).toBeUndefined();
          expect(h.playerCalls[1]!.prompt).toContain('Boss ⟶\nYes, publish it.');
          expect(h.traces.filter(({ type }) => type === 'outcome.accepted')).toHaveLength(1);
          expect(continued.initialSemanticCandidate).toEqual({ guard: 'needsBossReply' });
        },
        continuationGuard,
      );
    });
  });

  describe("the reading's evidence (call-continuation-8, -9, -25)", () => {
    it('asks for an actionable account that attributes external delivery reports separately from verified facts', async () => {
      const reply = 'I opened PR #138 from delivery, carrying commit abcdef1; the checks are pending.';
      await withHarness(
        [() => ({ status: 'ok', finalText: reply, resumeToken: 'session-1' })],
        [notYet('The player reports PR #138; a host read is needed before proceeding.')],
        async (h) => {
          expect((await h.turn('deliver the change')).outcome).toBe('failed');
          const [prompt] = h.judgePrompts;
          expect(prompt).toContain('For either reading, explain in the account what was done, what remains uncertain and what verification or input would allow progress.');
          expect(prompt).toContain('Distinguish verified facts from what the player reports about external work.');
          expect(prompt).toContain('Attribute reported identifiers, state, branch and carried commits to the player where given.');
          expect(prompt).toContain(fenced(reply));
          expect(prompt).toContain('- Commits this call made: none\n- Work left uncommitted: no');
        },
      );
    });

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

  describe('a call that keeps its baseline (call-continuation-1, -2, -10)', () => {
    const edit = (cwd: () => string, path: string, content: string, text: string, resumeToken?: string): PlayerScript =>
      async () => {
        await writeFile(join(cwd(), path), content);
        return { status: 'ok', finalText: text, ...(resumeToken === undefined ? {} : { resumeToken }) };
      };
    const workStarts = (traces: readonly PlaybookTraceEvent[]) =>
      traces.filter(
        ({ type, payload }) =>
          type === 'fsm.transition' &&
          (payload as { state: { stateId?: string } }).state.stateId === 'work',
      );

    it('accepts a commit on the cumulative receipt after an exchange that left an edit (call-continuation-20)', async () => {
      let harness: Harness | undefined;
      const firstReply = 'I edited the file; my subagents are still verifying it before I commit.';
      await withHarness(
        [
          edit(() => harness!.cwd, 'file.txt', 'edited\n', firstReply, 'session-1'),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the change after verifying it.'),
        ],
        [
          notYet('The edit is not committed yet.', FOLLOW_UP),
          guard('committed'),
        ],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('terminal');

          // One continuing call: the step is entered once and nothing
          // transitions before the outcome.
          expect(workStarts(h.traces)).toHaveLength(1);
          const started = h.traces.filter(({ type }) => type === 'player.call.started');
          expect(started).toHaveLength(2);
          const firstStart = h.traces.indexOf(started[0]!);
          const secondFinish = h.traces.findIndex(
            (event) => event.type === 'player.call.finished' && event.callId === started[1]!.callId,
          );
          expect(
            h.traces.slice(firstStart, secondFinish).filter(({ type }) => type === 'fsm.transition'),
          ).toEqual([]);

          // The follow-up runs on the player's own session.
          const [first, second] = h.playerCalls;
          expect(first!.options).toEqual({ resume: false });
          expect(second!.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
          expect(second!.prompt).toBe(`${ROLE_BLOCK}\n\n${CAPTAIN_FOLLOW_UP_MARK}\n${FOLLOW_UP}`);

          // The ledger keeps one logical operation from the first exchange's
          // baseline and closes it on the cumulative receipt.
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          const [edited, committed] = ledger.boundaries;
          expect(edited!.physicalReceipt?.classification).toBe('worktree-only-change');
          expect(edited!.check).toBe('passed');
          expect(edited!.callReceipt).toBeUndefined();
          expect(committed!.check).toBe('passed');
          expect(committed!.callReceipt?.classification).toBe('one-descendant-commit');
          expect(ledger.logicalOperations).toHaveLength(1);
          const [operation] = ledger.logicalOperations;
          expect(operation!.boundaryIds).toEqual([edited!.boundaryId, committed!.boundaryId]);
          expect(operation!.originalBaseline).toEqual(edited!.baseline);
          const head = h.git('rev-parse', 'HEAD');
          expect(operation!.logicalReceipt).toMatchObject({
            classification: 'one-descendant-commit',
            commitOid: head,
          });
          expect(operation!.checkpoint).toBeUndefined();
          expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
          expect(h.runtime.describe!().actions.map(({ id }) => id)).not.toContain(
            'reconcile:unresolved-effect',
          );

          // Each reading was given the finding from the cumulative receipt.
          expect(h.judgePrompts[0]).toContain('- Commits this call made: none\n- Work left uncommitted: yes');
          expect(h.judgePrompts[1]).toContain(`- Commits this call made: ${head}\n- Work left uncommitted: no`);
        },
      );
    });

    it('takes a commit with an edit left beside it and a second commit as one outcome listing both', async () => {
      let harness: Harness | undefined;
      let firstCommit = '';
      await withHarness(
        [
          async () => {
            const { cwd, git } = harness!;
            await writeFile(join(cwd, 'file.txt'), 'first part\n');
            git('add', 'file.txt');
            git('commit', '-qm', 'first part');
            firstCommit = git('rev-parse', 'HEAD');
            await writeFile(join(cwd, 'second.txt'), 'second part\n');
            return { status: 'ok', finalText: 'Committed the first part; the second is still uncommitted.', resumeToken: 'session-1' };
          },
          async () => {
            const { git } = harness!;
            git('add', 'second.txt');
            git('commit', '-qm', 'second part');
            return { status: 'ok', finalText: 'Committed the second part too.', resumeToken: 'session-1' };
          },
        ],
        [notYet('Work is left uncommitted.', 'Commit the rest and report.'), guard('committed')],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('terminal');
          expect(h.playerCalls).toHaveLength(2);
          // The first reading sees a HEAD that moved with work beside it.
          expect(h.judgePrompts[0]).toContain('- Commits this call made: not determined\n- Work left uncommitted: yes');
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries[0]!.physicalReceipt?.classification).toBe('observation-ambiguous');
          expect(ledger.boundaries[0]!.check).toBe('passed');
          const head = h.git('rev-parse', 'HEAD');
          expect(ledger.logicalOperations[0]!.logicalReceipt).toMatchObject({
            classification: 'one-descendant-commit',
            commitOid: head,
            commits: [firstCommit, head],
          });
          expect(h.judgePrompts[1]).toContain(`- Commits this call made: ${firstCommit}, ${head}\n- Work left uncommitted: no`);
          expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
        },
      );
    });

    it("admits a question after the call's own commit with an edit beside it and follows up Boss's answer on the same operation (call-continuation-21)", async () => {
      let harness: Harness | undefined;
      let firstCommit = '';
      await withHarness(
        [
          async () => {
            const { cwd, git } = harness!;
            await writeFile(join(cwd, 'file.txt'), 'first part\n');
            git('add', 'file.txt');
            git('commit', '-qm', 'first part');
            firstCommit = git('rev-parse', 'HEAD');
            await writeFile(join(cwd, 'second.txt'), 'draft\n');
            return { status: 'ok', finalText: 'Should the second part keep the old name?', resumeToken: 'session-1' };
          },
          () => ({ status: 'ok', finalText: 'Understood; renaming the second part now.', resumeToken: 'session-1' }),
          async () => {
            const { cwd, git } = harness!;
            await writeFile(join(cwd, 'second.txt'), 'renamed\n');
            git('add', 'second.txt');
            git('commit', '-qm', 'second part');
            return { status: 'ok', finalText: 'Committed the renamed second part.', resumeToken: 'session-1' };
          },
        ],
        [
          guard('needsBossReply'),
          notYet('The second part is not committed.', 'Commit the second part and report.'),
          guard('committed'),
        ],
        async (h) => {
          harness = h;
          const asked = await h.turn('change the file');
          expect(asked.state.stateId).toBe('awaitBossReply');
          let ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries[0]!.physicalReceipt?.classification).toBe('observation-ambiguous');
          expect(ledger.boundaries[0]!.check).toBe('passed');
          const [bound] = ledger.logicalOperations;
          expect(bound!.pendingQuestion?.question).toBe('Should the second part keep the old name?');
          expect(bound!.checkpoint).toEqual(ledger.boundaries[0]!.after);

          const answered = await h.turn('Rename it.');
          expect(answered.outcome).toBe('terminal');
          expect(h.playerCalls).toHaveLength(3);
          // Boss's answer is the call's next exchange; the reading after it is
          // followed up on the same session.
          expect(h.playerCalls[1]!.prompt).toContain('Boss ⟶\nRename it.');
          expect(h.playerCalls[2]!.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
          expect(h.playerCalls[2]!.prompt.endsWith(
            `${CAPTAIN_FOLLOW_UP_MARK}\nCommit the second part and report.`,
          )).toBe(true);

          ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.logicalOperations).toHaveLength(1);
          const [operation] = ledger.logicalOperations;
          expect(operation!.operationId).toBe(bound!.operationId);
          expect(operation!.boundaryIds).toEqual(ledger.boundaries.map(({ boundaryId }) => boundaryId));
          expect(ledger.boundaries.slice(1).map(({ callReceipt }) => callReceipt?.classification)).toEqual([
            'observation-ambiguous',
            'one-descendant-commit',
          ]);
          const head = h.git('rev-parse', 'HEAD');
          expect(operation!.logicalReceipt).toMatchObject({
            classification: 'one-descendant-commit',
            commits: [firstCommit, head],
          });
          expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
        },
        createDeferredRuntime,
      );
    });

    it('records the check and the call receipt on a boundary its spent correction completed', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          edit(() => harness!.cwd, 'file.txt', 'edited\n', 'Edited; still verifying.', 'session-1'),
          edit(() => harness!.cwd, 'file.txt', 'edited again\n', 'Edited again; still verifying.', 'session-1'),
        ],
        [
          notYet('The edit is not committed.', 'Commit the edit and report.'),
          () => '{"reading":"not-yet","account":"   "}',
          notYet('The edit is still not committed.'),
        ],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(2);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          const [, corrected] = ledger.boundaries;
          expect(corrected!.correctionBudget.spent).toBe(true);
          expect(corrected!.check).toBe('passed');
          expect(corrected!.callReceipt?.classification).toBe('worktree-only-change');
          expect(corrected!.logicalOperationId).toBe(ledger.logicalOperations[0]!.operationId);
          expect(ledger.logicalOperations[0]!.checkpoint).toEqual(corrected!.after);
        },
      );
    });

    // playbook-runtime-72: an acknowledged complete receipt of a call that
    // passes its repository check — its own commit or uncommitted edit
    // included — permits exactly one further exchange after an empty reply,
    // recorded as its own physical boundary.
    it.each([
      ['its own commit', 'one-descendant-commit'],
      ['its own uncommitted edit', 'worktree-only-change'],
    ] as const)('asks once more after an empty reply over %s that passes its check, recording that exchange as its own boundary (playbook-runtime-72)', async (_label, classification) => {
      let harness: Harness | undefined;
      await withHarness(
        [
          async () => {
            const { cwd, git } = harness!;
            await writeFile(join(cwd, 'file.txt'), 'edited\n');
            if (classification === 'one-descendant-commit') {
              git('add', 'file.txt');
              git('commit', '-qm', 'the step');
            }
            return { status: 'ok', finalText: '   ', resumeToken: 'session-1' };
          },
          async () => {
            const { git } = harness!;
            if (classification === 'worktree-only-change') {
              git('add', 'file.txt');
              git('commit', '-qm', 'the step');
            }
            return { status: 'ok', finalText: 'Committed the change.', resumeToken: 'session-1' };
          },
        ],
        [guard('committed')],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('terminal');
          expect(h.playerCalls).toHaveLength(2);
          expect(h.playerCalls[1]!.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
          expect(h.playerCalls[1]!.prompt).toBe(
            `${ROLE_BLOCK}\n\n${CAPTAIN_FOLLOW_UP_MARK}\n${PLAYER_GO_ON_REQUEST}`,
          );
          // Only the second reply, which holds text, is read.
          expect(h.judgePrompts).toHaveLength(1);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries).toHaveLength(2);
          const [empty, further] = ledger.boundaries;
          expect(empty!.physicalReceipt?.classification).toBe(classification);
          expect(empty!.finalText).toBe('   ');
          expect(empty!.check).toBe('passed');
          expect(further!.boundaryId).not.toBe(empty!.boundaryId);
          expect(further!.physicalReceipt).toBeDefined();
          expect(further!.check).toBe('passed');
          expect(further!.finalText).toBe('Committed the change.');
          const head = h.git('rev-parse', 'HEAD');
          expect(ledger.logicalOperations).toHaveLength(1);
          expect(ledger.logicalOperations[0]!.boundaryIds).toEqual([empty!.boundaryId, further!.boundaryId]);
          expect(ledger.logicalOperations[0]!.logicalReceipt).toMatchObject({
            classification: 'one-descendant-commit',
            commitOid: head,
          });
        },
      );
    });

    // playbook-runtime-72: an incomplete receipt — an exchange with no after
    // observation — permits no further exchange after an empty reply and
    // settles the FSM in its failure state with the call still open.
    it('asks nothing more after an empty reply whose exchange has no after observation, the call held in the failure state (playbook-runtime-72)', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          async () => {
            await writeFile(join(harness!.cwd, 'file.txt'), 'edited\n');
            return { status: 'ok', finalText: '', resumeToken: 'session-1' };
          },
        ],
        [],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(1);
          expect(h.judgePrompts).toEqual([]);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries).toHaveLength(1);
          expect(ledger.boundaries[0]!.physicalReceipt?.classification).toBe('observation-ambiguous');
          expect(ledger.boundaries[0]!.physicalReceipt).not.toHaveProperty('after');
          expect(ledger.boundaries[0]!.check).toBe('failed');
          expect(h.runtime.describe!().state.stateId).toBe('failed');
          // The call is still open: on the checkpoint, held, its reply unread.
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call?.exchanges).toBe(1);
          expect(h.runtime.describe!().actions.map(({ id }) => id)).not.toContain('retry:START');
        },
        createRuntime,
        undefined,
        (capabilities) => ({
          ...capabilities,
          repository: {
            ...capabilities.repository,
            runExclusive: (input: Parameters<typeof capabilities.repository.runExclusive>[0]) =>
              capabilities.repository.runExclusive({
                ...input,
                afterObservation: {
                  afterFirstSample: () => writeFile(join(harness!.cwd, 'racing.txt'), 'racing\n'),
                },
              } as typeof input),
          },
        }),
      );
    });

    it('refuses a follow-up after the branch was switched between exchanges and starts no player', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [edit(() => harness!.cwd, 'file.txt', 'edited\n', 'Still verifying the edit.', 'session-1')],
        [
          () => {
            harness!.git('checkout', '-q', '-b', 'elsewhere');
            return JSON.stringify({ reading: 'not-yet', account: 'Not committed.', followUp: 'Commit and report.' });
          },
        ],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(1);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries).toHaveLength(1);
          const [operation] = ledger.logicalOperations;
          // The call is held: its baseline, checkpoint and continuation stay
          // bound, restorable once the repository is back.
          expect(operation!.checkpoint).toEqual(ledger.boundaries[0]!.after);
          expect(operation!.checkpointRestorationEligible).toBe(true);
          expect(operation!.logicalReceipt).toBeUndefined();
          expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([
            { kind: 'logical-operation', operationId: operation!.operationId },
          ]);
          // call-continuation-3: a held call advertises reconciliation and
          // abandonment, never its continuation.
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
        },
      );
    });

    it('records no exchange for a follow-up the check before it refuses, and continues the call at the next place once it is returned (call-continuation-16, -22)', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          edit(() => harness!.cwd, 'file.txt', 'edited\n', 'Still verifying the edit.', 'session-1'),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
        ],
        [
          () => {
            harness!.git('checkout', '-q', '-b', 'elsewhere');
            return JSON.stringify({ reading: 'not-yet', account: 'Not committed.', followUp: 'Commit and report.' });
          },
          guard('committed'),
        ],
        async (h) => {
          harness = h;
          const starts = () => h.steps
            .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
            .map(({ step }) => step.exchange);
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(1);
          const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          const { operationId } = operation!;
          // The refused follow-up has not started: no start record, no
          // allowance spent, no place taken on the checkpoint.
          expect(starts()).toEqual([{ operationId, ordinal: 1, allowance: false }]);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toMatchObject({
            operationId,
            exchanges: 1,
            held: { code: 'foreign-change' },
          });
          expect(h.runtime.describe!().lastError).toMatchObject({
            message: "continuation-flow repository check failed before the call's next exchange",
            cause: { code: 'foreign-change' },
          });
          h.git('checkout', '-q', '-');
          expect(await h.runtime.apply!({ actionId: 'reconcile:unresolved-effect', key: 'back', signal: new AbortController().signal }))
            .toMatchObject({ disposition: 'executed' });
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'retry', signal: new AbortController().signal }))
            .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          expect(h.playerCalls).toHaveLength(2);
          // The next exchange takes the next place, none skipped.
          expect(starts()).toEqual([
            { operationId, ordinal: 1, allowance: false },
            { operationId, ordinal: 2, allowance: false },
          ]);
        },
      );
    });

    for (const host of ['racing', 'without its own check'] as const) {
      it(`records no exchange for a follow-up its host refuses as it admits it (${host}), and the next admitted exchange takes its place (call-continuation-16, -22)`, async () => {
        let harness: Harness | undefined;
        let raced = false;
        await withHarness(
          [
            edit(() => harness!.cwd, 'file.txt', 'edited\n', 'Still verifying the edit.', 'session-1'),
            commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
          ],
          [
            () => {
              // Without observe and acquire the runtime makes no check of its
              // own: the host's, as it admits the follow-up, finds the switch.
              if (host !== 'racing') harness!.git('checkout', '-q', '-b', 'elsewhere');
              return JSON.stringify({ reading: 'not-yet', account: 'Not committed.', followUp: 'Commit and report.' });
            },
            guard('committed'),
          ],
          async (h) => {
            harness = h;
            const starts = () => h.steps
              .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
              .map(({ step }) => step.exchange);
            expect((await h.turn('change the file')).outcome).toBe('failed');
            expect(h.playerCalls).toHaveLength(1);
            const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
            const { operationId } = operation!;
            // The follow-up the host refused has not started: no start
            // record and no place taken on the checkpoint.
            expect(starts()).toEqual([{ operationId, ordinal: 1, allowance: false }]);
            expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toMatchObject({
              operationId,
              exchanges: 1,
            });
            h.git('checkout', '-q', '-');
            expect(await h.runtime.apply!({ actionId: 'reconcile:unresolved-effect', key: 'back', signal: new AbortController().signal }))
              .toMatchObject({ disposition: 'executed' });
            expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'retry', signal: new AbortController().signal }))
              .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
            expect(h.playerCalls).toHaveLength(2);
            expect(starts()).toEqual([
              { operationId, ordinal: 1, allowance: false },
              { operationId, ordinal: 2, allowance: false },
            ]);
          },
          createRuntime,
          undefined,
          host === 'racing'
            ? refusingHost(() => {
                // The runtime's own check has passed and released its claim:
                // the branch switches before the host claims the worktree,
                // once, at the follow-up.
                if (raced) return;
                raced = true;
                harness!.git('checkout', '-q', '-b', 'elsewhere');
              })
            : withoutOwnCheck,
        );
      });
    }

    it('saves the position each exchange starts from before its host admits it, the exchange not yet counted and no step recorded (call-continuation-16; recovery-18)', async () => {
      let harness: Harness | undefined;
      const order: string[] = [];
      await withHarness(
        [
          edit(() => harness!.cwd, 'file.txt', 'edited\n', 'Still verifying the edit.', 'session-1'),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
        ],
        [
          notYet('Not committed.', 'Commit and report.'),
          guard('committed'),
        ],
        async (h) => {
          harness = h;
          h.onStep = (step) => {
            if (step.exchange !== undefined && step.result === undefined) {
              order.push(`start ${step.exchange.ordinal}`);
            }
          };
          expect((await h.turn('change the file')).outcome).toBe('terminal');
          expect(h.playerCalls).toHaveLength(2);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          const [operation] = ledger.logicalOperations;
          const { operationId } = operation!;
          // One position per exchange, each counting the exchanges before it.
          expect(h.positions.map(({ position }) => position.recoveryCheckpoint?.call)).toEqual([
            { operationId, exchanges: 0 },
            { operationId, exchanges: 1 },
          ]);
          expect(h.positions.map(({ position }) => position.recoveryCheckpoint?.stateId)).toEqual(['work', 'work']);
          // Saved before the host's ledger took the exchange's boundary and
          // before the exchange's start record.
          expect(h.positions.map(({ boundaries }) => boundaries)).toEqual([0, 1]);
          h.positions.forEach(({ steps }, index) => {
            const ordinal = index + 1;
            const isStart = ({ step }: Harness['steps'][number]) =>
              step.exchange?.ordinal === ordinal && step.result === undefined;
            expect(h.steps.slice(0, steps).some(isStart)).toBe(false);
            expect(h.steps.slice(steps).some(isStart)).toBe(true);
          });
          expect(ledger.boundaries).toHaveLength(2);
          // Each saved position already counts the id its exchange's
          // boundary then takes, so a position restored after that write
          // never issues the id again.
          h.positions.forEach(({ position, boundaries }) => {
            expect(ledger.boundaries[boundaries]!.callId).toBe(
              `player-${position.sequences.playerCall}`,
            );
          });
          expect(ledger.boundaries.map(({ callId }) => callId)).toEqual(['player-1', 'player-2']);
        },
        createRuntime,
        undefined,
        undefined,
        true,
      );
    });

    it("retries a step whose first exchange its host refused as a step entered afresh, the checkpoint naming its call at zero exchanges through export and restore (call-continuation-16; recovery-2, -18)", async () => {
      let harness: Harness | undefined;
      let refusing = true;
      await withHarness(
        [commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
        [guard('committed')],
        async (h) => {
          harness = h;
          // A host that refuses the claim fails the turn as an error.
          await expect(h.turn('change the file')).rejects.toThrow('repository claim is held by another process');
          // The host's refusal fails the turn; the machine parks in its
          // failure state with the step's retry.
          expect(h.runtime.describe!().state.stateId).toBe('failed');
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          // Not started: no player, no exchange recorded, no boundary written.
          expect(h.playerCalls).toHaveLength(0);
          expect(h.steps.filter(({ step }) => step.exchange !== undefined)).toEqual([]);
          expect(h.hostCapabilities.effectLedger.snapshot().boundaries).toEqual([]);
          // The position saved before the refused admission and the
          // checkpoint after the refusal count no exchange.
          expect(h.positions).toHaveLength(1);
          const [saved] = h.positions;
          const operationId = saved!.position.recoveryCheckpoint!.call!.operationId;
          expect(operationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
          expect(saved!.position.recoveryCheckpoint?.call).toEqual({ operationId, exchanges: 0 });
          const snapshot = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
          expect(snapshot.recoveryCheckpoint.call).toEqual({ operationId, exchanges: 0 });
          // recovery-2: a call at zero exchanges is valid, and read back as
          // itself, never as a legacy checkpoint's call.
          await h.restart(JSON.parse(JSON.stringify(snapshot)));
          expect(JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()))).toEqual(snapshot);
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          refusing = false;
          expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'retry', signal: new AbortController().signal }))
            .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          expect(h.playerCalls).toHaveLength(1);
          const [{ prompt, options }] = h.playerCalls as [Harness['playerCalls'][number]];
          // The step's own prompt, no continuation of a call.
          expect(prompt).toContain('Make the commit: change the file');
          expect(prompt).not.toContain(CAPTAIN_FOLLOW_UP_MARK);
          expect(prompt).not.toContain(PLAYER_GO_ON_REQUEST);
          expect(prompt).not.toContain("This step's call already ran");
          expect(options).toEqual({ resume: false });
          const starts = h.steps
            .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
            .map(({ step }) => step.exchange);
          expect(starts).toEqual([{ operationId: expect.any(String), ordinal: 1, allowance: false }]);
          // A call of its own, the refused one continued by nothing.
          expect(starts[0]!.operationId).not.toBe(operationId);
          expect(h.positions.map(({ position }) => position.recoveryCheckpoint?.call)).toEqual([
            { operationId, exchanges: 0 },
            { operationId: starts[0]!.operationId, exchanges: 0 },
          ]);
        },
        createRuntime,
        undefined,
        (capabilities) => {
          const { repository } = capabilities;
          const runExclusive = repository.runExclusive as unknown as (options: unknown) => Promise<unknown>;
          return {
            ...capabilities,
            repository: {
              ...repository,
              // The host refuses the step's first exchange before it writes
              // the exchange's boundary, as a claim held elsewhere would.
              runExclusive: (async (options: unknown) => {
                if (refusing) throw new Error('repository claim is held by another process');
                return await runExclusive.call(repository, options);
              }) as unknown as typeof repository.runExclusive,
            },
          };
        },
        true,
      );
    });

    it("never issues again the call id of a boundary written before a lost exchange's start record, when its step is retried from the position saved before it (call-continuation-16; recovery-18)", async () => {
      let harness: Harness | undefined;
      let lost = false;
      const prepared: string[] = [];
      await withHarness(
        [commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
        [guard('committed')],
        async (h) => {
          harness = h;
          // The process is lost after the host's ledger took the exchange's
          // boundary and before the exchange's start record.
          h.onStep = (step) => {
            if (!lost && step.exchange !== undefined && step.result === undefined) {
              lost = true;
              throw new Error('process lost');
            }
          };
          await expect(h.turn('change the file')).rejects.toThrow('process lost');
          expect(h.playerCalls).toHaveLength(0);
          // The exchange's boundary is on the ledger; its call never started.
          const abandoned = h.hostCapabilities.effectLedger.snapshot().boundaries;
          expect(abandoned).toHaveLength(1);
          const abandonedCallId = abandoned[0]!.callId;
          expect(h.traces.filter(({ type }) => type === 'player.call.started')).toEqual([]);
          // The position saved before the host's ledger took that boundary
          // already counts the id the boundary took.
          expect(h.positions).toHaveLength(1);
          const [saved] = h.positions;
          expect(saved!.boundaries).toBe(0);
          expect(abandonedCallId).toBe(`player-${saved!.position.sequences.playerCall}`);
          expect(saved!.position.recoveryCheckpoint?.call).toEqual({
            operationId: expect.any(String),
            exchanges: 0,
          });
          // A reopened host restores that saved position, bound as the shell
          // binds it to the ledger as it stands: the ledger itself, and the
          // attempt that wrote the boundaries after the position's prefix
          // (bin/run.js, recovery-27). Nothing the lost process journaled
          // after the position landed.
          const ledgerNow = h.hostCapabilities.effectLedger.snapshot();
          const position = JSON.parse(JSON.stringify({
            ...saved!.position,
            effectLedger: ledgerNow,
            failedEffectAttempt: { boundaryPrefix: 0, attemptId: abandoned[0]!.attemptId },
          })) as PlaybookRuntimeSnapshot;
          h.steps.splice(saved!.steps);
          await h.restart(JSON.parse(JSON.stringify(position)));
          const exported = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
          expect(exported).toEqual(position);
          // Beyond those ledger-bound fields, the saved position exactly.
          const { effectLedger: _l, failedEffectAttempt: _f, ...kept } = exported;
          const { effectLedger: _sl, failedEffectAttempt: _sf, ...savedKept } = saved!.position;
          expect(kept).toEqual(savedKept);
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'retry', signal: new AbortController().signal }))
            .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          // The player is called once, with the step's own prompt.
          expect(h.playerCalls).toHaveLength(1);
          expect(prepared).toEqual(['work']);
          const [{ prompt, options }] = h.playerCalls as [Harness['playerCalls'][number]];
          expect(prompt).toContain('Make the commit: change the file');
          expect(prompt).not.toContain(CAPTAIN_FOLLOW_UP_MARK);
          expect(prompt).not.toContain(PLAYER_GO_ON_REQUEST);
          expect(prompt).not.toContain("This step's call already ran");
          expect(options).toEqual({ resume: false });
          // The retry's boundary takes another call id; none is shared.
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries).toHaveLength(2);
          const retried = ledger.boundaries[1]!;
          expect(retried.callId).not.toBe(abandonedCallId);
          const callIds = ledger.boundaries.map(({ callId }) => callId);
          expect(new Set(callIds).size).toBe(callIds.length);
          expect(callIds).toEqual(['player-1', 'player-2']);
          // The retry's only start carries its own boundary's call id.
          const started = h.traces.filter(({ type }) => type === 'player.call.started');
          expect(started.map(({ callId }) => callId)).toEqual([retried.callId]);
          const head = h.git('rev-parse', 'HEAD');
          expect(retried.physicalReceipt).toMatchObject({ classification: 'one-descendant-commit', commitOid: head });
          // troubleshooting-4: the run record pairs the retry's start with
          // its own boundary, so the step's line carries the retry's commit.
          const index = createRunRecordIndex();
          index.add({
            entries: h.traces.map((payload, i) => ({
              seq: i + 1,
              record: { type: 'captain_telemetry', topic: 'playbook.trace', payload },
            })),
          });
          const outline = renderRunOutline(scopeRun(index, h.traces[0]!.rootSessionId), {
            ledger,
            quote: (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(),
          });
          const branch = h.git('rev-parse', '--abbrev-ref', 'HEAD');
          const line = outline?.split('\n').find((text) => text.includes('Make the step commit'));
          expect(line).toContain(`commits ✓ ${head} ⎇ ${branch}`);
        },
        createRuntime,
        undefined,
        (capabilities) => ({
          ...capabilities,
          preparePlayerEntry: async ({ sourceStateId }: { sourceStateId: string }) => {
            prepared.push(sourceStateId);
          },
        }),
        true,
      );
    });

    // call-continuation-16: hosts that note what was saved when the runtime
    // asks them to continue a call bound on a `deferred` question.
    const watchingContinue =
      (seen: (options: { mode: string }) => void) =>
      (capabilities: Harness['hostCapabilities']): Harness['hostCapabilities'] => {
        const { repository } = capabilities;
        const runDeferred = repository.runDeferred as unknown as (options: { mode: string }) => Promise<unknown>;
        return {
          ...capabilities,
          repository: {
            ...repository,
            runDeferred: (async (options: { mode: string }) => {
              seen(options);
              return await runDeferred.call(repository, options);
            }) as unknown as typeof repository.runDeferred,
          },
        };
      };
    const askAfterEdit = (cwd: () => string): PlayerScript => async () => {
      await writeFile(join(cwd(), 'file.txt'), 'edited\n');
      return { status: 'ok', finalText: 'Should I commit the edit?', resumeToken: 'session-1' };
    };

    it("saves the position the exchange of Boss's answer to a deferred question starts from before its host's ledger takes that exchange's boundary, its call id already counted (call-continuation-16; recovery-18)", async () => {
      let harness: Harness | undefined;
      const atContinue: Array<{ positions: number; boundaries: number; bound: boolean }> = [];
      await withHarness(
        [
          askAfterEdit(() => harness!.cwd),
          () => ({ status: 'ok', finalText: 'Still verifying before the commit.', resumeToken: 'session-1' }),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
        ],
        [guard('needsBossReply'), notYet('Not committed.', FOLLOW_UP), guard('committed')],
        async (h) => {
          harness = h;
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          const [bound] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          expect(bound!.pendingQuestion?.question).toBe('Should I commit the edit?');
          const atAnswer = h.positions.length;
          expect((await h.turn('Yes, commit it.')).outcome).toBe('terminal');
          // The host is asked to continue the call twice: for the exchange
          // Boss's answer starts, and for the Captain's follow-up of that
          // call, kept on its baseline.
          expect(atContinue).toHaveLength(2);
          // One position was saved after Boss's answer was submitted and
          // before the host was asked to continue: its ledger then still held
          // the question bound and no boundary of the answer's exchange.
          expect(atContinue[0]).toEqual({ positions: atAnswer + 1, boundaries: 1, bound: true });
          const early = h.positions[atAnswer]!;
          expect(early.boundaries).toBe(1);
          expect(early.position.effectLedger.boundaries).toHaveLength(1);
          expect(early.position.effectLedger.logicalOperations[0]!.pendingQuestion?.question)
            .toBe('Should I commit the edit?');
          // No start record of the answer's exchange before it, one after.
          const isAnswerStart = ({ step }: Harness['steps'][number]) =>
            step.exchange?.ordinal === 2 && step.result === undefined;
          expect(h.steps.slice(0, early.steps).some(isAnswerStart)).toBe(false);
          expect(h.steps.slice(early.steps).some(isAnswerStart)).toBe(true);
          // Its checkpoint names the open call, at the asking exchange.
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          const [operation] = ledger.logicalOperations;
          expect(operation!.operationId).toBe(bound!.operationId);
          expect(operation!.pendingQuestion).toBeUndefined();
          expect(early.position.recoveryCheckpoint?.call).toEqual({
            operationId: bound!.operationId,
            exchanges: 1,
          });
          // The id the answer's boundary takes is already counted in it.
          expect(ledger.boundaries).toHaveLength(3);
          expect(ledger.boundaries[1]!.logicalOperationId).toBe(bound!.operationId);
          expect(ledger.boundaries[1]!.callId).toBe(`player-${early.position.sequences.playerCall}`);
          // A later boundary takes a higher id; none is issued twice.
          const numbers = ledger.boundaries.map(({ callId }) => Number(/^player-(\d+)$/.exec(callId)![1]));
          expect(numbers).toEqual([1, 2, 3]);
          expect(numbers[2]!).toBeGreaterThan(early.position.sequences.playerCall);
          // Every position, in order: before the first exchange, before the
          // host's write for the answer's exchange, after it, and before the
          // follow-up's.
          expect(h.positions.map(({ boundaries }) => boundaries)).toEqual([0, 1, 2, 2]);
          expect(h.positions.map(({ position }) => position.sequences.playerCall)).toEqual([1, 2, 2, 3]);
          expect(atContinue[1]).toEqual({ positions: 4, boundaries: 2, bound: false });
        },
        createDeferredRuntime,
        undefined,
        watchingContinue((options) => {
          if (options.mode !== 'continue') return;
          const ledger = harness!.hostCapabilities.effectLedger.snapshot();
          atContinue.push({
            positions: harness!.positions.length,
            boundaries: ledger.boundaries.length,
            bound: ledger.logicalOperations.some(({ pendingQuestion }) => pendingQuestion !== undefined),
          });
        }),
        true,
      );
    });

    // call-continuation-16; recovery-18, -27: the process is lost after the
    // host's ledger took the boundary of the exchange Boss's answer to a
    // `deferred` question starts and consumed the bound question, at that
    // exchange's start record. A reopened host restores a saved position bound
    // to the ledger as it stands, as bin/run.js binds it.
    for (const which of ['before', 'after'] as const) {
      it(`restores the position saved ${which} the host's write for Boss's answer to a deferred question, after a loss at that exchange's start record (call-continuation-16; recovery-18)`, async () => {
        let harness: Harness | undefined;
        let lost = false;
        await withHarness(
          [
            askAfterEdit(() => harness!.cwd),
            commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
          ],
          [guard('needsBossReply'), guard('committed')],
          async (h) => {
            harness = h;
            expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
            const atAnswer = h.positions.length;
            h.onStep = (step) => {
              if (!lost && step.exchange?.ordinal === 2 && step.result === undefined) {
                lost = true;
                throw new Error('process lost');
              }
            };
            const failed = await h.turn('Yes, commit it.');
            expect(failed.outcome).toBe('failed');
            expect(h.playerCalls).toHaveLength(1);
            // The answer's boundary is on the ledger and the question's
            // binding consumed; the host completed the boundary unchanged.
            const ledgerNow = h.hostCapabilities.effectLedger.snapshot();
            expect(ledgerNow.boundaries.map(({ callId }) => callId)).toEqual(['player-1', 'player-2']);
            expect(ledgerNow.boundaries[1]!.physicalReceipt?.classification).toBe('unchanged');
            expect(ledgerNow.boundaries[1]).not.toHaveProperty('semanticCandidate');
            const [operation] = ledgerNow.logicalOperations;
            expect(operation!.boundaryIds).toHaveLength(2);
            expect(operation!.pendingQuestion).toBeUndefined();
            expect(h.positions).toHaveLength(atAnswer + 2);
            const saved = h.positions[atAnswer + (which === 'before' ? 0 : 1)]!;
            expect(saved.boundaries).toBe(which === 'before' ? 1 : 2);
            expect(ledgerNow.boundaries[1]!.callId).toBe(`player-${saved.position.sequences.playerCall}`);
            expect(saved.position.recoveryCheckpoint?.call).toEqual({
              operationId: operation!.operationId,
              exchanges: 1,
            });
            const prefix = saved.position.failedEffectAttempt!.boundaryPrefix;
            expect(prefix).toBe(1);
            const position = JSON.parse(JSON.stringify({
              ...saved.position,
              effectLedger: ledgerNow,
              failedEffectAttempt: {
                boundaryPrefix: prefix,
                attemptId: ledgerNow.boundaries.find(({ sequence }) => sequence > prefix)!.attemptId,
              },
            })) as PlaybookRuntimeSnapshot;
            h.steps.splice(saved.steps);
            await h.restart(JSON.parse(JSON.stringify(position)));
            expect(JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()))).toEqual(position);
            const restored = h.runtime.describe!();
            // At the failure state on the step that asked, as a step the
            // process stopped in.
            expect(restored.state.stateId).toBe('failed');
            expect(restored.lastError).toMatchObject({ name: 'InterruptedStep' });
            expect(position.recoveryCheckpoint?.stateId).toBe('work');
            expect(position.pendingBossQuestions).toEqual([]);
            if (which === 'before') {
              // Saved before Boss's answer was accepted: the checkpoint is the
              // asking exchange's and holds no Boss exchange. The consumed
              // binding leaves the call's operation unresolved, with no retry.
              expect(position.recoveryCheckpoint?.prompt).not.toContain('Boss ⟶');
              expect(position).not.toHaveProperty('bossExchanges');
              expect(restored.actions).toEqual([
                {
                  id: 'reconcile:unresolved-effect',
                  label: 'Retry unresolved effect reconciliation',
                  standing: 'no-op',
                  reason: 'receipt-complete',
                },
                { id: 'abandon:unresolved-effect', label: 'Abandon unresolved workflow attempt', standing: 'ready' },
              ]);
              expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([
                { kind: 'logical-operation', operationId: operation!.operationId },
              ]);
              expect(await h.runtime.apply!({ actionId: 'reconcile:unresolved-effect', key: 'reconcile', signal: new AbortController().signal }))
                .toMatchObject({ disposition: 'executed', run: { outcome: 'no-action' } });
              expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
                'reconcile:unresolved-effect',
                'abandon:unresolved-effect',
              ]);
              expect(h.playerCalls).toHaveLength(1);
              return;
            }
            // Saved after Boss's answer was accepted: the checkpoint carries
            // the answer, and the retry continues the call.
            expect(position.bossExchanges).toEqual([
              { question: 'Should I commit the edit?', reply: 'Yes, commit it.' },
            ]);
            expect(restored.actions.map(({ id }) => id)).toEqual(['retry:START']);
            expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
            expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'retry', signal: new AbortController().signal }))
              .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
            expect(h.playerCalls).toHaveLength(2);
            const retried = h.playerCalls[1]!;
            expect(retried.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
            expect(retried.prompt).toContain('Boss ⟶\nYes, commit it.');
            expect(retried.prompt).toContain(PLAYER_GO_ON_REQUEST);
            // The retry is the call's next exchange under its identity, its
            // boundary under an id never issued before.
            const ledger = h.hostCapabilities.effectLedger.snapshot();
            expect(ledger.boundaries.map(({ callId }) => callId)).toEqual(['player-1', 'player-2', 'player-3']);
            const { started } = playerPairs(h.traces);
            expect(started.map(({ callId }) => callId)).toEqual(['player-1', 'player-3']);
            expect(started.map(callOf)).toEqual([operation!.operationId, operation!.operationId]);
            expect(
              h.steps
                .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
                .map(({ step }) => step.exchange),
            ).toEqual([
              { operationId: operation!.operationId, ordinal: 1, allowance: false },
              { operationId: operation!.operationId, ordinal: 2, allowance: false },
            ]);
          },
          createDeferredRuntime,
          undefined,
          undefined,
          true,
        );
      });
    }

    it('parks the call open, its operation never closed, when a follow-up exchange of a kept call fails (call-continuation-14)', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          edit(() => harness!.cwd, 'file.txt', 'edited\n', 'Still verifying the edit.', 'session-1'),
          async () => ({ status: 'error', error: 'The player process exited.' }),
        ],
        [notYet('The edit is not committed yet.', FOLLOW_UP)],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(2);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries).toHaveLength(2);
          const [operation] = ledger.logicalOperations;
          expect(operation!.boundaryIds).toEqual(ledger.boundaries.map(({ boundaryId }) => boundaryId));
          expect(operation!.logicalReceipt).toBeUndefined();
          // The stopped exchange passed its check, so the call parks open:
          // its retry is advertised and no unresolved effect is listed.
          expect(ledger.boundaries.map(({ check }) => check)).toEqual(['passed', 'passed']);
          expect(h.runtime.describe!().lastError?.cause?.code).toBe('player-failed');
          expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
            'retry:START',
          ]);
        },
      );
    });

    it("tells a new session the step, what the call already did and the follow-up, with the original baseline's pre-existing changes", async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          edit(() => harness!.cwd, 'file.txt', 'edited\n', 'Edited; still verifying.'),
          async () => {
            harness!.git('add', 'file.txt');
            harness!.git('commit', '-qm', 'the step');
            return { status: 'ok', finalText: 'Committed the edit.' };
          },
        ],
        [notYet('The edit is not committed.', 'Commit the edit and report.'), guard('committed')],
        async (h) => {
          harness = h;
          const result = await h.turn('change the file');
          expect(result.outcome).toBe('terminal');
          const [first, second] = h.playerCalls;
          expect(first!.options).toEqual({ resume: false });
          expect(second!.options).toEqual({ resume: false, continuedCall: true });
          expect(first!.prompt).toContain('> - untracked: notes.txt');
          expect(second!.prompt).toBe(
            [
              first!.prompt,
              playerReceiptAccount(1, [], true),
              `${CAPTAIN_FOLLOW_UP_MARK}\nCommit the edit and report.`,
            ].join('\n\n'),
          );
          expect(second!.prompt).not.toContain('file.txt');
          expect(playerReceiptAccount(1, [], true)).toBe(
            "This step's call already ran 1 exchange(s) with you in an earlier session. The repository shows it made no new commit and left some work uncommitted. What the step does outside the repository may already have been done; do not repeat it.",
          );
          expect(playerReceiptAccount(2, ['a1', 'b2'], false)).toContain('it made commits a1, b2 and left no work uncommitted.');
          expect(playerReceiptAccount(2, { from: 'a1', to: 'b2' }, true)).toContain('it made a HEAD move from a1 to b2 and left some work uncommitted.');
        },
        createRuntime,
        async (cwd) => {
          await writeFile(join(cwd, 'notes.txt'), 'Boss notes\n');
        },
      );
    });
  });
  describe('a call parked open and continued (call-continuation-12 to -16)', () => {
    const partialEdits = (cwd: () => string): PlayerScript => {
      let edits = 0;
      return async () => {
        edits += 1;
        await writeFile(join(cwd(), 'partial.txt'), `partial ${edits}\n`);
        return { status: 'ok', finalText: 'Still working; partial edits are in place.', resumeToken: 'session-1' };
      };
    };
    const SPENT = 'Still not committed after two follow-ups.';
    const parkSpent = (h: Harness) => h.turn('change the file');
    const parkedJudges = (): JudgeScript[] => [
      notYet('The edits are not committed.', 'Commit the edits and report.'),
      notYet('The edits are not committed.', 'Commit the edits and report.'),
      notYet(SPENT, 'Commit the edits and report.'),
    ];
    const exchangeSteps = (h: Harness) =>
      h.steps.filter(({ step }) => step.exchange !== undefined);

    it('journals each exchange before it starts with the allowance it spends, at most two by the Captain in a turn, and parks the call open (call-continuation-12, -14, -16)', async () => {
      let harness: Harness | undefined;
      const order: string[] = [];
      const partial = partialEdits(() => harness!.cwd);
      await withHarness(
        [
          async (...args) => { order.push('player'); return partial(...args); },
          async (...args) => { order.push('player'); return partial(...args); },
          async (...args) => { order.push('player'); return partial(...args); },
        ],
        parkedJudges(),
        async (h) => {
          harness = h;
          h.onStep = (step) => { if (step.exchange !== undefined) order.push(step.result === undefined ? 'start' : 'result'); };
          const result = await parkSpent(h);
          expect(result.outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(3);
          expect(order).toEqual(['start', 'player', 'result', 'start', 'player', 'result', 'start', 'player', 'result']);
          const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          const starts = exchangeSteps(h).filter(({ step }) => step.result === undefined);
          expect(starts.map(({ step }) => step.exchange)).toEqual([
            { operationId: operation!.operationId, ordinal: 1, allowance: false },
            { operationId: operation!.operationId, ordinal: 2, allowance: true },
            { operationId: operation!.operationId, ordinal: 3, allowance: true },
          ]);
          // Each start carries the position with the call on the checkpoint.
          expect(starts.map(({ position }) => position?.recoveryCheckpoint?.call)).toEqual([
            { operationId: operation!.operationId, exchanges: 1 },
            { operationId: operation!.operationId, exchanges: 2 },
            { operationId: operation!.operationId, exchanges: 3 },
          ]);
          const results = exchangeSteps(h).filter(({ step }) => step.result !== undefined);
          expect(results.map(({ step }) => step.result)).toEqual([
            { exchange: 'not-yet', account: 'The edits are not committed.' },
            { exchange: 'not-yet', account: 'The edits are not committed.' },
            { exchange: 'not-yet', account: SPENT },
          ]);
          // Parked open: its continuation and no reconciliation.
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toEqual({
            operationId: operation!.operationId,
            exchanges: 3,
          });
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
          // An automatic continuation is refused once the allowance is spent.
          const refused = await h.runtime.apply!({
            actionId: 'retry:START',
            key: 'automatic-spent',
            signal: new AbortController().signal,
            automatic: true,
          });
          expect(refused).toMatchObject({ disposition: 'rejected' });
          expect(h.playerCalls).toHaveLength(3);
        },
      );
    });

    for (const restart of [false, true]) {
      it(`continues a parked call as its next exchange under the same operation on the same session, the reading told how many exchanges it leaves out (call-continuation-15, -16, -8; ${restart ? 'restored' : 'live'})`, async () => {
        let harness: Harness | undefined;
        await withHarness(
          [
            partialEdits(() => harness!.cwd),
            partialEdits(() => harness!.cwd),
            partialEdits(() => harness!.cwd),
            commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edits.'),
          ],
          [...parkedJudges(), guard('committed')],
          async (h) => {
            harness = h;
            await parkSpent(h);
            const [parked] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
            if (restart) await h.restart();
            expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
            const receipt = await h.runtime.apply!({
              actionId: 'retry:START',
              key: 'continue',
              signal: new AbortController().signal,
            });
            expect(receipt).toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
            expect(h.playerCalls).toHaveLength(4);
            const continued = h.playerCalls[3]!;
            // The same session, without the step's prompt again, the kept
            // account as the Captain's follow-up.
            expect(continued.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
            expect(continued.prompt).not.toContain('Make the commit: change the file');
            expect(continued.prompt.endsWith(`${CAPTAIN_FOLLOW_UP_MARK}\n${SPENT}`)).toBe(true);
            // Boss's selection opens a turn: its exchange spends no allowance.
            const start = exchangeSteps(h).filter(({ step }) => step.result === undefined).at(-1)!;
            expect(start.step.exchange).toEqual({
              operationId: parked!.operationId,
              ordinal: 4,
              allowance: false,
            });
            // The reading keeps the step's instruction and counts the earlier
            // turn's exchanges among those it leaves out.
            const reading = h.judgePrompts.at(-1)!;
            expect(reading).toContain('Make the commit: change the file');
            expect(reading).toContain("This call's exchanges, in order (4 so far;");
            expect(reading).toContain('3 earlier exchange(s) of this call are left out.');
            expect(reading).toContain(`The account this call kept when it last stopped:\n\n${fenced(SPENT)}`);
            // The operation closes on the cumulative receipt.
            const ledger = h.hostCapabilities.effectLedger.snapshot();
            expect(ledger.logicalOperations).toHaveLength(1);
            const [operation] = ledger.logicalOperations;
            expect(operation!.operationId).toBe(parked!.operationId);
            expect(operation!.boundaryIds).toHaveLength(4);
            expect(operation!.logicalReceipt).toMatchObject({ classification: 'one-descendant-commit' });
            expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
          },
        );
      });
    }

    it('carries a selected follow-up and refuses a blank one or one on an action that continues no call', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          partialEdits(() => harness!.cwd),
          partialEdits(() => harness!.cwd),
          partialEdits(() => harness!.cwd),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edits.'),
        ],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          harness = h;
          await parkSpent(h);
          const signal = new AbortController().signal;
          for (const followUp of ['', '   ']) {
            expect(await h.runtime.apply!({ actionId: 'retry:START', key: `blank-${followUp.length}`, signal, followUp }))
              .toMatchObject({ disposition: 'rejected' });
          }
          expect(h.playerCalls).toHaveLength(3);
          const receipt = await h.runtime.apply!({
            actionId: 'retry:START',
            key: 'with-follow-up',
            signal,
            followUp: 'Commit the partial edits now.',
          });
          expect(receipt).toMatchObject({ disposition: 'executed' });
          expect(h.playerCalls[3]!.prompt.endsWith(
            `${CAPTAIN_FOLLOW_UP_MARK}\nCommit the partial edits now.`,
          )).toBe(true);
        },
      );
    });

    it('lets automatic recovery continue a stopped call within its allowance, opening a turn on Boss\'s selection, and never one no outcome can fit (call-continuation-12, -13)', async () => {
      let harness: Harness | undefined;
      const crash = async (): Promise<PlayerResult> => ({ status: 'error', error: 'The player process exited.' });
      await withHarness(
        [
          crash,
          crash,
          crash,
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.'),
        ],
        [guard('committed')],
        async (h) => {
          harness = h;
          const signal = new AbortController().signal;
          expect((await h.turn('change the file')).outcome).toBe('failed');
          for (const key of ['automatic-1', 'automatic-2']) {
            expect(await h.runtime.apply!({ actionId: 'retry:START', key, signal, automatic: true }))
              .toMatchObject({ disposition: 'failed', run: { outcome: 'failed' } });
          }
          expect(h.playerCalls).toHaveLength(3);
          // Each automatic continuation's exchange spent the allowance.
          expect(
            exchangeSteps(h)
              .filter(({ step }) => step.result === undefined)
              .map(({ step }) => [step.exchange!.ordinal, step.exchange!.allowance]),
          ).toEqual([[1, false], [2, true], [3, true]]);
          expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'automatic-3', signal, automatic: true }))
            .toMatchObject({ disposition: 'rejected' });
          expect(h.playerCalls).toHaveLength(3);
          // Boss's own selection opens a turn and continues the call.
          expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'boss', signal }))
            .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          expect(h.playerCalls).toHaveLength(4);
          expect(h.playerCalls[3]!.prompt.endsWith(`${CAPTAIN_FOLLOW_UP_MARK}\n${PLAYER_GO_ON_REQUEST}`)).toBe(true);
        },
      );
    });

    // call-continuation-10: a player that keeps its session across the steps
    // of a run holds a token from an earlier call when this call starts, so
    // an exchange that returned no reply leaves nothing to show that session
    // received the step's prompt.
    describe('after an exchange that returned no reply (call-continuation-10)', () => {
      const asks = (): PlayerResult => ({
        status: 'ok',
        finalText: 'Should the file keep its name?',
        resumeToken: 'session-1',
      });
      const lost = {
        errored: { status: 'error' as const, error: 'The adapter failed before the provider answered.' },
        aborted: { status: 'aborted' as const },
      };
      /**
       * The call's first exchange asks Boss and leaves the player its session;
       * Boss's answer continues the call, and that, its second exchange,
       * returns no reply (call-continuation-16).
       */
      const parkWithoutReply = async (h: Harness): Promise<string> => {
        expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
        expect((await h.turn('Keep it.')).outcome).toBe('failed');
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
        const [asking, unanswered] = exchangeSteps(h)
          .filter(({ step }) => step.result === undefined)
          .map(({ step }) => step.exchange!);
        expect(unanswered).toEqual({ operationId: asking!.operationId, ordinal: 2, allowance: false });
        return asking!.operationId;
      };
      const STEP = 'Make the commit: change the file';

      for (const [label, result] of Object.entries(lost)) {
        for (const restart of [false, true]) {
          it(`gives the step's prompt again on the resumed session when the retry continues a call whose exchange ${label} (${restart ? 'restored' : 'live'})`, async () => {
            let harness: Harness | undefined;
            await withHarness(
              [asks, () => result, commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
              [guard('needsBossReply'), guard('committed')],
              async (h) => {
                harness = h;
                const operationId = await parkWithoutReply(h);
                if (restart) await h.restart();
                expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
                const from = h.traces.length;
                expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'retry', signal: new AbortController().signal }))
                  .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
                expect(h.playerCalls).toHaveLength(3);
                const continued = h.playerCalls[2]!;
                // The call's next exchange, on the player's own session.
                expect(exchangeSteps(h).filter(({ step }) => step.result === undefined).at(-1)!.step.exchange)
                  .toEqual({ operationId, ordinal: 3, allowance: false });
                expect(continued.options).toEqual({ resume: 'session-1' });
                // As on a new session: the step's composed prompt, the
                // receipt's account, then the go-on request.
                expect(continued.prompt).toContain(STEP);
                expect(continued.prompt.endsWith(
                  [playerReceiptAccount(2, [], false), `${CAPTAIN_FOLLOW_UP_MARK}\n${PLAYER_GO_ON_REQUEST}`].join('\n\n'),
                )).toBe(true);
                expect(continued.prompt.indexOf(STEP)).toBeLessThan(
                  continued.prompt.indexOf(CAPTAIN_FOLLOW_UP_MARK),
                );
                // The trace records the prompt sent.
                const started = h.traces.slice(from).filter(({ type }) => type === 'player.call.started');
                expect(started.map(({ payload }) => (payload as { prompt?: string }).prompt)).toEqual([continued.prompt]);
              },
            );
          });
        }
      }

      it("gives the step's prompt before Boss's words routed to such a call, on the resumed session (call-continuation-11)", async () => {
        let harness: Harness | undefined;
        const WORDS = 'Commit the change as it is.';
        await withHarness(
          [asks, () => lost.errored, commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
          [guard('needsBossReply'), guard('committed')],
          async (h) => {
            harness = h;
            await parkWithoutReply(h);
            h.classify = () => '{"type":"CONTINUE_CALL"}';
            expect((await h.turn(WORDS)).outcome).toBe('terminal');
            const continued = h.playerCalls[2]!;
            expect(continued.options).toEqual({ resume: 'session-1' });
            expect(continued.prompt).toContain(STEP);
            expect(continued.prompt.endsWith(
              [playerReceiptAccount(2, [], false), `Boss ⟶\n${WORDS}`].join('\n\n'),
            )).toBe(true);
            expect(continued.prompt).not.toContain(CAPTAIN_FOLLOW_UP_MARK);
          },
        );
      });

      // The other row: an exchange that returned a reply, empty or read as one
      // no outcome can fit, is followed on the player's own session without
      // the step's prompt again.
      it.each([
        {
          reply: 'empty',
          players: [
            (): PlayerResult => ({ status: 'ok', finalText: ' ', resumeToken: 'session-1' }),
            (): PlayerResult => ({ status: 'ok', finalText: ' ', resumeToken: 'session-1' }),
          ],
          judges: [] as JudgeScript[],
          followUp: PLAYER_GO_ON_REQUEST,
        },
        {
          reply: 'none-can-fit',
          players: [(): PlayerResult => ({ status: 'ok', finalText: 'I cannot tell which outcome this is.', resumeToken: 'session-1' })],
          judges: [() => JSON.stringify({ reading: 'none-can-fit', account: 'No declared outcome fits this step.' })],
          followUp: 'No declared outcome fits this step.',
        },
      ])('gives no second copy of the step\'s prompt after an exchange whose reply was $reply', async ({ players, judges, followUp }) => {
        let harness: Harness | undefined;
        await withHarness(
          [...players, commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
          [...judges, guard('committed')],
          async (h) => {
            harness = h;
            expect((await h.turn('change the file')).outcome).toBe('failed');
            expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'retry', signal: new AbortController().signal }))
              .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
            const continued = h.playerCalls.at(-1)!;
            expect(continued.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
            expect(continued.prompt).toBe(`${ROLE_BLOCK}\n\n${CAPTAIN_FOLLOW_UP_MARK}\n${followUp}`);
          },
        );
      });
    });

    it('refuses automatic recovery for a call no outcome can fit and accepts Boss\'s selection (call-continuation-13)', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          partialEdits(() => harness!.cwd),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.'),
        ],
        [
          () => JSON.stringify({ reading: 'none-can-fit', account: 'No declared outcome fits this step.' }),
          guard('committed'),
        ],
        async (h) => {
          harness = h;
          const signal = new AbortController().signal;
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'automatic', signal, automatic: true }))
            .toMatchObject({ disposition: 'rejected' });
          expect(h.playerCalls).toHaveLength(1);
          expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'boss', signal }))
            .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          expect(h.playerCalls[1]!.prompt.endsWith(
            `${CAPTAIN_FOLLOW_UP_MARK}\nNo declared outcome fits this step.`,
          )).toBe(true);
        },
      );
    });

    it('completes the bound operation by the assessment of the saved result of the call\'s only exchange (call-continuation-15)', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
        [
          () => { throw new Error('ECONNRESET: judge down'); },
          guard('committed'),
        ],
        async (h) => {
          harness = h;
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
            'retry:adjudication',
            'retry:START',
          ]);
          const [bound] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          expect(bound!.logicalReceipt).toBeUndefined();
          expect(await h.runtime.apply!({ actionId: 'retry:adjudication', key: 'assess', signal: new AbortController().signal }))
            .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          expect(h.playerCalls).toHaveLength(1);
          const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          expect(operation!.operationId).toBe(bound!.operationId);
          expect(operation!.logicalReceipt).toMatchObject({ classification: 'one-descendant-commit' });
          expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
        },
      );
    });

    it('validates the call on the checkpoint and reads a legacy checkpoint without one from the open operation (call-continuation-16)', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          partialEdits(() => harness!.cwd),
          partialEdits(() => harness!.cwd),
          partialEdits(() => harness!.cwd),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edits.'),
        ],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          harness = h;
          await parkSpent(h);
          const snapshot = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
          const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          for (const call of [
            { operationId: operation!.operationId, exchanges: -1 },
            { operationId: operation!.operationId, exchanges: 1.5 },
            { operationId: 'not-a-uuid', exchanges: 1 },
            { operationId: operation!.operationId },
            { operationId: operation!.operationId, exchanges: 1, extra: true },
          ]) {
            const invalid = JSON.parse(JSON.stringify(snapshot));
            invalid.recoveryCheckpoint.call = call;
            await expect(h.restart(invalid)).rejects.toThrow(/call/);
          }
          const legacy = JSON.parse(JSON.stringify(snapshot));
          delete legacy.recoveryCheckpoint.call;
          await h.restart(legacy);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toEqual({
            operationId: operation!.operationId,
            exchanges: 3,
          });
          expect(await h.runtime.apply!({ actionId: 'retry:START', key: 'legacy', signal: new AbortController().signal }))
            .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
          expect(h.playerCalls[3]!.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
          const [closed] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          expect(closed!.operationId).toBe(operation!.operationId);
          expect(closed!.logicalReceipt).toBeDefined();
        },
      );
    });
  });

  describe("Boss's own words routed to a call parked open (call-continuation-11)", () => {
    const WORDS = 'Commit the partial edits as they are.';
    const CONTINUE = '{"type":"CONTINUE_CALL"}';
    const partialEdits = (cwd: () => string, resumeToken?: string): PlayerScript => {
      let edits = 0;
      return async () => {
        edits += 1;
        await writeFile(join(cwd(), 'partial.txt'), `partial ${edits}\n`);
        return {
          status: 'ok',
          finalText: 'Still working; partial edits are in place.',
          ...(resumeToken === undefined ? {} : { resumeToken }),
        };
      };
    };
    const nothing = (text: string): PlayerScript => () => ({
      status: 'ok',
      finalText: text,
      resumeToken: 'session-1',
    });
    const SPENT = 'Still not committed after two follow-ups.';
    const parkedJudges = (): JudgeScript[] => [
      notYet('Not done.', 'Finish and report.'),
      notYet('Not done.', 'Finish and report.'),
      notYet(SPENT, 'Finish and report.'),
    ];
    const exchangeStarts = (h: Harness) =>
      h.steps
        .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
        .map(({ step }) => step.exchange!);
    const turnTraces = (h: Harness, from: number) => h.traces.slice(from).map(({ type }) => type);

    for (const restart of [false, true]) {
      it(`delivers Boss's words unchanged as the next exchange of the call kept on its baseline, on its session, and accepts the outcome on the cumulative receipt (${restart ? 'restored' : 'live'})`, async () => {
        let harness: Harness | undefined;
        await withHarness(
          [
            partialEdits(() => harness!.cwd, 'session-1'),
            partialEdits(() => harness!.cwd, 'session-1'),
            partialEdits(() => harness!.cwd, 'session-1'),
            commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edits.'),
          ],
          [...parkedJudges(), guard('committed')],
          async (h) => {
            harness = h;
            expect((await h.turn('change the file')).outcome).toBe('failed');
            const [parked] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
            if (restart) await h.restart();
            expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
            h.classify = () => CONTINUE;
            const from = h.traces.length;
            const result = await h.turn(WORDS);
            expect(result.outcome).toBe('terminal');
            // The classifier named the call and offered its continuation and
            // no fresh directive: the call's operation is open.
            const classifier = h.classifierPrompts.at(-1)!;
            expect(classifier).toContain('Current state: failed');
            expect(classifier).toContain('Call parked open: Make the step commit');
            expect(classifier).toContain('- { "type": "CONTINUE_CALL" }');
            expect(classifier).not.toContain('"type": "START"');
            expect(classifier).not.toContain('BOSS_REPLY');
            expect(classifier).not.toContain('Pending');
            // One further exchange of the same call: Boss's, spending nothing.
            expect(h.playerCalls).toHaveLength(4);
            const continued = h.playerCalls[3]!;
            expect(continued.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
            expect(continued.prompt).toBe(`${ROLE_BLOCK}\n\nBoss ⟶\n${WORDS}`);
            expect(exchangeStarts(h).at(-1)).toEqual({
              operationId: parked!.operationId,
              ordinal: 4,
              allowance: false,
            });
            // No re-entry of the step: one player call in the turn, before the
            // outcome, an ordinary Boss turn with the classifier between.
            const types = turnTraces(h, from);
            expect(types[0]).toBe('boss.input.received');
            expect(types.at(-1)).toBe('boss.input.settled');
            expect(types.filter((type) => type === 'player.call.started')).toHaveLength(1);
            expect(types.indexOf('player.call.started')).toBeLessThan(types.indexOf('outcome.accepted'));
            expect(types.some((type) => type.startsWith('apply.'))).toBe(false);
            const ledger = h.hostCapabilities.effectLedger.snapshot();
            expect(ledger.logicalOperations).toHaveLength(1);
            const [operation] = ledger.logicalOperations;
            expect(operation!.operationId).toBe(parked!.operationId);
            expect(operation!.boundaryIds).toHaveLength(4);
            expect(operation!.logicalReceipt).toMatchObject({ classification: 'one-descendant-commit' });
            expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
            // The reading heard Boss's words to the call.
            expect(h.judgePrompts.at(-1)).toContain(`Boss ⟶\n${WORDS}`);
          },
        );
      });
    }

    it("delivers Boss's words on a new session after the step's prompt and the receipt's account (call-continuation-15)", async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          partialEdits(() => harness!.cwd),
          partialEdits(() => harness!.cwd),
          partialEdits(() => harness!.cwd),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edits.'),
        ],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          harness = h;
          await h.turn('change the file');
          h.classify = () => CONTINUE;
          expect((await h.turn(WORDS)).outcome).toBe('terminal');
          const [first] = h.playerCalls;
          const continued = h.playerCalls[3]!;
          expect(continued.options).toEqual({ resume: false, continuedCall: true });
          expect(continued.prompt).toBe(
            [first!.prompt, playerReceiptAccount(3, [], true), `Boss ⟶\n${WORDS}`].join('\n\n'),
          );
          expect(continued.prompt).not.toContain(CAPTAIN_FOLLOW_UP_MARK);
        },
      );
    });

    it('continues a call that changed nothing under its own identity, offering a fresh directive beside the continuation', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.'),
        ],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          harness = h;
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.hostCapabilities.effectLedger.snapshot().logicalOperations).toEqual([]);
          const callId = exchangeStarts(h)[0]!.operationId;
          h.classify = () => CONTINUE;
          expect((await h.turn(WORDS)).outcome).toBe('terminal');
          // playbook-runtime-71's second form admits a fresh directive here.
          const classifier = h.classifierPrompts.at(-1)!;
          expect(classifier).toContain('Call parked open: Make the step commit');
          expect(classifier).toContain('- { "type": "CONTINUE_CALL" }');
          expect(classifier).toContain('"type": "START"');
          expect(h.playerCalls).toHaveLength(4);
          expect(h.playerCalls[3]!.prompt).toBe(`${ROLE_BLOCK}\n\nBoss ⟶\n${WORDS}`);
          expect(exchangeStarts(h).at(-1)).toEqual({ operationId: callId, ordinal: 4, allowance: false });
          // Accepted on the exchange's own receipt.
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.logicalOperations).toEqual([]);
          expect(ledger.boundaries.at(-1)!.physicalReceipt).toMatchObject({ classification: 'one-descendant-commit' });
        },
      );
    });

    it('starts the step afresh where the judge selects a fresh directive past a call that changed nothing, ending that call', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.'),
        ],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          harness = h;
          await h.turn('change the file');
          const callId = exchangeStarts(h)[0]!.operationId;
          h.classify = () => '{"type":"START"}';
          expect((await h.turn('Do something else instead.')).outcome).toBe('terminal');
          // The fixture's failure-state entry re-enters the step: a fresh
          // call, prompted by the step, not Boss's words to the parked one.
          expect(h.playerCalls[3]!.prompt).toBe(`${ROLE_BLOCK}\n\nMake the commit: change the file`);
          const fresh = exchangeStarts(h).at(-1)!;
          expect(fresh.operationId).not.toBe(callId);
          expect(fresh).toMatchObject({ ordinal: 1, allowance: false });
        },
      );
    });

    it('names the fresh call another identity on its trace pair than the ended call, and the outline lists two steps (call-continuation-16; playbook-runtime-37; troubleshooting-5)', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.'),
        ],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          harness = h;
          expect((await h.turn('change the file')).outcome).toBe('failed');
          h.classify = () => '{"type":"START"}';
          expect((await h.turn('Do something else instead.')).outcome).toBe('terminal');
          const { started, finished } = playerPairs(h.traces);
          expect(started).toHaveLength(4);
          expect(finished).toHaveLength(4);
          const ended = callOf(started[0]!);
          const fresh = callOf(started[3]!);
          expect(ended).toMatch(UUID);
          expect(fresh).toMatch(UUID);
          expect(fresh).not.toBe(ended);
          // Each pair keeps its start's call on its finish.
          expect(started.map(callOf)).toEqual([ended, ended, ended, fresh]);
          expect(started.map(({ callId }) => finished.find((event) => event.callId === callId)).map((event) => callOf(event!)))
            .toEqual([ended, ended, ended, fresh]);
          // The calls the progress journal names.
          expect(exchangeStarts(h).map(({ operationId }) => operationId)).toEqual([ended, ended, ended, fresh]);
          // troubleshooting-5: the ended call and the fresh one are two steps.
          const lines = stepLines(outlineOf(h));
          expect(lines).toHaveLength(2);
          expect(lines[0]).toContain('3 exchanges');
          expect(lines[1]).not.toContain('exchanges');
          expect(lines[1]).toContain('result committed');
        },
      );
    });

    it('records the words as an exchange with no question, read by a later call as its reply block alone, across export and restore', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          nothing('Should the file keep its name?'),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.'),
        ],
        [...parkedJudges(), guard('needsBossReply'), guard('committed')],
        async (h) => {
          harness = h;
          await h.turn('change the file');
          h.classify = () => CONTINUE;
          expect((await h.turn(WORDS)).state.stateId).toBe('awaitBossReply');
          const exported = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
          expect(exported.bossExchanges).toEqual([{ reply: WORDS }]);
          await h.restart(exported);
          expect(h.runtime.exportSnapshot!()!.bossExchanges).toEqual([{ reply: WORDS }]);
          h.classify = undefined;
          expect((await h.turn('Keep it.')).outcome).toBe('terminal');
          const answered = h.playerCalls[4]!.prompt;
          expect(answered.startsWith(`${ROLE_BLOCK}\n\nBoss ⟶\n${WORDS}\n\nBoss ⟶\nKeep it.`)).toBe(true);
          expect(answered).not.toContain(`? ⟶\n${WORDS}`);
          // A snapshot member of an exchange whose question is blank is refused.
          const invalid = JSON.parse(JSON.stringify(exported));
          invalid.bossExchanges = [{ question: ' ', reply: WORDS }];
          await expect(h.restart(invalid)).rejects.toThrow(/bossExchanges\[0\]\.question/);
        },
      );
    });

    // playbook-runtime-72 (verifying playbook-runtime-71, -52): a failure
    // state that accepts an explicit-state jump advertises none, refuses it
    // and a fresh directive, and starts no player while its call parked open
    // is bound to a logical operation though the attempt appended only an
    // `unchanged` boundary or none; an all-complete-`unchanged` attempt whose
    // ledger holds no open operation advertises the jump beside the retry.
    describe('the jump past a call parked open (playbook-runtime-72)', () => {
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
      } as unknown as typeof machine.config, machine.implementations as never);
      const jumpingRuntime = (question: Disposition) => createXStatePlaybookRuntime(jumping, {
        label: 'continuation-flow',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        entryEvent: { type: 'START', textField: 'text' },
        roleStates: { work: { role: 'worker', label: 'Make the step commit' } },
        outcomeAuthority: { governedPlayerStates: { work: {
          committed: { fields: {}, repositoryDisposition: 'one-descendant-commit' },
          needsBossReply: { fields: { question: 'presentation' }, repositoryDisposition: question },
        } } },
      }) as unknown as typeof createRuntime;
      const failedExchange: PlayerScript = () => ({ status: 'error', error: 'The player process exited.' });
      const jump = (h: Harness, key: string) =>
        h.runtime.apply!({ actionId: 'jump:work', key, signal: new AbortController().signal });
      const actionIds = (h: Harness) => h.runtime.describe!().actions.map(({ id }) => id);

      for (const restart of [false, true]) {
        it(`fences the jump and a fresh directive past a call bound by a deferred question whose attempt left only unchanged boundaries${restart ? ', or none after a restart' : ''}`, async () => {
          await withHarness(
            [nothing('Should the file keep its name?'), failedExchange],
            [guard('needsBossReply')],
            async (h) => {
              expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
              expect((await h.turn('Keep it.')).outcome).toBe('failed');
              const ledger = h.hostCapabilities.effectLedger.snapshot();
              expect(ledger.boundaries.map(({ physicalReceipt }) => physicalReceipt?.classification))
                .toEqual(['unchanged', 'unchanged']);
              const [operation] = ledger.logicalOperations;
              expect(operation!.boundaryIds).toEqual(ledger.boundaries.map(({ boundaryId }) => boundaryId));
              expect(operation!.logicalReceipt).toBeUndefined();
              if (restart) await h.restart();
              expect(h.runtime.describe!().state.stateId).toBe('failed');
              expect(actionIds(h)).toEqual(['retry:START']);
              expect(await jump(h, 'jump-fenced')).toMatchObject({ disposition: 'rejected' });
              // Neither a fresh directive nor an interrupt is offered or taken.
              h.classify = () => '{"type":"START"}';
              expect((await h.turn('Do something else instead.')).outcome).toBe('no-action');
              const offered = h.classifierPrompts.at(-1)!;
              expect(offered).toContain('- { "type": "CONTINUE_CALL" }');
              expect(offered).not.toContain('"type": "START"');
              expect(offered).not.toContain('BOSS_INTERRUPT');
              h.classify = () => '{"type":"BOSS_INTERRUPT","targetId":"work"}';
              expect((await h.turn('Start the step over.')).outcome).toBe('no-action');
              expect(h.playerCalls).toHaveLength(2);
              expect(h.runtime.describe!().state.stateId).toBe('failed');
            },
            jumpingRuntime('deferred'),
          );
        });
      }

      it('advertises the jump beside the retry for an all-unchanged attempt with no open operation, its application starting the target\'s player call', async () => {
        let harness: Harness | undefined;
        await withHarness(
          [failedExchange, commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
          [guard('committed')],
          async (h) => {
            harness = h;
            expect((await h.turn('change the file')).outcome).toBe('failed');
            expect(h.hostCapabilities.effectLedger.snapshot().logicalOperations).toEqual([]);
            expect(actionIds(h)).toEqual(['retry:START', 'jump:work']);
            // playbook-runtime-72: a follow-up accompanies only the retry that
            // continues the call, never the jump.
            expect(await h.runtime.apply!({
              actionId: 'jump:work',
              key: 'jump-with-follow-up',
              signal: new AbortController().signal,
              followUp: 'Start from the top.',
            })).toEqual({
              disposition: 'rejected',
              reason: "followUp accompanies only the retry that continues a player step's call",
            });
            expect(h.playerCalls).toHaveLength(1);
            expect(await jump(h, 'jump-open')).toMatchObject({
              disposition: 'executed',
              run: { outcome: 'terminal' },
            });
            expect(h.playerCalls).toHaveLength(2);
          },
          jumpingRuntime('unchanged'),
        );
      });
    });

    it("leaves the call's own follow-ups their full allowance after Boss's exchange", async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          ...Array.from({ length: 6 }, () => partialEdits(() => harness!.cwd, 'session-1')),
        ],
        [...parkedJudges(), ...parkedJudges()],
        async (h) => {
          harness = h;
          await h.turn('change the file');
          h.classify = () => CONTINUE;
          expect((await h.turn(WORDS)).outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(6);
          expect(exchangeStarts(h).slice(3).map(({ ordinal, allowance }) => [ordinal, allowance])).toEqual([
            [4, false],
            [5, true],
            [6, true],
          ]);
          // Parked open again, its continuation advertised.
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call?.exchanges).toBe(6);
        },
      );
    });

    it('starts no player where the judge selects no action or replies malformed, the call still parked with its retry', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          partialEdits(() => harness!.cwd, 'session-1'),
          partialEdits(() => harness!.cwd, 'session-1'),
          partialEdits(() => harness!.cwd, 'session-1'),
        ],
        parkedJudges(),
        async (h) => {
          harness = h;
          await h.turn('change the file');
          const before = h.runtime.exportSnapshot!();
          h.classify = () => '{"type":"NO_ACTION"}';
          const quiet = await h.turn('Thanks, that is useful to know.');
          expect(quiet.outcome).toBe('no-action');
          h.classify = () => 'not json at all';
          const statuses = h.statuses.length;
          const malformed = await h.turn(WORDS);
          expect(malformed.outcome).toBe('no-action');
          expect(h.statuses.slice(statuses)).toEqual(['Classifier reply was not recoverable JSON']);
          h.classify = () => '{"type":"CONTINUE_CALL","note":"x"}';
          expect((await h.turn(WORDS)).outcome).toBe('no-action');
          expect(h.playerCalls).toHaveLength(3);
          expect(h.classifierPrompts).toHaveLength(3);
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint).toEqual(before!.recoveryCheckpoint);
          expect(h.runtime.exportSnapshot!()!.bossExchanges).toBeUndefined();
        },
      );
    });

    it('classifies text at the failure state a resumed player reached after an answered question with the call named and no reply contract (playbook-runtime-1, -2, -7)', async () => {
      await withHarness(
        [
          nothing('Should the file keep its name?'),
          nothing('Still thinking.'),
          nothing('Still thinking.'),
          nothing('Still thinking.'),
        ],
        [guard('needsBossReply'), ...parkedJudges()],
        async (h) => {
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          expect((await h.turn('Keep it.')).outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(4);
          h.classify = () => '{"type":"NO_ACTION"}';
          const result = await h.turn('How is it going?');
          expect(result.outcome).toBe('no-action');
          const classifier = h.classifierPrompts.at(-1)!;
          expect(classifier).toContain('Current state: failed');
          expect(classifier).toContain('Call parked open: Make the step commit');
          expect(classifier).toContain('- { "type": "CONTINUE_CALL" }');
          expect(classifier).not.toContain('Should the file keep its name?');
          expect(classifier).not.toContain('BOSS_REPLY');
          expect(h.playerCalls).toHaveLength(4);
          expect(result.state.stateId).toBe('failed');
        },
      );
    });

    it('starts no player where the check before the exchange fails, leaving the machine in its failure state, nor for a held call', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          partialEdits(() => harness!.cwd, 'session-1'),
          partialEdits(() => harness!.cwd, 'session-1'),
          partialEdits(() => harness!.cwd, 'session-1'),
        ],
        parkedJudges(),
        async (h) => {
          harness = h;
          await h.turn('change the file');
          // Another party's edit since the call's last observation.
          await writeFile(join(h.cwd, 'foreign.txt'), 'foreign\n');
          h.classify = () => CONTINUE;
          const refused = await h.turn(WORDS);
          expect(refused.state.stateId).toBe('failed');
          expect(h.playerCalls).toHaveLength(3);
          expect(h.runtime.unresolvedEffectEnvelopes?.()).not.toEqual([]);
          // What the run advertises for the held call, for the Captain to
          // tell Boss: reconciliation and abandonment, no continuation.
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
          // Held: Boss's text is classified by nothing and starts no player.
          const classified = h.classifierPrompts.length;
          const held = await h.turn(WORDS);
          expect(held.outcome).toBe('no-action');
          expect(held.state.stateId).toBe('failed');
          expect(h.classifierPrompts).toHaveLength(classified);
          expect(h.playerCalls).toHaveLength(3);
        },
      );
    });

    it("accepts no words the check before their exchange refuses, recording no exchange for them, and takes the next place once the call is returned (call-continuation-16, -22; playbook-runtime-34)", async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          partialEdits(() => harness!.cwd, 'session-1'),
          partialEdits(() => harness!.cwd, 'session-1'),
          partialEdits(() => harness!.cwd, 'session-1'),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edits.'),
        ],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          harness = h;
          await h.turn('change the file');
          const starts = () => h.steps
            .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
            .map(({ step }) => step.exchange);
          const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          const { operationId } = operation!;
          const parked = [
            { operationId, ordinal: 1, allowance: false },
            { operationId, ordinal: 2, allowance: true },
            { operationId, ordinal: 3, allowance: true },
          ];
          expect(starts()).toEqual(parked);
          await writeFile(join(h.cwd, 'foreign.txt'), 'foreign\n');
          h.classify = () => CONTINUE;
          let accepted = 0;
          const onAccepted = () => { accepted += 1; };
          const refused = await h.runtime.handleBossInput({ text: WORDS, signal: new AbortController().signal, onAccepted });
          expect(refused.state.stateId).toBe('failed');
          // playbook-runtime-34: words the check refuses are not accepted,
          // and their exchange has not started.
          expect(accepted).toBe(0);
          expect(h.playerCalls).toHaveLength(3);
          expect(starts()).toEqual(parked);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toMatchObject({
            operationId,
            exchanges: 3,
            held: { code: 'foreign-change' },
          });
          await rm(join(h.cwd, 'foreign.txt'));
          expect(await h.runtime.apply!({ actionId: 'reconcile:unresolved-effect', key: 'back', signal: new AbortController().signal }))
            .toMatchObject({ disposition: 'executed' });
          const next = await h.runtime.handleBossInput({ text: WORDS, signal: new AbortController().signal, onAccepted });
          expect(next.outcome).toBe('terminal');
          expect(accepted).toBe(1);
          expect(h.playerCalls).toHaveLength(4);
          expect(starts()).toEqual([...parked, { operationId, ordinal: 4, allowance: false }]);
        },
      );
    });

    const parkedStarts = (h: Harness) => {
      const operationId = h.hostCapabilities.effectLedger.snapshot().logicalOperations[0]!.operationId;
      return {
        operationId,
        parked: [
          { operationId, ordinal: 1, allowance: false },
          { operationId, ordinal: 2, allowance: true },
          { operationId, ordinal: 3, allowance: true },
        ],
      };
    };

    for (const host of ['racing', 'without its own check'] as const) {
      it(`accepts no words their host refuses as it admits their exchange (${host}), recording no exchange and starting no player, and continues the call at its next place once it is returned (call-continuation-16, -22; playbook-runtime-34)`, async () => {
        let harness: Harness | undefined;
        let foreign = false;
        await withHarness(
          [
            partialEdits(() => harness!.cwd, 'session-1'),
            partialEdits(() => harness!.cwd, 'session-1'),
            partialEdits(() => harness!.cwd, 'session-1'),
            commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edits.'),
          ],
          [...parkedJudges(), guard('committed')],
          async (h) => {
            harness = h;
            await h.turn('change the file');
            const { operationId, parked } = parkedStarts(h);
            expect(exchangeStarts(h)).toEqual(parked);
            // Racing, the edit lands inside the host's admission, after the
            // runtime's own check passed; without observe and acquire it is
            // there before the turn and only the host's admission finds it.
            foreign = true;
            if (host !== 'racing') await writeFile(join(h.cwd, 'foreign.txt'), 'foreign\n');
            h.classify = () => CONTINUE;
            let accepted = 0;
            const refused = await h.runtime.handleBossInput({
              text: WORDS,
              signal: new AbortController().signal,
              onAccepted: () => { accepted += 1; },
            });
            foreign = false;
            expect(refused.outcome).toBe('no-action');
            expect(accepted).toBe(0);
            expect(h.playerCalls).toHaveLength(3);
            expect(exchangeStarts(h)).toEqual(parked);
            expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
              'reconcile:unresolved-effect',
              'abandon:unresolved-effect',
            ]);
            // The checkpoint still names the call at the count it had.
            expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toMatchObject({
              operationId,
              exchanges: 3,
            });
            await rm(join(h.cwd, 'foreign.txt'));
            expect(await h.runtime.apply!({ actionId: 'reconcile:unresolved-effect', key: 'back', signal: new AbortController().signal }))
              .toMatchObject({ disposition: 'executed' });
            expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
            const next = await h.runtime.handleBossInput({
              text: WORDS,
              signal: new AbortController().signal,
              onAccepted: () => { accepted += 1; },
            });
            expect(next.outcome).toBe('terminal');
            expect(accepted).toBe(1);
            expect(h.playerCalls).toHaveLength(4);
            expect(exchangeStarts(h)).toEqual([...parked, { operationId, ordinal: 4, allowance: false }]);
          },
          createRuntime,
          undefined,
          host === 'racing'
            ? refusingHost(async () => {
                if (foreign) await writeFile(join(harness!.cwd, 'foreign.txt'), 'foreign\n');
              })
            : withoutOwnCheck,
        );
      });
    }

    it('accepts the words where their host admits their exchange, once and before the exchange is recorded and its player called (call-continuation-16; playbook-runtime-34)', async () => {
      let harness: Harness | undefined;
      const order: string[] = [];
      const commit = commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edits.');
      await withHarness(
        [
          partialEdits(() => harness!.cwd, 'session-1'),
          partialEdits(() => harness!.cwd, 'session-1'),
          partialEdits(() => harness!.cwd, 'session-1'),
          (prompt, options) => {
            order.push('player');
            return commit(prompt, options);
          },
        ],
        [...parkedJudges(), guard('committed')],
        async (h) => {
          harness = h;
          await h.turn('change the file');
          const { operationId, parked } = parkedStarts(h);
          h.onStep = (step) => {
            if (step.exchange !== undefined && step.result === undefined) order.push('start');
          };
          h.classify = () => CONTINUE;
          let accepted = 0;
          const result = await h.runtime.handleBossInput({
            text: WORDS,
            signal: new AbortController().signal,
            onAccepted: () => { accepted += 1; order.push('accepted'); },
          });
          expect(result.outcome).toBe('terminal');
          expect(accepted).toBe(1);
          expect(order).toEqual(['accepted', 'start', 'player']);
          expect(exchangeStarts(h)).toEqual([...parked, { operationId, ordinal: 4, allowance: false }]);
        },
        createRuntime,
        undefined,
        // The host's admission is the only check before the exchange.
        withoutOwnCheck,
      );
    });
  });

  describe('a held call and its return (call-continuation-3, recovery-12)', () => {
    const apply = (h: Harness, actionId: string, key: string) =>
      h.runtime.apply!({ actionId, key, signal: new AbortController().signal });
    const actionIds = (h: Harness) => h.runtime.describe!().actions.map(({ id }) => id);
    const exchangeStarts = (h: Harness) =>
      h.steps
        .filter(({ step }) => step.exchange !== undefined && step.result === undefined)
        .map(({ step }) => step.exchange!);
    const exchangeResults = (h: Harness) =>
      h.steps
        .filter(({ step }) => step.exchange !== undefined && step.result !== undefined)
        .map(({ step }) => step.result);
    const transitionsSince = (h: Harness, from: number) =>
      h.traces.slice(from).filter(({ type }) => type === 'fsm.transition');
    const RESTORED =
      'The repository was returned to the state this call last left it in; this step may change nothing in it.';
    const GO_ON = `${CAPTAIN_FOLLOW_UP_MARK}\n${PLAYER_GO_ON_REQUEST}`;

    /** Boss's message to a held call starts no player and is classified by nothing. */
    const expectBossHeld = async (h: Harness) => {
      const calls = h.playerCalls.length;
      const classified = h.classifierPrompts.length;
      h.classify = () => '{"type":"CONTINUE_CALL"}';
      const held = await h.turn('Go on with it.');
      expect(held.outcome).toBe('no-action');
      expect(held.state.stateId).toBe('failed');
      expect(h.playerCalls).toHaveLength(calls);
      expect(h.classifierPrompts).toHaveLength(classified);
    };

    for (const restart of [false, true]) {
      it(`holds a read-only step's call over its stray file unread, and returns it parked open only once the repository and its branch are back, its retry continuing the same call (${restart ? 'restored' : 'live'})`, async () => {
        let harness: Harness | undefined;
        await withHarness(
          [
            async () => {
              await writeFile(join(harness!.cwd, 'stray.txt'), 'stray\n');
              return { status: 'ok', finalText: 'The file is fine.', resumeToken: 'session-1' };
            },
            () => ({ status: 'ok', finalText: 'The file is fine.', resumeToken: 'session-1' }),
          ],
          [guard('committed')],
          async (h) => {
            harness = h;
            const branch = h.git('rev-parse', '--abbrev-ref', 'HEAD');
            expect((await h.turn('check the file')).outcome).toBe('failed');
            // Unread: no adjudication, journal `held`, the cause the receipt proves.
            expect(h.judgePrompts).toEqual([]);
            expect(exchangeResults(h)).toEqual([{ exchange: 'held' }]);
            expect(h.runtime.describe!().lastError?.cause?.code).toBe('foreign-change');
            expect(h.runtime.describe!().state.stateId).toBe('failed');
            expect(actionIds(h)).toEqual([
              'retry:restored-step',
              'reconcile:unresolved-effect',
              'abandon:unresolved-effect',
            ]);
            await expectBossHeld(h);
            if (restart) await h.restart();
            // Not back yet: the return starts nothing and consumes nothing.
            expect(await apply(h, 'reconcile:unresolved-effect', 'stray-present')).toMatchObject({
              disposition: 'executed',
              run: { outcome: 'no-action' },
            });
            await rm(join(h.cwd, 'stray.txt'));
            // HEAD names another branch at the same commit: still held.
            h.git('switch', '-q', '-c', 'elsewhere');
            expect(await apply(h, 'reconcile:unresolved-effect', 'other-branch')).toMatchObject({
              disposition: 'executed',
              run: { outcome: 'no-action' },
            });
            expect(await apply(h, 'retry:restored-step', 'other-branch-restore')).toMatchObject({
              disposition: 'failed',
            });
            expect(h.playerCalls).toHaveLength(1);
            expect(h.hostCapabilities.effectLedger.snapshot().boundaries[0]).not.toHaveProperty('restored');
            expect(actionIds(h)).toContain('reconcile:unresolved-effect');
            h.git('switch', '-q', branch);
            const returned = await apply(h, 'reconcile:unresolved-effect', 'back');
            expect(returned).toMatchObject({ disposition: 'executed' });
            expect((returned as { run?: { outcome?: string } }).run?.outcome).not.toBe('no-action');
            expect(h.playerCalls).toHaveLength(1);
            expect(h.judgePrompts).toEqual([]);
            // Parked open: its continuation, no unresolved effect.
            const boundary = h.hostCapabilities.effectLedger.snapshot().boundaries[0]!;
            expect(boundary.restored).toEqual(boundary.baseline);
            expect(boundary.check).toBe('failed');
            expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
            expect(actionIds(h)).toEqual(['retry:START']);
            expect(await apply(h, 'retry:START', 'continue')).toMatchObject({
              disposition: 'executed',
              run: { outcome: 'terminal' },
            });
            expect(h.playerCalls).toHaveLength(2);
            const continued = h.playerCalls[1]!;
            expect(continued.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
            expect(continued.prompt.endsWith(GO_ON)).toBe(true);
            expect(continued.prompt).not.toContain(RESTORED);
            const [first, second] = exchangeStarts(h);
            expect(second).toEqual({ operationId: first!.operationId, ordinal: 2, allowance: false });
            // The unread reply was never accepted: only the next exchange's.
            expect(h.judgePrompts).toHaveLength(1);
            expect(h.judgePrompts[0]).not.toContain('stray');
          },
          createReadOnlyRuntime,
        );
      });

      it(`stands the reconciliation of a call held outside a logical operation ready, beside a ready abandonment and restoring retry (playbook-runtime-99, ${restart ? 'restored' : 'live'})`, async () => {
        let harness: Harness | undefined;
        await withHarness(
          [
            async () => {
              await writeFile(join(harness!.cwd, 'stray.txt'), 'stray\n');
              return { status: 'ok', finalText: 'The file is fine.', resumeToken: 'session-1' };
            },
          ],
          [],
          async (h) => {
            harness = h;
            expect((await h.turn('check the file')).outcome).toBe('failed');
            if (restart) await h.restart();
            const ledger = h.hostCapabilities.effectLedger.snapshot();
            // Held outside any logical operation: one boundary, no operation.
            expect(ledger.logicalOperations).toEqual([]);
            expect(ledger.boundaries).toHaveLength(1);
            expect(ledger.boundaries[0]).not.toHaveProperty('logicalOperationId');
            expect(h.runtime.describe!().actions.map(({ id, standing, reason }) => ({ id, standing, reason }))).toEqual([
              { id: 'retry:restored-step', standing: 'ready', reason: undefined },
              { id: 'reconcile:unresolved-effect', standing: 'ready', reason: undefined },
              { id: 'abandon:unresolved-effect', standing: 'ready', reason: undefined },
            ]);
          },
          createReadOnlyRuntime,
        );
      });

      it(`holds a call whose first exchange rewrote history at the observation it started from, and continues the same call once reconciliation finds it there (${restart ? 'restored' : 'live'})`, async () => {
        let harness: Harness | undefined;
        await withHarness(
          [
            async () => {
              harness!.git('commit', '-q', '--amend', '--allow-empty', '-m', 'rewritten');
              return { status: 'ok', finalText: 'Committed the step.', resumeToken: 'session-1' };
            },
            commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.'),
          ],
          [guard('committed')],
          async (h) => {
            harness = h;
            const branch = h.git('rev-parse', '--abbrev-ref', 'HEAD');
            const original = h.git('rev-parse', 'HEAD');
            expect((await h.turn('change the file')).outcome).toBe('failed');
            expect(h.judgePrompts).toEqual([]);
            expect(exchangeResults(h)).toEqual([{ exchange: 'held' }]);
            expect(h.runtime.describe!().lastError?.cause).toMatchObject({
              code: 'history-rewritten',
              evidence: { required: 'one-descendant-commit', baselineHead: original },
            });
            const ledger = h.hostCapabilities.effectLedger.snapshot();
            expect(ledger.boundaries[0]).toMatchObject({
              check: 'failed',
              finalText: 'Committed the step.',
              physicalReceipt: { classification: 'rewritten-or-non-descendant' },
            });
            const [operation] = ledger.logicalOperations;
            expect(operation).toMatchObject({
              checkpoint: ledger.boundaries[0]!.baseline,
              checkpointRestorationEligible: true,
              playerContinuation: { v: 1, playerId: 'worker' },
            });
            expect(operation).not.toHaveProperty('pendingQuestion');
            expect(actionIds(h)).toEqual([
              'reconcile:unresolved-effect',
              'abandon:unresolved-effect',
            ]);
            await expectBossHeld(h);
            if (restart) await h.restart();
            h.git('reset', '-q', '--hard', original);
            h.git('switch', '-q', '-c', 'elsewhere');
            expect(await apply(h, 'reconcile:unresolved-effect', 'other-branch')).toMatchObject({
              run: { outcome: 'no-action' },
            });
            expect(actionIds(h)).toEqual([
              'reconcile:unresolved-effect',
              'abandon:unresolved-effect',
            ]);
            h.git('switch', '-q', branch);
            const returned = await apply(h, 'reconcile:unresolved-effect', 'back');
            expect((returned as { run?: { outcome?: string } }).run?.outcome).not.toBe('no-action');
            expect(h.playerCalls).toHaveLength(1);
            expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
            expect(actionIds(h)).toEqual(['retry:START']);
            // The failed exchange's boundary stays as it is.
            expect(h.hostCapabilities.effectLedger.snapshot().boundaries[0]).toEqual(ledger.boundaries[0]);
            expect(await apply(h, 'retry:START', 'continue')).toMatchObject({
              run: { outcome: 'terminal' },
            });
            expect(h.playerCalls).toHaveLength(2);
            expect(h.playerCalls[1]!.options).toEqual({ resume: 'session-1', freshPrompt: expect.any(String) });
            expect(h.playerCalls[1]!.prompt.endsWith(GO_ON)).toBe(true);
            expect(exchangeStarts(h).at(-1)).toEqual({
              operationId: operation!.operationId,
              ordinal: 2,
              allowance: false,
            });
            const closed = h.hostCapabilities.effectLedger.snapshot().logicalOperations[0]!;
            expect(closed.boundaryIds).toHaveLength(2);
            expect(closed.logicalReceipt).toMatchObject({ classification: 'one-descendant-commit' });
          },
        );
      });
    }

    it('returns a held call that waited on a question to the same wait only where its observation and branch are back, the question republished and a fresh answer needed', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          async () => {
            await writeFile(join(harness!.cwd, 'file.txt'), 'draft\n');
            return { status: 'ok', finalText: 'Should the file keep its name?', resumeToken: 'session-1' };
          },
          async () => {
            const { cwd, git } = harness!;
            await writeFile(join(cwd, 'file.txt'), 'renamed\n');
            git('add', 'file.txt');
            git('commit', '-qm', 'renamed');
            return { status: 'ok', finalText: 'Committed the renamed file.', resumeToken: 'session-1' };
          },
        ],
        [guard('needsBossReply'), guard('committed')],
        async (h) => {
          harness = h;
          const branch = h.git('rev-parse', '--abbrev-ref', 'HEAD');
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          await writeFile(join(h.cwd, 'foreign.txt'), 'foreign\n');
          expect((await h.turn('Rename it.')).outcome).toBe('no-action');
          expect(h.playerCalls).toHaveLength(1);
          expect(h.runtime.describe!().pendingQuestions).toEqual([]);
          await rm(join(h.cwd, 'foreign.txt'));
          h.git('switch', '-q', '-c', 'elsewhere');
          expect(await apply(h, 'reconcile:unresolved-effect', 'other-branch')).toMatchObject({
            run: { outcome: 'no-action' },
          });
          expect(h.runtime.describe!().pendingQuestions).toEqual([]);
          h.git('switch', '-q', branch);
          await apply(h, 'reconcile:unresolved-effect', 'back');
          expect(h.playerCalls).toHaveLength(1);
          expect(h.runtime.describe!().pendingQuestions.map(({ question }) => question)).toEqual([
            'Should the file keep its name?',
          ]);
          expect((await h.turn('Rename it.')).outcome).toBe('terminal');
          expect(h.playerCalls).toHaveLength(2);
          expect(h.playerCalls[1]!.prompt).toContain('Boss ⟶\nRename it.');
        },
        createDeferredRuntime,
      );
    });

    // call-continuation-22: a call kept by a `deferred` question alone, its
    // first exchange changing nothing, refuses Boss's answer after a branch
    // was switched at the same commit, and starts no player.
    it('refuses the answer to a deferred question alone after a branch was switched at the same commit, starting no player (call-continuation-22)', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          () => ({ status: 'ok', finalText: 'Should the file keep its name?', resumeToken: 'session-1' }),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the renamed file.'),
        ],
        [guard('needsBossReply'), guard('committed')],
        async (h) => {
          harness = h;
          const branch = h.git('rev-parse', '--abbrev-ref', 'HEAD');
          const head = h.git('rev-parse', 'HEAD');
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          let ledger = h.hostCapabilities.effectLedger.snapshot();
          // The question alone keeps the call's baseline: no change was left.
          expect(ledger.boundaries[0]!.physicalReceipt?.classification).toBe('unchanged');
          expect(ledger.logicalOperations).toHaveLength(1);
          const [bound] = ledger.logicalOperations;
          expect(bound!.pendingQuestion?.question).toBe('Should the file keep its name?');
          h.git('switch', '-q', '-c', 'elsewhere');
          expect(h.git('rev-parse', 'HEAD')).toBe(head);
          const refused = await h.turn('Rename it.');
          expect(refused.outcome).toBe('no-action');
          expect(refused.state.stateId).toBe('awaitBossReply');
          expect(h.playerCalls).toHaveLength(1);
          expect(h.runtime.describe!().pendingQuestions).toEqual([]);
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toEqual([
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
          ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries).toHaveLength(1);
          expect(ledger.logicalOperations[0]!.checkpointRestorationEligible).toBe(true);
          // Back on its branch, the call returns to its question.
          h.git('switch', '-q', branch);
          await apply(h, 'reconcile:unresolved-effect', 'back');
          expect(h.playerCalls).toHaveLength(1);
          expect(h.runtime.describe!().pendingQuestions.map(({ question }) => question)).toEqual([
            'Should the file keep its name?',
          ]);
          expect((await h.turn('Rename it.')).outcome).toBe('terminal');
          expect(h.playerCalls).toHaveLength(2);
        },
        createDeferredRuntime,
      );
    });

    // playbook-runtime-72: `apply` refuses a `followUp` on any action but the
    // retry that continues a player step's call.
    it('refuses a follow-up with the reconciliation and the abandonment of a held call, starting no player', async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          async () => {
            await writeFile(join(harness!.cwd, 'stray.txt'), 'stray\n');
            return { status: 'ok', finalText: 'The file is fine.', resumeToken: 'session-1' };
          },
        ],
        [],
        async (h) => {
          harness = h;
          expect((await h.turn('check the file')).outcome).toBe('failed');
          const before = JSON.stringify(h.hostCapabilities.effectLedger.snapshot());
          expect(actionIds(h)).toEqual([
            'retry:restored-step',
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
          // The restoration's retry continues the call; the others do not.
          for (const actionId of ['reconcile:unresolved-effect', 'abandon:unresolved-effect']) {
            expect(await h.runtime.apply!({
              actionId,
              key: `${actionId}-with-follow-up`,
              signal: new AbortController().signal,
              followUp: 'Look at the file again.',
            })).toEqual({
              disposition: 'rejected',
              reason: "followUp accompanies only the retry that continues a player step's call",
            });
          }
          expect(h.playerCalls).toHaveLength(1);
          expect(JSON.stringify(h.hostCapabilities.effectLedger.snapshot())).toBe(before);
          expect(actionIds(h)).toEqual([
            'retry:restored-step',
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
        },
        createReadOnlyRuntime,
      );
    });

    it("keeps held a read-only step's call whose exchange moved a commit, even with the repository put back, its attempt Boss's to abandon", async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          async () => {
            const { cwd, git } = harness!;
            await writeFile(join(cwd, 'file.txt'), 'changed\n');
            git('add', 'file.txt');
            git('commit', '-qm', 'stray commit');
            return { status: 'ok', finalText: 'The file is fine.', resumeToken: 'session-1' };
          },
        ],
        [guard('committed')],
        async (h) => {
          harness = h;
          const original = h.git('rev-parse', 'HEAD');
          expect((await h.turn('check the file')).outcome).toBe('failed');
          expect(h.judgePrompts).toEqual([]);
          expect(h.hostCapabilities.effectLedger.snapshot().logicalOperations).toEqual([]);
          h.git('reset', '-q', '--hard', original);
          expect(await apply(h, 'reconcile:unresolved-effect', 'put-back')).toMatchObject({
            disposition: 'executed',
            run: { outcome: 'no-action' },
          });
          expect(h.playerCalls).toHaveLength(1);
          expect(h.runtime.describe!().state.stateId).toBe('failed');
          expect(h.hostCapabilities.effectLedger.snapshot().boundaries[0]).not.toHaveProperty('restored');
          expect(h.runtime.unresolvedEffectEnvelopes?.()).not.toEqual([]);
          expect(actionIds(h)).toContain('abandon:unresolved-effect');
          expect(actionIds(h)).not.toContain('retry:START');
        },
        createReadOnlyRuntime,
      );
    });

    for (const kind of ['a foreign edit', 'a branch switched at the same commit'] as const) {
      it(`holds a kept call under foreign-change where ${kind} came between two exchanges of one turn, starting no further exchange (call-continuation-3)`, async () => {
        let harness: Harness | undefined;
        await withHarness(
          [
            async () => {
              await writeFile(join(harness!.cwd, 'file.txt'), 'edited\n');
              return { status: 'ok', finalText: 'Still verifying the edit.', resumeToken: 'session-1' };
            },
            commitStep(() => harness!.git, () => harness!.cwd, 'Committed.'),
          ],
          [
            () => {
              if (kind === 'a foreign edit') {
                void writeFile(join(harness!.cwd, 'foreign.txt'), 'foreign\n');
              } else {
                harness!.git('switch', '-q', '-c', 'elsewhere');
              }
              return JSON.stringify({ reading: 'not-yet', account: 'Not committed.', followUp: 'Commit and report.' });
            },
            guard('committed'),
          ],
          async (h) => {
            harness = h;
            const head = h.git('rev-parse', 'HEAD');
            const settled = await h.turn('change the file');
            expect(settled.outcome).toBe('failed');
            expect(h.playerCalls).toHaveLength(1);
            expect(h.runtime.describe!().state.stateId).toBe('failed');
            const cause = {
              code: 'foreign-change',
              evidence: {
                required: 'one-descendant-commit',
                observed: 'concurrent-or-foreign-change',
                baselineHead: head,
                afterHead: head,
                paths: { changed: kind === 'a foreign edit' ? ['foreign.txt'] : [] },
              },
            };
            expect(h.runtime.describe!().lastError?.cause).toEqual(cause);
            expect(actionIds(h)).toEqual([
              'reconcile:unresolved-effect',
              'abandon:unresolved-effect',
            ]);
            await h.restart();
            expect(h.runtime.describe!().lastError?.cause).toEqual(cause);
          },
        );
      });
    }

    it("holds a kept call whose later exchange left its HEAD's history, bound at that exchange's start, and parks it open on its return", async () => {
      let harness: Harness | undefined;
      await withHarness(
        [
          async () => {
            await writeFile(join(harness!.cwd, 'file.txt'), 'edited\n');
            return { status: 'ok', finalText: 'Still verifying the edit.', resumeToken: 'session-1' };
          },
          async () => {
            harness!.git('commit', '-q', '--amend', '--allow-empty', '-m', 'rewritten');
            return { status: 'ok', finalText: 'Committed.', resumeToken: 'session-1' };
          },
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
        ],
        [notYet('Not committed.', 'Commit and report.'), guard('committed')],
        async (h) => {
          harness = h;
          const original = h.git('rev-parse', 'HEAD');
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.playerCalls).toHaveLength(2);
          // Only the first exchange's reply was read.
          expect(h.judgePrompts).toHaveLength(1);
          expect(exchangeResults(h)).toEqual([
            { exchange: 'not-yet', account: 'Not committed.' },
            { exchange: 'held' },
          ]);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries.map(({ check }) => check)).toEqual(['passed', 'failed']);
          const [operation] = ledger.logicalOperations;
          expect(operation!.boundaryIds).toEqual(ledger.boundaries.map(({ boundaryId }) => boundaryId));
          expect(operation!.checkpoint).toEqual(ledger.boundaries[1]!.baseline);
          expect(operation!.checkpoint).toEqual(ledger.boundaries[0]!.after);
          expect(operation!.checkpointRestorationEligible).toBe(true);
          expect(actionIds(h)).toEqual([
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
          await expectBossHeld(h);
          h.git('reset', '-q', '--soft', original);
          await apply(h, 'reconcile:unresolved-effect', 'back');
          expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
          expect(actionIds(h)).toEqual(['retry:START']);
          expect(await apply(h, 'retry:START', 'continue')).toMatchObject({
            run: { outcome: 'terminal' },
          });
          expect(h.playerCalls).toHaveLength(3);
          expect(exchangeStarts(h).at(-1)).toEqual({
            operationId: operation!.operationId,
            ordinal: 3,
            allowance: false,
          });
          expect(h.hostCapabilities.effectLedger.snapshot().logicalOperations[0]!.logicalReceipt)
            .toMatchObject({ classification: 'one-descendant-commit' });
        },
      );
    });

    it.each(['the applied retry', "Boss's words"] as const)('checks a parked kept call before %s leaves the failure state, holding it there with no transition and no player, and parks it open again on its return', async (route) => {
      let harness: Harness | undefined;
      let edits = 0;
      const partial = async (): Promise<PlayerResult> => {
        edits += 1;
        await writeFile(join(harness!.cwd, 'partial.txt'), `partial ${edits}\n`);
        return { status: 'ok', finalText: 'Still working; partial edits are in place.', resumeToken: 'session-1' };
      };
      await withHarness(
        [partial, partial, partial, commitStep(() => harness!.git, () => harness!.cwd, 'Committed.')],
        [
          notYet('Not done.', 'Finish and report.'),
          notYet('Not done.', 'Finish and report.'),
          notYet('Still not done.', 'Finish and report.'),
          guard('committed'),
        ],
        async (h) => {
          harness = h;
          await h.turn('change the file');
          expect(actionIds(h)).toEqual(['retry:START']);
          const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          await writeFile(join(h.cwd, 'foreign.txt'), 'foreign\n');
          const traces = h.traces.length;
          if (route === 'the applied retry') {
            const refused = await apply(h, 'retry:START', 'changed-while-parked');
            expect(refused).toMatchObject({ disposition: 'executed', run: { outcome: 'no-action' } });
          } else {
            h.classify = () => '{"type":"CONTINUE_CALL"}';
            const refused = await h.turn('Go on with it.');
            expect(refused.outcome).toBe('no-action');
            expect(refused.state.stateId).toBe('failed');
          }
          expect(h.playerCalls).toHaveLength(3);
          // The machine never left its failure state.
          expect(transitionsSince(h, traces)).toEqual([]);
          expect(h.runtime.describe!().state.stateId).toBe('failed');
          // Held under the cause the check found, in place of the stop's own,
          // the same after a restart.
          const heldCause = {
            code: 'foreign-change',
            evidence: {
              required: 'one-descendant-commit',
              observed: 'concurrent-or-foreign-change',
              paths: { changed: ['foreign.txt'] },
            },
          };
          expect(h.runtime.describe!().lastError?.cause).toMatchObject(heldCause);
          await h.restart();
          expect(h.runtime.describe!().lastError?.cause).toMatchObject(heldCause);
          expect(h.hostCapabilities.effectLedger.snapshot().logicalOperations[0]!.checkpointRestorationEligible).toBe(true);
          expect(actionIds(h)).toEqual([
            'reconcile:unresolved-effect',
            'abandon:unresolved-effect',
          ]);
          await expectBossHeld(h);
          await rm(join(h.cwd, 'foreign.txt'));
          await apply(h, 'reconcile:unresolved-effect', 'back');
          expect(actionIds(h)).toEqual(['retry:START']);
          expect(await apply(h, 'retry:START', 'continue')).toMatchObject({
            run: { outcome: 'terminal' },
          });
          expect(exchangeStarts(h).at(-1)).toEqual({
            operationId: operation!.operationId,
            ordinal: 4,
            allowance: false,
          });
        },
      );
    });

    it.each([
      ['a foreign edit', (h: Harness) => h.git('rev-parse', '--abbrev-ref', 'HEAD'), (_h: Harness) => undefined],
      ['a branch switched at the same commit', () => 'elsewhere', (h: Harness) => { h.git('switch', '-q', '-c', 'elsewhere'); }],
      ['a detached HEAD', () => undefined, (h: Harness) => { h.git('checkout', '-q', '--detach'); }],
    ] as const)('lets a call that keeps no baseline go on past %s, its next message saying so and naming the branch (call-continuation-2)', async (_label, expected, move) => {
      let harness: Harness | undefined;
      let branch: string | undefined;
      await withHarness(
        [
          () => ({ status: 'ok', finalText: 'Still working.', resumeToken: 'session-1' }),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.'),
        ],
        [
          () => {
            branch = expected(harness!);
            void writeFile(join(harness!.cwd, 'foreign.txt'), 'foreign\n');
            move(harness!);
            return JSON.stringify({ reading: 'not-yet', account: 'Not done.', followUp: 'Finish and report.' });
          },
          guard('committed'),
        ],
        async (h) => {
          harness = h;
          await h.turn('change the file');
          expect(h.playerCalls).toHaveLength(2);
          const statement = `The repository is not as this call last observed it; ${
            branch === undefined ? 'HEAD now names no branch.' : `HEAD now names the branch ${branch}.`
          } Verify again whatever you rely on.`;
          expect(h.playerCalls[1]!.prompt.endsWith(
            `${statement}\n\n${CAPTAIN_FOLLOW_UP_MARK}\nFinish and report.`,
          )).toBe(true);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries.map(({ check }) => check)).toEqual(['passed', 'passed']);
        },
      );
    });

    for (const session of ['resumed', 'new'] as const) {
      it.each([
        ['a foreign edit and a branch switch', 'moved'],
        ['a detached HEAD', 'detached'],
        ['nothing moved', 'still'],
      ] as const)(`tells a call that keeps no baseline, in Boss's answer to its question, whether the repository moved — %s (${session} session; call-continuation-2)`, async (_label, kind) => {
        let harness: Harness | undefined;
        const token = session === 'resumed' ? { resumeToken: 'session-1' } : {};
        await withHarness(
          [
            () => ({ status: 'ok', finalText: 'Should the file keep its name?', ...token }),
            () => ({ status: 'ok', finalText: 'Still deciding.', ...token }),
          ],
          [guard('needsBossReply'), notYet('Not done.')],
          async (h) => {
            harness = h;
            expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
            expect(h.hostCapabilities.effectLedger.snapshot().logicalOperations).toEqual([]);
            if (kind === 'moved') {
              await writeFile(join(h.cwd, 'foreign.txt'), 'foreign\n');
              h.git('switch', '-q', '-c', 'elsewhere');
            } else if (kind === 'detached') {
              h.git('checkout', '-q', '--detach');
            }
            await h.turn('Rename it.');
            expect(h.playerCalls).toHaveLength(2);
            const prompt = h.playerCalls[1]!.prompt;
            expect(h.playerCalls[1]!.options).toEqual(session === 'resumed'
              ? { resume: 'session-1', freshPrompt: expect.any(String) }
              : { resume: false, continuedCall: true });
            const statement = kind === 'moved'
              ? 'The repository is not as this call last observed it; HEAD now names the branch elsewhere. Verify again whatever you rely on.'
              : 'The repository is not as this call last observed it; HEAD now names no branch. Verify again whatever you rely on.';
            if (kind === 'still') {
              expect(prompt).not.toContain('The repository is not as this call last observed it');
              expect(prompt).toContain('Boss ⟶\nRename it.');
            } else {
              // Its own block, directly before Boss's answer.
              expect(prompt).toContain(`\n\n${statement}\n\nBoss ⟶\nRename it.`);
            }
          },
        );
      });
    }

    it('tells nothing to a call that keeps no baseline where the repository is as it last observed it', async () => {
      await withHarness(
        [
          () => ({ status: 'ok', finalText: 'Still working.', resumeToken: 'session-1' }),
          () => ({ status: 'ok', finalText: 'Still working.', resumeToken: 'session-1' }),
        ],
        [notYet('Not done.', 'Finish and report.'), notYet('Not done.')],
        async (h) => {
          await h.turn('change the file');
          expect(h.playerCalls).toHaveLength(2);
          expect(h.playerCalls[1]!.prompt).not.toContain('The repository is not as this call last observed it');
        },
      );
    });
  });

  // recovery-2 / recovery-10: a player invocation's checkpoint as a host
  // before `call` wrote it, and the assessment of a saved result after a
  // real commit, through live and JSON-round-tripped restored runtimes.
  describe('legacy checkpoints and the saved-result assessment (recovery-2, recovery-10)', () => {
    const SOURCE_SESSION = '11111111-1111-4111-8111-111111111111';
    const failedExchange: PlayerScript = () => ({ status: 'error', error: 'The player process exited.' });
    const withoutCall = (h: Harness): PlaybookRuntimeSnapshot => {
      const legacy = JSON.parse(JSON.stringify(h.runtime.exportSnapshot!()));
      expect(legacy.recoveryCheckpoint.call).toBeDefined();
      delete legacy.recoveryCheckpoint.call;
      return legacy;
    };

    it('reads a legacy checkpoint after a question answered once as two exchanges of its open operation (recovery-2)', async () => {
      await withHarness(
        [
          () => ({ status: 'ok', finalText: 'Should the file keep its name?', resumeToken: 'session-1' }),
          failedExchange,
        ],
        [guard('needsBossReply')],
        async (h) => {
          expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
          expect((await h.turn('Keep it.')).outcome).toBe('failed');
          const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          expect(operation!.boundaryIds).toHaveLength(2);
          expect(operation!.logicalReceipt).toBeUndefined();
          const expectedCall = { operationId: operation!.operationId, exchanges: 2 };
          const original = h.runtime.exportSnapshot!()!;
          expect(original.recoveryCheckpoint?.call).toEqual(expectedCall);
          const legacy = withoutCall(h);
          // This operation wins over the fallback identity, including on
          // adoption where its boundaries still name the source session.
          for (const mode of ['restore', 'adopt'] as const) {
            const read = await h.readSnapshot(legacy, mode);
            expect(read.recoveryCheckpoint).toEqual({
              ...legacy.recoveryCheckpoint,
              call: expectedCall,
            });
            expect(read.effectLedger).toEqual(legacy.effectLedger);
            const existing = await h.readSnapshot(original, mode);
            expect(existing.recoveryCheckpoint).toEqual(original.recoveryCheckpoint);
          }
          expect(legacy.recoveryCheckpoint).not.toHaveProperty('call');
          await h.restart(legacy);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toEqual(expectedCall);
          // The reading is retained through a further export and restore.
          await h.restart();
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint?.call).toEqual(expectedCall);
          expect(h.playerCalls).toHaveLength(2);
          expect(h.judgePrompts).toHaveLength(1);
        },
        createDeferredRuntime,
      );
    });

    for (const withStepId of [true, false]) {
      it(`reads a legacy checkpoint with no open operation ${withStepId ? 'with' : 'without'} a step id independently on restore and adoption (recovery-2, recovery-4)`, async () => {
        await withHarness([failedExchange], [], async (h) => {
          expect((await h.turn('change the file')).outcome).toBe('failed');
          expect(h.hostCapabilities.effectLedger.snapshot().logicalOperations).toEqual([]);
          const original = h.runtime.exportSnapshot!()!;
          const legacy = withoutCall(h);
          if (!withStepId) Reflect.deleteProperty(legacy.recoveryCheckpoint!, 'id');
          expect(legacy.recoveryCheckpoint).toMatchObject({ stateId: 'work', boundaryPrefix: 0 });
          const first = await h.readSnapshot(legacy, 'restore');
          const call = first.recoveryCheckpoint!.call!;
          expect(call.exchanges).toBe(1);
          if (!withStepId) {
            // UUIDv5(namespace, '["11111111-1111-4111-8111-111111111111","work",0,null]').
            expect(call.operationId).toBe('5648eaf6-8f02-547d-ae5c-38a0587dfe4e');
          } else {
            const stepId = legacy.recoveryCheckpoint!.id;
            expect(stepId).toBeDefined();
            expect(call.operationId).toBe(expectedLegacyCallId(SOURCE_SESSION, 'work', 0, stepId));
            const noStep = JSON.parse(JSON.stringify(legacy));
            delete noStep.recoveryCheckpoint.id;
            const read = await h.readSnapshot(noStep, 'restore');
            expect(read.recoveryCheckpoint!.call!.operationId)
              .toBe('5648eaf6-8f02-547d-ae5c-38a0587dfe4e');
            expect(call.operationId).not.toBe(read.recoveryCheckpoint!.call!.operationId);
          }
          for (const mode of ['restore', 'adopt'] as const) {
            const read = await h.readSnapshot(legacy, mode);
            expect(read.recoveryCheckpoint).toEqual({ ...legacy.recoveryCheckpoint, call });
            expect(read.effectLedger).toEqual(legacy.effectLedger);
            const existing = await h.readSnapshot(original, mode);
            expect(existing.recoveryCheckpoint).toEqual(original.recoveryCheckpoint);
          }
          expect(first.recoveryCheckpoint).toEqual({ ...legacy.recoveryCheckpoint, call });
          expect(legacy.recoveryCheckpoint).not.toHaveProperty('call');
          await h.restart(legacy);
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint).toEqual({ ...legacy.recoveryCheckpoint, call });
          await h.restart();
          expect(h.runtime.exportSnapshot!()!.recoveryCheckpoint).toEqual({ ...legacy.recoveryCheckpoint, call });
          expect(h.runtime.describe!().actions.map(({ id }) => id)).toContain('retry:START');
          expect(h.playerCalls).toHaveLength(1);
          expect(h.judgePrompts).toEqual([]);
        }, createRuntime, undefined, undefined, false, undefined, SOURCE_SESSION);
      });
    }

    for (const restart of [false, true]) {
      it(`offers and completes the assessment of a bound boundary's saved result with one judge call and no further boundary (recovery-10, ${restart ? 'restored' : 'live'})`, async () => {
        let harness: Harness | undefined;
        await withHarness(
          [commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
          [
            () => { throw new Error('ECONNRESET: judge down'); },
            guard('committed'),
          ],
          async (h) => {
            harness = h;
            expect((await h.turn('change the file')).outcome).toBe('failed');
            if (restart) await h.restart();
            const before = h.hostCapabilities.effectLedger.snapshot();
            const [boundary] = before.boundaries;
            const [operation] = before.logicalOperations;
            expect(before.boundaries).toHaveLength(1);
            // The commit's boundary is bound to its call's operation.
            expect(boundary!.logicalOperationId).toBe(operation!.operationId);
            expect(operation!.boundaryIds).toEqual([boundary!.boundaryId]);
            expect(operation!.logicalReceipt).toBeUndefined();
            const view = h.runtime.describe!();
            // The assessment is the recovery's continuation; the call's next
            // exchange stays advertised.
            expect(view.actions.map(({ id }) => id)).toEqual(['retry:adjudication', 'retry:START']);
            expect(view.actions[0]).toMatchObject({ label: 'Retry assessment of the saved result' });
            expect(view.recovery?.continuation).toEqual({ kind: 'runtime', actionId: 'retry:adjudication' });
            const judged = h.judgePrompts.length;
            expect(await h.runtime.apply!({ actionId: 'retry:adjudication', key: 'assess', signal: new AbortController().signal }))
              .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
            expect(h.judgePrompts).toHaveLength(judged + 1);
            expect(h.playerCalls).toHaveLength(1);
            const after = h.hostCapabilities.effectLedger.snapshot();
            expect(after.boundaries.map(({ boundaryId }) => boundaryId)).toEqual([boundary!.boundaryId]);
            const [completed] = after.logicalOperations;
            expect(completed!.operationId).toBe(operation!.operationId);
            expect(completed!.logicalReceipt).toMatchObject({
              classification: 'one-descendant-commit',
              commitOid: h.git('rev-parse', 'HEAD'),
            });
            expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
          },
        );
      });
    }
  });
});

// playbook-runtime-77 / -69 (DR-115): a commit outcome resolved by the commit
// already at HEAD records that commit as the boundary's `namedCommit` in the
// update that precedes its delivery, once; a rejected candidate records none.
describe('the commit already at HEAD named on its boundary (playbook-runtime-77)', () => {
  const recordingWrites =
    (writes: unknown[]) =>
    (capabilities: Harness['hostCapabilities']): Harness['hostCapabilities'] => ({
      ...capabilities,
      effectLedger: {
        snapshot: () => capabilities.effectLedger.snapshot(),
        writeAhead: async (commands) => {
          writes.push(JSON.parse(JSON.stringify(commands)));
          return await capabilities.effectLedger.writeAhead(commands);
        },
      },
    });
  const namingHead = (git: () => Harness['git']): PlayerScript => () => ({
    status: 'ok',
    finalText: `The work was already committed as ${git()('rev-parse', 'HEAD').slice(0, 7)}.`,
    resumeToken: 'session-1',
  });

  it('records the named commit before the outcome is delivered, and the Boss-facing fact reads it from the ledger', async () => {
    let harness: Harness | undefined;
    const writes: unknown[] = [];
    await withHarness(
      [namingHead(() => harness!.git)],
      [guard('committed')],
      async (h) => {
        harness = h;
        const head = h.git('rev-parse', 'HEAD');
        const ledger = h.hostCapabilities.effectLedger;
        // The step's result is recorded once its output returns, before
        // the transition that delivers it.
        const atResult: Array<string | undefined> = [];
        h.onStep = (step) => {
          if (step.result !== undefined) {
            atResult.push(ledger.snapshot().boundaries[0]?.namedCommit);
          }
        };
        await expect(h.turn('keep the commit')).resolves.toMatchObject({
          outcome: 'terminal',
        });
        expect(atResult).toEqual([head]);
        const [boundary] = ledger.snapshot().boundaries;
        expect(boundary).toMatchObject({
          check: 'passed',
          namedCommit: head,
          physicalReceipt: { classification: 'unchanged' },
        });
        const named = writes.filter((batch) =>
          JSON.stringify(batch).includes('"namedCommit"'),
        );
        expect(named).toEqual([
          [
            {
              kind: 'replace-boundaries',
              replacements: [
                {
                  expected: expect.not.objectContaining({ namedCommit: expect.anything() }),
                  next: expect.objectContaining({ namedCommit: head }),
                },
              ],
            },
          ],
        ]);
        expect(readLedgerFacts(ledger.snapshot())).toContainEqual(
          expect.objectContaining({
            kind: 'commit',
            evidence: { kind: 'named', id: boundary!.boundaryId },
          }),
        );
      },
      createDeferredRuntime,
      undefined,
      recordingWrites(writes),
    );
  });

  it('records none where the reconciler rejects a candidate whose final text names HEAD', async () => {
    let harness: Harness | undefined;
    await withHarness(
      [namingHead(() => harness!.git), namingHead(() => harness!.git)],
      [guard('committed'), guard('committed')],
      async (h) => {
        harness = h;
        // The call declares an unchanged outcome, so naming HEAD proves no
        // commit outcome.
        await expect(h.turn('keep the commit')).resolves.toMatchObject({
          outcome: 'failed',
          error: { cause: { code: 'commit-missing' } },
        });
        const boundaries = h.hostCapabilities.effectLedger.snapshot().boundaries;
        expect(boundaries).toHaveLength(2);
        for (const boundary of boundaries) {
          expect(boundary).not.toHaveProperty('namedCommit');
        }
        expect(
          readLedgerFacts(h.hostCapabilities.effectLedger.snapshot()).some(
            ({ evidence }) => evidence.kind === 'named',
          ),
        ).toBe(false);
      },
    );
  });

  it('reconstructs an undelivered outcome, recording the named commit once and skipping player entry', async () => {
    let harness: Harness | undefined;
    const writes: unknown[] = [];
    const entries: string[] = [];
    let refuseNamed = true;
    await withHarness(
      [namingHead(() => harness!.git)],
      [guard('committed')],
      async (h) => {
        harness = h;
        const head = h.git('rev-parse', 'HEAD');
        const ledger = h.hostCapabilities.effectLedger;
        // The live write is lost, so the resolved outcome is never delivered.
        await h.turn('keep the commit').catch((error: unknown) => error);
        expect(entries).toEqual(['work']);
        expect(writes).toHaveLength(1);
        expect(ledger.snapshot().boundaries[0]).not.toHaveProperty('namedCommit');
        // The position saved at the step, before its outcome was delivered.
        const exported = JSON.parse(
          JSON.stringify(h.runtime.exportSnapshot!()),
        ) as PlaybookRuntimeSnapshot;
        const atStep = {
          ...exported,
          machine: exported.recoveryCheckpoint!.machine,
          state: {
            value: 'work',
            activeStateIds: ['work'],
            tags: ['playbook.busy'],
            status: 'active',
            quiescent: false,
            stateId: 'work',
          },
        } as unknown as PlaybookRuntimeSnapshot;
        delete (atStep as { recoveryCheckpoint?: unknown }).recoveryCheckpoint;
        delete (atStep as { failedEffectAttempt?: unknown }).failedEffectAttempt;
        const settle = async () => {
          for (let i = 0; i < 250 && h.runtime.describe!().state.stateId === 'work'; i++) {
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
        };
        refuseNamed = false;
        const journalled = h.steps.length;
        // The replay delivers the retained outcome, writing the named commit
        // first and calling no player.
        await h.restart(atStep);
        await settle();
        // call-continuation-16 / recovery-18: the delivery's exchange is
        // journalled — its start, then the step's result under the same id.
        const replayed = h.steps.slice(journalled).map(({ step }) => step);
        expect(replayed).toHaveLength(2);
        expect(replayed[0]).toMatchObject({ kind: 'player', stateId: 'work', exchange: { ordinal: 1 } });
        expect(replayed[0]).not.toHaveProperty('result');
        expect(replayed[1]).toEqual({ ...replayed[0], result: { guard: 'committed' } });
        expect(h.runtime.describe!().state.stateId).toBe('done');
        expect(h.playerCalls).toHaveLength(1);
        expect(entries).toEqual(['work']);
        expect(writes).toHaveLength(2);
        expect(ledger.snapshot().boundaries[0]).toMatchObject({ namedCommit: head });
        // A later replay of that position, saved once the named commit was
        // recorded, finds it on the boundary and writes nothing.
        await h.restart({
          ...atStep,
          effectLedger: JSON.parse(JSON.stringify(ledger.snapshot())),
        } as PlaybookRuntimeSnapshot);
        await settle();
        expect(h.runtime.describe!().state.stateId).toBe('done');
        expect(h.playerCalls).toHaveLength(1);
        expect(entries).toEqual(['work']);
        expect(writes).toHaveLength(2);
        expect(ledger.snapshot().boundaries[0]).toMatchObject({ namedCommit: head });
      },
      createDeferredRuntime,
      undefined,
      (capabilities) => ({
        ...capabilities,
        async preparePlayerEntry({ sourceStateId }: { sourceStateId: string }) {
          entries.push(sourceStateId);
        },
        effectLedger: {
          snapshot: () => capabilities.effectLedger.snapshot(),
          writeAhead: async (commands) => {
            const named = JSON.stringify(commands).includes('"namedCommit"');
            if (named) writes.push(JSON.parse(JSON.stringify(commands)));
            if (named && refuseNamed) throw new Error('the named commit write was lost');
            return await capabilities.effectLedger.writeAhead(commands);
          },
        },
      }),
    );
  });
});

// call-continuation-4 / -22, recovery-7: a preparation for a call parked open,
// run through the runtime's `prepare` under the worktree's claim, its change
// observed before and after it on a real Git worktree.
describe("a preparation's own change (call-continuation-4)", () => {
  const prepare = <T>(h: Harness, work: () => Promise<T>, signal = new AbortController().signal) =>
    h.runtime.prepare!({ signal, work });
  const apply = (h: Harness, actionId: string, key: string) =>
    h.runtime.apply!({ actionId, key, signal: new AbortController().signal });
  const actionIds = (h: Harness) => h.runtime.describe!().actions.map(({ id }) => id);
  const HELD_ACTIONS = ['reconcile:unresolved-effect', 'abandon:unresolved-effect'];
  const edit = (cwd: () => string, path: string, content: string, text: string): PlayerScript =>
    async () => {
      await writeFile(join(cwd(), path), content);
      return { status: 'ok', finalText: text };
    };
  const failed: PlayerScript = async () => ({ status: 'error', error: 'The player process exited.' });
  /**
   * A call that keeps its baseline, parked open: its first exchange leaves
   * an edit and is followed up, its second fails. No exchange returned a
   * session, so its continuation runs on a new one.
   */
  const keptPlayers = (cwd: () => string, ...more: PlayerScript[]): PlayerScript[] => [
    edit(cwd, 'file.txt', 'edited\n', 'Edited; still verifying.'),
    failed,
    ...more,
  ];
  const keptJudges = (...more: JudgeScript[]): JudgeScript[] => [
    notYet('The edit is not committed.', 'Commit the edit and report.'),
    ...more,
  ];
  const parkKept = async (h: Harness) => {
    const result = await h.turn('change the file');
    expect(result.outcome).toBe('failed');
    expect(actionIds(h)).toEqual(['retry:START']);
    const ledger = h.hostCapabilities.effectLedger.snapshot();
    expect(ledger.logicalOperations).toHaveLength(1);
    return ledger;
  };
  const addOther = async (cwd: string) => {
    await writeFile(join(cwd, 'other.txt'), 'other\n');
    execFileSync('git', ['add', 'other.txt'], { cwd });
    execFileSync('git', ['commit', '-qm', 'other'], { cwd });
  };

  it('makes no preparation call where the repository is not as the call last observed it, and holds the call', async () => {
    let harness: Harness | undefined;
    await withHarness(keptPlayers(() => harness!.cwd), keptJudges(), async (h) => {
      harness = h;
      const before = await parkKept(h);
      await writeFile(join(h.cwd, 'foreign.txt'), 'foreign\n');
      let worked = false;
      const outcome = await prepare(h, async () => {
        worked = true;
      });
      expect(outcome).toEqual({ status: 'refused' });
      expect(worked).toBe(false);
      // Held as a failed check before an exchange holds it: the cause
      // `foreign-change`, reconciliation and abandonment advertised.
      expect(actionIds(h)).toEqual(HELD_ACTIONS);
      expect(h.runtime.describe!().lastError?.cause?.code).toBe('foreign-change');
      const ledger = h.hostCapabilities.effectLedger.snapshot();
      expect(ledger.logicalOperations[0]).toEqual({
        ...before.logicalOperations[0],
        checkpointRestorationEligible: true,
      });
      expect(ledger.boundaries).toEqual(before.boundaries);
      expect(h.playerCalls).toHaveLength(2);
    });
  });

  // call-continuation-22: none started, the call held instead, where a branch
  // was switched since the call's last observation (call-continuation-4).
  it('makes no preparation call where a branch was switched at the same commit since the call last observed it, and holds the call', async () => {
    let harness: Harness | undefined;
    await withHarness(keptPlayers(() => harness!.cwd), keptJudges(), async (h) => {
      harness = h;
      const before = await parkKept(h);
      const head = h.git('rev-parse', 'HEAD');
      h.git('checkout', '-q', '-b', 'elsewhere');
      expect(h.git('rev-parse', 'HEAD')).toBe(head);
      let worked = false;
      const outcome = await prepare(h, async () => {
        worked = true;
      });
      expect(outcome).toEqual({ status: 'refused' });
      expect(worked).toBe(false);
      expect(actionIds(h)).toEqual(HELD_ACTIONS);
      expect(h.runtime.describe!().lastError?.cause?.code).toBe('foreign-change');
      const ledger = h.hostCapabilities.effectLedger.snapshot();
      expect(ledger.logicalOperations[0]).toEqual({
        ...before.logicalOperations[0],
        checkpointRestorationEligible: true,
      });
      expect(ledger.boundaries).toEqual(before.boundaries);
      expect(h.playerCalls).toHaveLength(2);
    });
  });

  for (const change of ['an untracked file', 'an edit of a file the call had not touched'] as const) {
    it(`admits ${change}: the continuation passes its check, the receipt counts it as present before the player's work, and a new session is told of it`, async () => {
      let harness: Harness | undefined;
      const path = change === 'an untracked file' ? 'prep.txt' : 'other.txt';
      await withHarness(
        keptPlayers(() => harness!.cwd, async () => {
          harness!.git('add', '-A');
          harness!.git('commit', '-qm', 'the step');
          return { status: 'ok', finalText: 'Committed the edit.' };
        }),
        keptJudges(guard('committed')),
        async (h) => {
          harness = h;
          const before = await parkKept(h);
          const [operation] = before.logicalOperations;
          const outcome = await prepare(h, async () => {
            await writeFile(join(h.cwd, path), 'prepared\n');
            return 'repaired';
          });
          expect(outcome).toEqual({ status: 'done', value: 'repaired' });
          const observed = JSON.parse(JSON.stringify(await h.hostCapabilities.repository.observe()));
          let ledger = h.hostCapabilities.effectLedger.snapshot();
          // The observation after the change takes the place of the call's
          // last observation; the kept baseline and every boundary stay.
          expect(ledger.logicalOperations[0]).toEqual({ ...operation, checkpoint: observed });
          expect(ledger.boundaries).toEqual(before.boundaries);
          expect(ledger.logicalOperations[0]!.originalBaseline.projection).not.toHaveProperty(path);
          expect(actionIds(h)).toEqual(['retry:START']);
          // The admission is the ledger's: a restored runtime reads it alike.
          if (change === 'an untracked file') {
            await h.restart();
            expect(actionIds(h)).toEqual(['retry:START']);
          }

          const applied = await apply(h, 'retry:START', 'retry-after-preparation');
          expect(applied.disposition).toBe('executed');
          expect(h.runtime.describe!().state.stateId).toBe('done');
          // The continuation ran on a new session, told the admitted path
          // as a preparation's, never the call's own edit.
          const continued = h.playerCalls[2]!;
          expect(continued.options).toEqual({ resume: false, continuedCall: true });
          const group = change === 'an untracked file' ? 'untracked' : 'modified';
          expect(continued.prompt).toContain(
            `> Uncommitted changes present before this call, belonging to the Boss or made by a preparation for this call:\n> - ${group}: ${path}\n`,
          );
          expect(continued.prompt).not.toMatch(/> - \w+: .*file\.txt/);
          ledger = h.hostCapabilities.effectLedger.snapshot();
          const third = ledger.boundaries[2]!;
          expect(third.check).toBe('passed');
          expect(third.baseline).toEqual(observed);
          // The receipt stays drawn from the kept baseline, the admitted
          // entry counted in its projection and accounted as pre-existing.
          const receipt = ledger.logicalOperations[0]!.logicalReceipt!;
          expect(receipt.classification).toBe('one-descendant-commit');
          expect(receipt.baseline.head).toBe(operation!.originalBaseline.head);
          expect(receipt.baseline.projection).toHaveProperty(path);
          expect(receipt.baseline.projection).not.toHaveProperty('file.txt');
          expect(receipt.preExisting?.absorbed).toEqual([path]);
          expect(third.callReceipt).toEqual(receipt);
          expect(ledger.logicalOperations[0]!.originalBaseline).toEqual(operation!.originalBaseline);
        },
        createRuntime,
        change === 'an untracked file' ? undefined : addOther,
      );
    });
  }

  for (const change of ['commits', 'switches the branch at the same commit', "alters the call's own change"] as const) {
    it(`holds the call where the preparation ${change}, starting no exchange`, async () => {
      let harness: Harness | undefined;
      await withHarness(keptPlayers(() => harness!.cwd), keptJudges(), async (h) => {
        harness = h;
        const before = await parkKept(h);
        const outcome = await prepare(h, async () => {
          if (change === 'commits') {
            await writeFile(join(h.cwd, 'prep.txt'), 'prepared\n');
            h.git('add', 'prep.txt');
            h.git('commit', '-qm', 'prepared');
          } else if (change === 'switches the branch at the same commit') {
            h.git('checkout', '-q', '-b', 'elsewhere');
          } else {
            await writeFile(join(h.cwd, 'file.txt'), 'prepared over the edit\n');
          }
          return 'done';
        });
        expect(outcome).toEqual({ status: 'done', value: 'done' });
        const ledger = h.hostCapabilities.effectLedger.snapshot();
        // Held with its last passing observation the one before the change.
        expect(ledger.logicalOperations[0]).toEqual({
          ...before.logicalOperations[0],
          checkpointRestorationEligible: true,
        });
        expect(actionIds(h)).toEqual(HELD_ACTIONS);
        expect(h.runtime.describe!().lastError?.cause?.code).toBe('foreign-change');
        const refused = await apply(h, 'retry:START', 'retry-after-held');
        expect(refused.disposition).toBe('rejected');
        expect(h.playerCalls).toHaveLength(2);
        expect(h.hostCapabilities.effectLedger.snapshot().boundaries).toHaveLength(2);
      });
    });
  }

  it("leaves a call that keeps no baseline its next exchange's own baseline, which takes the preparation's file and passes its end check", async () => {
    let harness: Harness | undefined;
    await withHarness(
      [
        () => ({ status: 'ok', finalText: 'Still working.' }),
        failed,
        async () => {
          await writeFile(join(harness!.cwd, 'file.txt'), 'completed\n');
          harness!.git('add', 'file.txt');
          harness!.git('commit', '-qm', 'the step');
          return { status: 'ok', finalText: 'Committed.' };
        },
      ],
      [notYet('Nothing changed yet.', 'Make the commit and report.'), guard('committed')],
      async (h) => {
        harness = h;
        await h.turn('change the file');
        expect(actionIds(h)).toEqual(['retry:START']);
        const before = h.hostCapabilities.effectLedger.snapshot();
        expect(before.logicalOperations).toEqual([]);
        const outcome = await prepare(h, async () => {
          await writeFile(join(h.cwd, 'prep.txt'), 'prepared\n');
        });
        expect(outcome).toEqual({ status: 'done', value: undefined });
        // Nothing stored: the change is the next exchange's baseline.
        expect(h.hostCapabilities.effectLedger.snapshot()).toEqual(before);
        await apply(h, 'retry:START', 'retry-keepless');
        expect(h.runtime.describe!().state.stateId).toBe('done');
        const last = h.hostCapabilities.effectLedger.snapshot().boundaries.at(-1)!;
        expect(last.baseline.projection).toHaveProperty('prep.txt');
        expect(last.check).toBe('passed');
        expect(last.physicalReceipt?.classification).toBe('one-descendant-commit');
      },
    );
  });

  // call-continuation-22; playbook-runtime-94: past its first exchange, a
  // call that keeps no baseline lists a preparation's file as the Boss's or
  // a preparation's, its first exchange the Boss's alone.
  it("lists a preparation's file to a later exchange of a call that keeps no baseline as the Boss's or a preparation's", async () => {
    let harness: Harness | undefined;
    await withHarness(
      [
        () => ({ status: 'ok', finalText: 'Still working.' }),
        failed,
        async () => {
          await writeFile(join(harness!.cwd, 'file.txt'), 'completed\n');
          harness!.git('add', 'file.txt');
          harness!.git('commit', '-qm', 'the step');
          return { status: 'ok', finalText: 'Committed.' };
        },
      ],
      [notYet('Nothing changed yet.', 'Make the commit and report.'), guard('committed')],
      async (h) => {
        harness = h;
        await h.turn('change the file');
        expect(h.hostCapabilities.effectLedger.snapshot().logicalOperations).toEqual([]);
        expect(h.playerCalls[0]!.prompt).toContain(
          '> Uncommitted changes present before this call, belonging to the Boss:\n> - untracked: boss.txt\n',
        );
        await prepare(h, async () => {
          await writeFile(join(h.cwd, 'prep.txt'), 'prepared\n');
        });
        await apply(h, 'retry:START', 'retry-keepless');
        expect(h.runtime.describe!().state.stateId).toBe('done');
        const continued = h.playerCalls[2]!;
        expect(continued.options).toEqual({ resume: false, continuedCall: true });
        expect(continued.prompt).toContain(
          '> Uncommitted changes present before this call, belonging to the Boss or made by a preparation for this call:\n> - untracked: boss.txt, prep.txt\n',
        );
      },
      createRuntime,
      async (cwd) => {
        await writeFile(join(cwd, 'boss.txt'), 'the Boss\'s\n');
      },
    );
  });

  // call-continuation-22: a root file named `__proto__` kept among a
  // preparation's admitted paths (call-continuation-4).
  it("keeps a root file named __proto__ among a preparation's admitted paths, the receipt counting it as present before the player's work", async () => {
    let harness: Harness | undefined;
    const own = (value: object) => Object.prototype.hasOwnProperty.call(value, '__proto__');
    await withHarness(
      keptPlayers(() => harness!.cwd, async () => {
        harness!.git('add', '-A');
        harness!.git('commit', '-qm', 'the step');
        return { status: 'ok', finalText: 'Committed the edit.' };
      }),
      keptJudges(guard('committed')),
      async (h) => {
        harness = h;
        await parkKept(h);
        expect(await prepare(h, async () => {
          await writeFile(join(h.cwd, '__proto__'), 'prepared\n');
          return 'repaired';
        })).toEqual({ status: 'done', value: 'repaired' });
        let ledger = h.hostCapabilities.effectLedger.snapshot();
        // The call's last observation keeps the path as its own entry.
        expect(own(ledger.logicalOperations[0]!.checkpoint!.projection)).toBe(true);
        expect(actionIds(h)).toEqual(['retry:START']);
        expect((await apply(h, 'retry:START', 'retry-after-preparation')).disposition).toBe('executed');
        expect(h.runtime.describe!().state.stateId).toBe('done');
        ledger = h.hostCapabilities.effectLedger.snapshot();
        expect(ledger.boundaries[2]!.check).toBe('passed');
        const receipt = ledger.logicalOperations[0]!.logicalReceipt!;
        expect(own(receipt.baseline.projection)).toBe(true);
        expect(receipt.preExisting?.absorbed).toEqual(['__proto__']);
      },
    );
  });

  it('records nothing for a held call, which stays held', async () => {
    let harness: Harness | undefined;
    await withHarness(keptPlayers(() => harness!.cwd), keptJudges(), async (h) => {
      harness = h;
      await parkKept(h);
      await writeFile(join(h.cwd, 'foreign.txt'), 'foreign\n');
      expect(await prepare(h, async () => undefined)).toEqual({ status: 'refused' });
      const held = h.hostCapabilities.effectLedger.snapshot();
      let worked = false;
      const outcome = await prepare(h, async () => {
        worked = true;
        await writeFile(join(h.cwd, 'prep.txt'), 'prepared\n');
      });
      expect(outcome).toEqual({ status: 'done', value: undefined });
      expect(worked).toBe(true);
      expect(h.hostCapabilities.effectLedger.snapshot()).toEqual(held);
      expect(actionIds(h)).toEqual(HELD_ACTIONS);
    });
  });

  it("admits nothing for a call that waits on a question, whose answer's own check then holds it", async () => {
    let harness: Harness | undefined;
    await withHarness(
      [
        async () => {
          await writeFile(join(harness!.cwd, 'file.txt'), 'draft\n');
          return { status: 'ok', finalText: 'Should the file keep its name?', resumeToken: 'session-1' };
        },
      ],
      [guard('needsBossReply')],
      async (h) => {
        harness = h;
        expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
        const before = h.hostCapabilities.effectLedger.snapshot();
        expect(before.logicalOperations[0]!.pendingQuestion).toBeDefined();
        const outcome = await prepare(h, async () => {
          await writeFile(join(h.cwd, 'prep.txt'), 'prepared\n');
        });
        expect(outcome).toEqual({ status: 'done', value: undefined });
        expect(h.hostCapabilities.effectLedger.snapshot()).toEqual(before);
        expect((await h.turn('Rename it.')).outcome).toBe('no-action');
        expect(h.playerCalls).toHaveLength(1);
        expect(actionIds(h)).toEqual(HELD_ACTIONS);
      },
      createDeferredRuntime,
    );
  });

  for (const ending of ['fails', 'is aborted'] as const) {
    for (const change of ['admitted', 'held'] as const) {
      it(`judges the change of a preparation that ${ending} (${change}) before its error surfaces`, async () => {
        let harness: Harness | undefined;
        await withHarness(keptPlayers(() => harness!.cwd), keptJudges(), async (h) => {
          harness = h;
          const before = await parkKept(h);
          const controller = new AbortController();
          const error = new Error('The Captain preparation call failed.');
          await expect(
            prepare(
              h,
              async () => {
                await writeFile(
                  join(h.cwd, change === 'admitted' ? 'prep.txt' : 'file.txt'),
                  'prepared\n',
                );
                if (ending === 'fails') throw error;
                controller.abort(new Error('Boss cancelled the preparation.'));
                throw controller.signal.reason;
              },
              controller.signal,
            ),
          ).rejects.toThrow(ending === 'fails' ? error.message : 'Boss cancelled the preparation.');
          const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
          if (change === 'admitted') {
            expect(operation!.checkpoint!.projection).toHaveProperty('prep.txt');
            expect(operation!.checkpointRestorationEligible).toBe(false);
            expect(actionIds(h)).toEqual(['retry:START']);
          } else {
            expect(operation).toEqual({
              ...before.logicalOperations[0],
              checkpointRestorationEligible: true,
            });
            expect(actionIds(h)).toEqual(HELD_ACTIONS);
          }
        });
      });
    }
  }
});

// playbook-runtime-37: the effect boundary every player-call trace pair of a
// governed exchange names, read against the host's own ledger.
const boundaryOf = (event: PlaybookTraceEvent): unknown =>
  (event.payload as { boundary?: unknown }).boundary;

// playbook-runtime-73: variants of the step's machine for the exits by which
// Boss's answer to a `deferred` question comes to rest without entering the
// bound boundary.
interface MachineVariant {
  /** Overrides of the worker's input on an entry of `work` after Boss's answer. */
  readonly answeredInput?: (context: { retried: boolean }) => Record<string, unknown>;
  /** Where Boss's answer goes from the waiting state. */
  readonly answerTarget?: 'work' | 'failed' | 'other' | 'nested';
  /** Whether an error of `work` after Boss's answer re-enters `work` once. */
  readonly retryOnce?: boolean;
  /** Whether an error of `work` after Boss's answer calls the nested playbook. */
  readonly errorCallsNested?: boolean;
}

function variantMachine(variant: MachineVariant) {
  const playerState = (stateId: 'work' | 'other', sourceItem: string) => ({
    tags: ['playbook.busy'],
    meta: metadata(stateId, 'Make the step commit', 'worker'),
    invoke: {
      src: 'player',
      input: ({ context }: { context: VariantContext }) => {
        const answered =
          context.pendingBossQuestion !== undefined && context.bossReply !== undefined;
        return {
          stateId,
          role: 'worker',
          sourceItem,
          prompt: `Make the commit: ${context.task}`,
          ...(answered
            ? {
                pendingBossQuestion: context.pendingBossQuestion,
                bossReply: context.bossReply,
              }
            : {}),
          result: OUTCOMES,
          ...(answered && stateId === 'work'
            ? (variant.answeredInput?.({ retried: context.retried }) ?? {})
            : {}),
        };
      },
      onDone: [
        {
          guard: ({ event }: { event: { output: unknown } }) =>
            (event.output as { guard: string }).guard === 'needsBossReply',
          target: 'awaitBossReply',
          actions: [
            {
              type: 'playbook.acceptedOutcome',
              params: { source: stateId, target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' },
            },
            assign({
              pendingBossQuestion: ({ event }: { event: { output: unknown } }) => ({
                questionId: 'work',
                resumeStateId: stateId,
                sourceItem,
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
              params: { source: stateId, target: 'done', acceptedOutcome: 'committed' },
            },
            assign({
              pendingBossQuestion: () => undefined,
              bossReply: () => undefined,
            }),
          ],
        },
      ],
      onError: [
        ...(variant.retryOnce === true && stateId === 'work'
          ? [
              {
                guard: ({ context }: { context: VariantContext }) =>
                  context.bossReply !== undefined && !context.retried,
                target: 'work',
                reenter: true,
                actions: assign({ retried: () => true }),
              },
            ]
          : []),
        ...(variant.errorCallsNested === true && stateId === 'work'
          ? [
              {
                guard: ({ context }: { context: VariantContext }) => context.bossReply !== undefined,
                target: 'nested',
                actions: assign({ lastError: ({ event }: { event: { error: unknown } }) => event.error }),
              },
            ]
          : []),
        {
          target: 'failed',
          actions: assign({ lastError: ({ event }: { event: { error: unknown } }) => event.error }),
        },
      ],
    },
  });
  return createMachine(
    {
      id: 'continuation-flow',
      initial: 'ready',
      context: {
        task: '',
        pendingBossQuestion: undefined,
        bossReply: undefined,
        lastError: undefined,
        retried: false,
      } as VariantContext,
      states: {
        ready: {
          tags: ['playbook.parked'],
          meta: metadata('ready', 'Waiting'),
          on: {
            START: {
              target: 'work',
              actions: assign({ task: ({ event }) => (event as unknown as { text: string }).text }),
            },
          },
        },
        work: playerState('work', 'FLOW-1'),
        other: playerState('other', 'FLOW-2'),
        // A nested playbook's call, as compiled: suspended while the child runs.
        nested: {
          tags: ['playbook.suspended'],
          meta: metadata('nested', 'Call the child'),
          invoke: {
            src: 'playbook',
            input: ({ context }: { context: VariantContext }) => ({
              stateId: 'nested',
              sourceItem: 'FLOW-3',
              playbookId: 'child',
              text: context.bossReply ?? '',
            }),
            onDone: 'done',
            onError: {
              target: 'failed',
              actions: assign({ lastError: ({ event }: { event: { error: unknown } }) => event.error }),
            },
          },
        },
        awaitBossReply: {
          tags: ['playbook.parked'],
          meta: metadata('awaitBossReply', 'Waiting for Boss'),
          on: {
            BOSS_REPLY: {
              target: variant.answerTarget ?? 'work',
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
    } as never,
    { actions: { 'playbook.acceptedOutcome': () => undefined } },
  );
}

interface VariantContext {
  task: string;
  pendingBossQuestion:
    | {
        questionId: string;
        resumeStateId: string;
        sourceItem: string;
        asker: { kind: 'role'; roleId: string };
        question: string;
      }
    | undefined;
  bossReply: string | undefined;
  lastError: unknown;
  retried: boolean;
}

const deferredVariantRuntime = (variant: MachineVariant): typeof createRuntime => {
  const outcomes = {
    committed: { fields: {}, repositoryDisposition: 'one-descendant-commit' as const },
    needsBossReply: {
      fields: { question: 'presentation' as const },
      repositoryDisposition: 'deferred' as const,
    },
  };
  return ((options: Parameters<typeof createRuntime>[0]) =>
    createXStatePlaybookRuntime(variantMachine(variant) as never, {
      label: 'continuation-flow',
      compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: () => ({}),
      entryEvent: { type: 'START', textField: 'text' },
      roleStates: {
        work: { role: 'worker', label: 'Make the step commit' },
        other: { role: 'worker', label: 'Make the step commit' },
      },
      resumableStateIds: new Set(['work', 'other']),
      outcomeAuthority: {
        governedPlayerStates: { work: outcomes, other: outcomes },
      },
    })(options)) as unknown as typeof createRuntime;
};



describe('the effect boundary on each player-call trace pair (playbook-runtime-37)', () => {
  const askAfterEdit = (cwd: () => string): PlayerScript => async () => {
    await writeFile(join(cwd(), 'file.txt'), 'edited\n');
    return { status: 'ok', finalText: 'Should I commit the edit?', resumeToken: 'session-1' };
  };

  it("names the call's own boundary on both events of each exchange: the asking exchange, Boss's answer and the follow-up, in the ledger's order", async () => {
    let harness: Harness | undefined;
    await withHarness(
      [
        askAfterEdit(() => harness!.cwd),
        () => ({ status: 'ok', finalText: 'Still verifying before the commit.', resumeToken: 'session-1' }),
        commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
      ],
      [guard('needsBossReply'), notYet('Not committed.', FOLLOW_UP), guard('committed')],
      async (h) => {
        harness = h;
        expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
        expect((await h.turn('Yes, commit it.')).outcome).toBe('terminal');
        const ledger = h.hostCapabilities.effectLedger.snapshot();
        expect(ledger.logicalOperations).toHaveLength(1);
        const [operation] = ledger.logicalOperations;
        expect(operation!.boundaryIds).toHaveLength(3);
        const { started, finished } = playerPairs(h.traces);
        expect(started).toHaveLength(3);
        // Each exchange's pair names its boundary, in the operation's order:
        // the answer's exchange the continuation's boundary, the follow-up
        // its own.
        expect(started.map(boundaryOf)).toEqual(operation!.boundaryIds);
        expect(finished.map(boundaryOf)).toEqual(operation!.boundaryIds);
        expect(started.map(({ callId }) => ledger.boundaries.find((b) => b.callId === callId)!.boundaryId))
          .toEqual(operation!.boundaryIds);
      },
      createDeferredRuntime,
    );
  });

  it("names another call's boundaries on that call's exchanges", async () => {
    let harness: Harness | undefined;
    const nothing = (): PlayerResult => ({ status: 'ok', finalText: 'Still thinking.', resumeToken: 'session-1' });
    await withHarness(
      [nothing, nothing, nothing, commitStep(() => harness!.git, () => harness!.cwd, 'Committed the step.')],
      [
        notYet('Not done.', 'Finish and report.'),
        notYet('Not done.', 'Finish and report.'),
        notYet('Still not committed after two follow-ups.', 'Finish and report.'),
        guard('committed'),
      ],
      async (h) => {
        harness = h;
        expect((await h.turn('change the file')).outcome).toBe('failed');
        h.classify = () => '{"type":"START"}';
        expect((await h.turn('Do something else instead.')).outcome).toBe('terminal');
        const ledger = h.hostCapabilities.effectLedger.snapshot();
        const { started, finished } = playerPairs(h.traces);
        expect(started).toHaveLength(4);
        const byCallId = (event: PlaybookTraceEvent) =>
          ledger.boundaries.find(({ callId }) => callId === event.callId)!.boundaryId;
        expect(started.map(boundaryOf)).toEqual(started.map(byCallId));
        expect(finished.map(boundaryOf)).toEqual(finished.map(byCallId));
        expect(new Set(started.map(boundaryOf)).size).toBe(4);
        // The fresh call's boundary is none of the ended call's.
        const ended = callOf(started[0]!);
        const endedBoundaries = started.filter((event) => callOf(event) === ended).map(boundaryOf);
        expect(endedBoundaries).toHaveLength(3);
        expect(endedBoundaries).not.toContain(boundaryOf(started[3]!));
        expect(callOf(started[3]!)).not.toBe(ended);
      },
    );
  });
});

// playbook-runtime-73: the Captain-hosted repository capability over a
// ledger store whose write of a boundary's completion fails once armed: the
// host's own continuation then fails while it still holds the claim.
const failingCompletionHost =
  (state: { armed: boolean; failed: number }) =>
  async (cwd: string): Promise<Harness['hostCapabilities']> => {
    let ledger = emptyPlaybookEffectLedger();
    const attempt = { attemptId: randomUUID(), attemptNumber: 1 };
    const sessionId = randomUUID();
    const capabilities = await createRepositoryEffectCapabilities({
      cwd,
      catalog: {
        'continuation-flow': {
          id: 'continuation-flow',
          artifactSchema: 3,
          requiredRoleIds: ['worker'],
          concurrentRoleSets: [],
        },
      },
      sessionId,
      sessionLease: { sessionId, ownerToken: randomUUID(), assertOwner: async () => undefined },
      createWriteAhead: () => ({
        snapshot: () => ledger,
        writeAhead: async (authority: unknown, commands: any[]) => {
          const completes = commands.some(
            (command) =>
              command.kind === 'replace-boundaries' &&
              command.replacements.some(
                ({ expected, next }: { expected: { physicalReceipt?: unknown }; next: { physicalReceipt?: unknown } }) =>
                  expected.physicalReceipt === undefined && next.physicalReceipt !== undefined,
              ),
          );
          if (state.armed && completes) {
            state.failed += 1;
            throw new Error('the completion could not be saved');
          }
          ledger = applyEffectLedgerCommands(ledger, authority, attempt, commands);
          return ledger;
        },
      }),
    });
    return (capabilities as Record<string, unknown>)['continuation-flow'] as Harness['hostCapabilities'];
  };

describe("Boss's answer to a deferred question whose machine comes to rest before its exchange (playbook-runtime-73)", () => {
  const ANSWER = 'Yes, commit it.';
  const askAfterEdit = (cwd: () => string): PlayerScript => async () => {
    await writeFile(join(cwd(), 'file.txt'), 'edited\n');
    return { status: 'ok', finalText: 'Should I commit the edit?', resumeToken: 'session-1' };
  };
  // The ledger after a continuation that began no player call: the
  // continuation's boundary completed unchanged on its own, the call's
  // cumulative receipt the asking exchange's edit, and the operation bound
  // again with no question.
  const expectContinuationUnentered = (h: Harness): void => {
    const ledger = h.hostCapabilities.effectLedger.snapshot();
    expect(ledger.boundaries.map(({ callId }) => callId)).toEqual(['player-1', 'player-2']);
    expect(ledger.boundaries[1]!.physicalReceipt?.classification).toBe('unchanged');
    expect(ledger.boundaries[1]!.callReceipt?.classification).toBe('worktree-only-change');
    expect(ledger.boundaries[1]!.check).toBe('passed');
    expect(ledger.logicalOperations).toHaveLength(1);
    const [operation] = ledger.logicalOperations;
    expect(operation!.boundaryIds).toEqual(ledger.boundaries.map(({ boundaryId }) => boundaryId));
    expect(operation!.pendingQuestion).toBeUndefined();
    expect(operation!.logicalReceipt).toBeUndefined();
    // Only the asking exchange was traced.
    expect(playerPairs(h.traces).started).toHaveLength(1);
  };
  const ask = async (h: Harness): Promise<void> => {
    expect((await h.turn('change the file')).state.stateId).toBe('awaitBossReply');
  };

  it('settles where the turn is stopped before the bound player state invokes its player, which is not called', async () => {
    let harness: Harness | undefined;
    const controller = new AbortController();
    await withHarness(
      [askAfterEdit(() => harness!.cwd)],
      [guard('needsBossReply')],
      async (h) => {
        harness = h;
        await ask(h);
        const result = await h.runtime.handleBossInput({ text: ANSWER, signal: controller.signal });
        expect(result.outcome).toBe('aborted');
        expect(h.playerCalls).toHaveLength(1);
        expectContinuationUnentered(h);
        const described = h.runtime.describe!();
        expect(described.state.stateId).toBe('failed');
        expect(described.lastError).toMatchObject({ message: 'Boss stopped.', cause: { code: 'aborted' } });
        expect(described.actions.map(({ id }) => id)).toEqual(['retry:START']);
        expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
      },
      createDeferredRuntime,
      undefined,
      // Boss stops the turn as the host starts the continuation's boundary.
      (capabilities) => {
        const { repository } = capabilities;
        const runDeferred = repository.runDeferred as unknown as (options: {
          mode: string;
          operation: (context: unknown) => Promise<unknown>;
        }) => Promise<unknown>;
        return {
          ...capabilities,
          repository: {
            ...repository,
            runDeferred: (async (options: { mode: string; operation: (context: unknown) => Promise<unknown> }) =>
              await runDeferred.call(
                repository,
                options.mode !== 'continue'
                  ? options
                  : {
                      ...options,
                      operation: async (context: unknown) => {
                        controller.abort(new Error('Boss stopped.'));
                        return await options.operation(context);
                      },
                    },
              )) as unknown as typeof repository.runDeferred,
          },
        };
      },
    );
  }, 20_000);

  // A rejection is a failure whatever its reason.
  it.each([undefined, null])("settles the turn where the answer's player call rejects with %s as it does for an Error", async (reason) => {
    const answer = async (rejection: unknown) => {
      let observed: unknown;
      await withHarness(
        [async () => ({ status: 'ok', finalText: 'Should I commit?', resumeToken: 'session-1' }), async () => { throw rejection; }],
        [guard('needsBossReply')],
        async (h) => {
          await ask(h);
          const settled = await h.turn(ANSWER).then(
            () => 'resolved',
            (error: unknown) => (Object.is(error, rejection) ? 'rejected with the reason' : error),
          );
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          let view: unknown;
          try {
            const { state, actions } = h.runtime.describe!();
            view = { stateId: state.stateId, actions: actions.map(({ id }) => id) };
          } catch (error) {
            view = (error as Error).message;
          }
          observed = {
            settled,
            view,
            open: ledger.logicalOperations.map((operation) => operation.logicalReceipt === undefined),
            unresolved: h.runtime.unresolvedEffectEnvelopes?.().length,
          };
        },
        createDeferredRuntime,
      );
      return observed;
    };
    const expected = await answer(new Error('transport down'));
    expect(expected).toMatchObject({ settled: 'rejected with the reason' });
    expect(await answer(reason)).toEqual(expected);
  }, 20_000);

  it("settles where the answered step's input names no declared role, calling no player", async () => {
    let harness: Harness | undefined;
    await withHarness(
      [askAfterEdit(() => harness!.cwd)],
      [guard('needsBossReply')],
      async (h) => {
        harness = h;
        await ask(h);
        await expect(h.turn(ANSWER)).rejects.toThrow('continuation-flow player input role must name a declared local role');
        expect(h.playerCalls).toHaveLength(1);
        expectContinuationUnentered(h);
        // Observed: an input the runtime refuses is a control-plane error,
        // which closes deferred settlement as indeterminate even though the
        // host completed the boundary with its receipt.
        expect(() => h.runtime.describe!()).toThrow('deferred settlement recovery is required');
      },
      deferredVariantRuntime({ answeredInput: () => ({ role: 'ghost' }) }),
    );
  }, 20_000);

  // playbook-runtime-73: a valid reply resumes the working state of the
  // player that asked, and nothing else. A machine whose transition for the
  // reply goes anywhere else is refused before the host is asked to continue:
  // the question stays bound and pending, and no player, script or nested
  // playbook starts.
  for (const target of ['failed', 'other', 'nested'] as const) {
    it(`refuses Boss's answer whose transition enters ${target}, not the state of the player that asked, consuming nothing`, async () => {
      let harness: Harness | undefined;
      const children: unknown[] = [];
      await withHarness(
        [askAfterEdit(() => harness!.cwd)],
        [guard('needsBossReply')],
        async (h) => {
          harness = h;
          await ask(h);
          h.callPlaybook = async (request) => {
            children.push(request);
            throw new Error('unexpected child');
          };
          const before = JSON.parse(JSON.stringify(h.hostCapabilities.effectLedger.snapshot()));
          await expect(h.turn(ANSWER)).rejects.toThrow(
            /does not resume work, the state of the player that asked/,
          );
          expect(h.playerCalls).toHaveLength(1);
          expect(children).toEqual([]);
          expect(h.hostCapabilities.effectLedger.snapshot()).toEqual(before);
          const [operation] = before.logicalOperations;
          expect(operation.boundaryIds).toHaveLength(1);
          expect(operation.pendingQuestion?.question).toBe('Should I commit the edit?');
          expect(playerPairs(h.traces).started).toHaveLength(1);
          // The run still waits on the question, with nothing to reconcile.
          const described = h.runtime.describe!();
          expect(described.state.stateId).toBe('awaitBossReply');
          expect(described.pendingQuestions.map(({ question }) => question)).toEqual([
            'Should I commit the edit?',
          ]);
          expect(described.actions).toEqual([]);
          expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
          // Answering again is refused the same way, still consuming nothing.
          await expect(h.turn(ANSWER)).rejects.toThrow(
            /does not resume work, the state of the player that asked/,
          );
          expect(h.playerCalls).toHaveLength(1);
          expect(children).toEqual([]);
          expect(h.hostCapabilities.effectLedger.snapshot()).toEqual(before);
          expect(h.runtime.describe!().state.stateId).toBe('awaitBossReply');
        },
        deferredVariantRuntime({ answerTarget: target }),
      );
    }, 20_000);
  }

  it("settles where the position the answer's exchange starts from cannot be saved, calling no player", async () => {
    let harness: Harness | undefined;
    await withHarness(
      [askAfterEdit(() => harness!.cwd)],
      [guard('needsBossReply')],
      async (h) => {
        harness = h;
        await ask(h);
        // The second position after the answer: the exchange's own, after
        // the one saved before the host is asked to continue.
        let saves = 0;
        h.onPosition = () => {
          if (++saves === 2) throw new Error('disk full');
        };
        const result = await h.turn(ANSWER);
        expect(result.outcome).toBe('failed');
        expect(h.playerCalls).toHaveLength(1);
        expectContinuationUnentered(h);
        const described = h.runtime.describe!();
        expect(described.state.stateId).toBe('failed');
        expect(described.lastError).toMatchObject({ message: 'disk full', cause: { code: 'runtime-defect' } });
        expect(described.actions.map(({ id }) => id)).toEqual(['retry:START']);
        expect(h.runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
      },
      createDeferredRuntime,
      undefined,
      undefined,
      true,
    );
  }, 20_000);

  it("does not settle the continuation early where the step's error re-enters it, and its second invocation calls the player with Boss's answer under the continuation's boundary", async () => {
    let harness: Harness | undefined;
    await withHarness(
      [
        askAfterEdit(() => harness!.cwd),
        commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
      ],
      [guard('needsBossReply'), guard('committed')],
      async (h) => {
        harness = h;
        await ask(h);
        let saves = 0;
        h.onPosition = () => {
          if (++saves === 2) throw new Error('disk full');
        };
        expect((await h.turn(ANSWER)).outcome).toBe('terminal');
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.prompt).toContain(`Boss ⟶\n${ANSWER}`);
        const ledger = h.hostCapabilities.effectLedger.snapshot();
        expect(ledger.boundaries.map(({ callId }) => callId)).toEqual(['player-1', 'player-2']);
        const head = h.git('rev-parse', 'HEAD');
        expect(ledger.boundaries[1]!.physicalReceipt).toMatchObject({
          classification: 'one-descendant-commit',
          commitOid: head,
        });
        const [operation] = ledger.logicalOperations;
        expect(operation!.pendingQuestion).toBeUndefined();
        expect(operation!.logicalReceipt).toMatchObject({ classification: 'one-descendant-commit', commitOid: head });
        const { started, finished } = playerPairs(h.traces);
        expect(started.map(boundaryOf)).toEqual(operation!.boundaryIds);
        expect(finished.map(boundaryOf)).toEqual(operation!.boundaryIds);
        expect(h.runtime.describe!().actions).toEqual([]);
        expect(h.runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
      },
      deferredVariantRuntime({ retryOnce: true }),
      undefined,
      undefined,
      true,
    );
  }, 20_000);

  it('sends nothing to the host where the position saved before it cannot be saved, the question still bound for Boss to answer again', async () => {
    let harness: Harness | undefined;
    const continued: string[] = [];
    await withHarness(
      [
        askAfterEdit(() => harness!.cwd),
        commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
      ],
      [guard('needsBossReply'), guard('committed')],
      async (h) => {
        harness = h;
        await ask(h);
        const before = h.hostCapabilities.effectLedger.snapshot();
        let failed = false;
        h.onPosition = () => {
          if (!failed) {
            failed = true;
            throw new Error('disk full');
          }
        };
        await expect(h.turn(ANSWER)).rejects.toThrow('disk full');
        expect(continued).toEqual([]);
        expect(h.playerCalls).toHaveLength(1);
        expect(h.hostCapabilities.effectLedger.snapshot()).toEqual(before);
        expect(before.logicalOperations[0]!.pendingQuestion?.question).toBe('Should I commit the edit?');
        const described = h.runtime.describe!();
        expect(described.state.stateId).toBe('awaitBossReply');
        expect(described.actions).toEqual([]);
        expect(playerPairs(h.traces).started).toHaveLength(1);
        // Boss answers again, and the call goes on.
        expect((await h.turn(ANSWER)).outcome).toBe('terminal');
        expect(continued).toEqual(['continue']);
        expect(h.playerCalls).toHaveLength(2);
        expect(h.playerCalls[1]!.prompt).toContain(`Boss ⟶\n${ANSWER}`);
        const [operation] = h.hostCapabilities.effectLedger.snapshot().logicalOperations;
        expect(operation!.boundaryIds).toHaveLength(2);
        expect(operation!.logicalReceipt?.classification).toBe('one-descendant-commit');
      },
      createDeferredRuntime,
      undefined,
      (capabilities) => {
        const { repository } = capabilities;
        const runDeferred = repository.runDeferred as unknown as (options: { mode: string }) => Promise<unknown>;
        return {
          ...capabilities,
          repository: {
            ...repository,
            runDeferred: (async (options: { mode: string }) => {
              if (options.mode === 'continue') continued.push(options.mode);
              return await runDeferred.call(repository, options);
            }) as unknown as typeof repository.runDeferred,
          },
        };
      },
      true,
    );
  }, 20_000);

  // playbook-runtime-73: a host that fails to save the completion of the
  // answer's exchange, after its player ran, while it still holds the
  // worktree's claim, rejects the continuation. The error transition that
  // rejection drives starts no player, script or nested playbook.
  for (const variant of [
    { name: 'enters the step again', retryOnce: true },
    { name: 'calls a nested playbook', errorCallsNested: true },
  ] as const) {
    it(`starts no further work where the host fails to save the completion of the answer's exchange and its error transition ${variant.name}`, async () => {
      let harness: Harness | undefined;
      const host = { armed: false, failed: 0 };
      const children: unknown[] = [];
      await withHarness(
        [
          askAfterEdit(() => harness!.cwd),
          commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
        ],
        [guard('needsBossReply'), guard('committed'), guard('committed')],
        async (h) => {
          harness = h;
          await ask(h);
          h.callPlaybook = async (request) => {
            children.push(request);
            return {
              state: 'settled',
              result: { status: 'ok', playbookId: request.playbookId, childSessionId: randomUUID() },
            };
          };
          host.armed = true;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const outcome = await Promise.race([
            h.turn(ANSWER).then(
              (result) => ({ settled: 'resolved' as const, result }),
              (error: unknown) => ({ settled: 'rejected' as const, error }),
            ),
            new Promise<{ settled: 'hung' }>((resolve) => {
              timer = setTimeout(() => resolve({ settled: 'hung' }), 5_000);
            }),
          ]);
          clearTimeout(timer);
          expect(outcome.settled, 'the turn neither resolved nor rejected within 5 s').toBe('rejected');
          const error = (outcome as { error: Error & { cause?: Error } }).error;
          if (variant.name === 'enters the step again') {
            expect(error.message).toBe('the completion could not be saved');
          } else {
            // Observed: here the turn rejects with the closure's error, the
            // host's failure its cause.
            expect(error.message).toMatch(/deferred settlement is indeterminate/);
            expect(error.cause?.message).toBe('the completion could not be saved');
          }
          // The host's completion write failed once, leaving the
          // continuation's boundary started with no receipt.
          expect(host.failed).toBe(1);
          const ledger = h.hostCapabilities.effectLedger.snapshot();
          expect(ledger.boundaries.map(({ callId }) => callId)).toEqual(['player-1', 'player-2']);
          expect(ledger.boundaries[1]!.physicalReceipt).toBeUndefined();
          // The player ran once for the answer, and nothing started after.
          expect(h.playerCalls).toHaveLength(2);
          expect(h.playerCalls[1]!.prompt).toContain(`Boss ⟶\n${ANSWER}`);
          expect(playerPairs(h.traces).started).toHaveLength(2);
          expect(children).toEqual([]);
          const entered = h.traces
            .filter(({ type }) => type === 'fsm.transition')
            .map(({ payload }) => (payload as { state: { stateId?: string } }).state.stateId);
          expect(entered.slice(-3)).toEqual(
            variant.name === 'enters the step again' ? ['work', 'work', 'failed'] : ['work', 'nested', 'failed'],
          );
          expect(() => h.runtime.describe!()).toThrow('deferred settlement recovery is required');
        },
        deferredVariantRuntime(variant),
        undefined,
        undefined,
        false,
        failingCompletionHost(host),
      );
    }, 20_000);
  }

  // playbook-runtime-73: the answer authorizes one player call. Where its
  // exchange entered the bound boundary and failed there (its start record
  // could not be saved), the host completes the boundary unchanged; a machine
  // whose error enters the step again then calls the player under a boundary
  // of its own, so the commit it makes is on a receipt.
  it("runs a player call entered again after the answer's exchange failed under a boundary of its own, never the completed one", async () => {
    let harness: Harness | undefined;
    await withHarness(
      [
        askAfterEdit(() => harness!.cwd),
        commitStep(() => harness!.git, () => harness!.cwd, 'Committed the edit.'),
      ],
      [guard('needsBossReply'), guard('committed')],
      async (h) => {
        harness = h;
        await ask(h);
        let lost = false;
        h.onStep = (step) => {
          if (!lost && step.exchange?.ordinal === 2 && step.result === undefined) {
            lost = true;
            throw new Error('process lost');
          }
        };
        await h.turn(ANSWER);
        const ledger = h.hostCapabilities.effectLedger.snapshot();
        const head = h.git('rev-parse', 'HEAD');
        const receipted = [
          ...ledger.boundaries.flatMap((b) => [b.physicalReceipt, b.callReceipt]),
          ...ledger.logicalOperations.map((o) => o.logicalReceipt),
        ].flatMap((receipt) => {
          const { commitOid, commits } = (receipt ?? {}) as { commitOid?: string; commits?: string[] };
          return [...(commitOid === undefined ? [] : [commitOid]), ...(commits ?? [])];
        });
        expect(h.git('rev-list', '--count', 'HEAD')).toBe('2');
        expect(h.playerCalls).toHaveLength(2);
        // Every commit a player made is on some receipt, and the entered-again
        // exchange ran under a third boundary of the same operation.
        expect(receipted).toContain(head);
        expect(ledger.boundaries.map(({ callId }) => callId)).toEqual(['player-1', 'player-2', 'player-3']);
        expect(ledger.boundaries[2]!.physicalReceipt?.commitOid).toBe(head);
      },
      deferredVariantRuntime({ retryOnce: true }),
    );
  }, 20_000);
});
