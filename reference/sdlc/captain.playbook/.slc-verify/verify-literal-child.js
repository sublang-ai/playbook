// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { types } from 'node:util';
function childSourceParser() {
    const load = createRequire(import.meta.url);
    try {
        const fromPlaybook = createRequire(load.resolve('@sublang/playbook/artifact-environment'));
        const babel = fromPlaybook('@babel/parser');
        const options = { plugins: ['typescript'] };
        return {
            program: (text) => babel.parse(text, { ...options, sourceType: 'unambiguous' }).program,
            expression: (text) => babel.parseExpression(text, options),
        };
    }
    catch (error) {
        if (error.code !== 'MODULE_NOT_FOUND')
            throw error;
    }
    // A relocated suite may have just the FSM's XState and its Vitest runner.
    // Use that runner's Vite parser for exactly the same literal syntax.
    const fromVitest = createRequire(load.resolve('vitest/package.json'));
    const { parseAst } = fromVitest('vite');
    function program(text) {
        const tree = parseAst(stripTypeScriptTypes(text));
        const pending = [tree];
        while (pending.length) {
            const value = pending.pop();
            if (!value || typeof value !== 'object')
                continue;
            for (const child of Object.values(value))
                pending.push(child);
            const node = value;
            if (node.type === 'ChainExpression') {
                const expression = node.expression;
                delete node.expression;
                Object.assign(node, expression);
            }
            else if (node.type === 'Property') {
                if (node.method || node.kind === 'get' || node.kind === 'set') {
                    Object.assign(node, node.value, {
                        type: 'ObjectMethod',
                        kind: node.kind === 'init' ? 'method' : node.kind,
                    });
                    delete node.value;
                }
                else
                    node.type = 'ObjectProperty';
            }
            else if (node.type === 'Literal') {
                const literal = node.value;
                node.type =
                    literal === null
                        ? 'NullLiteral'
                        : typeof literal === 'string'
                            ? 'StringLiteral'
                            : typeof literal === 'number'
                                ? 'NumericLiteral'
                                : typeof literal === 'boolean'
                                    ? 'BooleanLiteral'
                                    : 'UnsupportedLiteral';
                if (typeof literal === 'bigint')
                    node.value = String(literal);
                delete node.raw;
            }
        }
        return tree;
    }
    return {
        program,
        expression(text) {
            const [statement] = program('(' + text + ')').body;
            if (statement?.type !== 'ExpressionStatement')
                throw new SyntaxError('expected an expression');
            return statement.expression;
        },
    };
}
let parser;
function sourceParser() {
    return (parser ??= childSourceParser());
}
const functionSource = Function.prototype.toString;
const ordinaryJSON = JSON;
const stringify = JSON.stringify;
const join = Array.prototype.join;
const own = Object.getOwnPropertyDescriptor;
function plain(value) {
    return (typeof value === 'object' &&
        value !== null &&
        !types.isProxy(value) &&
        (Object.getPrototypeOf(value) === Object.prototype ||
            Object.getPrototypeOf(value) === null));
}
export function ownChildData(value, key) {
    return plain(value) ? own(value, key)?.value : undefined;
}
export function unwrapLiteralExpression(node) {
    while (node.type === 'TSAsExpression' ||
        node.type === 'TSSatisfiesExpression' ||
        node.type === 'TSNonNullExpression' ||
        node.type === 'TSTypeAssertion' ||
        node.type === 'ParenthesizedExpression') {
        node = node.expression;
    }
    return node;
}
const unwrap = unwrapLiteralExpression;
function childFunction(node) {
    return (node.type === 'ArrowFunctionExpression' ||
        node.type === 'FunctionExpression' ||
        (node.type === 'ObjectMethod' && node.kind === 'method'));
}
export function inspectLoadedFunction(input) {
    if (typeof input !== 'function' || types.isProxy(input))
        return undefined;
    const source = Reflect.apply(functionSource, input, []);
    if (source.length > 262_144)
        return undefined;
    const parser = sourceParser();
    try {
        const node = parser.expression(source);
        return childFunction(node) ? node : undefined;
    }
    catch {
        try {
            const node = parser.expression(`({${source}})`);
            if (node.type === 'ObjectExpression' && node.properties.length === 1) {
                const [method] = node.properties;
                if (childFunction(method))
                    return method;
            }
        }
        catch {
            // Bound and native functions have no inspectable source.
        }
        return undefined;
    }
}
const inputFunction = inspectLoadedFunction;
function nameOf(node) {
    if (node.type === 'Identifier')
        return node.name;
    if (node.type === 'StringLiteral')
        return node.value;
    if (node.type === 'NumericLiteral')
        return String(node.value);
    return undefined;
}
/** Inspect the final explicit data value, independent of earlier members. */
function property(object, name) {
    for (const member of [...object.properties].reverse()) {
        if (member.type === 'SpreadElement' || member.computed)
            return undefined;
        if (nameOf(member.key) !== name)
            continue;
        return member.type === 'ObjectProperty' ? member.value : undefined;
    }
    return null;
}
function objectOf(node) {
    const expression = node == null ? undefined : unwrap(node);
    return expression?.type === 'ObjectExpression' ? expression : undefined;
}
function childrenOf(node) {
    const isNode = (value) => typeof value === 'object' &&
        value !== null &&
        'type' in value &&
        'start' in value &&
        'end' in value;
    return Object.entries(node).flatMap(([key, value]) => {
        if (key.endsWith('Comments') || key === 'comments' || key === 'tokens')
            return [];
        return Array.isArray(value)
            ? value.filter(isNode)
            : isNode(value)
                ? [value]
                : [];
    });
}
function walk(node, visit) {
    const pending = [[node]];
    while (pending.length > 0) {
        const [current, parent] = pending.pop();
        if (visit(current, parent) === false)
            continue;
        for (const child of childrenOf(current))
            pending.push([child, current]);
    }
}
const syntaxOnly = new Set([
    'start',
    'end',
    'loc',
    'extra',
    'leadingComments',
    'trailingComments',
    'innerComments',
    'comments',
    'errors',
    'typeAnnotation',
    'typeParameters',
    'typeArguments',
    'returnType',
    'predicate',
]);
/** Compare JS syntax while ignoring erased TypeScript annotations and formatting. */
function functionFingerprint(fn) {
    const encode = (value) => {
        if (Array.isArray(value))
            return value.map(encode);
        if (value === null || typeof value !== 'object')
            return value;
        if ('type' in value && 'start' in value && 'end' in value) {
            const unwrapped = unwrap(value);
            if (unwrapped !== value)
                return encode(unwrapped);
        }
        return Object.fromEntries(Object.entries(value)
            .filter(([key, child]) => !syntaxOnly.has(key) && child != null && child !== false)
            .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
            .map(([key, child]) => [key, encode(child)]));
    };
    return stringify(encode(fn));
}
function builtinState() {
    return {
        join: own(Array.prototype, 'join')?.value === join &&
            Reflect.apply(functionSource, join, []) ===
                'function join() { [native code] }',
        stringify: own(globalThis, 'JSON')?.value === ordinaryJSON &&
            own(ordinaryJSON, 'stringify')?.value === stringify &&
            Reflect.apply(functionSource, stringify, []) ===
                'function stringify() { [native code] }' &&
            !own(Object.prototype, 'toJSON') &&
            !own(Array.prototype, 'toJSON'),
    };
}
function encodeJson(value, canonical = false) {
    let visits = 512;
    let bytes = 65_536;
    const encode = (part, depth) => {
        if (--visits < 0 || depth > 32)
            return undefined;
        if (part === null || typeof part !== 'object') {
            const text = stringify(part);
            bytes -= text.length;
            return bytes < 0 ? undefined : text;
        }
        if (Array.isArray(part)) {
            const elements = [];
            for (const value of part) {
                const element = encode(value, depth + 1);
                if (element === undefined)
                    return undefined;
                elements.push(element);
            }
            return `[${listText(elements, ',')}]`;
        }
        // Insertion into a plain data record supplies JavaScript's numeric-index order.
        const ordered = canonical
            ? Object.fromEntries(Object.keys(part)
                .sort()
                .map((key) => [key, part[key]]))
            : part;
        const members = [];
        for (const key of Object.keys(ordered)) {
            const member = encode(ordered[key], depth + 1);
            const name = stringify(key);
            bytes -= name.length;
            if (member === undefined || bytes < 0)
                return undefined;
            members.push(`${name}:${member}`);
        }
        return `{${listText(members, ',')}}`;
    };
    return encode(value, 0);
}
function jsonLiteral(node, local, depth = 0) {
    if (depth > 32)
        return undefined;
    node = unwrap(node);
    switch (node.type) {
        case 'TemplateLiteral':
            return node.expressions.length === 0
                ? (node.quasis[0].value.cooked ?? undefined)
                : undefined;
        case 'StringLiteral':
        case 'BooleanLiteral':
            return node.value;
        case 'NumericLiteral':
            return Number.isFinite(node.value) ? node.value : undefined;
        case 'NullLiteral':
            return null;
        case 'UnaryExpression':
            return node.operator === '-' &&
                node.argument.type === 'NumericLiteral' &&
                Number.isFinite(node.argument.value)
                ? -node.argument.value
                : undefined;
        case 'Identifier':
            return local.get(node.name);
        case 'ArrayExpression': {
            const values = [];
            for (const element of node.elements) {
                const value = element === null ? undefined : jsonLiteral(element, local, depth + 1);
                if (value === undefined)
                    return undefined;
                values.push(value);
            }
            return values;
        }
        case 'ObjectExpression': {
            const members = new Map();
            for (const member of node.properties) {
                if (member.type !== 'ObjectProperty' || member.computed)
                    return undefined;
                const key = nameOf(member.key);
                const value = jsonLiteral(member.value, local, depth + 1);
                if (key === undefined || key === '__proto__' || value === undefined)
                    return undefined;
                members.set(key, value);
            }
            return Object.fromEntries(members);
        }
        default:
            return undefined;
    }
}
function isStringList(value) {
    return (Array.isArray(value) &&
        value.every((element) => typeof element === 'string'));
}
function listText(list, separator) {
    let text = '';
    for (let index = 0; index < list.length; index++) {
        if (index > 0)
            text += separator;
        text += list[index];
    }
    return text;
}
function literalOperand(node, local, builtins) {
    node = unwrap(node);
    if (node.type === 'CallExpression' &&
        node.callee.type === 'MemberExpression' &&
        !node.callee.computed &&
        node.callee.property.type === 'Identifier' &&
        node.arguments.length === 1) {
        const { object, property } = node.callee;
        const argument = jsonLiteral(node.arguments[0], local);
        if (builtins.join &&
            property.name === 'join' &&
            typeof argument === 'string') {
            const list = jsonLiteral(object, local);
            if (isStringList(list) &&
                list.length <= 512 &&
                list.reduce((length, entry) => length + entry.length, Math.max(0, list.length - 1) * argument.length) <= 65_536)
                return { operand: list, text: listText(list, argument) };
        }
        if (builtins.stringify &&
            property.name === 'stringify' &&
            object.type === 'Identifier' &&
            object.name === 'JSON' &&
            !local.has('JSON') &&
            argument !== undefined) {
            const text = encodeJson(argument);
            return text === undefined ? undefined : { operand: argument, text };
        }
        return undefined;
    }
    const value = jsonLiteral(node, local);
    return value === undefined || (value !== null && typeof value === 'object')
        ? undefined
        : { operand: value, text: `${value}` };
}
function textExpression(node, local, builtins) {
    const evaluate = (expression, operand, depth) => {
        if (depth > 32)
            return undefined;
        expression = unwrap(expression);
        if (expression.type === 'TemplateLiteral') {
            const pieces = [];
            for (const [index, quasi] of expression.quasis.entries()) {
                if (quasi.value.cooked == null)
                    return undefined;
                pieces.push({ text: quasi.value.cooked });
                if (index === expression.expressions.length)
                    break;
                const substitution = literalOperand(expression.expressions[index], local, builtins);
                if (substitution === undefined)
                    return undefined;
                pieces.push(substitution);
            }
            return { string: true, pieces };
        }
        if (expression.type === 'BinaryExpression' && expression.operator === '+') {
            const left = evaluate(expression.left, true, depth + 1);
            const right = evaluate(expression.right, true, depth + 1);
            if (left === undefined ||
                right === undefined ||
                (!left.string && !right.string))
                return undefined;
            return { string: true, pieces: [...left.pieces, ...right.pieces] };
        }
        if (expression.type === 'StringLiteral' && !operand)
            return { string: true, pieces: [{ text: expression.value }] };
        const value = literalOperand(expression, local, builtins);
        if (value === undefined)
            return undefined;
        return {
            string: expression.type === 'CallExpression' ||
                typeof value.operand === 'string',
            pieces: [value],
        };
    };
    const evaluated = evaluate(node, false, 0);
    if (!evaluated?.string)
        return undefined;
    if (evaluated.pieces.reduce((sum, piece) => sum + piece.text.length, 0) >
        1_048_576)
        return undefined;
    return {
        bytes: listText(evaluated.pieces.map((piece) => piece.text), ''),
        pieces: evaluated.pieces,
    };
}
function closedFunction(fn) {
    if (fn.async ||
        fn.generator ||
        fn.params.some((param) => param.type !== 'Identifier'))
        return undefined;
    const local = new Map();
    let object;
    if (fn.body.type === 'BlockStatement') {
        const statements = fn.body.body;
        const exit = statements.at(-1);
        if (exit?.type !== 'ReturnStatement')
            return undefined;
        object = objectOf(exit.argument);
        for (const statement of statements.slice(0, -1)) {
            if (statement.type !== 'VariableDeclaration' ||
                statement.kind !== 'const')
                return undefined;
            for (const declaration of statement.declarations) {
                if (declaration.id.type !== 'Identifier' || declaration.init == null)
                    return undefined;
                const value = jsonLiteral(declaration.init, local);
                if (value === undefined)
                    return undefined;
                local.set(declaration.id.name, value);
            }
        }
    }
    else
        object = objectOf(fn.body);
    return object !== undefined && literalMembers(object, local)
        ? { object, local }
        : undefined;
}
function literalMembers(object, local) {
    const text = property(object, 'text');
    if (object.properties.filter((member) => member.type !== 'SpreadElement' && nameOf(member.key) === 'text').length > 1)
        return false;
    return object.properties.every((member) => member.type === 'ObjectProperty' &&
        !member.computed &&
        nameOf(member.key) !== '__proto__' &&
        (member.value === text || jsonLiteral(member.value, local) !== undefined));
}
function returnObjects(fn) {
    if (fn.async || fn.generator)
        return [];
    if (fn.body.type !== 'BlockStatement') {
        const returned = objectOf(fn.body);
        return returned === undefined ? [] : [returned];
    }
    // Outside the closed text grammar, prove only fields which are fixed on
    // every object return. A throwing path does not deliver a child input.
    if (fn.body.body.at(-1)?.type !== 'ReturnStatement')
        return [];
    const objects = [];
    let unknown = false;
    walk(fn.body, (node) => {
        if (childFunction(node) ||
            node.type === 'FunctionDeclaration' ||
            node.type === 'ClassDeclaration' ||
            node.type === 'ClassExpression')
            return false;
        if (node.type === 'ReturnStatement') {
            const returned = objectOf(node.argument);
            if (returned === undefined)
                unknown = true;
            else
                objects.push(returned);
        }
    });
    return unknown ? [] : objects;
}
function propertyOwner(node, parents) {
    const owner = node === undefined ? undefined : parents.get(node);
    return owner?.type === 'ObjectExpression' ? owner : undefined;
}
function directInputPath(input, parents, coverage) {
    let member = input.type === 'ObjectMethod' ? input : parents.get(input);
    while (member !== undefined && unwrap(member) === input && member !== input)
        member = parents.get(member);
    if ((member?.type !== 'ObjectProperty' && member?.type !== 'ObjectMethod') ||
        member.computed ||
        nameOf(member.key) !== 'input')
        return undefined;
    const invoke = propertyOwner(member, parents);
    const boundInput = invoke === undefined ? undefined : property(invoke, 'input');
    const source = invoke === undefined ? undefined : property(invoke, 'src');
    const actor = source?.type === 'StringLiteral' ? source.value : undefined;
    if (invoke === undefined ||
        (member === input
            ? [...invoke.properties]
                .reverse()
                .find((entry) => entry.type === 'SpreadElement' ||
                entry.computed ||
                nameOf(entry.key) === 'input') !== member
            : boundInput == null || unwrap(boundInput) !== input) ||
        (coverage
            ? actor !== 'captain' && actor !== 'player' && actor !== 'script'
            : actor !== 'playbook'))
        return undefined;
    const container = parents.get(invoke);
    const index = container?.type === 'ArrayExpression'
        ? container.elements.indexOf(invoke)
        : 0;
    if (index < 0 ||
        (container?.type === 'ArrayExpression' &&
            container.elements.some((element) => element === null || element.type === 'SpreadElement')))
        return undefined;
    const entry = container?.type === 'ArrayExpression' ? parents.get(container) : container;
    if (entry?.type !== 'ObjectProperty' ||
        entry.computed ||
        nameOf(entry.key) !== 'invoke')
        return undefined;
    let state = propertyOwner(entry, parents);
    if (state === undefined || property(state, 'invoke') !== entry.value)
        return undefined;
    const path = [];
    while (state !== undefined) {
        const item = parents.get(state);
        if (item?.type === 'CallExpression') {
            const callee = item.callee;
            const constructor = callee.type === 'MemberExpression' && !callee.computed
                ? nameOf(callee.property)
                : nameOf(callee);
            return (constructor === 'createMachine' ||
                callee.type === 'Identifier') &&
                item.arguments[0] === state &&
                path.length > 0
                ? {
                    key: stringify(coverage
                        ? [actor, ...path.reverse(), index]
                        : [...path.reverse(), index]),
                    root: item,
                }
                : undefined;
        }
        if (item?.type !== 'ObjectProperty' || item.computed)
            return undefined;
        const key = nameOf(item.key);
        if (key === undefined)
            return undefined;
        path.push(key);
        const states = propertyOwner(item, parents);
        const statesMember = states === undefined ? undefined : parents.get(states);
        if (statesMember?.type !== 'ObjectProperty' ||
            statesMember.computed ||
            nameOf(statesMember.key) !== 'states' ||
            property(states, key) !== state)
            return undefined;
        state = propertyOwner(statesMember, parents);
        if (state === undefined || property(state, 'states') !== states)
            return undefined;
    }
    return undefined;
}
function introducesBinding(node, parents) {
    for (let child = node, parent = parents.get(child); parent !== undefined; child = parent, parent = parents.get(child)) {
        switch (parent.type) {
            case 'VariableDeclarator':
                return child === parent.id;
            case 'CatchClause':
                return child === parent.param;
            case 'ObjectProperty':
                if (child !== parent.value)
                    return false;
                break;
            case 'ObjectPattern':
            case 'ArrayPattern':
            case 'RestElement':
                break;
            case 'AssignmentPattern':
                if (child !== parent.left)
                    return false;
                break;
            case 'FunctionDeclaration':
            case 'FunctionExpression':
                return child === parent.id || parent.params.includes(child);
            case 'ArrowFunctionExpression':
            case 'ObjectMethod':
            case 'ClassMethod':
            case 'ClassPrivateMethod':
                return parent.params.includes(child);
            case 'ClassDeclaration':
            case 'ClassExpression':
                return child === parent.id;
            case 'ImportSpecifier':
            case 'ImportDefaultSpecifier':
            case 'ImportNamespaceSpecifier':
                return child === parent.local;
            default:
                return false;
        }
    }
    return false;
}
/** The supplied revision can prove lexical origin, never replace loaded input. */
function inspectLiteralChildSource(sourceText, coverage = false) {
    const functions = new Map();
    const objects = new Map();
    const constants = new Map();
    const unshadowedGuards = new Set();
    const possibleGuards = [];
    const disabled = { join: false, stringify: false };
    const evidence = {
        functions,
        objects,
        constants,
        builtins: disabled,
        unshadowedGuards,
    };
    if (sourceText === undefined || sourceText.length > 2_097_152)
        return evidence;
    let program;
    const parser = sourceParser();
    try {
        program = parser.program(sourceText);
    }
    catch {
        return evidence;
    }
    const parents = new Map();
    const candidates = [];
    const bindings = new Map();
    const references = new Map();
    const machineConstructors = new Set();
    const setupConstructors = new Set();
    let jsonReference = false;
    let unknownUndefined = false;
    let directEval = false;
    walk(program, (node, parent) => {
        if (parent !== undefined)
            parents.set(node, parent);
        if (node.type === 'ObjectProperty' &&
            !node.computed &&
            nameOf(node.key) === 'input') {
            const input = unwrap(node.value);
            if (childFunction(input) || input.type === 'ObjectExpression')
                candidates.push(input);
        }
        if (node.type === 'ObjectMethod' &&
            !node.computed &&
            nameOf(node.key) === 'input')
            candidates.push(node);
        if (node.type === 'ImportDeclaration' && node.source.value === 'xstate') {
            for (const specifier of node.specifiers) {
                if (specifier.type !== 'ImportSpecifier' ||
                    specifier.importKind === 'type')
                    continue;
                if (nameOf(specifier.imported) === 'createMachine')
                    machineConstructors.add(specifier.local.name);
                if (nameOf(specifier.imported) === 'setup')
                    setupConstructors.add(specifier.local.name);
            }
        }
        if (coverage &&
            node.type === 'CallExpression' &&
            node.callee.type === 'Identifier' &&
            node.callee.name === 'eval')
            directEval = true;
        if (node.type !== 'Identifier')
            return;
        references.set(node.name, (references.get(node.name) ?? 0) + 1);
        if (coverage &&
            node.name === 'undefined' &&
            introducesBinding(node, parents))
            unknownUndefined = true;
        if ((parent?.type === 'VariableDeclarator' && parent.id === node) ||
            parent?.type === 'ImportSpecifier' ||
            parent?.type === 'ImportDefaultSpecifier' ||
            parent?.type === 'ImportNamespaceSpecifier' ||
            (parent?.type === 'FunctionDeclaration' &&
                (parent.id === node || parent.params.includes(node))) ||
            (parent?.type === 'FunctionExpression' && parent.id === node) ||
            parent?.type === 'RestElement' ||
            parent?.type === 'AssignmentPattern' ||
            (parent?.type === 'ObjectProperty' &&
                parent.value === node &&
                parents.get(parent)?.type === 'ObjectPattern') ||
            parent?.type === 'ArrayPattern' ||
            parent?.type === 'CatchClause' ||
            (parent !== undefined &&
                childFunction(parent) &&
                parent.params.includes(node)))
            bindings.set(node.name, (bindings.get(node.name) ?? 0) + 1);
        // A separate use of JSON could introduce a lexical binding or alias.
        if (node.name === 'JSON' &&
            !(parent?.type === 'MemberExpression' &&
                parent.object === node &&
                !parent.computed &&
                nameOf(parent.property) === 'stringify'))
            jsonReference = true;
    });
    const setupInstances = new Set();
    for (const statement of program.body) {
        const node = statement.type === 'ExportNamedDeclaration'
            ? statement.declaration
            : statement;
        if (node?.type !== 'VariableDeclaration' || node.kind !== 'const')
            continue;
        for (const row of node.declarations) {
            if (row.id.type !== 'Identifier' ||
                row.init == null ||
                bindings.get(row.id.name) !== 1)
                continue;
            const value = coverage ? undefined : jsonLiteral(row.init, constants);
            if (value !== undefined)
                constants.set(row.id.name, value);
            if (row.init.type === 'CallExpression' &&
                row.init.callee.type === 'Identifier' &&
                setupConstructors.has(row.init.callee.name))
                setupInstances.add(row.id.name);
        }
    }
    const exportedObjects = new Map();
    const defaultAliases = new Set();
    const namedAliases = new Map();
    let opaqueExport = false;
    for (const statement of program.body) {
        if (statement.type === 'ExportAllDeclaration')
            opaqueExport = true;
        if (statement.type === 'ExportDefaultDeclaration') {
            if (statement.declaration.type === 'Identifier')
                defaultAliases.add(statement.declaration.name);
            else
                opaqueExport = true;
        }
        if (statement.type !== 'ExportNamedDeclaration' ||
            statement.exportKind === 'type')
            continue;
        const exported = statement.declaration;
        const specifiers = statement.specifiers.filter((specifier) => specifier.type !== 'ExportSpecifier' ||
            nameOf(specifier.exported) !== 'coverageWitnesses');
        if (exported == null && specifiers.length === 0)
            continue;
        if (coverage && exported == null && statement.source == null) {
            for (const specifier of specifiers) {
                if (specifier.type === 'ExportSpecifier')
                    namedAliases.set(specifier.local.name, (namedAliases.get(specifier.local.name) ?? 0) + 1);
            }
            continue;
        }
        if (exported?.type === 'FunctionDeclaration')
            continue;
        const declarations = exported?.type === 'VariableDeclaration'
            ? exported.declarations.filter((declaration) => declaration.id.type !== 'Identifier' ||
                declaration.id.name !== 'coverageWitnesses')
            : undefined;
        if (declarations?.length === 0 && specifiers.length === 0)
            continue;
        if (exported?.type !== 'VariableDeclaration' ||
            exported.kind !== 'const' ||
            specifiers.length > 0) {
            opaqueExport = true;
            continue;
        }
        for (const declaration of declarations ?? []) {
            if (declaration.id.type !== 'Identifier' || declaration.init == null)
                opaqueExport = true;
            else if (!constants.has(declaration.id.name))
                exportedObjects.set(declaration.id.name, unwrap(declaration.init));
        }
    }
    const isSetup = (node) => node.type === 'CallExpression' &&
        node.callee.type === 'Identifier' &&
        setupConstructors.has(node.callee.name);
    const trusted = (exported) => {
        if (exported.type !== 'CallExpression')
            return false;
        const callee = exported.callee;
        return callee.type === 'Identifier'
            ? machineConstructors.has(callee.name)
            : callee.type === 'MemberExpression' &&
                !callee.computed &&
                nameOf(callee.property) === 'createMachine' &&
                (isSetup(callee.object) ||
                    (callee.object.type === 'Identifier' &&
                        setupInstances.has(callee.object.name)));
    };
    const machines = coverage
        ? [...exportedObjects].filter(([, value]) => trusted(value))
        : [...exportedObjects];
    if ((!coverage && opaqueExport) || machines.length !== 1)
        return evidence;
    const [[name, exported]] = machines;
    if (!coverage && [...defaultAliases].some((alias) => alias !== name))
        return evidence;
    // If module code can reach the exported machine through its binding, a
    // later replacement can give equal bytes or equal function syntax a different origin.
    if (!trusted(exported) ||
        references.get(name) !==
            1 + (defaultAliases.has(name) ? 1 : 0) + (namedAliases.get(name) ?? 0))
        return evidence;
    const resultReads = new Map();
    for (const candidate of candidates) {
        const binding = directInputPath(candidate, parents, coverage);
        if (binding?.root !== exported)
            continue;
        if (candidate.type === 'ObjectExpression') {
            if (!literalMembers(candidate, new Map()))
                continue;
            objects.set(binding.key, objects.has(binding.key) ? null : candidate);
        }
        else {
            const key = `${binding.key}:${functionFingerprint(candidate)}`;
            functions.set(key, functions.has(key) ? null : candidate);
            if (coverage) {
                for (const returned of returnObjects(candidate)) {
                    const result = coverageMember(returned, 'result');
                    const reference = result == null ? undefined : unwrap(result);
                    if (reference?.type === 'Identifier')
                        resultReads.set(reference.name, (resultReads.get(reference.name) ?? 0) + 1);
                }
            }
        }
    }
    // Only uses at recognized actor returns can carry the literal map forward.
    // An alias, write, export or direct eval makes the captured value unknown.
    if (coverage && !directEval) {
        for (const statement of program.body) {
            if (statement.type !== 'VariableDeclaration' ||
                statement.kind !== 'const')
                continue;
            for (const { id, init } of statement.declarations) {
                if (id.type !== 'Identifier' ||
                    init == null ||
                    unwrap(init).type !== 'ObjectExpression')
                    continue;
                const reads = resultReads.get(id.name);
                if (reads === undefined ||
                    bindings.get(id.name) !== 1 ||
                    references.get(id.name) !== reads + 1)
                    continue;
                const value = jsonLiteral(init, new Map());
                if (value !== undefined)
                    constants.set(id.name, value);
            }
        }
    }
    if (coverage && !unknownUndefined) {
        walk(exported, (node, parent) => {
            if (childFunction(node) &&
                parent?.type === 'ObjectProperty' &&
                parent.value === node &&
                !parent.computed &&
                nameOf(parent.key) === 'guard')
                possibleGuards.push(node);
        });
        for (const guard of possibleGuards)
            unshadowedGuards.add(functionFingerprint(guard));
    }
    const live = builtinState();
    evidence.builtins = {
        join: live.join,
        stringify: live.stringify && !jsonReference,
    };
    return evidence;
}
export function createChildInputInspector(sourceText) {
    const source = inspectLiteralChildSource(sourceText);
    return (input, path, index) => inspectChildInput(input, path, index, source);
}
/** The last own property; a spread can be skipped only if it cannot set it. */
function coverageMember(expression, name) {
    expression = unwrap(expression);
    if (expression.type === 'ConditionalExpression') {
        const left = coverageMember(expression.consequent, name);
        const right = coverageMember(expression.alternate, name);
        return left === null && right === null ? null : undefined;
    }
    if (expression.type !== 'ObjectExpression')
        return undefined;
    for (const member of [...expression.properties].reverse()) {
        if (member.type === 'SpreadElement') {
            const value = coverageMember(member.argument, name);
            if (value !== null)
                return value;
        }
        else if (member.computed || nameOf(member.key) === '__proto__')
            return undefined;
        else if (nameOf(member.key) === name)
            return member.type === 'ObjectProperty' ? member.value : undefined;
    }
    return null;
}
function readResultMap(value) {
    if (!plain(value))
        return undefined;
    const entries = [];
    for (const key of Reflect.ownKeys(value)) {
        const descriptor = own(value, key);
        if (typeof key !== 'string' ||
            !descriptor?.enumerable ||
            typeof descriptor.value !== 'string')
            return undefined;
        entries.push([key, descriptor.value]);
    }
    return Object.fromEntries(entries);
}
/** Recover only fields fixed at the exact loaded invocation binding. */
export function createCoverageInputInspector(sourceText) {
    const source = inspectLiteralChildSource(sourceText, true);
    function inspect(input, actor, path, index) {
        if (plain(input)) {
            const role = ownChildData(input, 'role');
            const player = ownChildData(input, 'player');
            return {
                role: typeof role === 'string' ? role : undefined,
                player: typeof player === 'string' ? player : undefined,
                delegated: Object.hasOwn(input, 'role') || Object.hasOwn(input, 'player'),
                result: readResultMap(ownChildData(input, 'result')),
                keepStdout: ownChildData(input, 'keepStdout') === true,
            };
        }
        const fn = inputFunction(input);
        if (fn === undefined)
            return {};
        const returns = returnObjects(fn);
        if (returns.length === 0)
            return {};
        const original = source.functions.get(`${stringify([actor, ...path, index])}:${functionFingerprint(fn)}`);
        const constants = original == null ? new Map() : source.constants;
        const fixed = (name) => {
            const values = returns.map((row) => {
                const property = coverageMember(row, name);
                return property == null ? undefined : jsonLiteral(property, constants);
            });
            if (values[0] === undefined)
                return undefined;
            const canonical = stringify(values[0]);
            return values.every((value) => stringify(value) === canonical)
                ? values[0]
                : undefined;
        };
        const role = fixed('role');
        const player = fixed('player');
        return {
            role: typeof role === 'string' ? role : undefined,
            player: typeof player === 'string' ? player : undefined,
            delegated: returns.every((row) => ['role', 'player'].some((name) => coverageMember(row, name) != null)),
            result: readResultMap(fixed('result')),
            keepStdout: fixed('keepStdout') === true ||
                (returns.every((row) => coverageMember(row, 'keepStdout') === null)
                    ? false
                    : undefined),
        };
    }
    inspect.allowsUndefined = (fn) => source.unshadowedGuards.size > 0 &&
        source.unshadowedGuards.has(functionFingerprint(fn));
    return inspect;
}
const METADATA = [
    'stateId',
    'sourceItem',
    'playbookId',
    'playbookIdContext',
    'textContext',
];
function inspectChildInput(input, path, index, source) {
    const fields = {};
    const unknown = new Set();
    if (plain(input)) {
        for (const name of [...METADATA, 'text']) {
            const descriptor = own(input, name);
            if (descriptor !== undefined && !('value' in descriptor))
                unknown.add(name);
            else if (descriptor !== undefined)
                fields[name] = descriptor.value;
        }
        const bytes = fields.text;
        const candidate = source.objects.get(stringify([...path, index]));
        const expression = candidate == null ? undefined : property(candidate, 'text');
        const derived = typeof bytes === 'string' &&
            expression != null &&
            METADATA.every((key) => {
                const value = property(candidate, key);
                return (value !== undefined &&
                    (value === null
                        ? !Object.hasOwn(fields, key)
                        : Object.is(jsonLiteral(value, new Map()), fields[key])));
            })
            ? textExpression(expression, new Map(), source.builtins)
            : undefined;
        return {
            fields,
            unknown,
            ...(typeof bytes === 'string'
                ? { text: derived?.bytes === bytes ? derived : { bytes } }
                : {}),
        };
    }
    const fn = inputFunction(input);
    if (fn === undefined)
        return {
            fields,
            unknown: new Set([...METADATA, 'text']),
            invalid: input == null ||
                (typeof input !== 'function' && typeof input !== 'object'),
        };
    const original = source.functions.get(`${stringify([...path, index])}:${functionFingerprint(fn)}`);
    const closed = closedFunction(fn);
    const local = closed?.local ?? new Map();
    const constants = original == null ? local : new Map([...source.constants, ...local]);
    const returns = returnObjects(fn);
    const presentNull = Symbol('literal null metadata');
    for (const key of METADATA) {
        const values = returns.map((object) => {
            const node = property(object, key);
            if (node == null)
                return node;
            const value = jsonLiteral(node, constants);
            return value === null ? presentNull : value;
        });
        if (values.length === 0 ||
            values[0] === undefined ||
            values.some((value) => !Object.is(value, values[0])))
            unknown.add(key);
        else if (values[0] !== null)
            fields[key] = values[0] === presentNull ? null : values[0];
    }
    const expression = closed === undefined ? undefined : property(closed.object, 'text');
    const sameRealm = Object.getPrototypeOf(input) === Function.prototype;
    const text = expression != null && original != null
        ? textExpression(expression, local, {
            join: sameRealm && source.builtins.join,
            stringify: sameRealm &&
                source.builtins.stringify &&
                !fn.params.some((param) => param.type === 'Identifier' && param.name === 'JSON'),
        })
        : undefined;
    if (text !== undefined)
        fields.text = text.bytes;
    else if (expression !== null) {
        const literal = expression == null ? undefined : jsonLiteral(expression, local);
        if (literal !== undefined && typeof literal !== 'string')
            fields.text = literal;
        else
            unknown.add('text');
    }
    return { fields, unknown, text };
}
const TOKEN = /<[^\s<>`]+>/g;
const STANDALONE = /^> (<[^\s<>`]+>)$/;
const LABELLED = /^> [^<>\r\n]+: (<[^\s<>`]+>)$/;
function escaped(text, index) {
    let start = index;
    while (start > 0 && text[start - 1] === '\\')
        start--;
    return (index - start) % 2 !== 0;
}
function codeSpans(prompt) {
    const markers = [...prompt.matchAll(/`+/g)];
    const spans = [];
    for (let index = 0; index < markers.length; index++) {
        const marker = markers[index];
        if (escaped(prompt, marker.index))
            continue;
        const end = markers.findIndex((other, offset) => offset > index && other[0].length === marker[0].length);
        if (end < 0)
            continue;
        spans.push([marker.index, markers[end].index + marker[0].length]);
        index = end;
    }
    return spans;
}
function relayTemplate(prompt) {
    const code = codeSpans(prompt);
    const parts = [];
    const slots = [];
    let start = 0;
    for (const line of prompt.split(/(?<=\n)/)) {
        const separator = /\r?\n$/.exec(line)?.[0] ?? '';
        const content = line.slice(0, line.length - separator.length);
        const standalone = STANDALONE.exec(content)?.[1];
        const labelled = LABELLED.exec(content)?.[1];
        let cursor = 0;
        let optional;
        for (const match of content.matchAll(TOKEN)) {
            const offset = start + match.index;
            if (escaped(content, match.index) ||
                code.some(([left, right]) => left <= offset && offset < right))
                continue;
            const token = match[0];
            const kind = token === standalone
                ? 'standalone'
                : token === labelled
                    ? 'labelled'
                    : 'inline';
            const slot = { token, kind, index: slots.length };
            slots.push(slot);
            if (kind !== 'inline') {
                optional = { slot, skip: 0 };
                parts.push(optional);
            }
            parts.push({ literal: content.slice(cursor, match.index) }, { slot });
            cursor = match.index + token.length;
        }
        parts.push({ literal: content.slice(cursor) });
        if (separator !== '')
            parts.push({ literal: separator, separator: true });
        if (optional !== undefined)
            optional.skip = parts.length;
        start += line.length;
    }
    return { parts, slots };
}
/** A local alignment admits opaque values so that missing origin evidence
 * cannot turn into a mismatch. Omitted lines contribute no operand evidence. */
function alignTemplate(parts, text, visit) {
    if (parts.length > 512)
        return false;
    const locations = [];
    let remaining = 4096;
    const tail = new Map();
    for (let position = parts.length - 1; position >= 0; position--) {
        const part = parts[position];
        if ('skip' in part) {
            const following = part.skip === parts.length ? [] : tail.get(part.skip);
            if (following !== undefined)
                tail.set(position, [part.slot, ...following]);
        }
        else if ('literal' in part && (part.literal === '' || part.separator)) {
            const following = position + 1 === parts.length ? [] : tail.get(position + 1);
            if (following !== undefined)
                tail.set(position, following);
        }
    }
    const walk = (position, offset, trailingOmission) => {
        if (remaining-- <= 0)
            return;
        if (position === parts.length) {
            if (offset === text.length && !trailingOmission)
                visit(locations);
            return;
        }
        const trailing = tail.get(position);
        if (offset === text.length && trailing?.length && !trailingOmission) {
            for (const slot of trailing)
                locations[slot.index] = 'omitted';
            visit(locations);
        }
        const part = parts[position];
        if ('skip' in part) {
            locations[part.slot.index] = 'omitted';
            walk(part.skip, offset, true);
        }
        else if ('literal' in part) {
            if (text.startsWith(part.literal, offset))
                walk(position + 1, offset + part.literal.length, part.separator || part.literal === '' ? trailingOmission : false);
        }
        else {
            let following = position + 1;
            while (following < parts.length &&
                'literal' in parts[following] &&
                parts[following].literal === '')
                following++;
            const next = parts[following];
            const anchor = next !== undefined && 'literal' in next ? next.literal : '';
            const tryEnd = (end) => {
                locations[part.slot.index] = { start: offset, end };
                walk(position + 1, end, false);
            };
            if (next === undefined)
                tryEnd(text.length);
            else if (anchor !== '') {
                for (let end = text.indexOf(anchor, offset); end >= 0 && remaining > 0; end = text.indexOf(anchor, end + 1))
                    tryEnd(end);
                if (tail.get(position + 1)?.length)
                    tryEnd(text.length);
            }
            else {
                for (let end = offset; end <= text.length && remaining > 0; end++)
                    tryEnd(end);
            }
        }
        // A whole line may also be present, including when its value is empty.
        if ('skip' in part)
            walk(position + 1, offset, trailingOmission);
    };
    walk(0, 0, false);
    return remaining > 0;
}
function quotedTextMatches(value, actual) {
    const segments = value.split(/(\r?\n)/);
    let cursor = 0;
    for (let index = 0; index < segments.length; index++) {
        const segment = segments[index];
        if (index > 0 && index % 2 === 0) {
            if (actual[cursor++] !== '>')
                return false;
            if (actual[cursor] === ' ')
                cursor++;
            else if (segment !== '')
                return false;
        }
        if (!actual.startsWith(segment, cursor))
            return false;
        cursor += segment.length;
    }
    return actual.length === cursor;
}
function permissibleText(value) {
    if (value === null || typeof value !== 'object')
        return [{ text: String(value), quotedOnly: false }];
    const encoded = encodeJson(value, true);
    if (encoded === undefined)
        return [];
    const forms = [{ text: encoded, quotedOnly: true }];
    if (isStringList(value))
        forms.push({ text: listText(value, ', '), quotedOnly: false });
    return forms;
}
export function checkLiteralChildText(prompt, actual) {
    const { parts, slots } = relayTemplate(prompt);
    const findings = [];
    const advisories = [];
    const unresolved = (tokens, reason) => {
        const names = [...new Set(tokens)];
        advisories.push(`could not prove the complete expanded GEARS child-input composition${names.length ? `: ${names.join(', ')}` : ''}; ${reason}`);
    };
    const names = slots.map((slot) => slot.token);
    if (actual === undefined) {
        unresolved(names, 'the effective invocation has no supported closed text evidence');
        return { findings, advisories };
    }
    const drift = 'does not preserve the complete GEARS child-input template';
    if (slots.length === 0) {
        if (prompt !== actual.bytes)
            findings.push(drift);
        return { findings, advisories };
    }
    const candidates = new Map();
    let offset = 0;
    for (const piece of actual.pieces ?? []) {
        const end = offset + piece.text.length;
        if (piece.operand !== undefined) {
            const key = `${offset}:${end}`;
            const current = candidates.get(key) ?? [];
            current.push(piece.operand);
            candidates.set(key, current);
        }
        offset = end;
    }
    // A closed expression establishes the origin of every fragment. Only
    // final bytes are known for a computed property without source evidence.
    const closed = actual.pieces !== undefined;
    const rawCopies = new Set();
    if (closed && actual.bytes === prompt) {
        for (const slot of slots) {
            if (slot.kind !== 'inline')
                rawCopies.add(slot.token);
        }
        for (const token of rawCopies)
            findings.push(`leaves quoted child-input relay ${token} unresolved`);
    }
    const operandAt = (location) => {
        if (location === 'omitted')
            return undefined;
        const operands = candidates.get(`${location.start}:${location.end}`);
        return operands?.length === 1 ? operands[0] : undefined;
    };
    const groups = new Map();
    for (const slot of slots) {
        const group = groups.get(slot.token) ?? [];
        group.push(slot);
        groups.set(slot.token, group);
    }
    let alignments = 0;
    const candidateSlots = new Map();
    let best = -1;
    let first = [];
    const ambiguous = new Set();
    const complete = alignTemplate(parts, actual.bytes, (locations) => {
        let score = 0;
        for (const slot of slots) {
            const location = locations[slot.index];
            if (location === 'omitted' || operandAt(location) === undefined)
                continue;
            score++;
            const key = `${location.start}:${location.end}`;
            const matches = candidateSlots.get(key) ?? new Set();
            matches.add(slot);
            candidateSlots.set(key, matches);
        }
        if (score < best)
            return;
        if (score > best) {
            best = score;
            alignments = 0;
            ambiguous.clear();
        }
        if (++alignments === 1)
            first = [...locations];
        else {
            for (const slot of slots) {
                const old = first[slot.index];
                const current = locations[slot.index];
                if (old === 'omitted' || current === 'omitted'
                    ? old !== current
                    : old.start !== current.start || old.end !== current.end)
                    ambiguous.add(slot.token);
            }
        }
    });
    if (!complete)
        unresolved(names, 'the local template alignment limit was reached');
    else if (alignments === 0)
        findings.push(drift);
    if (!complete || alignments === 0)
        return { findings, advisories };
    for (const matches of candidateSlots.values()) {
        if (matches.size > 1)
            for (const slot of matches)
                ambiguous.add(slot.token);
    }
    let keptEmptyLabel = false;
    let omittedEmptyLabel = false;
    const unknown = new Set([...ambiguous].filter((token) => !rawCopies.has(token)));
    for (const [token, occurrences] of groups) {
        if (ambiguous.has(token))
            continue;
        const observations = occurrences.map((slot) => {
            const location = first[slot.index];
            const value = operandAt(location);
            return {
                slot,
                text: location === 'omitted'
                    ? undefined
                    : actual.bytes.slice(location.start, location.end),
                forms: value === undefined ? undefined : permissibleText(value),
            };
        });
        const known = observations.flatMap(({ forms }) => forms === undefined ? [] : [forms]);
        const copies = rawCopies.has(token) ||
            (closed &&
                observations.some(({ slot, text }) => slot.kind !== 'inline' && text === token));
        if (copies && !rawCopies.has(token))
            findings.push(`leaves quoted child-input relay ${token} unresolved`);
        if (known.length === 0) {
            if (!copies &&
                observations.some(({ text, slot }) => text !== token || slot.kind !== 'inline'))
                unknown.add(token);
            continue;
        }
        if (known.some((forms) => forms.length === 0)) {
            unknown.add(token);
            continue;
        }
        const matches = ({ slot, text: actual }, forms) => forms.some(({ text, quotedOnly }) => {
            if (actual === undefined)
                return text === '';
            if (slot.kind === 'inline')
                return !quotedOnly && actual === text;
            return quotedTextMatches(text, actual);
        });
        // One value must explain the whole token, even when different operand
        // types render alike. It cannot excuse another operand's bad rendering.
        const common = known.find((forms) => observations.every((observation) => matches(observation, forms)));
        if (!common || observations.some((o) => o.forms && !matches(o, o.forms))) {
            if (!copies)
                findings.push(`${drift} at relay ${token}`);
            continue;
        }
        if (common.some(({ text }) => text === '')) {
            for (const observation of observations) {
                if (observation.slot.kind !== 'labelled')
                    continue;
                if (observation.text === undefined)
                    omittedEmptyLabel = true;
                else if (observation.text === '')
                    keptEmptyLabel = true;
            }
        }
    }
    if (keptEmptyLabel && omittedEmptyLabel)
        findings.push('mixes kept and omitted empty labelled child-input relay lines');
    if (unknown.size > 0)
        unresolved([...unknown], 'the authored slot cannot be assigned a unique literal operand');
    return { findings, advisories };
}
