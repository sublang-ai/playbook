// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ts from 'typescript';

import { materializeLink } from '../slc/materialize-link.mjs';
import * as engine from './xstate-runtime.js';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const engineRoot = process.env.PLAYBOOK_MATERIALIZATION_ENGINE ?? packageRoot;
const cli = join(packageRoot, 'slc/materialize-link.mjs');

function fixture(player = true, actor = 'player'): string {
  return `import { assign, fromPromise, setup } from 'xstate';
const meta = (stateId, extra = {}) => ({ playbook: { stateId, description: stateId === 'work' ? 'Exact authored work description.' : stateId, ...extra } });
export const fixtureMachine = setup({ actors: { script: fromPromise(async () => ({})), ${actor}: fromPromise(async () => ({})) } }).createMachine({
  id: 'fixture', initial: 'ready', context: ({ input }) => ({ ...input, bossIntent: '' }),
  states: {
    ready: { id: 'ready', tags: ['playbook.parked'], meta: meta('ready'), on: { BOSS_TASK: { target: 'setup', actions: assign({ bossIntent: ({ event }) => event.bossIntent }) } } },
    setup: { id: 'setup', tags: ['playbook.busy'], meta: meta('setup'), invoke: {
      src: 'script', input: () => ({ stateId: 'setup', sourceItem: 'FIXTURE-1', command: 'printf materialized > materialized.txt', values: {}, result: { ok: 'Exit status zero.', failed: 'Exit status nonzero.' } }),
      onDone: [{ guard: ({ event }) => event.output.guard === 'ok', target: '${player ? 'work' : 'done'}' }, { target: 'failed' }], onError: 'failed'
    } },
    ${player ? `work: { id: 'work', tags: ['playbook.busy'], meta: meta('work', { role: 'coder' }), invoke: {
      src: '${actor}', input: ({ context }) => ({ stateId: 'work', sourceItem: 'FIXTURE-2', role: 'coder', prompt: 'Perform <boss-intent>.', bossIntent: context.bossIntent, result: { done: 'Done.', needsBossReply: 'Output shall include question.' } }), onDone: 'done', onError: 'failed'
    } },` : ''}
    failed: { id: 'failed', tags: ['playbook.parked'], meta: meta('failed') },
    done: { id: 'done', type: 'final', meta: meta('done', { terminal: 'success' }) }
  }
});\n`;
}

// The compiled parallel shape of slc/gears2fsm.md: one root parallel state
// whose regions each hold a player-invoking working leaf, a Boss-reply wait
// leaf, and a final leaf, each leaf keyed locally under a stable state id.
function parallelFixture(): string {
  return `import { assign, fromPromise, setup } from 'xstate';
export const concurrentRoleSets = [['coder', 'reviewer']];
const meta = (stateId, extra = {}) => ({ playbook: { stateId, description: 'Exact ' + stateId + ' description.', ...extra } });
const region = (role, working, waiting, complete) => ({ initial: 'working', states: {
  working: { id: working, tags: ['playbook.busy'], meta: meta(working, { role }), invoke: {
    src: 'player', input: ({ context }) => ({ stateId: working, sourceItem: 'FIXTURE-1', role, prompt: 'Propose <boss-intent>.', bossIntent: context.bossIntent, result: { proposed: 'Proposed.', needsBossReply: 'Output shall include \`question: <question>\`.' } }),
    onDone: 'complete', onError: '#failed'
  } },
  waiting: { id: waiting, tags: ['playbook.parked'], meta: meta(waiting), on: { BOSS_REPLY: { target: 'working' } } },
  complete: { type: 'final', meta: meta(complete) },
} });
export const fixtureMachine = setup({ actors: { player: fromPromise(async () => ({})) } }).createMachine({
  id: 'fixture', initial: 'ready', context: () => ({ bossIntent: '' }),
  states: {
    ready: { id: 'ready', tags: ['playbook.parked'], meta: meta('ready'), on: { BOSS_TASK: { target: 'proposals', actions: assign({ bossIntent: ({ event }) => event.bossIntent }) } } },
    proposals: { id: 'proposals', type: 'parallel', meta: meta('proposals'), states: {
      coder: region('coder', 'askCoder', 'waitCoder', 'coderComplete'),
      reviewer: region('reviewer', 'askReviewer', 'waitReviewer', 'reviewerComplete'),
    }, onDone: 'done' },
    failed: { id: 'failed', tags: ['playbook.parked'], meta: meta('failed') },
    done: { id: 'done', type: 'final', meta: meta('done', { terminal: 'success' }) }
  }
});\n`;
}

// A nested playbook call between a player and a script, as slc/gears2fsm.md
// states it: the machine composes the child's text and routes on its output.
function nestedFixture(): string {
  return `import { assign, fromPromise, setup } from 'xstate';
const meta = (stateId, extra = {}) => ({ playbook: { stateId, description: 'Exact ' + stateId + ' description.', ...extra } });
const actor = fromPromise(async () => ({}));
export const fixtureMachine = setup({ actors: { player: actor, playbook: actor, script: actor } }).createMachine({
  id: 'fixture', initial: 'ready', context: () => ({ bossIntent: '', plan: '', verdict: '' }),
  output: ({ context }) => ({ verdict: context.verdict }),
  states: {
    ready: { id: 'ready', tags: ['playbook.parked'], meta: meta('ready'), on: { BOSS_TASK: { target: 'work', actions: assign({ bossIntent: ({ event }) => event.bossIntent }) } } },
    work: { id: 'work', tags: ['playbook.busy'], meta: meta('work', { role: 'coder' }), invoke: {
      src: 'player', input: ({ context }) => ({ stateId: 'work', sourceItem: 'fixture-1', role: 'coder', prompt: '> Request: <boss-intent>', bossIntent: context.bossIntent, result: { planned: 'Planned. Output shall include \`plan: <verbatim final text>\`.' } }),
      onDone: { guard: ({ event }) => event.output.guard === 'planned', target: 'assess', actions: assign({ plan: ({ event }) => event.output.plan }) }, onError: 'failed'
    } },
    assess: { id: 'assess', tags: ['playbook.suspended'], meta: meta('assess'), invoke: {
      src: 'playbook', input: ({ context }) => ({ stateId: 'assess', sourceItem: 'fixture-2', playbookId: 'assessor', text: 'Assess this plan:\\n> ' + context.plan }),
      onDone: [{ guard: ({ event }) => typeof event.output?.verdict === 'string', target: 'record', actions: assign({ verdict: ({ event }) => event.output.verdict }) }, { target: 'failed' }], onError: 'failed'
    } },
    record: { id: 'record', tags: ['playbook.busy'], meta: meta('record'), invoke: {
      src: 'script', input: ({ context }) => ({ stateId: 'record', sourceItem: 'fixture-3', command: "verdict='<verdict>'\\nprintf %s \\"$verdict\\" > verdict.txt", values: { verdict: context.verdict }, result: { recorded: 'Exit status zero.', failed: 'Exit status nonzero.' } }),
      onDone: [{ guard: ({ event }) => event.output.guard === 'recorded' && event.output.exitStatus === 0, target: 'done' }, { target: 'failed' }], onError: 'failed'
    } },
    failed: { id: 'failed', tags: ['playbook.parked'], meta: meta('failed') },
    done: { id: 'done', type: 'final', meta: meta('done', { terminal: 'success' }) }
  }
});\n`;
}

function parallelDescriptor(profile: string): Record<string, any> {
  const outcomes = { proposed: { fields: {} }, needsBossReply: { fields: { question: 'presentation' } } };
  return {
    ...descriptor(), profile, options: {}, inputMapping: {},
    outcomeAuthority: { governedPlayerStates: { askCoder: outcomes, askReviewer: outcomes } },
    resumableStateIds: ['askCoder', 'askReviewer'],
    ...(profile === 'flat-labelled-relays' ? { playerInputExport: 'PlayerInput', omitEmptyRelayLines: [], identityPlaceholders: {} } : {}),
  };
}

function descriptor(player = true): Record<string, any> {
  return {
    schema: 'sublang.playbook.link.v1', profile: 'flat-defaults', machineExport: 'fixtureMachine', label: 'FIXTURE',
    options: { enabled: { type: 'boolean', required: true }, limit: { type: 'number', required: false } },
    inputMapping: { enabled: 'enabled', limit: 'limit' },
    entryEvent: { type: 'BOSS_TASK', textField: 'bossIntent', contextField: 'bossIntent' },
    bossEvents: [], outcomeAuthority: { governedPlayerStates: player ? {
      work: { done: { fields: {} }, needsBossReply: { fields: { question: 'presentation' } } },
    } : {} },
    placeholderFields: {}, transitionEventFields: ['bossIntent', 'answer', 'questionId'],
    verbatimPayloadFields: [], resumableStateIds: player ? ['work'] : [], unfinishedFinalStateIds: [], controlContextFields: [],
  };
}

function questionFixture(storage: 'scalar' | 'keyed' | 'private-wrapper'): string {
  return `import { assign, fromPromise, setup } from 'xstate';
const storage = ${JSON.stringify(storage)};
const meta = (stateId, extra = {}) => ({ playbook: { stateId, description: stateId, ...extra } });
const selected = context => storage === 'scalar' ? context : storage === 'keyed'
  ? { pendingBossQuestion: context.pendingBossQuestions?.work, bossReply: context.bossReplies?.work }
  : context.continuation ?? {};
export const fixtureMachine = setup({ actors: { player: fromPromise(async () => ({})) } }).createMachine({
  id: 'fixture', initial: 'ready', context: () => ({ bossIntent: '' }),
  states: {
    ready: { id: 'ready', tags: ['playbook.parked'], meta: meta('ready'), on: {
      BOSS_TASK: { target: 'work', actions: assign({ bossIntent: ({ event }) => event.bossIntent }) }
    } },
    work: { id: 'work', tags: ['playbook.busy'], meta: meta('work', { role: 'coder' }), invoke: {
      src: 'player', input: ({ context }) => ({ stateId: 'work', sourceItem: 'FIXTURE-1', role: 'coder',
        prompt: 'Verify the approval.\\n> <boss-intent>', bossIntent: context.bossIntent, ...selected(context),
        result: { done: 'Verification complete.', needsBossReply: 'The agent asked Boss a question. Output shall include \`question: <verbatim question>\`.' }
      }), onDone: [
        { guard: ({ event }) => event.output.guard === 'needsBossReply', target: 'awaitBossReply', actions: assign(({ event }) => {
          const pendingBossQuestion = { questionId: 'work', resumeStateId: 'work', sourceItem: 'FIXTURE-1', asker: { kind: 'role', roleId: 'coder' }, question: event.output.question };
          return storage === 'scalar' ? { pendingBossQuestion, bossReply: undefined } : storage === 'keyed'
            ? { pendingBossQuestions: { work: pendingBossQuestion }, bossReplies: {} }
            : { continuation: { pendingBossQuestion } };
        }) },
        { guard: ({ event }) => event.output.guard === 'done', target: 'done', actions: assign(() => ({ pendingBossQuestion: undefined, bossReply: undefined, pendingBossQuestions: {}, bossReplies: {}, continuation: undefined })) },
        { target: 'failed' }
      ], onError: 'failed'
    } },
    awaitBossReply: { id: 'awaitBossReply', tags: ['playbook.parked'], meta: meta('awaitBossReply'), on: {
      BOSS_REPLY: { target: 'work', guard: ({ context, event }) => event.questionId === selected(context).pendingBossQuestion?.questionId,
        actions: assign(({ context, event }) => storage === 'scalar' ? { bossReply: event.answer } : storage === 'keyed'
          ? { bossReplies: { work: event.answer } } : { continuation: { ...context.continuation, bossReply: event.answer } }) }
    } },
    failed: { id: 'failed', tags: ['playbook.parked'], meta: meta('failed') },
    done: { id: 'done', type: 'final', meta: meta('done', { terminal: 'success' }) }
  }
});\n`;
}

describe('optional link materialization integration', () => {
  let root: string;
  let fsm: string;
  let out: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'playbook-materialization-'));
    mkdirSync(join(root, 'node_modules/@sublang'), { recursive: true });
    symlinkSync(engineRoot, join(root, 'node_modules/@sublang/playbook'), 'dir');
    const engineRequire = createRequire(join(engineRoot, 'package.json'));
    symlinkSync(dirname(engineRequire.resolve('xstate/package.json')), join(root, 'node_modules/xstate'), 'dir');
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    fsm = join(root, 'fixture.fsm.js');
    out = join(root, 'fixture.playbook.ts');
    writeFileSync(fsm, fixture());
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function emit(value = descriptor()) {
    return spawnSync(process.execPath, [cli, '--fsm', fsm, '--out', out], { cwd: root, input: JSON.stringify(value), encoding: 'utf8' });
  }
  function execute(code: string) {
    // Execute the normal compiled-JavaScript host profile too, including on
    // Node 20 where the CLI supports .fsm.js but native .ts loading does not.
    const compiled = join(root, 'fixture.playbook.compiled.js');
    writeFileSync(compiled, ts.transpileModule(readFileSync(out, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText);
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', code.replaceAll(pathToFileURL(out).href, pathToFileURL(compiled).href)], { cwd: root, encoding: 'utf8' });
    expect(result.status, result.stderr + result.stdout).toBe(0);
    return result.stdout;
  }

  it.each(['scalar', 'keyed', 'private-wrapper'] as const)('runs compiled flat %s question discovery through the actual factory', storage => {
    writeFileSync(fsm, questionFixture(storage));
    const result = emit({
      ...descriptor(), profile: 'flat-quoted-relays', options: {}, inputMapping: {},
      outcomeAuthority: { governedPlayerStates: { work: {
        done: { fields: {} },
        needsBossReply: { fields: { question: 'presentation' } },
      } } },
    });
    expect(result.status, result.stderr).toBe(0);
    execute(`
      import assert from 'node:assert/strict';
      import { randomUUID } from 'node:crypto';
      import createRuntime from ${JSON.stringify(pathToFileURL(out).href)};
      const runtime = createRuntime({});
      const question = 'Promote verified-promotion 1.0.0?\\nPreserve $& and <literal>.';
      const answer = 'Approve exactly 1.0.0.\\nKeep $& and <literal> unchanged.';
      const prompts = [];
      const statuses = [];
      let calls = 0;
      const forbid = async () => { throw new Error('unexpected port'); };
      const sessionId = randomUUID();
      await runtime.init({ sessionId, playbookId: 'fixture', rootSessionId: sessionId, depth: 0,
        roleBindings: { coder: { playerId: 'fixture.coder', promptIdentity: 'Fixture Coder' } },
        ports: {
          callPlayer: async (_id, prompt) => { prompts.push(prompt); return { status: 'ok', finalText: ++calls === 1 ? question : 'Verification complete.' }; },
          callJudge: async prompt => {
            if (prompt.includes('Classify the following Boss message')) {
              assert.ok(prompt.includes(question));
              return JSON.stringify({ type: 'BOSS_REPLY', questionId: 'work' });
            }
            return JSON.stringify({ guard: calls === 1 ? 'needsBossReply' : 'done' });
          },
          callCaptain: forbid, callPlaybook: forbid,
          emitStatus: async message => { statuses.push(message); }, emitTelemetry: async () => {},
        }
      });
      try {
        const parked = await runtime.handleBossInput({ text: 'Verify Atlas approval.', signal: new AbortController().signal });
        assert.equal(parked.outcome, 'quiescent');
        assert.equal(parked.state.stateId, 'awaitBossReply');
        const pending = ${JSON.stringify(storage)} === 'scalar' ? [{ questionId: 'work', asker: { kind: 'role', roleId: 'coder' }, sourceItem: 'FIXTURE-1', question }] : [];
        assert.deepEqual(runtime.exportSnapshot().pendingBossQuestions, pending);
        assert.deepEqual(runtime.describe().pendingQuestions, pending);
        assert.equal(calls, 1);
        if (${JSON.stringify(storage)} === 'scalar') {
          assert.ok(statuses.some(value => value.includes(question)));
          const resumed = await runtime.handleBossInput({ text: answer, signal: new AbortController().signal });
          assert.equal(resumed.outcome, 'terminal');
          assert.equal(resumed.state.stateId, 'done');
          assert.equal(calls, 2);
          assert.ok(prompts[1].includes('? ⟶\\n' + question));
          assert.ok(prompts[1].includes('Boss ⟶\\n' + answer));
        }
      } finally { await runtime.dispose(); }
    `);
  });

  it('preserves Boss-reply resumption independently of interrupt targets', () => {
    const source = fixture().replace("    failed: {", "    awaitBossReply: { id: 'awaitBossReply', tags: ['playbook.parked'], meta: meta('awaitBossReply'), on: { BOSS_REPLY: { target: '#work' } } },\n    failed: {");
    expect(source).not.toContain('BOSS_INTERRUPT');
    writeFileSync(fsm, source);
    const result = emit();
    expect(result.status, result.stderr).toBe(0);
    execute(`
      import assert from 'node:assert/strict';
      import { _internal } from ${JSON.stringify(pathToFileURL(out).href)};
      import { fixtureMachine } from ${JSON.stringify(pathToFileURL(fsm).href)};
      import { resumableStateIdsFromMachine } from '@sublang/playbook/xstate-runtime';
      assert.deepEqual([...resumableStateIdsFromMachine(fixtureMachine)], ['work']);
      assert.deepEqual([..._internal.RESUMABLE_STATE_IDS], ['work']);
      assert.deepEqual([..._internal.VERBATIM_PAYLOAD_FIELDS], [])
    `);
  });

  it.each(['flat-defaults', 'flat-quoted-relays'])('emits, loads, and type-checks %s with exact metadata and strict options', (profile) => {
    const source = readFileSync(fsm, 'utf8');
    const result = emit({ ...descriptor(), profile });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).status).toBe('ok');
    const generated = readFileSync(out, 'utf8');
    expect(generated).toContain('Exact authored work description.');
    expect(generated).toContain('snapshotOptions: validateOptions,');
    expect(generated).not.toContain('from "./materialize-link');
    expect(readFileSync(fsm, 'utf8')).toBe(source);
    const observation = execute(`
      import assert from 'node:assert/strict';
      import createRuntime, { _internal, validateOptions } from ${JSON.stringify(pathToFileURL(out).href)};
      assert.throws(() => validateOptions(undefined), /enabled.*required/);
      for (const value of [null, [], true, 'x', {enabled: true, stray: 1}, {enabled: true, limit: Infinity}, {enabled: true, cwd: () => {}}]) assert.throws(() => validateOptions(value));
      const nonEnumerable = {};
      Object.defineProperty(nonEnumerable, 'enabled', { enumerable: false, value: true });
      assert.throws(() => validateOptions(nonEnumerable));
      let getterEvaluated = false;
      const accessor = {};
      Object.defineProperty(accessor, 'enabled', { enumerable: true, get() { getterEvaluated = true; return true; } });
      assert.throws(() => validateOptions(accessor));
      assert.equal(getterEvaluated, false);
      const symbolKeyed = { enabled: true };
      symbolKeyed[Symbol('unexpected')] = 1;
      assert.throws(() => validateOptions(symbolKeyed));
      const original = {enabled: true, limit: 0};
      const validated = validateOptions(original);
      assert.deepEqual(validated, original);
      assert.notEqual(validated, original);
      assert(Object.isFrozen(validated));
      const forbid = () => { throw new Error('unexpected host effect'); };
      const construct = createRuntime;
      assert.throws(() => construct({}), /enabled.*required/);
      assert.throws(() => construct({ enabled: 'yes' }), /enabled.*boolean/);
      assert.throws(() => construct({ enabled: true, stray: 1 }), /stray.*declared/);
      assert.throws(() => construct({ enabled: true, limit: Infinity }), /finite|JSON|number/);
      assert.throws(() => construct({ enabled: true, cwd: '.' }), /cwd.*declared/);
      assert.throws(() => construct({ enabled: true, get limit() { throw new Error('getter ran'); } }), /accessor|data propert/);
      const options = { enabled: true, limit: 4 };
      const runtime = construct(options);
      options.enabled = false;
      options.limit = 99;
      await runtime.init({ sessionId: 'fixture-session', playbookId: 'fixture', rootSessionId: 'fixture-session', depth: 0, cwd: ${JSON.stringify(root)},
        roleBindings: { coder: { playerId: 'fixture.coder', promptIdentity: 'Fixture Coder' } },
        ports: { callPlayer: forbid, callCaptain: forbid, callJudge: forbid, callPlaybook: forbid, emitStatus: async () => {}, emitTelemetry: async () => {} } });
      const saved = runtime.exportSnapshot();
      assert.equal(saved.machine.context.enabled, true);
      assert.equal(saved.machine.context.limit, 4);
      await runtime.dispose();
      assert.equal(_internal.composePlayerPrompt({ prompt: 'Perform <boss-intent>.', bossIntent: 'one\\ntwo <other>', result: {} }), 'Perform one\\ntwo <other>.');
      assert.deepEqual([..._internal.RESUMABLE_STATE_IDS], ['work']);
      assert.equal(Object.hasOwn(_internal, 'composeCaptainPrompt'), false);
      console.log(JSON.stringify(createRuntime.compat));
    `);
    expect(JSON.parse(observation)).toEqual({ artifactSchema: 4, runtimeAbi: 1 });
    writeFileSync(join(root, 'consumer.ts'), `import createRuntime, { type PlaybookRuntimeOptions } from './fixture.playbook.ts';
const options: PlaybookRuntimeOptions = { enabled: true, limit: 2 };
createRuntime(options);
// @ts-expect-error required option is typed
const missing: PlaybookRuntimeOptions = {};
void missing;
`);
    const checked = spawnSync(process.execPath, [join(packageRoot, 'node_modules/typescript/lib/tsc.js'), '--noEmit', '--allowImportingTsExtensions', '--allowJs', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--target', 'ES2022', '--strict', '--skipLibCheck', '--typeRoots', join(packageRoot, 'node_modules/@types'), join(root, 'consumer.ts')], { cwd: root, encoding: 'utf8' });
    expect(checked.status, checked.stderr + checked.stdout).toBe(0);
  });

  it('renders quoted relays literally and preserves the installed continuation contract', () => {
    const mappings = { 'task-text': 'payload', 'empty-block': 'emptyValue', 'second-field': 'nextValue' };
    const result = emit({ ...descriptor(), profile: 'flat-quoted-relays', placeholderFields: mappings });
    expect(result.status, result.stderr).toBe(0);
    const dollar = '$& $$ $' + String.fromCharCode(96) + " $'";
    const cases = [
      { prompt: 'Lead <run-id>.\n> <task-text>\nBetween\n> <empty-block>\n> <second-field>\nIR <#>; <missing>.', fields: { runId: 'R', payload: `first\n\nsecond <run-id> ${dollar}`, emptyValue: '', nextValue: '$&\nlast', irNumber: '042', missing: 7 }, expected: `Lead R.\n> first\n\n> second <run-id> ${dollar}\nBetween\n> $&\n> last\nIR 042; <missing>.` },
      ...[['> <empty-block>\nNext', 'Next'], ['Before\n> <empty-block>\nNext', 'Before\nNext'], ['Before\n> <empty-block>', 'Before\n'], ['> <empty-block>', '']].map(([prompt, expected]) => ({ prompt, fields: { emptyValue: '' }, expected })),
      { prompt: 'Header\r\n> <task-text>\r\nEnd', fields: { payload: 'one\r\n\r\ntwo\r\n' }, expected: 'Header\r\n> one\r\n\r\n> two\r\n\r\nEnd' },
      { prompt: '> <unknown>\n> <task-text>\nEnd', fields: { payload: 7 }, expected: '> <unknown>\n> <task-text>\nEnd' },
    ];
    execute(`
      import assert from 'node:assert/strict';
      import { _internal } from ${JSON.stringify(pathToFileURL(out).href)};
      import * as engine from '@sublang/playbook/xstate-runtime';
      const input = (prompt, fields = {}) => ({ stateId: 'work', sourceItem: 'FIXTURE-2', role: 'coder', prompt, result: { done: 'Done.' }, ...fields });
      for (const { prompt, fields, expected } of ${JSON.stringify(cases)}) {
        const value = input(prompt, fields);
        const before = structuredClone(value);
        assert.equal(_internal.composePlayerPrompt(value, () => { throw new Error('invented identity lookup'); }), expected);
        assert.deepEqual(value, before);
      }
      const value = input('> <task-text>', {
        payload: 'one\\ntwo <task-text> $&',
        pendingBossQuestion: { questionId: 'work', resumeStateId: 'work', sourceItem: 'FIXTURE-2', asker: { kind: 'role', roleId: 'coder' }, question: 'Use <task-text>?' },
        bossReply: 'Keep <task-text> and $&.',
      });
      const mapping = ${JSON.stringify(mappings)};
      const before = structuredClone(value);
      for (const resuming of [false, true]) {
        const prefix = engine.defaultComposePlayerPrompt({ ...value, prompt: '' }, mapping, resuming);
        assert(prefix.endsWith('\\n\\n'));
        assert.equal(_internal.composePlayerPrompt(value, undefined, resuming), prefix + '> one\\n> two <task-text> $&');
        assert.deepEqual(value, before);
      }
      if (typeof engine.composePlayerContinuation === 'function') {
        assert(_internal.composePlayerPrompt(value, undefined, false).includes('Your previous question:'));
        assert(!_internal.composePlayerPrompt(value, undefined, true).includes('Your previous question:'));
      }
    `);
  });

  it('validates an absent optional-only slice without runtime construction (compiler-entry-options-4)', () => {
    const value = descriptor();
    value.options.enabled.required = false;
    expect(emit(value).status).toBe(0);
    execute(`
      import assert from 'node:assert/strict';
      import { validateOptions } from ${JSON.stringify(pathToFileURL(out).href)};
      assert.deepEqual(validateOptions(undefined), {});
      assert(Object.isFrozen(validateOptions(undefined)));
      assert.throws(() => validateOptions(null));
    `);
  });

  it.each([0, 7])('routes an emitted script-only workflow by exit status %i through the real shared engine', (exitStatus) => {
    writeFileSync(fsm, fixture(false).replace("materialized.txt'", `materialized.txt; exit ${exitStatus}'`));
    const result = emit(descriptor(false));
    expect(result.status, result.stderr).toBe(0);
    execute(`
      import assert from 'node:assert/strict';
      import createRuntime, { _internal } from ${JSON.stringify(pathToFileURL(out).href)};
      const forbid = () => { throw new Error('unexpected host boundary'); };
      const scriptEvents = [];
      const runtime = createRuntime({ enabled: true });
      await runtime.init({ sessionId: 'fixture-session', playbookId: 'fixture', rootSessionId: 'fixture-session', depth: 0, cwd: ${JSON.stringify(root)},
        ports: { callPlayer: forbid, callCaptain: forbid, callJudge: forbid, callPlaybook: forbid, emitStatus: () => {}, emitTelemetry: ({ topic, payload }) => { if (topic === 'playbook.script') scriptEvents.push(payload); } } });
      const result = await runtime.handleBossInput({ text: 'run script', signal: new AbortController().signal });
      assert.equal(result.outcome, ${JSON.stringify(exitStatus === 0 ? 'terminal' : 'failed')});
      assert.equal(result.state.stateId, ${JSON.stringify(exitStatus === 0 ? 'done' : 'failed')});
      if (${exitStatus} === 0) assert.equal(result.terminal.kind, 'success');
      assert.deepEqual(scriptEvents.map(({ exitStatus }) => exitStatus), [${exitStatus}]);
      assert.equal(Object.hasOwn(_internal, 'composePlayerPrompt'), false);
      await runtime.dispose();
    `);
    expect(readFileSync(join(root, 'materialized.txt'), 'utf8')).toBe('materialized');
  });

  it.each([false, true])('respects entry guard ordering with a genuine required option (fixed=%s)', (fixed) => {
    const guard = fixed
      ? "({ event }) => typeof event.bossIntent === 'string' && event.bossIntent.trim() !== ''"
      : "({ context }) => typeof context.bossIntent === 'string' && context.bossIntent.trim() !== ''";
    writeFileSync(fsm, fixture(false).replace(
      "BOSS_TASK: { target: 'setup',",
      `BOSS_TASK: { guard: ${guard}, target: 'setup',`,
    ).replace("id: 'fixture', initial: 'ready',", "id: 'fixture', initial: 'ready', output: ({ context }) => ({ bossIntent: context.bossIntent }),"));
    const emitted = emit(descriptor(false));
    expect(emitted.status, emitted.stderr).toBe(0);
    execute(`
      import assert from 'node:assert/strict';
      import createRuntime, { validateOptions } from ${JSON.stringify(pathToFileURL(out).href)};
      assert.throws(() => validateOptions({}), /enabled.*required/);
      assert.deepEqual(validateOptions({ enabled: true }), { enabled: true });
      const forbid = () => { throw new Error('unexpected host boundary'); };
      const runtime = createRuntime({ enabled: true });
      await runtime.init({ sessionId: 'fixture-session', playbookId: 'fixture', rootSessionId: 'fixture-session', depth: 0, cwd: ${JSON.stringify(root)},
        ports: { callPlayer: forbid, callCaptain: forbid, callJudge: forbid, callPlaybook: forbid, emitStatus: () => {}, emitTelemetry: () => {} } });
      assert.equal(runtime.exportSnapshot().machine.context.bossIntent, '');
      const text = 'Caller task with <tokens>, $& and 中文';
      const result = await runtime.handleBossInput({ text, signal: new AbortController().signal });
      if (${fixed}) {
        assert.equal(result.outcome, 'terminal');
        assert.equal(result.terminal.kind, 'success');
        assert.equal(result.output.bossIntent, text);
      } else {
        assert.notEqual(result.outcome, 'terminal');
        assert.equal(runtime.exportSnapshot().machine.context.bossIntent, '');
      }
      await runtime.dispose();
    `);
  });

  it('loads native TypeScript FSMs without evaluating invocation input', () => {
    fsm = join(root, 'native.fsm.ts');
    writeFileSync(fsm, fixture().replace("input: ({ context }) => ({ stateId: 'work'", "input: ({ context }) => { throw new Error('invocation input was evaluated'); return ({ stateId: 'work'")
      .replace("needsBossReply: 'Output shall include question.' } }), onDone", "needsBossReply: 'Output shall include question.' } }); }, onDone") + '\nexport const typed: number = 1;\n');
    const result = emit();
    if (!(process.features as { typescript?: unknown }).typescript) {
      expect(result.status, result.stderr).toBe(2);
      expect(JSON.parse(result.stderr).message).toContain('native type stripping');
      return;
    }
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('./native.fsm.ts');
  });

  it('preserves the target when native TypeScript loading is disabled', () => {
    fsm = join(root, 'native.fsm.ts');
    writeFileSync(fsm, fixture());
    writeFileSync(out, 'existing target\n');
    const flags = (process.features as { typescript?: unknown }).typescript ? ['--no-experimental-strip-types'] : [];
    const result = spawnSync(process.execPath, [...flags, cli, '--fsm', fsm, '--out', out], { cwd: root, input: JSON.stringify(descriptor()), encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(2);
    expect(JSON.parse(result.stderr).message).toContain('native type stripping');
    expect(readFileSync(out, 'utf8')).toBe('existing target\n');
  });

  it('emits a declared .js FSM specifier from a TypeScript FSM and rejects one naming another sibling', () => {
    if (!(process.features as { typescript?: unknown }).typescript) return;
    fsm = join(root, 'native.fsm.ts');
    writeFileSync(fsm, fixture());
    // Inside a package that ships JavaScript siblings, the module must import
    // the build's `.js` file, which does not exist at link time.
    const accepted = emit({ ...descriptor(), fsmSpecifier: './native.fsm.js' });
    expect(accepted.status, accepted.stderr).toBe(0);
    const emitted = readFileSync(out, 'utf8');
    expect(emitted).toContain('import { fixtureMachine as machine } from "./native.fsm.js";');
    expect(emitted).not.toContain('native.fsm.ts');
    for (const wrong of ['./other.fsm.js', './nested/native.fsm.js', './native.fsm.ts', 'native.fsm.js']) {
      writeFileSync(out, 'existing target\n');
      const result = emit({ ...descriptor(), fsmSpecifier: wrong });
      expect(result.status, `${wrong}: ${result.stderr}`).toBe(1);
      expect(JSON.parse(result.stderr).status).toBe('error');
      expect(readFileSync(out, 'utf8')).toBe('existing target\n');
    }
  });

  it.each(['flat-defaults', 'flat-quoted-relays', 'flat-labelled-relays'])('emits a compiled root parallel state under %s and runs it as one group on the shared engine', (profile) => {
    const source = parallelFixture();
    writeFileSync(fsm, source);
    const result = emit(parallelDescriptor(profile));
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(fsm, 'utf8')).toBe(source);
    const generated = readFileSync(out, 'utf8');
    // Region working leaves are role states under their stable ids, not their
    // shared local key; the FSM's concurrent roles are left to the engine.
    for (const [stateId, role] of [['askCoder', 'coder'], ['askReviewer', 'reviewer']]) {
      expect(generated).toContain(`"${stateId}": {\n      "role": "${role}",\n      "label": "Exact ${stateId} description."\n    }`);
    }
    expect(generated).not.toContain('"working"');
    expect(generated).not.toContain('concurrentRoleSets');
    execute(`
      import assert from 'node:assert/strict';
      import createRuntime, { _internal } from ${JSON.stringify(pathToFileURL(out).href)};
      assert.deepEqual([..._internal.RESUMABLE_STATE_IDS], ['askCoder', 'askReviewer']);
      const forbid = () => { throw new Error('unexpected host effect'); };
      const called = [];
      const runtime = createRuntime({});
      await runtime.init({ sessionId: 'fixture-session', playbookId: 'fixture', rootSessionId: 'fixture-session', depth: 0, cwd: ${JSON.stringify(root)},
        roleBindings: { coder: { playerId: 'fixture.coder', promptIdentity: 'Fixture Coder' }, reviewer: { playerId: 'fixture.reviewer', promptIdentity: 'Fixture Reviewer' } },
        ports: { callPlayer: async (role) => { called.push(role); return { status: 'ok', finalText: role + ' proposal' }; },
          callCaptain: forbid, callJudge: async () => '{"guard":"proposed"}', callPlaybook: forbid, emitStatus: async () => {}, emitTelemetry: async () => {} } });
      assert.equal(runtime.exportSnapshot().machine.value, 'ready');
      const run = await runtime.handleBossInput({ text: 'Pick a design.', signal: new AbortController().signal });
      assert.equal(run.outcome, 'terminal');
      assert.deepEqual(called.sort(), ['coder', 'reviewer']);
      await runtime.dispose();
    `);
  });

  it('emits a nested call under flat-labelled-relays and runs it, suspended and resumed, on the shared engine', () => {
    writeFileSync(fsm, nestedFixture());
    const result = emit({
      ...descriptor(), profile: 'flat-labelled-relays', options: {}, inputMapping: {},
      outcomeAuthority: { governedPlayerStates: { work: { planned: { fields: { plan: 'presentation' } } } } },
      verbatimPayloadFields: ['plan'], resumableStateIds: [],
      playerInputExport: 'PlayerInput', omitEmptyRelayLines: [], identityPlaceholders: {},
    });
    expect(result.status, result.stderr).toBe(0);
    execute(`
      import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs';
      import createRuntime from ${JSON.stringify(pathToFileURL(out).href)};
      const forbid = () => { throw new Error('unexpected host effect'); };
      const sessionId = '89000000-0000-4000-8000-000000000001', childSessionId = '89000000-0000-4000-8000-000000000002';
      const signal = new AbortController().signal;
      const prompts = [], calls = [];
      const runtime = createRuntime({});
      await runtime.init({ sessionId, playbookId: 'fixture', rootSessionId: sessionId, depth: 0, cwd: ${JSON.stringify(root)},
        roleBindings: { coder: { playerId: 'fixture.coder', promptIdentity: 'Fixture Coder' } },
        ports: { callPlayer: async (_role, prompt) => { prompts.push(prompt); return { status: 'ok', finalText: 'Use <verdict>.' }; },
          callCaptain: forbid, callJudge: async () => '{"guard":"planned"}',
          callPlaybook: async (request) => { calls.push(request); return { state: 'suspended', childSessionId }; },
          emitStatus: async () => {}, emitTelemetry: async () => {} } });
      const suspended = await runtime.handleBossInput({ text: 'one\\ntwo', signal });
      assert.equal(suspended.outcome, 'suspended');
      assert(prompts[0].endsWith('> Request: one\\n> two'), prompts[0]);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].playbookId, 'assessor');
      assert.equal(calls[0].text, 'Assess this plan:\\n> Use <verdict>.');
      const verdict = "it's \$(touch ran)";
      const run = await runtime.resumePlaybookCall({ callId: calls[0].callId, signal, result: {
        status: 'ok', playbookId: 'assessor', childSessionId, output: { verdict },
        terminal: { stateId: 'finished', kind: 'success', description: 'Assessed.' },
      } });
      assert.equal(run.outcome, 'terminal');
      assert.equal(run.state.stateId, 'done');
      assert.deepEqual(run.output, { verdict });
      assert.equal(readFileSync('verdict.txt', 'utf8'), verdict);
      await runtime.dispose();
    `);
  });

  it.each(['wait', 'region'])('refuses a malformed parallel state (missing %s) through factory preflight', (mode) => {
    const source = mode === 'wait'
      ? parallelFixture().replace("  waiting: { id: waiting, tags: ['playbook.parked'], meta: meta(waiting), on: { BOSS_REPLY: { target: 'working' } } },\n", '')
      : parallelFixture().replace("      reviewer: region('reviewer', 'askReviewer', 'waitReviewer', 'reviewerComplete'),\n", '');
    expect(source).not.toBe(parallelFixture());
    writeFileSync(fsm, source);
    writeFileSync(out, 'existing target\n');
    const value = parallelDescriptor('flat-defaults');
    if (mode === 'region') {
      delete value.outcomeAuthority.governedPlayerStates.askReviewer;
      value.resumableStateIds = ['askCoder'];
    }
    const result = emit(value);
    expect(result.status, result.stderr).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ status: 'error', message: expect.stringContaining('is not the compiled parallel shape') });
    expect(readFileSync(out, 'utf8')).toBe('existing target\n');
    expect(readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it.each(['profile', 'parallel machine root', 'compound', 'captain', 'playbook', 'option'])('refuses unsupported %s and preserves the target', (mode) => {
    const value = descriptor();
    if (mode === 'profile') value.profile = 'custom-strategies';
    if (mode === 'parallel machine root') writeFileSync(fsm, fixture().replace("id: 'fixture', initial:", "id: 'fixture', type: 'parallel', initial:"));
    if (mode === 'compound') writeFileSync(fsm, fixture().replace("failed: { id: 'failed',", "failed: { id: 'failed', initial: 'child', states: { child: {} },"));
    if (mode === 'captain' || mode === 'playbook') writeFileSync(fsm, fixture(true, mode));
    if (mode === 'option') value.options.enabled.type = 'object';
    writeFileSync(out, 'existing target\n');
    const result = emit(value);
    expect(result.status, result.stderr).toBe(2);
    expect(JSON.parse(result.stderr).status).toBe('unsupported');
    expect(readFileSync(out, 'utf8')).toBe('existing target\n');
    expect(readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it.each(['unknown', 'authority', 'final', 'options'])('refuses invalid %s before replacing a target', (mode) => {
    const value = descriptor();
    if (mode === 'unknown') value.hiddenStrategy = {};
    if (mode === 'authority') value.outcomeAuthority.governedPlayerStates = {};
    if (mode === 'final') value.unfinishedFinalStateIds = ['ready'];
    if (mode === 'options') value.options.enabled.required = 'true';
    writeFileSync(out, 'existing target\n');
    const result = emit(value);
    expect(result.status, result.stderr).toBe(1);
    expect(JSON.parse(result.stderr).status).toBe('error');
    expect(readFileSync(out, 'utf8')).toBe('existing target\n');
    expect(readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('refuses a repository declaration before replacing a target', () => {
    writeFileSync(out, 'existing target\n');
    const refusal = (change: (outcomes: Record<string, any>) => void) => {
      const value = descriptor();
      change(value.outcomeAuthority.governedPlayerStates.work);
      const result = emit(value);
      expect(result.status, result.stderr).toBe(1);
      return JSON.parse(result.stderr);
    };
    expect(refusal((outcomes) => { outcomes.done.repositoryDisposition = 'one-descendant-commit'; })).toEqual({
      status: 'error', message: 'outcomeAuthority.work.done.repositoryDisposition is not declared',
    });
    for (const authority of ['effect', 'runtime']) {
      expect(refusal((outcomes) => { outcomes.done.fields.latestCommit = authority; })).toEqual({
        status: 'error', message: 'outcomeAuthority.work.done has an unknown field authority',
      });
    }
    expect(readFileSync(out, 'utf8')).toBe('existing target\n');
  });

  it('refuses an engine that does not list the emitted schema', () => {
    expect(() => materializeLink({
      machine: {}, descriptor: descriptor(), fsmSpecifier: './fixture.fsm.js',
      engine: { ...engine, SUPPORTED_ARTIFACT_SCHEMAS: [3, 5] },
    })).toThrow('installed shared engine does not declare schema 4 and a literal ABI');
  });

  it('refuses retired descriptor members before replacing a target', () => {
    const value = descriptor();
    const outcomes = value.outcomeAuthority.governedPlayerStates.work;
    writeFileSync(out, 'existing target\n');

    const nestedEntry = emit({ ...value, nestedEntryEvent: { type: 'FROM_CALL', textField: 'rawText' } });
    expect(nestedEntry.status, nestedEntry.stderr).toBe(1);
    expect(JSON.parse(nestedEntry.stderr)).toMatchObject({ status: 'error', message: 'descriptor.nestedEntryEvent is not declared' });

    outcomes.done.runtimeFieldSources = {};
    const fieldSources = emit(value);
    expect(fieldSources.status, fieldSources.stderr).toBe(1);
    expect(JSON.parse(fieldSources.stderr)).toMatchObject({ status: 'error', message: 'outcomeAuthority.work.done.runtimeFieldSources is not declared' });
    expect(readFileSync(out, 'utf8')).toBe('existing target\n');
    expect(readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('refuses the retired confirmation CLI modes before replacing a target', () => {
    const gears = join(root, 'fixture.gears.md');
    writeFileSync(gears, '# fixture\n');
    writeFileSync(out, 'existing target\n');
    for (const args of [
      ['--fsm', fsm, '--out', out, '--gears', gears],
      ['--verify-script-confirmations', '--fsm', fsm, '--gears', gears],
    ]) {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, input: JSON.stringify(descriptor()), encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({ status: 'error', message: expect.stringContaining('Usage:') });
      expect(readFileSync(out, 'utf8')).toBe('existing target\n');
    }
    expect(readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('cleans staging files when an output directory cannot be replaced', () => {
    mkdirSync(out);
    writeFileSync(join(out, 'preserved'), 'yes');
    const result = emit();
    expect(result.status, result.stderr).toBe(1);
    expect(readFileSync(join(out, 'preserved'), 'utf8')).toBe('yes');
    expect(readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });
});
