// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PlaybookRunResult, PlaybookRuntimeSnapshot } from '../../../src/runtime.js';
import { PLAYER_FINISH_INSTRUCTION } from '../../../src/xstate-runtime.js';
import { codeMachine } from '../../code/playbooks/code/code.playbook/code.fsm.js';
import createPlaybookRuntime, {
  type JsonValue,
  type PlaybookCallStart,
  type PlaybookPorts,
  type PlaybookSession,
  type PlayerResult,
} from '../../code/playbooks/code/code.playbook/code.playbook.js';
import {
  codeCopyPasteGuardNames,
  codePlaybookRegistryEntry,
  codeStateCountLabels,
  validateCodeOptions,
} from '../../code/playbooks/code/code.playbook/code.registry.js';
import { reviewPlaybookRegistryEntry } from '../../review/playbooks/review/review.playbook/review.registry.js';
import { stateOf } from './test-support/machine-items.js';
import { bringBack, commitWork, git, initWorktree } from './test-support/worktree.js';

const SETUP = stateOf(codeMachine, 'code-38');
const OBSERVE = stateOf(codeMachine, 'code-39');
const FIRST = stateOf(codeMachine, 'code-1');
const TASK = stateOf(codeMachine, 'code-2');
const CHECK = stateOf(codeMachine, 'code-40');
const CORRECTION = stateOf(codeMachine, 'code-41');
const REVIEW = stateOf(codeMachine, 'code-3');

const setupRefused = (reason: string) => `The setup of the repository refused.\n${reason}\n`;
const NO_REPOSITORY = 'This folder holds files and is in no Git repository, and this work needs one. If this is the folder for the work, run "git init" in it and list in .gitignore what Git is to leave alone, then retry. If it is not, start in the folder of your project.';
/** The report of a refusal after the correction: the authored words, then what this refusal printed. */
const checkRefused = (...printed: string[]) =>
  ["The check of the committed work refused it again. Where the reason below is cut, this step's record holds more of it.", ...printed, ''].join('\n');
const commitOn = (base: string) => `Commit the work on top of ${base} and leave nothing of it uncommitted.`;

// DR-090 §3, call-continuation-18: the block that opens a bound coder's
// prompt — its role line, then the instruction to finish, wait, and verify.
const CODER_BLOCK = `Role: coder · Model: GPT-5.6 Sol\n${PLAYER_FINISH_INSTRUCTION}\n\n`;

/** The prompt after its opening block, asserting the block is there. */
function afterCoderBlock(prompt: string | undefined): string {
  expect(prompt?.startsWith(CODER_BLOCK)).toBe(true);
  return prompt!.slice(CODER_BLOCK.length);
}

const quoted = (text: string) => text.replace(/\n/g, '\n> ');

const APPROVED = {
  verdict: 'clean',
  evaluatedRevision: 'a'.repeat(40),
  reviewerOutput: 'All requested checks passed.',
} as const;
const READY_WITH_FINDINGS = {
  verdict: 'ready-with-findings',
  evaluatedRevision: 'b'.repeat(64),
  reviewerOutput: 'Replace the stale check link before the broader rollout.\n> The previous report said **blocked**. Vérifié.',
} as const;
const BLOCKED = {
  verdict: 'blocked',
  evaluatedRevision: 'c'.repeat(40),
  reviewerOutput: 'The compatibility check still fails.\n> An earlier report said **clean**.',
} as const;

const DIRECT = { guard: 'directImplementation' } as const;
const QUESTION = { guard: 'needsBossReply' } as const;
const REPLIED = { guard: 'replied' } as const;
const BOSS_REPLY = { type: 'BOSS_REPLY' } as const;

const execFileAsync = promisify(execFile);
const scratch: string[] = [];
let identity = '';
beforeAll(() => {
  // The folders without a repository take their identity from here, never
  // from the machine the suite runs on.
  const folder = mkdtempSync(join(tmpdir(), 'code-git-'));
  scratch.push(folder);
  identity = join(folder, 'config');
  writeFileSync(identity, '[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
  writeFileSync(join(folder, 'nobody'), '[user]\n\tuseConfigOnly = true\n');
  vi.stubEnv('GIT_CONFIG_GLOBAL', identity);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
});
const remove = () => {
  for (const path of scratch.splice(1)) rmSync(path, { recursive: true, force: true });
};
afterEach(remove);
afterAll(() => {
  vi.unstubAllEnvs();
  remove();
  for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true });
});

type Player = string | PlayerResult | ((prompt: string, signal: AbortSignal) => string | void | PlayerResult | Promise<string | PlayerResult>);
type Child = PlaybookCallStart | Error | ((request: { callId: string; text: string }, signal: AbortSignal) => PlaybookCallStart | Promise<PlaybookCallStart>);

/** One REVIEW that settles with `output`. */
function settled(output?: JsonValue, result: object = {}): PlaybookCallStart {
  return {
    state: 'settled',
    result: {
      status: 'ok', playbookId: 'review', childSessionId: 'review-1',
      ...(output === undefined ? {} : { output }), ...result,
    } as Extract<PlaybookCallStart, { state: 'settled' }>['result'],
  };
}

type Folder = 'worktree' | 'plain' | 'unborn';

/**
 * The linked runtime on a real folder with its commands for real; only the
 * players, the judge and REVIEW are scripted, in the order they are called.
 */
async function harness(folder: Folder = 'worktree', { nested = false } = {}) {
  const repo = mkdtempSync(join(realpathSync(tmpdir()), 'code-playbook-'));
  scratch.push(repo);
  if (folder === 'worktree') initWorktree(repo);
  if (folder === 'unborn') git(repo, 'init', '--quiet');

  const players: Player[] = [];
  const judges: unknown[] = [];
  const children: Child[] = [];
  const playerCalls: Array<{ playerId: string; prompt: string; resume: string | false }> = [];
  const judgePrompts: string[] = [];
  const childRequests: Array<{ callId: string; playbookId: string; text: string }> = [];
  const statuses: Array<{ message: string; data?: unknown }> = [];
  const telemetry: Array<{ topic: string; payload: any }> = [];
  const next = <T>(queue: T[], label: string): T => {
    if (queue.length === 0) throw new Error(`missing ${label} fixture`);
    return queue.shift()!;
  };
  const ports: PlaybookPorts = {
    async callPlayer(playerId, prompt, signal, options) {
      playerCalls.push({ playerId, prompt, resume: options.resume });
      const player = next(players, 'player');
      const reply = typeof player === 'function' ? await player(prompt, signal) : player;
      return typeof reply === 'object' ? reply : { status: 'ok', finalText: reply ?? 'Done.' };
    },
    async callCaptain() {
      throw new Error('CODE has no direct Captain state');
    },
    async callJudge(prompt) {
      judgePrompts.push(prompt);
      return JSON.stringify(next(judges, 'judge'));
    },
    async callPlaybook(request, signal) {
      childRequests.push(request);
      const child = next(children, 'REVIEW');
      if (child instanceof Error) throw child;
      return typeof child === 'function' ? child(request, signal) : child;
    },
    async emitStatus(message, data) {
      statuses.push({ message, data });
    },
    async emitTelemetry(event) {
      telemetry.push(event as { topic: string; payload: any });
    },
  };
  const sessionId = '40000000-0000-4000-8000-000000000001';
  const parent = '50000000-0000-4000-8000-000000000001';
  const session: PlaybookSession = {
    sessionId,
    playbookId: 'code',
    rootSessionId: nested ? parent : sessionId,
    depth: nested ? 1 : 0,
    ...(nested ? { parentSessionId: parent, parentCallId: 'code-child' } : {}),
    cwd: repo,
    roleBindings: { coder: { playerId: 'dev.coder', promptIdentity: 'GPT-5.6 Sol' } },
    ports,
  };
  let runtime = createPlaybookRuntime({});
  await runtime.init(session);
  let applied = 0;
  const host = {
    repo, players, judges, children, session,
    playerCalls, judgePrompts, childRequests, statuses, telemetry,
    get runtime() { return runtime; },
    head: () => git(repo, 'rev-parse', 'HEAD'),
    write: (file: string, text = `${file}\n`) => writeFileSync(join(repo, file), text),
    /** Commits `file` as the work of a phase and returns the commit. */
    work: (file: string, text?: string) => {
      host.write(file, text);
      git(repo, 'add', '--', file);
      git(repo, 'commit', '--quiet', '-m', `Add ${file}`, '--', file);
      return host.head();
    },
    /** One call of Coder and how the judge reads its reply. */
    step: (player: Player, ...readings: unknown[]) => {
      players.push(player);
      judges.push(...readings);
    },
    approve: () => children.push(() => settled({ ...APPROVED, evaluatedRevision: host.head() })),
    say: (text: string, signal = new AbortController().signal) => runtime.handleBossInput({ text, signal }),
    offered: () => runtime.describe!().actions.map(({ id }) => id.replace(/^retry:.*/, 'retry')).sort(),
    act: async (id: string): Promise<PlaybookRunResult> => {
      const action = runtime.describe!().actions.find((candidate) =>
        candidate.id === id || (id === 'retry' && candidate.id.startsWith('retry:')));
      if (action === undefined) throw new Error(`${id} is not offered`);
      applied += 1;
      const receipt = await runtime.apply!({ actionId: action.id, key: `k${applied}`, signal: new AbortController().signal });
      if (receipt.disposition === 'executed') return receipt.run;
      if (receipt.disposition === 'failed') return { outcome: 'failed', state: runtime.describe!().state, error: receipt.error } as PlaybookRunResult;
      throw new Error(receipt.reason);
    },
    /** Goes on in another process: what is saved is all that is left. */
    restart: async () => {
      const saved = JSON.parse(JSON.stringify(runtime.exportSnapshot!())) as PlaybookRuntimeSnapshot;
      await runtime.dispose();
      runtime = createPlaybookRuntime({});
      await runtime.restore!(session, saved);
      return saved;
    },
    /** The script steps that ran, each with its exit status. */
    ran: () => telemetry
      .filter(({ topic }) => topic === 'playbook.script')
      .map(({ payload }) => [payload.stateId, payload.exitStatus]),
    recordOf: (stateId: string) => telemetry
      .filter(({ topic, payload }) => topic === 'playbook.script' && payload.stateId === stateId)
      .map(({ payload }) => String(payload.output)).at(-1),
    traces: (type: string) => telemetry
      .filter(({ topic, payload }) => topic === 'playbook.trace' && payload.type === type)
      .map(({ payload }) => payload),
    accepted: () => host.traces('outcome.accepted').map(({ payload }) => payload.acceptedOutcome),
    error: () => runtime.describe!().lastError?.message,
    /** What CODE delivered, as its runtime tells it. */
    milestones: () => runtime.describeDelivery!().record.milestones,
    questions: () => runtime.describe!().pendingQuestions.map(({ question }) => question),
  };
  return host;
}

type Host = Awaited<ReturnType<typeof harness>>;

const scopeLine = (base: string, checked: string) =>
  `> Review scope: all requested work, including the commits after ${base} up to ${checked}, and the resulting repository state.`;

function expectComplete(result: PlaybookRunResult, lastCodeCommit: string, finalEvaluatedRevision = lastCodeCommit): void {
  expect(result).toMatchObject({
    outcome: 'terminal',
    terminal: { stateId: 'done', kind: 'success' },
    stateDescription: 'The coding request is complete and its one review was clean.',
  });
  expect((result as { output?: unknown }).output).toEqual({
    status: 'complete', lastCodeCommit, finalEvaluatedRevision, allReviewsPassed: true,
  });
}

/** The one milestone CODE establishes at a success. */
const delivered = (stateId: 'done' | 'passedWithFindings', evaluatedRevision: string) => [{
  key: 'code/code',
  meaning: stateId === 'done' ? 'Reviewed work committed' : 'Work committed, review findings remain',
  complete: true,
  identifiers: [{ name: 'evaluatedRevision', value: evaluatedRevision }],
}];

function expectParked(host: Host, result: PlaybookRunResult, message: unknown): void {
  expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
  expect(host.error()).toEqual(message);
}

describe('CODE registry and options', () => {
  it('advertises its manifest and names no round count of the nested REVIEW', () => {
    expect(codeStateCountLabels).toEqual({});
    expect(codeCopyPasteGuardNames).toEqual(['directImplementation', 'newIr', 'moreTasks', 'finalTask']);
    expect(codePlaybookRegistryEntry).toMatchObject({
      artifactSchema: 4,
      runtimeProfile: { kind: 'shared-factory', compat: { artifactSchema: 4, runtimeAbi: 1 } },
      requiredRoleIds: ['coder'],
      concurrentRoleSets: [],
    });
    expect(codePlaybookRegistryEntry.runtimeProfile.compat).toBe(createPlaybookRuntime.compat);
    const runtime = codePlaybookRegistryEntry.createRuntime(validateCodeOptions({}));
    expect(runtime.retainedGenerationMetadata?.unfinishedFinalStateIds).toEqual(['reviewFailed']);
  });

  it('validates and snapshots the small runtime option surface', async () => {
    expect(() => createPlaybookRuntime({ extra: true } as never)).toThrow(/extra/);
    expect(() => createPlaybookRuntime({ runResults: 5 } as never)).toThrow(/runResults/);
    const host = await harness();
    const options = { runResults: 'unit: passed\nlint: passed' };
    const runtime = createPlaybookRuntime(options);
    options.runResults = 'changed';
    await runtime.init(host.session);
    host.step(() => void host.work('c.txt'), DIRECT);
    host.approve();
    expectComplete(await runtime.handleBossInput({ text: 'Fix it.', signal: new AbortController().signal }), host.head());
    expect(host.playerCalls[0]!.prompt).toContain('> Run results: unit: passed\n> lint: passed');
    await runtime.dispose();
  });

  // playbook-runtime-39: the oracle reads the machine's own configuration.
  it('starts its session with exactly the descriptions its states declare', async () => {
    const host = await harness();
    const states = Object.entries(codeMachine.config.states as Record<string, { description?: string }>);
    const started = host.traces('session.started');
    expect(started).toHaveLength(1);
    expect(started[0].payload.stateDescriptions).toEqual(
      Object.fromEntries(states.map(([id, { description }]) => [id, description])),
    );
  });
});

describe('CODE from the request to the review', () => {
  it('commits one direct phase, checks it and calls REVIEW with exact quoted context', async () => {
    const host = await harness();
    const base = host.head();
    host.step(() => { host.work('c.txt'); return 'Tests passed.\n\nCommit: 0123 <ir-number>'; }, DIRECT);
    host.approve();
    const result = await host.say('Fix the bug.\nPreserve <coder-output>, $HOME and `x`.');
    expectComplete(result, host.head());
    expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, 0], [CHECK, 0]]);
    expect(host.playerCalls).toMatchObject([{ playerId: 'coder', resume: false }]);
    // DR-065: the prompt leads with its instructions after the role line; the
    // relayed request follows the last one.
    const prompt = afterCoderBlock(host.playerCalls[0]!.prompt);
    expect(prompt).toMatch(/^First determine whether/);
    expect(prompt.trimEnd().endsWith(
      'Coder GPT-5.6 Sol.\n\n> Original request: Fix the bug.\n> Preserve <coder-output>, $HOME and `x`.',
    )).toBe(true);
    expect(prompt).not.toContain('`Commit: `');
    expect(host.childRequests).toHaveLength(1);
    expect(host.childRequests[0]!.playbookId).toBe('review');
    expect(host.childRequests[0]!.text.endsWith(
      '\n\n> Original intent: Fix the bug.\n> Preserve <coder-output>, $HOME and `x`.\n' +
        `${scopeLine(base, host.head())}\n> Coder output: Tests passed.\n> \n> Commit: 0123 <ir-number>`,
    )).toBe(true);
    expect(host.accepted()).toEqual(['directImplementation']);
    expect(host.statuses.map(({ message }) => message)).toContain('→ directImplementation');
    expect(host.traces('playbook.call.started')).toHaveLength(1);
    expect(host.traces('playbook.call.finished')).toHaveLength(1);
    expect(host.runtime.describe!().stateDescription).toBe(
      (result as { stateDescription?: string }).stateDescription,
    );
  });

  // playbook-33: no parser reads the prose, and the judge authors no commit.
  it.each([
    ['missing', 'Finished successfully.'],
    ['glued', 'Finished. Commit:abc123'],
    ['fenced', '```\nCommit: abc123\n```'],
    ['quoted', '> Commit: abc123'],
    ['duplicated', 'Commit: first\nCommit: second'],
    ['misleading', `Commit: ${'1'.repeat(40)}`],
  ])('takes the commit from the check whatever a %s Commit line says', async (_label, prose) => {
    const host = await harness();
    host.step(() => { host.work('c.txt'); return prose; }, DIRECT);
    host.approve();
    expectComplete(await host.say('Fix it.'), host.head());
    expect(host.childRequests[0]!.text).toContain(`> Coder output: ${quoted(prose)}`);
  });

  it('rejects a commit that the judge supplies', async () => {
    const host = await harness();
    const forged = { ...DIRECT, latestCommit: 'f'.repeat(40) };
    host.step(() => void host.work('c.txt'), forged, forged);
    expect(await host.say('Fix it.')).toMatchObject({
      outcome: 'failed', error: { cause: { code: 'judge-failed' } },
    });
    expect(host.accepted()).toEqual([]);
    expect(host.childRequests).toEqual([]);
  });

  it('runs one phase per IR task and reviews the whole intent once', async () => {
    const host = await harness();
    const base = host.head();
    const outputs = [
      'Created IR-048.',
      'IR-048 task 1 is implemented and committed. Task 2 is next; independent REVIEW is pending.',
      'IR-048 task 2 is implemented and committed; it was the final IR task. Owner acceptance is pending separately.',
    ];
    const phases = [
      { guard: 'newIr', irNumber: 48 },
      { guard: 'moreTasks', irNumber: '048', irTask: 1 },
      { guard: 'finalTask', irNumber: '048', irTask: 'Task two' },
    ];
    phases.forEach((reading, index) =>
      host.step(() => { host.work(`phase-${index}.txt`); return { status: 'ok', finalText: outputs[index]!, resumeToken: `coder-${index}` }; }, reading));
    let checked = '';
    host.children.push(() => {
      checked = host.head();
      // REVIEW may commit fixes of its own beyond the checked commit.
      return settled({ ...APPROVED, evaluatedRevision: host.work('review-fix.txt') });
    });
    const result = await host.say('Make the large change.');
    expectComplete(result, checked, host.head());
    expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, 0], [CHECK, 0]]);
    expect(host.accepted()).toEqual(['newIr', 'moreTasks', 'finalTask']);
    expect(host.playerCalls.map(({ resume }) => resume)).toEqual([false, 'coder-0', 'coder-1']);
    for (const { prompt } of host.playerCalls) {
      expect(prompt).toContain('In ordinary prose, identify the task you implemented and name the next unfinished requested task or state that all requested tasks are complete.');
      expect(prompt).not.toContain('Previous phase review');
    }
    for (const { prompt } of host.playerCalls.slice(1)) {
      expect(afterCoderBlock(prompt)).toMatch(/^Read the identified IR/);
      expect(prompt).toContain('await the one REVIEW');
      expect(prompt).toContain('> Original request: Make the large change.');
      expect(prompt.split('\n')).toContain('> IR number: 048');
    }
    outputs.forEach((output, index) => expect(host.judgePrompts[index]).toContain(output));
    expect(host.childRequests).toHaveLength(1);
    expect(host.childRequests[0]!.text.endsWith(
      `${scopeLine(base, checked)}\n> Coder output: ${outputs[2]}\n\n> IR number: 048`,
    )).toBe(true);
    expect(host.runtime.describe!().context).toEqual({ irNumber: '048', irTask: 'Task two' });
  });

  it('continues an existing IR from the first phase, whether or not its task is the last', async () => {
    const more = await harness();
    more.step(() => void more.work('t1'), { guard: 'moreTasks', irNumber: 'IR-7', irTask: 2 });
    more.step(() => void more.work('t2'), { guard: 'finalTask', irNumber: 'IR-7', irTask: 3 });
    more.approve();
    expectComplete(await more.say('Continue IR-7.'), more.head());
    expect(more.playerCalls).toHaveLength(2);

    const last = await harness();
    last.step(() => void last.work('t1'), { guard: 'finalTask', irNumber: 7, irTask: 2 });
    last.approve();
    expectComplete(await last.say('Finish IR-7.'), last.head());
    expect(last.playerCalls).toHaveLength(1);
    expect(last.childRequests[0]!.text.split('\n')).toContain('> IR number: 007');
  });

  // playbook-32: the two forms of each reference and the string kept of it.
  it.each([
    [48, 2, '048', '2'],
    [0, 1, '000', '1'],
    ['048', 'Preserve the CLI alias', '048', 'Preserve the CLI alias'],
    ['00048', '  Preserve the CLI alias  ', '00048', '  Preserve the CLI alias  '],
  ])('keeps the IR %j and the task %j on the first reading', async (irNumber, irTask, keptIr, keptTask) => {
    const host = await harness();
    host.step(() => void host.work('t1'), { guard: 'moreTasks', irNumber, irTask });
    host.players.push({ status: 'error', error: 'coder is down' });
    expect((await host.say('Continue the IR.')).outcome).toBe('failed');
    // All a controller sees of the machine's context (playbook-runtime-53).
    expect(host.runtime.describe!().context).toEqual({ irNumber: keptIr, irTask: keptTask });
    expect(host.playerCalls[1]!.prompt.split('\n')).toContain(`> IR number: ${keptIr}`);
  });

  it.each([
    ['a negative IR', { guard: 'newIr', irNumber: -1 }],
    ['an unsafe IR', { guard: 'newIr', irNumber: Number.MAX_SAFE_INTEGER + 1 }],
    ['a blank IR', { guard: 'newIr', irNumber: ' ' }],
    ['a fractional IR', { guard: 'moreTasks', irNumber: 48.5, irTask: 2 }],
    ['a zero ordinal', { guard: 'moreTasks', irNumber: 48, irTask: 0 }],
    ['a fractional ordinal', { guard: 'finalTask', irNumber: 48, irTask: 1.5 }],
  ])('parks %s after one corrected reading', async (_label, reading) => {
    const host = await harness();
    host.step(() => void host.work('c.txt'), reading, reading);
    expect(await host.say('Make the change.')).toMatchObject({
      outcome: 'failed',
      error: { cause: { code: 'judge-failed', evidence: { reason: 'corrective semantic candidate is invalid' } } },
    });
    expect(host.judgePrompts[1]).toContain('Validation error:');
    expect(host.playerCalls).toHaveLength(1);
    expect(host.accepted()).toEqual([]);
    expect(host.childRequests).toEqual([]);
  });

  it.each([
    ['a resolved interim question', 'Which target should I use?\nThe target is now confirmed. This phase is implemented, tested and committed.'],
    ['later-stage owner prerequisites', '请补充正式发布所需的产品负责人确认。\n当前直接编码阶段已实现、验证并完成一个提交；产品验收和正式发布仍属于后续阶段。'],
  ])('judges the current call despite %s and drops no worker text', async (_label, finalText) => {
    const host = await harness();
    host.step(() => { host.work('c.txt'); return finalText; }, DIRECT);
    host.approve();
    expectComplete(await host.say('Implement one direct phase.'), host.head());
    expect(host.judgePrompts).toHaveLength(1);
    for (const text of [
      finalText,
      "Classify the invoked role's current call",
      'a prerequisite only for a later workflow stage',
      'A genuinely unanswered question needed to finish the current call remains outstanding.',
      "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone.",
    ]) expect(host.judgePrompts[0]).toContain(text);
    expect(host.childRequests[0]!.text).toContain(quoted(finalText));
  });

  it.each([
    ['a required check that did not pass', 'The required check failed on the committed inputs.'],
    ['an obligation the commit omits', 'The commit accounts for C-1 but omits C-2.'],
  ])('ends no phase on %s, whatever is committed', async (_label, account) => {
    const host = await harness();
    host.step(() => { host.work('c.txt'); return `Committed. ${account}`; }, { reading: 'not-yet', account });
    expect(await host.say('Finish the final task of IR-009.')).toMatchObject({ outcome: 'failed' });
    expect(host.error()).toContain(account);
    expect(host.accepted()).toEqual([]);
    expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, 0]]);
    expect(host.childRequests).toEqual([]);
  });

  const apparentHeader = 'SDLC-Review/1 {"kind":\nThis is ordinary request text.';
  it.each([[false], [true]])('takes a request as ordinary text (nested=%s)', async (nested) => {
    const host = await harness('worktree', { nested });
    host.step(() => void host.work('c.txt'), DIRECT);
    host.approve();
    expectComplete(await host.say(apparentHeader), host.head());
    expect(host.playerCalls[0]!.prompt).toContain(`> Original request: ${quoted(apparentHeader)}`);
    expect(host.childRequests[0]!.text).toContain(`> Original intent: ${quoted(apparentHeader)}`);
  });
});

// playbook-75
describe('CODE on the folder it is given', () => {
  it('makes an empty folder a repository with an empty first commit', async () => {
    const host = await harness('plain');
    host.step(() => void host.work('c.txt'), DIRECT);
    host.approve();
    expectComplete(await host.say('Start.'), host.head());
    const first = git(host.repo, 'rev-parse', 'HEAD~');
    expect(git(host.repo, 'rev-list', '--count', 'HEAD')).toBe('2');
    expect(git(host.repo, 'show', '--name-only', '--format=', first)).toBe('');
    expect(host.childRequests[0]!.text).toContain(scopeLine(first, host.head()));
  });

  it.each(process.platform === 'win32' ? ['mine.txt'] : ['mine.txt', '\n'])('makes no repository of a folder that holds %j, and goes on once Boss has', async (name) => {
    const host = await harness('plain');
    host.write(name);
    expectParked(host, await host.say('Start.'), setupRefused(NO_REPOSITORY));
    expect(host.offered()).toEqual(['retry']);
    await host.restart();
    expectParked(host, await host.act('retry'), setupRefused(NO_REPOSITORY));
    expect(readdirSync(host.repo)).toEqual([name]);
    expect(host.playerCalls).toEqual([]);

    git(host.repo, 'init', '--quiet');
    host.step(() => void host.work('c.txt'), DIRECT);
    host.approve();
    expectComplete(await host.act('retry'), host.head());
    expect(git(host.repo, 'status', '--porcelain')).toBe(name === '\n' ? '?? "\\n"' : '?? mine.txt');
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('makes no repository of a folder it cannot list', async () => {
    const host = await harness('plain');
    chmodSync(host.repo, 0o300);
    try {
      expectParked(host, await host.say('Start.'), setupRefused('The files of this folder cannot be listed.'));
    } finally {
      chmodSync(host.repo, 0o700);
    }
    expect(readdirSync(host.repo)).toEqual([]);
    expect(host.playerCalls).toEqual([]);
  });

  it('gives an unborn repository an empty first commit and keeps what is staged', async () => {
    const host = await harness('unborn');
    host.write('staged.txt');
    git(host.repo, 'add', 'staged.txt');
    host.step(() => void host.work('c.txt'), DIRECT);
    host.approve();
    expectComplete(await host.say('Start.'), host.head());
    expect(git(host.repo, 'show', '--name-only', '--format=', 'HEAD~')).toBe('');
    expect(git(host.repo, 'status', '--porcelain')).toBe('A  staged.txt');
  });

  it('parks before any player where Git cannot use the repository, and goes on once it can', async () => {
    const host = await harness('plain');
    host.write('.git', 'garbage\n');
    const refused = setupRefused(`Git cannot use the repository at ${host.repo} as the worktree of this folder.`);
    expectParked(host, await host.say('Start.'), refused);
    expect(host.offered()).toEqual(['retry']);
    await host.restart();
    expectParked(host, await host.act('retry'), refused);
    expect(host.playerCalls).toEqual([]);

    rmSync(join(host.repo, '.git'));
    host.step(() => void host.work('c.txt'), DIRECT);
    host.approve();
    expectComplete(await host.act('retry'), host.head());
  });

  it('parks where the first commit has no identity to carry', async () => {
    const host = await harness('plain');
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(identity, '..', 'nobody'));
    try {
      expectParked(host, await host.say('Start.'),
        setupRefused('Git cannot make the first commit. Does it have a name and an email to commit with?'));
    } finally {
      vi.stubEnv('GIT_CONFIG_GLOBAL', identity);
    }
  });

  // Windows has no mode that hides a file from its owner, nor has root.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'parks before the work where the folder cannot be observed whole',
    async () => {
      const host = await harness();
      host.write('secret.txt');
      chmodSync(join(host.repo, 'secret.txt'), 0);
      expectParked(host, await host.say('Start.'),
        expect.stringMatching(/^The observation of the folder before the work refused\.\n[^]*secret\.txt[^]*\n$/));
      expect(host.playerCalls).toEqual([]);
      expect(host.offered()).toEqual(['retry']);
      await host.restart();
      chmodSync(join(host.repo, 'secret.txt'), 0o644);
      host.step(() => void host.work('c.txt'), DIRECT);
      host.approve();
      expectComplete(await host.act('retry'), host.head());
      expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, expect.any(Number)], [OBSERVE, 0], [CHECK, 0]]);
    },
  );

  it('passes several commits beside unrelated staged, unstaged and untracked changes', async () => {
    const host = await harness();
    host.work('other.txt');
    const base = host.head();
    host.write('base.txt', 'boss\n');
    git(host.repo, 'add', 'base.txt');
    host.write('other.txt', 'boss\n');
    host.write('n o.txt');
    const before = git(host.repo, 'status', '--porcelain');
    host.step(() => { host.work('c.txt'); host.work('d.txt'); }, DIRECT);
    host.approve();
    expectComplete(await host.say('Fix it.'), host.head());
    expect(git(host.repo, 'status', '--porcelain')).toBe(before);
    expect(host.childRequests[0]!.text).toContain(scopeLine(base, host.head()));
  });

  it('passes a commit that changes a file which held a change from before the work', async () => {
    const host = await harness();
    host.write('base.txt', 'boss\n');
    host.step(() => void host.work('base.txt', 'coder\n'), DIRECT);
    host.approve();
    expectComplete(await host.say('Fix it.'), host.head());
    expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, 0], [CHECK, 0]]);
  });

  it('parks where a change from before the work stays lost, and goes on once Boss has it back', async () => {
    const host = await harness();
    host.write('base.txt', 'boss\n');
    host.step(() => { git(host.repo, 'stash', '--quiet'); host.work('c.txt'); }, DIRECT);
    host.step('It is in the stash.', REPLIED);
    expectParked(host, await host.say('Fix it.'), expect.stringContaining(`${checkRefused('Lost: base.txt')}A lost file was`));
    expect(host.playerCalls).toHaveLength(2);
    bringBack(host.repo, host.error()!, 'base.txt');
    host.approve();
    expectComplete(await host.act('retry'), host.head());
    expect(git(host.repo, 'status', '--porcelain')).toBe('M base.txt');
  });

  const refusals: Array<[string, (host: Host) => void, string, (host: Host, base: string, prompt: string) => void]> = [
    ['no new commit', () => {}, 'There is no new commit.', (host) => void host.work('c.txt')],
    ['work left uncommitted', (host) => { host.work('c.txt'); host.write('d e.txt'); },
      'Left uncommitted: d e.txt', (host) => rmSync(join(host.repo, 'd e.txt'))],
    ['a rewritten commit', (host) => { git(host.repo, 'commit', '--quiet', '--amend', '--allow-empty', '-m', 'amended'); },
      'HEAD does not descend from', (host, base) => { git(host.repo, 'reset', '--quiet', '--soft', base); host.work('c.txt'); }],
    ['a change from before changed further', (host) => { host.work('c.txt'); host.write('base.txt', 'more\n'); },
      'Lost: base.txt', (host) => host.write('base.txt', 'boss\n')],
    ['an untracked file from before built again and hidden by a new ignore rule', (host) => {
      host.write('out.bin', 'built\n'); host.work('.gitignore', 'out.bin\n');
    }, 'Lost: out.bin', (host, _base, prompt) => bringBack(host.repo, prompt, 'out.bin')],
    ['a change from before lost in commits that go there and back', (host) => { host.work('base.txt', 'coder\n'); host.work('base.txt', 'base\n'); },
      'Lost: base.txt', (host, _base, prompt) => bringBack(host.repo, prompt, 'base.txt')],
    ['a change from before stashed', (host) => { git(host.repo, 'stash', '--quiet'); host.work('c.txt'); },
      'Lost: base.txt', (host, _base, prompt) => {
        expect(prompt).toContain('bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held');
        bringBack(host.repo, prompt, 'base.txt');
      }],
  ];
  it.each(refusals)('sends Coder back once on %s and goes on once it is put right', async (_label, leave, reason, putRight) => {
    const host = await harness();
    const base = host.head();
    // The file of Boss that the reason calls lost.
    const held = /^Lost: (.+)$/.exec(reason)?.[1];
    if (held !== undefined) host.write(held, 'boss\n');
    host.step(() => { leave(host); return 'Done, committed.'; }, DIRECT);
    host.step((prompt) => {
      const text = afterCoderBlock(prompt);
      expect(text).toMatch(/^The check of this work refused it\. Put right what this run left/);
      expect(text).toMatch(new RegExp(`^> (Reason: )?${reason}`, 'm'));
      expect(text).not.toContain('Original request');
      putRight(host, base, prompt);
      return 'I did not put it right, sorry.';
    }, REPLIED);
    host.approve();
    expectComplete(await host.say('Fix it.'), host.head());
    expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, 0], [CHECK, 1], [CHECK, 0]]);
    expect(host.recordOf(CHECK)).toBeDefined();
    if (held !== undefined) expect(readFileSync(join(host.repo, held), 'utf8')).toBe('boss\n');
    // The Coder output of the work stays the one relayed.
    expect(host.childRequests[0]!.text).toContain('> Coder output: Done, committed.');
    expect(host.childRequests[0]!.text).not.toContain('did not put it right');
  });

  it('parks on every later refusal with its own reason; a retry looks again and calls no player', async () => {
    const host = await harness();
    const base = host.head();
    host.step(() => { host.write('设计.md'); return 'Committed.'; }, DIRECT);
    host.step((prompt) => {
      expect(prompt).toContain(`> Reason: Left uncommitted: 设计.md\n> There is no new commit.\n> ${commitOn(base)}`);
      host.work('设计.md');
      host.write('文档.md');
    }, REPLIED);
    const second = checkRefused('Left uncommitted: 文档.md', commitOn(base));
    expectParked(host, await host.say('Fix it.'), second);
    expect(host.recordOf(CHECK)).toContain('Left uncommitted: 文档.md');
    expect(host.childRequests).toEqual([]);
    expect(host.milestones()).toEqual([]);
    expect(host.offered()).toEqual(['jump:' + FIRST, 'retry']);
    await host.restart();
    expect(host.error()).toBe(second);
    rmSync(join(host.repo, '文档.md'));
    host.write('e.txt');
    host.write('f g.txt');
    expectParked(host, await host.act('retry'),
      checkRefused('Left uncommitted: e.txt', 'Left uncommitted: f g.txt', commitOn(base)));

    git(host.repo, 'add', '--all');
    git(host.repo, 'commit', '--quiet', '-m', 'Boss puts it right');
    host.approve();
    expectComplete(await host.act('retry'), host.head());
    expect(host.playerCalls).toHaveLength(2);
    expect(host.ran().filter(([stateId]) => stateId === OBSERVE)).toHaveLength(1);
  });

  it('passes no jump by the check, and gives the phase redone a correction of its own', async () => {
    const host = await harness();
    const refused = checkRefused('Left uncommitted: c.txt', 'There is no new commit.', commitOn(host.head()));
    host.step(() => host.write('c.txt'), DIRECT);
    host.step('Nothing.', REPLIED);
    expectParked(host, await host.say('Fix it.'), refused);
    host.step('Second try.', DIRECT);
    host.step(() => void host.work('c.txt'), REPLIED);
    host.approve();
    expectComplete(await host.act(`jump:${FIRST}`), host.head());
    expect(host.ran().map(([stateId]) => stateId)).toEqual([SETUP, OBSERVE, CHECK, CHECK, CHECK, CHECK]);
    expect(host.childRequests[0]!.text).toContain('> Coder output: Second try.');
    // A jump clears the phase it leaves, not what was observed before it.
    expect(host.playerCalls.at(-1)!.prompt).toContain('Left uncommitted: c.txt');
  });

  it('refuses where the observation can no longer be read', async () => {
    const host = await harness();
    host.write('base.txt', 'boss\n');
    host.step(() => { host.work('c.txt'); git(host.repo, 'prune', '--expire=now'); }, DIRECT);
    host.step('I cannot.', REPLIED);
    const result = await host.say('Fix it.');
    // Git's own words come before the check's.
    const [authored, ...printed] = host.error()!.split('\n');
    expect(authored).toBe(checkRefused().trimEnd());
    expect(printed.slice(-2)).toEqual(['The observation from before the work cannot be read: start the work anew.', '']);
    expectParked(host, result, checkRefused(...printed.slice(0, -1)));
    expect(host.playerCalls[1]!.prompt).toContain('start the work anew');
  });
});

describe('CODE when Boss is asked', () => {
  it('waits on a question of the first phase and resumes it with the answer after a restart', async () => {
    const host = await harness();
    const base = host.head();
    host.write('base.txt', 'boss\n');
    const question = 'I committed the parser. May I touch base.txt?';
    host.step(() => { host.work('p.txt'); return { status: 'ok', finalText: question, resumeToken: 'asked' }; }, QUESTION);
    expect(await host.say('Fix it.')).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
    expect(host.runtime.describe!().pendingQuestions).toEqual([
      { questionId: FIRST, asker: { kind: 'role', roleId: 'coder' }, question, sourceItem: 'code-1' },
    ]);
    expect(host.offered()).toEqual([`jump:${FIRST}`]);

    // playbook-runtime-46: what is saved of the wait.
    const saved = await host.restart();
    expect(saved).toMatchObject({
      schemaVersion: 5,
      playbookId: 'code',
      state: { stateId: 'awaitBossReply' },
      roleResumeTokens: { coder: 'asked' },
      pendingBossQuestions: [{ asker: { kind: 'role', roleId: 'coder' }, question }],
    });
    expect(saved.suspendedCall).toBeUndefined();

    host.step((prompt) => {
      expect(afterCoderBlock(prompt)).toMatch(/^Boss ⟶\nNo, leave it\.\n\nFirst determine/);
      expect(prompt).toContain('> Original request: Fix it.');
      return 'Then it is done.';
    }, BOSS_REPLY, DIRECT);
    host.approve();
    // The commit made before the question counts.
    expectComplete(await host.say('No, leave it.'), host.head());
    expect(host.playerCalls[1]!.resume).toBe('asked');
    expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, 0], [CHECK, 0]]);
    expect(host.childRequests[0]!.text).toContain(scopeLine(base, host.head()));
    expect(host.traces('session.started')).toHaveLength(1);
    // The first process still told that it was done with the saved session.
    const sequences: number[] = host.telemetry
      .filter(({ topic, payload }) => topic === 'playbook.trace' && payload.type !== 'session.disposed')
      .map(({ payload }) => payload.sequence);
    expect(sequences).toEqual(sequences.map((_value, index) => sequences[0] + index));
  });

  it('waits on a question of a later phase and of the correction, each in its own step', async () => {
    const host = await harness();
    host.step(() => void host.work('ir.md'), { guard: 'newIr', irNumber: 5 });
    host.step('Which format?', QUESTION);
    await host.say('Make the change.');
    expect(host.offered()).toEqual([`jump:${FIRST}`, `jump:${TASK}`]);
    await host.restart();
    host.step((prompt) => {
      expect(prompt).toContain('Boss ⟶\nThat one.');
      expect(prompt).toContain('Read the identified IR');
      expect(prompt.split('\n')).toContain('> IR number: 005');
      host.write('t.txt');
      return 'Task done.';
    }, BOSS_REPLY, { guard: 'finalTask', irNumber: 5, irTask: 1 });
    host.step('Is t.txt yours?', QUESTION);
    expect((await host.say('That one.')).outcome).toBe('quiescent');
    expect(host.questions()).toEqual(['Is t.txt yours?']);
    // No jump enters the correction or a script step.
    expect(host.offered()).toEqual([`jump:${FIRST}`, `jump:${TASK}`]);
    await host.restart();
    host.step((prompt) => {
      expect(prompt).toContain('Left uncommitted: t.txt');
      expect(prompt).toContain('Boss ⟶\nNo, drop it.');
      rmSync(join(host.repo, 't.txt'));
    }, BOSS_REPLY, REPLIED);
    host.approve();
    expectComplete(await host.say('No, drop it.'), host.head());
    expect(host.childRequests[0]!.text).toContain('> Coder output: Task done.');
    expect(host.accepted()).toEqual([
      'newIr', 'needsBossReply', 'finalTask', 'needsBossReply', 'replied',
    ]);
  });

  it('keeps the observation over jumps and drops what the phase it leaves had said', async () => {
    const host = await harness();
    host.step(() => void host.work('ir.md'), { guard: 'newIr', irNumber: 5 });
    host.step('Which format?', QUESTION);
    await host.say('Make the change.');
    host.step((prompt) => { expect(prompt).not.toContain('> Which format?'); return 'Which now?'; }, QUESTION);
    await host.act(`jump:${TASK}`);
    host.step('It is all committed.', { type: 'BOSS_INTERRUPT', targetId: FIRST }, DIRECT);
    host.approve();
    expectComplete(await host.say('Begin again from the first phase.'), host.head());
    expect(host.childRequests[0]!.text).not.toContain('IR number: 005');
    expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, 0], [CHECK, 0]]);
  });

  it('leaves the question open on a jump the machine refuses', async () => {
    const host = await harness();
    host.step('Which scope?', QUESTION);
    await host.say('Make the change.');
    host.judges.push({ type: 'BOSS_INTERRUPT', targetId: TASK });
    await host.say('Go to the next task.');
    expect(host.questions()).toEqual(['Which scope?']);
    expect(host.playerCalls).toHaveLength(1);
  });

  it('observes anew for a new request, on a question and on a parked failure', async () => {
    const host = await harness();
    host.step(() => { host.write('left.txt'); return 'Which scope?'; }, QUESTION);
    await host.say('Do A.');
    host.step((prompt) => {
      expect(prompt).toContain('> Original request: Do B.');
      expect(prompt).not.toContain('Do A.');
    }, { type: 'BOSS_INTENT' }, DIRECT);
    host.step('Nothing.', REPLIED);
    expectParked(host, await host.say('Do B.'), checkRefused('There is no new commit.', commitOn(host.head())));

    const base = host.head();
    host.step(() => void host.work('c.txt'), { type: 'BOSS_INTENT' }, DIRECT);
    host.approve();
    expectComplete(await host.say('Do C.'), host.head());
    expect(host.childRequests[0]!.text).toContain(`> Original intent: Do C.\n${scopeLine(base, host.head())}`);
    expect(host.ran().filter(([stateId]) => stateId === OBSERVE)).toHaveLength(3);
    // What an earlier request left was there before this one.
    expect(git(host.repo, 'status', '--porcelain')).toBe('?? left.txt');
  });
});

describe('CODE and its REVIEW', () => {
  const invalid = { name: 'InvalidReviewResult' };
  const cases: Array<[string, JsonValue | undefined, 'done' | 'passedWithFindings' | 'reviewBlocked' | 'reviewFailed', object?]> = [
    ['clean evidence', APPROVED, 'done'],
    ['a clean verdict that quotes a blocker', { ...APPROVED, reviewerOutput: 'All checks now pass. The old report said “blocked”.' }, 'done'],
    ['readiness with findings', READY_WITH_FINDINGS, 'passedWithFindings'],
    ['a blocking assessment', BLOCKED, 'reviewBlocked'],
    ['no output', undefined, 'reviewFailed', invalid],
    ['an unknown verdict', { ...APPROVED, verdict: 'ok' }, 'reviewFailed', { name: 'UnknownReviewVerdict' }],
  ];
  it.each(cases)('settles on %s', async (_label, output, stateId, error) => {
    const host = await harness();
    host.step(() => void host.work('c.txt'), DIRECT);
    const child = settled(output);
    const before = JSON.stringify(child);
    host.children.push(child);
    const result = await host.say('Fix it.');
    expect(result).toMatchObject({
      outcome: 'terminal',
      terminal: { stateId, kind: stateId === 'done' || stateId === 'passedWithFindings' ? 'success' : 'failure' },
    });
    const lastCodeCommit = host.head();
    const returned = (result as { output: any }).output;
    if (error !== undefined) {
      expect(returned).toEqual({ status: 'review-failed', lastCodeCommit, error: { ...error, message: expect.any(String) } });
    } else {
      const assessment = output as unknown as typeof APPROVED;
      expect(returned).toEqual({
        done: { status: 'complete', lastCodeCommit, finalEvaluatedRevision: assessment.evaluatedRevision, allReviewsPassed: true },
        passedWithFindings: {
          status: 'ready-with-findings', lastCodeCommit,
          finalEvaluatedRevision: assessment.evaluatedRevision, reviewerOutput: assessment.reviewerOutput,
        },
        reviewBlocked: { status: 'review-blocked', lastCodeCommit, assessment },
      }[stateId as 'done' | 'passedWithFindings' | 'reviewBlocked']);
    }
    expect(JSON.stringify(child)).toBe(before);
    // delivered-runs-6: each success is a delivery of its own meaning.
    expect(host.milestones()).toEqual(stateId === 'done' || stateId === 'passedWithFindings'
      ? delivered(stateId, (output as unknown as typeof APPROVED).evaluatedRevision) : []);
  });

  it.each([
    ['an error', { status: 'error', error: { name: 'ReviewError', message: 'Reviewer unavailable.' } }, { name: 'ReviewError', message: 'Reviewer unavailable.' }],
    ['an abort', { status: 'aborted' }, { name: 'ReviewAborted', message: 'Playbook review was aborted.' }],
    ['a failure terminal', { terminal: { stateId: 'stopped', kind: 'failure', description: 'The scope could not be assessed.' } }, { name: 'ReviewFailed' }],
  ])('ends unfinished on %s of REVIEW and keeps the checked commit', async (_label, child, error) => {
    const host = await harness();
    host.step(() => void host.work('c.txt'), DIRECT);
    host.children.push(settled(undefined, child));
    expect(await host.say('Fix it.')).toMatchObject({
      outcome: 'terminal',
      terminal: { stateId: 'reviewFailed', kind: 'failure' },
      output: { status: 'review-failed', lastCodeCommit: host.head(), error },
    });
    expect(host.milestones()).toEqual([]);
  });

  it('parks on a failure of the control plane; only the phase is offered again', async () => {
    const host = await harness();
    host.step(() => void host.work('c.txt'), DIRECT);
    host.children.push(new Error('The host lost the child.'));
    await expect(host.say('Fix it.')).rejects.toThrow('The host lost the child.');
    expect(host.runtime.describe!()).toMatchObject({
      state: { stateId: 'failed' }, lastError: { message: 'The host lost the child.' },
    });
    await host.restart();
    expect(host.offered()).toEqual([`jump:${FIRST}`]);
    const committed = host.head();
    host.step('It is all committed already.', DIRECT);
    host.approve();
    expectComplete(await host.act(`jump:${FIRST}`), committed);
  });

  // playbook-runtime-46
  it('is saved while it waits behind REVIEW and takes the result in another process', async () => {
    const host = await harness();
    host.step(() => void host.work('c.txt'), DIRECT);
    host.children.push({ state: 'suspended', childSessionId: 'review-suspended' });
    const suspended = await host.say('Fix it.');
    if (suspended.outcome !== 'suspended') throw new Error('Expected a suspended REVIEW');
    expect(suspended.state.stateId).toBe(REVIEW);
    const lastCodeCommit = host.head();
    const saved = await host.restart();
    expect(saved.suspendedCall).toMatchObject({
      callId: suspended.pendingCall.callId, playbookId: 'review', childSessionId: 'review-suspended',
      text: host.childRequests[0]!.text,
    });
    expect(host.runtime.exportSnapshot!()).toMatchObject({
      state: saved.state, sequences: saved.sequences, suspendedCall: saved.suspendedCall,
    });
    const evaluatedRevision = host.work('review-fix.txt');
    expectComplete(await host.runtime.resumePlaybookCall({
      callId: suspended.pendingCall.callId,
      result: { status: 'ok', playbookId: 'review', childSessionId: 'review-suspended', output: { ...APPROVED, evaluatedRevision } },
      signal: new AbortController().signal,
    }), lastCodeCommit, evaluatedRevision);
    expect(host.playerCalls).toHaveLength(1);
    expect(host.childRequests).toHaveLength(1);
    expect(host.traces('session.started')).toHaveLength(1);
    expect(host.traces('playbook.call.started')).toHaveLength(1);
    const [finished] = host.traces('playbook.call.finished');
    expect(finished).toMatchObject({
      callId: saved.suspendedCall!.callId,
      turnId: saved.suspendedCall!.turnId,
      sequence: saved.sequences.trace + 1,
    });
    expect(host.traces('fsm.transition').at(-1).sequence).toBeGreaterThan(finished.sequence);
  });

  // delivered-runs-6: the milestone names the commit REVIEW judged last.
  it.each(['done', 'passedWithFindings'] as const)('runs the compiled REVIEW as its child to %s, with a fix that REVIEW commits', async (ending) => {
    const host = await harness();
    host.write('base.txt', 'boss\n');
    let mine = '';
    host.step(() => { mine = host.work('c.txt'); }, DIRECT);
    host.children.push(async (request, signal) => {
      const replies = [
        ['reviewer', () => 'F1: c.txt has no test.', { guard: 'hasFindings' }],
        ['coder', () => { host.work('c.test.txt'); return 'Fixed F1.'; }, { guard: 'committed' }],
        ...(ending === 'done' ? [
          ['reviewer', () => 'No findings remain.', { guard: 'noFindings' }],
        ] as const : [
          ['reviewer', () => 'F2: the test has no name.', { guard: 'hasFindings' }],
          ['coder', () => 'F2 waits: it blocks nothing.', { guard: 'rejectedAll' }],
          ['reviewer', () => 'F2 remains. It blocks nothing.', { guard: 'readyWithFindings' }],
        ] as const),
      ] as const;
      let call = 0;
      const unexpected = async () => { throw new Error('unexpected call'); };
      const review = reviewPlaybookRegistryEntry.createRuntime(
        reviewPlaybookRegistryEntry.validateOptions({}) as never,
      );
      await review.init({
        ...host.session,
        sessionId: '60000000-0000-4000-8000-000000000001',
        playbookId: 'review',
        parentSessionId: host.session.sessionId,
        parentCallId: request.callId,
        depth: 1,
        roleBindings: {
          coder: { playerId: 'dev.coder', promptIdentity: 'GPT-5.6 Sol' },
          reviewer: { playerId: 'dev.reviewer', promptIdentity: 'Claude Fable 5' },
        },
        ports: {
          callCaptain: unexpected,
          callPlaybook: unexpected,
          async callPlayer(playerId, prompt) {
            expect(playerId).toBe(replies[call]![0]);
            expect(prompt).toContain(`> > Review scope: all requested work, including the commits after `);
            return { status: 'ok', finalText: replies[call]![1]() };
          },
          async callJudge() {
            return JSON.stringify(replies[call++]![2]);
          },
          async emitStatus() {},
          async emitTelemetry() {},
        },
      });
      const run = await review.handleBossInput({ text: request.text, signal });
      await review.dispose();
      if (run.outcome !== 'terminal') throw new Error(`REVIEW is ${run.outcome}`);
      return settled(run.output, { terminal: run.terminal });
    });
    const result = await host.say('Add c.');
    if (ending === 'done') expectComplete(result, mine, host.head());
    else expect(result).toMatchObject({
      terminal: { stateId: ending, kind: 'success' },
      output: { lastCodeCommit: mine, finalEvaluatedRevision: host.head(), reviewerOutput: 'F2 remains. It blocks nothing.' },
    });
    expect(host.head()).not.toBe(mine);
    expect(host.milestones()).toEqual(delivered(ending, host.head()));
    expect(git(host.repo, 'status', '--porcelain')).toBe('M base.txt');
  });
});

describe('CODE after a failure or a stop', () => {
  // playbook-runtime-53
  it('shows its failure, discriminates receipts and replays a key without work', async () => {
    const host = await harness();
    const down = (error: string): PlayerResult => ({ status: 'error', error });
    host.players.push(down('coder is down'), down('coder is down again'));
    host.step('Which folder?', QUESTION);
    expect((await host.say('Add a button.')).outcome).toBe('failed');

    const view = host.runtime.describe!();
    expect(view.state.stateId).toBe('failed');
    expect(view.stateDescription).toBe('The run stopped on a failure that Boss can recover from.');
    expect(view.lastError).toMatchObject({ name: 'Error', message: 'coder is down' });
    // No IR yet: neither a later phase nor any context to show.
    expect(view.context).toBeUndefined();
    expect(view.actions.map(({ id }) => id)).toEqual(['retry:step', `jump:${FIRST}`]);
    expect(view.actions[0]!.label).toContain('Coder carries out the first phase of the coding request.');

    const apply = (key: string) =>
      host.runtime.apply!({ actionId: 'retry:step', key, signal: new AbortController().signal });
    expect(await apply('k1')).toMatchObject({ disposition: 'failed', error: { message: 'coder is down again' } });
    const executed = await apply('k2');
    expect(executed).toMatchObject({
      disposition: 'executed', run: { outcome: 'quiescent', state: { stateId: 'awaitBossReply' } },
    });
    const machine = host.runtime.exportSnapshot!()!.machine;
    expect(await apply('k3')).toEqual({
      disposition: 'rejected', reason: 'action "retry:step" is not currently advertised',
    });
    expect(host.runtime.exportSnapshot!()!.machine).toEqual(machine);
    expect(await apply('k2')).toEqual(executed);
    expect(host.playerCalls).toHaveLength(3);
    expect(host.traces('apply.finished').map(({ payload }) => payload.disposition)).toEqual([
      'failed', 'executed', 'rejected',
    ]);
    // Each retry repeats the interrupted step alone.
    expect(host.ran()).toEqual([[SETUP, 0], [OBSERVE, 0]]);
  });

  // playbook-runtime-98, DR-063: the machine keeps a JSON-safe record in
  // place of what was thrown, and every surface still carries the cause.
  it.each([
    ['a rejected Coder port', () => { throw new Error('coder is down'); }],
    ['a Coder result that is not ok', { status: 'error', error: 'coder is down' } as const],
  ])('publishes %s as `player-failed` with the role and its player', async (_label, player) => {
    const host = await harness();
    host.players.push(player);
    const settledRun = await host.say('Fix it.').then((result) => ({ result }), (rejection) => ({ rejection }));
    const cause = {
      code: 'player-failed',
      evidence: { roleId: 'coder', playerId: 'dev.coder', error: { name: 'Error', message: 'coder is down' } },
    };
    expect(settledRun).toMatchObject(typeof player === 'function'
      ? { rejection: { message: 'coder is down' } }
      : { result: { outcome: 'failed', error: { cause } } });
    const status = host.statuses.find(({ message }) => message.startsWith('◆ workflow failed'));
    expect(status).toMatchObject({ data: { lastError: { cause } } });
    const saved = await host.restart();
    expect(saved.machine).toMatchObject({ context: { lastError: { cause } } });
    expect(host.runtime.describe!().lastError).toMatchObject({ message: 'coder is down', cause });

    host.step(() => void host.work('c.txt'), DIRECT);
    host.approve();
    expectComplete(await host.act('retry'), host.head());
  });

  it('sends a failed correction again with the same reason', async () => {
    const host = await harness();
    host.step(() => host.write('c.txt'), DIRECT);
    host.players.push({ status: 'error', error: 'coder is down' });
    await host.say('Fix it.');
    await host.restart();
    host.step((prompt) => {
      expect(prompt).toContain('Left uncommitted: c.txt');
      host.work('c.txt');
    }, REPLIED);
    host.approve();
    expectComplete(await host.act('retry'), host.head());
  });

  it('is stopped while Coder works and goes on with the same phase', async () => {
    const host = await harness();
    const stop = new AbortController();
    host.players.push((_prompt, signal) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve({ status: 'aborted' }));
      stop.abort();
    }));
    expect((await host.say('Fix it.', stop.signal)).outcome).toBe('aborted');
    await host.restart();
    host.step(() => void host.work('c.txt'), DIRECT);
    host.approve();
    expectComplete(await host.act('retry'), host.head());
    expect(host.ran().filter(([stateId]) => stateId === OBSERVE)).toHaveLength(1);
  });

  it('takes a stop in REVIEW as its abort, which leaves the run unfinished', async () => {
    const host = await harness();
    const stop = new AbortController();
    host.step(() => void host.work('c.txt'), DIRECT);
    host.children.push((_request, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      stop.abort();
    }));
    expect(await host.say('Fix it.', stop.signal)).toMatchObject({
      terminal: { stateId: 'reviewFailed', kind: 'failure' }, output: { lastCodeCommit: host.head() },
    });
  });
});

describe('CODE on a repair of CI', () => {
  it('repairs CI in one resumed direct phase and relays the completed IR verification to REVIEW', async () => {
    const host = await harness();
    host.judges.push(QUESTION, BOSS_REPLY, DIRECT);
    const { repo } = host;
    const originalIr = 'specs/intents/017-retry-policy.md';
    const originalChecks = ['retry-limit', 'backoff'];
    const originalIrText = [
      '# IR-017: Configure retries',
      '## Status', 'Completed.',
      '## Tasks', '1. [x] Configure application retries.',
      '## Verification', ...originalChecks.map((check) => `- Run \`node verify.cjs ${check}\`.`),
    ].join('\n\n');
    const runCheck = async (cwd: string, check: string) => {
      const { stdout } = await execFileAsync(process.execPath, ['verify.cjs', check], { cwd });
      return `node verify.cjs ${check} passed (${stdout.trim()})`;
    };
    const branch = 'delivery/retry-policy';
    git(repo, 'switch', '--quiet', '-c', branch);
    await mkdir(join(repo, 'specs/intents'), { recursive: true });
    await writeFile(join(repo, originalIr), originalIrText);
    await writeFile(join(repo, 'retry.json'), '{"retries":1,"backoffMs":100}');
    await writeFile(join(repo, 'verify.cjs'), [
      "const assert = require('node:assert/strict');",
      "const { retries, backoffMs } = require('./retry.json');",
      'const checks = {',
      "  'retry-limit': () => assert(Number.isInteger(retries) && retries > 0),",
      '  backoff: () => assert(backoffMs >= 100),',
      "  'offline-ci': () => assert(retries >= 2, 'offline CI requires two attempts'),",
      '};',
      'checks[process.argv[2]]();',
      'console.log(`${retries} retries, ${backoffMs} ms backoff`);',
    ].join('\n'));
    const originalResults = await Promise.all(originalChecks.map((check) => runCheck(repo, check)));
    git(repo, 'add', originalIr, 'retry.json', 'verify.cjs');
    git(repo, 'commit', '-qm', 'Implement completed IR-017', '-m', originalResults.join('\n'));
    const publishedHead = git(repo, 'rev-parse', 'HEAD');

    await writeFile(join(repo, 'boss-notes.txt'), 'staged owner notes\n');
    git(repo, 'add', 'boss-notes.txt');
    await writeFile(join(repo, 'local-ide.txt'), 'untracked IDE settings\n');
    const unrelatedStatus = git(repo, 'status', '--porcelain=v1');
    const stagedDiff = git(repo, 'diff', '--cached', '--binary');
    const bossSettings = '{"retries":1,"backoffMs":200}';
    await writeFile(join(repo, 'retry.json'), bossSettings);
    const parkedStatus = git(repo, 'status', '--porcelain=v1');

    const request = [
      `Repair PR #17 on ${branch} at its published head ${publishedHead}.`,
      'Offline CI fails because retry.json allows only one attempt. Fix that cause directly.',
      'Confirm the pinned checkout before editing and again after a suspension.',
      `The original evaluated revision is ${publishedHead}. IR-017 (${originalIr}) is complete.`,
      'Carry forward these original Verification checks and record their new results.',
      ...originalResults,
    ].join('\n');
    const question = 'Should I include your local backoff adjustment in retry.json with the retry fix, ' +
      'or leave retry.json untouched and use a CI-only retry override?';
    const answer = 'Include my backoff adjustment in the retry.json repair.';
    const irReference = `Verification from completed IR-017 (${originalIr}).`;
    const reproducedFailure = `node verify.cjs offline-ci failed at ${publishedHead} (exit 1).`;
    const repairedSettings = '{"retries":2,"backoffMs":200}';
    const repairChecks = [...originalChecks, 'offline-ci'];
    const repairResults = repairChecks.map((check) =>
      `node verify.cjs ${check} passed (2 retries, 200 ms backoff)`,
    );
    host.players.push({
      status: 'ok', finalText: question, resumeToken: 'retry-repair',
    });
    host.players.push(async () => {
      expect(git(repo, 'branch', '--show-current')).toBe(branch);
      expect(git(repo, 'rev-parse', 'HEAD')).toBe(publishedHead);
      expect(await readFile(join(repo, 'retry.json'), 'utf8')).toBe(bossSettings);
      const inputs = await mkdtemp(join(tmpdir(), 'code-repair-checks-'));
      scratch.push(inputs);
      await writeFile(join(inputs, 'verify.cjs'), git(repo, 'show', 'HEAD:verify.cjs'));
      await writeFile(join(inputs, 'retry.json'), git(repo, 'show', 'HEAD:retry.json'));
      await expect(runCheck(inputs, 'offline-ci')).rejects.toMatchObject({
        code: 1, stderr: expect.stringContaining('offline CI requires two attempts'),
      });
      const settings = JSON.parse(await readFile(join(repo, 'retry.json'), 'utf8'));
      await writeFile(join(repo, 'retry.json'), JSON.stringify({ ...settings, retries: 2 }));
      git(repo, 'add', 'retry.json');
      await writeFile(join(inputs, 'retry.json'), git(repo, 'show', ':retry.json'));
      const results = await Promise.all(repairChecks.map((check) => runCheck(inputs, check)));
      expect(results).toEqual(repairResults);
      const verification = [irReference, reproducedFailure, ...results];
      git(repo, 'commit', '--quiet', '--only',
        '-m', 'Fix offline CI and carry the approved backoff in retry.json',
        '-m', verification.join('\n'), '--', 'retry.json');
      const head = git(repo, 'rev-parse', 'HEAD');
      for (const path of ['verify.cjs', 'retry.json']) {
        expect(git(repo, 'show', `${head}:${path}`)).toBe(await readFile(join(inputs, path), 'utf8'));
      }
      host.approve();
      return {
        status: 'ok',
        resumeToken: 'retry-repair-done',
        finalText: ['Repaired offline CI in one commit and included the approved retry.json backoff.', ...verification].join('\n'),
      };
    });

    const parked = await host.say(request);
    expect(parked).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
    expect(host.questions()).toEqual([question]);
    expect(host.playerCalls).toHaveLength(1);
    const firstPrompt = host.playerCalls[0]?.prompt;
    expect(firstPrompt).toContain('ask one question naming the affected paths and the alternatives before acting on them');
    expect(firstPrompt).toContain('also run every required check supplied in the request and retain any supplied IR reference');
    for (const line of [
      ...request.split('\n'),
    ]) {
      expect(firstPrompt).toContain(line);
    }
    expect(await readFile(join(repo, 'retry.json'), 'utf8')).toBe(bossSettings);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(publishedHead);
    expect(git(repo, 'status', '--porcelain=v1')).toBe(parkedStatus);
    expect(host.childRequests).toEqual([]);

    const completed = await host.say(answer);
    const head = git(repo, 'rev-parse', 'HEAD');
    expect(completed).toMatchObject({
      outcome: 'terminal',
      output: {
        status: 'complete', lastCodeCommit: head, finalEvaluatedRevision: head, allReviewsPassed: true,
      },
    });
    expect(host.playerCalls.map(({ resume }) => resume)).toEqual([false, 'retry-repair']);
    expect(host.playerCalls[1]?.prompt).toContain(`Boss ⟶\n${answer}`);
    expect(host.accepted()).toEqual(['needsBossReply', 'directImplementation']);
    expect(git(repo, 'rev-parse', 'HEAD^')).toBe(publishedHead);
    expect(git(repo, 'diff', '--name-only', publishedHead, head)).toBe('retry.json');
    expect(git(repo, 'show', 'HEAD:retry.json')).toBe(repairedSettings);
    expect(await readFile(join(repo, originalIr), 'utf8')).toBe(originalIrText);
    expect(git(repo, 'status', '--porcelain=v1')).toBe(unrelatedStatus);
    expect(git(repo, 'diff', '--cached', '--binary')).toBe(stagedDiff);
    expect(await readFile(join(repo, 'local-ide.txt'), 'utf8')).toBe('untracked IDE settings\n');

    expect(host.childRequests).toHaveLength(1);
    const review = host.childRequests[0];
    expect(review?.playbookId).toBe('review');
    expect(review?.text).toContain(scopeLine(publishedHead, head));
    expect(review?.text).toContain('> Coder output: Repaired offline CI in one commit');
    const message = git(repo, 'show', '-s', '--format=%B', head);
    for (const line of [irReference, reproducedFailure, ...repairResults]) {
      expect(message).toContain(line);
      expect(review?.text).toContain(`> ${line}`);
    }
  });
});
