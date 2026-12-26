// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPrCaller } from './fixtures/pr-caller.js';

import { stateOf } from '../code.playbook/test-support/machine-items.js';
import { prMachine } from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import createRuntime, {
  type PlaybookPorts,
  type PlaybookRuntime,
  type PlaybookRuntimeSnapshot,
  type PlaybookSession,
  type PlaybookTraceEvent,
  type PlayerCallOptions,
} from '../../pr/playbooks/pr/pr.playbook/pr.playbook.js';

const OPENING = stateOf(prMachine, 'pr-1');
const HEAD_READ = stateOf(prMachine, 'pr-129');
const CHECK_WAIT = stateOf(prMachine, 'pr-2');
const CONFIRMATION = stateOf(prMachine, 'pr-6');

const REPOSITORY = 'github.com/acme/widgets';
const BASE = 'main';
const BRANCH = 'issue-12-fix-retry';
const REQUEST = 'Fix the retry described in issue #12 and publish the change.';
const pullRequestPins = (pullRequest: string) => ({
  pullRequest,
  pullRequestUrl: `https://${REPOSITORY}/pull/${pullRequest}`,
  pullRequestRepository: REPOSITORY,
  pullRequestBase: BASE,
  deliveryBranch: BRANCH,
});
const PR = pullRequestPins('12');
type MergeMethod = 'merge' | 'squash' | 'rebase';
type MergePolicy = MergeMethod | 'repository';
type PullRequest = typeof PR & { headRepository: string; head: string; state?: 'OPEN' | 'CLOSED' | 'MERGED' };
type ReviewEvidence = {
  evaluatedRevision: string;
  scopeBase: string;
  verdict: 'clean' | 'ready-with-findings';
};

const exec = promisify(execFile);
const temporary: string[] = [];
const runtimes: PlaybookRuntime[] = [];

afterEach(async () => {
  try {
    await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()));
  } finally {
    vi.unstubAllEnvs();
    await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  }
});

async function git(cwd: string, ...args: string[]) {
  const { stdout } = await exec('git', args, { cwd, encoding: 'utf8' });
  return stdout.trim();
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

function controlledGitHub(delivery: typeof PR) {
  const observations: string[] = [];
  const events: string[] = [];
  let loseCreationReply = false;
  const creations: { title: string; body: string; base: string; branch: string }[] = [];
  const previous: PullRequest[] = [];
  const lookups: PullRequest[][] = [];
  let open: PullRequest | undefined;
  return {
    observations,
    events,
    creations,
    loseNextCreationReply() { loseCreationReply = true; },
    lookups,
    target: { repository: REPOSITORY, base: BASE },
    rules: { required: undefined as MergeMethod | undefined, allowed: ['merge', 'squash', 'rebase'] as MergeMethod[] },
    setOpen(pr: PullRequest) { open = pr; },
    addPrior(pr: PullRequest) { previous.push(pr); },
    findDeliveries() {
      events.push('read deliveries');
      const found = [...previous, ...(open ? [open] : [])];
      lookups.push(found.map((pr) => ({ ...pr })));
      return found;
    },
    findOpen() { return open; },
    create(title: string, body: string, head: string) {
      if (open) throw new Error('there is already an open pull request');
      creations.push({ title, body, base: BASE, branch: BRANCH });
      events.push(`create ${delivery.pullRequestUrl}`);
      open = { ...delivery, headRepository: REPOSITORY, head };
      if (loseCreationReply) {
        loseCreationReply = false;
        events.push('creation reply lost');
        throw new Error('creation reply lost');
      }
    },
    observe() {
      if (!open) throw new Error('there is no open pull request to confirm');
      events.push(`observe ${open.pullRequestUrl}`);
      observations.push(open.head);
      return open;
    },
  };
}

async function fixture({ nested = false, dirty = false, delivery = PR, withDesign = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pr-opening-'));
  temporary.push(root);
  const repo = join(root, 'work');
  const remote = join(root, 'origin.git');
  const bin = join(root, 'bin');
  await Promise.all([mkdir(repo), mkdir(bin)]);
  // The tests stop before the first script that asks GitHub. A stray gh invocation still
  // cannot reach GitHub if that boundary regresses.
  await writeFile(join(bin, 'gh'), '#!/bin/sh\nexit 97\n', { mode: 0o755 });
  vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH ?? ''}`);
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
  }
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_OPTIONAL_LOCKS', '0');
  vi.stubEnv('XDG_STATE_HOME', join(root, 'state'));
  await git(root, 'init', '-q', '--bare', '--initial-branch=main', remote);
  await git(repo, 'init', '-q', '--initial-branch=main');
  await git(repo, 'config', 'user.name', 'PR Opening Test');
  await git(repo, 'config', 'user.email', 'pr-opening@example.invalid');
  await writeFile(join(repo, 'workspace.txt'), 'committed content\n');
  await git(repo, 'add', 'workspace.txt');
  await git(repo, 'commit', '-qm', 'Initial base');
  const baseRevision = await git(repo, 'rev-parse', 'HEAD');
  const origin = `https://${REPOSITORY}.git`;
  await git(repo, 'remote', 'add', 'origin', origin);
  await git(repo, 'config', `url.${remote}.insteadOf`, origin);
  await git(repo, 'push', '-qu', 'origin', BASE);
  await git(repo, 'switch', '-qc', BRANCH);

  let designRevision = baseRevision;
  if (withDesign) {
    await writeFile(join(repo, 'retry-design.md'), 'Retry transient errors with backoff.\n');
    await git(repo, 'add', 'retry-design.md');
    await git(repo, 'commit', '-qm', 'Design retry behavior');
    designRevision = await git(repo, 'rev-parse', 'HEAD');
  }

  await writeFile(join(repo, 'retry.txt'), 'three retries\n');
  await git(repo, 'add', 'retry.txt');
  await git(repo, 'commit', '-qm', 'Retry three times', '-m', 'Verification: retry behavior PASS');
  const lastCodeCommit = await git(repo, 'rev-parse', 'HEAD');
  // The review fix changed the check's input. Evidence on the CODE commit
  // alone cannot verify the final evaluated revision.
  await writeFile(join(repo, 'retry.txt'), 'three retries with backoff\n');
  await git(repo, 'add', 'retry.txt');
  await git(repo, 'commit', '-qm', 'Review fix: back off before retrying', '-m', 'Verification: retry with backoff PASS');
  const head = await git(repo, 'rev-parse', 'HEAD');
  if (dirty) {
    await writeFile(join(repo, 'workspace.txt'), 'staged content\n');
    await git(repo, 'add', 'workspace.txt');
    await writeFile(join(repo, 'workspace.txt'), 'unstaged content\n');
    await writeFile(join(repo, 'ide.txt'), 'untracked work\n');
  }

  const github = controlledGitHub(delivery);
  const controller = new AbortController();
  const calls: { prompt: string; options: PlayerCallOptions }[] = [];
  const accepted: unknown[] = [];
  const traces: PlaybookTraceEvent[] = [];
  const statuses: string[] = [];
  const waits: (PlaybookRuntimeSnapshot | undefined)[] = [];
  const confirmations: (PlaybookRuntimeSnapshot | undefined)[] = [];
  const judgePrompts: string[] = [];
  const coder: (() => Promise<string> | string)[] = [];
  const judge: unknown[] = [];
  const pushes: string[] = [];
  const ports: PlaybookPorts = {
    async callPlayer(role, prompt, _signal, options) {
      expect(role).toBe('coder');
      calls.push({ prompt, options });
      const script = coder.shift();
      if (!script) throw new Error('unexpected Coder call');
      return { status: 'ok', finalText: await script(), resumeToken: 'publication' };
    },
    async callJudge(prompt) {
      judgePrompts.push(prompt);
      if (judge.length === 0) throw new Error('unexpected Judge call');
      return JSON.stringify(judge.shift());
    },
    async callCaptain() { throw new Error('unexpected Captain call'); },
    async callPlaybook() { throw new Error('publication must finish before calling a child'); },
    async recordStep(step, position) {
      if (step.kind !== 'script' || step.stateId === HEAD_READ) return;
      expect([CHECK_WAIT, CONFIRMATION]).toContain(step.stateId);
      (step.stateId === CHECK_WAIT ? waits : confirmations).push(position);
      controller.abort();
      controller.signal.throwIfAborted();
    },
    async emitStatus(message) { statuses.push(message); },
    async emitTelemetry(event) {
      if (event.topic !== 'playbook.trace') return;
      const trace = event.payload as PlaybookTraceEvent;
      traces.push(trace);
      if (trace.type === 'outcome.accepted') accepted.push(trace.payload);
    },
  };
  const runtime = createRuntime({});
  runtimes.push(runtime);
  const sessionId = randomUUID();
  const rootSessionId = nested ? randomUUID() : sessionId;
  const session: PlaybookSession = {
    playbookId: 'pr',
    sessionId,
    rootSessionId,
    ...(nested ? { parentSessionId: rootSessionId, depth: 1 } : { depth: 0 }),
    cwd: repo,
    ports,
  };
  const caller = nested ? await createPrCaller(runtime, session) : undefined;
  if (caller) runtimes.push(caller.runtime);
  else await runtime.init(session);

  const send = async (text: string) => caller
    ? (await caller.send(text, controller.signal)).child
    : runtime.handleBossInput({ text, signal: controller.signal });
  const branchHeads = () => git(remote, 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads');
  const addExisting = async (pins: Partial<PullRequest> = {}) => {
    await git(repo, 'push', '-q', 'origin', `${pins.head ?? lastCodeCommit}:refs/heads/${BRANCH}`);
    github.setOpen({ ...delivery, headRepository: REPOSITORY, head: lastCodeCommit, ...pins });
  };
  const push = async (loseReply = false) => {
    github.events.push(`push ${head}:refs/heads/${BRANCH}`);
    pushes.push(head);
    await git(repo, 'push', '-q', 'origin', `${head}:refs/heads/${BRANCH}`);
    await git(repo, 'branch', `--set-upstream-to=origin/${BRANCH}`, BRANCH);
    if (loseReply) {
      github.events.push('push reply lost');
      throw new Error('push reply lost');
    }
  };
  const cleanReview: ReviewEvidence = { evaluatedRevision: head, scopeBase: baseRevision, verdict: 'clean' };
  const requireExactEvidence = async (review: ReviewEvidence | undefined, verified: string | undefined) => {
    if (review?.evaluatedRevision !== head) return 'Independent review does not cover the exact evaluated revision.';
    if (review.scopeBase !== baseRevision) return 'Independent review omits part of the proposed delivery.';
    if (review.verdict !== 'clean') return 'Independent review has remaining findings.';
    if (verified !== head) return 'Passing verification does not cover the changed retry inputs at the evaluated revision.';
    expect(await git(repo, 'show', `${head}:retry.txt`)).toBe('three retries with backoff');
    expect(await git(repo, 'log', '-1', '--format=%B', head)).toContain('Verification: retry with backoff PASS');
    return undefined;
  };
  const deliver = async (policy: MergePolicy, afterPush?: () => Promise<void>, lostReply?: 'push' | 'create') => {
    github.findDeliveries();
    const prior = github.findOpen();
    if (prior && !sameTarget(prior)) return 'The existing pull request targets a different branch or repository.';
    const obstacle = await requireExactEvidence(cleanReview, head);
    if (obstacle) return obstacle;
    expect(await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    expect(await git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(await git(repo, 'config', 'remote.origin.url')).toBe(`https://${github.target.repository}.git`);
    if (github.rules.required) expect(policy).toBe(github.rules.required);
    if (policy !== 'repository') expect(github.rules.allowed).toContain(policy);
    const publishedHead = await git(remote, 'for-each-ref', '--format=%(objectname)', `refs/heads/${BRANCH}`);
    if (publishedHead !== head) {
      try { await push(lostReply === 'push'); } catch (error) {
        if (!(error instanceof Error) || error.message !== 'push reply lost') throw error;
        github.findDeliveries();
        expect(await git(remote, 'rev-parse', `refs/heads/${BRANCH}`)).toBe(head);
      }
    } else await git(repo, 'branch', `--set-upstream-to=origin/${BRANCH}`, BRANCH);
    if (!prior) {
      const record = await git(repo, 'log', '--format=%B', `${baseRevision}..${head}`);
      if (lostReply === 'create') github.loseNextCreationReply();
      try { github.create('Retry with backoff', `${record}\n\nCloses #12`, head); } catch (error) {
        if (!(error instanceof Error) || error.message !== 'creation reply lost') throw error;
        expect(github.findDeliveries()).toMatchObject([{ ...delivery, head }]);
      }
    }
    await afterPush?.();
    const observed = github.observe();
    if (!sameTarget(observed) || observed.head !== head) return 'GitHub did not confirm the published revision.';
    // The presentation can mention an earlier observation. It cannot replace
    // the confirmed identities or the head read from Git in machine state.
    return [
      `The old observation was #9 on stable at ${lastCodeCommit}.`,
      `Independent review and the retry-with-backoff verification passed at ${head} for the changes since ${baseRevision}.`,
      `Resolved merge policy to ${policy} before publication; the remote carries the exact candidate.`,
      `Confirmed #${observed.pullRequest} ${observed.pullRequestUrl} on ${observed.headRepository}:${observed.deliveryBranch} into ${observed.pullRequestRepository}:${observed.pullRequestBase} at ${observed.head}.`,
    ].join('\n');
  };

  return { repo, remote, baseRevision, designRevision, lastCodeCommit, head, cleanReview, delivery, github, session, runtime, caller, calls, accepted, traces, statuses, waits, confirmations, judgePrompts, coder, judge, pushes, send, branchHeads, addExisting, requireExactEvidence, deliver };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function sameTarget(pr: PullRequest) {
  return pr.pullRequestRepository === REPOSITORY && pr.pullRequestBase === BASE &&
    pr.headRepository === REPOSITORY && pr.deliveryBranch === BRANCH;
}

function deliveryInput(host: Fixture, supplied: Partial<typeof PR & { finalEvaluatedRevision: string }> = {}) {
  return [
    `> Original request: ${REQUEST}`,
    `> Deliver to ${supplied.pullRequestRepository ?? REPOSITORY} against ${supplied.pullRequestBase ?? BASE}.`,
    '> Issue summary: The first failure should not end the retry loop.',
    `> Branch: ${supplied.deliveryBranch ?? BRANCH}`,
    `> Base revision: ${host.baseRevision}`,
    `> CODE commit: ${host.lastCodeCommit}`,
    `> Evaluated revision: ${supplied.finalEvaluatedRevision ?? host.head}`,
  ].join('\n');
}

function opened(policy: MergePolicy, delivery = PR) {
  return { guard: 'opened', ...delivery, mergePolicy: policy };
}

function accepted(target: string, outcome: string) {
  return { source: OPENING, target, acceptedOutcome: outcome };
}

function expectOpening(host: Fixture, policy: MergePolicy) {
  expect(host.waits).toHaveLength(1);
  expect(host.accepted.at(-1)).toEqual(accepted(CHECK_WAIT, 'opened'));
  expect(host.statuses).toContain('→ opened');
  if (host.caller) {
    expect(host.caller.requests).toMatchObject([{ playbookId: 'pr' }]);
    expect(host.traces).toContainEqual(expect.objectContaining({
      playbookId: 'pr', parentCallId: host.caller.requests[0]!.callId,
      parentSessionId: host.session.rootSessionId, depth: 1,
    }));
  }
  expect(host.waits[0]).toMatchObject({
    recoveryCheckpoint: {
      stateId: CHECK_WAIT,
      machine: { context: { ...host.delivery, mergePolicy: policy, publishedHead: host.head } },
    },
  });
}

async function expectRefusal(host: Fixture, input: string, report: string) {
  host.judge.push({ guard: 'notPublished' });
  const result = await host.send(input);
  expect(result).toMatchObject({
    outcome: 'terminal',
    terminal: { stateId: 'notPublished', kind: 'failure' },
  });
  if (result.outcome !== 'terminal') throw new Error('publication did not reach its refusal terminal');
  expect(result.output).toEqual({ status: 'not-merged', reason: 'not-published', coderOutput: report });
  expect(host.accepted).toEqual([accepted('notPublished', 'notPublished')]);
  expect(host.waits).toEqual([]);
  expect(host.github.creations).toEqual([]);
}

describe('PR opening with Git and controlled GitHub (playbook-51)', () => {
  it.each([
    { label: 'number 108', raw: 108, canonical: '108' },
    { label: 'string "108"', raw: '108', canonical: '108' },
    { label: 'string "00108"', raw: '00108', canonical: '108' },
    { label: 'minimum number', raw: 1, canonical: '1' },
    { label: 'maximum number as a string', raw: '2147483647', canonical: '2147483647' },
  ])('starts the first check wait with Judge pullRequest $label', async ({ raw, canonical }) => {
    const delivery = pullRequestPins(canonical);
    const host = await fixture({ delivery });
    const candidate = { ...opened('repository', delivery), pullRequest: raw };
    host.coder.push(() => host.deliver('repository'));
    host.judge.push(candidate);

    await host.send(REQUEST);

    expectOpening(host, 'repository');
    expect(host.judgePrompts).toHaveLength(1);
    const saved = host.waits[0]!;
    // A script checkpoint's prompt is the command with its arguments bound.
    for (const pin of [canonical, delivery.pullRequestUrl]) expect(saved.recoveryCheckpoint?.prompt).toContain(`='${pin}'`);
  });

  it('corrects a refused PR number on the original publication without calling Coder again', async () => {
    const delivery = pullRequestPins('108');
    const host = await fixture({ delivery });
    const initial = { ...opened('repository', delivery), pullRequest: '#108' };
    const corrected = { ...initial, pullRequest: '00108' };
    host.coder.push(() => host.deliver('repository'));
    host.judge.push(initial, corrected);

    await host.send(REQUEST);

    expectOpening(host, 'repository');
    expect(host.judgePrompts[1]).toContain(host.judgePrompts[0]);
    expect(host.calls).toHaveLength(1);
    expect(host.github.creations).toHaveLength(1);
  });

  it.each([0, -1, 108.5, 2147483648, true, '#108', '0', '2147483648', ' 108', '1e2'])(
    'starts no check wait when invalid Judge pullRequest %j stays invalid after correction', async (pullRequest) => {
      const delivery = pullRequestPins('108');
      const host = await fixture({ delivery });
      host.coder.push(() => host.deliver('repository'));
      const invalid = { ...opened('repository', delivery), pullRequest };
      host.judge.push(invalid, invalid);

      expect(await host.send(REQUEST)).toMatchObject({
        outcome: 'failed', state: { stateId: 'failed' },
        error: { cause: { code: 'judge-failed', evidence: { reason: 'corrective semantic candidate is invalid' } } },
      });

      expect(host.judgePrompts[1]).toContain(host.judgePrompts[0]);
      expect(host.judgePrompts[1]).toContain('Validation error:');
      expect(host.waits).toEqual([]);
      expect(host.accepted).toEqual([]);
    },
  );

  it.each([
    { label: 'no fixed method', policy: 'repository' },
    { label: 'Boss alone', boss: 'rebase', policy: 'rebase' },
    { label: 'repository alone', repository: 'squash', policy: 'squash' },
    { label: 'Boss and repository in agreement', boss: 'merge', repository: 'merge', policy: 'merge' },
  ] as const)('opens on direct entry with policy from $label', async (scenario) => {
    const host = await fixture({ dirty: true });
    host.github.rules.required = 'repository' in scenario ? scenario.repository : undefined;
    const boss = 'boss' in scenario ? scenario.boss : undefined;
    const request = boss ? `${REQUEST} Require ${boss} as the merge method.` : REQUEST;
    const index = await readFile(join(host.repo, '.git', 'index'));
    const local = () => Promise.all([
      git(host.repo, 'rev-parse', 'HEAD'),
      git(host.repo, 'status', '--porcelain=v1'),
      readFile(join(host.repo, '.git', 'index')),
      readFile(join(host.repo, 'workspace.txt'), 'utf8'),
      readFile(join(host.repo, 'ide.txt'), 'utf8'),
    ]);
    expect(await local()).toEqual([host.head, 'MM workspace.txt\n?? ide.txt', index, 'unstaged content\n', 'untracked work\n']);
    host.coder.push(async () => {
      expect(await git(host.repo, 'merge-base', BASE, 'HEAD')).toBe(host.baseRevision);
      return host.deliver(boss ?? host.github.rules.required ?? 'repository');
    });
    host.judge.push(opened(scenario.policy));

    await host.send(request);

    const prompt = host.calls[0]!.prompt;
    expect(prompt).toContain(`> Original request: ${request}`);
    expect(prompt).toContain(`> Candidate: ${host.head}`);
    expect(prompt).toContain('Use the attached non-default branch as the delivery branch and require its HEAD to be the candidate.');
    expect(prompt).toContain('On entry and after every answer or retry, read GitHub before writing. Look across open, closed and merged pull requests for this branch.');
    expect(prompt).toContain('Ask Boss for a supported remote if either differs');
    expect(prompt).toContain('Before pushing, confirm clean independent review and recorded passing verification for the full proposed delivery at the exact candidate OID');
    expect(prompt).toContain('Resolve the merge policy before pushing or opening anything.');
    expect(prompt).toContain('Push the full candidate OID to the delivery branch ref on the confirmed remote');
    expect(prompt).toContain('never force-push');
    expect(prompt).toContain('Closes OWNER/REPO#N');
    expect(host.github.creations).toEqual([{
      title: 'Retry with backoff',
      body: expect.stringMatching(/Verification: retry with backoff PASS[\s\S]*Closes #12/),
      base: BASE,
      branch: BRANCH,
    }]);
    expect(await host.branchHeads()).toContain(`${host.head} refs/heads/${BRANCH}`);
    expect(host.head).not.toBe(host.lastCodeCommit);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe(`origin/${BRANCH}`);
    expect(await local()).toEqual([host.head, 'MM workspace.txt\n?? ide.txt', index, 'unstaged content\n', 'untracked work\n']);
    expectOpening(host, scenario.policy);
  });

  it('reuses an already current open delivery without another push or pull request', async () => {
    const host = await fixture({ dirty: true });
    await host.addExisting({ head: host.head, state: 'OPEN' });
    const before = await host.branchHeads();
    const index = await readFile(join(host.repo, '.git', 'index'));
    host.coder.push(() => host.deliver('repository'));
    host.judge.push(opened('repository'));

    await host.send(deliveryInput(host));

    expect(host.github.lookups).toEqual([[{ ...PR, headRepository: REPOSITORY, head: host.head, state: 'OPEN' }]]);
    expect(host.github.observations).toEqual([host.head]);
    expect(host.github.creations).toEqual([]);
    expect(host.pushes).toEqual([]);
    expect(await host.branchHeads()).toBe(before);
    expect(await readFile(join(host.repo, '.git', 'index'))).toEqual(index);
    expect(await git(host.repo, 'status', '--porcelain=v1')).toBe('MM workspace.txt\n?? ide.txt');
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', '@{upstream}')).toBe(`origin/${BRANCH}`);
    const prompt = host.calls[0]!.prompt;
    expect(prompt).toContain('For new publication and acceptance of an existing open delivery, apply all of the following rules even when nothing needs pushing.');
    expect(prompt).toContain('Push the full candidate OID to the delivery branch ref on the confirmed remote only if it does not already carry that OID.');
    expectOpening(host, 'repository');
  });

  it('asks about a requested hold before publication, then follows the supported route Boss authorizes', async () => {
    const host = await fixture();
    const request = `${REQUEST} Hold the merge until I explicitly approve it later.`;
    const question = 'A separate approval hold is outside the supported merge policy. May I deliver under the repository policy, or should I stop without publishing?';
    const answer = 'Deliver under the repository policy.';
    host.coder.push(() => {
      expect(host.github.findDeliveries()).toEqual([]);
      return question;
    }, () => host.deliver('repository'));
    host.judge.push({ guard: 'needsBossReply' }, { type: 'BOSS_REPLY' }, opened('repository'));
    const before = await host.branchHeads();

    expect(await host.send(request)).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });

    expect(host.calls[0]!.prompt).toContain('If Boss requests a hold outside the supported merge policy or updating another PR, ask which supported delivery route Boss authorizes before pushing.');
    expect(host.runtime.exportSnapshot!()?.pendingBossQuestions).toMatchObject([{ question }]);
    expect(host.calls).toHaveLength(1);
    expect(host.statuses.filter((status) => status.includes(question))).toEqual([`coder asks: ${question}`]);
    expect(host.pushes).toEqual([]);
    expect(host.github.creations).toEqual([]);
    expect(host.waits).toEqual([]);
    expect(await host.branchHeads()).toBe(before);

    await host.send(answer);

    expect(host.calls).toHaveLength(2);
    expect(host.calls[1]!.options.resume).toBe('publication');
    expect(host.calls[1]!.prompt).toContain(`Boss ⟶\n${answer}`);
    expect(host.github.lookups).toEqual([[], []]);
    expect(host.pushes).toEqual([host.head]);
    expect(host.github.creations).toHaveLength(1);
    expectOpening(host, 'repository');
  });

  it.each([false, true].flatMap((nested) =>
    (['closed unmerged', 'merged at another head', 'ambiguous matches'] as const).flatMap((prior) =>
      (['stop', 'replace', 'later work'] as const).map((choice) => ({ nested, prior, choice }))),
  ))('asks before replacing $prior and respects $choice through caller = $nested', async ({ nested, prior, choice }) => {
    const host = await fixture({ nested, delivery: pullRequestPins('18') });
    const previous: PullRequest = {
      ...PR, headRepository: REPOSITORY,
      head: prior === 'merged at another head' ? host.lastCodeCommit : host.head,
      state: prior === 'merged at another head' ? 'MERGED' : 'CLOSED',
    };
    const priorDeliveries = prior === 'ambiguous matches'
      ? [previous, { ...previous, ...pullRequestPins('17') }] : [previous];
    for (const candidate of priorDeliveries) host.github.addPrior(candidate);
    const question = prior === 'ambiguous matches'
      ? `Both #12 and #17 match this delivery. Which should a new PR replace, or should I stop?`
      : `Pull request #12 (${PR.pullRequestUrl}) is ${prior} at ${previous.head}. Should I publish a new pull request for ${host.head}, or stop?`;
    const stopped = 'Boss chose to stop. The prior pull request and delivery branch remain unchanged; no replacement was published.';
    const later = { ...pullRequestPins('19'), headRepository: REPOSITORY, head: host.head, state: 'CLOSED' as const };
    const laterQuestion = `GitHub now also shows closed pull request #19 (${later.pullRequestUrl}). Your replacement authorization covered only #12. Which delivery should I replace, or should I stop?`;
    host.coder.push(() => {
      expect(host.github.findDeliveries()).toEqual(priorDeliveries);
      return question;
    }, async () => {
      if (choice === 'replace') return host.deliver('repository');
      const observed = host.github.findDeliveries();
      expect(observed).toEqual(choice === 'later work' ? [...priorDeliveries, later] : priorDeliveries);
      return choice === 'stop' ? stopped : laterQuestion;
    });
    host.judge.push({ guard: 'needsBossReply' }, { type: 'BOSS_REPLY' }, choice === 'replace'
      ? opened('repository', host.delivery)
      : { guard: choice === 'stop' ? 'notPublished' : 'needsBossReply' });
    const before = await host.branchHeads();

    expect(await host.send(deliveryInput(host))).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });

    const prompt = host.calls[0]!.prompt;
    expect(prompt).toContain('If only a closed unmerged pull request or a merge at another head remains, ask Boss whether to publish a new pull request or stop. Wait without reopening, replacing or pushing.');
    expect(prompt).toContain('An answer authorizing replacement covers only the identified prior pull request. Look again for later work and apply every publication prerequisite.');
    expect(host.runtime.exportSnapshot!()?.pendingBossQuestions).toMatchObject([{ question }]);
    expect(host.calls).toHaveLength(1);
    expect(host.pushes).toEqual([]);
    expect(host.github.creations).toEqual([]);
    expect(host.waits).toEqual([]);
    expect(host.accepted).toEqual([accepted('awaitBossReply', 'needsBossReply')]);
    expect(await host.branchHeads()).toBe(before);

    if (choice === 'later work') host.github.addPrior(later);
    const answer = choice === 'stop' ? 'Stop without publishing.' : 'Publish a new pull request replacing only #12.';
    const result = await host.send(answer);

    expect(host.calls).toHaveLength(2);
    expect(host.calls[1]!.options.resume).toBe('publication');
    expect(host.calls[1]!.prompt).toContain(`Boss ⟶\n${answer}`);
    expect(host.statuses.filter((status) => status.includes(question))).toEqual([`coder asks: ${question}`]);
    expect(host.github.lookups).toEqual([priorDeliveries, choice === 'later work' ? [...priorDeliveries, later] : priorDeliveries]);
    if (choice === 'replace') {
      expect(host.pushes).toEqual([host.head]);
      expect(host.github.creations).toHaveLength(1);
      expect(host.github.findOpen()).toMatchObject({ ...host.delivery, head: host.head });
      expectOpening(host, 'repository');
    } else {
      expect(host.pushes).toEqual([]);
      expect(host.github.creations).toEqual([]);
      expect(host.waits).toEqual([]);
      expect(await host.branchHeads()).toBe(before);
      if (choice === 'stop') {
        expect(result).toMatchObject({ outcome: 'terminal', terminal: { stateId: 'notPublished', kind: 'failure' } });
        if (result.outcome !== 'terminal') throw new Error('Boss stop did not finish the opening');
        expect(result.output).toEqual({ status: 'not-merged', reason: 'not-published', coderOutput: stopped });
      } else {
        expect(result).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
        expect(host.runtime.exportSnapshot!()?.pendingBossQuestions).toMatchObject([{ question: laterQuestion }]);
        expect(host.statuses.filter((status) => status.includes(laterQuestion))).toEqual([`coder asks: ${laterQuestion}`]);
      }
    }
  });

  it.each([false, true])('reuses the pinned target after GitHub advances from the old CODE head with nested entry = %s', async (nested) => {
    const host = await fixture({ nested });
    await host.addExisting();
    const stale = gate();
    const confirm = gate();
    host.coder.push(async () => {
      await git(host.repo, 'merge-base', '--is-ancestor', host.baseRevision, host.lastCodeCommit);
      await git(host.repo, 'merge-base', '--is-ancestor', host.lastCodeCommit, host.head);
      return host.deliver('repository', async () => {
        expect(host.github.observe().head).toBe(host.lastCodeCommit);
        stale.release();
        await confirm.wait;
        host.github.setOpen({ ...PR, headRepository: REPOSITORY, head: host.head });
      });
    });
    host.judge.push(opened('repository'));
    const input = deliveryInput(host);
    const running = host.send(input);
    try {
      await Promise.race([stale.wait, running.then(() => { throw new Error('publication settled before the stale observation'); })]);
      expect(await host.branchHeads()).toContain(`${host.head} refs/heads/${BRANCH}`);
      expect(host.accepted).toEqual([]);
      expect(host.judgePrompts).toEqual([]);
      expect(host.waits).toEqual([]);
    } finally {
      confirm.release();
      await running;
    }
    const prompt = host.calls[0]!.prompt;
    for (const line of input.split('\n')) expect(prompt).toContain(line);
    expect(prompt).toContain("Confirm any supplied branch entry revision and last implementation commit are in the candidate's ancestry, in that order when both are supplied.");
    expect(prompt).toContain('Wait for GitHub to show the exact head before reporting success.');
    expect(host.github.observations).toEqual([host.lastCodeCommit, host.head]);
    expect(host.github.creations).toEqual([]);
    expectOpening(host, 'repository');
  });

  it.each([false, true])('uses the same ordinary publication request with nested entry = %s', async (nested) => {
    const host = await fixture({ nested });
    const input = [
      'SDLC-Review/1 {',
      REQUEST,
      `Clean independent review covered the full delivery from ${host.baseRevision} through ${host.head}.`,
      `Retry verification passed at ${host.head}.`,
    ].join('\n');
    host.coder.push(() => host.deliver('repository'));
    host.judge.push(opened('repository'));

    await host.send(input);

    expect(host.calls).toHaveLength(1);
    expect(host.calls[0]!.prompt).toContain(`> Original request: ${input.replaceAll('\n', '\n> ')}`);
    expectOpening(host, 'repository');
  });

  it.each([false, true])('refuses a clean review of only the last task at the exact HEAD with nested entry = %s', async (nested) => {
    const host = await fixture({ nested, withDesign: true });
    const before = await host.branchHeads();
    const review = { ...host.cleanReview, scopeBase: host.designRevision };
    const input = [
      deliveryInput(host),
      `Clean independent review covered the last task from ${review.scopeBase} through ${review.evaluatedRevision}.`,
      `Retry verification passed at ${host.head}.`,
    ].join('\n');
    const report = 'Independent review omits part of the proposed delivery.';
    host.coder.push(async () => {
      const { prompt } = host.calls[0]!;
      expect(prompt).toContain('Compare the review request scope with the proposed delivery and the returned evaluated revision with the candidate.');
      expect(prompt).toContain('The proposed delivery is the full change from the merge base with the target branch through the candidate.');
      expect(prompt).toContain(`> Clean independent review covered the last task from ${review.scopeBase} through ${review.evaluatedRevision}.`);
      expect(await git(host.repo, 'merge-base', `origin/${BASE}`, host.head)).toBe(host.baseRevision);
      expect(await git(host.repo, 'diff', '--name-only', review.scopeBase, host.head)).toBe('retry.txt');
      expect(await git(host.repo, 'diff', '--name-only', host.baseRevision, host.head)).toBe('retry-design.md\nretry.txt');
      return (await host.requireExactEvidence(review, host.head))!;
    });

    await expectRefusal(host, input, report);

    expect(await host.branchHeads()).toBe(before);
    expect(host.github.observations).toEqual([]);
  });

  it('restores the first wait with the published pins after the local checkout changes', async () => {
    const host = await fixture();
    host.coder.push(() => host.deliver('rebase'));
    host.judge.push(opened('rebase'));
    await host.send(`${REQUEST} Require rebase as the merge method.`);
    expectOpening(host, 'rebase');
    const saved: PlaybookRuntimeSnapshot = JSON.parse(JSON.stringify(host.waits[0]));
    const originalWait = saved.recoveryCheckpoint!;
    const remoteBefore = await host.branchHeads();
    await host.runtime.dispose();
    await git(host.repo, 'switch', '-q', BASE);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(host.baseRevision);

    const restored = createRuntime({});
    runtimes.push(restored);
    const controller = new AbortController();
    await restored.restore!({
      ...host.session,
      ports: {
        ...host.session.ports,
        async recordStep(step, position) {
          if (step.kind !== 'script') return;
          host.waits.push(position);
          controller.abort();
          controller.signal.throwIfAborted();
        },
      },
    }, saved);

    expect(restored.describe!().actions).toContainEqual(expect.objectContaining({ id: 'retry:step' }));
    await restored.apply!({ actionId: 'retry:step', key: 'resume-first-wait', signal: controller.signal });

    expect(host.waits).toHaveLength(2);
    expect(host.waits[1]?.recoveryCheckpoint).toMatchObject({
      stateId: CHECK_WAIT,
      prompt: originalWait.prompt,
      machine: { context: { ...PR, mergePolicy: 'rebase', publishedHead: host.head } },
    });
    for (const pin of [...Object.values(PR), host.head]) expect(originalWait.prompt).toContain(`'${pin}'`);
    expect(host.calls).toHaveLength(1);
    expect(host.judgePrompts).toHaveLength(1);
    expect(host.accepted).toEqual([accepted(CHECK_WAIT, 'opened')]);
    expect(await host.branchHeads()).toBe(remoteBefore);
  });

  it.each(['missing review', 'stale review', 'conditional review', 'missing verification', 'stale verification'] as const)(
    'refuses %s for the attached HEAD without publishing', async (evidence) => {
      const host = await fixture();
      const review: ReviewEvidence | undefined = evidence === 'missing review' ? undefined : {
        ...host.cleanReview,
        evaluatedRevision: evidence === 'stale review' ? host.lastCodeCommit : host.head,
        verdict: evidence === 'conditional review' ? 'ready-with-findings' : 'clean',
      };
      const verification = evidence === 'missing verification' ? undefined : evidence === 'stale verification' ? host.lastCodeCommit : host.head;
      const report = (await host.requireExactEvidence(review, verification))!;
      const before = await host.branchHeads();
      host.coder.push(() => `${report}\nNo push was attempted.`);

      await expectRefusal(host, REQUEST, `${report}\nNo push was attempted.`);

      expect(await host.branchHeads()).toBe(before);
      expect(host.calls[0]!.prompt).toContain('the review has findings, or the review or verification evidence is missing, stale, or narrower than the proposed delivery.');
    },
  );

  it.each([
    { target: 'a nonmatching supplied branch', supplied: { deliveryBranch: 'elsewhere' } },
    { target: 'a nonmatching supplied branch on direct entry', supplied: { deliveryBranch: 'elsewhere' }, nested: false },
    { target: 'a nonmatching supplied repository', supplied: { pullRequestRepository: 'github.com/other/widgets' } },
    { target: 'a nonmatching supplied base', supplied: { pullRequestBase: 'stable' } },
    { target: 'an unresolved supplied OID', supplied: { finalEvaluatedRevision: '0'.repeat(40) } },
    { target: 'an existing PR with the wrong base', existing: { pullRequestBase: 'stable' } },
    { target: 'an existing PR with a fork head', existing: { headRepository: 'github.com/other/widgets' } },
    { target: 'an existing PR with the wrong head branch', existing: { deliveryBranch: 'other-feature' } },
  ])('refuses $target before pushing', async ({ target, supplied, existing, nested = true }) => {
    const host = await fixture({ nested });
    if (existing) await host.addExisting(existing);
    const before = await host.branchHeads();
    const input = deliveryInput(host, supplied);
    const report = `I found ${target}.\nNo push was attempted.`;
    host.coder.push(async () => {
      if (existing) expect(sameTarget(host.github.findOpen()!)).toBe(false);
      if (supplied?.finalEvaluatedRevision) {
        await expect(git(host.repo, 'rev-parse', '--verify', `${supplied.finalEvaluatedRevision}^{commit}`)).rejects.toThrow();
      }
      if (supplied?.deliveryBranch) expect(await git(host.repo, 'branch', '--show-current')).not.toBe(supplied.deliveryBranch);
      if (supplied?.pullRequestRepository) expect(host.github.target.repository).not.toBe(supplied.pullRequestRepository);
      if (supplied?.pullRequestBase) expect(host.github.target.base).not.toBe(supplied.pullRequestBase);
      return report;
    });

    await expectRefusal(host, input, report);

    const prompt = host.calls[0]!.prompt;
    for (const line of input.split('\n')) expect(prompt).toContain(line);
    if (existing) {
      expect(prompt).toContain('Match the base repository and default branch, head repository and branch, and full candidate OID.');
      expect(prompt).toContain('Refuse a conflicting open destination.');
    } else {
      expect(prompt).toContain('Require each supplied branch, evaluated revision, repository, and default base branch to match.');
    }
    expect(await host.branchHeads()).toBe(before);
  });

  it.each([
    { args: ['switch', '--detach', 'HEAD'], branch: '', name: 'detached HEAD' },
    { args: ['switch', BASE], branch: BASE, name: 'the default branch' },
  ])('refuses direct publication from $name', async ({ args, branch, name }) => {
    const host = await fixture();
    await git(host.repo, ...args);
    const before = await host.branchHeads();
    const report = `The checkout is at ${name}.\nNo push was attempted.`;
    host.coder.push(async () => {
      expect(await git(host.repo, 'branch', '--show-current')).toBe(branch);
      return report;
    });

    await expectRefusal(host, REQUEST, report);

    expect(host.calls[0]!.prompt).toContain('Refuse a detached or default-branch checkout, or another commit at HEAD.');
    expect(await host.branchHeads()).toBe(before);
  });

  it('reports a non-force push rejected by the remote without creating a pull request', async () => {
    const host = await fixture();
    await writeFile(join(host.remote, 'hooks', 'pre-receive'), '#!/bin/sh\necho "The test remote rejected the delivery" >&2\nexit 1\n', { mode: 0o755 });
    const before = await host.branchHeads();
    const report = 'The test remote rejected the delivery.\nNo pull request was opened.';
    host.coder.push(async () => {
      await expect(host.deliver('repository')).rejects.toThrow('The test remote rejected the delivery');
      return report;
    });

    await expectRefusal(host, REQUEST, report);

    expect(host.calls[0]!.prompt).toContain('For a definitive rejection without matching delivery, or if publication cannot be confirmed, open nothing further and report the reason.');
    expect(await host.branchHeads()).toBe(before);
  });

  it('does not accept publication when GitHub never shows the exact head', async () => {
    const host = await fixture();
    await host.addExisting();
    host.coder.push(() => host.deliver('repository'));

    await expectRefusal(host, REQUEST, 'GitHub did not confirm the published revision.');

    expect(host.github.observations).toEqual([host.lastCodeCommit]);
    expect(await host.branchHeads()).toContain(`${host.head} refs/heads/${BRANCH}`);
  });

  it.each([
    { required: 'squash', disallowed: false },
    { required: undefined, disallowed: true },
  ] as const)('asks once before a policy conflict can mutate the remote ($required, $disallowed)', async ({ required, disallowed }) => {
    const host = await fixture();
    host.github.rules.required = required;
    if (disallowed) host.github.rules.allowed = ['squash', 'rebase'];
    const request = `${REQUEST} Require a merge commit.`;
    const reason = required ? 'The repository requires squash' : 'GitHub rules disallow merge commits';
    const question = `${reason}, but you requested a merge commit. Should I use squash or leave delivery unpublished?`;
    const answer = 'Use squash for this delivery.';
    host.coder.push(() => question, () => host.deliver('squash'));
    host.judge.push({ guard: 'needsBossReply' }, { type: 'BOSS_REPLY' }, opened('squash'));
    const before = await host.branchHeads();

    expect(await host.send(request)).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });

    expect(host.runtime.exportSnapshot!()?.pendingBossQuestions).toMatchObject([
      { questionId: OPENING, asker: { kind: 'role', roleId: 'coder' }, question },
    ]);
    expect(host.calls[0]!.prompt).toContain('Ask Boss one question before pushing or opening anything');
    expect(host.calls[0]!.prompt).toContain('Boss and the repository require different methods, or current GitHub rules prevent a required method.');
    expect(host.accepted).toEqual([accepted('awaitBossReply', 'needsBossReply')]);
    expect(await host.branchHeads()).toBe(before);
    expect(host.github.creations).toEqual([]);
    expect(host.waits).toEqual([]);

    await host.send(answer);

    const continuation = host.calls[1]!;
    expect(continuation.options.resume).toBe('publication');
    expect(continuation.prompt).toContain(`Boss ⟶\n${answer}`);
    expect(continuation.prompt).not.toContain(`? ⟶\n${question}`);
    expect(continuation.prompt).toContain(request);
    expect(host.statuses.filter((status) => status.includes(question))).toEqual([`coder asks: ${question}`]);
    expect(host.github.creations).toHaveLength(1);
    expectOpening(host, 'squash');
  });
});

// These cases exercise the opening. The script integration
// suite owns subsequent polling, merge confirmation and local-update behavior.
describe('opening delivery states directly and through a caller (playbook-71)', () => {
  it.each([false, true].flatMap((nested) =>
    (['new', 'up-to-date', 'lost push reply', 'lost creation reply'] as const).flatMap((publication) =>
      (['brief', 'detailed'] as const).map((wording) => ({ nested, publication, wording }))),
  ))('accepts $publication with $wording wording through caller = $nested', async ({ nested, publication, wording }) => {
    const host = await fixture({ nested, dirty: true });
    if (publication === 'up-to-date') await host.addExisting({ head: host.head, state: 'OPEN' });
    const index = await readFile(join(host.repo, '.git', 'index'));
    const localBefore = await git(host.repo, 'status', '--porcelain=v1');
    const input = deliveryInput(host);
    const lead = publication === 'up-to-date' ? 'Everything up-to-date.' : 'The branch is available.';
    const report = wording === 'brief'
      ? `${lead} Reused or created #12: ${PR.pullRequestUrl}, OPEN at ${host.head}.`
      : `${lead}\nGitHub confirms ${REPOSITORY}:${BRANCH} into ${REPOSITORY}:${BASE} at ${host.head}; ${PR.pullRequestUrl} is OPEN. Review and verification cover ${host.baseRevision}..${host.head}.`;
    host.coder.push(async () => {
      await host.deliver('repository', undefined, publication === 'lost push reply' ? 'push' : publication === 'lost creation reply' ? 'create' : undefined);
      return report;
    });
    host.judge.push(opened('repository'));

    await host.send(input);

    expectOpening(host, 'repository');
    expect(host.judgePrompts[0]).toMatch(/even with nothing to push, checks running, passed or failed/i);
    expect(host.judgePrompts[0]).toMatch(/including one performed during this call/i);
    expect(host.waits[0]?.recoveryCheckpoint?.machine).toMatchObject({ context: { openingReport: report } });
    for (const pin of [...Object.values(PR), host.head]) {
      expect(host.waits[0]?.recoveryCheckpoint?.prompt).toContain(`'${pin}'`);
    }
    if (host.caller) expect(host.caller.requests).toMatchObject([{ playbookId: 'pr', text: input }]);
    expect(host.pushes).toEqual(publication === 'up-to-date' ? [] : [host.head]);
    expect(host.github.creations.map(({ base, branch }) => ({ base, branch })))
      .toEqual(publication === 'up-to-date' ? [] : [{ base: BASE, branch: BRANCH }]);
    expect(await git(host.remote, 'rev-parse', `refs/heads/${BRANCH}`)).toBe(host.head);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(host.head);
    expect(await git(host.repo, 'status', '--porcelain=v1')).toBe(localBefore);
    expect(await readFile(join(host.repo, '.git', 'index'))).toEqual(index);
    if (publication.startsWith('lost')) {
      const lost = publication === 'lost push reply' ? 'push reply lost' : 'creation reply lost';
      const events = host.github.events;
      const lostAt = events.indexOf(lost);
      const reconciledAt = events.indexOf('read deliveries', lostAt + 1);
      expect(lostAt).toBeGreaterThan(-1);
      expect(reconciledAt).toBeGreaterThan(lostAt);
      expect(events.lastIndexOf(`observe ${PR.pullRequestUrl}`)).toBeGreaterThan(reconciledAt);
      if (publication === 'lost push reply') {
        expect(events.indexOf(`create ${PR.pullRequestUrl}`)).toBeGreaterThan(reconciledAt);
      }
    }
  });

  it.each([false, true].flatMap((nested) =>
    (['already merged', 'merged with deleted ref', 'Coder already waited and merged'] as const)
      .map((state) => ({ nested, state })),
  ))('routes $state to exact confirmation through caller = $nested', async ({ nested, state }) => {
    const host = await fixture({ nested });
    const coderActed = state === 'Coder already waited and merged';
    const removeRef = state === 'merged with deleted ref';
    const recordMerge = async () => {
      await git(host.remote, 'update-ref', `refs/heads/${BASE}`, host.head);
      if (removeRef) await git(host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
      host.github.setOpen({ ...PR, headRepository: REPOSITORY, head: host.head, state: 'MERGED' });
    };
    if (!coderActed) {
      await host.addExisting({ head: host.head, state: 'OPEN' });
      await recordMerge();
    }
    const report = coderActed
      ? `I went further: waited for checks and merged ${PR.pullRequestUrl}. The full head was ${host.head}.`
      : `Nothing to publish: GitHub records #12 MERGED at ${host.head}, ${PR.pullRequestUrl}.`;
    host.coder.push(async () => {
      if (coderActed) {
        await host.deliver('repository');
        await recordMerge();
      }
      expect(host.github.findDeliveries()).toMatchObject([{ ...PR, head: host.head, state: 'MERGED' }]);
      expect(await git(host.remote, 'rev-parse', `refs/heads/${BASE}`)).toBe(host.head);
      return report;
    });
    host.judge.push({ guard: 'reportedMerged', ...PR });

    await host.send(REQUEST);

    expect(host.waits).toEqual([]);
    expect(host.accepted).toEqual([accepted(CONFIRMATION, 'reportedMerged')]);
    expect(host.confirmations).toHaveLength(1);
    expect(host.confirmations[0]?.recoveryCheckpoint).toMatchObject({
      stateId: CONFIRMATION,
      machine: { context: { ...PR, publishedHead: host.head, mergeAction: 'confirm-only', openingReport: report } },
    });
    const command = host.confirmations[0]?.recoveryCheckpoint?.prompt;
    for (const pin of [...Object.values(PR), host.head, 'confirm-only']) expect(command).toContain(`'${pin}'`);
    expect(host.pushes).toEqual(coderActed ? [host.head] : []);
    expect(host.github.creations.map(({ base, branch }) => ({ base, branch })))
      .toEqual(coderActed ? [{ base: BASE, branch: BRANCH }] : []);
    expect(await git(host.repo, 'branch', '--show-current')).toBe(BRANCH);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(host.head);
    if (removeRef) expect(await host.branchHeads()).not.toContain(`refs/heads/${BRANCH}`);
    if (host.caller) expect(host.caller.requests).toMatchObject([{ playbookId: 'pr', text: REQUEST }]);
  });
});

describe('the candidate PR reads (playbook-76)', () => {
  const candidates = (host: Fixture) => host.calls.map(({ prompt }) => prompt.match(/^> Candidate: (.*)$/m)?.[1]);

  it.each([
    { name: 'an unborn branch', hide: ['switch', '-q', '--orphan', 'unborn'], show: ['switch', '-q', BRANCH] },
    { name: 'a folder that is no repository', hide: undefined, show: undefined },
  ])('stops before Coder in $name and goes on once there is a commit', async ({ hide, show }) => {
    const host = await fixture();
    const [metadata, aside] = [join(host.repo, '.git'), join(host.repo, '..', 'aside.git')];
    await (hide ? git(host.repo, ...hide) : rename(metadata, aside));

    expect(await host.send(REQUEST)).toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
      error: { message: 'Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry.' },
    });

    expect(host.calls).toEqual([]);
    expect(host.runtime.describeDelivery!().record.milestones).toEqual([]);
    // Neither a jump nor a repeated Coder step can pass the read by.
    const actions = host.runtime.describe!().actions.map(({ id }) => id);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatch(/^retry:/);

    await (show ? git(host.repo, ...show) : rename(aside, metadata));
    host.coder.push(() => host.deliver('repository'));
    host.judge.push(opened('repository'));
    await host.runtime.apply!({ actionId: actions[0]!, key: 'read-again', signal: new AbortController().signal });

    expect(host.calls[0]!.prompt).toContain(`> Original request: ${REQUEST}`);
    expect(candidates(host)).toEqual([host.head]);
    expectOpening(host, 'repository');
  });

  it('keeps the candidate while HEAD moves, whatever the report names, until a new request', async () => {
    const host = await fixture();
    const question = 'Which issue does this delivery close?';
    let moved = '';
    host.coder.push(async () => {
      await git(host.repo, 'commit', '-q', '--allow-empty', '-m', 'Later work');
      moved = await git(host.repo, 'rev-parse', 'HEAD');
      return question;
    }, () => `Pull request #12 is open at ${moved}.`, () => `Pull request #12 is still open at ${moved}.`, () => 'Refused.');
    host.judge.push({ guard: 'needsBossReply' }, { type: 'BOSS_REPLY' }, opened('squash'), opened('squash'));

    await host.send(REQUEST);
    await host.send('Issue #12.');
    expectOpening(host, 'squash');
    // The report is not yet confirmed, so it is known by its address alone.
    expect(host.runtime.describeDelivery!().record.milestones).toMatchObject([
      { key: 'pr/pr', complete: false, identifiers: [{ name: 'pullRequestUrl', value: PR.pullRequestUrl }] },
    ]);

    const apply = (actionId: string) =>
      host.runtime.apply!({ actionId, key: actionId, signal: new AbortController().signal });
    await apply(`jump:${OPENING}`);
    expect(host.waits).toHaveLength(2);
    expect(host.waits[1]?.recoveryCheckpoint?.machine).toMatchObject({ context: { publishedHead: host.head } });
    expect(candidates(host)).toEqual([host.head, host.head, host.head]);

    host.judge.push({ type: 'BOSS_INTENT' }, { guard: 'notPublished' });
    await host.runtime.handleBossInput({ text: `Deliver again. ${REQUEST}`, signal: new AbortController().signal });
    expect(candidates(host).at(-1)).toBe(moved);
  });
});
