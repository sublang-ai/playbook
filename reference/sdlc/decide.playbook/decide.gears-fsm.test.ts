// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createActor, fromPromise, waitFor } from 'xstate';

import {
  checkSourceGearsContract,
  gearsActionItems,
  gearsItemBodies,
  gearsItemFor,
  verbatimFieldsFromGears,
} from '../../../scripts/check-slc-source-gears.mjs';
import {
  concurrentRoleSets,
  decideMachine,
  type DecideContext,
  type PlayerInput,
  type ScriptInput,
} from '../../decide/playbooks/decide/decide.playbook/decide.fsm.js';
import decideRegistry, { validateDecideOptions } from '../../decide/playbooks/decide/decide.playbook/decide.registry.js';
import { machineSteps, stateOf } from '../code.playbook/test-support/machine-items.js';

const sourceText = readFileSync(new URL('../../decide/playbooks/decide/decide.md', import.meta.url), 'utf8');
const gearsText = readFileSync(
  new URL('../../decide/playbooks/decide/decide.playbook/decide.gears.md', import.meta.url),
  'utf8',
);
// DR-108: the action items are the ones a machine state cites; the
// requirement and test items carry no prompt.
const gears = gearsActionItems(gearsText);
const itemBodies = gearsItemBodies(gearsText);

type Action = string | { type: string; params?: unknown };
type Arm = {
  actions?: Action | readonly Action[];
  guard?: (args: { context: DecideContext; event: unknown }) => boolean;
  target?: string;
};
type RawState = {
  type?: string;
  initial?: string;
  description?: string;
  tags?: readonly string[];
  meta?: unknown;
  states?: Record<string, RawState>;
  invoke?: { onDone?: Arm | readonly Arm[]; onError?: Arm | readonly Arm[] };
  on?: Record<string, Arm | readonly Arm[]>;
};
const root = (decideMachine as unknown as { config: RawState & { states: Record<string, RawState> } }).config;
const states = root.states;
const steps = machineSteps(decideMachine);

const of = (item: string) => stateOf(decideMachine, item);
const SETUP = of('decide-21');
const OBSERVATION = of('decide-22');
const CODER_PROPOSAL = of('decide-1');
const REVIEWER_PROPOSAL = of('decide-2');
const SYNTHESIS = of('decide-3');
const CHECK = of('decide-23');
const CORRECTION = of('decide-24');
const REVIEW = of('decide-4');

const allStates = (within: Record<string, RawState>): Array<[string, RawState]> =>
  Object.entries(within).flatMap(([id, state]) => [[id, state] as [string, RawState], ...allStates(state.states ?? {})]);
const stateNamed = (id: string): RawState => Object.fromEntries(allStates(states))[id]!;

// A check that has passed, before any review assessment.
const BEFORE = `${'0'.repeat(40)} ${'1'.repeat(40)}`;
const CONTEXT: DecideContext = {
  callerTopic: 'Choose a durable design.',
  baseCommit: '0'.repeat(40),
  before: BEFORE,
  coderProposal: 'Coder proposes package items.',
  reviewerProposal: 'Reviewer proposes one DR.',
  coderOutput: 'Committed the synthesized design.',
  checkResult: 'a'.repeat(40),
  decideCommit: 'a'.repeat(40),
  corrected: false,
  pendingBossQuestions: {},
  bossReplies: {},
};

const done = (output: unknown) => ({ type: 'xstate.done.actor.worker', output });
const script = (guard: string, exitStatus: number, stdout = 'text') => done({ guard, exitStatus, stdout });

/** Where the first arm that admits the event leads. */
function route(arms: Arm | readonly Arm[] | undefined, event: unknown, context: DecideContext = CONTEXT): string | undefined {
  const list = arms === undefined ? [] : Array.isArray(arms) ? (arms as readonly Arm[]) : [arms as Arm];
  return list
    .find(({ guard }) => guard === undefined || guard({ context, event }))
    ?.target?.replace(/^#/, '');
}
const settles = (item: string, event: unknown, context?: DecideContext) =>
  route(stateNamed(of(item)).invoke?.onDone, event, context);

describe('DECIDE Source, GEARS, and FSM agreement', () => {
  it('preserves every authored instruction of the protected source', () => {
    expect(checkSourceGearsContract(sourceText, gearsText)).toEqual([]);
  });

  it('declares local roles, their overlap and the schema-4 profile', () => {
    expect(sourceText).toContain('\nRoles:\n\n- Coder\n- Reviewer\n');
    expect(gearsText).toContain('\nRoles:\n\n- Coder\n- Reviewer\n');
    expect(concurrentRoleSets).toEqual([['coder', 'reviewer']]);
    expect(decideRegistry).toMatchObject({
      id: 'decide',
      command: 'decide',
      artifactSchema: 4,
      runtimeProfile: { kind: 'shared-factory', compat: { artifactSchema: 4, runtimeAbi: 1 } },
      requiredRoleIds: ['coder', 'reviewer'],
      concurrentRoleSets: [['coder', 'reviewer']],
    });
    expect(validateDecideOptions(undefined)).toEqual({});
    expect(decideRegistry.createRuntime).toHaveLength(1);
    expect(() => validateDecideOptions({ coderLlm: 'stale' })).toThrow(
      'captain.options.playbooks.decide.options.coderLlm',
    );
  });

  it('runs each action item once, in source order, and nothing for a requirement', () => {
    const actions = ['decide-21', 'decide-22', 'decide-1', 'decide-2', 'decide-3', 'decide-23', 'decide-24', 'decide-4'];
    expect(gears.map(({ id }) => id)).toEqual(actions);
    expect(steps.map(({ sourceItem, actor }) => [sourceItem, actor])).toEqual([
      ['decide-21', 'script'],
      ['decide-22', 'script'],
      ['decide-1', 'player'],
      ['decide-2', 'player'],
      ['decide-3', 'player'],
      ['decide-23', 'script'],
      ['decide-24', 'player'],
      ['decide-4', 'playbook'],
    ]);
    for (const { id, body } of itemBodies) {
      if (actions.includes(id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
    // Both proposals run at once; every other step runs alone.
    const [parallel, ...others] = Object.values(states).filter(({ type }) => type === 'parallel');
    expect(others).toEqual([]);
    expect(Object.values(parallel!.states!).map(({ initial }) => initial)).toEqual([CODER_PROPOSAL, REVIEWER_PROPOSAL]);
  });

  it('keeps every prompt, command and result contract verbatim', () => {
    for (const { stateId, sourceItem, actor, input: inputOf } of steps) {
      const item = gearsItemFor(gears, sourceItem)!;
      const input = inputOf(CONTEXT) as PlayerInput & ScriptInput;
      const state = stateNamed(stateId);
      const authored = item.results.map(({ guard, description }) => [guard, description]);
      const role = actor === 'player' ? item.player!.toLowerCase() : undefined;
      expect(state.meta, stateId).toEqual({
        playbook: { stateId, description: state.description, ...(role === undefined ? {} : { role }) },
      });
      expect(state.tags).toEqual([actor === 'playbook' ? 'playbook.suspended' : 'playbook.busy']);
      if (actor === 'player') {
        expect(input.role).toBe(role);
        expect(input.prompt).toBe(item.prompt.join('\n'));
        expect(Object.entries(input.result).slice(0, -1)).toEqual(authored);
        expect(input.result.needsBossReply).toContain('question:');
      } else if (actor === 'script') {
        // The runtime binds the values; the machine hands over the authored
        // command and exactly the values it names.
        expect(item.script).toBe(true);
        expect(input.command).toBe(item.prompt.join('\n'));
        expect(input.values).toEqual(sourceItem === 'decide-23' ? { before: BEFORE } : {});
        expect(input.keepStdout).toBe(true);
        expect(Object.entries(input.result)).toEqual(authored);
      }
    }
    expect([...verbatimFieldsFromGears(gearsText)].sort()).toEqual(['coderOutput', 'coderProposal', 'reviewerProposal']);
  });

  it('gives neither proposal call the other proposal, and the synthesis only the one Coder has not written', () => {
    const input = (item: string) => steps.find(({ sourceItem }) => sourceItem === item)!.input(CONTEXT);
    for (const item of ['decide-1', 'decide-2']) {
      expect(input(item)).toMatchObject({ callerTopic: CONTEXT.callerTopic });
      expect(input(item)).not.toHaveProperty('coderProposal');
      expect(input(item)).not.toHaveProperty('reviewerProposal');
    }
    expect(input('decide-3')).toMatchObject({ callerTopic: CONTEXT.callerTopic, reviewerProposal: CONTEXT.reviewerProposal });
    expect(input('decide-3')).not.toHaveProperty('coderProposal');
  });

  it('relays the authored request to REVIEW, naming the checked commits', () => {
    const { stateId, input } = steps.find(({ sourceItem }) => sourceItem === 'decide-4')!;
    const values: Record<string, string> = {
      'caller-topic': CONTEXT.callerTopic!,
      'base-commit': CONTEXT.baseCommit!,
      'check-result': CONTEXT.checkResult!,
      'coder-proposal': CONTEXT.coderProposal!,
      'coder-output': CONTEXT.coderOutput!,
    };
    expect(input(CONTEXT)).toEqual({
      stateId,
      sourceItem: 'decide-4',
      playbookId: 'review',
      text: gearsItemFor(gears, 'decide-4')!.prompt.join('\n')
        .replace(/<([a-z-]+)>/g, (_token, name: string) => values[name]!),
    });
  });

  it('routes every result of a step to what follows it', () => {
    const asks = done({ guard: 'needsBossReply', question: 'Which scope?' });
    const nothing = done({ guard: 'noOutcome' });
    const table: Array<[string, unknown, string, Partial<DecideContext>?]> = [
      ['decide-21', script('ready', 0), OBSERVATION],
      ['decide-21', script('refused', 1), 'failed'],
      // An exit status that contradicts the result is no result.
      ['decide-21', script('ready', 1), 'failed'],
      ['decide-22', script('observed', 0, BEFORE), 'proposals'],
      ['decide-22', script('refused', 1), 'failed'],
      ['decide-1', done({ guard: 'proposed', coderProposal: 'x' }), 'coderProposalDone'],
      ['decide-1', asks, 'coderProposalWait'],
      ['decide-1', done({ guard: 'proposed' }), 'failed'],
      ['decide-1', done({ guard: 'needsBossReply', question: '  ' }), 'failed'],
      ['decide-1', nothing, 'failed'],
      ['decide-2', done({ guard: 'proposed', reviewerProposal: 'x' }), 'reviewerProposalDone'],
      ['decide-2', asks, 'reviewerProposalWait'],
      ['decide-2', nothing, 'failed'],
      ['decide-3', done({ guard: 'synthesized', coderOutput: 'x' }), CHECK],
      ['decide-3', asks, 'awaitBossReply'],
      ['decide-3', done({ guard: 'synthesized' }), 'failed'],
      ['decide-3', nothing, 'failed'],
      ['decide-23', script('passed', 0), REVIEW],
      ['decide-23', script('refused', 1), CORRECTION],
      ['decide-23', script('refused', 1), 'failed', { corrected: true }],
      ['decide-23', script('passed', 0), REVIEW, { corrected: true }],
      ['decide-24', done({ guard: 'replied' }), CHECK],
      ['decide-24', asks, 'awaitBossReply'],
      ['decide-24', nothing, 'failed'],
      ['decide-4', done({ verdict: 'clean', evaluatedRevision: 'b'.repeat(40), reviewerOutput: 'None.' }), 'complete'],
      ['decide-4', done({ verdict: 'ready-with-findings', evaluatedRevision: 'b'.repeat(64), reviewerOutput: 'F1.' }), 'readyWithFindings'],
      ['decide-4', done({ verdict: 'blocked', evaluatedRevision: 'b'.repeat(40), reviewerOutput: 'F1.' }), 'reviewBlocked'],
      ['decide-4', done({ approvedCommit: 'latest', noUnsettledFindings: true }), 'reviewFailed'],
    ];
    for (const [item, event, target, context] of table) {
      expect(settles(item, event, { ...CONTEXT, ...context }), `${item} ${JSON.stringify(event)}`).toBe(target);
    }
    const fails = (item: string, error: unknown) =>
      route(stateNamed(of(item)).invoke?.onError, { type: 'xstate.error.actor.worker', error });
    for (const { sourceItem } of steps) expect(fails(sourceItem, new Error('down')), sourceItem).toBe('failed');
    expect(fails('decide-4', Object.assign(new Error('aborted'), {
      result: { status: 'aborted', playbookId: 'review', childSessionId: 'child' },
    }))).toBe('reviewFailed');
  });

  // delivered-runs-6
  it('declares its two milestones on the two successful endings of the review, and nowhere else', () => {
    const milestone = (meaning: string) => ({
      type: 'playbook.deliveryMilestone',
      params: { key: 'decide', meaning, complete: true, identifiers: [{ name: 'evaluatedRevision', from: 'result', path: ['evaluatedRevision'] }] },
    });
    const declared = allStates(states).flatMap(([id, { invoke, on }]) =>
      [invoke?.onDone, invoke?.onError, ...Object.values(on ?? {})].flat().flatMap((arm) =>
        [arm?.actions].flat()
          .filter((action) => typeof action === 'object' && action.type === 'playbook.deliveryMilestone')
          .map((action) => [id, arm!.target, action])));
    expect(declared).toEqual([
      [REVIEW, 'complete', milestone('Reviewed decision committed')],
      [REVIEW, 'readyWithFindings', milestone('Decision committed, review findings remain')],
    ]);
    expect(stateNamed(REVIEW).meta).not.toHaveProperty('playbook.delivery');
    for (const meaning of ['Reviewed decision committed', 'Decision committed, review findings remain']) {
      expect(sourceText).toContain(`(\`complete milestone: decide\`): "${meaning}", identified by \`<evaluated-revision>\`.`);
      expect(gearsText).toContain(`shall establish the complete delivery milestone \`decide\`, "${meaning}", identified by \`evaluatedRevision\`.`);
    }
  });

  it('jumps only to the proposals together or to the synthesis, and only from what each needs', () => {
    const jump = (targetId: string, context: Partial<DecideContext> = {}, bossIntent?: string) =>
      route(root.on!.BOSS_INTERRUPT, { type: 'BOSS_INTERRUPT', targetId, ...(bossIntent === undefined ? {} : { bossIntent }) }, { ...CONTEXT, ...context });
    expect(jump('proposals')).toBe('proposals');
    expect(jump('proposals', { callerTopic: undefined })).toBeUndefined();
    expect(jump('proposals', { callerTopic: undefined }, 'New topic.')).toBe('proposals');
    expect(jump('synthesis')).toBe(SYNTHESIS);
    expect(jump('synthesis', { reviewerProposal: undefined })).toBeUndefined();
    for (const target of ['proposals', 'synthesis']) expect(jump(target, { before: undefined }, 'x'), target).toBeUndefined();
    for (const { stateId } of steps) if (stateId !== SYNTHESIS) expect(jump(stateId), stateId).toBeUndefined();
  });

  it('publishes a distinct truthful terminal for each outcome', () => {
    const finals = Object.entries(states).filter(([, state]) => state.type === 'final');
    const meta = Object.fromEntries(finals.map(([id, state]) => [id, state.meta]));
    const expected = { complete: 'success', readyWithFindings: 'success', reviewBlocked: 'failure', reviewFailed: 'failure' };
    expect(Object.keys(meta).sort()).toEqual(Object.keys(expected).sort());
    for (const [stateId, terminal] of Object.entries(expected)) {
      expect(meta[stateId]).toEqual({ playbook: { stateId, description: states[stateId]!.description, terminal } });
    }
    expect(new Set(finals.map(([, { description }]) => description)).size).toBe(4);
    const output = (decideMachine.config as unknown as { output: (args: { context: DecideContext }) => unknown }).output;
    expect(() => output({ context: CONTEXT })).toThrow(/without a terminal result/);
  });
});

type Work = (input: PlayerInput) => unknown;
/** The machine alone, its commands answered and its players scripted. */
function start(player: Work) {
  const inputs: PlayerInput[] = [];
  const actor = createActor(decideMachine.provide({
    actors: {
      script: fromPromise(async ({ input }: { input: ScriptInput }) => (
        input.stateId === SETUP
          ? { guard: 'ready', exitStatus: 0, stdout: CONTEXT.baseCommit! }
          : { guard: 'observed', exitStatus: 0, stdout: BEFORE }) as never),
      player: fromPromise(async ({ input }: { input: PlayerInput }) => {
        inputs.push(input);
        return await player(input) as never;
      }),
    },
  })).start();
  actor.send({ type: 'BOSS_INTENT', bossIntent: 'Choose a design.' });
  return { actor, inputs };
}

describe('DECIDE proposal join and failures', () => {
  it('stages each proposal in its branch and promotes both only at the join', async () => {
    const settle: Partial<Record<string, (output: unknown) => void>> = {};
    const { actor, inputs } = start(({ stateId }) => new Promise((resolve) => { settle[stateId] = resolve; }));
    await waitFor(actor, () => inputs.length === 2);
    settle[CODER_PROPOSAL]!({ guard: 'proposed', coderProposal: 'Coder proposal' });
    const staged = await waitFor(actor, ({ context }) => context.stagedCoderProposal !== undefined);
    expect(staged.context.coderProposal).toBeUndefined();
    settle[REVIEWER_PROPOSAL]!({ guard: 'proposed', reviewerProposal: 'Reviewer proposal' });
    const joined = await waitFor(actor, (snapshot) => snapshot.matches(SYNTHESIS as never));
    expect(joined.context).toMatchObject({ coderProposal: 'Coder proposal', reviewerProposal: 'Reviewer proposal' });
    expect(joined.context.stagedCoderProposal).toBeUndefined();
    expect(joined.context.stagedReviewerProposal).toBeUndefined();
    actor.stop();
  });

  it.each([
    ['its actor', new Error('player is down'), { name: 'Error', message: 'player is down' }],
    ['its output', { guard: 'needsBossReply', question: '  ' }, { name: 'MalformedOutput' }],
  ])("clears the sibling's question when a proposal fails by %s", async (_label, failure, lastError) => {
    let settle!: () => void;
    const { actor } = start(async ({ stateId }) => {
      if (stateId === REVIEWER_PROPOSAL) return { guard: 'needsBossReply', question: 'Which scope?' };
      await new Promise<void>((resolve) => { settle = resolve; });
      if (failure instanceof Error) throw failure;
      return failure;
    });
    await waitFor(actor, ({ context }) => context.pendingBossQuestions.reviewerProposal !== undefined);
    settle();
    const failed = await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    expect(failed.context).toMatchObject({ pendingBossQuestions: {}, bossReplies: {}, lastError });
    // A JSON-safe record, never the thrown value itself.
    expect(failed.context.lastError).not.toBeInstanceOf(Error);
    actor.stop();
  });

  it('gives the resumed synthesis its question and answer, and keeps neither when it fails', async () => {
    const replies: unknown[] = [{ guard: 'needsBossReply', question: 'Which package owns it?' }, new Error('player is down')];
    const { actor, inputs } = start(({ stateId }) => {
      if (stateId === CODER_PROPOSAL) return { guard: 'proposed', coderProposal: 'Coder proposal' };
      if (stateId === REVIEWER_PROPOSAL) return { guard: 'proposed', reviewerProposal: 'Reviewer proposal' };
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return next;
    });
    await waitFor(actor, (snapshot) => snapshot.matches('awaitBossReply'));
    actor.send({ type: 'BOSS_REPLY', questionId: SYNTHESIS as 'synthesis', answer: 'The runtime package.' });
    const failed = await waitFor(actor, (snapshot) => snapshot.matches('failed'));
    expect(inputs.at(-1)).toMatchObject({
      stateId: SYNTHESIS,
      pendingBossQuestion: { question: 'Which package owns it?', sourceItem: 'decide-3' },
      bossReply: 'The runtime package.',
    });
    expect(failed.context).toMatchObject({ pendingBossQuestions: {}, bossReplies: {}, lastError: { message: 'player is down' } });
    actor.stop();
  });
});
