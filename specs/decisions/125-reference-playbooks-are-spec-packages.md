<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-125: Reference Playbooks Are Spec Packages

## Status

Accepted (2026-12-21).
Amends [DR-044](044-dev-planning-workflow.md).

## Context

BRANCH, CODE, DECIDE, DEV, INSPECT, PR and REVIEW are to be published as spec packages, so one folder must serve editing, compiling and publishing.
Spex format 3 fixes the package layout and publishes every file in the folder except the checks SLC generates [[1]].
`reference/sdlc/` mixes the seven with the engine: CODE's compiled folder also holds the command line, session host, stores and fixtures.

## Decision

Each of the seven moves to its own package folder, `reference/<id>/`, holding the only maintained copy of its source and compiled module [[reference-packages-1](../packages/reference-packages.md#reference-packages-1)].
The frozen compile records under `reference/compilation-evidence/` stay as history.
The folder holds only what an installer needs, so nothing filters or copies files before publishing [[reference-packages-2](../packages/reference-packages.md#reference-packages-2)].

`reference/sdlc/` stays the engine's own directory: the Captain, the host files under `code.playbook/`, and the hand-written tests and fixtures of all seven.
Moving the seven out separates them from the engine without moving the engine or its public targets.

Package modules use the engine only through its public exports [[reference-packages-3](../packages/reference-packages.md#reference-packages-3)].

The committed Spex manifest is `reference/spex.yaml`, and publishing commands run from `reference/` [[reference-packages-4](../packages/reference-packages.md#reference-packages-4)].
A manifest at the repository root would make Spex IDE load these working copies in every session on this repository, and it refuses them today.

Publishing the packages, dropping the seven from the npm package and renaming `reference/sdlc/` are outside this decision.

## Consequences

- Behavior, prompts, names and the npm package's exports and commands stay the same.
- File paths inside the npm package change. Spex IDE and SLC read some of the old paths, so their updates must accompany the npm release that carries this move.
- Spex IDE accepts a project's playbook only when its module exports `spexRegistryContract`, which these do not. It must accept them before publication is useful there.
- `spex publish` run from the repository root does not find the packages.
- The checkout must resolve `@sublang/playbook` to itself, because a package's own `package.json` ends Node's self-reference to the root package.

## References

[1]: https://www.npmjs.com/package/@sublang/spex/v/8.0.0-beta.4 "@sublang/spex 8.0.0-beta.4"
