// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import { prMachine, type PrContext, type PlayerInput } from './pr.fsm.js';
import { enumeratePlayerStates } from './pr.fsm.introspect.js';
import { _internal } from './pr.playbook.js';

const { composePlayerPrompt } = _internal;

const ACTUAL_CONTEXT: PrContext = {
  callerInput: [
    'Deliver the reviewed branch for issue #12.',
    'Issue summary: Back off when retrying.',
    'Branch: issue-12-fix-retry',
    'Base revision: 0123abcd',
    'CODE commit: abcdef00',
    'Evaluated revision: abcdef01',
    'Repository: github.com/acme/widgets',
    'Default base: main',
  ].join('\n'),
};

function openInput(overrides: Partial<PlayerInput> = {}): PlayerInput {
  return {
    stateId: 'openPullRequest',
    role: 'coder',
    sourceItem: 'PR-1',
    prompt: [
      '> Original request: <caller-input>',
      '',
      'Publish the branch and open its pull request.',
    ].join('\n'),
    result: { opened: 'done' },
    callerInput: 'line one\nline two',
    ...overrides,
  };
}

describe('PR player prompt composition', () => {
  it('asks Coder to preserve local work and verify the exact GitHub delivery before reporting success', () => {
    const input = enumeratePlayerStates(prMachine)[0]!.getInput(ACTUAL_CONTEXT);
    const prompt = composePlayerPrompt(input);
    expect(prompt).toContain('without changing any file or making any commit.');
    expect(prompt).toContain('Preserve HEAD, the index, and all staged, unstaged, and untracked content exactly as found.');
    expect(prompt).toContain('Direct entry requires the same evidence.');
    expect(prompt).toContain('Push the full candidate OID');
    expect(prompt).toContain('never force-push.');
    expect(prompt).toContain('Wait for GitHub to show the exact head before reporting success.');
    expect(prompt).toContain('Report the pull request number and URL exactly.');
  });

  it('keeps every line of the relayed caller input inside its Markdown quote', () => {
    expect(composePlayerPrompt(openInput())).toBe(
      [
        '> Original request: line one',
        '> line two',
        '',
        'Publish the branch and open its pull request.',
      ].join('\n'),
    );
  });

  it('substitutes exactly the machine-tracked caller input into the relay', () => {
    const state = enumeratePlayerStates(prMachine)[0]!;
    const input = state.getInput(ACTUAL_CONTEXT);
    expect(input.callerInput).toBe(ACTUAL_CONTEXT.callerInput);
    const prompt = composePlayerPrompt(input);
    // The prefix pass moved the relay after the instructions (DR-065).
    expect(prompt.endsWith([
      'open nothing further and report the failure with its reason.',
      '',
      '> Original request: Deliver the reviewed branch for issue #12.',
      '> Issue summary: Back off when retrying.',
      '> Branch: issue-12-fix-retry',
      '> Base revision: 0123abcd',
      '> CODE commit: abcdef00',
      '> Evaluated revision: abcdef01',
      '> Repository: github.com/acme/widgets',
      '> Default base: main',
    ].join('\n'))).toBe(true);
    expect(prompt.startsWith('Publish the branch')).toBe(true);
    expect(prompt).not.toContain('<caller-input>');
  });

  it('never re-substitutes placeholder-looking text inside a relayed value', () => {
    expect(
      composePlayerPrompt(openInput({ callerInput: 'keep <caller-input> literal' })),
    ).toBe(
      [
        '> Original request: keep <caller-input> literal',
        '',
        'Publish the branch and open its pull request.',
      ].join('\n'),
    );
  });

  it('prepends the universal continuation before authored content', () => {
    const prompt = composePlayerPrompt(
      openInput({
        pendingBossQuestion: {
          questionId: 'openPullRequest',
          resumeStateId: 'openPullRequest',
          sourceItem: 'PR-1',
          asker: { kind: 'role', roleId: 'coder' },
          question: 'Which remote is the GitHub remote?',
        },
        bossReply: 'Use origin.',
      }),
    );
    expect(prompt).toMatch(
      /^Continue the same task[\s\S]*Your previous question:\nWhich remote is the GitHub remote\?\n\nBoss reply:\nUse origin\.\n\n> Original request: line one/,
    );
  });
});
