<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler-optimization: Environmental Predicate Preservation

## Intent

This package governs exact environmental predicates in the mechanical GEARS optimization defined by [DR-016](../decisions/016-script-actors-and-optimize-pass.md).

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

Where Source declares a typed confirmation of a script's successful effect, the optimizer shall preserve it on the zero-exit result, and the gears2fsm and link definitions shall carry the declared confirmation through to the linked script invocation from its retained inputs [[playbook-runtime-112](playbook-runtime.md#playbook-runtime-112)].

## Verification

### compiler-optimization-3

When the integration suite extracts the two example scripts from their GEARS acting syntax in the shipped definition and executes them with real Git in plain directories, existing roots, subdirectories of ancestor repositories, linked-worktree roots, and an invalid `.git` fixture, it shall verify the respective predicates, required blockquotes and result forms, and resource locations [[compiler-optimization-2](#compiler-optimization-2)] while preserving the existing containing repository and valid root identities [[compiler-optimization-1](#compiler-optimization-1)].

### compiler-optimization-5

When compiler integration exercises a declared publication confirmation, the suite shall verify that the optimized GEARS preserves the declaration, the FSM binds its values from the same report and publication pins as the command, and the linked invocation exposes the confirmation only on the accepted zero exit [[compiler-optimization-4](#compiler-optimization-4)].
