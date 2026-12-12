<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# IR-133: Check commit messages before merge

## Status

Implemented on `feat/commit-message-check` against the design in `d9f4091f`, revised at `413780cb`.
Independent REVIEW, Boss acceptance and manual publication remain pending.

## Intent

Catch malformed AI credits, other trailers and agent session links before they force another rewrite of `main`.
Use the same small, portable check before push and in pull-request CI under [DR-095](../decisions/095-merge-on-green.md).

## Deliverables

- [x] A standalone Bash and Git checker that reports each offending commit and line [[git-9](../packages/git.md#git-9)].
- [x] Enforcement in the existing pre-push check [[release-42](../packages/release.md#release-42)] and required `licensing` job [[release-50](../packages/release.md#release-50)].
- [x] Integration coverage of the message rules and commit ranges [[git-10](../packages/git.md#git-10)] and both entry points [[release-51](../packages/release.md#release-51)].

## Tasks

1. [x] **Implement and verify the check in one commit.** Add `scripts/check-commit-messages.sh`, invoke it from `scripts/prepush.sh` and `.github/workflows/ci.yml`, add `src/commit-message-check.test.ts` and extend `src/merge-gate.test.ts`. Reconcile any necessary spec or map corrections in the same commit.

## Verification

- Run `pnpm exec vitest run src/commit-message-check.test.ts src/merge-gate.test.ts` against the temporary Git repositories and workflow assertions specified above.
- Run `npm run prepush` on this branch and confirm the outgoing commits pass the new check before spec lint and type checking.
- With the intended changes staged, run `bash scripts/check-spdx.sh`, `pnpm check:links` and `git diff --cached --check`.
- Run the full suite once at the end with `pnpm test`.
