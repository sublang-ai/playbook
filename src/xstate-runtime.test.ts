// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createHash } from 'node:crypto';
import { createActor, createMachine, setup, toPromise } from 'xstate';
import { describe, expect, it, vi } from 'vitest';

import type {
  JsonValue,
  PlaybookCallResult,
  PlaybookCallStart,
  PlaybookEffectBoundary,
  PlaybookPendingCall,
  PlaybookRuntimeSnapshot,
  PlaybookStateValue,
  PlaybookSuspendedCall,
} from './runtime.js';
import {
  activePlaybookStateMetadata,
  assertPlaybookEffectLedger,
  assertPlaybookRuntimeSnapshot,
  assertJsonSafe,
  combineAbortSignals,
  createNestedPlaybookBridge,
  emptyPlaybookEffectLedger,
  isPlaybookEffectLedgerMonotonicExtension,
  NestedPlaybookCallError,
  normalizeError,
  normalizePlaybookSnapshot,
  PlaybookSemanticCandidateStructureError,
  playbookObservedReceiptLabel,
  playbookRequiredDispositionLabel,
  playerContradictionFinding,
  reconcilePlaybookSemanticEvidence,
  registerPlaybookAbortCleanup,
  snapshotJsonValue,
  snapshotPlaybookSession,
  validateCaptainResult,
  validatePlayerResult,
  validatePlaybookCallResult,
  validatePlaybookCallStart,
  waitForPlaybookQuiescence,
  type NestedPlaybookBridgeOptions,
  type PendingCallObserver,
} from './xstate-runtime.js';

const INPUT = {
  stateId: 'call-review',
  playbookId: 'review',
  text: 'Review the proposed change.',
};

const RESTORED_CALL: PlaybookSuspendedCall = {
  callId: 'call-7',
  stateId: INPUT.stateId,
  playbookId: INPUT.playbookId,
  text: INPUT.text,
  childSessionId: 'child-7',
  turnId: 3,
};

const EFFECT_BASELINE = {
  worktree: '/repo',
  gitDir: '/repo/.git',
  head: '1'.repeat(40),
  projection: {},
  projectionDigest:
    'sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
};

function effectObservation(
  projection: Record<string, JsonValue>,
  head = '1'.repeat(40),
) {
  return {
    worktree: '/repo',
    gitDir: '/repo/.git',
    head,
    projection,
    projectionDigest: `sha256:${createHash('sha256')
      .update(JSON.stringify(projection))
      .digest('hex')}`,
  };
}

const EFFECT_BOUNDARY = {
  sequence: 1,
  boundaryId: '10000000-0000-4000-8000-000000000001',
  attemptId: '10000000-0000-4000-8000-000000000002',
  attemptNumber: 1,
  playbookId: 'code',
  runtimeSessionId: '10000000-0000-4000-8000-000000000003',
  turnId: 1,
  callId: 'player-1',
  roleId: 'coder',
  sourceStateId: 'run-coder',
  sourceOutcomeSchema: { type: 'object' },
  dispositions: ['unchanged'],
  canonicalWorktree: { worktree: '/repo', gitDir: '/repo/.git' },
  baseline: EFFECT_BASELINE,
  correctionBudget: { limit: 1, spent: false },
};

function runtimeSnapshot(
  suspendedCall?: PlaybookSuspendedCall,
): PlaybookRuntimeSnapshot {
  const stateId = suspendedCall?.stateId ?? 'await-boss';
  const fields = {
    playbookId: 'parent',
    machine: { status: 'active', value: stateId },
    roleResumeTokens: { coder: 'thread-1' },
    sequences: {
      trace: 12,
      turn: 3,
      judgeCall: 1,
      playerCall: 2,
      playbookCall: 7,
    },
    state: {
      value: stateId,
      activeStateIds: [stateId],
      tags: [suspendedCall ? 'playbook.suspended' : 'playbook.parked'],
      status: 'active' as const,
      quiescent: true,
      stateId,
    },
    pendingBossQuestions: [],
    effectLedger: emptyPlaybookEffectLedger(),
  };
  return {
    schemaVersion: 4,
    ...fields,
    ...(suspendedCall === undefined
      ? {}
      : { suspendedCall: { ...suspendedCall } }),
  };
}

function pendingCall(
  bridge: ReturnType<typeof createNestedPlaybookBridge>,
): Promise<PlaybookPendingCall> {
  const current = bridge.getPendingCall();
  if (current) return Promise.resolve(current);
  return new Promise((resolve) => {
    const unsubscribe = bridge.subscribePendingCall((pending) => {
      unsubscribe();
      resolve(pending);
    });
  });
}

function bridgeOptions(
  events: string[],
  callPlaybook: NestedPlaybookBridgeOptions['callPlaybook'],
): NestedPlaybookBridgeOptions {
  let call = 0;
  return {
    nextCallId: () => `call-${++call}`,
    async callPlaybook(request, signal) {
      events.push(`port:${request.callId}:${signal.aborted}`);
      return callPlaybook(request, signal);
    },
    async emitStarted(event) {
      events.push(`started:${event.callId}:${event.playbookId}`);
    },
    async emitFinished(event) {
      events.push(`finished:${event.callId}:${event.result.status}`);
    },
    async drain() {
      events.push('drain');
    },
  };
}

function restoredInvokeMachine(
  bridge: ReturnType<typeof createNestedPlaybookBridge>,
  input: typeof INPUT = INPUT,
) {
  return setup({ actors: { nested: bridge.actorLogic } }).createMachine({
    id: 'restored-parent',
    initial: 'calling',
    states: {
      calling: {
        invoke: {
          src: 'nested',
          input: () => input,
          onDone: 'done',
          onError: 'failed',
        },
      },
      done: { type: 'final' },
      failed: { type: 'final' },
    },
  });
}

const parallelMachine = createMachine({
  id: 'parallel-test',
  initial: 'round',
  states: {
    round: {
      type: 'parallel',
      states: {
        host: {
          initial: 'working',
          states: {
            working: {
              tags: 'playbook.busy',
              meta: {
                playbook: {
                  stateId: 'host.proposal',
                  description: 'Host prepares a proposal.',
                },
              },
              on: { HOST_DONE: 'complete' },
            },
            complete: { type: 'final' },
          },
        },
        participant: {
          initial: 'working',
          states: {
            working: {
              tags: 'playbook.busy',
              meta: {
                playbook: {
                  stateId: 'participant.proposal',
                  description: 'Participant prepares a proposal.',
                },
              },
              on: { PARTICIPANT_DONE: 'complete' },
            },
            complete: { type: 'final' },
          },
        },
      },
      onDone: 'parked',
    },
    parked: {
      tags: 'playbook.parked',
      meta: {
        playbook: {
          stateId: 'parked',
          description: 'The workflow is waiting for the Boss.',
        },
      },
    },
  },
});

const suspendedMachine = createMachine({
  id: 'suspended-test',
  initial: 'calling',
  states: {
    calling: {
      tags: 'playbook.suspended',
      meta: {
        playbook: {
          stateId: 'calling',
          description: 'The parent is waiting for its child.',
        },
      },
    },
  },
});

describe('public XState snapshot normalization', () => {
  it('normalizes parallel values, public metadata, tags, and quiescence', () => {
    const actor = createActor(parallelMachine).start();
    expect(activePlaybookStateMetadata(actor.getSnapshot())).toEqual([
      {
        stateId: 'host.proposal',
        description: 'Host prepares a proposal.',
      },
      {
        stateId: 'participant.proposal',
        description: 'Participant prepares a proposal.',
      },
    ]);
    expect(normalizePlaybookSnapshot(actor.getSnapshot())).toEqual({
      value: {
        round: { host: 'working', participant: 'working' },
      },
      activeStateIds: ['host.proposal', 'participant.proposal'],
      tags: ['playbook.busy'],
      status: 'active',
      quiescent: false,
    });

    actor.send({ type: 'HOST_DONE' });
    expect(normalizePlaybookSnapshot(actor.getSnapshot()).quiescent).toBe(
      false,
    );
    actor.send({ type: 'PARTICIPANT_DONE' });
    expect(normalizePlaybookSnapshot(actor.getSnapshot())).toEqual({
      value: 'parked',
      activeStateIds: ['parked'],
      tags: ['playbook.parked'],
      status: 'active',
      quiescent: true,
      stateId: 'parked',
    });
    actor.stop();
  });

  it('does not settle a suspended state before its child identity exists', () => {
    const actor = createActor(suspendedMachine).start();
    expect(normalizePlaybookSnapshot(actor.getSnapshot()).quiescent).toBe(
      false,
    );
    expect(
      normalizePlaybookSnapshot(actor.getSnapshot(), {
        pendingCall: {
          callId: 'call-1',
          playbookId: 'review',
          childSessionId: 'child-1',
        },
      }),
    ).toMatchObject({ quiescent: true, stateId: 'calling' });
    actor.stop();
  });

  it('uses waitFor and a pending notification without polling', async () => {
    const actor = createActor(suspendedMachine).start();
    let pending: PlaybookPendingCall | undefined;
    const listeners = new Set<(call: PlaybookPendingCall) => void>();
    const observer: PendingCallObserver = {
      getPendingCall: () => pending,
      subscribePendingCall(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };

    const waiting = waitForPlaybookQuiescence(actor, {
      pendingCalls: observer,
    });
    pending = {
      callId: 'call-1',
      playbookId: 'review',
      childSessionId: 'child-1',
    };
    for (const listener of listeners) listener(pending);

    await expect(waiting).resolves.toBe(actor.getSnapshot());
    expect(listeners.size).toBe(0);
    actor.stop();
  });
});

describe('runtime snapshot schema validation', () => {
  it('accepts schema 4 and rejects released legacy schemas', () => {
    const source = runtimeSnapshot({
      ...RESTORED_CALL,
      effectBoundaryPrefixSequence: 0,
    });
    const restored = assertPlaybookRuntimeSnapshot(source, 'parent', {
      allowSuspendedCall: true,
    });
    expect(restored).toMatchObject({
      schemaVersion: 4,
      suspendedCall: RESTORED_CALL,
    });
    expect(Object.isFrozen(restored)).toBe(true);
    expect(Object.isFrozen(restored.suspendedCall)).toBe(true);
    expect(restored.suspendedCall?.effectBoundaryPrefixSequence).toBe(0);

    (source.sequences as { turn: number }).turn = 99;
    (source.suspendedCall as { text: string }).text = 'mutated';
    expect(restored.sequences.turn).toBe(3);
    expect(restored.suspendedCall?.text).toBe(INPUT.text);

    for (const schemaVersion of [1, 2, 3]) {
      expect(() =>
        assertPlaybookRuntimeSnapshot(
          { ...runtimeSnapshot(), schemaVersion },
          'parent',
        ),
      ).toThrow('expected 4');
    }
  });

  it('validates detached retained-effect lineage and reconciliation evidence', () => {
    const checkpoint = {
      schemaVersion: 1 as const,
      revision: 0,
      boundaries: [],
      logicalOperations: [],
    };
    const effectLedger = {
      schemaVersion: 1 as const,
      revision: 1,
      boundaries: [EFFECT_BOUNDARY],
      logicalOperations: [],
    };
    const source = {
      ...runtimeSnapshot(),
      effectLedger,
      retainedEffectSourceSessionId: EFFECT_BOUNDARY.runtimeSessionId,
      retainedEffectReconciliation: {
        sourceSessionId: EFFECT_BOUNDARY.runtimeSessionId,
        checkpoint,
      },
    };

    const restored = assertPlaybookRuntimeSnapshot(source, 'parent');
    expect(restored.retainedEffectSourceSessionId).toBe(
      EFFECT_BOUNDARY.runtimeSessionId,
    );
    expect(restored.retainedEffectReconciliation).toEqual({
      sourceSessionId: EFFECT_BOUNDARY.runtimeSessionId,
      checkpoint,
    });
    expect(Object.isFrozen(restored.retainedEffectReconciliation)).toBe(true);
    expect(
      Object.isFrozen(restored.retainedEffectReconciliation?.checkpoint),
    ).toBe(true);

    (source.retainedEffectReconciliation.checkpoint as { revision: number })
      .revision = 99;
    expect(restored.retainedEffectReconciliation?.checkpoint.revision).toBe(0);
    (source.retainedEffectReconciliation.checkpoint as { revision: number })
      .revision = 0;

    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...runtimeSnapshot(),
          retainedEffectSourceSessionId: EFFECT_BOUNDARY.runtimeSessionId,
        },
        'parent',
      ),
    ).not.toThrow();
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...runtimeSnapshot(),
          effectLedger,
          retainedEffectReconciliation: {
            sourceSessionId: EFFECT_BOUNDARY.runtimeSessionId,
            checkpoint,
          },
        },
        'parent',
      ),
    ).toThrow('must equal retainedEffectSourceSessionId');
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...source,
          retainedEffectSourceSessionId:
            '20000000-0000-4000-8000-000000000001',
        },
        'parent',
      ),
    ).toThrow('must equal retainedEffectSourceSessionId');
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...source,
          retainedEffectReconciliation: {
            ...source.retainedEffectReconciliation,
            checkpoint: {
              ...effectLedger,
              boundaries: [
                {
                  ...EFFECT_BOUNDARY,
                  boundaryId: '20000000-0000-4000-8000-000000000001',
                  after: EFFECT_BASELINE,
                  physicalReceipt: {
                    classification: 'unchanged',
                    baseline: EFFECT_BASELINE,
                    after: EFFECT_BASELINE,
                  },
                },
              ],
            },
          },
        },
        'parent',
      ),
    ).toThrow('is not a monotonic prefix');
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...source,
          retainedEffectReconciliation: {
            ...source.retainedEffectReconciliation,
            checkpoint: effectLedger,
          },
        },
        'parent',
      ),
    ).toThrow('contains an incomplete physical boundary');
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...source,
          retainedEffectReconciliation: {
            ...source.retainedEffectReconciliation,
            internal: true,
          },
        },
        'parent',
      ),
    ).toThrow('internal is not a declared property');
  });

  it('fails closed unless suspended-call restoration is explicit', () => {
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        runtimeSnapshot(RESTORED_CALL),
        'parent',
      ),
    ).toThrow('explicitly allows it');

  });

  it.each([
    ['zero turn owner', { ...RESTORED_CALL, turnId: 0 }, 'positive integer'],
    [
      'negative effect prefix',
      { ...RESTORED_CALL, effectBoundaryPrefixSequence: -1 },
      'integer greater than or equal to 0',
    ],
    [
      'future turn owner',
      { ...RESTORED_CALL, turnId: 4 },
      'must not exceed sequences.turn',
    ],
    [
      'unknown descriptor field',
      { ...RESTORED_CALL, internal: true },
      'is not a declared property',
    ],
  ])('rejects a malformed %s', (_name, suspendedCall, message) => {
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        runtimeSnapshot(suspendedCall as PlaybookSuspendedCall),
        'parent',
        { allowSuspendedCall: true },
      ),
    ).toThrow(message);
  });

  it('rejects impossible suspended-call state and counters', () => {
    const noCall = runtimeSnapshot(RESTORED_CALL);
    (noCall.sequences as { playbookCall: number }).playbookCall = 0;
    expect(() =>
      assertPlaybookRuntimeSnapshot(noCall, 'parent', {
        allowSuspendedCall: true,
      }),
    ).toThrow('sequences.playbookCall greater than zero');

    const futureEffectPrefix = runtimeSnapshot({
      ...RESTORED_CALL,
      effectBoundaryPrefixSequence: 1,
    });
    expect(() =>
      assertPlaybookRuntimeSnapshot(futureEffectPrefix, 'parent', {
        allowSuspendedCall: true,
      }),
    ).toThrow('effectBoundaryPrefixSequence exceeds the effect ledger');

    expect(() =>
      assertPlaybookRuntimeSnapshot(
        runtimeSnapshot({
          ...RESTORED_CALL,
          effectBoundaryPrefixSequence: null,
        }),
        'parent',
        { allowSuspendedCall: true },
      ),
    ).not.toThrow();

    const wrongState = runtimeSnapshot(RESTORED_CALL);
    (wrongState.state.tags as string[])[0] = 'playbook.parked';
    expect(() =>
      assertPlaybookRuntimeSnapshot(wrongState, 'parent', {
        allowSuspendedCall: true,
      }),
    ).toThrow('requires state tag playbook.suspended');

    const wrongSource = runtimeSnapshot(RESTORED_CALL);
    (wrongSource.state.activeStateIds as string[])[0] = 'other-state';
    (wrongSource.state as { stateId?: string }).stateId = 'other-state';
    expect(() =>
      assertPlaybookRuntimeSnapshot(wrongSource, 'parent', {
        allowSuspendedCall: true,
      }),
    ).toThrow('suspendedCall.stateId must be active');

    const stripped = runtimeSnapshot();
    (stripped.state.tags as string[])[0] = 'playbook.suspended';
    expect(() => assertPlaybookRuntimeSnapshot(stripped, 'parent')).toThrow(
      'requires suspendedCall',
    );
  });

  it('captures the complete snapshot once and rejects accessors or extras', () => {
    const accessor = runtimeSnapshot(RESTORED_CALL) as unknown as Record<
      string,
      unknown
    >;
    const getter = vi.fn(() => 'parent');
    Object.defineProperty(accessor, 'playbookId', {
      enumerable: true,
      get: getter,
    });
    expect(() =>
      assertPlaybookRuntimeSnapshot(accessor, 'parent', {
        allowSuspendedCall: true,
      }),
    ).toThrow('must be a JSON data property');
    expect(getter).not.toHaveBeenCalled();

    expect(() =>
      assertPlaybookRuntimeSnapshot(
        { ...runtimeSnapshot(), internal: true },
        'parent',
      ),
    ).toThrow('runtime snapshot.internal is not a declared property');

    const { effectLedger: _effectLedger, ...withoutEffectLedger } =
      runtimeSnapshot();
    expect(() =>
      assertPlaybookRuntimeSnapshot(withoutEffectLedger, 'parent'),
    ).toThrow('runtime snapshot effectLedger');

    const sequenceExtra = runtimeSnapshot();
    (sequenceExtra.sequences as Record<string, unknown>).internal = true;
    expect(() =>
      assertPlaybookRuntimeSnapshot(sequenceExtra, 'parent'),
    ).toThrow(
      'runtime snapshot sequences.internal is not a declared property',
    );

    const questionExtra = runtimeSnapshot();
    (
      questionExtra.pendingBossQuestions as unknown as Record<
        string,
        unknown
      >[]
    ).push({
      questionId: 'question-1',
      asker: { kind: 'role', roleId: 'coder' },
      question: 'Which target?',
      sourceItem: 'REVIEW-1',
      internal: true,
    });
    expect(() =>
      assertPlaybookRuntimeSnapshot(questionExtra, 'parent'),
    ).toThrow(
      'runtime snapshot pendingBossQuestions[0].internal is not a declared property',
    );
  });

  it('binds a failed replay attempt to its exact effect-ledger suffix', () => {
    const effectLedger = {
      schemaVersion: 1 as const,
      revision: 1,
      boundaries: [EFFECT_BOUNDARY],
      logicalOperations: [],
    };
    const failedSnapshot = {
      ...runtimeSnapshot(),
      machine: { status: 'active', value: 'failed' },
      state: {
        value: 'failed',
        activeStateIds: ['failed'],
        tags: ['playbook.parked'],
        status: 'active' as const,
        quiescent: true,
        stateId: 'failed',
      },
      effectLedger,
      failedEffectAttempt: {
        boundaryPrefix: 0,
        attemptId: EFFECT_BOUNDARY.attemptId,
      },
    };

    const restored = assertPlaybookRuntimeSnapshot(failedSnapshot, 'parent');
    expect(restored.failedEffectAttempt).toEqual({
      boundaryPrefix: 0,
      attemptId: EFFECT_BOUNDARY.attemptId,
    });
    expect(Object.isFrozen(restored.failedEffectAttempt)).toBe(true);

    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...failedSnapshot,
          failedEffectAttempt: { boundaryPrefix: 1, attemptId: null },
        },
        'parent',
      ),
    ).not.toThrow();
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...failedSnapshot,
          failedEffectAttempt: { boundaryPrefix: 0, attemptId: null },
        },
        'parent',
      ),
    ).toThrow('null attemptId requires an empty causal suffix');
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...failedSnapshot,
          failedEffectAttempt: {
            boundaryPrefix: 0,
            attemptId: '20000000-0000-4000-8000-000000000001',
          },
        },
        'parent',
      ),
    ).toThrow('does not match its causal ledger suffix');
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...failedSnapshot,
          state: runtimeSnapshot().state,
        },
        'parent',
      ),
    ).toThrow('requires the failed state');
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...failedSnapshot,
          failedEffectAttempt: {
            boundaryPrefix: 0,
            attemptId: EFFECT_BOUNDARY.attemptId,
            internal: true,
          },
        },
        'parent',
      ),
    ).toThrow('internal is not a declared property');
  });
});

describe('runtime snapshot delivery validation', () => {
  const scopeId = '20000000-0000-4000-8000-000000000001';
  const secondBoundaryId = '10000000-0000-4000-8000-000000000005';
  const effectLedger = {
    schemaVersion: 1,
    revision: 2,
    boundaries: [
      {
        ...EFFECT_BOUNDARY,
        after: EFFECT_BASELINE,
        physicalReceipt: {
          classification: 'unchanged',
          baseline: EFFECT_BASELINE,
          after: EFFECT_BASELINE,
        },
      },
      { ...EFFECT_BOUNDARY, sequence: 2, boundaryId: secondBoundaryId },
    ],
    logicalOperations: [],
  };
  const makeDelivery = () => ({
    scopeId,
    milestones: [
      {
        key: 'parent/published',
        meaning: 'Published.',
        complete: false,
        identifiers: [
          { name: 'pr', value: '42' },
          { name: 'head', value: 'abc' },
        ],
      },
      {
        key: 'team%2Fpr%20%E9%9B%AA/merged',
        meaning: 'Merged.',
        complete: true,
        identifiers: [{ name: 'head', value: 'abc' }],
      },
    ],
    boundaryIds: [secondBoundaryId, EFFECT_BOUNDARY.boundaryId],
  });
  const validate = (delivery: unknown) =>
    assertPlaybookRuntimeSnapshot({ ...runtimeSnapshot(), effectLedger, delivery }, 'parent');

  it('preserves missing, explicitly empty, milestone-only and receipt-only evidence', () => {
    const legacy = assertPlaybookRuntimeSnapshot(
      { ...runtimeSnapshot(), effectLedger },
      'parent',
    );
    expect(legacy).not.toHaveProperty('delivery');
    for (const delivery of [
      { scopeId, milestones: [], boundaryIds: [] },
      { ...makeDelivery(), boundaryIds: [] },
      { scopeId, milestones: [], boundaryIds: [EFFECT_BOUNDARY.boundaryId] },
    ]) {
      expect(validate(delivery).delivery).toStrictEqual(delivery);
    }
  });

  it('detaches and recursively freezes combined evidence in its captured order', () => {
    const delivery = makeDelivery();
    const restored = validate(delivery).delivery!;
    delivery.milestones[0]!.identifiers[0]!.value = '99';
    delivery.milestones[1]!.complete = false;
    delivery.milestones.reverse();
    delivery.boundaryIds.reverse();
    expect(restored).toStrictEqual(makeDelivery());
    expect(restored).not.toBe(delivery);
    for (const value of [restored, restored.milestones, restored.boundaryIds]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    for (const milestone of restored.milestones) {
      expect(Object.isFrozen(milestone)).toBe(true);
      expect(Object.isFrozen(milestone.identifiers)).toBe(true);
      expect(milestone.identifiers.every(Object.isFrozen)).toBe(true);
    }
  });

  it('rejects invalid record fields and boundary references', () => {
    const delivery = makeDelivery();
    const cases = [
      [null, 'delivery must be an object'],
      [{ scopeId, milestones: [] }, 'boundaryIds is required'],
      [{ ...delivery, relay: {} }, 'relay is not a declared property'],
      [{ ...delivery, scopeId: 'scope' }, 'scopeId must be a canonical UUID'],
      [{ ...delivery, milestones: {} }, 'milestones must be an array'],
      [{ ...delivery, boundaryIds: {} }, 'boundaryIds must be an array'],
      [{ ...delivery, boundaryIds: ['boundary'] }, 'boundaryIds[0] must be a canonical UUID'],
      [{ ...delivery, boundaryIds: [scopeId] }, 'must identify a boundary in the snapshot ledger'],
      [{ ...delivery, boundaryIds: [secondBoundaryId, secondBoundaryId] }, 'must not contain duplicates'],
      [{ ...delivery, milestones: [delivery.milestones[0], delivery.milestones[0]] }, 'must have unique keys'],
    ] as const;
    for (const [input, message] of cases) {
      expect(() => validate(input)).toThrow(message);
    }
    expect(() => validate(undefined)).toThrow('runtime snapshot.delivery must be a JSON value');
  });

  it.each([
    'published', '/published', '%20/published', 'parent/Published',
    'parent/published\n', 'parent/published/again', 'team/pr/merged',
    'team%2fpr/merged', '%70arent/published', 'team%/merged', '雪/merged',
  ])('rejects noncanonical published key %j', (key) => {
    const delivery = makeDelivery();
    delivery.milestones[0]!.key = key;
    expect(() => validate(delivery)).toThrow('key must be a canonical published milestone key');
  });

  it('rejects malformed milestones and identifiers', () => {
    const delivery = makeDelivery();
    const milestone = delivery.milestones[0]!;
    const cases = [
      [{ ...milestone, meaning: ' \t' }, 'meaning must be a non-empty string'],
      [{ ...milestone, complete: 'true' }, 'complete must be boolean'],
      [{ ...milestone, scriptExit: 0 }, 'scriptExit is not a declared property'],
      [{ ...milestone, identifiers: [] }, 'identifiers must be a nonempty array'],
      [{ ...milestone, identifiers: [{ name: 'pr' }] }, 'value is required'],
      [{ ...milestone, identifiers: [{ name: ' ', value: '42' }] }, 'name must be a non-empty string'],
      [{ ...milestone, identifiers: [{ name: 'pr', value: '\n' }] }, 'value must be a non-empty string'],
      [{ ...milestone, identifiers: [{ name: 'pr', value: 42 }] }, 'value must be a non-empty string'],
      [{ ...milestone, identifiers: [{ name: 'pr', value: '42', from: 'result' }] }, 'from is not a declared property'],
      [{ ...milestone, identifiers: [{ name: 'pr', value: '42' }, { name: 'pr', value: '43' }] }, 'identifiers must have unique names'],
    ] as const;
    for (const [entry, message] of cases) {
      expect(() => validate({ ...delivery, milestones: [entry] })).toThrow(message);
    }
  });

  it('rejects non-enumerable properties, accessors, and array extras before reading evidence', () => {
    const hiddenDelivery = Object.defineProperty(runtimeSnapshot(), 'delivery', {
      value: makeDelivery(),
    });
    expect(() => assertPlaybookRuntimeSnapshot(hiddenDelivery, 'parent')).toThrow(
      'runtime snapshot.delivery must be an enumerable JSON property',
    );

    const hiddenField = makeDelivery();
    Object.defineProperty(hiddenField.milestones[0]!, 'relay', { value: {} });
    expect(() => validate(hiddenField)).toThrow('relay must be an enumerable JSON property');

    const accessor = makeDelivery();
    const getter = vi.fn(() => 'forged');
    Object.defineProperty(accessor.milestones[0]!.identifiers[0]!, 'value', {
      enumerable: true,
      get: getter,
    });
    expect(() => validate(accessor)).toThrow('value must be a JSON data property');
    expect(getter).not.toHaveBeenCalled();

    const arrayExtra = makeDelivery();
    Object.assign(arrayExtra.boundaryIds, { extra: secondBoundaryId });
    expect(() => validate(arrayExtra)).toThrow('boundaryIds.extra is not a JSON array index');

    const sparse = makeDelivery();
    delete sparse.milestones[0]!.identifiers[0];
    expect(() => validate(sparse)).toThrow('identifiers must not be a sparse JSON array');
  });
});

describe('effect-ledger schema validation', () => {
  it('detaches and freezes an exact ledger with ordered cross-references', () => {
    const operationId = '10000000-0000-4000-8000-000000000004';
    const source = {
      schemaVersion: 1,
      revision: 2,
      boundaries: [{ ...EFFECT_BOUNDARY, logicalOperationId: operationId }],
      logicalOperations: [
        {
          sequence: 1,
          operationId,
          playbookId: 'code',
          runtimeSessionId: EFFECT_BOUNDARY.runtimeSessionId,
          boundaryIds: [EFFECT_BOUNDARY.boundaryId],
          originalBaseline: EFFECT_BASELINE,
          checkpointRestorationEligible: false,
        },
      ],
    };

    const ledger = assertPlaybookEffectLedger(source);

    expect(ledger).toEqual(source);
    expect(Object.isFrozen(ledger)).toBe(true);
    expect(Object.isFrozen(ledger.boundaries[0])).toBe(true);
    expect(Object.isFrozen(ledger.logicalOperations[0])).toBe(true);
    source.boundaries[0]!.callId = 'mutated';
    expect(ledger.boundaries[0]!.callId).toBe('player-1');
  });

  it('rejects malformed identities, dangling references, and unknown data', () => {
    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [],
        logicalOperations: [],
      }),
    ).toThrow('revision must be zero');

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 0,
        boundaries: [EFFECT_BOUNDARY],
        logicalOperations: [],
      }),
    ).toThrow('revision must be zero');

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            boundaryId: 'not-a-uuid',
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow('must be a canonical UUID');

    const missingOutcomeSchema = { ...EFFECT_BOUNDARY } as Record<
      string,
      unknown
    >;
    delete missingOutcomeSchema.sourceOutcomeSchema;
    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [missingOutcomeSchema],
        logicalOperations: [],
      }),
    ).toThrow('sourceOutcomeSchema is required');

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            baseline: {
              ...EFFECT_BASELINE,
              projectionDigest: `sha256:${'0'.repeat(64)}`,
            },
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow('projectionDigest does not match its projection');

    const commitAfter = {
      ...EFFECT_BASELINE,
      head: '2'.repeat(40),
    };
    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            after: commitAfter,
            physicalReceipt: {
              classification: 'one-descendant-commit',
              baseline: EFFECT_BASELINE,
              after: commitAfter,
              commitOid: commitAfter.head,
            },
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow('classification is incompatible with its boundary dispositions');

    const reorderedBaseline = effectObservation({ a: 1, b: 2 });
    const reorderedAfter = effectObservation({ b: 2, a: 1 }, '2'.repeat(40));
    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            dispositions: ['one-descendant-commit'],
            baseline: reorderedBaseline,
            after: reorderedAfter,
            physicalReceipt: {
              classification: 'one-descendant-commit',
              baseline: reorderedBaseline,
              after: reorderedAfter,
              commitOid: reorderedAfter.head,
            },
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow('must change HEAD and account for its complete baseline projection');

    const dirtyBaseline = effectObservation({
      'dirty.txt': { kind: 'tracked', identity: 'before' },
    });
    const dirtyAfter = effectObservation({
      'dirty.txt': { kind: 'tracked', identity: 'after' },
    });
    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            dispositions: ['one-descendant-commit'],
            baseline: dirtyBaseline,
            after: dirtyAfter,
            physicalReceipt: {
              classification: 'worktree-only-change',
              baseline: dirtyBaseline,
              after: dirtyAfter,
            },
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow(
      'must preserve HEAD, change the projection, and account for every altered baseline entry',
    );

    const orderedDirtyBaseline = effectObservation({
      'dirty.txt': { kind: 'tracked', mode: '100644' },
    });
    const reorderedDirtyAfter = effectObservation({
      'dirty.txt': { mode: '100644', kind: 'tracked' },
      'new.txt': { kind: 'untracked' },
    });
    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            dispositions: ['one-descendant-commit'],
            baseline: orderedDirtyBaseline,
            after: reorderedDirtyAfter,
            physicalReceipt: {
              classification: 'worktree-only-change',
              baseline: orderedDirtyBaseline,
              after: reorderedDirtyAfter,
            },
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow(
      'must preserve HEAD, change the projection, and account for every altered baseline entry',
    );

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            after: EFFECT_BASELINE,
            physicalReceipt: {
              classification: 'concurrent-or-foreign-change',
              baseline: EFFECT_BASELINE,
              after: EFFECT_BASELINE,
            },
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow('classification is incompatible with its boundary dispositions');

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            after: EFFECT_BASELINE,
            physicalReceipt: {
              classification: 'observation-ambiguous',
              baseline: EFFECT_BASELINE,
              after: EFFECT_BASELINE,
            },
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow('requires an absent or changed after observation');

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            logicalOperationId: '10000000-0000-4000-8000-000000000004',
          },
        ],
        logicalOperations: [],
      }),
    ).toThrow('logicalOperationId is dangling');

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            logicalOperationId: '10000000-0000-4000-8000-000000000004',
          },
          {
            ...EFFECT_BOUNDARY,
            sequence: 2,
            boundaryId: '10000000-0000-4000-8000-000000000005',
            attemptId: '10000000-0000-4000-8000-000000000006',
            logicalOperationId: '10000000-0000-4000-8000-000000000004',
          },
        ],
        logicalOperations: [
          {
            sequence: 1,
            operationId: '10000000-0000-4000-8000-000000000004',
            playbookId: 'code',
            runtimeSessionId: EFFECT_BOUNDARY.runtimeSessionId,
            boundaryIds: ['10000000-0000-4000-8000-000000000005'],
            originalBaseline: EFFECT_BASELINE,
            checkpointRestorationEligible: false,
          },
        ],
      }),
    ).toThrow('has no reciprocal operation reference');

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [{ ...EFFECT_BOUNDARY, after: EFFECT_BASELINE }],
        logicalOperations: [],
      }),
    ).toThrow('after requires an atomic physicalReceipt');

    const operationId = '10000000-0000-4000-8000-000000000004';
    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 1,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            after: EFFECT_BASELINE,
            physicalReceipt: {
              classification: 'unchanged',
              baseline: EFFECT_BASELINE,
              after: EFFECT_BASELINE,
            },
            logicalOperationId: operationId,
          },
        ],
        logicalOperations: [
          {
            sequence: 1,
            operationId,
            playbookId: 'code',
            runtimeSessionId: EFFECT_BOUNDARY.runtimeSessionId,
            boundaryIds: [EFFECT_BOUNDARY.boundaryId],
            originalBaseline: EFFECT_BASELINE,
            checkpoint: EFFECT_BASELINE,
            checkpointRestorationEligible: false,
          },
        ],
      }),
    ).toThrow('must be both present or both absent');

    expect(() =>
      assertPlaybookEffectLedger({
        schemaVersion: 1,
        revision: 0,
        boundaries: [],
        logicalOperations: [],
        internal: true,
      }),
    ).toThrow('internal is not a declared property');
  });

  it('admits the pre-existing accounting only where it is lawful (DR-062)', () => {
    const dirtyBaseline = effectObservation({
      'boss.txt': { kind: 'untracked' },
      'kept.txt': { kind: 'untracked' },
    });
    const commitAfter = effectObservation(
      { 'kept.txt': { kind: 'untracked' } },
      '2'.repeat(40),
    );
    const alteredAfter = effectObservation({
      'boss.txt': { kind: 'untracked', identity: 'later' },
      'kept.txt': { kind: 'untracked' },
      'new.txt': { kind: 'untracked' },
    });
    const ledger = (physicalReceipt: JsonValue, after: JsonValue) => ({
      schemaVersion: 1,
      revision: 1,
      boundaries: [
        {
          ...EFFECT_BOUNDARY,
          dispositions: ['one-descendant-commit'],
          baseline: dirtyBaseline,
          after,
          physicalReceipt,
        },
      ],
      logicalOperations: [],
    });
    const commitReceipt = (preExisting?: JsonValue) => ({
      classification: 'one-descendant-commit',
      baseline: dirtyBaseline,
      after: commitAfter,
      commitOid: commitAfter.head,
      ...(preExisting === undefined ? {} : { preExisting }),
    });
    const worktreeReceipt = (preExisting?: JsonValue) => ({
      classification: 'worktree-only-change',
      baseline: dirtyBaseline,
      after: alteredAfter,
      ...(preExisting === undefined ? {} : { preExisting }),
    });

    // An absorbed baseline entry proves the commit that carried it.
    expect(
      assertPlaybookEffectLedger(
        ledger(
          commitReceipt({ absorbed: ['boss.txt'], altered: [], lost: [] }),
          commitAfter,
        ),
      ).boundaries[0]!.physicalReceipt!.preExisting,
    ).toEqual({ absorbed: ['boss.txt'], altered: [], lost: [] });
    expect(
      assertPlaybookEffectLedger(
        ledger(
          commitReceipt({ absorbed: [], altered: ['boss.txt'], lost: [] }),
          commitAfter,
        ),
      ).boundaries[0]!.physicalReceipt!.preExisting,
    ).toEqual({ absorbed: [], altered: ['boss.txt'], lost: [] });
    expect(
      assertPlaybookEffectLedger(
        ledger(
          worktreeReceipt({ absorbed: [], altered: ['boss.txt'], lost: [] }),
          alteredAfter,
        ),
      ).boundaries[0]!.physicalReceipt!.preExisting,
    ).toEqual({ absorbed: [], altered: ['boss.txt'], lost: [] });
    expect(
      assertPlaybookEffectLedger(
        ledger(
          {
            classification: 'observation-ambiguous',
            baseline: dirtyBaseline,
            after: alteredAfter,
            preExisting: { absorbed: [], altered: [], lost: ['boss.txt'] },
          },
          alteredAfter,
        ),
      ).boundaries[0]!.physicalReceipt!.preExisting,
    ).toEqual({ absorbed: [], altered: [], lost: ['boss.txt'] });

    // A receipt stored before DR-062 carries no member and still validates.
    const legacyAfter = effectObservation(
      {
        'boss.txt': { kind: 'untracked' },
        'kept.txt': { kind: 'untracked' },
        'new.txt': { kind: 'untracked' },
      },
      dirtyBaseline.head,
    );
    expect(
      assertPlaybookEffectLedger(
        ledger(
          {
            classification: 'worktree-only-change',
            baseline: dirtyBaseline,
            after: legacyAfter,
          },
          legacyAfter,
        ),
      ).boundaries[0]!.physicalReceipt,
    ).not.toHaveProperty('preExisting');

    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          {
            classification: 'unchanged',
            baseline: dirtyBaseline,
            after: dirtyBaseline,
            preExisting: { absorbed: [], altered: [], lost: ['boss.txt'] },
          },
          dirtyBaseline,
        ),
      ),
    ).toThrow('preExisting is not permitted for unchanged');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          commitReceipt({ absorbed: [], altered: [], lost: [] }),
          commitAfter,
        ),
      ),
    ).toThrow('must name at least one baseline path');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(commitReceipt({ absorbed: ['boss.txt'] }), commitAfter),
      ),
    ).toThrow('altered must be an array of baseline paths');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          commitReceipt({
            absorbed: ['boss.txt'],
            altered: [],
            lost: [],
            carried: [],
          }),
          commitAfter,
        ),
      ),
    ).toThrow('carried is not a declared property');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          worktreeReceipt({
            absorbed: [],
            altered: ['kept.txt', 'boss.txt'],
            lost: [],
          }),
          alteredAfter,
        ),
      ),
    ).toThrow('altered must be sorted and unique');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          worktreeReceipt({
            absorbed: [],
            altered: ['boss.txt', 'boss.txt'],
            lost: [],
          }),
          alteredAfter,
        ),
      ),
    ).toThrow('altered must be sorted and unique');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          commitReceipt({
            absorbed: ['boss.txt'],
            altered: ['boss.txt'],
            lost: [],
          }),
          commitAfter,
        ),
      ),
    ).toThrow('lists "boss.txt" twice');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          commitReceipt({ absorbed: ['absent.txt'], altered: [], lost: [] }),
          commitAfter,
        ),
      ),
    ).toThrow('names a path outside the baseline projection');

    // The accounting and the two observations must agree exactly.
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          commitReceipt({ absorbed: [], altered: [], lost: ['boss.txt'] }),
          commitAfter,
        ),
      ),
    ).toThrow('must change HEAD and account for its complete baseline projection');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          commitReceipt({ absorbed: ['kept.txt'], altered: [], lost: [] }),
          commitAfter,
        ),
      ),
    ).toThrow('must change HEAD and account for its complete baseline projection');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(commitReceipt(), commitAfter),
      ),
    ).toThrow('must change HEAD and account for its complete baseline projection');
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          worktreeReceipt({ absorbed: ['boss.txt'], altered: [], lost: [] }),
          alteredAfter,
        ),
      ),
    ).toThrow(
      'must preserve HEAD, change the projection, and account for every altered baseline entry',
    );
    expect(() =>
      assertPlaybookEffectLedger(
        ledger(
          worktreeReceipt({ absorbed: [], altered: ['kept.txt'], lost: [] }),
          alteredAfter,
        ),
      ),
    ).toThrow(
      'must preserve HEAD, change the projection, and account for every altered baseline entry',
    );
  });

  it('admits only append-and-evidence monotonic extensions', () => {
    const baseline = {
      schemaVersion: 1,
      revision: 1,
      boundaries: [EFFECT_BOUNDARY],
      logicalOperations: [],
    };
    const operationId = '10000000-0000-4000-8000-000000000004';
    const current = {
      schemaVersion: 1,
      revision: 2,
      boundaries: [
        {
          ...EFFECT_BOUNDARY,
          finalText: 'Done.',
          correctionBudget: { limit: 1, spent: true },
          logicalOperationId: operationId,
        },
      ],
      logicalOperations: [
        {
          sequence: 1,
          operationId,
          playbookId: 'code',
          runtimeSessionId: EFFECT_BOUNDARY.runtimeSessionId,
          boundaryIds: [EFFECT_BOUNDARY.boundaryId],
          originalBaseline: EFFECT_BASELINE,
          checkpointRestorationEligible: false,
        },
      ],
    };

    expect(isPlaybookEffectLedgerMonotonicExtension(baseline, current)).toBe(
      true,
    );
    expect(isPlaybookEffectLedgerMonotonicExtension(current, baseline)).toBe(
      false,
    );
    const bound = {
      ...current,
      revision: 3,
      boundaries: [
        {
          ...current.boundaries[0],
          after: EFFECT_BASELINE,
          physicalReceipt: {
            classification: 'unchanged',
            baseline: EFFECT_BASELINE,
            after: EFFECT_BASELINE,
          },
        },
      ],
      logicalOperations: [
        {
          ...current.logicalOperations[0],
          checkpoint: EFFECT_BASELINE,
          pendingQuestion: {
            questionId: 'runFirstPhase',
            asker: { kind: 'role', roleId: 'coder' },
            question: 'Which target?',
            sourceItem: 'CODE-1',
          },
          playerContinuation: { resumeToken: 'thread-1' },
          checkpointRestorationEligible: true,
        },
      ],
    };
    const consumed = {
      ...bound,
      revision: 4,
      logicalOperations: [current.logicalOperations[0]],
    };
    expect(isPlaybookEffectLedgerMonotonicExtension(current, bound)).toBe(true);
    expect(isPlaybookEffectLedgerMonotonicExtension(bound, consumed)).toBe(
      true,
    );
    expect(
      isPlaybookEffectLedgerMonotonicExtension(current, {
        ...current,
        revision: 3,
        boundaries: [
          {
            ...current.boundaries[0],
            correctionBudget: { limit: 1, spent: false },
          },
        ],
      }),
    ).toBe(false);

    const firstCandidate = { guard: 'complete' };
    const correctedCandidate = { guard: 'complete', irNumber: '048' };
    const spentCandidateLedger = {
      ...baseline,
      revision: 2,
      boundaries: [
        {
          ...EFFECT_BOUNDARY,
          semanticCandidate: firstCandidate,
          correctionBudget: { limit: 1, spent: true },
        },
      ],
    };
    const unspentCandidateLedger = {
      ...spentCandidateLedger,
      boundaries: [
        {
          ...spentCandidateLedger.boundaries[0],
          correctionBudget: { limit: 1, spent: false },
        },
      ],
    };
    const correctedCandidateLedger = {
      ...spentCandidateLedger,
      revision: 3,
      boundaries: [
        {
          ...spentCandidateLedger.boundaries[0],
          semanticCandidate: correctedCandidate,
          initialSemanticCandidate: firstCandidate,
        },
      ],
    };
    expect(
      isPlaybookEffectLedgerMonotonicExtension(
        spentCandidateLedger,
        correctedCandidateLedger,
      ),
    ).toBe(true);
    expect(
      isPlaybookEffectLedgerMonotonicExtension(
        correctedCandidateLedger,
        {
          ...correctedCandidateLedger,
          revision: 4,
          boundaries: [
            {
              ...correctedCandidateLedger.boundaries[0],
              semanticCandidate: { guard: 'complete', irNumber: '049' },
            },
          ],
        },
      ),
    ).toBe(false);
    expect(
      isPlaybookEffectLedgerMonotonicExtension(spentCandidateLedger, {
        ...correctedCandidateLedger,
        boundaries: [
          {
            ...correctedCandidateLedger.boundaries[0],
            initialSemanticCandidate: { guard: 'other' },
          },
        ],
      }),
    ).toBe(false);
    expect(
      isPlaybookEffectLedgerMonotonicExtension(baseline, {
        ...baseline,
        revision: 2,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            semanticCandidate: correctedCandidate,
            initialSemanticCandidate: firstCandidate,
            correctionBudget: { limit: 1, spent: true },
          },
        ],
      }),
    ).toBe(true);
    expect(
      isPlaybookEffectLedgerMonotonicExtension(
        unspentCandidateLedger,
        correctedCandidateLedger,
      ),
    ).toBe(true);
    expect(
      isPlaybookEffectLedgerMonotonicExtension(
        {
          ...baseline,
          boundaries: [
            {
              ...EFFECT_BOUNDARY,
              correctionBudget: { limit: 1, spent: true },
            },
          ],
        },
        correctedCandidateLedger,
      ),
    ).toBe(false);
    expect(
      isPlaybookEffectLedgerMonotonicExtension(spentCandidateLedger, {
        ...spentCandidateLedger,
        revision: 3,
        boundaries: [
          {
            ...spentCandidateLedger.boundaries[0],
            initialSemanticCandidate: { guard: 'other' },
          },
        ],
      }),
    ).toBe(false);
    expect(() =>
      assertPlaybookEffectLedger({
        ...baseline,
        revision: 2,
        boundaries: [
          {
            ...EFFECT_BOUNDARY,
            semanticCandidate: firstCandidate,
            initialSemanticCandidate: { guard: 'other' },
          },
        ],
      }),
    ).toThrow('initialSemanticCandidate requires a spent budget');
  });

  // DR-115 / playbook-runtime-69: the members a completed boundary records
  // and the bound group of a call that keeps a baseline without a question.
  describe('check, call receipt, named commit, and call bindings', () => {
    const operationId = '10000000-0000-4000-8000-000000000004';
    const writable = ['deferred', 'one-descendant-commit'];
    const draft = effectObservation({ 'draft.txt': { kind: 'untracked' } });
    const more = effectObservation({
      'draft.txt': { kind: 'untracked' },
      'more.txt': { kind: 'untracked' },
    });
    const first = {
      ...EFFECT_BOUNDARY,
      dispositions: writable,
      after: draft,
      physicalReceipt: {
        classification: 'worktree-only-change',
        baseline: EFFECT_BASELINE,
        after: draft,
      },
      check: 'passed',
      logicalOperationId: operationId,
    };
    const second = {
      ...EFFECT_BOUNDARY,
      sequence: 2,
      boundaryId: '10000000-0000-4000-8000-000000000005',
      turnId: 2,
      callId: 'player-2',
      dispositions: writable,
      baseline: draft,
      after: more,
      physicalReceipt: {
        classification: 'worktree-only-change',
        baseline: draft,
        after: more,
      },
      check: 'passed',
      callReceipt: {
        classification: 'worktree-only-change',
        baseline: EFFECT_BASELINE,
        after: more,
      },
      logicalOperationId: operationId,
    };
    const operation = (extra: Record<string, JsonValue> = {}) => ({
      sequence: 1,
      operationId,
      playbookId: 'code',
      runtimeSessionId: EFFECT_BOUNDARY.runtimeSessionId,
      boundaryIds: [first.boundaryId, second.boundaryId],
      originalBaseline: EFFECT_BASELINE,
      checkpointRestorationEligible: false,
      ...extra,
    });
    const ledger = (
      boundaries: readonly JsonValue[],
      logicalOperations: readonly JsonValue[] = [],
      revision = 1,
    ) => ({ schemaVersion: 1, revision, boundaries, logicalOperations });
    const question = {
      questionId: 'code.coder',
      asker: { kind: 'role', roleId: 'coder' },
      question: 'May I continue?',
    };
    const committed = effectObservation({}, '2'.repeat(40));
    const commitBoundary = (extra: Record<string, JsonValue> = {}) => ({
      ...EFFECT_BOUNDARY,
      dispositions: ['one-descendant-commit'],
      after: committed,
      physicalReceipt: {
        classification: 'one-descendant-commit',
        baseline: EFFECT_BASELINE,
        after: committed,
        commitOid: committed.head,
      },
      ...extra,
    });

    it('admits the check and the call receipt only with their physical receipt', () => {
      expect(
        assertPlaybookEffectLedger(ledger([first, second], [operation()]))
          .boundaries[1]!.callReceipt,
      ).toEqual(second.callReceipt);
      expect(
        assertPlaybookEffectLedger(
          ledger([{ ...first, check: 'failed' }, second], [operation()]),
        ).boundaries[0]!.check,
      ).toBe('failed');
      // Recovery and older releases complete a boundary without either.
      const { check: _check, callReceipt: _callReceipt, ...bare } = second;
      expect(() =>
        assertPlaybookEffectLedger(ledger([first, bare], [operation()])),
      ).not.toThrow();

      expect(() =>
        assertPlaybookEffectLedger(
          ledger([{ ...first, check: 'maybe' }, second], [operation()]),
        ),
      ).toThrow('check must be passed or failed');
      expect(() =>
        assertPlaybookEffectLedger(
          ledger([{ ...EFFECT_BOUNDARY, check: 'passed' }]),
        ),
      ).toThrow('check requires an atomic physicalReceipt');
      const {
        after: _after,
        physicalReceipt: _receipt,
        check: _started,
        ...startedSecond
      } = second;
      expect(() =>
        assertPlaybookEffectLedger(
          ledger([first, startedSecond], [operation()]),
        ),
      ).toThrow('callReceipt requires an atomic physicalReceipt');
      const { logicalOperationId: _id, ...standalone } = second;
      expect(() =>
        assertPlaybookEffectLedger(
          ledger([{ ...standalone, sequence: 1 }]),
        ),
      ).toThrow('callReceipt requires a logical operation');
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [
              {
                ...first,
                callReceipt: first.physicalReceipt,
              },
              second,
            ],
            [operation()],
          ),
        ),
      ).toThrow("operation's first boundary and cannot carry a callReceipt");
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [
              first,
              { ...second, callReceipt: second.physicalReceipt },
            ],
            [operation()],
          ),
        ),
      ).toThrow('callReceipt.baseline must equal the original baseline');
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [
              first,
              {
                ...second,
                callReceipt: { ...second.callReceipt, after: draft },
              },
            ],
            [operation()],
          ),
        ),
      ).toThrow('callReceipt.after does not match');
      // Without an after observation the call receipt is ambiguous and has
      // none either.
      const { after: _noAfter, ...ambiguousSecond } = second;
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [
              first,
              {
                ...ambiguousSecond,
                physicalReceipt: {
                  classification: 'observation-ambiguous',
                  baseline: draft,
                },
                check: 'failed',
                callReceipt: {
                  classification: 'observation-ambiguous',
                  baseline: EFFECT_BASELINE,
                },
              },
            ],
            [operation()],
          ),
        ),
      ).not.toThrow();
    });

    it('admits a named commit only at the after HEAD of a boundary that may only commit', () => {
      expect(
        assertPlaybookEffectLedger(
          ledger([commitBoundary({ namedCommit: committed.head })]),
        ).boundaries[0]!.namedCommit,
      ).toBe(committed.head);
      for (const malformed of [
        commitBoundary({ namedCommit: '3'.repeat(40) }),
        commitBoundary({ namedCommit: 'HEAD' }),
        commitBoundary({
          namedCommit: committed.head,
          dispositions: ['one-descendant-commit', 'unchanged'],
        }),
        {
          ...EFFECT_BOUNDARY,
          dispositions: ['one-descendant-commit'],
          namedCommit: committed.head,
        },
        {
          ...EFFECT_BOUNDARY,
          after: EFFECT_BASELINE,
          physicalReceipt: {
            classification: 'unchanged',
            baseline: EFFECT_BASELINE,
            after: EFFECT_BASELINE,
          },
          namedCommit: EFFECT_BASELINE.head,
        },
      ]) {
        expect(() => assertPlaybookEffectLedger(ledger([malformed]))).toThrow(
          'namedCommit must equal the after HEAD',
        );
      }
    });

    it('admits a bound call without a question and the relaxed group rules', () => {
      expect(
        assertPlaybookEffectLedger(
          ledger(
            [first, second],
            [operation({ checkpoint: more, playerContinuation: 'thread-2' })],
          ),
        ).logicalOperations[0],
      ).not.toHaveProperty('pendingQuestion');
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [first, second],
            [
              operation({
                checkpoint: more,
                playerContinuation: 'thread-2',
                checkpointRestorationEligible: true,
              }),
            ],
          ),
        ),
      ).not.toThrow();
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [first, second],
            [
              operation({
                checkpoint: more,
                pendingQuestion: question,
                playerContinuation: 'thread-2',
              }),
            ],
          ),
        ),
      ).not.toThrow();
      // A held call keeps the baseline of an exchange whose end failed.
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [first, { ...second, check: 'failed' }],
            [operation({ checkpoint: draft, playerContinuation: 'thread-2' })],
          ),
        ),
      ).not.toThrow();

      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [first, second],
            [operation({ checkpoint: draft, playerContinuation: 'thread-2' })],
          ),
        ),
      ).toThrow('checkpoint must equal its latest boundary after');
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [first, second],
            [operation({ pendingQuestion: question })],
          ),
        ),
      ).toThrow('pendingQuestion requires checkpoint and playerContinuation');
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [first, second],
            [
              operation({
                checkpoint: more,
                pendingQuestion: question,
              }),
            ],
          ),
        ),
      ).toThrow('must be both present or both absent');
      expect(() =>
        assertPlaybookEffectLedger(
          ledger(
            [first, second],
            [operation({ checkpointRestorationEligible: true })],
          ),
        ),
      ).toThrow(
        'checkpointRestorationEligible requires checkpoint and playerContinuation',
      );
    });

    it('requires every cohort member to carry the identical check', () => {
      const member = (
        sequence: number,
        roleId: string,
        check?: string,
      ) => ({
        ...EFFECT_BOUNDARY,
        sequence,
        boundaryId: `10000000-0000-4000-8000-00000000001${sequence}`,
        callId: `${roleId}-1`,
        roleId,
        cohortId: '10000000-0000-4000-8000-000000000020',
        after: EFFECT_BASELINE,
        physicalReceipt: {
          classification: 'unchanged',
          baseline: EFFECT_BASELINE,
          after: EFFECT_BASELINE,
        },
        ...(check === undefined ? {} : { check }),
      });
      expect(() =>
        assertPlaybookEffectLedger(
          ledger([member(1, 'coder', 'passed'), member(2, 'reviewer', 'passed')]),
        ),
      ).not.toThrow();
      expect(() =>
        assertPlaybookEffectLedger(
          ledger([member(1, 'coder'), member(2, 'reviewer')]),
        ),
      ).not.toThrow();
      expect(() =>
        assertPlaybookEffectLedger(
          ledger([member(1, 'coder', 'passed'), member(2, 'reviewer')]),
        ),
      ).toThrow('is not one contiguous all-unchanged boundary group');
      expect(() =>
        assertPlaybookEffectLedger(
          ledger([
            member(1, 'coder', 'passed'),
            member(2, 'reviewer', 'failed'),
          ]),
        ),
      ).toThrow('is not one contiguous all-unchanged boundary group');
    });

    it('writes the check and call receipt with the receipt and the named commit once', () => {
      const { after: _a, physicalReceipt: _p, check: _c, callReceipt: _r, ...started } =
        second;
      const startedLedger = ledger([first, started], [operation()], 1);
      const completed = ledger([first, second], [operation()], 2);
      expect(
        isPlaybookEffectLedgerMonotonicExtension(startedLedger, completed),
      ).toBe(true);
      const { check: _c2, callReceipt: _r2, ...bare } = second;
      const bareLedger = ledger([first, bare], [operation()], 2);
      expect(
        isPlaybookEffectLedgerMonotonicExtension(
          bareLedger,
          ledger([first, { ...bare, check: 'passed' }], [operation()], 3),
        ),
      ).toBe(false);
      expect(
        isPlaybookEffectLedgerMonotonicExtension(
          bareLedger,
          ledger(
            [first, { ...bare, callReceipt: second.callReceipt }],
            [operation()],
            3,
          ),
        ),
      ).toBe(false);
      expect(
        isPlaybookEffectLedgerMonotonicExtension(
          completed,
          ledger([first, { ...second, check: 'failed' }], [operation()], 3),
        ),
      ).toBe(false);
      expect(
        isPlaybookEffectLedgerMonotonicExtension(
          completed,
          ledger([first, bare], [operation()], 3),
        ),
      ).toBe(false);

      const complete = ledger([commitBoundary()], [], 1);
      const named = ledger(
        [commitBoundary({ namedCommit: committed.head })],
        [],
        2,
      );
      expect(isPlaybookEffectLedgerMonotonicExtension(complete, named)).toBe(
        true,
      );
      expect(isPlaybookEffectLedgerMonotonicExtension(named, complete)).toBe(
        false,
      );
    });
  });
});

describe('semantic outcome reconciliation', () => {
  const outcomes = {
    complete: {
      fields: {
        summary: 'presentation',
        irNumber: 'semantic',
        settledBy: 'runtime',
      },
      repositoryDisposition: 'unchanged',
    },
    committed: {
      fields: { irTask: 'semantic', latestCommit: 'effect' },
      repositoryDisposition: 'one-descendant-commit',
    },
    needsBossReply: {
      fields: { question: 'presentation' },
      repositoryDisposition: 'deferred',
    },
  } as const;

  const unchangedReceipt = {
    classification: 'unchanged',
    baseline: EFFECT_BASELINE,
    after: EFFECT_BASELINE,
  } as const;

  // An exclusively `unchanged` boundary: the only shape a
  // `concurrent-or-foreign-change` receipt is admissible against (DR-040 §2).
  const unchangedOnlyOutcomes = {
    reviewed: {
      fields: { verdict: 'semantic' },
      repositoryDisposition: 'unchanged',
    },
  } as const;

  it('requires matching complete producing evidence and keeps legacy exact runtime fields', () => {
    const semanticCandidate = { guard: 'complete' };
    const finalText = 'Review complete.';
    const description = 'The review is complete. Output shall include `origin: <accepted physical boundary ID>`.';
    const boundary: PlaybookEffectBoundary = {
      ...EFFECT_BOUNDARY,
      dispositions: ['unchanged'],
      cohortId: '10000000-0000-4000-8000-000000000005',
      sourceOutcomeSchema: { complete: description },
      after: EFFECT_BASELINE,
      physicalReceipt: unchangedReceipt,
      finalText,
      semanticCandidate,
    };
    const producingBoundary = { expectedBoundaryId: boundary.boundaryId, boundary };
    const mapped = {
      outcomes: {
        complete: {
          fields: { origin: 'runtime' },
          repositoryDisposition: 'unchanged',
          runtimeFieldSources: { origin: 'acceptedPhysicalBoundaryId' },
        },
      },
      semanticCandidate,
      finalText,
      receipt: unchangedReceipt,
      producingBoundary,
    } as const;
    expect(reconcilePlaybookSemanticEvidence(mapped)).toMatchObject({
      status: 'resolved',
      output: { guard: 'complete', origin: boundary.boundaryId },
    });

    const { after: _after, physicalReceipt: _receipt, ...incomplete } = boundary;
    const { semanticCandidate: _candidate, ...unjudged } = boundary;
    const sibling = {
      ...boundary,
      sequence: 2,
      boundaryId: '10000000-0000-4000-8000-000000000004',
      callId: 'player-2',
      roleId: 'secondReviewer',
      sourceStateId: 'run-second-reviewer',
    };
    expect(reconcilePlaybookSemanticEvidence({
      ...mapped,
      producingBoundary: { expectedBoundaryId: sibling.boundaryId, boundary: sibling },
    })).toMatchObject({ status: 'resolved', output: { origin: sibling.boundaryId } });
    const otherHead = effectObservation({}, '2'.repeat(40));
    const wrongReceipt = {
      ...boundary,
      baseline: otherHead,
      after: otherHead,
      physicalReceipt: { ...unchangedReceipt, baseline: otherHead, after: otherHead },
    };
    const invalidBoundaries = [
      incomplete,
      sibling,
      wrongReceipt,
      { ...boundary, finalText: 'Another reply.' },
      unjudged,
      { ...boundary, semanticCandidate: { guard: 'another' } },
      { ...boundary, sourceOutcomeSchema: { another: description } },
    ];
    for (const input of [
      { ...mapped, producingBoundary: undefined },
      { ...mapped, runtimeFields: { origin: boundary.boundaryId } },
      ...invalidBoundaries.map((boundary) => ({ ...mapped, producingBoundary: { ...producingBoundary, boundary } })),
    ]) {
      const result = reconcilePlaybookSemanticEvidence(input);
      expect(result.status).toBe('unresolved');
      expect(result).not.toHaveProperty('output');
    }

    const legacy = {
      ...mapped,
      outcomes: { complete: { fields: { sourceReviewId: 'runtime' }, repositoryDisposition: 'unchanged' } },
    } as const;
    expect(reconcilePlaybookSemanticEvidence(legacy)).toMatchObject({
      status: 'unresolved', reason: 'missing-runtime-evidence',
    });
    expect(reconcilePlaybookSemanticEvidence({
      ...legacy, runtimeFields: { sourceReviewId: 'legacy-evidence' },
    })).toMatchObject({
      status: 'resolved', output: { guard: 'complete', sourceReviewId: 'legacy-evidence' },
    });
  });

  it('assembles exact detached output without interpreting presentation prose', () => {
    const semanticCandidate = { guard: 'complete', irNumber: '048' };
    const runtimeFields = { settledBy: 'runtime-transition' };
    const result = reconcilePlaybookSemanticEvidence({
      outcomes,
      semanticCandidate,
      finalText: `  Completed at ${'f'.repeat(40)}.  `,
      receipt: unchangedReceipt,
      runtimeFields,
    });

    expect(result).toEqual({
      status: 'resolved',
      output: {
        guard: 'complete',
        summary: `Completed at ${'f'.repeat(40)}.`,
        irNumber: '048',
        settledBy: 'runtime-transition',
      },
      evidence: {
        finalText: `  Completed at ${'f'.repeat(40)}.  `,
        semanticCandidate: { guard: 'complete', irNumber: '048' },
      },
    });
    expect(Object.isFrozen(result)).toBe(true);
    if (result.status === 'unresolved') throw new Error('expected resolution');
    expect(Object.isFrozen(result.output)).toBe(true);
    expect(Object.isFrozen(result.evidence.semanticCandidate)).toBe(true);

    semanticCandidate.irNumber = 'mutated';
    runtimeFields.settledBy = 'mutated';
    expect(result.output.irNumber).toBe('048');
    expect(result.output.settledBy).toBe('runtime-transition');
  });

  it('takes commit identity only from a matching one-descendant receipt', () => {
    const commit = '2'.repeat(40);
    const result = reconcilePlaybookSemanticEvidence({
      outcomes,
      semanticCandidate: { guard: 'committed', irTask: 'task 9' },
      finalText: `I claim ${'9'.repeat(40)}.`,
      receipt: {
        classification: 'one-descendant-commit',
        baseline: EFFECT_BASELINE,
        after: { ...EFFECT_BASELINE, head: commit },
        commitOid: commit,
      },
    });

    expect(result).toMatchObject({
      status: 'resolved',
      output: {
        guard: 'committed',
        irTask: 'task 9',
        latestCommit: commit,
      },
    });
  });

  // DR-088 §1: a receipt listing several new commits proves a commit outcome
  // with its last commit, and against an arm that must leave the repository
  // unchanged it reads as more than one commit.
  it('takes a receipt of several new commits as the commit outcome', () => {
    const [first, second] = ['2'.repeat(40), '3'.repeat(40)];
    const receipt = {
      classification: 'one-descendant-commit',
      baseline: EFFECT_BASELINE,
      after: { ...EFFECT_BASELINE, head: second },
      commitOid: second,
      commits: [first, second],
    } as const;
    expect(
      reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: { guard: 'committed', irTask: 'task 9' },
        finalText: 'Committed twice.',
        receipt,
      }),
    ).toMatchObject({
      status: 'resolved',
      output: { guard: 'committed', latestCommit: second },
    });
    expect(
      reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: { guard: 'complete', irNumber: '048' },
        finalText: 'Complete.',
        receipt,
        runtimeFields: { settledBy: 'runtime-transition' },
      }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'repository-disposition-mismatch',
      cause: {
        code: 'commits-more-than-one',
        evidence: {
          required: 'unchanged',
          observed: 'multiple-commits',
          baselineHead: '1'.repeat(40),
          afterHead: second,
        },
      },
    });
  });

  it.each([
    ['a single commit', ['3'.repeat(40)]],
    ['a list not ending at the commit OID', ['3'.repeat(40), '2'.repeat(40)]],
    ['a repeated commit', ['2'.repeat(40), '2'.repeat(40), '3'.repeat(40)]],
    ['the baseline HEAD', ['1'.repeat(40), '3'.repeat(40)]],
    ['a malformed OID', ['2'.repeat(39), '3'.repeat(40)]],
  ] as const)('rejects a commit list holding %s', (_label, commits) => {
    const head = '3'.repeat(40);
    expect(
      reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: { guard: 'committed', irTask: 'task 9' },
        finalText: 'Committed.',
        receipt: {
          classification: 'one-descendant-commit',
          baseline: EFFECT_BASELINE,
          after: { ...EFFECT_BASELINE, head },
          commitOid: head,
          commits,
        },
      }),
    ).toMatchObject({ status: 'unresolved', reason: 'invalid-repository-receipt' });
  });

  it('rejects a commit list on any receipt but one-descendant-commit', () => {
    expect(
      reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: { guard: 'committed', irTask: 'task 9' },
        finalText: `Kept ${'1'.repeat(40)}.`,
        receipt: {
          ...unchangedReceipt,
          commits: ['2'.repeat(40), '1'.repeat(40)],
        },
      }),
    ).toMatchObject({ status: 'unresolved', reason: 'invalid-repository-receipt' });
  });

  // DR-088 §2: over an unchanged receipt, a commit arm of a call that
  // declares no unchanged outcome takes the commit already at HEAD exactly
  // when the final text names it as a word.
  describe('the commit already at HEAD', () => {
    const head = `dfe4e73${'a'.repeat(33)}`;
    const atHead = effectObservation({}, head);
    const unchangedAtHead = {
      classification: 'unchanged',
      baseline: atHead,
      after: atHead,
    } as const;
    const commitOrAsk = {
      committed: outcomes.committed,
      needsBossReply: outcomes.needsBossReply,
    } as const;
    const reconcileWith = (
      finalText: string,
      receipt: unknown = unchangedAtHead,
      declared: typeof outcomes | typeof commitOrAsk = commitOrAsk,
    ) =>
      reconcilePlaybookSemanticEvidence({
        outcomes: declared,
        semanticCandidate: { guard: 'committed', irTask: 'task 9' },
        finalText,
        receipt,
      });

    it.each([
      ['its full OID', `The design was already committed as ${head}.`],
      ['a seven-digit abbreviation', `Kept \`${head.slice(0, 7)}\` as committed.`],
      ['an uppercase abbreviation', `Kept ${head.slice(0, 12).toUpperCase()}.`],
    ])('resolves when the final text names %s', (_label, finalText) => {
      expect(reconcileWith(finalText)).toMatchObject({
        status: 'resolved',
        output: { guard: 'committed', irTask: 'task 9', latestCommit: head },
      });
    });

    it.each([
      ['no commit', 'Kept the earlier commit as it is.'],
      ['six digits', `Kept ${head.slice(0, 6)}.`],
      ['digits inside a longer word', `Kept x${head.slice(0, 7)}.`],
      ['another commit', `Kept ${'9'.repeat(40)}.`],
    ])('keeps commit-missing when the final text names %s', (_label, finalText) => {
      expect(reconcileWith(finalText)).toMatchObject({
        status: 'unresolved',
        reason: 'repository-disposition-mismatch',
        cause: {
          code: 'commit-missing',
          evidence: { required: 'one-descendant-commit', observed: 'unchanged' },
        },
      });
    });

    it('keeps commit-missing where the call declares an unchanged outcome', () => {
      expect(
        reconcileWith(`Already committed as ${head}.`, unchangedAtHead, outcomes),
      ).toMatchObject({ status: 'unresolved', cause: { code: 'commit-missing' } });
    });

    it('keeps commit-missing beside uncommitted changes', () => {
      expect(
        reconcileWith(`Already committed as ${head}.`, {
          classification: 'worktree-only-change',
          baseline: atHead,
          after: effectObservation(
            { 'draft.md': { kind: 'untracked', identity: 'sha256:draft' } },
            head,
          ),
        }),
      ).toMatchObject({
        status: 'unresolved',
        cause: {
          code: 'commit-missing',
          evidence: { paths: { uncommitted: ['draft.md'] } },
        },
      });
    });

    it('keeps commit-missing over an unborn HEAD', () => {
      const unborn = effectObservation({}, '0'.repeat(40));
      expect(
        reconcileWith(`Nothing yet at ${'0'.repeat(7)}.`, {
          classification: 'unchanged',
          baseline: unborn,
          after: unborn,
        }),
      ).toMatchObject({ status: 'unresolved', cause: { code: 'commit-missing' } });
    });
  });

  it.each([
    ['unchanged', unchangedReceipt],
    [
      'worktree-only-change',
      {
        classification: 'worktree-only-change',
        baseline: EFFECT_BASELINE,
        after: effectObservation({
          'question.txt': { kind: 'untracked', identity: 'sha256:question' },
        }),
      },
    ],
  ] as const)(
    'admits deferred output from a complete same-HEAD %s receipt',
    (_classification, receipt) => {
      const result = reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: { guard: 'needsBossReply' },
        finalText: '  Which target should I update?  ',
        receipt,
      });

      expect(result).toMatchObject({
        status: 'deferred',
        output: {
          guard: 'needsBossReply',
          question: 'Which target should I update?',
        },
      });
    },
  );

  // call-continuation-2 / -6: a question after the call's own commit is
  // admitted where the exchange passed its repository check, and refused
  // where it failed or, without a recorded check, where HEAD moved.
  it.each([
    ['passed', 'deferred'],
    ['failed', 'unresolved'],
    [undefined, 'unresolved'],
  ] as const)(
    'reads a question over a commit with check %s as %s',
    (check, status) => {
      const committedHead = '2'.repeat(40);
      const result = reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: { guard: 'needsBossReply' },
        finalText: 'Which target should I update next?',
        receipt: {
          classification: 'one-descendant-commit',
          baseline: EFFECT_BASELINE,
          after: effectObservation({}, committedHead),
          commitOid: committedHead,
        },
        ...(check === undefined ? {} : { check }),
      });
      expect(result.status).toBe(status);
    },
  );

  // DR-063 §1: an unresolved reconciliation carries a structured cause read
  // from the disposition the accepted arm required and the receipt the host
  // proved. Nothing here infers a repository fact; the receipt states it.
  it.each([
    [
      'commit-missing',
      'committed',
      {
        classification: 'worktree-only-change',
        baseline: EFFECT_BASELINE,
        after: effectObservation({
          'src/b.ts': { kind: 'modified', identity: 'sha256:b' },
          'src/a.ts': { kind: 'untracked', identity: 'sha256:a' },
        }),
      },
      {
        code: 'commit-missing',
        evidence: {
          required: 'one-descendant-commit',
          observed: 'worktree-only-change',
          baselineHead: '1'.repeat(40),
          afterHead: '1'.repeat(40),
          paths: { uncommitted: ['src/a.ts', 'src/b.ts'] },
        },
      },
    ],
    [
      'commit-residual',
      'committed',
      {
        classification: 'observation-ambiguous',
        baseline: effectObservation({
          'notes.md': { kind: 'modified', identity: 'sha256:notes' },
        }),
        after: effectObservation(
          { 'stray.txt': { kind: 'untracked', identity: 'sha256:stray' } },
          '2'.repeat(40),
        ),
        preExisting: { absorbed: [], altered: ['notes.md'], lost: [] },
      },
      {
        code: 'commit-residual',
        evidence: {
          required: 'one-descendant-commit',
          observed: 'observation-ambiguous',
          baselineHead: '1'.repeat(40),
          afterHead: '2'.repeat(40),
          paths: { uncommitted: ['stray.txt'], altered: ['notes.md'] },
        },
      },
    ],
    [
      'pre-existing-lost',
      'committed',
      {
        classification: 'observation-ambiguous',
        baseline: effectObservation({
          'notes.md': { kind: 'modified', identity: 'sha256:notes' },
        }),
        after: effectObservation({}, '2'.repeat(40)),
        preExisting: { absorbed: [], altered: [], lost: ['notes.md'] },
      },
      {
        code: 'pre-existing-lost',
        evidence: {
          required: 'one-descendant-commit',
          observed: 'observation-ambiguous',
          baselineHead: '1'.repeat(40),
          afterHead: '2'.repeat(40),
          paths: { lost: ['notes.md'] },
        },
      },
    ],
    [
      'commits-more-than-one',
      'committed',
      {
        classification: 'multiple-commits',
        baseline: EFFECT_BASELINE,
        after: effectObservation({}, '3'.repeat(40)),
      },
      {
        code: 'commits-more-than-one',
        evidence: {
          required: 'one-descendant-commit',
          observed: 'multiple-commits',
          baselineHead: '1'.repeat(40),
          afterHead: '3'.repeat(40),
        },
      },
    ],
    [
      'history-rewritten',
      'committed',
      {
        classification: 'rewritten-or-non-descendant',
        baseline: EFFECT_BASELINE,
        after: effectObservation({}, '4'.repeat(40)),
      },
      {
        code: 'history-rewritten',
        evidence: {
          required: 'one-descendant-commit',
          observed: 'rewritten-or-non-descendant',
          baselineHead: '1'.repeat(40),
          afterHead: '4'.repeat(40),
        },
      },
    ],
    [
      'foreign-change',
      'unchanged-only',
      {
        classification: 'concurrent-or-foreign-change',
        baseline: effectObservation({
          'kept.ts': { kind: 'modified', identity: 'sha256:kept' },
          'gone.ts': { kind: 'modified', identity: 'sha256:gone' },
        }),
        after: effectObservation({
          'kept.ts': { kind: 'modified', identity: 'sha256:kept' },
          'new.ts': { kind: 'untracked', identity: 'sha256:new' },
        }),
      },
      {
        code: 'foreign-change',
        evidence: {
          required: 'unchanged',
          observed: 'concurrent-or-foreign-change',
          baselineHead: '1'.repeat(40),
          afterHead: '1'.repeat(40),
          paths: { changed: ['gone.ts', 'new.ts'] },
        },
      },
    ],
    [
      'observation-unstable',
      'committed',
      {
        classification: 'observation-ambiguous',
        baseline: EFFECT_BASELINE,
      },
      {
        code: 'observation-unstable',
        evidence: {
          required: 'one-descendant-commit',
          observed: 'observation-ambiguous',
          baselineHead: '1'.repeat(40),
        },
      },
    ],
    [
      'attribution-ambiguous',
      'complete',
      {
        classification: 'observation-ambiguous',
        baseline: EFFECT_BASELINE,
        after: effectObservation({}, '5'.repeat(40)),
      },
      {
        code: 'attribution-ambiguous',
        evidence: {
          required: 'unchanged',
          observed: 'observation-ambiguous',
          baselineHead: '1'.repeat(40),
          afterHead: '5'.repeat(40),
        },
      },
    ],
  ] as const)(
    'reads %s from the required disposition and the proved receipt',
    (_code, guard, receipt, cause) => {
      // A `concurrent-or-foreign-change` receipt is only admissible where every
      // declared arm is `unchanged`, so that row carries its own outcome set.
      const result = reconcilePlaybookSemanticEvidence({
        outcomes: guard === 'unchanged-only' ? unchangedOnlyOutcomes : outcomes,
        semanticCandidate:
          guard === 'committed'
            ? { guard: 'committed', irTask: 'task 9' }
            : guard === 'unchanged-only'
              ? { guard: 'reviewed', verdict: 'approved' }
              : { guard: 'complete', irNumber: '048' },
        finalText: 'Done.',
        receipt,
        ...(guard === 'complete'
          ? { runtimeFields: { settledBy: 'runtime-transition' } }
          : {}),
      });
      expect(result).toMatchObject({
        status: 'unresolved',
        reason: 'repository-disposition-mismatch',
        cause,
      });
    },
  );

  it('bounds every cause path list to thirty-two and counts the rest', () => {
    const projection = Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => [
        `f${String(index).padStart(3, '0')}.ts`,
        { kind: 'untracked', identity: `sha256:${index}` },
      ]),
    );
    const result = reconcilePlaybookSemanticEvidence({
      outcomes,
      semanticCandidate: { guard: 'committed', irTask: 'task 9' },
      finalText: 'Done.',
      receipt: {
        classification: 'worktree-only-change',
        baseline: EFFECT_BASELINE,
        after: effectObservation(projection),
      },
    });
    if (result.status !== 'unresolved') throw new Error('expected unresolved');
    expect(result.cause.code).toBe('commit-missing');
    expect(result.cause.evidence.paths?.uncommitted).toHaveLength(32);
    expect(result.cause.evidence.paths?.truncated).toBe(8);
  });

  // DR-063 §1: every other unresolved reason is a runtime defect carrying that
  // reason, so a host never reads an unexplained failure.
  it('names every non-repository reason a runtime defect', () => {
    const base = {
      outcomes,
      semanticCandidate: { guard: 'complete', irNumber: '048' } as const,
      finalText: 'Complete.',
      receipt: unchangedReceipt,
      runtimeFields: { settledBy: 'runtime-transition' },
    };
    for (const [input, reason] of [
      [{ ...base, finalText: undefined }, 'missing-presentation-evidence'],
      [{ ...base, receipt: undefined }, 'missing-repository-receipt'],
      [
        { ...base, receipt: { classification: 'unchanged' } },
        'invalid-repository-receipt',
      ],
      [{ ...base, runtimeFields: undefined }, 'missing-runtime-evidence'],
      [
        {
          ...base,
          runtimeFields: {
            settledBy: 'runtime-transition',
            latestCommit: 'not effect evidence',
          },
        },
        'inconsistent-runtime-evidence',
      ],
    ] as const) {
      expect(reconcilePlaybookSemanticEvidence(input)).toMatchObject({
        status: 'unresolved',
        reason,
        cause: { code: 'runtime-defect', evidence: { reason } },
      });
    }
  });

  it('parks missing, malformed, or disposition-inconsistent evidence', () => {
    const candidate = { guard: 'complete', irNumber: '048' };
    const base = {
      outcomes,
      semanticCandidate: candidate,
      finalText: 'Complete.',
      receipt: unchangedReceipt,
      runtimeFields: { settledBy: 'runtime-transition' },
    };
    expect(
      reconcilePlaybookSemanticEvidence({ ...base, finalText: undefined }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'missing-presentation-evidence',
    });
    expect(
      reconcilePlaybookSemanticEvidence({ ...base, receipt: undefined }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'missing-repository-receipt',
    });
    expect(
      reconcilePlaybookSemanticEvidence({
        ...base,
        receipt: { classification: 'unchanged' },
      }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'invalid-repository-receipt',
    });
    expect(
      reconcilePlaybookSemanticEvidence({
        ...base,
        semanticCandidate: { guard: 'committed', irTask: 'task 9' },
      }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'repository-disposition-mismatch',
    });
    expect(
      reconcilePlaybookSemanticEvidence({
        ...base,
        semanticCandidate: { guard: 'needsBossReply' },
        receipt: {
          classification: 'one-descendant-commit',
          baseline: EFFECT_BASELINE,
          after: { ...EFFECT_BASELINE, head: '2'.repeat(40) },
          commitOid: '2'.repeat(40),
        },
      }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'repository-disposition-mismatch',
    });
    expect(
      reconcilePlaybookSemanticEvidence({ ...base, runtimeFields: undefined }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'missing-runtime-evidence',
    });
    expect(
      reconcilePlaybookSemanticEvidence({
        ...base,
        runtimeFields: {
          settledBy: 'runtime-transition',
          latestCommit: 'not effect evidence',
        },
      }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'inconsistent-runtime-evidence',
    });
  });

  it.each([
    ['a non-object', 'complete'],
    ['an unknown guard', { guard: 'unknown' }],
    ['a missing semantic field', { guard: 'complete' }],
    [
      'a presentation-owned field',
      { guard: 'needsBossReply', question: 'Injected by the judge.' },
    ],
    [
      'an effect-owned field',
      {
        guard: 'committed',
        irTask: 'task 9',
        latestCommit: '2'.repeat(40),
      },
    ],
    [
      'a runtime-owned field',
      {
        guard: 'complete',
        irNumber: '048',
        settledBy: 'candidate',
      },
    ],
    [
      'a semantic field off its recorded string shape',
      { guard: 'complete', irNumber: 48 },
    ],
  ])('rejects %s as a structurally invalid candidate', (_label, candidate) => {
    expect(() =>
      reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: candidate,
        finalText: 'Complete.',
        receipt: unchangedReceipt,
        semanticValueShapes: { complete: { irNumber: 'string' } },
      }),
    ).toThrow(PlaybookSemanticCandidateStructureError);
  });

  // DR-091: a field whose shape the machine revealed nothing for takes any
  // JSON value; the machine's own validator decides it after delivery.
  it('leaves a semantic field with no recorded shape to the machine', () => {
    for (const semanticValueShapes of [
      undefined,
      { committed: { irTask: 'string' } } as const,
    ]) {
      expect(
        reconcilePlaybookSemanticEvidence({
          outcomes,
          semanticCandidate: { guard: 'complete', irNumber: ['IR-048', 49] },
          finalText: 'Complete.',
          receipt: unchangedReceipt,
          runtimeFields: { settledBy: 'runtime-transition' },
          ...(semanticValueShapes === undefined ? {} : { semanticValueShapes }),
        }),
      ).toMatchObject({
        status: 'resolved',
        output: { guard: 'complete', irNumber: ['IR-048', 49] },
      });
    }
  });

  // PBRT-10 / call-continuation-6: a governed judge may read a reply as no
  // declared outcome; the reading is retained and never needs a receipt.
  it.each([
    [
      'not yet an outcome with a follow-up',
      { reading: 'not-yet', account: '  The tests are still running.  ', followUp: ' Wait for them and report. ' },
      { kind: 'not-yet', account: 'The tests are still running.', followUp: 'Wait for them and report.' },
    ],
    [
      'not yet an outcome without a follow-up',
      { reading: 'not-yet', account: 'Nothing was reported.' },
      { kind: 'not-yet', account: 'Nothing was reported.' },
    ],
    [
      'one no declared outcome can fit',
      { reading: 'none-can-fit', account: 'Only Boss can choose, and no outcome asks him.' },
      { kind: 'none-can-fit', account: 'Only Boss can choose, and no outcome asks him.' },
    ],
  ] as const)('admits a reading of %s', (_label, candidate, reading) => {
    const result = reconcilePlaybookSemanticEvidence({
      outcomes,
      semanticCandidate: candidate,
      finalText: 'Still working.',
    });
    expect(result).toEqual({
      status: 'reading',
      reading,
      evidence: { finalText: 'Still working.', semanticCandidate: candidate },
    });
    expect(Object.isFrozen(result)).toBe(true);
    if (result.status !== 'reading') throw new Error('expected a reading');
    expect(Object.isFrozen(result.reading)).toBe(true);
  });

  it.each([
    ['an unknown reading', { reading: 'maybe', account: 'Unsure.' }],
    ['a reading without an account', { reading: 'not-yet' }],
    ['a blank account', { reading: 'none-can-fit', account: '   ' }],
    ['a non-string account', { reading: 'not-yet', account: 7 }],
    ['a blank follow-up', { reading: 'not-yet', account: 'Unfinished.', followUp: ' ' }],
    ['a non-string follow-up', { reading: 'not-yet', account: 'Unfinished.', followUp: null }],
    ['a follow-up on none-can-fit', { reading: 'none-can-fit', account: 'No fit.', followUp: 'Try again.' }],
    ['an extra key', { reading: 'not-yet', account: 'Unfinished.', guard: 'complete' }],
    ['the retired blocked reply', { blocked: 'No declared outcome matches.' }],
  ])('rejects %s as a structurally invalid candidate', (_label, candidate) => {
    expect(() =>
      reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: candidate,
        finalText: 'Still working.',
        receipt: unchangedReceipt,
      }),
    ).toThrow(PlaybookSemanticCandidateStructureError);
  });

  // call-continuation-6: a contradicted outcome carries what was required
  // and what the receipt shows, worded by the one shared table.
  it('carries the contradiction of a declared outcome by its receipt', () => {
    const result = reconcilePlaybookSemanticEvidence({
      outcomes,
      semanticCandidate: { guard: 'committed', irTask: 'task 9' },
      finalText: 'Committed.',
      receipt: unchangedReceipt,
    });
    expect(result).toMatchObject({
      status: 'unresolved',
      reason: 'repository-disposition-mismatch',
      cause: { code: 'commit-missing' },
      contradiction: {
        required: 'one-descendant-commit',
        observed: 'unchanged',
        afterHead: EFFECT_BASELINE.head,
      },
    });
    if (result.status !== 'unresolved') throw new Error('expected unresolved');
    expect(
      playerContradictionFinding(
        result.contradiction!.required,
        result.contradiction!.observed,
        result.contradiction!.afterHead,
      ),
    ).toBe(
      'The repository does not bear out your reply: the step should have left one new commit and the repository shows no change.',
    );
    expect(playbookRequiredDispositionLabel('deferred')).toBe(
      'a change deferred to a later step',
    );
    expect(playbookObservedReceiptLabel('observation-ambiguous', undefined)).toBe(
      'a state that could not be read',
    );
    expect(playbookObservedReceiptLabel('observation-ambiguous', 'a'.repeat(40))).toBe(
      'a change that could not be attributed',
    );
  });

  it('rejects accessor-backed semantic evidence before reading its value', () => {
    const getter = vi.fn(() => '048');
    const candidate = { guard: 'complete' } as Record<string, unknown>;
    Object.defineProperty(candidate, 'irNumber', {
      enumerable: true,
      get: getter,
    });

    expect(() =>
      reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: candidate,
        finalText: 'Complete.',
        receipt: unchangedReceipt,
      }),
    ).toThrow(PlaybookSemanticCandidateStructureError);
    expect(getter).not.toHaveBeenCalled();
  });

  it('rejects accessor-backed effect evidence before reading its value', () => {
    const getter = vi.fn(() => '2'.repeat(40));
    const receipt: Record<string, unknown> = {
      classification: 'one-descendant-commit',
      baseline: EFFECT_BASELINE,
      after: { ...EFFECT_BASELINE, head: '2'.repeat(40) },
    };
    Object.defineProperty(receipt, 'commitOid', {
      enumerable: true,
      get: getter,
    });

    expect(
      reconcilePlaybookSemanticEvidence({
        outcomes,
        semanticCandidate: { guard: 'committed', irTask: 'task 9' },
        finalText: 'Committed.',
        receipt,
      }),
    ).toMatchObject({
      status: 'unresolved',
      reason: 'invalid-repository-receipt',
    });
    expect(getter).not.toHaveBeenCalled();
  });
});

describe('DR-032 schema-4 runtime boundaries', () => {
  const schema4Snapshot = () => ({
    schemaVersion: 4,
    playbookId: 'parent',
    machine: { status: 'active', value: 'await-boss' },
    roleResumeTokens: { coder: 'thread-1' },
    sequences: {
      trace: 12,
      turn: 3,
      judgeCall: 1,
      playerCall: 2,
      playbookCall: 0,
    },
    state: {
      value: 'await-boss',
      activeStateIds: ['await-boss'],
      tags: ['playbook.parked'],
      status: 'active',
      quiescent: true,
      stateId: 'await-boss',
    },
    pendingBossQuestions: [
      {
        questionId: 'question-1',
        asker: { kind: 'role', roleId: 'coder' },
        question: 'Which target?',
        sourceItem: 'CODE-1',
      },
    ],
    effectLedger: emptyPlaybookEffectLedger(),
  });

  it('accepts only detached schema 4 with role tokens and discriminated askers', () => {
    const source = schema4Snapshot();
    const snapshot = assertPlaybookRuntimeSnapshot(source, 'parent');
    expect(snapshot).toMatchObject({
      schemaVersion: 4,
      roleResumeTokens: { coder: 'thread-1' },
      pendingBossQuestions: [
        { asker: { kind: 'role', roleId: 'coder' } },
      ],
    });
    source.roleResumeTokens.coder = 'mutated';
    source.pendingBossQuestions[0].asker.roleId = 'mutated';
    expect(snapshot.roleResumeTokens.coder).toBe('thread-1');
    expect(snapshot.pendingBossQuestions[0].asker).toEqual({
      kind: 'role',
      roleId: 'coder',
    });
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.pendingBossQuestions[0].asker)).toBe(true);

    for (const schemaVersion of [1, 2, 3]) {
      expect(() =>
        assertPlaybookRuntimeSnapshot(
          { ...schema4Snapshot(), schemaVersion },
          'parent',
        ),
      ).toThrow('expected 4');
    }
    expect(() =>
      assertPlaybookRuntimeSnapshot(
        {
          ...schema4Snapshot(),
          pendingBossQuestions: [
            {
              questionId: 'question-1',
              player: 'coder',
              question: 'Which target?',
            },
          ],
        },
        'parent',
      ),
    ).toThrow('player is not a declared property');
  });

  it('detaches exact role bindings and rejects malformed identities', () => {
    const ports = {
      callPlayer: vi.fn(),
      callCaptain: vi.fn(),
      callJudge: vi.fn(),
      callPlaybook: vi.fn(),
      emitStatus: vi.fn(),
      emitTelemetry: vi.fn(),
    };
    const binding = {
      playerId: 'dev.coder',
      promptIdentity: 'GPT-5.6 Sol',
    };
    const captured = snapshotPlaybookSession({
      sessionId: 'root-role-binding',
      playbookId: 'code',
      rootSessionId: 'root-role-binding',
      depth: 0,
      roleBindings: { coder: binding },
      ports,
    });
    binding.playerId = 'mutated.player';
    binding.promptIdentity = 'mutated model';
    expect(captured.roleBindings).toEqual({
      coder: {
        playerId: 'dev.coder',
        promptIdentity: 'GPT-5.6 Sol',
      },
    });
    expect(Object.isFrozen(captured.roleBindings)).toBe(true);
    expect(Object.isFrozen(captured.roleBindings?.coder)).toBe(true);

    expect(() =>
      snapshotPlaybookSession({
        sessionId: 'root-bad-binding',
        playbookId: 'code',
        rootSessionId: 'root-bad-binding',
        depth: 0,
        roleBindings: {
          coder: { playerId: 'dev.coder', promptIdentity: ' ' },
        },
        ports,
      }),
    ).toThrow('promptIdentity must be a non-empty string');
    expect(() =>
      snapshotPlaybookSession({
        sessionId: 'root-extra-binding',
        playbookId: 'code',
        rootSessionId: 'root-extra-binding',
        depth: 0,
        roleBindings: {
          coder: {
            playerId: 'dev.coder',
            promptIdentity: 'Coder',
            adapter: 'claude',
          } as never,
        },
        ports,
      }),
    ).toThrow('adapter is not a declared property');
  });

  it('rejects an explicitly empty player resume token', () => {
    expect(() =>
      validatePlayerResult({
        status: 'ok',
        resumeToken: ' \t ',
        finalText: 'done',
      }),
    ).toThrow('resumeToken must be a non-empty string');
  });
});

describe('abort signal composition', () => {
  it('preserves one signal and composes independent abort owners', () => {
    const invocation = new AbortController();
    const boundary = new AbortController();
    expect(combineAbortSignals(undefined, invocation.signal)).toBe(
      invocation.signal,
    );

    const combined = combineAbortSignals(invocation.signal, boundary.signal);
    const reason = new Error('Boss turn cancelled');
    boundary.abort(reason);

    expect(combined).not.toBe(invocation.signal);
    expect(combined).not.toBe(boundary.signal);
    expect(combined.aborted).toBe(true);
    expect(combined.reason).toBe(reason);
    expect(invocation.signal.aborted).toBe(false);
  });

  it('validates supplied signals at the shared boundary', () => {
    expect(combineAbortSignals().aborted).toBe(false);
    expect(() => combineAbortSignals(null as never)).toThrow(
      'must be an AbortSignal',
    );
  });

});

describe('nested XState playbook call bridge', () => {
  it('attaches one restored invoke and resumes it without replaying its start', async () => {
    const events: string[] = [];
    const openChild = vi.fn(async () => ({
      state: 'suspended' as const,
      childSessionId: 'must-not-open',
    }));
    const options = bridgeOptions(events, openChild);
    options.nextCallId = vi.fn(() => RESTORED_CALL.callId);
    options.emitStarted = vi.fn(async () => {
      events.push('unexpected:start');
    });
    const bridge = createNestedPlaybookBridge(options);
    const source = { ...RESTORED_CALL } as PlaybookSuspendedCall & {
      text: string;
    };
    bridge.prepareRestore(source);
    source.text = 'mutated after preparation';

    expect(bridge.getPendingCall()).toBeUndefined();
    expect(bridge.getSuspendedCall()).toBeUndefined();
    const actor = createActor(restoredInvokeMachine(bridge));
    const completion = toPromise(actor);
    actor.start();

    // The invoke is attached but remains unpublished until the restore host
    // has validated the complete root and commits startup.
    expect(bridge.getPendingCall()).toBeUndefined();
    expect(events).toEqual([]);
    bridge.confirmRestore();
    expect(bridge.getPendingCall()).toEqual({
      callId: RESTORED_CALL.callId,
      playbookId: RESTORED_CALL.playbookId,
      childSessionId: RESTORED_CALL.childSessionId,
    });
    const suspended = bridge.getSuspendedCall();
    expect(suspended).toEqual(RESTORED_CALL);
    expect(Object.isFrozen(suspended)).toBe(true);
    expect(openChild).not.toHaveBeenCalled();
    expect(options.nextCallId).not.toHaveBeenCalled();
    expect(options.emitStarted).not.toHaveBeenCalled();
    expect(events).toEqual([]);

    await bridge.resume({
      callId: RESTORED_CALL.callId,
      result: {
        status: 'ok',
        playbookId: RESTORED_CALL.playbookId,
        childSessionId: RESTORED_CALL.childSessionId,
        output: { accepted: true },
      },
      signal: new AbortController().signal,
    });
    await completion;
    expect(actor.getSnapshot().matches('done')).toBe(true);
    expect(events).toEqual([
      `finished:${RESTORED_CALL.callId}:ok`,
      'drain',
    ]);

    // A committed restored id remains spent just like an id allocated by a
    // fresh start; an allocator bug cannot publish the same boundary again.
    const duplicate = createActor(bridge.actorLogic, { input: INPUT });
    const duplicateCompletion = toPromise(duplicate);
    duplicate.start();
    await expect(duplicateCompletion).rejects.toThrow(
      `allocated duplicate playbook call id ${RESTORED_CALL.callId}`,
    );
    expect(openChild).not.toHaveBeenCalled();
    await bridge.dispose();
  });

  it.each([
    ['stateId', 'different-state'],
    ['playbookId', 'other-playbook'],
    ['text', 'different text'],
  ] as const)(
    'rejects a mismatched restored %s and permits a clean retry',
    async (field, value) => {
      const events: string[] = [];
      const controlErrors: unknown[] = [];
      const options = bridgeOptions(events, async () => ({
        state: 'suspended',
        childSessionId: 'must-not-open',
      }));
      options.onControlPlaneError = (error) => controlErrors.push(error);
      const bridge = createNestedPlaybookBridge(options);
      bridge.prepareRestore(RESTORED_CALL);
      const mismatched = createActor(
        restoredInvokeMachine(bridge, { ...INPUT, [field]: value }),
      );
      const mismatchedCompletion = toPromise(mismatched);
      mismatched.start();

      expect(() => bridge.confirmRestore()).toThrow(
        `${field} does not match its persisted input`,
      );
      await mismatchedCompletion;
      expect(mismatched.getSnapshot().matches('failed')).toBe(true);
      expect(events).toEqual([]);
      expect(controlErrors).toHaveLength(1);

      // The failed claim spent no call id and left no pending identity.
      bridge.prepareRestore(RESTORED_CALL);
      const retry = createActor(restoredInvokeMachine(bridge));
      const retryCompletion = toPromise(retry);
      retry.start();
      bridge.confirmRestore();
      await bridge.resume({
        callId: RESTORED_CALL.callId,
        result: {
          status: 'ok',
          playbookId: RESTORED_CALL.playbookId,
          childSessionId: RESTORED_CALL.childSessionId,
        },
        signal: new AbortController().signal,
      });
      await retryCompletion;
      expect(retry.getSnapshot().matches('done')).toBe(true);
      await bridge.dispose();
    },
  );

  it('fails closed for missing or unclaimed restore descriptors', async () => {
    const events: string[] = [];
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async () => ({
        state: 'suspended',
        childSessionId: 'must-not-open',
      })),
    );

    bridge.prepareRestore();
    const unexpected = createActor(restoredInvokeMachine(bridge));
    const unexpectedCompletion = toPromise(unexpected);
    unexpected.start();
    expect(() => bridge.confirmRestore()).toThrow(
      'without a suspendedCall descriptor',
    );
    await unexpectedCompletion;
    expect(unexpected.getSnapshot().matches('failed')).toBe(true);

    bridge.prepareRestore(RESTORED_CALL);
    const idle = createActor(createMachine({ initial: 'idle', states: { idle: {} } }));
    idle.start();
    expect(() => bridge.confirmRestore()).toThrow(
      'was not claimed by actor startup',
    );

    // A zero-call restore succeeds only when no nested actor appeared.
    bridge.prepareRestore();
    expect(() => bridge.confirmRestore()).not.toThrow();
    expect(events).toEqual([]);
    idle.stop();
    await bridge.dispose();
  });

  it('rejects a second restored claim and rolls back the first locally', async () => {
    const events: string[] = [];
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async () => ({
        state: 'suspended',
        childSessionId: 'must-not-open',
      })),
    );
    bridge.prepareRestore(RESTORED_CALL);
    const first = createActor(bridge.actorLogic, { input: INPUT });
    const firstCompletion = toPromise(first);
    first.start();
    const second = createActor(bridge.actorLogic, { input: INPUT });
    const secondCompletion = toPromise(second);
    second.start();

    await expect(secondCompletion).rejects.toThrow('claimed more than once');
    await expect(firstCompletion).rejects.toThrow('claimed more than once');
    expect(() => bridge.confirmRestore()).toThrow('claimed more than once');
    expect(events).toEqual([]);
    expect(bridge.getPendingCall()).toBeUndefined();

    // The provisional id was released with the first claim's rollback.
    expect(() => bridge.prepareRestore(RESTORED_CALL)).not.toThrow();
    await bridge.abortPending();
    await bridge.dispose();
  });

  it('rolls back an uncommitted restored actor without finishing its child', async () => {
    const events: string[] = [];
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async () => ({
        state: 'suspended',
        childSessionId: 'must-not-open',
      })),
    );
    bridge.prepareRestore(RESTORED_CALL);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();

    expect(bridge.getPendingCall()).toBeUndefined();
    await bridge.abortPending(new Error('restore validation failed'));
    await expect(completion).rejects.toThrow('restore validation failed');
    expect(events).toEqual([]);
    expect(bridge.getPendingCall()).toBeUndefined();

    // Rollback removes the provisional used-id entry, so another fresh
    // restore attempt may claim the authoritative child.
    expect(() => bridge.prepareRestore(RESTORED_CALL)).not.toThrow();
    await bridge.abortPending();
    await bridge.dispose();
  });

  it('preserves null as an uncommitted restore abort reason', async () => {
    const events: string[] = [];
    const boundary = new AbortController();
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'must-not-open',
    }));
    options.getBoundarySignal = () => boundary.signal;
    const bridge = createNestedPlaybookBridge(options);
    bridge.prepareRestore(RESTORED_CALL);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor).catch((error: unknown) => error);
    actor.start();

    boundary.abort(null);
    expect(await completion).toBeNull();
    let confirmationFailure: unknown = Symbol('no failure');
    try {
      bridge.confirmRestore();
    } catch (error) {
      confirmationFailure = error;
    }
    expect(confirmationFailure).toBeNull();
    expect(events).toEqual([]);
    expect(bridge.getPendingCall()).toBeUndefined();
    await bridge.dispose();
  });

  it('rolls back an uncommitted restore immediately when its actor stops', async () => {
    const events: string[] = [];
    const openChild = vi.fn(async () => ({
      state: 'settled' as const,
      result: {
        status: 'ok' as const,
        playbookId: INPUT.playbookId,
        childSessionId: 'fresh-child',
      },
    }));
    const options = bridgeOptions(events, openChild);
    options.nextCallId = vi.fn(() => RESTORED_CALL.callId);
    const bridge = createNestedPlaybookBridge(options);
    bridge.prepareRestore(RESTORED_CALL);
    const restored = createActor(bridge.actorLogic, { input: INPUT });
    const restoredCompletion = toPromise(restored);
    restored.start();

    restored.stop();

    await expect(restoredCompletion).resolves.toBeUndefined();
    const intervening = createActor(bridge.actorLogic, { input: INPUT });
    const interveningCompletion = toPromise(intervening);
    intervening.start();
    await expect(interveningCompletion).rejects.toThrow(
      'is no longer claimable',
    );
    let confirmationError: unknown;
    try {
      bridge.confirmRestore();
    } catch (error) {
      confirmationError = error;
    }
    expect(normalizeError(confirmationError)).toMatchObject({
      name: 'AbortError',
    });
    expect(normalizeError(confirmationError).message).not.toContain(
      'claimed more than once',
    );
    expect(normalizeError(confirmationError).message).not.toContain(
      'no longer claimable',
    );
    expect(events).toEqual([]);
    expect(openChild).not.toHaveBeenCalled();
    expect(bridge.getPendingCall()).toBeUndefined();

    // The stop-triggered local rollback removes the provisional id. A fresh
    // invocation can allocate it, proving no hidden used-id mutation remains.
    const fresh = createActor(bridge.actorLogic, { input: INPUT });
    const freshCompletion = toPromise(fresh);
    fresh.start();
    await expect(freshCompletion).resolves.toBeUndefined();
    expect(options.nextCallId).toHaveBeenCalledOnce();
    expect(openChild).toHaveBeenCalledOnce();
    expect(events).toEqual([
      'drain',
      `started:${RESTORED_CALL.callId}:review`,
      'drain',
      `port:${RESTORED_CALL.callId}:false`,
      `finished:${RESTORED_CALL.callId}:ok`,
      'drain',
    ]);
    await bridge.dispose();
  });

  it('commits restore before notifying a subscriber that aborts it', async () => {
    const events: string[] = [];
    const openChild = vi.fn(async () => ({
      state: 'settled' as const,
      result: {
        status: 'ok' as const,
        playbookId: INPUT.playbookId,
        childSessionId: 'fresh-child',
      },
    }));
    const options = bridgeOptions(events, openChild);
    options.nextCallId = vi.fn(() => RESTORED_CALL.callId);
    const bridge = createNestedPlaybookBridge(options);
    bridge.prepareRestore(RESTORED_CALL);
    const restored = createActor(bridge.actorLogic, { input: INPUT });
    const restoredCompletion = toPromise(restored);
    restored.start();

    let aborting: Promise<void> | undefined;
    const unsubscribe = bridge.subscribePendingCall(() => {
      aborting = bridge.abortPending(
        new Error('subscriber aborted restored call'),
      );
    });
    bridge.confirmRestore();

    expect(aborting).toBeDefined();
    await expect(aborting).resolves.toBeUndefined();
    await expect(restoredCompletion).rejects.toThrow(
      'subscriber aborted restored call',
    );
    expect(events).toEqual([
      `finished:${RESTORED_CALL.callId}:aborted`,
      'drain',
    ]);
    expect(openChild).not.toHaveBeenCalled();

    // Ordinary committed settlement keeps the call id spent. Reentrant
    // notification must not masquerade as pre-commit restore rollback.
    const duplicate = createActor(bridge.actorLogic, { input: INPUT });
    const duplicateCompletion = toPromise(duplicate);
    duplicate.start();
    await expect(duplicateCompletion).rejects.toThrow(
      `allocated duplicate playbook call id ${RESTORED_CALL.callId}`,
    );
    expect(openChild).not.toHaveBeenCalled();
    unsubscribe();
    await bridge.dispose();
  });

  it('finishes an immediate child before resolving the promise actor', async () => {
    const events: string[] = [];
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async () => ({
        state: 'settled',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
          output: { accepted: true },
        },
      })),
    );
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    actor.subscribe((snapshot) => {
      if (snapshot.status === 'done') events.push('actor:done');
    });
    const completion = toPromise(actor);
    actor.start();

    await expect(completion).resolves.toEqual({ accepted: true });
    expect(events).toEqual([
      'drain',
      'started:call-1:review',
      'drain',
      'port:call-1:false',
      'finished:call-1:ok',
      'drain',
      'actor:done',
    ]);
    expect(bridge.getPendingCall()).toBeUndefined();
  });

  it.each([
    [
      'blank suspended child identity',
      { state: 'suspended', childSessionId: '' },
      'non-empty string',
    ],
    [
      'mismatched settled target',
      {
        state: 'settled',
        result: {
          status: 'ok',
          playbookId: 'other',
          childSessionId: 'child-1',
        },
      },
      'does not match review',
    ],
    [
      'undeclared settled result field',
      {
        state: 'settled',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
          internalState: 'must not cross the boundary',
        },
      },
      'is not a declared property',
    ],
  ])(
    'pairs a finish boundary for a malformed %s',
    async (_name, rawStart, expectedMessage) => {
      const events: string[] = [];
      const controlErrors: unknown[] = [];
      const options = bridgeOptions(events, async () => rawStart as never);
      options.onControlPlaneError = (error) => controlErrors.push(error);
      const bridge = createNestedPlaybookBridge(options);
      const actor = createActor(bridge.actorLogic, { input: INPUT });
      const completion = toPromise(actor);
      actor.start();

      await expect(completion).rejects.toThrow(expectedMessage);
      expect(controlErrors).toHaveLength(1);
      expect(events).toEqual([
        'drain',
        'started:call-1:review',
        'drain',
        'port:call-1:false',
        'finished:call-1:error',
        'drain',
      ]);
      expect(bridge.getPendingCall()).toBeUndefined();
    },
  );

  it('aborts and drains a malformed suspended child before finishing', async () => {
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    const finishedResults: PlaybookCallResult[] = [];
    let observedSignal: AbortSignal | undefined;
    let releaseChildCleanup!: () => void;
    const childCleanupGate = new Promise<void>((resolve) => {
      releaseChildCleanup = resolve;
    });
    const options = bridgeOptions(events, async (_request, signal) => {
      observedSignal = signal;
      signal.addEventListener(
        'abort',
        () => {
          events.push('child:abort');
          registerPlaybookAbortCleanup(
            signal,
            childCleanupGate.then(() => {
              events.push('child:disposed');
            }),
          );
        },
        { once: true },
      );
      return {
        state: 'suspended',
        childSessionId: 'child-1',
        internalState: 'must not cross the boundary',
      } as never;
    });
    options.emitFinished = async (event) => {
      finishedResults.push(event.result);
      events.push(`finished:${event.callId}:${event.result.status}`);
    };
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    const completionFailure = expect(completion).rejects.toThrow(
      'is not a declared property',
    );
    actor.start();

    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true));
    expect(events).toContain('child:abort');
    expect(events.some((event) => event.startsWith('finished:'))).toBe(false);

    releaseChildCleanup();
    await completionFailure;
    expect(controlErrors).toHaveLength(1);
    expect(events.slice(-4)).toEqual([
      'child:abort',
      'child:disposed',
      'finished:call-1:error',
      'drain',
    ]);
    expect(finishedResults).toHaveLength(1);
    expect(finishedResults[0]).toMatchObject({
      status: 'error',
      playbookId: 'review',
      childSessionId: 'child-1',
      error: { name: 'TypeError' },
    });
    expect(bridge.getPendingCall()).toBeUndefined();
  });

  it('does not publish a call when the entering-state drain fails', async () => {
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'unreachable-child',
    }));
    options.drain = async () => {
      events.push('entering-drain');
      throw new Error('entering transition failed to drain');
    };
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();

    await expect(completion).rejects.toThrow(
      'entering transition failed to drain',
    );
    expect(controlErrors).toHaveLength(1);
    expect(events).toEqual(['entering-drain']);
    expect(bridge.getPendingCall()).toBeUndefined();
  });

  it('pairs a finish after a published start fails to drain', async () => {
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'unreachable-child',
    }));
    let drains = 0;
    options.drain = async () => {
      drains += 1;
      events.push(`drain:${drains}`);
      if (drains === 2) throw new Error('start drain failed');
    };
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();

    await expect(completion).rejects.toThrow('start drain failed');
    expect(controlErrors).toHaveLength(1);
    expect(events).toEqual([
      'drain:1',
      'started:call-1:review',
      'drain:2',
      'finished:call-1:error',
      'drain:3',
    ]);
    expect(bridge.getPendingCall()).toBeUndefined();
  });

  it('attempts an error finish when the start sink records then rejects', async () => {
    const events: string[] = [];
    const startError = new Error('start sink rejected after recording');
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'unreachable-child',
    }));
    options.emitStarted = async (event) => {
      events.push(`started:${event.callId}:${event.playbookId}`);
      throw startError;
    };
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();

    await expect(completion).rejects.toBe(startError);
    expect(events).toEqual([
      'drain',
      'started:call-1:review',
      'finished:call-1:error',
      'drain',
    ]);
    expect(bridge.getPendingCall()).toBeUndefined();
  });

  it.each(['throw', 'reject'] as const)(
    'pairs a finish when the child port %ss',
    async (failureMode) => {
      const events: string[] = [];
      const controlErrors: unknown[] = [];
      const options = bridgeOptions(events, async () => {
        throw new Error('child port rejected');
      });
      options.onControlPlaneError = (error) => controlErrors.push(error);
      if (failureMode === 'throw') {
        options.callPlaybook = () => {
          throw new Error('child port threw');
        };
      }
      const bridge = createNestedPlaybookBridge(options);
      const actor = createActor(bridge.actorLogic, { input: INPUT });
      const completion = toPromise(actor);
      actor.start();

      await expect(completion).rejects.toThrow(
        failureMode === 'throw' ? 'child port threw' : 'child port rejected',
      );
      expect(controlErrors).toHaveLength(1);
      expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
      expect(bridge.getPendingCall()).toBeUndefined();
    },
  );

  it('combines the active boundary with the XState invocation lifetime', async () => {
    const events: string[] = [];
    const boundary = new AbortController();
    let observedSignal: AbortSignal | undefined;
    let releaseOpening!: () => void;
    const openingGate = new Promise<void>((resolve) => {
      releaseOpening = resolve;
    });
    const options = bridgeOptions(events, (_request, signal) => {
      observedSignal = signal;
      const opening = openingGate.then(() => {
        events.push('opening:finished');
        return {
          state: 'settled' as const,
          result: {
            status: 'aborted' as const,
            playbookId: 'review',
            childSessionId: 'child-opening',
            error: { name: 'AbortError', message: 'Boss turn cancelled' },
          },
        };
      });
      signal.addEventListener(
        'abort',
        () => registerPlaybookAbortCleanup(signal, opening),
        { once: true },
      );
      return opening;
    });
    options.getBoundarySignal = () => boundary.signal;
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    const completionFailure = expect(completion).rejects.toBeInstanceOf(
      NestedPlaybookCallError,
    );
    actor.start();
    await vi.waitFor(() => expect(observedSignal).toBeDefined());

    const reason = new Error('Boss turn cancelled');
    boundary.abort(reason);
    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true));
    expect(observedSignal).not.toBe(boundary.signal);
    expect(observedSignal?.reason).toBe(reason);
    expect(events.some((event) => event.startsWith('finished:'))).toBe(false);

    releaseOpening();
    await completionFailure;
    expect(events.slice(-3)).toEqual([
      'opening:finished',
      'finished:call-1:aborted',
      'drain',
    ]);
    await bridge.dispose();
  });

  it('suspends one call, validates its full identity, then resumes it', async () => {
    const events: string[] = [];
    let resumedSignal: AbortSignal | undefined;
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'child-1',
    }));
    options.bindResumeSignal = (signal) => {
      resumedSignal = signal;
      events.push('signal:bound');
    };
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    actor.subscribe((snapshot) => {
      if (snapshot.status === 'done') events.push('actor:done');
    });
    const completion = toPromise(actor);
    const pending = pendingCall(bridge);
    actor.start();

    await expect(pending).resolves.toEqual({
      callId: 'call-1',
      playbookId: 'review',
      childSessionId: 'child-1',
    });
    await expect(
      bridge.resume({
        callId: 'stale-call',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('does not match call-1');
    await expect(
      bridge.resume({
        callId: 'call-1',
        result: {
          status: 'aborted',
          playbookId: 'review',
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('does not match child-1');
    await expect(
      bridge.resume({
        callId: 'call-1',
        result: {
          status: 'ok',
          playbookId: 'other',
          childSessionId: 'child-1',
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('does not match review');
    expect(bridge.getPendingCall()?.callId).toBe('call-1');

    const signal = new AbortController().signal;
    await bridge.resume({
      callId: 'call-1',
      result: {
        status: 'ok',
        playbookId: 'review',
        childSessionId: 'child-1',
        output: ['approved'],
      },
      signal,
    });
    await expect(completion).resolves.toEqual(['approved']);
    await expect(
      bridge.resume({
        callId: 'call-1',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('unknown or stale playbook call id call-1');
    expect(resumedSignal).toBe(signal);
    expect(events.slice(-4)).toEqual([
      'signal:bound',
      'finished:call-1:ok',
      'drain',
      'actor:done',
    ]);
  });

  it('preserves null as an exact pre-aborted resume reason', async () => {
    const events: string[] = [];
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async () => ({
        state: 'suspended',
        childSessionId: 'child-1',
      })),
    );
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await pendingCall(bridge);

    const cancelled = new AbortController();
    cancelled.abort(null);
    let resumeFailure: unknown = Symbol('no failure');
    try {
      await bridge.resume({
        callId: 'call-1',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
        },
        signal: cancelled.signal,
      });
    } catch (error) {
      resumeFailure = error;
    }
    expect(resumeFailure).toBeNull();
    expect(bridge.getPendingCall()?.callId).toBe('call-1');

    await bridge.resume({
      callId: 'call-1',
      result: {
        status: 'ok',
        playbookId: 'review',
        childSessionId: 'child-1',
        output: 'resumed',
      },
      signal: new AbortController().signal,
    });
    await expect(completion).resolves.toBe('resumed');
    await bridge.dispose();
  });

  it('preserves null when aborting a suspended invocation', async () => {
    const events: string[] = [];
    let finished: PlaybookCallResult | undefined;
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'child-1',
    }));
    options.emitFinished = async (event) => {
      finished = event.result;
      events.push(`finished:${event.callId}:${event.result.status}`);
    };
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await pendingCall(bridge);

    await bridge.abortPending(null);
    await expect(completion).rejects.toBeInstanceOf(NestedPlaybookCallError);
    expect(finished).toMatchObject({
      status: 'aborted',
      error: { name: 'Error', message: 'null' },
    });
    expect(events.slice(-2)).toEqual(['finished:call-1:aborted', 'drain']);
    await bridge.dispose();
  });

  it('retains invocation abort provenance while a fresh resume settles', async () => {
    const events: string[] = [];
    const invocation = new AbortController();
    const resume = new AbortController();
    const invocationReason = new Error('invocation cancelled');
    const controlErrors: unknown[] = [];
    const backgroundErrors: unknown[] = [];
    let finishAborts:
      | Parameters<NonNullable<NestedPlaybookBridgeOptions['emitFinished']>>[1]
      | undefined;
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'child-1',
    }));
    options.getBoundarySignal = () => invocation.signal;
    options.emitFinished = async (event, aborts) => {
      events.push(`finished:${event.callId}:${event.result.status}`);
      finishAborts = aborts;
      invocation.abort(invocationReason);
      throw invocationReason;
    };
    options.onControlPlaneError = (error) => controlErrors.push(error);
    options.onBackgroundError = (error) => backgroundErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await pendingCall(bridge);

    await expect(
      bridge.resume({
        callId: 'call-1',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
        },
        signal: resume.signal,
      }),
    ).rejects.toBe(invocationReason);
    await expect(completion).rejects.toBe(invocationReason);

    expect(
      events.filter((event) => event.startsWith('finished:')),
    ).toEqual(['finished:call-1:ok']);
    expect(Object.isFrozen(finishAborts)).toBe(true);
    expect(finishAborts?.isAbortReason(invocationReason)).toBe(true);
    expect(finishAborts?.isAbortReason(new Error('invocation cancelled'))).toBe(
      false,
    );
    expect(controlErrors).toEqual([]);
    expect(backgroundErrors).toEqual([]);
    await expect(bridge.dispose()).resolves.toBeUndefined();
  });

  it('does not carry a background abort rejection into the next call', async () => {
    const events: string[] = [];
    let boundary = new AbortController();
    const firstReason = new Error('first invocation cancelled');
    const backgroundErrors: unknown[] = [];
    let actorSettlementAborts:
      | Parameters<
          NonNullable<NestedPlaybookBridgeOptions['bindActorSettlement']>
        >[0]
      | undefined;
    const options = bridgeOptions(events, async (request) => ({
      state: 'suspended',
      childSessionId:
        request.callId === 'call-1' ? 'child-1' : 'child-2',
    }));
    options.getBoundarySignal = () => boundary.signal;
    options.bindActorSettlement = (aborts) => {
      actorSettlementAborts = aborts;
    };
    options.emitFinished = async (event, aborts) => {
      events.push(`finished:${event.callId}:${event.result.status}`);
      if (event.callId === 'call-1') {
        expect(aborts?.isAbortReason(firstReason)).toBe(true);
        throw firstReason;
      }
    };
    options.onBackgroundError = (error) => backgroundErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const first = createActor(bridge.actorLogic, { input: INPUT });
    const firstCompletion = toPromise(first);
    first.start();
    await pendingCall(bridge);

    boundary.abort(firstReason);
    await expect(firstCompletion).rejects.toBe(firstReason);
    await vi.waitFor(() => expect(bridge.getPendingCall()).toBeUndefined());
    // The outer runtime consumes this one-shot provenance on the root
    // transition driven by the rejected child promise actor.
    expect(actorSettlementAborts?.isAbortReason(firstReason)).toBe(true);
    actorSettlementAborts = undefined;

    boundary = new AbortController();
    const second = createActor(bridge.actorLogic, { input: INPUT });
    const secondCompletion = toPromise(second);
    second.start();
    await pendingCall(bridge);
    await bridge.resume({
      callId: 'call-2',
      result: {
        status: 'ok',
        playbookId: 'review',
        childSessionId: 'child-2',
        output: { clean: true },
      },
      signal: boundary.signal,
    });
    await expect(secondCompletion).resolves.toEqual({ clean: true });
    expect(actorSettlementAborts?.isAbortReason(firstReason)).toBe(false);
    expect(backgroundErrors).toEqual([]);
    expect(events.filter((event) => event.startsWith('finished:'))).toEqual([
      'finished:call-1:aborted',
      'finished:call-2:ok',
    ]);
    await expect(bridge.dispose()).resolves.toBeUndefined();
  });

  it('treats a resume that races invocation abort as aborted', async () => {
    const events: string[] = [];
    let bridge!: ReturnType<typeof createNestedPlaybookBridge>;
    let racingResume: Promise<void> | undefined;
    const options = bridgeOptions(events, async (_request, signal) => {
      signal.addEventListener(
        'abort',
        () => {
          racingResume = bridge.resume({
            callId: 'call-1',
            result: {
              status: 'ok',
              playbookId: 'review',
              childSessionId: 'child-1',
              output: { stale: 'success' },
            },
            signal: new AbortController().signal,
          });
        },
        { once: true },
      );
      return { state: 'suspended', childSessionId: 'child-1' };
    });
    bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await pendingCall(bridge);

    actor.stop();

    await expect(racingResume).resolves.toBeUndefined();
    await expect(completion).resolves.toBeUndefined();
    expect(events.slice(-2)).toEqual(['finished:call-1:aborted', 'drain']);
    await bridge.dispose();
  });

  it('terminally rejects a suspended call for a non-identity result schema error', async () => {
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'child-1',
    }));
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    const completionFailure =
      expect(completion).rejects.toThrow('finite JSON number');
    actor.start();
    await pendingCall(bridge);

    await expect(
      bridge.resume({
        callId: 'call-1',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
          output: { score: Number.NaN },
        } as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('finite JSON number');
    await completionFailure;

    expect(controlErrors).toHaveLength(1);
    expect(controlErrors[0]).toBeInstanceOf(TypeError);
    expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
    expect(bridge.getPendingCall()).toBeUndefined();
    await expect(
      bridge.resume({
        callId: 'call-1',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('unknown or stale playbook call id call-1');
    await expect(bridge.dispose()).resolves.toBeUndefined();
  });

  it('rejects a second outstanding call and preserves the first', async () => {
    const events: string[] = [];
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async () => ({
        state: 'suspended',
        childSessionId: 'child-1',
      })),
    );
    const first = createActor(bridge.actorLogic, { input: INPUT });
    const firstCompletion = toPromise(first);
    first.start();
    await pendingCall(bridge);

    const second = createActor(bridge.actorLogic, { input: INPUT });
    const secondCompletion = toPromise(second);
    second.start();
    await expect(secondCompletion).rejects.toThrow(
      'call-1 is already outstanding',
    );
    expect(bridge.getPendingCall()?.callId).toBe('call-1');

    await bridge.dispose();
    await expect(firstCompletion).rejects.toBeInstanceOf(
      NestedPlaybookCallError,
    );
    expect(events.slice(-2)).toEqual(['finished:call-1:aborted', 'drain']);
  });

  it('awaits signal-triggered finish settlement during disposal', async () => {
    const events: string[] = [];
    let releaseFinish!: () => void;
    const finishGate = new Promise<void>((resolve) => {
      releaseFinish = resolve;
    });
    const options = bridgeOptions(events, async () => ({
      state: 'suspended',
      childSessionId: 'child-1',
    }));
    options.emitFinished = async (event) => {
      events.push(`finishing:${event.callId}`);
      await finishGate;
      events.push(`finished:${event.callId}:${event.result.status}`);
    };
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    actor.start();
    await pendingCall(bridge);

    actor.stop();
    await vi.waitFor(() => expect(events).toContain('finishing:call-1'));
    let disposed = false;
    const disposal = bridge.dispose().then(() => {
      disposed = true;
    });
    await Promise.resolve();
    expect(disposed).toBe(false);

    releaseFinish();
    await disposal;
    expect(events.slice(-2)).toEqual(['finished:call-1:aborted', 'drain']);
  });

  it('drains registered abort cleanup before emitting the parent finish boundary', async () => {
    const events: string[] = [];
    let releaseCleanup!: () => void;
    const cleanupGate = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async (_request, signal) => {
        signal.addEventListener(
          'abort',
          () => {
            events.push('cleanup:started');
            const cleanup = cleanupGate.then(() => {
              events.push('cleanup:finished');
            });
            registerPlaybookAbortCleanup(signal, cleanup);
          },
          { once: true },
        );
        return {
          state: 'suspended',
          childSessionId: 'child-1',
        };
      }),
    );
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    actor.start();
    await pendingCall(bridge);

    actor.stop();
    await vi.waitFor(() => expect(events).toContain('cleanup:started'));
    expect(events.some((event) => event.startsWith('finished:'))).toBe(false);
    const disposal = bridge.dispose();
    releaseCleanup();
    await disposal;

    expect(events.slice(-3)).toEqual([
      'cleanup:finished',
      'finished:call-1:aborted',
      'drain',
    ]);
    expect(bridge.getPendingCall()).toBeUndefined();
  });

  it('reports abort-cleanup failure and records an error finish', async () => {
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    const options = bridgeOptions(events, async (_request, signal) => {
      signal.addEventListener(
        'abort',
        () => {
          registerPlaybookAbortCleanup(
            signal,
            Promise.reject(new Error('child cleanup failed')),
          );
        },
        { once: true },
      );
      return {
        state: 'suspended',
        childSessionId: 'child-1',
      };
    });
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    actor.start();
    await pendingCall(bridge);

    actor.stop();
    await expect(bridge.dispose()).rejects.toThrow('child cleanup failed');

    expect(controlErrors).toHaveLength(1);
    expect((controlErrors[0] as Error).message).toBe('child cleanup failed');
    expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
    expect(bridge.getPendingCall()).toBeUndefined();
  });

  it.each([
    ['all exact reasons', 'all-exact'],
    ['one exact and one distinct reason', 'mixed'],
    ['two distinct reasons', 'all-distinct'],
  ] as const)(
    'filters abort cleanup failures before aggregation: %s',
    async (_label, mode) => {
      const events: string[] = [];
      const boundary = new AbortController();
      const abortReason = new Error('Boss boundary cancelled');
      const distinctA = new Error('first cleanup failed independently');
      const distinctB = new Error('second cleanup failed independently');
      const controlErrors: unknown[] = [];
      const options = bridgeOptions(events, async (_request, signal) => {
        signal.addEventListener(
          'abort',
          () => {
            registerPlaybookAbortCleanup(
              signal,
              Promise.reject(
                mode === 'all-distinct' ? distinctA : signal.reason,
              ),
            );
            registerPlaybookAbortCleanup(
              signal,
              Promise.reject(
                mode === 'all-exact' ? signal.reason : distinctB,
              ),
            );
          },
          { once: true },
        );
        return { state: 'suspended', childSessionId: 'child-1' };
      });
      options.getBoundarySignal = () => boundary.signal;
      options.onControlPlaneError = (error) => controlErrors.push(error);
      const bridge = createNestedPlaybookBridge(options);
      const actor = createActor(bridge.actorLogic, { input: INPUT });
      const completion = toPromise(actor);
      actor.start();
      await pendingCall(bridge);

      boundary.abort(abortReason);
      if (mode === 'mixed') {
        await expect(completion).rejects.toBe(distinctB);
        expect(controlErrors).toEqual([distinctB]);
        expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
      } else if (mode === 'all-distinct') {
        const failure = await completion.catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(AggregateError);
        expect((failure as AggregateError).errors).toEqual([
          distinctA,
          distinctB,
        ]);
        expect(controlErrors).toEqual([failure]);
        expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
      } else {
        await expect(completion).rejects.toBeInstanceOf(
          NestedPlaybookCallError,
        );
        expect(controlErrors).toEqual([]);
        expect(events.slice(-2)).toEqual([
          'finished:call-1:aborted',
          'drain',
        ]);
      }
      await expect(bridge.dispose()).resolves.toBeUndefined();
    },
  );

  it('aborts and drains disposal while the child is still opening', async () => {
    const events: string[] = [];
    let observedSignal: AbortSignal | undefined;
    let releaseStart!: () => void;
    const startGate = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async (_request, signal) => {
        observedSignal = signal;
        await startGate;
        return {
          state: 'suspended',
          childSessionId: 'late-child',
        };
      }),
    );
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await vi.waitFor(() => expect(observedSignal).toBeDefined());

    let disposed = false;
    const disposal = bridge.dispose().then(() => {
      disposed = true;
    });
    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true));
    await Promise.resolve();
    expect(disposed).toBe(false);

    releaseStart();
    await disposal;
    expect(disposed).toBe(true);
    await expect(completion).rejects.toBeInstanceOf(NestedPlaybookCallError);
    expect(events.slice(-2)).toEqual(['finished:call-1:aborted', 'drain']);
    expect(bridge.getPendingCall()).toBeUndefined();
    expect(events.filter((event) => event.startsWith('finished:'))).toEqual([
      'finished:call-1:aborted',
    ]);
  });

  it('drains its opening promise before an aborted finish', async () => {
    const events: string[] = [];
    const finishedResults: PlaybookCallResult[] = [];
    let observedSignal: AbortSignal | undefined;
    let releaseCleanup!: () => void;
    const cleanupGate = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const options = bridgeOptions(events, async () => {
      throw new Error('overridden below');
    });
    options.callPlaybook = (_request, signal) => {
      observedSignal = signal;
      return cleanupGate.then(() => {
        events.push('opening-cleanup:finished');
        return {
          state: 'settled' as const,
          result: {
            status: 'aborted' as const,
            playbookId: 'review',
            childSessionId: 'child-opening',
            error: { name: 'AbortError', message: 'opening cancelled' },
          },
        };
      });
    };
    options.emitFinished = async (event) => {
      finishedResults.push(event.result);
      events.push(`finished:${event.callId}:${event.result.status}`);
    };
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await vi.waitFor(() => expect(observedSignal).toBeDefined());

    let abortSettled = false;
    const aborting = bridge
      .abortPending(new Error('opening cancelled'))
      .then(() => {
        abortSettled = true;
      });
    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true));
    await Promise.resolve();
    expect(abortSettled).toBe(false);
    expect(events.some((event) => event.startsWith('finished:'))).toBe(false);

    releaseCleanup();
    await aborting;
    await expect(completion).rejects.toBeInstanceOf(NestedPlaybookCallError);
    expect(events.slice(-3)).toEqual([
      'opening-cleanup:finished',
      'finished:call-1:aborted',
      'drain',
    ]);
    expect(finishedResults).toEqual([
      expect.objectContaining({ childSessionId: 'child-opening' }),
    ]);
    await bridge.dispose();
  });

  it('keeps the exact abort-reason late opening rejection as an authored abort', async () => {
    const events: string[] = [];
    let observedSignal: AbortSignal | undefined;
    let rejectOpening!: (error: unknown) => void;
    const opening = new Promise<PlaybookCallStart>((_resolve, reject) => {
      rejectOpening = reject;
    });
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async (_request, signal) => {
        observedSignal = signal;
        return opening;
      }),
    );
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await vi.waitFor(() => expect(observedSignal).toBeDefined());

    const aborting = bridge.abortPending(new Error('opening cancelled'));
    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true));
    // Causal identity: rejecting with the signal's own reason object is the
    // one late rejection that stays an authored abort (slc/link.md §Abort).
    rejectOpening(observedSignal!.reason);

    await expect(aborting).resolves.toBeUndefined();
    await expect(completion).rejects.toBeInstanceOf(NestedPlaybookCallError);
    expect(events.slice(-2)).toEqual(['finished:call-1:aborted', 'drain']);
    await bridge.dispose();
  });

  it('promotes a fresh AbortError-named late opening rejection to a control error', async () => {
    // The name is not the cause: an `AbortError` the abort did not itself
    // produce is a distinct failure, and swallowing it as cancellation would
    // hide a real control-plane fault behind the coincident abort.
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    let observedSignal: AbortSignal | undefined;
    let rejectOpening!: (error: unknown) => void;
    const opening = new Promise<PlaybookCallStart>((_resolve, reject) => {
      rejectOpening = reject;
    });
    const options = bridgeOptions(events, async (_request, signal) => {
      observedSignal = signal;
      return opening;
    });
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await vi.waitFor(() => expect(observedSignal).toBeDefined());

    const aborting = bridge.abortPending(new Error('opening cancelled'));
    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true));
    rejectOpening(new DOMException('opening cancelled', 'AbortError'));

    await expect(aborting).rejects.toThrow('opening cancelled');
    await expect(completion).rejects.toThrow('opening cancelled');
    expect(controlErrors).toHaveLength(1);
    expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
    await expect(bridge.dispose()).resolves.toBeUndefined();
  });

  it('promotes a non-abort late opening rejection to a control error', async () => {
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    let observedSignal: AbortSignal | undefined;
    let rejectOpening!: (error: unknown) => void;
    const opening = new Promise<PlaybookCallStart>((_resolve, reject) => {
      rejectOpening = reject;
    });
    const options = bridgeOptions(events, async (_request, signal) => {
      observedSignal = signal;
      return opening;
    });
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await vi.waitFor(() => expect(observedSignal).toBeDefined());

    const aborting = bridge.abortPending(new Error('opening cancelled'));
    await vi.waitFor(() => expect(observedSignal?.aborted).toBe(true));
    rejectOpening(new Error('late opening failed'));

    await expect(aborting).rejects.toThrow('late opening failed');
    await expect(completion).rejects.toThrow('late opening failed');
    expect(controlErrors).toHaveLength(1);
    expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
    await expect(bridge.dispose()).resolves.toBeUndefined();
  });

  it('reports an instant opening-cleanup rejection before finishing', async () => {
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    let observedSignal: AbortSignal | undefined;
    const options = bridgeOptions(events, (_request, signal) => {
      observedSignal = signal;
      return new Promise<PlaybookCallStart>((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            registerPlaybookAbortCleanup(
              signal,
              Promise.reject(new Error('instant opening cleanup failed')),
            );
            reject(signal.reason);
          },
          { once: true },
        );
      });
    });
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();
    await vi.waitFor(() => expect(observedSignal).toBeDefined());
    const completionFailure = expect(completion).rejects.toThrow(
      'instant opening cleanup failed',
    );

    await expect(
      bridge.abortPending(new Error('opening cancelled')),
    ).rejects.toThrow('instant opening cleanup failed');
    await completionFailure;
    expect(controlErrors).toHaveLength(1);
    expect((controlErrors[0] as Error).message).toBe(
      'instant opening cleanup failed',
    );
    expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
    expect(bridge.getPendingCall()).toBeUndefined();
    await expect(bridge.dispose()).resolves.toBeUndefined();
  });

  it('finishes an error result before rejecting the promise actor', async () => {
    const events: string[] = [];
    const result: PlaybookCallResult = {
      status: 'error',
      playbookId: 'review',
      childSessionId: 'child-1',
      error: { name: 'ChildFailure', message: 'review failed' },
    };
    const bridge = createNestedPlaybookBridge(
      bridgeOptions(events, async () => ({ state: 'settled', result })),
    );
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    actor.subscribe({
      error: () => events.push('actor:error'),
    });
    const completion = toPromise(actor);
    actor.start();

    await expect(completion).rejects.toMatchObject({
      name: 'ChildFailure',
      result,
    });
    expect(events.slice(-3)).toEqual([
      'finished:call-1:error',
      'drain',
      'actor:error',
    ]);
  });

  it.each(['emit', 'drain'] as const)(
    'terminally clears an immediate call when finish %s fails',
    async (failureStage) => {
      const events: string[] = [];
      const controlErrors: unknown[] = [];
      let finishing = false;
      const options = bridgeOptions(events, async () => ({
        state: 'settled',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
        },
      }));
      const baseDrain = options.drain;
      options.emitFinished = async () => {
        finishing = true;
        if (failureStage === 'emit') {
          throw new Error('finish emission failed');
        }
        events.push('finished:call-1:ok');
      };
      options.drain = async () => {
        if (finishing && failureStage === 'drain') {
          throw new Error('finish drain failed');
        }
        await baseDrain();
      };
      options.onControlPlaneError = (error) => controlErrors.push(error);
      const bridge = createNestedPlaybookBridge(options);
      const actor = createActor(bridge.actorLogic, { input: INPUT });
      const completion = toPromise(actor);
      actor.start();

      await expect(completion).rejects.toThrow(
        failureStage === 'emit'
          ? 'finish emission failed'
          : 'finish drain failed',
      );
      expect(controlErrors).toHaveLength(1);
      expect(bridge.getPendingCall()).toBeUndefined();
      await expect(bridge.dispose()).resolves.toBeUndefined();
    },
  );

  it.each(['emit', 'drain'] as const)(
    'terminally rejects a suspended invocation when finish %s fails',
    async (failureStage) => {
      const events: string[] = [];
      const controlErrors: unknown[] = [];
      let finishing = false;
      const options = bridgeOptions(events, async () => ({
        state: 'suspended',
        childSessionId: 'child-1',
      }));
      const baseDrain = options.drain;
      options.emitFinished = async () => {
        finishing = true;
        if (failureStage === 'emit') {
          throw new Error('finish emission failed');
        }
        events.push('finished:call-1:ok');
      };
      options.drain = async () => {
        if (finishing && failureStage === 'drain') {
          throw new Error('finish drain failed');
        }
        await baseDrain();
      };
      options.onControlPlaneError = (error) => controlErrors.push(error);
      const bridge = createNestedPlaybookBridge(options);
      const actor = createActor(bridge.actorLogic, { input: INPUT });
      const completion = toPromise(actor);
      const completionFailure = expect(completion).rejects.toThrow(
        failureStage === 'emit'
          ? 'finish emission failed'
          : 'finish drain failed',
      );
      actor.start();
      await pendingCall(bridge);

      await expect(
        bridge.resume({
          callId: 'call-1',
          result: {
            status: 'ok',
            playbookId: 'review',
            childSessionId: 'child-1',
          },
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow(
        failureStage === 'emit'
          ? 'finish emission failed'
          : 'finish drain failed',
      );
      await completionFailure;
      expect(controlErrors).toHaveLength(1);
      expect(bridge.getPendingCall()).toBeUndefined();
      await expect(
        bridge.resume({
          callId: 'call-1',
          result: {
            status: 'ok',
            playbookId: 'review',
            childSessionId: 'child-1',
          },
          signal: new AbortController().signal,
        }),
      ).rejects.toThrow('unknown or stale playbook call id call-1');
      await expect(bridge.dispose()).resolves.toBeUndefined();
    },
  );

  it('turns a non-JSON-safe port result into a traced control error', async () => {
    const events: string[] = [];
    const controlErrors: unknown[] = [];
    const options = bridgeOptions(
      events,
      async () =>
        ({
          state: 'settled',
          result: {
            status: 'ok',
            playbookId: 'review',
            childSessionId: 'child-1',
            output: { score: Number.NaN },
          },
        }) as never,
    );
    options.onControlPlaneError = (error) => controlErrors.push(error);
    const bridge = createNestedPlaybookBridge(options);
    const actor = createActor(bridge.actorLogic, { input: INPUT });
    const completion = toPromise(actor);
    actor.start();

    await expect(completion).rejects.toThrow('finite JSON number');
    expect(controlErrors).toHaveLength(1);
    expect(controlErrors[0]).toBeInstanceOf(TypeError);
    expect(events.slice(-2)).toEqual(['finished:call-1:error', 'drain']);
    expect(bridge.getPendingCall()).toBeUndefined();
    await expect(bridge.dispose()).resolves.toBeUndefined();
  });
});

describe('JSON boundary validation', () => {
  it('rejects values JSON would change or cannot encode', () => {
    expect(() => assertJsonSafe({ value: undefined })).toThrow(
      '$.value must be a JSON value',
    );
    expect(() => assertJsonSafe({ value: Number.NaN })).toThrow(
      'finite JSON number',
    );
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    expect(() => assertJsonSafe(cyclic)).toThrow('JSON cycle');
  });

  it('rejects non-plain, hidden, accessor, symbol, and sparse data', () => {
    expect(() => assertJsonSafe(new Date())).toThrow('must be a JSON value');
    expect(() => assertJsonSafe(new Map())).toThrow('must be a JSON value');

    const hidden = {};
    Object.defineProperty(hidden, 'secret', { value: 'omitted' });
    expect(() => assertJsonSafe(hidden)).toThrow(
      'must be an enumerable JSON property',
    );

    const getter = vi.fn(() => 'not evaluated');
    const accessor = {};
    Object.defineProperty(accessor, 'value', {
      enumerable: true,
      get: getter,
    });
    expect(() => assertJsonSafe(accessor)).toThrow(
      'must be a JSON data property',
    );
    expect(getter).not.toHaveBeenCalled();

    expect(() => assertJsonSafe({ [Symbol('secret')]: true })).toThrow(
      'symbol-keyed',
    );
    expect(() => assertJsonSafe(new Array(1))).toThrow(
      'must not be a sparse JSON array',
    );
  });

  it('preserves __proto__ as an own JSON and state-value property', () => {
    const source = JSON.parse(
      '{"__proto__":{"owned":true},"nested":{"__proto__":"value"}}',
    ) as Record<string, JsonValue>;
    const json = snapshotJsonValue(source) as Record<string, JsonValue>;
    const nested = json.nested as Record<string, JsonValue>;

    expect(Object.hasOwn(json, '__proto__')).toBe(true);
    expect(Object.hasOwn(nested, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(json)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(nested)).toBe(Object.prototype);
    expect(JSON.stringify(json)).toBe(JSON.stringify(source));
    expect(Object.isFrozen(json)).toBe(true);
    expect(Object.isFrozen(nested)).toBe(true);

    const rawStateValue = JSON.parse(
      '{"__proto__":"root","round":{"__proto__":"working"}}',
    ) as Record<string, unknown>;
    const state = normalizePlaybookSnapshot({
      value: rawStateValue,
      status: 'active',
      tags: new Set<string>(),
      getMeta: () => ({}),
    });
    const stateValue = state.value as Record<string, PlaybookStateValue>;
    const round = stateValue.round as Record<string, PlaybookStateValue>;

    expect(Object.hasOwn(stateValue, '__proto__')).toBe(true);
    expect(Object.hasOwn(round, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(stateValue)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(round)).toBe(Object.prototype);
    expect(stateValue).toEqual(rawStateValue);
  });

  it('snapshots object and array Proxies without re-reading their members', () => {
    const objectGet = vi.fn(() => {
      throw new Error('object member was re-read');
    });
    const arrayGet = vi.fn(() => {
      throw new Error('array member was re-read');
    });
    const objectSource = new Proxy(
      { value: 'descriptor value', nested: { safe: true } },
      { get: objectGet },
    );
    const arraySource = new Proxy([1, { value: 'array descriptor' }], {
      get: arrayGet,
    });

    const objectSnapshot = snapshotJsonValue(objectSource);
    const arraySnapshot = snapshotJsonValue(arraySource);

    expect(objectSnapshot).toEqual({
      value: 'descriptor value',
      nested: { safe: true },
    });
    expect(arraySnapshot).toEqual([1, { value: 'array descriptor' }]);
    expect(objectGet).not.toHaveBeenCalled();
    expect(arrayGet).not.toHaveBeenCalled();
    expect(Object.isFrozen(objectSnapshot)).toBe(true);
    expect(Object.isFrozen(arraySnapshot)).toBe(true);
  });

  it('snapshots host-owned JSON and session identity', () => {
    const source = {
      catalog: [{ id: 'code', intent: 'Build it.' }],
    };
    const json = snapshotJsonValue(source);
    source.catalog[0]!.intent = 'mutated';
    expect(json).toEqual({
      catalog: [{ id: 'code', intent: 'Build it.' }],
    });
    expect(Object.isFrozen(json)).toBe(true);
    expect(
      Object.isFrozen((json as { catalog: readonly unknown[] }).catalog),
    ).toBe(true);

    const ports = {
      callPlayer: vi.fn(),
      callCaptain: vi.fn(),
      callJudge: vi.fn(),
      callPlaybook: vi.fn(),
      emitStatus: vi.fn(),
      emitTelemetry: vi.fn(),
    };
    const originalEmitStatus = ports.emitStatus;
    const input = {
      sessionId: 'root-1',
      playbookId: 'captain',
      rootSessionId: 'root-1',
      depth: 0,
      ports,
    };
    const session = snapshotPlaybookSession(input);
    input.sessionId = 'mutated';
    ports.emitStatus = vi.fn();
    expect(session.sessionId).toBe('root-1');
    expect(session.ports.emitStatus).toBe(originalEmitStatus);
    expect(session.ports).not.toBe(ports);
    expect(Object.isFrozen(session.ports)).toBe(true);
    expect(Object.isFrozen(session)).toBe(true);

    expect(() =>
      snapshotPlaybookSession({
        ...input,
        sessionId: 'root-2',
        rootSessionId: 'other',
      }),
    ).toThrow('must be its own rootSessionId');
    expect(() =>
      snapshotPlaybookSession({
        ...input,
        sessionId: 'child-1',
        rootSessionId: 'root-1',
        depth: 1,
      }),
    ).toThrow('parentSessionId');
    expect(() =>
      snapshotPlaybookSession({
        sessionId: 'root-1',
        playbookId: 'captain',
        rootSessionId: 'root-1',
        parentSessionId: 'root-1',
        parentCallId: 'call-1',
        depth: 1,
        ports,
      }),
    ).toThrow('must differ from its root and parent');
    expect(() =>
      snapshotPlaybookSession({
        sessionId: 'parent-1',
        playbookId: 'captain',
        rootSessionId: 'root-1',
        parentSessionId: 'parent-1',
        parentCallId: 'call-2',
        depth: 2,
        ports,
      }),
    ).toThrow('must differ from its root and parent');
    expect(() =>
      snapshotPlaybookSession({
        sessionId: 'root-1',
        playbookId: 'captain',
        rootSessionId: 'root-1',
        parentSessionId: undefined,
        depth: 0,
        ports,
      }),
    ).toThrow('must not carry parent identity');
  });

  it('captures session identity and ports from own data descriptors once', () => {
    const ports = {
      callPlayer: vi.fn(),
      callCaptain: vi.fn(),
      callJudge: vi.fn(),
      callPlaybook: vi.fn(),
      emitStatus: vi.fn(),
      emitTelemetry: vi.fn(),
    };
    const sessionGet = vi.fn(() => {
      throw new Error('session member was re-read');
    });
    const portsGet = vi.fn(() => {
      throw new Error('port member was re-read');
    });
    const proxiedPorts = new Proxy(ports, { get: portsGet });
    const proxiedSession = new Proxy(
      {
        sessionId: 'root-proxy',
        playbookId: 'captain',
        rootSessionId: 'root-proxy',
        depth: 0,
        ports: proxiedPorts,
      },
      { get: sessionGet },
    );

    const session = snapshotPlaybookSession(proxiedSession);

    expect(session).toMatchObject({
      sessionId: 'root-proxy',
      playbookId: 'captain',
      rootSessionId: 'root-proxy',
      depth: 0,
    });
    expect(session.ports.callCaptain).toBe(ports.callCaptain);
    expect(sessionGet).not.toHaveBeenCalled();
    expect(portsGet).not.toHaveBeenCalled();

    const accessor = {
      playbookId: 'captain',
      rootSessionId: 'root-accessor',
      depth: 0,
      ports,
    } as Record<string, unknown>;
    const getter = vi.fn(() => 'root-accessor');
    Object.defineProperty(accessor, 'sessionId', {
      enumerable: true,
      get: getter,
    });
    expect(() =>
      snapshotPlaybookSession(
        accessor as unknown as Parameters<typeof snapshotPlaybookSession>[0],
      ),
    ).toThrow('must be an own data property');
    expect(getter).not.toHaveBeenCalled();
  });

  it('captures an optional player session store from own methods once', () => {
    const ports = {
      callPlayer: vi.fn(),
      callCaptain: vi.fn(),
      callJudge: vi.fn(),
      callPlaybook: vi.fn(),
      emitStatus: vi.fn(),
      emitTelemetry: vi.fn(),
    };
    const store = {
      select: vi.fn(() => false as const),
      update: vi.fn(),
      snapshot: vi.fn(() => ({})),
      restore: vi.fn(),
    };
    const storeGet = vi.fn(() => {
      throw new Error('store member was re-read');
    });
    const session = snapshotPlaybookSession({
      sessionId: 'root-store',
      playbookId: 'captain',
      rootSessionId: 'root-store',
      depth: 0,
      playerSessions: new Proxy(store, { get: storeGet }),
      ports,
    });

    expect(session.playerSessions).not.toBe(store);
    expect(session.playerSessions?.select).toBe(store.select);
    expect(session.playerSessions?.update).toBe(store.update);
    expect(session.playerSessions?.snapshot).toBe(store.snapshot);
    expect(session.playerSessions?.restore).toBe(store.restore);
    expect(storeGet).not.toHaveBeenCalled();
    expect(Object.isFrozen(session.playerSessions)).toBe(true);

    const accessorStore = {
      update: store.update,
      snapshot: store.snapshot,
      restore: store.restore,
    } as Record<string, unknown>;
    const selectGetter = vi.fn(() => store.select);
    Object.defineProperty(accessorStore, 'select', {
      enumerable: true,
      get: selectGetter,
    });
    expect(() =>
      snapshotPlaybookSession({
        sessionId: 'root-accessor-store',
        playbookId: 'captain',
        rootSessionId: 'root-accessor-store',
        depth: 0,
        playerSessions: accessorStore as never,
        ports,
      }),
    ).toThrow('playerSessions.select must be an own data property');
    expect(selectGetter).not.toHaveBeenCalled();

    expect(() =>
      snapshotPlaybookSession({
        sessionId: 'root-invalid-store',
        playbookId: 'captain',
        rootSessionId: 'root-invalid-store',
        depth: 0,
        playerSessions: { ...store, restore: undefined } as never,
        ports,
      }),
    ).toThrow('playerSessions.restore must be a function');
  });

  it('validates, detaches, and freezes exact host actor results', () => {
    const captainInput = {
      status: 'ok' as const,
      finalText: 'I handled it directly.',
    };
    const playerInput = {
      status: 'error' as const,
      resumeToken: 'player-session-1',
      error: 'The delegated task failed.',
    };

    const captainResult = validateCaptainResult(captainInput);
    const playerResult = validatePlayerResult(playerInput);
    captainInput.finalText = 'mutated';
    playerInput.resumeToken = 'mutated';

    expect(captainResult).toEqual({
      status: 'ok',
      finalText: 'I handled it directly.',
    });
    expect(playerResult).toEqual({
      status: 'error',
      resumeToken: 'player-session-1',
      error: 'The delegated task failed.',
    });
    expect(Object.isFrozen(captainResult)).toBe(true);
    expect(Object.isFrozen(playerResult)).toBe(true);

    expect(() =>
      validateCaptainResult({ status: 'ok', resumeToken: 'not allowed' }),
    ).toThrow('not a declared property');
    expect(() =>
      validatePlayerResult({ status: 'ok', finalText: undefined }),
    ).toThrow('must be a JSON value');
    expect(() => validatePlayerResult({ status: 'done' })).toThrow(
      'status is invalid',
    );
    expect(() =>
      validateCaptainResult({ status: 'ok', finalText: 42 }),
    ).toThrow('finalText must be a string');
  });

  it('admits a player result\'s optional observation of work left running (call-continuation-19)', () => {
    const one = [{ kind: 'local_agent', description: 'Explore the tests', subagentType: 'Explore' }];
    const two = [
      { kind: 'local_bash', description: 'npm test --watch' },
      { kind: 'local_agent', description: '', subagentType: 'general-purpose' },
    ];
    for (const tasks of [one, two]) {
      const input = { status: 'ok' as const, finalText: 'Done.', backgroundTasks: tasks };
      const result = validatePlayerResult(input);
      expect(result).toEqual(input);
      expect(result.backgroundTasks).not.toBe(tasks);
      expect(Object.isFrozen(result.backgroundTasks)).toBe(true);
      tasks[0]!.description = 'mutated';
      expect(result.backgroundTasks![0]!.description).not.toBe('mutated');
    }
    expect(validatePlayerResult({ status: 'ok', finalText: 'Done.' })).toEqual({
      status: 'ok',
      finalText: 'Done.',
    });
    expect(() =>
      validatePlayerResult({ status: 'ok', backgroundTasks: [] }),
    ).toThrow(new TypeError('player result.backgroundTasks must be a non-empty array'));
    expect(() =>
      validatePlayerResult({ status: 'ok', backgroundTasks: { kind: 'local_bash', description: 'x' } }),
    ).toThrow(new TypeError('player result.backgroundTasks must be a non-empty array'));
    expect(() =>
      validatePlayerResult({
        status: 'ok',
        backgroundTasks: [{ kind: 'local_bash', description: 'x', id: 't1' }],
      }),
    ).toThrow(new TypeError('player result.backgroundTasks[0].id is not a declared property'));
    expect(() =>
      validatePlayerResult({ status: 'ok', backgroundTasks: [{ kind: '', description: 'x' }] }),
    ).toThrow(new TypeError('player result.backgroundTasks[0].kind must be a non-empty string'));
  });

  it('normalizes Error and JSON error-like values consistently', () => {
    expect(
      normalizeError({ name: 'ChildFailure', message: 'review failed' }),
    ).toEqual({ name: 'ChildFailure', message: 'review failed' });

    const hostile = new Error('hidden');
    Object.defineProperties(hostile, {
      stack: {
        get: () => {
          throw new Error('stack trap');
        },
      },
      name: {
        get: () => {
          throw new Error('name trap');
        },
      },
      message: {
        get: () => {
          throw new Error('message trap');
        },
      },
    });
    expect(normalizeError(hostile)).toEqual({
      name: 'Error',
      message: 'Unknown error',
    });
  });

  it('validates exact nested-call and structured-state schemas', () => {
    expect(
      validatePlaybookCallStart(
        { state: 'suspended', childSessionId: 'child-1' },
        'review',
      ),
    ).toEqual({ state: 'suspended', childSessionId: 'child-1' });

    expect(() =>
      validatePlaybookCallResult(
        {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'child-1',
          state: {
            value: 'parked',
            activeStateIds: ['parked'],
            tags: ['playbook.parked'],
            status: 'active',
            quiescent: true,
            stateId: 'other',
          },
        },
        'review',
      ),
    ).toThrow('must equal the sole active state id');
    expect(() =>
      validatePlaybookCallResult(
        {
          status: 'error',
          playbookId: 'review',
          childSessionId: 'child-1',
        },
        'review',
      ),
    ).toThrow('requires a normalized error');

    const mutable = {
      status: 'ok' as const,
      playbookId: 'review',
      childSessionId: 'child-1',
      output: { summary: 'original' },
    };
    const validated = validatePlaybookCallResult(mutable, 'review');
    mutable.output.summary = 'mutated';
    expect(validated.output).toEqual({ summary: 'original' });
    expect(Object.isFrozen(validated)).toBe(true);
    expect(Object.isFrozen(validated.output)).toBe(true);
  });

  it('validates nested starts and results from one detached Proxy snapshot', () => {
    const resultGet = vi.fn(() => {
      throw new Error('result member was re-read');
    });
    const startGet = vi.fn(() => {
      throw new Error('start member was re-read');
    });
    const result = new Proxy(
      {
        status: 'ok' as const,
        playbookId: 'review',
        childSessionId: 'child-proxy',
        output: { summary: 'descriptor result' },
      },
      { get: resultGet },
    );
    const start = new Proxy(
      { state: 'settled' as const, result },
      { get: startGet },
    );

    const validatedResult = validatePlaybookCallResult(result, 'review');
    const validatedStart = validatePlaybookCallStart(start, 'review');

    expect(validatedResult).toEqual({
      status: 'ok',
      playbookId: 'review',
      childSessionId: 'child-proxy',
      output: { summary: 'descriptor result' },
    });
    expect(validatedStart).toEqual({
      state: 'settled',
      result: validatedResult,
    });
    expect(resultGet).not.toHaveBeenCalled();
    expect(startGet).not.toHaveBeenCalled();
    expect(Object.isFrozen(validatedResult)).toBe(true);
    expect(Object.isFrozen(validatedStart)).toBe(true);
  });
});
