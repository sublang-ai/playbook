// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { PlaybookDeliveryRecord } from '../../../src/runtime.js';

export interface DeliveryProjection {
  readonly rootSessionId: string;
  readonly command: string;
  readonly complete: boolean;
  readonly milestones: PlaybookDeliveryRecord['milestones'];
}

/** The current request's milestones, in the order reached (delivered-runs-2). */
export function projectDelivery(
  rootSessionId: string,
  command: string,
  record: PlaybookDeliveryRecord | undefined,
): DeliveryProjection | undefined {
  if (record === undefined || record.milestones.length === 0) return undefined;
  const { milestones } = record;
  return { rootSessionId, command, complete: milestones.some(({ complete }) => complete), milestones };
}

function deliveryField(value: string): string {
  let text = '';
  let length = 0;
  for (const scalar of value) {
    if (length === 160) return `${text}…`;
    text += /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(scalar) ? ' ' : scalar;
    length++;
  }
  return text;
}

const DELIVERY_MILESTONE_LIMIT = 4;
const DELIVERY_LIST_LIMIT = 8;
const DELIVERY_SEPARATOR = ' · ';

/** Bounded delivery lines for a stop or a normal finish (delivered-runs-3, -9). */
export function renderDelivery(
  projection: Pick<DeliveryProjection, 'command' | 'milestones'>,
): string[] {
  const command = deliveryField(projection.command);
  const milestones = [...projection.milestones].reverse();
  const complete = milestones.findIndex((milestone) => milestone.complete);
  if (complete > 0) milestones.unshift(...milestones.splice(complete, 1));
  const lines = milestones.slice(0, DELIVERY_MILESTONE_LIMIT).map((milestone) => {
    const label = milestone.complete ? 'Delivered' : 'Progress';
    const identifiers = milestone.identifiers.slice(0, DELIVERY_LIST_LIMIT).map(
      ({ name, value }) => `${deliveryField(name)}=${deliveryField(value)}`,
    );
    const omitted = milestone.identifiers.length - identifiers.length;
    if (omitted > 0) identifiers.push(`+${omitted} more`);
    return [`${label} ${command}: ${deliveryField(milestone.meaning)}`, ...identifiers]
      .join(DELIVERY_SEPARATOR);
  });
  const omittedMilestones = milestones.length - lines.length;
  if (omittedMilestones > 0) lines.push(`· +${omittedMilestones} more`);
  return lines;
}
