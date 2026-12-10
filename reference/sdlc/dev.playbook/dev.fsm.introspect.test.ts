// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';

import {
  devMachine,
  renderDiscussionExchange,
  type DevContext,
} from './dev.fsm.js';
import {
  enumerateAwaitBossReply,
  enumerateNestedPlaybookStates,
  enumeratePlayerStates,
  enumerateRootEvents,
} from './dev.fsm.introspect.js';

const DECIDE_COMMIT = '1'.repeat(40);
const DESIGN_REVISION = '2'.repeat(64);
const CODE_COMMIT = '3'.repeat(40);
const IMPLEMENTATION_REVISION = '4'.repeat(64);
const BASE_REVISION = '5'.repeat(40);

const CONTEXT: DevContext = {
  runResults: 'unit tests passed',
  developmentRequest: 'Plan the request.',
  discussionContext: renderDiscussionExchange('Narrow or broad?', 'Narrow.'),
  planningResult: 'Proceed with code.',
  decideCommit: DECIDE_COMMIT,
  evaluatedRevision: DESIGN_REVISION,
  pullRequestPath: 'code',
  branch: 'issue-12-flaky-retry',
  baseRevision: BASE_REVISION,
  issueSummary: 'Issue #12: the retry loops forever.',
  lastCodeCommit: CODE_COMMIT,
  finalEvaluatedRevision: IMPLEMENTATION_REVISION,
};

describe('DEV FSM introspection', () => {
  it('enumerates the one Analyst state with exact GEARS identity', () => {
    const states = enumeratePlayerStates(devMachine);
    expect(
      states.map(({ stateId, sourceItem }) => ({ stateId, sourceItem })),
    ).toEqual([{ stateId: 'planAnalysis', sourceItem: 'DEV-1' }]);
    expect(states.map((state) => state.getInput(CONTEXT).role)).toEqual([
      'analyst',
    ]);
  });

  it('enumerates the five literal child calls and their exact inputs', () => {
    const states = enumerateNestedPlaybookStates(devMachine);
    expect(
      states.map(({ stateId, sourceItem }) => ({ stateId, sourceItem })),
    ).toEqual([
      { stateId: 'createBranch', sourceItem: 'DEV-5' },
      { stateId: 'callCode', sourceItem: 'DEV-2' },
      { stateId: 'callDecide', sourceItem: 'DEV-3' },
      { stateId: 'callCodeAfterDecide', sourceItem: 'DEV-4' },
      { stateId: 'openPullRequest', sourceItem: 'DEV-6' },
    ]);
    const planningRelay =
      '> Original request: Plan the request.\n' +
      '> Prior discussion: Analyst question: Narrow or broad?\n' +
      '> Boss reply: Narrow.\n' +
      '> Planning result: Proceed with code.';
    const scope = '> Delivery scope: The entire authorized change. For this pull request, include the full change ' +
      'from the merge base with the planned target through the candidate, including authorized commits already ' +
      `present at branch creation (${BASE_REVISION}).`;
    const designScope = `${scope} Include the decision commit ${DECIDE_COMMIT} and its review fixes through ${DESIGN_REVISION}.`;
    const requirements = [
      '> Implementation requirement: Create or continue an IR for this change, even for a single task.',
      '> Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.',
    ];
    expect(states.map((state) => state.getInput(state.stateId === 'callCode'
      ? { ...CONTEXT, decideCommit: undefined, evaluatedRevision: undefined }
      : CONTEXT))).toEqual([
      {
        stateId: 'createBranch',
        sourceItem: 'DEV-5',
        playbookId: 'branch',
        text: planningRelay,
      },
      {
        stateId: 'callCode',
        sourceItem: 'DEV-2',
        playbookId: 'code',
        text: [planningRelay, scope, ...requirements].join('\n'),
      },
      {
        stateId: 'callDecide',
        sourceItem: 'DEV-3',
        playbookId: 'decide',
        text: [
          planningRelay,
          '> Use: The decision will guide implementation. Corrections whose intent is already settled can go in the first implementation task. A missing, wrong or contradictory decision blocks implementation.',
        ].join('\n'),
      },
      {
        stateId: 'callCodeAfterDecide',
        sourceItem: 'DEV-4',
        playbookId: 'code',
        text: [
          planningRelay,
          `> DECIDE commit: ${DECIDE_COMMIT}`,
          `> Evaluated revision: ${DESIGN_REVISION}`,
          '> Design corrections: If a design report accompanies this request, record every remaining correction in the IR and settle it in the first implementation task. Require independent verification of the corrections at that commit and at the final evaluated revision.',
          designScope,
          ...requirements,
        ].join('\n'),
      },
      {
        stateId: 'openPullRequest',
        sourceItem: 'DEV-6',
        playbookId: 'pr',
        text: [
          '> Original request: Plan the request.',
          '> Prior discussion: Analyst question: Narrow or broad?',
          '> Boss reply: Narrow.',
          '> Planning result: Proceed with code.',
          '> Issue summary: Issue #12: the retry loops forever.',
          '> Branch: issue-12-flaky-retry',
          `> Base revision: ${BASE_REVISION}`,
          designScope,
          `> CODE commit: ${CODE_COMMIT}`,
          '> CODE review: passed',
          `> Evaluated revision: ${IMPLEMENTATION_REVISION}`,
        ].join('\n'),
      },
    ]);
  });

  it('exposes one entry, empty-reply failure, and one resume arm', () => {
    expect(enumerateRootEvents(devMachine)).toEqual({
      startDev: { target: 'planAnalysis' },
    });
    expect(
      enumerateAwaitBossReply(devMachine).bossReplyTransitions.map(
        ({ target }) => target,
      ),
    ).toEqual(['failed', 'planAnalysis']);
  });
});
