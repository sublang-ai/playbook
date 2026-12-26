// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// DR-128: a session an earlier Playbook saved, its manifest of version 7,
// can be read and never continued, and nothing writes to it.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEvent } from '@sublang/cligent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discardSessionUncertain, openSessionHost } from './session-host.js';
import { openSessionStore } from './session-store.js';
import { createCaptainSessionStore, projectCaptainSessionStructure } from './bin/session-store.js';
import { runPlaybookCli } from './bin/playbook.js';
import { runPlaybookRun } from './bin/run.js';
import { createSessionFiles } from './bin/session-files.js';
import { upgradeSessions } from './bin/session-upgrade.js';
import { writeFixtureFile } from './test-support/session-persistence.js';

// What the host reads from the shell's export while a test changes it.
const hostExport = vi.hoisted(() => ({ change: undefined as undefined | ((snapshot: any) => any) }));
vi.mock('./playbook-captain.js', async (original) => {
  const module = await original<any>();
  return {
    ...module,
    createPlaybookCaptainShell: (...args: any[]) => {
      const shell = module.createPlaybookCaptainShell(...args);
      return { ...shell, exportSnapshot: () => (hostExport.change ?? ((value: any) => value))(shell.exportSnapshot()) };
    },
  };
});

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))); });
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const fixtures = fileURLToPath(new URL('./fixtures/legacy-sessions/', import.meta.url));
const REASON = /^This session was saved by an earlier Playbook\. Its history can be read; it cannot be continued\.$/;
const settled = '8a000000-0000-4000-8000-000000000001';
const uncertain = '8a000000-0000-4000-8000-000000000002';
const historyOnly = '8a000000-0000-4000-8000-000000000003';
const trailing = '7a000000-0000-4000-8000-000000000001';
const torn = '7a000000-0000-4000-8000-000000000002';
const crashed = '9c000000-0000-4000-8000-000000000001';
const retained = '9c000000-0000-4000-8000-000000000002';
const earlier = [settled, uncertain, historyOnly, trailing, torn, crashed, retained];
const current = '9a000000-0000-4000-8000-000000000001';
const fresh = '9a000000-0000-4000-8000-000000000002';
const attempt = '9a000000-0000-4000-8000-000000000011';

// Every file of one session but the marks its leases leave.
async function filesOf(sessionsDir: string, id: string) {
  const files: Record<string, string> = {};
  for (const entry of await fs.readdir(sessionsDir, { recursive: true, withFileTypes: true })) {
    const path = relative(sessionsDir, join(entry.parentPath, entry.name));
    if (path.startsWith(id) && entry.isFile()) files[path] = digest(await fs.readFile(join(sessionsDir, path)));
  }
  return files;
}
const cannotContinue = (cwd: string) =>
  `the sessions saved for ${cwd} cannot be continued: begin a new one, or name another with --session <id>`;
const allFiles = async (sessionsDir: string) =>
  Object.fromEntries(await Promise.all(earlier.map(async (id) => [id, await filesOf(sessionsDir, id)])));

async function storedManifest(sessionsDir: string, id: string) {
  const files = createSessionFiles({ sessionsDir, sessionId: id });
  return (await files.decodeManifest(await fs.readFile(join(sessionsDir, `${id}.json`)))).manifest;
}

// The complete records of the log an earlier release wrote for one session.
async function writtenRecords(id: string) {
  const native = join(fixtures, 'native', `${id}.replay`);
  const parts = [crashed, retained].includes(id)
    ? (await fs.readdir(native)).sort().map((name) => join(native, name))
    : [join(fixtures, 'expected', `${id}.replay.jsonl`)];
  const log = (await Promise.all(parts.map((path) => fs.readFile(path, 'utf8')))).join('');
  return log.slice(0, log.lastIndexOf('\n')).split('\n').map((line) => JSON.parse(line));
}

// The sessions the earlier releases wrote. Converted to the current files:
// settled, uncertain with recorded work, history alone, and two with a record
// after the checkpoint, one's log ending in an unfinished line. As Playbook 21.0.0 left them: one whose process died
// in a turn, and a settled one, the newest, with a retained run.
async function earlierSessions() {
  const base = await fs.mkdtemp(join(tmpdir(), 'earlier-sessions-'));
  roots.push(base);
  const sessionsDir = join(base, 'sessions');
  await fs.cp(join(fixtures, 'sessions'), sessionsDir, { recursive: true });
  await fs.cp(join(fixtures, 'native'), sessionsDir, { recursive: true });
  for (const entry of await fs.readdir(sessionsDir, { recursive: true, withFileTypes: true })) {
    await fs.chmod(join(entry.parentPath, entry.name), entry.isDirectory() ? 0o700 : 0o600);
  }
  await fs.chmod(sessionsDir, 0o700);
  await upgradeSessions({ root: sessionsDir });
  for (const id of earlier) expect((await storedManifest(sessionsDir, id)).schemaVersion).toBe(7);
  expect((await storedManifest(sessionsDir, crashed)).uncertain.progress.steps).toHaveLength(1);
  expect(Object.keys((await storedManifest(sessionsDir, retained)).retainedGenerations)).toEqual(['code']);
  return sessionsDir;
}

// What a host gives a fresh session, in the current shapes.
function freshBoundary(cwd: string) {
  const provider = { kind: 'provider-default' };
  const agent = { adapter: 'claude', model: provider, effort: provider, permissions: { mode: 'auto' } };
  const catalog = { code: {
    id: 'code', from: '@sublang/playbook/code/registry', manifestCommand: 'code', command: 'code', intent: 'Implement a requested change.',
    artifactSchema: 4, requiredRoleIds: ['coder'], concurrentRoleSets: [], options: {},
  } };
  const executionProjection = {
    schemaVersion: 2, captain: agent, players: [{ id: 'dev.coder', ...agent }],
    catalog: { code: { ...catalog.code, roles: { coder: { playerId: 'dev.coder', model: provider, effort: provider } } } },
  };
  const structuralProjection: any = projectCaptainSessionStructure(executionProjection);
  const captainSession = '80000000-0000-4000-8000-000000000001';
  const state = { value: 'routing', activeStateIds: ['routing'], tags: ['playbook.parked'], status: 'active', quiescent: true, stateId: 'routing' };
  return {
    cwd, structuralProjection, executionProjection,
    snapshot: {
      schemaVersion: 5,
      captain: {
        sessionId: captainSession, agent: structuralProjection.captain, conversation: { kind: 'unopened' },
        runtime: {
          schemaVersion: 5, playbookId: 'captain', machine: { value: 'routing', status: 'active' }, roleResumeTokens: {},
          sequences: { trace: 0, turn: 0, judgeCall: 0, playerCall: 0, playbookCall: 0, captainCall: 0 }, state, pendingBossQuestions: [],
        },
      },
      playerSessions: Object.fromEntries(structuralProjection.players.map(({ id, ...player }: any) => [id, player])),
      issuedSessionIds: [captainSession], sequences: { turn: 0, journal: 0 }, journal: [], mode: 'chat',
    },
  };
}
async function startSession(store: any, id: string, cwd: string) {
  const lease = await store.acquire(id);
  return { lease, record: await lease.initializeSettledWithPredecessor(freshBoundary(cwd)) };
}

// The command line over one sessions folder, with an answering Captain and a
// CODE no session may start.
async function commandLine(sessionsDir: string, cwd: string) {
  const root = await fs.mkdtemp(join(tmpdir(), 'earlier-sessions-cli-'));
  roots.push(root);
  const userConfigPath = join(root, 'config.yaml');
  await fs.writeFile(userConfigPath, [
    'captain: { adapter: claude, model: captain }',
    'players:',
    '  dev.coder: { adapter: claude, model: worker }',
    'playbooks:',
    '  code: { from: "mod://code", roles: { coder: dev.coder } }',
    '',
  ].join('\n'));
  let calls = 0;
  class Adapter {
    readonly agent = 'claude-code';
    async *run() {
      calls += 1;
      yield createEvent('done', this.agent, {
        status: 'success', result: JSON.stringify({ action: 'respond', text: 'Ready.' }),
        resumeToken: 'captain', usage: { toolUses: 0 }, durationMs: 1,
      } as never, 'fixture');
    }
    async isAvailable() { return true; }
  }
  const createRuntime = Object.assign(
    () => { throw new Error('no run of CODE may be built'); },
    { compat: { artifactSchema: 4, runtimeAbi: 1 } },
  );
  const code = {
    id: 'code', command: 'code', intent: 'Implement a requested change.', artifactSchema: 4,
    runtimeProfile: { kind: 'shared-factory', compat: createRuntime.compat },
    requiredRoleIds: ['coder'], concurrentRoleSets: [], validateOptions: (value: unknown) => value ?? {}, createRuntime,
  };
  async function run(cli: any, argv: string[]) {
    const text = { stdout: '', stderr: '' };
    const writer = (name: 'stdout' | 'stderr') => ({ write: (value: string) => { text[name] += value; return true; } });
    calls = 0;
    const result = await cli({
      argv, cwd, homeDir: root, tmuxPlayBin: join(root, 'tmux-play.js'), env: { ANTHROPIC_API_KEY: 'fixture' }, userConfigPath,
      sessionStore: createCaptainSessionStore({ sessionsDir }),
      loadModule: async () => ({ default: code }), adapterImports: { claude: async () => Adapter },
      getAgentRuntimeReadiness: async () => [],
      stdin: { isTTY: true }, stdout: writer('stdout'), stderr: writer('stderr'),
    });
    return { code: result.code, calls, ...text };
  }
  return {
    run: (...argv: string[]) => run(runPlaybookRun, argv),
    interactive: (...argv: string[]) => run(runPlaybookCli, argv),
  };
}

describe('sessions an earlier Playbook saved (session-storage-30, DR-128)', () => {
  it('presents every one as history in its summary, history, validation and export, and changes no byte', async () => {
    const sessionsDir = await earlierSessions();
    const before = await allFiles(sessionsDir);
    const store = createCaptainSessionStore({ sessionsDir });
    const listed = await openSessionStore(sessionsDir).list();
    expect(listed.skipped).toEqual([]);
    for (const id of earlier) {
      const stored = await storedManifest(sessionsDir, id);
      const reason = id === historyOnly ? stored.reason : expect.stringMatching(REASON);
      expect(listed.sessions.find(({ sessionId }) => sessionId === id)).toMatchObject({ state: 'history-only', cwd: stored.cwd, updatedAt: stored.updatedAt });
      expect(await store.readSummary(id)).toMatchObject({ sessionId: id, state: 'history-only' });
      const { schemaVersion: _number, state: _state, reason: _reason, ...identity } = await store.readManifest(id);
      expect(stored).toMatchObject(identity);
      expect(await store.readManifest(id)).toMatchObject({ state: 'history-only', reason });
      expect((await store.readHistory(id)).entries).toEqual(await writtenRecords(id));
      const validation = await store.validate(id);
      expect(validation).toMatchObject({ integrityValid: true, resumable: false });
      expect(validation.reasons).toContainEqual(reason);
      expect(validation.reasons.filter((text: string) => text !== validation.manifest.reason))
        .toEqual(id === torn ? ['session replay has an unfinished final record'] : []);
      const bundle = await store.exportBundle(id);
      expect(digest(bundle.manifest)).toBe(before[id][`${id}.json`]);
      expect(digest(bundle.replay)).toBe(stored.replay.sha256);
    }
    expect(await allFiles(sessionsDir)).toEqual(before);
  });

  it('refuses every act that would write with the stated reason, and changes no byte', async () => {
    const sessionsDir = await earlierSessions();
    const before = await allFiles(sessionsDir);
    // The unfinished line a lease would repair is really there.
    expect((await createCaptainSessionStore({ sessionsDir }).readHistory(torn)).pendingTail).toBe(true);
    const store = createCaptainSessionStore({ sessionsDir });
    await openSessionStore(sessionsDir).list();
    for (const id of earlier) {
      const { reason } = await store.readManifest(id);
      // Continuation, a retry, a discard, a restore and an append all need
      // the execution lease; it is refused before the log is opened.
      await expect(store.read(id)).rejects.toMatchObject({ schemaVersion: 7, reason });
      const refused = await store.acquire(id).then(() => undefined, (error: Error) => error);
      expect(refused?.message).toContain(reason);
      await expect(openSessionStore(sessionsDir).acquire(id)).rejects.toThrow(reason);
      for (const mode of ['continue', 'recover', 'retry'] as const) {
        await expect(openSessionHost({ store, sessionId: id, mode }), mode).rejects.toThrow(reason);
      }
      await expect(discardSessionUncertain(store, id)).rejects.toThrow(reason);
      const management = await store.acquireManagement(id);
      await management.assertOwner();
      await management.release();
      expect(await store.readLeaseState(id)).toBe('idle');
      expect(await filesOf(sessionsDir, id)).toEqual(before[id]);
    }
    expect(await allFiles(sessionsDir)).toEqual(before);
  });

  it('lets a session of this release start, be found and be continued beside them, and adopts nothing from them', async () => {
    const sessionsDir = await earlierSessions();
    const before = await allFiles(sessionsDir);
    const store = createCaptainSessionStore({ sessionsDir });
    // The folder of the session with the retained run.
    const { cwd } = await storedManifest(sessionsDir, retained);
    const reported: any[] = [];
    await expect(store.latest()).rejects.toThrow(/no resumable Captain session exists/);
    await expect(store.latest({ preferredCwd: cwd, onLegacyRecord: (value: any) => reported.push(value) })).rejects.toThrow(cannotContinue(cwd));
    expect(reported.map(({ sessionId }) => sessionId).sort()).toEqual([...earlier].sort());
    for (const report of reported) expect(report.schemaVersion).toBe(7);

    const { lease, record } = await startSession(store, current, cwd);
    expect(record).toMatchObject({ schemaVersion: 8, state: 'settled', retainedGenerations: {} });
    await lease.beginTurn({ input: 'work', attemptId: attempt, attemptedExecutionProjection: record.lastAppliedExecutionProjection });
    await lease.settle({ attemptId: attempt, snapshot: record.snapshot });
    await lease.release();
    expect((await store.latest({ preferredCwd: cwd })).sessionId).toBe(current);
    const continued = await store.acquire(current);
    expect((await continued.read()).state).toBe('settled');
    await continued.release();

    // The current session is newer, so the next one takes its place in order.
    const second = await startSession(store, fresh, cwd);
    expect(second.record.retainedGenerations).toEqual({});
    await second.lease.release();
    expect(await allFiles(sessionsDir)).toEqual(before);
  });

  it('refuses a manifest of version 7 whose identity, times, replay binding or assets are invalid', async () => {
    const sessionsDir = await earlierSessions();
    const path = join(sessionsDir, `${settled}.json`);
    const store = createCaptainSessionStore({ sessionsDir });
    const stored = await storedManifest(sessionsDir, settled);
    for (const [change, reason] of [
      [{ kind: 'other' }, /identity/],
      [{ cwd: 'relative' }, /identity/],
      [{ sessionId: uncertain }, /identity/],
      [{ updatedAt: 'yesterday' }, /timestamp/],
      [{ updatedAt: '2020-01-01T00:00:00.000Z' }, /precedes/],
      [{ replay: { ...stored.replay, sha256: 'x' } }, /replay checkpoint/],
      [{ contextSeq: stored.replay.seq + 1 }, /context reference/],
      [{ assets: { version: 2, entries: [] } }, /asset/],
    ] as const) {
      await writeFixtureFile(path, `${JSON.stringify({ ...stored, ...change })}\n`, { mode: 0o600 });
      await expect(store.readManifest(settled), JSON.stringify(change)).rejects.toThrow(reason);
      await expect(store.read(settled), JSON.stringify(change)).rejects.not.toMatchObject({ reason: expect.stringMatching(REASON) });
    }
  });

  it('refuses the execution lease on a manifest of an unknown version, and changes no byte (session-storage-2)', async () => {
    const sessionsDir = await earlierSessions();
    const path = join(sessionsDir, `${torn}.json`);
    const files = createSessionFiles({ sessionsDir, sessionId: torn });
    const { manifest, log } = await files.decodeManifest(await fs.readFile(path));
    await fs.writeFile(path, (await files.prepareManifest({ ...manifest, schemaVersion: 99 }, log)).bytes, { mode: 0o600 });
    const before = await filesOf(sessionsDir, torn);
    const store = createCaptainSessionStore({ sessionsDir });
    expect((await store.readHistory(torn)).pendingTail).toBe(true);
    await expect(store.acquire(torn)).rejects.toThrow(/unsupported session manifest schema 99/);
    expect(await store.readLeaseState(torn)).toBe('idle');
    expect(await filesOf(sessionsDir, torn)).toEqual(before);
  });
});

describe('at the command line', () => {
  // The sessions Playbook 21.0.0 saved alone, in the folder they worked in.
  async function native() {
    const sessionsDir = await earlierSessions();
    for (const entry of await fs.readdir(sessionsDir)) {
      if (![crashed, retained].some((id) => entry.startsWith(id))) await fs.rm(join(sessionsDir, entry), { recursive: true });
    }
    const { cwd } = await storedManifest(sessionsDir, retained);
    expect((await storedManifest(sessionsDir, crashed)).cwd).toBe(cwd);
    return { sessionsDir, cwd, before: await allFiles(sessionsDir), cli: await commandLine(sessionsDir, cwd) };
  }
  const refused = {
    code: 1, calls: 0, stdout: '',
    stderr: expect.stringContaining('This session was saved by an earlier Playbook. Its history can be read; it cannot be continued.'),
  };

  it('refuses every way to go on with one, and changes no byte (playbook-cli-120)', async () => {
    const sessionsDir = await earlierSessions();
    const before = await allFiles(sessionsDir);
    const cli = await commandLine(sessionsDir, (await storedManifest(sessionsDir, retained)).cwd);
    for (const id of [crashed, retained, settled, uncertain]) {
      expect(await cli.run('--session', id, 'Go on'), id).toEqual(refused);
      expect(await cli.run('--session', id, '--retry-uncertain'), id).toEqual(refused);
      expect(await cli.run('--session', id, '--discard-uncertain'), id).toEqual(refused);
      expect(await cli.interactive('--session', id), id).toEqual(refused);
    }
    expect(await allFiles(sessionsDir)).toEqual(before);
  });

  it('refuses a bare continue in their folder rather than take the session of another, then starts one beside them, adopts nothing and continues it (playbook-cli-120)', async () => {
    const { sessionsDir, before, cli, cwd } = await native();
    const elsewhere = `${cwd}-elsewhere`;
    const foreign = await startSession(createCaptainSessionStore({ sessionsDir }), current, elsewhere);
    await foreign.lease.release();
    // A folder with no session of its own still falls back to the newest.
    expect((await createCaptainSessionStore({ sessionsDir }).latest({ preferredCwd: `${cwd}-unused` })).cwd).toBe(elsewhere);
    const none = await cli.run('--continue', 'Go on');
    expect(none).toMatchObject({ code: 1, calls: 0, stdout: '' });
    const passedOver = 'playbook run: passed over saved sessions that cannot be continued: 2; --session <id> says why for one\n';
    expect(none.stderr.startsWith(passedOver), none.stderr).toBe(true);
    expect(none.stderr.slice(passedOver.length)).toBe(`playbook run: ${cannotContinue(cwd)}\n`);
    expect(none.stderr).not.toContain('remove it');
    expect(await allFiles(sessionsDir)).toEqual(before);

    const started = await cli.run('--json', 'Hello');
    expect(started, started.stderr).toMatchObject({ code: 0, calls: 1 });
    const { sessionId, reply } = JSON.parse(started.stdout);
    expect(reply, started.stderr).toBe('Ready.');
    const store = createCaptainSessionStore({ sessionsDir });
    expect(await store.read(sessionId)).toMatchObject({ schemaVersion: 8, retainedGenerations: {} });

    const continued = await cli.run('--json', '--continue', 'Hello again');
    expect(continued, continued.stderr).toMatchObject({ code: 0 });
    expect(JSON.parse(continued.stdout).sessionId).toBe(sessionId);
    expect(await allFiles(sessionsDir)).toEqual(before);
  });

  it('admits a restored session only as the shell exports it (playbook-cli-122)', async () => {
    const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'restored-session-')));
    roots.push(root);
    const sessionsDir = join(root, 'sessions');
    const cli = await commandLine(sessionsDir, root);
    const { sessionId } = JSON.parse((await cli.run('--json', 'Hello')).stdout);
    const store = createCaptainSessionStore({ sessionsDir });
    const { snapshot } = await store.read(sessionId);
    try {
      for (const [change, reason] of [
        [(value: any) => ({ ...value, sequences: { ...value.sequences, turn: value.sequences.turn + 1 } }), 'restored Captain snapshot changed before the Boss turn'],
        [() => undefined, 'Captain shell initialized without an exportable session snapshot'],
      ] as const) {
        hostExport.change = change;
        expect(await cli.run('--session', sessionId, 'Go on')).toEqual({
          code: 1, calls: 0, stdout: '', stderr: expect.stringContaining(reason),
        });
        expect((await store.read(sessionId)).snapshot).toEqual(snapshot);
      }
    } finally {
      hostExport.change = undefined;
    }
    expect(await cli.run('--session', sessionId, 'Go on')).toMatchObject({ code: 0, calls: 1 });
  });
});
