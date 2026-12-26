// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { prMachine, type PrContext, type ScriptInput } from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import { machineSteps } from '../code.playbook/test-support/machine-items.js';
import { boundCommand, runScript } from './fixtures/run-script.js';

const localUpdate = machineSteps(prMachine).find(({ sourceItem }) => sourceItem === 'pr-7')!;
const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const repository = 'github.com/acme/widgets';
const repoUrl = `https://${repository}`;
const pullRequestUrl = `${repoUrl}/pull/12`;
const fetchUrl = 'git@github.com:acme/widgets.git';
const branch = 'delivery/reviewed';
const deliveryRef = 'refs/heads/' + branch;
const baseRef = 'refs/heads/main';
const temporary: string[] = [];

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(method: 'merge' | 'squash' = 'merge', changedPath = 'after-merge.txt') {
  const root = mkdtempSync(join(tmpdir(), 'pr-local-update-'));
  temporary.push(root);
  const worktree = join(root, 'worktree');
  const origin = join(root, 'origin.git');
  const merger = join(root, 'merger');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  );
  const env = {
    ...cleanEnv,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file:ssh',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_SSH_COMMAND: 'pr-update-ssh',
    GIT_SSH_VARIANT: 'simple',
    PR_UPDATE_GIT: realGit,
    PR_UPDATE_ORIGIN: origin,
    PR_UPDATE_ROOT: root,
    PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(realGit, args, { cwd, env, encoding: 'utf8' }).trim();
  const local = (...args: string[]) => git(worktree, ...args);
  const remote = (...args: string[]) => git(origin, ...args);
  const mergeGit = (...args: string[]) => git(merger, ...args);
  const write = (path: string, value: string) => writeFileSync(join(worktree, path), value);
  const file = (path: string) => readFileSync(join(worktree, path));
  const trackedIndex = () => local('ls-files', '--stage', 'tracked.txt');
  const status = () => local('status', '--porcelain=v1', '--ignored');
  const index = () => file('.git/index');
  const checkout = () => local('symbolic-ref', '--short', 'HEAD');
  const localDelivery = () => local('for-each-ref', '--format=%(objectname)', deliveryRef);
  const localDefault = () => local('rev-parse', baseRef);

  git(root, 'init', '-q', '--bare', '--initial-branch=main', origin);
  git(root, 'init', '-q', '--initial-branch=main', worktree);
  local('config', 'user.name', 'PR Local Update Test');
  local('config', 'user.email', 'pr-local-update@example.invalid');
  write('tracked.txt', 'base\n');
  write('.gitignore', '*.secret\n');
  local('add', 'tracked.txt', '.gitignore');
  local('commit', '-qm', 'Base');
  const base = local('rev-parse', 'HEAD');
  local('remote', 'add', 'origin', origin);
  local('push', '-qu', 'origin', 'main');
  local('switch', '-qc', branch);
  write('delivered.txt', 'Reviewed change\n');
  local('add', 'delivered.txt');
  local('commit', '-qm', 'Reviewed change');
  const head = local('rev-parse', 'HEAD');
  local('push', '-qu', 'origin', branch);
  local('remote', 'set-url', 'origin', fetchUrl);

  git(root, 'clone', '-q', origin, merger);
  mergeGit('config', 'user.name', 'PR Local Update Test');
  mergeGit('config', 'user.email', 'pr-local-update@example.invalid');
  if (method === 'merge') {
    mergeGit('merge', '-q', '--no-ff', '-m', 'PR merge', head);
  } else {
    mergeGit('merge', '-q', '--squash', head);
    mergeGit('commit', '-qm', 'PR squash');
  }
  const merge = mergeGit('rev-parse', 'HEAD');
  writeFileSync(join(merger, changedPath), 'New default branch content\n');
  mergeGit('add', '-f', '--', changedPath);
  mergeGit('commit', '-qm', 'Subsequent default branch change');
  const tip = mergeGit('rev-parse', 'HEAD');
  mergeGit('push', '-q', 'origin', 'main');

  writeFileSync(join(bin, 'pr-update-ssh'), [
    '#!/bin/sh',
    'printf "%s\\n" "$*" >> "$PR_UPDATE_ROOT/ssh.log"',
    '[ "$1" = git@github.com ] || exit 82',
    `[ "$2" = "git-upload-pack 'acme/widgets.git'" ] || exit 83`,
    'exec "$PR_UPDATE_GIT" upload-pack "$PR_UPDATE_ORIGIN"',
  ].join('\n'), { mode: 0o755 });
  writeFileSync(join(bin, 'git'), [
    '#!/bin/sh',
    'if [ -n "$PR_UPDATE_MOVE_BASE_TO" ] && [ "$3" = update-ref ] && [ "$4" = --stdin ]; then',
    '  "$PR_UPDATE_GIT" update-ref refs/heads/main "$PR_UPDATE_MOVE_BASE_TO" || exit 84',
    'fi',
    'if [ "$PR_UPDATE_INTERRUPT_AFTER_FETCH" = 1 ]; then',
    '  for arg do',
    '    if [ "$arg" = fetch ]; then',
    '      "$PR_UPDATE_GIT" "$@" || exit "$?"',
    '      printf "%s\\n" "$*" > "$PR_UPDATE_ROOT/fetch-completed.log"',
    '      kill -TERM "$PPID" || exit 85',
    '      exit 0',
    '    fi',
    '  done',
    'fi',
    'exec "$PR_UPDATE_GIT" "$@"',
  ].join('\n'), { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), [
    '#!/usr/bin/env node',
    'const { appendFileSync, readFileSync } = require("node:fs");',
    'const args = process.argv.slice(2);',
    'const root = process.env.PR_UPDATE_ROOT;',
    'appendFileSync(root + "/gh.log", JSON.stringify(args) + "\\n");',
    'if (args.slice(0, 8).join(" ") !== "api graphql --hostname github.com -f owner=acme -f name=widgets") process.exit(80);',
    'const replies = JSON.parse(readFileSync(root + "/replies.json", "utf8"));',
    'if (args[8] === "-F" && args[9] === "number=12" && /mergeCommit/.test(args[11])) {',
    '  process.stdout.write(JSON.stringify(replies.merged));',
    '} else if (args[8] === "-f" && args[9] === "branch=delivery/reviewed" && args[11].includes("pullRequests(states:OPEN")) {',
    '  if (replies.cleanup === null) process.exit(81);',
    '  process.stdout.write(JSON.stringify(replies.cleanup));',
    '} else { process.exit(82); }',
  ].join('\n'), { mode: 0o755 });

  const context: PrContext = {
    callerInput: 'Update the local default branch after the reviewed delivery.',
    pullRequest: '12',
    pullRequestUrl,
    pullRequestRepository: repository,
    pullRequestBase: 'main',
    deliveryBranch: branch,
    publishedHead: head,
  };
  const pr = {
    number: 12,
    url: pullRequestUrl,
    state: 'MERGED',
    baseRefName: 'main',
    headRefName: branch,
    headRefOid: head,
    headRepository: { url: repoUrl },
    mergeCommit: { oid: merge },
  };
  function replies(observation: Partial<typeof pr> = {}, dependencies: number | null = 0, defaultBranch = 'main') {
    writeFileSync(join(root, 'replies.json'), JSON.stringify({
      merged: { data: { repository: {
        url: repoUrl, defaultBranchRef: { name: defaultBranch }, pullRequest: { ...pr, ...observation },
      } } },
      cleanup: dependencies === null ? null : {
        data: { repository: { url: repoUrl, pullRequests: { totalCount: dependencies } } },
      },
    }));
  }
  const run = (extraEnv: NodeJS.ProcessEnv = {}, cwd = worktree) =>
    runScript(boundCommand(localUpdate.input(context) as ScriptInput), cwd, { ...env, ...extraEnv });
  const calls = (name: string) => {
    const path = join(root, name + '.log');
    return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
  };
  replies();
  return {
    root, worktree, local, remote, write, file, trackedIndex, index, status, checkout, localDelivery, localDefault,
    base, head, merge, tip, replies, run, calls,
  };
}

describe('PR-7 safely updates the local default branch through Git', () => {
  it('preserves a bisect operation when entered from a subdirectory', async () => {
    const f = fixture();
    const child = join(f.worktree, 'child');
    mkdirSync(child);
    f.local('bisect', 'start');
    const result = await f.run({}, child);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('a Git operation is already in progress');
    expect(f.checkout()).toBe(branch);
    expect(f.localDelivery()).toBe(f.head);
  });

  it('fast-forwards to the exact fetched tip, preserving unrelated work and fetch configuration', async () => {
    const f = fixture();
    f.write('tracked.txt', 'staged\n');
    f.local('add', 'tracked.txt');
    f.write('tracked.txt', 'unstaged\n');
    f.write('ide.txt', 'untracked\n');
    f.write('ide.secret', 'ignored\n');
    f.write('.git/FETCH_HEAD', 'pre-existing FETCH_HEAD\n');
    f.local('config', 'fetch.prune', 'true');
    f.local('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/other/*');
    f.local('config', 'merge.autoStash', 'true');
    f.local('config', 'branch.main.mergeOptions', '--squash --autostash');
    const status = f.status();
    const trackedIndex = f.trackedIndex();

    const run = await f.run();

    expect(run.status, run.stderr).toBe(0);
    expect(f.checkout()).toBe('main');
    expect(f.localDefault()).toBe(f.tip);
    expect(f.tip).not.toBe(f.merge);
    expect(f.local('rev-parse', 'refs/remotes/origin/main')).toBe(f.base);
    expect(f.local('for-each-ref', '--format=%(refname)', 'refs/playbook', 'refs/remotes/other')).toBe('');
    expect(f.local('stash', 'list')).toBe('');
    expect(f.file('.git/FETCH_HEAD').toString()).toBe('pre-existing FETCH_HEAD\n');
    expect(f.trackedIndex()).toBe(trackedIndex);
    expect(f.status()).toBe(status);
    expect(f.file('tracked.txt').toString()).toBe('unstaged\n');
    expect(f.file('ide.txt').toString()).toBe('untracked\n');
    expect(f.file('ide.secret').toString()).toBe('ignored\n');
    expect(f.localDelivery()).toBe('');
    expect(f.local('config', '--local', '--list')).not.toContain(`branch.${branch}.`);
    expect(f.remote('rev-parse', deliveryRef)).toBe(f.head);

    const retry = await f.run();
    expect(retry.status, retry.stderr).toBe(0);
    expect(retry.stderr).not.toContain('PR branch cleanup:');
    expect(f.localDefault()).toBe(f.tip);
  });

  it('uses GitHub’s merge commit after squash and remote branch removal', async () => {
    const f = fixture('squash');
    f.remote('update-ref', '-d', deliveryRef, f.head);

    const run = await f.run();

    expect(run.status, run.stderr).toBe(0);
    expect(f.checkout()).toBe('main');
    expect(f.localDefault()).toBe(f.tip);
    expect(f.localDelivery()).toBe(f.head);
    expect(f.local('rev-list', f.head, '--not', f.tip)).toBe(f.head);
  });

  it('leaves refs, FETCH_HEAD, and the checkout intact if interrupted after object transfer', async () => {
    const f = fixture();
    f.write('.git/FETCH_HEAD', 'pre-existing FETCH_HEAD\n');
    f.write('unrelated.txt', 'untracked work\n');
    const refs = () => f.local('for-each-ref', '--format=%(refname) %(objectname)');
    const before = refs();
    const index = f.index();

    const interrupted = await f.run({ PR_UPDATE_INTERRUPT_AFTER_FETCH: '1' });

    expect(interrupted.status).not.toBe(0);
    const [fetch] = f.calls('fetch-completed');
    expect(fetch).toMatch(new RegExp(' ' + f.tip + '$'));
    expect(f.local('cat-file', '-t', f.tip)).toBe('commit');
    expect(refs()).toBe(before);
    expect(f.file('.git/FETCH_HEAD').toString()).toBe('pre-existing FETCH_HEAD\n');
    expect(f.checkout()).toBe(branch);
    expect(f.index()).toEqual(index);
    expect(f.file('unrelated.txt').toString()).toBe('untracked work\n');

    const retry = await f.run();

    expect(retry.status, retry.stderr).toBe(0);
    expect(f.checkout()).toBe('main');
    expect(f.localDefault()).toBe(f.tip);
    expect(f.file('.git/FETCH_HEAD').toString()).toBe('pre-existing FETCH_HEAD\n');
    expect(f.file('unrelated.txt').toString()).toBe('untracked work\n');
  });

  it('preserves an ahead local default branch and recognizes it as already updated', async () => {
    const f = fixture();
    f.local('fetch', '-q', 'origin', 'main');
    f.local('switch', '-q', 'main');
    f.local('merge', '-q', '--ff-only', f.tip);
    f.local('commit', '--allow-empty', '-qm', 'Unpublished default-branch commit');
    const ahead = f.localDefault();
    f.local('switch', '-q', branch);

    const run = await f.run();

    expect(run.status, run.stderr).toBe(0);
    expect(f.checkout()).toBe('main');
    expect(f.localDefault()).toBe(ahead);
  });

  it('creates an absent local default branch only after verifying checkout safety', async () => {
    const f = fixture('merge', 'ide.secret');
    f.local('branch', '-d', 'main');
    f.write('ide.secret', 'ignored local work\n');

    const blocked = await f.run();

    expect(blocked.status).toBe(1);
    expect(blocked.stderr).toContain('would affect a path with local work');
    expect(f.checkout()).toBe(branch);
    expect(f.local('for-each-ref', '--format=%(objectname)', baseRef)).toBe('');
    expect(f.file('ide.secret').toString()).toBe('ignored local work\n');

    rmSync(join(f.worktree, 'ide.secret'));
    f.write('unrelated.txt', 'unrelated file\n');
    const run = await f.run();

    expect(run.status, run.stderr).toBe(0);
    expect(f.checkout()).toBe('main');
    expect(f.localDefault()).toBe(f.tip);
    expect(f.file('unrelated.txt').toString()).toBe('unrelated file\n');
  });

  it.each(['tracked.txt', 'ide.txt', 'ide.secret'])('blocks an update that would overlap %s', async changedPath => {
    const f = fixture('merge', changedPath);
    f.write('tracked.txt', 'staged\n');
    f.local('add', 'tracked.txt');
    f.write('tracked.txt', 'unstaged\n');
    f.write('ide.txt', 'untracked\n');
    f.write('ide.secret', 'ignored\n');
    const status = f.status();
    const index = f.index();

    const run = await f.run();

    expect(run.status).toBe(1);
    expect(run.stderr).toContain('would affect a path with local work');
    expect(f.checkout()).toBe(branch);
    expect(f.localDefault()).toBe(f.base);
    expect(f.localDelivery()).toBe(f.head);
    expect(f.status()).toBe(status);
    expect(f.index()).toEqual(index);
    expect(f.file('tracked.txt').toString()).toBe('unstaged\n');
    expect(f.file('ide.txt').toString()).toBe('untracked\n');
    expect(f.file('ide.secret').toString()).toBe('ignored\n');
  });

  it('leaves the default branch and both checkouts alone when it is in another worktree', async () => {
    const f = fixture();
    const linked = join(f.root, 'linked');
    f.local('worktree', 'add', '-q', linked, 'main');
    const linkedFile = join(linked, 'tracked.txt');
    writeFileSync(linkedFile, 'other worktree edit\n');
    const index = f.index();

    const run = await f.run();

    expect(run.status).toBe(1);
    expect(run.stderr).toContain('in use by another worktree');
    expect(f.checkout()).toBe(branch);
    expect(f.localDefault()).toBe(f.base);
    expect(f.index()).toEqual(index);
    expect(readFileSync(linkedFile, 'utf8')).toBe('other worktree edit\n');
  });

  it('retains the delivery branch when a linked worktree uses it', async () => {
    const f = fixture();
    f.local('switch', '-q', 'main');
    f.local('worktree', 'add', '-q', join(f.root, 'linked'), branch);

    const run = await f.run();

    expect(run.status, run.stderr).toBe(0);
    expect(f.localDefault()).toBe(f.tip);
    expect(f.localDelivery()).toBe(f.head);
  });

  it('leaves unrelated checkouts and a diverged local default branch in place', async () => {
    const f = fixture();
    f.local('switch', '-qc', 'unrelated');
    const unrelated = await f.run();
    expect(unrelated.status).toBe(1);
    expect(unrelated.stderr).toContain('unrelated to the delivery');
    expect(f.checkout()).toBe('unrelated');
    expect(f.localDefault()).toBe(f.base);

    f.local('switch', '-q', 'main');
    f.local('commit', '--allow-empty', '-qm', 'Unpublished default-branch commit');
    const divergent = f.localDefault();
    f.local('switch', '-q', branch);
    const refused = await f.run();
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('cannot fast-forward');
    expect(f.checkout()).toBe(branch);
    expect(f.localDefault()).toBe(divergent);
  });

  it.each([1, null])('retains the branch if GitHub reports a dependency or cleanup fails (%s)', async dependencies => {
    const f = fixture();
    f.replies({}, dependencies);

    const run = await f.run();

    expect(run.status, run.stderr).toBe(0);
    expect(f.localDefault()).toBe(f.tip);
    expect(f.localDelivery()).toBe(f.head);
    expect(JSON.parse(f.calls('gh')[1]!)).toContain('branch=' + branch);
  });

  it.each(['local', 'remote', 'reflog'])('retains the branch with additional %s commits', async location => {
    const f = fixture();
    if (location === 'remote') {
      f.remote('update-ref', deliveryRef, f.tip, f.head);
    } else {
      f.local('commit', '--allow-empty', '-qm', 'Additional local commit');
      if (location === 'reflog') f.local('update-ref', deliveryRef, f.head);
    }
    const localDelivery = f.localDelivery();

    const run = await f.run();

    expect(run.status, run.stderr).toBe(0);
    expect(f.localDefault()).toBe(f.tip);
    expect(f.localDelivery()).toBe(localDelivery);
    expect(f.remote('rev-parse', deliveryRef)).toBe(location === 'remote' ? f.tip : f.head);
  });

  it('keeps the delivery branch if the default ref moves before the cleanup transaction', async () => {
    const f = fixture();

    const run = await f.run({ PR_UPDATE_MOVE_BASE_TO: f.base });

    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toContain('PR branch cleanup:');
    expect(f.localDefault()).toBe(f.base);
    expect(f.localDelivery()).toBe(f.head);
  });

  it('refuses stale GitHub identity, an unverified fetched tip, and a mismatched Git fetch remote', async () => {
    const f = fixture();
    f.replies({ headRefOid: f.base });
    const stale = await f.run();
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain('did not confirm the same merged delivery');
    expect(f.calls('ssh')).toEqual([]);

    f.replies({ mergeCommit: { oid: 'a'.repeat(40) } });
    const missingMerge = await f.run();
    expect(missingMerge.status).toBe(1);
    expect(missingMerge.stderr).toContain('does not contain the verified merge');
    expect(f.calls('ssh')).toHaveLength(2);

    f.replies();
    f.local('remote', 'set-url', 'origin', 'git@github.com:other/widgets.git');
    const mismatched = await f.run();
    expect(mismatched.status).toBe(1);
    expect(mismatched.stderr).toContain('does not resolve to the pinned repository');
    expect(f.calls('ssh')).toHaveLength(2);
    expect(f.checkout()).toBe(branch);
    expect(f.localDefault()).toBe(f.base);
    expect(f.localDelivery()).toBe(f.head);
  });
});
