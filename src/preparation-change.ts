// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// A preparation's admitted change to an open call's repository
// (call-continuation-4). What a preparation admitted is never stored apart:
// it is read from the effect ledger, as the entries an observation of the
// call holds that the observation the call last passed before it did not.
// Internal to the shared factory, the effect-ledger validator, and the
// current host's repository effects.

import { createHash } from 'node:crypto';
import type {
  JsonValue,
  PlaybookEffectBoundary,
  PlaybookRepositoryObservation,
} from './runtime.js';

type Projection = PlaybookRepositoryObservation['projection'];

/** One exchange of a call, as its boundary records it. */
export type PreparationChainLink = Pick<
  PlaybookEffectBoundary,
  'baseline' | 'after' | 'check'
>;

function own(projection: Projection, path: string): boolean {
  return Object.prototype.hasOwnProperty.call(projection, path);
}

/**
 * call-continuation-2 / -3: the observation an exchange left the call at — its
 * after observation where its end passed the check, the observation it started
 * from where its end failed it.
 */
export function lastPassingObservation(
  link: PreparationChainLink,
): PlaybookRepositoryObservation | undefined {
  return link.check === 'failed' ? link.baseline : link.after;
}

/**
 * call-continuation-4: a preparation's change under a kept baseline is
 * admitted only where HEAD neither moved nor names another branch, and every
 * entry the call's last observation showed as changed is still there,
 * unchanged — so the change only adds entries for paths it showed as
 * unchanged.
 */
export function preparationChangeAdmitted(
  last: PlaybookRepositoryObservation,
  after: PlaybookRepositoryObservation,
): boolean {
  return (
    last.worktree === after.worktree &&
    last.gitDir === after.gitDir &&
    last.head === after.head &&
    (last.branch ?? null) === (after.branch ?? null) &&
    Object.keys(last.projection).every(
      (path) =>
        own(after.projection, path) &&
        JSON.stringify(after.projection[path]) ===
          JSON.stringify(last.projection[path]),
    )
  );
}

/**
 * call-continuation-4 / playbook-runtime-67: the entries a call's preparations
 * admitted, derived from its exchanges in order — the entries of each
 * exchange's baseline, and of `current`, an observation the call holds after
 * its last exchange (its checkpoint, or the baseline of the exchange about to
 * start), that are absent from the observation the call last passed before
 * it. A later admission of a path replaces an earlier one.
 */
export function preparationAdmittedEntries(
  chain: readonly PreparationChainLink[],
  current?: PlaybookRepositoryObservation,
): Readonly<Record<string, JsonValue>> {
  const admitted: Record<string, JsonValue> = {};
  const take = (
    last: PlaybookRepositoryObservation | undefined,
    next: PlaybookRepositoryObservation,
  ): void => {
    if (last === undefined) return;
    for (const path of Object.keys(next.projection)) {
      if (!own(last.projection, path)) put(admitted, path, next.projection[path]!);
    }
  };
  // An observation the previous exchange left, or started from, holds
  // nothing a preparation admitted.
  const after = (
    previous: PreparationChainLink,
    next: PlaybookRepositoryObservation,
  ): void => {
    if (
      sameState(previous.after, next) ||
      (previous.check === 'failed' && sameState(previous.baseline, next))
    ) {
      return;
    }
    take(lastPassingObservation(previous), next);
  };
  for (let index = 1; index < chain.length; index += 1) {
    after(chain[index - 1]!, chain[index]!.baseline);
  }
  const latest = chain.at(-1);
  if (current !== undefined && latest !== undefined) after(latest, current);
  return admitted;
}

/**
 * playbook-runtime-67: a path map keeps every reported path as its own entry,
 * `__proto__` included, which plain assignment would hand to the prototype
 * setter and lose.
 */
function put(map: Record<string, JsonValue>, path: string, value: JsonValue): void {
  Object.defineProperty(map, path, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Two observations of one repository state, whatever branch they record. */
function sameState(
  left: PlaybookRepositoryObservation | undefined,
  right: PlaybookRepositoryObservation,
): boolean {
  return (
    left !== undefined &&
    left.worktree === right.worktree &&
    left.gitDir === right.gitDir &&
    left.head === right.head &&
    left.projectionDigest === right.projectionDigest &&
    JSON.stringify(left.projection) === JSON.stringify(right.projection)
  );
}

/**
 * playbook-runtime-67: the kept baseline with a preparation's admitted entries
 * counted as part of its projection — HEAD, branch, and worktree identity
 * those of the kept baseline, the projection in path order, and its digest
 * that projection's own. With nothing admitted it is the kept baseline.
 */
export function baselineWithAdmittedEntries(
  baseline: PlaybookRepositoryObservation,
  admitted: Readonly<Record<string, JsonValue>>,
): PlaybookRepositoryObservation {
  const paths = Object.keys(admitted);
  if (paths.length === 0) return baseline;
  const merged: Record<string, JsonValue> = {};
  for (const path of [
    ...new Set([...Object.keys(baseline.projection), ...paths]),
  ].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))) {
    put(merged, path, own(admitted, path) ? admitted[path]! : baseline.projection[path]!);
  }
  return {
    ...baseline,
    projection: merged,
    projectionDigest: `sha256:${createHash('sha256')
      .update(JSON.stringify(merged))
      .digest('hex')}`,
  };
}
