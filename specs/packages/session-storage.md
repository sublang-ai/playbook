<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# session-storage: Shared Durable Sessions

## Intent

This package defines the portable session format, local provider hints and lifecycle shared by interactive CLI, headless CLI and embedding hosts under [DR-049](../decisions/049-portable-session-contract.md).
A **session bundle** consists of its manifest file, its replay log and the blob parts they reference, and its declared immutable asset files; all are required for portability.
**Closed** JSON objects permit only the declared fields.
History requires neither a provider conversation nor an application's project registry.

## External Behavior

### session-storage-1

The session store shall use these locations and files for each session's canonical lowercase UUID:

- the default is `sessions/` under Spex home, selected by nonempty `SPEX_HOME` or otherwise `~/.spex`;
- the shared configuration's `sessions` value selects another directory; an explicitly injected store takes precedence over that value [[playbook-cli-78](playbook-cli.md#playbook-cli-78)];
- hosts do not migrate the former `${XDG_STATE_HOME:-~/.local/state}/playbook/sessions` default, which stays unchanged ([DR-111](../decisions/111-a-session-is-a-manifest-and-a-replay-log.md)).

| File | Contents | Portability |
| --- | --- | --- |
| `<id>.json` | Manifest file holding the logical manifest [[session-persistence-1](session-persistence.md#session-persistence-1)] | Portable |
| `<id>.replay/`, `<id>.blobs/` | Replay log segments and blob parts [[session-persistence-2](session-persistence.md#session-persistence-2)] [[session-persistence-3](session-persistence.md#session-persistence-3)] | Portable |
| `<id>.assets/` | Immutable content and descriptors [[session-storage-18](#session-storage-18)] | Portable |
| `<id>.hints.json` | Provider hints [[session-storage-6](#session-storage-6)] | Local, ignored by Git |
| `.<id>.lock/` and its staging/retired directories | Existing writer lease [[playbook-cli-23](playbook-cli.md#playbook-cli-23)] | Local, ignored by Git |
| `.legacy-sessions/<id>/` beside the sessions directory | A converted session's former files [[session-storage-10](#session-storage-10)] | Local, outside the session namespace and sync |

- on Windows, private entries retain opened-handle identity checks without directory `fchmod` or directory `fsync` and qualify only by the Windows private-entry admission [[session-storage-26](#session-storage-26)], refusing any other ACL without changing its contents or ownership;
- manifests and hints use the same private regular-file and atomic writing rules as replay [[playbook-cli-74](playbook-cli.md#playbook-cli-74)]; opening prepares permissions before strict reads or granting a lease:
  - on POSIX, only the current-user-owned, non-symlink session directory and its current-user-owned single-link regular manifest, segment, blob and hint files and their directories qualify; verified file handles restrict directories to `0700` and files to `0600`, removing permissions only;
  - wrong ownership, links, special files, insufficient owner permissions or failed verification block opening, and a store that met a block prepares again at its next operation; preparation changes no content, ownership or lease metadata;
  - ordinary readers and leases retain their strict privacy checks; a private Git umask avoids exposure before opening.
- all hosts record the normalized absolute working directory as `cwd`; the format needs no Spex project ID or registry access.

### session-storage-26

Where the host runs on native Windows, every private-entry check shall admit an entry only when the current user, LocalSystem (`S-1-5-18`) or built-in Administrators (`S-1-5-32-544`) own it and its descriptor grants no other principal a right to change it ([DR-098](../decisions/098-native-windows-private-storage.md), [DR-100](../decisions/100-windows-private-storage-admits-read-grants.md)):

| Allow entry for another principal | Admission |
| --- | --- |
| Holds none of `0x2`, `0x4`, `0x10`, `0x40`, `0x100` (data, append or child, extended attributes, child deletion, attributes), `0x10000` (delete), `0x40000` (write descriptor), `0x80000` (write owner), `0x2000000` (maximum allowed), `0x10000000` (generic all) or `0x40000000` (generic write) — e.g. read, execute and synchronize `0x1200A9` | admitted |
| Holds any of them | refused |

- allow entries for the trusted principals and deny entries are admitted whatever their rights;
- owner and descriptor facts that are unsupported or incomplete, an absent descriptor or an unsupported entry type refuse; the volume need not be local;
- the check never changes the entry's descriptor, contents or ownership.

### session-storage-2

The store shall represent its logical manifest as a closed schema-version-8 JSON object with these common fields and exactly one state variant:

| Field | Content |
| --- | --- |
| `schemaVersion`, `kind` | `8`, `"captain-session"` |
| `sessionId`, `cwd` | Canonical UUID matching the filename; normalized absolute working directory |
| `createdAt`, `updatedAt` | Canonical ISO UTC timestamps; creation time stays fixed, each forward update has a later time |
| `replay` | Exactly `{seq,sha256,incomplete}` under the checkpoint rule [[session-storage-4](#session-storage-4)] |
| `assets` (optional) | Exactly `{version:1,entries}`; unique asset references naming the complete owned immutable assets [[session-storage-18](#session-storage-18)] |
| `contextSeq` | Positive safe integer no greater than `replay.seq`, naming the applicable context [[session-storage-5](#session-storage-5)]; `null` only in history-only state lacking context |
| `state: 'settled' \| 'uncertain'` | `structuralProjection`, `lastAppliedExecutionProjection`, `snapshot`; optional `retainedGenerations`; `uncertain` present exactly in uncertain state |
| `state: 'history-only'` | Nonempty string `reason`; no executable recovery fields |

- uncertain `progress` stores the runtime-owned position and immutable step starts/results, validated against the preceding settled controller [[recovery-18](recovery.md#recovery-18)];
- configured skill locators remain mutable execution fields under [[playbook-cli-4](playbook-cli.md#playbook-cli-4)], with an omitted list interpreted as empty; persisted locators do not add skill content to the bundle;
- executable fields preserve the structural/execution projections, uncertainty, settlement and snapshot relationships of the durable Captain contract [[playbook-cli-23](playbook-cli.md#playbook-cli-23)], in their token-free storage form [[session-storage-7](#session-storage-7)]; stored state never implies lease ownership.
- the version number is the whole promise of compatibility: a release restores what an earlier one saved under the current number, or takes a new number ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)); all writers of one store upgrade together [[release-35](release.md#release-35)], and an older host of the same number is promised neither history nor deletion support;
- a history-only session receives no execution lease; only the management lease that deletes it is granted [[session-storage-12](#session-storage-12)];
- unknown manifest or nested recovery versions remain byte-for-byte unchanged; they allow history viewing and deletion with a lease, but no execution or silent downgrade.

### session-storage-30

When the store reads a logical manifest of schema version 7, it shall present it as a history-only manifest of the current version [[session-storage-2](#session-storage-2)] and leave its files byte-for-byte unchanged except by deletion [[session-storage-12](#session-storage-12)] ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)):

- the presented manifest carries the stored identity, working directory, times, `replay`, `contextSeq` and `assets`, and as `reason` the stored one of a history-only manifest or otherwise `This session was saved by an earlier Playbook. Its history can be read; it cannot be continued.`;
- these members are validated as any manifest's are, and every other stored member is left unread;
- the session is listed, read, validated and exported as history, an export carrying the stored bytes;
- no execution lease is granted for it, as for no history-only session [[session-storage-2](#session-storage-2)], so continuing, retrying, discarding, adopting from it and every write to its replay, context or assets is refused with that reason, and its presence hinders no other session beyond its place in the predecessor order [[playbook-cli-53](playbook-cli.md#playbook-cli-53)].

### session-storage-3

Every host shall preserve the frozen v1 replay envelope and removal of provider tokens [[playbook-cli-74](playbook-cli.md#playbook-cli-74)] [[playbook-cli-75](playbook-cli.md#playbook-cli-75)]:

- valid unknown kinds and headerless records count in sequence and digest checks;
- only `v`, `seq`, optional string `role`, and object `record` are envelope fields; v1 does not require `type` or `timestamp` inside `record`;
- portable validation rejects structured provider continuation fields; history recorded before that rule stays readable without rewriting its bytes;
- presentation skips unsupported records without reporting damage; new context and reset kinds require their declared headers [[session-storage-5](#session-storage-5)] [[session-storage-8](#session-storage-8)];
- the shared history reader returns the valid newline-terminated prefix and reports the first damaged boundary without modifying the file; an incomplete final line waits for completion;
- new writers emit context records only after all host readers implement these rules.

### session-storage-4

When saving a session checkpoint, the shared lifecycle shall identify its exact durable replay prefix as `{seq,sha256,incomplete}`:

- `seq` is a nonnegative safe integer naming the last included record;
- `sha256` is lowercase hexadecimal SHA-256 of the exact UTF-8 bytes through that record's terminating LF;
- sequence zero hashes zero bytes; no JSON reserialization, whitespace normalization or line-ending conversion before hashing;
- replay is synced before publishing its checkpoint manifest; later presentation records cannot prove a newer recovery boundary;
- replay failure preserves the last proven prefix and sets `incomplete:true` in the next durable manifest; recovery and uncertainty remain independently durable;
- a digest mismatch, missing referenced history, saved incompleteness or unsupported required context blocks continuation while retaining readable history;
- a new lease cannot clear saved incompleteness merely because the current bytes parse; only explicit validated repair may establish a replacement checkpoint;
- releasing a lease saves any newly detected incompleteness first; a failed save reports failure and retains ownership until safe recovery or process death;
- failure to save recovery before an external action blocks that action; failures after actions preserve uncertainty and never authorize repeating those actions.

### session-storage-5

Before presenting events under a new execution configuration, the writer shall persist one immutable replay context record with exactly `{type:'session_context',timestamp,contextVersion:1,captainId,configuration,graphs,initialVisible}`:

| Member | Contract |
| --- | --- |
| `timestamp` | Finite numeric Unix milliseconds |
| `captainId` | Captain runtime UUID |
| `configuration` | Complete token-free schema-2 execution projection: Captain, ordered players, catalog and exact role bindings [[playbook-cli-23](playbook-cli.md#playbook-cli-23)] |
| `graphs` | One `{playbookId,graph}` per catalog member; `graph:null` means unavailable, never inferred from a later module |
| `initialVisible` | Unique array of player IDs from that configuration |
| Graph | Exactly `{initial,nodes,edges}`; `initial` names a node |
| Node | Exactly `{id,kind,tags,parent?,role?,description?}`; unique string ID; `kind:'state' \| 'final'`; string-array tags; optional strings; parent names a node without cycles |
| Edge | Exactly `{id,from,to,event}`; unique string ID; endpoints name nodes; empty event means an always transition |

- each new supported presentation record includes `contextSeq` inside `record`, referencing an earlier context; the envelope is unchanged;
- each executable checkpoint references its applicable context; older events lacking references retain their original presentation without invented historical graphs;
- graph activity and summaries derive from events, while stored settings and graphs remain immutable even if installed modules change;
- an unknown context version may be skipped for presentation but cannot satisfy a required recovery reference.

### session-storage-6

The hint store shall write `<id>.hints.json` as exactly `{v:2,sessionId,checkpointSha256,jobs,captain?}` under the coordinated host upgrade [[release-35](release.md#release-35)] ([DR-119](../decisions/119-player-conversations-belong-to-the-root-call.md)):

| Field | Contents |
| --- | --- |
| `checkpointSha256` | Digest of the exact published portable manifest bytes |
| `jobs` | Map from the root session UUID of the active job or a current retained generation to that job's map of bound configured player IDs to nonempty eligible provider tokens, including eligible players used only in children [[playbook-captain-26](playbook-captain.md#playbook-captain-26)] |
| `captain` (optional) | Original pinned or catch-up conversation value [[playbook-captain-41](playbook-captain.md#playbook-captain-41)] |

- a hint is eligible only for the same session and exact published checkpoint, its own active or retained job, and the same fixed player identity under the stored configuration [[playbook-cli-23](playbook-cli.md#playbook-cli-23)]; unknown jobs or participants, invalid or unreadable hints, and mismatched sessions or checkpoints provide no eligible hint and leave portable history readable;
- before using a persisted hint, the lease owner removes and synchronizes only that job-player pair or the Captain hint; if a live root and its retained generation share a root UUID, they share the same consumable hint;
- a successful same-session adoption moves the generation's eligible selections to the adopted root session UUID [[playbook-captain-47](playbook-captain.md#playbook-captain-47)]; clearing or replacing a generation drops any selections whose job is no longer live or retained;
- hints are written only after their portable checkpoint, based on an acknowledged continuation or proof that execution never began; a failed hint write leaves its continuation unavailable after reopen, and capture, replacement, discard or adoption shall not restore a stale or consumed token from a saved snapshot or in-memory copy alone;
- hints are excluded from replay, portable manifests and Git; copying a session bundle copies neither hints nor leases.

### session-storage-7

When saving recovery, the store shall remove provider tokens from the current checkpoint, uncertain progress record, retained recovery generations and every nested snapshot, using these schema-aware transformations:

| Location | Portable form |
| --- | --- |
| Captain conversation | `unopened` for empty history; otherwise `needsSeeding` |
| Player ledger `resumeToken` | Omitted; fixed participant/settings identity retained |
| Runtime `roleResumeTokens` | Empty map; role bindings retained |
| Retained generation `playerResumeTokens` | Omitted |
| Known observed/recovery payload token fields | Removed by the shared sanitizer [[playbook-cli-75](playbook-cli.md#playbook-cli-75)] |

- all aliased role views agree after projection, and call and step identities stay as they are;
- the store shall attach valid Captain and job hints in memory under [[session-storage-6](#session-storage-6)]; only the active job supplies the current player ledger's token selections and live frame role projections, and retained job selections attach to their own generations [[playbook-captain-26](playbook-captain.md#playbook-captain-26)] [[playbook-captain-44](playbook-captain.md#playbook-captain-44)];
- instructions, prompts and tool content remain history; token-free storage removes structured provider-continuation fields, not secrets embedded in user text.

### session-storage-8

When a provider hint is absent or definitively rejected before execution, the host shall preserve the logical call's operation ID and handle the selection as follows, every fresh call running under `resume: false`:

| Case | Fresh call and reset |
| --- | --- |
| No player hint, first exchange of a logical call | Use the full applicable player prompt without a reset, including in a restored job. |
| No player hint, the same logical call already admitted an exchange (`continuedCall: true` [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)]) | Use the full applicable player prompt and record `missing_hint`, including for the exchange carrying Boss’s answer [[call-continuation-16](call-continuation.md#call-continuation-16)]. |
| No hint for the durable Captain conversation | Follow its existing journal and seeding rules and record `missing_hint` [[playbook-captain-35](playbook-captain.md#playbook-captain-35)]. |
| Cligent reports `SESSION_RESUME_REJECTED` before execution [[1]] for the session Captain | Record `rejected_hint` and make exactly one fresh attempt with the Captain’s recovery journal [[playbook-captain-35](playbook-captain.md#playbook-captain-35)]. |
| Cligent reports it for a player exchange | Record `rejected_hint`, forget the refused token and return the failure without another attempt, so the run stops for Boss and that player's next call finds no hint ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)). |

- a fresh player call uses the complete call prompt, preserving the task and clarifications [[playbook-runtime-92](playbook-runtime.md#playbook-runtime-92)];
- each reset emits exactly `{type:'continuity_reset',timestamp,contextSeq,participantId,reason}` with a finite timestamp and the reason above;
- a second failure, an unrelated error, a timeout or ambiguous execution follows ordinary failure and uncertainty handling without repeating acknowledged actions;
- recovery supplies only the context the host has stored.

### session-storage-9

When opening a portable checkpoint on another device, the lifecycle shall allow continuation only if the recorded working directory and canonical module locators match the destination's validated execution context:

- recorded path syntax accepts normalized POSIX and fully qualified Windows paths on every reader; execution still requires a matching native path;
- no path inside a checkpoint or an opaque snapshot is rewritten; changed paths permit history only;
- an application path alias associates history with a project; it cannot resolve a mismatch that prevents execution;
- matching paths still require compatible runtimes and exact structural validation;
- checkpoint relocation requires a later versioned contract; hosts cannot add it by substituting path strings.

### session-storage-10

When run by hand on one sessions directory, or recursively on a directory under which it finds every directory named `sessions` holding a `<uuid>.json` root without following links or entering `.git`, `node_modules` or `.legacy-sessions`, the conversion command shall convert each schema 7 monolithic and schema 8 chunked session to schema 9 and report every session's outcome:

- it skips a session already in schema 9, in another format or held by a lease, and in a dry run only lists what it would convert;
- the reason it gives for skipping a schema 9 session is `already schema 9`, or, for one whose logical manifest has schema version 7, `This session was saved by an earlier Playbook. Its history can be read; it cannot be continued.` [[session-storage-30](#session-storage-30)];
- under the session's lease it tightens the former files' permissions by the opening rules [[session-storage-1](#session-storage-1)], verifies the former representation completely with read-only decoders — the schema 7 manifest beside `<id>.records.jsonl`, or the schema 8 root, chunks and replay chain — and verifies every complete replay envelope and its sequence [[session-storage-3](#session-storage-3)], the checkpoint's replay prefix digest [[session-storage-4](#session-storage-4)] and its referenced assets [[session-storage-18](#session-storage-18)];
- it writes the schema-9 log and manifest file [[session-persistence-1](session-persistence.md#session-persistence-1)] [[session-persistence-3](session-persistence.md#session-persistence-3)] from the exact former replay bytes, an unfinished final line included, and switches by replacing `<id>.json` only once the new manifest's logical content, the log's exact bytes and the checkpoint digest equal the former ones;
- before the switch it copies the former root into `.legacy-sessions/<id>/` beside the sessions directory with a receipt naming both roots' digests, and after it moves the remaining former files there;
- it keeps the logical manifest as it was saved, so a converted session can be read and not continued [[session-storage-30](#session-storage-30)], and the command's help says so;
- a failure before the switch leaves the former session unchanged, and running again rewrites its own residue or finishes a switched conversion from its receipt; it refuses to overwrite the backup of a completed conversion;
- the store never loads it, and hosts using the sessions must stop first; it remains at least until the next major release ([DR-111](../decisions/111-a-session-is-a-manifest-and-a-replay-log.md)).

### session-storage-11

The published session API shall offer applications the same create, open, begin-turn, recordProgress [[recovery-18](recovery.md#recovery-18)], settle, retry, discard and release operations as both CLIs, using the same store, validators and writer leases [[playbook-cli-23](playbook-cli.md#playbook-cli-23)]:

- opening validates required replay/context and destination compatibility before module imports, shell restoration or hint consumption [[session-storage-4](#session-storage-4)] [[session-storage-9](#session-storage-9)];
- hosts supply agent calls, module loading and presentation; they do not reimplement manifest writes, journal authority or recovery decisions;
- create/open returns the session ID and a lease-bound lifecycle; begin/settle/retry/discard preserve existing state-machine preconditions and durability boundaries;
- release closes admission and drains earlier work before retiring ownership; an ended runtime does not imply a settled checkpoint;
- read-only owner checks may overlap each other and record writes, so concurrent players can check the same lease; release rejects new checks and drains admitted checks before retiring ownership;
- existing summary and replay reads remain available and never expose provider hints;
- read-only lease inspection reports `active` for a live owner on this machine, `idle` for no lease or a proven-dead owner on this machine, and `unknown` otherwise, reading the owner's machine as the lease does [[playbook-cli-23](playbook-cli.md#playbook-cli-23)]; this observation never grants mutation authority;
- the lifecycle also exposes the shared read-only validator and explicit deletion, so management does not require executable playbook modules;
- the store factory's optional boolean `createSessionsDir` defaults to `true`, creating a missing sessions directory and its missing ancestors as private directories; `false` lets a host that prepared the directory forbid that:
  - no preparation of a session payload, lease, asset, replay or blob directory by that store creates its sessions directory or any ancestor of it; runtime and management acquisition, deletion, and record, replay and asset writes refuse while it is missing, including when it moves or disappears mid-operation, leaving the former path absent and reporting the refusal even if releasing an earlier lease then fails;
  - lease staging, asset, replay and blob directories are still created singly inside the existing directory, under the unchanged privacy checks and lease rules [[playbook-cli-23](playbook-cli.md#playbook-cli-23)];
  - the machine identity keeps its own directory provisioning [[playbook-cli-97](playbook-cli.md#playbook-cli-97)], unaffected by this option even where that directory shares an ancestor with the sessions directory, so a process's first identity resolution may create that shared ancestor;
  - a refusal is not kept: the same store acquires normally once the directory exists again.

### session-storage-12

When a host requests session deletion, the shared store shall acquire provable exclusive ownership and remove assets, local hints, the replay log and blob parts [[session-persistence-7](session-persistence.md#session-persistence-7)] before removing the manifest file last:

- active or unprovable ownership blocks deletion; retired lease directories remain against delayed reclaimers;
- interrupted cleanup is retryable, and partial bundles cannot continue;
- unknown recovery versions remain deletable by session ID under the same lease without loading a module;
- deletion writes no tombstone and never removes another session's files.

### session-storage-18

The session lifecycle shall own one `<sessionId>.assets` directory through the immutable asset facade [[session-assets-1](session-assets.md#session-assets-1)] [[session-assets-2](session-assets.md#session-assets-2)] [[session-assets-3](session-assets.md#session-assets-3)] [[session-assets-4](session-assets.md#session-assets-4)], with imports serialized by the session writer lease and reads available through the shared store.
Checkpoint publication shall include descriptors for its complete assets, and continuation shall reject a missing or corrupt declared asset or a known input, evidence, snapshot or media reference absent from that inventory.
An absent assets member shall preserve legacy manifest/replay-only sessions under the coordinated host upgrade rule [[session-storage-2](#session-storage-2)].

### session-storage-19

When exporting a session bundle, the shared store shall return exact physical manifest bytes, exactly the logical replay prefix proven by its checkpoint, verified relative content and descriptor entries for every declared asset, and the complete physical file inventory [[session-persistence-6](session-persistence.md#session-persistence-6)], refusing incomplete checkpoints and retrying a concurrently changed manifest within a bounded operation.
When deleting a session under its management lease, the store shall validate and remove that session's asset entries and then its private asset directory before removing its manifest, without removing copies belonging to another owner:

- regular non-link foreign files in that directory are removed with its asset entries;
- a directory still holding a subdirectory or link afterward remains, and deletion of the session's other files continues.

### session-storage-21

Before session presentation or replay, the host shall use the shared native-event ingestion boundary [[session-assets-9](session-assets.md#session-assets-9)] and report unavailable media when persistence fails, retaining no original large payload in that failure record.
The host shall promote saved media to one visible `playbook_evidence` record per content digest per genuine player call or explicitly scoped recovery-preparation call [[session-assets-5](session-assets.md#session-assets-5)], preserve its originating call and turn, and supply its reference to the active engagement.
Hidden decision, report and judge traffic shall produce no visible evidence promotion.

### session-storage-23

Where an embedding host supplies `approvalHandler` to the public create/open session-host facade, the host shall forward the typed tmux-play approval envelope and cancellable context only for working calls, preserving the native request, concrete actor and unique invocation while adding the persisted Captain turn offset.
The callback shall remain an ephemeral dependency, absent from execution/structural configuration, snapshots and model prompts; native approval events shall pass through ordinary replay recording [[session-storage-3](#session-storage-3)], with no pending request restored from history; handler rejections and invalid decisions shall preserve the adapter's error classification rather than become ordinary host denials.
When the controller is disposed, its approval scope shall abort pending callback signals and resolve their waits to denial before draining active work and releasing its lease [[session-storage-11](#session-storage-11)], ignoring late answers and denying later requests in the closed scope, per [DR-078](../decisions/078-live-tool-approval-forwarding.md).

### session-storage-28

When a fresh session selects the session whose retained generations it takes over [[playbook-cli-53](playbook-cli.md#playbook-cli-53)], the store shall select only a session that the embedding host admits through the optional `mayAdoptFrom(sessionId)` of the public session-host facade ([DR-038](../decisions/038-universal-run-resumption.md)):

- the host admits a session by an answer that is or resolves to `true`, and admits every session, as in both CLIs, when it supplies no choice;
- the store asks before it takes a lease on the session, and asks again under that lease before it changes a record;
- the store asks about every unreadable session, whose working directory it cannot know;
- a session refused before selection takes no part in it, whatever its state: the store takes no lease on it, changes none of its files and considers the next older session;
- a selected session refused under its lease is declined, and the fresh session starts empty without considering an older one;
- a choice that throws, rejects or gives any answer but a boolean fails the opening with nothing taken over and the fresh session absent, any replay files begun for it being removed by its deletion [[session-storage-12](#session-storage-12)];
- a choice that is not a function fails the opening before any lease.

## Internal Behavior

### session-storage-13

The shared lifecycle shall use one version-aware codec for validation, projection and hint attachment across all hosts, preserving unknown versions unchanged and rejecting invalid recovery before external work.

## Verification

### session-storage-24

When provider fixtures request approval through the real shared session host and store, integration verification shall assert exact allow/deny delivery, restored-turn attribution, independent invocation identity, hidden-control exclusion, archival without callback serialization, handler errors or invalid choices classified as errors without execution, and disposal cancellation before lease release with late answers unable to authorize work [[session-storage-23](#session-storage-23)].

### session-storage-22

When integration tests run working and hidden control calls through the shared session host, they shall verify saved native media, bounded replay payloads, once-per-call visible evidence, explicit preparation scope, and exclusion of hidden control traffic [[session-storage-21](#session-storage-21)].


### session-storage-14

When the integration suite creates, continues and deletes sessions through interactive, headless and application hosts against one real store, it shall verify:

- shared default and explicitly selected locations [[session-storage-1](#session-storage-1)];
- permission tightening after Git creates `0755`/`0644` entries, unchanged bytes, refusal of unsafe paths or insufficient owner access, and the same opened store preparing again once the path is repaired [[session-storage-1](#session-storage-1)];
- exact manifest fields for each state [[session-storage-2](#session-storage-2)];
- shared lifecycle, leases and read-only active/idle/unknown observations without file changes [[session-storage-11](#session-storage-11)];
- concurrent owner checks and release's admission barrier over the real store [[session-storage-11](#session-storage-11)];
- a missing sessions directory and parent created by default yet refused with `createSessionsDir: false` by runtime and management acquisition, deletion and a held lease's record and asset writes, a directory removed or moved during a held acquisition or deletion left absent at its former path with the refusal reported past a failed lease release, and the same store acquiring once it is restored [[session-storage-11](#session-storage-11)];
- interrupted deletion, safe retries and retained lease directories [[session-storage-12](#session-storage-12)];
- one codec across hosts [[session-storage-13](#session-storage-13)].

### session-storage-15

When the integration suite records Captain/player work and reopens it with modules removed, it shall verify:

- opaque/headerless record tolerance [[session-storage-3](#session-storage-3)];
- byte-prefix digests and persistent incompleteness under injected write failures [[session-storage-4](#session-storage-4)];
- graph/settings history from referenced context, including unknown versions and legacy missing graphs [[session-storage-5](#session-storage-5)].

### session-storage-16

When the integration suite checkpoints a session with current and retained player continuations and a pending question, it shall verify:

- exact v2 hints tied to the published checkpoint and session, with same-player hints in distinct jobs isolated and eligible child-only players retained; reopening and same-session adoption recover only that job's selections under the appropriate root UUID [[session-storage-6](#session-storage-6)];
- synchronized removal of only the selected pair before calling, shared consumption by a live and retained copy of one job, and no stale or consumed hint recovered after a crash, capture, replacement, discard or adoption [[session-storage-6](#session-storage-6)];
- stale, mismatched and otherwise invalid sidecars supplying no hint and leaving history readable [[session-storage-6](#session-storage-6)];
- token-free current, nested and retained storage with unchanged call and step identities, and role-token projection only for the active job on reopen [[session-storage-7](#session-storage-7)];
- after reopening without player hints, `resume: false` and the full applicable prompt for both the next exchange of an admitted call carrying Boss's answer and an initial exchange of a new call; only the admitted call emits `missing_hint` [[session-storage-8](#session-storage-8)];
- Captain reseeding with `missing_hint`, and `rejected_hint` on definite pre-execution rejection, with one fresh attempt for the Captain and none, its refused token forgotten, for a player exchange, with no repeated actions after ambiguous failure [[session-storage-8](#session-storage-8)].

### session-storage-17

When the integration suite opens copied bundles in another storage directory and runs the conversion command on schema 7 and 8 fixtures the earlier writers produced, it shall verify:

- history-only access for unsupported path changes, portable POSIX/Windows recorded paths, and continuation for matching native paths [[session-storage-9](#session-storage-9)];
- each converted session's logical manifest and exact replay bytes equal to what the earlier store read from its fixture, the former files byte-identical in `.legacy-sessions/`, and the converted session read as history with its continuation refused [[session-storage-30](#session-storage-30)]; recursive discovery past links and skipped directories; skips of converted, unknown and leased sessions, a converted one with the reason that it can be read and not continued and one of the current manifest version as already schema 9, in a dry run too; a dry run changing nothing; a damaged complete replay envelope, missing declared asset, or written representation that does not verify leaving the former root in place; runs interrupted before and after the switch completed when run again; unrelated temporary files preserved and colliding backups refused before the switch; and the configured directory converted through the executable [[session-storage-10](#session-storage-10)].

### session-storage-31

When the integration suite holds a settled, an uncertain, a retained and a history-only session of manifest version 7 beside a current one in the same working directory, it shall verify for each earlier session, comparing every byte of its files before and after ([integration checks](../../reference/sdlc/code.playbook/earlier-sessions.integration.test.ts)):

- its summary, validation and exported bundle present history alone with the stated reason, and its history holds every complete record its release wrote [[session-storage-30](#session-storage-30)];
- selection, continuation, recovery, retry, discard and adoption from it, through the public session host too, and the execution lease that every other write needs, are refused with that reason, also where its replay ends in an unfinished line, while acquiring and releasing its management lease changes no byte [[session-storage-30](#session-storage-30)];
- the current session is found by an implicit continuation, and a fresh session starts [[session-storage-30](#session-storage-30)];
- a manifest of version 7 with invalid identity, times, replay binding or assets is refused as invalid [[session-storage-30](#session-storage-30)];
- a session whose manifest has an unknown version is refused the execution lease, also where its replay ends in an unfinished line [[session-storage-2](#session-storage-2)].

### session-storage-20

When integration tests import assets under a real session lease, checkpoint, reopen, export and delete the session, they shall verify complete descriptors, exact replay-prefix export, independent owner copies, preparation, acquisition and deletion past foreign asset-directory entries, and refusal of missing or corrupt bytes without unsafe cleanup [[session-storage-18](#session-storage-18)] [[session-storage-19](#session-storage-19)].

### session-storage-25

When private directory preparation runs on real storage, verification shall assert that an opened directory is closed on success or pathname-replacement refusal, with Windows omitting directory `fchmod` while preserving handle/path identity checks [[session-storage-1](#session-storage-1)] ([integration checks](../../reference/sdlc/code.playbook/private-paths.integration.test.ts)).

### session-storage-27

Where the host runs on native Windows at the declared Node minimum, real-storage verification shall grant Everyone access to existing private entries with `icacls.exe` and assert ([integration checks](../../reference/sdlc/code.playbook/windows-storage.integration.test.ts)):

- a sessions directory and a session file granted read and execute, then reopened, leased and read, are admitted, and the machine identity's directory and file granted the same, read again from disk, still yield the published identity [[session-storage-26](#session-storage-26)];
- a session file granted modify refuses opening, and its bytes are unchanged [[session-storage-26](#session-storage-26)].

### session-storage-29

When the integration suite opens fresh sessions through the public session-host facade over a real store holding settled sessions with a stopped run in the same working directory, it shall verify ([integration checks](../../reference/sdlc/code.playbook/fresh-session-adoption.integration.test.ts)):

- without a choice, the fresh session takes the newest session's run and that session's manifest changes [[session-storage-28](#session-storage-28)];
- with the newest refused, every file of it is unchanged and no lease was taken on it, while the fresh session takes the run of the next older admitted one, each asked for again under the source lease [[session-storage-28](#session-storage-28)];
- a refused history-only or unreadable session blocks no older admitted one, though either blocks it when admitted [[session-storage-28](#session-storage-28)];
- a refusal or failure under the source lease changes no source record, the refusal starting the fresh session empty without asking about an older session and the failure leaving it absent with only files that its deletion removes [[session-storage-28](#session-storage-28)], [[session-storage-12](#session-storage-12)];
- each invalid answer fails the opening with no file of the other session changed and the fresh session absent, and a choice that is no function fails it before the fresh session is leased [[session-storage-28](#session-storage-28)];
- a choice given with the fresh boundary of a launch is honored like one given beside it [[session-storage-28](#session-storage-28)].

## References

[1]: https://github.com/sublang-ai/cligent/blob/main/specs/packages/engine.md "Provider resume rejection classification"
