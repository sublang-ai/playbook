// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import {
  devMachine,
  renderDiscussionExchange,
  type DevContext,
  type PlayerInput,
} from '../../dev/playbooks/dev/dev.playbook/dev.fsm.js';
import { enumeratePlayerStates } from './dev.fsm.introspect.js';
import { _internal } from '../../dev/playbooks/dev/dev.playbook/dev.playbook.js';

const promptIdentity = (roleId: string): string => roleId;
const composePlayerPrompt = (input: PlayerInput, resuming?: boolean): string =>
  _internal.composePlayerPrompt(input, promptIdentity, resuming);

const ACTUAL_CONTEXT: DevContext = {
  runResults: 'tests passed',
  developmentRequest: 'Plan the request.',
  discussionContext: renderDiscussionExchange('Narrow or broad?', 'Narrow.'),
};

function planInput(overrides: Partial<PlayerInput> = {}): PlayerInput {
  return {
    stateId: 'planAnalysis',
    role: 'analyst',
    sourceItem: 'DEV-1',
    prompt: [
      'Plan which playbooks run for this request.',
      '',
      '> Original request: <development-request>',
      '> Prior discussion: <discussion-context>',
      '> Run results: <run-results>',
    ].join('\n'),
    result: { code: 'done' },
    developmentRequest: 'line one\nline two',
    discussionContext: 'Analyst question: Which?\nBoss reply: The first.',
    runResults: 'test one\ntest two',
    ...overrides,
  };
}

describe('DEV player prompt composition', () => {
  it.each([undefined, false, true])('exposes the runtime composer arguments (resuming=%s)', (resuming) => {
    const input = planInput({
      pendingBossQuestion: {
        questionId: 'planAnalysis',
        resumeStateId: 'planAnalysis',
        sourceItem: 'DEV-1',
        asker: { kind: 'role', roleId: 'analyst' },
        question: 'Which exact scope?',
      },
      bossReply: 'Use the narrow scope.',
    });
    const body = composePlayerPrompt(planInput());
    const identity = (): string => { throw new Error('DEV does not request role identity'); };
    const prompt = resuming === undefined
      ? _internal.composePlayerPrompt(input, identity)
      : _internal.composePlayerPrompt(input, identity, resuming);
    expect(prompt).toBe([
      'Continue the same task using Boss’s reply below.',
      ...(resuming === true ? [] : ['Your previous question:\nWhich exact scope?']),
      'Boss reply:\nUse the narrow scope.',
      body,
    ].join('\n\n'));
  });

  it('forbids repository changes in the authored planning prompt', () => {
    for (const state of enumeratePlayerStates(devMachine)) {
      const input = state.getInput(ACTUAL_CONTEXT);
      expect(input.prompt).toContain(
        'Do not change files or commit while planning or discussing the request.',
      );
      expect(composePlayerPrompt(input)).toContain(
        'Do not change files or commit while planning or discussing the request.',
      );
    }
  });

  // playbook-38, playbook-52, playbook-53: Analyst resolves routing and leaves
  // decisions and implementation to the playbooks it selects.
  it.each([
    {
      rule: 'design determines whether DECIDE is needed',
      clauses: [
        'For authorized work, choose CODE if existing decisions and spec items settle the design.',
        'Choose DECIDE then CODE if the work depends on an open or contradicted design decision.',
        'The size of the change does not determine the path.',
        'Leave design choices to DECIDE and implementation choices to CODE.',
      ],
    },
    {
      rule: 'a remote makes PR delivery the default for authorized work',
      clauses: [
        'Use `code via pull request` or `decide then code via pull request` by default when the repository has a remote, including when the request names no issue and says nothing about publication.',
        'Use `code` or `decide then code` only when Boss requests local work or the repository has no remote.',
      ],
    },
    {
      rule: 'destination, default base, and access are checked read-only',
      clauses: [
        'A PR path prepares a delivery branch, opens or reuses its matching pull request and merges on green.',
        'Plan a new branch by default.',
        'Only when Boss explicitly asks to continue on a named existing branch, carry that request and the exact branch name in the plan.',
        'A branch mention or the current checkout alone does not authorize reuse.',
        'If Boss asks to hold the merge or update an existing PR that this route cannot deliver, ask which route is authorized before branch preparation.',
        'For PR delivery, resolve the GitHub repository and its default base read-only. Check access and which commits the PR would publish from the current HEAD.',
        'If the destination is ambiguous, the remote is unsupported, the default base or local HEAD is missing, or access is unavailable, name the obstacle and ask which viable route Boss wants.',
        'If publication would include pre-existing commits outside the request, identify those commits and ask whether to include them or take another route.',
        'On either branch path, earlier commits within scope need no additional authorization.',
      ],
    },
    {
      rule: 'inspection is limited to routing and includes named issue comments',
      clauses: [
        'Read the specs and inspect the repository only as far as the routing choice requires.',
        'If the request names a GitHub issue, read the issue and its comments with `gh issue view --comments` and the issue number.',
      ],
    },
    {
      rule: 'the ten-line planning note states the path, scope, reason, and relevant issue facts',
      clauses: [
        'Give the chosen path and a planning note of at most ten lines.',
        'Name the decisions and spec items that settle the work or the open point DECIDE must settle, the scope, the delivery destination (GitHub repository and default base) or reason for local work, and any facts from a named issue and its comments the playbooks need.',
        'Leave design, proposals, implementation instructions and file-level findings to the called playbooks.',
      ],
    },
    {
      rule: 'one question settles routing or authorization',
      clauses: [
        'Ask one short question only when the answer determines the workflow path, delivery destination, authorized scope of commits, or whether Boss wants work.',
        'State the alternatives and any obstacle.',
        'A question or exploratory discussion alone authorizes no repository work.',
        'Choose `discussion complete` only after a Boss reply settles that no repository work should follow.',
        'A reply that chooses a path asks Boss nothing. A reply that asks Boss chooses no path.',
      ],
    },
  ])('requires that $rule', ({ clauses }) => {
    for (const state of enumeratePlayerStates(devMachine)) {
      const input = state.getInput(ACTUAL_CONTEXT);
      const prompt = composePlayerPrompt(input);
      for (const clause of clauses) {
        expect(input.prompt).toContain(clause);
        expect(prompt).toContain(clause);
      }
    }
  });

  it('keeps every line of relayed values inside Markdown quotes', () => {
    expect(composePlayerPrompt(planInput())).toBe(
      [
        'Plan which playbooks run for this request.',
        '',
        '> Original request: line one',
        '> line two',
        '> Prior discussion: Analyst question: Which?',
        '> Boss reply: The first.',
        '> Run results: test one',
        '> test two',
      ].join('\n'),
    );
  });

  it('omits the optional relays when no value exists yet', () => {
    const prompt = composePlayerPrompt(
      planInput({ discussionContext: '', runResults: '' }),
    );
    expect(prompt).not.toContain('<discussion-context>');
    expect(prompt).not.toContain('<run-results>');
    expect(prompt).not.toContain('\n> \n');
    expect(prompt).toContain(
      'Plan which playbooks run for this request.\n\n> Original request: line one\n> line two',
    );
  });

  it('feeds the machine-tracked discussion context into the relay', () => {
    const state = enumeratePlayerStates(devMachine)[0]!;
    const input = state.getInput(ACTUAL_CONTEXT);
    expect(input.discussionContext).toBe(ACTUAL_CONTEXT.discussionContext);
    // The composed prompt is exactly the authored DEV-1 body (equal to its
    // GEARS item, per the gears-fsm suite) in its prefix layout (DR-065):
    // every instruction line first, then the three quoted relays, each
    // placeholder bound to its own field and every continuation line of a
    // multiline value kept inside the quote.
    const values: Record<string, string> = {
      '<development-request>': 'Plan the request.',
      '<discussion-context>': 'Analyst question: Narrow or broad?\nBoss reply: Narrow.',
      '<run-results>': 'tests passed',
    };
    const expected = input.prompt
      .split('\n')
      .map((line) =>
        line.replace(/<[a-z-]+>/g, (token) =>
          values[token]!.replaceAll('\n', '\n> '),
        ),
      )
      .join('\n');
    expect(composePlayerPrompt(input)).toBe(expected);
    expect(expected.endsWith(
      '\n\n> Original request: Plan the request.\n> Prior discussion: Analyst question: Narrow or broad?\n> Boss reply: Narrow.\n> Run results: tests passed',
    )).toBe(true);
    expect(expected.startsWith(
      'Plan which playbooks run for this request. The called playbooks do the work.\n'
        + 'The original request is both the goal and the limit. The plan and its note add no work to it.\n',
    )).toBe(true);
  });

  it('prepends the universal continuation before authored content', () => {
    const prompt = composePlayerPrompt(
      planInput({
        pendingBossQuestion: {
          questionId: 'planAnalysis',
          resumeStateId: 'planAnalysis',
          sourceItem: 'DEV-1',
          asker: { kind: 'role', roleId: 'analyst' },
          question: 'Which scope?',
        },
        bossReply: 'Use the narrow scope.',
      }),
    );
    expect(prompt).toMatch(
      /^Continue the same task[\s\S]*Your previous question:\nWhich scope\?\n\nBoss reply:\nUse the narrow scope\.\n\nPlan which playbooks run for this request\.\n\n> Original request: line one/,
    );
  });
});
