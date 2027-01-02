// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createActor, fromPromise, waitFor } from 'xstate';

import {
  gearsActionItems,
  gearsItemBodies,
  gearsItemFor,
} from '../../../scripts/check-slc-source-gears.mjs';
import { ACCEPTED_OUTCOME_ACTION_TYPE } from '../../../src/accepted-outcome.js';
import {
  concurrentRoleSets,
  reviewMachine,
  type PlayerInput,
  type PlayerOutput,
  type ReviewContext,
  type ScriptInput,
  type ScriptOutput,
} from '../../review/playbooks/review/review.playbook/review.fsm.js';
import { reviewPlaybookRegistryEntry } from '../../review/playbooks/review/review.playbook/review.registry.js';
import { machineSteps, stateOf } from '../code.playbook/test-support/machine-items.js';

interface RawTransition {
  guard?: unknown;
  target?: unknown;
  actions?: unknown;
}

interface RawState {
  type?: string;
  description?: string;
  tags?: readonly string[];
  meta?: unknown;
  invoke?: { onDone?: readonly RawTransition[] };
  on?: Record<string, RawTransition | readonly RawTransition[]>;
}

interface TransitionFixture {
  // `undefined` names the unguarded malformed-output fallback arm.
  guard: string | undefined;
  target: string;
  context: ReviewContext;
  event: unknown;
}

const gearsText = readFileSync(
  new URL('../../review/playbooks/review/review.playbook/review.gears.md', import.meta.url),
  'utf8',
);
// DR-108: the action items are the ones a machine state cites; the
// requirement and test items carry no prompt or command.
const gearsItems = gearsActionItems(gearsText);
const gears = new Map(gearsItems.map((item) => [item.id, item]));

const machineConfig = (reviewMachine as unknown as {
  config: {
    on: Record<string, readonly RawTransition[]>;
    states: Record<string, RawState>;
    output: (args: { context: ReviewContext }) => unknown;
  };
}).config;
const { states } = machineConfig;

// The steps by the item each cites: a compile may name its states anew.
const steps = machineSteps(reviewMachine);
const FIRST = stateOf(reviewMachine, 'review-1');
const DISPOSITION = stateOf(reviewMachine, 'review-2');
const AFTER_FIX = stateOf(reviewMachine, 'review-3');
const AFTER_REBUTTAL = stateOf(reviewMachine, 'review-4');
const READ = stateOf(reviewMachine, 'review-28');
const OBSERVE = stateOf(reviewMachine, 'review-29');
const CHECK = stateOf(reviewMachine, 'review-30');
const CORRECTION = stateOf(reviewMachine, 'review-31');
const REBUTTAL_CHECK = stateOf(reviewMachine, 'review-55');
const REVIEWER_STATES = [FIRST, AFTER_FIX, AFTER_REBUTTAL];
const inputOf = (stateId: string, context: object = {}) =>
  steps.find((step) => step.stateId === stateId)!.input(context);

const REVISION = '3'.repeat(40);
const FIXED = '4'.repeat(40);
const BEFORE = `${'1'.repeat(40)} ${'2'.repeat(40)}`;

const blank = createActor(reviewMachine, { input: {} }).getSnapshot().context;
const requested: ReviewContext = { ...blank, callerInput: 'Initial request', evaluatedRevision: REVISION };
/** Findings of `round` that wait for Coder, whose folder was observed. */
const findings = (round = 1): ReviewContext => ({
  ...requested,
  round,
  reviewerOutput: 'Findings',
  findingsRound: round,
  before: BEFORE,
});
/** The later round that Coder's `kind` of disposition leads to. */
const later = (kind: 'committed' | 'rejectedAll', round = 2): ReviewContext => ({
  ...requested,
  round,
  reviewerOutput: 'Findings',
  findingsRound: round - 1,
  dispositionFindings: 'Findings',
  coderOutput: 'Disposition',
  dispositionKind: kind,
});
/** A rebuttal and a fix that wait for their checks, and a fix whose first refusal went to Coder. */
const rebutting: ReviewContext = { ...later('rejectedAll'), before: BEFORE };
const checking: ReviewContext = { ...later('committed'), before: BEFORE };
const correcting: ReviewContext = { ...checking, correctionSent: true, checkResult: 'reason' };
const asking = (stateId: string, context: ReviewContext): ReviewContext => ({
  ...context,
  pendingBossQuestion: {
    questionId: stateId,
    resumeStateId: stateId,
    sourceItem: steps.find((step) => step.stateId === stateId)!.sourceItem,
    asker: { kind: 'role', roleId: inputOf(stateId).role },
    question: 'Which requirement applies?',
  },
});

const done = (output: unknown) => ({ type: 'xstate.done.actor.step', output });
const script = (guard: string, stdout = '', exitStatus = ['failed', 'refused'].includes(guard) ? 1 : 0) =>
  done({ guard, exitStatus, stdout });
const interrupt = (targetId: string) => ({ type: 'BOSS_INTERRUPT', targetId });
const question = { guard: 'needsBossReply', question: 'Which scope?' };

const reviewerArms = (context: (round: number) => ReviewContext): readonly TransitionFixture[] => {
  const arm = (guard: string, round: number, target: string): TransitionFixture => ({
    guard: 'reviewerOutcome', target, context: context(round),
    event: done({ guard, reviewerOutput: `Report of round ${round}` }),
  });
  return [
    arm('noFindings', 2, 'done'),
    arm('readyWithFindings', 2, OBSERVE),
    arm('readyWithFindings', 3, 'passedWithFindings'),
    arm('hasFindings', 2, OBSERVE),
    arm('hasFindings', 3, 'unsettled'),
    { guard: 'asksBoss', target: 'awaitBossReply', context: context(2), event: done(question) },
    // A report that carries a revision of its own is outside the contract.
    { guard: undefined, target: 'failed', context: context(2), event: done({ guard: 'noFindings', reviewerOutput: 'Report', evaluatedRevision: REVISION }) },
  ];
};

const transitionFixtures: Record<string, readonly TransitionFixture[]> = {
  // A jump is guarded by its target and by the evidence the step needs.
  'root.on.BOSS_INTERRUPT': [
    { guard: 'canInterruptTo', target: `#${FIRST}`, context: requested, event: interrupt(FIRST) },
    { guard: 'canInterruptTo', target: `#${AFTER_FIX}`, context: later('committed'), event: interrupt(AFTER_FIX) },
    { guard: 'canInterruptTo', target: `#${AFTER_REBUTTAL}`, context: later('rejectedAll'), event: interrupt(AFTER_REBUTTAL) },
    { guard: 'canInterruptTo', target: `#${DISPOSITION}`, context: findings(), event: interrupt(DISPOSITION) },
  ],
  [`${READ}.invoke.onDone`]: [
    { guard: 'headRead', target: FIRST, context: requested, event: script('read', REVISION) },
    { guard: 'scriptExitedNonzero', target: 'failed', context: requested, event: script('failed') },
    { guard: undefined, target: 'failed', context: requested, event: script('read', REVISION, 1) },
  ],
  [`${FIRST}.invoke.onDone`]: reviewerArms((round) => ({ ...requested, round })),
  [`${AFTER_FIX}.invoke.onDone`]: reviewerArms((round) => later('committed', round)),
  [`${AFTER_REBUTTAL}.invoke.onDone`]: reviewerArms((round) => later('rejectedAll', round)),
  [`${OBSERVE}.invoke.onDone`]: [
    { guard: 'folderObserved', target: DISPOSITION, context: findings(), event: script('observed', BEFORE) },
    { guard: 'scriptExitedNonzero', target: 'failed', context: findings(), event: script('refused', 'reason') },
    { guard: undefined, target: 'failed', context: findings(), event: script('observed', BEFORE, 1) },
  ],
  [`${DISPOSITION}.invoke.onDone`]: [
    { guard: 'coderDisposed', target: CHECK, context: findings(), event: done({ guard: 'committed', coderOutput: 'Fixed.' }) },
    { guard: 'coderDisposed', target: REBUTTAL_CHECK, context: findings(), event: done({ guard: 'rejectedAll', coderOutput: 'Rebutted.' }) },
    { guard: 'asksBoss', target: 'awaitBossReply', context: findings(), event: done(question) },
    { guard: undefined, target: 'failed', context: findings(), event: done({ guard: 'committed' }) },
  ],
  [`${CHECK}.invoke.onDone`]: [
    { guard: 'fixPassed', target: AFTER_FIX, context: checking, event: script('passed', FIXED) },
    { guard: 'fixRefused', target: CORRECTION, context: checking, event: script('refused', 'reason') },
    { guard: 'fixRefused', target: 'failed', context: correcting, event: script('refused', 'reason') },
    { guard: undefined, target: 'failed', context: checking, event: script('passed', FIXED, 1) },
  ],
  [`${REBUTTAL_CHECK}.invoke.onDone`]: [
    { guard: 'rebuttalPassed', target: AFTER_REBUTTAL, context: rebutting, event: script('passed', REVISION) },
    { guard: 'scriptExitedNonzero', target: 'failed', context: rebutting, event: script('refused', 'reason') },
    { guard: undefined, target: 'failed', context: rebutting, event: script('passed', REVISION, 1) },
  ],
  [`${CORRECTION}.invoke.onDone`]: [
    { guard: 'coderReplied', target: CHECK, context: correcting, event: done({ guard: 'replied' }) },
    { guard: 'asksBoss', target: 'awaitBossReply', context: correcting, event: done(question) },
    { guard: undefined, target: 'failed', context: correcting, event: done({ guard: 'committed', coderOutput: 'Fixed.' }) },
  ],
  // A matching answer leads back to exactly the step that asked.
  'awaitBossReply.on.BOSS_REPLY': [
    ...([
      [FIRST, requested], [AFTER_FIX, later('committed')], [AFTER_REBUTTAL, later('rejectedAll')],
      [DISPOSITION, findings()], [CORRECTION, correcting],
    ] as const).map(([stateId, context]) => ({
      guard: 'canResume', target: `#${stateId}`, context: asking(stateId, context),
      event: { type: 'BOSS_REPLY', questionId: stateId, answer: 'Answer' },
    })),
    { guard: 'replyIsBlank', target: '#failed', context: asking(FIRST, requested), event: { type: 'BOSS_REPLY', questionId: FIRST, answer: '  ' } },
    // The answer to a step whose evidence is gone resumes nothing.
    { guard: 'replyMatches', target: '#failed', context: asking(AFTER_FIX, checking), event: { type: 'BOSS_REPLY', questionId: AFTER_FIX, answer: 'Answer' } },
  ],
};

function orderedTransitions(): Map<string, readonly RawTransition[]> {
  const found = new Map<string, readonly RawTransition[]>();
  const add = (path: string, value: unknown) => { if (Array.isArray(value)) found.set(path, value); };
  for (const [event, value] of Object.entries(machineConfig.on)) add(`root.on.${event}`, value);
  for (const [stateId, state] of Object.entries(states)) {
    add(`${stateId}.invoke.onDone`, state.invoke?.onDone);
    for (const [event, value] of Object.entries(state.on ?? {})) add(`${stateId}.on.${event}`, value);
  }
  return found;
}

const guardOf = (guard: unknown): { type?: string; params?: unknown } =>
  typeof guard === 'string' ? { type: guard } : (guard as { type?: string; params?: unknown } | undefined) ?? {};

function admits(arm: RawTransition, context: ReviewContext, event: unknown): boolean {
  const { type, params } = guardOf(arm.guard);
  if (type === undefined) return true;
  const guards = reviewMachine.implementations.guards as unknown as Record<
    string, (args: { context: ReviewContext; event: unknown }, params: unknown) => boolean
  >;
  return guards[type]!({ context, event }, params);
}

/** Runs the machine on scripted players, its commands answered as `commands` says. */
function scripted(
  players: (PlayerOutput | Error | 'pending')[],
  commands: (input: ScriptInput) => ScriptOutput = ({ stateId }) =>
    stateId === READ ? { guard: 'read', exitStatus: 0, stdout: REVISION }
      : stateId === OBSERVE ? { guard: 'observed', exitStatus: 0, stdout: BEFORE }
        : { guard: 'passed', exitStatus: 0, stdout: FIXED },
) {
  const inputs: PlayerInput[] = [];
  const actor = createActor(reviewMachine.provide({
    actors: {
      player: fromPromise<PlayerOutput, PlayerInput>(async ({ input }) => {
        inputs.push(input);
        const next = players.shift();
        if (next === undefined) throw new Error('unexpected player call');
        if (next instanceof Error) throw next;
        return next === 'pending' ? new Promise<never>(() => undefined) : next;
      }),
      script: fromPromise<ScriptOutput, ScriptInput>(async ({ input }) => commands(input)),
    },
  }), { input: {} }).start();
  return { actor, inputs, players };
}
const has = (report: string): PlayerOutput => ({ guard: 'hasFindings', reviewerOutput: report });
const fixed: PlayerOutput = { guard: 'committed', coderOutput: 'Fixed.' };
const rebutted: PlayerOutput = { guard: 'rejectedAll', coderOutput: 'Rejected with evidence.' };

describe('REVIEW GEARS to FSM compilation', () => {
  it('compiles each action item to one state that keeps its role, text and results', () => {
    expect([...gears.keys()]).toEqual([
      'review-28', 'review-1', 'review-3', 'review-4', 'review-29', 'review-2', 'review-30', 'review-31', 'review-55',
    ]);
    expect(steps.map(({ sourceItem }) => sourceItem).sort()).toEqual([...gears.keys()].sort());
    for (const { id, body } of gearsItemBodies(gearsText)) {
      if (gears.has(id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
    // playbook-1: the FSM export and the registry agree on the (empty)
    // ordered concurrent role sets.
    expect(concurrentRoleSets).toEqual([]);
    expect(reviewPlaybookRegistryEntry.concurrentRoleSets).toEqual([]);

    for (const { stateId, sourceItem, actor } of steps) {
      const item = gearsItemFor(gearsItems, sourceItem)!;
      const input = inputOf(stateId);
      const role = item.player?.toLowerCase();
      expect(input.stateId, sourceItem).toBe(stateId);
      expect(input.role, sourceItem).toBe(role);
      expect(actor, sourceItem).toBe(role === undefined ? 'script' : 'player');
      const authored = item.results.map(
        ({ guard, description }: { guard: string; description: string }) => [guard, description],
      );
      const results = Object.entries(input.result);
      if (role === undefined) {
        expect(results, sourceItem).toEqual(authored);
      } else {
        expect(input.prompt, sourceItem).toBe(item.prompt.join('\n'));
        expect(results.slice(0, -1), sourceItem).toEqual(authored);
        expect(results.at(-1), sourceItem).toEqual(['needsBossReply', expect.stringContaining('clarifying question for Boss')]);
      }
      expect(states[stateId]!.tags).toContain('playbook.busy');
      expect(states[stateId]!.meta).toEqual({
        playbook: { stateId, description: expect.any(String), ...(role === undefined ? {} : { role }) },
      });
    }
  });

  it.each(REVIEWER_STATES)('requires a complete, sender-independent Reviewer assessment in %s', (stateId) => {
    const { prompt, result } = inputOf(stateId);
    expect(Object.keys(result)).toEqual(['noFindings', 'readyWithFindings', 'hasFindings', 'needsBossReply']);
    for (const guard of ['noFindings', 'readyWithFindings', 'hasFindings']) {
      expect(result[guard]).toContain('A progress report, status update or promise of later work supports no guard.');
      expect(result[guard]).toContain('Finding numbering and presentation format do not determine a verdict.');
      expect(result[guard]).toContain('`reviewerOutput: <verbatim final text>`');
      expect(result[guard]).not.toContain('evaluatedRevision');
    }
    for (const text of [
      'The evaluated revision is the commit on the `Commit under review` line. Review the committed scope as it stands at that commit, whatever HEAD has become.',
      'Use the request and Git history to establish the committed scope.',
      'ask Boss one specific question before reporting a result',
      'Evaluate the cumulative scope against the requested intent and criteria.',
      'Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request.',
      'Where the request is met without what a finding faults, ask for its removal, not its repair.',
      'A fix or rebuttal settles a finding only when evidence resolves it.',
      'A finding with no stated use or no evidence supporting deferral blocks readiness.',
      'Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.',
      // playbook-16
      'Report the completed assessment without editing files or committing.',
      // playbook-18
      'correctness and coherence', 'appropriate behavioral scope', 'minimality', 'organization',
      '@specs/map.md accuracy', '@specs/meta.md conformance',
      'Flag fundamental design flaws when postponing the fix would cost more.',
    ]) expect(prompt).toContain(text);
    expect(prompt).not.toMatch(/specs\/(?:user|dev|test)\b/);
    expect(result.noFindings).toContain('every finding settled and passing evidence for all required checks');
    expect(result.readyWithFindings).toContain('every remaining finding permits the stated use and explaining what would settle each');
  });

  it('asks Coder for the simplest root-cause fix with its verification refreshed and recorded', () => {
    const { prompt } = inputOf(DISPOSITION);
    for (const text of [
      'Rebut any that asks for work beyond it.',
      'Fix the root cause of every accepted finding in the simplest reliable way',
      'Prefer a fix that removes a rule, case or check to one that adds one.',
      'If fixes keep adding exceptions or patches, replace the design instead.',
      'Rerun required checks whose definitions or inputs changed',
      'obtain passing evidence for missing, failed or stale required checks on inputs matching the review-fix commit.',
      'Reuse passes whose definitions and inputs still match.',
      'Record the procedures and results in the disposition and commit message, with any applicable reference from the request.',
      'ask one question naming the affected paths and alternatives before acting.',
    ]) expect(prompt).toContain(text);
  });

  it('has one load-bearing fixture for every ordered transition arm', () => {
    const actual = orderedTransitions();
    expect([...actual.keys()].sort()).toEqual(Object.keys(transitionFixtures).sort());
    for (const [location, fixtures] of Object.entries(transitionFixtures)) {
      const arms = actual.get(location)!;
      expect(arms.map((arm) => ({ guard: guardOf(arm.guard).type, target: arm.target })), location)
        .toEqual(fixtures.map(({ guard, target }) => ({ guard, target })));
      fixtures.forEach(({ context, event }, index) => {
        expect(arms.slice(0, index + 1).map((arm) => admits(arm, context, event)), `${location}[${index}]`)
          .toEqual([...Array.from({ length: index }, () => false), true]);
      });
    }
  });

  it('marks each accepted outcome of a player with its source and target, and no other arm', () => {
    const reviewer = [
      ['done', 'noFindings'], [OBSERVE, 'readyWithFindings'], ['passedWithFindings', 'readyWithFindings'],
      [OBSERVE, 'hasFindings'], ['unsettled', 'hasFindings'], ['awaitBossReply', 'needsBossReply'],
    ];
    const accepted: Record<string, readonly (readonly string[])[]> = {
      ...Object.fromEntries(REVIEWER_STATES.map((stateId) => [stateId, reviewer])),
      [DISPOSITION]: [[CHECK, 'committed'], [REBUTTAL_CHECK, 'rejectedAll'], ['awaitBossReply', 'needsBossReply']],
      [CORRECTION]: [[CHECK, 'replied'], ['awaitBossReply', 'needsBossReply']],
    };
    for (const { stateId } of steps) {
      const markers = states[stateId]!.invoke!.onDone!.map(({ actions }) =>
        [actions].flat().filter((action): action is { type: string; params: unknown } =>
          (action as { type?: unknown } | undefined)?.type === ACCEPTED_OUTCOME_ACTION_TYPE,
        ).map(({ params }) => params));
      const outcomes = accepted[stateId] ?? [];
      expect(markers, stateId).toEqual(states[stateId]!.invoke!.onDone!.map((_, index) => {
        const outcome = outcomes[index];
        return outcome === undefined ? []
          : [{ source: stateId, target: outcome[0], acceptedOutcome: outcome[1] }];
      }));
    }
  });

  it('relays the request and the round’s evidence, quoted and after the instructions', () => {
    const request = '> Original request: <caller-input>';
    const round = [request, '> Commit under review: <evaluated-revision>'];
    const prior = ['> Previous findings: <disposition-findings>', '> Coder output: <coder-output>'];
    const relays: Record<string, readonly string[]> = {
      'review-1': round,
      'review-2': [request, '> Reviewer findings: <reviewer-output>'],
      'review-3': [...round, ...prior],
      'review-4': [...round, ...prior],
      'review-31': ['> Reason: <check-result>'],
    };
    for (const [id, expected] of Object.entries(relays)) {
      const { prompt } = gears.get(id)!;
      const firstRelay = prompt.findIndex((line: string) => line.startsWith('> '));
      expect(prompt.filter((line: string) => line.startsWith('> ')), id).toEqual(expected);
      // DR-065: every relay stands after the last instruction line.
      expect(prompt[firstRelay - 1], id).toBe('');
      expect(prompt.slice(firstRelay).every((line: string) => line === '' || line.startsWith('> ')), id).toBe(true);
    }
    expect(gearsText).not.toMatch(/^## Prefixed prompts$/m);
  });

  // playbook-13/-15: a resumed call that fails parks neither the question nor
  // the reply it answered.
  it.each(([
    [FIRST, []],
    [DISPOSITION, [has('1. Finding')]],
    [AFTER_FIX, [has('1. Finding'), fixed]],
    [AFTER_REBUTTAL, [has('1. Finding'), rebutted]],
    [CORRECTION, [has('1. Finding'), fixed]],
  ] as const).flatMap(([stateId, before]) =>
    (['actor error', 'malformed output'] as const).map((failure) => [stateId, failure, before] as const),
  ))('clears the Boss reply when resumed %s fails with %s', async (stateId, failure, before) => {
    const { actor, inputs, players } = scripted([
      ...before,
      { guard: 'needsBossReply', question: 'Which release applies?' },
      failure === 'actor error' ? new Error('player is down') : { guard: 'unknown' } as unknown as PlayerOutput,
    ], stateId !== CORRECTION ? undefined : (input) =>
      input.stateId === READ ? { guard: 'read', exitStatus: 0, stdout: REVISION }
        : input.stateId === OBSERVE ? { guard: 'observed', exitStatus: 0, stdout: BEFORE }
          : { guard: 'refused', exitStatus: 1, stdout: 'There is no new commit.' });
    actor.send({ type: 'BOSS_TASK', callerInput: 'Review the release.' });
    const asked = await waitFor(actor, (snapshot) => snapshot.matches('awaitBossReply'));
    expect(asked.context.pendingBossQuestion).toMatchObject({ resumeStateId: stateId });
    actor.send({ type: 'BOSS_REPLY', answer: 'Use 6.0.' });
    const failed = await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    expect(inputs.at(-1)).toMatchObject({
      stateId, pendingBossQuestion: { question: 'Which release applies?' }, bossReply: 'Use 6.0.',
    });
    expect(failed.context.lastError).toBeDefined();
    expect(failed.context.pendingBossQuestion).toBeUndefined();
    expect(failed.context.bossReply).toBeUndefined();
    expect(players).toEqual([]);
    actor.stop();
  });

  // Every round's prompt relays the caller's request whole: a later round's
  // conversation may start fresh, and a labelled request keeps every label.
  it.each([
    ['Boss free text', 'Review the feature.\nRun result: focused suite passed.'],
    ["CODE's request with implementation evidence", [
      '> Original intent: Fix the bug.',
      '> Review scope: all requested work, including the commits after abc122 up to abc123, and the resulting repository state.',
      '> Coder output: Committed the fix. `pnpm test` passed.', '', '> IR number: 125',
    ].join('\n')],
    ["DECIDE's independent design-review request", [
      '> Original intent: Choose a design for delivery.',
      "> Coder's independent proposal: Delegate publication to PR.",
      '> Coder output: Committed the synthesized design.',
    ].join('\n')],
  ])('relays %s whole in every round', async (_name, callerInput) => {
    const { actor, inputs } = scripted([
      has('1. Finding'), rebutted, has('1. Finding kept'), fixed,
      { guard: 'noFindings', reviewerOutput: 'I completed the review without findings.' },
    ]);
    actor.send({ type: 'BOSS_TASK', callerInput });
    const completed = await waitFor(actor, (snapshot) => snapshot.status === 'done');
    expect(completed.output).toEqual({
      verdict: 'clean', reviewerOutput: 'I completed the review without findings.', evaluatedRevision: FIXED,
    });
    expect(inputs.map(({ sourceItem }) => sourceItem)).toEqual(['review-1', 'review-2', 'review-4', 'review-2', 'review-3']);
    for (const input of inputs) expect(input.callerInput, input.sourceItem).toBe(callerInput);
    // A rebuttal keeps the commit under review, a passed check replaces it.
    expect(inputs.filter(({ role }) => role === 'reviewer').map(({ evaluatedRevision }) => evaluatedRevision))
      .toEqual([REVISION, REVISION, FIXED]);
    actor.stop();
  });

  // playbook-62: at most three Reviewer rounds, and no disposition after the last.
  it('stops after the third round with its findings unsettled', async () => {
    const { actor, inputs } = scripted([has('one'), fixed, has('two'), rebutted, has('three')]);
    actor.send({ type: 'BOSS_TASK', callerInput: 'Review the release.' });
    const stopped = await waitFor(actor, (snapshot) => snapshot.status === 'done');
    expect(stopped.value).toBe('unsettled');
    expect(stopped.context.round).toBe(3);
    expect(inputs.map(({ stateId }) => stateId)).toEqual([FIRST, DISPOSITION, AFTER_FIX, DISPOSITION, AFTER_REBUTTAL]);
    expect(inputs[3]).toMatchObject({ reviewerOutput: 'two' });
    expect(stopped.output).toEqual({ verdict: 'blocked', reviewerOutput: 'three', evaluatedRevision: FIXED });
    actor.stop();
  });

  it('keeps the round and disposition on redo and clears them on first-round restart', async () => {
    const { actor, inputs } = scripted([has('one'), fixed, 'pending', 'pending', 'pending']);
    actor.send({ type: 'BOSS_TASK', callerInput: 'Review the release.' });
    await waitFor(actor, () => inputs.length === 3);
    const kept = {
      callerInput: 'Review the release.', round: 2, dispositionFindings: 'one', coderOutput: 'Fixed.',
      dispositionKind: 'committed', evaluatedRevision: FIXED, before: undefined,
    };
    expect(actor.getSnapshot().context).toMatchObject(kept);
    actor.send({ type: 'BOSS_INTERRUPT', targetId: AFTER_FIX as 'fixReview' });
    await waitFor(actor, () => inputs.length === 4);
    expect(actor.getSnapshot().value).toBe(AFTER_FIX);
    expect(actor.getSnapshot().context).toMatchObject(kept);
    actor.send({ type: 'BOSS_INTERRUPT', targetId: FIRST as 'firstReview' });
    await waitFor(actor, () => inputs.length === 5);
    expect(actor.getSnapshot().value).toBe(FIRST);
    expect(actor.getSnapshot().context).toMatchObject({
      callerInput: 'Review the release.', round: 1, reviewerOutput: undefined,
      dispositionFindings: undefined, coderOutput: undefined, dispositionKind: undefined,
      evaluatedRevision: FIXED,
    });
    actor.stop();
  });

  it('enters by a jump no script step, no correction and no step without its evidence', () => {
    const jumps = machineConfig.on.BOSS_INTERRUPT!;
    const enterable = (context: ReviewContext) => Object.keys(states).filter((targetId) =>
      jumps.some((jump) => jump.target === `#${targetId}` && admits(jump, context, interrupt(targetId)))).sort();
    const only = (...ids: string[]) => ids.sort();
    expect(enterable(blank)).toEqual([]);
    expect(enterable({ ...requested, evaluatedRevision: undefined })).toEqual([]);
    expect(enterable(requested)).toEqual(only(FIRST));
    expect(enterable(findings())).toEqual(only(DISPOSITION));
    // The observation refused.
    expect(enterable({ ...findings(), before: undefined })).toEqual(only(FIRST));
    // From an accepted disposition until its check passes there is no step to enter.
    expect(enterable(checking)).toEqual([]);
    expect(enterable(rebutting)).toEqual([]);
    expect(enterable(correcting)).toEqual([]);
    expect(enterable(later('committed'))).toEqual(only(FIRST, AFTER_FIX));
    expect(enterable(later('rejectedAll', 3))).toEqual(only(FIRST, AFTER_REBUTTAL));
    expect(enterable({ ...later('committed'), coderOutput: undefined })).toEqual(only(FIRST));
  });

  it('accepts an assessment only with a nonblank report, nothing beside it and a commit under review', () => {
    const arms = states[FIRST]!.invoke!.onDone!;
    const accepted = (context: ReviewContext, output: unknown) =>
      arms.slice(0, -1).some((arm) => admits(arm, context, done(output)));
    for (const guard of ['noFindings', 'readyWithFindings', 'hasFindings']) {
      expect(accepted(requested, { guard, reviewerOutput: 'Report' })).toBe(true);
      expect(accepted({ ...requested, evaluatedRevision: undefined }, { guard, reviewerOutput: 'Report' })).toBe(false);
      for (const reviewerOutput of [undefined, '', '  ', 7]) {
        expect(accepted(requested, { guard, reviewerOutput })).toBe(false);
      }
      expect(accepted(requested, { guard, reviewerOutput: 'Report', evaluatedRevision: REVISION })).toBe(false);
    }
  });

  it('returns only the assessment fields from typed context', () => {
    const { output } = machineConfig;
    const complete: ReviewContext = { ...later('committed'), reviewerOutput: 'Report' };
    for (const verdict of ['clean', 'ready-with-findings', 'blocked'] as const) {
      expect(output({ context: { ...complete, verdict } }))
        .toEqual({ verdict, evaluatedRevision: REVISION, reviewerOutput: 'Report' });
    }
    for (const missing of ['evaluatedRevision', 'reviewerOutput', 'verdict']) {
      expect(() => output({ context: { ...complete, verdict: 'clean', [missing]: undefined } }))
        .toThrow(/without an accepted assessment/);
    }
  });

  it('declares each final a success with a meaning of its own', () => {
    const descriptions: Record<string, string> = {
      done: 'The review ended with verdict clean: Reviewer left no findings.',
      passedWithFindings: 'The review ended in the third round with verdict ready-with-findings.',
      unsettled: 'The review ended in the third round with verdict blocked: findings remain unsettled.',
    };
    expect(Object.keys(states).filter((stateId) => states[stateId]!.type === 'final')).toEqual(Object.keys(descriptions));
    for (const [stateId, state] of Object.entries(states)) {
      const description = descriptions[stateId];
      if (description === undefined) expect(state.meta).not.toHaveProperty('playbook.terminal');
      else {
        expect(state.description).toBe(description);
        expect(state.meta).toEqual({ playbook: { stateId, description, terminal: 'success' } });
      }
    }
  });
});
