<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-126: Full Checks Before the Tag

## Status

Accepted (2026-12-22).
Amends [DR-095](095-merge-on-green.md), [DR-098](098-native-windows-private-storage.md).

## Context

Every pull request ran the complete suite on two Node versions, a package smoke and a Windows job, taking 22 to 24 minutes.
Thirty-seven of the 158 test files account for about nine tenths of the suite's running time.
A pushed tag started the release, which looked for an earlier CI run on the commit and then built, tested and packed again.
A failed check therefore left a tag behind, and npm received a tarball that no check had installed.

The owner directed that merging need only minimal checks, that a release run the full checks on the exact code to be released, and that the tag exist only after they all pass.

## Decision

- **Merge checks** are one job, `checks`, on one Linux runner and one Node version: license headers, spec lint, build, unchanged build output, the reference playbook packages and the fast test files.
  A push to `main` runs the same job.
- A test file belongs to the merge checks unless one list names it.
  A file joins the list when it takes ten seconds or more on the hosted runner, so a new file is checked before merging by default.
- **Full checks** are a reusable workflow that calls the merge checks whole and adds everything they skip: the complete suite on Node 20 and 22, the package smoke and the Windows checks.
  Anyone who may run workflows can dispatch them alone, which publishes nothing.
- **A release starts only by dispatching the release workflow** with the tag to create.
  Pushing a tag starts nothing.
- The workflow checks the version, source and notes first, then runs the full checks, then publishes, all on the dispatched commit.
- The tarball is packed once, inside the full checks, and those bytes are what npm receives.
- The tag is created at the dispatched commit after every check has passed and before npm or GitHub publication, and is never moved.
  A failed check leaves no tag, and a refused tag publishes nothing.
- Each publishing step keeps what an earlier attempt completed, so re-running the failed job finishes a partial release.
- Candidates keep their own source rule: the current head of an open same-repository pull request into `main`, dispatched from its branch.
- The model-free smoke and the live acceptance stay local steps before a stable release is dispatched.

## Consequences

- A regression that only a slow file, Node 20, the package smoke or Windows would catch can reach `main`.
  It surfaces at the next full run and blocks every release until fixed.
- `main` is not proof of a releasable commit, and no earlier run is consulted: each release pays for its own full checks.
- The branch protection requires `checks` in place of the former job names.
- The npm trusted publisher stays bound to `release.yml`, which holds the only job with write access and OIDC.
- When `main` moves after a partial release, only re-running that run's failed job can finish it, because a new dispatch takes the later commit and the existing tag refuses it.
