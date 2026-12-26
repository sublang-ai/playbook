// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import ts from 'typescript';

const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'playbook-labelled-materialization-'));
const engineRequire = createRequire(join(packageRoot, 'package.json'));
mkdirSync(join(root, 'node_modules/@sublang'), { recursive: true });
symlinkSync(packageRoot, join(root, 'node_modules/@sublang/playbook'), 'dir');
symlinkSync(dirname(engineRequire.resolve('xstate/package.json')), join(root, 'node_modules/xstate'), 'dir');
writeFileSync(join(root, 'package.json'), '{"type":"module"}');
afterAll(() => rmSync(root, { recursive: true, force: true }));

// Read only literal metadata from maintained modules. These are local integration
// fixtures; this extractor is neither shipped nor exposed to compiling agents.
function literal(node: ts.Node): any {
  if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties.map((property) => {
    if (!ts.isPropertyAssignment(property)) throw new Error('fixture metadata is not a literal property');
    const key = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) ? property.name.text : undefined;
    if (key === undefined) throw new Error('fixture metadata has a computed key');
    return [key, literal(property.initializer)];
  }));
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
  if (ts.isStringLiteral(node)) return node.text;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  throw new Error('fixture metadata is not JSON literal');
}
function fixture(name: 'code' | 'dev' | 'decide', specific: Record<string, unknown>) {
  const originalDir = join(packageRoot, `reference/${name}/playbooks/${name}/${name}.playbook`);
  const maintained = readFileSync(join(originalDir, `${name}.playbook.ts`), 'utf8');
  const module = ts.createSourceFile('fixture.ts', maintained, ts.ScriptTarget.Latest, true);
  const declaration = module.statements.flatMap((s) => ts.isVariableStatement(s) ? [...s.declarationList.declarations] : []).find((d) => d.name.getText(module) === 'runtimeSpec')!;
  const spec = (declaration.initializer as ts.SatisfiesExpression).expression as ts.ObjectLiteralExpression;
  // A materializer-emitted module carries its literal metadata in one spread
  // object literal with quoted keys; a hand-linked one names each member.
  const properties = spec.properties.flatMap((p) => ts.isSpreadAssignment(p) && ts.isObjectLiteralExpression(p.expression) ? [...p.expression.properties] : [p]);
  const nameOf = (p: ts.ObjectLiteralElementLike) => p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;
  const member = (key: string) => literal((properties.find((p) => nameOf(p) === key) as ts.PropertyAssignment).initializer);
  // The state and field names a module declares are its compile's own.
  const named = (constant: string) => literal((module.statements.flatMap((s) => ts.isVariableStatement(s) ? [...s.declarationList.declarations] : [])
    .find((d) => d.name.getText(module) === constant)!.initializer as ts.NewExpression).arguments![0]!);
  // Execute the compiled input on every supported Node version; its unchanged
  // TypeScript sibling supplies the erased player-input type to strict checks.
  const typedSource = readFileSync(join(originalDir, `${name}.fsm.ts`), 'utf8');
  writeFileSync(join(root, `${name}.fsm.ts`), typedSource);
  const fsm = join(root, `${name}.fsm.js`);
  const source = ts.transpileModule(typedSource, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  writeFileSync(fsm, source);
  const output = join(root, `${name}.playbook.ts`);
  const descriptor: Record<string, any> = {
    schema: 'sublang.playbook.link.v1', profile: 'flat-labelled-relays', label: name.toUpperCase(),
    entryEvent: member('entryEvent'), bossEvents: member('bossEvents'), outcomeAuthority: member('outcomeAuthority'),
    placeholderFields: {}, transitionEventFields: member('transitionEventFields'),
    controlContextFields: member('controlContextFields'), playerInputExport: 'PlayerInput', fsmSpecifier: `./${name}.fsm.js`,
    resumableStateIds: named('RESUMABLE_STATE_IDS'), unfinishedFinalStateIds: named('UNFINISHED_FINAL_STATE_IDS'),
    verbatimPayloadFields: named('VERBATIM_PAYLOAD_FIELDS'),
    ...specific,
  };
  const emit = (value = descriptor) => spawnSync(process.execPath, [join(packageRoot, 'slc/materialize-link.mjs'), '--fsm', fsm, '--out', output], { cwd: root, input: JSON.stringify(value), encoding: 'utf8' });
  return { maintained, fsm, source, output, descriptor, emit };
}
const runResults = { options: { runResults: { type: 'string', required: false } }, inputMapping: { runResults: 'runResults' } };
const code = fixture('code', {
  machineExport: 'codeMachine', ...runResults,
  omitEmptyRelayLines: ['> Run results: <run-results>'], identityPlaceholders: { 'coder-llm': 'coder' },
});
const dev = fixture('dev', {
  machineExport: 'devMachine',
  options: { developmentRequest: { type: 'string', required: false }, ...runResults.options },
  inputMapping: { developmentRequest: 'developmentRequest', ...runResults.inputMapping },
  omitEmptyRelayLines: ['> Prior discussion: <discussion-context>', '> Run results: <run-results>'], identityPlaceholders: {},
});
// DECIDE's FSM carries a root parallel group of the compiled shape; its region
// working leaves are role states and resume through their own wait leaves.
const decide = fixture('decide', {
  machineExport: 'decideMachine', options: {}, inputMapping: {},
  omitEmptyRelayLines: [],
  identityPlaceholders: { 'coder-llm': 'coder', 'reviewer-llm': 'reviewer' },
});

// The opening comments name the licence and the compile, not the module.
const linked = (text: string) => text.replace(/^(?:\/\/.*\n)+/, '');

// The emitted module is the maintained one, whose own suites drive its nested
// calls and parallel proposals.
it.each([['code', code], ['dev', dev], ['decide', decide]] as const)('emits the maintained %s module from its unchanged machine and strictly checks it', (_name, value) => {
  const emitted = value.emit();
  expect(emitted.status, emitted.stderr).toBe(0);
  expect(linked(readFileSync(value.output, 'utf8'))).toBe(linked(value.maintained));
  expect(readFileSync(value.fsm, 'utf8')).toBe(value.source);
  const checked = spawnSync(process.execPath, [engineRequire.resolve('typescript/lib/tsc.js'), '--noEmit', '--allowImportingTsExtensions', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--target', 'ES2022', '--strict', '--skipLibCheck', '--typeRoots', join(packageRoot, 'node_modules/@types'), value.output], { cwd: root, encoding: 'utf8' });
  expect(checked.status, checked.stdout + checked.stderr).toBe(0);
});

it('renders labelled strings and identities literally through the actual emitted canonical seam', () => {
  const result = code.emit();
  expect(result.status, result.stderr).toBe(0);
  const compiled = join(root, 'code.playbook.js');
  writeFileSync(compiled, ts.transpileModule(readFileSync(code.output, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText);
  const probe = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { _internal } from ${JSON.stringify(pathToFileURL(compiled).href)};
    const value = { stateId: 'firstPhase', sourceItem: 'code-1', role: 'coder', result: {},
      prompt: '> Original request: <caller-input>\\r\\n> Run results: <run-results>\\r\\n> Other: <empty>\\r\\nCoder is <coder-llm>; missing <missing>.',
      callerInput: 'one\\r\\n\\r\\ntwo <coder-llm> $&', runResults: '', empty: '',
      pendingBossQuestion: { questionId: 'q', resumeStateId: 'firstPhase', sourceItem: 'code-1', asker: { kind: 'role', roleId: 'coder' }, question: 'Original question?' }, bossReply: 'Exact reply $&',
    };
    const original = structuredClone(value), identities = [];
    const identity = role => { identities.push(role); return 'Actual bound model'; };
    const body = '> Original request: one\\r\\n> \\r\\n> two <coder-llm> $&\\r\\n> Other: \\r\\nCoder is Actual bound model; missing <missing>.';
    for (const resumed of [undefined, false, true]) {
      const actual = _internal.composePlayerPrompt(value, identity, resumed);
      assert(actual.endsWith(body));
      assert.equal(actual.includes('Your previous question:'), resumed !== true);
      assert(actual.includes('Boss reply:\\nExact reply $&'));
      assert.deepEqual(value, original);
    }
    assert.deepEqual(identities, ['coder', 'coder', 'coder']);
    assert.equal(_internal.composePlayerPrompt({ stateId: 'firstPhase', sourceItem: 'code-1', role: 'coder', result: {}, prompt: 'Value: <toString>', toString: 'literal value' }, identity), 'Value: literal value');
    const missing = { ...value, runResults: undefined };
    assert(_internal.composePlayerPrompt(missing, identity).includes('> Run results: <run-results>'));
  `], { cwd: root, encoding: 'utf8' });
  expect(probe.status, probe.stderr + probe.stdout).toBe(0);
});

it('refuses unsupported strategies and metadata without replacing an accepted target', () => {
  const accepted = code.emit();
  expect(accepted.status, accepted.stderr).toBe(0);
  const bytes = readFileSync(code.output, 'utf8');
  const cases = [
    { ...code.descriptor, identityPlaceholders: { 'coder-llm': 'invented' } },
    { ...code.descriptor, placeholderFields: { 'coder-llm': 'model' } },
    { ...code.descriptor, omitEmptyRelayLines: ['> Model: <coder-llm>'] },
    { ...code.descriptor, omitEmptyRelayLines: ['> Context: <caller-input> and <run-results>'] },
    { ...code.descriptor, omitEmptyRelayLines: ['> Run results: <run-results>', '> Run results: <run-results>'] },
    { ...code.descriptor, profile: 'flat-quoted-relays' },
  ];
  for (const descriptor of cases) {
    const result = code.emit(descriptor);
    expect(result.status).not.toBe(0);
    expect(readFileSync(code.output, 'utf8')).toBe(bytes);
    expect(readFileSync(code.fsm, 'utf8')).toBe(code.source);
  }
  const legacy: Record<string, any> = { ...code.descriptor, profile: 'flat-defaults' };
  for (const key of ['identityPlaceholders', 'omitEmptyRelayLines', 'playerInputExport']) delete legacy[key];
  expect(code.emit(legacy).status).toBe(2); // Nested actors remain outside legacy profiles.
  const badType = code.emit({ ...code.descriptor, playerInputExport: 'DoesNotExist' });
  expect(badType.status, badType.stderr).toBe(0); // Erased exports require the independent type check.
  const checked = spawnSync(process.execPath, [engineRequire.resolve('typescript/lib/tsc.js'), '--noEmit', '--allowImportingTsExtensions', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--target', 'ES2022', '--strict', '--skipLibCheck', '--typeRoots', join(packageRoot, 'node_modules/@types'), code.output], { cwd: root, encoding: 'utf8' });
  expect(checked.status).not.toBe(0);
  expect(checked.stdout).toContain('DoesNotExist');
});
