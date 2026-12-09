// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it, vi } from 'vitest';
import { createMachine } from 'xstate';

import { compileDeliveryMilestones } from './delivery-milestone.js';

function compile(playbook: object, src?: string) {
  const machine = createMachine({
    id: 'relay-fixture',
    initial: 'call',
    states: {
      call: {
        id: 'xstate-call',
        meta: { playbook },
        ...(src === undefined ? {} : { invoke: { src } }),
      },
      other: { invoke: { src: 'playbook' } },
    },
  });
  return compileDeliveryMilestones(machine, { governedPlayerStates: {} });
}

describe('delivery relay declaration', () => {
  it('captures the declaration by published state ID at compilation', () => {
    const playbook = { stateId: 'call', delivery: { relay: true } };
    const compiled = compile(playbook, 'playbook');
    playbook.stateId = 'changed';
    playbook.delivery.relay = false;

    expect(compiled.relays('call')).toBe(true);
    expect(compiled.relays('xstate-call')).toBe(false);
    expect(compiled.relays('changed')).toBe(false);
    expect(compiled.relays('other')).toBe(false);
  });

  it.each([
    undefined, null, true, {}, { relay: false }, { relay: 'true' },
    { relay: true, extra: true },
    Object.create({ relay: true }),
    Object.defineProperty({ relay: true }, 'extra', { value: true }),
    { relay: true, [Symbol('extra')]: true },
  ])('rejects malformed delivery metadata (%j)', (delivery) => {
    expect(() => compile({ stateId: 'call', delivery }, 'playbook'))
      .toThrow(/meta\.playbook\.delivery/);
  });

  it('rejects inherited relay declarations and accessors without invoking them', () => {
    const getter = vi.fn(() => true);
    const delivery = Object.defineProperty({}, 'relay', { enumerable: true, get: getter });
    expect(() => compile({ stateId: 'call', delivery }, 'playbook'))
      .toThrow(/meta\.playbook\.delivery\.relay/);

    const declarationGetter = vi.fn(() => ({ relay: true }));
    const playbook = Object.defineProperty({ stateId: 'call' }, 'delivery', {
      enumerable: true, get: declarationGetter,
    });
    expect(() => compile(playbook, 'playbook')).toThrow(/meta\.playbook\.delivery/);
    expect(() => compile(Object.create({ delivery: { relay: true } }), 'playbook'))
      .toThrow(/meta\.playbook\.delivery/);
    expect(getter).not.toHaveBeenCalled();
    expect(declarationGetter).not.toHaveBeenCalled();
  });

  it.each([undefined, 'player', 'script'])('rejects a declaration on a state with actor %s', (src) => {
    expect(() => compile({ stateId: 'call', delivery: { relay: true } }, src))
      .toThrow(/requires a nested playbook invocation/);
  });
});
