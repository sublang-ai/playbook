<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-142: Reference playbooks as spec packages

## Status

Planned on `reference-spec-packages` at `44f8ce0c` (2026-12-22).
DECIDE recorded the design in `5a2af9be` and resolved review in `6f5f8852` and `44f8ce0c`.
Task 1 is implemented and verified; Coder's work is complete.
Independent review, the pull request and the merge are pending.
Boss approved moving the human-owned Sources under `reference/sdlc` with their text unchanged.
Delivery is authorized through one PR to `sublang-ai/playbook` targeting `main`, merged on green, with no issue to close, no release and no version change.
The PR text describes only the change, with no tool or session footer.

## Intent

Make `reference/` the home where BRANCH, CODE, DECIDE, DEV, INSPECT, PR and REVIEW are developed as the spec packages `sublang/<id>`, ready to publish to https://spex.sublang.ai.
This change only prepares the packages under [DR-125](../decisions/125-reference-playbooks-are-spec-packages.md).
Publishing them and dropping them from the npm package come later.

## Deliverables

- [x] Seven packages under `reference/<id>/`, with no second maintained copy of any file.
- [x] Captain, playbook behavior and prompts, names, and the npm package's exports and commands unchanged.
- [x] One package check in CI, passing for all seven.

## Tasks

1. [x] **Move the seven playbooks into their packages and add the check.** In one commit:

   | Obligation | Work |
   | --- | --- |
   | Packages | Move each Source and its compiled files with `git mv`, plus INSPECT's four generated checks and `.slc-verify/`. Add each `meta.yaml`, starting at version `1.0.0` with `^1.0.0` dependencies, and each `package.json` [[reference-packages-1](../packages/reference-packages.md#reference-packages-1)] [[reference-packages-2](../packages/reference-packages.md#reference-packages-2)]. Leave Captain, `doc.md`, `doc-meta.md`, the engine and all hand-written tests in `reference/sdlc/`. |
   | Spex manifest | Add `reference/spex.yaml` with `git add -f`, because this checkout's `.git/info/exclude` hides it [[reference-packages-4](../packages/reference-packages.md#reference-packages-4)]. |
   | Package imports | Import engine types in the registries from `@sublang/playbook/playbook-captain`. Import PR's own types from `./pr.playbook.js`, and its FSM in `pr.playbook.ts` from `./pr.fsm.js` so the public type test still passes [[reference-packages-3](../packages/reference-packages.md#reference-packages-3)]. |
   | Self-link | Add the root development dependency and its lockfile entry. Admit exactly that link in the `release-19` test [[reference-packages-6](../packages/reference-packages.md#reference-packages-6)] [[release-19](../packages/release.md#release-19)]. |
   | npm package | Point `exports` and `files` at the new paths. Keep every export name, `bin`, script and the version. |
   | Path users | Update `tsconfig.json`, `vitest.config.ts`, engine and test imports, `scripts/`, the README, and Markdown links in the changelog and older intent records. Keep Captain first in the `tsconfig.json` includes so its declarations do not change. |
   | Checks that would pass without looking | Cover the new folders in the built-file lists of `ci.yml` and `release.yml`, and in the folder scans of `src/slc-source-contract.test.ts`, `src/dismiss-parked-runtime.integration.test.ts` and `src/xstate-playbook-runtime.test.ts`. |
   | Package check | Add `scripts/check-reference-packages.mjs` and run it on Node 22 in the existing `playbook` CI job [[reference-packages-5](../packages/reference-packages.md#reference-packages-5)]. |
   | Changelog | Note the changed file paths inside the npm package under `[Unreleased]`. |

   Keep 20.0.0 upgrade tests on the old paths for the published 20.0.0 package.
   Change specs only where the work shows them wrong.

## Verification

Apply the staged change as one commit in a throwaway clone and run everything there, because the `release-19` test reads the committed manifest and lockfile.
Install with `npx -y pnpm@9 install --frozen-lockfile`, the version CI uses.
Unset three variables an agent's shell may set: `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`, which one adapter test rejects, and `FORCE_COLOR` and `NO_COLOR`, because the release smoke cannot read a colored test count.

- **Specs and build:** run `npx --no-install spex lint`, `node scripts/check-links.mjs`, `bash scripts/check-spdx.sh` and `npm run build`. Confirm that `git status --short` prints nothing after the build.
- **Unchanged playbooks:** run this loop, which must print nothing:

  ```sh
  for id in branch code decide dev inspect pr review; do
    new=reference/$id/playbooks/$id
    git diff 2739eb3c:reference/sdlc/$id.md HEAD:$new/$id.md
    for f in gears.md fsm.ts fsm.js fsm.d.ts playbook.js playbook.d.ts registry.js; do
      git diff 2739eb3c:reference/sdlc/$id.playbook/$id.$f HEAD:$new/$id.playbook/$id.$f
    done
  done
  ```

  Read the same diff for `playbook.ts`, `registry.ts` and `registry.d.ts` and confirm that only import lines changed.
- **Unchanged Captain, drafts and compiler:** run `git diff 2739eb3c HEAD -- reference/sdlc/captain.md 'reference/sdlc/captain.playbook/captain.*' ':!*.test.ts' reference/sdlc/doc.md reference/sdlc/doc-meta.md slc`, which must print nothing.
- **Unchanged npm surface:** read `git diff 2739eb3c HEAD -- package.json` and confirm that only paths and the self-link changed.
- **Packages:** run `node scripts/check-reference-packages.mjs`. Then confirm that it fails after each of these separate commits: an extra tracked file in a package, a missing dependency in DEV's `meta.yaml`, and a package module importing a file outside its package.
- **Source tests:** run `npx --no-install vitest run $(git diff --name-only --diff-filter=d 2739eb3c HEAD -- 'src/*.test.ts') src/release-smoke src/release-metadata src/merge-gate src/cross-references`.
- **Reference tests and the packed npm package:** run `npx -y pnpm@9 smoke:release`. CI does not run this script, which the move changes. It installs the packed tarball, drives the installed command and runs every suite of the eight playbooks.
- **Leftover old paths:** run `git grep -nE 'sdlc/([$][{][^}]+[}]|branch|code|decide|dev|inspect|pr|review)([.]md|[.]playbook/([$][{][^}]+[}]|branch|code|decide|dev|inspect|pr|review)[.](gears[.]md|(fsm|playbook|registry)[.](ts|js|d[.]ts)))' -- . ':!specs/intents' ':!docs/releases' ':!acceptance/global-cli-20261117' ':!scripts/experiments'` and confirm that every match names history, the published 20.0.0 package or Captain.

Leave the remaining suites, the global install job and the Windows job, which installs the self-link as a junction, to CI on the pull request.
