// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import { prMachine, type PrContext, type PlayerInput } from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import { enumeratePlayerStates } from './pr.fsm.introspect.js';
import { _internal } from '../../pr/playbooks/pr/pr.playbook/pr.playbook.js';

const { composePlayerPrompt } = _internal;

const ACTUAL_CONTEXT: PrContext = {
  repairHistory: [],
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
    expect(prompt).toContain('confirm clean independent review and recorded passing verification for the full proposed delivery at the exact candidate OID');
    expect(prompt).toContain('A matching revision alone cannot establish scope.');
    expect(prompt).toContain('Push the full candidate OID');
    expect(prompt).toContain('never force-push.');
    expect(prompt).toContain('Wait for GitHub to show the exact head before reporting success.');
    expect(prompt).toContain('Do not repeat a completed write.');
    expect(prompt).toContain('For either open or merged delivery, report the exact number and URL');
    expect(prompt).toContain('commits GitHub confirms it carries');
    expect(prompt).toContain('Do not wait for checks, request a merge, merge or change checkout.');
  });

  it('gives the opening Judge the meanings of reused publication and an exact merge during the call', () => {
    const opening = enumeratePlayerStates(prMachine).find(({ stateId }) => stateId === 'openPullRequest')!;
    const { result } = opening.getInput(ACTUAL_CONTEXT);
    expect(result.opened).toMatch(/confirm(?:ed|s an) open delivery, new or reused/i);
    expect(result.opened).toMatch(/even with nothing to push/i);
    expect(result.opened).toMatch(/checks running, passed or failed/i);
    expect(result.opened).toMatch(/merge already requested/i);
    expect(result.opened).toMatch(/verified review, passing verification and (?:a )?resolved merge policy/i);
    expect(result.reportedMerged).toMatch(/exact observed merge/i);
    expect(result.reportedMerged).toMatch(/including one performed during this call/i);
    expect(result.reportedMerged).toMatch(/requires no policy or review evidence|no policy or review evidence is required/i);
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
      'Stop at the report. Do not wait for checks, request a merge, merge or change checkout.',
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
    expect(prompt.startsWith('Identify the delivery on GitHub.')).toBe(true);
    expect(prompt).not.toContain('<caller-input>');
  });

  it('gives diagnosis the pinned delivery and exact head even when caller text suggests another revision', () => {
    const state = enumeratePlayerStates(prMachine).find(({ stateId }) => stateId === 'diagnoseChecks')!;
    const context: PrContext = {
      ...ACTUAL_CONTEXT,
      pullRequest: '12',
      pullRequestUrl: 'https://github.com/acme/widgets/pull/12',
      pullRequestRepository: 'github.com/acme/widgets',
      pullRequestBase: 'main',
      deliveryBranch: 'issue-12-fix-retry',
      publishedHead: '0123456789abcdef0123456789abcdef01234567',
      reviewedFixHead: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      mergePolicy: 'repository',
      originalEvaluatedRevision: 'dddddddddddddddddddddddddddddddddddddddd',
      openingReport: 'The original revision passed independent review.\nVerification ran at the exact reviewed revision.',
      repairHistory: [{
        publishedHead: 'dddddddddddddddddddddddddddddddddddddddd',
        diagnosis: 'The first retry check failed.\nThe first repair changed the backoff.',
        finalEvaluatedRevision: '0123456789abcdef0123456789abcdef01234567',
      }],
    };
    const input = state.getInput(context);
    expect(input).toMatchObject({ stateId: 'diagnoseChecks', sourceItem: 'PR-40', role: 'coder' });
    const prompt = composePlayerPrompt(input);
    for (const evidence of [
      context.pullRequestUrl, context.pullRequestRepository, context.pullRequestBase,
      context.deliveryBranch, context.publishedHead, context.repairHistory![0]!.publishedHead,
      ...context.openingReport!.split('\n'),
      'The first retry check failed.', 'The first repair changed the backoff.',
    ]) {
      expect(prompt).toContain(evidence);
    }
    expect(prompt).not.toContain(context.reviewedFixHead);
    expect(prompt).toContain('Choose the simplest remedy that reliably fixes the cause within the original request.');
    expect(prompt).toMatch(/pending|transient/i);
    expect(prompt).toMatch(/prior (?:repair|attempt)/i);
    expect(prompt).toMatch(/external requirement/i);
  });

  it('links both governed Coder states as resumable and the diagnostic report as verbatim', () => {
    expect([..._internal.RESUMABLE_STATE_IDS].sort()).toEqual(['diagnoseChecks', 'openPullRequest']);
    expect([..._internal.VERBATIM_PAYLOAD_FIELDS]).toEqual(['coderOutput']);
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
