// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import { assign, createMachine } from 'xstate';
import { expect, it } from 'vitest';
import { createXStatePlaybookRuntime } from '../../../src/xstate-runtime.js';
import { _internal } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
import { openSessionHost } from './session-host.js';
import { executionConfigFromPlan } from './bin/run.js';
import { loadLaunchPlan } from './bin/launch-config.js';

const { INVESTIGATION_INSTRUCTION } = _internal;
const DIAGNOSIS = 'The step stopped because a local prerequisite is missing; install it, then retry.';
const meta = (stateId: string) => ({ playbook: { stateId, description: stateId } });

// One playbook whose only step fails into a parked failure.
function flow() {
  const factory = createXStatePlaybookRuntime(
    createMachine({
      initial: 'ready',
      context: { task: '' },
      states: {
        ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: { target: 'work', actions: assign({ task: ({ event }) => event.text }) } } },
        work: {
          meta: { playbook: { stateId: 'work', description: 'Do the work', role: 'worker' } },
          tags: ['playbook.busy'],
          invoke: {
            src: 'player',
            input: ({ context }) => ({ stateId: 'work', sourceItem: 'FLOW-1', role: 'worker', prompt: `flow work: ${context.task}`, result: { done: 'Work complete.' } }),
            onDone: 'done',
            onError: 'failed',
          },
        },
        failed: { meta: meta('failed'), tags: ['playbook.parked'], on: { START: 'work' } },
        done: { meta: meta('done'), type: 'final' },
      },
    }),
    {
      label: 'flow',
      compat: { artifactSchema: 3, runtimeAbi: 1 },
      snapshotOptions: () => ({}),
      unfinishedFinalStateIds: new Set<string>(),
      entryEvent: { type: 'START', textField: 'text' },
      roleStates: { work: { role: 'worker', label: 'Do the work' } },
      outcomeAuthority: { governedPlayerStates: { work: { done: { fields: {}, repositoryDisposition: 'unchanged' } } } },
    },
  );
  return {
    id: 'flow', command: 'flow', intent: 'flow task', artifactSchema: 3,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: ['worker'], concurrentRoleSets: [],
    validateOptions: (options: unknown) => options ?? {},
    createRuntime: (configuredOptions: unknown, hostCapabilities: any) => factory({ configuredOptions, hostCapabilities }),
  };
}

// recovery-18, troubleshooting-9: an investigation is saved before it starts
// and again with its result; a process lost in between restores and reports
// it, and nothing runs it again.
it.each(['before-result', 'after-result'] as const)(
  'restores and reports an investigation lost %s without running it again',
  async (loss) => {
    const dir = await mkdtemp(join(tmpdir(), 'captain-investigation-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
    let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
    let crashed = false;
    const investigations: string[] = [];
    const players: string[] = [];
    const steps: any[] = [];
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string) {
        let result: string;
        if (prompt.startsWith(INVESTIGATION_INSTRUCTION[0]!)) {
          investigations.push(prompt);
          result = DIAGNOSIS;
        } else if (prompt.includes('You are Captain preparing an interrupted playbook')) {
          result = JSON.stringify({ status: 'blocked', summary: 'Waiting for Boss.' });
        } else if (prompt.includes('Select exactly one action from the closed set')) {
          const id = /^- (investigate:\d+):/m.exec(prompt)?.[1];
          result = prompt.includes('[Boss message]\nWhy did it stop?') && id !== undefined
            ? JSON.stringify({ action: 'runtime', actionId: id })
            : JSON.stringify({ action: 'respond', text: 'It is stopped.' });
        } else if (prompt.includes('An action just settled')) {
          result = 'The investigation is reported.';
        } else if (prompt.includes('This is hidden control work.')) {
          result = '{"guard":"done"}';
        } else {
          players.push(prompt);
          throw new Error('missing local prerequisite');
        }
        yield createEvent('done', this.agent, {
          status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1,
        }, 'test-session');
      }
    }
    try {
      git('init', '-q');
      git('config', 'user.name', 'Test');
      git('config', 'user.email', 'test@example.invalid');
      git('config', 'commit.gpgsign', 'false');
      const configPath = join(dir, 'config.yaml');
      await writeFile(configPath, 'captain: { adapter: claude, model: fixture-model }\nplayers:\n  root.worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: root.worker } }\n');
      await writeFile(join(dir, '.gitignore'), 'sessions/\n');
      git('add', 'config.yaml', '.gitignore');
      git('commit', '-qm', 'baseline');
      const loadModule = async () => ({ default: flow() });
      const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
      const wrappedStore = {
        ...store,
        async acquire(id: string) {
          const lease = await store.acquire(id);
          return {
            ...lease,
            readStream: lease.readStream?.bind(lease),
            async recordProgress(change: any) {
              if (crashed) throw new Error('process lost');
              await lease.recordProgress(change);
              if (change.step?.kind !== 'investigation') return;
              steps.push(structuredClone(change.step));
              if ((loss === 'before-result') === (change.step.result === undefined)) {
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
      const options = { store: wrappedStore, config, loadModule, cwd: dir, adapterImports: { claude: async () => Adapter } as never };
      controller = await openSessionHost({ ...options, mode: 'new' });
      const first = await controller.handleBossTurn('/flow original flow request');
      expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');

      await expect(controller.handleBossTurn('Why did it stop?')).rejects.toThrow();
      // Lost once its start is saved, the call never ran; lost once its
      // result is saved, it ran once.
      const ran = loss === 'before-result' ? 0 : 1;
      expect(investigations).toHaveLength(ran);
      const lost = await controller.read();
      expect(lost.state).toBe('uncertain');
      expect(lost.uncertain.progress.steps.filter(({ kind }: any) => kind === 'investigation'))
        .toEqual([loss === 'before-result' ? steps[0] : steps[1]]);
      const id = controller.sessionId;
      await controller.dispose();
      crashed = false;

      controller = await openSessionHost({ ...options, mode: 'retry', sessionId: id });
      const restored = await controller.recover();
      expect(restored.state).toBe('settled');
      const reply = restored.snapshot.journal.filter(({ kind }: any) => kind === 'reply').at(-1).payload;
      expect(reply).toContain(loss === 'before-result'
        ? 'Captain started an investigation of the /flow run; no diagnosis was saved, and it was not repeated. Nothing of the run changed.'
        : `Captain's investigation of the /flow run found: ${DIAGNOSIS}`);
      // Nothing ran again: no second investigation and no player call, and
      // the run is still parked at its failure.
      expect(investigations).toHaveLength(ran);
      expect(players).toHaveLength(1);
      expect(restored.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
    } finally {
      await controller?.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  },
  30_000,
);

// troubleshooting-20 (verifying troubleshooting-10): a diagnosis saved with its
// step whose turn a lost process never settled enters the recovery history
// where the restored session reports it, so the next investigation of the same
// run is given it among the earlier diagnoses.
it('gives the next investigation the diagnosis a restored session reported after its turn was lost', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'captain-investigation-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
  let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
  let crashed = false;
  let armed = true;
  const investigations: string[] = [];
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string) {
      let result: string;
      if (prompt.startsWith(INVESTIGATION_INSTRUCTION[0]!)) {
        investigations.push(prompt);
        result = DIAGNOSIS;
      } else if (prompt.includes('You are Captain preparing an interrupted playbook')) {
        result = JSON.stringify({ status: 'blocked', summary: 'Waiting for Boss.' });
      } else if (prompt.includes('Select exactly one action from the closed set')) {
        const id = /^- (investigate:\d+):/m.exec(prompt)?.[1];
        result = prompt.includes('[Boss message]\nWhy did it stop?') && id !== undefined
          ? JSON.stringify({ action: 'runtime', actionId: id })
          : JSON.stringify({ action: 'respond', text: 'It is stopped.' });
      } else if (prompt.includes('An action just settled')) {
        result = 'The investigation is reported.';
      } else if (prompt.includes('This is hidden control work.')) {
        result = '{"guard":"done"}';
      } else {
        throw new Error('missing local prerequisite');
      }
      yield createEvent('done', this.agent, {
        status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1,
      }, 'test-session');
    }
  }
  try {
    git('init', '-q');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    const configPath = join(dir, 'config.yaml');
    await writeFile(configPath, 'captain: { adapter: claude, model: fixture-model }\nplayers:\n  root.worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: root.worker } }\n');
    await writeFile(join(dir, '.gitignore'), 'sessions/\n');
    git('add', 'config.yaml', '.gitignore');
    git('commit', '-qm', 'baseline');
    const loadModule = async () => ({ default: flow() });
    const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
    const wrappedStore = {
      ...store,
      async acquire(id: string) {
        const lease = await store.acquire(id);
        return {
          ...lease,
          readStream: lease.readStream?.bind(lease),
          async recordProgress(change: any) {
            if (crashed) throw new Error('process lost');
            await lease.recordProgress(change);
            // The process is lost once, after the first diagnosis is saved.
            if (armed && change.step?.kind === 'investigation' && change.step.result !== undefined) {
              crashed = true;
              armed = false;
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
    const options = { store: wrappedStore, config, loadModule, cwd: dir, adapterImports: { claude: async () => Adapter } as never };
    controller = await openSessionHost({ ...options, mode: 'new' });
    await controller.handleBossTurn('/flow original flow request');
    await expect(controller.handleBossTurn('Why did it stop?')).rejects.toThrow();
    const id = controller.sessionId;
    await controller.dispose();
    crashed = false;

    controller = await openSessionHost({ ...options, mode: 'retry', sessionId: id });
    const restored = await controller.recover();
    expect(restored.state).toBe('settled');
    expect(restored.snapshot.journal.filter(({ kind }: any) => kind === 'reply').at(-1).payload)
      .toContain(`Captain's investigation of the /flow run found: ${DIAGNOSIS}`);

    await controller.handleBossTurn('Why did it stop?');
    expect(investigations).toHaveLength(2);
    const earlier = /\[Earlier diagnoses\]\n[^\n]*/.exec(investigations[1]!)?.[0];
    expect(earlier).toBe(`[Earlier diagnoses]\n1. ${JSON.stringify(DIAGNOSIS)}`);
  } finally {
    await controller?.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
