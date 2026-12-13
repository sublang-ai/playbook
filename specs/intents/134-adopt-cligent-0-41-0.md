<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-134: Adopt Cligent 0.41.0

## Status

Planned on `feat/adopt-cligent-0.41.0` against decision commit `0e83feb4`, reviewed through `57e63ce5`.
Both tasks are implemented.
One independent REVIEW of both tasks and Boss's acceptance are pending.
Boss handles publication separately.

## Intent

Implement [DR-120](../decisions/120-playbook-installs-the-agent-sdks.md) so installing Playbook alone supplies both default agent SDKs and each launcher reports the running Cligent's remedy before agent work.
Keep recovery unchanged.
Structured outside failures could later inform retry timing, service backoff or credential repair.

## Deliverables

- [x] Registry dependency `@sublang/cligent@^0.41.0`, `@anthropic-ai/claude-agent-sdk` and `@openai/codex-sdk` at `*` in ordinary dependencies only, and a matching lockfile [[release-12](../packages/release.md#release-12)] [[release-14](../packages/release.md#release-14)].
- [x] Claude Code, Codex and OpenCode across launch, Captain control, investigation and fixtures, with the retired adapters removed [[playbook-captain-88](../packages/playbook-captain.md#playbook-captain-88)] [[troubleshooting-8](../packages/troubleshooting.md#troubleshooting-8)].
- [x] Credential-based seeding and both front ends' runtime checks, diagnostics and re-runs [[playbook-cli-11](../packages/playbook-cli.md#playbook-cli-11)] [[playbook-cli-39](../packages/playbook-cli.md#playbook-cli-39)] [[playbook-cli-40](../packages/playbook-cli.md#playbook-cli-40)].
- [x] Packed-install evidence and accurate setup, upgrade and troubleshooting guidance [[release-13](../packages/release.md#release-13)] [[release-27](../packages/release.md#release-27)] [[release-29](../packages/release.md#release-29)].

## Tasks

1. [x] **Adopt the runtime and update both launchers.** Change the manifest and lock together with the exhaustive Captain adapter tables, release capability checks, shared preflight, interactive and headless callers, starter template and corresponding tests and fixtures. Use `getAgentRuntimeReadiness` and its installation-specific `repair.guidance`. Remove local verdict reconstruction and obsolete repair commands. Rebuild tracked JavaScript and declarations.
2. [x] **Verify standalone installs and finish the guidance.** Update the installed-runtime probes, packed smoke and acceptance setup so the harness cannot supply either default SDK for Playbook. Cover real resolution, native executables, sibling interference and damaged installations. Align the README, CLI and configuration guides with the seed, optional OpenCode setup and retired-session consequences. Finish the removal sweep across code, seeds, documentation and tests, then run final verification.

Each task is one local commit and includes any necessary corrections to its specs and map entries.
Keep IDE-owned files out of both commits.

## Verification

Run affected checks during each task and verify the final candidate as follows.

1. Run `pnpm install --frozen-lockfile` without a local Cligent override, then `pnpm build`. Compare the rebuilt JavaScript and declarations with the intended tracked outputs using `git diff --exit-code -- '*.js' '*.d.ts'` after staging those outputs.
2. Run `pnpm exec vitest run src/package-surface.test.ts src/release-smoke.test.ts src/live-acceptance-runner.test.ts` and separately `pnpm exec vitest run src/cligent-release-capabilities.test.ts`. Check the manifest, lock, installed public probe and rejection of deficient fixtures [[release-19](../packages/release.md#release-19)].
3. Run `pnpm exec vitest run` with the affected test files under `reference/sdlc/code.playbook/`, including `playbook.test.ts`, `headless-run.test.ts`, `launch-config.test.ts`, `seed-config.integration.test.ts`, `playbook-captain.test.ts` and `captain-investigation-adapter.integration.test.ts`. Check credential-only seed selection and the complete two-front-end matrix [[playbook-cli-41](../packages/playbook-cli.md#playbook-cli-41)], including usable untested versions, rejected probes, simultaneous faults and quoted stdin replay.
4. Run `pnpm smoke:release` without credentials. Verify global, nested and npm exec installs from the tarball alone, including both SDKs, their native executables and pre-agent fault diagnostics [[release-28](../packages/release.md#release-28)].
5. Search tracked sources, templates, documentation and tests for both retired adapter names, obsolete SDK setup commands and the removed repair script. Check remaining hits against the maintained adapter and delivery contracts. Run `spex lint`, `pnpm check:links`, `bash scripts/check-spdx.sh` and `git diff --cached --check`.
6. Run `pnpm test` once in the background at the end, wait for completion and record both Vitest results and skips. Credentialed live acceptance belongs to CI. Local live skips do not block a commit.
