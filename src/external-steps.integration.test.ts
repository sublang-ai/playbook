// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// external-steps: player steps whose work is done outside the host (DR-129).
// The shipped REVIEW and DECIDE artifacts run on ports that defer, and each
// run goes on in a new runtime instance from a snapshot parsed from JSON, as
// another process would take it up.

import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { reviewMachine } from '../reference/review/playbooks/review/review.playbook/review.fsm.js';
import reviewRegistry from '../reference/review/playbooks/review/review.playbook/review.registry.js';
import { machineSteps } from '../reference/sdlc/code.playbook/test-support/machine-items.js';
import { initWorktree } from '../reference/sdlc/code.playbook/test-support/worktree.js';
import { CODER, openDecide, stepOf, TOPIC } from '../reference/sdlc/decide.playbook/decide-harness.js';
import type {
  PlaybookPorts,
  PlaybookRuntime,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
  PlayerResult,
} from './runtime.js';

const DEFERRED = { status: 'deferred' } as PlayerResult;
const signal = (): AbortSignal => new AbortController().signal;
const parsed = (runtime: PlaybookRuntime): PlaybookRuntimeSnapshot =>
  JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** The shipped REVIEW on a real folder, every port call on record. */
function openReview(callPlayer: PlaybookPorts['callPlayer']) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'external-steps-'));
  initWorktree(folder);
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const prompts: string[] = [];
  const judged: string[] = [];
  const records: { step: PlaybookStepRecord; position?: PlaybookRuntimeSnapshot }[] = [];
  const traces: { type: string; callId?: string; payload: Record<string, unknown> }[] = [];
  const unexpected = (port: string) => async (): Promise<never> => {
    throw new Error(`unexpected ${port}`);
  };
  const ports: PlaybookPorts = {
    callPlayer: async (role, prompt, playerSignal, options) => {
      prompts.push(prompt);
      return callPlayer(role, prompt, playerSignal, options);
    },
    callJudge: async (prompt) => {
      judged.push(prompt);
      throw new Error('unexpected callJudge');
    },
    callCaptain: unexpected('callCaptain'),
    callPlaybook: unexpected('callPlaybook'),
    recordStep: async (step, position) => {
      records.push({ step, ...(position === undefined ? {} : { position }) });
    },
    emitStatus: async () => {},
    emitTelemetry: async ({ topic, payload }) => {
      if (topic === 'playbook.trace') traces.push(payload as typeof traces[number]);
    },
  };
  const sessionId = randomUUID();
  const session: PlaybookSession = {
    playbookId: 'review',
    sessionId,
    rootSessionId: sessionId,
    depth: 0,
    cwd: folder,
    ports,
    roleBindings: {
      coder: { playerId: 'dev.coder', promptIdentity: 'CoderModel' },
      reviewer: { playerId: 'dev.reviewer', promptIdentity: 'ReviewerModel' },
    },
  };
  const create = (): PlaybookRuntime => reviewRegistry.createRuntime({} as never) as PlaybookRuntime;
  return { session, prompts, judged, records, traces, create };
}

describe('external-steps: a deferred step is held, described, saved and restored', () => {
  it('holds a flat step pending and restores it in a new runtime without calling a port', async () => {
    const h = openReview(async () => DEFERRED);
    const first = h.create();
    await first.init(h.session);
    const run = await first.handleBossInput({ text: 'Review the change.\nUse: merge.', signal: signal() });

    // external-steps-1 / -2: the exchange is held open and the turn ends as
    // `step`, with nothing read or judged and the start trace unpaired.
    if (run.outcome !== 'step') throw new Error(`settled ${run.outcome}`);
    expect(run.steps).toHaveLength(1);
    const [step] = run.steps;
    expect(run.state).toMatchObject({ stateId: step!.stateId, status: 'active', quiescent: true });
    expect(h.judged).toEqual([]);
    const started = h.traces.filter(({ type }) => type === 'player.call.started');
    expect(started).toHaveLength(1);
    expect(h.traces.filter(({ type }) => type === 'player.call.finished')).toEqual([]);
    expect(h.records.filter(({ step: record }) => record.kind === 'player'))
      .toEqual([{ step: expect.objectContaining({ kind: 'player', stateId: step!.stateId }), position: expect.anything() }]);

    // external-steps-3: the step is described completely: the prompt a fresh
    // conversation is given, and every outcome its invocation declares with
    // its authored meaning and where each field comes from.
    expect(step!.stepId).toMatch(UUID);
    expect(step!.roleId).toBe('reviewer');
    expect(step!.prompt).toBe(h.prompts[0]);
    const declared = machineSteps(reviewMachine)
      .find(({ stateId }) => stateId === step!.stateId)!
      .input({ callerInput: 'x', evaluatedRevision: 'y' }).result as Record<string, string>;
    expect(step!.outcomes.map(({ outcome }) => outcome)).toEqual(Object.keys(declared));
    for (const { outcome, meaning, fields } of step!.outcomes) {
      const [authored, clause] = declared[outcome]!.split(' Output shall include ');
      expect(meaning).toBe(authored);
      expect(fields).toHaveLength(1);
      expect(fields[0]!.from).toBe('reply');
      expect(clause).toBe(`\`${fields[0]!.name}: ${fields[0]!.guidance}\`.`);
    }
    expect(first.describe!().pendingSteps).toEqual([step]);

    // external-steps-4: the snapshot carries the step with what its later
    // records pair with, and a new runtime takes it up calling no port.
    const saved = parsed(first);
    const [startRecord] = h.records.filter(({ step: record }) => record.kind === 'player');
    expect(saved.pendingSteps).toEqual([{
      step,
      call: { operationId: startRecord!.step.exchange!.operationId, exchanges: 1 },
      stepRecord: { id: startRecord!.step.id, allowance: startRecord!.step.exchange!.allowance },
      trace: { callId: started[0]!.callId, turnId: 1 },
    }]);
    expect(saved.stepGroups).toBeUndefined();
    expect(saved.recoveryCheckpoint).toMatchObject({ stateId: step!.stateId, id: startRecord!.step.id });
    const calls = [h.prompts.length, h.records.length, h.traces.length];
    const second = h.create();
    await second.restore!(h.session, saved);
    expect([h.prompts.length, h.records.length, h.traces.length]).toEqual(calls);
    expect(h.judged).toEqual([]);
    expect(parsed(second)).toEqual(saved);
    expect(second.describe!().pendingSteps).toEqual([step]);
    expect(second.describe!().actions).toEqual([]);

    // A fresh session cannot adopt steps whose work is already outside.
    const adoptingId = randomUUID();
    await expect(h.create().adopt!(
      { ...h.session, sessionId: adoptingId, rootSessionId: adoptingId },
      saved,
      {} as never,
    )).rejects.toThrow(/pending steps/u);

    // external-steps-7: disposal drops the step, its own trace finishing
    // `aborted` ahead of the session's.
    await second.dispose();
    // Disposal settles no exchange, so the saved snapshot still continues it.
    expect(h.records).toHaveLength(calls[1]!);
    expect(h.traces.slice(calls[2]).map(({ type, callId, payload }) => [type, callId, payload.status]))
      .toEqual([
        ['player.call.finished', started[0]!.callId, 'aborted'],
        ['session.disposed', undefined, undefined],
      ]);
    await first.dispose();
  });

  it('refuses a snapshot whose pending steps do not account for its working states', async () => {
    const h = openReview(async () => DEFERRED);
    const first = h.create();
    await first.init(h.session);
    await first.handleBossInput({ text: 'Review the change.', signal: signal() });
    const saved = parsed(first);
    const { pendingSteps: _steps, recoveryCheckpoint: _checkpoint, ...without } = saved;
    await expect(h.create().restore!(h.session, without as PlaybookRuntimeSnapshot))
      .rejects.toThrow(/requires pendingSteps/u);
    const [entry] = saved.pendingSteps!;
    await expect(h.create().restore!(h.session, {
      ...saved,
      pendingSteps: [{ ...entry!, step: { ...entry!.step, stateId: 'failed' } }],
    })).rejects.toThrow(/must be active in snapshot state/u);
    await expect(h.create().restore!(h.session, {
      ...saved,
      stepGroups: [{ members: [entry!.step.stateId], held: [] }],
    })).rejects.toThrow(/does not match a player step/u);
    // A restore that fails once the machine has started leaves the snapshot
    // authoritative: no trace, no record, and the step restores afterwards.
    const before = [h.records.length, h.traces.length];
    await expect(h.create().restore!(h.session, {
      ...saved,
      state: { ...saved.state, tags: [...saved.state.tags, 'x'] },
    })).rejects.toThrow(/does not match snapshot state/u);
    expect([h.records.length, h.traces.length]).toEqual(before);
    const again = h.create();
    await again.restore!(h.session, saved);
    expect(parsed(again)).toEqual(saved);
    expect(h.prompts).toHaveLength(1);
    await first.dispose();
  });

  it('refuses a deferred result that states anything else', async () => {
    const h = openReview(async () => ({ status: 'deferred', finalText: 'x' }) as unknown as PlayerResult);
    const runtime = h.create();
    await runtime.init(h.session);
    await expect(runtime.handleBossInput({ text: 'Review the change.', signal: signal() }))
      .rejects.toThrow(/finalText is not a declared property/u);
    await runtime.dispose();
  });

  it('holds both members of a parallel group pending and restores the group', async () => {
    const h = await openDecide();
    h.players.coder.push(DEFERRED);
    h.players.reviewer.push(DEFERRED);
    const run = await h.say(TOPIC);
    if (run.outcome !== 'step') throw new Error(`settled ${run.outcome}`);
    const members = [stepOf('decide-1'), stepOf('decide-2')];
    expect(run.steps.map(({ stateId, roleId }) => [stateId, roleId]))
      .toEqual([[members[0], 'coder'], [members[1], 'reviewer']]);
    expect(run.steps.map(({ prompt }) => prompt)).toEqual(h.calls.map(({ prompt }) => prompt));
    expect(run.state.activeStateIds).toEqual(expect.arrayContaining(members));

    const saved = h.snapshot();
    expect(saved.pendingSteps!.map(({ step }) => step)).toEqual(run.steps);
    // A member of a parallel group has no checkpoint (recovery-1).
    expect(saved.recoveryCheckpoint).toBeUndefined();
    expect(saved.stepGroups).toEqual([{ members, held: [] }]);

    const before = [h.calls.length, h.judgePrompts.length, h.telemetry.length];
    const live = h.runtime;
    h.runtime = (await import('../reference/decide/playbooks/decide/decide.playbook/decide.registry.js'))
      .default.createRuntime({}) as PlaybookRuntime;
    await h.runtime.restore!(h.session, saved);
    expect([h.calls.length, h.judgePrompts.length, h.telemetry.length]).toEqual(before);
    expect(h.snapshot()).toEqual(saved);
    expect(h.runtime.describe!().pendingSteps).toEqual(run.steps);
    await live.dispose();
  });

  it('keeps the result a group holds across a restore while its sibling stays pending', async () => {
    const h = await openDecide();
    // The host's own player answers for one member; the other is deferred.
    h.players.coder.push(CODER);
    h.judge('decide-1', 'proposed');
    h.players.reviewer.push(DEFERRED);
    const run = await h.say(TOPIC);
    if (run.outcome !== 'step') throw new Error(`settled ${run.outcome}`);
    const [coder, reviewer] = [stepOf('decide-1'), stepOf('decide-2')];
    // external-steps-2: the group holds the accepted result, so the machine
    // stays in both working states and lists the pending step alone.
    expect(run.steps.map(({ stateId }) => stateId)).toEqual([reviewer]);
    expect(run.state.activeStateIds).toEqual(expect.arrayContaining([coder, reviewer]));
    expect(h.traces('outcome.accepted')).toEqual([]);

    const saved = h.snapshot();
    expect(saved.stepGroups).toEqual([{
      members: [coder, reviewer],
      held: [{ stateId: coder, result: { guard: 'proposed', coderProposal: CODER } }],
    }]);
    const before = [h.calls.length, h.judgePrompts.length, h.telemetry.length];
    // external-steps-4 / playbook-runtime-90: the restored group is the one
    // entered together, its held result and pending step as they were.
    await h.reopen();
    expect([h.calls.length, h.judgePrompts.length]).toEqual(before.slice(0, 2));
    expect(h.traces('outcome.accepted')).toEqual([]);
    expect(h.runtime.describe!().pendingSteps).toEqual(run.steps);
    h.spent();
  });

  it('keeps a region that resumes later in a group of its own, across a restore', async () => {
    const h = await openDecide();
    h.players.coder.push('Which store?');
    h.players.reviewer.push('Which queue?');
    h.judge('decide-1', 'needsBossReply');
    h.judge('decide-2', 'needsBossReply');
    expect(await h.say(TOPIC)).toMatchObject({ outcome: 'quiescent' });
    const [coder, reviewer] = [stepOf('decide-1'), stepOf('decide-2')];

    // Coder's region resumes alone and defers; Reviewer's question stands.
    h.classify({ type: 'BOSS_REPLY', questionId: h.questions()[0]![0] });
    h.players.coder.push(DEFERRED);
    const one = await h.say('The file store.');
    if (one.outcome !== 'step') throw new Error(`settled ${one.outcome}`);
    expect(one.steps.map(({ stateId }) => stateId)).toEqual([coder]);
    // external-steps-2: a question beside the step stays published.
    expect(h.questions()).toHaveLength(1);
    expect(h.snapshot().stepGroups).toEqual([{ members: [coder], held: [] }]);

    // Reviewer's region resumes while Coder's step is pending: it is not a
    // member of that earlier group (playbook-runtime-90).
    h.classify({ type: 'BOSS_REPLY', questionId: h.questions()[0]![0] });
    h.players.reviewer.push(DEFERRED);
    const two = await h.say('The durable queue.');
    if (two.outcome !== 'step') throw new Error(`settled ${two.outcome}`);
    expect(two.steps.map(({ stateId }) => stateId)).toEqual([coder, reviewer]);
    const saved = h.snapshot();
    expect(saved.stepGroups).toEqual([
      { members: [coder], held: [] },
      { members: [reviewer], held: [] },
    ]);
    await h.reopen();
    expect(h.runtime.describe!().pendingSteps).toEqual(two.steps);
    h.spent();
  });
});
