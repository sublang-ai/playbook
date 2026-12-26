// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * A compile may name a playbook's states anew while its item numbers stay, so
 * the suites tell steps apart by the item a state cites.
 */
export interface MachineStep {
  readonly stateId: string;
  readonly sourceItem: string;
  readonly actor: string;
  readonly input: (context: object) => Record<string, any>;
}

interface RawState {
  readonly invoke?: { readonly src?: unknown; readonly input?: (args: { context: object }) => Record<string, any> };
  readonly states?: Readonly<Record<string, RawState>>;
}

/** A machine with a parallel state keeps its questions keyed by state. */
const NO_QUESTION = { pendingBossQuestions: {}, bossReplies: {} };

/** Every state of the machine that runs a step, nested ones included. */
export function machineSteps(machine: { readonly config: unknown }): MachineStep[] {
  const visit = (state: RawState): MachineStep[] =>
    Object.entries(state.states ?? {}).flatMap(([stateId, child]) => {
      const input = child.invoke?.input;
      return [
        ...(input === undefined ? [] : [{
          stateId,
          sourceItem: String(input({ context: NO_QUESTION }).sourceItem).toLowerCase(),
          actor: String(child.invoke?.src),
          input: (context: object) => input({ context }),
        }]),
        ...visit(child),
      ];
    });
  return visit(machine.config as RawState);
}

/** The state that cites `item`. */
export function stateOf(machine: { readonly config: unknown }, item: string): string {
  const found = machineSteps(machine).filter(({ sourceItem }) => sourceItem === item);
  if (found.length !== 1) throw new Error(`${found.length} states cite ${item}`);
  return found[0]!.stateId;
}
