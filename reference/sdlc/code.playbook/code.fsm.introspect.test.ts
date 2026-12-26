// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import { codeMachine, type CodeContext } from '../../code/playbooks/code/code.playbook/code.fsm.js';
import {
  enumerateAwaitBossReply,
  enumerateNestedPlaybookStates,
  enumeratePlayerStates,
  enumerateRootEvents,
} from './code.fsm.introspect.js';
import { stateOf } from './test-support/machine-items.js';

const BASE = 'a'.repeat(40);
const CHECKED = 'b'.repeat(40);
const CONTEXT: CodeContext = {
  runResults: 'unit tests passed',
  callerInput: 'Implement the intent.',
  coderOutput: 'Committed the requested change.',
  baseCommit: BASE,
  before: `${BASE} ${'c'.repeat(40)}`,
  checkResult: CHECKED,
  correctionSent: false,
  irNumber: '040',
  irTask: 'Implement task 1.',
};

describe('CODE FSM introspection', () => {
  it('enumerates the three Coder states with exact GEARS identity', () => {
    const states = enumeratePlayerStates(codeMachine);
    expect(states.map(({ sourceItem }) => sourceItem.toLowerCase())).toEqual([
      'code-1', 'code-2', 'code-41',
    ]);
    for (const state of states) {
      expect(state.stateId).toBe(stateOf(codeMachine, state.sourceItem.toLowerCase()));
      expect(state.getInput(CONTEXT)).toMatchObject({ role: 'coder', stateId: state.stateId });
    }
  });

  it('enumerates the one literal REVIEW call and its exact input', () => {
    const states = enumerateNestedPlaybookStates(codeMachine);
    expect(states.map(({ sourceItem }) => sourceItem?.toLowerCase())).toEqual(['code-3']);
    // The scope runs from the commit kept at setup to the checked one, and an
    // IR relays its number as the Source's second, separate quote block.
    const review = states[0]!.getInput(CONTEXT);
    expect(review).toMatchObject({ stateId: states[0]!.stateId, playbookId: 'review' });
    const relayed = '\n\n> Original intent: Implement the intent.\n' +
      `> Review scope: all requested work, including the commits after ${BASE} up to ${CHECKED}, and the resulting repository state.\n` +
      '> Coder output: Committed the requested change.';
    expect(review.text.endsWith(`${relayed}\n\n> IR number: 040`)).toBe(true);
    // A direct intent relays no IR block.
    expect(states[0]!.getInput({ ...CONTEXT, irNumber: undefined }).text.endsWith(relayed)).toBe(true);
  });

  it('exposes one entry, and a resume arm for each Coder state before the failure', () => {
    expect(enumerateRootEvents(codeMachine)).toEqual({
      startCode: { target: stateOf(codeMachine, 'code-38') },
    });
    expect(
      enumerateAwaitBossReply(codeMachine).bossReplyTransitions.map(({ target }) => target),
    ).toEqual([
      ...['code-1', 'code-2', 'code-41'].map((item) => stateOf(codeMachine, item)),
      'failed',
    ]);
  });
});
