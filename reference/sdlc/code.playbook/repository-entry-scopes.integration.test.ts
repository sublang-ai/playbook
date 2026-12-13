// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _internal, createRepositoryEffectCoordinator } from './bin/repository-effects.js';
import { prepareRepositoryEntry } from './host-capabilities.js';

let scratch: string;
let root: string;
const modes = ['new-work', 'existing-work'] as const;
const damages = ['empty', 'malformed', 'wrong token', 'wrong path',
  ...(process.platform === 'win32' ? [] : ['unreadable', 'nonprivate'])];
const branch = (path: string) => _internal.entryScopeBranch(root, path);
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'entry-scopes-')));
  root = join(scratch, '.playbook-repository-entry-v2');
  vi.spyOn(_internal.entryPaths, 'parent').mockResolvedValue(scratch);
  for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) vi.stubEnv(name, undefined);
  const config = join(scratch, 'gitconfig');
  await writeFile(config, '[user]\nname = Entry Fixture\nemail = entry@example.test\nuseConfigOnly = true\n');
  await mkdir(join(scratch, 'templates'));
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_TEMPLATE_DIR', join(scratch, 'templates'));
  vi.stubEnv('GIT_CEILING_DIRECTORIES', scratch);
  vi.stubEnv('XDG_STATE_HOME', join(scratch, 'state'));
  vi.stubEnv('EMAIL', undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});

async function directory(name: string) {
  const path = join(scratch, name);
  await mkdir(path, { recursive: true, mode: 0o700 });
  return path;
}
async function scope(worktree: string, options = {}) {
  const handle = await createRepositoryEffectCoordinator(options).acquireEntryScope(worktree);
  const [token] = await readdir(branch(worktree));
  const path = join(branch(worktree), token);
  return { handle, path, file: join(path, 'owner.json') };
}
async function emptyScope(worktree: string) {
  const path = join(branch(worktree), randomUUID());
  await mkdir(path, { recursive: true, mode: 0o700 });
  return path;
}
function failed(path: string) {
  return { status: 'failed', cause: { phase: 'claim', reason: expect.stringContaining(path) },
    effects: { initialized: false } };
}

describe('entry scope selection (playbook-cli-112, playbook-cli-116, playbook-cli-118)', () => {
  it('refuses conflicting admission at claim without replacing it or preparing Git', async () => {
    const cwd = await directory('target');
    await (await _internal.acquireEntryAdmission(root)).release();
    const admission = join(root, 'admission');
    await mkdir(join(admission, 'free-2'), { mode: 0o700 });
    expect(await prepareRepositoryEntry({ cwd, mode: 'new-work' })).toEqual(failed(admission));
    expect((await readdir(admission)).sort()).toEqual(['free-1', 'free-2']);
    expect(await readdir(cwd)).toEqual([]);
  });

  it('leaves stray names alone at the scope root and along the selected path', async () => {
    const cwd = await directory('target');
    await mkdir(branch(cwd), { recursive: true, mode: 0o700 });
    const files = [join(root, 'scopes', '.DS_Store'), join(branch(cwd), 'p-not-a-branch')];
    for (const file of files) await writeFile(file, 'unrelated');
    expect(await prepareRepositoryEntry({ cwd, mode: 'new-work' })).toMatchObject({ status: 'ready' });
    for (const file of files) expect(await readFile(file, 'utf8')).toBe('unrelated');
  });

  it('leaves the earlier layout with a valid owner and two empty directories untouched', async () => {
    const cwd = await directory('target');
    const legacy = await directory('.playbook-repository-entry/scopes');
    const token = randomUUID();
    const valid = await directory('.playbook-repository-entry/scopes/' + token);
    const bytes = JSON.stringify({ schema: 1, ownerToken: token, pid: process.pid, hostname: 'machine-local', worktree: cwd });
    await writeFile(join(valid, 'owner.json'), bytes, { mode: 0o600 });
    for (let i = 0; i < 2; i++) await mkdir(join(legacy, randomUUID()), { mode: 0o700 });
    const before = (await readdir(legacy)).sort();
    if (process.platform !== 'win32') await chmod(legacy, 0o000);
    try { expect(await prepareRepositoryEntry({ cwd, mode: 'new-work' })).toMatchObject({ status: 'ready' }); }
    finally { if (process.platform !== 'win32') await chmod(legacy, 0o700); }
    expect((await readdir(legacy)).sort()).toEqual(before);
    expect(await readFile(join(valid, 'owner.json'), 'utf8')).toBe(bytes);
    for (const name of before.filter((name) => name !== token)) expect(await readdir(join(legacy, name))).toEqual([]);
  });

  it.each(['malformed', ...(process.platform === 'win32' ? [] : ['unreadable'])])('ignores disjoint %s scopes beside a live owner and two empty scopes', async (damage) => {
    const live = await scope(await directory('live'));
    const owner = await readFile(live.file);
    const empties = await Promise.all(['empty-a', 'empty-b'].map(async (name) => emptyScope(await directory(name))));
    const broken = await emptyScope(await directory('broken'));
    await writeFile(join(broken, 'owner.json'), 'malformed JSON', { mode: 0o600 });
    if (damage === 'unreadable') await chmod(broken, 0o000);
    try {
      expect(await prepareRepositoryEntry({ cwd: await directory('target'), mode: 'new-work' })).toMatchObject({ status: 'ready' });
      expect(await readFile(live.file)).toEqual(owner);
      for (const path of empties) expect(await readdir(path)).toEqual([]);
      if (damage === 'unreadable') expect((await lstat(broken)).mode & 0o777).toBe(0);
    } finally { if (damage === 'unreadable') await chmod(broken, 0o700); }
    expect(await readFile(join(broken, 'owner.json'), 'utf8')).toBe('malformed JSON');
    await live.handle.release();
  });

  it.each(modes.flatMap((mode) => ['same', 'ancestor', 'descendant'].flatMap((relation) =>
    damages.map((damage) => ({ mode, relation, damage })))))(
    'refuses $relation $damage ownership in $mode without changing Git or the scope', async ({ mode, relation, damage }) => {
      const cwd = await directory('project/child');
      git(cwd, 'init', '-q', '-b', 'unborn');
      await writeFile(join(cwd, 'local'), 'staged');
      git(cwd, 'add', 'local');
      await writeFile(join(cwd, 'local'), 'local bytes');
      const files = ['.git/HEAD', '.git/index', '.git/config', 'local'].map((name) => join(cwd, name));
      const before = await Promise.all(files.map((file) => readFile(file)));
      const worktree = relation === 'same' ? cwd : await directory(relation === 'ancestor' ? 'project' : 'project/child/nested');
      const held = await scope(worktree);
      const original = await readFile(held.file);
      const owner = JSON.parse(original.toString('utf8'));
      if (damage === 'empty') await rm(held.file);
      else if (damage === 'malformed') await writeFile(held.file, '{');
      else if (damage === 'wrong token' || damage === 'wrong path') {
        await writeFile(held.file, JSON.stringify({ ...owner, ...(damage === 'wrong token' ? { ownerToken: randomUUID() } : { worktree: scratch }) }));
      } else await chmod(held.file, damage === 'unreadable' ? 0o000 : 0o644);
      const bytes = damage === 'empty' ? undefined : damage === 'unreadable' ? original : await readFile(held.file);
      expect(await prepareRepositoryEntry({ cwd, mode })).toEqual(failed(held.path));
      expect(await Promise.all(files.map((file) => readFile(file)))).toEqual(before);
      expect(existsSync(held.path)).toBe(true);
      if (damage === 'empty') expect(await readdir(held.path)).toEqual([]);
      else {
        if (damage === 'unreadable') expect((await lstat(held.file)).mode & 0o777).toBe(0);
        if (damage === 'nonprivate') expect((await lstat(held.file)).mode & 0o777).toBe(0o644);
        await chmod(held.file, 0o600);
        expect(await readFile(held.file)).toEqual(bytes);
      }
    });

  it('allows an empty path branch but refuses a token directory whose owner was deleted', async () => {
    const empty = await directory('empty-branch');
    await mkdir(branch(empty), { recursive: true, mode: 0o700 });
    expect(await prepareRepositoryEntry({ cwd: empty, mode: 'new-work' })).toMatchObject({ status: 'ready' });
    const cwd = await directory('target');
    const held = await scope(cwd);
    await rm(held.file);
    expect(await prepareRepositoryEntry({ cwd, mode: 'new-work' })).toEqual(failed(held.path));
    expect(await readdir(held.path)).toEqual([]);
    expect(existsSync(join(cwd, '.git'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('refuses unreadable overlapping branches and ignores unreadable disjoint branches', async () => {
    const cwd = await directory('target');
    for (const worktree of [cwd, await directory('disjoint')]) {
      await mkdir(branch(worktree), { recursive: true, mode: 0o700 });
      await chmod(branch(worktree), 0o000);
      try {
        const result = await prepareRepositoryEntry({ cwd, mode: 'existing-work' });
        if (worktree === cwd) expect(result).toEqual(failed(branch(worktree)));
        else expect(result).toMatchObject({ status: 'failed', cause: { phase: 'target' } });
        expect((await lstat(branch(worktree))).mode & 0o777).toBe(0);
      } finally { await chmod(branch(worktree), 0o700); }
    }
  });

  it('refuses uncertain scope PID liveness with the offending path intact', async () => {
    const cwd = await directory('target');
    const pid = 2_147_483_000;
    const held = await scope(cwd, { pid });
    const bytes = await readFile(held.file);
    const kill = process.kill.bind(process);
    const probe = vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
      if (target === pid) throw Object.assign(new Error('permission unknown'), { code: 'EPERM' });
      return kill(target, signal);
    });
    expect(await prepareRepositoryEntry({ cwd, mode: 'new-work' })).toEqual(failed(held.path));
    expect(await readFile(held.file)).toEqual(bytes);
    expect(existsSync(join(cwd, '.git'))).toBe(false);
    probe.mockRestore();
    await held.handle.release();
  });
});
