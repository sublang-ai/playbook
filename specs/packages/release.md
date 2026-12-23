<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# release: Release Workflow

## Intent

This project-local package specifies and verifies versioning, changelog, packaging, public surfaces, the merge checks, the full checks and the release process for `@sublang/playbook`.

## External Behavior

### Versioning

#### release-1

The project shall follow Semantic Versioning 2.0.0 [[1]]:
stable `MAJOR.MINOR.PATCH` and candidate `MAJOR.MINOR.PATCH-rc.N`, where MAJOR indicates breaking changes, MINOR
indicates new features, and PATCH indicates bug fixes.

#### release-2

The `version` in `package.json` shall
match the git tag (without the `v` prefix). The release workflow
shall verify this match before the full checks.

### Changelog

#### release-3

All notable changes shall be documented in `CHANGELOG.md` at the
repository root, following the Keep a Changelog format [[2]].

#### release-4

Before dispatching a stable release [[release-6](#release-6)], the developer/agent shall:

1. Review all commits since the last release (`git log <last-tag>..HEAD`).
2. Ensure all notable changes are documented in `[Unreleased]`.
3. Select the next version under [[release-1](#release-1)] from those changes.
4. Add that version section to `CHANGELOG.md` with the release date.
5. Move items from `[Unreleased]` to the new version section.
6. Update the comparison links at the bottom of the file.

#### release-5

Changelog entries shall be grouped under these headings (in
order): `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`,
`Security`.

### Development dependency override

#### release-11

A local-development link of `@sublang/cligent` to a local
checkout shall be applied only by copying the tracked
`pnpm-workspace.yaml.example` to `pnpm-workspace.yaml`, which
overrides the registry version pinned in `pnpm-lock.yaml`.

That override is local-only: `pnpm-workspace.yaml` shall stay
git-ignored and the `pnpm-lock.yaml` mutation it induces shall
not be committed, so the override is absent from the published
package and from every production and CI install — every workflow
that installs drops it first.

### Release Process

#### release-6

When a maintainer dispatches the release workflow from `main` with a tag
of the form `vMAJOR.MINOR.PATCH` (e.g., `v0.1.0`), the workflow shall
release the dispatched commit as that version, and pushing a tag shall
start no workflow ([DR-126](../decisions/126-full-checks-before-the-tag.md)).

#### release-7

The release workflow shall take the commit it was dispatched on through these stages, starting each only after the one before it has passed ([DR-126](../decisions/126-full-checks-before-the-tag.md)):

1. **Prepare**, with read access only.
   Verify the tag against the `version` field in `package.json` [[release-2](#release-2)].
   Extract the version's notes from the root `CHANGELOG.md` into a file (not a shell variable), so backticks and `$()` in the notes can't be interpreted as commands.
   Check that the commit may be released as this version [[release-58](#release-58)], and check the source and notes [[release-52](#release-52)].
2. **Full checks** on that commit [[release-56](#release-56)].
3. **Publish.**
   Confirm by its SHA-256 that the tarball is the one the full checks passed, create the tag at that commit, publish that tarball to npm with provenance attestation, and create a GitHub Release with the checked notes, in this order.

- A failed, cancelled or skipped check creates no tag and publishes nothing.
- No stage checks out a branch or tag in place of the dispatched commit, and nothing is packed again after the full checks.
- Only the publishing job holds write access or an OIDC token.
- One release runs at a time, and a later dispatch cancels none in progress.

#### release-58

When preparing a release, the release workflow shall refuse a source or version that may not be released, naming the reason:

- a stable version dispatched from anything but `main`, or a candidate from anything but its pull request's branch and current head [[release-48](#release-48)];
- a tag that already names another commit;
- a version that already has its GitHub Release, or that npm already holds while its tag is missing.

A tag already at the dispatched commit is admitted, so a partly finished release can resume.

#### release-59

When a publishing step runs again for the same release, it shall keep what an earlier attempt completed and complete only what is missing:

- A tag at the checked commit stays; a tag at another commit stops the job and is never moved.
- An npm version holding exactly the checked tarball counts as published; other bytes under that version stop the job.
- An existing GitHub Release stays as it is.
- npm and GitHub publication each require the tag to be at the checked commit.

#### release-52

When preparing a GitHub release, the release workflow shall check the exact source commit and prepared notes before the full checks:

- Require GitHub to verify the source signature, and check its commit message against the AI attribution rules [[git-4](git.md#git-4)] [[git-7](git.md#git-7)] [[git-8](git.md#git-8)].
- Check the prepared notes for AI credits, attribution footers and agent session metadata or links under the same rules.
- Fail the release when verification evidence is unavailable or any check fails.

#### release-53

When a GitHub release is published, edited or explicitly audited by ID, the artifact policy shall check the current title and description for AI credits, attribution footers and agent session metadata or links [[git-7](git.md#git-7)] [[git-8](git.md#git-8)].

#### release-8

The npm package shall be published with the `--provenance` flag
for supply-chain attestation. Authentication shall use npm OIDC
trusted publishing — static npm tokens shall not be used.

#### release-9

The scoped `@sublang/playbook` package shall be published with
`--access public` to ensure public availability.

### Normal test gate

#### release-31

When the normal repository test gate runs through `pnpm test`, its effective pnpm lifecycle shall execute the project-local `spex lint` command to successful completion before starting Vitest.
The repository's normal Vitest configuration shall run at most two test-file workers concurrently so its real-process and durable-filesystem suites do not scale disk contention with CPU count; the individual operation and test deadlines shall remain unchanged.

### Merge and full checks

#### release-55

When a pull request's head or `main` changes, the CI workflow shall run the merge checks in one job named `checks`, on one Linux runner and Node 22 ([DR-126](../decisions/126-full-checks-before-the-tag.md)):

- the license headers and `spex lint`;
- the build, which must leave every committed file unchanged and add none, so the `.js` and `.d.ts` siblings match their sources;
- the check that every reference playbook is a complete spec package [[reference-packages-1](reference-packages.md#reference-packages-1)] [[reference-packages-2](reference-packages.md#reference-packages-2)] whose publication preview succeeds [[reference-packages-4](reference-packages.md#reference-packages-4)] and which loads [[reference-packages-3](reference-packages.md#reference-packages-3)];
- every test file of the normal test configuration except those that `vitest.merge.config.ts` names, which take ten seconds or more in a hosted run of `pnpm test`.

#### release-56

When a release calls the full-checks workflow or a person dispatches it, the workflow shall run on that commit the merge checks [[release-55](#release-55)] and everything they skip, publishing nothing ([DR-126](../decisions/126-full-checks-before-the-tag.md)):

- the complete normal test gate [[release-31](#release-31)] and the build, on Node 20 and on Node 22;
- the package smoke [[release-13](#release-13)] on a tarball packed once, which the workflow keeps with its SHA-256 for the release to publish;
- the native Windows storage and repository-entry tests on Node 22.19.

### Merging into main

#### release-40

When a pull request into `main` is ready, the maintainer shall ask GitHub to merge it on green, and the repository shall merge it with a merge commit once the merge checks [[release-55](#release-55)] and the artifact policy [[release-50](#release-50)] have passed on the pull request's head, requiring no job to be re-run for a later move of `main` ([DR-095](../decisions/095-merge-on-green.md)):

- `main` is a protected branch whose required status checks are `checks`, the merge checks' one job, and `artifact-policy`, with the branch not required to be up to date;
- a conflicting pull request merges only once its branch merges `main` and its checks pass again on that head;
- a base branch is never deleted while a pull request still targets it.

#### release-41

When a push reaches a pull request's branch, the CI workflow shall cancel the run of the head that push supersedes and run the new head once, cancelling no run of a push to `main` ([DR-095](../decisions/095-merge-on-green.md)).

#### release-42

Before pushing, the developer or agent shall run `npm run prepush` and push only once it passes ([DR-095](../decisions/095-merge-on-green.md)).
The pre-push check shall stop at the first failure in this order:

1. Refuse conflict markers in the tree, naming each affected file.
2. Check outgoing commit messages [[git-9](git.md#git-9)] from `origin/<current-branch>` to `HEAD`, using `origin/main` for a new branch. For another destination, `npm run prepush -- <base>` overrides the base. An unavailable base fails the check.
3. Run `spex lint`.
4. Run the type check.

#### release-50

When a pull request opens, reopens, changes head, is edited or closes, the artifact policy shall inspect the current title, description and introduced commit messages using the shared attribution rules [[git-4](git.md#git-4)] [[git-7](git.md#git-7)] [[git-8](git.md#git-8)]:

- Run trusted code from the default branch without executing pull-request code or repeating package CI.
- Reject AI credits in pull-request text as well as prohibited session metadata, links and footers, except that a description may carry AI attribution footers ([DR-095](../decisions/095-merge-on-green.md)).
- For `main`, report `artifact-policy` on the checked head after checking every open pull request into `main` sharing that head.
- Recheck the old head after a synchronization or removal from the default-branch group.
- For an open pull request into another base, use a pull-request-specific status.

#### release-43

When a change adds or changes a test, that test shall be deterministic by construction ([DR-095](../decisions/095-merge-on-green.md)):

- an order it reads from a tool's listing, such as Git's, or from a directory listing is sorted on both sides of the comparison, or read from the source whose order its subject promises;
- a step is bounded by the event the behavior names, never by wall-clock time;
- a tool's calls are asserted by where they went, never by their exact count;
- a scripted fault outlasts every call that may consume it before the call under test.

### Install closure

#### release-12

The published `@sublang/playbook` package shall declare `@sublang/cligent`, `@anthropic-ai/claude-agent-sdk` and `@openai/codex-sdk` as ordinary dependencies, with both SDKs at `*` and in no other dependency class ([DR-120](../decisions/120-playbook-installs-the-agent-sdks.md)).
The repository lockfile shall pin both SDKs for development and CI.
Installing Playbook alone globally, in a nested consumer or through npm exec shall supply both SDKs where the running Cligent can load them and locate their native executables on supported hosts, independently of SDKs in other installation roots.
The documented `npm install -g @sublang/playbook` and `npx -y @sublang/playbook` commands shall require no separate SDK installation for Claude or Codex.
Provider credentials and host compatibility remain separate prerequisites.
Playbook shall leave OpenCode's SDK and managed-mode CLI to the user.
Playbook shall keep SLC out of its runtime dependencies and report runtime failures before agent work [[playbook-cli-40](playbook-cli.md#playbook-cli-40)].

#### release-14

Where the published `@sublang/playbook` `package.json` declares
`@sublang/cligent` per [[release-12](#release-12)], the declared
version specifier shall be a stable caret SemVer range or the exact coordinated candidate version under [[release-48](#release-48)], never a moving registry dist-tag such as `latest`.
The declared range shall admit cligent's tmux-play dynamic
visible-player surface used by the Playbook Captain shell, first
available in `@sublang/cligent` 0.13.0, and shall admit the explicit
`CallPlayerOptions.resume` surface required by
[[playbook-captain-26](playbook-captain.md#playbook-captain-26)], the pre-close
`Captain.prepareDispose()` lifecycle used by
[[playbook-captain-16](playbook-captain.md#playbook-captain-16)], and the isolated
`CallCaptainOptions.resume` and `CallCaptainOptions.allowedTools`
surface required by [[playbook-captain-31](playbook-captain.md#playbook-captain-31)].
The declared floor shall be at least `@sublang/cligent` 0.41.0 and expose the public `getAgentRuntimeReadiness` probe, with one verdict per required runtime, installation-specific `repair.guidance` and a diagnostic on refusal [[playbook-cli-39](playbook-cli.md#playbook-cli-39)].
That floor shall expose callable `defaultAgentModels` and adapter-scoped `isUltracodeSupported` exports and carry optional boolean `ultracode` in complete call settings, and every admitted version shall serve the models seeded on that version under [[playbook-cli-11](playbook-cli.md#playbook-cli-11)] ([DR-105](../decisions/105-runtime-owned-seed-and-delegation.md)) ([DR-074](../decisions/074-seeds-name-the-latest-models.md)) and carry readonly native attachments in public player and Captain call options plus complete call settings with readonly skill locators, an optional boolean `nativeSkills` ([DR-093](../decisions/093-captain-control-turns-native-skills-off.md)), browser capability, immutable MCP server configurations, and `subagentModel` ([DR-075](../decisions/075-subagent-model-is-tuning.md)) with its `inherit` literal and `subagentEffort` ([DR-076](../decisions/076-subagents-delegate-by-default.md)), and shall preserve `[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*` player ids while player and Captain call options carry atomic complete per-call model, effort, optional fast mode, instruction, and permissions with explicit concrete-value versus provider-default model and effort tuning ([[playbook-cli-4](playbook-cli.md#playbook-cli-4)], [[playbook-captain-10](playbook-captain.md#playbook-captain-10)], [[playbook-captain-31](playbook-captain.md#playbook-captain-31)]).
That floor shall expose the optional runtime `approvalHandler`, exact native request and actor/turn/invocation envelope, and cancellable asynchronous one-time allow/deny handler used by the live host facade [[session-storage-23](session-storage.md#session-storage-23)].
That floor shall explicitly decline unsupported native OpenCode questions proven to belong to the current invocation, releasing its native answer wait without answering or rejecting foreign or unproven requests ([DR-078](../decisions/078-live-tool-approval-forwarding.md)).
That floor shall expose cligent's public adapter-scoped fast-mode capability and assertion as a callable runtime export rather than require a Playbook-owned support table, accept literal `true` and `false` only for supported adapters, and reject either present boolean for an unsupported adapter before provider work.
That floor shall likewise expose cligent's public adapter-scoped subagent-model capability and assertion as a callable runtime export, carry `subagentModel` in `AgentCallSettings` as an optional string admitting `inherit` and `subagentEffort` as an optional effort, and reject a present subagent model or subagent effort for an unsupported adapter before provider work ([DR-075](../decisions/075-subagent-model-is-tuning.md), [DR-076](../decisions/076-subagents-delegate-by-default.md)).
That floor shall expose cligent's public `getNativeSkillSupport` as a callable runtime export whose `disableSupported` answers agree with its public `NATIVE_SKILL_SUPPORT` descriptors ([DR-093](../decisions/093-captain-control-turns-native-skills-off.md)).
That floor shall preserve adjacent complete `text` messages as distinct newline-separated messages in player `finalText` when a successful terminal `done` event supplies no result.
That floor shall also expose the typed complete-settings rejection used to preserve a prior continuation without a fresh fallback, plus optional `CaptainRunResult.errorCode` and `PlayerRunResult.errorCode` members typed exactly `'SESSION_RESUME_REJECTED'`, whose pre-execution proof permits one fresh call [[session-storage-8](session-storage.md#session-storage-8)].
The declared floor shall accept an empty configured player roster, resolve it to an empty startup-visible set and Boss-only one-column layout, and initialize the runtime Captain with an empty player manifest while accepting empty visibility, so an all-roleless Playbook catalog remains roleless ([[playbook-cli-9](playbook-cli.md#playbook-cli-9)], [[playbook-cli-10](playbook-cli.md#playbook-cli-10)]).
The declared floor shall expose both the stock tmux-play child-launch surface used by the raw and diagnostic forms of [[playbook-cli-1](playbook-cli.md#playbook-cli-1)] and the public runtime values `launchManagedTmuxPlay` and `runManagedTmuxPlaySession` with their exact `LaunchManagedTmuxPlayOptions` to `Promise<PreparedManagedTmuxPlayLaunch>` and `ManagedTmuxPlaySessionOptions` to `Promise<void>` call signatures, providing the managed prepared-launch, gated-input, terminal-record, buffered-reply, activation-abort, synchronous native-client hand-off, cancellation, and failure-atomic shutdown surfaces used by [[playbook-cli-49](playbook-cli.md#playbook-cli-49)].
The managed launch context and direct session options shall each expose a required exact boolean work-directory cleanup authority that the caller can carry unchanged across its private child boundary, so a marker can corroborate launcher ownership but can never grant cleanup authority by itself ([[playbook-cli-49](playbook-cli.md#playbook-cli-49)]).
The Playbook candidate shall not release until the npm registry serves the pinned cligent version, its registry artifact matches the prepared candidate's exact integrity, and an override-free `pnpm install --frozen-lockfile` proves the installed public contract; a local pack or link alone shall not satisfy this ordering gate.

The repo-local `pnpm-lock.yaml` root importer shall use the same
specifier and continue to pin a specific resolved cligent version,
so every CI install and contributor
`pnpm install --frozen-lockfile` runs stay reproducible until a
developer deliberately refreshes the pin within the declared range.
That pinned version shall itself expose explicit player resume,
the pre-close Captain lifecycle, and isolated fresh, tool-restricted
Captain calls, first released together in `@sublang/cligent` 0.15.0;
merely using a range that could admit a later compatible version shall
not satisfy this requirement.
Since the DR-032 release, complete-message transport repair, and fast-mode addition, the pin shall be at least 0.24.0 and shall expose the segmented-id grammar, empty-roster host shape, atomic complete per-call settings including optional fast mode, public fast-mode capability assertion, typed settings rejection, reliable attached-client resizing, and result-less terminal fallback above.

#### release-22

The published `@sublang/playbook` package shall declare
`@sublang/spex` as a regular runtime dependency with a caret SemVer
range, so the GEARS definition files cited by the shipped `slc/*`
specs ([[release-16](#release-16)]) —
`@sublang/spex/scaffold/specs/meta.md` (English) and
`@sublang/spex/scaffold/i18n/zh/specs/meta.md` (Chinese) — resolve
from the installed module tree of every production install.
The declared range's floor shall be at least `@sublang/spex` 3.0.0,
whose refreshed record and citation law this repository adopts while retaining the canonical package-only spec layout validated since 2.1.1.

### Public surfaces

#### release-15

The published package shall expose `@sublang/playbook/runtime` as a
public, semver-stable subpath export backed by committed `.d.ts` and
`.js` artifacts listed in `files` and mapped under
`exports['./runtime']` (`types` and `default`).
That module shall carry only the runtime contract types
([[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)]) — no runtime engine and no
linker. A breaking change to its exported type names or shapes shall
be released under [[release-1](#release-1)] SemVer.
Its closed `PlaybookRunResult` declaration shall include the exact state-only `{ outcome: 'unresolved-effect', state: PlaybookState }` arm of [[playbook-runtime-79](playbook-runtime.md#playbook-runtime-79)] and shall expose no bounded effect evidence on that runtime-owned result.
The package shall additionally expose `@sublang/playbook/xstate-runtime` with
JavaScript and declaration artifacts for the shared XState snapshot,
quiescence, strict JSON, error-normalization, and nested-call bridge helpers
used by linked runtimes, for the generic linked-runtime factory
`createXStatePlaybookRuntime` with its strategy defaults
([DR-019](../decisions/019-shared-linked-runtime-factory.md)) that
interprets a linked FSM under the `slc/link.md` contract, and for the
engine's compatibility self-report `RUNTIME_ABI` and
`SUPPORTED_ARTIFACT_SCHEMAS` checked at factory construction
([DR-022](../decisions/022-runtime-compatibility-contract.md),
[[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]), and for the direct-Captain
adjudication prompt builder `defaultBuildCaptainJudgePrompt` that states the
judge reply contract shared with compiled Captain artifacts
([DR-025](../decisions/025-resilient-captain-control-adjudication.md),
[[captain-playbook-18](captain-playbook.md#captain-playbook-18)]).
It shall also expose the governed-outcome judge contract renderer `renderGovernedOutcomeContract` that linked workflow machinery an artifact supplies of its own shares with the engine ([[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)]).
This engine subpath shall depend one-way on the
type-only runtime contract and shall import no generated FSM or host adapter.
The public XState engine shall keep `RUNTIME_ABI` at `1`, export the frozen `SUPPORTED_ARTIFACT_SCHEMAS` value `[3]`, and export only the schema-3 authority, repository-disposition, governed-outcome, authority-specification, construction-input, factory-option, and specification declaration types governed by [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)].
The public Playbook Captain declaration surface shall expose only the schema-3 registry-entry shape and its live host-construction-capability type under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)].
The packed CODE, REVIEW, DECIDE, and session-Captain TypeScript artifacts and committed JavaScript siblings shall declare or enforce artifact schema `3` under [[playbook-1](playbook.md#playbook-1)] and [[captain-playbook-8](captain-playbook.md#captain-playbook-8)]; the three workflow registries and their declaration siblings shall expose that exact schema, each runtime declaration shall retain its schema-3 construction surface where public, and no sibling shall expose a legacy schema-2 variant.
That Captain declaration surface shall additionally expose `PlaybookCaptainUnresolvedEffect`, the pure `assertPlaybookCaptainUnresolvedEffects` validator, and `PlaybookCaptainSettlement` with a required read-only `unresolvedEffects` list of that exact bounded entry type under [[playbook-captain-58](playbook-captain.md#playbook-captain-58)], while the runtime declaration shall keep `PlaybookRunResult` free of the list.
The `PlaybookSession`, player-resume, and trace shapes introduced by
[DR-010](../decisions/010-playbook-session-tracing-and-resume.md) are
such a breaking public-contract change.
The six-port contract's `CaptainResult`, `CaptainCallOptions`,
`PlaybookPorts.callCaptain`, and `captain.call.*` trace types introduced by
[DR-012](../decisions/012-default-captain-playbook.md) are part of the same
breaking 1.0 contract boundary.

#### release-16

The published package shall ship the following compiler assets through the public, semver-stable `exports['./slc/*']` mapping (`'./slc/*': './slc/*'`):

| Package path | Purpose |
| --- | --- |
| `slc/text2gears.md`, `slc/gears2fsm.md`, `slc/optimize.md`, `slc/prefix.md`, `slc/link.md` | Authored compiler-phase definitions. |
| `slc/prefix-prompts.mjs` | Prompt-prefix pass rewrite CLI [[compiler-prompt-prefix-4](compiler-prompt-prefix.md#compiler-prompt-prefix-4)]. |
| `slc/materialize-link.mjs` | Optional thin-module materializer CLI [[link-materialization-1](link-materialization.md#link-materialization-1)]. |
| `slc/scaffold-fsm.mjs`, `slc/experiments/fsm-scaffold-guidance.md` | Optional incomplete FSM initializer CLI and its opt-in guidance [[fsm-scaffolding-1](fsm-scaffolding.md#fsm-scaffolding-1)]. |
| `slc/slc.pin-inputs.json` | Phase-set semantic-input declaration for incremental invalidation [[link-materialization-13](link-materialization.md#link-materialization-13)]. |
| `slc/workflow-contracts.json` | Independently readable builtin workflow output catalog [[compiler-workflow-contracts-1](compiler-workflow-contracts.md#compiler-workflow-contracts-1)]. |

A consumer shall be able to locate each asset by resolving `@sublang/playbook/<package-path>` via `import.meta.resolve` and reading the resolved file from disk.
The three `.mjs` helpers' public API shall comprise their resolvable file paths and specified CLI contracts; their JavaScript module exports shall remain internal implementation details outside public API compatibility guarantees.
Removing or renaming a published `slc/*` path shall be released under
[[release-1](#release-1)] SemVer.

#### release-20

The published package shall expose the generic `playbook` executable through `package.json` `bin` and the CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT playbook and registry modules through public `exports['./<id>/playbook']` and `exports['./<id>/registry']` subpaths, all backed by files listed in `files`, as public semver-stable surfaces.
The package shall also ship `reference/sdlc/captain.md` and the default
Captain's GEARS, FSM, and linked-runtime TypeScript, JavaScript, and declaration
artifacts, and shall expose the compiled runtime through the public semver-stable
`exports['./captain/playbook']` subpath.
The package shall also ship the authored CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT sources at `reference/<id>/playbooks/<id>/<id>.md` beside their compiled artifacts, so a host can display or recompile the bundled playbooks from source.
The package shall also ship the `docs/` guides the README delegates to, so
an installed copy resolves its own links to the version it shipped with
rather than to whatever the repository currently documents.
Every Markdown file the tarball ships shall be link-closed over the packed file list: each relative link target and each link-reference-definition destination in a packed `.md` shall resolve to a packed file or a directory containing packed files, and a fragment on a packed Markdown target shall name an anchor that file renders.
A packed Markdown file citing repository-only content shall cite it by absolute repository URL referencing the repository's main line — a deliberate living pointer, since the version-locality guarantee above governs packed content, while a reader needing the shipped-version text of a repository-only document reads the repository at the shipped release tag. Such a pointer shall use GitHub's `blob/main` form only for an existing file and its `tree/main` form only for an existing directory; the path kind is part of the resolved destination, not an interchangeable URL style.
A packed SLC definition's relative citation into `specs/` is exempt from the closure as a repository citation under the specs tree's own citation law, which requires the relative form.
The internal Captain shall have no `exports['./captain/registry']` subpath
because it is not an enabled registry entry.
Removing or renaming the `playbook` bin or a
`@sublang/playbook/<id>/registry` or `@sublang/playbook/captain/playbook`
export shall be released under
[[release-1](#release-1)] SemVer.
The semver-stable unit of such a subpath is the module's declared public
API: the subpath entry itself and every top-level named and default
export of the JavaScript and declaration files it resolves to.
Those are two sets and not one. A declaration file's exports include the
forms the JavaScript has no counterpart for — exported interfaces, type
aliases, and `export type { … }` re-export lists — and those are the
whole public API of a type-only subpath such as `./runtime`, as well as
the types a consumer must implement to use a value export at all, the
port type of a runtime's own options among them.
Removing or renaming any export of either set is a breaking change under
[[release-1](#release-1)], whether or not an item, guide, or README names
that export — a `.d.ts` `export declare` is itself the declaration
SemVer 2.0.0 speaks of, `export interface` and `export type` are the
same declaration in the same file, and a consumer who imported the name
compiled and ran against it. Members reached only through an `_internal` export
are not part of that unit: the leading underscore declares them subject
to change, and they may be added, changed, or removed in any release.
Narrowing an existing public declaration so input that previously
typechecked no longer does — including adding a required property to an
options type — is likewise a breaking change under [[release-1](#release-1)].

#### release-33

The published package shall expose `@sublang/playbook/session-store`, `@sublang/playbook/session-host`, and `@sublang/playbook/session-assets` as public, semver-stable subpaths backed by committed `.js` and `.d.ts` artifacts listed in `files` and their `exports` entries.
These modules shall provide shared session lifecycle, validation and management to embedding hosts [[session-storage-11](session-storage.md#session-storage-11)], while preserving the existing narrow summary/replay facade [[playbook-cli-73](playbook-cli.md#playbook-cli-73)].
Lease staging and retirement remain private.
The lease-free stream-read result shall expose only the observed readable boundary and make no claim about another process's durable or incomplete state, while successful lease-bound reads and live status expose both numeric boundaries plus the latch and failed replay initialization exposes the null-boundary incomplete status ([[playbook-cli-76](playbook-cli.md#playbook-cli-76)], [[playbook-cli-82](playbook-cli.md#playbook-cli-82)], [[playbook-cli-83](playbook-cli.md#playbook-cli-83)]).
Its declaration shall own the closed token-free session-summary types and opaque replay-payload types used by that
surface ([[playbook-cli-73](playbook-cli.md#playbook-cli-73)], [[playbook-cli-74](playbook-cli.md#playbook-cli-74)]) and shall resolve under ordinary consumer declaration checking
without referring to a private JavaScript module that has no shipped declaration.
The separate typed presentation union shall compose Cligent's public observed-record union with portable input and evidence records [[session-assets-5](session-assets.md#session-assets-5)], while the narrow replay facade retains opaque JSON payloads and dependency-free asset descriptor declarations without requiring Cligent or Node declarations.
A breaking change to that subpath's exported names or shapes, and any
change to the frozen replay-stream file contract it reads and writes
([[playbook-cli-74](playbook-cli.md#playbook-cli-74)]), shall be released
under [[release-1](#release-1)] SemVer, because a dependent host pins its
floor to the release that ships them.

#### release-34

The published package shall expose `@sublang/playbook/host-capabilities` as a public, semver-stable subpath export backed by committed `.d.ts` and `.js` artifacts listed in `files` and mapped under `exports['./host-capabilities']` (`types` and `default`), as the public boundary through which an external host constructs live schema-3 repository and effect-ledger capabilities for a Git worktree, prepares repository entry [[playbook-cli-110](playbook-cli.md#playbook-cli-110)], observes that worktree, classifies receipts, and obtains fail-closed capabilities for an artifact with no governed state ([DR-046](../decisions/046-public-worktree-host-capabilities.md)).
That module shall expose only the narrow facade of [[playbook-cli-87](playbook-cli.md#playbook-cli-87)] over the CLI host's single repository-effect implementation, while that implementation's lease, session-record, catalog, recovery, members remain outside the repository-effects facade; session lifecycle uses the separate public session modules [[session-storage-11](session-storage.md#session-storage-11)].
Its declaration shall be self-contained, re-declaring the runtime contract's ledger, receipt, observation, and question types name for name rather than importing them, so it resolves under ordinary consumer declaration checking against only the `AbortSignal` global.
A breaking change to that subpath's exported names or shapes shall be released under [[release-1](#release-1)] SemVer, because a dependent host deletes its own classifier copy on adopting it and pins its floor to the release that ships it.

### Pre-release Checklist

#### release-28

Before dispatching a stable release, the developer/agent shall run the local
`pnpm smoke:release` gate. It shall spend no model call, read no
credential, and create no tmux session, so it is reproducible on any
maintainer machine; it shall require network access to the npm registry,
because two of its steps install from it.

The gate shall work inside one isolated temporary root, shall stop at the
first failing step rather than continue against a candidate already known
bad, and shall preserve that root when it fails. It shall fail unless every
step below holds of the packed candidate:

1. **Pack.** `npm pack` produces the tarball `npm publish` would upload
   ([[release-7](#release-7)]).
2. **Complete global shape.** Installing the tarball alone into a throwaway npm prefix supplies both SDKs. The running Cligent's probes confirm readiness and SDK-owned executable identity on supported hosts [[release-12](#release-12)].
3. **Nested and exec shapes.** A nested-strategy consumer and an ephemeral npm exec invocation naming only the candidate also load both SDKs from Playbook's install. In each shape, sibling SDKs cannot substitute and a damaged installation produces Cligent's actual diagnostic before agent work [[release-12](#release-12)].
4. **Installed CLI.** The installed `playbook` executable prints its top-level and `run` usage, resolved config path, continuation and uncertain-recovery grammar, and for `--list` names the `code`, `review`, `decide`, `dev`, `branch`, `pr`, and `inspect` entries of a config enabling the bundled registries ([[release-20](#release-20)]).
5. **Hermetic shared-Captain and job-continuity run.** A bare fixture repository with no `package.json`, lockfile, or `node_modules` at any level shall hold one configured thin registry importing `xstate` and `@sublang/playbook/xstate-runtime` whose work is a [DR-016](../decisions/016-script-actors-and-optimize-pass.md) script actor and one explicit-role registry whose two sequential roles share one segmented player id while a third role binds an equal-configured distinct segmented id ([[playbook-captain-26](playbook-captain.md#playbook-captain-26)], [[playbook-cli-4](playbook-cli.md#playbook-cli-4)]).
   Neither engine import shall resolve from the fixture before launch.
   A subprocess driver beside the globally installed candidate shall invoke the packed launcher's existing dependency-injection seam with a deterministic adapter, the shared config, and a `/command` Boss turn supplied on stdin, without replacing the compiled Captain or constructing tmux.
   The first process shall print one provisioning line, create exactly the two engine links resolving into the isolated prefix, and return exactly one `{sessionId, reply}` JSON object only after persisting the complete Captain session.
   A second process shall continue that same public session id from stdin with the stored Captain continuation and frozen working directory, shall not replay the completed fixture lifecycle, and shall provision nothing further.
   A third process shall park a job from the explicit-role registry after running the shared roles first-to-second, and a fourth process shall select the same id with compatible current Captain, player, and role tuning, continue that job's shared roles second-to-first, and finish it.
   The adapter call log shall prove one shared token chain across both role orders within that job and an independent chain for the equal-configured distinct player id [[playbook-captain-26](playbook-captain.md#playbook-captain-26)].
   The trace shall identify the job across processes, and the schema-7 manifest and local hints shall show removal of the job's retained generation and hints after clean completion [[playbook-cli-51](playbook-cli.md#playbook-cli-51)] [[session-storage-6](session-storage.md#session-storage-6)].
   The continuation shall preserve structural identity and working directory and apply current model, effort, and absent, literal-false, or literal-true fast mode, including explicit provider-default model and effort selections [[playbook-cli-23](playbook-cli.md#playbook-cli-23)].
   A further explicit start under the same Captain id shall give the new job fresh player conversations without a continuity reset [[session-storage-8](session-storage.md#session-storage-8)].
   Separate fresh configs shall bind each literal fast-mode boolean to a role whose player uses an unsupported adapter; the packed CLI shall reject both configs before session-store access, registry preparation, registry import, adapter-SDK readiness, Captain-runtime creation, or host-runtime creation ([[playbook-cli-4](playbook-cli.md#playbook-cli-4)]).
   A third configured thin registry, whose script actor fails until a flag file outside the repository exists, shall park its engagement in the recoverable failure state in one process; after the flag is created, a further process holding only that record shall be offered the retry in its own decision digest, shall select it by the exact advertised id, and shall apply it once and finish the engagement ([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)], [DR-034](../decisions/034-durable-failure-retry-continuity.md)).
   The fixture repository shall stay clean.
6. **Packed effect-reconciliation matrix.** A fresh Git repository shall configure one schema-3 governed-player fixture through the packed launcher, shared Captain, CLI host, and nested installed Cligent dependency under [DR-040](../decisions/040-outcome-authority-effect-reconciliation.md).
   One process shall create exactly one clean descendant commit while its Codex-shaped player emits separate commentary and misleading `Commit:` text messages followed by successful terminal `done` with no result; an exact hidden semantic candidate and the durable receipt's commit OID shall settle the accepted outcome without deriving repository authority from that prose ([[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)]).
   A second process, whose player replaces the baseline commit instead of adding a descendant, shall fail the call's repository check, call no judge, and park one bounded unresolved-effect entry with the exact baseline HEAD and after HEAD ([[call-continuation-3](call-continuation.md#call-continuation-3)], [[playbook-captain-58](playbook-captain.md#playbook-captain-58)]).
   Two successor processes selecting the exact advertised reconciliation and abandonment controls shall start no player or judge and make no repository change; reconciliation shall preserve the parked evidence, while abandonment shall preserve the same final settlement evidence, leave the root absent from retained generations, and return the session to chat ([[playbook-runtime-79](playbook-runtime.md#playbook-runtime-79)], [[playbook-captain-56](playbook-captain.md#playbook-captain-56)], [[playbook-captain-58](playbook-captain.md#playbook-captain-58)]).
7. **Compiled runtime integrity.** The installed Captain, CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT playbook subpaths import and construct runtimes carrying the declared contract surface; Captain, CODE, REVIEW, DEV, BRANCH, PR, and INSPECT expose retained-snapshot adoption while DECIDE, whose machine declares a parallel state, omits it ([[playbook-runtime-61](playbook-runtime.md#playbook-runtime-61)]).
8. **Compiled-artifact fidelity.** Every packed file other than the manifest is byte-identical to the repository's own, and the committed Captain, CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT artifact-conformance suites pass with their source/GEARS/FSM, transition, prompt, and topology checks — PR's script-state check among them — named among those that ran.
9. **Nested cligent floor.** The nested installed `@sublang/cligent` shall satisfy the stable caret range or exact coordinated candidate version the packed manifest declares and expose the complete enumerated release-floor capability set through its root and `@sublang/cligent/tmux-play` public specifiers resolved from that nested copy ([[release-14](#release-14)]).
   The guard shall verify callable `defaultAgentModels` returns the official Codex primary model, accepting that result with or without a child model ([DR-127](../decisions/127-a-subagent-model-is-the-users-choice.md)), adapter-scoped `isUltracodeSupported` distinguishes Claude from Codex, and both literal `ultracode` booleans survive the public config loader.
   It shall prove the runtime presence and exact call signatures of `launchManagedTmuxPlay` and `runManagedTmuxPlaySession`, plus the exact usable type and optionality of `CaptainContext.emitReply`, `CaptainRunResult.resumeToken`, the exact optional literal `CaptainRunResult.errorCode` and `PlayerRunResult.errorCode`, `Captain.prepareDispose`, the player and Captain call-option parameters, each continuation and complete-setting option, readonly `Attachment[]` and its public attachment shape on both call-option types, complete settings including optional readonly string-array `skills`, optional boolean `nativeSkills`, optional boolean `browser`, and exact immutable stdio/HTTP `McpServers`, and every tuning selection including optional boolean `AgentCallSettings.fastMode` and `AgentCallSettings.ultracode`, optional string `AgentCallSettings.subagentModel`, and optional effort `AgentCallSettings.subagentEffort`, the root `assertFastModeSupported` and `assertSubagentModelSupported` types and callable runtime exports whose supported-versus-unsupported results agree with Cligent's own public `FAST_MODE_SUPPORT` and `SUBAGENT_MODEL_SUPPORT` descriptors ([DR-075](../decisions/075-subagent-model-is-tuning.md), [DR-076](../decisions/076-subagents-delegate-by-default.md)), the root `getNativeSkillSupport` type and callable runtime export whose `disableSupported` answers agree with Cligent's public `NATIVE_SKILL_SUPPORT` descriptors ([DR-093](../decisions/093-captain-control-turns-native-skills-off.md)), the typed settings rejection and predicate, the required work-directory cleanup-authority member on both managed launch context and direct session options, both managed attach activation members, and the prepared attach parameter.
   It shall additionally pass a segmented player id such as `dev.coder` through the real public config loader unchanged.
   It shall pass an empty roster through that loader into the empty startup-visible Boss-only layout and initialize the real public runtime core with an empty Captain player manifest and accepted empty visibility.
   Through that installed runtime, a deterministic Codex-shaped adapter shall emit one complete commentary `text` message, one complete final-response `text` message, and a successful terminal `done` event with no result, and the player result shall preserve exactly one newline between the two messages and exactly one final-response line.
   Every interface-member proof shall resolve the owning public type rather than search declarations by spelling, because an unrelated member or documentation reference can retain the same spelling after the required interface loses or narrows it.
   A candidate whose declared range admits only published cligent releases without any one of these capabilities shall fail here rather than at a Boss turn or attachment.
10. **Packed session-store consumer.** An external package declaring only `@sublang/playbook` shall install the candidate tarball into a throwaway prefix and type-check with `skipLibCheck: false` against the packed `@sublang/playbook/session-store` declaration, then through that facade alone open a store on a temporary directory, list and read the exact five-field token-free summary of a session manifest the installed CLI wrote, acquire its lease, append and read back replay-stream entries, observe readable but not durable sequence advancement before release, follow that complete uncheckpointed append through an independent lease-free store read that exposes only its readable boundary, and receive the equalized final status from release ([[release-33](#release-33)], [[playbook-cli-73](playbook-cli.md#playbook-cli-73)], [[playbook-cli-76](playbook-cli.md#playbook-cli-76)], [[playbook-cli-82](playbook-cli.md#playbook-cli-82)], [[playbook-cli-83](playbook-cli.md#playbook-cli-83)]).
   The summary shall expose no raw manifest or resume credential at any depth, the stream read-back shall satisfy the frozen envelope, sequence, and readable-prefix contract and carry no resume token, and an earlier physical storage version shall be reported as unsupported and its root bytes preserved, so the external consumer is proven to apply the CLI's own validation ([[playbook-cli-74](playbook-cli.md#playbook-cli-74)], [[playbook-cli-75](playbook-cli.md#playbook-cli-75)]).
   In the same installed package, a separate runtime consumer using only public `session-assets` and `session-store` exports shall prove immutable descriptors and stable URIs, verified file and byte import, permission preparation and bounded verified reads, an independent owner copy, session attachment materialization, and asset inventory in the exported bundle, without adding ambient declarations to the narrow session-store type check ([[session-assets-1](session-assets.md#session-assets-1)], [[session-assets-2](session-assets.md#session-assets-2)], [[session-assets-3](session-assets.md#session-assets-3)], [[session-assets-4](session-assets.md#session-assets-4)], [[session-assets-5](session-assets.md#session-assets-5)]).
11. **Packed host-capabilities consumer.** An external package declaring only `@sublang/playbook` shall install the candidate tarball into a throwaway prefix and type-check with `skipLibCheck: false` against the packed `@sublang/playbook/host-capabilities` declaration, then through that facade alone construct live capabilities on a fresh temporary unborn Git worktree with exactly the declared members. The standalone entry function shall establish one empty root on the configured branch under `new-work`, and bound `existing-work` shall refuse the unborn HEAD and subsequently return that root with no effects or ledger writes [[playbook-cli-110](playbook-cli.md#playbook-cli-110)].
    The consumer shall observe the clean baseline, drive one exclusive governed operation that creates one descendant commit while spending the correction budget through `writeAhead` inside completion, receive a `one-descendant-commit` receipt carrying that commit's OID with the spent budget and completion evidence settled on the boundary, classify a second operation `unchanged`, agree with the module-level observation and classification functions, and receive a fail-closed capability that rejects and reports the empty ledger ([[release-34](#release-34)], [[playbook-cli-87](playbook-cli.md#playbook-cli-87)], [[playbook-cli-88](playbook-cli.md#playbook-cli-88)], [[playbook-cli-89](playbook-cli.md#playbook-cli-89)], [[playbook-cli-90](playbook-cli.md#playbook-cli-90)]).
    The worktree shall end with exactly one root and one descendant commit, a clean status, and no active repository claim.

Step 8 shall claim no more than it proves. The SLC pipeline is agentic, so
this gate shall not attempt to re-derive the compiled artifacts and shall
not treat byte-for-byte reproduction as a release condition.
The deterministic source contract check shall establish only that each GEARS artifact preserves the maintained source fragments its parser recognizes as instruction blocks or explicit quoted relays, including their order and literal quote markers.
It shall not infer prose-only relay contracts, prove a result-field ownership declaration that is absent from GEARS, or establish semantic authorship for a bare quoted placeholder.
The linked ownership check shall establish agreement between GEARS-declared verbatim fields and the runtime's declared verbatim fields, while the artifact suites establish GEARS ↔ FSM ↔ runtime fidelity.
The byte-equality check is a transfer
argument and not a drift check either: `npm pack` copies the working tree,
so agreement between the committed sources and their built siblings stays
the CI sibling check of [[release-10](#release-10)].

Because the gate spends no model call and needs no local agent
authentication, it shall not be a substitute for
[[release-24](#release-24)], and shall run before it
([[release-10](#release-10)]) — a candidate that fails a packaging,
install-shape, provisioning, or artifact check is not worth the live
suite's real model calls.

#### release-24

Before dispatching a stable release, the developer/agent shall run
`pnpm test:acceptance` locally. This live acceptance suite shall pack and
install the candidate package once and create isolated fresh git repositories.
It shall run the installed executable's headless shared-Captain path with real Claude and Codex adapters for bundled REVIEW, CODE, and DEV, using stdin as well as argument input, exact `{sessionId, reply}` JSON output, and no tmux-play session.
The REVIEW case shall create the public session headlessly from stdin, retire that writer, and select the same public id through a second managed interactive process whose natural status question proves that the durable Captain conversation survives the front-end hand-off without repeating REVIEW or its repository effects ([[playbook-cli-23](playbook-cli.md#playbook-cli-23)], [[playbook-cli-49](playbook-cli.md#playbook-cli-49)]).
The CODE case shall complete its nested REVIEW call and shall report the ordered start, child-call, child-return, and finish lifecycle exactly once.
The suite shall also exercise installed REVIEW at its round bound with a real final Reviewer and real adjudication of Reviewer reports [[playbook-62](playbook.md#playbook-62)].
The DEV case shall run headless `/dev` in a repository with no remote for a fixture whose decisions are settled, using a distinct Analyst to select the local `code` path [[playbook-38](playbook.md#playbook-38)].
It shall complete the nested CODE and REVIEW calls and report the ordered start, both child calls and returns, and finish exactly once ([DR-044](../decisions/044-dev-planning-workflow.md)).
It shall also run one installed workflow with real Claude and Codex players using a shared skill and a same-name per-agent replacement declared by relative config locators outside the worktree, and require each player's result to contain its own random token present only in its selected skill's body, proving native skill use across both agents under [[playbook-cli-4](playbook-cli.md#playbook-cli-4)].
It shall retain one installed interactive `/decide` case through a real attached tmux-play session so the live gate observes panes for DECIDE's explicitly bound players under [[playbook-captain-22](playbook-captain.md#playbook-captain-22)] and Boss/Captain focus while DECIDE completes nested REVIEW through the same player ids explicitly shared by both role maps under [[playbook-captain-29](playbook-captain.md#playbook-captain-29)].
After the attached DECIDE turn settles and its pane child retires the lease, a headless process shall select that exact public id under compatible current tuning and prove that the Captain conversation, explicit role bindings, frozen working directory, and completed repository effect survive without lifecycle replay, new player calls, or a new tmux session ([[playbook-cli-22](playbook-cli.md#playbook-cli-22)], [[playbook-cli-23](playbook-cli.md#playbook-cli-23)], [[playbook-cli-49](playbook-cli.md#playbook-cli-49)]).
It shall additionally run the hermetic global-only case ([DR-024](../decisions/024-runtime-engine-provisioning.md) §7): install the packed candidate globally into an isolated npm prefix, enable a compiled thin fixture registry importing `xstate` and `@sublang/playbook/xstate-runtime` in the shared config of a fresh repository with no project-local packages anywhere, and invoke its slash command through the installed headless Captain.
The Boss task shall explicitly request both the token and a brief Captain explanation of whether the worker returned it exactly and the request completed.
The fixture shall mechanically reject a worker result that does not equal the repository token before it can enter its final state; the case shall assert automatic engine provisioning triggers exactly once, both runs return only `{sessionId, reply}`, each reply grounds the fixture's published terminal meaning that the exact token was returned and the request completed, and a repeated fresh run provisions nothing further.
Across the successful REVIEW, CODE, DEV, DECIDE, and hermetic cases, the installed candidate shall persist canonical token-free logical Captain manifest schema `7` inside a schema-9 physical manifest [[session-persistence-1](session-persistence.md#session-persistence-1)] with digest-bound replay and local hints [[session-storage-2](session-storage.md#session-storage-2)] [[session-storage-6](session-storage.md#session-storage-6)], complete shell and internal-Captain runtime snapshot schema `4`, schema-3 catalog entries, an authoritative effect ledger exactly mirrored by the shell snapshot, an empty `unresolvedEffects` list, and complete receipts covering REVIEW `unchanged` plus `one-descendant-commit`, CODE `one-descendant-commit`, DEV Analyst `unchanged` plus nested CODE `one-descendant-commit` and nested REVIEW `unchanged`, DECIDE `unchanged` plus `one-descendant-commit`, and hermetic `unchanged` as applicable ([[playbook-runtime-67](playbook-runtime.md#playbook-runtime-67)], [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], [[playbook-captain-41](playbook-captain.md#playbook-captain-41)], [[playbook-captain-58](playbook-captain.md#playbook-captain-58)]).
The same-id REVIEW and DECIDE status continuations shall preserve the complete effect ledger byte-for-byte while starting no governed repository boundary or player call [[playbook-cli-23](playbook-cli.md#playbook-cli-23)] [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)]; their settled checkpoints shall contain no hints for the completed jobs [[session-storage-6](session-storage.md#session-storage-6)].
Documentation shall drop the project-local install and `npx`
consumption story only after this case passes.
It shall additionally run, from the repository sources rather than the packed candidate, the real-provider recovery cases — a worker, judge, stray-file, and preparation interruption each met by Captain's bounded preparation and the runtime's validated continuation without a repeated commit [[recovery-14](recovery.md#recovery-14)] [[recovery-8](recovery.md#recovery-8)], and a decision the fixture cannot route parked open under `no-outcome` [[call-continuation-14](call-continuation.md#call-continuation-14)] — and the SDK and CLI question-relay cases, in which Boss clarifies, reopens, and answers a long player question through Captain replies alone [[captain-playbook-5](captain-playbook.md#captain-playbook-5)].

It shall additionally drive one conversational session against a real
Claude Captain through an attached tmux-play session
([DR-029](../decisions/029-session-scoped-conversational-captain.md)).
Every machine outcome in that session shall come from a deterministic
[DR-016](../decisions/016-script-actors-and-optimize-pass.md) script-actor
fixture playbook whose failure is engineered by the absent flag file of a
release gate outside the repository, which no preparation may create,
never from a rigged agent, so the only live variable is the Captain's own
judgment. The session shall carry, in one shell session on one durable
conversation: a natural chat turn that engages nothing; an engagement
driven to a deterministic failure whose same-turn automatic preparation [[recovery-14](recovery.md#recovery-14)]
reports blocked rather than writing the gate's flag and whose reply names
the failed step and claims no completion; the verbatim `Retry and continue the iteration`
recovery, which shall reach the finished marker after the flag file is
placed; a natural status question that moves no state; a second
deterministic failure, and then a switch requested in ordinary prose —
no slash command — against that still-active engagement, which shall
dismiss it and start the named target in that order; and a dismissal.
It shall fail unless the literal `Saved you 0` appears nowhere in the
whole session, no turn-failure marker appears beyond the two engineered
script failures, and the fixture repository is left clean.

The suite shall fail unless headless `/code` implements and commits its fixture requirement, reaches nested REVIEW approval, and leaves a clean worktree, and unless interactive `/decide` commits and reaches nested REVIEW approval for its fixture design without implementing that design, also with a clean worktree.
The DEV case shall fail unless every Analyst planning receipt is `unchanged`, the accepted planning outcome is `code` in the no-remote fixture with no Boss-question suspension or DECIDE, BRANCH or PR call, nested CODE commits the implementation in one direct phase without an IR [[playbook-20](playbook.md#playbook-20)], and the worktree is clean.
The fixture shall supply a reproducible check for its implementation, and the DEV case shall require the CODE-owned commit to record execution and passing results for every required check [[playbook-63](playbook.md#playbook-63)].
The case shall require the fixture check to pass against the exact revision approved by nested REVIEW, which shall be the worktree's committed `HEAD`, with fresh evidence for any check whose inputs a review fix changed [[playbook-64](playbook.md#playbook-64)] [[playbook-26](playbook.md#playbook-26)].
The REVIEW case shall fail unless the headless process returns the public id and one Captain reply, the selected interactive process reports that same id and one new Captain reply, the first reaches approval as recorded by the accepted REVIEW outcome rather than by any reply wording, the continuation repeats no lifecycle or repository effect, the fixture repository remains clean, and the interactive pane child releases its lease after shutdown.
The DECIDE case shall fail unless the attached and selected headless processes report the same public id, the reopening applies compatible tuning to the Captain conversation and preserves the explicit player bindings, the status continuation repeats no lifecycle or repository effect, and no tmux session remains after the hand-off.
Missing local authentication or required executables shall be a clear failure,
not a skip.
Because these checks spend real model calls and require local credentials and
tmux, they shall remain excluded from `pnpm test` and GitHub CI and shall run
only as a local pre-release verification.
The suite shall not retry model calls automatically. One explicit rerun is
permitted only after the developer diagnoses a transient provider or network
failure; a lifecycle, tmux, package, or repository assertion failure blocks
the release until corrected.
The gate shall discover every test file admitted by its acceptance configuration and run the installed-candidate file first, followed by the remaining files in deterministic order, stopping before any later file after a failed process, setup hook, or caller interruption.
It shall give those processes one fresh owned npm cache, overriding inherited cache settings while preserving the caller's provider authentication roots, retain that cache on failure, and forward interruption to the current owned process group without starting another file.

#### release-10

Before dispatching a stable release, the developer/agent shall verify, in this order:

- [ ] All tests pass (`pnpm test` from the repo root).
- [ ] The local model-free release smoke passes (`pnpm smoke:release`;
      [[release-28](#release-28)]).
- [ ] The local real-agent acceptance suite passes, covering REVIEW headless-to-interactive continuation, headless CODE with nested REVIEW, headless DEV through its planned CODE path, DECIDE interactive-to-headless continuation, the remaining hermetic and conversational cases, and the source-hosted recovery and question-relay cases (`pnpm test:acceptance`; [[release-24](#release-24)]).
- [ ] If the release changes the interactive CLI presentation or layout, or
      changes the declared or locked `@sublang/cligent` version, the
      conditional manual tmux UX smoke passes
      ([[release-26](release.md#release-26)]).
- [ ] The compiled `.js` / `.d.ts` siblings are in sync with their
      `.ts` sources (the CI drift check from
      [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)).
- [ ] `CHANGELOG.md` is updated with the new version and date.
- [ ] `package.json` `version` is
      bumped and `private` is unset (or `false`).
- [ ] All changes are committed and pushed to `main`.

#### release-35

Before releasing recovery or asset extensions that retain existing persisted version numbers, or the job-scoped private hint format, the maintainer shall verify that every supported host sharing a store, including the CLI and Spex SDK, uses compatible readers and writers and that upgrade instructions require stopping and upgrading all older writers before any new writer saves recovery, worker-evidence progress, asset-bearing data or job-scoped hints [[session-storage-2](session-storage.md#session-storage-2)] [[session-storage-6](session-storage.md#session-storage-6)] ([DR-073](../decisions/073-durable-step-progress.md), [DR-119](../decisions/119-player-conversations-belong-to-the-root-call.md)).
A mixed 15.1.x and extended-format store shall not be a supported release configuration.

#### release-38

Before releasing the first version whose leases and claims carry the machine identity [[playbook-cli-97](playbook-cli.md#playbook-cli-97)], the maintainer shall verify that the upgrade instructions require stopping every writer sharing a store — the CLI and every Spex home on the machine — before the first new writer runs, and that they name the manual recovery for a legacy owner whose host name has since changed ([DR-087](../decisions/087-leases-name-the-machine.md)):

- a store written by concurrent old and new writers shall not be a supported release configuration;
- an old reader refusing a tagged owner as foreign is the expected effect of that configuration, not a defect to release around.

#### release-39

Before releasing a session storage format, the maintainer shall verify that the CLI and supported Spex SDK use the schema-9 shared store and that both preserve complete session families through reads, conversion, copy, Sync and deletion, with Sync excluding `.legacy-sessions/` [[session-persistence-1](session-persistence.md#session-persistence-1)] [[session-persistence-5](session-persistence.md#session-persistence-5)] [[session-persistence-6](session-persistence.md#session-persistence-6)] [[session-persistence-7](session-persistence.md#session-persistence-7)] [[session-storage-10](session-storage.md#session-storage-10)].
Upgrade instructions shall require stopping every writer and app that shares the store, upgrading all hosts and synced devices before new writes, and converting earlier sessions with `playbook sessions upgrade`; older writers and direct file readers are incompatible with the new physical format, and a converted synced store shows the earlier files removed and the new ones added.
The release shall state that the per-file bound does not limit total retained disk usage or the memory needed to hydrate logical recovery and replay.

#### release-46

The packed package shall export JavaScript and declarations for the shared artifact-environment service [[artifact-environment-1](artifact-environment.md#artifact-environment-1)], require managed-bundle global installation and loading acceptance through both front ends [[artifact-environment-3](artifact-environment.md#artifact-environment-3)], [[artifact-environment-5](artifact-environment.md#artifact-environment-5)], [[artifact-environment-7](artifact-environment.md#artifact-environment-7)], and retain the legacy artifact provisioning and separate credentialed live acceptance gates [[release-24](#release-24)], without treating a deterministic SDK load check as a real provider call.

### release-48

When a same-repository branch candidate is published for pre-merge delivery acceptance, the publisher shall use a distinct candidate lane under [DR-110](../decisions/110-managed-artifact-environments.md):

- a unique SemVer `MAJOR.MINOR.PATCH-rc.N` package version, a matching immutable candidate source/tag identity, the full checks passed on that exact PR head [[release-56](#release-56)], and no requirement that the candidate already be merged into `main`;
- dispatch of the release workflow from the branch of an open same-repository pull request into `main`, at its current head, through the same stages as a stable release [[release-7](#release-7)];
- an explicit non-`latest` npm dist-tag, provenance, public scoped-package access and the existing trusted OIDC publication authority, with no stable-tag publication or stable GitHub release as a side effect;
- ordinary build, package, dependency-audit and credential-free gates retained, with the stable-only `main` and final stable preparation-record requirements confined to stable publication;
- coordinated candidate dependencies naming the exact intended Cligent/Playbook candidate versions where needed, recorded separately from stable caret-range policy, with no checkout path, workspace link or manual SDK installation in the registry consumer;
- a durable record of source head, PR, version, dependency candidate set, tarball integrity and actual registry installation results; source or packaged-code changes require a new candidate and affected verification;
- formal stable publication remains a later, separately gated operation, and acceptance does not require moving `latest` before merge.

## Verification

#### release-54

When the hosted release metadata audit reads the workflow, it shall assert that the policy runs after the exact notes file is prepared and before the full checks [[release-52](#release-52)] and that publication and edits invoke the release text audit [[release-53](#release-53)].

### Install Closure Coverage

#### release-13

Where the publishable tarball is available, when package smoke installs it alone into an isolated global prefix, a nested-strategy consumer and an ephemeral npm exec tree, the suite shall verify the complete production install contract [[release-12](#release-12)]:

- The running Cligent loads the Claude and Codex SDKs supplied by Playbook, without a checkout, development tree or separately installed SDK.
- Its readiness probes admit both runtimes, including usable versions above the tested targets, and its native lookup agrees with each SDK's selected executable on supported hosts.
- An incompatible SDK in a sibling root cannot shadow the selected SDK.
- Removing or damaging either SDK blocks launch before an agent call and reports the running Cligent's diagnostic and guidance for that installation, with any missing credentials reported separately.
- OpenCode remains user-supplied and Playbook installs no SLC.

#### release-19

The test suite shall fail unless `package.json` declares
`@sublang/cligent` with the stable caret range or exact coordinated candidate specifier whose floor meets the
[[release-14](#release-14)] floor and — unless the
[[release-11](release.md#release-11)] local-development
override is active, which rewrites both the recorded specifier and
the resolution in the working copy — the root importer in
`pnpm-lock.yaml` records the same specifier and a concrete resolved
cligent version, at or above that floor, whose public tmux-play contract declares both the
pre-close `Captain.prepareDispose()` lifecycle and
`CallPlayerOptions.resume` selection accepted by
`CaptainContext.callPlayer`, plus `CallCaptainOptions.resume` and
`CallCaptainOptions.allowedTools` accepted by
`CaptainContext.callCaptain`, readonly attachments on both call-option types, atomic `AgentCallSettings` with optional readonly string-array `skills`, optional boolean `nativeSkills`, optional boolean `browser`, immutable stdio/HTTP `mcpServers`, and optional boolean `fastMode`, optional string `subagentModel`, and optional effort `subagentEffort`, explicit `TuningSelection`, the public `assertFastModeSupported` and `assertSubagentModelSupported` capability assertions, the public `getNativeSkillSupport` lookup, and the public typed settings-rejection error and predicate required by [[release-14](#release-14)].
The suite shall also verify that the installed Cligent root exports callable `getAgentRuntimeReadiness` with per-runtime verdicts carrying repair guidance [[release-14](#release-14)].

The committed lockfile is never exempt, whatever the working copy
holds. Both sides of every comparison below shall be this package's own
committed state — the committed lockfile against the committed
manifest, never against the working copy, which is a pair no install
ever consumes and which lets an uncommitted edit mask a broken commit.
Where that committed pair is readable, the test suite shall fail
unless all of the following hold of it:

- its `overrides` block records every override the committed manifest
  declares and no others, at the declared value, or — for a `$`
  reference the resolver expands before writing — at any value;
- its `settings` block equals the values the verified frozen install
  runs against, and it carries no further configuration-derived
  top-level key unless the committed manifest declares the `pnpm`
  configuration that produced it;
- no declared override names a local path (`link:`, `file:`, or
  `portal:`), release-11 sanctioning only the git-ignored override
  file;
- the root importer's entries are exactly the manifest's declared
  dependencies, each recording the manifest's specifier — except where
  a declared override rewrites it, that being the resolver's own rule
  — and none resolving to a local path unless the manifest itself
  declares that dependency as one;
- every dependency the manifest declares as a local path names one
  that travels with the package: an archive beneath the package root,
  never a linked directory and never a path climbing out of it, except
  the package itself as exactly the development dependency
  `"@sublang/playbook": "link:."` ([DR-125](../decisions/125-reference-playbooks-are-spec-packages.md));
- `@sublang/cligent` satisfies [[release-14](release.md#release-14)]
  in the committed pair itself — its permitted stable caret range or exact coordinated candidate in the committed
  manifest and a concrete resolved version in the committed importer —
  with no local-development exemption, that exemption belonging to a
  working copy mid-development and release-11 forbidding the state it
  exempts from ever reaching a commit;
- every committed resolution satisfies the permitted specifier its own
  manifest entry declares, release-14 having the pin refreshed within
  that range, and an overridden dependency excepted as the override's
  to decide. Range membership follows SemVer, under which a prerelease
  falls inside a range only where that range carries a prerelease on
  the same version — so a stable caret admits none; an exact coordinated candidate admits only that identical version under [[release-48](#release-48)].

The last three clauses are what internal agreement alone cannot supply,
and they are the ones no install failure will report. A manifest and a
lockfile that both name a sibling checkout agree with each other
perfectly: the frozen install then *succeeds*, printing the linked
package at version `0.0.0` and leaving a dangling symlink behind, and
the packed tarball carries `link:` into the published manifest, where
it fails every consumer with `EUNSUPPORTEDPROTOCOL`.
The admitted link to the package itself does no such harm, because no
installer installs a published package's development dependencies.
A resolution outside its declared range is likewise no disagreement pnpm reports —
it trusts the recorded resolution, installs the forbidden version, and
exits `0`, leaving the surface the range was raised to require simply
absent. The damage lands past every gate that reports one.

Apart from that one link, nothing here may be asserted by path or by spelling. The override path
is contributor-adjustable, so an assertion naming
`pnpm-workspace.yaml.example`'s default would pass a deeper or
absolute checkout that breaks the clean install identically, and a
specifier a contributor's `exclude-links-from-lockfile` erased from the
importer would leave no path to name at all. Equality against tracked
configuration is what stays faithful: it rejects local state whatever
its shape, and admits a legitimately declared override or vendored
local dependency, which is tracked rather than local. The resolution
is checked apart from the specifier because a lockfile may name the
declared range and still resolve it locally — a shape that installs a
dangling symlink with no error at all.

This enforces release-11's rule that the override's lockfile mutation
is never committed, since every production and CI install consumes the
committed lockfile frozen, after dropping the override. Most clauses
above correspond to a way that install aborts: a config snapshot with
no tracked backing — `overrides` or `settings` alike — raises
`ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`, and an importer disagreeing with
the manifest raises `ERR_PNPM_OUTDATED_LOCKFILE`. The two clauses
named above as exceptions abort nothing, which is precisely why they
are stated here rather than left to the install.

#### release-27

When the suite inspects the packed manifest, committed lockfile and production dependency closure, it shall verify the direct Cligent dependency, both SDKs declared only in `dependencies` at `*` with concrete locked versions, and both SDKs installed by Playbook alone without SLC [[release-12](#release-12)].

#### release-23


The test suite shall fail unless `package.json` declares
`@sublang/spex` with a caret SemVer range whose floor is at least
3.0.0, the root importer in `pnpm-lock.yaml` records the same
specifier and resolves a version no lower than 3.0.0, and both `@sublang/spex/scaffold/specs/meta.md` and
`@sublang/spex/scaffold/i18n/zh/specs/meta.md` resolve from the repo
root to non-empty files (verifying [[release-22](#release-22)]).

### Normal Test Gate Coverage

#### release-32

The test suite shall fail unless the effective `pnpm test` lifecycle, in `pretest`, `test`, and `posttest` order, places a fail-fast `spex lint` command before its first Vitest command (verifying [[release-31](#release-31)]).

### Merge Gate Coverage

#### release-44

When the merge-gate audit reads the CI workflow and runs the pre-push check over a tree holding a conflict marker, it shall assert that the workflow's concurrency groups a pull request's runs by its number and cancels the run in progress for a pull request and not for a push to `main` [[release-41](#release-41)], that the workflow's only job is `checks`, with no condition or tolerated failure [[release-40](#release-40)], that the job runs the headers, lint, build, unchanged-output, reference-package and fast test steps on Linux and Node 22 [[release-55](#release-55)], and that `npm run prepush` refuses that tree, naming the file [[release-42](#release-42)].

#### release-57

When the full-checks audit reads the workflows and lists the test files each configuration selects, it shall fail unless the full checks contain the merge checks and all they skip [[release-56](#release-56)]:

- the full-checks workflow calls the merge-check workflow whole, no other workflow starts from a pull request or a push, and neither workflow has a condition or tolerated failure that could let a check be skipped, the upload of smoke receipts aside;
- it runs `pnpm test` and the build on both Node versions, the package smoke on the tarball it keeps, and every native Windows test file, each on the platform and Node version stated;
- `pnpm test` selects every test file of the source and reference-playbook folders;
- the files the merge checks select and the files `vitest.merge.config.ts` names are together exactly those files, with none in both [[release-55](#release-55)].

#### release-51

When the merge-gate audit checks artifact policy enforcement, it shall assert both paths:

- In a temporary Git repository, `npm run prepush` refuses a bad outgoing commit before lint, ignores violations confined to the base for existing branches, new branches and explicit bases, and refuses an unavailable base [[release-42](#release-42)].
- The PR policy uses a trusted default-branch checkout and reports on the PR head without duplicating the gate in package CI, and accepts an AI attribution footer in a description but not in a title [[release-50](#release-50)].

#### release-45

When a change adding or changing a test is reviewed, the review shall assert that the test sorts every listing order it compares or reads it from the source its subject promises, bounds no step by wall-clock time, asserts a tool's calls by where they went rather than by their count, and scripts each fault to outlast every call that may consume it before the call under test [[release-43](#release-43)].

### Public Surface Coverage

#### release-17


The test suite shall fail unless every published compiler asset resolves through its package subpath via `import.meta.resolve` to an existing file whose contents are readable (verifying [[release-16](#release-16)]).

#### release-18


The test suite shall fail unless `npm pack --dry-run` lists the `@sublang/playbook/runtime`, `@sublang/playbook/xstate-runtime`, `@sublang/playbook/session-store`, and `@sublang/playbook/host-capabilities` `.js` and `.d.ts` artifacts — including the `xstate-playbook-runtime` factory siblings backing the engine subpath and the internal `accepted-outcome` and `script-output` `.ts`, `.js`, and `.d.ts` siblings — and exactly the declared `slc/*` assets among the packed contents, plus the authored Captain, CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT sources, every `docs/*.md` guide the README links to, each workflow's GEARS, FSM, and linked-runtime `.ts`, `.js`, and `.d.ts` artifacts, and the CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT registry `.ts`, `.js`, and `.d.ts` artifacts under `reference/<id>/playbooks/<id>/<id>.playbook/`.
Generated verification support shall remain canonical repository content but need not be packed (verifying [[release-15](#release-15)], [[release-16](#release-16)], [[release-20](#release-20)], [[release-33](#release-33)], and [[release-34](#release-34)]).
The suite shall further fail unless every packed Markdown file is link-closed over the packed file list: each relative target and reference-definition destination resolves to a packed file or a directory containing packed files, and a fragment on a packed Markdown target names an anchor that file renders (verifying [[release-20](#release-20)]).
The closure's two escape hatches shall themselves be verified against the repository tree: a packed SLC definition's exempt relative citation into `specs/` shall name an existing repository file whose fragment, when present, that file renders, and every living-pointer URL in a packed Markdown file shall name this repository's `main` branch, use `blob/main` for an existing file or `tree/main` for an existing directory, and — on a Markdown file target — name an anchor that file renders (verifying [[release-20](#release-20)]).

#### release-21


The test suite shall fail unless `package.json` declares a `playbook`
bin and no `playbook-code` bin, declares
`exports['./runtime']` and `exports['./xstate-runtime']`, declares
the playbook and registry subpaths for CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT,
declares `exports['./captain/playbook']`, declares neither
`exports['./captain/registry']` nor `exports['./code/tmux-play']`, and
`npm pack --dry-run` lists the `playbook` launcher entry and the
seven workflow registry `.js` and `.d.ts` artifacts
among the packed contents.
The test suite shall additionally pin the semver-stable unit of each
public subpath rather than only the subpath entry: it shall fail unless
the top-level named and default exports of the JavaScript and
declaration files behind every public subpath are exactly the recorded
sets, so removing or renaming one goes red at the gate and is decided as
a [[release-1](release.md#release-1)] release event before the tag
rather than adjudicated after it.
The public-surface suite shall import the XState engine and fail unless its runtime ABI is `1`, its supported schema set is the frozen exact value `[3]`, and the engine and Captain declaration surfaces expose only their schema-3 specification, factory, and registry-entry shapes with no schema-2 variant (verifying [[release-15](#release-15)]).
The packed-artifact suite shall fail unless the authored TypeScript and committed JavaScript CODE, REVIEW, DECIDE, and session-Captain artifacts declare schema `3`, each workflow registry's TypeScript, JavaScript, and declaration siblings expose schema `3`, the CODE, REVIEW, and DECIDE runtime declarations retain the schema-3 factory discriminator, the session-Captain declaration retains its options-only wrapper without a legacy variant, and every sibling agrees with the shipped engine (verifying [[release-15](#release-15)]).
The public-surface suite shall fail unless the declaration behind `exports['./runtime']` exposes `unresolved-effect` as exactly one state-only `PlaybookRunResult` arm with no state description, output, pending call, error, effect ledger, receipt, semantic candidate, or unresolved-effects projection (verifying [[release-15](#release-15)]).
The public-surface suite shall fail unless the declaration behind `exports['./playbook-captain']` exports the exact bounded unresolved-effect entry interface and pure validator, requires `PlaybookCaptainSettlement.unresolvedEffects` as a read-only list of that interface, omits repository paths, projections, ledger and internal identities, prose, semantic evidence, and budgets from the entry, and adds no such list to `PlaybookRunResult` (verifying [[release-15](#release-15)]).
Which subpaths those are shall be derived from `package.json`'s
`exports` map minus a recorded exclusion carrying its reason, and the
suite shall fail unless the recorded sets cover exactly that derivation.
An enumeration written here is the same defect one level up: it named
four subpaths while `exports['./xstate-runtime']` — public and
semver-stable by [[release-15](release.md#release-15)] — was
unpinned along with `exports['./code/playbook']`,
`exports['./playbook-captain']`, and other compiled-workflow subpaths,
and a fifth name added here would have left the sixth to the next
reviewer. Deriving it turns a subpath added to the manifest red until it
is recorded.
`exports['./slc/*']` shall be the recorded exclusion from module-export pinning because it maps to compiler definitions, data, and CLI tools whose public contract covers asset paths and specified CLI behavior rather than their internal JavaScript exports (verifying [[release-16](#release-16)]).
The JavaScript and declaration sets shall be recorded separately, since
one recorded set cannot describe both: a declaration file exports types
the JavaScript module has no key for, so a single set forces the
declaration check to see only value declarations and leaves every
exported interface, type alias, and type re-export unpinned — including
the entirety of a type-only subpath
([[release-20](release.md#release-20)]).
The declaration check shall be proven falsifiable in each of the forms
it must catch: the suite shall fail unless removing an exported
interface, an exported type alias, a name from an `export type { … }`
re-export list, and an exported declared value each changes the recorded
declaration set, so a check that silently stops seeing one of them turns
those rows red.
A wildcard re-export in a pinned declaration file shall leave nothing
unpinned, in the `export *` form and in the `export type *` form alike —
the latter being the one that matters in a declaration file, and the one
a rejection written for the former neither rejects nor enumerates, so a
type wildcard added an unbounded type surface with every row green. Where
the wildcard names a relative target inside the package the suite shall
resolve it and enumerate the re-exported names into that subpath's
recorded set, so growing one cannot enlarge a public surface silently;
where it names anything else the suite shall fail, that being the case no
enumeration can resolve. Both dispositions shall be proven for both
forms.
Members reached only through an `_internal` export shall not be pinned (verifying [[release-20](#release-20)]).

### Local release smoke

#### release-29

The local `pnpm smoke:release` entry point shall exist and shall run every
[[release-28](release.md#release-28)] step against one freshly packed
candidate, in one isolated temporary root, with no model call, no
credential, and no tmux session, while preserving the package and hermetic
execution contracts in [[release-12](#release-12)] and [[release-24](#release-24)].

It shall fail — preserving the temporary root and naming the failing step —
unless all of the following hold:

- in global, nested and ephemeral installations, Cligent admits the SDKs supplied by Playbook independently of sibling roots, and damaged installations fail before agent work with Cligent's guidance [[release-12](#release-12)] [[release-28](#release-28)].
- the installed executable answers top-level and `run` help with the fresh, continuation, and uncertain-recovery grammar, and `--list` names the CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT registries;
- the hermetic fixture resolves neither engine import before launch, and a subprocess driver using the packed launcher's injected deterministic adapter drives its configured slash command through the compiled Captain with no tmux;
- the first process provisions the fixture exactly once into the isolated prefix and returns only `{sessionId, reply}` after durable hand-off, and a second process continues the same id from stdin with the stored Captain continuation and frozen working directory without replay or provisioning (verifying [[release-28](#release-28)]);
- a deliberately failing fixture parks its engagement in the recoverable failure state in one process, and a second process — holding nothing but that record — is offered the retry in its own decision digest, selects it by the exact advertised id, applies it once, and finishes the engagement, so a recovery that the hosting process could once keep only in memory is proven to cross a process boundary;
- a packed schema-3 governed-player fixture creates exactly one clean descendant commit in its resolved row while result-less Codex commentary and misleading `Commit:` prose remain opaque; the resolved row accepts only the hidden candidate plus receipt OID, the unresolved row, whose player replaces the baseline commit, parks without a judge call, and successor reconciliation and abandonment processes start no player or judge, change no repository state, and preserve the exact bounded evidence through final root disposal (verifying [[release-28](#release-28)]);
- successive processes park and continue the same explicit-role job under one public id, the first-to-second and second-to-first orders advance one token chain for the shared player id and a separate chain for the equal-configured distinct id, and after clean completion a further explicit start under that id uses fresh player conversations without a reset (verifying [[release-28](#release-28)]);
- the process reopening the parked job applies current Captain, player, and role model, effort, and absent, literal-false, or literal-true fast mode, including explicit provider-default selections, while preserving the stored structural projection, working directory, settled effects, public id, and repository; completing the job clears its generation and hints (verifying [[release-28](#release-28)]);
- two fresh packed-CLI configs apply literal-false and literal-true fast mode to a role backed by an unsupported adapter, and both fail before session-store access, registry preparation, registry import, adapter-SDK readiness, Captain-runtime creation, or host-runtime creation (verifying [[release-28](#release-28)]);
- the installed Captain, CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT playbook subpaths construct, Captain, CODE, REVIEW, DEV, BRANCH, PR, and INSPECT expose retained-snapshot adoption while DECIDE, whose machine declares a parallel state, omits it ([[release-28](#release-28)]), every packed file other than the manifest is byte-identical to the repository's own, the deterministic source-preservation check passes, and each compiled artifact's conformance suites pass with their declared coverage named among those that ran; and
- the nested installed `@sublang/cligent` satisfies the packed manifest's permitted stable caret range or exact coordinated candidate version; is reached through its root and `@sublang/cligent/tmux-play` public specifiers resolved from that nested copy; exposes the managed launch and direct-session runtime values and signatures plus the enumerated Captain lifecycle, context call, continuation, readonly native attachment, live approval callback and exact native/envelope/decision shape, complete skills/native-skills/browser/MCP setting, optional boolean `AgentCallSettings.ultracode`, fast-mode, subagent-model, and subagent-effort capability, typed-rejection, managed work-directory cleanup-authority, attachment activation, and synchronous native-hand-off release-floor members at the exact optionality and callable type Playbook relies on; exports callable `defaultAgentModels` returning a primary model on the official Codex route, with or without a child model, and `isUltracodeSupported` with correct adapter semantics, preserves both configured `ultracode` booleans, exports callable root fast-mode and subagent-model assertions and a native-skill support lookup whose results agree with Cligent's own public support descriptors; accepts and preserves a segmented player id such as `dev.coder` through its real config loader; resolves an empty roster to the Boss-only layout and initializes its public runtime core with an empty Captain player manifest; and carries full model and effort tuning selections that distinguish every concrete shell value from an explicit provider-default request (verifying [[release-14](#release-14)]); and
- one deterministic Codex-shaped call through that nested installed runtime preserves complete commentary and final-response `text` messages as exactly two lines when terminal `done` supplies no result (verifying [[release-14](#release-14)] and [[release-28](#release-28)]); and
- an external package declaring only `@sublang/playbook` type-checks with `skipLibCheck: false` against the packed self-contained session-store declaration and, through that facade alone, opens a store, lists and reads only the exact token-free summary of a CLI-written token-free manifest, acquires its lease, appends and reads stream entries with readability advancing ahead of durability, independently follows the complete append with no false durability or completeness fields, receives equalized final status from release, satisfies the frozen envelope, sequence, and readable-prefix contract, carries no resume token, and reports a schema-5 record as unsupported while preserving its original bytes (verifying [[release-33](#release-33)] and [[release-28](#release-28)]); and
- an external package declaring only `@sublang/playbook` type-checks with `skipLibCheck: false` against the packed self-contained host-capabilities declaration and, through that facade alone, constructs live capabilities on an unborn worktree, verifies the typed refusal and both modes of entry, drives one exclusive governed commit with a mid-completion correction-budget spend, receives its `one-descendant-commit` receipt and OID with the spent budget settled on the boundary, classifies one `unchanged` operation, agrees with the module observation and classification functions, obtains rejecting fail-closed capabilities, and leaves the worktree with one empty root, one descendant commit, a clean status, and no active claim (verifying [[release-34](#release-34)] and [[release-28](#release-28)]).

The nested-cligent clause is a standing guard, not a formality: Playbook relies on every enumerated lifecycle, conversation, settings, and attachment capability, a global install resolves cligent from that nested copy alone, and a candidate whose declared range admits only releases without one of them would install and then fail during initialization, a Boss turn, or managed attachment.

Because that clause is the whole of the gate's protection against an incompatible dependency, the normal `pnpm test` suite shall fail unless every check backing it is itself falsifiable: for each required interface member, a fixture `@sublang/cligent` that declares the owning interface without that member shall make the check fail and name that exact member, while declaration enumeration over the same mutated fixture still finds every required spelling, so a guard that drifts back to matching names rather than resolving owning members fails these rows.
A fixture loader retaining the unsegmented player-id grammar, a config loader or runtime core rejecting an empty player roster, a missing or required runtime approval callback, a missing or mistyped native request/envelope member, a non-cancellable or synchronous approval handler or one admitting a persistent decision, a call option missing or narrowing any continuation, readonly native attachment, or complete-setting member, an `AgentCallSettings` type missing or narrowing optional browser, optional boolean native skills, exact immutable stdio/HTTP MCP servers, optional boolean fast mode, optional boolean Ultracode, optional string subagent model, or optional effort subagent effort, a root export missing or narrowing the fast-mode or subagent-model capability assertion, a root runtime missing either callable or either accepting an unsupported adapter, a root export missing the native-skill support lookup or a lookup disagreeing with `NATIVE_SKILL_SUPPORT`, a tuning type unable to express the full shell value domain or either explicit selection, an optional member made required, an absent or widened/narrowed resume-rejection code, an absent managed runtime value or missing or narrowed managed function declaration, a missing, optional, or narrowed managed cleanup-authority boolean, a synchronous lifecycle or native-hand-off member where Playbook requires an asynchronous or synchronous shape respectively, a managed attach that omits either activation option, or a package that stops exporting either public specifier shall likewise fail with the exact unsupported capability named.
Seven runtime regression fixtures shall fail when the model resolver is absent, its result names no primary model, the Ultracode capability is absent, Claude is incorrectly unsupported, Codex is incorrectly supported, enabled Ultracode is lost, or disabled Ultracode is lost, and a resolver returning the primary model alone shall pass as one returning a child model beside it does.
One row shall run the complete checks against the repository's own installed cligent, so the declared floor is proven compatible without a pack or an install.

Nothing here shall be asserted by recompiling a playbook.
The SLC pipeline is agentic and its output is not reproducible byte-for-byte from the maintained source, so the gate shall instead run the deterministic source-preservation contract and the committed artifact suites before transferring their result to the packed candidate by byte equality.

Because it spends no model call and needs no authentication, this gate
shall be runnable by any maintainer with registry access, and shall not be
selected by the normal `pnpm test` configuration or by GitHub CI.

### Live pre-release acceptance

#### release-25


The opt-in local `pnpm test:acceptance` suite shall pack and install the candidate package once and run the installed cases before the source-hosted cases.
The installed round-bound REVIEW case shall fail unless, in each history, real provider records confirm the final Reviewer exchange and its adjudication, and REVIEW returns its verdict on the third Reviewer round without a further round, Coder disposition or approval wait [[release-24](#release-24)].
The suite shall also exercise the following seven independent fresh git repositories through the installed npm `playbook` command shim.
The first case shall pipe `/review <request>` to installed `playbook run --json` over a prepared commit using the shared config and real Captain, Coder, and Reviewer agents.
After that headless process retires its lease, it shall launch a managed interactive process selected by the returned public session id, verify its one matching operational id line, ask one natural status question through the attached Boss pane, and fail unless the reply preserves the private Captain marker, REVIEW's approval and repository effects occur exactly once, the public id and stored working directory remain unchanged, the selected child retires its lease on shutdown, and the worktree stays clean (verifying [[release-24](#release-24)]).
The second case shall invoke installed `playbook run --json "/code <task>"` with real Claude and Codex agents and shall fail unless the start, nested REVIEW call, nested REVIEW return, and finish lifecycle markers appear once in order on stderr, only the requested implementation changes, the approved result is present in `HEAD`, the worktree is clean, and no tmux process is created.
The third, DEV case shall fail unless the distinct Analyst selects `code` with `unchanged` planning receipts and no Boss-question suspension or DECIDE, BRANCH or PR call, and the nested CODE and REVIEW lifecycle occurs in order exactly once [[release-24](#release-24)].
It shall inspect the one CODE-owned phase commit for direct implementation within the fixture's scope without an IR, and require that commit to record execution and passing results for all required checks [[release-24](#release-24)].
It shall run the fixture check against the exact REVIEW-approved `HEAD`, require fresh evidence for checks affected by a review fix, and require a clean worktree [[release-24](#release-24)].
The fourth, independent `/decide` case shall begin attached to tmux-play and shall fail unless its start, nested REVIEW call/return, and finish markers appear, only the requested spec-design files change, the design is committed without implementation, and the worktree is clean.
The DECIDE case shall also fail unless the nested REVIEW leaf exposes exactly the Coder and Reviewer players explicitly shared with DECIDE, creates no replacement conversation for either player id, and keeps the Boss/Captain pane focused.
After the interactive pane child shuts down, the case shall reopen that exact public id through installed `playbook run --session <id> --json` with a compatible current-tuning overlay and a natural status question, and shall fail unless the exact `{sessionId, reply}` result resumes the prior Captain conversation, records the current Captain, player, and role model, effort, and fast-mode settings including provider-default model and effort selections and a literal fast-mode boolean, repeats no lifecycle or repository effect, creates no tmux session, and leaves the worktree clean (verifying [[release-24](#release-24)]).
The fifth, hermetic global-only case shall install the packed candidate into an isolated npm global prefix with inherited npm prefix configuration neutralized, place a configured compiled thin fixture registry importing `xstate` and `@sublang/playbook/xstate-runtime` and making one real Claude player call under a real Codex Captain in a fresh git repository containing no `package.json`, lockfile, or `node_modules` at any level, and invoke the prefix's `playbook run --json` command by absolute path with `/hermetic <task>`.
It shall fail unless neither engine import resolves from the fixture before launch; the first process prints one provisioning line and creates exactly the `node_modules/xstate` and `node_modules/@sublang/playbook` links resolving into the isolated prefix; the fixture mechanically proves the player result equals the repository token before final completion; both processes return exact `{sessionId, reply}` objects whose replies ground the published terminal meaning that the exact token was returned and the request completed; a repeated fresh run creates nothing further and prints no provisioning line; and `@sublang/cligent` resolves from beneath the prefix's `@sublang/playbook` rather than from any machine-global copy (verifying [[release-24](#release-24)]).
The REVIEW, CODE, DEV, DECIDE, and hermetic cases shall fail unless their successful durable records carry the exact record, snapshot, catalog, ledger-mirror, empty-unresolved-list, and per-workflow receipt-classification matrix of [[release-24](#release-24)].
The same-id REVIEW and DECIDE status continuations shall leave that ledger unchanged, call no player, and preserve the absence of hints for the completed jobs [[release-24](#release-24)].

The sixth, installed shared-skill case shall fail unless the real Claude and Codex worker boundaries each contain their selected skill-only random token and exclude the other agent's token, each unchanged repository receipt is valid, the source paths resolve from the authored config directory, and the Captain has an explicitly empty skill selection (verifying [[release-24](#release-24)]).

The seventh, conversational case
([DR-029](../decisions/029-session-scoped-conversational-captain.md)) shall
drive one attached tmux-play session with a real Claude Captain and a
bundled deterministic fixture playbook whose middle step is a
[DR-016](../decisions/016-script-actors-and-optimize-pass.md) script actor
succeeding only when the flag file of a release gate outside the
repository exists — the engineered failure, which no preparation may repair
because only that gate writes the flag, so no agent is rigged and the
Captain's judgment is the only live variable.
It shall fail unless, in one shell session and in this order:

- a natural-language chat turn is answered as Captain prose while no
  engagement starts;
- engaging the fixture with the flag file absent reaches the fixture's
  failure, the automatic preparation that stop allows reports blocked
  instead of writing the gate's flag, and that turn's reply names the
  failed step while claiming no completion;
- after the flag file is created, the verbatim Boss turn
  `Retry and continue the iteration` drives that same engagement to its
  finished marker, with no second engagement started in its place;
- a natural status question is answered with no further lifecycle marker,
  leaving the engagement where it stood;
- after the flag file is removed and the fixture is engaged to its failure
  a second time, a switch requested in ordinary prose — carrying no slash
  command — emits the fixture's stopped marker and then the target
  playbook's started marker, in that order; and
- a dismissal requested in ordinary prose ends the engagement.

It shall further fail unless, across the whole session, the literal
`Saved you 0` never appears on the Boss surface, no turn-failure marker
appears beyond the two engineered script failures, and the fixture
repository is left clean with no ignored or untracked artifacts. The
deterministic `/decide <task>` command mapping is not this case's subject
and stays in the hermetic tier; what this case exercises is the
model-decided switch against a still-active engagement.

The recovery cases shall drive the repository's session host with a real Claude Captain and a real Codex worker over a two-step fixture in a fresh git repository, injecting one interruption per case — a worker transport failure before the second step, a judge transport failure after the first commit, a stray generated file left by a read-only check, a transport failure after preparation tools ran with the session reopened in `recover` mode, and a check that reports a decision the fixture cannot route — and shall fail unless a `recover` selection continues the interrupted step, preparing the withheld local marker where the fixture omits it, and that step completes with the first commit made once, the session's trace recording one player call started for the first step and, for the second, the interrupted exchange and the one that continues its call and no other — one alone where the judge failed — a clean worktree, and, for the stray file, `restored` evidence on its boundary, while the unroutable decision parks its call open as `failed` under `no-outcome`, the saved cause holding the reading of its last exchange and that reading's account and Boss told the statement of that reading, with no `blocked` candidate and an unspent correction budget, the trace recording exactly three player calls started for that step where that reading still had a follow-up to send, its allowance spent, and at most three otherwise (verifying [[release-24](#release-24)]).
The question-relay cases shall run the same repository host through the SDK and through `playbook run`, and shall fail unless Captain's first reply explains a long player question — its two options, the seven-day deletion, and the approval requirement — in at most 65 words without the question's jargon, a clarification addressed to Captain settles as `respond` and leaves the frames unchanged, a reopened session delivers a player-directed follow-up verbatim, the explicit choice settles as `deliver` and completes the flow, and no raw `boss-question` status reaches the record stream (verifying [[release-24](#release-24)]).

The acceptance suite shall require local adapter authentication, tmux 3.3 or newer, glow,
Expect, git, and npm. It shall not be selected by the normal `pnpm test`
configuration or by GitHub CI.
It shall stop after the first failed scenario rather than spend more model
calls, preserve the failed scenario artifacts, and report a bounded
terminal-control-stripped diagnostic snapshot outside the fixture repository.

#### release-37

When model-free fixtures exercise the real acceptance runner and Vitest processes, verification shall prove that a failed `beforeAll` hook prevents a later file from starting, every configured file runs once in deterministic installed-first order on success, both inherited npm cache spellings are replaced by one fresh shared cache while authentication roots remain unchanged, and interruption terminates the current file and a signal-ignoring owned descendant without starting another [[release-24](#release-24)].

### Conditional manual tmux UX smoke

#### release-26

When a release changes the interactive CLI presentation or layout, or changes
the declared or locked `@sublang/cligent` version, a developer shall manually
launch the packed candidate's installed `playbook` command in a fresh
repository and verify:

- pane content, titles, colors, borders, and proportions are readable at the
  normal terminal size;
- narrowing, widening, and vertically resizing the terminal preserve usable
  wrapping and do not collapse or overlap the Boss pane;
- keyboard entry, pane switching, scrolling, selection, and copy behave
  naturally with both keyboard and mouse; and
- Ctrl-C exits cleanly, restores the parent terminal, and leaves no tmux-play
  session behind.

This human presentation check is conditional under [[release-10](#release-10)] and does not replace
[[release-25](#release-25)]; the real-model functional workflows shall not be
repeated manually — interactively or through `playbook run` — merely to
duplicate the automatic gate.

#### release-36

When the recovery release gate is audited, the audit shall record the exact CLI and embedded SDK versions and their shared-store recovery and job-hint checks, verify the documented coordinated upgrade, and block publication while any supported writer remains incompatible [[release-35](#release-35)]; the bounded-format coordinated upgrade is verified through copied large-session CLI and Spex integration coverage [[release-39](#release-39)]; the first machine-identity release is audited the same way, its instructions naming the stop of every writer sharing a store and the legacy-owner recovery [[release-38](#release-38)].

### Hosted release workflow

#### release-30

Where a release candidate carries a versioned changelog and package manifest, when the hosted release-workflow verification runs, it shall fail unless:

- the release workflow starts only by dispatch, no workflow starts from a tag, and a tag that does not equal the manifest version is rejected [[release-2](#release-2)] [[release-6](#release-6)];
- the changelog follows Keep a Changelog, contains the released version's dated notes, and uses the required heading order [[release-3](#release-3)] [[release-4](#release-4)] [[release-5](#release-5)];
- preparation, the full checks and publication depend on each other in that order without conditions, every job checks out the dispatched commit, and the publishing job alone has write access, confirms the kept tarball's SHA-256, packs nothing, and creates the tag before npm and GitHub publication [[release-7](#release-7)];
- against a scripted GitHub and npm, each refused source, tag and version is rejected with nothing written, and a resumable release is admitted [[release-58](#release-58)] [[release-48](#release-48)];
- against the same services, repeated publishing steps write once, and a tag at another commit or other bytes on npm stop them [[release-59](#release-59)]; and
- publishing uses OIDC trusted publishing with provenance and public access, with no static npm token [[release-8](#release-8)] [[release-9](#release-9)].

#### release-47

When release smoke imports the candidate's new public subpath and drives managed and legacy filesystem registry fixtures through both installed front ends, the suite shall verify the exported service and complete managed-environment gate remain required alongside legacy and live acceptance [[release-46](#release-46)].

### release-49

When candidate publication and exact-version clean-prefix installation are exercised through the actual configured publisher, the system suite shall verify source/PR identity, candidate version and tag, trusted publication, intended transitive candidate acquisition, retained stable-lane restrictions and no mutation of `latest`, retaining failed and skipped publication evidence rather than claiming an unperformed install [[release-48](#release-48)].

## References

[1]: https://semver.org/spec/v2.0.0.html 'Semantic Versioning 2.0.0'
[2]: https://keepachangelog.com/en/1.1.0/ 'Keep a Changelog 1.1.0'
