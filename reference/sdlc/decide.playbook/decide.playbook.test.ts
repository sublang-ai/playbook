// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PlaybookRunResult, PlaybookRuntimeSnapshot, PlayerResult } from '../../../src/runtime.js';
import { reviewMachine } from '../../review/playbooks/review/review.playbook/review.fsm.js';
import decideRegistry from '../../decide/playbooks/decide/decide.playbook/decide.registry.js';
import devRegistry from '../../dev/playbooks/dev/dev.playbook/dev.registry.js';
import reviewRegistry from '../../review/playbooks/review/review.playbook/review.registry.js';
import { executionConfigFromPlan } from '../code.playbook/bin/run.js';
import { loadLaunchPlan } from '../code.playbook/bin/launch-config.js';
import { createRunRecordIndex, renderRunOutline, scopeRun } from '../code.playbook/run-record.js';
import { openSessionHost } from '../code.playbook/session-host.js';
import { createSessionStore } from '../code.playbook/session-store.js';
import { bringBack, git, initWorktree } from '../code.playbook/test-support/worktree.js';
import {
  CODER, EVALUATED, REPORT, REVIEWER, TOPIC,
  delivered, openDecide, quoted, signal, stepOf,
  type DecideHarness,
} from './decide-harness.js';

const CODER_PROPOSAL = stepOf('decide-1');
const REVIEWER_PROPOSAL = stepOf('decide-2');
const SYNTHESIS = stepOf('decide-3');
const CHECK = stepOf('decide-23');
const CORRECTION = stepOf('decide-24');

const setupRefused = (reason: string) => `The setup of the repository refused.\n${reason}\n`;
const NO_REPOSITORY = 'This folder holds files and is in no Git repository, and this work needs one. If this is the folder for the work, run "git init" in it and list in .gitignore what Git is to leave alone, then retry. If it is not, start in the folder of your project.';
/** The report of a refusal after the correction: the authored words, then what this refusal printed. */
const checkRefused = (...printed: string[]) =>
  ["The check of the committed work refused it again. Where the reason below is cut, this step's record holds more of it.", ...printed, ''].join('\n');
const commitOn = (base: string) => `Commit the work on top of ${base} and leave nothing of it uncommitted.`;

// The commands make commits in folders that carry no identity of their own,
// and must not read this machine's configuration.
let config: string;
const kept = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };
beforeAll(() => {
  config = mkdtempSync(join(tmpdir(), 'decide-git-'));
  writeFileSync(join(config, 'config'), '[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n');
  process.env.GIT_CONFIG_GLOBAL = join(config, 'config');
  process.env.GIT_CONFIG_NOSYSTEM = '1';
});
afterAll(() => {
  for (const [name, value] of [['GIT_CONFIG_GLOBAL', kept.global], ['GIT_CONFIG_NOSYSTEM', kept.system]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(config, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** A player that works until its call is cancelled. */
const hangs = (_prompt: string, call: AbortSignal) => new Promise<PlayerResult>((resolve) => {
  call.addEventListener('abort', () => resolve({ status: 'aborted' }), { once: true });
});
const accepted = (h: DecideHarness) => h.traces('outcome.accepted')
  .map(({ payload }) => payload as { source: string; acceptedOutcome: string; target: string })
  .map(({ source, acceptedOutcome, target }) => [source, acceptedOutcome, target]);
const reached = (h: DecideHarness) => h.telemetry
  .filter(({ topic }) => topic === 'playbook.fsm.state')
  .flatMap(({ payload }) => payload.state.activeStateIds as string[]);

describe('DECIDE from a topic to a reviewed commit', () => {
  it('keeps overlapping proposals blind, synthesizes both and asks REVIEW for the checked commits', async () => {
    const h = await openDecide();
    const start = h.head();
    // Neither proposal ends before both are under way.
    const overlap = () => vi.waitFor(() => expect(h.calls).toHaveLength(2));
    h.propose(
      async () => { await overlap(); return { status: 'ok', finalText: CODER, resumeToken: 'coder-1' }; },
      async () => { await overlap(); await wait(20); return { status: 'ok', finalText: REVIEWER, resumeToken: 'reviewer-1' }; },
    );
    h.synthesize((prompt, _signal, options) => {
      expect(options.resume).toBe('coder-1');
      expect(prompt).toContain('Synthesize your independent proposal');
      expect(prompt).toContain('Coder CoderModel and Reviewer ReviewerModel');
      expect(prompt).toContain(`> Original topic: ${quoted(TOPIC)}`);
      expect(prompt).toContain(`> Reviewer's independent proposal: ${quoted(REVIEWER)}`);
      return h.work()();
    });
    h.review();
    h.completed(await h.say(TOPIC));

    // One instruction for both roles, with the whole topic and no proposal.
    const [first, second] = h.calls.map(({ prompt }) => prompt.replace(/^Role:.*\n/, ''));
    expect(first).toBe(second);
    expect(first).toContain(`> Original topic: ${quoted(TOPIC)}`);
    expect(first).toContain('Choose the simplest design that reliably meets the request');
    expect(first).not.toContain('design:');
    expect(h.calls.slice(0, 2).map(({ options }) => options.resume)).toEqual([false, false]);

    expect(h.children).toHaveLength(1);
    const request = h.children[0]!;
    expect(request.playbookId).toBe('review');
    for (const part of [
      '> Original intent: Decide: how to retry.\n> Use: internal, $HOME `x` <coder-proposal> it\'s "q".',
      `the commits after ${start} up to ${h.head()}, and the resulting repository state.`,
      "> Coder's independent proposal: Coder design:\n> - one DR",
      '<reviewer-proposal> $(x)',
      '> Coder output: Committed as abc.',
    ]) expect(request.text).toContain(part);
    // REVIEW reads Coder's proposal, never Reviewer's own.
    expect(request.text).not.toContain('Reviewer design');

    expect(h.steps()).toBe('21:0 22:0 23:0');
    const { roleId, playerId } = h.traces('player.call.started')[1]!.payload as Record<string, unknown>;
    expect([roleId, playerId]).toEqual(['reviewer', 'dev.reviewer']);
    expect(h.runtime.retainedGenerationMetadata).toEqual({ unfinishedFinalStateIds: ['reviewFailed'] });
  });

  it.each([
    ['coder', CODER_PROPOSAL, 'coderProposalDone', REVIEWER_PROPOSAL],
    ['reviewer', REVIEWER_PROPOSAL, 'reviewerProposalDone', CODER_PROPOSAL],
  ] as const)('publishes each accepted outcome once where %s finishes first', async (role, first, staged, second) => {
    const h = await openDecide();
    const late = (text: string) => async () => { await wait(30); return text; };
    h.propose(role === 'coder' ? CODER : late(CODER), role === 'coder' ? late(REVIEWER) : REVIEWER);
    h.synthesize();
    h.review();
    h.completed(await h.say(TOPIC));
    expect(accepted(h)).toEqual([
      [first, 'proposed', staged],
      [second, 'proposed', SYNTHESIS],
      [SYNTHESIS, 'synthesized', CHECK],
    ]);
    expect(h.statuses.map(({ message }) => message).filter((message) => message.startsWith('→ ')))
      .toEqual(['→ proposed', '→ proposed', '→ synthesized']);
  });

  it('asks the judge for the guard alone and supplies the presentation fields itself', async () => {
    const h = await openDecide();
    h.propose();
    h.synthesize();
    h.review();
    h.completed(await h.say(TOPIC));
    // A guard-only reply settles each step: no correction was spent.
    expect(h.judgePrompts).toHaveLength(3);
    for (const [prompt, guard, field] of [
      [h.judgePrompts.find((text) => text.includes('Coder design'))!, 'proposed', 'coderProposal'],
      [h.judgePrompts.find((text) => text.includes('Reviewer design'))!, 'proposed', 'reviewerProposal'],
      [h.judgePrompts[2]!, 'synthesized', 'coderOutput'],
    ] as const) {
      expect(prompt).not.toContain('Output shall include');
      expect(prompt).toContain(`Reply exactly: { "guard": "${guard}" }`);
      expect(prompt).toContain('Reply exactly: { "guard": "needsBossReply" }');
      for (const owned of [field, 'question']) {
        expect(prompt).toContain(`Runtime-supplied, do not include: \`${owned}\` (presentation-owned)`);
      }
    }
  });

  it.each([
    ['missing', () => 'The synthesis is committed.'],
    ['glued', (head: string) => `Done.Commit: ${head}and more`],
    ['fenced', (head: string) => `\`\`\`\nCommit: ${head}\n\`\`\``],
    ['quoted', (head: string) => `> Commit: ${head}`],
    ['duplicated', (head: string) => `Commit: ${head}\nCommit: ${head}`],
    ['misleading', () => `Commit: ${'1'.repeat(40)}`],
  ])('takes the commit from the check, whatever a %s Commit line says', async (_label, report) => {
    const h = await openDecide();
    h.propose();
    h.synthesize(() => { h.work()(); return report(h.head()); });
    h.review();
    h.completed(await h.say('Choose.'));
    expect(h.children[0]!.text).toContain(`up to ${h.head()}, and`);
  });

  it.each([
    ['ready-with-findings', 'readyWithFindings', 'success', 40],
    ['ready-with-findings', 'readyWithFindings', 'success', 64],
    ['blocked', 'reviewBlocked', 'failure', 40],
    ['blocked', 'reviewBlocked', 'failure', 64],
  ] as const)('returns a %s assessment verbatim at %s (%s, %i digits)', async (verdict, stateId, kind, size) => {
    const h = await openDecide();
    const assessment = { verdict, evaluatedRevision: 'e'.repeat(size), reviewerOutput: ' F1.\n\n> F2 “clean”. ' };
    h.propose();
    h.synthesize();
    h.review(assessment);
    const run = await h.say(TOPIC);
    expect(run).toMatchObject({ outcome: 'terminal', terminal: { stateId, kind } });
    expect((run as { output?: unknown }).output).toEqual(kind === 'success'
      ? { status: verdict, decideCommit: h.head(), evaluatedRevision: assessment.evaluatedRevision, reviewerOutput: assessment.reviewerOutput }
      : { status: 'review-blocked', lastDecideCommit: h.head(), assessment });
    expect(h.milestones()).toEqual(verdict === 'blocked' ? [] : delivered(verdict, assessment.evaluatedRevision));
  });

  it('drives both workflows through the real session host to a design that REVIEW had fixed twice', async () => {
    const root = mkdtempSync(join(tmpdir(), 'decide-design-review-'));
    const cwd = initWorktree(join(root, 'repo'));
    const design = (text: string): string => {
      writeFileSync(join(cwd, 'design.md'), text);
      git(cwd, 'add', 'design.md');
      git(cwd, 'commit', '--quiet', '-m', 'design');
      return git(cwd, 'rev-parse', 'HEAD');
    };
    const report = 'The policy comparison may proceed.\n\nCorrect the stale citation.\n> Keep <reviewer-output> literal.';
    const script = [
      { role: 'reviewer', text: 'Three citations refer to a retired section.', guard: 'hasFindings' },
      { role: 'coder', text: 'Corrected the first.', guard: 'committed' },
      { role: 'reviewer', text: 'Two citations still refer to it.', guard: 'hasFindings' },
      { role: 'coder', text: 'Corrected the second.', guard: 'committed' },
      { role: 'reviewer', text: report, guard: 'readyWithFindings' },
    ];
    const runs: Record<string, PlaybookRunResult[]> = { decide: [], review: [] };
    const observed = <R extends typeof decideRegistry | typeof reviewRegistry>(registry: R) => ({
      ...registry,
      createRuntime(options: never) {
        const runtime = registry.createRuntime(options);
        const handle = runtime.handleBossInput.bind(runtime);
        const resume = runtime.resumePlaybookCall.bind(runtime);
        runtime.handleBossInput = async (input) => { const run = await handle(input); runs[registry.id]!.push(run); return run; };
        runtime.resumePlaybookCall = async (input) => { const run = await resume(input); runs[registry.id]!.push(run); return run; };
        return runtime;
      },
    });
    const modules: Record<string, unknown> = { 'mod://decide': observed(decideRegistry), 'mod://review': observed(reviewRegistry) };
    const loadModule = async (specifier: string) => ({ default: modules[specifier] });
    let decided: string | undefined;
    const asked: string[] = [];
    let current: (typeof script)[number] | undefined;
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: { model?: string }) {
        let text: string;
        if (prompt.includes('An action just settled for the current Boss turn')) text = 'The design review finished.';
        else if (prompt.includes('This is hidden control work.')) {
          text = JSON.stringify({
            guard: current?.guard ?? (prompt.includes('- `synthesized` — ') ? 'synthesized' : 'proposed'),
          });
        } else if (decided !== undefined) {
          current = script[asked.length];
          asked.push(options?.model === 'reviewer-model' ? 'reviewer' : 'coder');
          expect(prompt).toContain('Keep <caller-topic> literal.');
          if (current!.guard === 'committed') design(current!.text);
          text = current!.text;
        } else if (prompt.includes('Synthesize your independent proposal')) {
          decided = design('Synthesized.\n');
          text = 'Committed the synthesized design.';
        } else text = 'A design.';
        yield {
          type: 'done', agent: this.agent, timestamp: Date.now(), sessionId: 'fixture',
          payload: { status: 'success', result: text, usage: { toolUses: 0 }, durationMs: 1, resumeToken: 'token' },
        };
      }
      async isAvailable() { return true; }
    }
    const configPath = join(root, 'playbook.config.yaml');
    writeFileSync(configPath, [
      'captain: {adapter: claude, model: captain-model}',
      'players:',
      '  coder: {adapter: claude, model: coder-model}',
      '  reviewer: {adapter: claude, model: reviewer-model}',
      'playbooks:',
      '  decide: {from: "mod://decide", roles: {coder: coder, reviewer: reviewer}}',
      '  review: {from: "mod://review", roles: {coder: coder, reviewer: reviewer}}',
      '',
    ].join('\n'));
    const replies: string[] = [];
    const controller = await openSessionHost({
      observers: [{ onRecord(record: any) { if (record.type === 'captain_reply') replies.push(record.text); } }],
      store: createSessionStore({ sessionsDir: join(root, 'sessions') }),
      mode: 'new', cwd, loadModule,
      config: executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule })),
      adapterImports: { claude: async () => Adapter } as never,
    });
    try {
      await controller.handleBossTurn('/decide Choose the repository policy.\nKeep <caller-topic> literal.');
      expect(asked).toEqual(script.map(({ role }) => role));
      const evaluatedRevision = git(cwd, 'rev-parse', 'HEAD');
      expect(decided).toBe(git(cwd, 'rev-parse', 'HEAD~2'));
      expect(runs.review!.at(-1)).toMatchObject({
        outcome: 'terminal', output: { verdict: 'ready-with-findings', evaluatedRevision, reviewerOutput: report },
      });
      expect(runs.decide!.at(-1)).toMatchObject({
        outcome: 'terminal',
        terminal: { stateId: 'readyWithFindings', kind: 'success' },
        output: { status: 'ready-with-findings', decideCommit: decided, evaluatedRevision, reviewerOutput: report },
      });
      // delivered-runs-9: the reply leads with what the run delivered.
      expect(replies.at(-1)!.split('\n').filter(Boolean)).toEqual([
        `Delivered /decide: Decision committed, review findings remain · evaluatedRevision=${evaluatedRevision}`,
        'The design review finished.',
      ]);
    } finally {
      await controller.dispose();
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('DECIDE around its REVIEW call', () => {
  it.each([
    ['a short revision', { verdict: 'clean', evaluatedRevision: 'abc', reviewerOutput: 'x' }],
    ['an upper-case revision', { verdict: 'clean', evaluatedRevision: 'D'.repeat(40), reviewerOutput: 'x' }],
    ['a blank report', { verdict: 'clean', evaluatedRevision: EVALUATED, reviewerOutput: ' \n' }],
    ['another field', { verdict: 'clean', evaluatedRevision: EVALUATED, reviewerOutput: 'x', more: 1 }],
    ['another verdict', { verdict: 'pass', evaluatedRevision: EVALUATED, reviewerOutput: 'x' }],
    ['nothing', null],
  ])('reports a review that returned %s as failed', async (_label, output) => {
    const h = await openDecide();
    h.propose();
    h.synthesize();
    h.review(output);
    const run = await h.say(TOPIC);
    expect(run).toMatchObject({ outcome: 'terminal', terminal: { stateId: 'reviewFailed', kind: 'failure' } });
    expect((run as { output?: unknown }).output).toEqual({
      status: 'review-failed', lastDecideCommit: h.head(), reviewStatus: 'error',
      error: { name: 'InvalidReviewOutput', message: expect.any(String) },
    });
    expect(h.milestones()).toEqual([]);
  });

  it.each([
    ['an abort without an error', { status: 'aborted' }, 'aborted', undefined],
    ['an abort with one', { status: 'aborted', error: { name: 'AbortError', message: 'stopped' } }, 'aborted', { name: 'AbortError', message: 'stopped' }],
    ['an error', { status: 'error', error: { name: 'E', message: 'lost', stack: 'long' } }, 'error', { name: 'E', message: 'lost' }],
    ['a failure terminal', {
      status: 'ok', output: { verdict: 'clean', evaluatedRevision: EVALUATED, reviewerOutput: 'x' },
      terminal: { stateId: 'refused', kind: 'failure', description: 'Refused.' },
    }, 'error', { name: 'ReviewFailed', message: expect.any(String) }],
  ])('returns %s of a suspended review from a reopened session, once', async (_label, result, reviewStatus, error) => {
    const h = await openDecide();
    h.propose();
    h.synthesize();
    h.suspend();
    const suspended = await h.say(TOPIC);
    if (suspended.outcome !== 'suspended') throw new Error(JSON.stringify(suspended));
    const { callId } = suspended.pendingCall;
    await h.reopen();
    h.telemetry.length = 0;
    const run = await h.resume(callId, result);
    expect(run).toMatchObject({ outcome: 'terminal', terminal: { stateId: 'reviewFailed', kind: 'failure' } });
    expect((run as { output?: unknown }).output).toEqual({
      status: 'review-failed', lastDecideCommit: h.head(), reviewStatus, ...(error === undefined ? {} : { error }),
    });
    expect(h.milestones()).toEqual([]);
    expect(h.traces('playbook.call.started')).toHaveLength(0);
    expect(h.traces('playbook.call.finished')).toHaveLength(1);
    await expect(h.resume(callId, result)).rejects.toThrow('unknown or stale playbook call id');
  });

  it('refuses a valid assessment from another REVIEW session', async () => {
    const h = await openDecide();
    h.propose();
    h.synthesize();
    h.suspend();
    const suspended = await h.say(TOPIC);
    if (suspended.outcome !== 'suspended') throw new Error(JSON.stringify(suspended));
    const output = { verdict: 'clean', evaluatedRevision: EVALUATED, reviewerOutput: 'x' };
    const terminal = { stateId: 'settled', kind: 'success', description: 'Settled.' };
    await expect(h.resume(suspended.pendingCall.callId, { status: 'ok', childSessionId: randomUUID(), output, terminal }))
      .rejects.toThrow(/child session .* does not match/);
    expect(h.traces('playbook.call.finished')).toHaveLength(0);
    // The call still waits for its own child.
    expect(await h.resume(suspended.pendingCall.callId, { status: 'ok', output, terminal }))
      .toMatchObject({ outcome: 'terminal', terminal: { stateId: 'complete' } });
  });

  it.each([
    ['clean', 'suspended', ['decide', 'code']],
    ['ready-with-findings', 'suspended', ['decide', 'code']],
    ['blocked', 'terminal', ['decide']],
  ] as const)('is no delivery of the DEV that called it, ending %s', async (verdict, outcome, called) => {
    const h = await openDecide();
    const calls: string[] = [];
    const dev = devRegistry.createRuntime({} as never) as DecideHarness['runtime'];
    const sessionId = randomUUID();
    await dev.init({
      playbookId: 'dev', sessionId, rootSessionId: sessionId, depth: 0, cwd: h.folder,
      ports: {
        ...h.ports,
        callPlayer: async () => ({ status: 'ok', finalText: 'Plan: decide first.' }),
        callJudge: async () => '{"guard":"decideThenCode"}',
        recordStep: async () => {},
        readChildDelivery: (callId: string) => ({
          callId, playbookId: 'decide', childSessionId: h.session.sessionId, delivery: h.runtime.describeDelivery!().record,
        }),
        callPlaybook: async ({ playbookId }) => {
          calls.push(playbookId);
          return { state: 'suspended', childSessionId: playbookId === 'decide' ? h.session.sessionId : randomUUID() };
        },
      },
      roleBindings: { analyst: { playerId: 'dev.analyst', promptIdentity: 'AnalystModel' } },
    });
    const waiting = await dev.handleBossInput({ text: TOPIC, signal: signal() });
    if (waiting.outcome !== 'suspended') throw new Error(JSON.stringify(waiting));
    h.propose();
    h.synthesize();
    h.review({ verdict, evaluatedRevision: EVALUATED, reviewerOutput: 'F1.' });
    const run = await h.say(TOPIC);
    if (run.outcome !== 'terminal') throw new Error(JSON.stringify(run));
    expect(h.milestones()).toHaveLength(verdict === 'blocked' ? 0 : 1);
    // As the shell does it: the child's record is handed over, then its result.
    const { callId } = waiting.pendingCall;
    const from = { playbookId: 'decide', childSessionId: h.session.sessionId };
    expect(dev.describeDelivery!().relay).toBeUndefined();
    dev.acceptChildDelivery!({ callId, ...from, delivery: h.runtime.describeDelivery!().record });
    expect(await dev.resumePlaybookCall({
      callId, signal: signal(), result: { ...from, status: 'ok', output: run.output, terminal: run.terminal } as never,
    })).toMatchObject({ outcome });
    expect(calls).toEqual(called);
    expect(dev.describeDelivery!().record.milestones).toEqual([]);
    await dev.dispose();
  });

  it('parks where the call itself fails, and goes on from the synthesis', async () => {
    const h = await openDecide();
    h.propose();
    h.synthesize();
    h.reviewBy(() => { throw new Error('host lost'); });
    await expect(h.say(TOPIC)).rejects.toThrow('host lost');
    expect(h.runtime.describe!().state.stateId).toBe('failed');
    await h.reopen();
    expect(h.runtime.describe!().lastError?.message).toBe('host lost');
    expect(h.actionIds()).toEqual([`jump:${SYNTHESIS}`]);
    // The commit stands: Coder needs no other one.
    h.synthesize('Already committed.');
    h.review();
    h.completed(await h.act(`jump:${SYNTHESIS}`));
    expect(h.steps()).toBe('21:0 22:0 23:0 23:0');
  });

  it('waits behind the real REVIEW through its fix, its question and a reopening', async () => {
    const h = await openDecide();
    h.write('base.txt', 'boss\n');
    h.propose();
    h.synthesize();
    const child = reviewRegistry.createRuntime({});
    const replies = ['F1: wrong.', 'May I?', () => { h.write('dr.md', 'better\n'); h.commit('fix', 'dr.md'); return 'Fixed.'; }, 'F1 settled.'];
    const readings = ['hasFindings', 'needsBossReply', undefined, 'committed', 'noFindings'];
    h.reviewBy(async ({ callId }) => {
      await child.init({
        ...h.session, playbookId: 'review', sessionId: h.reviewSession, parentSessionId: h.session.sessionId,
        parentCallId: callId, depth: 1,
        ports: {
          ...h.ports,
          recordStep: async () => {},
          emitStatus: async () => {},
          emitTelemetry: async () => {},
          callPlayer: async () => {
            const next = replies.shift()!;
            return { status: 'ok', finalText: typeof next === 'string' ? next : next() };
          },
          callJudge: async () => {
            const guard = readings.shift();
            return JSON.stringify(guard === undefined ? { type: 'BOSS_REPLY' } : { guard });
          },
        },
      });
      return { state: 'suspended', childSessionId: h.reviewSession };
    });
    try {
      const suspended = await h.say(TOPIC);
      if (suspended.outcome !== 'suspended') throw new Error(JSON.stringify(suspended));
      const mine = h.head();
      const say = (text: string) => child.handleBossInput({ text, signal: signal() });
      expect(await say(h.children[0]!.text)).toMatchObject({ outcome: 'quiescent' });
      await h.reopen();
      const settled = await say('Yes.');
      if (settled.outcome !== 'terminal') throw new Error(JSON.stringify(settled));
      const run = await h.resume(suspended.pendingCall.callId, { status: 'ok', output: settled.output, terminal: settled.terminal });
      expect(h.head()).not.toBe(mine);
      expect(run).toMatchObject({ outcome: 'terminal', output: { status: 'complete', decideCommit: mine, evaluatedRevision: h.head() } });
      expect(h.git('status', '--porcelain')).toBe('M base.txt');
      expect(Object.keys(reviewMachine.config.states!)).toContain(settled.state.stateId);
    } finally {
      await child.dispose();
    }
  });
});

describe('DECIDE commands in the folder', () => {
  it.each(['plain', 'unborn'] as const)('gives an empty folder (%s) an empty first commit, and keeps what is staged', async (repo) => {
    const h = await openDecide({ repo });
    if (repo === 'unborn') {
      h.write('mine.txt');
      h.write('later.txt');
      h.git('add', 'mine.txt');
    }
    h.propose(() => {
      expect(h.git('rev-list', '--count', 'HEAD')).toBe('1');
      expect(h.git('ls-tree', '-r', 'HEAD')).toBe('');
      return CODER;
    });
    h.synthesize();
    h.review();
    h.completed(await h.say(TOPIC));
    expect(h.git('status', '--porcelain')).toBe(repo === 'unborn' ? 'A  mine.txt\n?? later.txt' : '');
  });

  it.each(process.platform === 'win32' ? ['mine.txt'] : ['mine.txt', '\n'])('makes no repository of a folder that holds %j, and goes on once Boss has', async (name) => {
    const h = await openDecide({ repo: 'plain' });
    h.write(name);
    h.parked(await h.say(TOPIC), setupRefused(NO_REPOSITORY));
    await h.reopen();
    h.parked(await h.act('retry'), setupRefused(NO_REPOSITORY));
    expect(readdirSync(h.folder)).toEqual([name]);
    expect(h.calls).toHaveLength(0);
    h.git('init', '--quiet');
    h.propose();
    h.synthesize();
    h.review();
    h.completed(await h.act('retry'));
    expect(h.git('status', '--porcelain')).toBe(name === '\n' ? '?? "\\n"' : '?? mine.txt');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('makes no repository of a folder it cannot list', async () => {
    const h = await openDecide({ repo: 'plain' });
    chmodSync(h.folder, 0o300);
    h.parked(await h.say(TOPIC), setupRefused('The files of this folder cannot be listed.'));
    chmodSync(h.folder, 0o700);
    expect(readdirSync(h.folder)).toEqual([]);
    expect(h.calls).toHaveLength(0);
  });

  it('says what the first commit lacks where there is no identity', async () => {
    const h = await openDecide({ repo: 'plain' });
    const { GIT_CONFIG_GLOBAL } = process.env;
    writeFileSync(join(config, 'nobody'), '[user]\n\tuseConfigOnly = true\n');
    process.env.GIT_CONFIG_GLOBAL = join(config, 'nobody');
    try {
      h.parked(await h.say(TOPIC),
        setupRefused('Git cannot make the first commit. Does it have a name and an email to commit with?'));
    } finally {
      process.env.GIT_CONFIG_GLOBAL = GIT_CONFIG_GLOBAL;
    }
    expect(h.calls).toHaveLength(0);
  });

  it('parks before any player where Git cannot use the repository, and goes on once it is repaired', async () => {
    const h = await openDecide({ repo: 'plain' });
    h.write('.git', 'gitdir: /nowhere\n');
    const refused = setupRefused(`Git cannot use the repository at ${h.folder} as the worktree of this folder.`);
    h.parked(await h.say(TOPIC), refused);
    await h.reopen();
    expect(h.actionIds()).toHaveLength(1);
    h.parked(await h.act('retry'), refused);
    expect(h.calls).toHaveLength(0);
    h.remove('.git');
    h.propose();
    h.synthesize();
    h.review();
    h.completed(await h.act('retry'));
    expect(h.steps()).toBe('21:1 21:1 21:0 22:0 23:0');
  });

  it.skipIf(process.platform === 'win32')('parks before any player where a file cannot be read, and goes on without another setup', async () => {
    const h = await openDecide();
    h.write('secret');
    chmodSync(join(h.folder, 'secret'), 0);
    h.parked(await h.say(TOPIC),
      expect.stringMatching(/^The observation of the folder before the work refused\.\n[^]*secret[^]*\n$/));
    expect(h.calls).toHaveLength(0);
    await h.reopen();
    chmodSync(join(h.folder, 'secret'), 0o644);
    h.propose();
    h.synthesize();
    h.review();
    h.completed(await h.act('retry'));
    expect(h.steps()).toMatch(/^21:0 22:[1-9]\d* 22:0 23:0$/);
  });

  it.each<[string, (h: DecideHarness) => void, string, (h: DecideHarness, base: string) => void]>([
    ['no new commit', () => {}, 'There is no new commit.', (h) => { h.work()(); }],
    ["a proposal's stray file", (h) => { h.work()(); h.write('stray file.txt'); }, 'Left uncommitted: stray file.txt',
      (h) => h.remove('stray file.txt')],
    ['an amended commit', (h) => { h.write('dr.md'); h.git('add', 'dr.md'); h.git('commit', '--quiet', '--amend', '-m', 'x', '--', 'dr.md'); },
      'HEAD does not descend from', (h, base) => { h.git('reset', '--quiet', '--soft', base); h.commit('d', 'dr.md'); }],
  ])('has Coder put right a refused synthesis (%s) and keeps its first report', async (_label, first, reason, repair) => {
    const h = await openDecide();
    const base = h.head();
    h.write('base.txt', 'boss\n');
    h.git('add', 'base.txt');
    h.write('base.txt', 'boss2\n');
    h.write('notes.txt');
    h.propose();
    h.synthesize(() => { first(h); return REPORT; });
    h.correct((prompt) => {
      expect(prompt).toContain('The check of this work refused it.');
      expect(prompt).toContain('> Reason: ');
      expect(prompt).toContain(reason);
      repair(h, base);
      return 'I could not do it at all, sorry.';
    });
    h.review();
    h.completed(await h.say(TOPIC));
    expect(h.steps()).toBe('21:0 22:0 23:1 23:0');
    expect(h.children[0]!.text).toContain('> Coder output: Committed as abc.');
    expect(h.children[0]!.text).not.toContain('sorry');
    // Boss's own changes are as they were.
    expect(h.git('status', '--porcelain')).toBe('MM base.txt\n?? notes.txt');
  });

  it('does not stop at a file a proposal leaves, and passes several commits, one of a file that held an earlier change', async () => {
    const h = await openDecide();
    h.write('base.txt', 'boss\n');
    h.propose(() => { h.write('stray.txt'); return CODER; });
    h.synthesize(() => {
      h.write('base.txt', 'coder\n');
      h.commit('one', 'stray.txt', 'base.txt');
      return h.work()();
    });
    h.review();
    h.completed(await h.say(TOPIC));
  });

  it.each([true, false])('has Coder bring back an earlier change that is lost (brought back = %s)', async (back) => {
    const h = await openDecide();
    h.write('base.txt', 'boss\n');
    h.propose();
    h.synthesize(() => { h.git('stash', '--quiet'); return h.work()(); });
    h.correct((prompt) => {
      expect(prompt).toContain('bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held');
      expect(prompt).toContain('> Reason: Lost: base.txt\n');
      if (back) bringBack(h.folder, prompt, 'base.txt');
      return 'I looked at it.';
    });
    if (back) h.review();
    let run = await h.say(TOPIC);
    if (!back) {
      h.parked(run, expect.stringContaining(`${checkRefused('Lost: base.txt')}A lost file was`));
      bringBack(h.folder, h.runtime.describe!().lastError!.message, 'base.txt');
      h.review();
      run = (await h.act('retry'))!;
    }
    h.completed(run);
    expect(h.calls).toHaveLength(4);
    expect(h.git('status', '--porcelain')).toBe('M base.txt');
  });

  it('has Coder bring back an untracked file that the work built again and hid by an ignore rule', async () => {
    const h = await openDecide();
    h.write('out.bin', 'boss\n');
    h.propose();
    h.synthesize(() => { h.write('out.bin', 'built\n'); h.write('.gitignore', 'out.bin\n'); h.commit('ignore', '.gitignore'); return REPORT; });
    h.correct((prompt) => {
      expect(prompt).toContain('> Reason: Lost: out.bin\n> A lost file was');
      bringBack(h.folder, prompt, 'out.bin');
      return 'Brought back.';
    });
    h.review();
    h.completed(await h.say(TOPIC));
    expect(h.steps()).toBe('21:0 22:0 23:1 23:0');
    expect(readFileSync(join(h.folder, 'out.bin'), 'utf8')).toBe('boss\n');
  });

  it('parks at every later refusal with its own reason; a retry only checks again', async () => {
    const h = await openDecide();
    const base = h.head();
    h.propose();
    h.synthesize(() => { h.write('设计.md'); return REPORT; });
    h.correct((prompt) => {
      expect(prompt).toContain(`Reason: Left uncommitted: 设计.md\n> There is no new commit.\n> ${commitOn(base)}`);
      h.commit('d', '设计.md');
      h.write('两 文档.md');
      return 'Partly.';
    });
    const second = checkRefused('Left uncommitted: 两 文档.md', commitOn(base));
    h.parked(await h.say(TOPIC), second);
    await h.reopen();
    expect(h.runtime.describe!().lastError?.message).toBe(second);
    expect(h.actionIds()).toContain(`jump:${SYNTHESIS}`);
    h.remove('两 文档.md');
    h.write('e.md');
    h.write('f.md');
    h.parked(await h.act('retry'), checkRefused('Left uncommitted: e.md', 'Left uncommitted: f.md', commitOn(base)));
    expect(h.children).toHaveLength(0);
    h.commit('by boss', 'e.md', 'f.md');
    h.review();
    h.completed(await h.act('retry'));
    expect(h.calls).toHaveLength(4);
  });

  it('gives a jump to the synthesis a correction of its own on the same observation', async () => {
    const h = await openDecide();
    const refused = checkRefused('Left uncommitted: dr.md', 'There is no new commit.', commitOn(h.head()));
    h.propose();
    h.synthesize(() => { h.write('dr.md'); return REPORT; });
    h.correct('Nothing.');
    h.parked(await h.say(TOPIC), refused);
    h.synthesize((prompt) => { expect(prompt).toContain(quoted(REVIEWER)); return 'Second report.'; });
    h.correct(() => { h.commit('d', 'dr.md'); return 'ok'; });
    h.review();
    h.completed(await h.act(`jump:${SYNTHESIS}`));
    expect(h.steps()).toBe('21:0 22:0 23:1 23:1 23:1 23:0');
    expect(h.children[0]!.text).toContain('Coder output: Second report.');
  });

  it('shortens a long refusal and stays refused where the observation is gone', async () => {
    const h = await openDecide();
    const names = Array.from({ length: 400 }, (_, index) => `a-rather-long-name-of-a-file-${index}`);
    h.write('base.txt', 'boss\n');
    h.propose();
    h.synthesize(() => { for (const name of names) h.write(name); return REPORT; });
    h.correct((prompt) => {
      expect(prompt).toContain('(and more)');
      expect(prompt).toContain('leave nothing of it uncommitted.');
      expect(prompt.length).toBeLessThan(10_000);
      for (const name of names) h.remove(name);
      h.work()();
      h.git('prune', '--expire=now');
      return 'Done.';
    });
    const run = await h.say(TOPIC);
    const [, tree] = (h.snapshot() as unknown as { machine: { context: { before: string } } }).machine.context.before.split(' ');
    h.parked(run, checkRefused(
      `fatal: Not a valid object name ${tree}^{tree}`,
      'The observation from before the work cannot be read: start the work anew.',
    ));
  });

  it.each([false, true])('goes on from the check after the process ended there (result saved = %s)', async (saved) => {
    const h = await openDecide();
    h.propose();
    h.synthesize();
    const stop = new AbortController();
    let position: PlaybookRuntimeSnapshot | undefined;
    h.onStep = (step, at) => {
      if (step.stateId !== CHECK) return;
      if (step.result === undefined) {
        position = JSON.parse(JSON.stringify(at));
        return;
      }
      if (saved) {
        position = { ...position!, recoveryCheckpoint: { ...position!.recoveryCheckpoint!, result: step.result } } as PlaybookRuntimeSnapshot;
      }
      stop.abort();
      stop.signal.throwIfAborted();
    };
    await h.say(TOPIC, stop.signal).catch(() => {});
    h.onStep = undefined;
    await h.restore(position!);
    h.review();
    h.completed(await h.act('retry'));
    expect(h.steps()).toBe(saved ? '21:0 22:0 23:0' : '21:0 22:0 23:0 23:0');
  });

  it('works only in a folder the session names', async () => {
    const h = await openDecide();
    const { cwd: _cwd, ...session } = h.session;
    await expect(decideRegistry.createRuntime({}).init(session)).rejects.toThrow();
  });
});

describe('DECIDE questions, interruptions and failures', () => {
  it('asks for both proposals at once and gives each answer to its own, across reopenings', async () => {
    const h = await openDecide();
    h.players.coder.push('C asks?');
    h.players.reviewer.push('R asks?');
    h.judge('decide-1', 'needsBossReply');
    h.judge('decide-2', 'needsBossReply');
    expect(await h.say(TOPIC)).toMatchObject({ outcome: 'quiescent' });
    expect(h.questions().sort()).toEqual([
      [CODER_PROPOSAL, 'C asks?', 'coder'],
      [REVIEWER_PROPOSAL, 'R asks?', 'reviewer'],
    ]);
    expect(accepted(h)).toEqual(expect.arrayContaining([
      [CODER_PROPOSAL, 'needsBossReply', 'coderProposalWait'],
      [REVIEWER_PROPOSAL, 'needsBossReply', 'reviewerProposalWait'],
    ]));
    expect(h.actionIds()).toEqual([]);
    await h.reopen();

    h.classify({ type: 'BOSS_REPLY', questionId: REVIEWER_PROPOSAL });
    const before = h.telemetry.length;
    h.players.reviewer.push((prompt) => {
      expect(prompt).toContain('R asks?');
      expect(prompt).toContain('To R.');
      expect(prompt).not.toContain('C asks?');
      return REVIEWER;
    });
    h.judge('decide-2', 'proposed');
    expect(await h.say('To R.')).toMatchObject({ outcome: 'quiescent' });
    expect(h.questions()).toEqual([[CODER_PROPOSAL, 'C asks?', 'coder']]);
    // From the answer on, only the question still waiting is reported.
    for (const { topic, payload } of h.telemetry.slice(before)) {
      if (topic !== 'playbook.fsm.state' || payload.pendingQuestions === undefined) continue;
      expect(JSON.stringify(payload.pendingQuestions)).not.toContain('R asks?');
    }
    await h.reopen();

    // A commit made meanwhile is work since the observation.
    h.write('z.txt');
    h.commit('meanwhile', 'z.txt');
    h.classify({ type: 'BOSS_REPLY', questionId: CODER_PROPOSAL });
    h.players.coder.push((prompt) => {
      expect(prompt).toContain('To C.');
      expect(prompt).not.toContain('Reviewer design');
      return CODER;
    });
    h.judge('decide-1', 'proposed');
    h.synthesize('Done, nothing new to commit.');
    h.review();
    h.completed(await h.say('To C.'));
    expect(h.steps()).toBe('21:0 22:0 23:0');
  });

  it.each([
    [{ type: 'BOSS_INTENT' }],
    [{ type: 'BOSS_INTERRUPT', targetId: 'proposals' }],
  ])('restarts both proposals on a new topic given at a question, on the same observation (%o)', async (event) => {
    const h = await openDecide();
    h.players.coder.push('C asks?');
    h.players.reviewer.push(REVIEWER);
    h.judge('decide-1', 'needsBossReply');
    h.judge('decide-2', 'proposed');
    await h.say(TOPIC);
    await h.reopen();
    // The synthesis needs both proposals: no jump there yet.
    h.classify({ type: 'BOSS_INTERRUPT', targetId: SYNTHESIS });
    await h.say('Go on to the synthesis.');
    expect(h.calls).toHaveLength(2);
    expect(h.questions()).toHaveLength(1);

    h.classify(event);
    const afresh = (text: string) => (prompt: string) => {
      expect(prompt).toContain('> Original topic: New topic.');
      expect(prompt).not.toMatch(/retry|design:|C asks/);
      return text;
    };
    h.propose(afresh(CODER), afresh(REVIEWER));
    h.synthesize((prompt) => { expect(prompt).toContain('topic: New topic.'); return h.work()(); });
    h.review();
    h.completed(await h.say('New topic.'));
    expect(h.children[0]!.text).toContain('intent: New topic.');
    expect(h.steps()).toBe('21:0 22:0 23:0');
  });

  it.each([false, true])('resumes the synthesis and the correction with their own answers (reopened = %s)', async (reopened) => {
    const h = await openDecide();
    h.propose();
    h.players.coder.push(() => { h.write('dr.md'); h.commit('part', 'dr.md'); return 'Which?'; });
    h.judge('decide-3', 'needsBossReply');
    expect(await h.say(TOPIC)).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
    expect(h.questions()).toEqual([[SYNTHESIS, 'Which?', 'coder']]);
    if (reopened) await h.reopen();
    expect(h.actionIds()).toEqual([`jump:${SYNTHESIS}`]);

    h.classify({ type: 'BOSS_REPLY' });
    h.synthesize((prompt) => {
      expect(prompt).toContain('Which?');
      expect(prompt).toContain('That one.');
      h.write('left.md');
      return REPORT;
    });
    h.players.coder.push('Is left.md yours?');
    h.judge('decide-24', 'needsBossReply');
    expect(await h.say('That one.')).toMatchObject({ outcome: 'quiescent' });
    expect(h.questions()).toEqual([[CORRECTION, 'Is left.md yours?', 'coder']]);
    if (reopened) await h.reopen();

    h.classify({ type: 'BOSS_REPLY' });
    h.correct((prompt) => {
      expect(prompt).toContain('Left uncommitted: left.md');
      expect(prompt).toContain('No, drop it.');
      h.remove('left.md');
      return 'Removed.';
    });
    h.review();
    h.completed(await h.say('No, drop it.'));
    expect(h.steps()).toBe('21:0 22:0 23:1 23:0');
    expect(h.children[0]!.text).toContain('Coder output: Committed as abc.');
    expect(accepted(h)).toEqual(expect.arrayContaining([
      [SYNTHESIS, 'needsBossReply', 'awaitBossReply'],
      [CORRECTION, 'needsBossReply', 'awaitBossReply'],
      [CORRECTION, 'replied', CHECK],
    ]));
  });

  it.each([
    ['rejects', async (): Promise<PlayerResult> => { throw 'reviewer is down'; }, { name: 'Error', message: 'reviewer is down' }],
    ['returns a malformed result', async () => ({ status: 'bogus' }) as unknown as PlayerResult, { name: 'TypeError' }],
    ['returns an error', async (): Promise<PlayerResult> => ({ status: 'error', error: 'reviewer down' }), { name: 'Error', message: 'reviewer down' }],
  ])('fails both proposals under the cause of the one that %s, and only a new request goes on', async (_label, reviewer, error) => {
    const h = await openDecide();
    let stopped = false;
    h.players.reviewer.push(async () => { await wait(5); return reviewer(); });
    h.players.coder.push(async (prompt, call) => { const result = await hangs(prompt, call); stopped = true; return result; });
    const run = await h.say(TOPIC).catch(() => undefined);
    expect(run?.outcome).not.toBe('aborted');
    expect(stopped).toBe(true);
    expect(causes(h, run)).toMatchObject({ code: 'player-failed', evidence: { roleId: 'reviewer', error } });
    expect(accepted(h)).toEqual([]);
    await h.reopen();
    expect(h.actionIds()).toEqual([]);

    h.propose();
    h.synthesize();
    h.review();
    h.completed(await h.say(TOPIC));
    expect(h.steps()).toBe('21:0 22:0 21:0 22:0 23:0');
  });

  it('refuses two roles bound to one player', async () => {
    const h = await openDecide();
    const runtime = decideRegistry.createRuntime({});
    const shared = { playerId: 'dev.shared', promptIdentity: 'Shared' };
    await runtime.init({ ...h.session, roleBindings: { coder: shared, reviewer: shared } });
    h.players.coder.push(hangs);
    h.players.reviewer.push(hangs);
    await expect(runtime.handleBossInput({ text: TOPIC, signal: signal() })).resolves.toMatchObject({
      outcome: 'failed',
      error: { message: 'simultaneous calls to player key dev.shared are not allowed' },
    });
    expect(h.calls).toHaveLength(1);
    await runtime.dispose();
  });

  it('takes a progress report for no proposal', async () => {
    const h = await openDecide();
    h.players.coder.push({ status: 'ok', finalText: 'Still working.', resumeToken: 'coder-1' }, (prompt) => { expect(prompt).toContain('Give the proposal now.'); return CODER; });
    h.players.reviewer.push(REVIEWER);
    h.judge('decide-1', { reading: 'not-yet', account: 'The proposal is promised.', followUp: 'Give the proposal now.' });
    h.judge('decide-1', () => { expect(reached(h)).not.toContain(SYNTHESIS); return '{"guard":"proposed"}'; });
    h.judge('decide-2', 'proposed');
    h.synthesize();
    h.review();
    h.completed(await h.say(TOPIC));
  });

  it.each(['retry', `jump:${SYNTHESIS}`])('keeps the proposals and the commit of a synthesis that failed after it (%s)', async (action) => {
    const h = await openDecide();
    h.propose();
    h.players.coder.push(() => { h.work()(); return { status: 'error', error: 'lost' }; });
    expect(await h.say(TOPIC)).toMatchObject({ outcome: 'failed' });
    await h.reopen();
    h.synthesize((prompt) => { expect(prompt).toContain(quoted(REVIEWER)); return 'It is committed.'; });
    h.review();
    h.completed(await h.act(action));
    expect(h.calls.map(({ role }) => role).sort()).toEqual(['coder', 'coder', 'coder', 'reviewer']);
  });

  it('retries a failed correction as the one correction it is', async () => {
    const h = await openDecide();
    const refused = checkRefused('Left uncommitted: dr.md', 'There is no new commit.', commitOn(h.head()));
    h.propose();
    h.synthesize(() => { h.write('dr.md'); return REPORT; });
    h.players.coder.push({ status: 'error', error: 'lost' });
    expect(await h.say(TOPIC)).toMatchObject({ outcome: 'failed' });
    await h.reopen();
    h.correct((prompt) => { expect(prompt).toContain('Left uncommitted: dr.md'); return 'no'; });
    h.parked(await h.act('retry'), refused);
  });

  it('judges a saved reply again after the judge failed', async () => {
    const h = await openDecide();
    h.propose();
    h.synthesize(() => { h.write('dr.md'); return REPORT; });
    h.players.coder.push(() => { h.commit('d', 'dr.md'); return 'ok'; });
    h.judge('decide-24', 'other');
    h.judge('decide-24', 'other');
    expect(await h.say(TOPIC)).toMatchObject({ outcome: 'failed' });
    await h.reopen();
    h.judge('decide-24', 'replied');
    h.review();
    h.completed(await h.act('retry:adjudication'));
    expect(h.calls).toHaveLength(4);
  });

  it('starts afresh on a new topic given to a parked failure', async () => {
    const h = await openDecide();
    const refused = checkRefused('Left uncommitted: dr.md', 'There is no new commit.', commitOn(h.head()));
    h.propose();
    h.synthesize(() => { h.write('dr.md'); return REPORT; });
    h.correct('no');
    h.parked(await h.say(TOPIC), refused);
    h.propose((prompt) => { expect(prompt).toContain('topic: Another.'); return CODER; });
    h.synthesize(h.work('dr2.md'));
    h.review();
    h.completed(await h.say('Another.'));
    expect(h.steps()).toBe('21:0 22:0 23:1 23:1 21:0 22:0 23:0');
    // What the earlier run left is now the state before the work.
    expect(h.git('status', '--porcelain')).toBe('?? dr.md');
  });

  it('settles an aborted turn as aborted, during the proposals and during the synthesis', async () => {
    const h = await openDecide();
    const one = new AbortController();
    h.players.coder.push(hangs);
    h.players.reviewer.push((prompt, call) => { setTimeout(() => one.abort(), 5); return hangs(prompt, call); });
    expect(await h.say(TOPIC, one.signal)).toMatchObject({ outcome: 'aborted' });
    expect(h.actionIds()).toEqual([]);
    await h.reopen();
    const two = new AbortController();
    h.propose();
    h.players.coder.push((prompt, call) => { setTimeout(() => two.abort(), 5); return hangs(prompt, call); });
    expect(await h.say(TOPIC, two.signal)).toMatchObject({ outcome: 'aborted' });
    h.synthesize();
    h.review();
    h.completed(await h.act('retry'));
  });
});

/** The failure cause, the same on every surface that publishes one. */
function causes(h: DecideHarness, run: PlaybookRunResult | undefined): unknown {
  const cause = h.runtime.describe!().lastError?.cause;
  const status = h.statuses.findLast(({ message }) => message.startsWith('◆ workflow failed'));
  expect((status?.data as { lastError?: { cause?: unknown } }).lastError?.cause).toEqual(cause);
  expect((h.snapshot() as unknown as { machine: { context: { lastError?: { cause?: unknown } } } }).machine.context.lastError?.cause).toEqual(cause);
  if (run?.outcome === 'failed') expect(run.error?.cause).toEqual(cause);
  return cause;
}

// playbook-56: each failure publishes its own cause on every surface, a later
// turn that leaves it in place keeps it, and so does a restored snapshot.
describe('DECIDE failure causes', () => {
  it.each([
    ['a failed synthesis', (h: DecideHarness) => { h.players.coder.push({ status: 'error', error: 'coder refused' }); },
      { code: 'player-failed', evidence: { roleId: 'coder', playerId: 'dev.coder', error: { name: 'Error', message: 'coder refused' } } }],
    ['a rejected player port', (h: DecideHarness) => { h.players.coder.push(() => { throw 'coder is down'; }); },
      { code: 'player-failed', evidence: { roleId: 'coder', playerId: 'dev.coder', error: { name: 'Error', message: 'coder is down' } } }],
    ['a refused adjudication', (h: DecideHarness) => {
      h.players.coder.push(REPORT);
      h.judge('decide-3', () => { throw new Error('judge is down'); });
    }, { code: 'judge-failed', evidence: { reason: 'judge transport failed', error: { name: 'Error', message: 'judge is down' } } }],
  ])('names %s', async (_label, arrange, expected) => {
    const h = await openDecide();
    h.propose();
    arrange(h);
    const run = await h.say(TOPIC).catch(() => undefined);
    expect(causes(h, run)).toEqual(expected);
    await expect(h.say('')).resolves.toMatchObject({ outcome: 'no-action' });
    expect(causes(h, undefined)).toEqual(expected);
    await h.reopen();
    expect(h.runtime.describe!().lastError?.cause).toEqual(expected);
  });

  it('names the proposal whose adjudication was refused, not the player that finished first', async () => {
    const h = await openDecide();
    h.players.coder.push(async () => { await wait(20); return CODER; });
    h.players.reviewer.push(REVIEWER);
    h.judge('decide-1', () => { throw new Error('judge is down'); });
    h.judge('decide-2', 'proposed');
    const run = await h.say(TOPIC);
    expect(causes(h, run)).toMatchObject({ code: 'judge-failed' });
    const failed = h.traces('fsm.transition').filter(({ payload }) => (payload as { state?: { stateId?: string } }).state?.stateId === 'failed');
    expect(failed.map(({ payload }) => (payload as { failedStateId?: string }).failedStateId)).toEqual([CODER_PROPOSAL]);
    expect(outline(h)).toEqual([`${CODER_STEP}; failed: judge-failed`, `${REVIEWER_STEP}; no result recorded`]);
  });
});

const CODER_STEP = '- Coder proposes a design for the topic. — role coder, player dev.coder';
const REVIEWER_STEP = '- Reviewer proposes a design for the topic. — role reviewer, player dev.reviewer';
/** The proposals of the run's outline as the Captain reads it, each a step of its own. */
function outline(h: DecideHarness): string[] {
  const index = createRunRecordIndex();
  index.add({ entries: h.telemetry.map((record, at) => ({ seq: at + 1, record: { type: 'captain_telemetry', ...record } })) });
  return renderRunOutline(scopeRun(index, h.session.sessionId), {
    quote: (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(),
  })!.split('\n').filter((line: string) => line.includes('proposes a design'));
}

describe('DECIDE proposals in the run outline', () => {
  it('shows each proposal with its own result', async () => {
    const h = await openDecide();
    h.propose(CODER, async () => { await wait(20); return REVIEWER; });
    h.synthesize();
    h.review();
    h.completed(await h.say(TOPIC));
    expect(outline(h)).toEqual([`${CODER_STEP}; result proposed`, `${REVIEWER_STEP}; result proposed`]);
  });

  it.each([
    ['fails', [`${CODER_STEP}; result needsBossReply`, `${REVIEWER_STEP}; result needsBossReply`, `${CODER_STEP}; failed: player-failed`]],
    ['asks again', [`${CODER_STEP}; result needsBossReply`, `${REVIEWER_STEP}; waiting on Boss`, `${CODER_STEP}; waiting on Boss`]],
  ])('shows who waits on Boss once an answered proposal %s', async (then, expected) => {
    const h = await openDecide();
    for (const [role, item] of [['coder', 'decide-1'], ['reviewer', 'decide-2']] as const) {
      h.players[role].push(`${role} asks?`);
      h.judge(item, 'needsBossReply');
    }
    await h.say(TOPIC);
    expect(outline(h)).toEqual([`${CODER_STEP}; waiting on Boss`, `${REVIEWER_STEP}; waiting on Boss`]);
    h.classify({ type: 'BOSS_REPLY', questionId: CODER_PROPOSAL });
    if (then === 'fails') h.players.coder.push({ status: 'error', error: 'lost' });
    else {
      h.players.coder.push('And this?');
      h.judge('decide-1', 'needsBossReply');
    }
    await h.say('This one.');
    expect(outline(h)).toEqual(expected);
  });
});

// playbook-37: no prompt of DECIDE asks for a `Commit:` line.
it('asks for no Commit line in the source or the GEARS', () => {
  for (const name of ['../../decide/playbooks/decide/decide.md', '../../decide/playbooks/decide/decide.playbook/decide.gears.md']) {
    expect(readFileSync(new URL(name, import.meta.url), 'utf8')).not.toMatch(/(^|[^\w])Commit: /);
  }
});
