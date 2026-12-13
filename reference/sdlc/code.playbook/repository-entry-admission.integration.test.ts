// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { _internal } from './bin/repository-effects.js';

const acquire = _internal.acquireEntryAdmission;
const moduleUrl = new URL('./bin/repository-effects.js', import.meta.url).href;
const childSource = `
  const { _internal } = await import(${JSON.stringify(moduleUrl)});
  const claim = await _internal.acquireEntryAdmission(process.argv[1]);
  process.once('message', async () => {
    await claim.release();
    process.disconnect();
  });
  process.send('held');
`;

describe('entry admission (playbook-cli-117, playbook-cli-118)', () => {
  let scratch: string;
  let root: string;
  let directory: string;
  const children = new Set<ReturnType<typeof startChild>>();

  beforeEach(async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'playbook-admission-')));
    root = join(scratch, '.playbook-repository-entry-v2');
    directory = join(root, 'admission');
  });

  afterEach(async () => {
    for (const { child } of children) child.kill('SIGKILL');
    await Promise.all([...children].map(({ closed }) => closed));
    children.clear();
    await rm(scratch, { recursive: true, force: true });
  });

  function startChild() {
    const child = spawn(process.execPath, ['--input-type=module', '--eval', childSource, root], {
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'], timeout: 10_000,
    });
    const closed = once(child, 'close');
    const ready = Promise.race([once(child, 'message'), closed]).then(([event]) => event);
    const holder = { child, closed, ready };
    children.add(holder);
    return holder;
  }

  async function state(pattern: RegExp) {
    const entries = await readdir(directory, { withFileTypes: true });
    expect(entries).toHaveLength(1);
    expect(entries[0].isDirectory()).toBe(true);
    expect(entries[0].name).toMatch(pattern);
    return entries[0].name;
  }

  it.each(['first use', 'removed', 'empty'])('cannot initialize twice after %s', async (scenario) => {
    if (scenario !== 'first use') {
      await (await acquire(root)).release();
      await rm(scenario === 'removed' ? directory : join(directory, 'free-1'), { recursive: true });
    }
    let winner: ReturnType<typeof startChild>;
    let held: string;
    const second = await acquire(root, {
      // Suspend this initializer until another process has published and acquired.
      async _testBeforeInitialize() {
        winner = startChild();
        expect(await winner.ready).toBe('held');
        held = await state(new RegExp(`^held-0-${winner.child.pid}-`));
      },
      async probeProcess(pid: number) {
        expect(pid).toBe(winner.child.pid);
        expect(await state(/^held-/)).toBe(held);
        winner.child.send('release');
        expect(await winner.closed).toEqual([0, null]);
        return 'live';
      },
    });
    await state(new RegExp(`^held-1-${process.pid}-`));
    await second.release();
    await state(/^free-2$/);
    expect(await readdir(root)).toEqual(['admission']);
  });

  it('preserves idle and live admission when a cleaner deletes files', async () => {
    await (await acquire(root)).release();
    async function sweep(name: string) {
      const file = join(directory, name, 'cleanup-fixture');
      await writeFile(file, 'swept');
      await rm(file);
      expect(await readdir(join(directory, name))).toEqual([]);
    }
    await sweep(await state(/^free-1$/));
    const owner = startChild();
    expect(await owner.ready).toBe('held');
    const held = await state(new RegExp(`^held-1-${owner.child.pid}-`));
    await sweep(held);
    const stop = new AbortController();
    await expect(acquire(root, {
      signal: stop.signal,
      probeProcess(pid: number) {
        expect(pid).toBe(owner.child.pid);
        process.kill(pid, 0);
        stop.abort(new Error('still held'));
        return 'live';
      },
    })).rejects.toThrow('still held');
    expect(await state(/^held-/)).toBe(held);
    owner.child.send('release');
    expect(await owner.closed).toEqual([0, null]);
    await state(/^free-2$/);
  });

  it.each([false, true])('a delayed reclaimer leaves the successor in place (reset=%s)', async (reset) => {
    const owner = startChild();
    expect(await owner.ready).toBe('held');
    owner.child.kill('SIGKILL');
    await owner.closed;
    const stop = new AbortController();
    let successor: { release(): Promise<void> };
    let held: string;
    await expect(acquire(root, {
      signal: stop.signal,
      async _testBeforeReclaim() {
        // A second reclaimer probes the dead child itself and takes the slot.
        successor = await acquire(root);
        if (reset) {
          await successor.release();
          await rm(join(directory, 'free-2'), { recursive: true });
          successor = await acquire(root);
        }
        held = await state(new RegExp(`^held-${reset ? 0 : 1}-${process.pid}-`));
      },
      probeProcess(pid: number) {
        if (pid === owner.child.pid) {
          expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
          return 'dead';
        }
        expect(pid).toBe(process.pid);
        stop.abort(new Error('successor still holds admission'));
        return 'live';
      },
    })).rejects.toThrow('successor still holds admission');
    expect(await state(/^held-/)).toBe(held!);
    await successor!.release();
    await state(new RegExp(`^free-${reset ? 1 : 2}$`));
  });

  it.each(['conflicting', 'malformed', 'invalid PID', 'invalid token'])('refuses %s state in place', async (scenario) => {
    await (await acquire(root)).release();
    const free = join(directory, 'free-1');
    if (scenario === 'conflicting') await mkdir(join(directory, 'free-2'), { mode: 0o700 });
    else {
      const name = scenario === 'invalid PID' ? 'held-1-0-20000000-0000-4000-8000-000000000001'
        : scenario === 'invalid token' ? 'held-1-123-invalid' : 'other';
      await rename(free, join(directory, name));
    }
    const before = await readdir(directory);
    await expect(acquire(root)).rejects.toThrow(directory);
    expect(await readdir(directory)).toEqual(before);
  });

  it.skipIf(process.platform === 'win32')('refuses unsafe or unreadable admission without replacing it', async () => {
    await (await acquire(root)).release();
    for (const [path, mode] of [[directory, 0o755], [join(directory, 'free-1'), 0]] as const) {
      await chmod(path, mode);
      try { await expect(acquire(root)).rejects.toThrow(path); }
      finally { await chmod(path, 0o700); }
    }
    await state(/^free-1$/);
  });

  it('retires a failed publication and leaves the next generation usable', async () => {
    await expect(acquire(root, {
      async _testAfterClaimPublished() {
        await state(/^held-0-/);
        throw new Error('failed after publication');
      },
    })).rejects.toThrow('failed after publication');
    await state(/^free-1$/);
    await (await acquire(root)).release();
    await state(/^free-2$/);
    expect(await readdir(root)).toEqual(['admission']);
  });

  it('refuses an unknown PID and cannot release a replacement with the same PID and generation', async () => {
    const old = await acquire(root);
    const name = await state(/^held-0-/);
    await expect(acquire(root, { probeProcess: () => 'unknown' })).rejects.toThrow(join(directory, name));
    await expect(acquire(root, { probeProcess: () => { throw new Error('probe failed'); } }))
      .rejects.toThrow(join(directory, name));
    expect(await state(/^held-/)).toBe(name);
    await old.release();
    await rm(join(directory, 'free-1'), { recursive: true });
    const replacement = await acquire(root);
    const fresh = await state(new RegExp(`^held-0-${process.pid}-`));
    expect(fresh).not.toBe(name);
    await expect(old.release()).rejects.toThrow(join(directory, name));
    expect(await state(/^held-/)).toBe(fresh);
    await replacement.release();
  });
});
