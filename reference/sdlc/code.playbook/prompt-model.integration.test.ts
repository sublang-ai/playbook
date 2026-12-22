// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent, discoverAgentModels, type AgentOptions } from '@sublang/cligent';
import { assign, createMachine } from 'xstate';
import { expect, it, vi } from 'vitest';
import { createXStatePlaybookRuntime } from '../../../src/xstate-runtime.js';
import { _internal as code } from '../../code/playbooks/code/code.playbook/code.playbook.js';
import { executionConfigFromPlan, loadLaunchPlan, openSessionHost } from './session-host.js';
import { createSessionStore } from './session-store.js';

vi.mock('@sublang/cligent', async importOriginal => ({
  ...await importOriginal<typeof import('@sublang/cligent')>(),
  discoverAgentModels: vi.fn(),
}));

const meta = (stateId: string) => ({ playbook: { stateId, description: stateId } });
// A minimal linked player using CODE's real authored identity-placeholder
// composer, so attribution and the runtime's role line travel the same path.
const factory = createXStatePlaybookRuntime(createMachine({
  initial: 'ready',
  context: { repeat: true },
  states: {
    ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: 'work' } },
    work: {
      meta: { playbook: { stateId: 'work', description: 'Check the task', role: 'coder' } },
      tags: ['playbook.busy'], invoke: {
        src: 'player', input: {
          stateId: 'work', sourceItem: 'FLOW-1', role: 'coder',
          prompt: 'Credit Coder <coder-llm>.', result: { done: 'The check is complete.' },
        },
        onDone: [
          { guard: ({ context }) => context.repeat, target: 'work', reenter: true, actions: assign({ repeat: false }) },
          { target: 'done' },
        ],
        onError: 'failed',
      },
    },
    failed: { meta: meta('failed'), tags: ['playbook.parked'] },
    done: { meta: meta('done'), type: 'final' },
  },
}), {
  label: 'flow', compat: { artifactSchema: 3, runtimeAbi: 1 }, snapshotOptions: () => ({}),
  unfinishedFinalStateIds: [], entryEvent: { type: 'START', textField: 'text' },
  composePlayerPrompt: code.composePlayerPrompt,
  roleStates: { work: { role: 'coder', label: 'Check the task' } },
  outcomeAuthority: { governedPlayerStates: { work: { done: { fields: {}, repositoryDisposition: 'unchanged' } } } },
});
const loadModule = async () => ({ default: {
  id: 'flow', command: 'flow', intent: 'Check a task', artifactSchema: 3,
  runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
  requiredRoleIds: ['coder'], concurrentRoleSets: [], validateOptions: () => ({}),
  createRuntime: (configuredOptions: unknown, hostCapabilities: any) => factory({ configuredOptions, hostCapabilities }),
} });

const alias = { id: 'default', name: 'Default', resolvedModel: 'claude-opus-5-5' };
const configured = { status: 'available', defaultModel: 'claude-fable-5-2', models: [alias] } as const;
const cases: Array<{
  name: string; model?: string; override?: string | false;
  catalog: Awaited<ReturnType<typeof discoverAgentModels>>; expected?: string;
}> = [
  { name: 'explicit model without discovery', model: 'custom-concrete', catalog: { status: 'unavailable', reason: 'unused' }, expected: 'custom-concrete' },
  { name: 'literal default alias', model: 'default', catalog: { ...configured, defaultModel: 'default' }, expected: alias.resolvedModel },
  { name: 'default role override differs from user settings', model: 'other', override: 'default', catalog: configured, expected: alias.resolvedModel },
  { name: 'reset to the off-list configured model', model: 'other', override: false, catalog: configured, expected: configured.defaultModel },
  { name: 'omitted model selects the default alias', catalog: { ...configured, defaultModel: 'default' }, expected: alias.resolvedModel },
  { name: 'default without an alias row', model: 'default', catalog: { ...configured, models: [] }, expected: configured.defaultModel },
  { name: 'unknown default', catalog: { status: 'available', models: [] } },
  { name: 'unavailable discovery', catalog: { status: 'unavailable', reason: 'fixture runtime unavailable' } },
  { name: 'unresolved default alias', model: 'default', catalog: { ...configured, models: [{ id: 'default', name: 'Default' }] } },
];

it.each(cases)('names the running model for $name through the session host', async scenario => {
  const discovery = vi.mocked(discoverAgentModels).mockReset().mockResolvedValue(scenario.catalog);
  const dir = await mkdtemp(join(tmpdir(), 'prompt-model-'));
  let controller: Awaited<ReturnType<typeof openSessionHost>> | undefined;
  const calls: Array<{ prompt: string; options?: AgentOptions }> = [];
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string, options?: AgentOptions) {
      calls.push({ prompt, options });
      const result = prompt.includes('hidden-control judge') ? '{"guard":"done"}' : 'The check is complete.';
      yield createEvent('done', this.agent, { status: 'success', result, resumeToken: 'fixture', usage: { toolUses: 0 }, durationMs: 1 }, 'fixture');
    }
  }
  try {
    const cwd = join(dir, 'workspace');
    await mkdir(cwd);
    const configPath = join(dir, 'config.yaml');
    await writeFile(configPath, JSON.stringify({
      captain: { adapter: 'claude', model: 'captain-concrete' },
      players: { worker: { adapter: 'claude', ...(scenario.model === undefined ? {} : { model: scenario.model }) } },
      playbooks: { flow: { from: 'mod://flow', roles: {
        coder: scenario.override === undefined ? 'worker' : { player: 'worker', model: scenario.override },
      } } },
    }));
    const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
    const before = structuredClone(config);
    controller = await openSessionHost({
      mode: 'new', cwd, config, loadModule,
      store: createSessionStore({ sessionsDir: join(dir, 'sessions') }),
      adapterImports: { claude: async () => Adapter },
    });
    const settled = await controller.handleBossTurn('/flow Check the task');
    expect(settled.snapshot.lastSettlementStatus).toBe('ok');
    const working = calls.filter(call => call.prompt.startsWith('Role: coder'));
    expect(working).toHaveLength(2);
    const pin = scenario.override === false ? undefined : scenario.override ?? scenario.model;
    for (const [index, { prompt, options }] of working.entries()) {
      expect(options?.model).toBe(pin);
      expect(options?.resume).toBe(index === 0 ? undefined : 'fixture');
      const model = index === 1 && !pin ? undefined : scenario.expected;
      expect(prompt.split('\n')[0]).toBe(`Role: coder${model ? ` · Model: ${model}` : ''}`);
      expect(prompt).toContain(`Credit Coder ${model ?? '(role only)'}.`);
      expect(prompt).not.toContain('default');
    }
    expect(calls.some(call => call.options?.model === 'captain-concrete')).toBe(true);
    expect(config).toEqual(before);
    if (scenario.model === 'custom-concrete') expect(discovery).not.toHaveBeenCalled();
    else {
      expect(discovery).toHaveBeenCalledTimes(1);
      expect(discovery).toHaveBeenCalledWith('claude', expect.objectContaining({ cwd }));
      if (scenario.expected !== undefined) {
        expect(JSON.stringify(settled.structuralProjection)).not.toContain(scenario.expected);
        expect(JSON.stringify(settled.lastAppliedExecutionProjection)).not.toContain(scenario.expected);
      }
    }
  } finally {
    await controller?.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
