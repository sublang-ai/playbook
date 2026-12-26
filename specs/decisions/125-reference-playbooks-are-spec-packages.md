<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-125: Reference Playbooks Are Spec Packages

## Status

Accepted (2026-12-21), revised (2026-12-25).
Amends [DR-044](044-dev-planning-workflow.md).

## Context

BRANCH, CODE, DECIDE, DEV, INSPECT, PR and REVIEW are to be published as spec packages, so one folder must serve editing, compiling and publishing.
Spex format 3 fixes the package layout and publishes every file in the folder except the checks SLC generates [[1]].
`reference/sdlc/` mixes the seven with the engine: CODE's compiled folder also holds the command line, session host, stores and fixtures.

## Decision

Each of the seven moves to its own package folder, `reference/<id>/`, holding the only maintained copy of its source and compiled module [[reference-packages-1](../packages/reference-packages.md#reference-packages-1)].
Beyond what an installer needs, the repository keeps in it only the checks SLC generates and their support files, which Spex omits, so publishing needs no filter or copy [[reference-packages-2](../packages/reference-packages.md#reference-packages-2)].

`reference/sdlc/` stays the engine's own directory: the Captain, the host files under `code.playbook/`, and the seven's hand-written tests, test helpers and fixtures now there.
Moving the seven out separates them from the engine without moving the engine or its public targets.
The frozen compile records under `reference/compilation-evidence/` stay as history.

Package modules run their own compiled files and use the engine only through its public exports [[reference-packages-3](../packages/reference-packages.md#reference-packages-3)].

Each package carries its own `package.json`, without which its modules fail to load in a CommonJS project.
That file ends Node's self-reference to the root package, so the root manifest links the checkout to itself with the development dependency `"@sublang/playbook": "link:."` [[reference-packages-6](../packages/reference-packages.md#reference-packages-6)].
The committed-dependency guard admits that one link, because it names the package itself and no consumer installs it [[release-19](../packages/release.md#release-19)].
A script that made the link on install would add tooling and leave the checkout broken where install scripts are off.

The committed Spex manifest is `reference/spex.yaml`, and publishing commands run from `reference/` [[reference-packages-4](../packages/reference-packages.md#reference-packages-4)].
A manifest at the repository root would make Spex IDE load these working copies in every session on this repository, and it refuses them today.

Publishing the packages, dropping the seven from the npm package and renaming `reference/sdlc/` are outside this decision.

## Consequences

- Behavior, prompts, names and the npm package's exports and commands stay the same.
- The npm package ships the same files, CODE's introspection helper included, but the seven's sources and compiled files change path.
  Spex IDE and SLC read some of the old paths.
  Playbook publishes independently and the release maintainer then notifies both projects of the changes they need.
  Shared installations stay on Playbook 21 until the relevant projects release compatible versions.
- Spex IDE accepts a project's playbook only when its module exports `spexRegistryContract`, which these do not. It must accept them before publication is useful there.
- `spex publish` run from the repository root does not find the packages.
- npm can no longer install from this Git repository or inside a checkout, because it refuses a `link:` development dependency. Development already uses pnpm, and installing the published package is unaffected.

## References

[1]: https://www.npmjs.com/package/@sublang/spex/v/8.0.0-beta.4 "@sublang/spex 8.0.0-beta.4"
