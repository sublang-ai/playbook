// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type {
  BranchContext,
  PlayerInput,
  ScriptInput,
  branchMachine,
} from '../../branch/playbooks/branch/branch.playbook/branch.fsm.js';

export type TransitionGuard = (args: {
  context: BranchContext;
  event: unknown;
}) => boolean;

export interface InvokingTransition {
  readonly index: number;
  readonly target: string;
  readonly guard?: TransitionGuard;
  readonly actions: unknown;
}

interface InvokingStateInfo<Input> {
  readonly stateId: string;
  readonly sourceItem: string;
  readonly getInput: (context: BranchContext) => Input;
  readonly transitions: readonly InvokingTransition[];
}
export type PlayerStateInfo = InvokingStateInfo<PlayerInput>;
export type ScriptStateInfo = InvokingStateInfo<ScriptInput>;

export interface AwaitBossReplyInfo {
  readonly stateId: 'awaitBossReply';
  readonly bossReplyTransitions: readonly InvokingTransition[];
}

type RawInvoke = {
  src?: unknown;
  input?: (args: { context: BranchContext }) => PlayerInput | ScriptInput;
  onDone?: unknown;
};

type RawState = {
  invoke?: RawInvoke;
  on?: Readonly<Record<string, unknown>>;
};

type RawArm = {
  target?: unknown;
  guard?: TransitionGuard;
  actions?: unknown;
};

type RawConfig = {
  states?: Readonly<Record<string, RawState>>;
};

function rawConfig(machine: typeof branchMachine): RawConfig {
  return (machine as unknown as { config: RawConfig }).config;
}

function arms(value: unknown): readonly RawArm[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]) as readonly RawArm[];
}

function targetName(target: unknown): string {
  const value = String(target ?? '');
  return value.startsWith('#') ? value.slice(1) : value;
}

function transitions(value: unknown): readonly InvokingTransition[] {
  return arms(value).map((arm, index) => ({
    index,
    target: targetName(arm.target),
    ...(arm.guard === undefined ? {} : { guard: arm.guard }),
    actions: arm.actions,
  }));
}

const EMPTY_CONTEXT: BranchContext = {};

function enumerateStates<Input extends PlayerInput | ScriptInput>(
  machine: typeof branchMachine,
  actor: 'player' | 'script',
): readonly InvokingStateInfo<Input>[] {
  const states = rawConfig(machine).states ?? {};
  return Object.entries(states).flatMap(([stateId, state]) => {
    const invoke = state.invoke;
    if (invoke?.src !== actor || invoke.input === undefined) return [];
    const getInput = (context: BranchContext): Input =>
      invoke.input?.({ context }) as Input;
    const input = getInput(EMPTY_CONTEXT);
    return [
      {
        stateId,
        sourceItem: input.sourceItem,
        getInput,
        transitions: transitions(invoke.onDone),
      },
    ];
  });
}

export function enumeratePlayerStates(machine: typeof branchMachine) {
  return enumerateStates<PlayerInput>(machine, 'player');
}

export function enumerateScriptStates(machine: typeof branchMachine) {
  return enumerateStates<ScriptInput>(machine, 'script');
}

export function enumerateAwaitBossReply(
  machine: typeof branchMachine,
): AwaitBossReplyInfo {
  const on = rawConfig(machine).states?.awaitBossReply?.on ?? {};
  return {
    stateId: 'awaitBossReply',
    bossReplyTransitions: transitions(on.BOSS_REPLY),
  };
}

/** What each parked state takes a request with, and where it leads. */
export function enumerateRequestEvents(
  machine: typeof branchMachine,
): Readonly<Record<string, { readonly event: string; readonly target: string }>> {
  return Object.fromEntries(
    Object.entries(rawConfig(machine).states ?? {}).flatMap(([stateId, state]) =>
      Object.entries(state.on ?? {})
        .filter(([event]) => event !== 'BOSS_REPLY')
        .map(([event, value]) => [
          stateId,
          { event, target: targetName(arms(value)[0]?.target) },
        ]),
    ),
  );
}

/**
 * The state that cites `item`. A compile may name its states anew while the
 * item numbers stay, so the suites tell calls apart by item.
 */
export function stateOf(machine: typeof branchMachine, item: string): string {
  const found = [
    ...enumeratePlayerStates(machine),
    ...enumerateScriptStates(machine),
  ].filter(({ sourceItem }) => sourceItem.toLowerCase() === item);
  if (found.length !== 1) throw new Error(`${found.length} states cite ${item}`);
  return found[0]!.stateId;
}
