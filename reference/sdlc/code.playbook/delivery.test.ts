// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';
import type { PlaybookDeliveryRecord } from '../../../src/runtime.js';
import { projectDelivery, renderDelivery } from './delivery.js';

describe('delivery projection and rendering', () => {
  const rootSessionId = '9a000000-0000-4000-8000-000000000902';
  const project = (milestones: PlaybookDeliveryRecord['milestones']) =>
    projectDelivery(rootSessionId, '/dev', {
      scopeId: '9a000000-0000-4000-8000-000000000903',
      milestones,
    });

  it('omits a projection without milestones', () => {
    expect(projectDelivery(rootSessionId, '/dev', undefined)).toBeUndefined();
    expect(project([])).toBeUndefined();
  });

  it('keeps every milestone and displays the latest complete one first within the list limits', () => {
    const identifiers = Array.from({ length: 10 }, (_, i) => ({ name: `id${i}`, value: `value${i}` }));
    const milestones = Array.from({ length: 7 }, (_, i) => ({
      key: `dev/milestone-${i}`,
      meaning: `Milestone ${i}`,
      complete: i < 2,
      identifiers: i === 1 ? identifiers : [{ name: 'step', value: String(i) }],
    }));
    const projection = project(milestones)!;
    expect(projection).toEqual({ rootSessionId, command: '/dev', complete: true, milestones });
    expect(renderDelivery(projection)).toEqual([
      `Delivered /dev: Milestone 1 · ${identifiers.slice(0, 8).map(({ name, value }) => `${name}=${value}`).join(' · ')} · +2 more`,
      'Progress /dev: Milestone 6 · step=6',
      'Progress /dev: Milestone 5 · step=5',
      'Progress /dev: Milestone 4 · step=4',
      '· +3 more',
    ]);
  });

  it('renders literal single-line fields bounded by Unicode scalar values', () => {
    const exact = '😀'.repeat(160);
    const milestones = [{
      key: 'dev/pr',
      meaning: '*accepted*\t`PR`\nhead\rready\u2028now\u202e!',
      complete: false,
      identifiers: [
        { name: 'pin\u007f', value: exact },
        { name: 'branch', value: `${exact}\u2029tail` },
        { name: 'other', value: '\ud800\u001b[31m' },
      ],
    }];
    const projection = project(milestones)!;
    expect(projection.complete).toBe(false);
    expect(projection.milestones).toEqual(milestones);
    expect(renderDelivery(projection)).toEqual([
      `Progress /dev: *accepted* \`PR\` head ready now ! · pin =${exact} · branch=${exact}… · other=  [31m`,
    ]);
  });
});
