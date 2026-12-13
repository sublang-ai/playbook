// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _internal } from './bin/repository-effects.js';

vi.mock('node:os', async (original) => ({
  ...await original<typeof import('node:os')>(),
  userInfo: () => { throw new Error('no passwd entry'); },
}));
let scratch: string;
const parent = _internal.entryPaths.parent;
beforeEach(async () => { scratch = await realpath(await mkdtemp(join(tmpdir(), 'entry-namespace-'))); });
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});

async function privateDirectory(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  await chmod(path, 0o700);
  return path;
}

describe('repository entry account namespace', () => {
  it.each(['darwin', 'win32'])('%s ignores host settings and selects the v2 root outside worktrees', async (platform) => {
    const run = vi.fn(async () => Buffer.from(`${scratch}\n`));
    const facts = { platform, run, profile: scratch };
    const expected = platform === 'darwin' ? scratch : join(scratch, 'AppData', 'Local');
    await privateDirectory(expected);
    vi.spyOn(_internal.entryPaths, 'parent').mockImplementation((legacy) => parent(legacy, facts));
    const worktree = await privateDirectory(join(scratch, 'worktree'));
    for (const settings of ['first', 'second']) {
      for (const name of ['HOME', 'TMPDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'SPEX_HOME']) {
        vi.stubEnv(name, join(scratch, settings, name));
      }
      expect(await parent(false, facts)).toBe(expected);
      expect(await _internal.entryClaimDirectory(worktree)).toBe(join(expected, '.playbook-repository-entry-v2'));
    }
    if (platform === 'darwin') expect(run).toHaveBeenCalledWith('/usr/bin/getconf', ['DARWIN_USER_CACHE_DIR']);
    await expect(_internal.entryClaimDirectory(scratch)).rejects.toThrow('no external repository entry location');
  });

  it.skipIf(process.platform === 'win32')('uses both Unix parents without a passwd home and refuses an unsafe runtime', async () => {
    const runUser = await privateDirectory(join(scratch, 'run'));
    const runtime = await privateDirectory(join(runUser, String(process.getuid!())));
    const facts = { platform: 'linux', runUser, tmp: scratch };
    expect(await parent(false, facts)).toBe(runtime);
    await chmod(runtime, 0o755);
    await expect(parent(false, facts)).rejects.toThrow('permissions must be 0700');
    await rm(runtime, { recursive: true });
    const fallback = await parent(false, facts);
    expect(fallback).toBe(join(scratch, `playbook-entry-${process.getuid!()}-0`));
    expect((await lstat(fallback)).mode & 0o777).toBe(0o700);
    vi.spyOn(_internal.entryPaths, 'parent').mockImplementation((legacy) => parent(legacy, facts));
    for (const expected of [runtime, fallback]) {
      if (expected === runtime) await privateDirectory(runtime);
      else await rm(runtime, { recursive: true });
      for (const value of ['one', 'two']) {
        for (const name of ['HOME', 'TMPDIR', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR']) vi.stubEnv(name, join(scratch, value));
        expect(await _internal.entryClaimDirectory(join(scratch, 'worktree'))).toBe(join(expected, '.playbook-repository-entry-v2'));
      }
    }
  });

  it.skipIf(process.platform === 'win32')('refuses an unsafe own slot but skips a foreign-owned slot without altering it', async () => {
    const uid = process.getuid!();
    const slot = join(scratch, `playbook-entry-${uid}-0`);
    const facts = { platform: 'linux', runUser: join(scratch, 'missing'), tmp: scratch };
    await privateDirectory(slot);
    await chmod(slot, 0o755);
    await expect(parent(false, facts)).rejects.toThrow('permissions must be 0700');
    expect((await lstat(slot)).mode & 0o777).toBe(0o755);
    await rm(slot, { recursive: true });
    await writeFile(slot, 'foreign occupant');
    const foreignStat = vi.fn(async (path: string) => {
      expect(path).toBe(slot);
      return { ...await lstat(path), uid: uid + 1 };
    });
    expect(await parent(false, { ...facts, lstat: foreignStat })).toBe(join(scratch, `playbook-entry-${uid}-1`));
    expect(foreignStat).toHaveBeenCalledOnce();
    expect(await readFile(slot, 'utf8')).toBe('foreign occupant');
  });
});
