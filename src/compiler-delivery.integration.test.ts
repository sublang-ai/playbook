// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assign, createMachine, getInitialSnapshot, type AnyStateMachine } from 'xstate';

import { parseGearsContract } from '../scripts/check-slc-source-gears.mjs';
import { devMachine } from '../reference/sdlc/dev.playbook/dev.fsm.js';
import { prMachine } from '../reference/sdlc/pr.playbook/pr.fsm.js';
import { createWorktreeHostCapabilities } from '../reference/sdlc/code.playbook/host-capabilities.js';
import type { JsonValue, PlaybookPorts, PlaybookSession } from './runtime.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from './xstate-runtime.js';

type Marker = { type: 'playbook.deliveryMilestone'; params: JsonValue };
type PrOutcome = 'opened' | 'reportedMerged' | 'fixPublished' | 'merged';
type DevOutcome = 'branch' | 'plainCode' | 'codeForPR';

const definition = readFileSync(new URL('../slc/gears2fsm.md', import.meta.url), 'utf8');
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
    playbookId: 'pr', sessionId, rootSessionId: sessionId, depth: 0,
    ports: {
      callCaptain: unexpected, callJudge: unexpected, callPlayer: unexpected, callPlaybook: unexpected,
      emitStatus: async () => {}, emitTelemetry: async () => {}, ...ports,
    },
  };
}

let scratch: string;
let prDelivery: (outcome: PrOutcome) => Marker;
let devDelivery: (outcome: DevOutcome) => Marker;

beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'compiler-delivery-'));
  // Use the actual published snippets so a change in generation is visible here.
  const blocks = [...definition.matchAll(/```ts\n(function (?:pr|dev)Delivery\([\s\S]*?)\n```/g)];
  expect(blocks).toHaveLength(2);
  const source = blocks.map((block) => block[1]).join('\n') + '\nexport { prDelivery, devDelivery };';
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const modulePath = join(scratch, 'published-factories.mjs');
  await writeFile(modulePath, output.outputText);
  ({ prDelivery, devDelivery } = await import(pathToFileURL(modulePath).href));
});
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
  const path = new URL('../reference/sdlc/pr.playbook/pr.playbook.ts', import.meta.url);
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
  it.each(['pr', 'dev'])('reserves the maintained %s action IDs in order before a clean build', id => {
    const producer = readFileSync(new URL('../slc/text2gears.md', import.meta.url), 'utf8');
    const row = producer.split('\n').find(line => line.startsWith('| ' + id.toUpperCase() + ' |'));
    const gears = readFileSync(new URL(`../reference/sdlc/${id}.playbook/${id}.gears.md`, import.meta.url), 'utf8');
    const actions = parseGearsContract(gears).filter(item => item.prompt.length);
    expect(row?.match(/[a-z]+-\d+/g)).toEqual(actions.map(item => item.id));
  });

  it('keeps each PR milestone on its own accepted arm, without a child relay', () => {
    const { arms, relays } = declarations(prMachine);
    expect(relays).toEqual([]);
    expect(arms).toEqual(expect.arrayContaining([
      { state: 'openPullRequest', actor: 'player', outcome: 'opened', target: 'waitForChecks', marker: prDelivery('opened') },
      { state: 'openPullRequest', actor: 'player', outcome: 'reportedMerged', target: 'mergePullRequest', marker: prDelivery('reportedMerged') },
      { state: 'publishFix', actor: 'script', outcome: undefined, target: 'waitForFixChecks', marker: prDelivery('fixPublished') },
      { state: 'mergePullRequest', actor: 'script', outcome: undefined, target: 'updateLocalDefault', marker: prDelivery('merged') },
    ]));
    expect(arms).toHaveLength(4);
    expect(link).toContain('Declare `publishedHead` as `effect`, `coderOutput` as `presentation`');
    expect(link).toContain('Only `opened` adds semantic `mergePolicy`.');
    expect(link).toContain('Do not copy these declarations into the public workflow output');
  });

  it('places DEV proof on both branch routes and each clean CODE route and relays only PR', () => {
    const { arms, relays } = declarations(devMachine);
    expect(relays).toEqual([{ state: 'openPullRequest', delivery: { relay: true }, actor: 'playbook' }]);
    expect(arms).toEqual([
      { state: 'createBranch', actor: 'playbook', outcome: 'branchSucceededForCode', target: 'callCode', marker: devDelivery('branch') },
      { state: 'createBranch', actor: 'playbook', outcome: 'branchSucceededForDecide', target: 'callDecide', marker: devDelivery('branch') },
      ...['callCode', 'callCodeAfterDecide'].flatMap(state => [
        { state, actor: 'playbook', outcome: 'codeSucceededOnPullRequestPath', target: 'openPullRequest', marker: devDelivery('codeForPR') },
        { state, actor: 'playbook', outcome: 'codeSucceededOnPlainPath', target: 'done', marker: devDelivery('plainCode') },
      ]),
    ]);
  });

  it('declares the exact PR outcome authorities, including report-only confirmation', () => {
    const presentation = { fields: { coderOutput: 'presentation' }, repositoryDisposition: 'unchanged' };
    const question = { fields: { question: 'presentation' }, repositoryDisposition: 'unchanged' };
    const fields = {
      pullRequest: 'semantic', pullRequestUrl: 'semantic', pullRequestRepository: 'semantic',
      pullRequestBase: 'semantic', deliveryBranch: 'semantic', publishedHead: 'effect', coderOutput: 'presentation',
    };
    expect(linkedAuthority()).toEqual({ governedPlayerStates: {
      openPullRequest: {
        opened: { fields: { ...fields, mergePolicy: 'semantic' }, repositoryDisposition: 'unchanged' },
        reportedMerged: { fields, repositoryDisposition: 'unchanged' },
        notPublished: presentation, needsBossReply: question,
      },
      diagnoseChecks: {
        reportedMerged: presentation, actionable: presentation, waitAgain: presentation,
        blocked: presentation, needsBossReply: question,
      },
    } });
  });

  it('accepts opening proof only on its own validated outcome and route', () => {
    const context = getInitialSnapshot(prMachine, {}).context;
    const delivery = { ...pins, publishedHead: 'a'.repeat(40), coderOutput: 'Observed delivery.' };
    for (const outcome of ['opened', 'reportedMerged'] as const) {
      const output = { ...delivery, guard: outcome, ...(outcome === 'opened' ? { mergePolicy: 'repository' } : {}) };
      for (const pullRequest of [108, '108', '00108']) {
        const arm = selectedArm(prMachine, 'openPullRequest', context, { ...output, pullRequest });
        const target = outcome === 'opened' ? 'waitForChecks' : 'mergePullRequest';
        expect(targetId(arm.target)).toBe(target);
        expect([arm.actions].flat()[0]).toEqual({ type: 'playbook.acceptedOutcome', params: {
          source: 'openPullRequest', target, acceptedOutcome: outcome,
        } });
        expect([arm.actions].flat().at(-1)).toEqual(prDelivery(outcome));
      }
      const invalid = [
        ...[0, -1, 1.5, 2147483648, true, '#108'].map(pullRequest => ({ ...output, pullRequest })),
        ...['pullRequestUrl', 'pullRequestRepository', 'pullRequestBase', 'deliveryBranch', 'publishedHead', 'coderOutput']
          .map(field => ({ ...output, [field]: '' })),
        ...(outcome === 'opened' ? [{ ...output, mergePolicy: 'auto' }] : []),
      ];
      for (const result of invalid) {
        const arm = selectedArm(prMachine, 'openPullRequest', context, result);
        expect([arm?.actions].flat().some(action => action?.type === 'playbook.deliveryMilestone')).toBe(false);
      }
    }
  });

  it('requires the exact successful script result and zero exit at each script proof point', () => {
    const context = { ...getInitialSnapshot(prMachine, {}).context, ...pins,
      publishedHead: 'a'.repeat(40), candidateHead: 'b'.repeat(40) };
    for (const [state, outcome, target] of [
      ['publishFix', 'fixPublished', 'waitForFixChecks'],
      ['mergePullRequest', 'merged', 'updateLocalDefault'],
    ]) {
      for (const [guard, exitStatus, accepted] of [
        [outcome, 0, true], [outcome, 1, false], [outcome, -1, false],
        [outcome, undefined, false], [outcome, '0', false], ['unrecognized', 0, false],
      ] as const) {
        const arm = selectedArm(prMachine, state!, context, { guard, exitStatus });
        const markers = [arm?.actions].flat().filter(action => action?.type === 'playbook.deliveryMilestone');
        expect(markers, `${state}: ${guard}/${exitStatus}`).toEqual(accepted ? [prDelivery(outcome as PrOutcome)] : []);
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
    const repo = await mkdtemp(join(scratch, 'repo-'));
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    git('init', '-q');
    git('-c', 'commit.gpgsign=false', '-c', 'user.name=Compiler Delivery',
      '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'baseline');
    const expectedPins = { ...pins, publishedHead: git('rev-parse', 'HEAD') };
    const fields = {
      pullRequest: 'semantic', pullRequestUrl: 'semantic', pullRequestRepository: 'semantic',
      pullRequestBase: 'semantic', deliveryBranch: 'semantic', publishedHead: 'effect',
      coderOutput: 'presentation',
    } as const;
    const opening = {
      opened: { fields: { ...fields, mergePolicy: 'semantic' }, repositoryDisposition: 'unchanged' },
      reportedMerged: { fields, repositoryDisposition: 'unchanged' },
      notPublished: { fields: { coderOutput: 'presentation' }, repositoryDisposition: 'unchanged' },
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
            input: { stateId: 'mergePullRequest', sourceItem: 'pr-6', command: 'exit ' + exit,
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
    const hostCapabilities = await createWorktreeHostCapabilities({ cwd: repo, playbookId: 'pr', requiredRoleIds: ['coder'] });
    const runtime = createXStatePlaybookRuntime(machine, {
      compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
      snapshotOptions: () => ({}),
      entryEvent: { type: 'START', textField: 'task' },
      classifyBossText: async () => ({ type: 'VERIFY' }),
      roleStates: { openPullRequest: { role: 'coder', label: 'openPullRequest' } },
      outcomeAuthority: { governedPlayerStates: { openPullRequest: opening } },
    })({ configuredOptions: {}, hostCapabilities });
    const accepted = outcome === 'notPublished' ? {} : outcome === 'opened' ? { ...pins, mergePolicy: 'merge' } : pins;
    await runtime.init(session({
      callPlayer: async () => ({ status: 'ok', finalText: 'The pull request merged.' }),
      callJudge: async () => JSON.stringify({ guard: outcome, ...accepted }),
    }));
    const milestone = (meaning: string, complete: boolean) => [{
      key: 'pr/pr', meaning, complete,
      identifiers: pinNames.map(name => ({ name, value: expectedPins[name] })),
    }];
    try {
      let run = await runtime.handleBossInput(turn());
      const proof = () => runtime.describeDelivery!().record.milestones;
      if (outcome === 'notPublished') {
        expect(run.state.stateId).toBe('notPublished');
        expect(proof()).toEqual([]);
        return;
      }
      const partial = milestone(outcome === 'reportedMerged'
        ? 'Merge reported, awaiting confirmation' : 'PR opening reported and accepted', false);
      if (outcome === 'opened') {
        expect(run.state.stateId).toBe('waitForChecks');
        expect(proof()).toEqual(partial);
        run = await runtime.handleBossInput({ ...turn(), text: 'Verify' });
      }
      expect(run.state.stateId).toBe(exit ? 'unconfirmed' : 'confirmed');
      expect(proof()).toEqual(exit ? partial : milestone('Pull request merged', true));
    } finally { await runtime.dispose(); }
  });
});
