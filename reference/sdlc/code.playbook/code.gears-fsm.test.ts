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
} from '../../code/playbooks/code/code.playbook/code.fsm.js';
import {
  enumerateNestedPlaybookStates,
  enumeratePlayerStates,
} from './code.fsm.introspect.js';
import { codePlaybookRegistryEntry } from '../../code/playbooks/code/code.playbook/code.registry.js';

const source = readFileSync(
  fileURLToPath(new URL('../../code/playbooks/code/code.md', import.meta.url)),
  'utf8',
);
const gearsText = readFileSync(
  fileURLToPath(new URL('../../code/playbooks/code/code.playbook/code.gears.md', import.meta.url)),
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
      'Read the identified IR when implementing an IR task. Implement exactly its next unfinished task, including corresponding tests or specs, and mark progress and deliverables as applicable.',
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
        expect(result.directCommit).toContain('including all required checks and any original IR reference supplied in the request');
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
      'Review the full requested scope and all phase commits in the cumulative committed state. Check that the implementation fulfills the original intent, preserves required behavior and interfaces, and meets the stated acceptance and review criteria.',
      'Trace required checks from the request, IR Verification, commit messages and Coder reports. Keep any supplied original IR reference with that evidence. Count a pass only while the check definition and repository inputs match the evaluated revision. Missing, failed or stale required evidence, including a pass dependent on uncommitted inputs, blocks approval.',
      'When making a review fix, rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale checks on inputs matching the fix commit. Record the commands or procedures, results and applicable IR reference in the fix commit and disposition.',
      'Verify any correction at the commit or revisions specified in the request. Assess remaining findings against the intended use if the original request states one.',
      '',
      '> Original intent: Implement the request.',
      '> Review scope: all requested work, including first-receipt-oid, second-receipt-oid and the resulting repository state.',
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

  it('matches every authored post-REVIEW outcome to its compiled route', () => {
    expect(source).toContain('When a new-IR or a nonfinal IR-task phase completes, Captain shall continue with the next unfinished IR-task phase without a review.');
    expect(source).toContain('call the `review` playbook once over every `code`-owned commit');
    expect(source).toContain('A nested REVIEW control-plane failure parks CODE as failed and retains the error.');
    expect(gearsSection('code-5')).toContain("{status:'ready-with-findings',lastCodeCommit,finalEvaluatedRevision,reviewerOutput}");
    expect(gearsSection('code-5')).toContain("{status:'review-blocked',lastCodeCommit,assessment}");
    expect(gearsSection('code-6')).toContain("{status:'review-failed',lastCodeCommit,error}");
    expect(gearsSection('code-7')).toContain('retain the control-plane error');
    expect(gearsSection('code-18')).toContain('`verdict` equal to `clean`, `ready-with-findings` or `blocked`');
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
      approvedWithFindings: route(review?.onDone?.[1]),
      blockedAssessment: route(review?.onDone?.[2]),
      invalidAssessment: route(review?.onDone?.[3]),
      authoredFailure: route(review?.onError?.[0]),
      controlFailure: route(review?.onError?.[1]),
    }).toEqual({
      approved: {
        guard: 'reviewPassed',
        target: 'done',
        actions: 'rememberAssessment',
      },
      approvedWithFindings: {
        guard: 'reviewReadyWithFindings',
        target: 'passedWithFindings',
        actions: 'rememberAssessment',
      },
      blockedAssessment: {
        guard: 'reviewBlocked',
        target: 'reviewBlocked',
        actions: 'rememberAssessment',
      },
      invalidAssessment: {
        guard: undefined,
        target: 'reviewFailed',
        actions: 'rememberInvalidAssessment',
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
    expect(finalIds).toEqual(['done', 'passedWithFindings', 'reviewBlocked', 'reviewFailed']);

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
    expect(entering.get('done')).toEqual(['rememberAssessment']);
    expect(entering.get('passedWithFindings')).toEqual(['rememberAssessment']);
    expect(entering.get('reviewBlocked')).toEqual(['rememberAssessment']);
    expect(entering.get('reviewFailed')?.sort()).toEqual([
      'rememberAuthoredReviewFailure',
      'rememberInvalidAssessment',
    ]);
    expect(states.done?.description).toBe('CODE completed with a clean final review.');
    expect(states.passedWithFindings?.description).toBe('CODE completed with remaining findings that permit the stated use.');
    expect(states.reviewBlocked?.description).toBe('CODE stopped because the final review found a blocker.');
    expect(states.reviewFailed?.description).toBe('CODE stopped without a valid final review assessment.');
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
      passedWithFindings: 'success',
      reviewBlocked: 'failure',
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
