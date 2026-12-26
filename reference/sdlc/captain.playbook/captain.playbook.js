// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Linked by slc `link` (FSM-to-Runtime Linking).
// Linker inputs:
//   - FSM artifact: ./captain.fsm.ts (export `captainMachine`)
//   - Link target: @sublang/playbook/runtime (contract types),
//     @sublang/playbook/xstate-runtime (shared factory, artifact schema 4, runtime ABI 1)
//   - Boss-event mapping: deterministic controller mapping through the linked
//     options' controller port (`resolveParsedTurn`); no classifier judge call
//   - Captain strategy: hidden controller form — control-JSON decision with one
//     corrective re-ask, one controller-port submission per validated selection
//   - Link option `controllerPort`: the host's controller port and the public
//     names this module exports for it
import { createXStatePlaybookRuntime, defaultComposeCaptainPrompt, parseJudgeJson, snapshotJsonValue, } from '@sublang/playbook/xstate-runtime';
import { captainMachine } from './captain.fsm.js';
function isPlainRecord(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
function isNonBlank(value) {
    return typeof value === 'string' && value.trim() !== '';
}
function has(record, key) {
    return Object.prototype.hasOwnProperty.call(record, key);
}
function unknownKey(record, allowed) {
    return Object.keys(record).find(key => !allowed.includes(key));
}
function validateController(value) {
    if (typeof value !== 'object' || value === null) {
        throw new TypeError('captain options: `controller` must be the host controller port');
    }
    const port = value;
    if (typeof port.submit !== 'function') {
        throw new TypeError('captain options: `controller.submit` must be a function');
    }
    if (port.resolveParsedTurn !== undefined && typeof port.resolveParsedTurn !== 'function') {
        throw new TypeError('captain options: `controller.resolveParsedTurn` must be a function when supplied');
    }
    return value;
}
function validateCatalog(value) {
    if (!Array.isArray(value)) {
        throw new TypeError('captain options: `enabledPlaybooks` must be an array');
    }
    const ids = new Set();
    const entries = [];
    value.forEach((entry, index) => {
        const at = `captain options: enabledPlaybooks[${index}]`;
        if (!isPlainRecord(entry))
            throw new TypeError(`${at} must be a plain object`);
        const extra = unknownKey(entry, ['id', 'command', 'intent']);
        if (extra !== undefined)
            throw new TypeError(`${at} has undeclared key "${extra}"`);
        const { id, command, intent } = entry;
        if (!isNonBlank(id) || !isNonBlank(command) || !isNonBlank(intent)) {
            throw new TypeError(`${at} requires non-empty string \`id\`, \`command\`, and \`intent\``);
        }
        if (ids.has(id))
            throw new TypeError(`${at} repeats id "${id}"`);
        ids.add(id);
        entries.push(Object.freeze({ id, command, intent }));
    });
    return Object.freeze(entries);
}
/**
 * Validates the configured options without constructing a runtime. Every
 * member but the live controller port is captured as detached plain JSON; the
 * port's shape is checked and its reference kept.
 */
export function validateOptions(value) {
    let controller;
    let hasController = false;
    let jsonPart = value === undefined ? {} : value;
    if (isPlainRecord(jsonPart) && has(jsonPart, 'controller')) {
        const descriptor = Object.getOwnPropertyDescriptor(jsonPart, 'controller');
        if (descriptor === undefined || !('value' in descriptor)) {
            throw new TypeError('captain options: `controller` must be a data property');
        }
        controller = descriptor.value;
        hasController = true;
        const rest = {};
        for (const key of Reflect.ownKeys(jsonPart)) {
            if (key === 'controller')
                continue;
            Object.defineProperty(rest, key, Object.getOwnPropertyDescriptor(jsonPart, key));
        }
        jsonPart = rest;
    }
    const snapshot = snapshotJsonValue(jsonPart, 'captain options');
    if (!isPlainRecord(snapshot)) {
        throw new TypeError('captain options must be a plain object');
    }
    const extra = unknownKey(snapshot, ['enabledPlaybooks']);
    if (extra !== undefined) {
        throw new TypeError(`captain options: undeclared option "${extra}"`);
    }
    if (!has(snapshot, 'enabledPlaybooks')) {
        throw new TypeError('captain options: `enabledPlaybooks` is required');
    }
    if (!hasController) {
        throw new TypeError('captain options: `controller` is required');
    }
    return Object.freeze({
        enabledPlaybooks: validateCatalog(snapshot.enabledPlaybooks),
        controller: validateController(controller),
    });
}
const ATTACHMENT_ID = /^sha256:[0-9a-f]{64}$/;
function attachmentIdsFault(value) {
    if (!Array.isArray(value))
        return '`attachmentIds` must be an array';
    const seen = new Set();
    for (const id of value) {
        if (typeof id !== 'string' || !ATTACHMENT_ID.test(id)) {
            return 'every `attachmentIds` entry must be exactly `sha256:` followed by 64 lowercase hexadecimal digits';
        }
        if (seen.has(id))
            return '`attachmentIds` entries must be unique';
        seen.add(id);
    }
    return undefined;
}
/**
 * Validates one decision reply against the decision state's declared result
 * contract: a known action, its required payload fields, and a target in the
 * host's catalog that is never this playbook itself. Undeclared members —
 * text carried on `deliver`, for instance — are ignored, never submitted.
 */
function parseSelection(candidate, declared, catalog, selfPlaybookId) {
    if (!isPlainRecord(candidate)) {
        return { fault: 'the reply holds no JSON object `{ "action": …, … }`' };
    }
    const action = candidate.action;
    if (typeof action !== 'string') {
        return { fault: 'the reply is missing the required field `action`' };
    }
    if (!has(declared, action)) {
        return { fault: `the reply selects the undeclared action "${action}"` };
    }
    const missing = (field) => ({
        fault: `the "${action}" selection is missing the required field \`${field}\``,
    });
    const target = () => {
        const playbookId = candidate.playbookId;
        if (!isNonBlank(playbookId))
            return undefined;
        return playbookId;
    };
    const targetFault = (playbookId) => {
        if (playbookId === selfPlaybookId) {
            return `the "${action}" selection names this Captain playbook itself as its target`;
        }
        if (!catalog.some(entry => entry.id === playbookId)) {
            return `the "${action}" selection names "${playbookId}", which is not an id in the catalog of enabled playbooks`;
        }
        return undefined;
    };
    const attachments = () => {
        if (!has(candidate, 'attachmentIds'))
            return {};
        const fault = attachmentIdsFault(candidate.attachmentIds);
        return fault === undefined
            ? { ids: [...candidate.attachmentIds] }
            : { fault: `the "${action}" selection is invalid: ${fault}` };
    };
    switch (action) {
        case 'respond': {
            if (!isNonBlank(candidate.text))
                return missing('text');
            return { selection: { action, text: candidate.text } };
        }
        case 'resume': {
            const playbookId = target();
            if (playbookId === undefined)
                return missing('playbookId');
            const fault = targetFault(playbookId);
            return fault === undefined ? { selection: { action, playbookId } } : { fault };
        }
        case 'start':
        case 'switch': {
            const playbookId = target();
            if (playbookId === undefined)
                return missing('playbookId');
            const fault = targetFault(playbookId);
            if (fault !== undefined)
                return { fault };
            if (!isNonBlank(candidate.input))
                return missing('input');
            const attached = attachments();
            if (attached.fault !== undefined)
                return { fault: attached.fault };
            return {
                selection: {
                    action,
                    playbookId,
                    input: candidate.input,
                    ...(attached.ids === undefined ? {} : { attachmentIds: attached.ids }),
                },
            };
        }
        case 'deliver': {
            const attached = attachments();
            if (attached.fault !== undefined)
                return { fault: attached.fault };
            return {
                selection: {
                    action,
                    ...(attached.ids === undefined ? {} : { attachmentIds: attached.ids }),
                },
            };
        }
        case 'runtime': {
            if (!isNonBlank(candidate.actionId))
                return missing('actionId');
            return { selection: { action, actionId: candidate.actionId } };
        }
        case 'dismiss':
        case 'recover':
            return { selection: { action } };
        default:
            return { fault: `the reply selects the undeclared action "${action}"` };
    }
}
function parseDecisionReply(reply, declared, catalog, selfPlaybookId) {
    let candidate;
    try {
        candidate = parseJudgeJson(reply);
    }
    catch {
        candidate = undefined;
    }
    return parseSelection(candidate, declared, catalog, selfPlaybookId);
}
const REPLY_CONTRACT = [
    'Reply with exactly one JSON object and no other text, in one of these forms:',
    '{ "action": "respond", "text": … }',
    '{ "action": "resume", "playbookId": … }',
    '{ "action": "start", "playbookId": …, "input": … } — optionally with "attachmentIds": [...]',
    '{ "action": "switch", "playbookId": …, "input": … } — optionally with "attachmentIds": [...]',
    '{ "action": "dismiss" }',
    '{ "action": "deliver" } — optionally with "attachmentIds": [...]',
    '{ "action": "runtime", "actionId": … }',
    '{ "action": "recover" }',
    'A `playbookId` names only an id in the catalog of enabled playbooks and never this Captain playbook itself.',
].join('\n');
/** The one corrective re-ask: the rejection reason and the restated reply contract. */
function composeCorrectivePrompt(prompt, fault) {
    return `${prompt}\n\nYour previous reply was rejected: ${fault}.\n${REPLY_CONTRACT}`;
}
/**
 * Validates the host's settlement in exactly the `SettlementEvidence` form and
 * returns it as the settlement the decision state's result carries. Any other
 * form is a control-plane failure.
 */
function settlementFromEvidence(value) {
    const refuse = (detail) => {
        throw new TypeError(`captain controller port returned an invalid settlement: ${detail}`);
    };
    let evidence;
    try {
        evidence = snapshotJsonValue(value, 'controller settlement');
    }
    catch (error) {
        return refuse(error instanceof Error ? error.message : 'not plain JSON');
    }
    if (!isPlainRecord(evidence))
        return refuse('not a plain object');
    const extra = unknownKey(evidence, ['status', 'facts', 'reason', 'receipt', 'leafStateSummary']);
    if (extra !== undefined)
        return refuse(`undeclared member "${extra}"`);
    const { status, facts, reason, receipt, leafStateSummary } = evidence;
    if (status !== 'ok' && status !== 'rejected' && status !== 'failed') {
        return refuse('`status` must be "ok", "rejected", or "failed"');
    }
    if (!Array.isArray(facts) || !facts.every(f => typeof f === 'string')) {
        return refuse('`facts` must be an array of strings');
    }
    if (reason !== undefined && typeof reason !== 'string') {
        return refuse('`reason` must be a string when present');
    }
    if (leafStateSummary !== undefined && typeof leafStateSummary !== 'string') {
        return refuse('`leafStateSummary` must be a string when present');
    }
    let settledReceipt;
    if (receipt !== undefined) {
        if (!isPlainRecord(receipt))
            return refuse('`receipt` must be a plain object when present');
        const receiptExtra = unknownKey(receipt, ['disposition', 'reason', 'error']);
        if (receiptExtra !== undefined)
            return refuse(`undeclared receipt member "${receiptExtra}"`);
        const disposition = receipt.disposition;
        if (disposition !== 'executed' && disposition !== 'rejected' && disposition !== 'failed') {
            return refuse('`receipt.disposition` must be "executed", "rejected", or "failed"');
        }
        const receiptReason = receipt.reason;
        if (receiptReason !== undefined && typeof receiptReason !== 'string') {
            return refuse('`receipt.reason` must be a string when present');
        }
        const receiptError = receipt.error;
        let compactError;
        if (receiptError !== undefined) {
            if (!isPlainRecord(receiptError) ||
                unknownKey(receiptError, ['name', 'message']) !== undefined ||
                typeof receiptError.name !== 'string' ||
                typeof receiptError.message !== 'string') {
                return refuse('`receipt.error` must be exactly `{ name, message }` strings when present');
            }
            compactError = { name: receiptError.name, message: receiptError.message };
        }
        settledReceipt = {
            disposition,
            ...(receiptReason === undefined ? {} : { reason: receiptReason }),
            ...(compactError === undefined ? {} : { error: compactError }),
        };
    }
    return {
        status,
        outcomeReport: [...facts],
        ...(reason === undefined ? {} : { rejectionReason: reason }),
        ...(settledReceipt === undefined ? {} : { receipt: settledReceipt }),
        leafState: leafStateSummary === undefined ? null : leafStateSummary,
    };
}
/** One hidden controller call; an empty `ok` result is re-asked exactly once. */
async function hiddenCall(run, prompt) {
    let result;
    try {
        result = await run.callCaptain(prompt, { visibility: 'hidden' });
    }
    catch (error) {
        if (!run.isEmptyOkRetry(error))
            throw error;
        run.signal.throwIfAborted();
        result = await run.callCaptain(prompt, { visibility: 'hidden' });
    }
    return result.finalText ?? '';
}
/** Submits one validated selection once and takes the settlement as the only evidence. */
async function submit(run, selection) {
    run.signal.throwIfAborted();
    const evidence = await run.options.controller.submit(selection, run.signal);
    run.signal.throwIfAborted();
    return settlementFromEvidence(evidence);
}
async function decide(run, input) {
    const parsed = input.parsedDecision;
    let selection;
    if (parsed !== undefined) {
        // A parse-resolved acting turn: the injected decision is the turn's
        // decision and no decision call occurs.
        selection = parsed;
    }
    else {
        const catalog = run.options.enabledPlaybooks;
        const self = run.session.playbookId;
        let outcome = parseDecisionReply(await hiddenCall(run, run.prompt), input.result, catalog, self);
        if ('fault' in outcome) {
            run.signal.throwIfAborted();
            outcome = parseDecisionReply(await hiddenCall(run, composeCorrectivePrompt(run.prompt, outcome.fault)), input.result, catalog, self);
        }
        if ('fault' in outcome) {
            throw run.recoverableFailure(new Error(`Captain decision reply was malformed twice: ${outcome.fault}`));
        }
        selection = outcome.selection;
    }
    const settlement = await submit(run, selection);
    switch (selection.action) {
        case 'respond':
            return { guard: 'respond', text: selection.text };
        case 'resume':
            return { guard: 'resume', playbookId: selection.playbookId, settlement };
        case 'start':
        case 'switch':
            return {
                guard: selection.action,
                playbookId: selection.playbookId,
                input: selection.input,
                ...(selection.attachmentIds === undefined
                    ? {}
                    : { attachmentIds: selection.attachmentIds }),
                settlement,
            };
        case 'deliver':
            return {
                guard: 'deliver',
                ...(selection.attachmentIds === undefined
                    ? {}
                    : { attachmentIds: selection.attachmentIds }),
                settlement,
            };
        case 'runtime':
            return { guard: 'runtime', actionId: selection.actionId, settlement };
        case 'dismiss':
            return { guard: 'dismiss', settlement };
        case 'recover':
            return { guard: 'recover', settlement };
    }
}
/**
 * Controller Captain strategy: the decision state returns the selected action
 * with its settlement; a prose state settles on its single outcome and returns
 * no prose to the machine.
 */
async function captainStrategy(run) {
    const input = run.input;
    if (input.stateId === 'deciding')
        return decide(run, input);
    await hiddenCall(run, run.prompt);
    return { guard: 'done' };
}
function parsedDecision(value) {
    const decision = snapshotJsonValue(value, 'parse-resolved decision');
    if (!isPlainRecord(decision)) {
        throw new TypeError('captain controller port resolved a turn to a malformed decision');
    }
    const action = decision.action;
    if (action !== 'resume' && action !== 'start' && action !== 'switch' && action !== 'deliver') {
        throw new TypeError('captain controller port resolved a turn to an undeclared acting decision');
    }
    return decision;
}
/**
 * Deterministic controller mapping: each Boss turn maps from its exact text
 * and the host's command-parse resolution to the hub entry union, with no
 * classifier judge call.
 */
function classifyBossText(text, _ports, _signal, _snapshot, _boundary, options) {
    try {
        if (options === undefined) {
            throw new Error('captain runtime: bound options are required to map a Boss turn');
        }
        const controller = options.controller;
        const resolution = typeof controller.resolveParsedTurn === 'function'
            ? controller.resolveParsedTurn(text)
            : undefined;
        if (resolution === undefined)
            return Promise.resolve({ type: 'BOSS_TURN', bossText: text });
        const kind = resolution?.kind;
        if (kind === 'respond')
            return Promise.resolve({ type: 'PARSED_RESPOND', bossText: text });
        if (kind === 'shutdown')
            return Promise.resolve({ type: 'SHUTDOWN' });
        if (kind === 'action') {
            return Promise.resolve({
                type: 'PARSED_ACTION',
                bossText: text,
                decision: parsedDecision(resolution.decision),
            });
        }
        throw new TypeError('captain controller port resolved a turn to an unknown kind');
    }
    catch (error) {
        return Promise.reject(error);
    }
}
const VERBATIM_PAYLOAD_FIELDS = new Set();
const UNFINISHED_FINAL_STATE_IDS = new Set();
function machineInput(options, session) {
    return {
        enabledPlaybooks: options.enabledPlaybooks,
        selfPlaybookId: session.playbookId,
    };
}
const COMPAT = Object.freeze({ artifactSchema: 4, runtimeAbi: 1 });
const spec = {
    label: 'CAPTAIN',
    compat: { artifactSchema: 4, runtimeAbi: 1 },
    snapshotOptions: validateOptions,
    machineInput,
    bossEvents: [
        { type: 'BOSS_TURN', fields: { bossText: { source: 'text' } } },
        { type: 'PARSED_RESPOND', fields: { bossText: { source: 'text' } } },
        { type: 'PARSED_ACTION', fields: { bossText: { source: 'text' } } },
        { type: 'SHUTDOWN' },
    ],
    classifyBossText,
    captainStrategy,
    roleStates: {},
    outcomeAuthority: { governedPlayerStates: {} },
    composeCaptainPrompt: defaultComposeCaptainPrompt,
    verbatimPayloadFields: VERBATIM_PAYLOAD_FIELDS,
    unfinishedFinalStateIds: UNFINISHED_FINAL_STATE_IDS,
    resumableStateIds: new Set(),
    transitionEventFields: ['bossText'],
};
let sharedFactory;
/**
 * The session Captain module is imported statically, so the shared factory
 * call is deferred to the first runtime request: a compatibility rejection
 * then surfaces at the host's caught construction boundary.
 */
function construct(options) {
    sharedFactory ??= createXStatePlaybookRuntime(captainMachine, spec);
    return sharedFactory(options);
}
export const createPlaybookRuntime = Object.freeze(Object.defineProperty(construct, 'compat', {
    value: COMPAT,
    enumerable: true,
    writable: false,
    configurable: false,
}));
export default createPlaybookRuntime;
export const _internal = {
    composeCaptainPrompt: defaultComposeCaptainPrompt,
    composeCorrectivePrompt,
    parseDecisionReply,
    settlementFromEvidence,
    VERBATIM_PAYLOAD_FIELDS,
    UNFINISHED_FINAL_STATE_IDS,
};
