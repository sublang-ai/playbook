// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { attachSessionHints, validateSessionHints } from './bin/portable-codec.js';
import * as captain from './playbook-captain.js';
import { createFixture, interceptExport } from './test-support/v20.js';

type Snapshot = captain.PlaybookCaptainShellSnapshot;

async function upgrade(root: string, command: 'code' | 'decide') {
  const fixture = await createFixture(root, command);
  const started = fixture.write();
  expect(started.code, started.stderr).toBe(0);
  const { sessionId } = JSON.parse(started.stdout);
  const file = join(root, 'sessions', sessionId);
  const read = () => fixture.read(sessionId);
  const before = await read();
  const runtime = before.snapshot.frames[0].runtime;
  expect(runtime.state.stateId).toBe('awaitBossReply');
  expect(runtime.recoveryCheckpoint).not.toHaveProperty('call');
  const hints = JSON.parse(await readFile(file + '.hints.json', 'utf8'));
  expect(hints).toMatchObject({ v: 1, players: { coder: 'coder-model-token-1' } });
  const source = captain.assertPlaybookCaptainShellSnapshot(attachSessionHints(
    before.snapshot, validateSessionHints(hints, await readFile(file + '.json'), before),
  ));
  await fixture.upgrade();
  const expected = structuredClone(source);
  if (expected.mode !== 'engaged.parked') throw new Error('expected a parked job');
  const [operation] = before.effectLedger.logicalOperations;
  expect(operation.boundaryIds).toHaveLength(1);
  const { operationId } = operation;
  Object.assign(expected.frames[0]!.runtime.recoveryCheckpoint!, { call: { operationId, exchanges: 1 } });
  return { run: fixture.run, sessionId, read, source, expected, operationId, operation, prompt: runtime.recoveryCheckpoint.prompt };
}

it.each(['code', 'decide'] as const)('answers a published 20.0.0 /%s job', async command => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-wait-')));
  try {
    const { run, sessionId, read, expected, operationId, operation, prompt } = await upgrade(root, command);
    const task = prompt.slice(prompt.indexOf('\n\n') + 2);
    expect(task).toContain('Design the copper bridge.');
    const exports: Snapshot[] = [];
    const spy = interceptExport(snapshot => {
      exports.push(snapshot);
      return snapshot;
    });
    for (const number of [2, 3]) {
      exports.length = 0;
      const reply = await run(sessionId, { number });
      expect(reply.code, reply.stderr).toBe(0);
      expect(JSON.parse(reply.stdout).sessionId).toBe(sessionId);
      expect(spy).toHaveBeenCalled();
      if (number === 2) expect(exports[0]).toEqual(expected);
      expect(exports[0]).toMatchObject({
        frames: [{ runtime: { recoveryCheckpoint: { call: { operationId, exchanges: number - 1 } } } }],
      });
      const players = reply.calls.filter(call => call.model !== 'captain-model');
      expect(players.map(call => call.model)).toEqual(['coder-model']);
      const [coder] = players;
      expect(coder.resume).toBe(number === 2 ? undefined : 'coder-model-token-2');
      expect(coder.prompt).toContain(task);
      if (number === 2) expect(coder.prompt).toContain('? ⟶\nApprove checkpoint 1?\n\nBoss ⟶\nUse copper option 2.');
      expect(coder.prompt.split('Use copper option ' + number + '.')).toHaveLength(2);
      const after = await read();
      expect(after.snapshot.frames[0].runtime).toMatchObject({
        state: { stateId: 'awaitBossReply' },
        recoveryCheckpoint: { call: { operationId, exchanges: number } },
      });
      expect(after.effectLedger.logicalOperations).toMatchObject([{
        operationId, pendingQuestion: { question: 'Approve checkpoint ' + number + '?' },
      }]);
      const ids = after.effectLedger.logicalOperations[0].boundaryIds;
      expect(ids).toHaveLength(number);
      expect(ids[0]).toBe(operation.boundaryIds[0]);
    }
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});

it('restores the published frame directly twice and rejects drift after shell verification (playbook-captain-43, playbook-cli-120)', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'v20-guard-')));
  try {
    const { run, sessionId, read, source, expected, operationId } = await upgrade(root, 'code');
    const original = structuredClone(source);

    async function refuse(fault: 'call' | 'history' | 'missing', directSource?: Snapshot) {
      let verified: Snapshot | undefined;
      const spy = interceptExport(snapshot => {
        verified = snapshot;
        if (fault === 'missing') return undefined;
        const changed = structuredClone(snapshot);
        if (changed.mode !== 'engaged.parked') throw new Error('expected a parked job');
        const runtime = changed.frames[0]!.runtime;
        if (fault === 'history') {
          Object.assign(runtime, { bossExchanges: [{ question: 'Another question?', reply: 'Yes.' }] });
        } else {
          Object.assign(runtime.recoveryCheckpoint!.call!, { operationId: '99000000-0000-4000-8000-000000000001' });
        }
        return changed;
      }, directSource);
      const saved = await read();
      const reply = await run(sessionId);
      spy.mockRestore();
      expect(verified).toBeDefined();
      expect(reply.code).toBe(1);
      expect(reply.stderr).toContain(fault === 'missing'
        ? 'Captain shell initialized without an exportable session snapshot'
        : 'restored Captain snapshot changed before the Boss turn');
      expect(reply.calls).toEqual([]);
      expect((await read()).snapshot).toEqual(saved.snapshot);
      return verified;
    }

    // Give the shell the original unfilled source independently of host migration.
    for (let i = 0; i < 2; i++) {
      expect(await refuse('missing', source)).toEqual(expected);
      expect(source).toEqual(original);
    }
    expect(await refuse('history')).toEqual(expected);
    expect(await refuse('call')).toEqual(expected);
    const continued = await run(sessionId);
    expect(continued.code, continued.stderr).toBe(0);
    expect(await refuse('call')).toMatchObject({
      frames: [{ runtime: { recoveryCheckpoint: { call: { operationId, exchanges: 2 } } } }],
    });
  } finally {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});
