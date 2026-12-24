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
import { describe, expect, it } from 'vitest';
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime } from '../../../src/xstate-runtime.js';
import codeEntry from '../../code/playbooks/code/code.playbook/code.registry.js';
import { runPlaybookCli } from './bin/playbook.js';
import { installRetainedGenerationsForLaunch } from './bin/run.js';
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
const flowEntry = registryEntry('flow', createXStatePlaybookRuntime(createMachine({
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
} as any), ['worker']);

/** A caller that finishes in success however its child ended. */
const outerEntry = registryEntry('outer', createXStatePlaybookRuntime(createMachine({
  initial: 'ready',
  context: { task: '' } as any,
  states: {
    ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: { target: 'child', actions: assign({ task: ({ event }: any) => event.text }) } } },
    child: {
      meta: meta('child'), tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }: any) => ({ stateId: 'child', sourceItem: 'OUTER-1', playbookId: 'flow', text: context.task }),
        onDone: 'done', onError: 'done',
      },
    },
    done: { meta: meta('done', { terminal: 'success' }), type: 'final' },
  },
}) as any, {
  label: 'outer', compat: COMPAT, snapshotOptions: () => ({}), unfinishedFinalStateIds: [],
  entryEvent: { type: 'START', textField: 'text' }, roleStates: {},
  outcomeAuthority: { governedPlayerStates: {} },
} as any), []);

const codeModule = '@sublang/playbook/code/registry';
const loadModule = async (specifier: string) => {
  const entries: Record<string, unknown> = { 'mod://flow': flowEntry, 'mod://outer': outerEntry, [codeModule]: codeEntry };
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
  return {
    results,
    async installRetainedGenerationsForLaunch(args: LaunchArgs) {
      await installRetainedGenerationsForLaunch(args);
      const { shell } = args;
      if (control) expect(shell.submitShellAction!(control.actionId)).toBe(control.text);
      const exportSettlement = shell.exportSettlement.bind(shell);
      results.push(shell.describeTurnResult!());
      shell.exportSettlement = () => {
        const settlement = exportSettlement();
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
    '  flow: { from: "mod://flow", roles: { worker: worker } }',
    '  outer: { from: "mod://outer", roles: {} }',
    `  code: { from: "${codeModule}", roles: { coder: worker } }`,
    '',
  ].join('\n'));
  const sessionsDir = join(dir, 'sessions');

  const script = {
    decision: { action: 'respond', text: reply } as Record<string, unknown> | string,
    onDecision: async () => {},
    onPlayer: async () => {},
    onClosing: async () => {},
    commits: 0,
  };
  let task: Task = 'finish';
  class Adapter {
    readonly agent = 'claude-code';
    async isAvailable() { return true; }
    async *run(prompt: string) {
      const done = (payload: object) => createEvent('done', this.agent, {
        status: 'success', resumeToken: 'fixture', usage: { toolUses: 0 }, durationMs: 1, ...payload,
      } as any, 'fixture');
      if (prompt.includes('Check whether existing instructions already answer')) {
        yield done({ result: '{"instructionIndex":null}' });
      } else if (prompt.includes('Classify the following Boss message')) {
        yield done({ result: '{"type":"BOSS_REPLY","questionId":"q-1"}' });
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
        task = words.find((word) => word !== 'ask') ?? 'ask';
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
    const { results, ...watch } = watchedShell(control);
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
    return { sessionsDir: image, sessionId: record!.sessionId };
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
  ] as const)('%s', (_name, input, result) => fixture(async ({ turn, sessionsDir }) => {
    const { sessionId } = await turn(required, [input], result);
    const record = await read(sessionsDir, sessionId);
    expect(record.state).toBe('settled');
    if (input.includes('rewrite')) expect(record.unresolvedEffects).toHaveLength(1);
    else expect(record.unresolvedEffects).toEqual([]);
  }));

  it('follows a waiting run through talk, a refused start, its answer, and later talk', () => fixture(async ({ turn, script, sessionsDir }) => {
    const { sessionId } = await turn(required, ['/flow please-ask'], 'waiting');
    const again = ['--session', sessionId];
    await turn(required, [...again, 'Where does it stand?'], 'waiting');
    // An action refused while the run still waits is this turn's work.
    await turn(required, [...again, '/code please-finish'], 'not-succeeded');
    expect((await read(sessionsDir, sessionId)).snapshot.frames).toHaveLength(1);
    script.decision = { action: 'deliver' };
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
  const completionOf = (task: string) => async (box: Awaited<ReturnType<typeof open>>) => box.interrupted(
    [`/flow ${task}`],
    (mark) => box.observeProgress(async (change, save) => {
      await save(change);
      if (change.step?.kind === 'completion') await mark();
    }),
  );
  it.each([
    ['records a success end, its commit accepted', completionOf('please-finish'), 'succeeded'],
    ['records a failure end', completionOf('please-refuse'), 'not-succeeded'],
    ['records an end of no kind', completionOf('please-end'), 'not-succeeded'],
    ['holds a waiting position', async (box) => box.interrupted(['/flow please-ask'], (mark) => box.observeProgress(async (change, save) => {
      await save(change);
      if (change.snapshot?.frames?.at(-1)?.runtime.state.stateId === 'awaitBossReply') await mark();
    })), 'waiting'],
    ['holds a position parked on a failure', async (box) => box.interrupted(['/flow please-break'], (mark) => box.observeProgress(async (change, save) => {
      await save(change);
      if (change.snapshot?.frames?.at(-1)?.runtime.state.stateId === 'failed') await mark();
    })), 'not-succeeded'],
    ['holds a step that never finished', async (box) => box.interrupted(['/flow please-finish'], (mark) => { box.script.onPlayer = mark; }), 'not-succeeded'],
    ['lost its position', async (box) => box.interrupted(['/flow please-ask'], (mark) => box.observeProgress(async (change, save) => {
      await save({ ...change, snapshot: null });
      if (change.step?.kind === 'player') await mark();
    })), 'not-succeeded'],
    ['never processed the message to a waiting run', async (box) => {
      const { sessionId } = await box.turn(false, ['/flow please-ask'], 'waiting');
      return box.interrupted(['--session', sessionId, 'please-finish'], (mark) => { box.script.onDecision = mark; });
    }, 'not-succeeded'],
  ] as [string, (box: Awaited<ReturnType<typeof open>>) => Promise<{ sessionsDir: string; sessionId: string }>, Result][])(
    'whose progress %s', (_name, interrupt, result) => fixture(async (box) => {
      const { sessionsDir, sessionId } = await interrupt(box);
      expect((await read(sessionsDir, sessionId)).state).toBe('uncertain');
      box.script.onDecision = box.script.onPlayer = async () => { throw new Error('a restored turn runs no work'); };
      const printed = await box.turn(required, ['--session', sessionId, '--retry-uncertain'], result, { sessionsDir });
      expect(printed.reply).toContain('no work was repeated');
      const record = await read(sessionsDir, sessionId);
      expect(record.state).toBe('settled');
      if (_name.includes('never processed')) expect(record.snapshot.pendingBossQuestions).toHaveLength(1);
    }),
  );
});

describe('the option itself', () => {
  it('prints the bare reply on every settled exit', () => fixture(async ({ cli }) => {
    for (const [input, code] of [['/flow please-finish', 0], ['/flow please-ask', 3], ['Hello?', 4]] as const) {
      const ran = await cli([input, '--require-success']);
      expect(ran.code, ran.stderr).toBe(code);
      expect(ran.stdout).toContain(reply);
      expect(ran.stdout.endsWith('\n') && !ran.stdout.endsWith('\n\n')).toBe(true);
      expect(ran.stdout).not.toMatch(/not-succeeded|"result"/);
    }
  }));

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
    expect(new Set(watched.results)).toEqual(new Set([undefined]));
    expect([aborted.code, aborted.stdout], aborted.stderr).toEqual([2, '']);
    expect((await read(sessionsDir, sessionId)).snapshot.frames).toHaveLength(1);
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

  it('is listed in the help with its exits', () => fixture(async ({ cli }) => {
    const { code, stdout } = await cli(['--help']);
    expect(code).toBe(0);
    expect(stdout).toMatch(/--require-success\n\s+exit 0 only when/);
  }));
});
