// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// playbook-runtime-117: a script step that keeps its standard output, run by
// the real factory through a real `sh`, under a host that can make its pipes
// and under one that cannot. compiler-results-27 and compiler-prompt-relays-13:
// the machine below is written as slc/gears2fsm.md states it for an item that
// declares the property, and relays the value to a player and to a command.
// playbook-runtime-119: the values the runtime puts into a command.
// playbook-runtime-123: a step whose shell cannot start.

import { execFileSync, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assign, createMachine } from 'xstate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  PlaybookPorts,
  PlaybookRuntimeSnapshot,
  PlaybookStepRecord,
} from './runtime.js';
import { createKeptStdout, isKeptStdout, KEPT_STDOUT_BYTES } from './script-output.js';
import {
  assertPlaybookRuntimeSnapshot,
  createXStatePlaybookRuntime,
  RUNTIME_ABI,
} from './xstate-runtime.js';

/**
 * The processes the runtime started, in order: the command, then, where the
 * runtime makes its pipe, the relay of standard error.
 */
const spawned = vi.hoisted(() => [] as ChildProcess[]);
vi.mock('node:child_process', async (load) => {
  const real = await load<typeof import('node:child_process')>();
  return {
    ...real,
    spawn: (...args: Parameters<typeof real.spawn>) => {
      const child = real.spawn(...args);
      spawned.push(child);
      return child;
    },
  };
});

interface ObserveContext {
  observation?: string;
}
const outputOf = (event: unknown) =>
  (event as { output: { guard: string; exitStatus: number; stdout?: unknown } })
    .output;
const meta = (stateId: string, extra: object = {}) => ({
  playbook: { stateId, description: stateId, ...extra },
});

/** What a machine may do with the output of a command that exits nonzero. */
type OnRefusal = 'keeps it and ends' | 'keeps none and goes on';

const observeMachine = (
  command: string,
  keeps: boolean,
  onRefusal: OnRefusal = 'keeps it and ends',
  // `null` stands for an input without the record.
  values: unknown = {},
) =>
  createMachine({
    id: 'observe',
    initial: 'ready',
    context: {} as ObserveContext,
    states: {
      ready: {
        meta: meta('ready'),
        tags: ['playbook.parked'],
        on: { START: 'observe' },
      },
      observe: {
        meta: meta('observe'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: {
            stateId: 'observe',
            sourceItem: 'observe-1',
            command,
            ...(values === null ? {} : { values }),
            result: {
              observed:
                'The command exited with status zero. Output shall include `observation: <standard output>`.',
              refused:
                'The command exited with a nonzero status.' +
                (onRefusal === 'keeps it and ends'
                  ? ' Output shall include `observation: <standard output>`.'
                  : ''),
            },
            ...(keeps ? { keepStdout: true } : {}),
          },
          onDone: [
            {
              guard: ({ event }) => {
                const output = outputOf(event);
                return (
                  output.guard === 'observed' &&
                  output.exitStatus === 0 &&
                  typeof output.stdout === 'string'
                );
              },
              target: 'explain',
              actions: assign({
                observation: ({ event }) => outputOf(event).stdout as string,
              }),
            },
            // The result keeps no output, and the next command reads one.
            ...(onRefusal === 'keeps none and goes on'
              ? [{ target: 'record' }]
              : []),
            {
              guard: ({ event }) => {
                const output = outputOf(event);
                return (
                  output.guard === 'refused' &&
                  output.exitStatus > 0 &&
                  typeof output.stdout === 'string'
                );
              },
              target: 'refused',
              actions: assign({
                observation: ({ event }) => outputOf(event).stdout as string,
              }),
            },
            { target: 'failed' },
          ],
          onError: 'failed',
        },
      },
      explain: {
        meta: meta('explain', { role: 'coder' }),
        tags: ['playbook.busy'],
        invoke: {
          src: 'player',
          input: ({ context }: { context: ObserveContext }) => ({
            stateId: 'explain',
            role: 'coder',
            sourceItem: 'observe-2',
            prompt: 'Explain this:\n\n> <observation>',
            observation: context.observation,
            result: { explained: 'Coder explained it.' },
          }),
          onDone: {
            target: 'record',
            actions: {
              type: 'playbook.acceptedOutcome',
              params: {
                source: 'explain',
                target: 'record',
                acceptedOutcome: 'explained',
              },
            },
          },
          onError: 'failed',
        },
      },
      record: {
        meta: meta('record'),
        tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: ({ context }: { context: ObserveContext }) => ({
            stateId: 'record',
            sourceItem: 'observe-3',
            command: `seen='<observation>'\nprintf %s "$seen" > seen`,
            values: { observation: context.observation },
            result: { recorded: 'Exit zero.', unrecorded: 'Exit nonzero.' },
          }),
          onDone: 'done',
          onError: 'failed',
        },
      },
      failed: {
        meta: meta('failed'),
        tags: ['playbook.parked'],
        on: { START: 'observe' },
      },
      refused: { meta: meta('refused', { terminal: 'failure' }), type: 'final' },
      done: { meta: meta('done', { terminal: 'success' }), type: 'final' },
    },
    output: ({ context }) => ({
      observation: (context as ObserveContext).observation ?? null,
    }),
  } as never, {
    actions: { 'playbook.acceptedOutcome': () => undefined },
  } as never);

const SESSION = {
  sessionId: '89000000-0000-4000-8000-000000000011',
  rootSessionId: '89000000-0000-4000-8000-000000000011',
  playbookId: 'observe',
  depth: 0,
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kept-output-'));
  spawned.length = 0;
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

function harness(
  command: string,
  {
    keeps = true,
    loses = false,
    onRefusal = undefined as OnRefusal | undefined,
    values = {} as unknown,
    // How long the host takes over the status line of the first script.
    statusMs = 0,
  } = {},
) {
  const prompts: string[] = [];
  const starts: PlaybookRuntimeSnapshot[] = [];
  const results: PlaybookStepRecord[] = [];
  const events: { topic: string; payload: any }[] = [];
  const ports: PlaybookPorts = {
    callPlayer: async (_role, prompt) => {
      prompts.push(prompt);
      return { status: 'ok', finalText: 'Explained.' };
    },
    callCaptain: async () => {
      throw new Error('unexpected Captain');
    },
    callJudge: async () => '{"guard":"explained"}',
    callPlaybook: async () => {
      throw new Error('unexpected child');
    },
    emitStatus: async (status) => {
      if (status.startsWith('Executed script for observe')) await new Promise((tick) => setTimeout(tick, statusMs));
    },
    emitTelemetry: async (event) => {
      events.push(event as { topic: string; payload: any });
    },
    recordStep: async (step, position) => {
      if (step.result !== undefined) {
        results.push(step);
        if (loses) throw new Error('Lost process after saving output');
      } else if (position !== undefined) {
        starts.push(assertPlaybookRuntimeSnapshot(position, 'observe'));
      }
    },
  };
  const factory = createXStatePlaybookRuntime(
    observeMachine(command, keeps, onRefusal, values) as never,
    {
      label: 'observe',
      compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: () => ({}),
      entryEvent: { type: 'START', textField: 'task' },
      roleStates: { explain: { role: 'coder', label: 'explain' } },
      outcomeAuthority: {
        governedPlayerStates: {
          explain: {
            explained: { fields: {} },
          },
        },
      },
    },
  );
  const create = () => factory({});
  const run = async (signal = new AbortController().signal) => {
    const runtime = create();
    try {
      await runtime.init({ ...SESSION, cwd: dir, ports });
      return await runtime.handleBossInput({ text: 'Go', signal });
    } finally {
      await runtime.dispose();
    }
  };
  /** The step's saved result, and its diagnostic record. */
  const step = () => ({
    result: results.find(({ stateId }) => stateId === 'observe')?.result as
      | { guard: string; exitStatus: number; stdout: string }
      | undefined,
    record: events.find(
      ({ topic, payload }) =>
        topic === 'playbook.script' && payload.stateId === 'observe',
    )?.payload,
  });
  /** Why the step was rejected, as its failed transition records it. */
  const reason = (stateId = 'observe'): string | undefined =>
    events
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload.payload.event)
      .find((event) => event?.type === `xstate.error.actor.0.observe.${stateId}`)
      ?.error.message;
  return { create, run, step, reason, prompts, starts, results, events, ports };
}

const HOSTS = [
  ['pipes of its own making', true],
  ['none, for want of a temporary directory', false],
] as const;

describe.each(HOSTS)('a kept standard output under a host with %s', (_name, own) => {
  const ownPipes = own && process.platform !== 'win32';
  // One whose temporary directory does not exist can make no FIFO, so the
  // step's shell makes the pipes, as it always does on native Windows.
  beforeEach(() => {
    if (own || process.platform === 'win32') return;
    const missing = join(dir, 'missing');
    for (const name of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(name, missing);
  });

  it('names the folder of the session where it no longer exists', async () => {
    const { run, step, reason } = harness('echo ran');
    await rm(dir, { recursive: true });
    expect((await run()).state.stateId).toBe('failed');
    expect(reason()).toBe(`The session's folder ${dir} no longer exists.`);
    expect(step().record).toBeUndefined();
  });

  it('names the shell where PATH holds none', async () => {
    const { run, step, reason } = harness('echo ran');
    vi.stubEnv('PATH', dir);
    expect((await run()).state.stateId).toBe('failed');
    expect(reason()).toBe('The shell sh was not found on PATH.');
    expect(step().record).toBeUndefined();
  });

  it.each([
    ['zero', 0, 'observed', 'done'],
    ['nonzero', 7, 'refused', 'refused'],
  ] as const)(
    'returns it apart from standard error at a %s exit',
    async (_exit, exitStatus, guard, stateId) => {
      const { run, step } = harness(
        `echo out-1; echo err-1 >&2; echo out-2; echo err-2 > /dev/stderr; exit ${exitStatus}`,
      );
      expect((await run()).state.stateId).toBe(stateId);
      expect(step().result).toStrictEqual({
        guard,
        exitStatus,
        stdout: 'out-1\nout-2\n',
      });
      expect(step().record).toMatchObject({
        exitStatus,
        output: 'err-1\nerr-2\n',
        outputTruncated: false,
      });
      expect(Object.keys(step().record).sort()).toEqual([
        'command', 'durationMs', 'exitStatus', 'output', 'outputTruncated',
        'sourceItem', 'stateId',
      ]);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'runs the command where the host makes its pipes, and in the step\'s shell elsewhere',
    async () => {
      const { run, step } = harness('printf %s "$PPID"');
      await run();
      expect(step().result!.stdout === String(process.pid)).toBe(own);
    },
  );

  it.each([
    ['nothing', 'true', ''],
    ['no final newline', 'printf abc', 'abc'],
    [
      'a byte order mark, CRLF, multibyte text and final newlines',
      String.raw`printf '\357\273\277a\r\n中文\r\n\n\n'`,
      '\uFEFFa\r\n中文\r\n\n\n',
    ],
    [
      'exactly the bound',
      `awk 'BEGIN { for (i = 0; i < ${KEPT_STDOUT_BYTES}; i++) printf "x" }'`,
      'x'.repeat(KEPT_STDOUT_BYTES),
    ],
    [
      'what a descendant writes and closes after the shell',
      '(sleep 0.6; echo late) & echo now',
      'now\nlate\n',
    ],
  ])('returns %s unchanged', async (_what, command, stdout) => {
    const { run, step } = harness(command);
    expect((await run()).state.stateId).toBe('done');
    expect(step().result!.stdout === stdout).toBe(true);
    expect(readFileSync(join(dir, 'seen'), 'utf8') === stdout).toBe(true);
  });

  it('records no standard error written past the record\'s own wait', async () => {
    const wait = process.platform === 'win32' ? 3 : 1;
    const { run, step } = harness(
      `(sleep ${wait}; echo late >&2; echo x) & echo first >&2; printf hi`,
    );
    expect((await run()).state.stateId).toBe('done');
    expect(step().result!.stdout).toBe('hix\n');
    expect(step().record).toMatchObject({ output: 'first\n', outputTruncated: false });
  });

  it.each([
    [
      'one byte past the bound',
      `awk 'BEGIN { for (i = 0; i <= ${KEPT_STDOUT_BYTES}; i++) printf "x" }'`,
      'exceeds 16384 bytes',
    ],
    [
      'far past the bound',
      `awk 'BEGIN { for (i = 0; i < 400000; i++) print "x" }'`,
      'exceeds 16384 bytes',
    ],
    ['invalid UTF-8', String.raw`printf 'a\377b'`, 'is not valid UTF-8'],
    ['a NUL', String.raw`printf 'a\000b'`, 'holds a NUL'],
    ['a final NUL', String.raw`printf 'a\000'`, 'holds a NUL'],
  ])('rejects %s once the command has finished', async (_what, command, why) => {
    const { run, step, reason, prompts } = harness(`${command}; echo why >&2; echo x > after`);
    expect((await run()).state.stateId).toBe('failed');
    expect(existsSync(join(dir, 'after'))).toBe(true);
    expect(step().result).toBeUndefined();
    expect(reason()).toBe(
      `script observe-1 ran and exited 0, but its standard output ${why}`,
    );
    expect(step().record).toMatchObject({ exitStatus: 0, output: 'why\n' });
    expect(prompts).toEqual([]);
  });

  // A NUL ends the partial output of each command below, since nothing in the
  // bytes may pass for their completeness.
  const UNREAD =
    'script observe-1 ran and exited 0, but its standard output could not be read to its end';
  /** Runs a command that waits midway, and does something to its reading. */
  const midway = async (interfere: () => void, partial = 'partial\\000') => {
    const probe = harness(
      `printf '${partial}'; echo x > started; until [ -e go ]; do sleep 0.1; done; ` +
        'echo x > after',
    );
    const running = probe.run();
    await vi.waitFor(() => expect(existsSync(join(dir, 'started'))).toBe(true), 5000);
    await new Promise((tick) => setTimeout(tick, 300));
    interfere();
    await new Promise((tick) => setTimeout(tick, 100));
    writeFileSync(join(dir, 'go'), '');
    return { ...probe, result: await running };
  };

  it.each([
    ['closes early', undefined],
    ['fails', new Error('EIO')],
  ])('rejects an output whose stream %s midway', async (_how, error) => {
    const { result, step, reason } = await midway(() => {
      // The runtime reads the command itself, whoever makes the pipe.
      expect(spawned).toHaveLength(ownPipes ? 2 : 1);
      spawned[0]!.stdout!.destroy(error);
    });
    expect(result.state.stateId).toBe('failed');
    expect(reason()).toBe(UNREAD);
    expect(step().result).toBeUndefined();
    expect(step().record).toMatchObject({ exitStatus: 0 });
  });

  it.skipIf(process.platform === 'win32')(
    'keeps an output whole though the relay of standard error is killed midway',
    async () => {
      const { result, step } = await midway(() => {
        // The `cat` below the runtime's relay, or in the step's group.
        const [flag, { pid }] = own
          ? ['-P', spawned[1]!] as const
          : ['-g', spawned[0]!] as const;
        execFileSync('pkill', ['-KILL', flag, String(pid), '-x', 'cat']);
      }, 'whole');
      expect(existsSync(join(dir, 'after'))).toBe(true);
      expect(result.state.stateId).toBe('done');
      expect(step().result?.stdout).toBe('whole');
    },
  );

  it.each([
    ['through the wait and long after', 8, 0],
    // The stream closes while the host is still taking the status line.
    ['through the wait and closes it before the step settles', 6, 2500],
  ])('rejects an output a descendant holds %s', async (_how, seconds, statusMs) => {
    const { run, step, reason } = harness(
      `printf 'partial\\000'; (sleep ${seconds}; printf more) &`,
      { statusMs },
    );
    expect((await run()).state.stateId).toBe('failed');
    expect(reason()).toBe(UNREAD);
    expect(step().result).toBeUndefined();
    expect(step().record).toMatchObject({ exitStatus: 0 });
  });

  it.each([
    ['while the command runs', 'echo now; echo x > started; sleep 20'],
    ['while it waits for the output to end', 'sleep 20 & echo now; echo x > started'],
  ])('settles an abort %s', async (_when, command) => {
    const { run, step } = harness(command);
    const controller = new AbortController();
    const running = run(controller.signal);
    await vi.waitFor(() => expect(existsSync(join(dir, 'started'))).toBe(true), 5000);
    await new Promise((tick) => setTimeout(tick, 200));
    const abortedAt = performance.now();
    controller.abort(new Error('stop'));
    expect((await running).outcome).toBe('aborted');
    expect(performance.now() - abortedAt).toBeLessThan(4000);
    expect(step().result).toBeUndefined();
  });
});

describe('a kept standard output as a value of the workflow', () => {
  const TEXT = `it's "$(echo run)" \`id\` \\n $HOME <observation> ; exit 9\n  second line\n`;
  const COMMAND = `text='<text>'\necho ran >> calls; printf %s "$text"`;
  const values = { text: TEXT };

  it('reaches a later player prompt and a later command exactly', async () => {
    const { run, prompts, events } = harness(COMMAND, { values });
    const result = await run();
    expect(result.state.stateId).toBe('done');
    expect(result).toMatchObject({ output: { observation: TEXT } });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(`Explain this:\n\n> ${TEXT}`);
    // A trace carries it as it carries a player's result.
    expect(
      events
        .filter(({ topic }) => topic === 'playbook.trace')
        .map(({ payload }) => payload.payload.event?.output?.stdout),
    ).toContain(TEXT);
    expect(readFileSync(join(dir, 'seen'), 'utf8')).toBe(TEXT);
  });

  it('survives a restart from the saved result without running the command again', async () => {
    const lost = harness(COMMAND, { values, loses: true });
    await lost.run();
    const saved = lost.results[0]!;
    expect(saved).toMatchObject({
      kind: 'script',
      result: { guard: 'observed', exitStatus: 0, stdout: TEXT },
    });
    const position = structuredClone(lost.starts[0]!);
    // Whoever takes up the step sees the command as it ran.
    expect(position.recoveryCheckpoint!.prompt).toBe(lost.step().record.command);
    position.recoveryCheckpoint = {
      ...position.recoveryCheckpoint!,
      result: JSON.parse(JSON.stringify(saved.result)),
    };

    for (const result of [
      { guard: 'observed', exitStatus: 0 },
      { guard: 'observed', exitStatus: 0, stdout: 7 },
      { guard: 'observed', exitStatus: 0, stdout: 'a\0' },
      { guard: 'observed', exitStatus: 0, stdout: 'a\uD800' },
      { guard: 'observed', exitStatus: 0, stdout: 'x'.repeat(KEPT_STDOUT_BYTES + 1) },
      // One character fewer than the bound in length, and past it in bytes.
      { guard: 'observed', exitStatus: 0, stdout: `${'x'.repeat(KEPT_STDOUT_BYTES - 2)}中` },
      { guard: 'observed', exitStatus: 0, stdout: TEXT, extra: true },
      { guard: 'observed', exitStatus: 3, stdout: TEXT },
      { guard: 'refused', exitStatus: -5, stdout: TEXT },
    ]) {
      const invalid = structuredClone(position);
      invalid.recoveryCheckpoint = { ...invalid.recoveryCheckpoint!, result };
      const refused = lost.create();
      await expect(
        refused.restore!({ ...SESSION, cwd: dir, ports: lost.ports }, invalid),
      ).rejects.toThrow(/saved step result/);
      await refused.dispose();
    }

    const next = harness(COMMAND, { values });
    const runtime = next.create();
    try {
      await runtime.restore!({ ...SESSION, cwd: dir, ports: next.ports }, position);
      const action = runtime
        .describe!()
        .actions.find(({ id }) => id.startsWith('retry:'))!;
      expect(action.label).toContain('saved result');
      await runtime.apply!({
        actionId: action.id,
        key: 'Boss accepts',
        signal: new AbortController().signal,
      });
    } finally {
      await runtime.dispose();
    }
    expect(next.prompts[0]).toContain(TEXT);
    expect(readFileSync(join(dir, 'seen'), 'utf8')).toBe(TEXT);
    expect(readFileSync(join(dir, 'calls'), 'utf8')).toBe('ran\n');
  });

  it('is absent, and refused on restoration, where the invocation keeps none', async () => {
    const plain = harness('echo out; echo err >&2', { keeps: false });
    // Without the value the machine refuses the declared field.
    expect((await plain.run()).state.stateId).toBe('failed');
    expect(plain.step().result).toStrictEqual({ guard: 'observed', exitStatus: 0 });
    expect(plain.step().record).toMatchObject({ output: 'out\nerr\n' });

    const position = structuredClone(plain.starts[0]!);
    position.recoveryCheckpoint = {
      ...position.recoveryCheckpoint!,
      result: { guard: 'observed', exitStatus: 0, stdout: 'out\n' },
    };
    const runtime = plain.create();
    await expect(
      runtime.restore!({ ...SESSION, cwd: dir, ports: plain.ports }, position),
    ).rejects.toThrow(/saved step result/);
    await runtime.dispose();
  });
});

describe('a saved result of an invocation that is no script', () => {
  it('needs its required fields whatever else its input carries', async () => {
    const starts: PlaybookRuntimeSnapshot[] = [];
    const ports: PlaybookPorts = {
      ...harness('true').ports,
      callCaptain: async () => ({ status: 'ok', finalText: 'Ship it.' }),
      callJudge: async () => '{"guard":"answered"}',
      recordStep: async (step, position) => {
        if (step.result !== undefined) throw new Error('Lost process after saving output');
        if (position !== undefined) {
          starts.push(assertPlaybookRuntimeSnapshot(position, 'ask'));
        }
      },
    };
    const create = () =>
      createXStatePlaybookRuntime(
        createMachine({
          id: 'ask',
          initial: 'ready',
          states: {
            ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: 'ask' } },
            ask: {
              meta: meta('ask'),
              tags: ['playbook.busy'],
              invoke: {
                src: 'captain',
                input: {
                  stateId: 'ask',
                  sourceItem: 'ask-1',
                  prompt: 'Answer.',
                  result: {
                    answered: 'Captain answered. Output shall include `response: <verbatim final text>`.',
                  },
                  keepStdout: true,
                },
                onDone: 'done',
                onError: 'failed',
              },
            },
            failed: { meta: meta('failed'), tags: ['playbook.parked'], on: { START: 'ask' } },
            done: { meta: meta('done', { terminal: 'success' }), type: 'final' },
          },
        }) as never,
        {
          label: 'ask',
          compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
          snapshotOptions: () => ({}),
          entryEvent: { type: 'START', textField: 'task' },
          roleStates: {},
          outcomeAuthority: { governedPlayerStates: {} },
        },
      )({});
    const session = { ...SESSION, playbookId: 'ask', ports };
    const lost = create();
    await lost.init(session);
    await lost.handleBossInput({ text: 'Go', signal: new AbortController().signal });
    await lost.dispose();
    const restore = async (result: object) => {
      const position = structuredClone(starts[0]!);
      position.recoveryCheckpoint = { ...position.recoveryCheckpoint!, result } as never;
      const runtime = create();
      try {
        await runtime.restore!(session, position);
      } finally {
        await runtime.dispose();
      }
    };
    await expect(restore({ guard: 'answered' })).rejects.toThrow(
      'saved step result is missing response',
    );
    await restore({ guard: 'answered', response: 'Ship it.' });
  });
});

describe('a command that reads a kept output', () => {
  it.each([
    ['runs on an empty output', 'exit 0', 'done', ''],
    ['does not run where no result kept one', 'echo out; exit 3', 'failed', undefined],
  ] as const)('%s', async (_what, command, stateId, seen) => {
    const { run, step, reason } = harness(command, { onRefusal: 'keeps none and goes on' });
    expect((await run()).state.stateId).toBe(stateId);
    // The engine returns the output either way; the machine keeps what the
    // result declares.
    expect(step().result!.stdout).toBe(seen ?? 'out\n');
    expect(reason('record')).toBe(
      seen === undefined ? 'script observe-3 did not run: <observation> has no value' : undefined,
    );
    expect(existsSync(join(dir, 'seen'))).toBe(seen !== undefined);
    if (seen !== undefined) expect(readFileSync(join(dir, 'seen'), 'utf8')).toBe(seen);
  });
});

describe('the values of a command', () => {
  it('reach it exactly, each as one literal put in once', async () => {
    const a = `it's "$(touch ran)" \`touch ran\` \\n $& $1 '<b-c>'\n`;
    const { run, step } = harness(
      `a='<a>'\nb='<b-c>'\ne='<empty#>'\nprintf '%s|' "$a" "$b" "$e" '<a>'`,
      {
        values: { a, 'b-c': `'; touch ran; '`, 'empty#': '' },
      },
    );
    expect((await run()).state.stateId).toBe('done');
    expect(step().result!.stdout).toBe(`${a}|'; touch ran; '||${a}|`);
    expect(existsSync(join(dir, 'ran'))).toBe(false);
    const word = String.raw`'it'\''s "$(touch ran)" ${'`touch ran`'} \n $& $1 '\''<b-c>'\''` + "\n'";
    expect(step().record.command).toBe(
      `a=${word}\nb=${String.raw`''\''; touch ran; '\'''`}\ne=''\nprintf '%s|' "$a" "$b" "$e" ${word}`,
    );
  });

  const NOTE = `note='<note>'\nprintf %s "$note" > note`;
  it.each([
    ['absent', {}, 'has no value'],
    ['unset', { note: undefined }, 'has no value'],
    ['null', { note: null }, 'is not a string'],
    ['a number', { note: 7 }, 'is not a string'],
    ['text with a NUL', { note: 'a\0b' }, 'holds a NUL'],
  ])('reject the step before anything runs where one is %s', async (_what, values, why) => {
    const { create, step, reason, starts, ports } = harness(NOTE, { values });
    const nothingRan = () => {
      expect(starts).toEqual([]);
      expect(spawned).toEqual([]);
      expect(step().record).toBeUndefined();
      expect(existsSync(join(dir, 'note'))).toBe(false);
    };
    const first = create();
    let parked: PlaybookRuntimeSnapshot;
    try {
      await first.init({ ...SESSION, cwd: dir, ports });
      const { state } = await first.handleBossInput({ text: 'Go', signal: new AbortController().signal });
      expect(state.stateId).toBe('failed');
      parked = structuredClone(first.exportSnapshot!()!);
    } finally {
      await first.dispose();
    }
    expect(reason()).toBe(`script observe-1 did not run: <note> ${why}`);
    nothingRan();

    // A restored retry meets the same refusal.
    const runtime = create();
    try {
      await runtime.restore!({ ...SESSION, cwd: dir, ports }, parked);
      const { id } = runtime.describe!().actions.find((action) => action.id.startsWith('retry:'))!;
      await runtime.apply!({ actionId: id, key: 'Boss retries', signal: new AbortController().signal });
      expect(runtime.describe!().state.stateId).toBe('failed');
    } finally {
      await runtime.dispose();
    }
    nothingRan();
  });

  it('may lack one the command does not name', async () => {
    const { run } = harness(NOTE, { values: { note: 'x', other: undefined } });
    expect((await run()).state.stateId).toBe('done');
    expect(readFileSync(join(dir, 'note'), 'utf8')).toBe('x');
  });

  it.each([
    ['no record', NOTE, null],
    ['no record, though its command names no value', 'printf x > note', null],
    ['a list', NOTE, ['x']],
  ])('refuse a step whose input carries %s', async (_what, command, values) => {
    const { run, reason, starts, step } = harness(command, { values });
    expect((await run()).state.stateId).toBe('failed');
    expect(reason()).toBe('script observe-1 did not run: its input has no values');
    expect(starts).toEqual([]);
    expect(spawned).toEqual([]);
    expect(step().record).toBeUndefined();
    expect(existsSync(join(dir, 'note'))).toBe(false);
  });
});

describe('createKeptStdout', () => {
  const keep = (...chunks: (string | Buffer)[]) => {
    const kept = createKeptStdout();
    for (const chunk of chunks) kept.push(Buffer.from(chunk as string));
    return kept;
  };
  it('takes for whole what its caller read whole, whatever the bytes say', () => {
    expect(keep('a', 'b').read(true)).toBe('ab');
    expect(keep().read(true)).toBe('');
    for (const chunks of [['ab'], ['ab\0'], []]) {
      expect(() => keep(...chunks).read(false)).toThrow('could not be read to its end');
    }
  });

  it('returns only what a saved result may hold', () => {
    const value = `\uFEFF${'x'.repeat(KEPT_STDOUT_BYTES - 6)}中`;
    expect(isKeptStdout(keep(value).read(true))).toBe(true);
    for (const bytes of [`${value}x`, 'a\0', Buffer.from([0x61, 0xff])]) {
      expect(() => keep(bytes).read(true)).toThrow('its standard output');
    }
    for (const saved of [`${value}x`, 'a\0', 'a\uDC00', 7, null, undefined]) {
      expect(isKeptStdout(saved)).toBe(false);
    }
  });
});
