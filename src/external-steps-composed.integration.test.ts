// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// external-steps-10 and -11: work done outside the host (DR-129) where steps
// run together, where Boss is asked, and where one playbook calls another.
// Each run on deferring ports is held against the same artifact run
// in-process with the same replies read as the same outcomes.

import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { assign, createMachine } from 'xstate';

import codeRegistry from '../reference/code/playbooks/code/code.playbook/code.registry.js';
import decideRegistry from '../reference/decide/playbooks/decide/decide.playbook/decide.registry.js';
import reviewRegistry from '../reference/review/playbooks/review/review.playbook/review.registry.js';
import { git, initWorktree } from '../reference/sdlc/code.playbook/test-support/worktree.js';
import {
  CODER, openDecide, REVIEWER, signal, stepOf, TOPIC, type DecideHarness,
} from '../reference/sdlc/decide.playbook/decide-harness.js';
import type {
  PlaybookCallRequest,
  PlaybookCallResult,
  PlaybookPendingStep,
  PlaybookPorts,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
  PlayerResult,
} from './runtime.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from './xstate-runtime.js';

const DEFERRED = { status: 'deferred' } as PlayerResult;
const PROPOSING = [stepOf('decide-1'), stepOf('decide-2')] as const;
const [CODER_PROPOSAL, REVIEWER_PROPOSAL] = PROPOSING;
const SYNTHESIS = stepOf('decide-3');

// The same content committed at the same time is the same commit, so two runs
// in folders of their own are compared revision for revision.
beforeAll(() => {
  vi.stubEnv('GIT_AUTHOR_DATE', '2026-01-01T00:00:00Z');
  vi.stubEnv('GIT_COMMITTER_DATE', '2026-01-01T00:00:00Z');
});
afterAll(() => {
  vi.unstubAllEnvs();
});

/** The steps a boundary ended with, and nothing refused. */
function pending(run: PlaybookRunResult): readonly PlaybookPendingStep[] {
  if (run.outcome !== 'step') throw new Error(`settled ${run.outcome}`);
  expect(run.refusal).toBeUndefined();
  return run.steps;
}
const statesOf = (steps: readonly PlaybookPendingStep[]) => steps.map(({ stateId }) => stateId);
const stepAt = (steps: readonly PlaybookPendingStep[], stateId: string): PlaybookPendingStep => {
  const found = steps.find((step) => step.stateId === stateId);
  if (found === undefined) throw new Error(`${stateId} is not pending`);
  return found;
};
const submit = (h: DecideHarness, { stepId }: PlaybookPendingStep, outcome: string, reply: string) =>
  h.runtime.submitStep!({ stepId, outcome, reply, signal: signal() });
const answer = (h: DecideHarness, questionId: string, text: string) =>
  h.runtime.answerQuestion!({ questionId, answer: text, signal: signal() });
const exchange = (question: string, reply: string) => `? ⟶\n${question}\n\nBoss ⟶\n${reply}`;

/** What a run has come to, apart from the identities each run mints. */
const position = (h: DecideHarness) => {
  const { machine, bossExchanges } = h.snapshot();
  const { value, context } = machine as unknown as { value: unknown; context: unknown };
  return { value, context, bossExchanges };
};

/** Keeps every step record, whichever runtime instance saves it. */
function recorded(h: DecideHarness): PlaybookStepRecord[] {
  const records: PlaybookStepRecord[] = [];
  h.onStep = (step) => {
    if (step.kind === 'player') records.push(JSON.parse(JSON.stringify(step)) as PlaybookStepRecord);
  };
  return records;
}

/**
 * Each call of a state's player: how the traces that name its start finished
 * it, and the reply and result saved under its start record, in order.
 */
function paired(h: DecideHarness, records: readonly PlaybookStepRecord[], stateId: string) {
  const starts = records.filter((record) => record.stateId === stateId &&
    record.reply === undefined && record.result === undefined);
  const started = h.traces('player.call.started')
    .filter(({ payload }) => (payload as { stateId?: string }).stateId === stateId);
  expect(starts).toHaveLength(started.length);
  return started.map(({ callId }, index) => ({
    finished: h.traces('player.call.finished')
      .filter((trace) => trace.callId === callId)
      .map(({ payload }) => (payload as { status?: string }).status),
    saved: records
      .filter((record) => record.id === starts[index]!.id && record !== starts[index])
      .map(({ reply, result }) => [reply, result]),
  }));
}
/** One accepted call: its reply saved, then its result, then its one finish. */
const accepted = (reply: string, result: unknown) => ({
  finished: ['ok'], saved: [[reply, undefined], [reply, result]],
});
const PENDING = { finished: [], saved: [] };
/** A step dropped by disposal: its finish alone, no exchange settled. */
const DROPPED = { finished: ['aborted'], saved: [] };

/**
 * Takes the run up in a new runtime as another process would: this one is
 * gone with its work saved, and so disposes of nothing until the test ends.
 */
async function takeUp(h: DecideHarness): Promise<void> {
  const saved = h.snapshot();
  const gone = h.runtime;
  onTestFinished(() => gone.dispose());
  const calls = [h.calls.length, h.judgePrompts.length, h.telemetry.length];
  h.runtime = decideRegistry.createRuntime({}) as PlaybookRuntime;
  await h.runtime.restore!(h.session, saved);
  expect([h.calls.length, h.judgePrompts.length, h.telemetry.length]).toEqual(calls);
  expect(h.snapshot()).toEqual(saved);
}

/** DECIDE with both proposals deferred. */
async function openDeferred() {
  const h = await openDecide();
  const records = recorded(h);
  h.players.coder.push(DEFERRED);
  h.players.reviewer.push(DEFERRED);
  const steps = pending(await h.say(TOPIC));
  expect(statesOf(steps)).toEqual(PROPOSING);
  return { h, records, steps };
}

/** DECIDE whose own players gave both proposals, its synthesis deferred. */
async function openInProcess() {
  const h = await openDecide();
  h.propose();
  h.players.coder.push(DEFERRED);
  return { h, steps: pending(await h.say(TOPIC)) };
}

describe('external-steps-10: DECIDE on deferring ports, across restores', () => {
  it.each([
    ['the order they started in', [CODER_PROPOSAL, REVIEWER_PROPOSAL]],
    ['the reverse order', [REVIEWER_PROPOSAL, CODER_PROPOSAL]],
  ] as const)('joins both submissions of one group, submitted in %s', async (_order, [first, second]) => {
    const inProcess = await openInProcess();
    const { h, records, steps } = await openDeferred();
    const replyOf = { [CODER_PROPOSAL]: CODER, [REVIEWER_PROPOSAL]: REVIEWER } as Record<string, string>;
    const resultOf = {
      [CODER_PROPOSAL]: { guard: 'proposed', coderProposal: CODER },
      [REVIEWER_PROPOSAL]: { guard: 'proposed', reviewerProposal: REVIEWER },
    } as Record<string, Record<string, string>>;
    await takeUp(h);

    // external-steps-2 / -5: the first accepted result is held, and the
    // machine stays in the group with the other step alone pending.
    // The reply is saved as given; the output's field takes it trimmed.
    const given = `\n${replyOf[first]}\n`;
    const one = await submit(h, stepAt(steps, first), 'proposed', given);
    expect(pending(one)).toEqual([stepAt(steps, second)]);
    expect(one.state.activeStateIds).toEqual(expect.arrayContaining([...PROPOSING]));
    expect(h.traces('outcome.accepted')).toEqual([]);
    expect(paired(h, records, first)).toEqual([accepted(given, resultOf[first])]);
    expect(paired(h, records, second)).toEqual([PENDING]);

    // external-steps-4: the snapshot between the two holds that result, and a
    // new runtime takes it up calling no port and saving nothing.
    const between = h.snapshot();
    expect(between.stepGroups).toEqual([{
      members: [...PROPOSING],
      held: [{ stateId: first, result: resultOf[first] }],
    }]);
    const before = records.length;
    await takeUp(h);
    expect(records).toHaveLength(before);
    expect(h.runtime.describe!().pendingSteps).toEqual([stepAt(steps, second)]);

    // The second submission releases both, in the order accepted, and the run
    // goes on exactly as where DECIDE's own players answered.
    h.players.coder.push(DEFERRED);
    const two = await submit(h, stepAt(steps, second), 'proposed', replyOf[second]!);
    expect(statesOf(pending(two))).toEqual([SYNTHESIS]);
    expect(two.state.stateId).toBe(inProcess.h.runtime.describe!().state.stateId);
    expect(position(h)).toEqual(position(inProcess.h));
    expect(pending(two).map(({ stepId: _id, ...described }) => described))
      .toEqual(inProcess.steps.map(({ stepId: _id, ...described }) => described));
    expect(h.traces('outcome.accepted').map(({ payload }) => (payload as { source?: string }).source))
      .toEqual([first, second]);
    expect(h.snapshot().stepGroups).toBeUndefined();

    // Every start pairs with its own reply, result and one finish.
    for (const stateId of PROPOSING) {
      expect(paired(h, records, stateId)).toEqual([
        accepted(stateId === first ? given : replyOf[stateId]!, resultOf[stateId]),
      ]);
    }
    expect(h.judgePrompts).toEqual([]);
    h.spent();
  });

  it.each([
    ['coder', CODER_PROPOSAL, REVIEWER_PROPOSAL],
    ['reviewer', REVIEWER_PROPOSAL, CODER_PROPOSAL],
  ] as const)('joins a submission with the result of the %s the host called itself', async (role, own, outside) => {
    const inProcess = await openInProcess();
    const h = await openDecide();
    const records = recorded(h);
    h.players[role].push(role === 'coder' ? CODER : REVIEWER);
    h.judge(role === 'coder' ? 'decide-1' : 'decide-2', 'proposed');
    h.players[role === 'coder' ? 'reviewer' : 'coder'].push(DEFERRED);
    const steps = pending(await h.say(TOPIC));
    expect(statesOf(steps)).toEqual([outside]);
    expect(h.snapshot().stepGroups).toEqual([{
      members: [...PROPOSING],
      held: [{ stateId: own, result: expect.objectContaining({ guard: 'proposed' }) }],
    }]);
    await takeUp(h);

    h.players.coder.push(DEFERRED);
    const next = await submit(h, steps[0]!, 'proposed', role === 'coder' ? REVIEWER : CODER);
    expect(statesOf(pending(next))).toEqual([SYNTHESIS]);
    expect(position(h)).toEqual(position(inProcess.h));
    for (const stateId of PROPOSING) {
      expect(paired(h, records, stateId)).toEqual([
        accepted(stateId === CODER_PROPOSAL ? CODER : REVIEWER, expect.objectContaining({ guard: 'proposed' })),
      ]);
    }
    // The one judge call is the one for the host's own player.
    expect(h.judgePrompts).toHaveLength(1);
    h.spent();
  });

  it('restores two regions that resumed one after the other as two groups of one', async () => {
    const C = ['Which store?', 'The file store.'] as const;
    const R = ['Which queue?', 'The durable queue.'] as const;
    // In-process: the same questions, and the same answers read by the judge.
    const inProcess = await openDecide();
    inProcess.players.coder.push(C[0]);
    inProcess.players.reviewer.push(R[0]);
    inProcess.judge('decide-1', 'needsBossReply');
    inProcess.judge('decide-2', 'needsBossReply');
    await inProcess.say(TOPIC);
    inProcess.classify({ type: 'BOSS_REPLY', questionId: CODER_PROPOSAL });
    inProcess.players.coder.push(CODER);
    inProcess.judge('decide-1', 'proposed');
    await inProcess.say(C[1]);
    inProcess.classify({ type: 'BOSS_REPLY', questionId: REVIEWER_PROPOSAL });
    inProcess.players.reviewer.push(REVIEWER);
    inProcess.judge('decide-2', 'proposed');
    inProcess.players.coder.push(DEFERRED);
    const expected = pending(await inProcess.say(R[1]));

    const { h, records, steps } = await openDeferred();
    pending(await submit(h, stepAt(steps, CODER_PROPOSAL), 'needsBossReply', C[0]));
    // A held question is not yet asked: its group waits for the other member.
    expect(h.questions()).toEqual([]);
    expect(await submit(h, stepAt(steps, REVIEWER_PROPOSAL), 'needsBossReply', R[0]))
      .toMatchObject({ outcome: 'quiescent' });
    expect(h.questions()).toEqual([
      [CODER_PROPOSAL, C[0], 'coder'], [REVIEWER_PROPOSAL, R[0], 'reviewer'],
    ]);
    await takeUp(h);

    // external-steps-6: each answer resumes its own region alone, and the
    // step pending meanwhile stays as it was.
    h.players.coder.push(DEFERRED);
    const one = pending(await answer(h, CODER_PROPOSAL, C[1]));
    expect(statesOf(one)).toEqual([CODER_PROPOSAL]);
    expect(one[0]!.prompt).toContain(exchange(...C));
    expect(h.questions()).toEqual([[REVIEWER_PROPOSAL, R[0], 'reviewer']]);
    const waiting = h.snapshot();
    expect(await answer(h, CODER_PROPOSAL, 'Again.')).toMatchObject({
      outcome: 'step', steps: one, refusal: { code: 'unknown-question', detail: expect.any(String) },
    });
    expect(h.snapshot()).toEqual(waiting);
    await takeUp(h);
    h.players.reviewer.push(DEFERRED);
    const two = pending(await answer(h, REVIEWER_PROPOSAL, R[1]));
    expect(statesOf(two)).toEqual([...PROPOSING]);
    expect(two[0]).toEqual(one[0]);
    expect(h.questions()).toEqual([]);
    const groups = [{ members: [CODER_PROPOSAL], held: [] }, { members: [REVIEWER_PROPOSAL], held: [] }];
    expect(h.snapshot().stepGroups).toEqual(groups);
    await takeUp(h);
    expect(h.snapshot().stepGroups).toEqual(groups);

    // external-steps-4: a restored group of one releases its result at once,
    // whatever else is pending.
    const before = h.traces('outcome.accepted').length;
    expect(pending(await submit(h, two[0]!, 'proposed', CODER))).toEqual([two[1]]);
    expect(h.traces('outcome.accepted').slice(before))
      .toEqual([expect.objectContaining({ payload: expect.objectContaining({ source: CODER_PROPOSAL }) })]);
    expect(h.snapshot().stepGroups).toEqual([groups[1]]);
    await takeUp(h);
    h.players.coder.push(DEFERRED);
    const next = pending(await submit(h, two[1]!, 'proposed', REVIEWER));
    expect(statesOf(next)).toEqual([SYNTHESIS]);
    expect(next[0]!.prompt).toBe(expected[0]!.prompt);
    expect(position(h)).toEqual(position(inProcess));
    for (const [stateId, asked, proposed] of [
      [CODER_PROPOSAL, C[0], CODER], [REVIEWER_PROPOSAL, R[0], REVIEWER],
    ] as const) {
      expect(paired(h, records, stateId)).toEqual([
        accepted(asked, { guard: 'needsBossReply', question: asked }),
        accepted(proposed, expect.objectContaining({ guard: 'proposed' })),
      ]);
    }
    expect(h.judgePrompts).toEqual([]);
    h.spent();
    inProcess.spent();
  });

  it('answers the question a submission asked without a judge, and refuses what answers none', async () => {
    const { h, steps } = await openInProcess();
    const judged = h.judgePrompts.length;
    const asking = steps[0]!.outcomes.find(({ outcome }) => outcome === 'needsBossReply')!;
    expect(asking.fields.map(({ name, from }) => [name, from])).toEqual([['question', 'reply']]);
    const asked = await submit(h, steps[0]!, asking.outcome, 'One DR or two?\nI lean to one.');
    expect(asked.outcome).toBe('quiescent');
    expect(h.questions()).toEqual([[SYNTHESIS, 'One DR or two?\nI lean to one.', 'coder']]);
    await takeUp(h);

    // external-steps-6: nothing answers the question, so it stays as it was.
    const standing = h.snapshot();
    const before = [h.calls.length, h.telemetry.length, h.statuses.length];
    for (const [questionId, text, code] of [
      [SYNTHESIS, ' \n\t', 'blank-answer'],
      [CODER_PROPOSAL, 'One.', 'unknown-question'],
      ['nothing', 'One.', 'unknown-question'],
    ] as const) {
      const refused = await answer(h, questionId, text);
      expect(refused).toEqual({ ...asked, refusal: { code, detail: expect.any(String) } });
      expect(h.snapshot()).toEqual(standing);
    }
    const aborted = new AbortController();
    aborted.abort(new Error('stopped'));
    expect(await h.runtime.answerQuestion!({ questionId: SYNTHESIS, answer: 'One.', signal: aborted.signal }))
      .toMatchObject({ outcome: 'aborted' });
    expect(h.snapshot()).toEqual(standing);
    expect(standing.bossExchanges).toBeUndefined();
    expect([h.calls.length, h.telemetry.length, h.statuses.length]).toEqual(before);

    // The answer reaches the machine, the exchange and the prompt verbatim.
    const words = '  One DR: $HOME `x`.\n\nKeep it short.';
    h.players.coder.push(DEFERRED);
    const [next, ...others] = pending(await answer(h, SYNTHESIS, words));
    expect(others).toEqual([]);
    expect(next!.stateId).toBe(SYNTHESIS);
    expect(next!.stepId).not.toBe(steps[0]!.stepId);
    expect(next!.prompt).toContain(exchange('One DR or two?\nI lean to one.', words));
    expect(h.snapshot().bossExchanges).toEqual([{ question: 'One DR or two?\nI lean to one.', reply: words }]);
    expect(h.questions()).toEqual([]);
    expect(h.judgePrompts).toHaveLength(judged);
    h.spent();
  });

  it('refuses an answer the workflow does not admit, its question standing', async () => {
    const f = await openGuarded();
    const [step] = pending(await f.runtime.handleBossInput({ text: 'Ship it.', signal: signal() }));
    const asked = await f.runtime.submitStep!({
      stepId: step!.stepId, outcome: 'needsBossReply', reply: 'Ship which version?', signal: signal(),
    });
    expect(asked).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
    const standing = f.runtime.exportSnapshot!();
    expect(await f.runtime.answerQuestion!({ questionId: 'work', answer: 'Any.', signal: signal() }))
      .toEqual({ ...asked, refusal: { code: 'not-admitted', detail: expect.any(String) } });
    expect(f.runtime.exportSnapshot!()).toEqual(standing);
    expect(standing!.bossExchanges).toBeUndefined();
    expect(f.runtime.describe!().pendingQuestions.map(({ question }) => question)).toEqual(['Ship which version?']);
    const [next] = pending(await f.runtime.answerQuestion!({
      questionId: 'work', answer: 'Version 2.', signal: signal(),
    }));
    expect(next!.prompt).toContain(exchange('Ship which version?', 'Version 2.'));
  });

  it('refuses Boss text while steps are pending and drops them on disposal', async () => {
    const { h, records, steps } = await openDeferred();
    await submit(h, steps[0]!, 'proposed', CODER);
    await takeUp(h);
    const standing = h.snapshot();
    const before = [h.calls.length, h.telemetry.length, h.statuses.length, records.length];
    // external-steps-12: nothing is classified or traced, whatever the words say.
    for (const text of ['Start over.', `Answer: ${SYNTHESIS}`]) {
      expect(await h.say(text)).toMatchObject({
        outcome: 'step', steps: [steps[1]], refusal: { code: 'steps-pending', detail: expect.any(String) },
      });
      expect(h.snapshot()).toEqual(standing);
    }
    expect(h.judgePrompts).toEqual([]);
    expect([h.calls.length, h.telemetry.length, h.statuses.length, records.length]).toEqual(before);

    await h.runtime.dispose();
    expect(paired(h, records, CODER_PROPOSAL)[0]!.finished).toEqual(['ok']);
    expect(paired(h, records, REVIEWER_PROPOSAL)).toEqual([DROPPED]);
    expect(records).toHaveLength(before[3]!);
  });

  it('settles Boss text aborted on a signal already aborted, its steps still pending', async () => {
    const { h, steps } = await openDeferred();
    await takeUp(h);
    const before = [h.calls.length, h.statuses.length, h.traces().length] as const;
    const result = await h.say('Start over.', AbortSignal.abort(new Error('the host gave up')));
    // external-steps-12: the turn is on record as any other, and it drops
    // and refuses nothing.
    expect(result).toMatchObject({ outcome: 'aborted', error: { message: 'the host gave up' } });
    expect(result.refusal).toBeUndefined();
    const traced = h.traces().slice(before[2]);
    expect(traced.map(({ type }) => type)).toEqual(['boss.input.received', 'boss.input.settled']);
    expect(traced[0]!.payload).toMatchObject({ text: 'Start over.' });
    expect(traced[1]!.payload).toMatchObject({ outcome: 'aborted' });
    expect([h.calls.length, h.statuses.length]).toEqual(before.slice(0, 2));
    expect(h.runtime.describe!().pendingSteps).toEqual(steps);

    expect(pending(await submit(h, steps[0]!, 'proposed', CODER))).toEqual([steps[1]]);
    h.players.coder.push(DEFERRED);
    expect(statesOf(pending(await submit(h, steps[1]!, 'proposed', REVIEWER)))).toEqual([SYNTHESIS]);
    expect(h.judgePrompts).toEqual([]);
    h.spent();
  });

  it('finishes each of two pending steps aborted on disposal', async () => {
    const { h, records } = await openDeferred();
    await h.runtime.dispose();
    for (const stateId of PROPOSING) {
      expect(paired(h, records, stateId)).toEqual([DROPPED]);
    }
  });

  it('drops a step when its sibling fails, and refuses its late submission', async () => {
    const { h, records, steps } = await openDeferred();
    await submit(h, steps[0]!, 'needsBossReply', 'Which store?');
    await submit(h, steps[1]!, 'needsBossReply', 'Which queue?');
    h.players.coder.push(DEFERRED);
    const [waiting] = pending(await answer(h, CODER_PROPOSAL, 'The file store.'));
    await takeUp(h);
    h.players.reviewer.push({ status: 'error', error: 'reviewer is down' });
    const failed = await answer(h, REVIEWER_PROPOSAL, 'The durable queue.');
    expect(failed).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    // external-steps-7: the machine left the step's state, so its trace
    // finishes `aborted` and its exchange is saved as aborted.
    expect(h.traces('player.call.finished').map(({ payload }) => (payload as { status?: string }).status))
      .toEqual(['ok', 'ok', 'error', 'aborted']);
    expect(paired(h, records, CODER_PROPOSAL)[1]).toEqual({
      finished: ['aborted'], saved: [[undefined, { exchange: 'aborted' }]],
    });
    const parked = h.snapshot();
    expect(parked.pendingSteps).toBeUndefined();
    expect(parked.stepGroups).toBeUndefined();
    expect(await submit(h, waiting!, 'proposed', CODER)).toMatchObject({
      outcome: 'failed', refusal: { code: 'unknown-step', detail: expect.any(String) },
    });
    expect(h.snapshot()).toEqual(parked);
    h.spent();
  });

  it.each([
    ['the runtime that deferred it', false],
    ['a runtime restored with it', true],
  ] as const)('resolves only once the aborted exchange of a dropped step is saved, on %s', async (_on, restored) => {
    const { h, records, steps } = await openDeferred();
    await submit(h, steps[0]!, 'needsBossReply', 'Which store?');
    await submit(h, steps[1]!, 'needsBossReply', 'Which queue?');
    h.players.coder.push(DEFERRED);
    pending(await answer(h, CODER_PROPOSAL, 'The file store.'));
    if (restored) await takeUp(h);

    // The host is slow to save the dropped step's record.
    const save = h.onStep!;
    let begin!: () => void;
    let release!: () => void;
    const begun = new Promise<void>((resolve) => { begin = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    onTestFinished(() => release());
    h.onStep = async (step, at) => {
      if (step.stateId === CODER_PROPOSAL && (step.result as { exchange?: string } | undefined)?.exchange === 'aborted') {
        begin();
        await held;
      }
      await save(step, at);
    };
    h.players.reviewer.push({ status: 'error', error: 'reviewer is down' });
    let resolved = false;
    const boundary = answer(h, REVIEWER_PROPOSAL, 'The durable queue.')
      .finally(() => { resolved = true; });
    await begun;
    // external-steps-7: the machine has left the step's state, and the
    // boundary that took it there waits for the save: it has not resolved
    // once everything already settled has run.
    await new Promise((resolve) => { setImmediate(resolve); });
    expect(h.traces('fsm.transition').at(-1)!.payload).toMatchObject({ state: { stateId: 'failed' } });
    expect(resolved).toBe(false);
    expect(paired(h, records, CODER_PROPOSAL)[1]!.saved).toEqual([]);

    release();
    expect(await boundary).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(paired(h, records, CODER_PROPOSAL)[1]).toEqual({
      finished: ['aborted'], saved: [[undefined, { exchange: 'aborted' }]],
    });
    h.spent();
  });
});

/** One deferred step that may ask Boss, and a reply guard that takes only a version. */
async function openGuarded() {
  interface Asked {
    questionId: string; resumeStateId: string; sourceItem: string;
    asker: { kind: 'role'; roleId: string }; question: string;
  }
  const meta = (stateId: string, role?: string) => ({
    playbook: { stateId, description: `${stateId} state`, ...(role === undefined ? {} : { role }) },
  });
  const outcome = (target: string, acceptedOutcome: string) => ({
    type: 'playbook.acceptedOutcome', params: { source: 'work', target, acceptedOutcome },
  });
  const guardOf = (event: unknown) => (event as { output: { guard: string } }).output.guard;
  const machine = createMachine({
    id: 'guarded-reply',
    initial: 'ready',
    context: {
      pendingBossQuestion: undefined as Asked | undefined,
      bossReply: undefined as string | undefined,
      lastError: undefined as unknown,
    },
    states: {
      ready: { tags: ['playbook.parked'], meta: meta('ready'), on: { START: 'work' } },
      work: {
        tags: ['playbook.busy'],
        meta: meta('work', 'worker'),
        invoke: {
          src: 'player',
          input: ({ context: { pendingBossQuestion, bossReply } }) => ({
            stateId: 'work', role: 'worker', sourceItem: 'FIXTURE-1', prompt: 'Ship the version.',
            result: {
              shipped: 'The version is shipped.',
              needsBossReply: 'The worker asked Boss. Output shall include `question: <verbatim question>`.',
            },
            ...(pendingBossQuestion === undefined || bossReply === undefined ? {} : { pendingBossQuestion, bossReply }),
          }),
          onDone: [
            {
              guard: ({ event }) => guardOf(event) === 'needsBossReply',
              target: 'awaitBossReply',
              actions: [outcome('awaitBossReply', 'needsBossReply'), assign({
                pendingBossQuestion: ({ event }): Asked => ({
                  questionId: 'work', resumeStateId: 'work', sourceItem: 'FIXTURE-1',
                  asker: { kind: 'role', roleId: 'worker' },
                  question: (event as unknown as { output: { question: string } }).output.question,
                }),
              })],
            },
            { guard: ({ event }) => guardOf(event) === 'shipped', target: 'done', actions: outcome('done', 'shipped') },
          ],
          onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
        },
      },
      awaitBossReply: {
        tags: ['playbook.parked'],
        meta: meta('awaitBossReply'),
        on: {
          BOSS_REPLY: {
            guard: ({ event }) => (event as unknown as { answer: string }).answer.startsWith('Version '),
            target: 'work',
            actions: assign({ bossReply: ({ event }) => (event as unknown as { answer: string }).answer }),
          },
        },
      },
      failed: { tags: ['playbook.parked'], meta: meta('failed') },
      done: { type: 'final', meta: meta('done') },
    },
  }, { actions: { 'playbook.acceptedOutcome': () => undefined } });
  const unexpected = async (): Promise<never> => { throw new Error('unexpected port call'); };
  const sessionId = randomUUID();
  const runtime = createXStatePlaybookRuntime(machine, {
    label: 'guarded-reply',
    compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'text' },
    resumableStateIds: new Set(['work']),
    roleStates: { work: { role: 'worker', label: 'work state' } },
    outcomeAuthority: {
      governedPlayerStates: {
        work: { shipped: { fields: {} }, needsBossReply: { fields: { question: 'presentation' } } },
      },
    },
  })({});
  onTestFinished(() => runtime.dispose());
  await runtime.init({
    playbookId: 'guarded-reply', sessionId, rootSessionId: sessionId, depth: 0,
    ports: {
      callPlayer: async () => DEFERRED,
      callJudge: unexpected, callCaptain: unexpected, callPlaybook: unexpected,
      emitStatus: async () => {}, emitTelemetry: async () => {},
    },
  });
  return { runtime };
}

/** One step's work, whoever does it: the reply it gives and how it is read. */
interface Work {
  readonly role: 'coder' | 'reviewer';
  readonly outcome: string;
  readonly reply: string;
  /** A file the work commits before it replies. */
  readonly commits?: string;
}

/**
 * The shipped CODE and the shipped REVIEW as its child, in a real folder with
 * their commands for real. In-process the host's player does the work and its
 * judge reads the outcome; on deferring ports neither is there.
 */
async function openCode(work: readonly Work[], deferring: boolean) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'external-code-'));
  initWorktree(folder);
  const todo = [...work];
  const requests: PlaybookCallRequest[] = [];
  const childRuns: PlaybookRunResult[] = [];
  const prompts: string[] = [];
  let judged = 0;
  let reading: string | undefined;
  let child: { runtime: PlaybookRuntime; session: PlaybookSession } | undefined;
  /** Does the next work for `role` and returns it. */
  const perform = (role: string): Work => {
    const next = todo.shift();
    if (next?.role !== role) throw new Error(`unexpected work of ${role}`);
    if (next.commits !== undefined) {
      writeFileSync(join(folder, next.commits), `${next.commits}\n`);
      git(folder, 'add', '--', next.commits);
      git(folder, 'commit', '--quiet', '-m', `Add ${next.commits}`);
    }
    return next;
  };
  const ports: PlaybookPorts = {
    callPlayer: async (role, prompt) => {
      prompts.push(prompt);
      if (deferring) return DEFERRED;
      const { reply, outcome } = perform(role);
      reading = outcome;
      return { status: 'ok', finalText: reply };
    },
    callJudge: async () => {
      judged += 1;
      if (reading === undefined) throw new Error('unexpected callJudge');
      const guard = reading;
      reading = undefined;
      return JSON.stringify({ guard });
    },
    callCaptain: async () => { throw new Error('unexpected callCaptain'); },
    callPlaybook: async (request, callSignal) => {
      requests.push(request);
      const session: PlaybookSession = {
        ...parentSession, playbookId: request.playbookId, sessionId: randomUUID(),
        depth: 1, parentSessionId: parentSession.sessionId, parentCallId: request.callId,
        roleBindings: {
          coder: { playerId: 'dev.coder', promptIdentity: 'CoderModel' },
          reviewer: { playerId: 'dev.reviewer', promptIdentity: 'ReviewerModel' },
        },
        ports: { ...ports, callPlaybook: async () => { throw new Error('REVIEW calls no playbook'); } },
      };
      const runtime = reviewRegistry.createRuntime({} as never) as PlaybookRuntime;
      child = { runtime, session };
      await runtime.init(session);
      const run = await runtime.handleBossInput({ text: request.text, signal: callSignal });
      childRuns.push(run);
      // A child that waits for outside work has not returned: its `step`
      // settlement suspends the caller's call.
      if (run.outcome === 'step') return { state: 'suspended', childSessionId: session.sessionId };
      return { state: 'settled', result: await returned(run) };
    },
    emitStatus: async () => {},
    emitTelemetry: async () => {},
  };
  const sessionId = randomUUID();
  const parentSession: PlaybookSession = {
    playbookId: 'code', sessionId, rootSessionId: sessionId, depth: 0, cwd: folder, ports,
    roleBindings: { coder: { playerId: 'dev.coder', promptIdentity: 'CoderModel' } },
  };
  /** The ended child's result, its runtime released. */
  async function returned(run: PlaybookRunResult): Promise<PlaybookCallResult> {
    if (run.outcome !== 'terminal') throw new Error(`REVIEW settled ${run.outcome}`);
    const { runtime, session } = child!;
    await runtime.dispose();
    child = undefined;
    return {
      status: 'ok', playbookId: session.playbookId, childSessionId: session.sessionId,
      output: run.output, terminal: run.terminal,
    };
  }
  const parent = codeRegistry.createRuntime({} as never) as PlaybookRuntime;
  onTestFinished(async () => {
    await parent.dispose();
    await child?.runtime.dispose();
    rmSync(folder, { recursive: true, force: true });
  });
  await parent.init(parentSession);
  return {
    parent, prompts, requests, childRuns, returned, todo,
    judged: () => judged,
    child: () => child,
    say: (text: string) => parent.handleBossInput({ text, signal: signal() }),
    /** Goes on with the child in a new runtime, as another process would. */
    async reopenChild(): Promise<void> {
      const { runtime, session } = child!;
      const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
      await runtime.dispose();
      child = { runtime: reviewRegistry.createRuntime({} as never) as PlaybookRuntime, session };
      await child.runtime.restore!(session, saved);
    },
    /** Does the one pending step's work outside and submits it. */
    submitTo(runtime: PlaybookRuntime, step: PlaybookPendingStep): Promise<PlaybookRunResult> {
      const { outcome, reply } = perform(step.roleId);
      return runtime.submitStep!({ stepId: step.stepId, outcome, reply, signal: signal() });
    },
  };
}

describe('external-steps-11: CODE calls REVIEW on deferring ports', () => {
  const coded: Work = {
    role: 'coder', outcome: 'directImplementation', reply: 'Added c.txt.', commits: 'c.txt',
  };
  const fixed: readonly Work[] = [
    { role: 'reviewer', outcome: 'hasFindings', reply: 'F1: c.txt has no test.' },
    { role: 'coder', outcome: 'committed', reply: 'Fixed F1.', commits: 'c.test.txt' },
  ];
  const rebutted: readonly Work[] = [
    { role: 'reviewer', outcome: 'hasFindings', reply: 'F2: the test has no name.' },
    { role: 'coder', outcome: 'rejectedAll', reply: 'F2 stands as it is.' },
  ];
  it.each([
    ['done', [coded, ...fixed, { role: 'reviewer', outcome: 'noFindings', reply: 'No findings remain.' }]],
    ['passedWithFindings', [coded, ...fixed, ...rebutted,
      { role: 'reviewer', outcome: 'readyWithFindings', reply: 'F2 remains. It blocks nothing.' }]],
    // The child ends at a failure terminal, which CODE routes as its own.
    ['reviewBlocked', [coded, ...fixed, ...rebutted,
      { role: 'reviewer', outcome: 'hasFindings', reply: 'F2 remains and blocks.' }]],
  ] as const satisfies readonly (readonly [string, readonly Work[]])[])(
    'suspends the call while the child waits and resumes the parent to %s', async (ending, work) => {
      const inProcess = await openCode(work, false);
      const expected = await inProcess.say('Add c.');
      expect(expected).toMatchObject({ outcome: 'terminal', state: { stateId: ending } });
      expect(inProcess.todo).toEqual([]);

      const h = await openCode(work, true);
      const coding = pending(await h.say('Add c.'));
      expect(coding.map(({ roleId }) => roleId)).toEqual(['coder']);
      // CODE's own submission runs its check and calls REVIEW, whose first
      // step is pending in turn: the child's `step` suspends the call.
      const suspended = await h.submitTo(h.parent, coding[0]!);
      expect(h.childRuns).toMatchObject([{ outcome: 'step', steps: [{ roleId: 'reviewer' }] }]);
      if (suspended.outcome !== 'suspended') throw new Error(`CODE settled ${suspended.outcome}`);
      const { callId } = h.requests[0]!;
      const childSessionId = h.child()!.session.sessionId;
      expect(suspended.pendingCall).toMatchObject({ callId, playbookId: 'review', childSessionId });

      let run = h.childRuns[0]!;
      while (run.outcome === 'step') {
        expect(run.steps).toHaveLength(1);
        await h.reopenChild();
        run = await h.submitTo(h.child()!.runtime, run.steps[0]!);
      }
      // The parent waited at its call all along.
      expect(h.parent.describe!().state).toEqual(suspended.state);
      const resumed = await h.parent.resumePlaybookCall({ callId, result: await h.returned(run), signal: signal() });

      // The same terminal state, meaning and output, revision for revision,
      // after the same prompts and the same one call.
      expect(resumed).toEqual(expected);
      expect(h.prompts).toEqual(inProcess.prompts);
      expect(h.requests.map(({ playbookId, text }) => [playbookId, text]))
        .toEqual(inProcess.requests.map(({ playbookId, text }) => [playbookId, text]));
      expect(h.todo).toEqual([]);
      expect(h.judged()).toBe(0);
    },
  );
});
