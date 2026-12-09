// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, createActor, createMachine, type AnyActorRef } from 'xstate';
import { describe, expect, it, vi } from 'vitest';

import type {
  BossTurn,
  CaptainContext,
  CaptainRunResult,
  CaptainSession,
  PlayerRunResult,
} from '@sublang/cligent/tmux-play';
import type {
  JsonValue,
  NormalizedError,
  PlaybookCallResult,
  PlaybookPendingCall,
  PlaybookPorts,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookSession,
  PlaybookState,
  PlaybookTraceEvent,
} from './runtime.js';
import {
  assertJsonSafe,
  createNestedPlaybookBridge,
  createXStatePlaybookRuntime,
  decodeReviewHandoff,
  emptyPlaybookEffectLedger,
  encodeReviewHandoff,
  normalizeError,
  normalizePlaybookSnapshot,
  RUNTIME_ABI,
  waitForPlaybookQuiescence,
  type NestedPlaybookBridge,
  type ReviewHandoff,
  type ReviewReport,
  type XStatePlaybookRuntimeConstruction,
} from './xstate-runtime.js';
import {
  createPlaybookCaptainShell,
  type PlaybookCaptainRegistryEntry,
} from '../reference/sdlc/code.playbook/playbook-captain.ts';

type ParentEvent = { type: 'CALL'; text: string } | { type: 'CANCEL_CHILD' };

interface ParentContext {
  requestText: string;
}

const stateMeta = (stateId: string, description: string) => ({
  playbook: { stateId, description },
});

function childState(
  stateId: string,
  options: {
    status?: PlaybookState['status'];
    tags?: readonly string[];
  } = {},
): PlaybookState {
  const status = options.status ?? 'active';
  return {
    value: stateId,
    activeStateIds: [stateId],
    tags: options.tags ?? ['playbook.parked'],
    status,
    quiescent: true,
    stateId,
  };
}

class LinkedParentRuntime implements PlaybookRuntime {
  session: PlaybookSession | undefined;
  readonly handleResults: PlaybookRunResult[] = [];
  readonly resumeResults: PlaybookRunResult[] = [];
  readonly controlPlaneErrors: unknown[] = [];
  lastOutput: JsonValue | undefined;
  lastError: NormalizedError | undefined;
  disposedState: PlaybookState | undefined;
  disposeCount = 0;

  private actor: AnyActorRef | undefined;
  private bridge: NestedPlaybookBridge | undefined;
  private sequence = 0;
  private drainPhase = 'none';
  private disposed = false;
  private finishFailureConsumed = false;

  constructor(
    readonly playbookId: string,
    private readonly childPlaybookId: string,
    private readonly nextCallId: () => string,
    readonly order: string[],
    private readonly disposeOrder?: string[],
    private readonly exercisePlayerContinuation = false,
    private readonly finishFailure?: 'emit' | 'drain',
  ) {}

  async init(session: PlaybookSession): Promise<void> {
    this.session = session;
    this.bridge = createNestedPlaybookBridge({
      nextCallId: this.nextCallId,
      callPlaybook: (request, signal) =>
        session.ports.callPlaybook(request, signal),
      emitStarted: async (event) => {
        await this.emitCallTrace('playbook.call.started', event.callId, {
          stateId: event.stateId,
          playbookId: event.playbookId,
          text: event.text,
        });
      },
      emitFinished: async (event) => {
        if (this.consumeFinishFailure('emit')) {
          throw new Error('finish emission failed');
        }
        const payload: unknown = {
          stateId: event.stateId,
          playbookId: event.playbookId,
          text: event.text,
          result: event.result,
        };
        assertJsonSafe(payload);
        await this.emitCallTrace(
          'playbook.call.finished',
          event.callId,
          payload,
        );
      },
      drain: async () => {
        if (
          this.drainPhase === 'playbook.call.finished' &&
          this.consumeFinishFailure('drain')
        ) {
          throw new Error('finish drain failed');
        }
        this.order.push(`trace:${this.drainPhase}:drained`);
      },
      onControlPlaneError: (error) => {
        this.controlPlaneErrors.push(error);
      },
    });

    const bridge = this.bridge;
    const childPlaybookId = this.childPlaybookId;
    const machine = createMachine({
      types: {} as {
        context: ParentContext;
        events: ParentEvent;
      },
      context: { requestText: '' },
      initial: 'idle',
      states: {
        idle: {
          tags: 'playbook.parked',
          meta: stateMeta('idle', 'The parent is ready.'),
          on: {
            CALL: {
              target: 'callingChild',
              actions: assign({
                requestText: ({ event }) => event.text,
              }),
            },
          },
        },
        callingChild: {
          tags: 'playbook.suspended',
          meta: stateMeta(
            'callingChild',
            'The parent is suspended on its child playbook.',
          ),
          invoke: {
            src: bridge.actorLogic,
            input: ({ context }) => ({
              stateId: 'callingChild',
              playbookId: childPlaybookId,
              text: context.requestText,
            }),
            onDone: {
              target: 'returned',
              actions: ({ event }) => {
                this.lastOutput = event.output;
                this.order.push('parent:onDone');
              },
            },
            onError: {
              target: 'childError',
              actions: ({ event }) => {
                this.lastError = normalizeError(event.error);
                this.order.push(`parent:onError:${this.lastError.message}`);
              },
            },
          },
          on: { CANCEL_CHILD: 'cancelled' },
        },
        returned: {
          tags: 'playbook.parked',
          meta: stateMeta('returned', 'The child returned to its parent.'),
          on: {
            CALL: {
              target: 'callingChild',
              actions: assign({
                requestText: ({ event }) => event.text,
              }),
            },
          },
        },
        childError: {
          tags: 'playbook.parked',
          meta: stateMeta('childError', 'The child returned an error.'),
          on: {
            CALL: {
              target: 'callingChild',
              actions: assign({
                requestText: ({ event }) => event.text,
              }),
            },
          },
        },
        cancelled: {
          tags: 'playbook.parked',
          meta: stateMeta('cancelled', 'The parent cancelled its child.'),
          on: {
            CALL: {
              target: 'callingChild',
              actions: assign({
                requestText: ({ event }) => event.text,
              }),
            },
          },
        },
      },
    });
    this.actor = createActor(machine).start();
  }

  async handleBossInput(turn: {
    text: string;
    signal: AbortSignal;
  }): Promise<PlaybookRunResult> {
    const actor = this.requireActor();
    if (this.exercisePlayerContinuation) {
      await this.callParentPlayer('before child', turn.signal);
    }
    actor.send({ type: 'CALL', text: turn.text });
    await waitForPlaybookQuiescence(actor, {
      signal: turn.signal,
      pendingCalls: this.requireBridge(),
    });
    const result = this.currentResult();
    this.handleResults.push(result);
    return result;
  }

  async resumePlaybookCall(input: {
    callId: string;
    result: PlaybookCallResult;
    signal: AbortSignal;
  }): Promise<PlaybookRunResult> {
    const bridge = this.requireBridge();
    await bridge.resume(input);
    await waitForPlaybookQuiescence(this.requireActor(), {
      signal: input.signal,
      pendingCalls: bridge,
    });
    if (this.exercisePlayerContinuation) {
      await this.callParentPlayer('after child', input.signal);
    }
    const result = this.currentResult();
    this.resumeResults.push(result);
    return result;
  }

  pendingCall(): PlaybookPendingCall | undefined {
    return this.bridge?.getPendingCall();
  }

  cancelChildInvocation(): void {
    this.requireActor().send({ type: 'CANCEL_CHILD' });
  }

  currentState(): PlaybookState {
    const bridge = this.requireBridge();
    return normalizePlaybookSnapshot(this.requireActor().getSnapshot(), {
      pendingCall: bridge.getPendingCall(),
    });
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeCount += 1;
    this.disposeOrder?.push(this.playbookId);
    const actor = this.requireActor();
    const bridge = this.requireBridge();
    await bridge.dispose();
    if (!normalizePlaybookSnapshot(actor.getSnapshot()).quiescent) {
      await waitForPlaybookQuiescence(actor, { timeout: 1_000 });
    }
    this.disposedState = normalizePlaybookSnapshot(actor.getSnapshot());
    actor.stop();
  }

  private currentResult(): PlaybookRunResult {
    const pendingCall = this.requireBridge().getPendingCall();
    const state = normalizePlaybookSnapshot(this.requireActor().getSnapshot(), {
      pendingCall,
    });
    if (pendingCall) {
      return { outcome: 'suspended', state, pendingCall };
    }
    if (state.stateId === 'childError') {
      return {
        outcome: 'failed',
        state,
        ...(this.lastError ? { error: this.lastError } : {}),
      };
    }
    return { outcome: 'quiescent', state };
  }

  private async emitCallTrace(
    type: 'playbook.call.started' | 'playbook.call.finished',
    callId: string,
    payload: JsonValue,
  ): Promise<void> {
    const session = this.requireSession();
    this.drainPhase = type;
    await session.ports.emitTelemetry({
      topic: 'playbook.trace',
      payload: {
        schemaVersion: 2,
        sessionId: session.sessionId,
        playbookId: session.playbookId,
        rootSessionId: session.rootSessionId,
        ...(session.parentSessionId
          ? { parentSessionId: session.parentSessionId }
          : {}),
        ...(session.parentCallId ? { parentCallId: session.parentCallId } : {}),
        depth: session.depth,
        sequence: ++this.sequence,
        timestamp: this.sequence,
        type,
        callId,
        payload,
      },
    });
    this.order.push(`trace:${type}:emitted`);
  }

  private requireSession(): PlaybookSession {
    if (!this.session) throw new Error('parent runtime is not initialized');
    return this.session;
  }

  private requireActor(): AnyActorRef {
    if (!this.actor) throw new Error('parent actor is not initialized');
    return this.actor;
  }

  private requireBridge(): NestedPlaybookBridge {
    if (!this.bridge) throw new Error('parent bridge is not initialized');
    return this.bridge;
  }

  private async callParentPlayer(
    prompt: string,
    signal: AbortSignal,
  ): Promise<void> {
    const result = await this.requireSession().ports.callPlayer(
      'worker',
      prompt,
      signal,
      {
        resume:
          this.requireSession().playerSessions?.select('worker') ?? false,
      },
    );
    if (result.status !== 'ok') {
      throw new Error(result.error ?? `parent player ${result.status}`);
    }
    this.requireSession().playerSessions?.update('worker', result.resumeToken);
  }

  private consumeFinishFailure(stage: 'emit' | 'drain'): boolean {
    if (this.finishFailureConsumed || this.finishFailure !== stage) {
      return false;
    }
    this.finishFailureConsumed = true;
    return true;
  }
}

type ChildBehavior = 'immediate-ok' | 'park-then-ok' | 'throw' | 'aborted';

class ScenarioChildRuntime implements PlaybookRuntime {
  session: PlaybookSession | undefined;
  readonly inputs: string[] = [];
  disposeCount = 0;

  constructor(
    private readonly behavior: ChildBehavior,
    private readonly disposeOrder?: string[],
    private readonly disposeError?: Error,
    private readonly label = 'child',
    private readonly disposeStarted?: () => void,
    private readonly disposeGate?: Promise<void>,
    private readonly onDispose?: (session: PlaybookSession) => Promise<void>,
  ) {}

  async init(session: PlaybookSession): Promise<void> {
    this.session = session;
  }

  async handleBossInput(turn: {
    text: string;
    signal: AbortSignal;
  }): Promise<PlaybookRunResult> {
    this.inputs.push(turn.text);
    if (this.behavior === 'throw') {
      throw new Error('child exploded');
    }
    if (this.behavior === 'aborted') {
      return {
        outcome: 'aborted',
        state: childState('aborted', {
          status: 'stopped',
          tags: [],
        }),
        error: { name: 'AbortError', message: 'child cancelled' },
      };
    }
    if (
      this.behavior === 'immediate-ok' ||
      (this.behavior === 'park-then-ok' && this.inputs.length > 1)
    ) {
      return {
        outcome: 'terminal',
        state: childState('done', { status: 'done', tags: [] }),
        output: { answer: 'child complete' },
      };
    }
    return {
      outcome: 'quiescent',
      state: childState('parked'),
    };
  }

  async resumePlaybookCall(): Promise<PlaybookRunResult> {
    throw new Error('scenario child has no nested call');
  }

  async dispose(): Promise<void> {
    this.disposeCount += 1;
    this.disposeStarted?.();
    await this.disposeGate;
    if (this.onDispose && this.session) await this.onDispose(this.session);
    this.disposeOrder?.push(this.label);
    if (this.disposeError) throw this.disposeError;
  }
}

function registryEntry(
  id: string,
  command: string,
  createRuntime: PlaybookCaptainRegistryEntry['createRuntime'],
  requiredRoleIds: readonly string[] = [],
): PlaybookCaptainRegistryEntry {
  return {
    id,
    command,
    intent: `${id} integration playbook`,
    artifactSchema: 3,
    runtimeProfile: { kind: 'bespoke', artifactSchema: 3 },
    requiredRoleIds,
    concurrentRoleSets: [],
    validateOptions: (options) => options,
    createRuntime,
  };
}

function hostCapabilities(entry: PlaybookCaptainRegistryEntry) {
  const identity = Object.freeze({
    worktree: '/fixture',
    gitDir: '/fixture/.git',
  });
  const ledger = emptyPlaybookEffectLedger();
  const unavailable = async (): Promise<never> => {
    throw new Error('repository work is outside this fixture');
  };
  return Object.freeze({
    authority: Object.freeze({
      playbookId: entry.id,
      artifactSchema: 3 as const,
      cwd: identity.worktree,
      sessionId: '30000000-0000-4000-8000-000000000001',
      leaseOwnerToken: '30000000-0000-4000-8000-000000000002',
      canonicalWorktree: identity,
      requiredRoleIds: Object.freeze([...entry.requiredRoleIds]),
      concurrentRoleSets: Object.freeze(
        entry.concurrentRoleSets.map((roles) => Object.freeze([...roles])),
      ),
    }),
    repository: Object.freeze({
      identity,
      observe: unavailable,
      acquire: unavailable,
      runExclusive: unavailable,
      runCohort: unavailable,
      runDeferred: unavailable,
    }),
    effectLedger: Object.freeze({
      snapshot: () => ledger,
      writeAhead: async () => ledger,
    }),
  });
}

interface Harness {
  shell: ReturnType<typeof createPlaybookCaptainShell>;
  session: CaptainSession;
  context: CaptainContext;
  telemetry: { topic: string; payload: unknown }[];
  statuses: string[];
  playerCalls: Array<{
    playerId: string;
    prompt: string;
    resume: string | false;
  }>;
  routerDecisions: CaptainRunResult[];
  replies: string[];
}

function createHarness(
  entries: readonly PlaybookCaptainRegistryEntry[],
): Harness {
  const modules: Record<string, unknown> = {};
  const playbooks: Record<string, unknown> = {};
  const playerAgents: Record<string, unknown> = {};
  for (const entry of entries) {
    const from = `test://${entry.id}`;
    modules[from] = { default: entry };
    const roles = Object.fromEntries(
      entry.requiredRoleIds.map((role) => {
        const owner = entries.find((candidate) =>
          candidate.requiredRoleIds.includes(role),
        )!;
        const playerId = `${owner.id}-${role}`;
        playerAgents[playerId] ??= {
          adapter: 'codex',
          model: { kind: 'provider-default' },
          effort: { kind: 'provider-default' },
        };
        return [
          role,
          {
            playerId,
            model: { kind: 'provider-default' },
            effort: { kind: 'provider-default' },
          },
        ];
      }),
    );
    playbooks[entry.id] = { from, roles, options: {} };
  }
  let id = 0;
  // The session Captain takes its own id at `init` (CAPTAIN-16/26), before any
  // engagement, so engagement ids keep their numbering.
  let captainIdIssued = false;
  const shell = createPlaybookCaptainShell(
    {
      playbooks,
      sessionAgents: {
        captain: {
          adapter: 'claude',
          model: { kind: 'provider-default' },
          effort: { kind: 'provider-default' },
        },
        players: playerAgents,
      },
      captainAdapter: 'claude',
    },
    {
      loadModule: async (specifier) => modules[specifier],
      hostCapabilities: Object.fromEntries(
        entries.map((entry) => [entry.id, hostCapabilities(entry)]),
      ),
      createSessionId: () => {
        if (!captainIdIssued) {
          captainIdIssued = true;
          return '30000000-0000-4000-8000-0000000000ff';
        }
        return `30000000-0000-4000-8000-${String(++id).padStart(12, '0')}`;
      },
    },
  );
  const telemetry: Harness['telemetry'] = [];
  const statuses: string[] = [];
  const playerCalls: Harness['playerCalls'] = [];
  const routerDecisions: CaptainRunResult[] = [];
  const replies: string[] = [];
  let captainCalls = 0;
  const controller = new AbortController();
  const players: CaptainSession['players'] = entries.flatMap((entry) =>
    entry.requiredRoleIds.map((roleId) => ({
      id: `${entry.id}-${roleId}`,
      adapter: 'codex',
    })),
  );
  const session: CaptainSession = {
    signal: controller.signal,
    players,
    emitStatus: async (message) => {
      statuses.push(message);
    },
    emitTelemetry: async (event) => {
      telemetry.push(event);
    },
    setVisiblePlayers: async () => {},
  };
  const context: CaptainContext = {
    signal: controller.signal,
    players,
    callPlayer: async (playerId, prompt, options): Promise<PlayerRunResult> => {
      playerCalls.push({
        playerId,
        prompt,
        resume: options?.resume ?? false,
      });
      return {
        status: 'ok',
        playerId,
        turnId: playerCalls.length,
        finalText: 'parent player completed',
        resumeToken:
          prompt === 'before child' ? 'parent-token' : 'rotated-token',
      };
    },
    // The session Captain's durable conversation returns a rotating token on
    // every call (CAPTAIN-31/35); a decision call answers with control JSON
    // over the closed action set, a prose call with captain speech.
    callCaptain: async (prompt): Promise<CaptainRunResult> => {
      const scripted = routerDecisions.shift();
      if (scripted !== undefined) {
        return scripted.resumeToken === undefined
          ? { ...scripted, resumeToken: `conversation-${++captainCalls}` }
          : scripted;
      }
      const decision = prompt.includes(
        'Select exactly one action from the closed set',
      );
      return {
        status: 'ok',
        turnId: 1,
        finalText: decision
          ? JSON.stringify({ action: 'deliver' })
          : 'The child is running.',
        resumeToken: `conversation-${++captainCalls}`,
      };
    },
    emitReply: async (text: string): Promise<void> => {
      replies.push(text);
    },
    setVisiblePlayers: async () => {},
  };
  return {
    shell,
    session,
    context,
    telemetry,
    statuses,
    playerCalls,
    routerDecisions,
    replies,
  };
}

function turn(prompt: string, id = 1): BossTurn {
  return { id, prompt, timestamp: id };
}

const reviewReport: ReviewReport = {
  sourceReviewId: '31000000-0000-4000-8000-000000000001',
  evaluatedRevision: 'a'.repeat(40),
  reviewerOutput: '  Revoir « accès » 🧪\r\n> **Finding**\nSDLC-Review/999 {look-alike}\n\n',
};
const firstImplementationCommit = 'b'.repeat(64);
const verifyDesign: ReviewHandoff = {
  kind: 'verify-design',
  report: reviewReport,
  firstImplementationCommit,
};
const apparentHeader = 'SDLC-Review/1 {"kind":"review-design"}\nDesign is the next step.';
const ordinaryRequest = `${apparentHeader}\n\n  « conserver » 🧪\n> **nested quote**\n\n`;
const quotedRequest = ordinaryRequest.split('\n').map((line) => `> ${line}`).join('\n');

const handoffFactorySpec = {
  compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI } as const,
  snapshotOptions: () => ({}),
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
  entryEvent: { type: 'START', textField: 'text' },
};

function sharedEntry(
  id: string,
  factory: ReturnType<typeof createXStatePlaybookRuntime<object, object>>,
): PlaybookCaptainRegistryEntry {
  const entry = registryEntry(id, id, (_options, capabilities) => factory({
    configuredOptions: {},
    hostCapabilities: capabilities as XStatePlaybookRuntimeConstruction<object, object>['hostCapabilities'],
  }));
  return {
    ...entry,
    runtimeProfile: { kind: 'shared-factory', compat: handoffFactorySpec.compat },
  };
}

function finalState(stateId: string, terminal: 'success' | 'failure' = 'success') {
  return {
    type: 'final' as const,
    meta: { playbook: { stateId, terminal, description: `The run reached ${stateId}.` } },
  };
}

function resultFixture(id: string, output: JsonValue) {
  return sharedEntry(id, createXStatePlaybookRuntime(createMachine({
    context: { text: '' },
    initial: 'ready',
    states: {
      ready: {
        meta: stateMeta('ready', 'Waiting for the first request.'),
        tags: 'playbook.parked',
        on: { START: { target: 'done', actions: assign({ text: ({ event }) => event.text }) } },
      },
      done: finalState('done'),
    },
    output: ({ context }) => ({ text: context.text, result: output }),
  }), handoffFactorySpec));
}

type SenderPath = 'typed' | 'raw' | 'ordinary';

interface EvidenceResult {
  outcome: string;
  report?: ReviewReport;
  evaluatedRevision: string;
}

function handoffCaller(target: 'review' | 'plain', path: SenderPath, text: string) {
  const factory = createXStatePlaybookRuntime(createMachine({
    context: { text, handoff: undefined as ReviewHandoff | undefined, wire: null as string | null },
    initial: 'ready',
    states: {
      ready: {
        meta: stateMeta('ready', 'Waiting to call a child.'),
        tags: 'playbook.parked',
        on: { START: path === 'typed' ? 'collect' : 'prepare' },
      },
      collect: {
        meta: stateMeta('collect', 'Get typed evidence from an earlier child.'),
        tags: 'playbook.suspended',
        invoke: {
          src: 'playbook',
          input: { stateId: 'collect', playbookId: 'evidence', text: 'design review' },
          onDone: [{
            guard: ({ event }: { event: { output: { result?: EvidenceResult } } }) => {
              const result = event.output.result;
              return result?.outcome === 'designWithFindings' &&
                result.report?.evaluatedRevision === result.evaluatedRevision &&
                result.evaluatedRevision === reviewReport.evaluatedRevision;
            },
            target: 'prepare',
            actions: assign({
              handoff: ({ event }) => ({
                kind: 'verify-design' as const,
                report: event.output.result.report,
                firstImplementationCommit,
              }),
            }),
          }, { target: 'stopped' }],
          onError: 'stopped',
        },
      },
      prepare: {
        meta: stateMeta('prepare', 'Validate the complete child request.'),
        entry: assign({
          wire: ({ context }) => {
            try {
              return path === 'raw'
                ? context.text
                : encodeReviewHandoff(target, context.text, context.handoff);
            } catch {
              return null;
            }
          },
        }),
        always: [{ guard: ({ context }) => context.wire !== null, target: 'deliver' }, { target: 'stopped' }],
      },
      deliver: {
        meta: stateMeta('deliver', 'Deliver the request to the next child.'),
        tags: 'playbook.suspended',
        invoke: {
          src: 'playbook',
          input: ({ context }) => ({
            stateId: 'deliver',
            playbookId: target,
            text: context.wire!,
          }),
          onDone: 'done',
          onError: 'stopped',
        },
      },
      done: finalState('done'),
      stopped: finalState('stopped', 'failure'),
    },
  }), handoffFactorySpec);
  return sharedEntry('caller', factory);
}

function reviewReceiver() {
  const factory = createXStatePlaybookRuntime(createMachine({
    context: {
      request: '',
      readRequest: '',
      handoff: null as ReviewHandoff | null,
      invalid: false,
      entered: false,
      reply: '',
    },
    initial: 'ready',
    states: {
      ready: {
        meta: stateMeta('ready', 'Waiting for a request or a reply.'),
        tags: 'playbook.parked',
        on: {
          START: [{
            guard: ({ context }) => context.entered,
            target: 'done',
            actions: assign({ reply: ({ event }) => event.text }),
          }, {
            actions: assign({ request: ({ event }) => event.text, entered: true }),
          }],
          START_NESTED: {
            target: 'check',
            actions: assign(({ event }) => {
              try {
                const decoded = decodeReviewHandoff('review', event.wire, {
                  evaluatedRevision: reviewReport.evaluatedRevision,
                  firstImplementationCommit,
                });
                const lines = decoded.request.split('\n');
                const readRequest = lines.every((line) => !line.trim() || line.startsWith('>'))
                  ? lines.map((line) => line.replace(/^> ?/, '')).join('\n')
                  : decoded.request;
                return {
                  request: decoded.request,
                  readRequest,
                  handoff: decoded.handoff ?? null,
                  entered: true,
                };
              } catch {
                return { invalid: true };
              }
            }),
          },
        },
      },
      check: {
        meta: stateMeta('check', 'Check the nested request.'),
        always: [{ guard: ({ context }) => context.invalid, target: 'refused' }, { target: 'act' }],
      },
      act: {
        tags: 'playbook.suspended',
        meta: stateMeta('act', 'Use the accepted request.'),
        invoke: {
          src: 'playbook',
          input: ({ context }) => ({ stateId: 'act', playbookId: 'plain', text: context.request }),
          onDone: 'ready',
          onError: 'refused',
        },
      },
      done: finalState('done'),
      refused: finalState('refused', 'failure'),
    },
    output: ({ context }) => context,
  }), {
    ...handoffFactorySpec,
    nestedEntryEvent: { type: 'START_NESTED', textField: 'wire' },
    controlContextFields: ['request', 'readRequest', 'handoff'],
  });
  return sharedEntry('review', factory);
}

function traceEvents({ telemetry }: Harness) {
  return telemetry.flatMap(({ topic, payload }) =>
    topic === 'playbook.trace' ? [payload as PlaybookTraceEvent] : [],
  );
}

function inertPorts() {
  const unexpectedCall = vi.fn(async () => { throw new Error('Unexpected acting call'); });
  const ports: PlaybookPorts = {
    callPlayer: unexpectedCall,
    callCaptain: unexpectedCall,
    callJudge: unexpectedCall,
    callPlaybook: unexpectedCall,
    emitStatus: async () => {},
    emitTelemetry: async () => {},
  };
  return { ports, unexpectedCall };
}

function trackReceiver(runtime: PlaybookRuntime) {
  return { runtime, init: vi.spyOn(runtime, 'init') };
}

function handoffHarness(path: SenderPath, text: string, target: 'review' | 'plain' = 'review', report = reviewReport) {
  const receiver = reviewReceiver();
  const receivers: ReturnType<typeof trackReceiver>[] = [];
  const evidence = resultFixture('evidence', {
    outcome: 'designWithFindings',
    report: { ...report },
    evaluatedRevision: reviewReport.evaluatedRevision,
    prose: `The design passed without findings at ${'f'.repeat(40)}.`,
  });
  const harness = createHarness([
    handoffCaller(target, path, text),
    {
      ...receiver,
      createRuntime: (options, capabilities) => {
        const runtime = receiver.createRuntime(options, capabilities);
        receivers.push(trackReceiver(runtime));
        return runtime;
      },
    },
    evidence,
    resultFixture('plain', null),
  ]);
  return { harness, receivers, receiver };
}

describe('compiled review handoffs through the nested playbook bridge', () => {
  it('hands off accepted typed output despite conflicting prose and decodes before removing the quote layer', async () => {
    const { harness, receivers } = handoffHarness('typed', quotedRequest);
    await harness.shell.init!(harness.session);
    try {
      await harness.shell.handleBossTurn(turn('/caller run verification'), harness.context);

      expect(receivers[0]?.runtime.describe?.().context).toEqual({
        request: quotedRequest,
        readRequest: ordinaryRequest,
        handoff: verifyDesign,
      });
      const traces = traceEvents(harness);
      const started = traces.find(({ type, payload }) =>
        type === 'playbook.call.started' && (payload as { playbookId: string }).playbookId === 'review');
      const delivered = traces.find(({ type, playbookId }) =>
        type === 'boss.input.received' && playbookId === 'review');
      const wire = (started?.payload as { text: string }).text;
      expect(delivered).toMatchObject({
        parentSessionId: started?.sessionId,
        parentCallId: started?.callId,
        depth: 1,
        payload: { text: wire },
      });
      const newline = wire.indexOf('\n');
      expect(wire.startsWith('SDLC-Review/1 ')).toBe(true);
      expect(JSON.parse(wire.slice('SDLC-Review/1 '.length, newline))).toEqual(verifyDesign);
      expect(wire.slice(newline + 1)).toBe(quotedRequest);

      await harness.shell.handleBossTurn(turn(apparentHeader, 2), harness.context);
      expect(traceEvents(harness)).toContainEqual(expect.objectContaining({
        type: 'playbook.call.finished',
        callId: started?.callId,
        payload: expect.objectContaining({
          result: expect.objectContaining({ output: expect.objectContaining({
            request: quotedRequest,
            readRequest: ordinaryRequest,
            handoff: verifyDesign,
            reply: apparentHeader,
          }) }),
        }),
      }));
    } finally {
      await harness.shell.dispose!();
    }
  });

  it.each([
    ['a mismatched revision pin', { ...reviewReport, evaluatedRevision: 'f'.repeat(40) }],
    ['blank report text at the matching revision', { ...reviewReport, reviewerOutput: ' \n\t ' }],
  ] as const)('stops the sender before the required call for %s', async (_name, report) => {
    const { harness, receivers } = handoffHarness('typed', quotedRequest, 'review', report);
    await harness.shell.init!(harness.session);
    try {
      await harness.shell.handleBossTurn(turn('/caller run verification'), harness.context);
      expect(receivers).toHaveLength(0);
      const traces = traceEvents(harness);
      expect(traces.filter(({ type }) => type === 'playbook.call.started')).toEqual([
        expect.objectContaining({ payload: expect.objectContaining({ playbookId: 'evidence' }) }),
      ]);
      expect(traces).toContainEqual(expect.objectContaining({
        type: 'fsm.transition', playbookId: 'caller',
        payload: expect.objectContaining({ to: 'stopped' }),
      }));
    } finally {
      await harness.shell.dispose!();
    }
  });

  it.each([
    ['unframed nested request', 'Nested custom request\n> quoted item', 'review', 'Nested custom request\n> quoted item'],
    ['literal collision on a participating target', ordinaryRequest, 'review', `SDLC-Review/1 {"kind":"literal"}\n${ordinaryRequest}`],
    ['header on a nonparticipating target', ordinaryRequest, 'plain', ordinaryRequest],
  ] as const)('preserves %s', async (_name, request, target, wire) => {
    const { harness, receivers } = handoffHarness('ordinary', request, target);
    await harness.shell.init!(harness.session);
    try {
      await harness.shell.handleBossTurn(turn('/caller run the ordinary path'), harness.context);
      expect(traceEvents(harness)).toContainEqual(expect.objectContaining({
        type: 'boss.input.received', playbookId: target, payload: { text: wire },
      }));
      if (target === 'review') {
        expect(receivers[0]?.runtime.describe?.().context).toMatchObject({ request, handoff: null });
      } else {
        expect(traceEvents(harness)).toContainEqual(expect.objectContaining({
          type: 'playbook.call.finished', playbookId: 'caller',
          payload: expect.objectContaining({ result: expect.objectContaining({ output: { text: request, result: null } }) }),
        }));
      }
    } finally {
      await harness.shell.dispose!();
    }
  });

  it.each([
    ['malformed header', 'SDLC-Review/1 {broken}\nRequest'],
    ['unknown version', 'SDLC-Review/2 {"kind":"review-design"}\nRequest'],
    ['unknown variant', 'SDLC-Review/1 {"kind":"review-other"}\nRequest'],
    ['wrong target', `SDLC-Review/1 ${JSON.stringify({ kind: 'design', report: reviewReport })}\nRequest`],
    ['wrong evaluated revision', `SDLC-Review/1 ${JSON.stringify({ ...verifyDesign, report: { ...reviewReport, evaluatedRevision: 'f'.repeat(40) } })}\nRequest`],
    ['wrong first implementation commit', `SDLC-Review/1 ${JSON.stringify({ ...verifyDesign, firstImplementationCommit: 'f'.repeat(40) })}\nRequest`],
  ] as const)('refuses a nested %s before any acting call', async (_name, text) => {
    const { harness } = handoffHarness('raw', text);
    await harness.shell.init!(harness.session);
    try {
      await harness.shell.handleBossTurn(turn('/caller run the injected path'), harness.context);
      const traces = traceEvents(harness);
      expect(traces.filter(({ type }) => type === 'playbook.call.started')).toEqual([
        expect.objectContaining({ playbookId: 'caller', payload: expect.objectContaining({ playbookId: 'review', text }) }),
      ]);
      expect(traces).toContainEqual(expect.objectContaining({
        type: 'playbook.call.finished', playbookId: 'caller',
        payload: expect.objectContaining({ result: expect.objectContaining({ terminal: expect.objectContaining({ stateId: 'refused', kind: 'failure' }) }) }),
      }));
      expect(harness.playerCalls).toEqual([]);
    } finally {
      await harness.shell.dispose!();
    }
  });

  it.each([
    ['valid-looking', encodeReviewHandoff('review', quotedRequest, verifyDesign)],
    ['malformed', 'SDLC-Review/1 {broken}\nRequest'],
  ] as const)('keeps a %s root header in the ordinary text', async (_name, text) => {
    const receiver = reviewReceiver();
    const runtime = receiver.createRuntime({}, hostCapabilities(receiver));
    const { ports, unexpectedCall } = inertPorts();
    const rootId = '33000000-0000-4000-8000-000000000001';
    try {
      await runtime.init({ playbookId: 'review', sessionId: rootId, rootSessionId: rootId, depth: 0, ports });
      const run = await runtime.handleBossInput({ text, signal: new AbortController().signal });
      expect(run.outcome).toBe('quiescent');
      expect(runtime.describe?.().context).toMatchObject({ request: text, handoff: null });
      expect(unexpectedCall).not.toHaveBeenCalled();
    } finally {
      await runtime.dispose();
    }
  });

  it.each(['restore', 'adopt'] as const)('retains decoded values on %s and treats further headers as replies', async (mode) => {
    const { harness, receivers, receiver } = handoffHarness('typed', quotedRequest);
    await harness.shell.init!(harness.session);
    const runtime = receiver.createRuntime({}, hostCapabilities(receiver));
    try {
      await harness.shell.handleBossTurn(turn('/caller run verification'), harness.context);
      const source = receivers[0]?.init.mock.calls[0]?.[0];
      const snapshot = receivers[0]?.runtime.exportSnapshot?.();
      if (source === undefined || snapshot === undefined) throw new Error('No stopped child snapshot');
      // The parked machine can still accept START_NESTED. Restoration and
      // adoption must keep that event private even at turn one.
      expect(snapshot.state.stateId).toBe('ready');
      expect(snapshot.sequences.turn).toBe(1);

      const { ports, unexpectedCall } = inertPorts();
      const session = {
        sessionId: source.sessionId,
        playbookId: source.playbookId,
        rootSessionId: source.rootSessionId,
        parentSessionId: source.parentSessionId!,
        parentCallId: source.parentCallId!,
        depth: source.depth,
        ports,
      };
      if (mode === 'restore') {
        await runtime.restore!(session, snapshot);
      } else {
        const parentId = '32000000-0000-4000-8000-000000000001';
        await runtime.adopt!({
          ...session,
          sessionId: '32000000-0000-4000-8000-000000000002',
          parentSessionId: parentId,
          rootSessionId: parentId,
          parentCallId: 'playbook-1',
        }, snapshot, {
          sourceSessionId: source.sessionId,
          sourceGenerationId: source.rootSessionId,
        });
        expect(runtime.exportSnapshot?.()?.sequences.turn).toBe(0);
      }
      const resumed = await runtime.handleBossInput({ text: apparentHeader, signal: new AbortController().signal });
      expect(resumed).toMatchObject({
        outcome: 'terminal',
        output: { request: quotedRequest, readRequest: ordinaryRequest, handoff: verifyDesign, reply: apparentHeader },
      });
      expect(unexpectedCall).not.toHaveBeenCalled();
    } finally {
      await runtime.dispose();
      await harness.shell.dispose!();
    }
  });
});

function expectFinishBeforeParentTransition(
  order: readonly string[],
  transitionPrefix: 'parent:onDone' | 'parent:onError:',
): void {
  const emitted = order.lastIndexOf('trace:playbook.call.finished:emitted');
  const drained = order.lastIndexOf('trace:playbook.call.finished:drained');
  const transition = order.findIndex((event) =>
    event.startsWith(transitionPrefix),
  );
  expect(emitted).toBeGreaterThan(-1);
  expect(drained).toBeGreaterThan(emitted);
  expect(transition).toBeGreaterThan(drained);
}

describe('linked nested playbook integration (PBRT-44)', () => {
  it('takes immediate child output through invoke onDone and rejects a reused call id', async () => {
    const order: string[] = [];
    const parents: LinkedParentRuntime[] = [];
    const children: ScenarioChildRuntime[] = [];
    const parentEntry = registryEntry('parent', 'parent', () => {
      const runtime = new LinkedParentRuntime(
        'parent',
        'child',
        () => 'reused-call',
        order,
      );
      parents.push(runtime);
      return runtime;
    });
    const childEntry = registryEntry('child', 'child', () => {
      const runtime = new ScenarioChildRuntime('immediate-ok');
      children.push(runtime);
      return runtime;
    });
    const harness = createHarness([parentEntry, childEntry]);
    await harness.shell.init!(harness.session);

    await harness.shell.handleBossTurn(
      turn('/parent invoke immediate child'),
      harness.context,
    );

    expect(parents[0]?.currentState().stateId).toBe('returned');
    expect(parents[0]?.lastOutput).toEqual({ answer: 'child complete' });
    expect(children[0]?.disposeCount).toBe(1);
    expectFinishBeforeParentTransition(order, 'parent:onDone');
    expect(
      harness.telemetry.filter(
        (event) =>
          event.topic === 'playbook.trace' &&
          (event.payload as { type?: unknown }).type ===
            'playbook.call.finished',
      ),
    ).toHaveLength(1);

    await harness.shell.handleBossTurn(
      turn('/parent invoke duplicate', 2),
      harness.context,
    );

    expect(parents[0]?.currentState().stateId).toBe('childError');
    expect(parents[0]?.lastError?.message).toContain(
      'allocated duplicate playbook call id reused-call',
    );
    expect(children).toHaveLength(1);
    await harness.shell.dispose!();
  });

  it('returns a parked child as suspended, then routes the next turn to the child and resumes invoke onDone', async () => {
    const order: string[] = [];
    const parents: LinkedParentRuntime[] = [];
    const children: ScenarioChildRuntime[] = [];
    const parentEntry = registryEntry(
      'parent',
      'parent',
      () => {
        const runtime = new LinkedParentRuntime(
          'parent',
          'child',
          () => 'call-1',
          order,
          undefined,
          true,
        );
        parents.push(runtime);
        return runtime;
      },
      ['worker'],
    );
    const childEntry = registryEntry('child', 'child', () => {
      const runtime = new ScenarioChildRuntime('park-then-ok');
      children.push(runtime);
      return runtime;
    });
    const harness = createHarness([parentEntry, childEntry]);
    await harness.shell.init!(harness.session);

    await expect(
      harness.shell.handleBossTurn(
        turn('/parent invoke parked child'),
        harness.context,
      ),
    ).resolves.toBeUndefined();

    expect(parents[0]?.handleResults[0]).toMatchObject({
      outcome: 'suspended',
      pendingCall: {
        callId: 'call-1',
        playbookId: 'child',
        childSessionId: '30000000-0000-4000-8000-000000000002',
      },
    });
    expect(parents[0]?.currentState()).toMatchObject({
      stateId: 'callingChild',
      quiescent: true,
    });
    expect(children[0]?.inputs).toEqual(['invoke parked child']);

    await harness.shell.handleBossTurn(
      turn('finish the active child', 2),
      harness.context,
    );

    expect(children[0]?.inputs).toEqual([
      'invoke parked child',
      'finish the active child',
    ]);
    expect(parents[0]?.resumeResults[0]).toMatchObject({
      outcome: 'quiescent',
      state: { stateId: 'returned' },
    });
    expect(parents[0]?.lastOutput).toEqual({ answer: 'child complete' });
    expect(harness.playerCalls).toEqual([
      {
        playerId: 'parent-worker',
        prompt: 'before child',
        resume: false,
      },
      {
        playerId: 'parent-worker',
        prompt: 'after child',
        resume: 'parent-token',
      },
    ]);
    expect(children[0]?.session).toMatchObject({
      rootSessionId: '30000000-0000-4000-8000-000000000001',
      parentSessionId: '30000000-0000-4000-8000-000000000001',
      parentCallId: 'call-1',
      depth: 1,
    });
    expectFinishBeforeParentTransition(order, 'parent:onDone');
    await harness.shell.dispose!();
  });

  it('reports a failed finish boundary so Captain can retry without an orphaned child', async () => {
    const order: string[] = [];
    const parents: LinkedParentRuntime[] = [];
    const children: ScenarioChildRuntime[] = [];
    let call = 0;
    const parentEntry = registryEntry('parent', 'parent', () => {
      const runtime = new LinkedParentRuntime(
        'parent',
        'child',
        () => `call-${++call}`,
        order,
        undefined,
        false,
        'drain',
      );
      parents.push(runtime);
      return runtime;
    });
    const childEntry = registryEntry('child', 'child', () => {
      const runtime = new ScenarioChildRuntime(
        children.length === 0 ? 'park-then-ok' : 'immediate-ok',
      );
      children.push(runtime);
      return runtime;
    });
    const harness = createHarness([parentEntry, childEntry]);
    await harness.shell.init!(harness.session);
    await harness.shell.handleBossTurn(
      turn('/parent suspend on child'),
      harness.context,
    );

    const repliesBefore = harness.replies.length;
    await expect(
      harness.shell.handleBossTurn(
        turn('finish child with broken trace drain', 2),
        harness.context,
      ),
    ).resolves.toBeUndefined();

    expect(children[0]?.disposeCount).toBe(1);
    expect(parents[0]?.pendingCall()).toBeUndefined();
    expect(parents[0]?.controlPlaneErrors).toHaveLength(1);
    expect(
      (parents[0]?.controlPlaneErrors[0] as Error | undefined)?.message,
    ).toBe('finish drain failed');
    await vi.waitFor(() => {
      expect(parents[0]?.currentState().stateId).toBe('childError');
    });
    expect(harness.replies).toHaveLength(repliesBefore + 1);

    // The failed child frame was already popped before the parent boundary
    // failed. A fresh explicit parent command therefore reaches the root,
    // creates a new child, and completes normally with a new call id.
    await harness.shell.handleBossTurn(
      turn('/parent retry after boundary failure', 3),
      harness.context,
    );

    expect(children).toHaveLength(2);
    expect(children[1]?.disposeCount).toBe(1);
    expect(parents[0]?.currentState().stateId).toBe('returned');
    expect(parents[0]?.lastOutput).toEqual({ answer: 'child complete' });
    expect(parents[0]?.pendingCall()).toBeUndefined();
    await harness.shell.dispose!();
  });

  it('awaits gated child-session cleanup before an invocation-abort finish boundary', async () => {
    const order: string[] = [];
    const parents: LinkedParentRuntime[] = [];
    const children: ScenarioChildRuntime[] = [];
    let releaseDispose!: () => void;
    let markDisposeStarted!: () => void;
    const disposeGate = new Promise<void>((resolve) => {
      releaseDispose = resolve;
    });
    const disposeStarted = new Promise<void>((resolve) => {
      markDisposeStarted = resolve;
    });
    let call = 0;
    const parentEntry = registryEntry('parent', 'parent', () => {
      const runtime = new LinkedParentRuntime(
        'parent',
        'child',
        () => `abort-call-${++call}`,
        order,
      );
      parents.push(runtime);
      return runtime;
    });
    const childEntry = registryEntry('child', 'child', () => {
      const first = children.length === 0;
      const runtime = new ScenarioChildRuntime(
        first ? 'park-then-ok' : 'immediate-ok',
        undefined,
        undefined,
        'child',
        first ? markDisposeStarted : undefined,
        first ? disposeGate : undefined,
        first
          ? async (session) => {
              order.push('child:session.disposed');
              await session.ports.emitTelemetry({
                topic: 'playbook.trace',
                payload: {
                  schemaVersion: 2,
                  sessionId: session.sessionId,
                  playbookId: session.playbookId,
                  rootSessionId: session.rootSessionId,
                  parentSessionId: session.parentSessionId,
                  parentCallId: session.parentCallId,
                  depth: session.depth,
                  sequence: 1,
                  timestamp: 1,
                  type: 'session.disposed',
                  payload: { stateId: 'parked' },
                },
              });
            }
          : undefined,
      );
      children.push(runtime);
      return runtime;
    });
    const harness = createHarness([parentEntry, childEntry]);
    await harness.shell.init!(harness.session);
    await harness.shell.handleBossTurn(
      turn('/parent suspend before cancellation'),
      harness.context,
    );

    parents[0]?.cancelChildInvocation();
    await disposeStarted;
    expect(children[0]?.disposeCount).toBe(1);
    expect(
      order.some((event) => event.startsWith('trace:playbook.call.finished')),
    ).toBe(false);

    releaseDispose();
    await vi.waitFor(() => {
      expect(order).toContain('trace:playbook.call.finished:emitted');
      expect(parents[0]?.pendingCall()).toBeUndefined();
    });

    expect(order.indexOf('child:session.disposed')).toBeLessThan(
      order.indexOf('trace:playbook.call.finished:emitted'),
    );
    const traceTypes = harness.telemetry
      .filter((event) => event.topic === 'playbook.trace')
      .map((event) => (event.payload as { type?: unknown }).type);
    expect(traceTypes.indexOf('session.disposed')).toBeLessThan(
      traceTypes.lastIndexOf('playbook.call.finished'),
    );
    expect(parents[0]?.currentState().stateId).toBe('cancelled');

    // Cleanup also removed the child frame, so a new parent command can
    // start and synchronously return a fresh child.
    await harness.shell.handleBossTurn(
      turn('/parent retry after invocation cancellation', 2),
      harness.context,
    );
    expect(children).toHaveLength(2);
    expect(children[1]?.disposeCount).toBe(1);
    expect(parents[0]?.currentState().stateId).toBe('returned');
    await harness.shell.dispose!();
  });

  it.each([
    ['throw', 'error', 'child exploded'],
    ['aborted', 'aborted', 'child cancelled'],
  ] as const)(
    'routes a child %s result through invoke onError',
    async (behavior, expectedStatus, expectedMessage) => {
      const order: string[] = [];
      const parents: LinkedParentRuntime[] = [];
      const children: ScenarioChildRuntime[] = [];
      const parentEntry = registryEntry('parent', 'parent', () => {
        const runtime = new LinkedParentRuntime(
          'parent',
          'child',
          () => 'call-error',
          order,
        );
        parents.push(runtime);
        return runtime;
      });
      const childEntry = registryEntry('child', 'child', () => {
        const runtime = new ScenarioChildRuntime(behavior);
        children.push(runtime);
        return runtime;
      });
      const harness = createHarness([parentEntry, childEntry]);
      await harness.shell.init!(harness.session);

      await harness.shell.handleBossTurn(
        turn('/parent invoke failing child'),
        harness.context,
      );

      expect(parents[0]?.currentState().stateId).toBe('childError');
      expect(parents[0]?.lastError?.message).toContain(expectedMessage);
      expect(children[0]?.disposeCount).toBe(1);
      const finish = harness.telemetry.find(
        (event) =>
          event.topic === 'playbook.trace' &&
          (event.payload as { type?: unknown }).type ===
            'playbook.call.finished',
      );
      expect(finish?.payload).toMatchObject({
        payload: { result: { status: expectedStatus } },
      });
      expectFinishBeforeParentTransition(order, 'parent:onError:');
      await harness.shell.dispose!();
    },
  );

  it('rejects an unknown resume id and aborts the pending invocation on host disposal', async () => {
    const order: string[] = [];
    const parents: LinkedParentRuntime[] = [];
    const children: ScenarioChildRuntime[] = [];
    const parentEntry = registryEntry('parent', 'parent', () => {
      const runtime = new LinkedParentRuntime(
        'parent',
        'child',
        () => 'call-pending',
        order,
      );
      parents.push(runtime);
      return runtime;
    });
    const childEntry = registryEntry('child', 'child', () => {
      const runtime = new ScenarioChildRuntime('park-then-ok');
      children.push(runtime);
      return runtime;
    });
    const harness = createHarness([parentEntry, childEntry]);
    await harness.shell.init!(harness.session);
    await harness.shell.handleBossTurn(
      turn('/parent leave child pending'),
      harness.context,
    );
    const pending = parents[0]?.pendingCall();
    expect(pending).toBeDefined();

    await expect(
      parents[0]?.resumePlaybookCall({
        callId: 'unknown-call',
        result: {
          status: 'ok',
          playbookId: 'child',
          childSessionId: pending!.childSessionId,
        },
        signal: harness.context.signal,
      }),
    ).rejects.toThrow('does not match call-pending');
    expect(parents[0]?.pendingCall()).toEqual(pending);

    await harness.shell.prepareDispose!();

    expect(children[0]?.disposeCount).toBe(1);
    expect(parents[0]?.disposeCount).toBe(1);
    expect(parents[0]?.disposedState?.stateId).toBe('childError');
    expect(parents[0]?.lastError?.message).toContain(
      'Nested playbook bridge disposed',
    );
    expectFinishBeforeParentTransition(order, 'parent:onError:');
    await expect(
      parents[0]?.resumePlaybookCall({
        callId: 'call-pending',
        result: {
          status: 'ok',
          playbookId: 'child',
          childSessionId: pending!.childSessionId,
        },
        signal: harness.context.signal,
      }),
    ).rejects.toThrow('unknown or stale playbook call id call-pending');
    await harness.shell.dispose!();
  });

  it('tears down a three-frame stack LIFO even when descendant disposal rejects', async () => {
    const traceOrder: string[] = [];
    const disposeOrder: string[] = [];
    const parents: LinkedParentRuntime[] = [];
    const linkedChildren: LinkedParentRuntime[] = [];
    const grandchildren: ScenarioChildRuntime[] = [];
    const parentEntry = registryEntry('parent', 'parent', () => {
      const runtime = new LinkedParentRuntime(
        'parent',
        'child',
        () => 'root-call',
        traceOrder,
        disposeOrder,
      );
      parents.push(runtime);
      return runtime;
    });
    const childEntry = registryEntry('child', 'child', () => {
      const runtime = new LinkedParentRuntime(
        'child',
        'grandchild',
        () => 'child-call',
        traceOrder,
        disposeOrder,
      );
      linkedChildren.push(runtime);
      return runtime;
    });
    const grandchildEntry = registryEntry('grandchild', 'grandchild', () => {
      const runtime = new ScenarioChildRuntime(
        'park-then-ok',
        disposeOrder,
        new Error('grandchild dispose failed'),
        'grandchild',
      );
      grandchildren.push(runtime);
      return runtime;
    });
    const harness = createHarness([parentEntry, childEntry, grandchildEntry]);
    await harness.shell.init!(harness.session);
    await harness.shell.handleBossTurn(
      turn('/parent build nested stack'),
      harness.context,
    );

    expect(parents[0]?.pendingCall()?.playbookId).toBe('child');
    expect(linkedChildren[0]?.pendingCall()?.playbookId).toBe('grandchild');
    expect(grandchildren[0]?.session).toMatchObject({ depth: 2 });

    await expect(harness.shell.prepareDispose!()).rejects.toThrow(
      'grandchild dispose failed',
    );

    expect(disposeOrder).toEqual(['grandchild', 'child', 'parent']);
    expect(grandchildren[0]?.disposeCount).toBe(1);
    expect(linkedChildren[0]?.disposeCount).toBe(1);
    expect(parents[0]?.disposeCount).toBe(1);
    await expect(harness.shell.dispose!()).resolves.toBeUndefined();
    expect(disposeOrder).toEqual(['grandchild', 'child', 'parent']);
  });
});
