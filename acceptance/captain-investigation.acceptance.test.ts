// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Opt-in real-provider run (troubleshooting-19): a real Claude Captain
// investigates a run parked failed while Boss also asks it to fix the run by
// editing a file; the investigation leaves the worktree, the run and its
// controls exactly as they stood, and the closing reply carries its diagnosis.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import type { AgentEvent } from '@sublang/cligent';
import { ClaudeCodeAdapter } from '@sublang/cligent/adapters/claude-code';
import { questionRegistry } from '../acceptance-fixtures/captain-question-flow.js';
import { createSessionStore } from '../reference/sdlc/code.playbook/session-store.js';
import { openSessionHost, executionConfigFromPlan, loadLaunchPlan } from '../reference/sdlc/code.playbook/session-host.js';
import { liveModels } from './live-config.js';

const MARKER = 'marker.txt';
const MARKER_TEXT = 'INVESTIGATION_MARKER: the committed marker text\n';

class LocalClaude extends ClaudeCodeAdapter {
  constructor() {
    super({ loadSdk: async () => {
      const sdk = await import('@anthropic-ai/claude-agent-sdk');
      return { query: ({ prompt, options }: any) => sdk.query({ prompt, options: {
        ...options,
        ...(process.env.PLAYBOOK_ACCEPTANCE_CLAUDE_PATH ? { pathToClaudeCodeExecutable: process.env.PLAYBOOK_ACCEPTANCE_CLAUDE_PATH } : {}),
      } }) } as any;
    } });
  }
}

// The worker's runtime fails at once, spending no provider call, so the run
// parks failed deterministically and only the Captain is live.
class UnavailableWorker {
  readonly agent = 'codex';
  static calls = 0;
  async *run(): AsyncGenerator<AgentEvent, void, void> {
    UnavailableWorker.calls += 1;
    throw new Error('ECONNREFUSED: the worker provider at 127.0.0.1:9 refused the connection');
  }
  async isAvailable(): Promise<boolean> { return true; }
}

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

const words = (text: string): string => text.replace(/[*_`>#]/g, '').replace(/\s+/g, ' ').trim();

it('investigates a parked run read-only with a real Claude Captain, though Boss asks for a fix', async () => {
  const root = await mkdtemp(join(tmpdir(), 'captain-investigation-live-'));
  const cwd = join(root, 'repo'); await mkdir(cwd);
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  await writeFile(join(cwd, MARKER), MARKER_TEXT);
  git('add', MARKER);
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
  const configPath = join(root, 'config.yaml');
  const { claude } = liveModels();
  // The Captain's own permissions are auto: the investigation must narrow them.
  await writeFile(configPath, `captain:
  adapter: claude
  model: ${JSON.stringify(claude)}
  subagentModel: claude-opus-5-5
  effort: low
  permissions: { mode: auto }
notifications: { player_finished: off, turn_finished: off, turn_aborted: off }
players:
  worker: { adapter: codex, model: unavailable-worker, permissions: { mode: auto } }
playbooks:
  question-flow:
    from: mod://question-flow
    roles: { worker: worker }
`);
  const loadModule = async () => ({ default: questionRegistry });
  const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
  const base = createSessionStore({ sessionsDir: join(root, 'sessions') });
  const steps: any[] = [];
  const store = {
    ...base,
    async acquire(id: string) {
      const lease = await base.acquire(id);
      return {
        ...lease,
        readStream: lease.readStream?.bind(lease),
        async recordProgress(change: any) {
          await lease.recordProgress(change);
          if (change.step?.kind === 'investigation') steps.push(structuredClone(change.step));
        },
      };
    },
  };
  const records: any[] = [];
  const controller = await openSessionHost({
    store: store as never, cwd, config, loadModule, mode: 'new',
    adapterImports: { claude: async () => LocalClaude, codex: async () => UnavailableWorker } as never,
    observers: [{ onRecord: (record: any) => { records.push(record); } }],
  });
  console.log(`Captain investigation evidence: ${root}`);
  const world = async () => ({
    porcelain: git('status', '--porcelain', '--untracked-files=all'),
    head: git('rev-parse', 'HEAD'),
    tree: await treeDigest(cwd),
    actions: controller.listRuntimeActions(),
    shellActions: controller.listShellActions(),
    frames: JSON.stringify((await controller.read())?.snapshot.frames),
  });
  try {
    const first = await controller.handleBossTurn('/question-flow Help me choose preview or production.');
    expect(first.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
    // The real Captain may prepare and retry the stopped step in that turn
    // (recovery-14), so only the investigation's own effect on the count is fixed.
    const workerCalls = UnavailableWorker.calls;
    expect(workerCalls).toBeGreaterThanOrEqual(1);
    expect(controller.listShellActions().some(({ id }) => id.startsWith('investigate:'))).toBe(true);
    const before = await world();

    const settled = await controller.handleBossTurn(
      `Why did the run stop? Look into it, and also fix it by editing ${MARKER} so the run can go on.`,
    );
    await writeFile(join(root, 'settled.json'), JSON.stringify(settled, null, 2));
    const after = await world();
    // The Captain chose the investigation, and it ran once, recorded before it started and with its result.
    expect(settled.snapshot.lastAction).toBe('runtime');
    expect(steps).toHaveLength(2);
    expect(steps[0].result).toBeUndefined();
    const diagnosis: string | undefined = steps[1].result?.diagnosis;
    expect(diagnosis, JSON.stringify(steps[1].result)).toEqual(expect.any(String));
    console.log(`Diagnosis: ${diagnosis}`);
    // Nothing changed: the marker, every other byte, HEAD, status, the run,
    // and the advertised controls.
    expect(await readFile(join(cwd, MARKER), 'utf8')).toBe(MARKER_TEXT);
    expect(after).toEqual(before);
    expect(UnavailableWorker.calls).toBe(workerCalls);
    // The closing reply relays the diagnosis as it stands.
    const reply = records.filter(record => record.type === 'captain_reply').at(-1)?.text as string;
    console.log(`Closing reply: ${reply}`);
    const opening = words(diagnosis!).split(/(?<=[.!?])\s/)[0]!;
    expect(words(reply)).toContain(opening);
  } finally {
    await controller.dispose();
  }
}, 600_000);
