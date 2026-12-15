// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { PlaybookHostConstructionCapabilities } from '../code.playbook/playbook-captain.js';
// Consumers resolve the public declaration without type-checking SLC's
// source-only FSM import under their own compiler options.
import type { PlaybookHostCapabilities, PlaybookRuntime } from '@sublang/playbook/pr/playbook';
import createPlaybookRuntime from './pr.playbook.js';

export interface PlaybookSummaryPolicy {
  stateCountLabels: Readonly<Record<string, string>>;
  copyPasteGuardNames: readonly string[];
  savedCountsLine(
    counts: { interruptions: number; copyPastes: number },
    rounds: number,
  ): string;
}

export type PrOptions = Readonly<Record<string, never>>;

export interface PrPlaybookRegistryEntry {
  id: 'pr';
  command: 'pr';
  intent: string;
  artifactSchema: 3;
  runtimeProfile: {
    readonly kind: 'shared-factory';
    readonly compat: {
      readonly artifactSchema: 3;
      readonly runtimeAbi: number;
    };
  };
  requiredRoleIds: readonly ['coder'];
  concurrentRoleSets: readonly [];
  readonly repositoryEntry: Readonly<{ openPullRequest: 'existing-work' }>;
  summaryPolicy: PlaybookSummaryPolicy;
  validateOptions(optionSlice: unknown): PrOptions;
  createRuntime(
    options: PrOptions,
    hostCapabilities: PlaybookHostConstructionCapabilities &
      PlaybookHostCapabilities,
  ): PlaybookRuntime;
}

// CODE owns and labels the rounds of each repair. PR's suspended
// call state only delegates to that child and must not double-count its
// rounds; its script states run no agent at all. Only the Coder publication
// round is PR's own.
export const prStateCountLabels = {
  openPullRequest: 'publication round',
} as const;

export const prCopyPasteGuardNames = ['opened'] as const;

function countNoun(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function prSavedCountsLine(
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
    'of delivery.',
  ].join(' ');
}

export const prSummaryPolicy: PlaybookSummaryPolicy = {
  stateCountLabels: prStateCountLabels,
  copyPasteGuardNames: prCopyPasteGuardNames,
  savedCountsLine: prSavedCountsLine,
};

export function validatePrOptions(optionSlice: unknown): PrOptions {
  if (optionSlice === undefined) return Object.freeze({});
  if (
    optionSlice === null ||
    typeof optionSlice !== 'object' ||
    Array.isArray(optionSlice)
  ) {
    throw new Error('captain.options.playbooks.pr.options must be an object');
  }
  const keys = Object.keys(optionSlice);
  if (keys.length > 0) {
    throw new Error(
      `Unknown config field captain.options.playbooks.pr.options.${keys[0]}`,
    );
  }
  return Object.freeze({});
}

export const prPlaybookRegistryEntry: PrPlaybookRegistryEntry = {
  id: 'pr',
  command: 'pr',
  intent:
    'publish a branch head with clean independent review and passing verification for the full proposed delivery, wait for its pull request checks, repair actionable failures through code, and merge it',
  artifactSchema: 3,
  runtimeProfile: Object.freeze({
    kind: 'shared-factory',
    compat: createPlaybookRuntime.compat,
  }),
  requiredRoleIds: ['coder'],
  concurrentRoleSets: [],
  repositoryEntry: Object.freeze({ openPullRequest: 'existing-work' }),
  summaryPolicy: prSummaryPolicy,
  validateOptions: validatePrOptions,
  createRuntime(options, hostCapabilities) {
    // The script states run `gh` and `git` in the repository the host
    // governs: the linked `cwd` option is composed here from the host's
    // authority working directory (DR-040 §2), never from configuration.
    return createPlaybookRuntime({
      configuredOptions: { ...options, cwd: hostCapabilities.authority.cwd },
      hostCapabilities,
    });
  },
};

export default prPlaybookRegistryEntry;
