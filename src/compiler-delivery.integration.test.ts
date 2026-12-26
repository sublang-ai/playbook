// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assign, createMachine, getInitialSnapshot, type AnyStateMachine } from 'xstate';

import { devMachine } from '../reference/dev/playbooks/dev/dev.playbook/dev.fsm.js';
import { prMachine } from '../reference/pr/playbooks/pr/pr.playbook/pr.fsm.js';
import { stateOf } from '../reference/sdlc/code.playbook/test-support/machine-items.js';
import type { JsonValue, PlaybookPorts, PlaybookSession } from './runtime.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from './xstate-runtime.js';

type Marker = { type: 'playbook.deliveryMilestone'; params: JsonValue };
type PrOutcome = 'opened' | 'reportedMerged' | 'fixPublished' | 'merged';
type DevOutcome = 'branch' | 'plainCode' | 'codeForPR';

const OPENING = stateOf(prMachine, 'pr-1');
const CHECK_WAIT = stateOf(prMachine, 'pr-2');
const DIAGNOSIS = stateOf(prMachine, 'pr-40');
const FIX_PUBLICATION = stateOf(prMachine, 'pr-4');
const CONFIRMATION = stateOf(prMachine, 'pr-6');
const LOCAL_UPDATE = stateOf(prMachine, 'pr-7');

const link = readFileSync(new URL('../slc/link.md', import.meta.url), 'utf8');
const pinNames = [
  'pullRequest', 'pullRequestUrl', 'pullRequestRepository', 'pullRequestBase', 'deliveryBranch', 'publishedHead',
] as const;
const pins = {
  pullRequest: '12', pullRequestUrl: 'https://github.com/acme/widgets/pull/12',
  pullRequestRepository: 'github.com/acme/widgets', pullRequestBase: 'main', deliveryBranch: 'delivery',
};
const meta = (stateId: string) => ({ playbook: { stateId, description: stateId } });
const unexpected = async (): Promise<never> => { throw new Error('Unexpected compiler-delivery host call'); };
const turn = () => ({ text: 'Deliver', signal: new AbortController().signal });

function session(ports: Partial<PlaybookPorts>): PlaybookSession {
  const sessionId = randomUUID();
  return {
    playbookId: 'pr', sessionId, rootSessionId: sessionId, depth: 0, cwd: scratch,
    ports: {
      callCaptain: unexpected, callJudge: unexpected, callPlayer: unexpected, callPlaybook: unexpected,
      emitStatus: async () => {}, emitTelemetry: async () => {}, ...ports,
    },
  };
}

// What the two compiled workflows declare, in the form slc/gears2fsm.md gives.
const prMeanings: Record<PrOutcome, string> = {
  opened: 'PR opening reported and accepted',
  reportedMerged: 'Merge reported, awaiting confirmation',
  fixPublished: 'Repaired PR head confirmed',
  merged: 'Pull request merged',
};
// A report is known by the pull request's address; a script confirms all six pins.
const isReport = (outcome: PrOutcome) => outcome === 'opened' || outcome === 'reportedMerged';
const prDelivery = (outcome: PrOutcome): Marker => ({
  type: 'playbook.deliveryMilestone',
  params: {
    key: 'pr', meaning: prMeanings[outcome], complete: outcome === 'merged',
    ...(isReport(outcome)
      ? { identifiers: [{ name: 'pullRequestUrl', from: 'result', path: ['pullRequestUrl'] }] }
      : { identifiers: pinNames.map(name => ({ name, from: 'context', path: [name] })), scriptExit: 0 }),
  },
});
const devDelivery = (outcome: DevOutcome): Marker => ({
  type: 'playbook.deliveryMilestone',
  params: {
    ...(outcome === 'branch'
      ? { key: 'branch', meaning: 'Local branch prepared' }
      : { key: 'code', meaning: 'Reviewed local work' }),
    complete: outcome === 'plainCode',
    identifiers: (outcome === 'branch' ? ['branch', 'baseRevision'] : ['finalEvaluatedRevision'])
      .map(name => ({ name, from: 'result', path: [name] })),
  },
});

let scratch: string;
beforeAll(async () => { scratch = await mkdtemp(join(tmpdir(), 'compiler-delivery-')); });
afterAll(async () => { await rm(scratch, { recursive: true, force: true }); });

// Resolve the guard through XState's public implementation map so compilation
// may inline it or give it a different local name without weakening admission.
function accepts(machine: AnyStateMachine, arm: any, context: any, output: unknown): boolean {
  if (arm.guard === undefined) return true;
  const reference = arm.guard;
  const guard = typeof reference === 'function' ? reference
    : machine.implementations.guards[typeof reference === 'string' ? reference : reference.type];
  expect(guard, 'declared guard implementation').toBeTypeOf('function');
  const args = { context, event: { type: 'xstate.done.actor.fixture', output } };
  const params = typeof reference.params === 'function' ? reference.params(args) : reference.params;
  return guard(args, params);
}

function selectedArm(machine: AnyStateMachine, state: string, context: any, output: unknown) {
  const invoke = machine.config.states![state]!.invoke as any;
  return [invoke.onDone].flat().find(arm => accepts(machine, arm, context, output));
}

// An absolute XState reference and a sibling reference can both name the
// same leaf. The public accepted-outcome marker always carries its state id.
function targetId(target: string): string {
  return target.replace(/^#/, '');
}

function linkedAuthority() {
  const path = new URL('../reference/pr/playbooks/pr/pr.playbook/pr.playbook.ts', import.meta.url);
  const source = ts.createSourceFile(path.pathname, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  let declaration: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) &&
        (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) && node.name.text === 'outcomeAuthority') {
      expect(declaration, 'one authority declaration').toBeUndefined();
      declaration = node.initializer;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const literal = (node: ts.Expression): unknown => {
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties.map(property => {
      if (!ts.isPropertyAssignment(property) ||
          (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name))) {
        throw new Error('Authority must be a static declaration');
      }
      return [property.name.text, literal(property.initializer)];
    }));
    throw new Error('Authority must contain only literal records and strings');
  };
  expect(declaration, 'linked authority declaration').toBeDefined();
  return literal(declaration!);
}

function declarations(machine: typeof devMachine | typeof prMachine) {
  const arms = [];
  const relays = [];
  for (const [state, config] of Object.entries(machine.config.states!)) {
    const invoke = config.invoke as { src: string; onDone?: any } | undefined;
    const delivery = (config.meta as { playbook?: { delivery?: unknown } })?.playbook?.delivery;
    if (delivery) relays.push({ state, actor: invoke?.src, delivery });
    if (!invoke?.onDone) continue;
    for (const arm of [invoke.onDone].flat()) {
      const actions = [arm.actions].flat();
      for (const marker of actions.filter(action => action?.type === 'playbook.deliveryMilestone')) {
        expect(actions.at(-1)).toBe(marker);
        let outcome = invoke.src === 'playbook' ? arm.guard : undefined;
        if (invoke.src === 'player') {
          expect(actions[0]).toMatchObject({
            type: 'playbook.acceptedOutcome', params: { source: state, target: targetId(arm.target) },
          });
          outcome = actions[0].params.acceptedOutcome;
        }
        arms.push({ state, actor: invoke.src, outcome, target: targetId(arm.target), marker });
      }
    }
  }
  return { arms, relays };
}

describe('compiled delivery declarations (playbook-7, delivered-runs-6)', () => {
  it('keeps each PR milestone on its accepted opening or successful command, without a child relay', () => {
    const { arms, relays } = declarations(prMachine);
    expect(relays).toEqual([]);
    expect(arms).toEqual(expect.arrayContaining([
      { state: OPENING, actor: 'player', outcome: 'opened', target: CHECK_WAIT, marker: prDelivery('opened') },
      { state: OPENING, actor: 'player', outcome: 'reportedMerged', target: CONFIRMATION, marker: prDelivery('reportedMerged') },
      { state: FIX_PUBLICATION, actor: 'script', outcome: undefined, target: CHECK_WAIT, marker: prDelivery('fixPublished') },
      { state: CONFIRMATION, actor: 'script', outcome: undefined, target: LOCAL_UPDATE, marker: prDelivery('merged') },
    ]));
    expect(arms).toHaveLength(4);
    expect(link).toContain('Do not copy these declarations into the public workflow output');
  });

  it('places DEV proof on both branch routes and each clean CODE route and relays only PR', () => {
    const { arms, relays } = declarations(devMachine);
    const [branch, decide, codeAfterDecide, code, headCheck, pr] = ['dev-5', 'dev-3', 'dev-4', 'dev-2', 'dev-53', 'dev-6']
      .map(item => stateOf(devMachine, item));
    expect(relays).toEqual([{ state: pr, delivery: { relay: true }, actor: 'playbook' }]);
    expect(arms).toEqual([
      { state: branch, actor: 'playbook', outcome: 'branchedForCode', target: code, marker: devDelivery('branch') },
      { state: branch, actor: 'playbook', outcome: 'branchedForDecide', target: decide, marker: devDelivery('branch') },
      ...[codeAfterDecide, code].flatMap(state => [
        { state, actor: 'playbook', outcome: 'codedOnPlainPath', target: 'done', marker: devDelivery('plainCode') },
        { state, actor: 'playbook', outcome: 'codedOnPullRequestPath', target: headCheck, marker: devDelivery('codeForPR') },
      ]),
    ]);
  });

  it('declares the exact PR outcome authorities, including report-only confirmation', () => {
    const presentation = { fields: { coderOutput: 'presentation' } };
    const question = { fields: { question: 'presentation' } };
    const fields = {
      pullRequest: 'semantic', pullRequestUrl: 'semantic', pullRequestRepository: 'semantic',
      pullRequestBase: 'semantic', deliveryBranch: 'semantic', coderOutput: 'presentation',
    };
    expect(linkedAuthority()).toEqual({ governedPlayerStates: {
      [OPENING]: {
        opened: { fields: { ...fields, mergePolicy: 'semantic' } },
        reportedMerged: { fields },
        notPublished: presentation, needsBossReply: question,
      },
      [DIAGNOSIS]: {
        reportedMerged: presentation, actionable: presentation, waitAgain: presentation,
        blocked: presentation, needsBossReply: question,
      },
    } });
  });

  it('establishes the opening proof on a validated report alone', () => {
    const context = { ...getInitialSnapshot(prMachine, {}).context, callerInput: 'Deliver', publishedHead: 'a'.repeat(40) };
    const delivery = { ...pins, coderOutput: 'Observed delivery.' };
    for (const outcome of ['opened', 'reportedMerged'] as const) {
      const output = { ...delivery, guard: outcome, ...(outcome === 'opened' ? { mergePolicy: 'repository' } : {}) };
      const target = outcome === 'opened' ? CHECK_WAIT : CONFIRMATION;
      for (const pullRequest of [108, '108', '00108']) {
        const arm = selectedArm(prMachine, OPENING, context, { ...output, pullRequest });
        expect(targetId(arm.target)).toBe(target);
        expect([arm.actions].flat()[0]).toEqual({ type: 'playbook.acceptedOutcome', params: {
          source: OPENING, target, acceptedOutcome: outcome,
        } });
        expect([arm.actions].flat().at(-1)).toEqual(prDelivery(outcome));
      }
      const invalid = [
        ...[0, -1, 1.5, 2147483648, true, '#108'].map(pullRequest => ({ ...output, pullRequest })),
        ...['pullRequestUrl', 'pullRequestRepository', 'pullRequestBase', 'deliveryBranch', 'coderOutput']
          .map(field => ({ ...output, [field]: '' })),
        ...(outcome === 'opened' ? [{ ...output, mergePolicy: 'auto' }] : []),
      ];
      for (const result of invalid) {
        expect(targetId(selectedArm(prMachine, OPENING, context, result).target)).toBe('failed');
      }
    }
  });

  it('requires the exact successful script result and zero exit at each script proof point', () => {
    const context = { ...getInitialSnapshot(prMachine, {}).context, ...pins,
      callerInput: 'Deliver', openingReport: 'Observed delivery.', openingOutcome: 'opened', mergePolicy: 'repository',
      originalEvaluatedRevision: 'a'.repeat(40), publishedHead: 'a'.repeat(40), diagnosis: 'Repair it.', reviewedFixHead: 'b'.repeat(40) };
    for (const [state, result, outcome, target] of [
      [FIX_PUBLICATION, 'fixPublished', 'fixPublished', CHECK_WAIT],
      [CONFIRMATION, 'merged', 'merged', LOCAL_UPDATE],
    ] as const) {
      for (const [guard, exitStatus, accepted] of [
        [result, 0, true], [result, 1, false], [result, -1, false],
        [result, undefined, false], [result, '0', false], ['unrecognized', 0, false],
      ] as const) {
        const arm = selectedArm(prMachine, state, context, { guard, exitStatus });
        const markers = [arm?.actions].flat().filter(action => action?.type === 'playbook.deliveryMilestone');
        expect(markers, `${state}: ${guard}/${exitStatus}`).toEqual(accepted ? [prDelivery(outcome)] : []);
        if (accepted) expect(targetId(arm.target)).toBe(target);
      }
    }
  });

  // The opening report is deliberately constant. Only the governed arm and the
  // later script's actual result can establish or replace the milestone.
  it.each([
    { outcome: 'notPublished', exit: 0 },
    { outcome: 'opened', exit: 1 },
    { outcome: 'opened', exit: 0 },
    { outcome: 'reportedMerged', exit: 1 },
    { outcome: 'reportedMerged', exit: 0 },
  ] as const)('captures $outcome proof with confirmation exit $exit', async ({ outcome, exit }) => {
    const expectedPins = { ...pins, publishedHead: 'a'.repeat(40) };
    const fields = {
      pullRequest: 'semantic', pullRequestUrl: 'semantic', pullRequestRepository: 'semantic',
      pullRequestBase: 'semantic', deliveryBranch: 'semantic', publishedHead: 'semantic',
      coderOutput: 'presentation',
    } as const;
    const opening = {
      opened: { fields: { ...fields, mergePolicy: 'semantic' } },
      reportedMerged: { fields },
      notPublished: { fields: { coderOutput: 'presentation' } },
    } as const;
    const result = Object.fromEntries(Object.entries(opening).map(([name, { fields }]) => [
      name, name + '. Output shall include ' + Object.keys(fields).map(field =>
        field === 'coderOutput' ? '`coderOutput: <verbatim final text>`' : '`' + field + ': <value>`'
      ).join(', ') + '.',
    ]));
    const machine = createMachine({
      id: 'compiler-pr',
      initial: 'ready',
      context: { lastError: undefined as unknown },
      states: {
        ready: { meta: meta('ready'), tags: ['playbook.parked'], on: { START: 'openPullRequest' } },
        openPullRequest: {
          meta: { playbook: { ...meta('openPullRequest').playbook, role: 'coder' } },
          tags: ['playbook.busy'],
          invoke: {
            src: 'player',
            input: { stateId: 'openPullRequest', sourceItem: 'pr-1', role: 'coder', prompt: 'Report delivery.', result },
            onDone: [
              ...(['opened', 'reportedMerged', 'notPublished'] as const).map(acceptedOutcome => {
                const target = acceptedOutcome === 'opened' ? 'waitForChecks'
                  : acceptedOutcome === 'reportedMerged' ? 'mergePullRequest' : 'notPublished';
                return {
                  guard: ({ event }: any) => event.output.guard === acceptedOutcome,
                  target,
                  actions: [
                    { type: 'playbook.acceptedOutcome', params: { source: 'openPullRequest', target, acceptedOutcome } },
                    ...(acceptedOutcome === 'notPublished' ? [] : [
                      assign(({ event }: any) => Object.fromEntries(pinNames.map(name => [name, event.output[name]]))),
                      prDelivery(acceptedOutcome),
                    ]),
                  ],
                };
              }),
              { target: 'failed' },
            ],
            onError: { target: 'failed', actions: assign({ lastError: ({ event }) => event.error }) },
          },
        },
        notPublished: { meta: meta('notPublished'), type: 'final' },
        waitForChecks: { meta: meta('waitForChecks'), tags: ['playbook.parked'], on: { VERIFY: 'mergePullRequest' } },
        mergePullRequest: {
          meta: meta('mergePullRequest'), tags: ['playbook.busy'],
          invoke: {
            src: 'script',
            input: { stateId: 'mergePullRequest', sourceItem: 'pr-6', command: 'exit ' + exit, values: {},
              result: { merged: 'Zero exit.', refused: 'Nonzero exit.' } },
            onDone: [
              { guard: ({ event }) => event.output.guard === 'merged' && event.output.exitStatus === 0,
                target: 'confirmed', actions: prDelivery('merged') },
              { target: 'unconfirmed' },
            ],
          },
        },
        failed: { meta: meta('failed'), tags: ['playbook.parked'] },
        confirmed: { meta: meta('confirmed'), type: 'final' },
        unconfirmed: { meta: meta('unconfirmed'), type: 'final' },
      },
    }, { actions: { 'playbook.deliveryMilestone': (_args, _params: JsonValue) => {}, 'playbook.acceptedOutcome': () => {} } });
    const runtime = createXStatePlaybookRuntime(machine, {
      compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: () => ({}),
      entryEvent: { type: 'START', textField: 'task' },
      classifyBossText: async () => ({ type: 'VERIFY' }),
      roleStates: { openPullRequest: { role: 'coder', label: 'openPullRequest' } },
      outcomeAuthority: { governedPlayerStates: { openPullRequest: opening } },
    })({});
    const accepted = outcome === 'notPublished' ? {} : outcome === 'opened' ? { ...expectedPins, mergePolicy: 'merge' } : expectedPins;
    await runtime.init(session({
      callPlayer: async () => ({ status: 'ok', finalText: 'The pull request merged.' }),
      callJudge: async () => JSON.stringify({ guard: outcome, ...accepted }),
    }));
    const milestone = (meaning: string, complete: boolean, names: readonly (typeof pinNames)[number][] = pinNames) => [{
      key: 'pr/pr', meaning, complete,
      identifiers: names.map(name => ({ name, value: expectedPins[name] })),
    }];
    try {
      let run = await runtime.handleBossInput(turn());
      const proof = () => runtime.describeDelivery!().record.milestones;
      if (outcome === 'notPublished') {
        expect(run.state.stateId).toBe('notPublished');
        expect(proof()).toEqual([]);
        return;
      }
      const partial = milestone(prMeanings[outcome], false, ['pullRequestUrl']);
      if (outcome === 'opened') {
        expect(run.state.stateId).toBe('waitForChecks');
        expect(proof()).toEqual(partial);
        run = await runtime.handleBossInput({ ...turn(), text: 'Verify' });
      }
      expect(run.state.stateId).toBe(exit ? 'unconfirmed' : 'confirmed');
      expect(proof()).toEqual(exit ? partial : milestone(prMeanings.merged, true));
    } finally { await runtime.dispose(); }
  });
});
