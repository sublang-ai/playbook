// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEvent, type AgentOptions } from '@sublang/cligent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import branch from '../../branch/playbooks/branch/branch.playbook/branch.registry.js';
import decide from '../../decide/playbooks/decide/decide.playbook/decide.registry.js';
import dev from '../../dev/playbooks/dev/dev.playbook/dev.registry.js';
import inspect from '../../inspect/playbooks/inspect/inspect.playbook/inspect.registry.js';
import pr from '../../pr/playbooks/pr/pr.playbook/pr.registry.js';
import review from '../../review/playbooks/review/review.playbook/review.registry.js';
import {
  createManagedInteractiveLifecycle,
  MANAGED_INTERACTIVE_PAYLOAD_KIND,
  MANAGED_INTERACTIVE_PAYLOAD_SCHEMA_VERSION,
} from './bin/interactive-session.js';
import {
  loadLaunchPlan,
  loadSelectedLaunchPlanDataOnly,
  PLAYBOOK_CAPTAIN_MODULE,
  projectHostAgent,
} from './bin/launch-config.js';
import { runPlaybookCli } from './bin/playbook.js';
import { captainOptionsFromConfig, executionConfigFromPlan } from './bin/run.js';
import code from '../../code/playbooks/code/code.playbook/code.registry.js';
import { setupDeliveryRemote } from './fixtures/dev-delivery-github.mjs';
import { AFTER_PR_MARKER, wrapPrDeliveryRegistry, type PrDeliveryFaultScenario } from './test-support/pr-delivery-faults.js';
import { preparePrDeliveryScenario, type PrDeliveryPath } from './test-support/pr-delivery-scenario.js';
import { discardSessionUncertain, openSessionHost } from './session-host.js';
import { createSessionStore } from './session-store.js';
import type { PlaybookHostConstructionCapabilities } from './playbook-captain.js';

const registries = { branch, code, decide, dev, inspect, pr, review };
type Id = keyof typeof registries;
type Registry = (typeof registries)[Id];
const frontEnds = ['headless', 'managed'] as const;
const unpreparedKinds = ['plain', 'unborn'] as const;
const fixtures = frontEnds.flatMap((frontEnd) => unpreparedKinds.map((kind) => [frontEnd, kind] as const));
const dirs: string[] = [];
const caller = 'Exercise the test workflow on local material.';

const markers = {
  afterPr: AFTER_PR_MARKER,
  analyst: 'Plan which playbooks run for this request',
  inspect: 'Inspect the requested material',
  branch: 'Name the delivery branch in a short, read-only reply.',
  code: 'First determine whether',
  task: 'Implement exactly its next unfinished task',
  diagnosis: 'Diagnose the check wait on the pinned pull request',
  proposals: 'Propose a concise design',
  synthesis: 'Synthesize your independent proposal',
  review: 'Begin the review.',
  reviewDisposition: 'Accept or rebut each finding against the request.',
  reviewAgain: 'Review the same committed scope',
  pr: 'Identify the delivery on GitHub',
} as const;
type Step = keyof typeof markers;
type PlayerReply = { text: string; outcome: object };

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function repositoryEntryFixture(
  frontEnd: (typeof frontEnds)[number] | 'embedded',
  repoKind: (typeof unpreparedKinds)[number] | 'committed',
  ids: readonly Id[],
  hooks: {
    configuredModules?: boolean;
    wrapRegistry?: (entry: Registry) => Registry;
  } = {},
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'captain-repository-entry-')));
  dirs.push(root);
  const cwd = join(root, 'worktree');
  const workDir = join(root, 'managed');
  const templates = join(root, 'templates');
  const gitConfig = join(root, 'gitconfig');
  await Promise.all([cwd, workDir, templates].map((path) => mkdir(path)));
  await writeFile(gitConfig, [
    '[user]',
    '\tname = Entry Fixture',
    '\temail = entry@example.test',
    '\tuseConfigOnly = true',
    '[init]',
    '\tdefaultBranch = main',
    '',
  ].join('\n'));
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
  }
  vi.stubEnv('GIT_CONFIG_GLOBAL', gitConfig);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('GIT_TEMPLATE_DIR', templates);
  vi.stubEnv('GIT_CEILING_DIRECTORIES', root);
  vi.stubEnv('XDG_STATE_HOME', join(root, 'state'));
  const git = (...args: string[]) => execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const head = () => {
    const result = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], {
      cwd, encoding: 'utf8',
    });
    return result.status === 0 ? result.stdout.trim() : undefined;
  };
  if (repoKind !== 'plain') git('init', '-q');
  if (repoKind === 'committed') git('commit', '--allow-empty', '-qm', 'Existing fixture commit');
  function expectUnprepared() {
    expect(existsSync(join(cwd, '.git'))).toBe(repoKind !== 'plain');
    expect(head()).toBeUndefined();
  }

  const modules = hooks.configuredModules ? {} : Object.fromEntries(ids.map((id) => [
    id, fileURLToPath(new URL(`../../${id}/playbooks/${id}/${id}.playbook/${id}.registry.js`, import.meta.url)),
  ]));
  const imports = new Map(ids.map((id) => [
    hooks.configuredModules
      ? `@sublang/playbook/${id}/registry`
      : new URL(`../../${id}/playbooks/${id}/${id}.playbook/${id}.registry.js`, import.meta.url).href,
    id,
  ]));
  const loaded: string[] = [];
  const loadModule = async (specifier: string) => {
    if (!imports.has(specifier)) throw new Error(`Unexpected registry import ${specifier}`);
    const { default: entry } = await import(specifier) as { default: Registry };
    loaded.push(specifier);
    return { default: hooks.wrapRegistry?.(entry) ?? entry };
  };
  const userConfigPath = join(root, 'playbook.config.yaml');
  const roles = new Set(ids.flatMap((id) => [...registries[id].requiredRoleIds]));
  const configText = [
    'captain: { adapter: claude, model: captain }',
    'players:',
    ...[...roles].map((role) => `  ${role}: { adapter: claude, model: ${role} }`),
    'playbooks:',
    ...ids.flatMap((id) => [
      `  ${id}:`,
      ...(hooks.configuredModules ? [`    from: "@sublang/playbook/${id}/registry"`] : []),
      `    roles: { ${registries[id].requiredRoleIds.map((role) => `${role}: ${role}`).join(', ')} }`,
    ]),
    '',
  ].join('\n');
  await writeFile(userConfigPath, configText);
  const store = createSessionStore({ sessionsDir: join(root, 'sessions') });
  const calls: { step: Step; role: string | undefined; head: string | undefined }[] = [];
  const proposalJudgments: string[] = [];
  const judgments = new Map<string, object>();
  let analystRoute: 'code' | 'discussion' = 'code';
  let discussionAnswered = false;
  let chatAction: { action: 'respond'; text: string } | { action: 'deliver' } = {
    action: 'respond', text: 'We can discuss the workflow.',
  };
  const capture = {
    onPlayer: undefined as ((step: Step, role: string | undefined) => void | Promise<void>) | undefined,
    replyForPlayer: undefined as ((step: Step, prompt: string) => PlayerReply | undefined | Promise<PlayerReply | undefined>) | undefined,
    closingReply: 'The fixture workflow settled.',
    closingPrompts: [] as string[],
  };
  let writeNumber = 0;
  let providerCalls = 0;
  let providerAvailable = true;
  class EntryAdapter {
    readonly agent = 'claude-code';
    async *run(prompt: string, options?: AgentOptions) {
      providerCalls++;
      if (!providerAvailable) throw new Error('Provider unavailable during close or reopen.');
      let result: string;
      if (prompt.includes('An action just settled for the current Boss turn')) {
        capture.closingPrompts.push(prompt);
        result = capture.closingReply;
      } else if (prompt.includes('Select exactly one action from the closed set')) {
        result = JSON.stringify(chatAction);
      } else if (prompt.includes('Check whether existing instructions already answer')) {
        result = '{"instructionIndex":null}';
      } else if (prompt.includes('Classify the following Boss message')) {
        result = '{"type":"BOSS_REPLY"}';
      } else if (prompt.includes('This is hidden control work.')) {
        const judgment = [...judgments].reverse().find(([text]) => prompt.includes(text));
        if (judgment === undefined) throw new Error(`Unexpected judge call: ${prompt}`);
        if (judgment[0].startsWith('Proposal from ')) {
          expectUnprepared();
          proposalJudgments.push(judgment[0]);
        }
        result = JSON.stringify(judgment[1]);
      } else if (prompt.startsWith('You are Captain preparing an interrupted playbook')) {
        result = JSON.stringify({ status: 'blocked', summary: 'The step needs a repository commit.' });
      } else {
        const step = (Object.keys(markers) as Step[]).find((name) => prompt.includes(markers[name]));
        if (step === undefined || options?.model === 'captain') throw new Error(`Unexpected provider call: ${prompt}`);
        const role = options?.model;
        calls.push({ step, role, head: head() });
        await capture.onPlayer?.(step, role);
        const player = await capture.replyForPlayer?.(step, prompt) ?? await playerReply(step, role);
        judgments.set(player.text, player.outcome);
        result = player.text;
      }
      yield createEvent('done', this.agent, {
        status: 'success', result, resumeToken: options?.resume ?? randomUUID(),
        usage: { toolUses: 0 }, durationMs: 1,
      });
    }
  }

  async function playerReply(step: Step, role: string | undefined): Promise<PlayerReply> {
    switch (step) {
      case 'analyst':
        if (analystRoute === 'code') {
          const text = 'code: Existing requirements settle this local work.';
          return { text, outcome: { guard: 'code' } };
        }
        if (discussionAnswered) return { text: 'discussion complete', outcome: { guard: 'discussionComplete' } };
        discussionAnswered = true;
        const question = 'Should we discuss the change or implement it?';
        return { text: question, outcome: { guard: 'needsBossReply' } };
      case 'inspect':
        return { text: 'The inspected material is local.', outcome: { guard: 'completed', status: 'complete' } };
      case 'branch': {
        return { text: 'The fixture has no delivery remote.', outcome: { guard: 'refused' } };
      }
      case 'pr': {
        const text = 'Publication stopped because the fixture has no configured remote.';
        return { text, outcome: { guard: 'notPublished' } };
      }
      case 'review':
        return {
          text: 'The review is complete and there are no unsettled findings.',
          outcome: { guard: 'noFindings' },
        };
      case 'proposals': {
        const text = `Proposal from ${role}: Keep the fixture data local.`;
        return { text, outcome: { guard: 'proposed' } };
      }
      case 'task':
      case 'diagnosis':
      case 'afterPr':
      case 'reviewDisposition':
      case 'reviewAgain':
        throw new Error(`Missing fixture response for ${step}`);
      case 'code':
      case 'synthesis': {
        const file = `player-${++writeNumber}.txt`;
        await writeFile(join(cwd, file), 'Player-authored content.\n');
        git('add', '--all');
        git('commit', '-qm', `Player wrote ${file}`);
        const text = `Committed ${file} at ${head()}`;
        return {
          text,
          outcome: {
            guard: step === 'code' ? 'directCommit' : 'committed',
          },
        };
      }
    }
  }

  const adapterImports = { claude: async () => EntryAdapter };
  async function openEmbedded(sessionId?: string, records: any[] = [], sessionStore = store) {
    return openSessionHost({
      store: sessionStore, cwd, loadModule, adapterImports,
      ...(sessionId
        ? { mode: 'continue', sessionId }
        : { mode: 'new', plan: await loadLaunchPlan({ userConfigPath, modules, loadModule }) }),
      observers: [{ onRecord(record: unknown) { records.push(record); } }],
    });
  }
  async function turn(input: string, selected?: string, runtimeAction?: string) {
    const importsBefore = loaded.length;
    let sessionId: string;
    let stderr = '';
    const records: any[] = [];
    if (frontEnd === 'headless') {
      const args = selected
        ? ['--session', selected]
        : Object.entries(modules).map(([id, path]) => `--module=${id}=${path}`);
      const result = await runPlaybookCli({
        argv: ['run', '--no-provision', ...args, input],
        cwd, userConfigPath, sessionStore: store, loadModule, adapterImports,
        env: { ANTHROPIC_API_KEY: 'fixture-only' },
        getAgentRuntimeReadiness: async () => [],
        stdout: { write() { return true; } },
        stderr: { write(text: string) { stderr += text; return true; } },
      });
      expect(result.code, stderr).toBe(0);
      sessionId = result.sessionId;
    } else if (frontEnd === 'embedded') {
      const host = await openEmbedded(selected, records);
      sessionId = host.sessionId;
      try {
        if (runtimeAction === undefined) {
          await host.handleBossTurn(input);
        } else {
          expect(host.listRuntimeActions()).toContainEqual(expect.objectContaining({
            id: runtimeAction, standing: 'ready',
          }));
          await host.submitRuntimeAction(runtimeAction);
        }
      } finally {
        await host.dispose();
      }
    } else {
      sessionId = selected ?? randomUUID();
      const plan = selected
        ? await loadSelectedLaunchPlanDataOnly({
            userConfigPath, structuralProjection: (await store.read(selected))!.structuralProjection,
          })
        : await loadLaunchPlan({ userConfigPath, modules, loadModule });
      const config = executionConfigFromPlan(plan);
      const lifecycle = createManagedInteractiveLifecycle({
        schemaVersion: MANAGED_INTERACTIVE_PAYLOAD_SCHEMA_VERSION,
        kind: MANAGED_INTERACTIVE_PAYLOAD_KIND,
        mode: selected ? 'selected' : 'fresh',
        sessionId, cwd, sessionsDir: store.sessionsDir, noProvision: true,
        executionProjection: config, workDir, workDirOwnedByLauncher: false,
        readinessPath: join(workDir, 'ready'),
        inputGatePath: join(workDir, 'input-gate'),
        inputActivePath: join(workDir, 'input-active'),
        shutdownRequestPath: join(workDir, 'shutdown-request'),
        shutdownCompletePath: join(workDir, 'shutdown-complete'),
      }, { sessionStore: store, loadModule, adapterImports });
      const runtime = await lifecycle.initializeRuntime({
        sessionId, cwd,
        config: {
          captain: {
            ...projectHostAgent(config.captain), from: PLAYBOOK_CAPTAIN_MODULE,
            options: captainOptionsFromConfig(config),
          },
          players: config.players.map(({ id, ...agent }) => ({ id, ...projectHostAgent(agent) })),
        },
        observers: [{ onRecord(record: unknown) { records.push(record); } }],
      });
      try {
        await lifecycle.beforeNonEmptyTurn({ sessionId, prompt: input });
        await runtime.runBossTurn(input);
        const replies = records.filter(({ type }) => type === 'captain_reply');
        const terminal = records.find(({ type }) => type === 'turn_finished' || type === 'turn_aborted');
        await lifecycle.afterTurn({ sessionId, prompt: input, replies, terminal });
      } finally {
        await runtime.dispose();
        await lifecycle.shutdown();
      }
    }
    const saved = await store.read(sessionId);
    expect(saved?.state).toBe('settled');
    const stream = await store.readStream(sessionId);
    const replay = stream.entries.map(({ record }) => record);
    const status = (record: any) => record.type === 'captain_status' && record.data?.repositoryEntry;
    const start = replay.findLastIndex((record) => record.type === 'turn_started');
    const currentReplay = replay.slice(start < 0 ? 0 : start);
    const setup = currentReplay.filter(status);
    if (frontEnd !== 'headless') {
      expect(records.filter(status).map(({ turnId, message, data }) => ({ turnId, message, data })))
        .toEqual(setup.map(({ turnId, message, data }) => ({ turnId, message, data })));
    }
    else for (const record of setup) expect(stderr).toContain(record.message);
    const recorded = saved!.structuralProjection.catalog;
    for (const [url, id] of imports) {
      expect(recorded[id].from).toBe(url);
      expect(loaded.slice(importsBefore)).toContain(url);
    }
    expect(await readFile(userConfigPath, 'utf8')).toBe(configText);
    return { sessionId, saved: saved!, setup, replay: currentReplay, records };
  }
  return {
    cwd, gitConfig, store, calls, turn, git, head, expectUnprepared, capture, proposalJudgments,
    openEmbedded, providerCalls: () => providerCalls, refuseProvider() { providerAvailable = false; },
    discuss() { analystRoute = 'discussion'; },
    deliver() { chatAction = { action: 'deliver' }; },
  };
}

it('retries partial Git setup after reopening an embedded session from its recorded modules', async () => {
  const f = await repositoryEntryFixture('embedded', 'plain', ['code', 'review']);
  const gitConfig = await readFile(f.gitConfig);
  await writeFile(f.gitConfig, '[user]\n\tuseConfigOnly = true\n[init]\n\tdefaultBranch = main\n');

  const failed = await f.turn(`/code ${caller}`);
  expect(existsSync(join(f.cwd, '.git'))).toBe(true);
  expect(f.head()).toBeUndefined();
  expect(f.calls).toEqual([]);
  expect(failed.saved.effectLedger.boundaries).toEqual([]);
  expect(failed.saved.snapshot).toMatchObject({
    mode: 'engaged.parked',
    lastError: {
      cause: {
        code: 'repository-entry-failed',
        evidence: { phase: 'root', reason: expect.stringMatching(/identity|email/i) },
      },
    },
  });
  expect(failed.saved.snapshot.frames?.at(-1)?.runtime).toMatchObject({
    state: { stateId: 'failed' },
    recoveryCheckpoint: { stateId: 'firstPhase', call: { exchanges: 0 } },
  });
  expect(failed.setup).toEqual([expect.objectContaining({
    message: expect.stringContaining('Initialized Git'),
    data: { repositoryEntry: { initialized: true, worktree: f.cwd } },
  })]);
  const setupIndex = failed.replay.indexOf(failed.setup[0]);
  const replyIndex = failed.replay.findIndex((record) =>
    record.type === 'captain_reply' && record.text.includes('✕ repository-entry-failed'));
  expect(setupIndex).toBeGreaterThanOrEqual(0);
  expect(replyIndex).toBeGreaterThan(setupIndex);

  await writeFile(f.gitConfig, gitConfig);
  const recovered = await f.turn('', failed.sessionId, 'retry:START_CODE');
  const baseline = f.git('rev-list', '--max-parents=0', 'HEAD');
  expect(f.git('rev-list', '--parents', baseline)).toBe(baseline);
  expect(f.git('ls-tree', '-r', baseline)).toBe('');
  expect(f.git('rev-parse', 'HEAD^')).toBe(baseline);
  expect(recovered.setup).toEqual([expect.objectContaining({
    message: expect.stringContaining(baseline),
    data: { repositoryEntry: { initialized: false, worktree: f.cwd, emptyRoot: baseline } },
  })]);
  expect(f.calls.map(({ step }) => step)).toEqual(['code', 'review']);
  expect(f.calls[0]?.head).toBe(baseline);
  expect(recovered.saved.effectLedger.boundaries[0]).toMatchObject({
    sourceStateId: 'firstPhase', baseline: { head: baseline },
  });
});

describe('repository entry through both Captain hosts (playbook-cli-113)', () => {
  it.each(fixtures)('%s leaves %s worktrees untouched during chat, inspection and DEV discussion', async (frontEnd, kind) => {
    const f = await repositoryEntryFixture(frontEnd, kind, ['dev', 'inspect']);
    f.capture.onPlayer = () => f.expectUnprepared();
    const chat = await f.turn('Explain how the local workflow works.');
    f.expectUnprepared();
    const inspection = await f.turn(`/inspect ${caller}`, chat.sessionId);
    f.expectUnprepared();
    f.discuss();
    const planning = await f.turn('/dev Help me decide whether I want implementation.');
    f.expectUnprepared();
    f.deliver();
    const discussed = await f.turn('Discussion only, please.', planning.sessionId);
    f.expectUnprepared();
    expect(f.calls.map(({ step }) => step)).toEqual(['inspect', 'analyst', 'analyst']);
    expect(planning.saved.snapshot.mode).toBe('engaged.parked');
    expect(discussed.saved.snapshot.mode).toBe('chat');
    for (const turn of [chat, inspection, planning, discussed]) expect(turn.setup).toEqual([]);
  });

  it.each(fixtures)('%s refuses CODE and DECIDE before entering %s worktrees when REVIEW is absent', async (frontEnd, kind) => {
    const f = await repositoryEntryFixture(frontEnd, kind, ['code', 'decide'], { configuredModules: true });
    for (const id of ['code', 'decide']) {
      const turn = await f.turn(`/${id} ${caller}`);
      expect(turn.saved.snapshot.lastSettlementStatus).toBe('rejected');
      expect(turn.saved.effectLedger.boundaries).toEqual([]);
      expect(turn.setup).toEqual([]);
      f.expectUnprepared();
    }
    expect(f.calls).toEqual([]);
  });

  it.each(fixtures)('%s requires an existing commit for direct BRANCH, REVIEW and PR in %s worktrees', async (frontEnd, kind) => {
    const ids = ['branch', 'review', 'pr'] as const;
    const f = await repositoryEntryFixture(frontEnd, kind, ids);
    const chat = await f.turn('Explain branch delivery.');
    for (const id of ids) {
      const turn = await f.turn(`/${id} ${caller}`, id === 'branch' ? chat.sessionId : undefined);
      expect(turn.saved.snapshot.mode).toBe('engaged.parked');
      expect(turn.saved.snapshot.lastError).toMatchObject({
        cause: {
          code: 'repository-entry-failed',
          evidence: { phase: 'target', reason: expect.stringMatching(/requires.*commit/i) },
        },
      });
      if (id === 'review') {
        expect(turn.saved.snapshot.frames?.at(-1)?.runtime).toMatchObject({
          state: { stateId: 'failed' },
          recoveryCheckpoint: { stateId: 'firstReview', call: { exchanges: 0 } },
        });
      }
      expect(turn.saved.effectLedger.boundaries).toEqual([]);
      expect(turn.setup).toEqual([]);
      f.expectUnprepared();
    }
    expect(f.calls).toEqual([]);
    if (kind === 'plain') f.git('init', '-q');
    f.git('commit', '--allow-empty', '-qm', 'Existing committed work');
    const head = f.head();
    for (const id of ids) {
      const turn = await f.turn(`/${id} ${caller}`);
      expect(f.head()).toBe(head);
      expect(turn.setup).toEqual([]);
      const stateId = { branch: 'createBranch', review: 'firstReview', pr: 'openPullRequest' }[id];
      expect(turn.saved.effectLedger.boundaries.findLast(({ playbookId }) => playbookId === id))
        .toMatchObject({ sourceStateId: stateId, baseline: { head } });
    }
    expect(f.calls).toEqual([
      { step: 'branch', role: 'coder', head },
      { step: 'review', role: 'reviewer', head },
      { step: 'pr', role: 'coder', head },
    ]);
  });

  it.each(fixtures)('%s attributes the first CODE baseline and following commit separately in %s worktrees', async (frontEnd, kind) => {
    const f = await repositoryEntryFixture(frontEnd, kind, ['code', 'dev', 'review']);
    const chat = await f.turn('Explain local changes.');
    f.expectUnprepared();
    await writeFile(join(f.cwd, 'pre-existing.txt'), 'Boss content.\n');
    const request = kind === 'plain' ? `/code ${caller}` : `/dev ${caller}`;
    const entry = await f.turn(request, chat.sessionId);
    const head = f.head()!;
    const baseline = f.git('rev-list', '--max-parents=0', 'HEAD');
    expect(f.git('ls-tree', '-r', baseline)).toBe('');
    expect(f.git('rev-list', '--parents', baseline)).toBe(baseline);
    expect(f.git('rev-parse', 'HEAD^')).toBe(baseline);
    expect(entry.setup).toEqual([
      expect.objectContaining({
        turnId: expect.any(Number),
        message: expect.stringContaining(baseline),
        data: { repositoryEntry: { initialized: kind === 'plain', worktree: f.cwd, emptyRoot: baseline } },
      }),
    ]);
    expect(String(entry.setup[0]?.message).includes('Initialized Git')).toBe(kind === 'plain');
    const codeDispatch = entry.replay.findIndex(({ type, prompt }) =>
      type === 'player_prompt' && typeof prompt === 'string' && prompt.includes(markers.code));
    expect(codeDispatch).toBeGreaterThan(entry.replay.indexOf(entry.setup[0]!));
    expect(f.calls.map(({ step }) => step)).toEqual(kind === 'plain' ? ['code', 'review'] : ['analyst', 'code', 'review']);
    expect(f.calls.find(({ step }) => step === 'code')?.head).toBe(baseline);
    const authoringBoundaries = entry.saved.effectLedger.boundaries.filter(({ playbookId }) => playbookId !== 'dev');
    expect(authoringBoundaries.map(({ playbookId, sourceStateId }) => [playbookId, sourceStateId]))
      .toEqual([['code', 'firstPhase'], ['review', 'firstReview']]);
    expect(authoringBoundaries[0]).toMatchObject({
      baseline: { head: baseline },
      physicalReceipt: { classification: 'one-descendant-commit', commitOid: head, preExisting: { absorbed: ['pre-existing.txt'] } },
    });
    const repeated = await f.turn(`/code ${caller}`, entry.sessionId);
    expect(repeated.setup).toEqual([]);
    expect(f.git('rev-list', '--max-parents=0', 'HEAD')).toBe(baseline);
  });

  it.each(fixtures)('%s defers DECIDE entry until both proposals finish in %s worktrees', async (frontEnd, kind) => {
    const f = await repositoryEntryFixture(frontEnd, kind, ['decide', 'review']);
    const chat = await f.turn('Explain the design discussion.');
    f.capture.onPlayer = (step) => {
      if (step === 'proposals') f.expectUnprepared();
      if (step === 'synthesis') {
        expect(f.proposalJudgments.slice().sort()).toEqual([
          'Proposal from coder: Keep the fixture data local.',
          'Proposal from reviewer: Keep the fixture data local.',
        ]);
        expect(f.git('rev-list', '--count', 'HEAD')).toBe('1');
        expect(f.git('ls-tree', '-r', 'HEAD')).toBe('');
      }
    };
    const turn = await f.turn(`/decide ${caller}`, chat.sessionId);
    const baseline = f.git('rev-parse', 'HEAD^');
    expect(turn.setup).toHaveLength(1);
    expect(turn.setup[0]?.data).toEqual({ repositoryEntry: {
      initialized: kind === 'plain', worktree: f.cwd, emptyRoot: baseline,
    } });
    const setupIndex = turn.replay.indexOf(turn.setup[0]!);
    const proposalDispatches = turn.replay.slice(0, setupIndex).filter(({ type, prompt }) =>
      type === 'player_prompt' && typeof prompt === 'string' && prompt.includes(markers.proposals));
    expect(proposalDispatches).toHaveLength(2);
    expect(turn.replay.findIndex(({ type, prompt }) =>
      type === 'player_prompt' && typeof prompt === 'string' && prompt.includes(markers.synthesis)))
      .toBeGreaterThan(setupIndex);
    expect(f.calls.map(({ step }) => step)).toEqual(['proposals', 'proposals', 'synthesis', 'review']);
    expect(turn.saved.effectLedger.boundaries.find(({ sourceStateId }) => sourceStateId === 'synthesizeCommit'))
      .toMatchObject({ baseline: { head: baseline }, physicalReceipt: { commitOid: f.head() } });
    expect(turn.saved.effectLedger.boundaries.find(({ playbookId }) => playbookId === 'review'))
      .toMatchObject({ sourceStateId: 'firstReview', baseline: { head: f.head() } });
    expect(turn.replay.find(({ type, prompt }) =>
      type === 'player_prompt' && typeof prompt === 'string' && prompt.includes(markers.review)))
      .toMatchObject({ prompt: expect.stringContaining("Independently assess whether the decision meets the original intent") });
  });
});

describe('repository entry belongs to the current session lease', () => {
  it.each(fixtures)('%s refuses a retired lease before preparing a %s worktree', async (frontEnd, kind) => {
    let previous: PlaybookHostConstructionCapabilities | undefined;
    const f = await repositoryEntryFixture(frontEnd, kind, ['inspect', 'code', 'review'], {
      wrapRegistry(entry) {
        if (entry.id !== 'inspect') return entry;
        return {
          ...entry,
          createRuntime(options, capability) {
            previous = capability;
            return entry.createRuntime(options, capability);
          },
        };
      },
    });
    const first = await f.turn(`/inspect ${caller}`);
    f.expectUnprepared();
    const replacement = await f.store.acquire(first.sessionId);
    try {
      expect(replacement.ownerToken).not.toBe(previous!.authority.leaseOwnerToken);
      await expect(previous!.repository.prepareEntry!('new-work', new AbortController().signal))
        .rejects.toThrow(/lease.*(?:released|different token)/i);
      f.expectUnprepared();
      expect(f.calls.map(({ step }) => step)).toEqual(['inspect']);
    } finally {
      await replacement.release();
    }
    const current = await f.turn(`/code ${caller}`, first.sessionId);
    const root = f.git('rev-list', '--max-parents=0', 'HEAD');
    expect(current.setup).toHaveLength(1);
    expect(current.setup[0].data.repositoryEntry.emptyRoot).toBe(root);
    expect(f.calls.find(({ step }) => step === 'code')?.head).toBe(root);
  });
});

describe('DEV with a nested BRANCH (playbook-38, playbook-43, playbook-50)', () => {
  const request = 'Finish IR-012 for issue #12 and deliver it through a pull request.';
  const deliveryBranch = 'issue-12-fix-retry';
  const issueSummary = 'Issue #12 and its comments request one retry after a transient failure.';
  const upstreamUrl = 'git@github.com:acme/widgets.git';
  const mirrorUrl = 'git@github.com:acme/widgets-mirror.git';
  const question = 'Upstream fetches from acme/widgets but pushes to acme/widgets-mirror. Should we restore the upstream push URL or deliver to the mirror?';
  const answer = 'I restored the upstream push URL to acme/widgets. Use main as the base.';
  const irPath = 'specs/intents/012-retry.md';
  const verification = 'Read implementation.txt and confirm its entire contents are the line `retry=1`.';
  const passingResult = `Verification passed. ${verification}`;

  async function nestedBranchFixture(scenario: 'success' | 'question' | 'mismatch' | 'collision') {
    const f = await repositoryEntryFixture('embedded', 'committed', ['dev', 'branch', 'code', 'review', 'pr']);
    const modified = join(f.cwd, 'tracked.txt');
    const untracked = join(f.cwd, 'untracked.txt');
    await mkdir(join(f.cwd, 'specs', 'intents'), { recursive: true });
    await writeFile(join(f.cwd, irPath), [
      '# IR-012: Retry after a transient failure',
      '',
      '## Tasks',
      '',
      '1. [ ] Configure one retry in implementation.txt.',
      '',
      '## Verification',
      '',
      `- ${verification}`,
      '',
    ].join('\n'));
    await writeFile(modified, 'Committed content.\n');
    f.git('add', 'tracked.txt', irPath);
    f.git('commit', '-qm', 'Track the Boss file and the unfinished IR');
    const base = f.head()!;
    await writeFile(modified, 'Staged content.\n');
    f.git('add', 'tracked.txt');
    await writeFile(modified, 'Staged content.\nUnstaged content.\n');
    await writeFile(untracked, 'Untracked Boss content.\n');
    const github = setupDeliveryRemote({
      cwd: f.cwd, root: await mkdtemp(join(dirname(f.cwd), 'github-')), env: process.env,
    });
    for (const [key, value] of Object.entries(github.env)) {
      if (value !== process.env[key]) vi.stubEnv(key, value as string);
    }
    f.git('remote', 'set-url', 'origin', mirrorUrl);
    if (scenario !== 'mismatch') f.git('remote', 'add', 'upstream', upstreamUrl);
    if (scenario === 'question') f.git('remote', 'set-url', '--push', 'upstream', mirrorUrl);
    if (scenario === 'collision') f.git('branch', deliveryBranch);
    const localWork = async () => ({
      status: f.git('status', '--porcelain=v1', '--untracked-files=all'),
      stagedBlob: f.git('rev-parse', ':tracked.txt'),
      tracked: await readFile(modified),
      untracked: await readFile(untracked),
    });
    const originalWork = await localWork();
    expect(originalWork.status).toBe('MM tracked.txt\n?? untracked.txt');
    const refs = () => f.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads');
    const originalRefs = refs();
    const planningResult = 'Code via pull request for issue #12 to github.com/acme/widgets on main. IR-012 specifies the remaining task.';
    const branchPrompts: string[] = [];
    f.capture.replyForPlayer = async (step, prompt) => {
      switch (step) {
        case 'analyst':
          if (scenario !== 'mismatch') expect(f.git('remote', 'get-url', 'upstream')).toBe(upstreamUrl);
          return { text: planningResult, outcome: { guard: 'codeViaPullRequest' } };
        case 'branch':
          branchPrompts.push(prompt);
          expect(f.git('branch', '--show-current')).toBe('main');
          expect(f.head()).toBe(base);
          expect(refs()).toBe(originalRefs);
          expect(await localWork()).toEqual(originalWork);
          if (scenario === 'question' && f.git('remote', 'get-url', '--push', 'upstream') === mirrorUrl) {
            return { text: question, outcome: { guard: 'needsBossReply' } };
          }
          return {
            text: `Use new branch ${deliveryBranch}. ${issueSummary}`,
            outcome: { guard: 'newBranch', branch: deliveryBranch, issueSummary, issueNumber: '12',
              deliveryRemote: scenario === 'mismatch' ? 'origin' : 'upstream',
              deliveryRepository: github.repository, deliveryBase: 'main' },
          };
        case 'code': {
          expect(prompt).toContain('IR-012');
          const ir = await readFile(join(f.cwd, irPath), 'utf8');
          expect(ir).toContain('1. [ ] Configure one retry');
          await writeFile(join(f.cwd, 'implementation.txt'), 'retry=1\n');
          await writeFile(join(f.cwd, irPath), ir.replace('1. [ ]', '1. [x]'));
          expect(await readFile(join(f.cwd, 'implementation.txt'), 'utf8')).toBe('retry=1\n');
          f.git('add', 'implementation.txt', irPath);
          f.git('commit', '-qm', 'Implement IR-012 task 1', '-m', passingResult, '--only', '--', 'implementation.txt', irPath);
          return {
            text: `Finished the final task of IR-012 at ${f.head()}. ${passingResult} Independent review is pending.`,
            outcome: { guard: 'finalTask', irNumber: '012', irTask: '1' },
          };
        }
        case 'review':
          expect(prompt).toContain(passingResult);
          expect(f.git('show', 'HEAD:implementation.txt')).toBe('retry=1');
          return undefined;
        case 'pr':
          return { text: 'Publication is unavailable in this fixture.', outcome: { guard: 'notPublished' } };
        default:
          return undefined;
      }
    };
    return { ...f, base, refs, originalRefs, localWork, originalWork, planningResult, branchPrompts };
  }

  type Fixture = Awaited<ReturnType<typeof nestedBranchFixture>>;
  type Turn = Awaited<ReturnType<Fixture['turn']>>;
  const branchBoundaries = (turn: Turn) => turn.saved.effectLedger.boundaries.filter(({ playbookId }) => playbookId === 'branch');
  const devTrace = (turn: Turn, traceType: string) => turn.records
    .filter(({ type, topic, payload }) => type === 'captain_telemetry' && topic === 'playbook.trace' &&
      payload.playbookId === 'dev' && payload.type === traceType)
    .map(({ payload }) => payload.payload);

  const continuationCases = (['codeViaPullRequest', 'decideThenCodeViaPullRequest'] as const)
    .flatMap(route => [false, true].map(unrelated => ({ route, unrelated })));
  it.each(continuationCases)(
    'continues reviewed delivery on the attached branch ($route, unrelated outgoing commit: $unrelated)',
    async ({ route, unrelated }) => {
      const needsDecision = route === 'decideThenCodeViaPullRequest';
      const f = await repositoryEntryFixture('embedded', 'committed', ['dev', 'branch', 'decide', 'code', 'review', 'pr']);
      const targetBase = f.head()!;
      const github = setupDeliveryRemote({
        cwd: f.cwd, root: await mkdtemp(join(dirname(f.cwd), 'github-')), env: process.env,
        check: { file: 'implementation.txt', contents: 'retry=1\n' },
      });
      for (const [key, value] of Object.entries(github.env)) {
        if (value !== process.env[key]) vi.stubEnv(key, value as string);
      }
      f.git('switch', '-qc', github.branch);
      await mkdir(join(f.cwd, 'specs', 'intents'), { recursive: true });
      await writeFile(join(f.cwd, irPath), [
        '# IR-012: Retry after a transient failure', '## Tasks',
        '1. [ ] Configure one retry in implementation.txt.', '## Verification', `- ${verification}`, '',
      ].join('\n'));
      await writeFile(join(f.cwd, 'approved-context.txt'), 'The delivery retries once.\n');
      f.git('add', irPath, 'approved-context.txt');
      f.git('commit', '-qm', 'Record the authorized retry work');
      const earlier = f.head()!;
      if (unrelated) {
        await writeFile(join(f.cwd, 'unrelated.txt'), 'A separate change.\n');
        f.git('add', 'unrelated.txt');
        f.git('commit', '-qm', 'Record unrelated outgoing work');
      }
      const entry = f.head()!;
      const refs = () => f.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads');
      const originalRefs = refs();
      const originalReflog = f.git('reflog', 'show', '--format=%H %gs', 'HEAD');
      const continuationRequest = `Finish the delivery on branch ${github.branch}. Include the earlier retry work at ${earlier} and finish IR-012.`;
      const summary = 'Finish the authorized retry delivery.';
      const plan = `${needsDecision ? 'Decide then code' : 'Code'} via pull request to ${github.repository} on main. ` +
        `Continue the exact checked-out branch ${github.branch}; the earlier retry work is in scope.`;
      const scopeQuestion = `Outgoing commit ${entry} changes unrelated.txt outside the retry request. Include it in this delivery or choose another route?`;
      const scopeAnswer = `Include the unrelated outgoing commit ${entry} in this delivery too.`;
      let asked = false;
      let decision = '';
      let evaluated = '';
      let codeScope = '';
      let implementationReview = '';
      const deliveryScope = () => 'Delivery scope: The entire authorized change. For this pull request, include the full change ' +
        'from the merge base with the planned target through the candidate, ' +
        `including authorized commits already present at branch entry (${entry}).` +
        (needsDecision ? ` Include the decision commit ${decision} and its review fixes through ${decision}.` : '');
      const assertEntry = () => {
        expect(f.git('symbolic-ref', 'HEAD')).toBe(`refs/heads/${github.branch}`);
        expect(f.head()).toBe(entry);
        expect(refs()).toBe(originalRefs);
        expect(f.git('reflog', 'show', '--format=%H %gs', 'HEAD')).toBe(originalReflog);
      };
      f.capture.replyForPlayer = async (step, prompt) => {
        switch (step) {
          case 'analyst':
            assertEntry();
            expect(prompt).toContain(continuationRequest);
            expect(f.git('rev-list', '--reverse', `${targetBase}..HEAD`).split('\n'))
              .toEqual(unrelated ? [earlier, entry] : [earlier]);
            if (unrelated && !asked) {
              asked = true;
              return { text: scopeQuestion, outcome: { guard: 'needsBossReply' } };
            }
            if (unrelated) expect(prompt).toContain(scopeAnswer);
            return { text: plan, outcome: { guard: route } };
          case 'branch':
            assertEntry();
            expect(prompt).toContain(continuationRequest);
            expect(prompt).toContain(plan);
            return {
              text: `Continue ${github.branch}. ${summary}`,
              outcome: { guard: 'continueBranch', branch: github.branch, issueSummary: summary,
                deliveryRemote: 'origin', deliveryRepository: github.repository, deliveryBase: 'main' },
            };
          case 'proposals':
            assertEntry();
            return { text: 'Keep the retry count at one and verify its exact stored value.', outcome: { guard: 'proposed' } };
          case 'synthesis':
            assertEntry();
            await writeFile(join(f.cwd, 'retry-design.md'), 'Use one retry and verify the exact stored value.\n');
            f.git('add', 'retry-design.md');
            f.git('commit', '-qm', 'Decide the retry representation');
            decision = f.head()!;
            return { text: `Settled the retry design at ${decision}.`, outcome: { guard: 'committed' } };
          case 'code': {
            if (!needsDecision) assertEntry();
            expect(f.git('symbolic-ref', 'HEAD')).toBe(`refs/heads/${github.branch}`);
            expect(prompt).toContain('Create or continue an IR for this change');
            expect(prompt).toContain(deliveryScope());
            codeScope = deliveryScope();
            const ir = await readFile(join(f.cwd, irPath), 'utf8');
            await writeFile(join(f.cwd, irPath), ir.replace('[ ]', '[x]'));
            await writeFile(join(f.cwd, 'implementation.txt'), 'retry=1\n');
            expect(await readFile(join(f.cwd, 'implementation.txt'), 'utf8')).toBe('retry=1\n');
            f.git('add', irPath, 'implementation.txt');
            f.git('commit', '-qm', 'Finish IR-012', '-m', passingResult, '--only', '--', irPath, 'implementation.txt');
            evaluated = f.head()!;
            return { text: `Finished IR-012 task 1 at ${evaluated}. ${passingResult}`, outcome: { guard: 'finalTask', irNumber: '012', irTask: '1' } };
          }
          case 'review':
            if (evaluated === '') {
              expect(needsDecision).toBe(true);
              expect(prompt).toContain(decision);
              return { text: `The design at ${decision} is settled with no findings.`, outcome: { guard: 'noFindings' } };
            }
            implementationReview = prompt;
            expect(prompt).toContain(codeScope);
            expect(prompt).toContain(passingResult);
            expect(prompt).toContain(evaluated);
            expect(f.git('merge-base', 'origin/main', evaluated)).toBe(targetBase);
            expect(f.git('rev-list', '--reverse', `${targetBase}..${evaluated}`).split('\n'))
              .toEqual([earlier, ...(unrelated ? [entry] : []), ...(needsDecision ? [decision] : []), evaluated]);
            expect(f.git('diff', '--name-only', `${targetBase}...${evaluated}`).split('\n')).toEqual([
              'approved-context.txt', 'implementation.txt', ...(needsDecision ? ['retry-design.md'] : []), irPath,
              ...(unrelated ? ['unrelated.txt'] : []),
            ]);
            expect(f.git('show', `${evaluated}:approved-context.txt`)).toBe('The delivery retries once.');
            expect(f.git('show', `${evaluated}:implementation.txt`)).toBe('retry=1');
            expect(f.git('show', '-s', '--format=%B', evaluated)).toContain(passingResult);
            return { text: `Clean review of the whole delivery at ${evaluated}. ${passingResult}`, outcome: { guard: 'noFindings' } };
          case 'pr':
            expect(prompt).toContain(codeScope);
            expect(prompt).toContain(`Issue summary: ${summary}`);
            expect(prompt).toContain(`Branch: ${github.branch}`);
            expect(prompt).toContain(`Base revision: ${entry}`);
            expect(prompt).toContain(`CODE commit: ${evaluated}`);
            expect(prompt).toContain('CODE review: passed');
            expect(prompt).toContain(`Evaluated revision: ${evaluated}`);
            expect(implementationReview).toContain(passingResult);
            expect(f.git('symbolic-ref', 'HEAD')).toBe(`refs/heads/${github.branch}`);
            expect(f.head()).toBe(evaluated);
            expect(f.git('show', '-s', '--format=%B', evaluated)).toContain(passingResult);
            github.local('push', '-qu', 'origin', github.branch);
            expect(github.runGh('pr', 'create', '--repo', github.repository, '--base', 'main',
              '--head', github.branch, '--title', 'Finish the retry delivery', '--body', passingResult)).toBe(github.pullRequestUrl);
            return { text: `Opened ${github.pullRequestUrl} at reviewed ${evaluated}. ${passingResult}`,
              outcome: { guard: 'opened', pullRequest: github.pullRequest, pullRequestUrl: github.pullRequestUrl,
                pullRequestRepository: github.repository, pullRequestBase: 'main', deliveryBranch: github.branch, mergePolicy: 'repository' } };
          default:
            throw new Error(`Unexpected continuation step ${step}`);
        }
      };
      const started = await f.turn(`/dev ${continuationRequest}`);
      if (unrelated) {
        expect(f.calls.map(({ step }) => step)).toEqual(['analyst']);
        expect(devTrace(started, 'playbook.call.started')).toEqual([]);
        expect(started.saved.snapshot.pendingBossQuestions).toEqual([expect.objectContaining({ question: scopeQuestion })]);
        assertEntry();
        f.deliver();
      }
      const completed = unrelated ? await f.turn(scopeAnswer, started.sessionId) : started;
      expect(f.calls.map(({ step }) => step), JSON.stringify(completed.saved.snapshot.lastError)).toEqual([
        'analyst', ...(unrelated ? ['analyst'] : []), 'branch',
        ...(needsDecision ? ['proposals', 'proposals', 'synthesis', 'review'] : []), 'code', 'review', 'pr',
      ]);
      expect(completed.saved.snapshot.mode, JSON.stringify(completed.saved.snapshot.lastError)).toBe('chat');
      expect(completed.saved.snapshot.pendingBossQuestions ?? []).toEqual([]);
      expect(branchBoundaries(completed)).toEqual([expect.objectContaining({
        physicalReceipt: expect.objectContaining({ classification: 'unchanged', baseline: expect.objectContaining({ head: entry }), after: expect.objectContaining({ head: entry }) }),
      })]);
      expect(devTrace(completed, 'playbook.call.finished')).toContainEqual(expect.objectContaining({
        playbookId: 'branch', result: expect.objectContaining({
          terminal: expect.objectContaining({ kind: 'success', stateId: 'continued' }),
          output: { status: 'continued', branch: github.branch, baseRevision: entry, issueSummary: summary },
        }),
      }));
      expect(devTrace(completed, 'playbook.call.finished')).toContainEqual(expect.objectContaining({
        playbookId: 'code', result: expect.objectContaining({
          output: { status: 'complete', lastCodeCommit: evaluated, finalEvaluatedRevision: evaluated, allReviewsPassed: true },
        }),
      }));
      expect(devTrace(completed, 'boss.input.settled')).toContainEqual(expect.objectContaining({
        terminal: expect.objectContaining({ kind: 'success' }),
        output: { status: 'complete', childPlaybookId: 'pr', childOutput: {
          status: 'merged', pullRequest: github.pullRequest, pullRequestUrl: github.pullRequestUrl, localDefaultUpdated: true,
        } },
      }));
      expect(completed.records.filter(({ topic }) => topic === 'playbook.script').map(({ payload }) => [payload.stateId, payload.exitStatus]))
        .toEqual([['checkContinuation', 0], ['waitForChecks', 0], ['mergePullRequest', 0], ['updateLocalDefault', 0]]);
      const merged = github.remote('rev-parse', 'main');
      expect(github.events()).toContainEqual(expect.objectContaining({ operation: 'merge', head: evaluated, baseHead: targetBase, mergeCommit: merged }));
      expect(github.remote('rev-list', '--parents', '-1', merged)).toBe(`${merged} ${targetBase} ${evaluated}`);
      expect(f.head()).toBe(merged);
      const reply = completed.records.filter(({ type }) => type === 'captain_reply').at(-1)!.text;
      expect(reply.split('\n')[0]).toBe(`Delivered /dev: Pull request merged · pullRequest=${github.pullRequest}` +
        ` · pullRequestUrl=${github.pullRequestUrl} · pullRequestRepository=${github.repository} · pullRequestBase=main` +
        ` · deliveryBranch=${github.branch} · publishedHead=${evaluated}`);
      expect(reply).not.toContain('Progress /dev:');
    }, 90_000,
  );

  it.each(['success', 'question'] as const)('hands off a branch at the original dirty HEAD (%s)', async (scenario) => {
    const f = await nestedBranchFixture(scenario);
    f.capture.onPlayer = async (step) => {
      if (step !== 'code') return;
      expect(f.git('branch', '--show-current')).toBe(deliveryBranch);
      expect(f.head()).toBe(f.base);
      expect(await f.localWork()).toEqual(f.originalWork);
    };
    const started = await f.turn(`/dev ${request}`);
    expect(f.branchPrompts[0]).toContain(request);
    expect(f.branchPrompts[0]).toContain(f.planningResult);
    if (scenario === 'question') {
      expect(started.saved.snapshot).toMatchObject({ mode: 'engaged.parked' });
      expect(started.saved.snapshot.frames?.map(({ playbookId, runtime }) => [playbookId, runtime.state.stateId]))
        .toEqual([['dev', 'createBranch'], ['branch', 'awaitBossReply']]);
      expect(started.saved.snapshot.pendingBossQuestions).toEqual([expect.objectContaining({ question })]);
      expect(f.calls.map(({ step }) => step)).toEqual(['analyst', 'branch']);
      expect(devTrace(started, 'playbook.call.started').map(({ playbookId }) => playbookId)).toEqual(['branch']);
      expect(branchBoundaries(started)).toEqual([expect.objectContaining({
        physicalReceipt: expect.objectContaining({ classification: 'unchanged', after: expect.objectContaining({ head: f.base }) }),
      })]);
      expect(f.git('branch', '--show-current')).toBe('main');
      expect(f.refs()).toBe(f.originalRefs);
      expect(await f.localWork()).toEqual(f.originalWork);
      f.git('remote', 'set-url', '--push', 'upstream', upstreamUrl);
      f.deliver();
    }
    const completed = scenario === 'question' ? await f.turn(answer, started.sessionId) : started;
    if (scenario === 'question') expect(f.branchPrompts[1]).toContain(answer);
    expect(f.calls.map(({ step }) => step)).toEqual([
      'analyst', 'branch', ...(scenario === 'question' ? ['branch'] : []), 'code', 'review', 'pr',
    ]);
    expect(branchBoundaries(completed)).toHaveLength(scenario === 'question' ? 2 : 1);
    expect(branchBoundaries(completed).at(-1)).toMatchObject({
      sourceStateId: 'createBranch',
      physicalReceipt: { classification: 'unchanged', baseline: { head: f.base }, after: { head: f.base } },
    });
    expect(completed.records.filter(({ topic }) => topic === 'playbook.script')
      .map(({ payload }) => [payload.stateId, payload.exitStatus])).toEqual([
      ['checkNewBranch', 0], ['switchNewBranch', 0],
    ]);
    expect(devTrace(completed, 'playbook.call.finished')).toContainEqual(expect.objectContaining({
      playbookId: 'branch',
      result: expect.objectContaining({
        terminal: expect.objectContaining({ kind: 'success', stateId: 'branched' }),
        output: { status: 'branched', branch: deliveryBranch, baseRevision: f.base, issueSummary },
      }),
    }));
    expect(devTrace(completed, 'playbook.call.started')).toContainEqual(expect.objectContaining({
      playbookId: 'pr',
      text: expect.stringContaining(`> Issue summary: ${issueSummary}\n> Branch: ${deliveryBranch}\n> Base revision: ${f.base}`),
    }));
    const reviewedHead = f.head();
    expect(devTrace(completed, 'playbook.call.finished')).toContainEqual(expect.objectContaining({
      playbookId: 'code',
      result: expect.objectContaining({
        terminal: expect.objectContaining({ kind: 'success', stateId: 'done' }),
        output: { status: 'complete', lastCodeCommit: reviewedHead, finalEvaluatedRevision: reviewedHead, allReviewsPassed: true },
      }),
    }));
    expect(f.git('rev-parse', 'HEAD^')).toBe(f.base);
    expect(f.git('show', `HEAD:${irPath}`)).toContain('1. [x] Configure one retry');
    expect(f.git('log', '-1', '--format=%B')).toContain(passingResult);
    expect(await f.localWork()).toEqual(f.originalWork);
  });

  it.each(['mismatch', 'collision'] as const)('relays a BRANCH refusal (%s) and starts no later child', async (scenario) => {
    const f = await nestedBranchFixture(scenario);
    const turn = await f.turn(`/dev ${request}`);
    expect(f.calls.map(({ step }) => step)).toEqual(['analyst', 'branch']);
    expect(devTrace(turn, 'playbook.call.started').map(({ playbookId }) => playbookId)).toEqual(['branch']);
    const refused = { status: 'refused', reason: 'new-branch-checks-failed' };
    const scripts = turn.records.filter(({ topic }) => topic === 'playbook.script').map(({ payload }) => payload);
    expect(scripts).toEqual([expect.objectContaining({ stateId: 'checkNewBranch', exitStatus: expect.any(Number) })]);
    expect(scripts[0].exitStatus).not.toBe(0);
    expect(scripts[0].output).toMatch(scenario === 'collision' ? /local.*branch|branch.*exist/i : /push.*repository|destination.*match/i);
    expect(devTrace(turn, 'playbook.call.finished')).toContainEqual(expect.objectContaining({
      playbookId: 'branch',
      result: expect.objectContaining({
        terminal: expect.objectContaining({ kind: 'failure', stateId: 'checksRefused' }),
        output: refused,
      }),
    }));
    expect(devTrace(turn, 'boss.input.settled')).toContainEqual(expect.objectContaining({
      terminal: expect.objectContaining({ kind: 'failure', stateId: 'reportedChildFailure' }),
      output: { status: 'child-failed', childResult: { playbookId: 'branch', status: 'ok', output: refused } },
    }));
    expect(branchBoundaries(turn)).toEqual([expect.objectContaining({
      physicalReceipt: expect.objectContaining({ classification: 'unchanged', after: expect.objectContaining({ head: f.base }) }),
    })]);
    expect(f.git('branch', '--show-current')).toBe('main');
    expect(f.refs()).toBe(f.originalRefs);
    expect(await f.localWork()).toEqual(f.originalWork);
  });
});

it('delivers an issue-less /dev change through a failed check and a reviewed repair (playbook-40)', async () => {
  const f = await repositoryEntryFixture('embedded', 'committed', ['dev', 'branch', 'code', 'review', 'pr']);
  const check = 'node check-status.cjs';
  await writeFile(join(f.cwd, 'check-status.cjs'), [
    "const status = require('node:fs').readFileSync('retry-status.txt', 'utf8');",
    "require('node:assert/strict').equal(status.toLowerCase(), 'ready\\n');",
  ].join('\n'));
  f.git('add', 'check-status.cjs');
  f.git('commit', '-qm', 'Specify the retry status check');
  const targetBase = f.head()!;
  const github = setupDeliveryRemote({
    cwd: f.cwd, root: await mkdtemp(join(dirname(f.cwd), 'github-')), env: process.env,
  });
  for (const [key, value] of Object.entries(github.env)) {
    if (value !== process.env[key]) vi.stubEnv(key, value as string);
  }

  const formatPath = 'delivery-format.md';
  const formatNote = 'The retry status is reported as uppercase READY.\n';
  await writeFile(join(f.cwd, formatPath), formatNote);
  f.git('add', formatPath);
  f.git('commit', '-qm', 'Document the approved status format');
  const base = f.head()!;
  const deliveryScope = 'Delivery scope: The entire authorized change. For this pull request, include the full change ' +
    'from the merge base with the planned target through the candidate, ' +
    `including authorized commits already present at branch entry (${base}).`;
  const deliveryReview = 'Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.';
  const repairScope = 'Require clean independent review of the full proposed delivery from the merge base ' +
    'with the pinned target branch through the final repaired revision.';

  const idePath = '.spex/ide.json';
  const ideContents = '{"project":"local fixture"}\n';
  await mkdir(join(f.cwd, '.spex'));
  await writeFile(join(f.cwd, idePath), ideContents);
  const irPath = 'specs/intents/001-retry-status.md';
  const request = `Report ready in the retry status file. Include the already committed ${formatPath} change.`;
  const diagnosis = `The published retry status is lowercase. The ${github.checkName} check requires uppercase READY.`;
  const passing = `IR-001 Verification: ${check} passed (exit 0).`;
  let irCommit = '';
  let initial = '';
  let repaired = '';

  function checkStatus() {
    execFileSync(process.execPath, ['check-status.cjs'], { cwd: f.cwd, stdio: 'pipe' });
  }
  function commit(subject: string, evidence: string, ...paths: string[]) {
    f.git('add', '--', ...paths);
    f.git('commit', '-qm', subject, '-m', evidence, '--only', '--', ...paths);
    return f.head()!;
  }
  f.capture.replyForPlayer = async (step, prompt) => {
    switch (step) {
      case 'analyst':
        expect(prompt).toContain(request);
        expect(f.git('remote', 'get-url', '--push', 'origin')).toContain('github.com');
        const destination = JSON.parse(github.runGh('repo', 'view', '--json', 'nameWithOwner,defaultBranchRef'));
        expect(destination).toEqual({ nameWithOwner: 'acme/widgets', defaultBranchRef: { name: 'main' } });
        expect(github.remote('rev-parse', 'main')).toBe(targetBase);
        return {
          text: `Code via pull request. The specified retry status needs no design decision. Deliver to ${github.repository} on main.`,
          outcome: { guard: 'codeViaPullRequest' },
        };
      case 'branch':
        expect(prompt).toContain(github.repository);
        expect(f.head()).toBe(base);
        return {
          text: `Use new branch ${github.branch} at ${base} for the retry status.`,
          outcome: { guard: 'newBranch', branch: github.branch, issueSummary: request, issueNumber: '0',
            deliveryRemote: 'origin', deliveryRepository: github.repository, deliveryBase: 'main' },
        };
      case 'code':
        if (initial === '') {
          expect(prompt).toContain('Create or continue an IR for this change');
          expect(prompt).toContain(deliveryScope);
          expect(prompt).toContain(deliveryReview);
          await mkdir(join(f.cwd, 'specs/intents'), { recursive: true });
          await writeFile(join(f.cwd, irPath), [
            '# IR-001: Retry status', '## Intent', request, '## Tasks',
            '1. [ ] Write the retry status.', '## Verification', `- ${check}`, '',
          ].join('\n'));
          irCommit = commit('Record IR-001', 'Plan the retry status change.', irPath);
          return { text: `Created IR-001 at ${irCommit} with one unfinished task.`, outcome: { guard: 'irCommit', irNumber: '001' } };
        }
        expect(prompt).toContain(diagnosis);
        expect(prompt).toContain(passing);
        expect(prompt).toContain(repairScope);
        expect(prompt).toContain('Preserve the original IR reference and Verification obligations.');
        expect(prompt).toContain(`Original evaluated revision: ${initial}`);
        expect(prompt).toContain(`Published head: ${initial}`);
        expect(f.head()).toBe(initial);
        expect(github.remote('rev-parse', github.branch)).toBe(initial);
        await writeFile(join(f.cwd, 'retry-status.txt'), 'READY\n');
        checkStatus();
        repaired = commit('Fix the retry status check', passing, 'retry-status.txt');
        return { text: `Repaired ${github.checkName} at ${repaired}. ${passing}`, outcome: { guard: 'directCommit' } };
      case 'task': {
        expect(f.head()).toBe(irCommit);
        expect(prompt).toContain('IR number: 001');
        const ir = await readFile(join(f.cwd, irPath), 'utf8');
        expect(ir).toContain(check);
        await writeFile(join(f.cwd, irPath), ir.replace('[ ]', '[x]'));
        await writeFile(join(f.cwd, 'retry-status.txt'), 'ready\n');
        checkStatus();
        initial = commit('Implement the retry status', passing, irPath, 'retry-status.txt');
        return { text: `Finished task 1 of IR-001 at ${initial}. ${passing}`, outcome: { guard: 'finalTask', irNumber: '001', irTask: '1' } };
      }
      case 'review': {
        const head = f.head()!;
        expect(prompt).toContain(repaired === '' ? `${irCommit}, ${initial}` : repaired);
        expect(prompt).toContain(deliveryScope);
        if (repaired !== '') expect(prompt).toContain(repairScope);
        expect(f.git('merge-base', targetBase, head)).toBe(targetBase);
        expect(f.git('rev-list', '--reverse', `${targetBase}..${head}`).split('\n')[0]).toBe(base);
        expect(f.git('show', `${head}:${formatPath}`)).toBe(formatNote.trimEnd());
        expect(prompt).toContain(passing);
        expect(f.git('show', '-s', '--format=%B', head)).toContain(passing);
        return { text: `Review complete at ${head} with passing IR-001 evidence and no findings.`, outcome: { guard: 'noFindings' } };
      }
      case 'pr': {
        expect(prompt).toContain(`Evaluated revision: ${initial}`);
        expect(prompt).toContain(`Base revision: ${base}`);
        expect(prompt).toContain(deliveryScope);
        expect(prompt).toContain('CODE review: passed');
        github.local('push', '--quiet', '-u', 'origin', github.branch);
        expect(github.runGh('pr', 'create', '--repo', github.repository, '--base', 'main',
          '--head', github.branch, '--title', 'Report retry status', '--body', passing)).toBe(github.pullRequestUrl);
        const published = JSON.parse(github.runGh('pr', 'view', github.pullRequest, '--repo', github.repository,
          '--json', 'state,headRefName,headRefOid,baseRefName'));
        expect(published).toEqual({ state: 'OPEN', headRefName: github.branch, headRefOid: initial, baseRefName: 'main' });
        return {
          text: `Opened ${github.pullRequestUrl} for ${github.branch} at reviewed ${initial} against main. ${passing}`,
          outcome: { guard: 'opened', pullRequest: github.pullRequest, pullRequestUrl: github.pullRequestUrl,
            pullRequestRepository: github.repository, pullRequestBase: 'main', deliveryBranch: github.branch, mergePolicy: 'repository' },
        };
      }
      case 'diagnosis': {
        expect(f.head()).toBe(initial);
        expect(prompt).toContain(initial);
        const checks = spawnSync('gh', ['pr', 'checks', github.pullRequest, '--repo', github.repository, '--json', 'name,state'], {
          cwd: f.cwd, env: github.env, encoding: 'utf8',
        });
        expect(checks.status).toBe(1);
        expect(JSON.parse(checks.stdout)).toEqual([{ name: github.checkName, state: 'FAILURE' }]);
        expect(github.remote('show', `${initial}:retry-status.txt`)).toBe('ready');
        return { text: diagnosis, outcome: { guard: 'actionable' } };
      }
      default:
        throw new Error(`Unexpected player step during delivery: ${step}`);
    }
  };

  const { records, saved } = await f.turn(`/dev ${request}`);
  expect(f.calls.map(({ step }) => step), JSON.stringify(saved.snapshot.lastError)).toEqual([
    'analyst', 'branch', 'code', 'task', 'review', 'pr', 'diagnosis', 'code', 'review',
  ]);
  expect(f.calls.filter(({ step }) => step === 'review').map(({ head }) => head)).toEqual([initial, repaired]);
  const scripts = records.filter(({ type, topic }) => type === 'captain_telemetry' && topic === 'playbook.script');
  expect(scripts.map(({ payload }) => [payload.stateId, payload.exitStatus])).toEqual([
    ['checkNewBranch', 0], ['switchNewBranch', 0],
    ['waitForChecks', 1], ['publishFix', 0], ['waitForFixChecks', 0], ['mergePullRequest', 0], ['updateLocalDefault', 0],
  ]);
  expect(saved.effectLedger.boundaries.filter(({ playbookId }) => playbookId === 'code')
    .map(({ physicalReceipt }) => physicalReceipt?.commitOid)).toEqual([irCommit, initial, repaired]);
  const result = records.find(({ topic, payload }) => topic === 'playbook.trace' &&
    payload.playbookId === 'dev' && payload.type === 'boss.input.settled');
  expect(result?.payload.payload).toMatchObject({
    terminal: { kind: 'success' },
    output: { status: 'complete', childPlaybookId: 'pr', childOutput: {
      status: 'merged', pullRequest: github.pullRequest, pullRequestUrl: github.pullRequestUrl, localDefaultUpdated: true,
    } },
  });
  const observations = github.events();
  expect(observations.filter(({ operation, ref }) => operation === 'push' && ref === `refs/heads/${github.branch}`)
    .map(({ head }) => head).filter((head) => !/^0+$/.test(head))).toEqual([initial, repaired]);
  expect(observations.filter(({ operation }) => operation === 'check').map(({ head, conclusion }) => [head, conclusion]))
    .toEqual([[initial, 'FAILURE'], [repaired, 'SUCCESS']]);
  const merged = github.remote('rev-parse', 'main');
  expect(observations.filter(({ operation }) => operation === 'merge'))
    .toEqual([expect.objectContaining({ head: repaired, mergeCommit: merged })]);
  expect(observations).toContainEqual({ operation: 'observe-merge', state: 'MERGED', head: repaired, mergeCommit: merged });
  expect(github.remote('rev-list', '--parents', '-1', merged)).toBe(`${merged} ${targetBase} ${repaired}`);
  expect(github.remote('ls-tree', '-r', '--name-only', merged).split('\n').sort())
    .toEqual(['check-status.cjs', formatPath, 'retry-status.txt', irPath].sort());
  expect(f.git('branch', '--show-current')).toBe('main');
  expect(f.head()).toBe(merged);
  expect(f.git('status', '--porcelain', '--untracked-files=all')).toBe(`?? ${idePath}`);
  expect(await readFile(join(f.cwd, idePath), 'utf8')).toBe(ideContents);
}, 90_000);

describe('delivery after a later DEV or PR step stops (delivered-runs-7, delivered-runs-8)', () => {
  const ids = ['dev', 'branch', 'code', 'review', 'pr'] as const;
  const close = { id: 'close-delivered', label: 'Close /dev as delivered', standing: 'ready' };

  function interruptedStore(store: ReturnType<typeof createSessionStore>, timing: 'before write' | 'after write') {
    return {
      ...store,
      async acquire(id: string) {
        const lease = await store.acquire(id);
        return {
          ...lease,
          async settle(point: Parameters<typeof lease.settle>[0]) {
            if (timing === 'after write') await lease.settle(point);
            throw new Error(`Close interrupted ${timing}`);
          },
        };
      },
    };
  }

  const stoppedPaths: { scenario: PrDeliveryFaultScenario; path: PrDeliveryPath }[] = [
    ...(['nested-stop', 'caller-stop', 'open-stop', 'caller-open', 'unrelayed-stop'] as const)
      .map(scenario => ({ scenario, path: 'opened' as const })),
    ...(['reported-merged', 'wait-merged', 'repair-race'] as const).flatMap(path =>
      (['confirmation-stop', 'nested-stop', 'caller-stop'] as const).map(scenario => ({ scenario, path }))),
  ];
  it.each(stoppedPaths)(
    'reports the attributable delivery through $path / $scenario and reopen', async ({ scenario, path }) => {
      const f = await repositoryEntryFixture('embedded', 'committed', ids, {
        wrapRegistry: wrapPrDeliveryRegistry(scenario),
      });
      const delivery = await preparePrDeliveryScenario(f, { refuseMerge: scenario === 'caller-open', path });
      const { github } = delivery;
      const { saved, records, replay, sessionId } = await f.turn(`/dev ${delivery.request}`);
      const head = delivery.evaluatedHead!;
      const callerStopped = ['caller-stop', 'caller-open', 'unrelayed-stop'].includes(scenario);
      const merged = scenario !== 'open-stop' && scenario !== 'caller-open' && scenario !== 'confirmation-stop';
      const relayed = scenario !== 'unrelayed-stop';
      const eligible = merged && relayed;
      const events = github.events();
      expect(events, JSON.stringify({ calls: f.calls, error: saved.snapshot.lastError })).toContainEqual(
        expect.objectContaining({ operation: 'create', head }),
      );
      const observedMerge = events.filter(event => event.operation === 'observe-merge' && event.state === 'MERGED');
      if (merged || scenario === 'confirmation-stop') {
        const mergeCommit = github.remote('rev-parse', github.baseBranch);
        if (merged) expect(observedMerge).toContainEqual(expect.objectContaining({ head, mergeCommit }));
        else expect(observedMerge).toEqual([]);
        expect(github.remote('rev-list', '--parents', '-1', mergeCommit)).toBe(`${mergeCommit} ${delivery.base} ${head}`);
      } else {
        expect(observedMerge).toEqual([]);
        expect(github.remote('rev-parse', github.baseBranch)).toBe(delivery.base);
        expect(events).toContainEqual(expect.objectContaining({ operation: 'view', state: 'OPEN', head }));
        if (scenario === 'caller-open') expect(events).toContainEqual(expect.objectContaining({ operation: 'merge-refused', head }));
      }
      expect(saved.snapshot.mode).toBe('engaged.parked');
      expect(saved.snapshot.frames.map(frame => frame.playbookId)).toEqual(callerStopped ? ['dev'] : ['dev', 'pr']);
      expect(saved.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      const stoppedScript = scenario === 'confirmation-stop' ? 'mergePullRequest' : merged ? 'updateLocalDefault' : 'waitForChecks';
      const diagnostic = callerStopped ? 'The step offers no outcome for an unresolved policy choice.' :
        `IR-126 injected invocation failure at ${stoppedScript}.`;
      const cause = callerStopped ? 'no-outcome' : 'runtime-defect';
      expect(saved.snapshot.lastError).toMatchObject({ message: expect.stringContaining(diagnostic), cause: { code: cause } });

      const prMeaning = merged ? 'Pull request merged' : path === 'reported-merged'
        ? 'Merge reported, awaiting confirmation' : 'PR opening reported and accepted';
      const prIds = [
        { name: 'pullRequest', value: github.pullRequest }, { name: 'pullRequestUrl', value: github.pullRequestUrl },
        { name: 'pullRequestRepository', value: github.repository }, { name: 'pullRequestBase', value: github.baseBranch },
        { name: 'deliveryBranch', value: github.branch }, { name: 'publishedHead', value: head },
      ];
      const made = [delivery.irCommit, head, ...(delivery.repairedHead ? [delivery.repairedHead] : [])];
      const projection = {
        rootSessionId: saved.snapshot.frames[0].sessionId, command: '/dev', complete: eligible,
        milestones: [
          { key: 'dev/branch', meaning: 'Local branch prepared', complete: false,
            identifiers: [{ name: 'branch', value: github.branch }, { name: 'baseRevision', value: delivery.base }] },
          { key: 'dev/code', meaning: 'Reviewed local work', complete: false,
            identifiers: [{ name: 'finalEvaluatedRevision', value: head }] },
          ...(relayed ? [{ key: 'pr/pr', meaning: prMeaning, complete: merged, identifiers: prIds }] : []),
        ],
        commits: made.map(oid => ({ oid, standing: 'made', branch: github.branch })),
      };
      const stop = saved.snapshot.journal.findLast(entry => entry.kind === 'outcome').payload;
      expect(stop.delivery).toEqual(projection);
      const journalReply = saved.snapshot.journal.findLast(({ kind }: { kind: string }) => kind === 'reply').payload;
      const visibleReply = records.filter(record => record.type === 'captain_reply').at(-1)!.text;
      expect(visibleReply).toBe(journalReply);
      const lines: string[] = visibleReply.split('\n');
      const summary = [
        ...(relayed ? [`${merged ? 'Delivered' : 'Progress'} /dev: ${prMeaning}` +
          prIds.map(({ name, value }) => ` · ${name}=${value}`).join('')] : []),
        `Progress /dev: Reviewed local work · finalEvaluatedRevision=${head}`,
        `Progress /dev: Local branch prepared · branch=${github.branch} · baseRevision=${delivery.base}`,
        `Commits /dev: ${made.map(oid => `made ${oid} ⎇ ${github.branch}`).join(' · ')}`,
      ];
      expect(lines.slice(0, summary.length)).toEqual(summary);
      const diagnosticLine = lines.indexOf(`✕ ${cause}`);
      expect(diagnosticLine).toBeGreaterThanOrEqual(summary.length);
      expect(lines.findIndex(line => line.startsWith('▸ '))).toBeGreaterThan(diagnosticLine);
      expect(lines.includes(`▸ ${close.label}`)).toBe(eligible);
      for (const stream of [records, replay]) {
        expect(stream).toContainEqual(expect.objectContaining({
          type: 'captain_telemetry', topic: 'playbook.captain.fsm.state', payload: expect.objectContaining({
            to: 'engaged.parked', delivery: projection,
            ledger: expect.objectContaining({ lastError: saved.snapshot.lastError }),
          }),
        }));
      }

      const scripts = records.filter(record => record.topic === 'playbook.script').map(record => record.payload);
      if (path === 'reported-merged') {
        expect(scripts.some(script => script.stateId === 'waitForChecks')).toBe(false);
        expect(f.calls.some(call => call.step === 'diagnosis')).toBe(false);
      }
      if (path === 'wait-merged') {
        expect(scripts).toContainEqual(expect.objectContaining({ stateId: 'waitForChecks', exitStatus: 0 }));
        expect(f.calls.some(call => call.step === 'diagnosis')).toBe(false);
      }
      if (path === 'repair-race') {
        expect(scripts).toContainEqual(expect.objectContaining({ stateId: 'waitForChecks', exitStatus: 1 }));
        expect(scripts).toContainEqual(expect.objectContaining({ stateId: 'publishFix', exitStatus: 1 }));
        expect(scripts.some(script => script.stateId === 'waitForFixChecks')).toBe(false);
        expect(delivery.repairedHead).not.toBe(head);
        expect(github.remote('rev-parse', github.branch)).toBe(head);
        expect(projection.milestones.some(milestone => milestone.meaning === 'Repaired PR head confirmed')).toBe(false);
      }
      if (path !== 'opened') {
        expect(events).toContainEqual(expect.objectContaining({ operation: 'external-merge', head }));
        expect(events.some(event => event.operation === 'merge' || event.operation === 'merge-refused')).toBe(false);
      }

      // Close and reopen must spend no further provider calls or repository work.
      const calls = f.providerCalls();
      const checkout = f.head();
      const { lastReadableSeq } = await f.store.readStream(sessionId);
      f.refuseProvider();
      const verifyQuiet = () => {
        expect(f.providerCalls()).toBe(calls);
        expect(github.events()).toEqual(events);
        expect(f.head()).toBe(checkout);
      };
      if (scenario === 'nested-stop') {
        // Interrupt the first close before the real store replaces the checkpoint.
        const interrupted = await f.openEmbedded(sessionId, [], interruptedStore(f.store, 'before write'));
        try {
          await expect(interrupted.submitShellAction(close.id)).rejects.toThrow('Close interrupted before write');
        } finally {
          await interrupted.dispose();
        }
        expect((await f.store.read(sessionId))!.snapshot).toEqual(saved.snapshot);
        expect(await discardSessionUncertain(f.store, sessionId)).toEqual(saved);
        verifyQuiet();
      }
      // Both the stop and the committed ending are read by fresh host instances.
      const host = await f.openEmbedded(sessionId, [],
        scenario === 'caller-stop' ? interruptedStore(f.store, 'after write') : f.store);
      try {
        expect((await host.read())!.snapshot.journal).toEqual(saved.snapshot.journal);
        expect(host.listShellActions().filter(action => action.id === close.id)).toEqual(eligible ? [close] : []);
        if (scenario === 'caller-stop') {
          await expect(host.submitShellAction(close.id)).rejects.toThrow('Close interrupted after write');
        } else if (eligible) {
          await host.submitShellAction(close.id);
        } else {
          await expect(host.submitShellAction(close.id)).rejects.toThrow();
        }
      } finally {
        await host.dispose();
      }

      const reopened = await f.openEmbedded(sessionId);
      try {
        const { snapshot } = (await reopened.read())!;
        const endings = snapshot.journal.filter(entry => entry.kind === 'outcome' && entry.payload?.ending)
          .map(entry => entry.payload.ending);
        expect(endings).toEqual(eligible ? [{ kind: 'delivered', delivery: projection }] : []);
        expect(snapshot.mode).toBe(eligible ? 'chat' : 'engaged.parked');
        if (eligible) {
          expect(snapshot.lastSettlementStatus).toBe('ok');
          const closeReply = snapshot.journal.at(-1).payload;
          expect(closeReply).toContain(prMeaning);
          expect(closeReply).toContain(diagnostic);
        }
        expect(reopened.listShellActions().map(action => action.id)).not.toContain(close.id);
        const afterStop = await f.store.readStream(sessionId, { afterSeq: lastReadableSeq });
        expect(afterStop.entries.map(({ record }) => record).filter(record =>
          record.topic === 'playbook.script' || (record.topic === 'playbook.trace' &&
            ['player.call.started', 'playbook.call.started'].includes(record.payload.type)),
        )).toEqual([]);
        verifyQuiet();
      } finally {
        await reopened.dispose();
      }
    }, 90_000,
  );

  it.each(['local', 'pull request'] as const)('withholds CODE delivery proof after a conditional implementation on the %s route', async (route) => {
    const f = await repositoryEntryFixture('embedded', 'committed', ids);
    const localDelivery = route === 'local';
    const delivery = await preparePrDeliveryScenario(f, { conditionalReview: true, localDelivery });
    const { github, base } = delivery;
    const remoteEventsBefore = github.events();
    const { saved, records } = await f.turn(`/dev ${delivery.request}`);
    const head = delivery.evaluatedHead!;
    const branch = localDelivery ? github.baseBranch : github.branch;

    expect(f.calls.map(({ step }) => step), JSON.stringify(saved.snapshot.lastError)).toEqual([
      'analyst', ...(localDelivery ? [] : ['branch']), 'code', 'task',
      'review', 'reviewDisposition', 'reviewAgain', 'reviewDisposition', 'reviewAgain',
    ]);
    expect(delivery.reviewRounds).toBe(3);
    expect(delivery.reviewDispositions).toBe(2);
    expect(github.events()).toEqual(remoteEventsBefore);
    expect(github.remote('rev-parse', github.baseBranch)).toBe(base);
    expect(f.head()).toBe(head);

    const finalReview = saved.effectLedger.boundaries.filter(boundary =>
      boundary.playbookId === 'review' && boundary.roleId === 'reviewer').at(-1)!;
    expect(finalReview).toMatchObject({
      finalText: delivery.conditionalReport, semanticCandidate: { guard: 'readyWithFindings' },
      physicalReceipt: { classification: 'unchanged', after: { head } },
    });
    const codeOutput = {
      status: 'ready-with-findings', lastCodeCommit: head, finalEvaluatedRevision: head,
      reviewerOutput: delivery.conditionalReport,
    };
    const terminal = (playbookId: string) => records.findLast(({ topic, payload }) =>
      topic === 'playbook.trace' && payload.playbookId === playbookId && payload.type === 'boss.input.settled',
    )?.payload.payload;
    expect(terminal('code')).toMatchObject({
      terminal: { stateId: 'passedWithFindings', kind: 'success' }, output: codeOutput,
    });
    expect(terminal('dev')).toMatchObject({
      terminal: { stateId: 'reportedChildFailure', kind: 'failure' },
      output: { status: 'child-failed', childResult: { playbookId: 'code', status: 'ok', output: codeOutput } },
    });
    const stop = saved.snapshot.journal.findLast(entry => entry.kind === 'outcome').payload;
    expect(stop.delivery).toMatchObject({
      command: '/dev', complete: false,
      milestones: localDelivery ? [] : [{
        key: 'dev/branch', meaning: 'Local branch prepared', complete: false,
        identifiers: [{ name: 'branch', value: branch }, { name: 'baseRevision', value: base }],
      }],
      commits: [delivery.irCommit, head].map(oid => ({ oid, standing: 'made', branch })),
    });
    expect(saved.snapshot.mode).toBe('chat');
    const reply = records.findLast(record => record.type === 'captain_reply')!.text;
    expect(reply).not.toContain('Reviewed local work');
    expect(reply).not.toContain(close.label);
  }, 90_000);

  it('settles normally when the merge succeeds and the local update returns nonzero', async () => {
    const f = await repositoryEntryFixture('embedded', 'committed', ids);
    const delivery = await preparePrDeliveryScenario(f, { blockLocalUpdate: true });
    const { records, saved } = await f.turn(`/dev ${delivery.request}`);
    const scripts = records.filter(record => record.topic === 'playbook.script');
    expect(scripts).toContainEqual(expect.objectContaining({
      payload: expect.objectContaining({ stateId: 'updateLocalDefault', exitStatus: 1 }),
    }));
    expect(records).toContainEqual(expect.objectContaining({
      topic: 'playbook.trace', payload: expect.objectContaining({
        playbookId: 'dev', type: 'boss.input.settled', payload: expect.objectContaining({
          terminal: expect.objectContaining({ kind: 'success' }),
          output: expect.objectContaining({ status: 'complete', childOutput: expect.objectContaining({
            status: 'merged', localDefaultUpdated: false, pullRequestUrl: delivery.github.pullRequestUrl,
          }) }),
        }),
      }),
    }));
    expect(saved.snapshot).toMatchObject({ mode: 'chat', lastSettlementStatus: 'ok' });
    expect(records.some(record => record.topic === 'playbook.captain.fsm.state' && record.payload.delivery)).toBe(false);
  }, 90_000);
});

describe('finished shipped delivery reports its final result (playbook-captain-105, delivered-runs-7)', () => {
  const ids = ['dev', 'branch', 'code', 'review', 'pr'] as const;
  const pending = 'Merge is pending; the local default branch has not been updated.';
  const modelReply = 'The fixture workflow settled.';
  const devMeaning = "The selected development path completed with its final child playbook's successful result.";
  const codeMeaning = 'CODE completed with a clean final review.';
  const routes = [
    { root: 'dev', local: true, updated: true },
    ...(['dev', 'pr'] as const).flatMap(root => [true, false].map(updated => ({ root, local: false, updated }))),
  ];

  it.each(routes.flatMap(route => [false, true].map(fallback => ({ ...route, fallback }))))(
    'reports /$root success (local=$local, updated=$updated, fallback=$fallback) and restores its settled history',
    async ({ root, local, updated, fallback }) => {
      const f = await repositoryEntryFixture('embedded', 'committed', ids);
      const delivery = await preparePrDeliveryScenario(f, {
        localDelivery: local || root === 'pr', blockLocalUpdate: !updated,
      });
      const { github } = delivery;
      // Direct PR starts with reviewed work whose commits were already reported.
      if (root === 'pr') f.git('switch', '-qc', github.branch);
      const seed = root === 'pr' ? await f.turn(`/dev ${delivery.request}`) : undefined;
      if (seed) {
        expect(seed.saved.snapshot).toMatchObject({ mode: 'chat', lastSettlementStatus: 'ok' });
        if (!updated) f.git('worktree', 'add', '-q', join(dirname(f.cwd), 'default-worktree'), github.baseBranch);
      }
      const playerReply = f.capture.replyForPlayer!;
      let openingReport = '';
      f.capture.replyForPlayer = async (step, prompt) => {
        const reply = await playerReply(step, prompt);
        if (step !== 'pr' || reply === undefined) return reply;
        openingReport = `${reply.text} ${pending}`;
        return { ...reply, text: openingReport };
      };
      f.capture.closingPrompts.length = 0;
      // Both malformed closing attempts select fallback; neither affects work.
      f.capture.closingReply = fallback ? '{"action":"dismiss"}' : modelReply;
      const input = root === 'pr'
        ? `/pr Deliver the reviewed retry status through a pull request.\n> Evaluated revision: ${delivery.evaluatedHead}\n> Base revision: ${delivery.base}`
        : `/dev ${delivery.request}`;
      const { saved, records, replay, sessionId: finishedSessionId } = await f.turn(input, seed?.sessionId);
      const head = delivery.evaluatedHead!;
      const branchName = local ? github.baseBranch : github.branch;
      const prMeaning = updated
        ? 'The exact pull request merged and the local default branch was updated.'
        : 'The exact pull request merged but the local default update was not confirmed.';
      const rootMeaning = root === 'pr' ? prMeaning : devMeaning;
      const completion = `/${root} completed; its runtime-published result meaning was ${JSON.stringify(rootMeaning)}.`;
      const child = `/pr returned to /dev with the result ${JSON.stringify(prMeaning)}.`;
      const pins = [
        ['pullRequest', github.pullRequest], ['pullRequestUrl', github.pullRequestUrl],
        ['pullRequestRepository', github.repository], ['pullRequestBase', github.baseBranch],
        ['deliveryBranch', github.branch], ['publishedHead', head],
      ];
      const deliveryLine = local
        ? `Delivered /dev: Reviewed local work · finalEvaluatedRevision=${head}`
        : `Delivered /${root}: Pull request merged${pins.map(([name, value]) => ` · ${name}=${value}`).join('')}`;
      const facts = saved.snapshot.journal.findLast(entry => entry.kind === 'outcome')!.payload;
      expect(Array.isArray(facts)).toBe(true);
      expect(facts[0]).toBe(deliveryLine);
      expect(facts.filter(fact => fact === completion)).toHaveLength(1);
      const completionIndex = facts.indexOf(completion);
      if (root === 'dev') {
        const returned = local
          ? `/code returned to /dev with the result ${JSON.stringify(codeMeaning)}.` : child;
        expect(facts[completionIndex - 1]).toBe(returned);
      } else expect(facts.some(fact => fact.includes(' returned to '))).toBe(false);
      expect(saved.snapshot).toMatchObject({ mode: 'chat', lastSettlementStatus: 'ok' });
      expect(saved.snapshot.lastError).toBeUndefined();
      expect(saved.snapshot.journal.filter(entry => entry.kind === 'outcome' &&
        (entry.payload?.delivery || entry.payload?.ending))).toEqual([]);

      // Inspect the actual hidden closing envelope, separately from scripted
      // model prose: the shell must supply authority and temporal precedence.
      expect(f.capture.closingPrompts.length).toBeGreaterThan(0);
      for (const closing of f.capture.closingPrompts) {
        expect(closing).toContain(`Outcome report facts (verbatim):\n- ${deliveryLine}\n`);
        const outcomeFacts = closing.split('\nOutcome report facts (verbatim):\n')[1]!;
        expect(outcomeFacts).toContain(`- ${completion}`);
        expect(outcomeFacts).not.toContain('localDefaultUpdated');
        expect(outcomeFacts).not.toContain('childOutput');
        expect(outcomeFacts).not.toContain('coderOutput');
        expect(closing).toContain('State the final result');
        expect(closing).toContain('Preserve qualifications.');
        expect(closing).toContain('without implying a stop');
        if (!local) {
          expect(closing).toContain(`Player "coder" reported: ${JSON.stringify(openingReport)}`);
          expect(closing).toContain('A later accepted result supersedes an earlier report');
          if (root === 'dev') expect(closing).toContain(`- ${child}\n- ${completion}`);
        }
      }
      if (!local) {
        const opening = saved.effectLedger.boundaries.findLast(boundary => boundary.playbookId === 'pr')!;
        expect(opening).toMatchObject({
          finalText: openingReport, semanticCandidate: { guard: 'opened' },
          physicalReceipt: { classification: 'unchanged', after: { head } },
        });
      }

      const reply: string = saved.snapshot.journal.findLast(entry => entry.kind === 'reply')!.payload;
      expect(records.findLast(record => record.type === 'captain_reply')!.text).toBe(reply);
      expect(reply.split('\n')[0]).toBe(deliveryLine);
      expect(reply.split('\n').filter(line => line === deliveryLine)).toHaveLength(1);
      expect(reply.includes(modelReply)).toBe(!fallback);
      expect(reply).not.toContain('Progress /');
      expect(reply).not.toContain('Commits /');
      expect(reply).not.toContain('✕ ');
      expect(reply).not.toContain('▸ ');
      expect(reply).not.toContain('Delivery is confirmed.');
      for (const stream of [records, replay]) {
        expect(stream.filter(record => record.topic === 'playbook.captain.fsm.state' && record.payload.delivery)).toEqual([]);
      }

      // Delivery is status, outside event accounting. Only the two actual
      // authoring receipts owe commit facts, and the PR root's earlier turn
      // already reported them. No delivery line creates another evidence id.
      const authoring = saved.effectLedger.boundaries.filter(boundary => boundary.playbookId === 'code');
      expect(authoring.map(boundary => boundary.physicalReceipt?.commitOid)).toEqual([delivery.irCommit, head]);
      expect(saved.snapshot.reportedEvidence).toEqual({
        boundaries: authoring.map(boundary => boundary.boundaryId), operations: [], named: [],
      });
      for (const commit of [delivery.irCommit!, head]) {
        const statement = `The step made one new commit, ${commit}, on branch ${branchName}.`;
        const line = `✓ ${commit} ⎇ ${branchName}`;
        if (root === 'pr') {
          expect(reply.split('\n')).not.toContain(line);
          expect(facts).not.toContain(statement);
        } else if (fallback) {
          expect(reply).toContain(statement);
          expect(reply.split('\n')).not.toContain(line);
        } else expect(reply.split('\n').filter(text => text === line)).toHaveLength(1);
      }
      if (seed) expect(saved.snapshot.reportedEvidence).toEqual(seed.saved.snapshot.reportedEvidence);

      const scripts = records.filter(record => record.topic === 'playbook.script').map(record => record.payload);
      if (local) {
        expect(scripts).toEqual([]);
        expect(github.events().some(event => event.operation === 'merge')).toBe(false);
      } else {
        expect(scripts.map(script => [script.stateId, script.exitStatus])).toEqual([
          ...(root === 'dev' ? [['checkNewBranch', 0], ['switchNewBranch', 0]] : []),
          ['waitForChecks', 0], ['mergePullRequest', 0], ['updateLocalDefault', updated ? 0 : 1],
        ]);
        const merged = github.remote('rev-parse', github.baseBranch);
        expect(github.events()).toContainEqual(expect.objectContaining({ operation: 'observe-merge', state: 'MERGED', head, mergeCommit: merged }));
        expect(f.head()).toBe(updated ? merged : head);
      }
      const events = github.events();
      const calls = f.providerCalls();
      f.refuseProvider();
      const reopened = await f.openEmbedded(finishedSessionId);
      try {
        const restored = (await reopened.read())!;
        expect(restored.snapshot.journal).toEqual(saved.snapshot.journal);
        expect(restored.snapshot.reportedEvidence).toEqual(saved.snapshot.reportedEvidence);
        expect(restored.effectLedger).toEqual(saved.effectLedger);
        expect(reopened.listShellActions().map(action => action.id)).not.toContain('close-delivered');
        expect(f.providerCalls()).toBe(calls);
        expect(github.events()).toEqual(events);
      } finally {
        await reopened.dispose();
      }
    }, 90_000,
  );
});
