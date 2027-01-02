// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// external-steps: player steps whose work is done outside the host (DR-129).
// The shipped REVIEW and DECIDE artifacts run on ports that defer, and each
// run goes on in a new runtime instance from a snapshot parsed from JSON, as
// another process would take it up.

import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { and, assign, createMachine, stateIn } from 'xstate';

import devRegistry from '../reference/dev/playbooks/dev/dev.playbook/dev.registry.js';
import { reviewMachine } from '../reference/review/playbooks/review/review.playbook/review.fsm.js';
import reviewRegistry from '../reference/review/playbooks/review/review.playbook/review.registry.js';
import { machineSteps } from '../reference/sdlc/code.playbook/test-support/machine-items.js';
import { git, initWorktree } from '../reference/sdlc/code.playbook/test-support/worktree.js';
import { CODER, openDecide, stepOf, TOPIC } from '../reference/sdlc/decide.playbook/decide-harness.js';
import type {
  PlaybookPendingStep,
  PlaybookPorts,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
  PlaybookStepRefusal,
  PlayerResult,
} from './runtime.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from './xstate-runtime.js';

const DEFERRED = { status: 'deferred' } as PlayerResult;
const signal = (): AbortSignal => new AbortController().signal;
const parsed = (runtime: PlaybookRuntime): PlaybookRuntimeSnapshot =>
  JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** One artifact on a real folder, every port call on record. */
function openArtifact(
  playbookId: string,
  create: () => PlaybookRuntime,
  roles: readonly string[],
  callPlayer: PlaybookPorts['callPlayer'],
  callJudge: (prompt: string) => string = () => {
    throw new Error('unexpected callJudge');
  },
) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'external-steps-'));
  initWorktree(folder);
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  /** Every port call, by port. */
  const calls: string[] = [];
  const prompts: string[] = [];
  const judged: string[] = [];
  const records: { step: PlaybookStepRecord; position?: PlaybookRuntimeSnapshot }[] = [];
  const traces: { type: string; callId?: string; payload: Record<string, unknown> }[] = [];
  const unexpected = (port: string) => async (): Promise<never> => {
    calls.push(port);
    throw new Error(`unexpected ${port}`);
  };
  const ports: PlaybookPorts = {
    callPlayer: async (role, prompt, playerSignal, options) => {
      calls.push('callPlayer');
      prompts.push(prompt);
      return callPlayer(role, prompt, playerSignal, options);
    },
    callJudge: async (prompt) => {
      calls.push('callJudge');
      judged.push(prompt);
      return callJudge(prompt);
    },
    callCaptain: unexpected('callCaptain'),
    callPlaybook: unexpected('callPlaybook'),
    recordStep: async (step, position) => {
      calls.push('recordStep');
      records.push({ step, ...(position === undefined ? {} : { position }) });
    },
    emitStatus: async () => {
      calls.push('emitStatus');
    },
    emitTelemetry: async ({ topic, payload }) => {
      calls.push('emitTelemetry');
      if (topic === 'playbook.trace') traces.push(payload as typeof traces[number]);
    },
  };
  const sessionId = randomUUID();
  const session: PlaybookSession = {
    playbookId,
    sessionId,
    rootSessionId: sessionId,
    depth: 0,
    cwd: folder,
    ports,
    roleBindings: Object.fromEntries(roles.map((role) => [
      role,
      { playerId: `dev.${role}`, promptIdentity: `${role[0]!.toUpperCase()}${role.slice(1)}Model` },
    ])),
  };
  return { folder, session, calls, prompts, judged, records, traces, create };
}
type Opened = ReturnType<typeof openArtifact>;

/** The shipped REVIEW. */
const openReview = (
  callPlayer: PlaybookPorts['callPlayer'],
  callJudge?: (prompt: string) => string,
): Opened => openArtifact(
  'review',
  () => reviewRegistry.createRuntime({} as never) as PlaybookRuntime,
  ['coder', 'reviewer'],
  callPlayer,
  callJudge,
);

const disposeLater = (runtime: PlaybookRuntime): PlaybookRuntime => {
  onTestFinished(() => runtime.dispose());
  return runtime;
};

/** Goes on in another process: a new runtime from the snapshot parsed from JSON. */
async function takeUp(h: Opened, from: PlaybookRuntime): Promise<PlaybookRuntime> {
  const saved = parsed(from);
  const calls = [...h.calls];
  const next = disposeLater(h.create());
  await next.restore!(h.session, saved);
  // external-steps-4: taking the run up calls no port and changes nothing.
  expect(h.calls).toEqual(calls);
  expect(parsed(next)).toEqual(saved);
  return next;
}

/** Restores what is refused, and holds the failed restore to calling no port. */
async function expectRestoreRefusal(
  h: Opened,
  session: PlaybookSession,
  saved: PlaybookRuntimeSnapshot,
  message: RegExp,
): Promise<void> {
  const calls = [...h.calls];
  const runtime = h.create();
  await expect(runtime.restore!(session, saved)).rejects.toThrow(message);
  // Nothing the failed start left behind calls one as the runtime ends either.
  await runtime.dispose();
  expect(h.calls).toEqual(calls);
}

/** What a parallel fixture's parsed snapshot holds, open to tampering. */
interface SavedPair {
  machine: { children: Record<string, { snapshot: { input: { stateId: string } } }> };
  pendingSteps: { step: { stateId: string; outcomes: {
    outcome: string; meaning: string; fields: { name: string; from: string }[];
  }[] } }[];
  stepGroups: { members: string[]; held: { stateId: string; result: Record<string, string> }[] }[];
}
/** Has the group hold `result` for Coder in place of his pending step. */
const holding = (result: Record<string, string>) => (saved: SavedPair): void => {
  const [{ step }] = saved.pendingSteps.splice(0, 1) as [SavedPair['pendingSteps'][number]];
  saved.stepGroups[0]!.held.push({ stateId: step.stateId, result });
};

/** The steps a turn ended with, its settlement being `step`. */
function stepsOf(run: PlaybookRunResult): readonly PlaybookPendingStep[] {
  if (run.outcome !== 'step') throw new Error(`settled ${run.outcome}`);
  return run.steps;
}

/** Starts a run on deferring ports and returns it at its first pending step. */
async function startDeferred(h: Opened, text: string) {
  const runtime = disposeLater(h.create());
  await runtime.init(h.session);
  const run = await runtime.handleBossInput({ text, signal: signal() });
  expect(stepsOf(run)).toHaveLength(1);
  return { runtime, run, step: stepsOf(run)[0]! };
}

type Submission = Omit<Parameters<NonNullable<PlaybookRuntime['submitStep']>>[0], 'signal'>;
const submit = (runtime: PlaybookRuntime, input: Submission) =>
  runtime.submitStep!({ ...input, signal: signal() });

/** Submits what is refused, and holds the runtime to having changed nothing. */
async function expectRefusal(
  h: Opened,
  runtime: PlaybookRuntime,
  pending: PlaybookRunResult,
  input: Submission,
  code: PlaybookStepRefusal['code'],
): Promise<PlaybookStepRefusal> {
  const before = JSON.stringify(runtime.exportSnapshot!());
  const calls = [...h.calls];
  const { refusal, ...result } = await submit(runtime, input);
  // external-steps-5: the unchanged machine settles as it did, the refusal
  // beside it carrying the submitted step id.
  expect(result).toEqual(pending);
  expect(refusal).toEqual({
    code,
    detail: expect.stringMatching(/\S/u),
    stepId: input.stepId,
  });
  expect(JSON.stringify(runtime.exportSnapshot!())).toBe(before);
  expect(h.calls).toEqual(calls);
  return refusal!;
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

  /**
   * The parallel fixture with both members pending, or with Coder's result
   * held and Reviewer pending.
   */
  async function startPair(held?: Omit<Submission, 'stepId'>) {
    const h = openPair();
    const runtime = disposeLater(h.create());
    await runtime.init(h.session);
    let steps = stepsOf(await runtime.handleBossInput({ text: 'Do it.', signal: signal() }));
    expect(steps.map(({ stateId }) => stateId)).toEqual(['coderWork', 'reviewerWork']);
    if (held !== undefined) {
      steps = stepsOf(await submit(runtime, { stepId: steps[0]!.stepId, ...held }));
      expect(steps.map(({ stateId }) => stateId)).toEqual(['reviewerWork']);
    }
    return { h, runtime, steps };
  }

  // external-steps-4: what the snapshot says of a step or a held result is
  // what the machine's own invocation declares, so each of these is refused.
  // The rows with a held result change one the group really holds.
  const ASKED = { outcome: 'needsBossReply', reply: 'Which part?' };
  it.each<[string, RegExp, (saved: SavedPair) => void, Omit<Submission, 'stepId'>?]>([
    ['drops an active member with its invocation', /leaves reviewerWork active with no invocation and no pending step/u, (saved) => {
      saved.pendingSteps.pop();
      saved.stepGroups[0]!.members.pop();
      const [id] = Object.entries(saved.machine.children)
        .find(([, child]) => child.snapshot.input.stateId === 'reviewerWork')!;
      delete saved.machine.children[id];
    }],
    ['adds an undeclared outcome to a step', /pending step coderWork does not describe its invocation/u, (saved) => {
      saved.pendingSteps[0]!.step.outcomes.push({ outcome: 'invented', meaning: 'Invented.', fields: [] });
    }],
    ['gives a field to the other owner', /pending step coderWork does not describe its invocation/u, (saved) => {
      const [field] = saved.pendingSteps[0]!.step.outcomes.find(({ outcome }) => outcome === 'needsBossReply')!.fields;
      expect(field!.from).toBe('reply');
      field!.from = 'fields';
    }],
    ['holds an outcome the invocation does not declare', /held result of coderWork is not an outcome its invocation admits/u, holding({ guard: 'invented' })],
    ['holds an outcome without its field', /held result of coderWork is not an outcome its invocation admits/u, holding({ guard: 'needsBossReply' })],
    ['holds an outcome with a field it does not declare', /held result of coderWork is not an outcome its invocation admits/u, holding({ guard: 'finished', extra: 'x' })],
    ['holds a declared outcome its guard refuses', /held result of \w+ is not an outcome its invocation admits/u, (saved) => {
      const [held] = saved.stepGroups[0]!.held;
      expect(held!.result).toEqual({ guard: 'needsBossReply', question: ASKED.reply });
      held!.result.question = NO_QUESTION;
    }, ASKED],
  ])('refuses a snapshot that %s, calling no port (external-steps-13)', async (_what, message, tamper, held) => {
    const { h, runtime: first } = await startPair(held);
    const saved = parsed(first);
    const tampered = structuredClone(saved);
    tamper(tampered as unknown as SavedPair);
    expect(tampered).not.toEqual(saved);
    await expectRestoreRefusal(h, h.session, tampered, message);
    // The snapshot as it was saved is taken up.
    await takeUp(h, first);
  });

  it('refuses a step with a start record where the session records no step (external-steps-13)', async () => {
    const { h, runtime } = await startPair();
    const saved = parsed(runtime);
    for (const { stepRecord } of saved.pendingSteps!) expect(stepRecord).toBeDefined();
    const { recordStep: _recordStep, ...ports } = h.session.ports;
    await expectRestoreRefusal(h, { ...h.session, ports }, saved, /has a start record and the session has no recordStep port/u);
    await takeUp(h, runtime);
  });

  it.each<[string, Omit<Submission, 'stepId'>?]>([
    ['both members pending'],
    ['one member held and one pending', { outcome: 'finished', reply: 'Done.' }],
  ])('restores a snapshot with %s and accepts its submissions (external-steps-13)', async (_what, held) => {
    const { h, runtime: first, steps } = await startPair(held);
    const saved = parsed(first);
    expect(saved.pendingSteps!.map(({ step }) => step)).toEqual(steps);
    expect(saved.stepGroups).toEqual([{
      members: ['coderWork', 'reviewerWork'],
      held: held === undefined ? [] : [{ stateId: 'coderWork', result: { guard: 'finished' } }],
    }]);
    const runtime = await takeUp(h, first);
    let run: PlaybookRunResult | undefined;
    for (const [index, { stepId }] of steps.entries()) {
      run = await submit(runtime, { stepId, outcome: 'finished', reply: 'Done.' });
      expect(run.refusal).toBeUndefined();
      if (index < steps.length - 1) expect(stepsOf(run)).toEqual(steps.slice(index + 1));
    }
    expect(run).toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
    expect(h.judged).toEqual([]);
  });

  it('restores an invocation whose input relays its entry event, and runs on to the end (external-steps-13)', async () => {
    const { h, runtime: first, steps } = await startPair();
    await submit(first, { stepId: steps[0]!.stepId, ...ASKED });
    const asked = await submit(first, { stepId: steps[1]!.stepId, outcome: 'finished', reply: 'Done.' });
    expect(asked).toMatchObject({ outcome: 'quiescent' });
    const answer = 'The first part.';
    const [step] = stepsOf(await first.answerQuestion!({ questionId: 'coderWork', answer, signal: signal() }));
    // The step's outcomes come from the `BOSS_REPLY` that entered its state.
    expect(step!.outcomes.find(({ outcome }) => outcome === 'finished')!.meaning).toBe(finishedAs(answer));
    const runtime = await takeUp(h, first);
    expect(runtime.describe!().pendingSteps).toEqual([step]);
    const run = await submit(runtime, { stepId: step!.stepId, outcome: 'finished', reply: 'Done.' });
    expect(run.refusal).toBeUndefined();
    expect(run).toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
    expect(h.judged).toEqual([]);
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
    h.players.reviewer.push(DEFERRED);
    const two = await h.runtime.answerQuestion!({
      questionId: h.questions()[0]![0]!,
      answer: 'The durable queue.',
      signal: signal(),
    });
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

/** What the worker of each REVIEW step reports, in order, and its outcome. */
const QUESTION = 'Which base should I compare with?';
const ANSWER = 'Compare with `main`.\n\nIt is the "target".';
const WORK: readonly { outcome: string; reply: string; adds?: string }[] = [
  { outcome: 'needsBossReply', reply: QUESTION },
  { outcome: 'hasFindings', reply: 'F1: c.txt is missing.\n  Evidence `x`.' },
  { outcome: 'committed', reply: 'Fixed F1.\nChecks pass.', adds: 'c.txt' },
  { outcome: 'noFindings', reply: 'No findings remain.' },
];

/** Does in the run's folder what `work` reports. */
function carryOut(h: Opened, { adds }: typeof WORK[number]): void {
  if (adds === undefined) return;
  writeFileSync(join(h.folder, adds), 'x\n');
  git(h.folder, 'add', adds);
  git(h.folder, 'commit', '--quiet', '-m', `add ${adds}`);
}

/**
 * What a run leaves behind that does not depend on its ids. The state a
 * transition left is compared without `quiescent`: a machine whose step is
 * pending counts as quiescent (external-steps-2).
 */
const evidence = (h: Opened) => ({
  states: h.traces.filter(({ type }) => type === 'fsm.transition').map(({ payload }) => {
    const { quiescent: _quiescent, ...previousState } =
      (payload.previousState ?? {}) as Record<string, unknown>;
    return { ...payload, previousState };
  }),
  accepted: h.traces.filter(({ type }) => type === 'outcome.accepted').map(({ payload }) => payload),
  records: h.records.map(({ step: { id: _id, exchange, ...step } }) => ({
    ...step,
    ...(exchange === undefined
      ? {}
      : { exchange: { ordinal: exchange.ordinal, allowance: exchange.allowance } }),
  })),
});

describe('external-steps: a deferred step is submitted and the workflow goes on', () => {
  it('runs REVIEW across restored instances to what an in-process run reaches (external-steps-8)', async () => {
    // Equal dates give both folders equal commits, so nothing compared below
    // has to be read past a revision.
    vi.stubEnv('GIT_AUTHOR_DATE', '2027-01-01T00:00:00Z');
    vi.stubEnv('GIT_COMMITTER_DATE', '2027-01-01T00:00:00Z');
    onTestFinished(() => { vi.unstubAllEnvs(); });
    const request = 'Review the change.\nUse: merge.';

    // In one process: the players answer and the judge states each outcome.
    const played = [...WORK];
    const readings = WORK.map(({ outcome }) => outcome);
    const inside = openReview(
      async () => {
        const work = played.shift()!;
        carryOut(inside, work);
        return { status: 'ok', finalText: work.reply };
      },
      (prompt) => JSON.stringify(prompt.includes('Classify the following Boss message')
        ? { type: 'BOSS_REPLY', questionId: 'firstReview' }
        : { guard: readings.shift() }),
    );
    const live = disposeLater(inside.create());
    await live.init(inside.session);
    const insideAsked = await live.handleBossInput({ text: request, signal: signal() });
    const insideEnd = await live.handleBossInput({ text: ANSWER, signal: signal() });
    expect(insideEnd).toMatchObject({ outcome: 'terminal', terminal: { kind: 'success' } });
    expect([played, readings]).toEqual([[], []]);
    const readingsGiven = inside.judged.filter((prompt) => !prompt.includes('Classify the following Boss message'));

    // Outside the host: every call defers, and each boundary is a new process.
    const outside = openReview(async () => DEFERRED);
    const guards = (reviewMachine as unknown as {
      implementations: { guards: Record<'reviewerOutcome' | 'asksBoss', () => boolean> };
    }).implementations.guards;
    const evaluated = [vi.spyOn(guards, 'reviewerOutcome'), vi.spyOn(guards, 'asksBoss')];
    onTestFinished(() => { for (const spy of evaluated) spy.mockRestore(); });
    let { runtime, run } = await startDeferred(outside, request) as { runtime: PlaybookRuntime; run: PlaybookRunResult };
    // external-steps-3: no guard is evaluated to describe a step.
    for (const spy of evaluated) expect(spy).not.toHaveBeenCalled();

    const stepIds: string[] = [];
    let outsideAsked: PlaybookRunResult | undefined;
    for (const [index, work] of WORK.entries()) {
      // external-steps-2 / -3: the one pending step gives its worker what the
      // player and its judge are given in-process.
      const [step, ...others] = stepsOf(run);
      expect(others).toEqual([]);
      stepIds.push(step!.stepId);
      expect(step!.prompt).toBe(inside.prompts[index]);
      expect(step!.outcomes.map(({ outcome, meaning }) => [outcome, meaning])).toEqual(
        [...readingsGiven[index]!.matchAll(/^- `(\w+)` — (.+)$/gmu)].map(([, outcome, meaning]) => [outcome, meaning]),
      );
      const declared = machineSteps(reviewMachine)
        .find(({ stateId }) => stateId === step!.stateId)!
        .input({ callerInput: 'x', evaluatedRevision: 'y' }).result as Record<string, string>;
      expect(Object.fromEntries(step!.outcomes.map(({ outcome, meaning, fields }) => [
        outcome,
        [meaning, ...fields.map(({ name, guidance }) => `\`${name}: ${guidance}\`.`)].join(' Output shall include '),
      ]))).toEqual(declared);

      runtime = await takeUp(outside, runtime);
      expect(runtime.describe!().pendingSteps).toEqual([step]);
      carryOut(outside, work);
      run = await submit(runtime, { stepId: step!.stepId, outcome: work.outcome, reply: work.reply });
      expect(run.refusal).toBeUndefined();

      if (work.outcome === 'needsBossReply') {
        // external-steps-6: an identified answer goes on as the classified
        // reply does, across a restore of the waiting question too.
        outsideAsked = run;
        runtime = await takeUp(outside, runtime);
        const [question, ...more] = runtime.describe!().pendingQuestions;
        expect([question!.question, more]).toEqual([QUESTION, []]);
        run = await runtime.answerQuestion!({
          questionId: question!.questionId,
          answer: ANSWER,
          signal: signal(),
        });
      }
    }

    // external-steps-5: the same settlements, states, saved records and
    // accepted outcomes, with no judge, and the guards alone admitting.
    expect(outsideAsked).toEqual(insideAsked);
    expect(run).toEqual(insideEnd);
    expect(run).toMatchObject({
      outcome: 'terminal',
      output: { verdict: 'clean', evaluatedRevision: git(outside.folder, 'rev-parse', 'HEAD'), reviewerOutput: 'No findings remain.' },
    });
    expect(evidence(outside)).toEqual(evidence(inside));
    expect(evidence(outside).accepted).toHaveLength(WORK.length);
    expect(outside.prompts).toHaveLength(WORK.length);
    expect(outside.calls).not.toContain('callJudge');
    for (const spy of evaluated) expect(spy).toHaveBeenCalled();
    expect(new Set(stepIds).size).toBe(WORK.length);

    // Each step's call starts once and finishes once, `ok` with its reply.
    const started = outside.traces.filter(({ type }) => type === 'player.call.started');
    const finished = outside.traces.filter(({ type }) => type === 'player.call.finished');
    expect(finished.map(({ callId }) => callId)).toEqual(started.map(({ callId }) => callId));
    expect(finished.map(({ payload }) => [payload.status, payload.finalText]))
      .toEqual(WORK.map(({ reply }) => ['ok', reply]));
  });

  it('saves a submitted reply as an exchange that returned it does (external-steps-5)', async () => {
    // recovery-1: the record holds the exact text, the fields its trimmed form.
    const reply = '  No findings remain.\n';
    const inside = openReview(
      async () => ({ status: 'ok', finalText: reply }),
      () => JSON.stringify({ guard: 'noFindings' }),
    );
    const live = disposeLater(inside.create());
    await live.init(inside.session);
    await live.handleBossInput({ text: 'Review the change.', signal: signal() });
    const outside = openReview(async () => DEFERRED);
    const { runtime, step } = await startDeferred(outside, 'Review the change.');
    expect(await submit(runtime, { stepId: step.stepId, outcome: 'noFindings', reply }))
      .toMatchObject({ outcome: 'terminal', output: { reviewerOutput: reply.trim() } });
    const told = (h: Opened) => [
      ...h.records.map(({ step: record }) => record.reply),
      ...h.traces.filter(({ type }) => type === 'player.call.finished').map(({ payload }) => payload.finalText),
    ];
    expect(told(inside)).toContain(reply);
    expect(told(outside)).toEqual(told(inside));
  });

  // external-steps-9: each case fails at its own check and at every later one
  // too, so the first failing check is the one that refuses.
  it.each<[PlaybookStepRefusal['code'], Partial<Submission>]>([
    ['unknown-step', { stepId: randomUUID(), reply: ' ', outcome: 'maybe', fields: { extra: 1 } }],
    ['blank-reply', { reply: ' \n\t', outcome: 'maybe', fields: { extra: 1 } }],
    ['undeclared-outcome', { outcome: 'maybe', fields: { extra: 1 } }],
    // What the reply fills is not stated beside it.
    ['invalid-fields', { fields: { reviewerOutput: 'No findings.' } }],
  ])('refuses a REVIEW submission as %s, changing nothing (external-steps-9)', async (code, wrong) => {
    const h = openReview(async () => DEFERRED);
    const { runtime, run, step } = await startDeferred(h, 'Review the change.');
    const right = { stepId: step.stepId, outcome: 'noFindings', reply: 'No findings.' };
    await expectRefusal(h, runtime, run, { ...right, ...wrong }, code);
    expect(runtime.describe!().pendingSteps).toEqual([step]);

    // The step is as it was: the right submission is accepted, once.
    const end = await submit(runtime, right);
    expect(end).toMatchObject({ outcome: 'terminal', output: { verdict: 'clean', reviewerOutput: 'No findings.' } });
    await expectRefusal(h, runtime, end, right, 'unknown-step');
    expect(h.judged).toEqual([]);
  });

  it('refuses a DEV outcome open only after a Boss reply, and accepts it after one (external-steps-9)', async () => {
    const h = openArtifact(
      'dev',
      () => devRegistry.createRuntime({}) as unknown as PlaybookRuntime,
      ['analyst'],
      async () => DEFERRED,
    );
    const { runtime, run, step } = await startDeferred(h, 'Explain the retry rule.');
    const done = { outcome: 'discussionComplete', reply: 'Nothing should follow.' };
    // external-steps-3: described all the same, and refused when submitted.
    expect(step.outcomes.map(({ outcome }) => outcome)).toContain('discussionComplete');
    await expectRefusal(h, runtime, run, { stepId: step.stepId, ...done }, 'not-admitted');

    expect(await submit(runtime, { stepId: step.stepId, outcome: 'needsBossReply', reply: 'Should work follow?' }))
      .toMatchObject({ outcome: 'quiescent' });
    const [next] = stepsOf(await runtime.answerQuestion!({
      questionId: runtime.describe!().pendingQuestions[0]!.questionId,
      answer: 'No.',
      signal: signal(),
    }));
    expect(next!.outcomes).toEqual(step.outcomes);
    expect(await submit(runtime, { stepId: next!.stepId, ...done }))
      .toMatchObject({ outcome: 'terminal', terminal: { stateId: 'discussionComplete' } });
    expect(h.judged).toEqual([]);
  });

  it('describes an outcome past its limit and refuses it there, the step staying pending (external-steps-9)', async () => {
    const h = openFixture();
    const { runtime, run, step } = await startDeferred(h, 'Do it.');
    const again = { outcome: 'again', reply: 'One more pass.\n', fields: { files: ['a.ts'] } };
    // external-steps-3: who states each field, and its authored guidance.
    expect(step.outcomes[0]).toEqual({
      outcome: 'again',
      meaning: 'The work needs another pass.',
      fields: [
        { name: 'files', from: 'fields', guidance: '<files left>' },
        { name: 'report', from: 'reply', guidance: '<verbatim final text>' },
      ],
    });
    // The fields stated are exactly the ones the reply does not fill.
    for (const fields of [undefined, { files: undefined }, { files: [Number.NaN] }, { files: [], report: 'x' }]) {
      await expectRefusal(h, runtime, run, { stepId: step.stepId, ...again, fields } as unknown as Submission, 'invalid-fields');
    }
    // A value the guard does not take is the machine's refusal.
    await expectRefusal(h, runtime, run, { stepId: step.stepId, ...again, fields: { files: 'a.ts' } }, 'not-admitted');

    const second = await submit(runtime, { stepId: step.stepId, ...again });
    const [next] = stepsOf(second);
    expect(next!.stepId).not.toBe(step.stepId);
    expect(next!.prompt).toContain('Left: ["a.ts"] One more pass.');
    // The limit is reached: still described, no longer admitted.
    expect(next!.outcomes).toEqual(step.outcomes);
    await expectRefusal(h, runtime, second, { stepId: next!.stepId, ...again }, 'not-admitted');
    await expectRefusal(h, runtime, second, { stepId: step.stepId, ...again }, 'unknown-step');
    expect(runtime.describe!().pendingSteps).toEqual([next]);
    expect(await submit(runtime, { stepId: next!.stepId, outcome: 'finished', reply: 'Done.' }))
      .toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
    expect(h.judged).toEqual([]);
  });

  it('refuses fields that are not a plain object of stated values, running none of their code (external-steps-9)', async () => {
    const h = openFixture();
    const { runtime, run, step } = await startDeferred(h, 'Do it.');
    const files = ['a.ts'];
    const read = vi.fn(() => files);
    const malformed: [string, unknown][] = [
      ['again', Object.defineProperty({}, 'files', { enumerable: true, get: read })],
      ['again', { files, [Symbol('extra')]: 1 }],
      ['again', Object.defineProperty({ files }, 'extra', { enumerable: false, value: 1 })],
      ['again', [files]],
      ['again', null],
      // An outcome that needs no field takes none of these for none.
      ['finished', null],
      ['finished', []],
      ['finished', Object.defineProperty({}, 'extra', { enumerable: false, value: 1 })],
      ['finished', { [Symbol('extra')]: 1 }],
    ];
    for (const [outcome, fields] of malformed) {
      await expectRefusal(
        h, runtime, run, { stepId: step.stepId, outcome, reply: 'Done.', fields } as Submission, 'invalid-fields',
      );
    }
    expect(read).not.toHaveBeenCalled();
    expect(await submit(runtime, { stepId: step.stepId, outcome: 'finished', reply: 'Done.' }))
      .toMatchObject({ outcome: 'terminal' });
  });

  it('delivers a field named __proto__ as the value given (external-steps-9)', async () => {
    const h = openFixture();
    const { runtime, run, step } = await startDeferred(h, 'Do it.');
    const kept = { stepId: step.stepId, outcome: 'kept', reply: 'Kept.' };
    // A prototype set by a literal is not the field.
    await expectRefusal(h, runtime, run, { ...kept, fields: { __proto__: { a: 1 } } as never }, 'invalid-fields');
    const end = await submit(runtime, { ...kept, fields: { ['__proto__']: { a: 1 } } });
    expect(end).toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
    const given = '{"guard":"kept","__proto__":{"a":1}}';
    expect(keptOutputs.splice(0)).toEqual([given]);
    expect(h.records.flatMap(({ step: { result } }) => result === undefined ? [] : [JSON.stringify(result)]))
      .toEqual([given]);
  });

  it('restores an accepted null field whose save failed, and retries to the end without repeating work (external-steps-9)', async () => {
    const h = openFixture();
    // The host saves the reply and loses the save of the accepted result.
    const { recordStep } = h.session.ports;
    let down = true;
    h.session.ports.recordStep = async (saved, position) => {
      if (down && saved.result !== undefined) throw new Error('the store is down');
      await recordStep!(saved, position);
    };
    const { runtime, step } = await startDeferred(h, 'Do it.');
    const failed = await submit(runtime, {
      stepId: step.stepId, outcome: 'kept', reply: 'Kept.', fields: { ['__proto__']: null },
    });
    expect(failed).toMatchObject({ outcome: 'failed', error: { message: 'the store is down' } });
    const given = '{"guard":"kept","__proto__":null}';
    expect(JSON.stringify(parsed(runtime).recoveryCheckpoint!.result)).toBe(given);
    expect(keptOutputs).toEqual([]);
    down = false;

    // recovery-1: the accepted result goes on from the saved position.
    const next = await takeUp(h, runtime);
    const before = h.calls.length;
    const [action] = next.describe!().actions!;
    const { run } = await next.apply!({ actionId: action!.id, key: 'Boss retries', signal: signal() });
    expect(run).toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
    expect(keptOutputs.splice(0)).toEqual([given]);
    expect(h.calls.slice(before)).not.toContain('callPlayer');
    expect(h.judged).toEqual([]);
  });

  it('refuses as guard-fault what a guard throws on, and accepts another outcome after it (external-steps-9)', async () => {
    const h = openFixture();
    const { runtime, run, step } = await startDeferred(h, 'Do it.');
    const refusal = await expectRefusal(
      h, runtime, run, { stepId: step.stepId, outcome: 'faulty', reply: 'Broken.' }, 'guard-fault',
    );
    expect(refusal.detail).toContain('the guard throws by design');
    expect(await submit(runtime, { stepId: step.stepId, outcome: 'finished', reply: 'Done.' }))
      .toMatchObject({ outcome: 'terminal' });
  });

  it('rejects when an accepted outcome leaves the state with nothing to go on (external-steps-9)', async () => {
    const h = openFixture();
    const { runtime, step } = await startDeferred(h, 'Do it.');
    await expect(submit(runtime, { stepId: step.stepId, outcome: 'noted', reply: 'Noted.' }))
      .rejects.toThrow(/state work accepted its outcome and stays active with no running invocation and no pending step/u);
    expect(h.judged).toEqual([]);
  });

  // The state left with nothing to go on is named whichever submission
  // releases the group that held its result; the boundary must not wait.
  it.each<[string, readonly ('coder' | 'reviewer')[]]>([
    ['before its sibling finishes', ['coder', 'reviewer']],
    ['after its sibling finishes', ['reviewer', 'coder']],
  ])('rejects naming the stranded member of a parallel group submitted %s (external-steps-9)', async (_when, order) => {
    const h = openPair();
    const runtime = disposeLater(h.create());
    await runtime.init(h.session);
    const steps = stepsOf(await runtime.handleBossInput({ text: 'Do it.', signal: signal() }));
    expect(steps.map(({ stateId }) => stateId)).toEqual(['coderWork', 'reviewerWork']);
    const submission = (role: string): Submission => ({
      stepId: steps.find(({ roleId }) => roleId === role)!.stepId,
      ...(role === 'coder' ? { outcome: 'noted', reply: 'Noted.' } : { outcome: 'finished', reply: 'Done.' }),
    });
    // The group holds the first result, so its sibling alone is pending.
    expect(stepsOf(await submit(runtime, submission(order[0]!))))
      .toEqual(steps.filter(({ roleId }) => roleId === order[1]));
    await expect(submit(runtime, submission(order[1]!))).rejects.toThrow(STRANDED_CODER);
    expect(h.judged).toEqual([]);
  }, 5_000);

  it('rejects naming a stranded region whose sibling is pending in a group of its own (external-steps-9)', async () => {
    const h = openPair();
    const runtime = disposeLater(h.create());
    await runtime.init(h.session);
    let run = await runtime.handleBossInput({ text: 'Do it.', signal: signal() });
    for (const { stepId, roleId } of stepsOf(run)) {
      run = await submit(runtime, { stepId, outcome: 'needsBossReply', reply: `What should ${roleId} do?` });
    }
    expect(run.outcome).toBe('quiescent');
    for (const questionId of ['coderWork', 'reviewerWork']) {
      run = await runtime.answerQuestion!({ questionId, answer: 'The first part.', signal: signal() });
    }
    expect(parsed(runtime).stepGroups!.map(({ members }) => members)).toEqual([['coderWork'], ['reviewerWork']]);
    const [coder] = stepsOf(run);
    await expect(submit(runtime, { stepId: coder!.stepId, outcome: 'noted', reply: 'Noted.' }))
      .rejects.toThrow(STRANDED_CODER);
    expect(h.judged).toEqual([]);
  }, 5_000);

  it('reports aborted and changes nothing for a signal already aborted (external-steps-5)', async () => {
    const h = openReview(async () => DEFERRED);
    const { runtime, step } = await startDeferred(h, 'Review the change.');
    const before = JSON.stringify(runtime.exportSnapshot!());
    const calls = [...h.calls];
    const aborted = AbortSignal.abort(new Error('the host gave up'));
    const right = { stepId: step.stepId, outcome: 'noFindings', reply: 'No findings.' };
    const result = await runtime.submitStep!({ ...right, signal: aborted });
    expect(result).toMatchObject({ outcome: 'aborted', state: { stateId: step.stateId } });
    expect(result.refusal).toBeUndefined();
    expect(JSON.stringify(runtime.exportSnapshot!())).toBe(before);
    expect(h.calls).toEqual(calls);
    expect(await submit(runtime, right)).toMatchObject({ outcome: 'terminal' });
  });

  it('takes no call once disposed, the snapshot saved before continuing the step (external-steps-8)', async () => {
    const h = openReview(async () => DEFERRED);
    const { runtime, step } = await startDeferred(h, 'Review the change.');
    const saved = parsed(runtime);
    await runtime.dispose();
    const calls = [...h.calls];
    const right = { stepId: step.stepId, outcome: 'noFindings', reply: 'No findings.' };
    // external-steps-7: a disposed runtime rejects; it names no refusal.
    await expect(submit(runtime, right)).rejects.toThrow(/^createPlaybookRuntime\.submitStep: /u);
    await expect(runtime.answerQuestion!({ questionId: 'x', answer: 'Yes.', signal: signal() }))
      .rejects.toThrow(/^createPlaybookRuntime\.answerQuestion: /u);
    await expect(runtime.handleBossInput({ text: 'Go on.', signal: signal() }))
      .rejects.toThrow(/^createPlaybookRuntime\.handleBossInput: /u);
    const next = disposeLater(h.create());
    await next.restore!(h.session, saved);
    expect(h.calls).toEqual(calls);
    expect(next.describe!().pendingSteps).toEqual([step]);
    expect(await submit(next, right)).toMatchObject({ outcome: 'terminal', output: { verdict: 'clean' } });
  });

  // The abort lands while the accepted reply is being saved or its finish
  // traced, and that port rejects with the signal's own reason.
  it.each(['recordStep', 'emitTelemetry'] as const)(
    'settles an acceptance aborted inside %s as an exchange that returned its reply does (external-steps-5)',
    async (port) => {
      const reason = new Error('the host gave up');
      const reply = 'No findings.';
      const aborting = (h: Opened) => {
        const controller = new AbortController();
        const ports = h.session.ports;
        const abort = (): never => {
          controller.abort(reason);
          throw reason;
        };
        const session: PlaybookSession = {
          ...h.session,
          ports: {
            ...ports,
            recordStep: async (step, position) => {
              if (port === 'recordStep' && step.reply !== undefined && step.result === undefined) abort();
              await ports.recordStep!(step, position);
            },
            emitTelemetry: async (event) => {
              if (port === 'emitTelemetry' &&
                (event.payload as { type?: string }).type === 'player.call.finished') abort();
              await ports.emitTelemetry(event);
            },
          },
        };
        return { opened: { ...h, session }, signal: controller.signal };
      };

      const inside = aborting(openReview(async () => ({ status: 'ok', finalText: reply })));
      const live = disposeLater(inside.opened.create());
      await live.init(inside.opened.session);
      const insideEnd = await live.handleBossInput({ text: 'Review the change.', signal: inside.signal });

      const outside = aborting(openReview(async () => DEFERRED));
      const { runtime, step } = await startDeferred(outside.opened, 'Review the change.');
      const end = await runtime.submitStep!({
        stepId: step.stepId, outcome: 'noFindings', reply, signal: outside.signal,
      });
      expect(outside.signal.aborted).toBe(true);
      expect(end.outcome).toBe('aborted');
      expect(end).toEqual(insideEnd);
      const settled = (h: Opened) => h.records
        .flatMap(({ step: { kind, result } }) => kind === 'player' && result !== undefined ? [result] : []);
      expect(settled(outside.opened)).toEqual([{ exchange: 'aborted' }]);
      expect(settled(outside.opened)).toEqual(settled(inside.opened));
      expect(outside.opened.judged).toEqual([]);
    },
  );
});

const meta = (stateId: string, description: string, role?: string) => ({
  playbook: { stateId, description, ...(role === undefined ? {} : { role }) },
});
const accepts = (acceptedOutcome: string, target: string) => ({
  type: 'playbook.acceptedOutcome',
  params: { source: 'work', target, acceptedOutcome },
});
const states = (event: unknown, outcome: string): boolean =>
  (event as { output: { guard: string } }).output.guard === outcome;

/** Each `kept` output the machine below received, as JSON. */
const keptOutputs: string[] = [];

/**
 * One working step with an outcome admitted once, one whose guard throws, one
 * that ends the run, one whose transition enters no invocation, and one whose
 * field is named as the prototype accessor is.
 */
const passMachine = createMachine({
  id: 'passes',
  initial: 'ready',
  context: { task: '', passes: 0, left: '', lastError: undefined as unknown },
  states: {
    ready: {
      tags: ['playbook.parked'],
      meta: meta('ready', 'Waiting'),
      on: { START: { target: 'work', actions: assign({ task: ({ event }) => event.text }) } },
    },
    work: {
      tags: ['playbook.busy'],
      meta: meta('work', 'Do the work', 'coder'),
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work',
          role: 'coder',
          sourceItem: 'passes-1',
          prompt: `Do the work: ${context.task} Left: ${context.left}`,
          result: {
            again: 'The work needs another pass. Output shall include `files: <files left>` and `report: <verbatim final text>`.',
            faulty: 'The work is broken.',
            noted: 'The work is noted.',
            finished: 'The work is finished.',
            kept: 'The value is kept. Output shall include `__proto__: <the value>`.',
          },
        }),
        onDone: [
          {
            guard: ({ context, event }) => states(event, 'again') && context.passes < 1 &&
              Array.isArray((event.output as { files: unknown }).files),
            target: 'work',
            reenter: true,
            actions: [accepts('again', 'work'), assign({
              passes: ({ context }) => context.passes + 1,
              left: ({ event }) => {
                const { files, report } = event.output as { files: string[]; report: string };
                return `${JSON.stringify(files)} ${report}`;
              },
            })],
          },
          {
            guard: ({ event }) => {
              if (states(event, 'faulty')) throw new Error('the guard throws by design');
              return false;
            },
            target: 'done',
            actions: [accepts('faulty', 'done')],
          },
          { guard: ({ event }) => states(event, 'noted'), actions: [accepts('noted', 'work')] },
          {
            guard: ({ event }) => states(event, 'finished'),
            target: 'done',
            actions: [accepts('finished', 'done')],
          },
          {
            guard: ({ event }) => states(event, 'kept') && Object.hasOwn(event.output as object, '__proto__'),
            target: 'done',
            actions: [accepts('kept', 'done'), ({ event }) => { keptOutputs.push(JSON.stringify(event.output)); }],
          },
          { target: 'failed' },
        ],
        onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
      },
    },
    failed: {
      tags: ['playbook.parked'],
      meta: meta('failed', 'The work needs recovery'),
      on: { START: 'work' },
    },
    done: { type: 'final', meta: meta('done', 'Finished') },
  },
}, { actions: { 'playbook.acceptedOutcome': () => undefined } });

const createPasses = createXStatePlaybookRuntime(passMachine, {
  label: 'PASSES',
  compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: { work: { role: 'coder', label: 'Do the work' } },
  outcomeAuthority: {
    governedPlayerStates: {
      work: {
        again: { fields: { files: 'semantic', report: 'presentation' } },
        faulty: { fields: {} },
        noted: { fields: {} },
        finished: { fields: {} },
        kept: { fields: { ['__proto__']: 'semantic' } },
      },
    },
  },
});
const openFixture = (): Opened =>
  openArtifact('passes', () => createPasses({}), ['coder'], async () => DEFERRED);

/** The control error of the parallel fixture's stranded Coder region. */
const STRANDED_CODER = /state coderWork accepted its outcome and stays active with no running invocation and no pending step/u;

interface PairContext {
  pendingBossQuestions: Record<string, unknown>;
  bossReplies: Record<string, string>;
  lastError: unknown;
}

/** What the parallel fixture's `finished` means in a region a Boss reply entered. */
const finishedAs = (answer: string): string => `The part is finished as Boss answered: ${answer}`;

/** The one `question` the parallel fixture's guard refuses for `needsBossReply`. */
const NO_QUESTION = 'None.';

/** A region of the compiled parallel shape whose `noted` enters no invocation. */
const pairRegion = (role: string, sibling: string) => {
  const [work, wait, done] = [`${role}Work`, `${role}Wait`, `${role}Done`];
  const accepted = (acceptedOutcome: string, target: string) => ({
    type: 'playbook.acceptedOutcome',
    params: { source: work, target, acceptedOutcome },
  });
  return {
    initial: work,
    states: {
      [work]: {
        tags: ['playbook.busy'],
        meta: meta(work, `${role} works`, role),
        invoke: {
          src: 'player',
          // The Boss answer is relayed from the event that entered the state,
          // which no later reading of the context alone states again.
          input: ({ context, event }: { context: PairContext; event: { type: string; answer?: string } }) => ({
            stateId: work,
            role,
            sourceItem: 'pair-1',
            prompt: 'Do your part.',
            result: {
              noted: 'The part is noted.',
              finished: event.type === 'BOSS_REPLY'
                ? finishedAs(event.answer!)
                : 'The part is finished.',
              needsBossReply: 'The role asked Boss. Output shall include `question: <verbatim question>`.',
            },
            ...(context.bossReplies[work] === undefined
              ? {}
              : { pendingBossQuestion: context.pendingBossQuestions[work], bossReply: context.bossReplies[work] }),
          }),
          onDone: [
            { guard: ({ event }: { event: unknown }) => states(event, 'noted'), actions: [accepted('noted', work)] },
            // The arm that completes the pair names the join's target.
            {
              guard: and([({ event }) => states(event, 'finished'), stateIn(`#${sibling}Done`)]),
              target: done,
              actions: [accepted('finished', 'done')],
            },
            {
              guard: ({ event }: { event: unknown }) => states(event, 'finished'),
              target: done,
              actions: [accepted('finished', done)],
            },
            {
              guard: ({ event }: { event: unknown }) => states(event, 'needsBossReply') &&
                (event as { output: { question: string } }).output.question !== NO_QUESTION,
              target: wait,
              actions: [accepted('needsBossReply', wait), {
                type: 'ask',
                params: ({ event }: { event: unknown }) => ({
                  questionId: work,
                  resumeStateId: work,
                  sourceItem: 'pair-1',
                  asker: { kind: 'role', roleId: role },
                  question: (event as { output: { question: string } }).output.question,
                }),
              }],
            },
          ],
          onError: { target: '#failed', actions: 'fail' },
        },
      },
      [wait]: {
        tags: ['playbook.parked'],
        meta: meta(wait, `${role} waits for Boss`),
        on: {
          BOSS_REPLY: {
            guard: ({ event }: { event: unknown }) => (event as { questionId: string }).questionId === work,
            target: work,
            actions: 'answer',
          },
        },
      },
      [done]: { id: done, type: 'final' as const, meta: meta(done, `${role} finished`) },
    },
  };
};

const createPair = createXStatePlaybookRuntime(createMachine({
  id: 'pair',
  initial: 'ready',
  context: { pendingBossQuestions: {}, bossReplies: {}, lastError: undefined } as PairContext,
  states: {
    ready: { tags: ['playbook.parked'], meta: meta('ready', 'Waiting'), on: { START: 'parts' } },
    parts: {
      type: 'parallel',
      meta: meta('parts', 'Both roles work'),
      states: { coder: pairRegion('coder', 'reviewer'), reviewer: pairRegion('reviewer', 'coder') },
      onDone: 'done',
    },
    failed: { id: 'failed', tags: ['playbook.parked'], meta: meta('failed', 'The work needs recovery') },
    done: { type: 'final', meta: meta('done', 'Finished') },
  },
} as never, {
  actions: {
    'playbook.acceptedOutcome': () => undefined,
    ask: assign(({ context }, question) => {
      const asked = question as unknown as { questionId: string };
      return {
        pendingBossQuestions: {
          ...(context as PairContext).pendingBossQuestions,
          [asked.questionId]: asked,
        },
      };
    }),
    answer: assign(({ context, event }) => {
      const { questionId, answer } = event as unknown as { questionId: string; answer: string };
      return { bossReplies: { ...(context as PairContext).bossReplies, [questionId]: answer } };
    }),
    fail: assign(({ event }) => ({ lastError: (event as unknown as { error: unknown }).error })),
  },
} as never), {
  label: 'PAIR',
  compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'text' },
  resumableStateIds: new Set(['coderWork', 'reviewerWork']),
  roleStates: {
    coderWork: { role: 'coder', label: 'coder works' },
    reviewerWork: { role: 'reviewer', label: 'reviewer works' },
  },
  outcomeAuthority: {
    governedPlayerStates: Object.fromEntries(['coderWork', 'reviewerWork'].map((stateId) => [stateId, {
      noted: { fields: {} },
      finished: { fields: {} },
      needsBossReply: { fields: { question: 'presentation' } },
    }])),
  },
});
const openPair = (): Opened =>
  openArtifact('pair', () => createPair({}), ['coder', 'reviewer'], async () => DEFERRED);
