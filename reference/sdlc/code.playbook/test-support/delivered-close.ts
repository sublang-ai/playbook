// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import { assign, createMachine } from 'xstate';
import { stringify } from 'yaml';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from '../../../../src/xstate-runtime.js';

export const closeId = 'close-delivered';
export const closeLabel = 'Close /ship as delivered';
export const meaning = 'The published delivery was verified.';
export const diagnostic = 'Updating the local checkout failed.';
export const lifecycleLine = '◇ /ship delivered';

export const priorStopInput = '/other save a separate stopped workflow';
export const deliveredStopInput = '/ship verify delivery and update the checkout';

function registry(id: string, head: string, proofUnavailable: () => boolean) {
  const meta = (stateId: string) => ({ playbook: { stateId, description: stateId } });
  const exitedZero = ({ event }: { event: { output: unknown } }) =>
    (event.output as { exitStatus: number }).exitStatus === 0;
  const factory = createXStatePlaybookRuntime(createMachine({
    initial: 'ready',
    context: { head, lastError: undefined as { name: string; message: string } | undefined },
    states: {
      ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: 'verifyDelivery' } },
      verifyDelivery: {
        meta: meta('verifyDelivery'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: {
            stateId: 'verifyDelivery', sourceItem: 'FIXTURE-1',
            command: `test "$(cat delivered.txt)" = "${head}"`,
            prompt: 'Verify the pinned delivery.',
            values: {},
            result: { verified: 'The command exited zero.', failed: 'The command exited nonzero.' },
          },
          onDone: [
            {
              guard: exitedZero,
              target: 'updateCheckout',
              ...(id === 'ship' ? { actions: {
                type: 'playbook.deliveryMilestone',
                params: {
                  key: 'published', meaning, complete: true, scriptExit: 0,
                  identifiers: [{ name: 'publishedHead', from: 'context', path: ['head'] }],
                },
              } } : {}),
            },
            { target: 'failed' },
          ],
        },
      },
      updateCheckout: {
        meta: meta('updateCheckout'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: {
            stateId: 'updateCheckout', sourceItem: 'FIXTURE-2',
            command: 'cat missing-checkout-target',
            prompt: 'Update the local checkout.',
            values: {},
            result: { updated: 'The command exited zero.', failed: 'The command exited nonzero.' },
          },
          onDone: [
            { guard: exitedZero, target: 'done' },
            { target: 'failed', actions: assign({ lastError: () => ({ name: 'Error', message: diagnostic }) }) },
          ],
        },
      },
      failed: { meta: meta('failed'), tags: ['playbook.parked'] },
      done: { meta: meta('done'), type: 'final' },
    },
  }, { actions: { 'playbook.deliveryMilestone': () => {} } }), {
    label: id,
    compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'text' },
    unfinishedFinalStateIds: new Set<string>(),
    roleStates: {},
    outcomeAuthority: { governedPlayerStates: {} },
  });
  return {
    id,
    command: id,
    intent: `Run ${id}`,
    artifactSchema: 4,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: [],
    concurrentRoleSets: [],
    validateOptions: (options: unknown) => options ?? {},
    createRuntime(options: Parameters<typeof factory>[0]) {
      const runtime = factory(options);
      return {
        ...runtime,
        describeDelivery: () => {
          if (proofUnavailable()) throw new Error('Live delivery evidence became unavailable after selection.');
          return runtime.describeDelivery!();
        },
      };
    },
  };
}

export async function createDeliveredCloseFixture(dir: string, proofUnavailable = () => false) {
  const cwd = join(dir, 'working-directory');
  await mkdir(cwd);
  const head = 'd'.repeat(40);
  await writeFile(join(cwd, 'delivered.txt'), head);

  const modules = new Map([
    ['fixture:other', registry('other', head, () => false)],
    ['fixture:ship', registry('ship', head, proofUnavailable)],
  ]);
  const loadModule = async (specifier: string) => ({ default: modules.get(specifier) });
  const config = {
    captain: { adapter: 'claude', model: 'captain-model' },
    players: {},
    playbooks: {
      other: { from: 'fixture:other', roles: {} },
      ship: { from: 'fixture:ship', roles: {} },
    },
  };
  const configPath = join(dir, 'playbook.config.yaml');
  await writeFile(configPath, stringify(config));

  const prompts: string[] = [];
  let providerAvailable = true;
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string) {
      prompts.push(prompt);
      if (!providerAvailable) throw new Error('No provider call may occur during close or reopen');
      yield createEvent('done', this.agent, {
        status: 'success', result: 'The workflow stopped.', usage: { toolUses: 0 }, durationMs: 1,
      }, 'fixture');
    }
  }
  return {
    cwd, head, configPath, loadModule, prompts,
    adapterImports: { claude: async () => Adapter },
    refuseProvider() { providerAvailable = false; },
  };
}
