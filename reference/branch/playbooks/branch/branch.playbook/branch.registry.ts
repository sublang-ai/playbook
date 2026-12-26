// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import createPlaybookRuntime, { type PlaybookRuntime } from './branch.playbook.js';

export interface PlaybookSummaryPolicy {
  stateCountLabels: Readonly<Record<string, string>>;
  copyPasteGuardNames: readonly string[];
  savedCountsLine(
    counts: { interruptions: number; copyPastes: number },
    rounds: number,
  ): string;
}

export type BranchOptions = Readonly<Record<string, never>>;

export interface BranchPlaybookRegistryEntry {
  id: 'branch';
  command: 'branch';
  intent: string;
  artifactSchema: 4;
  runtimeProfile: {
    readonly kind: 'shared-factory';
    readonly compat: {
      readonly artifactSchema: 4;
      readonly runtimeAbi: number;
    };
  };
  requiredRoleIds: readonly ['coder'];
  concurrentRoleSets: readonly [];
  summaryPolicy: PlaybookSummaryPolicy;
  validateOptions(optionSlice: unknown): BranchOptions;
  createRuntime(options: BranchOptions): PlaybookRuntime;
}

// Only the naming decision invokes Coder.
export const branchStateCountLabels = {
  nameBranch: 'branching round',
} as const;

export const branchCopyPasteGuardNames = ['newBranch', 'continueBranch'] as const;

function countNoun(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function branchSavedCountsLine(
  counts: { interruptions: number; copyPastes: number },
  rounds: number,
): string {
  return [
    'Saved you',
    countNoun(counts.interruptions, 'interruption'),
    'and',
    countNoun(counts.copyPastes, 'copy-paste'),
    'across',
    countNoun(rounds, 'round'),
    'of branching.',
  ].join(' ');
}

export const branchSummaryPolicy: PlaybookSummaryPolicy = {
  stateCountLabels: branchStateCountLabels,
  copyPasteGuardNames: branchCopyPasteGuardNames,
  savedCountsLine: branchSavedCountsLine,
};

export function validateBranchOptions(optionSlice: unknown): BranchOptions {
  if (optionSlice === undefined) return Object.freeze({});
  if (
    optionSlice === null ||
    typeof optionSlice !== 'object' ||
    Array.isArray(optionSlice)
  ) {
    throw new Error(
      'captain.options.playbooks.branch.options must be an object',
    );
  }
  const keys = Object.keys(optionSlice);
  if (keys.length > 0) {
    throw new Error(
      `Unknown config field captain.options.playbooks.branch.options.${keys[0]}`,
    );
  }
  return Object.freeze({});
}

export const branchPlaybookRegistryEntry: BranchPlaybookRegistryEntry = {
  id: 'branch',
  command: 'branch',
  intent:
    'verify the delivery destination and create a new branch or confirm explicit continuation on the named current branch, preserving local changes',
  artifactSchema: 4,
  runtimeProfile: Object.freeze({
    kind: 'shared-factory',
    compat: createPlaybookRuntime.compat,
  }),
  requiredRoleIds: ['coder'],
  concurrentRoleSets: [],
  summaryPolicy: branchSummaryPolicy,
  validateOptions: validateBranchOptions,
  createRuntime(options) {
    return createPlaybookRuntime(options);
  },
};

export default branchPlaybookRegistryEntry;
