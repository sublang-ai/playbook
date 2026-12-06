// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertPlaybookEffectLedger,
  emptyPlaybookEffectLedger,
} from '../../../src/xstate-runtime.js';

import {
  RepositoryObservationAmbiguousError,
  _internal,
  captureRepositoryReceipt,
  classifyRepositoryReceipt,
  createRepositoryEffectCapabilities,
  createRepositoryEffectCoordinator,
  observeGitRepository,
  recoverIncompleteRepositoryEffects,
  refreshRepositoryEffectCapabilities,
  resolveCanonicalGitWorktree,
} from './bin/repository-effects.js';
import { createCaptainSessionHost } from './bin/run.js';

const tempDirs: string[] = [];
const childProcesses = new Set<ChildProcess>();

afterEach(async () => {
  for (const child of childProcesses) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  childProcesses.clear();
  await Promise.all(
    tempDirs.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

function exec(
  command: string,
  args: string[],
  options: { cwd: string; input?: string | Buffer } = { cwd: process.cwd() },
): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = execFile(
      command,
      args,
      { cwd: options.cwd, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (error !== null) {
          rejectPromise(
            new Error(
              `${command} ${args.join(' ')} failed: ${stderr || error.message}`,
              { cause: error },
            ),
          );
          return;
        }
        resolvePromise(stdout.trim());
      },
    );
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

function git(repo: string, ...args: string[]): Promise<string> {
  return exec('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo });
}

async function initRepository(prefix = 'playbook-effects-'): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(repo);
  await git(repo, 'init', '--quiet');
  await git(repo, 'config', 'user.name', 'Repository Effect Test');
  await git(repo, 'config', 'user.email', 'effects@example.invalid');
  await git(repo, 'config', 'core.filemode', 'true');
  await writeFile(join(repo, '.gitignore'), 'ignored.log\n', 'utf8');
  await writeFile(join(repo, 'base.txt'), 'base\n', 'utf8');
  await git(repo, 'add', '--all');
  await git(repo, 'commit', '--quiet', '-m', 'base');
  return repo;
}

async function commitFile(
  repo: string,
  path: string,
  content: string,
  message: string,
): Promise<string> {
  await writeFile(join(repo, path), content, 'utf8');
  await git(repo, 'add', '--', path);
  await git(repo, 'commit', '--quiet', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

function deferred<T = void>() {
  let resolvePromise!: (value: T | PromiseLike<T>) => void;
  let rejectPromise!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

function fakeEffectLedgerService(
  initial = emptyPlaybookEffectLedger(),
) {
  let ledger = assertPlaybookEffectLedger(initial);
  const writeAhead = vi.fn(async (_authority: unknown, commands: any[]) => {
    let boundaries = [...ledger.boundaries] as any[];
    let logicalOperations = [...ledger.logicalOperations] as any[];
    for (const command of commands) {
      if (command.kind === 'start-boundaries') {
        const attemptSequence = boundaries.length + 1;
        const attemptId = `00000000-0000-4000-8000-${String(attemptSequence).padStart(12, '0')}`;
        for (const seed of command.boundaries) {
          const sequence = boundaries.length + 1;
          boundaries.push({
            sequence,
            ...seed,
            attemptId,
            attemptNumber: 1,
          });
        }
        continue;
      }
      if (command.kind === 'replace-boundaries') {
        for (const replacement of command.replacements) {
          const index = boundaries.findIndex(
            (boundary) => boundary.boundaryId === replacement.expected.boundaryId,
          );
          expect(index).toBeGreaterThanOrEqual(0);
          expect(boundaries[index]).toEqual(replacement.expected);
          boundaries[index] = replacement.next;
        }
        continue;
      }
      if (command.kind === 'append-logical-operations') {
        for (const operation of command.operations) {
          logicalOperations.push({
            sequence: logicalOperations.length + 1,
            ...operation,
          });
        }
        continue;
      }
      if (command.kind === 'replace-logical-operations') {
        for (const replacement of command.replacements) {
          const index = logicalOperations.findIndex(
            (operation) =>
              operation.operationId === replacement.expected.operationId,
          );
          expect(index).toBeGreaterThanOrEqual(0);
          expect(logicalOperations[index]).toEqual(replacement.expected);
          logicalOperations[index] = replacement.next;
        }
        continue;
      }
      throw new Error(`unsupported fake ledger command ${command.kind}`);
    }
    ledger = assertPlaybookEffectLedger({
      ...ledger,
      revision: ledger.revision + 1,
      boundaries,
      logicalOperations,
    });
    return ledger;
  });
  return {
    service: {
      snapshot: () => ledger,
      writeAhead,
    },
    writeAhead,
  };
}

function fileBackedEffectLedgerService(
  ledgerPath: string,
  beforeWrite: () => void = () => undefined,
) {
  let ledger = assertPlaybookEffectLedger(
    JSON.parse(readFileSync(ledgerPath, 'utf8')),
  );
  return {
    snapshot: () => ledger,
    writeAhead: async (_authority: unknown, commands: any[]) => {
      beforeWrite();
      let boundaries = [...ledger.boundaries] as any[];
      for (const command of commands) {
        if (command.kind === 'start-boundaries') {
          for (const seed of command.boundaries) {
            const sequence = boundaries.length + 1;
            boundaries.push({
              sequence,
              ...seed,
              attemptId: `60000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
              attemptNumber: 1,
            });
          }
          continue;
        }
        if (command.kind === 'replace-boundaries') {
          for (const replacement of command.replacements) {
            const index = boundaries.findIndex(
              (boundary) =>
                boundary.boundaryId === replacement.expected.boundaryId,
            );
            if (
              index < 0 ||
              JSON.stringify(boundaries[index]) !==
                JSON.stringify(replacement.expected)
            ) {
              throw new Error('file-backed ledger replacement is stale');
            }
            boundaries[index] = replacement.next;
          }
          continue;
        }
        throw new Error(`unsupported file-backed ledger command ${command.kind}`);
      }
      ledger = assertPlaybookEffectLedger({
        ...ledger,
        revision: ledger.revision + 1,
        boundaries,
      });
      const stagePath = `${ledgerPath}.${process.pid}.stage`;
      writeFileSync(stagePath, `${JSON.stringify(ledger)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
      renameSync(stagePath, ledgerPath);
      return ledger;
    },
  };
}

async function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolvePromise, rejectPromise) => {
    child.once('exit', () => resolvePromise());
    child.once('error', rejectPromise);
  });
}

async function waitForLine(child: ChildProcess): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    let buffer = '';
    const onData = (chunk: Buffer | string) => {
      buffer += chunk.toString();
      const newline = buffer.indexOf('\n');
      if (newline < 0) return;
      cleanup();
      resolvePromise(buffer.slice(0, newline));
    };
    const onExit = () => {
      cleanup();
      rejectPromise(new Error(`claim child exited before reporting: ${buffer}`));
    };
    const onError = (error: Error) => {
      cleanup();
      rejectPromise(error);
    };
    const cleanup = () => {
      child.stdout?.off('data', onData);
      child.off('exit', onExit);
      child.off('error', onError);
    };
    child.stdout?.on('data', onData);
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

async function startClaimChild(repo: string): Promise<{
  child: ChildProcess;
  ownerToken: string;
}> {
  const moduleUrl = new URL('./bin/repository-effects.js', import.meta.url).href;
  const source = `
    import { createRepositoryEffectCoordinator } from ${JSON.stringify(moduleUrl)};
    const coordinator = createRepositoryEffectCoordinator({ pollIntervalMs: 2 });
    const claim = await coordinator.acquire(${JSON.stringify(repo)});
    process.stdout.write(claim.ownerToken + '\\n');
    process.stdin.once('data', async () => {
      await claim.release();
      process.exit(0);
    });
    setInterval(() => {}, 1000);
  `;
  const child = spawn(process.execPath, ['--input-type=module', '--eval', source], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  childProcesses.add(child);
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  try {
    const ownerToken = await waitForLine(child);
    return { child, ownerToken };
  } catch (error) {
    throw new Error(`claim child failed: ${stderr}`, { cause: error });
  }
}

describe('repository-relevant Git observations (PBRT-68)', () => {
  it('uses canonical linked-worktree roots and detached immutable observations', async () => {
    const repo = await initRepository();
    const aliasRoot = await mkdtemp(join(tmpdir(), 'playbook-effects-alias-'));
    tempDirs.push(aliasRoot);
    const alias = join(aliasRoot, 'repo');
    await symlink(repo, alias);
    await mkdir(join(repo, 'nested'));

    const identity = await resolveCanonicalGitWorktree(join(alias, 'nested'));
    expect(identity.worktree).toBe(await realpath(repo));
    expect(identity.gitDir).toBe(await realpath(join(repo, '.git')));

    const observation = await observeGitRepository(alias);
    expect(observation.head).toMatch(/^[0-9a-f]{40,64}$/);
    expect(observation.projection).toEqual({});
    expect(observation.projectionDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(Object.isFrozen(observation)).toBe(true);
    expect(Object.isFrozen(observation.projection)).toBe(true);
  });

  // DR-090 §4: an observation names the branch HEAD names, and none at a
  // detached HEAD; no classification reads it.
  it('records the branch HEAD names and none at a detached HEAD', async () => {
    const repo = await initRepository();
    await git(repo, 'switch', '--quiet', '-c', 'feature/branch-evidence');
    const onBranch = await observeGitRepository(repo);
    expect(onBranch.branch).toBe('feature/branch-evidence');
    await git(repo, 'switch', '--quiet', '--detach');
    const detached = await observeGitRepository(repo);
    expect(detached).not.toHaveProperty('branch');
    expect(detached.head).toBe(onBranch.head);
    const receipt = await captureRepositoryReceipt(onBranch, {
      allowedDispositions: ['unchanged'],
    });
    expect(receipt.classification).toBe('unchanged');
    expect(receipt.after).not.toHaveProperty('branch');
  });

  it('projects index, tracked-worktree, mode, and nonignored-untracked layers but not ignored output', async () => {
    const repo = await initRepository();
    const clean = await observeGitRepository(repo);

    await writeFile(join(repo, 'ignored.log'), 'ignored\n', 'utf8');
    expect((await observeGitRepository(repo)).projectionDigest).toBe(
      clean.projectionDigest,
    );
    await utimes(join(repo, 'base.txt'), new Date(1_000), new Date(2_000));
    expect((await observeGitRepository(repo)).projectionDigest).toBe(
      clean.projectionDigest,
    );

    await writeFile(join(repo, 'base.txt'), 'tracked change\n', 'utf8');
    const tracked = await observeGitRepository(repo);
    expect(tracked.projection['base.txt']).toMatchObject({
      kind: 'ordinary',
      worktree: {
        kind: 'file',
        mode: '100644',
        content: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
      },
    });
    const trackedContent = tracked.projection['base.txt'].worktree.content;
    expect(Object.isFrozen(tracked.projection['base.txt'])).toBe(true);
    expect(Object.isFrozen(tracked.projection['base.txt'].worktree)).toBe(true);

    await chmod(join(repo, 'base.txt'), 0o755);
    const modeChanged = await observeGitRepository(repo);
    expect(modeChanged.projection['base.txt'].worktree.mode).toBe('100755');
    expect(tracked.projection['base.txt'].worktree.content).toBe(trackedContent);

    await writeFile(join(repo, 'staged.txt'), 'staged\n', 'utf8');
    await git(repo, 'add', '--', 'staged.txt');
    const staged = await observeGitRepository(repo);
    expect(staged.projection['staged.txt']).toMatchObject({
      kind: 'ordinary',
      indexMode: '100644',
    });
    expect(staged.projection['staged.txt'].indexOid).toMatch(/^[0-9a-f]{40,64}$/);

    await writeFile(join(repo, 'untracked.txt'), 'untracked\n', 'utf8');
    const untracked = await observeGitRepository(repo);
    expect(untracked.projection['untracked.txt']).toMatchObject({
      kind: 'untracked',
      worktree: {
        kind: 'file',
        mode: '100644',
      },
    });
    expect(untracked.projection['untracked.txt'].worktree.content).toMatch(
      /^sha256:[0-9a-f]{64}$/,
    );
  });

  it('observes an unborn HEAD as the null OID and proves its first root commit', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'playbook-effects-unborn-'));
    tempDirs.push(repo);
    await git(repo, 'init', '--quiet');
    await git(repo, 'config', 'user.name', 'Repository Effect Test');
    await git(repo, 'config', 'user.email', 'effects@example.invalid');
    const identity = await resolveCanonicalGitWorktree(repo);
    const unborn = await observeGitRepository(repo);
    expect(unborn).toMatchObject({ ...identity, head: '0'.repeat(40), projection: {} });

    await writeFile(join(repo, 'first.txt'), 'first\n', 'utf8');
    const dirty = await observeGitRepository(repo);
    expect(dirty.head).toBe(unborn.head);
    expect(Object.keys(dirty.projection)).toEqual(['first.txt']);
    expect(
      (
        await classifyRepositoryReceipt(unborn, dirty, {
          allowedDispositions: ['unchanged'],
        })
      ).classification,
    ).toBe('concurrent-or-foreign-change');

    await git(repo, 'add', '--all');
    await git(repo, 'commit', '--quiet', '-m', 'root');
    const rootCommit = await git(repo, 'rev-parse', 'HEAD');
    const committed = await captureRepositoryReceipt(unborn, {
      allowedDispositions: ['one-descendant-commit'],
    });
    expect(committed.classification).toBe('one-descendant-commit');
    expect(committed.commitOid).toBe(rootCommit);
    expect(committed.after?.head).toBe(rootCommit);
    // The null baseline is never "not an ancestor": every reachable commit is
    // new, so a second root-descended commit lists both (DR-088 §1).
    await writeFile(join(repo, 'second.txt'), 'second\n', 'utf8');
    await git(repo, 'add', '--all');
    await git(repo, 'commit', '--quiet', '-m', 'second');
    const secondCommit = await git(repo, 'rev-parse', 'HEAD');
    await expect(
      captureRepositoryReceipt(unborn, {
        allowedDispositions: ['one-descendant-commit'],
      }),
    ).resolves.toMatchObject({
      classification: 'one-descendant-commit',
      commitOid: secondCommit,
      commits: [rootCommit, secondCommit],
    });
  });

  it('fails closed instead of collapsing a non-UTF-8 Git path', async () => {
    const repo = await initRepository();
    const oid = await exec('git', ['hash-object', '-w', '--stdin'], {
      cwd: repo,
      input: 'indexed content\n',
    });
    const indexRecord = Buffer.concat([
      Buffer.from(`100644 ${oid}\tinvalid-`, 'utf8'),
      Buffer.from([0xff, 0]),
    ]);
    await exec('git', ['update-index', '-z', '--index-info'], {
      cwd: repo,
      input: indexRecord,
    });
    await expect(observeGitRepository(repo)).rejects.toThrow(
      'not lossless UTF-8',
    );
  });

  it('fails closed when index flags hide tracked-worktree inspection', async () => {
    for (const flag of ['--assume-unchanged', '--skip-worktree']) {
      const repo = await initRepository(`playbook-effects-hidden-${flag.slice(2)}-`);
      await git(repo, 'update-index', flag, '--', 'base.txt');
      await writeFile(join(repo, 'base.txt'), `${flag} content\n`, 'utf8');
      await expect(observeGitRepository(repo)).rejects.toThrow(
        'suppress exact tracked-worktree observation',
      );
    }
  });

  it('content-addresses dirty bytes inside an embedded Git worktree', async () => {
    const repo = await initRepository();
    const embedded = join(repo, 'embedded');
    await mkdir(embedded);
    await git(embedded, 'init', '--quiet');
    await git(embedded, 'config', 'user.name', 'Embedded Test');
    await git(embedded, 'config', 'user.email', 'embedded@example.invalid');
    await writeFile(join(embedded, 'nested.txt'), 'base\n', 'utf8');
    await git(embedded, 'add', '--all');
    await git(embedded, 'commit', '--quiet', '-m', 'nested base');

    await writeFile(join(embedded, 'nested.txt'), 'dirty one\n', 'utf8');
    const first = await observeGitRepository(repo);
    await writeFile(join(embedded, 'nested.txt'), 'dirty two\n', 'utf8');
    const second = await observeGitRepository(repo);
    expect(first.projection['embedded/']).toMatchObject({
      kind: 'untracked',
      worktree: { kind: 'directory', mode: '040000' },
    });
    expect(second.projection['embedded/'].worktree.content).not.toBe(
      first.projection['embedded/'].worktree.content,
    );
    expect(second.projectionDigest).not.toBe(first.projectionDigest);
  });

  it('proves unchanged and one descendant only against the complete baseline projection', async () => {
    const repo = await initRepository();
    await writeFile(join(repo, 'base.txt'), 'pre-existing dirt\n', 'utf8');
    const dirtyBaseline = await observeGitRepository(repo);
    await writeFile(join(repo, 'ignored.log'), 'ignored-only\n', 'utf8');
    const unchangedAfter = await observeGitRepository(repo);
    const unchangedReceipt = await classifyRepositoryReceipt(
      dirtyBaseline,
      unchangedAfter,
      {
        allowedDispositions: ['unchanged', 'one-descendant-commit'],
      },
    );
    expect(unchangedReceipt).toEqual({
      classification: 'unchanged',
      baseline: dirtyBaseline,
      after: unchangedAfter,
    });
    expect(unchangedReceipt.baseline).toBe(dirtyBaseline);
    expect(unchangedReceipt.after).toBe(unchangedAfter);

    const commitOid = await commitFile(
      repo,
      'new.txt',
      'new tracked file\n',
      'one descendant',
    );
    const committedAfter = await observeGitRepository(repo);
    const committedReceipt = await classifyRepositoryReceipt(
      dirtyBaseline,
      committedAfter,
      {
        allowedDispositions: ['unchanged', 'one-descendant-commit'],
      },
    );
    expect(committedReceipt).toMatchObject({
      classification: 'one-descendant-commit',
      commitOid,
    });
    expect(committedReceipt.after).toBe(committedAfter);
    expect(committedReceipt.commitOid).toBe(committedAfter.head);

    const cleanRepo = await initRepository('playbook-effects-clean-');
    const cleanBaseline = await observeGitRepository(cleanRepo);
    const cleanCommit = await commitFile(
      cleanRepo,
      'created.txt',
      'created\n',
      'created and committed',
    );
    const cleanAfter = await observeGitRepository(cleanRepo);
    await expect(
      classifyRepositoryReceipt(cleanBaseline, cleanAfter, {
        allowedDispositions: ['one-descendant-commit'],
      }),
    ).resolves.toMatchObject({
      classification: 'one-descendant-commit',
      commitOid: cleanCommit,
    });
  });

  it('classifies worktree-only and declared-zero deltas without path attribution', async () => {
    const repo = await initRepository();
    const baseline = await observeGitRepository(repo);
    await writeFile(join(repo, 'untracked.txt'), 'delta\n', 'utf8');
    const after = await observeGitRepository(repo);

    await expect(
      classifyRepositoryReceipt(baseline, after, {
        allowedDispositions: ['unchanged', 'one-descendant-commit'],
      }),
    ).resolves.toMatchObject({ classification: 'worktree-only-change' });
    await expect(
      classifyRepositoryReceipt(baseline, after, {
        allowedDispositions: ['unchanged'],
      }),
    ).resolves.toMatchObject({
      classification: 'concurrent-or-foreign-change',
    });
  });

  it('classifies staged, tracked, and nonignored-untracked deltas by the same complete predicate', async () => {
    const cases = [
      {
        name: 'staged',
        mutate: async (repo: string) => {
          await writeFile(join(repo, 'delta.txt'), 'staged\n', 'utf8');
          await git(repo, 'add', '--', 'delta.txt');
        },
      },
      {
        name: 'tracked',
        mutate: (repo: string) =>
          writeFile(join(repo, 'base.txt'), 'tracked\n', 'utf8'),
      },
      {
        name: 'mode',
        mutate: async (repo: string) => {
          await git(repo, 'config', 'core.fileMode', 'false');
          await chmod(join(repo, 'base.txt'), 0o755);
        },
      },
      {
        name: 'tracked-deletion',
        mutate: (repo: string) => rm(join(repo, 'base.txt')),
      },
      {
        name: 'untracked',
        mutate: (repo: string) =>
          writeFile(join(repo, 'delta.txt'), 'untracked\n', 'utf8'),
      },
    ];
    for (const testCase of cases) {
      const repo = await initRepository(`playbook-effects-${testCase.name}-`);
      const baseline = await observeGitRepository(repo);
      await testCase.mutate(repo);
      const after = await observeGitRepository(repo);
      const effectReceipt = await classifyRepositoryReceipt(baseline, after, {
          allowedDispositions: ['unchanged', 'one-descendant-commit'],
        });
      expect(effectReceipt).toMatchObject({
        classification: 'worktree-only-change',
      });
      expect(effectReceipt).not.toHaveProperty('commitOid');
      const zeroReceipt = await classifyRepositoryReceipt(baseline, after, {
          allowedDispositions: ['unchanged'],
        });
      expect(zeroReceipt).toMatchObject({
        classification: 'concurrent-or-foreign-change',
      });
      expect(zeroReceipt).not.toHaveProperty('commitOid');
    }
  });

  it('accounts for altered and consumed overlays, lists every new commit, and fails closed on residual changes and rewritten history', async () => {
    const alteredRepo = await initRepository('playbook-effects-altered-');
    await writeFile(join(alteredRepo, 'base.txt'), 'first overlay\n', 'utf8');
    const alteredBaseline = await observeGitRepository(alteredRepo);
    await writeFile(join(alteredRepo, 'base.txt'), 'altered overlay\n', 'utf8');
    const alteredAfter = await observeGitRepository(alteredRepo);
    await expect(
      classifyRepositoryReceipt(alteredBaseline, alteredAfter, {
        allowedDispositions: ['unchanged', 'one-descendant-commit'],
      }),
    ).resolves.toMatchObject({
      classification: 'worktree-only-change',
      preExisting: { absorbed: [], altered: ['base.txt'], lost: [] },
    });

    const consumedRepo = await initRepository('playbook-effects-consumed-');
    await writeFile(join(consumedRepo, 'base.txt'), 'consume me\n', 'utf8');
    const consumedBaseline = await observeGitRepository(consumedRepo);
    await git(consumedRepo, 'add', '--', 'base.txt');
    await git(consumedRepo, 'commit', '--quiet', '-m', 'consume overlay');
    const consumedAfter = await observeGitRepository(consumedRepo);
    await expect(
      classifyRepositoryReceipt(consumedBaseline, consumedAfter, {
        allowedDispositions: ['unchanged', 'one-descendant-commit'],
      }),
    ).resolves.toMatchObject({
      classification: 'one-descendant-commit',
      commitOid: await git(consumedRepo, 'rev-parse', 'HEAD'),
      preExisting: { absorbed: ['base.txt'], altered: [], lost: [] },
    });

    const residualRepo = await initRepository('playbook-effects-residual-');
    const residualBaseline = await observeGitRepository(residualRepo);
    await commitFile(residualRepo, 'committed.txt', 'commit\n', 'commit');
    await writeFile(join(residualRepo, 'residual.txt'), 'residual\n', 'utf8');
    const residualAfter = await observeGitRepository(residualRepo);
    await expect(
      classifyRepositoryReceipt(residualBaseline, residualAfter, {
        allowedDispositions: ['one-descendant-commit'],
      }),
    ).resolves.toMatchObject({ classification: 'observation-ambiguous' });

    // DR-088 §1: HEAD advanced by two new commits proves the commit outcome
    // and lists both, oldest first, ending at the commit OID.
    const multipleRepo = await initRepository('playbook-effects-multiple-');
    const multipleBaseline = await observeGitRepository(multipleRepo);
    const firstCommit = await commitFile(multipleRepo, 'one.txt', 'one\n', 'one');
    const secondCommit = await commitFile(multipleRepo, 'two.txt', 'two\n', 'two');
    const multipleAfter = await observeGitRepository(multipleRepo);
    const multiple = await classifyRepositoryReceipt(
      multipleBaseline,
      multipleAfter,
      { allowedDispositions: ['one-descendant-commit'] },
    );
    expect(multiple).toMatchObject({
      classification: 'one-descendant-commit',
      commitOid: secondCommit,
      commits: [firstCommit, secondCommit],
    });
    expect(multiple).not.toHaveProperty('preExisting');
    // A residual beside two commits stays as ambiguous as beside one.
    await writeFile(join(multipleRepo, 'residual.txt'), 'residual\n', 'utf8');
    const multipleResidual = await classifyRepositoryReceipt(
      multipleBaseline,
      await observeGitRepository(multipleRepo),
      { allowedDispositions: ['one-descendant-commit'] },
    );
    expect(multipleResidual.classification).toBe('observation-ambiguous');
    expect(multipleResidual).not.toHaveProperty('commitOid');
    expect(multipleResidual).not.toHaveProperty('commits');

    const rewrittenRepo = await initRepository('playbook-effects-rewritten-');
    const rewrittenBaseline = await observeGitRepository(rewrittenRepo);
    await git(rewrittenRepo, 'checkout', '--quiet', '--orphan', 'rewritten');
    await rm(join(rewrittenRepo, 'base.txt'));
    await rm(join(rewrittenRepo, '.gitignore'));
    await writeFile(join(rewrittenRepo, 'other.txt'), 'other root\n', 'utf8');
    await git(rewrittenRepo, 'add', '--all');
    await git(rewrittenRepo, 'commit', '--quiet', '-m', 'unrelated root');
    const rewrittenAfter = await observeGitRepository(rewrittenRepo);
    await expect(
      classifyRepositoryReceipt(rewrittenBaseline, rewrittenAfter, {
        allowedDispositions: ['one-descendant-commit'],
      }),
    ).resolves.toMatchObject({
      classification: 'rewritten-or-non-descendant',
    });
  });

  it('gives every pre-existing baseline entry its fate on the call that ends it (DR-062)', async () => {
    const cases: {
      readonly name: string;
      readonly dirty: (repo: string) => Promise<unknown>;
      readonly call: (repo: string) => Promise<unknown>;
      readonly classification: string;
      readonly commit: boolean;
      readonly preExisting: {
        absorbed: string[];
        altered: string[];
        lost: string[];
      };
    }[] = [
      {
        // The incident's own shape: the task required committing the tree the
        // Boss handed the call.
        name: 'modified-absorbed',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'carry the boss tree');
        },
        classification: 'one-descendant-commit',
        commit: true,
        preExisting: { absorbed: ['base.txt'], altered: [], lost: [] },
      },
      {
        name: 'untracked-absorbed',
        dirty: (repo) => writeFile(join(repo, 'seed.txt'), 'seed\n', 'utf8'),
        call: async (repo) => {
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'carry the seed');
        },
        classification: 'one-descendant-commit',
        commit: true,
        preExisting: { absorbed: ['seed.txt'], altered: [], lost: [] },
      },
      {
        name: 'staged-absorbed',
        dirty: async (repo) => {
          await writeFile(join(repo, 'staged.txt'), 'staged\n', 'utf8');
          await git(repo, 'add', '--', 'staged.txt');
        },
        call: (repo) =>
          git(repo, 'commit', '--quiet', '-m', 'sweep the index in'),
        classification: 'one-descendant-commit',
        commit: true,
        preExisting: { absorbed: ['staged.txt'], altered: [], lost: [] },
      },
      {
        name: 'deletion-absorbed',
        dirty: (repo) => rm(join(repo, 'base.txt')),
        call: async (repo) => {
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'carry the deletion');
        },
        classification: 'one-descendant-commit',
        commit: true,
        preExisting: { absorbed: ['base.txt'], altered: [], lost: [] },
      },
      {
        name: 'built-on-then-committed',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await writeFile(join(repo, 'base.txt'), 'boss and coder\n', 'utf8');
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'build on the boss tree');
        },
        classification: 'one-descendant-commit',
        commit: true,
        preExisting: { absorbed: [], altered: ['base.txt'], lost: [] },
      },
      {
        name: 'absorbs-one-preserves-another',
        dirty: async (repo) => {
          await writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8');
          await writeFile(join(repo, 'other.txt'), 'untouched\n', 'utf8');
        },
        call: async (repo) => {
          await git(repo, 'add', '--', 'base.txt');
          await git(repo, 'commit', '--quiet', '-m', 'carry only one');
        },
        classification: 'one-descendant-commit',
        commit: true,
        preExisting: { absorbed: ['base.txt'], altered: [], lost: [] },
      },
      {
        name: 'reverted-by-the-call',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await writeFile(join(repo, 'base.txt'), 'base\n', 'utf8');
          await writeFile(join(repo, 'own.txt'), 'own work\n', 'utf8');
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'own work only');
        },
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: [], lost: ['base.txt'] },
      },
      {
        name: 'untracked-deleted-by-the-call',
        dirty: (repo) => writeFile(join(repo, 'seed.txt'), 'seed\n', 'utf8'),
        call: async (repo) => {
          await rm(join(repo, 'seed.txt'));
          await writeFile(join(repo, 'own.txt'), 'own work\n', 'utf8');
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'own work only');
        },
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: [], lost: ['seed.txt'] },
      },
      {
        name: 'absorbed-beside-a-stray-file',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'carry the boss tree');
          await writeFile(join(repo, 'stray.txt'), 'stray\n', 'utf8');
        },
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: ['base.txt'], altered: [], lost: [] },
      },
      {
        name: 'same-head-revert',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: (repo) => writeFile(join(repo, 'base.txt'), 'base\n', 'utf8'),
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: [], lost: ['base.txt'] },
      },
      {
        name: 'same-head-alteration',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await writeFile(join(repo, 'base.txt'), 'boss and coder\n', 'utf8');
          await writeFile(join(repo, 'own.txt'), 'own work\n', 'utf8');
        },
        classification: 'worktree-only-change',
        commit: false,
        preExisting: { absorbed: [], altered: ['base.txt'], lost: [] },
      },
      // A deletion holds nothing of the Boss's content, committed or not, and
      // a kind that admits no content matching is lost as soon as it changes.
      {
        name: 'modified-deleted-and-committed',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await rm(join(repo, 'base.txt'));
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'drop the boss file');
        },
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: [], lost: ['base.txt'] },
      },
      {
        name: 'staged-deleted-and-committed',
        dirty: async (repo) => {
          await writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8');
          await git(repo, 'add', '--', 'base.txt');
        },
        call: async (repo) => {
          await rm(join(repo, 'base.txt'));
          await git(repo, 'add', '--all');
          await git(repo, 'commit', '--quiet', '-m', 'drop the staged file');
        },
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: [], lost: ['base.txt'] },
      },
      {
        name: 'modified-deleted-uncommitted',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: (repo) => rm(join(repo, 'base.txt')),
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: [], lost: ['base.txt'] },
      },
      {
        name: 'modified-deleted-beside-a-commit',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await rm(join(repo, 'base.txt'));
          await writeFile(join(repo, 'own.txt'), 'own work\n', 'utf8');
          await git(repo, 'add', '--', 'own.txt');
          await git(repo, 'commit', '--quiet', '-m', 'own work only');
        },
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: [], lost: ['base.txt'] },
      },
      // A worktree deletion loses nothing while the index or the new HEAD
      // still holds the Boss's content; the entry is altered, not lost.
      {
        name: 'modified-staged-then-worktree-deleted',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await git(repo, 'add', '--', 'base.txt');
          await rm(join(repo, 'base.txt'));
        },
        classification: 'worktree-only-change',
        commit: false,
        preExisting: { absorbed: [], altered: ['base.txt'], lost: [] },
      },
      {
        name: 'modified-committed-then-worktree-deleted',
        dirty: (repo) => writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8'),
        call: async (repo) => {
          await git(repo, 'add', '--', 'base.txt');
          await git(repo, 'commit', '--quiet', '-m', 'carry the boss file');
          await rm(join(repo, 'base.txt'));
        },
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: ['base.txt'], lost: [] },
      },
      {
        name: 'staged-committed-then-worktree-deleted',
        dirty: async (repo) => {
          await writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8');
          await git(repo, 'add', '--', 'base.txt');
        },
        call: async (repo) => {
          await git(repo, 'commit', '--quiet', '-m', 'carry the index');
          await rm(join(repo, 'base.txt'));
        },
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: ['base.txt'], lost: [] },
      },
      {
        name: 'untracked-staged-then-worktree-deleted',
        dirty: (repo) => writeFile(join(repo, 'seed.txt'), 'seed\n', 'utf8'),
        call: async (repo) => {
          await git(repo, 'add', '--', 'seed.txt');
          await rm(join(repo, 'seed.txt'));
        },
        classification: 'worktree-only-change',
        commit: false,
        preExisting: { absorbed: [], altered: ['seed.txt'], lost: [] },
      },
      {
        name: 'nested-worktree-changed',
        dirty: async (repo) => {
          const embedded = join(repo, 'embedded');
          await mkdir(embedded);
          await git(embedded, 'init', '--quiet');
          await git(embedded, 'config', 'user.name', 'Embedded Test');
          await git(embedded, 'config', 'user.email', 'embedded@example.invalid');
          await writeFile(join(embedded, 'nested.txt'), 'base\n', 'utf8');
          await git(embedded, 'add', '--all');
          await git(embedded, 'commit', '--quiet', '-m', 'nested base');
          await writeFile(join(embedded, 'nested.txt'), 'boss\n', 'utf8');
        },
        call: (repo) =>
          writeFile(join(repo, 'embedded', 'nested.txt'), 'coder\n', 'utf8'),
        classification: 'observation-ambiguous',
        commit: false,
        preExisting: { absorbed: [], altered: [], lost: ['embedded/'] },
      },
    ];

    for (const testCase of cases) {
      const repo = await initRepository(`playbook-fate-${testCase.name}-`);
      await testCase.dirty(repo);
      const baseline = await observeGitRepository(repo);
      await testCase.call(repo);
      const after = await observeGitRepository(repo);
      const effectReceipt = await classifyRepositoryReceipt(baseline, after, {
        allowedDispositions: ['unchanged', 'one-descendant-commit'],
      });
      expect(effectReceipt, testCase.name).toMatchObject({
        classification: testCase.classification,
        preExisting: testCase.preExisting,
      });
      if (testCase.commit) {
        expect(effectReceipt, testCase.name).toMatchObject({
          commitOid: await git(repo, 'rev-parse', 'HEAD'),
        });
      } else {
        expect(effectReceipt, testCase.name).not.toHaveProperty('commitOid');
      }
    }
  });

  it('keeps a declared-zero call ambiguous about pre-existing dirt it touched', async () => {
    const repo = await initRepository('playbook-fate-declared-zero-');
    await writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8');
    const baseline = await observeGitRepository(repo);
    await git(repo, 'add', '--all');
    await git(repo, 'commit', '--quiet', '-m', 'carry the boss tree');
    const after = await observeGitRepository(repo);
    const effectReceipt = await classifyRepositoryReceipt(baseline, after, {
      allowedDispositions: ['unchanged'],
    });
    expect(effectReceipt).toMatchObject({
      classification: 'concurrent-or-foreign-change',
    });
    expect(effectReceipt).not.toHaveProperty('preExisting');
  });

  it('omits the accounting entirely when every baseline entry is preserved', async () => {
    const repo = await initRepository('playbook-fate-preserved-');
    await writeFile(join(repo, 'untouched.txt'), 'untouched\n', 'utf8');
    const baseline = await observeGitRepository(repo);
    await commitFile(repo, 'own.txt', 'own work\n', 'own work');
    const after = await observeGitRepository(repo);
    const effectReceipt = await classifyRepositoryReceipt(baseline, after, {
      allowedDispositions: ['unchanged', 'one-descendant-commit'],
    });
    expect(effectReceipt).toMatchObject({
      classification: 'one-descendant-commit',
      commitOid: await git(repo, 'rev-parse', 'HEAD'),
    });
    expect(effectReceipt).not.toHaveProperty('preExisting');
  });

  it('rejects a mixed observation and captures it as ambiguous evidence', async () => {
    const repo = await initRepository();
    await expect(
      observeGitRepository(repo, {
        afterFirstSample: () =>
          writeFile(join(repo, 'raced.txt'), 'arrived mid-sample\n', 'utf8'),
      }),
    ).rejects.toBeInstanceOf(RepositoryObservationAmbiguousError);

    await rm(join(repo, 'raced.txt'));
    const baseline = await observeGitRepository(repo);
    const receipt = await captureRepositoryReceipt(baseline, {
      allowedDispositions: ['unchanged', 'one-descendant-commit'],
      observation: {
        afterFirstSample: () =>
          writeFile(join(repo, 'overlap.txt'), 'overlap\n', 'utf8'),
      },
    });
    expect(receipt).toMatchObject({ classification: 'observation-ambiguous' });
    expect(receipt).not.toHaveProperty('after');
  });

  it.runIf(process.platform !== 'win32')(
    'fails closed when reported content cannot be read',
    async () => {
      const repo = await initRepository();
      const unreadable = join(repo, 'unreadable.txt');
      await writeFile(unreadable, 'private\n', 'utf8');
      await chmod(unreadable, 0o000);
      await expect(observeGitRepository(repo)).rejects.toBeInstanceOf(
        RepositoryObservationAmbiguousError,
      );
      await chmod(unreadable, 0o600);
    },
  );
});

describe('canonical-worktree cooperative claims (PBCLI-58)', () => {
  it('serializes same-worktree claims across processes and permanently retires owners', async () => {
    const repo = await initRepository();
    const aliasRoot = await mkdtemp(join(tmpdir(), 'playbook-effects-claim-alias-'));
    tempDirs.push(aliasRoot);
    const alias = join(aliasRoot, 'repo');
    await symlink(repo, alias);
    const childClaim = await startClaimChild(repo);
    const identity = await resolveCanonicalGitWorktree(repo);
    const activeOwner = JSON.parse(
      await readFile(
        join(identity.gitDir, _internal.claimRootName, 'active', 'owner.json'),
        'utf8',
      ),
    );
    expect(Object.keys(activeOwner).sort()).toEqual([
      'hostname',
      'ownerToken',
      'pid',
      'schema',
    ]);
    expect(activeOwner).toMatchObject({
      ownerToken: childClaim.ownerToken,
      pid: childClaim.child.pid,
      schema: 1,
    });
    expect(activeOwner.hostname).toEqual(expect.any(String));
    const attempted = deferred<number>();
    const coordinator = createRepositoryEffectCoordinator({
      pollIntervalMs: 2,
      probeProcess: (pid: number) => {
        attempted.resolve(pid);
        return 'live';
      },
    });
    let parentAcquired = false;
    const parentPromise = coordinator.acquire(alias).then((claim) => {
      parentAcquired = true;
      return claim;
    });
    expect(await attempted.promise).toBe(childClaim.child.pid);
    expect(parentAcquired).toBe(false);

    childClaim.child.stdin?.end('\n');
    await waitForExit(childClaim.child);
    childProcesses.delete(childClaim.child);
    const parentClaim = await parentPromise;
    expect(parentAcquired).toBe(true);
    const parentToken = parentClaim.ownerToken;
    await parentClaim.release();

    const retired = await readdir(join(identity.gitDir, _internal.claimRootName));
    expect(retired).toContain(`retired-${childClaim.ownerToken}`);
    expect(retired).toContain(`retired-${parentToken}`);
    expect(retired).not.toContain('active');
  });

  it('retires a published claim after acquisition failure and rejects token reuse', async () => {
    const repo = await initRepository();
    const ownerToken = '10000000-0000-4000-8000-000000000001';
    const failed = createRepositoryEffectCoordinator({
      createOwnerToken: () => ownerToken,
      _testAfterClaimPublished: () => {
        throw new Error('injected post-publication failure');
      },
    });
    await expect(failed.acquire(repo)).rejects.toThrow(
      'injected post-publication failure',
    );

    const identity = await resolveCanonicalGitWorktree(repo);
    const root = join(identity.gitDir, _internal.claimRootName);
    expect(await readdir(root)).toContain(`retired-${ownerToken}`);
    expect((await lstat(root)).mode & 0o7777).toBe(0o700);
    expect(
      (await lstat(join(root, `retired-${ownerToken}`))).mode & 0o7777,
    ).toBe(0o700);
    expect(
      (
        await lstat(join(root, `retired-${ownerToken}`, 'owner.json'))
      ).mode & 0o7777,
    ).toBe(0o600);
    await expect(
      createRepositoryEffectCoordinator({
        createOwnerToken: () => ownerToken,
      }).acquire(repo),
    ).rejects.toThrow('already retired');

    const successor = await createRepositoryEffectCoordinator().acquire(repo);
    await successor.release();
    expect(await readdir(root)).not.toContain('active');
  });

  it('reclaims only a same-host owner whose process is definitively dead', async () => {
    const repo = await initRepository();
    const childClaim = await startClaimChild(repo);
    childClaim.child.kill('SIGKILL');
    await waitForExit(childClaim.child);
    childProcesses.delete(childClaim.child);

    const coordinator = createRepositoryEffectCoordinator({ pollIntervalMs: 2 });
    const successor = await coordinator.acquire(repo);
    await successor.release();
    const identity = await resolveCanonicalGitWorktree(repo);
    const retired = await readdir(join(identity.gitDir, _internal.claimRootName));
    expect(retired).toContain(`retired-${childClaim.ownerToken}`);

    const foreignRepo = await initRepository('playbook-effects-foreign-');
    const foreign = createRepositoryEffectCoordinator({ hostname: 'host-a' });
    const foreignClaim = await foreign.acquire(foreignRepo);
    await expect(
      createRepositoryEffectCoordinator({ hostname: 'host-b' }).acquire(
        foreignRepo,
      ),
    ).rejects.toThrow('foreign host');
    await foreignClaim.release();

    const unknownRepo = await initRepository('playbook-effects-unknown-');
    const live = await coordinator.acquire(unknownRepo);
    await expect(
      createRepositoryEffectCoordinator({
        probeProcess: () => 'unknown',
      }).acquire(unknownRepo),
    ).rejects.toThrow('cannot be ruled dead');
    await live.release();
  });

  it('prevents a delayed stale-owner reclaimer from disturbing a successor', async () => {
    const repo = await initRepository();
    const hostname = 'delayed-reclaimer-host';
    const predecessor = await createRepositoryEffectCoordinator({
      hostname,
      pid: 10_001,
    }).acquire(repo);
    const sawPredecessor = deferred();
    const permitRetirement = deferred();
    const sawSuccessor = deferred();
    const stop = new AbortController();
    const delayed = createRepositoryEffectCoordinator({
      hostname,
      pid: 10_002,
      pollIntervalMs: 2,
      probeProcess: async (pid: number) => {
        if (pid === 10_001) {
          sawPredecessor.resolve();
          await permitRetirement.promise;
          return 'dead';
        }
        if (pid === 10_003) {
          sawSuccessor.resolve();
          return 'live';
        }
        return 'unknown';
      },
    });
    const delayedAcquire = delayed.acquire(repo, { signal: stop.signal });
    const delayedRejection = expect(delayedAcquire).rejects.toThrow(
      'test completed',
    );
    await sawPredecessor.promise;

    await predecessor.release();
    const successor = await createRepositoryEffectCoordinator({
      hostname,
      pid: 10_003,
    }).acquire(repo);
    permitRetirement.resolve();
    await sawSuccessor.promise;
    await successor.assertOwner();
    stop.abort(new Error('test completed'));
    await delayedRejection;
    await successor.release();
  });

  it('fails closed on a malformed active owner', async () => {
    const repo = await initRepository();
    const coordinator = createRepositoryEffectCoordinator();
    await coordinator.acquire(repo);
    const identity = await resolveCanonicalGitWorktree(repo);
    await writeFile(
      join(identity.gitDir, _internal.claimRootName, 'active', 'owner.json'),
      '{malformed\n',
      'utf8',
    );
    await expect(coordinator.acquire(repo)).rejects.toThrow('malformed JSON');
  });

  it('fails closed on nonprivate claim directories and owner files', async () => {
    const repo = await initRepository();
    const coordinator = createRepositoryEffectCoordinator();
    const claim = await coordinator.acquire(repo);
    const identity = await resolveCanonicalGitWorktree(repo);
    const active = join(identity.gitDir, _internal.claimRootName, 'active');
    const owner = join(active, 'owner.json');

    await chmod(active, 0o755);
    await expect(coordinator.acquire(repo)).rejects.toThrow(
      'permissions must be 0700',
    );
    await chmod(active, 0o700);
    await chmod(owner, 0o644);
    await expect(coordinator.acquire(repo)).rejects.toThrow(
      'private regular file',
    );
    await chmod(owner, 0o600);
    await claim.release();
  });

  it('does not let release overlap an in-progress claim observation', async () => {
    const repo = await initRepository();
    const claim = await createRepositoryEffectCoordinator().acquire(repo);
    const sampled = deferred();
    const finish = deferred();
    const observation = claim.observe({
      afterFirstSample: () => {
        sampled.resolve();
        return finish.promise;
      },
    });
    await sampled.promise;
    await expect(claim.release()).rejects.toThrow('already in progress');
    finish.resolve();
    await observation;
    await claim.release();
  });

  it('holds an exclusive claim through its receipt and captures rejected work', async () => {
    const repo = await initRepository();
    const afterStarted = deferred();
    const finishAfter = deferred();
    const coordinator = createRepositoryEffectCoordinator({ pollIntervalMs: 2 });
    const exclusivePromise = coordinator.runExclusive({
      cwd: repo,
      allowedDispositions: ['unchanged'],
      operation: () => 'complete',
      afterObservation: {
        afterFirstSample: () => {
          afterStarted.resolve();
          return finishAfter.promise;
        },
      },
    });
    await afterStarted.promise;

    const outsiderAttempted = deferred();
    const outsiderCoordinator = createRepositoryEffectCoordinator({
      pollIntervalMs: 2,
      probeProcess: () => {
        outsiderAttempted.resolve();
        return 'live';
      },
    });
    let outsiderAcquired = false;
    const outsiderPromise = outsiderCoordinator.acquire(repo).then((claim) => {
      outsiderAcquired = true;
      return claim;
    });
    await outsiderAttempted.promise;
    expect(outsiderAcquired).toBe(false);

    finishAfter.resolve();
    const exclusive = await exclusivePromise;
    expect(exclusive.operation).toEqual({
      status: 'fulfilled',
      value: 'complete',
    });
    expect(exclusive.receipt.classification).toBe('unchanged');
    const outsider = await outsiderPromise;
    await outsider.release();

    const failure = new Error('operation failed');
    const rejected = await coordinator.runExclusive({
      cwd: repo,
      allowedDispositions: ['unchanged'],
      operation: () => {
        throw failure;
      },
    });
    expect(rejected.operation).toEqual({ status: 'rejected', reason: failure });
    expect(rejected.receipt.classification).toBe('unchanged');
    const afterRejected = await coordinator.acquire(repo);
    await afterRejected.release();
  });

  it('runs only a declared all-unchanged cohort from one baseline while outsiders wait', async () => {
    const repo = await initRepository();
    const coordinator = createRepositoryEffectCoordinator({ pollIntervalMs: 2 });
    const bothStarted = deferred();
    const finishOperations = deferred();
    const afterStarted = deferred();
    const finishAfter = deferred();
    const baselines: unknown[] = [];
    let afterSampling = false;
    let started = 0;
    const operation = async ({ baseline, invocationId, roleId }: {
      baseline: unknown;
      invocationId: string;
      roleId: string;
    }) => {
      baselines.push(baseline);
      expect(invocationId).toBe('invocation-a');
      started += 1;
      if (started === 2) bothStarted.resolve();
      await finishOperations.promise;
      return roleId;
    };
    const cohortPromise = coordinator.runCohort({
      cwd: repo,
      invocationId: 'invocation-a',
      roleIds: ['coder', 'reviewer'],
      concurrentRoleSets: [['coder', 'reviewer']],
      dispositionsByRole: {
        coder: ['unchanged'],
        reviewer: ['unchanged'],
      },
      operations: { coder: operation, reviewer: operation },
      afterObservation: {
        afterFirstSample: () => {
          afterSampling = true;
          afterStarted.resolve();
          return finishAfter.promise;
        },
      },
    });
    await bothStarted.promise;
    expect(afterSampling).toBe(false);
    finishOperations.resolve();
    await afterStarted.promise;
    expect(baselines[0]).toBe(baselines[1]);

    const outsiderAttempted = deferred();
    const outsiderCoordinator = createRepositoryEffectCoordinator({
      pollIntervalMs: 2,
      probeProcess: () => {
        outsiderAttempted.resolve();
        return 'live';
      },
    });
    let outsiderAcquired = false;
    const outsiderPromise = outsiderCoordinator.runExclusive({
      cwd: repo,
      allowedDispositions: ['unchanged'],
      operation: () => {
        outsiderAcquired = true;
        return 'outsider';
      },
    });
    await outsiderAttempted.promise;
    expect(outsiderAcquired).toBe(false);
    finishAfter.resolve();

    const cohort = await cohortPromise;
    expect(cohort.invocationId).toBe('invocation-a');
    expect(cohort.baseline).toBe(cohort.receipts.coder.baseline);
    expect(cohort.receipts.coder.classification).toBe('unchanged');
    expect(cohort.receipts.reviewer.classification).toBe('unchanged');
    const outsider = await outsiderPromise;
    expect(outsiderAcquired).toBe(true);
    expect(outsider.receipt.classification).toBe('unchanged');
  });

  it('marks every cohort member ambiguous on a common-after delta', async () => {
    const repo = await initRepository();
    const coordinator = createRepositoryEffectCoordinator();
    const cohort = await coordinator.runCohort({
      cwd: repo,
      invocationId: 'invocation-delta',
      roleIds: ['coder', 'reviewer'],
      concurrentRoleSets: [['coder', 'reviewer']],
      dispositionsByRole: {
        coder: ['unchanged'],
        reviewer: ['unchanged'],
      },
      operations: {
        coder: () => writeFile(join(repo, 'foreign.txt'), 'delta\n', 'utf8'),
        reviewer: async () => undefined,
      },
    });
    expect(cohort.receipts.coder.classification).toBe(
      'observation-ambiguous',
    );
    expect(cohort.receipts.reviewer).toBe(cohort.receipts.coder);
  });

  it('rejects undeclared, duplicate, incomplete, and effect-authorized cohorts before work', async () => {
    const repo = await initRepository();
    const coordinator = createRepositoryEffectCoordinator();
    let starts = 0;
    const operation = async () => {
      starts += 1;
    };
    const base = {
      cwd: repo,
      invocationId: 'invocation-validation',
      roleIds: ['coder', 'reviewer'],
      concurrentRoleSets: [['coder', 'reviewer']],
      dispositionsByRole: {
        coder: ['unchanged'],
        reviewer: ['unchanged'],
      },
      operations: { coder: operation, reviewer: operation },
    };
    await expect(
      coordinator.runCohort({ ...base, concurrentRoleSets: [] }),
    ).rejects.toThrow('not one declared');
    await expect(
      coordinator.runCohort({ ...base, invocationId: '' }),
    ).rejects.toThrow('invocationId');
    await expect(
      coordinator.runCohort({
        ...base,
        roleIds: ['coder', 'coder'],
      }),
    ).rejects.toThrow('distinct');
    await expect(
      coordinator.runCohort({
        ...base,
        operations: { coder: operation },
      }),
    ).rejects.toThrow('exactly match');
    await expect(
      coordinator.runCohort({
        ...base,
        dispositionsByRole: {
          coder: ['one-descendant-commit'],
          reviewer: ['unchanged'],
        },
      }),
    ).rejects.toThrow('exclusively unchanged');
    expect(starts).toBe(0);
  });

  it('keeps different canonical worktrees independent', async () => {
    const firstRepo = await initRepository('playbook-effects-first-');
    const linkedRoot = await mkdtemp(join(tmpdir(), 'playbook-effects-linked-'));
    tempDirs.push(linkedRoot);
    const secondRepo = join(linkedRoot, 'worktree');
    await git(
      firstRepo,
      'worktree',
      'add',
      '--quiet',
      '--detach',
      secondRepo,
      'HEAD',
    );
    const coordinator = createRepositoryEffectCoordinator({ pollIntervalMs: 2 });
    const first = await coordinator.acquire(firstRepo);
    let secondAcquired = false;
    const second = await coordinator.acquire(secondRepo).then((claim) => {
      secondAcquired = true;
      return claim;
    });
    expect(secondAcquired).toBe(true);
    expect(first.identity.worktree).not.toBe(second.identity.worktree);
    await Promise.all([first.release(), second.release()]);
  });
});

describe('schema-3 repository host capabilities', () => {
  it('rejects a legacy artifact before Git, lease, or ledger work', async () => {
    await expect(
      createRepositoryEffectCapabilities({
        cwd: '/not/a/repository',
        catalog: {
          code: { id: 'code', artifactSchema: 2 },
        },
      }),
    ).rejects.toThrow('must declare artifact schema 3');
  });

  it('refreshes the shared capability mirror from its durable service', async () => {
    const repo = await initRepository('playbook-effects-refresh-');
    const baseline = await observeGitRepository(repo);
    const transferred = assertPlaybookEffectLedger({
      schemaVersion: 1,
      revision: 1,
      boundaries: [
        {
          sequence: 1,
          boundaryId: '30000000-0000-4000-8000-000000000003',
          attemptId: '60000000-0000-4000-8000-000000000006',
          attemptNumber: 1,
          playbookId: 'code',
          runtimeSessionId: '40000000-0000-4000-8000-000000000004',
          turnId: 1,
          callId: 'coder:1',
          roleId: 'coder',
          sourceStateId: 'code.coder',
          sourceOutcomeSchema: { type: 'object' },
          dispositions: ['unchanged'],
          canonicalWorktree: {
            worktree: baseline.worktree,
            gitDir: baseline.gitDir,
          },
          baseline,
          correctionBudget: { limit: 1, spent: false },
        },
      ],
      logicalOperations: [],
    });
    let rawMirror = emptyPlaybookEffectLedger();
    let durableMirror = rawMirror;
    const refresh = vi.fn(async () => {
      rawMirror = durableMirror;
      return rawMirror;
    });
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: repo,
      catalog: {
        code: {
          id: 'code',
          artifactSchema: 3,
          requiredRoleIds: ['coder'],
          concurrentRoleSets: [],
        },
      },
      sessionId: '10000000-0000-4000-8000-000000000001',
      sessionLease: {
        sessionId: '10000000-0000-4000-8000-000000000001',
        ownerToken: '20000000-0000-4000-8000-000000000002',
        assertOwner: async () => undefined,
      },
      createWriteAhead: () => ({
        snapshot: () => rawMirror,
        writeAhead: async () => rawMirror,
        refresh,
      }),
    });

    expect(capabilities.code.effectLedger.snapshot()).toEqual(
      emptyPlaybookEffectLedger(),
    );
    durableMirror = transferred;
    await expect(
      refreshRepositoryEffectCapabilities(capabilities),
    ).resolves.toEqual(transferred);
    expect(refresh).toHaveBeenCalledOnce();
    expect(capabilities.code.effectLedger.snapshot()).toEqual(transferred);
  });

  it.runIf(process.platform !== 'win32')(
    'recovers a child process boundary before source-state restoration',
    async () => {
      const repo = await initRepository('playbook-effects-recovery-');
      const ledgerDir = await mkdtemp(join(tmpdir(), 'playbook-effect-ledger-'));
      tempDirs.push(ledgerDir);
      const ledgerPath = join(ledgerDir, 'ledger.json');
      await writeFile(
        ledgerPath,
        `${JSON.stringify(emptyPlaybookEffectLedger())}\n`,
        'utf8',
      );
      const moduleUrl = new URL(
        './bin/repository-effects.js',
        import.meta.url,
      ).href;
      const source = `
        import { readFileSync, renameSync, writeFileSync } from 'node:fs';
        import { join } from 'node:path';
        import { createRepositoryEffectCapabilities } from ${JSON.stringify(moduleUrl)};

        const ledgerPath = ${JSON.stringify(ledgerPath)};
        const readLedger = () => JSON.parse(readFileSync(ledgerPath, 'utf8'));
        const ledgerService = {
          snapshot: readLedger,
          writeAhead: async (_authority, commands) => {
            const ledger = readLedger();
            let boundaries = [...ledger.boundaries];
            for (const command of commands) {
              if (command.kind === 'start-boundaries') {
                for (const seed of command.boundaries) {
                  boundaries.push({
                    sequence: boundaries.length + 1,
                    ...seed,
                    attemptId: '60000000-0000-4000-8000-000000000001',
                    attemptNumber: 1,
                  });
                }
                continue;
              }
              if (command.kind === 'replace-boundaries') {
                for (const replacement of command.replacements) {
                  const index = boundaries.findIndex(
                    (boundary) => boundary.boundaryId === replacement.expected.boundaryId,
                  );
                  if (
                    index < 0 ||
                    JSON.stringify(boundaries[index]) !== JSON.stringify(replacement.expected)
                  ) throw new Error('child ledger replacement is stale');
                  boundaries[index] = replacement.next;
                }
                continue;
              }
              throw new Error('unsupported child ledger command');
            }
            const next = {
              ...ledger,
              revision: ledger.revision + 1,
              boundaries,
            };
            const stagePath = ledgerPath + '.' + process.pid + '.stage';
            writeFileSync(stagePath, JSON.stringify(next) + '\\n', {
              encoding: 'utf8',
              mode: 0o600,
            });
            renameSync(stagePath, ledgerPath);
            return next;
          },
        };
        const catalog = {
          code: {
            id: 'code',
            artifactSchema: 3,
            requiredRoleIds: ['coder'],
            concurrentRoleSets: [],
          },
        };
        const capabilities = await createRepositoryEffectCapabilities({
          cwd: ${JSON.stringify(repo)},
          catalog,
          sessionId: '10000000-0000-4000-8000-000000000001',
          sessionLease: {
            sessionId: '10000000-0000-4000-8000-000000000001',
            ownerToken: '20000000-0000-4000-8000-000000000002',
            assertOwner: async () => undefined,
          },
          createWriteAhead: () => ledgerService,
        });
        const keepAlive = setInterval(() => undefined, 1_000);
        await capabilities.code.repository.runExclusive({
          effectBoundary: {
            boundaryId: '30000000-0000-4000-8000-000000000003',
            runtimeSessionId: '40000000-0000-4000-8000-000000000004',
            turnId: 1,
            callId: 'coder:1',
            roleId: 'coder',
            sourceStateId: 'code.coder',
            sourceOutcomeSchema: { type: 'object' },
            dispositions: ['unchanged'],
            correctionBudget: { limit: 1, spent: false },
          },
          operation: async () => {
            writeFileSync(join(${JSON.stringify(repo)}, 'child-effect.txt'), 'effect\\n', 'utf8');
            process.stdout.write('effect-written\\n');
            await new Promise(() => undefined);
          },
        });
        clearInterval(keepAlive);
      `;
      const child = spawn(
        process.execPath,
        ['--input-type=module', '--eval', source],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      childProcesses.add(child);
      let childStderr = '';
      child.stderr?.on('data', (chunk) => {
        childStderr += chunk.toString();
      });
      try {
        await expect(waitForLine(child)).resolves.toBe('effect-written');
      } catch (error) {
        throw new Error(`boundary child failed: ${childStderr}`, {
          cause: error,
        });
      }

      const started = assertPlaybookEffectLedger(
        JSON.parse(await readFile(ledgerPath, 'utf8')),
      );
      expect(started).toMatchObject({
        revision: 1,
        boundaries: [
          {
            boundaryId: '30000000-0000-4000-8000-000000000003',
            baseline: { projection: {} },
          },
        ],
      });
      expect(started.boundaries[0]).not.toHaveProperty('physicalReceipt');
      const identity = await resolveCanonicalGitWorktree(repo);
      const claimRoot = join(identity.gitDir, _internal.claimRootName);
      const childOwner = JSON.parse(
        await readFile(join(claimRoot, 'active', 'owner.json'), 'utf8'),
      );
      expect(childOwner.pid).toBe(child.pid);

      child.kill('SIGKILL');
      await waitForExit(child);
      childProcesses.delete(child);

      let sourceRestorationStarted = false;
      const ledgerService = fileBackedEffectLedgerService(ledgerPath, () => {
        if (sourceRestorationStarted) {
          throw new Error('receipt persistence followed source restoration');
        }
      });
      const catalog = {
        code: {
          id: 'code',
          artifactSchema: 3,
          requiredRoleIds: ['coder'],
          concurrentRoleSets: [],
        },
      };
      const capabilities = await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog,
        sessionId: '10000000-0000-4000-8000-000000000001',
        sessionLease: {
          sessionId: '10000000-0000-4000-8000-000000000001',
          ownerToken: '70000000-0000-4000-8000-000000000007',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => ledgerService,
      });
      const recovered = await recoverIncompleteRepositoryEffects({
        catalog,
        capabilities,
      });
      expect(sourceRestorationStarted).toBe(false);
      expect(recovered).toMatchObject({
        revision: 2,
        boundaries: [
          {
            boundaryId: '30000000-0000-4000-8000-000000000003',
            after: {
              projection: {
                'child-effect.txt': { kind: 'untracked' },
              },
            },
            physicalReceipt: {
              classification: 'concurrent-or-foreign-change',
            },
          },
        ],
      });
      expect(
        assertPlaybookEffectLedger(
          JSON.parse(await readFile(ledgerPath, 'utf8')),
        ),
      ).toEqual(recovered);
      const claimsAfterRecovery = await readdir(claimRoot);
      expect(claimsAfterRecovery).not.toContain('active');
      expect(claimsAfterRecovery).toContain(
        `retired-${childOwner.ownerToken}`,
      );
      expect(
        claimsAfterRecovery.filter((entry) => entry.startsWith('retired-')),
      ).toHaveLength(2);

      sourceRestorationStarted = true;
    },
  );

  it('recovers an incomplete cohort from one observation and one write', async () => {
    const repo = await initRepository('playbook-effects-cohort-recovery-');
    const baseline = await observeGitRepository(repo);
    const common = {
      attemptId: '60000000-0000-4000-8000-000000000006',
      attemptNumber: 1,
      playbookId: 'decide',
      runtimeSessionId: '40000000-0000-4000-8000-000000000004',
      turnId: 1,
      sourceOutcomeSchema: { type: 'object' },
      dispositions: ['unchanged'] as const,
      canonicalWorktree: {
        worktree: baseline.worktree,
        gitDir: baseline.gitDir,
      },
      baseline,
      correctionBudget: { limit: 1 as const, spent: false },
    };
    const initial = assertPlaybookEffectLedger({
      schemaVersion: 1,
      revision: 1,
      boundaries: [
        {
          ...common,
          sequence: 1,
          boundaryId: '30000000-0000-4000-8000-000000000003',
          callId: 'coder:1',
          roleId: 'coder',
          sourceStateId: 'decide.coder',
          cohortId: '70000000-0000-4000-8000-000000000007',
        },
        {
          ...common,
          sequence: 2,
          boundaryId: '50000000-0000-4000-8000-000000000005',
          callId: 'reviewer:1',
          roleId: 'reviewer',
          sourceStateId: 'decide.reviewer',
          cohortId: '70000000-0000-4000-8000-000000000007',
        },
        {
          ...common,
          sequence: 3,
          boundaryId: '80000000-0000-4000-8000-000000000008',
          callId: 'coder:2',
          roleId: 'coder',
          sourceStateId: 'decide.coder',
          cohortId: '90000000-0000-4000-8000-000000000009',
        },
        {
          ...common,
          sequence: 4,
          boundaryId: 'a0000000-0000-4000-8000-00000000000a',
          callId: 'reviewer:2',
          roleId: 'reviewer',
          sourceStateId: 'decide.reviewer',
          cohortId: '90000000-0000-4000-8000-000000000009',
        },
      ],
      logicalOperations: [],
    });
    const { service, writeAhead } = fakeEffectLedgerService(initial);
    const catalog = {
      decide: {
        id: 'decide',
        artifactSchema: 3,
        requiredRoleIds: ['coder', 'reviewer'],
        concurrentRoleSets: [['coder', 'reviewer']],
      },
    };
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: repo,
      catalog,
      sessionId: '10000000-0000-4000-8000-000000000001',
      sessionLease: {
        sessionId: '10000000-0000-4000-8000-000000000001',
        ownerToken: '20000000-0000-4000-8000-000000000002',
        assertOwner: async () => undefined,
      },
      createWriteAhead: () => service,
    });
    await writeFile(join(repo, 'foreign-effect.txt'), 'effect\n', 'utf8');

    const recovered = await recoverIncompleteRepositoryEffects({
      catalog,
      capabilities,
    });

    expect(recovered.revision).toBe(3);
    expect(
      recovered.boundaries.map(
        (boundary) => boundary.physicalReceipt?.classification,
      ),
    ).toEqual([
      'observation-ambiguous',
      'observation-ambiguous',
      'observation-ambiguous',
      'observation-ambiguous',
    ]);
    expect(recovered.boundaries[0]!.after).toEqual(
      recovered.boundaries[1]!.after,
    );
    expect(recovered.boundaries[2]!.after).toEqual(
      recovered.boundaries[3]!.after,
    );
    expect(writeAhead).toHaveBeenCalledTimes(2);
    for (const call of writeAhead.mock.calls) {
      expect(call[1]).toMatchObject([
        {
          kind: 'replace-boundaries',
          replacements: [{}, {}],
        },
      ]);
    }
  });

  it.each(['exclusive', 'deferred'] as const)(
    'rebases %s completion on an in-callback correction-budget spend',
    async (mode) => {
      const repo = await initRepository('playbook-effects-correction-spend-');
      const backing = fakeEffectLedgerService();
      const sessionId = '10000000-0000-4000-8000-000000000001';
      const runtimeSessionId = '40000000-0000-4000-8000-000000000004';
      const operationId = '50000000-0000-4000-8000-000000000005';
      const capability = (
        await createRepositoryEffectCapabilities({
          cwd: repo,
          catalog: {
            code: {
              id: 'code',
              artifactSchema: 3,
              requiredRoleIds: ['coder'],
              concurrentRoleSets: [],
            },
          },
          sessionId,
          sessionLease: {
            sessionId,
            ownerToken: '20000000-0000-4000-8000-000000000002',
            assertOwner: async () => undefined,
          },
          createWriteAhead: () => backing.service,
        })
      ).code;
      const effectBoundary = (
        boundaryId: string,
        turnId: number,
        dispositions: string[],
      ) => ({
        boundaryId,
        runtimeSessionId,
        turnId,
        callId: `coder:${turnId}`,
        roleId: 'coder',
        sourceStateId: 'code.coder',
        sourceOutcomeSchema: { done: {}, needsBossReply: {} },
        dispositions,
        correctionBudget: { limit: 1, spent: false },
      });

      if (mode === 'deferred') {
        await capability.repository.runExclusive({
          effectBoundary: effectBoundary(
            '30000000-0000-4000-8000-000000000003',
            1,
            ['deferred', 'one-descendant-commit'],
          ),
          operation: async () => 'Which file?',
          completeEffectBoundary: ({ operation }: any) => ({
            finalText: operation.value,
            semanticCandidate: { guard: 'needsBossReply' },
            deferred: {
              operationId,
              pendingQuestion: {
                questionId: 'code.coder',
                asker: { kind: 'role', roleId: 'coder' },
                question: operation.value,
              },
              playerContinuation: 'thread-1',
            },
          }),
        });
      }

      const targetBoundary = effectBoundary(
        '60000000-0000-4000-8000-000000000006',
        mode === 'exclusive' ? 1 : 2,
        mode === 'exclusive'
          ? ['unchanged']
          : ['deferred', 'one-descendant-commit'],
      );
      const completeEffectBoundary = async ({
        boundary,
        operation,
        outcomeReceipt,
        receipt,
      }: any) => {
        expect(receipt.classification).toBe('unchanged');
        expect(outcomeReceipt).toEqual(receipt);
        await capability.effectLedger.writeAhead([
          {
            kind: 'replace-boundaries',
            replacements: [
              {
                expected: boundary,
                next: {
                  ...boundary,
                  correctionBudget: { limit: 1, spent: true },
                },
              },
            ],
          },
        ]);
        return {
          finalText: operation.value,
          semanticCandidate: { guard: 'done' },
        };
      };
      const result: any =
        mode === 'exclusive'
          ? await capability.repository.runExclusive({
              effectBoundary: targetBoundary,
              operation: async () => 'Finished.',
              completeEffectBoundary,
            })
          : await capability.repository.runDeferred({
              mode: 'continue',
              operationId,
              effectBoundary: targetBoundary,
              operation: async ({ playerContinuation }: any) => {
                expect(playerContinuation).toBe('thread-1');
                return 'Finished.';
              },
              completeEffectBoundary,
            });

      expect(result.effectLedger.boundaries.at(-1)).toMatchObject({
        boundaryId: targetBoundary.boundaryId,
        correctionBudget: { limit: 1, spent: true },
        finalText: 'Finished.',
        semanticCandidate: { guard: 'done' },
        physicalReceipt: { classification: 'unchanged' },
      });
      const nextClaim = await createRepositoryEffectCoordinator().acquire(repo);
      await nextClaim.release();
    },
  );

  it('keeps a live claim quarantined when completion mapping fails after a durable correction spend', async () => {
    const repo = await initRepository('playbook-effects-spent-mapper-failure-');
    const backing = fakeEffectLedgerService();
    const sessionId = '10000000-0000-4000-8000-000000000001';
    const catalog = {
      code: {
        id: 'code',
        artifactSchema: 3,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
      },
    };
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: repo,
      catalog,
      sessionId,
      sessionLease: {
        sessionId,
        ownerToken: '20000000-0000-4000-8000-000000000002',
        assertOwner: async () => undefined,
      },
      createWriteAhead: () => backing.service,
    });
    const capability = capabilities.code;

    await expect(
      capability.repository.runExclusive({
        effectBoundary: {
          boundaryId: '30000000-0000-4000-8000-000000000003',
          runtimeSessionId: '40000000-0000-4000-8000-000000000004',
          turnId: 1,
          callId: 'coder:1',
          roleId: 'coder',
          sourceStateId: 'code.coder',
          sourceOutcomeSchema: { done: {} },
          dispositions: ['unchanged'],
          correctionBudget: { limit: 1, spent: false },
        },
        operation: async () => 'Finished.',
        completeEffectBoundary: async ({ boundary, operation, receipt }: any) => {
          await capability.effectLedger.writeAhead([
            {
              kind: 'replace-boundaries',
              replacements: [
                {
                  expected: boundary,
                  next: {
                    ...boundary,
                    ...(receipt.after === undefined
                      ? {}
                      : { after: receipt.after }),
                    physicalReceipt: receipt,
                    finalText: operation.value,
                    correctionBudget: { limit: 1, spent: true },
                  },
                },
              ],
            },
          ]);
          throw new Error('completion mapping failed after correction spend');
        },
      }),
    ).rejects.toThrow('completion mapping failed after correction spend');
    expect(capability.effectLedger.snapshot().boundaries[0]).toMatchObject({
      finalText: 'Finished.',
      physicalReceipt: { classification: 'unchanged' },
      correctionBudget: { limit: 1, spent: true },
    });
    const writesBeforeRecovery = backing.writeAhead.mock.calls.length;

    await expect(
      recoverIncompleteRepositoryEffects({ catalog, capabilities }),
    ).rejects.toThrow(
      /live post-operation repository claim has no exact completion batch/,
    );
    expect(backing.writeAhead).toHaveBeenCalledTimes(writesBeforeRecovery);
    const identity = await resolveCanonicalGitWorktree(repo);
    expect(
      await readdir(join(identity.gitDir, _internal.claimRootName)),
    ).toContain('active');
  });

  it('retires an acknowledged ordered completion batch without replaying it', async () => {
    const repo = await initRepository('playbook-effects-acknowledged-batch-');
    const identity = await resolveCanonicalGitWorktree(repo);
    const claimRoot = join(identity.gitDir, _internal.claimRootName);
    const backing = fakeEffectLedgerService();
    const sessionId = '10000000-0000-4000-8000-000000000001';
    const catalog = {
      code: {
        id: 'code',
        artifactSchema: 3,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
      },
    };
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: repo,
      catalog,
      sessionId,
      sessionLease: {
        sessionId,
        ownerToken: '20000000-0000-4000-8000-000000000002',
        assertOwner: async () => undefined,
      },
      createWriteAhead: () => backing.service,
    });
    const capability = capabilities.code;
    let retirementCollision: string | undefined;

    await expect(
      capability.repository.runExclusive({
        effectBoundary: {
          boundaryId: '30000000-0000-4000-8000-000000000003',
          runtimeSessionId: '40000000-0000-4000-8000-000000000004',
          turnId: 1,
          callId: 'coder:1',
          roleId: 'coder',
          sourceStateId: 'code.coder',
          sourceOutcomeSchema: { done: {} },
          dispositions: ['unchanged'],
          correctionBudget: { limit: 1, spent: false },
        },
        operation: async () => 'Finished.',
        completeEffectBoundary: async ({
          boundary,
          operation,
          receipt,
          check,
        }: any) => {
          const physicalCompletion = {
            ...boundary,
            ...(receipt.after === undefined ? {} : { after: receipt.after }),
            physicalReceipt: receipt,
            finalText: operation.value,
            check,
          };
          const owner = JSON.parse(
            await readFile(join(claimRoot, 'active', 'owner.json'), 'utf8'),
          );
          retirementCollision = join(
            claimRoot,
            `retired-${owner.ownerToken}`,
          );
          await mkdir(retirementCollision, { mode: 0o700 });
          await writeFile(join(retirementCollision, 'occupied'), 'occupied\n');
          return {
            finalText: operation.value,
            commands: [
              {
                kind: 'replace-boundaries',
                replacements: [
                  {
                    expected: physicalCompletion,
                    next: {
                      ...physicalCompletion,
                      semanticCandidate: { guard: 'done' },
                    },
                  },
                ],
              },
            ],
          };
        },
      }),
    ).rejects.toThrow('repository claim retirement target is occupied');
    expect(retirementCollision).toEqual(expect.any(String));
    expect(backing.writeAhead.mock.calls.at(-1)?.[1]).toMatchObject([
      { kind: 'replace-boundaries' },
      { kind: 'replace-boundaries' },
    ]);
    expect(capability.effectLedger.snapshot().boundaries[0]).toMatchObject({
      finalText: 'Finished.',
      semanticCandidate: { guard: 'done' },
      physicalReceipt: { classification: 'unchanged' },
    });
    const writesBeforeRecovery = backing.writeAhead.mock.calls.length;
    await rm(retirementCollision!, { recursive: true });

    const recovered = await recoverIncompleteRepositoryEffects({
      catalog,
      capabilities,
    });

    expect(recovered.boundaries[0]).toMatchObject({
      finalText: 'Finished.',
      semanticCandidate: { guard: 'done' },
      physicalReceipt: { classification: 'unchanged' },
    });
    expect(backing.writeAhead).toHaveBeenCalledTimes(writesBeforeRecovery);
    const nextClaim = await createRepositoryEffectCoordinator().acquire(repo);
    await nextClaim.release();
  });

  it.each([
    ['exclusive', 'before-storage'],
    ['exclusive', 'after-storage'],
    ['deferred', 'before-storage'],
    ['deferred', 'after-storage'],
  ] as const)(
    'exact-retries the %s completion after a correction spend and a %s failure before acknowledgement',
    async (mode, failurePoint) => {
      const repo = await initRepository('playbook-effects-correction-recovery-');
      const backing = fakeEffectLedgerService();
      let failFinalCompletion = true;
      let indeterminateCommands: any[] | undefined;
      const service = {
        snapshot: backing.service.snapshot,
        writeAhead: vi.fn(async (authority: unknown, commands: any[]) => {
          if (indeterminateCommands !== undefined) {
            expect(commands).toEqual(indeterminateCommands);
            indeterminateCommands = undefined;
            return backing.service.snapshot();
          }
          const completesSemanticEvidence = commands.some(
            (command) =>
              command.kind === 'replace-boundaries' &&
              command.replacements.some(
                ({ next }: any) => next.semanticCandidate?.guard === 'done',
              ),
          );
          if (failFinalCompletion && completesSemanticEvidence) {
            failFinalCompletion = false;
            if (failurePoint === 'after-storage') {
              await backing.service.writeAhead(authority, commands);
              indeterminateCommands = structuredClone(commands);
            }
            throw new Error(
              `semantic completion failed ${failurePoint} before acknowledgement`,
            );
          }
          return backing.service.writeAhead(authority, commands);
        }),
      };
      const sessionId = '10000000-0000-4000-8000-000000000001';
      const runtimeSessionId = '40000000-0000-4000-8000-000000000004';
      const operationId = '50000000-0000-4000-8000-000000000005';
      const catalog = {
        code: {
          id: 'code',
          artifactSchema: 3,
          requiredRoleIds: ['coder'],
          concurrentRoleSets: [],
        },
      };
      const capabilities = await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog,
        sessionId,
        sessionLease: {
          sessionId,
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => service,
      });
      const capability = capabilities.code;
      const effectBoundary = (
        boundaryId: string,
        turnId: number,
        dispositions: string[],
      ) => ({
        boundaryId,
        runtimeSessionId,
        turnId,
        callId: `coder:${turnId}`,
        roleId: 'coder',
        sourceStateId: 'code.coder',
        sourceOutcomeSchema: { done: {}, needsBossReply: {} },
        dispositions,
        correctionBudget: { limit: 1, spent: false },
      });

      if (mode === 'deferred') {
        await capability.repository.runExclusive({
          effectBoundary: effectBoundary(
            '30000000-0000-4000-8000-000000000003',
            1,
            ['deferred', 'one-descendant-commit'],
          ),
          operation: async () => 'Which file?',
          completeEffectBoundary: ({ operation }: any) => ({
            finalText: operation.value,
            semanticCandidate: { guard: 'needsBossReply' },
            deferred: {
              operationId,
              pendingQuestion: {
                questionId: 'code.coder',
                asker: { kind: 'role', roleId: 'coder' },
                question: operation.value,
              },
              playerContinuation: 'thread-1',
            },
          }),
        });
      }

      const targetBoundary = effectBoundary(
        '60000000-0000-4000-8000-000000000006',
        mode === 'exclusive' ? 1 : 2,
        mode === 'exclusive'
          ? ['unchanged']
          : ['deferred', 'one-descendant-commit'],
      );
      const completeEffectBoundary = async ({
        boundary,
        operation,
        receipt,
      }: any) => {
        await capability.effectLedger.writeAhead([
          {
            kind: 'replace-boundaries',
            replacements: [
              {
                expected: boundary,
                next: {
                  ...boundary,
                  ...(receipt.after === undefined
                    ? {}
                    : { after: receipt.after }),
                  physicalReceipt: receipt,
                  finalText: operation.value,
                  semanticCandidate: { guard: 'invalid' },
                  correctionBudget: { limit: 1, spent: true },
                },
              },
            ],
          },
        ]);
        return {
          finalText: operation.value,
          semanticCandidate: { guard: 'done' },
        };
      };
      const run =
        mode === 'exclusive'
          ? capability.repository.runExclusive({
              effectBoundary: targetBoundary,
              operation: async () => 'Finished.',
              completeEffectBoundary,
            })
          : capability.repository.runDeferred({
              mode: 'continue',
              operationId,
              effectBoundary: targetBoundary,
              operation: async () => 'Finished.',
              completeEffectBoundary,
            });

      await expect(run).rejects.toThrow(
        `semantic completion failed ${failurePoint} before acknowledgement`,
      );
      const beforeRecovery = capability.effectLedger.snapshot();
      expect(beforeRecovery.boundaries.at(-1)).toMatchObject({
        boundaryId: targetBoundary.boundaryId,
        finalText: 'Finished.',
        physicalReceipt: { classification: 'unchanged' },
        correctionBudget: { limit: 1, spent: true },
        ...(failurePoint === 'before-storage'
          ? { semanticCandidate: { guard: 'invalid' } }
          : {
              semanticCandidate: { guard: 'done' },
              initialSemanticCandidate: { guard: 'invalid' },
            }),
      });
      const writesBeforeRecovery = service.writeAhead.mock.calls.length;

      const recovered = await recoverIncompleteRepositoryEffects({
        catalog,
        capabilities,
      });

      expect(recovered.boundaries.at(-1)).toMatchObject({
        boundaryId: targetBoundary.boundaryId,
        finalText: 'Finished.',
        semanticCandidate: { guard: 'done' },
        initialSemanticCandidate: { guard: 'invalid' },
        physicalReceipt: { classification: 'unchanged' },
        correctionBudget: { limit: 1, spent: true },
      });
      if (mode === 'deferred') {
        expect(recovered.logicalOperations[0]).toMatchObject({
          operationId,
          logicalReceipt: { classification: 'unchanged' },
        });
      }
      expect(service.writeAhead).toHaveBeenCalledTimes(
        writesBeforeRecovery + 1,
      );
      const nextClaim = await createRepositoryEffectCoordinator().acquire(repo);
      await nextClaim.release();
    },
  );

  it.each(['before', 'after'] as const)(
    'authoritatively recovers a live claim when completion fails %s acknowledgement',
    async (failurePoint) => {
      const repo = await initRepository('playbook-effects-live-recovery-');
      const backing = fakeEffectLedgerService();
      let failCompletion = true;
      let indeterminateCommands: any[] | undefined;
      const service = {
        snapshot: backing.service.snapshot,
        writeAhead: vi.fn(async (authority: unknown, commands: any[]) => {
          if (indeterminateCommands !== undefined) {
            expect(commands).toEqual(indeterminateCommands);
            indeterminateCommands = undefined;
            return backing.service.snapshot();
          }
          if (
            failCompletion &&
            commands[0]?.kind === 'replace-boundaries'
          ) {
            failCompletion = false;
            if (failurePoint === 'after') {
              await backing.service.writeAhead(authority, commands);
              indeterminateCommands = structuredClone(commands);
            }
            throw new Error(`completion failed ${failurePoint} acknowledgement`);
          }
          return backing.service.writeAhead(authority, commands);
        }),
      };
      const catalog = {
        code: {
          id: 'code',
          artifactSchema: 3,
          requiredRoleIds: ['coder'],
          concurrentRoleSets: [],
        },
      };
      const semanticCandidate = { guard: 'ok' };
      const operationId = '50000000-0000-4000-8000-000000000005';
      const capabilities = await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog,
        sessionId: '10000000-0000-4000-8000-000000000001',
        sessionLease: {
          sessionId: '10000000-0000-4000-8000-000000000001',
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => service,
      });

      await expect(
        capabilities.code.repository.runExclusive({
          effectBoundary: {
            boundaryId: '30000000-0000-4000-8000-000000000003',
            runtimeSessionId: '40000000-0000-4000-8000-000000000004',
            turnId: 1,
            callId: 'coder:1',
            roleId: 'coder',
            sourceStateId: 'code.coder',
            sourceOutcomeSchema: { type: 'object' },
            dispositions: ['unchanged'],
            correctionBudget: { limit: 1, spent: false },
          },
          operation: async () => {
            await writeFile(join(repo, 'effect.txt'), 'effect\n', 'utf8');
            return 'player output';
          },
          completeEffectBoundary: ({ boundary, operation }: any) => ({
            finalText: operation.value,
            semanticCandidate,
            logicalOperationId: operationId,
            commands: [
              {
                kind: 'append-logical-operations',
                operations: [
                  {
                    operationId,
                    playbookId: 'code',
                    runtimeSessionId: boundary.runtimeSessionId,
                    boundaryIds: [boundary.boundaryId],
                    originalBaseline: boundary.baseline,
                    checkpointRestorationEligible: false,
                  },
                ],
              },
            ],
          }),
        }),
      ).rejects.toThrow(`completion failed ${failurePoint} acknowledgement`);
      semanticCandidate.guard = 'mutated';
      const writesBeforeRecovery = service.writeAhead.mock.calls.length;

      const recovered = await recoverIncompleteRepositoryEffects({
        catalog,
        capabilities,
      });
      expect(recovered).toMatchObject({
        revision: 2,
        boundaries: [
          {
            finalText: 'player output',
            semanticCandidate: { guard: 'ok' },
            logicalOperationId: operationId,
            physicalReceipt: {
              classification: 'concurrent-or-foreign-change',
            },
          },
        ],
        logicalOperations: [
          {
            operationId,
            boundaryIds: ['30000000-0000-4000-8000-000000000003'],
          },
        ],
      });
      expect(service.writeAhead).toHaveBeenCalledTimes(writesBeforeRecovery + 1);
      const claim = await createRepositoryEffectCoordinator().acquire(repo);
      await claim.release();
    },
  );

  it.each(['exclusive', 'cohort'] as const)(
    'keeps a live %s claim quarantined when completion mapping cannot produce an exact batch',
    async (mode) => {
      const repo = await initRepository('playbook-effects-mapper-failure-');
      const backing = fakeEffectLedgerService();
      const operation = vi.fn(async ({ roleId }: { roleId?: string }) =>
        roleId ?? 'coder',
      );
      const completeEffectBoundary = vi.fn(() => {
        throw new Error('synthetic completion mapping failure');
      });
      const playbookId = mode === 'exclusive' ? 'code' : 'decide';
      const catalog = {
        [playbookId]: {
          id: playbookId,
          artifactSchema: 3,
          requiredRoleIds:
            mode === 'exclusive' ? ['coder'] : ['coder', 'reviewer'],
          concurrentRoleSets:
            mode === 'exclusive' ? [] : [['coder', 'reviewer']],
        },
      };
      const capabilities = await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog,
        sessionId: '10000000-0000-4000-8000-000000000001',
        sessionLease: {
          sessionId: '10000000-0000-4000-8000-000000000001',
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => backing.service,
      });
      const boundary = (roleId: string, boundaryId: string) => ({
        boundaryId,
        runtimeSessionId: '40000000-0000-4000-8000-000000000004',
        turnId: 1,
        callId: `${roleId}:1`,
        roleId,
        sourceStateId: `${playbookId}.${roleId}`,
        sourceOutcomeSchema: { type: 'object' },
        dispositions: ['unchanged'],
        correctionBudget: { limit: 1, spent: false },
      });

      const run =
        mode === 'exclusive'
          ? capabilities[playbookId].repository.runExclusive({
              effectBoundary: boundary(
                'coder',
                '30000000-0000-4000-8000-000000000003',
              ),
              operation,
              completeEffectBoundary,
            })
          : capabilities[playbookId].repository.runCohort({
              invocationId: 'proposal-pair',
              roleIds: ['coder', 'reviewer'],
              dispositionsByRole: {
                coder: ['unchanged'],
                reviewer: ['unchanged'],
              },
              effectBoundaries: {
                coder: boundary(
                  'coder',
                  '30000000-0000-4000-8000-000000000003',
                ),
                reviewer: boundary(
                  'reviewer',
                  '50000000-0000-4000-8000-000000000005',
                ),
              },
              operations: { coder: operation, reviewer: operation },
              completeEffectBoundary,
            });

      await expect(run).rejects.toThrow(/synthetic completion mapping failure/);
      expect(operation).toHaveBeenCalledTimes(mode === 'exclusive' ? 1 : 2);
      expect(backing.writeAhead).toHaveBeenCalledTimes(1);
      expect(
        backing.service.snapshot().boundaries.every(
          (saved) => saved.physicalReceipt === undefined,
        ),
      ).toBe(true);
      await expect(
        recoverIncompleteRepositoryEffects({ catalog, capabilities }),
      ).rejects.toThrow(
        /live post-operation repository claim has no exact completion batch/,
      );
      expect(operation).toHaveBeenCalledTimes(mode === 'exclusive' ? 1 : 2);
      expect(backing.writeAhead).toHaveBeenCalledTimes(1);

      const identity = await resolveCanonicalGitWorktree(repo);
      const claimNames = await readdir(
        join(identity.gitDir, _internal.claimRootName),
      );
      expect(claimNames).toContain('active');
      expect(claimNames.some((name) => name.startsWith('retired-'))).toBe(false);
    },
  );

  it('awaits every cohort completion mapper before quarantining one mapper failure', async () => {
    const repo = await initRepository('playbook-effects-cohort-mapper-join-');
    const backing = fakeEffectLedgerService();
    const sessionId = '10000000-0000-4000-8000-000000000001';
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: repo,
      catalog: {
        decide: {
          id: 'decide',
          artifactSchema: 3,
          requiredRoleIds: ['coder', 'reviewer'],
          concurrentRoleSets: [['coder', 'reviewer']],
        },
      },
      sessionId,
      sessionLease: {
        sessionId,
        ownerToken: '20000000-0000-4000-8000-000000000002',
        assertOwner: async () => undefined,
      },
      createWriteAhead: () => backing.service,
    });
    const capability = capabilities.decide;
    const reviewerEntered = deferred();
    const releaseReviewer = deferred();
    const correctiveJudge = vi.fn();
    const completionSettled = vi.fn();
    const boundary = (roleId: string, boundaryId: string) => ({
      boundaryId,
      runtimeSessionId: '40000000-0000-4000-8000-000000000004',
      turnId: 1,
      callId: `${roleId}:1`,
      roleId,
      sourceStateId: `decide.${roleId}`,
      sourceOutcomeSchema: { type: 'object' },
      dispositions: ['unchanged'],
      correctionBudget: { limit: 1, spent: false },
    });
    const run = capability.repository.runCohort({
      invocationId: 'proposal-pair',
      roleIds: ['coder', 'reviewer'],
      dispositionsByRole: {
        coder: ['unchanged'],
        reviewer: ['unchanged'],
      },
      effectBoundaries: {
        coder: boundary(
          'coder',
          '30000000-0000-4000-8000-000000000003',
        ),
        reviewer: boundary(
          'reviewer',
          '50000000-0000-4000-8000-000000000005',
        ),
      },
      operations: {
        coder: async () => 'coder output',
        reviewer: async () => 'reviewer output',
      },
      completeEffectBoundary: async ({
        boundary: started,
        roleId,
      }: any) => {
        if (roleId === 'coder') {
          throw new Error('coder completion mapping failed');
        }
        reviewerEntered.resolve();
        await releaseReviewer.promise;
        await capability.effectLedger.writeAhead([
          {
            kind: 'replace-boundaries',
            replacements: [
              {
                expected: started,
                next: {
                  ...started,
                  correctionBudget: { limit: 1, spent: true },
                },
              },
            ],
          },
        ]);
        correctiveJudge();
        return {
          finalText: 'reviewer output',
          semanticCandidate: { guard: 'complete' },
        };
      },
    });
    void run.then(
      () => completionSettled('fulfilled'),
      () => completionSettled('rejected'),
    );

    await reviewerEntered.promise;
    await new Promise((resolve) => setImmediate(resolve));
    expect(completionSettled).not.toHaveBeenCalled();
    expect(correctiveJudge).not.toHaveBeenCalled();
    releaseReviewer.resolve();

    await expect(run).rejects.toThrow('coder completion mapping failed');
    expect(completionSettled).toHaveBeenCalledWith('rejected');
    expect(correctiveJudge).toHaveBeenCalledOnce();
    expect(capability.effectLedger.snapshot().boundaries[1]).toMatchObject({
      roleId: 'reviewer',
      correctionBudget: { limit: 1, spent: true },
    });
    const writesAtSettlement = backing.writeAhead.mock.calls.length;
    await new Promise((resolve) => setImmediate(resolve));
    expect(backing.writeAhead).toHaveBeenCalledTimes(writesAtSettlement);
    expect(correctiveJudge).toHaveBeenCalledOnce();
  });

  it.each(['before', 'after'] as const)(
    'resolves an indeterminate boundary start %s acknowledgement without player work',
    async (failurePoint) => {
      const repo = await initRepository('playbook-effects-start-recovery-');
      const backing = fakeEffectLedgerService();
      let failStart = true;
      const service = {
        snapshot: backing.service.snapshot,
        writeAhead: vi.fn(async (authority: unknown, commands: any[]) => {
          if (failStart && commands[0]?.kind === 'start-boundaries') {
            failStart = false;
            if (failurePoint === 'after') {
              await backing.service.writeAhead(authority, commands);
            }
            throw new Error(`start failed ${failurePoint} acknowledgement`);
          }
          return backing.service.writeAhead(authority, commands);
        }),
      };
      const catalog = {
        code: {
          id: 'code',
          artifactSchema: 3,
          requiredRoleIds: ['coder'],
          concurrentRoleSets: [],
        },
      };
      const capabilities = await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog,
        sessionId: '10000000-0000-4000-8000-000000000001',
        sessionLease: {
          sessionId: '10000000-0000-4000-8000-000000000001',
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => service,
      });
      const operation = vi.fn(async () => 'must not run');

      await expect(
        capabilities.code.repository.runExclusive({
          effectBoundary: {
            boundaryId: '30000000-0000-4000-8000-000000000003',
            runtimeSessionId: '40000000-0000-4000-8000-000000000004',
            turnId: 1,
            callId: 'coder:1',
            roleId: 'coder',
            sourceStateId: 'code.coder',
            sourceOutcomeSchema: { type: 'object' },
            dispositions: ['unchanged'],
            correctionBudget: { limit: 1, spent: false },
          },
          operation,
        }),
      ).rejects.toThrow(`start failed ${failurePoint} acknowledgement`);
      expect(operation).not.toHaveBeenCalled();

      const recovered = await recoverIncompleteRepositoryEffects({
        catalog,
        capabilities,
      });
      expect(recovered).toMatchObject({
        revision: 2,
        boundaries: [
          { physicalReceipt: { classification: 'unchanged' } },
        ],
      });
      expect(operation).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])('gates shared-host recovery on portable validation (%s)', async (continuable) => {
    const repo = await initRepository('playbook-effects-host-recovery-');
    const baseline = await observeGitRepository(repo);
    const initial = assertPlaybookEffectLedger({
      schemaVersion: 1,
      revision: 1,
      boundaries: [
        {
          sequence: 1,
          boundaryId: '30000000-0000-4000-8000-000000000003',
          attemptId: '60000000-0000-4000-8000-000000000006',
          attemptNumber: 1,
          playbookId: 'code',
          runtimeSessionId: '40000000-0000-4000-8000-000000000004',
          turnId: 1,
          callId: 'coder:1',
          roleId: 'coder',
          sourceStateId: 'code.coder',
          sourceOutcomeSchema: { type: 'object' },
          dispositions: ['unchanged'],
          canonicalWorktree: {
            worktree: baseline.worktree,
            gitDir: baseline.gitDir,
          },
          baseline,
          correctionBudget: { limit: 1, spent: false },
        },
      ],
      logicalOperations: [],
    });
    const { service, writeAhead } = fakeEffectLedgerService(initial);
    const catalog = {
      code: {
        id: 'code',
        artifactSchema: 3,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
      },
    };
    const config = { catalog };
    const assertContinuable = vi.fn(async () => {
      if (!continuable) throw new Error('portable checkpoint rejected');
    });
    const createEffectLedgerWriteAhead = vi.fn(() => service);
    const createHostRuntime = vi.fn();
    const loadModule = vi.fn();

    await expect(
      createCaptainSessionHost({
        config,
        sessionId: '10000000-0000-4000-8000-000000000001',
        cwd: repo,
        sessionLease: {
          sessionId: '10000000-0000-4000-8000-000000000001',
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
          assertContinuable,
        },
        loadModule,
        observers: [],
        createHostRuntime,
        createEffectLedgerWriteAhead,
        restoreSnapshot: { effectLedger: initial },
      } as any),
    ).rejects.toThrow(
      continuable
        ? /effect ledger requires reconciliation before source-state restoration/
        : 'portable checkpoint rejected',
    );
    expect(assertContinuable).toHaveBeenCalledExactlyOnceWith({ cwd: repo, executionProjection: config });
    if (continuable) {
      expect(assertContinuable.mock.invocationCallOrder[0]).toBeLessThan(
        createEffectLedgerWriteAhead.mock.invocationCallOrder[0],
      );
      expect(service.snapshot().boundaries[0]).toHaveProperty(
        'physicalReceipt.classification',
        'unchanged',
      );
    } else {
      expect(createEffectLedgerWriteAhead).not.toHaveBeenCalled();
      expect(writeAhead).not.toHaveBeenCalled();
      expect(service.snapshot()).toEqual(initial);
    }
    expect(loadModule).not.toHaveBeenCalled();
    expect(createHostRuntime).not.toHaveBeenCalled();
  });

  it('rejects a stored worktree outside current host authority before claiming it', async () => {
    const authorityRepo = await initRepository('playbook-effects-authority-');
    const foreignRepo = await initRepository('playbook-effects-foreign-');
    const baseline = await observeGitRepository(foreignRepo);
    const initial = assertPlaybookEffectLedger({
      schemaVersion: 1,
      revision: 1,
      boundaries: [
        {
          sequence: 1,
          boundaryId: '30000000-0000-4000-8000-000000000003',
          attemptId: '60000000-0000-4000-8000-000000000006',
          attemptNumber: 1,
          playbookId: 'code',
          runtimeSessionId: '40000000-0000-4000-8000-000000000004',
          turnId: 1,
          callId: 'coder:1',
          roleId: 'coder',
          sourceStateId: 'code.coder',
          sourceOutcomeSchema: { type: 'object' },
          dispositions: ['unchanged'],
          canonicalWorktree: {
            worktree: baseline.worktree,
            gitDir: baseline.gitDir,
          },
          baseline,
          correctionBudget: { limit: 1, spent: false },
        },
      ],
      logicalOperations: [],
    });
    const { service, writeAhead } = fakeEffectLedgerService(initial);
    const catalog = {
      code: {
        id: 'code',
        artifactSchema: 3,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
      },
    };
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: authorityRepo,
      catalog,
      sessionId: '10000000-0000-4000-8000-000000000001',
      sessionLease: {
        sessionId: '10000000-0000-4000-8000-000000000001',
        ownerToken: '20000000-0000-4000-8000-000000000002',
        assertOwner: async () => undefined,
      },
      createWriteAhead: () => service,
    });

    await expect(
      recoverIncompleteRepositoryEffects({ catalog, capabilities }),
    ).rejects.toThrow(/does not match current host authority/);
    expect(writeAhead).not.toHaveBeenCalled();
    await expect(
      lstat(join(baseline.gitDir, _internal.claimRootName)),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('assembles immutable artifact-bound facilities from the active lease', async () => {
    const repo = await initRepository();
    const authorityOrder: string[] = [];
    const assertOwner = vi.fn(async () => {
      authorityOrder.push('lease');
    });
    const sessionLease = Object.freeze({
      sessionId: '10000000-0000-4000-8000-000000000001',
      ownerToken: '20000000-0000-4000-8000-000000000002',
      assertOwner,
    });
    const { service: ledgerService, writeAhead } =
      fakeEffectLedgerService();
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: repo,
      catalog: {
        decide: {
          id: 'decide',
          artifactSchema: 3,
          requiredRoleIds: ['coder', 'reviewer'],
          concurrentRoleSets: [['coder', 'reviewer']],
        },
      },
      sessionId: sessionLease.sessionId,
      sessionLease,
      createWriteAhead: () => {
        authorityOrder.push('writer');
        return ledgerService;
      },
    });
    const capability = capabilities.decide;

    expect(assertOwner).toHaveBeenCalledTimes(2);
    expect(authorityOrder).toEqual(['lease', 'writer', 'lease']);
    expect(Object.keys(capabilities)).toEqual(['decide']);
    expect(capability.authority).toMatchObject({
      playbookId: 'decide',
      artifactSchema: 3,
      cwd: repo,
      sessionId: sessionLease.sessionId,
      leaseOwnerToken: sessionLease.ownerToken,
      requiredRoleIds: ['coder', 'reviewer'],
      concurrentRoleSets: [['coder', 'reviewer']],
    });
    expect(capability.repository.identity).toBe(
      capability.authority.canonicalWorktree,
    );
    expect(Object.isFrozen(capability)).toBe(true);
    expect(Object.isFrozen(capability.authority.concurrentRoleSets[0])).toBe(
      true,
    );

    const observation = await capability.repository.observe();
    expect(observation.worktree).toBe(
      capability.authority.canonicalWorktree.worktree,
    );
    const cohort = await capability.repository.runCohort({
      invocationId: 'decide-proposal',
      roleIds: ['coder', 'reviewer'],
      dispositionsByRole: {
        coder: ['unchanged'],
        reviewer: ['unchanged'],
      },
      operations: {
        coder: async () => 'coder',
        reviewer: async () => 'reviewer',
      },
      effectBoundaries: {
        coder: {
          boundaryId: '30000000-0000-4000-8000-000000000003',
          runtimeSessionId: '40000000-0000-4000-8000-000000000004',
          turnId: 1,
          callId: 'coder:1',
          roleId: 'coder',
          sourceStateId: 'decide.coder',
          sourceOutcomeSchema: { type: 'object' },
          dispositions: ['unchanged'],
          correctionBudget: { limit: 1, spent: false },
        },
        reviewer: {
          boundaryId: '50000000-0000-4000-8000-000000000005',
          runtimeSessionId: '40000000-0000-4000-8000-000000000004',
          turnId: 1,
          callId: 'reviewer:1',
          roleId: 'reviewer',
          sourceStateId: 'decide.reviewer',
          sourceOutcomeSchema: { type: 'object' },
          dispositions: ['unchanged'],
          correctionBudget: { limit: 1, spent: false },
        },
      },
      completeEffectBoundary: ({ operation, roleId }: any) => ({
        finalText: operation.value,
        semanticCandidate: { roleId },
      }),
    });
    expect(cohort.receipts.coder.classification).toBe('unchanged');
    expect(cohort.receipts.reviewer).toStrictEqual(cohort.receipts.coder);
    expect(cohort.receipts.coder).toStrictEqual(
      cohort.effectLedger.boundaries[0]?.physicalReceipt,
    );
    expect(cohort.receipts.reviewer).toStrictEqual(
      cohort.effectLedger.boundaries[1]?.physicalReceipt,
    );
    await expect(
      capability.repository.runCohort({
        cwd: repo,
        concurrentRoleSets: [],
      }),
    ).rejects.toThrow(/cannot override host-owned cwd/);

    expect(capability.effectLedger.snapshot()).toEqual(cohort.effectLedger);
    expect(cohort.effectLedger).toMatchObject({
      schemaVersion: 1,
      revision: 2,
      boundaries: [
        {
          roleId: 'coder',
          finalText: 'coder',
          semanticCandidate: { roleId: 'coder' },
          physicalReceipt: { classification: 'unchanged' },
        },
        {
          roleId: 'reviewer',
          finalText: 'reviewer',
          semanticCandidate: { roleId: 'reviewer' },
          physicalReceipt: { classification: 'unchanged' },
        },
      ],
    });
    expect(writeAhead).toHaveBeenCalledTimes(2);
    expect(writeAhead.mock.calls.map(([, commands]) => commands[0].kind)).toEqual(
      ['start-boundaries', 'replace-boundaries'],
    );
    for (const [authority] of writeAhead.mock.calls) {
      expect(authority).toBe(capability.authority);
    }
  });

  it('assembles over a directory that is not a repository and governs its own git init', async () => {
    const prospective = await mkdtemp(
      join(tmpdir(), 'playbook-effects-prospective-'),
    );
    tempDirs.push(prospective);
    const worktree = await realpath(prospective);
    const identity = { worktree, gitDir: join(worktree, '.git') };
    const backing = fakeEffectLedgerService();
    const runtimeSessionId = '40000000-0000-4000-8000-000000000004';
    const capability = (
      await createRepositoryEffectCapabilities({
        cwd: prospective,
        catalog: {
          code: {
            id: 'code',
            artifactSchema: 3,
            requiredRoleIds: ['coder'],
            concurrentRoleSets: [],
          },
        },
        sessionId: '10000000-0000-4000-8000-000000000001',
        sessionLease: {
          sessionId: '10000000-0000-4000-8000-000000000001',
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => backing.service,
      })
    ).code;

    expect(capability.repository.identity).toEqual(identity);
    expect(capability.authority.canonicalWorktree).toEqual(identity);
    expect(await capability.repository.observe()).toMatchObject({
      ...identity,
      head: '0'.repeat(40),
      projection: {},
    });

    const runStep = (
      boundaryId: string,
      turnId: number,
      dispositions: string[],
      operation: () => Promise<string>,
    ): Promise<any> =>
      capability.repository.runExclusive({
        effectBoundary: {
          boundaryId,
          runtimeSessionId,
          turnId,
          callId: `coder:${turnId}`,
          roleId: 'coder',
          sourceStateId: 'code.coder',
          sourceOutcomeSchema: { done: {} },
          dispositions,
          correctionBudget: { limit: 1, spent: false },
        },
        operation,
        completeEffectBoundary: ({ operation: settled }: any) => ({
          finalText: settled.value,
          semanticCandidate: { guard: 'done' },
        }),
      });

    // The workflow's own agent-free setup step initializes the repository.
    const initialized = await runStep(
      '30000000-0000-4000-8000-000000000003',
      1,
      ['unchanged'],
      async () => {
        await git(prospective, 'init', '--quiet');
        await git(prospective, 'config', 'user.name', 'Repository Effect Test');
        await git(
          prospective,
          'config',
          'user.email',
          'effects@example.invalid',
        );
        return 'initialized';
      },
    );
    expect(initialized.receipt.classification).toBe('unchanged');
    expect(initialized.receipt.baseline.head).toBe('0'.repeat(40));

    const committed = await runStep(
      '50000000-0000-4000-8000-000000000005',
      2,
      ['one-descendant-commit'],
      async () => {
        await writeFile(join(prospective, 'first.txt'), 'first\n', 'utf8');
        await git(prospective, 'add', '--all');
        await git(prospective, 'commit', '--quiet', '-m', 'root');
        return 'committed';
      },
    );
    const rootCommit = await git(prospective, 'rev-parse', 'HEAD');
    expect(committed.receipt.classification).toBe('one-descendant-commit');
    expect(committed.receipt.commitOid).toBe(rootCommit);
    expect(committed.receipt.baseline.head).toBe('0'.repeat(40));
    expect(await capability.repository.observe()).toMatchObject({
      ...identity,
      head: rootCommit,
    });
    expect(
      committed.effectLedger.boundaries.map(
        (boundary: any) => boundary.canonicalWorktree,
      ),
    ).toEqual([identity, identity]);
    for (const [authority] of backing.writeAhead.mock.calls) {
      expect((authority as any).canonicalWorktree).toEqual(identity);
    }
  });

  it('binds repeated deferred checkpoints and reconciles one cumulative receipt', async () => {
    const repo = await initRepository('playbook-deferred-chain-');
    const backing = fakeEffectLedgerService();
    const sessionId = '10000000-0000-4000-8000-000000000001';
    const runtimeSessionId = '40000000-0000-4000-8000-000000000004';
    const operationId = '50000000-0000-4000-8000-000000000005';
    const capability = (
      await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog: {
          code: {
            id: 'code',
            artifactSchema: 3,
            requiredRoleIds: ['coder'],
            concurrentRoleSets: [],
          },
        },
        sessionId,
        sessionLease: {
          sessionId,
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => backing.service,
      })
    ).code;
    const effectBoundary = (
      boundaryId: string,
      turnId: number,
      callId: string,
    ) => ({
      boundaryId,
      runtimeSessionId,
      turnId,
      callId,
      roleId: 'coder',
      sourceStateId: 'code.coder',
      sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
      dispositions: ['deferred', 'one-descendant-commit'],
      correctionBudget: { limit: 1, spent: false },
    });

    const first = await capability.repository.runExclusive({
      effectBoundary: effectBoundary(
        '30000000-0000-4000-8000-000000000003',
        1,
        'player-1',
      ),
      operation: async () => ({
        status: 'ok',
        finalText: 'Which file should I edit?',
        resumeToken: 'thread-1',
      }),
      completeEffectBoundary: ({ operation }: any) => ({
        finalText: operation.value.finalText,
        semanticCandidate: {
          guard: 'needsBossReply',
          question: operation.value.finalText,
        },
        deferred: {
          operationId,
          pendingQuestion: {
            questionId: 'code.coder',
            asker: { kind: 'role', roleId: 'coder' },
            question: operation.value.finalText,
            sourceItem: 'playbook-1',
          },
          playerContinuation: operation.value.resumeToken,
        },
      }),
    });
    expect(first.deferredStatus).toBe('bound');
    expect(first.receipt).toStrictEqual(
      first.effectLedger.boundaries[0]?.physicalReceipt,
    );
    expect(first.effectLedger.logicalOperations[0]).toMatchObject({
      operationId,
      boundaryIds: ['30000000-0000-4000-8000-000000000003'],
      checkpointRestorationEligible: false,
      pendingQuestion: { question: 'Which file should I edit?' },
      playerContinuation: 'thread-1',
    });
    const originalBaseline = first.effectLedger.logicalOperations[0]
      .originalBaseline;

    const repeated = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary(
        '60000000-0000-4000-8000-000000000006',
        2,
        'player-2',
      ),
      operation: async ({ playerContinuation }: any) => {
        expect(playerContinuation).toBe('thread-1');
        await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
        return {
          status: 'ok',
          finalText: 'Should the draft be committed?',
          resumeToken: 'thread-2',
        };
      },
      completeEffectBoundary: ({ operation }: any) => ({
        finalText: operation.value.finalText,
        semanticCandidate: {
          guard: 'needsBossReply',
          question: operation.value.finalText,
        },
        deferred: {
          pendingQuestion: {
            questionId: 'code.coder',
            asker: { kind: 'role', roleId: 'coder' },
            question: operation.value.finalText,
            sourceItem: 'playbook-1',
          },
          playerContinuation: operation.value.resumeToken,
        },
      }),
    });
    expect(repeated).toMatchObject({
      status: 'continued',
      deferredStatus: 'bound',
      receipt: { classification: 'worktree-only-change' },
    });
    expect(repeated.effectLedger.logicalOperations[0]).toMatchObject({
      operationId,
      boundaryIds: [
        '30000000-0000-4000-8000-000000000003',
        '60000000-0000-4000-8000-000000000006',
      ],
      originalBaseline,
      pendingQuestion: { question: 'Should the draft be committed?' },
      playerContinuation: 'thread-2',
    });
    expect(repeated.effectLedger.boundaries[1]).toMatchObject({
      logicalOperationId: operationId,
      physicalReceipt: { classification: 'worktree-only-change' },
    });
    expect(repeated.receipt).toStrictEqual(
      repeated.effectLedger.boundaries[1]?.physicalReceipt,
    );

    const final = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary(
        '70000000-0000-4000-8000-000000000007',
        3,
        'player-3',
      ),
      operation: async ({ playerContinuation }: any) => {
        expect(playerContinuation).toBe('thread-2');
        await git(repo, 'add', '--', 'draft.txt');
        await git(repo, 'commit', '--quiet', '-m', 'finish draft');
        return {
          status: 'ok',
          finalText: 'Committed.',
          resumeToken: 'thread-3',
        };
      },
      completeEffectBoundary: ({ operation, outcomeReceipt, receipt }: any) => {
        // The physical receipt accounts from its own baseline, which already
        // held the draft this boundary committed (DR-062).
        expect(receipt.classification).toBe('one-descendant-commit');
        expect(receipt.preExisting).toEqual({
          absorbed: ['draft.txt'],
          altered: [],
          lost: [],
        });
        expect(outcomeReceipt.classification).toBe('one-descendant-commit');
        expect(outcomeReceipt).not.toHaveProperty('preExisting');
        return {
          finalText: operation.value.finalText,
          semanticCandidate: { guard: 'committed' },
        };
      },
    });
    expect(final).toMatchObject({
      status: 'continued',
      receipt: { classification: 'one-descendant-commit' },
      logicalReceipt: { classification: 'one-descendant-commit' },
    });
    expect(final.effectLedger.logicalOperations[0]).toMatchObject({
      operationId,
      originalBaseline,
      boundaryIds: [
        '30000000-0000-4000-8000-000000000003',
        '60000000-0000-4000-8000-000000000006',
        '70000000-0000-4000-8000-000000000007',
      ],
      logicalReceipt: { classification: 'one-descendant-commit' },
    });
    expect(final.effectLedger.logicalOperations[0]).not.toHaveProperty(
      'pendingQuestion',
    );
    expect(final.receipt).toStrictEqual(
      final.effectLedger.boundaries[2]?.physicalReceipt,
    );
    expect(final.logicalReceipt).toStrictEqual(
      final.effectLedger.logicalOperations[0]?.logicalReceipt,
    );
    expect(final.effectLedger.boundaries).toHaveLength(3);
  });

  it('reconciles a deferred chain that absorbs the original baseline dirt', async () => {
    const repo = await initRepository('playbook-deferred-absorb-');
    await writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8');
    const backing = fakeEffectLedgerService();
    const sessionId = '10000000-0000-4000-8000-000000000001';
    const runtimeSessionId = '40000000-0000-4000-8000-000000000004';
    const operationId = '50000000-0000-4000-8000-000000000005';
    const capability = (
      await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog: {
          code: {
            id: 'code',
            artifactSchema: 3,
            requiredRoleIds: ['coder'],
            concurrentRoleSets: [],
          },
        },
        sessionId,
        sessionLease: {
          sessionId,
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => backing.service,
      })
    ).code;
    const effectBoundary = (
      boundaryId: string,
      turnId: number,
      callId: string,
    ) => ({
      boundaryId,
      runtimeSessionId,
      turnId,
      callId,
      roleId: 'coder',
      sourceStateId: 'code.coder',
      sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
      dispositions: ['deferred', 'one-descendant-commit'],
      correctionBudget: { limit: 1, spent: false },
    });

    const asked = await capability.repository.runExclusive({
      effectBoundary: effectBoundary(
        '30000000-0000-4000-8000-000000000003',
        1,
        'player-1',
      ),
      operation: async () => ({ status: 'ok' }),
      completeEffectBoundary: () => ({
        finalText: 'Should I commit what is already here?',
        semanticCandidate: {
          guard: 'needsBossReply',
          question: 'Should I commit what is already here?',
        },
        deferred: {
          operationId,
          pendingQuestion: {
            questionId: 'code.coder',
            asker: { kind: 'role', roleId: 'coder' },
            question: 'Should I commit what is already here?',
            sourceItem: 'playbook-1',
          },
          playerContinuation: 'thread-1',
        },
      }),
    });
    expect(asked).toMatchObject({
      deferredStatus: 'bound',
      receipt: { classification: 'unchanged' },
    });

    const answered = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary(
        '60000000-0000-4000-8000-000000000006',
        2,
        'player-2',
      ),
      operation: async () => {
        await git(repo, 'add', '--all');
        await git(repo, 'commit', '--quiet', '-m', 'carry the boss tree');
        return { status: 'ok' };
      },
      completeEffectBoundary: ({ outcomeReceipt, receipt }: any) => {
        expect(receipt.preExisting).toEqual({
          absorbed: ['base.txt'],
          altered: [],
          lost: [],
        });
        expect(outcomeReceipt.preExisting).toEqual({
          absorbed: ['base.txt'],
          altered: [],
          lost: [],
        });
        return { semanticCandidate: { guard: 'committed' } };
      },
    });
    const head = await git(repo, 'rev-parse', 'HEAD');
    expect(answered).toMatchObject({
      status: 'continued',
      receipt: { classification: 'one-descendant-commit', commitOid: head },
      logicalReceipt: {
        classification: 'one-descendant-commit',
        commitOid: head,
        preExisting: { absorbed: ['base.txt'], altered: [], lost: [] },
      },
    });
    expect(answered.logicalReceipt).toStrictEqual(
      answered.effectLedger.logicalOperations[0]?.logicalReceipt,
    );
  });

  it('fences mismatched deferred checkpoints and restores or parks without a call', async () => {
    const repo = await initRepository('playbook-deferred-mismatch-');
    const backing = fakeEffectLedgerService();
    const sessionId = '10000000-0000-4000-8000-000000000001';
    const runtimeSessionId = '40000000-0000-4000-8000-000000000004';
    const operationId = '50000000-0000-4000-8000-000000000005';
    const capability = (
      await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog: {
          code: {
            id: 'code',
            artifactSchema: 3,
            requiredRoleIds: ['coder'],
            concurrentRoleSets: [],
          },
        },
        sessionId,
        sessionLease: {
          sessionId,
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => backing.service,
      })
    ).code;
    await capability.repository.runExclusive({
      effectBoundary: {
        boundaryId: '30000000-0000-4000-8000-000000000003',
        runtimeSessionId,
        turnId: 1,
        callId: 'player-1',
        roleId: 'coder',
        sourceStateId: 'code.coder',
        sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
        dispositions: ['deferred', 'one-descendant-commit'],
        correctionBudget: { limit: 1, spent: false },
      },
      operation: async () => 'question',
      completeEffectBoundary: () => ({
        deferred: {
          operationId,
          pendingQuestion: {
            questionId: 'code.coder',
            asker: { kind: 'role', roleId: 'coder' },
            question: 'May I proceed?',
          },
          playerContinuation: false,
        },
      }),
    });
    await writeFile(join(repo, 'foreign.txt'), 'foreign\n', 'utf8');
    const player = vi.fn(async () => 'must not run');
    const mismatched = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: {
        boundaryId: '60000000-0000-4000-8000-000000000006',
        runtimeSessionId,
        turnId: 2,
        callId: 'player-2',
        roleId: 'coder',
        sourceStateId: 'code.coder',
        sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
        dispositions: ['deferred', 'one-descendant-commit'],
        correctionBudget: { limit: 1, spent: false },
      },
      operation: player,
      completeEffectBoundary: () => ({ unresolved: true }),
    });
    expect(mismatched.status).toBe('checkpoint-mismatch');
    expect(player).not.toHaveBeenCalled();
    expect(mismatched.effectLedger.logicalOperations[0]).toMatchObject({
      checkpointRestorationEligible: true,
      pendingQuestion: { question: 'May I proceed?' },
      playerContinuation: false,
    });
    const reused = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: {
        boundaryId: '70000000-0000-4000-8000-000000000007',
        runtimeSessionId,
        turnId: 2,
        callId: 'player-3',
        roleId: 'coder',
        sourceStateId: 'code.coder',
        sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
        dispositions: ['deferred', 'one-descendant-commit'],
        correctionBudget: { limit: 1, spent: false },
      },
      operation: player,
      completeEffectBoundary: () => ({ unresolved: true }),
    });
    expect(reused.status).toBe('ineligible');
    expect(player).not.toHaveBeenCalled();
    expect(
      await capability.repository.runDeferred({
        mode: 'restore',
        operationId,
      }),
    ).toMatchObject({ status: 'checkpoint-mismatch' });
    await rm(join(repo, 'foreign.txt'));
    const restored = await capability.repository.runDeferred({
      mode: 'restore',
      operationId,
    });
    expect(restored).toMatchObject({
      status: 'restored',
      effectLedger: {
        logicalOperations: [{ checkpointRestorationEligible: false }],
      },
    });
    const parked = await capability.repository.runDeferred({
      mode: 'park',
      operationId,
    });
    expect(parked.status).toBe('parked');
    expect(parked.effectLedger.logicalOperations[0]).not.toHaveProperty(
      'checkpoint',
    );
    expect(
      await capability.repository.runDeferred({
        mode: 'restore',
        operationId,
      }),
    ).toMatchObject({ status: 'ineligible' });
    expect(player).not.toHaveBeenCalled();
    expect(parked.effectLedger.boundaries).toHaveLength(1);
  });

  it('withholds an initial deferred binding when its completed checkpoint is ineligible', async () => {
    const repo = await initRepository('playbook-deferred-ineligible-');
    const backing = fakeEffectLedgerService();
    const sessionId = '10000000-0000-4000-8000-000000000001';
    const operationId = '50000000-0000-4000-8000-000000000005';
    const capability = (
      await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog: {
          code: {
            id: 'code',
            artifactSchema: 3,
            requiredRoleIds: ['coder'],
            concurrentRoleSets: [],
          },
        },
        sessionId,
        sessionLease: {
          sessionId,
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => backing.service,
      })
    ).code;
    const result = await capability.repository.runExclusive({
      effectBoundary: {
        boundaryId: '30000000-0000-4000-8000-000000000003',
        runtimeSessionId: '40000000-0000-4000-8000-000000000004',
        turnId: 1,
        callId: 'player-1',
        roleId: 'coder',
        sourceStateId: 'code.coder',
        sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
        dispositions: ['deferred', 'one-descendant-commit'],
        correctionBudget: { limit: 1, spent: false },
      },
      operation: async () => {
        // A rewritten history fails the repository check at the exchange's
        // end, so the question cannot keep the call's baseline.
        await git(repo, 'commit', '--quiet', '--amend', '-m', 'rewritten');
        return 'May I continue?';
      },
      completeEffectBoundary: ({ operation }: any) => ({
        finalText: operation.value,
        semanticCandidate: {
          guard: 'needsBossReply',
          question: operation.value,
        },
        deferred: {
          operationId,
          pendingQuestion: {
            questionId: 'code.coder',
            asker: { kind: 'role', roleId: 'coder' },
            question: operation.value,
          },
          playerContinuation: 'thread-1',
        },
      }),
    });
    expect(result).toMatchObject({
      deferredStatus: 'unresolved',
      check: 'failed',
      receipt: { classification: 'rewritten-or-non-descendant' },
      effectLedger: {
        boundaries: [
          {
            logicalOperationId: operationId,
            semanticCandidate: { guard: 'needsBossReply' },
            check: 'failed',
          },
        ],
        logicalOperations: [
          {
            operationId,
            checkpointRestorationEligible: false,
          },
        ],
      },
    });
    expect(result.effectLedger.logicalOperations[0]).not.toHaveProperty(
      'pendingQuestion',
    );
  });

  it.each(['before', 'after'] as const)(
    'recovers an indeterminate deferred checkpoint fence %s acknowledgement without a call',
    async (failurePoint) => {
      const repo = await initRepository('playbook-deferred-recovery-');
      const backing = fakeEffectLedgerService();
      let failFence = true;
      const service = {
        snapshot: backing.service.snapshot,
        writeAhead: vi.fn(async (authority: unknown, commands: any[]) => {
          if (
            failFence &&
            commands[0]?.kind === 'replace-logical-operations'
          ) {
            failFence = false;
            if (failurePoint === 'after') {
              await backing.service.writeAhead(authority, commands);
            }
            throw new Error(`deferred fence failed ${failurePoint} acknowledgement`);
          }
          return backing.service.writeAhead(authority, commands);
        }),
      };
      const sessionId = '10000000-0000-4000-8000-000000000001';
      const runtimeSessionId = '40000000-0000-4000-8000-000000000004';
      const operationId = '50000000-0000-4000-8000-000000000005';
      const catalog = {
        code: {
          id: 'code',
          artifactSchema: 3,
          requiredRoleIds: ['coder'],
          concurrentRoleSets: [],
        },
      };
      const capabilities = await createRepositoryEffectCapabilities({
        cwd: repo,
        catalog,
        sessionId,
        sessionLease: {
          sessionId,
          ownerToken: '20000000-0000-4000-8000-000000000002',
          assertOwner: async () => undefined,
        },
        createWriteAhead: () => service,
      });
      const capability = capabilities.code;
      await capability.repository.runExclusive({
        effectBoundary: {
          boundaryId: '30000000-0000-4000-8000-000000000003',
          runtimeSessionId,
          turnId: 1,
          callId: 'player-1',
          roleId: 'coder',
          sourceStateId: 'code.coder',
          sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
          dispositions: ['deferred', 'one-descendant-commit'],
          correctionBudget: { limit: 1, spent: false },
        },
        operation: async () => 'question',
        completeEffectBoundary: () => ({
          deferred: {
            operationId,
            pendingQuestion: {
              questionId: 'code.coder',
              asker: { kind: 'role', roleId: 'coder' },
              question: 'May I continue?',
            },
            playerContinuation: false,
          },
        }),
      });
      await writeFile(join(repo, 'foreign.txt'), 'foreign\n', 'utf8');
      const player = vi.fn(async () => 'must not run');
      await expect(
        capability.repository.runDeferred({
          mode: 'continue',
          operationId,
          effectBoundary: {
            boundaryId: '60000000-0000-4000-8000-000000000006',
            runtimeSessionId,
            turnId: 2,
            callId: 'player-2',
            roleId: 'coder',
            sourceStateId: 'code.coder',
            sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
            dispositions: ['deferred', 'one-descendant-commit'],
            correctionBudget: { limit: 1, spent: false },
          },
          operation: player,
          completeEffectBoundary: () => ({ unresolved: true }),
        }),
      ).rejects.toThrow(
        `deferred fence failed ${failurePoint} acknowledgement`,
      );
      expect(player).not.toHaveBeenCalled();

      const recovered = await recoverIncompleteRepositoryEffects({
        catalog,
        capabilities,
      });
      expect(recovered.logicalOperations[0]).toMatchObject({
        operationId,
        checkpointRestorationEligible: true,
        pendingQuestion: { question: 'May I continue?' },
      });
      const claim = await createRepositoryEffectCoordinator().acquire(repo);
      await claim.release();
    },
  );

  it('rejects a lease for a different logical session before host work', async () => {
    const assertOwner = vi.fn(async () => undefined);
    const writeAhead = vi.fn(async () => undefined);

    await expect(
      createRepositoryEffectCapabilities({
        cwd: '/must/not/reach/git',
        catalog: {
          code: {
            id: 'code',
            artifactSchema: 3,
            requiredRoleIds: ['coder'],
            concurrentRoleSets: [],
          },
        },
        sessionId: '10000000-0000-4000-8000-000000000001',
        sessionLease: {
          sessionId: '10000000-0000-4000-8000-000000000002',
          ownerToken: '20000000-0000-4000-8000-000000000003',
          assertOwner,
        },
        createWriteAhead: () => writeAhead,
      }),
    ).rejects.toThrow(/lease authority does not match its logical session/);
    expect(assertOwner).not.toHaveBeenCalled();
    expect(writeAhead).not.toHaveBeenCalled();
  });
});

// call-continuation-2 / playbook-runtime-69 / playbook-runtime-73: the host
// records the repository check on each boundary it completes under a live
// claim, and keeps a call's baseline with or without a pending question.
describe('repository check and call baselines', () => {
  const sessionId = '10000000-0000-4000-8000-000000000001';
  const runtimeSessionId = '40000000-0000-4000-8000-000000000004';
  const operationId = '50000000-0000-4000-8000-000000000005';
  const writable = ['deferred', 'one-descendant-commit'];
  const question = (text: string) => ({
    questionId: 'code.coder',
    asker: { kind: 'role', roleId: 'coder' },
    question: text,
  });

  async function codeCapability(
    repo: string,
    service: ReturnType<typeof fakeEffectLedgerService>['service'],
  ) {
    const catalog = {
      code: {
        id: 'code',
        artifactSchema: 3,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
      },
    };
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: repo,
      catalog,
      sessionId,
      sessionLease: {
        sessionId,
        ownerToken: '20000000-0000-4000-8000-000000000002',
        assertOwner: async () => undefined,
      },
      createWriteAhead: () => service,
    });
    return { capability: capabilities.code, capabilities, catalog };
  }

  const effectBoundary = (
    boundaryId: string,
    turnId: number,
    dispositions: string[] = writable,
  ) => ({
    boundaryId,
    runtimeSessionId,
    turnId,
    callId: `player-${turnId}`,
    roleId: 'coder',
    sourceStateId: 'code.coder',
    sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
    dispositions,
    correctionBudget: { limit: 1, spent: false },
  });

  const checkCases: Array<{
    name: string;
    dispositions?: string[];
    setup?: (repo: string) => Promise<void>;
    operation: (repo: string) => Promise<void>;
    afterObservation?: (repo: string) => unknown;
    classification: string;
    check: 'passed' | 'failed';
  }> = [
    {
      name: 'an unchanged repository',
      operation: async () => undefined,
      classification: 'unchanged',
      check: 'passed',
    },
    {
      name: 'a worktree-only change',
      operation: async (repo) => {
        await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
      },
      classification: 'worktree-only-change',
      check: 'passed',
    },
    {
      name: 'one commit',
      operation: async (repo) => {
        await commitFile(repo, 'done.txt', 'done\n', 'done');
      },
      classification: 'one-descendant-commit',
      check: 'passed',
    },
    {
      name: 'a commit with an untracked file left beside it',
      operation: async (repo) => {
        await commitFile(repo, 'done.txt', 'done\n', 'done');
        await writeFile(join(repo, 'beside.txt'), 'beside\n', 'utf8');
      },
      classification: 'observation-ambiguous',
      check: 'passed',
    },
    {
      name: 'a commit with a pre-existing edit altered and left uncommitted',
      setup: async (repo) => {
        await writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8');
      },
      operation: async (repo) => {
        await commitFile(repo, 'done.txt', 'done\n', 'done');
        await writeFile(join(repo, 'base.txt'), 'boss and player\n', 'utf8');
      },
      classification: 'observation-ambiguous',
      check: 'passed',
    },
    {
      name: 'an amended commit',
      operation: async (repo) => {
        await git(repo, 'commit', '--quiet', '--amend', '-m', 'rewritten');
      },
      classification: 'rewritten-or-non-descendant',
      check: 'failed',
    },
    {
      name: 'a reset to an earlier commit',
      setup: async (repo) => {
        await commitFile(repo, 'second.txt', 'second\n', 'second');
      },
      operation: async (repo) => {
        await git(repo, 'reset', '--quiet', '--hard', 'HEAD~1');
      },
      classification: 'rewritten-or-non-descendant',
      check: 'failed',
    },
    {
      name: 'a discarded pre-existing uncommitted change',
      setup: async (repo) => {
        await writeFile(join(repo, 'base.txt'), 'boss\n', 'utf8');
      },
      operation: async (repo) => {
        await git(repo, 'checkout', '--', 'base.txt');
      },
      classification: 'observation-ambiguous',
      check: 'failed',
    },
    {
      name: 'an after observation that changes while it is sampled',
      operation: async () => undefined,
      afterObservation: (repo) => ({
        afterFirstSample: () =>
          writeFile(join(repo, 'racing.txt'), 'racing\n', 'utf8'),
      }),
      classification: 'observation-ambiguous',
      check: 'failed',
    },
    {
      name: "a read-only step's stray file",
      dispositions: ['unchanged'],
      operation: async (repo) => {
        await writeFile(join(repo, 'stray.txt'), 'stray\n', 'utf8');
      },
      classification: 'concurrent-or-foreign-change',
      check: 'failed',
    },
    {
      name: "a read-only step that changes nothing",
      dispositions: ['unchanged'],
      operation: async () => undefined,
      classification: 'unchanged',
      check: 'passed',
    },
  ];

  it.each(checkCases)(
    'records the check for $name',
    async ({
      dispositions,
      setup,
      operation,
      afterObservation,
      classification,
      check,
    }) => {
      const repo = await initRepository('playbook-check-');
      await setup?.(repo);
      const backing = fakeEffectLedgerService();
      const { capability } = await codeCapability(repo, backing.service);
      const seenChecks: unknown[] = [];
      const result = await capability.repository.runExclusive({
        effectBoundary: effectBoundary(
          '30000000-0000-4000-8000-000000000003',
          1,
          dispositions,
        ),
        operation: () => operation(repo),
        ...(afterObservation === undefined
          ? {}
          : { afterObservation: afterObservation(repo) }),
        completeEffectBoundary: ({ check: seen }: any) => {
          seenChecks.push(seen);
          return {};
        },
      });
      expect(result.receipt.classification).toBe(classification);
      expect(result.check).toBe(check);
      expect(seenChecks).toEqual([check]);
      expect(result.effectLedger.boundaries[0]).toMatchObject({ check });
      expect(result.effectLedger.boundaries[0]).not.toHaveProperty(
        'callReceipt',
      );
    },
  );

  it('fails the check of every cohort member when something changed', async () => {
    const repo = await initRepository('playbook-check-cohort-');
    const backing = fakeEffectLedgerService();
    const capabilities = await createRepositoryEffectCapabilities({
      cwd: repo,
      catalog: {
        decide: {
          id: 'decide',
          artifactSchema: 3,
          requiredRoleIds: ['coder', 'reviewer'],
          concurrentRoleSets: [['coder', 'reviewer']],
        },
      },
      sessionId,
      sessionLease: {
        sessionId,
        ownerToken: '20000000-0000-4000-8000-000000000002',
        assertOwner: async () => undefined,
      },
      createWriteAhead: () => backing.service,
    });
    const boundary = (roleId: string, boundaryId: string, turnId: number) => ({
      boundaryId,
      runtimeSessionId,
      turnId,
      callId: `${roleId}:${turnId}`,
      roleId,
      sourceStateId: `decide.${roleId}`,
      sourceOutcomeSchema: { type: 'object' },
      dispositions: ['unchanged'],
      correctionBudget: { limit: 1, spent: false },
    });
    const run = (turnId: number, ids: [string, string], change: boolean) =>
      capabilities.decide.repository.runCohort({
        invocationId: `proposal-${turnId}`,
        roleIds: ['coder', 'reviewer'],
        dispositionsByRole: {
          coder: ['unchanged'],
          reviewer: ['unchanged'],
        },
        effectBoundaries: {
          coder: boundary('coder', ids[0], turnId),
          reviewer: boundary('reviewer', ids[1], turnId),
        },
        operations: {
          coder: async () => {
            if (change) {
              await writeFile(join(repo, 'stray.txt'), 'stray\n', 'utf8');
            }
            return 'coder output';
          },
          reviewer: async () => 'reviewer output',
        },
        completeEffectBoundary: () => ({}),
      });
    const quiet = await run(
      1,
      [
        '30000000-0000-4000-8000-000000000003',
        '60000000-0000-4000-8000-000000000006',
      ],
      false,
    );
    expect(quiet.check).toBe('passed');
    const changed = await run(
      2,
      [
        '70000000-0000-4000-8000-000000000007',
        '80000000-0000-4000-8000-000000000008',
      ],
      true,
    );
    expect(changed.check).toBe('failed');
    expect(changed.effectLedger.boundaries.map((item: any) => item.check))
      .toEqual(['passed', 'passed', 'failed', 'failed']);
  });

  it('keeps a call baseline without a question, continues it, and closes it with one cumulative receipt', async () => {
    const repo = await initRepository('playbook-check-no-question-');
    const backing = fakeEffectLedgerService();
    const { capability } = await codeCapability(repo, backing.service);
    const first = await capability.repository.runExclusive({
      effectBoundary: effectBoundary('30000000-0000-4000-8000-000000000003', 1),
      operation: async () => {
        await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
        return 'thread-1';
      },
      completeEffectBoundary: ({ operation }: any) => ({
        deferred: { operationId, playerContinuation: operation.value },
      }),
    });
    expect(first).toMatchObject({ check: 'passed', deferredStatus: 'bound' });
    const bound = first.effectLedger.logicalOperations[0];
    expect(bound).toMatchObject({
      operationId,
      checkpoint: first.receipt.after,
      playerContinuation: 'thread-1',
      checkpointRestorationEligible: false,
    });
    expect(bound).not.toHaveProperty('pendingQuestion');
    expect(first.effectLedger.boundaries[0]).not.toHaveProperty('callReceipt');

    const second = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary('60000000-0000-4000-8000-000000000006', 2),
      operation: async ({ playerContinuation }: any) => {
        expect(playerContinuation).toBe('thread-1');
        await writeFile(join(repo, 'more.txt'), 'more\n', 'utf8');
        return 'thread-2';
      },
      completeEffectBoundary: ({ operation, check }: any) => {
        expect(check).toBe('passed');
        return { deferred: { playerContinuation: operation.value } };
      },
    });
    expect(second).toMatchObject({
      status: 'continued',
      check: 'passed',
      deferredStatus: 'bound',
    });
    expect(second).not.toHaveProperty('logicalReceipt');
    const middle = second.effectLedger.boundaries[1];
    expect(middle).toMatchObject({
      logicalOperationId: operationId,
      check: 'passed',
      callReceipt: {
        classification: 'worktree-only-change',
        baseline: bound.originalBaseline,
        after: middle.after,
      },
    });
    const rebound = second.effectLedger.logicalOperations[0];
    expect(rebound).toMatchObject({
      checkpoint: middle.after,
      playerContinuation: 'thread-2',
      checkpointRestorationEligible: false,
    });
    expect(rebound).not.toHaveProperty('pendingQuestion');

    const third = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary('70000000-0000-4000-8000-000000000007', 3),
      operation: async ({ playerContinuation }: any) => {
        expect(playerContinuation).toBe('thread-2');
        await git(repo, 'add', '--all');
        await git(repo, 'commit', '--quiet', '-m', 'finish');
        return 'Committed.';
      },
      completeEffectBoundary: ({ operation }: any) => ({
        finalText: operation.value,
      }),
    });
    expect(third).toMatchObject({
      status: 'continued',
      check: 'passed',
      logicalReceipt: { classification: 'one-descendant-commit' },
    });
    const closed = third.effectLedger.logicalOperations[0];
    expect(closed.logicalReceipt).toStrictEqual(third.logicalReceipt);
    expect(closed).not.toHaveProperty('checkpoint');
    expect(third.effectLedger.boundaries[2]).toMatchObject({
      check: 'passed',
      callReceipt: third.logicalReceipt,
    });
  });

  it('refuses a no-question binding for a boundary that may change nothing', async () => {
    const repo = await initRepository('playbook-check-no-question-readonly-');
    const backing = fakeEffectLedgerService();
    const { capability } = await codeCapability(repo, backing.service);
    await expect(
      capability.repository.runExclusive({
        effectBoundary: effectBoundary(
          '30000000-0000-4000-8000-000000000003',
          1,
          ['deferred', 'unchanged'],
        ),
        operation: async () => 'thread-1',
        completeEffectBoundary: () => ({
          deferred: { operationId, playerContinuation: 'thread-1' },
        }),
      }),
    ).rejects.toThrow(
      'repository completion cannot keep a baseline for a boundary that may change nothing',
    );
  });

  it('binds a question asked after a commit with work left beside it', async () => {
    const repo = await initRepository('playbook-check-question-commit-');
    const backing = fakeEffectLedgerService();
    const { capability } = await codeCapability(repo, backing.service);
    const result = await capability.repository.runExclusive({
      effectBoundary: effectBoundary('30000000-0000-4000-8000-000000000003', 1),
      operation: async () => {
        await commitFile(repo, 'committed.txt', 'committed\n', 'effect');
        await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
        return 'May I continue?';
      },
      completeEffectBoundary: ({ operation }: any) => ({
        deferred: {
          operationId,
          pendingQuestion: question(operation.value),
          playerContinuation: 'thread-1',
        },
      }),
    });
    expect(result).toMatchObject({
      check: 'passed',
      deferredStatus: 'bound',
      receipt: { classification: 'observation-ambiguous' },
    });
    expect(result.effectLedger.logicalOperations[0]).toMatchObject({
      checkpoint: result.receipt.after,
      pendingQuestion: { question: 'May I continue?' },
      playerContinuation: 'thread-1',
    });
  });

  it("fails a continued exchange whose HEAD leaves the commit it started at", async () => {
    const repo = await initRepository('playbook-check-moved-head-');
    const backing = fakeEffectLedgerService();
    const { capability } = await codeCapability(repo, backing.service);
    const original = await git(repo, 'rev-parse', 'HEAD');
    const first = await capability.repository.runExclusive({
      effectBoundary: effectBoundary('30000000-0000-4000-8000-000000000003', 1),
      operation: async () => {
        await commitFile(repo, 'first.txt', 'first\n', 'first');
        await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
      },
      completeEffectBoundary: () => ({
        deferred: { operationId, playerContinuation: 'thread-1' },
      }),
    });
    expect(first.deferredStatus).toBe('bound');
    const second = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary('60000000-0000-4000-8000-000000000006', 2),
      operation: async () => {
        // A sibling of the call's own commit: it descends from the original
        // baseline but not from the commit this exchange started at.
        await git(repo, 'checkout', '--quiet', '-B', 'sibling', original);
        await commitFile(repo, 'sibling.txt', 'sibling\n', 'sibling');
      },
      completeEffectBoundary: ({ check, outcomeReceipt }: any) => {
        expect(check).toBe('failed');
        expect(outcomeReceipt.classification).not.toBe(
          'rewritten-or-non-descendant',
        );
        return { deferred: { playerContinuation: 'thread-2' } };
      },
    });
    expect(second).toMatchObject({
      status: 'continued',
      check: 'failed',
      deferredStatus: 'unresolved',
      receipt: { classification: 'rewritten-or-non-descendant' },
    });
    expect(second.effectLedger.boundaries[1]).toMatchObject({
      check: 'failed',
      callReceipt: { baseline: first.receipt.baseline },
    });
    // playbook-runtime-73 / call-continuation-3: the held call is bound
    // again at the observation its failed exchange started from, with the
    // player continuation it was bound with, its restoration eligible.
    const open = second.effectLedger.logicalOperations[0];
    expect(open.checkpoint).toEqual(second.effectLedger.boundaries[1].baseline);
    expect(open.checkpoint).toEqual(first.receipt.after);
    expect(open.playerContinuation).toBe('thread-1');
    expect(open.checkpointRestorationEligible).toBe(true);
    expect(open).not.toHaveProperty('pendingQuestion');
    expect(open).not.toHaveProperty('logicalReceipt');
  });

  // playbook-runtime-70: a later boundary of a logical operation whose
  // exchange has no after observation gains an `observation-ambiguous`
  // call receipt from the operation's original baseline, without `after`.
  it('gives a later boundary with no after observation an ambiguous call receipt without after', async () => {
    const repo = await initRepository('playbook-check-no-after-');
    const backing = fakeEffectLedgerService();
    const { capability } = await codeCapability(repo, backing.service);
    const first = await capability.repository.runExclusive({
      effectBoundary: effectBoundary('30000000-0000-4000-8000-000000000003', 1),
      operation: async () => {
        await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
        return 'thread-1';
      },
      completeEffectBoundary: ({ operation }: any) => ({
        deferred: { operationId, playerContinuation: operation.value },
      }),
    });
    expect(first.deferredStatus).toBe('bound');
    const second = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary('60000000-0000-4000-8000-000000000006', 2),
      operation: async () => {
        await writeFile(join(repo, 'more.txt'), 'more\n', 'utf8');
        return 'thread-2';
      },
      afterObservation: {
        afterFirstSample: () =>
          writeFile(join(repo, 'racing.txt'), 'racing\n', 'utf8'),
      },
      completeEffectBoundary: () => ({
        deferred: { playerContinuation: 'thread-2' },
      }),
    });
    expect(second.receipt.classification).toBe('observation-ambiguous');
    expect(second.receipt).not.toHaveProperty('after');
    const later = second.effectLedger.boundaries[1];
    expect(later.logicalOperationId).toBe(operationId);
    expect(later).not.toHaveProperty('after');
    expect(later.check).toBe('failed');
    expect(later.callReceipt).toEqual({
      classification: 'observation-ambiguous',
      baseline: first.effectLedger.logicalOperations[0].originalBaseline,
    });
    expect(later.callReceipt).not.toHaveProperty('after');
    // The first boundary of the operation carries none.
    expect(second.effectLedger.boundaries[0]).not.toHaveProperty('callReceipt');
  });

  // call-continuation-22 / playbook-cli-66: a held call returned to the
  // observation its failed later exchange started from continues the chain
  // there, though that exchange's end could not be observed.
  it('continues a call restored after a later exchange with no after observation, its chain kept valid', async () => {
    const repo = await initRepository('playbook-check-no-after-restored-');
    const backing = fakeEffectLedgerService();
    const { capability } = await codeCapability(repo, backing.service);
    await capability.repository.runExclusive({
      effectBoundary: effectBoundary('30000000-0000-4000-8000-000000000003', 1),
      operation: async () => {
        await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
      },
      completeEffectBoundary: () => ({
        deferred: { operationId, playerContinuation: 'thread-1' },
      }),
    });
    const second = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary('60000000-0000-4000-8000-000000000006', 2),
      operation: async () => {
        await writeFile(join(repo, 'more.txt'), 'more\n', 'utf8');
      },
      afterObservation: {
        afterFirstSample: () =>
          writeFile(join(repo, 'racing.txt'), 'racing\n', 'utf8'),
      },
      completeEffectBoundary: () => ({
        deferred: { playerContinuation: 'thread-2' },
      }),
    });
    expect(second.effectLedger.boundaries[1]).not.toHaveProperty('after');
    await rm(join(repo, 'more.txt'));
    await rm(join(repo, 'racing.txt'));
    expect(
      await capability.repository.runDeferred({ mode: 'restore', operationId }),
    ).toMatchObject({ status: 'restored' });
    const player = vi.fn(async () => 'thread-3');
    const third = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary('70000000-0000-4000-8000-000000000007', 3),
      operation: player,
      completeEffectBoundary: () => ({
        deferred: { playerContinuation: 'thread-3' },
      }),
    });
    expect(third).toMatchObject({
      status: 'continued',
      check: 'passed',
      deferredStatus: 'bound',
    });
    expect(player).toHaveBeenCalledTimes(1);
    expect(third.effectLedger.boundaries).toHaveLength(3);
    expect(third.effectLedger.logicalOperations[0].boundaryIds).toEqual(
      third.effectLedger.boundaries.map(({ boundaryId }: any) => boundaryId),
    );
  });

  it('refuses a branch switched at the same commit and restores once it is switched back', async () => {
    const repo = await initRepository('playbook-check-branch-');
    const backing = fakeEffectLedgerService();
    const { capability } = await codeCapability(repo, backing.service);
    const branch = await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD');
    const first = await capability.repository.runExclusive({
      effectBoundary: effectBoundary('30000000-0000-4000-8000-000000000003', 1),
      operation: async () => {
        await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
      },
      completeEffectBoundary: () => ({
        deferred: { operationId, playerContinuation: 'thread-1' },
      }),
    });
    expect(first.effectLedger.logicalOperations[0].checkpoint.branch).toBe(
      branch,
    );
    await git(repo, 'switch', '--quiet', '-c', 'elsewhere');
    const player = vi.fn(async () => 'must not run');
    const mismatched = await capability.repository.runDeferred({
      mode: 'continue',
      operationId,
      effectBoundary: effectBoundary('60000000-0000-4000-8000-000000000006', 2),
      operation: player,
      completeEffectBoundary: () => ({ unresolved: true }),
    });
    expect(mismatched.status).toBe('checkpoint-mismatch');
    expect(player).not.toHaveBeenCalled();
    expect(mismatched.effectLedger.logicalOperations[0]).toMatchObject({
      checkpointRestorationEligible: true,
      playerContinuation: 'thread-1',
    });
    expect(
      await capability.repository.runDeferred({ mode: 'restore', operationId }),
    ).toMatchObject({ status: 'checkpoint-mismatch' });
    await git(repo, 'switch', '--quiet', branch);
    expect(
      await capability.repository.runDeferred({ mode: 'restore', operationId }),
    ).toMatchObject({
      status: 'restored',
      effectLedger: {
        logicalOperations: [{ checkpointRestorationEligible: false }],
      },
    });
    const parked = await capability.repository.runDeferred({
      mode: 'park',
      operationId,
    });
    expect(parked.effectLedger.logicalOperations[0]).not.toHaveProperty(
      'playerContinuation',
    );
  });

  it('holds a call whose first exchange rewrote history at the observation it started from and returns it only there, its branch included', async () => {
    const repo = await initRepository('playbook-check-held-first-');
    const backing = fakeEffectLedgerService();
    const { capability } = await codeCapability(repo, backing.service);
    const branch = await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD');
    const original = await git(repo, 'rev-parse', 'HEAD');
    const first = await capability.repository.runExclusive({
      effectBoundary: effectBoundary('30000000-0000-4000-8000-000000000003', 1),
      operation: async () => {
        await git(repo, 'commit', '--quiet', '--amend', '--allow-empty', '-m', 'rewritten');
      },
      completeEffectBoundary: ({ check }: any) => {
        expect(check).toBe('failed');
        return { deferred: { operationId, playerContinuation: 'thread-1' } };
      },
    });
    expect(first).toMatchObject({
      check: 'failed',
      deferredStatus: 'unresolved',
      receipt: { classification: 'rewritten-or-non-descendant' },
    });
    const held = first.effectLedger.logicalOperations[0];
    expect(held).toMatchObject({
      checkpoint: first.receipt.baseline,
      playerContinuation: 'thread-1',
      checkpointRestorationEligible: true,
    });
    expect(held).not.toHaveProperty('pendingQuestion');
    expect(
      await capability.repository.runDeferred({ mode: 'restore', operationId }),
    ).toMatchObject({ status: 'checkpoint-mismatch' });
    await git(repo, 'reset', '--quiet', '--hard', original);
    await git(repo, 'switch', '--quiet', '-c', 'elsewhere');
    expect(
      await capability.repository.runDeferred({ mode: 'restore', operationId }),
    ).toMatchObject({ status: 'checkpoint-mismatch' });
    await git(repo, 'switch', '--quiet', branch);
    const restored = await capability.repository.runDeferred({
      mode: 'restore',
      operationId,
    });
    expect(restored).toMatchObject({ status: 'restored' });
    expect(restored.effectLedger.logicalOperations[0]).toMatchObject({
      checkpoint: first.receipt.baseline,
      playerContinuation: 'thread-1',
      checkpointRestorationEligible: false,
    });
    expect(restored.effectLedger.boundaries[0]).toMatchObject({
      check: 'failed',
      physicalReceipt: first.receipt,
    });
  });

  it('records the call receipt and no check on a later boundary completed in recovery', async () => {
    const repo = await initRepository('playbook-check-recovery-');
    const baseline = await observeGitRepository(repo);
    await writeFile(join(repo, 'draft.txt'), 'draft\n', 'utf8');
    const middle = await observeGitRepository(repo);
    const common = {
      attemptId: '60000000-0000-4000-8000-000000000006',
      attemptNumber: 1,
      playbookId: 'code',
      runtimeSessionId,
      roleId: 'coder',
      sourceStateId: 'code.coder',
      sourceOutcomeSchema: { needsBossReply: {}, committed: {} },
      dispositions: writable,
      canonicalWorktree: {
        worktree: baseline.worktree,
        gitDir: baseline.gitDir,
      },
      correctionBudget: { limit: 1 as const, spent: false },
      logicalOperationId: operationId,
    };
    const initial = assertPlaybookEffectLedger({
      schemaVersion: 1,
      revision: 2,
      boundaries: [
        {
          ...common,
          sequence: 1,
          boundaryId: '30000000-0000-4000-8000-000000000003',
          turnId: 1,
          callId: 'player-1',
          baseline,
          after: middle,
          physicalReceipt: {
            classification: 'worktree-only-change',
            baseline,
            after: middle,
          },
          check: 'passed',
        },
        {
          ...common,
          sequence: 2,
          boundaryId: '70000000-0000-4000-8000-000000000007',
          turnId: 2,
          callId: 'player-2',
          baseline: middle,
        },
      ],
      logicalOperations: [
        {
          sequence: 1,
          operationId,
          playbookId: 'code',
          runtimeSessionId,
          boundaryIds: [
            '30000000-0000-4000-8000-000000000003',
            '70000000-0000-4000-8000-000000000007',
          ],
          originalBaseline: baseline,
          checkpointRestorationEligible: false,
        },
      ],
    });
    const backing = fakeEffectLedgerService(initial);
    const { capabilities, catalog } = await codeCapability(
      repo,
      backing.service,
    );
    await git(repo, 'add', '--all');
    await git(repo, 'commit', '--quiet', '-m', 'finish');

    const recovered = await recoverIncompleteRepositoryEffects({
      catalog,
      capabilities,
    });
    const completed = recovered.boundaries[1]!;
    expect(completed.physicalReceipt).toMatchObject({
      classification: 'one-descendant-commit',
    });
    expect(completed).not.toHaveProperty('check');
    expect(completed.callReceipt).toMatchObject({
      classification: 'one-descendant-commit',
      baseline,
      after: completed.after,
    });
    expect(recovered.boundaries[0]).not.toHaveProperty('callReceipt');
  });
});
