// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createTmuxPlayRuntime,
  type CaptainSession,
  type RunTmuxPlayOptions,
  type TmuxPlayRecord,
} from '@sublang/cligent/tmux-play';
import { expect, it } from 'vitest';
import {
  createManagedInteractiveLifecycle,
  MANAGED_INTERACTIVE_PAYLOAD_KIND,
  MANAGED_INTERACTIVE_PAYLOAD_SCHEMA_VERSION,
} from './bin/interactive-session.js';
import { projectTmuxConfig } from './bin/launch-config.js';
import { installRetainedGenerationsForLaunch, runPlaybookRun } from './bin/run.js';
import type { PlaybookCaptainShell, PlaybookCaptainShellSnapshot } from './playbook-captain.js';
import {
  createCaptainSessionHost,
  loadLaunchPlan,
  openSessionHost,
} from './session-host.js';
import { createSessionStore, type ReplayRecord } from './session-store.js';
import {
  closeId,
  closeLabel,
  createDeliveredCloseFixture,
  deliveredStopInput,
  lifecycleLine,
} from './test-support/delivered-close.js';

// playbook-cli-114/115: the shared host releases to each frontend and its replay observer.
const replyText = 'Closed /ship as delivered.';
const laterLine = 'Session status during close settlement';
const cancellation = 'Boss cancelled while close acknowledgement was pending';

function barrier() {
  let release!: () => void;
  const reached = new Promise<void>((resolve) => { release = resolve; });
  return { reached, release };
}

function publication(records: readonly (TmuxPlayRecord | ReplayRecord)[]) {
  return records.flatMap<string>((record) => {
    if (record.type === 'captain_telemetry' && record.topic === 'playbook.captain.fsm.state' &&
        (record.payload as { event?: string } | null)?.event === 'delivered') return ['event'];
    if (record.type === 'captain_status' && record.message === lifecycleLine) return ['line'];
    if (record.type === 'captain_reply' && typeof record.text === 'string' &&
        record.text.includes(replyText)) return ['reply'];
    if (record.type === 'captain_status' && record.message === laterLine) return ['later'];
    return [];
  });
}

function preselect(shell: PlaybookCaptainShell) {
  const action = shell.describeShellActions?.().find(({ id }) => id === closeId);
  expect(action).toEqual({ id: closeId, label: closeLabel, standing: 'ready' });
  const selected = shell.submitShellAction!(closeId);
  expect(selected).toBe(closeLabel);
  return selected;
}

it.each([
  { frontend: 'headless', cancel: false, name: 'headless waits for acknowledgement' },
  { frontend: 'managed', cancel: false, name: 'managed waits for acknowledgement' },
  { frontend: 'managed', cancel: true, name: 'managed cancels before acknowledgement' },
] as const)(
  '$name',
  async ({ frontend, cancel }) => {
    const dir = await mkdtemp(join(await realpath(tmpdir()), 'cli-close-delivered-'));
    const replace = barrier();
    const acknowledge = barrier();
    let pending: Promise<unknown> | undefined;
    let headlessRuntime: Awaited<ReturnType<typeof createTmuxPlayRuntime>> | undefined;
    try {
      const { cwd, configPath, loadModule, adapterImports, prompts, refuseProvider } =
        await createDeliveredCloseFixture(dir);
      const sessionsDir = join(dir, 'sessions');
      const reader = createSessionStore({ sessionsDir });
      const plan = await loadLaunchPlan({ userConfigPath: configPath, loadModule });
      const hostOptions = { loadModule, adapterImports };
      const setup = await openSessionHost({ ...hostOptions, store: reader, mode: 'new', cwd, plan });
      const { sessionId } = setup;
      const parked = await (async () => {
        try {
          const record = await setup.handleBossTurn(deliveredStopInput);
          expect(setup.listShellActions()).toContainEqual({ id: closeId, label: closeLabel, standing: 'ready' });
          return record;
        } finally {
          await setup.dispose();
        }
      })();
      expect(parked.retainedGenerations?.ship).toBeDefined();
      const setupCalls = prompts.length;
      refuseProvider();
      const { lastReadableSeq } = await reader.readStream(sessionId);
      const readReplay = async () => (await reader.readStream(sessionId, { afterSeq: lastReadableSeq }))
        .entries.map(({ record }) => record);

      const atReplacement = barrier();
      const afterReplacement = barrier();
      let settlements = 0;
      const store = {
        ...reader,
        async acquire(id: string) {
          const lease = await reader.acquire(id);
          return {
            ...lease,
            async settle(point: Parameters<typeof lease.settle>[0]) {
              expect(++settlements).toBe(1);
              atReplacement.release();
              await replace.reached;
              const committed = await lease.settle(point);
              afterReplacement.release();
              await acknowledge.reached;
              return committed;
            },
          };
        },
      };
      let session!: CaptainSession;
      const raw: TmuxPlayRecord[] = [];
      const createHostRuntime = async (options: RunTmuxPlayOptions) => {
        const runtime = await createTmuxPlayRuntime({
          ...options,
          captain: {
            ...options.captain,
            async init(value) {
              session = value;
              await options.captain.init?.(value);
            },
          },
          observers: [{ onRecord: (record) => { raw.push(record); } }, ...(options.observers ?? [])],
        });
        if (frontend === 'headless') headlessRuntime = runtime;
        return runtime;
      };
      const presented: TmuxPlayRecord[] = [];
      const output: string[] = [];
      const writer = { write: (value: string) => { output.push(value); return true; } };
      const options = { ...hostOptions, sessionStore: store, createHostRuntime };
      let abortClose: (() => void) | undefined;
      if (frontend === 'headless') {
        pending = runPlaybookRun({
          ...options, userConfigPath: configPath, stdout: writer, stderr: writer,
          argv: ['--session', sessionId, '--no-provision', closeLabel],
          env: { ANTHROPIC_API_KEY: 'fixture' },
          getAgentRuntimeReadiness: async () => [],
          // Model the host selecting the advertised action after restore.
          async installRetainedGenerationsForLaunch(args: Parameters<typeof installRetainedGenerationsForLaunch>[0]) {
            await installRetainedGenerationsForLaunch(args);
            preselect(args.shell);
          },
        }).then((result) => {
          expect(result.code, output.join('')).toBe(0);
          return result.record;
        });
      } else {
        let shell!: PlaybookCaptainShell;
        const lifecycle = createManagedInteractiveLifecycle({
          kind: MANAGED_INTERACTIVE_PAYLOAD_KIND,
          schemaVersion: MANAGED_INTERACTIVE_PAYLOAD_SCHEMA_VERSION,
          mode: 'selected', sessionId, cwd, sessionsDir, noProvision: true,
          workDir: dir, workDirOwnedByLauncher: false,
          readinessPath: join(dir, 'ready'), inputGatePath: join(dir, 'gate'),
          inputActivePath: join(dir, 'active'), shutdownRequestPath: join(dir, 'shutdown'),
          shutdownCompletePath: join(dir, 'closed'),
          executionProjection: parked.lastAppliedExecutionProjection,
        }, {
          ...options,
          async createSessionHost(args: Parameters<typeof createCaptainSessionHost>[0]) {
            const created = await createCaptainSessionHost(args);
            shell = created.shell;
            return created;
          },
        });
        pending = (async () => {
          const runtime = await lifecycle.initializeRuntime({
            sessionId, cwd, config: projectTmuxConfig(plan),
            observers: [{ onRecord: (record: TmuxPlayRecord) => { presented.push(record); } }],
          });
          abortClose = () => runtime.abortActiveTurn(cancellation);
          try {
            const input = { sessionId, prompt: preselect(shell) };
            await lifecycle.beforeNonEmptyTurn(input);
            await runtime.runBossTurn(input.prompt);
            await lifecycle.afterTurn({
              ...input,
              replies: presented.filter(({ type }) => type === 'captain_reply'),
              terminal: presented.find(({ type }) => type === 'turn_finished'),
            });
            return await reader.read(sessionId);
          } finally {
            try { await runtime.dispose(); }
            finally { await lifecycle.shutdown(); }
          }
        })();
      }

      const finishedEarly = pending.then(() => { throw new Error('Close finished before acknowledgement'); });
      await Promise.race([atReplacement.reached, finishedEarly]);
      const turnId = parked.snapshot.sequences.turn + 1;
      const started = raw.filter(({ type }) => type === 'turn_started');
      expect(started).toHaveLength(1);
      expect(raw.filter(({ type }) => type === 'turn_finished')).toEqual([
        expect.objectContaining({ turnId: started[0]!.turnId }),
      ]);
      expect(publication(raw)).toEqual(['event', 'line', 'reply']);
      expect(await reader.read(sessionId)).toMatchObject({
        state: 'uncertain', uncertain: { input: closeLabel }, snapshot: parked.snapshot,
      });
      await session.emitStatus(laterLine);
      expect(publication(raw)).toEqual(['event', 'line', 'reply', 'later']);
      const outputContainsClose = (line: string) =>
        [lifecycleLine, laterLine, replyText].some((mark) => line.includes(mark));
      const expectWithheld = async () => {
        expect(output.filter(outputContainsClose)).toEqual([]);
        for (const records of [presented, await readReplay()]) {
          expect(publication(records)).toEqual([]);
          expect(records.some((record) => record.type === 'turn_finished' && record.turnId === turnId)).toBe(false);
        }
      };
      await expectWithheld();

      replace.release();
      await Promise.race([afterReplacement.reached, finishedEarly]);
      const committed = await reader.read(sessionId);
      expect(committed.state).toBe('settled');
      expect(committed.retainedGenerations?.ship).toBeUndefined();
      const journal: PlaybookCaptainShellSnapshot['journal'] = committed.snapshot.journal;
      expect(journal.filter((entry) => entry.kind === 'outcome' && entry.turnId === turnId)).toEqual([
        expect.objectContaining({
          payload: expect.objectContaining({
            ending: expect.objectContaining({
              kind: 'delivered',
              delivery: expect.objectContaining({ command: '/ship', complete: true }),
            }),
          }),
        }),
      ]);
      await expectWithheld();

      if (cancel) {
        const rejected = expect(pending).rejects.toThrow(cancellation);
        abortClose!();
        await expectWithheld();
        acknowledge.release();
        await rejected;
        await expectWithheld();
        expect(await reader.read(sessionId)).toEqual(committed);
      } else {
        acknowledge.release();
        expect(await pending).toEqual(committed);
        expect(publication(await readReplay())).toEqual(['event', 'line', 'reply', 'later']);
        if (frontend === 'managed') {
          expect(publication(presented)).toEqual(['event', 'line', 'reply', 'later']);
        } else {
          expect(output.filter(outputContainsClose))
            .toEqual([`${lifecycleLine}\n`, `${laterLine}\n`, expect.stringContaining(replyText)]);
        }
      }
      expect(settlements).toBe(1);
      expect(prompts).toHaveLength(setupCalls);
    } finally {
      replace.release();
      acknowledge.release();
      await pending?.catch(() => {});
      try { await headlessRuntime?.dispose(); }
      finally { await rm(dir, { recursive: true, force: true }); }
    }
  },
);
