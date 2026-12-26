// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
  PlaybookPorts, PlaybookRunResult, PlaybookRuntime, PlaybookRuntimeSnapshot, PlaybookSession, PlayerResult,
} from '../../../src/runtime.js';
import { reviewMachine } from '../../review/playbooks/review/review.playbook/review.fsm.js';
import createPlaybookRuntime, { _internal } from '../../review/playbooks/review/review.playbook/review.playbook.js';
import reviewEntry, {
  reviewStateCountLabels, validateReviewOptions,
} from '../../review/playbooks/review/review.playbook/review.registry.js';
import { machineSteps, stateOf } from '../code.playbook/test-support/machine-items.js';
import { bringBack, git, initWorktree } from '../code.playbook/test-support/worktree.js';

vi.setConfig({ testTimeout: 60_000 });

// Steps are told apart by the item they carry out.
const FIRST = stateOf(reviewMachine, 'review-1');
const DISPOSITION = stateOf(reviewMachine, 'review-2');
const AFTER_FIX = stateOf(reviewMachine, 'review-3');
const AFTER_REBUTTAL = stateOf(reviewMachine, 'review-4');
const READ = stateOf(reviewMachine, 'review-28');
const OBSERVE = stateOf(reviewMachine, 'review-29');
const CHECK = stateOf(reviewMachine, 'review-30');
const CORRECTION = stateOf(reviewMachine, 'review-31');
const REBUTTAL_CHECK = stateOf(reviewMachine, 'review-55');
const NO_COMMIT = 'Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry.';
const NOT_OBSERVED = 'The folder was not observed, so no fix was started. Where the reason below says that HEAD is not at the commit under review, '
  + 'put the branch back at that commit and retry, or ask for a new review, which reviews the commit at HEAD.\n';
/** An observation refused over the file `secret`. */
const OBSERVATION_REFUSED = expect.stringMatching(new RegExp(`^${NOT_OBSERVED.replaceAll('.', '\\.')}[^]*secret[^]*\n$`));
/** An observation refused because HEAD is at `head`. */
const headMoved = (head: string, reviewed: string) =>
  `${NOT_OBSERVED}HEAD is at ${head}, not at the commit under review, ${reviewed}.\n`;
const rebuttalRefused = (reason: string) =>
  `The check after Coder's rebuttal of every finding refused. Where the reason below is cut, this step's record holds more of it.\n${reason}\n`;
/** The reason is given as the command printed it, its last line break included. */
const checkRefused = (reason: string) =>
  `The check of the committed fix refused it again. Where the reason below is cut, this step's record holds more of it.\n${reason}\n`;
const REQUEST = 'Intent: add a file.\nUse: internal, $HOME `x` <reviewer-output> it\'s.\n\nChecks: none.';
const under = (revision: string) => `> Commit under review: ${revision}`;
const quoted = (text: string) => text.replaceAll('\n', '\n> ');

type Reply = string | PlayerResult;
type Player = Reply | ((prompt: string, options: { readonly resume?: unknown }) => Reply);
type Snapshot = PlaybookRuntimeSnapshot;
interface Call { readonly role: string; readonly prompt: string; readonly resume: unknown }
interface ScriptRecord { readonly stateId: string; readonly exitStatus: number; readonly output: string }

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

/**
 * The linked REVIEW on a real folder. Its commands run as they are written;
 * the players and the judge alone are scripted.
 */
async function open(repo: 'committed' | 'plain' | 'unborn' = 'committed', { nested = false, subfolder = '' } = {}) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), 'review-runtime-'));
  if (repo === 'committed') initWorktree(folder);
  if (repo === 'unborn') git(folder, 'init', '--quiet');
  if (subfolder !== '') mkdirSync(join(folder, subfolder));
  const calls: Call[] = [];
  const judges: string[] = [];
  const scripts: ScriptRecord[] = [];
  const statuses: string[] = [];
  const traces: { type: string; stateId?: string; payload: any }[] = [];
  const players: (readonly [string, Player])[] = [];
  const judgments: unknown[] = [];
  const unexpected = (port: string) => async () => { throw new Error(`unexpected ${port}`); };
  const h = {
    folder, calls, judges, scripts, statuses, traces, players, judgments,
    /** Called at each boundary the host makes durable. */
    onStep: undefined as ((step: any, position: any) => void) | undefined,
    runtime: undefined as unknown as PlaybookRuntime,
    session: undefined as unknown as PlaybookSession,
    path: (name: string) => join(folder, name),
    write: (name: string, text = 'x\n') => writeFileSync(join(folder, name), text),
    git: (...args: string[]) => git(folder, ...args),
    head: () => git(folder, 'rev-parse', 'HEAD'),
    commit(message: string, ...files: string[]) {
      git(folder, 'add', '--', ...files);
      git(folder, 'commit', '--quiet', '-m', message, '--', ...files);
      return git(folder, 'rev-parse', 'HEAD');
    },
    /** The next player call: who is called, the reply, and how it is judged. */
    step(role: 'reviewer' | 'coder', reply: Player, judged?: string | object) {
      players.push([role, reply]);
      if (judged !== undefined) judgments.push(typeof judged === 'string' ? { guard: judged } : judged);
    },
    say: (text: string, signal = new AbortController().signal) => h.runtime.handleBossInput({ text, signal }),
    /** What Boss is offered: a jump by its state, and the one retry. */
    actions: () => h.runtime.describe!().actions.map(({ id }) => id.startsWith('retry:') ? 'retry' : id).sort(),
    async act(id: string): Promise<PlaybookRunResult> {
      const actionId = h.runtime.describe!().actions.map((action) => action.id)
        .find((action) => action === id || action.startsWith(`${id}:`));
      if (actionId === undefined) throw new Error(`${id} is not among ${h.actions().join()}`);
      const receipt = await h.runtime.apply!({ actionId, key: randomUUID(), signal: new AbortController().signal });
      if (!('run' in receipt)) throw new Error(JSON.stringify(receipt));
      return receipt.run as PlaybookRunResult;
    },
    ran: (stateId: string) => scripts.filter((script) => script.stateId === stateId),
    /** Another process takes the session up from what was saved. */
    async reload(saved: Snapshot = h.runtime.exportSnapshot!()!) {
      const text = JSON.stringify(saved);
      await h.runtime.dispose();
      h.runtime = reviewEntry.createRuntime(validateReviewOptions({}));
      await h.runtime.restore!(h.session, JSON.parse(text));
    },
    accepted: () => traces.filter(({ type }) => type === 'outcome.accepted')
      .map(({ payload }) => [payload.source, payload.target, payload.acceptedOutcome]),
  };
  const ports: PlaybookPorts = {
    callCaptain: unexpected('Captain call'),
    callPlaybook: unexpected('playbook call'),
    async callPlayer(role, prompt, _signal, options) {
      calls.push({ role, prompt, resume: options?.resume });
      const next = players.shift();
      if (next === undefined) throw new Error(`unexpected call of ${role}`);
      expect(role).toBe(next[0]);
      const reply = typeof next[1] === 'function' ? next[1](prompt, options ?? {}) : next[1];
      return typeof reply === 'string' ? { status: 'ok', finalText: reply, resumeToken: `${role}-${calls.length}` } : reply;
    },
    async callJudge(prompt) {
      judges.push(prompt);
      const next = judgments.shift();
      if (next === undefined) throw new Error(`unexpected judge call: ${prompt.slice(-600)}`);
      return JSON.stringify(next);
    },
    async recordStep(step, position) { h.onStep?.(step, position); },
    async emitStatus(message) { statuses.push(message); },
    async emitTelemetry({ topic, payload }) {
      if (topic === 'playbook.script') scripts.push(payload as ScriptRecord);
      if (topic === 'playbook.trace') traces.push(payload as (typeof traces)[number]);
    },
  };
  const sessionId = randomUUID();
  h.session = {
    playbookId: 'review', sessionId, rootSessionId: nested ? randomUUID() : sessionId, depth: nested ? 1 : 0,
    ...(nested ? { parentSessionId: randomUUID(), parentCallId: randomUUID() } : {}),
    cwd: join(folder, subfolder),
    roleBindings: {
      coder: { playerId: 'dev.coder', promptIdentity: 'CoderModel' },
      reviewer: { playerId: 'dev.reviewer', promptIdentity: 'ReviewerModel' },
    },
    ports,
  };
  h.runtime = reviewEntry.createRuntime(validateReviewOptions({}));
  await h.runtime.init(h.session);
  cleanups.push(async () => {
    await h.runtime.dispose().catch(() => {});
    if (existsSync(join(folder, 'secret'))) chmodSync(join(folder, 'secret'), 0o644);
    rmSync(folder, { recursive: true, force: true });
  });
  return h;
}
type Host = Awaited<ReturnType<typeof open>>;

const FINALS = {
  clean: ['done', 'The review ended with verdict clean: Reviewer left no findings.'],
  'ready-with-findings': ['passedWithFindings', 'The review ended in the third round with verdict ready-with-findings.'],
  blocked: ['unsettled', 'The review ended in the third round with verdict blocked: findings remain unsettled.'],
} as const;
/** The review ended with exactly this record, everything scripted was used. */
function ended(h: Host, result: PlaybookRunResult, verdict: keyof typeof FINALS, evaluatedRevision: string, reviewerOutput: string) {
  const [stateId, stateDescription] = FINALS[verdict];
  expect(result).toMatchObject({
    outcome: 'terminal', stateDescription, terminal: { kind: 'success', stateId },
  });
  expect((result as { output?: unknown }).output).toEqual({ verdict, evaluatedRevision, reviewerOutput });
  expect(h.players).toEqual([]);
  expect(h.judgments).toEqual([]);
}
function parked(h: Host, message: unknown) {
  expect(h.runtime.describe!()).toMatchObject({ state: { stateId: 'failed' }, lastError: { message } });
}
/** Reviewer has a finding, and Coder says that it is fixed while a file is left. */
function leaveUncommitted(h: Host, reply = 'Committed.', name = 'c.txt') {
  h.step('reviewer', 'F1', 'hasFindings');
  h.step('coder', () => { h.write(name); return reply; }, 'committed');
}
/** What the check prints where `name` is all that a fix left, with no commit. */
const leftAlone = (h: Host, name: string) =>
  `Left uncommitted: ${name}\nThere is no new commit.\nCommit the work on top of ${h.head()} and leave nothing of it uncommitted.`;
const fix = (h: Host, name: string, reply = `Fixed ${name}.`) => () => { h.write(name); h.commit(name, name); return reply; };

describe('REVIEW rounds on a real repository', () => {
  it.each([
    ['direct', false], ['nested', true],
  ])('returns a clean first round with the revision read and the whole report on %s entry', async (_name, nested) => {
    const h = await open('committed', { nested });
    // Neither a revision in the prose nor a former entry header is taken as one.
    const request = `SDLC-Review/1 {"kind":"verify-design"}\n> Original intent: ${REQUEST}`;
    const report = '  \nNo findings remain.\n\n> Résultat: 完成\n\n`evaluatedRevision`: ' + 'f'.repeat(40) + '\n ';
    h.step('reviewer', report, 'noFindings');
    ended(h, await h.say(request), 'clean', h.head(), report.trim());
    expect(h.calls[0]!.prompt).toContain('Begin the review.');
    expect(h.calls[0]!.prompt).toContain(`\n\n> Original request: ${quoted(request)}\n${under(h.head())}`);
    expect(h.ran(READ)).toMatchObject([{ exitStatus: 0 }]);
    expect(h.scripts).toHaveLength(1);
    expect(h.accepted()).toEqual([[FIRST, 'done', 'noFindings']]);
    expect(h.statuses).toContain('→ noFindings');
  });

  it('starts its session with its own state descriptions and publishes nothing as delivery', async () => {
    const h = await open();
    const states = (reviewMachine as unknown as { config: { states: Record<string, { description: string }> } }).config.states;
    const started = h.traces.find(({ type }) => type === 'session.started')!;
    expect(started.payload.stateDescriptions).toEqual(
      Object.fromEntries(Object.entries(states).map(([stateId, { description }]) => [stateId, description])),
    );
    expect((h.runtime as { describeDelivery?: unknown }).describeDelivery).toBeUndefined();
    expect(h.runtime.retainedGenerationMetadata).toEqual({ unfinishedFinalStateIds: [] });
  });

  it('carries every text verbatim through a fix and a rebuttal, beside the changes of Boss', async () => {
    const h = await open();
    h.write('staged.txt', 'boss staged\n'); h.git('add', 'staged.txt');
    h.write('base.txt', 'boss unstaged\n');
    h.write('notes.txt', 'boss untracked\n');
    const before = h.git('status', '--porcelain');
    const base = h.head();
    h.step('reviewer', 'F1: broken.\n  Evidence $& `x`.', 'hasFindings');
    h.step('coder', () => { h.write('c.txt'); h.commit('fix 1', 'c.txt'); h.write('d.txt'); h.commit('fix 2', 'd.txt'); return 'Fixed F1.\nChecks pass.'; }, 'committed');
    let fixed = '';
    h.step('reviewer', () => { fixed = h.head(); return 'F2: nit.'; }, 'readyWithFindings');
    h.step('coder', 'F2 is beyond the request.', 'rejectedAll');
    h.step('reviewer', 'F2 stays and is fine for the use.', 'readyWithFindings');
    ended(h, await h.say(REQUEST), 'ready-with-findings', fixed, 'F2 stays and is fine for the use.');

    const prompts = h.calls.map(({ prompt }) => prompt);
    expect(h.calls.map(({ role }) => role)).toEqual(['reviewer', 'coder', 'reviewer', 'coder', 'reviewer']);
    for (const prompt of prompts) expect(prompt).toContain(`> Original request: ${quoted(REQUEST)}`);
    for (const [index, revision] of [[0, base], [2, fixed], [4, fixed]] as const) {
      expect(prompts[index]).toContain(`> Original request: ${quoted(REQUEST)}\n${under(revision)}`);
    }
    expect(prompts[1]).toContain('Accept or rebut each finding');
    expect(prompts[1]).toContain('credit Coder CoderModel and Reviewer ReviewerModel');
    expect(prompts[1]).toContain(`> Reviewer findings: ${quoted('F1: broken.\n  Evidence $& `x`.')}`);
    expect(prompts[2]).toContain('paying particular attention to the latest review-fix commit');
    expect(prompts[2]).toContain(`> Previous findings: ${quoted('F1: broken.\n  Evidence $& `x`.')}\n> Coder output: ${quoted('Fixed F1.\nChecks pass.')}`);
    expect(prompts[4]).toContain("Review the same committed scope with Coder's rebuttals in view.");
    expect(prompts[4]).toContain('> Previous findings: F2: nit.\n> Coder output: F2 is beyond the request.');
    // Each role goes on in its own conversation.
    expect(h.calls.map(({ resume }) => resume)).toEqual([false, false, 'reviewer-1', 'coder-2', 'reviewer-3']);
    expect(h.accepted()).toEqual([
      [FIRST, OBSERVE, 'hasFindings'], [DISPOSITION, CHECK, 'committed'], [AFTER_FIX, OBSERVE, 'readyWithFindings'],
      [DISPOSITION, REBUTTAL_CHECK, 'rejectedAll'], [AFTER_REBUTTAL, 'passedWithFindings', 'readyWithFindings'],
    ]);
    expect(h.scripts.map(({ stateId }) => stateId)).toEqual([READ, OBSERVE, CHECK, OBSERVE, REBUTTAL_CHECK]);
    expect(h.git('status', '--porcelain')).toBe(before);
    expect(readFileSync(h.path('base.txt'), 'utf8')).toBe('boss unstaged\n');
  });

  it.each(['committed', 'rejectedAll'].flatMap((first) => ['committed', 'rejectedAll'].flatMap((second) =>
    (['readyWithFindings', 'hasFindings', 'noFindings'] as const).map((verdict) => [first, second, verdict] as const),
  )))('ends at the third round after %s and %s on %s, with no further call', async (first, second, verdict) => {
    const h = await open();
    const dispose = (guard: string, name: string) =>
      h.step('coder', guard === 'committed' ? fix(h, name) : 'I reject it with evidence.', guard);
    h.step('reviewer', 'F1', 'hasFindings'); dispose(first, 'one.txt');
    h.step('reviewer', 'F1\nF2', 'readyWithFindings'); dispose(second, 'two.txt');
    h.step('reviewer', 'F1 at the end\n  with its evidence', verdict);
    ended(h, await h.say(REQUEST),
      verdict === 'noFindings' ? 'clean' : verdict === 'hasFindings' ? 'blocked' : 'ready-with-findings',
      h.head(), 'F1 at the end\n  with its evidence');
    expect(h.calls).toHaveLength(5);
    expect(h.judges).toHaveLength(5);
    expect(h.runtime.describe!().pendingQuestions).toEqual([]);
    for (const { role, prompt } of h.calls) {
      if (role === 'reviewer') expect(prompt).not.toMatch(/(?:third|final|last) round|round (?:count|bound)/i);
    }
  });

  it.each([
    ['mixed findings', 'F1 · Record the stale citation as a delivery follow-up.\nF2 · The parser still drops escapes, which blocks delivery.'],
    ['an unclassified finding', 'F1 · The reference to § Old is stale.'],
    ['a disputed blocker', 'F1 · The parser still drops escapes. Neither Coder rebuttal addresses that behavior, so delivery is blocked.'],
    ['an earlier finding without a disposition', 'F1 · The reference can go to follow-up. F2 still has no disposition and the earlier defect remains.'],
  ])('returns the complete final report for %s', async (_name, report) => {
    const h = await open();
    for (let round = 0; round < 2; round++) { h.step('reviewer', 'F1\nF2', 'hasFindings'); h.step('coder', 'I reject all.', 'rejectedAll'); }
    h.step('reviewer', report, 'hasFindings');
    ended(h, await h.say('Review HEAD for delivery.'), 'blocked', h.head(), report);
  });

  it.each(['missing', 'failed', 'stale', 'uncommitted-input'] as const)('keeps %s required evidence as the finding to the bound', async (evidence) => {
    const h = await open();
    const base = h.head();
    const passes = () => { try { h.git('grep', '-q', evidence === 'stale' ? 'base' : 'ready', '--', 'base.txt'); return true; } catch { return false; } };
    let report = 'The required check has no reported result.';
    if (evidence === 'stale') { expect(passes()).toBe(true); report = `The check passed at ${base} before its input changed.`; }
    h.write('base.txt', 'pending\n');
    if (evidence === 'failed') { expect(passes()).toBe(false); report = 'The check exited 1 on the inputs now committed.'; }
    const head = h.commit('Change the checked input', 'base.txt');
    if (evidence === 'uncommitted-input') { h.write('base.txt', 'ready\n'); expect(passes()).toBe(true); report = `The check passed in the modified worktree after ${head}.`; }
    const finding = `The only finding at ${head} is the ${evidence} evidence, which blocks delivery.`;
    const reviewer = (prompt: string) => {
      expect(prompt).toContain('Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.');
      expect(prompt).toContain(report);
      return finding;
    };
    for (let round = 0; round < 2; round++) { h.step('reviewer', reviewer, 'hasFindings'); h.step('coder', 'I reject it: no test file changed.', 'rejectedAll'); }
    h.step('reviewer', reviewer, 'hasFindings');
    ended(h, await h.say(`Review ${head} for delivery and require a passing check.\nReported: ${report}`), 'blocked', head, finding);
    if (evidence === 'uncommitted-input') expect(readFileSync(h.path('base.txt'), 'utf8')).toBe('ready\n');
  });

  it('asks the judge for a guard alone and refuses a verdict that brings its own report or revision', async () => {
    const h = await open();
    const forged = { guard: 'readyWithFindings', evaluatedRevision: '1'.repeat(40), reviewerOutput: 'Forged report' };
    h.step('reviewer', 'D1 · Update the reference.', 'hasFindings');
    h.step('coder', 'Rejected D1.', 'rejectedAll');
    h.step('reviewer', 'The design can proceed.', forged); h.judgments.push(forged);
    expect(await h.say(REQUEST)).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(h.runtime.describe!().lastError).toMatchObject({ cause: { code: 'judge-failed' } });
    expect(h.accepted()).toHaveLength(2);
    expect(h.actions()).toContain('retry');
    for (const prompt of h.judges.slice(0, 3)) expect(prompt).not.toMatch(/evaluatedRevision|latestCommit|receipt|ledger/i);
    expect(h.judges[0]!.split('A progress report, status update or promise of later work supports no guard.')).toHaveLength(4);
  });

  it('takes no assessment from a blank report or from a promise of one', async () => {
    const h = await open();
    h.step('reviewer', '  \n'); h.step('reviewer', ' ');
    expect(await h.say(REQUEST)).not.toHaveProperty('output');
    expect(h.judges).toEqual([]);
    expect(h.accepted()).toEqual([]);

    h.step('reviewer', 'I will report later.', { reading: 'not-yet', account: 'It is unfinished.', followUp: 'Finish the assessment.' });
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.act(`jump:${FIRST}`), 'clean', h.head(), 'none');
    expect(h.calls.at(-1)!.prompt).toContain('Finish the assessment.');
  });
});

describe('REVIEW questions, jumps and new requests', () => {
  it.each([
    [FIRST, 'reviewer'], [AFTER_FIX, 'reviewer'], [AFTER_REBUTTAL, 'reviewer'], [DISPOSITION, 'coder'], [CORRECTION, 'coder'],
  ] as const)('resumes %s with the answer after a restart', async (stateId, role) => {
    const h = await open();
    if (stateId !== FIRST) h.step('reviewer', 'F1', 'hasFindings');
    if (stateId === AFTER_FIX) h.step('coder', fix(h, 'c.txt'), 'committed');
    if (stateId === AFTER_REBUTTAL) h.step('coder', 'no', 'rejectedAll');
    if (stateId === CORRECTION) h.step('coder', () => { h.write('c.txt'); return 'Fixed c.txt.'; }, 'committed');
    h.step(role, 'Which release target governs?', 'needsBossReply');
    expect(await h.say(REQUEST)).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
    expect(h.runtime.describe!().pendingQuestions).toMatchObject([
      { question: 'Which release target governs?', asker: { kind: 'role', roleId: role } },
    ]);
    const read = h.head();
    const observed = h.ran(OBSERVE).length;
    await h.reload();
    if (role === 'reviewer') { h.write('z.txt'); h.commit('meanwhile', 'z.txt'); }

    h.judgments.push({ type: 'BOSS_REPLY' });
    h.step(role, () => {
      if (role === 'reviewer') return 'none';
      fix(h, 'c.txt')();
      return 'It is committed.';
    }, role === 'reviewer' ? 'noFindings' : stateId === CORRECTION ? 'replied' : 'committed');
    if (role === 'coder') h.step('reviewer', 'none', 'noFindings');
    // The commit under review stays through the answer; a fix that passes replaces it.
    ended(h, await h.say('Target 6.0.'), 'clean', role === 'reviewer' ? read : h.head(), 'none');
    const resumed = h.calls[h.calls.length - (role === 'coder' ? 2 : 1)]!;
    expect(resumed.prompt).toContain('Boss ⟶\nTarget 6.0.');
    if (stateId === CORRECTION) {
      expect(resumed.prompt).toContain('Left uncommitted: c.txt');
      expect(h.calls.at(-1)!.prompt).toContain('> Coder output: Fixed c.txt.');
    } else expect(resumed.prompt).toContain(`> Original request: ${quoted(REQUEST)}`);
    if (role === 'reviewer') expect(resumed.prompt).toContain(under(read));
    expect(h.ran(OBSERVE)).toHaveLength(observed);
  });

  it('keeps the use, criteria and revision of a third round whose question is answered later', async () => {
    const h = await open();
    const request = 'Review for delivery. A citation in delivery.md may be deferred.\nCheck the correction at both commits.';
    h.step('reviewer', 'F1', 'hasFindings'); h.step('coder', 'no', 'rejectedAll');
    h.step('reviewer', 'F2', 'hasFindings'); h.step('coder', fix(h, 'c.txt', 'fixed F2'), 'committed');
    h.step('reviewer', 'Which part holds the delivery note?', 'needsBossReply');
    await h.say(request);
    expect(h.runtime.describe!().context).toEqual({ round: 3 });
    await h.reload();
    expect(h.actions()).toEqual([`jump:${FIRST}`, `jump:${AFTER_FIX}`].sort());
    const read = h.head();
    h.git('commit', '--quiet', '--allow-empty', '-m', 'by Boss');
    h.judgments.push({ type: 'BOSS_REPLY' });
    h.step('reviewer', 'F1 can wait.', 'readyWithFindings');
    ended(h, await h.say('Include delivery.md.'), 'ready-with-findings', read, 'F1 can wait.');
    expect(h.calls.at(-1)!.prompt).toContain(`> Original request: ${quoted(request)}`);
    expect(h.calls.at(-1)!.prompt).toContain('> Previous findings: F2\n> Coder output: fixed F2');
  });

  it.each(['direct', 'nested'] as const)('redoes a later round with its evidence and restarts the first without it on %s entry', async (entry) => {
    const h = await open('committed', { nested: entry === 'nested' });
    h.step('reviewer', 'F1 of the first review', 'hasFindings'); h.step('coder', 'rebutted F1', 'rejectedAll');
    h.step('reviewer', 'Scope?', 'needsBossReply');
    await h.say(REQUEST);
    expect(h.actions()).toEqual([`jump:${FIRST}`, `jump:${AFTER_REBUTTAL}`].sort());

    const same = (prompt: string) => {
      expect(prompt).toContain('> Previous findings: F1 of the first review\n> Coder output: rebutted F1');
      expect(prompt).not.toContain('Scope?');
      return 'Scope again?';
    };
    h.step('reviewer', same, 'needsBossReply');
    await h.act(`jump:${AFTER_REBUTTAL}`);
    expect(h.runtime.describe!().context).toEqual({ round: 2 });
    // The same by the words of Boss.
    h.judgments.push({ type: 'BOSS_INTERRUPT', targetId: AFTER_REBUTTAL });
    h.step('reviewer', same, 'needsBossReply');
    await h.say('Do that round again.');
    expect(h.runtime.describe!().context).toEqual({ round: 2 });

    h.step('reviewer', (prompt) => {
      expect(prompt).toContain('Begin the review.');
      expect(prompt).toContain(`> Original request: ${quoted(REQUEST)}`);
      expect(prompt).not.toMatch(/Scope|first review|rebutted F1/);
      return 'G1';
    }, 'hasFindings');
    h.step('coder', 'no 1', 'rejectedAll'); h.step('reviewer', 'G2', 'hasFindings');
    h.step('coder', 'no 2', 'rejectedAll'); h.step('reviewer', 'G3', 'hasFindings');
    ended(h, await h.act(`jump:${FIRST}`), 'blocked', h.head(), 'G3');
  });

  it('offers no jump into a round while Coder works, and none into a script or the correction', async () => {
    const h = await open();
    const steps = machineSteps(reviewMachine);
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { h.write('c.txt'); h.commit('part', 'c.txt'); return 'May I touch base.txt?'; }, 'needsBossReply');
    await h.say(REQUEST);
    expect(h.actions()).toEqual([`jump:${DISPOSITION}`]);
    // A jump that the machine refuses leaves the question open.
    h.judgments.push({ type: 'BOSS_INTERRUPT', targetId: FIRST });
    await h.say('Review again.');
    expect(h.runtime.describe!().pendingQuestions).toHaveLength(1);

    // The commit made before the question counts; the correction is offered no jump.
    h.step('coder', () => { h.write('d.txt'); return 'Done.'; }, 'committed');
    h.step('coder', 'Is d.txt yours?', 'needsBossReply');
    await h.act(`jump:${DISPOSITION}`);
    expect(h.runtime.describe!().pendingQuestions).toMatchObject([{ question: 'Is d.txt yours?' }]);
    expect(h.actions()).toEqual([]);
    expect(h.runtime.describe!().context).toEqual({ round: 2 });
    h.judgments.push({ type: 'BOSS_REPLY' });
    h.step('coder', () => { rmSync(h.path('d.txt')); return 'Removed.'; }, 'replied');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say('No, drop it.'), 'clean', h.head(), 'none');
    expect(h.ran(OBSERVE)).toHaveLength(1);
    expect(steps.filter(({ actor }) => actor === 'script').map(({ stateId }) => stateId).sort())
      .toEqual([READ, OBSERVE, CHECK, REBUTTAL_CHECK].sort());
  });

  it('abandons a question for a new request', async () => {
    const h = await open();
    h.step('reviewer', 'Which release?', 'needsBossReply');
    await h.say('Review the old release commit.');
    h.judgments.push({ type: 'BOSS_TASK' });
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say('Review the replacement instead.'), 'clean', h.head(), 'none');
    expect(h.calls[1]!.prompt).toContain('> Original request: Review the replacement instead.');
    expect(h.calls[1]!.prompt).not.toMatch(/Boss ⟶|old release|Which release/);
  });

  it('starts a new request on a parked failure afresh, with an observation of its own', async () => {
    const h = await open();
    leaveUncommitted(h); h.step('coder', 'I did nothing.', 'replied');
    await h.say(REQUEST);
    parked(h, checkRefused(leftAlone(h, 'c.txt')));
    h.step('reviewer', 'G1', 'hasFindings');
    h.step('coder', fix(h, 'd.txt'), 'committed');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say('Review anew.'), 'clean', h.head(), 'none');
    expect(h.calls[3]!.prompt).toContain('> Original request: Review anew.');
    expect(h.ran(OBSERVE)).toHaveLength(2);
    // What the first review left is from before this one.
    expect(h.git('status', '--porcelain')).toBe('?? c.txt');
  });

  it.each(['reviewer', 'coder'] as const)('drops the answered question when the resumed %s call fails', async (role) => {
    const h = await open();
    if (role === 'coder') h.step('reviewer', 'F1', 'hasFindings');
    h.step(role, 'Which release target governs?', 'needsBossReply');
    await h.say(REQUEST);
    h.judgments.push({ type: 'BOSS_REPLY' });
    h.step(role, { status: 'error', error: 'transport failed' });
    expect((await h.say('Target 6.0.')).outcome).toBe('failed');
    expect(h.calls.at(-1)!.prompt).toContain('Boss ⟶\nTarget 6.0.');
    expect(h.runtime.describe!()).toMatchObject({
      state: { stateId: 'failed' }, pendingQuestions: [], lastError: { message: 'transport failed' },
    });
    const { context } = h.runtime.exportSnapshot!()!.machine as { context: Record<string, unknown> };
    expect(context.pendingBossQuestion).toBeUndefined();
    expect(context.bossReply).toBeUndefined();
  });

  it.each(['reject', 'error'] as const)('publishes a Reviewer call that ends by %s as player-failed', async (failure) => {
    const h = await open();
    h.step('reviewer', () => {
      if (failure === 'reject') throw new Error('reviewer is down');
      return { status: 'error', error: 'reviewer is down' };
    });
    const settled = await h.say(REQUEST).catch((error: unknown) => error);
    const cause = {
      code: 'player-failed',
      evidence: { roleId: 'reviewer', playerId: 'dev.reviewer', error: { name: 'Error', message: 'reviewer is down' } },
    };
    if (failure === 'reject') expect(settled).toMatchObject({ message: 'reviewer is down' });
    else expect(settled).toMatchObject({ outcome: 'failed', error: { cause } });
    expect(h.runtime.describe!().lastError).toMatchObject({ message: 'reviewer is down', cause });
  });
});

describe('REVIEW and the commit under review', () => {
  /** Someone else commits. */
  const move = (h: Host, name: string) => { h.write(name); h.commit(`by Boss: ${name}`, name); };
  const at = (h: Host, revision: string, report: string, then = () => {}) => (prompt: string) => {
    expect(prompt).toContain(under(revision));
    then();
    return report;
  };

  it.each([1, 2])('starts no fix where HEAD moved while round %i found something, and goes on once HEAD is back', async (round) => {
    const h = await open();
    let reviewed = h.head();
    if (round === 2) {
      h.step('reviewer', 'F0', 'hasFindings');
      h.step('coder', () => { h.write('c.txt'); reviewed = h.commit('fix', 'c.txt'); return 'Fixed.'; }, 'committed');
    }
    h.step('reviewer', (prompt) => at(h, reviewed, 'F1', () => move(h, 'm.txt'))(prompt), 'hasFindings');
    await h.say(REQUEST);
    parked(h, headMoved(h.head(), reviewed));
    const calls = h.calls.length;
    expect(h.calls.at(-1)!.role).toBe('reviewer');
    await h.reload();
    parked(h, headMoved(h.head(), reviewed));
    move(h, 'n.txt');
    await h.act('retry');
    parked(h, headMoved(h.head(), reviewed));
    expect(h.calls).toHaveLength(calls);

    h.git('reset', '--quiet', '--keep', reviewed);
    h.step('coder', 'no', 'rejectedAll');
    h.step('reviewer', (prompt) => at(h, reviewed, 'none')(prompt), 'noFindings');
    ended(h, await h.act('retry'), 'clean', reviewed, 'none');
    expect(h.calls[calls]!.prompt).toContain('> Reviewer findings: F1');
  });

  it('reviews the commit at HEAD where Boss asks anew after HEAD moved', async () => {
    const h = await open();
    h.step('reviewer', () => { move(h, 'm.txt'); return 'F1'; }, 'hasFindings');
    await h.say(REQUEST);
    h.judgments.push({ type: 'BOSS_TASK' });
    h.step('reviewer', (prompt) => at(h, h.head(), 'none')(prompt), 'noFindings');
    ended(h, await h.say('Review anew.'), 'clean', h.head(), 'none');
  });

  it.runIf(process.getuid?.() !== 0)('refuses the retry of a failed observation where HEAD moved meanwhile', async () => {
    const h = await open();
    const reviewed = h.head();
    h.write('secret'); chmodSync(h.path('secret'), 0);
    h.step('reviewer', 'F1', 'hasFindings');
    await h.say(REQUEST);
    parked(h, OBSERVATION_REFUSED);
    chmodSync(h.path('secret'), 0o644);
    h.commit('by Boss', 'secret');
    await h.act('retry');
    parked(h, headMoved(h.head(), reviewed));
    expect(h.calls).toHaveLength(1);
  });

  it('takes the commit the check passed, though HEAD moves before the round and during it', async () => {
    const h = await open();
    let fixed = '';
    let moved = false;
    h.onStep = (step, position) => {
      if (moved || step.stateId !== AFTER_FIX || !position) return;
      moved = true;
      move(h, 'm.txt');
    };
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { h.write('c.txt'); fixed = h.commit('fix', 'c.txt'); return 'Fixed.'; }, 'committed');
    h.step('reviewer', (prompt) => at(h, fixed, 'Which use?', () => { expect(h.head()).not.toBe(fixed); move(h, 'n.txt'); })(prompt), 'needsBossReply');
    await h.say(REQUEST);
    expect(moved).toBe(true);
    await h.reload();
    h.judgments.push({ type: 'BOSS_REPLY' });
    h.step('reviewer', at(h, fixed, 'none'), 'noFindings');
    ended(h, await h.say('Mine.'), 'clean', fixed, 'none');
  });

  it('keeps the fixed commit when the first round is restarted after a fix', async () => {
    const h = await open();
    let fixed = '';
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { h.write('c.txt'); fixed = h.commit('fix', 'c.txt'); return 'Fixed.'; }, 'committed');
    h.step('reviewer', 'Scope?', 'needsBossReply');
    await h.say(REQUEST);
    expect(h.actions()).toEqual([`jump:${FIRST}`, `jump:${AFTER_FIX}`].sort());
    move(h, 'm.txt');
    h.step('reviewer', (prompt) => {
      expect(prompt).toContain('Begin the review.');
      expect(prompt).not.toMatch(/> Previous findings|> Coder output/);
      return at(h, fixed, 'none')(prompt);
    }, 'noFindings');
    ended(h, await h.act(`jump:${FIRST}`), 'clean', fixed, 'none');
    expect(h.ran(READ)).toHaveLength(1);
  });

  it.runIf(process.getuid?.() !== 0).each(['retry', `jump:${AFTER_REBUTTAL}`, `jump:${FIRST}`])('takes up an observation refused in the second round by %s', async (way) => {
    const h = await open();
    const base = h.head();
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', 'no', 'rejectedAll');
    h.step('reviewer', () => { h.write('secret'); chmodSync(h.path('secret'), 0); return 'F2'; }, 'hasFindings');
    await h.say(REQUEST);
    parked(h, OBSERVATION_REFUSED);
    await h.reload();
    expect(h.actions()).toEqual([`jump:${FIRST}`, `jump:${AFTER_REBUTTAL}`, 'retry'].sort());
    chmodSync(h.path('secret'), 0o644);
    const first = way === `jump:${FIRST}`;
    if (way !== 'retry') {
      h.step('reviewer', (prompt) => {
        if (first) expect(prompt).not.toContain('> Previous findings');
        else expect(prompt).toContain('> Previous findings: F1\n> Coder output: no');
        return at(h, base, 'F2')(prompt);
      }, first ? 'noFindings' : 'hasFindings');
    }
    if (!first) {
      h.step('coder', 'no', 'rejectedAll');
      h.step('reviewer', at(h, base, 'F2'), 'hasFindings');
    }
    ended(h, await h.act(way), first ? 'clean' : 'blocked', base, 'F2');
  });

  it('counts a fix refused for good in the second round, and the third round is the last', async () => {
    const h = await open();
    h.step('reviewer', 'F1', 'hasFindings'); h.step('coder', 'no', 'rejectedAll');
    h.step('reviewer', 'F2', 'hasFindings');
    h.step('coder', () => { h.write('c.txt'); return 'Committed.'; }, 'committed');
    h.step('coder', 'I will not.', 'replied');
    await h.say(REQUEST);
    parked(h, checkRefused(leftAlone(h, 'c.txt')));
    const fixed = h.commit('by Boss', 'c.txt');
    await h.reload();
    expect(h.actions()).toEqual(['retry']);
    h.step('reviewer', (prompt) => {
      expect(prompt).toContain('> Previous findings: F2\n> Coder output: Committed.');
      return at(h, fixed, 'F3')(prompt);
    }, 'hasFindings');
    ended(h, await h.act('retry'), 'blocked', fixed, 'F3');
  });

  it('takes up each Reviewer round whose player is lost', async () => {
    const h = await open();
    const base = h.head();
    const lost: Player = { status: 'error', error: 'lost' };
    h.step('reviewer', lost);
    await h.say(REQUEST);
    expect(h.actions()).toEqual([`jump:${FIRST}`, 'retry'].sort());
    h.step('reviewer', at(h, base, 'F1'), 'hasFindings'); h.step('coder', 'no', 'rejectedAll'); h.step('reviewer', lost);
    await h.act('retry');
    await h.reload();
    expect(h.actions()).toEqual([`jump:${FIRST}`, `jump:${AFTER_REBUTTAL}`, 'retry'].sort());
    h.step('reviewer', at(h, base, 'F2'), 'hasFindings'); h.step('coder', fix(h, 'c.txt'), 'committed'); h.step('reviewer', lost);
    await h.act('retry');
    expect(h.actions()).toEqual([`jump:${FIRST}`, `jump:${AFTER_FIX}`, 'retry'].sort());
    h.step('reviewer', (prompt) => at(h, h.head(), 'none')(prompt), 'noFindings');
    ended(h, await h.act(`jump:${AFTER_FIX}`), 'clean', h.head(), 'none');
  });
});

describe('REVIEW and the state of the folder', () => {
  it.each(['plain', 'unborn'] as const)('parks before any player on a %s folder and goes on once it has a commit', async (repo) => {
    const h = await open(repo);
    await h.say(REQUEST);
    parked(h, NO_COMMIT);
    expect(h.calls).toEqual([]);
    expect(h.ran(READ)[0]).toMatchObject({ exitStatus: 1, output: expect.stringContaining('Git can read no commit at HEAD') });
    expect(h.actions()).toEqual(['retry']);
    initWorktree(h.folder);
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.act('retry'), 'clean', h.head(), 'none');
  });

  it.runIf(process.getuid?.() !== 0)('parks before Coder works where the folder cannot be observed, and goes on after a restart', async () => {
    const h = await open();
    h.write('secret'); chmodSync(h.path('secret'), 0);
    h.step('reviewer', 'F1', 'hasFindings');
    await h.say(REQUEST);
    parked(h, OBSERVATION_REFUSED);
    expect(h.calls).toHaveLength(1);
    expect(h.ran(OBSERVE)[0]!.output).toContain('secret');
    await h.reload();
    expect(h.actions()).toEqual([`jump:${FIRST}`, 'retry'].sort());
    chmodSync(h.path('secret'), 0o644);
    h.step('coder', 'no', 'rejectedAll'); h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.act('retry'), 'clean', h.head(), 'none');
  });

  it.each([
    ['no new commit', () => {}, 'There is no new commit.', (h: Host) => { fix(h, 'c.txt')(); }],
    ['work left uncommitted', (h: Host) => { fix(h, 'c.txt')(); h.write('d e.txt'); }, 'Left uncommitted: d e.txt', (h: Host) => rmSync(h.path('d e.txt'))],
    ['a rewritten commit', (h: Host) => { h.write('c.txt'); h.git('add', 'c.txt'); h.git('commit', '--quiet', '--amend', '-m', 'amended'); },
      'HEAD does not descend from', (h: Host, base: string) => { h.git('reset', '--quiet', '--soft', base); h.commit('fix', 'c.txt'); }],
  ] as const)('sends Coder back once with the reason for %s and goes on', async (_name, work, reason, repair) => {
    const h = await open();
    const base = h.head();
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { work(h); return 'Done and committed.'; }, 'committed');
    h.step('coder', (prompt) => {
      expect(prompt).toContain('The check of this work refused it.');
      expect(prompt).toContain('> Reason: ');
      expect(prompt).toContain(reason);
      expect(prompt).toContain(`Commit the work on top of ${base} and leave nothing of it uncommitted.`);
      for (const line of prompt.slice(prompt.indexOf('> Reason: ')).trim().split('\n')) expect(line).toMatch(/^>( |$)/);
      // The step's record holds the same reason.
      expect(h.ran(CHECK)[0]).toMatchObject({ exitStatus: 1, output: expect.stringContaining(reason) });
      repair(h, base);
      return 'I put it right.';
    }, 'replied');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say(REQUEST), 'clean', h.head(), 'none');
    const { prompt } = h.calls.at(-1)!;
    expect(prompt).toContain('> Previous findings: F1\n> Coder output: Done and committed.');
    expect(prompt).toContain(under(h.head()));
    expect(prompt).not.toContain('I put it right');
    expect(h.accepted()).toContainEqual([CORRECTION, CHECK, 'replied']);
  });

  it('parks at every later refusal with its own reason; a retry looks at the folder again and calls no player', async () => {
    const h = await open();
    const wanted = `Commit the work on top of ${h.head()} and leave nothing of it uncommitted.`;
    leaveUncommitted(h, undefined, '设计.md');
    h.step('coder', (prompt) => {
      expect(prompt).toContain(`> Reason: ${quoted(leftAlone(h, '设计.md'))}`);
      h.commit('fix', '设计.md'); h.write('文档.md');
      return 'I put it right.';
    }, 'replied');
    await h.say(REQUEST);
    parked(h, checkRefused(`Left uncommitted: 文档.md\n${wanted}`));
    expect(h.actions()).toEqual(['retry']);
    await h.reload();
    parked(h, checkRefused(`Left uncommitted: 文档.md\n${wanted}`));
    rmSync(h.path('文档.md')); h.write('e.txt'); h.write('f g.txt');
    await h.act('retry');
    parked(h, checkRefused(`Left uncommitted: e.txt\nLeft uncommitted: f g.txt\n${wanted}`));
    expect(h.calls).toHaveLength(3);

    h.commit('by Boss', 'e.txt', 'f g.txt');
    h.step('reviewer', 'F2', 'hasFindings');
    h.step('coder', 'no', 'rejectedAll'); h.step('reviewer', 'F2', 'hasFindings');
    ended(h, await h.act('retry'), 'blocked', h.head(), 'F2');
  });

  it('gives each disposition a correction of its own', async () => {
    const h = await open();
    for (const name of ['c.txt', 'd.txt']) {
      h.step('reviewer', `F ${name}`, 'hasFindings');
      h.step('coder', () => { h.write(name); return `did ${name}`; }, 'committed');
      h.step('coder', () => { h.commit(name, name); return 'ok'; }, 'replied');
    }
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say(REQUEST), 'clean', h.head(), 'none');
    expect(h.scripts.map(({ stateId, exitStatus }) => `${stateId} ${exitStatus}`)).toEqual([
      `${READ} 0`, `${OBSERVE} 0`, `${CHECK} 1`, `${CHECK} 0`, `${OBSERVE} 0`, `${CHECK} 1`, `${CHECK} 0`,
    ]);
  });

  it('judges only what the run left, whatever became of the changes of Boss', async () => {
    const h = await open();
    h.write('taken.txt', 'boss\n'); h.write('kept.txt', 'boss\n');
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => {
      h.write('taken.txt', 'boss and coder\n'); h.commit('fix', 'taken.txt'); h.write('stray.txt');
      return 'Fixed.';
    }, 'committed');
    h.step('coder', (prompt) => {
      expect(prompt).toContain('Left uncommitted: stray.txt');
      expect(prompt).not.toMatch(/(?:taken|kept)\.txt/);
      rmSync(h.path('stray.txt'));
      return 'Removed.';
    }, 'replied');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say(REQUEST), 'clean', h.head(), 'none');
    expect(h.git('status', '--porcelain')).toBe('?? kept.txt');
  });

  it.each([true, false])('has Coder bring back a change of Boss that a fix lost (brought back = %s)', async (back) => {
    const h = await open();
    h.write('base.txt', 'boss\n'); h.write('new.txt', 'boss\n');
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { h.git('checkout', '--quiet', 'base.txt'); rmSync(h.path('new.txt')); return fix(h, 'c.txt')(); }, 'committed');
    h.step('coder', (prompt) => {
      expect(prompt).toContain('bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held');
      expect(prompt).toContain('> Reason: Lost: base.txt\n> Lost: new.txt\n');
      if (back) bringBack(h.folder, prompt, 'base.txt', 'new.txt');
      return 'I looked at it.';
    }, 'replied');
    if (back) h.step('reviewer', 'none', 'noFindings');
    let run = await h.say(REQUEST);
    if (!back) {
      parked(h, expect.stringContaining(`${checkRefused('Lost: base.txt\nLost: new.txt')}A lost file was`));
      bringBack(h.folder, h.runtime.describe!().lastError!.message, 'base.txt', 'new.txt');
      h.step('reviewer', 'none', 'noFindings');
      run = await h.act('retry');
    }
    ended(h, run, 'clean', h.head(), 'none');
    expect(h.git('status', '--porcelain')).toBe('M base.txt\n?? new.txt');
  });

  it('has Coder bring back an untracked file of Boss that a fix built again and hid by an ignore rule', async () => {
    const h = await open();
    h.write('out.bin', 'boss\n');
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => {
      h.write('out.bin', 'built\n'); h.write('.gitignore', 'out.bin\n'); h.commit('fix', '.gitignore');
      expect(h.git('status', '--porcelain')).toBe('');
      return 'Fixed.';
    }, 'committed');
    h.step('coder', (prompt) => {
      expect(prompt).toContain('> Reason: Lost: out.bin\n> A lost file was');
      bringBack(h.folder, prompt, 'out.bin');
      return 'Brought back.';
    }, 'replied');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say(REQUEST), 'clean', h.head(), 'none');
    expect(readFileSync(h.path('out.bin'), 'utf8')).toBe('boss\n');
  });

  it('checks the whole repository from a subfolder of it', async () => {
    const h = await open('committed', { subfolder: 'sub' });
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { h.write('top.txt'); return 'x'; }, 'committed');
    h.step('coder', (prompt) => { expect(prompt).toContain('Left uncommitted: top.txt'); h.commit('top', 'top.txt'); return 'y'; }, 'replied');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say(REQUEST), 'clean', h.head(), 'none');
  });

  it('reports a very long last refusal as far as the step keeps it, after a restart too', async () => {
    const h = await open();
    h.step('reviewer', 'F1', 'hasFindings'); h.step('coder', 'Done.', 'committed');
    h.step('coder', () => { for (let i = 0; i < 400; i++) h.write('long-name-of-a-file-left-behind-'.repeat(3) + i); return 'did'; }, 'replied');
    await h.say(REQUEST);
    const { message } = h.runtime.describe!().lastError!;
    expect(message.startsWith(checkRefused('(and more)').concat('Left uncommitted: long-name'))).toBe(true);
    expect(message.endsWith('leave nothing of it uncommitted.\n')).toBe(true);
    expect(message.length).toBeGreaterThan(7_000);
    await h.reload();
    parked(h, message);
  });

  it('relays a very long refusal within the bound of a step', async () => {
    const h = await open();
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { for (let i = 0; i < 400; i++) h.write('long-name-of-a-file-left-behind-'.repeat(3) + i); return 'x'; }, 'committed');
    h.step('coder', (prompt) => {
      expect(prompt).toContain('(and more)');
      expect(prompt).toContain('leave nothing of it uncommitted.');
      expect(prompt.length).toBeLessThan(10_000);
      h.git('add', '--all'); h.git('commit', '--quiet', '-m', 'all');
      return 'did';
    }, 'replied');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say(REQUEST), 'clean', h.head(), 'none');
  });

  it('accepts any reply to a correction and lets the folder decide', async () => {
    const h = await open();
    leaveUncommitted(h);
    h.step('coder', () => { h.commit('c', 'c.txt'); return 'I will not do this.'; }, 'replied');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.say(REQUEST), 'clean', h.head(), 'none');
    expect(h.judges[2]).toContain('whatever the reply says');
  });

  it('parks again and again on an observation that Git no longer holds', async () => {
    const h = await open();
    h.write('base.txt', 'boss\n');
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { fix(h, 'c.txt')(); h.git('prune', '--expire=now'); return 'x'; }, 'committed');
    h.step('coder', (prompt) => { expect(prompt).toContain('start the work anew'); return 'cannot'; }, 'replied');
    await h.say(REQUEST);
    // Git's own words come first, as on the step's record.
    const { output } = h.ran(CHECK).at(-1)!;
    expect(output).toMatch(/^fatal: [^]*\nThe observation from before the work cannot be read: start the work anew\.\n$/);
    parked(h, checkRefused(output.trimEnd()));
    expect(h.actions()).toEqual(['retry']);
  });

  const nothing = '\nNothing was to change: put the folder back as it was.';
  it.each([
    ['a changed file', (h: Host) => h.write('base.txt', 'boss\n'), (h: Host) => h.write('base.txt', 'coder\n'),
      () => 'Changed: base.txt', (h: Host) => bringBack(h.folder, h.runtime.describe!().lastError!.message, 'base.txt')],
    ['a new file', (h: Host) => h.write('mine.txt'), (h: Host) => h.write('文档.md'),
      () => 'Changed: 文档.md', (h: Host) => rmSync(h.path('文档.md'))],
    ['an empty commit', () => {}, (h: Host) => { h.git('commit', '--quiet', '--allow-empty', '-m', 'empty'); },
      (h: Host, base: string) => `HEAD is at ${h.head()} and was at ${base}.${nothing}`, (h: Host, base: string) => { h.git('reset', '--quiet', '--soft', base); }],
    ['a deleted HEAD', () => {}, (h: Host) => { h.git('update-ref', '-d', 'HEAD'); },
      () => 'Git can read no commit at HEAD.', (h: Host, base: string) => { h.git('update-ref', 'HEAD', base); }],
    ['a restored file that is tracked, ignored and was deleted', (h: Host) => {
      h.write('.gitignore', 'out.bin\n'); h.write('out.bin'); h.git('add', '--force', '.gitignore', 'out.bin');
      h.git('commit', '--quiet', '-m', 'track an ignored file'); rmSync(h.path('out.bin'));
    }, (h: Host) => { h.git('restore', 'out.bin'); }, () => 'Changed: out.bin', (h: Host) => rmSync(h.path('out.bin'))],
  ] as const)('parks after a rebuttal with %s, and goes on with no player once it is put back', async (_name, before, work, reason, repair) => {
    const h = await open();
    before(h);
    const base = h.head();
    const status = h.git('status', '--porcelain');
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { work(h); return 'no'; }, 'rejectedAll');
    await h.say(REQUEST);
    const said = reason(h, base);
    const { message } = h.runtime.describe!().lastError!;
    if (said.startsWith('Changed: ')) {
      expect(message.startsWith(`${rebuttalRefused(said)}A changed file that was there before comes back as it was`)).toBe(true);
      expect(message.endsWith(`${nothing}\n`)).toBe(true);
    } else expect(message).toBe(rebuttalRefused(said));
    expect(h.scripts.at(-1)).toMatchObject({ stateId: REBUTTAL_CHECK, exitStatus: 1 });
    await h.reload();
    expect(h.actions()).toEqual(['retry']);
    await h.act('retry');
    parked(h, message);
    expect(h.calls.map(({ role }) => role)).toEqual(['reviewer', 'coder']);

    repair(h, base);
    expect(h.git('status', '--porcelain')).toBe(status);
    h.step('reviewer', (prompt) => {
      expect(prompt).toContain(`${under(base)}\n\n> Previous findings: F1\n> Coder output: no`);
      return 'none';
    }, 'noFindings');
    ended(h, await h.act('retry'), 'clean', base, 'none');
    expect(h.calls).toHaveLength(3);
    expect(h.ran(OBSERVE)).toHaveLength(1);
  });
});

describe('REVIEW across failures and restarts', () => {
  it.each(['retry', `jump:${DISPOSITION}`])('keeps the observation when a disposition is lost and taken up by %s', async (way) => {
    const h = await open();
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', () => { fix(h, 'c.txt')(); return { status: 'error', error: 'lost' }; });
    await h.say(REQUEST);
    expect(h.actions()).toEqual([`jump:${DISPOSITION}`, 'retry'].sort());
    await h.reload();
    h.step('coder', 'The fix is committed.', 'committed'); h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.act(way), 'clean', h.head(), 'none');
    expect(h.ran(OBSERVE)).toHaveLength(1);
  });

  it('offers a lost correction its retry alone, with the same reason', async () => {
    const h = await open();
    leaveUncommitted(h);
    h.step('coder', { status: 'error', error: 'lost' });
    await h.say(REQUEST);
    await h.reload();
    expect(h.actions()).toEqual(['retry']);
    h.step('coder', (prompt) => { expect(prompt).toContain('Left uncommitted: c.txt'); h.commit('c', 'c.txt'); return 'ok'; }, 'replied');
    h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.act('retry'), 'clean', h.head(), 'none');
  });

  it('parks a disposition that no outcome fits, with the observation kept', async () => {
    const h = await open();
    h.step('reviewer', 'F1', 'hasFindings');
    h.step('coder', 'I cannot.', { reading: 'none-can-fit', account: 'Coder cannot.' });
    await h.say(REQUEST);
    expect(h.runtime.describe!().lastError).toMatchObject({ cause: { code: 'no-outcome' } });
    await h.reload();
    h.step('coder', 'no', 'rejectedAll'); h.step('reviewer', 'none', 'noFindings');
    ended(h, await h.act(`jump:${DISPOSITION}`), 'clean', h.head(), 'none');
    expect(h.ran(OBSERVE)).toHaveLength(1);
  });

  // Every kind of step once: a refusal and its correction, a fix, a rebuttal.
  const long = (h: Host) => {
    h.write('base.txt', 'boss\n');
    leaveUncommitted(h, 'did it');
    h.step('coder', () => { if (existsSync(h.path('c.txt')) && h.git('status', '--porcelain', 'c.txt') !== '') h.commit('c', 'c.txt'); return 'put right'; }, 'replied');
    h.step('reviewer', 'F2', 'readyWithFindings'); h.step('coder', 'no', 'rejectedAll');
    h.step('reviewer', 'F2 stays', 'readyWithFindings');
  };

  it('goes on by a retry from every boundary at which the process may end', async () => {
    const counted = await open();
    long(counted);
    let boundaries = 0;
    counted.onStep = () => { boundaries++; };
    ended(counted, await counted.say(REQUEST), 'ready-with-findings', counted.head(), 'F2 stays');
    expect(boundaries).toBeGreaterThan(12);

    for (let last = 0; last < boundaries; last++) {
      const h = await open();
      long(h);
      const stop = new AbortController();
      let seen = -1;
      let saved: any;
      h.onStep = (step, position) => {
        seen++;
        if (seen <= last) {
          // What a host keeps: the position at a start, then the result or reply beside it.
          if (position) saved = structuredClone(position);
          else if (step.result !== undefined && !step.result?.exchange) {
            const { reply: _reply, ...checkpoint } = saved.recoveryCheckpoint;
            saved.recoveryCheckpoint = { ...checkpoint, result: step.result };
          } else if (step.reply !== undefined) saved.recoveryCheckpoint = { ...saved.recoveryCheckpoint, reply: step.reply };
        }
        if (seen >= last) { stop.abort(); stop.signal.throwIfAborted(); }
      };
      await h.say(REQUEST, stop.signal).catch(() => {});
      h.onStep = undefined;
      await h.reload(saved);
      ended(h, await h.act('retry'), 'ready-with-findings', h.head(), 'F2 stays');
      expect(h.calls, `boundary ${last}`).toHaveLength(6);
      expect(h.git('status', '--porcelain')).toBe('M base.txt');
      expect(h.git('rev-list', '--count', 'HEAD')).toBe('2');
    }
  }, 240_000);

  it.each([READ, FIRST, OBSERVE, DISPOSITION, CHECK, CORRECTION, REBUTTAL_CHECK, AFTER_REBUTTAL])('settles an abort during %s and takes it up by a retry', async (stateId) => {
    const h = await open();
    long(h);
    const stop = new AbortController();
    const isScript = [READ, OBSERVE, CHECK, REBUTTAL_CHECK].includes(stateId);
    let hit = false;
    h.onStep = (step, position) => {
      if (hit || step.stateId !== stateId || !position) return;
      hit = true;
      if (isScript) stop.abort();
      else h.players.unshift([h.players[0]![0], () => { stop.abort(); return { status: 'aborted', error: 'stopped' }; }]);
    };
    expect(await h.say(REQUEST, stop.signal)).toMatchObject({ outcome: 'aborted' });
    expect(hit).toBe(true);
    h.onStep = undefined;
    expect(h.runtime.describe!().lastError).toMatchObject({ cause: { code: 'aborted' } });
    await h.reload();
    ended(h, await h.act('retry'), 'ready-with-findings', h.head(), 'F2 stays');
  });
});

describe('REVIEW linked artifact', () => {
  it('counts only the Reviewer rounds', () => {
    expect(reviewStateCountLabels).toEqual({
      [FIRST]: 'review round', [AFTER_FIX]: 'review round', [AFTER_REBUTTAL]: 'rebuttal',
    });
  });

  it('advertises the local-role manifest on the schema of its engine and takes no option', () => {
    expect(reviewEntry).toMatchObject({
      id: 'review', artifactSchema: 4,
      runtimeProfile: { kind: 'shared-factory', compat: { artifactSchema: 4, runtimeAbi: 1 } },
      requiredRoleIds: ['coder', 'reviewer'], concurrentRoleSets: [],
    });
    expect(reviewEntry.runtimeProfile.compat).toBe(createPlaybookRuntime.compat);
    expect(validateReviewOptions(undefined)).toEqual({});
    for (const option of ['extra', 'cwd', 'callerInput', 'evaluatedRevision', 'coderLlm']) {
      expect(() => validateReviewOptions({ [option]: 'x' })).toThrow(new RegExp(option));
    }
  });

  it('quotes every line of relayed text without recursive substitution', () => {
    const prompt = _internal.composePlayerPrompt({
      stateId: 'fixReview', sourceItem: 'review-3', role: 'reviewer',
      prompt: '> <coder-output>\nUse <coder-llm>.', result: { noFindings: 'No findings.' },
      coderOutput: 'Line one\nLine two with <coder-llm> and $&.',
    }, (roleId) => roleId === 'coder' ? 'GPT-5.6 Sol' : roleId);
    expect(prompt).toBe('> Line one\n> Line two with <coder-llm> and $&.\nUse GPT-5.6 Sol.');
  });
});
