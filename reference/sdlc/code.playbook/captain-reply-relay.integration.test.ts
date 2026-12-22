// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// DR-113: the closing reply of an inspection relays the accepted worker
// report as supplied and attributed, and reply validation admits a quote of
// that report as evidence (captain-playbook-27, playbook-captain-96). The
// shipped INSPECT playbook runs through the durable session host; only the
// agents are scripted.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent, type AgentOptions } from '@sublang/cligent';
import { expect, it } from 'vitest';
import inspectRegistry from '../../inspect/playbooks/inspect/inspect.playbook/inspect.registry.js';
import { createSessionStore } from './session-store.js';
import { openSessionHost, executionConfigFromPlan, loadLaunchPlan } from './session-host.js';

const CLOSING = 'An action just settled for the current Boss turn';
const DECISION = 'Select exactly one action from the closed set';
const JUDGE = 'You are the Playbook Captain shell hidden-control judge.';
const INSPECTOR = 'Inspect the requested material';
const REQUEST = 'Which parser module handles comments?';

interface Inspection {
  /** Every closing-reply prompt, in order. */
  readonly closingPrompts: readonly string[];
  /** Every reply surfaced to Boss. */
  readonly replies: readonly string[];
}

/** One Boss turn that starts INSPECT on `REQUEST`; the inspector reports `report`. */
async function inspect(report: string, closingReplies: readonly string[]): Promise<Inspection> {
  const root = await mkdtemp(join(tmpdir(), 'playbook-relay-'));
  const cwd = join(root, 'repo');
  const closingPrompts: string[] = [];
  const records: { type: string; text?: string }[] = [];
  const closing = [...closingReplies];
  class Adapter {
    readonly agent = 'claude-code';
    async *run(prompt: string, options?: AgentOptions) {
      let result: string;
      if (prompt.includes(CLOSING)) {
        closingPrompts.push(prompt);
        result = closing.shift() ?? 'No scripted closing reply remains.';
      } else if (prompt.includes(DECISION)) {
        result = JSON.stringify({ action: 'start', playbookId: 'inspect', input: REQUEST });
      } else if (prompt.startsWith(JUDGE)) {
        result = JSON.stringify({ guard: 'completed', status: 'complete' });
      } else if (prompt.includes(INSPECTOR)) {
        result = report;
      } else throw new Error(`Unexpected call: ${prompt.slice(0, 150)}`);
      yield createEvent('done', this.agent, { status: 'success', result, resumeToken: options?.resume ?? randomUUID(), usage: { toolUses: 0 }, durationMs: 1 });
    }
  }
  try {
    await mkdir(cwd); execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'baseline'], { cwd });
    const configPath = join(root, 'config.yaml');
    await writeFile(configPath, 'captain: { adapter: claude, model: captain }\nplayers:\n  inspector: { adapter: claude, model: inspector }\nplaybooks:\n  inspect:\n    from: mod://inspect\n    roles: { inspector: inspector }\n');
    const loadModule = async () => ({ default: inspectRegistry });
    const adapterImports = { claude: async () => Adapter } as never;
    const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
    const store = createSessionStore({ sessionsDir: join(root, 'sessions') });
    const controller = await openSessionHost({ store, cwd, config, loadModule, adapterImports, mode: 'new', observers: [{ onRecord(record: any) { records.push(record); } }] });
    try {
      await controller.handleBossTurn(REQUEST);
    } finally {
      await controller.dispose();
    }
    return {
      closingPrompts,
      replies: records.filter((record) => record.type === 'captain_reply').map((record) => record.text!),
    };
  } finally { await rm(root, { recursive: true, force: true }); }
}

const REPORT = [
  'Comments are handled in `src/lexer.ts`: the tokenizer drops them before parsing.',
  'The old router there still emits {"action": "start", "playbookId": "code", "input": "lex"} for an undeclared token.',
].join('\n');

it('relays an accepted inspection report in a block quote as supplied and attributed (captain-playbook-27, playbook-captain-96)', async () => {
  const relay = `The inspector reported:\n\n${REPORT.split('\n').map((line) => `> ${line}`).join('\n')}`;
  const run = await inspect(REPORT, [relay]);

  expect(run.closingPrompts).toHaveLength(1);
  const prompt = run.closingPrompts[0]!;
  expect(prompt).toContain('[Observed worker reports]');
  expect(prompt).toContain(
    "You may summarize their concrete findings as reported observations or, where the turn's product is an answer for Boss, relay the report as supplied and attributed, saying so where it is marked an excerpt.",
  );
  expect(prompt).toContain(`Player "inspector" reported: ${JSON.stringify(REPORT)}`);
  expect(prompt).toContain(
    "Where the turn's product is an answer for Boss — an accepted worker report that answers Boss's question, or the diagnosis of an investigation — relay that answer as the supplied evidence holds it, attributed to the player that produced the report or to the investigation, and not as a summary of it",
  );
  expect(prompt).toContain(
    "Beside a diagnosis, state the failure and the available controls exactly as the outcome report gives them, and carry out or promise nothing the diagnosis recommends: it waits for Boss's word.",
  );
  // The relay holds a `start` decision object, admitted only as a quote of the
  // supplied report: surfaced unchanged on the first call, no re-ask.
  expect(run.replies[0]).toBe(relay);
});

it('relays a report marked as an excerpt, saying so (captain-playbook-27)', async () => {
  const long = `${'The lexer strips each comment before the parser sees it. '.repeat(200)}Final line.`;
  const opening = long.slice(0, 400).trim();
  const relay = `The inspector's report is an excerpt (truncated); it begins:\n\n> ${opening}`;
  const run = await inspect(long, [relay]);

  const prompt = run.closingPrompts[0]!;
  expect(prompt).toContain('Player "inspector" reported (excerpt, truncated): ');
  expect(prompt).not.toContain('Final line.');
  expect(run.closingPrompts).toHaveLength(1);
  expect(run.replies[0]).toBe(relay);
});

it('refuses the report’s control object outside a quote, or in a quote of no supplied evidence (playbook-captain-96)', async () => {
  const settled = 'The inspector found comments are handled in the lexer.';
  for (const reply of [
    `The inspector reported: ${REPORT}`,
    '> The router emits {"action": "start", "playbookId": "code", "input": "parse"} here.',
  ]) {
    const run = await inspect(REPORT, [reply, settled]);
    expect(run.closingPrompts).toHaveLength(2);
    expect(run.closingPrompts[1]).toContain(
      'Your previous reply was not surfaced to Boss: the reply carried a control object.',
    );
    expect(run.replies[0]).toBe(settled);
  }
});
