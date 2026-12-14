// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime } from '../../../../src/xstate-runtime.js';
import type {
  PlaybookCallRequest, PlaybookRunResult, PlaybookRuntime, PlaybookSession,
} from '../../../../src/runtime.js';

const factory = createXStatePlaybookRuntime(createMachine({
  initial: 'ready', context: { request: '' },
  states: {
    ready: {
      tags: 'playbook.parked',
      meta: { playbook: { stateId: 'ready', description: 'Ready to request PR delivery.' } },
      on: { START: { target: 'delivery', actions: assign({ request: ({ event }) => event.text }) } },
    },
    delivery: {
      tags: 'playbook.suspended',
      meta: { playbook: { stateId: 'delivery', description: 'Waiting for PR delivery.', delivery: { relay: true } } },
      invoke: {
        src: 'playbook',
        input: ({ context }) => ({ stateId: 'delivery', playbookId: 'pr', text: context.request }),
        onDone: 'done', onError: 'failed',
      },
    },
    done: { type: 'final', meta: { playbook: { stateId: 'done', description: 'PR delivery completed.', terminal: 'success' } } },
    failed: { type: 'final', meta: { playbook: { stateId: 'failed', description: 'PR delivery stopped.', terminal: 'failure' } } },
  },
}), {
  compat: { artifactSchema: 3, runtimeAbi: 1 }, snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'text' }, roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
});

// The child must be uninitialized. The real caller actor establishes its call
// identity; the bridge preserves questions and checkpoints until the child ends.
export async function createPrCaller(child: PlaybookRuntime, session: PlaybookSession, hostCapabilities: object) {
  const runtime = factory({ configuredOptions: {}, hostCapabilities });
  const requests: PlaybookCallRequest[] = [];
  let childResult: PlaybookRunResult;
  let callerResult: PlaybookRunResult;
  let childSignal: AbortSignal;
  let started = false;
  const callerSignal = new AbortController().signal;
  const completion = (result: Extract<PlaybookRunResult, { outcome: 'terminal' }>) => ({
    status: 'ok' as const, playbookId: 'pr', childSessionId: session.sessionId,
    state: result.state, output: result.output, terminal: result.terminal,
  });
  await runtime.init({
    playbookId: 'pr-caller', sessionId: session.rootSessionId, rootSessionId: session.rootSessionId,
    depth: 0,
    ports: {
      ...session.ports,
      async callPlaybook(request) {
        if (request.playbookId !== 'pr') throw new Error('caller may only invoke PR');
        requests.push(request);
        await child.init({ ...session, parentSessionId: session.rootSessionId, parentCallId: request.callId, depth: 1 });
        childResult = await child.handleBossInput({ text: request.text, signal: childSignal });
        return childResult.outcome === 'terminal'
          ? { state: 'settled', result: completion(childResult) }
          : { state: 'suspended', childSessionId: session.sessionId };
      },
    },
  });
  return {
    runtime, requests,
    async send(text: string, signal: AbortSignal) {
      childSignal = signal;
      if (!started) {
        started = true;
        callerResult = await runtime.handleBossInput({ text, signal: callerSignal });
      } else {
        childResult = await child.handleBossInput({ text, signal });
        if (childResult.outcome === 'terminal') {
          callerResult = await runtime.resumePlaybookCall({ callId: requests[0]!.callId, result: completion(childResult), signal: callerSignal });
        }
      }
      return { child: childResult!, caller: callerResult! };
    },
  };
}
