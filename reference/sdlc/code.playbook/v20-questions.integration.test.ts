// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { expectedLegacyCallId } from '../../../src/test-support/legacy-call.js';
import { createFixture, interceptExport } from './test-support/v20.js';
import { createSessionStore } from './session-store.js';
import { CODER_QUESTION, PROPOSAL_QUESTION, REVIEW_QUESTION } from './test-support/upgrade-questions.mjs';

it('answers only the saved nested REVIEW and returns once through its CODE edge (playbook-cli-120, playbook-captain-43)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-nested-')));
  try {
    const f = await createFixture(root, 'code', { review: true });
    const started = f.write({ scenario: 'nested' });
    expect(started.code, started.stderr).toBe(0);
    const { sessionId } = JSON.parse(started.stdout);
    const before = await f.read(sessionId);
    expect(started.calls.filter(call => call.model !== 'captain-model').map(call => call.model))
      .toEqual(['coder-model', 'reviewer-model']);
    expect(before.snapshot.frames.map(frame => frame.playbookId)).toEqual(['code', 'review']);
    const [parent, child] = before.snapshot.frames;
    expect(parent.runtime.state.stateId).toBe('reviewIntent');
    expect(child.runtime.pendingBossQuestions).toMatchObject([{ question: REVIEW_QUESTION }]);
    expect(child.runtime.recoveryCheckpoint).not.toHaveProperty('call');
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: join(root, 'repo'), encoding: 'utf8' });
    const { source } = await f.source(before);
    const original = structuredClone(source);
    expect(child.sessionId).not.toBe(parent.sessionId);
    const { stateId, boundaryPrefix, id } = child.runtime.recoveryCheckpoint;
    const call = { operationId: expectedLegacyCallId(child.sessionId, stateId, boundaryPrefix, id), exchanges: 1 };
    const expected = structuredClone(source);
    if (expected.mode !== 'engaged.parked') throw new Error('expected a parked job');
    Object.assign(expected.frames[1]!.runtime.recoveryCheckpoint!, { call });
    await f.upgrade();
    const restoredCopies = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const probe = interceptExport(snapshot => { restoredCopies.push(structuredClone(snapshot)); return undefined; }, source);
      const refused = await f.run(sessionId, { scenario: 'nested', number: 2 });
      probe.mockRestore();
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain('Captain shell initialized without an exportable session snapshot');
      expect(refused.calls).toEqual([]);
      expect(restoredCopies[attempt]).toEqual(expected);
      expect(source).toEqual(original);
      expect((await f.read(sessionId)).snapshot).toEqual(before.snapshot);
    }
    let restored;
    const spy = interceptExport(snapshot => { restored ??= structuredClone(snapshot); return snapshot; });
    const reply = await f.run(sessionId, { scenario: 'nested', number: 2, text: 'Accept the copper bridge.' });
    spy.mockRestore();
    expect(reply.code, reply.stderr).toBe(0);
    expect(JSON.parse(reply.stdout).sessionId).toBe(sessionId);
    expect(restored.frames[0]).toEqual(parent);
    const restoredChild = restored.frames[1];
    expect(restoredChild.runtime.recoveryCheckpoint.call).toEqual(call);
    expect(restored).toEqual(restoredCopies[0]);
    const normalizedChild = structuredClone(restoredChild);
    delete normalizedChild.runtime.recoveryCheckpoint.call;
    expect(normalizedChild).toEqual(child);
    const players = reply.calls.filter(call => call.model !== 'captain-model');
    expect(players.map(call => call.model)).toEqual(['reviewer-model']);
    expect(players[0].resume).toBeUndefined();
    const originalTask = child.runtime.recoveryCheckpoint.prompt.split('\n\n').slice(1).join('\n\n');
    expect(players[0].prompt).toContain(originalTask);
    expect(players[0].prompt).toContain('? ⟶\n' + REVIEW_QUESTION + '\n\nBoss ⟶\nAccept the copper bridge.');
    expect(players[0].prompt.split('Accept the copper bridge.')).toHaveLength(2);
    const after = await f.read(sessionId);
    expect(after.snapshot.mode).toBe('chat');
    expect(after.effectLedger.boundaries.filter(boundary => boundary.roleId === 'coder')).toHaveLength(1);
    expect(after.effectLedger.boundaries.filter(boundary => boundary.roleId === 'reviewer')).toHaveLength(2);
    expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: join(root, 'repo'), encoding: 'utf8' })).toBe(commit);
    const stream = await createSessionStore({ sessionsDir: join(root, 'sessions') }).readStream(sessionId);
    const trace = stream.entries.map(({ record }) => record)
      .filter(record => record.type === 'captain_telemetry' && record.topic === 'playbook.trace')
      .map(record => record.payload).filter(event => event.playbookId === 'code');
    const startedCalls = trace.filter(event => event.type === 'playbook.call.started');
    const finishedCalls = trace.filter(event => event.type === 'playbook.call.finished');
    expect(startedCalls).toHaveLength(1);
    expect(finishedCalls).toHaveLength(1);
    expect(finishedCalls[0]).toMatchObject({ callId: child.parentCallId, sessionId: parent.sessionId });
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});

it('answers DECIDE cohort members independently without a group checkpoint or repeated proposals (playbook-cli-120)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-cohort-')));
  try {
    const f = await createFixture(root, 'decide');
    const started = f.write({ scenario: 'cohort' });
    expect(started.code, started.stderr).toBe(0);
    const { sessionId } = JSON.parse(started.stdout);
    const before = await f.read(sessionId);
    const runtime = before.snapshot.frames[0].runtime;
    expect(runtime.pendingBossQuestions.map(q => q.question).sort()).toEqual([CODER_QUESTION, PROPOSAL_QUESTION].sort());
    expect(runtime).not.toHaveProperty('recoveryCheckpoint');
    await f.upgrade();
    let restored;
    const spy = interceptExport(snapshot => { restored ??= structuredClone(snapshot); return snapshot; });
    const first = await f.run(sessionId, { scenario: 'cohort', number: 2, text: 'Coder: propose copper arches.' });
    spy.mockRestore();
    expect(first.code, first.stderr).toBe(0);
    expect(restored.frames[0].runtime).toEqual(runtime);
    const coder = first.calls.filter(call => call.model !== 'captain-model');
    expect(coder.map(call => call.model)).toEqual(['coder-model']);
    expect(coder[0].resume).toBeUndefined();
    expect(coder[0].prompt).toContain('Design the copper bridge.');
    expect(coder[0].prompt).toContain('? ⟶\n' + CODER_QUESTION + '\n\nBoss ⟶\nCoder: propose copper arches.');
    expect(coder[0].prompt.split('Coder: propose copper arches.')).toHaveLength(2);
    const staged = await f.read(sessionId);
    const waiting = staged.snapshot.frames[0].runtime;
    expect(waiting.pendingBossQuestions).toEqual([runtime.pendingBossQuestions.find(q => q.question === PROPOSAL_QUESTION)]);
    expect(waiting).not.toHaveProperty('recoveryCheckpoint');
    expect(waiting.machine.context.stagedCoderProposal).toBe('Fixture proposal: coder prefers copper arches.');
    const second = await f.run(sessionId, { scenario: 'cohort', number: 3, text: 'Reviewer: propose copper trusses.' });
    expect(second.code, second.stderr).toBe(0);
    const players = second.calls.filter(call => call.model !== 'captain-model');
    expect(players.map(call => call.model)).toEqual(['reviewer-model', 'coder-model']);
    expect(players[0].resume).toBeUndefined();
    expect(players[0].prompt).toContain('? ⟶\n' + PROPOSAL_QUESTION + '\n\nBoss ⟶\nReviewer: propose copper trusses.');
    expect(players[0].prompt.split('Reviewer: propose copper trusses.')).toHaveLength(2);
    expect(players[1].prompt).toContain('Fixture proposal: reviewer prefers copper trusses.');
    const after = await f.read(sessionId);
    expect(after.snapshot.frames[0].runtime).toMatchObject({
      state: { stateId: 'awaitBossReply' },
      machine: { context: {
        coderProposal: 'Fixture proposal: coder prefers copper arches.',
        reviewerProposal: 'Fixture proposal: reviewer prefers copper trusses.',
      } },
      recoveryCheckpoint: { call: { exchanges: 1 } },
    });
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps a published completed DECIDE proposal while answering its waiting peer (playbook-cli-120)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-staged-')));
  try {
    const f = await createFixture(root, 'decide');
    const started = f.write({ scenario: 'cohort', text: '/decide Design the copper bridge. Reviewer has enough context.' });
    expect(started.code, started.stderr).toBe(0);
    const { sessionId } = JSON.parse(started.stdout);
    const before = await f.read(sessionId);
    const runtime = before.snapshot.frames[0].runtime;
    expect(runtime.pendingBossQuestions).toMatchObject([{ question: CODER_QUESTION }]);
    expect(runtime.machine.context.stagedReviewerProposal).toBe('Fixture proposal: reviewer prefers copper trusses.');
    expect(runtime).not.toHaveProperty('recoveryCheckpoint');
    await f.upgrade();
    let restored;
    const spy = interceptExport(snapshot => { restored ??= structuredClone(snapshot); return snapshot; });
    const reply = await f.run(sessionId, { scenario: 'cohort', number: 2, text: 'Coder: propose copper arches.' });
    spy.mockRestore();
    expect(reply.code, reply.stderr).toBe(0);
    expect(restored.frames[0].runtime).toEqual(runtime);
    const players = reply.calls.filter(call => call.model !== 'captain-model');
    expect(players.map(call => call.model)).toEqual(['coder-model', 'coder-model']);
    expect(players[0].prompt).toContain('? ⟶\n' + CODER_QUESTION + '\n\nBoss ⟶\nCoder: propose copper arches.');
    expect(players[1].prompt).toContain('Fixture proposal: reviewer prefers copper trusses.');
    expect((await f.read(sessionId)).snapshot.frames[0].runtime).toMatchObject({
      state: { stateId: 'awaitBossReply' },
      machine: { context: {
        coderProposal: 'Fixture proposal: coder prefers copper arches.',
        reviewerProposal: 'Fixture proposal: reviewer prefers copper trusses.',
      } },
    });
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});
