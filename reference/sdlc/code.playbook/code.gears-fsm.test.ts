// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  checkSourceGearsContract,
  gearsActionItems,
  gearsItemBodies,
  gearsItemFor,
} from '../../../scripts/check-slc-source-gears.mjs';
import {
  codeMachine,
  concurrentRoleSets,
  type CodeContext,
} from './code.fsm.js';
import {
  enumerateNestedPlaybookStates,
  enumeratePlayerStates,
} from './code.fsm.introspect.js';
import { codePlaybookRegistryEntry } from './code.registry.js';

const source = readFileSync(
  fileURLToPath(new URL('../code.md', import.meta.url)),
  'utf8',
);
const gearsText = readFileSync(
  fileURLToPath(new URL('./code.gears.md', import.meta.url)),
  'utf8',
);
// DR-108: the action items are the ones a machine state cites; the
// requirement and test items carry no prompt.
const gears = gearsActionItems(gearsText);
const byId = new Map(gears.map((item) => [item.id, item]));
const itemBodies = gearsItemBodies(gearsText);

interface RawTransition {
  guard?: string;
  target?: string;
  actions?: string;
}

interface RawReviewState {
  invoke?: {
    onDone?: readonly RawTransition[];
    onError?: readonly RawTransition[];
  };
}

// DR-108: the authored outcomes of the one REVIEW call are requirement
// items of their own, each stating its obligation once.
const CODE_3_OUTCOMES = [
  [
    'code-18',
    '`code` shall treat the `review` call [[code-3](#code-3)] as passed only on a result that:\n\n- applies to the supplied review scope;\n- returns the exact evaluated repository revision;\n- affirmatively establishes that no unsettled findings remain.',
  ],
  [
    'code-5',
    'When the `review` call [[code-3](#code-3)] passes [[code-18](#code-18)], `code` shall be complete and return to its caller:\n\n- the exact last `code`-owned commit [[code-19](#code-19)];\n- the exact final evaluated repository revision;\n- the fact that the intent\'s review passed with no unsettled findings.',
  ],
  [
    'code-6',
    'When `review` [[code-3](#code-3)] returns an authored abort or failure, or a terminal result that does not establish that the supplied scope was evaluated with no unsettled findings [[code-18](#code-18)], `code` shall start no further phase and report the failure and the last `code`-owned commit [[code-19](#code-19)] to its caller.',
  ],
  [
    'code-7',
    'When the `review` call [[code-3](#code-3)] fails outside the authored result contract [[code-5](#code-5)] [[code-6](#code-6)], `code` shall park as failed and retain the control-plane error instead of reporting an authored review outcome.',
  ],
] as const;

// DR-102: a new-IR or nonfinal phase continues without a review. DR-108: the
// continuation is the later phase's own trigger, and the absence of a review
// a requirement item.
const PHASE_CONTINUATION_OUTCOMES = [
  [
    'code-2',
    'When the first phase completes as a new-IR phase or a nonfinal IR-task phase [[code-1](#code-1)], or a later IR-task phase completes as nonfinal, Captain shall prompt Coder:',
  ],
  [
    'code-14',
    '`code` shall start no review after a new-IR or a nonfinal IR-task phase [[code-1](#code-1)] [[code-2](#code-2)].',
  ],
] as const;

// One GEARS item's own text, up to the next item or section heading.
function gearsSection(id: string): string {
  const item = itemBodies.find((candidate) => candidate.id === id);
  expect(item, id).toBeDefined();
  return item?.body ?? '';
}

// Arms name their target either bare or by `#id`; both mean the same state.
const stateName = (target: string | undefined): string | undefined =>
  target?.startsWith('#') ? target.slice(1) : target;

function route(transition: RawTransition | undefined) {
  return {
    guard: transition?.guard,
    target: stateName(transition?.target),
    actions: transition?.actions,
  };
}

const CONTEXT: CodeContext = {
  runResults: '',
  callerInput: 'Implement the request.',
  coderOutput: 'Committed the requested change.',
  codeCommit: 'abc123',
  codeCommits: ['abc123'],
  irNumber: '040',
  irTask: 'Implement task 1.',
};

const RETIRED_COMMIT_RESPONSE_INSTRUCTION =
  'Report it as exactly one final-response line beginning `Commit: `, followed only by the exact commit identity.';

describe('CODE Source, GEARS, and FSM agreement', () => {
  it('preserves every authored instruction and quoted relay', () => {
    expect(checkSourceGearsContract(source, gearsText)).toEqual([]);
    // DR-102 retired the prior-phase relay: no record is frozen and
    // no later task reads one.
    for (const text of [source, gearsText]) {
      expect(text).not.toContain('previous-phase-review');
      expect(text).not.toContain('On each successful nested REVIEW');
      expect(text).not.toContain('evaluatedRevision; a mismatch is not approval');
    }
    expect(source).toContain(
      'The earlier phases of this intent await the one REVIEW that follows its final task; do not ask Boss to review or approve them.',
    );
  });

  it('maps exactly CODE-1 through CODE-3 once', () => {
    expect(gears.map(({ id }) => id)).toEqual([
      'code-1',
      'code-2',
      'code-3',
    ]);
    // Every other item is a requirement or test item: no prompt, no result
    // contract.
    for (const { id, body } of itemBodies) {
      if (byId.has(id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
    const stateItems = [
      ...enumeratePlayerStates(codeMachine),
      ...enumerateNestedPlaybookStates(codeMachine),
    ].map(({ sourceItem }) => sourceItem);
    // A state cites its item ignoring ASCII letter case (DR-108 §4).
    expect(
      stateItems.map((sourceItem) => gearsItemFor(gears, sourceItem)?.id).sort(),
    ).toEqual(gears.map(({ id }) => id).sort());
    // playbook-1: the FSM export and the registry manifest agree on the
    // (empty) ordered concurrent role sets.
    expect(concurrentRoleSets).toEqual([]);
    expect(concurrentRoleSets).toEqual(
      codePlaybookRegistryEntry.concurrentRoleSets,
    );
  });

  it('keeps each delegated prompt and result contract verbatim', () => {
    for (const state of enumeratePlayerStates(codeMachine)) {
      const item = gearsItemFor(gears, state.sourceItem);
      expect(item, state.sourceItem).toBeDefined();
      const input = state.getInput(CONTEXT);
      expect(item?.player).toBeDefined();
      expect(input.role).toBe(item?.player?.toLowerCase());
      expect(input.prompt).toBe(item?.prompt.join('\n'));
      expect(
        Object.entries(input.result).filter(([guard]) => guard !== 'needsBossReply'),
      ).toEqual(
        item?.results.map(({ guard, description }) => [guard, description]),
      );
      expect(input.result.needsBossReply).toBe(
        "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
      );
    }
    // DR-065: the prefix pass moved each Coder item's relays after its last
    // instruction line; the layout itself records that rewrite.
    expect(byId.get('code-1')?.prompt[0]).toBe(
      'First determine whether the request starts a new change intent or continues an existing IR with unfinished work.',
    );
    expect(byId.get('code-1')?.prompt.slice(-2)).toEqual([
      '> Original request: <caller-input>',
      '> Run results: <run-results>',
    ]);
    expect(byId.get('code-2')?.prompt[0]).toBe(
      'Read the identified IR and implement exactly its next unfinished task, including corresponding tests or specs if any.',
    );
    expect(byId.get('code-2')?.prompt.slice(-3)).toEqual([
      '> Original request: <caller-input>',
      '> IR number: <ir-number>',
      '> Run results: <run-results>',
    ]);
    for (const [id, relays] of [['code-1', 2], ['code-2', 3]] as const) {
      const prompt = byId.get(id)?.prompt ?? [];
      expect(prompt.at(-relays - 1), id).toBe('');
      expect(
        prompt.slice(0, -relays).some((line) => line.startsWith('> ')),
        id,
      ).toBe(false);
    }
    expect(gearsText).not.toMatch(/^## Prefixed prompts$/m);
  });

  it('omits the retired commit response format from the authored artifacts', () => {
    expect(source).not.toContain(RETIRED_COMMIT_RESPONSE_INSTRUCTION);
    expect(gearsText).not.toContain(RETIRED_COMMIT_RESPONSE_INSTRUCTION);
    for (const state of enumeratePlayerStates(codeMachine)) {
      expect(state.getInput(CONTEXT).prompt).not.toContain(
        RETIRED_COMMIT_RESPONSE_INSTRUCTION,
      );
    }
  });

  it('gates the adjudicated implementation and IR outcomes on their own evidence', () => {
    const requiredPass = 'Every required check has a recorded passing result on inputs matching the commit';
    for (const state of enumeratePlayerStates(codeMachine)) {
      const { result } = state.getInput(CONTEXT);
      expect(result.finalTask, state.sourceItem).toContain(requiredPass);
      expect(result.finalTask, state.sourceItem).toContain('The commit message and report identify the IR, commands or procedures, and results');
      if (state.stateId === 'firstPhase') {
        expect(result.directCommit).toContain('one-commit change with no requirement to use an IR for this change');
        expect(result.directCommit).toContain(`${requiredPass}, or Coder explains why none applies`);
        expect(result.directCommit).toContain('including the inherited checks and original IR reference when supplied for a CI repair');
        expect(result.irCommit).toContain('one or more tasks and runnable commands or reproducible procedures in Verification. No task was implemented.');
      }
    }
  });

  it('compiles nested items as literal REVIEW calls, never player calls', () => {
    for (const state of enumerateNestedPlaybookStates(codeMachine)) {
      const input = state.getInput(CONTEXT);
      expect(input.playbookId).toBe('review');
      expect(input.sourceItem).toBe(state.sourceItem);
      const item = gearsItemFor(gears, state.sourceItem);
      expect(item, state.sourceItem).toBeDefined();
      expect(item?.delegated).toBe(false);
      expect(item?.player).toBeUndefined();
    }
    expect(
      enumeratePlayerStates(codeMachine).some(
        ({ sourceItem }) => sourceItem === 'CODE-3',
      ),
    ).toBe(false);
    expect(enumerateNestedPlaybookStates(codeMachine)).toHaveLength(1);
  });

  it('relays all commit identities and the final verification report from current and legacy contexts', () => {
    const [review] = enumerateNestedPlaybookStates(codeMachine);
    const commits = ['first-receipt-oid', 'second-receipt-oid'];
    const finalReport = [
      'Completed IR 040 and committed the requested change.',
      '`pnpm test` passed.',
      'The CLI exited with status 0 in the fresh-worktree procedure.',
    ].join('\n');
    const legacy = JSON.parse(JSON.stringify({
      ...CONTEXT,
      codeCommits: commits,
      coderOutput: finalReport,
    })) as CodeContext;
    const current = { ...legacy, codeCommitsText: commits.join(', ') };
    const expected = [
      '> Original intent: Implement the request.',
      '> Review scope: every commit of this coding intent, namely first-receipt-oid, second-receipt-oid, and its resulting repository state.',
      '> Coder output: Completed IR 040 and committed the requested change.',
      '> `pnpm test` passed.',
      '> The CLI exited with status 0 in the fresh-worktree procedure.',
      '',
      '> IR number: 040',
    ].join('\n');
    expect(review.getInput(legacy).text).toBe(expected);
    expect(review.getInput(current).text).toBe(expected);
    expect(legacy).not.toHaveProperty('codeCommitsText');
  });

  it('pins every authored post-REVIEW outcome to its compiled route', () => {
    for (const clause of [
      'When a new-IR or a nonfinal IR-task phase completes, Captain shall continue with the next unfinished IR-task phase without a review.',
      'After the direct phase or the final IR-task phase, Captain shall call the `review` playbook once over every `code`-owned commit of this run and wait until it passes with no unsettled findings.',
      'When `review` passes, `code` is complete.',
      'When `review` returns an authored abort or failure, or a terminal result that does not establish that the supplied scope was evaluated with no unsettled findings, `code` shall start no further phase and shall report the failure and the last `code`-owned commit to its caller.',
      'When the nested `review` call fails outside that authored result contract, `code` shall park as failed and retain the control-plane error instead of reporting an authored review outcome.',
      'A nested `review` passes only when its result applies to that supplied review scope, returns the exact evaluated repository revision, and affirmatively establishes that no unsettled findings remain.',
      'On successful completion, `code` returns the exact last `code`-owned commit, the exact final evaluated repository revision, and the fact that the intent\'s review passed with no unsettled findings.',
    ]) {
      expect(source).toContain(clause);
    }
    for (const [id, outcome] of CODE_3_OUTCOMES) {
      expect(gearsSection(id), id).toContain(outcome);
    }
    for (const [id, outcome] of PHASE_CONTINUATION_OUTCOMES) {
      expect(gearsSection(id), id).toContain(outcome);
    }

    const states = (codeMachine as unknown as {
      config: {
        states: Record<string, RawReviewState & { invoke?: { onDone?: readonly RawTransition[] } }>;
      };
    }).config.states;
    const review = states.reviewIntent?.invoke;
    expect({
      approved: route(review?.onDone?.[0]),
      invalidApproval: route(review?.onDone?.[1]),
      authoredFailure: route(review?.onError?.[0]),
      controlFailure: route(review?.onError?.[1]),
    }).toEqual({
      approved: {
        guard: 'reviewPassed',
        target: 'done',
        actions: 'rememberReviewPass',
      },
      invalidApproval: {
        guard: undefined,
        target: 'reviewFailed',
        actions: 'rememberReviewNotPassed',
      },
      authoredFailure: {
        guard: 'authoredReviewFailure',
        target: 'reviewFailed',
        actions: 'rememberAuthoredReviewFailure',
      },
      controlFailure: {
        guard: undefined,
        target: 'failed',
        actions: 'rememberActorError',
      },
    });
    // DR-102: the phase arms route by finality, never through a review.
    const armTargets = (stateId: string) =>
      (states[stateId]?.invoke?.onDone ?? []).map((arm) => [
        arm.guard,
        stateName(arm.target),
      ]);
    expect(armTargets('firstPhase')).toEqual([
      ['needsBossReplyWithQuestion', 'awaitBossReply'],
      ['acceptDirectCommit', 'reviewIntent'],
      ['acceptIrCommit', 'irTaskPhase'],
      ['acceptMoreTasks', 'irTaskPhase'],
      ['acceptFinalTask', 'reviewIntent'],
      [undefined, 'failed'],
    ]);
    expect(armTargets('irTaskPhase')).toEqual([
      ['needsBossReplyWithQuestion', 'awaitBossReply'],
      ['acceptMoreTasks', 'irTaskPhase'],
      ['acceptFinalTask', 'reviewIntent'],
      [undefined, 'failed'],
    ]);
    // The self-loop restarts the Coder actor for the next task.
    expect(
      (states.irTaskPhase?.invoke?.onDone?.[1] as { reenter?: boolean } | undefined)?.reenter,
    ).toBe(true);
  });

  it('publishes a distinct terminal meaning per authored outcome', () => {
    const states = (codeMachine as unknown as {
      config: {
        states: Record<
          string,
          { type?: string; description?: string } & RawReviewState
        >;
      };
    }).config.states;

    const finalIds = Object.entries(states)
      .filter(([, state]) => state.type === 'final')
      .map(([id]) => id)
      .sort();
    expect(finalIds).toEqual(['done', 'reviewFailed']);

    const armList = (value: unknown): readonly RawTransition[] =>
      value === undefined
        ? []
        : ((Array.isArray(value) ? value : [value]) as RawTransition[]);

    const entering = new Map<string, string[]>();
    for (const state of Object.values(states)) {
      for (const arm of [
        ...armList(state.invoke?.onDone),
        ...armList(state.invoke?.onError),
      ]) {
        const target = stateName(arm.target);
        if (target === undefined || !finalIds.includes(target)) continue;
        entering.set(target, [
          ...(entering.get(target) ?? []),
          String(arm.actions),
        ]);
      }
    }

    // Every arm entering a terminal state carries that state's own outcome, so
    // the description a host quotes holds however the run arrived there.
    expect(entering.get('done')).toEqual(['rememberReviewPass']);
    expect(entering.get('reviewFailed')?.sort()).toEqual([
      'rememberAuthoredReviewFailure',
      'rememberReviewNotPassed',
    ]);
    expect(states.done?.description).toContain('no unsettled findings');
    expect(states.reviewFailed?.description).toContain(
      "review did not pass the intent's commits",
    );
    expect(states.reviewFailed?.description).not.toContain(
      'no unsettled findings',
    );
  });

  it('publishes stable descriptions and the correct runtime tags', () => {
    const states = (codeMachine as unknown as {
      config: {
        states: Record<
          string,
          {
            type?: string;
            description?: string;
            tags?: readonly string[];
            meta?: unknown;
          }
        >;
      };
    }).config.states;
    // DR-048: every final state declares whether its outcome means success
    // or failure, so a caller routes CODE's report of a failed review
    // through its own error path without reading CODE's output fields.
    const terminalKinds: Readonly<Record<string, 'success' | 'failure'>> = {
      done: 'success',
      reviewFailed: 'failure',
    };
    expect(
      Object.entries(states)
        .filter(([, state]) => state.type === 'final')
        .map(([id]) => id)
        .sort(),
    ).toEqual(Object.keys(terminalKinds).sort());
    for (const id of ['firstPhase', 'irTaskPhase']) {
      expect(states[id]?.tags).toContain('playbook.busy');
    }
    expect(states.reviewIntent?.tags).toContain('playbook.suspended');
    for (const id of ['ready', 'awaitBossReply', 'failed']) {
      expect(states[id]?.tags).toContain('playbook.parked');
    }
    const declaredRoles = new Map(
      enumeratePlayerStates(codeMachine).map(({ stateId, sourceItem }) => [
        stateId,
        gearsItemFor(gears, sourceItem)?.player?.toLowerCase(),
      ]),
    );
    for (const [id, state] of Object.entries(states)) {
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
  });
});
