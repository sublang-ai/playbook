import type { JsonValue, PlaybookEffectBoundary, PlaybookRepositoryObservation } from './runtime.js';
/** One exchange of a call, as its boundary records it. */
export type PreparationChainLink = Pick<PlaybookEffectBoundary, 'baseline' | 'after' | 'check'>;
/**
 * call-continuation-2 / -3: the observation an exchange left the call at — its
 * after observation where its end passed the check, the observation it started
 * from where its end failed it.
 */
export declare function lastPassingObservation(link: PreparationChainLink): PlaybookRepositoryObservation | undefined;
/**
 * call-continuation-4: a preparation's change under a kept baseline is
 * admitted only where HEAD neither moved nor names another branch, and every
 * entry the call's last observation showed as changed is still there,
 * unchanged — so the change only adds entries for paths it showed as
 * unchanged.
 */
export declare function preparationChangeAdmitted(last: PlaybookRepositoryObservation, after: PlaybookRepositoryObservation): boolean;
/**
 * call-continuation-4 / playbook-runtime-67: the entries a call's preparations
 * admitted, derived from its exchanges in order — the entries of each
 * exchange's baseline, and of `current`, an observation the call holds after
 * its last exchange (its checkpoint, or the baseline of the exchange about to
 * start), that are absent from the observation the call last passed before
 * it. A later admission of a path replaces an earlier one.
 */
export declare function preparationAdmittedEntries(chain: readonly PreparationChainLink[], current?: PlaybookRepositoryObservation): Readonly<Record<string, JsonValue>>;
/**
 * playbook-runtime-67: the kept baseline with a preparation's admitted entries
 * counted as part of its projection — HEAD, branch, and worktree identity
 * those of the kept baseline, the projection in path order, and its digest
 * that projection's own. With nothing admitted it is the kept baseline.
 */
export declare function baselineWithAdmittedEntries(baseline: PlaybookRepositoryObservation, admitted: Readonly<Record<string, JsonValue>>): PlaybookRepositoryObservation;
