// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// A playbook that has nothing to do with Git (playbook-cli-121): its player
// writes report.md, asks Boss a question and finishes the file with the
// answer. The playbook returns what the file then holds.
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime } from '../../../../src/xstate-runtime.js';

const meta = (stateId, extra = {}) => ({ playbook: { stateId, description: stateId, ...extra } });
const createRuntime = createXStatePlaybookRuntime(createMachine({
  initial: 'ready',
  context: { task: '', report: '' },
  output: ({ context }) => ({ report: context.report }),
  states: {
    ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: {
      target: 'write', actions: assign({ task: ({ event }) => event.text }),
    } } },
    write: { meta: meta('write', { role: 'writer' }), tags: ['playbook.busy'], invoke: {
      src: 'player',
      input: ({ context }) => ({
        stateId: 'write', sourceItem: 'REPORT-1', role: 'writer', prompt: `Write report.md: ${context.task}`,
        ...(context.bossReply ? { bossReply: context.bossReply, pendingBossQuestion: context.pendingBossQuestion } : {}),
        result: { written: 'The file is complete.', needsBossReply: 'Output shall include `question: <question>`.' },
      }),
      onDone: [
        { guard: ({ event }) => event.output.guard === 'needsBossReply', target: 'awaitBossReply', actions: assign({
          pendingBossQuestion: ({ event }) => ({ questionId: 'write', resumeStateId: 'write', sourceItem: 'REPORT-1', asker: { kind: 'role', roleId: 'writer' }, question: event.output.question }),
        }) },
        { target: 'read' },
      ],
      onError: 'failed',
    } },
    awaitBossReply: { meta: meta('awaitBossReply'), tags: ['playbook.parked'], on: { BOSS_REPLY: {
      target: 'write', actions: assign({ bossReply: ({ event }) => event.answer }),
    } } },
    read: { meta: meta('read'), tags: ['playbook.busy'], invoke: {
      src: 'script',
      input: {
        stateId: 'read', sourceItem: 'REPORT-2', command: 'printf %s "$(cat report.md)"', values: {}, keepStdout: true,
        result: { read: 'Read. Output shall include `stdout: <standard output>`.', failed: 'No file.' },
      },
      onDone: [
        { guard: ({ event }) => event.output.guard === 'read', target: 'done', actions: assign({ report: ({ event }) => event.output.stdout }) },
        { target: 'failed' },
      ],
      onError: 'failed',
    } },
    failed: { meta: meta('failed'), tags: ['playbook.parked'] },
    done: { meta: meta('done', { terminal: 'success' }), type: 'final' },
  },
}), {
  label: 'report', compat: { artifactSchema: 4, runtimeAbi: 1 }, snapshotOptions: () => ({}), unfinishedFinalStateIds: [],
  entryEvent: { type: 'START', textField: 'text' },
  roleStates: { write: { role: 'writer', label: 'write' } }, resumableStateIds: new Set(['write']),
  outcomeAuthority: { governedPlayerStates: { write: {
    written: { fields: {} }, needsBossReply: { fields: { question: 'presentation' } },
  } } },
});

export default {
  id: 'report', command: 'report', intent: 'Write a report', artifactSchema: 4,
  runtimeProfile: { kind: 'shared-factory', compat: createRuntime.compat },
  requiredRoleIds: ['writer'], concurrentRoleSets: [], validateOptions: () => ({}), createRuntime,
};
