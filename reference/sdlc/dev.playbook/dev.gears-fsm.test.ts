// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { transition } from 'xstate';

import {
  checkSourceGearsContract,
  gearsActionItems,
  gearsItemBodies,
  gearsItemFor,
  verbatimFieldsFromGears,
} from '../../../scripts/check-slc-source-gears.mjs';
import {
  concurrentRoleSets,
  devMachine,
  type DevContext,
  type PlayerInput,
} from '../../dev/playbooks/dev/dev.playbook/dev.fsm.js';
import devRegistry, { validateDevOptions } from '../../dev/playbooks/dev/dev.playbook/dev.registry.js';
import { machineSteps, stateOf } from '../code.playbook/test-support/machine-items.js';

const sourceText = readFileSync(new URL('../../dev/playbooks/dev/dev.md', import.meta.url), 'utf8');
const gearsText = readFileSync(
  new URL('../../dev/playbooks/dev/dev.playbook/dev.gears.md', import.meta.url),
  'utf8',
);
const gears = gearsActionItems(gearsText);
const itemBodies = gearsItemBodies(gearsText);

type RawState = {
  type?: string;
  description?: string;
  tags?: readonly string[];
  meta?: { playbook: Record<string, unknown> };
};
const { states, ...root } = (devMachine as unknown as {
  config: { on?: object; states: Record<string, RawState & { on?: Record<string, unknown> }> };
}).config;
const steps = machineSteps(devMachine);
const of = (item: string) => stateOf(devMachine, item);
const inputOf = (item: string, context: DevContext) =>
  steps.find(({ sourceItem }) => sourceItem === item)!.input(context);

const [ENTRY, DECISION, DESIGN, WORK] = ['a', 'b', 'c', 'd'].map((digit) => digit.repeat(40)) as [string, string, string, string];
const REVIEWED = 'e'.repeat(64);
const BRANCH = { status: 'branched', branch: 'retry/7', issueSummary: 'Issue 7: retries', baseRevision: ENTRY };
const DECIDE = { status: 'complete', decideCommit: DECISION, evaluatedRevision: DESIGN };
const FINDINGS = { ...DECIDE, status: 'ready-with-findings', reviewerOutput: 'F1: cite it.\n\n> Then check.' };
const CODE = { status: 'complete', lastCodeCommit: WORK, finalEvaluatedRevision: REVIEWED, allReviewsPassed: true };
const PR = { status: 'merged', pullRequest: '34', pullRequestUrl: 'https://github.com/example/repo/pull/34', localDefaultUpdated: true };

const CONTEXT: DevContext = {
  developmentRequest: 'Add retries.\nThree times.',
  discussionContext: '',
  runResults: '',
  bossReplyReceived: false,
};
const PENDING = {
  questionId: 'planning', resumeStateId: 'planning', sourceItem: 'dev-1',
  asker: { kind: 'role', roleId: 'analyst' }, question: 'Local or PR?',
} as const;
const ANSWERED: DevContext = { ...CONTEXT, bossReplyReceived: true, pendingBossQuestion: PENDING, bossReply: 'Neither.' };
const plannedAs = (path: DevContext['path'], more: Partial<DevContext> = {}): DevContext => ({
  ...CONTEXT, path, planningResult: 'Path chosen.', deliveryScope: 'The entire authorized change.', ...more,
});
const PLAIN = plannedAs('code');
const DECIDED = plannedAs('decideThenCode', { decideCommit: DECISION, evaluatedRevision: DESIGN });
const ON_BRANCH = { issueSummary: BRANCH.issueSummary, branch: BRANCH.branch, baseRevision: ENTRY };
const VIA_PR = plannedAs('codeViaPullRequest', ON_BRANCH);
const DECIDED_VIA_PR = plannedAs('decideThenCodeViaPullRequest', { ...ON_BRANCH, decideCommit: DECISION, evaluatedRevision: DESIGN });

/** The transition the machine itself takes, with its own guards and actions. */
function follow(stateId: string, context: DevContext, event: object) {
  const from = devMachine.resolveState({ value: stateId as never, context });
  const [next, actions] = transition(devMachine, from, event as never);
  return {
    to: next.value as string,
    context: next.context,
    output: next.output,
    milestones: actions.filter(({ type }) => type === 'playbook.deliveryMilestone')
      .map(({ params }) => params as { key: string; meaning: string; complete: boolean; identifiers: Array<{ name: string; from: string; path: string[] }> })
      .map(({ key, meaning, complete, identifiers }) => [key, meaning, complete, ...identifiers.map(({ name, from: origin, path }) => `${name}=${origin}.${path.join('.')}`)]),
    outcomes: actions.filter(({ type }) => type === 'playbook.acceptedOutcome').map(({ params }) => params),
  };
}
const ends = (kind: 'done' | 'error', item: string, context: DevContext, value: object) =>
  follow(of(item), context, { type: `xstate.${kind}.actor.0.${of(item)}`, ...value });
const returns = (item: string, context: DevContext, output: unknown) => ends('done', item, context, { output });
const throws = (item: string, context: DevContext, error: unknown) => ends('error', item, context, { error });
const childError = (result: object) =>
  Object.assign(new Error('The child did not succeed.'), { result: { childSessionId: 'child', ...result } });

describe('DEV Source, GEARS, and FSM agreement', () => {
  it('preserves every authored instruction of the protected source', () => {
    expect(checkSourceGearsContract(sourceText, gearsText)).toEqual([]);
  });

  it('declares its one role and the schema-4 profile', () => {
    expect(sourceText).toMatch(/Roles:\n\n- Analyst\n(?!-)/);
    expect(gearsText).toMatch(/Roles:\n\n- Analyst\n(?!-)/);
    expect(concurrentRoleSets).toEqual([]);
    expect(devRegistry).toMatchObject({
      id: 'dev',
      command: 'dev',
      artifactSchema: 4,
      runtimeProfile: { kind: 'shared-factory', compat: { artifactSchema: 4, runtimeAbi: 1 } },
      requiredRoleIds: ['analyst'],
      concurrentRoleSets: [],
    });
    expect(devRegistry.createRuntime).toHaveLength(1);
    expect(validateDevOptions(undefined)).toEqual({});
    expect(() => validateDevOptions({ runResults: 'x' })).toThrow('captain.options.playbooks.dev.options.runResults');
  });

  it('advertises default PR delivery and both local exceptions to the Captain', () => {
    expect(devRegistry.intent).toContain(
      'merge through a pull request by default unless Boss asks for local work or the repository has no remote',
    );
  });

  it('runs each action item once, in source order, and nothing for a requirement', () => {
    const actions = ['dev-1', 'dev-5', 'dev-3', 'dev-4', 'dev-2', 'dev-53', 'dev-6'];
    expect(gears.map(({ id }) => id)).toEqual(actions);
    expect(steps.map(({ sourceItem, actor, input }) => [sourceItem, actor, input(CONTEXT).playbookId])).toEqual([
      ['dev-1', 'player', undefined],
      ['dev-5', 'playbook', 'branch'],
      ['dev-3', 'playbook', 'decide'],
      ['dev-4', 'playbook', 'code'],
      ['dev-2', 'playbook', 'code'],
      ['dev-53', 'script', undefined],
      ['dev-6', 'playbook', 'pr'],
    ]);
    for (const { id, body } of itemBodies) {
      if (actions.includes(id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
  });

  it('keeps the planning prompt and its results verbatim', () => {
    const item = gearsItemFor(gears, 'dev-1')!;
    const input = inputOf('dev-1', ANSWERED) as PlayerInput;
    expect(item.player).toBe('Analyst');
    expect(input).toMatchObject({
      role: 'analyst',
      prompt: item.prompt.join('\n'),
      developmentRequest: CONTEXT.developmentRequest,
      pendingBossQuestion: PENDING,
      bossReply: 'Neither.',
    });
    expect(Object.entries(input.result).slice(0, -1))
      .toEqual(item.results.map(({ guard, description }) => [guard, description]));
    expect(input.result.needsBossReply).toContain('question:');
    expect([...verbatimFieldsFromGears(gearsText)]).toEqual(['planningResult']);
    expect(devRegistry.summaryPolicy.copyPasteGuardNames)
      .toEqual(item.results.map(({ guard }) => guard).filter((guard) => guard !== 'discussionComplete'));
    expect(Object.keys(devRegistry.summaryPolicy.stateCountLabels)).toEqual([of('dev-1')]);
  });

  // playbook-38, playbook-52, playbook-53: Analyst resolves routing and leaves
  // decisions and implementation to the playbooks it selects.
  it.each<[string, string[]]>([
    ['design determines whether DECIDE is needed', [
      'For authorized work, choose CODE if existing decisions and spec items settle the design.',
      'Decisions Boss states in the request are settled too, also where the specs say otherwise: CODE brings the specs in line.',
      'Choose DECIDE then CODE if the work depends on a design decision that remains open or contradicted.',
      'The size of the change does not determine the path.',
      'Leave design choices to DECIDE and implementation choices to CODE.',
    ]],
    ['a remote makes PR delivery the default for authorized work', [
      'Use `code via pull request` or `decide then code via pull request` by default when the repository has a remote, including when the request names no issue and says nothing about publication.',
      'Use `code` or `decide then code` only when Boss requests local work or the repository has no remote.',
    ]],
    ['destination, default base, and access are checked read-only', [
      'Plan a new branch by default.',
      'Only when Boss explicitly asks to continue on a named existing branch, carry that request and the exact branch name in the plan.',
      'A branch mention or the current checkout alone does not authorize reuse.',
      'If Boss asks to hold the merge or update an existing PR that this route cannot deliver, ask which route is authorized before branch preparation.',
      'For PR delivery, resolve the GitHub repository and its default base read-only. Check access and which commits the PR would publish from the current HEAD.',
      'If the destination is ambiguous, the remote is unsupported, the default base or local HEAD is missing, or access is unavailable, name the obstacle and ask which viable route Boss wants.',
      'If publication would include pre-existing commits outside the request, identify those commits and ask whether to include them or take another route.',
      'On either branch path, earlier commits within scope need no additional authorization.',
    ]],
    ['planning changes nothing and reads only what routing needs', [
      'Do not change files or commit while planning or discussing the request.',
      'Read the specs and inspect the repository only as far as the routing choice requires.',
      'If the request names a GitHub issue, read the issue and its comments with `gh issue view --comments` and the issue number.',
    ]],
    ['the plan adds no work and its note is short', [
      'The plan and its note add no work to it.',
      'Give the chosen path and a planning note of at most ten lines.',
      'Name the decisions and spec items that settle the work or the open point DECIDE must settle, the scope, the delivery destination (GitHub repository and default base) or reason for local work, and any facts from a named issue and its comments the playbooks need.',
      'Leave design, proposals, implementation instructions and file-level findings to the called playbooks.',
    ]],
    ['one question settles routing or authorization', [
      'Ask one short question only when the answer determines the workflow path, delivery destination, authorized scope of commits, or whether Boss wants work.',
      'State the alternatives and any obstacle.',
      'A question or exploratory discussion alone authorizes no repository work.',
      'Choose `discussion complete` only after a Boss reply settles that no repository work should follow.',
      'A reply that chooses a path asks Boss nothing. A reply that asks Boss chooses no path.',
    ]],
  ])('requires that %s', (_rule, clauses) => {
    for (const clause of clauses) expect((inputOf('dev-1', CONTEXT) as PlayerInput).prompt).toContain(clause);
  });

  it('sends each child exactly its authored request, without the lines whose value is absent', () => {
    // A relayed text stays inside its quote, line by line.
    const filled = (item: string, values: Record<string, string | undefined>) =>
      gearsItemFor(gears, item)!.prompt.flatMap((line) => {
        const token = /<([a-z-]+)>$/.exec(line)?.[1];
        if (token === undefined) return [line];
        const value = values[token];
        if (value === undefined) return [];
        return [line.replace(`<${token}>`, () => value.split('\n').map((part, index) => index === 0 ? part : part === '' ? '>' : `> ${part}`).join('\n'))];
      }).join('\n');
    const scope = 'The entire authorized change.';
    for (const discussionContext of ['', 'Analyst question: Local?\nBoss reply: Yes.\n\nOnly.']) {
      const context: DevContext = {
        ...DECIDED_VIA_PR, discussionContext, planningResult: 'Path chosen.\n\nScope: retries.',
        deliveryScope: scope, lastCodeCommit: WORK, finalEvaluatedRevision: REVIEWED,
      };
      const values = {
        'development-request': context.developmentRequest,
        'discussion-context': discussionContext || undefined,
        'planning-result': context.planningResult,
        'delivery-scope': scope,
        'decide-commit': DECISION,
        'evaluated-revision': DESIGN,
        'design-findings': undefined as string | undefined,
        'issue-summary': BRANCH.issueSummary,
        branch: BRANCH.branch,
        'base-revision': ENTRY,
        'last-code-commit': WORK,
        'final-evaluated-revision': REVIEWED,
      };
      for (const item of ['dev-5', 'dev-3', 'dev-4', 'dev-2', 'dev-6']) {
        expect(inputOf(item, context), item).toMatchObject({ stateId: of(item), sourceItem: item, text: filled(item, values) });
      }
      // The design corrections appear only for a decision with findings.
      expect(inputOf('dev-4', { ...context, designFindings: FINDINGS.reviewerOutput }).text)
        .toBe(filled('dev-4', { ...values, 'design-findings': FINDINGS.reviewerOutput }));
      expect(inputOf('dev-4', context).text).not.toContain('Design corrections');
    }
  });

  it('follows each planning outcome only on what it needs', () => {
    const plan = (guard: string) => ({ guard, planningResult: 'Path chosen.' });
    const table: Array<[object, string, DevContext?]> = [
      [plan('code'), of('dev-2')],
      [plan('decideThenCode'), of('dev-3')],
      [plan('codeViaPullRequest'), of('dev-5')],
      [plan('decideThenCodeViaPullRequest'), of('dev-5')],
      [{ guard: 'needsBossReply', question: 'Local or PR?' }, 'awaitBossReply'],
      [{ guard: 'discussionComplete' }, 'discussionComplete', ANSWERED],
      // No work is never the first reading: a Boss reply has to settle it.
      [{ guard: 'discussionComplete' }, 'failed'],
      [{ guard: 'code', planningResult: ' ' }, 'failed'],
      [{ guard: 'needsBossReply', question: ' ' }, 'failed'],
      [{ guard: 'noOutcome' }, 'failed'],
    ];
    for (const [output, target, context = CONTEXT] of table) {
      const { to, outcomes, milestones } = returns('dev-1', context, output);
      expect(to, JSON.stringify(output)).toBe(target);
      expect(outcomes).toEqual(target === 'failed' ? []
        : [{ source: of('dev-1'), target, acceptedOutcome: (output as { guard: string }).guard }]);
      expect(milestones).toEqual([]);
    }
    expect(returns('dev-1', ANSWERED, { guard: 'discussionComplete' }).output).toEqual({ status: 'discussion-complete' });
    expect(returns('dev-1', ANSWERED, plan('code')).context.discussionContext)
      .toBe('Analyst question: Local or PR?\nBoss reply: Neither.');
    expect(throws('dev-1', CONTEXT, new Error('down'))).toMatchObject({ to: 'failed', context: { lastError: { message: 'down' } } });
  });

  const branchReady = ['branch', 'Local branch prepared', false, 'branch=result.branch', 'baseRevision=result.baseRevision'];
  const reviewed = (complete: boolean) => ['code', 'Reviewed local work', complete, 'finalEvaluatedRevision=result.finalEvaluatedRevision'];

  it('goes on from each child success along the planned path, with its milestones', () => {
    const table: Array<[string, DevContext, object, string, unknown[]]> = [
      ['dev-5', plannedAs('codeViaPullRequest'), BRANCH, of('dev-2'), [branchReady]],
      ['dev-5', plannedAs('codeViaPullRequest'), { ...BRANCH, status: 'continued' }, of('dev-2'), [branchReady]],
      ['dev-5', plannedAs('decideThenCodeViaPullRequest'), BRANCH, of('dev-3'), [branchReady]],
      ['dev-3', plannedAs('decideThenCode'), DECIDE, of('dev-4'), []],
      ['dev-3', plannedAs('decideThenCodeViaPullRequest', ON_BRANCH), FINDINGS, of('dev-4'), []],
      ['dev-2', PLAIN, CODE, 'done', [reviewed(true)]],
      ['dev-4', DECIDED, CODE, 'done', [reviewed(true)]],
      ['dev-2', VIA_PR, CODE, of('dev-53'), [reviewed(false)]],
      ['dev-4', DECIDED_VIA_PR, CODE, of('dev-53'), [reviewed(false)]],
      ['dev-6', VIA_PR, PR, 'done', []],
      ['dev-6', DECIDED_VIA_PR, { ...PR, localDefaultUpdated: false }, 'done', []],
    ];
    for (const [item, context, output, target, milestones] of table) {
      const next = returns(item, context, output);
      expect(next.to, `${item} on ${context.path}`).toBe(target);
      expect(next.milestones, `${item} on ${context.path}`).toEqual(milestones);
      if (target === 'done') {
        expect(next.output).toEqual({ status: 'complete', childPlaybookId: item === 'dev-6' ? 'pr' : 'code', childOutput: output });
      }
    }
    // PR's own milestones are DEV's; no other child's are.
    for (const [id, state] of Object.entries(states)) {
      expect(state.meta?.playbook.delivery, id).toEqual(id === of('dev-6') ? { relay: true } : undefined);
    }
  });

  // playbook-38: DEV's one command stands between CODE and PR.
  it('calls PR only after its own command has found HEAD at the reviewed commit', () => {
    const command = /\(`\$`\):\n\n((?:>.*\n)+)/.exec(sourceText)![1]!.trimEnd().replace(/^> ?/gm, '');
    for (const context of [VIA_PR, DECIDED_VIA_PR].map((planned) => ({ ...planned, lastCodeCommit: WORK, finalEvaluatedRevision: REVIEWED }))) {
      expect(inputOf('dev-53', context)).toMatchObject({ command, values: { 'final-evaluated-revision': REVIEWED } });
      expect(returns('dev-53', context, { guard: 'passed', exitStatus: 0 })).toMatchObject({ to: of('dev-6'), milestones: [], outcomes: [] });
      for (const output of [{ guard: 'refused', exitStatus: 1 }, { guard: 'passed', exitStatus: 1 }, undefined]) {
        expect(returns('dev-53', context, output), JSON.stringify(output)).toMatchObject({ to: 'failed', milestones: [] });
      }
    }
  });

  it('names in the delivery scope the decision and the change the pull request carries', () => {
    const decision = `It includes the decision commit ${DECISION} and its review fixes through its evaluated revision ${DESIGN}.`;
    const candidate = `For PR delivery it includes the full change from the merge base with the planned target through the candidate, including authorized commits already present at branch entry ${ENTRY}.`;
    const whole = 'The entire authorized change.';
    expect(returns('dev-1', CONTEXT, { guard: 'code', planningResult: 'x' }).context.deliveryScope).toBe(whole);
    expect(returns('dev-5', plannedAs('codeViaPullRequest'), BRANCH).context.deliveryScope).toBe(`${whole} ${candidate}`);
    expect(returns('dev-3', plannedAs('decideThenCode'), DECIDE).context.deliveryScope).toBe(`${whole} ${decision}`);
    expect(returns('dev-3', plannedAs('decideThenCodeViaPullRequest', ON_BRANCH), FINDINGS).context)
      .toMatchObject({ deliveryScope: `${whole} ${decision} ${candidate}`, designFindings: FINDINGS.reviewerOutput });
  });

  it('stops on a child result other than the success its path requires, relaying it', () => {
    const without = (value: object, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
    const table: Array<[string, string, DevContext[], unknown[]]> = [
      ['dev-5', 'branch', [plannedAs('codeViaPullRequest'), plannedAs('decideThenCodeViaPullRequest')], [
        { ...BRANCH, status: 'done' }, { ...BRANCH, branch: ' ' }, { ...BRANCH, issueSummary: '' },
        { ...BRANCH, baseRevision: 'abc1234' }, { ...BRANCH, baseRevision: ENTRY.toUpperCase() },
        without(BRANCH, 'baseRevision'), { ...BRANCH, extra: 1 },
      ]],
      ['dev-3', 'decide', [plannedAs('decideThenCode'), plannedAs('decideThenCodeViaPullRequest', ON_BRANCH)], [
        { ...DECIDE, status: 'blocked' }, { ...DECIDE, evaluatedRevision: DESIGN.toUpperCase() },
        { ...DECIDE, reviewerOutput: 'x' }, { ...FINDINGS, reviewerOutput: ' ' }, without(FINDINGS, 'reviewerOutput'), null,
      ]],
      ...[['dev-2', PLAIN, VIA_PR], ['dev-4', DECIDED, DECIDED_VIA_PR]].map(([item, ...contexts]) => [item, 'code', contexts, [
        { ...CODE, allReviewsPassed: false }, { ...CODE, lastCodeCommit: 'short' }, { ...CODE, status: 'ready-with-findings' },
        { ...CODE, reviewerOutput: 'x' }, without(CODE, 'finalEvaluatedRevision'), undefined,
      ]] as [string, string, DevContext[], unknown[]]),
      ['dev-6', 'pr', [VIA_PR, DECIDED_VIA_PR], [
        { ...PR, status: 'open' }, { ...PR, pullRequest: 34 }, { ...PR, pullRequest: '034' }, { ...PR, pullRequestUrl: '' },
        { ...PR, localDefaultUpdated: 'yes' }, { ...PR, mergedHead: REVIEWED }, undefined,
      ]],
    ];
    for (const [item, playbookId, contexts, outputs] of table) {
      for (const context of contexts) {
        for (const output of outputs) {
          const next = returns(item, context, output);
          expect(next, `${item} ${JSON.stringify(output)}`).toMatchObject({ to: 'stopped', milestones: [] });
          expect(next.output).toEqual({
            status: 'child-failed',
            childResult: { playbookId, status: 'ok', ...(output === undefined ? {} : { output }) },
          });
        }
        const refusal = { status: 'ok', playbookId, output: { reason: 'x' }, terminal: { stateId: 'refused', kind: 'failure', description: 'Refused.' } };
        const broken = { status: 'error', playbookId, error: { name: 'E', message: 'broke' } };
        for (const [result, childResult] of [
          [refusal, { playbookId, status: 'ok', output: { reason: 'x' } }],
          [broken, broken],
          [{ status: 'aborted', playbookId }, { playbookId, status: 'aborted', error: { name: 'AbortError', message: 'The playbook call was aborted.' } }],
        ] as Array<[object, { playbookId: string }]>) {
          expect(throws(item, context, childError(result)), `${item} ${JSON.stringify(result)}`)
            .toMatchObject({ to: 'stopped', output: { status: 'child-failed', childResult }, milestones: [] });
        }
        // An error that is not this child's own result parks the run.
        for (const error of [new Error('no such playbook'), childError({ status: 'error', playbookId: 'other', error: broken.error })]) {
          expect(throws(item, context, error)).toMatchObject({ to: 'failed', context: { lastError: { message: error.message } } });
        }
      }
    }
  });

  it('takes a new request only where it is parked, clean of the earlier one, and jumps nowhere', () => {
    const before = { ...ANSWERED, ...DECIDED_VIA_PR, discussionContext: 'Earlier.', runResults: 'Tests: 3 failed', designFindings: 'F1', pendingBossQuestion: PENDING };
    for (const id of Object.keys(states)) {
      const { to, context } = follow(id, before, { type: 'BOSS_INTENT', bossIntent: 'Rename the flag.' });
      if (['ready', 'awaitBossReply', 'failed'].includes(id)) {
        expect(to, id).toBe(of('dev-1'));
        expect(Object.fromEntries(Object.entries(context).filter(([, value]) => value !== undefined))).toEqual({
          developmentRequest: 'Rename the flag.', discussionContext: '', runResults: 'Tests: 3 failed', bossReplyReceived: false,
        });
      } else {
        expect(to, id).toBe(id);
      }
      expect(Object.keys(states[id]!.on ?? {}), id).not.toContain('BOSS_INTERRUPT');
    }
    expect(Object.keys(root.on ?? {})).toEqual([]);
    const reply = (answer: string, questionId?: string) =>
      follow('awaitBossReply', { ...CONTEXT, pendingBossQuestion: PENDING }, { type: 'BOSS_REPLY', answer, ...(questionId === undefined ? {} : { questionId }) });
    expect(reply('Local.')).toMatchObject({ to: of('dev-1'), context: { bossReply: 'Local.', pendingBossQuestion: PENDING } });
    expect(reply('Local.', 'planning').to).toBe(of('dev-1'));
    for (const next of [reply(' '), reply('Local.', 'other')]) expect(next.to).toBe('failed');
  });

  it('publishes each state with its description, tag and, at an end, what it means', () => {
    const ending: Record<string, string> = { done: 'success', discussionComplete: 'success', stopped: 'failure' };
    const parked = ['ready', 'awaitBossReply', 'failed'];
    expect(Object.keys(states).filter((id) => states[id]!.type === 'final').sort()).toEqual(Object.keys(ending).sort());
    for (const [id, state] of Object.entries(states)) {
      const step = steps.find(({ stateId }) => stateId === id);
      expect(state.description, id).toBeTruthy();
      expect(state.meta, id).toEqual({
        playbook: {
          stateId: id, description: state.description,
          ...(step?.actor === 'player' ? { role: 'analyst' } : {}),
          ...(id === of('dev-6') ? { delivery: { relay: true } } : {}),
          ...(ending[id] === undefined ? {} : { terminal: ending[id] }),
        },
      });
      if (ending[id] === undefined) {
        expect(state.tags, id).toEqual([parked.includes(id) ? 'playbook.parked' : step!.actor === 'playbook' ? 'playbook.suspended' : 'playbook.busy']);
      }
    }
    expect(new Set(Object.keys(ending).map((id) => states[id]!.description)).size).toBe(3);
    expect(states.discussionComplete!.description).toContain('no repository work should follow');
    expect(states.stopped!.description).toMatch(/abort, failure or insufficient success/);
  });
});
