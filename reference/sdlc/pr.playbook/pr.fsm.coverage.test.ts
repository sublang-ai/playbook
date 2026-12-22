// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, it } from 'vitest';

import { ACCEPTED_OUTCOME_ACTION_TYPE } from '../../../src/accepted-outcome.js';
import {
  prMachine,
  type JsonValue,
  type PlaybookInput,
  type PlayerInput,
  type PlayerOutput,
  type PrContext,
  type ScriptInput,
  type ScriptOutput,
} from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';

interface RawInvoke {
  onDone?: RawTransition | readonly RawTransition[];
  onError?: RawTransition | readonly RawTransition[];
}

interface RawState {
  invoke?: RawInvoke;
  on?: Record<string, RawTransition | readonly RawTransition[]>;
  states?: Record<string, RawState>;
}

interface RawTransition {
  guard?: unknown;
  target?: unknown;
  actions?: unknown;
}

interface TransitionFixture {
  guard: string;
  target: string;
  context: PrContext;
  event: unknown;
}

const PULL_REQUEST_URL = 'https://github.com/acme/widgets/pull/12';

const DELIVERY = {
  pullRequest: '12',
  pullRequestUrl: PULL_REQUEST_URL,
  pullRequestRepository: 'github.com/acme/widgets',
  pullRequestBase: 'main',
  deliveryBranch: 'issue-12-fix-retry',
  mergePolicy: 'repository',
  publishedHead: '0123456789abcdef0123456789abcdef01234567',
} as const;

const OPENED = {
  guard: 'opened',
  ...DELIVERY,
  coderOutput: 'Independent review and verification passed at the evaluated revision.',
} as const satisfies PlayerOutput;

const REPORTED_MERGED = {
  guard: 'reportedMerged',
  pullRequest: DELIVERY.pullRequest,
  pullRequestUrl: DELIVERY.pullRequestUrl,
  pullRequestRepository: DELIVERY.pullRequestRepository,
  pullRequestBase: DELIVERY.pullRequestBase,
  deliveryBranch: DELIVERY.deliveryBranch,
  publishedHead: DELIVERY.publishedHead,
  coderOutput: 'GitHub shows the exact delivery merged; the remote branch is gone.',
} as const satisfies PlayerOutput;

const ACTIONABLE = {
  guard: 'actionable',
  coderOutput: 'The retry test fails because it expects a fixed delay. Correct the delay calculation.\nKeep <published-head> literal.',
} as const;

const BLOCKED = {
  guard: 'blocked',
  coderOutput: 'The retry check failed again. The same cause remains and there is no new remedy.\nLeave the pull request open.',
} as const;

const WAIT_AGAIN = {
  guard: 'waitAgain',
  coderOutput: 'GitHub confirms the same-head check is pending.',
} as const;

const DIAGNOSIS_QUESTION = 'Which failing check belongs to the integration service?';

const CODE_COMPLETE = {
  status: 'complete',
  lastCodeCommit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  finalEvaluatedRevision: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  allReviewsPassed: true,
} as const;

const INSUFFICIENT_CODE = {
  status: 'review-failed',
  lastCodeCommit: 'fix123',
  error: { name: 'Error', message: 'unsettled findings' },
} as const;

const CONTEXT: PrContext = {
  callerInput: 'Deliver the reviewed branch for issue #12.',
  ...DELIVERY,
  openingReport: OPENED.coderOutput,
  originalEvaluatedRevision: DELIVERY.publishedHead,
  waitedHead: '',
  diagnosis: '',
  reviewedFixHead: '',
  repairHistory: [],
};

function deliveryArgumentLine(head: string): string {
  const {
    pullRequest, pullRequestUrl, pullRequestRepository, pullRequestBase, deliveryBranch,
  } = DELIVERY;
  return `' -- '${pullRequest}' '${pullRequestUrl}' '${pullRequestRepository}' '${pullRequestBase}' '${deliveryBranch}' '${head}'`;
}

const done = (output: unknown) => ({
  type: 'xstate.done.actor.worker',
  output,
});

const script = (guard: ScriptOutput['guard'], exitStatus: number): ScriptOutput =>
  ({ guard, exitStatus }) as ScriptOutput;

const authoredFailure = () =>
  Object.assign(new Error('code aborted.'), {
    result: { status: 'aborted', playbookId: 'code', error: { name: 'AbortError', message: 'code interrupted.' } },
  });

const pendingContext: PrContext = {
  ...CONTEXT,
  pendingBossQuestion: {
    questionId: 'openPullRequest',
    resumeStateId: 'openPullRequest',
    sourceItem: 'PR-1',
    asker: { kind: 'role', roleId: 'coder' },
    question: 'Which remote is the GitHub remote?',
  },
};

// One fixture per ordered script arm: the zero guard, the nonzero guard, and
// the fallback that a guard name inconsistent with its exit status reaches.
// Each arm's machine guard is named apart from the script outcome it accepts.
const scriptFixtures = (
  location: string,
  zeroArm: string,
  zeroGuard: ScriptOutput['guard'],
  zeroTarget: string,
  nonzeroArm: string,
  nonzeroGuard: ScriptOutput['guard'],
  nonzeroTarget: string,
): Record<string, readonly TransitionFixture[]> => ({
  [location]: [
    {
      guard: zeroArm,
      target: zeroTarget,
      context: CONTEXT,
      event: done(script(zeroGuard, 0)),
    },
    {
      guard: nonzeroArm,
      target: nonzeroTarget,
      context: CONTEXT,
      event: done(script(nonzeroGuard, 1)),
    },
    {
      guard: '<fallback>',
      target: 'failed',
      context: CONTEXT,
      event: done(script(zeroGuard, 1)),
    },
  ],
});

const transitionFixtures: Record<string, readonly TransitionFixture[]> = {
  ...Object.fromEntries(['ready', 'awaitBossReply', 'failed'].map((stateId) => [
    `${stateId}.on.START_PR`,
    [
      { guard: '<inline>', target: 'openPullRequest', context: pendingContext,
        event: { type: 'START_PR', callerInput: CONTEXT.callerInput } },
      { guard: '<fallback>', target: 'failed', context: pendingContext,
        event: { type: 'START_PR', callerInput: '  ' } },
    ],
  ])),
  'on.BOSS_INTERRUPT': [
    ...[
      ['ready', CONTEXT],
      ['openPullRequest', { ...CONTEXT, openingReport: '' }],
      ['waitForChecks', CONTEXT],
      ['diagnoseChecks', CONTEXT],
      ['publishFix', { ...CONTEXT, diagnosis: ACTIONABLE.coderOutput, reviewedFixHead: CODE_COMPLETE.finalEvaluatedRevision }],
      ['waitForFixChecks', {
        ...CONTEXT,
        publishedHead: CODE_COMPLETE.finalEvaluatedRevision,
        reviewedFixHead: CODE_COMPLETE.finalEvaluatedRevision,
        repairHistory: [{
          publishedHead: DELIVERY.publishedHead,
          diagnosis: ACTIONABLE.coderOutput,
          finalEvaluatedRevision: CODE_COMPLETE.finalEvaluatedRevision,
        }],
      }],
      ['mergePullRequest', { ...CONTEXT, mergeAction: 'confirm-only' }],
      ['updateLocalDefault', { ...CONTEXT, mergeConfirmed: true }],
      ['failed', CONTEXT],
    ].map(([targetId, context]) => ({
      guard: '<inline>', target: `#${targetId}`, context: context as PrContext,
      event: { type: 'BOSS_INTERRUPT', targetId },
    })),
  ],
  'openPullRequest.invoke.onDone': [
    {
      guard: 'opened',
      target: 'waitForChecks',
      context: CONTEXT,
      event: done(OPENED),
    },
    {
      guard: 'openingReportedMerged',
      target: 'mergePullRequest',
      context: CONTEXT,
      event: done(REPORTED_MERGED),
    },
    {
      guard: 'notPublished',
      target: 'notPublished',
      context: CONTEXT,
      event: done({
        guard: 'notPublished',
        coderOutput: 'There is no passing verification for this HEAD. Nothing was pushed.',
      }),
    },
    {
      guard: 'needsBossReply',
      target: 'awaitBossReply',
      context: CONTEXT,
      event: done({
        guard: 'needsBossReply',
        question: 'Which remote is the GitHub remote?',
      }),
    },
    {
      // An `opened` claim without the pull request URL supports no outcome
      // and must fall through to the malformed-output park.
      guard: '<fallback>',
      target: 'failed',
      context: CONTEXT,
      event: done({ guard: 'opened', pullRequest: '12' }),
    },
  ],
  'awaitBossReply.on.BOSS_REPLY': [
    {
      // The resume arm's guard is an inline function of the machine config.
      guard: '<inline>',
      target: '#openPullRequest',
      context: pendingContext,
      event: {
        type: 'BOSS_REPLY',
        questionId: 'openPullRequest',
        answer: 'Use origin.',
      },
    },
    {
      guard: '<inline>',
      target: '#diagnoseChecks',
      context: {
        ...CONTEXT,
        pendingBossQuestion: {
          questionId: 'diagnoseChecks',
          resumeStateId: 'diagnoseChecks',
          sourceItem: 'PR-40',
          asker: { kind: 'role', roleId: 'coder' },
          question: DIAGNOSIS_QUESTION,
        },
      },
      event: { type: 'BOSS_REPLY', questionId: 'diagnoseChecks', answer: 'The integration test.' },
    },
    {
      guard: '<fallback>',
      target: 'failed',
      context: pendingContext,
      event: { type: 'BOSS_REPLY', questionId: 'openPullRequest', answer: '  ' },
    },
  ],
  ...scriptFixtures(
    'waitForChecks.invoke.onDone',
    'checksPassed',
    'checksPassed',
    'mergePullRequest',
    'checksFailed',
    'checksFailed',
    'diagnoseChecks',
  ),
  'diagnoseChecks.invoke.onDone': [
    {
      guard: 'diagnosisReportedMerged', target: 'mergePullRequest', context: CONTEXT,
      event: done({ guard: 'reportedMerged', coderOutput: REPORTED_MERGED.coderOutput }),
    },
    {
      guard: 'actionable', target: 'fixChecks', context: CONTEXT, event: done(ACTIONABLE),
    },
    {
      guard: 'firstWaitAgain', target: 'waitForChecks', context: CONTEXT, event: done(WAIT_AGAIN),
    },
    {
      guard: 'repeatedWaitAgain',
      target: 'mergePullRequest',
      context: { ...CONTEXT, waitedHead: DELIVERY.publishedHead },
      event: done(WAIT_AGAIN),
    },
    {
      guard: 'blocked', target: 'mergePullRequest', context: CONTEXT, event: done(BLOCKED),
    },
    {
      guard: 'needsBossReply',
      target: 'awaitBossReply',
      context: CONTEXT,
      event: done({ guard: 'needsBossReply', question: DIAGNOSIS_QUESTION }),
    },
    {
      guard: '<fallback>', target: 'failed', context: CONTEXT, event: done({ guard: 'actionable' }),
    },
  ],
  'fixChecks.invoke.onDone': [
    {
      guard: 'cleanCode',
      target: 'publishFix',
      context: CONTEXT,
      event: done(CODE_COMPLETE),
    },
    {
      guard: 'jsonCode',
      target: 'mergePullRequest',
      context: CONTEXT,
      event: done(INSUFFICIENT_CODE),
    },
  ],
  'fixChecks.invoke.onError': [
    {
      guard: 'authoredCodeError',
      target: 'mergePullRequest',
      context: CONTEXT,
      event: { type: 'xstate.error.actor.code', error: authoredFailure() },
    },
    {
      guard: '<fallback>',
      target: 'failed',
      context: CONTEXT,
      event: {
        type: 'xstate.error.actor.code',
        error: new Error('control-plane failure'),
      },
    },
  ],
  ...scriptFixtures(
    'publishFix.invoke.onDone',
    'fixPublished',
    'fixPublished',
    'waitForFixChecks',
    'fixNotPublished',
    'fixNotPublished',
    'mergePullRequest',
  ),
  ...scriptFixtures(
    'waitForFixChecks.invoke.onDone',
    'checksPassed',
    'checksPassed',
    'mergePullRequest',
    'checksFailed',
    'checksFailed',
    'diagnoseChecks',
  ),
  'mergePullRequest.invoke.onDone': [
    { guard: 'merged', target: 'updateLocalDefault', context: CONTEXT, event: done(script('merged', 0)) },
    {
      guard: 'refusedChecks', target: 'checksFailed',
      context: { ...CONTEXT, retainedFailure: 'checksFailed', diagnosis: BLOCKED.coderOutput }, event: done(script('mergeRefused', 1)),
    },
    {
      guard: 'refusedFix', target: 'fixFailed',
      context: { ...CONTEXT, retainedFailure: 'fixFailed', childResult: { playbookId: 'code', status: 'ok', output: INSUFFICIENT_CODE } },
      event: done(script('mergeRefused', 1)),
    },
    {
      guard: 'refusedPublication', target: 'fixNotPublished',
      context: { ...CONTEXT, retainedFailure: 'fixNotPublished' }, event: done(script('mergeRefused', 1)),
    },
    { guard: 'mergeUnconfirmed', target: 'mergeUnconfirmed', context: CONTEXT, event: done(script('mergeRefused', 1)) },
    { guard: '<fallback>', target: 'failed', context: CONTEXT, event: done(script('merged', 1)) },
  ],
  ...scriptFixtures(
    'updateLocalDefault.invoke.onDone',
    'localDefaultUpdated',
    'localDefaultUpdated',
    'mergedLocalUpdated',
    'localDefaultNotUpdated',
    'localDefaultNotUpdated',
    'mergedLocalNotUpdated',
  ),
};

function orderedTransitions(
  current: Record<string, RawState>,
  parent = '',
): Map<string, readonly RawTransition[]> {
  const found = new Map<string, readonly RawTransition[]>();
  for (const [key, state] of Object.entries(current)) {
    const path = parent === '' ? key : `${parent}.${key}`;
    if (Array.isArray(state.invoke?.onDone)) {
      found.set(`${path}.invoke.onDone`, state.invoke.onDone);
    }
    if (Array.isArray(state.invoke?.onError)) {
      found.set(`${path}.invoke.onError`, state.invoke.onError);
    }
    for (const [event, transitions] of Object.entries(state.on ?? {})) {
      if (Array.isArray(transitions)) {
        found.set(`${path}.on.${event}`, transitions);
      }
    }
    for (const [nestedPath, transitions] of orderedTransitions(
      state.states ?? {},
      path,
    )) {
      found.set(nestedPath, transitions);
    }
  }
  return found;
}

function guardName(guard: unknown): string | undefined {
  if (typeof guard === 'string') return guard;
  if (typeof guard === 'function') return '<inline>';
  if (!isRecord(guard)) return undefined;
  return typeof guard.type === 'string' ? guard.type : undefined;
}

function transitionActions(transition: RawTransition): readonly unknown[] {
  if (transition.actions === undefined) return [];
  return Array.isArray(transition.actions)
    ? transition.actions
    : [transition.actions];
}

function acceptedOutcomeMarkers(
  transition: RawTransition,
): readonly unknown[] {
  return transitionActions(transition)
    .filter(
      (action) =>
        isRecord(action) && action.type === ACCEPTED_OUTCOME_ACTION_TYPE,
    )
    .map((action) => (action as Record<string, unknown>).params);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// A script state's `onError` is one fallback object; ordered arms are arrays.
function armList(value: unknown): readonly RawTransition[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]) as readonly RawTransition[];
}

function createWorkflow(
  playerOutputs: readonly (PlayerOutput | Promise<PlayerOutput>)[],
  childOutputs: readonly (JsonValue | Error | undefined | Promise<JsonValue>)[],
  scriptOutputs: readonly (ScriptOutput | Error | Promise<ScriptOutput>)[],
) {
  const pendingPlayers = [...playerOutputs];
  const pendingChildren = [...childOutputs];
  const pendingScripts = [...scriptOutputs];
  const playerInputs: PlayerInput[] = [];
  const childInputs: PlaybookInput[] = [];
  const scriptInputs: ScriptInput[] = [];
  const machine = prMachine.provide({
    actors: {
      player: fromPromise<PlayerOutput, PlayerInput>(async ({ input }) => {
        playerInputs.push(input);
        const output = pendingPlayers.shift();
        if (output === undefined) throw new Error('missing player fixture');
        return output;
      }),
      playbook: fromPromise<JsonValue | undefined, PlaybookInput>(
        async ({ input }) => {
          childInputs.push(input);
          if (pendingChildren.length === 0) {
            throw new Error('missing child fixture');
          }
          const output = pendingChildren.shift();
          if (output instanceof Error) throw output;
          return output;
        },
      ),
      script: fromPromise<ScriptOutput, ScriptInput>(async ({ input }) => {
        scriptInputs.push(input);
        const output = pendingScripts.shift();
        if (output === undefined) throw new Error('missing script fixture');
        if (output instanceof Error) throw output;
        return output;
      }),
    },
  });
  const actor = createActor(machine, { input: {} });
  actor.start();
  return { actor, playerInputs, childInputs, scriptInputs };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

const invokedStates = (inputs: readonly (ScriptInput | PlayerInput | PlaybookInput)[]) =>
  inputs.map(({ stateId, sourceItem }) => ({ stateId, sourceItem }));

function expectConfirmation(inputs: readonly ScriptInput[], head: string): void {
  expect(inputs.at(-1)).toMatchObject({ stateId: 'mergePullRequest', sourceItem: 'PR-6' });
  expect(inputs.at(-1)?.command.split('\n').at(-1)).toBe(
    `${deliveryArgumentLine(head)} 'confirm-only'`,
  );
}

const MERGED_OUTPUT = {
  status: 'merged',
  pullRequest: '12',
  pullRequestUrl: PULL_REQUEST_URL,
  localDefaultUpdated: true,
} as const;

describe('PR FSM transition coverage', () => {
  it('has one load-bearing fixture for every ordered transition arm', () => {
    const config = (prMachine as unknown as {
      config: RawState & { states: Record<string, RawState> };
    }).config;
    const actual = orderedTransitions(config.states);
    for (const [event, transitions] of Object.entries(config.on ?? {})) {
      if (Array.isArray(transitions)) actual.set(`on.${event}`, transitions);
    }
    expect([...actual.keys()].sort()).toEqual(Object.keys(transitionFixtures).sort());

    const guards = prMachine.implementations.guards as unknown as Record<
      string,
      (
        args: { context: PrContext; event: unknown },
        params: unknown,
      ) => boolean
    >;
    for (const [location, fixtures] of Object.entries(transitionFixtures)) {
      const arms = actual.get(location) ?? [];
      expect(
        arms.map((arm) => ({ guard: arm.guard === undefined ? undefined : '<guard>', target: arm.target })),
        location,
      ).toEqual(
        fixtures.map(({ guard, target }) => ({
          guard: guard === '<fallback>' ? undefined : '<guard>',
          target,
        })),
      );

      fixtures.forEach((fixture, index) => {
        const evaluations = arms.slice(0, index + 1).map((arm) => {
          const name = guardName(arm.guard);
          const args = { context: fixture.context, event: fixture.event };
          if (name === undefined) return true;
          if (name === '<inline>') {
            return (arm.guard as (value: typeof args) => boolean)(args);
          }
          return guards[name](args, undefined);
        });
        expect(evaluations, `${location}[${index}]`).toEqual([
          ...Array.from({ length: index }, () => false),
          true,
        ]);
      });
    }
  });

  it('marks accepted publication and diagnosis arms with their precise identities', () => {
    const states = (prMachine as unknown as {
      config: { states: Record<string, RawState> };
    }).config.states;
    const accepted = {
      openPullRequest: [
        ['opened', 'waitForChecks'],
        ['reportedMerged', 'mergePullRequest'],
        ['notPublished', 'notPublished'],
        ['needsBossReply', 'awaitBossReply'],
      ],
      diagnoseChecks: [
        ['reportedMerged', 'mergePullRequest'],
        ['actionable', 'fixChecks'],
        ['waitAgain', 'waitForChecks'],
        ['waitAgain', 'mergePullRequest'],
        ['blocked', 'mergePullRequest'],
        ['needsBossReply', 'awaitBossReply'],
      ],
    } as const;
    for (const [source, outcomes] of Object.entries(accepted)) {
      const arms = armList(states[source]?.invoke?.onDone);
      expect(arms.map(acceptedOutcomeMarkers)).toEqual([
        ...outcomes.map(([acceptedOutcome, target]) => [{ source, target, acceptedOutcome }]),
        [],
      ]);
      expect(armList(states[source]?.invoke?.onError).flatMap(acceptedOutcomeMarkers)).toEqual([]);
    }
    // Script states are not player calls and hold no governance boundary;
    // the nested call's outcome is the child's own.
    for (const stateId of [
      'waitForChecks',
      'fixChecks',
      'publishFix',
      'waitForFixChecks',
      'mergePullRequest',
      'updateLocalDefault',
    ]) {
      for (const arm of [
        ...armList(states[stateId]?.invoke?.onDone),
        ...armList(states[stateId]?.invoke?.onError),
      ]) {
        expect(acceptedOutcomeMarkers(arm), stateId).toEqual([]);
      }
    }
  });

  it.each(['repository', 'merge', 'squash', 'rebase'] as const)(
    'binds the accepted %s policy from the check wait to merge and local update', async (mergePolicy) => {
    const opened = { ...OPENED, mergePolicy } as const;
    const workflow = createWorkflow(
      [opened],
      [],
      [
        script('checksPassed', 0),
        script('merged', 0),
        script('localDefaultUpdated', 0),
      ],
    );
    workflow.actor.send({
      type: 'START_PR',
      callerInput: 'Deliver the reviewed branch for issue #12.',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('mergedLocalUpdated');
    expect(snapshot.output).toStrictEqual(MERGED_OUTPUT);
    expect(snapshot.context).toMatchObject({
      ...DELIVERY,
      mergePolicy: opened.mergePolicy,
      originalEvaluatedRevision: DELIVERY.publishedHead,
      openingReport: OPENED.coderOutput,
    });
    expect(invokedStates(workflow.playerInputs)).toEqual([
      { stateId: 'openPullRequest', sourceItem: 'PR-1' },
    ]);
    expect(workflow.playerInputs[0]).toMatchObject({
      stateId: 'openPullRequest',
      role: 'coder',
      sourceItem: 'PR-1',
      callerInput: 'Deliver the reviewed branch for issue #12.',
    });
    expect(workflow.childInputs).toEqual([]);
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
      { stateId: 'updateLocalDefault', sourceItem: 'PR-7' },
    ]);
    expect(workflow.scriptInputs[0]?.command.split('\n').at(-1)).toBe(
      `${deliveryArgumentLine(DELIVERY.publishedHead)} '${opened.mergePolicy}'`,
    );
    expect(workflow.scriptInputs.slice(1).map(({ command }) => command.split('\n').at(-1))).toEqual([
      `${deliveryArgumentLine(DELIVERY.publishedHead)} '${opened.mergePolicy}'`,
      deliveryArgumentLine(DELIVERY.publishedHead),
    ]);
  });

  it.each([
    ['opening', 'merged'],
    ['opening', 'mergeRefused'],
    ['diagnosis', 'merged'],
    ['diagnosis', 'mergeRefused'],
  ] as const)('confirms a merge reported at %s with outcome %s', async (source, outcome) => {
    const workflow = createWorkflow(
      source === 'opening'
        ? [REPORTED_MERGED]
        : [OPENED, { guard: 'reportedMerged', coderOutput: REPORTED_MERGED.coderOutput }],
      [],
      [
        ...(source === 'diagnosis' ? [script('checksFailed', 1)] : []),
        script(outcome, outcome === 'merged' ? 0 : 1),
        ...(outcome === 'merged' ? [script('localDefaultUpdated', 0)] : []),
      ],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(workflow.actor, (value) => value.status === 'done');
    expect(snapshot.value).toBe(outcome === 'merged' ? 'mergedLocalUpdated' : 'mergeUnconfirmed');
    expect(snapshot.output).toStrictEqual(outcome === 'merged' ? MERGED_OUTPUT : {
      status: 'merge-unconfirmed', pullRequest: '12', pullRequestUrl: PULL_REQUEST_URL,
    });
    expect(snapshot.context.mergeAction).toBe('confirm-only');
    if (source === 'opening') expect(snapshot.context.mergePolicy).toBeUndefined();
    else expect(snapshot.context.diagnosis).toBe(REPORTED_MERGED.coderOutput);
    const confirmation = workflow.scriptInputs.filter(({ stateId }) => stateId === 'mergePullRequest');
    expectConfirmation(confirmation, DELIVERY.publishedHead);
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      ...(source === 'diagnosis' ? [{ stateId: 'waitForChecks', sourceItem: 'PR-2' }] : []),
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
      ...(outcome === 'merged' ? [{ stateId: 'updateLocalDefault', sourceItem: 'PR-7' }] : []),
    ]);
    expect(workflow.childInputs).toEqual([]);
  });

  const retainedFailures = [
    {
      name: 'blocked diagnosis', retainedFailure: 'checksFailed',
      players: [OPENED, BLOCKED], children: [], scripts: [script('checksFailed', 1)],
      payload: { diagnosis: BLOCKED.coderOutput },
    },
    {
      name: 'insufficient CODE result', retainedFailure: 'fixFailed',
      players: [OPENED, ACTIONABLE], children: [INSUFFICIENT_CODE], scripts: [script('checksFailed', 1)],
      payload: { childResult: { playbookId: 'code', status: 'ok', output: INSUFFICIENT_CODE } },
    },
    {
      name: 'authored CODE failure', retainedFailure: 'fixFailed',
      players: [OPENED, ACTIONABLE], children: [authoredFailure()], scripts: [script('checksFailed', 1)],
      payload: { childResult: { playbookId: 'code', status: 'aborted', error: { name: 'AbortError', message: 'code interrupted.' } } },
    },
    {
      name: 'failed repair publication', retainedFailure: 'fixNotPublished',
      players: [OPENED, ACTIONABLE], children: [CODE_COMPLETE],
      scripts: [script('checksFailed', 1), script('fixNotPublished', 1)], payload: {},
    },
  ] as const;

  const freshRoutes = [
    { stateId: 'waitForChecks', sourceItem: 'PR-2', report: undefined },
    { stateId: 'waitForFixChecks', sourceItem: 'PR-5', report: undefined },
    { stateId: 'openPullRequest', sourceItem: 'PR-1', report: REPORTED_MERGED },
    { stateId: 'diagnoseChecks', sourceItem: 'PR-40', report: {
      guard: 'reportedMerged', coderOutput: REPORTED_MERGED.coderOutput,
    } },
  ] as const;

  it.each(retainedFailures.flatMap(fixture => freshRoutes.map(route => ({ ...fixture, ...route }))))(
    'replaces $name after a Boss jump to $stateId supplies fresh evidence', async (fixture) => {
      const { stateId, sourceItem, report } = fixture;
      const action = report ? 'confirm-only' : DELIVERY.mergePolicy;
      const nextPlayer = deferred<PlayerOutput>();
      const nextScript = deferred<ScriptOutput>();
      const workflow = createWorkflow([...fixture.players, ...(report ? [nextPlayer.promise] : [])], fixture.children, [
        ...fixture.scripts,
        new Error('confirmation transport failed'),
        ...(report ? [] : [nextScript.promise]),
        script('mergeRefused', 1),
      ]);
      try {
        workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
        const parked = await waitFor(workflow.actor, value => value.matches('failed'));
        expect(parked.context).toMatchObject({
          retainedFailure: fixture.retainedFailure, ...fixture.payload, mergeAction: 'confirm-only',
        });
        workflow.actor.send({ type: 'BOSS_INTERRUPT', targetId: stateId });
        const reentered = workflow.actor.getSnapshot();
        expect(reentered.value).toBe(stateId);
        expect(reentered.context.mergeAction).toBeUndefined();
        expect(reentered.context.retainedFailure).toBeUndefined();
        expect(reentered.context.childResult).toBeUndefined();
        for (const key of ['diagnosis', 'reviewedFixHead', 'publishedHead', 'repairHistory'] as const) {
          expect(reentered.context[key]).toEqual(parked.context[key]);
        }
        const jump = { type: 'BOSS_INTERRUPT', targetId: 'mergePullRequest' } as const;
        expect(reentered.can(jump)).toBe(false);
        workflow.actor.send(jump);
        expect(workflow.actor.getSnapshot().value).toBe(stateId);
        if (report) nextPlayer.resolve(report);
        else nextScript.resolve(script('checksPassed', 0));
        const snapshot = await waitFor(workflow.actor, value => value.status === 'done' || value.matches('failed'));
        expect(snapshot.value).toBe('mergeUnconfirmed');
        expect(snapshot.output).toStrictEqual({
          status: 'merge-unconfirmed', pullRequest: '12', pullRequestUrl: PULL_REQUEST_URL,
        });
        expect(snapshot.context.retainedFailure).toBeUndefined();
        expect(snapshot.context.childResult).toBeUndefined();
        expect(snapshot.context.mergeAction).toBe(action);
        const source = report ? workflow.playerInputs.at(-1) : workflow.scriptInputs.at(-2);
        expect(source).toMatchObject({ stateId, sourceItem });
        expect(workflow.scriptInputs.at(-1)).toMatchObject({ stateId: 'mergePullRequest', sourceItem: 'PR-6' });
        expect(workflow.scriptInputs.at(-1)?.command.split('\n').at(-1)).toBe(
          `${deliveryArgumentLine(DELIVERY.publishedHead)} '${action}'`,
        );
      } finally {
        workflow.actor.stop();
      }
    },
  );

  it('cannot reuse a retained confirmation action during actionable diagnosis, clean CODE or fix publication', async () => {
    const diagnosis = deferred<PlayerOutput>();
    const repair = deferred<JsonValue>();
    const publication = deferred<ScriptOutput>();
    const checks = deferred<ScriptOutput>();
    const workflow = createWorkflow([OPENED, ACTIONABLE, diagnosis.promise], [INSUFFICIENT_CODE, repair.promise], [
      script('checksFailed', 1), new Error('confirmation transport failed'),
      publication.promise, publication.promise, checks.promise, script('mergeRefused', 1),
    ]);
    try {
      workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
      const parked = await waitFor(workflow.actor, value => value.matches('failed'));
      expect(parked.context).toMatchObject({
        mergeAction: 'confirm-only', retainedFailure: 'fixFailed',
        childResult: { playbookId: 'code', status: 'ok', output: INSUFFICIENT_CODE },
      });
      workflow.actor.send({ type: 'BOSS_INTERRUPT', targetId: 'diagnoseChecks' });
      const expectNoOldConfirmation = () => {
        const snapshot = workflow.actor.getSnapshot();
        expect(snapshot.context.mergeAction).toBeUndefined();
        expect(snapshot.context.retainedFailure).toBeUndefined();
        const jump = { type: 'BOSS_INTERRUPT', targetId: 'mergePullRequest' } as const;
        expect(snapshot.can(jump)).toBe(false);
        workflow.actor.send(jump);
        expect(workflow.actor.getSnapshot().value).toBe(snapshot.value);
        return snapshot.context;
      };
      expect(expectNoOldConfirmation().childResult).toBeUndefined();
      diagnosis.resolve(ACTIONABLE);
      await waitFor(workflow.actor, value => value.matches('fixChecks'));
      expect(expectNoOldConfirmation()).toMatchObject({ diagnosis: ACTIONABLE.coderOutput });
      repair.resolve(CODE_COMPLETE);
      await waitFor(workflow.actor, value => value.matches('publishFix'));
      const cleanRepair = {
        diagnosis: ACTIONABLE.coderOutput,
        reviewedFixHead: CODE_COMPLETE.finalEvaluatedRevision,
        childResult: { playbookId: 'code', status: 'ok', output: CODE_COMPLETE },
      };
      expect(expectNoOldConfirmation()).toMatchObject(cleanRepair);
      workflow.actor.send({ type: 'BOSS_INTERRUPT', targetId: 'publishFix' });
      expect(workflow.actor.getSnapshot().value).toBe('publishFix');
      expect(expectNoOldConfirmation()).toMatchObject(cleanRepair);
      publication.resolve(script('fixPublished', 0));
      await waitFor(workflow.actor, value => value.matches('waitForFixChecks'));
      expect(expectNoOldConfirmation()).toMatchObject({
        ...cleanRepair,
        publishedHead: CODE_COMPLETE.finalEvaluatedRevision,
        repairHistory: [{
          publishedHead: DELIVERY.publishedHead, diagnosis: ACTIONABLE.coderOutput,
          finalEvaluatedRevision: CODE_COMPLETE.finalEvaluatedRevision,
        }],
      });
      const publicationJump = { type: 'BOSS_INTERRUPT', targetId: 'publishFix' } as const;
      const scriptsBeforeJump = [...workflow.scriptInputs];
      expect(workflow.actor.getSnapshot().can(publicationJump)).toBe(false);
      workflow.actor.send(publicationJump);
      expect(workflow.actor.getSnapshot().value).toBe('waitForFixChecks');
      expect(workflow.scriptInputs).toEqual(scriptsBeforeJump);
      checks.resolve(script('checksPassed', 0));
      const snapshot = await waitFor(workflow.actor, value => value.status === 'done' || value.matches('failed'));
      expect(snapshot.value).toBe('mergeUnconfirmed');
      expect(snapshot.context.mergeAction).toBe(DELIVERY.mergePolicy);
      expect(snapshot.context.retainedFailure).toBeUndefined();
      expect(workflow.scriptInputs.at(-1)?.command.split('\n').at(-1)).toBe(
        `${deliveryArgumentLine(CODE_COMPLETE.finalEvaluatedRevision)} '${DELIVERY.mergePolicy}'`,
      );
    } finally {
      workflow.actor.stop();
    }
  });

  it('describes stopped check diagnosis without claiming blocked checks or an open PR', () => {
    const state = prMachine.config.states.checksFailed;
    expect(state.description).toMatch(/check diagnosis.*stopped delivery/i);
    expect(state.description).toMatch(/merge.*not confirmed/i);
    expect(state.description).not.toMatch(/checks? (?:remained |remain |were |are )?blocked|(?:pull request|PR) (?:remained |remains |is |was )?open/i);
    expect(state.meta.playbook.description).toBe(state.description);
  });

  it.each(retainedFailures)('accepts a confirmed merge ahead of $name', async (fixture) => {
    let confirm!: (output: ScriptOutput) => void;
    const pendingConfirmation = new Promise<ScriptOutput>((resolve) => { confirm = resolve; });
    const workflow = createWorkflow(fixture.players, fixture.children, [...fixture.scripts, pendingConfirmation, script('localDefaultUpdated', 0)]);
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const confirming = await waitFor(workflow.actor, (value) => value.matches('mergePullRequest'));
    expect(confirming.context).toMatchObject({
      retainedFailure: fixture.retainedFailure,
      ...fixture.payload,
      mergeAction: 'confirm-only', publishedHead: DELIVERY.publishedHead,
    });
    expect(confirming.context.terminalOutput).toBeUndefined();
    expectConfirmation(workflow.scriptInputs, DELIVERY.publishedHead);
    confirm(script('merged', 0));
    const snapshot = await waitFor(workflow.actor, (value) => value.status === 'done');
    expect(snapshot.value).toBe('mergedLocalUpdated');
    expect(snapshot.output).toStrictEqual(MERGED_OUTPUT);
    expect(snapshot.context.retainedFailure).toBeUndefined();
    expect(snapshot.output).not.toHaveProperty('childResult');
    expect(snapshot.context).toMatchObject({ mergeConfirmed: true });
  });

  it.each(retainedFailures)('retains $name across a confirmation error and retry', async (fixture) => {
    const workflow = createWorkflow(fixture.players, fixture.children, [
      ...fixture.scripts, new Error('confirmation transport failed'), script('mergeRefused', 1),
    ]);
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const parked = await waitFor(workflow.actor, (value) => value.matches('failed'));
    expect(parked.context).toMatchObject({
      retainedFailure: fixture.retainedFailure,
      ...fixture.payload,
      mergeAction: 'confirm-only', publishedHead: DELIVERY.publishedHead,
      lastError: { name: 'Error', message: 'confirmation transport failed' },
    });
    expect(parked.context.terminalOutput).toBeUndefined();
    const inputsBeforeRetry = [...workflow.scriptInputs];
    workflow.actor.send({ type: 'BOSS_INTERRUPT', targetId: 'mergePullRequest' });
    const snapshot = await waitFor(workflow.actor, (value) => value.status === 'done');
    expect(snapshot.value).toBe(fixture.retainedFailure);
    expect(snapshot.output).toStrictEqual({
      status: 'not-merged', pullRequest: '12', pullRequestUrl: PULL_REQUEST_URL,
      ...(fixture.retainedFailure === 'checksFailed'
        ? { reason: 'checks-failed', coderOutput: BLOCKED.coderOutput }
        : fixture.retainedFailure === 'fixFailed'
          ? { reason: 'fix-failed', childResult: fixture.payload.childResult }
          : { reason: 'fix-not-published' }),
    });
    expect(workflow.scriptInputs.at(-1)).toEqual(inputsBeforeRetry.at(-1));
    expectConfirmation(workflow.scriptInputs, DELIVERY.publishedHead);
  });

  it('reports a merged pull request whose local default branch stayed behind', async () => {
    const workflow = createWorkflow(
      [OPENED],
      [],
      [
        script('checksPassed', 0),
        script('merged', 0),
        script('localDefaultNotUpdated', 1),
      ],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('mergedLocalNotUpdated');
    expect(snapshot.output).toStrictEqual({
      ...MERGED_OUTPUT,
      localDefaultUpdated: false,
    });
  });

  it('reports an unpublished branch with the Coder result and runs no script', async () => {
    const workflow = createWorkflow(
      [
        {
          guard: 'notPublished',
          coderOutput: 'The push was rejected: the remote branch has newer commits.',
        },
      ],
      [],
      [],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('notPublished');
    expect(snapshot.output).toStrictEqual({
      status: 'not-merged',
      reason: 'not-published',
      coderOutput: 'The push was rejected: the remote branch has newer commits.',
    });
    expect(workflow.scriptInputs).toEqual([]);
    expect(workflow.childInputs).toEqual([]);
  });

  it('fixes red checks once through CODE, republishes, waits again, and merges', async () => {
    const workflow = createWorkflow(
      [OPENED, ACTIONABLE],
      [CODE_COMPLETE],
      [
        script('checksFailed', 1),
        script('fixPublished', 0),
        script('checksPassed', 0),
        script('merged', 0),
        script('localDefaultUpdated', 0),
      ],
    );
    workflow.actor.send({
      type: 'START_PR',
      callerInput: 'Deliver the reviewed branch for issue #12.\nBranch: issue-12-fix-retry',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('mergedLocalUpdated');
    expect(snapshot.output).toStrictEqual(MERGED_OUTPUT);
    expect(invokedStates(workflow.childInputs)).toEqual([
      { stateId: 'fixChecks', sourceItem: 'PR-3' },
    ]);
    expect(workflow.childInputs[0]).toMatchObject({ stateId: 'fixChecks', sourceItem: 'PR-3', playbookId: 'code' });
    for (const relayed of [
      'Deliver the reviewed branch for issue #12.', DELIVERY.deliveryBranch,
      PULL_REQUEST_URL, DELIVERY.publishedHead, ...ACTIONABLE.coderOutput.split('\n'),
    ]) {
      expect(workflow.childInputs[0]?.text).toContain(relayed);
    }
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'publishFix', sourceItem: 'PR-4' },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
      { stateId: 'updateLocalDefault', sourceItem: 'PR-7' },
    ]);
    expect(snapshot.context).toMatchObject({
      ...DELIVERY,
      publishedHead: CODE_COMPLETE.finalEvaluatedRevision,
      originalEvaluatedRevision: DELIVERY.publishedHead,
      openingReport: OPENED.coderOutput,
      repairHistory: [{
        publishedHead: DELIVERY.publishedHead,
        diagnosis: ACTIONABLE.coderOutput,
        finalEvaluatedRevision: CODE_COMPLETE.finalEvaluatedRevision,
      }],
    });
    expect(snapshot.context.reviewedFixHead).toBe(CODE_COMPLETE.finalEvaluatedRevision);
    const firstWait = workflow.scriptInputs[0]!.command.split('\n');
    const secondWait = workflow.scriptInputs[2]!.command.split('\n');
    expect(firstWait.at(-1)).toBe(`${deliveryArgumentLine(DELIVERY.publishedHead)} '${DELIVERY.mergePolicy}'`);
    expect(secondWait.at(-1)).toBe(`${deliveryArgumentLine(CODE_COMPLETE.finalEvaluatedRevision)} '${DELIVERY.mergePolicy}'`);
    expect(firstWait.slice(0, -1)).toEqual(
      secondWait.slice(0, -1),
    );
    expect(Object.keys(workflow.scriptInputs[2]!.result)).toEqual(Object.keys(workflow.scriptInputs[0]!.result));
    expect(workflow.scriptInputs.slice(3).map(({ command }) => command.split('\n').at(-1))).toEqual([
      `${deliveryArgumentLine(CODE_COMPLETE.finalEvaluatedRevision)} '${DELIVERY.mergePolicy}'`,
      deliveryArgumentLine(CODE_COMPLETE.finalEvaluatedRevision),
    ]);
  });

  it('relays an authored CODE failure and leaves the pull request open', async () => {
    const workflow = createWorkflow(
      [OPENED, ACTIONABLE],
      [
        Object.assign(new Error('CODE failed.'), {
          result: {
            status: 'error',
            playbookId: 'code',
            error: { name: 'CodeError', message: 'review rejected the fix' },
          },
        }),
      ],
      [script('checksFailed', 1), script('mergeRefused', 1)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('fixFailed');
    expect(snapshot.output).toStrictEqual({
      status: 'not-merged',
      reason: 'fix-failed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      childResult: {
        playbookId: 'code',
        status: 'error',
        error: { name: 'CodeError', message: 'review rejected the fix' },
      },
    });
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
    ]);
    expectConfirmation(workflow.scriptInputs, DELIVERY.publishedHead);
  });

  // DR-048: CODE's `reviewFailed` is a declared failure terminal, so
  // the bridge rejects this caller's actor with the child's own public
  // result. PR recognizes the failure from that record — never from CODE's
  // output fields — and still relays the child's output.
  it('relays a CODE failure terminal delivered through the error path', async () => {
    const workflow = createWorkflow(
      [OPENED, ACTIONABLE],
      [
        Object.assign(
          new Error(
            'Child playbook code reached failure terminal reviewFailed',
          ),
          {
            result: {
              status: 'ok',
              playbookId: 'code',
              childSessionId: 'child-code-1',
              output: INSUFFICIENT_CODE,
              terminal: {
                stateId: 'reviewFailed',
                kind: 'failure',
                description: 'CODE reports the review failure.',
              },
            },
          },
        ),
      ],
      [script('checksFailed', 1), script('mergeRefused', 1)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('fixFailed');
    expect(snapshot.output).toStrictEqual({
      status: 'not-merged',
      reason: 'fix-failed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      childResult: { playbookId: 'code', status: 'ok', output: INSUFFICIENT_CODE },
    });
    expectConfirmation(workflow.scriptInputs, DELIVERY.publishedHead);
  });

  // Belt and braces: the resolved path keeps its own field check, so a child
  // whose completion still resolves the actor without proving success is
  // relayed rather than published as a fix.
  it('relays a resolved CODE result that does not prove success', async () => {
    const workflow = createWorkflow(
      [OPENED, ACTIONABLE],
      [INSUFFICIENT_CODE],
      [script('checksFailed', 1), script('mergeRefused', 1)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('fixFailed');
    expect(snapshot.output).toStrictEqual({
      status: 'not-merged',
      reason: 'fix-failed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      childResult: { playbookId: 'code', status: 'ok', output: INSUFFICIENT_CODE },
    });
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
    ]);
    expect(workflow.scriptInputs[1]?.command.split('\n').at(-1)).toBe(
      `${deliveryArgumentLine(DELIVERY.publishedHead)} 'confirm-only'`,
    );
  });

  it('reports a fix that could not be published', async () => {
    const workflow = createWorkflow(
      [OPENED, ACTIONABLE],
      [CODE_COMPLETE],
      [script('checksFailed', 1), script('fixNotPublished', 1), script('mergeRefused', 1)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('fixNotPublished');
    expect(snapshot.context.publishedHead).toBe(DELIVERY.publishedHead);
    expect(workflow.scriptInputs.some(({ stateId }) => stateId === 'waitForFixChecks')).toBe(false);
    expect(snapshot.output).toStrictEqual({
      status: 'not-merged',
      reason: 'fix-not-published',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    expectConfirmation(workflow.scriptInputs, DELIVERY.publishedHead);
  });

  it('diagnoses the newly published head and reports a blocked repair verbatim', async () => {
    const workflow = createWorkflow(
      [OPENED, ACTIONABLE, BLOCKED],
      [CODE_COMPLETE],
      [
        script('checksFailed', 1),
        script('fixPublished', 0),
        script('checksFailed', 1),
        script('mergeRefused', 1),
      ],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('checksFailed');
    expect(snapshot.output).toStrictEqual({
      status: 'not-merged',
      reason: 'checks-failed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      coderOutput: BLOCKED.coderOutput,
    });
    expect(snapshot.context.publishedHead).toBe(CODE_COMPLETE.finalEvaluatedRevision);
    expect(snapshot.context.repairHistory).toEqual([{
      publishedHead: DELIVERY.publishedHead,
      diagnosis: ACTIONABLE.coderOutput,
      finalEvaluatedRevision: CODE_COMPLETE.finalEvaluatedRevision,
    }]);
    expect(invokedStates(workflow.playerInputs)).toEqual([
      { stateId: 'openPullRequest', sourceItem: 'PR-1' },
      { stateId: 'diagnoseChecks', sourceItem: 'PR-40' },
      { stateId: 'diagnoseChecks', sourceItem: 'PR-40' },
    ]);
    expect(invokedStates(workflow.childInputs)).toEqual([
      { stateId: 'fixChecks', sourceItem: 'PR-3' },
    ]);
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'publishFix', sourceItem: 'PR-4' },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
    ]);
    expectConfirmation(workflow.scriptInputs, CODE_COMPLETE.finalEvaluatedRevision);
  });

  it('exhausts the wait-again allowance after one repeat on the same published head', async () => {
    const secondReport = `${WAIT_AGAIN.coderOutput}\nThe check is still pending after a repeat.`;
    const workflow = createWorkflow(
      [OPENED, WAIT_AGAIN, { ...WAIT_AGAIN, coderOutput: secondReport }],
      [],
      [script('checksFailed', 1), script('checksFailed', 1), script('mergeRefused', 1)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(workflow.actor, (value) => value.status === 'done');
    expect(snapshot.value).toBe('checksFailed');
    expect(snapshot.context.waitedHead).toBe(DELIVERY.publishedHead);
    expect(snapshot.output).toStrictEqual({
      status: 'not-merged', reason: 'checks-failed', pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL, coderOutput: secondReport,
    });
    expect(workflow.childInputs).toEqual([]);
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
    ]);
    expect(workflow.scriptInputs[1]).toEqual(workflow.scriptInputs[0]);
    expectConfirmation(workflow.scriptInputs, DELIVERY.publishedHead);
  });

  it('returns the Boss answer to the same diagnosis without an intervening check wait', async () => {
    const workflow = createWorkflow(
      [OPENED, { guard: 'needsBossReply', question: DIAGNOSIS_QUESTION }, BLOCKED],
      [],
      [script('checksFailed', 1), script('mergeRefused', 1)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const parked = await waitFor(workflow.actor, (value) => value.matches('awaitBossReply'));
    expect(parked.context.pendingBossQuestion).toMatchObject({
      questionId: 'diagnoseChecks', resumeStateId: 'diagnoseChecks', sourceItem: 'PR-40',
      asker: { kind: 'role', roleId: 'coder' }, question: DIAGNOSIS_QUESTION,
    });
    workflow.actor.send({ type: 'BOSS_REPLY', questionId: 'diagnoseChecks', answer: 'The integration test.' });
    const snapshot = await waitFor(workflow.actor, (value) => value.status === 'done');
    expect(snapshot.value).toBe('checksFailed');
    expect(snapshot.output).toMatchObject({ coderOutput: BLOCKED.coderOutput });
    expect(snapshot.context.pendingBossQuestion).toBeUndefined();
    expect(snapshot.context.bossReply).toBeUndefined();
    expect(workflow.playerInputs[2]).toMatchObject({
      stateId: 'diagnoseChecks', sourceItem: 'PR-40', bossReply: 'The integration test.',
      pendingBossQuestion: { question: DIAGNOSIS_QUESTION },
    });
    expect(workflow.childInputs).toEqual([]);
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
    ]);
    expectConfirmation(workflow.scriptInputs, DELIVERY.publishedHead);
  });

  it('reports a refused merge', async () => {
    const workflow = createWorkflow(
      [OPENED],
      [],
      [script('checksPassed', 0), script('mergeRefused', 1)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('mergeUnconfirmed');
    // The command ran, so the machine claims neither a merge nor its absence.
    expect(snapshot.output).toStrictEqual({
      status: 'merge-unconfirmed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    expect(invokedStates(workflow.scriptInputs)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
    ]);
  });

  it('parks for a Boss reply and resumes the publication with the answer', async () => {
    const workflow = createWorkflow(
      [
        { guard: 'needsBossReply', question: 'Which remote is the GitHub remote?' },
        OPENED,
      ],
      [],
      [
        script('checksPassed', 0),
        script('merged', 0),
        script('localDefaultUpdated', 0),
      ],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    await waitFor(workflow.actor, (value) => value.matches('awaitBossReply'));
    const parked = workflow.actor.getSnapshot();
    expect(parked.context.pendingBossQuestion).toEqual({
      questionId: 'openPullRequest',
      resumeStateId: 'openPullRequest',
      sourceItem: 'PR-1',
      asker: { kind: 'role', roleId: 'coder' },
      question: 'Which remote is the GitHub remote?',
    });
    expect(workflow.scriptInputs).toEqual([]);
    workflow.actor.send({
      type: 'BOSS_REPLY',
      questionId: 'openPullRequest',
      answer: 'Use origin.',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('mergedLocalUpdated');
    expect(snapshot.output).toStrictEqual(MERGED_OUTPUT);
    expect(invokedStates(workflow.playerInputs)).toEqual([
      { stateId: 'openPullRequest', sourceItem: 'PR-1' },
      { stateId: 'openPullRequest', sourceItem: 'PR-1' },
    ]);
    expect(workflow.playerInputs[1]?.pendingBossQuestion?.question).toBe(
      'Which remote is the GitHub remote?',
    );
    expect(workflow.playerInputs[1]?.bossReply).toBe('Use origin.');
    // The consumed question and reply do not survive the accepted outcome.
    expect(snapshot.context.pendingBossQuestion).toBeUndefined();
    expect(snapshot.context.bossReply).toBeUndefined();
  });

  it('parks recoverably on a nested-call control-plane failure', async () => {
    const workflow = createWorkflow(
      [OPENED, ACTIONABLE],
      [new Error('bridge failure')],
      [script('checksFailed', 1)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(snapshot.status).toBe('active');
    expect(snapshot.context.lastError).toMatchObject({
      name: 'Error',
      message: 'bridge failure',
    });
    expect(snapshot.context.terminalOutput).toBeUndefined();
    expect(invokedStates(workflow.scriptInputs)).toEqual([{ stateId: 'waitForChecks', sourceItem: 'PR-2' }]);
  });

  it('parks a script result that names no declared outcome', async () => {
    const workflow = createWorkflow(
      [OPENED],
      [],
      [script('checksPassed', 2)],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(snapshot.status).toBe('active');
    expect(snapshot.context.lastError).toMatchObject({
      name: 'Error',
      message: 'Malformed actor output.',
    });
    expect(snapshot.context.terminalOutput).toBeUndefined();
  });

  it('parks a Coder result that matches no available outcome', async () => {
    const workflow = createWorkflow(
      [{ guard: 'opened', pullRequest: '12' } as unknown as PlayerOutput],
      [],
      [],
    );
    workflow.actor.send({ type: 'START_PR', callerInput: 'Deliver it.' });
    const snapshot = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(snapshot.status).toBe('active');
    expect(snapshot.context.lastError).toMatchObject({
      name: 'Error',
      message: 'Malformed actor output.',
    });
    expect(workflow.scriptInputs).toEqual([]);
  });
});
