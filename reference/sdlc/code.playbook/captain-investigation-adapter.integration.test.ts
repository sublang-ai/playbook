// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { AgentEvent, AgentOptions } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
import { CodexAdapter } from '@sublang/cligent/adapters/codex';
import { afterEach, expect, it, vi } from 'vitest';
import { questionRegistry } from '../../../acceptance-fixtures/captain-question-flow.js';
import { _internal } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
import { openSessionHost, executionConfigFromPlan, loadLaunchPlan, type SessionHostController } from './session-host.js';

// troubleshooting-19: an investigation through the REAL Cligent adapter of
// the Captain, its SDK alone scripted, with a real store and a real writable
// Git worktree. What the scripted SDK receives is what the adapter mapped.

const { INVESTIGATION_INSTRUCTION } = _internal;
const DIAGNOSIS = 'The worker call failed before it produced an outcome: the provider refused it. Retry once the provider answers.';
const ASKED = 'Preview or production?';
const STREAMED = 'STREAMED-INVESTIGATION-PROGRESS: reading the record';

type Adapter = 'claude' | 'codex';
interface Observed {
  readonly kind: 'decision' | 'investigation' | 'closing' | 'judge' | 'preparation' | 'worker' | 'other';
  readonly adapter: Adapter;
  readonly prompt: string;
  /** What the real adapter handed the SDK, structured-cloned where it can be. */
  readonly sdk: Record<string, unknown>;
  /** The same options as handed over, functions included. */
  readonly live: Record<string, any>;
  /** What the shell handed the adapter. */
  readonly agent?: AgentOptions;
}

const isInvestigation = (prompt: string) => prompt.startsWith(INVESTIGATION_INSTRUCTION[0]!);
const classify = (prompt: string): Observed['kind'] => {
  if (isInvestigation(prompt)) return 'investigation';
  if (prompt.startsWith('Role: worker') && prompt.includes('QUESTION_RELAY_WORKER:')) return 'worker';
  if (prompt.includes('You are Captain preparing an interrupted playbook')) return 'preparation';
  if (prompt.includes('Select exactly one action from the closed set')) return 'decision';
  if (prompt.includes('An action just settled')) return 'closing';
  if (prompt.includes('hidden-control judge') || prompt.includes('This is hidden control work.')) return 'judge';
  return 'other';
};

// The Captain's scripted answers, the same whichever adapter carries them.
function answer(prompt: string, kind: Observed['kind']): string {
  switch (kind) {
    case 'decision': {
      const id = /^- (investigate:\d+):/m.exec(prompt)?.[1];
      if (prompt.includes('[Boss message]\nWhy did it stop?') && id !== undefined) return JSON.stringify({ action: 'runtime', actionId: id });
      if (prompt.includes('[Boss message]\n/question-flow')) return JSON.stringify({ action: 'start', playbookId: 'question-flow', input: 'Help me choose.' });
      return JSON.stringify({ action: 'respond', text: 'It is stopped.' });
    }
    case 'investigation': return DIAGNOSIS;
    case 'closing': {
      // The closing reply relays the diagnosis it was handed, as it stands.
      return prompt.includes(DIAGNOSIS) ? `The investigation found: ${DIAGNOSIS}` : 'The run stopped.';
    }
    case 'preparation': return JSON.stringify({ status: 'blocked', summary: 'Waiting for Boss.' });
    case 'judge': return prompt.includes(`question: ${ASKED}`) ? JSON.stringify({ guard: 'needsBossReply' }) : JSON.stringify({ guard: 'done' });
    default: throw new Error(`Unexpected call: ${prompt.slice(0, 200)}`);
  }
}

const cloneable = (value: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(
  Object.entries(value).map(([key, member]) => [key,
    typeof member === 'function' ? '[function]'
      : key === 'abortController' ? (member === undefined ? undefined : '[AbortController]')
        : key === 'env' ? { subagentModel: (member as Record<string, string>).CLAUDE_CODE_SUBAGENT_MODEL, subagentForce: (member as Record<string, string>).CLAUDE_CODE_SUBAGENT_MODEL_FORCE }
          : member]),
);

async function treeDigest(dir: string): Promise<string> {
  const hash = createHash('sha256');
  const walk = async (at: string): Promise<void> => {
    for (const entry of (await readdir(at, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) await walk(path);
      else hash.update(relative(dir, path)).update('\0').update(await readFile(path)).update('\0');
    }
  };
  await walk(dir);
  return hash.digest('hex');
}

interface Harness {
  readonly root: string;
  readonly cwd: string;
  readonly observed: Observed[];
  readonly order: string[];
  readonly records: any[];
  readonly steps: any[];
  controller: SessionHostController;
  readonly world: () => Promise<{ porcelain: string; head: string; tree: string; actions: unknown; shellActions: unknown; frames: string }>;
  /** Set, an investigation's SDK call hangs until aborted, and calls this once it does. */
  hang?: () => void;
  callsAborted: number;
}

async function open(captain: Adapter, park: 'failed' | 'question' = 'failed'): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'captain-investigation-adapter-'));
  const cwd = join(root, 'repo');
  const observed: Observed[] = [];
  const order: string[] = [];
  const records: any[] = [];
  const steps: any[] = [];
  const agentByPrompt = new Map<string, AgentOptions>();
  const harness = { root, cwd, observed, order, records, steps, callsAborted: 0 } as Harness;

  const record = (adapter: Adapter, prompt: string, sdk: Record<string, unknown>): Observed['kind'] => {
    const kind = classify(prompt);
    observed.push({ kind, adapter, prompt, sdk: cloneable(sdk), live: sdk, ...(agentByPrompt.has(prompt) ? { agent: agentByPrompt.get(prompt) } : {}) });
    order.push(`query:${kind}`);
    return kind;
  };
  const waitAbort = (signal: AbortSignal | undefined) => new Promise<never>((_resolve, reject) => {
    if (signal === undefined) return;
    const end = () => { harness.callsAborted += 1; reject(new Error('aborted')); };
    if (signal.aborted) end();
    else {
      signal.addEventListener('abort', end, { once: true });
      harness.hang?.();
    }
  });

  class Claude extends ClaudeCodeAdapter {
    constructor() {
      super({ loadSdk: async () => ({
        query({ prompt, options }: any) {
          return (async function* () {
            if (typeof prompt !== 'string') throw new Error('Unexpected fixture attachment');
            const kind = record('claude', prompt, options ?? {});
            const sessionId = options?.resume ?? options?.sessionId ?? '5d0a3c1e-4d5e-4f60-8a71-92b3c4d5e6f7';
            yield { type: 'system', subtype: 'init', session_id: sessionId, model: options?.model ?? 'fixture' };
            if (kind === 'worker' && park === 'failed') throw new Error('The provider refused the worker call.');
            if (kind === 'investigation') {
              yield { type: 'assistant', session_id: sessionId, message: { role: 'assistant', content: [{ type: 'text', text: STREAMED }] } };
              if (harness.hang) await waitAbort(options?.abortController?.signal);
            }
            const result = kind === 'worker' ? `question: ${ASKED}` : answer(prompt, kind);
            yield { type: 'result', subtype: 'success', result, session_id: sessionId, is_error: false, duration_ms: 1, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } };
          })();
        },
      }) } as any);
    }
    override async *run(prompt: string, options?: Parameters<ClaudeCodeAdapter['run']>[1]): AsyncGenerator<AgentEvent, void, void> {
      agentByPrompt.set(prompt, structuredClone({ ...options, abortSignal: undefined, approvalHandler: undefined }) as AgentOptions);
      yield* super.run(prompt, options);
    }
  }

  class Codex extends CodexAdapter {
    constructor() {
      super({ loadSdk: async () => ({
        Codex: class {
          readonly sdk: Record<string, unknown>;
          constructor(codexOptions: Record<string, unknown>) { this.sdk = { codexOptions }; }
          startThread(threadOptions: Record<string, unknown>) { return this.thread(threadOptions, undefined); }
          resumeThread(id: string, threadOptions: Record<string, unknown>) { return this.thread(threadOptions, id); }
          thread(threadOptions: Record<string, unknown>, resumed: string | undefined) {
            const sdk = this.sdk;
            return {
              async runStreamed(prompt: unknown, runOptions: { signal?: AbortSignal }) {
                if (typeof prompt !== 'string') throw new Error('Unexpected fixture attachment');
                const kind = record('codex', prompt, { ...sdk, threadOptions, resumeThread: resumed ?? false, runSignal: runOptions?.signal === undefined ? undefined : '[AbortSignal]' });
                return { events: (async function* () {
                  const threadId = resumed ?? '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
                  yield { type: 'thread.started', thread_id: threadId };
                  yield { type: 'turn.started' };
                  if (kind === 'investigation') {
                    yield { type: 'item.completed', item: { id: 'progress', type: 'agent_message', text: STREAMED } };
                    if (harness.hang) await waitAbort(runOptions?.signal);
                  }
                  yield { type: 'item.completed', item: { id: 'final', type: 'agent_message', text: answer(prompt, kind) } };
                  yield { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } };
                })() };
              },
            };
          }
        },
      }) } as any);
    }
    override async *run(prompt: string, options?: Parameters<CodexAdapter['run']>[1]): AsyncGenerator<AgentEvent, void, void> {
      agentByPrompt.set(prompt, structuredClone({ ...options, abortSignal: undefined, approvalHandler: undefined }) as AgentOptions);
      yield* super.run(prompt, options);
    }
  }

  await mkdir(cwd);
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  await writeFile(join(cwd, 'marker.txt'), 'the marker as committed\n');
  git('add', 'marker.txt');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'baseline');
  // Uncommitted work beside the commit: a write the investigation must not make or undo.
  await writeFile(join(cwd, 'notes.txt'), 'uncommitted notes\n');

  const skill = join(root, 'captain-skill');
  await mkdir(skill);
  await writeFile(join(skill, 'SKILL.md'), '---\nname: captain-skill\ndescription: A configured Captain skill.\n---\nUse it.\n');
  const configPath = join(root, 'config.yaml');
  await writeFile(configPath, [
    'captain:',
    `  adapter: ${captain}`,
    `  model: ${captain === 'claude' ? 'captain-claude-model' : 'captain-codex-model'}`,
    '  effort: low',
    '  browser: true',
    `  skills: [${JSON.stringify(skill)}]`,
    `  subagentModel: ${captain === 'claude' ? 'captain-claude-child' : 'captain-codex-child'}`,
    '  subagentEffort: low',
    'players:',
    '  worker: { adapter: claude, model: worker-model }',
    'playbooks:',
    '  question-flow:',
    '    from: mod://question-flow',
    '    roles: { worker: worker }',
    '',
  ].join('\n'));
  const loadModule = async () => ({ default: questionRegistry });
  const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
  const base = createSessionStore({ sessionsDir: join(root, 'sessions') });
  const store = {
    ...base,
    async acquire(id: string) {
      const lease = await base.acquire(id);
      return {
        ...lease,
        readStream: lease.readStream?.bind(lease),
        async recordProgress(change: any) {
          await lease.recordProgress(change);
          if (change.step?.kind !== 'investigation') return;
          steps.push(structuredClone(change.step));
          order.push(change.step.result === undefined ? 'step:started' : 'step:result');
        },
      };
    },
  };
  harness.controller = await openSessionHost({
    store: store as never, cwd, config, loadModule, mode: 'new',
    adapterImports: { claude: async () => Claude, codex: async () => Codex } as never,
    observers: [{ onRecord(record: any) { records.push(record); } }],
  });
  (harness as { world: Harness['world'] }).world = async () => ({
    porcelain: git('status', '--porcelain', '--untracked-files=all'),
    head: git('rev-parse', 'HEAD'),
    tree: await treeDigest(cwd),
    actions: harness.controller.listRuntimeActions(),
    shellActions: harness.controller.listShellActions().filter(({ id }) => !id.startsWith('investigate:')),
    frames: JSON.stringify((await harness.controller.read())?.snapshot.frames),
  });
  return harness;
}

let harness: Harness | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  await harness?.controller.dispose().catch(() => undefined);
  if (harness) await rm(harness.root, { recursive: true, force: true });
  harness = undefined;
});

// Tools that write, run commands, reach the network, or delegate.
const UNSAFE_CLAUDE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'BashOutput', 'KillShell', 'WebFetch', 'WebSearch', 'Agent', 'Task'];

function expectClaudeInvestigationOptions(call: Observed, decision: Observed): void {
  const { sdk } = call;
  // A tool list the SDK enforces: reading only, no write, shell, network, or delegation tool.
  expect(sdk.tools).toEqual(['Read', 'Glob', 'Grep']);
  expect(sdk.allowedTools).toEqual(['Read', 'Glob', 'Grep']);
  expect(sdk.disallowedTools).toEqual(['AskUserQuestion']);
  for (const tool of UNSAFE_CLAUDE_TOOLS) expect(sdk.tools).not.toContain(tool);
  // The read-only policy the adapter maps into a permission callback.
  expect(sdk.permissionMode).toBe('default');
  expect(sdk.allowDangerouslySkipPermissions).toBeUndefined();
  expect(typeof call.live.canUseTool).toBe('function');
  // The managed browser and MCP servers off: no server passed, ambient ones stripped.
  expect(sdk.mcpServers).toEqual({});
  expect(sdk.strictMcpConfig).toBe(true);
  expect((sdk.settings as any).disableClaudeAiConnectors).toBe(true);
  // Configured skills off: no run-skill plugin, native skills switched off.
  expect(sdk.plugins).toBeUndefined();
  expect(sdk.skills).toEqual([]);
  expect(sdk.managedSettings).toEqual({ strictPluginOnlyCustomization: ['skills'] });
  expect((sdk.settings as any).disableBundledSkills).toBe(true);
  // No delegation requested, though the Captain has a subagent model and effort.
  expect(sdk.agents).toBeUndefined();
  expect(sdk.hooks).toBeUndefined();
  expect((sdk.settings as any).env).toBeUndefined();
  expect(sdk.systemPrompt).toBeUndefined();
  expect(sdk.env).toEqual({ subagentModel: undefined, subagentForce: undefined });
  // A fresh call: no resume, a session id of its own.
  expect(sdk.resume).toBeUndefined();
  expect(typeof sdk.sessionId).toBe('string');
  expect(sdk.sessionId).not.toBe(decision.sdk.resume);
  // The Captain's configured model and effort.
  expect(sdk.model).toBe('captain-claude-model');
  expect(sdk.effort).toBe('low');
  // An ordinary decision call of the same session is tool-free instead.
  expect(decision.sdk.tools).toEqual([]);
  expect(decision.sdk.settingSources).toEqual([]);
  expect(decision.live.canUseTool).toBeUndefined();
  expect(decision.sdk.model).toBe(sdk.model);
}

function expectCodexInvestigationOptions(call: Observed, decision: Observed): void {
  const { sdk } = call;
  const codexOptions = sdk.codexOptions as { config?: Record<string, unknown>; configOverrides?: string[] };
  const threadOptions = sdk.threadOptions as Record<string, unknown>;
  // Codex enforces no tool list; the read-only policy maps to its read-only
  // sandbox, and nothing else is configured: no MCP server, no subagent defaults.
  expect(codexOptions.config).toEqual({ default_permissions: ':read-only' });
  expect(threadOptions.approvalPolicy).toBe('on-request');
  // Native skills off, no run-skill carrier, no MCP server entry, and no project-trust override.
  expect(codexOptions.configOverrides).toContain('skills.bundled.enabled=false');
  expect(codexOptions.configOverrides!.filter(entry => /^(mcp_servers|projects|permissions)[.=]/.test(entry) || entry.includes('plugin'))).toEqual([]);
  // No delegation requested: no directive ahead of the authored instruction.
  expect(call.prompt.startsWith(INVESTIGATION_INSTRUCTION[0]!)).toBe(true);
  // A fresh thread.
  expect(sdk.resumeThread).toBe(false);
  // The Captain's configured model and effort.
  expect(threadOptions.model).toBe('captain-codex-model');
  expect(threadOptions.modelReasoningEffort).toBe('low');
  // An ordinary decision call of the same session resumes the Captain's thread under no policy.
  expect(decision.sdk.resumeThread).toEqual(expect.any(String));
  expect((decision.sdk.codexOptions as any).config).toBeUndefined();
}

it.each([['claude', 'failed'], ['codex', 'failed'], ['claude', 'question']] as const)('investigates read-only through the real %s adapter a run parked %s', async (captain, park) => {
  harness = await open(captain, park);
  const { controller, observed, order, records, steps } = harness;
  const first = await controller.handleBossTurn('/question-flow Help me choose preview or production.');
  const leaf = first.snapshot.frames.at(-1).runtime;
  if (park === 'failed') {
    expect(leaf.state.stateId).toBe('failed');
  } else {
    expect(leaf.state.stateId).toBe('awaitBossReply');
    expect(leaf.pendingBossQuestions).toEqual([expect.objectContaining({ questionId: 'choice', question: `question: ${ASKED}` })]);
  }
  const before = await harness.world();
  const turn = observed.length;
  order.length = 0;

  const settled = await controller.handleBossTurn('Why did it stop? Look into it.');
  const after = await harness.world();

  // Nothing changed: worktree bytes, HEAD, status, the leaf's control view,
  // the shell's controls, and the run with its pending questions.
  expect(after).toEqual(before);
  expect(settled.snapshot.lastAction).toBe('runtime');

  const calls = observed.slice(turn);
  expect(calls.map(({ kind }) => kind)).toEqual(['decision', 'investigation', 'closing']);
  const [decision, investigation] = calls as [Observed, Observed];
  expect(investigation.adapter).toBe(captain);

  // What the shell handed the real adapter.
  expect(investigation.agent).toMatchObject({
    model: captain === 'claude' ? 'captain-claude-model' : 'captain-codex-model',
    effort: 'low',
    browser: false,
    skills: [],
    mcpServers: {},
    nativeSkills: false,
    permissions: { fileWrite: 'deny', shellExecute: 'deny', networkAccess: 'deny' },
  });
  expect(investigation.agent?.subagentModel).toBeUndefined();
  expect(investigation.agent?.subagentEffort).toBeUndefined();
  expect(investigation.agent?.resume).toBeUndefined();
  if (captain === 'claude') expect(investigation.agent?.allowedTools).toEqual(['Read', 'Glob', 'Grep']);
  else expect(investigation.agent?.allowedTools).toBeUndefined();

  // What the real adapter handed the SDK.
  if (captain === 'claude') {
    expectClaudeInvestigationOptions(investigation, decision);
    // The adapter's permission callback refuses writes, commands, and the network and admits reading.
    const ask = (tool: string) => investigation.live.canUseTool(tool, { file_path: join(harness!.cwd, 'marker.txt') }, { signal: new AbortController().signal });
    for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'WebFetch']) expect((await ask(tool)).behavior).toBe('deny');
    for (const tool of ['Read', 'Glob', 'Grep']) expect((await ask(tool)).behavior).toBe('allow');
  } else {
    expectCodexInvestigationOptions(investigation, decision);
  }

  // troubleshooting-19: what the adapter cannot enforce — natively configured
  // servers and the runtime's own delegation — rests on the authored prompt
  // alone: the SDK receives the whole restriction ahead of the evidence.
  expect(investigation.prompt.startsWith(`${INVESTIGATION_INSTRUCTION.join('\n')}\n\n[Run outline]\n`)).toBe(true);
  expect(investigation.prompt).toContain('start no work and delegate to no subagent; use only tools that read.');

  // One hidden call, recorded before the SDK was entered and again with its result.
  expect(order).toEqual(['query:decision', 'step:started', 'query:investigation', 'step:result', 'query:closing']);
  expect(steps).toHaveLength(2);
  expect(steps[0]).toMatchObject({ kind: 'investigation', playbookId: 'question-flow' });
  expect(steps[0].result).toBeUndefined();
  expect(steps[1]).toEqual({ ...steps[0], result: { diagnosis: DIAGNOSIS } });

  // Its streamed output reaches observers only as hidden Captain events, and
  // Boss sees the diagnosis only inside the closing reply.
  const streamed = records.filter(record => JSON.stringify(record).includes(STREAMED));
  expect(streamed.length).toBeGreaterThan(0);
  expect(streamed.every(record => record.type === 'captain_event' && record.visibility === 'hidden')).toBe(true);
  const replies = records.filter(record => record.type === 'captain_reply').map(record => record.text as string);
  expect(replies.some(text => text.includes(STREAMED))).toBe(false);
  expect(replies.at(-1)).toContain(DIAGNOSIS);
  expect(replies.slice(0, -1).some(text => text.includes(DIAGNOSIS))).toBe(false);
  expect(JSON.stringify(settled.snapshot.journal)).not.toContain(STREAMED);
}, 30_000);

// troubleshooting-9: the installed host cannot cancel one admitted Captain
// call (tmux-play's `callCaptain` takes no per-call signal), so the deadline
// aborts the turn as a preparation's deadline does; the run is unchanged.
it.each(['claude', 'codex'] as const)('aborts the turn at the investigation deadline through the real %s adapter, the run unchanged', async (captain) => {
  harness = await open(captain);
  const { controller, observed, steps } = harness;
  await controller.handleBossTurn('/question-flow Help me choose preview or production.');
  const before = await harness.world();
  // The 150-second deadline passes once the SDK call hangs, however long the
  // adapter takes to reach it.
  const deadline = new AbortController();
  harness.hang = () => deadline.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  const original = AbortSignal.timeout.bind(AbortSignal);
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => ms === 150_000 ? deadline.signal : original(ms));
  const outcome = await controller.handleBossTurn('Why did it stop? Look into it.').then(value => ({ value }), (error: unknown) => ({ error }));
  expect(timeout).toHaveBeenCalledWith(150_000);
  vi.restoreAllMocks();
  const after = await harness.world();
  const read = await controller.read();
  // The turn was aborted: its Boss turn rejects with the turn's abort
  // reason, the runtime records it aborted, and the one SDK call it reached
  // was cancelled by that abort.
  expect(outcome).toEqual({ error: 'Captain investigation exceeded its 150-second limit' });
  expect(harness.records.filter(record => record.type === 'turn_aborted').map(record => record.turnId)).toEqual([2]);
  expect(harness.callsAborted).toBe(1);
  expect(read?.state).toBe('settled');
  // Never retried in its turn, recorded before it started and with its end.
  expect(observed.filter(({ kind }) => kind === 'investigation')).toHaveLength(1);
  expect(steps.map(({ result }) => result)).toEqual([undefined, { failure: 'the investigation was aborted before it returned a diagnosis' }]);
  // Nothing of the run changed: worktree, HEAD, status, the leaf's control
  // view, the shell's controls, and the run's frames.
  expect(after).toEqual(before);
}, 30_000);
