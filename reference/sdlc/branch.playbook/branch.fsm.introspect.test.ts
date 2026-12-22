// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import { branchMachine, type BranchContext } from '../../branch/playbooks/branch/branch.playbook/branch.fsm.js';
import {
  enumerateAwaitBossReply,
  enumeratePlayerStates,
  enumerateRootEvents,
  enumerateScriptStates,
} from './branch.fsm.introspect.js';

const CONTEXT: BranchContext = {
  callerInput: 'Fix #12: the retry loop never backs off.',
  branch: 'issue-12-fix-retry',
  baseRevision: '1111111111111111111111111111111111111111',
  issueSummary: 'Issue #12 asks for exponential backoff with jitter.',
};

describe('BRANCH FSM introspection', () => {
  it('enumerates the one Coder state with exact GEARS identity', () => {
    const states = enumeratePlayerStates(branchMachine);
    expect(
      states.map(({ stateId, sourceItem }) => ({ stateId, sourceItem })),
    ).toEqual([{ stateId: 'createBranch', sourceItem: 'BRANCH-1' }]);
    expect(states.map((state) => state.getInput(CONTEXT).role)).toEqual([
      'coder',
    ]);
    expect(states[0]?.getInput(CONTEXT).callerInput).toBe(
      'Fix #12: the retry loop never backs off.',
    );
    expect(states[0]?.transitions.map(({ target }) => target)).toEqual([
      'checkNewBranch',
      'checkContinuation',
      'refused',
      'awaitBossReply',
      'failed',
    ]);
  });

  it('enumerates only the three mechanical script states and their exit routes', () => {
    const states = enumerateScriptStates(branchMachine);
    expect(states.map(({ stateId, sourceItem }) => ({ stateId, sourceItem }))).toEqual([
      { stateId: 'checkNewBranch', sourceItem: 'BRANCH-14' },
      { stateId: 'switchNewBranch', sourceItem: 'BRANCH-15' },
      { stateId: 'checkContinuation', sourceItem: 'BRANCH-16' },
    ]);
    expect(states.map(({ transitions }) => transitions.map(({ target }) => target))).toEqual([
      ['switchNewBranch', 'checksRefused', 'failed'],
      ['branched', 'checkoutUnconfirmed', 'failed'],
      ['continued', 'checksRefused', 'failed'],
    ]);
  });

  it('exposes one entry, one resume arm, and the malformed-reply failure', () => {
    expect(enumerateRootEvents(branchMachine)).toEqual({
      startBranch: { target: 'createBranch' },
    });
    expect(
      enumerateAwaitBossReply(branchMachine).bossReplyTransitions.map(
        ({ target }) => target,
      ),
    ).toEqual(['createBranch', 'failed']);
  });
});
