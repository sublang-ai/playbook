// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import { prMachine, type PrContext } from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import {
  enumerateAwaitBossReply,
  enumerateNestedPlaybookStates,
  enumeratePlayerStates,
  enumerateRootEvents,
  enumerateScriptStates,
} from './pr.fsm.introspect.js';

const CONTEXT = {
  repairHistory: [],
  openingReport: 'Reviewed and verified the proposed delivery.',
  originalEvaluatedRevision: '0123456789abcdef0123456789abcdef01234567',
  callerInput: 'Deliver the reviewed branch for issue #12.\nBranch: issue-12-fix-retry',
  pullRequest: '12',
  pullRequestUrl: 'https://github.com/acme/widgets/pull/12',
  pullRequestRepository: 'github.com/acme/widgets',
  pullRequestBase: 'main',
  deliveryBranch: 'issue-12-fix-retry',
  publishedHead: '0123456789abcdef0123456789abcdef01234567',
  reviewedFixHead: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  mergePolicy: 'repository',
  mergeAction: 'confirm-only',
  diagnosis: 'The retry test fails. Correct the retry delay in the repository.',
} as const satisfies PrContext;

describe('PR FSM introspection', () => {
  it('enumerates the publication and diagnosis Coder states with exact GEARS identities', () => {
    const states = enumeratePlayerStates(prMachine);
    expect(
      states.map(({ stateId, sourceItem }) => ({ stateId, sourceItem })),
    ).toEqual([
      { stateId: 'openPullRequest', sourceItem: 'PR-1' },
      { stateId: 'diagnoseChecks', sourceItem: 'PR-40' },
    ]);
    expect(states.map((state) => state.getInput(CONTEXT).role)).toEqual([
      'coder',
      'coder',
    ]);
    expect(states[0]?.getInput(CONTEXT).callerInput).toBe(CONTEXT.callerInput);
  });

  it('enumerates the one literal code call with the original request and diagnosed head', () => {
    const states = enumerateNestedPlaybookStates(prMachine);
    expect(
      states.map(({ stateId, sourceItem }) => ({ stateId, sourceItem })),
    ).toEqual([{ stateId: 'fixChecks', sourceItem: 'PR-3' }]);
    const input = states[0]!.getInput(CONTEXT);
    expect(input).toMatchObject({ stateId: 'fixChecks', sourceItem: 'PR-3', playbookId: 'code' });
    for (const relayed of [
      CONTEXT.callerInput.split('\n')[0], CONTEXT.openingReport, CONTEXT.deliveryBranch, CONTEXT.pullRequestUrl,
      CONTEXT.publishedHead, CONTEXT.diagnosis,
    ]) {
      expect(input.text).toContain(relayed);
    }
  });

  it('enumerates the five script states in workflow order with their bound commands', () => {
    const states = enumerateScriptStates(prMachine);
    expect(
      states.map(({ stateId, sourceItem }) => ({ stateId, sourceItem })),
    ).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2' },
      { stateId: 'publishFix', sourceItem: 'PR-4' },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5' },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6' },
      { stateId: 'updateLocalDefault', sourceItem: 'PR-7' },
    ]);
    const inputs = states.map((state) => state.getInput(CONTEXT));
    for (const input of inputs) {
      expect(Object.keys(input).sort()).toEqual([
        'command',
        'result',
        'sourceItem',
        'stateId',
      ]);
      expect(Object.keys(input.result)).toHaveLength(2);
      expect(input.command).not.toMatch(/<[A-Za-z_$#][A-Za-z0-9_$#-]*>/);
    }
    // Both waits bind the confirmed OID even when a different candidate is present.
    expect(inputs[0]?.command).toBe(inputs[2]?.command);
    const deliveryArguments =
      "' -- '12' 'https://github.com/acme/widgets/pull/12' 'github.com/acme/widgets' 'main' 'issue-12-fix-retry' '0123456789abcdef0123456789abcdef01234567'";
    for (const wait of [inputs[0], inputs[2]]) {
      expect(wait?.command.split('\n').at(-1)).toBe(`${deliveryArguments} '${CONTEXT.mergePolicy}'`);
    }
    expect(Object.keys(inputs[0]!.result)).toEqual([
      'checksPassed',
      'checksFailed',
    ]);
    expect(Object.keys(inputs[2]!.result)).toEqual(Object.keys(inputs[0]!.result));
    expect(inputs[1]?.command.split('\n').at(-1)).toContain(`'${CONTEXT.reviewedFixHead}'`);
    expect(inputs[3]?.command.split('\n').at(-1)).toBe(`${deliveryArguments} '${CONTEXT.mergeAction}'`);
    expect(inputs[4]?.command.split('\n').at(-1)).toBe(deliveryArguments);
    expect(Object.keys(inputs[3]!.result)).toEqual(['merged', 'mergeRefused']);
    expect(Object.keys(inputs[4]!.result)).toEqual(['localDefaultUpdated', 'localDefaultNotUpdated']);
    // A script input is ungoverned and agent-free: it carries no prompt and no role.
    expect(inputs.every((input) => !('prompt' in input) && !('role' in input))).toBe(true);
  });

  it('exposes one entry, empty-reply failure, and both governed resume arms', () => {
    expect(enumerateRootEvents(prMachine)).toEqual({
      startPr: { target: 'openPullRequest' },
    });
    expect(
      enumerateAwaitBossReply(prMachine).bossReplyTransitions.map(
        ({ target }) => target,
      ).sort(),
    ).toEqual(['diagnoseChecks', 'failed', 'openPullRequest']);
  });
});
