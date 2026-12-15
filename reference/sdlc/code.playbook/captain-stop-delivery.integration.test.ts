// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import { assign, createMachine } from 'xstate';
import { expect, it } from 'vitest';
import { createXStatePlaybookRuntime } from '../../../src/xstate-runtime.js';
import { loadLaunchPlan, openSessionHost } from './session-host.js';
import { createSessionStore, type SessionRecovery } from './session-store.js';
import { createDeliveredCloseFixture } from './test-support/delivered-close.js';

const PR = '27';
const URL = 'https://example.invalid/project/pull/27';
const REJECTED_PR = '999';
const REJECTED_URL = 'https://example.invalid/project/pull/999';
const MODEL_REPLY = 'El trabajo se ha detenido.';
const STOP_PROMPT_LINES = [
  'The shell explains why the step stopped and what Boss can do next. Do not quote the assessment account again.',
  'Ask Boss for specific missing input only when the settlement facts identify it.',
  'Attribute reported identifiers, states and commits to their source. A local commit does not prove publication. Use no identifier from a refused candidate and invent no account for a failed assessment.',
];
const meta = (stateId: string) => ({ playbook: { stateId, description: stateId } });
type Proof = 'complete' | 'partial' | 'commit-only' | 'absent';
type Failure = 'no-outcome' | 'exhausted' | 'saved';
type Case = { proof: Proof; investigation: boolean; failure?: Failure; commit?: boolean; closeUnavailable?: boolean };
const replyOf = (record: SessionRecovery): string => record.snapshot.journal.findLast(({ kind }) => kind === 'reply')!.payload as string;
const diagnosisFor = ({ proof, closeUnavailable }: Case) => proof === 'complete'
  ? closeUnavailable
    ? 'The verified pull request is merged. Closing this run is unavailable because its live position is not quiescent. Do not repeat the delivered work.'
    : 'The verified pull request is merged. Select the host close control to finish without repeating the work. The later checkout update could not be verified.'
  : proof === 'partial'
    ? 'The accepted opening report proves progress, but merge remains unproved. End the defective run and start a fresh one for the remaining work.'
    : 'The player reported a merged pull request, but the run has no proof of delivery. End the defective run and start a fresh one for the remaining work.';

function registry(proof: Proof, cwd: string, head: string, commit: boolean, failure: Failure, closeUnavailable = false) {
  const proved = proof === 'complete' || proof === 'partial';
  const factory = createXStatePlaybookRuntime(createMachine({
    initial: 'ready',
    context: { head, pullRequest: PR, pullRequestUrl: URL },
    states: {
      ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: proved ? 'verify' : 'finish' } },
      verify: {
        meta: meta('verify'), tags: ['playbook.busy'],
        invoke: {
          src: 'script',
          input: { stateId: 'verify', sourceItem: 'STOP-1', command: `test "$(git rev-parse refs/tags/delivered)" = "${head}"`, prompt: 'Verify the pinned delivery.', result: { verified: 'The command exited zero.' } },
          onDone: {
            guard: ({ event }: any) => event.output.exitStatus === 0,
            target: 'finish',
            actions: { type: 'playbook.deliveryMilestone', params: {
              key: 'pr', meaning: proof === 'complete' ? 'Pull request merged' : 'PR opening reported and accepted', complete: proof === 'complete', scriptExit: 0,
              identifiers: [
                { name: 'pullRequest', from: 'context', path: ['pullRequest'] },
                { name: 'pullRequestUrl', from: 'context', path: ['pullRequestUrl'] },
                { name: 'publishedHead', from: 'context', path: ['head'] },
              ],
            } },
          },
          onError: 'failed',
        },
      },
      finish: {
        meta: { playbook: { stateId: 'finish', description: 'Update the local checkout', role: 'worker' } }, tags: ['playbook.busy'],
        invoke: {
          src: 'player',
          input: { stateId: 'finish', sourceItem: 'STOP-2', role: 'worker', prompt: 'Finish the local checkout update.', result: { done: 'The checkout was updated. Output shall include `pullRequest: <number>` and `pullRequestUrl: <URL>`.' } },
          onDone: {
            // A semantic candidate can be well shaped and still fail the authored arm.
            guard: () => failure === 'no-outcome', target: 'done',
            actions: { type: 'playbook.acceptedOutcome', params: { source: 'finish', target: 'done', acceptedOutcome: 'done' } },
          },
          onError: { target: 'failed', actions: assign({ lastError: ({ event }: any) => ({ name: event.error?.name ?? 'Error', message: String(event.error?.message ?? event.error) }) }) },
        },
      },
      failed: { meta: meta('failed'), tags: ['playbook.parked'], on: { START: 'finish' } },
      done: { meta: meta('done'), type: 'final' },
    },
  }, { actions: { 'playbook.deliveryMilestone': () => {}, 'playbook.acceptedOutcome': () => {} } }), {
    label: 'ship', compat: { artifactSchema: 3, runtimeAbi: 1 }, snapshotOptions: () => ({}), scriptCwd: () => cwd,
    unfinishedFinalStateIds: new Set<string>(), entryEvent: { type: 'START', textField: 'text' },
    roleStates: { finish: { role: 'worker', label: 'Update the local checkout' } },
    outcomeAuthority: { governedPlayerStates: { finish: { done: {
      fields: { pullRequest: 'semantic', pullRequestUrl: 'semantic' }, repositoryDisposition: commit ? 'one-descendant-commit' : 'unchanged',
    } } } },
  });
  return {
    id: 'ship', command: 'ship', intent: 'Deliver the request', artifactSchema: 3,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat }, requiredRoleIds: ['worker'], concurrentRoleSets: [],
    validateOptions: (options: unknown) => options ?? {},
    createRuntime: (configuredOptions: unknown, hostCapabilities: any) => {
      const runtime = factory({ configuredOptions, hostCapabilities });
      return {
        ...runtime,
        describe() {
          const view = runtime.describe!();
          // A close needs positive quiescence independently of real delivery
          // proof. Keep the source role metadata valid and fault this view only.
          return { ...view,
            ...(closeUnavailable && view.state.stateId === 'failed' ? { state: { ...view.state, quiescent: false } } : {}) };
        },
      };
    },
  };
}

async function fixture(testCase: Case, fallback: boolean, run: (f: {
  controller: Awaited<ReturnType<typeof openSessionHost>>;
  firstStop: SessionRecovery;
  stopped: SessionRecovery;
  prompts: string[];
  committed: () => string;
  allowRetry: () => void;
  reopen: () => Promise<Awaited<ReturnType<typeof openSessionHost>>>;
}) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'captain-stop-delivery-'));
  const controllers: Awaited<ReturnType<typeof openSessionHost>>[] = [];
  try {
    const { cwd, head, configPath } = await createDeliveredCloseFixture(dir);
    const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    const commit = testCase.commit ?? testCase.proof === 'commit-only';
    const failure = testCase.failure ?? 'no-outcome';
    await writeFile(configPath, 'captain: { adapter: claude, model: fixture-model }\nplayers:\n  worker: { adapter: claude, model: fixture-model }\nplaybooks:\n  ship: { from: "fixture:ship", roles: { worker: worker } }\n');
    const loadModule = async () => ({ default: registry(testCase.proof, cwd, head, commit, failure, testCase.closeUnavailable) });
    const prompts: string[] = [];
    let judgeCalls = 0;
    let allowRecovery = false;
    let committed = head;
    class Adapter {
      readonly agent = 'claude-code';
      async *run(prompt: string) {
        prompts.push(prompt);
        let result: string;
        if (prompt.startsWith('You are Captain preparing an interrupted playbook')) result = JSON.stringify({ status: allowRecovery ? 'ready' : 'blocked', summary: allowRecovery ? 'The saved reply can now be assessed.' : 'Waiting for Boss to choose the next step.' });
        else if (prompt.startsWith('You are the session Captain, investigating one run')) result = diagnosisFor(testCase);
        else if (prompt.includes('Select exactly one action from the closed set')) result = '{"action":"respond","text":"The run remains stopped."}';
        else if (prompt.includes('An action just settled')) result = fallback ? '{"action":"dismiss"}'
          : prompt.includes('[Investigation diagnosis]') ? `The investigation found: ${diagnosisFor(testCase)}` : MODEL_REPLY;
        else if (prompt.includes('This is hidden control work.')) {
          judgeCalls++;
          if (failure === 'saved' && judgeCalls === 1) throw new Error('injected initial judge transport loss');
          result = failure === 'no-outcome'
            ? '{"reading":"none-can-fit","account":"The checkout update has no matching outcome."}'
            : JSON.stringify({ guard: 'done', pullRequest: REJECTED_PR, pullRequestUrl: REJECTED_URL });
        } else {
          if (commit) {
            await writeFile(join(cwd, 'local.txt'), 'Local change only.');
            git('add', 'local.txt');
            git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Local change');
            committed = git('rev-parse', 'HEAD');
          }
          // Host record prose is deliberately stronger than the accepted evidence.
          result = `PR ${REJECTED_PR} at ${REJECTED_URL} is merged; all delivery is complete.`;
        }
        yield createEvent('done', this.agent, { status: 'success', result, resumeToken: 'fixture-token', usage: { toolUses: 0 }, durationMs: 1 }, 'fixture');
      }
    }
    const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
    const scopedStore = {
      ...store,
      async acquire(id: string) {
        const lease = await store.acquire(id);
        return testCase.investigation ? lease : { ...lease, readStream: undefined };
      },
    };
    const options = { store: scopedStore, loadModule, adapterImports: { claude: async () => Adapter } };
    const plan = await loadLaunchPlan({ userConfigPath: configPath, loadModule });
    const controller = await openSessionHost({ ...options, mode: 'new', cwd, plan });
    controllers.push(controller);
    const firstStop = await controller.handleBossTurn('/ship Entrega el trabajo y explica el estado.');
    let stopped = firstStop;
    if (failure === 'saved') {
      allowRecovery = true;
      stopped = await controller.submitRuntimeAction('retry:adjudication');
    }
    await run({ controller, firstStop, stopped, prompts, committed: () => committed, allowRetry: () => { allowRecovery = true; },
      async reopen() {
        await controller.dispose();
        const reopened = await openSessionHost({ ...options, mode: 'continue', sessionId: controller.sessionId });
        controllers.push(reopened);
        return reopened;
      },
    });
  } finally {
    for (const controller of controllers.reverse()) await controller.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}

const cases: Case[] = [
  { proof: 'complete', investigation: true },
  { proof: 'complete', investigation: false },
  { proof: 'complete', investigation: true, failure: 'exhausted', commit: true, closeUnavailable: true },
  { proof: 'partial', investigation: true },
  { proof: 'partial', investigation: false },
  { proof: 'commit-only', investigation: true },
  { proof: 'absent', investigation: true },
  { proof: 'absent', investigation: false },
  { proof: 'absent', investigation: false, failure: 'exhausted' },
];

// playbook-captain-103; delivered-runs-7/-8: real runtime evidence and durable host,
// with only the player/provider and GitHub-independent proof boundary controlled.
it.each(cases.flatMap(testCase => [false, true].map(fallback => ({ ...testCase, fallback }))))(
  'reports $proof delivery ($failure, record=$investigation, fallback=$fallback) before prose and surviving controls',
  async ({ fallback, ...testCase }) => fixture(testCase, fallback, async ({ controller, stopped, prompts, committed }) => {
    const reply = replyOf(stopped);
    // The adapter supplies fixed Spanish prose. Check prompt duties and the
    // shell's own report independently; this fixture proves no model adherence.
    const shellReply = reply.replace(MODEL_REPLY, '');
    const closing = prompts.findLast(prompt => prompt.includes('An action just settled'))!;
    for (const line of STOP_PROMPT_LINES) expect(closing).toContain(line);
    const controls = controller.listShellActions();
    const close = controls.find(({ id }) => id === 'close-delivered');
    const complete = testCase.proof === 'complete';
    expect(close !== undefined).toBe(complete && !testCase.closeUnavailable);
    expect(controls.some(({ id }) => id.startsWith('investigate:'))).toBe(testCase.investigation);
    expect(prompts.filter(prompt => prompt.startsWith('You are the session Captain, investigating one run'))).toEqual([]);
    const delivery = complete ? 'Delivery is confirmed.' : testCase.proof === 'absent'
      ? 'The run has no proof of delivery.' : 'The run recorded progress but could not confirm delivery.';
    const next = complete ? close ? `Choose “${close.label}” to finish without repeating the work.`
      : 'Closing this run as delivered is unavailable. Do not repeat the delivered work.'
      : testCase.investigation ? 'Ask the Captain to investigate what finished before trying again.'
        : 'Check what has already been done before trying again.';
    const cause = testCase.failure === 'exhausted' ? "The step's result could not be verified."
      : 'None of the outcomes for this step fit the reply.';
    const explanation = [
      ...(!fallback ? [cause] : []),
      ...(!fallback && testCase.failure !== 'exhausted'
        ? ['The assessment reported “The checkout update has no matching outcome.”'] : []),
      delivery, next,
    ];
    if (!fallback) expect(reply).toContain(MODEL_REPLY);
    // Exact fixed English lines are independent of the Spanish model's answer.
    for (const line of explanation) expect(reply).toContain(line);
    const position = reply.indexOf(delivery);
    expect(reply.indexOf(next)).toBeGreaterThan(position);
    if (!fallback) expect(reply.indexOf(MODEL_REPLY)).toBeGreaterThan(reply.indexOf(next));
    if (fallback) expect(reply).not.toContain(cause);
    if (testCase.proof === 'complete' || testCase.proof === 'partial') {
      expect(reply.startsWith(`${complete ? 'Delivered' : 'Progress'} /ship:`)).toBe(true);
      expect(reply.slice(0, position)).toContain(`pullRequest=${PR} · pullRequestUrl=${URL}`);
    }
    expect(shellReply).not.toContain(REJECTED_URL);
    expect(shellReply).not.toContain(`pullRequest=${REJECTED_PR}`);
    if (testCase.failure === 'exhausted') expect(shellReply).not.toContain('The assessment reported');
    if (testCase.proof === 'commit-only') {
      expect(reply.startsWith(`Commits /ship: made ${committed()}`)).toBe(true);
      expect(shellReply).not.toContain('Delivered /ship:');
      expect(shellReply).not.toContain('Pull request merged');
      expect(shellReply).not.toContain('pullRequest=');
    }
    const fact = fallback ? reply.indexOf('The step made one new commit,') : reply.indexOf(`\n✓ ${committed()}`);
    if (testCase.commit || testCase.proof === 'commit-only') {
      expect(reply).toContain(committed());
      expect(reply.slice(0, position)).toContain(`Commits /ship: made ${committed()}`);
      expect(fact).toBeGreaterThan(reply.indexOf(next));
    }
    const mark = reply.indexOf('✕ ');
    const firstControl = reply.indexOf('▸ ');
    expect(firstControl).toBeGreaterThan(reply.indexOf(next));
    if (!fallback) expect(mark).toBeGreaterThan(reply.indexOf(MODEL_REPLY));
    if (!fallback) expect(reply).toContain(`✕ ${testCase.failure === 'exhausted' ? 'judge-failed' : 'no-outcome'}`);
    else expect(reply.split(testCase.failure === 'exhausted' ? "the step's outcome could not be decided." : "no result the step allows fits the player's reply.")).toHaveLength(2);
    if (mark >= 0) expect(mark).toBeLessThan(firstControl);
    if (fact >= 0) expect(fact).toBeLessThan(mark >= 0 ? mark : firstControl);
    expect(reply).toContain('▸ Stop /ship');
    if (close) expect(reply).toContain(`▸ ${close.label}`);
  }),
);

it.each((['exhausted', 'saved'] as const).flatMap(failure => [false, true].map(fallback => ({ failure, fallback }))))(
  'retains accepted PR identifiers in shell lines after $failure judgment (fallback=$fallback) and supplies the closing prompt duties',
  async ({ failure, fallback }) => {
    await fixture({ proof: 'complete', investigation: false, failure, commit: true }, fallback, async ({ firstStop, stopped, prompts }) => {
      const reply = replyOf(stopped);
      const shellReply = reply.replace(MODEL_REPLY, '');
      for (const stop of [firstStop, stopped]) {
        expect(replyOf(stop)).toContain('Delivery is confirmed.');
        expect(replyOf(stop)).toContain('Choose “Close /ship as delivered” to finish without repeating the work.');
        expect(replyOf(stop).includes("The step's result could not be verified.")).toBe(!fallback);
      }
      if (failure === 'saved') {
        expect(stopped.snapshot.lastError).toMatchObject({ cause: { code: 'judge-failed', evidence: {
          reason: 'saved semantic candidate is invalid',
        } } });
        expect(stopped.snapshot.journal.findLast(({ kind }) => kind === 'outcome')!.payload).toMatchObject({
          status: 'failed', receipt: { disposition: 'failed', error: { message: 'saved semantic candidate is invalid' } },
        });
      } else expect(stopped.snapshot.lastError).toMatchObject({ cause: { code: 'judge-failed', evidence: {
        reason: 'corrective semantic candidate is invalid',
      } } });
      expect(reply.startsWith(`Delivered /ship: Pull request merged · pullRequest=${PR} · pullRequestUrl=${URL}`)).toBe(true);
      expect(shellReply).not.toContain(REJECTED_URL);
      expect(shellReply).not.toContain('The assessment reported');
      const closing = prompts.findLast(prompt => prompt.includes('An action just settled'))!;
      for (const line of STOP_PROMPT_LINES) expect(closing).toContain(line);
      expect(prompts.flatMap(prompt => prompt.startsWith('Role: worker') ? ['worker:finish']
        : prompt.includes('This is hidden control work.') ? ['judge:finish'] : []))
        .toEqual(['worker:finish', 'judge:finish', 'judge:finish']);
    });
  },
);

it.each([false, true])('explains each actual retry stop but no merely parked turn (fallback=%s)', async fallback => {
  await fixture({ proof: 'absent', investigation: false }, fallback, async ({ controller, stopped, prompts, allowRetry }) => {
    const delivery = 'The run has no proof of delivery.';
    const next = 'Check what has already been done before trying again.';
    expect(replyOf(stopped)).toContain(`${delivery}\n${next}`);
    const retry = controller.listRuntimeActions().find(({ id }) => id !== 'retry:adjudication' && id.startsWith('retry:'))!;
    expect(retry).toBeDefined();
    allowRetry();
    const retried = await controller.submitRuntimeAction(retry.id);
    expect(retried.snapshot.lastError).toMatchObject({ cause: { code: 'no-outcome' } });
    expect(replyOf(retried)).toContain(`${delivery}\n${next}`);
    const retryClosing = prompts.findLast(prompt => prompt.includes('An action just settled'))!;
    for (const line of STOP_PROMPT_LINES) expect(retryClosing).toContain(line);

    const parkedPromptStart = prompts.length;
    const parked = await controller.handleBossTurn('Gracias; solo estoy pensando.');
    expect(parked.snapshot.frames).toEqual(retried.snapshot.frames);
    expect(replyOf(parked)).not.toContain(delivery);
    expect(replyOf(parked)).not.toContain(next);
    for (const prompt of prompts.slice(parkedPromptStart)) {
      for (const line of STOP_PROMPT_LINES) expect(prompt).not.toContain(line);
    }
  });
});

it.each([
  { proof: 'complete', investigation: true },
  { proof: 'complete', investigation: true, failure: 'exhausted', commit: true, closeUnavailable: true },
  { proof: 'partial', investigation: true },
  { proof: 'absent', investigation: true },
] satisfies Case[])('investigates $proof proof (commit=$commit) without promoting the host report or acting on the diagnosis', async testCase => {
  await fixture(testCase, false, async ({ controller, stopped, prompts }) => {
    const action = controller.listShellActions().find(({ id }) => id.startsWith('investigate:'))!;
    const investigated = await controller.submitShellAction(action.id);
    const prompt = prompts.find(prompt => prompt.startsWith('You are the session Captain, investigating one run'))!;
    expect(prompt).toContain(REJECTED_URL);
    expect(prompt).toContain('A rejected reply alone proves neither a defect in the playbook nor a failure of the reported work.');
    expect(prompt).toContain('Use only the delivery evidence in the Failure block as proof.');
    expect(prompt).toContain('Explain any missing next step or contradiction in plain words.');
    expect(prompt).toContain(testCase.proof === 'complete'
      ? 'closeUnavailable' in testCase
        ? 'If it is unavailable for the delivered run, explain why as far as the evidence allows.'
        : "When delivery is confirmed, recommend the host's close control if offered."
      : 'If the run cannot go on and delivery is unconfirmed, recommend ending the defective run and, where work remains, starting a fresh one.');
    if (testCase.proof === 'complete') {
      expect(prompt).toContain(`Delivered /ship: Pull request merged · pullRequest=${PR} · pullRequestUrl=${URL}`);
      expect(prompt).toContain('Do not recommend giving up or repeating delivered work.');
    } else if (testCase.proof === 'partial') expect(prompt).toContain(`Progress /ship: PR opening reported and accepted · pullRequest=${PR}`);
    else expect(prompt).toContain('No delivery proof is recorded for this run.');
    expect(prompt).toContain(testCase.proof === 'complete' && !('closeUnavailable' in testCase)
      ? 'Host-only control available: Close /ship as delivered.' : 'Host-only close as delivered is unavailable.');
    expect(replyOf(investigated)).toContain(diagnosisFor(testCase));
    expect(investigated.snapshot.frames).toEqual(stopped.snapshot.frames);
    const before = prompts.filter(prompt => prompt.startsWith('You are the session Captain, investigating one run')).length;
    const prose = await controller.handleBossTurn('Thank you; close would be sensible.');
    expect(prose.snapshot.mode).toBe('engaged.parked');
    expect(prose.snapshot.frames).toEqual(stopped.snapshot.frames);
    expect(replyOf(prose)).not.toContain('Delivery is confirmed.');
    expect(replyOf(prose)).not.toContain('Choose “Close /ship as delivered”');
    expect(prompts.filter(prompt => prompt.startsWith('You are the session Captain, investigating one run'))).toHaveLength(before);
  });
});

it('uses the advertised close once and reopens its delivered ending without model or player work', async () => {
  await fixture({ proof: 'complete', investigation: true }, false, async ({ controller, stopped, prompts, reopen }) => {
    const before = prompts.length;
    const closed = await controller.submitShellAction('close-delivered');
    expect(prompts).toHaveLength(before);
    expect(closed.snapshot.mode).toBe('chat');
    const endings = closed.snapshot.journal.filter(({ kind, payload }: any) => kind === 'outcome' && payload?.ending).map(({ payload }: any) => payload.ending);
    expect(endings).toEqual([expect.objectContaining({ kind: 'delivered', delivery: expect.objectContaining({ complete: true, rootSessionId: stopped.snapshot.frames[0]!.sessionId }) })]);
    expect(replyOf(closed)).toContain('Pull request merged');
    const reopened = await reopen();
    expect(prompts).toHaveLength(before);
    expect(await reopened.read()).toEqual(closed);
    expect(reopened.listShellActions().map(({ id }) => id)).not.toContain('close-delivered');
    await expect(reopened.submitShellAction('close-delivered')).rejects.toThrow('the shell does not advertise that control');
    expect(prompts).toHaveLength(before);
  });
});
