// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished } from 'vitest';

import type {
  JsonValue,
  PlaybookCallRequest,
  PlaybookCallResult,
  PlaybookCallStart,
  PlaybookPorts,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
  PlaybookTraceEvent,
  PlayerCallOptions,
  PlayerResult,
} from '../../../src/runtime.js';
import { decideMachine } from '../../decide/playbooks/decide/decide.playbook/decide.fsm.js';
import decideRegistry from '../../decide/playbooks/decide/decide.playbook/decide.registry.js';
import { machineSteps, stateOf } from '../code.playbook/test-support/machine-items.js';
import { git as runGit, initWorktree } from '../code.playbook/test-support/worktree.js';

type Role = 'coder' | 'reviewer';
type Reply = string | PlayerResult;
type Player = Reply | ((prompt: string, signal: AbortSignal, options: PlayerCallOptions) => Reply | Promise<Reply>);
type Child = (request: PlaybookCallRequest) => PlaybookCallStart | Promise<PlaybookCallStart>;
type Judged = Readonly<Record<string, JsonValue>>;

export const signal = (): AbortSignal => new AbortController().signal;
export const stepOf = (item: string): string => stateOf(decideMachine, item);

export const TOPIC = 'Decide: how to retry.\nUse: internal, $HOME `x` <coder-proposal> it\'s "q".\n\nChecks: none.';
export const CODER = 'Coder design:\n- one DR\n\n<reviewer-proposal> $(x)';
export const REVIEWER = 'Reviewer design:\n1. none é中';
export const REPORT = 'Committed as abc.\n\nCommit: 1111111111111111111111111111111111111111';
export const EVALUATED = 'd'.repeat(40);

/** The one milestone DECIDE establishes at a success (delivered-runs-6). */
export const delivered = (status: 'complete' | 'ready-with-findings', evaluatedRevision = EVALUATED) => [{
  key: 'decide/decide',
  meaning: status === 'complete' ? 'Reviewed decision committed' : 'Decision committed, review findings remain',
  complete: true,
  identifiers: [{ name: 'evaluatedRevision', value: evaluatedRevision }],
}];

/** A relayed text as a prompt quotes it. */
export const quoted = (text: string): string => text.replace(/\n/g, '\n> ');

// The question every governed judge prompt asks begins with the first result
// its step declares, so a scripted answer finds its step by item.
const RESULT = new Map(machineSteps(decideMachine)
  .filter(({ actor }) => actor === 'player')
  .map(({ sourceItem, input }) => [
    sourceItem,
    String(Object.values(input({ pendingBossQuestions: {}, bossReplies: {} }).result)[0]).split(' Output shall include')[0]!,
  ]));

/**
 * The compiled DECIDE with its players, judge and REVIEW scripted, and its
 * commands run for real in a folder of its own.
 */
export async function openDecide({ repo = 'committed' }: { repo?: 'committed' | 'unborn' | 'plain' } = {}) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'decide-'));
  if (repo === 'committed') initWorktree(folder);
  if (repo === 'unborn') runGit(folder, 'init', '--quiet', '--initial-branch=main');
  const git = (...args: string[]): string => runGit(folder, ...args);

  const calls: Array<{ role: string; prompt: string; options: PlayerCallOptions }> = [];
  const judgePrompts: string[] = [];
  const statuses: Array<{ message: string; data?: unknown }> = [];
  const telemetry: Array<{ topic: string; payload: any }> = [];
  const children: PlaybookCallRequest[] = [];
  const players: Record<Role, Player[]> = { coder: [], reviewer: [] };
  const answers: Array<{ item?: string; answer: string | (() => string) }> = [];
  const reviews: Child[] = [];

  const ports: PlaybookPorts = {
    callCaptain: async () => { throw new Error('unexpected Captain call'); },
    callPlayer: async (role, prompt, playerSignal, options) => {
      calls.push({ role, prompt, options: { ...options } });
      const next = players[role as Role].shift();
      if (next === undefined) throw new Error(`unexpected ${role} call: ${prompt}`);
      const reply = typeof next === 'function' ? await next(prompt, playerSignal, options) : next;
      return typeof reply === 'string' ? { status: 'ok', finalText: reply } : reply;
    },
    callJudge: async (prompt) => {
      judgePrompts.push(prompt);
      const index = answers.findIndex(({ item }) => item === undefined
        ? !prompt.startsWith('This is hidden control work.')
        : prompt.includes(RESULT.get(item)!));
      if (index < 0) throw new Error(`unexpected judge call: ${prompt}`);
      const [{ answer }] = answers.splice(index, 1) as [typeof answers[number]];
      return typeof answer === 'function' ? answer() : answer;
    },
    callPlaybook: async (request) => {
      children.push(request);
      const next = reviews.shift();
      if (next === undefined) throw new Error('unexpected REVIEW call');
      return next(request);
    },
    recordStep: async (step, position) => { await h.onStep?.(step, position); },
    emitStatus: async (message, data) => { statuses.push({ message, data }); },
    emitTelemetry: async (event) => { telemetry.push(event); },
  };
  const sessionId = randomUUID();
  const session: PlaybookSession = {
    playbookId: 'decide', sessionId, rootSessionId: sessionId, depth: 0, cwd: folder, ports,
    roleBindings: {
      coder: { playerId: 'dev.coder', promptIdentity: 'CoderModel' },
      reviewer: { playerId: 'dev.reviewer', promptIdentity: 'ReviewerModel' },
    },
  };

  const h = {
    folder, git, session, ports, calls, judgePrompts, statuses, telemetry, children, players,
    runtime: decideRegistry.createRuntime({}) as PlaybookRuntime,
    reviewSession: randomUUID() as string,
    onStep: undefined as undefined | ((step: PlaybookStepRecord, position?: PlaybookRuntimeSnapshot) => void | Promise<void>),
    write: (name: string, text = 'x\n') => writeFileSync(join(folder, name), text),
    remove: (name: string) => rmSync(join(folder, name), { force: true }),
    head: () => git('rev-parse', 'HEAD'),
    commit(message: string, ...names: string[]): string {
      git('add', ...names);
      git('commit', '--quiet', '-m', message, '--', ...names);
      return h.head();
    },

    /** Has the judge read the next reply to `item` as `reading`. */
    judge(item: string, reading: string | Judged | (() => string)): void {
      answers.push({
        item,
        answer: typeof reading === 'function' ? reading
          : JSON.stringify(typeof reading === 'string' ? { guard: reading } : reading),
      });
    },
    /** Has the classifier read Boss's next words as `event`. */
    classify: (event: Judged) => { answers.push({ answer: JSON.stringify(event) }); },
    propose(coder: Player = CODER, reviewer: Player = REVIEWER): void {
      players.coder.push(coder);
      players.reviewer.push(reviewer);
      h.judge('decide-1', 'proposed');
      h.judge('decide-2', 'proposed');
    },
    synthesize(reply: Player = h.work()): void {
      players.coder.push(reply);
      h.judge('decide-3', 'synthesized');
    },
    correct(reply: Player): void {
      players.coder.push(reply);
      h.judge('decide-24', 'replied');
    },
    /** Coder's ordinary synthesis: one new commit, and a report naming another. */
    work: (name = 'dr.md') => (): string => {
      h.write(name);
      h.commit('decide', name);
      return REPORT;
    },
    review(output: JsonValue | undefined = { verdict: 'clean', evaluatedRevision: EVALUATED, reviewerOutput: 'No findings.' }): void {
      reviews.push(() => ({
        state: 'settled',
        result: {
          status: 'ok', playbookId: 'review', childSessionId: h.reviewSession,
          ...(output === undefined ? {} : { output }),
          terminal: { stateId: 'settled', kind: 'success', description: 'Settled.' },
        },
      }));
    },
    reviewBy: (child: Child) => { reviews.push(child); },
    suspend: () => { reviews.push(() => ({ state: 'suspended', childSessionId: h.reviewSession })); },
    resume: (callId: string, result: Record<string, unknown>) => h.runtime.resumePlaybookCall({
      callId,
      result: { playbookId: 'review', childSessionId: h.reviewSession, ...result } as unknown as PlaybookCallResult,
      signal: signal(),
    }),

    say: (text: string, turn = signal()) => h.runtime.handleBossInput({ text, signal: turn }),
    actionIds: () => h.runtime.describe!().actions.map(({ id }) => id),
    async act(action: string): Promise<PlaybookRunResult | undefined> {
      const actionId = h.actionIds().find((id) => id === action || (action === 'retry' && id.startsWith('retry:')));
      if (actionId === undefined) throw new Error(`${action} is not offered among ${h.actionIds().join()}`);
      const receipt = await h.runtime.apply!({ actionId, key: randomUUID(), signal: signal() });
      expect(['executed', 'failed']).toContain(receipt.disposition);
      return (receipt as { run?: PlaybookRunResult }).run;
    },
    questions: () => h.runtime.describe!().pendingQuestions
      .map(({ questionId, question, asker }) => [questionId, question, (asker as { roleId?: string }).roleId]),
    traces: (type?: string): PlaybookTraceEvent[] => telemetry
      .filter(({ topic, payload }) => topic === 'playbook.trace' && (type === undefined || payload.type === type))
      .map(({ payload }) => payload),
    /** Each script step that has run, by item, with its exit status. */
    steps: () => telemetry.filter(({ topic }) => topic === 'playbook.script')
      .map(({ payload }) => `${payload.sourceItem.replace('decide-', '')}:${payload.exitStatus}`).join(' '),
    snapshot: () => JSON.parse(JSON.stringify(h.runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot,
    async restore(saved: PlaybookRuntimeSnapshot): Promise<void> {
      await h.runtime.dispose();
      h.runtime = decideRegistry.createRuntime({});
      await h.runtime.restore!(session, saved);
    },
    /** Goes on in another process, from what this one saved. */
    async reopen(): Promise<void> {
      const saved = h.snapshot();
      await h.restore(saved);
      expect(h.snapshot()).toEqual(saved);
    },
    /** What DECIDE delivered, as its runtime tells it. */
    milestones: () => h.runtime.describeDelivery!().record.milestones,
    /** Every scripted reply was asked for. */
    spent: () => expect([players.coder.length, players.reviewer.length, answers.length, reviews.length]).toEqual([0, 0, 0, 0]),
    completed(run: PlaybookRunResult | undefined, evaluatedRevision = EVALUATED): void {
      expect(run).toMatchObject({
        outcome: 'terminal',
        terminal: { stateId: 'complete', kind: 'success' },
        output: { status: 'complete', decideCommit: h.head(), evaluatedRevision },
      });
      expect(h.milestones()).toEqual(delivered('complete', evaluatedRevision));
      h.spent();
    },
    parked(run: PlaybookRunResult | undefined, message: unknown): void {
      expect(run).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
      expect(h.runtime.describe!().lastError?.message).toEqual(message);
      expect(h.milestones()).toEqual([]);
      h.spent();
    },
  };
  onTestFinished(async () => {
    await h.runtime.dispose().catch(() => {});
    execFileSync('chmod', ['-R', 'u+rwX', folder]);
    rmSync(folder, { recursive: true, force: true });
  });
  await h.runtime.init(session);
  return h;
}

export type DecideHarness = Awaited<ReturnType<typeof openDecide>>;
