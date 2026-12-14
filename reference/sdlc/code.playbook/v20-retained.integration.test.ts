// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createFixture } from './test-support/v20.js';

it('adopts a dismissed published 20.0.0 waiting job and answers its retained call once (playbook-cli-120)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-retained-')));
  try {
    const fixture = await createFixture(root, 'code');
    const started = fixture.write();
    expect(started.code, started.stderr).toBe(0);
    const { sessionId } = JSON.parse(started.stdout);
    const waiting = await fixture.read(sessionId);
    const source = waiting.snapshot.frames[0];
    expect(source.runtime.state.stateId).toBe('awaitBossReply');
    expect(source.runtime.recoveryCheckpoint).not.toHaveProperty('call');
    const operation = waiting.effectLedger.logicalOperations[0];
    expect(operation.boundaryIds).toHaveLength(1);

    const dismissed = fixture.write({ sessionId, number: 2, text: 'Dismiss this job.', action: { action: 'dismiss' } });
    expect(dismissed.code, dismissed.stderr).toBe(0);
    expect(dismissed.calls.filter(call => call.model !== 'captain-model')).toEqual([]);
    const retained = await fixture.read(sessionId);
    expect(retained.snapshot.mode).toBe('chat');
    expect(retained.retainedGenerations.code.frames[0].runtime.recoveryCheckpoint).not.toHaveProperty('call');

    await fixture.upgrade();
    const resumed = await fixture.run(sessionId, {
      number: 3, text: 'Resume the retained coding job.', action: { action: 'resume', playbookId: 'code' },
    });
    expect(resumed.code, resumed.stderr).toBe(0);
    expect(resumed.calls.filter(call => call.model !== 'captain-model')).toEqual([]);
    const adopted = await fixture.read(sessionId);
    expect(adopted.snapshot.lastAction).toBe('resume');
    const frame = adopted.snapshot.frames[0];
    expect(frame.sessionId).not.toBe(source.sessionId);
    expect(frame.runtime).toMatchObject({
      state: { stateId: 'awaitBossReply' },
      retainedEffectSourceSessionId: source.sessionId,
      recoveryCheckpoint: { call: { operationId: operation.operationId, exchanges: 1 } },
    });
    expect(adopted.effectLedger).toEqual(retained.effectLedger);

    const answered = await fixture.run(sessionId, { number: 4 });
    expect(answered.code, answered.stderr).toBe(0);
    const players = answered.calls.filter(call => call.model !== 'captain-model');
    expect(players).toHaveLength(1);
    expect(players[0].model).toBe('coder-model');
    expect(players[0].resume).toBeUndefined();
    const prompt = source.runtime.recoveryCheckpoint.prompt;
    const task = prompt.slice(prompt.indexOf('\n\n') + 2);
    expect(task).toContain('Design the copper bridge.');
    expect(players[0].prompt).toContain(task);
    expect(players[0].prompt).toContain('? ⟶\nApprove checkpoint 1?\n\nBoss ⟶\nUse copper option 4.');
    expect(players[0].prompt.split('Use copper option 4.')).toHaveLength(2);
    const after = await fixture.read(sessionId);
    expect(after.snapshot.frames[0].runtime.recoveryCheckpoint.call).toEqual({
      operationId: operation.operationId, exchanges: 2,
    });
    expect(after.effectLedger.logicalOperations[0]).toMatchObject({
      operationId: operation.operationId, pendingQuestion: { question: 'Approve checkpoint 4?' },
    });
    expect(after.effectLedger.logicalOperations[0].boundaryIds).toHaveLength(2);
    expect(after.effectLedger.logicalOperations[0].boundaryIds[0]).toBe(operation.boundaryIds[0]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['file', 'bundled'])('refuses a changed %s intent before reopening a published 20.0.0 job (playbook-cli-120)', async kind => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-intent-')));
  try {
    const fixture = await createFixture(root, 'code', { bundled: kind === 'bundled' });
    const started = fixture.write();
    expect(started.code, started.stderr).toBe(0);
    const { sessionId } = JSON.parse(started.stdout);
    const before = await fixture.read(sessionId);
    expect(before.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
    expect(before.snapshot.frames[0].runtime.recoveryCheckpoint).not.toHaveProperty('call');
    const manifest = join(root, 'sessions', sessionId + '.json');
    const bytes = await readFile(manifest);
    if (kind === 'bundled') {
      expect(Object.keys(before.structuralProjection.catalog).sort()).toEqual([
        'branch', 'code', 'decide', 'dev', 'inspect', 'pr', 'review',
      ]);
      for (const [id, entry] of Object.entries(before.structuralProjection.catalog)) {
        expect(entry).toMatchObject({ from: '@sublang/playbook/' + id + '/registry' });
      }
    } else {
      const registry = join(root, 'code.registry.js');
      const original = await readFile(registry, 'utf8');
      const changed = original.replace(/intent: '[^']*'/, "intent: 'a different coding intent'");
      expect(changed).not.toBe(original);
      await writeFile(registry, changed);
    }
    await fixture.upgrade();

    const refused = await fixture.run(sessionId);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('stored playbook "code" no longer matches its recorded manifest identity');
    expect(refused.calls).toEqual([]);
    expect(await readFile(manifest)).toEqual(bytes);
    expect((await fixture.read(sessionId)).snapshot).toEqual(before.snapshot);
    expect(refused.stderr).toContain('Finish this job with the original version and definitions before upgrading, or start a new job.');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
