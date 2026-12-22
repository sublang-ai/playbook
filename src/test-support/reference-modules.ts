// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readdirSync } from 'node:fs';

/** Every maintained linked module, found on disk: the packages' and the Captain's. */
export function referencePlaybookModules(): string[] {
  const root = new URL('../../reference/', import.meta.url);
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((path) => `reference/${path.replaceAll('\\', '/')}`)
    .filter(
      (path) =>
        path.endsWith('.playbook.ts') &&
        // Frozen records of an earlier compilation.
        !path.startsWith('reference/compilation-evidence/'),
    )
    .sort();
}
