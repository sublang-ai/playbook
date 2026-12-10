// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import createPlaybookRuntime, {
  type PlaybookHostCapabilities,
  type PlaybookRuntime,
} from './review.playbook.js';
import type { PlaybookHostConstructionCapabilities } from '../code.playbook/playbook-captain.js';

export interface PlaybookSummaryPolicy {
  stateCountLabels: Readonly<Record<string, string>>;
  copyPasteGuardNames: readonly string[];
  savedCountsLine(
    counts: { interruptions: number; copyPastes: number },
    rounds: number,
  ): string;
}

export type ReviewOptions = Readonly<Record<string, never>>;

export interface ReviewPlaybookRegistryEntry {
  id: 'review';
  command: 'review';
  intent: string;
  artifactSchema: 3;
  runtimeProfile: {
    readonly kind: 'shared-factory';
    readonly compat: {
      readonly artifactSchema: 3;
      readonly runtimeAbi: number;
    };
  };
  requiredRoleIds: readonly ['coder', 'reviewer'];
  concurrentRoleSets: readonly [];
  readonly repositoryEntry: Readonly<{
    firstReview: 'existing-work';
    firstReviewUnclassified: 'existing-work';
  }>;
  summaryPolicy: PlaybookSummaryPolicy;
  validateOptions(optionSlice: unknown): ReviewOptions;
  // The linked module types live authority as opaque (link-materialization);
  // the Captain entry binds its own construction capabilities here.
  createRuntime(
    options: ReviewOptions,
    hostCapabilities: PlaybookHostConstructionCapabilities &
      PlaybookHostCapabilities,
  ): PlaybookRuntime;
}

export const reviewStateCountLabels = {
  firstReview: 'review round',
  firstReviewUnclassified: 'review round',
  reviewAfterFix: 'review round',
  reviewAfterRejection: 'rebuttal',
} as const;

export const reviewCopyPasteGuardNames = [
  'hasFindings',
  'readyWithFindings',
  'committed',
  'rejectedAll',
] as const;

function countNoun(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function reviewSavedCountsLine(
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
    'of reviews/rebuttals.',
  ].join(' ');
}

export const reviewSummaryPolicy: PlaybookSummaryPolicy = {
  stateCountLabels: reviewStateCountLabels,
  copyPasteGuardNames: reviewCopyPasteGuardNames,
  savedCountsLine: reviewSavedCountsLine,
};

export function validateReviewOptions(optionSlice: unknown): ReviewOptions {
  if (optionSlice === undefined) return Object.freeze({});
  if (
    optionSlice === null ||
    typeof optionSlice !== 'object' ||
    Array.isArray(optionSlice)
  ) {
    throw new Error(
      'captain.options.playbooks.review.options must be an object',
    );
  }
  const keys = Object.keys(optionSlice);
  if (keys.length > 0) {
    throw new Error(
      `Unknown config field captain.options.playbooks.review.options.${keys[0]}`,
    );
  }
  return Object.freeze({});
}

export const reviewPlaybookRegistryEntry: ReviewPlaybookRegistryEntry = {
  id: 'review',
  command: 'review',
  intent:
    'review committed changes against their intent, verify implementation checks and resolve findings',
  artifactSchema: 3,
  runtimeProfile: Object.freeze({
    kind: 'shared-factory',
    compat: createPlaybookRuntime.compat,
  }),
  requiredRoleIds: ['coder', 'reviewer'],
  concurrentRoleSets: [],
  repositoryEntry: Object.freeze({
    firstReview: 'existing-work',
    firstReviewUnclassified: 'existing-work',
  }),
  summaryPolicy: reviewSummaryPolicy,
  validateOptions: validateReviewOptions,
  createRuntime(options, hostCapabilities) {
    return createPlaybookRuntime({
      configuredOptions: options,
      hostCapabilities,
    });
  },
};

export default reviewPlaybookRegistryEntry;
