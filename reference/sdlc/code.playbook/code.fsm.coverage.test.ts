// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, it } from 'vitest';

import { ACCEPTED_OUTCOME_ACTION_TYPE } from '../../../src/accepted-outcome.js';
import {
  codeMachine,
  type CodeContext,
  type JsonValue,
  type PlaybookInput,
  type PlayerInput,
  type PlayerOutput,
  type ScriptInput,
  type ScriptOutput,
} from '../../code/playbooks/code/code.playbook/code.fsm.js';
import { stateOf } from './test-support/machine-items.js';

const SETUP = stateOf(codeMachine, 'code-38');
const OBSERVE = stateOf(codeMachine, 'code-39');
const FIRST = stateOf(codeMachine, 'code-1');
const TASK = stateOf(codeMachine, 'code-2');
const CHECK = stateOf(codeMachine, 'code-40');
const CORRECTION = stateOf(codeMachine, 'code-41');
const REVIEW = stateOf(codeMachine, 'code-3');
type CoderState = PlayerInput['stateId'];
type Exit = ScriptOutput['guard'];

interface RawTransition {
  guard?: unknown;
  target?: unknown;
  actions?: unknown;
}
type RawArms = RawTransition | readonly RawTransition[];
interface RawState {
  invoke?: { onDone?: RawArms; onError?: RawArms };
  on?: Record<string, RawArms>;
}
const config = (codeMachine as unknown as {
  config: RawState & { states: Record<string, RawState> };
}).config;

const BASE = 'a'.repeat(40);
const CHECKED = 'b'.repeat(40);
const BEFORE = `${BASE} ${'c'.repeat(40)}`;
const REFUSAL = 'Left uncommitted: notes.txt';

const assessment = (verdict: string) => ({
  verdict,
  evaluatedRevision: CHECKED,
  reviewerOutput: 'All checks passed.',
});
const authoredFailure = Object.assign(new Error('REVIEW aborted.'), {
  result: { status: 'aborted', playbookId: 'review' },
});

const CONTEXT: CodeContext = {
  runResults: '',
  callerInput: 'Implement the request.',
  baseCommit: BASE,
  before: BEFORE,
  coderOutput: 'Completed the phase.',
  checkResult: CHECKED,
  correctionSent: false,
  irNumber: '040',
  irTask: 'Implement task 1.',
};
const pending = (stateId: string, sourceItem: string): CodeContext => ({
  ...CONTEXT,
  pendingBossQuestion: {
    questionId: stateId,
    resumeStateId: stateId as CoderState,
    sourceItem,
    asker: { kind: 'role', roleId: 'coder' },
    question: 'Which branch?',
  },
});

const DIRECT = { guard: 'directImplementation', coderOutput: 'Committed the change.' } as const;
const NEW_IR = { guard: 'newIr', irNumber: '040' } as const;
const MORE = { guard: 'moreTasks', irNumber: '040', irTask: 'Implement task 1.' } as const;
const FINAL = {
  guard: 'finalTask', coderOutput: 'Finished IR-040.', irNumber: '040', irTask: 'Implement task 2.',
} as const;
const QUESTION = { guard: 'needsBossReply', question: 'Which branch?' } as const;
const REPLIED = { guard: 'replied' } as const;
const passed = (guard: Exit, stdout: string): ScriptOutput => ({ guard, exitStatus: 0, stdout });
const refused = (stdout = ''): ScriptOutput => ({ guard: 'refused', exitStatus: 1, stdout });
/** The three commands on a folder that is in order. */
const inOrder = ({ stateId }: ScriptInput): ScriptOutput =>
  stateId === SETUP ? passed('ready', BASE)
    : stateId === OBSERVE ? passed('observed', BEFORE)
      : passed('passed', CHECKED);

const done = (output: unknown) => ({ type: 'xstate.done.actor.worker', output });
const failure = (error: unknown) => ({ type: 'xstate.error.actor.worker', error });
type Fixture = readonly [target: string, event: unknown, context?: CodeContext];
const reply = (stateId: string, sourceItem: string): Fixture => [
  stateId,
  { type: 'BOSS_REPLY', questionId: stateId, answer: 'Use the narrow branch.' },
  pending(stateId, sourceItem),
];

// One fixture for each arm, in order: it takes that arm and none before it.
const fixtures: Record<string, readonly Fixture[]> = {
  'root.on.BOSS_INTERRUPT': [
    [FIRST, { type: 'BOSS_INTERRUPT', targetId: FIRST }],
    [TASK, { type: 'BOSS_INTERRUPT', targetId: TASK }],
  ],
  [`${SETUP}.invoke.onDone`]: [
    [OBSERVE, done(passed('ready', BASE))],
    ['failed', done(refused())],
    ['failed', done({ ...passed('ready', BASE), exitStatus: 1 })],
  ],
  [`${OBSERVE}.invoke.onDone`]: [
    [FIRST, done(passed('observed', BEFORE))],
    ['failed', done(refused())],
    ['failed', done({ ...passed('observed', BEFORE), exitStatus: 1 })],
  ],
  [`${FIRST}.invoke.onDone`]: [
    [CHECK, done(DIRECT)],
    [TASK, done(NEW_IR)],
    [TASK, done(MORE)],
    [CHECK, done(FINAL)],
    ['awaitBossReply', done(QUESTION)],
    ['failed', done({ guard: 'directImplementation' })],
  ],
  [`${TASK}.invoke.onDone`]: [
    [TASK, done(MORE)],
    [CHECK, done(FINAL)],
    ['awaitBossReply', done(QUESTION)],
    ['failed', done(DIRECT)],
  ],
  // playbook-74: only the first refusal sends Coder back.
  [`${CHECK}.invoke.onDone`]: [
    [REVIEW, done(passed('passed', CHECKED))],
    [CORRECTION, done(refused(REFUSAL))],
    ['failed', done(refused(REFUSAL)), { ...CONTEXT, correctionSent: true }],
    ['failed', done({ ...passed('passed', CHECKED), exitStatus: 1 })],
  ],
  [`${CORRECTION}.invoke.onDone`]: [
    [CHECK, done(REPLIED)],
    ['awaitBossReply', done(QUESTION)],
    ['failed', done(DIRECT)],
  ],
  [`${REVIEW}.invoke.onDone`]: [
    ['done', done(assessment('clean'))],
    ['passedWithFindings', done(assessment('ready-with-findings'))],
    ['reviewBlocked', done(assessment('blocked'))],
    ['reviewFailed', done(assessment('unknown'))],
    ['failed', done(assessment('clean')), { ...CONTEXT, checkResult: undefined }],
  ],
  [`${REVIEW}.invoke.onError`]: [
    ['reviewFailed', failure(authoredFailure)],
    ['failed', failure(new Error('control-plane failure'))],
  ],
  'awaitBossReply.on.BOSS_REPLY': [
    reply(FIRST, 'code-1'),
    reply(TASK, 'code-2'),
    reply(CORRECTION, 'code-41'),
    ['failed', { type: 'BOSS_REPLY', questionId: FIRST, answer: '  ' }, pending(FIRST, 'code-1')],
  ],
};

function orderedTransitions(): Map<string, readonly RawTransition[]> {
  const found = new Map<string, readonly RawTransition[]>();
  const keep = (path: string, arms: RawArms | undefined): void => {
    if (Array.isArray(arms)) found.set(path, arms);
  };
  for (const [id, state] of [['root', config] as const, ...Object.entries(config.states)]) {
    keep(`${id}.invoke.onDone`, state.invoke?.onDone);
    keep(`${id}.invoke.onError`, state.invoke?.onError);
    for (const [event, arms] of Object.entries(state.on ?? {})) keep(`${id}.on.${event}`, arms);
  }
  return found;
}

const guards = codeMachine.implementations.guards as unknown as Record<
  string,
  (args: { context: CodeContext; event: unknown }, params: unknown) => boolean
>;
function admits({ guard }: RawTransition, context: CodeContext, event: unknown): boolean {
  if (guard === undefined) return true;
  const args = { context, event };
  if (typeof guard === 'function') return guard(args);
  if (typeof guard === 'string') return guards[guard]!(args, undefined);
  const { type, params } = guard as { type: string; params?: unknown };
  return guards[type]!(args, params);
}
const targetOf = ({ target }: RawTransition) => String(target).replace(/^#/, '');

function acceptedOutcomeMarkers(transition: RawTransition): readonly unknown[] {
  return [transition.actions ?? []].flat()
    .filter((action): action is { type: string; params: unknown } =>
      (action as { type?: unknown }).type === ACCEPTED_OUTCOME_ACTION_TYPE)
    .map(({ params }) => params);
}

function createWorkflow(
  playerOutputs: readonly (PlayerOutput | Error)[],
  reviewOutputs: readonly (JsonValue | Error)[] = [],
  script: (input: ScriptInput) => ScriptOutput = inOrder,
) {
  const next = <T>(queue: (T | Error)[], label: string): T => {
    const output = queue.length === 0 ? new Error(`missing ${label} fixture`) : queue.shift()!;
    if (output instanceof Error) throw output;
    return output;
  };
  const players = [...playerOutputs];
  const reviews = [...reviewOutputs];
  const steps: string[] = [];
  const playerInputs: PlayerInput[] = [];
  const actor = createActor(codeMachine.provide({
    actors: {
      script: fromPromise<ScriptOutput, ScriptInput>(async ({ input }) => {
        steps.push(input.stateId);
        return script(input);
      }),
      player: fromPromise<PlayerOutput, PlayerInput>(async ({ input }) => {
        steps.push(input.stateId);
        playerInputs.push(input);
        return next(players, 'player');
      }),
      playbook: fromPromise<JsonValue | undefined, PlaybookInput>(async ({ input }) => {
        steps.push(input.stateId);
        return next(reviews, 'REVIEW');
      }),
    },
  }), { input: { runResults: '' } });
  actor.start();
  actor.send({ type: 'BOSS_INTENT', bossIntent: 'Implement the request.' });
  return {
    steps,
    playerInputs,
    answer: (questionId: string) =>
      actor.send({ type: 'BOSS_REPLY', questionId, answer: 'Use the narrow branch.' }),
    at: (state: string) => waitFor(actor, (value) => value.matches(state as never)),
  };
}

describe('CODE FSM transition coverage', () => {
  it('has one load-bearing fixture for every ordered transition arm', () => {
    const actual = orderedTransitions();
    expect([...actual.keys()].sort()).toEqual(Object.keys(fixtures).sort());
    for (const [location, expected] of Object.entries(fixtures)) {
      const arms = actual.get(location)!;
      expect(arms.map(targetOf), location).toEqual(expected.map(([target]) => target));
      expected.forEach(([, event, context = CONTEXT], index) => {
        expect(
          arms.findIndex((arm) => admits(arm, context, event)),
          `${location}[${index}]`,
        ).toBe(index);
      });
    }
  });

  it('marks every accepted outcome of a Coder step with its source, target and name', () => {
    // playbook-32: the question arm included; the final fallback accepts none.
    const outcomes = {
      [FIRST]: ['directImplementation', 'newIr', 'moreTasks', 'finalTask', 'needsBossReply'],
      [TASK]: ['moreTasks', 'finalTask', 'needsBossReply'],
      [CORRECTION]: ['replied', 'needsBossReply'],
    };
    for (const [source, names] of Object.entries(outcomes)) {
      const arms = config.states[source]!.invoke!.onDone as readonly RawTransition[];
      expect(arms.map(acceptedOutcomeMarkers), source).toEqual([
        ...names.map((acceptedOutcome, index) => [
          { source, target: targetOf(arms[index]!), acceptedOutcome },
        ]),
        [],
      ]);
    }
  });

  it('sets up and observes once, checks the direct phase, and reviews once', async () => {
    const workflow = createWorkflow([DIRECT], [assessment('clean')]);
    const snapshot = await workflow.at('done');
    expect(workflow.steps).toEqual([SETUP, OBSERVE, FIRST, CHECK, REVIEW]);
    expect(snapshot.output).toEqual({
      status: 'complete',
      lastCodeCommit: CHECKED,
      finalEvaluatedRevision: CHECKED,
      allReviewsPassed: true,
    });
  });

  it('loops one phase per IR task, then checks and reviews the whole intent once', async () => {
    const workflow = createWorkflow([NEW_IR, MORE, FINAL], [assessment('clean')]);
    await workflow.at('done');
    // DR-102: no review and no check between the phases.
    expect(workflow.steps).toEqual([SETUP, OBSERVE, FIRST, TASK, TASK, CHECK, REVIEW]);
    expect(workflow.playerInputs.slice(1)).toMatchObject([{ irNumber: '040' }, { irNumber: '040' }]);
  });

  it('continues an existing IR from the first phase', async () => {
    const workflow = createWorkflow([MORE, FINAL], [assessment('clean')]);
    await workflow.at('done');
    expect(workflow.steps).toEqual([SETUP, OBSERVE, FIRST, TASK, CHECK, REVIEW]);
  });

  it('sends Coder back once with the printed reason and parks on a second refusal', async () => {
    const workflow = createWorkflow([DIRECT, REPLIED], [], (input) =>
      input.stateId === CHECK ? refused(REFUSAL) : inOrder(input));
    const snapshot = await workflow.at('failed');
    expect(workflow.steps).toEqual([SETUP, OBSERVE, FIRST, CHECK, CORRECTION, CHECK]);
    expect(workflow.playerInputs.at(-1)).toMatchObject({ checkResult: REFUSAL });
    expect(snapshot.context.lastError).toMatchObject({ name: 'CheckRefused' });
  });

  it.each([
    ['an unknown verdict', assessment('unknown'), 'UnknownReviewVerdict'],
    ['null', null, 'InvalidReviewResult'],
    ['a list', [assessment('clean')], 'InvalidReviewResult'],
    ['a record without its verdict', { evaluatedRevision: CHECKED, reviewerOutput: 'Passed.' }, 'InvalidReviewResult'],
    ['a record without its revision', { verdict: 'clean', reviewerOutput: 'Passed.' }, 'InvalidReviewResult'],
    ['a record without its report', { verdict: 'clean', evaluatedRevision: CHECKED }, 'InvalidReviewResult'],
    ['a key too many', { ...assessment('clean'), approved: true }, 'InvalidReviewResult'],
    ['a number as revision', { ...assessment('clean'), evaluatedRevision: 7 }, 'InvalidReviewResult'],
    ['a short revision', { ...assessment('clean'), evaluatedRevision: 'abc123' }, 'InvalidReviewResult'],
    ['an uppercase revision', { ...assessment('clean'), evaluatedRevision: 'A'.repeat(40) }, 'InvalidReviewResult'],
    ['a revision that is no hex', { ...assessment('clean'), evaluatedRevision: 'n'.repeat(40) }, 'InvalidReviewResult'],
    ['a revision with a newline', { ...assessment('clean'), evaluatedRevision: `${CHECKED}\n` }, 'InvalidReviewResult'],
    ['a blank report', { ...assessment('clean'), reviewerOutput: ' \n\t' }, 'InvalidReviewResult'],
    ['an authored abort', authoredFailure, 'ReviewAborted'],
    ['an authored failure', Object.assign(new Error('REVIEW failed.'), {
      result: {
        status: 'error', playbookId: 'review',
        error: { name: 'ReviewError', message: 'REVIEW failed.' },
      },
    }), 'ReviewError'],
  ] as const)('ends unfinished on %s from REVIEW', async (_label, output, name) => {
    const workflow = createWorkflow([DIRECT], [output]);
    const snapshot = await workflow.at('reviewFailed');
    expect(snapshot.status).toBe('done');
    expect(snapshot.output).toMatchObject({
      status: 'review-failed', lastCodeCommit: CHECKED, error: { name },
    });
  });

  it('parks on an unstructured REVIEW control-plane failure', async () => {
    const workflow = createWorkflow([DIRECT], [new Error('REVIEW transport failed.')]);
    const snapshot = await workflow.at('failed');
    expect(snapshot.status).toBe('active');
    expect(snapshot.context.lastError).toMatchObject({ message: 'REVIEW transport failed.' });
  });

  // playbook-13/-15: a resumed Coder call that fails leaves its step without
  // a question of its own, so the failure exit clears the answered one and
  // records the failure as a JSON-safe error.
  it.each([
    [FIRST, [], inOrder],
    [TASK, [NEW_IR], inOrder],
    [CORRECTION, [DIRECT], (input: ScriptInput) =>
      input.stateId === CHECK ? refused(REFUSAL) : inOrder(input)],
  ] as const)('resumes %s with the answer and clears it when the call then fails', async (state, before, script) => {
    for (const [failing, error] of [
      [new Error('coder exploded'), { name: 'Error', message: 'coder exploded' }],
      [{ guard: 'moreTasks' } as unknown as PlayerOutput, { name: 'MalformedActorOutput' }],
    ] as const) {
      const workflow = createWorkflow([...before, QUESTION, failing], [], script);
      await workflow.at('awaitBossReply');
      workflow.answer(state);
      const snapshot = await workflow.at('failed');
      expect(workflow.playerInputs.at(-1)).toMatchObject({
        stateId: state,
        pendingBossQuestion: { question: 'Which branch?' },
        bossReply: 'Use the narrow branch.',
      });
      expect(snapshot.context.pendingBossQuestion).toBeUndefined();
      expect(snapshot.context.bossReply).toBeUndefined();
      const { lastError } = snapshot.context;
      expect(lastError).toMatchObject(error);
      expect(JSON.parse(JSON.stringify(lastError))).toEqual(lastError);
    }
  });
});
