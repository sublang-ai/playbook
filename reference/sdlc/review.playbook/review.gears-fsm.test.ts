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
} from '../../review/playbooks/review/review.playbook/review.fsm.js';
import { reviewPlaybookRegistryEntry } from '../../review/playbooks/review/review.playbook/review.registry.js';

interface RawState {
  tags?: readonly string[];
  meta?: unknown;
  invoke?: {
    src?: unknown;
    input?: (args: { context: ReviewContext }) => PlayerInput;
    onDone?: RawTransition | readonly RawTransition[];
  };
  on?: Record<string, RawTransition | readonly RawTransition[]>;
  states?: Record<string, RawState>;
}

interface RawMachineConfig {
  on?: Record<string, RawTransition | readonly RawTransition[]>;
  states?: Record<string, RawState>;
}

interface RawTransition {
  guard?: unknown;
  target?: unknown;
  actions?: unknown;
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
// requirement and test items carry no prompt.
const gearsItems = gearsActionItems(gearsText);
const gears = new Map(gearsItems.map((item) => [item.id, item]));
const gearsBodies = gearsItemBodies(gearsText);
// A state's `sourceItem` cites its item ignoring ASCII letter case (DR-108 §4).
const gearsItem = (sourceItem: string) => gearsItemFor(gearsItems, sourceItem);

const machineConfig = (
  reviewMachine as unknown as { config: RawMachineConfig }
).config;
const states = machineConfig.states ?? {};

const expected = [
  ['firstReview', 'REVIEW-1'],
  ['fixFindings', 'REVIEW-2'],
  ['reviewAfterFix', 'REVIEW-3'],
  ['reviewAfterRejection', 'REVIEW-4'],
] as const;

// The machine's typed context before any request: no field set.
const blank: ReviewContext = {};

// A stored request.
const request: ReviewContext = {
  ...blank,
  callerInput: 'Initial request',
};

const context: ReviewContext = {
  ...request,
  assessment: {
    verdict: 'blocked',
    reviewerOutput: 'Reviewer findings',
    evaluatedRevision: '3333333333333333333333333333333333333333',
  },
  dispositionFindings: 'Findings sent to Coder',
  coderOutput: 'Coder disposition',
  latestCommit: '1111111111111111111111111111111111111111',
};

const findingsEvidence = {
  evaluatedRevision: '3333333333333333333333333333333333333333',
} as const;

const done = (output: unknown) => ({
  type: 'xstate.done.actor.player',
  output,
});

const pendingContext = (
  stateId:
    | 'firstReview'
    | 'fixFindings'
    | 'reviewAfterFix'
    | 'reviewAfterRejection',
  sourceItem: 'REVIEW-1' | 'REVIEW-2' | 'REVIEW-3' | 'REVIEW-4',
  roleId: 'coder' | 'reviewer',
  extra: Partial<ReviewContext> = {},
): ReviewContext => ({
  ...context,
  ...extra,
  pendingBossQuestion: {
    questionId: stateId,
    resumeStateId: stateId,
    sourceItem,
    asker: { kind: 'role', roleId },
    question: 'Which requirement applies?',
  },
});

const interrupt = (targetId: string) => ({
  type: 'BOSS_INTERRUPT',
  targetId,
  bossIntent: 'Redo this round.',
});

const laterReviewTransitions: readonly TransitionFixture[] = [
  {
    guard: 'acceptHasFindingsBeforeBound',
    target: '#fixFindings',
    context: { ...context, round: 2 },
    event: done({ guard: 'hasFindings', reviewerOutput: 'Finding 2', ...findingsEvidence }),
  },
  {
    // playbook-62 / DR-102: the third round's findings stay unsettled.
    guard: 'acceptHasFindingsAtBound',
    target: '#unsettled',
    context: { ...context, round: 3 },
    event: done({ guard: 'hasFindings', reviewerOutput: 'Finding 2', ...findingsEvidence }),
  },
  {
    guard: 'acceptReadyBeforeBound',
    target: '#fixFindings',
    context: { ...context, round: 2 },
    event: done({ guard: 'readyWithFindings', reviewerOutput: 'Ready with findings', ...findingsEvidence }),
  },
  {
    guard: 'acceptReadyAtBound',
    target: '#passedWithFindings',
    context: { ...context, round: 3 },
    event: done({ guard: 'readyWithFindings', reviewerOutput: 'Ready with findings', ...findingsEvidence }),
  },
  {
    guard: 'acceptNoFindings',
    target: '#done',
    context,
    event: done({
      guard: 'noFindings',
      reviewerOutput: 'I completed the review without findings.',
      evaluatedRevision: '3333333333333333333333333333333333333333',
    }),
  },
  {
    guard: 'acceptNeedsBossReply',
    target: '#awaitBossReply',
    context,
    event: done({ guard: 'needsBossReply', question: 'Which scope?' }),
  },
  {
    guard: undefined,
    target: '#failed',
    context,
    event: done({ guard: 'noFindings' }),
  },
];

const transitionFixtures: Record<string, readonly TransitionFixture[]> = {
  // Each Boss jump is guarded by its target id and by the typed context the
  // target round needs, so no round is entered without its evidence.
  'root.on.BOSS_INTERRUPT': [
    {
      guard: '<inline>',
      target: '#firstReview',
      context: request,
      event: interrupt('firstReview'),
    },
    {
      guard: '<inline>',
      target: '#fixFindings',
      context,
      event: interrupt('fixFindings'),
    },
    {
      guard: '<inline>',
      target: '#reviewAfterFix',
      context: { ...context, coderOutcome: 'committed' },
      event: interrupt('reviewAfterFix'),
    },
    {
      guard: '<inline>',
      target: '#reviewAfterRejection',
      context: { ...context, coderOutcome: 'rejectedAll' },
      event: interrupt('reviewAfterRejection'),
    },
  ],
  'firstReview.invoke.onDone': [
    {
      guard: 'acceptHasFindings',
      target: '#fixFindings',
      context,
      event: done({ guard: 'hasFindings', reviewerOutput: 'Finding 1', ...findingsEvidence }),
    },
    {
      guard: 'acceptReady',
      target: '#fixFindings',
      context,
      event: done({ guard: 'readyWithFindings', reviewerOutput: 'Ready with findings', ...findingsEvidence }),
    },
    {
      guard: 'acceptNoFindings',
      target: '#done',
      context,
      event: done({
        guard: 'noFindings',
        reviewerOutput: 'I completed the review without findings.',
        evaluatedRevision: '3333333333333333333333333333333333333333',
      }),
    },
    {
      guard: 'acceptNeedsBossReply',
      target: '#awaitBossReply',
      context,
      event: done({ guard: 'needsBossReply', question: 'Which scope?' }),
    },
    {
      guard: undefined,
      target: '#failed',
      context,
      event: done({ guard: 'hasFindings' }),
    },
  ],
  'fixFindings.invoke.onDone': [
    {
      guard: 'acceptCommitted',
      target: '#reviewAfterFix',
      context,
      event: done({
        guard: 'committed',
        coderOutput: 'Committed the accepted fixes.',
        latestCommit: '2222222222222222222222222222222222222222',
      }),
    },
    {
      guard: 'acceptRejectedAll',
      target: '#reviewAfterRejection',
      context,
      event: done({
        guard: 'rejectedAll',
        coderOutput: 'Rejected with evidence',
      }),
    },
    {
      guard: 'acceptNeedsBossReply',
      target: '#awaitBossReply',
      context,
      event: done({ guard: 'needsBossReply', question: 'Which scope?' }),
    },
    {
      // A commit claim without the receipt-derived commit identity accepts
      // no arm and fails closed.
      guard: undefined,
      target: '#failed',
      context,
      event: done({ guard: 'committed', coderOutput: 'Committed.' }),
    },
  ],
  'reviewAfterFix.invoke.onDone': laterReviewTransitions,
  'reviewAfterRejection.invoke.onDone': laterReviewTransitions,
  // A resume answers the pending question of exactly its round; each
  // follow-up round's fixture carries the Coder disposition that entered it.
  'awaitBossReply.on.BOSS_REPLY': [
    {
      guard: 'emptyBossReply',
      target: 'failed',
      context: pendingContext('firstReview', 'REVIEW-1', 'reviewer'),
      event: {
        type: 'BOSS_REPLY',
        questionId: 'firstReview',
        answer: '  ',
      },
    },
    {
      guard: '<inline>',
      target: '#firstReview',
      context: pendingContext('firstReview', 'REVIEW-1', 'reviewer'),
      event: {
        type: 'BOSS_REPLY',
        questionId: 'firstReview',
        answer: 'Answer',
      },
    },
    {
      guard: '<inline>',
      target: '#fixFindings',
      context: pendingContext('fixFindings', 'REVIEW-2', 'coder'),
      event: {
        type: 'BOSS_REPLY',
        questionId: 'fixFindings',
        answer: 'Answer',
      },
    },
    {
      guard: '<inline>',
      target: '#reviewAfterFix',
      context: pendingContext('reviewAfterFix', 'REVIEW-3', 'reviewer', {
        coderOutcome: 'committed',
      }),
      event: {
        type: 'BOSS_REPLY',
        questionId: 'reviewAfterFix',
        answer: 'Answer',
      },
    },
    {
      guard: '<inline>',
      target: '#reviewAfterRejection',
      context: pendingContext('reviewAfterRejection', 'REVIEW-4', 'reviewer', {
        coderOutcome: 'rejectedAll',
      }),
      event: {
        type: 'BOSS_REPLY',
        questionId: 'reviewAfterRejection',
        answer: 'Answer',
      },
    },
  ],
};

function orderedTransitions(
  current: Record<string, RawState>,
  parent = '',
): Map<string, readonly RawTransition[]> {
  const found = new Map<string, readonly RawTransition[]>();
  if (parent === '') {
    for (const [event, transitions] of Object.entries(machineConfig.on ?? {})) {
      if (Array.isArray(transitions)) found.set(`root.on.${event}`, transitions);
    }
  }
  for (const [key, state] of Object.entries(current)) {
    const path = parent === '' ? key : `${parent}.${key}`;
    if (Array.isArray(state.invoke?.onDone)) {
      found.set(`${path}.invoke.onDone`, state.invoke.onDone);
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
  if (typeof guard !== 'object' || guard === null) return undefined;
  const type = (guard as { type?: unknown }).type;
  return typeof type === 'string' ? type : undefined;
}

function guardParams(guard: unknown): unknown {
  return typeof guard === 'object' && guard !== null
    ? (guard as { params?: unknown }).params
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function acceptedOutcomeMarkers(
  transition: RawTransition,
): readonly unknown[] {
  const actions =
    transition.actions === undefined
      ? []
      : Array.isArray(transition.actions)
        ? transition.actions
        : [transition.actions];
  return actions
    .filter(
      (action) =>
        isRecord(action) && action.type === ACCEPTED_OUTCOME_ACTION_TYPE,
    )
    .map((action) => action.params);
}

describe('REVIEW GEARS to FSM compilation', () => {
  it('preserves the canonical role and exact prompt of each REVIEW action', () => {
    expect([...gears.keys()]).toEqual([
      'review-1',
      'review-2',
      'review-3',
      'review-4',
    ]);
    // Every other item is a requirement or test item: no prompt, no result
    // contract.
    for (const { id, body } of gearsBodies) {
      if (gears.has(id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
    // playbook-1: the FSM export and the registry manifest agree on the
    // (empty) ordered concurrent role sets.
    expect(concurrentRoleSets).toEqual([]);
    expect(concurrentRoleSets).toEqual(
      reviewPlaybookRegistryEntry.concurrentRoleSets,
    );
    for (const [stateId, sourceItem] of expected) {
      const item = gearsItem(sourceItem);
      const input = states[stateId]?.invoke?.input?.({ context });
      expect(input).toBeDefined();
      expect(input?.stateId).toBe(stateId);
      expect(input?.sourceItem).toBe(sourceItem);
      expect(item?.player).toBeDefined();
      expect(input?.role).toBe(item?.player?.toLowerCase());
      expect(input?.prompt).toBe(item?.prompt.join('\n'));
      expect(states[stateId]?.tags).toContain('playbook.busy');
      expect(states[stateId]?.meta).toEqual({
        playbook: {
          stateId,
          description: expect.any(String),
          role: item?.player?.toLowerCase(),
          ...(input?.role === 'reviewer' ? { result: input?.result } : {}),
        },
      });
    }
  });

  it('preserves each authored result contract and adds compiler-owned Boss suspension', () => {
    for (const [stateId, sourceItem] of expected) {
      const input = states[stateId]?.invoke?.input?.({ context });
      const authored = (gearsItem(sourceItem)?.results ?? []).map(
        ({ guard, description }: { guard: string; description: string }) => [guard, description],
      );
      const results = Object.entries(input?.result ?? {});
      expect(results.slice(0, -1), stateId).toEqual(authored);
      expect(results.at(-1)).toEqual(['needsBossReply', expect.stringContaining('clarifying question for Boss')]);
    }
  });

  it.each(['firstReview', 'reviewAfterFix', 'reviewAfterRejection'])(
    'requires a complete, sender-independent Reviewer assessment in %s',
    (stateId) => {
      const input = states[stateId]!.invoke!.input!({ context });
      expect(Object.keys(input.result)).toEqual(['hasFindings', 'readyWithFindings', 'noFindings', 'needsBossReply']);
      for (const guard of ['hasFindings', 'readyWithFindings', 'noFindings']) {
        expect(input.result[guard]).toContain('A progress report, status update or promise of later work supports no review outcome.');
        expect(input.result[guard]).toContain('Finding numbering and presentation format do not determine the verdict.');
        expect(input.result[guard]).toContain('`reviewerOutput: <verbatim final text>`');
        expect(input.result[guard]).toContain('`evaluatedRevision: <matching unchanged receipt’s observed HEAD>`');
      }
      expect(input.prompt).toContain('Use the request and Git history to establish the committed scope.');
      expect(input.prompt).toContain('ask Boss one specific question before reporting a result');
      expect(input.prompt).toContain('Evaluate the cumulative scope against the requested intent and criteria.');
      expect(input.prompt).toContain('Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request.');
      expect(input.prompt).toContain('A fix or rebuttal settles a finding only when evidence resolves it.');
      expect(input.prompt).toContain('A finding with no stated use or no evidence supporting deferral blocks readiness.');
      expect(input.prompt).toContain('Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.');
      expect(input.result.hasFindings).toContain('findings with no stated use');
      expect(input.result.noFindings).toContain('every required check has passing evidence');
      expect(input.result.readyWithFindings).toContain('every remaining finding permits the use stated in the request');
      expect(input.result.readyWithFindings).toContain('explaining the action and evidence that would settle each');
    },
  );

  it.each(['firstReview', 'reviewAfterFix', 'reviewAfterRejection'])(
    'preserves all affected-spec checks in %s',
    (stateId) => {
      const prompt = states[stateId]!.invoke!.input!({ context }).prompt;
      for (const check of [
        'correctness and coherence',
        'appropriate behavioral scope',
        'minimality',
        'organization',
        '@specs/map.md accuracy',
        '@specs/meta.md conformance',
        'Flag fundamental design flaws when postponing the fix would cost more.',
      ]) {
        expect(prompt).toContain(check);
      }
      expect(prompt).not.toMatch(/specs\/(?:user|dev|test)\b/);
    },
  );

  it('asks Coder for the simplest root-cause fix within the request', () => {
    const { prompt } = states.fixFindings!.invoke!.input!({ context });
    expect(prompt).toContain('Rebut any that asks for work beyond it.');
    expect(prompt).toContain('Fix the root cause of every accepted finding in the simplest reliable way');
    expect(prompt).toContain('If fixes keep adding exceptions or patches, replace the design instead.');
  });

  it('requires Coder to refresh and record required verification affected by a review fix', () => {
    const input = states.fixFindings!.invoke!.input!({ context });
    expect(input.prompt).toContain('Rerun required checks whose definitions or inputs changed');
    expect(input.prompt).toContain('obtain passing evidence for missing, failed or stale required checks on inputs matching the review-fix commit.');
    expect(input.prompt).toContain('Reuse passes whose definitions and inputs still match.');
    expect(input.prompt).toContain('Record the procedures and results in the disposition and commit message, with any applicable reference from the request.');
    expect(input.prompt).toContain("ask one question naming the affected paths and alternatives before acting.");
    expect(input.result.committed).toContain('passing results for changed or previously unproved required checks on the fix inputs');
  });

  it('has one load-bearing fixture for every ordered transition arm', () => {
    const actual = orderedTransitions(states);
    expect([...actual.keys()]).toEqual(Object.keys(transitionFixtures));

    const guards = reviewMachine.implementations.guards as unknown as Record<
      string,
      (
        args: { context: ReviewContext; event: unknown },
        params: unknown,
      ) => boolean
    >;
    for (const [location, fixtures] of Object.entries(transitionFixtures)) {
      const arms = actual.get(location) ?? [];
      expect(
        arms.map((arm) => ({ guard: guardName(arm.guard), target: arm.target })),
        location,
      ).toEqual(fixtures.map(({ guard, target }) => ({ guard, target })));

      fixtures.forEach((fixture, index) => {
        const evaluations = arms.slice(0, index + 1).map((arm) => {
          const name = guardName(arm.guard);
          const args = { context: fixture.context, event: fixture.event };
          if (name === undefined) return true;
          if (name === '<inline>') {
            return (arm.guard as (value: typeof args) => boolean)(args);
          }
          return guards[name](args, guardParams(arm.guard));
        });
        expect(evaluations, `${location}[${index}]`).toEqual([
          ...Array.from({ length: index }, () => false),
          true,
        ]);
      });
    }
  });

  it('marks each governed transition with its stable source, target and outcome', () => {
    const firstReview = [
      ['fixFindings', 'hasFindings'],
      ['fixFindings', 'readyWithFindings'],
      ['done', 'noFindings'],
      ['awaitBossReply', 'needsBossReply'],
    ];
    const laterReview = [
      ['fixFindings', 'hasFindings'],
      ['unsettled', 'hasFindings'],
      ['fixFindings', 'readyWithFindings'],
      ['passedWithFindings', 'readyWithFindings'],
      ['done', 'noFindings'],
      ['awaitBossReply', 'needsBossReply'],
    ];
    const governed = {
      firstReview,
      fixFindings: [
        ['reviewAfterFix', 'committed'],
        ['reviewAfterRejection', 'rejectedAll'],
        ['awaitBossReply', 'needsBossReply'],
      ],
      reviewAfterFix: laterReview,
      reviewAfterRejection: laterReview,
    };

    for (const [stateId, outcomes] of Object.entries(governed)) {
      const onDone = states[stateId]?.invoke?.onDone;
      expect(Array.isArray(onDone), stateId).toBe(true);
      const arms = onDone as readonly RawTransition[];
      expect(arms.map((arm) => acceptedOutcomeMarkers(arm)), stateId).toEqual([
        ...outcomes.map(([target, acceptedOutcome]) => [{ source: stateId, target, acceptedOutcome }]),
        [],
      ]);
      expect(arms.at(-1)?.guard, stateId).toBeUndefined();
    }
  });

  it('keeps every round relay quoted, ordered, and receipt- or player-owned', () => {
    const request = '> Original request: <caller-input>';
    const prior = '> Previous findings: <disposition-findings>';
    const disposition = '> Coder output: <coder-output>';
    const relays = {
      'review-1': [request],
      'review-2': [request, '> Reviewer findings: <reviewer-output>'],
      'review-3': [request, prior, disposition, '> Latest commit: <latest-commit>'],
      'review-4': [request, prior, disposition],
    };
    for (const [id, item] of gears) {
      expect(item.prompt.filter((line) => line.startsWith('> ')), id).toEqual(
        relays[id as keyof typeof relays],
      );
    }
    // DR-065: the prefix pass moved every relay block after the last
    // instruction line; the layout itself records each move.
    for (const [id, item] of gears) {
      const firstRelay = item.prompt.findIndex((line) => line.startsWith('> '));
      expect(firstRelay, id).toBeGreaterThan(0);
      expect(item.prompt[firstRelay - 1], id).toBe('');
      expect(
        item.prompt.slice(firstRelay).every((line) => line.startsWith('> ')),
        id,
      ).toBe(true);
    }

    const text = gearsText;
    expect(text).toContain(
      '`reviewerOutput: <verbatim final text>`',
    );
    expect(text).toContain('`coderOutput: <verbatim final text>`');
    // The review-fix commit identity is annotated as a commit identity, not
    // verbatim player text: it is receipt-owned effect evidence.
    expect(text).toContain('`latestCommit: <receipt-owned commit identity>`');
    expect(text).not.toContain('`latestCommit: <verbatim final text>`');
    expect(text).not.toMatch(/^## Prefixed prompts$/m);
  });

  // playbook-13/-15: a resumed call that fails leaves its working state
  // without suspending for its own question, so the failure exit clears the
  // pending question and reply rather than parking them in `failed`.
  it.each(
    (
      [
        ['firstReview', []],
        ['fixFindings', [{ guard: 'hasFindings', reviewerOutput: '1. Finding', ...findingsEvidence }]],
        [
          'reviewAfterFix',
          [
            { guard: 'hasFindings', reviewerOutput: '1. Finding', ...findingsEvidence },
            {
              guard: 'committed',
              latestCommit: '2222222222222222222222222222222222222222',
              coderOutput: 'Fixed.',
            },
          ],
        ],
        [
          'reviewAfterRejection',
          [
            { guard: 'hasFindings', reviewerOutput: '1. Finding', ...findingsEvidence },
            { guard: 'rejectedAll', coderOutput: 'Rejected with evidence.' },
          ],
        ],
      ] as const
    ).flatMap(([stateId, before]) =>
      (['actor error', 'malformed output'] as const).map(
        (failure) => [stateId, failure, before] as const,
      ),
    ),
  )(
    'clears the Boss reply when resumed %s fails with %s',
    async (stateId, failure, before) => {
      const inputs: PlayerInput[] = [];
      const script: unknown[] = [
        ...before,
        { guard: 'needsBossReply', question: 'Which release applies?' },
        failure === 'actor error'
          ? new Error('player is down')
          : stateId === 'fixFindings'
            ? { guard: 'committed', coderOutput: 'Committed.' }
            : { guard: 'hasFindings' },
      ];
      const actor = createActor(
        reviewMachine.provide({
          actors: {
            player: fromPromise<PlayerOutput, PlayerInput>(async ({ input }) => {
              inputs.push(input);
              const next = script.shift();
              if (next instanceof Error) throw next;
              return next as PlayerOutput;
            }),
          },
        }),
        { input: {} },
      ).start();
      actor.send({ type: 'START_REVIEW', callerInput: 'Review the release.' });
      await waitFor(actor, (snapshot) => snapshot.matches('awaitBossReply'));
      expect(actor.getSnapshot().context.pendingBossQuestion).toMatchObject({
        resumeStateId: stateId,
      });

      actor.send({ type: 'BOSS_REPLY', answer: 'Use 6.0.' });
      const failed = await waitFor(actor, (snapshot) =>
        snapshot.matches('failed'),
      );

      // The resumed call carried the question and reply it answers ...
      expect(inputs.at(-1)).toMatchObject({
        stateId,
        pendingBossQuestion: { question: 'Which release applies?' },
        bossReply: 'Use 6.0.',
      });
      // ... and its failure keeps neither: both are cleared.
      expect(failed.context.lastError).toBeDefined();
      expect(failed.context.pendingBossQuestion).toBeUndefined();
      expect(failed.context.bossReply).toBeUndefined();
      expect(script).toEqual([]);
      actor.stop();
    },
  );

  // Every prompt, Coder's included, relays the caller's request whole: a
  // later round's conversation may start fresh, so no prompt assumes what an
  // earlier one said, and a caller's labelled request keeps every label.
  it.each([
    ['Boss free text', 'Review the feature.\nRun result: focused suite passed.'],
    [
      "CODE's request with implementation evidence",
      [
        '> Original intent: Fix the bug.',
        '> Review scope: every commit of this coding intent, namely abc123, and its resulting repository state.',
        '> Coder output: Committed the fix. `pnpm test` passed.',
        '',
        '> IR number: 125',
      ].join('\n'),
    ],
    [
      "DECIDE's independent design-review request",
      [
        '> Original intent: Choose a design for delivery.',
        '> Review scope: the `decide`-owned commit abc123 and its resulting repository state.',
        "> Coder's independent proposal: Delegate publication to PR.",
        '> Coder output: Committed the synthesized design.',
      ].join('\n'),
    ],
  ] as const)('relays %s whole in every round', async (_name, callerInput) => {
    const inputs: PlayerInput[] = [];
    const script: PlayerOutput[] = [
      { guard: 'hasFindings', reviewerOutput: '1. Finding', ...findingsEvidence },
      { guard: 'rejectedAll', coderOutput: 'Rejected with evidence.' },
      { guard: 'hasFindings', reviewerOutput: '1. Finding kept', ...findingsEvidence },
      {
        guard: 'committed',
        latestCommit: '2222222222222222222222222222222222222222',
        coderOutput: 'Fixed.',
      },
      {
        guard: 'noFindings',
        reviewerOutput: 'I completed the review without findings.',
        evaluatedRevision: '2222222222222222222222222222222222222222',
      },
    ];
    const actor = createActor(
      reviewMachine.provide({
        actors: {
          player: fromPromise<PlayerOutput, PlayerInput>(async ({ input }) => {
            inputs.push(input);
            const next = script.shift();
            if (next === undefined) throw new Error('unexpected player call');
            return next;
          }),
        },
      }),
      { input: {} },
    ).start();
    actor.send({ type: 'START_REVIEW', callerInput });
    const completed = await waitFor(
      actor,
      (snapshot) => snapshot.status === 'done',
    );
    expect(completed.context.callerInput).toBe(callerInput);
    expect(completed.context).not.toHaveProperty('originalIntent');
    expect(completed.output).toEqual({
      verdict: 'clean',
      reviewerOutput: 'I completed the review without findings.',
      evaluatedRevision: '2222222222222222222222222222222222222222',
    });
    expect(inputs.map(({ sourceItem }) => sourceItem)).toEqual([
      'REVIEW-1',
      'REVIEW-2',
      'REVIEW-4',
      'REVIEW-2',
      'REVIEW-3',
    ]);
    for (const input of inputs) {
      expect(input.callerInput, input.sourceItem).toBe(callerInput);
      expect(input, input.sourceItem).not.toHaveProperty('originalIntent');
    }
    actor.stop();
  });

  // playbook-62 / DR-102: REVIEW runs at most three Reviewer rounds; the
  // third round's findings stop REVIEW unsettled with no further Coder call.
  const scriptedActor = (script: (PlayerOutput | 'pending')[]) => {
    const inputs: PlayerInput[] = [];
    const actor = createActor(
      reviewMachine.provide({
        actors: {
          player: fromPromise<PlayerOutput, PlayerInput>(async ({ input }) => {
            inputs.push(input);
            const next = script.shift();
            if (next === undefined) throw new Error('unexpected player call');
            if (next === 'pending') return new Promise<never>(() => undefined);
            return next;
          }),
        },
      }),
      { input: {} },
    ).start();
    return { actor, inputs };
  };
  const commit = {
    guard: 'committed',
    latestCommit: '2222222222222222222222222222222222222222',
    coderOutput: 'Fixed.',
  } as const;

  it('stops after the third round with its findings unsettled', async () => {
    const { actor, inputs } = scriptedActor([
      { guard: 'hasFindings', reviewerOutput: '1. Round one finding', ...findingsEvidence },
      commit,
      { guard: 'hasFindings', reviewerOutput: '1. Round two finding', ...findingsEvidence },
      { guard: 'rejectedAll', coderOutput: 'Rejected with evidence.' },
      { guard: 'hasFindings', reviewerOutput: '1. Round three finding', ...findingsEvidence },
    ]);
    actor.send({ type: 'START_REVIEW', callerInput: 'Review the release.' });
    const stopped = await waitFor(actor, (snapshot) => snapshot.status === 'done');
    expect(stopped.value).toBe('unsettled');
    expect(stopped.context.round).toBe(3);
    expect(inputs.map(({ stateId }) => stateId)).toEqual([
      'firstReview',
      'fixFindings',
      'reviewAfterFix',
      'fixFindings',
      'reviewAfterRejection',
    ]);
    expect(inputs.filter(({ role }) => role === 'coder')).toHaveLength(2);
    expect(stopped.output).toEqual({
      verdict: 'blocked',
      reviewerOutput: '1. Round three finding',
      ...findingsEvidence,
    });
    actor.stop();
  });

  it('sends the second round findings to Coder before the bound', async () => {
    const { actor, inputs } = scriptedActor([
      { guard: 'hasFindings', reviewerOutput: '1. Round one finding', ...findingsEvidence },
      { guard: 'rejectedAll', coderOutput: 'Rejected with evidence.' },
      { guard: 'hasFindings', reviewerOutput: '1. Round two finding', ...findingsEvidence },
      'pending',
    ]);
    actor.send({ type: 'START_REVIEW', callerInput: 'Review the release.' });
    const fixing = await waitFor(
      actor,
      (snapshot) => snapshot.matches('fixFindings') && snapshot.context.round === 2,
    );
    expect(fixing.context.assessment?.reviewerOutput).toBe('1. Round two finding');
    await waitFor(actor, () => inputs.length === 4);
    expect(inputs.at(-1)).toMatchObject({
      stateId: 'fixFindings',
      reviewerOutput: '1. Round two finding',
    });
    actor.stop();
  });

  it('keeps the round and disposition on redo and clears them on first-round restart', async () => {
    const { actor, inputs } = scriptedActor([
      { guard: 'hasFindings', reviewerOutput: '1. Round one finding', ...findingsEvidence },
      commit,
      'pending',
      'pending',
      'pending',
    ]);
    actor.send({ type: 'START_REVIEW', callerInput: 'Review the release.' });
    const second = await waitFor(
      actor,
      (snapshot) =>
        snapshot.matches('reviewAfterFix') && snapshot.context.round === 2,
    );
    expect(second.context).toMatchObject({
      callerInput: 'Review the release.',
      coderOutcome: 'committed',
      latestCommit: commit.latestCommit,
      coderOutput: commit.coderOutput,
    });
    actor.send({ type: 'BOSS_INTERRUPT', targetId: 'reviewAfterFix' });
    const redone = await waitFor(actor, () => inputs.length === 4);
    expect(redone.value).toBe('reviewAfterFix');
    expect(redone.context).toMatchObject({
      round: 2,
      dispositionFindings: '1. Round one finding',
      latestCommit: commit.latestCommit,
      coderOutput: commit.coderOutput,
    });
    actor.send({ type: 'BOSS_INTERRUPT', targetId: 'firstReview' });
    const restarted = await waitFor(actor, () => inputs.length === 5);
    expect(restarted.value).toBe('firstReview');
    expect(restarted.context).toMatchObject({
      round: 1,
      assessment: undefined,
      dispositionFindings: undefined,
      latestCommit: undefined,
      coderOutput: undefined,
      coderOutcome: undefined,
    });
    actor.stop();
  });

  it('refuses a Boss jump into a round whose typed context is missing', () => {
    const jumps = (machineConfig.on?.BOSS_INTERRUPT ?? []) as readonly {
      guard: (args: { context: ReviewContext; event: unknown }) => boolean;
      target: string;
    }[];
    const enterable = (probe: ReviewContext) =>
      expected
        .map(([targetId]) => targetId)
        .filter((targetId) =>
          jumps.some(
            (jump) =>
              jump.target === `#${targetId}` &&
              jump.guard({ context: probe, event: interrupt(targetId) }),
          ),
        );
    expect(enterable(blank)).toEqual([]);
    expect(enterable(request)).toEqual(['firstReview']);
    // Findings and a Coder disposition exist, but no disposition is recorded,
    // so neither follow-up round can be entered.
    expect(enterable(context)).toEqual(['firstReview', 'fixFindings']);
    expect(enterable({ ...context, round: 2, coderOutcome: 'committed' }))
      .toEqual(['firstReview', 'fixFindings', 'reviewAfterFix']);
    expect(enterable({ ...context, round: 3, coderOutcome: 'committed' }))
      .toEqual(['firstReview', 'reviewAfterFix']);
    expect(enterable({ ...context, round: 2, coderOutcome: 'committed', assessment: undefined }))
      .toEqual(['firstReview', 'reviewAfterFix']);
    const legacy = { ...context, round: 2, dispositionFindings: undefined, assessment: undefined, reviewerOutput: 'A legacy report' };
    expect(enterable({ ...legacy, coderOutcome: 'committed' })).toEqual(['firstReview']);
    expect(enterable({ ...legacy, coderOutcome: 'rejectedAll' })).toEqual(['firstReview']);
    expect(enterable({ ...legacy, round: undefined, coderOutcome: 'committed' })).toEqual(['firstReview']);
    expect(enterable({ ...request, reviewerOutput: 'First-round findings from a legacy review' }))
      .toEqual(['firstReview', 'fixFindings']);
  });

  it('requires a canonical report and full receipt OID before accepting any assessment', () => {
    const guards = reviewMachine.implementations.guards as unknown as Record<
      string,
      (args: { context: ReviewContext; event: unknown }, params?: unknown) => boolean
    >;
    for (const [asserts, guard] of [
      ['acceptNoFindings', 'noFindings'],
      ['acceptHasFindings', 'hasFindings'],
      ['acceptReady', 'readyWithFindings'],
    ]) {
      for (const evaluatedRevision of [undefined, ' ', '1234', 'a'.repeat(39), 'A'.repeat(40), 'x'.repeat(40), 'a'.repeat(63)]) {
        expect(guards[asserts]({ context, event: done({ guard, evaluatedRevision, reviewerOutput: 'Report' }) })).toBe(false);
      }
      for (const reviewerOutput of [undefined, '', '  ']) {
        expect(guards[asserts]({ context, event: done({ guard, reviewerOutput, ...findingsEvidence }) })).toBe(false);
      }
      expect(guards[asserts]({ context, event: done({
        guard, evaluatedRevision: 'a'.repeat(64), reviewerOutput: 'Report',
      }) })).toBe(true);
    }
    for (const latestCommit of [undefined, ' ', '1234']) {
      expect(guards.acceptCommitted({
        context,
        event: done({ guard: 'committed', coderOutput: 'Committed.', latestCommit }),
      })).toBe(false);
    }
  });

  it('returns only the assessment fields from typed context', () => {
    const output = (
      reviewMachine as unknown as {
        config: { output: (args: { context: ReviewContext }) => unknown };
      }
    ).config.output;
    for (const verdict of ['clean', 'ready-with-findings', 'blocked'] as const) {
      const assessment = { ...context.assessment!, verdict };
      expect(output({ context: { ...context, assessment } })).toEqual(assessment);
    }
    for (const missing of [
      { verdict: undefined },
      { evaluatedRevision: undefined },
      { reviewerOutput: ' ' },
    ]) {
      expect(() =>
        output({ context: { ...context, assessment: { ...context.assessment!, ...missing } } as ReviewContext }),
      ).toThrow(/without a complete receipt-backed assessment/);
    }
  });

  it('declares the terminal kind of each final state', () => {
    const states = (
      reviewMachine as unknown as {
        config: {
          states: Record<
            string,
            { type?: string; description?: string; meta?: unknown }
          >;
        };
      }
    ).config.states;
    const descriptions = {
      done: 'Review complete. No findings remain at the evaluated revision.',
      passedWithFindings: 'Review complete. The reviewed scope is ready for the stated use with the reported findings.',
      unsettled: 'Review complete after three rounds. Remaining findings block readiness at the evaluated revision.',
    };
    for (const [stateId, state] of Object.entries(states)) {
      if (Object.hasOwn(descriptions, stateId)) {
        const description = descriptions[stateId as keyof typeof descriptions];
        expect(state.type).toBe('final');
        expect(state.description).toBe(description);
        expect(state.meta).toEqual({ playbook: { stateId, description, terminal: 'success' } });
      } else {
        expect(state.type).not.toBe('final');
        expect(state.meta).not.toHaveProperty('playbook.terminal');
      }
    }
  });
});
