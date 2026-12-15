// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import {
  createTmuxPlayRuntime,
  type CaptainSession,
  type RunTmuxPlayOptions,
  type TmuxPlayRecord,
} from '@sublang/cligent/tmux-play';
import { expect, it } from 'vitest';
import { discardSessionUncertain, loadLaunchPlan, openSessionHost } from './session-host.js';
import {
  createSessionStore,
  type PlaybookSessionLifecycle,
  type ReplayRecord,
  type SessionRecovery,
} from './session-store.js';
import {
  closeId,
  closeLabel,
  createDeliveredCloseFixture,
  deliveredStopInput,
  diagnostic,
  lifecycleLine,
  meaning,
  priorStopInput,
} from './test-support/delivered-close.js';

// playbook-cli-115: drive the real shell and portable store through the leased host.
const laterLine = 'A later session status arrived during the close replacement.';

type HostRecord = TmuxPlayRecord | ReplayRecord;

function publication(record: HostRecord): 'event' | 'line' | 'reply' | 'later' | undefined {
  if (record.type === 'captain_telemetry' && record.topic === 'playbook.captain.fsm.state' &&
    (record.payload as { event?: string } | null)?.event === 'delivered') return 'event';
  if (record.type === 'captain_status' && record.message === lifecycleLine) return 'line';
  if (record.type === 'captain_reply' && typeof record.text === 'string' &&
    record.text.includes('Closed /ship as delivered.')) return 'reply';
  if (record.type === 'captain_status' && record.message === laterLine) return 'later';
}

const closeRecords = (records: readonly HostRecord[]) => records.flatMap((record) => {
  const label = publication(record);
  return label === undefined ? [] : [label];
});

const endings = (record: SessionRecovery) => record.snapshot.journal.flatMap(
  (entry: { kind: string; payload: { ending?: unknown } | null }) =>
    entry.kind === 'outcome' && entry.payload?.ending ? [entry.payload.ending] : [],
);

function barrier() {
  let release!: () => void;
  const reached = new Promise<void>((resolve) => { release = resolve; });
  return { reached, release };
}

type Controller = Awaited<ReturnType<typeof openSessionHost>>;
type Settlement = Parameters<PlaybookSessionLifecycle['settle']>[0];

async function closeFixture(
  run: (fixture: Awaited<ReturnType<typeof parkSession>>) => Promise<void>,
  scriptedReply?: (prompt: string) => string,
) {
  const dir = await mkdtemp(join(tmpdir(), 'captain-close-delivered-'));
  const controllers: Controller[] = [];
  try {
    await run(await parkSession(dir, controllers, scriptedReply));
  } finally {
    for (const controller of controllers.reverse()) await controller.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}

async function parkSession(dir: string, controllers: Controller[], scriptedReply?: (prompt: string) => string) {
  const controls = {
    failReplacement: false,
    loseDisplay: false,
    loseReplay: false,
    rejectClose: false,
    proofUnavailable: false,
    terminalFault: undefined as 'missing' | 'mismatched' | undefined,
    beforeReplacement: undefined as (() => Promise<void>) | undefined,
    beforeAcknowledgement: undefined as (() => Promise<void>) | undefined,
  };
  const sessionsDir = join(dir, 'sessions');
  let settlingManifest: string | undefined;
  let replacements = 0;
  const store = createSessionStore({
    sessionsDir,
    hostname: 'close-delivered-fixture',
    fsOps: {
      async rename(from: string, to: string) {
        const settling = to === settlingManifest;
        if (settling) {
          await controls.beforeReplacement?.();
          if (controls.failReplacement) throw new Error('injected pre-replacement write failure');
        }
        await rename(from, to);
        if (settling) replacements += 1;
      },
    },
  });
  const reader = createSessionStore({ sessionsDir });
  const attempts: string[] = [];
  const steps: unknown[] = [];
  const settlements: Settlement[] = [];
  const wrappedStore = {
    ...store,
    async acquire(id: string) {
      const lease = await store.acquire(id);
      return {
        ...lease,
        async beginTurn(point: Parameters<typeof lease.beginTurn>[0]) {
          attempts.push(point.input);
          return lease.beginTurn(point);
        },
        async recordProgress(change: Parameters<typeof lease.recordProgress>[0]) {
          steps.push(change);
          await lease.recordProgress(change);
        },
        async settle(point: Settlement) {
          settlements.push(point);
          settlingManifest = join(sessionsDir, `${id}.json`);
          try {
            const record = await lease.settle(point);
            await controls.beforeAcknowledgement?.();
            return record;
          } finally {
            settlingManifest = undefined;
          }
        },
        async append(record: ReplayRecord, role?: string) {
          if (controls.loseReplay && publication(record)) throw new Error('injected replay write failure');
          await lease.append(record, role);
        },
      };
    },
  };
  const { cwd, head, configPath, loadModule, adapterImports, prompts, refuseProvider } =
    await createDeliveredCloseFixture(dir, () => controls.proofUnavailable);
  class ScriptedAdapter {
    readonly agent = 'claude-code';
    async *run(prompt: string) {
      prompts.push(prompt);
      yield createEvent('done', this.agent, {
        status: 'success', result: scriptedReply!(prompt), resumeToken: 'fixture-token',
        usage: { toolUses: 0 }, durationMs: 1,
      }, 'fixture');
    }
  }
  const plan = await loadLaunchPlan({ userConfigPath: configPath, loadModule });
  const raw: TmuxPlayRecord[] = [];
  const observed: TmuxPlayRecord[] = [];
  const presented: ReplayRecord[] = [];
  const displayAttempts: ReplayRecord[] = [];
  const laterArrived = barrier();
  let emittingSession: CaptainSession;
  const options = {
    store: wrappedStore,
    loadModule,
    adapterImports: scriptedReply === undefined ? adapterImports : { claude: async () => ScriptedAdapter },
    createHostRuntime: (options: RunTmuxPlayOptions) => createTmuxPlayRuntime({
      ...options,
      captain: {
        ...options.captain,
        async init(session: CaptainSession) {
          emittingSession = session;
          await options.captain.init?.(session);
        },
      },
      // Observe Cligent ingress independently of the host's public callbacks.
      observers: [{
        onRecord(record) {
          raw.push(record);
          if (publication(record) === 'later') laterArrived.release();
        },
      }, ...(options.observers ?? []).map((observer) => ({
        onRecord(record: TmuxPlayRecord) {
          if (record.type === 'turn_finished') {
            if (controls.terminalFault === 'missing') return;
            if (controls.terminalFault === 'mismatched') {
              return observer.onRecord({ ...record, turnId: record.turnId + 1 });
            }
          }
          return observer.onRecord(record);
        },
      }))],
    }),
    observers: [{ onRecord: (record: TmuxPlayRecord) => { observed.push(record); } }],
    onStoredRecord: ({ record }: { record: ReplayRecord }) => {
      displayAttempts.push(record);
      if (controls.loseDisplay && publication(record)) throw new Error('injected display loss');
      presented.push(record);
    },
    onCheckpoint: (record: SessionRecovery) => {
      if (controls.rejectClose && record.uncertain?.input === closeLabel) controls.proofUnavailable = true;
    },
  };
  const controller = await openSessionHost({ ...options, mode: 'new', cwd, plan });
  controllers.push(controller);
  const prior = await controller.handleBossTurn(priorStopInput);
  const priorInvestigation = controller.listShellActions().find(({ id }) => id.startsWith('investigate:'));
  const parked = await controller.handleBossTurn(deliveredStopInput);
  const attached: TmuxPlayRecord[] = [];
  controller.host.addObserver({ onRecord: (record: TmuxPlayRecord) => { attached.push(record); } });
  expect(parked.snapshot).toMatchObject({
    mode: 'engaged.parked',
    frames: [{ playbookId: 'ship', runtime: { state: { stateId: 'failed' } } }],
  });
  expect(parked.unresolvedEffects).toEqual([]);
  expect(Object.keys(parked.retainedGenerations ?? {}).sort()).toEqual(['other', 'ship']);
  expect(endings(parked)).toEqual([]);
  const ending = {
    kind: 'delivered',
    delivery: {
      rootSessionId: parked.snapshot.frames[0].sessionId,
      command: '/ship',
      complete: true,
      milestones: [{
        key: 'ship/published', meaning, complete: true,
        identifiers: [{ name: 'publishedHead', value: head }],
      }],
      commits: [],
    },
  };
  expect(parked.snapshot.journal).toContainEqual(expect.objectContaining({
    kind: 'outcome', payload: expect.objectContaining({ delivery: ending.delivery }),
  }));
  expect(controller.listShellActions()).toContainEqual({ id: closeId, label: closeLabel, standing: 'ready' });

  refuseProvider();
  const { sessionId } = controller;
  const initialAttempts = [...attempts];
  const initialSteps = steps.length;
  const initialPrompts = prompts.length;
  const initialSettlements = settlements.length;
  const initialReplacements = replacements;
  const { lastReadableSeq } = await reader.readStream(sessionId);
  raw.length = observed.length = presented.length = displayAttempts.length = 0;
  return {
    controls, controller, reader, store, sessionId, prior, priorInvestigation, parked, ending, prompts,
    raw, observed, attached, presented, displayAttempts,
    readReplay: async () => (await reader.readStream(sessionId, { afterSeq: lastReadableSeq }))
      .entries.map(({ record }) => record),
    emitLater: () => emittingSession.emitStatus(laterLine),
    laterArrived: laterArrived.reached,
    settlement: () => settlements.at(-1)!,
    replacementCount: () => replacements - initialReplacements,
    expectOneCloseAttempt(settlementCalls = 1) {
      expect(attempts).toEqual([...initialAttempts, closeLabel]);
      expect(raw.filter(({ type }) => type === 'turn_started')).toHaveLength(1);
      expect(steps).toHaveLength(initialSteps);
      expect(prompts).toHaveLength(initialPrompts);
      expect(settlements).toHaveLength(initialSettlements + settlementCalls);
    },
    async reopen() {
      await controller.dispose();
      const reopened = await openSessionHost({ ...options, store: reader, sessionId, mode: 'continue' });
      controllers.push(reopened);
      return reopened;
    },
  };
}

function expectDelivered(record: SessionRecovery, fixture: Awaited<ReturnType<typeof parkSession>>) {
  expect(record.state).toBe('settled');
  expect(record.snapshot.mode).toBe('chat');
  expect(record.snapshot.sequences.turn).toBe(fixture.parked.snapshot.sequences.turn + 1);
  expect(endings(record)).toEqual([fixture.ending]);
  expect(record.retainedGenerations).toEqual({ other: fixture.parked.retainedGenerations!.other });
  expect(record.unresolvedEffects).toEqual([]);
  const closeTurn = record.snapshot.journal.slice(fixture.parked.snapshot.journal.length);
  expect(closeTurn.map(({ kind }: { kind: string }) => kind)).toEqual(['boss', 'action', 'outcome', 'reply']);
  expect(closeTurn.at(-1).payload).toContain(meaning);
  expect(closeTurn.at(-1).payload).toContain(fixture.ending.delivery.milestones[0]!.identifiers[0]!.value);
  expect(closeTurn.at(-1).payload).toContain(diagnostic);
}

it('holds close publication through replacement and acknowledgement, then releases it in order', async () => {
  await closeFixture(async (fixture) => {
    const { controller, controls, reader, sessionId, raw, observed, attached, presented, readReplay } = fixture;
    const atReplacement = barrier();
    const replace = barrier();
    const afterReplacement = barrier();
    const acknowledge = barrier();
    controls.beforeReplacement = async () => {
      atReplacement.release();
      await replace.reached;
    };
    controls.beforeAcknowledgement = async () => {
      afterReplacement.release();
      await acknowledge.reached;
    };

    const pending = controller.submitShellAction(closeId);
    const completedEarly = pending.then(() => { throw new Error('Close returned before the settlement pause'); });
    let laterEmission: Promise<void> | undefined;
    try {
      await Promise.race([atReplacement.reached, completedEarly]);
      const turnId = fixture.parked.snapshot.sequences.turn + 1;
      expect(raw.filter(({ type }) => type === 'turn_finished')).toEqual([expect.objectContaining({ turnId })]);
      const point = fixture.settlement();
      expect(point.retentionUpdates).toEqual([{ kind: 'clear', rootPlaybookId: 'ship' }]);
      expect(endings({ ...fixture.parked, snapshot: point.snapshot })).toEqual([fixture.ending]);

      const before = await reader.read(sessionId);
      expect(before.state).toBe('uncertain');
      expect(before.snapshot).toEqual(fixture.parked.snapshot);
      expect(before.retainedGenerations).toEqual(fixture.parked.retainedGenerations);
      expect(fixture.replacementCount()).toBe(0);
      laterEmission = fixture.emitLater();
      await Promise.race([fixture.laterArrived, laterEmission, completedEarly]);
      expect(closeRecords(raw)).toContain('later');
      for (const records of [observed, attached, presented, await readReplay()]) {
        expect(closeRecords(records)).toEqual([]);
        expect(records.some((record) => record.type === 'turn_finished' && record.turnId === turnId)).toBe(false);
      }

      replace.release();
      await Promise.race([afterReplacement.reached, completedEarly]);
      const persisted = await reader.read(sessionId);
      expectDelivered(persisted, fixture);
      expect(fixture.replacementCount()).toBe(1);
      for (const records of [observed, attached, presented, await readReplay()]) {
        expect(closeRecords(records)).toEqual([]);
      }

      acknowledge.release();
      const settled = await pending;
      await laterEmission;
      expect(settled).toEqual(persisted);
      for (const records of [observed, attached, presented, await readReplay()]) {
        expect(closeRecords(records)).toEqual(['event', 'line', 'reply', 'later']);
        const terminalIndex = records.findIndex((record) => record.type === 'turn_finished' && record.turnId === turnId);
        expect(terminalIndex).toBeGreaterThan(records.findIndex((record) => publication(record) === 'reply'));
        expect(terminalIndex).toBeLessThan(records.findIndex((record) => publication(record) === 'later'));
        expect(records.find((record) => publication(record) === 'event')).toMatchObject({
          turnId, payload: { delivery: fixture.ending.delivery },
        });
      }
      const reopened = await fixture.reopen();
      expect(await reopened.read()).toEqual(settled);
      expect(reopened.listShellActions().map(({ id }) => id)).not.toContain(closeId);
      expect(closeRecords(await readReplay())).toEqual(['event', 'line', 'reply', 'later']);
      fixture.expectOneCloseAttempt();
    } finally {
      replace.release();
      acknowledge.release();
      await pending.catch(() => {});
      await laterEmission?.catch(() => {});
    }
  });
});

it.each(['before replacement', 'before acknowledgement', 'before display'] as const)(
  'rereads the authoritative result after loss %s without resubmitting the turn', async (failure) => {
    await closeFixture(async (fixture) => {
      const { controls, controller, reader, sessionId, observed, attached, presented, displayAttempts, readReplay, parked } = fixture;
      controls.failReplacement = failure === 'before replacement';
      controls.loseDisplay = failure === 'before display';
      if (failure === 'before acknowledgement') {
        controls.beforeAcknowledgement = async () => {
          throw new Error('injected loss of settlement acknowledgement');
        };
      }

      let returned: SessionRecovery | undefined;
      if (failure === 'before display') {
        returned = await controller.submitShellAction(closeId);
      } else {
        const error = failure === 'before replacement' ? 'injected pre-replacement write failure' : 'injected loss of settlement acknowledgement';
        await expect(controller.submitShellAction(closeId)).rejects.toThrow(error);
      }

      await controller.dispose();
      const authoritative = await reader.read(sessionId);
      expect(fixture.replacementCount()).toBe(failure === 'before replacement' ? 0 : 1);
      if (failure === 'before replacement') {
        expect(authoritative.state).toBe('uncertain');
        expect(authoritative.uncertain?.input).toBe(closeLabel);
        expect(authoritative.snapshot).toEqual(parked.snapshot);
        expect(authoritative.retainedGenerations).toEqual(parked.retainedGenerations);
        // Discard restores the unchanged pre-turn checkpoint without starting a recovery turn.
        controls.failReplacement = false;
        expect(await discardSessionUncertain(fixture.store, sessionId)).toEqual(parked);
      } else {
        expectDelivered(authoritative, fixture);
      }
      const replayBeforeReopen = closeRecords(await readReplay());
      const displayBeforeReopen = closeRecords(displayAttempts);
      const reopened = await fixture.reopen();
      expect(await reopened.read()).toEqual(failure === 'before replacement' ? parked : authoritative);
      expect(reopened.listShellActions().some(({ id }) => id === closeId)).toBe(failure === 'before replacement');
      expect(closeRecords(await readReplay())).toEqual(replayBeforeReopen);
      expect(closeRecords(displayAttempts)).toEqual(displayBeforeReopen);
      if (failure === 'before display') {
        expect(returned).toEqual(authoritative);
        expect(closeRecords(displayAttempts)).toContain('event');
        expect(replayBeforeReopen).toEqual(['event', 'line', 'reply']);
      } else {
        expect(closeRecords(observed)).toEqual([]);
        expect(closeRecords(attached)).toEqual([]);
        expect(replayBeforeReopen).toEqual([]);
      }
      expect(closeRecords(presented)).toEqual([]);
      fixture.expectOneCloseAttempt();
    });
  },
);

it.each(['missing', 'mismatched'] as const)(
  'preserves the prior stop when validation receives a %s turn_finished', async (terminalFault) => {
    await closeFixture(async (fixture) => {
      const { controls, controller, raw, observed, attached, presented, readReplay, reader, sessionId, parked } = fixture;
      controls.terminalFault = terminalFault;
      await expect(controller.submitShellAction(closeId)).rejects.toThrow(/matching.*terminal/i);
      expect(raw.filter(({ type }) => type === 'turn_finished')).toHaveLength(1);
      expect(fixture.replacementCount()).toBe(0);
      for (const records of [observed, attached, presented, await readReplay()]) {
        expect(closeRecords(records)).toEqual([]);
      }

      await controller.dispose();
      const authoritative = await reader.read(sessionId);
      expect(authoritative.state).toBe('uncertain');
      expect(authoritative.uncertain?.input).toBe(closeLabel);
      expect(authoritative.snapshot).toEqual(parked.snapshot);
      expect(authoritative.retainedGenerations).toEqual(parked.retainedGenerations);
      expect(await discardSessionUncertain(fixture.store, sessionId)).toEqual(parked);
      const reopened = await fixture.reopen();
      expect(await reopened.read()).toEqual(parked);
      expect(reopened.listShellActions().map(({ id }) => id)).toContain(closeId);
      expect(closeRecords(await readReplay())).toEqual([]);
      fixture.expectOneCloseAttempt(0);
    });
  },
);

it('returns and reopens the delivered ending when replay and display receive no success', async () => {
  await closeFixture(async (fixture) => {
    fixture.controls.loseReplay = true;
    const returned = await fixture.controller.submitShellAction(closeId);
    expectDelivered(returned, fixture);
    expect(closeRecords(fixture.observed)).toEqual(['event', 'line', 'reply']);
    expect(closeRecords(fixture.presented)).toEqual([]);
    expect(closeRecords(await fixture.readReplay())).toEqual([]);
    const reopened = await fixture.reopen();
    expect(await reopened.read()).toEqual(returned);
    expect(closeRecords(await fixture.readReplay())).toEqual([]);
    fixture.expectOneCloseAttempt();
  });
});

it('keeps delivery proof for diagnosis after a stopped run ends and reopens without a close control', async () => {
  await closeFixture(async ({ controller, prompts, ending, reopen }) => {
    await controller.submitShellAction('give-up');
    const reopened = await reopen();
    const investigation = reopened.listShellActions().find(({ label }) => label === 'Investigate the ended /ship run');
    await reopened.submitShellAction(investigation!.id);
    const prompt = prompts.find(text => text.startsWith('You are the session Captain, investigating one run'))!;
    expect(prompt).toContain(`Authorized delivery evidence (quoted): ${JSON.stringify(ending.delivery)}`);
    expect(prompt).toContain('Host-only close as delivered is unavailable.');
    expect(prompt).toContain('This run has ended. Its delivery is confirmed.');
    expect(prompt).not.toContain('No action on this run remains but a fresh run.');
  }, () => 'The delivery was verified before the checkout stopped.');
});

it('keeps only the earlier failed run in idle investigation reach after delivered close and reopen', async () => {
  const shipDiagnosis = 'The delivery ref was verified before the local checkout update failed.';
  const otherDiagnosis = 'The earlier workflow stopped on its checkout step.';
  const isInvestigation = (prompt: string) => prompt.startsWith('You are the session Captain, investigating one run');
  let staleId: string;
  await closeFixture(async (fixture) => {
    const { controller, controls, prior, priorInvestigation, prompts, ending } = fixture;
    expect(priorInvestigation).toMatchObject({ label: 'Investigate /other' });
    const shipInvestigation = controller.listShellActions().find(({ id }) => id.startsWith('investigate:'));
    expect(shipInvestigation).toMatchObject({ label: 'Investigate /ship' });
    staleId = shipInvestigation!.id;
    const investigated = await controller.submitShellAction(staleId);
    const prompt = prompts.find(isInvestigation)!;
    expect(prompt).toContain(`Authorized delivery evidence (quoted): ${JSON.stringify(ending.delivery)}`);
    expect(prompt).toContain(`Host-only control available: ${closeLabel}.`);
    expect(controller.listShellActions()).toContainEqual({ id: closeId, label: closeLabel, standing: 'ready' });
    const diagnosis = expect.objectContaining({
      kind: 'outcome', payload: expect.objectContaining({
        investigation: { investigatedRoot: ending.delivery.rootSessionId, diagnosis: shipDiagnosis },
      }),
    });
    expect(investigated.snapshot.journal).toContainEqual(diagnosis);

    // The replay stream claims that /other closed, and loses /ship's real close publication.
    const falseDelivery = {
      ...ending.delivery,
      rootSessionId: prior.snapshot.frames[0].sessionId,
      command: '/other',
      milestones: ending.delivery.milestones.map((milestone) => ({ ...milestone, key: 'other/published' })),
    };
    await controller.lease.append({
      type: 'captain_telemetry', topic: 'playbook.captain.fsm.state', timestamp: Date.now(),
      payload: { event: 'delivered', delivery: falseDelivery },
    });
    controls.loseReplay = true;
    // Reopen without a provider hint so the decision receives its history from the journal.
    await controller.lease.clearHint('captain');
    const previousCalls = prompts.length;
    const delivered = await controller.submitShellAction(closeId);
    expect(endings(delivered)).toEqual([ending]);
    expect(delivered.snapshot.journal.at(-1)?.payload).toContain(diagnostic);
    expect((await fixture.readReplay()).filter((record) => publication(record) === 'event')).toEqual([
      expect.objectContaining({ payload: { event: 'delivered', delivery: falseDelivery } }),
    ]);
    const idleAction = { ...priorInvestigation, label: 'Investigate the ended /other run' };
    expect(controller.listShellActions()).toEqual([idleAction]);

    const reopened = await fixture.reopen();
    expect((await reopened.read())?.snapshot.journal).toContainEqual(diagnosis);
    expect(prompts).toHaveLength(previousCalls);
    expect(reopened.listShellActions()).toEqual([idleAction]);
    await expect(reopened.submitShellAction(staleId)).rejects.toThrow('the shell does not advertise that control');
    const refused = await reopened.handleBossTurn('Look into the closed delivery again.');
    const decision = prompts.slice(previousCalls).find((prompt) => prompt.includes('[Catalog digest]'));
    expect(decision).toContain(`- ${idleAction.id}: ${idleAction.label}`);
    expect(decision).not.toContain(`- ${staleId}:`);
    expect(decision).toContain(shipDiagnosis);
    expect(refused.snapshot.journal.slice(delivered.snapshot.journal.length)).toContainEqual(expect.objectContaining({
      kind: 'action', payload: { action: 'runtime', actionId: staleId, refused: true },
    }));
    expect(prompts.slice(previousCalls).filter(isInvestigation)).toEqual([]);

    const earlier = await reopened.submitShellAction(priorInvestigation!.id);
    expect(earlier.snapshot.journal).toContainEqual(expect.objectContaining({
      kind: 'outcome', payload: expect.objectContaining({
        investigation: { investigatedRoot: falseDelivery.rootSessionId, diagnosis: otherDiagnosis },
      }),
    }));
    const investigations = prompts.slice(previousCalls).filter(isInvestigation);
    expect(investigations).toHaveLength(1);
    expect(investigations[0]).toContain('No delivery proof is recorded for this run.');
    expect(investigations[0]).toContain('Host-only close as delivered is unavailable.');
    expect(investigations[0]).not.toContain('Authorized delivery evidence (quoted):');
  }, (prompt) => {
    if (isInvestigation(prompt)) return prompt.includes('This run has ended') ? otherDiagnosis : shipDiagnosis;
    if (prompt.includes('[Catalog digest]')) return JSON.stringify({ action: 'runtime', actionId: staleId });
    if (prompt.includes('[Investigation diagnosis]')) {
      return `The investigation found: ${prompt.includes(otherDiagnosis) ? otherDiagnosis : shipDiagnosis}`;
    }
    return 'The workflow stopped.';
  });
});

it('publishes a rejected close and keeps the stopped engagement and its retention', async () => {
  await closeFixture(async (fixture) => {
    const { controls, controller, observed, attached, presented, parked, readReplay } = fixture;
    controls.rejectClose = true;
    const rejected = await controller.submitShellAction(closeId);
    expect(rejected.state).toBe('settled');
    expect(rejected.snapshot.lastSettlementStatus).toBe('rejected');
    expect(rejected.snapshot.frames).toEqual(parked.snapshot.frames);
    expect(rejected.retainedGenerations).toEqual(parked.retainedGenerations);
    expect(endings(rejected)).toEqual([]);
    for (const records of [observed, attached, presented, await readReplay()]) {
      expect(closeRecords(records)).toEqual([]);
      expect(records.filter(({ type }) => type === 'captain_reply')).toEqual([expect.objectContaining({
        text: expect.stringMatching(/close did not settle[\s\S]*no longer eligible/i),
      })]);
    }
    controls.proofUnavailable = false;
    const reopened = await fixture.reopen();
    expect(await reopened.read()).toEqual(rejected);
    expect(reopened.listShellActions().map(({ id }) => id)).toContain(closeId);
    fixture.expectOneCloseAttempt();
  });
});
