// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { assign, createMachine } from 'xstate';

import { createWorktreeHostCapabilities } from '../reference/sdlc/code.playbook/host-capabilities.js';
import type {
  PlaybookCallResult,
  PlaybookDeliveryView,
  PlaybookPendingCall,
  PlaybookPorts,
  PlaybookRunResult,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookTraceEvent,
} from './runtime.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from './xstate-runtime.js';

const callerId = 'delivery-caller';
const childId = 'delivery-child';
const meaning = 'The child verified the selected revision.';
const routingError = 'The caller could not route the child output.';
const meta = (stateId: string) => ({
  playbook: { stateId, description: `${stateId} state` },
});
const spec = {
  compat: { artifactSchema: 3 as const, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
};
const turn = (text = 'Deliver the selected revision.') => ({
  text, signal: new AbortController().signal,
});

function ports(overrides: Partial<PlaybookPorts> = {}): PlaybookPorts {
  const unexpectedCall = async (): Promise<never> => {
    throw new Error('Unexpected host call in nested delivery fixture');
  };
  return {
    callCaptain: unexpectedCall,
    callJudge: unexpectedCall,
    callPlayer: unexpectedCall,
    callPlaybook: unexpectedCall,
    emitStatus: async () => {},
    emitTelemetry: async () => {},
    ...overrides,
  };
}

function childFactory(revision: string, suspend: boolean) {
  const machine = createMachine({
    id: childId,
    initial: 'ready',
    context: { revision: '', lastError: undefined as unknown },
    output: ({ context }) => ({ revision: context.revision }),
    states: {
      ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: 'inspect' } },
      inspect: {
        meta: { playbook: { ...meta('inspect').playbook, role: 'worker' } },
        tags: ['playbook.busy'],
        invoke: {
          src: 'player',
          input: {
            stateId: 'inspect', role: 'worker', sourceItem: 'FIXTURE-1',
            prompt: 'Inspect the selected revision without changing the repository.',
            result: { checked: 'The repository was inspected.' },
          },
          onDone: {
            target: 'verify',
            actions: {
              type: 'playbook.acceptedOutcome',
              params: { source: 'inspect', target: 'verify', acceptedOutcome: 'checked' },
            },
          },
          onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
        },
      },
      verify: {
        meta: meta('verify'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: {
            stateId: 'verify', sourceItem: 'FIXTURE-2', command: 'exit 0',
            prompt: 'Verify the selected revision.', result: { verified: 'Verification exited zero.' },
          },
          onDone: [
            {
              guard: ({ event }) => {
                const output = event.output as { guard: string; exitStatus: number };
                return output.guard === 'verified' && output.exitStatus === 0;
              },
              target: suspend ? 'proved' : 'finished',
              actions: [
                assign({ revision: () => revision }),
                {
                  type: 'playbook.deliveryMilestone',
                  params: {
                    key: 'verified', meaning, complete: true, scriptExit: 0,
                    identifiers: [{ name: 'revision', from: 'context', path: ['revision'] }],
                  },
                },
              ],
            },
            { target: 'failed', actions: assign({ lastError: () => new Error('Verification failed') }) },
          ],
          onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
        },
      },
      proved: {
        meta: meta('proved'), tags: ['playbook.parked'],
        on: { FINISH: 'finished', START: { target: 'fresh', actions: assign({ revision: () => '' }) } },
      },
      fresh: { meta: meta('fresh'), tags: ['playbook.parked'], on: { FINISH: 'finished' } },
      failed: { meta: meta('failed'), tags: ['playbook.parked'] },
      finished: {
        type: 'final',
        meta: { playbook: { ...meta('finished').playbook, terminal: 'success' } },
      },
    },
  }, { actions: { 'playbook.acceptedOutcome': () => {}, 'playbook.deliveryMilestone': () => {} } });
  return createXStatePlaybookRuntime(machine, {
    ...spec,
    roleStates: { inspect: { role: 'worker', label: meta('inspect').playbook.description } },
    outcomeAuthority: {
      governedPlayerStates: { inspect: { checked: { fields: {}, repositoryDisposition: 'unchanged' } } },
    },
    classifyBossText: async (text) => ({ type: text === 'Restart delivery' ? 'START' : 'FINISH' }),
  });
}

function callerFactory(relay: boolean, acceptsResult: boolean, inputStateId: string) {
  const machine = createMachine({
    id: callerId,
    initial: 'ready',
    context: { childOutput: null as unknown, lastError: undefined as unknown },
    output: ({ context }) => context.childOutput,
    states: {
      ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: 'call' } },
      call: {
        meta: { playbook: { ...meta('call').playbook, ...(relay ? { delivery: { relay: true } } : {}) } },
        tags: ['playbook.suspended'],
        invoke: {
          src: 'playbook',
          input: { stateId: inputStateId, playbookId: childId, text: 'Deliver the selected revision.' },
          onDone: [
            {
              guard: ({ event }) => {
                const output = event.output as { revision?: unknown } | undefined;
                return acceptsResult && typeof output?.revision === 'string';
              },
              target: 'finished',
              actions: assign({ childOutput: ({ event }) => event.output }),
            },
            { target: 'failed', actions: assign({ lastError: () => new Error(routingError) }) },
          ],
          onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
        },
      },
      otherCall: {
        meta: { playbook: { ...meta('otherCall').playbook, delivery: { relay: true } } },
        invoke: { src: 'playbook' },
      },
      failed: { meta: meta('failed'), tags: ['playbook.parked'] },
      finished: { meta: meta('finished'), type: 'final' },
    },
  });
  return createXStatePlaybookRuntime(machine, spec);
}

async function deliveryFixture() {
  const cwd = await mkdtemp(join(tmpdir(), 'playbook-nested-delivery-'));
  const cleanups: Array<() => Promise<void>> = [];
  onTestFinished(async () => {
    try {
      for (const cleanup of cleanups.reverse()) await cleanup();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('-c', 'user.name=Nested Delivery', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Selected revision');
  const revision = git('rev-parse', 'HEAD');
  const hostCapabilities = await createWorktreeHostCapabilities({
    cwd, playbookId: childId, requiredRoleIds: ['worker'],
  });
  const construction = { configuredOptions: {}, hostCapabilities };

  function makePair({
    relay = true, suspend = true, acceptsResult = true, malformedResult = false, inputStateId = 'call',
    rootSessionId = randomUUID(), childSessionId = randomUUID(),
  } = {}) {
    const caller = callerFactory(relay, acceptsResult, inputStateId)(construction);
    const child = childFactory(revision, suspend)(construction);
    const finishes: Array<{ trace: PlaybookTraceEvent; view: PlaybookDeliveryView }> = [];
    let ownedEdge: PlaybookPendingCall | undefined;
    let disposing = false;
    const getHandoff = () => {
      if (!ownedEdge) throw new Error('The fixture has no owned child');
      return { ...ownedEdge, delivery: child.describeDelivery!().record };
    };
    const readChildDelivery: NonNullable<PlaybookPorts['readChildDelivery']> = (callId) =>
      ownedEdge?.callId === callId ? getHandoff() : undefined;

    function childSession(edge: PlaybookPendingCall): PlaybookSession {
      return {
        sessionId: edge.childSessionId, playbookId: childId, rootSessionId,
        depth: 1, parentSessionId: rootSessionId, parentCallId: edge.callId,
        ports: ports({
          callPlayer: async () => ({ status: 'ok', finalText: 'Checked the revision.' }),
          callJudge: async () => '{"guard":"checked"}',
        }),
      };
    }

    async function releaseChild(run: PlaybookRunResult): Promise<PlaybookCallResult> {
      if (run.outcome !== 'terminal') throw new Error(`Expected a terminal child, got ${run.outcome}`);
      const handoff = getHandoff();
      caller.acceptChildDelivery!(handoff);
      await child.dispose();
      ownedEdge = undefined;
      return {
        status: 'ok',
        playbookId: malformedResult ? 'wrong-result-target' : handoff.playbookId,
        childSessionId: handoff.childSessionId,
        output: run.output,
        terminal: run.terminal,
      };
    }

    const callPlaybook = vi.fn<PlaybookPorts['callPlaybook']>(async (request, signal) => {
      ownedEdge = { callId: request.callId, playbookId: request.playbookId, childSessionId };
      await child.init(childSession(ownedEdge));
      const run = await child.handleBossInput({ text: request.text, signal });
      if (run.outcome === 'quiescent') return { state: 'suspended', childSessionId };
      return { state: 'settled', result: await releaseChild(run) };
    });
    const callerSession: PlaybookSession = {
      sessionId: rootSessionId, rootSessionId, playbookId: callerId, depth: 0,
      ports: ports({
        callPlaybook,
        readChildDelivery,
        emitTelemetry: async ({ topic, payload }) => {
          if (disposing || topic !== 'playbook.trace') return;
          const trace = payload as PlaybookTraceEvent;
          if (trace.type === 'playbook.call.finished') {
            finishes.push({ trace, view: caller.describeDelivery!() });
          }
        },
      }),
    };
    async function dispose() {
      disposing = true;
      try {
        await caller.dispose();
      } finally {
        await child.dispose();
      }
    }
    cleanups.push(dispose);

    return {
      caller, child, callerSession, childSession, childSessionId, dispose,
      callPlaybook, finishes, getHandoff,
      bindChild: (edge: PlaybookPendingCall) => { ownedEdge = edge; },
      async open() {
        await caller.init(callerSession);
        return caller.handleBossInput(turn());
      },
      async finish() {
        const { callId } = getHandoff();
        const result = await releaseChild(await child.handleBossInput(turn('Finish delivery')));
        return caller.resumePlaybookCall({ callId, result, signal: turn().signal });
      },
    };
  }

  return {
    makePair,
    revision,
    boundaryIds: () => hostCapabilities.effectLedger.snapshot().boundaries.map(({ boundaryId }) => boundaryId),
    milestones: [{ key: `${childId}/verified`, meaning, complete: true,
      identifiers: [{ name: 'revision', value: revision }] }],
  };
}

function pending(run: PlaybookRunResult): PlaybookPendingCall {
  expect(run.outcome).toBe('suspended');
  if (run.outcome !== 'suspended') throw new Error('Expected a bridge-owned suspended call');
  return run.pendingCall;
}

function roundTrip(snapshot: PlaybookRuntimeSnapshot | undefined): PlaybookRuntimeSnapshot {
  expect(snapshot).toBeDefined();
  return JSON.parse(JSON.stringify(snapshot)) as PlaybookRuntimeSnapshot;
}

describe('delivery through a runtime-owned nested call', () => {
  it.each(['accepted', 'routing failure', 'bridge rejection'] as const)(
    'keeps opening handoff evidence through %s', async (route) => {
      const fixture = await deliveryFixture();
      const pair = fixture.makePair({
        suspend: false, acceptsResult: route !== 'routing failure', malformedResult: route === 'bridge rejection',
      });
      if (route === 'bridge rejection') {
        await expect(pair.open()).rejects.toThrow(/playbook result target wrong-result-target does not match/);
      } else {
        const run = await pair.open();
        expect(run).toMatchObject(route === 'accepted'
          ? { outcome: 'terminal', state: { stateId: 'finished' }, output: { revision: fixture.revision } }
          : { outcome: 'failed', state: { stateId: 'failed' }, error: { message: routingError } });
        expect(run).not.toHaveProperty('delivery');
      }

      const boundaryIds = fixture.boundaryIds();
      expect(boundaryIds).toHaveLength(1);
      const view = pair.caller.describeDelivery!();
      expect(view).toEqual({ record: { scopeId: expect.any(String), milestones: fixture.milestones, boundaryIds } });
      expect(pair.finishes).toHaveLength(1);
      expect(pair.finishes[0]!.view).toEqual(view);
      expect(pair.finishes[0]!.trace).toMatchObject({
        callId: pair.callPlaybook.mock.calls[0]![0].callId,
        payload: { result: { status: route === 'bridge rejection' ? 'error' : 'ok' } },
      });
      expect(pair.finishes[0]!.trace.payload).not.toHaveProperty('result.delivery');
      expect(pair.caller.describe!().delivery).toEqual(view);
      if (route !== 'accepted') {
        expect(pair.caller.exportSnapshot!()?.delivery).toEqual(view.record);
      }
    },
  );

  it.each([
    { name: 'declared relay', relay: true, inputStateId: 'call' },
    { name: 'undeclared relay', relay: false, inputStateId: 'call' },
    { name: 'undeclared relay naming another call state', relay: false, inputStateId: 'otherCall' },
  ])('hands off a suspended child through $name', async ({ relay, inputStateId }) => {
    const fixture = await deliveryFixture();
    const pair = fixture.makePair({ relay, inputStateId });
    const edge = pending(await pair.open());
    const boundaryIds = fixture.boundaryIds();
    expect(boundaryIds).toHaveLength(1);
    const child = pair.child.describeDelivery!();
    expect(child).toEqual({ record: { scopeId: expect.any(String), milestones: fixture.milestones, boundaryIds } });
    const caller = pair.caller.describeDelivery!();
    expect(caller).toEqual({
      record: { scopeId: expect.any(String), milestones: [], boundaryIds: [] },
      ...(relay ? { relay: edge } : {}),
    });
    expect(pair.caller.describe!().delivery).toEqual(caller);

    const run = await pair.finish();
    expect(run).toMatchObject({ outcome: 'terminal', output: { revision: fixture.revision } });
    expect(run).not.toHaveProperty('delivery');
    const handedOff = {
      scopeId: caller.record.scopeId,
      milestones: relay ? child.record.milestones : [],
      boundaryIds,
    };
    expect(pair.finishes).toHaveLength(1);
    expect(pair.finishes[0]!.view.record).toEqual(handedOff);
    expect(pair.caller.describeDelivery!()).toEqual({ record: handedOff });
  });

  it('admits an identical handoff once and rejects wrong edges, altered proof and a settled edge', async () => {
    const fixture = await deliveryFixture();
    const pair = fixture.makePair();
    pending(await pair.open());
    const handoff = pair.getHandoff();
    const accept = pair.caller.acceptChildDelivery!;
    const before = pair.caller.describeDelivery!();
    for (const wrongEdge of [
      { ...handoff, callId: 'playbook-99' },
      { ...handoff, playbookId: 'different-playbook' },
      { ...handoff, childSessionId: randomUUID() },
      { ...handoff, unexpected: true },
      { ...handoff, delivery: { ...handoff.delivery, boundaryIds: [randomUUID()] } },
    ]) {
      expect(() => accept(wrongEdge)).toThrow();
      expect(pair.caller.describeDelivery!()).toEqual(before);
    }

    accept(handoff);
    const accepted = pair.caller.describeDelivery!();
    expect(accepted.record).toEqual({
      ...handoff.delivery, scopeId: before.record.scopeId,
    });
    expect(() => accept(structuredClone(handoff))).not.toThrow();
    expect(pair.caller.describeDelivery!()).toEqual(accepted);
    expect(() => accept({ ...handoff, delivery: { ...handoff.delivery, milestones: [] } })).toThrow();
    expect(pair.caller.describeDelivery!()).toEqual(accepted);

    await expect(pair.finish()).resolves.toMatchObject({ outcome: 'terminal' });
    expect(() => accept(handoff)).toThrow();
    expect(pair.caller.describeDelivery!()).toEqual({ record: accepted.record });
  });

  it('rejects a conflicting repeat even when it matches the current owned child', async () => {
    const fixture = await deliveryFixture();
    const pair = fixture.makePair();
    const edge = pending(await pair.open());
    const original = pair.getHandoff();
    pair.caller.acceptChildDelivery!(original);
    const accepted = pair.caller.describeDelivery!();

    await expect(pair.child.handleBossInput(turn('Restart delivery'))).resolves.toMatchObject({
      outcome: 'quiescent', state: { stateId: 'fresh' },
    });
    const current = pair.getHandoff();
    expect(current).toEqual({ ...edge, delivery: { scopeId: expect.any(String), milestones: [], boundaryIds: [] } });
    expect(current.delivery.scopeId).not.toBe(original.delivery.scopeId);
    expect(() => pair.caller.acceptChildDelivery!(current)).toThrow(/conflicting child delivery handoff/i);
    expect(pair.caller.describeDelivery!()).toEqual(accepted);
  });

  it.each(['live', 'restore', 'adopt'] as const)(
    'uses the current child scope on the same owned edge after %s', async (mode) => {
      const fixture = await deliveryFixture();
      const source = fixture.makePair();
      const sourceEdge = pending(await source.open());
      const original = source.getHandoff();
      let pair = source;
      let edge = sourceEdge;
      if (mode !== 'live') {
        const callerSnapshot = roundTrip(source.caller.exportSnapshot!({ child: sourceEdge }));
        const childSnapshot = roundTrip(source.child.exportSnapshot!());
        expect(callerSnapshot.suspendedCall).toMatchObject(sourceEdge);
        expect(childSnapshot.delivery).toEqual(original.delivery);
        await source.dispose();
        pair = mode === 'restore'
          ? fixture.makePair({ rootSessionId: source.callerSession.rootSessionId, childSessionId: sourceEdge.childSessionId })
          : fixture.makePair();
        edge = mode === 'restore' ? sourceEdge : {
          callId: 'playbook-1', playbookId: childId, childSessionId: pair.childSessionId,
        };
        pair.bindChild(edge);
        if (mode === 'restore') {
          await pair.child.restore!(pair.childSession(edge), childSnapshot);
          await pair.caller.restore!(pair.callerSession, callerSnapshot);
        } else {
          const sourceGenerationId = source.callerSession.rootSessionId;
          await pair.child.adopt!(pair.childSession(edge), childSnapshot, {
            sourceSessionId: sourceEdge.childSessionId, sourceGenerationId,
          });
          await pair.caller.adopt!(pair.callerSession, callerSnapshot, {
            sourceSessionId: sourceGenerationId, sourceGenerationId, targetChildSessionId: edge.childSessionId,
          });
          expect(edge.childSessionId).not.toBe(sourceEdge.childSessionId);
          expect(() => pair.caller.acceptChildDelivery!(original)).toThrow();
        }
        expect(pair.callPlaybook).not.toHaveBeenCalled();
        expect(pair.caller.exportSnapshot!({ child: edge })!.suspendedCall).toMatchObject(edge);
      }

      expect(pair.getHandoff()).toEqual({ ...edge, delivery: original.delivery });
      const before = pair.caller.describeDelivery!();
      expect(before.relay).toEqual(edge);
      await expect(pair.child.handleBossInput(turn('Restart delivery'))).resolves.toMatchObject({
        outcome: 'quiescent', state: { stateId: 'fresh' },
      });
      const current = pair.getHandoff();
      expect(current).toEqual({ ...edge, delivery: { scopeId: expect.any(String), milestones: [], boundaryIds: [] } });
      expect(current.delivery.scopeId).not.toBe(original.delivery.scopeId);
      expect(fixture.boundaryIds()).toEqual(original.delivery.boundaryIds);
      expect(pair.caller.describeDelivery!()).toEqual(before);
      expect(() => pair.caller.acceptChildDelivery!({ ...edge, delivery: original.delivery })).toThrow();
      expect(pair.caller.describeDelivery!()).toEqual(before);
      expect(() => pair.caller.acceptChildDelivery!(current)).not.toThrow();

      await expect(pair.finish()).resolves.toMatchObject({ outcome: 'terminal', output: { revision: '' } });
      expect(pair.caller.describeDelivery!()).toEqual({ record: before.record });
    },
  );
});
