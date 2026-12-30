// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  gearsItemFor,
  parseGearsContract,
} from '../../../scripts/check-slc-source-gears.mjs';
import {
  codeMachine,
  type CodeContext,
  type PlayerInput,
} from '../../code/playbooks/code/code.playbook/code.fsm.js';
import { enumeratePlayerStates } from './code.fsm.introspect.js';
import { _internal } from '../../code/playbooks/code/code.playbook/code.playbook.js';

const { composePlayerPrompt } = _internal;
const promptIdentity = (roleId: string): string =>
  roleId === 'coder' ? 'GPT-5.6 Sol' : roleId;
const RETIRED_COMMIT_RESPONSE_INSTRUCTION =
  'Report it as exactly one final-response line beginning `Commit: `, followed only by the exact commit identity.';

const gearsItems = parseGearsContract(
  readFileSync(fileURLToPath(new URL('../../code/playbooks/code/code.playbook/code.gears.md', import.meta.url)), 'utf8'),
);

const ACTUAL_CONTEXT: CodeContext = {
  runResults: 'tests passed',
  callerInput: 'Implement the intent.',
  coderOutput: 'Completed the preceding phase.',
  before: `${'a'.repeat(40)} ${'b'.repeat(40)}`,
  correctionSent: false,
  checkResult: 'Left uncommitted: notes.txt\nCommit the work.',
  irNumber: '048',
  irTask: 'Implement task 14.',
};

function firstInput(overrides: Partial<PlayerInput> = {}): PlayerInput {
  return {
    stateId: 'firstPhase',
    role: 'coder',
    sourceItem: 'code-1',
    prompt: [
      '> Original request: <caller-input>',
      '> Run results: <run-results>',
      '',
      'Implement the phase.',
      'Credit every AI that contributed to this commit: Coder <coder-llm>.',
    ].join('\n'),
    result: { directImplementation: 'done' },
    callerInput: 'line one\nline two',
    runResults: 'test one\ntest two',
    ...overrides,
  } as PlayerInput;
}

// The two phases that commit; the third Coder state is the correction.
const PHASES = enumeratePlayerStates(codeMachine).filter(({ sourceItem }) => sourceItem !== 'code-41');

describe('CODE player prompt composition', () => {
  it('has two phases and a correction', () => {
    expect(PHASES.map(({ sourceItem }) => sourceItem)).toEqual(['code-1', 'code-2']);
  });

  it('omits the retired Commit-line response format from every phase', () => {
    for (const state of enumeratePlayerStates(codeMachine)) {
      const input = state.getInput(ACTUAL_CONTEXT);
      expect(input.prompt).not.toContain(RETIRED_COMMIT_RESPONSE_INSTRUCTION);
      expect(composePlayerPrompt(input, promptIdentity)).not.toContain(
        RETIRED_COMMIT_RESPONSE_INSTRUCTION,
      );
    }
  });

  it('keeps every line of relayed values inside Markdown quotes', () => {
    expect(composePlayerPrompt(firstInput(), promptIdentity)).toBe(
      [
        '> Original request: line one',
        '> line two',
        '> Run results: test one',
        '> test two',
        '',
        'Implement the phase.',
        'Credit every AI that contributed to this commit: Coder GPT-5.6 Sol.',
      ].join('\n'),
    );
  });

  it('composes each GEARS body with the machine-tracked values relayed last', () => {
    // The whole prompt is the GEARS blockquote body, instructions first as
    // the prefix pass left them (DR-065), with each relayed value
    // substituted from its own field and the Coder identity resolved.
    const intent = 'Keep the CLI stable.';
    const irRequirement = 'Create or continue an IR for this change, even if it takes one task.';
    const context: CodeContext = {
      ...ACTUAL_CONTEXT,
      callerInput: `${intent}\n${irRequirement}`,
    };
    for (const state of PHASES) {
      // A state cites its item ignoring ASCII letter case (DR-108 §4).
      const body = gearsItemFor(gearsItems, state.sourceItem)?.prompt.join('\n');
      expect(body).toBeDefined();
      const prompt = composePlayerPrompt(state.getInput(context), promptIdentity);
      expect(prompt).toBe(
        body!
          .replace('<caller-input>', `${intent}\n> ${irRequirement}`)
          .replace('<ir-number>', '048')
          .replace('<run-results>', 'tests passed')
          .replace('<coder-llm>', 'GPT-5.6 Sol'),
      );
      expect(prompt).toContain(
        `Coder GPT-5.6 Sol.\n\n> Original request: ${intent}\n> ${irRequirement}\n`,
      );
    }
  });

  it('preserves the requested one-task IR path and standalone direct path', () => {
    const prompt = composePlayerPrompt(PHASES[0]!.getInput(ACTUAL_CONTEXT), promptIdentity);
    expect(prompt).toContain('For a new change, create an IR whenever the request requires one, even for a single task. Otherwise implement a one-commit change directly and create an IR for a larger change.');
    expect(prompt).toContain('use the fewest tasks the request needs, size each to one commit');
    expect(prompt).toContain('Name the required checks in Verification as runnable commands or reproducible procedures.');
  });

  it('sends Coder back with the reason of the refused check and nothing else', () => {
    const correction = enumeratePlayerStates(codeMachine).find(({ sourceItem }) => sourceItem === 'code-41')!;
    expect(composePlayerPrompt(correction.getInput(ACTUAL_CONTEXT), promptIdentity)).toBe(
      gearsItemFor(gearsItems, 'code-41')!.prompt.join('\n')
        .replace('<check-result>', 'Left uncommitted: notes.txt\n> Commit the work.'),
    );
  });

  it('delivers scope, simplicity, verification and pre-existing change instructions in both phases', () => {
    for (const state of PHASES) {
      const prompt = composePlayerPrompt(state.getInput(ACTUAL_CONTEXT), promptIdentity);
      for (const requirement of [
        'The original request is both the goal and the limit. Unrequested work is a defect, just like missing work.',
        'Choose the simplest solution that reliably does what was asked. If a design keeps needing exceptions or patches, replace it instead of adding another.',
        'What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted.',
        'ask one question naming the affected paths and the alternatives before acting on them',
        'Implement exactly its next unfinished task within the request, in IR order',
        'Without a task limit, the request covers all unfinished tasks. The final IR task for this run is the last requested task.',
        'Name any tasks left for later requests separately. Leave those tasks and the IR open.',
        'For a direct change, run the applicable checks or explain why none applies. For the final IR task, check every acceptance criterion and execute every test named in Verification, including prose procedures and assertions.',
        'If an IR criterion or test depends on a deferred task and the request does not require it, report it as pending with that task in the final commit and your final output.',
        'In either phase, also run every required check supplied in the request and retain any supplied IR reference with the verification record. Keep completed IRs closed.',
        'In a new IR, record the requested obligations and their task assignments.',
        'Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result.',
        'Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.',
      ]) {
        expect(prompt, state.sourceItem).toContain(requirement);
      }
    }
  });

  it('omits the optional run-results relay when none exists', () => {
    const prompt = composePlayerPrompt(
      firstInput({ runResults: '' }),
      promptIdentity,
    );
    expect(prompt).not.toContain('<run-results>');
    expect(prompt).not.toContain('\n> \n');
    expect(prompt).toContain('> Original request: line one\n> line two');
  });

  it('substitutes caller input, IR number, and Coder identity once', () => {
    const input: PlayerInput = {
      stateId: 'taskPhase',
      role: 'coder',
      sourceItem: 'code-2',
      prompt: [
        '> Original request: <caller-input>',
        '> IR number: <ir-number>',
        '> Run results: <run-results>',
        '',
        'Read the identified IR.',
        'Credit every AI that contributed to this commit: Coder <coder-llm>.',
      ].join('\n'),
      result: { finalTask: 'done' },
      callerInput: 'Use literal <coder-llm> and $&.\nThen finish.',
      runResults: '',
      irNumber: '040',
    };
    expect(composePlayerPrompt(input, promptIdentity)).toBe(
      [
        '> Original request: Use literal <coder-llm> and $&.',
        '> Then finish.',
        '> IR number: 040',
        '',
        'Read the identified IR.',
        'Credit every AI that contributed to this commit: Coder GPT-5.6 Sol.',
      ].join('\n'),
    );
  });

  it('prepends the universal continuation before authored content', () => {
    const prompt = composePlayerPrompt(
      firstInput({
        pendingBossQuestion: {
          questionId: 'firstPhase',
          resumeStateId: 'firstPhase',
          sourceItem: 'code-1',
          asker: { kind: 'role', roleId: 'coder' },
          question: 'Which branch?',
        },
        bossReply: 'Use the narrow branch.',
      }),
      promptIdentity,
    );
    expect(prompt).toMatch(
      /^Continue the same task[\s\S]*Your previous question:\nWhich branch\?\n\nBoss reply:\nUse the narrow branch\.\n\n> Original request: line one/,
    );
  });
});
