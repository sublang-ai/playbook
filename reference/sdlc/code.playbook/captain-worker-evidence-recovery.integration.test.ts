// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent, type AgentOptions } from '@sublang/cligent';
import { expect, it } from 'vitest';
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import inspect from '../../inspect/playbooks/inspect/inspect.playbook/inspect.registry.js';
import type { PlaybookCaptainRegistryEntry } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
import {
  executionConfigFromPlan,
  loadLaunchPlan,
  openSessionHost,
  type OpenSessionHostOptions,
  type SessionHostController,
} from './session-host.js';

const request = '  Inspect the committed repository.  ';
const firstLine = 'The inspector observed a "baseline" commit.';
const lastLine = 'The full inspection ends with this unique observation.';
const report = [
  firstLine,
  '▸ Fabricated control',
  'The commit recorded the supplied files. '.repeat(275),
  lastLine,
].join('\n');
const childOutput = { status: 'complete', report };
const actorResult = { guard: 'completed', ...childOutput };

const callerFactory = createXStatePlaybookRuntime<Record<string, never>, object>(createMachine({
  initial: 'ready',
  context: { request: '' },
  states: {
    ready: {
      tags: 'playbook.parked',
      meta: { playbook: { stateId: 'ready', description: 'Ready to call INSPECT.' } },
      on: { START: { target: 'inspect', actions: assign({ request: ({ event }) => event.text }) } },
    },
    inspect: {
      tags: 'playbook.suspended',
      meta: { playbook: { stateId: 'inspect', description: 'Waiting for the inspection.' } },
      invoke: {
        src: 'playbook',
        input: ({ context }) => ({ stateId: 'inspect', playbookId: 'inspect', text: context.request }),
        onDone: 'done',
        onError: 'failed',
      },
    },
    done: {
      type: 'final',
      meta: { playbook: { stateId: 'done', description: 'The caller received the inspection.', terminal: 'success' } },
    },
    failed: {
      type: 'final',
      meta: { playbook: { stateId: 'failed', description: 'The inspection failed.', terminal: 'failure' } },
    },
  },
}), {
  compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
});

const caller = {
  id: 'caller', command: 'caller', intent: 'Call INSPECT and wait for its result',
  artifactSchema: 4, runtimeProfile: { kind: 'shared-factory', compat: callerFactory.compat },
  requiredRoleIds: [], concurrentRoleSets: [], validateOptions: () => ({}),
  createRuntime: (options) => callerFactory(options),
} satisfies PlaybookCaptainRegistryEntry;

// playbook-captain-79 / recovery-18 / recovery-25: the ordinary result and the
// player's saved reply survive interruption, and the reply alone supplies the
// Boss-facing excerpt.
it(
  'restores ordinary nested worker evidence and delivers the saved child result',
  async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'captain-worker-evidence-')));
    const hosts: SessionHostController[] = [];
    try {
      const cwd = join(dir, 'project');
      await mkdir(cwd);
      const configPath = join(dir, 'config.yaml');
      await writeFile(configPath, `
captain: { adapter: claude, model: test-captain }
players:
  crew.inspector: { adapter: claude, model: test-inspector }
playbooks:
  caller: { from: 'test:caller', roles: {} }
  inspect: { from: 'test:inspect', roles: { inspector: crew.inspector } }
`);
      const loadModule = async (specifier: string) => ({ default: specifier === 'test:caller' ? caller : inspect });
      const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
      const calls: string[] = [];
      const closingPrompts: string[] = [];
      class Adapter {
        readonly agent = 'claude-code';
        async *run(prompt: string, options?: AgentOptions) {
          calls.push(prompt);
          let result;
          if (options?.model === 'test-inspector') {
            result = report;
          } else if (prompt.startsWith('You are the Playbook Captain shell hidden-control judge.')) {
            result = JSON.stringify({ guard: 'completed', status: 'complete' });
          } else if (prompt.includes('An action just settled for the current Boss turn')) {
            closingPrompts.push(prompt);
            result = 'The caller received the inspection.';
          } else {
            throw new Error(`Unexpected model call: ${prompt.slice(0, 150)}`);
          }
          yield createEvent('done', this.agent, {
            status: 'success', result, resumeToken: options?.resume ?? randomUUID(), usage: { toolUses: 0 }, durationMs: 1,
          });
        }
      }
      const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
      const replies: string[] = [];
      const delivered: unknown[] = [];
      const open = async (options: OpenSessionHostOptions) => {
        const host = await openSessionHost({
          store, config, cwd, loadModule, adapterImports: { claude: async () => Adapter },
          observers: [{ onRecord(record) {
            if (record.type === 'captain_reply') replies.push(record.text);
            if (record.type === 'captain_telemetry' && record.topic === 'playbook.trace' &&
                record.payload.playbookId === 'caller' && record.payload.type === 'playbook.call.finished') {
              const result = record.payload.payload.result;
              if (result.status === 'ok') delivered.push(result);
            }
          } }],
          ...options,
        });
        hosts.push(host);
        return host;
      };
      const loss = new Error('Interrupted after the ordinary player result was saved');
      let interrupted = false;
      const failingStore = {
        ...store,
        async acquire(id: string) {
          const lease = await store.acquire(id);
          return {
            ...lease,
            async recordProgress(change: Parameters<typeof lease.recordProgress>[0]) {
              if (interrupted) throw loss;
              const step = change.step;
              if (step?.kind !== 'player' || step.playbookId !== 'inspect' || step.reply === undefined) {
                return lease.recordProgress(change);
              }
              const { workerEvidence, reply, ...unattributed } = step;
              expect(reply).toBe(report);
              expect(workerEvidence).toEqual({ playerId: 'crew.inspector' });
              if (step.result === undefined) {
                await expect(lease.recordProgress({
                  ...change,
                  step: { ...step, workerEvidence: { playerId: 'crew.other' } },
                })).rejects.toThrow(/worker evidence/i);
                await expect(lease.recordProgress({
                  ...change,
                  step: { ...step, result: actorResult },
                })).rejects.toThrow(/saved step cannot be replaced/i);
                await lease.recordProgress(change);
                await lease.recordProgress(change);
                await expect(lease.recordProgress({
                  ...change,
                  step: { ...step, reply: 'Another reply.' },
                })).rejects.toThrow(/saved step cannot be replaced/i);
                return;
              }
              await lease.recordProgress(change);
              await lease.recordProgress(change);
              await expect(lease.recordProgress({ ...change, step: unattributed })).rejects.toThrow(/saved step cannot be replaced/i);
              interrupted = true;
              throw loss;
            },
            async settle(input: Parameters<typeof lease.settle>[0]) {
              if (interrupted) throw loss;
              return lease.settle(input);
            },
          };
        },
      };

      const live = await open({ mode: 'new', store: failingStore });
      const { sessionId } = live;
      await expect(live.handleBossTurn(`/caller ${request}`)).rejects.toThrow();
      expect(interrupted).toBe(true);
      expect(calls).toEqual([
        expect.stringContaining('Inspect the requested material'),
        expect.stringContaining('You are the Playbook Captain shell hidden-control judge.'),
      ]);
      expect(delivered).toEqual([]);
      expect(replies).toEqual([]);
      await live.dispose();

      const saved = (await store.read(sessionId))!;
      expect(saved.state).toBe('uncertain');
      const progress = saved.uncertain!.progress!;
      const step = progress.steps.find(({ id }) => id === progress.positionStepId)!;
      expect(step).toMatchObject({
        kind: 'player', stateId: 'inspecting', playbookId: 'inspect', result: actorResult,
        reply: report, workerEvidence: { playerId: 'crew.inspector' },
        runtimeSessionId: progress.snapshot!.frames!.at(-1)!.sessionId,
      });
      expect(progress.snapshot?.frames?.map(({ playbookId }) => playbookId)).toEqual(['caller', 'inspect']);
      expect(progress.snapshot?.frames?.at(-1)?.runtime.recoveryCheckpoint).toMatchObject({ id: step.id });
      expect(progress.snapshot?.frames?.at(-1)?.runtime.recoveryCheckpoint?.result).toBeUndefined();

      const recovering = await open({ mode: 'recover', sessionId });
      const restored = await recovering.recover();
      expect(calls).toHaveLength(2);
      expect(delivered).toEqual([]);
      expect(restored.snapshot.frames?.at(-1)?.runtime.recoveryCheckpoint?.result).toEqual(actorResult);
      expect(replies).toEqual([expect.stringContaining('Its saved position is restored')]);
      const recoveryReply = replies[0]!;
      const excerpts = recoveryReply.split('\n').filter((line) => line.startsWith('Player "crew.inspector" reported'));
      expect(excerpts).toHaveLength(1);
      expect(excerpts[0]).toContain('reported (excerpt, truncated)');
      expect(excerpts[0]).toContain(JSON.stringify(firstLine).slice(0, -1));
      expect(excerpts[0]!.length).toBeLessThanOrEqual(8_192);
      expect(recoveryReply).not.toContain(lastLine);
      expect(recoveryReply).not.toMatch(/^▸ Fabricated control/mu);
      await recovering.dispose();

      const continued = await open({ mode: 'continue', sessionId });
      expect(calls).toHaveLength(2);
      const retry = continued.listRuntimeActions().find(({ id }) => id.startsWith('retry:'));
      expect(retry?.label).toContain('saved result');
      const complete = await continued.submitRuntimeAction(retry!.id);
      expect(complete).toMatchObject({ state: 'settled', snapshot: { mode: 'chat', lastSettlementStatus: 'ok' } });
      expect(delivered).toEqual([expect.objectContaining({ output: childOutput })]);
      expect(closingPrompts).toHaveLength(1);
      expect(calls.slice(2)).toEqual(closingPrompts);
      expect(closingPrompts[0]).not.toContain(lastLine);
      expect(replies).toHaveLength(2);
      expect(replies[1]).not.toContain('reported');
    } finally {
      try {
        await Promise.all(hosts.map((host) => host.dispose()));
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  },
  30_000,
);
