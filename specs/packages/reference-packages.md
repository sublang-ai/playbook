<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# reference-packages: Reference Playbook Packages

## Intent

This package defines how BRANCH, CODE, DECIDE, DEV, INSPECT, PR and REVIEW are kept as spec packages that are edited, compiled and published from one folder each ([DR-125](../decisions/125-reference-playbooks-are-spec-packages.md)).
`<id>` below is a playbook's lowercase name.

## External Behavior

### reference-packages-1

The repository shall keep each playbook in `reference/<id>/` as the spec package `sublang/<id>`, with that folder holding the repository's only maintained copy of the playbook's source and compiled files and its `meta.yaml` declaring:

- format `3`, organization `sublang`, name `<id>`, a description and the license `Apache-2.0`;
- its own semantic version, above every published one that holds other files, and of a new major once it declares another artifact schema, since no engine runs both and a caret range must not mix them ([DR-022](../decisions/022-runtime-compatibility-contract.md));
- `playbooks/<id>` as its one public entry under `main`;
- as dependencies, exactly the `sublang/<id>` packages of the playbooks it calls directly, each at a caret range admitting the version in this repository.

### reference-packages-2

When Spex packs a playbook's folder, the package shall contain exactly these files:

| Path in the package | Content |
| --- | --- |
| `meta.yaml` | Package manifest |
| `playbooks/<id>/package.json` | Private marker declaring `"type": "module"` |
| `playbooks/<id>/<id>.md` | Source |
| `playbooks/<id>/<id>.playbook/<id>.gears.md` | Compiled GEARS |
| `playbooks/<id>/<id>.playbook/<id>.{fsm,playbook,registry}.{ts,js,d.ts}` | Compiled modules |

The repository shall track nothing else in the folder but the checks SLC generates beside the compiled modules and their `.slc-verify/` support, which Spex omits.
Every other file a compile leaves there shall be removed before publishing, since Spex would pack it.
Hand-written tests, test helpers and fixtures shall stay outside the folder, with each `<id>.fsm.introspect.{ts,js,d.ts}` in `reference/sdlc/<id>.playbook/`.

### reference-packages-3

When a project has a playbook's package installed, whatever module type the project declares, the `playbook` command shall load the package's registry supplied as that playbook's module [[playbook-cli-96](playbook-cli.md#playbook-cli-96)] with the engine links it prepares for a filesystem registry [[playbook-cli-36](playbook-cli.md#playbook-cli-36)].
The package's modules shall import only files of the same package, `xstate` and the public subpaths of `@sublang/playbook` other than `<id>/playbook` and `<id>/registry` [[release-20](release.md#release-20)], so that a package runs its own modules and not the npm package's.

### reference-packages-4

When a maintainer runs `spex publish sublang/<id> --dry-run` from `reference/` with `@sublang/spex` 8.0.0-beta.4, the command shall succeed for each playbook, through a committed `reference/spex.yaml` that requests every package by its folder.

## Internal Behavior

### reference-packages-6

When the checkout is installed from its committed lockfile, `@sublang/playbook` shall resolve from every playbook's folder to the checkout itself, through the root manifest's development dependency `"@sublang/playbook": "link:."`.

## Verification

### reference-packages-5

When the `checks` CI job runs the package check on Node 22, with `@sublang/spex` 8.0.0-beta.4 fetched for the check and the project's own Spex dependency unchanged, the check shall preview all seven packages, install copies of their folders by path in a separate project declaring `"type": "commonjs"`, and fail unless:

- each package's source and compiled files are tracked nowhere else but the frozen records under `reference/compilation-evidence/`, and its manifest declares the required identity, entry and directly called playbooks, at ranges that admit the installed copies, and a major no lower than the first for the artifact schema its registry declares [[reference-packages-1](#reference-packages-1)];
- each preview run from `reference/` succeeds [[reference-packages-4](#reference-packages-4)] and lists exactly the specified files, and the folder tracks nothing else but generated checks and their `.slc-verify/` support [[reference-packages-2](#reference-packages-2)];
- plain Node loads every registry from its folder in the installed checkout, with `@sublang/playbook` resolving to that checkout [[reference-packages-6](#reference-packages-6)];
- the `playbook` command loads all seven installed registries, and their modules import nothing beyond the permitted specifiers [[reference-packages-3](#reference-packages-3)].
