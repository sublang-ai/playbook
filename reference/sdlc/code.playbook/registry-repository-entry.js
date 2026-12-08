// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
export function captureRegistryRepositoryEntry(manifest, label) {
    const declaration = Object.getOwnPropertyDescriptor(manifest, 'repositoryEntry');
    if (declaration === undefined)
        return undefined;
    if (!Object.hasOwn(declaration, 'value')) {
        throw new Error(`${label}: repositoryEntry must be a data property`);
    }
    const map = declaration.value;
    if (map === null || typeof map !== 'object' || Array.isArray(map)) {
        throw new Error(`${label}: repositoryEntry must be a plain object`);
    }
    const prototype = Object.getPrototypeOf(map);
    if (prototype !== Object.prototype && prototype !== null) {
        throw new Error(`${label}: repositoryEntry must be a plain object`);
    }
    const descriptors = Object.getOwnPropertyDescriptors(map);
    const entries = [];
    for (const key of Reflect.ownKeys(descriptors)) {
        if (typeof key !== 'string' || key.length === 0 || key !== key.trim()) {
            throw new Error(`${label}: repositoryEntry keys must be trimmed nonblank strings`);
        }
        const descriptor = descriptors[key];
        if (!Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
            throw new Error(`${label}: repositoryEntry.${key} must be an enumerable data property`);
        }
        const mode = descriptor.value;
        if (mode !== 'new-work' && mode !== 'existing-work') {
            throw new Error(`${label}: repositoryEntry.${key} must be new-work or existing-work`);
        }
        entries.push([key, mode]);
    }
    return Object.freeze(Object.fromEntries(entries));
}
