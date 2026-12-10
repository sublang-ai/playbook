// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createEvent, type AgentOptions } from '@sublang/cligent';
import { afterEach, expect, it } from 'vitest';
import { assign, createActor, fromPromise, setup } from 'xstate';
import type { PlaybookScriptConfirmation } from '../../../src/runtime.js';
import { createXStatePlaybookRuntime } from '../../../src/xstate-runtime.js';
import { reviewMachine } from '../review.playbook/review.fsm.js';
import review from '../review.playbook/review.registry.js';
import { observeGitRepository } from './bin/repository-effects.js';
import { restoreInterruptedProgress } from './bin/run.js';
import {
  assertPlaybookCaptainShellSnapshot,
  type PlaybookCaptainRegistryEntry,
} from './playbook-captain.js';
import type { ReviewEvent } from './review-events.js';
import { createSessionStore, type SessionExecutionProjection } from './session-store.js';
import {
  createCaptainSessionHost,
  executionConfigFromPlan,
  loadLaunchPlan,
  openSessionHost,
  type OpenSessionHostOptions,
  type SessionHostController,
} from './session-host.js';

const git = promisify(execFile);
const hosts: SessionHostController[] = [];
const directories: string[] = [];
const interruptedInput = '  Finish reviewing this revision.  ';

afterEach(async () => {
  try {
    await Promise.all(hosts.splice(0).map((host) => host.dispose()));
  } finally {
    await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  }
});

async function fixture(pr?: PlaybookCaptainRegistryEntry) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'captain-review-recovery-')));
  directories.push(dir);
  const cwd = join(dir, 'repository');
  await mkdir(cwd);
  await git('git', ['init', '-q'], { cwd });
  await git('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'Baseline'], { cwd });
  const configPath = join(dir, 'config.yaml');
  await writeFile(configPath, `
captain: { adapter: claude, model: test-captain }
players:
  dev.coder: { adapter: claude, model: test-coder }
  dev.reviewer: { adapter: claude, model: test-reviewer }
playbooks:
  review: { from: "@sublang/playbook/review/registry", roles: { coder: dev.coder, reviewer: dev.reviewer } }
${pr === undefined ? '' : '  pr: { from: "test-pr-registry", roles: {} }\n'}
`);
  const calls: string[] = [];
  const reviewerCalls: string[] = [];
  const responses: string[] = [];
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string, options?: AgentOptions) {
      calls.push(prompt);
      if (options?.model === 'test-reviewer') reviewerCalls.push(prompt);
      const result = responses.shift();
      if (result === undefined) throw new Error('Unexpected model call during fixture recovery or transfer');
      yield createEvent('done', this.agent, {
        status: 'success', result, resumeToken: options?.resume ?? randomUUID(), usage: { toolUses: 0 }, durationMs: 1,
      });
    }
  }
  const loadModule = async (specifier: string) => ({
    default: specifier === 'test-pr-registry' ? pr : review,
  });
  const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
  const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
  const hostOptions = { config, cwd, loadModule, adapterImports: { claude: async () => Adapter } };
  const open = async (options: OpenSessionHostOptions) => {
    const controller = await openSessionHost({ store, ...hostOptions, ...options });
    hosts.push(controller);
    return controller;
  };
  const observation = await observeGitRepository(cwd);
  return { config, calls, reviewerCalls, responses, observation, open, store, hostOptions };
}

function reviewIdentity({ sourceReviewId, kind, producerId }: ReviewEvent) {
  return { sourceReviewId, kind, producerId };
}

function quotedReviews(reply: string) {
  return reply.split('\n').flatMap((line) => {
    const quote = /^Reviewer \(exchange ([^)]+)\) reported (".*")$/u.exec(line);
    return quote ? [{ sourceReviewId: quote[1], reviewerOutput: JSON.parse(quote[2]!) }] : [];
  });
}

function recordingPrRegistry(readConfirmation: () => PlaybookScriptConfirmation): PlaybookCaptainRegistryEntry {
  type ScriptResult = { guard: string; exitStatus: number };
  const initialContext: { result: ScriptResult | null } = { result: null };
  const meta = (stateId: string) => ({ playbook: { stateId, description: stateId } });
  const unavailableRepository = async (): Promise<never> => {
    throw new Error('The recording fixture declares no governed repository work');
  };
  const factory = createXStatePlaybookRuntime<{ cwd: string }, object>(
    setup({
      types: { context: initialContext },
      actors: {
        script: fromPromise<ScriptResult>(async () => {
          throw new Error('The linked runtime must provide the script actor');
        }),
      },
    }).createMachine({
      initial: 'ready',
      context: initialContext,
      states: {
        ready: {
          meta: meta('ready'),
          tags: ['playbook.parked'],
          on: { START: 'recordFollowUp' },
        },
        recordFollowUp: {
          meta: meta('recordFollowUp'),
          tags: ['playbook.busy'],
          invoke: {
            src: 'script',
            input: () => ({
              stateId: 'recordFollowUp',
              sourceItem: 'PR-TEST-1',
              command: "printf '%s\\n' recorded >> ../pr-script-calls && printf '%s%s\\n' fake-publication- 2026",
              result: { recorded: 'Follow-up recorded.', unrecorded: 'Recording failed.' },
              confirmOnZero: readConfirmation(),
            }),
            onDone: [
              {
                guard: ({ event }) => event.output.guard === 'recorded',
                target: 'done',
                actions: assign({ result: ({ event }) => event.output }),
              },
              { target: 'failed' },
            ],
            onError: 'failed',
          },
        },
        failed: {
          meta: meta('failed'),
          tags: ['playbook.parked'],
        },
        done: {
          meta: { playbook: { stateId: 'done', description: 'Recorded the PR follow-up.', terminal: 'success' } },
          type: 'final',
        },
      },
      output: ({ context }) => context.result,
    }),
    {
      label: 'pr',
      roleStates: {},
      outcomeAuthority: { governedPlayerStates: {} },
      compat: { artifactSchema: 3, runtimeAbi: 1 },
      entryEvent: { type: 'START', textField: 'text' },
      scriptCwd: ({ cwd }) => cwd,
      snapshotOptions(value) {
        if (value === null || typeof value !== 'object' || !('cwd' in value) || typeof value.cwd !== 'string') {
          throw new TypeError('Expected the host working directory');
        }
        return { cwd: value.cwd };
      },
    },
  );
  return {
    id: 'pr',
    command: 'pr',
    intent: 'Record an implementation follow-up on the pull request.',
    artifactSchema: 3,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: [],
    concurrentRoleSets: [],
    validateOptions: () => ({}),
    createRuntime: (_options, hostCapabilities) => factory({
      configuredOptions: { cwd: hostCapabilities.authority.cwd },
      hostCapabilities: {
        effectLedger: hostCapabilities.effectLedger,
        repository: { runExclusive: unavailableRepository, runDeferred: unavailableRepository },
      },
    }),
  };
}

async function saveReviewerResult(
  controller: SessionHostController,
  config: SessionExecutionProjection,
  observation: Awaited<ReturnType<typeof observeGitRepository>>,
  turnId: number,
  reviewerOutput: string,
  saveProof = true,
) {
  const runtimeSessionId = randomUUID();
  const boundaryId = randomUUID();
  const event = {
    kind: 'implementation-open',
    sourceReviewId: boundaryId,
    producerId: boundaryId,
    evaluatedRevision: observation.head,
    reviewerOutput,
  } satisfies ReviewEvent;
  const canonicalWorktree = { worktree: observation.worktree, gitDir: observation.gitDir };
  const step = {
    id: randomUUID(), kind: 'player', stateId: 'reviewAfterFix', runtimeSessionId, playbookId: 'review',
  } as const;
  const authority = {
    playbookId: 'review',
    artifactSchema: 3,
    cwd: observation.worktree,
    sessionId: controller.sessionId,
    leaseOwnerToken: controller.lease.ownerToken,
    canonicalWorktree,
    requiredRoleIds: config.catalog.review!.requiredRoleIds,
    concurrentRoleSets: [],
  };
  await controller.lease.recordProgress({ snapshot: null, step });
  const started = await controller.lease.writeEffectLedger(authority, [{
    kind: 'start-boundaries',
    boundaries: [{
      boundaryId: event.sourceReviewId,
      playbookId: step.playbookId,
      runtimeSessionId,
      turnId,
      callId: `review:reviewer:${event.sourceReviewId}`,
      roleId: 'reviewer',
      sourceStateId: step.stateId,
      sourceOutcomeSchema: { readyWithFindings: 'The revision can proceed with a follow-up.' },
      dispositions: ['unchanged'],
      canonicalWorktree,
      baseline: observation,
      correctionBudget: { limit: 1, spent: false },
    }],
  }]);
  const expected = started.boundaries.at(-1)!;
  const candidate = { guard: 'readyWithFindings' };
  const ledger = await controller.lease.writeEffectLedger(authority, [{
    kind: 'replace-boundaries',
    replacements: [{
      expected,
      next: {
        ...expected,
        after: observation,
        physicalReceipt: { classification: 'unchanged', baseline: observation, after: observation },
        finalText: `\n  ${reviewerOutput}\n`,
        semanticCandidate: candidate,
      },
    }],
  }]);
  if (saveProof) {
    await controller.lease.recordProgress({
      step: {
        ...step,
        result: { ...candidate, sourceReviewId: event.sourceReviewId, evaluatedRevision: observation.head, reviewerOutput },
        workerEvidence: { boundaryId: event.sourceReviewId, playerId: 'dev.reviewer' },
      },
      reviewEvents: [event],
    });
  } else {
    await controller.lease.recordProgress({ step: { ...step, result: candidate } });
  }
  return { event, ledger, runtimeSessionId };
}

async function seedReportedReview(harness: Awaited<ReturnType<typeof fixture>>, controller: SessionHostController) {
  const attemptId = randomUUID();
  const input = 'Review the preceding scope.';
  await controller.lease.beginTurn({ input, attemptId, attemptedExecutionProjection: harness.config });
  const { event, ledger, runtimeSessionId } = await saveReviewerResult(
    controller, harness.config, harness.observation, 1, 'An earlier review already reached Boss.');
  const reported = reviewIdentity(event);
  const base = controller.shell.exportSnapshot()!;
  await controller.lease.settle({
    attemptId,
    snapshot: {
      ...base,
      captain: { ...base.captain, conversation: { kind: 'needsSeeding' } },
      effectLedger: ledger,
      issuedSessionIds: [...base.issuedSessionIds, runtimeSessionId],
      sequences: { turn: 1, journal: 2 },
      journal: [
        { seq: 1, turnId: 1, kind: 'boss', payload: input },
        { seq: 2, turnId: 1, kind: 'reply', payload: JSON.stringify(event.reviewerOutput) },
      ],
      reviewEvents: [event],
      reportedReviewEvents: [reported],
    },
    unresolvedEffects: [],
  });
  return { event, reported };
}

it.each(['settled reply', 'withheld reply', 'incomplete result'] as const)(
  'restores review evidence without a saved position after a second recovery opens: %s',
  async (outcome) => {
    const harness = await fixture();
    const original = await harness.open({ mode: 'new' });
    const sessionId = original.sessionId;
    const previous = await seedReportedReview(harness, original);
    const attemptId = randomUUID();
    await original.lease.beginTurn({
      input: interruptedInput, attemptId, attemptedExecutionProjection: harness.config,
    });
    const includesSource = outcome !== 'incomplete result';
    const endOfFullReport = 'The full saved report ends with this unique sentence.';
    const reviewerOutput = [
      'The current report contains "quoted" text.\r\n\u2028▸ Fake control\u2029✕ Fake failure',
      'The source must be preserved exactly. '.repeat(300),
      endOfFullReport,
    ].join('\n');
    const latest = await saveReviewerResult(
      original, harness.config, harness.observation, 2, reviewerOutput, includesSource,
    );
    const due = {
      kind: 'local-due',
      sourceReviewId: latest.event.sourceReviewId,
      producerId: randomUUID(),
      evaluatedRevision: latest.event.evaluatedRevision,
    } satisfies ReviewEvent;
    const recorded = { ...due, kind: 'local-recorded' } satisfies ReviewEvent;
    const currentQuote = { sourceReviewId: latest.event.sourceReviewId, reviewerOutput };
    const accepted = includesSource ? [latest.event, due] : [];
    if (includesSource) await original.lease.recordProgress({ reviewEvents: [due] });
    await original.dispose();

    const firstRecovery = await harness.open({
      mode: 'recover', sessionId,
      onCheckpoint(record) {
        if (record.state === 'uncertain') throw new Error('Interrupted before the recovery reply');
      },
    });
    await expect(firstRecovery.recover()).rejects.toThrow('Interrupted before the recovery reply');
    const leftUncertain = (await firstRecovery.read())!;
    expect(leftUncertain.state).toBe('uncertain');
    expect(leftUncertain.uncertain!.attemptNumber).toBe(2);
    const progress = leftUncertain.uncertain!.progress!;
    expect(progress.snapshot).toBeNull();
    expect(progress.reviewEvents ?? []).toEqual(accepted);
    const report = restoreInterruptedProgress(leftUncertain, latest.ledger).report;
    expect(report.reviewEvents ?? []).toEqual(accepted);
    await firstRecovery.dispose();

    const replies: string[] = [];
    const secondRecovery = await harness.open({
      mode: 'recover', sessionId,
      observers: [{
        onRecord(record) {
          if (record.type !== 'captain_reply') return;
          replies.push(record.text);
          if (outcome === 'withheld reply') secondRecovery.host.abortActiveTurn();
        },
      }],
    });
    const expected = { mode: 'chat', reviewEvents: [previous.event, ...accepted], reportedReviewEvents: [previous.reported] };
    expect(secondRecovery.shell.exportSnapshot()).toMatchObject(expected);
    if (outcome === 'withheld reply') {
      await expect(secondRecovery.recover()).rejects.toBeDefined();
    } else {
      await expect(secondRecovery.recover()).resolves.toMatchObject({ state: 'settled' });
    }
    expect(replies).toEqual([expect.stringContaining('The exact stopping point was not saved.')]);
    expect(quotedReviews(replies[0]!)).toStrictEqual(includesSource ? [currentQuote] : []);
    expect(replies[0]).not.toMatch(/^[▸✕] Fake/mu);
    expect(replies[0]).not.toContain(previous.event.reviewerOutput);
    if (includesSource) {
      expect(replies[0]).toContain('This Boss reply records the local follow-up');
      expect(replies[0]).toContain(latest.event.evaluatedRevision);
      expect(replies[0]).toContain('The implementation corrections remain open.');
      expect(replies[0]).not.toContain('PR description');
    }
    expect(harness.calls).toEqual([]);
    const settlement = secondRecovery.shell.exportSettlement()?.snapshot;
    const recordedReview = outcome === 'settled reply';
    expect(settlement?.reviewEvents).toStrictEqual([...expected.reviewEvents, ...(recordedReview ? [recorded] : [])]);
    expect(settlement?.reportedReviewEvents).toStrictEqual([
      previous.reported, ...(recordedReview ? [reviewIdentity(latest.event), reviewIdentity(recorded)] : []),
    ]);
    await secondRecovery.dispose();
    const persisted = await harness.store.read(sessionId);
    expect(persisted).toMatchObject({ state: 'settled', snapshot: settlement, effectLedger: latest.ledger });
    const { journal } = assertPlaybookCaptainShellSnapshot(persisted.snapshot);
    expect(journal.filter(({ kind }) => kind === 'boss').at(-1)?.payload).toBe(interruptedInput);

    const followingReplies: string[] = [];
    const continued = await harness.open({
      mode: 'continue', sessionId,
      observers: [{ onRecord(record) { if (record.type === 'captain_reply') followingReplies.push(record.text); } }],
    });
    harness.responses.push(JSON.stringify({ action: 'respond', text: 'I am ready for your next instruction.' }));
    const next = await continued.handleBossTurn('What happened to the interrupted run?');
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0]).toContain('The exact stopping point was not saved.');
    expect(harness.calls[0]).not.toContain('Review findings');
    expect(harness.calls[0]).not.toContain(`Reviewer (exchange ${latest.event.sourceReviewId})`);
    expect(harness.calls[0]).not.toContain(endOfFullReport);
    expect(followingReplies).toHaveLength(1);
    expect(quotedReviews(followingReplies[0]!)).toStrictEqual(outcome === 'withheld reply' ? [currentQuote] : []);
    expect(next.snapshot.reviewEvents).toStrictEqual([...expected.reviewEvents, ...(includesSource ? [recorded] : [])]);
    expect(next.snapshot.reportedReviewEvents).toStrictEqual([
      previous.reported, ...(includesSource ? [reviewIdentity(latest.event), reviewIdentity(recorded)] : []),
    ]);
    expect(await harness.store.read(sessionId)).toMatchObject({ state: 'settled', snapshot: next.snapshot });
  },
);

it('installs guarded predecessor review history in a new SDK shell and preserves it on reopen', async () => {
  const harness = await fixture();
  const original = await harness.open({ mode: 'new' });
  const originalId = original.sessionId;
  const previous = await seedReportedReview(harness, original);
  const base = (await original.read())!;
  const attemptId = randomUUID();
  await original.lease.beginTurn({ input: 'Retain the parked review', attemptId, attemptedExecutionProjection: harness.config });
  const actor = createActor(reviewMachine, { input: {} }).start();
  const machine = JSON.parse(JSON.stringify(actor.getPersistedSnapshot()));
  actor.stop();
  const frameId = randomUUID();
  const due = {
    kind: 'local-due',
    sourceReviewId: previous.event.sourceReviewId,
    producerId: randomUUID(),
    evaluatedRevision: previous.event.evaluatedRevision,
  } satisfies ReviewEvent;
  await original.lease.recordProgress({ reviewEvents: [due] });
  const state = { value: 'ready', activeStateIds: ['ready'], stateId: 'ready', status: 'active', tags: ['playbook.parked'], quiescent: true } as const;
  const frame = {
    sessionId: frameId, rootSessionId: frameId, depth: 0, playbookId: 'review', options: {},
    roleBindings: { coder: 'dev.coder', reviewer: 'dev.reviewer' },
    runtime: {
      ...base.snapshot.captain.runtime,
      playbookId: 'review',
      machine,
      state,
      effectLedger: base.effectLedger,
    },
  };
  await original.lease.settle({
    attemptId,
    snapshot: { ...base.snapshot, reviewEvents: [previous.event, due] },
    unresolvedEffects: [],
    retentionUpdates: [{
      kind: 'retain', rootPlaybookId: 'review', generation: { effectLedger: base.effectLedger, frames: [frame] },
    }],
  });
  await original.dispose();
  const replies: string[] = [];
  const adopted = await harness.open({
    mode: 'new',
    observers: [{ onRecord(record) { if (record.type === 'captain_reply') replies.push(record.text); } }],
  });
  const sessionId = adopted.sessionId;
  const expected = { reviewEvents: [previous.event, due], reportedReviewEvents: [previous.reported], effectLedger: base.effectLedger };
  expect(adopted.shell.exportSnapshot()).toMatchObject(expected);
  expect(adopted.shell.exportSnapshot()?.captain.runtime.effectLedger.boundaries).toEqual([]);
  expect((await adopted.read())?.retainedGenerations).toHaveProperty('review');
  expect(await harness.store.read(originalId)).toMatchObject({ snapshot: expected, retainedGenerations: {} });
  harness.responses.push(JSON.stringify({ action: 'respond', text: 'The previous review is available.' }));
  const firstReply = await adopted.handleBossTurn('What follow-up is due?');
  expect(replies).toHaveLength(1);
  expect(quotedReviews(replies[0])).toEqual([{ sourceReviewId: previous.event.sourceReviewId, reviewerOutput: previous.event.reviewerOutput }]);
  expect(replies[0]).toContain('This Boss reply records the local follow-up');
  const recorded = { ...due, kind: 'local-recorded' } as const;
  const delivered = { reviewEvents: [...expected.reviewEvents, recorded], reportedReviewEvents: [previous.reported, reviewIdentity(recorded)] };
  expect(firstReply.snapshot).toMatchObject(delivered);
  await adopted.dispose();

  const lease = await harness.store.acquire(sessionId);
  try {
    const record = (await lease.read())!;
    const fresh = await createCaptainSessionHost({
      ...harness.hostOptions, sessionId, sessionLease: lease, observers: [],
    });
    try {
      for (const [review, reason] of [
        [{ reviewEvents: [previous.event, previous.event] }, /repeats or conflicts/],
        [{ reviewEvents: [due] }, /requires a prior implementation report/],
        [{ reviewEvents: [previous.event], reportedReviewEvents: [{ ...previous.reported, producerId: randomUUID() }] }, /distinct existing reportable event/],
      ] as const) {
        await expect(fresh.shell.installRetainedGenerations({}, undefined, review)).rejects.toThrow(reason);
        expect(fresh.shell.exportSnapshot()?.reviewEvents ?? []).toEqual([]);
      }
    } finally {
      await fresh.host.dispose();
    }
    const reopened = await createCaptainSessionHost({
      ...harness.hostOptions,
      sessionId,
      sessionLease: lease,
      restoreSnapshot: assertPlaybookCaptainShellSnapshot(record.snapshot),
      observers: [],
    });
    try {
      expect(reopened.shell.exportSnapshot()).toMatchObject(delivered);
      await expect(reopened.shell.installRetainedGenerations({}, undefined, {
        reviewEvents: [], reportedReviewEvents: [],
      })).rejects.toThrow('a restored Captain shell keeps its own review evidence');
      expect(reopened.shell.exportSnapshot()).toMatchObject(delivered);
    } finally {
      await reopened.host.dispose();
    }
  } finally {
    await lease.release();
  }
  expect(harness.calls).toHaveLength(1);
});

it('recovers an acknowledged PR script result and its publication event without rerunning the command', async () => {
  let confirmation: PlaybookScriptConfirmation;
  const harness = await fixture(recordingPrRegistry(() => confirmation));
  const original = await harness.open({ mode: 'new' });
  const { sessionId } = original;
  const source = await seedReportedReview(harness, original);
  confirmation = {
    kind: 'pr-recorded',
    sourceReviewId: source.event.sourceReviewId,
    evaluatedRevision: source.event.evaluatedRevision,
    pullRequestUrl: 'https://example.test/project/pull/17',
    publishedHead: source.event.evaluatedRevision,
  };
  await original.dispose();

  const lost = new Error('Process lost after the atomic publication save');
  let interrupted = false;
  const recordingRecords: any[] = [];
  const failingStore = {
    ...harness.store,
    async acquire(id: string) {
      const lease = await harness.store.acquire(id);
      return {
        ...lease,
        async recordProgress(change: Parameters<typeof lease.recordProgress>[0]) {
          if (interrupted) throw lost;
          const saved = await lease.recordProgress(change);
          if (change.step?.kind === 'script' && change.step.result !== undefined) {
            interrupted = true;
            throw lost;
          }
          return saved;
        },
        async settle(input: Parameters<typeof lease.settle>[0]) {
          if (interrupted) throw lost;
          return lease.settle(input);
        },
      };
    },
  };
  const recording = await harness.open({
    mode: 'continue',
    sessionId,
    store: failingStore,
    observers: [{ onRecord: (record) => { recordingRecords.push(record); } }],
  });
  await expect(recording.handleBossTurn('/pr Record the open implementation follow-up.')).rejects.toThrow();
  expect(interrupted).toBe(true);
  expect(harness.calls).toEqual([]);
  const saved = await harness.store.read(sessionId);
  expect(saved.state).toBe('uncertain');
  const progress = saved.uncertain!.progress!;
  const [step] = progress.steps.filter(({ kind }) => kind === 'script');
  expect(step).toStrictEqual({
    id: progress.positionStepId,
    kind: 'script',
    stateId: 'recordFollowUp',
    runtimeSessionId: progress.snapshot!.frames!.at(-1)!.sessionId,
    playbookId: 'pr',
    result: { guard: 'recorded', exitStatus: 0 },
  });
  const event = { ...confirmation, producerId: step.id };
  expect(progress.reviewEvents).toStrictEqual([event]);
  const { reviewEvents: _events, ...withoutEvent } = progress;
  const start = progress.snapshot!.frames!.at(-1)!.runtime.recoveryCheckpoint;
  expect(start?.id).toBe(step.id);
  expect(start?.result).toBeUndefined();
  expect(start?.confirmation).toBeUndefined();
  for (const unmatched of [
    withoutEvent,
    { ...withoutEvent, reviewEvents: [{ ...event, producerId: randomUUID() }] },
  ]) {
    const { snapshot } = restoreInterruptedProgress({
      ...saved,
      uncertain: { ...saved.uncertain!, progress: unmatched },
    }, saved.effectLedger);
    expect(snapshot.frames!.at(-1)!.runtime.recoveryCheckpoint).toStrictEqual(start);
  }
  expect(restoreInterruptedProgress(saved, saved.effectLedger).report.reviewEvents).toStrictEqual([event]);
  expect(recordingRecords).toContainEqual(expect.objectContaining({
    type: 'captain_status',
    message: 'Executed script for recordFollowUp (exit 0).',
  }));
  expect(recordingRecords.filter(({ type, topic }) =>
    type === 'captain_telemetry' && topic === 'playbook.script')).toEqual([
    expect.objectContaining({
      payload: expect.objectContaining({ stateId: 'recordFollowUp', exitStatus: 0, output: 'fake-publication-2026\n' }),
    }),
  ]);
  const callsFile = join(harness.hostOptions.cwd, '..', 'pr-script-calls');
  expect(await readFile(callsFile, 'utf8')).toBe('recorded\n');
  await recording.dispose();

  const recoveredRecords: any[] = [];
  const recovered = await harness.open({
    mode: 'recover',
    sessionId,
    observers: [{ onRecord: (record) => { recoveredRecords.push(record); } }],
  });
  const restored = await recovered.recover();
  expect(restored).toMatchObject({
    state: 'settled',
    snapshot: { reviewEvents: [source.event, event], reportedReviewEvents: [source.reported, reviewIdentity(event)] },
  });
  expect(restored.snapshot.frames!.at(-1)!.runtime.recoveryCheckpoint).toMatchObject({
    id: step.id,
    result: step.result,
    confirmation,
  });
  expect(harness.calls).toEqual([]);
  expect(recoveredRecords.filter(({ type }) => type === 'captain_reply')).toEqual([
    expect.objectContaining({ text: expect.stringContaining('Its saved position is restored') }),
  ]);
  const recoveredReply = recoveredRecords.find(({ type }) => type === 'captain_reply').text;
  expect(quotedReviews(recoveredReply)).toStrictEqual([{
    sourceReviewId: source.event.sourceReviewId, reviewerOutput: source.event.reviewerOutput,
  }]);
  expect(recoveredReply).toContain(confirmation.pullRequestUrl);
  expect(recoveredReply).toContain(`published head ${confirmation.publishedHead}`);
  expect(recoveredReply).toContain('The implementation corrections remain open.');
  const action = recovered.listRuntimeActions().find(({ id }) => id.startsWith('retry:'));
  expect(action?.label).toContain('saved result');
  const terminal = await recovered.submitRuntimeAction(action!.id);
  expect(terminal).toMatchObject({
    state: 'settled',
    snapshot: { mode: 'chat', reviewEvents: [source.event, event], reportedReviewEvents: [source.reported, reviewIdentity(event)] },
  });
  expect(recoveredRecords.filter(({ type }) => type === 'captain_reply').map(({ text }) => quotedReviews(text))).toStrictEqual([
    [{ sourceReviewId: source.event.sourceReviewId, reviewerOutput: source.event.reviewerOutput }], [],
  ]);
  expect(recoveredRecords.filter(({ topic }) => topic === 'playbook.script')).toEqual([]);
  expect(recoveredRecords.find(({ topic, payload }) =>
    topic === 'playbook.trace' && payload.playbookId === 'pr' &&
      payload.type === 'apply.finished')).toMatchObject({
    payload: { payload: { run: { output: step.result } } },
  });
  expect(JSON.stringify(terminal.snapshot)).not.toContain('fake-publication-2026');
  expect(await readFile(callsFile, 'utf8')).toBe('recorded\n');
});

it.each(['saved witness', 'missing witness'] as const)(
  'retries the saved final Reviewer result after a second host opens (%s)',
  async (witness) => {
    const harness = await fixture();
    const followUp = 'CODE must correct the remaining stale citation in its first commit and check the new target.';
    const reviewerOutput = [
      'The reviewed design can proceed.',
      'The report accounts for each earlier finding. '.repeat(240),
      followUp,
    ].join('\n');
    harness.responses.push(
      'First report: two citations require review.', '{"guard":"hasFindings","reviewKind":"design"}',
      'The first item points to its controlling rule already.', '{"guard":"rejectedAll"}',
      'Second report: one stale citation remains.', '{"guard":"hasFindings"}',
      'The remaining citation points to the decided behavior.', '{"guard":"rejectedAll"}',
      reviewerOutput, '{"guard":"readyWithFindings"}',
    );
    const lost = new Error('Process lost after saving the final Reviewer result');
    let interrupted = false;
    const failingStore = {
      ...harness.store,
      async acquire(id: string) {
        const lease = await harness.store.acquire(id);
        return {
          ...lease,
          async recordProgress(change: Parameters<typeof lease.recordProgress>[0]) {
            if (interrupted) throw lost;
            const step = change.step;
            if (step?.kind !== 'player' || (step.result as { guard?: string } | undefined)?.guard !== 'readyWithFindings') {
              return lease.recordProgress(change);
            }
            const { workerEvidence: _proof, ...unattributedStep } = step;
            await lease.recordProgress({ ...change, step: witness === 'saved witness' ? step : unattributedStep });
            interrupted = true;
            throw lost;
          },
          async settle(input: Parameters<typeof lease.settle>[0]) {
            if (interrupted) throw lost;
            return lease.settle(input);
          },
        };
      },
    };
    const live = await harness.open({ mode: 'new', store: failingStore });
    const { sessionId } = live;
    await expect(live.handleBossTurn('/review Review the committed design for the next implementation task.')).rejects.toThrow();
    expect(interrupted).toBe(true);
    expect(harness.responses).toEqual([]);
    expect(harness.reviewerCalls).toHaveLength(3);
    await live.dispose();

    const saved = await harness.store.read(sessionId);
    expect(saved.state).toBe('uncertain');
    const progress = saved.uncertain!.progress!;
    const step = progress.steps.find(({ id }) => id === progress.positionStepId)!;
    const boundary = saved.effectLedger.boundaries.at(-1)!;
    const sourceReviewId = boundary.boundaryId;
    const evaluatedRevision = harness.observation.head;
    const proof = witness === 'saved witness' ? { boundaryId: sourceReviewId, playerId: 'dev.reviewer' } : undefined;
    expect(boundary).toMatchObject({
      playbookId: 'review', roleId: 'reviewer', finalText: reviewerOutput,
      physicalReceipt: { classification: 'unchanged', after: { head: evaluatedRevision } },
    });
    expect(step).toMatchObject({
      kind: 'player', stateId: boundary.sourceStateId, runtimeSessionId: boundary.runtimeSessionId,
      result: { guard: 'readyWithFindings', sourceReviewId, evaluatedRevision, reviewerOutput },
    });
    expect(step.workerEvidence).toEqual(proof);
    expect(progress.reviewEvents ?? []).toEqual([]);
    expect(progress.snapshot?.frames?.at(-1)?.runtime.recoveryCheckpoint).toMatchObject({ id: step.id });
    expect(progress.snapshot?.frames?.at(-1)?.runtime.recoveryCheckpoint?.result).toBeUndefined();

    const replies: string[] = [];
    const observers = [{ onRecord(record: { type: string; text?: string }) {
      if (record.type === 'captain_reply') replies.push(record.text!);
    } }];
    const recovering = await harness.open({ mode: 'recover', sessionId, observers });
    const restored = await recovering.recover();
    expect(restored.state).toBe('settled');
    expect(restored.snapshot.frames!.at(-1)!.runtime.recoveryCheckpoint?.result).toEqual(step.result);
    expect(restored.snapshot.frames!.at(-1)!.reviewWorkerEvidence).toEqual(proof);
    expect(restored.snapshot.reviewEvents ?? []).toEqual([]);
    expect(replies.map(quotedReviews)).toEqual([[]]);
    expect(replies[0]).not.toContain(followUp);
    await recovering.dispose();

    const continued = await harness.open({ mode: 'continue', sessionId, observers });
    expect(continued.shell.exportSnapshot()?.frames?.at(-1)?.reviewWorkerEvidence).toEqual(proof);
    const retry = continued.listRuntimeActions().find(({ id }) => id.startsWith('retry:'));
    expect(retry?.label).toContain('saved result');
    harness.responses.push('The requested review turn has ended.');
    const complete = await continued.submitRuntimeAction(retry!.id);
    if (proof === undefined) {
      expect(complete.snapshot.lastSettlementStatus).toBe('failed');
      expect(complete.snapshot.reviewEvents ?? []).toEqual([]);
      expect(complete.snapshot.reportedReviewEvents ?? []).toEqual([]);
      expect(replies.map(quotedReviews)).toEqual([[], []]);
    } else {
      const identity = { kind: 'design-open', sourceReviewId, producerId: sourceReviewId } as const;
      expect(complete.snapshot).toMatchObject({ mode: 'chat', lastSettlementStatus: 'ok' });
      expect(complete.snapshot.reviewEvents).toEqual([{ ...identity, evaluatedRevision, reviewerOutput }]);
      expect(complete.snapshot.reportedReviewEvents).toEqual([identity]);
      expect(replies.map(quotedReviews)).toEqual([[], [{ sourceReviewId, reviewerOutput }]]);
    }
    expect(harness.reviewerCalls).toHaveLength(3);
    expect((await continued.read())?.effectLedger.boundaries).toEqual(saved.effectLedger.boundaries);
  },
  30_000,
);

it.each(['before publication', 'after publication'] as const)(
  'drains a PR confirmation save error %s and retries only on explicit selection',
  async (loss) => {
    const published = loss === 'after publication';
    let confirmation: PlaybookScriptConfirmation;
    const harness = await fixture(recordingPrRegistry(() => confirmation));
    const original = await harness.open({ mode: 'new' });
    const { sessionId } = original;
    const source = await seedReportedReview(harness, original);
    confirmation = {
      kind: 'pr-recorded',
      sourceReviewId: source.event.sourceReviewId,
      evaluatedRevision: source.event.evaluatedRevision,
      pullRequestUrl: 'https://example.test/project/pull/17',
      publishedHead: source.event.evaluatedRevision,
    };
    await original.dispose();

    type ProgressChange = Parameters<typeof original.lease.recordProgress>[0];
    const resultWrites: ProgressChange[] = [];
    let atLoss: Awaited<ReturnType<typeof original.read>>;
    const failingStore = {
      ...harness.store,
      async acquire(id: string) {
        const lease = await harness.store.acquire(id);
        return {
          ...lease,
          async recordProgress(change: ProgressChange) {
            if (change.step?.kind === 'script' && change.step.result !== undefined) {
              resultWrites.push(change);
              if (resultWrites.length === 1) {
                if (published) await lease.recordProgress(change);
                atLoss = await lease.read();
                throw new Error(`Interrupted ${loss}`);
              }
            }
            await lease.recordProgress(change);
          },
        };
      },
    };
    const recording = await harness.open({ mode: 'continue', sessionId, store: failingStore });
    await expect(recording.handleBossTurn('/pr Record the open implementation follow-up.')).rejects.toThrow();

    expect(resultWrites).toHaveLength(published ? 2 : 1);
    const step = resultWrites[0].step!;
    const event = { ...confirmation, producerId: step.id };
    const zero = { guard: 'recorded', exitStatus: 0 };
    expect(resultWrites[0]).toStrictEqual({
      step: { ...step, result: zero },
      reviewEvents: [event],
    });
    expect(step).not.toHaveProperty('confirmation');
    const progress = atLoss?.uncertain?.progress;
    expect(progress?.positionStepId).toBe(step.id);
    const { result: _result, ...start } = step;
    expect(progress?.steps.filter(({ kind }) => kind === 'script')).toStrictEqual([
      published ? { ...start, result: zero } : start,
    ]);
    expect(progress?.reviewEvents ?? []).toStrictEqual(published ? [event] : []);
    if (published) expect(resultWrites[1]).toStrictEqual(resultWrites[0]);

    const parked = await recording.read();
    const expectedEvents = published ? [source.event, event] : [source.event];
    expect(parked).toMatchObject({
      state: 'settled',
      snapshot: { mode: 'engaged.parked', reviewEvents: expectedEvents },
    });
    const leaf = parked!.snapshot.frames!.at(-1)!.runtime;
    expect(leaf.state.stateId).toBe('failed');
    expect(leaf.recoveryCheckpoint?.id).toBe(step.id);
    expect(leaf.recoveryCheckpoint?.result).toStrictEqual(published ? zero : undefined);
    expect(leaf.recoveryCheckpoint?.confirmation).toStrictEqual(published ? confirmation : undefined);
    const callsFile = join(harness.hostOptions.cwd, '..', 'pr-script-calls');
    expect(await readFile(callsFile, 'utf8')).toBe('recorded\n');
    await recording.dispose();

    const reopened = await harness.open({ mode: 'continue', sessionId, store: failingStore });
    expect(reopened.sessionId).toBe(sessionId);
    expect(reopened.shell.exportSnapshot()?.frames!.at(-1)!.runtime.recoveryCheckpoint).toStrictEqual(leaf.recoveryCheckpoint);
    expect(await readFile(callsFile, 'utf8')).toBe('recorded\n');
    expect(harness.calls).toEqual([]);
    const retry = reopened.listRuntimeActions().find(({ id }) => id.startsWith('retry:'));
    expect(retry?.label.startsWith('Continue from saved result')).toBe(published);
    const terminal = await reopened.submitRuntimeAction(retry!.id);
    const retryWrite = resultWrites[1];
    expect(resultWrites).toHaveLength(2);
    const confirmed = published ? event : { ...confirmation, producerId: retryWrite.step!.id };
    expect(retryWrite).toStrictEqual({ step: { ...retryWrite.step, result: zero }, reviewEvents: [confirmed] });
    if (!published) expect(retryWrite.step!.id).not.toBe(step.id);
    expect(terminal).toMatchObject({ state: 'settled', snapshot: { mode: 'chat', reviewEvents: [source.event, confirmed] } });
    expect(await readFile(callsFile, 'utf8')).toBe(published ? 'recorded\n' : 'recorded\nrecorded\n');
  },
);
