// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// recovery-34: one run of two steps by one player, the second stopping as the
// scenario says, in a real host over the real store. `calls` counts what the
// agents and the shell really received, in a file that outlives the process.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assign, createMachine } from 'xstate';
import { createEvent } from '@sublang/cligent';
import { createXStatePlaybookRuntime } from '../../../../src/xstate-runtime.js';
import { createSessionStore } from '../session-store.js';
import { openSessionHost } from '../session-host.js';
import { executionConfigFromPlan } from '../bin/run.js';
import { loadLaunchPlan } from '../bin/launch-config.js';

const [dir, scenario, phase] = process.argv.slice(2);
const sessionId = '98000000-0000-4000-8000-000000000001';
const cwd = join(dir, 'workspace');
const callsPath = join(dir, 'calls');
const calls = () => readFileSync(callsPath, 'utf8').trim().split('\n').filter(Boolean);
const count = (call) => { appendFileSync(callsPath, `${call}\n`); return calls().filter((line) => line.split(' ')[0] === call.split(' ')[0]).length; };
const kill = () => process.kill(process.pid, 'SIGKILL');
const kind = scenario.startsWith('script') ? 'script' : scenario.startsWith('captain') ? 'captain' : 'player';
const loses = phase === 'start' && scenario.endsWith('-loss');
const begins = phase !== 'reopen';
const asks = scenario.startsWith('question');

const state = (stateId, extra = {}) => ({ playbook: { stateId, description: stateId, ...extra } });
const failed = { target: 'failed', actions: assign({ lastError: ({ event }) => ({ name: 'Error', message: String(event.error?.message ?? event.error) }) }) };
const second = {
  stateId: 'second', sourceItem: 'FLOW-2',
  ...(kind === 'script'
    ? { command: `echo script >> '${callsPath}'${loses ? `; [ -e '${dir}/lost' ] || { touch '${dir}/lost'; kill -KILL $PPID; }` : "; printf '\\000'"}`, values: {}, keepStdout: true, result: { ran: 'Ran. Output shall include `stdout: <standard output>`.', failed: 'Failed. Output shall include `stdout: <standard output>`.' } }
    : { prompt: 'second step', ...(kind === 'player' ? { role: 'worker' } : {}), result: { done: 'Done.', ...(asks ? { needsBossReply: 'Output shall include `question: <question>`.', committed: 'Committed.' } : {}) } }),
};
const factory = createXStatePlaybookRuntime(createMachine({ initial: 'ready', context: { task: '' }, states: {
  ready: { meta: state('ready'), tags: ['playbook.parked'], on: { START: { target: 'first', actions: assign({ task: ({ event }) => event.text }) } } },
  first: { meta: state('first', { role: 'worker' }), tags: ['playbook.busy'], invoke: {
    src: 'player', input: { stateId: 'first', sourceItem: 'FLOW-1', role: 'worker', prompt: 'first step', result: { done: 'Done.' } }, onDone: 'second', onError: failed } },
  second: { meta: state('second', kind === 'player' ? { role: 'worker' } : {}), tags: ['playbook.busy'], invoke: {
    src: kind,
    input: ({ context }) => ({ ...second, ...(context.bossReply ? { bossReply: context.bossReply, pendingBossQuestion: context.pendingBossQuestion } : {}) }),
    onDone: [
      ...(asks ? [{ guard: ({ event }) => event.output.guard === 'needsBossReply', target: 'awaitBossReply', actions: assign({ pendingBossQuestion: ({ event }) => ({ resumeStateId: 'second', question: event.output.question, asker: { kind: 'role', roleId: 'worker' }, questionId: 'second', sourceItem: 'FLOW-2' }) }) }] : []),
      { target: scenario === 'accepted-then-failed' ? 'failed' : 'done' },
    ],
    onError: failed } },
  ...(asks ? { awaitBossReply: { meta: state('awaitBossReply'), tags: ['playbook.parked'], on: { BOSS_REPLY: { target: 'second', actions: assign({ bossReply: ({ event }) => event.answer }) } } } } : {}),
  failed: { meta: state('failed'), tags: ['playbook.parked'] },
  done: { meta: state('done'), type: 'final' },
} }), {
  label: 'flow', compat: { artifactSchema: 4, runtimeAbi: 1 }, snapshotOptions: () => ({}), unfinishedFinalStateIds: [],
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: { first: { role: 'worker', label: 'first' }, ...(kind === 'player' ? { second: { role: 'worker', label: 'second' } } : {}) },
  ...(asks ? { resumableStateIds: new Set(['second']) } : {}),
  outcomeAuthority: { governedPlayerStates: {
    first: { done: { fields: {} } },
    ...(kind === 'player' ? { second: {
      done: { fields: {} },
      ...(asks ? { needsBossReply: { fields: { question: 'presentation' } }, committed: { fields: {} } } : {}),
    } } : {}),
  } },
});
const flow = {
  id: 'flow', command: 'flow', intent: 'Two steps', artifactSchema: 4, runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
  requiredRoleIds: ['worker'], concurrentRoleSets: [], validateOptions: () => ({}),
  createRuntime: (options) => factory(options),
};

class Adapter {
  agent = 'claude-code';
  async *run(prompt, options) {
    const done = (result, token = 'held') => createEvent('done', this.agent, { status: 'success', result, ...(token ? { resumeToken: token } : {}), usage: { toolUses: 0 }, durationMs: 1 }, 'fixture');
    if (prompt.includes('You are Captain preparing an interrupted playbook')) { count('preparation'); yield done('{"status":"ready","summary":"Nothing was missing."}'); return; }
    if (prompt.includes('Check whether existing instructions already answer')) { count('question-check'); yield done('{"instructionIndex":0}'); return; }
    if (prompt.includes('An action just settled')) { yield done('The run is reported.'); return; }
    if (prompt.includes('Classify the following Boss message')) { yield done('{"type":"BOSS_REPLY","questionId":"second"}'); return; }
    if (prompt.includes('hidden-control judge')) {
      const judged = count('judge');
      if (scenario === 'reply-loss' && loses && judged === 2) kill();
      // The output judged, apart from the call's earlier exchanges.
      const [, output] = /output:\n\n```\n([^]*?)\n```/.exec(prompt) ?? [];
      const reply = output === 'Still working.' ? { reading: 'not-yet', account: 'The work goes on.', followUp: 'Finish the step.' }
        : output === 'Nothing fits.' ? { reading: 'none-can-fit', account: 'The step is not possible here.' }
        : output === 'Which color?' ? { guard: 'needsBossReply' } : { guard: 'done' };
      yield done(JSON.stringify(reply)); return;
    }
    if (kind === 'captain' && prompt.includes('second step')) {
      count('captain');
      if (loses) kill();
      if (scenario === 'captain-error') throw new Error('Provider lost');
      yield done(calls().filter((line) => line === 'captain').length === 1 && scenario === 'captain-empty' ? '' : 'Finished.'); return;
    }
    if (!options.resume && prompt.includes('first step')) { count('first new'); yield done('Finished.'); return; }
    const resumed = options.resume ? 'held' : 'new';
    const nth = count(`second ${resumed} ${prompt.includes('second step') ? 'whole' : 'follow-up'}`);
    if (loses && scenario === 'started-loss') kill();
    const refuses = resumed === 'held' && (scenario === 'refused' ? nth === 1 : scenario === 'refused-retry' ? nth === 2
      : scenario === 'refused-follow-up' || scenario === 'question-refused' ? nth === 2 : false);
    if (refuses) {
      yield createEvent('error', this.agent, { code: 'SESSION_RESUME_REJECTED', message: 'No such conversation', recoverable: true }, 'fixture');
      yield createEvent('done', this.agent, { status: 'error', usage: { toolUses: 0 }, durationMs: 1 }, 'fixture');
      return;
    }
    if (nth === 1 && ['no-reply', 'refused-retry'].includes(scenario)) throw new Error('Provider lost');
    if (scenario === 'started-loss' && nth === 2) throw new Error('Provider lost again');
    if (asks && nth === 1 && scenario !== 'question-spent') { yield done('Which color?', scenario === 'question-missing' ? null : 'held'); return; }
    if (nth === 1 && scenario === 'empty-missing') { yield done('', null); return; }
    // Followed up twice, then a question; its answer changes nothing.
    if (scenario === 'question-spent') { yield done(calls().filter((line) => line.startsWith('second')).length === 3 ? 'Which color?' : 'Still working.'); return; }
    if (scenario === 'none-can-fit-loss') { yield done(loses ? 'Nothing fits.' : 'Finished.'); return; }
    if (scenario === 'spent' && phase === 'stop') { yield done('Still working.'); return; }
    if (nth === 1 && ['not-yet', 'not-yet-loss', 'missing', 'refused-follow-up'].includes(scenario)) { yield done('Still working.', scenario === 'missing' ? null : 'held'); return; }
    yield done('Finished.');
  }
}

if (begins) {
  writeFileSync(callsPath, '');
  mkdirSync(cwd);
  writeFileSync(join(dir, 'config.yaml'), 'captain: { adapter: claude, model: fixture }\nplayers:\n  crew: { adapter: claude, model: fixture }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: crew } }\n');
}
const loadModule = async () => ({ default: flow });
const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
const losing = { ...store, async acquire(id) {
  const lease = await store.acquire(id);
  return { ...lease, async recordProgress(change) {
    await lease.recordProgress(change);
    if (['result-loss', 'not-yet-loss', 'none-can-fit-loss'].includes(scenario) && loses && change.step?.stateId === 'second' && change.step.result !== undefined) kill();
  } };
} };
const replies = [];
const host = await openSessionHost({
  observers: [{ onRecord(record) { if (record.type === 'captain_reply') replies.push(record.text); } }],
  store: losing, cwd, sessionId, loadModule, mode: begins ? 'new' : (await store.read(sessionId)).state === 'settled' ? 'continue' : 'recover',
  config: executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: join(dir, 'config.yaml'), loadModule })),
  adapterImports: { claude: async () => Adapter },
});
const seen = {};
const stand = (name, record) => {
  const runtime = record.snapshot.frames?.at(-1).runtime;
  const checkpoint = runtime?.recoveryCheckpoint;
  const cause = runtime?.machine.context.lastError?.cause;
  seen[name] = {
    calls: calls(), mode: record.snapshot.mode,
    actions: record.snapshot.mode === 'chat' ? [] : host.listRuntimeActions().map(({ id, label }) => `${id} | ${label}`),
    ...(checkpoint?.delivered ? { delivered: true } : {}),
    ...(name === 'reopened' && cause?.code === 'no-outcome' ? { read: cause.evidence } : {}),
    ...(asks && replies.at(-1)?.includes('Your answer begins') ? { reply: replies.at(-1) } : {}),
  };
};
const stopped = begins ? await host.handleBossTurn('/flow Do the work') : await host.read();
stand(begins ? 'stopped' : 'reopened', stopped.state === 'settled' ? stopped : await host.recover());
const retry = phase === 'stop' ? undefined : host.listRuntimeActions().find(({ id }) => id.startsWith('retry:'));
if (retry !== undefined) stand('chosen', await host.submitRuntimeAction(retry.id));
else if (phase === 'start' && scenario === 'question-missing') stand('chosen', await host.handleBossTurn('/flow Blue'));
await host.dispose();
console.log(JSON.stringify(seen));
