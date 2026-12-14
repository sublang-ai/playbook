// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assign, createMachine } from 'xstate';
import { describe, expect, it } from 'vitest';
import { assertPlaybookEffectLedger, attachPlaybookFailureCause, createXStatePlaybookRuntime, isPlaybookEffectLedgerMonotonicExtension, RUNTIME_ABI } from './xstate-runtime.js';
import { createWorktreeHostCapabilities } from '../reference/sdlc/code.playbook/host-capabilities.js';
import type {
  PlaybookFailureCause,
  PlaybookPorts,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookStepRecord,
  PlaybookTraceEvent,
  PlayerCallOptions,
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
        meta: metadata('first', 'Create the first commit', 'worker'),
        invoke: {
          src: 'player',
          input: ({ context }) => ({
            stateId: 'first',
            role: 'worker',
            sourceItem: 'FLOW-1',
            prompt: `First: ${context.task}`,
            result: { done: 'The first commit is complete.' },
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
        meta: metadata('second', 'Check the completed commit', 'worker'),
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
  compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
  snapshotOptions: () => ({}),
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: {
    first: { role: 'worker', label: 'Create the first commit' },
    second: { role: 'worker', label: 'Check the completed commit' },
  },
  outcomeAuthority: {
    governedPlayerStates: {
      first: {
        done: { fields: {}, repositoryDisposition: 'one-descendant-commit' },
      },
      second: { done: { fields: {}, repositoryDisposition: 'unchanged' } },
    },
  },
});

async function initializeWorktree(cwd: string) {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'user.name', 'Recovery Test');
  git('config', 'user.email', 'test@example.invalid');
  await writeFile(join(cwd, 'file.txt'), 'initial\n');
  git('add', '.');
  git('commit', '-qm', 'initial');
  return git;
}

describe('interrupted-step recovery with real Git', () => {
  for (const restored of [false, true])
    for (const failureKind of ['player', 'judge', 'blocked-judge', 'files', 'moved-head', 'missing-transition']) {
      const failedJudge = ['judge', 'blocked-judge'].includes(failureKind);
      const unwantedFiles = ['files', 'moved-head'].includes(failureKind);
      const missingTransition = failureKind === 'missing-transition';
      it(`preserves the commit after ${failureKind} failure (${restored ? 'restored' : 'live'})`, async () => {
        const cwd = await mkdtemp(join(tmpdir(), 'playbook-step-recovery-'));
        let runtime: ReturnType<typeof createRuntime> | undefined;
        try {
          const git = await initializeWorktree(cwd);
          const baseCapabilities = await createWorktreeHostCapabilities({
            cwd,
            playbookId: 'recovery-flow',
            requiredRoleIds: ['worker'],
          });
          let loseAcknowledgement = false;
          let judgeCalls = 0;
          let injectDrift = false;
          const entries: string[] = [];
          const hostCapabilities = {
            ...baseCapabilities,
            ...(failureKind === 'player' ? {
              async preparePlayerEntry({ sourceStateId }: { sourceStateId: string }) {
                entries.push(sourceStateId);
              },
            } : {}),
            repository: {
              ...baseCapabilities.repository,
              async acquire(options: { signal: AbortSignal }) {
                const claim = await baseCapabilities.repository.acquire(options);
                return { assertOwner: () => claim.assertOwner(), async release() {
                  await claim.release();
                  if (injectDrift) { injectDrift = false; await writeFile(join(cwd, 'late-change'), 'concurrent work'); }
                } };
              },
            },
            effectLedger: {
              snapshot: () => baseCapabilities.effectLedger.snapshot(),
              writeAhead: async (commands: any) => {
                const acknowledged =
                  await baseCapabilities.effectLedger.writeAhead(commands);
                if (loseAcknowledgement) {
                  loseAcknowledgement = false;
                  throw new Error('injected disconnect after durable judgment');
                }
                return acknowledged;
              },
            },
          };
          const calls: string[] = [];
          let fail = true;
          let judgeReply = '{"guard":"done"}';
          const ports: PlaybookPorts = {
            callPlayer: async (_role, prompt) => {
              calls.push(prompt);
              // DR-090 §3, call-continuation-18: the body follows the role line and the instruction line.
              if (prompt.replace(/^Role: [^\n]*\n[^\n]*\n\n/, '').startsWith('First:')) {
                await writeFile(join(cwd, 'file.txt'), 'completed\n');
                git('add', '.');
                git('commit', '-qm', 'first step');
                return { status: 'ok', finalText: 'First step committed.' };
              }
              if (fail && unwantedFiles) {
                await writeFile(join(cwd, 'intermediate-output'), 'generated');
                return { status: 'ok', finalText: 'Check passed.' };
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
          runtime = createRuntime({ configuredOptions: {}, hostCapabilities });
          await runtime.init(session);
          const first = await runtime.handleBossInput({
            text: 'original task',
            signal: new AbortController().signal,
          });
          expect(first.outcome).toBe('failed');
          expect(calls).toHaveLength(failedJudge ? 1 : 2);
          expect(git('rev-list', '--count', 'HEAD')).toBe('2');
          const snapshot = JSON.parse(
            JSON.stringify(runtime.exportSnapshot!()),
          ) as PlaybookRuntimeSnapshot;
          expect(snapshot.recoveryCheckpoint?.stateId).toBe(
            failedJudge ? 'first' : 'second',
          );
          expect(snapshot.recoveryCheckpoint?.boundaryPrefix).toBe(
            failedJudge ? 0 : 1,
          );
          if (failureKind === 'player') {
            for (const kind of ['foreign', 'incomplete']) {
              const candidate = JSON.parse(JSON.stringify(snapshot));
              const boundary = candidate.effectLedger.boundaries.at(-1);
              if (kind === 'foreign') boundary.runtimeSessionId = randomUUID();
              else { delete boundary.after; delete boundary.physicalReceipt; delete boundary.check; delete boundary.semanticCandidate; }
              expect(() => assertPlaybookEffectLedger(candidate.effectLedger)).not.toThrow();
              const unsafe = createRuntime({ configuredOptions: {}, hostCapabilities: { ...hostCapabilities, effectLedger: { ...hostCapabilities.effectLedger, snapshot: () => candidate.effectLedger } } });
              try {
                await unsafe.restore!(session, candidate);
                expect(unsafe.describe!().actions.map(({ id }) => id)).not.toContain('retry:step');
                expect(unsafe.describe!().recovery).toBeUndefined();
              } finally { await unsafe.dispose(); }
            }
          }
          if (restored) {
            await runtime.dispose();
            for (const corrupt of [
              (value: PlaybookRuntimeSnapshot) => {
                value.recoveryCheckpoint = {
                  ...value.recoveryCheckpoint!,
                  boundaryPrefix: -1,
                };
              },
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
              const refused = createRuntime({
                configuredOptions: {},
                hostCapabilities,
              });
              await expect(refused.restore!(session, invalid)).rejects.toThrow(
                /recovery[Cc]heckpoint|recovery checkpoint/,
              );
              await refused.dispose();
              expect(calls).toHaveLength(failedJudge ? 1 : 2);
            }
            runtime = createRuntime({
              configuredOptions: {},
              hostCapabilities,
            });
            await runtime.restore!(session, snapshot);
            expect(calls).toHaveLength(failedJudge ? 1 : 2);
          }
          if (missingTransition) {
            expect(judgeCalls).toBe(2);
            const boundary = hostCapabilities.effectLedger.snapshot().boundaries[1]!;
            expect(boundary.semanticCandidate).toEqual({ reading: 'none-can-fit', account: 'Boss must choose whether to keep the data, but the playbook offers only done.' });
            expect(boundary.correctionBudget.spent).toBe(false);
            expect(runtime.describe!().recovery?.evidence).toMatchObject({ savedPlayerText: expect.stringContaining('Boss must decide') });
            expect(runtime.describe!().lastError).toMatchObject({ cause: { code: 'no-outcome', evidence: { reply: 'none-can-fit', account: 'Boss must choose whether to keep the data, but the playbook offers only done.' } } });
            expect(calls).toHaveLength(2);
            return;
          }
          let actionId = failedJudge ? 'retry:adjudication' : unwantedFiles ? 'retry:restored-step' : 'retry:step';
          expect(runtime.describe!().actions).toContainEqual({
            id: actionId,
            label: failedJudge
              ? 'Retry assessment of the saved result'
              : unwantedFiles ? 'Restore the repository and retry the read-only step' : 'Retry: Check the completed commit',
            standing: 'ready',
          });
          if (unwantedFiles) {
            const original = hostCapabilities.effectLedger.snapshot().boundaries[1]!;
            expect(await runtime.apply!({ actionId, key: 'before-repair', signal: new AbortController().signal }))
              .toMatchObject({ disposition: 'failed' });
            expect(calls).toHaveLength(2);
            await rm(join(cwd, 'intermediate-output'));
            expect(runtime.describe!().recovery?.preparation).toContain('read-only');
            expect(original.physicalReceipt?.classification).toBe('concurrent-or-foreign-change');
            // Each base passes before adding only `restored`, so another
            // malformed field cannot make this guard coverage pass by accident.
            const ledger = JSON.parse(JSON.stringify(hostCapabilities.effectLedger.snapshot()));
            const unchanged = { ...original, after: original.baseline,
              physicalReceipt: { classification: 'unchanged', baseline: original.baseline, after: original.baseline } };
            const { after: _after, physicalReceipt: _receipt, check: _check, semanticCandidate: _candidate, ...incomplete } = original;
            const cohortId = randomUUID();
            const cohort = { ...unchanged, cohortId };
            const operationId = randomUUID();
            const witnesses = [
              { ...ledger, boundaries: [ledger.boundaries[0]], target: 0 },
              { ...ledger, boundaries: [ledger.boundaries[0], { ...original, dispositions: ['one-descendant-commit'], physicalReceipt: { ...original.physicalReceipt, classification: 'worktree-only-change' } }], target: 1 },
              { ...ledger, boundaries: [ledger.boundaries[0], { ...unchanged, dispositions: ['one-descendant-commit'] }], target: 1 },
              { ...ledger, boundaries: [ledger.boundaries[0], incomplete], target: 1 },
              { ...ledger, boundaries: [ledger.boundaries[0], { ...incomplete, physicalReceipt: { classification: 'observation-ambiguous', baseline: original.baseline } }], target: 1 },
              { ...ledger, boundaries: [ledger.boundaries[0], cohort, { ...cohort, sequence: 3, boundaryId: randomUUID(), callId: 'peer-call', roleId: 'peer' }], target: 1 },
              { ...ledger, boundaries: [ledger.boundaries[0], { ...unchanged, logicalOperationId: operationId }], logicalOperations: [{ sequence: 1, operationId, playbookId: original.playbookId, runtimeSessionId: original.runtimeSessionId, boundaryIds: [original.boundaryId], originalBaseline: original.baseline, checkpointRestorationEligible: false }], target: 1 },
            ];
            for (const { target, ...witness } of witnesses) {
              expect(() => assertPlaybookEffectLedger(witness)).not.toThrow();
              const corrupted = JSON.parse(JSON.stringify(witness));
              corrupted.boundaries[target].restored = corrupted.boundaries[target].baseline;
              expect(() => assertPlaybookEffectLedger(corrupted)).toThrow('.restored requires');
            }
            const mismatched = JSON.parse(JSON.stringify(ledger));
            mismatched.boundaries[1].restored = original.after;
            expect(() => assertPlaybookEffectLedger(mismatched)).toThrow('.restored requires');
            if (failureKind === 'moved-head') {
              git('commit', '--allow-empty', '-qm', 'external commit');
              expect(await runtime.apply!({ actionId, key: 'moved-head', signal: new AbortController().signal })).toMatchObject({ disposition: 'failed' });
              expect(calls).toHaveLength(2);
              expect(runtime.describe!().state.stateId).toBe('failed');
              return;
            }
            if (!restored) {
              injectDrift = true;
              expect(await runtime.apply!({ actionId, key: 'drift-after-check', signal: new AbortController().signal })).toMatchObject({ disposition: 'failed' });
              expect(calls).toHaveLength(2);
              actionId = 'retry:step';
              expect(await runtime.apply!({ actionId, key: 'still-drifted', signal: new AbortController().signal })).toMatchObject({ disposition: 'failed' });
              expect(calls).toHaveLength(2);
              await rm(join(cwd, 'late-change'));
            }
          }
          let repeatedCalls = 0;
          if (unwantedFiles) {
            // The repaired read-only call can itself fail again. Its checkpoint
            // must replace the old one, so a second exact repair remains possible.
            const nextBoundaryPrefix = hostCapabilities.effectLedger.snapshot().boundaries.length;
            expect(await runtime.apply!({ actionId, key: 'second-stray-file', signal: new AbortController().signal })).toMatchObject({ disposition: 'failed' });
            repeatedCalls = 1;
            expect(runtime.exportSnapshot!()!.recoveryCheckpoint!.boundaryPrefix).toBe(nextBoundaryPrefix);
            expect(runtime.describe!().actions.map(({ id }) => id)).toContain('retry:restored-step');
            await rm(join(cwd, 'intermediate-output'));
            actionId = 'retry:restored-step';
          }
          fail = false;
          if (failureKind === 'blocked-judge') {
            judgeReply = '{"reading":"none-can-fit","account":"No declared result allows this completed commit."}';
            expect(await runtime.apply!({ actionId, key: 'blocked-assessment', signal: new AbortController().signal })).toMatchObject({ disposition: 'failed' });
            expect(runtime.describe!().lastError).toMatchObject({ cause: { code: 'no-outcome', evidence: { reply: 'none-can-fit', account: 'No declared result allows this completed commit.' } } });
            expect(hostCapabilities.effectLedger.snapshot().boundaries[0]!.semanticCandidate).toEqual({ reading: 'none-can-fit', account: 'No declared result allows this completed commit.' });
            expect(runtime.describe!().actions.map(({ id }) => id)).not.toContain(actionId);
            expect(calls).toHaveLength(1);
            expect(judgeCalls).toBe(2);
            expect(git('rev-list', '--count', 'HEAD')).toBe('2');
            return;
          }
          if (failedJudge) {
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
              expect(
                hostCapabilities.effectLedger.snapshot().boundaries[0]
                  ?.semanticCandidate,
              ).toBeUndefined();
              expect(git('rev-list', '--count', 'HEAD')).toBe('2');
            }
            judgeReply = '{"guard":"done"}';
          }
          if (failedJudge && restored) {
            loseAcknowledgement = true;
            expect(
              await runtime.apply!({
                actionId,
                key: 'interrupted-ack',
                signal: new AbortController().signal,
              }),
            ).toMatchObject({ disposition: 'failed' });
            expect(calls).toHaveLength(1);
            expect(judgeCalls).toBe(4);
            const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!()));
            await runtime.dispose();
            runtime = createRuntime({
              configuredOptions: {},
              hostCapabilities,
            });
            await runtime.restore!(session, saved);
            expect(runtime.describe!().actions[0]?.id).toBe(actionId);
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
          expect(calls).toHaveLength(failedJudge ? 2 : 3 + repeatedCalls);
          if (failedJudge) expect(judgeCalls).toBe(5);
          if (failureKind === 'player') {
            // call-continuation-15: the retry continues the stopped call as
            // its next exchange; with no session to resume it runs on a new
            // one with the step's prompt, the receipt's account of the call's
            // work, and the fixed request to go on.
            expect(calls.at(-1)).toBe(
              `${calls[1]}\n\nThis step's call already ran 1 exchange(s) with you in an earlier session. The repository shows it made no new commit and left no work uncommitted. What the step does outside the repository may already have been done; do not repeat it.\n\nCaptain ⟶\nGo on with the step and reply with its result.`,
            );
            expect(entries).toEqual(['first', 'second']);
          } else if (unwantedFiles) {
            // recovery-12 / call-continuation-3: the restoration continues
            // the held call as its next exchange, whose message tells the
            // player the repository was returned — never the step afresh.
            // call-continuation-16: the two exchanges its host refused above
            // never started, so they take no place in the count.
            expect(calls.at(-1)).toBe(
              `${calls[1]}\n\nThis step's call already ran 2 exchange(s) with you in an earlier session. The repository shows it made no new commit and left no work uncommitted. What the step does outside the repository may already have been done; do not repeat it.\n\nCaptain ⟶\nThe repository was returned to the state this call last left it in; this step may change nothing in it.\nGo on with the step and reply with its result.`,
            );
          } else if (!failedJudge) expect(calls.at(-1)).toBe(calls[1]);
          expect(calls.at(-1)).toContain('first-completed');
          if (unwantedFiles) {
            const saved = hostCapabilities.effectLedger.snapshot().boundaries[1]!;
            expect(saved.physicalReceipt?.classification).toBe('concurrent-or-foreign-change');
            expect(saved.restored).toEqual(saved.baseline);
            const current = hostCapabilities.effectLedger.snapshot();
            const removed = JSON.parse(JSON.stringify(current));
            delete removed.boundaries[1].restored;
            expect(isPlaybookEffectLedgerMonotonicExtension(current as any, removed)).toBe(false);
          }
          expect(git('rev-list', '--count', 'HEAD')).toBe('2');
          expect(
            await runtime.apply!({
              actionId,
              key: 'recover-once',
              signal: new AbortController().signal,
            }),
          ).toEqual(receipt);
          expect(calls).toHaveLength(failedJudge ? 2 : 3 + repeatedCalls);
        } finally {
          await runtime?.dispose();
          await rm(cwd, { recursive: true, force: true });
        }
      });
    }
});

describe('guard admission of recovered player results (recovery-11)', () => {
  for (const source of ['fresh assessment', 'standalone assessment', 'retained assessment', 'saved actor output'] as const)
    for (const admitted of [false, true])
      for (const restored of source === 'fresh assessment' ? [false, true] : [true]) {
        it(`${admitted ? 'admits' : 'refuses'} ${source} at its invocation (${restored ? 'restored' : 'live'})`, async () => {
          const cwd = await mkdtemp(join(tmpdir(), 'playbook-recovery-admission-'));
          const deliveries: unknown[] = [];
          const playerPrompts: string[] = [];
          const judgePrompts: string[] = [];
          const traces: PlaybookTraceEvent[] = [];
          const statuses: string[] = [];
          const savedOutput = source === 'saved actor output';
          const standalone = source === 'standalone assessment';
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
                meta: metadata('work', 'Commit the requested change', 'worker'),
                invoke: {
                  src: 'player',
                  input: () => ({
                    stateId: 'work', role: 'worker', sourceItem: 'FLOW-1', prompt: 'Commit the requested change.',
                    result: { done: 'The work is complete. Output shall include `value: <requested task>`, `revision: <committed revision>`, and `report: <verbatim report>`.' },
                  }),
                  onDone: [
                    {
                      guard: ({ context, event }) => {
                        const output = event.output as { guard: string; value: string; revision: string; report: string };
                        return event.type.startsWith('xstate.done.actor.') && output.guard === 'done' &&
                          output.value === context.expected && /^[a-f0-9]{40}$/.test(output.revision) &&
                          output.report === 'The requested change is committed.';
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
            label: 'guarded-recovery', compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
            snapshotOptions: () => ({}), entryEvent: { type: 'START', textField: 'text' },
            roleStates: { work: { role: 'worker', label: 'Commit the requested change' } },
            outcomeAuthority: { governedPlayerStates: { work: { done: {
              fields: { value: 'semantic', revision: 'effect', report: 'presentation' },
              repositoryDisposition: 'one-descendant-commit',
            } } } },
          });
          let runtime: ReturnType<typeof createGuardedRuntime> | undefined;
          try {
            const git = await initializeWorktree(cwd);
            const hostOptions = { cwd, playbookId: 'guarded-recovery', requiredRoleIds: ['worker'] };
            let hostCapabilities = await createWorktreeHostCapabilities(hostOptions);
            const id = randomUUID();
            const session: PlaybookSession = {
              sessionId: id, rootSessionId: id, playbookId: 'guarded-recovery', depth: 0,
              ports: {
                callPlayer: async (_role, prompt) => {
                  playerPrompts.push(prompt);
                  await writeFile(join(cwd, 'file.txt'), 'completed\n');
                  git('add', 'file.txt');
                  git('commit', '-qm', 'complete requested change');
                  return { status: 'ok', finalText: 'The requested change is committed.' };
                },
                callJudge: async (prompt) => {
                  judgePrompts.push(prompt);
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
            runtime = createGuardedRuntime({ configuredOptions: {}, hostCapabilities });
            await runtime.init(session);
            expect(await runtime.handleBossInput({ text: 'original task', signal: new AbortController().signal }))
              .toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
            const head = git('rev-parse', 'HEAD');
            const initial = hostCapabilities.effectLedger.snapshot();
            const boundary = initial.boundaries[0]!;
            expect(boundary).toMatchObject({ sourceStateId: 'work', physicalReceipt: { classification: 'one-descendant-commit', commitOid: head }, correctionBudget: { spent: false } });
            if (!savedOutput) {
              expect(initial.logicalOperations).toEqual([
                expect.objectContaining({ operationId: boundary.logicalOperationId, boundaryIds: [boundary.boundaryId] }),
              ]);
              expect(initial.logicalOperations[0]).not.toHaveProperty('logicalReceipt');
            }
            expect(deliveries).toEqual([]);
            const initialPlayerPrompts = [...playerPrompts];
            const initialJudgePrompts = [...judgePrompts];
            if (source === 'retained assessment') {
              // Model an acknowledged candidate whose delivery was interrupted, leaving its call open.
              await hostCapabilities.effectLedger.writeAhead([{
                kind: 'replace-boundaries', replacements: [{ expected: boundary, next: { ...boundary, semanticCandidate: candidate } }],
              }]);
            }
            let snapshot = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
            expect(snapshot.machine).toMatchObject({ context: { expected: 'parked context' } });
            expect(snapshot.recoveryCheckpoint?.machine).toMatchObject({ context: { expected: 'original task' } });
            if (savedOutput) {
              expect(snapshot.recoveryCheckpoint?.result).toEqual({ ...candidate, revision: head, report: 'The requested change is committed.' });
              if (!admitted) {
                // The result is still structurally valid, but no longer fits the reconstructed invocation's pin.
                (snapshot.recoveryCheckpoint!.machine as { context: { expected: string } }).context.expected = 'another task';
              }
            }
            if (restored) {
              await runtime.dispose();
              if (standalone) {
                // A standalone commit has no open operation. Its unresolved
                // boundary is the only fence against repeating the work.
                const { logicalOperationId: _operation, ...single } = boundary;
                const effectLedger = assertPlaybookEffectLedger({
                  ...initial, boundaries: [single], logicalOperations: [],
                });
                hostCapabilities = await createWorktreeHostCapabilities({ ...hostOptions, effectLedger });
                snapshot = { ...snapshot, effectLedger };
              }
              runtime = createGuardedRuntime({ configuredOptions: {}, hostCapabilities });
              await runtime.restore!(session, snapshot);
              expect(playerPrompts).toEqual(initialPlayerPrompts);
              expect(judgePrompts).toEqual(initialJudgePrompts);
            }
            judgingInterrupted = false;
            const actionId = savedOutput ? 'retry:START' : 'retry:adjudication';
            expect(runtime.describe!().actions.map(({ id }) => id)).toContain(actionId);
            const fencedActions = ['retry:adjudication', 'reconcile:unresolved-effect', 'abandon:unresolved-effect'];
            if (standalone) expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(fencedActions);
            const result = await runtime.apply!({ actionId, key: 'consume-saved-result', signal: new AbortController().signal });
            expect(result).toMatchObject(admitted
              ? { disposition: 'executed', run: { outcome: 'terminal', state: { stateId: 'done' } } }
              : { disposition: 'failed' });
            const after = hostCapabilities.effectLedger.snapshot();
            expect(after.boundaries.map(({ boundaryId }) => boundaryId)).toEqual([boundary.boundaryId]);
            expect(after.boundaries[0]).toMatchObject({ physicalReceipt: boundary.physicalReceipt, finalText: boundary.finalText, correctionBudget: boundary.correctionBudget, semanticCandidate: candidate });
            expect(playerPrompts).toEqual(initialPlayerPrompts);
            if (source === 'fresh assessment' || standalone) {
              expect(judgePrompts.slice(initialJudgePrompts.length)).toEqual([
                expect.stringContaining('The requested change is committed.'),
              ]);
            } else expect(judgePrompts).toEqual(initialJudgePrompts);
            expect(git('rev-parse', 'HEAD')).toBe(head);
            expect(git('status', '--porcelain')).toBe('');
            if (admitted) {
              expect(deliveries).toEqual([{ ...candidate, revision: head, report: 'The requested change is committed.' }]);
              expect(traces.filter(({ type }) => type === 'outcome.accepted')).toEqual([
                expect.objectContaining({ payload: expect.objectContaining({ source: 'work', target: 'done', acceptedOutcome: 'done' }) }),
              ]);
              if (!savedOutput && !standalone) expect(after.logicalOperations[0]?.logicalReceipt).toEqual(boundary.physicalReceipt);
            } else {
              const cause = { code: 'judge-failed', evidence: { reason: 'saved semantic candidate is invalid' } };
              expect(runtime.describe!()).toMatchObject({ state: { stateId: 'failed' }, lastError: { cause } });
              expect(deliveries).toEqual([]);
              expect(traces.filter(({ type }) => type === 'outcome.accepted')).toEqual([]);
              expect(statuses.filter((message) => message.startsWith('→ '))).toEqual([]);
              if (!savedOutput) expect(after.logicalOperations).toEqual(snapshot.effectLedger.logicalOperations);
              if (standalone) expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(fencedActions);
              const judged = [...judgePrompts];
              snapshot = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
              expect(snapshot.recoveryCheckpoint).toBeDefined();
              expect(snapshot.recoveryCheckpoint).not.toHaveProperty('delivered');
              if (savedOutput) expect(snapshot.recoveryCheckpoint?.result).toEqual({
                ...candidate, revision: head, report: 'The requested change is committed.',
              });
              await runtime.dispose();
              runtime = createGuardedRuntime({ configuredOptions: {}, hostCapabilities });
              await runtime.restore!(session, snapshot);
              expect(runtime.describe!()).toMatchObject({ state: { stateId: 'failed' }, lastError: { cause } });
              expect(hostCapabilities.effectLedger.snapshot()).toEqual(after);
              expect(runtime.exportSnapshot!()?.recoveryCheckpoint).toEqual(snapshot.recoveryCheckpoint);
              expect(runtime.describe!().actions.map(({ id }) => id)).toContain(actionId);
              if (standalone) expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(fencedActions);
              expect(await runtime.apply!({ actionId, key: 'refuse-retained-result-again', signal: new AbortController().signal }))
                .toMatchObject({ disposition: 'failed' });
              expect(runtime.describe!()).toMatchObject({ state: { stateId: 'failed' }, lastError: { cause } });
              expect(hostCapabilities.effectLedger.snapshot()).toEqual(after);
              expect(runtime.exportSnapshot!()?.recoveryCheckpoint).toEqual(snapshot.recoveryCheckpoint);
              expect(judgePrompts).toEqual(judged);
              expect(playerPrompts).toEqual(initialPlayerPrompts);
              expect(deliveries).toEqual([]);
              expect(traces.filter(({ type }) => type === 'outcome.accepted')).toEqual([]);
            }
          } finally {
            await runtime?.dispose();
            await rm(cwd, { recursive: true, force: true });
          }
        });
      }
});

// playbook-runtime-98 and recovery-4: bind entry preparation to the admitted
// invocation, its durable position, and the first exchange of a fresh call.
describe('repository entry at a player step', () => {
  it.each(['live retry', 'restored retry', 'exact abort', 'coincident failure', 'saved result'] as const)(
    'settles and preserves predecessor work through %s',
    async (scenario) => {
      const cwd = await mkdtemp(join(tmpdir(), 'playbook-entry-checkpoint-'));
      let runtime: ReturnType<typeof createRuntime> | undefined;
      try {
        const git = await initializeWorktree(cwd);
        const controller = new AbortController();
        const stop = Object.assign(new Error('Repository entry stopped.'), { name: 'AbortError' });
        const entryCause = {
          code: 'repository-entry-failed',
          evidence: { phase: 'target', reason: stop.message },
        } as const satisfies PlaybookFailureCause;
        const abortCause = { code: 'aborted', evidence: {} };
        const positions: PlaybookRuntimeSnapshot[] = [];
        const steps: PlaybookStepRecord[] = [];
        const traces: PlaybookTraceEvent[] = [];
        const statuses: Array<{ message: string; data: unknown }> = [];
        const calls: Array<{ prompt: string; signal: AbortSignal; options: PlayerCallOptions }> = [];
        const entries: Array<{ stateId: string; signal: AbortSignal }> = [];
        const admissions: string[] = [];
        let retrying = false;
        const base = await createWorktreeHostCapabilities({
          cwd,
          playbookId: 'recovery-flow',
          requiredRoleIds: ['worker'],
        });
        const playerTraces = () => traces.filter(({ type }) => type.startsWith('player.call.'));
        const repository: typeof base.repository = {
          ...base.repository,
          runExclusive(options) {
            admissions.push(options.effectBoundary.sourceStateId);
            return base.repository.runExclusive(options);
          },
        };
        const hostCapabilities = {
          ...base,
          repository,
          async preparePlayerEntry(request: { sourceStateId: string; signal: AbortSignal }) {
            expect(Object.keys(request).sort()).toEqual(['signal', 'sourceStateId']);
            const { sourceStateId: stateId, signal } = request;
            expect(signal).toBeInstanceOf(AbortSignal);
            expect(signal.aborted).toBe(false);
            entries.push({ stateId, signal });
            const earlierStates = stateId === 'first' ? [] : ['first'];
            const position = positions.at(-1)!;
            expect(position.recoveryCheckpoint).toMatchObject({
              stateId,
              boundaryPrefix: earlierStates.length,
              call: { operationId: expect.any(String), exchanges: 0 },
            });
            expect(position.effectLedger?.boundaries.map((boundary) => boundary.sourceStateId))
              .toEqual(earlierStates);
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(admissions).toEqual(earlierStates);
            expect(playerTraces()).toHaveLength(earlierStates.length * 2);
            expect(calls).toHaveLength(earlierStates.length);
            expect(new Set(steps.map((step) => step.stateId))).toEqual(new Set(earlierStates));
            if (stateId !== 'second' || retrying || scenario === 'saved result') return;
            if (scenario === 'exact abort') {
              controller.abort(Object.freeze(stop));
              expect(signal.reason).toBe(stop);
              throw signal.reason;
            }
            if (scenario === 'coincident failure') {
              controller.abort(stop);
              expect(signal.reason).toBe(stop);
            }
            // Match the abort's name and message while throwing a distinct error.
            throw attachPlaybookFailureCause(
              Object.assign(new Error(stop.message), { name: stop.name }),
              entryCause,
            );
          },
        };
        const id = randomUUID();
        const session: PlaybookSession = {
          sessionId: id,
          rootSessionId: id,
          playbookId: 'recovery-flow',
          depth: 0,
          ports: {
            recordPosition: async (position) => {
              // Keep only acknowledged positions in the host's journal.
              await Promise.resolve();
              positions.push(position);
            },
            recordStep: async (step) => {
              steps.push(step);
              if (scenario === 'saved result' && step.stateId === 'second' && step.result !== undefined) {
                throw new Error('Lost acknowledgement of the saved player result.');
              }
            },
            callPlayer: async (_role, prompt, signal, options) => {
              calls.push({ prompt, signal, options });
              if (calls.length === 1) {
                await writeFile(join(cwd, 'file.txt'), 'completed\n');
                git('add', 'file.txt');
                git('commit', '-qm', 'first step');
              }
              return { status: 'ok', finalText: 'Step done.', resumeToken: `worker-token-${calls.length}` };
            },
            callJudge: async () => '{"guard":"done"}',
            callCaptain: async () => { throw Error('unexpected Captain call'); },
            callPlaybook: async () => { throw Error('unexpected child'); },
            emitStatus: async (message, data) => { statuses.push({ message, data }); },
            emitTelemetry: async ({ topic, payload }) => {
              if (topic === 'playbook.trace') traces.push(payload as PlaybookTraceEvent);
            },
          },
        };
        runtime = createRuntime({ configuredOptions: {}, hostCapabilities });
        await runtime.init(session);
        const result = await runtime.handleBossInput({
          text: 'original task',
          signal: controller.signal,
        });
        const hasSavedResult = scenario === 'saved result';
        const expectedCause = scenario === 'exact abort' ? abortCause : entryCause;
        const expectedStates = hasSavedResult ? ['first', 'second'] : ['first'];
        const ledger = base.effectLedger.snapshot();
        expect(entries.map(({ stateId }) => stateId)).toEqual(['first', 'second']);
        expect(admissions).toEqual(expectedStates);
        expect(calls).toHaveLength(expectedStates.length);
        expect(calls[0]!.signal).toBe(entries[0]!.signal);
        expect(playerTraces().map(({ type }) => type)).toEqual(
          expectedStates.flatMap(() => ['player.call.started', 'player.call.finished']),
        );
        expect(ledger.boundaries.map((boundary) => boundary.sourceStateId)).toEqual(expectedStates);
        const predecessor = ledger.boundaries[0]!;
        const predecessorHead = git('rev-parse', 'HEAD');
        expect(predecessor.physicalReceipt?.after?.head).toBe(predecessorHead);
        expect(git('rev-list', '--count', 'HEAD')).toBe('2');

        const snapshot = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
        expect(calls[0]!.options.resume).toBe(false);
        expect(snapshot.roleResumeTokens).toEqual({ worker: `worker-token-${expectedStates.length}` });
        const checkpoint = snapshot.recoveryCheckpoint!;
        const originalStepPrompt = 'Second: original task; first-completed';
        expect(checkpoint.prompt).toContain(originalStepPrompt);
        expect(checkpoint).toMatchObject({ stateId: 'second', boundaryPrefix: 1 });
        if (hasSavedResult) {
          expect(checkpoint).toMatchObject({ result: { guard: 'done' }, call: { exchanges: 1 } });
        } else {
          expect(checkpoint.call).toEqual(positions.at(-1)!.recoveryCheckpoint!.call);
          expect(checkpoint.call?.exchanges).toBe(0);
          expect(checkpoint).not.toHaveProperty('result');
          expect(ledger.boundaries).toEqual(positions.at(-1)!.effectLedger?.boundaries);
          expect(result).toMatchObject({
            outcome: scenario === 'exact abort' ? 'aborted' : 'failed',
            state: { stateId: 'failed' },
            error: { cause: expectedCause },
          });
          expect(runtime.describe!().lastError?.cause).toEqual(expectedCause);
          expect(snapshot.machine).toMatchObject({ context: { lastError: { cause: expectedCause } } });
          expect(statuses.findLast(({ message }) => message.startsWith('◆ workflow failed'))?.data)
            .toMatchObject({ lastError: { cause: expectedCause } });
          expect(traces.filter(({ type }) => type === 'fsm.transition')).toContainEqual(
            expect.objectContaining({ payload: expect.objectContaining({ lastError: expect.objectContaining({ cause: expectedCause }) }) }),
          );
          expect(traces.findLast(({ type }) => type === 'boss.input.settled')?.payload)
            .toMatchObject({ error: { cause: expectedCause } });
        }
        if (scenario === 'exact abort' || scenario === 'coincident failure') return;

        if (scenario === 'restored retry' || hasSavedResult) {
          await runtime.dispose();
          runtime = createRuntime({ configuredOptions: {}, hostCapabilities });
          await runtime.restore!(session, snapshot);
          expect(entries.map(({ stateId }) => stateId)).toEqual(['first', 'second']);
          expect(calls).toHaveLength(expectedStates.length);
          expect(base.effectLedger.snapshot()).toEqual(ledger);
          expect(runtime.exportSnapshot!()?.recoveryCheckpoint?.call).toEqual(checkpoint.call);
          if (!hasSavedResult) expect(runtime.describe!().lastError?.cause).toEqual(entryCause);
        }
        expect(runtime.describe!().actions).toContainEqual({
          id: 'retry:step',
          label: `${hasSavedResult ? 'Continue from saved result' : 'Retry'}: Check the completed commit`,
          standing: 'ready',
        });
        retrying = true;
        expect(await runtime.apply!({
          actionId: 'retry:step',
          key: 'resume second step',
          signal: new AbortController().signal,
        })).toMatchObject({ disposition: 'executed', run: { outcome: 'terminal' } });

        expect(git('rev-parse', 'HEAD')).toBe(predecessorHead);
        expect(admissions).toEqual(['first', 'second']);
        expect(calls).toHaveLength(2);
        expect(base.effectLedger.snapshot().boundaries[0]).toEqual(predecessor);
        if (hasSavedResult) {
          expect(entries.map(({ stateId }) => stateId)).toEqual(['first', 'second']);
          expect(base.effectLedger.snapshot().boundaries).toEqual(ledger.boundaries);
        } else {
          expect(entries.map(({ stateId }) => stateId)).toEqual(['first', 'second', 'second']);
          expect(calls[1]).toEqual({ prompt: checkpoint.prompt, signal: entries[2]!.signal, options: { resume: 'worker-token-1' } });
          const started = steps.find((step) => step.stateId === 'second' && step.result === undefined);
          expect(started?.exchange).toMatchObject({
            operationId: positions.at(-1)!.recoveryCheckpoint!.call!.operationId,
            ordinal: 1,
          });
          expect(started?.exchange?.operationId).not.toBe(checkpoint.call?.operationId);
          expect(base.effectLedger.snapshot().boundaries[1]?.baseline.head).toBe(predecessorHead);
        }
      } finally {
        await runtime?.dispose();
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );
});

// recovery-3: a completed earlier commit does not block the retry of an
// unchanged failed invocation that calls no player. A player step commits on
// a real worktree, then a script step fails; live and JSON-round-tripped
// restored runtimes advertise and apply the retry of that script alone, with
// its original context and no player call.
describe('the retry of a failed script step after a completed commit (recovery-3)', () => {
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
          meta: metadata('first', 'Create the first commit', 'worker'),
          invoke: {
            src: 'player',
            input: ({ context }) => ({
              stateId: 'first',
              role: 'worker',
              sourceItem: 'FLOW-1',
              prompt: `First: ${context.task}`,
              result: { done: 'The first commit is complete.' },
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
          meta: metadata('check', 'Check the completed commit'),
          invoke: {
            src: 'script',
            input: ({ context }) => ({
              stateId: 'check',
              sourceItem: 'FLOW-2',
              command: `echo ${context.prior} >> ../runs; test -f ../pass`,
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

  for (const restored of [false, true]) {
    it(`advertises and applies only the failed script step's retry after the commit (${restored ? 'restored' : 'live'})`, async () => {
      const root = await mkdtemp(join(tmpdir(), 'playbook-step-recovery-script-'));
      const cwd = join(root, 'repo');
      execFileSync('mkdir', [cwd]);
      const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
      const createScriptRuntime = createXStatePlaybookRuntime(scriptMachine, {
        label: 'recovery-script-flow',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        entryEvent: { type: 'START', textField: 'text' },
        scriptCwd: () => cwd,
        roleStates: { first: { role: 'worker', label: 'Create the first commit' } },
        outcomeAuthority: {
          governedPlayerStates: { first: { done: { fields: {}, repositoryDisposition: 'one-descendant-commit' } } },
        },
      });
      let runtime: ReturnType<typeof createScriptRuntime> | undefined;
      try {
        git('init', '-q');
        git('config', 'commit.gpgsign', 'false');
        git('config', 'user.name', 'Recovery Test');
        git('config', 'user.email', 'test@example.invalid');
        await writeFile(join(cwd, 'file.txt'), 'initial\n');
        git('add', '.');
        git('commit', '-qm', 'initial');
        const hostCapabilities = await createWorktreeHostCapabilities({
          cwd,
          playbookId: 'recovery-script-flow',
          requiredRoleIds: ['worker'],
        });
        const calls: string[] = [];
        const ports: PlaybookPorts = {
          callPlayer: async (_role, prompt) => {
            calls.push(prompt);
            await writeFile(join(cwd, 'file.txt'), 'completed\n');
            git('add', '.');
            git('commit', '-qm', 'first step');
            return { status: 'ok', finalText: 'First step committed.' };
          },
          callJudge: async () => '{"guard":"done"}',
          callCaptain: async () => { throw Error('unexpected Captain call'); },
          callPlaybook: async () => { throw Error('unexpected child'); },
          emitStatus: async () => {},
          emitTelemetry: async () => {},
        };
        const id = randomUUID();
        const session: PlaybookSession = { sessionId: id, rootSessionId: id, playbookId: 'recovery-script-flow', depth: 0, ports };
        runtime = createScriptRuntime({ configuredOptions: {}, hostCapabilities });
        await runtime.init(session);
        const first = await runtime.handleBossInput({ text: 'original task', signal: new AbortController().signal });
        expect(first.state.stateId).toBe('failed');
        const committed = git('rev-parse', 'HEAD');
        const [boundary] = hostCapabilities.effectLedger.snapshot().boundaries;
        expect(hostCapabilities.effectLedger.snapshot().boundaries).toHaveLength(1);
        expect(boundary!.physicalReceipt?.classification).toBe('one-descendant-commit');
        if (restored) {
          const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
          expect(saved.recoveryCheckpoint?.stateId).toBe('check');
          expect(saved.recoveryCheckpoint).not.toHaveProperty('call');
          await runtime.dispose();
          const adoptedId = randomUUID();
          runtime = createScriptRuntime({ configuredOptions: {}, hostCapabilities });
          await runtime.adopt!({ ...session, sessionId: adoptedId, rootSessionId: adoptedId }, saved, {
            sourceSessionId: id, sourceGenerationId: id,
          });
          expect(runtime.exportSnapshot!()?.recoveryCheckpoint).toEqual(saved.recoveryCheckpoint);
          await runtime.dispose();
          runtime = createScriptRuntime({ configuredOptions: {}, hostCapabilities });
          await runtime.restore!(session, saved);
          expect(runtime.exportSnapshot!()?.recoveryCheckpoint).toEqual(saved.recoveryCheckpoint);
        }
        // The completed commit does not block the script step's retry.
        expect(runtime.describe!().actions).toEqual([
          { id: 'retry:step', label: 'Retry: Check the completed commit', standing: 'ready' },
        ]);
        await writeFile(join(root, 'pass'), '');
        const receipt = await runtime.apply!({ actionId: 'retry:step', key: 'retry-check', signal: new AbortController().signal });
        expect(receipt).toMatchObject({ disposition: 'executed', run: { outcome: 'terminal', state: { stateId: 'done' } } });
        // Only the script reran, with its original context; no player call.
        expect(calls).toHaveLength(1);
        expect(await readFile(join(root, 'runs'), 'utf8')).toBe('first-completed\nfirst-completed\n');
        expect(git('rev-parse', 'HEAD')).toBe(committed);
        expect(hostCapabilities.effectLedger.snapshot().boundaries).toHaveLength(1);
      } finally {
        await runtime?.dispose();
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});
