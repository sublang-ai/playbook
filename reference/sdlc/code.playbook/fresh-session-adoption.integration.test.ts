// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// session-storage-28: a store can hold sessions another computer owns, so an
// embedding host says which ones a fresh session may adopt from. The store,
// leases, Captain shell and CODE artifact are real; only the provider is not.

import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import codePlaybookRegistryEntry from '../../code/playbooks/code/code.playbook/code.registry.js';
import { initWorktree } from './test-support/worktree.js';
import { createSessionStore, projectCaptainSessionStructure } from './session-store.js';
import {
  createCaptainSessionHost, executionConfigFromPlan, installRetainedGenerationsForLaunch,
  loadLaunchPlan, openSessionHost,
} from './session-host.js';
import { readFixtureManifest, writeFixtureFile } from './test-support/session-persistence.js';


// The player fails, so its run parks and settles as a retained generation.
class FailingPlayerAdapter {
  readonly agent = 'claude-code';
  async *run(prompt: string) {
    const control = prompt.includes('An action just settled');
    yield createEvent('done', this.agent, {
      ...(control ? { status: 'success', result: 'The run stopped.' } : { status: 'error', error: 'player failed' }),
      usage: { toolUses: 0 }, durationMs: 1,
    } as never, 'fixture');
  }
  async isAvailable() { return true; }
}

const never = () => false;
let root: string;
let options: any;
let sessionsDir: string;
let older: string;
let newest: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fresh-session-adoption-'));
  const cwd = join(root, 'repository');
  initWorktree(cwd);
  const userConfigPath = join(root, 'playbook.config.yaml');
  await writeFile(userConfigPath, [
    'captain: { adapter: claude, model: fixture }',
    'players:',
    '  dev.coder: { adapter: claude, model: fixture }',
    'playbooks:',
    '  code: { from: "mod://code", roles: { coder: dev.coder } }',
    '',
  ].join('\n'));
  const loadModule = async () => ({ default: codePlaybookRegistryEntry });
  sessionsDir = join(root, 'sessions');
  options = {
    mode: 'new', cwd, loadModule,
    config: executionConfigFromPlan(await loadLaunchPlan({ userConfigPath, loadModule })),
    adapterImports: { claude: async () => FailingPlayerAdapter },
  };
  options.store = createSessionStore({ sessionsDir });
  older = await stoppedSession();
  newest = await stoppedSession();
  await cp(sessionsDir, join(root, 'prepared'), { recursive: true });
});
beforeEach(async () => {
  await rm(sessionsDir, { recursive: true, force: true });
  await cp(join(root, 'prepared'), sessionsDir, { recursive: true });
  options.store = createSessionStore({ sessionsDir });
  await options.store.prepare();
});
afterAll(() => rm(root, { recursive: true, force: true }));

/** A settled session holding a stopped CODE run of its own. */
async function stoppedSession() {
  const host = await openSessionHost({ ...options, mayAdoptFrom: never });
  const record = await host.handleBossTurn('/code Rename the helper');
  await host.dispose();
  expect(Object.keys(record.retainedGenerations ?? {})).toEqual(['code']);
  return host.sessionId;
}

/** Open a fresh session, close it, and return what it recorded. */
async function freshSession(extra: Record<string, unknown> = {}) {
  const host = await openSessionHost({ ...options, ...extra });
  const record = await host.read();
  await host.dispose();
  return record!;
}

/** Every file of one session, leases included, by path. */
async function filesOf(sessionId: string) {
  const files: Record<string, string> = {};
  for (const entry of await readdir(sessionsDir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isFile() && path.includes(sessionId)) files[path] = await readFile(path, 'base64');
  }
  return files;
}

/** The entries of the sessions folder that belong to one session. */
const filesUnder = async (sessionId: string) =>
  (await readdir(sessionsDir)).filter((name) => name.startsWith(sessionId));
const manifestOf = (sessionId: string) => join(sessionsDir, `${sessionId}.json`);
const exists = async (sessionId: string) => (await readdir(sessionsDir)).includes(`${sessionId}.json`);

describe('which sessions a fresh one may adopt from', () => {
  it('without a choice, adopts from the newest and rewrites it', async () => {
    const before = await readFile(manifestOf(newest));
    const fresh = await freshSession();
    expect(Object.keys(fresh.retainedGenerations!)).toEqual(['code']);
    expect(await readFile(manifestOf(newest))).not.toEqual(before);
    expect((await options.store.read(newest)).retainedGenerations).toEqual({});
  });

  it('lets two open sessions work in one folder at once', async () => {
    const hosts = [await openSessionHost({ ...options, mayAdoptFrom: never }), await openSessionHost({ ...options, mayAdoptFrom: never })];
    try {
      const records = await Promise.all(hosts.map((host) => host.handleBossTurn('/code Rename the helper')));
      for (const record of records) {
        expect(record.state).toBe('settled');
        expect(record.snapshot.lastError.cause.code).toBe('player-failed');
        expect(Object.keys(record.retainedGenerations)).toEqual(['code']);
      }
    } finally {
      for (const host of hosts) await host.dispose();
    }
  });

  it('skips a refused session for the next older admitted one', async () => {
    const before = await filesOf(newest);
    const asked: string[] = [];
    const fresh = await freshSession({
      mayAdoptFrom: async (id: string) => { asked.push(id); return id === older; },
    });
    expect(Object.keys(fresh.retainedGenerations!)).toEqual(['code']);
    expect((await options.store.read(older)).retainedGenerations).toEqual({});
    // Not even a lease was taken on the refused session.
    expect(await filesOf(newest)).toEqual(before);
    // Newest first, then again while the admitted session's lease is held.
    expect(asked).toEqual([newest, older, newest, older]);
  });

  it('lets no refused history-only or unreadable session block an admitted one', async () => {
    const path = manifestOf(newest);
    const { schemaVersion, sessionId, cwd, createdAt, updatedAt, replay, contextSeq } = await readFixtureManifest(path) as any;
    await writeFixtureFile(path, JSON.stringify({ schemaVersion, kind: 'captain-session', state: 'history-only', sessionId, cwd, createdAt, updatedAt, replay, contextSeq, reason: 'kept as history' }));
    const unreadable = randomUUID();
    await writeFile(manifestOf(unreadable), '{not-json', { mode: 0o600 });
    const before = [await filesOf(newest), await filesOf(unreadable)];
    // Admitted, either one leaves the fresh session empty.
    for (const refused of [newest, unreadable]) {
      const blocked = await freshSession({ mayAdoptFrom: (id: string) => id !== refused });
      expect(blocked.retainedGenerations).toEqual({});
      await options.store.delete(blocked.sessionId);
    }
    const fresh = await freshSession({ mayAdoptFrom: (id: string) => id === older });
    expect(Object.keys(fresh.retainedGenerations!)).toEqual(['code']);
    expect((await options.store.read(older)).retainedGenerations).toEqual({});
    expect([await filesOf(newest), await filesOf(unreadable)]).toEqual(before);
  });

  it('starts empty without asking about older sessions after refusal under lease', async () => {
    const asked: string[] = [];
    const fresh = await freshSession({
      mayAdoptFrom: async (id: string) => {
        asked.push(id);
        if (id === older) throw new Error('older session must not be consulted');
        return (await options.store.readLeaseState(id)) !== 'active';
      },
    });
    expect(asked).toEqual([newest, newest]);
    expect(fresh.retainedGenerations).toEqual({});
  });

  it('changes no record when the answer changes or fails under the source lease', async () => {
    const records = () => Promise.all([older, newest].map((id) => readFile(manifestOf(id))));
    const before = await records();
    const second = (answer: () => boolean) => {
      let asked = false;
      return async (id: string) => {
        if (id !== newest) return true;
        if (!asked) return asked = true;
        expect(await options.store.readLeaseState(newest)).toBe('active');
        return answer();
      };
    };
    const sessionId = randomUUID();
    const fails = second(() => { throw new Error('owner unknown'); });
    await expect(freshSession({ sessionId, mayAdoptFrom: fails })).rejects.toThrow('owner unknown');
    expect(await exists(sessionId)).toBe(false);
    // What the failed opening left of the fresh session goes with a delete.
    expect(await filesUnder(sessionId)).not.toEqual([]);
    await options.store.delete(sessionId);
    expect(await filesUnder(sessionId)).toEqual([]);
    expect((await freshSession({ mayAdoptFrom: second(() => false) })).retainedGenerations).toEqual({});
    expect(await records()).toEqual(before);
    expect(await options.store.readLeaseState(newest)).toBe('idle');
  });

  it('refuses to open on a choice that gives no answer', async () => {
    const before = await filesOf(newest);
    for (const [mayAdoptFrom, reason] of [
      [() => { throw new Error('owner unknown'); }, 'owner unknown'],
      [async () => { throw new Error('owner unknown'); }, 'owner unknown'],
      [() => undefined, 'mayAdoptFrom must return a boolean'],
    ] as const) {
      const sessionId = randomUUID();
      await expect(freshSession({ sessionId, mayAdoptFrom })).rejects.toThrow(reason);
      expect(await exists(sessionId)).toBe(false);
      expect(await options.store.readLeaseState(sessionId)).toBe('idle');
    }
    // A choice that is no function is refused before the fresh session is leased.
    const unopened = randomUUID();
    const store = { ...options.store, acquire: () => { throw new Error('leased'); } };
    for (const mayAdoptFrom of [true, null]) {
      await expect(freshSession({ store, sessionId: unopened, mayAdoptFrom }))
        .rejects.toThrow('mayAdoptFrom must be a function');
    }
    // A refusal of every session is an answer: the fresh one starts empty.
    expect((await freshSession({ mayAdoptFrom: never })).retainedGenerations).toEqual({});
    expect(await filesOf(newest)).toEqual(before);
  });

  it('keeps a choice given with the fresh boundary of a launch', async () => {
    const before = await filesOf(newest);
    const { config, cwd, store } = options;
    const sessionId = randomUUID();
    const lease = await store.acquire(sessionId);
    const { host, shell, snapshot } = await createCaptainSessionHost({ ...options, sessionId, sessionLease: lease });
    try {
      await installRetainedGenerationsForLaunch({
        lease, shell,
        freshBoundary: {
          cwd, structuralProjection: projectCaptainSessionStructure(config),
          executionProjection: config, snapshot, mayAdoptFrom: never,
        },
      });
    } finally {
      await host.dispose();
      await lease.release();
    }
    expect(await filesOf(newest)).toEqual(before);
    expect((await store.read(sessionId)).retainedGenerations).toEqual({});
  });
});
