// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getInitialSnapshot, getNextSnapshot } from 'xstate';

import {
  checkSourceGearsContract,
  gearsActionItems,
  gearsItemBodies,
  gearsItemFor,
  verbatimFieldsFromGears,
} from '../../../scripts/check-slc-source-gears.mjs';
import {
  concurrentRoleSets,
  prMachine,
  type PlaybookInput,
  type PlayerInput,
  type PrContext,
  type ScriptInput,
} from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import prRegistry from '../../pr/playbooks/pr/pr.playbook/pr.registry.js';
import { machineSteps, stateOf } from '../code.playbook/test-support/machine-items.js';

const source = readFileSync(new URL('../../pr/playbooks/pr/pr.md', import.meta.url), 'utf8');
const gearsText = readFileSync(new URL('../../pr/playbooks/pr/pr.playbook/pr.gears.md', import.meta.url), 'utf8');
// DR-108: the action items are the ones a machine state cites; the
// requirement and test items carry no prompt.
const gears = gearsActionItems(gearsText);
const itemBodies = gearsItemBodies(gearsText);
const steps = machineSteps(prMachine);

const of = (item: string) => stateOf(prMachine, item);
const OPENING = of('pr-1');
const HEAD_READ = of('pr-129');
const CHECK_WAIT = of('pr-2');
const DIAGNOSIS = of('pr-40');
const REPAIR = of('pr-3');
const FIX_PUBLICATION = of('pr-4');
const CONFIRMATION = of('pr-6');
const LOCAL_UPDATE = of('pr-7');

interface RawState {
  readonly type?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly meta?: unknown;
}
const rawStates = (prMachine as unknown as { config: { states: Record<string, RawState> } }).config.states;

const HEAD = '0123456789abcdef0123456789abcdef01234567';
const FIX = 'b'.repeat(40);
// An open delivery whose repair CODE has reviewed.
const CONTEXT: PrContext = {
  callerInput: 'Deliver the reviewed branch for issue #12.',
  openingOutcome: 'opened',
  openingReport: 'Clean independent review and verification passed for the complete delivery.',
  originalEvaluatedRevision: HEAD,
  diagnosis: 'Apply the supported repository repair.',
  repairHistory: [],
  pullRequest: '12',
  pullRequestUrl: 'https://github.com/acme/widgets/pull/12',
  pullRequestRepository: 'github.com/acme/widgets',
  pullRequestBase: 'main',
  deliveryBranch: 'issue-12-fix-retry',
  publishedHead: HEAD,
  reviewedFixHead: FIX,
  mergePolicy: 'repository',
  mergeAction: 'repository',
};
const PULL_REQUEST = { pullRequest: CONTEXT.pullRequest, pullRequestUrl: CONTEXT.pullRequestUrl };
const PINS = {
  'pull-request': CONTEXT.pullRequest,
  'pull-request-url': CONTEXT.pullRequestUrl,
  'pull-request-repository': CONTEXT.pullRequestRepository,
  'pull-request-base': CONTEXT.pullRequestBase,
  'delivery-branch': CONTEXT.deliveryBranch,
  'published-head': HEAD,
};
const OPENED = {
  guard: 'opened', pullRequest: 12, pullRequestUrl: CONTEXT.pullRequestUrl,
  pullRequestRepository: CONTEXT.pullRequestRepository, pullRequestBase: CONTEXT.pullRequestBase,
  deliveryBranch: CONTEXT.deliveryBranch, mergePolicy: 'squash', coderOutput: 'The pull request is open.',
};
const { mergePolicy: _policy, ...REPORTED_MERGED } = { ...OPENED, guard: 'reportedMerged' };

type Snapshot = ReturnType<typeof getInitialSnapshot<typeof prMachine>>;

/** What follows a step that settles so, with no actor started. */
function settle(stateId: string, result: { output?: unknown; error?: unknown }, context: Partial<PrContext> = {}): Snapshot {
  const id = (prMachine.root.states as Record<string, { invoke: { id: string }[] }>)[stateId]!.invoke[0]!.id;
  return getNextSnapshot(
    prMachine,
    prMachine.resolveState({ value: stateId, context: { ...CONTEXT, ...context } }),
    { type: `xstate.${Object.hasOwn(result, 'error') ? 'error' : 'done'}.actor.${id}`, ...result } as never,
  );
}
const exit = (guard: string, exitStatus: number) => ({ output: { guard, exitStatus } });
const inputAt = (item: string, context: object) => steps.find(({ sourceItem }) => sourceItem === item)!.input(context);
const refused = (context: PrContext) => settle(CONFIRMATION, exit('mergeRefused', 1), context);
const confirmed = (context: PrContext) => settle(CONFIRMATION, exit('merged', 0), context);

describe('PR Source, GEARS, and FSM agreement', () => {
  it('preserves every authored instruction and command of the protected source', () => {
    expect(checkSourceGearsContract(source, gearsText)).toEqual([]);
  });

  it('declares the one Coder role and the schema-4 profile', () => {
    expect(source.match(/Roles:\n\n((?:- .+\n)+)/)?.[1]).toBe('- Coder\n');
    expect(gearsText).toContain('\nRoles:\n\n- Coder\n');
    expect(concurrentRoleSets).toEqual([]);
    expect(prRegistry).toMatchObject({
      id: 'pr', command: 'pr', artifactSchema: 4,
      runtimeProfile: { kind: 'shared-factory', compat: { artifactSchema: 4, runtimeAbi: 1 } },
      requiredRoleIds: ['coder'], concurrentRoleSets: [],
    });
    expect(prRegistry.createRuntime).toHaveLength(1);
  });

  it('runs each action item once and nothing for a requirement', () => {
    const actions = [
      ['pr-129', 'script'], ['pr-1', 'player'], ['pr-2', 'script'], ['pr-40', 'player'], ['pr-3', 'playbook'],
      ['pr-4', 'script'], ['pr-6', 'script'], ['pr-7', 'script'],
    ];
    expect(new Map(steps.map(({ sourceItem, actor }) => [sourceItem, actor]))).toEqual(new Map(actions as [string, string][]));
    expect(steps).toHaveLength(actions.length);
    expect(gears.map(({ id }) => id)).toEqual(actions.map(([id]) => id));
    for (const { id, body } of itemBodies) {
      if (actions.some(([action]) => action === id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
  });

  it('keeps every prompt, command and result contract verbatim', () => {
    const values: Record<string, object> = {
      'pr-129': {},
      'pr-2': { ...PINS, 'merge-policy': 'repository' },
      'pr-4': { ...PINS, 'reviewed-fix-head': FIX },
      'pr-6': { ...PINS, 'merge-action': 'repository' },
      'pr-7': PINS,
    };
    for (const { stateId, sourceItem, actor, input: inputOf } of steps) {
      const item = gearsItemFor(gears, sourceItem)!;
      const input = inputOf(CONTEXT) as PlayerInput & ScriptInput;
      const state = rawStates[stateId]!;
      const authored = item.results.map(({ guard, description }) => [guard, description]);
      expect(state.meta, stateId).toEqual({
        playbook: { stateId, description: state.description, ...(actor === 'player' ? { role: 'coder' } : {}) },
      });
      expect(state.tags).toEqual([actor === 'playbook' ? 'playbook.suspended' : 'playbook.busy']);
      if (actor === 'player') {
        expect(item.player).toBe('Coder');
        expect(input.role).toBe('coder');
        expect(input.prompt).toBe(item.prompt.join('\n'));
        expect(Object.entries(input.result).slice(0, -1)).toEqual(authored);
        expect(input.result.needsBossReply).toContain('question:');
      } else if (actor === 'script') {
        // The runtime binds the values; the machine hands over the authored
        // command and exactly the values it names.
        expect(item.script).toBe(true);
        expect(input.command).toBe(item.prompt.join('\n'));
        expect(input.values).toEqual(values[sourceItem]);
        const named = (input.command.match(/'<[a-z-]+>'/g) ?? []).map((token) => token.slice(2, -2));
        expect([...new Set(named)].sort()).toEqual(Object.keys(input.values).sort());
        expect(input.keepStdout, sourceItem).toBe(sourceItem === 'pr-129' ? true : undefined);
        expect(Object.entries(input.result)).toEqual(authored);
      }
    }
    expect([...verbatimFieldsFromGears(gearsText)]).toEqual(['coderOutput']);
  });

  it('relays the authored repair request to CODE, omitting only what it does not have', () => {
    const history = [{ publishedHead: HEAD, diagnosis: 'First remedy.', finalEvaluatedRevision: FIX }];
    const values: Record<string, string> = {
      'caller-input': 'Deliver issue #12.\n\nKeep the retry limit.',
      'opening-report': CONTEXT.openingReport!,
      'original-evaluated-revision': HEAD,
      'pull-request-url': CONTEXT.pullRequestUrl!,
      'published-head': HEAD,
      diagnosis: CONTEXT.diagnosis!,
      'repair-history': JSON.stringify(history),
      'pull-request': '12',
      'pull-request-repository': CONTEXT.pullRequestRepository!,
      'pull-request-base': 'main',
      'delivery-branch': CONTEXT.deliveryBranch!,
    };
    const input = inputAt('pr-3', { ...CONTEXT, callerInput: values['caller-input'], repairHistory: history }) as PlaybookInput;
    expect(input).toEqual({
      stateId: REPAIR, sourceItem: 'pr-3', playbookId: 'code',
      text: gearsItemFor(gears, 'pr-3')!.prompt.join('\n').replace(/<([a-z-]+)>/g, (token, name: string) =>
        (values[name] ?? token).split('\n').map((line, index) => index === 0 ? line : `> ${line}`.trimEnd()).join('\n')),
    });
    expect((inputAt('pr-3', { ...CONTEXT, diagnosis: undefined }) as PlaybookInput).text).not.toContain('<diagnosis>');
  });

  it('pins the exact head on auto-merge and both checked submissions', () => {
    const wait = (inputAt('pr-2', CONTEXT) as ScriptInput).command;
    expect(wait).toMatch(/\benablePullRequestAutoMerge\s*\(\s*input:\s*\{[^}]*\bexpectedHeadOid:\s*\$head\b[^}]*\bmergeMethod:\s*\$method\b/);
    expect(wait).not.toMatch(/\b(?:mergePullRequest|enqueuePullRequest)\s*\(/);
    const merge = (inputAt('pr-6', CONTEXT) as ScriptInput).command;
    for (const mutation of ['enqueuePullRequest', 'mergePullRequest']) {
      expect(merge).toMatch(new RegExp(`\\b${mutation}\\s*\\(\\s*input:\\s*\\{[^}]*\\bexpectedHeadOid:\\s*\\$head\\b`));
    }
  });
});

describe('PR routing', () => {
  it('starts from the caller input alone', () => {
    const ready = getInitialSnapshot(prMachine, {});
    expect(ready.value).toBe('ready');
    expect(getNextSnapshot(prMachine, ready, { type: 'BOSS_INTENT', bossIntent: '  ' }).value).toBe('ready');
    const started = getNextSnapshot(prMachine, ready, { type: 'BOSS_INTENT', bossIntent: 'Deliver issue #12.' });
    expect(started.value).toBe(HEAD_READ);
    expect(started.context.callerInput).toBe('Deliver issue #12.');
  });

  it('reads the candidate before Coder works, and only on new caller input', () => {
    const read = settle(HEAD_READ, { output: { guard: 'headRead', exitStatus: 0, stdout: FIX } });
    expect(read.value).toBe(OPENING);
    expect(read.context).toMatchObject({ publishedHead: FIX, originalEvaluatedRevision: FIX });

    const notRead = settle(HEAD_READ, { output: { guard: 'headNotRead', exitStatus: 1, stdout: '' } }, {
      publishedHead: undefined, originalEvaluatedRevision: undefined,
    });
    expect(notRead.value).toBe('failed');
    expect(notRead.context.publishedHead).toBeUndefined();
    expect(notRead.context.lastError).toMatchObject({
      message: 'Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry.',
    });
    // Without its candidate no Coder step can be entered.
    for (const targetId of [OPENING, DIAGNOSIS]) {
      expect(getNextSnapshot(prMachine, notRead, { type: 'BOSS_INTERRUPT', targetId } as never).value).toBe('failed');
    }
    const anew = getNextSnapshot(prMachine, prMachine.resolveState({ value: 'failed', context: CONTEXT }), { type: 'BOSS_INTENT', bossIntent: 'Deliver issue #13.' });
    expect(anew.value).toBe(HEAD_READ);
    expect(anew.context.publishedHead).toBeUndefined();
  });

  it.each([
    [OPENED, CHECK_WAIT, 'squash', undefined],
    [REPORTED_MERGED, CONFIRMATION, undefined, 'confirm-only'],
  ] as const)('goes on from an accepted opening with the candidate it was given (%o)', (output, next, mergePolicy, mergeAction) => {
    const opened = settle(OPENING, { output });
    expect(opened.value).toBe(next);
    expect(opened.context).toMatchObject({
      pullRequest: '12', openingReport: output.coderOutput, publishedHead: HEAD, originalEvaluatedRevision: HEAD,
    });
    expect(opened.context.mergePolicy).toBe(mergePolicy);
    expect(opened.context.mergeAction).toBe(mergeAction);
  });

  it('routes every result of a command by its guard and exit status', () => {
    const rows = [
      [CHECK_WAIT, 'checksPassed', 'checksFailed', CONFIRMATION, DIAGNOSIS],
      [FIX_PUBLICATION, 'fixPublished', 'fixNotPublished', CHECK_WAIT, CONFIRMATION],
      [CONFIRMATION, 'merged', 'mergeRefused', LOCAL_UPDATE, 'mergeUnconfirmed'],
      [LOCAL_UPDATE, 'localDefaultUpdated', 'localDefaultNotUpdated', 'mergedLocalUpdated', 'mergedLocalNotUpdated'],
    ] as const;
    for (const [state, zero, nonzero, success, failure] of rows) {
      expect(settle(state, exit(zero, 0)).value).toBe(success);
      for (const status of [1, 2, 255]) expect(settle(state, exit(nonzero, status)).value).toBe(failure);
      for (const output of [
        { guard: zero, exitStatus: 1 }, { guard: nonzero, exitStatus: 0 }, { guard: nonzero, exitStatus: -1 },
        { guard: zero }, { guard: zero, exitStatus: '0' }, { guard: 'unknown', exitStatus: 0 },
      ]) expect(settle(state, { output }).value, `${state} ${JSON.stringify(output)}`).toBe('failed');
    }
    for (const { stateId } of steps) {
      const rejected = settle(stateId, { error: new Error('The step rejected') });
      expect(rejected.value, stateId).toBe('failed');
      expect(rejected.context.lastError).toMatchObject({ message: 'The step rejected' });
    }
  });

  it('merges by the resolved policy after a passed wait', () => {
    for (const mergePolicy of ['repository', 'merge', 'squash', 'rebase'] as const) {
      const passed = settle(CHECK_WAIT, exit('checksPassed', 0), { mergePolicy, mergeAction: 'confirm-only' });
      expect(passed.value).toBe(CONFIRMATION);
      expect((inputAt('pr-6', passed.context) as ScriptInput).values['merge-action']).toBe(mergePolicy);
    }
  });

  it('routes a diagnosis by its outcome and waits again once per published head', () => {
    const coderOutput = 'Exact diagnostic report, not a routing keyword.';
    const diagnose = (guard: string, context: Partial<PrContext> = {}) =>
      settle(DIAGNOSIS, { output: { guard, coderOutput } }, context);
    const actionable = diagnose('actionable');
    expect(actionable.value).toBe(REPAIR);
    expect(actionable.context.diagnosis).toBe(coderOutput);
    const again = diagnose('waitAgain');
    expect(again.value).toBe(CHECK_WAIT);
    expect(again.context.waitedHead).toBe(HEAD);
    expect(diagnose('waitAgain', { ...again.context, publishedHead: FIX }).value).toBe(CHECK_WAIT);

    for (const pending of [diagnose('blocked'), diagnose('waitAgain', again.context)]) {
      expect(pending.value).toBe(CONFIRMATION);
      expect(pending.context.mergeAction).toBe('confirm-only');
      expect(refused(pending.context)).toMatchObject({
        value: 'checksFailed', output: { status: 'not-merged', reason: 'checks-failed', ...PULL_REQUEST, coderOutput },
      });
      expect(confirmed(pending.context).value).toBe(LOCAL_UPDATE);
    }
    const reported = diagnose('reportedMerged');
    expect(reported.context.mergeAction).toBe('confirm-only');
    expect(refused(reported.context)).toMatchObject({
      value: 'mergeUnconfirmed', output: { status: 'merge-unconfirmed', ...PULL_REQUEST },
    });
    for (const guard of ['actionable', 'blocked', 'reportedMerged', 'waitAgain']) {
      expect(settle(DIAGNOSIS, { output: { guard, coderOutput: ' ' } }).value).toBe('failed');
    }
  });

  it('publishes only a canonical clean CODE result, at its evaluated revision', () => {
    const clean = { status: 'complete', allReviewsPassed: true, lastCodeCommit: HEAD, finalEvaluatedRevision: 'c'.repeat(40) };
    const { lastCodeCommit: _lastCodeCommit, ...withoutCommit } = clean;
    const publish = settle(REPAIR, { output: clean });
    expect(publish.value).toBe(FIX_PUBLICATION);
    expect((inputAt('pr-4', publish.context) as ScriptInput).values).toMatchObject({
      'published-head': HEAD, 'reviewed-fix-head': clean.finalEvaluatedRevision,
    });
    const published = settle(FIX_PUBLICATION, exit('fixPublished', 0), publish.context);
    expect(published.context).toMatchObject({
      publishedHead: clean.finalEvaluatedRevision,
      originalEvaluatedRevision: HEAD,
      repairHistory: [{
        publishedHead: HEAD, diagnosis: CONTEXT.diagnosis, finalEvaluatedRevision: clean.finalEvaluatedRevision,
      }],
    });

    const insufficient = { status: 'ready-with-findings', lastCodeCommit: HEAD, finalEvaluatedRevision: FIX, reviewerOutput: 'Findings remain.' };
    const ok = (output: unknown) => ({ playbookId: 'code', status: 'ok', output });
    const childError = (result: object) => ({
      error: Object.assign(new Error('Authored child stop'), { result: { playbookId: 'code', childSessionId: 'code-1', ...result } }),
    });
    const stop = { name: 'ChildError', message: 'Repair did not complete.' };
    const failures: Array<[{ output?: unknown; error?: unknown }, unknown]> = [
      ...[insufficient, { ...clean, allReviewsPassed: false },
        ...['not-an-oid', HEAD.slice(1), HEAD.toUpperCase()].map((lastCodeCommit) => ({ ...clean, lastCodeCommit })), withoutCommit,
        { ...clean, finalEvaluatedRevision: 'not-an-oid' }, { ...clean, finalEvaluatedRevision: HEAD }, { ...clean, extra: 1 }]
        .map((output): [{ output: unknown }, unknown] => [{ output }, ok(output)]),
      [childError({
        status: 'ok', output: insufficient,
        terminal: { stateId: 'reviewFailed', kind: 'failure', description: 'Child did not prove repair.' },
      }), ok(insufficient)],
      ...['error', 'aborted'].map((status): [{ error: unknown }, unknown] =>
        [childError({ status, error: stop }), { playbookId: 'code', status, error: stop }]),
    ];
    for (const [event, childResult] of failures) {
      const pending = settle(REPAIR, event);
      expect(pending.value, JSON.stringify(childResult)).toBe(CONFIRMATION);
      expect(pending.context.mergeAction).toBe('confirm-only');
      expect(refused(pending.context)).toMatchObject({
        value: 'fixFailed', output: { status: 'not-merged', reason: 'fix-failed', ...PULL_REQUEST, childResult },
      });
      expect(confirmed(pending.context).value).toBe(LOCAL_UPDATE);
    }
    // Neither a failed call nor output JSON cannot carry is an authored result.
    expect(settle(REPAIR, { output: { score: Number.NaN } }).value).toBe('failed');
  });

  it('confirms the merge read-only after a refused fix publication', () => {
    const pending = settle(FIX_PUBLICATION, exit('fixNotPublished', 1));
    expect(pending.context).toMatchObject({ mergeAction: 'confirm-only', publishedHead: HEAD });
    expect(refused(pending.context)).toMatchObject({
      value: 'fixNotPublished', output: { status: 'not-merged', reason: 'fix-not-published', ...PULL_REQUEST },
    });
    expect(confirmed(pending.context).value).toBe(LOCAL_UPDATE);
  });

  it('returns a Boss answer to the call that asked', () => {
    for (const [state, sourceItem] of [[OPENING, 'pr-1'], [DIAGNOSIS, 'pr-40']] as const) {
      const question = settle(state, { output: { guard: 'needsBossReply', question: 'Which remedy is authorized?' } });
      expect(question.value).toBe('awaitBossReply');
      expect(question.context.pendingBossQuestion).toEqual({
        questionId: state, resumeStateId: state, sourceItem, asker: { kind: 'role', roleId: 'coder' },
        question: 'Which remedy is authorized?',
      });
      const reply = (answer: string, questionId = state) =>
        getNextSnapshot(prMachine, question, { type: 'BOSS_REPLY', questionId, answer } as never);
      expect(reply('Use the new remedy.').value).toBe(state);
      expect(reply('Use the new remedy.').context.bossReply).toBe('Use the new remedy.');
      for (const bad of [reply(' '), reply('Yes.', 'elsewhere')]) {
        expect(bad.value).toBe('failed');
        expect(bad.context.pendingBossQuestion).toBeUndefined();
      }
      expect(settle(state, { output: { guard: 'needsBossReply', question: ' ' } }).value).toBe('failed');
    }
  });

  it('jumps only to a Coder step, only from what it needs, and drops a retained failure', () => {
    const jump = (targetId: string, context: Partial<PrContext> = {}) =>
      getNextSnapshot(prMachine, prMachine.resolveState({
        value: 'failed',
        context: { ...CONTEXT, retainedFailure: 'checksFailed', childResult: { playbookId: 'code' }, mergeAction: 'confirm-only', ...context },
      }), { type: 'BOSS_INTERRUPT', targetId } as never);
    const unrepaired = { reviewedFixHead: undefined };
    for (const target of [OPENING, DIAGNOSIS]) {
      const jumped = jump(target, unrepaired);
      expect(jumped.value).toBe(target);
      for (const field of ['retainedFailure', 'childResult', 'mergeAction'] as const) {
        expect(jumped.context[field], field).toBeUndefined();
      }
    }
    for (const missing of ['callerInput', 'publishedHead'] as const) {
      expect(jump(OPENING, { ...unrepaired, [missing]: undefined }).value, missing).toBe('failed');
    }
    // The commit a repair started from is no candidate any more.
    const actionable = settle(DIAGNOSIS, { output: { guard: 'actionable', coderOutput: 'Raise the timeout.' } }, unrepaired).context;
    expect(jump(OPENING, actionable).value).toBe('failed');
    expect(jump(DIAGNOSIS, actionable).value).toBe(DIAGNOSIS);
    for (const missing of ['mergePolicy', 'publishedHead', 'deliveryBranch'] as const) {
      expect(jump(DIAGNOSIS, { [missing]: undefined }).value, missing).toBe('failed');
    }
    for (const { stateId, actor } of steps) if (actor !== 'player') expect(jump(stateId).value, stateId).toBe('failed');
  });

  it('publishes a distinct truthful terminal for each outcome', () => {
    const terminals = {
      notPublished: 'failure', checksFailed: 'failure', fixFailed: 'failure', fixNotPublished: 'failure', mergeUnconfirmed: 'failure',
      // DR-048: the merge is the delivery, whatever became of the local branch.
      mergedLocalUpdated: 'success', mergedLocalNotUpdated: 'success',
    };
    const finals = Object.entries(rawStates).filter(([, { type }]) => type === 'final');
    expect(Object.fromEntries(finals.map(([id, { meta }]) => [id, meta]))).toEqual(
      Object.fromEntries(Object.entries(terminals).map(([stateId, terminal]) =>
        [stateId, { playbook: { stateId, description: rawStates[stateId]!.description, terminal } }])),
    );
    expect(new Set(finals.map(([, { description }]) => description)).size).toBe(finals.length);
    for (const id of ['ready', 'awaitBossReply', 'failed']) expect(rawStates[id]?.tags, id).toEqual(['playbook.parked']);

    expect(settle(OPENING, { output: { guard: 'notPublished', coderOutput: 'Publication refused.' } })).toMatchObject({
      value: 'notPublished', output: { status: 'not-merged', reason: 'not-published', coderOutput: 'Publication refused.' },
    });
    for (const [guard, status, localDefaultUpdated] of [
      ['localDefaultUpdated', 0, true], ['localDefaultNotUpdated', 1, false],
    ] as const) {
      expect(settle(LOCAL_UPDATE, exit(guard, status)).output).toEqual({ status: 'merged', ...PULL_REQUEST, localDefaultUpdated });
    }
  });
});
