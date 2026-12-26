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

import {
  createXStatePlaybookRuntime,
  defaultComposeCaptainPrompt,
  parseJudgeJson,
  snapshotJsonValue,
} from '@sublang/playbook/xstate-runtime';
import type {
  XStateCaptainStrategyRun,
  XStatePlaybookRuntimeFactory,
  XStatePlaybookRuntimeSpec,
} from '@sublang/playbook/xstate-runtime';
import type {
  CaptainCallOptions,
  CaptainResult,
  JsonValue,
  PlaybookCallRequest,
  PlaybookCallResult,
  PlaybookCallStart,
  PlaybookPorts,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookRuntimeFactory,
  PlaybookSession,
  PlaybookState,
  PlaybookStateValue,
  PlaybookTraceEvent,
  PlayerCallOptions,
  PlayerResult,
  PlayerSessionStore,
} from '@sublang/playbook/runtime';
import { captainMachine } from './captain.fsm.js';
import type {
  CaptainEvent,
  CaptainInput,
  CaptainMachineInput,
  CaptainOutput,
  ControllerActingDecision,
  ControllerSettlement,
  EnabledPlaybook,
} from './captain.fsm.js';

export type {
  CaptainCallOptions,
  CaptainResult,
  PlaybookCallRequest,
  PlaybookCallResult,
  PlaybookCallStart,
  PlaybookPorts,
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookRuntimeFactory,
  PlaybookSession,
  PlaybookState,
  PlaybookStateValue,
  PlaybookTraceEvent,
  PlayerCallOptions,
  PlayerResult,
  PlayerSessionStore,
};
export type { EnabledPlaybook };

/** One validated selection of a turn, as the controller port takes it. */
export type CaptainControllerSelection =
  | { action: 'respond'; text: string }
  | { action: 'resume'; playbookId: string }
  | {
      action: 'start' | 'switch';
      playbookId: string;
      input: string;
      attachmentIds?: readonly string[];
    }
  | { action: 'dismiss' | 'recover' }
  | { action: 'deliver'; attachmentIds?: readonly string[] }
  | { action: 'runtime'; actionId: string };

/** The host's deterministic command-parse resolution of one Boss turn. */
export type CaptainParsedResolution =
  | { kind: 'respond' }
  | {
      kind: 'action';
      decision: Extract<
        CaptainControllerSelection,
        { action: 'resume' | 'start' | 'switch' | 'deliver' }
      >;
    }
  | { kind: 'shutdown' };

export interface SettlementReceiptEvidence {
  disposition: 'executed' | 'rejected' | 'failed';
  reason?: string;
  error?: { name: string; message: string };
}

/** The settlement the host returns for one submitted selection. */
export interface SettlementEvidence {
  status: 'ok' | 'rejected' | 'failed';
  facts: readonly string[];
  reason?: string;
  receipt?: SettlementReceiptEvidence;
  leafStateSummary?: string;
}

/** The host-supplied controller port: the one live member of the options. */
export interface CaptainControllerPort {
  submit(selection: CaptainControllerSelection, signal: AbortSignal): Promise<SettlementEvidence>;
  resolveParsedTurn?(text: string): CaptainParsedResolution | undefined;
}

export interface PlaybookRuntimeOptions {
  enabledPlaybooks: readonly EnabledPlaybook[];
  controller: CaptainControllerPort;
}

type PlainRecord = { readonly [key: string]: unknown };

function isPlainRecord(value: unknown): value is PlainRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function has(record: PlainRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function unknownKey(record: PlainRecord, allowed: readonly string[]): string | undefined {
  return Object.keys(record).find(key => !allowed.includes(key));
}

function validateController(value: unknown): CaptainControllerPort {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('captain options: `controller` must be the host controller port');
  }
  const port = value as { readonly submit?: unknown; readonly resolveParsedTurn?: unknown };
  if (typeof port.submit !== 'function') {
    throw new TypeError('captain options: `controller.submit` must be a function');
  }
  if (port.resolveParsedTurn !== undefined && typeof port.resolveParsedTurn !== 'function') {
    throw new TypeError(
      'captain options: `controller.resolveParsedTurn` must be a function when supplied',
    );
  }
  return value as CaptainControllerPort;
}

function validateCatalog(value: JsonValue | undefined): readonly EnabledPlaybook[] {
  if (!Array.isArray(value)) {
    throw new TypeError('captain options: `enabledPlaybooks` must be an array');
  }
  const ids = new Set<string>();
  const entries: EnabledPlaybook[] = [];
  (value as readonly unknown[]).forEach((entry, index) => {
    const at = `captain options: enabledPlaybooks[${index}]`;
    if (!isPlainRecord(entry)) throw new TypeError(`${at} must be a plain object`);
    const extra = unknownKey(entry, ['id', 'command', 'intent']);
    if (extra !== undefined) throw new TypeError(`${at} has undeclared key "${extra}"`);
    const { id, command, intent } = entry;
    if (!isNonBlank(id) || !isNonBlank(command) || !isNonBlank(intent)) {
      throw new TypeError(`${at} requires non-empty string \`id\`, \`command\`, and \`intent\``);
    }
    if (ids.has(id)) throw new TypeError(`${at} repeats id "${id}"`);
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
export function validateOptions(value: unknown): PlaybookRuntimeOptions {
  let controller: unknown;
  let hasController = false;
  let jsonPart: unknown = value === undefined ? {} : value;
  if (isPlainRecord(jsonPart) && has(jsonPart, 'controller')) {
    const descriptor = Object.getOwnPropertyDescriptor(jsonPart, 'controller');
    if (descriptor === undefined || !('value' in descriptor)) {
      throw new TypeError('captain options: `controller` must be a data property');
    }
    controller = descriptor.value;
    hasController = true;
    const rest: Record<string, unknown> = {};
    for (const key of Reflect.ownKeys(jsonPart)) {
      if (key === 'controller') continue;
      Object.defineProperty(
        rest,
        key,
        Object.getOwnPropertyDescriptor(jsonPart, key) as PropertyDescriptor,
      );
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
    enabledPlaybooks: validateCatalog(snapshot.enabledPlaybooks as JsonValue | undefined),
    controller: validateController(controller),
  });
}

const ATTACHMENT_ID = /^sha256:[0-9a-f]{64}$/;

function attachmentIdsFault(value: unknown): string | undefined {
  if (!Array.isArray(value)) return '`attachmentIds` must be an array';
  const seen = new Set<string>();
  for (const id of value as readonly unknown[]) {
    if (typeof id !== 'string' || !ATTACHMENT_ID.test(id)) {
      return 'every `attachmentIds` entry must be exactly `sha256:` followed by 64 lowercase hexadecimal digits';
    }
    if (seen.has(id)) return '`attachmentIds` entries must be unique';
    seen.add(id);
  }
  return undefined;
}

type SelectionParse =
  | { readonly selection: CaptainControllerSelection }
  | { readonly fault: string };

/**
 * Validates one decision reply against the decision state's declared result
 * contract: a known action, its required payload fields, and a target in the
 * host's catalog that is never this playbook itself. Undeclared members —
 * text carried on `deliver`, for instance — are ignored, never submitted.
 */
function parseSelection(
  candidate: unknown,
  declared: Readonly<Record<string, string>>,
  catalog: readonly EnabledPlaybook[],
  selfPlaybookId: string,
): SelectionParse {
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
  const missing = (field: string): SelectionParse => ({
    fault: `the "${action}" selection is missing the required field \`${field}\``,
  });
  const target = (): string | undefined => {
    const playbookId = candidate.playbookId;
    if (!isNonBlank(playbookId)) return undefined;
    return playbookId;
  };
  const targetFault = (playbookId: string): string | undefined => {
    if (playbookId === selfPlaybookId) {
      return `the "${action}" selection names this Captain playbook itself as its target`;
    }
    if (!catalog.some(entry => entry.id === playbookId)) {
      return `the "${action}" selection names "${playbookId}", which is not an id in the catalog of enabled playbooks`;
    }
    return undefined;
  };
  const attachments = (): { ids?: readonly string[]; fault?: string } => {
    if (!has(candidate, 'attachmentIds')) return {};
    const fault = attachmentIdsFault(candidate.attachmentIds);
    return fault === undefined
      ? { ids: [...(candidate.attachmentIds as readonly string[])] }
      : { fault: `the "${action}" selection is invalid: ${fault}` };
  };
  switch (action) {
    case 'respond': {
      if (!isNonBlank(candidate.text)) return missing('text');
      return { selection: { action, text: candidate.text } };
    }
    case 'resume': {
      const playbookId = target();
      if (playbookId === undefined) return missing('playbookId');
      const fault = targetFault(playbookId);
      return fault === undefined ? { selection: { action, playbookId } } : { fault };
    }
    case 'start':
    case 'switch': {
      const playbookId = target();
      if (playbookId === undefined) return missing('playbookId');
      const fault = targetFault(playbookId);
      if (fault !== undefined) return { fault };
      if (!isNonBlank(candidate.input)) return missing('input');
      const attached = attachments();
      if (attached.fault !== undefined) return { fault: attached.fault };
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
      if (attached.fault !== undefined) return { fault: attached.fault };
      return {
        selection: {
          action,
          ...(attached.ids === undefined ? {} : { attachmentIds: attached.ids }),
        },
      };
    }
    case 'runtime': {
      if (!isNonBlank(candidate.actionId)) return missing('actionId');
      return { selection: { action, actionId: candidate.actionId } };
    }
    case 'dismiss':
    case 'recover':
      return { selection: { action } };
    default:
      return { fault: `the reply selects the undeclared action "${action}"` };
  }
}

function parseDecisionReply(
  reply: string,
  declared: Readonly<Record<string, string>>,
  catalog: readonly EnabledPlaybook[],
  selfPlaybookId: string,
): SelectionParse {
  let candidate: unknown;
  try {
    candidate = parseJudgeJson(reply);
  } catch {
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
function composeCorrectivePrompt(prompt: string, fault: string): string {
  return `${prompt}\n\nYour previous reply was rejected: ${fault}.\n${REPLY_CONTRACT}`;
}

/**
 * Validates the host's settlement in exactly the `SettlementEvidence` form and
 * returns it as the settlement the decision state's result carries. Any other
 * form is a control-plane failure.
 */
function settlementFromEvidence(value: unknown): ControllerSettlement {
  const refuse = (detail: string): never => {
    throw new TypeError(`captain controller port returned an invalid settlement: ${detail}`);
  };
  let evidence: JsonValue;
  try {
    evidence = snapshotJsonValue(value, 'controller settlement');
  } catch (error) {
    return refuse(error instanceof Error ? error.message : 'not plain JSON');
  }
  if (!isPlainRecord(evidence)) return refuse('not a plain object');
  const extra = unknownKey(evidence, ['status', 'facts', 'reason', 'receipt', 'leafStateSummary']);
  if (extra !== undefined) return refuse(`undeclared member "${extra}"`);
  const { status, facts, reason, receipt, leafStateSummary } = evidence;
  if (status !== 'ok' && status !== 'rejected' && status !== 'failed') {
    return refuse('`status` must be "ok", "rejected", or "failed"');
  }
  if (!Array.isArray(facts) || !(facts as readonly unknown[]).every(f => typeof f === 'string')) {
    return refuse('`facts` must be an array of strings');
  }
  if (reason !== undefined && typeof reason !== 'string') {
    return refuse('`reason` must be a string when present');
  }
  if (leafStateSummary !== undefined && typeof leafStateSummary !== 'string') {
    return refuse('`leafStateSummary` must be a string when present');
  }
  let settledReceipt: ControllerSettlement['receipt'];
  if (receipt !== undefined) {
    if (!isPlainRecord(receipt)) return refuse('`receipt` must be a plain object when present');
    const receiptExtra = unknownKey(receipt, ['disposition', 'reason', 'error']);
    if (receiptExtra !== undefined) return refuse(`undeclared receipt member "${receiptExtra}"`);
    const disposition = receipt.disposition;
    if (disposition !== 'executed' && disposition !== 'rejected' && disposition !== 'failed') {
      return refuse('`receipt.disposition` must be "executed", "rejected", or "failed"');
    }
    const receiptReason = receipt.reason;
    if (receiptReason !== undefined && typeof receiptReason !== 'string') {
      return refuse('`receipt.reason` must be a string when present');
    }
    const receiptError = receipt.error;
    let compactError: { readonly name: string; readonly message: string } | undefined;
    if (receiptError !== undefined) {
      if (
        !isPlainRecord(receiptError) ||
        unknownKey(receiptError, ['name', 'message']) !== undefined ||
        typeof receiptError.name !== 'string' ||
        typeof receiptError.message !== 'string'
      ) {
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
    outcomeReport: [...(facts as readonly string[])],
    ...(reason === undefined ? {} : { rejectionReason: reason }),
    ...(settledReceipt === undefined ? {} : { receipt: settledReceipt }),
    leafState: leafStateSummary === undefined ? null : leafStateSummary,
  };
}

type Run = XStateCaptainStrategyRun<PlaybookRuntimeOptions>;

/** One hidden controller call; an empty `ok` result is re-asked exactly once. */
async function hiddenCall(run: Run, prompt: string): Promise<string> {
  let result: CaptainResult;
  try {
    result = await run.callCaptain(prompt, { visibility: 'hidden' });
  } catch (error) {
    if (!run.isEmptyOkRetry(error)) throw error;
    run.signal.throwIfAborted();
    result = await run.callCaptain(prompt, { visibility: 'hidden' });
  }
  return result.finalText ?? '';
}

/** Submits one validated selection once and takes the settlement as the only evidence. */
async function submit(
  run: Run,
  selection: CaptainControllerSelection,
): Promise<ControllerSettlement> {
  run.signal.throwIfAborted();
  const evidence = await run.options.controller.submit(selection, run.signal);
  run.signal.throwIfAborted();
  return settlementFromEvidence(evidence);
}

async function decide(run: Run, input: CaptainInput): Promise<CaptainOutput> {
  const parsed = input.parsedDecision;
  let selection: CaptainControllerSelection;
  if (parsed !== undefined) {
    // A parse-resolved acting turn: the injected decision is the turn's
    // decision and no decision call occurs.
    selection = parsed;
  } else {
    const catalog = run.options.enabledPlaybooks;
    const self = run.session.playbookId;
    let outcome = parseDecisionReply(
      await hiddenCall(run, run.prompt),
      input.result,
      catalog,
      self,
    );
    if ('fault' in outcome) {
      run.signal.throwIfAborted();
      outcome = parseDecisionReply(
        await hiddenCall(run, composeCorrectivePrompt(run.prompt, outcome.fault)),
        input.result,
        catalog,
        self,
      );
    }
    if ('fault' in outcome) {
      throw run.recoverableFailure(
        new Error(`Captain decision reply was malformed twice: ${outcome.fault}`),
      );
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
async function captainStrategy(run: Run): Promise<CaptainOutput> {
  const input = run.input as CaptainInput;
  if (input.stateId === 'deciding') return decide(run, input);
  await hiddenCall(run, run.prompt);
  return { guard: 'done' };
}

function parsedDecision(value: unknown): ControllerActingDecision {
  const decision = snapshotJsonValue(value, 'parse-resolved decision');
  if (!isPlainRecord(decision)) {
    throw new TypeError('captain controller port resolved a turn to a malformed decision');
  }
  const action = decision.action;
  if (action !== 'resume' && action !== 'start' && action !== 'switch' && action !== 'deliver') {
    throw new TypeError('captain controller port resolved a turn to an undeclared acting decision');
  }
  return decision as unknown as ControllerActingDecision;
}

/**
 * Deterministic controller mapping: each Boss turn maps from its exact text
 * and the host's command-parse resolution to the hub entry union, with no
 * classifier judge call.
 */
function classifyBossText(
  text: string,
  _ports: PlaybookPorts,
  _signal: AbortSignal,
  _snapshot: unknown,
  _boundary?: unknown,
  options?: PlaybookRuntimeOptions,
): Promise<CaptainEvent | undefined> {
  try {
    if (options === undefined) {
      throw new Error('captain runtime: bound options are required to map a Boss turn');
    }
    const controller = options.controller;
    const resolution: unknown =
      typeof controller.resolveParsedTurn === 'function'
        ? controller.resolveParsedTurn(text)
        : undefined;
    if (resolution === undefined) return Promise.resolve({ type: 'BOSS_TURN', bossText: text });
    const kind = (resolution as { readonly kind?: unknown } | null)?.kind;
    if (kind === 'respond') return Promise.resolve({ type: 'PARSED_RESPOND', bossText: text });
    if (kind === 'shutdown') return Promise.resolve({ type: 'SHUTDOWN' });
    if (kind === 'action') {
      return Promise.resolve({
        type: 'PARSED_ACTION',
        bossText: text,
        decision: parsedDecision((resolution as { readonly decision?: unknown }).decision),
      });
    }
    throw new TypeError('captain controller port resolved a turn to an unknown kind');
  } catch (error) {
    return Promise.reject(error);
  }
}

const VERBATIM_PAYLOAD_FIELDS: ReadonlySet<string> = new Set<string>();
const UNFINISHED_FINAL_STATE_IDS: ReadonlySet<string> = new Set<string>();

function machineInput(
  options: PlaybookRuntimeOptions,
  session: PlaybookSession,
): CaptainMachineInput {
  return {
    enabledPlaybooks: options.enabledPlaybooks,
    selfPlaybookId: session.playbookId,
  };
}

const COMPAT = Object.freeze({ artifactSchema: 4, runtimeAbi: 1 } as const);

const spec: XStatePlaybookRuntimeSpec<PlaybookRuntimeOptions> = {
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
  resumableStateIds: new Set<string>(),
  transitionEventFields: ['bossText'],
};

let sharedFactory: XStatePlaybookRuntimeFactory<PlaybookRuntimeOptions, 4> | undefined;

/**
 * The session Captain module is imported statically, so the shared factory
 * call is deferred to the first runtime request: a compatibility rejection
 * then surfaces at the host's caught construction boundary.
 */
function construct(options: PlaybookRuntimeOptions): PlaybookRuntime {
  sharedFactory ??= createXStatePlaybookRuntime(captainMachine, spec);
  return sharedFactory(options);
}

export const createPlaybookRuntime = Object.freeze(
  Object.defineProperty(construct, 'compat', {
    value: COMPAT,
    enumerable: true,
    writable: false,
    configurable: false,
  }),
) as XStatePlaybookRuntimeFactory<PlaybookRuntimeOptions, 4>;

export default createPlaybookRuntime;

export const _internal = {
  composeCaptainPrompt: defaultComposeCaptainPrompt,
  composeCorrectivePrompt,
  parseDecisionReply,
  settlementFromEvidence,
  VERBATIM_PAYLOAD_FIELDS,
  UNFINISHED_FINAL_STATE_IDS,
};
