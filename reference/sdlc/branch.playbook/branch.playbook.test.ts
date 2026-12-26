// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';
import createPlaybookRuntime, {
  type PlaybookPorts, type PlaybookRuntime, type PlaybookRuntimeSnapshot,
  type PlaybookSession, type PlayerResult,
} from '../../branch/playbooks/branch/branch.playbook/branch.playbook.js';
import { branchMachine } from '../../branch/playbooks/branch/branch.playbook/branch.fsm.js';
import branchPlaybookRegistryEntry, {
  branchCopyPasteGuardNames, branchStateCountLabels, validateBranchOptions,
} from '../../branch/playbooks/branch/branch.playbook/branch.registry.js';
import { stateOf } from './branch.fsm.introspect.js';

vi.setConfig({ testTimeout: 60_000 });
const BRANCH_NAME = 'issue-12-fix-retry';
const GITHUB_REPO = 'github.com/example/retry-cli';
const ISSUE_SUMMARY = 'Issue #12: the retry loop never backs off; two comments ask for jitter.';
const NEW_BRANCH = {
  guard: 'newBranch', branch: BRANCH_NAME, issueNumber: '12', issueSummary: ISSUE_SUMMARY,
  deliveryRemote: 'origin', deliveryRepository: GITHUB_REPO, deliveryBase: ':default',
} as const;
function continuation(branch = 'feature/retry-fix') {
  const { issueNumber: _issueNumber, ...fields } = NEW_BRANCH;
  return { ...fields, guard: 'continueBranch', branch };
}
type PlayerFixture = PlayerResult & { readonly commits?: true };
interface Fixtures { players: PlayerFixture[]; judges: unknown[]; dirty: boolean; unborn: boolean; plain: boolean }
// Calls are told apart by the item they carry out.
const READ_HEAD = stateOf(branchMachine, 'branch-20');
const NAMING = stateOf(branchMachine, 'branch-1');
const CHECK_NEW = stateOf(branchMachine, 'branch-14');
const CREATE = stateOf(branchMachine, 'branch-15');
const CHECK_EXISTING = stateOf(branchMachine, 'branch-16');
const HEAD_UNREADABLE = 'Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry.';
const execFileAsync = promisify(execFile);
const realGit = (await execFileAsync('which', ['git'])).stdout.trim();
const tempDirs: string[] = [];
const ORIGINAL_ENV = {
  PATH: process.env.PATH, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
};
afterEach(async () => {
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  await Promise.all(tempDirs.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});
async function git(repo: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(realGit, ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' });
  return stdout.trim();
}
// The only substitutes are GitHub and transport. Every local Git operation and
// every compiled script runs as a real process through the linked runtime.
async function harness(fixtures: Partial<Fixtures> = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'branch-runtime-')));
  tempDirs.push(root);
  const repo = join(root, 'repo');
  const remote = join(root, 'remote.git');
  const shim = join(root, 'bin');
  await Promise.all([mkdir(repo), mkdir(shim)]);
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  if (!fixtures.plain) {
    await git(repo, 'init', '--quiet', '--initial-branch=main');
    await git(root, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
    await git(repo, 'config', 'user.name', 'BRANCH Test');
    await git(repo, 'config', 'user.email', 'branch@example.invalid');
    await writeFile(join(repo, 'base.txt'), 'base\n');
    await git(repo, 'add', '--all');
    if (!fixtures.unborn) await git(repo, 'commit', '--quiet', '-m', 'base');
    await git(repo, 'remote', 'add', 'origin', `https://${GITHUB_REPO}.git`);
  }
  if (fixtures.dirty) {
    await writeFile(join(repo, 'base.txt'), 'staged contents\n');
    await git(repo, 'add', 'base.txt');
    await writeFile(join(repo, 'base.txt'), 'unstaged contents\n');
    await writeFile(join(repo, 'scratch.txt'), 'untracked contents\n');
  }
  const baseCommit = fixtures.unborn || fixtures.plain ? '' : await git(repo, 'rev-parse', 'HEAD');
  const controlPath = join(root, 'control.json');
  const logPath = join(root, 'commands.jsonl');
  const control = {
    auth: true, repository: 'example/retry-cli', defaultBranch: 'main',
    repoFailure: false, remoteFailure: false, checkoutFailure: false,
    detachAfterCheckout: false,
  };
  const update = async (changes: Partial<typeof control>) => {
    Object.assign(control, changes);
    await writeFile(controlPath, JSON.stringify(control));
  };
  await update({});
  const wrapper = `#!${process.execPath}
const fs = require('node:fs');
const cp = require('node:child_process');
const args = process.argv.slice(2);
const tool = require('node:path').basename(process.argv[1]);
const control = JSON.parse(fs.readFileSync(${JSON.stringify(controlPath)}, 'utf8'));
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({tool,args,cwd:process.cwd()})+'\\n');
if (tool === 'gh') {
  if (args[0] === 'auth' && args[1] === 'status') process.exit(control.auth ? 0 : 1);
  if (args[0] === 'repo' && args[1] === 'view') {
    if (control.repoFailure) process.exit(1);
    console.log(JSON.stringify({nameWithOwner:control.repository,defaultBranchRef:{name:control.defaultBranch}}));
    process.exit(0);
  }
  console.error('unexpected gh command'); process.exit(99);
}
if (args[0] === 'ls-remote' && !args.includes('--get-url')) {
  if (control.remoteFailure) { console.error('remote lookup failed'); process.exit(128); }
  const urlIndex = args.indexOf('--') >= 0 ? args.indexOf('--')+1 : 2;
  args[urlIndex] = ${JSON.stringify(remote)};
}
if (args[0] === 'switch' && args.includes('-c') && control.checkoutFailure) {
  console.error('checkout deliberately failed'); process.exit(1);
}
const result = cp.spawnSync(${JSON.stringify(realGit)}, args, {stdio:'inherit'});
if (result.status === 0 && args[0] === 'switch' && args.includes('-c') && control.detachAfterCheckout)
  cp.spawnSync(${JSON.stringify(realGit)}, ['checkout','--quiet','--detach','HEAD'], {stdio:'inherit'});
process.exit(result.status === null ? 1 : result.status);
`;
  await Promise.all(['gh', 'git'].map(async (name) => {
    const path = join(shim, name); await writeFile(path, wrapper); await chmod(path, 0o755);
  }));
  process.env.PATH = `${shim}${delimiter}${ORIGINAL_ENV.PATH ?? ''}`;
  const players = [...(fixtures.players ?? [{ status: 'ok', finalText: 'Use the selected name. This presentation is not a script result.' }])];
  const judges = [...(fixtures.judges ?? [NEW_BRANCH])];
  const playerCalls: Array<{ playerId: string; prompt: string; resume: string | false }> = [];
  const judgePrompts: string[] = [];
  const statuses: string[] = [];
  const telemetry: Array<{ topic: string; payload: unknown }> = [];
  const ports: PlaybookPorts = {
    async callPlayer(playerId, prompt, _signal, options) {
      playerCalls.push({ playerId, prompt, resume: options.resume });
      const fixture = players.shift();
      if (fixture === undefined) throw new Error('missing player fixture');
      const { commits, ...result } = fixture;
      if (commits) await git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'foreign');
      return result;
    },
    async callCaptain() { throw new Error('BRANCH has no direct Captain state'); },
    async callJudge(prompt) {
      judgePrompts.push(prompt);
      if (judges.length === 0) throw new Error('missing judge fixture');
      return JSON.stringify(judges.shift());
    },
    async callPlaybook() { throw new Error('BRANCH must not call another playbook'); },
    async emitStatus(message) { statuses.push(message); },
    async emitTelemetry(event) { telemetry.push(event); },
  };
  return {
    repo, remote, baseCommit, ports, playerCalls, judgePrompts, statuses, telemetry, update,
    async commands(): Promise<Array<{ tool: string; args: string[]; cwd: string }>> {
      return (await readFile(logPath, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
    },
  };
}
type BranchHarness = Awaited<ReturnType<typeof harness>>;
function linkedRuntime(): PlaybookRuntime {
  return branchPlaybookRegistryEntry.createRuntime(validateBranchOptions({}));
}
// The host names the folder the run works in. The test process stays in another.
function rootSession(host: BranchHarness, ports: PlaybookPorts = host.ports): PlaybookSession {
  return {
    sessionId: '40000000-0000-4000-8000-000000000001', playbookId: 'branch',
    rootSessionId: '40000000-0000-4000-8000-000000000001', depth: 0, cwd: host.repo,
    roleBindings: { coder: { playerId: 'dev.coder', promptIdentity: 'GPT-5.6 Sol' } }, ports,
  };
}
function acceptedOutcomes(host: BranchHarness): unknown[] {
  return host.telemetry.filter(({ topic }) => topic === 'playbook.trace')
    .map(({ payload }) => payload as { type?: string; payload?: unknown })
    .filter(({ type }) => type === 'outcome.accepted').map(({ payload }) => payload);
}
function scripts(host: BranchHarness) {
  return host.telemetry.filter(({ topic }) => topic === 'playbook.script').map(({ payload }) => payload as {
    stateId: string; sourceItem: string; command: string; exitStatus: number; output: string;
  });
}
function ran(host: BranchHarness): Array<[string, number]> {
  return scripts(host).map(({ stateId, exitStatus }) => [stateId, exitStatus]);
}
async function projection(host: BranchHarness) {
  return {
    head: await git(host.repo, 'rev-parse', 'HEAD'), index: await git(host.repo, 'ls-files', '--stage'),
    status: await git(host.repo, 'status', '--porcelain=v1'),
    base: await readFile(join(host.repo, 'base.txt'), 'utf8'),
    scratch: await readFile(join(host.repo, 'scratch.txt'), 'utf8').catch(() => null),
  };
}
function terminalOf(result: Awaited<ReturnType<PlaybookRuntime['handleBossInput']>>) {
  expect(result.outcome).toBe('terminal');
  if (result.outcome !== 'terminal') throw new Error('expected terminal');
  const states = branchMachine.config.states as Record<string, { description?: string }>;
  expect(result.stateDescription).toBe(states[result.terminal.stateId]?.description);
  expect(result.terminal.description).toBe(result.stateDescription);
  expect(result.stateDescription).toBeTruthy();
  return result;
}
async function run(host: BranchHarness, request = 'Fix #12.', ports = host.ports) {
  const runtime = linkedRuntime();
  await runtime.init(rootSession(host, ports));
  try { return terminalOf(await runtime.handleBossInput({ text: request, signal: new AbortController().signal })); }
  finally { await runtime.dispose(); }
}
const ACCEPTED_TARGETS: Readonly<Record<string, string>> = {
  newBranch: CHECK_NEW, continueBranch: CHECK_EXISTING, needsBossReply: 'awaitBossReply', refused: 'refusedByCoder',
};
function accepted(guard: string) {
  return { source: NAMING, target: ACCEPTED_TARGETS[guard], acceptedOutcome: guard };
}

describe('linked BRANCH runtime', () => {
  it('advertises schema 4 and its naming round, and takes its folder from the session alone', async () => {
    const host = await harness();
    expect(branchStateCountLabels).toEqual({ [NAMING]: 'branching round' });
    expect(branchCopyPasteGuardNames).toEqual(['newBranch', 'continueBranch']);
    expect(branchPlaybookRegistryEntry).toMatchObject({
      id: 'branch', command: 'branch', artifactSchema: 4,
      runtimeProfile: { kind: 'shared-factory', compat: { artifactSchema: 4, runtimeAbi: 1 } },
      requiredRoleIds: ['coder'], concurrentRoleSets: [],
    });
    expect(branchPlaybookRegistryEntry).not.toHaveProperty('repositoryEntry');
    expect(branchPlaybookRegistryEntry.runtimeProfile.compat).toBe(createPlaybookRuntime.compat);
    expect(validateBranchOptions(undefined)).toEqual({});
    expect(() => validateBranchOptions({ cwd: host.repo })).toThrow('captain.options.playbooks.branch.options.cwd');
    expect(() => createPlaybookRuntime({ cwd: host.repo } as never)).toThrow(/runtime options.cwd is not declared/);
    const { cwd: _cwd, ...withoutFolder } = rootSession(host);
    await expect(linkedRuntime().init(withoutFolder)).rejects.toThrow(/must name the absolute cwd/);
  });

  it.each([
    { dirty: false, representation: 'numeric', issueNumber: 12, noIssue: 0 },
    { dirty: true, representation: 'padded decimal', issueNumber: '0012', noIssue: '000' },
  ])('preserves clean/dirty Git through both new naming forms and exact continuation (issue numbers=$representation)', async ({ dirty, issueNumber, noIssue }) => {
    for (const mode of ['issue', 'request', 'continue'] as const) {
      const branch = mode === 'issue' ? BRANCH_NAME : mode === 'request' ? 'jitter-cli-retries' : "feature/retry's;$()";
      const candidate = mode === 'continue' ? continuation(branch) : { ...NEW_BRANCH, branch, issueNumber: mode === 'issue' ? issueNumber : noIssue };
      const host = await harness({ dirty, judges: [candidate] });
      if (mode === 'continue') await git(host.repo, 'switch', '--quiet', '-c', branch);
      const before = await projection(host);
      const refs = (await git(host.repo, 'show-ref')).split('\n').sort();
      const result = await run(host, mode === 'continue' ? `Finish the delivery on branch ${branch}.` : mode === 'issue' ? 'Fix #12.' : 'Add jitter to CLI retries.');
      const stateId = mode === 'continue' ? 'continued' : 'branched';
      expect(result.terminal).toMatchObject({ stateId, kind: 'success' });
      expect(result.output).toEqual({ status: stateId, branch, baseRevision: host.baseCommit, issueSummary: ISSUE_SUMMARY });
      expect(await git(host.repo, 'symbolic-ref', 'HEAD')).toBe(`refs/heads/${branch}`);
      expect(await projection(host)).toEqual(before);
      expect((await git(host.repo, 'show-ref')).split('\n').sort()).toEqual(mode === 'continue' ? refs : [...refs, `${host.baseCommit} refs/heads/${branch}`].sort());
      expect(host.playerCalls).toHaveLength(1);
      expect(host.judgePrompts).toHaveLength(1);
      expect(acceptedOutcomes(host)).toEqual([accepted(candidate.guard)]);
      expect(host.statuses).toContain(`→ ${candidate.guard}`);
      expect(ran(host)).toEqual(mode === 'continue' ? [[READ_HEAD, 0], [CHECK_EXISTING, 0]] : [[READ_HEAD, 0], [CHECK_NEW, 0], [CREATE, 0]]);
      if (mode !== 'continue') {
        for (const { command } of scripts(host).slice(1)) {
          expect(command).toMatch(mode === 'issue' ? /^issue='12'$/m : /^issue='0'$/m);
        }
      }
      const commands = await host.commands();
      expect(process.cwd()).not.toBe(host.repo);
      expect(commands.every(({ cwd }) => cwd === host.repo)).toBe(true);
      expect(commands.filter(({ tool }) => tool === 'gh').map(({ args }) => args)).toContainEqual(['auth', 'status', '--hostname', 'github.com']);
      expect(commands.filter(({ tool }) => tool === 'gh').map(({ args }) => args)).toContainEqual(['repo', 'view', GITHUB_REPO, '--json', 'nameWithOwner,defaultBranchRef']);
      const switches = commands.filter(({ tool, args }) => tool === 'git' && args[0] === 'switch');
      expect(switches).toHaveLength(mode === 'continue' ? 0 : 1);
      if (mode !== 'continue') expect(commands.map(({ args }) => args)).toContainEqual(['ls-remote', '--heads', '--', `https://${GITHUB_REPO}.git`, `refs/heads/${branch}`]);
      expect(JSON.stringify(result.output)).not.toContain('presentation');
    }
  });

  it('takes the same steps as a nested BRANCH', async () => {
    const host = await harness({ dirty: true });
    const runtime = linkedRuntime();
    const parentId = '50000000-0000-4000-8000-000000000002';
    await runtime.init({ ...rootSession(host), rootSessionId: parentId, parentSessionId: parentId, parentCallId: 'delivery-entry', depth: 1 });
    const before = await projection(host);
    const result = terminalOf(await runtime.handleBossInput({ text: 'Fix #12.', signal: new AbortController().signal }));
    expect(result.output).toEqual({ status: 'branched', branch: BRANCH_NAME, baseRevision: host.baseCommit, issueSummary: ISSUE_SUMMARY });
    expect(await projection(host)).toEqual(before);
    expect(ran(host)).toEqual([[READ_HEAD, 0], [CHECK_NEW, 0], [CREATE, 0]]);
    expect(host.playerCalls).toHaveLength(1);
    expect(host.judgePrompts).toHaveLength(1);
    await runtime.dispose();
  });

  it.each([
    ['bare issue', 'Fix #12.'],
    ['issue URL', `Fix https://${GITHUB_REPO}/issues/12.`],
    ['prior issue facts', `Fix #12. Successfully read issue and comments: ${ISSUE_SUMMARY}`],
  ])('names a settled request once with %s context', async (_label, request) => {
    const host = await harness();
    await run(host, request);
    expect(host.playerCalls).toHaveLength(1);
    expect(host.playerCalls[0]).toMatchObject({ playerId: 'coder', resume: false });
    const prompt = host.playerCalls[0]!.prompt;
    expect(prompt).toContain(request);
    expect(prompt).toMatch(/read.only/);
    expect(prompt).toContain('gh issue view --comments --json title,body,comments');
    expect(prompt).toContain('--repo');
    expect(prompt).toMatch(/reuse|Reuse/);
    expect(prompt).toContain('issue-N-short-kebab-slug');
    expect(prompt).toMatch(/explicit/i);
    expect(host.judgePrompts).toHaveLength(1);
    expect(host.judgePrompts[0]).not.toContain('baseRevision');
    expect(host.judgePrompts[0]).toContain('newBranch');
    expect(host.judgePrompts[0]).toContain('continueBranch');
    expect((await host.commands()).filter(({ tool }) => tool === 'gh').every(({ args }) => args[0] !== 'issue')).toBe(true);
  });

  it.each(['unborn', 'plain'] as const)('parks before any player where Git can read no commit at HEAD (%s)', async (kind) => {
    const host = await harness({ [kind]: true });
    const runtime = linkedRuntime();
    await runtime.init(rootSession(host));
    const result = await runtime.handleBossInput({ text: 'Fix #12.', signal: new AbortController().signal });
    expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' }, error: { message: HEAD_UNREADABLE } });
    expect(host.playerCalls).toEqual([]);
    expect(host.judgePrompts).toEqual([]);
    expect(ran(host)).toEqual([[READ_HEAD, 1]]);
    expect(scripts(host)[0]!.output).toContain('Git can read no commit at HEAD: this work needs one.');
    if (kind === 'plain') {
      expect(await readdir(host.repo)).toEqual([]);
    } else {
      expect(await git(host.repo, 'symbolic-ref', 'HEAD')).toBe('refs/heads/main');
      // Once there is a commit, the same request goes on from the reading.
      await git(host.repo, 'commit', '--quiet', '-m', 'first');
      const retried = await runtime.apply!({ actionId: 'retry:BOSS_INTENT', key: 'retry', signal: new AbortController().signal });
      if (retried.disposition !== 'executed') throw new Error('expected retry');
      expect(terminalOf(retried.run).output).toEqual({ status: 'branched', branch: BRANCH_NAME, baseRevision: await git(host.repo, 'rev-parse', 'HEAD'), issueSummary: ISSUE_SUMMARY });
      expect(host.playerCalls[0]!.prompt).toContain('Fix #12.');
    }
    await runtime.dispose();
  });

  it('returns the complete unreadable-issue refusal without running a check', async () => {
    const report = 'GitHub denied access to issue #12 and its comments.\nNo name can be selected.';
    const host = await harness({ players: [{ status: 'ok', finalText: report }], judges: [{ guard: 'refused' }] });
    const before = await projection(host);
    const result = await run(host);
    expect(result.terminal).toMatchObject({ stateId: 'refusedByCoder', kind: 'failure' });
    expect(result.output).toEqual({ status: 'refused', coderOutput: report });
    expect(ran(host)).toEqual([[READ_HEAD, 0]]);
    expect(acceptedOutcomes(host)).toEqual([accepted('refused')]);
    expect(host.statuses).toContain('→ refused');
    expect(await projection(host)).toEqual(before);
  });

  const refusalCases = [
    'authentication', 'repository lookup', 'repository mismatch', 'push mismatch', 'base mismatch',
    'missing default', 'HEAD drift', 'commit by Coder', 'invalid literal', 'invalid issue name', 'invalid request name',
    'local collision', 'remote collision', 'remote lookup', 'current branch collision',
    'missing continuation', 'different continuation', 'detached continuation', 'default continuation',
  ] as const;
  it.each(refusalCases)('refuses %s mechanically without switching, creation or fallback', async (obstacle) => {
    const isContinuation = obstacle.includes('continuation');
    let candidate: Record<string, string> = isContinuation ? continuation() : { ...NEW_BRANCH };
    if (obstacle === 'invalid literal') candidate.branch = 'issue-12-bad..ref';
    if (obstacle === 'invalid issue name') candidate.branch = 'issue-13-other';
    if (obstacle === 'invalid request name') candidate = { ...NEW_BRANCH, issueNumber: '0', branch: 'Feature/retry' };
    if (obstacle === 'base mismatch') candidate.deliveryBase = 'stable';
    if (obstacle === 'current branch collision') candidate = { ...NEW_BRANCH, branch: 'main', issueNumber: '0' };
    if (obstacle === 'default continuation') candidate = continuation('main');
    const host = await harness({
      dirty: true, judges: [candidate],
      ...(obstacle === 'commit by Coder' ? { players: [{ status: 'ok', finalText: 'Named, and committed.', commits: true }] } : {}),
    });
    if (obstacle === 'authentication') await host.update({ auth: false });
    if (obstacle === 'repository lookup') await host.update({ repoFailure: true });
    if (obstacle === 'repository mismatch') await host.update({ repository: 'example/another-repo' });
    if (obstacle === 'push mismatch') await git(host.repo, 'remote', 'set-url', '--push', 'origin', 'https://github.com/example/another-repo.git');
    if (obstacle === 'missing default') await host.update({ defaultBranch: '' });
    if (obstacle === 'local collision') await git(host.repo, 'branch', BRANCH_NAME);
    if (obstacle === 'remote collision') await git(host.repo, 'push', '--quiet', host.remote, `HEAD:refs/heads/${BRANCH_NAME}`);
    if (obstacle === 'remote lookup') await host.update({ remoteFailure: true });
    if (obstacle === 'different continuation' || obstacle === 'detached continuation') await git(host.repo, 'branch', candidate.branch!);
    if (obstacle === 'detached continuation') await git(host.repo, 'checkout', '--quiet', '--detach', 'HEAD');
    const before = await projection(host);
    let refs = await git(host.repo, 'show-ref');
    const remoteRefs = await git(host.remote, 'for-each-ref');
    let checkBaseline = before;
    const ports: PlaybookPorts = {
      ...host.ports,
      async recordStep(step) {
        if (step.kind !== 'script' || step.result !== undefined || step.stateId !== CHECK_NEW) return;
        if (obstacle === 'HEAD drift') await git(host.repo, 'commit', '--quiet', '--allow-empty', '-m', 'concurrent HEAD');
        if (obstacle === 'HEAD drift' || obstacle === 'commit by Coder') {
          checkBaseline = await projection(host);
          refs = await git(host.repo, 'show-ref');
        }
      },
    };
    const result = await run(host, isContinuation ? `Finish delivery on ${candidate.branch}.` : 'Fix #12.', ports);
    expect(result.terminal).toMatchObject({ stateId: isContinuation ? 'continuationChecksFailed' : 'newBranchChecksFailed', kind: 'failure' });
    expect(result.output).toEqual({ status: 'refused', reason: isContinuation ? 'continuation-checks-failed' : 'new-branch-checks-failed' });
    expect(await projection(host)).toEqual(checkBaseline);
    expect(await git(host.repo, 'show-ref')).toBe(refs);
    expect(await git(host.remote, 'for-each-ref')).toBe(remoteRefs);
    expect(host.playerCalls).toHaveLength(1);
    expect(host.judgePrompts).toHaveLength(1);
    expect(ran(host)).toEqual([[READ_HEAD, 0], [isContinuation ? CHECK_EXISTING : CHECK_NEW, 1]]);
    expect((await host.commands()).filter(({ args }) => args[0] === 'switch')).toEqual([]);
    expect(acceptedOutcomes(host)).toEqual([accepted(candidate.guard!)]);
  });

  it.each(['checkout fails', 'checkout confirmation fails', 'HEAD changes', 'local name appears', 'remote name appears', 'push destination changes', 'remote lookup fails'] as const)(
    'rechecks the write step and returns checkoutUnconfirmed when %s', async (failure) => {
      const host = await harness({ dirty: true });
      if (failure === 'checkout fails') await host.update({ checkoutFailure: true });
      if (failure === 'checkout confirmation fails') await host.update({ detachAfterCheckout: true });
      let baseline = await projection(host);
      const ports: PlaybookPorts = {
        ...host.ports,
        async recordStep(step) {
          if (step.kind !== 'script' || step.stateId !== CREATE || step.result !== undefined) return;
          if (failure === 'HEAD changes') { await git(host.repo, 'commit', '--quiet', '--allow-empty', '-m', 'concurrent HEAD'); baseline = await projection(host); }
          if (failure === 'local name appears') await git(host.repo, 'branch', BRANCH_NAME);
          if (failure === 'remote name appears') await git(host.repo, 'push', '--quiet', host.remote, `HEAD:refs/heads/${BRANCH_NAME}`);
          if (failure === 'push destination changes') await git(host.repo, 'remote', 'set-url', '--push', 'origin', 'https://github.com/example/other.git');
          if (failure === 'remote lookup fails') await host.update({ remoteFailure: true });
        },
      };
      const result = await run(host, 'Fix #12.', ports);
      expect(result.terminal).toMatchObject({ stateId: 'checkoutUnconfirmed', kind: 'failure' });
      expect(result.output).toEqual({ status: 'checkout-unconfirmed', branch: BRANCH_NAME });
      expect(await projection(host)).toEqual(baseline);
      expect(ran(host)).toEqual([[READ_HEAD, 0], [CHECK_NEW, 0], [CREATE, 1]]);
      expect(host.playerCalls).toHaveLength(1);
      expect(host.judgePrompts).toHaveLength(1);
    },
  );

  it.each([
    { resumed: true, restored: false }, { resumed: false, restored: false },
    { resumed: true, restored: true }, { resumed: false, restored: true },
  ])('asks once before any check and goes on with the answer (resumed=$resumed, new process=$restored)', async ({ resumed, restored }) => {
    const question = 'Which repository should receive the branch for issue #12?';
    const request = 'Fix #12 in either repository.';
    const answer = `Use ${GITHUB_REPO} against main.`;
    const host = await harness({
      players: [
        { status: 'ok', finalText: question, ...(resumed ? { resumeToken: 'coder-question' } : {}) },
        { status: 'ok', finalText: 'Use the issue branch.', resumeToken: 'coder-named' },
      ], judges: [{ guard: 'needsBossReply' }, { type: 'BOSS_REPLY' }, NEW_BRANCH],
    });
    let runtime = linkedRuntime();
    await runtime.init(rootSession(host));
    const before = await projection(host);
    const parked = await runtime.handleBossInput({ text: request, signal: new AbortController().signal });
    expect(parked).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
    expect(ran(host)).toEqual([[READ_HEAD, 0]]);
    expect(await projection(host)).toEqual(before);
    const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
    expect(saved.pendingBossQuestions).toEqual([{ questionId: NAMING, asker: { kind: 'role', roleId: 'coder' }, question, sourceItem: 'branch-1' }]);
    expect(acceptedOutcomes(host)).toEqual([accepted('needsBossReply')]);
    expect(host.statuses.filter((line) => line.includes(question))).toEqual([`coder asks: ${question}`]);
    if (restored) {
      await runtime.dispose();
      runtime = linkedRuntime();
      await runtime.restore!(rootSession(host), saved);
    }
    const result = terminalOf(await runtime.handleBossInput({ text: answer, signal: new AbortController().signal }));
    expect(result.output).toEqual({ status: 'branched', branch: BRANCH_NAME, baseRevision: host.baseCommit, issueSummary: ISSUE_SUMMARY });
    expect(host.playerCalls.map(({ resume }) => resume)).toEqual([false, resumed ? 'coder-question' : false]);
    const prompt = host.playerCalls[1]!.prompt;
    expect(prompt).toContain(`Boss ⟶\n${answer}`);
    expect(prompt.includes(`? ⟶\n${question}`)).toBe(!resumed);
    expect(prompt).toContain(request);
    expect(acceptedOutcomes(host)).toEqual([accepted('needsBossReply'), accepted('newBranch')]);
    // The revision read at entry serves both exchanges.
    expect(ran(host)).toEqual([[READ_HEAD, 0], [CHECK_NEW, 0], [CREATE, 0]]);
    await runtime.dispose();
  });

  it('keeps the entry revision through a question, so the checks refuse where HEAD moved before the answer', async () => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Which repository?' }, { status: 'ok', finalText: 'Use the issue branch.' }],
      judges: [{ guard: 'needsBossReply' }, { type: 'BOSS_REPLY' }, NEW_BRANCH],
    });
    const runtime = linkedRuntime();
    await runtime.init(rootSession(host));
    await runtime.handleBossInput({ text: 'Fix #12.', signal: new AbortController().signal });
    await git(host.repo, 'commit', '--quiet', '--allow-empty', '-m', 'while Boss thinks');
    const result = terminalOf(await runtime.handleBossInput({ text: 'That one.', signal: new AbortController().signal }));
    expect(result.output).toEqual({ status: 'refused', reason: 'new-branch-checks-failed' });
    expect(ran(host)).toEqual([[READ_HEAD, 0], [CHECK_NEW, 1]]);
    expect((await host.commands()).filter(({ args }) => args[0] === 'switch')).toEqual([]);
    await runtime.dispose();
  });

  it('lets Boss take up the naming again from its question with the revision it began with', async () => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Which repository?' }, { status: 'ok', finalText: 'Use the issue branch.' }],
      judges: [{ guard: 'needsBossReply' }, NEW_BRANCH],
    });
    const runtime = linkedRuntime();
    await runtime.init(rootSession(host));
    await runtime.handleBossInput({ text: 'Fix #12.', signal: new AbortController().signal });
    // No other step can be jumped to: each needs what an earlier one established.
    expect(runtime.describe!().actions.map(({ id }) => id)).toEqual([`jump:${NAMING}`]);
    const jumped = await runtime.apply!({ actionId: `jump:${NAMING}`, key: 'jump', signal: new AbortController().signal });
    if (jumped.disposition !== 'executed') throw new Error('expected jump');
    expect(terminalOf(jumped.run).output).toMatchObject({ status: 'branched', baseRevision: host.baseCommit });
    expect(ran(host)).toEqual([[READ_HEAD, 0], [CHECK_NEW, 0], [CREATE, 0]]);
    await runtime.dispose();
  });

  it('takes a corrected judge reply for the same Coder reply', async () => {
    const host = await harness({ judges: [{ ...NEW_BRANCH, issueNumber: 'twelve' }, NEW_BRANCH] });
    const result = await run(host);
    expect(result.output).toEqual({ status: 'branched', branch: BRANCH_NAME, baseRevision: host.baseCommit, issueSummary: ISSUE_SUMMARY });
    expect(host.playerCalls).toHaveLength(1);
    expect(host.judgePrompts).toHaveLength(2);
    expect(acceptedOutcomes(host)).toEqual([accepted('newBranch')]);
  });

  it.each([
    { ...NEW_BRANCH, baseRevision: 'deadbeef' },
    { ...NEW_BRANCH, issueNumber: -1 },
    { ...NEW_BRANCH, issueNumber: 'twelve' },
    { ...continuation(), issueNumber: '12' },
  ])('rejects an invalid candidate after one correction, with no check run (%j)', async (candidate) => {
    const host = await harness({ judges: [candidate, candidate] });
    const runtime = linkedRuntime();
    await runtime.init(rootSession(host));
    const result = await runtime.handleBossInput({ text: 'Fix #12.', signal: new AbortController().signal });
    expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(host.playerCalls).toHaveLength(1);
    expect(host.judgePrompts).toHaveLength(2);
    expect(acceptedOutcomes(host)).toEqual([]);
    expect(ran(host)).toEqual([[READ_HEAD, 0]]);
    expect(runtime.describe!().lastError!.message).not.toBe(HEAD_UNREADABLE);
    expect(host.statuses.some((line) => /^→ (newBranch|continueBranch|refused|needsBossReply)$/.test(line))).toBe(false);
    expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:adjudication', 'retry:step', `jump:${NAMING}`]);
    await runtime.dispose();
  });

  it('restarts a failed naming call with fresh caller context', async () => {
    const host = await harness({
      players: [{ status: 'error', error: 'coder transport failed' }, { status: 'ok', finalText: 'Use issue-12-fix-retry.' }],
      judges: [{ type: 'BOSS_INTENT' }, NEW_BRANCH],
    });
    const runtime = linkedRuntime();
    await runtime.init(rootSession(host));
    const failed = await runtime.handleBossInput({ text: 'Branch for the old issue.', signal: new AbortController().signal });
    expect(failed.outcome).toBe('failed');
    expect(runtime.describe!().lastError).toMatchObject({ message: 'coder transport failed' });
    expect(runtime.describe!().actions.map(({ id }) => id)).toEqual(['retry:step', `jump:${NAMING}`]);
    await git(host.repo, 'commit', '--quiet', '--allow-empty', '-m', 'before the new request');
    const base = await git(host.repo, 'rev-parse', 'HEAD');
    const completed = terminalOf(await runtime.handleBossInput({ text: 'Fix #12 instead.', signal: new AbortController().signal }));
    expect(host.judgePrompts[0]).toContain('Call parked open: ');
    // A new request reads HEAD again.
    expect(completed.output).toEqual({ status: 'branched', branch: BRANCH_NAME, baseRevision: base, issueSummary: ISSUE_SUMMARY });
    expect(ran(host)).toEqual([[READ_HEAD, 0], [READ_HEAD, 0], [CHECK_NEW, 0], [CREATE, 0]]);
    expect(host.playerCalls[1]!.prompt).toContain('Fix #12 instead.');
    expect(host.playerCalls[1]!.prompt).not.toContain('old issue');
    expect(runtime.describe!().lastError).toBeUndefined();
    await runtime.dispose();
  });

  it.each([true, false])('recovers uncertain checkout using only admissible saved success (saved=%s)', async (savedSuccess) => {
    const host = await harness();
    const runtime = linkedRuntime();
    const controller = new AbortController();
    let saved: PlaybookRuntimeSnapshot | undefined;
    await runtime.init(rootSession(host, {
      ...host.ports,
      async recordStep(step, position) {
        if (step.kind !== 'script' || step.stateId !== CREATE) return;
        if (step.result === undefined) {
          if (!position) throw new Error('expected checkout checkpoint');
          saved = JSON.parse(JSON.stringify(position));
          return;
        }
        if (savedSuccess) {
          saved = { ...saved!, recoveryCheckpoint: { ...saved!.recoveryCheckpoint!, result: step.result } };
        }
        controller.abort();
        controller.signal.throwIfAborted();
      },
    }));
    await runtime.handleBossInput({ text: 'Fix #12.', signal: controller.signal });
    await runtime.dispose();
    expect(saved?.recoveryCheckpoint).toMatchObject({ stateId: CREATE });
    expect(await git(host.repo, 'symbolic-ref', 'HEAD')).toBe(`refs/heads/${BRANCH_NAME}`);
    const switchCount = async () => (await host.commands()).filter(({ args }) => args[0] === 'switch').length;
    expect(await switchCount()).toBe(1);
    const restored = linkedRuntime();
    await restored.restore!(rootSession(host), saved!);
    const replay = await restored.apply!({ actionId: 'retry:step', key: 'checkout-retry', signal: new AbortController().signal });
    expect(replay.disposition).toBe('executed');
    if (replay.disposition !== 'executed') throw new Error('expected retry');
    const result = terminalOf(replay.run);
    expect(result.output).toEqual(savedSuccess
      ? { status: 'branched', branch: BRANCH_NAME, baseRevision: host.baseCommit, issueSummary: ISSUE_SUMMARY }
      : { status: 'checkout-unconfirmed', branch: BRANCH_NAME });
    expect(await switchCount()).toBe(1);
    expect(host.playerCalls).toHaveLength(1);
    expect(host.judgePrompts).toHaveLength(1);
    expect(scripts(host).filter(({ stateId }) => stateId === CREATE)).toHaveLength(savedSuccess ? 1 : 2);
    await restored.dispose();
  });

  it('passes shell-sensitive remote and requested base as literal command data', async () => {
    const remote = "origin's;$()";
    const base = "main's;$()";
    const candidate = { ...NEW_BRANCH, deliveryRemote: remote, deliveryBase: base };
    const host = await harness({ judges: [candidate] });
    await git(host.repo, 'remote', 'rename', 'origin', remote);
    await host.update({ defaultBranch: base });
    const result = await run(host);
    expect(result.output).toEqual({ status: 'branched', branch: BRANCH_NAME, baseRevision: host.baseCommit, issueSummary: ISSUE_SUMMARY });
    expect((await host.commands()).map(({ args }) => args)).toContainEqual(['remote', 'get-url', '--push', '--all', '--', remote]);
    expect(scripts(host)).toHaveLength(3);
  });

  it.each([true, false])('retries a failed naming with the revision and request it had (new process=%s)', async (restored) => {
    const host = await harness({
      players: [{ status: 'error', error: 'coder transport failed' }, { status: 'ok', finalText: 'Use the issue branch.' }],
    });
    let runtime = linkedRuntime();
    await runtime.init(rootSession(host));
    expect((await runtime.handleBossInput({ text: 'Fix #12.', signal: new AbortController().signal })).outcome).toBe('failed');
    if (restored) {
      const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
      await runtime.dispose();
      runtime = linkedRuntime();
      await runtime.restore!(rootSession(host), saved);
    }
    const retried = await runtime.apply!({ actionId: 'retry:step', key: 'retry', signal: new AbortController().signal });
    if (retried.disposition !== 'executed') throw new Error('expected retry');
    expect(terminalOf(retried.run).output).toEqual({ status: 'branched', branch: BRANCH_NAME, baseRevision: host.baseCommit, issueSummary: ISSUE_SUMMARY });
    expect(ran(host)).toEqual([[READ_HEAD, 0], [CHECK_NEW, 0], [CREATE, 0]]);
    expect(host.playerCalls[1]!.prompt).toContain('Fix #12.');
    await runtime.dispose();
  });
  // DR-063: the compiled machine keeps a JSON-safe `{ name, message }`
  // record as its `lastError`, not the value the Coder's call threw, and the
  // runtime still publishes the cause it decided for that failure.
  it.each([
    ['a rejected Coder port', 'reject'],
    ['a non-`ok` Coder result', 'error'],
  ] as const)(
    'publishes %s as `player-failed` naming the Coder role and its player',
    async (_label, failure) => {
      const host = await harness();
      const failedStatusData: unknown[] = [];
      const ports: PlaybookPorts = {
        ...host.ports,
        async callPlayer() {
          if (failure === 'reject') throw new Error('coder is down');
          return { status: 'error', error: 'coder is down' };
        },
        async emitStatus(message, data) {
          host.statuses.push(message);
          if (message.startsWith('◆ workflow failed')) failedStatusData.push(data);
        },
      };
      const runtime = linkedRuntime();
      await runtime.init(rootSession(host, ports));

      const settled = await runtime
        .handleBossInput({
          text: 'Fix #12.',
          signal: new AbortController().signal,
        })
        .then(
          (result) => ({ result }),
          (rejection: unknown) => ({ rejection }),
        );

      const cause = {
        code: 'player-failed',
        evidence: {
          roleId: 'coder',
          playerId: 'dev.coder',
          error: { name: 'Error', message: 'coder is down' },
        },
      };
      // A thrown port is a control-plane error, so that boundary rejects; a
      // non-`ok` result settles `failed` and carries the cause itself.
      if (failure === 'reject') {
        expect(settled).toMatchObject({
          rejection: { message: 'coder is down' },
        });
      } else {
        expect(settled).toMatchObject({
          result: { outcome: 'failed', error: { cause } },
        });
      }
      const view = runtime.describe!();
      expect(view.state.stateId).toBe('failed');
      expect(view.lastError).toMatchObject({
        name: 'Error',
        message: 'coder is down',
        cause,
      });
      expect(failedStatusData).toMatchObject([{ lastError: { cause } }]);
      const snapshot = runtime.exportSnapshot!()!;
      expect(snapshot.machine).toMatchObject({
        context: { lastError: { name: 'Error', message: 'coder is down', cause } },
      });
      await runtime.dispose();
    },
  );
});
