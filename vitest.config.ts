// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    // NodeNext-style `import './foo.js'` specifiers exist in the
    // source so the compiled output resolves at runtime. During
    // tests, route them back to the `.ts` source — that way `pnpm
    // test` doesn't need a prior `pnpm build` and can't be tripped by
    // a stale `.js` sitting next to a freshly-edited `.ts`.
    //
    // Scope the rewrite to this project's own sources: rewrite only
    // when the resolved relative target has a `.ts` source. A
    // plain regex alias would also catch the same-shaped relative
    // imports inside compiled dependencies (e.g. the published — or
    // link-local — `@sublang/cligent` dist, whose `index.js` does
    // `import './config.js'`), rewriting them to a `.ts` that isn't
    // there and breaking resolution. Those deps ship no `.ts`, so the
    // existence check leaves them on their real `.js`.
    {
      name: 'playbook-source-js-to-ts',
      enforce: 'pre',
      resolveId(source: string, importer: string | undefined) {
        if (importer === undefined) return null;
        const match = /^(\.\.?\/.*)\.js$/.exec(source);
        if (match === null) return null;
        const importerPath = importer.startsWith('file://')
          ? fileURLToPath(importer)
          : importer;
        const tsPath = resolve(dirname(importerPath), `${match[1]}.ts`);
        return existsSync(tsPath) ? tsPath : null;
      },
    },
  ],
  test: {
    setupFiles: ['./scripts/test-support/repository-entry.ts'],
    // These suites spawn real CLI/Git processes and sync durable storage.
    // CPU-count parallelism oversubscribes their shared filesystem; retain
    // parallel files without stretching any operation or test deadline.
    maxWorkers: 2,
    // CLI and TypeScript subprocesses can exceed Vitest's five-second default
    // under CI contention. Individual operation deadlines remain unchanged.
    testTimeout: 30_000,
    // Confine the suite to the reference playbooks' tests under the slc
    // artifact directory. Subpackages carry
    // their own vitest config and dependencies (jsdom, etc.);
    // running them from here would pull deps that aren't in this
    // package's lockfile.
    include: [
      'src/*.test.ts',
      'reference/*/playbooks/*/*.playbook/*.test.ts',
      'reference/sdlc/captain.playbook/*.test.ts',
      'reference/sdlc/code.playbook/*.test.ts',
      'reference/sdlc/review.playbook/*.test.ts',
      'reference/sdlc/decide.playbook/*.test.ts',
      'reference/sdlc/dev.playbook/*.test.ts',
      'reference/sdlc/branch.playbook/*.test.ts',
      'reference/sdlc/pr.playbook/*.test.ts',
      'reference/sdlc/inspect.playbook/*.test.ts',
    ],
  },
});
