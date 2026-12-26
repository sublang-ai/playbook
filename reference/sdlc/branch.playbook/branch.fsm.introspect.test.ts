// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import { branchMachine, type BranchContext } from '../../branch/playbooks/branch/branch.playbook/branch.fsm.js';
import {
  enumerateAwaitBossReply,
  enumeratePlayerStates,
  enumerateRequestEvents,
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
    ).toEqual([{ stateId: 'nameBranch', sourceItem: 'branch-1' }]);
    expect(states.map((state) => state.getInput(CONTEXT).role)).toEqual([
      'coder',
    ]);
    expect(states[0]?.getInput(CONTEXT).callerInput).toBe(
      'Fix #12: the retry loop never backs off.',
    );
    expect(states[0]?.transitions.map(({ target }) => target)).toEqual([
      'checkNewBranch',
      'verifyContinuation',
      'refusedByCoder',
      'awaitBossReply',
      'failed',
    ]);
  });

  it('enumerates only the four mechanical script states and their exit routes', () => {
    const states = enumerateScriptStates(branchMachine);
    expect(states.map(({ stateId, sourceItem }) => ({ stateId, sourceItem }))).toEqual([
      { stateId: 'readHead', sourceItem: 'branch-20' },
      { stateId: 'checkNewBranch', sourceItem: 'branch-14' },
      { stateId: 'createBranch', sourceItem: 'branch-15' },
      { stateId: 'verifyContinuation', sourceItem: 'branch-16' },
    ]);
    expect(states.map(({ transitions }) => transitions.map(({ target }) => target))).toEqual([
      ['nameBranch', 'failed', 'failed'],
      ['createBranch', 'newBranchChecksFailed', 'failed'],
      ['branched', 'checkoutUnconfirmed', 'failed'],
      ['continued', 'continuationChecksFailed', 'failed'],
    ]);
  });

  it('takes a request at every parked state, and exposes one resume arm and the malformed-reply failure', () => {
    const entry = { event: 'BOSS_INTENT', target: 'readHead' };
    expect(enumerateRequestEvents(branchMachine)).toEqual({
      ready: entry,
      awaitBossReply: entry,
      failed: entry,
    });
    expect(
      enumerateAwaitBossReply(branchMachine).bossReplyTransitions.map(
        ({ target }) => target,
      ),
    ).toEqual(['nameBranch', 'failed']);
  });
});
