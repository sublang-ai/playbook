// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createFixture } from './test-support/v20.js';

const runtimeAction = (actionId: string) => ({ action: 'runtime', actionId });
const request = '/code Design the copper bridge.';
const answer = 'Use copper option 2.';

type Fixture = Awaited<ReturnType<typeof createFixture>>;

// Kill the writer inside the coder adapter, after admission but before a
// result. A first call has not even returned the session id to its caller.
async function recover(fixture: Fixture, root: string, answering: boolean, loseReport = false) {
  let sessionId: string;
  if (answering) {
    const started = fixture.write();
    expect(started.code, started.stderr).toBe(0);
    sessionId = JSON.parse(started.stdout).sessionId;
    fixture.write({ sessionId, number: 2, scenario: 'interrupt', text: answer });
  } else {
    fixture.write({ scenario: 'interrupt' });
    const names = await readdir(join(root, 'sessions'));
    const manifests = names.filter(name => /^[a-f0-9-]{36}\.json$/.test(name));
    expect(manifests).toHaveLength(1);
    sessionId = manifests[0]!.slice(0, -5);
  }
  const before = await fixture.read(sessionId);
  const saved = before.uncertain.progress.snapshot;
  const checkpoint = saved.frames[0].runtime.recoveryCheckpoint;
  expect(checkpoint).not.toHaveProperty('call');
  expect(checkpoint).not.toHaveProperty('result');
  expect(before.state).toBe('uncertain');
  expect(before.uncertain.input).toBe(answering ? answer : request);
  const { steps, positionStepId } = before.uncertain.progress;
  expect(steps).toMatchObject([{ kind: 'player', id: checkpoint.id }]);
  expect(positionStepId).toBe(checkpoint.id);
  expect(steps[0]).not.toHaveProperty('exchange');
  expect(steps[0]).not.toHaveProperty('result');
  expect(before.effectLedger.boundaries.at(-1)).not.toHaveProperty('physicalReceipt');

  // Both processes must use the same scratch account to recover its
  // repository claim. The first reopen must only restore and report.
  await fixture.upgrade();
  if (loseReport) {
    fixture.reopen(sessionId, { recover: true, scenario: 'interrupt' });
    const marked = await fixture.read(sessionId);
    expect(marked.uncertain.attemptId).not.toBe(before.uncertain.attemptId);
    expect(marked.effectLedger.boundaries.at(-1).attemptId).toBe(before.uncertain.attemptId);
  }
  const recovery = fixture.reopen(sessionId, { recover: true });
  expect(recovery.code, recovery.stderr).toBe(0);
  expect(recovery.calls).toEqual([]);
  const { reply } = JSON.parse(recovery.stdout);
  const restored = await fixture.read(sessionId);
  expect(restored.state).toBe('settled');
  expect(restored.snapshot.journal.filter(j => j.kind === 'boss').map(j => j.payload))
    .toEqual(answering ? [request, answer] : [request]);
  const recovered = restored.snapshot.frames[0].runtime.recoveryCheckpoint;
  expect(recovered).toEqual({ ...checkpoint, call: {
    operationId: answering ? before.effectLedger.logicalOperations[0].operationId : expect.any(String),
    exchanges: answering ? 2 : 1,
  } });
  return { before, sessionId, recovered, restored, reply };
}

async function checkRetry(fixture: Fixture, sessionId: string, actionId: 'retry:step' | 'retry:START_CODE') {
  const restored = await fixture.read(sessionId);
  const checkpoint = restored.snapshot.frames[0].runtime.recoveryCheckpoint;
  const parked = actionId === 'retry:step';
  const retry = fixture.reopen(sessionId, { number: 3, text: 'Retry this step.', action: runtimeAction(actionId) });
  expect(retry.code, retry.stderr).toBe(0);
  expect(retry.calls[0].prompt).toContain(actionId);
  const players = retry.calls.filter(call => call.model !== 'captain-model');
  expect(players.map(call => call.model)).toEqual(['coder-model']);
  const task = checkpoint.prompt.slice(checkpoint.prompt.indexOf('\n\n') + 2);
  expect(players[0].prompt).toContain(task);
  expect(players[0].prompt).toContain("This step's call already ran 1 exchange(s)");
  expect(players[0].prompt.split('Design the copper bridge.')).toHaveLength(2);
  const after = await fixture.read(sessionId);
  expect(after.snapshot.journal.filter(j => j.kind === 'boss').map(j => j.payload))
    .toEqual([parked ? '/decide Design the copper bridge.' : request, 'Retry this step.']);
  const next = after.snapshot.frames[0].runtime;
  expect(next.state.stateId).toBe('awaitBossReply');
  const { operationId } = next.recoveryCheckpoint.call;
  expect(next.recoveryCheckpoint.call.exchanges).toBe(2);
  if (!parked) expect(operationId).toBe(checkpoint.call.operationId);
  const boundaries = after.effectLedger.boundaries;
  expect(boundaries.slice(0, -1)).toEqual(restored.effectLedger.boundaries);
  expect(boundaries.at(-1)).toMatchObject({ sourceStateId: checkpoint.stateId, logicalOperationId: operationId });
}

it('retries a published 20.0.0 failed synthesis without repeating either proposal (playbook-cli-120)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-parked-')));
  try {
    const fixture = await createFixture(root, 'decide');
    const started = fixture.write({ scenario: 'fail-player' });
    expect(started.code, started.stderr).toBe(0);
    const { sessionId, reply } = JSON.parse(started.stdout);
    expect(reply).toContain('▸ Retry: Coder synthesizes');
    const before = await fixture.read(sessionId);
    const runtime = before.snapshot.frames[0].runtime;
    expect(runtime.state.stateId).toBe('failed');
    expect(runtime.recoveryCheckpoint).not.toHaveProperty('call');
    expect(before.effectLedger.boundaries.map(b => b.sourceStateId).sort()).toEqual([
      'askCoderProposal', 'askReviewerProposal', 'synthesizeCommit',
    ]);
    await fixture.upgrade();
    await checkRetry(fixture, sessionId, 'retry:step');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('reports an interrupted 20.0.0 first call and waits for explicit retry (playbook-cli-120, recovery-24)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-first-')));
  try {
    const fixture = await createFixture(root, 'code');
    const { sessionId, restored, reply } = await recover(fixture, root, false);
    expect(reply).not.toContain('accepted for delivery');
    expect(reply).toContain('▸ Retry: Coder runs the first phase');
    expect(restored.effectLedger.boundaries[0].physicalReceipt.classification).toBe('unchanged');
    await checkRetry(fixture, sessionId, 'retry:START_CODE');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['first', 'second'])('explains a consumed 20.0.0 answer on the %s recovery and keeps files on abandonment (playbook-cli-120, recovery-24)', async round => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-answer-')));
  try {
    const fixture = await createFixture(root, 'code');
    const { sessionId, before, restored, recovered, reply } = await recover(fixture, root, true, round === 'second');
    expect(before.snapshot.effectLedger.logicalOperations[0].pendingQuestion.question).toBe('Approve checkpoint 1?');
    const [operation] = restored.effectLedger.logicalOperations;
    expect(operation.boundaryIds).toHaveLength(2);
    expect(operation.checkpointRestorationEligible).toBe(false);
    for (const field of ['logicalReceipt', 'pendingQuestion', 'checkpoint', 'playerContinuation']) {
      expect(operation).not.toHaveProperty(field);
    }
    expect(reply).toContain('Your answer was accepted for delivery. The player may have acted.');
    expect(reply).toContain('The effects are unresolved, so this step cannot be retried.');
    expect(reply).toContain('Reconciliation cannot restore the call.');
    expect(reply).toContain('Choose “Abandon unresolved workflow attempt” to end the run and keep your files.');
    expect(reply).toContain('▹ Retry unresolved effect reconciliation · no-op');
    expect(reply).toContain('▸ Abandon unresolved workflow attempt');
    expect(reply).not.toContain('▸ Retry:');
    // Exercise both controls. No reconciliation can resurrect the
    // consumed question, and abandonment leaves the player's file.
    for (const action of ['reconcile', 'abandon']) {
      const result = fixture.reopen(sessionId, {
        text: action, action: runtimeAction(action + ':unresolved-effect'),
      });
      expect(result.code, result.stderr).toBe(0);
      expect(result.calls.every(call => call.model === 'captain-model')).toBe(true);
      const after = await fixture.read(sessionId);
      expect(after.snapshot.journal.filter(j => j.kind === 'action').at(-1).payload.actionId)
        .toBe(action + ':unresolved-effect');
      expect(after.effectLedger).toEqual(restored.effectLedger);
      if (action === 'reconcile') {
        expect(after.snapshot.frames[0].runtime.state.stateId).toBe('failed');
        expect(after.snapshot.frames[0].runtime.recoveryCheckpoint).toEqual(recovered);
        expect(JSON.parse(result.stdout).reply).not.toContain('▸ Retry:');
      } else {
        expect(after.snapshot.mode).toBe('chat');
        expect(after.retainedGenerations.code).toBeUndefined();
        expect(await readFile(join(root, 'repo', 'work.txt'), 'utf8')).toBe('work before interruption');
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
