// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _internal } from './bin/repository-effects.js';
import {
  createWorktreeHostCapabilities,
  observeGitRepository,
  prepareRepositoryEntry,
} from './host-capabilities.js';
import type {
  RepositoryEntryEffects,
  RepositoryEntryResult,
} from './host-capabilities.js';

const NULL_OID = '0'.repeat(40);
const ENTRY_MODES = ['new-work', 'existing-work'] as const;
const NO_EFFECTS = { initialized: false };

let scratch: string;

beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'playbook-entry-')));
  vi.spyOn(_internal.entryPaths, 'parent').mockResolvedValue(scratch);
  const config = join(scratch, 'gitconfig');
  const templates = join(scratch, 'templates');
  await mkdir(templates);
  await writeFile(config, [
    '[user]',
    '\tname = Repository Entry Fixture',
    '\temail = entry@example.test',
    '\tuseConfigOnly = true',
    '[init]',
    '\tdefaultBranch = initial-work',
    '',
  ].join('\n'));

  for (const name of Object.keys(process.env)) {
    if (name.startsWith('GIT_')) vi.stubEnv(name, undefined);
  }
  vi.stubEnv('EMAIL', undefined);
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_TEMPLATE_DIR', templates);
  vi.stubEnv('GIT_CEILING_DIRECTORIES', scratch);
  vi.stubEnv('XDG_STATE_HOME', join(scratch, 'state'));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});

async function directory(name: string): Promise<string> {
  const path = join(scratch, name);
  await mkdir(path, { recursive: true });
  return path;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function boundCapabilities(cwd: string) {
  return createWorktreeHostCapabilities({
    cwd,
    playbookId: 'repository-entry-test',
    requiredRoleIds: ['coder'],
  });
}

function expectUnborn(cwd: string) {
  const result = spawnSync(
    'git',
    ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
    { cwd },
  );
  expect(result.status).toBe(1);
  expect(result.stdout).toHaveLength(0);
}

function expectNewRoot(result: RepositoryEntryResult, cwd: string, initialized: boolean): string {
  if (result.status === 'failed') {
    throw new Error(`Repository entry failed in phase ${result.cause.phase}: ${result.cause.reason}`);
  }
  const head = git(cwd, 'rev-parse', 'HEAD').trim();
  expect(result).toEqual({
    status: 'ready',
    identity: { worktree: cwd, gitDir: join(cwd, '.git') },
    head,
    effects: { initialized, worktree: cwd, emptyRoot: head },
  });
  expect(git(cwd, 'rev-list', '--parents', 'HEAD').trim()).toBe(head);
  expect(git(cwd, 'ls-tree', '-r', 'HEAD')).toBe('');
  return head;
}

function entryFailure(
  phase: Extract<RepositoryEntryResult, { status: 'failed' }>['cause']['phase'],
  reason: RegExp,
  effects: RepositoryEntryEffects = NO_EFFECTS,
) {
  return { status: 'failed', cause: { phase, reason: expect.stringMatching(reason) }, effects };
}

describe('repository entry through public host capabilities (playbook-cli-110, playbook-cli-112, playbook-cli-113)', () => {
  it('establishes one empty root in a plain directory and leaves its files and absent index intact', async () => {
    const cwd = await directory('plain');
    const file = join(cwd, 'local.bin');
    const content = Buffer.from([0, 0xff, 0x0d, 0x0a]);
    await writeFile(file, content);
    const capabilities = await boundCapabilities(cwd);
    const { repository, effectLedger } = capabilities;
    const before = effectLedger.snapshot();
    const gitDir = join(cwd, '.git');

    expect((await repository.observe()).head).toBe(NULL_OID);
    expect((await observeGitRepository(cwd)).head).toBe(NULL_OID);
    expect(existsSync(gitDir)).toBe(false);

    const result = await prepareRepositoryEntry({ cwd, mode: 'new-work' });
    const head = expectNewRoot(result, cwd, true);
    expect(git(cwd, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('initial-work');
    expect(await readFile(file)).toEqual(content);
    expect(existsSync(join(gitDir, 'index'))).toBe(false);

    const repeated = await repository.prepareEntry('new-work', new AbortController().signal);
    expect(repeated).toEqual({
      ...result,
      effects: NO_EFFECTS,
    });
    expect(effectLedger.snapshot()).toEqual(before);
    expect(git(cwd, 'rev-parse', 'HEAD').trim()).toBe(head);
    expect(existsSync(join(gitDir, 'index'))).toBe(false);
  });

  it('enters the nearest unborn worktree at its configured branch and preserves staged and local bytes', async () => {
    const worktree = await directory('parent');
    const cwd = await directory('parent/child');
    const { repository, effectLedger } = await boundCapabilities(cwd);
    const ledgerBefore = effectLedger.snapshot();
    expect(repository.identity.worktree).toBe(cwd);
    git(worktree, 'init', '-q', '-b', 'unborn-work');
    git(worktree, 'config', 'author.name', 'Configured Author');
    git(worktree, 'config', 'author.email', 'author@example.test');
    git(worktree, 'config', 'committer.name', 'Configured Committer');
    git(worktree, 'config', 'committer.email', 'committer@example.test');
    const staged = join(worktree, 'staged.txt');
    const modified = join(cwd, 'modified.txt');
    const untracked = join(cwd, 'untracked.bin');
    await writeFile(staged, 'staged\r\n');
    await writeFile(modified, 'staged version\n');
    git(worktree, 'add', 'staged.txt', 'child/modified.txt');
    await writeFile(modified, 'local version\n');
    await writeFile(untracked, Buffer.from([0, 0xf0, 0xff]));
    const files = [staged, modified, untracked];
    const contentsBefore = await Promise.all(files.map((file) => readFile(file)));
    const gitDir = join(worktree, '.git');
    const indexBefore = await readFile(join(gitDir, 'index'));
    const stagedBefore = git(worktree, 'ls-files', '--stage');

    expect(await repository.observe()).toMatchObject({ worktree, gitDir, head: NULL_OID });
    expectUnborn(worktree);
    const result = await repository.prepareEntry('new-work', new AbortController().signal);

    expectNewRoot(result, worktree, false);
    expect(git(worktree, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('unborn-work');
    expect(git(worktree, 'show', '-s', '--format=%an <%ae>%n%cn <%ce>', 'HEAD').trim()).toBe(
      'Configured Author <author@example.test>\nConfigured Committer <committer@example.test>',
    );
    expect(existsSync(join(cwd, '.git'))).toBe(false);
    expect(await Promise.all(files.map((file) => readFile(file)))).toEqual(contentsBefore);
    expect(await readFile(join(gitDir, 'index'))).toEqual(indexBefore);
    expect(git(worktree, 'ls-files', '--stage')).toBe(stagedBefore);
    expect(effectLedger.snapshot()).toEqual(ledgerBefore);
  });

  it('keeps entry coordination outside the enclosing worktree when XDG state is inside it', async () => {
    const worktree = await directory('project-with-state');
    const cwd = await directory('project-with-state/child');
    const stateHome = join(worktree, 'state');
    const identityDir = join(stateHome, 'playbook');
    const identityPath = join(identityDir, 'machine-id');
    const identity = 'machine-id:v1:c4162092-4634-40d7-9940-0c45376fb671\n';
    await mkdir(identityDir, { recursive: true, mode: 0o700 });
    await writeFile(identityPath, identity, { mode: 0o600 });
    vi.stubEnv('XDG_STATE_HOME', stateHome);
    git(worktree, 'init', '-q');

    const result = await prepareRepositoryEntry({ cwd, mode: 'new-work' });

    expectNewRoot(result, worktree, false);
    expect((await readdir(worktree)).sort()).toEqual(['.git', 'child', 'state']);
    expect(await readdir(cwd)).toEqual([]);
    expect(await readdir(stateHome)).toEqual(['playbook']);
    expect(await readdir(identityDir)).toEqual(['machine-id']);
    expect(await readFile(identityPath, 'utf8')).toBe(identity);
  });

  it('returns the same committed HEAD in both modes even when detached, without changing the index', async () => {
    const cwd = await directory('committed');
    git(cwd, 'init', '-q');
    await writeFile(join(cwd, 'content.txt'), 'first revision\n');
    git(cwd, 'add', 'content.txt');
    git(cwd, 'commit', '-qm', 'first revision');
    git(cwd, 'checkout', '--detach', '-q');
    const gitDir = join(cwd, '.git');
    const head = git(cwd, 'rev-parse', 'HEAD').trim();
    const headBefore = await readFile(join(gitDir, 'HEAD'));
    await writeFile(join(cwd, 'content.txt'), 'staged revision\n');
    git(cwd, 'add', 'content.txt');
    await writeFile(join(cwd, 'content.txt'), 'local revision\n');
    const indexBefore = await readFile(join(gitDir, 'index'));
    const { repository } = await boundCapabilities(cwd);
    const ready = {
      status: 'ready',
      identity: { worktree: cwd, gitDir },
      head,
      effects: NO_EFFECTS,
    };

    const existing = await repository.prepareEntry('existing-work', new AbortController().signal);
    expect(existing).toEqual(ready);
    await expect(prepareRepositoryEntry({ cwd, mode: 'new-work' })).resolves.toEqual(ready);
    expect(git(cwd, 'rev-parse', 'HEAD').trim()).toBe(head);
    expect(await readFile(join(gitDir, 'HEAD'))).toEqual(headBefore);
    expect(await readFile(join(gitDir, 'index'))).toEqual(indexBefore);
    expect(await readFile(join(cwd, 'content.txt'), 'utf8')).toBe('local revision\n');
  });

  it('reports an existing-work target failure both without Git metadata and without a commit', async () => {
    const cwd = await directory('no-target');
    const gitDir = join(cwd, '.git');
    const local = join(cwd, 'local.txt');
    await writeFile(local, 'local only\n');
    const { repository } = await boundCapabilities(cwd);

    await expect(prepareRepositoryEntry({ cwd, mode: 'existing-work' })).resolves.toEqual(
      entryFailure('target', /commit/i),
    );
    expect(existsSync(gitDir)).toBe(false);

    git(cwd, 'init', '-q');
    git(cwd, 'add', 'local.txt');
    const indexBefore = await readFile(join(gitDir, 'index'));
    const headBefore = await readFile(join(gitDir, 'HEAD'));
    const missing = await repository.prepareEntry('existing-work', new AbortController().signal);
    expect(missing).toEqual(entryFailure('target', /commit/i));
    expectUnborn(cwd);
    expect(await readFile(join(gitDir, 'HEAD'))).toEqual(headBefore);
    expect(await readFile(join(gitDir, 'index'))).toEqual(indexBefore);
    expect(await readFile(local, 'utf8')).toBe('local only\n');
  });

  it('reports a missing working directory as a resolution failure', async () => {
    const cwd = join(scratch, 'missing');
    await expect(prepareRepositoryEntry({ cwd, mode: 'new-work' })).resolves.toEqual(
      entryFailure('resolve', /\S/),
    );
    expect(existsSync(cwd)).toBe(false);
  });

  it.each(ENTRY_MODES)('fails closed without altering an invalid Git marker in %s mode', async (mode) => {
    const worktree = await directory('outer');
    git(worktree, 'init', '-q');
    const cwd = await directory('outer/child');
    const marker = join(cwd, '.git');
    const local = join(cwd, 'local.txt');
    await writeFile(marker, 'not a gitfile\n');
    await writeFile(local, 'local only\n');

    await expect(prepareRepositoryEntry({ cwd, mode })).resolves.toEqual(
      entryFailure('resolve', /gitfile|metadata/i),
    );
    expect(await readFile(marker, 'utf8')).toBe('not a gitfile\n');
    expect(await readFile(local, 'utf8')).toBe('local only\n');
    expectUnborn(worktree);
  });

  it.each(ENTRY_MODES)('does not treat a corrupt branch ref as unborn in %s mode', async (mode) => {
    const cwd = await directory('corrupt-ref');
    git(cwd, 'init', '-q', '-b', 'damaged');
    const ref = join(cwd, '.git', 'refs', 'heads', 'damaged');
    await writeFile(ref, 'invalid ref\n');
    const local = join(cwd, 'local.txt');
    await writeFile(local, 'local only\n');

    await expect(prepareRepositoryEntry({ cwd, mode })).resolves.toEqual(
      entryFailure('resolve', /ref|metadata/i),
    );
    expect(await readFile(ref, 'utf8')).toBe('invalid ref\n');
    expect(await readFile(local, 'utf8')).toBe('local only\n');
    expect(existsSync(join(cwd, '.git', 'index'))).toBe(false);
  });

  it('keeps a damaged unborn index intact and refuses to install a root', async () => {
    const cwd = await directory('broken-index');
    git(cwd, 'init', '-q');
    const index = join(cwd, '.git', 'index');
    const bytes = Buffer.from('damaged index');
    await writeFile(index, bytes);
    await expect(prepareRepositoryEntry({ cwd, mode: 'new-work' })).resolves.toEqual(
      entryFailure('resolve', /index/i),
    );
    expect(await readFile(index)).toEqual(bytes);
    expectUnborn(cwd);
  });

  it('waits for the existing prospective claim and uses the worktree that its holder initialized', async () => {
    const cwd = await directory('governed');
    const { repository } = await boundCapabilities(cwd);
    const held = await repository.acquire();
    let pending;
    try {
      const cancelled = await prepareRepositoryEntry({
        cwd, mode: 'new-work', signal: AbortSignal.timeout(500),
      });
      expect(cancelled).toEqual(entryFailure('cancelled', /timeout/i));
      expect(existsSync(join(cwd, '.git'))).toBe(false);
      pending = prepareRepositoryEntry({ cwd, mode: 'new-work' });
      git(cwd, 'init', '-q', '-b', 'caller-owned');
      expectUnborn(cwd);
    } finally {
      await held.release();
    }
    expectNewRoot(await pending, cwd, false);
    expect(git(cwd, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('caller-owned');
  });

  it.each(ENTRY_MODES)('has no setup effect for a pre-aborted %s request', async (mode) => {
    const cwd = await directory('cancelled');
    const file = join(cwd, 'local.txt');
    await writeFile(file, 'local only\n');
    const signal = AbortSignal.abort(new Error('cancel before repository entry'));

    await expect(prepareRepositoryEntry({ cwd, mode, signal })).resolves.toEqual(
      entryFailure('cancelled', /cancel before repository entry/),
    );
    expect(await readdir(cwd)).toEqual(['local.txt']);
    expect(await readFile(file, 'utf8')).toBe('local only\n');
  });

  it('rejects an invalid marker that Git skips to discover an enclosing repository', async () => {
    const parent = await directory('outer');
    git(parent, 'init', '-q');
    const child = await directory('outer/project');
    await mkdir(join(child, '.git'));
    expect(await realpath(git(child, 'rev-parse', '--show-toplevel').trim())).toBe(parent);
    await expect(prepareRepositoryEntry({ cwd: child, mode: 'new-work' })).resolves.toEqual(
      entryFailure('resolve', /broken Git metadata/),
    );
    expectUnborn(parent);
  });

  it('honors the same discovery ceiling as observation in an unborn enclosing repository', async () => {
    const outer = await directory('outer');
    git(outer, 'init', '-q');
    const child = await directory('outer/project');
    vi.stubEnv('GIT_CEILING_DIRECTORIES', outer);
    expectNewRoot(await prepareRepositoryEntry({ cwd: child, mode: 'new-work' }), child, true);
    expectUnborn(outer);
  });

  it('reports the underlying Git init error without claiming verified setup', async () => {
    const cwd = await directory('init-failure');
    const file = join(cwd, 'local.txt');
    await writeFile(file, 'local only\n');
    git(cwd, 'config', '--global', 'init.defaultBranch', 'invalid..branch');

    await expect(prepareRepositoryEntry({ cwd, mode: 'new-work' })).resolves.toEqual(
      entryFailure('init', /invalid branch name.*invalid\.\.branch/i),
    );
    expect(existsSync(join(cwd, '.git'))).toBe(false);
    expect(await readFile(file, 'utf8')).toBe('local only\n');
    git(cwd, 'config', '--global', 'init.defaultBranch', 'main');
    expectNewRoot(await prepareRepositoryEntry({ cwd, mode: 'new-work' }), cwd, true);
  });

  it('reports successful initialization on root failure, then finishes the same worktree after identity is fixed', async () => {
    const cwd = await directory('partial');
    const gitDir = join(cwd, '.git');
    const local = join(cwd, 'local.txt');
    await writeFile(local, 'local only\n');
    git(cwd, 'config', '--global', '--unset', 'user.email');

    await expect(prepareRepositoryEntry({ cwd, mode: 'new-work' })).resolves.toEqual(
      entryFailure('root', /identity|email/i, { initialized: true, worktree: cwd }),
    );
    expectUnborn(cwd);
    expect(existsSync(join(gitDir, 'index'))).toBe(false);
    expect(await readFile(local, 'utf8')).toBe('local only\n');
    const headBefore = await readFile(join(gitDir, 'HEAD'));
    git(cwd, 'config', 'user.email', 'retry@example.test');
    const configBefore = await readFile(join(gitDir, 'config'));
    const { repository } = await boundCapabilities(cwd);

    const result = await repository.prepareEntry('new-work', new AbortController().signal);
    expectNewRoot(result, cwd, false);
    expect(await readFile(join(gitDir, 'HEAD'))).toEqual(headBefore);
    expect(await readFile(join(gitDir, 'config'))).toEqual(configBefore);
    expect(existsSync(join(gitDir, 'index'))).toBe(false);
    expect(await readFile(local, 'utf8')).toBe('local only\n');
  });

  it('rejects invalid options on the exported and bound entry APIs before touching the worktree', async () => {
    const cwd = await directory('options');
    const { repository } = await boundCapabilities(cwd);
    const signal = new AbortController().signal;
    for (const invalid of [
      undefined,
      null,
      [],
      { cwd: ' \t ', mode: 'new-work' },
      { cwd, mode: 'inspect' },
      { cwd, mode: 'new-work', signal: { aborted: false } },
      { cwd, mode: 'new-work', signal, unrecognized: true },
    ]) {
      await expect(prepareRepositoryEntry(invalid as never)).rejects.toThrow(TypeError);
    }
    await expect(repository.prepareEntry('inspect' as never, signal)).rejects.toThrow(TypeError);
    await expect(repository.prepareEntry('new-work', null as never)).rejects.toThrow(TypeError);
    expect(await readdir(cwd)).toEqual([]);
  });
});
