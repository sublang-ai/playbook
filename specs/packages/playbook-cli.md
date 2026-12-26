<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# playbook-cli: Playbook CLI

## Intent

This package specifies the generic `playbook` launcher, local `playbook add` registration, and non-interactive `playbook run` command, their configuration and provisioning behavior, the shared session store and replay stream they publish for other hosts, and integration verification.

## External Behavior

### Command

#### playbook-cli-1

Where `@sublang/playbook` is installed, the package shall expose a `playbook` executable.
When the user invokes the interactive form of `playbook` without `--config`, `--help`, `-h`, `--list`, or `--theme-diagnostics`, the command shall resolve its top-level config (seeding it when absent per [[playbook-cli-3](#playbook-cli-3)]), compose the Captain projection of [[playbook-cli-8](#playbook-cli-8)], check credentials [[playbook-cli-12](#playbook-cli-12)] and runtimes [[playbook-cli-39](#playbook-cli-39)], and, when readiness passes, prepare and attach the gated managed tmux-play presenter ([[release-14](release.md#release-14)]) of [[playbook-cli-49](#playbook-cli-49)], consuming launcher-owned session, working-directory, provisioning, and overlay arguments rather than forwarding them.
The managed grammar shall accept only optional repeated `--with <path>`, optional repeated `--module <id>=<specifier>` under [[playbook-cli-96](#playbook-cli-96)], optional `--no-provision`, optional `--cwd <path>` on a fresh launch, and one optional `--session <id>` selector, and shall reject unknown tmux-play options rather than forwarding them across the managed durability boundary.
When the user invokes `--theme-diagnostics` without `--config`, the command shall perform the same shared-config composition and readiness gate, launch the stock tmux-play diagnostic subprocess ([[release-14](release.md#release-14)]) with the composed config and inherited streams, consume launcher-owned overlay, supplied-module, and provisioning arguments, and forward the remaining diagnostic arguments verbatim.
When the user supplies `--config <path>`, the command shall launch the stock tmux-play subprocess ([[release-14](release.md#release-14)]) with that path and inherited streams, bypass config seeding, composition, readiness, durable-session preparation, and managed attachment, reject every managed selector, overlay, or supplied module, and add no second config argument.

#### playbook-cli-105

When the user invokes `playbook add <entry.mjs> --agent <adapter> --model <name>`, the command shall resolve a local entry path relative to the invocation directory, use the established filesystem registry preparation and schema validation [[playbook-cli-46](#playbook-cli-46)], and use the entry's id, default command and exact declared role ids without constructing a runtime or making an Agent call.
The entry command shall match the Captain's explicit slash-command grammar [[playbook-captain-2](playbook-captain.md#playbook-captain-2)].
When the user requests `playbook add --help`, the command shall explain the grammar and that the two flags configure the new workflow's dedicated Captain and role bindings, without reading or writing configuration.

#### playbook-cli-106

When a new registration passes catalog validation, the command shall write its absolute entry path and declared command with an independent entry under `workflowCaptains.<id>` and a distinct new player per declared role, configure the dedicated Captain and those players with the selected adapter and model, and preserve every existing workflow, player and shared Captain setting in the primary config [[playbook-cli-3](#playbook-cli-3)].
Registration shall preserve canonical local role ids verbatim, including non-ASCII ids, while generating independent player ids that satisfy the launcher grammar [[playbook-cli-4](#playbook-cli-4)].
Where no primary configuration or former configuration is present, the command shall use the unmodified starter template as its base and publish it together with the successful registration.
Where only a former configuration exists, the command shall report its path and how to use the existing configured-launch relocation [[playbook-cli-85](#playbook-cli-85)] before registration.
Registration shall leave SDK and credential readiness to the ordinary run-time gate [[playbook-cli-40](#playbook-cli-40)].
The resulting catalog shall expose the registered command to `playbook --list` [[playbook-cli-5](#playbook-cli-5)] and `playbook run` [[playbook-cli-18](#playbook-cli-18)].

#### playbook-cli-107

When registration encounters an already registered id with the same canonical entry, effective command, role set, dedicated Captain, and role adapter and model settings, the command shall report that it is already registered and exit successfully without rewriting the config.
When an entry or argument is invalid, an id or effective command conflicts, or the config changed during registration, the command shall report the cause and exit nonzero without changing existing config bytes.
When publishing a new or updated config, the command shall make complete contents visible atomically and shall refuse to overwrite an intervening registration.

#### playbook-cli-2

When a raw-config or composed theme-diagnostic stock tmux-play subprocess exits, `playbook` shall exit with the same status code or re-raise the same signal on itself.
When `playbook` cannot spawn that stock subprocess, it shall print a diagnostic to stderr and exit with code `127`.
When managed preparation, child initialization or restoration, identity reporting, attachment, or required cleanup fails, `playbook` shall print the primary diagnostic plus any cleanup diagnostic, exit nonzero, and shall not reinterpret the failure as a stock subprocess status.
When a managed attachment completes normally or the outer client detaches while its pane child remains live, the outer command shall exit `0`; the pane child shall remain the durable session owner until its own shutdown under [[playbook-cli-49](#playbook-cli-49)].

#### playbook-cli-3

Where `playbook` is invoked without `--config`, the command shall
resolve its top-level config path as
`${SPEX_HOME:-$HOME/.spex}/config/playbook.config.yaml`, resolving that root as the
first nonempty `SPEX_HOME`, otherwise the first nonempty `HOME` joined
with `.spex`, otherwise the process home directory joined with `.spex`
([DR-043](../decisions/043-shared-spex-root-config.md); [DR-064](../decisions/064-the-config-directory-is-named-config.md)).
Where `playbook` is invoked without `--config`, `--help`, or `-h`,
when the file at the resolved path is absent, the command shall create
it from the bundled starter generic config, creating parent
directories as needed, print one stderr line naming the resolved path,
and then continue with that seeded config.
The seeded starter config shall enable CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT through their explicit public registry modules and
carry the default agent lineup defined by
[[playbook-cli-11](playbook-cli.md#playbook-cli-11)].
When the file at the resolved path is already present, the command
shall use it unchanged and shall not reseed or overwrite it.

#### playbook-cli-85

Where either front end has accepted a syntactically valid configured invocation that reaches config bootstrap — excluding help and a raw `--config` launch, and after a fresh headless invocation has obtained its required Boss input — when the resolved config path holds no file and a former location holds a regular file — the root's `playbook/playbook.config.yaml`, or, where that path holds nothing, `${XDG_CONFIG_HOME:-$HOME/.config}/playbook/playbook.config.yaml` — the command shall relocate that file to the resolved path before any read, seed, or plan work observes the resolved path's absence, preserving its exact bytes and permission mode, creating parent directories as needed, leaving no file at the former path and removing the former file's directory when that leaves it empty, and printing one stderr line naming both paths ([DR-043](../decisions/043-shared-spex-root-config.md); [DR-064](../decisions/064-the-config-directory-is-named-config.md); [[playbook-cli-86](#playbook-cli-86)]):

- the relocation shall never overwrite or be blocked by any entry already at the resolved path, and shall do nothing once every former path is absent, so a later launch neither relocates nor reports again; when the resolved path is absent but the nearest former path holding an entry holds a symlink, directory, or other unexpected filesystem type, the command shall reject before seeding or host work without following, replacing, or removing that entry;
- before canonical publication, when a primary relative skill locator under [[playbook-cli-4](#playbook-cli-4)], relative `sessions` locator under [[playbook-cli-78](#playbook-cli-78)] or path-shaped relative `playbooks.<id>.from` locator under [[playbook-cli-46](#playbook-cli-46)] would resolve to a different absolute target after the byte-preserving move, the command shall reject before seeding or host work, leave the former file's bytes and permission mode unchanged, publish no resolved-path entry, and diagnose every affected config path with its target-preserving absolute replacement; path-independent locators and relative locators whose absolute target is unchanged shall not block relocation;
- where the move crosses filesystems, an interruption shall leave the former file readable and the next launch shall use the already-published resolved path;
- the relocation shall precede the retired-`profiles` content migration [[playbook-cli-33](#playbook-cli-33)], and its notice shall stay distinct from the seed notice.

#### playbook-cli-4

Where the user authors the top-level generic config, the config shall keep tmux-play host fields at the top level and shall not wrap `playbooks`, `players`, `captain`, `layout`, `notifications`, or `theme` in a `config:` key.
The config shall declare concrete session players under one flat top-level `players` map and enabled playbooks under one top-level `playbooks` map, while retaining no top-level `profiles` map ([DR-032](../decisions/032-explicit-roles-session-players.md)).
The only accepted top-level keys shall be `captain`, `players`, `playbooks`, `workflowCaptains`, `skills`, `sessions`, `layout`, `notifications`, and `theme`; the retired `run` key shall receive the migration diagnostic of [[playbook-cli-28](#playbook-cli-28)], and every other key shall be rejected before preparation or import.
Within a `playbooks.<id>` block, `from`, `command`, and `roles` shall be launcher-owned keys and every other key shall be that playbook's option slice; `from` is the explicit registry module specifier unless the launch supplies that playbook's module under [[playbook-cli-94](#playbook-cli-94)], `command` optionally overrides the playbook's default slash command, and the `<id>` key shall be the enabled playbook's own id, matching the registry module's manifest `id` under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)].
The optional `workflowCaptains` map shall use enabled workflow ids as keys and explicit adapter and model strings as values under their corresponding agent fields.
The enabled playbook id, effective command, player id, and local role id shall not equal the reserved internal name `captain`.
A player id shall match `[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*`; dots shall remain literal characters rather than config hierarchy.
Interactive and headless host projections shall preserve that exact id under [[playbook-cli-8](#playbook-cli-8)] and shall reject a host implementation that cannot represent the segmented grammar rather than mangle it.
A local role id shall be its source role name lowercased by Unicode case mapping: nonempty, carrying no whitespace or control character, and never the reserved `captain`.
Every config role key, imported manifest role id [[playbook-1](playbook.md#playbook-1)], and stored catalog role id shall be accepted if and only if it equals its own lowercase form under that rule, which restricts neither script nor alphabet, so `coder`, `编码者`, and `作者` are accepted while `Coder` is refused.
A scalar `captain` or `players.<player-id>` value shall name an adapter shorthand such as `claude` or `codex`; a full block shall follow the host tmux-play agent-block schema and shall carry its own adapter and default model, subagent model, subagent effort, effort, fast mode, instruction, and permissions as needed ([DR-075](../decisions/075-subagent-model-is-tuning.md), [DR-076](../decisions/076-subagents-delegate-by-default.md)).
The config may carry `skills: readonly string[]` as a shared default and each Captain or player block may replace it with its own `skills` list, including `[]` to disable that default ([DR-092](../decisions/092-skills-follow-working-agents.md)).
Each list entry shall name a skill directory or `SKILL.md` file; relative paths shall resolve against the directory of the primary config or overlay that declares them before layer merging, and programmatic composition without a config path shall resolve them against the process working directory.
The launcher shall preserve normalized absolute skill locators in host and session execution projections and complete working calls, exclude them from structural identity, and capture them with each accepted turn so ordinary reopening applies current lists while uncertain retry retains the attempted lists.
The stored locators shall not copy skill content into the session bundle; the named sources must remain available when a native run stages them under the installed Cligent contract.
A Captain or player block may carry `browser:boolean` as a mutable execution capability, defaulting off; the launcher shall preserve its effective value in execution projections and complete calls, exclude it from structural identity, and capture it with the next accepted turn so uncertain retry retains the original value.
A block's `subagentModel` shall be a nonblank model string, the literal `inherit` naming the agent's own model, or `false` selecting the runtime's own order with no delegation directive, and its `subagentEffort` shall be a nonblank effort string the installed cligent loader accepts for the block's adapter and the subagent model resolved under [[playbook-cli-8](#playbook-cli-8)] ([DR-076](../decisions/076-subagents-delegate-by-default.md), [DR-127](../decisions/127-a-subagent-model-is-the-users-choice.md)).
Each `playbooks.<id>.roles.<role>` value shall be either a scalar player id or a block containing exactly `player` plus optional `model`, `subagentModel`, `subagentEffort`, `effort`, `fastMode`, and `ultracode`; each model, subagent-model, subagent-effort, or effort override shall be a nonempty concrete string — `inherit` naming the agent's own model as a subagent model — or boolean `false` selecting `provider-default`, each `fastMode` override shall be a boolean whose `false` is a literal request rather than a provider-default selection, omission of any override shall inherit the top-level player default, and adapter, instruction, permissions, workspace, and tool settings shall be forbidden in a role binding.
Every binding shall resolve each model and effort field from its own override or the player default into an explicit concrete-value or provider-default selection and shall carry the effective fast mode, Ultracode, subagent model, and subagent effort when its override or the player default supplies one, so each call carries its current complete tuning request; a provider-default primary model leaves native selection to the adapter, including Claude continuation behavior under [[playbook-captain-10](playbook-captain.md#playbook-captain-10)].
Every enabled playbook's `roles` map shall cover its manifest `requiredRoleIds` under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] exactly, and no role shall bind by matching names, ancestry, or an inferred fallback.
The roles in each manifest `concurrentRoleSets` member under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] shall bind to pairwise-distinct player ids.
An unreferenced top-level player shall remain valid but shall enter neither the host roster nor readiness checks.
The launcher shall validate and normalize those agent blocks and the presentation fields through the installed cligent tmux-play config loader before preparing or importing a registry, so both front ends consume the same adapter, effort, permission, layout, notification, and theme semantics.
The launcher shall reject any unrecognized adapter without substitution or session conversion ([DR-120](../decisions/120-playbook-installs-the-agent-sdks.md)).
Whenever a Captain, player, or role supplies `fastMode`, a `subagentModel` string, or `subagentEffort`, the launcher shall delegate capability validation of that literal `true` or `false`, that model string, or that effort string to the installed cligent contract before registry preparation, import, readiness, or host work and shall maintain no adapter support list of its own ([DR-027](../decisions/027-runtime-compatibility-from-cligent.md)).
A config that still carries a top-level `profiles` map or an agent-block
`profile` key shall be migrated in place on the next launch, with the
pre-migration file kept beside it as a `.bak`
([[playbook-cli-33](playbook-cli.md#playbook-cli-33)]).

#### playbook-cli-5

When the user invokes `playbook --list`, the command shall print each
configured playbook's id, effective command, and intent, and shall not
launch tmux-play.
The effective command shall be the `playbooks.<id>` block's `command`
override when present and the registry entry's default command
otherwise.

#### playbook-cli-6

When the user invokes `playbook` with `--help` or `-h`, the command shall print its own help text to stdout, exit with status `0`, and shall not seed config, compose, run readiness checks, prepare a managed session, or launch a stock tmux-play subprocess.
The help text shall include the resolved top-level config path, the auth or CLI setup pointers for known adapters, and a recipe showing how to retune top-level `captain` and `players` blocks while binding each playbook role explicitly.
The help text shall distinguish fresh managed `playbook [--cwd <path>] [--with <path>...] [--module <id>=<specifier>...] [--no-provision]`, selected managed `playbook --session <id> [--with <path>...] [--module <id>=<specifier>...] [--no-provision]`, raw `playbook --config <path> [tmux-play arguments...]`, and composed `playbook --theme-diagnostics [diagnostic arguments...]` forms.
The help text shall state that only the fresh managed form accepts `--cwd`, that a selected form retains its stored working directory and accepts overlays only as opening current-config inputs, that `--module <id>=<specifier>` supplies a playbook's module ahead of its `from` under [[playbook-cli-96](#playbook-cli-96)], and that `playbook --session <id>` and `playbook run --session <id> [reply]` reopen one logical Captain session through [[playbook-cli-49](#playbook-cli-49)].
When a credential failure [[playbook-cli-12](#playbook-cli-12)] or runtime failure [[playbook-cli-40](#playbook-cli-40)] blocks a composed launch, the command shall print the same help content to stderr, additionally name every failing adapter id, exit nonzero with a status distinct from `127`, and shall not prepare a managed session or launch a stock tmux-play subprocess.

#### playbook-cli-49

When a managed interactive invocation has no selector, the outer front end shall generate a fresh public logical-session UUID, resolve an optional `--cwd` to a normalized absolute working directory or otherwise use its current working directory, resolve shared config plus opening overlays under [[playbook-cli-22](#playbook-cli-22)], and prepare a presenter whose Boss input gate remains closed.
Where a settled logical Captain session exists, when the user invokes `playbook --session <id>`, the outer front end shall reject `--cwd`, provisionally read the record only to select its stored members and working directory, resolve compatible current config plus opening overlays and supplied modules under [[playbook-cli-22](#playbook-cli-22)] without preparing or importing a registry, and prepare a presenter for the same public id; that provisional read shall confer no lease or mutation authority.
The managed pane child shall acquire the exclusive writer lease under its own process identity and authoritatively reread the absent fresh target or selected settled record; before any registry import, it shall validate the public id, working directory, structural projection, current execution projection, and required replay/context boundary [[session-storage-4](session-storage.md#session-storage-4)] [[session-storage-9](session-storage.md#session-storage-9)]; it shall prepare the complete retained catalog before importing any member; and it shall validate every imported manifest identity and registry-owned runtime option before restoration completes, model work, turn-zero publication, or Boss-input readiness under [[playbook-cli-23](#playbook-cli-23)].
After those authoritative compatibility checks and under that same child-owned lease, a logical-session mismatch or lost lease ownership shall fail before shell initialization or restoration and before readiness.
The child launch descriptor shall be one owner-only, singly linked regular file at the exact managed work-directory basename; the child shall open it without following links, validate its exact public identity and nonoverlapping managed-control and durable-store topology through that opened inode, consume that same inode once before registry import or host work, and reject every path, owner, mode, link, identity, or replacement mismatch failure-atomically.
The descriptor shall carry the managed launch context's required `workDirOwnedByLauncher` boolean unchanged to the direct child runner, without deriving authority from a filesystem marker whose private format belongs to Cligent; that runner shall corroborate the public authority before recursive cleanup under [[release-14](release.md#release-14)].
For a fresh target, the child shall initialize the shared shell of [[playbook-cli-20](#playbook-cli-20)], ask the store to publish its complete turn-zero settled record and transfer any predecessor in the one guarded initialization of [[playbook-cli-53](#playbook-cli-53)], then install the resulting target map exactly once through [[playbook-captain-46](playbook-captain.md#playbook-captain-46)] before reporting readiness.
For a selected target, the child shall restore that shell and the stored working directory while applying the compatible current tuning selected by [[playbook-cli-22](#playbook-cli-22)], then install the selected record's retention map exactly once through [[playbook-captain-46](playbook-captain.md#playbook-captain-46)] before reporting readiness.
The managed presenter shall report a prepared launch only after child initialization or restoration and input-handler installation complete with the Boss input gate still closed, and the outer front end shall verify the returned public id, drain exactly one matching `playbook: session <id>` stderr line, and only then begin attachment and open Boss input.
For a fresh target, after accepting matching child readiness, the outer front end shall require the returned work directory to equal the private path embedded for that child, atomically claim the fixed readiness-witness path there, and persist the exact session-id witness before reporting that operational line, while the child shall atomically claim the same absent path before retracting an unused empty target at shutdown.
Where the child abandonment claim wins, the outer front end shall cancel the prepared launch without an operational line or attachment; where the outer readiness claim wins, coordination-directory cleanup, client detachment, and later child shutdown shall preserve the settled session record.
A descriptor, identity, authoritative-read, initialization, or restoration failure before successful reporting shall withhold a completed operational report, attachment, and Boss input; cancel the prepared child when one exists; await its shutdown and lease cleanup; and preserve the primary failure while reporting any secondary cleanup failure.
A signal or failure after the operational line has drained but before native-client hand-off may leave that one valid line visible for the durably initialized session, but shall abort attachment, join the child, open no Boss input, and retire the lease without deleting or corrupting the settled record.
While a managed interactive launch has not transferred native-client ownership, the outer front end shall retain SIGHUP, SIGINT, and SIGTERM handlers, record the first signal, abort the prepared attachment through its activation signal, await managed child shutdown, acknowledgement, Boss-pane exit, and coordination cleanup, and only then remove its handlers and re-raise that exact signal.
When the prepared attachment synchronously invokes its native-client hand-off callback, the outer front end shall remove those handlers and mark ownership transferred before the inherited-terminal tmux client starts, after which it shall neither request managed cancellation nor re-raise a signal handled by the native client or session.
The pane child, not the attached outer client, shall retain exclusive ownership across turns and client detachments until child shutdown or an explicit durable hand-off.
Before every submitted nonempty Boss turn, the child shall durably mark the record uncertain; only one matching nonempty reply, one accepted `turn_finished` terminal, one safe shell snapshot, and successful atomic settlement may open that turn's reply gate under [[playbook-cli-23](#playbook-cli-23)].
Except for a stopped recovery durably settled under [[recovery-20](recovery.md#recovery-20)], a `turn_aborted` terminal, absent or mismatched terminal or reply, host or snapshot failure, or settlement failure before that fence shall withhold the reply, leave the complete record uncertain once write-ahead returned, and shut down the child after joining active work and releasing its lease.
Where an accepted `turn_finished` turn reaches durable settlement but ordered reply release or a later shutdown step fails, the child shall preserve the complete settled record, shut down, and shall not rewrite the session to uncertain; presentation may already have begun according to the ordered observer dispatch boundary.
A signal observed by the lease-owning child before settlement shall abort active work and preserve uncertainty unless shared recovery settlement succeeds [[recovery-20](recovery.md#recovery-20)]; a signal racing noncancellable settlement may leave the record settled; either case shall withhold the interrupted reply, join child work, retire the lease, and re-raise that signal as specified by [[playbook-cli-23](#playbook-cli-23)].
The managed interactive command shall reject `--continue`, uncertain-session recovery flags, a selected `--cwd`, a session selector combined with raw `--config`, `--list`, or theme diagnostics, and repeated or otherwise combined selectors before config resolution, lease acquisition, import, or host work, and it shall never create a second logical session merely because presentation changed.
The durable session shall impose no age, turn-count, completed-root-count, or model-change limit while provider continuation and stored compatibility remain valid.

### Non-interactive run

#### playbook-cli-18

When the user invokes `playbook run [input]` without a continuation selector, the command shall create one logical session over the same configured compiled Captain, catalog, nested engagement stack, and players as interactive `playbook` ([[playbook-cli-20](#playbook-cli-20)]).
When a fresh headless input explicitly names a registered command whose workflow declares a dedicated Captain under `workflowCaptains`, the command shall open a session with that dedicated Captain for all control calls and result assessments, and shall check readiness only for that Captain and the selected workflow's bound players.
The dedicated session shall retain the configured catalog and bindings so an explicitly called nested workflow can use its existing players.
When the selected root reaches a successful terminal with exactly one printable text output that passes the Captain reply validation, the headless reply shall preserve that text as a standalone line if the Captain's reply did not already do so.
When an adapter reports a provider error in a dedicated headless run, the command shall surface its reported cause on stderr independently of the closing reply.
The scope and agent identities shall persist in the session projection; reopening shall use the scoped Captain with the existing compatibility and tuning rules.
When an invocation has no such selection, it shall retain the shared Captain behavior.
The command shall accept exactly zero or one positional value: a present value is the exact Boss text, while zero values reads stdin completely as UTF-8 text and submits that verbatim stream as one Boss turn.
The command shall use whitespace only to reject empty input and shall never trim or otherwise rewrite accepted argv or stdin text.
The command shall drain omitted positional input from stdin before config preparation, registry import, credential readiness, or SDK readiness, so a producer such as `spex scaffold --update` cannot deadlock behind a full pipe.
The argument list shall support a `--` end-of-options terminator, after which a single flag-shaped value is Boss text; more than one positional, an empty input, an unknown option, or a retired run-only option shall print a diagnostic and exit `1` with no stdout.
After one settled Boss turn, plain stdout shall contain exactly the one non-empty Boss-visible `captain_reply` plus one line feed, while statuses and diagnostics use stderr and telemetry topics use stderr only under `--verbose`.
With `--json`, stdout shall instead contain exactly one object with keys `sessionId` and `reply`, followed by one line feed; it shall expose no outcome envelope, hidden control result, player output, telemetry payload, or internal Captain or playbook identifier.
Config, preparation, import, and host-construction failures shall print a `playbook run:` diagnostic and exit `1`; readiness shall print its complete prefixed credential and SDK report per [[playbook-cli-40](#playbook-cli-40)] and exit `1`.
A started-turn, reply-cardinality, snapshot, settled-record, or lease-release failure before presentation shall keep stdout empty, print a diagnostic, and exit `2`; presentation shall be one awaited buffered write only after the settled record is durable and the exclusive lease is durably retired, and a write failure shall be diagnosed with exit `2` without retrying the reply.
`playbook run --help` and `playbook run -h` shall print the resolved config path and current grammar to stdout, exit `0`, and shall not read stdin, seed or read config, prepare or import a registry, run readiness, or create a host.

#### playbook-cli-44

Where REVIEW is enabled with explicit `coder` and `reviewer` role bindings, when the user invokes `playbook run "/review <request>"`, the shared Captain shall run REVIEW as a root engagement and print Captain's grounded reply without requiring CODE or DECIDE to be active.

#### playbook-cli-19

Where `playbook run` resolves Captain, players, and role bindings, it shall use the same normalized top-level `captain`, top-level `players`, and `playbooks.<id>.roles` blocks as interactive `playbook`, including every effective per-call override ([[playbook-cli-4](#playbook-cli-4)]).
The command shall reject the retired `--player`, `--captain`, `--option`, `--cwd`, `--last`, and raw `--config` surfaces with a diagnostic directing the user to the shared config or a `--with` overlay.
A single positional value such as `resume` or `mod://registry` shall remain ordinary Boss text; the former `resume <id>` and `<from> [task]` forms have no special parsing and fail only when they supply more than one positional.

#### playbook-cli-36

Where either front end prepares a configured filesystem registry, the shared launch path shall distinguish a managed bundle from a legacy module before importing the registry:

| Module | Preparation |
| --- | --- |
| Entry identified by its compiler marker or owned environment footprint, including a missing-manifest fault | Use the shared service to validate the selected runtime and entry, honoring `--no-provision`, refusing changed or missing recorded targets pending compiler revalidation, and returning structured notices or failures [[artifact-environment-5](artifact-environment.md#artifact-environment-5)], [[artifact-environment-6](artifact-environment.md#artifact-environment-6)], [[artifact-environment-8](artifact-environment.md#artifact-environment-8)]. |
| Genuinely historical filesystem module with no managed marker or environment footprint | Probe its engine imports and create missing `node_modules/xstate` and `node_modules/@sublang/playbook` links beside that module from the host's own tree; preserve resolved project dependencies, refuse broken declarations and occupied foreign paths, and replace only recognized dangling provisioned links ([DR-024](../decisions/024-runtime-engine-provisioning.md)). |

The front end shall print one prefixed line naming created links, print none for a no-op, and report preparation failure once with exit `1` before registry import or any Agent call.
`--no-provision` shall disable environment mutations while preserving named missing or stale-link diagnostics.

#### playbook-cli-22

Where a complete logical Captain session has been persisted ([[playbook-cli-23](#playbook-cli-23)]), when the user invokes `playbook run --continue [reply]`, the command shall select the newest valid durable record whose stored normalized absolute working directory equals the normalized invoking working directory and submit the exact argument or verbatim UTF-8 stdin text as its next Boss turn; where no such record exists but discovery passed over a session of that directory, it shall refuse before host work with `the sessions saved for <cwd> cannot be continued: begin a new one, or name another with --session <id>`, naming the invoking working directory; where neither exists, it shall select the globally newest valid record and print one stderr notice that no same-directory Captain session exists for the invoking working directory, naming the selected session id and stored working directory ([DR-041](../decisions/041-working-directory-aware-continuation.md)).
When the user invokes `playbook run --session <id> [reply]`, the command shall select that logical session explicitly without applying the working-directory preference or fallback notice; `--session` and `--continue` shall be mutually exclusive.
Discovery shall skip history-only records, a session saved by an earlier Playbook among them [[session-storage-30](session-storage.md#session-storage-30)], and sessions in an earlier storage format [[session-persistence-5](session-persistence.md#session-persistence-5)]; explicit selection of an earlier format shall refuse before execution, naming `playbook sessions upgrade` for schema 7 and 8 [[playbook-cli-92](#playbook-cli-92)].
Ordinary continuation shall restore the complete Captain shell through [[playbook-cli-20](#playbook-cli-20)], keep its stored normalized absolute working directory, enabled catalog, and structural projection authoritative, and resolve the current shared config plus any invocation overlays and supplied modules [[playbook-cli-94](#playbook-cli-94)] before the next call.
After restoration and before retry marking, ordinary turn marking, or Boss work, the command shall install exactly once the selected record's `retainedGenerations` map through [[playbook-captain-46](playbook-captain.md#playbook-captain-46)], interpreting an absent member as an empty map.
Before launcher validation, registry preparation or import, readiness, or host normalization, the command shall project that current config to the stored playbook ids, Captain, and players referenced by the stored catalog; take each stored playbook's module from its supplied module, else its current `from`, else its stored canonical module, where the module so taken — the supplied one, else a present `from` — must equal the stored module and a present `from` beside a supplied module is checked for form only ([DR-083](../decisions/083-module-locations-supplied-at-launch.md)); require every retained manifest, effective command, runtime option, required role, concurrent role set under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)], exact role-to-player id, adapter, instruction, and permission to match; and perform no work for additional current playbooks or their additional players.
When a retained playbook no longer matches its recorded manifest identity, the refusal shall name the playbook and tell Boss to finish the job with the original version and definitions before upgrading or start a new job.
The command shall use current normalized model, effort, optional fast mode, optional Ultracode, optional subagent model, and optional subagent effort for the stored identities; settings rejection shall fail without fresh fallback, while missing or definitively rejected continuity follows the shared hint/reset contract [[session-storage-6](session-storage.md#session-storage-6)] [[session-storage-8](session-storage.md#session-storage-8)].
`--json`, `--verbose`, the one-input grammar, output-channel rules, and readiness gate shall apply as on a new turn.
An uncertain record shall never be continued automatically.
Before registry preparation or import, shell restoration or hint consumption, continuation shall validate the shared replay/context boundary and path compatibility [[session-storage-4](session-storage.md#session-storage-4)] [[session-storage-9](session-storage.md#session-storage-9)].
The command shall exit `1` before host or agent work and print `playbook run --session <id> --retry-uncertain`, explaining that retry restores and reports without running work; it shall also print `playbook run --session <id> --discard-uncertain` only when the shared discard predicate of [[recovery-18](recovery.md#recovery-18)] allows the attempt, explaining that discard abandons the attempted turn, and otherwise explain why discard is unavailable.
Both recovery flags shall require one explicit `--session <id>`, be mutually exclusive, reject positional input, and never read stdin.
Retry shall restore and report the interrupted attempt under [[recovery-27](recovery.md#recovery-27)], reusing its exact input and attempted settings only for admission and history, replacing the attempt id durably before reporting, and applying no current config or overlays; it shall run no work until a later explicit Boss choice.
Discard shall run no config, preparation, import, readiness, host, or agent work and shall reject an attempt the shared discard predicate of [[recovery-18](recovery.md#recovery-18)] does not allow; otherwise it shall restore the exact prior settled boundary, and because discard presents no turn it shall also reject the inert `--json`, `--verbose`, and `--no-provision` flags.
The retired `resume <session-id>`, `--last`, and runtime-only snapshot formats shall not select a shared Captain session.
An explicitly selected session in an earlier storage format, a schema 7 or 8 root or a schema 2–6 record, shall receive no inferred conversion and shall reject before registry construction or work as unsupported [[session-persistence-5](session-persistence.md#session-persistence-5)].
Where implicit `--continue` skips any such session, it shall print one stderr line with their count, saying that they cannot be continued and that `--session <id>` states why for one, whether or not it finds a session to continue; an earlier root without a well-formed summary, other malformed or unsafe records and unknown schemas remain fail-closed.

#### playbook-cli-28

Where the shared config at the resolved top-level path carries the retired top-level `run` key, when either front end resolves the config, the command shall reject it before preparation, import, readiness, or host creation.
The diagnostic shall name the removed `run` key and direct the user to the shared top-level `captain`, top-level `players`, and `playbooks.<id>.roles` blocks.
The command shall never silently ignore the retired defaults, because doing so could bind a different Captain or player lineup after a major-version upgrade.

### Runtime readiness report

#### playbook-cli-40

When a runtime check fails [[playbook-cli-39](#playbook-cli-39)], either front end shall block launch before agent work and give one stderr report covering all applicable cases ([DR-120](../decisions/120-playbook-installs-the-agent-sdks.md)):

| Case | Report |
| --- | --- |
| Refused runtime | Name the adapter and print Cligent's `diagnostic` unchanged for each refusal. Preserve the action specified by `repair.guidance`, including ordered commands, the owning host and path, manual instructions or a reason no install is appropriate. Never invent an SDK installation command or run a repair. |
| Rejected probe | Identify the adapter and probe error without inferring a missing SDK. |
| Concurrent credential failure | Include the independent credential result [[playbook-cli-12](#playbook-cli-12)]. |
| Running Playbook identified as the host to repair | Add its exact package name and version and the invocation to repeat after repair. |
| Ephemeral npm exec | After all prerequisites, show a fresh invocation pinned to the running Playbook version. Include each distinct required peer SDK absent from Playbook's own dependencies [[release-12](release.md#release-12)] at its verdict's `repair.spec`, including peers already available in the original tree. |
| Any printed re-run | Label it as a step after repair. Preserve the original arguments with shell quoting. Append consumed headless stdin verbatim as one quoted positional argument behind one effective `--` terminator [[playbook-cli-18](#playbook-cli-18)]. |
| Interactive or headless failure | Preserve interactive help and failure status [[playbook-cli-6](#playbook-cli-6)] or the headless error prefix, argument exit status and empty stdout [[playbook-cli-18](#playbook-cli-18)]. |

### Config overlays

#### playbook-cli-25

Where the user invokes either shared front end without a raw `--config`, when the invocation carries one or more `--with <path>` flags, the command shall
load each file as a YAML fragment in the top-level generic-config
format ([[playbook-cli-4](#playbook-cli-4)]), merge the fragments over the resolved —
and, when absent, freshly seeded ([[playbook-cli-3](#playbook-cli-3)]) — top-level
config in argument order, and use the merged config for composition,
headless execution, `--list`, and the readiness gate.
Merging shall be recursive for maps and replacement for every other
value (scalars, sequences, and `null`), so a later fragment or the
fragment side of any non-map collision wins.
`--with` and its value are launcher-owned: the command shall consume them and shall not forward them to tmux-play or submit them as Boss input.
An overlaid launch shall leave the global config file unchanged.
A `--with` flag combined with `--config`, a missing or unreadable
fragment, an unparseable fragment, or a fragment that is not a YAML map
shall print a diagnostic and exit `1` without launching tmux-play.

### Supplied modules

#### playbook-cli-94

Where either front end or an embedding host launches without a raw `--config`, when the launch supplies module locations — the shared loader's `modules` option, a read-only record from playbook id to module specifier, or the CLI's `--module` flags under [[playbook-cli-96](#playbook-cli-96)] — the launcher shall take each enabled playbook's registry module from its supplied module ahead of that playbook's `from`, an ordinary reopen selecting and checking that module under [[playbook-cli-22](#playbook-cli-22)], and writing no supplied module into the primary config or any overlay ([DR-083](../decisions/083-module-locations-supplied-at-launch.md)):

- a supplied module shall be a canonical trimmed nonblank specifier: an absolute filesystem path becomes its file URL and a file URL or bare or custom package specifier is kept unchanged, while any other value, a relative filesystem path included, shall be refused before registry preparation or import;
- a supplied module naming no key of the current config's merged `playbooks` map shall be refused, naming that id, before registry preparation or import, while on an ordinary reopen one naming a current playbook the stored catalog does not hold shall be skipped;
- a present but malformed `from` shall still be refused when a module is supplied;
- a supplied module shall pass through the same preparation hook, single import, registry checks, and stored canonical prepared `from` as a configured one [[playbook-cli-46](#playbook-cli-46)].

#### playbook-cli-96

Where the user invokes either shared front end without a raw `--config`, when the invocation carries one or more `--module <id>=<specifier>` or `--module=<id>=<specifier>` flags, the command shall consume each flag and its value — never forwarding it to tmux-play or submitting it as Boss input — and supply each value, split at its first `=`, as that id's module under [[playbook-cli-94](#playbook-cli-94)], with a relative filesystem specifier resolved against the invocation's working directory:

- fresh `playbook`, `playbook --session`, `playbook --list`, `playbook --theme-diagnostics`, and fresh and continuing `playbook run` shall accept the flag;
- a flag without a value, a value without `=`, a value with an empty id or specifier, or one naming an id an earlier `--module` gave shall print a diagnostic and exit `1` before registry preparation or import;
- a `--module` with uncertain-turn recovery shall print a diagnostic and exit `1` before registry preparation or import.

### Resolution

#### playbook-cli-7

Where `playbook` is installed globally, when the command starts, it shall resolve cligent's `tmux-play` CLI from `@sublang/playbook`'s own dependency tree without requiring a top-level executable on `PATH`, and `package.json` shall declare the Node `>=20.6.0` compatibility floor required by that resolution.

### Composition

#### playbook-cli-8

Where `playbook` composes the runtime config
([[playbook-cli-1](playbook-cli.md#playbook-cli-1)]), the command shall
normalize the top-level `playbooks` map into a
tmux-play config whose `captain.from` is
`@sublang/playbook/playbook-captain` and whose
`captain.options.playbooks` holds one normalized entry per enabled
playbook.
The command shall also set `captain.options.captainAdapter` to the resolved
captain agent's adapter, which the shell cannot otherwise read from the
tmux-play Captain context and needs to decide whether an explicit empty tool
allowlist can be enforced
([DR-013](../decisions/013-routing-only-captain-control.md) A1).
`TuningSelection` shall be exactly `{ kind: 'value'; value: string } | { kind: 'provider-default' }` and shall map without loss to cligent's public complete-call setting selection.
Each normalized `captain.options.playbooks.<id>` entry shall carry the canonical prepared `from`, normalized effective `command`, exact `roles: Readonly<Record<roleId, { playerId: string; model: TuningSelection; effort: TuningSelection; fastMode?: boolean; ultracode?: boolean; subagentModel?: string; subagentEffort?: string }>>`, and an `options` slice built from every non-launcher key of the block; `from`, `command`, and `roles` shall not appear in the option slice.
`PermissionPolicy` shall be the exact normalized cligent shape `{ mode?: 'auto' | 'bypass'; fileWrite?: 'allow' | 'ask' | 'deny'; shellExecute?: 'allow' | 'ask' | 'deny'; networkAccess?: 'allow' | 'ask' | 'deny'; writablePaths?: readonly string[] }`.
The launcher shall also set `captain.options.sessionAgents` to exactly `{ captain: SessionAgent; players: Readonly<Record<playerId, SessionAgent>> }`, where `SessionAgent` is the normalized top-level default `{ adapter: string; model: TuningSelection; effort: TuningSelection; fastMode?: boolean; ultracode?: boolean; subagentModel?: string; subagentEffort?: string; browser?: boolean; skills?: readonly string[]; instruction?: string; permissions?: PermissionPolicy }`, `players` contains exactly referenced ids, a provider-default subagent-model or subagent-effort selection resolves to absence, and each role's independently resolved model, effort, fast mode, Ultracode, subagent model, and subagent effort remain in its own binding; the shell uses the agent envelope plus that binding to form cligent's atomic complete-call settings for player calls under [[playbook-captain-10](playbook-captain.md#playbook-captain-10)], Captain calls under [[playbook-captain-31](playbook-captain.md#playbook-captain-31)], and durable envelopes under [[playbook-captain-41](playbook-captain.md#playbook-captain-41)].
When normalizing a Captain, player, or role binding after applying its overrides to the player, the launcher shall carry a named or `inherit` subagent model unchanged, resolve an omitted subagent model to absence on every adapter where no subagent effort is in effect, select `inherit` for an omitted subagent model beside an effective subagent effort where the installed cligent's public subagent-model capability reports the agent's adapter supported and otherwise pass that effort alone, and resolve a `false` subagent model to absence whatever subagent effort is in effect, without rewriting the config ([DR-127](../decisions/127-a-subagent-model-is-the-users-choice.md)).
The command shall resolve a scalar `captain` or `players.<player-id>` value as an adapter shorthand and shall normalize a full block as a self-contained tmux-play agent block through the installed cligent loader ([DR-021](../decisions/021-inline-agent-settings.md)).
Before composing, the command shall reject — with a path-named
diagnostic naming the offending key and the inline replacement, and
without launching — a top-level `profiles` map or any `captain` /
`players.<player-id>` block carrying a `profile` key that survives the
[[playbook-cli-33](#playbook-cli-33)] migration, such as one introduced by a `--with`
overlay, because a scalar that formerly named a profile now reads as an
adapter shorthand and would otherwise fail far downstream as an unknown
adapter.

#### playbook-cli-9

Where `playbook` composes the runtime config, the command shall generate the top-level tmux-play roster as the ordered union of player ids referenced by enabled playbook role bindings, with one host player per exact id and no entry for an unreferenced player.
Roles naming the same player id shall use that one host player and share its conversation within each root job [[playbook-captain-26](playbook-captain.md#playbook-captain-26)], while distinct ids shall remain separate even when their agent blocks are equal.
The command shall import each enabled playbook's module to read
its registry entry manifest
([[playbook-captain-5](playbook-captain.md#playbook-captain-5)]) and, before launching
tmux-play, shall reject — with a diagnostic and without launching — an
enabled playbook with neither a supplied module under [[playbook-cli-94](#playbook-cli-94)] nor `from`, a failed import, a module exposing no valid registry
entry, a `playbooks.<id>` config key that does not equal the imported
manifest's `id`, two playbooks sharing an `id`, two playbooks
resolving to the same effective command, an enabled playbook id or effective
command equal to the reserved internal name `captain`, an artifact schema other than exactly `4`, a missing or malformed exact plain-data `runtimeProfile`, disagreement between the advertised artifact schema and either a shared-factory profile's safe-integer `{ artifactSchema, runtimeAbi }` compatibility declaration or a bespoke profile's safe-integer `artifactSchema`, a player id or local role id `captain`, two manifest role names that collide after canonical lowercase derivation, or `captain` in
a manifest's `requiredRoleIds`, `concurrentRoleSets`, top-level `players`, or `playbooks.<id>.roles` map —
`captain` is reserved for the tmux-play host Captain, and the
diagnostic shall name whether the reserved collision is an internal playbook
name or player/role identity — a manifest `requiredRoleIds`
entry that is missing from the exact role-binding map, a malformed concurrent role set, a role binding naming an unknown player, an extra configured role, or two roles in one concurrent role set bound to the same player id.
An enabled playbook whose manifest requires no roles shall carry the exact empty `roles: {}` map and contribute no player to the referenced roster; the launcher shall not invent a visible role or fallback player for it.
At runtime `init` the Playbook Captain shell re-validates only the loading checks it shares with [[playbook-captain-16](playbook-captain.md#playbook-captain-16)] and the registry-schema checks under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] — missing `from`, failed import, invalid entry, an absent or non-`4` artifact-schema advertisement, a missing or malformed exact plain-data `runtimeProfile`, disagreement between the artifact-schema advertisement and runtime profile, key / manifest-`id` mismatch, duplicate id, duplicate effective command, and the reserved playbook id and effective command.
The roster-resolution, reserved-role, exact-binding, and concurrent-player checks above
are launcher-owned
([DR-009](../decisions/009-generic-playbook-cli-and-registry.md) §3);
the shell relies on that validation and treats any residual
`setVisiblePlayers` rejection as an internal or composition error
([[playbook-captain-22](playbook-captain.md#playbook-captain-22)]) rather than
re-validating the roster itself.

#### playbook-cli-10

Where `playbook` composes the runtime config, the command shall set the composed tmux-play `layout.initialVisible` from the first enabled playbook with any bound players, using that playbook's distinct player ids in role order, and shall own that field even when the user config sets other `layout` fields; a catalog whose playbooks are all exactly roleless shall retain an empty host-neutral visible set without inventing a player.
The command shall carry through the user config's tmux-play `layout`
window size and column-weight fields, including cligent's
`singlePlayerColumnWeights` and `multiPlayerColumnWeights`, which are
session-level per visible-column shape rather than per playbook.
The command shall likewise carry the user config's top-level tmux-play
`notifications` and `theme` fields, when present, through cligent's normalization into the composed
config, so the seeded notification defaults
([[playbook-cli-11](#playbook-cli-11)]) reach the host.
A raw tmux-play config launched through `--config` retains direct
access to `layout.initialVisible`
([[playbook-cli-1](playbook-cli.md#playbook-cli-1)]).

### Seeding and readiness

#### playbook-cli-11

Where `playbook` seeds the starter generic config
([[playbook-cli-3](playbook-cli.md#playbook-cli-3)]), the bundled starter
config shall enable CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT with their `playbooks.<id>.from` values set to the matching public registry modules.
With them all enabled, launching and answering a chat shall need no `git` program ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).
The starter shall define players `dev.coder`, `dev.reviewer`, `dev.analyst`, and `inspect.inspector`; CODE shall bind `coder` to `dev.coder`, REVIEW and DECIDE shall bind `coder` to `dev.coder` and `reviewer` to `dev.reviewer`, DEV shall bind `analyst` to `dev.analyst` ([DR-044](../decisions/044-dev-planning-workflow.md)), and BRANCH and PR shall each bind `coder` to that same `dev.coder` with no player added, so the Coder that reads the issue and names the branch makes the commits and then describes them in the pull request ([DR-050](../decisions/050-pull-request-delivery.md)). INSPECT shall bind `inspector` to the separate `inspect.inspector` player, preserving inspection conversation isolation from implementation ([DR-077](../decisions/077-portable-assets-and-inspection.md)).
The seeded lineup shall be chosen when the
file is written from the adapters the credential check of
[[playbook-cli-12](playbook-cli.md#playbook-cli-12)] already sees, by this fixed
order: `claude`, then `codex` ([DR-096](../decisions/096-a-second-adapter-reviews.md), [DR-105](../decisions/105-runtime-owned-seed-and-delegation.md)):

- the template shall carry no model IDs, and every seeded agent shall take its primary model from Cligent's `defaultAgentModels` for that adapter, the user's environment and home settings, reading no other member of that result; an empty result shall leave the model unpinned;
- no seeded agent shall carry `subagentModel` or `subagentEffort` ([DR-127](../decisions/127-a-subagent-model-is-the-users-choice.md));
- the first ready adapter in that order supplies every seeded agent, except
  that where both listed adapters are ready, `dev.reviewer` alone takes the
  second row;
- every seeded agent shall take reasoning effort `medium`, except that
  `dev.reviewer`, where it takes the second row beside the first, shall take
  `high`;
- where no listed adapter is ready, the first row shall be seeded and the
  command shall print one stderr line stating that no adapter probed ready and
  which lineup was written;
- the runtime-availability probe of
  [[playbook-cli-39](playbook-cli.md#playbook-cli-39)] shall take no part in
  this selection, so writing the file stays synchronous and depends on no
  installed runtime.
The starter's setup guidance shall distinguish the Claude and Codex SDKs installed by Playbook [[release-12](release.md#release-12)] from the credentials users supply [[playbook-cli-12](#playbook-cli-12)] and direct runtime failures to the launcher's repair report [[playbook-cli-40](#playbook-cli-40)].
The starter config shall carry no `profiles` map: Captain settings shall be inline under top-level `captain`, player settings shall be inline under top-level `players`, and each playbook shall contain only explicit role bindings ([DR-032](../decisions/032-explicit-roles-session-players.md)).
Every seeded agent — the Captain and the four players — shall set
`permissions.mode: auto`, so each runs in cligent's profile-scoped
protected auto mode (claude maps `auto` to `permissionMode: auto`,
codex to on-request + auto_review) without routine in-session approval
prompts.
Every seeded agent on `codex` shall additionally
carry `permissions.writablePaths: ['.git']` so it can write git metadata under
that adapter's sandbox; `claude` needs no such grant under its auto mode.
The starter config shall set top-level
`notifications: { player_finished: bell, turn_finished: desktop }`;
these `adapter` / `model` / `effort` values are defaults and
remain user-tunable in place per
[[playbook-cli-6](playbook-cli.md#playbook-cli-6)].

#### playbook-cli-12

Where either shared front end runs the readiness gate
([[playbook-cli-1](playbook-cli.md#playbook-cli-1)],
[[playbook-cli-6](playbook-cli.md#playbook-cli-6)]), the command shall collect
the declared `adapter` values from the normalized launch plan — the
`captain.adapter` and every referenced player's `adapter` — and treat
each adapter with a known credential predicate as credentialed when any of its environment forms is set or its
sign-in folder exists, reading no form's value
([DR-097](../decisions/097-readiness-reads-each-agents-token-forms.md)):

| Adapter | Environment forms | Folder |
| --- | --- | --- |
| `claude` | `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN` | `$HOME/.claude/` |
| `codex` | `OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN` | `$HOME/.codex/` |

When any declared adapter with a known credential predicate lacks credentials, the command shall block the launch per
[[playbook-cli-6](playbook-cli.md#playbook-cli-6)].
For every distinct adapter value other than `claude` or `codex`, the
command shall emit one stderr warning and shall exclude that adapter
from the blocking credential result only.
Playbook registry entries shall not define adapter or credential
readiness predicates; readiness remains launcher-owned
([DR-027](../decisions/027-runtime-compatibility-from-cligent.md) §2).

#### playbook-cli-39

Where either front end runs readiness, the command shall call the running installation's `getAgentRuntimeReadiness` [[release-14](release.md#release-14)] once per distinct adapter in the normalized Captain and referenced player set [[playbook-cli-12](#playbook-cli-12)], regardless of the credential result ([DR-027](../decisions/027-runtime-compatibility-from-cligent.md)).
It shall use the returned verdicts for every required runtime without a second probe, a local version comparison or an adapter-to-SDK table.

| Probe result | Runtime gate |
| --- | --- |
| `satisfied`, `untested` or `unknown` | Admit the runtime, including a usable version above the tested target or one whose version is unreadable. |
| `missing` or `unsupported` | Block launch and report only the refused runtimes. An installed runtime can be `missing` if unusable. |
| Probe rejects | Block on the adapter whose readiness could not be established. |

The command shall collect all runtime and credential failures before reporting them [[playbook-cli-40](#playbook-cli-40)].
Interactive launch shall check the composed config before preparing a managed session or launching the diagnostic subprocess, with raw `--config` bypassing the launcher gate [[playbook-cli-1](#playbook-cli-1)].
For a new Captain turn, `playbook run` shall check after config validation and complete catalog preparation and import but before host construction [[playbook-cli-20](#playbook-cli-20)].

#### playbook-cli-100

The package shall expose `@sublang/playbook/seed-config` as a public, semver-stable subpath backed by committed `.js` and `.d.ts` artifacts listed in `files` and mapped under `exports['./seed-config']` (`types` and `default`), with exactly the JavaScript named export `seedConfigText` and no default export, backed by a self-contained declaration that imports nothing and assigns it this exact signature ([DR-096](../decisions/096-a-second-adapter-reviews.md)):

```ts
export interface SeedConfigOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly modelEnv?: NodeJS.ProcessEnv;
  readonly modelHome?: string | { readonly codexHome: string };
}
export interface SeedConfigText {
  readonly text: string;
  readonly anyReady: boolean;
}
export declare function seedConfigText(options?: SeedConfigOptions): SeedConfigText;
```

- `text` is exactly the starter text `playbook` seeds [[playbook-cli-11](#playbook-cli-11)] under that environment and home, from the same implementation;
- `anyReady` is false exactly where no listed adapter is ready and the none-ready notice would print;
- `env` defaults to `process.env` and `homeDir` to that environment's `HOME`, otherwise the process home directory;
- the call is synchronous and writes nothing; model selection uses `modelEnv ?? env` and the explicit `modelHome` (a local user home or a host-approved Codex home), defaulting to `homeDir` only when `modelEnv` is omitted.

### Non-interactive Run Host

#### playbook-cli-20

Where `playbook run` executes ([[playbook-cli-18](#playbook-cli-18)]), the command shall construct the exact `createPlaybookCaptainShell` ([[playbook-captain-17](playbook-captain.md#playbook-captain-17)]) over the normalized catalog and host it through cligent's `createTmuxPlayRuntime` core without constructing a tmux presenter or a separate `PlaybookPorts` implementation.
The execution-only projection shall be detached and JSON-safe and shall retain the normalized Captain, referenced players, explicit role bindings, and complete catalog identity — id, canonical prepared `from`, artifact schema, manifest command, effective command, intent, required roles, concurrent role sets under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)], and configured options — while excluding layout, notifications, theme, and every function or live handle.
After the selected configured-option and working-directory compatibility checks succeed under the current logical-session lease, the headless host shall first require that lease's session id to equal the selected logical id; a mismatched lease shall reject before shell construction ([[playbook-cli-23](#playbook-cli-23)]).
The shell shall receive each catalog entry's effective command explicitly, so neither front end can silently re-read a changed registry default after planning.
The host shall give the shell the session record's working directory, which every run receives [[playbook-captain-5](playbook-captain.md#playbook-captain-5)] whatever directory the host process stands in.
The command and host shall need no `git` program and no repository in that directory, so that only a playbook's own steps can need them ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).
The host shall use the normalized Captain config and one `{ id, ...agent }` entry per referenced player, the same adapter imports and working directory as the launch plan, and the shell's ordinary role binding, player continuation, Captain, nested-call, status, telemetry, and presentation boundaries.
Both the application SDK and CLI shall use that shared host for complete, plain-language question replies [[captain-playbook-5](captain-playbook.md#captain-playbook-5)], clarification without consuming a pending question [[captain-playbook-4](captain-playbook.md#captain-playbook-4)], automatic preparation [[recovery-14](recovery.md#recovery-14)] and saved-step recovery [[recovery-18](recovery.md#recovery-18)].
The command shall observe only host records, including shell lifecycle status [[playbook-captain-3](playbook-captain.md#playbook-captain-3)] and delivery telemetry [[playbook-captain-6](playbook-captain.md#playbook-captain-6)]: it shall buffer `captain_reply`, send `captain_status` to stderr, send only telemetry topic names to stderr under `--verbose`, and never write player or Captain events directly to stdout.
The command shall submit exactly one Boss turn, require exactly one non-empty matching reply after it settles, and export the complete shell snapshot ([[playbook-captain-41](playbook-captain.md#playbook-captain-41)]) before durable hand-off or stdout presentation.
For a new session, the public logical `sessionId` shall be a fresh UUID distinct from every internal Captain and playbook runtime UUID; a restored session shall retain its existing public id.
Headless driving and stdout presentation shall be separate operations so a persistence layer can durably hand off the snapshot before releasing the buffered reply.
Where a restored snapshot is supplied by a continuation layer, the core host's one `captain.init(session)` call shall dispatch to `shell.restore(session, snapshot)` instead of `shell.init(session)` ([[playbook-captain-42](playbook-captain.md#playbook-captain-42)]), because a shell must be fresh when restored.
Host setup or initialization failure shall exit `1`; once the Boss turn starts, turn, reply, snapshot, persistence, safe failure-disposal, and output failures shall exit `2`.
After a successful durable hand-off, the one-turn process shall not invoke semantic host or shell disposal, because the stored logical session remains continuable; process exit owns only ephemeral transport teardown.
The normal CLI entry shall allow stdout and stderr to drain before process exit, and a backpressured buffered reply shall not report success before the stream's drain boundary.

#### playbook-cli-119

When restoring a Captain session, the shared CLI and SDK host shall check the complete shell snapshot before admitting a Boss turn or reporting an interruption ([DR-114](../decisions/114-a-call-continues-until-its-step-has-an-outcome.md)):

1. Recover any interrupted position [[recovery-27](recovery.md#recovery-27)] and attach only eligible hints [[session-storage-6](session-storage.md#session-storage-6)].
2. Supply the detached, validated source [[playbook-captain-41](playbook-captain.md#playbook-captain-41)] to shell restore [[playbook-captain-42](playbook-captain.md#playbook-captain-42)] and keep it fixed as the expected snapshot.
3. Require the immediate shell export [[playbook-captain-41](playbook-captain.md#playbook-captain-41)] to equal that value by strict deep equality. A missing export or any difference shall fail initialization before any provider call, with `playbook run` exiting `1` [[playbook-cli-20](#playbook-cli-20)].

#### playbook-cli-23

The lifecycle below uses the shared manifest envelope and token-free recovery projection [[session-storage-2](session-storage.md#session-storage-2)] [[session-storage-7](session-storage.md#session-storage-7)] ([DR-049](../decisions/049-portable-session-contract.md)).

Before every new, continued, or explicitly retried headless Boss turn, the command shall atomically persist an uncertain write-ahead record under the resolved sessions directory of [[playbook-cli-78](#playbook-cli-78)]; after a nonempty turn settles, it shall atomically replace that marker with the complete settled logical Captain session and durably retire the exclusive lease before releasing buffered stdout under [[playbook-cli-18](#playbook-cli-18)].
Before a fresh managed interactive session created through [[playbook-cli-49](#playbook-cli-49)] accepts Boss input, its lease-owning pane child shall atomically persist the complete settled turn-zero record under the same store contract.
Before each submitted nonempty managed interactive turn, that child shall atomically replace the settled record with the same uncertain marker; only its matching terminal `turn_finished`, one matching nonempty reply, safe shell snapshot, and successful atomic settled replacement shall release the reply, and the child shall retain its exclusive lease across turns and outer-client detachments until shutdown or durable hand-off.
The managed pane child shall own the lease and host lifetime; the presenter shall dispose the runtime before lifecycle shutdown releases the lease, and a host-construction rollback or runtime-disposal failure that cannot prove host retirement shall leave the canonical lease quarantined until process death rather than admit another writer.
Each store-owned filename shall be the canonical lowercase `<session-id>.json`; the embedded id shall equal that filename, the managed sessions directory shall be a real non-symlink directory with mode `0700`, and every record shall be a regular non-symlink file with mode `0600`.
The canonical record shall use exactly the shared manifest fields and state variants [[session-storage-2](session-storage.md#session-storage-2)]; the recovery relationships below apply to its settled and uncertain variants, with the replay checkpoint published before the manifest [[session-storage-4](session-storage.md#session-storage-4)].
Ordinary selection shall perform no inferred executable migration of a session in an earlier storage format [[session-persistence-5](session-persistence.md#session-persistence-5)], which converts only by the explicit command [[session-storage-10](session-storage.md#session-storage-10)], nor of one saved by an earlier Playbook, which remains readable as history [[session-storage-30](session-storage.md#session-storage-30)].
A session opened for a dedicated workflow Captain under [[playbook-cli-18](#playbook-cli-18)] shall carry its scoped workflow id in both projections and shall require that workflow to appear in the catalog.
The structural projection shall be schema version `1` and shall retain exactly the normalized Captain and referenced-player adapter, instruction, and permission envelopes plus the complete catalog while omitting only model, effort, fast mode, Ultracode, subagent model, and subagent effort; the last-applied and attempted execution projections shall be schema version `2` and shall retain those same envelopes with every model and effort represented explicitly as a tagged concrete value or `provider-default` selection and each effective fast mode, Ultracode, subagent model, and subagent effort retained as an optional own boolean or string whose absence is the canonical provider default ([DR-075](../decisions/075-subagent-model-is-tuning.md), [DR-076](../decisions/076-subagents-delegate-by-default.md)).
Each projection's catalog entry shall retain exactly `id`, canonical prepared `from`, registry-authored `manifestCommand`, effective `command`, `intent`, artifact schema `4` under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)], required roles, concurrent role sets, exact role bindings, and the configured-only plain-JSON launcher option slice, and each execution role binding shall add its own complete tagged model and effort selections plus optional effective fast mode, Ultracode, subagent model, and subagent effort to the structural player id.
The projection player roster shall equal the ordered distinct union of player ids referenced by catalog role bindings, including no unreferenced configured player and permitting an empty roster only when every enabled playbook is roleless.
An uncertain record's common snapshot shall be the complete pre-turn baseline.
Its exact `uncertain` member shall contain `baseUpdatedAt`, `input`, `attemptId`, `markedAt`, and `attemptedExecutionProjection`, carrying the prior settled `updatedAt`, exact input, UUID attempt id, marker timestamp equal to the root `updatedAt`, and exact execution settings about to be used, and may additionally carry the accepted `attachments` and the `progress` journal of [[recovery-18](recovery.md#recovery-18)].
A fresh headless turn-zero record shall use the initialized execution projection as its last-applied baseline, and its first uncertain marker shall use that same projection as the attempted projection; a continued marker shall retain the prior last-applied projection while recording the newly resolved current projection as attempted.
Retry shall preserve the baseline, input, prior-boundary identity, progress and byte-exact attempted execution projection while replacing the attempt id and advancing the marker time; settlement shall promote that attempted projection to `lastAppliedExecutionProjection` in the same replacement as its shell snapshot and retention updates [[playbook-cli-51](#playbook-cli-51)], and shall be the only way besides discard that a turn ends.
Creation time shall remain fixed for the logical session; every forward marker, retry, and settlement update time shall be strictly newer than its predecessor even when the wall clock is equal or moves backward.
Where the shared discard predicate of [[recovery-18](recovery.md#recovery-18)] allows the attempt, explicit discard shall restore that prior boundary and shall restore the exact prior settled `updatedAt` and recovery fields while checkpointing the retained replay history; an attempt the predicate does not allow shall reject discard without mutation.
A failure or shutdown after guarded fresh initialization but before the first headless marker or the managed readiness-claim boundary of [[playbook-cli-49](#playbook-cli-49)] may delete only that launch's byte-exact empty turn-zero record after safe host cleanup while the launch still owns it; a changed, nonempty, or ambiguously owned target shall remain durable.
The shell snapshot shall include the Captain runtime and durable conversation, player ledger with the fixed roster and only the active job's token selections, recovery journal, issued internal UUIDs and counters, every active engagement frame with its exact role bindings and runtime snapshot, pending nested-call identity, pending Boss questions, and last settlement evidence as applicable ([[playbook-captain-41](playbook-captain.md#playbook-captain-41)]); its portable form shall omit provider continuation tokens [[session-storage-7](session-storage.md#session-storage-7)].
The store shall detach and strictly validate every record and projection before registry preparation, import, host normalization, readiness, or model work, reject unknown or missing fields and noncanonical stored module or agent values, and require each execution projection to reproduce the structural projection exactly after erasing only model, effort, fast mode, Ultracode, subagent model, and subagent effort.
It shall validate the snapshot through the public shell validator, require its Captain and player fixed envelopes and exact roster to match the structural projection, and require every active frame to name a stored catalog member with the exact stored role-to-player bindings; registry-owned option validation and normalization shall remain with shell initialization or restoration rather than comparing a normalized frame option value with the raw launcher slice.
The stored execution projections shall thereby retain the normalized Captain, referenced players, explicit role bindings, and complete catalog identity required by [[playbook-cli-20](#playbook-cli-20)], including the registry-authored default command, while separating live structural compatibility and an uncertain attempt's exact settings from model, effort, fast-mode, subagent-model, and subagent-effort tuning that ordinary continuation may refresh.
Persistence shall use an unpredictable same-directory `0600` exclusive temporary regular file, sync its contents, publish every fresh session's empty or transferred turn-zero settled record as the final target step of guarded initialization with an atomic no-replace operation, replace every later same-session state transition by atomic rename, and sync the containing directory as required for the platform contract; a fresh UUID shall never overwrite an existing record.
A failed headless write-ahead call before its durability operation returns shall keep stdout empty, dispose the host safely, print a setup diagnostic, and exit `1`.
Once a headless write-ahead call returns, an abort or failure shall first attempt the shared recovery settlement [[recovery-20](recovery.md#recovery-20)]; absent that settlement, every abort, signal, turn, capture, or settlement failure before atomic replacement shall leave the marker uncertain.
Either outcome shall keep stdout empty, dispose safely, and exit `2`; a successful settlement and lease retirement shall release the buffered reply without semantic disposal.
Where headless host construction rollback or failure disposal cannot prove host retirement, the command shall report the primary and cleanup failures, retain its canonical writer lease until process death, keep stdout empty, and preserve the setup-versus-started-turn exit class rather than admit another writer.
Where the complete settled replacement has been atomically renamed but syncing the containing directory reports failure, the command shall withhold the reply and report failure but shall not overwrite that complete visible replacement with the earlier uncertain marker.
A later process shall accept whichever complete pre-settlement or post-settlement record the filesystem retained across the durability failure; it shall never accept partial bytes or infer the boundary from the failed command's diagnostic.
Where a managed interactive before-turn write fails, the child shall withhold the reply and shut down after joining active work and retiring its lease; the record may remain at its prior settled value or a complete uncertain value according to the store's atomic durability boundary, but it shall never expose partial bytes.
Except for shared stopped-recovery settlement [[recovery-20](recovery.md#recovery-20)], once a managed interactive before-turn write returns, `turn_aborted`, missing or mismatched terminal or reply evidence, host failure, unsafe snapshot, or settlement failure before atomic replacement shall leave the record uncertain, withhold the reply, and shut down after joining active work and retiring the lease.
Where an accepted interactive `turn_finished` reaches a successful settled replacement but ordered reply release or later cleanup fails, the record shall remain settled and shutdown shall not rewrite it to uncertain; presentation may already have begun according to ordered observer dispatch.
Every logical session shall have at most one cooperative writer.
The store shall acquire an exclusive, complete, nonempty, private per-session lease before the authoritative record read and shall verify the owner token before every record mutation and immediately before model work.
A live, foreign-machine, unverifiable, permission-unknown, malformed, or non-private lease shall fail closed before host or agent work.
The owner's `hostname` field shall carry this machine's identity [[playbook-cli-97](#playbook-cli-97)]; a reader shall take exactly that tagged form as an identity, an untagged value as a legacy host name, and a value that begins like the tag but fails its exact form as unverifiable, and shall name a tagged value as a machine identity, never as a host name ([DR-087](../decisions/087-leases-name-the-machine.md)).
A lease may be reclaimed only when its recorded owner is this machine — a tagged identity equal to the current one, or a legacy host name equal to the current `os.hostname()` — and probing its PID definitively returns `ESRCH`; age alone shall never make a lease stale.
Normal release and stale reclaim shall both atomically rename the canonical lease directory to a permanent, nonempty, token-specific retired path and sync the sessions directory.
Retired paths are never reused or removed: two reclaimers that observed old token O therefore target the same occupied retired-O path, so an arbitrarily delayed reader cannot move, delete, or replace successor N.
Lease publication shall use a fully synced private staging directory with a synced `0600` owner record, atomic no-replace rename, and post-publication token verification.
SIGINT, SIGTERM, and SIGHUP observed by the lease-owning headless process or pane child before settlement shall abort active work and preserve the already-written uncertain record unless shared recovery settlement succeeds [[recovery-20](recovery.md#recovery-20)]; a signal arriving during noncancellable atomic settlement may leave the record settled.
The lease-owning process shall in either case join active child work, retire its lease, withhold the interrupted reply, and then re-raise the signal.
A signal received by the non-owning outer interactive client before native-client hand-off shall abort the prepared attachment and await child retirement before re-raising, while a signal received after that hand-off shall not retire the pane child's lease.
SIGKILL may leave the uncertain record and canonical lease for the same-machine dead-PID recovery rule.
Where [[playbook-cli-22](#playbook-cli-22)] explicitly selects a record, the command shall reject an unsafe id, missing or malformed record, unsupported schema, invalid stored projection, incompatible current projection of a stored structural member, or unrestorable shell snapshot ([[playbook-captain-42](playbook-captain.md#playbook-captain-42)]) with exit `1` before a Boss turn.
`--continue` shall validate every canonically named record before partitioning candidates, skip the exact nonresumable set of [[playbook-cli-22](#playbook-cli-22)], fail closed on any other malformed or unsafe record, a canonical record carrying a legacy artifact schema, or an unknown schema rather than silently falling back past corruption, and select within the same-working-directory pool or, when that pool is empty and no skipped record has that directory, the global pool by canonical `updatedAt` with a deterministic session-id tie-break; the global fallback shall emit the notice of [[playbook-cli-22](#playbook-cli-22)].
Ordinary continuation shall read current user config and explicit opening overlays, preserve the stored working directory and catalog, project to its stored playbooks and referenced players before validation or side effects, require every retained structural member to remain exact, and apply current model, effort, optional fast mode, optional Ultracode, optional subagent model, and optional subagent effort to stored identities on the next call; uncertain retry shall instead use the attempt's exact stored projection.

#### playbook-cli-51

At each Captain-session settlement, the store shall apply zero or more unique per-root retention updates in the same record replacement as the settled shell snapshot: retain replaces that enabled root's prior generation as one unit, clear removes it, and roots without an update remain unchanged.
Both front ends shall pass the snapshot and retention-update array from the shell's single `exportSettlement()` result ([[playbook-captain-44](playbook-captain.md#playbook-captain-44)]) unchanged to that one store settlement, so later host, shell, runtime, lease, or process disposal cannot change the settlement or clear a retained generation.
Each retained generation shall contain exactly one nonempty root-to-leaf frame stack of the shell's frame shape ([[playbook-captain-41](playbook-captain.md#playbook-captain-41)]), with each frame carrying its playbook and engagement identities, depth, options, role bindings, and active quiescent runtime snapshot exported under [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)]; the root shall match the map key, every frame shall name the stored catalog and required role set, every parent suspended-call descriptor shall exactly match its child edge, and the leaf shall be parked without a suspended child.
A retained generation may additionally carry a nonblank `rootStateDescription`, whose absence means that no root-state description was retained.
The store shall project any in-memory `playerResumeTokens` out of the generation's portable form [[session-storage-7](session-storage.md#session-storage-7)].
The store shall reject final, nonquiescent, malformed, cyclic, duplicate-session, unknown-playbook, or dangling generations before persistence and shall never retain a final-state snapshot.
A proposed fresh turn-zero boundary shall begin with an empty retention map; guarded predecessor transfer under [[playbook-cli-53](#playbook-cli-53)] may make its first published record nonempty, uncertain marking and retry shall preserve the complete prior map, discard shall restore it byte-exactly, successful settlement shall replace or clear only the named roots, and process, lease, host, or runtime disposal shall not clear it.
A canonical record may omit `retainedGenerations`; the store shall interpret absence as an empty map for explicit selection, latest-session selection, ordinary continuation, and retention updates while preserving the absent member through uncertain marking, retry, and exact discard.

#### playbook-cli-53

Where a lease owns an absent target id and has validated its proposed fresh settled turn-zero Captain-session boundary with an empty retention map under [[playbook-cli-51](#playbook-cli-51)], when the store selects its cross-session predecessor, the store shall choose, among the records the embedding host admits [[session-storage-28](session-storage.md#session-storage-28)], the newest other settled compatible one with the same normalized working directory by canonical `updatedAt` and the deterministic session-id tie-break of [[playbook-cli-23](#playbook-cli-23)]; uncertain candidates and different-directory records shall be ineligible, while discovery shall leave intact and skip each nonresumable, one saved by an earlier Playbook among them [[session-storage-30](session-storage.md#session-storage-30)], malformed, unsafe, or unknown-schema canonical record without blocking the fresh target.
Each front end shall report every malformed, unsafe or unknown-schema record skipped by fresh discovery once with its exact session id and path, validation reason, and an archive-or-remove remedy, and shall say nothing of a nonresumable one.
A fully validated nonresumable record shall contribute its authenticated session id, presented state, working directory, and update time only to predecessor ordering; a settled or history-only same-working-directory record shall decline adoption when it is the newest boundary, while an older or different-directory record shall not prevent adoption from a newer resumable predecessor.
A malformed, unsafe, unknown-schema, or otherwise unvalidatable store-owned record shall leave its working directory and predecessor order unproved, so initial discovery or an authoritative rescan shall publish the intentional empty target strictly after every valid settled same-working-directory predecessor boundary it can observe without falling through to older retained work.
The store shall select that predecessor before inspecting its optional retention map, so no predecessor or an absent or empty map publishes the proposed empty target without falling through to an older nonempty record, advancing that target after the selected predecessor when one exists.
The initial scan shall only nominate the predecessor; the store shall acquire that candidate's exclusive lease, authoritatively reread it, and rescan while that lease is held before publishing the target.
A candidate that disappeared or was superseded by another newest valid boundary during guarded initialization shall be declined, publish the proposed empty target strictly after every boundary observed, and neither retry nor fall through.
An initially nominated candidate proved to have a live lease shall likewise publish the proposed empty target and yield no transfer without falling through or blocking launch; foreign-host, permission-unknown, malformed, or otherwise unprovable ownership of that candidate shall fail closed with the target absent.
Before a nonempty transfer, the store shall hold the absent target's lease, authoritatively read the predecessor, rescan the candidates, require the selected boundary and target absence to remain exact, and verify both owner tokens immediately before each mutation.
The store shall validate the whole predecessor retention map of [[playbook-cli-51](#playbook-cli-51)] before mutation: every root id shall name the target catalog of [[playbook-cli-23](#playbook-cli-23)]; that root's canonical registry module identity, manifest command, raw options, required-role id sequence, and concurrent-role topology shall equal the predecessor exactly; and every retained frame's playbook shall exist with the same artifact schema in the target catalog.
Target Captain and player envelopes, model, effort, fast-mode, subagent-model, and subagent-effort selections, player identities, descendant raw options, role-to-player bindings, effective commands, and intents shall not participate in that generation-envelope comparison.
An exact generation-envelope mismatch shall decline adoption, leave the predecessor byte-exact, and publish the proposed empty target strictly after it without falling through or blocking launch.
A successful exchange shall move the complete detached retention map into the target's first record and clear only the complete source map; it shall transfer no compatible subset and shall change neither record's projections, snapshot or lifecycle state nor any generation frame or unrelated member except `updatedAt`.
The exchange shall move only the generations' portable work [[session-storage-7](session-storage.md#session-storage-7)]; neither Captain nor player provider hints shall cross the logical-session boundary [[session-storage-6](session-storage.md#session-storage-6)] ([DR-119](../decisions/119-player-conversations-belong-to-the-root-call.md)).
After a successful exchange, while it still holds the source lease, the store shall rebind only proven-valid hints for the source Captain and any jobs still live or retained in the source to the exact new source checkpoint, pruning hints for jobs that survive only in the target [[session-storage-6](session-storage.md#session-storage-6)].
Both publications shall use the store's canonical record format [[session-storage-2](session-storage.md#session-storage-2)], source clear shall advance its prior timestamp, and target install shall advance strictly after both its proposed timestamp and the source clear so the new owner is the next deterministic predecessor under [[playbook-cli-23](#playbook-cli-23)].
Malformed input, ambiguous ownership, target change before source publication, or write failure before either source or target publication may have occurred shall leave the predecessor unchanged and the target absent or preserve an intervening target byte-exact.
If the source-clear write reports failure after publication may have occurred, the store shall stop without restoring the source or installing the target.
After the source clear returns successfully, where the target-install write fails while definitively unpublished, the store shall reverify both owner tokens immediately before attempting to restore the exact pre-exchange source record.
The store shall report that transfer as failed whether the guarded source restoration succeeds or fails, and shall leave the target absent or preserve an intervening no-replace collision byte-exact.
Once target publication may have occurred, the store shall not compensate.
The guarded exchange shall publish the source clear before the target install, hold both leases through its final checks, and report success only after the target install and both post-write owner checks, so no failure boundary leaves the same generation transferable from both records.

#### playbook-cli-55

For a fresh `playbook run` target, after constructing the shared Captain shell, the command shall ask the store to publish its settled turn-zero record and transfer any predecessor in the one guarded initialization of [[playbook-cli-53](#playbook-cli-53)], then install the resulting target map exactly once through [[playbook-captain-46](playbook-captain.md#playbook-captain-46)] before its first uncertain marker or Boss and model work.
Across selected and uncertain-retry headless launches under [[playbook-cli-22](#playbook-cli-22)], managed launches under [[playbook-cli-49](#playbook-cli-49)], and fresh headless launches above, both front ends shall preserve the exact Boss text for the shared Captain and shall add no lexical resumption router ahead of its validated arbitration: a live engagement's action wins, explicit valid fresh-start intent wins over an installed offer, and a bare continuation request with an advertised generation selects its `resume` action ([[captain-playbook-23](captain-playbook.md#captain-playbook-23)] and [[playbook-captain-47](playbook-captain.md#playbook-captain-47)]).
A definitively live, disappeared, or superseded predecessor or deterministic generation-envelope mismatch shall install an empty map and continue fresh without retrying or falling through, and a cleanup-safe retained-runtime construction rejection shall omit only its affected offer under [[playbook-captain-46](playbook-captain.md#playbook-captain-46)] without blocking either front end.
If guarded initialization, transfer, structural installation, or cleanup fails otherwise, the front end shall perform no Boss work, the managed child shall expose no readiness, and both shall preserve the target absence or complete settled target and transfer ownership outcome already established by [[playbook-cli-53](#playbook-cli-53)].
After safe host cleanup, a headless launch shall retract its own byte-exact empty turn-zero target when a later pre-marker failure aborts launch; a managed launch shall retract directly when child initialization fails before readiness can be published and shall otherwise retract only by winning the child-shutdown claim before the accepted-readiness witness of [[playbook-cli-49](#playbook-cli-49)]; either front end shall preserve a changed, nonempty, or ambiguously owned target.

#### playbook-cli-26

Where the `playbook` launcher handles `--with`
([[playbook-cli-25](playbook-cli.md#playbook-cli-25)]), the command shall parse
and remove each `--with <path>` pair from the argument vector before
any arguments are forwarded to tmux-play, resolve each path against the
process working directory, and apply the fragments to the parsed
top-level config with a merge that recurses only into plain maps on
both sides, replaces every other collision with the fragment's value,
and never mutates the parsed global config or the fragment objects.
Where either front end normalizes an overlaid inline agent block ([[playbook-cli-19](#playbook-cli-19)]), the shared launch path shall validate its adapter-scoped `effort`, any present literal `fastMode`, `subagentModel`, or `subagentEffort`, and every other agent field through the installed cligent loader before registry preparation or import.
The path shall normalize the deprecated `reasoningEffort` alias to `effort` only in its isolated projection and shall leave the primary config and overlays byte-identical; specifying both keys shall be rejected as a conflict.
The normalized model, effort, fast mode, Ultracode, subagent model, and subagent effort shall reach both interactive and headless execution projections unchanged and may refresh from current config on an ordinary reopen; normalized instruction and permissions shall also reach both projections unchanged but shall remain structurally equal to the saved session; an uncertain retry shall retain every attempted setting exactly per [[playbook-cli-23](#playbook-cli-23)].

#### playbook-cli-29

Where either front end creates a session or ordinarily reopens a settled session, the command shall use the same resolved or injected user-config path, primary-relative registry canonicalization, seeding, migration, opening overlays, and installed-cligent normalization ([[playbook-cli-3](#playbook-cli-3)], [[playbook-cli-46](#playbook-cli-46)]).
A missing file shall be seeded from the same starter rather than treated as an empty direct-run default set.
A surviving top-level `run` block shall fail closed through [[playbook-cli-28](#playbook-cli-28)] and shall never be used to derive a second lineup.

#### playbook-cli-37

Where the shared launch path prepares a genuinely historical configured filesystem module without a managed marker or environment footprint ([[playbook-cli-36](#playbook-cli-36)]), it shall first probe resolution of `xstate` and `@sublang/playbook/xstate-runtime` with the module's canonical file path as parent via `module.createRequire(<module path>).resolve(...)`, and shall skip provisioning entirely when both resolve.
A bare package or custom `playbooks.<id>.from` specifier shall be neither probed nor provisioned.
For each specifier that does not resolve, the command shall create the
missing `<module dir>/node_modules/` entry — `xstate`, or
`@sublang/playbook` under a created `@sublang/` scope directory — as a
symbolic link through direct `node:fs` symlink calls, pointing at the
running host's own installed package root for that name resolved from
the host's module scope; it shall never shell out to `npm link` and
shall never install from the registry
([DR-024](../decisions/024-runtime-engine-provisioning.md) §2).
Before creating links the command shall apply the
[[playbook-cli-36](playbook-cli.md#playbook-cli-36)] guard order: a
`package.json` at or above the module's directory declaring
`@sublang/playbook` in its `dependencies`, `devDependencies`,
`peerDependencies`, or `optionalDependencies` refuses provisioning with
an instructive diagnostic and exit `1`; an existing dangling symlink at
a link path is replaced; an existing non-symlink entry refuses with a
diagnostic naming the occupied path and exit `1`.
The command shall validate every link destination before creating any
link, so an occupied-path refusal leaves the module directory
unmutated.
The one provisioning stderr line shall name each created link path and
its target; a run that creates no link shall print no provisioning
line.
The provisioning core shall return structured created-link notices and throw structured failures without a CLI prefix, and each front end shall add exactly its own `playbook:` or `playbook run:` prefix while preserving the same guard behavior.
Both front ends shall accept injected host package roots so tests can drive provisioning against synthetic trees.

#### playbook-cli-33

Where `playbook` resolves its top-level config for a launch and that
file still carries a top-level `profiles` map or an agent-block
`profile` key, the command shall migrate it in place before composing
([DR-021](../decisions/021-inline-agent-settings.md) §3):
replace each agent value that named a profile with that profile's
settings, merge a `profile`-bearing block over its named profile with
the block's own fields winning, remove the `profiles` map, and continue
the launch with the migrated config.
The command shall write the pre-migration text to `<config>.bak`, or to
the first free `<config>.bak.<n>` when that path exists, before
rewriting the config, so no prior backup is lost.
The rewrite shall preserve the user's comments by editing the YAML
document rather than re-serializing a parsed value, shall carry the
file's leading comment block — its SPDX header and overview — past the
removed `profiles` section, and shall prepend a note recording the
migration and naming the backup.
Where a `profile` key names no entry the `profiles` map defines, the
command shall migrate nothing: it shall exit non-zero with a diagnostic
naming the config path and the unresolvable reference, and shall leave
the config and any backup untouched, so the user has one file to fix
rather than a rewritten config missing that agent's settings.
The command shall print one stderr line naming the config path and the
backup path on a successful migration, and shall exit non-zero with a
diagnostic naming the config path when the migration otherwise fails.
A migrated config shall present nothing to migrate on the next launch.
Where any `playbooks.<id>.players` block remains, the command shall reject it before profile migration with a major-version diagnostic requiring explicit top-level player ids and `playbooks.<id>.roles`; it shall not choose session-sharing semantics by rewriting that block.

### Machine identity

#### playbook-cli-97

When a session lease needs this machine's identity, the host shall read one tagged value `machine-id:v1:<lowercase UUID>` from the private regular file `machine-id` under `${XDG_STATE_HOME:-~/.local/state}/playbook/` on macOS, Linux and native Windows, shared by every store and Spex home the user runs on the machine ([DR-087](../decisions/087-leases-name-the-machine.md), [DR-098](../decisions/098-native-windows-private-storage.md), [DR-100](../decisions/100-windows-private-storage-admits-read-grants.md)):

- the directory is created `0700` when absent; the directory and the file qualify only as current-user-owned, non-symlink entries, the file a single-link regular file; excess permissions on a qualifying entry are tightened in place to `0700` and `0600` through the verified tighten-only rule of the session store [[session-storage-1](session-storage.md#session-storage-1)], on native Windows the entries qualify by the store's Windows private-entry admission instead of being tightened [[session-storage-26](session-storage.md#session-storage-26)], and a wrong owner, link, special file, absent owner access, or failed repair makes the identity unavailable;
- an absent file is published once: a complete value is written to a private same-directory temporary file, synced, and linked to `machine-id`, so publication is exclusive and the file never holds a partial value; a creator whose link finds the file present discards its value and reads the winner's; a read that finds no usable value retries within a bound and then fails;
- an existing file that is unreadable or holds anything but one tagged value is never replaced or repaired in content: the identity is unavailable;
- while the identity is unavailable, every operation that would publish an owner refuses before host or agent work, naming the file and the reason, and no writer publishes `os.hostname()` in its place;
- the value is read once per process and reused, and a refusal is not kept: a store's next lease reads the file again;
- session cleanup shall preserve the `playbook/` directory and its machine identity file.

#### playbook-cli-98

Where the package publishes the shared session store, `@sublang/playbook/machine-identity` shall have exactly the JavaScript named exports `MACHINE_IDENTITY_TAG_PREFIX`, `isMachineIdentity`, `machineIdentityPath`, and `resolveMachineIdentity` with no default export, backed by a self-contained declaration that imports nothing and assigns them these exact signatures:

```ts
export declare const MACHINE_IDENTITY_TAG_PREFIX: 'machine-id:v1:';
export declare function isMachineIdentity(value: unknown): value is string;
export declare function machineIdentityPath(env?: NodeJS.ProcessEnv, home?: string): string;
export interface ResolveMachineIdentityOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}
export declare function resolveMachineIdentity(options?: ResolveMachineIdentityOptions): Promise<string>;
```

- `isMachineIdentity` accepts exactly the tagged form of [[playbook-cli-97](#playbook-cli-97)];
- `machineIdentityPath` names the file [[playbook-cli-97](#playbook-cli-97)] resolves for the given environment and home;
- `resolveMachineIdentity` reads, publishes, or refuses under [[playbook-cli-97](#playbook-cli-97)], rejecting with an error whose `code` is `PLAYBOOK_MACHINE_IDENTITY_UNAVAILABLE` and whose message names the file and the reason;
- the standalone CLI and the session store obtain the identity through this one implementation, and a host that embeds the store obtains it through the same facade rather than a copy of its rules [[playbook-cli-23](#playbook-cli-23)].

### Shared session store

#### playbook-cli-73

Where the package publishes the shared session store, `@sublang/playbook/session-store` shall retain the narrow JavaScript named exports `RECORDS_STREAM_VERSION`, `defaultSessionsDir`, and `openSessionStore` alongside the portable lifecycle and validator surface [[session-storage-11](session-storage.md#session-storage-11)], with no default export.
Its declaration closure may import only the shipped dependency-free primitive asset descriptor sibling, requiring no runtime framework, Cligent declaration or Node global types [[session-assets-5](session-assets.md#session-assets-5)]; the narrow facade shall retain those three values plus `ReplayJsonValue`, `ReplayRecord`, `ReplayStreamEntry`, `ReplayStreamReadOptions`, `ReplayStreamReadResult`, `LeaseReplayStreamReadResult`, `ReplayStreamStatus`, `PlaybookSessionSummary`, `SkippedPlaybookSession`, `PlaybookSessionListResult`, `PlaybookSessionStore`, and `PlaybookSessionLease`, and shall retain these baseline signatures alongside the asset lifecycle extension [[session-storage-18](session-storage.md#session-storage-18)]:

```ts
export declare const RECORDS_STREAM_VERSION: 1;
export declare function defaultSessionsDir(): string;
export declare function openSessionStore(
  sessionsDir: string,
): PlaybookSessionStore;

export type ReplayJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly ReplayJsonValue[]
  | ReplayRecord;
export type ReplayRecord = {
  readonly [key: string]: ReplayJsonValue;
};
export interface ReplayStreamEntry {
  readonly v: 1;
  readonly seq: number;
  readonly role?: string;
  readonly record: ReplayRecord;
}
export interface ReplayStreamReadOptions {
  readonly afterSeq?: number;
}
export interface ReplayStreamReadResult {
  readonly entries: readonly ReplayStreamEntry[];
  readonly lastReadableSeq: number;
}
export interface LeaseReplayStreamReadResult
  extends ReplayStreamReadResult {
  readonly lastDurableSeq: number;
  readonly incomplete: boolean;
}
export type ReplayStreamStatus =
  | {
      readonly lastReadableSeq: number;
      readonly lastDurableSeq: number;
      readonly incomplete: boolean;
    }
  | {
      readonly lastReadableSeq: null;
      readonly lastDurableSeq: null;
      readonly incomplete: true;
    };
export interface PlaybookSessionSummary {
  readonly schemaVersion: number;
  readonly sessionId: string;
  readonly state: 'settled' | 'uncertain' | 'history-only';
  readonly cwd: string;
  readonly updatedAt: string;
}
export interface SkippedPlaybookSession {
  readonly sessionId: string;
  readonly reason: string;
}
export interface PlaybookSessionListResult {
  readonly sessions: readonly PlaybookSessionSummary[];
  readonly skipped: readonly SkippedPlaybookSession[];
}
export interface PlaybookSessionStore {
  readonly sessionsDir: string;
  list(): Promise<PlaybookSessionListResult>;
  read(sessionId: string): Promise<PlaybookSessionSummary>;
  readStream(
    sessionId: string,
    options?: ReplayStreamReadOptions,
  ): Promise<ReplayStreamReadResult>;
  acquire(sessionId: string): Promise<PlaybookSessionLease>;
}
export interface PlaybookSessionLease {
  readonly sessionId: string;
  readonly ownerToken: string;
  append(record: object, role?: string): Promise<void>;
  readStream(
    options?: ReplayStreamReadOptions,
  ): Promise<LeaseReplayStreamReadResult>;
  streamStatus(): ReplayStreamStatus;
  release(): Promise<ReplayStreamStatus>;
}
```

Each `defaultSessionsDir()` call shall resolve and return the exact unset-key directory of [[playbook-cli-78](#playbook-cli-78)] from the process environment at that call, while `openSessionStore(sessionsDir)` shall require an absolute directory and synchronously return the store capability.
`ReplayStreamReadOptions` shall have no other member: omitted options, an omitted `afterSeq`, or an own `afterSeq: undefined` data member shall mean `afterSeq: 0`, and every other supplied value shall be a nonnegative safe integer no greater than the stream's complete readable boundary.
Both `readStream` methods shall return complete version-1 envelopes rather than payloads alone; the lease-free result shall have exactly `entries` and `lastReadableSeq`, while a successful lease-bound result shall add exactly numeric `lastDurableSeq` and `incomplete`.
An unavailable writer's lease-bound read shall reject, while `streamStatus()` and `release()` shall return the exact null-boundary variant; `streamStatus()` shall be synchronous live state and `release()` shall resolve to the final status after its checkpoint attempt.
`append(record, role?)` shall accept one observed object and an optional role, shall return no sequence or status, and shall accept no caller-supplied envelope version or sequence because the writer owns both; the sanitizer of [[playbook-cli-75](#playbook-cli-75)] shall remain the runtime trust boundary, while the declaration shall neither import nor re-export Cligent's observed-record type.
For a numerically initialized writer whose live status has `incomplete: false`, before invoking the sanitizer, assigning a sequence, or writing, `append` shall require the record argument to have JavaScript type `object`, be non-null and non-array, and require a supplied role to be a nonempty string.
Either argument-boundary rejection shall reject only the append promise, write no bytes, leave the whole live status unchanged without entering the latch, and keep a corrected append eligible for the same next sequence; once those checks pass, inability to produce a JSON-safe `ReplayRecord` remains the sanitizer failure of [[playbook-cli-75](#playbook-cli-75)] and latch-and-stop behavior of [[playbook-cli-76](#playbook-cli-76)].
After that argument boundary admits a call, the published lease shall serialize its sanitizer and append work through promise settlement in JavaScript invocation order under [[playbook-cli-76](#playbook-cli-76)] even when calls overlap, so callers need not await one append before invoking the next and each call retains its own promise outcome.
The invocation that begins `release()` shall synchronously close append admission, make every later `append` reject before argument validation, sanitization, sequence assignment, or I/O without changing live status, await settlement of every earlier `append` invocation regardless of outcome, and only then perform the applicable final checkpoint and canonical lease retirement of [[playbook-cli-23](#playbook-cli-23)]; its resolved status shall reflect every earlier call, and no replay append or checkpoint shall occur through that released lease after it resolves.
After that first release resolves successfully, the published lease shall retain its final status values: `streamStatus()` shall return them synchronously without I/O, every later `release()` shall resolve them without another checkpoint, ownership probe, retirement, or filesystem I/O, and `readStream()` shall reject before option validation or I/O because lease-bound durability and incompleteness are no longer live.
Every `sessionId` argument shall be a canonical lowercase UUID.
The facade shall reserve stable `Error.code` strings for exactly these two control-flow rejections, while their concrete classes, names, messages, and other properties shall remain noncontractual:

| Rejected operation | `code` |
| --- | --- |
| `read(sessionId)` when its canonical Playbook manifest does not exist | `PLAYBOOK_SESSION_NOT_FOUND` |
| `acquire(sessionId)` when a valid canonical lease of [[playbook-cli-23](#playbook-cli-23)] is held by a verified-live process on this machine or by another machine, or when such a winning owner is observed after a publication race | `PLAYBOOK_SESSION_LEASE_ACTIVE` |

An invalid argument, malformed or unsafe directory, manifest, or lease, an owner on this machine with an indeterminate process probe, an unverifiable owner, or storage failure shall carry neither facade code.
Manifest absence shall not gate lease-free stream reading under [[playbook-cli-82](#playbook-cli-82)] or lease acquisition under [[playbook-cli-83](#playbook-cli-83)].

The summary/replay facade shall remain a narrow handle; embedding hosts shall use the published shared lifecycle for checkpoint validation, turn, retry, settlement, discard and management [[session-storage-11](session-storage.md#session-storage-11)], rather than copy private store code.
Listing shall consider only canonical lowercase `<session-id>.json` Playbook manifests, validate each through the private reader, return each valid summary and report each skipped filename-derived session ID with a human-readable reason.
Direct summary reading shall apply the same validation, reporting earlier formats as unsupported and leaving them intact [[session-persistence-5](session-persistence.md#session-persistence-5)] for explicit conversion [[session-storage-10](session-storage.md#session-storage-10)].
The facade shall expose neither the canonical manifest nor its snapshot, provider resume tokens, structural or execution projections, recovery data, or retained generations at any depth.
A replay log or host-owned sidecar without that manifest shall not create a listable Playbook session, and unrecognized host files shall remain unchanged except for explicit conversion [[session-storage-10](session-storage.md#session-storage-10)] or lease-bound deletion of the session's own files [[session-storage-12](session-storage.md#session-storage-12)].
The facade and both front ends shall use the same private store implementation and validators, so an external consumer applies the same validation the CLI applies rather than a copy of it, while both front ends and embedding hosts share the richer lifecycle [[session-storage-11](session-storage.md#session-storage-11)].

#### playbook-cli-74

Where a session has a replay stream, its logical envelopes shall follow this contract in the session's replay log [[session-persistence-3](session-persistence.md#session-persistence-3)]:

| Element | Contract |
| --- | --- |
| Physical representation | The segment log of [[session-persistence-3](session-persistence.md#session-persistence-3)], private regular files in a private directory of the real private sessions directory [[playbook-cli-23](#playbook-cli-23)]. |
| Envelope | one closed JSON object per line, `{"v": 1, "seq": <n>, "role"?: <string>, "record": <sanitized record>}`, with no missing required or unknown member |
| Record | one opaque recursively sanitized JSON object, preserved without interpreting or gating its `type` or members; a missing or non-object value shall be rejected as a malformed envelope |
| Sequence | assigned by the writer, contiguous from 1 across the session's whole life, so a reader may resume incrementally from a known sequence |
| Role | optional, naming the local Playbook role a player record's call served and distinct from the host player identity in `record.playerId` or `record.event.role`; when absent a reader needing roles refolds it from trace telemetry carrying the events of [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)] |
| Readable content | the complete newline-terminated prefix; an unfinished final line a crash left waits for completion outside it |
| Version | a line whose `v` is missing or not `1` shall be rejected rather than migrated or skipped |

Because the writer assigns the sequence, contiguity shall be an invariant rather than a signal, and a missing sequence shall be malformed input rather than a loss report.
Strict store reads shall reject an incompatible mode, symlink, or non-regular file; shared opening may first remove excess permissions under its preparation rules [[session-storage-1](session-storage.md#session-storage-1)], never relax the privacy boundary.
A trace bracket shall be observed as a `captain_telemetry` record whose `topic` is `playbook.trace` and whose `payload` is the schema-4 trace event of [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)].
Because the CLI's explicit role bindings of [[playbook-cli-4](#playbook-cli-4)] reach runtime trace with their resolved host player identities under [[playbook-captain-10](playbook-captain.md#playbook-captain-10)], the Playbook writer shall key each active player-call frame by that event's `(sessionId, callId)`, retain its `payload.playerId` and `payload.roleId`, and close only the exactly matching frame; it shall add envelope `role` to each observed `player_prompt`, `player_event`, and `player_finished` only when the active frames for that player establish exactly one local role, and shall omit it from every other, malformed, or indeterminate record.

#### playbook-cli-75

Where the writer prepares a record for the replay stream, it shall write a token-free projection: it shall strip every `resumeToken` field at any depth, every string-valued `resume` selection of [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)], and every own enumerable object data member whose value is `undefined`, including those in schema-4 trace-event payloads carried by `captain_telemetry` records with topic `playbook.trace` under [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)], while retaining `resume: false` as semantics rather than as a token.
The writer shall strip private `playerResumeTokens` fields at any depth and project known recovery or observation records without private hint objects or their contents [[session-storage-6](session-storage.md#session-storage-6)] [[session-storage-7](session-storage.md#session-storage-7)].
An `undefined` array element shall remain unsanitizable rather than be changed to `null`; omitting an undefined-valued object member shall match the JSON projection of an optional observed-record member without changing another retained value.
In Captain/player `event` records and normalized adapter events (`type`, `agent`, finite `timestamp`, `payload`), it shall also remove provider `sessionId`, `nativeSessionId`, `threadId` and `conversationId` fields, including `ID` and `_id` spellings, and `id` inside provider `session`, `thread` and `conversation` metadata. This provider-ID rule applies recursively within provider metadata; it leaves tool `input` and `output` identifiers and Playbook logical session IDs unchanged.
Provider tokens shall remain solely in local checkpoint-bound hints [[session-storage-6](session-storage.md#session-storage-6)]; portable recovery uses the shared projection [[session-storage-7](session-storage.md#session-storage-7)], and replay alone remains insufficient to authorize continuation.
An entry whose record cannot be sanitized into JSON-safe data shall reject the append promise, be treated as an append failure, and not be written, causing the latch-and-stop behavior of [[playbook-cli-76](#playbook-cli-76)].

#### playbook-cli-76

Where the shared replay writer admits an append either after the published-lease argument boundary of [[playbook-cli-73](#playbook-cli-73)] or through either front end's richer private lease under [[playbook-cli-77](#playbook-cli-77)], and its numeric live status has `incomplete: false` under [[playbook-cli-83](#playbook-cli-83)], it shall place that call behind every earlier admitted call and serialize its sanitizer and append work through promise settlement in JavaScript invocation order, assigning the next sequence one past the then-current `lastReadableSeq` only when the call reaches the queue head.
The queue shall remain drainable after any call rejects, so calls already admitted shall settle according to the resulting live latch and the release barrier of [[playbook-cli-73](#playbook-cli-73)] shall drain them rather than inherit that rejection.
Every append invoked before release begins and suppressed by a live latch, whether already queued or invoked after the latch, shall resolve `undefined` without argument validation, sanitization, sequence assignment, or I/O and leave the live status unchanged.
Each append shall be synced, with any new segment's name, before its promise resolves successfully [[session-persistence-4](session-persistence.md#session-persistence-4)].
Each successful completed append shall advance `lastReadableSeq` without advancing `lastDurableSeq`, and the writer shall take a content checkpoint, proving its open segment is still the file it appends to, before each shared manifest checkpoint and before a normal lease release returns [[session-storage-4](session-storage.md#session-storage-4)]; only a successful checkpoint shall advance `lastDurableSeq` to `lastReadableSeq`.
Checkpoint order, persisted incompleteness and continuation admission shall follow [[session-storage-4](session-storage.md#session-storage-4)]; the process-local status below never clears that durable marker.
After a trustworthy numeric boundary is established, sanitization, append, segment-name synchronization or content-checkpoint failure shall set `incomplete: true`, suppress every later replay append and checkpoint for that lease, and leave the numeric `lastDurableSeq` unchanged, but shall neither fail nor undo the agent turn, a successful private session-record settlement, or an otherwise valid canonical lease release.
The readable content shall remain the clean contiguous complete prefix of [[playbook-cli-74](#playbook-cli-74)], with an unfinished final line outside that prefix.
Where an append or content-checkpoint failure leaves complete visible lines beyond `lastDurableSeq`, the writer shall not roll them back, and the live reader shall derive `lastReadableSeq` from the actual complete prefix without repairing it.
Every successful lease-bound stream read shall return the complete readable prefix or its requested incremental suffix together with the writer's numeric `lastReadableSeq`, `lastDurableSeq`, and `incomplete`, and stream status shall report those same three live values; after latching, both shall report `incomplete: true` while the read still returns every requested complete line through `lastReadableSeq`.
A normal release of a numerically initialized writer shall, after the close-and-drain barrier of [[playbook-cli-73](#playbook-cli-73)], return its final numeric status after the applicable checkpoint attempt, including an incomplete status when that attempt fails.

#### playbook-cli-77

Where either front end hosts a Captain session, it shall tee every observed host record to that session's replay stream as the record occurs, registering its record observer outside the presentation gate and downstream of the delivered-close publication gate [[playbook-cli-114](#playbook-cli-114)]: the headless host through its own run observer, and the managed interactive pane child through the host observer list it forwards under [[playbook-cli-49](#playbook-cli-49)].
Presentation shall drop or reorder no replay record.
Successful teeing shall change neither buffered stdout nor stderr, nor the turn, reply, settlement, attachment, release, or exit outcome of [[playbook-cli-18](#playbook-cli-18)] and [[playbook-cli-20](#playbook-cli-20)].

#### playbook-cli-78

Where the shared launch configuration carries an optional top-level `sessions` key ([[playbook-cli-4](#playbook-cli-4)]), the launcher shall resolve it at bootstrap to the one sessions directory both front ends use, by these cases:

| Case | Resolution |
| --- | --- |
| Key unset | `${SPEX_HOME:-$HOME/.spex}/sessions` [[session-storage-1](session-storage.md#session-storage-1)] |
| Leading `~` or `~/` | expanded from the home directory, with no `~user` form accepted |
| Absolute path | accepted as given |
| Relative path | every other non-absolute value, including bare `sessions/here` without `./`, is a filesystem path resolved against the primary config's directory |
| Per-launch overlay | overrides the primary value under [[playbook-cli-25](#playbook-cli-25)] |
| Explicitly injected store | takes precedence over the key |
| Non-launching `playbook --list` | applies the same locator resolution and precedence, rejects an authoritative malformed locator value, and does not inspect the resolved directory's filesystem usability |
| Launch with an unusable directory | prints a diagnostic and fails closed, launching nothing |

The key shall never enter a persisted structural or execution projection ([[playbook-cli-23](#playbook-cli-23)]), and the default shall leave the former default location unchanged [[session-storage-1](session-storage.md#session-storage-1)].

#### playbook-cli-92

When invoked as `playbook sessions upgrade [<dir>] [--recursive] [--dry-run] [--with <path>]...`, the CLI shall run the conversion command [[session-storage-10](session-storage.md#session-storage-10)] without registry imports, provider calls or a host launch:

- a given directory is resolved against the current directory and taken as one sessions directory, or with `--recursive` as the directory to search; without one, the configured store with ordinary override precedence is the sessions directory [[playbook-cli-78](#playbook-cli-78)];
- it prints each directory, each session's id, former schema and outcome with any reason, and the converted, skipped and failed totals, or with `--dry-run` what it would convert;
- unknown arguments or any failed session: exit `1`, with a diagnostic for arguments; otherwise exit `0`.

#### playbook-cli-82

A lease-free stream read shall read the session's replay log [[session-persistence-3](session-persistence.md#session-persistence-3)], needing no manifest: it shall validate each opened segment's identity and the boundary of [[playbook-cli-74](#playbook-cli-74)], read each segment to the length its handle reports when opened, and restart from a new read or reject if replacement or truncation is observed during the operation rather than combine generations [[session-persistence-11](session-persistence.md#session-persistence-11)].
It shall return the complete readable prefix or its requested incremental suffix with only `lastReadableSeq`, equal to the final sequence of the whole prefix or `0` when the stream is absent or empty, and shall expose no `lastDurableSeq` or `incomplete` member, mutate nothing, and repair nothing because writer-live facts are not observable across processes.
A read with no position this store verified shall read and validate the complete log; for monotonic incremental reads, the store shall cache a fully validated position consisting of the segment's name and file identity, the byte offset immediately after the final validated line feed in it, and the prefix's final sequence and digest.
While that segment keeps its identity and is not shorter than the offset and the requested `afterSeq` is not below that sequence, it shall read only the bytes from that position and the later segments and require the first new completed envelope to carry the next sequence.
It shall advance that cursor only after the whole newly completed suffix validates, shall never cache an unfinished final line as complete, shall reread such a tail from the preceding complete-line position, and shall reject an invalid suffix without returning partial history or advancing the cursor.
The reader shall neither inspect canonical lease ownership nor couple cursor validity to lease turnover.
Replacement or truncation below the validated position shall invalidate the cursor and require validation from byte zero; if that validation does not preserve a complete prefix this store already observed, the live store shall reject the rollback, while a new store with no prior observation may accept the actual retained prefix.

#### playbook-cli-83

After acquiring the valid exclusive session lease of [[playbook-cli-23](#playbook-cli-23)], the replay writer shall read the replay log from its start without reusing a follower cursor, verify the prefix the manifest binds [[session-persistence-11](session-persistence.md#session-persistence-11)], validate every envelope, and seed both `lastReadableSeq` and `lastDurableSeq` to its final sequence, or zero for an absent or empty stream.
An unfinished final line beyond the bound prefix is an append a crash left unacknowledged: the writer shall truncate the open segment to its last complete line before appending ([DR-111](../decisions/111-a-session-is-a-manifest-and-a-replay-log.md)).
Successful initialization shall set `incomplete: false`; malformed complete content and a damaged bound prefix shall remain byte-identical and unavailable rather than be truncated or repaired.
A session in an earlier storage format refuses writable acquisition [[session-persistence-5](session-persistence.md#session-persistence-5)].
Its live status shall be exactly the union of `{lastReadableSeq: <nonnegative integer>, lastDurableSeq: <nonnegative integer>, incomplete: <boolean>}` after establishing that trustworthy prefix and `{lastReadableSeq: null, lastDurableSeq: null, incomplete: true}` when replay-only initialization cannot validate the stream file boundary or complete prefix; both sequence fields shall be null together if and only if no trustworthy whole-stream boundary was established.
In the unavailable variant, the already-acquired canonical lease shall remain usable while the replay writer performs no append or checkpoint, leaves the stream byte-identical, and retains the strict read rejection of [[playbook-cli-74](#playbook-cli-74)] rather than returning partial history; status and normal release shall return that variant without preventing canonical lease retirement.
This replay-only isolation shall begin only after the canonical directory and lease pass the fail-closed boundary of [[playbook-cli-23](#playbook-cli-23)]; manifest existence shall not be a prerequisite, and an independently requested manifest read shall retain its strict behavior.
Each successor lease shall repeat the byte-zero rescan: where a valid retained prefix's required repair succeeds, it shall seed both numeric boundaries, carry no inherited latch, and resume one past `lastReadableSeq`, while an unchanged invalid stream shall independently produce the unavailable status again.

#### playbook-cli-84

On the first transition to an incomplete replay status under [[playbook-cli-76](#playbook-cli-76)] or [[playbook-cli-83](#playbook-cli-83)], each CLI front end shall schedule exactly one best-effort warning for that acquired writer lease, mark delivery attempted immediately before its one attempt, swallow delivery failure, and never retry; a successor lease that independently becomes incomplete shall schedule its own warning, while the facade shall emit none because its caller owns presentation through the returned status.
Substituting `JSON.stringify(sessionId)` for `<session>`, the headless host shall write `playbook run: warning: replay history for session <session> may be incomplete; recording has stopped\n` directly to stderr outside the record dispatcher.
The managed replay observer shall follow the forwarded presentation gate of [[playbook-cli-49](#playbook-cli-49)] in host-observer order; after that gate completes the triggering source record, it shall deliver directly to the gate, without re-entering the host record dispatcher, one presentation-only `captain_status` carrying `turnId: null`, its `timestamp` set at delivery, no `data`, and exact message `warning: replay history for session <session> may be incomplete; recording has stopped`.
A managed warning caused by initialization, settlement, or release shall use that same status record at the completed lifecycle boundary where no host-record dispatch is active; the synthetic status shall not pass through the replay observer or enter the replay stream.
Successful replay shall add no diagnostic; with a writable headless sink or successful managed presentation, degraded replay shall add exactly its channel's one warning and no other output, while warning-delivery failure shall be swallowed without retry; neither delivery nor its failure shall change the turn, reply, settlement, attachment, canonical release, or exit outcome of [[playbook-cli-18](#playbook-cli-18)] and [[playbook-cli-20](#playbook-cli-20)].

#### playbook-cli-102

When projecting an authored Ultracode value, the launcher shall validate the boolean against installed Cligent before a call ([DR-103](../decisions/103-independent-ultracode-tuning.md)):

- A supported adapter receives the boolean independently of effort, including an explicit `false` beside legacy `effort: ultracode`.
- Enabling it on another incapable adapter reports that adapter's lack of support. A disabled value sends no field to that adapter.

#### playbook-cli-114

When a host admits the preselected close of a delivered run [[playbook-captain-7](playbook-captain.md#playbook-captain-7)], it shall gate publication of the shell's success records [[playbook-captain-99](playbook-captain.md#playbook-captain-99)] on acknowledgement of the ordinary lease-owned settlement:

- Collect the shell's success records privately for matching-turn validation under the ordinary write-ahead turn contract [[playbook-cli-23](#playbook-cli-23)]. The internal matching turn-finished signal still reaches validation. Hold subsequent observer records behind the success records and keep success out of readable replay [[playbook-cli-77](#playbook-cli-77)] until release.
- Pass the shell's exported settlement [[playbook-captain-44](playbook-captain.md#playbook-captain-44)] through the ordinary atomic store settlement [[playbook-cli-51](#playbook-cli-51)]. After acknowledged durable replacement, release the held records to observers and presentation in shell order, subject to the front end's output fence [[playbook-cli-23](#playbook-cli-23)].
- On rejection, publish the shell's rejection [[playbook-captain-99](playbook-captain.md#playbook-captain-99)]. On disposal, validation, persistence, or acknowledgement failure, discard buffered success and report the error. Recover an uncertain pre-turn record without replaying the close or the workflow [[recovery-27](recovery.md#recovery-27)]. If replacement committed, reread the delivered journal ending [[playbook-captain-41](playbook-captain.md#playbook-captain-41)] even if acknowledgement or presentation was lost. Do not submit a second turn to recover display.
- A successful `submitShellAction` shall return the settled session with its recorded delivered ending [[playbook-captain-41](playbook-captain.md#playbook-captain-41)] as exposed by reopening through the portable lifecycle [[session-storage-11](session-storage.md#session-storage-11)], even if replay received no success record.

## Internal Behavior

### Shared launch configuration

#### playbook-cli-46

Where either front end prepares a new or ordinarily reopened Captain session from the generic config, when the launcher resolves that config, it shall use one leaf launch-config module to perform the following ordered pipeline:

1. Resolve the primary path per [[playbook-cli-3](#playbook-cli-3)]; for a new session, seed and migrate that primary file before applying overlays and merge every [[playbook-cli-25](#playbook-cli-25)] overlay in argument order without mutating an input, then resolve the merged `sessions` locator of [[playbook-cli-78](#playbook-cli-78)] as a filesystem path — including a bare relative value — before any record is selected, because selection reads that directory.
2. For an ordinary reopen, skip whole-file migration and use the selected record's ordered playbook ids and referenced player ids to project each primary or overlay layer to its optional own selected map members before recursively merging that layer, so a later overlay may supply a selected member while no unselected member is cloned or inspected; after all layers merge, require every selected id to exist, and neither inspect a member of nor admit an additional current entry, reading only the `playbooks` maps' keys to refuse a stray supplied module [[playbook-cli-94](#playbook-cli-94)].
3. Take each retained playbook's module from its supplied module under [[playbook-cli-94](#playbook-cli-94)] ahead of its `playbooks.<id>.from`, and, for an ordinary reopen from the stored structural projection where neither is present, from its stored canonical module; resolve a relative retained filesystem `from` against the primary config's directory, including one introduced by an overlay, canonicalize an absolute filesystem path to a file URL, and preserve an existing file URL, bare package specifier, or custom specifier unchanged.
4. Reject non-JSON data, retired or unknown root keys, malformed retained launcher-owned structure, invalid or reserved retained player and role ids, unknown retained players, incomplete or extra retained role bindings and adapter overrides before an external side effect.
5. Serialize a detached provisional tmux-play config to an isolated explicit temporary path, validate and normalize it through the installed cligent `loadTmuxPlayConfig`, require cligent's public capability contract to accept every present Captain, player, or role fast-mode boolean, subagent model, or subagent effort, with each agent's subagent model resolved under [[playbook-cli-8](#playbook-cli-8)] in that provisional config, feed its Captain, player, layout, notification, and theme values back into the authoritative plan, and remove the temporary path without modifying the primary config or overlays.
6. Canonicalize and prepare every retained registry module before importing any of them, require a preparation hook's returned specifier to remain trimmed and any file URL to remain canonical, use that returned specifier for both the one import and normalized catalog, and perform no registry import when validation or any preparation fails.
7. Snapshot every consumed top-level member of each retained imported registry manifest exactly once, then validate and project only that detached snapshot without invoking its runtime-option validator, whose one semantic owner is shell initialization under [[playbook-captain-5](playbook-captain.md#playbook-captain-5)]; accept exactly artifact schema `4`; require an exact plain-data `runtimeProfile` of either `{ kind: 'shared-factory', compat: { artifactSchema: 4, runtimeAbi: safe integer } }` or `{ kind: 'bespoke', artifactSchema: 4 }`; reject disagreement between its artifact schema and the manifest advertisement; reject any `concurrentRoleSets` member whose roles do not bind to pairwise-distinct players; resolve each effective command and exact role binding; carry the detached option slice unchanged; and produce one deeply frozen, JSON-safe plan separating Captain, referenced players, complete catalog, and presentation with no imported function retained.
8. Derive adapter readiness from the plan's Captain and referenced players independently of presentation, project a detached tmux-play config only for the interactive host, and project a detached presentation-free execution config only for the headless host while keeping `--list` ahead of readiness.

The module shall import neither CLI host, both CLI hosts shall resolve the user-config path through it without a circular import, both shall use the same preparation hook and normalized effective commands, and the packed package shall include the module.

### Dependency resolution

#### playbook-cli-43

When the launcher resolves cligent's `tmux-play` CLI, it shall call synchronous `import.meta.resolve('@sublang/cligent/tmux-play')` from within the `@sublang/playbook` module tree and shall raise the declared Node floor in the same change if a newer Node API replaces it.

## Verification

#### playbook-cli-115

When a leased-host integration test selects close through the public controller and reopens the saved session, it shall verify the presentation fence [[playbook-cli-114](#playbook-cli-114)]:

- While replacement is paused, validation can receive the matching turn-finished signal, and observers, presentation, and readable replay receive no success records. After durable acknowledgement, the held records are released in shell order before any later observer records [[playbook-cli-114](#playbook-cli-114)].
- On success, the returned session and a reopened session expose the same delivered ending, and the store has applied the exported retention updates in the same replacement [[playbook-cli-114](#playbook-cli-114)] [[playbook-cli-51](#playbook-cli-51)].
- Interrupt before replacement, after replacement but before acknowledgement, and after acknowledgement but before display. Authoritative reread recovers the prior stop in the first case and the committed ending in the latter two, without a second turn or false success [[playbook-cli-114](#playbook-cli-114)].

### Seeding

#### playbook-cli-13

Where the test suite invokes `playbook` without `--config` against a
config root with no `config/playbook.config.yaml`, the test suite
shall fail unless the command creates that file from the bundled starter config, prints the resolved path to stderr, and the seeded file enables CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT through their matching public registry modules with explicit CODE, REVIEW, DECIDE, DEV, BRANCH, PR, and INSPECT role bindings — BRANCH's and PR's `coder` on `dev.coder` — no `profiles` map, `permissions.mode: auto` on every seeded agent, the notification defaults, and the [[playbook-cli-11](playbook-cli.md#playbook-cli-11)] lineup its seeding environment selects:

| Credentials visible to the seed | Seeded lineup | Notice |
| --- | --- | --- |
| claude only | every agent on `claude`, no writable-path grant | the resolved path alone |
| codex only | every agent on `codex`, each carrying `permissions.writablePaths: ['.git']` | the resolved path alone |
| both | `dev.reviewer` on `codex` at effort `high` with `permissions.writablePaths: ['.git']`; every other agent on `claude`, no writable-path grant | the resolved path alone |
| neither | every agent on `claude` | the resolved path, plus one line naming that no adapter probed ready |

- every agent takes effort `medium` in every row, except the both row's `dev.reviewer`;
- each direct-service row carries the literal Claude Fable 5.2 or GPT-6 Astra primary model ID; a custom Claude endpoint and a custom Codex provider in a local or explicitly scoped settings file each omit the primary model for that adapter independently of credential selection [[playbook-cli-11](#playbook-cli-11)];
- no agent in any row carries `subagentModel` or `subagentEffort`, and none carries `subagentModel` where Cligent's `defaultAgentModels` is made to return a child model beside the primary [[playbook-cli-11](#playbook-cli-11)];
- each seeded file shall distinguish SDK installation from credential setup and direct the user to the runtime repair report [[playbook-cli-11](#playbook-cli-11)].
- each row shall be driven by an injected home directory and an explicit environment, so no case depends on the machine running the suite;
- seeding twice in one invocation shall write one file and select one lineup;
- a `playbook run` that only chats answers on the seed with all seven playbooks enabled and no program on the path [[playbook-cli-11](#playbook-cli-11)];
- a session `playbook run` starts on the both row's seed shall continue through `run --session` on that seed, its turn count advancing and its provider resumed [[playbook-cli-11](#playbook-cli-11)].
When the file is already present, the test suite shall fail unless the
command leaves it unchanged and does not reseed.

#### playbook-cli-101

When the seed-config suite seeds through `playbook` and through `@sublang/playbook/seed-config` under each credential row of [[playbook-cli-13](#playbook-cli-13)] with one injected home and environment, it shall fail unless the facade's `text` equals the file `playbook` wrote byte for byte and `anyReady` is false only in the none-ready row [[playbook-cli-100](#playbook-cli-100)], and unless the dry-packed candidate maps `./seed-config` to its listed artifacts with exactly the declared named export and declaration [[playbook-cli-100](#playbook-cli-100)].

### Config relocation

#### playbook-cli-86

Where the test suite exercises [[playbook-cli-85](#playbook-cli-85)] through both front ends, it shall fail unless:

- a legacy regular file moves exactly once with byte-exact content and each of permission modes `0600` and `0644`, only successful relocation emits one move notice naming both exact paths and prevents seeding, and the canonical publication never overwrites or is blocked by an already present canonical entry;
- every target-changing primary relative skill, `sessions`, and path-shaped relative `playbooks.<id>.from` locator rejects before canonical publication, seeding, or host work with every affected config path and its prior absolute target named, while the former file's exact bytes and permission mode remain unchanged, and a relative locator whose absolute target is unchanged does not block relocation;
- a legacy-only interruption state retries the relocation, while a post-publication canonical-plus-legacy state uses the canonical file and leaves the former file readable;
- a former-path retired-`profiles` config relocates before its content migration, the canonical-path backup contains the exact former-path bytes, and the move notice precedes the distinct migration notice;
- a config at the root's former `playbook/playbook.config.yaml` moves exactly once with byte-exact content and mode ahead of a file at the XDG path, which stays untouched, its former directory removed when emptied and kept when it holds another entry, while a relative `sessions` or path-shaped `playbooks.<id>.from` locator reaching outside the directory keeps its target and does not block the move; and
- help, raw-config, syntactically invalid interactive input, and rejected fresh headless Boss input change neither location, while an absent canonical path plus a legacy symlink or directory rejects without following or changing that entry.

### Composition Coverage

#### playbook-cli-14

When the test suite composes a top-level config enabling one or more playbooks, the test suite shall fail unless a dotted player id survives both interactive and headless projections byte-for-byte and an incapable host rejects it; the composed tmux-play config sets `captain.from` to `@sublang/playbook/playbook-captain`; carries exact `captain.options.sessionAgents` with one complete Captain block and exactly the referenced player blocks; carries one `captain.options.playbooks.<id>` entry per playbook with canonical prepared `from`, normalized effective `command`, exact closed role values `{ playerId, model, effort, fastMode?, ultracode?, subagentModel?, subagentEffort? }` using the tagged tuning selections and optional effective boolean or string only where a role override or player default supplies one, and an option slice containing no launcher key; resolves scalar Captain and player values as adapter shorthands; normalizes full agent blocks; carries no subagent model for a Claude, Codex, or OpenCode Captain, player, or binding that sets neither subagent field, selects `inherit` for a Claude or Codex block or binding that sets a subagent effort alone, carries a named or `inherit` subagent model unchanged, resolves a binding's `false` subagent model to absence over a player's named one, rejects `subagentEffort: false` on a Captain or player before importing any registry, and accepts it as a role reset, without rewriting the config; generates one roster entry per referenced player id; shares an entry only when role bindings name the same id; sets `layout.initialVisible` from the first enabled playbook with any bound players while leaving an all-roleless host-neutral plan empty; sets `captain.options.captainAdapter`; and carries normalized presentation fields (verifying [[playbook-cli-4](#playbook-cli-4)], [[playbook-cli-8](#playbook-cli-8)], [[playbook-cli-9](#playbook-cli-9)], [[playbook-cli-10](#playbook-cli-10)]).

The suite shall also fail unless shared skills reach both host projections, agent lists replace shared defaults including explicit empty lists, each primary or overlay relative locator retains its declaring-file origin, and selected data-only reopening retains current skill lists without inspecting unselected agents (verifying [[playbook-cli-4](#playbook-cli-4)] and [[playbook-cli-8](#playbook-cli-8)]).

### Validation

#### playbook-cli-15

When the test suite composes top-level configs carrying pre-import faults — a playbook with neither `from` nor a supplied module, a blank `from`, top-level `profiles` or `run`, retired per-playbook `players`, an agent `profile`, an unknown root key, non-map `layout`, malformed or unknown agent fields, unknown adapter, conflicting or unsupported effort, malformed permissions, invalid presentation fields, invalid or reserved player or role ids, unknown bound players, role overrides outside model, subagent model, subagent effort, effort, and fast mode, a non-boolean fast mode on a player or a role, either boolean fast mode supplied for an adapter that cligent reports unsupported, a blank or non-string subagent model on a player, Captain, or role other than `false`, a subagent model supplied for an adapter that cligent reports unsupported, a blank or non-string subagent effort on a role other than its provider-default `false`, a subagent effort supplied for an adapter that cligent reports unsupported or without a resolved subagent model, unresolved complete per-player tuning, authority-key smuggling, or non-JSON data — the suite shall fail unless each is rejected before registry preparation or import with a diagnostic naming the fault (verifying [[playbook-cli-4](#playbook-cli-4)], [[playbook-cli-8](#playbook-cli-8)], [[playbook-cli-9](#playbook-cli-9)], [[playbook-cli-28](#playbook-cli-28)], [[playbook-cli-33](#playbook-cli-33)], and [[playbook-cli-46](#playbook-cli-46)]).
When the suite composes configs carrying registry-dependent faults — a failed import, invalid default export, key / manifest-id mismatch, duplicate manifest id or effective command, reserved manifest role or effective command, an artifact schema other than `4`, a missing, malformed, or advertisement-disagreeing runtime profile, malformed `concurrentRoleSets`, a role map that does not exactly cover `requiredRoleIds`, or two roles in one concurrent set bound to the same player — the suite shall fail unless each is rejected after only the imports needed to discover it and before readiness, host creation, or agent calls (verifying [[playbook-cli-8](#playbook-cli-8)], [[playbook-cli-9](#playbook-cli-9)]).
The suite shall further fail unless a config binding the non-ASCII role keys `编码者` and `审查者` to declared players loads and covers a manifest requiring exactly those role ids, while an uppercase `Coder` role key, a role key carrying whitespace, and the reserved `captain` role key each reject before registry preparation or import (verifying [[playbook-cli-4](#playbook-cli-4)] and [[playbook-cli-9](#playbook-cli-9)]).

### Readiness and CLI surface

#### playbook-cli-16

Where the runtimes are usable [[playbook-cli-39](#playbook-cli-39)], when the test suite runs the credential gate over a composed config,
the test suite shall fail unless: a config whose adapters all have
credentials present launches tmux-play; a config with a missing
`claude` or `codex` credential blocks the launch, prints the help
content plus every failing adapter id to stderr, and exits non-zero
with a status distinct from `127`; each environment form of
[[playbook-cli-12](#playbook-cli-12)] alone, with no sign-in folder,
counts its adapter as ready both for the gate and for the seeded lineup of
[[playbook-cli-11](#playbook-cli-11)] (`CODEX_ACCESS_TOKEN` alone seeding every agent on `codex`); and a declared adapter with no
known predicate produces one stderr warning without blocking launch (verifying [[playbook-cli-1](#playbook-cli-1)], [[playbook-cli-12](#playbook-cli-12)]).
An unreferenced top-level player's unavailable or uncredentialed adapter shall not enter either readiness result (verifying [[playbook-cli-12](#playbook-cli-12)]).

#### playbook-cli-17

When the CLI suite exercises raw `--config` and composed `--theme-diagnostics`, it shall fail unless each stock tmux-play subprocess receives the exact expected arguments and inherited streams, mirrors ordinary exit status and signal termination, and maps spawn failure to the exact stderr diagnostic and status `127` without entering managed preparation (verifying [[playbook-cli-1](#playbook-cli-1)] and [[playbook-cli-2](#playbook-cli-2)]).
When the CLI suite exercises help, listing, and managed grammar, it shall fail unless `--list` prints each configured playbook's id, effective command, and intent without launching; `--help` prints the four presentation forms and exits `0` without seeding or launching; unsupported or conflicting managed selectors reject before config or host work; and a managed launch validates its prepared identity, awaits report backpressure, preserves primary and cleanup failures, aborts and joins on a pre-handoff signal, and removes outer signal handlers synchronously at native-client hand-off (verifying [[playbook-cli-1](#playbook-cli-1)], [[playbook-cli-2](#playbook-cli-2)], [[playbook-cli-5](#playbook-cli-5)], [[playbook-cli-6](#playbook-cli-6)], and [[playbook-cli-49](#playbook-cli-49)]).

#### playbook-cli-21

When the integration suite exercises `playbook run` through the actual `createPlaybookCaptainShell` and actual no-presenter cligent runtime with deterministic adapters and synthetic configured registries, the suite shall fail unless one positional and verbatim stdin each enter one exact Captain Boss turn; `/code` completes nested REVIEW and resumes the same Coder token only because both role maps bind that role to one player id; statuses stay on stderr and telemetry appears only under `--verbose`; plain and JSON stdout carry only the one Captain reply in their exact formats; the public session id differs from internal UUIDs; and no tmux process or presenter is created (verifying [[playbook-cli-18](#playbook-cli-18)], [[playbook-cli-19](#playbook-cli-19)], [[playbook-cli-20](#playbook-cli-20)]).

#### playbook-cli-120

When the integration suite places sessions the published Playbook 21.0.0 saved, one uncertain and the newest settled with a retained run, in a sessions directory and runs the current CLI from their working directory, it shall verify, comparing every byte of their files before and after, that no provider is called for them and ([integration checks](../../reference/sdlc/code.playbook/earlier-sessions.integration.test.ts)):

- `playbook run --session`, `--retry-uncertain` and `--discard-uncertain` and the interactive `playbook --session` each exit `1` with the reason that the session was saved by an earlier Playbook and can only be read, also for an uncertain and a settled session that Playbook 19.1.0 saved and the current release converted [[playbook-cli-20](#playbook-cli-20)] [[playbook-cli-22](#playbook-cli-22)] [[playbook-cli-49](#playbook-cli-49)];
- `--continue` refuses, naming the folder, while they are its only sessions, also beside a current session of another folder, and says in one line how many it passed over, and afterwards the current session started beside them [[playbook-cli-22](#playbook-cli-22)];
- that new session starts in the same working directory and adopts no retained run from them [[playbook-cli-53](#playbook-cli-53)].

#### playbook-cli-121

When the integration suite runs `playbook run --json` as real processes in a folder that is no repository, with only `sh` and `cat` on the path and with a playbook whose player writes a file and asks Boss a question and whose script step reads that file, it shall verify that the first process ends on the pending question, that a second one given the session id and the answer ends the run with the finished file's text as a line of the reply, and that the folder holds that file alone after each [[playbook-cli-18](#playbook-cli-18)] [[playbook-cli-20](#playbook-cli-20)] ([integration checks](../../reference/sdlc/code.playbook/cli-storage.integration.test.ts)).

#### playbook-cli-122

When an integration test reopens a saved Captain session through the CLI and changes only what the host receives from the shell's immediate export, it shall verify that a changed member and a withheld export each stop the command with exit `1` before any provider call and leave the saved snapshot unchanged, while the unchanged export is admitted [[playbook-cli-119](#playbook-cli-119)].

#### playbook-cli-24

When the integration suite exercises complete shared-Captain persistence and continuation in isolated state directories, the suite shall fail unless chat-only, completed-root, and nested-parked turns atomically persist the current session manifest, the full current shell snapshot, structural and last-applied execution projections whose complete catalogs use artifact schema `4`, normalized absolute working directory, registry manifest command, stable creation time, and monotonic update time with exact private permissions before stdout and without successful semantic disposal; explicit selection of a session saved by an earlier Playbook rejects before host work with its stated reason; explicit and implicit selection each continue a complete record without `retainedGenerations` while treating absence as empty; implicit continuation skips several fully validated nonresumable records beside a valid current record with one line stating their count; other malformed or unknown records remain fail-closed; `--continue` selects the newest same-working-directory logical session over a globally newer foreign-directory record, reports and selects the globally newest record when no same-directory record exists, refuses before host work with the reason when the only same-directory records are nonresumable, and `--session <id>` bypasses both preference and fallback notice; stdin and argv replies preserve exact text; restore occurs instead of init and does not repeat a settled or pending child start; ordinary continuation uses a valid local checkpoint-bound hint with changed current model, effort, optional fast mode, optional Ultracode, optional subagent model, and optional subagent effort under the same adapter; definite pre-execution rejection consumes the hint and permits one fresh attempt, while unrelated errors never retry; changing or removing a stored artifact schema, catalog member, runtime option, concurrent role set, role-to-player binding, adapter, instruction, or permission rejects before host work; a changed stored manifest default is rejected even under a command override; poisoned additive playbooks and their additional players cause no validation, preparation, import, readiness, or host work and do not enter the reopened session; fresh id collision, malformed plain-JSON mutations, unsafe path-shaped stored modules, symlink/non-private storage, corrupt latest records, and unwritable hand-off fail with the specified channel and exit behavior; a post-rename directory-sync failure exposes only one complete pre- or post-settlement record while withholding stdout; and the packed package carries the store leaf (verifying [[playbook-cli-22](#playbook-cli-22)] and [[playbook-cli-23](#playbook-cli-23)]).
The persistence suite shall also accept exactly stored artifact schema `4` and reject every other artifact schema before host work (verifying [[playbook-cli-23](#playbook-cli-23)]).
It shall also accept a stored catalog whose required roles and role bindings are the non-ASCII canonical local role ids `编码者` and `审查者`, and reject a stored uppercase `Coder`, whitespace-carrying, or reserved `captain` role id (verifying [[playbook-cli-4](#playbook-cli-4)] and [[playbook-cli-23](#playbook-cli-23)]).
The suite shall further fail unless every turn exposes a durable uncertain baseline before its first effect; a killed turn or failed drained settlement remains uncertain with stdout empty; a drainable failed turn saves its stopped stack under [[playbook-cli-23](#playbook-cli-23)]; ordinary continuation refuses it; retry reads no stdin, reuses its byte-exact input and attempted settings despite current config changes, advances the attempt before recorded work, and settles only once; discard restores the exact prior recovery baseline without config or host work; and SIGINT, SIGTERM, and SIGHUP cleanly retire ownership before the executable re-raises them (verifying [[playbook-cli-22](#playbook-cli-22)] and [[playbook-cli-23](#playbook-cli-23)]).
Mutation-sensitive store and real-child crash rows shall prove one writer, authoritative reread after selection, live/foreign-machine/unverifiable/EPERM/malformed fail-closed behavior, same-machine ESRCH recovery of a tagged owner and of a legacy host-name owner alike, a foreign-machine refusal naming the tagged value as a machine identity, persistent normal-release and stale-O tombstones, owner-exact mutation/release, and the delayed two-reclaimer interleaving in which R2 retires O and publishes N before R1 resumes yet R1 cannot move N and no third writer starts (verifying [[playbook-cli-18](#playbook-cli-18)], [[playbook-cli-22](#playbook-cli-22)], [[playbook-cli-23](#playbook-cli-23)]).
The focused headless suite shall inject cleanup failure during setup, a started turn, and settlement failure, and shall fail unless stdout remains empty, the original setup-versus-started-turn exit class is preserved, every primary and cleanup failure is diagnosed, and the canonical lease rejects a same-process contender until process death permits stale-owner recovery (verifying [[playbook-cli-23](#playbook-cli-23)]).
It shall further fail unless a continued session recovers a real engaged workflow parked in its recoverable failure state: with the real CODE registry driven to that state by a failing player in one invocation — or by a player that fails only after an answered Boss question resumed it, whose parked record then settles carrying no pending question — the next `--continue` invocation selects the retry that leaf still advertises, settles it as executed against exactly one further player call, and persists the same logical session with the same engagement moved off its failure state rather than dismissed (verifying [[playbook-cli-22](#playbook-cli-22)] and [[playbook-cli-23](#playbook-cli-23)]).

The suite shall alternate SDK and CLI turns through a complete long question, Captain clarification, player follow-up and final answer, checking that plain and JSON stdout carry the same Captain reply and that question text stays complete and pending until answered [[playbook-cli-20](#playbook-cli-20)].
It shall interrupt preparation in either host, resume through the other, and verify that retry preserves the stopped step and discard refuses the saved progress [[playbook-cli-22](#playbook-cli-22)].

#### playbook-cli-27

When the integration suite exercises launch-time and ordinary-reopen tuning through `--with`, the suite shall fail unless both front ends merge fragments in order over the same primary config; a fragment retuning one shared player default affects every bound role lacking that override, while a fragment retuning one role binding affects only that invocation; scalar, sequence, and null collisions replace; the primary and overlays remain byte-identical; installed-cligent normalization rejects invalid adapter, model, instruction, effort, fast mode, permission, layout, notification, and theme values before preparation/import; a present fast-mode `true` or `false`, or a present subagent model or subagent effort, rejects for an adapter whose installed-cligent capability does not support it, while omission remains the resolved default or role inheritance, and a binding's subagent model or subagent effort `false` resolves to provider default over a pinned player default; a legacy `reasoningEffort` normalizes only in the detached plan; interactive forwarding and headless Boss input contain no consumed `--with`; and the retired run-only binding flags fail with a shared-config migration diagnostic (verifying [[playbook-cli-19](#playbook-cli-19)], [[playbook-cli-25](#playbook-cli-25)], [[playbook-cli-26](#playbook-cli-26)]).

#### playbook-cli-30

When the integration suite gives either front end a top-level `run` block, the suite shall fail unless resolution exits `1` naming the retired key and shared inline replacement before preparation, registry import, readiness, host creation, spawn, or agent call; the same injected path and home environment shall resolve identically for both front ends; and an absent primary config shall seed the same starter rather than create an implicit direct-run lineup (verifying [[playbook-cli-28](#playbook-cli-28)], [[playbook-cli-29](#playbook-cli-29)]).

#### playbook-cli-31

When the integration suite runs the shipped compiled Captain through the actual headless shell/core boundary, the suite shall fail unless ordinary Boss text reaches the compiled closed-set selection prompt and its accepted `respond` text becomes the sole reply; adapter-specific tool restriction, hidden-control envelopes, durable Captain calls, and result re-asks remain the same shell-owned behavior as interactive mode; and no replacement direct-host judge or Captain adapter is constructed (verifying [[playbook-cli-20](#playbook-cli-20)]).

#### playbook-cli-35

When the integration suite selects a configured playbook whose runtime factory rejects an unsupported compatibility declaration, the suite shall fail unless the shared Captain records that action failure and presents its grounded failure reply through the ordinary headless reply boundary without calling a player; where the same rejection occurs during host construction before a Boss turn, it shall instead produce the setup diagnostic and exit `1` (verifying [[playbook-cli-20](#playbook-cli-20)]).
The suite shall further fail unless the compiled session Captain's own factory construction rejecting a compatibility declaration during host construction produces that same prefixed setup diagnostic and exit `1` with nothing on stdout; and unless, with a factory that rejects the Captain's construction in place, importing the compiled Captain module — its committed compiled-JavaScript bytes included, outside any source-redirecting test resolution — still succeeds and `run --help` still serves ([[playbook-cli-18](#playbook-cli-18)]) while the first runtime request raises the rejection, because the front ends import that one module statically and an eager module-scope construction would surface the rejection as an uncaught module-load error instead ([slc/link.md](../../slc/link.md#output)) (verifying [[playbook-cli-18](#playbook-cli-18)] and [[playbook-cli-20](#playbook-cli-20)]).

#### playbook-cli-32

Where the live release gate writes top-level configs for its fixture repositories, when the normal
test suite runs, the test suite shall fail unless each of those exact
configs composes through the launcher against the real modules it
enables.
It shall fail unless the workflow config composes against the real CODE, REVIEW, and DECIDE registry modules, defines its named top-level players once, and binds every required role explicitly with the expected shared or independent identity (verifying [[playbook-cli-4](#playbook-cli-4)], [[playbook-cli-8](#playbook-cli-8)], and [[playbook-cli-9](#playbook-cli-9)]).
It shall further fail unless the conversational config composes against
the fixture playbook modules the gate generates from its own sources,
written to the paths that config names, enabling `checklist` and `notes`
under those effective commands with exact empty role maps because neither fixture delegates player work (verifying [[playbook-cli-4](#playbook-cli-4)], [[playbook-cli-8](#playbook-cli-8)], and [[playbook-cli-9](#playbook-cli-9)]).
The gate itself is excluded from `pnpm test` and CI, so without this
check a config-model change would break the release gate silently and
surface only during a manual pre-tag run.

#### playbook-cli-34

Where the test suite launches `playbook` against a config carrying a
top-level `profiles` map, a scalar agent naming a profile, and a
`profile`-bearing agent block, the test suite shall fail unless the
command rewrites that config in place with each agent's settings
inlined and the block's own fields winning over its named profile's,
removes the `profiles` map, leaves every untouched key and the user's
comments intact, records the migration at the top of the file, writes
the pre-migration text unchanged to `<config>.bak`, names both paths on
stderr, and launches.
It shall further fail unless a comment on a scalar agent's own line
survives the rewrite, unless a comment carried on a profile setting's
key reaches every agent that profile fills, whether named by a scalar
or by a `profile`-bearing block, unless a `profile` naming no defined entry exits
non-zero leaving the config byte-identical and writing no backup, and
unless a second launch migrates nothing and
leaves the file byte-identical, and unless a fresh legacy config beside
an existing backup is backed up to the next free `<config>.bak.<n>`
rather than overwriting it (verifying [[playbook-cli-33](#playbook-cli-33)]).
The suite shall fail unless migrated agent values land only under `captain` and top-level `players`, while a config containing legacy `playbooks.<id>.players` rejects without rewriting or selecting whether sessions share (verifying [[playbook-cli-33](#playbook-cli-33)]).

#### playbook-cli-38

When the integration suite exercises configured filesystem registry preparation over synthetic host roots, the suite shall fail unless interactive and headless launches create the same missing `xstate` and `@sublang/playbook` links before import and use only their own single diagnostic prefix; an already-resolvable or already-provisioned module changes nothing; bare and custom specifiers are untouched; `--no-provision`, declared-install refusal, dangling replacement, occupied real or foreign-link refusal, complete-destination prevalidation, and filesystem failures preserve their guard outcomes; the core returns structured notices/errors; and no failed complete-catalog preparation imports any registry or calls an agent (verifying [[playbook-cli-36](#playbook-cli-36)], [[playbook-cli-37](#playbook-cli-37)]).

#### playbook-cli-41

When integration tests exercise both front ends with normalized launch plans, the suite shall verify the following readiness cases:

| Case | Required observation |
| --- | --- |
| Repeated adapters, unreferenced players and raw interactive `--config` | One probe per distinct referenced adapter, none for unused players or the raw launch [[playbook-cli-39](#playbook-cli-39)] [[playbook-cli-1](#playbook-cli-1)]. |
| Usable runtimes | Each of `satisfied`, `untested` and `unknown` permits launch with credentials [[playbook-cli-39](#playbook-cli-39)]. |
| Absent SDK, installed but unusable runtime, below-floor version or rejected probe | Both front ends stop before host construction [[playbook-cli-39](#playbook-cli-39)] and report the actual faults alongside any independent credential failures [[playbook-cli-40](#playbook-cli-40)]. |
| Each runtime failure on interactive launch | Stderr includes the help text and every failing adapter id. The command exits nonzero with a status other than `127` without preparing a managed session or launching a stock tmux-play subprocess [[playbook-cli-6](#playbook-cli-6)]. |
| Each runtime failure on headless launch | `playbook run` prints the complete `playbook run:`-prefixed readiness report on stderr, leaves stdout empty and exits `1` [[playbook-cli-18](#playbook-cli-18)] [[playbook-cli-40](#playbook-cli-40)]. |
| Managed OpenCode SDK and CLI, singly or jointly unavailable | Only the failing runtimes appear, each with its own diagnostic [[playbook-cli-40](#playbook-cli-40)]. |
| Command, host, manual, restart, Node version and unsupported-host guidance | The report preserves Cligent's diagnostic without guessing a repair. A Playbook host repair identifies the running package version and invocation [[playbook-cli-40](#playbook-cli-40)]. |
| Ephemeral npm exec with a mixed lineup | CLI prerequisites precede the re-run. It pins Playbook and all required user-supplied SDKs, including already available ones, without adding the host's SDKs separately [[playbook-cli-40](#playbook-cli-40)]. |
| Headless re-run with stdin | Stdin drains before preparation, import and readiness [[playbook-cli-18](#playbook-cli-18)]. The command preserves argv and quoted stdin, reuses an active `--` and distinguishes a `--` consumed as a `--with` value [[playbook-cli-40](#playbook-cli-40)]. |

#### playbook-cli-42

Where a packed candidate is installed without a top-level `tmux-play` executable, when the model-free installed-CLI gate invokes `playbook --help`, the gate shall fail unless the command resolves `@sublang/cligent/tmux-play` from the candidate's own dependency tree and the package declares the Node `>=20.6.0` floor required by its synchronous `import.meta.resolve` call (verifying [[playbook-cli-7](#playbook-cli-7)] and [[playbook-cli-43](#playbook-cli-43)]).

#### playbook-cli-45

Where REVIEW is enabled in the shared config, when the CLI integration suite sends `/review <request>` through `playbook run`, the suite shall fail unless the shared Captain binds both roles to their explicit player ids, REVIEW reaches its approved terminal result, Captain presents the grounded reply, and no tmux session or presenter is created (verifying [[playbook-cli-44](#playbook-cli-44)]).

### Shared launch configuration verification

#### playbook-cli-47

When the integration suite exercises the shared launch-config pipeline over temporary primary configs, overlays, synthetic schema-4 registries, earlier-schema rejection fixtures, and a selected stored projection and dry-packs the public package, it shall fail unless relative, absolute, file-URL, bare, and custom registry specifiers follow their defined resolution cases; an ordinary reopen drops every non-stored playbook and its additional players before validation or hooks, including malformed additions that would fail a fresh launch; installed-cligent normalization and capability validation of both present fast-mode booleans and of a present subagent model or subagent effort precede every retained preparation/import, with no Playbook-owned adapter support list; all retained preparation precedes every retained import; every consumed imported manifest member is read once before validation and projection; schemas `2` and `3` and missing, malformed, or advertisement-disagreeing shared-factory and bespoke runtime profiles reject before host work; the prepared specifier, registry-authored manifest command, effective command, artifact schema `4`, required roles, concurrent role sets, referenced players, and exact role bindings reach interactive, headless, and stored projections; overlays and legacy-effort normalization leave source files unchanged; absent, literal-false, and literal-true fast mode reach both front ends and execution projections, ordinary reopen refreshes them, structural projection and retained-generation compatibility erase them, and uncertain retry preserves the exact attempted value; an absent, `inherit`, or named subagent model and an absent or present subagent effort reach both front ends and execution projections, ordinary reopen refreshes them, and structural projection erases them; the plan is detached, deeply frozen, JSON-round-trippable, and free of imported functions; execution and presentation projections cannot mutate it; malformed retained host fields, invalid identities or bindings, accessors, sparse arrays, symbols, undefined values, non-finite numbers, cycles, and non-plain objects are rejected before external hooks; readiness derives only from retained referenced agents; the leaf module has no host import and is re-exported compatibly; and the packed file list includes it (verifying [[playbook-cli-46](#playbook-cli-46)]).

#### playbook-cli-95

When the integration suite exercises supplied modules through the shared loader and both front ends, it shall fail unless:

- a config naming no `from` plus a supplied module composes, prepares, and imports that module once and stores it as the catalog's canonical `from`, leaving the config byte-identical [[playbook-cli-94](#playbook-cli-94)] [[playbook-cli-46](#playbook-cli-46)];
- a supplied absolute path, file URL, and bare specifier follow their canonical forms [[playbook-cli-94](#playbook-cli-94)], and a relative path resolves against the invocation's working directory through the CLI [[playbook-cli-96](#playbook-cli-96)];
- a supplied module composes into a fresh managed launch and wins over the file's `from` in `--list`, theme diagnostics, and `playbook run` [[playbook-cli-94](#playbook-cli-94)] [[playbook-cli-96](#playbook-cli-96)], and no consumed `--module` reaches tmux-play or Boss input [[playbook-cli-96](#playbook-cli-96)] [[playbook-cli-1](#playbook-cli-1)];
- a stray id, a relative or malformed loader value, a malformed `from` beside a supplied module, and a playbook with neither each reject before preparation or import [[playbook-cli-94](#playbook-cli-94)] [[playbook-cli-9](#playbook-cli-9)];
- a flag without a value, a pairless or empty-sided flag, a duplicate id, and `--module` during uncertain recovery each exit `1` before preparation or import [[playbook-cli-96](#playbook-cli-96)], and `--module` beside raw `--config` is rejected without a launch [[playbook-cli-1](#playbook-cli-1)];
- a reopen whose config names no `from` takes the stored module through `playbook --session` and `playbook run --session`, an equal supplied module is accepted, a differing one is refused before host work, a supplied module for a current playbook the session does not hold is skipped, including one an overlay adds, and one naming no current playbook is refused before host work [[playbook-cli-22](#playbook-cli-22)] [[playbook-cli-49](#playbook-cli-49)] [[playbook-cli-94](#playbook-cli-94)];
- help lists `--module` in the fresh and selected forms [[playbook-cli-6](#playbook-cli-6)].

#### playbook-cli-48

When the focused headless integration suite exercises argv, stdin, output, and failure boundaries over the actual shared shell/core, it shall fail unless help has no input/config/probe side effect; zero or one positional and `--` follow the exact grammar; stdin drains before prepare/import/readiness; a shipped compiled-Captain turn and deterministic nested CODE-to-REVIEW turn each emit one reply; JSON has only `sessionId` and `reply`; statuses and opt-in telemetry stay on stderr; output awaits persistence and stream backpressure; invalid config and host setup exit `1`; started-turn and zero, multiple, empty reply, or persistence failures exit `2`; the settled shell snapshot and structural plus last-applied execution projections exist before durable hand-off; successful hand-off performs no semantic disposal; and interactive/headless filesystem provisioning is equivalent (verifying [[playbook-cli-18](#playbook-cli-18)], [[playbook-cli-20](#playbook-cli-20)], [[playbook-cli-36](#playbook-cli-36)], [[playbook-cli-46](#playbook-cli-46)]).

#### playbook-cli-50

When the integration suite creates fresh managed interactive and headless sessions and reopens each through both front ends, it shall fail unless a fresh interactive pane child owns the lease and authoritative record read, persists a complete turn-zero settled record before the outer process receives one matching operational line or opens Boss input, a selected child retains the stored id and working directory while applying only a compatible current-config overlay, and either front end preserves the same shell state and player ledger without age, turn-count, completed-root-count, or compatible-retuning limits (verifying [[playbook-cli-22](#playbook-cli-22)], [[playbook-cli-23](#playbook-cli-23)], and [[playbook-cli-49](#playbook-cli-49)]).
The focused suites shall further fail unless catalogs of an earlier artifact schema reject before a host dependency begins, and a live lease naming another logical session reaches no host construction (verifying [[playbook-cli-20](#playbook-cli-20)], [[playbook-cli-23](#playbook-cli-23)], and [[playbook-cli-49](#playbook-cli-49)]).
The suite shall inspect the durable record while a managed turn is blocked in agent work and before reply release, and shall fail unless every nonempty turn exposes its exact uncertain marker first; only one matching `turn_finished`, one matching reply, safe snapshot, and durable settlement begin ordered reply release; abort, terminal mismatch, host failure, or pre-fence settlement failure release no reply and leave the record uncertain unless shared recovery settlement succeeds; a settled interruption leaves the interactive pane ready for another instruction; and a post-fence reply-release or cleanup failure preserves the settled record without rewriting it uncertain even where presentation already began (verifying [[playbook-cli-23](#playbook-cli-23)] and [[playbook-cli-49](#playbook-cli-49)]).
The suite shall signal the outer process before preparation completes, after operational reporting but before native-client hand-off, and after hand-off, and shall fail unless the first two interruption phases open no input, join the child, retire its lease, preserve the primary signal despite cleanup failure, and never attach, while the post-handoff signal retains native client semantics and does not request managed cancellation (verifying [[playbook-cli-49](#playbook-cli-49)]).
The suite shall exercise fresh `--cwd`, selected stored cwd, opening overlays, and the raw and diagnostic stock launch paths, and shall fail unless selected `--cwd`, interactive `--continue`, uncertain recovery flags, a selector combined with raw config, list, or diagnostics, and repeated or combined selectors reject before config resolution, lease acquisition, registry import, or host work, while stock raw and diagnostic exits and signals retain their distinct subprocess behavior (verifying [[playbook-cli-1](#playbook-cli-1)], [[playbook-cli-2](#playbook-cli-2)], [[playbook-cli-6](#playbook-cli-6)], and [[playbook-cli-49](#playbook-cli-49)]).
The focused suite shall fail unless the pane child consumes one schema-versioned `0600` descriptor by a securely held non-symlink inode after validating the required cleanup-authority boolean, carries both boolean values unchanged from managed launch context to direct runner, and validates control basenames, private owner directories, durable-store disjointness, and payload-to-presentation execution match; arbitrary, replaced, multiply linked, symlinked, non-private, overlapping, or mismatched paths shall run no host work and shall not unlink caller-chosen data (verifying [[playbook-cli-49](#playbook-cli-49)]).
The focused suite shall fail unless selected and fresh current registry drift rejects under the child-owned lease before Captain host work or turn-zero publication; complete retained-catalog preparation precedes any import; each exact prompt receives one matching reply and terminal fence; runtime disposal precedes lease release; cleanup-incomplete hosts quarantine ownership; child cleanup precedes signal re-raise; and the packed private child leaf remains neither a public export nor an additional executable (verifying [[playbook-cli-23](#playbook-cli-23)] and [[playbook-cli-49](#playbook-cli-49)]).

#### playbook-cli-52

When the persistence integration suite exercises retained generations through real record files, the real Captain shell, both front-end settlement callers, and successive leases, the suite shall fail unless a nested root-to-leaf stack, its optional nonblank root-state description and both call-bridge halves round-trip together in a detached, token-free generation even when local job hints exist across settlement, host and runtime disposal, reread, uncertain retry, and exact discard; a generation omitting the description remains valid; a record without the map remains selectable and restores byte-exactly after discard; a later settlement replaces only its named root; shell-derived clean completion clears only its named root; malformed, final, nonquiescent, cyclic, duplicate, unknown, dangling, or legacy-artifact stacks and duplicate or malformed updates reject without settlement; and pre-rename or post-rename durability faults expose only a complete old or new snapshot-generation unit (verifying [[playbook-cli-23](#playbook-cli-23)] and [[playbook-cli-51](#playbook-cli-51)]).

#### playbook-cli-54

When the persistence integration suite selects cross-session predecessors through real record files and successive exclusive leases, the suite shall fail unless settled, uncertain, different-directory, deterministic-tie, malformed, unsafe, unknown-schema, nonresumable, member-less, explicitly empty, and live-leased boundaries prove exact newest-predecessor selection; invalid discovery records and a newest settled same-working-directory nonresumable boundary, including a session saved by an earlier Playbook, shall remain byte-exact, be reported once, publish the empty fresh target, and never fall through to an older nonempty map; older same-working-directory and different-directory nonresumable boundaries shall remain byte-exact, be reported once across initial discovery and authoritative rescan, and permit transfer from a newer resumable predecessor; an empty or live newest valid predecessor shall likewise never fall through, the live case shall publish an empty fresh target without changing either source, and foreign or permission-unknown ownership shall still fail closed (verifying [[playbook-cli-23](#playbook-cli-23)] and [[playbook-cli-53](#playbook-cli-53)]).
The suite shall further fail unless a nested multi-root map moves whole and detached into an absent fresh target while preserving every generation identity and every unrelated record member; source then target shall advance monotonically under a tied or regressed clock, leave the target as the selected predecessor, and restore that target boundary exactly after a later uncertain marker is discarded; guarded initialization shall decline every exercised root-envelope and missing descendant catalog mismatch with the source byte-exact and an empty target, every permitted Captain, player, tuning, descendant-option, role-binding, command, and intent difference shall remain accepted, target reuse or owner loss shall reject under authoritative reread, predecessor disappearance or supersession shall decline with an empty newest target, and two contenders shall transfer at most one copy (verifying [[playbook-cli-49](#playbook-cli-49)], [[playbook-cli-51](#playbook-cli-51)], [[playbook-cli-53](#playbook-cli-53)], and [[playbook-cli-55](#playbook-cli-55)]).
At the four publication fault boundaries, the suite shall fail unless a source pre-publication failure leaves the source byte-exact and target absent, a source post-publication durability failure leaves the source cleared and target absent, a target pre-publication failure restores the source byte-exact and leaves the target absent, and a target post-publication durability failure leaves the source cleared and complete map at the target, with every visible record valid, at most one transferable owner, no temporary-file leak, and no partial success (verifying [[playbook-cli-23](#playbook-cli-23)] and [[playbook-cli-53](#playbook-cli-53)]).
With valid source Captain and job-player hints, the suite shall verify that the exact new source checkpoint carries the Captain hint and the hints of jobs still live or retained there, and drops hints for jobs surviving only in the target; the fresh target receives the portable retained work without either kind of hint and starts fresh player calls when it adopts that work [[playbook-cli-53](#playbook-cli-53)].
The suite shall also fail unless a post-publication durability failure for an intentional empty target reports failure while preserving that complete visible target, and exact empty-target abandonment rechecks ownership immediately before deletion (verifying [[playbook-cli-23](#playbook-cli-23)] and [[playbook-cli-53](#playbook-cli-53)]).

#### playbook-cli-56

When the focused front-end suites exercise retained generations through real Captain-session records and the shared shell boundary, they shall fail unless selected and uncertain-retry headless records use their own nonempty maps before resumption, a member-less record remains continuable with one empty-map installation, a fresh launch first publishes either its intentional empty boundary or complete transferred map through guarded initialization, fresh and selected managed launches install exactly once before initialization returns, both fresh front ends remain usable while the newest settled predecessor lease is live or an invalid record or a session saved by an earlier Playbook coexists, an invalid file is diagnosed once, a nonresumable one not at all, and each is left unchanged, the managed suite installs the empty map and leaves an older retained generation unchanged when a session saved by an earlier Playbook is the newest settled same-working-directory boundary, deterministic predecessor-envelope drift continues with no offer while preserving the source generation, cleanup-safe construction failure omits only that offer while preserving its durable generation for a later process, and each of a fatal pre-marker headless failure, a managed initialization failure before readiness can be published, and a child-won managed readiness claim retracts only an unchanged owned empty target while preserving any transferred target and ownership outcome (verifying [[playbook-cli-22](#playbook-cli-22)], [[playbook-cli-23](#playbook-cli-23)], [[playbook-cli-49](#playbook-cli-49)], [[playbook-cli-53](#playbook-cli-53)], and [[playbook-cli-55](#playbook-cli-55)]).
The managed lifecycle suite shall further fail unless child-won abandonment retracts the exact empty fresh target after runtime disposal, outer-won readiness preserves it after launcher coordination cleanup and detached EOF, and a readiness-witness collision cancels without an operational line or attachment (verifying [[playbook-cli-23](#playbook-cli-23)], [[playbook-cli-49](#playbook-cli-49)], and [[playbook-cli-55](#playbook-cli-55)]).
The headless and managed cross-process suites shall further fail unless an installed offer leaves exact explicit `/command` input on the fresh-start path without adoption and a later bare continuation reaches the shared Captain's advertised-offer arbitration, adopts the retained runtime without calling its initial entry point, and persists the newly adopted stack (verifying [[playbook-cli-55](#playbook-cli-55)]).

### Package surface coverage

#### playbook-cli-62

When the package-surface suite dry-packs the candidate, it shall fail unless the machine-identity module is present while the exact package exports — `./machine-identity` among them with the declaration and named exports of [[playbook-cli-98](#playbook-cli-98)] — and the executable map remain as declared (verifying [[playbook-cli-98](#playbook-cli-98)]).

### Machine identity coverage

#### playbook-cli-99

When the machine-identity integration suite runs against isolated state directories and real child processes, it shall fail unless: two processes resolving an absent identity at once end with one tagged value and one complete file [[playbook-cli-97](#playbook-cli-97)]; a second resolution in a process returns the value read first [[playbook-cli-97](#playbook-cli-97)]; excess permissions on a qualifying directory and file are tightened to `0700` and `0600` and a symlink, an extra hard link, or a foreign owner makes the identity unavailable [[playbook-cli-97](#playbook-cli-97)]; an unreadable or malformed file is left byte-identical and refused with the file and reason named under the facade's `code` [[playbook-cli-98](#playbook-cli-98)]; a session lease publishes the tagged value in `hostname` and refuses to publish while the identity is unavailable [[playbook-cli-23](#playbook-cli-23)]; a store refused for a malformed file publishes the repaired value at its next lease [[playbook-cli-97](#playbook-cli-97)]; a legacy host-name owner on this machine is reclaimed and one on another machine refused under the legacy rule [[playbook-cli-23](#playbook-cli-23)]; a value that begins like the tag but fails its form is refused as unverifiable [[playbook-cli-23](#playbook-cli-23)]; and `isMachineIdentity` and `machineIdentityPath` answer exactly as declared [[playbook-cli-98](#playbook-cli-98)].

### Shared session store coverage

#### playbook-cli-79

Where the shared-session-store positive compatibility suite runs against the repository, it shall fail unless every case satisfies its required evidence:

| Case | Required evidence |
| --- | --- |
| Facade exports and capabilities | The module retains `RECORDS_STREAM_VERSION`, `defaultSessionsDir`, `openSessionStore` and their published types, and exports the shared lifecycle, codecs and management surface without a default export; one `defaultSessionsDir()` call with `SPEX_HOME` set and a second call after clearing it and changing `HOME` return their respective call-time defaults rather than one import-time value; the version and every call signature equal [[playbook-cli-73](#playbook-cli-73)]; and the own-member sets of an opened store and acquired narrow lease equal respectively `sessionsDir`, `list`, `read`, `readStream`, `acquire` and `sessionId`, `ownerToken`, `append`, `readStream`, `streamStatus`, `release`, with no lifecycle, validator, staging, publication, or retirement member reachable. The module graph shall prove the facade and both front ends depend on one private store and validator definition rather than parallel implementations ([[playbook-cli-73](#playbook-cli-73)]). |
| Summary listing and reading | `list()` returns exactly `sessions` and `skipped`; each valid row and direct `read()` result is one detached frozen summary with exactly `schemaVersion`, `sessionId`, `state`, `cwd`, and `updatedAt`; each skipped canonical manifest is reported with exactly `sessionId` and nonempty `reason` identifying the exercised validation or cutover failure without aborting other rows; a valid token-free manifest accompanied by local Captain/player hints exposes no credential, snapshot, projection, recovery, or retained-generation data at any depth; direct reading rejects a below-schema record; and stream-only or foreign-sidecar files remain unlisted and byte-identical ([[playbook-cli-73](#playbook-cli-73)]). |
| Replay declarations and results | A strict declaration consumer passes an interface-typed observed record with no string index signature directly to `append(record, role?)` without a cast, receives `Promise<void>`, and can supply neither envelope version nor sequence; the awaited successful runtime result is exactly `undefined`; read entries use only the declaration-owned recursive JSON types and have exactly `v`, `seq`, optional `role`, and `record`. Omitted read options and exact `{afterSeq}` select the required full prefix and suffix; the lease-free result has exactly `entries` and numeric `lastReadableSeq`; a successful lease-bound read has those keys plus numeric `lastDurableSeq` and boolean `incomplete`; numeric `streamStatus()` and `release()` results have exactly those three live keys; and unavailable status has exactly both sequence keys null and `incomplete: true`, while unavailable lease reading rejects ([[playbook-cli-73](#playbook-cli-73)], [[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-82](#playbook-cli-82)], [[playbook-cli-83](#playbook-cli-83)]). |
| Both front ends | Two successive turns through the headless run observer and through the managed pane child's forwarded host observer list create the session's replay log; shared reading replays every observed record in order, including player prompts and events, with sequences contiguous from `1` across both turns and envelope `role` present on each unambiguously trace-associated player record and absent from other records; nested sessions may reuse one runtime-local call id without cross-association, and a rejected overlapping same-player start/finish pair does not clear the outer frame; reply, settlement, buffered stdout, and buffered stderr are unchanged ([[playbook-cli-74](#playbook-cli-74)], [[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-77](#playbook-cli-77)]). |
| Fixture and sanitizer | Recursive sanitization removes every `resumeToken`, string-valued `resume`, and own enumerable undefined-valued object member while preserving `resume: false`, and rejects an undefined array element; an opaque record with an unknown `type` and additional JSON-valued members round-trips unchanged; and the checked-in cross-repository fixture parses and rewrites to semantically equal envelopes with one terminating line feed per envelope regardless of JSON member order or source-checkout mode, including a role-omitting record whose role remains derivable from its trace ([[playbook-cli-74](#playbook-cli-74)], [[playbook-cli-75](#playbook-cli-75)]). |
| Private hints in replay | Appending known observed records from a checkpoint with distinct sentinel values in in-memory `playerResumeTokens` and local hints leaves all sentinels and private hint objects absent from the portable replay bytes while preserving the observed record's public data [[playbook-cli-75](#playbook-cli-75)]. |
| Checkpoint progression | Acquiring against an absent or empty stream initializes both reported sequence values to `0`, acquiring against an existing valid complete prefix seeds both to its final sequence, each facade append advances only `lastReadableSeq`, a successful private settlement checkpoint advances `lastDurableSeq` to it, later appends again advance only readability, and a normal facade release directly proves its pending content synchronization before returning final status with both values equal and `incomplete: false` ([[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-83](#playbook-cli-83)]). |
| Independent follower | Absent and empty streams each return no entries with exactly `lastReadableSeq: 0`; an independent reader then first validates a nonempty complete prefix, and across successive headless-style writer leases that each append a complete line and retire, every monotonic read validates only the bytes after its cached position and opens only the last segment again, despite canonical lease turnover, returns exactly the requested suffix with `lastReadableSeq` equal to the whole prefix's final sequence, exposes no durable-sequence or incomplete-state member, and performs no canonical-lease read; acquiring the lease after that follower read still rescans from byte zero rather than seeding from follower state ([[playbook-cli-82](#playbook-cli-82)], [[playbook-cli-83](#playbook-cli-83)]). |

#### playbook-cli-80

Where the shared-session-store negative and recovery compatibility suite runs against the repository declarations, real filesystem, and front-end boundaries, it shall fail unless every case satisfies its required evidence:

| Case | Required evidence |
| --- | --- |
| Reader rejection | A missing or unknown envelope version, missing required or unknown envelope member, missing or non-object `record`, non-string `role`, nonpositive, duplicate, missing, or noncontiguous sequence, malformed completed line, symlink or non-regular stream, wrong stream mode, or non-private or symlinked sessions directory rejects without returning a partial history or mutating the stream and leaves every unrecognized host sidecar byte-identical ([[playbook-cli-73](#playbook-cli-73)], [[playbook-cli-74](#playbook-cli-74)], [[playbook-cli-82](#playbook-cli-82)]). |
| Facade closure and arguments | A strict declaration consumer shall fail when importing a default or any name outside the exact export set, reaching any omitted store or lease member, reading any non-summary manifest field, reading durability or incompleteness from a lease-free result, supplying a caller-controlled envelope version or sequence argument to `append`, or assigning a primitive append input; an exact read option object with its own `afterSeq: undefined` data member shall return the same full-prefix result as omission, while the runtime shall reject a nonabsolute `openSessionStore` directory, a malformed session id, and a read option object with an unknown member, a negative, non-safe-integer, or beyond-prefix `afterSeq`, without exposing a partial result ([[playbook-cli-73](#playbook-cli-73)], [[playbook-cli-82](#playbook-cli-82)]). |
| Facade append classification | On separate fresh numerically initialized leases for every case, `null`, another JavaScript primitive, a callable, a JSON-safe array, and a valid record paired with an empty or non-string role shall each reject only to the caller before sanitization, sequence assignment, or writing, leave the file and exact live status unchanged, write no diagnostic, and allow a corrected valid append to resolve `undefined` at the unconsumed next sequence. By contrast, on their own separate fresh numerically initialized leases, a `Date` and a plain cyclic record shall each reject because sanitization cannot produce a JSON-safe record, leave the file and both sequence boundaries unchanged, set `incomplete: true`, suppress a later valid append, and write no facade diagnostic; a successor lease shall accept the unchanged clean prefix with no inherited latch and reuse the unconsumed next sequence ([[playbook-cli-73](#playbook-cli-73)], [[playbook-cli-75](#playbook-cli-75)], [[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-83](#playbook-cli-83)], [[playbook-cli-84](#playbook-cli-84)]). |
| Facade append concurrency | On one numerically initialized unlatched lease at sequence `N`, the suite shall hold a first valid append before its write, invoke a second valid append without awaiting the first, invoke `release()` without awaiting either append, and then invoke a third valid append. While the first remains held, the second append and release shall remain pending and the third shall reject before argument validation, sanitization, sequence assignment, or I/O without changing the file or live status; after the first is unblocked, the first two promises shall each resolve `undefined`, their distinguishable records shall be written at `N + 1` and `N + 2` in invocation order, and release shall wait for both, checkpoint through `N + 2`, retire canonical ownership, return exactly `{lastReadableSeq: N + 2, lastDurableSeq: N + 2, incomplete: false}`, and permit no later append or checkpoint through that lease. On a separate fresh lease starting at `N`, the suite shall hold a first admitted append immediately before an injected pre-byte write failure, invoke another valid append and release while both are demonstrably pending behind that call, and then trigger the failure; the first promise shall reject and latch, the queued successor shall resolve `undefined` without writing, and release shall drain both calls, retire ownership, and return exactly `{lastReadableSeq: N, lastDurableSeq: N, incomplete: true}` rather than inherit the append rejection ([[playbook-cli-23](#playbook-cli-23)], [[playbook-cli-73](#playbook-cli-73)], [[playbook-cli-74](#playbook-cli-74)], [[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-83](#playbook-cli-83)]). |
| Retired facade lease | After a numeric final release and separately after an unavailable null-boundary final release, the suite shall acquire a successor canonical lease before exercising the retired facade handle. The retired handle's `streamStatus()` shall synchronously return exactly its cached final status without I/O, its repeated `release()` shall resolve exactly that status without another checkpoint, ownership probe, retirement, or filesystem I/O, and its `readStream()` shall reject before option validation or I/O; those calls shall leave the stream byte-identical and successor ownership intact so that the successor's own release still succeeds ([[playbook-cli-23](#playbook-cli-23)], [[playbook-cli-73](#playbook-cli-73)], [[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-83](#playbook-cli-83)]). |
| Facade expected control flow | For a canonical id with no Playbook manifest, direct `read()` shall reject an `Error` whose `code` is exactly `PLAYBOOK_SESSION_NOT_FOUND`, while an absent `readStream()` shall return exactly empty entries and `lastReadableSeq: 0` and `acquire()` shall remain usable; a valid stream written through that manifestless lease shall replay normally through `readStream()` and remain unlisted, while a malformed or unsafe directory or manifest shall not carry the not-found code. A competing acquisition against a verified-live current-host owner, a valid foreign-host owner, and a valid foreign-host or verified-live current-host winner observed after a publication race shall each reject an `Error` whose `code` is exactly `PLAYBOOK_SESSION_LEASE_ACTIVE` and preserve that owner, while a malformed or unsafe directory or lease, a current-host owner with an indeterminate process probe, an invalid argument, and a storage fault shall carry neither facade code; no assertion shall depend on error class, name, message, or any other property ([[playbook-cli-23](#playbook-cli-23)], [[playbook-cli-73](#playbook-cli-73)], [[playbook-cli-82](#playbook-cli-82)], [[playbook-cli-83](#playbook-cli-83)]). |
| Writer initialization | After the canonical private directory and lease have passed [[playbook-cli-23](#playbook-cli-23)], each malformed completed envelope or payload, unknown version, invalid sequence, unreadable stream, symlink, non-regular stream, or wrong stream-file mode makes replay-writer initialization leave the stream byte-identical, suppress every replay append and checkpoint, and report exactly `{lastReadableSeq: null, lastDurableSeq: null, incomplete: true}` while the replay handle remains available for status and canonical release with the channel-specific warning; continuation refuses before work when the manifest cannot validate its required replay prefix; store and lease stream reading still reject without partial history, release returns that unavailable status, and each successor reopening the unchanged invalid stream reproduces the unavailable state and signals once through its own channel, while an invalid underlying sessions directory or canonical lease instead retains the existing fail-closed pre-work behavior ([[playbook-cli-74](#playbook-cli-74)], [[playbook-cli-83](#playbook-cli-83)], [[playbook-cli-84](#playbook-cli-84)]). |
| Fail-soft writer | Where either front end observes an entry that cannot become JSON-safe or a stream append, new-segment name synchronization, content checkpoint, or release checkpoint fails, the turn, reply, successful private settlement, and otherwise valid release still complete; the readable file remains a clean contiguous prefix; no later replay append or checkpoint occurs; the live read returns every complete line through `lastReadableSeq` while both read and status report `incomplete: true` and the unchanged `lastDurableSeq`; complete lines visible at the failure boundary are not rolled back; and a release-checkpoint failure returns that final incomplete status ([[playbook-cli-75](#playbook-cli-75)], [[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-77](#playbook-cli-77)], [[playbook-cli-83](#playbook-cli-83)]). |
| Degradation signaling | At failed replay initialization and each injected sanitization, append, segment-name synchronization, content-checkpoint, and release-checkpoint boundary, headless with a writable sink adds only its exact warning to stderr with stdout unchanged, while managed writes nothing raw to stderr and delivers exactly one presentation-only status through the forwarded gate. A managed source-record failure shall be exercised with an open presenter text block and shall flush and present the triggering source content before the warning status and every later record after it; initialization, settlement, and release warnings shall occur at their completed lifecycle boundaries; the synthetic status shall carry the exact type, null turn, timestamp, omitted data, and message of [[playbook-cli-84](#playbook-cli-84)] and shall never enter replay. Later suppressed work shall add no duplicate, a successor lease shall signal once again, and headless-sink or managed-gate failure shall be swallowed without retry or any changed turn or lifecycle outcome ([[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-77](#playbook-cli-77)], [[playbook-cli-83](#playbook-cli-83)], [[playbook-cli-84](#playbook-cli-84)]). |
| Facade degradation | Through the facade alone, unavailable initialization and an injected post-validation stream-write failure expose only their required live and release status, suppress later replay work, and write no diagnostic to stdout or stderr; presentation remains the external caller's responsibility ([[playbook-cli-73](#playbook-cli-73)], [[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-83](#playbook-cli-83)], [[playbook-cli-84](#playbook-cli-84)]). |
| Follower cursor invalidation | Replacement or truncation below a validated complete-line offset invalidates the incremental cursor and starts validation from byte zero, while canonical-lease turnover alone does neither; replacement or truncation during a read restarts from one snapshot or rejects; a torn tail is reread from its preceding complete-line boundary; an invalid new suffix or an observed rollback rejects without a partial result or cursor advancement; and no result combines file generations ([[playbook-cli-82](#playbook-cli-82)]). |
| Log follower cursor | On a real session after one complete read, a read after each further append through a new writer lease opens only the last segment, as counted through injected filesystem operations, and returns exactly the appended entries; a log truncated below a live follower's position rejects in that store while a new store accepts the retained prefix ([[playbook-cli-82](#playbook-cli-82)]). |
| Torn tail and successor | A lease-free read omits an unfinished final line and leaves every byte unchanged; writable acquisition truncates that line beyond the bound prefix and continues one past the last complete line, while a damaged complete line or bound prefix remains byte-identical and unavailable, and a session in an earlier storage format refuses acquisition with its bytes unchanged. Append without exact ownership is refused without consuming a sequence or latching a clean writer; an independent follower of a latched writer sees every intact complete line but no writer-live status; a new lease verifies the actual retained prefix and seeds both sequence values without inheriting a prior process's latch, while persisted manifest incompleteness still refuses continuation ([[playbook-cli-74](#playbook-cli-74)], [[playbook-cli-76](#playbook-cli-76)], [[playbook-cli-82](#playbook-cli-82)], [[playbook-cli-83](#playbook-cli-83)]). |

#### playbook-cli-81

Where a config sets `sessions`, the suite shall fail unless both front ends resolve and use that one directory before selecting any record, every resolution case holds — unset default, `~` expansion with `~user` rejected, absolute, dot-relative and bare-relative against the primary config directory, overlay override, injected-store precedence, and fail-closed launch on an unusable directory — non-launching `playbook --list` rejects an authoritative malformed locator value yet prints the catalog without inspecting a syntactically valid locator's unusable resolved directory, the existing managed-child sessions-directory descriptor carries the resolved value unchanged, and the persisted record's structural and execution projections carry no `sessions` member ([[playbook-cli-78](#playbook-cli-78)]).

### Portable session, tuning and local entry coverage

#### playbook-cli-93

When the integration suite runs the real CLI against a store containing application-created portable sessions and sessions in an earlier storage format, it shall verify the shared storage flow:

- compatible continuation among skipped nonresumable histories [[playbook-cli-22](#playbook-cli-22)];
- fresh creation [[playbook-cli-23](#playbook-cli-23)];
- conversion of the configured directory through overrides without provider work [[playbook-cli-92](#playbook-cli-92)];
- continued headless and interactive launches refuse invalid replay, required context and path boundaries before module import or host work [[playbook-cli-22](#playbook-cli-22)] [[playbook-cli-49](#playbook-cli-49)].

#### playbook-cli-103

When integration tests normalize, project, and reopen independent Ultracode tuning, the suite shall verify this case matrix under [[playbook-cli-102](#playbook-cli-102)]:

| Case | Required observation |
| --- | --- |
| Claude with enabled Ultracode at `high` or disabled Ultracode beside the legacy shorthand | Both selections survive normalization and host/session execution projection; ordinary reopening can disable Ultracode without changing structure or effort. |
| Other adapter, disabled Ultracode | Execution and session-agent projections preserve false, while the host projection omits the unsupported field. |
| Malformed boolean | Normalization and stored projection validation reject the value. |

#### playbook-cli-104

When integration tests seed with a separate model environment, the suite shall verify adapter credentials remain independent, omitted model-home scope reads no user settings, and explicit local-user and approved seat scopes suppress Codex defaults on a private route (verifying [[playbook-cli-100](#playbook-cli-100)]).

#### playbook-cli-108

When the packed Playbook CLI is installed and exercised through its npm command entry on macOS, native Windows and Linux, the acceptance suite shall verify registration of an existing SLC order-check entry, listing its declared command and immediately running it on the sample CSV with the shared Captain on an unavailable Claude configuration and real Codex `gpt-6.2-sol` as both the role and result-assessing Captain [[playbook-cli-105](#playbook-cli-105)], [[playbook-cli-106](#playbook-cli-106)], [[playbook-cli-107](#playbook-cli-107)].
Each run shall report `PAID_COUNT=2 PAID_TOTAL_CENTS=3500` and its evidence shall identify the adapter and model actually used for both calls.
The suite shall verify a relative path containing spaces and Chinese characters, repeated registration, an id collision, an effective-command collision and an invalid entry, preserving the existing catalog, players and Captain on success and the original config bytes on failure.
The metadata cases shall cover both runtime profile kinds, differing workflow ids and commands, zero or several roles, non-ASCII role ids, declared concurrent roles, and invalid manifest fields under the shared registry contract [[playbook-cli-46](#playbook-cli-46)].
