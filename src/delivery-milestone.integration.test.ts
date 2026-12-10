// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { assign, createMachine } from 'xstate';

import type { PlaybookCallResult, PlaybookPorts, PlaybookSession } from './runtime.js';
import {
  createXStatePlaybookRuntime,
  emptyPlaybookEffectLedger,
  RUNTIME_ABI,
} from './xstate-runtime.js';

const meta = (stateId: string) => ({
  playbook: { stateId, description: `${stateId} state` },
});
const spec = {
  compat: { artifactSchema: 3 as const, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
};
const unexpectedCall = async (): Promise<never> => {
  throw new Error('Unexpected host call in delivery fixture');
};
const construction = {
  configuredOptions: {},
  hostCapabilities: {
    effectLedger: { snapshot: emptyPlaybookEffectLedger, writeAhead: unexpectedCall },
    repository: { runExclusive: unexpectedCall, runDeferred: unexpectedCall },
  },
};
const makeSession = (overrides: Partial<PlaybookPorts> = {}): PlaybookSession => {
  const sessionId = randomUUID();
  return {
    sessionId,
    rootSessionId: sessionId,
    depth: 0,
    playbookId: 'delivery-fixture',
    ports: {
      callCaptain: unexpectedCall,
      callJudge: unexpectedCall,
      callPlayer: unexpectedCall,
      callPlaybook: unexpectedCall,
      emitStatus: async () => {},
      emitTelemetry: async () => {},
      ...overrides,
    },
  };
};
const turn = () => ({ text: 'Deliver the fixture', signal: new AbortController().signal });

const confirmedHead = 'a'.repeat(40);
const forgedHead = 'f'.repeat(40);

function scriptDeclaration() {
  return {
    type: 'playbook.deliveryMilestone',
    params: {
      key: 'verified',
      meaning: 'The pinned revision was verified.',
      complete: true,
      identifiers: [{ name: 'revision', from: 'context', path: ['selected', 'head'] }],
      scriptExit: 0,
    },
  };
}

function scriptFactory({
  command = 'exit 0',
  pinnedHead = confirmedHead,
  declaration = scriptDeclaration(),
  placement = 'done',
  guarded = true,
  actor = 'script',
  followups = [],
}: {
  command?: string;
  pinnedHead?: unknown;
  declaration?: { type: string; params: unknown } | null;
  placement?: 'entry' | 'done' | 'error';
  guarded?: boolean;
  actor?: 'script' | 'captain';
  followups?: readonly {
    pinnedHead: string;
    declaration: ReturnType<typeof scriptDeclaration>;
  }[];
} = {}) {
  const actions = declaration === null ? [] : [declaration];
  const attempts = [{ pinnedHead, declaration }, ...followups];
  const machine = createMachine({
    id: 'delivery-script',
    initial: 'ready',
    context: {
      attempt: 0,
      selected: {} as { head?: unknown },
      lastError: undefined as unknown,
    },
    states: {
      ready: {
        meta: meta('ready'),
        tags: ['playbook.parked'],
        ...(placement === 'entry' ? { entry: actions } : {}),
        on: { START: 'verify' },
      },
      verify: {
        meta: meta('verify'),
        tags: ['playbook.busy'],
        invoke: {
          src: actor,
          input: {
            stateId: 'verify',
            sourceItem: 'FIXTURE-1',
            command,
            prompt: 'Verify the selected revision.',
            result: { verified: 'The command exited zero.', failed: 'The command exited nonzero.' },
          },
          onDone: [
            ...attempts.map(({ declaration }, attempt) => ({
              ...(guarded ? { guard: ({ context, event }: {
                context: { attempt: number };
                event: { output: unknown };
              }) => {
                const result = event.output as { guard: string; exitStatus: number };
                return context.attempt === attempt && result.guard === 'verified' && result.exitStatus === 0;
              } } : {}),
              target: 'verified',
              actions: [
                ...(placement === 'done' && declaration !== null ? [declaration] : []),
                'selectHead',
              ],
            })),
            { target: 'failed', actions: assign({ lastError: () => new Error('nonzero exit') }) },
          ],
          onError: {
            target: 'failed',
            actions: [
              ...(placement === 'error' ? actions : []),
              assign({ lastError: ({ event }) => event.error }),
            ],
          },
        },
      },
      verified: {
        meta: meta('verified'),
        tags: ['playbook.parked'],
        ...(followups.length ? {
          on: {
            PROVE_NEXT: {
              target: 'verify',
              actions: 'advanceAttempt',
            },
          },
        } : {}),
      },
      failed: { meta: meta('failed'), tags: ['playbook.parked'] },
    },
  }, {
    actions: {
      'playbook.deliveryMilestone': () => undefined,
      advanceAttempt: assign({ attempt: ({ context }) => context.attempt + 1 }),
      selectHead: assign({
        selected: ({ context }) => {
          const head = attempts[context.attempt]!.pinnedHead;
          return head === null ? {} : { head };
        },
      }),
    },
  });
  return createXStatePlaybookRuntime(machine, {
    ...spec,
    entryEvent: { type: 'START', textField: 'task' },
    ...(followups.length ? { classifyBossText: async () => ({ type: 'PROVE_NEXT' }) } : {}),
  });
}

describe('script delivery milestones', () => {
  it('captures the assigned context pin on zero exit and round-trips a milestone-only position', async () => {
    const declaration = scriptDeclaration();
    const factory = scriptFactory({ command: `printf '%s\\n' '${forgedHead}'`, declaration });
    // Factory construction takes ownership of the declarative data.
    declaration.params.key = 'forged';
    declaration.params.identifiers[0]!.path[1] = 'other';
    const runtime = factory(construction);
    const session = makeSession();
    await runtime.init(session);
    try {
      await expect(runtime.handleBossInput(turn())).resolves.toMatchObject({
        outcome: 'quiescent',
        state: { stateId: 'verified' },
      });
      const snapshot = JSON.parse(JSON.stringify(runtime.exportSnapshot!()));
      const expected = {
        scopeId: expect.any(String),
        milestones: [{
          key: 'delivery-fixture/verified',
          meaning: 'The pinned revision was verified.',
          complete: true,
          identifiers: [{ name: 'revision', value: confirmedHead }],
        }],
        boundaryIds: [],
      };
      expect(snapshot.delivery).toEqual(expected);
      expect(runtime.describe!().delivery).toEqual({ record: snapshot.delivery });

      const freshSession = makeSession();
      for (const mode of ['restore', 'adopt'] as const) {
        const reopened = factory(construction);
        try {
          if (mode === 'restore') await reopened.restore!(session, snapshot);
          else await reopened.adopt!(freshSession, snapshot, {
            sourceSessionId: session.sessionId,
            sourceGenerationId: session.rootSessionId,
          });
          expect(reopened.describeDelivery!()).toEqual({ record: snapshot.delivery });
          expect(reopened.exportSnapshot!()!.delivery).toEqual(snapshot.delivery);
        } finally {
          await reopened.dispose();
        }
      }
    } finally {
      await runtime.dispose();
    }
  });

  it.each([
    { name: 'a missing pin and forged stdout', pinnedHead: null, exit: 0, state: 'verified' },
    { name: 'a blank pin and forged stdout', pinnedHead: '   ', exit: 0, state: 'verified' },
    { name: 'a numeric pin and forged stdout', pinnedHead: 42, exit: 0, state: 'verified' },
    { name: 'a nonzero exit with a valid pin', pinnedHead: confirmedHead, exit: 3, state: 'failed' },
  ])('withholds proof after $name', async ({ pinnedHead, exit, state }) => {
    const runtime = scriptFactory({
      command: `printf '%s\\n' '${forgedHead}'; exit ${exit}`,
      pinnedHead,
    })(construction);
    const emitTelemetry = vi.fn<PlaybookPorts['emitTelemetry']>(async () => {});
    await runtime.init(makeSession({ emitTelemetry }));
    try {
      const run = await runtime.handleBossInput(turn());
      expect(run).toMatchObject({ state: { stateId: state } });
      expect(emitTelemetry).toHaveBeenCalledWith(expect.objectContaining({
        topic: 'playbook.script',
        payload: expect.objectContaining({ output: `${forgedHead}\n`, exitStatus: exit }),
      }));
      expect(runtime.describeDelivery!().record).toMatchObject({ milestones: [], boundaryIds: [] });
      expect(runtime.exportSnapshot!()).not.toHaveProperty('delivery');
    } finally {
      await runtime.dispose();
    }
  });

  it('withholds proof when the real script exits zero but aborts before delivering its result', async () => {
    const controller = new AbortController();
    const abortReason = new Error('Boss aborted at the script boundary');
    const emitStatus = vi.fn<PlaybookPorts['emitStatus']>(async (message) => {
      if (message === 'Executed script for verify (exit 0).') {
        controller.abort(abortReason);
        throw abortReason;
      }
    });
    const runtime = scriptFactory()(construction);
    await runtime.init(makeSession({ emitStatus }));
    try {
      await expect(runtime.handleBossInput({ ...turn(), signal: controller.signal }))
        .resolves.toMatchObject({ outcome: 'aborted', state: { stateId: 'failed' } });
      expect(emitStatus.mock.calls.map(([message]) => message))
        .toContain('Executed script for verify (exit 0).');
      expect(runtime.describeDelivery!().record).toMatchObject({ milestones: [], boundaryIds: [] });
      expect(runtime.exportSnapshot!()).not.toHaveProperty('delivery');
    } finally {
      await runtime.dispose();
    }
  });

  it('allows a script-only artifact to omit the optional delivery capability', async () => {
    const runtime = scriptFactory({ declaration: null })(construction);
    await runtime.init(makeSession());
    try {
      await expect(runtime.handleBossInput(turn())).resolves.toMatchObject({ outcome: 'quiescent' });
      if (runtime.describeDelivery === undefined) {
        expect(runtime.describe!()).not.toHaveProperty('delivery');
      } else {
        expect(runtime.describeDelivery().record).toMatchObject({ milestones: [], boundaryIds: [] });
      }
      expect(runtime.exportSnapshot!()).not.toHaveProperty('delivery');
    } finally {
      await runtime.dispose();
    }
  });

  it('moves a replacement to the end and preserves a complete milestone against weaker or conflicting proof', async () => {
    const milestone = (key: string, complete: boolean) => {
      const action = scriptDeclaration();
      return { ...action, params: { ...action.params, key, complete } };
    };
    const repairedHead = 'b'.repeat(40);
    const runtime = scriptFactory({
      declaration: milestone('verified', false),
      followups: [
        { pinnedHead: confirmedHead, declaration: milestone('checked', false) },
        { pinnedHead: repairedHead, declaration: milestone('verified', false) },
        { pinnedHead: repairedHead, declaration: milestone('verified', true) },
        { pinnedHead: confirmedHead, declaration: milestone('verified', false) },
        { pinnedHead: confirmedHead, declaration: milestone('verified', true) },
      ],
    })(construction);
    await runtime.init(makeSession());
    try {
      const observation = (key: string, revision: string, complete: boolean) => ({
        key: `delivery-fixture/${key}`,
        meaning: 'The pinned revision was verified.',
        complete,
        identifiers: [{ name: 'revision', value: revision }],
      });
      const initial = observation('verified', confirmedHead, false);
      const checked = observation('checked', confirmedHead, false);
      const repaired = observation('verified', repairedHead, false);
      const completed = observation('verified', repairedHead, true);
      await expect(runtime.handleBossInput(turn())).resolves.toMatchObject({
        outcome: 'quiescent', state: { stateId: 'verified' },
      });
      const first = runtime.describeDelivery!().record;
      expect(first.milestones).toEqual([initial]);
      for (const expected of [
        [initial, checked],
        [checked, repaired],
        [checked, completed],
        [checked, completed],
        [checked, completed],
      ]) {
        await expect(runtime.handleBossInput(turn())).resolves.toMatchObject({
          outcome: 'quiescent', state: { stateId: 'verified' },
        });
        expect(runtime.describeDelivery!().record).toEqual({
          scopeId: first.scopeId, milestones: expected, boundaryIds: [],
        });
      }
      expect(runtime.exportSnapshot!()!.delivery).toEqual(runtime.describeDelivery!().record);
    } finally {
      await runtime.dispose();
    }
  });
});

describe('delivery declarations at shared factory construction', () => {
  const valid = scriptDeclaration();
  const { scriptExit: _scriptExit, ...withoutExit } = valid.params;

  it.each([
    ['an invalid local key', { ...valid.params, key: 'invalid/key' }],
    ['an empty meaning', { ...valid.params, meaning: ' ' }],
    ['a non-boolean completion flag', { ...valid.params, complete: 'yes' }],
    ['an extra member', { ...valid.params, unrecognized: true }],
    ['an empty path', { ...valid.params, identifiers: [{ name: 'head', from: 'context', path: [] }] }],
    ['duplicate identifier names', { ...valid.params, identifiers: [...valid.params.identifiers, ...valid.params.identifiers] }],
    ['a script result selector', { ...valid.params, identifiers: [{ name: 'head', from: 'result', path: ['stdout'] }] }],
    ['a missing script exit declaration', withoutExit],
    ['a nonzero script exit declaration', { ...valid.params, scriptExit: 1 }],
  ])('rejects %s', (_name, params) => {
    expect(() => scriptFactory({ declaration: { ...valid, params } })).toThrow(/delivery|milestone/i);
  });

  it.each([
    { name: 'from state entry', placement: 'entry' },
    { name: 'from onError', placement: 'error' },
    { name: 'from an unguarded script arm', guarded: false },
    { name: 'on an unsupported actor', actor: 'captain' },
  ] as const)('rejects a milestone $name', (options) => {
    expect(() => scriptFactory(options)).toThrow(/delivery|milestone/i);
  });
});

function childResultRuntime() {
  const machine = createMachine({
    id: 'delivery-caller',
    initial: 'ready',
    context: { lastError: undefined as unknown },
    states: {
      ready: {
        meta: meta('ready'),
        tags: ['playbook.parked'],
        on: { START: 'call' },
      },
      call: {
        meta: meta('call'),
        tags: ['playbook.suspended'],
        invoke: {
          src: 'playbook',
          input: { stateId: 'call', playbookId: 'delivery-child', text: 'Deliver a revision.' },
          onDone: [
            {
              guard: ({ event }) => {
                const output = event.output as { status?: unknown; pullRequest?: { head?: unknown } } | undefined;
                return output?.status === 'merged' &&
                  typeof output.pullRequest?.head === 'string' &&
                  /^[0-9a-f]{40}$/.test(output.pullRequest.head);
              },
              target: 'done',
              actions: {
                type: 'playbook.deliveryMilestone',
                params: {
                  key: 'child-merged',
                  meaning: 'The child confirmed the merge.',
                  complete: true,
                  identifiers: [{ name: 'head', from: 'result', path: ['pullRequest', 'head'] }],
                },
              },
            },
            { target: 'failed', actions: assign({ lastError: () => new Error('Invalid delivery result') }) },
          ],
          onError: {
            target: 'failed',
            actions: assign({ lastError: ({ event }) => event.error }),
          },
        },
      },
      failed: { meta: meta('failed'), tags: ['playbook.parked'] },
      done: { meta: meta('done'), type: 'final' },
    },
  }, { actions: { 'playbook.deliveryMilestone': () => undefined } });
  return createXStatePlaybookRuntime(machine, {
    ...spec,
    entryEvent: { type: 'START', textField: 'task' },
  })(construction);
}

describe('caller milestones from validated child results', () => {
  const child = (
    head: string | number,
    kind: 'success' | 'failure' = 'success',
  ): Extract<PlaybookCallResult, { status: 'ok' }> => ({
    status: 'ok',
    playbookId: 'delivery-child',
    childSessionId: randomUUID(),
    terminal: { stateId: 'finished', kind },
    output: { status: 'merged', pullRequest: { head } },
  });

  it.each(['opening', 'resumed'] as const)('captures nested output before the %s call settles directly to final', async (mode) => {
    const runtime = childResultRuntime();
    const result = child(confirmedHead);
    const session = makeSession({
      callPlaybook: async () => mode === 'opening' ? { state: 'settled', result }
        : { state: 'suspended', childSessionId: result.childSessionId },
    });
    await runtime.init(session);
    try {
      let run = await runtime.handleBossInput(turn());
      if (mode === 'resumed') {
        expect(run.outcome).toBe('suspended');
        expect(runtime.describeDelivery!().record.milestones).toEqual([]);
        if (run.outcome !== 'suspended') throw new Error('Expected an owned child call');
        run = await runtime.resumePlaybookCall({
          callId: run.pendingCall.callId,
          result,
          signal: turn().signal,
        });
      }
      expect(run).toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
      expect(run).not.toHaveProperty('delivery');
      expect(runtime.describe!().delivery).toEqual({
        record: {
          scopeId: expect.any(String),
          milestones: [{
            key: 'delivery-fixture/child-merged',
            meaning: 'The child confirmed the merge.',
            complete: true,
            identifiers: [{ name: 'head', value: confirmedHead }],
          }],
          boundaryIds: [],
        },
      });
    } finally {
      await runtime.dispose();
    }
  });

  it.each([
    ['an invalid caller result', child(42)],
    ['a child failure terminal carrying plausible output', child(confirmedHead, 'failure')],
  ] as const)('withholds proof for %s', async (_name, result) => {
    const runtime = childResultRuntime();
    await runtime.init(makeSession({ callPlaybook: async () => ({ state: 'settled', result }) }));
    try {
      await expect(runtime.handleBossInput(turn())).resolves.toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      expect(runtime.describeDelivery!().record).toMatchObject({ milestones: [], boundaryIds: [] });
      expect(runtime.exportSnapshot!()).not.toHaveProperty('delivery');
    } finally {
      await runtime.dispose();
    }
  });
});
