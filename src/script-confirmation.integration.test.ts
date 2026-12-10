// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { fromPromise, setup } from 'xstate';
import type {
  PlaybookPorts,
  PlaybookRuntimeSnapshot,
  PlaybookScriptConfirmation,
  PlaybookStepRecord,
} from './runtime.js';
import {
  createXStatePlaybookRuntime,
  emptyPlaybookEffectLedger,
} from './xstate-runtime.js';

const label = 'recording-script';
const publishedHead = 'a'.repeat(40);
const pins = {
  kind: 'pr-recorded',
  sourceReviewId: '10000000-0000-4000-8000-000000000001',
  evaluatedRevision: publishedHead,
  pullRequestUrl: 'https://example.test/project/pull/17',
  publishedHead,
} as const satisfies PlaybookScriptConfirmation;
const zero = { guard: 'recorded', exitStatus: 0 };
const markCall = "printf '%s\\n' called >> calls";

async function recordingScript(options: {
  confirmation?: unknown;
  command?: string;
  withoutRecorder?: boolean;
  recordStep?: NonNullable<PlaybookPorts['recordStep']>;
  onScriptTelemetry?: () => void;
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-recording-script-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const confirmation = Object.hasOwn(options, 'confirmation')
    ? options.confirmation
    : pins;
  type ScriptResult = { guard: string; exitStatus: number };
  const actorResult = vi.fn<(result: ScriptResult) => void>();
  const meta = (stateId: string) => ({ playbook: { stateId, description: stateId } });
  const factory = createXStatePlaybookRuntime(setup({
    actors: {
      script: fromPromise<ScriptResult>(async () => {
        throw new Error('The linked runtime must provide the script actor');
      }),
    },
  }).createMachine({
    initial: 'ready',
    context: {},
    states: {
      ready: {
        meta: meta('ready'),
        tags: ['playbook.parked'],
        on: { START: 'record' },
      },
      record: {
        meta: meta('record'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: () => ({
            stateId: 'record',
            sourceItem: 'TEST-1',
            command: options.command ?? markCall,
            result: { recorded: 'Recorded', refused: 'Refused' },
            ...(confirmation === undefined ? {} : { confirmOnZero: confirmation }),
          }),
          onDone: [
            {
              guard: ({ event }) => event.output.guard === 'recorded',
              target: 'done',
              actions: ({ event }) => actorResult(event.output),
            },
            { target: 'failed', actions: ({ event }) => actorResult(event.output) },
          ],
          onError: 'failed',
        },
      },
      failed: {
        meta: meta('failed'),
        tags: ['playbook.parked'],
        on: { START: 'record' },
      },
      done: { meta: meta('done'), type: 'final' },
    },
  }), {
    label,
    roleStates: {},
    outcomeAuthority: { governedPlayerStates: {} },
    compat: { artifactSchema: 3, runtimeAbi: 1 },
    entryEvent: { type: 'START', textField: 'text' },
    scriptCwd: () => dir,
    snapshotOptions: () => ({}),
  });
  const unexpectedPort = async (): Promise<never> => {
    throw new Error('Unexpected external port call');
  };
  const steps: PlaybookStepRecord[] = [];
  const positions: PlaybookRuntimeSnapshot[] = [];
  const scriptTelemetry: unknown[] = [];
  const ports: PlaybookPorts = {
    callPlayer: unexpectedPort,
    callCaptain: unexpectedPort,
    callJudge: async () => JSON.stringify({ type: 'START', text: 'Record the report' }),
    callPlaybook: unexpectedPort,
    emitStatus: async () => {},
    emitTelemetry: async ({ topic, payload }) => {
      if (topic === 'playbook.script') {
        scriptTelemetry.push(payload);
        options.onScriptTelemetry?.();
      }
    },
    ...(options.withoutRecorder ? {} : {
      async recordStep(step, position) {
        steps.push(step);
        if (position !== undefined) positions.push(position);
        await options.recordStep?.(step, position);
      },
    }),
  };
  const ledger = emptyPlaybookEffectLedger();
  const newRuntime = () => {
    const runtime = factory({
      configuredOptions: {},
      hostCapabilities: {
        repository: { runExclusive: unexpectedPort, runDeferred: unexpectedPort },
        effectLedger: {
          snapshot: () => ledger,
          writeAhead: async () => ledger,
        },
      },
    });
    onTestFinished(() => runtime.dispose());
    return runtime;
  };
  const sessionId = randomUUID();
  const session = { sessionId, rootSessionId: sessionId, playbookId: label, depth: 0, ports };
  const runtime = newRuntime();
  await runtime.init(session);
  return {
    actorResult,
    steps,
    positions,
    scriptTelemetry,
    runtime,
    newRuntime,
    session,
    calls: () => readFile(join(dir, 'calls'), 'utf8'),
    run: (signal = new AbortController().signal) =>
      runtime.handleBossInput({ text: 'Record the report', signal }),
  };
}

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

it('acknowledges the detached declaration on the original step before delivering the zero guard', async () => {
  const supplied = { ...pins, pullRequestUrl: pins.pullRequestUrl as string };
  const stdout = JSON.stringify({
    ...pins,
    pullRequestUrl: 'https://example.test/project/pull/999',
    publishedHead: 'f'.repeat(40),
  });
  const saving = gate();
  const acknowledge = gate();
  const script = await recordingScript({
    confirmation: supplied,
    command: `${markCall}; printf '%s\\n' '${stdout}'`,
    onScriptTelemetry: () => { supplied.pullRequestUrl = 'https://example.test/mutated'; },
    recordStep: async (step) => {
      if (step.result === undefined) return;
      saving.open();
      await acknowledge.promise;
    },
  });

  let settled = false;
  const turn = script.run().finally(() => { settled = true; });
  let outcome;
  try {
    // Fail promptly if a missing result record lets the turn settle.
    await Promise.race([saving.promise, turn]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(script.steps).toHaveLength(2);
    const [start, result] = script.steps;
    expect(start).toStrictEqual({ id: expect.any(String), kind: 'script', stateId: 'record' });
    expect(script.positions[0]?.recoveryCheckpoint?.id).toBe(start.id);
    expect(result).toStrictEqual({ ...start, result: zero, confirmation: pins });
    expect(result.confirmation).not.toBe(supplied);
    expect(script.scriptTelemetry).toEqual([expect.objectContaining({ output: `${stdout}\n` })]);
    expect(script.actorResult).not.toHaveBeenCalled();
    expect(settled).toBe(false);
  } finally {
    acknowledge.open();
    outcome = await turn;
  }
  expect(outcome).toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
  expect(script.actorResult.mock.calls).toStrictEqual([[zero]]);
  expect(await script.calls()).toBe('called\n');
});

it.each([
  ['null declaration', null],
  ['array declaration', [pins]],
  ['wrong kind', { ...pins, kind: 'local-recorded' }],
  ['extra field', { ...pins, producerId: pins.sourceReviewId }],
  ['missing field', { kind: pins.kind, sourceReviewId: pins.sourceReviewId }],
  ['bad review ID', { ...pins, sourceReviewId: 'review-output' }],
  ['short OIDs', { ...pins, evaluatedRevision: 'abc123', publishedHead: 'abc123' }],
  ['non-hex OIDs', { ...pins, evaluatedRevision: 'x'.repeat(40), publishedHead: 'x'.repeat(40) }],
  ['short published head', { ...pins, publishedHead: 'abc123' }],
  ['blank URL', { ...pins, pullRequestUrl: ' \t ' }],
])('refuses an invalid declaration (%s) before spawning the script', async (_name, confirmation) => {
  const script = await recordingScript({ confirmation });
  expect(await script.run()).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
  await expect(script.calls()).rejects.toMatchObject({ code: 'ENOENT' });
  expect(script.actorResult).not.toHaveBeenCalled();
  expect(script.scriptTelemetry).toEqual([]);
});

it('requires a step recorder before running a declared confirmation', async () => {
  const script = await recordingScript({ withoutRecorder: true });
  expect(await script.run()).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
  await expect(script.calls()).rejects.toMatchObject({ code: 'ENOENT' });
  expect(script.actorResult).not.toHaveBeenCalled();
  expect(script.scriptTelemetry).toEqual([]);
});

it('records ordinary success without confirmation when the invocation has no declaration', async () => {
  const script = await recordingScript({ confirmation: undefined });
  expect(await script.run()).toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
  const [start, result] = script.steps;
  expect(result).toStrictEqual({ ...start, result: zero });
  expect(script.actorResult.mock.calls).toStrictEqual([[zero]]);
});

it('records a nonzero exit with its guard and without confirmation', async () => {
  const script = await recordingScript({ command: `${markCall}; exit 5` });
  expect(await script.run()).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
  const [start, result] = script.steps;
  const nonzero = { guard: 'refused', exitStatus: 5 };
  expect(result).toStrictEqual({ ...start, result: nonzero });
  expect(script.actorResult.mock.calls).toStrictEqual([[nonzero]]);
  expect(await script.calls()).toBe('called\n');
});

it('rejects a zero result when the declared revisions differ', async () => {
  const script = await recordingScript({ confirmation: { ...pins, publishedHead: 'f'.repeat(40) } });
  expect(await script.run()).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
  expect(await script.calls()).toBe('called\n');
  expect(script.steps).toStrictEqual([
    { id: expect.any(String), kind: 'script', stateId: 'record' },
  ]);
  expect(script.actorResult).not.toHaveBeenCalled();
  const checkpoint = script.runtime.exportSnapshot!()?.recoveryCheckpoint;
  expect(checkpoint?.id).toBe(script.steps[0].id);
  expect(checkpoint?.result).toBeUndefined();
  expect(checkpoint?.confirmation).toBeUndefined();
});

it('records and replays a nonzero exit when the declared revisions differ', async () => {
  const script = await recordingScript({
    confirmation: { ...pins, publishedHead: 'f'.repeat(40) },
    command: `${markCall}; exit 5`,
    recordStep: async (step) => {
      if (step.result !== undefined) throw new Error('Lost acknowledgement of the nonzero result');
    },
  });
  expect(await script.run()).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
  const [start, result] = script.steps;
  const nonzero = { guard: 'refused', exitStatus: 5 };
  expect(result).toStrictEqual({ ...start, result: nonzero });
  expect(script.actorResult).not.toHaveBeenCalled();

  const saved = script.runtime.exportSnapshot!()!;
  expect(saved.recoveryCheckpoint).toMatchObject({ id: start.id, result: nonzero });
  expect(saved.recoveryCheckpoint?.confirmation).toBeUndefined();
  await script.runtime.dispose();
  const restored = script.newRuntime();
  await restored.restore!(script.session, saved);
  const retry = restored.describe!().actions.find(({ id }) => id.startsWith('retry:'));
  expect(retry?.label).toContain('saved result');
  const replayed = await restored.apply!({
    actionId: retry!.id, key: 'retry recording', signal: new AbortController().signal,
  });
  expect(replayed).toMatchObject({ disposition: 'failed', run: { outcome: 'failed', state: { stateId: 'failed' } } });
  expect(script.actorResult.mock.calls).toStrictEqual([[nonzero]]);
  expect(script.steps).toHaveLength(2);
  expect(await script.calls()).toBe('called\n');
});

it('does not publish a confirmation when abort arrives after exit but before acceptance', async () => {
  const controller = new AbortController();
  const script = await recordingScript({
    onScriptTelemetry: () => controller.abort(new Error('Stopped before accepting script output')),
  });
  expect(await script.run(controller.signal)).toMatchObject({ outcome: 'aborted' });
  expect(script.scriptTelemetry).toEqual([expect.objectContaining({ exitStatus: 0 })]);
  expect(script.steps).toStrictEqual([
    { id: expect.any(String), kind: 'script', stateId: 'record' },
  ]);
  expect(script.actorResult).not.toHaveBeenCalled();
  expect(await script.calls()).toBe('called\n');
});

it('preserves an acknowledged confirmation when abort arrives during the result save', async () => {
  const controller = new AbortController();
  const acknowledged: PlaybookStepRecord[] = [];
  const script = await recordingScript({
    recordStep: async (step) => {
      if (step.result === undefined) return;
      controller.abort(new Error('Stopped after accepting script output'));
      acknowledged.push(structuredClone(step));
    },
  });
  const outcome = await script.run(controller.signal);
  expect(outcome.outcome).toBe('aborted');
  expect(acknowledged).toStrictEqual([{ ...script.steps[0], result: zero, confirmation: pins }]);
  expect(script.steps).toHaveLength(2);
  expect(script.actorResult).not.toHaveBeenCalled();
  expect(script.runtime.exportSnapshot!()?.recoveryCheckpoint).toMatchObject({
    id: script.steps[0].id,
    result: zero,
    confirmation: pins,
  });
  expect(await script.calls()).toBe('called\n');
});

it('stops without delivering the zero guard when the required result save is rejected', async () => {
  const script = await recordingScript({
    recordStep: async (step) => {
      if (step.result !== undefined) throw new Error('Could not persist result and review event');
    },
  });
  expect(await script.run()).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
  expect(script.steps).toHaveLength(2);
  expect(script.steps[1]).toStrictEqual({ ...script.steps[0], result: zero, confirmation: pins });
  expect(script.actorResult).not.toHaveBeenCalled();
  const checkpoint = script.runtime.exportSnapshot!()?.recoveryCheckpoint;
  expect(checkpoint?.id).toBe(script.steps[0].id);
  expect(checkpoint?.result).toBeUndefined();
  expect(checkpoint?.confirmation).toBeUndefined();
  expect(await script.calls()).toBe('called\n');
});

it.each(['matching', 'missing', 'mismatched'] as const)(
  'restores a recording step with a %s confirmation',
  async (proof) => {
    const script = await recordingScript();
    expect(await script.run()).toMatchObject({ outcome: 'terminal' });
    const [position] = script.positions;
    const saved: PlaybookRuntimeSnapshot = {
      ...position,
      recoveryCheckpoint: {
        ...position.recoveryCheckpoint!,
        result: zero,
        ...(proof === 'missing' ? {} : {
          confirmation: proof === 'matching'
            ? pins
            : { ...pins, pullRequestUrl: 'https://example.test/project/pull/99' },
        }),
      },
    };
    await script.runtime.dispose();
    script.actorResult.mockClear();
    const restored = script.newRuntime();
    if (proof === 'mismatched') {
      await expect(restored.restore!(script.session, saved)).rejects.toThrow(/confirmation/i);
      expect(script.actorResult).not.toHaveBeenCalled();
      expect(await script.calls()).toBe('called\n');
      return;
    }

    await restored.restore!(script.session, saved);
    expect(script.actorResult).not.toHaveBeenCalled();
    expect(await script.calls()).toBe('called\n');
    const retry = restored.describe!().actions.find(({ id }) => id.startsWith('retry:'));
    expect(retry).toBeDefined();
    expect(retry!.label.includes('saved result')).toBe(proof === 'matching');
    const outcome = await restored.apply!({
      actionId: retry!.id,
      key: 'retry the recording step',
      signal: new AbortController().signal,
    });
    expect(outcome.disposition).toBe('executed');
    expect(script.actorResult.mock.calls).toStrictEqual([[zero]]);
    if (proof === 'matching') {
      expect(script.steps).toHaveLength(2);
      expect(await script.calls()).toBe('called\n');
    } else {
      expect(script.steps).toHaveLength(4);
      const [, , retried, result] = script.steps;
      expect(retried.id).not.toBe(script.steps[0].id);
      expect(result).toStrictEqual({ ...retried, result: zero, confirmation: pins });
      expect(await script.calls()).toBe('called\ncalled\n');
    }
  },
);
