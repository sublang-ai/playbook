// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import { expect, it } from 'vitest';
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import type { PlaybookSession } from '../../../src/runtime.js';
import type { PlaybookCaptainRegistryEntry } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
import { executionConfigFromPlan, loadLaunchPlan, openSessionHost } from './session-host.js';

const meta = (stateId: string) => ({ playbook: { stateId, description: stateId } });
const factory = createXStatePlaybookRuntime<Record<string, never>, object>(createMachine({
  initial: 'ready',
  context: { task: '' },
  states: {
    ready: {
      meta: meta('ready'), tags: ['playbook.parked'],
      on: { START: { target: 'work', actions: assign({ task: ({ event }) => event.text }) } },
    },
    work: {
      meta: { playbook: { stateId: 'work', description: 'Complete the task', role: 'worker' } },
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }) => ({
          stateId: 'work', sourceItem: 'FLOW-1', role: 'worker', prompt: `work: ${context.task}`,
          result: { committed: 'The work is committed.', unchanged: 'Nothing needed changing.' },
        }),
        onDone: 'done', onError: 'failed',
      },
    },
    failed: { meta: meta('failed'), tags: ['playbook.parked'] },
    done: { meta: meta('done'), type: 'final' },
  },
}), {
  label: 'flow', compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}), unfinishedFinalStateIds: [],
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: { work: { role: 'worker', label: 'Complete the task' } },
  outcomeAuthority: { governedPlayerStates: { work: {
    committed: { fields: {} },
    unchanged: { fields: {} },
  } } },
});
const backgroundTasks = [{ kind: 'shell', description: 'npm test' }];
const flow = {
  id: 'flow', command: 'flow', intent: 'Complete a task', artifactSchema: 4,
  runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
  requiredRoleIds: ['worker'], concurrentRoleSets: [], validateOptions: () => ({}),
  // The player's runtime reports work its turn left running.
  createRuntime: () => {
    const runtime = factory({});
    const reporting = (session: PlaybookSession): PlaybookSession => ({ ...session, ports: { ...session.ports,
      callPlayer: async (...call) => ({ ...await session.ports.callPlayer(...call), backgroundTasks }) } });
    return {
      ...runtime,
      init: (session) => runtime.init(reporting(session)),
      restore: (session, snapshot) => runtime.restore!(reporting(session), snapshot),
    };
  },
} satisfies PlaybookCaptainRegistryEntry;

// recovery-11: a reply outlives its failed judgment, the settlement of its
// turn and the process, and is judged again from the session's own record. The
// long reply takes the manifest past its 8 MiB bound. Where the process is
// lost while the judge runs, the step alone holds the reply.
it.each([
  { name: 'changed files', changes: true, reply: 'The work is committed.' },
  { name: 'an unchanged folder', changes: false, reply: 'Nothing needed changing.' },
  { name: 'a reply longer than a session file may be', changes: true, reply: `The work is committed.${' Detail.'.repeat(1_050_000)}` },
  { name: 'a process lost while the judge ran', changes: true, reply: 'The work is committed.', lost: true },
])('judges a saved reply after its session reopened, with one player call in all ($name)', async ({ changes, reply, lost }) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'saved-reply-')));
  const hosts: Array<Awaited<ReturnType<typeof openSessionHost>>> = [];
  try {
    const cwd = join(dir, 'workspace');
    await mkdir(cwd);
    const userConfigPath = join(dir, 'config.yaml');
    await writeFile(userConfigPath, `
captain: { adapter: claude, model: test-captain }
players:
  crew: { adapter: claude, model: test-worker }
playbooks:
  flow: { from: 'test:flow', roles: { worker: crew } }
`);
    const loadModule = async () => ({ default: flow });
    const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath, loadModule }));
    let judgment = 'not a judgment';
    let players = 0;
    const judged: string[] = [];
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string) {
        let result;
        if (prompt.includes('hidden-control judge')) {
          judged.push(prompt);
          result = judgment;
        } else if (prompt.includes('You are Captain preparing an interrupted playbook')) {
          result = '{"status":"blocked","summary":"The judge is unavailable."}';
        } else if (prompt.includes('An action just settled')) {
          result = 'The step is waiting.';
        } else {
          expect(prompt).toContain('work: ');
          players += 1;
          if (changes) await writeFile(join(cwd, 'work.txt'), 'Work');
          result = reply;
        }
        yield createEvent('done', this.agent, {
          status: 'success', result, resumeToken: 'fixture', usage: { toolUses: 0 }, durationMs: 1,
        }, 'fixture');
      }
    }
    // Each host reads the session's files through a store of its own.
    const open = async (options: Pick<Parameters<typeof openSessionHost>[0], 'mode' | 'sessionId'>) => {
      const files = createSessionStore({ sessionsDir: join(dir, 'sessions') });
      const store = !lost || options.mode !== 'new' ? files : { ...files, async acquire(id: string) {
        const lease = await files.acquire(id);
        const alive = () => { if (judged.length > 0) throw new Error('The process is lost.'); };
        return {
          ...lease,
          async recordProgress(change: Parameters<typeof lease.recordProgress>[0]) {
            alive();
            const save = (tasks: typeof backgroundTasks) => lease.recordProgress({ ...change, step: { ...change.step!, backgroundTasks: tasks } });
            if (change.step?.reply === undefined) return lease.recordProgress(change);
            await expect(save([])).rejects.toThrow('backgroundTasks must be a non-empty array');
            await lease.recordProgress(change);
            await expect(save([{ kind: 'shell', description: 'another' }])).rejects.toThrow(/saved step cannot be replaced/i);
          },
          async settle(input: Parameters<typeof lease.settle>[0]) { alive(); return lease.settle(input); },
        };
      } };
      const host = await openSessionHost({
        store,
        config, cwd, loadModule, adapterImports: { claude: async () => Adapter }, ...options,
      });
      hosts.push(host);
      return host;
    };

    const live = await open({ mode: 'new' });
    const { sessionId } = live;
    if (lost) await expect(live.handleBossTurn('/flow Do the work')).rejects.toThrow();
    else await live.handleBossTurn('/flow Do the work');
    await live.dispose();
    expect(players).toBe(1);
    const attempts = judged.length;
    expect(attempts).toBeGreaterThan(0);

    if (lost) {
      const recovering = await open({ mode: 'recover', sessionId });
      const { snapshot, steps } = (await recovering.read())!.uncertain!.progress!;
      expect(steps.at(-1)).toMatchObject({ reply, backgroundTasks });
      expect(snapshot!.frames!.at(-1)!.runtime.recoveryCheckpoint).not.toHaveProperty('reply');
      await recovering.recover();
      await recovering.dispose();
    }
    const reopened = await open({ mode: 'continue', sessionId });
    const settled = (await reopened.read())!;
    expect(settled.state).toBe('settled');
    const checkpoint = settled.snapshot!.frames!.at(-1)!.runtime.recoveryCheckpoint!;
    expect(checkpoint.reply === reply).toBe(true);
    expect(checkpoint.backgroundTasks).toEqual(backgroundTasks);
    expect(checkpoint).not.toHaveProperty('result');
    expect(judged).toHaveLength(attempts);

    judgment = JSON.stringify({ guard: changes ? 'committed' : 'unchanged' });
    const done = await reopened.submitRuntimeAction('retry:adjudication');
    expect(done).toMatchObject({ state: 'settled', snapshot: { mode: 'chat', lastSettlementStatus: 'ok' } });
    expect(judged).toHaveLength(attempts + 1);
    expect(judged.at(-1)!.includes(reply)).toBe(true);
    expect(judged.at(-1)!.includes('left running:\n- shell: npm test')).toBe(true);
    expect(players).toBe(1);
    expect(await readdir(cwd)).toEqual(changes ? ['work.txt'] : []);
  } finally {
    await Promise.all(hosts.map((host) => host.dispose()));
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);
