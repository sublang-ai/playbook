// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import createPlaybookRuntime from './branch.playbook.js';
// Only the naming decision invokes Coder.
export const branchStateCountLabels = {
    createBranch: 'branching round',
};
export const branchCopyPasteGuardNames = ['newBranch', 'continueBranch'];
function countNoun(count, singular, plural = `${singular}s`) {
    return `${count} ${count === 1 ? singular : plural}`;
}
export function branchSavedCountsLine(counts, rounds) {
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
export const branchSummaryPolicy = {
    stateCountLabels: branchStateCountLabels,
    copyPasteGuardNames: branchCopyPasteGuardNames,
    savedCountsLine: branchSavedCountsLine,
};
export function validateBranchOptions(optionSlice) {
    if (optionSlice === undefined)
        return Object.freeze({});
    if (optionSlice === null ||
        typeof optionSlice !== 'object' ||
        Array.isArray(optionSlice)) {
        throw new Error('captain.options.playbooks.branch.options must be an object');
    }
    const keys = Object.keys(optionSlice);
    if (keys.length > 0) {
        throw new Error(`Unknown config field captain.options.playbooks.branch.options.${keys[0]}`);
    }
    return Object.freeze({});
}
export const branchPlaybookRegistryEntry = {
    id: 'branch',
    command: 'branch',
    intent: 'verify the delivery destination and create a new branch or confirm explicit continuation on the named current branch, preserving local changes',
    artifactSchema: 3,
    runtimeProfile: Object.freeze({
        kind: 'shared-factory',
        compat: createPlaybookRuntime.compat,
    }),
    requiredRoleIds: ['coder'],
    concurrentRoleSets: [],
    repositoryEntry: Object.freeze({ createBranch: 'existing-work' }),
    summaryPolicy: branchSummaryPolicy,
    validateOptions: validateBranchOptions,
    createRuntime(options, hostCapabilities) {
        return createPlaybookRuntime({
            configuredOptions: { ...options, cwd: hostCapabilities.authority.cwd },
            hostCapabilities,
        });
    },
};
export default branchPlaybookRegistryEntry;
