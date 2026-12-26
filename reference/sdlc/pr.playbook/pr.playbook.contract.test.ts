// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createActor, fromPromise, waitFor } from 'xstate';

import { prMachine, type PlayerOutput, type ScriptOutput } from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import { stateOf } from '../code.playbook/test-support/machine-items.js';

// PBRT-36 rests on observable declaration evidence in the shipped
// `pr.playbook.d.ts`, not on a structural assignability check (which
// a same-shaped local redefinition would also pass).
const dts = readFileSync(
  fileURLToPath(new URL('../../pr/playbooks/pr/pr.playbook/pr.playbook.d.ts', import.meta.url)),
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
    const declarations = dts.matchAll(
      /(?:import|export) type \{([^}]*)\} from '@sublang\/playbook\/runtime';/g,
    );
    const runtimeTypes = [...declarations].flatMap(([, names]) =>
      names.split(',').map(name => name.trim()),
    );
    for (const name of SHARED_TYPES) {
      expect(runtimeTypes).toContain(name);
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
    ].map(([, names]) => names.split(',').map(name => name.trim()));
    expect(
      reexports.some((statement) =>
        SHARED_TYPES.every((name) => statement.includes(name)),
      ),
      'no export {…} re-exporting every shared contract type',
    ).toBe(true);
  });
});

describe('PR opening result contract', () => {
  const HEAD = 'c'.repeat(40);
  const confirmedDelivery = {
    guard: 'opened',
    pullRequest: '12',
    pullRequestUrl: 'https://github.example/acme/widgets/pull/12',
    pullRequestRepository: 'github.example/acme/widgets',
    pullRequestBase: 'main',
    deliveryBranch: 'retry-fix',
    mergePolicy: 'repository',
    coderOutput: 'Independent review and verification both passed at the evaluated revision.',
  } as const satisfies PlayerOutput;

  const invalidPins = [
    ['pullRequest', ''],
    ['pullRequestUrl', ' '],
    ['pullRequestRepository', 'acme/widgets'],
    ['pullRequestRepository', 'github.com/acme/'],
    ['pullRequestRepository', 'github.com/a cme/widgets'],
    ['pullRequestBase', ''],
    ['deliveryBranch', ''],
    ['coderOutput', undefined],
  ] as const;
  const { mergePolicy: _policy, ...pins } = confirmedDelivery;
  it.each([
    ...invalidPins.map(([field, value]) => ({ guard: 'opened', field, value })),
    ...invalidPins.map(([field, value]) => ({ guard: 'reportedMerged', field, value })),
    { guard: 'opened', field: 'mergePolicy', value: 'auto' },
    // PR read the head itself; it is never the report's to state.
    { guard: 'opened', field: 'publishedHead', value: '0123456789abcdef0123456789abcdef01234567' },
  ])('rejects $guard with invalid $field before any later step ($value)', async ({ guard, field, value }) => {
    const malformed = {
      ...(guard === 'opened' ? confirmedDelivery : pins), guard, [field]: value,
    } as PlayerOutput;
    const machine = prMachine.provide({
      actors: {
        player: fromPromise(async () => malformed),
        script: fromPromise(async (): Promise<ScriptOutput> => ({ guard: 'headRead', exitStatus: 0, stdout: HEAD })),
      },
    });
    const actor = createActor(machine, { input: {} }).start();
    try {
      const initial = actor.getSnapshot().context;
      actor.send({ type: 'BOSS_INTENT', bossIntent: 'Deliver the reviewed branch.' });
      const passed: unknown[] = [];
      actor.subscribe(({ value }) => passed.push(value));
      const settled = await waitFor(actor, (state) => state.hasTag('playbook.parked'));
      expect(passed.at(-2)).toBe(stateOf(prMachine, 'pr-1'));
      expect(settled.matches('failed')).toBe(true);
      for (const key of ['pullRequest', 'pullRequestUrl', 'pullRequestRepository', 'pullRequestBase',
        'deliveryBranch', 'mergePolicy', 'mergeAction'] as const) {
        expect(settled.context[key]).toBe(initial[key]);
      }
      expect(settled.context.publishedHead).toBe(HEAD);
      expect(settled.context.lastError).toMatchObject({ message: expect.stringMatching(/\S/) });
    } finally {
      actor.stop();
    }
  });
});

describe('PR check-failure result contract', () => {
  it('declares coderOutput optional, so that historical checksFailed outputs stay readable', () => {
    const declared = readFileSync(
      new URL('../../pr/playbooks/pr/pr.playbook/pr.fsm.d.ts', import.meta.url), 'utf8',
    );
    expect(declared).toMatch(/reason: 'checks-failed';[^}]*\bcoderOutput\?: string;/);
  });
});
