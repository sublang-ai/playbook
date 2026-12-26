// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
/** Reviewed definition identifiers understood by this portable checker. */
export const CONTROLLER_COMPLETION_V1 = 'sublang.playbook.controller-completion.v1';
// Captured from the checker's locked Playbook definitions. Adoption tests
// compare this standalone fallback with the actual pair in the release.
export const DEFAULT_CONTROLLER_COMPLETION_CONTRACT = null;
export function resolveControllerCompletionContract(value) {
    if (value === undefined)
        return DEFAULT_CONTROLLER_COMPLETION_CONTRACT;
    if (value === null || value === CONTROLLER_COMPLETION_V1)
        return value;
    throw new Error('environment: unsupported controller completion contract for gears2fsm.md and link.md: ' +
        (typeof value === 'string' ? JSON.stringify(value) : typeof value) +
        '. Use a compatible definition pair and checker.');
}
