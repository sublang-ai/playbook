// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, it } from 'vitest';

import { ACCEPTED_OUTCOME_ACTION_TYPE } from '../../../src/accepted-outcome.js';
import {
  devMachine,
  type DevChildPlaybookId,
  type DevContext,
  type JsonValue,
  type PlaybookInput,
  type PlayerInput,
  type PlayerOutput,
} from '../../dev/playbooks/dev/dev.playbook/dev.fsm.js';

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
  context: DevContext;
  event: unknown;
}

const DECIDE_COMMIT = '1'.repeat(40);
const DESIGN_REVISION = '2'.repeat(64);
const CODE_COMMIT = '3'.repeat(40);
const IMPLEMENTATION_REVISION = '4'.repeat(64);
const BASE_REVISION = '5'.repeat(40);

const CODE_COMPLETE = {
  status: 'complete',
  lastCodeCommit: CODE_COMMIT,
  finalEvaluatedRevision: IMPLEMENTATION_REVISION,
  allReviewsPassed: true,
} as const;

const DECIDE_COMPLETE = {
  decideCommit: DECIDE_COMMIT,
  evaluatedRevision: DESIGN_REVISION,
  status: 'complete',
} as const;

// BRANCH's canonical success output (DR-050): `baseRevision` is the
// unchanged receipt's observed HEAD, injected by BRANCH's own reconciler.
const BRANCH_COMPLETE = {
  status: 'branched',
  branch: 'issue-12-flaky-retry',
  baseRevision: BASE_REVISION,
  issueSummary: 'Issue #12: the retry loops forever on a closed socket.',
} as const;

const PR_COMPLETE = {
  status: 'merged',
  pullRequest: '34',
  pullRequestUrl: 'https://github.com/example/repo/pull/34',
  localDefaultUpdated: true,
} as const;

const PR_NOT_MERGED = {
  status: 'not-merged',
  reason: 'checks-failed',
  pullRequest: '34',
  pullRequestUrl: 'https://github.com/example/repo/pull/34',
} as const;

const IMPLEMENTATION_REQUIREMENT =
  '> Implementation requirement: Create or continue an IR for this change, even for a single task.';
const DELIVERY_USE =
  '> Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.';
const DESIGN_USE =
  '> Use: The decision will guide implementation. Corrections whose intent is already settled can go in the first implementation task. A missing, wrong or contradictory decision blocks implementation.';

const CONTEXT: DevContext = {
  runResults: '',
  developmentRequest: 'Plan the request.',
  discussionContext: '',
  planningResult: 'Proceed with code.',
  decideCommit: DECIDE_COMMIT,
  evaluatedRevision: DESIGN_REVISION,
};

const PULL_REQUEST_CONTEXT: DevContext = {
  ...CONTEXT,
  pullRequestPath: 'code',
  branch: BRANCH_COMPLETE.branch,
  baseRevision: BRANCH_COMPLETE.baseRevision,
  issueSummary: BRANCH_COMPLETE.issueSummary,
};

const DECIDE_PULL_REQUEST_CONTEXT: DevContext = {
  ...PULL_REQUEST_CONTEXT,
  pullRequestPath: 'decide-then-code',
};

const done = (output: unknown) => ({
  type: 'xstate.done.actor.worker',
  output,
});

const authoredFailure = (playbookId: DevChildPlaybookId) =>
  Object.assign(new Error(`${playbookId} aborted.`), {
    result: { status: 'aborted', playbookId },
  });

// DR-048: a child that completed at its own authored failure terminal is
// rejected by the bridge with its public result carrying the terminal record.
const failureTerminal = (
  playbookId: DevChildPlaybookId,
  stateId: string,
  output: JsonValue,
) =>
  Object.assign(
    new Error(`Child playbook ${playbookId} reached failure terminal ${stateId}`),
    {
      result: {
        status: 'ok',
        playbookId,
        childSessionId: `child-${playbookId}-1`,
        output,
        terminal: {
          stateId,
          kind: 'failure',
          description: `${playbookId.toUpperCase()} reports ${stateId}.`,
        },
      },
    },
  );

const pendingContext: DevContext = {
  ...CONTEXT,
  pendingBossQuestion: {
    questionId: 'planAnalysis',
    resumeStateId: 'planAnalysis',
    sourceItem: 'DEV-1',
    asker: { kind: 'role', roleId: 'analyst' },
    question: 'Which scope?',
  },
};

const codeCallFixtures = (
  onDoneKey: string,
  onErrorKey: string,
  pullRequestContext: DevContext,
): Record<string, readonly TransitionFixture[]> => ({
  [onDoneKey]: [
    {
      guard: 'codeSucceededOnPullRequestPath',
      target: 'openPullRequest',
      context: pullRequestContext,
      event: done(CODE_COMPLETE),
    },
    {
      guard: 'codeSucceededOnPlainPath',
      target: 'done',
      context: CONTEXT,
      event: done(CODE_COMPLETE),
    },
    {
      guard: '<fallback>',
      target: 'reportedChildFailure',
      context: CONTEXT,
      event: done({
        status: 'review-failed',
        lastCodeCommit: CODE_COMMIT,
        error: { name: 'Error', message: 'unsettled findings' },
      }),
    },
  ],
  [onErrorKey]: [
    {
      guard: 'authoredCodeResult',
      target: 'reportedChildFailure',
      context: CONTEXT,
      event: { type: 'xstate.error.actor.code', error: authoredFailure('code') },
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
});

const transitionFixtures: Record<string, readonly TransitionFixture[]> = {
  'planAnalysis.invoke.onDone': [
    {
      guard: 'needsBossReplyWithQuestion',
      target: 'awaitBossReply',
      context: CONTEXT,
      event: done({ guard: 'needsBossReply', question: 'Which scope?' }),
    },
    {
      // A Boss question without question text cannot be presented, so it
      // parks as malformed output instead of suspending.
      guard: 'needsBossReplyWithoutQuestion',
      target: 'failed',
      context: CONTEXT,
      event: done({ guard: 'needsBossReply' }),
    },
    {
      guard: 'discussionCompleteAfterBossReply',
      target: 'discussionComplete',
      context: { ...pendingContext, bossReply: 'Thanks, stop here.' },
      event: done({ guard: 'discussionComplete' }),
    },
    {
      guard: 'codePlanned',
      target: 'callCode',
      context: CONTEXT,
      event: done({ guard: 'code', planningResult: 'Proceed with code.' }),
    },
    {
      guard: 'decideThenCodePlanned',
      target: 'callDecide',
      context: CONTEXT,
      event: done({
        guard: 'decideThenCode',
        planningResult: 'Decide the design first.',
      }),
    },
    {
      guard: 'codeViaPullRequestPlanned',
      target: 'createBranch',
      context: CONTEXT,
      event: done({
        guard: 'codeViaPullRequest',
        planningResult: 'Fix issue #12 through a pull request.',
      }),
    },
    {
      guard: 'decideThenCodeViaPullRequestPlanned',
      target: 'createBranch',
      context: CONTEXT,
      event: done({
        guard: 'decideThenCodeViaPullRequest',
        planningResult: 'Decide the design, then deliver issue #12 through a pull request.',
      }),
    },
    {
      // Discussion complete without a preceding Boss reply is unavailable
      // and must fall through to the malformed-output park.
      guard: '<fallback>',
      target: 'failed',
      context: CONTEXT,
      event: done({ guard: 'discussionComplete' }),
    },
  ],
  'awaitBossReply.on.BOSS_REPLY': [
    {
      guard: 'emptyBossReply',
      target: 'failed',
      context: pendingContext,
      event: { type: 'BOSS_REPLY', questionId: 'planAnalysis', answer: '  ' },
    },
    {
      // The resume arm's guard is an inline function of the machine config.
      guard: '<inline>',
      target: '#planAnalysis',
      context: pendingContext,
      event: {
        type: 'BOSS_REPLY',
        questionId: 'planAnalysis',
        answer: 'Use the narrow scope.',
      },
    },
  ],
  'createBranch.invoke.onDone': [
    {
      guard: 'branchSucceededForCode',
      target: 'callCode',
      context: { ...CONTEXT, pullRequestPath: 'code' },
      event: done(BRANCH_COMPLETE),
    },
    {
      guard: 'branchSucceededForDecide',
      target: 'callDecide',
      context: { ...CONTEXT, pullRequestPath: 'decide-then-code' },
      event: done(BRANCH_COMPLETE),
    },
    {
      // A branch result missing a consumed field is insufficient for either
      // path: DEV never substitutes an empty default.
      guard: '<fallback>',
      target: 'reportedChildFailure',
      context: { ...CONTEXT, pullRequestPath: 'code' },
      event: done({
        status: 'branched',
        branch: 'issue-12-flaky-retry',
        baseRevision: BASE_REVISION,
      }),
    },
  ],
  'createBranch.invoke.onError': [
    {
      guard: 'authoredBranchResult',
      target: 'reportedChildFailure',
      context: PULL_REQUEST_CONTEXT,
      event: {
        type: 'xstate.error.actor.branch',
        error: authoredFailure('branch'),
      },
    },
    {
      guard: '<fallback>',
      target: 'failed',
      context: PULL_REQUEST_CONTEXT,
      event: {
        type: 'xstate.error.actor.branch',
        error: new Error('control-plane failure'),
      },
    },
  ],
  ...codeCallFixtures(
    'callCode.invoke.onDone',
    'callCode.invoke.onError',
    PULL_REQUEST_CONTEXT,
  ),
  'callDecide.invoke.onDone': [
    {
      guard: 'decideSucceeded',
      target: 'callCodeAfterDecide',
      context: CONTEXT,
      event: done(DECIDE_COMPLETE),
    },
    {
      guard: '<fallback>',
      target: 'reportedChildFailure',
      context: CONTEXT,
      event: done({ noUnsettledFindings: true }),
    },
  ],
  'callDecide.invoke.onError': [
    {
      guard: 'authoredDecideResult',
      target: 'reportedChildFailure',
      context: CONTEXT,
      event: {
        type: 'xstate.error.actor.decide',
        error: authoredFailure('decide'),
      },
    },
    {
      guard: '<fallback>',
      target: 'failed',
      context: CONTEXT,
      event: {
        type: 'xstate.error.actor.decide',
        error: new Error('control-plane failure'),
      },
    },
  ],
  ...codeCallFixtures(
    'callCodeAfterDecide.invoke.onDone',
    'callCodeAfterDecide.invoke.onError',
    DECIDE_PULL_REQUEST_CONTEXT,
  ),
  'openPullRequest.invoke.onDone': [
    {
      guard: 'prSucceeded',
      target: 'done',
      context: PULL_REQUEST_CONTEXT,
      event: done(PR_COMPLETE),
    },
    {
      guard: '<fallback>',
      target: 'reportedChildFailure',
      context: PULL_REQUEST_CONTEXT,
      event: done(PR_NOT_MERGED),
    },
  ],
  'openPullRequest.invoke.onError': [
    {
      guard: 'authoredPrResult',
      target: 'reportedChildFailure',
      context: PULL_REQUEST_CONTEXT,
      event: {
        type: 'xstate.error.actor.pr',
        error: failureTerminal('pr', 'checksFailed', PR_NOT_MERGED),
      },
    },
    {
      guard: '<fallback>',
      target: 'failed',
      context: PULL_REQUEST_CONTEXT,
      event: {
        type: 'xstate.error.actor.pr',
        error: new Error('control-plane failure'),
      },
    },
  ],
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

function createWorkflow(
  playerOutputs: readonly PlayerOutput[],
  childOutputs: readonly (JsonValue | Error | undefined)[],
) {
  const pendingPlayers = [...playerOutputs];
  const pendingChildren = [...childOutputs];
  const playerInputs: PlayerInput[] = [];
  const childInputs: PlaybookInput[] = [];
  const visited: string[] = [];
  const machine = devMachine.provide({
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
    },
  });
  const actor = createActor(machine, { input: {} });
  actor.subscribe((snapshot) => {
    const value = String(snapshot.value);
    if (visited.at(-1) !== value) visited.push(value);
  });
  actor.start();
  return { actor, playerInputs, childInputs, visited };
}

describe('DEV FSM transition coverage', () => {
  it('has one load-bearing fixture for every ordered transition arm', () => {
    const states = (devMachine as unknown as {
      config: { states: Record<string, RawState> };
    }).config.states;
    const actual = orderedTransitions(states);
    expect([...actual.keys()]).toEqual(Object.keys(transitionFixtures));

    const guards = devMachine.implementations.guards as unknown as Record<
      string,
      (
        args: { context: DevContext; event: unknown },
        params: unknown,
      ) => boolean
    >;
    for (const [location, fixtures] of Object.entries(transitionFixtures)) {
      const arms = actual.get(location) ?? [];
      expect(
        arms.map((arm) => ({ guard: guardName(arm.guard), target: arm.target })),
        location,
      ).toEqual(
        fixtures.map(({ guard, target }) => ({
          guard: guard === '<fallback>' ? undefined : guard,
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

  // On a pull-request path the `pr` call consumes the exact final evaluated
  // revision, so a CODE success that omits it proves neither the plain nor
  // the pull-request completion: both success guards stay false. CODE's
  // catalog success interface requires that revision on every path
  // (DR-066), so the plain path no longer accepts its absence either.
  it('never completes a pull-request path from a CODE result without the evaluated revision', () => {
    const guards = devMachine.implementations.guards as unknown as Record<
      string,
      (args: { context: DevContext; event: unknown }, params: unknown) => boolean
    >;
    const event = done({
      status: 'complete',
      lastCodeCommit: CODE_COMMIT,
      allReviewsPassed: true,
    });
    expect(
      guards.codeSucceededOnPullRequestPath(
        { context: PULL_REQUEST_CONTEXT, event },
        undefined,
      ),
    ).toBe(false);
    expect(
      guards.codeSucceededOnPlainPath(
        { context: PULL_REQUEST_CONTEXT, event },
        undefined,
      ),
    ).toBe(false);
    expect(
      guards.codeSucceededOnPlainPath({ context: CONTEXT, event }, undefined),
    ).toBe(false);
    // Positive controls: the complete CODE result proves each path's success.
    expect(
      guards.codeSucceededOnPullRequestPath(
        { context: PULL_REQUEST_CONTEXT, event: done(CODE_COMPLETE) },
        undefined,
      ),
    ).toBe(true);
    expect(
      guards.codeSucceededOnPlainPath(
        { context: CONTEXT, event: done(CODE_COMPLETE) },
        undefined,
      ),
    ).toBe(true);
  });

  it('marks exactly the six accepted governed outcomes with stable identities', () => {
    const states = (devMachine as unknown as {
      config: { states: Record<string, RawState> };
    }).config.states;
    const onDone = states.planAnalysis?.invoke?.onDone;
    expect(Array.isArray(onDone)).toBe(true);
    const arms = onDone as readonly RawTransition[];
    expect(arms).toHaveLength(8);
    // The question-less Boss question (index 1) and the fallback accept no
    // outcome; every other arm carries exactly its own marker.
    expect(
      arms.filter((_, index) => index !== 1 && index !== arms.length - 1)
        .map((arm) => acceptedOutcomeMarkers(arm)),
    ).toEqual(
      [
        {
          source: 'planAnalysis',
          target: 'awaitBossReply',
          acceptedOutcome: 'needsBossReply',
        },
        {
          source: 'planAnalysis',
          target: 'discussionComplete',
          acceptedOutcome: 'discussionComplete',
        },
        {
          source: 'planAnalysis',
          target: 'callCode',
          acceptedOutcome: 'code',
        },
        {
          source: 'planAnalysis',
          target: 'callDecide',
          acceptedOutcome: 'decideThenCode',
        },
        {
          source: 'planAnalysis',
          target: 'createBranch',
          acceptedOutcome: 'codeViaPullRequest',
        },
        {
          source: 'planAnalysis',
          target: 'createBranch',
          acceptedOutcome: 'decideThenCodeViaPullRequest',
        },
      ].map((marker) => [marker]),
    );
    expect(acceptedOutcomeMarkers(arms[1]!)).toEqual([]);
    expect(acceptedOutcomeMarkers(arms.at(-1)!)).toEqual([]);
    for (const stateId of [
      'createBranch',
      'callCode',
      'callDecide',
      'callCodeAfterDecide',
      'openPullRequest',
    ]) {
      const invoke = states[stateId]?.invoke;
      const armList = (value: unknown): readonly RawTransition[] =>
        value === undefined
          ? []
          : ((Array.isArray(value) ? value : [value]) as RawTransition[]);
      for (const arm of [...armList(invoke?.onDone), ...armList(invoke?.onError)]) {
        expect(acceptedOutcomeMarkers(arm), stateId).toEqual([]);
      }
    }
  });

  it.each(([
    {
      name: 'code',
      plainGuard: 'code',
      deliveryGuard: 'codeViaPullRequest',
      request: 'Add one retry for transport errors.',
      planningLines: [
        'Existing retry decisions settle this one-task change.',
        'Deliver to github.com/example/repo with main as the default base.',
      ],
      implementationStates: ['callCode'],
      implementationChildren: ['code'],
      implementationResults: [CODE_COMPLETE],
      prResult: PR_COMPLETE,
      branchResult: {
        status: 'branched',
        branch: 'retry-closed-sockets',
        baseRevision: 'a'.repeat(40),
        issueSummary: 'One retry for closed sockets.',
      },
    },
    {
      name: 'decide then code',
      plainGuard: 'decideThenCode',
      deliveryGuard: 'decideThenCodeViaPullRequest',
      request: 'Resolve the retry policy in issue #12.',
      planningLines: [
        'DECIDE must settle whether the retry limit is per socket or per operation.',
        'Deliver to github.com/example/repo with main as the default base.',
        'The final issue comment excludes non-transient failures.',
        'Tentative branch, base, and implementation IDs: retry-first, base-first, code-first.',
        'Prior design and evaluated revision: decide-first, rev-first.',
      ],
      implementationStates: ['callDecide', 'callCodeAfterDecide'],
      implementationChildren: ['decide', 'code'],
      implementationResults: [DECIDE_COMPLETE, CODE_COMPLETE],
      prResult: { ...PR_COMPLETE, localDefaultUpdated: false },
      branchResult: BRANCH_COMPLETE,
    },
  ] as const).flatMap((route) => (['branched', 'continued'] as const).map((status) => ({
    ...route,
    status,
    request: status === 'continued' ? `Finish the delivery on branch feature/retry. ${route.request}` : route.request,
    planningLines: [
      ...route.planningLines,
      ...(status === 'continued' ? ['Continue feature/retry; earlier retry commits are in scope.'] : []),
    ],
    branchResult: { ...route.branchResult, status, ...(status === 'continued' ? { branch: 'feature/retry' } : {}) },
  }))))('shares the $name calls across plain and PR routes after BRANCH $status', async ({
    plainGuard,
    deliveryGuard,
    request,
    planningLines,
    implementationStates,
    implementationChildren,
    implementationResults,
    prResult,
    branchResult,
  }) => {
    const question = 'Limit the work to closed sockets or include every transport error?';
    const answer = 'Limit it to closed sockets.';
    const planningResult = planningLines.join('\n');
    // Keep the request, discussion, and note identical to isolate the edge
    // from which each implementation state was entered.
    const plain = createWorkflow(
      [{ guard: 'needsBossReply', question }, { guard: plainGuard, planningResult }],
      implementationResults,
    );
    const delivery = createWorkflow(
      [{ guard: 'needsBossReply', question }, { guard: deliveryGuard, planningResult }],
      [branchResult, ...implementationResults, prResult],
    );

    for (const workflow of [plain, delivery]) {
      workflow.actor.send({ type: 'START_DEV', developmentRequest: request });
      await waitFor(workflow.actor, (value) => value.matches('awaitBossReply'));
      expect(workflow.childInputs).toEqual([]);
      workflow.actor.send({ type: 'BOSS_REPLY', questionId: 'planAnalysis', answer });
      await waitFor(workflow.actor, (value) => value.status === 'done');
    }

    const planningStates = ['ready', 'planAnalysis', 'awaitBossReply', 'planAnalysis'];
    expect(plain.visited).toEqual([...planningStates, ...implementationStates, 'done']);
    expect(delivery.visited).toEqual([
      ...planningStates,
      'createBranch',
      ...implementationStates,
      'openPullRequest',
      'done',
    ]);
    expect(plain.actor.getSnapshot().output).toEqual({
      status: 'complete',
      childPlaybookId: 'code',
      childOutput: CODE_COMPLETE,
    });
    expect(delivery.actor.getSnapshot().output).toEqual({
      status: 'complete',
      childPlaybookId: 'pr',
      childOutput: prResult,
    });
    expect(plain.childInputs.map(({ playbookId }) => playbookId)).toEqual(
      implementationChildren,
    );
    const quotedPlanningResult = [
      `> Planning result: ${planningLines[0]}`,
      ...planningLines.slice(1).map((line) => `> ${line}`),
    ];
    const planningRelay = [
      `> Original request: ${request}`,
      `> Prior discussion: Analyst question: ${question}`,
      `> Boss reply: ${answer}`,
      ...quotedPlanningResult,
    ];
    expect(delivery.childInputs[0]).toEqual({
      stateId: 'createBranch',
      sourceItem: 'DEV-5',
      playbookId: 'branch',
      text: planningRelay.join('\n'),
    });

    const code = plain.childInputs.at(-1);
    const needsDecision = plainGuard === 'decideThenCode';
    const designScope = needsDecision
      ? ` Include the decision commit ${DECIDE_COMMIT} and its review fixes through ${DESIGN_REVISION}.`
      : '';
    const plainScope = `> Delivery scope: The entire authorized change.${designScope}`;
    const pullRequestScope = '> Delivery scope: The entire authorized change. For this pull request, include the full change ' +
      'from the merge base with the planned target through the candidate, including authorized commits already ' +
      `present at branch entry (${branchResult.baseRevision}).${designScope}`;
    if (needsDecision) {
      expect(plain.childInputs[0]).toEqual({
        stateId: 'callDecide',
        sourceItem: 'DEV-3',
        playbookId: 'decide',
        text: [...planningRelay, DESIGN_USE].join('\n'),
      });
      expect(delivery.childInputs[1]).toEqual(plain.childInputs[0]);
    }
    expect(code).toEqual({
      stateId: needsDecision ? 'callCodeAfterDecide' : 'callCode',
      sourceItem: needsDecision ? 'DEV-4' : 'DEV-2',
      playbookId: 'code',
      text: [
        ...planningRelay,
        ...(needsDecision
          ? [`> DECIDE commit: ${DECIDE_COMMIT}`, `> Evaluated revision: ${DESIGN_REVISION}`]
          : []),
        plainScope,
        IMPLEMENTATION_REQUIREMENT,
        DELIVERY_USE,
      ].join('\n'),
    });
    expect(delivery.childInputs.at(-2)).toEqual({
      ...code,
      text: code?.text.replace(plainScope, pullRequestScope),
    });

    expect(delivery.childInputs.at(-1)).toEqual({
      stateId: 'openPullRequest',
      sourceItem: 'DEV-6',
      playbookId: 'pr',
      text: [
        ...planningRelay,
        `> Issue summary: ${branchResult.issueSummary}`,
        `> Branch: ${branchResult.branch}`,
        `> Base revision: ${branchResult.baseRevision}`,
        pullRequestScope,
        `> CODE commit: ${CODE_COMMIT}`,
        '> CODE review: passed',
        `> Evaluated revision: ${IMPLEMENTATION_REVISION}`,
      ].join('\n'),
    });
  });

  it('relays an authored BRANCH failure and starts no later child', async () => {
    const workflow = createWorkflow(
      [
        {
          guard: 'codeViaPullRequest',
          planningResult: 'Fix issue #12 through a pull request.',
        },
      ],
      [
        Object.assign(new Error('BRANCH failed.'), {
          result: {
            status: 'error',
            playbookId: 'branch',
            error: {
              name: 'BranchError',
              message: 'branch issue-12-flaky-retry already exists',
            },
          },
        }),
      ],
    );
    workflow.actor.send({ type: 'START_DEV', developmentRequest: 'Fix #12.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: {
        playbookId: 'branch',
        status: 'error',
        error: {
          name: 'BranchError',
          message: 'branch issue-12-flaky-retry already exists',
        },
      },
    });
    expect(workflow.childInputs.map(({ playbookId }) => playbookId)).toEqual([
      'branch',
    ]);
  });

  // DR-048: BRANCH's `refused` is a declared failure terminal, so the bridge
  // rejects the caller's actor with the child's own result and DEV relays
  // that output through its error-path arm.
  it('relays a BRANCH refusal terminal with its output', async () => {
    const refused = {
      status: 'refused',
      coderOutput: 'The delivery remote points to a different GitHub repository. No branch was created.',
    };
    const workflow = createWorkflow(
      [
        {
          guard: 'codeViaPullRequest',
          planningResult: 'Fix issue #12 through a pull request.',
        },
      ],
      [failureTerminal('branch', 'refused', refused)],
    );
    workflow.actor.send({ type: 'START_DEV', developmentRequest: 'Fix #12.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'branch', status: 'ok', output: refused },
    });
    expect(workflow.childInputs).toHaveLength(1);
  });

  it.each(([
    { defect: 'omits a consumed field', output: {
      status: 'branched', branch: 'issue-12-flaky-retry', baseRevision: BASE_REVISION,
    } },
    { defect: 'has a short base revision', output: { ...BRANCH_COMPLETE, baseRevision: 'abc123' } },
    { defect: 'has an uppercase base revision', output: {
      ...BRANCH_COMPLETE, baseRevision: 'A'.repeat(40),
    } },
    { defect: 'has an extra output field', output: { ...BRANCH_COMPLETE, coderOutput: 'Continue this branch.' } },
    { defect: 'has a blank branch', output: { ...BRANCH_COMPLETE, branch: ' ' } },
    { defect: 'has a blank summary', output: { ...BRANCH_COMPLETE, issueSummary: ' ' } },
  ]).flatMap((fixture) => (['branched', 'continued'] as const).flatMap((status) =>
    (['codeViaPullRequest', 'decideThenCodeViaPullRequest'] as const).map((guard) => ({
      ...fixture, status, guard,
      output: { ...fixture.output, status },
    })),
  )))('relays BRANCH $status that $defect on $guard', async ({ output, guard }) => {
    const workflow = createWorkflow(
      [
        {
          guard,
          planningResult: 'A DR is required before issue #12 is delivered.',
        },
      ],
      [output],
    );
    workflow.actor.send({ type: 'START_DEV', developmentRequest: 'Fix #12.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'branch', status: 'ok', output },
    });
    expect(workflow.childInputs).toHaveLength(1);
    expect(snapshot.context.branch).toBeUndefined();
    expect(snapshot.context.baseRevision).toBeUndefined();
    expect(snapshot.context.issueSummary).toBeUndefined();
  });

  it('relays a PR failure terminal after branch and code succeeded', async () => {
    const workflow = createWorkflow(
      [
        {
          guard: 'codeViaPullRequest',
          planningResult: 'Fix issue #12 through a pull request.',
        },
      ],
      [
        BRANCH_COMPLETE,
        CODE_COMPLETE,
        failureTerminal('pr', 'checksFailed', PR_NOT_MERGED),
      ],
    );
    workflow.actor.send({ type: 'START_DEV', developmentRequest: 'Fix #12.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'pr', status: 'ok', output: PR_NOT_MERGED },
    });
    expect(workflow.childInputs.map(({ playbookId }) => playbookId)).toEqual([
      'branch',
      'code',
      'pr',
    ]);
  });

  it.each([
    ['an unmerged PR', PR_NOT_MERGED],
    ['a merge without a PR number', { ...PR_COMPLETE, pullRequest: '' }],
    ['a merge without a URL', { ...PR_COMPLETE, pullRequestUrl: '' }],
    [
      'a merge without a local update result',
      { status: 'merged', pullRequest: '34', pullRequestUrl: PR_COMPLETE.pullRequestUrl },
    ],
  ] as const)('relays a resolved PR result reporting %s', async (_, insufficient) => {
    const workflow = createWorkflow(
      [{ guard: 'codeViaPullRequest', planningResult: 'Deliver to github.com/example/repo on main.' }],
      [BRANCH_COMPLETE, CODE_COMPLETE, insufficient],
    );
    workflow.actor.send({ type: 'START_DEV', developmentRequest: 'Fix the retry.' });
    const snapshot = await waitFor(workflow.actor, (value) => value.status === 'done');
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'pr', status: 'ok', output: insufficient },
    });
    expect(workflow.childInputs.map(({ playbookId }) => playbookId)).toEqual([
      'branch',
      'code',
      'pr',
    ]);
  });

  it('relays a CODE success without the evaluated revision on a pull-request path', async () => {
    const incomplete = {
      status: 'complete',
      lastCodeCommit: CODE_COMMIT,
      allReviewsPassed: true,
    };
    const workflow = createWorkflow(
      [
        {
          guard: 'codeViaPullRequest',
          planningResult: 'Fix issue #12 through a pull request.',
        },
      ],
      [BRANCH_COMPLETE, incomplete],
    );
    workflow.actor.send({ type: 'START_DEV', developmentRequest: 'Fix #12.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'code', status: 'ok', output: incomplete },
    });
    expect(workflow.childInputs.map(({ playbookId }) => playbookId)).toEqual([
      'branch',
      'code',
    ]);
  });

  it('parks recoverably on a BRANCH control-plane failure', async () => {
    const workflow = createWorkflow(
      [
        {
          guard: 'codeViaPullRequest',
          planningResult: 'Fix issue #12 through a pull request.',
        },
      ],
      [new Error('bridge failure')],
    );
    workflow.actor.send({ type: 'START_DEV', developmentRequest: 'Fix #12.' });
    const snapshot = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(snapshot.status).toBe('active');
    expect(snapshot.context.lastError).toMatchObject({
      name: 'Error',
      message: 'bridge failure',
    });
    expect(snapshot.context.completion).toBeUndefined();
  });

  it('parks for a Boss reply and completes the discussion after it', async () => {
    const workflow = createWorkflow(
      [
        { guard: 'needsBossReply', question: 'Is a DR wanted here?' },
        { guard: 'discussionComplete' },
      ],
      [],
    );
    workflow.actor.send({
      type: 'START_DEV',
      developmentRequest: 'Should we redesign the trace?',
    });
    await waitFor(workflow.actor, (value) => value.matches('awaitBossReply'));
    workflow.actor.send({
      type: 'BOSS_REPLY',
      questionId: 'planAnalysis',
      answer: 'No repository work for now.',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('discussionComplete');
    expect(snapshot.output).toEqual({ status: 'discussion-complete' });
    expect(workflow.playerInputs[1]?.pendingBossQuestion?.question).toBe(
      'Is a DR wanted here?',
    );
    expect(workflow.playerInputs[1]?.bossReply).toBe(
      'No repository work for now.',
    );
    expect(workflow.childInputs).toEqual([]);
  });

  it('relays consumed Q&A as discussion context in the child call', async () => {
    const workflow = createWorkflow(
      [
        { guard: 'needsBossReply', question: 'Narrow or broad?' },
        { guard: 'code', planningResult: 'Implement the narrow fix.' },
      ],
      [CODE_COMPLETE],
    );
    workflow.actor.send({
      type: 'START_DEV',
      developmentRequest: 'Fix the flaky retry.',
    });
    await waitFor(workflow.actor, (value) => value.matches('awaitBossReply'));
    workflow.actor.send({ type: 'BOSS_REPLY', answer: 'Narrow.' });
    await waitFor(workflow.actor, (value) => value.status === 'done');
    expect(workflow.childInputs[0]?.text).toBe(
      [
        '> Original request: Fix the flaky retry.',
        '> Prior discussion: Analyst question: Narrow or broad?',
        '> Boss reply: Narrow.',
        '> Planning result: Implement the narrow fix.',
        '> Delivery scope: The entire authorized change.',
        IMPLEMENTATION_REQUIREMENT,
        DELIVERY_USE,
      ].join('\n'),
    );
  });

  it('relays consumed Q&A into the branch call but not the pr call', async () => {
    const workflow = createWorkflow(
      [
        { guard: 'needsBossReply', question: 'Which issue?' },
        {
          guard: 'codeViaPullRequest',
          planningResult: 'Deliver issue #12 through a pull request.',
        },
      ],
      [BRANCH_COMPLETE, CODE_COMPLETE, PR_COMPLETE],
    );
    workflow.actor.send({
      type: 'START_DEV',
      developmentRequest: 'Fix the retry issue.',
    });
    await waitFor(workflow.actor, (value) => value.matches('awaitBossReply'));
    workflow.actor.send({ type: 'BOSS_REPLY', answer: 'Issue #12.' });
    await waitFor(workflow.actor, (value) => value.status === 'done');
    expect(workflow.childInputs[0]?.text).toBe(
      [
        '> Original request: Fix the retry issue.',
        '> Prior discussion: Analyst question: Which issue?',
        '> Boss reply: Issue #12.',
        '> Planning result: Deliver issue #12 through a pull request.',
      ].join('\n'),
    );
    expect(workflow.childInputs[2]?.text).toBe(
      [
        '> Original request: Fix the retry issue.',
        '> Prior discussion: Analyst question: Which issue?',
        '> Boss reply: Issue #12.',
        '> Planning result: Deliver issue #12 through a pull request.',
        '> Issue summary: Issue #12: the retry loops forever on a closed socket.',
        '> Branch: issue-12-flaky-retry',
        `> Base revision: ${BASE_REVISION}`,
        '> Delivery scope: The entire authorized change. For this pull request, include the full change ' +
          'from the merge base with the planned target through the candidate, including authorized commits already ' +
          `present at branch entry (${BASE_REVISION}).`,
        `> CODE commit: ${CODE_COMMIT}`,
        '> CODE review: passed',
        `> Evaluated revision: ${IMPLEMENTATION_REVISION}`,
      ].join('\n'),
    );
  });

  // DR-048: CODE's `reviewFailed` is a declared failure terminal, so
  // the bridge rejects this caller's actor with the child's own public
  // result. DEV recognizes the failure from that record — never from CODE's
  // output fields — and still relays the child's output.
  it('relays a terminal CODE result that does not prove success', async () => {
    const insufficient = {
      status: 'review-failed',
      lastCodeCommit: CODE_COMMIT,
      error: { name: 'Error', message: 'unsettled findings' },
    };
    const workflow = createWorkflow(
      [{ guard: 'code', planningResult: 'Proceed with code.' }],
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
              output: insufficient,
              terminal: {
                stateId: 'reviewFailed',
                kind: 'failure',
                description: 'CODE reports the review failure.',
              },
            },
          },
        ),
      ],
    );
    workflow.actor.send({
      type: 'START_DEV',
      developmentRequest: 'Implement it.',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'code', status: 'ok', output: insufficient },
    });
  });

  // Belt and braces: the resolved path keeps its own field check, so a child
  // whose completion still resolves the actor — an artifact declaring no
  // terminal kind, or a success terminal reached with an output that does
  // not prove success — is relayed rather than accepted as complete.
  it('relays a resolved CODE result that does not prove success', async () => {
    const insufficient = {
      status: 'review-failed',
      lastCodeCommit: CODE_COMMIT,
      error: { name: 'Error', message: 'unsettled findings' },
    };
    const workflow = createWorkflow(
      [{ guard: 'code', planningResult: 'Proceed with code.' }],
      [insufficient],
    );
    workflow.actor.send({
      type: 'START_DEV',
      developmentRequest: 'Implement it.',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'code', status: 'ok', output: insufficient },
    });
  });

  it('relays an authored DECIDE failure and starts no later child', async () => {
    const workflow = createWorkflow(
      [{ guard: 'decideThenCode', planningResult: 'A DR is required.' }],
      [
        Object.assign(new Error('DECIDE failed.'), {
          result: {
            status: 'error',
            playbookId: 'decide',
            error: { name: 'DecideError', message: 'review rejected' },
          },
        }),
      ],
    );
    workflow.actor.send({
      type: 'START_DEV',
      developmentRequest: 'Introduce a new workflow.',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('reportedChildFailure');
    expect(snapshot.output).toEqual({
      status: 'child-failed',
      childResult: {
        playbookId: 'decide',
        status: 'error',
        error: { name: 'DecideError', message: 'review rejected' },
      },
    });
    expect(workflow.childInputs).toHaveLength(1);
  });

  it('parks recoverably on a nested-call control-plane failure', async () => {
    const workflow = createWorkflow(
      [{ guard: 'code', planningResult: 'Proceed with code.' }],
      [new Error('bridge failure')],
    );
    workflow.actor.send({
      type: 'START_DEV',
      developmentRequest: 'Implement it.',
    });
    const snapshot = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(snapshot.status).toBe('active');
    expect(snapshot.context.lastError).toMatchObject({
      name: 'Error',
      message: 'bridge failure',
    });
    expect(snapshot.context.completion).toBeUndefined();
  });

  it('parks a discussion-complete claim made before any Boss reply', async () => {
    const workflow = createWorkflow([{ guard: 'discussionComplete' }], []);
    workflow.actor.send({
      type: 'START_DEV',
      developmentRequest: 'Plan it.',
    });
    const snapshot = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(snapshot.status).toBe('active');
    expect(snapshot.context.lastError).toMatchObject({
      name: 'MalformedActorOutput',
      message: expect.stringContaining('did not match an available declared result'),
    });
  });
});
