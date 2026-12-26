// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assign, createMachine } from 'xstate';
import { describe, expect, it } from 'vitest';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from './xstate-runtime.js';
import type {
  PlaybookPorts,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
  PlaybookTraceEvent,
} from './runtime.js';

const metadata = (stateId: string, description: string, role?: string) => ({
  playbook: { stateId, description, ...(role ? { role } : {}) },
});
const machine = createMachine(
  {
    id: 'recovery-flow',
    initial: 'ready',
    context: { task: '', prior: '' },
    states: {
      ready: {
        tags: ['playbook.parked'],
        meta: metadata('ready', 'Waiting'),
        on: {
          START: {
            target: 'first',
            actions: assign({ task: ({ event }) => event.text }),
          },
        },
      },
      first: {
        tags: ['playbook.busy'],
        meta: metadata('first', 'Write the first draft', 'worker'),
        invoke: {
          src: 'player',
          input: ({ context }) => ({
            stateId: 'first',
            role: 'worker',
            sourceItem: 'FLOW-1',
            prompt: `First: ${context.task}`,
            result: { done: 'The first draft is written.' },
          }),
          onDone: {
            target: 'second',
            actions: [
              assign({ prior: () => 'first-completed' }),
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'first',
                  target: 'second',
                  acceptedOutcome: 'done',
                },
              },
            ],
          },
          onError: {
            target: 'failed',
            actions: assign({ lastError: ({ event }) => event.error }),
          },
        },
      },
      second: {
        tags: ['playbook.busy'],
        meta: metadata('second', 'Check the draft', 'worker'),
        invoke: {
          src: 'player',
          input: ({ context }) => ({
            stateId: 'second',
            role: 'worker',
            sourceItem: 'FLOW-2',
            prompt: `Second: ${context.task}; ${context.prior}`,
            result: { done: 'The check is complete.' },
          }),
          onDone: {
            target: 'done',
            actions: {
              type: 'playbook.acceptedOutcome',
              params: {
                source: 'second',
                target: 'done',
                acceptedOutcome: 'done',
              },
            },
          },
          onError: {
            target: 'failed',
            actions: assign({ lastError: ({ event }) => event.error }),
          },
        },
      },
      failed: {
        tags: ['playbook.parked'],
        meta: metadata('failed', 'The flow needs recovery'),
        on: { START: 'first' },
      },
      done: { type: 'final', meta: metadata('done', 'Finished') },
    },
  },
  { actions: { 'playbook.acceptedOutcome': () => undefined } },
);
const createRuntime = createXStatePlaybookRuntime(machine, {
  label: 'recovery-flow',
  compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: {
    first: { role: 'worker', label: 'Write the first draft' },
    second: { role: 'worker', label: 'Check the draft' },
  },
  outcomeAuthority: {
    governedPlayerStates: {
      first: {
        done: { fields: {} },
      },
      second: { done: { fields: {} } },
    },
  },
});

describe('interrupted-step recovery', () => {
  for (const restored of [false, true])
    for (const failureKind of ['player', 'judge', 'blocked-judge', 'missing-transition']) {
      const failedJudge = ['judge', 'blocked-judge'].includes(failureKind);
      const missingTransition = failureKind === 'missing-transition';
      it(`keeps the finished step after ${failureKind} failure (${restored ? 'restored' : 'live'})`, async () => {
        let runtime: ReturnType<typeof createRuntime> | undefined;
        try {
          let judgeCalls = 0;
          const calls: string[] = [];
          let fail = true;
          let judgeReply = '{"guard":"done"}';
          const ports: PlaybookPorts = {
            callPlayer: async (_role, prompt) => {
              calls.push(prompt);
              // DR-090 §3, call-continuation-18: the body follows the role line and the instruction line.
              if (prompt.replace(/^Role: [^\n]*\n[^\n]*\n\n/, '').startsWith('First:')) {
                return { status: 'ok', finalText: 'First draft written.' };
              }
              if (fail && !failedJudge && !missingTransition)
                return {
                  status: 'error',
                  error: 'ECONNRESET: injected player network interruption',
                };
              return { status: 'ok', finalText: missingTransition ? 'Boss must decide whether to keep the data; no declared path requests that decision.' : 'Check passed.' };
            },
            callJudge: async (prompt) => {
              judgeCalls++;
              if (missingTransition && calls.length === 2) {
                expect(prompt).toContain('If the player output is no declared outcome');
                return '{"reading":"none-can-fit","account":"Boss must choose whether to keep the data, but the playbook offers only done."}';
              }
              if (fail && failedJudge)
                throw new Error(
                  'ECONNRESET: injected judge network interruption',
                );
              return judgeReply;
            },
            callCaptain: async () => {
              throw Error('unexpected Captain call');
            },
            callPlaybook: async () => {
              throw Error('unexpected child');
            },
            emitStatus: async () => {},
            emitTelemetry: async () => {},
          };
          const id = randomUUID();
          const session: PlaybookSession = {
            sessionId: id,
            rootSessionId: id,
            playbookId: 'recovery-flow',
            depth: 0,
            ports,
          };
          runtime = createRuntime({});
          await runtime.init(session);
          const first = await runtime.handleBossInput({
            text: 'original task',
            signal: new AbortController().signal,
          });
          expect(first.outcome).toBe('failed');
          expect(calls).toHaveLength(failedJudge ? 1 : 2);
          const snapshot = JSON.parse(
            JSON.stringify(runtime.exportSnapshot!()),
          ) as PlaybookRuntimeSnapshot;
          expect(snapshot.recoveryCheckpoint?.stateId).toBe(
            failedJudge ? 'first' : 'second',
          );
          if (restored) {
            await runtime.dispose();
            for (const corrupt of [
              (value: PlaybookRuntimeSnapshot) => {
                value.recoveryCheckpoint = {
                  ...value.recoveryCheckpoint!,
                  stateId: 'missing',
                };
              },
              (value: PlaybookRuntimeSnapshot) => {
                (value.recoveryCheckpoint!.machine as any).children = {};
              },
              (value: PlaybookRuntimeSnapshot) => {
                value.recoveryCheckpoint!.stateId = 'ready';
                (value.recoveryCheckpoint!.machine as any).value = 'ready';
              },
              (value: PlaybookRuntimeSnapshot) => {
                const child = Object.values((value.recoveryCheckpoint!.machine as any).children)[0] as any;
                child.snapshot.input.stateId = 'another-invocation';
              },
              (value: PlaybookRuntimeSnapshot) => {
                const child = Object.values((value.recoveryCheckpoint!.machine as any).children)[0] as any;
                child.src = 'captain';
              },
            ]) {
              const invalid = JSON.parse(JSON.stringify(snapshot));
              corrupt(invalid);
              const refused = createRuntime({});
              await expect(refused.restore!(session, invalid)).rejects.toThrow(
                /recovery[Cc]heckpoint|recovery checkpoint/,
              );
              await refused.dispose();
              expect(calls).toHaveLength(failedJudge ? 1 : 2);
            }
            runtime = createRuntime({});
            await runtime.restore!(session, snapshot);
            expect(calls).toHaveLength(failedJudge ? 1 : 2);
          }
          if (missingTransition) {
            const account = 'Boss must choose whether to keep the data, but the playbook offers only done.';
            expect(judgeCalls).toBe(2);
            expect(runtime.describe!().recovery?.evidence).toEqual({
              declaredResults: { done: 'The check is complete.' },
              savedPlayerText: 'Boss must decide whether to keep the data; no declared path requests that decision.',
            });
            expect(runtime.describe!().lastError).toMatchObject({ cause: { code: 'no-outcome', evidence: { reply: 'none-can-fit', account } } });
            // recovery-10: a reply read as no outcome needs another exchange, not another reading.
            expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:step']);
            return;
          }
          const actionId = failedJudge ? 'retry:adjudication' : 'retry:step';
          expect(runtime.describe!().actions).toContainEqual({
            id: actionId,
            label: failedJudge
              ? 'Retry assessment of the saved result'
              : "Retry in a new conversation with the step's whole instruction: Check the draft",
          });
          fail = false;
          if (failureKind === 'blocked-judge') {
            const account = 'No declared result allows this draft.';
            judgeReply = JSON.stringify({ reading: 'none-can-fit', account });
            expect(await runtime.apply!({ actionId, key: 'blocked-assessment', signal: new AbortController().signal })).toMatchObject({ disposition: 'failed' });
            for (const again of [false, true]) {
              if (again) {
                const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!()));
                await runtime.dispose();
                runtime = createRuntime({});
                await runtime.restore!(session, saved);
              }
              expect(runtime.describe!().lastError).toMatchObject({ cause: { code: 'no-outcome', evidence: { reply: 'none-can-fit', account } } });
              expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:START']);
            }
            expect(calls).toHaveLength(1);
            expect(judgeCalls).toBe(2);
            return;
          }
          if (failedJudge) {
            // Judging a saved reply again is always allowed; each judging has its own one correction.
            for (const invalid of ['not JSON', '{"guard":"unknown"}']) {
              judgeReply = invalid;
              expect(
                await runtime.apply!({
                  actionId,
                  key: invalid,
                  signal: new AbortController().signal,
                }),
              ).toMatchObject({ disposition: 'failed' });
              expect(calls).toHaveLength(1);
              expect(runtime.describe!().actions[0]?.id).toBe(actionId);
            }
            expect(judgeCalls).toBe(5);
            judgeReply = '{"guard":"done"}';
          }
          const receipt = await runtime.apply!({
            actionId,
            key: 'recover-once',
            signal: new AbortController().signal,
          });
          expect(receipt, JSON.stringify(receipt)).toMatchObject({
            disposition: 'executed',
            run: { outcome: 'terminal' },
          });
          expect(calls).toHaveLength(failedJudge ? 2 : 3);
          if (failedJudge) expect(judgeCalls).toBe(7);
          else {
            // call-continuation-15: the retry continues the stopped call as
            // its next exchange; with no session to resume it runs on a new
            // one with the step's prompt, what the call already ran, and the
            // fixed request to go on.
            expect(calls.at(-1)).toBe(
              `${calls[1]}\n\nThis step's call already ran 1 exchange(s) with you in an earlier session. What the step does may already have been done; look before you repeat any of it.\n\nCaptain ⟶\nGo on with the step and reply with its result.`,
            );
          }
          expect(calls.at(-1)).toContain('first-completed');
          expect(
            await runtime.apply!({
              actionId,
              key: 'recover-once',
              signal: new AbortController().signal,
            }),
          ).toEqual(receipt);
          expect(calls).toHaveLength(failedJudge ? 2 : 3);
        } finally {
          await runtime?.dispose();
        }
      });
    }
});

describe('guard admission of recovered player results (recovery-11)', () => {
  for (const source of ['fresh assessment', 'exhausted correction', 'saved actor output'] as const)
    for (const admitted of [false, true])
      for (const restored of source === 'saved actor output' ? [true] : [false, true]) {
        it(`${admitted ? 'admits' : 'refuses'} ${source} at its invocation (${restored ? 'restored' : 'live'})`, async () => {
          const deliveries: unknown[] = [];
          const playerPrompts: string[] = [];
          const judgePrompts: string[] = [];
          const traces: PlaybookTraceEvent[] = [];
          const statuses: string[] = [];
          const savedOutput = source === 'saved actor output';
          const exhausted = source === 'exhausted correction';
          const candidate = { guard: 'done', value: admitted || savedOutput ? 'original task' : 'another task' };
          let judgingInterrupted = !savedOutput;
          const recoveryMachine = createMachine({
            id: 'guarded-recovery',
            initial: 'ready',
            context: { expected: '', lastError: undefined as unknown },
            states: {
              ready: {
                tags: ['playbook.parked'],
                meta: metadata('ready', 'Waiting'),
                on: { START: { target: 'work', actions: assign({ expected: ({ event }) => event.text }) } },
              },
              work: {
                tags: ['playbook.busy'],
                meta: metadata('work', 'Do the requested work', 'worker'),
                invoke: {
                  src: 'player',
                  input: () => ({
                    stateId: 'work', role: 'worker', sourceItem: 'FLOW-1', prompt: 'Do the requested work.',
                    result: { done: 'The work is complete. Output shall include `value: <requested task>` and `report: <verbatim report>`.' },
                  }),
                  onDone: [
                    {
                      guard: ({ context, event }) => {
                        const output = event.output as { guard: string; value: string; report: string };
                        return event.type.startsWith('xstate.done.actor.') && output.guard === 'done' &&
                          output.value === context.expected &&
                          output.report === 'The requested work is done.';
                      },
                      target: 'done',
                      actions: [
                        ({ event }) => { deliveries.push(event.output); },
                        { type: 'playbook.acceptedOutcome', params: { source: 'work', target: 'done', acceptedOutcome: 'done' } },
                      ],
                    },
                    { target: 'unexpected', actions: ({ event }) => { deliveries.push(event.output); } },
                  ],
                  onError: {
                    target: 'failed',
                    // Recovery must use the original invocation's context, rather than this parked one.
                    actions: assign({ expected: () => 'parked context', lastError: ({ event }) => event.error }),
                  },
                },
              },
              failed: {
                tags: ['playbook.parked'], meta: metadata('failed', 'The step needs recovery'),
                on: { START: 'work' },
              },
              done: { type: 'final', meta: metadata('done', 'Finished') },
              unexpected: { type: 'final', meta: metadata('unexpected', 'An unmarked fallback ran') },
            },
          }, { actions: { 'playbook.acceptedOutcome': () => undefined } });
          const createGuardedRuntime = createXStatePlaybookRuntime(recoveryMachine, {
            label: 'guarded-recovery', compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
            snapshotOptions: () => ({}), entryEvent: { type: 'START', textField: 'text' },
            roleStates: { work: { role: 'worker', label: 'Do the requested work' } },
            outcomeAuthority: { governedPlayerStates: { work: { done: {
              fields: { value: 'semantic', report: 'presentation' },
            } } } },
          });
          let runtime: ReturnType<typeof createGuardedRuntime> | undefined;
          try {
            const id = randomUUID();
            const session: PlaybookSession = {
              sessionId: id, rootSessionId: id, playbookId: 'guarded-recovery', depth: 0,
              ports: {
                callPlayer: async (_role, prompt) => {
                  playerPrompts.push(prompt);
                  return { status: 'ok', finalText: 'The requested work is done.' };
                },
                callJudge: async (prompt) => {
                  judgePrompts.push(prompt);
                  if (judgingInterrupted && exhausted) return '{"guard":"done"}';
                  if (judgingInterrupted) throw new Error('Saved-result judgment was interrupted.');
                  return JSON.stringify(candidate);
                },
                recordStep: async (step) => {
                  if (savedOutput && step.result !== undefined) throw new Error('Saved result acknowledgement was lost.');
                },
                callCaptain: async () => { throw new Error('unexpected Captain call'); },
                callPlaybook: async () => { throw new Error('unexpected child call'); },
                emitStatus: async (message) => { statuses.push(message); },
                emitTelemetry: async ({ topic, payload }) => {
                  if (topic === 'playbook.trace') traces.push(payload as PlaybookTraceEvent);
                },
              },
            };
            runtime = createGuardedRuntime({});
            await runtime.init(session);
            expect(await runtime.handleBossInput({ text: 'original task', signal: new AbortController().signal }))
              .toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
            expect(deliveries).toEqual([]);
            const initialPlayerPrompts = [...playerPrompts];
            const initialJudgePrompts = [...judgePrompts];
            if (exhausted) {
              // The step stopped on its second refused reply, and neither is kept.
              expect(runtime.describe!().lastError?.cause).toMatchObject({ evidence: { reason: 'corrective semantic candidate is invalid' } });
              expect(judgePrompts).toHaveLength(2);
            }
            let snapshot = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
            expect(snapshot.machine).toMatchObject({ context: { expected: 'parked context' } });
            expect(snapshot.recoveryCheckpoint?.machine).toMatchObject({ context: { expected: 'original task' } });
            if (savedOutput) {
              expect(snapshot.recoveryCheckpoint?.result).toEqual({ ...candidate, report: 'The requested work is done.' });
              if (!admitted) {
                // The result is still structurally valid, but no longer fits the reconstructed invocation's pin.
                (snapshot.recoveryCheckpoint!.machine as { context: { expected: string } }).context.expected = 'another task';
              }
            }
            if (restored) {
              await runtime.dispose();
              runtime = createGuardedRuntime({});
              await runtime.restore!(session, snapshot);
              expect(playerPrompts).toEqual(initialPlayerPrompts);
              expect(judgePrompts).toEqual(initialJudgePrompts);
            }
            judgingInterrupted = false;
            const actionId = savedOutput ? 'retry:START' : 'retry:adjudication';
            expect(runtime.describe!().actions.map(({ id }) => id)).toContain(actionId);
            // recovery-33: a saved reply and a saved result both go on without Boss.
            const result = await runtime.apply!({ actionId, key: 'consume-saved-result', signal: new AbortController().signal, automatic: true });
            expect(result).toMatchObject(admitted
              ? { disposition: 'executed', run: { outcome: 'terminal', state: { stateId: 'done' } } }
              : { disposition: 'failed' });
            expect(playerPrompts).toEqual(initialPlayerPrompts);
            // One judging, with its one correction where the guard refuses the answer.
            expect(judgePrompts.slice(initialJudgePrompts.length)).toEqual(
              Array.from({ length: savedOutput ? 0 : admitted ? 1 : 2 }, () =>
                expect.stringContaining('The requested work is done.')),
            );
            if (admitted) {
              expect(deliveries).toEqual([{ ...candidate, report: 'The requested work is done.' }]);
              expect(traces.filter(({ type }) => type === 'outcome.accepted')).toEqual([
                expect.objectContaining({ payload: expect.objectContaining({ source: 'work', target: 'done', acceptedOutcome: 'done' }) }),
              ]);
            } else {
              const cause = { code: 'judge-failed', evidence: { reason: savedOutput ? 'saved result does not satisfy its guard' : 'corrective semantic candidate is invalid' } };
              expect(runtime.describe!()).toMatchObject({ state: { stateId: 'failed' }, lastError: { cause } });
              expect(deliveries).toEqual([]);
              expect(traces.filter(({ type }) => type === 'outcome.accepted')).toEqual([]);
              expect(statuses.filter((message) => message.startsWith('→ '))).toEqual([]);
              const judged = [...judgePrompts];
              snapshot = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
              expect(snapshot.recoveryCheckpoint).toBeDefined();
              expect(snapshot.recoveryCheckpoint).not.toHaveProperty('delivered');
              if (savedOutput) expect(snapshot.recoveryCheckpoint?.result).toEqual({
                ...candidate, report: 'The requested work is done.',
              });
              await runtime.dispose();
              runtime = createGuardedRuntime({});
              await runtime.restore!(session, snapshot);
              expect(runtime.describe!()).toMatchObject({ state: { stateId: 'failed' }, lastError: { cause } });
              expect(runtime.exportSnapshot!()?.recoveryCheckpoint).toEqual(snapshot.recoveryCheckpoint);
              expect(runtime.describe!().actions.map(({ id }) => id)).toContain(actionId);
              expect(await runtime.apply!({ actionId, key: 'refuse-retained-result-again', signal: new AbortController().signal }))
                .toMatchObject({ disposition: 'failed' });
              expect(runtime.describe!()).toMatchObject({ state: { stateId: 'failed' }, lastError: { cause } });
              expect(runtime.exportSnapshot!()?.recoveryCheckpoint).toEqual(snapshot.recoveryCheckpoint);
              expect(judgePrompts).toHaveLength(judged.length + (savedOutput ? 0 : 2));
              expect(playerPrompts).toEqual(initialPlayerPrompts);
              expect(deliveries).toEqual([]);
              expect(traces.filter(({ type }) => type === 'outcome.accepted')).toEqual([]);
            }
          } finally {
            await runtime?.dispose();
          }
        });
      }
});

// call-continuation-16: an exchange starts only where its start is saved.
describe('the save before an exchange', () => {
  it.each([false, true])('calls no player where the start of a step was not saved, and counts the exchange (restored: %s)', async (restored) => {
    const positions: PlaybookRuntimeSnapshot[] = [];
    const steps: PlaybookStepRecord[] = [];
    const calls: string[] = [];
    let refuse = true;
    const id = randomUUID();
    const session: PlaybookSession = {
      sessionId: id, rootSessionId: id, playbookId: 'recovery-flow', depth: 0,
      ports: {
        recordStep: async (step, position) => {
          if (step.stateId === 'second' && position !== undefined && refuse) throw new Error('The store is full.');
          steps.push(step);
          if (position !== undefined) positions.push(position);
        },
        callPlayer: async (_role, prompt) => { calls.push(prompt); return { status: 'ok', finalText: 'Step done.' }; },
        callJudge: async () => '{"guard":"done"}',
        callCaptain: async () => { throw Error('unexpected Captain call'); },
        callPlaybook: async () => { throw Error('unexpected child'); },
        emitStatus: async () => {},
        emitTelemetry: async () => {},
      },
    };
    let runtime = createRuntime({});
    await runtime.init(session);
    await expect(runtime.handleBossInput({ text: 'original task', signal: new AbortController().signal }))
      .rejects.toThrow('The store is full.');
    expect(calls).toHaveLength(1);
    // The write may have landed, so the exchange is closed as failed.
    expect(steps.filter(({ stateId }) => stateId === 'second')).toMatchObject([
      { exchange: { ordinal: 1 }, result: { exchange: 'failed' } },
    ]);
    // One position per exchange, naming the call and the exchange it starts.
    expect(positions).toHaveLength(1);
    expect(positions[0]!.recoveryCheckpoint).toMatchObject({ stateId: 'first', call: { exchanges: 1 } });
    if (restored) {
      const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
      await runtime.dispose();
      runtime = createRuntime({});
      await runtime.restore!(session, saved);
    }
    refuse = false;
    expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:step']);
    expect(await runtime.apply!({ actionId: 'retry:step', key: 'again', signal: new AbortController().signal }))
      .toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });
    expect(calls).toHaveLength(2);
    // For the same reason it stays counted.
    expect(calls[1]).toContain('already ran 1 exchange(s)');
    expect(steps.at(-1)).toMatchObject({ stateId: 'second', exchange: { ordinal: 2 }, result: { guard: 'done' } });
    await runtime.dispose();
  });
});

// recovery-3: a finished earlier step does not block the retry of a failed
// invocation that calls no player. A player step finishes, then a script step
// fails; live and JSON-round-tripped restored runtimes advertise and apply the
// retry of that script alone, with its original context and no player call.
describe('the retry of a failed script step after a finished player step (recovery-3)', () => {
  const scriptMachine = createMachine(
    {
      id: 'recovery-script-flow',
      initial: 'ready',
      context: { task: '', prior: '' },
      states: {
        ready: {
          tags: ['playbook.parked'],
          meta: metadata('ready', 'Waiting'),
          on: { START: { target: 'first', actions: assign({ task: ({ event }) => event.text }) } },
        },
        first: {
          tags: ['playbook.busy'],
          meta: metadata('first', 'Write the first draft', 'worker'),
          invoke: {
            src: 'player',
            input: ({ context }) => ({
              stateId: 'first',
              role: 'worker',
              sourceItem: 'FLOW-1',
              prompt: `First: ${context.task}`,
              result: { done: 'The first draft is written.' },
            }),
            onDone: {
              target: 'check',
              actions: [
                assign({ prior: () => 'first-completed' }),
                { type: 'playbook.acceptedOutcome', params: { source: 'first', target: 'check', acceptedOutcome: 'done' } },
              ],
            },
            onError: 'failed',
          },
        },
        check: {
          tags: ['playbook.busy'],
          meta: metadata('check', 'Check the draft'),
          invoke: {
            src: 'script',
            input: ({ context }) => ({
              stateId: 'check',
              sourceItem: 'FLOW-2',
              command: `echo ${context.prior} >> ../runs; test -f ../pass`,
              values: {},
              result: { passed: 'The check passed.', failed: 'The check failed.' },
            }),
            onDone: [
              { guard: ({ event }) => (event.output as { guard: string }).guard === 'passed', target: 'done' },
              { target: 'failed' },
            ],
            onError: 'failed',
          },
        },
        failed: {
          tags: ['playbook.parked'],
          meta: metadata('failed', 'The flow needs recovery'),
          on: { START: 'first' },
        },
        done: { type: 'final', meta: metadata('done', 'Finished') },
      },
    },
    { actions: { 'playbook.acceptedOutcome': () => undefined } },
  );

  const createScriptRuntime = createXStatePlaybookRuntime(scriptMachine, {
    label: 'recovery-script-flow',
    compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'text' },
    roleStates: { first: { role: 'worker', label: 'Write the first draft' } },
    outcomeAuthority: {
      governedPlayerStates: { first: { done: { fields: {} } } },
    },
  });

  // playbook-runtime-121
  it('refuses a session that names no absolute cwd for a machine that runs a command', async () => {
    const calls: string[] = [];
    const call = (port: string) => async () => { calls.push(port); throw new Error(`unexpected ${port}`); };
    const ports = Object.fromEntries(
      ['callPlayer', 'callJudge', 'callCaptain', 'callPlaybook', 'emitStatus', 'emitTelemetry']
        .map((port) => [port, call(port)]),
    ) as unknown as PlaybookPorts;
    const id = randomUUID();
    const session: PlaybookSession = { sessionId: id, rootSessionId: id, playbookId: 'recovery-flow', depth: 0, ports };
    for (const [create, cwd, refusal] of [
      [createScriptRuntime, undefined, 'must name the absolute cwd'],
      [createScriptRuntime, 'repo', /cwd/],
      [createRuntime, 'repo', /cwd/],
    ] as const) {
      const runtime = create({});
      await expect(runtime.init({ ...session, ...(cwd === undefined ? {} : { cwd }) })).rejects.toThrow(refusal);
      await runtime.dispose();
    }
    expect(calls).toEqual([]);
    const runtime = createRuntime({});
    await runtime.init({ ...session, ports: { ...ports, emitStatus: async () => {}, emitTelemetry: async () => {} } });
    await runtime.dispose();
  });

  for (const restored of [false, true]) {
    it(`advertises and applies only the failed script step's retry after the finished step (${restored ? 'restored' : 'live'})`, async () => {
      const root = await mkdtemp(join(tmpdir(), 'playbook-step-recovery-script-'));
      const cwd = join(root, 'repo');
      await mkdir(cwd);
      let runtime: ReturnType<typeof createScriptRuntime> | undefined;
      try {
        const calls: string[] = [];
        const ports: PlaybookPorts = {
          callPlayer: async (_role, prompt) => {
            calls.push(prompt);
            return { status: 'ok', finalText: 'First draft written.' };
          },
          callJudge: async () => '{"guard":"done"}',
          callCaptain: async () => { throw Error('unexpected Captain call'); },
          callPlaybook: async () => { throw Error('unexpected child'); },
          emitStatus: async () => {},
          emitTelemetry: async () => {},
        };
        const id = randomUUID();
        const session: PlaybookSession = { sessionId: id, rootSessionId: id, playbookId: 'recovery-script-flow', depth: 0, cwd, ports };
        runtime = createScriptRuntime({});
        await runtime.init(session);
        const first = await runtime.handleBossInput({ text: 'original task', signal: new AbortController().signal });
        expect(first.state.stateId).toBe('failed');
        if (restored) {
          const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
          expect(saved.recoveryCheckpoint?.stateId).toBe('check');
          expect(saved.recoveryCheckpoint).not.toHaveProperty('call');
          await runtime.dispose();
          const adoptedId = randomUUID();
          runtime = createScriptRuntime({});
          await runtime.adopt!({ ...session, sessionId: adoptedId, rootSessionId: adoptedId }, saved, {
            sourceSessionId: id, sourceGenerationId: id,
          });
          // Adoption keeps the stopped step and its controls, and nothing goes on by itself.
          expect(runtime.exportSnapshot!()?.recoveryCheckpoint).toEqual(saved.recoveryCheckpoint);
          expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:step']);
          expect(calls).toHaveLength(1);
          expect(await readFile(join(root, 'runs'), 'utf8')).toBe('first-completed\n');
          await runtime.dispose();
          runtime = createScriptRuntime({});
          await runtime.restore!(session, saved);
          expect(runtime.exportSnapshot!()?.recoveryCheckpoint).toEqual(saved.recoveryCheckpoint);
        }
        // The finished step does not block the script step's retry.
        expect(runtime.describe!().actions).toEqual([
          { id: 'retry:step', label: 'Retry: Check the draft' },
        ]);
        // A script step has no call to follow up.
        expect(await runtime.apply!({
          actionId: 'retry:step', key: 'followed-up', signal: new AbortController().signal, followUp: 'Check it again.',
        })).toEqual({
          disposition: 'rejected',
          reason: "followUp accompanies only the retry that continues a player step's call",
        });
        // recovery-33: only Boss runs a stopped script again.
        expect(await runtime.apply!({
          actionId: 'retry:step', key: 'by-itself', signal: new AbortController().signal, automatic: true,
        })).toMatchObject({ disposition: 'rejected' });
        expect(await readFile(join(root, 'runs'), 'utf8')).toBe('first-completed\n');
        await writeFile(join(root, 'pass'), '');
        const receipt = await runtime.apply!({ actionId: 'retry:step', key: 'retry-check', signal: new AbortController().signal });
        expect(receipt).toMatchObject({ disposition: 'executed', run: { outcome: 'terminal', state: { stateId: 'done' } } });
        // Only the script reran, with its original context; no player call.
        expect(calls).toHaveLength(1);
        expect(await readFile(join(root, 'runs'), 'utf8')).toBe('first-completed\nfirst-completed\n');
      } finally {
        await runtime?.dispose();
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});

// playbook-runtime-118: the actor a state invokes says what its step is, not
// the names a Source gives its input.
it('composes the prompts of a player step with an input named command and a direct-Captain step with one named role', async () => {
  const onError = { target: 'failed', actions: assign({ lastError: ({ event }: any) => event.error }) };
  const factory = createXStatePlaybookRuntime(createMachine({
    id: 'named-inputs', initial: 'ready', context: {},
    states: {
      ready: { tags: ['playbook.parked'], meta: metadata('ready', 'Waiting'), on: { START: 'explain' } },
      explain: {
        tags: ['playbook.busy'], meta: metadata('explain', 'Explain a command', 'worker'),
        invoke: {
          src: 'player',
          input: { stateId: 'explain', role: 'worker', sourceItem: 'FLOW-1', prompt: 'Explain <command>', command: 'touch named-inputs', result: { done: 'It is explained.' } },
          onDone: 'introduce', onError,
        },
      },
      introduce: {
        tags: ['playbook.busy'], meta: metadata('introduce', 'Introduce a role'),
        invoke: {
          src: 'captain',
          input: { stateId: 'introduce', sourceItem: 'FLOW-2', prompt: 'Introduce the <role>.', role: 'auditor', result: { done: 'It is introduced.' } },
          onDone: 'done', onError,
        },
      },
      failed: { tags: ['playbook.parked'], meta: metadata('failed', 'The flow needs recovery') },
      done: { type: 'final', meta: metadata('done', 'Finished') },
    },
  }), {
    label: 'named-inputs', compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}), entryEvent: { type: 'START', textField: 'text' },
    roleStates: { explain: { role: 'worker', label: 'Explain a command' } },
    outcomeAuthority: { governedPlayerStates: { explain: { done: { fields: {} } } } },
  });
  const prompts: string[] = [];
  const saved: Array<string | undefined> = [];
  const id = randomUUID();
  const runtime = factory({});
  try {
    await runtime.init({
      sessionId: id, rootSessionId: id, playbookId: 'named-inputs', depth: 0,
      ports: {
        recordStep: async (_step, position) => { if (position) saved.push(position.recoveryCheckpoint?.prompt); },
        callPlayer: async (_role, prompt) => { prompts.push(prompt); return { status: 'ok', finalText: 'Explained.' }; },
        callCaptain: async (prompt) => { prompts.push(prompt); return { status: 'ok', finalText: 'Introduced.' }; },
        callJudge: async () => '{"guard":"done"}',
        callPlaybook: async () => { throw Error('unexpected child'); },
        emitStatus: async () => {}, emitTelemetry: async () => {},
      },
    });
    expect((await runtime.handleBossInput({ text: 'go', signal: new AbortController().signal })).outcome).toBe('terminal');
    expect(prompts).toEqual([expect.stringMatching(/^Role: worker\n[^]*Explain touch named-inputs$/), 'Introduce the auditor.']);
    expect(saved).toEqual(prompts);
  } finally {
    await runtime.dispose();
  }
});
