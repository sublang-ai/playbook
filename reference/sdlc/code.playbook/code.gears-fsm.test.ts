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
import { machineSteps, stateOf } from './test-support/machine-items.js';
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
const FIRST = stateOf(codeMachine, 'code-1');
const TASK = stateOf(codeMachine, 'code-2');
const CHECK = stateOf(codeMachine, 'code-40');
const CORRECTION = stateOf(codeMachine, 'code-41');
const REVIEW = stateOf(codeMachine, 'code-3');

interface RawTransition {
  target?: string;
  reenter?: boolean;
}

interface RawInvokingState {
  type?: string;
  description?: string;
  tags?: readonly string[];
  meta?: unknown;
  invoke?: {
    onDone?: readonly RawTransition[];
    onError?: RawTransition | readonly RawTransition[];
  };
}
const states = (codeMachine as unknown as {
  config: { states: Record<string, RawInvokingState> };
}).config.states;

// DR-102: a new-IR or nonfinal phase continues without a review. DR-108: the
// continuation is the later phase's own trigger, and the absence of a review
// a requirement item.
const PHASE_CONTINUATION_OUTCOMES = [
  [
    'code-2',
    'When the first phase [[code-1](#code-1)] ends with `newIr` or `moreTasks`, a later IR-task phase [[code-2](#code-2)] ends with `moreTasks`, or Boss jumps to the later IR-task phase [[code-37](#code-37)], Captain shall prompt Coder:',
  ],
  [
    'code-14',
    'When a new-IR or a nonfinal IR-task phase completes [[code-1](#code-1)] [[code-2](#code-2)], `code` shall continue with the next unfinished requested task [[code-2](#code-2)] without a review.',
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

const targets = (arms: RawTransition | readonly RawTransition[] | undefined) =>
  [arms ?? []].flat().map((arm) => stateName((arm as RawTransition).target));

const CONTEXT: CodeContext = {
  runResults: '',
  callerInput: 'Implement the request.',
  coderOutput: 'Committed the requested change.',
  baseCommit: 'a'.repeat(40),
  before: `${'a'.repeat(40)} ${'c'.repeat(40)}`,
  checkResult: 'b'.repeat(40),
  correctionSent: false,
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
      'The earlier phases of this request await the one REVIEW after the last requested task. Do not ask Boss to review or approve them.',
    );
  });

  it('maps the three commands, the three Coder steps and the REVIEW call once in source order', () => {
    expect(gears.map(({ id }) => id)).toEqual([
      'code-38',
      'code-39',
      'code-1',
      'code-2',
      'code-40',
      'code-41',
      'code-3',
    ]);
    // Every other item is a requirement or test item: no prompt, no result
    // contract.
    for (const { id, body } of itemBodies) {
      if (byId.has(id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
    // A state cites its item ignoring ASCII letter case (DR-108 §4).
    expect(
      machineSteps(codeMachine).map(({ actor, sourceItem }) => [actor, sourceItem]),
    ).toEqual([
      ['script', 'code-38'], ['script', 'code-39'],
      ['player', 'code-1'], ['player', 'code-2'],
      ['script', 'code-40'], ['player', 'code-41'],
      ['playbook', 'code-3'],
    ]);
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
      'Read the identified IR when implementing an IR task. Implement exactly its next unfinished task within the request, in IR order, including corresponding tests or specs, and mark progress and deliverables as applicable.',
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

  // playbook-73, playbook-74: what each command does to a folder is proved on
  // the canonical text, which every Source's copy equals.
  it('runs each command verbatim, keeps its output, and gives the check what was observed', () => {
    for (const { actor, sourceItem, input } of machineSteps(codeMachine)) {
      if (actor !== 'script') continue;
      const item = gearsItemFor(gears, sourceItem)!;
      const script = input(CONTEXT);
      expect(script.command, sourceItem).toBe(item.prompt.join('\n'));
      expect(script.keepStdout, sourceItem).toBe(true);
      expect(Object.entries(script.result), sourceItem).toEqual(
        item.results.map(({ guard, description }) => [guard, description]),
      );
      expect(script.values, sourceItem).toEqual(
        sourceItem === 'code-40' ? { before: CONTEXT.before } : {},
      );
    }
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
    const everyOutcome = [
      "Coder's result affirmatively supports this outcome, whatever the presentation format of the reply.",
      'A commit statement alone does not establish it, and contradictory or insufficient evidence supports no commit outcome.',
    ];
    const everyObligation = 'The result establishes that the phase commit accounts for every obligation due in this phase.';
    const requiredPass = 'The result accounts for every required check on inputs matching the commit; a missing required check, unresolved failure or pass dependent on uncommitted content leaves implementation incomplete and supports no outcome.';
    const pendingCheck = 'Exclude a pending IR criterion or test only if the result names the deferred task it depends on and the request does not require the criterion or test.';
    const evidence: Readonly<Record<string, readonly string[]>> = {
      directImplementation: ['the request allows direct implementation', everyObligation, requiredPass, pendingCheck],
      newIr: ['The result establishes that the requested obligations and their task assignments are recorded, and identifies the created IR.'],
      moreTasks: ['another requested task still has unfinished Coder work', everyObligation, 'The result identifies the IR and the implemented task.'],
      finalTask: ['all requested tasks are complete, even if other IR tasks remain unfinished', everyObligation, requiredPass, pendingCheck, 'The result identifies the IR and the implemented task.'],
    };
    for (const [item, outcomes] of [
      ['code-1', ['directImplementation', 'newIr', 'moreTasks', 'finalTask']],
      ['code-2', ['moreTasks', 'finalTask']],
    ] as const) {
      const { result } = enumeratePlayerStates(codeMachine)
        .find(({ sourceItem }) => sourceItem === item)!.getInput(CONTEXT);
      expect(Object.keys(result)).toEqual([...outcomes, 'needsBossReply']);
      for (const outcome of outcomes) {
        for (const text of [...everyOutcome, ...evidence[outcome]!]) {
          expect(result[outcome], `${item} ${outcome}`).toContain(text);
        }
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
    expect(enumerateNestedPlaybookStates(codeMachine)).toHaveLength(1);
  });

  it('relays the scope from the first commit to the checked one and the final verification report', () => {
    const [review] = enumerateNestedPlaybookStates(codeMachine);
    const finalReport = [
      'Completed IR 040 and committed the requested change.',
      '`pnpm test` passed.',
      'The CLI exited with status 0 in the fresh-worktree procedure.',
    ].join('\n');
    const expected = [
      'Review the full requested scope and all phase commits in the cumulative committed state. Check that the implementation fulfills the original intent, preserves required behavior and interfaces, and meets the stated acceptance and review criteria.',
      'Check that deferred tasks and their IR remain open. Exclude a pending IR criterion or test only if the report names the deferred task it depends on and the request does not require the criterion or test.',
      'Trace required checks from the request, IR Verification, commit messages and Coder reports. Keep any supplied original IR reference with that evidence. Count a pass only while the check definition and repository inputs match the evaluated revision. Missing, failed or stale required evidence, including a pass dependent on uncommitted inputs, blocks approval.',
      'When making a review fix, rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale checks on inputs matching the fix commit. Record the commands or procedures, results and applicable IR reference in the fix commit and disposition.',
      'Verify any correction at the commit or revisions specified in the request. Assess remaining findings against the intended use if the original request states one.',
      '',
      '> Original intent: Implement the request.',
      `> Review scope: all requested work, including the commits after ${CONTEXT.baseCommit} up to ${CONTEXT.checkResult}, and the resulting repository state.`,
      '> Coder output: Completed IR 040 and committed the requested change.',
      '> `pnpm test` passed.',
      '> The CLI exited with status 0 in the fresh-worktree procedure.',
      '',
      '> IR number: 040',
    ].join('\n');
    expect(review!.getInput({ ...CONTEXT, coderOutput: finalReport }).text).toBe(expected);
  });

  it('matches every authored post-REVIEW outcome to its compiled route', () => {
    expect(source).toContain('When a new-IR or a nonfinal IR-task phase completes, Captain shall continue with the next unfinished requested task without a review.');
    expect(source).toContain('call the `review` playbook once over the checked work');
    expect(source).toContain('A nested REVIEW control-plane failure parks CODE as failed and retains the error.');
    expect(gearsSection('code-5')).toContain("{status:'complete',lastCodeCommit,finalEvaluatedRevision,allReviewsPassed:true}");
    expect(gearsSection('code-32')).toContain("{status:'ready-with-findings',lastCodeCommit,finalEvaluatedRevision,reviewerOutput}");
    // delivered-runs-6: each success is one complete milestone.
    expect(gearsSection('code-51')).toContain('the complete delivery milestone `code`, "Reviewed work committed", identified by `evaluatedRevision`');
    expect(gearsSection('code-52')).toContain('the complete delivery milestone `code`, "Work committed, review findings remain", identified by `evaluatedRevision`');
    expect(gearsSection('code-33')).toContain("{status:'review-blocked',lastCodeCommit,assessment}");
    expect(gearsSection('code-6')).toContain("{status:'review-failed',lastCodeCommit,error}");
    expect(gearsSection('code-7')).toContain('fails in the control plane, `code` shall park as failed and retain the error');
    expect(gearsSection('code-18')).toContain('exactly `{verdict,evaluatedRevision,reviewerOutput}`');
    for (const [id, outcome] of PHASE_CONTINUATION_OUTCOMES) {
      expect(gearsSection(id), id).toContain(outcome);
    }

    // The arms by where they lead; the transition coverage shows which event
    // takes each.
    expect(targets(states[REVIEW]?.invoke?.onDone)).toEqual([
      'done', 'passedWithFindings', 'reviewBlocked', 'reviewFailed', 'failed',
    ]);
    expect(targets(states[REVIEW]?.invoke?.onError)).toEqual(['reviewFailed', 'failed']);
    // DR-102: the phase arms route by finality, never through a review.
    expect(targets(states[FIRST]?.invoke?.onDone)).toEqual([
      CHECK, TASK, TASK, CHECK, 'awaitBossReply', 'failed',
    ]);
    expect(targets(states[TASK]?.invoke?.onDone)).toEqual([TASK, CHECK, 'awaitBossReply', 'failed']);
    // The self-loop restarts the Coder actor for the next task.
    expect(states[TASK]?.invoke?.onDone?.[0]?.reenter).toBe(true);
    // playbook-74: only a passed check reaches REVIEW, and a correction only
    // the check.
    expect(targets(states[CHECK]?.invoke?.onDone)).toEqual([REVIEW, CORRECTION, 'failed', 'failed']);
    expect(targets(states[CORRECTION]?.invoke?.onDone)).toEqual([CHECK, 'awaitBossReply', 'failed']);
    expect(
      Object.entries(states).flatMap(([id, { invoke }]) =>
        [...targets(invoke?.onDone), ...targets(invoke?.onError)].includes(REVIEW) ? [id] : []),
    ).toEqual([CHECK]);
  });

  it('publishes a distinct terminal meaning per authored outcome', () => {
    expect(
      Object.entries(states)
        .filter(([, state]) => state.type === 'final')
        .map(([id, { description }]) => [id, description]),
    ).toEqual([
      ['done', 'The coding request is complete and its one review was clean.'],
      ['passedWithFindings', 'The coding request passed its one review as ready with findings.'],
      ['reviewBlocked', 'The one review blocked the work of the coding request.'],
      ['reviewFailed', 'The one review returned an unknown verdict or an invalid record, or ended in an authored abort or failure; the run is unfinished.'],
    ]);
  });

  it('publishes stable descriptions and the correct runtime tags', () => {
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
    for (const { stateId } of machineSteps(codeMachine)) {
      expect(states[stateId]?.tags, stateId).toContain(
        stateId === REVIEW ? 'playbook.suspended' : 'playbook.busy',
      );
    }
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
