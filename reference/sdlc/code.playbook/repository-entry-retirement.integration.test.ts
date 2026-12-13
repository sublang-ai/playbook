// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRepositoryEffectCoordinator, _internal } from './bin/repository-effects.js';

const moduleUrl = new URL('./bin/repository-effects.js', import.meta.url).href;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const childSource = `
  import { rm } from 'node:fs/promises';
  const { createRepositoryEffectCoordinator, _internal } = await import(${JSON.stringify(moduleUrl)});
  _internal.entryPaths.parent = async () => process.argv[1];
  let published;
  const pause = async (event, path) => {
    process.send({ event, path });
    // Keep IPC referenced until the parent kills us at the chosen boundary.
    await new Promise((resolve) => process.once('message', resolve));
  };
  const coordinator = createRepositoryEffectCoordinator({
    _testAfterScopePublished: async (path) => { published = path; },
    _testBeforeScopeDetach: process.argv[3] === 'before'
      ? async (path) => pause('before', path) : undefined,
    _testAfterScopeDetach: process.argv[3] === 'after'
      ? async (path) => pause('after', path) : undefined,
    _testRemoveDetached: process.argv[4] ? async (path) => {
      if (path === process.argv[4]) throw new Error('fixture prevents deletion');
      await rm(path, { recursive: true, force: true });
    } : undefined,
  });
  const scope = await coordinator.acquireEntryScope(process.argv[2]);
  process.send({ event: 'held', path: published });
  await new Promise((resolve) => process.once('message', resolve));
  await scope.release();
  process.disconnect();
`;

describe('entry scope retirement (playbook-cli-117, playbook-cli-118)', () => {
  let scratch: string;
  let root: string;
  let worktree: string;
  const children = new Set<ReturnType<typeof startChild>>();

  beforeEach(async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'playbook-retirement-')));
    root = join(scratch, '.playbook-repository-entry-v2');
    worktree = join(scratch, 'worktree', 'nested');
    await mkdir(worktree, { recursive: true });
    vi.spyOn(_internal.entryPaths, 'parent').mockResolvedValue(scratch);
  });

  afterEach(async () => {
    for (const { child } of children) child.kill('SIGKILL');
    await Promise.allSettled([...children].map(({ closed }) => closed));
    children.clear();
    vi.restoreAllMocks();
    await rm(scratch, { recursive: true, force: true });
  });

  function startChild(gate = '', retained = '') {
    const child = spawn(process.execPath, [
      '--input-type=module', '--eval', childSource, scratch, worktree, gate, retained,
    ], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], timeout: 10_000 });
    const closed = once(child, 'close');
    function message(event: string) {
      return Promise.race([
        once(child, 'message').then(([value]) => {
          expect(value).toMatchObject({ event, path: expect.any(String) });
          return value.path as string;
        }),
        closed.then((result) => { throw new Error(`child exited before ${event}: ${result}`); }),
      ]);
    }
    const holder = { child, closed, message, ready: message('held') };
    children.add(holder);
    return holder;
  }

  async function names(path: string) {
    try { return (await readdir(path)).sort(); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async function published(path: string, physicalWorktree = worktree, pid = process.pid) {
    expect(dirname(path)).toBe(_internal.entryScopeBranch(root, physicalWorktree));
    expect(basename(path)).toMatch(uuid);
    expect(await names(path)).toEqual(['owner.json']);
    const source = await readFile(join(path, 'owner.json'), 'utf8');
    expect(JSON.parse(source)).toMatchObject({ worktree: physicalWorktree, ownerToken: basename(path), pid });
    return source;
  }

  async function clean(detached: string[] = []) {
    const states = await readdir(join(root, 'admission'), { withFileTypes: true });
    expect(states).toHaveLength(1);
    expect(states[0].isDirectory()).toBe(true);
    expect(states[0].name).toMatch(/^free-\d+$/);
    expect(await names(join(root, 'admission', states[0].name))).toEqual([]);
    expect(await names(join(root, 'scopes'))).toEqual([]);
    expect(await names(join(root, 'detached'))).toEqual(detached);
    expect((await names(root)).filter((name) => !['admission', 'scopes', 'detached'].includes(name))).toEqual([]);
  }

  function acquire(coordinator = createRepositoryEffectCoordinator(), path = worktree) {
    return coordinator.acquireEntryScope(path, AbortSignal.timeout(5_000));
  }

  async function kill(holder: ReturnType<typeof startChild>) {
    holder.child.kill('SIGKILL');
    expect(await holder.closed).toEqual([null, 'SIGKILL']);
    expect(() => process.kill(holder.child.pid!, 0)).toThrow(/ESRCH/);
  }

  it('retires repeated releases without guards or spent branches and preserves a successor', async () => {
    const tokens = new Set<string>();
    const coordinator = createRepositoryEffectCoordinator({
      async _testAfterScopePublished(path: string) {
        await published(path);
        expect(tokens.has(basename(path))).toBe(false);
        tokens.add(basename(path));
      },
    });
    for (let iteration = 0; iteration < 3; iteration++) {
      const scope = await acquire(coordinator);
      await scope.assertOwner();
      await scope.release();
      await expect(scope.assertOwner()).rejects.toThrow();
      await clean();
      const successor = await acquire(coordinator);
      await expect(scope.release()).rejects.toThrow();
      await successor.assertOwner();
      await successor.release();
      await clean();
    }
    expect(tokens.size).toBe(6);
  });

  it('retracts a published scope if admission disappears before release', async () => {
    const admission = join(root, 'admission');
    await expect(acquire(createRepositoryEffectCoordinator({
      async _testAfterScopePublished(path: string) {
        await published(path);
        await rm(admission, { recursive: true });
      },
    }))).rejects.toThrow(admission);
    await clean();
    await (await acquire()).release();
    await clean();
  });

  it('withdraws only its unused token if damaged admission prevents rollback', async () => {
    const other = join(scratch, 'other');
    await mkdir(other);
    const active = await acquire(undefined, other);
    const admission = join(root, 'admission');
    let token: string;
    await expect(acquire(createRepositoryEffectCoordinator({
      async _testAfterScopePublished(path: string) {
        token = basename(path);
        const [held] = await readdir(admission);
        await rename(join(admission, held), join(admission, 'damaged'));
      },
    }))).rejects.toThrow(join(admission, 'damaged'));
    expect(await names(admission)).toEqual(['damaged']);
    expect(await names(_internal.entryScopeBranch(root, worktree))).toEqual([]);
    expect(await names(join(root, 'detached'))).toEqual([token!]);
    await active.assertOwner();
    await rm(join(admission, 'damaged'), { recursive: true });
    await active.release();
    await clean();
  });

  it.runIf(process.platform === 'win32')('verifies private ownership beyond the legacy Windows path limit', async () => {
    const deep = join(worktree, 'a-long-worktree-component', 'another-long-component', 'and-one-more-component');
    await mkdir(deep, { recursive: true });
    expect(join(_internal.entryScopeBranch(root, deep), 'owner.json').length).toBeGreaterThan(260);
    const scope = await acquire(undefined, deep);
    await scope.assertOwner();
    await scope.release();
    await clean();
  });

  it('retires a scope when acquisition fails after publication', async () => {
    let observed = false;
    await expect(acquire(createRepositoryEffectCoordinator({
      async _testAfterScopePublished(path: string) {
        await published(path);
        observed = true;
        throw new Error('failure after scope publication');
      },
    }))).rejects.toThrow('failure after scope publication');
    expect(observed).toBe(true);
    await clean();
    await (await acquire()).release();
    await clean();
  });

  it('reclaims a proved-dead scope without retaining retirement state', async () => {
    const owner = startChild();
    const path = await owner.ready;
    await published(path, worktree, owner.child.pid);
    await kill(owner);
    await (await acquire()).release();
    await clean();
  });

  it.each([
    ['before', 'same'], ['after', 'same'], ['after', 'ancestor'], ['after', 'disjoint'],
  ] as const)('survives interruption %s detachment with a %s successor', async (point, target) => {
    const owner = startChild(point);
    const path = await owner.ready;
    const source = await published(path, worktree, owner.child.pid);
    const paused = owner.message(point);
    owner.child.send('release');
    const retiringPath = await paused;
    if (point === 'before') {
      expect(retiringPath).toBe(path);
      expect(await readFile(join(path, 'owner.json'), 'utf8')).toBe(source);
      expect(await names(path)).toEqual(['owner.json']);
      expect(await names(join(root, 'detached'))).toEqual([]);
    } else {
      expect(retiringPath).toBe(join(root, 'detached', basename(path)));
      expect(await names(dirname(path))).not.toContain(basename(path));
      expect(await readFile(join(retiringPath, 'owner.json'), 'utf8')).toBe(source);
      expect(await names(retiringPath)).toEqual(['owner.json']);
    }
    await kill(owner);
    const successorPath = target === 'ancestor' ? dirname(worktree)
      : target === 'disjoint' ? join(scratch, 'disjoint') : worktree;
    await mkdir(successorPath, { recursive: true });
    const successor = await acquire(undefined, successorPath);
    await successor.assertOwner();
    await successor.release();
    await clean();
  });

  it('retries one inert failed deletion without blocking entry, release or dead-owner reclamation', async () => {
    let remnant: string | undefined;
    let blocked = true;
    let retries = 0;
    const coordinator = createRepositoryEffectCoordinator({
      async _testAfterScopeDetach(path: string) { remnant ??= path; },
      async _testRemoveDetached(path: string) {
        if (blocked && path === remnant) {
          retries++;
          throw Object.assign(new Error('fixture prevents deletion'), { code: 'EACCES' });
        }
        await rm(path, { recursive: true, force: true });
      },
    });
    const first = await acquire(coordinator);
    await first.release();
    expect(remnant).toBeDefined();
    expect(dirname(remnant!)).toBe(join(root, 'detached'));
    const source = await readFile(join(remnant!, 'owner.json'), 'utf8');
    await clean([basename(remnant!)]);
    await (await acquire(coordinator)).release();
    await clean([basename(remnant!)]);
    const owner = startChild('', remnant);
    await published(await owner.ready, worktree, owner.child.pid);
    await kill(owner);
    await (await acquire(coordinator)).release();
    await clean([basename(remnant!)]);
    expect(await readFile(join(remnant!, 'owner.json'), 'utf8')).toBe(source);
    expect(retries).toBeGreaterThan(1);
    blocked = false;
    const successor = await acquire(coordinator);
    expect(await names(join(root, 'detached'))).toEqual([]);
    await successor.release();
    await clean();
  });
});
