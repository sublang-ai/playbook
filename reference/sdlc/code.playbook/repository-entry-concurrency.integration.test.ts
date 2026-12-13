// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepositoryEntryResult } from './host-capabilities.js';
import { _internal } from './bin/repository-effects.js';

const exec = promisify(execFile);
const facadeUrl = new URL('./host-capabilities.js', import.meta.url).href;
const effectsUrl = new URL('./bin/repository-effects.js', import.meta.url).href;
const entrySource = `
  import os from 'node:os';
  import { syncBuiltinESMExports } from 'node:module';
  if (process.platform === 'linux') os.userInfo = () => { throw new Error('no passwd entry'); };
  os.hostname = () => process.env.PLAYBOOK_ENTRY_GATE ? 'previous-name' : 'current-name';
  syncBuiltinESMExports();
  const kill = process.kill.bind(process);
  let notified = false;
  process.kill = (pid, signal) => {
    const result = kill(pid, signal);
    if (!notified && signal === 0 && pid === Number(process.env.PLAYBOOK_ENTRY_WAIT_PID)) {
      notified = true;
      process.send('waiting');
    }
    return result;
  };
  const { _internal } = await import(${JSON.stringify(effectsUrl)});
  _internal.entryPaths.parent = async () => process.argv[3];
  const { prepareRepositoryEntry } = await import(${JSON.stringify(facadeUrl)});
  const controller = new AbortController();
  const abort = () => controller.abort(new Error('fixture cancellation'));
  process.on('message', () => {
    abort();
    process.send('aborted');
  });
  const result = prepareRepositoryEntry({
    cwd: process.argv[1], mode: process.env.PLAYBOOK_ENTRY_MODE || 'new-work', signal: controller.signal,
  });
  process.send('started');
  if (process.argv[2] === 'cancel') setTimeout(abort, 500).unref();
  console.log(JSON.stringify(await result));
  process.disconnect();
`;

// Keep Git real, with a gate immediately before a mutation or after init has
// completed successfully, and log attempted mutations separately per caller.
const gitWrapper = `#!/bin/sh
PATH="$PLAYBOOK_ENTRY_REAL_PATH"
export PATH
operation=
for arg in "$@"; do
  case "$arg" in
    init|commit-tree|update-ref) operation=$arg; break ;;
  esac
done
control="$PLAYBOOK_ENTRY_CONTROL"
if [ -n "$operation" ]; then
  printf '%s\\n' "$operation" >> "$control/mutations"
fi
case "$PLAYBOOK_ENTRY_GATE:$operation" in
  before-init:init|before-root:commit-tree) ;;
  after-init:) [ -d .git ] && [ ! -f "$control/held" ] || exec git "$@" ;;
  *) exec git "$@" ;;
esac
: > "$control/held"
while [ ! -f "$control/release" ]; do
  [ -d "$control" ] || exit 125
  sleep 0.01
done
exec git "$@"
`;

type Gate = 'before-init' | 'before-root' | 'after-init';

// The Git gate uses a POSIX executable on PATH.
describe.skipIf(process.platform === 'win32')('cross-process repository entry (playbook-cli-112)', () => {
  let scratch: string;
  let worktree: string;
  let gitEnv: NodeJS.ProcessEnv;
  const activeEntries = new Set<Awaited<ReturnType<typeof startEntry>>>();

  beforeEach(async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'playbook-entry-')));
    worktree = join(scratch, 'worktree');
    const temporary = join(scratch, 'tmp');
    const globalConfig = join(scratch, 'gitconfig');
    await Promise.all([
      mkdir(worktree),
      mkdir(temporary),
      mkdir(join(scratch, 'bin')),
      writeFile(globalConfig, '[user]\n\tname = Entry Test\n\temail = entry@example.invalid\n'),
    ]);
    await writeFile(join(scratch, 'bin', 'git'), gitWrapper, { mode: 0o700 });
    gitEnv = {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
      GIT_CONFIG_GLOBAL: globalConfig,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CEILING_DIRECTORIES: scratch,
      TMPDIR: temporary,
      XDG_STATE_HOME: join(scratch, 'state'),
    };
  });

  afterEach(async () => {
    for (const entry of activeEntries) entry.child.kill('SIGKILL');
    await Promise.allSettled([...activeEntries].map((entry) => entry.closed));
    activeEntries.clear();
    await rm(scratch, { recursive: true, force: true });
  });

  async function git(...args: string[]): Promise<string> {
    const { stdout } = await exec('git', args, { cwd: worktree, env: gitEnv });
    return stdout.trim();
  }

  async function startEntry(
    cwd: string, gate?: Gate, cancelWhileWaiting = false,
    options: { mode?: 'existing-work'; waitForPid?: number } = {},
  ) {
    const control = await mkdtemp(join(scratch, 'caller-'));
    await writeFile(join(control, 'mutations'), '');
    const child = spawn(
      process.execPath,
      ['--input-type=module', '--eval', entrySource, cwd, cancelWhileWaiting ? 'cancel' : '', scratch],
      {
        env: {
          ...gitEnv,
          PATH: `${join(scratch, 'bin')}${delimiter}${gitEnv.PATH}`,
          PLAYBOOK_ENTRY_REAL_PATH: gitEnv.PATH,
          PLAYBOOK_ENTRY_CONTROL: control,
          HOME: control,
          XDG_STATE_HOME: join(control, 'state'),
          PLAYBOOK_ENTRY_GATE: gate,
          PLAYBOOK_ENTRY_MODE: options.mode,
          PLAYBOOK_ENTRY_WAIT_PID: options.waitForPid?.toString(),
        },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      },
    );
    let stdout = '';
    let stderr = '';
    const messages = new Set<unknown>();
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('message', (message) => { messages.add(message); });
    const closed = once(child, 'close');
    const entry = {
      child,
      closed,
      async waitForStarted() {
        await vi.waitFor(() => expect(messages.has('started'), stderr).toBe(true), { timeout: 5_000 });
      },
      async waitForOwnerProbe() {
        await vi.waitFor(() => expect(messages.has('waiting'), stdout || stderr).toBe(true), { timeout: 5_000 });
      },
      async abort() {
        child.send('abort');
        await vi.waitFor(() => expect(messages.has('aborted'), stderr).toBe(true), { timeout: 5_000 });
      },
      async waitForGate() {
        await vi.waitFor(() => {
          expect(child.exitCode, stdout || stderr).toBeNull();
          expect(existsSync(join(control, 'held'))).toBe(true);
        }, { timeout: 5_000 });
      },
      async release() {
        await writeFile(join(control, 'release'), '');
      },
      async mutations() {
        return (await readFile(join(control, 'mutations'), 'utf8')).trim().split('\n').filter(Boolean);
      },
      async result(): Promise<RepositoryEntryResult> {
        const [code, signal] = await closed;
        expect(code, stderr || String(signal)).toBe(0);
        return JSON.parse(stdout);
      },
    };
    activeEntries.add(entry);
    void closed.finally(() => activeEntries.delete(entry)).catch(() => {});
    return entry;
  }

  async function assertEmptyRoot(): Promise<string> {
    const head = await git('rev-parse', 'HEAD');
    expect(await git('rev-list', '--all', '--parents')).toBe(head);
    expect(await git('ls-tree', '-r', 'HEAD')).toBe('');
    expect(await git('show', '-s', '--format=%an <%ae>%n%cn <%ce>', 'HEAD'))
      .toBe('Entry Test <entry@example.invalid>\nEntry Test <entry@example.invalid>');
    return head;
  }

  it.each(['plain alias', 'unborn alias', 'plain descendant'] as const)(
    'serializes competing entry (%s)',
    async (scenario) => {
      const unborn = scenario === 'unborn alias';
      const descendant = scenario === 'plain descendant';
      const contenderPath = descendant ? join(worktree, 'nested') : join(scratch, 'alias');
      if (descendant) await mkdir(contenderPath);
      else await symlink(worktree, contenderPath, 'dir');
      if (unborn) {
        await git('init', '--quiet', '--initial-branch', 'original');
        await writeFile(join(worktree, 'staged.txt'), 'staged before entry\n');
        await git('add', '--', 'staged.txt');
      }
      const indexPath = join(worktree, '.git', 'index');
      const index = unborn ? await readFile(indexPath) : undefined;

      const owner = await startEntry(worktree, unborn ? 'before-root' : 'before-init');
      await owner.waitForGate();
      if (!unborn) expect(existsSync(join(worktree, '.git'))).toBe(false);
      if (scenario === 'plain alias') {
        const unrelatedPath = join(scratch, 'unrelated');
        await mkdir(unrelatedPath);
        const unrelated = await startEntry(unrelatedPath);
        await vi.waitFor(() => expect(unrelated.child.exitCode).toBe(0), { timeout: 5_000 });
        expect(await unrelated.result()).toMatchObject({
          status: 'ready',
          identity: { worktree: unrelatedPath },
          effects: { initialized: true, worktree: unrelatedPath },
        });
      }

      const contender = await startEntry(contenderPath);
      await contender.waitForStarted();
      const cancelled = await startEntry(contenderPath, undefined, true);
      expect(await cancelled.result()).toEqual({
        status: 'failed',
        cause: { phase: 'cancelled', reason: expect.stringMatching(/\S/) },
        effects: { initialized: false },
      });
      expect(await cancelled.mutations()).toEqual([]);
      expect(await contender.mutations()).toEqual([]);
      await owner.release();

      const [first, next] = await Promise.all([owner.result(), contender.result()]);
      const head = await assertEmptyRoot();
      const identity = { worktree, gitDir: join(worktree, '.git') };
      expect(first).toEqual({
        status: 'ready',
        identity,
        head,
        effects: { initialized: !unborn, emptyRoot: head, worktree },
      });
      expect(next).toEqual({ status: 'ready', identity, head, effects: { initialized: false } });
      expect(await contender.mutations()).toEqual([]);
      if (descendant) expect(existsSync(join(contenderPath, '.git'))).toBe(false);
      if (unborn) {
        expect(await git('symbolic-ref', 'HEAD')).toBe('refs/heads/original');
        expect(await readFile(indexPath)).toEqual(index);
        expect(await readFile(join(worktree, 'staged.txt'), 'utf8')).toBe('staged before entry\n');
      } else {
        expect(existsSync(indexPath)).toBe(false);
      }
    },
  );

  it.each(['cancellation', 'process loss'] as const)(
    'finishes an interrupted initialization after %s',
    async (interruption) => {
      const owner = await startEntry(worktree, 'after-init');
      await owner.waitForGate();
      expect(await git('rev-parse', '--show-toplevel')).toBe(worktree);
      if (interruption === 'cancellation') {
        await owner.abort();
        await owner.release();
        expect(await owner.result()).toEqual({
          status: 'failed',
          cause: { phase: 'cancelled', reason: expect.stringMatching(/\S/) },
          effects: { initialized: true, worktree },
        });
      } else {
        owner.child.kill('SIGKILL');
        expect(await owner.closed).toEqual([null, 'SIGKILL']);
        await owner.release();
      }
      expect(await owner.mutations()).toEqual(['init']);
      await expect(git('rev-parse', '--verify', 'HEAD')).rejects.toMatchObject({ code: 128 });

      const successor = await startEntry(worktree);
      const result = await successor.result();
      const head = await assertEmptyRoot();
      expect(result).toEqual({
        status: 'ready',
        identity: { worktree, gitDir: join(worktree, '.git') },
        head,
        effects: { initialized: false, emptyRoot: head, worktree },
      });
      expect(await successor.mutations()).not.toContain('init');
    },
  );

  it('lets disjoint entry progress while existing-work waits across a hostname change', async () => {
    const owner = await startEntry(worktree, 'before-init');
    await owner.waitForGate();
    const waiter = await startEntry(worktree, undefined, false, {
      mode: 'existing-work', waitForPid: owner.child.pid,
    });
    await waiter.waitForOwnerProbe();
    expect(waiter.child.exitCode).toBeNull();
    expect(await waiter.mutations()).toEqual([]);

    const unrelatedPath = join(scratch, 'unrelated');
    await mkdir(unrelatedPath);
    const unrelated = await startEntry(unrelatedPath);
    expect(await unrelated.result()).toMatchObject({
      status: 'ready', identity: { worktree: unrelatedPath }, effects: { initialized: true },
    });
    expect(owner.child.exitCode).toBeNull();
    expect(waiter.child.exitCode).toBeNull();
    expect(existsSync(join(worktree, '.git'))).toBe(false);
    await owner.release();

    const [first, next] = await Promise.all([owner.result(), waiter.result()]);
    const head = await assertEmptyRoot();
    expect(first).toMatchObject({ status: 'ready', head, effects: { initialized: true, emptyRoot: head } });
    expect(next).toEqual({
      status: 'ready', identity: { worktree, gitDir: join(worktree, '.git') },
      head, effects: { initialized: false },
    });
    expect(await waiter.mutations()).toEqual([]);
  });

  it.each(['before-init', 'before-root'] as const)('refuses publication after losing scope ownership (%s)', async (gate) => {
    if (gate === 'before-root') await git('init', '--quiet');
    const owner = await startEntry(worktree, gate);
    await owner.waitForGate();
    const branch = _internal.entryScopeBranch(join(scratch, '.playbook-repository-entry-v2'), worktree);
    const scopes = await readdir(branch);
    expect(scopes).toHaveLength(1);
    await rm(join(branch, scopes[0], 'owner.json'));
    await owner.release();
    expect(await owner.result()).toEqual({
      status: 'failed',
      cause: { phase: 'claim', reason: expect.stringMatching(/\S/) },
      effects: { initialized: false },
    });
    if (gate === 'before-init') expect(existsSync(join(worktree, '.git'))).toBe(false);
    else await expect(git('rev-parse', '--verify', 'HEAD')).rejects.toMatchObject({ code: 128 });
    expect(await owner.mutations()).not.toContain('update-ref');
  });
});
