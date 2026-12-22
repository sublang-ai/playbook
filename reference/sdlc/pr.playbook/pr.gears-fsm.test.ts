// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getInitialSnapshot, getNextSnapshot } from 'xstate';

import {
  checkSourceGearsContract,
  gearsActionItems,
  gearsItemBodies,
  gearsItemFor,
  verbatimFieldsFromGears,
} from '../../../scripts/check-slc-source-gears.mjs';
import { concurrentRoleSets, prMachine, type PrContext } from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import {
  enumerateNestedPlaybookStates,
  enumeratePlayerStates,
  enumerateRootEvents,
  enumerateScriptStates,
} from './pr.fsm.introspect.js';
import prRegistry from '../../pr/playbooks/pr/pr.playbook/pr.registry.js';

const source = readFileSync(
  fileURLToPath(new URL('../../pr/playbooks/pr/pr.md', import.meta.url)),
  'utf8',
);
const gearsText = readFileSync(
  fileURLToPath(new URL('../../pr/playbooks/pr/pr.playbook/pr.gears.md', import.meta.url)),
  'utf8',
);
// DR-108: the action items are the ones a machine state cites; the
// requirement and test items carry no prompt.
const gears = gearsActionItems(gearsText);
const byId = new Map(gears.map((item) => [item.id, item]));
const itemBodies = gearsItemBodies(gearsText);

type ScriptItemId = 'PR-2' | 'PR-4' | 'PR-5' | 'PR-6' | 'PR-7';

interface RawTransition {
  guard?: unknown;
  target?: string;
  actions?: unknown;
}

interface RawInvokingState {
  invoke?: {
    src?: string;
    onDone?: RawTransition | readonly RawTransition[];
    onError?: RawTransition | readonly RawTransition[];
  };
}

const SCRIPT_ITEMS: readonly ScriptItemId[] = ['PR-2', 'PR-4', 'PR-5', 'PR-6', 'PR-7'];

const SCRIPT_TRIGGERS = {
  'PR-2': ['pr-1', 'pr-40'],
  'PR-4': ['pr-3'],
  'PR-5': ['pr-4'],
  'PR-6': ['pr-2', 'pr-5'],
  'PR-7': ['pr-6'],
} as const;

// One GEARS item's own text, up to the next item or section heading.
function gearsSection(id: string): string {
  const item = itemBodies.find((candidate) => candidate.id === id);
  expect(item, id).toBeDefined();
  return item?.body ?? '';
}

function armList(value: unknown): readonly RawTransition[] {
  return value === undefined
    ? []
    : ((Array.isArray(value) ? value : [value]) as RawTransition[]);
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const CONTEXT = {
  callerInput: 'Deliver the reviewed branch for issue #12.',
  openingReport: 'Clean independent review and verification passed for the complete delivery.',
  originalEvaluatedRevision: '0123456789abcdef0123456789abcdef01234567',
  diagnosis: 'Apply the supported repository repair.',
  repairHistory: [],
  pullRequest: '12',
  pullRequestUrl: 'https://github.com/acme/widgets/pull/12',
  pullRequestRepository: 'github.com/acme/widgets',
  pullRequestBase: 'main',
  deliveryBranch: 'issue-12-fix-retry',
  publishedHead: '0123456789abcdef0123456789abcdef01234567',
  reviewedFixHead: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  mergePolicy: 'repository',
  mergeAction: 'repository',
} as const satisfies PrContext;

const WAIT_ARGUMENTS = [
  ['pull-request', 'pullRequest'],
  ['pull-request-url', 'pullRequestUrl'],
  ['pull-request-repository', 'pullRequestRepository'],
  ['pull-request-base', 'pullRequestBase'],
  ['delivery-branch', 'deliveryBranch'],
  ['published-head', 'publishedHead'],
] as const;

const FIX_ARGUMENT = ['reviewed-fix-head', 'reviewedFixHead'] as const;
const MERGE_POLICY_ARGUMENT = ['merge-policy', 'mergePolicy'] as const;
const MERGE_ACTION_ARGUMENT = ['merge-action', 'mergeAction'] as const;
const SCRIPT_ARGUMENTS = {
  'PR-2': [...WAIT_ARGUMENTS, MERGE_POLICY_ARGUMENT],
  'PR-4': [...WAIT_ARGUMENTS, FIX_ARGUMENT],
  'PR-5': [...WAIT_ARGUMENTS, MERGE_POLICY_ARGUMENT],
  'PR-6': [...WAIT_ARGUMENTS, MERGE_ACTION_ARGUMENT],
  'PR-7': WAIT_ARGUMENTS,
} as const;

const rawStates = (prMachine as unknown as {
  config: {
    states: Record<
      string,
      {
        type?: string;
        description?: string;
        tags?: readonly string[];
        meta?: unknown;
      } & RawInvokingState
    >;
  };
}).config.states;

// Execute assignments and select real ordered arms without starting any actor.
// Neither local guard/action names nor a particular retained-failure layout are
// part of the authored contract.
function settle(stateId: string, result: { output?: unknown; error?: unknown }, context: PrContext = CONTEXT) {
  const invocation = prMachine.root.states[stateId]!.invoke[0]!;
  const prefix = Object.hasOwn(result, 'error') ? 'xstate.error.actor.' : 'xstate.done.actor.';
  return getNextSnapshot(prMachine,
    prMachine.resolveState({ value: stateId, context: { ...getInitialSnapshot(prMachine, {}).context, ...context } }),
    { type: prefix + invocation.id, ...result } as never);
}

function expectRequirement(action: string, ...patterns: RegExp[]) {
  const requirements = itemBodies.filter(({ id, body }) =>
    !byId.has(id) && body.toLowerCase().includes(`[[${action}](#${action})]`));
  for (const pattern of patterns) {
    expect(requirements.some(({ body }) => pattern.test(body)), `${action}: ${pattern}`).toBe(true);
  }
}

describe('PR Source, GEARS, and FSM agreement', () => {
  it('preserves every authored instruction and command of the protected source', () => {
    expect(checkSourceGearsContract(source, gearsText)).toEqual([]);
  });

  it('maps each action item once across the player, playbook, and script actor kinds', () => {
    expect(gears.map(({ id }) => id)).toEqual([
      'pr-1',
      'pr-2',
      'pr-40',
      'pr-3',
      'pr-4',
      'pr-5',
      'pr-6',
      'pr-7',
    ]);
    // Every other item is a requirement or test item: no prompt, no result
    // contract.
    for (const { id, body } of itemBodies) {
      if (byId.has(id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
    const stateItems = [
      ...enumeratePlayerStates(prMachine),
      ...enumerateNestedPlaybookStates(prMachine),
      ...enumerateScriptStates(prMachine),
    ].map(({ sourceItem }) => sourceItem);
    // A state cites its item ignoring ASCII letter case (DR-108 §4).
    expect(
      stateItems.map((sourceItem) => gearsItemFor(gears, sourceItem)?.id).sort(),
    ).toEqual(gears.map(({ id }) => id).sort());
    const actorKinds = new Set(
      Object.values(rawStates)
        .map((state) => state.invoke?.src)
        .filter((src): src is string => src !== undefined),
    );
    expect([...actorKinds].sort()).toEqual(['playbook', 'player', 'script']);
  });

  it('declares exactly the one Coder role with no alias', () => {
    const roleList = source.match(/Roles:\n\n((?:- .+\n)+)/)?.[1];
    expect(roleList).toBe('- Coder\n');
    expect(gearsText).toContain('Roles:\n\n- Coder\n');
    expect(prRegistry.requiredRoleIds).toEqual(['coder']);
    expect(prRegistry.concurrentRoleSets).toEqual([]);
    expect(concurrentRoleSets).toEqual(prRegistry.concurrentRoleSets);
    expect(prRegistry.artifactSchema).toBe(3);
    expect(prRegistry.runtimeProfile).toEqual({
      kind: 'shared-factory',
      compat: { artifactSchema: 3, runtimeAbi: 1 },
    });
  });

  it('keeps the Coder prompt and result contract verbatim', () => {
    const states = enumeratePlayerStates(prMachine);
    expect(states.map(({ stateId }) => stateId).sort()).toEqual(['diagnoseChecks', 'openPullRequest']);
    for (const state of states) {
      const item = gearsItemFor(gears, state.sourceItem);
      expect(item, state.sourceItem).toBeDefined();
      const input = state.getInput(CONTEXT);
      expect(item?.player).toBe('Coder');
      expect(item?.delegated).toBe(true);
      expect(input.role).toBe('coder');
      expect(input.prompt).toBe(item?.prompt.join('\n'));
      const { needsBossReply: _question, ...results } = input.result;
      expect(results).toEqual(Object.fromEntries(
        item!.results.map(({ guard, description }) => [guard, description]),
      ));
      expect(input.result.needsBossReply).toContain('question:');
    }
    expect([...verbatimFieldsFromGears(gearsText)]).toEqual(['coderOutput']);
  });

  it('preserves the opening outcome set, fields and unchanged-repository invariants', () => {
    expect(source).toMatch(/four affirmatively supported outcomes/i);
    expect(source).toMatch(/preserving HEAD, index and worktree in every case/i);
    expect(source).toMatch(/No fixed reply format is required/i);
    expectRequirement('pr-1', /affirmative|affirmatively/i, /HEAD/i, /index/i, /work(?:ing )?tree/i, /fixed.*(?:format|presentation)/i);
    const item = byId.get('pr-1')!;
    const results = Object.fromEntries(item.results.map(result => [result.guard, result]));
    expect(Object.keys(results).sort()).toEqual(['notPublished', 'opened', 'reportedMerged']);
    for (const outcome of ['opened', 'reportedMerged']) {
      expect(results[outcome].fields.map(({ name }) => name).sort()).toEqual([
        'pullRequest', 'pullRequestUrl', 'pullRequestRepository', 'pullRequestBase',
        'deliveryBranch', 'publishedHead', 'coderOutput', ...(outcome === 'opened' ? ['mergePolicy'] : []),
      ].sort());
      expect(results[outcome].description).toMatch(/receipt/i);
    }
    expect(results.notPublished.fields).toEqual([{ name: 'coderOutput', verbatim: true }]);
    expect(results.notPublished.description).toMatch(/(?:refus|fail|not published)/i);
    expectRequirement('pr-1', /publishedHead.*unchanged.*receipt.*observed HEAD/i);
    expect(results.reportedMerged.description).toMatch(/exact observed merge/i);
    expect(results.reportedMerged.description).toMatch(/no policy or review evidence/i);
    expect(byId.get('pr-3')?.prompt).toContain('> Pull request: <pull-request-url>');
  });

  it('gives each diagnosis outcome a verbatim report and requires the worktree be preserved', () => {
    const item = byId.get('pr-40');
    expect(item?.player).toBe('Coder');
    expect(item?.results.map(({ guard }) => guard).sort()).toEqual(['actionable', 'blocked', 'reportedMerged', 'waitAgain']);
    for (const result of item?.results ?? []) {
      expect(result.fields).toEqual([{ name: 'coderOutput', verbatim: true }]);
    }
    expect(gearsSection('pr-40')).toMatch(/Preserve HEAD[^\n]*index[^\n]*(?:working tree|worktree)/i);
    expectRequirement('pr-40', /confirm/i, /waitedHead|once per.*(?:head|OID|revision)/i, /checksFailed/i);
  });

  it('compiles the five mechanical items as script states with their source commands verbatim', () => {
    const scripts = enumerateScriptStates(prMachine);
    expect(
      scripts.map(({ stateId, sourceItem }) => ({ stateId, sourceItem: sourceItem.toUpperCase() }))
        .sort((left, right) => left.sourceItem.localeCompare(right.sourceItem)),
    ).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'publishFix', sourceItem: 'PR-4' },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
      { stateId: 'updateLocalDefault', sourceItem: 'PR-7' },
    ].sort((left, right) => left.sourceItem.localeCompare(right.sourceItem)));
    for (const script of scripts) {
      const id = script.sourceItem.toUpperCase() as ScriptItemId;
      const item = gearsItemFor(gears, id);
      expect(item, id).toBeDefined();
      // The optimize pass rewrote a direct-Captain item: no role, no player.
      expect(item?.delegated).toBe(false);
      expect(item?.player).toBeUndefined();
      const statement = itemBodies.find(({ id }) => id === item?.id)?.statement;
      expect(statement).toMatch(/Captain shall run:$/);
      for (const trigger of SCRIPT_TRIGGERS[id]) {
        expect(statement).toContain(`[[${trigger}](#${trigger})]`);
      }
      const input = script.getInput(CONTEXT);
      const blockquote = item?.prompt.join('\n') ?? '';
      expect(rawStates[script.stateId]?.invoke?.src).toBe('script');
      const argumentsForStep = SCRIPT_ARGUMENTS[id];
      // The compiled command differs from the blockquote only at its required
      // single-quoted arguments, in the order authored for the step.
      expect(blockquote.match(/'<[a-z-]+>'/g) ?? []).toEqual(
        argumentsForStep.map(([placeholder]) => `'<${placeholder}>'`),
      );
      expect(input.command).toBe(
        argumentsForStep.reduce(
          (command, [placeholder, field]) =>
            command.replaceAll(`'<${placeholder}>'`, `'${CONTEXT[field]}'`),
          blockquote,
        ),
      );
      expect(input.command).not.toMatch(/<[A-Za-z_$#][A-Za-z0-9_$#-]*>/);
      // Exactly two guards, zero-exit first, nonzero second; no needsBossReply.
      expect(item?.results).toHaveLength(2);
      expect(input.result).toEqual(Object.fromEntries(
        item!.results.map(({ guard, description }) => [guard, description]),
      ));
      expect(item?.results[0]?.description).toMatch(/(?:exit(?:ed)?(?: with)?(?: status)? zero|zero[- ]exit)/i);
      expect(item?.results[1]?.description).toMatch(/non[- ]?zero/i);
      expect(input.result).not.toHaveProperty('needsBossReply');
      expect(input).not.toHaveProperty('prompt');
      expect(input).not.toHaveProperty('role');
      for (const guard of Object.keys(input.result)) {
        expect(guard).toMatch(/^[a-z][A-Za-z0-9]*$/);
      }
    }
    expect(source).toMatch(/each runs one fixed command whose exit status alone decides its two outcomes/i);
    const firstWait = scripts.find(({ stateId }) => stateId === 'waitForChecks')!.getInput(CONTEXT);
    const secondWait = scripts.find(({ stateId }) => stateId === 'waitForFixChecks')!.getInput(CONTEXT);
    expect(firstWait.command).toBe(secondWait.command);
    expect(Object.keys(firstWait.result).sort()).toEqual(Object.keys(secondWait.result).sort());
  });

  it.each(SCRIPT_ITEMS)('passes %s its ordered required arguments as shell data', (id) => {
    // Substitute a local shell function to observe precisely what the single
    // Node command receives after the shell interprets its quoting.
    const argumentsFromShell = (command: string) => execFileSync(
      '/bin/sh',
      ['-c', `node() { shift 3; printf '%s\\000' "$@"; }\n${command}`],
      { encoding: 'utf8', env: { PATH: '/nonexistent' } },
    ).split('\0').slice(0, -1);
    const script = enumerateScriptStates(prMachine).find(({ sourceItem }) => sourceItem.toUpperCase() === id)!;
    const argumentsForStep = SCRIPT_ARGUMENTS[id];
    const hostileArguments = argumentsForStep.map(
      ([name]) => `${name}$(printf changed)'; printf changed; #'\nnext line`,
    );
    const hostilePins = Object.fromEntries(
      argumentsForStep.map(([, field], index) => [field, hostileArguments[index]]),
    );
    const command = script.getInput({ ...CONTEXT, ...hostilePins }).command;
    expect(argumentsFromShell(command)).toEqual(hostileArguments);
    for (const [placeholder, field] of argumentsForStep) {
      for (const [invalid, inert] of [[undefined, `<${placeholder}>`], [`${CONTEXT[field]}\0`, '']] as const) {
        const refusal = script.getInput({ ...CONTEXT, [field]: invalid }).command;
        expect(argumentsFromShell(refusal)).toEqual(
          argumentsForStep.map(([, key]) => key === field ? inert : CONTEXT[key]),
        );
      }
    }
  });

  it('pins the exact head on auto-merge and both checked submissions', () => {
    for (const id of ['PR-2', 'PR-5']) {
      const wait = enumerateScriptStates(prMachine).find(({ sourceItem }) => sourceItem.toUpperCase() === id)!;
      const { command } = wait.getInput(CONTEXT);
      expect(command).toMatch(/\benablePullRequestAutoMerge\s*\(\s*input:\s*\{[^}]*\bexpectedHeadOid:\s*\$head\b[^}]*\bmergeMethod:\s*\$method\b/);
      expect(command).not.toMatch(/\b(?:mergePullRequest|enqueuePullRequest)\s*\(/);
    }
    const merge = enumerateScriptStates(prMachine).find(({ sourceItem }) => sourceItem.toUpperCase() === 'PR-6')!;
    const { command } = merge.getInput(CONTEXT);
    expect(command).toMatch(/\benqueuePullRequest\s*\(\s*input:\s*\{[^}]*\bexpectedHeadOid:\s*\$head\b/);
    expect(command).toMatch(/\bmergePullRequest\s*\(\s*input:\s*\{[^}]*\bexpectedHeadOid:\s*\$head\b/);
  });

  it('carries the script acting clause on exactly the five mechanical items', () => {
    // DR-108 §6: a script item is its own provenance; the package carries no
    // `## Optimizations` section, only its four sections in order, with
    // `Roles:` under `## Intent`.
    expect(gearsText).not.toContain('## Optimizations');
    expect(gearsText.match(/^## .*$/gm)).toEqual([
      '## Intent',
      '## External Behavior',
      '## Internal Behavior',
      '## Verification',
    ]);
    const intent = gearsText.slice(
      gearsText.indexOf('\n## Intent\n'),
      gearsText.indexOf('\n## External Behavior\n'),
    );
    expect(intent).toContain('\nRoles:\n\n- Coder\n');
    // Exactly the five mechanical items carry `Captain shall run:`.
    expect(
      itemBodies
        .filter(({ statement }) => statement.includes('Captain shall run:'))
        .map(({ id }) => id),
    ).toEqual(SCRIPT_ITEMS.map((id) => gearsItemFor(gears, id)?.id));
    expect(gears.filter(({ script }) => script).map(({ id }) => id)).toEqual([
      'pr-2',
      'pr-4',
      'pr-5',
      'pr-6',
      'pr-7',
    ]);
    // The governed Coder and nested call items retain their own actor kinds.
    expect(gearsSection('pr-1')).toMatch(/Captain shall (?:prompt Coder|relay[^\n]+to Coder)/);
    expect(gearsSection('pr-40')).toMatch(/Captain shall (?:prompt Coder|relay[^\n]+to Coder)/);
    expect(gearsSection('pr-3')).toContain('Captain shall call playbook `code`:');
    expect(occurrences(gearsText, 'Captain shall run:')).toBe(SCRIPT_ITEMS.length);
  });

  it('compiles PR-3 as a literal code call with no result contract, never a player call', () => {
    const nested = enumerateNestedPlaybookStates(prMachine);
    expect(
      nested.map(({ stateId, sourceItem }) => ({ stateId, sourceItem: sourceItem.toUpperCase() })),
    ).toEqual([{ stateId: 'fixChecks', sourceItem: 'PR-3' }]);
    expect(nested[0]?.getInput(CONTEXT).playbookId).toBe('code');
    expect(rawStates.fixChecks?.invoke?.src).toBe('playbook');
    const item = byId.get('pr-3');
    expect(item?.delegated).toBe(false);
    expect(item?.player).toBeUndefined();
    expect(item?.results).toEqual([]);
    expect(gearsSection('pr-3')).not.toContain('Results:');
    const prompt = item?.prompt.join('\n');
    for (const placeholder of [
      'caller-input', 'opening-report', 'original-evaluated-revision', 'pull-request-url',
      'published-head', 'diagnosis', 'repair-history',
    ]) {
      expect(prompt).toContain(`<${placeholder}>`);
    }
    expect(
      enumeratePlayerStates(prMachine).some(({ sourceItem }) => sourceItem.toUpperCase() === 'PR-3'),
    ).toBe(false);
  });

  it('retains authored and insufficient child results for confirmation and parks control failures', () => {
    expectRequirement('pr-3', /canonical.*clean|clean.*success/i,
      /finalEvaluatedRevision/i, /fixFailed/i, /control-plane/i);
    const success = { status: 'complete', allReviewsPassed: true,
      lastCodeCommit: CONTEXT.publishedHead, finalEvaluatedRevision: CONTEXT.reviewedFixHead };
    const published = settle('fixChecks', { output: success });
    expect(published.value).toBe('publishFix');
    const fix = enumerateScriptStates(prMachine).find(({ stateId }) => stateId === 'publishFix')!;
    expect(fix.getInput(published.context).command).toContain(`'${success.finalEvaluatedRevision}'`);
    const insufficient = { status: 'ready-with-findings', lastCodeCommit: CONTEXT.publishedHead,
      finalEvaluatedRevision: CONTEXT.reviewedFixHead, reviewerOutput: 'Findings remain.' };
    const authored = { playbookId: 'code', childSessionId: 'code-1', status: 'ok', output: insufficient,
      terminal: { stateId: 'reviewFailed', kind: 'failure', description: 'Child did not prove repair.' } };
    const childError = Object.assign(new Error('Authored child failure'), { result: authored });
    const childCases = [
      ...[insufficient, { ...success, allReviewsPassed: false },
        { ...success, finalEvaluatedRevision: 'not-an-oid' }]
        .map(output => ({ event: { output }, childResult: { playbookId: 'code', status: 'ok', output } })),
      { event: { error: childError }, childResult: { playbookId: 'code', status: 'ok', output: insufficient } },
      ...['error', 'aborted'].map(status => {
        const error = { name: 'ChildError', message: 'Repair did not complete.' };
        const result = { playbookId: 'code', childSessionId: 'code-1', status, error };
        return { event: { error: Object.assign(new Error('Authored child stop'), { result }) },
          childResult: { playbookId: 'code', status, error } };
      }),
    ];
    for (const { event, childResult } of childCases) {
      const pending = settle('fixChecks', event);
      expect(pending.value).toBe('mergePullRequest');
      const merge = enumerateScriptStates(prMachine).find(({ stateId }) => stateId === 'mergePullRequest')!;
      expect(merge.getInput(pending.context).command).toMatch(/'confirm-only'\s*$/);
      const failed = settle('mergePullRequest', { output: { guard: 'mergeRefused', exitStatus: 1 } }, pending.context);
      expect(failed.value).toBe('fixFailed');
      expect(failed.output).toEqual({ status: 'not-merged', reason: 'fix-failed',
        pullRequest: CONTEXT.pullRequest, pullRequestUrl: CONTEXT.pullRequestUrl, childResult });
      expect(settle('mergePullRequest', { output: { guard: 'merged', exitStatus: 0 } }, pending.context).value)
        .toBe('updateLocalDefault');
    }
    // The shared bridge refuses non-JSON child results before onDone. Its
    // rejection, like other control-plane failures, reaches this onError arm.
    for (const result of [{ error: new TypeError('Child output is not JSON') }, { error: new Error('Control plane unavailable') }]) {
      const failed = settle('fixChecks', result);
      expect(failed.value).toBe('failed');
      expect(failed.output).toBeUndefined();
      expect(failed.context.lastError).toMatchObject({ message: expect.any(String) });
    }
  });

  it('rejects a noncanonical CODE commit identity before fix publication', () => {
    const output = { status: 'complete', allReviewsPassed: true, lastCodeCommit: 'not-an-oid',
      finalEvaluatedRevision: CONTEXT.reviewedFixHead };
    const pending = settle('fixChecks', { output });
    expect(pending.value).toBe('mergePullRequest');
    const failed = settle('mergePullRequest', { output: { guard: 'mergeRefused', exitStatus: 1 } }, pending.context);
    expect(failed.value).toBe('fixFailed');
    expect(failed.output).toEqual({ status: 'not-merged', reason: 'fix-failed',
      pullRequest: CONTEXT.pullRequest, pullRequestUrl: CONTEXT.pullRequestUrl,
      childResult: { playbookId: 'code', status: 'ok', output } });
  });

  it('binds the PR pins to each of the four declared delivery arms', () => {
    const declarations = Object.entries(rawStates).flatMap(([source, state]) =>
      armList(state.invoke?.onDone).flatMap(({ target, actions }) =>
        (Array.isArray(actions) ? actions : [actions])
          .filter((action) => action?.type === 'playbook.deliveryMilestone')
          .map(({ params }) => ({ source, target, params })),
      ),
    );
    const identifiers = [
      'pullRequest', 'pullRequestUrl', 'pullRequestRepository',
      'pullRequestBase', 'deliveryBranch', 'publishedHead',
    ].map((name) => ({ name, from: 'context', path: [name] }));
    expect(declarations).toHaveLength(4);
    expect(declarations).toEqual(expect.arrayContaining([
      { source: 'openPullRequest', target: 'waitForChecks',
        params: { key: 'pr', meaning: 'PR opening reported and accepted', complete: false, identifiers } },
      { source: 'openPullRequest', target: 'mergePullRequest',
        params: { key: 'pr', meaning: 'Merge reported, awaiting confirmation', complete: false, identifiers } },
      { source: 'publishFix', target: 'waitForFixChecks',
        params: { key: 'pr', meaning: 'Repaired PR head confirmed', complete: false, identifiers, scriptExit: 0 } },
      { source: 'mergePullRequest', target: 'updateLocalDefault',
        params: { key: 'pr', meaning: 'Pull request merged', complete: true, identifiers, scriptExit: 0 } },
    ]));
  });

  it('routes each mechanical result by its guard and exit status, retaining failures for confirmation', () => {
    const rows = [
      ['waitForChecks', 'checksPassed', 'checksFailed', 'mergePullRequest', 'diagnoseChecks'],
      ['waitForFixChecks', 'checksPassed', 'checksFailed', 'mergePullRequest', 'diagnoseChecks'],
      ['publishFix', 'fixPublished', 'fixNotPublished', 'waitForFixChecks', 'mergePullRequest'],
      ['mergePullRequest', 'merged', 'mergeRefused', 'updateLocalDefault', 'mergeUnconfirmed'],
      ['updateLocalDefault', 'localDefaultUpdated', 'localDefaultNotUpdated', 'mergedLocalUpdated', 'mergedLocalNotUpdated'],
    ];
    for (const [state, zero, nonzero, success, failure] of rows) {
      expect(settle(state, { output: { guard: zero, exitStatus: 0 } }).value).toBe(success);
      for (const exitStatus of [1, 2, 255]) {
        expect(settle(state, { output: { guard: nonzero, exitStatus } }).value).toBe(failure);
      }
      for (const output of [
        { guard: zero, exitStatus: 1 }, { guard: nonzero, exitStatus: 0 },
        { guard: nonzero, exitStatus: -1 },
        { guard: zero }, { guard: zero, exitStatus: '0' }, { guard: 'unknown', exitStatus: 0 },
      ]) expect(settle(state, { output }).value).toBe('failed');
      const rejected = settle(state, { error: new Error('Script actor rejected') });
      expect(rejected.value).toBe('failed');
      expect(rejected.context.lastError).toMatchObject({ message: 'Script actor rejected' });
    }
    for (const id of ['pr-2', 'pr-5']) {
      const results = Object.fromEntries(byId.get(id)!.results.map(result => [result.guard, result.description]));
      expect(Object.keys(results).sort()).toEqual(['checksFailed', 'checksPassed']);
      expect(results.checksPassed).toMatch(/status zero/i);
      expectRequirement(id, /\bzero\b.*exact merge/i, /six.*observation.*ten seconds/i, /six.*observations.*absence/i);
    }
    const merge = enumerateScriptStates(prMachine).find(({ stateId }) => stateId === 'mergePullRequest')!;
    const pending = settle('publishFix', { output: { guard: 'fixNotPublished', exitStatus: 1 } });
    expect(merge.getInput(pending.context).command).toMatch(/'confirm-only'\s*$/);
    const failed = settle('mergePullRequest', { output: { guard: 'mergeRefused', exitStatus: 1 } }, pending.context);
    expect(failed.value).toBe('fixNotPublished');
    expect(failed.output).toEqual({ status: 'not-merged', reason: 'fix-not-published',
      pullRequest: CONTEXT.pullRequest, pullRequestUrl: CONTEXT.pullRequestUrl });
    expect(settle('mergePullRequest', { output: { guard: 'merged', exitStatus: 0 } }, pending.context).value)
      .toBe('updateLocalDefault');
  });

  it('binds ordinary merge policy after either wait and confirmation alone after an opening merge report', () => {
    const merge = enumerateScriptStates(prMachine).find(({ stateId }) => stateId === 'mergePullRequest')!;
    for (const state of ['waitForChecks', 'waitForFixChecks']) {
      for (const mergePolicy of ['repository', 'merge', 'squash', 'rebase'] as const) {
        const pending = settle(state, { output: { guard: 'checksPassed', exitStatus: 0 } },
          { ...CONTEXT, mergePolicy, mergeAction: 'confirm-only' });
        expect(pending.value).toBe('mergePullRequest');
        expect(merge.getInput(pending.context).command.trimEnd()).toMatch(new RegExp("'" + mergePolicy + "'$"));
      }
    }
    const pending = settle('openPullRequest', { output: {
      guard: 'reportedMerged', pullRequest: 12, pullRequestUrl: CONTEXT.pullRequestUrl,
      pullRequestRepository: CONTEXT.pullRequestRepository, pullRequestBase: CONTEXT.pullRequestBase,
      deliveryBranch: CONTEXT.deliveryBranch, publishedHead: CONTEXT.publishedHead,
      coderOutput: 'GitHub reports this exact delivery merged.',
    } }, { callerInput: CONTEXT.callerInput, repairHistory: [] });
    expect(pending.value).toBe('mergePullRequest');
    expect(pending.context.pullRequest).toBe('12');
    expect(merge.getInput(pending.context).command).toMatch(/'confirm-only'\s*$/);
  });

  it('routes diagnosis by exact outcome, preserves its report and limits a repeat wait to the head', () => {
    const coderOutput = 'Exact diagnostic report, not a routing keyword.';
    const merge = enumerateScriptStates(prMachine).find(({ stateId }) => stateId === 'mergePullRequest')!;
    expect(settle('diagnoseChecks', { output: { guard: 'actionable', coderOutput } }).value).toBe('fixChecks');
    const first = settle('diagnoseChecks', { output: { guard: 'waitAgain', coderOutput } });
    expect(first.value).toBe('waitForChecks');
    expect(first.context.waitedHead).toBe(CONTEXT.publishedHead);
    for (const [guard, context] of [
      ['blocked', CONTEXT], ['waitAgain', first.context], ['reportedMerged', CONTEXT],
    ] as const) {
      const pending = settle('diagnoseChecks', { output: { guard, coderOutput } }, context);
      expect(pending.value).toBe('mergePullRequest');
      expect(merge.getInput(pending.context).command).toMatch(/'confirm-only'\s*$/);
      const nonzero = settle('mergePullRequest', { output: { guard: 'mergeRefused', exitStatus: 1 } }, pending.context);
      expect(nonzero.value).toBe(guard === 'reportedMerged' ? 'mergeUnconfirmed' : 'checksFailed');
      expect(nonzero.output).toEqual(guard === 'reportedMerged'
        ? { status: 'merge-unconfirmed', pullRequest: CONTEXT.pullRequest, pullRequestUrl: CONTEXT.pullRequestUrl }
        : { status: 'not-merged', reason: 'checks-failed', pullRequest: CONTEXT.pullRequest,
          pullRequestUrl: CONTEXT.pullRequestUrl, coderOutput });
      expect(settle('mergePullRequest', { output: { guard: 'merged', exitStatus: 0 } }, pending.context).value)
        .toBe('updateLocalDefault');
    }
    const newHead = 'c'.repeat(40);
    expect(settle('diagnoseChecks', { output: { guard: 'waitAgain', coderOutput } },
      { ...first.context, publishedHead: newHead }).value).toBe('waitForChecks');
    const question = settle('diagnoseChecks', { output: { guard: 'needsBossReply', question: 'Which remedy is authorized?' } });
    expect(question.value).toBe('awaitBossReply');
    expect(question.context.pendingBossQuestion).toMatchObject({
      resumeStateId: 'diagnoseChecks', asker: { kind: 'role', roleId: 'coder' }, question: 'Which remedy is authorized?',
    });
    const resumed = getNextSnapshot(prMachine, question,
      { type: 'BOSS_REPLY', questionId: question.context.pendingBossQuestion!.questionId, answer: 'Use the new remedy.' });
    expect(resumed.value).toBe('diagnoseChecks');
    expect(resumed.context.bossReply).toBe('Use the new remedy.');
    for (const guard of ['actionable', 'blocked', 'reportedMerged', 'waitAgain']) {
      expect(settle('diagnoseChecks', { output: { guard, coderOutput: '' } }).value).toBe('failed');
    }
  });

  it('publishes the exact terminal outputs with distinct truthful meanings', () => {
    const finalIds = Object.entries(rawStates).filter(([, state]) => state.type === 'final').map(([id]) => id).sort();
    expect(finalIds).toEqual(['checksFailed', 'fixFailed', 'fixNotPublished', 'mergeUnconfirmed',
      'mergedLocalNotUpdated', 'mergedLocalUpdated', 'notPublished']);
    const refused = settle('openPullRequest', { output: { guard: 'notPublished', coderOutput: 'Publication refused.' } });
    expect(refused.value).toBe('notPublished');
    expect(refused.output).toEqual({ status: 'not-merged', reason: 'not-published', coderOutput: 'Publication refused.' });
    const unconfirmed = settle('mergePullRequest', { output: { guard: 'mergeRefused', exitStatus: 1 } });
    expect(unconfirmed.output).toEqual({ status: 'merge-unconfirmed', pullRequest: CONTEXT.pullRequest,
      pullRequestUrl: CONTEXT.pullRequestUrl });
    for (const [guard, exitStatus, localDefaultUpdated] of [
      ['localDefaultUpdated', 0, true], ['localDefaultNotUpdated', 1, false],
    ] as const) {
      const merged = settle('updateLocalDefault', { output: { guard, exitStatus } });
      expect(merged.output).toEqual({ status: 'merged', pullRequest: CONTEXT.pullRequest,
        pullRequestUrl: CONTEXT.pullRequestUrl, localDefaultUpdated });
    }
    const descriptions = finalIds.map(id => rawStates[id]!.description);
    expect(descriptions.every(description => typeof description === 'string' && description.trim().length > 0)).toBe(true);
    expect(new Set(descriptions).size).toBe(finalIds.length);
    expect(rawStates.mergedLocalUpdated?.description).toMatch(/merge.*local default.*(?:include|updat)/i);
    expect(rawStates.mergedLocalNotUpdated?.description).toMatch(/merge.*local default.*(?:not|couldn.t|unable)/i);
    expect(rawStates.mergeUnconfirmed?.description).toMatch(/(?:not|unconfirmed).*merge|merge.*(?:not|unconfirmed)/i);
  });

  it('publishes stable descriptions and the correct runtime tags', () => {
    // DR-048: both confirmed merge terminals are successful, even when
    // the local update exits nonzero.
    const terminalKinds: Readonly<Record<string, 'success' | 'failure'>> = {
      mergedLocalUpdated: 'success',
      mergedLocalNotUpdated: 'success',
      notPublished: 'failure',
      fixFailed: 'failure',
      fixNotPublished: 'failure',
      checksFailed: 'failure',
      mergeUnconfirmed: 'failure',
    };
    expect(
      Object.entries(rawStates)
        .filter(([, state]) => state.type === 'final')
        .map(([id]) => id)
        .sort(),
    ).toEqual(Object.keys(terminalKinds).sort());
    for (const id of [
      'openPullRequest',
      'waitForChecks',
      'diagnoseChecks',
      'publishFix',
      'waitForFixChecks',
      'mergePullRequest',
      'updateLocalDefault',
    ]) {
      expect(rawStates[id]?.tags, id).toContain('playbook.busy');
    }
    expect(rawStates.fixChecks?.tags).toContain('playbook.suspended');
    for (const id of ['ready', 'awaitBossReply', 'failed']) {
      expect(rawStates[id]?.tags, id).toContain('playbook.parked');
    }
    const declaredRoles = new Map(
      enumeratePlayerStates(prMachine).map(({ stateId, sourceItem }) => [
        stateId,
        gearsItemFor(gears, sourceItem)?.player?.toLowerCase(),
      ]),
    );
    for (const [id, state] of Object.entries(rawStates)) {
      const delegated = declaredRoles.has(id);
      const role = declaredRoles.get(id);
      if (delegated) expect(role, id).toBeDefined();
      expect(state.description, id).toBeTruthy();
      expect(state.meta, id).toEqual({
        playbook: {
          stateId: id,
          description: state.description,
          ...(delegated ? { role } : {}),
          ...(terminalKinds[id] === undefined
            ? {}
            : { terminal: terminalKinds[id] }),
        },
      });
    }
    expect(enumerateRootEvents(prMachine).startPr.target).toBe(
      'openPullRequest',
    );
  });
});
