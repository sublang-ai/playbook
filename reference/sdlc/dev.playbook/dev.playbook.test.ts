// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, onTestFinished } from 'vitest';

import type {
  JsonValue,
  PlaybookCallRequest,
  PlaybookCallResult,
  PlaybookPorts,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookSession,
  PlayerCallOptions,
  PlayerResult,
} from '../../../src/runtime.js';
import { PLAYER_FINISH_INSTRUCTION } from '../../../src/xstate-runtime.js';
import { gearsActionItems, gearsItemFor } from '../../../scripts/check-slc-source-gears.mjs';
import { devMachine } from '../../dev/playbooks/dev/dev.playbook/dev.fsm.js';
import createPlaybookRuntime, { validateOptions } from '../../dev/playbooks/dev/dev.playbook/dev.playbook.js';
import devRegistry from '../../dev/playbooks/dev/dev.playbook/dev.registry.js';
import { stateOf } from '../code.playbook/test-support/machine-items.js';

type Path = 'code' | 'decideThenCode' | 'codeViaPullRequest' | 'decideThenCodeViaPullRequest';
type ChildId = 'branch' | 'decide' | 'code' | 'pr';
type Analyst = string | PlayerResult | ((signal: AbortSignal) => Promise<never>);
type Milestones = Array<{ key: string; meaning: string; complete: boolean; identifiers: Array<{ name: string; value: string }> }>;

const PLANNING = stateOf(devMachine, 'dev-1');
const CHECK = stateOf(devMachine, 'dev-53');
const TEMPLATE = gearsItemFor(gearsActionItems(readFileSync(
  new URL('../../dev/playbooks/dev/dev.playbook/dev.gears.md', import.meta.url), 'utf8',
)), 'dev-1')!.prompt;

const REQUEST = 'Add retries\n\n- three times\n> with backoff, $HOME <planning-result>';
const NOTE = 'Path: chosen. é中\nScope: retries\n\nDestination: example/repo, main';
const OTHER_REQUEST = 'Rename the flag\n\nto --retry';
const OTHER_NOTE = 'Path: another\nScope: the flag';
const QUESTION = 'Local or PR?\n\nTwo options.';
const ANSWER = 'Local\n\nonly';
const [ENTRY, DECISION, DESIGN, WORK] = ['a', 'b', 'c', 'd'].map((digit) => digit.repeat(40)) as [string, string, string, string];

/** DEV compares the commit at HEAD with the reviewed one before it calls PR. */
const folders = mkdtempSync(join(tmpdir(), 'dev-runtime-'));
afterAll(() => rmSync(folders, { recursive: true, force: true }));
const git = (cwd: string, ...args: string[]) => execFileSync('git', [
  '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgSign=false', ...args,
], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const commit = (cwd: string, message: string) => git(cwd, 'commit', '--quiet', '--allow-empty', '--message', message);
const REPOSITORY = join(folders, 'reviewed');
git(folders, 'init', '--quiet', REPOSITORY);
commit(REPOSITORY, 'entry');
commit(REPOSITORY, 'reviewed');
const REVIEWED = git(REPOSITORY, 'rev-parse', 'HEAD');

const BRANCH = { status: 'branched', branch: 'retry/7', issueSummary: 'Issue 7: retries', baseRevision: ENTRY };
const FINDINGS = { status: 'ready-with-findings', decideCommit: DECISION, evaluatedRevision: DESIGN, reviewerOutput: 'F1: 修正 it.\n\n> Then check.' };
const CODE = { status: 'complete', lastCodeCommit: WORK, finalEvaluatedRevision: REVIEWED, allReviewsPassed: true };
const PR = { status: 'merged', pullRequest: '34', pullRequestUrl: 'https://github.com/example/repo/pull/34', localDefaultUpdated: true };
const RESULT: Record<ChildId, JsonValue> = { branch: BRANCH, decide: FINDINGS, code: CODE, pr: PR };
const PATHS: Record<Path, ChildId[]> = {
  code: ['code'],
  decideThenCode: ['decide', 'code'],
  codeViaPullRequest: ['branch', 'code', 'pr'],
  decideThenCodeViaPullRequest: ['branch', 'decide', 'code', 'pr'],
};
const paths = Object.keys(PATHS) as Path[];
const viaPullRequest = (path: Path) => path.endsWith('PullRequest');

/** The milestones DEV itself proves on `path`, up to the call of `before`. */
const proved = (path: Path, before?: ChildId) => {
  const reached = before === undefined ? PATHS[path] : PATHS[path].slice(0, PATHS[path].indexOf(before));
  return [
    ...(reached.includes('branch') ? [['dev/branch', false, 'Local branch prepared', { branch: 'retry/7', baseRevision: ENTRY }]] : []),
    ...(reached.includes('code') ? [['dev/code', !viaPullRequest(path), 'Reviewed local work', { finalEvaluatedRevision: REVIEWED }]] : []),
  ];
};

const quote = (label: string, text: string, blank: string) => `> ${label}: ${text}`.split('\n')
  .map((line, index) => index === 0 ? line : line === '' ? blank : `> ${line}`).join('\n');
const exchange = (question: string, answer: string) => `Analyst question: ${question}\nBoss reply: ${answer}`;

/** The whole planning prompt: the frame, the authored text, and what is known. */
const planning = ({ request = REQUEST, talk = '' } = {}) => [
  `Role: analyst · Model: AnalystModel\n${PLAYER_FINISH_INSTRUCTION}\n`,
  ...TEMPLATE.slice(0, -3),
  quote('Original request', request, '> '),
  ...(talk === '' ? [] : [quote('Prior discussion', talk, '> ')]),
  '',
].join('\n');

/** What every child is told first. */
const relayed = ({ request = REQUEST, note = NOTE, talk = '' } = {}) => [
  quote('Original request', request, '>'),
  ...(talk === '' ? [] : [quote('Prior discussion', talk, '>')]),
  quote('Planning result', note, '>'),
].join('\n');

const signal = () => new AbortController().signal;

/** The compiled DEV with its Analyst, judge and children scripted. */
async function openDev(cwd = REPOSITORY) {
  const calls: Array<{ role: string; prompt: string; options: PlayerCallOptions }> = [];
  const requests: PlaybookCallRequest[] = [];
  const analyst: Analyst[] = [];
  const judges: JsonValue[] = [];
  const children: Array<(request: PlaybookCallRequest, signal: AbortSignal) => unknown> = [];
  const outcomes: unknown[] = [];
  const scripts: string[] = [];
  let open: { callId: string; playbookId: string; childSessionId: string; milestones?: Milestones } | undefined;

  const delivery = (callId: string) => open?.callId === callId && open.milestones !== undefined
    ? {
        callId, playbookId: open.playbookId, childSessionId: open.childSessionId,
        delivery: { ...h.runtime.describeDelivery!()!.record, milestones: open.milestones },
      }
    : undefined;
  const ports = {
    callCaptain: async () => { throw new Error('unexpected Captain call'); },
    callPlayer: async (role: string, prompt: string, turn: AbortSignal, options: PlayerCallOptions) => {
      calls.push({ role, prompt, options: { ...options } });
      const next = analyst.shift();
      if (next === undefined) throw new Error(`unexpected Analyst call: ${prompt}`);
      if (typeof next === 'function') return next(turn);
      return typeof next === 'string' ? { status: 'ok', finalText: next, resumeToken: `turn-${calls.length}` } : next;
    },
    callJudge: async (prompt: string) => {
      const next = judges.shift();
      if (next === undefined) throw new Error(`unexpected judge call: ${prompt}`);
      return JSON.stringify(next);
    },
    callPlaybook: async (request: PlaybookCallRequest, turn: AbortSignal) => {
      requests.push(request);
      const next = children.shift();
      if (next === undefined) throw new Error(`unexpected call of ${request.playbookId}`);
      return next(request, turn);
    },
    readChildDelivery: delivery,
    emitStatus: async () => {},
    emitTelemetry: async ({ topic, payload }: { topic: string; payload: any }) => {
      if (topic === 'playbook.trace' && payload.type === 'outcome.accepted') outcomes.push(payload.payload.acceptedOutcome);
      if (topic === 'playbook.script') scripts.push(payload.stateId);
    },
  } as unknown as PlaybookPorts;
  const sessionId = randomUUID();
  const session: PlaybookSession = {
    playbookId: 'dev', sessionId, rootSessionId: sessionId, depth: 0, cwd, ports,
    roleBindings: { analyst: { playerId: 'dev.analyst', promptIdentity: 'AnalystModel' } },
  };
  const settled = (playbookId: string, childSessionId: string, output: unknown, kind = 'success') => ({
    status: 'ok', playbookId, childSessionId, ...(output === undefined ? {} : { output }),
    terminal: { stateId: kind === 'success' ? 'done' : 'refused', kind, description: 'The child ended.' },
  }) as unknown as PlaybookCallResult;

  const h = {
    calls, requests, analyst, judges, outcomes, scripts,
    runtime: devRegistry.createRuntime({}) as PlaybookRuntime,
    /** Analyst's next reply, and what the judge reads in it. */
    plan(guard: string, reply = NOTE): void {
      analyst.push(reply);
      judges.push({ guard });
    },
    ask(question = QUESTION): void { h.plan('needsBossReply', question); },
    /** Each child succeeds with its ordinary result. */
    succeed(...ids: ChildId[]): void {
      for (const id of ids) {
        children.push((request) => {
          expect(request.playbookId).toBe(id);
          return { state: 'settled', result: settled(id, randomUUID(), RESULT[id]) };
        });
      }
    },
    childBy: (child: (typeof children)[number]) => { children.push(child); },
    /** The child stays open, with the milestones it has proved so far. */
    suspend(milestones?: Milestones): void {
      children.push(({ callId, playbookId }) => {
        open = { callId, playbookId, childSessionId: randomUUID(), ...(milestones === undefined ? {} : { milestones }) };
        return { state: 'suspended', childSessionId: open.childSessionId };
      });
    },
    async finish(output: unknown, kind?: 'success' | 'failure'): Promise<PlaybookRunResult> {
      const { callId, playbookId, childSessionId } = open!;
      const handoff = delivery(callId);
      if (handoff !== undefined) h.runtime.acceptChildDelivery!(handoff as never);
      open = undefined;
      return h.runtime.resumePlaybookCall({ callId, result: settled(playbookId, childSessionId, output, kind), signal: signal() });
    },
    say: (text: string, turn = signal()) => h.runtime.handleBossInput({ text, signal: turn }),
    answer(text: string): Promise<PlaybookRunResult> {
      judges.unshift({ type: 'BOSS_REPLY' });
      return h.say(text);
    },
    /** The classifier reads Boss's words at a waiting question as a request. */
    renew(text: string): Promise<PlaybookRunResult> {
      judges.unshift({ type: 'BOSS_INTENT' });
      return h.say(text);
    },
    actions: () => h.runtime.describe!().actions.map(({ id }) => id),
    state: () => h.runtime.describe!().state.stateId,
    async act(actionId: string): Promise<PlaybookRunResult> {
      const receipt = await h.runtime.apply!({ actionId, key: randomUUID(), signal: signal() });
      expect(receipt.disposition).toBe('executed');
      return (receipt as { run: PlaybookRunResult }).run;
    },
    questions: () => h.runtime.describe!().pendingQuestions.map(({ question }) => question),
    scopeId: () => h.runtime.describeDelivery!()!.record.scopeId,
    milestones: () => h.runtime.describeDelivery!()!.record.milestones
      .map(({ key, complete, meaning, identifiers }) => [key, complete, meaning, Object.fromEntries(identifiers.map(({ name, value }) => [name, value]))]),
    called: () => requests.map(({ playbookId }) => playbookId),
    /** Goes on in another process, from what this one saved. */
    async reopen(): Promise<void> {
      const save = () => JSON.parse(JSON.stringify(h.runtime.exportSnapshot!(open === undefined ? undefined
        : { child: { callId: open.callId, playbookId: open.playbookId, childSessionId: open.childSessionId } } as never)));
      const saved = save();
      await h.runtime.dispose();
      h.runtime = devRegistry.createRuntime({});
      await h.runtime.restore!(session, saved);
      expect(save()).toEqual(saved);
    },
    completed(run: PlaybookRunResult, childPlaybookId: ChildId): void {
      expect(run).toMatchObject({ outcome: 'terminal', terminal: { kind: 'success' } });
      expect((run as { output?: unknown }).output).toEqual({ status: 'complete', childPlaybookId, childOutput: RESULT[childPlaybookId] });
      h.spent();
    },
    stopped(run: PlaybookRunResult, childResult: object): void {
      expect(run).toMatchObject({ outcome: 'terminal', terminal: { kind: 'failure' } });
      expect((run as { output?: unknown }).output).toEqual({ status: 'child-failed', childResult });
      h.spent();
    },
    spent: () => {
      expect([analyst.length, judges.length, children.length]).toEqual([0, 0, 0]);
      expect(h.actions()).toEqual([]);
    },
  };
  onTestFinished(async () => { await h.runtime.dispose().catch(() => {}); });
  await h.runtime.init(session);
  return h;
}

describe('linked DEV runtime', () => {
  it('takes its run results from the caller and refuses anything it does not know', () => {
    expect(validateOptions({ runResults: 'Tests: 3 failed' })).toEqual({ runResults: 'Tests: 3 failed' });
    expect(() => validateOptions({ runResults: 1 })).toThrow('runResults');
    expect(() => validateOptions({ other: 'x' })).toThrow('other');
    expect(createPlaybookRuntime.compat).toEqual({ artifactSchema: 4, runtimeAbi: 1 });
  });

  it.each(paths)('carries a request along %s to its last child', async (path) => {
    const h = await openDev();
    h.plan(path);
    h.succeed(...PATHS[path]);
    h.completed(await h.say(REQUEST), PATHS[path].at(-1)!);
    expect(h.calls.map(({ role, prompt, options }) => [role, prompt, options.resume])).toEqual([['analyst', planning(), false]]);
    expect(h.outcomes).toEqual([path]);
    expect(h.called()).toEqual(PATHS[path]);
    expect(h.scripts).toEqual(viaPullRequest(path) ? [CHECK] : []);
    for (const { text, playbookId } of h.requests) expect(text.startsWith(relayed()), playbookId).toBe(true);
    expect(h.milestones()).toEqual(proved(path));

    const scopes = h.requests.map(({ text }) => /^> Delivery scope: (.+)$/m.exec(text)?.[1]).filter((scope) => scope !== undefined);
    expect(scopes).toHaveLength(viaPullRequest(path) ? 2 : 1);
    expect(new Set(scopes).size).toBe(1);
    const code = h.requests.find(({ playbookId }) => playbookId === 'code')!.text;
    expect(code.includes('> Design corrections: ')).toBe(PATHS[path].includes('decide'));
    if (PATHS[path].includes('decide')) {
      expect(code).toContain(`> DECIDE commit: ${DECISION}\n> Evaluated revision: ${DESIGN}\n`);
      expect(code).toContain(': F1: 修正 it.\n>\n> > Then check.\n');
    }
    if (viaPullRequest(path)) {
      expect(h.requests.at(-1)!.text).toBe([
        relayed(),
        [
          '> Issue summary: Issue 7: retries', '> Branch: retry/7', `> Base revision: ${ENTRY}`, `> Delivery scope: ${scopes[0]}`,
          `> CODE commit: ${WORK}`, '> CODE review: passed', `> Evaluated revision: ${REVIEWED}`,
        ].join('\n'),
      ].join('\n\n'));
    }
  });

  it.each(paths)('asks Boss first, then goes on along %s in the same conversation', async (path) => {
    const h = await openDev();
    h.ask();
    expect(await h.say(REQUEST)).toMatchObject({ outcome: 'quiescent' });
    expect(h.questions()).toEqual([QUESTION]);
    await h.reopen();
    expect([h.state(), h.actions(), h.questions(), h.called()]).toEqual(['awaitBossReply', [], [QUESTION], []]);
    h.plan(path);
    h.succeed(...PATHS[path]);
    h.completed(await h.answer(ANSWER), PATHS[path].at(-1)!);
    expect(h.calls[1]!.options.resume).toBe('turn-1');
    expect(h.calls[1]!.prompt).toContain(`Boss ⟶\n${ANSWER}`);
    expect(h.calls[1]!.prompt).not.toContain('? ⟶');
    for (const { text } of h.requests) expect(text.startsWith(relayed({ talk: exchange(QUESTION, ANSWER) }))).toBe(true);
  });

  it('gives a fresh Analyst conversation its earlier question', async () => {
    const h = await openDev();
    h.analyst.push({ status: 'ok', finalText: QUESTION });
    h.judges.push({ guard: 'needsBossReply' });
    await h.say(REQUEST);
    h.plan('code');
    h.succeed('code');
    h.completed(await h.answer(ANSWER), 'code');
    expect(h.calls[1]!.options.resume).toBe(false);
    expect(h.calls[1]!.prompt).toContain(`? ⟶\n${QUESTION}\n\nBoss ⟶\n${ANSWER}`);
    expect(h.calls[1]!.prompt).toContain(TEMPLATE[0]);
  });

  it('ends without a call once Boss settles that no work follows', async () => {
    const h = await openDev();
    h.ask();
    await h.say(REQUEST);
    h.ask('Really none?');
    await h.answer('nothing');
    expect(h.questions()).toEqual(['Really none?']);
    h.plan('discussionComplete', 'Nothing follows.');
    const run = await h.answer('yes, none');
    expect(run).toMatchObject({ outcome: 'terminal', terminal: { stateId: 'discussionComplete', kind: 'success' } });
    expect((run as { output?: unknown }).output).toEqual({ status: 'discussion-complete' });
    expect(h.calls[2]!.prompt).toContain(quote('Prior discussion', exchange(QUESTION, 'nothing'), '> '));
    expect([h.called(), h.milestones()]).toEqual([[], []]);
    h.spent();
  });

  it('never takes "no work follows" before Boss has said so', async () => {
    const h = await openDev();
    h.plan('discussionComplete', 'Nothing follows.');
    h.judges.push({ guard: 'discussionComplete' });
    expect(await h.say(REQUEST)).toMatchObject({ outcome: 'failed' });
    await h.reopen();
    expect([h.state(), h.actions(), h.called()]).toEqual(['failed', ['retry:adjudication', 'retry:BOSS_INTENT'], []]);
  });

  it.each(['question', 'failed call'])('starts clean on a new request at a waiting %s', async (stop) => {
    const h = await openDev();
    if (stop === 'question') {
      h.ask();
      await h.say(REQUEST);
    } else {
      h.plan('codeViaPullRequest');
      h.succeed('branch');
      h.childBy(() => { throw new Error('no such playbook'); });
      await expect(h.say(REQUEST)).rejects.toThrow('no such playbook');
      await h.reopen();
      expect([h.state(), h.actions(), h.milestones()]).toEqual(['failed', [], proved('codeViaPullRequest', 'code')]);
      expect(h.runtime.describe!().lastError?.message).toContain('no such playbook');
    }
    const [earlier, scopeId] = [h.requests.length, h.scopeId()];
    h.plan('code', OTHER_NOTE);
    h.succeed('code');
    h.completed(await (stop === 'question' ? h.renew(OTHER_REQUEST) : h.say(OTHER_REQUEST)), 'code');
    expect(h.calls.at(-1)!.prompt).toBe(planning({ request: OTHER_REQUEST }));
    const [request, ...more] = h.requests.slice(earlier);
    expect(more).toEqual([]);
    expect(request!.text).toBe([
      relayed({ request: OTHER_REQUEST, note: OTHER_NOTE }),
      '> Delivery scope: The entire authorized change.\n' + request!.text.split('\n').at(-1),
    ].join('\n\n'));
    // The delivery record is the new request's alone.
    expect(h.scopeId()).not.toBe(scopeId);
    expect(h.milestones()).toEqual(proved('code'));
  });

  it('corrects a reading that fits no outcome once, then offers it and the step again', async () => {
    const h = await openDev();
    h.analyst.push(NOTE);
    h.judges.push({ guard: 'other' }, { guard: 'code' });
    h.succeed('code');
    h.completed(await h.say(REQUEST), 'code');

    for (const [action, analystCalls] of [['retry:adjudication', 1], ['retry:BOSS_INTENT', 2]] as const) {
      const parked = await openDev();
      parked.analyst.push(NOTE);
      parked.judges.push({ guard: 'other' }, { guard: 'other' });
      expect(await parked.say(REQUEST)).toMatchObject({ outcome: 'failed' });
      await parked.reopen();
      if (analystCalls === 2) parked.analyst.push(NOTE);
      parked.judges.push({ guard: 'code' });
      parked.succeed('code');
      parked.completed(await parked.act(action), 'code');
      expect(parked.calls).toHaveLength(analystCalls);
    }
  });

  it.each([
    ['fails', { status: 'error', error: 'down' } as PlayerResult],
    ['is aborted', undefined],
  ])('repeats an Analyst step that %s, with the answer Boss has given', async (_label, failure) => {
    for (const answered of [false, true]) {
      const h = await openDev();
      if (answered) {
        h.ask();
        await h.say(REQUEST);
      }
      const abort = new AbortController();
      h.analyst.push(failure ?? ((turn) => new Promise((_resolve, reject) => {
        turn.addEventListener('abort', () => reject(turn.reason));
        queueMicrotask(() => abort.abort());
      })));
      if (answered) h.judges.push({ type: 'BOSS_REPLY' });
      expect(await h.say(answered ? ANSWER : REQUEST, abort.signal)).toMatchObject({ outcome: failure === undefined ? 'aborted' : 'failed' });
      await h.reopen();
      expect([h.state(), h.actions(), h.called()]).toEqual(['failed', ['retry:BOSS_INTENT'], []]);
      h.plan('code');
      h.succeed('code');
      h.completed(await h.act('retry:BOSS_INTENT'), 'code');
      if (answered) expect(h.calls.at(-1)!.prompt).toContain(ANSWER);
      expect(h.requests[0]!.text.startsWith(relayed(answered ? { talk: exchange(QUESTION, ANSWER) } : {}))).toBe(true);
    }
  });

  it('calls nothing on a blank reply', async () => {
    const h = await openDev();
    h.analyst.push('', '', '');
    expect(await h.say(REQUEST)).toMatchObject({ outcome: 'failed' });
    expect([h.state(), h.actions(), h.called()]).toEqual(['failed', ['retry:BOSS_INTENT'], []]);
  });

  it.each(paths.flatMap((path) => PATHS[path].map((id) => [id, path] as const)))(
    'waits for %s on %s, also in another process, and goes on from its result', async (id, path) => {
      const h = await openDev();
      const at = PATHS[path].indexOf(id);
      h.plan(path);
      h.succeed(...PATHS[path].slice(0, at));
      h.suspend();
      expect(await h.say(REQUEST)).toMatchObject({ outcome: 'suspended' });
      await h.reopen();
      expect([h.actions(), h.milestones()]).toEqual([[], proved(path, id)]);
      h.succeed(...PATHS[path].slice(at + 1));
      h.completed(await h.finish(RESULT[id]), PATHS[path].at(-1)!);
      expect(h.called()).toEqual(PATHS[path]);
      expect(h.milestones()).toEqual(proved(path));
    });

  it.each(paths.flatMap((path) => PATHS[path].map((id) => [id, path] as const)))(
    'stops where %s does not succeed on %s, with what was proved before', async (id, path) => {
      const { h, at } = { h: await openDev(), at: PATHS[path].indexOf(id) };
      h.plan(path);
      h.succeed(...PATHS[path].slice(0, at));
      h.suspend();
      await h.say(REQUEST);
      const output = { status: 'refused', reason: 'x' };
      h.stopped(await h.finish(output, at % 2 === 0 ? 'failure' : 'success'), { playbookId: id, status: 'ok', output });
      expect(h.called()).toEqual(PATHS[path].slice(0, at + 1));
      expect(h.milestones()).toEqual(proved(path, id));
    });

  it.each(paths.filter(viaPullRequest).flatMap((path) => ([
    ['a later commit', (cwd: string) => { commit(cwd, 'later'); }],
    ['an earlier commit', (cwd: string) => { git(cwd, 'reset', '--quiet', '--hard', 'HEAD~1'); }],
    ['a branch without a commit', (cwd: string) => { git(cwd, 'checkout', '--quiet', '--orphan', 'empty'); }],
  ] as const).map(([where, move]) => [path, where, move] as const)))(
    'publishes nothing on %s where HEAD is at %s, until it is back at the reviewed commit', async (path, _where, move) => {
      const cwd = mkdtempSync(join(folders, 'moved-'));
      git(folders, 'clone', '--quiet', REPOSITORY, cwd);
      const reviewed = git(cwd, 'symbolic-ref', '--short', 'HEAD');
      const h = await openDev(cwd);
      h.plan(path);
      h.succeed(...PATHS[path].slice(0, -2));
      h.suspend();
      await h.say(REQUEST);
      move(cwd);
      const refused = () => {
        const { lastError, actions } = h.runtime.describe!();
        expect(lastError?.message).toBe('The commit at HEAD is not the commit that was reviewed, so nothing was published. Put the branch back at the reviewed commit and retry, or end this run and ask again, so that the commits made since are reviewed too.');
        expect(actions.map(({ id }) => id)).toEqual(['retry:step']);
        expect(h.called()).toEqual(PATHS[path].slice(0, -1));
        expect(h.milestones()).toEqual(proved(path));
      };
      expect(await h.finish(CODE)).toMatchObject({ outcome: 'failed' });
      refused();
      await h.reopen();
      expect(await h.runtime.apply!({ actionId: 'retry:step', key: 'moved', signal: signal() })).toMatchObject({ disposition: 'failed' });
      refused();

      git(cwd, 'checkout', '--quiet', '--force', '-B', reviewed, REVIEWED);
      h.succeed('pr');
      h.completed(await h.act('retry:step'), 'pr');
      expect(h.called()).toEqual(PATHS[path]);
      expect([h.calls.length, h.scripts]).toEqual([1, [CHECK, CHECK, CHECK]]);
      expect(h.milestones()).toEqual(proved(path));
    });

  it('relays the abort of the child that was running', async () => {
    const h = await openDev();
    const abort = new AbortController();
    h.plan('code');
    h.childBy((_request, turn) => new Promise((_resolve, reject) => {
      turn.addEventListener('abort', () => reject(turn.reason));
      queueMicrotask(() => abort.abort());
    }));
    h.stopped(await h.say(REQUEST, abort.signal), {
      playbookId: 'code', status: 'aborted', error: { name: 'AbortError', message: expect.any(String) },
    });
    expect(h.milestones()).toEqual([]);
  });

  it("keeps PR's own milestones, whatever the end, and no other child's", async () => {
    const opened: Milestones = [{ key: 'pr/pr', meaning: 'Pull request opened', complete: false, identifiers: [{ name: 'pullRequestUrl', value: PR.pullRequestUrl }] }];
    const relay = ['pr/pr', false, 'Pull request opened', { pullRequestUrl: PR.pullRequestUrl }];
    for (const [output, kind] of [[PR, 'success'], [{ status: 'not-merged' }, 'failure']] as const) {
      const h = await openDev();
      h.plan('codeViaPullRequest');
      h.succeed('branch', 'code');
      h.suspend(opened);
      await h.say(REQUEST);
      await h.reopen();
      expect(await h.finish(output, kind)).toMatchObject({ outcome: 'terminal', terminal: { kind } });
      expect(h.milestones()).toEqual([...proved('codeViaPullRequest'), relay]);
    }
    const h = await openDev();
    h.plan('code');
    h.suspend([{ ...opened[0]!, key: 'code/x' }]);
    await h.say(REQUEST);
    h.completed(await h.finish(CODE), 'code');
    expect(h.milestones()).toEqual(proved('code'));
  });

  it('counts only the planning that is its own', () => {
    expect(devRegistry.summaryPolicy.stateCountLabels).toEqual({ [PLANNING]: 'planning round' });
    expect(devRegistry.summaryPolicy.savedCountsLine({ interruptions: 1, copyPastes: 2 }, 3))
      .toBe('Saved you 1 interruption and 2 copy-pastes across 3 rounds of planning.');
  });
});
