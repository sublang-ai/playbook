#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Optional compiler tool, not an interpreter. The complete link.md contract
// and emitted conformance checks still govern every generated artifact.
import { createRequire } from 'node:module';
import { lstat, open, readFile, realpath, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, extname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Compile-time source only; emitted modules depend only on the shared engine.
function quotedPlayerSource(placeholderFields, continuationMode) {
  return `function composePlayerPrompt(input: PlaybookPlayerInput, _identity?: unknown${continuationMode ? ', resuming = false' : ''}): string {
  const fields = input as unknown as Readonly<Record<string, unknown>>;
  const mapping: Readonly<Record<string, string>> = ${JSON.stringify(placeholderFields)};
  const body = input.prompt.replace(
    /^> <(#|[A-Za-z_$][A-Za-z0-9_$-]*)>(\\r?\\n|$)|<(#|[A-Za-z_$][A-Za-z0-9_$-]*)>/gm,
    (match: string, quoted: string | undefined, ending: string | undefined, inline: string | undefined): string => {
      const token = quoted ?? inline!;
      const field = mapping[token] ?? (token === '#' ? 'irNumber' : token.replace(/-([A-Za-z0-9])/g, (_match: string, next: string) => next.toUpperCase()));
      const value = fields[field];
      if (typeof value !== 'string') return match;
      if (quoted === undefined) return value;
      if (value === '') return '';
      return value.split(/(\\r?\\n)/).map((part, index) => index % 2 === 0 && part !== '' ? '> ' + part : part).join('') + (ending ?? '');
    },
  );
  // The shared composer supplies only the continuation prefix; rendered values
  // never reenter substitution and the original PlayerInput remains unchanged.
  return defaultComposePlayerPrompt({ ...input, prompt: '' }, mapping${continuationMode ? ', resuming' : ''}) + body;
}
`;
}

function labelledPlayerSource(descriptor) {
  return `function renderPlayerPrompt(input: SourcePlayerInput, promptIdentity: XStatePromptIdentity, resuming = false): string {
  const fields = input as unknown as Readonly<Record<string, unknown>>;
  const mapping: Readonly<Record<string, string>> = ${JSON.stringify(descriptor.placeholderFields)};
  const identities: Readonly<Record<string, string>> = ${JSON.stringify(descriptor.identityPlaceholders)};
  const omitted = new Set<string>(${JSON.stringify(descriptor.omitEmptyRelayLines)});
  const fieldFor = (token: string): string => Object.hasOwn(mapping, token) ? mapping[token]! : (token === '#' ? 'irNumber' : token.replace(/-([A-Za-z0-9_$])/g, (_match: string, next: string) => next.toUpperCase()));
  const parts = input.prompt.split(/(\\r?\\n)/);
  let body = '';
  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index]!;
    if (omitted.has(line)) {
      const token = /<(#|[A-Za-z_$][A-Za-z0-9_$-]*)>$/.exec(line)![1]!;
      if (fields[fieldFor(token)] === '') continue;
    }
    body += line.replace(/<(#|[A-Za-z_$][A-Za-z0-9_$-]*)>/g, (match: string, token: string): string => {
      const value = Object.hasOwn(identities, token) ? promptIdentity(identities[token]!) : fields[fieldFor(token)];
      if (typeof value !== 'string') return match;
      return line.startsWith('> ') ? value.replace(/\\r?\\n/g, (ending: string) => ending + '> ') : value;
    }) + (parts[index + 1] ?? '');
  }
  return composePlayerContinuation(input, body, resuming);
}
const composePlayerPrompt = (input: PlaybookPlayerInput, promptIdentity: XStatePromptIdentity, resuming?: boolean): string =>
  renderPlayerPrompt(input as SourcePlayerInput, promptIdentity, resuming);
`;
}

export class UnsupportedLinkProfile extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedLinkProfile';
  }
}

const SCHEMA = 'sublang.playbook.link.v1';
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED_KEYS = new Set(['__proto__', 'prototype', 'constructor', 'hostCapabilities']);
const DESCRIPTOR_KEYS = [
  'schema', 'profile', 'machineExport', 'label', 'options', 'inputMapping',
  'entryEvent', 'bossEvents', 'outcomeAuthority', 'placeholderFields',
  'transitionEventFields', 'verbatimPayloadFields', 'resumableStateIds',
  'unfinishedFinalStateIds', 'controlContextFields',
];
const OPTIONAL_KEYS = ['fsmSpecifier', 'nestedEntryEvent'];
const JS_SPECIFIER = /^\.\.?\/.+\.js$/;
const LABELLED_KEYS = ['playerInputExport', 'omitEmptyRelayLines', 'identityPlaceholders'];
const TOKEN = /^(#|[A-Za-z_$][A-Za-z0-9_$-]*)$/;
const CONTRACT_TYPES = [
  'PlayerResult', 'PlayerCallOptions', 'PlayerSessionStore', 'CaptainResult',
  'CaptainCallOptions', 'JsonValue', 'NormalizedError', 'PlaybookCallRequest',
  'PlaybookCallResult', 'PlaybookCallStart', 'PlaybookStateValue', 'PlaybookState',
  'PlaybookPendingCall', 'PlaybookRunResult', 'PlaybookRuntime',
  'PlaybookRuntimeFactory', 'PlaybookRuntimeSnapshot', 'PlaybookSession',
  'PlaybookPorts', 'PlaybookTraceEvent', 'PlaybookTraceType',
  'PlaybookControlReceipt', 'PlaybookControlView',
];

const CONFIRMATION_FIELDS = ['sourceReviewId', 'evaluatedRevision', 'pullRequestUrl', 'publishedHead'];
const CONFIRMATION_MARKER = /\x60confirmOnZero(?=\s*[:={])/g;
const CONFIRMATION = new RegExp(
  "\x60confirmOnZero: \\{kind: 'pr-recorded', " +
  CONFIRMATION_FIELDS.map((field) => `${field}: <([A-Za-z_$][A-Za-z0-9_$-]*)>`).join(', ') + '\\}\\x60',
);
const SHELL_QUOTE_ESCAPE = "'\\''";

function requireConfirmation(condition, where, message) {
  if (!condition) throw new TypeError(`confirmOnZero ${where}: ${message}`);
}

function confirmationAnnotation(text, where) {
  const count = [...text.matchAll(CONFIRMATION_MARKER)].length;
  if (count === 0) return undefined;
  const match = CONFIRMATION.exec(text);
  requireConfirmation(count === 1 && match && new Set(match.slice(1)).size === CONFIRMATION_FIELDS.length,
    where, 'expected one canonical pr-recorded annotation with four distinct bindings');
  return Object.fromEntries(CONFIRMATION_FIELDS.map((field, index) => [field, match[index + 1]]));
}

function gearsConfirmations(gears) {
  const requirements = [];
  const scripts = new Map();
  const items = gears?.replaceAll('\r\n', '\n').split(/^(#{1,3}[ \t]+[^\n]*)$/m) ?? [];
  requireConfirmation(![...(items.shift() ?? '').matchAll(CONFIRMATION_MARKER)].length,
    'in GEARS', 'annotation must belong to an item');
  for (let index = 0; index < items.length; index += 2) {
    const heading = items[index].trimEnd();
    const where = `under ${heading} in GEARS`;
    const annotation = confirmationAnnotation(items[index + 1], where);
    if (!annotation) continue;
    const id = /^### ([a-z][a-z0-9-]*-\d+)$/.exec(heading)?.[1];
    requireConfirmation(id, where, 'annotation must belong to an item');
    const [statement, ...lines] = items[index + 1].trim().split('\n');
    if (!/\bCaptain shall run:\s*$/.test(statement)) {
      const citations = [...items[index + 1].matchAll(/\[\[([A-Za-z][\w-]*-\d+)\]\(#\1\)\]/gi)]
        .map(([, citation]) => citation.toLowerCase());
      requireConfirmation(citations.length > 0 && !lines.some((line) => /^(?:Results:|>)/.test(line)),
      where, 'expected a requirement citing the recording action');
      requirements.push({ id, citations, annotation });
      continue;
    }
    const label = lines.indexOf('Results:');
    const command = lines.slice(0, label).filter((line) => line.trim());
    const bullets = lines.slice(label + 1).filter((line) => line.trim())
      .map((line) => /^- `([A-Za-z_$][\w$]*)`: (.+)$/.exec(line));
    requireConfirmation(label > 0 && command.length && command.every((line) => line.startsWith('>')) &&
      bullets.length === 2 && bullets.every(Boolean) && bullets[0][1] !== bullets[1][1] &&
      confirmationAnnotation(bullets[0][2], where) && !scripts.has(id),
    where, 'expected exactly two script results with the annotation on the first');
    scripts.set(id, {
      annotation,
      command: command.map((line) => line.replace(/^> ?/, '').replace(/\\([<>])/g, '$1')).join('\n'),
      results: bullets.map(([, guard, description]) => [guard, description]),
    });
  }
  for (const [id, script] of scripts) {
    const declarations = requirements.filter(({ citations }) => citations.includes(id));
    requireConfirmation(declarations.length === 1 && CONFIRMATION_FIELDS.every((field) =>
      declarations[0].annotation[field] === script.annotation[field]),
      `in GEARS item ${id}`, 'zero-exit annotation disagrees with the recording requirement');
  }
  for (const { id, citations } of requirements) {
    requireConfirmation([...new Set(citations)].filter((citation) => scripts.has(citation)).length === 1,
      `in GEARS item ${id}`, 'expected one cited script with an annotated zero-exit result');
  }
  return scripts;
}

function astKey(node) {
  return node?.type === 'Identifier' ? node.name : node?.type === 'StringLiteral' ? node.value : undefined;
}

function astProperties(node, where) {
  requireConfirmation(node?.type === 'ObjectExpression', where, 'expected an inline object');
  const fields = new Map();
  for (const property of node.properties) {
    const key = astKey(property.key);
    requireConfirmation(property.type === 'ObjectProperty' && !property.computed &&
      key !== undefined && !fields.has(key), where, 'expected unique literal data properties');
    fields.set(key, property);
  }
  return fields;
}

function astLocal(statement, name) {
  if (statement?.type !== 'VariableDeclaration' || statement.kind !== 'const' ||
      statement.declarations.length !== 1 || statement.declarations[0].id.name !== name) return undefined;
  return statement.declarations[0].init;
}

function contextPath(expression) {
  if (expression?.type === 'TSNonNullExpression') return contextPath(expression.expression);
  if (expression?.type === 'Identifier' && expression.name === 'context') return [];
  if (expression?.type !== 'MemberExpression' || expression.computed) return undefined;
  const parent = contextPath(expression.object);
  return parent && [...parent, expression.property.name];
}

function rawToken(node) {
  if (node?.type === 'MemberExpression' && node.object.name === 'raw' &&
      node.computed && node.property.type === 'StringLiteral') return node.property.value;
  return undefined;
}

function isShellQuote(node) {
  if (node?.type !== 'ArrowFunctionExpression' || node.async ||
      node.params.length !== 1 || node.params[0].name !== 'value') return false;
  const { left, right, operator } = node.body;
  const call = left?.right;
  return operator === '+' && right?.value === "'" &&
    left?.operator === '+' && left.left?.value === "'" &&
    call?.type === 'CallExpression' && call.arguments.length === 2 &&
    call.callee.type === 'MemberExpression' && !call.callee.computed &&
    call.callee.object.name === 'value' && call.callee.property.name === 'replaceAll' &&
    call.arguments[0].value === "'" && call.arguments[1].value === SHELL_QUOTE_ESCAPE;
}

function walkAst(node, visit) {
  if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
  visit(node);
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach((value) => walkAst(value, visit));
    else walkAst(child, visit);
  }
}

function astMember(object, name) {
  if (object?.type !== 'ObjectExpression') return undefined;
  return object.properties.find((property) => property.type === 'ObjectProperty' &&
    !property.computed && astKey(property.key) === name)?.value;
}

function* stateInvocations(state, key, inParallel = false) {
  const invoke = astMember(state, 'invoke');
  if (invoke) {
    const playbookMeta = astMember(astMember(state, 'meta'), 'playbook');
    const stateId = inParallel ? astMember(playbookMeta, 'stateId')?.value ?? astMember(state, 'id')?.value : key;
    for (const invocation of invoke.type === 'ArrayExpression' ? invoke.elements : [invoke]) {
      yield { invocation, stateId };
    }
  }
  const children = astMember(state, 'states');
  if (children?.type === 'ObjectExpression') {
    const childInParallel = inParallel || astMember(state, 'type')?.value === 'parallel';
    for (const child of children.properties) {
      yield* stateInvocations(child.value, astKey(child.key), childInParallel);
    }
  }
}

async function confirmationParser(fsm) {
  try {
    return await import('@babel/parser');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    // A phase set may be copied outside the installed package. Resolve its
    // shipped parser using the same artifact package as the shared engine.
    const artifactRequire = createRequire(resolve(fsm));
    const engine = artifactRequire.resolve('@sublang/playbook/xstate-runtime');
    return createRequire(engine)('@babel/parser');
  }
}

/** Check emitted script bindings without evaluating a callback or running a command. */
export async function verifyScriptConfirmations(fsm, gears) {
  const source = await readFile(fsm, 'utf8');
  const scripts = gearsConfirmations(gears === undefined ? undefined : await readFile(gears, 'utf8'));
  if (!source.includes('confirmOnZero') && !scripts.size) return;
  const { parse } = await confirmationParser(fsm);
  const tree = parse(source, { sourceType: 'unambiguous', plugins: ['typescript'] });
  const claims = new Set();
  const declarations = new Set();
  const machines = [];
  walkAst(tree, (node) => {
    if ((node.type === 'ObjectProperty' || node.type === 'ObjectMethod') && astKey(node.key) === 'confirmOnZero') {
      declarations.add(node);
    } else if (node.type === 'StringLiteral' || node.type === 'TemplateElement') {
      if (confirmationAnnotation(typeof node.value === 'string' ? node.value : node.value.cooked ?? '', 'in FSM')) {
        declarations.add(node);
      }
    }
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
      !node.callee.computed && node.callee.property.name === 'createMachine') {
      machines.push(node.arguments[0]);
    }
  });
  if (!scripts.size && !declarations.size) return;
  requireConfirmation(gears !== undefined, 'in FSM', 'supply the optimized GEARS to verify the declaration');
  requireConfirmation(machines.length === 1 && machines[0]?.type === 'ObjectExpression',
    'in FSM', 'expected one inline machine configuration');
  for (const { invocation, stateId } of stateInvocations(machines[0])) {
    if (invocation?.type !== 'ObjectExpression') continue;
    const input = invocation.properties.find((property) => astKey(property.key) === 'input')?.value;
    let declared = false;
    walkAst(input, (node) => { if (declarations.has(node)) declared = true; });
    if (!declared) continue;
    const fields = astProperties(invocation, 'in FSM invocation');
    requireConfirmation(fields.get('src')?.value.value === 'script' && !input.async &&
      input.type === 'ArrowFunctionExpression' && input.body.type === 'BlockStatement',
    'in FSM invocation', 'expected an inline script input callback');
    const parameter = input.params[0];
    requireConfirmation(input.params.length === 1 && parameter.type === 'ObjectPattern' &&
      parameter.properties.length === 1 && parameter.properties[0].shorthand &&
      parameter.properties[0].value?.name === 'context',
    'in FSM invocation', 'expected the retained context binding');
    const [raw, quote, result] = input.body.body;
    requireConfirmation(input.body.body.length === 3 && result?.type === 'ReturnStatement' &&
      isShellQuote(astLocal(quote, 'quote')), 'in FSM invocation', 'expected raw values and the literal shell quoting helper');
    const values = astProperties(result.argument, 'in FSM script input');
    const sourceItem = values.get('sourceItem')?.value.value;
    const where = `in FSM item ${String(sourceItem)}`;
    const expected = typeof sourceItem === 'string' ? scripts.get(sourceItem.toLowerCase()) : undefined;
    requireConfirmation(expected, where, 'extra confirmation on an unannotated invocation');
    requireConfirmation(typeof stateId === 'string' && stateId === values.get('stateId')?.value.value,
      where, 'invocation stateId must equal its containing script state id');
    const pins = astProperties(astLocal(raw, 'raw'), where);
    const binding = astProperties(values.get('confirmOnZero')?.value, where);
    requireConfirmation(binding.size === CONFIRMATION_FIELDS.length + 1 && binding.get('kind')?.value.value === 'pr-recorded',
      where, 'expected the closed pr-recorded confirmation');
    const paths = new Map([...pins].map(([token, property]) => [token, contextPath(property.value)]));
    requireConfirmation([...paths.values()].every((path) => path?.length),
      where, 'raw values must be retained context properties');
    for (const field of CONFIRMATION_FIELDS) {
      const token = expected.annotation[field];
      requireConfirmation(rawToken(binding.get(field)?.value) === token && paths.has(token),
        where, `${field} must use the declared raw context binding <${token}>`);
    }
    const reportId = paths.get(expected.annotation.sourceReviewId);
    const reportRevision = paths.get(expected.annotation.evaluatedRevision);
    const report = reportId.slice(0, -1);
    requireConfirmation(report.length && reportId.at(-1) === 'sourceReviewId' &&
      reportRevision.at(-1) === 'evaluatedRevision' && report.join('.') === reportRevision.slice(0, -1).join('.'),
    where, 'review identity and revision must come from the same retained report');

    const command = values.get('command')?.value;
    requireConfirmation(command?.type === 'TemplateLiteral', where, 'expected the compiled command template');
    const tokens = command.expressions.map((expression) => {
      const token = expression.type === 'CallExpression' && expression.callee.name === 'quote' &&
        expression.arguments.length === 1 && rawToken(expression.arguments[0]);
      requireConfirmation(token && paths.has(token), where, 'command substitution must quote a raw context binding');
      return token;
    });
    const reportText = [...report, 'reviewerOutput'].join('.');
    requireConfirmation(tokens.includes(expected.annotation.pullRequestUrl) && tokens.includes(expected.annotation.publishedHead) &&
      tokens.some((token) => paths.get(token).join('.') === reportText),
    where, 'command must use the same URL, head and retained Reviewer text');
    const template = command.quasis.map(({ value }, index) =>
      value.cooked + (index < tokens.length ? `'<${tokens[index]}>'` : '')).join('');
    requireConfirmation(template === expected.command, where, 'command template or bindings disagree with GEARS');

    const results = [...astProperties(values.get('result')?.value, where)];
    requireConfirmation(results.length === 2 && expected.results.every(([key, description], index) =>
      results[index][0] === key && results[index][1].value.value === description),
    where, 'script results must preserve the annotated zero exit and unannotated nonzero exit');
    claims.add(results[0][1].value);
    claims.add(values.get('confirmOnZero'));
    scripts.delete(sourceItem.toLowerCase());
  }
  requireConfirmation(scripts.size === 0, 'in FSM', `missing declaration for ${[...scripts.keys()].join(', ')}`);
  requireConfirmation([...declarations].every((node) => claims.has(node)), 'in FSM',
    'misplaced or extra annotation or declaration');
}

function record(value, path, allowed, required = []) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError(`${path} must be a plain object`);
  }
  for (const key of Object.keys(value)) {
    if (RESERVED_KEYS.has(key) || (allowed && !allowed.includes(key))) {
      throw new TypeError(`${path}.${key} is not declared`);
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw new TypeError(`${path}.${key} is required`);
  }
  return value;
}

function nonempty(value, path) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${path} must be a nonempty string`);
  return value;
}

function strings(value, path, allowEmptyStrings = false) {
  if (!Array.isArray(value)) throw new TypeError(`${path} must be an array`);
  for (const item of value) {
    if (allowEmptyStrings) {
      if (typeof item !== 'string') throw new TypeError(`${path} values must be strings`);
    } else nonempty(item, path);
  }
  if (new Set(value).size !== value.length) throw new TypeError(`${path} must not repeat values`);
  return value;
}

function validateDescriptor(value, engine) {
  const descriptor = engine.snapshotJsonValue(value, 'link descriptor');
  const labelled = descriptor?.profile === 'flat-labelled-relays';
  const keys = labelled ? [...DESCRIPTOR_KEYS, ...LABELLED_KEYS] : DESCRIPTOR_KEYS;
  record(descriptor, 'descriptor', [...keys, ...OPTIONAL_KEYS], keys);
  if (descriptor.fsmSpecifier !== undefined && (typeof descriptor.fsmSpecifier !== 'string' || !JS_SPECIFIER.test(descriptor.fsmSpecifier))) {
    throw new TypeError('fsmSpecifier must be a relative runtime specifier ending in .js');
  }
  if (descriptor.schema !== SCHEMA) throw new TypeError(`descriptor.schema must equal ${SCHEMA}`);
  if (!['flat-defaults', 'flat-quoted-relays', 'flat-labelled-relays'].includes(descriptor.profile)) throw new UnsupportedLinkProfile('profile requires ordinary normative linking');
  if (labelled) {
    if (typeof engine.composePlayerContinuation !== 'function') throw new UnsupportedLinkProfile('labelled relays require the shared continuation API');
    if (typeof descriptor.playerInputExport !== 'string' || !IDENTIFIER.test(descriptor.playerInputExport)) throw new TypeError('playerInputExport must name the exported FSM player-input type');
    strings(descriptor.omitEmptyRelayLines, 'omitEmptyRelayLines');
    record(descriptor.identityPlaceholders, 'identityPlaceholders');
    for (const [token, role] of Object.entries(descriptor.identityPlaceholders)) {
      if (!TOKEN.test(token)) throw new TypeError('identityPlaceholders key must be a placeholder token');
      nonempty(role, `identityPlaceholders.${token}`);
    }
  }
  nonempty(descriptor.label, 'descriptor.label');
  if (typeof descriptor.machineExport !== 'string' || !IDENTIFIER.test(descriptor.machineExport)) {
    throw new TypeError('descriptor.machineExport must be an exported JavaScript identifier');
  }
  record(descriptor.options, 'descriptor.options');
  for (const [key, option] of Object.entries(descriptor.options)) {
    nonempty(key, 'option name');
    record(option, `options.${key}`, ['type', 'required'], ['type', 'required']);
    if (!['string', 'boolean', 'number'].includes(option.type)) {
      throw new UnsupportedLinkProfile(`options.${key} requires an unsupported option shape`);
    }
    if (typeof option.required !== 'boolean') throw new TypeError(`options.${key}.required must be boolean`);
  }
  record(descriptor.inputMapping, 'descriptor.inputMapping');
  for (const [key, option] of Object.entries(descriptor.inputMapping)) {
    nonempty(key, 'input field');
    nonempty(option, `inputMapping.${key}`);
    if (!Object.hasOwn(descriptor.options, option)) throw new TypeError(`inputMapping.${key} names undeclared option ${option}`);
  }
  for (const key of Object.keys(descriptor.options)) {
    if (key !== 'cwd' && !Object.values(descriptor.inputMapping).includes(key)) {
      throw new UnsupportedLinkProfile(`option ${key} needs a strategy outside the input-mapping profile`);
    }
  }
  if (descriptor.entryEvent !== null) {
    record(descriptor.entryEvent, 'entryEvent', ['type', 'textField', 'contextField'], ['type', 'textField']);
    for (const [key, value] of Object.entries(descriptor.entryEvent)) nonempty(value, `entryEvent.${key}`);
  }
  if (descriptor.nestedEntryEvent !== undefined) {
    record(descriptor.nestedEntryEvent, 'nestedEntryEvent', ['type', 'textField'], ['type', 'textField']);
    if (typeof engine.encodeReviewHandoff !== 'function' || typeof engine.decodeReviewHandoff !== 'function') {
      throw new UnsupportedLinkProfile('typed nested entry requires a handoff-capable shared engine');
    }
  }
  if (!Array.isArray(descriptor.bossEvents)) throw new TypeError('bossEvents must be an array');
  const eventTypes = new Set();
  for (const event of descriptor.bossEvents) {
    record(event, 'bossEvents entry', ['type', 'fields'], ['type']);
    nonempty(event.type, 'bossEvents.type');
    if (eventTypes.has(event.type)) throw new TypeError(`bossEvents repeats ${event.type}`);
    eventTypes.add(event.type);
    if (event.fields !== undefined) {
      record(event.fields, 'bossEvents.fields');
      for (const [key, field] of Object.entries(event.fields)) {
        nonempty(key, 'Boss event field');
        record(field, `bossEvents.fields.${key}`, ['source', 'required', 'values'], ['source']);
        if (!['judge', 'text'].includes(field.source)) throw new TypeError(`bossEvents.fields.${key}.source is invalid`);
        if (field.required !== undefined && typeof field.required !== 'boolean') throw new TypeError(`bossEvents.fields.${key}.required must be boolean`);
        if (field.values !== undefined) {
          strings(field.values, `bossEvents.fields.${key}.values`, true);
          if (!field.values.length) throw new TypeError(`bossEvents.fields.${key}.values must not be empty`);
        }
      }
    }
  }
  record(descriptor.outcomeAuthority, 'outcomeAuthority', ['governedPlayerStates'], ['governedPlayerStates']);
  record(descriptor.outcomeAuthority.governedPlayerStates, 'governedPlayerStates');
  for (const [state, outcomes] of Object.entries(descriptor.outcomeAuthority.governedPlayerStates)) {
    record(outcomes, `outcomeAuthority.${state}`);
    for (const [outcome, declaration] of Object.entries(outcomes)) {
      nonempty(outcome, 'outcome');
      const path = `outcomeAuthority.${state}.${outcome}`;
      const required = ['fields', 'repositoryDisposition'];
      record(declaration, path, [...required, 'runtimeFieldSources'], required);
      record(declaration.fields, `${path}.fields`);
      for (const authority of Object.values(declaration.fields)) {
        if (!['presentation', 'semantic', 'effect', 'runtime'].includes(authority)) throw new TypeError(`${path} has an unknown field authority`);
      }
      if (!['unchanged', 'one-descendant-commit', 'deferred'].includes(declaration.repositoryDisposition)) {
        throw new TypeError(`${path} has an unknown repository disposition`);
      }
      if (Object.hasOwn(declaration, 'runtimeFieldSources')) {
        const sourcesPath = `${path}.runtimeFieldSources`;
        const sources = Object.entries(record(declaration.runtimeFieldSources, sourcesPath));
        if (!sources.length) throw new TypeError(`${sourcesPath} must not be empty`);
        for (const [field, source] of sources) {
          if (!IDENTIFIER.test(field) || field === 'guard' || !Object.hasOwn(declaration.fields, field) || declaration.fields[field] !== 'runtime') {
            throw new TypeError(`${sourcesPath}.${field} must name a declared runtime-owned payload field`);
          }
          if (source !== 'acceptedPhysicalBoundaryId') {
            throw new TypeError(`${sourcesPath}.${field} must equal acceptedPhysicalBoundaryId`);
          }
        }
      }
    }
  }
  record(descriptor.placeholderFields, 'placeholderFields');
  for (const [key, value] of Object.entries(descriptor.placeholderFields)) {
    nonempty(key, 'placeholder token');
    nonempty(value, `placeholderFields.${key}`);
  }
  if (labelled) {
    for (const token of Object.keys(descriptor.identityPlaceholders)) {
      if (Object.hasOwn(descriptor.placeholderFields, token)) throw new TypeError(`identity placeholder ${token} also declares a field mapping`);
    }
    for (const line of descriptor.omitEmptyRelayLines) {
      const matched = /^> [^<>\r\n]*<(#|[A-Za-z_$][A-Za-z0-9_$-]*)>$/.exec(line);
      if (!matched) throw new UnsupportedLinkProfile('optional relay must be a complete quoted line with one terminal placeholder');
      if (Object.hasOwn(descriptor.identityPlaceholders, matched[1])) throw new TypeError('an identity relay cannot be optional');
    }
  }
  for (const field of ['transitionEventFields', 'verbatimPayloadFields', 'resumableStateIds', 'unfinishedFinalStateIds', 'controlContextFields']) {
    strings(descriptor[field], field);
  }
  return descriptor;
}

function inspectMachine(machine, engine, labelled = false) {
  const config = machine?.config;
  if (!config || typeof config !== 'object' || !config.states) throw new TypeError('FSM export must be an XState machine');
  if (config.type === 'parallel' || config.invoke) throw new UnsupportedLinkProfile('a parallel machine root or root invocation requires ordinary linking');
  const descriptions = engine.stateDescriptionsFromMachine(machine);
  const roleStates = Object.create(null);
  let hasScript = false;
  const children = (value) => value && typeof value === 'object' ? Object.entries(value) : [];
  const inspectState = (key, state) => {
    if (RESERVED_KEYS.has(key)) throw new UnsupportedLinkProfile(`state ${key} requires ordinary linking`);
    if (!state || typeof state !== 'object') throw new TypeError(`state ${key} must be an object`);
    const invokes = Array.isArray(state.invoke) ? state.invoke : state.invoke ? [state.invoke] : [];
    if (invokes.length > 1) throw new UnsupportedLinkProfile(`state ${key} has multiple actors`);
    for (const invoke of invokes) {
      if (!(labelled ? ['player', 'script', 'playbook'] : ['player', 'script']).includes(invoke.src)) throw new UnsupportedLinkProfile(`state ${key} actor ${String(invoke.src)} requires ordinary linking`);
      if (invoke.src === 'script') hasScript = true;
      else if (invoke.src === 'player') {
        // The engine keys a player state by its stable playbook id, which a
        // parallel region's leaf carries distinct from its local key.
        const stateId = typeof state.meta?.playbook?.stateId === 'string' ? state.meta.playbook.stateId
          : typeof state.id === 'string' ? state.id : key;
        if (RESERVED_KEYS.has(stateId)) throw new UnsupportedLinkProfile(`state ${stateId} requires ordinary linking`);
        const role = nonempty(state.meta?.playbook?.role, `state ${stateId} role`);
        const label = nonempty(descriptions.get(stateId), `state ${stateId} description`);
        roleStates[stateId] = { role, label };
      }
    }
  };
  for (const [key, state] of Object.entries(config.states)) {
    if (RESERVED_KEYS.has(key)) throw new UnsupportedLinkProfile(`state ${key} requires ordinary linking`);
    if (!state || typeof state !== 'object') throw new TypeError(`state ${key} must be an object`);
    if (state.type === 'parallel') {
      // DR-067: walk a root parallel state's region leaves; the engine's
      // construction preflight below owns validation of the compiled shape.
      for (const [, region] of children(state.states)) {
        for (const [leafKey, leaf] of children(region?.states)) inspectState(leafKey, leaf);
      }
      continue;
    }
    if (state.states || (state.type !== undefined && !['atomic', 'final'].includes(state.type))) {
      throw new UnsupportedLinkProfile(`state ${key} is outside the flat single-region profile`);
    }
    inspectState(key, state);
  }
  return { roleStates, hasScript };
}

function snapshotPrimitiveOptions(value, options, engine, label) {
  const captured = engine.snapshotJsonValue(value, `${label} runtime options`);
  record(captured, `${label} runtime options`, Object.keys(options));
  for (const [key, schema] of Object.entries(options)) {
    if (!Object.hasOwn(captured, key)) {
      if (schema.required) throw new TypeError(`${label} runtime options.${key} is required`);
    } else if (typeof captured[key] !== schema.type || (schema.type === 'number' && !Number.isFinite(captured[key]))) {
      throw new TypeError(`${label} runtime options.${key} must be ${schema.type}`);
    }
  }
  return captured;
}

/** Pure emission: no filesystem writes, actor construction, or host calls. */
export function materializeLink({ machine, descriptor: value, fsmSpecifier, engine }) {
  for (const method of ['snapshotJsonValue', 'stateDescriptionsFromMachine', 'createXStatePlaybookRuntime', 'defaultComposePlayerPrompt']) {
    if (typeof engine?.[method] !== 'function') throw new TypeError(`installed shared engine is missing ${method}`);
  }
  if (!engine.SUPPORTED_ARTIFACT_SCHEMAS?.includes(3) || !Number.isInteger(engine.RUNTIME_ABI)) {
    throw new TypeError('installed shared engine does not declare schema 3 and a literal ABI');
  }
  if (typeof fsmSpecifier !== 'string' || !/^(?:\.\/|\.\.\/)/.test(fsmSpecifier) || !/\.(?:ts|js)$/.test(fsmSpecifier) || /[\r\n]/.test(fsmSpecifier)) {
    throw new TypeError('FSM import must be an extension-bearing relative .ts or .js specifier');
  }
  const descriptor = validateDescriptor(value, engine);
  const labelledPlayer = descriptor.profile === 'flat-labelled-relays';
  const { roleStates, hasScript } = inspectMachine(machine, engine, labelledPlayer);
  if (labelledPlayer) {
    const roles = new Set(Object.values(roleStates).map((state) => state.role));
    if (!roles.size) throw new UnsupportedLinkProfile('labelled profile requires a delegated player');
    for (const role of Object.values(descriptor.identityPlaceholders)) {
      if (!roles.has(role)) throw new TypeError(`identity placeholder names undeclared role ${role}`);
    }
  }
  const options = { ...descriptor.options };
  if (hasScript) {
    if (options.cwd && (options.cwd.type !== 'string' || options.cwd.required)) {
      throw new UnsupportedLinkProfile('script cwd must be an optional string');
    }
    options.cwd = { type: 'string', required: false };
  }
  for (const state of descriptor.resumableStateIds) {
    if (!Object.hasOwn(roleStates, state)) throw new TypeError(`resumableStateIds contains non-player state ${state}`);
  }
  const spec = {
    label: descriptor.label,
    compat: { artifactSchema: 3, runtimeAbi: engine.RUNTIME_ABI },
    snapshotOptions: (value) => snapshotPrimitiveOptions(value, options, engine, descriptor.label),
    machineInput: (options) => Object.fromEntries(Object.entries(descriptor.inputMapping)
      .filter(([, key]) => options[key] !== undefined).map(([field, key]) => [field, options[key]])),
    ...(descriptor.entryEvent === null ? {} : { entryEvent: descriptor.entryEvent }),
    ...(descriptor.nestedEntryEvent === undefined ? {} : { nestedEntryEvent: descriptor.nestedEntryEvent }),
    bossEvents: descriptor.bossEvents,
    roleStates,
    outcomeAuthority: descriptor.outcomeAuthority,
    placeholderFields: descriptor.placeholderFields,
    transitionEventFields: descriptor.transitionEventFields,
    verbatimPayloadFields: new Set(descriptor.verbatimPayloadFields),
    resumableStateIds: new Set(descriptor.resumableStateIds),
    unfinishedFinalStateIds: new Set(descriptor.unfinishedFinalStateIds),
    controlContextFields: descriptor.controlContextFields,
  };
  // The engine validates exact role/state identity, authority shape, Boss
  // contracts, projection, and final-state membership without starting actors.
  engine.createXStatePlaybookRuntime(machine, spec);
  const json = (value) => JSON.stringify(value, null, 2);
  const hasPlayer = Object.keys(roleStates).length > 0;
  const quotedPlayer = hasPlayer && descriptor.profile === 'flat-quoted-relays';
  // The continuation API was added after 12.3. Emit only arguments supported
  // by the installed engine's public surface, rather than widening its types.
  const hasContinuationMode = typeof engine.composePlayerContinuation === 'function';
  const fsmImport = descriptor.machineExport === 'default'
    ? `import machine from ${JSON.stringify(fsmSpecifier)};`
    : `import { ${descriptor.machineExport} as machine } from ${JSON.stringify(fsmSpecifier)};`;
  const data = { ...spec };
  for (const key of ['snapshotOptions', 'machineInput', 'verbatimPayloadFields', 'resumableStateIds', 'unfinishedFinalStateIds']) delete data[key];
  return `// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Generated by slc/materialize-link.mjs; governed by the complete slc/link.md.
// FSM: ${JSON.stringify(fsmSpecifier)}; export: ${descriptor.machineExport}; strategies: ${labelledPlayer ? 'shared defaults with labelled string relays and nested actors' : quotedPlayer ? 'shared defaults with standalone quoted relays' : 'shared defaults'}.
${fsmImport}
${labelledPlayer ? `import type { ${descriptor.playerInputExport} as SourcePlayerInput } from ${JSON.stringify(fsmSpecifier)};\n` : ''}import {
  createXStatePlaybookRuntime, snapshotJsonValue,${labelledPlayer ? '\n  composePlayerContinuation, type XStatePromptIdentity,' : hasPlayer ? '\n  defaultComposePlayerPrompt,' : ''}
  ${hasPlayer ? 'type PlaybookPlayerInput,' : ''}
  type XStatePlaybookRuntimeConstruction,
  type XStatePlaybookRuntimeFactory,
  type XStatePlaybookRuntimeSpecV3,
} from '@sublang/playbook/xstate-runtime';
export type {
  ${CONTRACT_TYPES.join(',\n  ')},
} from '@sublang/playbook/runtime';

export interface PlaybookRuntimeOptions {
${Object.entries(options).map(([key, value]) => `  readonly ${JSON.stringify(key)}${value.required ? '' : '?'}: ${value.type};`).join('\n')}
}
export type PlaybookHostCapabilities = XStatePlaybookRuntimeConstruction<
  PlaybookRuntimeOptions, { readonly authority: object }
>['hostCapabilities'];

const OPTION_SCHEMA = ${json(options)} as const;
const INPUT_MAPPING = ${json(descriptor.inputMapping)} as const;
const RESUMABLE_STATE_IDS: ReadonlySet<string> = new Set(${json(descriptor.resumableStateIds)});
const UNFINISHED_FINAL_STATE_IDS: ReadonlySet<string> = new Set(${json(descriptor.unfinishedFinalStateIds)});
const VERBATIM_PAYLOAD_FIELDS: ReadonlySet<string> = new Set(${json(descriptor.verbatimPayloadFields)});
export function validateOptions(value: unknown): PlaybookRuntimeOptions {
  const captured = snapshotJsonValue(value === undefined ? {} : value, ${JSON.stringify(`${descriptor.label} runtime options`)});
  if (captured === null || typeof captured !== 'object' || Array.isArray(captured)) {
    throw new TypeError(${labelledPlayer ? json(`${descriptor.label} runtime options must be an object`) : "'runtime options must be an object'"});
  }
  const fields = captured as Readonly<Record<string, unknown>>;
  for (const key of Object.keys(captured)) {
    if (!Object.hasOwn(OPTION_SCHEMA, key)) throw new TypeError(${labelledPlayer ? json(`${descriptor.label} runtime options.`) : "'runtime options.'"} + key + ' is not declared');
  }
  for (const [key, schema] of Object.entries(OPTION_SCHEMA) as [string, { type: string; required: boolean }][]) {
    if (!Object.hasOwn(captured, key)) {
      if (schema.required) throw new TypeError(${labelledPlayer ? json(`${descriptor.label} runtime options.`) : "'runtime options.'"} + key + ' is required');
    } else if (typeof fields[key] !== schema.type || (schema.type === 'number' && !Number.isFinite(fields[key]))) {
      throw new TypeError(${labelledPlayer ? json(`${descriptor.label} runtime options.`) : "'runtime options.'"} + key + ${labelledPlayer ? "' must be a '" : "' must be '"} + schema.type);
    }
  }
  return captured as unknown as PlaybookRuntimeOptions;
}
${labelledPlayer ? labelledPlayerSource(descriptor) : quotedPlayer ? quotedPlayerSource(descriptor.placeholderFields, hasContinuationMode) : ''}const runtimeSpec = {
${quotedPlayer || labelledPlayer ? '  composePlayerPrompt,\n' : ''}  ...${json(data)},
  snapshotOptions: validateOptions,
  machineInput: (options: PlaybookRuntimeOptions) => Object.fromEntries(
    Object.entries(INPUT_MAPPING).filter(([, key]) => options[key as keyof PlaybookRuntimeOptions] !== undefined)
      .map(([field, key]) => [field, options[key as keyof PlaybookRuntimeOptions]]),
  ),
  verbatimPayloadFields: VERBATIM_PAYLOAD_FIELDS,
  resumableStateIds: RESUMABLE_STATE_IDS,
  unfinishedFinalStateIds: UNFINISHED_FINAL_STATE_IDS,
} satisfies XStatePlaybookRuntimeSpecV3<PlaybookRuntimeOptions>;

export const _internal = {
  ${quotedPlayer || labelledPlayer ? 'composePlayerPrompt,\n  ' : hasPlayer ? `composePlayerPrompt: (input: PlaybookPlayerInput, _identity?: unknown${hasContinuationMode ? ', resuming = false' : ''}) =>
    defaultComposePlayerPrompt(input, ${json(descriptor.placeholderFields)}${hasContinuationMode ? ', resuming' : ''}),\n  ` : ''}RESUMABLE_STATE_IDS,
  UNFINISHED_FINAL_STATE_IDS,
  VERBATIM_PAYLOAD_FIELDS,
};
const createPlaybookRuntime: XStatePlaybookRuntimeFactory<
  XStatePlaybookRuntimeConstruction<PlaybookRuntimeOptions, PlaybookHostCapabilities>, 3
> = createXStatePlaybookRuntime<PlaybookRuntimeOptions, PlaybookHostCapabilities>(machine, runtimeSpec);
export default createPlaybookRuntime;
`;
}

function argumentsOf(argv, verify = false) {
  const keys = verify ? ['--fsm', '--gears'] : ['--fsm', '--out', '--gears'];
  const fields = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    if (!keys.includes(key) || Object.hasOwn(fields, key)) throw new TypeError(`Unknown or repeated argument ${key}`);
    fields[key] = resolve(nonempty(argv[index + 1], key));
  }
  const { '--fsm': fsm, '--out': out, '--gears': gears } = fields;
  if (!fsm || !(verify ? gears : out)) {
    throw new TypeError(verify
      ? 'Usage: node materialize-link.mjs --verify-script-confirmations --fsm <.fsm.ts|.fsm.js> --gears <.gears.md>'
      : 'Usage: node materialize-link.mjs --fsm <.fsm.ts|.fsm.js> --out <.playbook.ts> [--gears <.gears.md>] < descriptor.json');
  }
  return { fsm, out, gears };
}

export async function runMaterializer(argv, input) {
  const { fsm, out, gears } = argumentsOf(argv);
  if (!['.js', '.ts'].includes(extname(fsm))) throw new UnsupportedLinkProfile('FSM loading supports only .js or native-stripped .ts');
  if (extname(fsm) === '.ts' && !process.features.typescript) {
    throw new UnsupportedLinkProfile('Loading .fsm.ts requires Node native type stripping (Node >=23.6 or >=22.18); use a compiled .fsm.js on Node 20');
  }
  if (extname(out) !== '.ts') throw new TypeError('declared target must be a TypeScript module');
  const source = await realpath(fsm);
  await verifyScriptConfirmations(source, gears);
  const targetInfo = await lstat(out).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  if (targetInfo?.isSymbolicLink()) throw new TypeError('declared target must not be a symbolic link');
  if (source === out || (targetInfo && source === await realpath(out))) throw new TypeError('declared target must not replace the FSM');
  const enginePath = createRequire(pathToFileURL(source)).resolve('@sublang/playbook/xstate-runtime');
  const targetEnginePath = createRequire(pathToFileURL(out)).resolve('@sublang/playbook/xstate-runtime');
  if (await realpath(enginePath) !== await realpath(targetEnginePath)) throw new TypeError('FSM and target must resolve the same installed shared engine');
  if (Buffer.byteLength(input, 'utf8') > 1024 * 1024) throw new TypeError('descriptor exceeds 1 MiB');
  const descriptor = JSON.parse(input);
  const engine = await import(pathToFileURL(enginePath).href);
  // Validate the export name before selecting it from the imported module.
  validateDescriptor(descriptor, engine);
  const module = await import(pathToFileURL(source).href);
  const derived = relative(dirname(out), fsm).replaceAll('\\', '/');
  let specifier = derived.startsWith('.') ? derived : `./${derived}`;
  if (descriptor.fsmSpecifier !== undefined) {
    // The declared `.js` sibling must be the build output of exactly this FSM:
    // same directory and same basename, differing only in the extension.
    const declared = resolve(dirname(out), descriptor.fsmSpecifier);
    if (dirname(declared) !== dirname(fsm) || basename(declared, '.js') !== basename(fsm, extname(fsm))) {
      throw new TypeError('fsmSpecifier must name the .js sibling of the --fsm file');
    }
    specifier = descriptor.fsmSpecifier;
  }
  const code = materializeLink({ machine: module[descriptor.machineExport], descriptor,
    fsmSpecifier: specifier, engine });
  const temporary = `${out}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o644);
    try { await file.writeFile(code, 'utf8'); } finally { await file.close(); }
    await rename(temporary, out);
  } finally {
    await unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
  return { status: 'ok', target: out, bytes: Buffer.byteLength(code, 'utf8') };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const argv = process.argv.slice(2);
    if (argv[0] === '--verify-script-confirmations') {
      const { fsm, gears } = argumentsOf(argv.slice(1), true);
      await verifyScriptConfirmations(fsm, gears);
      process.stdout.write(`${JSON.stringify({ status: 'ok', fsm })}\n`);
    } else {
      argumentsOf(argv);
      let input = '';
      for await (const chunk of process.stdin) {
        input += chunk;
        if (Buffer.byteLength(input, 'utf8') > 1024 * 1024) throw new TypeError('descriptor exceeds 1 MiB');
      }
      process.stdout.write(`${JSON.stringify(await runMaterializer(argv, input))}\n`);
    }
  } catch (error) {
    const unsupported = error instanceof UnsupportedLinkProfile;
    process.stderr.write(`${JSON.stringify({ status: unsupported ? 'unsupported' : 'error', message: error.message,
      ...(unsupported ? { fallback: 'Continue ordinary linking under the complete link.md definition.' } : {}) })}\n`);
    process.exitCode = unsupported ? 2 : 1;
  }
}
