// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QUESTION, questionRegistry } from '../../../acceptance-fixtures/captain-question-flow.js';
import { createEvent, type AgentOptions } from '@sublang/cligent';
import { assign, createMachine } from 'xstate';
import { describe, expect, it } from 'vitest';
import {
  captainFollowUpBlock,
  createXStatePlaybookRuntime,
  PLAYER_FOLLOW_UP_INSTRUCTION,
} from '../../../src/xstate-runtime.js';
import { createSessionStore, isUncertainTurnDiscardable } from './session-store.js';
import { openSessionHost } from './session-host.js';
import { executionConfigFromPlan } from './bin/run.js';
import { _internal } from './playbook-captain.js';
import { loadLaunchPlan } from './bin/launch-config.js';

const meta = (stateId: string) => ({
  playbook: { stateId, description: stateId },
});
const PR_OPENED = 'PR opening reported and accepted';
const PR_URL = 'https://example.invalid/project/pull/27';
function entry(id: string, child = false, counts = false, keepsError = false, delivery?: 'relay' | 'call' | 'pr', prelude = false) {
  const workTarget = child ? 'child' : delivery === 'pr' ? 'opened' : 'done';
  const factory = createXStatePlaybookRuntime(
    createMachine(
      {
        initial: 'ready',
        context: { task: '' },
        states: {
          ready: {
            meta: meta('ready'),
            tags: ['playbook.parked'],
            on: {
              START: {
                target: prelude ? 'prime' : 'work',
                actions: assign({ task: ({ event }) => event.text }),
              },
            },
          },
          ...(prelude ? {
            prime: {
              meta: { playbook: { ...meta('prime').playbook, role: 'worker' } },
              tags: ['playbook.busy'],
              invoke: {
                src: 'player',
                input: { stateId: 'prime', sourceItem: 'FLOW-0', role: 'worker', prompt: 'Acknowledge the task before starting work.', result: { done: 'Task acknowledged.' } },
                onDone: 'primed', onError: 'failed',
              },
            },
            primed: { meta: meta('primed'), tags: ['playbook.parked'], on: { START: 'work' } },
          } : {}),
          work: {
            meta: {
              playbook: {
                stateId: 'work',
                description: 'Do the work',
                role: 'worker',
              },
            },
            tags: ['playbook.busy'],
            invoke: {
              src: 'player',
              input: ({ context }) => ({
                stateId: 'work',
                sourceItem: 'FLOW-1',
                role: 'worker',
                prompt: `${id} work: ${context.task}`,
                result: { done: delivery === 'pr' ? 'PR opened. Output shall include `url: <PR URL>`.' : 'Work complete.' },
              }),
              onDone: {
                ...(delivery === 'pr' ? { guard: ({ event }: any) => event.output.guard === 'done' } : {}),
                target: workTarget,
                actions: [{
                  type: 'playbook.acceptedOutcome',
                  params: {
                    source: 'work',
                    target: workTarget,
                    acceptedOutcome: 'done',
                  },
                }, ...(delivery === 'pr' ? [{
                  type: 'playbook.deliveryMilestone',
                  params: {
                    key: 'pr', meaning: PR_OPENED, complete: false,
                    identifiers: [{ name: 'url', from: 'result', path: ['url'] }],
                  },
                }] : [])],
              },
              // A compiled machine keeps the failure as a JSON-safe
              // `lastError`, from which the runtime publishes its cause.
              onError: keepsError
                ? {
                    target: 'failed',
                    actions: assign({
                      lastError: ({ event }: any) => ({
                        name: event.error?.name ?? 'Error',
                        message: String(event.error?.message ?? event.error),
                      }),
                    }) as any,
                  }
                : 'failed',
            },
          },
          ...(child
            ? {
                child: {
                  meta: { playbook: { ...meta('child').playbook, ...(delivery === 'relay' ? { delivery: { relay: true } } : {}) } },
                  tags: ['playbook.suspended'],
                  invoke: {
                    src: 'playbook',
                    input: ({ context }: any) => ({
                      stateId: 'child',
                      sourceItem: 'FLOW-2',
                      playbookId: delivery === 'relay' || delivery === 'call' ? 'pr' : 'leaf',
                      text: context.task,
                    }),
                    onDone: counts ? 'finish' : 'done',
                    onError: 'failed',
                  },
                },
              }
            : {}),
          ...(delivery === 'pr' ? {
            opened: {
              meta: meta('opened'),
              tags: ['playbook.parked'],
              on: {
                CHECK_MERGE: 'checkMerge',
                RESTART: { target: 'checkMerge', actions: { type: 'playbook.resetDelivery' } },
                FINISH: 'done',
              },
            },
            checkMerge: {
              meta: { playbook: { ...meta('checkMerge').playbook, role: 'worker' } },
              tags: ['playbook.busy'],
              invoke: {
                src: 'player',
                input: {
                  stateId: 'checkMerge', sourceItem: 'FLOW-4', role: 'worker',
                  prompt: 'Confirm the PR merge.',
                  result: { merged: 'Merge independently confirmed. Output shall include `url: <PR URL>`.' },
                },
                onDone: {
                  guard: ({ event }: any) => event.output.guard === 'merged',
                  target: 'opened',
                  actions: [
                    { type: 'playbook.acceptedOutcome', params: { source: 'checkMerge', target: 'opened', acceptedOutcome: 'merged' } },
                    {
                      type: 'playbook.deliveryMilestone',
                      params: {
                        key: 'pr', meaning: 'Pull request merged', complete: true,
                        identifiers: [{ name: 'url', from: 'result', path: ['url'] }],
                      },
                    },
                  ],
                },
                onError: 'failed',
              },
            },
          } : {}),
          ...(counts
            ? {
                finish: {
                  meta: {
                    playbook: {
                      stateId: 'finish',
                      description: 'Finish parent work',
                      role: 'worker',
                    },
                  },
                  tags: ['playbook.busy'],
                  invoke: {
                    src: 'player',
                    input: {
                      stateId: 'finish',
                      sourceItem: 'FLOW-3',
                      role: 'worker',
                      prompt: 'Finish parent',
                      result: { done: 'Work complete.' },
                    },
                    onDone: 'done',
                    onError: 'failed',
                  },
                },
              }
            : {}),
          failed: {
            meta: meta('failed'),
            tags: ['playbook.parked'],
            on: { START: 'work' },
          },
          done: { meta: meta('done'), type: 'final' },
        },
      },
      { actions: {
        'playbook.acceptedOutcome': () => {},
        'playbook.deliveryMilestone': () => {},
        'playbook.resetDelivery': () => {},
      } },
    ),
    {
      label: id,
      compat: { artifactSchema: 4, runtimeAbi: 1 },
      snapshotOptions: () => ({}),
      unfinishedFinalStateIds: new Set<string>(),
      entryEvent: { type: 'START', textField: 'text' },
      ...(delivery === 'pr' ? {
        classifyBossText: async (text: string) => ({
          type: text === 'restart delivery' ? 'RESTART' : text === 'finish' ? 'FINISH' : text === 'confirm merge' ? 'CHECK_MERGE' : 'START',
        }),
      } : {}),
      roleStates: {
        ...(prelude ? { prime: { role: 'worker', label: 'prime' } } : {}),
        work: { role: 'worker', label: 'Do the work' },
        ...(delivery === 'pr' ? { checkMerge: { role: 'worker', label: meta('checkMerge').playbook.description } } : {}),
        ...(counts
          ? { finish: { role: 'worker', label: 'Finish parent work' } }
          : {}),
      },
      outcomeAuthority: {
        governedPlayerStates: {
          ...(prelude ? { prime: { done: { fields: {} } } } : {}),
          work: {
            done: {
              fields: delivery === 'pr' ? { url: 'semantic' } : {},
            },
          },
          ...(delivery === 'pr' ? {
            checkMerge: { merged: { fields: { url: 'semantic' } } },
          } : {}),
          ...(counts
            ? {
                finish: {
                  done: { fields: {} },
                },
              }
            : {}),
        },
      },
    },
  );
  return {
    ...(counts || id === 'leaf'
      ? {
          summaryPolicy: {
            stateCountLabels: counts
              ? { work: 'parent step', finish: 'parent finish' }
              : { work: 'child step' },
            copyPasteGuardNames: [],
            savedCountsLine: (_counts: unknown, rounds: number) =>
              `${id} saved ${rounds} rounds.`,
          },
        }
      : {}),
    id,
    command: id,
    intent: `${id} task`,
    artifactSchema: 4,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: ['worker'],
    concurrentRoleSets: [],
    validateOptions: (options: unknown) => options ?? {},
    createRuntime: (options: unknown) => factory(options),
  };
}

it.each([
  'step',
  'adjudication',
  'adjudication-follow-up',
  'adopted-assessment',
  'vanished',
  'counts',
  'auto-child',
  'answer-failure',
  'start-prepares-question',
  'child-cancel',
  'child-later-cancel',
  'child-only-counts',
  'save-failure',
])(
  'keeps the stopped step through %s recovery and process loss',
  async (kind) => {
    const dir = await mkdtemp(join(tmpdir(), 'captain-progress-'));
    let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
    let allow = kind === 'answer-failure',
      failLeaf = true,
      judgeFailed = false;
    let crash = false,
      refusePoint = false,
      vanish = false;
    let interrupted = false;
    let otherActive = false;
    let otherContinuing = false;
    let lateTokenEmitted = false;
    let otherRoot: string | undefined;
    const playerResumes: Array<string | undefined> = [];
    const players: string[] = [];
    const closings: string[] = [];
    const questionChecks: string[] = [];
    const preparations: string[] = [];
    let failedFinish = kind === 'auto-child';
    let leafCalls = 0;
    const records: any[] = [];
    const judged = ['adjudication', 'adjudication-follow-up', 'adopted-assessment'].includes(kind);
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: AgentOptions) {
        let result = '{"guard":"done"}';
        // troubleshooting-14: a preparation's prompt quotes the run's record,
        // other calls' words included, so it is told apart by its start.
        if (prompt.startsWith('You are Captain preparing an interrupted playbook')) {
          preparations.push(prompt);
          // Boss may edit the folder while a preparation runs.
          await writeFile(join(dir, 'edited-meanwhile.txt'), `${preparations.length}`);
          if (kind === 'start-prepares-question') allow = true;
          result = JSON.stringify({
            status: allow ? 'ready' : 'blocked',
            summary: allow
              ? 'Prerequisites checked.'
              : 'Wait for the test instruction.',
            ...(allow && kind === 'adjudication-follow-up' ? { followUp: 'Report the file you wrote.' } : {}),
          });
        } else if (prompt.includes('Check whether existing instructions already answer')) {
          questionChecks.push(prompt);
          result = ['auto-child', 'start-prepares-question'].includes(kind) ? '{"instructionIndex":0}' : '{"instructionIndex":null}';
        } else if (prompt.includes('Classify the following Boss message')) {
          // PBRT-2: past a call parked open, Boss's text is a fresh directive.
          result = otherContinuing || prompt.includes('\nCall parked open: ')
            ? '{"type":"START"}'
            : '{"type":"BOSS_REPLY","questionId":"choice"}';
        } else if (
          prompt.includes('Select exactly one action from the closed set')
        ) {
          result = JSON.stringify(
            prompt.includes('[Boss message]\nAnswer child')
              ? { action: 'deliver' }
              : prompt.includes('[Boss message]\nStop flow')
                ? { action: 'dismiss' }
                : prompt.includes('[Boss message]\nResume other')
                  ? { action: 'resume', playbookId: 'other' }
                : prompt.includes('[Boss message]\nResume flow')
                  ? { action: 'resume', playbookId: 'flow' }
                  : { action: 'recover' },
          );
        } else if (prompt.includes('An action just settled')) {
          closings.push(prompt);
          result = 'Work has stopped at the next step.';
        } else if (prompt.includes('This is hidden control work.')) {
          if (otherActive) result = JSON.stringify({ guard: 'done' });
          if (['answer-failure', 'auto-child', 'child-later-cancel', 'child-only-counts', 'start-prepares-question'].includes(kind) && prompt.includes('needsBossReply') && (leafCalls === 1 || kind === 'child-only-counts')) result = JSON.stringify({ guard: 'needsBossReply' });
          if ((judged || kind === 'start-prepares-question') && !judgeFailed) {
            judgeFailed = true;
            throw new Error('assessment network interruption');
          }
        } else {
          // DR-090 §3, call-continuation-18: the player's body follows its role line and the instruction line.
          const body = prompt.replace(/^Role: [^\n]*\n[^\n]*\n\n/, '');
          players.push(body);
          playerResumes.push(options?.resume);
          if (otherActive) {
            result = QUESTION;
          } else if (body.startsWith('flow work:')) {
            if (!judged && !allow && !['counts', 'auto-child', 'start-prepares-question'].includes(kind)) {
              throw new Error('missing local prerequisite');
            }
          } else if (body === 'Finish parent') {
            if (!failedFinish) {
              failedFinish = true;
              throw new Error('parent needs recovery');
            }
          } else if (['answer-failure', 'auto-child', 'child-later-cancel', 'child-only-counts', 'start-prepares-question'].includes(kind)) {
            leafCalls++;
            if (kind === 'answer-failure' && leafCalls === 2) throw new Error('answer accepted, then failed');
            if (kind === 'child-later-cancel' && leafCalls === 2) {
              controller!.host.abortActiveTurn('cancel later child turn');
              // A provider may still finish after cancellation. Its late token
              // belongs to the cancelled job and must never replace another's.
              lateTokenEmitted = true;
              yield createEvent('done', this.agent, { status: 'success', result: 'Late child result.', resumeToken: 'late-cancelled-token', usage: { toolUses: 0 }, durationMs: 1 }, 'late-child');
              return;
            }
          } else if (kind === 'child-cancel' && !interrupted) {
            interrupted = true;
            controller!.host.abortActiveTurn('cancel active child');
            throw new Error('child cancelled');
          } else if (failLeaf) throw new Error('downstream interruption');
          if (!otherActive) result = ['answer-failure', 'auto-child', 'child-later-cancel', 'child-only-counts', 'start-prepares-question'].includes(kind) && (leafCalls === 1 || kind === 'child-only-counts') ? QUESTION : 'Work complete.';
        }
        yield createEvent(
          'done',
          this.agent,
          {
            status: 'success',
            result,
            resumeToken: otherActive ? 'other-token' : 'fixture-token',
            usage: { toolUses: 0 },
            durationMs: 1,
          },
          'test-session',
        );
      }
    }
    try {
      const configPath = join(dir, 'config.yaml');
      await writeFile(
        configPath,
        'captain: { adapter: claude, model: fixture-model }\nplayers:\n  root.worker: { adapter: claude, model: fixture-model }\n  child.worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: root.worker } }\n  leaf: { from: "mod://leaf", roles: { worker: child.worker } }\n' + (kind === 'child-later-cancel' ? '  other: { from: "mod://other", roles: { worker: child.worker } }\n' : ''),
      );
      const flow = entry('flow', true, ['counts', 'auto-child', 'child-only-counts'].includes(kind)),
        leaf = ['answer-failure', 'auto-child', 'child-later-cancel', 'child-only-counts', 'start-prepares-question'].includes(kind) ? { ...questionRegistry, id: 'leaf', command: 'leaf', summaryPolicy: { stateCountLabels: { consult: 'child step' }, copyPasteGuardNames: [], savedCountsLine: () => 'Leaf saved counts' } } : entry('leaf');
      const loadModule = async (id: string) => ({
        default: id.endsWith('other')
          ? entry('other', false, false, false, undefined, true)
          : id.endsWith('leaf')
          ? leaf
          : {
              ...flow,
              createRuntime: (
                ...args: Parameters<typeof flow.createRuntime>
              ) => {
                const runtime = flow.createRuntime(...args);
                return {
                  ...runtime,
                  describe() {
                    const view = runtime.describe!();
                    return vanish
                      ? { ...view, actions: [], recovery: undefined }
                      : view;
                  },
                  async apply(
                    input: Parameters<NonNullable<typeof runtime.apply>>[0],
                  ) {
                    const result = await runtime.apply!(input);
                    if (
                      allow &&
                      !interrupted &&
                      kind === 'adopted-assessment'
                    ) {
                      interrupted = true;
                      crash = true;
                      controller!.host.abortActiveTurn(
                        'process interrupted after recovery',
                      );
                    }
                    return result;
                  },
                };
              },
            },
      });
      const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
      const wrappedStore = {
        ...store,
        async acquire(id: string) {
          const lease = await store.acquire(id);
          return {
            ...lease,
            async recordProgress(change: any) {
              if (kind === 'save-failure' && allow && change.snapshot?.mode === 'chat') throw new Error('optional save failed');
              if (crash && refusePoint) throw new Error('process lost before checkpoint');
              await lease.recordProgress(change);
              if (allow && !interrupted && ['step', 'adjudication'].includes(kind) && !change.step && change.snapshot?.frames?.length === 2) {
                interrupted = true; crash = true;
                controller!.host.abortActiveTurn('interrupted after the child parked');
                throw new Error('lost checkpoint acknowledgement');
              }
              if (kind === 'vanished' && allow && change.step?.kind === 'preparation' && change.step.result !== undefined && !interrupted) {
                interrupted = true; crash = true;
                controller!.host.abortActiveTurn('stopped before dispatch');
                throw new Error('stopped before dispatch');
              }
            },
            async settle(point: any) {
              if (crash) throw new Error('process lost before settlement');
              return lease.settle(point);
            },
          };
        },
      };
      const config = executionConfigFromPlan(
        await loadLaunchPlan({ userConfigPath: configPath, loadModule }),
      );
      const options = {
        store: wrappedStore,
        config,
        loadModule,
        cwd: dir,
        adapterImports: { claude: async () => Adapter } as never,
        observers: [
          {
            onRecord(record: any) {
              records.push(record);
            },
          },
        ],
      };
      controller = await openSessionHost({ ...options, mode: 'new' });
      if (kind === 'child-later-cancel') {
        otherActive = true;
        const other = await controller.handleBossTurn('/other Retain this separate job.');
        otherRoot = other.snapshot.frames[0].rootSessionId;
        expect((await controller.lease.readHints()).jobs[otherRoot]).toEqual({ 'child.worker': 'other-token' });
        otherActive = false;
      }
      const first = await controller.handleBossTurn(
        '/flow original flow request',
      );
      if (kind === 'start-prepares-question') {
        expect(first.snapshot.mode).toBe('chat');
        expect(questionChecks).toHaveLength(1);
        expect(questionChecks[0]).toContain('Later Boss input (context only): []');
        expect(closings.at(-1)).toContain('Delivered the existing task instruction');
        expect(closings.at(-1)).not.toContain('Delivered the saved instruction');
        return;
      }
      if (kind === 'answer-failure') {
        expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('awaitBossReply');
        expect(preparations).toHaveLength(0);
        allow = false;
        const next = await controller.handleBossTurn('Answer child');
        // recovery-33: the answer's exchange saved no reply, so nothing is prepared.
        expect(preparations).toHaveLength(0);
        const facts = JSON.stringify(next.snapshot.journal.filter((e: any) => e.kind === 'outcome' && e.turnId === next.snapshot.sequences.turn));
        expect(facts).toContain('Delivered the Boss text');
        expect(facts).not.toContain('did not accept');
        return;
      }
      if (kind === 'auto-child') {
        expect(first.snapshot.mode, closings.at(-1)).toBe('chat');
        const closing = closings.at(-1)!;
        expect(closing).toContain('2 child steps');
        expect(closing).toContain('1 parent finish');
        expect(closing).toContain('flow saved 4 rounds.');
        expect(closing).not.toContain('Leaf saved counts');
        expect(first.snapshot.journal.filter(({ kind }: any) => kind === 'action').map(({ payload }: any) => payload.action)).toEqual(['start', 'recover']);
        return;
      }
      expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      const sourceSession = first.snapshot.frames[0].sessionId;
      if (kind === 'counts') {
        allow = true;
        failLeaf = false;
        // recovery-33: the parent's own lost reply waits for Boss again.
        const parked = await controller.handleBossTurn('Answer child');
        expect(parked.snapshot.frames.map((f: any) => f.runtime.state.stateId)).toEqual(['failed']);
        const completed = await controller.handleBossTurn('Continue the parent');
        expect(completed.snapshot.mode).toBe('chat');
        // Each turn's closing counts the rounds that turn ran.
        const [before, closing] = closings.slice(-2) as [string, string];
        expect(before).toContain('1 child step');
        expect(before).toContain('1 parent finish');
        expect(before).toContain('flow saved 2 rounds.');
        expect(before).not.toContain('leaf saved');
        expect(closing).toContain('1 parent finish');
        expect(closing).toContain('flow saved 1 rounds.');
        expect(closing).not.toContain('leaf saved');
        const actions = completed.snapshot.journal.filter(
          ({ kind }: any) => kind === 'action',
        );
        const outcomes = completed.snapshot.journal.filter(
          ({ kind }: any) => kind === 'outcome',
        );
        expect(actions).toHaveLength(outcomes.length);
        return;
      }

      if (kind === 'adjudication-follow-up') {
        // recovery-7: where the continuation assesses the saved result, a
        // preparation's `followUp` makes it a failed preparation: the leaf
        // stays parked and nothing is applied.
        expect(controller.listRuntimeActions().map(({ id }) => id)).toContain('retry:adjudication');
        allow = true;
        const parked = await controller.recover('Prepare and continue.');
        expect(parked.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
        expect(preparations).toHaveLength(2);
        expect(preparations.at(-1)).not.toContain('"followUp"');
        expect(JSON.stringify(parked.snapshot.journal)).toContain('Captain preparation returned an invalid result');
        expect(players.filter((prompt) => prompt.startsWith('flow work:'))).toHaveLength(1);
        expect(controller.listRuntimeActions().map(({ id }) => id)).toContain('retry:adjudication');
        return;
      }
      if (kind === 'adopted-assessment') {
        await controller.handleBossTurn('Stop flow');
        const adopted = await controller.handleBossTurn('Resume flow');
        expect(adopted.snapshot.frames[0].sessionId).not.toBe(sourceSession);
        expect(adopted.snapshot.frames[0].request).toBe(
          'original flow request',
        );
        refusePoint = true;
      }
      if (kind === 'vanished') refusePoint = true;
      allow = true;
      if (kind === 'child-later-cancel' || kind === 'child-only-counts') {
        const parked = await controller.recover('Prepare and continue.');
        expect(parked.snapshot.frames.map((f: any) => f.playbookId)).toEqual(['flow', 'leaf']);
        if (kind === 'child-only-counts') {
          await controller.handleBossTurn('Answer child');
          expect(closings.at(-1)).toContain('Leaf saved counts');
          expect(closings.at(-1)).not.toContain('flow saved');
        } else {
          const activeRoot = parked.snapshot.frames[0].rootSessionId;
          expect((await controller.lease.readHints()).jobs).toMatchObject({
            [otherRoot!]: { 'child.worker': 'other-token' },
            [activeRoot]: { 'root.worker': 'fixture-token', 'child.worker': 'fixture-token' },
          });
          await expect(controller.recover('Answer the child.')).rejects.toThrow();
          const stopped = await controller.read();
          expect(stopped.state).toBe('settled');
          expect(stopped.snapshot.frames.map((f: any) => f.playbookId)).toEqual(['flow', 'leaf']);
          expect(controller.shell.exportSnapshot().playerSessions['child.worker'].resumeToken).toBeUndefined();
          expect((await controller.lease.readHints()).jobs).toEqual({
            [otherRoot!]: { 'child.worker': 'other-token' },
            [activeRoot]: { 'root.worker': 'fixture-token' },
          });
          expect(lateTokenEmitted).toBe(true);
          expect(stopped.retainedGenerations.other).toBeDefined();
          expect((await controller.recover('Continue child.')).snapshot.mode).toBe('chat');
          expect(playerResumes.at(-1)).toBeUndefined();
          expect((await controller.lease.readHints()).jobs).toEqual({ [otherRoot!]: { 'child.worker': 'other-token' } });
          expect(players.filter((prompt) => prompt.startsWith('flow work:'))).toHaveLength(2);
          const adoptedOther = await controller.handleBossTurn('Resume other');
          expect(adoptedOther.snapshot.frames[0].playbookId).toBe('other');
          otherContinuing = true;
          expect((await controller.handleBossTurn('/other Continue the task.')).snapshot.mode).toBe('chat');
          expect(playerResumes.at(-1)).toBe('other-token');
        }
        return;
      }
      if (kind === 'save-failure') {
        failLeaf = false;
        const completed = await controller.recover('Continue.');
        expect(completed.snapshot.mode).toBe('chat');
        expect(completed.snapshot.lastSettlementStatus).toBe('ok');
        expect(closings.at(-1)).toContain('Settlement status: ok');
        expect(JSON.stringify(completed.snapshot.journal.filter(({ kind }: any) => kind === 'outcome').at(-1).payload)).toContain('/flow completed');
        return;
      }
      await expect(
        kind === 'adopted-assessment'
          ? controller.submitRuntimeAction('retry:adjudication')
          : controller.recover('Prepare and continue.'),
      ).rejects.toThrow();
      const saved = await controller.read();
      if (kind === 'child-cancel') {
        expect(saved.state).toBe('settled');
        expect(saved.snapshot.frames.map((f: any) => f.playbookId)).toEqual(['flow', 'leaf']);
        expect(saved.snapshot.frames[0].runtime.suspendedCall.playbookId).toBe('leaf');
        expect(controller.listRuntimeActions().some((a: any) => a.id.startsWith('retry:'))).toBe(true);
        failLeaf = false;
        expect((await controller.recover('Continue the child.')).snapshot.mode).toBe('chat');
        expect(players.filter((prompt) => prompt.startsWith('flow work:'))).toHaveLength(2);
        return;
      }
      expect(saved.state).toBe('uncertain');
      expect(saved.uncertain.progress).toBeDefined();
      if (kind !== 'adopted-assessment' && kind !== 'vanished') {
        expect(
          saved.uncertain.progress.snapshot.frames.map(
            (frame: any) => frame.playbookId,
          ),
        ).toEqual(['flow', 'leaf']);
      }
      const id = controller.sessionId;
      await controller.dispose();
      crash = false;
      refusePoint = false;
      failLeaf = false;
      // Reporting an interruption never dispatches a previously available action.
      vanish = kind === 'vanished';
      controller = await openSessionHost({
        ...options,
        mode: 'retry',
        sessionId: id,
      });
      const last = await controller.recover();
      expect(last.state).toBe('settled');
      expect(last.snapshot.lastSettlementStatus).toBe('ok');
      if (!vanish && kind !== 'adopted-assessment') {
        expect(last.snapshot.mode).toBe('engaged.parked');
        const completed = await controller.recover('Continue child.');
        expect(completed.snapshot.mode).toBe('chat');
      }
      if (judged) {
        expect(
          players.filter((prompt) => prompt.startsWith('flow work:')),
        ).toHaveLength(1);
      }
    } finally {
      await controller?.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  },
  30_000,
);

it.each([
  ['a step of the delivering run', '/pr confirm merge', ['Confirm the PR merge.']],
  ['an unrelated new run', '/other inspect another request', ['other work:']],
])('states no delivery after losing the position of %s, and offers the run with its milestone again (recovery-27, recovery-32)', async (_name, input, [lostCall]) => {
  const dir = await mkdtemp(join(tmpdir(), 'captain-delivery-loss-'));
  const prompts: string[] = [];
  let armed = false;
  let lost = false;
  let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string) {
      prompts.push(prompt);
      const result = prompt.includes('Select exactly one action from the closed set') ? '{"action":"resume","playbookId":"flow"}'
        : prompt.includes('An action just settled') ? 'The turn ended.'
        : prompt.includes('This is hidden control work.') ? JSON.stringify({ guard: 'done', ...(prompt.includes('PR opened.') ? { url: PR_URL } : {}) })
        : prompt.includes('pr work:') ? `Opened ${PR_URL}.` : 'Work complete.';
      yield createEvent('done', this.agent, { status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1 }, 'test-session');
    }
  }
  try {
    const entries = [entry('flow', true, false, false, 'relay'), entry('pr', false, false, false, 'pr'), entry('other')];
    const configPath = join(dir, 'config.yaml');
    await writeFile(configPath, [
      'captain: { adapter: claude, model: fixture-model }',
      'players:',
      ...entries.map(({ id }) => `  ${id}.worker: { adapter: claude, model: fixture-model }`),
      'playbooks:',
      ...entries.map(({ id }) => `  ${id}: { from: "mod://${id}", roles: { worker: ${id}.worker } }`),
      '',
    ].join('\n'));
    const loadModule = async (specifier: string) => {
      const registered = entries.find(({ id }) => specifier === `mod://${id}`)!;
      return { default: {
        ...registered,
        createRuntime(...args: Parameters<typeof registered.createRuntime>) {
          const runtime = registered.createRuntime(...args);
          return { ...runtime, init: (session: Parameters<typeof runtime.init>[0]) => runtime.init({
            ...session,
            ports: { ...session.ports, recordStep: (step, position) => session.ports.recordStep!(step, armed ? undefined : position) },
          }) };
        },
      } };
    };
    const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
    const wrappedStore = { ...store, async acquire(id: string) {
      const lease = await store.acquire(id);
      return {
        ...lease,
        async recordProgress(change: Parameters<typeof lease.recordProgress>[0]) {
          if (lost) throw new Error('Process lost');
          await lease.recordProgress(change);
          if (armed && change.step?.kind === 'player') {
            expect(change.snapshot).toBeNull();
            lost = true;
            throw new Error('Process lost');
          }
        },
        async settle(point: Parameters<typeof lease.settle>[0]) {
          if (lost) throw new Error('Process lost before settlement');
          return lease.settle(point);
        },
      };
    } };
    const options = {
      store: wrappedStore, config: executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule })), loadModule, cwd: dir,
      adapterImports: { claude: async () => Adapter } as never,
    };
    controller = await openSessionHost({ ...options, mode: 'new' });
    const opened = await controller.handleBossTurn('/flow deliver the change');
    const delivery = opened.snapshot.frames.at(-1).runtime.delivery;
    expect(delivery.milestones).toEqual([{ key: 'pr/pr', meaning: PR_OPENED, complete: false, identifiers: [{ name: 'url', value: PR_URL }] }]);

    armed = true;
    await expect(controller.handleBossTurn(input)).rejects.toThrow();
    const interrupted = (await controller.read())!;
    expect(interrupted.state).toBe('uncertain');
    expect(interrupted.uncertain!.progress!.snapshot).toBeNull();
    expect(Object.keys(interrupted.uncertain!.progress!).sort()).toEqual(['positionStepId', 'snapshot', 'steps']);
    const sessionId = controller.sessionId;
    await controller.dispose();
    armed = lost = false;
    prompts.length = 0;
    controller = await openSessionHost({ ...options, sessionId, mode: 'recover' });
    const recovered = await controller.recover();
    expect(recovered.state).toBe('settled');
    expect(recovered.snapshot.mode).toBe('chat');
    expect(prompts).toEqual([]);
    const reply = recovered.snapshot.journal.filter(({ kind }: any) => kind === 'reply').at(-1).payload as string;
    expect(reply).toContain('The exact stopping point was not saved. Files are left as they are; no work was repeated.');
    expect(reply).not.toMatch(/^(Delivered|Progress|Commits) \//m);
    expect(controller.listShellActions().map(({ id }) => id)).not.toContain('close-delivered');
    expect(controller.listRuntimeActions()).toEqual([]);
    // The run stands where it last settled, its milestone with it.
    expect(recovered.retainedGenerations.flow.frames.at(-1).runtime.delivery).toEqual(delivery);
    const resumed = await controller.handleBossTurn('Resume flow');
    expect(resumed.snapshot.frames.map(({ playbookId }: any) => playbookId)).toEqual(['flow', 'pr']);
    expect(resumed.snapshot.frames.at(-1).runtime.delivery.milestones).toEqual(delivery.milestones);
    expect(prompts.some((prompt) => prompt.includes(lostCall!))).toBe(false);
  } finally {
    await controller?.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);

// recovery-7, -8, -14, -18, -27; call-continuation-12, -13, -15, -16;
// troubleshooting-15: the shell continues a stopped player call through
// automatic recovery, within the call's allowance, carrying a preparation's
// `followUp`, and journals each exchange.
describe('a stopped player call continued by recovery', () => {
  const FOLLOW_UP = 'The missing tool is installed now; run the step and report its result.';
  type Kind = 'follow-up' | 'blocked-follow-up' | 'spent' | 'empty' | 'none-can-fit' | 'lost-exchange' | 'prerequisite' | 'aborted';
  // troubleshooting-21: a fact only the run's record holds — the player's
  // own words — and the preparation's follow-up that quotes it.
  const MISSING = 'the zlint-4.2.1 binary is missing from PATH';
  const PREPARED_FOLLOW_UP = `The run's record shows your report that ${MISSING}; it is installed now, so run the step and report its result.`;
  async function scenario(kind: Kind) {
    const dir = await mkdtemp(join(tmpdir(), 'captain-open-call-'));
    const order: string[] = [];
    const players: string[] = [];
    const playerResumes: Array<string | undefined> = [];
    const preparations: string[] = [];
    const closings: string[] = [];
    const applies: any[] = [];
    const steps: any[] = [];
    let crashed = false;
    let decision = '{"action":"recover"}';
    let judges = 0;
    let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: AgentOptions) {
        let result: string;
        if (prompt.includes('Check whether existing instructions already answer')) {
          order.push('question-check');
          result = '{"instructionIndex":null}';
        } else if (prompt.includes('You are Captain preparing an interrupted playbook')) {
          order.push('prepare');
          preparations.push(prompt);
          result = JSON.stringify({
            status: kind === 'blocked-follow-up' ? 'blocked' : 'ready',
            summary: 'Installed and checked the missing tool.',
            ...(kind === 'follow-up' || kind === 'blocked-follow-up' ? { followUp: FOLLOW_UP } : {}),
            ...(kind === 'prerequisite' ? { followUp: PREPARED_FOLLOW_UP } : {}),
          });
        } else if (prompt.includes('Select exactly one action from the closed set')) {
          order.push('decision');
          result = decision;
        } else if (prompt.includes('An action just settled')) {
          order.push('closing');
          closings.push(prompt);
          result = 'The work has stopped.';
        } else if (prompt.includes('Classify the following Boss message')) {
          result = '{"type":"START"}';
        } else if (prompt.includes('This is hidden control work.')) {
          order.push('judge');
          judges += 1;
          result = (kind === 'follow-up' || kind === 'blocked-follow-up') && judges === 1
            ? JSON.stringify({ reading: 'not-yet', account: 'The step cannot go on until its missing prerequisite is installed.' })
            : kind === 'prerequisite'
            ? JSON.stringify(judges === 2
              // call-continuation-9: no message would move the step; the
              // reading says what would.
              ? { reading: 'not-yet', account: 'The step cannot go on until its missing prerequisite is installed; no message to the player would move it.' }
              : { reading: 'not-yet', account: 'The work is not finished.', followUp: 'Say what stops you and finish the step.' })
            : kind === 'spent' || kind === 'lost-exchange'
            ? JSON.stringify({ reading: 'not-yet', account: 'The work is not finished.', followUp: 'Finish the work and report it.' })
            : kind === 'none-can-fit'
              ? JSON.stringify({ reading: 'none-can-fit', account: 'Only Boss can choose, and no outcome asks him.' })
              : '{"guard":"done"}';
        } else {
          order.push('player');
          players.push(prompt);
          playerResumes.push(options?.resume);
          result = kind === 'prerequisite'
            // The fact stands in the first exchange alone: the saved result
            // the preparation is also given is the latest reply.
            ? [`Starting the step: I found that ${MISSING}.`, 'I cannot go on without that prerequisite.', 'Still checking.'][players.length - 1] ?? 'Still checking.'
            : players.length === 1 && (kind === 'follow-up' || kind === 'blocked-follow-up') ? 'I cannot go on without that prerequisite.'
            : kind === 'follow-up' ? 'Work complete.' : kind === 'empty' ? '' : 'Still working on it.';
        }
        // The provider reports the first exchange interrupted while Boss's
        // own signal stands: the runtime's cause is `aborted`.
        const status = kind === 'aborted' && players.length === 1 && order.at(-1) === 'player'
          ? 'interrupted' as const : 'success' as const;
        yield createEvent('done', this.agent, {
          status, result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1,
        }, 'test-session');
      }
    }
    const configPath = join(dir, 'config.yaml');
    await writeFile(configPath, 'captain: { adapter: claude, model: fixture-model }\nplayers:\n  root.worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: root.worker } }\n');
    const flow = entry('flow', false, false, true);
    const loadModule = async () => ({
      default: {
        ...flow,
        createRuntime: (...args: Parameters<typeof flow.createRuntime>) => {
          const runtime = flow.createRuntime(...args);
          return {
            ...runtime,
            async apply(input: Parameters<NonNullable<typeof runtime.apply>>[0]) {
              const { signal: _signal, key: _key, ...visible } = input;
              applies.push(visible);
              order.push(`apply:${input.automatic === true ? 'automatic' : 'selected'}`);
              const receipt = await runtime.apply!(input);
              applies.at(-1).disposition = receipt.disposition;
              return receipt;
            },
          };
        },
      },
    });
    const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
    const wrappedStore = {
      ...store,
      async acquire(id: string) {
        const lease = await store.acquire(id);
        return {
          ...lease,
          async recordProgress(change: any) {
            if (crashed) throw new Error('process lost');
            await lease.recordProgress(change);
            if (change.step) steps.push(structuredClone(change.step));
            if (kind === 'lost-exchange' && change.step?.result?.exchange === 'not-yet') {
              // The process is lost after the exchange's result is saved and
              // before the call's next exchange or the turn's settlement.
              crashed = true;
              controller!.host.abortActiveTurn('process lost');
            }
          },
          async settle(point: any) {
            if (crashed) throw new Error('process lost before settlement');
            return lease.settle(point);
          },
        };
      },
    };
    const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
    const options = {
      store: wrappedStore, config, loadModule, cwd: dir,
      adapterImports: { claude: async () => Adapter } as never,
    };
    controller = await openSessionHost({ ...options, mode: 'new' });
    return {
      dir, order, players, playerResumes, preparations, closings, applies, steps, options,
      decide(next: string) { decision = next; },
      get controller() { return controller!; },
      set controller(next) { controller = next; },
      revive() { crashed = false; },
      async dispose() { await controller?.dispose(); await rm(dir, { recursive: true, force: true }); },
    };
  }
  const exchangeSteps = (steps: any[]) => steps.filter((step) => step.kind === 'player' && step.result === undefined && step.reply === undefined);

  it('carries the preparation\'s followUp into the automatic continuation of the call', async () => {
    const h = await scenario('follow-up');
    try {
      const first = await h.controller.handleBossTurn('/flow original flow request');
      expect(first.snapshot.mode).toBe('chat');
      expect(h.preparations).toHaveLength(1);
      // recovery-7: the member and the instruction it is written under.
      expect(h.preparations[0]).toContain('"followUp"');
      for (const line of PLAYER_FOLLOW_UP_INSTRUCTION) expect(h.preparations[0]).toContain(`> ${line}`);
      // recovery-8 / recovery-14: the advertised retry, the follow-up, and the mark.
      expect(h.applies).toEqual([{ actionId: 'retry:START', followUp: FOLLOW_UP, automatic: true, disposition: 'executed' }]);
      // call-continuation-15: the next exchange carries the follow-up.
      expect(h.players).toHaveLength(2);
      expect(h.players[1]).toContain(captainFollowUpBlock(FOLLOW_UP));
      // recovery-18 / call-continuation-16: one start per exchange, one call.
      const starts = exchangeSteps(h.steps);
      expect(starts.map(({ exchange }) => [exchange.ordinal, exchange.allowance])).toEqual([[1, false], [2, true]]);
      expect(new Set(starts.map(({ exchange }) => exchange.operationId)).size).toBe(1);
      expect(h.steps.find((step) => step.id === starts[0].id && step.result !== undefined)?.result).toMatchObject({ exchange: 'not-yet' });
      expect(h.steps.find((step) => step.id === starts[1].id && step.result !== undefined)?.result).toEqual({ guard: 'done' });
      expect(h.order).toEqual(['player', 'judge', 'prepare', 'apply:automatic', 'player', 'judge', 'closing']);
    } finally { await h.dispose(); }
  }, 30_000);

  // troubleshooting-21: a run stopped on a player's missing prerequisite —
  // the call's own follow-up, one preparation reading the run's record, one
  // prepared continuation of the same call carrying what it found, then the
  // report, in that order and within the call's allowance.
  it('continues a call stopped on a missing prerequisite once, from what the preparation found in the record, then reports', async () => {
    const h = await scenario('prerequisite');
    try {
      const first = await h.controller.handleBossTurn('/flow original flow request');
      expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      // troubleshooting-15: (1) the call's own follow-up within its
      // allowance; (2) one automatic preparation and continuation; (3) the
      // report and the closing reply. No third automatic exchange.
      expect(h.order).toEqual([
        'player', 'judge', 'player', 'judge',
        'prepare', 'apply:automatic', 'player', 'judge',
        'closing',
      ]);
      expect(h.players).toHaveLength(3);
      expect(h.players[1]).toContain(captainFollowUpBlock('Say what stops you and finish the step.'));
      // troubleshooting-14: one preparation, given the outline, the record
      // and the earlier diagnoses under the authored line.
      expect(h.preparations).toHaveLength(1);
      const preparation = h.preparations[0]!;
      expect(preparation).toContain(`${_internal.PREPARATION_RECORD_LINE}\nReturn exactly one JSON object`);
      expect([...preparation.matchAll(/^\[([A-Z][a-z]+(?: [a-z]+)*)\]$/gm)].map(([, label]) => label))
        .toEqual(['Run outline', 'Run record', 'Earlier diagnoses']);
      expect(preparation).toContain('[Run outline]\n');
      expect(preparation).toContain('Do the work');
      // The fact the follow-up quotes stands in the record block it was given.
      const record = preparation.split('\n[Run record]\n')[1]!.split('\n\n[Earlier diagnoses]\n')[0]!;
      expect(record).toContain(MISSING);
      expect(preparation.split('\n\n[Run outline]\n')[0]).not.toContain(MISSING);
      // The continuation is the same call's next exchange, paid from its
      // allowance and carrying the preparation's followUp.
      expect(h.applies).toEqual([{ actionId: 'retry:START', followUp: PREPARED_FOLLOW_UP, automatic: true, disposition: 'failed' }]);
      expect(h.players[2]).toContain(captainFollowUpBlock(PREPARED_FOLLOW_UP));
      const starts = exchangeSteps(h.steps);
      expect(starts.map(({ exchange }) => [exchange.ordinal, exchange.allowance])).toEqual([[1, false], [2, true], [3, true]]);
      expect(new Set(starts.map(({ exchange }) => exchange.operationId)).size).toBe(1);
      expect(h.steps.filter((step) => step.kind === 'preparation' && step.result !== undefined)).toHaveLength(1);
      // The report ends the turn: the closing reply is the turn's last call.
      expect(h.closings).toHaveLength(1);
    } finally { await h.dispose(); }
  }, 30_000);

  it('refuses a followUp on a blocked preparation without continuing', async () => {
    const h = await scenario('blocked-follow-up');
    try {
      const first = await h.controller.handleBossTurn('/flow original flow request');
      expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      expect(h.preparations).toHaveLength(1);
      expect(h.applies).toEqual([]);
      expect(h.players).toHaveLength(1);
      expect(JSON.stringify(first.snapshot.journal)).toContain('Captain preparation returned an invalid result');
    } finally { await h.dispose(); }
  }, 30_000);

  it('prepares nothing for a call whose allowance the turn spent, and Boss\'s recover or a host\'s retry continues it', async () => {
    const h = await scenario('spent');
    try {
      const first = await h.controller.handleBossTurn('/flow original flow request');
      expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      // troubleshooting-15 / call-continuation-13: the call's own two
      // follow-ups spend its allowance on record, so automatic recovery
      // neither prepares nor continues it; the report ends the turn.
      expect(h.order).toEqual(['player', 'judge', 'player', 'judge', 'player', 'judge', 'closing']);
      expect(h.preparations).toHaveLength(0);
      expect(h.applies).toEqual([]);
      expect(h.closings.at(-1)).not.toContain("allowance in this turn is spent");
      const retry = h.controller.listRuntimeActions().find(({ id }) => id.startsWith('retry:'))!;
      expect(retry).toBeDefined();
      const starts = exchangeSteps(h.steps);
      expect(starts.map(({ exchange }) => [exchange.ordinal, exchange.allowance])).toEqual([[1, false], [2, true], [3, true]]);
      expect(h.steps.filter(({ result }) => result?.exchange === 'not-yet')).toHaveLength(3);

      // recovery-8 / call-continuation-12: Boss's explicit recover is his own
      // turn: prepared and applied without the mark, it continues the same
      // call with a fresh allowance.
      h.order.length = 0;
      const recovered = await h.controller.recover('Prepare and continue the work.');
      expect(recovered.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      expect(h.order).toEqual([
        'decision', 'prepare', 'apply:selected',
        'player', 'judge', 'player', 'judge', 'player', 'judge', 'closing',
      ]);
      expect(h.applies).toEqual([{ actionId: retry.id, disposition: 'failed' }]);
      expect(exchangeSteps(h.steps).slice(3).map(({ exchange }) => [exchange.ordinal, exchange.allowance]))
        .toEqual([[4, false], [5, true], [6, true]]);

      // Reopening the same session preserves this already-started call's
      // latest acknowledged provider hint before the host selects Retry.
      h.order.length = 0;
      expect(h.playerResumes).toEqual([undefined, ...Array(5).fill('fixture-token')]);
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.controller = await openSessionHost({ ...h.options, mode: 'resume', sessionId: id });
      expect(h.order).toEqual([]);
      // A host's selection opens a turn and its allowance; its stop with
      // the allowance spent prepares nothing either.
      const retried = await h.controller.submitRuntimeAction(retry.id);
      expect(retried.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      expect(h.order).toEqual(['apply:selected', 'player', 'judge', 'player', 'judge', 'player', 'judge', 'closing']);
      expect(h.applies.slice(1)).toEqual([{ actionId: retry.id, disposition: 'failed' }]);
      expect(h.preparations).toHaveLength(1);
      expect(h.players).toHaveLength(9);
      expect(h.playerResumes.slice(6)).toEqual(Array(3).fill('fixture-token'));
      // The continued call keeps its identity and its places.
      expect(exchangeSteps(h.steps).slice(6).map(({ exchange }) => [exchange.ordinal, exchange.allowance]))
        .toEqual([[7, false], [8, true], [9, true]]);
      expect(new Set(exchangeSteps(h.steps).map(({ exchange }) => exchange.operationId)).size).toBe(1);
    } finally { await h.dispose(); }
  }, 30_000);

  it('recovers automatically once a call that stopped with allowance left, and not again once it is spent', async () => {
    const h = await scenario('empty');
    try {
      const first = await h.controller.handleBossTurn('/flow original flow request');
      expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      expect(h.order).toEqual(['player', 'player', 'prepare', 'apply:automatic', 'player', 'closing']);
      expect(h.applies).toEqual([{ actionId: 'retry:START', automatic: true, disposition: 'failed' }]);
      expect(exchangeSteps(h.steps).map(({ exchange }) => [exchange.ordinal, exchange.allowance]))
        .toEqual([[1, false], [2, true], [3, true]]);
    } finally { await h.dispose(); }
  }, 30_000);

  it('never continues automatically a call that no declared outcome can fit', async () => {
    const h = await scenario('none-can-fit');
    try {
      const first = await h.controller.handleBossTurn('/flow original flow request');
      expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      expect(h.preparations).toHaveLength(0);
      expect(h.applies).toEqual([]);
      expect(h.order).toEqual(['player', 'judge', 'closing']);
      expect(h.controller.listRuntimeActions().some(({ id }) => id.startsWith('retry:'))).toBe(true);
    } finally { await h.dispose(); }
  }, 30_000);

  // call-continuation-13 / recovery-14: an exchange its provider reports
  // aborted, Boss's signal standing, parks the call with cause `aborted`;
  // automatic recovery neither prepares nor continues it, and Boss sees the
  // failure and its controls.
  it('never continues automatically a call whose exchange its provider reported aborted', async () => {
    const h = await scenario('aborted');
    try {
      const first = await h.controller.handleBossTurn('/flow original flow request');
      const leaf = first.snapshot.frames.at(-1).runtime;
      expect(leaf.state.stateId).toBe('failed');
      expect(leaf.machine.context.lastError.cause.code).toBe('aborted');
      expect(h.preparations).toHaveLength(0);
      expect(h.applies).toEqual([]);
      expect(h.players).toHaveLength(1);
      expect(h.order).toEqual(['player', 'closing']);
      const reply = first.snapshot.journal.filter(({ kind }: any) => kind === 'reply').at(-1)?.payload as string;
      expect(reply.endsWith('\n\n✕ aborted: the turn was aborted before the work settled.\n▸ Retry: Do the work\n▸ Stop /flow\n▸ Investigate /flow')).toBe(true);
      expect(h.controller.listRuntimeActions().some(({ id }) => id.startsWith('retry:'))).toBe(true);
    } finally { await h.dispose(); }
  }, 30_000);

  it('restores and reports an exchange lost with the process without repeating it', async () => {
    const h = await scenario('lost-exchange');
    try {
      await expect(h.controller.handleBossTurn('/flow original flow request')).rejects.toThrow();
      const saved = await h.controller.read();
      expect(saved.state).toBe('uncertain');
      const journal = saved.uncertain.progress.steps;
      expect(journal).toEqual([expect.objectContaining({
        kind: 'player',
        exchange: { operationId: expect.any(String), ordinal: 1, allowance: false },
        result: { exchange: 'not-yet', account: 'The work is not finished.' },
      })]);
      expect(saved.uncertain.progress.positionStepId).toBe(journal[0].id);
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.order.length = 0;
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      // recovery-27: restored and reported, never repeated or followed up;
      // the exchange's own result is never the step's actor result.
      expect(h.order.filter((call) => call !== 'closing')).toEqual([]);
      expect(h.players).toHaveLength(1);
      const leaf = restored.snapshot.frames.at(-1);
      expect(leaf.runtime.recoveryCheckpoint.result).toBeUndefined();
      expect(JSON.stringify(restored.snapshot.journal)).toContain('/flow player call: exchange 1 ended without an outcome (not-yet).');
    } finally { await h.dispose(); }
  }, 30_000);
});

// recovery-18, -27: an answer that reached no player. Captain's answer from the
// run's own request is a step of its own, and the exchange that delivers any
// answer is saved as started, with its position, before its player is called.
describe('an answer that did not reach its player', () => {
  const ASKED = 'Should the draft keep its name?';
  const ANSWER = 'Rename it to final.txt.';
  const TASK = 'original flow request';
  const deferredFlow = createXStatePlaybookRuntime(
    createMachine(
      {
        initial: 'ready',
        context: { task: '', pendingBossQuestion: undefined, bossReply: undefined, lastError: undefined } as any,
        states: {
          ready: {
            meta: meta('ready'),
            tags: ['playbook.parked'],
            on: { START: { target: 'work', actions: assign({ task: ({ event }: any) => event.text }) } },
          },
          work: {
            meta: { playbook: { stateId: 'work', description: 'Do the work', role: 'worker' } },
            tags: ['playbook.busy'],
            invoke: {
              src: 'player',
              input: ({ context }: any) => ({
                stateId: 'work',
                sourceItem: 'FLOW-1',
                role: 'worker',
                prompt: `flow work: ${context.task}`,
                ...(context.pendingBossQuestion !== undefined && context.bossReply !== undefined
                  ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply }
                  : {}),
                result: {
                  finished: "The step's work is finished.",
                  needsBossReply: 'The player asked Boss a question. Output shall include `question: <verbatim question>`.',
                },
              }),
              onDone: [
                {
                  guard: ({ event }: any) => event.output.guard === 'needsBossReply',
                  target: 'awaitBossReply',
                  actions: [
                    { type: 'playbook.acceptedOutcome', params: { source: 'work', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
                    assign({
                      pendingBossQuestion: ({ event }: any) => ({
                        questionId: 'work', resumeStateId: 'work', sourceItem: 'FLOW-1',
                        asker: { kind: 'role' as const, roleId: 'worker' },
                        question: event.output.question,
                      }),
                    }),
                  ],
                },
                {
                  target: 'done',
                  actions: [
                    { type: 'playbook.acceptedOutcome', params: { source: 'work', target: 'done', acceptedOutcome: 'finished' } },
                    assign({ pendingBossQuestion: () => undefined, bossReply: () => undefined }),
                  ],
                },
              ],
              onError: {
                target: 'failed',
                actions: assign({
                  lastError: ({ event }: any) => ({ name: event.error?.name ?? 'Error', message: String(event.error?.message ?? event.error) }),
                }) as any,
              },
            },
          },
          awaitBossReply: {
            meta: meta('awaitBossReply'),
            tags: ['playbook.parked'],
            on: { BOSS_REPLY: { target: 'work', actions: assign({ bossReply: ({ event }: any) => event.answer }) } },
          },
          failed: { meta: meta('failed'), tags: ['playbook.parked'], on: { START: 'work' } },
          done: { meta: meta('done'), type: 'final' },
        },
      } as any,
      { actions: { 'playbook.acceptedOutcome': () => {} } },
    ),
    {
      label: 'flow',
      compat: { artifactSchema: 4, runtimeAbi: 1 },
      snapshotOptions: () => ({}),
      unfinishedFinalStateIds: new Set<string>(),
      entryEvent: { type: 'START', textField: 'text' },
      roleStates: { work: { role: 'worker', label: 'Do the work' } },
      outcomeAuthority: {
        governedPlayerStates: {
          work: {
            finished: { fields: {} },
            needsBossReply: { fields: { question: 'presentation' } },
          },
        },
      },
    } as any,
  );
  const flowEntry = {
    id: 'flow',
    command: 'flow',
    intent: 'flow task',
    artifactSchema: 4,
    runtimeProfile: { kind: 'shared-factory', compat: deferredFlow.compat },
    requiredRoleIds: ['worker'],
    concurrentRoleSets: [],
    validateOptions: (options: unknown) => options ?? {},
    createRuntime: (options: unknown) => deferredFlow(options),
  };
  // `answer`: the process is lost once the answer Captain selected was saved
  // and before the exchange that delivers it; `refused-start`: the store
  // refuses the start of that exchange, and the turn settles; `lost-stop`: the
  // same, where the process is lost before the turn settles.
  async function deferredScenario(loss: 'answer' | 'refused-start' | 'lost-stop') {
    const dir = await mkdtemp(join(tmpdir(), 'captain-answer-loss-'));
    const order: string[] = [];
    const players: string[] = [];
    const playerResumes: Array<string | undefined> = [];
    const state = { armed: false, crashed: false, stopped: false, decision: '{"action":"deliver"}', check: '{"instructionIndex":null}', asking: 1 };
    let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: AgentOptions) {
        let result: string;
        if (prompt.includes('Check whether existing instructions already answer')) {
          order.push('question-check');
          result = state.check;
        } else if (prompt.includes('Classify the following Boss message')) {
          order.push('classify');
          result = '{"type":"BOSS_REPLY","questionId":"work"}';
        } else if (prompt.includes('Select exactly one action from the closed set')) {
          order.push('decision');
          result = state.decision;
        } else if (prompt.includes('An action just settled')) {
          order.push('closing');
          result = 'The work has stopped.';
        } else if (prompt.includes('This is hidden control work.')) {
          order.push('judge');
          result = JSON.stringify({ guard: players.length <= state.asking ? 'needsBossReply' : 'finished' });
        } else {
          order.push('player');
          players.push(prompt);
          playerResumes.push(options?.resume);
          result = players.length <= state.asking ? ASKED : 'Renamed the file.';
        }
        yield createEvent('done', this.agent, {
          status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1,
        }, 'test-session');
      }
    }
    const configPath = join(dir, 'config.yaml');
    await writeFile(configPath, 'captain: { adapter: claude, model: fixture-model }\nplayers:\n  root.worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: root.worker } }\n');
    const loadModule = async () => ({ default: flowEntry });
    const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
    const wrappedStore = {
      ...store,
      async acquire(id: string) {
        const lease = await store.acquire(id);
        return {
          ...lease,
          async recordProgress(change: any) {
            if (state.crashed) throw new Error('process lost');
            if (state.armed && loss !== 'answer' && players.length === 1 && change.step?.exchange?.ordinal === 2) {
              state.armed = false;
              state.stopped = loss === 'lost-stop';
              throw new Error('progress store failed');
            }
            await lease.recordProgress(change);
            if (state.armed && loss === 'answer' && change.step?.kind === 'answer') {
              state.crashed = true;
              state.armed = false;
              controller!.host.abortActiveTurn('process lost');
              throw new Error('process lost');
            }
          },
          async settle(point: any) {
            if (state.crashed || state.stopped) throw new Error('process lost before settlement');
            return lease.settle(point);
          },
        };
      },
    };
    const options = {
      store: wrappedStore, config: executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule })), loadModule, cwd: dir,
      adapterImports: { claude: async () => Adapter } as never,
    };
    controller = await openSessionHost({ ...options, mode: 'new' });
    return {
      order, players, playerResumes, state,
      get controller() { return controller!; },
      // The process is replaced: a new host restores and reports.
      async recover() {
        const sessionId = controller!.sessionId;
        await controller!.dispose();
        Object.assign(state, { crashed: false, stopped: false, check: '{"instructionIndex":null}' });
        order.length = 0;
        controller = await openSessionHost({ ...options, mode: 'retry', sessionId });
        return controller.recover();
      },
      async dispose() { await controller?.dispose(); await rm(dir, { recursive: true, force: true }); },
    };
  }

  const replyOf = (turn: any) =>
    turn.snapshot.journal.filter(({ kind }: any) => kind === 'reply').at(-1)?.payload as string;
  const selected = `Captain selected the original task as the answer for /flow. Questions: ${JSON.stringify(ASKED)}. Answer: ${JSON.stringify(TASK)}.`;

  it.each(['first question', 'repeated question', 'adopted run'])('says so and waits on the question again, which Boss answers (%s)', async (where) => {
    const h = await deferredScenario('answer');
    try {
      let input = `/flow ${TASK}`;
      if (where !== 'first question') {
        // The player asks in its first two exchanges; Boss answers the first.
        h.state.asking = 2;
        const asked = await h.controller.handleBossTurn(input);
        expect(asked.snapshot.pendingBossQuestions.map(({ question }: any) => question)).toEqual([ASKED]);
        if (where === 'adopted run') {
          h.state.decision = '{"action":"dismiss"}';
          await h.controller.handleBossTurn('Stop flow');
          h.state.decision = '{"action":"resume","playbookId":"flow"}';
          const adopted = await h.controller.handleBossTurn('Resume flow');
          expect(adopted.snapshot.frames[0].sessionId).not.toBe(asked.snapshot.frames[0].sessionId);
          h.state.decision = '{"action":"deliver"}';
        }
        input = ANSWER;
      }
      const asked = h.state.asking;
      Object.assign(h.state, { check: '{"instructionIndex":0}', armed: true });
      await expect(h.controller.handleBossTurn(input)).rejects.toThrow();
      expect(h.players).toHaveLength(asked);
      const lost = await h.controller.read();
      expect(lost.state).toBe('uncertain');
      expect(isUncertainTurnDiscardable(lost)).toBe(false);
      expect(lost.uncertain.progress.steps.map(({ kind }: any) => kind)).toEqual(['player', 'answer']);
      const restored = await h.recover();
      expect(restored.state).toBe('settled');
      expect(h.order).toEqual([]);
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
      expect(restored.snapshot.pendingBossQuestions.map(({ question }: any) => question)).toEqual([ASKED]);
      expect(h.controller.listRuntimeActions()).toEqual([]);
      expect(replyOf(restored).split('\n\n')).toContain(`${selected} The answer did not reach the player; the question is pending again.`);
      expect(replyOf(restored)).toContain(`> ${ASKED}`);
      const done = await h.controller.handleBossTurn(ANSWER);
      expect(done.snapshot.mode).toBe('chat');
      expect(h.order).toEqual(['decision', 'classify', 'player', 'judge', 'closing']);
      expect(h.players).toHaveLength(asked + 1);
      expect(h.players.at(-1)).toContain(`Boss ⟶\n${ANSWER}`);
    } finally { await h.dispose(); }
  }, 30_000);

  it('says so and that the run no longer holds the question, where the run stopped after taking it', async () => {
    const h = await deferredScenario('lost-stop');
    try {
      Object.assign(h.state, { check: '{"instructionIndex":0}', armed: true });
      await expect(h.controller.handleBossTurn(`/flow ${TASK}`)).rejects.toThrow();
      const restored = await h.recover();
      expect(h.order).toEqual([]);
      expect(h.players).toHaveLength(1);
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(restored.snapshot.pendingBossQuestions).toBeUndefined();
      expect(replyOf(restored).split('\n\n')).toContain(`${selected} The answer did not reach the player, and the restored run no longer holds its question.`);
      // The retry of the step carries the answer the run took.
      expect(h.controller.listRuntimeActions().map(({ id }) => id)).toEqual(['retry:START']);
      const done = await h.controller.submitRuntimeAction('retry:START');
      expect(done.snapshot.mode).toBe('chat');
      expect(h.players).toHaveLength(2);
      expect(h.players[1]).toContain(`Boss ⟶\n${TASK}`);
    } finally { await h.dispose(); }
  }, 30_000);

  it('ends the turn where the start of its exchange cannot be saved, and the retry carries the answer', async () => {
    const h = await deferredScenario('refused-start');
    try {
      await h.controller.handleBossTurn(`/flow ${TASK}`);
      h.state.armed = true;
      await expect(h.controller.handleBossTurn(ANSWER)).rejects.toThrow('progress store failed');
      expect(h.players).toHaveLength(1);
      const stopped = await h.controller.read();
      expect(stopped.state).toBe('settled');
      expect(stopped.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(h.controller.listRuntimeActions().map(({ id }) => id)).toEqual(['retry:START']);
      const done = await h.controller.submitRuntimeAction('retry:START');
      expect(done.snapshot.mode).toBe('chat');
      expect(h.players).toHaveLength(2);
      expect(h.players[1]).toContain(`Boss ⟶\n${ANSWER}`);
    } finally { await h.dispose(); }
  }, 30_000);
});
