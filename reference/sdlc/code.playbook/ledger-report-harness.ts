// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Test support, never shipped: one real Git worktree, one shared-factory
// playbook of player steps, the real repository reconciler and the real
// Captain shell under the durable session host. Only the agents are scripted:
// each player exchange is a function that acts on the worktree and returns the
// player's reply, and the Captain's decisions, judges and closing replies are
// read from scripts. Each presented reply and each closing-reply prompt is
// collected, so a test reads what Boss was told turn by turn (CAPTAIN-97).

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime, emptyPlaybookEffectLedger, RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import { createSessionStore } from './session-store.js';
import { executionConfigFromPlan, loadLaunchPlan, openSessionHost } from './session-host.js';

export type Disposition = 'unchanged' | 'one-descendant-commit' | 'deferred';

/** One player step: its `committed` outcome and its Boss question's dispositions. */
export interface ReportStep {
  readonly id: string;
  readonly committed?: Disposition;
  readonly question?: Disposition;
}

export const CLOSING = 'An action just settled';
export const DECISION = 'Select exactly one action from the closed set';
export const CLASSIFIER = 'Classify the following Boss message';
export const PREPARATION = 'You are Captain preparing an interrupted playbook';
export const QUESTION_CHECK = 'Check whether existing instructions already answer';
export const JUDGE = 'This is hidden control work.';

const meta = (stateId: string, description: string, role?: string) => ({
  playbook: { stateId, description, ...(role ? { role } : {}) },
});

const OUTCOMES = {
  committed: "The step's work is committed.",
  needsBossReply:
    'The player asked Boss a question. Output shall include `question: <verbatim question>`.',
} as const;

/**
 * A registry entry for `flow`: its steps run in order, each a governed player
 * call of role `worker` that ends `committed` or asks Boss a question, and a
 * failure parks in `failed` keeping a JSON-safe `lastError`.
 */
export function reportFlowEntry(steps: readonly ReportStep[]) {
  const states: Record<string, any> = {
    ready: {
      tags: ['playbook.parked'],
      meta: meta('ready', 'Waiting'),
      on: { START: { target: steps[0]!.id, actions: assign({ task: ({ event }: any) => event.text }) } },
    },
    failed: {
      tags: ['playbook.parked'],
      meta: meta('failed', 'The step needs recovery'),
      on: { START: steps[0]!.id },
    },
    done: { type: 'final', meta: meta('done', 'Finished') },
    // The runtime reads a pending question in this one wait state, which
    // resumes the step that asked.
    awaitBossReply: {
      tags: ['playbook.parked'],
      meta: meta('awaitBossReply', 'Waiting for Boss'),
      on: {
        BOSS_REPLY: steps.map(({ id }) => ({
          guard: ({ context }: any) => context.pendingBossQuestion?.resumeStateId === id,
          target: id,
          actions: assign({ bossReply: ({ event }: any) => event.answer }),
        })),
        // A fresh directive leaves the wait and starts the flow again.
        START: {
          target: steps[0]!.id,
          actions: assign({
            task: ({ event }: any) => event.text,
            pendingBossQuestion: () => undefined,
            bossReply: () => undefined,
          }),
        },
      },
    },
  };
  steps.forEach((step, index) => {
    const next = steps[index + 1]?.id ?? 'done';
    const wait = 'awaitBossReply';
    states[step.id] = {
      tags: ['playbook.busy'],
      meta: meta(step.id, `Do ${step.id}`, 'worker'),
      invoke: {
        src: 'player',
        input: ({ context }: any) => ({
          stateId: step.id,
          role: 'worker',
          sourceItem: `FLOW-${index + 1}`,
          prompt: `${step.id}: ${context.task}`,
          ...(context.pendingBossQuestion?.resumeStateId === step.id && context.bossReply !== undefined
            ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply }
            : {}),
          result: OUTCOMES,
        }),
        onDone: [
          {
            guard: ({ event }: any) => event.output.guard === 'needsBossReply',
            target: wait,
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: step.id, target: wait, acceptedOutcome: 'needsBossReply' } },
              assign({
                pendingBossQuestion: ({ event }: any) => ({
                  questionId: step.id,
                  resumeStateId: step.id,
                  sourceItem: `FLOW-${index + 1}`,
                  asker: { kind: 'role' as const, roleId: 'worker' },
                  question: event.output.question,
                }),
              }),
            ],
          },
          {
            target: next,
            actions: [
              { type: 'playbook.acceptedOutcome', params: { source: step.id, target: next, acceptedOutcome: 'committed' } },
              assign({ pendingBossQuestion: () => undefined, bossReply: () => undefined }),
            ],
          },
        ],
        onError: {
          target: 'failed',
          actions: assign({
            lastError: ({ event }: any) => ({
              name: event.error?.name ?? 'Error',
              message: String(event.error?.message ?? event.error),
            }),
          }),
        },
      },
    };
  });
  const machine = createMachine(
    {
      id: 'report-flow',
      initial: 'ready',
      context: { task: '', pendingBossQuestion: undefined, bossReply: undefined, lastError: undefined } as any,
      states,
    },
    { actions: { 'playbook.acceptedOutcome': () => undefined } },
  );
  const factory = createXStatePlaybookRuntime(machine as any, {
    label: 'flow',
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    unfinishedFinalStateIds: new Set<string>(),
    resumableStateIds: new Set(steps.map(({ id }) => id)),
    entryEvent: { type: 'START', textField: 'text' },
    roleStates: Object.fromEntries(steps.map(({ id }) => [id, { role: 'worker', label: `Do ${id}` }])),
    outcomeAuthority: {
      governedPlayerStates: Object.fromEntries(
        steps.map(({ id, committed, question }) => [
          id,
          {
            committed: { fields: {}, repositoryDisposition: committed ?? 'one-descendant-commit' },
            needsBossReply: { fields: { question: 'presentation' }, repositoryDisposition: question ?? 'unchanged' },
          },
        ]),
      ),
    },
  } as any);
  return {
    id: 'flow',
    command: 'flow',
    intent: 'flow task',
    artifactSchema: 3 as const,
    runtimeProfile: { kind: 'shared-factory' as const, compat: factory.compat },
    requiredRoleIds: ['worker'],
    concurrentRoleSets: [] as const,
    validateOptions: (options: unknown) => options ?? {},
    createRuntime: (configuredOptions: unknown, hostCapabilities: any) =>
      factory({ configuredOptions, hostCapabilities }),
  };
}

export interface PlayerExchange {
  /** The prompt the player received, its role block removed. */
  readonly body: string;
  readonly cwd: string;
  git(...args: string[]): string;
  file(path: string, text: string): Promise<void>;
}
/** One player exchange: acts on the worktree and returns the reply, or throws. */
export type PlayerScript = (exchange: PlayerExchange) => Promise<string> | string;
/** One Captain control reply for a prompt. */
export type CaptainScript = (prompt: string) => string;

export interface LedgerReportOptions {
  readonly steps?: readonly ReportStep[];
  /**
   * A directory an earlier process left, its worktree and session reused and
   * kept; a fresh temporary one, removed afterwards, where absent.
   */
  readonly root?: string;
  /** The session to open, as `mode` opens it; a new session where absent. */
  readonly sessionId?: string;
  readonly mode?: 'new' | 'continue' | 'retry' | 'recover';
  /** Omit the shell's optional replay reader while keeping durable writes. */
  readonly includeRunRecord?: boolean;
  /** Run in the worktree after its baseline commit, before the session opens. */
  readonly prepare?: (h: LedgerReportHarness) => Promise<void> | void;
}

export interface LedgerReportHarness {
  readonly cwd: string;
  git(...args: string[]): string;
  file(path: string, text: string): Promise<void>;
  /** Player exchanges, consumed in order. */
  readonly players: PlayerScript[];
  /** Runtime judge replies (readings and guards), consumed in order. */
  readonly judges: CaptainScript[];
  /** The Captain's decision; `deliver` unless set. */
  decide: CaptainScript;
  /** The Boss-message classifier; a reply to the first step's question unless set. */
  classify: CaptainScript;
  /** A recovery preparation's result; `blocked` unless set. */
  prepare: CaptainScript;
  /** A closing reply's model text. */
  close: CaptainScript;
  /** Every player prompt body, in order. */
  readonly playerPrompts: string[];
  /** Every closing-reply prompt, in order. */
  readonly closingPrompts: string[];
  /** Each durable unresolved-effect abandonment `begin` or `complete`, in order. */
  readonly abandonmentCalls: string[];
  /** Every reply presented to Boss, in order. */
  readonly replies: string[];
  /** Every Captain shell FSM telemetry payload, in order. */
  readonly shellStates: Record<string, unknown>[];
  /** Called after each progress write the session store accepts. */
  afterProgress?: (change: any) => void;
  /** Rewrites each batch of ledger commands before it is written. */
  ledgerCommands?: (commands: any) => any;
  /** Rewrites each progress change and settlement before it is stored. */
  stored?: (value: any) => any;
  /** Rewrites the written ledger as the runtime is given it. */
  ledgerView?: (ledger: any) => any;
  /** Set to cancel the turn whose reply is presented next, once it is emitted. */
  cancelNextReply: boolean;
  /** Set to make every later store write fail, as a process lost mid-turn. */
  crashed: boolean;
  controller: Awaited<ReturnType<typeof openSessionHost>>;
  turn(text: string): ReturnType<LedgerReportHarness['controller']['handleBossTurn']>;
  /** Dispose this controller and open the same session again in `mode`. */
  reopen(mode: 'continue' | 'retry' | 'recover'): Promise<void>;
  /** The replies presented since `from`. */
  since(from: number): string[];
}

/** Runs `body` over one fresh worktree and session, cleaning up after it. */
export async function withLedgerReports(
  options: LedgerReportOptions,
  body: (h: LedgerReportHarness) => Promise<void>,
): Promise<void> {
  const root = options.root ?? (await mkdtemp(join(tmpdir(), 'playbook-ledger-report-')));
  const cwd = join(root, 'repo');
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const file = (path: string, text: string) => writeFile(join(cwd, path), text);
  const h = {
    cwd,
    git,
    file,
    players: [] as PlayerScript[],
    judges: [] as CaptainScript[],
    decide: () => JSON.stringify({ action: 'deliver' }),
    classify: () => JSON.stringify({ type: 'BOSS_REPLY', questionId: (options.steps ?? [{ id: 'work' }])[0]!.id }),
    close: () => 'The turn has settled.',
    prepare: () => JSON.stringify({ status: 'blocked', summary: 'Waiting for Boss.' }),
    playerPrompts: [] as string[],
    closingPrompts: [] as string[],
    abandonmentCalls: [] as string[],
    replies: [] as string[],
    shellStates: [] as Record<string, unknown>[],
    crashed: false,
    cancelNextReply: false,
    since(from: number) {
      return h.replies.slice(from);
    },
  } as unknown as LedgerReportHarness;
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string, runOptions?: { resume?: string }) {
      let result: string;
      if (prompt.includes(QUESTION_CHECK)) result = '{"instructionIndex":null}';
      else if (prompt.includes(PREPARATION)) result = h.prepare(prompt);
      else if (prompt.includes(CLASSIFIER)) result = h.classify(prompt);
      else if (prompt.includes(DECISION)) result = h.decide(prompt);
      else if (prompt.includes(CLOSING)) {
        h.closingPrompts.push(prompt);
        result = h.close(prompt);
      } else if (prompt.includes(JUDGE)) {
        const next = h.judges.shift();
        if (next === undefined) throw new Error(`unexpected judge call: ${prompt.slice(0, 300)}`);
        result = next(prompt);
      } else {
        const body = prompt.replace(/^Role: [^\n]*\n[^\n]*\n\n/, '');
        h.playerPrompts.push(body);
        const next = h.players.shift();
        if (next === undefined) throw new Error(`unexpected player call: ${body.slice(0, 300)}`);
        result = await next({ body, cwd, git, file });
      }
      yield createEvent('done', this.agent, {
        status: 'success',
        result,
        resumeToken: runOptions?.resume ?? randomUUID(),
        usage: { toolUses: 0 },
        durationMs: 1,
      });
    }
  }
  try {
    const fresh = !existsSync(cwd);
    if (fresh) await mkdir(cwd);
    if (fresh) git('init', '-q', '-b', 'main');
    if (fresh) {
      git('config', 'user.name', 'Test');
      git('config', 'user.email', 'test@example.invalid');
      git('config', 'commit.gpgsign', 'false');
      await file('file.txt', 'initial\n');
      git('add', '.');
      git('commit', '-qm', 'baseline');
      await options.prepare?.(h);
    }
    const configPath = join(root, 'config.yaml');
    await writeFile(
      configPath,
      'captain: { adapter: claude, model: captain }\nplayers:\n  worker: { adapter: claude, model: worker }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: worker } }\n',
    );
    const entry = reportFlowEntry(options.steps ?? [{ id: 'work' }]);
    const loadModule = async () => ({ default: entry });
    const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
    const base = createSessionStore({ sessionsDir: join(root, 'sessions') });
    // Each opened controller is one process: once it is lost, nothing it
    // still runs reaches the store, even after a later process opens.
    let generation = 0;
    const lost = (mine: number) => h.crashed || mine !== generation;
    const store = {
      ...base,
      async acquire(id: string) {
        const lease = await base.acquire(id);
        const mine = generation;
        return {
          ...lease,
          ...(options.includeRunRecord === false ? { readStream: undefined } : {}),
          async recordProgress(change: any) {
            if (lost(mine)) throw new Error('process lost');
            await lease.recordProgress(h.stored?.(change) ?? change);
            h.afterProgress?.(change);
          },
          async settle(point: any) {
            if (lost(mine)) throw new Error('process lost before settlement');
            return lease.settle(h.stored?.(point) ?? point);
          },
          // The durable unresolved-effect abandonment operations, each call
          // recorded by its name.
          async beginUnresolvedEffectAbandonment(input: any) {
            h.abandonmentCalls.push('begin');
            return lease.beginUnresolvedEffectAbandonment(input);
          },
          async completeUnresolvedEffectAbandonment(input: any) {
            h.abandonmentCalls.push('complete');
            return lease.completeUnresolvedEffectAbandonment(input);
          },
        };
      },
    };
    const sessionOptions = {
      store,
      cwd,
      config,
      loadModule,
      adapterImports: { claude: async () => Adapter } as never,
      // The ledger's write-ahead through the session lease, as the host's
      // own, failing once the process is lost and passing each batch through
      // `ledgerCommands`.
      async createEffectLedgerWriteAhead(lease: any) {
        const mine = generation;
        const view = (ledger: any) => h.ledgerView?.(ledger) ?? ledger;
        let mirror = view((await lease.read())?.effectLedger ?? emptyPlaybookEffectLedger());
        return {
          snapshot: () => mirror,
          async refresh() {
            mirror = view((await lease.read())?.effectLedger ?? emptyPlaybookEffectLedger());
            return mirror;
          },
          async writeAhead(authority: any, commands: any) {
            if (lost(mine)) throw new Error('process lost before the ledger write');
            mirror = view(await lease.writeEffectLedger(authority, h.ledgerCommands?.(commands) ?? commands));
            return mirror;
          },
        };
      },
      observers: [
        {
          onRecord(record: any) {
            if (record.type === 'captain_telemetry' && record.topic === 'playbook.captain.fsm.state') {
              h.shellStates.push(record.payload);
            }
            if (record.type !== 'captain_reply') return;
            h.replies.push(record.text);
            // recovery-20: the turn is cancelled once its reply was emitted.
            if (h.cancelNextReply) {
              h.cancelNextReply = false;
              h.controller.host.abortActiveTurn();
            }
          },
        },
      ],
    };
    h.controller = await openSessionHost({
      ...sessionOptions,
      mode: options.mode ?? 'new',
      ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
    } as any);
    h.turn = (text) => h.controller.handleBossTurn(text);
    h.reopen = async (mode) => {
      const sessionId = h.controller.sessionId;
      await h.controller.dispose();
      generation += 1;
      h.crashed = false;
      h.controller = await openSessionHost({ ...sessionOptions, mode, sessionId } as any);
    };
    try {
      await body(h);
    } finally {
      await h.controller.dispose();
    }
  } finally {
    if (options.root === undefined) await rm(root, { recursive: true, force: true });
  }
}

/** The `✓`/`~` commit line for `commits` on `branch` (CAPTAIN-83). */
export const commitLine = (commits: readonly string[], branch = 'main', mark = '✓') =>
  `${mark} ${commits.join(' · ')} ⎇ ${branch}`;

/** A player exchange that writes `path` and commits it, replying `reply`. */
export const commits =
  (path: string, reply = 'Committed the change.'): PlayerScript =>
  async ({ git, file }) => {
    await file(path, `${path}\n`);
    git('add', path);
    git('commit', '-qm', `add ${path}`);
    return reply;
  };

export const guard = (name: string, fields: Record<string, unknown> = {}): CaptainScript => () =>
  JSON.stringify({ guard: name, ...fields });
export const notYet = (account: string, followUp?: string): CaptainScript => () =>
  JSON.stringify({ reading: 'not-yet', account, ...(followUp === undefined ? {} : { followUp }) });
