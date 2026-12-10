// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  checkSourceGearsContract,
  gearsActionItems,
  gearsItemBodies,
  gearsItemFor,
  verbatimFieldsFromGears,
} from '../../../scripts/check-slc-source-gears.mjs';
import { concurrentRoleSets, prMachine, type PrContext } from './pr.fsm.js';
import {
  enumerateNestedPlaybookStates,
  enumeratePlayerStates,
  enumerateRootEvents,
  enumerateScriptStates,
} from './pr.fsm.introspect.js';
import prRegistry from './pr.registry.js';

const source = readFileSync(
  fileURLToPath(new URL('../pr.md', import.meta.url)),
  'utf8',
);
const gearsText = readFileSync(
  fileURLToPath(new URL('./pr.gears.md', import.meta.url)),
  'utf8',
);
// DR-108: the action items are the ones a machine state cites; the
// requirement and test items carry no prompt.
const gears = gearsActionItems(gearsText);
const byId = new Map(gears.map((item) => [item.id, item]));
const itemBodies = gearsItemBodies(gearsText);

type ScriptItemId = 'PR-42' | 'PR-2' | 'PR-4' | 'PR-5' | 'PR-6' | 'PR-7';

interface RawTransition {
  guard?: string;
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

const SCRIPT_ITEMS: readonly ScriptItemId[] = ['PR-42', 'PR-2', 'PR-4', 'PR-5', 'PR-6', 'PR-7'];

const SCRIPT_TRIGGERS = {
  'PR-42': ['pr-1', 'pr-4'],
  'PR-2': ['pr-1', 'pr-40'],
  'PR-4': ['pr-3', 'pr-39'],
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

function route(transition: RawTransition | undefined) {
  return {
    guard: transition?.guard,
    target: transition?.target,
    actions: transition?.actions,
  };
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
  pullRequest: '12',
  pullRequestUrl: 'https://github.com/acme/widgets/pull/12',
  pullRequestRepository: 'github.com/acme/widgets',
  pullRequestBase: 'main',
  deliveryBranch: 'issue-12-fix-retry',
  publishedHead: '0123456789abcdef0123456789abcdef01234567',
  reviewedFixHead: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  mergePolicy: 'repository',
  pendingReport: {
    sourceReviewId: '10000000-0000-4000-8000-000000000001',
    evaluatedRevision: '0123456789abcdef0123456789abcdef01234567',
    reviewerOutput: 'Remove the stale reference on the next delivery.',
  },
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
const REPORT_ARGUMENTS = [
  ['source-review-id', 'sourceReviewId'],
  ['evaluated-revision', 'evaluatedRevision'],
  ['reviewer-output', 'reviewerOutput'],
] as const;
const SCRIPT_ARGUMENTS = {
  'PR-42': [...WAIT_ARGUMENTS, ...REPORT_ARGUMENTS],
  'PR-2': WAIT_ARGUMENTS,
  'PR-4': [...WAIT_ARGUMENTS, FIX_ARGUMENT],
  'PR-5': WAIT_ARGUMENTS,
  'PR-6': [...WAIT_ARGUMENTS, MERGE_POLICY_ARGUMENT],
  'PR-7': WAIT_ARGUMENTS,
} as const;
const ARGUMENT_VALUES = { ...CONTEXT, ...CONTEXT.pendingReport };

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

describe('PR Source, GEARS, and FSM agreement', () => {
  it('preserves every authored instruction and command of the protected source', () => {
    expect(checkSourceGearsContract(source, gearsText)).toEqual([]);
  });

  it('maps each action item once across the player, playbook, and script actor kinds', () => {
    expect(gears.map(({ id }) => id)).toEqual([
      'pr-1',
      'pr-42',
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
    expect(states.map(({ stateId }) => stateId)).toEqual(['openPullRequest', 'diagnoseChecks']);
    for (const state of states) {
      const item = gearsItemFor(gears, state.sourceItem);
      expect(item, state.sourceItem).toBeDefined();
      const input = state.getInput(CONTEXT);
      expect(item?.player).toBe('Coder');
      expect(item?.delegated).toBe(true);
      expect(input.role).toBe('coder');
      expect(input.prompt).toBe(item?.prompt.join('\n'));
      expect(Object.entries(input.result).slice(0, -1)).toEqual(
        item?.results.map(
          ({ guard, description }: { guard: string; description: string }) => [guard, description],
        ),
      );
      expect(input.result.needsBossReply).toContain('question:');
    }
    expect([...verbatimFieldsFromGears(gearsText)]).toEqual(['coderOutput']);
  });

  it('preserves the two semantic publication outcomes and their invariants', () => {
    for (const clause of [
      "Each outcome requires affirmative support in Coder's result, and no outcome depends on a fixed presentation format of Coder's reply.",
      "Every outcome keeps the repository exact: pushing a branch and opening a pull request change neither HEAD's commit nor the working tree.",
      'Every outcome also preserves the index.',
    ]) {
      expect(source).toContain(clause);
    }
    // DR-108: each invariant of the publication is a requirement item of its
    // own, citing the publication item.
    for (const [id, requirement] of [
      [
        'pr-30',
        "`pr` shall select an outcome of the publication [[pr-1](#pr-1)] only on affirmative support in Coder's result, never on a fixed presentation format of Coder's reply.",
      ],
      [
        'pr-19',
        "`pr` shall keep the repository exact in every outcome of the publication [[pr-1](#pr-1)]: pushing a branch and opening a pull request change neither HEAD's commit nor the working tree.",
      ],
    ] as const) {
      expect(gearsSection(id), id).toContain(requirement);
    }
    // The source's outcome set and its not-published failure attach to the
    // item's two results rather than to a separate outcome list.
    expect(source).toContain(
      'Coder reports opened or not published, or asks Boss one question before publication.',
    );
    expect(source).toContain(
      "For not published, `pr` fails and reports Coder's complete result with its reason to its caller.",
    );
    const item = byId.get('pr-1');
    expect(item?.results.map(({ guard }) => guard)).toEqual([
      'opened',
      'notPublished',
    ]);
    expect(item?.results[1]?.description).toContain(
      "the workflow fails and returns Coder's complete result with its reason to its caller.",
    );
    // `opened` supplies the identity fields and the receipt-owned revision.
    expect(item?.results[0]?.fields.map(({ name }) => name)).toEqual([
      'pullRequest',
      'pullRequestUrl',
      'pullRequestRepository',
      'pullRequestBase',
      'deliveryBranch',
      'mergePolicy',
      'publishedHead',
      'coderOutput',
    ]);
    expect(item?.results[0]?.description).toContain('matching unchanged repository receipt');
    expect(byId.get('pr-3')?.prompt).toContain('> Pull request: <pull-request-url>');
    expect(item?.results[1]?.fields).toEqual([
      { name: 'coderOutput', verbatim: true },
    ]);
  });

  it('gives each diagnosis outcome a verbatim report and requires the worktree be preserved', () => {
    const item = byId.get('pr-40');
    expect(item?.player).toBe('Coder');
    expect(item?.results.map(({ guard }) => guard).sort()).toEqual(['actionable', 'blocked', 'waitAgain']);
    for (const result of item?.results ?? []) {
      expect(result.fields).toEqual([{ name: 'coderOutput', verbatim: true }]);
    }
    expect(gearsSection('pr-40')).toContain('Preserve HEAD, the index, and the working tree.');
  });

  it('compiles the six mechanical items as script states with their source commands verbatim', () => {
    const scripts = enumerateScriptStates(prMachine);
    expect(
      scripts.map(({ stateId, sourceItem }) => ({ stateId, sourceItem })),
    ).toEqual([
      { stateId: 'recordFollowUp', sourceItem: 'PR-42' },
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'publishFix', sourceItem: 'PR-4' },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
      { stateId: 'updateLocalDefault', sourceItem: 'PR-7' },
    ]);
    for (const script of scripts) {
      const id = script.sourceItem as ScriptItemId;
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
            command.replaceAll(`'<${placeholder}>'`, `'${ARGUMENT_VALUES[field]}'`),
          blockquote,
        ),
      );
      expect(input.command).not.toMatch(/<[A-Za-z_$#][A-Za-z0-9_$#-]*>/);
      // Exactly two guards, zero-exit first, nonzero second; no needsBossReply.
      expect(item?.results).toHaveLength(2);
      expect(Object.entries(input.result)).toEqual(
        item?.results.map(
          ({ guard, description }: { guard: string; description: string }) => [guard, description],
        ),
      );
      expect(item?.results[0]?.description).toContain('exited with status zero');
      expect(item?.results[1]?.description).toContain('exited with a nonzero status');
      expect(input.result).not.toHaveProperty('needsBossReply');
      expect(input).not.toHaveProperty('prompt');
      expect(input).not.toHaveProperty('role');
      for (const guard of Object.keys(input.result)) {
        expect(guard).toMatch(/^[a-z][A-Za-z0-9]*$/);
      }
    }
    expect(source).toContain(
      'Follow-up recording, the check waits, fix publication, the merge, and the local update are mechanical steps. Each runs one fixed command whose exit status alone decides its two outcomes, reads no conversation, and produces no prose.',
    );
    const firstWait = scripts.find(({ sourceItem }) => sourceItem === 'PR-2')!.getInput(CONTEXT);
    const secondWait = scripts.find(({ sourceItem }) => sourceItem === 'PR-5')!.getInput(CONTEXT);
    expect(firstWait).toMatchObject({
      command: secondWait.command,
      result: secondWait.result,
    });
  });

  it.each(SCRIPT_ITEMS)('passes %s its ordered required arguments as shell data', (id) => {
    // Substitute a local shell function to observe precisely what the single
    // Node command receives after the shell interprets its quoting.
    const argumentsFromShell = (command: string) => execFileSync(
      '/bin/sh',
      ['-c', `node() { shift 3; printf '%s\\000' "$@"; }\n${command}`],
      { encoding: 'utf8', env: { PATH: '/nonexistent' } },
    ).split('\0').slice(0, -1);
    const script = enumerateScriptStates(prMachine).find(({ sourceItem }) => sourceItem === id)!;
    const argumentsForStep = SCRIPT_ARGUMENTS[id];
    const hostileArguments = argumentsForStep.map(
      ([name]) => `${name}$(printf changed)'; printf changed; #'\nnext line`,
    );
    const hostilePins = Object.fromEntries(
      argumentsForStep.map(([, field], index) => [field, hostileArguments[index]]),
    );
    const command = script.getInput({
      ...CONTEXT, ...hostilePins, pendingReport: { ...CONTEXT.pendingReport, ...hostilePins },
    }).command;
    expect(argumentsFromShell(command)).toEqual(hostileArguments);
    for (const [, field] of argumentsForStep) {
      const missing = {
        ...CONTEXT,
        [field]: undefined,
        pendingReport: { ...CONTEXT.pendingReport, [field]: undefined },
      };
      if (id === 'PR-42') {
        expect(() => script.getInput(missing), `without ${field}`).toThrow(TypeError);
        continue;
      }
      expect(argumentsFromShell(script.getInput(missing).command), `without ${field}`).toEqual(
        argumentsForStep.map(([, argument]) =>
          argument === field ? '' : ARGUMENT_VALUES[argument],
        ),
      );
    }
  });

  it('requires the checked head in both GitHub merge submissions', () => {
    const merge = enumerateScriptStates(prMachine).find(({ sourceItem }) => sourceItem === 'PR-6')!;
    const { command } = merge.getInput(CONTEXT);
    expect(command).toMatch(/\benqueuePullRequest\s*\(\s*input:\s*\{[^}]*\bexpectedHeadOid:\s*\$head\b/);
    expect(command).toMatch(/\bmergePullRequest\s*\(\s*input:\s*\{[^}]*\bexpectedHeadOid:\s*\$head\b/);
  });

  it('carries the script acting clause on exactly the six mechanical items', () => {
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
    // Exactly the six mechanical items carry `Captain shall run:`.
    expect(
      itemBodies
        .filter(({ statement }) => statement.includes('Captain shall run:'))
        .map(({ id }) => id),
    ).toEqual(SCRIPT_ITEMS.map((id) => gearsItemFor(gears, id)?.id));
    expect(gears.filter(({ script }) => script).map(({ id }) => id)).toEqual([
      'pr-42',
      'pr-2',
      'pr-4',
      'pr-5',
      'pr-6',
      'pr-7',
    ]);
    // The governed Coder and nested call items retain their own actor kinds.
    expect(gearsSection('pr-1')).toContain('Captain shall relay the complete ordinary request and applicable delivery context in quotes (`>`) to Coder');
    expect(gearsSection('pr-40')).toMatch(/Captain shall (?:prompt Coder|relay[^\n]+to Coder)/);
    expect(gearsSection('pr-3')).toContain('Captain shall call playbook `code`:');
    expect(occurrences(gearsText, 'Captain shall run:')).toBe(SCRIPT_ITEMS.length);
  });

  it('compiles PR-3 as a literal code call with no result contract, never a player call', () => {
    const nested = enumerateNestedPlaybookStates(prMachine);
    expect(
      nested.map(({ stateId, sourceItem }) => ({ stateId, sourceItem })),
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
      enumeratePlayerStates(prMachine).some(({ sourceItem }) => sourceItem === 'PR-3'),
    ).toBe(false);
  });

  it('pins every authored child outcome to its compiled route', () => {
    for (const clause of [
      'Only a canonical clean or conditional `code` success authorizes fix publication, at its verified and independently reviewed `finalEvaluatedRevision` as a strict descendant of the current published head.',
      'When `code` returns an authored abort or failure, or a terminal result that does not prove its success, `pr` shall fail relaying that canonical result and shall leave the pull request open.',
      'When the nested `code` call fails outside that authored result contract, `pr` shall park as failed and retain the control-plane error instead of reporting an authored outcome.',
    ]) {
      expect(source).toContain(clause);
    }
    // DR-108: each child outcome is a requirement item of its own, citing
    // the `code` call it governs.
    for (const [id, requirement] of [
      [
        'pr-22',
        '`pr` shall publish the fix [[pr-4](#pr-4)] only after `code` succeeds [[pr-3](#pr-3)] [[pr-39](#pr-39)] and handle the pending report as follows:',
      ],
      [
        'pr-11',
        'When `code` returns an authored abort or failure, or a terminal result that does not prove its success [[pr-3](#pr-3)] [[pr-39](#pr-39)], `pr` shall fail relaying that canonical result and leave the pull request open.',
      ],
      [
        'pr-12',
        'When the nested `code` call [[pr-3](#pr-3)] fails outside its authored result contract, `pr` shall park as failed and retain the control-plane error instead of reporting an authored outcome.',
      ],
    ] as const) {
      expect(gearsSection(id), id).toContain(requirement);
    }
    const fixChecks = rawStates.fixChecks?.invoke;
    expect({
      success: route(armList(fixChecks?.onDone)[0]),
      insufficient: route(armList(fixChecks?.onDone)[1]),
      malformed: route(armList(fixChecks?.onDone)[2]),
      authoredFailure: route(armList(fixChecks?.onError)[0]),
      controlFailure: route(armList(fixChecks?.onError)[1]),
    }).toEqual({
      success: { guard: 'isCodeSuccess', target: 'publishFix', actions: 'rememberReviewedFix' },
      insufficient: {
        guard: 'isInsufficientCodeResult',
        target: 'fixFailed',
        actions: 'completeWithInsufficientCodeResult',
      },
      // A delivered output that is not JSON cannot be relayed as a canonical
      // result, so it parks as a control-plane failure.
      malformed: {
        guard: undefined,
        target: 'failed',
        actions: 'rememberMalformedChildOutput',
      },
      authoredFailure: {
        guard: 'isAuthoredCodeFailure',
        target: 'fixFailed',
        actions: 'completeWithCodeFailure',
      },
      controlFailure: {
        guard: undefined,
        target: 'failed',
        actions: 'rememberActorError',
      },
    });
  });

  it('binds the PR pins only to accepted opening, confirmed repair and confirmed merge', () => {
    const declarations = Object.entries(rawStates).flatMap(([source, state]) =>
      armList(state.invoke?.onDone).flatMap(({ guard, target, actions }) =>
        (Array.isArray(actions) ? actions : [actions])
          .filter((action) => action?.type === 'playbook.deliveryMilestone')
          .map(({ params }) => ({ source, guard, target, params })),
      ),
    );
    const identifiers = [
      'pullRequest', 'pullRequestUrl', 'pullRequestRepository',
      'pullRequestBase', 'deliveryBranch', 'publishedHead',
    ].map((name) => ({ name, from: 'context', path: [name] }));
    const opening = { key: 'pr', meaning: 'PR opening reported and accepted', complete: false, identifiers };
    const repair = { key: 'pr', meaning: 'Repaired PR head confirmed', complete: false, identifiers, scriptExit: 0 };
    expect(declarations).toEqual([
      { source: 'openPullRequest', guard: 'isOpenedWithReport', target: 'recordFollowUp', params: opening },
      { source: 'openPullRequest', guard: 'isOpened', target: 'waitForChecks', params: opening },
      { source: 'publishFix', guard: 'fixPublishedWithReport', target: 'recordFollowUp', params: repair },
      { source: 'publishFix', guard: 'fixPublished', target: 'waitForFixChecks', params: repair },
      {
        source: 'mergePullRequest', guard: 'merged', target: 'updateLocalDefault',
        params: { key: 'pr', meaning: 'Pull request merged', complete: true, identifiers, scriptExit: 0 },
      },
    ]);
  });

  it('routes both mechanical wait failures into the same governed diagnosis', () => {
    const scriptRoutes = Object.fromEntries(
      SCRIPT_ITEMS.map((id) => {
        const stateId = enumerateScriptStates(prMachine).find(
          ({ sourceItem }) => sourceItem === id,
        )!.stateId;
        const invoke = rawStates[stateId]?.invoke;
        return [
          id,
          {
            onDone: armList(invoke?.onDone).map((arm) => ({
              guard: arm.guard,
              target: arm.target,
            })),
            onError: route(armList(invoke?.onError)[0]),
          },
        ];
      }),
    );
    const controlFailure = {
      guard: undefined,
      target: 'failed',
      actions: 'rememberActorError',
    };
    expect(scriptRoutes).toEqual({
      'PR-42': {
        onDone: [
          { guard: 'followUpRecordedAfterRepair', target: 'waitForFixChecks' },
          { guard: 'followUpRecorded', target: 'waitForChecks' },
          { guard: 'followUpUnrecorded', target: 'followUpUnrecorded' },
          { guard: undefined, target: 'failed' },
        ],
        onError: controlFailure,
      },
      'PR-2': {
        onDone: [
          { guard: 'waitForChecksPassed', target: 'mergePullRequest' },
          { guard: 'waitForChecksFailed', target: 'diagnoseChecks' },
          { guard: undefined, target: 'failed' },
        ],
        onError: controlFailure,
      },
      'PR-4': {
        onDone: [
          { guard: 'fixPublishedWithReport', target: 'recordFollowUp' },
          { guard: 'fixPublished', target: 'waitForFixChecks' },
          { guard: 'fixNotPublished', target: 'fixNotPublished' },
          { guard: undefined, target: 'failed' },
        ],
        onError: controlFailure,
      },
      'PR-5': {
        onDone: [
          { guard: 'waitForChecksPassed', target: 'mergePullRequest' },
          { guard: 'waitForChecksFailed', target: 'diagnoseChecks' },
          { guard: undefined, target: 'failed' },
        ],
        onError: controlFailure,
      },
      'PR-6': {
        onDone: [
          { guard: 'merged', target: 'updateLocalDefault' },
          { guard: 'mergeRefused', target: 'mergeUnconfirmed' },
          { guard: undefined, target: 'failed' },
        ],
        onError: controlFailure,
      },
      'PR-7': {
        onDone: [
          { guard: 'localDefaultUpdated', target: 'mergedLocalUpdated' },
          { guard: 'localDefaultNotUpdated', target: 'mergedLocalNotUpdated' },
          { guard: undefined, target: 'failed' },
        ],
        onError: controlFailure,
      },
    });
    const recordedRepair = ['rememberPublishedFix', expect.objectContaining({ type: 'playbook.deliveryMilestone' })];
    expect(armList(rawStates.publishFix?.invoke?.onDone).slice(0, 2).map(route)).toEqual([
      { guard: 'fixPublishedWithReport', target: 'recordFollowUp', actions: recordedRepair },
      { guard: 'fixPublished', target: 'waitForFixChecks', actions: recordedRepair },
    ]);
    const targetsOfFixChecks = Object.entries(rawStates).filter(([, state]) =>
      [...armList(state.invoke?.onDone), ...armList(state.invoke?.onError)].some(
        (arm) => arm.target === 'fixChecks',
      ),
    );
    expect(targetsOfFixChecks.map(([id]) => id)).toEqual(['diagnoseChecks']);
    for (const id of ['pr-2', 'pr-5']) {
      const results = byId.get(id)?.results;
      expect(results?.map(({ guard }) => guard)).toEqual(['checksPassed', 'checksFailed']);
      expect(results?.[0]?.description).toMatch(/six observations ten seconds apart/i);
      expect(results?.[1]?.description).toContain('exited with a nonzero status');
    }
    const localUpdate = byId.get('pr-7')?.results;
    expect(localUpdate?.[0]?.description).toMatch(/local default branch.*(?:includes|contains).*\bmerge\b/i);
    expect(localUpdate?.[1]?.description).toMatch(/pull request.*\bmerged\b/i);
  });

  it('publishes a distinct terminal meaning per authored outcome', () => {
    const finalIds = Object.entries(rawStates)
      .filter(([, state]) => state.type === 'final')
      .map(([id]) => id)
      .sort();
    expect(finalIds).toEqual([
      'checksFailed',
      'fixFailed',
      'fixNotPublished',
      'followUpUnrecorded',
      'mergeUnconfirmed',
      'mergedLocalNotUpdated',
      'mergedLocalUpdated',
      'notPublished',
    ]);

    const entering = new Map<string, string[]>();
    for (const state of Object.values(rawStates)) {
      for (const arm of [
        ...armList(state.invoke?.onDone),
        ...armList(state.invoke?.onError),
      ]) {
        if (arm.target === undefined || !finalIds.includes(arm.target)) {
          continue;
        }
        entering.set(arm.target, [
          ...(entering.get(arm.target) ?? []),
          String(arm.actions),
        ]);
      }
    }

    // Every arm entering a terminal state carries that state's own outcome,
    // so the description a host quotes holds however the run arrived there.
    expect(entering.get('mergedLocalUpdated')).toEqual([
      'completeMergedLocalUpdated',
    ]);
    expect(entering.get('mergedLocalNotUpdated')).toEqual([
      'completeMergedLocalNotUpdated',
    ]);
    expect(
      entering
        .get('notPublished')
        ?.map((actions) => actions.includes('completeNotPublished')),
    ).toEqual([true]);
    expect(entering.get('fixFailed')?.sort()).toEqual([
      'completeWithCodeFailure',
      'completeWithInsufficientCodeResult',
    ]);
    expect(entering.get('fixNotPublished')).toEqual(['completeFixNotPublished']);
    expect(entering.get('followUpUnrecorded')).toEqual(['completeFollowUpUnrecorded']);
    expect(entering.get('checksFailed')?.map((actions) => actions.includes('completeChecksFailed'))).toEqual([true, true]);
    expect(entering.get('mergeUnconfirmed')).toEqual([
      'completeMergeUnconfirmed',
    ]);

    expect(rawStates.mergedLocalUpdated?.description).toBe(
      'GitHub confirmed the pull request merged and the local default branch includes the merge.',
    );
    expect(rawStates.mergedLocalNotUpdated?.description).toBe(
      'GitHub confirmed the pull request merged and the local default branch could not be updated.',
    );
    expect(rawStates.notPublished?.description).toContain('was not published');
    for (const id of ['fixFailed', 'fixNotPublished']) {
      expect(rawStates[id]?.description, id).toContain('left the pull request open');
    }
    expect(rawStates.followUpUnrecorded?.description).toBe(
      'The pull request was opened or reused, and recording its CODE follow-up could not be confirmed.',
    );
    expect(rawStates.checksFailed?.description).toContain('with the pull request open');
    expect(rawStates.mergeUnconfirmed?.description).toBe(
      'GitHub did not confirm the merge of the checked pull request revision.',
    );
    for (const id of finalIds) {
      if (id === 'mergedLocalUpdated' || id === 'mergedLocalNotUpdated') continue;
      expect(rawStates[id]?.description, id).not.toContain('is merged');
    }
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
      followUpUnrecorded: 'failure',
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
      'recordFollowUp',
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
