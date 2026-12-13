// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, vi } from 'vitest';

// Each isolated Vitest file gets one account shared by its hosts and
// children. Load the real coordinator lazily so suite mocks still apply.
export const entryParent = await realpath(await mkdtemp(join(tmpdir(), 'playbook-test-account-')));
afterAll(() => rm(entryParent, { recursive: true, force: true }));

vi.doMock('../../reference/sdlc/code.playbook/bin/repository-effects.js', async (load) => {
  const effects = await load<typeof import('../../reference/sdlc/code.playbook/bin/repository-effects.js')>();
  const paths = effects._internal.entryPaths;
  const resolveParent = paths.parent;
  // Only the namespace tests pass explicit platform facts. Restore local
  // spies to this scratch default even if an entry is still settling.
  paths.parent = (facts) => facts === undefined ? Promise.resolve(entryParent) : resolveParent(facts);
  return effects;
});
