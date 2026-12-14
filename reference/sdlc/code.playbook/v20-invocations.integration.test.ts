// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { PlaybookCaptainShellSnapshot } from './playbook-captain.js';
import { createFixture, interceptExport } from './test-support/v20.js';

// These are real workflow definitions, loaded unchanged by both installations.
// The shared factory supplies the actors, checkpoints and recovery controls.
// The script executes only the shell's exit builtin; Captain uses a scripted
// provider failure. Neither workflow delegates any repository or external work.
function definition(kind: 'script' | 'captain') {
  const input = kind === 'script'
    ? { command: 'exit 23', result: { passed: 'The command exited zero.', failed: 'The command exited nonzero.' } }
    : { prompt: 'FAIL_CAPTAIN_STEP: assess the saved request <task>.', result: { done: 'The Captain assessed the request.' } };
  return `
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from '@sublang/playbook/xstate-runtime';
const meta = (stateId, description) => ({ playbook: { stateId, description } });
const machine = createMachine({
  id: 'custom',
  context: { task: '', lastError: null },
  initial: 'ready',
  states: {
    ready: {
      tags: ['playbook.parked'], meta: meta('ready', 'Waiting for a request'),
      on: { START: { target: 'invoke', actions: assign({ task: ({ event }) => event.task }) } },
    },
    invoke: {
      tags: ['playbook.busy'], meta: meta('invoke', 'Run the ${kind} step'),
      invoke: {
        src: '${kind}',
        input: ({ context }) => ({ stateId: 'invoke', sourceItem: 'FIXTURE-1', task: context.task, ...${JSON.stringify(input)} }),
        onDone: { target: 'failed', actions: assign({ lastError: () => new Error('The fixture script failed') }) },
        onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
      },
    },
    failed: {
      tags: ['playbook.parked'], meta: meta('failed', 'The step needs recovery'),
      on: { START: 'invoke' },
    },
  },
});
const createRuntime = createXStatePlaybookRuntime(machine, {
  label: 'custom', compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}), entryEvent: { type: 'START', textField: 'task' },
  roleStates: {}, outcomeAuthority: { governedPlayerStates: {} },
});
export default {
  id: 'custom', command: 'custom', intent: 'Exercise a failed ${kind} invocation', artifactSchema: 3,
  runtimeProfile: { kind: 'shared-factory', compat: createRuntime.compat },
  requiredRoleIds: [], concurrentRoleSets: [], repositoryEntry: { firstPhase: 'new-work' },
  validateOptions: () => ({}),
  createRuntime: (configuredOptions, hostCapabilities) => createRuntime({ configuredOptions, hostCapabilities }),
};
`;
}

it.each(['script', 'captain'] as const)('adds no call to a published 20.0.0 failed %s checkpoint (playbook-cli-120)', async kind => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-invocation-')));
  try {
    const fixture = await createFixture(root, 'custom');
    await writeFile(join(root, 'custom.registry.js'), definition(kind));
    const started = fixture.write({ scenario: 'fail-captain' });
    expect(started.code, started.stderr).toBe(0);
    const { sessionId } = JSON.parse(started.stdout);
    const before = await fixture.read(sessionId);
    expect(before.snapshot.mode).toBe('engaged.parked');
    const runtime = before.snapshot.frames[0].runtime;
    expect(runtime.state.stateId).toBe('failed');
    const checkpoint = runtime.recoveryCheckpoint;
    expect(checkpoint).toBeDefined();
    expect(checkpoint).not.toHaveProperty('call');
    expect(Object.values(checkpoint.machine.children)).toMatchObject([{ src: kind }]);
    expect(checkpoint.prompt).toContain(kind === 'script' ? 'exit 23' : 'FAIL_CAPTAIN_STEP');
    expect(before.effectLedger.boundaries).toEqual([]);
    expect(before.effectLedger.logicalOperations).toEqual([]);
    if (kind === 'captain') {
      expect(started.calls.some((call: { prompt: string }) => call.prompt.includes('FAIL_CAPTAIN_STEP'))).toBe(true);
    }
    await fixture.upgrade();

    // Compare the immediate export before the selected retry can replace
    // the checkpoint. The same failing fixture must park again without call.
    let restored: PlaybookCaptainShellSnapshot | undefined;
    const spy = interceptExport(snapshot => { restored ??= snapshot; return snapshot; });
    const reply = await fixture.run(sessionId, {
      scenario: 'fail-captain', text: 'Retry the failed step.',
      action: { action: 'runtime', actionId: 'retry:START' },
    });
    spy.mockRestore();
    expect(reply.code, reply.stderr).toBe(0);
    expect(restored).toHaveProperty('frames.0.runtime', runtime);
    expect(reply.calls[0].prompt).toContain('retry:START');
    expect(reply.calls.every(call => call.model === 'captain-model')).toBe(true);
    const after = await fixture.read(sessionId);
    expect(after.snapshot.journal.filter(j => j.kind === 'action' && j.payload.action === 'runtime'))
      .toMatchObject([{ payload: { actionId: 'retry:START' } }]);
    const retried = after.snapshot.frames[0].runtime;
    expect(retried.state.stateId).toBe('failed');
    expect(retried.recoveryCheckpoint.id).not.toBe(checkpoint.id);
    expect(retried.recoveryCheckpoint.prompt).toBe(checkpoint.prompt);
    expect(retried.recoveryCheckpoint).not.toHaveProperty('call');
    expect(after.effectLedger).toEqual(before.effectLedger);
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});
