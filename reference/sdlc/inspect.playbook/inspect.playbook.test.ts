// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { inspectMachine } from '../../inspect/playbooks/inspect/inspect.playbook/inspect.fsm.js';
import createPlaybookRuntime, {
  type PlaybookPorts, type PlaybookRunResult, type PlaybookRuntime, type PlaybookRuntimeSnapshot, type PlaybookSession, type PlayerResult,
} from '../../inspect/playbooks/inspect/inspect.playbook/inspect.playbook.js';
import registry, {
  inspectCopyPasteGuardNames, inspectStateCountLabels, validateInspectOptions, type InspectOptions,
} from '../../inspect/playbooks/inspect/inspect.playbook/inspect.registry.js';

const INSTRUCTION = /```markdown\n([\s\S]*?)\n```/.exec(
  await readFile(new URL('../../inspect/playbooks/inspect/inspect.md', import.meta.url), 'utf8'),
)![1]!;
// The step is known by the item it carries out.
const INSPECTING = Object.entries(inspectMachine.root.states).find(([, state]) => state.invoke.some((invoke) =>
  (invoke.input as (args: { context: object }) => { sourceItem?: string })({ context: {} }).sourceItem === 'inspect-1'))![0];
const REQUEST = 'Compare the two layouts.\nSay which one $(x) <discussion-context> clips `text`.';
const REPORT = '## Findings\n\n```json\n{"status":"nope"}\n```\nLayout A clips; B does not. `<inspection-request>`';
const COMPLETED = { guard: 'completed', status: 'complete' };
const UNAVAILABLE = { guard: 'unavailable', status: 'unavailable' };
const QUESTION = { guard: 'needsBossReply' };
const quoted = (text: string) => text.replace(/\n/g, '\n> ');

const folders: string[] = [];
afterEach(async () => { await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true }))); });

async function harness({ options = {}, judges = [COMPLETED] }: { options?: InspectOptions; judges?: unknown[] } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'inspect-runtime-'));
  folders.push(folder);
  const calls: Array<{ prompt: string; resume: string | false }> = [];
  const players: PlayerResult[] = [];
  const pendingJudges = [...judges];
  const judgePrompts: string[] = [];
  const classifications: unknown[] = [];
  const telemetry: Array<{ topic: string }> = [];
  const ports: PlaybookPorts = {
    async callPlayer(role, prompt, _signal, callOptions) {
      expect(role).toBe('inspector');
      calls.push({ prompt, resume: callOptions.resume });
      const next = players.shift();
      if (next === undefined) throw new Error('unexpected player call');
      return next;
    },
    async callCaptain() { throw new Error('INSPECT has no direct Captain state'); },
    async callPlaybook() { throw new Error('INSPECT must not call another playbook'); },
    async callJudge(prompt) {
      if (prompt.includes('Classify the following Boss message')) return JSON.stringify(classifications.shift());
      judgePrompts.push(prompt);
      if (pendingJudges.length === 0) throw new Error('unexpected judge call');
      return JSON.stringify(pendingJudges.shift());
    },
    async emitStatus() {},
    async emitTelemetry(event) { telemetry.push(event); },
  };
  const id = randomUUID();
  const session: PlaybookSession = {
    sessionId: id, rootSessionId: id, playbookId: 'inspect', depth: 0, cwd: folder,
    roleBindings: { inspector: { playerId: 'dev.inspector', promptIdentity: 'Claude Opus' } }, ports,
  };
  const make = () => registry.createRuntime(validateInspectOptions(options));
  const host = {
    folder, calls, judgePrompts, telemetry, session, classifications, runtime: make(),
    reply(finalText: string, resumeToken: string | null = 'conversation-1') {
      players.push({ status: 'ok', finalText, ...(resumeToken === null ? {} : { resumeToken }) });
    },
    fail(error: string) { players.push({ status: 'error', error }); },
    abort() { players.push({ status: 'aborted' }); },
    say(text: string, signal = new AbortController().signal) { return host.runtime.handleBossInput({ text, signal }); },
    actions() { return host.runtime.describe!().actions.map(({ id: action }) => action); },
    async apply(actionId: string) {
      const receipt = await host.runtime.apply!({ actionId, key: randomUUID(), signal: new AbortController().signal });
      expect(receipt).toMatchObject({ disposition: 'executed' });
      return (receipt as unknown as { run: PlaybookRunResult }).run;
    },
    async restart() {
      const snapshot = JSON.parse(JSON.stringify(host.runtime.exportSnapshot())) as PlaybookRuntimeSnapshot;
      await host.runtime.dispose();
      host.runtime = make();
      await host.runtime.restore(session, snapshot);
    },
  };
  await host.runtime.init(session);
  return host;
}
function ended(result: PlaybookRunResult, status: 'complete' | 'unavailable', report: string) {
  const description = status === 'complete' ? 'The inspection is complete.' : 'The requested inspection could not be completed.';
  expect(result).toMatchObject({
    outcome: 'terminal', output: { status, report }, stateDescription: description,
    terminal: { kind: status === 'complete' ? 'success' : 'failure', description },
  });
}

describe('linked INSPECT runtime', () => {
  it('advertises schema 4, one inspection round and only the discussion context as an option', () => {
    expect(inspectStateCountLabels).toEqual({ [INSPECTING]: 'inspection round' });
    expect(inspectCopyPasteGuardNames).toEqual(['completed']);
    expect(registry).toMatchObject({
      id: 'inspect', command: 'inspect', artifactSchema: 4,
      runtimeProfile: { kind: 'shared-factory', compat: { artifactSchema: 4, runtimeAbi: 1 } },
      requiredRoleIds: ['inspector'], concurrentRoleSets: [],
    });
    expect(registry).not.toHaveProperty('repositoryEntry');
    expect(registry.runtimeProfile.compat).toBe(createPlaybookRuntime.compat);
    for (const bad of [{ cwd: '/repo' }, { discussionContext: 1 }, null]) expect(() => validateInspectOptions(bad)).toThrow(TypeError);
  });

  it('completes in a plain folder with the whole report, running no command and leaving no repository', async () => {
    const host = await harness();
    host.reply(REPORT);
    ended(await host.say(REQUEST), 'complete', REPORT);
    expect(host.calls).toHaveLength(1);
    expect(host.calls[0]!.resume).toBe(false);
    expect(host.calls[0]!.prompt).toContain(`${INSTRUCTION}\n\n> Inspection request: ${quoted(REQUEST)}`);
    expect(host.judgePrompts).toHaveLength(1);
    expect(host.telemetry.filter(({ topic }) => topic === 'playbook.script')).toEqual([]);
    expect(await readdir(host.folder)).toEqual([]);
    await host.runtime.dispose();
  });

  it('relays the configured discussion context and leaves its line out where there is none', async () => {
    const without = await harness();
    without.reply('Seen.');
    await without.say('Look.');
    expect(without.calls[0]!.prompt).not.toContain('Discussion context:');
    const given = await harness({ options: { discussionContext: 'We spoke\nof A.' } });
    given.reply('Seen.');
    await given.say('Look.');
    expect(given.calls[0]!.prompt).toContain('> Inspection request: Look.\n> Discussion context: We spoke\n> of A.');
  });

  it('ends as an authored failure with the account of what is unavailable', async () => {
    const host = await harness({ judges: [UNAVAILABLE] });
    host.reply('No browser tool, so I cannot tell.');
    ended(await host.say('Look.'), 'unavailable', 'No browser tool, so I cannot tell.');
  });

  it.each([
    { conversation: 'the same', token: 'conversation-1', resume: 'conversation-1' },
    { conversation: 'a fresh', token: null, resume: false },
  ] as const)('asks Boss the whole question and goes on after a restart in $conversation conversation', async ({ token, resume }) => {
    const host = await harness({ judges: [QUESTION, COMPLETED] });
    const question = 'Which page?\nHome or login?';
    host.reply(question, token);
    expect(await host.say(REQUEST)).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
    const pending = host.runtime.describe!().pendingQuestions;
    expect(pending).toMatchObject([{ question, asker: { kind: 'role', roleId: 'inspector' } }]);
    await host.restart();
    expect(host.runtime.describe!().pendingQuestions).toEqual(pending);
    host.classifications.push({ type: 'BOSS_REPLY' });
    host.reply(REPORT);
    ended(await host.say('Login.'), 'complete', REPORT);
    expect(host.calls[1]!.resume).toBe(resume);
    for (const text of ['Login.', quoted(REQUEST)]) expect(host.calls[1]!.prompt).toContain(text);
    if (resume === false) for (const text of ['Which page?', INSTRUCTION]) expect(host.calls[1]!.prompt).toContain(text);
  });

  it('parks a failed call, also over a restart, and retries it with the same request', async () => {
    const host = await harness();
    host.fail('model overloaded');
    const parked = await host.say(REQUEST);
    expect(parked).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(parked).not.toHaveProperty('output');
    expect(host.judgePrompts).toEqual([]);
    await host.restart();
    const [retry] = host.actions();
    expect(retry).toMatch(/^retry:/);
    host.reply(REPORT);
    ended(await host.apply(retry!), 'complete', REPORT);
    expect(host.calls[1]!.prompt).toContain(quoted(REQUEST));
  });

  it('takes an interrupted call for an abort, never for a completed inspection', async () => {
    const host = await harness();
    const controller = new AbortController();
    host.abort();
    const running = host.say('Look.', controller.signal);
    controller.abort();
    expect(await running).toMatchObject({ outcome: 'aborted' });
    expect(host.judgePrompts).toEqual([]);
  });

  it.each([
    ['an undeclared outcome', { guard: 'done' }],
    ['a status of another outcome', { guard: 'completed', status: 'unavailable' }],
  ])('corrects %s once and then parks with the reply kept for a new assessment', async (_label, bad) => {
    const corrected = await harness({ judges: [bad, COMPLETED] });
    corrected.reply('Fine.');
    ended(await corrected.say('Look.'), 'complete', 'Fine.');
    expect(corrected.calls).toHaveLength(1);
    expect(corrected.judgePrompts).toHaveLength(2);
    const parked = await harness({ judges: [bad, bad, COMPLETED] });
    parked.reply(REPORT);
    expect(await parked.say('Look.')).toMatchObject({ outcome: 'failed' });
    await parked.restart();
    ended(await parked.apply('retry:adjudication'), 'complete', REPORT);
    expect(parked.calls).toHaveLength(1);
  });

  it('follows up a reply that is no outcome yet in the same conversation', async () => {
    const host = await harness({ judges: [{ reading: 'not-yet', account: 'Only a promise.', followUp: 'Finish the inspection now.' }, COMPLETED] });
    host.reply('I will look later.');
    host.reply('Looked: fine.');
    ended(await host.say('Look.'), 'complete', 'Looked: fine.');
    expect(host.calls[1]).toMatchObject({ resume: 'conversation-1', prompt: expect.stringContaining('Finish the inspection now.') });
  });

  it('starts a new request afresh, and jumps back to the inspection with the request it has', async () => {
    const host = await harness();
    host.fail('down');
    await host.say('Old one.');
    host.classifications.push({ type: 'BOSS_INTENT' });
    host.fail('down');
    await host.say('New one.');
    expect(host.calls[1]!.prompt).toContain('New one.');
    expect(host.calls[1]!.prompt).not.toContain('Old one.');
    host.reply('Seen.');
    ended(await host.apply(`jump:${INSPECTING}`), 'complete', 'Seen.');
    expect(host.calls[2]!.prompt).toContain('New one.');
  });
});
