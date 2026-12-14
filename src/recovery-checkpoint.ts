// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { createHash } from 'node:crypto';
import type { JsonValue, PlaybookEffectLedger, PlaybookRecoveryCheckpoint, PlaybookRuntimeSnapshot } from './runtime.js';

function record(value: JsonValue | undefined): value is Record<string, JsonValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// recovery-2, RFC 9562 §5.5. Independent readers of a pre-call checkpoint
// must agree even when no logical operation recorded the call's identity.
const namespace = Buffer.from('3ee0269acaa84854b4fbaa9ec0b01c49', 'hex');
function legacyCallId(sessionId: string, { stateId, boundaryPrefix, id }: PlaybookRecoveryCheckpoint): string {
  const name = JSON.stringify([sessionId, stateId, boundaryPrefix, id ?? null]);
  const bytes = createHash('sha1').update(namespace).update(name).digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return [bytes.toString('hex', 0, 4), bytes.toString('hex', 4, 6),
    bytes.toString('hex', 6, 8), bytes.toString('hex', 8, 10),
    bytes.toString('hex', 10, 16)].join('-');
}

/** Read a validated, frozen snapshot against the ledger admitted for this start. */
export function restoredCheckpoint(
  snapshot: PlaybookRuntimeSnapshot,
  sessionId: string,
  adoption?: { sourceSessionId: string; ledger: PlaybookEffectLedger },
): PlaybookRecoveryCheckpoint | undefined {
  const checkpoint = snapshot.recoveryCheckpoint;
  if (!checkpoint || checkpoint.call !== undefined) return checkpoint;
  const { machine, stateId, boundaryPrefix } = checkpoint;
  if (!record(machine) || !record(machine.children)) return checkpoint;
  const children = Object.values(machine.children);
  if (children.length !== 1 || !record(children[0]) || children[0].src !== 'player') return checkpoint;

  const ledger = adoption?.ledger ?? snapshot.effectLedger;
  const retainedSource = snapshot.retainedEffectSourceSessionId ??
    snapshot.retainedEffectReconciliation?.sourceSessionId ?? adoption?.sourceSessionId;
  // An answer's boundary can precede the step-start save. Include that
  // last prefix boundary only while it ends its operation's chain.
  for (let i = Math.max(0, boundaryPrefix - 1); i < ledger.boundaries.length; i++) {
    const boundary = ledger.boundaries[i]!;
    if (boundary.playbookId !== snapshot.playbookId ||
        (boundary.runtimeSessionId !== sessionId && boundary.runtimeSessionId !== retainedSource) ||
        boundary.sourceStateId !== stateId || boundary.logicalOperationId === undefined) continue;
    const operation = ledger.logicalOperations.find(
      op => op.operationId === boundary.logicalOperationId && op.logicalReceipt === undefined,
    );
    if (!operation || (i < boundaryPrefix && operation.boundaryIds.at(-1) !== boundary.boundaryId)) continue;
    const call = Object.freeze({ operationId: operation.operationId, exchanges: operation.boundaryIds.length });
    return Object.freeze({ ...checkpoint, call });
  }
  const operationId = legacyCallId(adoption?.sourceSessionId ?? sessionId, checkpoint);
  return Object.freeze({ ...checkpoint, call: Object.freeze({ operationId, exchanges: 1 }) });
}
