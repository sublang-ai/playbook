// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// troubleshooting-16: the run outline every decision digest carries, drawn
// from the replay record the real session host writes. Everything but the
// provider is real: the store and its lease, the replay record, the shell,
// the compiled session Captain, CODE and REVIEW, and Git. A small wrapper
// playbook runs one script step and then calls CODE, whose coder commits and
// whose REVIEW stops when its reviewer's transport fails.

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createEvent, type AgentAdapter, type AgentEvent, type AgentOptions } from '@sublang/cligent';
import { describe, expect, it } from 'vitest';
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime } from '../../../src/xstate-runtime.js';
import codeEntry from '../../code/playbooks/code/code.playbook/code.registry.js';
import reviewEntry from '../../review/playbooks/review/review.playbook/review.registry.js';
import { loadLaunchPlan } from './bin/launch-config.js';
import { executionConfigFromPlan } from './bin/run.js';
import { createSessionStore } from './session-store.js';
import { openSessionHost } from './session-host.js';

const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
  (await exec('git', ['-c', 'commit.gpgsign=false', ...args], { cwd })).stdout.trim();

const DECISION = 'Select exactly one action from the closed set';
const CLOSING = 'An action just settled for the current Boss turn';
const SCRIPT_OUTPUT = 'PLANTED-SCRIPT-OUTPUT';
const CODER_TEXT = 'PLANTED-CODER-PROSE: the direct change is committed.';
const CHECK_COMMAND = `echo ${SCRIPT_OUTPUT}; test -n checked`;

const gateFactory = createXStatePlaybookRuntime(
  createMachine({
    initial: 'ready',
    context: { task: '', lastError: undefined as unknown },
    states: {
      ready: {
        meta: { playbook: { stateId: 'ready', description: 'Wait for a change request' } },
        tags: ['playbook.parked'],
        on: { START: { target: 'check', actions: assign({ task: ({ event }) => event.text }) } },
      },
      check: {
        meta: { playbook: { stateId: 'check', description: 'Check the worktree before coding' } },
        tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: () => ({
            stateId: 'check',
            sourceItem: 'GATE-2',
            command: CHECK_COMMAND,
            values: {},
            result: { checked: 'The command exited zero.', unchecked: 'The command exited nonzero.' },
          }),
          onDone: [
            { guard: ({ event }) => (event.output as { guard: string }).guard === 'checked', target: 'delegate' },
            { target: 'failed', actions: assign({ lastError: () => new Error('check failed') }) },
          ],
          onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
        },
      },
      delegate: {
        meta: { playbook: { stateId: 'delegate', description: 'Have CODE make the change' } },
        tags: ['playbook.suspended'],
        invoke: {
          src: 'playbook',
          input: ({ context }) => ({ stateId: 'delegate', sourceItem: 'GATE-3', playbookId: 'code', text: context.task }),
          onDone: 'done',
          onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
        },
      },
      failed: {
        meta: { playbook: { stateId: 'failed', description: 'The change failed' } },
        tags: ['playbook.parked'],
      },
      done: { meta: { playbook: { stateId: 'done', description: 'The change is made' } }, type: 'final' },
    },
  }),
  {
    label: 'gate',
    compat: { artifactSchema: 4, runtimeAbi: 1 },
    snapshotOptions: () => ({}),
    entryEvent: { type: 'START', textField: 'text' },
    roleStates: {},
    outcomeAuthority: { governedPlayerStates: {} },
  },
);
const gateEntry = {
  id: 'gate',
  command: 'gate',
  intent: 'Check the worktree, then have CODE make the change',
  artifactSchema: 4,
  runtimeProfile: { kind: 'shared-factory', compat: gateFactory.compat },
  requiredRoleIds: [],
  concurrentRoleSets: [],
  validateOptions: (value: unknown) => value ?? {},
  createRuntime: (options: unknown) => gateFactory(options),
};

interface Run {
  readonly decisionPrompts: string[];
}

async function stopAfterThreeSteps(supplyRecord: boolean): Promise<Run> {
  const dir = await mkdtemp(join(tmpdir(), 'run-outline-'));
  const cwd = join(dir, 'repository');
  const decisionPrompts: string[] = [];
  let decisions = 0;
  class Adapter implements AgentAdapter {
    readonly agent = 'claude-code';
    async *run(prompt: string, options?: AgentOptions): AsyncGenerator<AgentEvent> {
      let result: string;
      if (prompt.includes('Check whether existing instructions already answer')) {
        result = '{"instructionIndex":null}';
      } else if (prompt.includes(DECISION)) {
        decisionPrompts.push(prompt);
        decisions += 1;
        result = decisions === 1
          ? JSON.stringify({ action: 'start', playbookId: 'gate', input: 'Make the direct change.' })
          : JSON.stringify({ action: 'respond', text: 'The review stopped; its reviewer could not be reached.' });
      } else if (prompt.includes(CLOSING)) {
        result = 'The review stopped.';
      } else if (prompt.includes('This is hidden control work.')) {
        result = JSON.stringify({ guard: 'directImplementation' });
      } else if (options?.model === 'synthetic-reviewer') {
        throw new Error('Injected Reviewer transport failure');
      } else if (prompt.replace(/^Role: [^\n]*\n[^\n]*\n\n/, '').startsWith('First determine whether')) {
        await writeFile(join(cwd, 'feature.txt'), 'done\n');
        await git(cwd, 'add', 'feature.txt');
        await git(cwd, 'commit', '-qm', 'feat: make the direct change');
        result = CODER_TEXT;
      } else throw new Error(`Unexpected fixture call: ${prompt.slice(0, 90)}`);
      yield createEvent('done', this.agent, {
        status: 'success', result, resumeToken: 'deterministic-conversation', usage: { toolUses: 0 }, durationMs: 1,
      }, 'transport:success');
    }
  }
  try {
    await mkdir(cwd);
    await git(cwd, 'init', '--quiet');
    await git(cwd, 'config', 'user.name', 'Fixture');
    await git(cwd, 'config', 'user.email', 'fixture@example.invalid');
    await writeFile(join(cwd, 'base.txt'), 'baseline\n');
    await git(cwd, 'add', '--all');
    await git(cwd, 'commit', '-qm', 'baseline');
    const loadModule = async (specifier: string) => ({
      default: specifier.includes('gate') ? gateEntry : specifier.includes('/code/') ? codeEntry : reviewEntry,
    });
    const configPath = join(dir, 'playbook.config.yaml');
    await writeFile(configPath, `captain: { adapter: claude, model: synthetic-captain }\nplayers:\n  dev.coder: { adapter: claude, model: synthetic-coder }\n  dev.reviewer: { adapter: claude, model: synthetic-reviewer }\nplaybooks:\n  gate:\n    from: "mod://gate"\n    roles: {}\n  code:\n    from: "@sublang/playbook/code/registry"\n    roles: { coder: dev.coder }\n  review:\n    from: "@sublang/playbook/review/registry"\n    roles: { coder: dev.coder, reviewer: dev.reviewer }\n`);
    const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
    const real = createSessionStore({ sessionsDir: join(dir, 'sessions') });
    // A host whose lease cannot read its replay record supplies none.
    const store = supplyRecord ? real : {
      ...real,
      acquire: async (sessionId: string) => {
        const { readStream: _withheld, ...lease } = await real.acquire(sessionId);
        return lease as typeof lease & { readStream: never };
      },
    };
    const adapterImports = { claude: async () => Adapter } as never;
    const controller = await openSessionHost({ store, mode: 'new', cwd, config, loadModule, adapterImports });
    try {
      await controller.handleBossTurn('Check the worktree, then make the direct change.');
      await controller.handleBossTurn('What happened?');
      await controller.handleBossTurn('Why did it stop?');
    } finally {
      await controller.dispose();
    }
    return { decisionPrompts };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const outlineOf = (prompt: string): string | undefined =>
  prompt.includes('[Run outline]')
    ? prompt.split('[Run outline]\n')[1]!.split('\n\n[Catalog digest]')[0]
    : undefined;

describe('the run outline from the real session host (troubleshooting-16)', () => {
  it('lists the script step, the nested runs and the player step in order in every later decision', async () => {
    const run = await stopAfterThreeSteps(true);
    expect(run.decisionPrompts).toHaveLength(3);
    // The first decision was made while no run was engaged.
    expect(outlineOf(run.decisionPrompts[0]!)).toBeUndefined();
    const outlines = run.decisionPrompts.slice(1).map(outlineOf);
    expect(outlines[0]).toBeDefined();
    expect(outlines[1]).toBe(outlines[0]);
    const lines = outlines[0]!.split('\n');
    expect(lines[0]).toBe(`- Check the worktree before coding — script \`${CHECK_COMMAND}\` exited 0`);
    expect(lines[1]).toMatch(/^- Have CODE make the change — nested run of \/code, not returned$/);
    // CODE readies the repository, observes the folder, works, checks the work
    // and has it reviewed; REVIEW reads the commit and calls its Reviewer.
    const script = '.+ — script `.+` exited 0';
    for (const [index, line] of [
      `  - ${script}`,
      `  - ${script}`,
      '  - .+ — role coder, player dev\\.coder; result directImplementation',
      `  - ${script}`,
      '  - .+ — nested run of /review, not returned',
      `    - ${script}`,
      '    - .+ — role reviewer, player dev\\.reviewer; failed: [a-z-]+',
    ].entries()) expect(lines[index + 2]).toMatch(new RegExp(`^${line}$`));
    expect(lines).toHaveLength(9);
    const text = outlines[0]!;
    for (const planted of [CODER_TEXT, 'GATE-2', 'GATE-3', 'player-1', 'playbook-1', 'delegate', 'firstPhase']) {
      expect(text).not.toContain(planted);
    }
    expect(text.replace(CHECK_COMMAND, '')).not.toContain(SCRIPT_OUTPUT);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
    expect(text).not.toContain('Injected Reviewer transport failure');
  }, 120_000);

  it('composes no outline where the host supplies no record', async () => {
    const run = await stopAfterThreeSteps(false);
    expect(run.decisionPrompts).toHaveLength(3);
    for (const prompt of run.decisionPrompts) expect(prompt).not.toContain('[Run outline]');
  }, 120_000);
});
