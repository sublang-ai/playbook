// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QUESTION, questionRegistry } from '../../../acceptance-fixtures/captain-question-flow.js';
import { createEvent, type AgentOptions } from '@sublang/cligent';
import { assign, createMachine } from 'xstate';
import { describe, expect, it } from 'vitest';
import {
  captainFollowUpBlock,
  createXStatePlaybookRuntime,
  emptyPlaybookEffectLedger,
  PLAYER_FOLLOW_UP_INSTRUCTION,
} from '../../../src/xstate-runtime.js';
import { runPlaybookCli } from './bin/playbook.js';
import code from '../../code/playbooks/code/code.playbook/code.registry.js';
import review from '../../review/playbooks/review/review.playbook/review.registry.js';
import { createSessionStore, isUncertainTurnDiscardable, type SessionRecovery } from './session-store.js';
import { openSessionHost } from './session-host.js';
import { executionConfigFromPlan, restoreInterruptedProgress } from './bin/run.js';
import { _internal } from './playbook-captain.js';
import { loadLaunchPlan } from './bin/launch-config.js';
import { projectRecovery } from './bin/portable-codec.js';

const meta = (stateId: string) => ({
  playbook: { stateId, description: stateId },
});
const PR_OPENED = 'PR opening reported and accepted';
const PR_URL = 'https://example.invalid/project/pull/27';
function entry(id: string, commit: boolean, child = false, counts = false, keepsError = false, delivery?: 'relay' | 'call' | 'pr', prelude = false) {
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
      compat: { artifactSchema: 3, runtimeAbi: 1 },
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
          ...(prelude ? { prime: { done: { fields: {}, repositoryDisposition: 'unchanged' as const } } } : {}),
          work: {
            done: {
              fields: delivery === 'pr' ? { url: 'semantic' } : {},
              repositoryDisposition: commit
                ? 'one-descendant-commit'
                : 'unchanged',
            },
          },
          ...(delivery === 'pr' ? {
            checkMerge: { merged: { fields: { url: 'semantic' }, repositoryDisposition: 'unchanged' } },
          } : {}),
          ...(counts
            ? {
                finish: {
                  done: { fields: {}, repositoryDisposition: 'unchanged' },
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
    artifactSchema: 3,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: ['worker'],
    concurrentRoleSets: [],
    validateOptions: (options: unknown) => options ?? {},
    createRuntime: (configuredOptions: unknown, hostCapabilities: any) =>
      factory({ configuredOptions, hostCapabilities }),
  };
}

it.each([
  'step',
  'adjudication',
  'adjudication-discard',
  'adjudication-follow-up',
  'restored',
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
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
    let allow = kind === 'answer-failure',
      failLeaf = true,
      judgeFailed = false,
      loseAcknowledgement = false;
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
    const committed = ['adjudication', 'adjudication-discard', 'adjudication-follow-up', 'adopted-assessment'].includes(kind);
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: AgentOptions) {
        let result = '{"guard":"done"}';
        // troubleshooting-14: a preparation's prompt quotes the run's record,
        // other calls' words included, so it is told apart by its start.
        if (prompt.startsWith('You are Captain preparing an interrupted playbook')) {
          preparations.push(prompt);
          if (kind === 'start-prepares-question') allow = true;
          if (allow) await rm(join(dir, 'stray'), { force: true });
          result = JSON.stringify({
            status: allow ? 'ready' : 'blocked',
            summary: allow
              ? 'Prerequisites checked.'
              : 'Wait for the test instruction.',
            ...(allow && kind === 'adjudication-follow-up' ? { followUp: 'Report the commit you made.' } : {}),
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
          if (committed && !judgeFailed) {
            judgeFailed = true;
            throw new Error('assessment network interruption');
          }
        } else {
          // DR-090 §3, call-continuation-18: the player's body follows its role line and the instruction line.
          const body = prompt.replace(/^Role: [^\n]*\n[^\n]*\n\n/, '');
          players.push(body);
          playerResumes.push(options?.resume);
          // call-continuation-3, recovery-12: a restored step continues its
          // call with the restoration statement, not the step's prompt again.
          if (otherActive) {
            result = QUESTION;
          } else if (body.startsWith('flow work:') || body.startsWith('Captain ⟶\nThe repository was returned to the state this call last left it in;')) {
            if (committed) {
              await writeFile(join(dir, 'commit.txt'), 'work');
              git('add', 'commit.txt');
              git('commit', '-qm', 'work');
            } else if (!allow && !['counts', 'auto-child'].includes(kind)) {
              if (kind === 'restored')
                await writeFile(join(dir, 'stray'), 'generated');
              else throw new Error('missing local prerequisite');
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
      git('init', '-q');
      git('config', 'user.name', 'Test');
      git('config', 'user.email', 'test@example.invalid');
      git('config', 'commit.gpgsign', 'false');
      git('commit', '--allow-empty', '-qm', 'baseline');
      const configPath = join(dir, 'config.yaml');
      await writeFile(
        configPath,
        'captain: { adapter: claude, model: fixture-model }\nplayers:\n  root.worker: { adapter: claude, model: fixture-model }\n  child.worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: root.worker } }\n  leaf: { from: "mod://leaf", roles: { worker: child.worker } }\n' + (kind === 'child-later-cancel' ? '  other: { from: "mod://other", roles: { worker: child.worker } }\n' : ''),
      );
      await writeFile(join(dir, '.gitignore'), 'sessions/\n');
      git('add', 'config.yaml', '.gitignore');
      git('commit', '-qm', 'config');
      const flow = entry('flow', committed, true, ['counts', 'auto-child', 'child-only-counts'].includes(kind)),
        leaf = ['answer-failure', 'auto-child', 'child-later-cancel', 'child-only-counts', 'start-prepares-question'].includes(kind) ? { ...questionRegistry, id: 'leaf', command: 'leaf', summaryPolicy: { stateCountLabels: { consult: 'child step' }, copyPasteGuardNames: [], savedCountsLine: () => 'Leaf saved counts' } } : entry('leaf', false);
      const loadModule = async (id: string) => ({
        default: id.endsWith('other')
          ? entry('other', false, false, false, false, undefined, true)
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
              if (allow && !interrupted && ['step', 'adjudication', 'restored'].includes(kind) && !change.step && change.snapshot?.frames?.length === 2) {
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
        async createEffectLedgerWriteAhead(lease: any) {
          let mirror =
            (await lease.read())?.effectLedger ?? emptyPlaybookEffectLedger();
          return {
            snapshot: () => mirror,
            async refresh() {
              mirror =
                (await lease.read())?.effectLedger ??
                emptyPlaybookEffectLedger();
              return mirror;
            },
            async writeAhead(authority: any, commands: any) {
              const prior = mirror;
              mirror = await lease.writeEffectLedger(authority, commands);
              if (
                loseAcknowledgement &&
                mirror.boundaries.some(
                  (boundary: any, i: number) =>
                    boundary.semanticCandidate &&
                    !prior.boundaries[i]?.semanticCandidate,
                )
              ) {
                loseAcknowledgement = false;
                if (kind === 'adjudication-discard') crash = true;
                throw new Error('assessment saved but acknowledgement lost');
              }
              return mirror;
            },
          };
        },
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
        expect(preparations).toHaveLength(1);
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
        const completed = await controller.handleBossTurn('Answer child');
        expect(completed.snapshot.mode).toBe('chat');
        const closing = closings.at(-1)!;
        expect(closing).toContain('1 child step');
        expect(closing).toContain('2 parent finishs');
        expect(closing).toContain('flow saved 3 rounds.');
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
      if (kind === 'adjudication-discard') {
        loseAcknowledgement = true;
        await expect(controller.submitRuntimeAction('retry:adjudication')).rejects.toThrow();
        const uncertain = await controller.read();
        expect(uncertain.state).toBe('uncertain');
        expect(uncertain.uncertain.progress.steps).toEqual([]);
        expect(isUncertainTurnDiscardable(uncertain)).toBe(false);
        await expect(controller.lease.discard({ attemptId: uncertain.uncertain.attemptId })).rejects.toThrow(/cannot be discarded/);
        const sessionId = controller.sessionId;
        await controller.dispose(); controller = undefined;
        await expect(openSessionHost({ ...options, mode: 'resume', sessionId })).rejects.toThrow('select Retry to restore and report');
        let stderr = '';
        const cli = await runPlaybookCli({ argv: ['run', '--session', sessionId, 'continue'], cwd: dir, userConfigPath: configPath, sessionStore: wrappedStore, loadModule, adapterImports: { claude: async () => Adapter }, getAgentRuntimeReadiness: async () => [], env: { ANTHROPIC_API_KEY: 'fixture' }, stderr: { write: (text: string) => { stderr += text; } }, stdout: { write() {} } });
        expect(cli.code, stderr).toBe(1);
        expect(stderr).toContain('--retry-uncertain');
        expect(stderr).not.toContain('--discard-uncertain');
        return;
      }
      if (kind === 'adopted-assessment') {
        await controller.handleBossTurn('Stop flow');
        const adopted = await controller.handleBossTurn('Resume flow');
        expect(adopted.snapshot.frames[0].sessionId).not.toBe(sourceSession);
        expect(
          adopted.snapshot.frames[0].runtime.retainedEffectSourceSessionId,
        ).toBe(sourceSession);
        expect(adopted.snapshot.frames[0].request).toBe(
          'original flow request',
        );
        loseAcknowledgement = true;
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
        expect(
          saved.uncertain.progress.snapshot.frames.at(-1).runtime
            .recoveryCheckpoint.boundaryPrefix,
        ).toBeGreaterThan(0);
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
      if (committed) {
        expect(
          players.filter((prompt) => prompt.startsWith('flow work:')),
        ).toHaveLength(1);
        expect(git('rev-list', '--count', 'HEAD')).toBe('3');
      }
    } finally {
      await controller?.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  },
  30_000,
);

describe('delivery after losing a recoverable position (recovery-27, recovery-32)', () => {
  it.each([
    { scenario: 'same request', input: '/pr confirm merge', projects: true },
    { scenario: 'later unconfirmed merge claim', input: '/pr confirm merge', projects: true },
    { scenario: 'call without a declared relay', input: '/pr confirm merge', projects: true },
    { scenario: 'caller step after PR returns', input: '/pr finish', projects: true },
    { scenario: 'unrelated new root', input: '/other inspect another request', projects: false },
    { scenario: 'unknown legacy owner', input: '/pr confirm merge', projects: false },
    { scenario: 'restarted child scope', input: '/pr restart delivery', projects: false },
  ])('recovers in chat after loss with $scenario', async ({ scenario, input, projects }) => {
    const dir = await mkdtemp(join(tmpdir(), 'captain-delivery-loss-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    const relay = scenario !== 'call without a declared relay';
    const returned = scenario === 'caller step after PR returns';
    const mergeClaim = 'The PR was merged.';
    const prompts: string[] = [];
    const records: any[] = [];
    let armed = false;
    let lost = false;
    let progressWrites = 0;
    let displaced: SessionRecovery['snapshot'] | undefined;
    let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string) {
        prompts.push(prompt);
        let result = 'Work complete.';
        if (prompt.includes('An action just settled')) {
          result = 'The turn stopped.';
        } else if (prompt.includes('This is hidden control work.')) {
          result = prompt.includes('Merge independently confirmed')
            ? JSON.stringify({ reading: 'none-can-fit', account: 'There is no independent merge confirmation.' })
            : JSON.stringify({ guard: 'done', ...(prompt.includes('PR opened.') ? { url: PR_URL } : {}) });
        } else if (prompt.includes('pr work:')) {
          await writeFile(join(dir, 'change.txt'), 'The requested change.\n');
          git('add', 'change.txt');
          git('commit', '-qm', 'PR change');
          result = `Opened ${PR_URL}.`;
        } else if (prompt.includes('Confirm the PR merge.')) {
          result = scenario === 'later unconfirmed merge claim' ? mergeClaim : 'Merge status unavailable.';
        } else if (prompt.includes('Finish parent')) {
          throw new Error('The caller stopped after PR returned.');
        } else if (prompt.includes('other work:')) {
          throw new Error('The unrelated worker stopped.');
        }
        yield createEvent('done', this.agent, {
          status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1,
        }, 'test-session');
      }
    }

    try {
      git('init', '-q', '-b', 'main');
      git('config', 'user.name', 'Test');
      git('config', 'user.email', 'test@example.invalid');
      git('config', 'commit.gpgsign', 'false');
      const entries = [
        entry('flow', false, true, returned, false, relay ? 'relay' : 'call'),
        entry('pr', true, false, false, false, 'pr'),
        entry('other', false),
      ];
      const configPath = join(dir, 'config.yaml');
      await writeFile(configPath, [
        'captain: { adapter: claude, model: fixture-model }',
        'players:',
        ...entries.map(({ id }) => `  ${id}.worker: { adapter: claude, model: fixture-model }`),
        'playbooks:',
        ...entries.map(({ id }) => `  ${id}: { from: "mod://${id}", roles: { worker: ${id}.worker } }`),
        '',
      ].join('\n'));
      await writeFile(join(dir, '.gitignore'), 'sessions/\n');
      git('add', 'config.yaml', '.gitignore');
      git('commit', '-qm', 'config');
      const loadModule = async (specifier: string) => {
        const registered = entries.find(({ id }) => specifier === `mod://${id}`)!;
        return { default: {
          ...registered,
          createRuntime(...args: Parameters<typeof registered.createRuntime>) {
            const runtime = registered.createRuntime(...args);
            return { ...runtime, init: (session: Parameters<typeof runtime.init>[0]) => runtime.init({
              ...session,
              ports: { ...session.ports, recordStep: (step, position) =>
                session.ports.recordStep!(step, armed ? undefined : position) },
            }) };
          },
        } };
      };
      const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
      const wrappedStore = {
        ...store,
        async acquire(id: string) {
          const lease = await store.acquire(id);
          return {
            ...lease,
            async recordProgress(change: Parameters<typeof lease.recordProgress>[0]) {
              progressWrites++;
              if (armed && lost && change.snapshot !== undefined) throw new Error('Process lost before another position could be saved');
              if (armed && change.snapshot === null && change.step?.kind === 'player') {
                // The host is saving a real step start without a supported position.
                displaced = (await lease.read())?.uncertain?.progress?.snapshot ?? undefined;
                lost = true;
                if (scenario === 'unknown legacy owner') {
                  const { priorDelivery, ...legacy } = change;
                  expect(priorDelivery?.ownerSessionId).toBe(change.step.runtimeSessionId);
                  return lease.recordProgress(legacy);
                }
              }
              await lease.recordProgress(change);
            },
            async settle(point: Parameters<typeof lease.settle>[0]) {
              if (armed) throw new Error('Process lost before settlement');
              return lease.settle(point);
            },
          };
        },
      };
      const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
      const options = {
        store: wrappedStore, config, loadModule, cwd: dir,
        adapterImports: { claude: async () => Adapter } as never,
        observers: [{ onRecord: (record: any) => { records.push(record); } }],
      };
      controller = await openSessionHost({ ...options, mode: 'new' });
      const opened = await controller.handleBossTurn('/flow deliver the change');
      const [root, pr] = opened.snapshot.frames;
      const oid = git('rev-parse', 'HEAD');
      const milestone = { key: 'pr/pr', meaning: PR_OPENED, complete: false, identifiers: [{ name: 'url', value: PR_URL }] };
      const commit = opened.effectLedger.boundaries.find(({ boundaryId }: any) => pr.runtime.delivery.boundaryIds.includes(boundaryId));
      expect(opened.snapshot.mode).toBe('engaged.parked');
      expect(root.runtime.suspendedCall).toMatchObject({ playbookId: 'pr', callId: pr.parentCallId, childSessionId: pr.sessionId });
      expect(pr.runtime.delivery.milestones).toEqual([milestone]);
      expect(commit).toMatchObject({ runtimeSessionId: pr.sessionId, physicalReceipt: { commitOid: oid } });

      armed = true;
      await expect(controller.handleBossTurn(input)).rejects.toThrow('Process lost before settlement');
      const interrupted = (await controller.read())!;
      expect(interrupted.state).toBe('uncertain');
      expect(interrupted.snapshot).toEqual(opened.snapshot);
      const progress = interrupted.uncertain!.progress!;
      expect(progress.snapshot).toBeNull();
      expect(displaced?.mode).toBe('engaged.parked');
      const [step] = progress.steps;
      if (scenario === 'unrelated new root') {
        expect(step).toMatchObject({ kind: 'player', playbookId: 'other' });
        expect([root.sessionId, pr.sessionId]).not.toContain(step.runtimeSessionId);
      } else if (returned) {
        expect(step).toMatchObject({ kind: 'player', playbookId: 'flow', runtimeSessionId: root.sessionId, stateId: 'finish' });
        expect(displaced?.frames.map(({ sessionId }: any) => sessionId)).toEqual([root.sessionId]);
        expect(displaced?.frames[0].runtime.delivery).toMatchObject({
          scopeId: root.runtime.delivery.scopeId,
          milestones: [milestone],
          boundaryIds: expect.arrayContaining([commit!.boundaryId]),
        });
      } else {
        expect(step).toMatchObject({ kind: 'player', playbookId: 'pr', runtimeSessionId: pr.sessionId, stateId: 'checkMerge' });
        expect(displaced?.frames.at(-1).sessionId).toBe(pr.sessionId);
      }
      if (scenario === 'later unconfirmed merge claim') {
        expect(interrupted.effectLedger.boundaries.at(-1)).toMatchObject({ finalText: mergeClaim });
        expect(step.result).toMatchObject({ exchange: 'none-can-fit' });
      }
      if (scenario === 'restarted child scope') {
        expect(displaced?.frames.at(-1).runtime.delivery).toBeUndefined();
      }
      if (projects) {
        expect(progress.priorDelivery).toEqual({
          ownerSessionId: returned ? root.sessionId : pr.sessionId,
          path: [
            { scopeId: root.runtime.delivery.scopeId, ...(relay ? { relay: true } : {}) },
            { scopeId: pr.runtime.delivery.scopeId },
          ],
        });
      } else if (scenario === 'unknown legacy owner') {
        expect(progress).not.toHaveProperty('priorDelivery');
      }

      const sessionId = controller.sessionId;
      await controller.dispose();
      armed = false;
      records.length = 0;
      const callsBeforeRecovery = prompts.length;
      const writesBeforeRecovery = progressWrites;
      controller = await openSessionHost({ ...options, sessionId, mode: 'recover' });
      const recovered = await controller.recover();
      expect(recovered.state).toBe('settled');
      expect(recovered.snapshot.mode).toBe('chat');
      expect(recovered.snapshot.frames).toBeUndefined();
      expect(controller.listShellActions().map(({ id }) => id)).not.toContain('close-delivered');
      expect(controller.listRuntimeActions()).toEqual([]);
      expect(prompts).toHaveLength(callsBeforeRecovery);
      expect(progressWrites).toBe(writesBeforeRecovery);
      expect(recovered.effectLedger).toEqual(interrupted.effectLedger);
      expect(git('rev-parse', 'HEAD')).toBe(oid);

      const projection = {
        rootSessionId: root.sessionId, command: '/flow', complete: false,
        milestones: relay ? [milestone] : [], commits: [{ oid, standing: 'made', branch: 'main' }],
      };
      if (scenario === 'same request') {
        const effectOnly = structuredClone({
          ...interrupted,
          uncertain: { ...interrupted.uncertain!, progress: { ...progress, steps: [] } },
        });
        expect(restoreInterruptedProgress(effectOnly, effectOnly.effectLedger).report.delivery).toEqual(projection);

        const unmatched = structuredClone(effectOnly);
        // The root is on the saved path, but only the PR owns this turn's changed effects.
        unmatched.uncertain.progress.priorDelivery = { ...progress.priorDelivery!, ownerSessionId: root.sessionId };
        const withoutOwner = restoreInterruptedProgress(unmatched, unmatched.effectLedger);
        expect(withoutOwner.snapshot.mode).toBe('chat');
        expect(withoutOwner.report).not.toHaveProperty('delivery');
      }
      const expected = projects ? [projection] : [];
      const persisted = (await controller.read())!.snapshot;
      const turn = persisted.journal.filter(({ turnId }: any) => turnId === persisted.sequences.turn);
      const journalProjections = turn.filter(({ kind, payload }: any) => kind === 'outcome' && payload?.delivery !== undefined)
        .map(({ payload }: any) => payload.delivery);
      const telemetry = records.filter(({ type, topic, payload }) => type === 'captain_telemetry' &&
        topic === 'playbook.captain.fsm.state' && payload.delivery !== undefined).map(({ payload }) => payload);
      const replies = turn.filter(({ kind }: any) => kind === 'reply').map(({ payload }: any) => payload as string);
      expect(replies).toHaveLength(1);
      const [reply] = replies;
      const prefix = [
        ...(relay ? [`Progress /flow: ${PR_OPENED} · url=${PR_URL}`] : []),
        `Commits /flow: made ${oid} ⎇ main`,
      ];
      const lines = reply.split('\n');
      expect(lines.filter((line) => /^(Delivered|Progress|Commits) \//.test(line))).toEqual(projects ? prefix : []);
      if (projects) {
        expect(lines.slice(0, prefix.length)).toEqual(prefix);
        expect(lines.slice(prefix.length).join('\n')).toMatch(/pre-turn snapshot/i);
      }
      expect(reply).toMatch(/later delivery (?:is )?unknown/i);
      expect(reply).not.toMatch(/close (?:the run )?as delivered/i);
      expect(journalProjections).toEqual(expected);
      expect(telemetry.map(({ delivery }) => delivery)).toEqual(expected);
      if (projects) expect(telemetry[0]).toMatchObject({ to: 'chat' });
    } finally {
      await controller?.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

// recovery-7, -8, -14, -18, -27; call-continuation-12, -13, -15, -16;
// troubleshooting-15: the shell continues a stopped player call through
// automatic recovery, within the call's allowance, carrying a preparation's
// `followUp`, and journals each exchange.
describe('a stopped player call continued by recovery', () => {
  const FOLLOW_UP = 'The missing tool is installed now; run the step and report its result.';
  type Kind = 'follow-up' | 'blocked-follow-up' | 'spent' | 'empty' | 'none-can-fit' | 'lost-exchange' | 'lost-start' | 'fresh-restored' | 'zero-entry' | 'kept-changed' | 'prerequisite' | 'aborted';
  // troubleshooting-21: a fact only the run's record holds — the player's
  // own words — and the preparation's follow-up that quotes it.
  const MISSING = 'the zlint-4.2.1 binary is missing from PATH';
  const PREPARED_FOLLOW_UP = `The run's record shows your report that ${MISSING}; it is installed now, so run the step and report its result.`;
  async function scenario(kind: Kind) {
    const dir = await mkdtemp(join(tmpdir(), 'captain-open-call-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    const order: string[] = [];
    const players: string[] = [];
    const playerResumes: Array<string | undefined> = [];
    const preparations: string[] = [];
    const closings: string[] = [];
    const applies: any[] = [];
    const steps: any[] = [];
    // Every progress write that landed, in order.
    const writes: any[] = [];
    let crashed = false;
    let lost = false;
    let decision = '{"action":"recover"}';
    let edits = 0;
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
          result = kind === 'prerequisite'
            ? JSON.stringify(judges === 2
              // call-continuation-9: no message would move the step; the
              // reading says what would.
              ? { reading: 'not-yet', account: 'The step cannot go on until its missing prerequisite is installed; no message to the player would move it.' }
              : { reading: 'not-yet', account: 'The work is not finished.', followUp: 'Say what stops you and finish the step.' })
            : kind === 'spent' || kind === 'lost-exchange' || kind === 'kept-changed'
            ? JSON.stringify({ reading: 'not-yet', account: 'The work is not finished.', followUp: 'Finish the work and report it.' })
            : kind === 'none-can-fit'
              ? JSON.stringify({ reading: 'none-can-fit', account: 'Only Boss can choose, and no outcome asks him.' })
              : '{"guard":"done"}';
        } else {
          order.push('player');
          players.push(prompt);
          playerResumes.push(options?.resume);
          if (players.length === 1 && (kind === 'follow-up' || kind === 'blocked-follow-up')) {
            throw new Error('missing local prerequisite');
          }
          if (kind === 'kept-changed') {
            // call-continuation-1: uncommitted work keeps the call's baseline.
            edits += 1;
            await writeFile(join(dir, 'partial.txt'), `partial ${edits}\n`);
          }
          result = kind === 'prerequisite'
            // The fact stands in the first exchange alone: the saved result
            // the preparation is also given is the latest reply.
            ? [`Starting the step: I found that ${MISSING}.`, 'I cannot go on without that prerequisite.', 'Still checking.'][players.length - 1] ?? 'Still checking.'
            : kind === 'follow-up' || kind === 'lost-start' || kind === 'fresh-restored' || kind === 'zero-entry' ? 'Work complete.' : kind === 'empty' ? '' : 'Still working on it.';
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
    git('init', '-q');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('commit', '--allow-empty', '-qm', 'baseline');
    const configPath = join(dir, 'config.yaml');
    await writeFile(configPath, 'captain: { adapter: claude, model: fixture-model }\nplayers:\n  root.worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: root.worker } }\n');
    await writeFile(join(dir, '.gitignore'), 'sessions/\n');
    git('add', 'config.yaml', '.gitignore');
    git('commit', '-qm', 'config');
    const flow = entry('flow', kind === 'kept-changed', false, false, true, undefined, kind === 'lost-start' || kind === 'zero-entry');
    const loadModule = async () => ({
      default: {
        ...flow,
        ...(kind === 'zero-entry' ? { repositoryEntry: { work: 'existing-work' as const } } : {}),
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
            if ((kind === 'lost-start' || kind === 'fresh-restored') && change.step?.kind === 'player' && change.step.stateId === 'work' && !lost) {
              // recovery-18: the process is lost after the host's ledger took
              // the exchange's boundary and before the exchange's start record.
              crashed = true;
              lost = true;
              controller!.host.abortActiveTurn('process lost');
              throw new Error('process lost');
            }
            await lease.recordProgress(change);
            writes.push(structuredClone(change));
            if (change.step) steps.push(structuredClone(change.step));
            if (kind === 'lost-exchange' && change.step?.result?.exchange === 'not-yet') {
              // The process is lost after the exchange's result is saved and
              // before the call's next exchange or the turn's settlement.
              crashed = true;
              controller!.host.abortActiveTurn('process lost');
            }
          },
          // A lost process writes nothing more, its ledger included.
          async writeEffectLedger(authority: any, commands: any) {
            if (crashed && (kind === 'lost-start' || kind === 'fresh-restored')) throw new Error('process lost');
            return lease.writeEffectLedger(authority, commands);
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
      dir, order, players, playerResumes, preparations, closings, applies, steps, writes, options, store, git,
      decide(next: string) { decision = next; },
      get controller() { return controller!; },
      set controller(next) { controller = next; },
      revive() { crashed = false; },
      async dispose() { await controller?.dispose(); await rm(dir, { recursive: true, force: true }); },
    };
  }
  const exchangeSteps = (steps: any[]) => steps.filter((step) => step.kind === 'player' && step.result === undefined);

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
      expect(h.steps.find((step) => step.id === starts[0].id && step.result !== undefined)?.result).toEqual({ exchange: 'failed' });
      expect(h.steps.find((step) => step.id === starts[1].id && step.result !== undefined)?.result).toEqual({ guard: 'done' });
      expect(h.order).toEqual(['player', 'prepare', 'apply:automatic', 'player', 'judge', 'closing']);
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
      expect(reply.endsWith('\n\n✕ aborted\n▸ Retry: Do the work\n▸ Stop /flow\n▸ Investigate /flow')).toBe(true);
      expect(h.controller.listRuntimeActions().some(({ id }) => id.startsWith('retry:'))).toBe(true);
    } finally { await h.dispose(); }
  }, 30_000);

  for (const [restart, change] of [[false, 'edit'], [true, 'edit'], [false, 'branch']] as const) {
    it(`tells Boss why a parked call its repository changed under is held, and what the run advertises (call-continuation-3; ${change === 'edit' ? 'a foreign edit' : 'a branch switched at the same commit'}; ${restart ? 'restored' : 'live'})`, async () => {
      const h = await scenario('kept-changed');
      try {
        const first = await h.controller.handleBossTurn('/flow original flow request');
        expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
        expect(h.controller.listRuntimeActions().map(({ id }) => id)).toEqual(['retry:START']);
        const head = h.git('rev-parse', 'HEAD');
        const branch = h.git('rev-parse', '--abbrev-ref', 'HEAD');
        if (change === 'edit') await writeFile(join(h.dir, 'foreign.txt'), 'foreign\n');
        else h.git('switch', '-q', '-c', 'elsewhere');
        const replyOf = (turn: any) =>
          turn.snapshot.journal.filter(({ kind }: any) => kind === 'reply').at(-1)?.payload as string;
        // The failure line names the hold's cause, then every door out.
        const held = [
          // A switched branch names no path.
          `✕ foreign-change · ${head} ⟶ ${head}${change === 'edit' ? ' · foreign.txt' : ''}`,
          '▸ Retry unresolved effect reconciliation',
          '▸ Abandon unresolved workflow attempt',
          '▸ Stop /flow',
          '▸ Investigate /flow',
        ].join('\n');
        const retried = await h.controller.submitRuntimeAction('retry:START');
        // The check before the exchange failed: no player started.
        expect(h.players).toHaveLength(3);
        expect(replyOf(retried).endsWith(`\n\n${held}`)).toBe(true);
        expect(replyOf(retried)).not.toContain('no-outcome');
        expect(h.closings.at(-1)).toContain(
          change === 'edit'
            ? "- /flow failed: the repository was changed while the step's call was stopped: foreign.txt."
            : "- /flow failed: the repository was changed while the step's call was stopped.",
        );
        expect(h.controller.listRuntimeActions().map(({ id }) => id)).toEqual([
          'reconcile:unresolved-effect',
          'abandon:unresolved-effect',
        ]);
        if (restart) {
          const id = h.controller.sessionId;
          await h.controller.dispose();
          h.controller = await openSessionHost({ ...h.options, mode: 'resume', sessionId: id });
        }
        h.decide('{"action":"deliver"}');
        const delivered = await h.controller.handleBossTurn('Go on with the work.');
        expect(h.players).toHaveLength(3);
        expect(delivered.snapshot.journal.filter(({ kind }: any) => kind === 'outcome').at(-1).payload).toEqual([
          'The playbook did not accept the Boss text; no delivery is confirmed.',
        ]);
        expect(replyOf(delivered).endsWith(`\n\n${held}`)).toBe(true);
        // Once the repository is back, the hold and its cause are gone.
        if (change === 'edit') await rm(join(h.dir, 'foreign.txt'));
        else h.git('switch', '-q', branch);
        const returned = await h.controller.submitRuntimeAction('reconcile:unresolved-effect');
        // Parked open again, the call goes on as the shell's recovery does.
        expect(h.applies.at(-1)).toMatchObject({ actionId: 'retry:START', automatic: true });
        expect(h.players.length).toBeGreaterThan(3);
        expect(replyOf(returned)).not.toContain('foreign-change');
      } finally { await h.dispose(); }
    }, 60_000);
  }

  it.each([false, true])('retries a new call before its first exchange with its earlier same-player token (reopened: %s)', async (reopened) => {
    const h = await scenario('zero-entry');
    try {
      const primed = await h.controller.handleBossTurn('/flow original flow request');
      const root = primed.snapshot.frames[0].rootSessionId;
      expect((await h.controller.lease.readHints()).jobs[root]).toEqual({ 'root.worker': 'fixture-token' });
      await rename(join(h.dir, '.git'), join(h.dir, '.git-held'));
      const stopped = await h.controller.handleBossTurn('/flow Continue the task.');
      expect(stopped.snapshot.frames[0].runtime.recoveryCheckpoint.call.exchanges).toBe(0);
      expect(h.players).toHaveLength(1);
      expect((await h.controller.lease.readHints()).jobs[root]).toEqual({ 'root.worker': 'fixture-token' });
      await rename(join(h.dir, '.git-held'), join(h.dir, '.git'));
      if (reopened) {
        const sessionId = h.controller.sessionId;
        await h.controller.dispose();
        h.controller = await openSessionHost({ ...h.options, mode: 'continue', sessionId });
      }
      const actions = h.controller.listRuntimeActions();
      expect(actions).toHaveLength(1);
      expect(actions[0].id).toMatch(/^retry:/);
      const done = await h.controller.submitRuntimeAction(actions[0].id);
      expect(done.snapshot.mode).toBe('chat');
      expect(h.playerResumes).toEqual([undefined, 'fixture-token']);
      expect(h.players[1]).toContain('flow work: original flow request');
      expect(h.players[1]).not.toContain("This step's call already ran");
      const history = await h.store.readHistory(h.controller.sessionId);
      expect(history.entries.filter(({ record }: any) => record.type === 'continuity_reset' && record.participantId === 'root.worker')).toEqual([]);
    } finally { await h.dispose(); }
  }, 30_000);

  it.each(['lost-start', 'fresh-restored'] as const)('%s restores the step whose first exchange the process lost after its boundary was written and before its start record, and Boss continues it (call-continuation-16; recovery-18, -27)', async (kind) => {
    const h = await scenario(kind);
    try {
      const earlier = kind === 'lost-start' ? 1 : 0;
      if (earlier) {
        const primed = await h.controller.handleBossTurn('/flow original flow request');
        expect(primed.snapshot.frames[0].runtime.state.stateId).toBe('primed');
        expect((await h.controller.lease.readHints()).jobs[primed.snapshot.frames[0].rootSessionId]).toEqual({ 'root.worker': 'fixture-token' });
        h.writes.length = 0;
      }
      await expect(h.controller.handleBossTurn(earlier ? '/flow Continue the task.' : '/flow original flow request')).rejects.toThrow();
      // The exchange never started: its player was not called.
      expect(h.players).toHaveLength(earlier);
      const saved = await h.controller.read();
      expect(saved.state).toBe('uncertain');
      const progress = saved.uncertain.progress;
      // No step recorded; the position saved alone before the host's ledger
      // write is the attempt's only progress write.
      expect(progress.steps).toEqual([]);
      expect(progress.positionStepId).toBeNull();
      expect(h.writes.map((change) => ({
        ...change, snapshot: projectRecovery({ ...saved, snapshot: change.snapshot }).snapshot,
      }))).toEqual([{ snapshot: progress.snapshot }]);
      expect(progress.snapshot.mode).toBe('engaged.parked');
      expect(progress.snapshot.frames.map((frame: any) => frame.playbookId)).toEqual(['flow']);
      const checkpoint = progress.snapshot.frames[0].runtime.recoveryCheckpoint;
      expect(checkpoint.stateId).toBe('work');
      // The exchange is not counted: its player is called only after its start record.
      expect(checkpoint.call).toEqual({ operationId: expect.any(String), exchanges: 0 });
      // The host's ledger took the exchange's boundary after the position.
      expect(progress.snapshot.effectLedger.boundaries).toHaveLength(earlier);
      expect(saved.effectLedger.boundaries).toHaveLength(earlier + 1);
      expect(saved.effectLedger.boundaries[earlier]).toMatchObject({ playbookId: 'flow', sourceStateId: 'work' });
      // Started and never completed: the lost process wrote nothing after it.
      expect(saved.effectLedger.boundaries[earlier].after).toBeUndefined();
      expect(saved.effectLedger.boundaries[earlier].check).toBeUndefined();
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.order.length = 0;
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      // recovery-27: restored to the step and reported, never repeated.
      expect(restored.snapshot.mode).toBe('engaged.parked');
      expect(restored.snapshot.frames.map((frame: any) => frame.playbookId)).toEqual(['flow']);
      expect(h.order.filter((call) => call !== 'closing')).toEqual([]);
      expect(h.players).toHaveLength(earlier);
      const report = JSON.stringify(restored.snapshot.journal);
      expect(report).not.toContain('The exact stopping point was not saved');
      expect(report).toContain('Its saved position is restored');
      // The step's frame stands at its failure state with the step's retry,
      // its call at no exchange.
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(restored.snapshot.frames[0].runtime.recoveryCheckpoint.call).toEqual(checkpoint.call);
      expect(h.controller.listRuntimeActions().map(({ id }) => id)).toEqual(['retry:START']);
      // Boss continues the run: the step's player is called and the run ends.
      const done = await h.controller.recover('Continue the work.');
      expect(done.snapshot.mode).toBe('chat');
      expect(h.players).toHaveLength(earlier + 1);
      expect(h.players[earlier]).toContain('flow work: original flow request');
      // Entered afresh: the lost exchange never reached the player, so the
      // preparation is offered no follow-up of a stopped call and the retry
      // continues none.
      expect(h.preparations.at(-1)).not.toContain('The continuation is the next exchange of the stopped player call');
      expect(h.applies).toEqual([{ actionId: 'retry:START', disposition: 'executed' }]);
      expect(h.players[earlier]).not.toContain("This step's call already ran");
      expect(h.playerResumes).toEqual(earlier ? [undefined, 'fixture-token'] : [undefined]);
      const history = await h.store.readHistory(id);
      expect(history.entries.filter(({ record }: any) => record.type === 'continuity_reset' && record.participantId === 'root.worker')).toEqual([]);
      // call-continuation-16: the id the lost exchange's boundary took was
      // counted on the saved position, so the retry's boundary takes another;
      // no two boundaries share a call id.
      const ledger = (await h.controller.read()).effectLedger;
      const callIds = ledger.boundaries.map((boundary: any) => boundary.callId);
      expect(callIds).toEqual(earlier ? ['player-1', 'player-2', 'player-3'] : ['player-1', 'player-2']);
      expect(new Set(callIds).size).toBe(callIds.length);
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

// call-continuation-16; recovery-18, -27: the exchange that Boss's answer to a
// `deferred` question starts saves its position before the host's ledger
// takes its boundary and consumes the bound question, so a process lost
// between that write and the exchange's start record is restored to the step.
describe('the answer to a deferred question lost with the process', () => {
  const ASKED = 'Should the draft keep its name?';
  const ANSWER = 'Rename it to final.txt.';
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
                  committed: "The step's work is committed.",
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
                    { type: 'playbook.acceptedOutcome', params: { source: 'work', target: 'done', acceptedOutcome: 'committed' } },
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
      compat: { artifactSchema: 3, runtimeAbi: 1 },
      snapshotOptions: () => ({}),
      unfinishedFinalStateIds: new Set<string>(),
      entryEvent: { type: 'START', textField: 'text' },
      roleStates: { work: { role: 'worker', label: 'Do the work' } },
      outcomeAuthority: {
        governedPlayerStates: {
          work: {
            committed: { fields: {}, repositoryDisposition: 'one-descendant-commit' },
            needsBossReply: { fields: { question: 'presentation' }, repositoryDisposition: 'deferred' },
          },
        },
      },
    } as any,
  );
  const flowEntry = {
    id: 'flow',
    command: 'flow',
    intent: 'flow task',
    artifactSchema: 3,
    runtimeProfile: { kind: 'shared-factory', compat: deferredFlow.compat },
    requiredRoleIds: ['worker'],
    concurrentRoleSets: [],
    validateOptions: (options: unknown) => options ?? {},
    createRuntime: (configuredOptions: unknown, hostCapabilities: any) =>
      deferredFlow({ configuredOptions, hostCapabilities }),
  };
  // `after`: lost once the host's ledger took the answer exchange's boundary,
  // before anything else; `before`: lost once the answer's position was saved,
  // before the host's ledger write; `answered`: in the asking turn, lost once
  // the position of the answer Captain selected from the run's request was
  // saved, before the host's ledger write; `answered-after`: in the asking
  // turn, lost once the host's ledger took the automatic answer's exchange;
  // `answer-step`: in the asking turn, lost once the answer Captain selected
  // was saved as a step, before its continuation saved a position.
  async function deferredScenario(loss: 'after' | 'before' | 'answered' | 'answered-after' | 'answer-step') {
    const dir = await mkdtemp(join(tmpdir(), 'captain-deferred-loss-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    const order: string[] = [];
    const players: string[] = [];
    const playerResumes: Array<string | undefined> = [];
    const preparations: string[] = [];
    // Every progress write that landed while the loss is armed, in order.
    const writes: any[] = [];
    let armed = false;
    let crashed = false;
    let decision = '{"action":"deliver"}';
    let check = '{"instructionIndex":null}';
    let answerSaved = false;
    // The player asks Boss in its first `asking` exchanges.
    let asking = 1;
    let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string, options?: AgentOptions) {
        let result: string;
        if (prompt.includes('Check whether existing instructions already answer')) {
          order.push('question-check');
          result = check;
        } else if (prompt.includes('You are Captain preparing an interrupted playbook')) {
          order.push('prepare');
          preparations.push(prompt);
          result = JSON.stringify({ status: 'ready', summary: 'Checked the repository.' });
        } else if (prompt.includes('Classify the following Boss message')) {
          order.push('classify');
          result = '{"type":"BOSS_REPLY","questionId":"work"}';
        } else if (prompt.includes('Select exactly one action from the closed set')) {
          order.push('decision');
          result = decision;
        } else if (prompt.includes('An action just settled')) {
          order.push('closing');
          result = 'The work has stopped.';
        } else if (prompt.includes('This is hidden control work.')) {
          order.push('judge');
          result = JSON.stringify({ guard: players.length <= asking ? 'needsBossReply' : 'committed' });
        } else {
          order.push('player');
          players.push(prompt);
          playerResumes.push(options?.resume);
          if (players.length === 1) {
            // The player changes the repository and asks Boss.
            await writeFile(join(dir, 'draft.txt'), 'draft\n');
            result = ASKED;
          } else {
            await writeFile(join(dir, 'final.txt'), 'final\n');
            await rm(join(dir, 'draft.txt'), { force: true });
            git('add', '-A', '.');
            git('commit', '-qm', 'the step');
            result = 'Committed the renamed file.';
          }
        }
        yield createEvent('done', this.agent, {
          status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1,
        }, 'test-session');
      }
    }
    git('init', '-q');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('commit', '--allow-empty', '-qm', 'baseline');
    const configPath = join(dir, 'config.yaml');
    await writeFile(configPath, 'captain: { adapter: claude, model: fixture-model }\nplayers:\n  root.worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: root.worker } }\n');
    await writeFile(join(dir, '.gitignore'), 'sessions/\n');
    git('add', 'config.yaml', '.gitignore');
    git('commit', '-qm', 'config');
    const loadModule = async () => ({ default: flowEntry });
    const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
    const lose = (): never => {
      crashed = true;
      armed = false;
      controller!.host.abortActiveTurn('process lost');
      throw new Error('process lost');
    };
    const wrappedStore = {
      ...store,
      async acquire(id: string) {
        const lease = await store.acquire(id);
        return {
          ...lease,
          async recordProgress(change: any) {
            if (crashed) throw new Error('process lost');
            await lease.recordProgress(change);
            if (armed) writes.push(structuredClone(change));
            // Lost after the answer's position was saved, before the host's
            // ledger write.
            if (armed && loss === 'before' && !change.step) lose();
            if (armed && loss === 'answer-step' && change.step?.kind === 'answer') lose();
            if (armed && loss.startsWith('answered') && change.step?.kind === 'answer') answerSaved = true;
            else if (armed && loss === 'answered' && answerSaved && !change.step) lose();
          },
          // A lost process writes nothing more, its ledger included.
          async writeEffectLedger(authority: any, commands: any) {
            if (crashed) throw new Error('process lost');
            const written = await lease.writeEffectLedger(authority, commands);
            // recovery-18: lost once the host's ledger took the answer
            // exchange's boundary and consumed the bound question.
            if (armed && (loss === 'after' || (loss === 'answered-after' && answerSaved))) lose();
            return written;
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
      dir, order, players, playerResumes, preparations, writes, options, git,
      arm() { armed = true; },
      decide(next: string) { decision = next; },
      check(next: string) { check = next; },
      ask(exchanges: number) { asking = exchanges; },
      get controller() { return controller!; },
      set controller(next) { controller = next; },
      revive() { crashed = false; },
      async dispose() { await controller?.dispose(); await rm(dir, { recursive: true, force: true }); },
    };
  }

  const replyOf = (turn: any) =>
    turn.snapshot.journal.filter(({ kind }: any) => kind === 'reply').at(-1)?.payload as string;

  it('restores the asking step when the process was lost after the host took the answer exchange\'s boundary, fences its continuation on the unresolved effect, and abandoning it ends the run (call-continuation-16; recovery-18, -27)', async () => {
    const h = await deferredScenario('after');
    try {
      const asked = await h.controller.handleBossTurn('/flow original flow request');
      expect(asked.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
      expect(asked.snapshot.pendingBossQuestions.map(({ question }: any) => question)).toEqual([ASKED]);
      // The player changed the repository and asked: the question is bound
      // to the call's logical operation.
      const [operation] = asked.effectLedger.logicalOperations;
      expect(operation.pendingQuestion.question).toBe(ASKED);
      expect(h.players).toHaveLength(1);
      h.arm();
      await expect(h.controller.handleBossTurn(ANSWER)).rejects.toThrow();
      // The answer's exchange never started: its player was not called.
      expect(h.players).toHaveLength(1);
      const saved = await h.controller.read();
      expect(saved.state).toBe('uncertain');
      const progress = saved.uncertain.progress;
      // No step recorded; the position saved alone before the host's ledger
      // write is the turn's only progress write.
      expect(progress.steps).toEqual([]);
      expect(progress.positionStepId).toBeNull();
      // (The store keeps the position without the players' resume tokens.)
      expect(h.writes.map((write) => Object.keys(write))).toEqual([['snapshot']]);
      // Saved before the host's ledger took the answer exchange's boundary
      // and consumed the bound question.
      expect(progress.snapshot.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1']);
      expect(progress.snapshot.effectLedger.logicalOperations[0].pendingQuestion.question).toBe(ASKED);
      expect(saved.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1', 'player-2']);
      expect(saved.effectLedger.boundaries[1]).toMatchObject({ playbookId: 'flow', sourceStateId: 'work', logicalOperationId: operation.operationId });
      expect(saved.effectLedger.boundaries[1].after).toBeUndefined();
      expect(saved.effectLedger.logicalOperations[0].pendingQuestion).toBeUndefined();
      // The asking step's checkpoint names the open call at its one exchange,
      // the answer's call id already counted.
      const frame = progress.snapshot.frames[0];
      expect(progress.snapshot.frames.map((f: any) => f.playbookId)).toEqual(['flow']);
      expect(frame.runtime.state.stateId).toBe('failed');
      const checkpoint = frame.runtime.recoveryCheckpoint;
      expect(checkpoint.stateId).toBe('work');
      expect(checkpoint.call).toEqual({ operationId: operation.operationId, exchanges: 1 });
      expect(frame.runtime.sequences.playerCall).toBe(2);
      // The position carries neither Boss's answer nor the pending question.
      expect(checkpoint.prompt).not.toContain(ANSWER);
      expect(checkpoint.machine.context.bossReply).toBeUndefined();
      expect(frame.runtime.pendingBossQuestions).toEqual([]);
      expect(progress.snapshot.pendingBossQuestions).toBeUndefined();

      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.order.length = 0;
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      // recovery-27: restored to the step and reported, never repeated.
      expect(restored.snapshot.mode).toBe('engaged.parked');
      expect(restored.snapshot.frames.map((f: any) => f.playbookId)).toEqual(['flow']);
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(h.order.filter((call) => call !== 'closing')).toEqual([]);
      expect(h.players).toHaveLength(1);
      expect(replyOf(restored)).toContain('Your answer was accepted for delivery. The player may have acted.');
      expect(replyOf(restored)).toContain('Reconciliation cannot restore the call.');
      expect(replyOf(restored)).toContain('Choose “Abandon unresolved workflow attempt” to end the run and keep your files.');
      const report = JSON.stringify(restored.snapshot.journal);
      expect(report).toContain('Its saved position is restored');
      expect(report).not.toContain('The exact stopping point was not saved');
      // Reopening completed the started boundary from the repository; the
      // answer's question is no longer pending anywhere.
      expect(restored.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1', 'player-2']);
      expect(restored.effectLedger.boundaries[1].after).toBeDefined();
      expect(restored.effectLedger.boundaries[1].callReceipt).toBeDefined();
      expect(restored.effectLedger.logicalOperations[0].pendingQuestion).toBeUndefined();
      expect(restored.snapshot.pendingBossQuestions ?? []).toEqual([]);
      // What Boss is offered: the unresolved effect's reconciliation, a
      // no-op, and its abandonment; no retry of the step.
      const offered = [
        { id: 'reconcile:unresolved-effect', label: 'Retry unresolved effect reconciliation', standing: 'no-op', reason: 'receipt-complete' },
        { id: 'abandon:unresolved-effect', label: 'Abandon unresolved workflow attempt', standing: 'ready' },
      ];
      expect(h.controller.listRuntimeActions()).toEqual(offered);
      const fence = '✕ runtime-defect\n▹ Retry unresolved effect reconciliation · no-op · receipt-complete\n▸ Abandon unresolved workflow attempt\n▸ Stop /flow\n▸ Investigate /flow';
      expect(replyOf(restored).endsWith(`\n\n${fence}`)).toBe(true);
      // Continuing is fenced: the reconciliation changes nothing and Boss's
      // recover is refused, no player called.
      const reconciled = await h.controller.submitRuntimeAction('reconcile:unresolved-effect');
      expect(reconciled.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(h.controller.listRuntimeActions()).toEqual(offered);
      h.decide('{"action":"recover"}');
      const refused = await h.controller.recover('Continue the work.');
      expect(refused.snapshot.journal.filter(({ kind }: any) => kind === 'outcome').at(-1).payload)
        .toEqual(['Rejected: /flow offers no recovery preparation.']);
      expect(refused.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(replyOf(refused).endsWith(`\n\n${fence}`)).toBe(true);
      expect(h.players).toHaveLength(1);
      expect(h.preparations).toHaveLength(0);
      // Boss's remaining door: abandoning the attempt ends the run. No
      // retry of the step follows, and the player's uncommitted change stays
      // in the working tree, reported as evidence.
      const before = (await h.controller.read()).effectLedger;
      h.order.length = 0;
      const abandoned = await h.controller.submitRuntimeAction('abandon:unresolved-effect');
      expect(abandoned.state).toBe('settled');
      expect(abandoned.snapshot.journal.filter(({ kind }: any) => kind === 'outcome').at(-1).payload).toEqual({
        status: 'ok', facts: ['Applied "abandon:unresolved-effect" on /flow.'], receipt: { disposition: 'executed' },
      });
      expect(abandoned.snapshot.mode).toBe('chat');
      expect(abandoned.snapshot.frames ?? []).toEqual([]);
      expect(abandoned.retainedGenerations?.flow).toBeUndefined();
      expect(h.controller.listRuntimeActions()).toEqual([]);
      expect(h.order).toEqual(['closing']);
      expect(h.players).toHaveLength(1);
      expect(abandoned.unresolvedEffects).toEqual([{
        classification: 'worktree-only-change', baselineHead: expect.any(String), afterHead: expect.any(String),
      }]);
      expect(replyOf(abandoned)).toContain('- 1. Observed repository change: changes were left uncommitted; HEAD stayed at ');
      expect(replyOf(abandoned)).not.toContain('✕');
      expect(replyOf(abandoned)).not.toContain('▸');
      // The ledger is as the restoration left it: both boundaries, the
      // operation's question consumed.
      expect(abandoned.effectLedger).toEqual(before);
      expect(abandoned.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1', 'player-2']);
      expect(abandoned.effectLedger.logicalOperations[0].pendingQuestion).toBeUndefined();
      expect(h.git('status', '--porcelain=v1')).toBe('?? draft.txt');
    } finally { await h.dispose(); }
  }, 30_000);

  it('restores the pending question when the process was lost after the answer\'s position was saved and before the host\'s ledger write, and Boss answers again (call-continuation-16; recovery-18, -27)', async () => {
    const h = await deferredScenario('before');
    try {
      await h.controller.handleBossTurn('/flow original flow request');
      h.arm();
      await expect(h.controller.handleBossTurn(ANSWER)).rejects.toThrow();
      expect(h.players).toHaveLength(1);
      const saved = await h.controller.read();
      expect(saved.state).toBe('uncertain');
      const progress = saved.uncertain.progress;
      expect(progress.steps).toEqual([]);
      // (The store keeps the position without the players' resume tokens.)
      expect(h.writes.map((write) => Object.keys(write))).toEqual([['snapshot']]);
      // The position is saved; the ledger is unchanged, its question bound.
      expect(saved.effectLedger).toEqual(saved.snapshot.effectLedger);
      expect(saved.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1']);
      expect(saved.effectLedger.logicalOperations[0].pendingQuestion.question).toBe(ASKED);
      expect(isUncertainTurnDiscardable(saved)).toBe(true);
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.order.length = 0;
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      expect(h.order.filter((call) => call !== 'closing')).toEqual([]);
      expect(replyOf(restored)).toContain('The last message was not processed. Your previous position and pending questions are restored; no work was repeated.');
      expect(replyOf(restored)).toContain(`> ${ASKED}`);
      expect(restored.snapshot.mode).toBe('engaged.parked');
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
      expect(restored.snapshot.pendingBossQuestions.map(({ question }: any) => question)).toEqual([ASKED]);
      expect(h.controller.listRuntimeActions()).toEqual([]);
      // The lost turn never called the player. Its unconsumed conversation
      // already has the question, so only Boss's answer accompanies the task.
      const done = await h.controller.handleBossTurn(ANSWER);
      expect(done.snapshot.mode).toBe('chat');
      expect(h.players).toHaveLength(2);
      expect(h.playerResumes).toEqual([undefined, 'fixture-token']);
      expect(h.players[1]).not.toContain(ASKED);
      expect(h.players[1]).toContain(`Boss ⟶\n${ANSWER}`);
      const callIds = done.effectLedger.boundaries.map(({ callId }: any) => callId);
      expect(callIds).toEqual(['player-1', 'player-2']);
      expect(new Set(done.effectLedger.boundaries.map(({ logicalOperationId }: any) => logicalOperationId)).size).toBe(1);
      expect(h.git('rev-list', '--count', 'HEAD')).toBe('3');
    } finally { await h.dispose(); }
  }, 30_000);

  // recovery-27: the window of the answer Captain selects automatically in the
  // asking turn. The turn saves the asking exchange and the answer as steps,
  // the answer reaches the runtime, its continuation saves its position, and
  // the process is lost before the host's ledger consumes the bound question.
  it('restores the saved failed position where the process was lost after the automatic answer\'s position was saved and before the host consumed the bound question, the report stating the answer did not reach the player, and Boss can stop the run (recovery-27; automatic-answer window)', async () => {
    const h = await deferredScenario('answered');
    try {
      h.check('{"instructionIndex":0}');
      h.arm();
      await expect(h.controller.handleBossTurn('/flow original flow request')).rejects.toThrow();
      expect(h.order).toEqual(['player', 'judge', 'question-check', 'classify']);
      expect(h.players).toHaveLength(1);
      expect(h.writes.map((write) => write.step?.kind ?? null)).toEqual([null, 'player', 'player', 'answer', null]);
      const lost = await h.controller.read();
      expect(lost.state).toBe('uncertain');
      expect(lost.uncertain.progress.steps.map(({ kind }: any) => kind)).toEqual(['player', 'answer']);
      // The asking exchange's boundary is on the ledger, its question still bound.
      expect(lost.snapshot.effectLedger.boundaries).toEqual([]);
      expect(lost.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1']);
      expect(lost.effectLedger.logicalOperations[0].pendingQuestion.question).toBe(ASKED);
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.check('{"instructionIndex":null}');
      h.order.length = 0;
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      expect(h.order).toEqual([]);
      expect(h.players).toHaveLength(1);
      // The saved position after the answer: the step failed, no question
      // pending in the session, while the ledger's operation still holds it.
      expect(restored.snapshot.mode).toBe('engaged.parked');
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(restored.snapshot.frames[0].runtime.pendingBossQuestions).toEqual([]);
      expect(restored.snapshot.pendingBossQuestions).toBeUndefined();
      expect(restored.effectLedger.logicalOperations[0].pendingQuestion.question).toBe(ASKED);
      const reply = replyOf(restored);
      expect(reply.split('\n\n').slice(0, 3)).toEqual([
        'The run stopped. Its saved position is restored; no work was repeated. Choose how to continue. Before repeating unfinished work, confirm that the earlier worker has stopped and check any outside actions it may have taken.',
        '/flow player call: exchange 1 result saved.',
        `Captain selected the original task as the answer for /flow. Questions: ${JSON.stringify(ASKED)}. Answer: ${JSON.stringify('original flow request')}. The answer did not reach the player, and the restored run no longer holds its question.`,
      ]);
      expect(reply.endsWith('\n\n✕ runtime-defect\n▸ Stop /flow\n▸ Investigate /flow')).toBe(true);
      expect(h.controller.listRuntimeActions()).toEqual([]);
      // Stopping the run leads forward: no player is called and the session
      // returns to chat.
      h.decide('{"action":"dismiss"}');
      const stopped = await h.controller.handleBossTurn('Give up on flow.');
      expect(stopped.state).toBe('settled');
      expect(stopped.snapshot.mode).toBe('chat');
      expect(h.order).toEqual(['decision', 'closing']);
      expect(h.players).toHaveLength(1);
    } finally { await h.dispose(); }
  }, 30_000);

  // recovery-27: the earlier window of the automatic answer — the process is
  // lost once the answer is saved as a step, before its continuation saves a
  // position, so the saved position is still the wait holding the question.
  it('restores the wait with the question pending where the process was lost after the automatic answer was saved as a step and before its continuation saved a position, the report stating the question is pending again, and Boss answers (recovery-27; automatic-answer window)', async () => {
    const h = await deferredScenario('answer-step');
    try {
      h.check('{"instructionIndex":0}');
      h.arm();
      await expect(h.controller.handleBossTurn('/flow original flow request')).rejects.toThrow();
      expect(h.order).toEqual(['player', 'judge', 'question-check']);
      expect(h.players).toHaveLength(1);
      expect(h.writes.map((write) => write.step?.kind ?? null)).toEqual([null, 'player', 'player', 'answer']);
      const lost = await h.controller.read();
      expect(lost.state).toBe('uncertain');
      const progress = lost.uncertain.progress;
      expect(progress.steps.map(({ kind }: any) => kind)).toEqual(['player', 'answer']);
      // The saved position is the wait, its question pending; the ledger
      // still binds the question to the call's operation.
      expect(progress.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
      expect(progress.snapshot.pendingBossQuestions.map(({ question }: any) => question)).toEqual([ASKED]);
      expect(lost.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1']);
      expect(lost.effectLedger.logicalOperations[0].pendingQuestion.question).toBe(ASKED);
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.check('{"instructionIndex":null}');
      h.order.length = 0;
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      expect(h.order).toEqual([]);
      expect(h.players).toHaveLength(1);
      expect(restored.snapshot.mode).toBe('engaged.parked');
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
      expect(restored.snapshot.pendingBossQuestions.map(({ question }: any) => question)).toEqual([ASKED]);
      expect(h.controller.listRuntimeActions()).toEqual([]);
      const reply = replyOf(restored);
      expect(reply.split('\n\n')).toContain(
        `Captain selected the original task as the answer for /flow. Questions: ${JSON.stringify(ASKED)}. Answer: ${JSON.stringify('original flow request')}. The answer did not reach the player; the question is pending again.`,
      );
      expect(reply).not.toContain('no longer holds its question');
      expect(reply).toContain(`> ${ASKED}`);
      // Boss answers in words: the same call's next exchange carries the
      // question and his answer, and the run ends.
      h.order.length = 0;
      const done = await h.controller.handleBossTurn(ANSWER);
      expect(done.state).toBe('settled');
      expect(done.snapshot.mode).toBe('chat');
      expect(h.order).toEqual(['decision', 'classify', 'player', 'judge', 'closing']);
      expect(h.players).toHaveLength(2);
      expect(h.players[1]).toContain(`? ⟶\n${ASKED}`);
      expect(h.players[1]).toContain(`Boss ⟶\n${ANSWER}`);
      expect(done.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1', 'player-2']);
      expect(new Set(done.effectLedger.boundaries.map(({ logicalOperationId }: any) => logicalOperationId)).size).toBe(1);
      expect(h.git('rev-list', '--count', 'HEAD')).toBe('3');
    } finally { await h.dispose(); }
  }, 30_000);

  // recovery-27: an adopted run records its exchanges' boundaries under its
  // source's session, which owns the run's effects; the automatic answer lost
  // in its window is reported as not having reached the player all the same.
  it('states the automatic answer did not reach the player in an adopted run whose bound question\'s boundary is recorded under its source\'s session (recovery-27; automatic-answer window)', async () => {
    const h = await deferredScenario('answered');
    try {
      // The player asks Boss in its first two exchanges.
      h.ask(2);
      const asked = await h.controller.handleBossTurn('/flow original flow request');
      const source = asked.snapshot.frames[0].sessionId;
      h.decide('{"action":"dismiss"}');
      await h.controller.handleBossTurn('Stop flow');
      h.decide('{"action":"resume","playbookId":"flow"}');
      const adopted = await h.controller.handleBossTurn('Resume flow');
      const adopter = adopted.snapshot.frames[0].sessionId;
      expect(adopter).not.toBe(source);
      expect(adopted.snapshot.frames[0].runtime.retainedEffectSourceSessionId).toBe(source);
      expect(adopted.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
      // Boss's answer reaches the adopted call, whose next exchange asks
      // again; Captain answers it from the run's request, and the process is
      // lost once the answer's continuation saved its position.
      h.decide('{"action":"deliver"}');
      h.check('{"instructionIndex":0}');
      h.order.length = 0;
      h.arm();
      await expect(h.controller.handleBossTurn(ANSWER)).rejects.toThrow();
      expect(h.order).toEqual(['decision', 'classify', 'player', 'judge', 'question-check', 'classify']);
      expect(h.players).toHaveLength(2);
      const lost = await h.controller.read();
      expect(lost.state).toBe('uncertain');
      const steps = lost.uncertain.progress.steps;
      expect(steps.map(({ kind }: any) => kind)).toEqual(['player', 'answer']);
      expect(steps.at(-1).runtimeSessionId).toBe(adopter);
      // Every boundary of the run is recorded under the source's session,
      // the question still bound to the call's operation.
      expect(lost.effectLedger.boundaries).toHaveLength(2);
      expect(lost.effectLedger.boundaries.every(({ runtimeSessionId }: any) => runtimeSessionId === source)).toBe(true);
      expect(lost.effectLedger.logicalOperations[0].pendingQuestion).toBeDefined();
      expect(lost.uncertain.progress.snapshot.pendingBossQuestions).toBeUndefined();
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.check('{"instructionIndex":null}');
      h.order.length = 0;
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      expect(h.order).toEqual([]);
      expect(h.players).toHaveLength(2);
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(restored.snapshot.pendingBossQuestions).toBeUndefined();
      const question = lost.effectLedger.logicalOperations[0].pendingQuestion.question;
      expect(replyOf(restored).split('\n\n')).toContain(
        `Captain selected the original task as the answer for /flow. Questions: ${JSON.stringify(question)}. Answer: ${JSON.stringify('original flow request')}. The answer did not reach the player, and the restored run no longer holds its question.`,
      );
      expect(replyOf(restored)).not.toContain('accepted for delivery');
      // recovery-3: the question the ledger still binds was never answered to
      // the player, so no retry is offered; Boss can stop the run.
      expect(replyOf(restored)).not.toContain('▸ Retry');
      expect(replyOf(restored).endsWith('\n\n✕ runtime-defect\n▸ Stop /flow\n▸ Investigate /flow')).toBe(true);
      expect(h.controller.listRuntimeActions()).toEqual([]);
      h.decide('{"action":"dismiss"}');
      const stopped = await h.controller.handleBossTurn('Give up on flow.');
      expect(stopped.state).toBe('settled');
      expect(stopped.snapshot.mode).toBe('chat');
      expect(h.order).toEqual(['decision', 'closing']);
      expect(h.players).toHaveLength(2);
    } finally { await h.dispose(); }
  }, 30_000);

  // recovery-3, -27: the player answered once and asked again; Captain's
  // automatic answer to the repeated question is lost in its window. The
  // recovery checkpoint already covers the completed exchange, so no boundary
  // follows its prefix; the ledger's bound question alone shows that a retry
  // would call the player afresh and leave the answer undelivered.
  it('offers and applies no retry of the step where the automatic answer to a repeated question was lost after its position was saved and before the host consumed the question (recovery-3, -27; automatic-answer window)', async () => {
    const h = await deferredScenario('answered');
    try {
      // The player asks Boss in its first two exchanges.
      h.ask(2);
      const asked = await h.controller.handleBossTurn('/flow original flow request');
      expect(asked.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
      expect(h.players).toHaveLength(1);
      // Boss answers in words; the call's second exchange asks again, Captain
      // answers it from the run's request, and the process is lost once the
      // answer's continuation saved its position.
      h.check('{"instructionIndex":0}');
      h.order.length = 0;
      h.arm();
      await expect(h.controller.handleBossTurn(ANSWER)).rejects.toThrow();
      expect(h.order).toEqual(['decision', 'classify', 'player', 'judge', 'question-check', 'classify']);
      expect(h.players).toHaveLength(2);
      const lost = await h.controller.read();
      expect(lost.state).toBe('uncertain');
      expect(lost.uncertain.progress.steps.map(({ kind }: any) => kind)).toEqual(['player', 'answer']);
      expect(lost.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1', 'player-2']);
      const question = lost.effectLedger.logicalOperations[0].pendingQuestion.question;
      expect(question).toBeDefined();
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.check('{"instructionIndex":null}');
      h.order.length = 0;
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      expect(h.order).toEqual([]);
      expect(h.players).toHaveLength(2);
      expect(restored.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(restored.snapshot.pendingBossQuestions).toBeUndefined();
      // The ledger still binds the repeated question to the call's operation.
      expect(restored.effectLedger.logicalOperations[0].pendingQuestion.question).toBe(question);
      const reply = replyOf(restored);
      expect(reply.split('\n\n')).toContain(
        `Captain selected the original task as the answer for /flow. Questions: ${JSON.stringify(question)}. Answer: ${JSON.stringify('original flow request')}. The answer did not reach the player, and the restored run no longer holds its question.`,
      );
      // recovery-3: no retry is offered while the question stands.
      expect(reply).not.toContain('▸ Retry');
      expect(reply.endsWith('\n\n✕ runtime-defect\n▸ Stop /flow\n▸ Investigate /flow')).toBe(true);
      expect(h.controller.listRuntimeActions()).toEqual([]);
      // Boss asks for the retry anyway: refused, no player called.
      h.decide('{"action":"recover"}');
      h.order.length = 0;
      const refused = await h.controller.recover('Retry the step.');
      expect(refused.snapshot.journal.filter(({ kind }: any) => kind === 'outcome').at(-1).payload)
        .toEqual({
          facts: ['Rejected: /flow offers no recovery preparation.'],
          delivery: {
            rootSessionId: asked.snapshot.frames[0].sessionId,
            command: '/flow',
            complete: false,
            milestones: [],
            commits: [{
              oid: h.git('rev-parse', 'HEAD'),
              standing: 'made',
              branch: h.git('rev-parse', '--abbrev-ref', 'HEAD'),
            }],
          },
        });
      expect(refused.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(h.order).not.toContain('player');
      expect(h.preparations).toHaveLength(0);
      expect(h.players).toHaveLength(2);
      // A host selecting the step's retry directly is refused too.
      for (const action of ['retry:START', 'retry:step']) {
        await expect(h.controller.submitRuntimeAction(action)).rejects.toThrow();
      }
      expect(h.players).toHaveLength(2);
      expect((await h.controller.read()).effectLedger.logicalOperations[0].pendingQuestion.question).toBe(question);
      // Stopping the run leads forward, no player called.
      h.decide('{"action":"dismiss"}');
      h.order.length = 0;
      const stopped = await h.controller.handleBossTurn('Give up on flow.');
      expect(stopped.state).toBe('settled');
      expect(stopped.snapshot.mode).toBe('chat');
      expect(h.order).toEqual(['decision', 'closing']);
      expect(h.players).toHaveLength(2);
    } finally { await h.dispose(); }
  }, 30_000);

  it('reports the automatic answer without that statement where the process was lost after the host\'s ledger took the answer\'s exchange and consumed the bound question (recovery-27; automatic-answer window)', async () => {
    const h = await deferredScenario('answered-after');
    try {
      h.check('{"instructionIndex":0}');
      h.arm();
      await expect(h.controller.handleBossTurn('/flow original flow request')).rejects.toThrow();
      expect(h.players).toHaveLength(1);
      const lost = await h.controller.read();
      expect(lost.state).toBe('uncertain');
      expect(lost.uncertain.progress.steps.map(({ kind }: any) => kind)).toEqual(['player', 'answer']);
      expect(lost.effectLedger.boundaries.map(({ callId }: any) => callId)).toEqual(['player-1', 'player-2']);
      expect(lost.effectLedger.logicalOperations[0].pendingQuestion).toBeUndefined();
      const id = h.controller.sessionId;
      await h.controller.dispose();
      h.revive();
      h.check('{"instructionIndex":null}');
      h.controller = await openSessionHost({ ...h.options, mode: 'retry', sessionId: id });
      const restored = await h.controller.recover();
      expect(restored.state).toBe('settled');
      expect(h.players).toHaveLength(1);
      const answer = `Captain selected the original task as the answer for /flow. Questions: ${JSON.stringify(ASKED)}. Answer: ${JSON.stringify('original flow request')}.`;
      expect(replyOf(restored).split('\n\n')).toContain(answer);
      expect(replyOf(restored)).not.toContain('did not reach the player');
      expect(replyOf(restored)).toContain('accepted for delivery');
    } finally { await h.dispose(); }
  }, 30_000);
});

// playbook-runtime-73, recovery-18: the host's ledger starts the continuation
// of Boss's answer to a `deferred` question before the answer's exchange saves
// its own position. Where that save fails no player is called, and the turn
// ends as a failure instead of waiting on the call.
it('ends the turn where the answer to a deferred question cannot save its exchange\'s position, and a retry continues the call', async () => {
  const ASK = 'Boss question: Which synthetic local destination should this task use?';
  const ANSWER = 'Use the exact approved synthetic destination.';
  const dir = await mkdtemp(join(tmpdir(), 'captain-deferred-save-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const coder: string[] = [];
  let failSave = false;
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string, options?: { model?: string }) {
      let result: string;
      if (prompt.includes('Check whether existing instructions already answer')) result = '{"instructionIndex":null}';
      else if (prompt.includes('Select exactly one action from the closed set')) result = '{"action":"deliver"}';
      else if (prompt.includes('An action just settled')) result = 'The work has stopped.';
      else if (prompt.includes('Classify the following Boss message')) result = '{"type":"BOSS_REPLY"}';
      else if (prompt.includes('This is hidden control work.')) result = '{"guard":"needsBossReply"}';
      else if (options?.model === 'synthetic-coder') { coder.push(prompt); result = ASK; }
      else throw new Error(`Unexpected scripted call: ${prompt.slice(0, 80)}`);
      yield createEvent('done', this.agent, {
        status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1,
      }, 'test-session');
    }
  }
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  const configPath = join(dir, 'config.yaml');
  await writeFile(configPath, 'captain: { adapter: claude, model: synthetic-captain }\nplayers:\n  dev.coder: { adapter: claude, model: synthetic-coder }\n  dev.reviewer: { adapter: claude, model: synthetic-reviewer }\nplaybooks:\n  code: { from: "@sublang/playbook/code/registry", roles: { coder: dev.coder } }\n  review: { from: "@sublang/playbook/review/registry", roles: { coder: dev.coder, reviewer: dev.reviewer } }\n');
  await writeFile(join(dir, '.gitignore'), 'sessions/\n');
  git('add', 'config.yaml', '.gitignore');
  git('commit', '-qm', 'config');
  const loadModule = async (specifier: string) => ({ default: specifier.includes('/code/') ? code : review });
  const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
  const wrappedStore = {
    ...store,
    async acquire(id: string) {
      const lease = await store.acquire(id);
      return {
        ...lease,
        async recordProgress(change: any) {
          // The exchange's own position save: a position with no step, the
          // ledger in it already holding the continuation's boundary.
          if (failSave && !change.step && change.snapshot?.effectLedger.boundaries.length === 2) {
            failSave = false;
            throw new Error('progress store failed');
          }
          await lease.recordProgress(change);
        },
      };
    },
  };
  const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
  const controller = await openSessionHost({
    store: wrappedStore, config, loadModule, cwd: dir,
    adapterImports: { claude: async () => Adapter } as never,
    mode: 'new',
  });
  try {
    const asked = await controller.handleBossTurn('/code inspect the synthetic direct task and ask its owner destination');
    expect(asked.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
    const [bound] = asked.effectLedger.logicalOperations;
    expect(bound.pendingQuestion.question).toBe(ASK);

    failSave = true;
    await expect(controller.handleBossTurn(ANSWER)).rejects.toBe('Progress could not be saved; no further work will start');
    expect(failSave).toBe(false);
    expect(coder).toHaveLength(1);
    const stopped = await controller.read();
    expect(stopped.state).toBe('settled');
    expect(stopped.snapshot.frames[0].runtime.state.stateId).toBe('failed');
    expect(stopped.snapshot.lastError).toMatchObject({ message: 'progress store failed' });
    // The continuation's boundary has its receipt, and the call is open
    // under its operation, bound again and waiting on no question.
    expect(stopped.effectLedger.boundaries.map((boundary: any) => boundary.physicalReceipt?.classification)).toEqual(['unchanged', 'unchanged']);
    const { pendingQuestion: _answered, ...open } = bound;
    expect(stopped.effectLedger.logicalOperations).toEqual([
      { ...open, boundaryIds: stopped.effectLedger.boundaries.map((boundary: any) => boundary.boundaryId) },
    ]);
    expect(controller.listRuntimeActions().map(({ id }) => id)).toEqual(['retry:START_CODE']);

    // The retry is the call's next exchange, Boss's answer carried in it.
    const continued = await controller.submitRuntimeAction('retry:START_CODE');
    expect(coder).toHaveLength(2);
    expect(coder[1]).toContain(`Boss ⟶\n${ANSWER}`);
    expect(continued.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
    expect(continued.effectLedger.logicalOperations).toHaveLength(1);
    expect(continued.effectLedger.logicalOperations[0]).toMatchObject({
      operationId: bound.operationId,
      originalBaseline: bound.originalBaseline,
      pendingQuestion: bound.pendingQuestion,
    });
    expect(continued.effectLedger.logicalOperations[0].boundaryIds).toHaveLength(3);
  } finally {
    await controller.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);

// playbook-runtime-73, recovery-18: the position Boss's answer to a `deferred`
// question starts from is saved before the host's ledger takes the
// continuation's boundary. Where that save fails nothing reaches the host:
// the question stays bound and Boss can answer it again.
it('ends the turn where the position saved before the answer to a deferred question reaches its host fails, the question still bound for Boss to answer again', async () => {
  const ASK = 'Boss question: Which synthetic local destination should this task use?';
  const ANSWER = 'Use the exact approved synthetic destination.';
  const dir = await mkdtemp(join(tmpdir(), 'captain-deferred-early-save-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  const coder: string[] = [];
  let failSave = false;
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string, options?: { model?: string }) {
      let result: string;
      if (prompt.includes('Check whether existing instructions already answer')) result = '{"instructionIndex":null}';
      else if (prompt.includes('Select exactly one action from the closed set')) result = '{"action":"deliver"}';
      else if (prompt.includes('An action just settled')) result = 'The work has stopped.';
      else if (prompt.includes('Classify the following Boss message')) result = '{"type":"BOSS_REPLY"}';
      else if (prompt.includes('This is hidden control work.')) result = '{"guard":"needsBossReply"}';
      else if (options?.model === 'synthetic-coder') { coder.push(prompt); result = ASK; }
      else throw new Error(`Unexpected scripted call: ${prompt.slice(0, 80)}`);
      yield createEvent('done', this.agent, {
        status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1,
      }, 'test-session');
    }
  }
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  const configPath = join(dir, 'config.yaml');
  await writeFile(configPath, 'captain: { adapter: claude, model: synthetic-captain }\nplayers:\n  dev.coder: { adapter: claude, model: synthetic-coder }\n  dev.reviewer: { adapter: claude, model: synthetic-reviewer }\nplaybooks:\n  code: { from: "@sublang/playbook/code/registry", roles: { coder: dev.coder } }\n  review: { from: "@sublang/playbook/review/registry", roles: { coder: dev.coder, reviewer: dev.reviewer } }\n');
  await writeFile(join(dir, '.gitignore'), 'sessions/\n');
  git('add', 'config.yaml', '.gitignore');
  git('commit', '-qm', 'config');
  const loadModule = async (specifier: string) => ({ default: specifier.includes('/code/') ? code : review });
  const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
  const wrappedStore = {
    ...store,
    async acquire(id: string) {
      const lease = await store.acquire(id);
      return {
        ...lease,
        async recordProgress(change: any) {
          // The position saved before the host is asked to continue: one
          // with no step, its ledger holding only the asking exchange's
          // boundary.
          if (failSave && !change.step && change.snapshot?.effectLedger.boundaries.length === 1) {
            failSave = false;
            throw new Error('progress store failed');
          }
          await lease.recordProgress(change);
        },
      };
    },
  };
  const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
  const controller = await openSessionHost({
    store: wrappedStore, config, loadModule, cwd: dir,
    adapterImports: { claude: async () => Adapter } as never,
    mode: 'new',
  });
  try {
    const asked = await controller.handleBossTurn('/code inspect the synthetic direct task and ask its owner destination');
    expect(asked.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
    const ledgerAsked = asked.effectLedger;
    expect(ledgerAsked.logicalOperations[0].pendingQuestion.question).toBe(ASK);

    failSave = true;
    // Observed: the store's own error reaches Boss, not the host's
    // "Progress could not be saved" notice the exchange's own save gives.
    await expect(controller.handleBossTurn(ANSWER)).rejects.toThrow('progress store failed');
    expect(failSave).toBe(false);
    expect(coder).toHaveLength(1);
    const stopped = await controller.read();
    expect(stopped.state).toBe('settled');
    // Nothing reached the host: the frame still waits on the question, its
    // operation bound to it with the asking exchange's boundary alone.
    expect(stopped.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
    expect(stopped.snapshot.lastError).toBeUndefined();
    expect(stopped.effectLedger).toEqual(ledgerAsked);
    expect(controller.listRuntimeActions().map(({ id }) => id)).toEqual(['jump:firstPhase']);

    // Boss answers again: the call's next exchange carries the answer.
    const again = await controller.handleBossTurn(ANSWER);
    expect(coder).toHaveLength(2);
    expect(coder[1]).toContain(`Boss ⟶\n${ANSWER}`);
    // The scripted coder asks again, on the same operation.
    expect(again.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
    expect(again.effectLedger.logicalOperations).toHaveLength(1);
    expect(again.effectLedger.logicalOperations[0]).toMatchObject({
      operationId: ledgerAsked.logicalOperations[0].operationId,
      pendingQuestion: ledgerAsked.logicalOperations[0].pendingQuestion,
    });
    expect(again.effectLedger.logicalOperations[0].boundaryIds).toHaveLength(2);
  } finally {
    await controller.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
