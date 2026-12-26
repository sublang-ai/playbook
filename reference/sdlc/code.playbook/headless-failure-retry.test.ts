// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// DR-034: a headless run whose real CODE artifact parks in the recoverable
// failure state must offer that recovery to the next process, so
// `playbook run --continue` can retry it in place instead of dismissing it.

import { readFixtureManifest, writeFixtureFile as writeFile } from './test-support/session-persistence.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createEvent,
  type AgentAdapter,
  type AgentEvent,
  type AgentOptions,
} from '@sublang/cligent';
import { describe, expect, it } from 'vitest';
import codePlaybookRegistryEntry from '../../code/playbooks/code/code.playbook/code.registry.js';
import reviewPlaybookRegistryEntry from '../../review/playbooks/review/review.playbook/review.registry.js';
import { git, initWorktree } from './test-support/worktree.js';
import type {
  PlaybookRuntime,
  PlaybookRuntimeSnapshot,
  PlaybookSession,
  PlaybookState,
} from '../../../src/runtime.js';

const { runPlaybookCli } = await import(
  new URL('./bin/playbook.js', import.meta.url).href
);


// The test body owns cleanup: a runner timeout must not remove files while
// an awaited CLI call is still retiring its writer lease.
function withFixture(prefix: string, run: (dir: string) => Promise<void>) {
  return async () => {
    const dir = await mkdtemp(join(tmpdir(), prefix));
    try {
      await run(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

function writer() {
  const chunks: string[] = [];
  return {
    write(chunk: string) {
      chunks.push(String(chunk));
      return true;
    },
    text: () => chunks.join(''),
  };
}

/**
 * The coder's per-call fate is scripted by the test — an `error` entry is
 * the failing call, and everything past the script's end succeeds. That
 * lets one adapter drive both recovery shapes: a coder that fails on entry,
 * and one that fails only after a Boss answer resumed it.
 */
class ScriptedAdapter implements AgentAdapter {
  static playerScript: Array<'ok' | 'error'> = [];
  static playerCalls = 0;
  readonly agent = 'claude-code';

  async *run(
    prompt: string,
    _options?: AgentOptions,
  ): AsyncGenerator<AgentEvent, void, void> {
    if (prompt.includes('Check whether existing instructions already answer')) {
      yield createEvent('done', this.agent, { status: 'success', result: '{"instructionIndex":null}', usage: { toolUses: 0 }, durationMs: 1 }, 'question-check');
      return;
    }
    if (prompt.includes('You are Captain preparing an interrupted playbook')) {
      yield createEvent('done', this.agent, { status: 'success', result: '{"status":"blocked","summary":"This fixture requires Boss input before continuing."}', usage: { toolUses: 0 }, durationMs: 1 }, 'preparation');
      return;
    }
    // Every Captain call is hidden control work, so the composer markers —
    // which this test's own scripted Captain sends — and the runtime's own
    // classifier marker decide first; what is left under the hidden-control
    // marker is CODE's adjudication judge call.
    const closing =
      prompt.includes('compose closing reply') ||
      prompt.includes('An action just settled for the current Boss turn');
    const conversational = prompt.includes('compose conversational reply');
    const classify = prompt.includes('Classify the following Boss message');
    const adjudication =
      prompt.includes('This is hidden control work.') &&
      !closing &&
      !conversational &&
      !classify;
    const player = !closing && !conversational && !classify && !adjudication;
    if (player) {
      const fate =
        ScriptedAdapter.playerScript[ScriptedAdapter.playerCalls] ?? 'ok';
      ScriptedAdapter.playerCalls += 1;
      if (fate === 'error') {
        yield createEvent(
          'done',
          this.agent,
          {
            status: 'error',
            error: 'coder exploded',
            usage: { toolUses: 0 },
            durationMs: 1,
          },
          'transport:error',
        );
        return;
      }
    }
    const result = classify
      ? JSON.stringify({ type: 'BOSS_REPLY' })
      : adjudication
        ? JSON.stringify({
            guard: 'needsBossReply',
          })
        : closing
          ? 'The retry ran; CODE is waiting on your answer.'
          : conversational
            ? 'Captain acknowledged the message.'
            : 'Rename drafted; one question for Boss.';
    yield createEvent(
      'done',
      this.agent,
      {
        status: 'success',
        result,
        resumeToken: `token:${ScriptedAdapter.playerCalls}`,
        usage: { toolUses: 0 },
        durationMs: 1,
      },
      `transport:${ScriptedAdapter.playerCalls}`,
    );
  }

  async isAvailable() {
    return true;
  }
}

const adapterImports = Object.fromEntries(
  ['claude', 'codex', 'opencode'].map((adapter) => [
    adapter,
    async () => ScriptedAdapter,
  ]),
) as any;

function activeState(stateId = 'ready'): PlaybookState {
  return {
    value: stateId,
    activeStateIds: [stateId],
    tags: ['playbook.parked'],
    status: 'active',
    quiescent: true,
    stateId,
  };
}

function runtimeSnapshot(turns: number): PlaybookRuntimeSnapshot {
  return {
    schemaVersion: 5,
    playbookId: 'captain',
    machine: { value: 'hub', status: 'active' },
    roleResumeTokens: {},
    sequences: {
      trace: 0,
      turn: turns,
      judgeCall: 0,
      playerCall: 0,
      playbookCall: 0,
      captainCall: 0,
    },
    state: activeState('hub'),
    pendingBossQuestions: [],
  } as PlaybookRuntimeSnapshot;
}

/**
 * A Captain that starts CODE on a slash turn, delivers an ordinary answer to
 * the leaf, and selects the advertised retry when the Boss asks for one.
 * Selecting the retry by its exact id is the point: the shell refuses an
 * action the restored leaf does not advertise, so a retry turn settles only
 * because the recovery survived the process boundary.
 */
function scriptedCaptainRuntime(receipts: unknown[]) {
  return ({ controller }: any): PlaybookRuntime => {
    let session: PlaybookSession;
    let turns = 0;
    return {
      async init(next) {
        session = next;
      },
      async restore(next, snapshot) {
        session = next;
        turns = snapshot.sequences.turn;
      },
      exportSnapshot() {
        return runtimeSnapshot(turns);
      },
      async handleBossInput({ text, signal }) {
        turns += 1;
        const parsed = controller.resolveParsedTurn(text);
        const decision =
          parsed?.kind === 'action'
            ? parsed.decision
            : text.startsWith('Retry')
              ? { action: 'runtime', actionId: 'retry:step' }
              : { action: 'deliver' };
        receipts.push(await controller.submit(decision, signal));
        // The shell reads this trace to serve the next Captain call as the
        // turn's closing reply rather than another decision.
        await session.ports.emitTelemetry({
          topic: 'playbook.trace',
          payload: {
            type: 'captain.call.started',
            payload: { stateId: 'closing', sourceItem: 'captain-3' },
          },
        });
        await session.ports.callCaptain('compose closing reply', signal, {
          visibility: 'hidden',
          resume: false,
          allowedTools: [],
        });
        return { outcome: 'quiescent', state: activeState('playbook.parked') };
      },
      async resumePlaybookCall() {
        return { outcome: 'no-action', state: activeState() };
      },
      async dispose() {},
    };
  };
}

describe('headless failure retry across a continued session (DR-034)', () => {
  it('advertises and applies the retry the first process could not keep', withFixture('playbook-retry-', async (dir) => {
    ScriptedAdapter.playerScript = ['error'];
    ScriptedAdapter.playerCalls = 0;
    const cwd = join(dir, 'working-directory');
    initWorktree(cwd);
    const configPath = join(dir, 'playbook.config.yaml');
    await writeFile(
      configPath,
      [
        'captain: { adapter: claude, model: captain-model }',
        'players:',
        '  dev.coder: { adapter: claude, model: coder-model }',
        'playbooks:',
        '  code:',
        '    from: mod://code',
        '    roles: { coder: dev.coder }',
        '',
      ].join('\n'),
      'utf8',
    );
    const sessionsDir = join(dir, 'sessions');
    const sessionId = '90000000-0000-4000-8000-000000000001';
    const receipts: unknown[] = [];
    const options = () => ({
      userConfigPath: configPath,
      env: { ANTHROPIC_API_KEY: 'a' },
      loadModule: async (specifier: string) => {
        if (specifier === 'mod://code') {
          return { default: codePlaybookRegistryEntry };
        }
        throw new Error(`no module ${specifier}`);
      },
      adapterImports,
      createCaptainRuntime: scriptedCaptainRuntime(receipts),
      createLogicalSessionId: () => sessionId,
      createCaptainSessionId: (() => {
        let value = 0;
        return () =>
          `10000000-0000-4000-8000-${String(++value).padStart(12, '0')}`;
      })(),
      getAgentRuntimeReadiness: async () => [],
      cwd,
      sessionsDir,
      spawn: () => {
        throw new Error('headless run must not spawn tmux-play');
      },
    });

    // Process one: the coder errors and CODE parks in its failure state.
    const firstOut = writer();
    const first = await runPlaybookCli({
      argv: ['run', '/code rename the widget module'],
      ...options(),
      stdout: firstOut,
      stderr: writer(),
    });
    expect(first.code).toBe(0);
    const parked = await readFixtureManifest(join(sessionsDir, `${sessionId}.json`));
    expect(parked.state).toBe('settled');
    expect(parked.snapshot.frames[0].runtime.state.stateId).toBe('failed');
    expect(ScriptedAdapter.playerCalls).toBe(1);

    // Process two: nothing carries over but the record. The restored leaf
    // still advertises `retry:step`, so the selection is accepted and
    // executed rather than refused as unadvertised.
    const secondOut = writer();
    const secondErr = writer();
    const second = await runPlaybookCli({
      argv: ['run', '--continue', 'Retry and continue the iteration'],
      ...options(),
      stdout: secondOut,
      stderr: secondErr,
    });
    expect(secondErr.text()).not.toContain('does not advertise');
    expect(second.code).toBe(0);
    // The shell's own settlement: the action was accepted, executed, and
    // named by its Boss-facing label rather than refused as unadvertised.
    expect(receipts.at(-1)).toMatchObject({
      status: 'ok',
      receipt: { disposition: 'executed' },
      facts: ['Applied "retry:step" on /code.'],
    });
    expect(ScriptedAdapter.playerCalls).toBe(2);
    expect(secondOut.text()).toContain('The retry ran');

    // The retry moved the real machine off its failure state, in place: the
    // engagement is still CODE, on the same logical session.
    const recovered = await readFixtureManifest(join(sessionsDir, `${sessionId}.json`));
    expect(recovered.state).toBe('settled');
    expect(recovered.snapshot.frames[0].playbookId).toBe('code');
    expect(recovered.snapshot.frames[0].runtime.state.stateId).toBe(
      'awaitBossReply',
    );
  }), 30_000);

  it('settles and recovers a failure reached after an answered Boss question', withFixture('playbook-replyfail-', async (dir) => {
    // The coder asks first, then fails on the resumed call, then recovers:
    // ok (asks) → error (after the answer) → ok (asks again).
    ScriptedAdapter.playerScript = ['ok', 'error'];
    ScriptedAdapter.playerCalls = 0;
    const cwd = join(dir, 'working-directory');
    initWorktree(cwd);
    const configPath = join(dir, 'playbook.config.yaml');
    await writeFile(
      configPath,
      [
        'captain: { adapter: claude, model: captain-model }',
        'players:',
        '  dev.coder: { adapter: claude, model: coder-model }',
        'playbooks:',
        '  code:',
        '    from: mod://code',
        '    roles: { coder: dev.coder }',
        '',
      ].join('\n'),
      'utf8',
    );
    const sessionsDir = join(dir, 'sessions');
    const sessionId = '90000000-0000-4000-8000-000000000002';
    const receipts: unknown[] = [];
    const options = () => ({
      userConfigPath: configPath,
      env: { ANTHROPIC_API_KEY: 'a' },
      loadModule: async (specifier: string) => {
        if (specifier === 'mod://code') {
          return { default: codePlaybookRegistryEntry };
        }
        throw new Error(`no module ${specifier}`);
      },
      adapterImports,
      createCaptainRuntime: scriptedCaptainRuntime(receipts),
      createLogicalSessionId: () => sessionId,
      createCaptainSessionId: (() => {
        let value = 0;
        return () =>
          `20000000-0000-4000-8000-${String(++value).padStart(12, '0')}`;
      })(),
      getAgentRuntimeReadiness: async () => [],
      cwd,
      sessionsDir,
      spawn: () => {
        throw new Error('headless run must not spawn tmux-play');
      },
    });
    const record = async () =>
      await readFixtureManifest(join(sessionsDir, `${sessionId}.json`));

    // Process one: the coder asks a question and CODE parks on it.
    const first = await runPlaybookCli({
      argv: ['run', '/code rename the widget module'],
      ...options(),
      stdout: writer(),
      stderr: writer(),
    });
    expect(first.code).toBe(0);
    const asked = await record();
    expect(asked.state).toBe('settled');
    expect(asked.snapshot.frames[0].runtime.state.stateId).toBe(
      'awaitBossReply',
    );
    expect(asked.snapshot.frames[0].runtime.pendingBossQuestions).toHaveLength(
      1,
    );

    // Process two: the Boss answers, the resumed coder errors, and the
    // parked failure must still settle durably. The FSM retains the
    // answered question in context for the resumed prompt, but nothing may
    // export it as pending: a stale entry here makes the shell's mirrored
    // ledger disagree with the leaf snapshot and voids the whole record.
    const secondErr = writer();
    const second = await runPlaybookCli({
      argv: ['run', '--continue', 'Proceed with the risky rename.'],
      ...options(),
      stdout: writer(),
      stderr: secondErr,
    });
    expect(secondErr.text()).not.toContain('exportable session snapshot');
    expect(second.code).toBe(0);
    expect(ScriptedAdapter.playerCalls).toBe(2);
    const failed = await record();
    expect(failed.state).toBe('settled');
    expect(failed.snapshot.frames[0].runtime.state.stateId).toBe('failed');
    expect(failed.snapshot.frames[0].runtime.pendingBossQuestions).toEqual([]);
    expect(failed.snapshot.pendingBossQuestions).toBeUndefined();

    // Process three: the same retry as the entry-path case recovers the
    // reply-path failure in place, and the coder's next question parks the
    // run on a genuinely pending question again.
    const third = await runPlaybookCli({
      argv: ['run', '--continue', 'Retry the failed step.'],
      ...options(),
      stdout: writer(),
      stderr: writer(),
    });
    expect(third.code).toBe(0);
    expect(receipts.at(-1)).toMatchObject({
      status: 'ok',
      receipt: { disposition: 'executed' },
      facts: ['Applied "retry:step" on /code.'],
    });
    expect(ScriptedAdapter.playerCalls).toBe(3);
    const recovered = await record();
    expect(recovered.state).toBe('settled');
    expect(recovered.snapshot.frames[0].runtime.state.stateId).toBe(
      'awaitBossReply',
    );
    expect(
      recovered.snapshot.frames[0].runtime.pendingBossQuestions,
    ).toHaveLength(1);
  }), 30_000);

  // playbook-captain-67 / playbook-74: Boss reads on stdout which file the
  // check refused, though the closing agent says nothing of it, and again
  // from a second process whose retry finds the folder unchanged.
  it('shows Boss the uncommitted path on every report of a refused check', withFixture('playbook-refused-', async (dir) => {
    const cwd = join(dir, 'working-directory');
    initWorktree(cwd);
    const players: string[] = [];
    class LitteringAdapter implements AgentAdapter {
      readonly agent = 'claude-code';
      async *run(prompt: string): AsyncGenerator<AgentEvent, void, void> {
        let result = 'I looked at it.';
        if (prompt.includes('compose closing reply')) result = 'The turn has ended.';
        else if (prompt.includes('This is hidden control work.')) {
          result = JSON.stringify({ guard: prompt.includes(result) ? 'replied' : 'directImplementation' });
        } else {
          players.push(prompt);
          if (players.length === 1) {
            await writeFile(join(cwd, 'feature.txt'), 'new work\n', 'utf8');
            git(cwd, 'add', 'feature.txt');
            git(cwd, 'commit', '--quiet', '-m', 'commit the feature');
            await writeFile(join(cwd, '文档 left behind.md'), 'forgotten\n', 'utf8');
            result = 'Committed the change.';
          }
        }
        yield createEvent('done', this.agent, {
          status: 'success', result, resumeToken: 'fixture', usage: { toolUses: 0 }, durationMs: 1,
        }, 'transport');
      }
      async isAvailable() {
        return true;
      }
    }
    const configPath = join(dir, 'playbook.config.yaml');
    await writeFile(configPath, [
      'captain: { adapter: claude, model: captain-model }',
      'players:',
      '  dev.coder: { adapter: claude, model: coder-model }',
      '  dev.reviewer: { adapter: claude, model: reviewer-model }',
      'playbooks:',
      '  code:',
      '    from: mod://code',
      '    roles: { coder: dev.coder }',
      '  review:',
      '    from: mod://review',
      '    roles: { coder: dev.coder, reviewer: dev.reviewer }',
      '',
    ].join('\n'), 'utf8');
    const report = async (...argv: string[]) => {
      const stdout = writer();
      const stderr = writer();
      const { code } = await runPlaybookCli({
        argv: ['run', ...argv],
        userConfigPath: configPath,
        env: { ANTHROPIC_API_KEY: 'a' },
        loadModule: async (specifier: string) => ({
          default: specifier === 'mod://code' ? codePlaybookRegistryEntry : reviewPlaybookRegistryEntry,
        }),
        adapterImports: { claude: async () => LitteringAdapter } as any,
        createCaptainRuntime: scriptedCaptainRuntime([]),
        getAgentRuntimeReadiness: async () => [],
        cwd,
        sessionsDir: join(dir, 'sessions'),
        stdout,
        stderr,
      });
      expect(code, stderr.text()).toBe(0);
      return stdout.text().trim().split('\n');
    };

    const base = git(cwd, 'rev-parse', 'HEAD');
    const first = await report('/code add the feature');
    expect(first.slice(0, 3)).toEqual([
      'The turn has ended.',
      '',
      '✕ runtime-defect: the step failed with the error `The check of the committed work refused it again. '
        + "Where the reason below is cut, this step's record holds more of it. Left uncommitted: 文档 left behind.md "
        + `Commit the work on top of ${base} and leave nothing of it uncommitted.\`.`,
    ]);
    // Coder did the work and one correction.
    expect(players).toHaveLength(2);

    expect(await report('--continue', 'Retry the check.')).toEqual(first);
    expect(players).toHaveLength(2);
  }), 30_000);
});
