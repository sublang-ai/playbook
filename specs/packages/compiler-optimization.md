<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler-optimization: Mechanical Script Preservation

## Intent

This package governs how mechanical GEARS optimization preserves environmental predicates and resource locations under [DR-016](../decisions/016-script-actors-and-optimize-pass.md).
It also covers the zero-exit publication confirmation from Source through the linked script invocation under [DR-118](../decisions/118-review-at-the-round-bound.md).

## External Behavior

### compiler-optimization-1

When the optimization pass replaces an eligible environmental behavior with a shell script, the pass shall preserve its exact success predicate and effect, including location and scope, rather than accept a weaker predicate or act on a different resource.

### compiler-optimization-2

The shipped optimization definition shall distinguish its repository-setup examples by source intent:

| Source requirement | Required example behavior |
| --- | --- |
| The current directory must be inside a Git working tree, allowing an ancestor repository. | Preserve an already-containing working tree; initialize the current directory when none contains it. |
| The current directory must be the root of its own Git repository, initializing there when `.git` is absent. | Initialize the current directory even when an ancestor contains it, accept an existing root or linked-worktree root, and fail when a present invalid `.git` cannot prove the required root. |

The examples shall use the target GEARS acting syntax: `Captain shall run:`, a blockquote on every script line, and exactly the zero-exit and nonzero-exit `Results:` bullets.

### compiler-optimization-4

When a workflow requires confirmation that a pull request follow-up was recorded, the Source and compiler phases shall preserve its `pr-recorded` declaration through the linked script invocation [[playbook-runtime-112](playbook-runtime.md#playbook-runtime-112)]:

| Phase | Required behavior |
| --- | --- |
| Source | State one requirement that the recording step’s zero exit confirms `pr-recorded` for the named pending report and publication pins. Identify the report’s source review ID and evaluated revision, the pull request URL and the published head. |
| text2gears | Retain the declaration and named bindings in one requirement item citing the recording action [[compiler-results-1](compiler-results.md#compiler-results-1)]. |
| optimize | Keep the requirement item and attach one backticked annotation to the zero-exit `Results:` bullet, using the Source’s bindings in the form `confirmOnZero: {kind: 'pr-recorded', sourceReviewId: <sourceReviewId>, evaluatedRevision: <evaluatedRevision>, pullRequestUrl: <pullRequestUrl>, publishedHead: <publishedHead>}`. The script keeps exactly two result bullets, with the nonzero-exit bullet second and unannotated. |
| gears2fsm | Preserve the annotation in the zero-exit result description. Bind `invoke.input.confirmOnZero` to the closed shape of [[playbook-runtime-112](playbook-runtime.md#playbook-runtime-112)] from the same retained report and publication pins that supply the command, before shell quoting. |
| link | Emit the compiled confirmation on the linked script invocation. Before accepting the artifact, check the declaration against the compiled result annotation and command bindings. Reject a missing, extra or malformed declaration, one on the wrong result or invocation, or one bound to different values. An unannotated invocation shall omit `confirmOnZero`. |

## Verification

### compiler-optimization-3

When the integration suite extracts the two example scripts from their GEARS acting syntax in the shipped definition and executes them with real Git in plain directories, existing roots, subdirectories of ancestor repositories, linked-worktree roots, and an invalid `.git` fixture, it shall verify the respective predicates, required blockquotes and result forms, and resource locations [[compiler-optimization-2](#compiler-optimization-2)] while preserving the existing containing repository and valid root identities [[compiler-optimization-1](#compiler-optimization-1)].

### compiler-optimization-5

When integration drives a recording behavior through the published compiler phases, the suite shall verify the following cases under [[compiler-optimization-4](#compiler-optimization-4)]:

- A declared confirmation survives as a requirement item, annotates only the first of two optimized result bullets and binds the same raw values in the compiled and linked invocation, including a value whose shell-quoted form differs.
- An unannotated invocation omits `confirmOnZero`.
- Link conformance rejects a missing, extra, malformed, misplaced or differently bound declaration.
