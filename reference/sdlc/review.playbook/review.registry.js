// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import createPlaybookRuntime from './review.playbook.js';
export const reviewStateCountLabels = {
    firstReview: 'review round',
    firstReviewUnclassified: 'review round',
    reviewAfterFix: 'review round',
    reviewAfterRejection: 'rebuttal',
};
export const reviewCopyPasteGuardNames = [
    'hasFindings',
    'readyWithFindings',
    'committed',
    'rejectedAll',
];
function countNoun(count, singular, plural = `${singular}s`) {
    return `${count} ${count === 1 ? singular : plural}`;
}
export function reviewSavedCountsLine(counts, rounds) {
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
export const reviewSummaryPolicy = {
    stateCountLabels: reviewStateCountLabels,
    copyPasteGuardNames: reviewCopyPasteGuardNames,
    savedCountsLine: reviewSavedCountsLine,
};
export function validateReviewOptions(optionSlice) {
    if (optionSlice === undefined)
        return Object.freeze({});
    if (optionSlice === null ||
        typeof optionSlice !== 'object' ||
        Array.isArray(optionSlice)) {
        throw new Error('captain.options.playbooks.review.options must be an object');
    }
    const keys = Object.keys(optionSlice);
    if (keys.length > 0) {
        throw new Error(`Unknown config field captain.options.playbooks.review.options.${keys[0]}`);
    }
    return Object.freeze({});
}
export const reviewPlaybookRegistryEntry = {
    id: 'review',
    command: 'review',
    intent: 'review committed changes against their intent, verify implementation checks and resolve findings',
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
