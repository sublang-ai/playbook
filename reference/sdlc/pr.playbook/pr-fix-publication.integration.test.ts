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

const publication = machineSteps(prMachine).find(({ sourceItem }) => sourceItem === 'pr-4')!;
const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
const repository = 'github.com/acme/widgets';
const repoUrl = `https://${repository}`;
const pullRequestUrl = `${repoUrl}/pull/12`;
const pushUrl = 'git@github.com:acme/widgets.git';
const branch = 'delivery/ci-repair';
const ref = `refs/heads/${branch}`;
const temporary: string[] = [];

type PullRequest = {
  number: number;
  url: string;
  state: string;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  headRepository: { url: string };
};

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pr-fix-publication-'));
  temporary.push(root);
  const worktree = join(root, 'worktree');
  const origin = join(root, 'origin.git');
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
    GIT_SSH_COMMAND: 'pr-fix-ssh',
    GIT_SSH_VARIANT: 'simple',
    PR_FIX_GIT: realGit,
    PR_FIX_ORIGIN: origin,
    PR_FIX_ROOT: root,
    PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(realGit, args, { cwd, env, encoding: 'utf8' }).trim();
  const local = (...args: string[]) => git(worktree, ...args);
  git(root, 'init', '-q', '--bare', '--initial-branch=main', origin);
  git(root, 'init', '-q', '--initial-branch=main', worktree);
  local('config', 'user.name', 'PR Fix Test');
  local('config', 'user.email', 'pr-fix@example.invalid');
  writeFileSync(join(worktree, 'tracked.txt'), 'base\n');
  local('add', 'tracked.txt');
  local('commit', '-qm', 'Base');
  const baseCommit = local('rev-parse', 'HEAD');
  local('remote', 'add', 'origin', origin);
  local('push', '-qu', 'origin', 'main');
  local('switch', '-qc', branch);
  local('commit', '--allow-empty', '-qm', 'Published');
  const prior = local('rev-parse', 'HEAD');
  local('push', '-qu', 'origin', branch);
  local('remote', 'set-url', '--push', 'origin', pushUrl);
  local('commit', '--allow-empty', '-qm', 'Reviewed CI repair');
  const candidate = local('rev-parse', 'HEAD');

  // Real Git runs through a local SSH transport so its ref advertisement,
  // receive hooks and porcelain statuses remain part of the test.
  writeFileSync(join(bin, 'pr-fix-ssh'), [
    '#!/bin/sh',
    '[ "$1" = git@github.com ] || exit 82',
    'case "$2" in',
    `  "git-upload-pack 'acme/widgets.git'"|"git-upload-pack 'Acme/Widgets.git'") exec "$PR_FIX_GIT" upload-pack "$PR_FIX_ORIGIN" ;;`,
    `  "git-receive-pack 'acme/widgets.git'"|"git-receive-pack 'Acme/Widgets.git'") exec "$PR_FIX_GIT" receive-pack "$PR_FIX_ORIGIN" ;;`,
    '  *) exit 83 ;;',
    'esac',
  ].join('\n'), { mode: 0o755 });
  writeFileSync(join(bin, 'git'), [
    '#!/bin/sh',
    'for arg do',
    '  if [ "$arg" = --porcelain ]; then',
    '    printf "%s\\n" "$*" >> "$PR_FIX_ROOT/push.log"',
    '    if [ "$PR_FIX_LOSE_ACK" = 1 ]; then',
    '      "$PR_FIX_GIT" "$@" >/dev/null 2>&1 || exit "$?"',
    '      exit 128',
    '    fi',
    '    break',
    '  fi',
    'done',
    'exec "$PR_FIX_GIT" "$@"',
  ].join('\n'), { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), [
    '#!/usr/bin/env node',
    'const { appendFileSync, existsSync, readFileSync } = require("node:fs");',
    'const args = process.argv.slice(2);',
    'const root = process.env.PR_FIX_ROOT;',
    'const log = root + "/gh.log";',
    'const index = existsSync(log) ? readFileSync(log, "utf8").trim().split("\\n").length : 0;',
    'appendFileSync(log, JSON.stringify(args) + "\\n");',
    'const replies = JSON.parse(readFileSync(root + "/replies.json", "utf8"));',
    'const reply = replies[Math.min(index, replies.length - 1)];',
    'process.stdout.write(JSON.stringify(reply));',
  ].join('\n'), { mode: 0o755 });
  writeFileSync(join(bin, 'sleep'), [
    '#!/bin/sh',
    'printf "%s\\n" "$*" >> "$PR_FIX_ROOT/sleep.log"',
    'if [ "$PR_FIX_INTERRUPT" = 1 ]; then kill -TERM "$PPID"; fi',
  ].join('\n'), { mode: 0o755 });

  const context: PrContext = {
    callerInput: 'Publish the reviewed CI repair.',
    pullRequest: '12',
    pullRequestUrl,
    pullRequestRepository: repository,
    pullRequestBase: 'main',
    deliveryBranch: branch,
    publishedHead: prior,
    reviewedFixHead: candidate,
  };
  const pullRequest: PullRequest = {
    number: 12,
    url: pullRequestUrl,
    state: 'OPEN',
    baseRefName: 'main',
    headRefName: branch,
    headRefOid: prior,
    headRepository: { url: repoUrl },
  };
  function replies(...observations: Partial<PullRequest>[]) {
    const log = join(root, 'gh.log');
    if (existsSync(log)) rmSync(log);
    writeFileSync(join(root, 'replies.json'), JSON.stringify(observations.map(observation => ({
      data: { repository: { url: repoUrl, pullRequest: { ...pullRequest, ...observation } } },
    }))));
  }
  const log = (name: string) => {
    const file = join(root, name + '.log');
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
  };
  const run = (pins: Partial<PrContext> = {}, extraEnv: NodeJS.ProcessEnv = {}) =>
    runScript(boundCommand(publication.input({ ...context, ...pins }) as ScriptInput), worktree, { ...env, ...extraEnv });
  const remoteHead = () => git(origin, 'rev-parse', ref);
  const remoteBranches = () => git(origin, 'for-each-ref', '--format=%(refname)', 'refs');
  return { worktree, origin, local, baseCommit, prior, candidate, log, replies, run, remoteHead, remoteBranches };
}

describe('PR-4 publishes only the pinned reviewed repair through Git', () => {
  it('pushes one explicit ref despite upstream mirror, refspec, and follow-tag settings', async () => {
    const f = fixture();
    f.local('config', 'remote.origin.mirror', 'true');
    f.local('config', 'remote.origin.push', '+refs/heads/*:refs/heads/*');
    f.local('config', 'push.followTags', 'true');
    f.local('branch', 'unrelated');
    f.local('tag', '-am', 'Unpublished tag', 'must-stay-local');
    const refs = f.remoteBranches();
    const tracked = join(f.worktree, 'tracked.txt');
    writeFileSync(tracked, 'staged\n');
    f.local('add', 'tracked.txt');
    writeFileSync(tracked, 'unstaged\n');
    writeFileSync(join(f.worktree, 'ide.txt'), 'untracked\n');
    const status = f.local('status', '--porcelain=v1');
    const index = readFileSync(join(f.worktree, '.git', 'index'));
    f.replies({}, {}, { headRefOid: f.candidate });

    const run = await f.run();
    expect(run.status, run.stderr).toBe(0);
    expect(f.remoteHead()).toBe(f.candidate);
    expect(f.remoteBranches()).toBe(refs);
    expect(f.log('push')).toHaveLength(1);
    const args = f.log('push')[0]!.split(' ');
    expect(args.at(-1)).toBe(f.candidate + ':' + ref);
    expect(args).not.toContain('--force');
    expect(f.log('sleep')).toEqual(['5']);
    expect(f.log('gh').map(line => JSON.parse(line).slice(0, 10))).toEqual(
      Array.from({ length: 3 }, () => [
        'api', 'graphql', '--hostname', 'github.com', '-f', 'owner=acme', '-f', 'name=widgets', '-F', 'number=12',
      ]),
    );
    expect(f.local('rev-parse', 'HEAD')).toBe(f.candidate);
    expect(readFileSync(join(f.worktree, '.git', 'index'))).toEqual(index);
    expect(f.local('status', '--porcelain=v1')).toBe(status);
    expect(readFileSync(tracked, 'utf8')).toBe('unstaged\n');
    expect(readFileSync(join(f.worktree, 'ide.txt'), 'utf8')).toBe('untracked\n');
  });

  it('publishes to a URL-valued tracking remote with GitHub repository casing', async () => {
    const f = fixture();
    f.local('config', `branch.${branch}.remote`, 'git@github.com:Acme/Widgets.git');
    f.replies({}, { headRefOid: f.candidate });
    const run = await f.run();
    expect(run.status, run.stderr).toBe(0);
    expect(f.remoteHead()).toBe(f.candidate);
  });

  it('observes the real remote after a lost push acknowledgement', async () => {
    const f = fixture();
    f.replies({}, { headRefOid: f.candidate });
    const run = await f.run({}, { PR_FIX_LOSE_ACK: '1' });
    expect(run.status, run.stderr).toBe(0);
    expect(f.remoteHead()).toBe(f.candidate);
    expect(f.log('push')).toHaveLength(1);
  });

  it('resumes an interrupted publication while GitHub lags and when both heads already match', async () => {
    const f = fixture();
    f.replies({});
    const interrupted = await f.run({}, { PR_FIX_INTERRUPT: '1' });
    expect(interrupted.status).not.toBe(0);
    expect(f.remoteHead()).toBe(f.candidate);

    f.replies({}, { headRefOid: f.candidate });
    const lagging = await f.run();
    expect(lagging.status, lagging.stderr).toBe(0);
    expect(f.log('gh')).toHaveLength(2);
    expect(f.log('push')).toHaveLength(1);

    f.local('switch', '-q', 'main');
    f.replies({ headRefOid: f.candidate });
    const confirmed = await f.run();
    expect(confirmed.status, confirmed.stderr).toBe(0);
    expect(f.log('gh')).toHaveLength(1);
    expect(f.log('push')).toHaveLength(1);
  });

  it('requires confirmation within twelve observations five seconds apart', async () => {
    const f = fixture();
    f.replies({});
    const run = await f.run();
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('GitHub did not confirm the reviewed revision');
    expect(f.remoteHead()).toBe(f.candidate);
    expect(f.log('push')).toHaveLength(1);
    expect(f.log('gh')).toHaveLength(13);
    expect(f.log('sleep')).toEqual(Array.from({ length: 11 }, () => '5'));
  });

  it.each([
    { number: 13 },
    { url: 'https://github.com/acme/widgets/pull/13' },
    { state: 'CLOSED' },
    { baseRefName: 'release' },
    { headRefName: 'other-branch' },
    { headRepository: { url: 'https://github.com/other/widgets' } },
    { headRefOid: 'a'.repeat(40) },
  ])('refuses a changed GitHub identity or head (%j)', async observation => {
    const f = fixture();
    f.replies(observation);
    const run = await f.run();
    expect(run.status).toBe(1);
    expect(f.remoteHead()).toBe(f.prior);
    expect(f.log('push')).toEqual([]);
  });

  it('refuses an unreviewed checkout, a non-descendant candidate, and a missing or hostile pin', async () => {
    const f = fixture();
    f.replies({});
    const missingPin = await f.run({ reviewedFixHead: '' });
    expect(missingPin.status).toBe(1);
    expect(missingPin.stderr).toContain('invalid delivery pins or reviewed revision');
    expect(f.log('gh')).toEqual([]);
    expect(f.log('push')).toEqual([]);
    f.local('switch', '-q', 'main');
    expect((await f.run()).status).toBe(1);
    expect((await f.run({ reviewedFixHead: f.baseCommit })).status).toBe(1);
    expect((await f.run({ deliveryBranch: '' })).status).toBe(1);
    expect((await f.run({ pullRequestUrl: pullRequestUrl + "'; touch injected; :'" })).status).toBe(1);
    expect(existsSync(join(f.worktree, 'injected'))).toBe(false);
    expect(f.remoteHead()).toBe(f.prior);
    expect(f.log('push')).toEqual([]);
  });

  it('refuses a divergent remote head and a GitHub candidate absent from the remote ref', async () => {
    const f = fixture();
    f.replies({ headRefOid: f.candidate });
    expect((await f.run()).status).toBe(1);

    f.local('switch', '-qc', 'concurrent', f.prior);
    f.local('commit', '--allow-empty', '-qm', 'An independent remote change');
    const concurrent = f.local('rev-parse', 'HEAD');
    f.local('push', '-q', f.origin, concurrent + ':' + ref);
    f.local('switch', '-q', branch);
    f.replies({});
    expect((await f.run()).status).toBe(1);
    expect(f.remoteHead()).toBe(concurrent);
    expect(f.log('push')).toEqual([]);
  });

  it('refuses multiple push URLs and a Git URL rewrite on the confirmed destination', async () => {
    const f = fixture();
    f.replies({});
    f.local('config', '--add', 'remote.origin.pushurl', 'https://github.com/other/widgets.git');
    expect((await f.run()).status).toBe(1);
    f.local('config', '--unset-all', 'remote.origin.pushurl');
    f.local('config', 'remote.origin.pushurl', repoUrl + '.git');
    f.local('config', `url.${pushUrl}.insteadOf`, repoUrl + '.git');
    f.local('config', `url.${f.origin}.insteadOf`, pushUrl);
    const run = await f.run();
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Git rewrites the confirmed repository URL');
    expect(f.remoteHead()).toBe(f.prior);
    expect(f.log('push')).toEqual([]);
  });

  it('validates pushInsteadOf when resolving the pinned GitHub URL without an upstream', async () => {
    const f = fixture();
    f.replies({});
    f.local('config', '--unset', `branch.${branch}.remote`);
    f.local('config', 'url.git@github.com:other/widgets.git.pushInsteadOf', repoUrl + '.git');
    expect((await f.run()).status).toBe(1);
    expect(f.log('push')).toEqual([]);
    f.local('config', '--unset', 'url.git@github.com:other/widgets.git.pushInsteadOf');
    f.local('config', `url.${pushUrl}.pushInsteadOf`, repoUrl + '.git');
    f.replies({}, { headRefOid: f.candidate });
    const run = await f.run();
    expect(run.status, run.stderr).toBe(0);
    expect(f.remoteHead()).toBe(f.candidate);
  });

  it('reports a real receive-hook rejection with the original remote ref intact', async () => {
    const f = fixture();
    writeFileSync(join(f.origin, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    f.replies({});
    const run = await f.run();
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('[remote rejected]');
    expect(f.remoteHead()).toBe(f.prior);
    expect(f.log('push')).toHaveLength(1);
    const observations = f.log('gh').map(line => JSON.parse(line));
    expect(observations).toHaveLength(2);
    expect(observations[1]).toEqual(observations[0]);
    expect(observations[0].slice(0, 10)).toEqual([
      'api', 'graphql', '--hostname', 'github.com', '-f', 'owner=acme', '-f', 'name=widgets', '-F', 'number=12',
    ]);
    expect(f.log('sleep')).toEqual([]);
  });
});
