// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it } from 'vitest';
import { createActor } from 'xstate';
import { reviewMachine } from '../review.playbook/review.fsm.js';
import review from '../review.playbook/review.registry.js';
import { observeGitRepository } from './bin/repository-effects.js';
import { restoreInterruptedProgress } from './bin/run.js';
import { assertPlaybookCaptainShellSnapshot } from './playbook-captain.js';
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

async function fixture() {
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
`);
  const calls: string[] = [];
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string) {
      calls.push(prompt);
      throw new Error('Unexpected model call during fixture recovery or transfer');
    }
  }
  const loadModule = async () => ({ default: review });
  const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
  const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
  const hostOptions = { config, cwd, loadModule, adapterImports: { claude: async () => Adapter } };
  const open = async (options: OpenSessionHostOptions) => {
    const controller = await openSessionHost({ store, ...hostOptions, ...options });
    hosts.push(controller);
    return controller;
  };
  const observation = await observeGitRepository(cwd);
  return { config, calls, observation, open, store, hostOptions };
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
  const { evaluatedRevision: _revision, reviewerOutput: _text, ...reported } = event;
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
    const latest = await saveReviewerResult(
      original, harness.config, harness.observation, 2, 'The current report contains "quoted" text.\nA follow-up remains.',
      includesSource,
    );
    const due = {
      kind: 'local-due',
      sourceReviewId: latest.event.sourceReviewId,
      producerId: randomUUID(),
      evaluatedRevision: latest.event.evaluatedRevision,
    } satisfies ReviewEvent;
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
    expect(harness.calls).toEqual([]);
    const settlement = secondRecovery.shell.exportSettlement()?.snapshot;
    expect(settlement?.reviewEvents?.slice(0, expected.reviewEvents.length)).toEqual(expected.reviewEvents);
    expect(settlement?.reportedReviewEvents?.[0]).toEqual(previous.reported);
    if (outcome === 'withheld reply') expect(settlement).toMatchObject(expected);
    await secondRecovery.dispose();
    const persisted = await harness.store.read(sessionId);
    expect(persisted).toMatchObject({ state: 'settled', snapshot: settlement, effectLedger: latest.ledger });
    const { journal } = assertPlaybookCaptainShellSnapshot(persisted.snapshot);
    expect(journal.filter(({ kind }) => kind === 'boss').at(-1)?.payload).toBe(interruptedInput);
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
  const adopted = await harness.open({ mode: 'new' });
  const sessionId = adopted.sessionId;
  const expected = { reviewEvents: [previous.event, due], reportedReviewEvents: [previous.reported], effectLedger: base.effectLedger };
  expect(adopted.shell.exportSnapshot()).toMatchObject(expected);
  expect(adopted.shell.exportSnapshot()?.captain.runtime.effectLedger.boundaries).toEqual([]);
  expect((await adopted.read())?.retainedGenerations).toHaveProperty('review');
  expect(await harness.store.read(originalId)).toMatchObject({ snapshot: expected, retainedGenerations: {} });
  await adopted.dispose();

  const lease = await harness.store.acquire(sessionId);
  try {
    const record = (await lease.read())!;
    const reopened = await createCaptainSessionHost({
      ...harness.hostOptions,
      sessionId,
      sessionLease: lease,
      restoreSnapshot: assertPlaybookCaptainShellSnapshot(record.snapshot),
      observers: [],
    });
    try {
      expect(reopened.shell.exportSnapshot()).toMatchObject(expected);
      await expect(reopened.shell.installRetainedGenerations({}, undefined, {
        reviewEvents: [], reportedReviewEvents: [],
      })).rejects.toThrow('a restored Captain shell keeps its own review evidence');
      expect(reopened.shell.exportSnapshot()).toMatchObject(expected);
    } finally {
      await reopened.host.dispose();
    }
  } finally {
    await lease.release();
  }
  expect(harness.calls).toEqual([]);
});
