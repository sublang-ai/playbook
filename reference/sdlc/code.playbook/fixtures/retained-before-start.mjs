// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

/**
 * The generation a settled record retains of the run `progress` saved. That
 * snapshot was saved with its exchange's start, so its ledger holds that
 * exchange's started boundary without a receipt; a generation is retained
 * only between boundaries, so it holds the ledger before that start.
 */
export function retainedBeforeStart(progress) {
  const saved = progress.effectLedger;
  const started = new Set(saved.boundaries.filter((b) => b.physicalReceipt === undefined).map((b) => b.boundaryId));
  const boundaries = saved.boundaries.filter((b) => !started.has(b.boundaryId));
  const logicalOperations = saved.logicalOperations
    .map((o) => ({ ...o, boundaryIds: o.boundaryIds.filter((id) => !started.has(id)) }))
    .filter((o) => o.boundaryIds.length > 0);
  const effectLedger = {
    ...saved,
    revision: boundaries.length + logicalOperations.length === 0 ? 0 : Math.max(1, saved.revision - started.size),
    boundaries,
    logicalOperations,
  };
  const frames = progress.frames.map((frame) => {
    const { failedEffectAttempt: attempt, delivery, ...runtime } = frame.runtime;
    if (delivery) {
      const boundaryIds = delivery.boundaryIds.filter((id) => !started.has(id));
      if (delivery.milestones.length || boundaryIds.length) {
        runtime.delivery = { ...delivery, boundaryIds };
      }
    }
    const failedEffectAttempt = attempt === undefined ? undefined
      : boundaries.some(({ sequence }) => sequence > attempt.boundaryPrefix) ? attempt : { ...attempt, attemptId: null };
    return { ...frame, runtime: { ...runtime, effectLedger, ...(failedEffectAttempt === undefined ? {} : { failedEffectAttempt }) } };
  });
  return { effectLedger, frames };
}
