// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createActor, fromPromise, waitFor } from 'xstate';

import { prMachine, type PlayerOutput, type PrPlaybookOutput, type ScriptOutput } from './pr.fsm.js';

// PBRT-36 rests on observable declaration evidence in the shipped
// `pr.playbook.d.ts`, not on a structural assignability check (which
// a same-shaped local redefinition would also pass).
const dts = readFileSync(
  fileURLToPath(new URL('./pr.playbook.d.ts', import.meta.url)),
  'utf8',
);

const SHARED_TYPES = [
  'JsonValue',
  'NormalizedError',
  'PlayerCallOptions',
  'PlayerResult',
  'PlayerSessionStore',
  'PlaybookCallRequest',
  'PlaybookCallResult',
  'PlaybookCallStart',
  'PlaybookPendingCall',
  'PlaybookPorts',
  'PlaybookRunResult',
  'PlaybookRuntimeFactory',
  'PlaybookSession',
  'PlaybookState',
  'PlaybookStateValue',
  'PlaybookTraceEvent',
  'PlaybookTraceType',
  'PlaybookRuntime',
];

describe('PR re-exports the shared runtime contract types (PBRT-36)', () => {
  it('imports every contract type from @sublang/playbook/runtime', () => {
    // The linked module re-exports them straight from the shared contract.
    const importStatement = dts.match(
      /(?:import|export) type \{([\s\S]*?)\} from '@sublang\/playbook\/runtime';/,
    )?.[0];
    expect(
      importStatement,
      'no reference to @sublang/playbook/runtime',
    ).toBeDefined();
    for (const name of SHARED_TYPES) {
      expect(importStatement).toContain(name);
    }
  });

  it('declares none of the contract types locally', () => {
    for (const name of SHARED_TYPES) {
      expect(dts).not.toMatch(new RegExp(`\\b(?:interface|type)\\s+${name}\\b`));
    }
  });

  it('re-exports every contract type via one export statement', () => {
    const reexports = [
      ...dts.matchAll(
        /export type \{([^}]*)\}(?: from '@sublang\/playbook\/runtime')?;/g,
      ),
    ].map((match) => match[0]);
    expect(
      reexports.some((statement) =>
        SHARED_TYPES.every((name) => statement.includes(name)),
      ),
      'no export {…} re-exporting every shared contract type',
    ).toBe(true);
  });

  it('declares the script working directory as its one optional option', () => {
    expect(dts).toMatch(
      /export interface PlaybookRuntimeOptions \{\s*readonly "cwd"\?: string;\s*\}/,
    );
  });
});

describe('PR opening result contract', () => {
  const confirmedDelivery = {
    guard: 'opened',
    pullRequest: '12',
    pullRequestUrl: 'https://github.example/acme/widgets/pull/12',
    pullRequestRepository: 'github.example/acme/widgets',
    pullRequestBase: 'main',
    deliveryBranch: 'retry-fix',
    mergePolicy: 'repository',
    publishedHead: '0123456789abcdef0123456789abcdef01234567',
    coderOutput: 'Independent review and verification both passed at the evaluated revision.',
  } as const satisfies PlayerOutput;

  it.each([
    ['pullRequest', ''],
    ['pullRequestUrl', ' '],
    ['pullRequestRepository', 'acme/widgets'],
    ['pullRequestBase', ''],
    ['deliveryBranch', ''],
    ['mergePolicy', 'auto'],
    ['publishedHead', undefined],
    ['coderOutput', undefined],
  ] as const)('parks an opened result with invalid %s before the first wait', async (field, value) => {
    const malformed = { ...confirmedDelivery, [field]: value } as PlayerOutput;
    const machine = prMachine.provide({
      actors: {
        player: fromPromise(async () => malformed),
        script: fromPromise(() => new Promise<ScriptOutput>(() => {})),
      },
    });
    const actor = createActor(machine, { input: {} }).start();
    try {
      actor.send({ type: 'START_PR', callerInput: 'Deliver the reviewed branch.' });
      const settled = await waitFor(actor, (state) => !state.matches('openPullRequest'));
      expect(settled.matches('failed')).toBe(true);
      expect(settled.context.pullRequest).toBeUndefined();
      expect(settled.context.lastError?.message).toContain('did not match an available outcome');
    } finally {
      actor.stop();
    }
  });
});

describe('PR check-failure result contract', () => {
  it('keeps the published reader contract open to historical checksFailed outputs', () => {
    const historical = {
      status: 'not-merged',
      reason: 'checks-failed',
      pullRequest: '12',
      pullRequestUrl: 'https://github.example/acme/widgets/pull/12',
    } as const satisfies PrPlaybookOutput;
    const report = 'The build needs external credentials.\nThe pull request remains open.';
    const current = { ...historical, coderOutput: report } satisfies PrPlaybookOutput;
    const catalog = JSON.parse(readFileSync(
      new URL('../../../slc/workflow-contracts.json', import.meta.url), 'utf8',
    ));
    const checksFailed = catalog.workflows.pr.output.anyOf.find(
      ({ properties }: { properties: { reason?: { const?: string } } }) =>
        properties.reason?.const === historical.reason,
    );
    expect(checksFailed).toMatchObject({
      additionalProperties: false,
      properties: { coderOutput: { type: 'string' } },
    });
    expect(checksFailed.required.sort()).toEqual(Object.keys(historical).sort());
    expect(Object.keys(checksFailed.properties).sort()).toEqual(Object.keys(current).sort());
  });
});
