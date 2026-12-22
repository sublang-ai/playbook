// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { parseGearsContract } from '../../../scripts/check-slc-source-gears.mjs';
import {
  branchMachine,
  type BranchContext,
  type PlayerInput,
} from '../../branch/playbooks/branch/branch.playbook/branch.fsm.js';
import { enumeratePlayerStates } from './branch.fsm.introspect.js';
import { _internal } from '../../branch/playbooks/branch/branch.playbook/branch.playbook.js';

// BRANCH declares no prompt-identity placeholder, so the lookup is never read.
const promptIdentity = (roleId: string): string => roleId;
const composePlayerPrompt = (input: PlayerInput, resuming?: boolean): string =>
  _internal.composePlayerPrompt(input, promptIdentity, resuming);

const gearsItem = parseGearsContract(
  readFileSync(
    fileURLToPath(new URL('../../branch/playbooks/branch/branch.playbook/branch.gears.md', import.meta.url)),
    'utf8',
  ),
).find(({ id }) => id === 'branch-1');

const ACTUAL_CONTEXT: BranchContext = {
  callerInput: 'Fix #12: the retry loop never backs off.\nKeep the CLI stable.',
};

function branchInput(overrides: Partial<PlayerInput> = {}): PlayerInput {
  return {
    stateId: 'createBranch',
    role: 'coder',
    sourceItem: 'BRANCH-1',
    prompt: [
      'Name the delivery branch.',
      '',
      '> Original request: <caller-input>',
    ].join('\n'),
    result: { newBranch: 'named' },
    callerInput: 'line one\nline two',
    ...overrides,
  };
}

describe('BRANCH player prompt composition', () => {
  it('relays a short read-only naming decision with explicit continuation authority', () => {
    const state = enumeratePlayerStates(branchMachine)[0]!;
    const prompt = composePlayerPrompt(state.getInput(ACTUAL_CONTEXT));
    expect(prompt).toContain('short, read-only');
    expect(prompt).toContain('gh issue view --comments --json title,body,comments');
    expect(prompt).toContain('issue-N-short-kebab-slug');
    expect(prompt).toMatch(/explicitly.*named existing branch/i);
    expect(prompt).toMatch(/exact name.*slashes|slashes.*exact name/i);
    expect(prompt).toContain('Leave all checks and checkout to the workflow.');
    expect(prompt).toContain('Do not change files, refs or commits.');
    expect(prompt).not.toMatch(/Create and check out the new branch/);
    expect(prompt).not.toMatch(/working tree is (?:not )?clean/i);
  });

  it('keeps every line of the relayed caller input inside Markdown quotes', () => {
    expect(composePlayerPrompt(branchInput())).toBe(
      [
        'Name the delivery branch.',
        '',
        '> Original request: line one',
        '> line two',
      ].join('\n'),
    );
  });

  it('composes the GEARS body with the machine-tracked caller input relayed last', () => {
    const state = enumeratePlayerStates(branchMachine)[0]!;
    const input = state.getInput(ACTUAL_CONTEXT);
    expect(input.callerInput).toBe(ACTUAL_CONTEXT.callerInput);
    const prompt = composePlayerPrompt(input);
    // The whole prompt is the GEARS blockquote body, instructions first as
    // the prefix pass left them (DR-065), with the relayed value substituted
    // and every continuation line kept inside the authored quote.
    const body = gearsItem?.prompt.join('\n');
    expect(body).toBeDefined();
    expect(prompt).toBe(
      body!.replace(
        '<caller-input>',
        'Fix #12: the retry loop never backs off.\n> Keep the CLI stable.',
      ),
    );
    expect(prompt).toMatch(
      /^Name the delivery branch in a short, read-only reply\.\n/,
    );
    expect(prompt).toMatch(
      /\.\n\n> Original request: Fix #12: the retry loop never backs off\.\n> Keep the CLI stable\.$/,
    );
    expect(prompt).not.toContain('<caller-input>');
    expect(prompt).not.toContain('Output shall include');
  });

  it('substitutes placeholders literally without recursive substitution', () => {
    const prompt = composePlayerPrompt(
      branchInput({ callerInput: 'Fix <caller-input> and $& in #12' }),
    );
    expect(prompt).toBe(
      [
        'Name the delivery branch.',
        '',
        '> Original request: Fix <caller-input> and $& in #12',
      ].join('\n'),
    );
  });

  it('prepends the universal continuation before authored content', () => {
    const pendingBossQuestion = {
      questionId: 'createBranch',
      resumeStateId: 'createBranch',
      sourceItem: 'BRANCH-1',
      asker: { kind: 'role', roleId: 'coder' },
      question: 'Which issue?',
    } as const;
    const fresh = composePlayerPrompt(
      branchInput({ pendingBossQuestion, bossReply: 'Issue #12.' }),
    );
    expect(fresh).toMatch(
      /^Continue the same task[\s\S]*Your previous question:\nWhich issue\?\n\nBoss reply:\nIssue #12\.\n\nName the delivery branch\.\n\n> Original request: line one/,
    );
    const resumed = composePlayerPrompt(
      branchInput({ pendingBossQuestion, bossReply: 'Issue #12.' }),
      true,
    );
    expect(resumed).not.toContain('Your previous question:');
    expect(resumed).toContain('Boss reply:\nIssue #12.');
    expect(resumed).toContain('> Original request: line one\n> line two');
  });
});
