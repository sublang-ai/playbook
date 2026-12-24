// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// playbook-captain-107 / playbook-cli-122: what `playbook run
// --require-success` exits with and prints for every row of DR-129's rule.
// The CLI, store, lease, shell, compiled Captain and shared runtime are real;
// only the providers and the synthetic workflows are scripted.

import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import { beforeEach, describe, expect, it } from 'vitest';
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime } from '../../../src/xstate-runtime.js';
import codeEntry from '../../code/playbooks/code/code.playbook/code.registry.js';
import { runPlaybookCli } from './bin/playbook.js';
import { installRetainedGenerationsForLaunch, restoreInterruptedProgress } from './bin/run.js';
import { _internal } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
import {
  closeId,
  closeLabel,
  createDeliveredCloseFixture,
  deliveredStopInput,
} from './test-support/delivered-close.js';

type Result = 'succeeded' | 'waiting' | 'not-succeeded';
const EXITS: Record<Result, number> = { succeeded: 0, waiting: 3, 'not-succeeded': 4 };
const reply = 'The fixture reported where the work stands.';

const meta = (stateId: string, more = {}) => ({ playbook: { stateId, description: `Fixture ${stateId}`, ...more } });
const pick = (guard: string) => ({ event }: any) => event.output.guard === guard;
const COMPAT = { artifactSchema: 3, runtimeAbi: 1 } as const;

function registryEntry(id: string, factory: any, roles: string[]) {
  return {
    id, command: id, intent: `Run the ${id} fixture`, artifactSchema: 3,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: roles, concurrentRoleSets: [], validateOptions: () => ({}),
    createRuntime: (configuredOptions: unknown, hostCapabilities: unknown) =>
      factory({ configuredOptions, hostCapabilities }),
  };
}

/** One player step whose judged outcome picks the final state or the wait. */
const flowFactory = createXStatePlaybookRuntime(createMachine({
  initial: 'ready',
  context: { task: '' } as any,
  states: {
    ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: { target: 'work', actions: assign({ task: ({ event }: any) => event.text }) } } },
    work: {
      meta: meta('work', { role: 'worker' }),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }: any) => ({
          stateId: 'work', sourceItem: 'FLOW-1', role: 'worker', prompt: `work: ${context.task}`,
          ...(context.bossReply ? { bossReply: context.bossReply, pendingBossQuestion: context.pendingBossQuestion } : {}),
          result: {
            finished: 'The work is committed.', refused: 'The work cannot be done.', undeclared: 'The work ended.',
            needsBossReply: 'Ask Boss. Output shall include `question: <question>`.',
          },
        }),
        onDone: [
          { guard: pick('finished'), target: 'done' },
          { guard: pick('refused'), target: 'stopped' },
          { guard: pick('undeclared'), target: 'ended' },
          {
            target: 'awaitBossReply',
            actions: assign({ pendingBossQuestion: ({ event }: any) => ({
              questionId: 'q-1', resumeStateId: 'work', sourceItem: 'FLOW-1',
              asker: { kind: 'role', roleId: 'worker' }, question: event.output.question,
            }) }),
          },
        ],
        onError: 'failed',
      },
    },
    awaitBossReply: { meta: meta('awaitBossReply'), tags: ['playbook.parked'], on: { BOSS_REPLY: { target: 'work', actions: assign({ bossReply: ({ event }: any) => event.answer }) } } },
    failed: { meta: meta('failed'), tags: ['playbook.parked'], on: { START: 'work' } },
    done: { meta: meta('done', { terminal: 'success' }), type: 'final' },
    stopped: { meta: meta('stopped', { terminal: 'failure' }), type: 'final' },
    ended: { meta: meta('ended'), type: 'final' },
  },
}) as any, {
  label: 'flow', compat: COMPAT, snapshotOptions: () => ({}), unfinishedFinalStateIds: [],
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: { work: { role: 'worker', label: 'Fixture work' } },
  outcomeAuthority: { governedPlayerStates: { work: {
    finished: { fields: {}, repositoryDisposition: 'one-descendant-commit' },
    refused: { fields: {}, repositoryDisposition: 'unchanged' },
    undeclared: { fields: {}, repositoryDisposition: 'unchanged' },
    needsBossReply: { fields: { question: 'presentation' }, repositoryDisposition: 'unchanged' },
  } } },
} as any);
const flowEntry = registryEntry('flow', flowFactory, ['worker']);
/** The same step, counted by a policy that cannot state its counts. */
const countedEntry = {
  ...registryEntry('counted', flowFactory, ['worker']),
  summaryPolicy: {
    copyPasteGuardNames: [], stateCountLabels: { work: 'work round' },
    savedCountsLine: () => { throw new Error('the fixture cannot state its counts'); },
  },
};

/** A caller that finishes in success however its child ended, unless its task says otherwise. */
const outerFactory = createXStatePlaybookRuntime(createMachine({
  initial: 'ready',
  context: { task: '' } as any,
  states: {
    ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: { target: 'child', actions: assign({ task: ({ event }: any) => event.text }) } } },
    child: {
      meta: meta('child'), tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }: any) => ({ stateId: 'child', sourceItem: 'OUTER-1', playbookId: context.task.includes('stuck-child') ? 'stuckflow' : 'flow', text: context.task }),
        onDone: [
          { guard: ({ context }: any) => context.task.includes('then-stop'), target: 'stopped' },
          { guard: ({ context }: any) => context.task.includes('then-wait'), target: 'waiting' },
          { target: 'done' },
        ],
        onError: 'done',
      },
    },
    waiting: { meta: meta('waiting'), tags: ['playbook.parked'], on: { START: 'child' } },
    done: { meta: meta('done', { terminal: 'success' }), type: 'final' },
    stopped: { meta: meta('stopped', { terminal: 'failure' }), type: 'final' },
  },
}) as any, {
  label: 'outer', compat: COMPAT, snapshotOptions: () => ({}), unfinishedFinalStateIds: [],
  entryEvent: { type: 'START', textField: 'text' }, roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
} as any);
const outerEntry = registryEntry('outer', outerFactory, []);
/** The same caller, refusing what its child reports as delivered. */
const strictEntry = registryEntry('strict', Object.assign((options: any) => ({
  ...(outerFactory as any)(options),
  acceptChildDelivery: () => { throw new Error('the fixture refuses the delivery'); },
}), { compat: COMPAT }), []);
/** What a fixture that cannot do its work rejects with; a rejection may carry no value at all. */
const rejection: { value: unknown } = { value: undefined };
beforeEach(() => { rejection.value = new Error('the fixture cannot do that'); });
const valueless = [['nothing', undefined], ['false', false]] as const;
/** The same caller, and the same player step, whose run cannot be closed. */
const unclosable = (factory: any) => Object.assign((options: any) => {
  const runtime = factory(options);
  return { ...runtime, dispose: async () => { await runtime.dispose(); throw rejection.value; } };
}, { compat: COMPAT });
/** The same player step, whose run rejects the words that ask it to. */
const mutinousEntry = registryEntry('mutinous', Object.assign((options: any) => {
  const runtime = (flowFactory as any)(options);
  return { ...runtime, handleBossInput: async (input: any) => {
    if (input.text.includes('please-reject')) throw rejection.value;
    return runtime.handleBossInput(input);
  } };
}, { compat: COMPAT }), ['worker']);
const stuckEntry = registryEntry('stuck', unclosable(outerFactory), []);
const stuckFlowEntry = registryEntry('stuckflow', unclosable(flowFactory), ['worker']);

const codeModule = '@sublang/playbook/code/registry';
const loadModule = async (specifier: string) => {
  const entries: Record<string, unknown> = { 'mod://flow': flowEntry, 'mod://counted': countedEntry, 'mod://outer': outerEntry, 'mod://strict': strictEntry, 'mod://stuck': stuckEntry, 'mod://stuckflow': stuckFlowEntry, 'mod://mutinous': mutinousEntry, [codeModule]: codeEntry };
  if (!(specifier in entries)) throw new Error(`no module ${specifier}`);
  return { default: entries[specifier] };
};

const writer = () => {
  const chunks: string[] = [];
  return { write: (chunk: string) => { chunks.push(String(chunk)); return true; }, text: () => chunks.join('') };
};

type LaunchArgs = Parameters<typeof installRetainedGenerationsForLaunch>[0];
/**
 * Read the shell's own result around every settlement export of a CLI turn,
 * optionally selecting one advertised shell control first, as a host would.
 */
function watchedShell(control?: { actionId: string; text: string }) {
  const results: unknown[] = [];
  const settlements: unknown[] = [];
  return {
    results, settlements,
    async installRetainedGenerationsForLaunch(args: LaunchArgs) {
      await installRetainedGenerationsForLaunch(args);
      const { shell } = args;
      if (control) expect(shell.submitShellAction!(control.actionId)).toBe(control.text);
      const exportSettlement = shell.exportSettlement.bind(shell);
      results.push(shell.describeTurnResult!());
      shell.exportSettlement = () => {
        const settlement = exportSettlement();
        settlements.push(settlement);
        results.push(shell.describeTurnResult!());
        exportSettlement();
        results.push(shell.describeTurnResult!());
        if (settlement) expect(settlement).not.toHaveProperty('result');
        return settlement;
      };
    },
  };
}

/** What the player does with the last fixture task it was given. */
type Task = 'finish' | 'refuse' | 'end' | 'ask' | 'break' | 'abort' | 'rewrite';

async function fixture(run: (box: Awaited<ReturnType<typeof open>>) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-require-success-'));
  try { await run(await open(dir)); } finally { await rm(dir, { recursive: true, force: true }); }
}

async function open(dir: string) {
  const cwd = join(dir, 'repository');
  await mkdir(cwd);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  git('init', '-q');
  await writeFile(join(cwd, 'tracked.txt'), 'baseline\n');
  git('add', 'tracked.txt');
  git('commit', '-qm', 'baseline');
  const configPath = join(dir, 'playbook.config.yaml');
  await writeFile(configPath, [
    'captain: { adapter: claude, model: fixture }',
    'players:', '  worker: { adapter: claude, model: fixture }',
    'playbooks:',
    ...['flow', 'counted', 'stuckflow', 'mutinous'].map((id) => `  ${id}: { from: "mod://${id}", roles: { worker: worker } }`),
    ...['outer', 'strict', 'stuck'].map((id) => `  ${id}: { from: "mod://${id}", roles: {} }`),
    `  code: { from: "${codeModule}", roles: { coder: worker } }`,
    '',
  ].join('\n'));
  const sessionsDir = join(dir, 'sessions');

  const script = {
    decision: { action: 'respond', text: reply } as Record<string, unknown> | string,
    onDecision: async () => {},
    onPlayer: async () => {},
    onClosing: async () => {},
    questionId: 'q-1',
    /** Answer the player's question from the task Boss already gave. */
    automatic: false,
    commits: 0,
  };
  let task: Task = 'finish';
  let answered = false;
  class Adapter {
    readonly agent = 'claude-code';
    async isAvailable() { return true; }
    async *run(prompt: string) {
      const done = (payload: object) => createEvent('done', this.agent, {
        status: 'success', resumeToken: 'fixture', usage: { toolUses: 0 }, durationMs: 1, ...payload,
      } as any, 'fixture');
      if (prompt.includes('Check whether existing instructions already answer')) {
        answered = script.automatic;
        yield done({ result: JSON.stringify({ instructionIndex: answered ? 0 : null }) });
      } else if (prompt.startsWith(_internal.INVESTIGATION_INSTRUCTION[0]!)) {
        yield done({ result: '' });
      } else if (prompt.includes('Classify the following Boss message')) {
        yield done({ result: JSON.stringify({ type: 'BOSS_REPLY', questionId: script.questionId }) });
      } else if (prompt.includes('Select exactly one action from the closed set')) {
        await script.onDecision();
        yield done({ result: typeof script.decision === 'string' ? script.decision : JSON.stringify(script.decision) });
      } else if (prompt.includes('Boss issued a registered command that produces no action')) {
        yield done({ result: reply });
      } else if (prompt.includes('You are Captain preparing an interrupted playbook')) {
        yield done({ result: '{"status":"blocked","summary":"This fixture requires Boss input."}' });
      } else if (prompt.includes('An action just settled')) {
        await script.onClosing();
        yield done({ result: reply });
      } else if (prompt.includes('This is hidden control work.')) {
        const guards = { finish: 'finished', refuse: 'refused', end: 'undeclared', ask: 'needsBossReply' } as Record<string, string>;
        yield done({ result: JSON.stringify({ guard: guards[task] }) });
      } else {
        // Boss's answer where the call carries one, else the task itself.
        const words = [...prompt.matchAll(/please-(\w+)/g)].map(([, word]) => word as Task);
        task = answered ? 'finish' : words.find((word) => word !== 'ask') ?? 'ask';
        await script.onPlayer();
        if (task === 'finish') {
          await writeFile(join(cwd, 'tracked.txt'), `work ${++script.commits}\n`);
          git('commit', '-qam', 'work');
        }
        if (task === 'rewrite') git('commit', '-q', '--amend', '--allow-empty', '-m', 'rewritten');
        if (task === 'break' || task === 'rewrite') yield done({ status: 'error', error: 'the fixture player broke' });
        else if (task === 'abort') yield done({ status: 'interrupted' });
        else yield done({ result: task === 'ask' ? 'Which database should I use?' : 'The fixture step is over.' });
      }
    }
  }
  const options = {
    userConfigPath: configPath, cwd, sessionsDir, loadModule,
    env: { ANTHROPIC_API_KEY: 'fixture' },
    adapterImports: { claude: async () => Adapter },
    getAgentRuntimeReadiness: async () => [],
    spawn: () => { throw new Error('a headless run must not spawn tmux-play'); },
  } as any;
  const cli = async (argv: string[], extra: object = {}) => {
    const stdout = writer(), stderr = writer();
    const ran = await runPlaybookCli({ ...options, stdout, stderr, argv: ['run', ...argv], ...extra });
    return { code: ran.code as number, stdout: stdout.text(), stderr: stderr.text() };
  };
  /** One settled `--json` turn, on the exit and object its mode requires. */
  const turn = async (required: boolean, argv: string[], result: Result, extra: object = {}, control?: { actionId: string; text: string }) => {
    const { results, settlements: _settlements, ...watch } = watchedShell(control);
    const ran = await cli([...(required ? ['--require-success'] : []), '--json', ...argv], { ...watch, ...extra });
    const label = `${argv.join(' ')}\n${ran.stdout}${ran.stderr}`;
    const printed = JSON.parse(ran.stdout || '{}');
    expect([ran.code, printed.result], label).toEqual(required ? [EXITS[result], result] : [0, undefined]);
    expect(Object.keys(printed), label).toEqual(['sessionId', 'reply', ...(required ? ['result'] : [])]);
    expect(ran.stdout, label).toBe(`${JSON.stringify(printed)}\n`);
    expect(printed.reply.trim(), label).not.toBe('');
    // The shell reads the same result either way: none before the turn's
    // first settlement export, then one that later exports leave alone.
    expect(results[0], label).toBeUndefined();
    expect(results.length, label).toBeGreaterThan(2);
    expect(new Set(results.slice(1)), label).toEqual(new Set([result]));
    return printed as { sessionId: string; reply: string };
  };
  /**
   * Run a turn and keep the store as a killed process would have left it at
   * the point `mark` is called: the same bytes, without the dead lease.
   */
  const interrupted = async (argv: string[], arrange: (mark: () => Promise<void>) => object | void) => {
    const image = join(dir, 'interrupted');
    const mark = async () => {
      if ((await readdir(dir)).includes('interrupted')) return;
      await cp(sessionsDir, image, { recursive: true, filter: (path) => !/\.lock($|\.)/.test(path) });
    };
    const extra = arrange(mark) ?? {};
    const ran = await cli(argv, extra);
    expect(await readdir(dir), ran.stderr).toContain('interrupted');
    const [record] = (await createSessionStore({ sessionsDir: image }).listSummaries()).sessions;
    return { sessionsDir: image, sessionId: record!.sessionId, code: ran.code };
  };
  /** Observe, and optionally replace, each durable progress write. */
  const observeProgress = (handle: (change: any, save: (change: any) => Promise<void>) => Promise<void>) => {
    const store = createSessionStore({ sessionsDir });
    return { sessionStore: { ...store, async acquire(id: string) {
      const lease = await store.acquire(id);
      return { ...lease, recordProgress: (change: any) => handle(change, (value) => lease.recordProgress(value)) };
    } } };
  };
  return { sessionsDir, script, cli, turn, interrupted, observeProgress };
}

const read = (sessionsDir: string, sessionId: string) => createSessionStore({ sessionsDir }).read(sessionId);
const modes = [
  { required: true, mode: 'under --require-success' },
  { required: false, mode: 'without the option' },
] as const;

describe.each(modes)('the result of a settled turn $mode', ({ required }) => {
  it.each([
    ['a root that ends at a success terminal', '/flow please-finish', 'succeeded'],
    ['a root that ends at a success terminal and fails to close', '/stuck please-finish', 'not-succeeded'],
    ['a root that ends at a failure terminal', '/flow please-refuse', 'not-succeeded'],
    ['a root that ends at a final state of no kind', '/flow please-end', 'not-succeeded'],
    ['a run parked on a player failure', '/flow please-break', 'not-succeeded'],
    ['a turn whose player reports an abort', '/flow please-abort', 'not-succeeded'],
    ['a turn that leaves an unresolved effect', '/flow please-rewrite', 'not-succeeded'],
    ['a refused start with no run engaged', '/code please-finish', 'not-succeeded'],
    ['talk with no run engaged', 'How does this work?', 'not-succeeded'],
    ['a bare command that starts nothing', '/flow', 'not-succeeded'],
    ['a run waiting for an answer', '/flow please-ask', 'waiting'],
    ['a nested child waiting for an answer', '/outer please-ask', 'waiting'],
    ['a nested child parked on a failure', '/outer please-break', 'not-succeeded'],
    ['a caller that continues after its child succeeds', '/outer please-finish', 'succeeded'],
    ['a caller that continues after its child fails', '/outer please-refuse', 'succeeded'],
    ['a caller that ends at a failure terminal after its child succeeds', '/outer please-finish then-stop', 'not-succeeded'],
    ['a caller that waits after its child succeeds', '/outer please-finish then-wait', 'waiting'],
    ['a caller that ends in success after its child, returning at once, fails to close', '/outer please-finish stuck-child', 'not-succeeded'],
    ['a caller that refuses its child\'s delivery and ends in success', '/strict please-finish', 'not-succeeded'],
  ] as const)('%s', (_name, input, result) => fixture(async ({ turn, sessionsDir }) => {
    const { sessionId } = await turn(required, [input], result);
    const record = await read(sessionsDir, sessionId);
    expect(record.state).toBe('settled');
    if (input.includes('rewrite')) expect(record.unresolvedEffects).toHaveLength(1);
    else expect(record.unresolvedEffects).toEqual([]);
  }));

  it('follows a waiting run through talk, refused actions, its answer, and later talk', () => fixture(async ({ turn, script, sessionsDir }) => {
    const { sessionId } = await turn(required, ['/flow please-ask'], 'waiting');
    const again = ['--session', sessionId];
    await turn(required, [...again, 'Where does it stand?'], 'waiting');
    // No action was chosen, so none failed.
    script.onDecision = async () => { throw new Error('the Captain is unavailable'); };
    await turn(required, [...again, 'Go on.'], 'waiting');
    script.onDecision = async () => {};
    // An action refused while the run still waits is this turn's work: a
    // switch to a playbook that refuses it, a start beside the engaged run,
    // and an answer the runtime does not accept.
    await turn(required, [...again, '/code please-finish'], 'not-succeeded');
    script.decision = { action: 'start', playbookId: 'outer', input: 'please-finish' };
    await turn(required, [...again, 'Start the other one too.'], 'not-succeeded');
    script.decision = { action: 'deliver' };
    script.questionId = 'q-2';
    const unaccepted = await turn(required, [...again, 'please-finish'], 'not-succeeded');
    script.questionId = 'q-1';
    expect((await read(sessionsDir, unaccepted.sessionId)).snapshot.frames).toHaveLength(1);
    expect(script.commits).toBe(0);
    await turn(required, [...again, 'please-finish'], 'succeeded');
    // An earlier turn's success is not this turn's.
    script.decision = { action: 'respond', text: reply };
    await turn(required, ['--continue', 'Thanks. What did it do?'], 'not-succeeded');
  }));

  it('reads an answer that ends the waiting run at a failure terminal, and one whose player aborts', () => fixture(async ({ turn, script }) => {
    for (const answer of ['please-refuse', 'please-abort']) {
      script.decision = { action: 'respond', text: reply };
      const { sessionId } = await turn(required, ['/flow please-ask'], 'waiting');
      script.decision = { action: 'deliver' };
      await turn(required, ['--session', sessionId, answer], 'not-succeeded');
    }
  }));

  it('reads talk about a parked failure, and the dismissal of a waiting run', () => fixture(async ({ turn, script }) => {
    const parked = await turn(required, ['/flow please-break'], 'not-succeeded');
    await turn(required, ['--session', parked.sessionId, 'What happened?'], 'not-succeeded');
    const waiting = await turn(required, ['/flow please-ask'], 'waiting');
    script.decision = { action: 'dismiss' };
    await turn(required, ['--session', waiting.sessionId, 'Stop it.'], 'not-succeeded');
  }));

  it('reads a run that ends in success beside a failed switch, and one whose closing reply fails', () => fixture(async ({ turn, script }) => {
    const { sessionId } = await turn(required, ['/stuck please-finish then-wait'], 'waiting');
    await turn(required, ['--session', sessionId, '/flow please-finish'], 'not-succeeded');
    script.onClosing = async () => { throw new Error('the Captain is unavailable'); };
    const fallback = await turn(required, ['/flow please-finish'], 'succeeded');
    expect(fallback.reply).not.toContain(reply);
  }));

  it('reads a caller that ends in success after its child, returning from a wait, fails to close', () => fixture(async ({ turn, script }) => {
    const { sessionId } = await turn(required, ['/outer please-ask stuck-child'], 'waiting');
    script.decision = { action: 'deliver' };
    await turn(required, ['--session', sessionId, 'please-finish'], 'not-succeeded');
  }));

  describe.each(valueless)('counts a failure that rejects with %s', (_name, value) => {
    beforeEach(() => { rejection.value = value; });

    it('as a run closes, its child returning at once or from a wait too', () => fixture(async ({ turn, script }) => {
      await turn(required, ['/stuck please-finish'], 'not-succeeded');
      await turn(required, ['/outer please-finish stuck-child'], 'not-succeeded');
      const child = await turn(required, ['/outer please-ask stuck-child'], 'waiting');
      script.decision = { action: 'deliver' };
      await turn(required, ['--session', child.sessionId, 'please-finish'], 'not-succeeded');
    }));

    it.each(['please-finish', 'please-ask'])('as a run closes on a switch to one told %s', (next) => fixture(async ({ turn }) => {
      const { sessionId } = await turn(required, ['/stuck please-finish then-wait'], 'waiting');
      await turn(required, ['--session', sessionId, `/flow ${next}`], 'not-succeeded');
    }));

    it('as a new run or one that waits takes Boss\'s words', () => fixture(async ({ turn, script }) => {
      await turn(required, ['/mutinous please-reject'], 'not-succeeded');
      const waiting = await turn(required, ['/mutinous please-ask'], 'waiting');
      script.decision = { action: 'deliver' };
      await turn(required, ['--session', waiting.sessionId, 'please-reject'], 'not-succeeded');
      script.decision = { action: 'respond', text: reply };
      await turn(required, ['--session', waiting.sessionId, 'Where does it stand?'], 'waiting');
    }));
  });

  it.each(['please-ask', 'please-break'])('reads a give-up of a run after %s', (task) => fixture(async ({ turn, sessionsDir }) => {
    const { sessionId } = await turn(required, [`/flow ${task}`], task === 'please-ask' ? 'waiting' : 'not-succeeded');
    await turn(required, ['--session', sessionId, 'Stop /flow'], 'not-succeeded', {}, { actionId: 'give-up', text: 'Stop /flow' });
    expect((await read(sessionsDir, sessionId)).snapshot.mode).toBe('chat');
  }));

  it('reads a stopped run closed as delivered', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'playbook-require-success-close-'));
    try {
      const { cwd, configPath, loadModule: load, adapterImports } = await createDeliveredCloseFixture(dir);
      const run = async (argv: string[], extra = {}) => {
        const stdout = writer(), stderr = writer();
        const ran = await runPlaybookCli({
          argv: ['run', ...(required ? ['--require-success'] : []), '--json', ...argv], userConfigPath: configPath, cwd,
          loadModule: load, adapterImports, sessionsDir: join(dir, 'sessions'), env: { ANTHROPIC_API_KEY: 'fixture' },
          getAgentRuntimeReadiness: async () => [], stdout, stderr, ...extra,
        } as any);
        return { code: ran.code, ...JSON.parse(stdout.text() || '{}'), stderr: stderr.text() };
      };
      const stopped = await run([deliveredStopInput]);
      // Delivered and stopped is still stopped.
      expect([stopped.code, stopped.result], stopped.stderr).toEqual(required ? [4, 'not-succeeded'] : [0, undefined]);
      const closed = await run(['--session', stopped.sessionId, closeLabel], watchedShell({ actionId: closeId, text: closeLabel }));
      expect([closed.code, closed.result], closed.stderr).toEqual(required ? [0, 'succeeded'] : [0, undefined]);
      expect(closed.reply).toContain('Closed /ship as delivered.');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe.each(modes)('the result of a restored turn $mode', ({ required }) => {
  const closingOf = (input: string) => async (box: Awaited<ReturnType<typeof open>>) =>
    box.interrupted(['--require-success', input], (mark) => { box.script.onClosing = mark; });
  const completionOf = (task: string) => async (box: Awaited<ReturnType<typeof open>>) => box.interrupted(
    ['--require-success', `/flow ${task}`],
    (mark) => box.observeProgress(async (change, save) => {
      await save(change);
      if (change.step?.kind === 'completion') await mark();
    }),
  );
  /** A success end whose saved position is not the one the shell gave. */
  const endingWith = (position: (snapshot: any, runId: string) => unknown) => async (box: Awaited<ReturnType<typeof open>>) =>
    box.interrupted(['--require-success', '/flow please-finish'], (mark) => {
      let runId: string | undefined;
      box.script.onClosing = mark;
      return box.observeProgress(async (change, save) => {
        if (change.step?.kind === 'completion') runId = change.step.runtimeSessionId;
        await save(runId && change.snapshot ? { ...change, snapshot: position(change.snapshot, runId) } : change);
      });
    });
  it.each([
    ['records a success end beside no position', endingWith(() => null), 'not-succeeded'],
    ['records a success end beside a position that never issued its run', endingWith((snapshot, runId) => (
      { ...snapshot, issuedSessionIds: snapshot.issuedSessionIds.filter((id: string) => id !== runId) })), 'not-succeeded'],
    ['confirms a success end, its commit accepted, at the closing reply', closingOf('/flow please-finish'), 'succeeded', 0],
    ['confirms a success end, after the closing reply and before the turn is saved', async (box) =>
      box.interrupted(['--require-success', '/flow please-finish'], (mark) => {
        const store = createSessionStore({ sessionsDir: box.sessionsDir });
        return { sessionStore: { ...store, async acquire(id: string) {
          const lease = await store.acquire(id);
          return { ...lease, async settle(change: any) { await mark(); return lease.settle(change); } };
        } } };
      }), 'succeeded', 0],
    ['confirms a success end whose question was answered from the task', async (box) => {
      box.script.automatic = true;
      return closingOf('/flow please-ask')(box);
    }, 'succeeded', 0],
    ['records a success end not yet confirmed', completionOf('please-finish'), 'not-succeeded', 0],
    ['records a success end whose confirmation could not be saved', async (box) =>
      box.interrupted(['--require-success', '/flow please-finish'], (mark) => {
        box.script.onClosing = mark;
        return box.observeProgress(async (change, save) => {
          if (change.confirmedCompletionId) throw new Error('disk full');
          await save(change);
        });
      }), 'not-succeeded', 0],
    ['confirms a success end by a save that reports a failure after it was stored', async (box) =>
      box.interrupted(['--require-success', '/flow please-finish'], (mark) => {
        box.script.onClosing = mark;
        return box.observeProgress(async (change, save) => {
          await save(change);
          if (change.confirmedCompletionId) throw new Error('the lease changed hands');
        });
      }), 'succeeded', 0],
    ['records a success end of an attempt run without the option', async (box) =>
      box.interrupted(['/flow please-finish'], (mark) => { box.script.onClosing = mark; }), 'not-succeeded', 0],
    ['records a success end beside a failed switch', async (box) => {
      const { sessionId } = await box.turn(false, ['/stuck please-finish then-wait'], 'waiting');
      return box.interrupted(['--require-success', '--session', sessionId, '/flow please-finish'], (mark) => { box.script.onClosing = mark; });
    }, 'not-succeeded', 4],
    ['records a success end beside a failed switch, its question answered from the task', async (box) => {
      const { sessionId } = await box.turn(false, ['/stuck please-finish then-wait'], 'waiting');
      box.script.automatic = true;
      return box.interrupted(['--require-success', '--session', sessionId, '/flow please-ask'], (mark) => { box.script.onClosing = mark; });
    }, 'not-succeeded', 4],
    ['records a success end whose counts could not be stated', closingOf('/counted please-finish'), 'not-succeeded', 4],
    ['holds a waiting run whose investigation failed', async (box) => {
      const { sessionId } = await box.turn(false, ['/flow please-ask'], 'waiting');
      box.script.decision = { action: 'runtime', actionId: 'investigate:1' };
      return box.interrupted(['--require-success', '--session', sessionId, 'What is it doing?'], (mark) => { box.script.onClosing = mark; });
    }, 'not-succeeded', 4],
    ['records a success end after its child, returning at once, failed to close', closingOf('/outer please-finish stuck-child'), 'not-succeeded', 4],
    ['records a success end after its child, returning from a wait, failed to close', async (box) => {
      const { sessionId } = await box.turn(false, ['/outer please-ask stuck-child'], 'waiting');
      box.script.decision = { action: 'deliver' };
      return box.interrupted(['--require-success', '--session', sessionId, 'please-finish'], (mark) => { box.script.onClosing = mark; });
    }, 'not-succeeded', 4],
    ...valueless.flatMap(([name, value]) => {
      const rejecting = (interrupt: (box: Awaited<ReturnType<typeof open>>) => Promise<unknown>) => async (box: Awaited<ReturnType<typeof open>>) => {
        rejection.value = value;
        return interrupt(box);
      };
      const later = (first: string, second: string, decision?: object) => rejecting(async (box) => {
        const { sessionId } = await box.turn(false, [first], 'waiting');
        if (decision) box.script.decision = decision as Record<string, unknown>;
        return box.interrupted(['--require-success', '--session', sessionId, second], (mark) => { box.script.onClosing = mark; });
      });
      return [
        [`records a success end whose close rejected with ${name}`, rejecting(closingOf('/stuck please-finish')), 'not-succeeded', 4],
        [`records a success end after its child, returning at once, rejected its close with ${name}`, rejecting(closingOf('/outer please-finish stuck-child')), 'not-succeeded', 4],
        [`records a success end after its child, returning from a wait, rejected its close with ${name}`, later('/outer please-ask stuck-child', 'please-finish', { action: 'deliver' }), 'not-succeeded', 4],
        [`records a success end after a switch whose close rejected with ${name}`, later('/stuck please-finish then-wait', '/flow please-finish'), 'not-succeeded', 4],
        [`holds a waiting run after a switch whose close rejected with ${name}`, later('/stuck please-finish then-wait', '/flow please-ask'), 'not-succeeded', 4],
        [`follows a new run that rejected Boss's words with ${name}`, rejecting(closingOf('/mutinous please-reject')), 'not-succeeded', 4],
        [`holds a run that rejected Boss's words with ${name}`, later('/mutinous please-ask', 'please-reject', { action: 'deliver' }), 'not-succeeded', 4],
      ];
    }),
    ['records a success end after a failed handoff', closingOf('/strict please-finish'), 'not-succeeded', 4],
    ['confirms a success end after a clean switch', async (box) => {
      const { sessionId } = await box.turn(false, ['/outer please-finish then-wait'], 'waiting');
      return box.interrupted(['--require-success', '--session', sessionId, '/flow please-finish'], (mark) => { box.script.onClosing = mark; });
    }, 'succeeded', 0],
    ['confirms a success end after a clean nested call', closingOf('/outer please-finish'), 'succeeded', 0],
    ['confirms the success end of a run that waited, at the closing reply', async (box) => {
      const { sessionId } = await box.turn(false, ['/flow please-ask'], 'waiting');
      box.script.decision = { action: 'deliver' };
      return box.interrupted(['--require-success', '--session', sessionId, 'please-finish'], (mark) => { box.script.onClosing = mark; });
    }, 'succeeded', 0],
    ['records a failure end', completionOf('please-refuse'), 'not-succeeded'],
    ['records an end of no kind', completionOf('please-end'), 'not-succeeded'],
    // Nothing saved tells these waits apart, so none reads as healthy until a
    // later turn reads the run that stands.
    ['holds a waiting run after a clean start', closingOf('/flow please-ask'), 'not-succeeded', 3],
    ['holds a waiting run after a failed switch', async (box) => {
      const { sessionId } = await box.turn(false, ['/stuck please-finish then-wait'], 'waiting');
      return box.interrupted(['--require-success', '--session', sessionId, '/flow please-ask'], (mark) => { box.script.onClosing = mark; });
    }, 'not-succeeded', 4],
    ['holds a waiting run whose counts could not be stated', closingOf('/counted please-ask'), 'not-succeeded', 4],
    ['holds a waiting run of an attempt killed as it stopped', async (box) => box.interrupted(['/flow please-ask'], (mark) => box.observeProgress(async (change, save) => {
      await save(change);
      if (change.snapshot?.frames?.at(-1)?.runtime.state.stateId === 'awaitBossReply') await mark();
    })), 'not-succeeded'],
    // The position saved before the player starts reads `failed` too, so take
    // the stop that follows the player's own failure.
    ['holds a position parked on a failure', async (box) => {
      let broke = false;
      return box.interrupted(['/flow please-break'], (mark) => box.observeProgress(async (change, save) => {
        await save(change);
        if (change.step?.kind === 'player' && change.step.result) broke = true;
        else if (broke && !change.step && change.snapshot?.frames?.at(-1)?.runtime.state.stateId === 'failed') await mark();
      }));
    }, 'not-succeeded'],
    ['holds a step that never finished', async (box) => box.interrupted(['/flow please-finish'], (mark) => { box.script.onPlayer = mark; }), 'not-succeeded'],
    ['lost its position', async (box) => box.interrupted(['/flow please-ask'], (mark) => box.observeProgress(async (change, save) => {
      await save({ ...change, snapshot: null });
      if (change.step?.kind === 'player') await mark();
    })), 'not-succeeded'],
    ['never processed the message to a waiting run', async (box) => {
      const { sessionId } = await box.turn(false, ['/flow please-ask'], 'waiting');
      return box.interrupted(['--session', sessionId, 'please-finish'], (mark) => { box.script.onDecision = mark; });
    }, 'not-succeeded'],
  ] as [string, (box: Awaited<ReturnType<typeof open>>) => Promise<{ sessionsDir: string; sessionId: string; code: number }>, Result, number?][])(
    'whose progress %s', (_name, interrupt, result, live) => fixture(async (box) => {
      const { sessionsDir, sessionId, code } = await interrupt(box);
      // What the same turn exited with where nothing killed it.
      if (live !== undefined) expect(code).toBe(live);
      const killed = await read(sessionsDir, sessionId);
      expect(killed.state).toBe('uncertain');
      const { steps = [], confirmedCompletionId } = killed.uncertain!.progress ?? {};
      expect(confirmedCompletionId).toBe(result === 'succeeded' ? steps.at(-1)!.id : undefined);
      expect(restoreInterruptedProgress(killed, killed.effectLedger).report.attempt)
        .toBe(result === 'succeeded' ? 'succeeded' : undefined);
      box.script.onDecision = box.script.onPlayer = async () => { throw new Error('a restored turn runs no work'); };
      const printed = await box.turn(required, ['--session', sessionId, '--retry-uncertain'], result, { sessionsDir });
      expect(printed.reply).toContain('no work was repeated');
      const record = await read(sessionsDir, sessionId);
      expect(record.state).toBe('settled');
      expect(JSON.stringify(record)).not.toContain('confirmedCompletionId');
      if (!/waiting run (of|after|whose)|to a waiting run/.test(_name)) return;
      expect(record.snapshot.pendingBossQuestions).toHaveLength(1);
      box.script.onDecision = async () => {};
      box.script.decision = { action: 'respond', text: reply };
      await box.turn(required, ['--session', sessionId, 'Where does it stand?'], 'waiting', { sessionsDir });
    }),
  );
});

describe('the option itself', () => {
  it.each([['/flow please-finish', 0], ['/flow please-ask', 3], ['/flow please-break', 4], ['Hello?', 4]] as const)('prints exactly the reply and one line feed after %s, which exits %i', async (input, code) => {
    const hashes = (text: string) => text.replace(/\b[0-9a-f]{7,64}\b/g, '<hash>');
    const printed: string[] = [];
    for (const flags of [['--json'], ['--require-success'], []]) {
      await fixture(async ({ cli }) => {
        const ran = await cli([input, ...flags]);
        expect(ran.code, ran.stderr).toBe(flags.includes('--require-success') ? code : 0);
        printed.push(hashes(flags.includes('--json') ? `${JSON.parse(ran.stdout).reply}\n` : ran.stdout));
      });
    }
    expect(printed[0]).toContain(reply);
    expect(printed.slice(1)).toEqual([printed[0], printed[0]]);
  });

  it('reads a shell that establishes no result as not succeeded', () => fixture(async ({ cli }) => {
    const silent = { async installRetainedGenerationsForLaunch(args: LaunchArgs) {
      await installRetainedGenerationsForLaunch(args);
      delete args.shell.describeTurnResult;
    } };
    const ran = await cli(['--require-success', '--json', '/flow please-finish'], silent);
    expect([ran.code, JSON.parse(ran.stdout).result], ran.stderr).toEqual([4, 'not-succeeded']);
    const plain = await cli(['--json', '/flow please-finish'], silent);
    expect([plain.code, Object.keys(JSON.parse(plain.stdout))], plain.stderr).toEqual([0, ['sessionId', 'reply']]);
  }));

  it('saves its confirmation for an interrupted turn alone, and nothing else', async () => {
    const written = async (flags: string[]) => {
      const changes: string[][] = [];
      await fixture(async ({ cli, observeProgress }) => {
        await cli([...flags, '--json', '/flow please-finish'], observeProgress(async (change, save) => {
          changes.push([...Object.keys(change), change.step?.kind].filter(Boolean));
          await save(change);
        }));
      });
      return changes;
    };
    const plain = await written([]);
    expect(plain.flat()).toContain('completion');
    const confirming = await written(['--require-success']);
    expect(confirming.filter(([key]) => key === 'confirmedCompletionId')).toHaveLength(1);
    expect(confirming.filter(([key]) => key !== 'confirmedCompletionId')).toEqual(plain);
  });

  it('saves no result: a record is the one the same turn leaves without the option', async () => {
    const saved = async (flags: string[], input: string) => {
      let record: unknown;
      await fixture(async ({ cli, sessionsDir }) => {
        const { sessionId } = JSON.parse((await cli([...flags, '--json', input])).stdout);
        for (const file of await readdir(sessionsDir, { recursive: true, withFileTypes: true })) {
          if (file.isFile()) expect(await readFile(join(file.parentPath, file.name), 'utf8')).not.toMatch(/not-succeeded|"succeeded"|"waiting"/);
        }
        record = JSON.parse(JSON.stringify(await read(sessionsDir, sessionId))
          .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<uuid>')
          .replace(/\b[0-9a-f]{40}([0-9a-f]{24})?\b/g, '<digest>')
          .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>')
          .replace(/playbook-require-success-\w+/g, '<dir>'));
      });
      return record;
    };
    for (const input of ['/flow please-finish', '/flow please-ask', '/flow please-break']) {
      expect(await saved(['--require-success'], input)).toEqual(await saved([], input));
    }
  });

  it('keeps the exits of a turn that could not start, was aborted, was not saved, or was not printed', () => fixture(async ({ cli, turn, script, sessionsDir }) => {
    const started = await cli(['--require-success', '--json', 'one', 'two']);
    expect([started.code, started.stdout]).toEqual([1, '']);

    const { sessionId } = await turn(true, ['/flow please-ask'], 'waiting');
    const broken = await cli(['--require-success', '--json', '--session', sessionId, 'Where does it stand?'], {
      stdout: { write() { throw new Error('closed pipe'); } },
    });
    expect(broken.code).toBe(2);
    expect(broken.stderr).toContain('cannot write Captain reply');

    const store = createSessionStore({ sessionsDir });
    const unsaved = await cli(['--require-success', '--json', '--session', sessionId, 'Where does it stand?'], {
      sessionStore: { ...store, async acquire(id: string) {
        return { ...await store.acquire(id), settle: async () => { throw new Error('disk full'); } };
      } },
    });
    expect([unsaved.code, unsaved.stdout], unsaved.stderr).toEqual([2, '']);
    // The unsaved talk is reported as never processed, though the run waits.
    await turn(true, ['--session', sessionId, '--retry-uncertain'], 'not-succeeded');

    // The run waits throughout, yet the aborted turn has no result.
    const stop = new AbortController();
    const watched = watchedShell();
    script.onDecision = async () => { stop.abort(new Error('signalled')); };
    const aborted = await cli(['--require-success', '--json', '--session', sessionId, 'Where does it stand?'], { signal: stop.signal, ...watched });
    expect(watched.settlements.filter(Boolean).length).toBeGreaterThan(0);
    expect(new Set(watched.results)).toEqual(new Set([undefined]));
    expect([aborted.code, aborted.stdout], aborted.stderr).toEqual([2, '']);
    expect((await read(sessionsDir, sessionId)).snapshot.frames).toHaveLength(1);
  }));

  it('keeps the end of a run whose turn is aborted as it ends, and prints no result', () => fixture(async ({ cli, observeProgress, sessionsDir }) => {
    const stop = new AbortController();
    const watched = watchedShell();
    const ran = await cli(['--require-success', '--json', '/flow please-finish'], {
      signal: stop.signal, ...watched,
      ...observeProgress(async (change, save) => {
        if (change.step?.kind === 'completion') stop.abort(new Error('signalled'));
        await save(change);
      }),
    });
    expect([ran.code, ran.stdout], ran.stderr).toEqual([2, '']);
    expect(watched.settlements.filter(Boolean).length).toBeGreaterThan(0);
    expect(new Set(watched.results)).toEqual(new Set([undefined]));
    const [saved] = (await createSessionStore({ sessionsDir }).listSummaries()).sessions;
    const record = await read(sessionsDir, saved!.sessionId);
    expect(record.snapshot.mode).toBe('chat');
    expect(record.snapshot).not.toHaveProperty('frames');
  }));

  it.each([
    ['--require-success', '--discard-uncertain'],
    ['--discard-uncertain', '--require-success'],
  ])('refuses %s with %s', (...flags) => fixture(async (box) => {
    const { sessionsDir, sessionId } = await box.interrupted(['/flow please-ask'], (mark) => { box.script.onPlayer = mark; });
    const before = await read(sessionsDir, sessionId);
    const ran = await box.cli(['--session', sessionId, ...flags], { sessionsDir });
    expect([ran.code, ran.stdout]).toEqual([1, '']);
    expect(ran.stderr).toMatch(/--discard-uncertain does not accept --require-success/);
    expect(await read(sessionsDir, sessionId)).toEqual(before);
  }));

  it.each([['an error', new Error('The lease stayed.')], ...valueless])('prints no result where the session\'s release rejects with %s', (_what, value) => fixture(async ({ cli, sessionsDir }) => {
    const store = createSessionStore({ sessionsDir });
    const ran = await cli(['--require-success', '--json', '/flow please-finish'], {
      sessionStore: { ...store, async acquire(id: string) {
        const lease = await store.acquire(id);
        return { ...lease, async release() { await lease.release(); throw value; } };
      } },
    });
    expect([ran.code, ran.stdout], ran.stderr).toEqual([2, '']);
  }));

  it('is listed in the help with its exits', () => fixture(async ({ cli }) => {
    const { code, stdout } = await cli(['--help']);
    expect(code).toBe(0);
    const [, listed] = /--require-success\n([\s\S]*?)\n  --verbose/.exec(stdout)!;
    expect(listed!.replace(/\s+/g, ' ').trim()).toBe(
      'exit 0 only when the turn\'s run ended in success, 3 when a run waits for your next message, ' +
      'and 4 for any other settled turn; --json also prints "result"; with --retry-uncertain it exits 0 or 4, never 3',
    );
  }));
});
