// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { types as utilTypes } from 'node:util';
import { assign } from 'xstate';
import { CONTROLLER_COMPLETION_V1, resolveControllerCompletionContract, } from './controller-contract-value.js';
import { createCoverageInputInspector, inspectLoadedFunction, ownChildData, unwrapLiteralExpression as unwrap, } from './verify-literal-child.js';
import { ARTIFACT_SCHEMA, AWAIT_BOSS_REPLY_STATE, BOSS_REPLY_EVENT, INTERRUPT_EVENT, NEEDS_BOSS_REPLY, VERIFY_MODULE, controllerDecisionNearMiss, findConcurrentRoleSets, isControllerDecisionResult, loadFsmModule, prepareGearsFsmConformance, } from './verify.js';
/** The direct-Captain actor name in a compiled Playbook. */
export const CAPTAIN_ACTOR = 'captain';
export function resolveCoverageBudget(value = {}) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        throw new TypeError('coverage must be an object');
    for (const key of Reflect.ownKeys(value))
        if (key !== 'maxInvocations' &&
            key !== 'maxAttempts' &&
            key !== 'maxDurationMs')
            throw new TypeError(`Unknown coverage budget key: ${String(key)}`);
    const { maxInvocations = 8, maxAttempts = 64, maxDurationMs = 300_000, } = value;
    for (const [key, limit, cap] of [
        ['maxInvocations', maxInvocations, 64],
        ['maxAttempts', maxAttempts, 1024],
        ['maxDurationMs', maxDurationMs, 1_800_000],
    ])
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > cap)
            throw new RangeError(`coverage.${key} must be an integer from 1 to ${cap}`);
    return Object.freeze({ maxInvocations, maxAttempts, maxDurationMs });
}
export class FsmCoverageDeadlineError extends Error {
    constructor() {
        super('FSM coverage exceeded its caller deadline');
        this.name = 'FsmCoverageDeadlineError';
    }
}
export function findMachine(fsmModule) {
    if (typeof fsmModule === 'object' && fsmModule !== null) {
        for (const key of Object.keys(fsmModule)) {
            // Inspect exports lazily. In particular, unused legacy metadata is not
            // part of the machine declaration.
            if (key === 'coverageWitnesses')
                continue;
            const value = fsmModule[key];
            if (typeof value === 'object' &&
                value !== null &&
                'root' in value &&
                'provide' in value &&
                typeof value.provide === 'function' &&
                'config' in value &&
                typeof value.config === 'object' &&
                value.config !== null &&
                'states' in value.config)
                return value;
        }
    }
    throw new Error('fsm module exports no providable XState machine with a `.config.states`');
}
function prepareCheck(options) {
    options.signal?.throwIfAborted();
    resolveCoverageBudget(options.coverage);
    const contract = resolveControllerCompletionContract(options.controllerCompletionContract);
    if (options.machineInput !== undefined)
        snapshotCallerMachineInput(options.machineInput);
    if (options.timeoutMs !== undefined &&
        (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0))
        throw new RangeError('FSM coverage timeout must be a positive finite number');
    const deadline = options.timeoutMs === undefined
        ? Infinity
        : performance.now() + options.timeoutMs;
    let lastYield = performance.now();
    const checkpoint = () => {
        options.signal?.throwIfAborted();
        if (performance.now() >= deadline)
            throw new FsmCoverageDeadlineError();
    };
    return {
        contract,
        checkpoint,
        async yield(force = false) {
            checkpoint();
            if (force || performance.now() - lastYield >= 5) {
                await delay(0, undefined, { signal: options.signal });
                lastYield = performance.now();
                checkpoint();
            }
        },
    };
}
export async function checkFsmCoverage(fsmModule, options = {}) {
    const check = prepareCheck(options);
    await check.yield(true);
    return localCoverage(findMachine(fsmModule), options, check);
}
export async function checkGearsFsmConformanceAsync(gears, fsmModule, options = {}) {
    return checkArtifactConformance(gears, fsmModule, options, false);
}
export async function checkGearsFsmArtifact(gears, fsmModule, options = {}) {
    return checkArtifactConformance(gears, fsmModule, options, true);
}
async function checkArtifactConformance(gears, fsmModule, options, includeCoverage) {
    const check = prepareCheck(options);
    await check.yield(true);
    const machine = findMachine(fsmModule);
    const { findings, advisories } = prepareGearsFsmConformance(gears, machine.config, {
        concurrentRoleSets: findConcurrentRoleSets(fsmModule),
        ...options,
    });
    await check.yield(true);
    for (const finding of advisories)
        options.onAdvisory?.(finding);
    const coverage = includeCoverage
        ? await localCoverage(machine, options, check)
        : [];
    check.checkpoint();
    return [...new Set([...findings, ...coverage])];
}
function stateTree(machine) {
    function visit(config, key, resolved, parent) {
        const path = parent === undefined ? [] : [...parent.path, key];
        const declaredId = ownChildData(ownChildData(config.meta, 'playbook'), 'stateId');
        const state = {
            key,
            path,
            id: typeof declaredId === 'string' && declaredId !== ''
                ? declaredId
                : (config.id ?? path.join('.')),
            config,
            parent,
            children: [],
            resolved,
        };
        state.children = Object.entries(config.states ?? {}).map(([key, child]) => visit(child, key, resolved.states[key], state));
        return state;
    }
    return visit(machine.config, '', machine.root);
}
function* descendants(state) {
    for (const child of state.children) {
        yield child;
        yield* descendants(child);
    }
}
function isInside(state, ancestor) {
    for (let node = state; node !== undefined; node = node.parent)
        if (node === ancestor)
            return true;
    return false;
}
function tagged(state, tag) {
    return typeof state.config.tags === 'string'
        ? state.config.tags === tag
        : (state.config.tags?.includes(tag) ?? false);
}
function declarations(state, inspectInput) {
    const raw = state.config.invoke;
    return (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).flatMap((value, index) => {
        const source = ownChildData(value, 'src');
        const actor = typeof source === 'string' ? source : ownChildData(source, 'type');
        const input = ownChildData(value, 'input');
        const fields = actor === 'captain' || actor === 'player' || actor === 'script'
            ? inspectInput(input, actor, state.path, index)
            : {};
        const kind = actor === 'captain'
            ? fields.delegated
                ? 'player'
                : 'captain'
            : actor === 'player' || actor === 'script' || actor === 'playbook'
                ? actor
                : 'other';
        const publicRole = ownChildData(ownChildData(state.config.meta, 'playbook'), 'role');
        return [
            {
                kind,
                id: state.resolved.invoke[index].id,
                result: fields.result,
                keepStdout: fields.keepStdout,
                role: kind === 'player'
                    ? typeof publicRole === 'string'
                        ? publicRole
                        : fields.role
                    : undefined,
                historicalPlayer: fields.player,
            },
        ];
    });
}
const opaque = { kind: 'opaque' };
function not(inner) {
    return typeof inner === 'boolean'
        ? !inner
        : inner.kind === 'not'
            ? inner.inner
            : { kind: 'not', inner };
}
function and(left, right) {
    if (left === false || right === false)
        return false;
    if (left === true)
        return right;
    if (right === true)
        return left;
    return { kind: 'and', left, right };
}
function or(left, right) {
    if (left === true)
        return true;
    if (left === false)
        return right;
    if (right === false)
        return left;
    return { kind: 'or', left, right };
}
function propertyName(node, computed) {
    node = unwrap(node);
    if (!computed && node.type === 'Identifier')
        return node.name;
    if (node.type === 'StringLiteral')
        return node.value;
    if (node.type === 'NumericLiteral')
        return String(node.value);
    return undefined;
}
function memberPath(node) {
    const fields = [];
    for (node = unwrap(node); fields.length < 32;) {
        if (node.type === 'Identifier')
            return [...fields, node.name].reverse();
        if (node.type !== 'MemberExpression' &&
            node.type !== 'OptionalMemberExpression')
            return undefined;
        const field = propertyName(node.property, node.computed);
        if (field === undefined)
            return undefined;
        fields.push(field);
        node = unwrap(node.object);
    }
    return undefined;
}
function literal(node, globalUndefined) {
    node = unwrap(node);
    switch (node.type) {
        case 'StringLiteral':
        case 'BooleanLiteral':
        case 'NumericLiteral':
            return { value: node.value };
        case 'NullLiteral':
            return { value: null };
        case 'BigIntLiteral':
            return { value: BigInt(node.value) };
        case 'Identifier':
            return globalUndefined && node.name === 'undefined'
                ? { value: undefined }
                : undefined;
        case 'TemplateLiteral':
            return node.expressions.length === 0 &&
                node.quasis[0].value.cooked != null
                ? { value: node.quasis[0].value.cooked }
                : undefined;
        case 'UnaryExpression': {
            const operand = literal(node.argument, globalUndefined);
            if (node.operator === 'void' && operand !== undefined)
                return { value: undefined };
            if (node.operator === '-' &&
                (typeof operand?.value === 'number' ||
                    typeof operand?.value === 'bigint'))
                return { value: -operand.value };
            return undefined;
        }
        default:
            return undefined;
    }
}
const opaqueGuard = { truth: opaque, rejects: opaque };
function expressionGuard(node, bindings, globalUndefined, depth = 0) {
    const opaque = opaqueGuard;
    if (depth > 64)
        return opaque;
    node = unwrap(node);
    const constant = literal(node, globalUndefined);
    if (typeof constant?.value === 'boolean')
        return { truth: constant.value, rejects: !constant.value };
    if (node.type === 'UnaryExpression' && node.operator === '!') {
        const inner = expressionGuard(node.argument, bindings, globalUndefined, depth + 1);
        return { truth: inner.rejects, rejects: inner.truth };
    }
    if (node.type === 'LogicalExpression' &&
        (node.operator === '&&' || node.operator === '||')) {
        const left = expressionGuard(node.left, bindings, globalUndefined, depth + 1);
        const right = expressionGuard(node.right, bindings, globalUndefined, depth + 1);
        return node.operator === '&&'
            ? {
                truth: and(left.truth, right.truth),
                rejects: or(left.rejects, and(left.truth, right.rejects)),
            }
            : {
                truth: or(left.truth, and(left.rejects, right.truth)),
                rejects: and(left.rejects, right.rejects),
            };
    }
    if (node.type !== 'BinaryExpression' ||
        (node.operator !== '===' && node.operator !== '!=='))
        return opaque;
    const left = literal(node.left, globalUndefined);
    const right = literal(node.right, globalUndefined);
    let test;
    if (left !== undefined && right !== undefined) {
        test = left.value === right.value;
    }
    else {
        const value = left ?? right;
        const operand = unwrap(left === undefined ? node.left : node.right);
        const typed = operand.type === 'UnaryExpression' && operand.operator === 'typeof'
            ? operand.argument
            : undefined;
        if (typed !== undefined && value?.value !== 'string')
            return opaque;
        const path = memberPath(typed ?? operand);
        const prefix = path === undefined ? undefined : bindings.get(path[0]);
        if (value === undefined || path === undefined || prefix === undefined)
            return opaque;
        const field = [...prefix, ...path.slice(1)];
        if (field[0] === 'context')
            test = { kind: 'unknown' };
        else if (field[0] === 'event' && field.length >= 2)
            test =
                typed !== undefined
                    ? { kind: 'string', path: field.slice(1) }
                    : { kind: 'test', path: field.slice(1), value: value.value };
        else
            return opaque;
    }
    return node.operator === '==='
        ? { truth: test, rejects: not(test) }
        : { truth: not(test), rejects: test };
}
function argumentBindings(pattern) {
    const bindings = new Map();
    function bind(node, prefix) {
        if (node === undefined)
            return true;
        if (node.type === 'Identifier') {
            bindings.set(node.name, prefix);
            return true;
        }
        return (node.type === 'ObjectPattern' &&
            node.properties.every((property) => {
                if (property.type !== 'ObjectProperty')
                    return false;
                const key = propertyName(property.key, property.computed);
                return key !== undefined && bind(property.value, [...prefix, key]);
            }));
    }
    return bind(pattern, []) ? bindings : undefined;
}
function evaluateGuard(machine, declaration, allowUndefined) {
    if (declaration === undefined)
        return { truth: true, rejects: false };
    let implementation = declaration;
    const seen = new Set();
    while (typeof implementation !== 'function') {
        const named = typeof implementation === 'string'
            ? implementation
            : ownChildData(implementation, 'type');
        if (typeof named !== 'string' || seen.has(named))
            return opaqueGuard;
        if (typeof implementation === 'object' && implementation !== null) {
            const params = Object.getOwnPropertyDescriptor(implementation, 'params');
            if (params !== undefined &&
                (!('value' in params) || typeof params.value === 'function'))
                return opaqueGuard;
        }
        seen.add(named);
        implementation = Object.getOwnPropertyDescriptor(machine.implementations?.guards ?? {}, named)?.value;
    }
    if (utilTypes.isProxy(implementation) || 'check' in implementation)
        return opaqueGuard;
    const fn = inspectLoadedFunction(implementation);
    if (fn === undefined ||
        fn.async ||
        fn.generator ||
        fn.params.slice(1).some((param) => param.type !== 'Identifier'))
        return opaqueGuard;
    const bindings = argumentBindings(fn.params[0]);
    if (bindings === undefined)
        return opaqueGuard;
    const only = fn.body.type === 'BlockStatement' && fn.body.body.length === 1
        ? fn.body.body[0]
        : undefined;
    const expression = fn.body.type !== 'BlockStatement'
        ? fn.body
        : only?.type === 'ReturnStatement'
            ? only.argument
            : undefined;
    return expression == null
        ? opaqueGuard
        : expressionGuard(expression, bindings, allowUndefined(fn));
}
const RESERVED_MACHINE_INPUT_FIELDS = new Set([
    'enabledPlaybooks',
    'stateId',
    'selfPlaybookId',
    'bossIntent',
    'context',
    'snapshot',
    'roleBindings',
    'ports',
]);
/** Caller-owned input is separate from an artifact's self-declared witnesses. */
function snapshotCallerMachineInput(value) {
    let visits = 0;
    let bytes = 0;
    const active = new Set();
    const fail = () => {
        throw new TypeError('coverage.machineInput must be bounded plain JSON data without compiler-owned fields');
    };
    const copy = (item, depth) => {
        if (++visits > 4096 || depth > 32)
            return fail();
        if (typeof item === 'string') {
            bytes += Buffer.byteLength(item);
            if (bytes > 1048576)
                return fail();
            return item;
        }
        if (item === null || typeof item === 'boolean')
            return item;
        if (typeof item === 'number')
            return Number.isFinite(item) ? item : fail();
        if (typeof item !== 'object' || utilTypes.isProxy(item) || active.has(item))
            return fail();
        const array = Array.isArray(item);
        const prototype = Object.getPrototypeOf(item);
        if (array
            ? prototype !== Array.prototype
            : prototype !== Object.prototype && prototype !== null)
            return fail();
        const keys = Reflect.ownKeys(item);
        if (keys.length > 4096 ||
            (array &&
                (item.length > 4095 ||
                    keys.length !== item.length + 1)))
            return fail();
        const result = array ? [] : Object.create(prototype);
        active.add(item);
        for (const key of keys) {
            if (array && key === 'length')
                continue;
            if (typeof key !== 'string' ||
                (depth === 0 && RESERVED_MACHINE_INPUT_FIELDS.has(key)))
                return fail();
            if (array) {
                const index = Number(key);
                if (!Number.isSafeInteger(index) ||
                    index < 0 ||
                    String(index) !== key ||
                    index >= item.length)
                    return fail();
            }
            bytes += Buffer.byteLength(key);
            if (bytes > 1048576)
                return fail();
            const descriptor = Object.getOwnPropertyDescriptor(item, key);
            if (descriptor === undefined ||
                !('value' in descriptor) ||
                !descriptor.enumerable)
                return fail();
            Object.defineProperty(result, key, {
                value: copy(descriptor.value, depth + 1),
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }
        active.delete(item);
        return result;
    };
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return fail();
    return copy(value, 0);
}
const exact = (value) => ({ kind: 'literal', value });
const object = (fields, closed = false) => ({
    kind: 'object',
    fields: new Map(Object.entries(fields)),
    closed,
});
function readDomain(domain, path) {
    let current = domain;
    for (const name of path) {
        if (current?.kind === 'object') {
            current =
                current.fields.get(name) ??
                    (current.closed && !Object.hasOwn(Object.prototype, name)
                        ? exact(undefined)
                        : undefined);
        }
        else if (current?.kind === 'array' && name === 'length') {
            current =
                current.length === undefined
                    ? { kind: 'length' }
                    : exact(current.length);
        }
        else if (current?.kind === 'array' &&
            /^\d+$/.test(name) &&
            current.length === 0) {
            current = exact(undefined);
        }
        else if (current?.kind === 'array' &&
            name === '0' &&
            current.attachments &&
            current.length === 1) {
            current = { kind: 'attachmentId' };
        }
        else {
            return undefined;
        }
    }
    return current;
}
function admits(domain, value) {
    switch (domain.kind) {
        case 'literal':
            return domain.value === value;
        case 'object':
        case 'array':
            return false;
        case 'string':
            return typeof value === 'string';
        case 'scalar':
            return (typeof value === 'string' ||
                typeof value === 'boolean' ||
                (typeof value === 'number' && Number.isFinite(value)));
        case 'nonzeroInteger':
            return (typeof value === 'number' && Number.isInteger(value) && value !== 0);
        case 'length':
            return (typeof value === 'number' &&
                Number.isInteger(value) &&
                value >= 0 &&
                value <= 4294967295);
        case 'attachmentId':
            return typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value);
    }
}
/** Whether every value of a domain is a string, or none; else undecided. */
function stringOnly(domain) {
    switch (domain.kind) {
        case 'string':
        case 'attachmentId':
            return true;
        case 'literal':
            return typeof domain.value === 'string';
        case 'scalar':
            return undefined;
        default:
            return false;
    }
}
function negativeConstraint(domain, restriction, value) {
    if ((domain.kind === 'literal' && domain.value === value) ||
        (restriction.value !== undefined && restriction.value.literal === value))
        return undefined;
    return {
        ...restriction,
        excluded: new Set([...restriction.excluded, value]),
    };
}
/**
 * Decide whether the supported comparisons can simultaneously hold. Values
 * enter the constraints only through an actual literal operand or an exact
 * contract. Unknown comparisons impose no constraint on the other terms.
 */
function possible(formula, domain, checkpoint, requireEvidence = false) {
    if (typeof formula === 'boolean')
        return formula;
    const open = [
        {
            terms: [{ test: formula, negate: false }],
            restrictions: new Map(),
            tainted: false,
        },
    ];
    let remaining = 12_000;
    while (open.length > 0) {
        const branch = open.pop();
        const { terms, restrictions } = branch;
        let { tainted } = branch;
        let rejected = false;
        while (terms.length > 0) {
            if (--remaining === 0)
                return undefined;
            if (remaining % 256 === 0)
                checkpoint();
            const { test, negate } = terms.pop();
            if (typeof test === 'boolean') {
                if (test === negate)
                    rejected = true;
            }
            else if (test.kind === 'not') {
                terms.push({ test: test.inner, negate: !negate });
            }
            else if (test.kind === 'and' || test.kind === 'or') {
                const left = { test: test.left, negate };
                const right = { test: test.right, negate };
                if ((test.kind === 'and') === !negate)
                    terms.push(right, left);
                else {
                    open.push({
                        terms: [...terms, right],
                        restrictions: new Map(restrictions),
                        tainted,
                    });
                    terms.push(left);
                }
            }
            else if (test.kind === 'test') {
                const field = tainted ? undefined : readDomain(domain, test.path);
                // An unconstrained field proves nothing about this comparison.
                // Independent contract facts still apply to later comparisons.
                if (field === undefined) {
                    if (requireEvidence) {
                        rejected = true;
                        break;
                    }
                    continue;
                }
                const key = JSON.stringify(test.path);
                const prior = restrictions.get(key) ?? { excluded: new Set() };
                if (negate) {
                    const next = negativeConstraint(field, prior, test.value);
                    if (next === undefined)
                        rejected = true;
                    else
                        restrictions.set(key, next);
                }
                else if (!admits(field, test.value) ||
                    prior.excluded.has(test.value) ||
                    (prior.value !== undefined && prior.value.literal !== test.value))
                    rejected = true;
                else
                    restrictions.set(key, { ...prior, value: { literal: test.value } });
            }
            else if (test.kind === 'string') {
                const field = tainted ? undefined : readDomain(domain, test.path);
                const holds = field === undefined ? undefined : stringOnly(field);
                if (holds === undefined ? requireEvidence : holds === negate)
                    rejected = true;
            }
            else if (requireEvidence) {
                rejected = true;
                break;
            }
            else if (test.kind === 'opaque') {
                // A helper or unsupported expression could change the event.
                tainted = true;
            }
            if (rejected)
                break;
        }
        if (!rejected && (!requireEvidence || !tainted) && terms.length === 0)
            return true;
    }
    return false;
}
const OUTPUT_CLAUSE = /(?:Output shall include|输出应包含)\s*(.*)$/s;
const REQUIRED_FIELD = /`([A-Za-z_$][A-Za-z0-9_$]*)(?::[^`]*)?`/g;
function resultFields(description) {
    const clause = OUTPUT_CLAUSE.exec(description)?.[1] ?? '';
    return [
        ...new Set([...clause.matchAll(REQUIRED_FIELD)].map((match) => match[1])),
    ];
}
function resultCases(invocation, controller, contract) {
    const results = Object.entries(invocation.result ?? {});
    if (invocation.kind === 'script') {
        if (results.length !== 2)
            return [];
        return results.map(([name], index) => ({
            name,
            output: object({
                guard: exact(name),
                exitStatus: index === 0 ? exact(0) : { kind: 'nonzeroInteger' },
                ...(invocation.keepStdout === true
                    ? { stdout: { kind: 'string' } }
                    : {}),
            }, invocation.keepStdout !== undefined),
        }));
    }
    const decision = controller && isControllerDecisionResult(invocation.result);
    return results.flatMap(([name, description]) => {
        const required = resultFields(description);
        const fields = Object.fromEntries(required.map((field) => [
            field,
            {
                kind: invocation.kind === 'player' ||
                    ['question', 'response'].includes(field)
                    ? 'string'
                    : 'scalar',
            },
        ]));
        fields.guard = exact(name);
        if (name === NEEDS_BOSS_REPLY)
            fields.question = { kind: 'string' };
        if (contract !== CONTROLLER_COMPLETION_V1 || !controller)
            return [{ name, output: object(fields) }];
        if (!decision) {
            const payloadFree = name === 'done' && required.length === 0;
            return [{ name, output: object(fields, payloadFree) }];
        }
        fields.action = exact(undefined);
        const attachmentSelection = ['start', 'switch', 'deliver'].includes(name);
        const attachmentRequired = attachmentSelection && required.includes('attachmentIds');
        const statuses = name === 'respond' ? ['ok'] : ['ok', 'rejected', 'failed'];
        return statuses.map((status) => {
            const settlement = object({
                status: exact(status),
                facts: { kind: 'array', length: 0 },
                unresolvedEffects: { kind: 'array', length: 0 },
            }, true);
            return {
                name,
                detail: `settlement ${status}${attachmentSelection ? ` ${attachmentRequired ? 'with' : 'without'} attachmentIds` : ''}`,
                output: object({
                    ...fields,
                    settlement,
                    attachmentIds: attachmentRequired
                        ? { kind: 'array', attachments: true, length: 1 }
                        : exact(undefined),
                }),
            };
        });
    });
}
function armLabel(label, arm) {
    const names = arm.targets.map((target, i) => target?.id ?? arm.declaration.target?.[i].id);
    return `${label} arm ${arm.index + 1}${names.length === 0 ? '' : ` (target ${names.join(', ')})`}`;
}
function continuation(state, arm) {
    if (arm.targets.length === 0)
        return false;
    if (arm.targets.some((target) => target === undefined || target.config.type === 'history'))
        return undefined;
    return (arm.declaration.reenter ||
        arm.targets.some((target) => target !== undefined && !isInside(target, state)));
}
const assignResolver = Object.getOwnPropertyDescriptor(assign({}), 'resolve')?.value;
/** Inspect XState's bound action without running a callback or a parameter mapper. */
function sendsEvent(machine, action) {
    if (utilTypes.isProxy(action))
        return undefined;
    const name = typeof action === 'string' ? action : ownChildData(action, 'type');
    const bound = typeof action === 'function'
        ? action
        : typeof name === 'string'
            ? ownChildData(machine.implementations?.actions, name)
            : undefined;
    if (typeof bound !== 'function' || utilTypes.isProxy(bound))
        return undefined;
    const data = Object.getOwnPropertyDescriptors(bound);
    if (typeof data.resolve?.value !== 'function')
        return undefined;
    switch (data.type?.value) {
        case 'xstate.raise':
        case 'xstate.sendTo':
        case 'xstate.enqueueActions':
            return true;
        case 'xstate.assign': {
            const values = data.assignment?.value;
            if (data.resolve.value !== assignResolver ||
                'execute' in bound ||
                (typeof action === 'object' && action !== null && 'params' in action) ||
                !values ||
                typeof values !== 'object' ||
                utilTypes.isProxy(values) ||
                ![Object.prototype, null].includes(Object.getPrototypeOf(values)))
                return undefined;
            // A function-valued assigner may itself send or enqueue an event.
            for (const key of Object.keys(values)) {
                const descriptor = Object.getOwnPropertyDescriptor(values, key);
                if (!descriptor ||
                    !('value' in descriptor) ||
                    typeof descriptor.value === 'function')
                    return undefined;
            }
            return false;
        }
        default:
            return undefined;
    }
}
/** A shared parked/error fallback is not an action continuation. */
function defensiveFallback(machine, source, done, errors) {
    const last = done.at(-1);
    const error = errors.at(-1);
    const leaf = last?.targets.length === 1 ? last.targets[0] : undefined;
    if (last === undefined ||
        error === undefined ||
        leaf === undefined ||
        error.targets.length !== 1 ||
        error.targets[0] !== leaf ||
        last.declaration.guard !== undefined ||
        error.declaration.guard !== undefined ||
        done.slice(0, -1).some((arm) => arm.targets.includes(leaf)) ||
        !tagged(leaf, 'playbook.parked') ||
        leaf.resolved.type !== 'atomic')
        return undefined;
    // The common ancestor stays active. Only exits and entries crossed by
    // this arm can supply a continuation on the way to the parked leaf.
    const actions = [...last.declaration.actions, ...leaf.resolved.exit];
    let boundary = source;
    while (boundary &&
        (!isInside(leaf, boundary) ||
            (boundary === source && last.declaration.reenter))) {
        actions.push(...boundary.resolved.exit);
        boundary = boundary.parent;
    }
    for (let node = leaf; node && node !== boundary; node = node.parent) {
        const { invoke, always, after, entry } = node.resolved;
        if (invoke.length || always?.length || after.length)
            return undefined;
        actions.push(...entry);
    }
    const effects = actions.map((action) => sendsEvent(machine, action));
    if (effects.includes(true))
        return undefined;
    // The active child of a compound source is unknown to a local check.
    for (const child of descendants(source))
        if (child.resolved.exit.some((action) => sendsEvent(machine, action) !== false))
            return { arm: last, proven: false };
    return { arm: last, proven: !effects.includes(undefined) };
}
function selectedArms(arms, domains, check) {
    return arms.map((arm) => {
        let limited = false;
        for (const domain of domains) {
            const selected = possible(arm.selected, domain, check.checkpoint);
            if (selected === true)
                return true;
            limited ||= selected === undefined;
        }
        return limited ? undefined : false;
    });
}
async function localCoverage(machine, options, check) {
    const root = stateTree(machine);
    const states = [...descendants(root)];
    const byNode = new Map([root, ...states].map((state) => [state.resolved, state]));
    const inspect = createCoverageInputInspector(options.sourceText);
    // XState resolves each target and captures its guard when the machine is
    // constructed. Reading the original config again can select a different
    // guard or miss an inherited one. Never evaluate a transition to inspect it.
    function transitionArms(bound = []) {
        let remaining = true;
        return bound.map((declaration, index) => {
            const guard = evaluateGuard(machine, declaration.guard, inspect.allowsUndefined);
            const selected = and(remaining, guard.truth);
            remaining = and(remaining, guard.rejects);
            return {
                declaration,
                targets: (declaration.target ?? []).map((target) => byNode.get(target)),
                guard,
                selected,
                index,
            };
        });
    }
    const invocations = new Map([root, ...states].map((state) => [state, declarations(state, inspect)]));
    const works = [...invocations].flatMap(([state, declarations]) => declarations.map((declaration) => ({ state, ...declaration })));
    const decision = works.find(({ kind, result }) => kind === 'captain' && isControllerDecisionResult(result));
    const controller = decision !== undefined;
    const role = works.find(({ role }) => role !== undefined);
    const historical = works.find(({ historicalPlayer }) => historicalPlayer !== undefined);
    const isCurrent = options.artifactSchema === ARTIFACT_SCHEMA ||
        controller ||
        role !== undefined;
    const findings = [];
    const advisory = options.onAdvisory ?? (() => { });
    const nearMisses = new Map([...invocations].flatMap(([state, declarations]) => declarations.flatMap(({ kind, result }) => {
        const nearMiss = kind === 'captain' && result?.[NEEDS_BOSS_REPLY] === undefined
            ? controllerDecisionNearMiss(result)
            : undefined;
        return nearMiss === undefined ? [] : [[state, nearMiss]];
    })));
    if (isCurrent && (historical !== undefined || options.artifactSchema === 1))
        findings.push(`artifact schema signals disagree (${[
            decision &&
                `controller decision at ${decision.state.id}: ${ARTIFACT_SCHEMA}`,
            role && `canonical role at ${role.state.id}: ${ARTIFACT_SCHEMA}`,
            historical && `historical player at ${historical.state.id}: 1`,
            options.artifactSchema && `supplied schema: ${options.artifactSchema}`,
        ]
            .filter(Boolean)
            .join(', ')})`);
    for (const [state, nearMiss] of nearMisses) {
        const detail = nearMiss.missing.length > 0
            ? `missing ${JSON.stringify(nearMiss.missing[0])}`
            : `extra ${JSON.stringify(nearMiss.extra[0])}`;
        findings.push(`state ${state.id}: controller decision contract near-miss (${detail}); the controller domain requires exactly ${nearMiss.domain.join(', ')}`);
    }
    if (!root.children.some(({ config }) => config.type === 'final'))
        findings.push('machine declares no top-level final state');
    const waits = states.filter((state) => (state.parent === root && state.key === AWAIT_BOSS_REPLY_STATE) ||
        (tagged(state, 'playbook.parked') &&
            state.config.on?.[BOSS_REPLY_EVENT] !== undefined));
    // If the declaration itself could be a controller, there is insufficient
    // evidence to impose the ordinary workflow's two structural surfaces.
    const unknownController = works.find(({ kind, result }) => kind === 'captain' && result === undefined);
    const ordinary = !controller && nearMisses.size === 0 && !unknownController;
    if (waits.length === 0 && ordinary)
        findings.push(`machine declares no ${AWAIT_BOSS_REPLY_STATE} state or branch-local Boss-reply wait state`);
    else if (waits.length === 0 &&
        !controller &&
        unknownController !== undefined &&
        nearMisses.size === 0)
        advisory(`state ${unknownController.state.id}: Boss-reply wait obligation remains unproved without the direct-Captain result declaration`);
    if (controller) {
        for (const state of waits)
            findings.push(`controller machine declares a Boss-reply wait state ${state.id}`);
        for (const { kind, state } of works) {
            if (kind === 'player')
                findings.push(`controller machine declares delegated-player invocation at state ${state.id}`);
            if (kind === 'playbook')
                findings.push(`controller machine declares nested-playbook invocation at state ${state.id}`);
        }
    }
    const rootInterrupt = root.config.on?.[INTERRUPT_EVENT];
    const descendantInterrupts = states.filter(({ config }) => Object.hasOwn(config.on ?? {}, INTERRUPT_EVENT));
    if ((rootInterrupt === undefined ||
        (Array.isArray(rootInterrupt) && rootInterrupt.length === 0)) &&
        descendantInterrupts.length > 0) {
        const names = descendantInterrupts.map(({ id }) => id).join(', ');
        if (ordinary)
            findings.push(`machine declares no root ${INTERRUPT_EVENT} event for handlers at ${names}`);
        else if (!controller && nearMisses.size === 0)
            advisory(`machine: root ${INTERRUPT_EVENT} obligation for handlers at ${names} remains unproved without the direct-Captain result declaration`);
    }
    const publicIds = new Set(states.filter((state) => ownChildData(ownChildData(state.config.meta, 'playbook'), 'stateId') ===
        state.id ||
        state.config.id === state.id ||
        state.parent === root));
    const openEvent = object({});
    const actorEvent = (verb, id, output) => object({
        actorId: exact(id),
        type: exact(`xstate.${verb}.actor.${id}`),
        ...(output === undefined ? {} : { output }),
    });
    function reportArms(label, arms, deliverable, declared) {
        const selections = selectedArms(arms, deliverable, check);
        const declaredSelections = declared === undefined ? undefined : selectedArms(arms, declared, check);
        for (const [index, arm] of arms.entries()) {
            const armName = armLabel(label, arm);
            const possibleOnDomain = selections[index];
            if (possibleOnDomain === false) {
                const reason = possible(arm.guard.truth, openEvent, check.checkpoint) === false
                    ? 'its guard cannot accept an event'
                    : possible(arm.selected, openEvent, check.checkpoint) === false
                        ? 'an earlier arm excludes it'
                        : 'its guard and earlier arms exclude the deliverable completions';
                findings.push(`${armName} is impossible: ${reason}`);
                continue;
            }
            // Possible is deliberately weaker than proven: an unsupported predicate
            // and an exhausted valid-result set on an open boundary both leave work.
            const proofs = declaredSelections;
            if (possibleOnDomain === undefined ||
                (proofs?.[index] === undefined && proofs !== undefined)) {
                advisory(`${armName} remains unproved: local comparison limit reached`);
            }
            else if (proofs?.[index] === false) {
                advisory(`${armName} remains unproved: declared results do not select it and other deliverable events are open`);
            }
            else if (!(declared ?? deliverable).some((domain) => possible(arm.selected, domain, check.checkpoint, true) === true)) {
                advisory(`${armName} remains unproved: local facts do not establish selection after earlier arms`);
            }
        }
    }
    for (const state of [root, ...states]) {
        await check.yield();
        const prefix = state === root ? 'machine' : `state ${state.id}`;
        const { transitions, always, after } = state.resolved;
        for (const event of Object.keys(state.config.on ?? {})) {
            const list = transitionArms(transitions.get(event));
            const exactEvent = !event.includes('*')
                ? object({ type: exact(event) })
                : openEvent;
            reportArms(`${prefix}: ${event}`, list, [exactEvent]);
            if (state === root && event === INTERRUPT_EVENT)
                for (const arm of list)
                    if (arm.targets.some((target) => target === undefined || !publicIds.has(target)))
                        findings.push(`${armLabel(`machine: root ${INTERRUPT_EVENT}`, arm)} does not resolve to a declared public state identity`);
        }
        reportArms(`${prefix}: always`, transitionArms(always), [openEvent]);
        for (const [event, delay] of new Map(after.map((arm) => [arm.eventType, arm.delay]))) {
            reportArms(`${prefix}: after ${delay}`, transitionArms(transitions.get(event)), [object({ type: exact(event) })]);
        }
        if ([state.key, state.id, state.config.id].includes('failed') &&
            ownChildData(state.config.meta, 'playbook') !== undefined &&
            !tagged(state, 'playbook.parked'))
            findings.push(`recoverable failure state ${state.id} lacks playbook.parked tag`);
        const doneEvent = `xstate.done.state.${state.resolved.id}`;
        const joins = transitionArms(transitions.get(doneEvent));
        const doneState = object({ type: exact(doneEvent) });
        reportArms(`${prefix}: onDone`, joins, [doneState]);
        if (state.config.type === 'parallel') {
            if (controller)
                findings.push(`controller machine declares parallel state ${state.id}`);
            const priorRoles = new Set();
            for (const region of state.children) {
                const nodes = [region, ...descendants(region)];
                if (!nodes.some(({ config }) => config.type === 'final'))
                    findings.push(`parallel state ${state.id} region ${region.id} declares no final state`);
                const regionRoles = new Set(nodes.flatMap((node) => (invocations.get(node) ?? []).flatMap(({ role }) => role === undefined ? [] : [role.toLowerCase()])));
                for (const role of regionRoles) {
                    if (priorRoles.has(role))
                        findings.push(`parallel state ${state.id} repeats canonical role ${role}`);
                    priorRoles.add(role);
                }
            }
            const targetJoins = joins.filter((arm) => arm.targets.some((target) => target !== undefined));
            const label = `parallel state ${state.id}: onDone join`;
            if (targetJoins.length === 0)
                findings.push(`${label} has no target-bearing arm`);
            else if (targetJoins.every((arm) => possible(arm.selected, doneState, check.checkpoint) === false))
                findings.push(`${label} is impossible: ordered guards exclude every target-bearing arm`);
            else if (possible(rejectedBy(targetJoins, joins), doneState, check.checkpoint) !== false)
                advisory(`${label} remains unproved: local facts do not establish a target-bearing completion route`);
        }
        const stateInvocations = invocations.get(state) ?? [];
        for (const invocation of stateInvocations) {
            const owner = stateInvocations.length === 1
                ? prefix
                : `${prefix} invocation ${JSON.stringify(invocation.id)}`;
            const done = transitionArms(transitions.get(`xstate.done.actor.${invocation.id}`));
            const errors = transitionArms(transitions.get(`xstate.error.actor.${invocation.id}`));
            const cases = resultCases(invocation, controller, isCurrent ? check.contract : null);
            const domains = cases.map(({ output }) => actorEvent('done', invocation.id, output));
            const closed = invocation.kind === 'script' && domains.length > 0;
            reportArms(`${owner}: onDone`, done, closed ? domains : [actorEvent('done', invocation.id)], domains.length > 0 ? domains : undefined);
            reportArms(`${owner}: onError`, errors, [
                actorEvent('error', invocation.id),
            ]);
            if (['captain', 'player', 'script'].includes(invocation.kind) &&
                invocation.result === undefined)
                advisory(`${owner}: declared result continuations remain unproved without a fixed result map at the invocation binding`);
            const decision = controller && isControllerDecisionResult(invocation.result);
            const fallback = decision
                ? defensiveFallback(machine, state, done, errors)
                : undefined;
            const routes = new Map();
            const routeResults = new Map();
            for (const [index, result] of cases.entries()) {
                const domain = domains[index];
                const label = `${owner}: ${decision ? 'controller ' : ''}result ${JSON.stringify(result.name)}${result.detail === undefined ? '' : ` (${result.detail})`}`;
                const candidates = done.filter((arm) => (arm !== fallback?.arm || !fallback.proven) &&
                    continuation(state, arm) !== false);
                if (candidates.every((arm) => possible(arm.selected, domain, check.checkpoint) === false)) {
                    findings.push(`${label} has no accepting onDone continuation: ordered completion guards exclude every arm that exits or explicitly reenters the invocation`);
                    continue;
                }
                const confirmed = candidates.filter((arm) => arm !== fallback?.arm && continuation(state, arm) === true);
                if (possible(rejectedBy(confirmed, done), domain, check.checkpoint) !==
                    false) {
                    advisory(`${label}: accepting onDone continuation remains unproved under the declared completion facts`);
                    continue;
                }
                if (!decision)
                    continue;
                const route = confirmed.find((arm) => possible(arm.selected, domain, check.checkpoint, true) === true &&
                    possible(negateSelection(done, arm.index), domain, check.checkpoint) === false);
                if (route === undefined) {
                    advisory(`${label}: distinct action-arm selection remains unproved without a fixed ordered route`);
                    continue;
                }
                const prior = routes.get(result.name);
                if (prior !== undefined && prior !== route)
                    findings.push(`${label} selects onDone arm ${route.index + 1} instead of its previously established action arm ${prior.index + 1}`);
                else
                    routes.set(result.name, route);
                const earlierResult = routeResults.get(route);
                if (earlierResult !== undefined && earlierResult !== result.name)
                    findings.push(`${label} shares onDone arm ${route.index + 1} with controller result ${JSON.stringify(earlierResult)}`);
                else
                    routeResults.set(route, result.name);
            }
        }
    }
    await check.yield(true);
    return [...new Set(findings)];
}
/** A selection is absent when an earlier arm accepts or this guard rejects. */
function negateSelection(arms, index) {
    let rejected = arms[index].guard.rejects;
    for (let i = index - 1; i >= 0; i--)
        rejected = or(arms[i].guard.truth, and(arms[i].guard.rejects, rejected));
    return rejected;
}
/** A route outside the accepting set, including rejection by every guard. */
function rejectedBy(accepted, ordered) {
    const good = new Set(accepted);
    let rejected = true;
    for (let i = ordered.length - 1; i >= 0; i--) {
        const arm = ordered[i];
        rejected = good.has(arm)
            ? and(arm.guard.rejects, rejected)
            : or(arm.guard.truth, and(arm.guard.rejects, rejected));
    }
    return rejected;
}
const COVERAGE_TEST_TIMEOUT_MS = 5_000;
/** Legacy timeout API. The local check has no work limits based on settings. */
export function fsmCoverageTestTimeout(_fsmModule, coverage, controllerCompletionContract) {
    resolveCoverageBudget(coverage);
    resolveControllerCompletionContract(controllerCompletionContract);
    return COVERAGE_TEST_TIMEOUT_MS;
}
export function generateFsmCoverageTest(opts) {
    resolveCoverageBudget(opts.coverage);
    const contract = resolveControllerCompletionContract(opts.controllerCompletionContract);
    const basename = JSON.stringify(opts.basename)
        .replaceAll('\u2028', '\\u2028')
        .replaceAll('\u2029', '\\u2029');
    const sourceFile = JSON.stringify(opts.fsmSourceFile ?? `./${opts.basename}.fsm.ts`);
    return `// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Generated by slc (DR-071): local FSM coverage for ${basename}.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { checkFsmCoverage } from ${JSON.stringify(opts.verifyModule)};
import * as fsm from ${JSON.stringify(opts.fsmModule)};

describe(${JSON.stringify(`${opts.basename}: FSM coverage`)}, () => {
  it('satisfies the local transition contracts', async () => {
    const findings = await checkFsmCoverage(fsm, {
      controllerCompletionContract: ${JSON.stringify(contract)},
      sourceText: readFileSync(new URL(${sourceFile}, import.meta.url), 'utf8'),
${opts.artifactSchema === undefined ? '' : `      artifactSchema: ${opts.artifactSchema},\n`}      onAdvisory: (finding) => console.info(JSON.stringify({
        check: 'coverage',
        disposition: 'informational',
        finding,
      })),
    });
    expect(findings).toEqual([]);
  });
});
`;
}
export async function emitFsmCoverageTest(opts) {
    const content = generateFsmCoverageTest({
        ...opts,
        fsmModule: `./${opts.basename}.fsm.js`,
        verifyModule: opts.verifyModule ?? VERIFY_MODULE,
    });
    const fsmPath = join(opts.artifactDir, `${opts.basename}.fsm.ts`);
    const [module, sourceText] = await Promise.all([
        loadFsmModule(fsmPath),
        readFile(fsmPath, 'utf8'),
    ]);
    const findings = await checkFsmCoverage(module, { ...opts, sourceText });
    if (opts.write === undefined)
        await mkdir(opts.artifactDir, { recursive: true });
    const path = join(opts.artifactDir, `${opts.basename}.fsm.coverage.test.ts`);
    await (opts.write ?? writeFile)(path, content);
    return {
        path,
        diagnostics: findings.map((finding) => `fsm coverage: ${finding}`),
    };
}
