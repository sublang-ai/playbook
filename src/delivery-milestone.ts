// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { isDeepStrictEqual } from 'node:util';
import type { AnyStateMachine, StateNode } from 'xstate';

import { ACCEPTED_OUTCOME_ACTION_TYPE } from './accepted-outcome.js';
import type { JsonValue, PlaybookDeliveryMilestone, PlaybookDeliveryRecord } from './runtime.js';
import type { XStateOutcomeAuthoritySpec } from './xstate-playbook-runtime.js';
import { snapshotJsonValue } from './xstate-runtime.js';

const MILESTONE_ACTION = 'playbook.deliveryMilestone';
const RESET_ACTION = 'playbook.resetDelivery';
const MILESTONE_KEYS = ['key', 'meaning', 'complete', 'identifiers'];

export interface DeliveryMilestoneSelector {
  readonly name: string;
  readonly from: 'context' | 'result';
  readonly path: readonly string[];
}

export interface CompiledDeliveryMilestone {
  readonly key: string;
  readonly meaning: string;
  readonly complete: boolean;
  readonly identifiers: readonly DeliveryMilestoneSelector[];
  readonly actor: 'script' | 'player' | 'playbook';
  readonly source: string;
  /** XState's resolved invocation ID, including when the artifact omits id. */
  readonly invokeId: string;
  readonly acceptedOutcome?: string;
}

export interface CompiledDeliveryMilestones {
  readonly hasMilestones: boolean;
  /** Look up an action object from a selected XState transition. */
  get(action: unknown): CompiledDeliveryMilestone | undefined;
  /** Recognize an action validated as a path reset at compilation. */
  isReset(action: unknown): boolean;
  /** Look up a relay by its published playbook state ID. */
  relays(stateId: string): boolean;
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function ownData(value: unknown, key: string): unknown {
  if (!isObject(value)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor?.enumerable ? descriptor.value : undefined;
}

function dataProperty(value: object, key: string, path: string): unknown {
  let owner: object | null = value;
  while (owner !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    if (descriptor !== undefined) {
      if (!Object.hasOwn(descriptor, 'value')) {
        throw new TypeError(`${path}.${key} must be a data property`);
      }
      return descriptor.value;
    }
    owner = Object.getPrototypeOf(owner) as object | null;
  }
  return undefined;
}

function actionType(action: unknown, path: string): unknown {
  if (typeof action === 'string') return action;
  return isObject(action) || typeof action === 'function'
    ? dataProperty(action, 'type', path)
    : undefined;
}

function exactObject(
  value: JsonValue,
  keys: readonly string[],
  path: string,
): Readonly<Record<string, JsonValue>> {
  if (
    !isObject(value) ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  ) {
    throw new TypeError(`${path} must be a plain object with exactly ${keys.join(', ')}`);
  }
  return value as Readonly<Record<string, JsonValue>>;
}

function nonblank(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${path} must be a nonblank string`);
  }
  return value;
}

function nonemptyList(value: JsonValue, path: string): readonly JsonValue[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(`${path} must be a nonempty array`);
  }
  return value;
}

function actionRecord(action: unknown, type: string, keys: readonly string[], path: string) {
  const marker = exactObject(snapshotJsonValue(action, path), keys, path);
  if (marker.type !== type) throw new TypeError(`${path}.type must be ${type}`);
  return marker;
}

function selectors(value: JsonValue, path: string): readonly DeliveryMilestoneSelector[] {
  const names = new Set<string>();
  return Object.freeze(nonemptyList(value, path).map((value, index) => {
    const location = `${path}[${index}]`;
    const selector = exactObject(value, ['name', 'from', 'path'], location);
    const name = nonblank(selector.name, `${location}.name`);
    const { from } = selector;
    if (names.has(name)) {
      throw new TypeError(`${location}.name duplicates identifier ${name}`);
    }
    names.add(name);
    if (from !== 'context' && from !== 'result') {
      throw new TypeError(`${location}.from must be context or result`);
    }
    const segments = nonemptyList(selector.path, `${location}.path`)
      .map((segment, position) => nonblank(segment, `${location}.path[${position}]`));
    return Object.freeze({ name, from, path: Object.freeze(segments) });
  }));
}

function isGuarded(machine: AnyStateMachine, guard: unknown): boolean {
  if (typeof guard === 'function') return true;
  const type = typeof guard === 'string' ? guard : ownData(guard, 'type');
  return typeof type === 'string' && type.trim().length > 0 &&
    typeof ownData(machine.implementations.guards, type) === 'function';
}

function governedOutcome(
  action: unknown,
  source: string,
  authority: XStateOutcomeAuthoritySpec,
  path: string,
) {
  const markerPath = `${path} ${ACCEPTED_OUTCOME_ACTION_TYPE}`;
  const marker = actionRecord(action, ACCEPTED_OUTCOME_ACTION_TYPE, ['type', 'params'], markerPath);
  const params = exactObject(
    marker.params,
    ['source', 'target', 'acceptedOutcome'],
    `${markerPath}.params`,
  );
  nonblank(params.target, `${markerPath}.params.target`);
  const acceptedOutcome = nonblank(params.acceptedOutcome, `${markerPath}.params.acceptedOutcome`);
  const outcomes = authority.governedPlayerStates[source];
  if (
    params.source !== source ||
    !Object.hasOwn(authority.governedPlayerStates, source) ||
    !Object.hasOwn(outcomes, acceptedOutcome)
  ) {
    throw new TypeError(`${markerPath} must name a governed outcome of ${source}`);
  }
  return { acceptedOutcome, fields: outcomes[acceptedOutcome].fields };
}

type Invocation = StateNode['invoke'][number];

function deliveryStateId(node: StateNode, path: string): string {
  const stateId = ownData(ownData(node.meta, 'playbook'), 'stateId');
  return nonblank(stateId ?? node.config.id ?? node.key, `${path} source`);
}

function declaresRelay(node: StateNode): boolean {
  const { meta } = node.config;
  const playbook = isObject(meta) ? dataProperty(meta, 'playbook', `${node.id}.meta`) : undefined;
  if (!isObject(playbook) || !('delivery' in playbook)) return false;

  const path = `${node.id}.meta.playbook.delivery`;
  const declaration = Object.getOwnPropertyDescriptor(playbook, 'delivery');
  if (!declaration?.enumerable || !Object.hasOwn(declaration, 'value')) {
    throw new TypeError(`${path} must be an own enumerable data property`);
  }
  const delivery = exactObject(snapshotJsonValue(declaration.value, path), ['relay'], path);
  if (delivery.relay !== true) throw new TypeError(`${path}.relay must be true`);
  if (!node.invoke.some(({ src }) => src === 'playbook')) {
    throw new TypeError(`${path} requires a nested playbook invocation`);
  }
  return true;
}

function compileMilestone(
  action: object,
  path: string,
  node: StateNode,
  invocation: Invocation,
  guard: unknown,
  acceptedMarkers: readonly unknown[],
  authority: XStateOutcomeAuthoritySpec,
): CompiledDeliveryMilestone {
  const { src: actor, id: invokeId } = invocation;
  if (actor !== 'script' && actor !== 'player' && actor !== 'playbook') {
    throw new TypeError(`${path} has unsupported actor ${actor}`);
  }
  if (!isGuarded(node.machine, guard)) {
    throw new TypeError(`${path} requires a guarded invoke.onDone arm`);
  }
  const source = deliveryStateId(node, path);
  const marker = actionRecord(action, MILESTONE_ACTION, ['type', 'params'], path);
  const paramsPath = `${path}.params`;
  const params = exactObject(
    marker.params,
    actor === 'script' ? [...MILESTONE_KEYS, 'scriptExit'] : MILESTONE_KEYS,
    paramsPath,
  );
  const key = nonblank(params.key, `${paramsPath}.key`);
  if (!/^[a-z][a-z0-9-]*$/.test(key) || key.trim() !== key) {
    throw new TypeError(`${paramsPath}.key must match [a-z][a-z0-9-]*`);
  }
  const meaning = nonblank(params.meaning, `${paramsPath}.meaning`);
  const { complete } = params;
  if (typeof complete !== 'boolean') {
    throw new TypeError(`${paramsPath}.complete must be a boolean`);
  }
  const identifiers = selectors(params.identifiers, `${paramsPath}.identifiers`);

  let acceptedOutcome: string | undefined;
  if (actor === 'script') {
    if (params.scriptExit !== 0 || identifiers.some(({ from }) => from !== 'context')) {
      throw new TypeError(`${path} requires scriptExit: 0 and context identifiers for a script`);
    }
  } else if (actor === 'player') {
    if (acceptedMarkers.length !== 1) {
      throw new TypeError(`${path} requires one ${ACCEPTED_OUTCOME_ACTION_TYPE} on the same arm`);
    }
    const outcome = governedOutcome(acceptedMarkers[0], source, authority, path);
    acceptedOutcome = outcome.acceptedOutcome;
    for (const selector of identifiers) {
      if (selector.from !== 'result') continue;
      const field = ownData(outcome.fields, selector.path[0]);
      if (field !== 'semantic' && field !== 'effect' && field !== 'runtime') {
        throw new TypeError(`${path} result selector ${selector.name} must name a non-presentation outcome field`);
      }
    }
  }
  return Object.freeze({
    key, meaning, complete, identifiers, actor, source, invokeId,
    ...(acceptedOutcome === undefined ? {} : { acceptedOutcome }),
  });
}

function configList(value: unknown, path: string): readonly unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return [value];
  return Array.from({ length: value.length }, (_, index) => dataProperty(value, String(index), path));
}

/** Validate raw declarations and index relay state IDs and the action objects
 * XState retains in selected transitions, including on a machine cloned by `provide`. */
export function compileDeliveryMilestones(
  machine: AnyStateMachine,
  authority: XStateOutcomeAuthoritySpec,
): CompiledDeliveryMilestones {
  const milestones = new WeakMap<object, CompiledDeliveryMilestone>();
  const resets = new WeakSet<object>();
  const relays = new Set<string>();
  let hasMilestones = false;

  const visit = (node: StateNode): void => {
    const { config } = node;
    if (declaresRelay(node)) relays.add(deliveryStateId(node, `${node.id}.meta.playbook.delivery`));

    const inspectActions = (
      actions: unknown,
      path: string,
      transition: boolean,
      invocation?: Invocation,
      guard?: unknown,
    ): void => {
      const list = configList(actions, `${path}.actions`);
      const types = list.map((action, index) => actionType(action, `${path}.actions[${index}]`));
      for (const [index, action] of list.entries()) {
        const type = types[index];
        if (type !== MILESTONE_ACTION && type !== RESET_ACTION) continue;
        const location = `${path}.actions[${index}] ${type}`;
        if (!isObject(action)) {
          throw new TypeError(`${location} must be a plain action object`);
        }
        if (type === RESET_ACTION) {
          if (!transition) throw new TypeError(`${location} requires a transition`);
          actionRecord(action, RESET_ACTION, ['type'], location);
          resets.add(action);
          continue;
        }
        if (invocation === undefined) {
          throw new TypeError(`${location} is allowed only on invoke.onDone`);
        }
        const compiled = compileMilestone(
          action, location, node, invocation, guard,
          list.filter((_, index) => types[index] === ACCEPTED_OUTCOME_ACTION_TYPE),
          authority,
        );
        const previous = milestones.get(action);
        if (previous !== undefined && (
          previous.actor !== compiled.actor || previous.source !== compiled.source ||
          previous.invokeId !== compiled.invokeId || previous.acceptedOutcome !== compiled.acceptedOutcome
        )) {
          throw new TypeError(`${location} reuses a declaration with different invocation or outcome identity`);
        }
        milestones.set(action, compiled);
        hasMilestones = true;
      }
    };

    const inspectArms = (arms: unknown, path: string, invocation?: Invocation): void => {
      for (const [index, arm] of configList(arms, path).entries()) {
        if (!isObject(arm)) continue;
        const location = `${path}[${index}]`;
        inspectActions(
          dataProperty(arm, 'actions', location), location, true,
          invocation, invocation === undefined ? undefined : dataProperty(arm, 'guard', location),
        );
      }
    };

    // Read raw config slots too: XState may overwrite an authored `on` arm
    // when normalizing invocation completions with the same event name.
    inspectActions(config.entry, `${node.id}.entry`, false);
    inspectActions(config.exit, `${node.id}.exit`, false);
    if (isObject(config.initial)) {
      const path = `${node.id}.initial`;
      inspectActions(dataProperty(config.initial, 'actions', path), path, false);
    }
    inspectArms(config.always, `${node.id}.always`);
    inspectArms(config.onDone, `${node.id}.onDone`);
    inspectArms(config.route, `${node.id}.route`);
    for (const [event, arms] of Object.entries(config.on ?? {})) {
      inspectArms(arms, `${node.id}.on.${event}`);
    }
    for (const [delay, arms] of Object.entries(config.after ?? {})) {
      inspectArms(arms, `${node.id}.after.${delay}`);
    }
    for (const [index, invocation] of node.invoke.entries()) {
      const path = `${node.id}.invoke[${index}]`;
      inspectArms(invocation.onDone, `${path}.onDone`, invocation);
      inspectArms(invocation.onError, `${path}.onError`);
      inspectArms(invocation.onSnapshot, `${path}.onSnapshot`);
    }
    for (const child of Object.values(node.states)) visit(child);
  };

  visit(machine.root);
  return Object.freeze({
    hasMilestones,
    get: (action: unknown) => isObject(action) ? milestones.get(action) : undefined,
    isReset: (action: unknown) => isObject(action) && resets.has(action),
    relays: (stateId: string) => relays.has(stateId),
  });
}

/** Apply local and relayed, validated milestones in their admission order. */
export function mergeDeliveryMilestones(
  existing: readonly PlaybookDeliveryMilestone[],
  incoming: readonly PlaybookDeliveryMilestone[],
): readonly PlaybookDeliveryMilestone[] {
  const milestones = new Map(existing.map((milestone) => [milestone.key, milestone]));
  for (const milestone of incoming) {
    const previous = milestones.get(milestone.key);
    if (previous?.complete &&
        (!milestone.complete || !isDeepStrictEqual(previous.identifiers, milestone.identifiers))) {
      continue;
    }
    milestones.delete(milestone.key);
    milestones.set(milestone.key, milestone);
  }
  // Each entry was detached and recursively frozen at capture or validation.
  return Object.freeze([...milestones.values()]);
}

/** Fold validated child evidence into the parent's scope. */
export function mergeDeliveryRecords(
  parent: PlaybookDeliveryRecord,
  child: PlaybookDeliveryRecord,
  relay: boolean,
): PlaybookDeliveryRecord {
  return Object.freeze({
    scopeId: parent.scopeId,
    milestones: relay ? mergeDeliveryMilestones(parent.milestones, child.milestones) : parent.milestones,
    boundaryIds: Object.freeze([...new Set([...parent.boundaryIds, ...child.boundaryIds])]),
  });
}
