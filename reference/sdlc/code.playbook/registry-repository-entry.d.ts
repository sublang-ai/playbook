import type { RepositoryEntryOptions } from './host-capabilities.js';
export type RepositoryEntryMap = Readonly<Record<string, RepositoryEntryOptions['mode']>>;
export declare function captureRegistryRepositoryEntry(manifest: object, label: string): RepositoryEntryMap | undefined;
