// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  checkSourceGearsContract,
  gearsActionItems,
  gearsItemBodies,
  gearsItemFor,
  verbatimFieldsFromGears,
} from '../../../scripts/check-slc-source-gears.mjs';
import {
  branchMachine,
  concurrentRoleSets,
  type BranchContext,
} from '../../branch/playbooks/branch/branch.playbook/branch.fsm.js';
import {
  enumeratePlayerStates,
  enumerateRootEvents,
  enumerateScriptStates,
} from './branch.fsm.introspect.js';
import branchRegistry from '../../branch/playbooks/branch/branch.playbook/branch.registry.js';

const source = readFileSync(
  fileURLToPath(new URL('../../branch/playbooks/branch/branch.md', import.meta.url)),
  'utf8',
);
const gearsText = readFileSync(
  fileURLToPath(new URL('../../branch/playbooks/branch/branch.playbook/branch.gears.md', import.meta.url)),
  'utf8',
);
// DR-108: the action items are the ones a machine state cites; the
// requirement and test items carry no prompt.
const gears = gearsActionItems(gearsText);
const byId = new Map(gears.map((item) => [item.id, item]));
const itemBodies = gearsItemBodies(gearsText);

interface RawTransition {
  guard?: string;
  target?: string;
  actions?: unknown;
}

interface RawState {
  type?: string;
  description?: string;
  tags?: readonly string[];
  meta?: unknown;
  invoke?: {
    onDone?: RawTransition | readonly RawTransition[];
    onError?: RawTransition | readonly RawTransition[];
  };
}

const states = (
  branchMachine as unknown as { config: { states: Record<string, RawState> } }
).config.states;

const CONTEXT: BranchContext = {
  callerInput: 'Fix #12: the retry loop never backs off.',
  branch: 'issue-12-fix-retry',
  baseRevision: '1111111111111111111111111111111111111111',
  issueSummary: 'Issue #12 asks for exponential backoff with jitter.',
  issueNumber: '12',
  deliveryRemote: 'origin',
  deliveryRepository: 'github.com/acme/widgets',
  deliveryBase: ':default',
};

const done = (output: unknown) => ({
  type: 'xstate.done.actor.player',
  output,
});

const guards = branchMachine.implementations.guards as unknown as Record<
  string,
  (args: { context: BranchContext; event: unknown }, params: unknown) => boolean
>;

describe('BRANCH Source, GEARS, and FSM agreement', () => {
  it('preserves every authored instruction of the protected source', () => {
    expect(checkSourceGearsContract(source, gearsText)).toEqual([]);
  });

  it('maps the naming call and all three script actions once in source order', () => {
    expect(gears.map(({ id }) => id)).toEqual(['branch-1', 'branch-14', 'branch-15', 'branch-16']);
    // Every other item is a requirement or test item: no prompt, no result
    // contract.
    for (const { id, body } of itemBodies) {
      if (byId.has(id)) continue;
      expect(body, id).not.toMatch(/^>/m);
      expect(body, id).not.toMatch(/^Results:/m);
    }
    expect(
      enumeratePlayerStates(branchMachine).map(({ sourceItem }) => sourceItem),
    ).toEqual(['BRANCH-1']);
  });

  it('declares exactly the one Coder role with no alias', () => {
    const roleList = source.match(/Roles:\n\n((?:- .+\n)+)/)?.[1];
    expect(roleList).toBe('- Coder\n');
    expect(gearsText).toContain('Roles:\n\n- Coder\n');
    expect(branchRegistry.requiredRoleIds).toEqual(['coder']);
    expect(branchRegistry.concurrentRoleSets).toEqual([]);
    expect(concurrentRoleSets).toEqual(branchRegistry.concurrentRoleSets);
    expect(branchRegistry.artifactSchema).toBe(3);
    expect(branchRegistry.runtimeProfile).toEqual({
      kind: 'shared-factory',
      compat: { artifactSchema: 3, runtimeAbi: 1 },
    });
  });

  it('keeps the Coder prompt and result contract verbatim', () => {
    const playerStates = enumeratePlayerStates(branchMachine);
    expect(playerStates.map(({ stateId }) => stateId)).toEqual([
      'createBranch',
    ]);
    for (const state of playerStates) {
      // A state cites its item ignoring ASCII letter case (DR-108 §4).
      const item = gearsItemFor(gears, state.sourceItem);
      expect(item, state.sourceItem).toBeDefined();
      const input = state.getInput(CONTEXT);
      expect(item?.delegated).toBe(true);
      expect(item?.player).toBe('Coder');
      expect(input.role).toBe('coder');
      expect(input.prompt).toBe(item?.prompt.join('\n'));
      expect(Object.entries(input.result).slice(0, -1)).toEqual(
        item?.results.map(({ guard, description }) => [guard, description]),
      );
      expect(input.result.needsBossReply).toContain('question:');
    }
    expect([...verbatimFieldsFromGears(gearsText)]).toEqual(['coderOutput']);
  });

  it('keeps the naming decision read-only and separates all three script actions', () => {
    const naming = byId.get('branch-1')!;
    expect(naming.results.map(({ guard }) => guard)).toEqual(['newBranch', 'continueBranch', 'refused']);
    expect(naming.prompt[0]).toBe('Name the delivery branch in a short, read-only reply.');
    const firstRelay = naming.prompt.findIndex(line => line.startsWith('> '));
    expect(naming.prompt[firstRelay - 1]).toBe('');
    expect(naming.prompt.slice(firstRelay)).toEqual(['> Original request: <caller-input>']);
    expect([...verbatimFieldsFromGears(gearsText)]).toEqual(['coderOutput']);
    expect(gearsText).not.toContain('## Optimizations');
    const scripts = enumerateScriptStates(branchMachine);
    expect(scripts.map(({ stateId, sourceItem }) => [stateId, sourceItem])).toEqual([
      ['checkNewBranch', 'BRANCH-14'],
      ['switchNewBranch', 'BRANCH-15'],
      ['checkContinuation', 'BRANCH-16'],
    ]);
    for (const script of scripts) {
      const item = gearsItemFor(gears, script.sourceItem)!;
      expect(item.script).toBe(true);
      expect(item.delegated).toBe(false);
      expect(script.getInput({}).command).toBe(item.prompt.join('\n'));
      const invalid = script.getInput({ ...CONTEXT, deliveryRemote: 'bad\0remote' });
      expect(invalid.command).not.toContain('\0');
      expect(invalid.command).toContain("''");
      const quoted = script.getInput({ ...CONTEXT, deliveryRemote: "origin'<branch>" });
      expect(quoted.command).toContain("'origin'\\''<branch>'");
      const input = script.getInput(CONTEXT);
      const bindings = {
        'branch': CONTEXT.branch,
        'base-revision': CONTEXT.baseRevision,
        'issue-number': CONTEXT.issueNumber,
        'delivery-remote': CONTEXT.deliveryRemote,
        'delivery-repository': CONTEXT.deliveryRepository,
        'delivery-base': CONTEXT.deliveryBase,
      };
      expect(input.command).toBe(Object.entries(bindings).reduce(
        (command, [placeholder, value]) => command.replaceAll(`'<${placeholder}>'`, `'${value}'`),
        item.prompt.join('\n'),
      ));
      expect(input).not.toHaveProperty('prompt');
      expect(input).not.toHaveProperty('role');
      expect(input.result).not.toHaveProperty('needsBossReply');
      expect(Object.entries(input.result)).toEqual(item.results.map(({ guard, description }) => [guard, description]));
      expect(states[script.stateId]?.tags).toContain('playbook.busy');
      expect(states[script.stateId]?.tags).not.toContain('playbook.governed');
    }
  });

  it('requires the receipt-observed base revision before checking a new name', () => {
    const branched = {
      guard: 'newBranch',
      issueNumber: '12',
      deliveryRemote: 'origin',
      deliveryRepository: 'github.com/acme/widgets',
      deliveryBase: ':default',
      branch: 'issue-12-fix-retry',
      issueSummary: 'Issue #12 asks for backoff.',
    };
    expect(
      guards.isNewBranch({ context: CONTEXT, event: done(branched) }, undefined),
    ).toBe(false);
    expect(
      guards.isNewBranch(
        { context: CONTEXT, event: done({ ...branched, baseRevision: '   ' }) },
        undefined,
      ),
    ).toBe(false);
    expect(
      guards.isNewBranch(
        {
          context: CONTEXT,
          event: done({ ...branched, baseRevision: CONTEXT.baseRevision }),
        },
        undefined,
      ),
    ).toBe(true);
    expect(
      guards.isRefused(
        { context: CONTEXT, event: done({ guard: 'refused' }) },
        undefined,
      ),
    ).toBe(false);
  });

  it('requires all retained script identities and receipt evidence on accepted naming outcomes', () => {
    const fresh = {
      guard: 'newBranch', branch: CONTEXT.branch, baseRevision: CONTEXT.baseRevision,
      issueSummary: CONTEXT.issueSummary, issueNumber: CONTEXT.issueNumber,
      deliveryRemote: CONTEXT.deliveryRemote, deliveryRepository: CONTEXT.deliveryRepository,
      deliveryBase: CONTEXT.deliveryBase,
    };
    for (const [guard, candidate] of [
      ['isNewBranch', fresh],
      ['isContinueBranch', {
        guard: 'continueBranch', branch: CONTEXT.branch, baseRevision: CONTEXT.baseRevision,
        issueSummary: CONTEXT.issueSummary, deliveryRemote: CONTEXT.deliveryRemote,
        deliveryRepository: CONTEXT.deliveryRepository, deliveryBase: CONTEXT.deliveryBase,
      }],
    ] as const) {
      expect(guards[guard]({ context: CONTEXT, event: done(candidate) }, undefined)).toBe(true);
      for (const field of ['branch', 'baseRevision', 'issueSummary', 'deliveryRemote', 'deliveryRepository', 'deliveryBase']) {
        for (const missing of [undefined, '', '  ']) {
          expect(guards[guard]({ context: CONTEXT, event: done({ ...candidate, [field]: missing }) }, undefined), `${guard}: ${field}`).toBe(false);
        }
      }
    }
    const acceptsIssueNumber = (issueNumber: unknown) =>
      guards.isNewBranch({ context: CONTEXT, event: done({ ...fresh, issueNumber }) }, undefined);
    for (const value of [0, 12, Number.MAX_SAFE_INTEGER, '0', '12', '000', '0012']) {
      expect(acceptsIssueNumber(value), JSON.stringify(value)).toBe(true);
    }
    for (const value of [
      undefined, null, false, true, [12], -1, 1.5, Number.MAX_SAFE_INTEGER + 1,
      '', '  ', 'twelve', '-1', '+12', '1.5', '1e2', ' 12', '12 ', '00１２',
    ]) {
      expect(acceptsIssueNumber(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('derives the terminal result from typed context only', () => {
    const output = (
      branchMachine as unknown as {
        config: { output: (args: { context: BranchContext }) => unknown };
      }
    ).config.output;
    expect(output({ context: { ...CONTEXT, completion: 'branched' } })).toEqual({
      status: 'branched',
      branch: 'issue-12-fix-retry',
      baseRevision: '1111111111111111111111111111111111111111',
      issueSummary: 'Issue #12 asks for exponential backoff with jitter.',
    });
    expect(
      output({
        context: {
          callerInput: CONTEXT.callerInput,
          coderOutput: 'The delivery remote points to a different GitHub repository.',
          completion: 'refused',
        },
      }),
    ).toEqual({
      status: 'refused',
      coderOutput: 'The delivery remote points to a different GitHub repository.',
    });
    // DR-045: completion without a receipt-observed base revision is guarded
    // out; the output derivation refuses to fabricate one.
    expect(() =>
      output({
        context: {
          ...CONTEXT,
          baseRevision: undefined,
          completion: 'branched',
        },
      }),
    ).toThrow(/without the exact branch name, base revision, and issue summary/);
    expect(() => output({ context: { callerInput: 'Fix #12.' } })).toThrow(
      /without a recorded completion/,
    );
  });

  it('publishes a distinct truthful terminal and exact output for each exit', () => {
    expect(Object.entries(states).filter(([, state]) => state.type === 'final').map(([id]) => id).sort()).toEqual([
      'branched', 'checkoutUnconfirmed', 'checksRefused', 'continued', 'refused',
    ]);
    expect(states.branched?.description).toMatch(/created.*checked out/i);
    expect(states.continued?.description).toMatch(/continu|existing|attached/i);
    expect(states.refused?.description).toMatch(/refus|no branch/i);
    expect(states.checksRefused?.description).toMatch(/check|verif/i);
    expect(states.checkoutUnconfirmed?.description).toMatch(/confirm/i);
    expect(new Set(Object.values(states).filter(state => state.type === 'final').map(state => state.description)).size).toBe(5);
    const output = branchMachine.config.output as (args: { context: BranchContext }) => unknown;
    expect(output({ context: { ...CONTEXT, completion: 'continued' } })).toEqual({
      status: 'continued', branch: CONTEXT.branch, baseRevision: CONTEXT.baseRevision, issueSummary: CONTEXT.issueSummary,
    });
    expect(output({ context: { ...CONTEXT, completion: 'checkoutUnconfirmed' } })).toEqual({
      status: 'checkout-unconfirmed', branch: CONTEXT.branch,
    });
  });

  it('publishes stable descriptions and the correct runtime tags', () => {
    // DR-048: every final state declares whether its outcome means success
    // or failure. BRANCH's completion is a success and its refusal is a
    // failure, so BRANCH's own caller routes it mechanically.
    const terminalKinds: Readonly<Record<string, 'success' | 'failure'>> = {
      branched: 'success',
      continued: 'success',
      refused: 'failure',
      checksRefused: 'failure',
      checkoutUnconfirmed: 'failure',
    };
    expect(
      Object.entries(states)
        .filter(([, state]) => state.type === 'final')
        .map(([id]) => id)
        .sort(),
    ).toEqual(Object.keys(terminalKinds).sort());
    expect(states.createBranch?.tags).toContain('playbook.busy');
    for (const id of ['ready', 'awaitBossReply', 'failed']) {
      expect(states[id]?.tags).toContain('playbook.parked');
    }
    expect(states.failed?.type).not.toBe('final');
    const declaredRoles = new Map(
      enumeratePlayerStates(branchMachine).map(({ stateId, sourceItem }) => [
        stateId,
        gearsItemFor(gears, sourceItem)?.player?.toLowerCase(),
      ]),
    );
    for (const [id, state] of Object.entries(states)) {
      const delegated = declaredRoles.has(id);
      const role = declaredRoles.get(id);
      if (delegated) expect(role, id).toBeDefined();
      expect(state.description, id).toBeTruthy();
      expect(state.meta, id).toEqual({
        playbook: {
          stateId: id,
          description: state.description,
          ...(delegated ? { role } : {}),
          ...(terminalKinds[id] === undefined
            ? {}
            : { terminal: terminalKinds[id] }),
        },
      });
    }
    expect(enumerateRootEvents(branchMachine).startBranch.target).toBe(
      'createBranch',
    );
  });
});
