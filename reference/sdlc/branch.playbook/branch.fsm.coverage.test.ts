// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createActor, fromPromise, waitFor } from 'xstate';
import { describe, expect, it } from 'vitest';

import { ACCEPTED_OUTCOME_ACTION_TYPE } from '../../../src/accepted-outcome.js';
import {
  branchMachine,
  type BranchContext,
  type PlayerInput,
  type PlayerOutput,
  type ScriptInput,
  type ScriptOutput,
} from '../../branch/playbooks/branch/branch.playbook/branch.fsm.js';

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
  context: BranchContext;
  event: unknown;
}

const BASE_REVISION = '1111111111111111111111111111111111111111';

const BRANCHED = {
  guard: 'newBranch',
  branch: 'issue-12-fix-retry',
  issueNumber: '12',
  deliveryRemote: 'origin',
  deliveryRepository: 'github.com/acme/widgets',
  deliveryBase: ':default',
  issueSummary: 'Issue #12 asks for exponential backoff with jitter.',
} as const;

const CONTINUED = {
  guard: 'continueBranch',
  branch: 'feature/retry',
  issueSummary: BRANCHED.issueSummary,
  deliveryRemote: BRANCHED.deliveryRemote,
  deliveryRepository: BRANCHED.deliveryRepository,
  deliveryBase: BRANCHED.deliveryBase,
} as const;

const CONTEXT: BranchContext = {
  callerInput: 'Fix #12: the retry loop never backs off.',
  baseRevision: BASE_REVISION,
};

/** The context after an accepted choice of a new branch. */
const CHOSEN: BranchContext = {
  ...CONTEXT,
  branch: BRANCHED.branch,
  issueNumber: BRANCHED.issueNumber,
  issueSummary: BRANCHED.issueSummary,
  deliveryRemote: BRANCHED.deliveryRemote,
  deliveryRepository: BRANCHED.deliveryRepository,
  deliveryBase: BRANCHED.deliveryBase,
};

const HEAD_READ: ScriptOutput = {
  guard: 'commitRead',
  exitStatus: 0,
  stdout: BASE_REVISION,
};

const done = (output: unknown) => ({
  type: 'xstate.done.actor.player',
  output,
});

const pendingContext: BranchContext = {
  ...CONTEXT,
  pendingBossQuestion: {
    questionId: 'nameBranch',
    resumeStateId: 'nameBranch',
    sourceItem: 'branch-1',
    asker: { kind: 'role', roleId: 'coder' },
    question: 'Which issue should the branch be for?',
  },
};

const transitionFixtures: Record<string, readonly TransitionFixture[]> = {
  'readHead.invoke.onDone': [
    { guard: 'commitRead', target: 'nameBranch', context: CONTEXT, event: done(HEAD_READ) },
    { guard: 'noCommit', target: 'failed', context: CONTEXT, event: done({ guard: 'noCommit', exitStatus: 1, stdout: '' }) },
    { guard: '<fallback>', target: 'failed', context: CONTEXT, event: done({ ...HEAD_READ, exitStatus: 1 }) },
  ],
  'nameBranch.invoke.onDone': [
    {
      guard: 'newBranchChosen',
      target: 'checkNewBranch',
      context: CONTEXT,
      event: done(BRANCHED),
    },
    {
      guard: 'continuationChosen',
      target: 'verifyContinuation',
      context: CONTEXT,
      event: done(CONTINUED),
    },
    {
      guard: 'coderRefused',
      target: 'refusedByCoder',
      context: CONTEXT,
      event: done({
        guard: 'refused',
        coderOutput: 'The delivery remote points to a different GitHub repository. No branch was created.',
      }),
    },
    {
      guard: 'coderAsksBoss',
      target: 'awaitBossReply',
      context: CONTEXT,
      event: done({
        guard: 'needsBossReply',
        question: 'Which issue should the branch be for?',
      }),
    },
    {
      // A choice without its destination is not an accepted outcome and falls
      // through to the malformed park.
      guard: '<fallback>',
      target: 'failed',
      context: CONTEXT,
      event: done({
        guard: 'newBranch',
        branch: 'issue-12-fix-retry',
        issueSummary: 'Issue #12 asks for exponential backoff with jitter.',
      }),
    },
  ],
  ...Object.fromEntries([
    ['checkNewBranch', 'nameAvailable', 'nameAvailable', 'createBranch', 'newBranchChecksRefused', 'checksRefused', 'newBranchChecksFailed'],
    ['createBranch', 'branched', 'branched', 'branched', 'checkoutUnconfirmed', 'checkoutUnconfirmed', 'checkoutUnconfirmed'],
    ['verifyContinuation', 'continued', 'continued', 'continued', 'continuationChecksRefused', 'checksRefused', 'continuationChecksFailed'],
  ].map(([state, zeroArm, zeroGuard, zeroTarget, nonzeroArm, nonzeroGuard, nonzeroTarget]) => [
    `${state}.invoke.onDone`, [
      { guard: zeroArm, target: zeroTarget, context: CHOSEN, event: done({ guard: zeroGuard, exitStatus: 0 }) },
      { guard: nonzeroArm, target: nonzeroTarget, context: CHOSEN, event: done({ guard: nonzeroGuard, exitStatus: 1 }) },
      { guard: '<fallback>', target: 'failed', context: CHOSEN, event: done({ guard: zeroGuard, exitStatus: 1 }) },
    ],
  ])),
  'awaitBossReply.on.BOSS_REPLY': [
    {
      guard: 'replyResumes',
      target: '#nameBranch',
      context: pendingContext,
      event: {
        type: 'BOSS_REPLY',
        questionId: 'nameBranch',
        answer: 'Issue #12.',
      },
    },
    {
      // An empty answer resumes nothing and falls through to the malformed
      // Boss-reply park.
      guard: '<fallback>',
      target: 'failed',
      context: pendingContext,
      event: { type: 'BOSS_REPLY', questionId: 'nameBranch', answer: '  ' },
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
  if (!isRecord(guard)) return undefined;
  return typeof guard.type === 'string' ? guard.type : undefined;
}

function guardParams(guard: unknown): unknown {
  return isRecord(guard) ? guard.params : undefined;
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
  playerOutputs: readonly (PlayerOutput | Error)[],
  scriptOutputs: readonly (ScriptOutput | Error)[] = [
    { guard: 'nameAvailable', exitStatus: 0 },
    { guard: 'branched', exitStatus: 0 },
  ],
  headReads: readonly ScriptOutput[] = [HEAD_READ],
) {
  const pendingPlayers = [...playerOutputs];
  const playerInputs: PlayerInput[] = [];
  const scriptInputs: ScriptInput[] = [];
  const pendingReads = [...headReads];
  const pendingScripts = [...scriptOutputs];
  const machine = branchMachine.provide({
    actors: {
      script: fromPromise<ScriptOutput, ScriptInput>(async ({ input }) => {
        scriptInputs.push(input);
        const output = (input.stateId === 'readHead' ? pendingReads : pendingScripts).shift();
        if (output === undefined) throw new Error('missing script fixture');
        if (output instanceof Error) throw output;
        return output;
      }),
      player: fromPromise<PlayerOutput, PlayerInput>(async ({ input }) => {
        playerInputs.push(input);
        const output = pendingPlayers.shift();
        if (output === undefined) throw new Error('missing player fixture');
        if (output instanceof Error) throw output;
        return output;
      }),
    },
  });
  const actor = createActor(machine, { input: {} });
  actor.start();
  return { actor, playerInputs, scriptInputs };
}

describe('BRANCH FSM transition coverage', () => {
  it('has one load-bearing fixture for every ordered transition arm', () => {
    const states = (branchMachine as unknown as {
      config: { states: Record<string, RawState> };
    }).config.states;
    const actual = orderedTransitions(states);
    expect([...actual.keys()].sort()).toEqual(Object.keys(transitionFixtures).sort());

    const guards = branchMachine.implementations.guards as unknown as Record<
      string,
      (
        args: { context: BranchContext; event: unknown },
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
          return name === undefined
            ? true
            : guards[name](
                { context: fixture.context, event: fixture.event },
                guardParams(arm.guard),
              );
        });
        expect(evaluations, `${location}[${index}]`).toEqual([
          ...Array.from({ length: index }, () => false),
          true,
        ]);
      });
    }
  });

  it('marks exactly the four outcomes of the Coder call with stable identities', () => {
    const states = (branchMachine as unknown as {
      config: { states: Record<string, RawState> };
    }).config.states;
    const onDone = states.nameBranch?.invoke?.onDone;
    expect(Array.isArray(onDone)).toBe(true);
    const arms = onDone as readonly RawTransition[];
    expect(arms).toHaveLength(5);
    expect(arms.slice(0, -1).map((arm) => acceptedOutcomeMarkers(arm))).toEqual(
      [
        {
          source: 'nameBranch',
          target: 'checkNewBranch',
          acceptedOutcome: 'newBranch',
        },
        {
          source: 'nameBranch',
          target: 'verifyContinuation',
          acceptedOutcome: 'continueBranch',
        },
        {
          source: 'nameBranch',
          target: 'refusedByCoder',
          acceptedOutcome: 'refused',
        },
        {
          source: 'nameBranch',
          target: 'awaitBossReply',
          acceptedOutcome: 'needsBossReply',
        },
      ].map((marker) => [marker]),
    );
    expect(acceptedOutcomeMarkers(arms.at(-1)!)).toEqual([]);
    for (const id of ['readHead', 'checkNewBranch', 'createBranch', 'verifyContinuation']) {
      for (const arm of states[id]?.invoke?.onDone as readonly RawTransition[]) {
        expect(acceptedOutcomeMarkers(arm), id).toEqual([]);
      }
    }
  });

  it('completes branched with the exact name, base revision, and summary', async () => {
    const workflow = createWorkflow([BRANCHED]);
    workflow.actor.send({
      type: 'BOSS_INTENT',
      bossIntent: 'Fix #12: the retry loop never backs off.',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('branched');
    expect(workflow.scriptInputs.map(({ stateId }) => stateId)).toEqual(['readHead', 'checkNewBranch', 'createBranch']);
    expect(snapshot.output).toEqual({
      status: 'branched',
      branch: 'issue-12-fix-retry',
      baseRevision: BASE_REVISION,
      issueSummary: 'Issue #12 asks for exponential backoff with jitter.',
    });
    expect(workflow.playerInputs).toEqual([
      expect.objectContaining({
        stateId: 'nameBranch',
        role: 'coder',
        sourceItem: 'branch-1',
        callerInput: 'Fix #12: the retry loop never backs off.',
      }),
    ]);
    expect(workflow.playerInputs[0]?.pendingBossQuestion).toBeUndefined();
    expect(workflow.playerInputs[0]?.bossReply).toBeUndefined();
  });

  it.each([
    { naming: BRANCHED, scripts: [{ guard: 'checksRefused', exitStatus: 1 }], terminal: 'newBranchChecksFailed', output: { status: 'refused', reason: 'new-branch-checks-failed' } },
    { naming: CONTINUED, scripts: [{ guard: 'checksRefused', exitStatus: 1 }], terminal: 'continuationChecksFailed', output: { status: 'refused', reason: 'continuation-checks-failed' } },
    { naming: BRANCHED, scripts: [{ guard: 'nameAvailable', exitStatus: 0 }, { guard: 'checkoutUnconfirmed', exitStatus: 1 }], terminal: 'checkoutUnconfirmed', output: { status: 'checkout-unconfirmed', branch: BRANCHED.branch } },
    { naming: CONTINUED, scripts: [{ guard: 'continued', exitStatus: 0 }], terminal: 'continued', output: { status: 'continued', branch: 'feature/retry', baseRevision: BASE_REVISION, issueSummary: BRANCHED.issueSummary } },
  ])('routes script outcomes to $terminal with its exact public output', async ({ naming, scripts, terminal, output }) => {
    const workflow = createWorkflow([naming as PlayerOutput], scripts as ScriptOutput[]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: CONTEXT.callerInput! });
    const snapshot = await waitFor(workflow.actor, value => value.status === 'done');
    expect(snapshot.value).toBe(terminal);
    expect(snapshot.output).toEqual(output);
    expect(workflow.playerInputs).toHaveLength(1);
    expect(workflow.scriptInputs).toHaveLength(1 + scripts.length);
    expect(snapshot.context).not.toHaveProperty('stdout');
    expect(snapshot.context).not.toHaveProperty('stderr');
  });

  it.each([
    [{ guard: 'nameAvailable', exitStatus: 1 }],
    [{ guard: 'checksRefused', exitStatus: 0 }],
    [{ guard: 'nameAvailable', exitStatus: 0 }, { guard: 'branched', exitStatus: 1 }],
    [{ guard: 'nameAvailable', exitStatus: 0 }, { guard: 'checkoutUnconfirmed', exitStatus: 0 }],
  ])('parks an inconsistent script exit instead of publishing a terminal: %j', async (...scripts) => {
    const workflow = createWorkflow([BRANCHED], scripts as ScriptOutput[]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: CONTEXT.callerInput! });
    const snapshot = await waitFor(workflow.actor, value => value.matches('failed'));
    expect(snapshot.status).toBe('active');
    expect(snapshot.context.result).toBeUndefined();
    expect(workflow.playerInputs).toHaveLength(1);
  });

  it('parks an unreadable HEAD before any player, and reads it again for the next request', async () => {
    const workflow = createWorkflow([BRANCHED], [
      { guard: 'nameAvailable', exitStatus: 0 },
      { guard: 'branched', exitStatus: 0 },
    ], [{ guard: 'noCommit', exitStatus: 1, stdout: '' }, HEAD_READ]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: CONTEXT.callerInput! });
    const parked = await waitFor(workflow.actor, value => value.matches('failed'));
    expect((parked.context.lastError as { message?: string } | undefined)?.message).toBe('Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry.');
    expect(parked.context.baseRevision).toBeUndefined();
    expect(workflow.playerInputs).toEqual([]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: CONTEXT.callerInput! });
    const snapshot = await waitFor(workflow.actor, value => value.status === 'done');
    expect(snapshot.output).toMatchObject({ status: 'branched', baseRevision: BASE_REVISION });
  });

  it('parks a rejected script without fabricating a failed check or replaying Coder', async () => {
    const workflow = createWorkflow([BRANCHED], [new Error('script transport failed')]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: CONTEXT.callerInput! });
    const snapshot = await waitFor(workflow.actor, value => value.matches('failed'));
    expect((snapshot.context.lastError as { message?: string } | undefined)?.message).toBe('script transport failed');
    expect(snapshot.context.result).toBeUndefined();
    expect(workflow.playerInputs).toHaveLength(1);
  });

  it("fails refused with Coder's complete report and no branch", async () => {
    const workflow = createWorkflow([
      {
        guard: 'refused',
        coderOutput: 'gh is not authenticated for origin; nothing was created.',
      },
    ]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: 'Fix #12.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('refusedByCoder');
    expect(snapshot.output).toEqual({
      status: 'refused',
      coderOutput: 'gh is not authenticated for origin; nothing was created.',
    });
    expect(snapshot.context.branch).toBeUndefined();
    expect(workflow.scriptInputs).toHaveLength(1);
  });

  it('parks for a Boss reply and resumes the same Coder state with the answer', async () => {
    const workflow = createWorkflow([
      {
        guard: 'needsBossReply',
        question: 'Which issue should the branch be for?',
      },
      BRANCHED,
    ]);
    workflow.actor.send({
      type: 'BOSS_INTENT',
      bossIntent: 'Branch for the retry issue.',
    });
    const parked = await waitFor(workflow.actor, (value) =>
      value.matches('awaitBossReply'),
    );
    expect(workflow.scriptInputs.map(({ stateId }) => stateId)).toEqual(['readHead']);
    expect(parked.context.pendingBossQuestion).toEqual({
      questionId: 'nameBranch',
      resumeStateId: 'nameBranch',
      sourceItem: 'branch-1',
      asker: { kind: 'role', roleId: 'coder' },
      question: 'Which issue should the branch be for?',
    });
    workflow.actor.send({
      type: 'BOSS_REPLY',
      questionId: 'nameBranch',
      answer: 'Issue #12.',
    });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('branched');
    expect(workflow.playerInputs).toHaveLength(2);
    expect(workflow.playerInputs[1]?.pendingBossQuestion?.question).toBe(
      'Which issue should the branch be for?',
    );
    expect(workflow.playerInputs[1]?.bossReply).toBe('Issue #12.');
    // Leaving the Coder state through its accepted outcome clears the
    // consumed question and reply context.
    expect(snapshot.context.pendingBossQuestion).toBeUndefined();
    expect(snapshot.context.bossReply).toBeUndefined();
  });

  it('parks an empty Boss reply as a recoverable failure', async () => {
    const workflow = createWorkflow([
      {
        guard: 'needsBossReply',
        question: 'Which issue should the branch be for?',
      },
    ]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: 'Branch it.' });
    await waitFor(workflow.actor, (value) => value.matches('awaitBossReply'));
    workflow.actor.send({ type: 'BOSS_REPLY', answer: '   ' });
    const snapshot = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(snapshot.status).toBe('active');
    expect((snapshot.context.lastError as { message?: string } | undefined)?.message).toBe('Boss reply was empty or answered no pending question.');
    expect(snapshot.context.pendingBossQuestion).toBeUndefined();
    expect(workflow.playerInputs).toHaveLength(1);
  });

  it('parks a Coder result that matches no available outcome', async () => {
    const workflow = createWorkflow([
      { guard: 'newBranch', branch: 'issue-12-fix-retry' } as unknown as PlayerOutput,
    ]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: 'Fix #12.' });
    const snapshot = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(snapshot.status).toBe('active');
    expect((snapshot.context.lastError as { message?: string } | undefined)?.message).toBe(
      'The step returned output that matches none of its declared results.',
    );
    expect(snapshot.context.result).toBeUndefined();
  });

  it('parks recoverably on a player invocation failure and restarts', async () => {
    const workflow = createWorkflow([new Error('coder transport failed'), BRANCHED], undefined, [HEAD_READ, HEAD_READ]);
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: 'Fix #12.' });
    const failed = await waitFor(workflow.actor, (value) =>
      value.matches('failed'),
    );
    expect(failed.status).toBe('active');
    expect(failed.context.lastError).toMatchObject({
      name: 'Error',
      message: 'coder transport failed',
    });
    workflow.actor.send({ type: 'BOSS_INTENT', bossIntent: 'Fix #12 again.' });
    const snapshot = await waitFor(
      workflow.actor,
      (value) => value.status === 'done',
    );
    expect(snapshot.value).toBe('branched');
    expect(snapshot.context.lastError).toBeUndefined();
    expect(workflow.playerInputs[1]?.callerInput).toBe('Fix #12 again.');
  });
});
