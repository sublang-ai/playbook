<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# playbook-captain: Playbook Captain Shell

## Intent

This package specifies the Playbook Captain shell's Boss-visible behavior, registry and engagement-stack host contract, durable session-Captain control, and integration verification.

## External Behavior

### Selection and chat

#### playbook-captain-1

Where the Playbook Captain shell is running under tmux-play with one
or more playbooks enabled, while no playbook is engaged, when the
Boss submits `/<command> <text>` for an enabled playbook's command
(such as `/code`), the shell shall start that playbook and submit
`<text>` to its runtime as ordinary Boss text, with no model call
parsing the command.
Where the Playbook Captain shell is running under tmux-play with one
or more playbooks enabled, when the Boss submits a bare `/<command>`
for an enabled playbook, the shell shall answer in visible captain
speech with that playbook's status or a clarification and shall
neither start nor restart it.
Where the Playbook Captain shell is running under tmux-play with one
or more playbooks enabled, while no playbook is engaged, when the
Boss submits ordinary text, an unregistered slash-prefixed command,
or a near-miss command-like input, the shell shall settle the turn
through the session Captain's decision
([[captain-playbook-1](captain-playbook.md#captain-playbook-1)]): a conversational turn
settles as one visible captain reply with no engagement and no
lifecycle status line, and a task intent starts an enabled playbook
through the validated `start` action, with the specialized work
never performed by the Captain itself.
Empty or whitespace-only input without attachment references shall produce no model call, no
session, no status line, and no telemetry event.
Attachment-only input shall follow [[playbook-captain-78](#playbook-captain-78)].

#### playbook-captain-2

Where the Playbook Captain shell is running under tmux-play with one
or more playbooks enabled, while a playbook is engaged, when the Boss
submits `/<command> <text>` for the active leaf playbook's command
(such as `/code` while CODE is the active leaf), the shell shall
submit `<text>` to the existing leaf runtime and shall not reset,
dispose, or reconstruct it.
Where the Playbook Captain shell is running under tmux-play with one
or more playbooks enabled, while a playbook is engaged, when the Boss
submits `/<command> <text>` for an enabled playbook absent from the
active engagement path, the shell shall switch: dismiss the current
engagement stack, then start that playbook with `<text>`, reporting
both facts through the [[playbook-captain-3](#playbook-captain-3)] status lines and the
closing reply.
Where the Playbook Captain shell is running under tmux-play with one
or more playbooks enabled, while a playbook is engaged, when the Boss
submits `/<command> <text>` naming an active non-leaf ancestor, the
shell shall answer in visible captain speech and shall not dispatch,
restart, or reorder the stack.
Where the Playbook Captain shell is running under tmux-play with one
or more playbooks enabled, while a playbook is engaged, when the Boss
submits ordinary text, the shell shall settle the turn through the
session Captain's decision over the closed action set, guided by the
message's addressee and intent
([[captain-playbook-4](captain-playbook.md#captain-playbook-4)]): task-directed content
— an instruction, answer, or continuation for the working playbook —
is delivered as the original text unchanged to the active leaf
runtime; conversation, planning, or clarification addressed to the
Captain — a progress or status question included — settles as one
visible captain reply grounded in the observed runtime state, with
no state movement and the parked leaf and any pending acting-agent
question untouched, however many times such a question is asked; an
explicit stop request dismisses; an explicit replacement request
switches; and an explicit recovery or resume request may execute one
runtime-advertised action
([[playbook-captain-8](playbook-captain.md#playbook-captain-8)]).
While an engagement is live, its delivered text and advertised runtime actions shall take precedence over retained-generation adoption, and a `resume` selection shall reject without changing either generation.
While an acting-agent question is pending on the active leaf, when the Boss
answers, the shell shall deliver the answer to that same leaf, which
shall resume its suspended state with the answer in context.

### Engagement progress

#### playbook-captain-3

Where the Playbook Captain shell is running under tmux-play, while
a playbook is engaged, when the engaged runtime emits status or
telemetry, the shell shall pass those emissions through to the host
in order, except question statuses marked `{ kind: "boss-question" }`, whose wording the Captain supplies from the complete pending questions [[playbook-captain-9](#playbook-captain-9)] in its closing reply.
The shell shall give the `output` of a passed-through `playbook.script` event [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)] to no judge or player call, and shall let no Captain call but an investigation and a preparation read it [[troubleshooting-8](troubleshooting.md#troubleshooting-8)] [[troubleshooting-14](troubleshooting.md#troubleshooting-14)], so every other Captain call, the closing reply of the run that script failed included, holds it only within a diagnosis's quote [[troubleshooting-11](troubleshooting.md#troubleshooting-11)] ([DR-106](../decisions/106-a-script-step-records-its-output.md)).
Where the Playbook Captain shell is running under tmux-play, when
the shell engages, dismisses, or disposes an enabled external root playbook
or successfully closes one as delivered [[playbook-captain-99](#playbook-captain-99)],
the shell shall emit Boss-visible Captain status lines
`◇ /<command> started` when it engages the playbook,
`◇ /<command> resumed` when it adopts a retained generation,
`◇ /<command> stopped` when the engagement is dismissed, and
`◇ /<command> finished` when it disposes the playbook after final
completion, and `◇ /<command> delivered` when it closes the root as
delivered,
using the registered slash command such as `/code`
rather than the internal playbook id, without changing or reusing
the engaged runtime's glyph vocabulary.
When a validated `switch` replaces the engagement, the shell shall
emit the dismissed root's `◇ /<command> stopped` line before the
target's `◇ /<command> started` line; when the target's start then
fails, the stopped line shall still appear and the failed start
shall be reported in the closing reply rather than by a started
line.
The session Captain is never an engagement and shall emit none of
these lifecycle lines.
Those shell-owned status lines shall be complete human-readable
messages and shall not attach structured status data that the host
could render as raw JSON.
Adapter teardown through [[playbook-captain-16](playbook-captain.md#playbook-captain-16)]
is not a Boss-facing engagement disposal and need not emit a
Boss-visible status line.

#### playbook-captain-4

Where the Playbook Captain shell is running under tmux-play, while a
playbook is engaged, when the active leaf's descriptor is quiescent and
tagged `playbook.parked` or its run result is suspended, the shell shall
keep that engagement available for the next Boss turn.
Where the Playbook Captain shell is running under tmux-play, while a
root playbook is engaged, when the root run result is terminal or a
validated `dismiss` or `switch` dismisses the root engagement, the
shell shall dispose that engagement and return to its idle state;
for a validated `switch`, that idle state lasts only until the same
turn starts the target playbook ([[playbook-captain-2](#playbook-captain-2)]).
Disposal through `close-delivered` shall follow [[playbook-captain-99](#playbook-captain-99)].
Nested child completion and dismissal shall instead follow
[[playbook-captain-28](#playbook-captain-28)].
A Boss-turn cancellation signal shall reach a runtime operation only while that operation is active; a previously returned parked child shall remain owned by its suspended parent until explicit return, dismissal or disposal ([DR-073](../decisions/073-durable-step-progress.md)).

#### playbook-captain-19

Where the Playbook Captain shell settles a Boss turn with a
non-`respond` selection, including a rejected, failed, or partly
completed selection, the shell shall make one attempt to present a
captain closing reply after the action's ordered status and telemetry
emissions, and that reply shall be the turn summary.
When presentation accepts, exactly one closing reply shall be visible.
When presentation rejects, the shell shall surface the boundary failure
without retrying the reply through another channel or repeating the
action.
This single-attempt rule applies to every captain reply, including a
`respond` reply and a recovery failure reply.
The closing reply shall use a natural chat-like tone and clear
formatting while remaining brief as [[captain-playbook-5](captain-playbook.md#captain-playbook-5)] bounds it.
It shall state what was done or changed and relay all current pending questions [[captain-playbook-5](captain-playbook.md#captain-playbook-5)], grounding effects in the
turn's reported outcome — the settlement facts — and shall claim no
work the outcome report does not contain.
When the closing reply mentions progress detail, it shall use only
aggregate counts whose labels the active playbook registry entry
declares summary-visible.
For CODE, those counts are review/rebuttal round counts, for
example:
`2 review rounds, 1 rebuttal`.
The closing reply shall not include counts for plan or
implementation steps, tests-green state ids, other internal states,
raw state names, transitions, guard names, prompts, tools, hidden
calls, or reasoning, outside a quote of supplied evidence [[playbook-captain-9](#playbook-captain-9)].
Where the counting owner defined by [[playbook-captain-20](#playbook-captain-20)] declares a summary
policy, while the turn's counted activity — the saved interruptions,
saved copy-pastes, and summary-visible rounds counted per
[[playbook-captain-20](playbook-captain.md#playbook-captain-20)] — is nonzero,
the closing reply shall then append one saved-counts line whose
wording that entry supplies through its
summary policy; for CODE that line has the format:
`Saved you X interruptions and Y copy-pastes across Z rounds of reviews/rebuttals.`
The saved-counts line shall use natural singular forms when a count
is one.
In that line, `X`, `Y`, and `Z` are decimal counts for that turn.
Interruptions are player replies that Boss did not have to relay —
a player's Boss-question suspension (`needsBossReply`) parks on Boss
instead and is never one —
copy-pastes are inter-player handoffs — including reviews,
rebuttals, revisions, approvals, and passes — that Boss did not
have to transfer manually, and review/rebuttal rounds are the
counted review-round and rebuttal occurrences for that turn.
When the turn's counted activity is zero, when the counting owner defined by
[[playbook-captain-20](#playbook-captain-20)] declares no summary policy, or when the Boss turn settles as
`respond`, the saved-counts line shall not appear, so text
beginning `Saved you` never follows a turn that saved nothing.

### Active-playbook visibility

#### playbook-captain-25

Where the Playbook Captain shell is running under tmux-play with two
or more playbooks enabled, when the shell engages, resumes, or routes
a Boss turn to an enabled external playbook with one or more bound roles, the shell shall make that playbook's panes
the visible ones in the main tmux window and not the panes of the
other enabled playbooks.
The session Captain shall make no visibility request and may leave
the last external playbook's panes visible.
After the engaged playbook reaches its final state or the Boss
dismisses it, the shell may leave the visible panes on the last
selected playbook until the next selection.

### Nested playbooks

#### playbook-captain-28

Where an engaged playbook calls another enabled playbook, when the
child begins, the Playbook Captain shell shall make the child the active
playbook for Boss input and player-pane visibility while preserving the
parent for automatic return.
The shell shall emit `◇ /<child> called by /<parent>` when it enters
the child and `◇ /<child> returned to /<parent>` when the child
finishes and its result resumes the parent.
Where a child is parked for Boss input, the next Boss turn shall reach
that same child session; where the Boss dismisses a child, the shell
shall emit `◇ /<child> stopped; returning to /<parent>`, abort the
child call, and resume the parent rather than discard the root
engagement.
Where the Boss dismisses the root engagement, the shell shall stop the
complete nested stack.
The session Captain never calls a playbook and never appears as a
parent in these lines.
The shell shall not expose playbook session ids, call ids, child output,
or stack ledger data in those status lines.

### Failure recovery

#### playbook-captain-34

Where a session-Captain call loses conversation continuity, the shell
shall recover through [[playbook-captain-35](playbook-captain.md#playbook-captain-35)]
without replacing the engagement stack, player sessions, completed
turn work, or remembered Boss transcript.
The recovered conversation shall know the failed turn and every action
outcome already established before the failure.
No recovery or reply failure shall cause an action to run again.

When a selected action is rejected, fails, or completes only in part,
the shell shall return that result to the session Captain and attempt
one natural closing reply grounded in all facts the result establishes.
An accepted presentation shall make exactly that reply visible; a
rejected presentation shall surface its boundary failure and shall not
be retried.
A rejection shall not end through a separate shell-status or deferred
memory path.
A follow-up such as “why?” or “do it anyway” shall therefore continue
from the remembered result without requiring the Boss to restate it.

When the Captain cannot produce the normal reply after bounded
recovery, the shell shall attempt one Boss-appropriate failure reply
that states only established facts, assembled as
[[playbook-captain-69](#playbook-captain-69)] states, preserves the
engagement, and names a safe next step.
It shall append the complete original pending question as a clearly identified quote, in a form [[playbook-captain-9](#playbook-captain-9)] defines, without replacing the truthful action-result reply ([DR-073](../decisions/073-durable-step-progress.md)).
If that presentation rejects, the shell shall surface the boundary
failure without another presentation attempt.
It shall not claim that nothing changed or invite a retry when work may
already have completed, and shall expose in its own statements no internal control data and no word of the shell's control vocabulary [[playbook-captain-69](#playbook-captain-69)]
outside a code span, the appended question keeping its own words ([[playbook-captain-9](playbook-captain.md#playbook-captain-9)]).

### Registry and shell state

#### playbook-captain-5

Where the package exposes the Playbook Captain shell as a tmux-play
Captain, the shell shall own a registry of playbook entries.
Each entry shall be a manifest carrying `id` (stable playbook id and
default options-namespace key), `command` (default slash command
without `/`, overridable by config), `intent` (routing description
for the compiled Captain catalog), required integer `artifactSchema` (the linked runtime profile schema under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)]), required `runtimeProfile` (either exact `{ kind: 'shared-factory', compat: { artifactSchema, runtimeAbi } }` captured immutably from the validated shared factory or exact `{ kind: 'bespoke', artifactSchema }` declared by that bespoke implementation), `requiredRoleIds` (local role ids the
runtime may pass to `callPlayer`), `concurrentRoleSets` (ordered arrays of at least two pairwise-distinct `requiredRoleIds` members whose calls may overlap), an optional `summaryPolicy`
([[playbook-captain-20](#playbook-captain-20)]), a `validateOptions` function for that
entry's own option slice, and a `createRuntime` factory for the
linked runtime.
The registry-entry contract shall require schema `3` and expose `createRuntime(configuredOptions, hostCapabilities)` with the second input required and host-owned while retaining the common manifest fields above.
A registry may declare `repositoryEntry?: Readonly<Record<string, 'new-work' | 'existing-work'>>`, keyed by the exact source ids of its own sequential governed player states [[playbook-runtime-9](playbook-runtime.md#playbook-runtime-9)].
The loader and shell shall read only an own declaration and capture its immutable, detached plain-data map, rejecting malformed declarations, including blank or untrimmed keys, accessor entries and unsupported modes, before option validation or runtime construction.
The CODE entry shall declare `id` and command `code` with artifact schema `3`, required role `coder`, and no concurrent role set; REVIEW shall declare `review` with schema `3`, roles `coder` and `reviewer`, and no concurrent role set; DECIDE shall declare `decide` with schema `3`, roles `coder` and `reviewer`, exact concurrent role sets `[['coder', 'reviewer']]`, and the shared-factory runtime profile; DEV shall declare `dev` with schema `3`, required role `analyst`, no concurrent role set, and the shared-factory runtime profile; and BRANCH and PR shall declare `branch` and `pr` respectively, each with schema `3`, required role `coder`, no concurrent role set, and the shared-factory runtime profile.
DEV's registry intent shall describe carrying an authorized change through verified implementation and a merged pull request by default, with local delivery when Boss requests it or the repository has no remote [[playbook-38](playbook.md#playbook-38)].
INSPECT shall declare `inspect` with schema `3`, required role `inspector`, no concurrent role set, and the shared-factory runtime profile [[playbook-58](playbook.md#playbook-58)].
The shell shall capture each imported manifest member once, reject a missing or malformed runtime profile, and reject an advertised artifact schema that differs from the shared factory's captured `spec.compat.artifactSchema` or from the bespoke implementation's directly declared schema under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)] before option validation or runtime construction.
The shell shall take each playbook's artifact schema, required roles, concurrent role sets, summary policy,
option validator, and runtime factory
from its manifest entry.
The shell shall take each enabled playbook's option slice and exact role-to-player map from its normalized `captain.options.playbooks.<id>` config ([[playbook-captain-16](#playbook-captain-16)]), require artifact schema `3` under [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)], require the role keys to equal that entry's `requiredRoleIds`, validate the options against that entry, and retain the bindings under [[playbook-captain-10](#playbook-captain-10)].
The shell shall pass only the registry-validated plain-JSON option slice as configured options and shall reject a raw or validator-produced own `hostCapabilities` key.
Its live capability input shall be an exact data-property record keyed by every and only enabled playbook id.
Each member shall contain exactly the host-owned `authority`, `repository` and `effectLedger` of [[playbook-runtime-50](playbook-runtime.md#playbook-runtime-50)].
The shell shall require identical canonical identities and authority whose id, schema, required roles, and concurrent role sets equal the captured manifest.
For every fresh, restored, or retained-generation construction, the shell shall supply the runtime factory’s capability as its distinct second argument.
For a nonempty declaration the shell shall pass a frozen capability with the same authority, repository and ledger and the `preparePlayerEntry({ sourceStateId, signal }): Promise<void>` adapter bound to that frame's captured map [[playbook-cli-109](playbook-cli.md#playbook-cli-109)].
The shell shall apply this rule to a configured module, a module supplied at launch, or the recorded module loaded on reopen [[playbook-cli-94](playbook-cli.md#playbook-cli-94)].
When a matching state requires the host's worktree-bound `repository.prepareEntry` and it is unavailable, the adapter shall report `repository-entry-failed` at phase `resolve` with the reason before dispatch [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)].
An absent or empty declaration shall pass the validated capability unchanged for any playbook id.
The shell shall bind the declaration captured from the current module when constructing or restoring the frame.
The declaration is live registry metadata and stays outside configured options, snapshots and stored catalog projections.
An absent, extra, malformed, or authority-mismatched capability shall reject before calling the affected runtime factory or beginning governed work.
The shell shall never copy a capability member, callback, lease token, or live repository claim or store handle into configured options, frame state, the player ledger, a shell or runtime snapshot, a retained generation, or continuation comparison.
Only the detached effect-ledger data and canonical identities acknowledged under [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)] may enter the corresponding versioned snapshot members, and they shall not participate in configured-option or continuation equality.
The shell shall use run-result outcomes and normalized descriptor tags for engagement lifecycle, and use the registered presentation policy for summary labels.
Only the entry adapter shall consult the manifest's entry map.
The shell shall support one active root engagement with the nested LIFO
frames permitted by [[playbook-captain-29](#playbook-captain-29)] and shall keep only a
bounded control ledger: root and leaf playbook/session ids, bounded
frame path and depth, shell mode, latest leaf runtime state descriptor,
pending Boss questions when mirrored from telemetry, normalized last
error when mirrored from telemetry, the last validated action and its
settlement status, the pinned durable-conversation resume token and
recovery-history handle ([[playbook-captain-35](#playbook-captain-35)]), and the session
Captain's own playbook session id created at `init`
([[playbook-captain-16](#playbook-captain-16)]).
The normalized last error shall carry only `{ name, message }`.
The pinned conversation token value shall appear in no model prompt,
visible status message, turn summary, or shell FSM telemetry
payload.
The shell shall not duplicate the full Boss conversation in its
ledger.

#### playbook-captain-81

Where an enabled manifest has id `code` with exact configured `from` value `@sublang/playbook/code/registry`, or id `decide` with exact configured `from` value `@sublang/playbook/decide/registry`, when the shell admits a fresh root or nested engagement, the shell shall require an enabled validated entry with id `review` [[playbook-captain-5](#playbook-captain-5)] before constructing that working frame, dispatching its players, replacing an existing engagement, or reserving a pending child:

- Missing REVIEW rejects a root start or switch through the normal selection/result path, naming the selected effective command and required REVIEW, while a nested call fails before child construction or bookkeeping.
- A refused switch preserves the current root and pending work.
- Configuration validation remains unchanged; chat and unrelated playbooks remain usable, no entry is automatically enabled, and custom same-id entries or differently spelled module aliases are outside this guard.
- The exact configured provenance is private, not a registry ABI member or persisted snapshot field; delivery to an existing engagement, saved assessment, retained adoption and recovery remain governed by their existing contracts.

#### playbook-captain-6

Where the Playbook Captain shell handles Boss turns, the shell FSM
shall model durable modes `chat`, `engaged.driving`, and
`engaged.parked`.
When the shell emits its own FSM telemetry, it shall use topic
`playbook.captain.fsm.state`, not `playbook.fsm.state`.
The shell FSM telemetry payload shall carry exactly `from`, `to`, `event`,
`ledger`, a snapshot of the bounded control ledger [[playbook-captain-5](#playbook-captain-5)], and `delivery` where specified below.
That ledger snapshot shall identify the durable conversation and
recovery history by presence only and shall carry no resume-token
value.
If engagement initialization fails after entering `engaged.parked`, the shell
shall pop the broken frame and emit a best-effort recovery transition back to
`chat` with stack depth zero while preserving the original failure.
The shell shall put Boss-visible shell state in human-readable
status message text and shall not attach structured data to
shell-owned status emissions; structured shell state shall be
carried through shell FSM telemetry instead.
When a turn reports a stop with a delivery projection [[delivered-runs-2](delivered-runs.md#delivered-runs-2)], the shell shall publish that projection on exactly one state telemetry record for the root's stop as the optional payload member `delivery`, a sibling of `ledger`, matching that root's journal outcome [[playbook-captain-41](#playbook-captain-41)]:

- If a coincident ordinary transition conveys the stop, attach the projection to that transition's record and preserve its `from`, `to`, and `event` values.
- Otherwise emit `event: 'delivery-stop'` with `from` and `to` both equal to the current shell mode.

When a switch reports stops for both the replaced root and its target [[playbook-captain-41](#playbook-captain-41)], their telemetry shall follow stop order, so the last stop identifies the latest affected root.
When a close settles successfully [[playbook-captain-99](#playbook-captain-99)], the shell shall produce the `delivered` event to `chat` with `delivery` equal to the journal ending's projection [[playbook-captain-41](#playbook-captain-41)] and the ledger reflecting the cleared stack.
The shell shall reserve `playbook.fsm.state` for sub-runtime
telemetry that it passes through.

### Routing

#### playbook-captain-7

Where the Playbook Captain shell receives a Boss turn, the shell
shall resolve it deterministically before any model call — a host
selection first, then a registered-command parse — with no model call
parsing the command:

| Input | Shell state | Resolution |
| --- | --- | --- |
| `/<command> <text>`, enabled command | idle | `start` that playbook with `<text>` |
| `/<command> <text>`, command names the active leaf | engaged | `deliver` `<text>` to the leaf |
| `/<command> <text>`, enabled command absent from the active path | engaged | `switch` to that playbook with `<text>` |
| `/<command> <text>`, command names an active non-leaf ancestor | engaged | `respond` only |
| bare `/<command>`, enabled command | any | `respond` only — status or clarification, never a restart |
| the text a host selection of an advertised runtime action returned, on the turn carrying it [[playbook-captain-60](#playbook-captain-60)] | engaged | `runtime` that selected action id |
| the text a host selection of the shell's give-up control returned, on the turn carrying it [[playbook-captain-62](#playbook-captain-62)] | engaged | `dismiss` |
| the text a host selection of `close-delivered` returned, on the turn carrying it | any, subject to the binding and revalidation below | `runtime` the shell control's id |
| the text a host selection of the shell's investigation returned, on the turn carrying it [[troubleshooting-7](troubleshooting.md#troubleshooting-7)] | any | `runtime` that investigation's id |
| exact input armed by `selectInterruptedReport(text, report)` [[recovery-27](recovery.md#recovery-27)] | any | reporting only, without calling the Captain runtime |
| empty or whitespace-only text with attachment references | any | the shell-owned clarification `respond`, with no model call [[playbook-captain-78](#playbook-captain-78)] |
| unregistered `/<x>` or ordinary text | any | the session Captain's decision call |

A host selection of a leaf action ([DR-051](../decisions/051-host-selected-runtime-recovery.md))
shall name one action the active leaf currently advertises
[[playbook-captain-60](#playbook-captain-60)], shall be refused with a reason and
start nothing when it names any other, shall return that action's
Boss-facing label as the text of the turn the host then submits, and
shall decide only the turn carrying exactly that text: any other turn
drops the selection and resolves as this table states.
A host selection of the shell's own give-up control
([DR-052](../decisions/052-host-selected-give-up.md)) shall obey those same
rules against the control the shell currently advertises
[[playbook-captain-62](#playbook-captain-62)].
A host selection of `close-delivered` shall obey those same rules [[delivered-runs-4](delivered-runs.md#delivered-runs-4)] against the advertised shell control [[playbook-captain-62](#playbook-captain-62)], binding to the advertised root session, the current request's contributing scope IDs [[playbook-runtime-113](playbook-runtime.md#playbook-runtime-113)], and the exact delivery projection [[delivered-runs-2](delivered-runs.md#delivered-runs-2)].
Immediately before disposal, the shell shall revalidate that binding and the root's eligibility [[playbook-captain-62](#playbook-captain-62)].
On its matching turn a stale or ineligible selection shall settle through the shell's `close-delivered` rejection path [[playbook-captain-99](#playbook-captain-99)].
A selection of the shell's own investigation, the Captain's or a host's, shall obey them against the investigation the shell currently advertises for the run within reach [[troubleshooting-7](troubleshooting.md#troubleshooting-7)].
A parse-resolved turn shall bypass only the decision model call: the
shell shall inject the parsed resolution into the session Captain's
controller FSM as that turn's decision object
([[captain-playbook-6](captain-playbook.md#captain-playbook-6)]), and validation,
execution, the outcome report, and the closing reply shall flow
through the controller loop identically to a model-decided turn; the
shell shall execute no parsed action outside that loop.
A host-decided `runtime` turn shall bypass that same call: the
shell shall supply the selected action id to the session Captain's
decision state as that turn's decision, spending no decision call and
no durable conversation call on it, and that selection shall reach the
shell for validation and execution through the controller port like
every other ([[captain-playbook-9](captain-playbook.md#captain-playbook-9)]).
A host-decided give-up turn shall bypass that call the same way, supplying
`dismiss` as that turn's decision, and shall settle its result phase in the
shell as well, so the turn makes no model call at all
[[playbook-captain-63](#playbook-captain-63)].
For a parse-resolved `respond`, the session Captain's one durable
prose call settles the turn as captain speech
([[playbook-captain-9](#playbook-captain-9)]), and the shell shall execute no action for
that turn regardless of that call's reply.
Empty or whitespace-only input without attachment references shall
allocate no call, session, or telemetry.
The shell shall submit every other non-empty Boss turn to the
session Captain for its hidden decision call, and every selection —
parse-injected, host-selected, or model-decided — arrives through the
host-supplied controller port ([[captain-playbook-9](captain-playbook.md#captain-playbook-9)]) as one
of `respond`, `resume`, `start`, `switch`, `dismiss`, `deliver`, `runtime`, or `recover`,
a model-decided `respond` carrying the turn's reply prose so a chat
turn settles in that one decision call.
The shell shall validate a selection against host state before any
effect: `start` and `switch` targets shall be enabled registry
entries; `start` and `switch` inputs shall be nonempty standalone
request strings ([[captain-playbook-9](captain-playbook.md#captain-playbook-9)]); `start` shall require
an idle shell; `resume` shall require an idle shell and an installed retained generation for an enabled root whose freshly constructed frame runtimes carry the complete participation capability of [[playbook-captain-46](#playbook-captain-46)]; `switch` shall require
an active root and a target absent from the active path; `dismiss`,
`deliver`, ordinary `recover`, and a `runtime` selection of a leaf action shall require an active leaf; a host-selected interrupted report may run in chat [[recovery-27](recovery.md#recovery-27)]; `recover` shall require an advertised recovery offer and execute bounded preparation followed by the same leaf continuation [[recovery-7](recovery.md#recovery-7)] [[recovery-8](recovery.md#recovery-8)]; and `runtime`
shall require the active leaf's current `describe()` to advertise
the selected action id, or the shell to advertise it as its own investigation [[troubleshooting-7](troubleshooting.md#troubleshooting-7)].
The id `close-delivered` shall be reserved to the shell and accepted only through its host preselection above, with Boss prose following the Captain's response path [[captain-playbook-1](captain-playbook.md#captain-playbook-1)].
An invalid selection shall settle `rejected` with a reason and no
effect; that result shall follow the closing-reply path applicable to
that selection [[playbook-captain-20](#playbook-captain-20)].
The shell shall create no separate refusal status or deferred refusal
notice.
For a validated `deliver`, the shell shall be authoritative for the
delivered text — the exact Boss text of the decided turn, or the
parsed remainder of a same-command turn — and shall ignore, never
delivering, any text carried on the selection
([[captain-playbook-9](captain-playbook.md#captain-playbook-9)]).
For a validated `start` or `switch`, the shell shall pass the scalar
`input` unchanged as the child's initial request.
The deterministic command path supplies its parsed remainder, while a
model-decided path may supply the complete request agreed across the
remembered conversation; the recovery history retains the original
Boss turns and the handed-off request ([[playbook-captain-35](#playbook-captain-35)]).
A missing, empty, or non-string `input` shall settle `rejected` with a
reason and no effect at the controller port, and shall be a malformed
required payload field for decision validation and its corrective
re-ask ([[captain-playbook-18](captain-playbook.md#captain-playbook-18)]).
The shell shall execute at most one validated controller selection per Boss turn, allow bounded automatic prerequisite recovery [[recovery-14](recovery.md#recovery-14)] subject to the close execution contract [[playbook-captain-99](#playbook-captain-99)], and settle
the selection with `status`, outcome-report facts, the required exact `unresolvedEffects` list of [[playbook-captain-58](#playbook-captain-58)], an optional rejection
reason, the receipt where a `runtime` action executed, and the resulting
`leafStateSummary` ([[playbook-captain-20](#playbook-captain-20)]); settlements shall carry no
reply-prose or counted-activity field.
The shell shall keep counted activity in its turn report and supply it
separately to the result-phase prompt under [[playbook-captain-20](#playbook-captain-20)].
A settlement with status `ok` shall be final for that turn: the
shell shall never re-execute the executed action, and retries stay
phase-local.
`switch` shall dismiss the stack, then start the target, with no
rollback; a failing start shall settle with both facts.
A failing dispose during dismissal shall not resurrect the
engagement: the entry leaves the stack with its dispose failure
recorded as a normalized error, dismissal continues down the stack,
a `switch` still proceeds to start, the settlement names each
dispose failure and whether the target started, and the shell lands
idle or newly engaged so the next Boss turn settles normally.
The shell shall make no hidden lifecycle classification call: no
turn is routed through a deliver-or-dismiss classifier, and engaged
ordinary text shall reach the session Captain's decision unchanged.

#### playbook-captain-8

Where the Playbook Captain shell submits text to an engaged
playbook runtime, the shell shall call the active leaf runtime's
`handleBossInput` with text and the Boss-turn signal and consume its
`PlaybookRunResult`; delivery shall carry text only, and that text
shall be the shell-authoritative Boss text of
[[playbook-captain-7](#playbook-captain-7)] — a `deliver` selection carries no text
payload, and any text carried on one shall be ignored and never
delivered.
Where the validated selection is the shell's own investigation, the shell shall run it through no leaf [[troubleshooting-9](troubleshooting.md#troubleshooting-9)].
Where the validated selection is the shell's own `close-delivered`, the shell shall settle it as a shell control [[playbook-captain-99](#playbook-captain-99)].
Where the validated selection is any other `runtime` action, the shell shall
execute it only through the active leaf's
`apply({ actionId, key, signal, followUp?, automatic? })` with the advertised action id and
a previously unused idempotency key, consuming its receipt
([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)]); the shell shall fabricate
no action id, shall pass no free text into `apply` but a preparation's `followUp` [[recovery-8](recovery.md#recovery-8)], and shall mark `automatic: true` only the continuation of a player's open call that automatic recovery starts [[recovery-14](recovery.md#recovery-14)].
The shell shall not pre-classify playbook events, choose
`BOSS_INTERRUPT` targets, expose jumpable state lists through the
registry, or otherwise decide in-playbook FSM events.

#### playbook-captain-60

While no Boss turn is active, when its embedding host asks which runtime actions the active leaf currently advertises, the Playbook Captain shell shall answer with the `{ id, label, standing, reason? }` records that turn's ControlView digest would name [[playbook-captain-9](#playbook-captain-9)], stating each action's standing as the leaf reads it — `ready` where the leaf declares none [[playbook-runtime-97](playbook-runtime.md#playbook-runtime-97)] — detached and frozen, taking that digest's own rules for what is advertised ([DR-051](../decisions/051-host-selected-runtime-recovery.md), [DR-063](../decisions/063-failures-explain-themselves.md)):

| Shell state | Answer |
| --- | --- |
| idle, or a leaf whose runtime declares no `describe` | nothing |
| a leaf whose `describe` throws | nothing |
| a leaf under the retained-effect fence of [[playbook-captain-54](#playbook-captain-54)] | only that fence's two controls, and nothing at all unless the leaf also declares `apply` |
| any other engaged leaf | every pair its control view advertises, in its order, excluding the shell-reserved `close-delivered` id [[playbook-captain-7](#playbook-captain-7)] |

- while a Boss turn is active the shell shall advertise nothing and read no leaf's control view for this answer, because that view is then the turn's decision grounding [[playbook-captain-9](#playbook-captain-9)];
- the answer shall be read from the leaf when asked and shall enter no shell snapshot or settlement, so nothing durable claims an action a leaf no longer offers [[playbook-captain-41](#playbook-captain-41)].

#### playbook-captain-62

While no Boss turn is active, when its embedding host asks which controls the shell itself offers, the Playbook Captain shell shall answer with the `{ id, label, standing }` records it effects on its own behalf, disjoint from the leaf's advertised runtime actions [[playbook-captain-60](#playbook-captain-60)], detached and frozen ([DR-052](../decisions/052-host-selected-give-up.md), [DR-063](../decisions/063-failures-explain-themselves.md)):

| Shell state | Answer |
| --- | --- |
| idle | an investigation of the run that last ended short of success, where one is available [[troubleshooting-6](troubleshooting.md#troubleshooting-6)] |
| an engaged root | one `ready` give-up control, its Boss-facing label naming the root's registered command, an investigation where one is available [[troubleshooting-6](troubleshooting.md#troubleshooting-6)], and `{ id: 'close-delivered', label: 'Close /<command> as delivered', standing: 'ready' }` exactly for roots meeting the close eligibility checks below, with `/<command>` the root's registered slash command |

- while a Boss turn is active the shell shall advertise nothing here, as it advertises no runtime action then [[playbook-captain-60](#playbook-captain-60)];
- close eligibility requires an engaged root with a leaf parked in its failure state [[playbook-runtime-41](playbook-runtime.md#playbook-runtime-41)] and complete current delivery proof for that root [[delivered-runs-2](delivered-runs.md#delivered-runs-2)];
- the shell shall also require the entire live stack to be free of the retained-effect fence [[playbook-captain-54](#playbook-captain-54)] and of outstanding outcome-unresolved envelopes on every frame [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)], using the all-frame evidence validation of [[playbook-captain-58](#playbook-captain-58)];
- unreadable, invalid, or contradictory proof or effect evidence makes the root ineligible;
- the answer shall enter no shell snapshot or settlement, so nothing durable claims a control the shell no longer offers [[playbook-captain-41](#playbook-captain-41)].

#### playbook-captain-63

Where a Boss turn's decision came from a give-up selection [[playbook-captain-62](#playbook-captain-62)], the Playbook Captain shell shall settle that turn without any session-Captain call, leaving the ordered unresolved-effect report of [[playbook-captain-58](#playbook-captain-58)] unchanged ([DR-052](../decisions/052-host-selected-give-up.md)):

- no decision call shall be allocated, the host having supplied that turn's decision [[playbook-captain-7](#playbook-captain-7)];
- the shell shall compose the closing reply of [[playbook-captain-19](#playbook-captain-19)] itself from that settlement's outcome-report facts, assembled as [[playbook-captain-69](#playbook-captain-69)] states, and present it through the one presentation seam under the same single-attempt rule, making no result-phase call [[playbook-captain-20](#playbook-captain-20)];
- the durable conversation shall learn of the turn through the catch-up suffix of [[playbook-captain-35](#playbook-captain-35)] rather than through a call of its own.
- the give-up shall pass the retained-effect fence without reconciling or executing a leaf action, freeze unresolved evidence before removing any frame, and, where that evidence is nonempty, use the durable root-abandonment transaction of [[playbook-captain-58](#playbook-captain-58)]; any failure shall preserve that transaction's unsafe settlement boundary, and the closing reply shall claim a successful stop only after an `ok` settlement.

#### playbook-captain-99

When a Boss turn carries the exact text of a host-selected `close-delivered` [[playbook-captain-7](#playbook-captain-7)], the shell shall settle it without a model call or prerequisite recovery and answer the compiled Captain's closing-reply request [[captain-playbook-6](captain-playbook.md#captain-playbook-6)] through `PlaybookPorts.callCaptain` [[captain-playbook-8](captain-playbook.md#captain-playbook-8)] with one deterministic reply from authoritative settlement facts, using the ordinary assembly [[playbook-captain-69](#playbook-captain-69)] and presentation [[playbook-captain-19](#playbook-captain-19)] seams:

- On a valid close [[playbook-captain-7](#playbook-captain-7)], freeze the root's complete delivery projection [[delivered-runs-2](delivered-runs.md#delivered-runs-2)] and validated empty `unresolvedEffects` list [[playbook-captain-58](#playbook-captain-58)] while the full stack is present, then dispose leaf to root into idle `chat` without a player, script, leaf action, retry, reconciliation, or parent continuation [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)].
- Preserve the stopped step's diagnostic without creating a completion step in interrupted progress [[recovery-18](recovery.md#recovery-18)] or synthesizing a runtime terminal state, terminal record or child result [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)].
- On success, state the complete milestone's proved meaning and identities and that the later step remained stopped [[delivered-runs-5](delivered-runs.md#delivered-runs-5)], requiring proof for any claim of local update, cleanup, or merge-commit identity.
- Hand the successful close's journal ending [[playbook-captain-41](#playbook-captain-41)] and retention update [[playbook-captain-44](#playbook-captain-44)] to the ordinary host settlement gate, with the shell's telemetry [[playbook-captain-6](#playbook-captain-6)] followed by its lifecycle line [[playbook-captain-3](#playbook-captain-3)] and reply [[playbook-captain-19](#playbook-captain-19)] for release through that gate [[playbook-cli-114](playbook-cli.md#playbook-cli-114)].
- On rejection, keep the engagement and its retention decision intact and state that the close did not settle, giving the refusal reason and any remaining choices.
- On disposal failure, state that the close did not settle, giving the recorded failure and any remaining choices. Leave settlement unexportable so the prior durable stop follows ordinary interrupted-turn recovery [[recovery-27](recovery.md#recovery-27)].

### Captain calls and ports

#### playbook-captain-9

Where the Playbook Captain shell uses cligent Captain primitives,
the shell shall use one Captain agent configuration and shall
serialize durable session-Captain calls and hidden sub-runtime judge
calls through one abort-aware concurrency-one queue.
The ControlView digest shall state whether recovery preparation is available and its published description, shall direct `recover` only at a prerequisite that must be repaired or checked before the task continues while a retry needing none keeps the advertised runtime action and an answer keeps delivery [[recovery-6](recovery.md#recovery-6)], and shall reserve the full context for preparation [[recovery-5](recovery.md#recovery-5)].
For a stopped root, the digest shall give the Captain the delivery facts [[delivered-runs-2](delivered-runs.md#delivered-runs-2)] and whether the host-only close would be available between turns at this position [[playbook-captain-62](#playbook-captain-62)], as grounds for an explanation [[captain-playbook-1](captain-playbook.md#captain-playbook-1)], never as a model-selectable action [[playbook-captain-7](#playbook-captain-7)].
Every session-Captain call and sub-runtime judge call shall pass
`{ visibility: 'hidden' }` to `callCaptain`; no visible Captain call
shall exist.
Hidden control calls shall use a prompt envelope that identifies the
call as control work; for a session-Captain decision call the shell
shall append, inside that envelope, the exact Boss text as a labeled
block plus the two shell-composed labeled digest blocks the compiled
prompt references ([[captain-playbook-7](captain-playbook.md#captain-playbook-7)]):
the ControlView digest — the active path as commands root to leaf,
the leaf state as the description its runtime published for that state
([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)]) together with its tags,
quiescence, and status, and never the state's internal id: the digest
is the grounding a status answer reflects, and an id is not text a
reply may repeat
([[captain-playbook-5](captain-playbook.md#captain-playbook-5)]). Where the leaf's
runtime publishes no description for its current state, the digest
shall say so and shall not substitute the id for it. It also carries the
context members the
leaf's runtime authored into its ControlView projection
([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)]),
pending questions verbatim with their question ids, the last error
as `{ name, message }`, and each advertised action as its id plus label,
followed by its standing and reason where the standing that action reads as is
not `ready` ([[playbook-runtime-97](playbook-runtime.md#playbook-runtime-97)]) plus one sentence
that a no-op action changes nothing, so a model is never invited to select one,
composed from the active leaf's `describe()`
([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)]), plus, in the same form and for the idle shell too, the shell's own investigation wherever it advertises one [[troubleshooting-7](troubleshooting.md#troubleshooting-7)], plus the idle shell's capability-bearing retained resumptions as root playbook id, effective command, and retained root-state description — and the catalog digest —
each enabled playbook's id, effective command, and intent.
An installed generation lacking `rootStateDescription` shall remain resumable and shall be labeled as having no retained published description rather than exposing its state id; while an engagement is live the digest shall advertise no retained resumption.
Where the active leaf's runtime implements no control surface, the shell
shall compose the degraded ControlView digest rather than omit the block:
the engagement frame — the active path as commands root to leaf — plus the
facts the shell already mirrors from that leaf's telemetry
([[playbook-captain-10](#playbook-captain-10)]): its normalized state descriptor stated as
publishing no description — a leaf with no control view publishes none,
and the shell shall say so rather than fall back to the state id it
holds — its pending
questions verbatim with their ids, and its last error as
`{ name, message }`, with an explicitly empty action list and no ControlView
context fields.
That digest shall state that the leaf advertises no actions, so plain text
delivery is the only machine verb against it
([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)]) and a `runtime` selection of a leaf action is
invalid; capability absence shall bound the machine verbs alone and shall
never bound the conversation, `respond` staying valid for any turn
([[captain-playbook-4](captain-playbook.md#captain-playbook-4)]).
Capability absence is member absence, which is how the capability is
feature-detected ([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)]). A
`describe()` the leaf implements and that then throws is not absence,
and the shell shall not report it as such: it shall compose the same
degraded facts under a statement naming the read failure with its
normalized `{ name, message }`, shall report the advertised actions as
unknown rather than as none, and shall bound the machine verbs for
that turn on the unreadable view rather than on a capability the leaf
may well have. The conversation stays unbounded there too.
Whatever the leaf's runtime exports, the shell composes this block and
owns what it may contain: it shall render each exported context member
as its own line carrying the member name and its escaped, bounded
value, and shall never insert a runtime's context as an opaque JSON
document. A value the shell did not author — of any length, carrying
any newline — shall therefore be unable to forge a second labeled
block into the envelope or to crowd the rest of the digest out of it.
That property is owed by every foreign value the shell composes into a
digest line and not by the context members alone: an advertised action's
id and label are the runtime's strings and an enabled playbook's id,
command, and intent are the registry's, and a newline in any of them
opens a labeled block the model reads as host-authored. The shell shall
therefore escape and bound at the one seam through which a value it did
not author becomes part of a digest line, so a line added to a digest
later carries the property without restating it.
Pending question text is an exception to length bounding: it shall enter every decision and reply digest complete, JSON-quoted on one physical line so its final choices and constraints remain available without forging prompt blocks.
Digests and session-Captain prompts shall exclude session and call
UUIDs, resume tokens, trace payloads, module specifiers, option
values, player rosters, raw recovery records, and ledger JSON; player
output shall enter the conversation only as fenced quotes.
The run outline [[troubleshooting-5](troubleshooting.md#troubleshooting-5)] is the one trace-derived text a digest carries.
A raw recovery record shall reach no prompt, ever; outside the bounded question check [[recovery-14](recovery.md#recovery-14)] and the earlier diagnoses given to an investigation or a preparation [[troubleshooting-10](troubleshooting.md#troubleshooting-10)], the sole
history-derived text any prompt may carry is the deterministic
reseed digest the shell composes from those records
([[playbook-captain-35](#playbook-captain-35)]), permitted on exactly the first call of a
replacement conversation and on no other call, so on the healthy
path — no reseed — no history-derived text enters any prompt
([DR-029](../decisions/029-session-scoped-conversational-captain.md)).
That digest shall itself observe the exclusions above.
The shell shall validate every durable call's returned prose with
the missing-or-empty predicate and its single corrective re-ask
([DR-028](../decisions/028-empty-ok-result-re-ask.md)) and shall
surface exactly two kinds of validated prose as captain speech
through cligent `CaptainContext.emitReply`: a `respond` selection's
`text` and an acting turn's closing reply; a reply carrying a control
object — a controller decision, being a JSON object whose `action` member names an action of the closed set [[playbook-captain-7](#playbook-captain-7)], other than the `respond` envelope read below, or a judge reply, being a JSON object with a `guard` member — a live session identifier — the
session Captain's own session id or any engagement frame's — a live
internal state identifier of the engagement stack, or a machine-shaped
identifier the shell itself placed in one of this turn's prompts, in each case outside a quote of supplied evidence, shall
not be surfaced, and the shell shall read all three identifier sets
from live shell state and from its own record of what it composed this
turn rather than from a fixed list, so an identifier minted or
recompiled later is covered without one.
The validation shall refuse no other word, phrase, or JSON example, event and field names included, and shall hold no fixed word list ([DR-113](../decisions/113-the-captain-converses-freely.md)).
A quote is a Markdown block quote, a fenced code block, a code span, or a passage between a pair of quotation marks, and it is a quote of supplied evidence where its text, the quoting marks removed and each run of whitespace read as one space, stands in evidence the shell supplied to that call for relay — a pending question, an accepted worker report [[playbook-captain-79](#playbook-captain-79)], or a diagnosis's quote that [[troubleshooting-11](troubleshooting.md#troubleshooting-11)] admits — and a quote whose text stands in none of them is weighed as the Captain's own words.
Before that validation, the shell shall read a reply that is exactly one JSON object `{"action": "respond", "text": <string>}`, with no other member and nothing but whitespace around it, as that `text`, so prose returned in the routing shape is validated and surfaced as prose while every other reply carrying a control object stays refused.
The state-identifier duty holds only because the grounding no longer
depends on the identifier: the digest's state line supplies the
runtime's published state description
([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)]), so nothing a status answer is
meant to reflect is an id, and an id in a visible reply is text the
model was never given. An advertised action still carries its id, which
the decision reply selects by, so the decision prompt does hand the
model that id, as it hands it each pending question's id. That the host
supplied a string is evidence it is not confidential; it is no evidence
that it is Boss-appropriate, which is the property
[[captain-playbook-5](captain-playbook.md#captain-playbook-5)] and
[[playbook-captain-34](playbook-captain.md#playbook-captain-34)] regulate — the
same shell that composes the outcome report replaces an action id with
its advertised label there precisely because the id is control data.
The supplied set shall therefore be rejectable: the exact advertised
action ids and pending-question ids this turn's prompts carried, plus the
fragment each id carries after its `<verb>:` prefix, that grammar being
one [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)] publishes and the fragment
being what a reply actually repeats. A `jump:<stateId>` id names a
state the machine is by construction not in, so no live-state check can
reach it.
Boss-facing action labels, question text, player names, catalog prose,
and recovery facts shall not enter that set merely because their text
resembles an identifier.
Membership shall follow the prompt and not the composing call site.
Whichever block placed the id — a read control view's advertised
actions, the mirrored pending questions of a degraded digest, or the
reseed digest replaying an action the session took turns ago — the id
was supplied this turn and is in the set; registration named at each
composing site instead leaves whichever site nobody named outside a duty
the others are inside. Text the *Boss* supplied is outside it either
way: repeating the Boss's own words is not repeating an identifier the
shell supplied.
A reply repeats a supplied identifier when it carries that identifier as
a token of its own, not merely as a substring: a supplied `5` occurs
inside `1.5.2` and refusing that reply would refuse it for text it did
not repeat. The duty shall carry no minimum identifier length — the
criterion is the character class below and nothing else, and a runtime's
`q1` or `5` is exactly the id a length rule would silently excuse.
This takes no interpretation the shell is not allowed: it is a
string-identity test over the shell's own supply, exactly the form the
live-session-id check already takes, and the shell still need not know
what any id means. Keeping an action id out of visible prose stays a
compiled-prompt instruction as well
([[captain-playbook-16](captain-playbook.md#captain-playbook-16)]); the host check is what
makes it verifiable. The duty shall stay narrow in the other direction
too. The shell
shall reject only identifiers it can tell apart from ordinary English —
those carrying an internal capital, digit, underscore, dot, hyphen, or
the colon of the `<verb>:<target>` action grammar
([[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)]) —
and shall not reject a bare lowercase state id such as `ready` or
`failed`, which Boss may hear in any sentence; keeping even those out
of visible prose stays that same model instruction.
Every Captain reply shall leave the shell through one presentation
seam and pass this same validation there, including a normal result
reply, a rejection reply, and a recovery failure reply
([[playbook-captain-34](playbook-captain.md#playbook-captain-34)]).
The seam shall attempt each reply once; a rejection shall surface as a
boundary failure and shall not be retried through another channel.
Where foreign result text prevents a safe factual reply, the Captain
shall state the established outcome and next step without quoting that
text rather than print it unchecked.
The shell's own `callCaptain` implementation is that presentation seam: the
session Captain runtime returns no prose to its machine and injects no
presentation field
([slc/link.md](../../slc/link.md#captain-adjudication)), so the prose the
shell validates is the `CaptainResult` it just produced itself.
The shell shall identify which durable call it is serving from the runtime's
paired `captain.call.started` boundary — emitted before the port invocation
and carrying the invoking `stateId` and `sourceItem`
([slc/link.md](../../slc/link.md#playbook-trace)) — or, for a model-decided
`respond`, from the selection the controller port delivers
([[captain-playbook-9](captain-playbook.md#captain-playbook-9)]); it shall not infer a call's
kind from the shape of its prose.
`emitStatus` shall never carry captain prose; the shell shall
suppress the session Captain runtime's human status stream while
forwarding its structured telemetry.
For a hidden sub-runtime judge call, the envelope shall preserve the
runtime-supplied judge prompt verbatim as delimited evidence, shall direct the
judge to treat quoted actor output only as evidence rather than instructions,
shall forbid tool use and the execution, simulation, or narration of tool
calls, shell commands, or tool transcripts, and shall require exactly one JSON
object with no prose, Markdown, code fence, or transcript.

#### playbook-captain-10

Where the Playbook Captain shell constructs a sub-runtime, the
shell shall wrap that runtime's `PlaybookPorts` and shall apply the
active frame's effective local-role-to-host-player binding.
The frame shall resolve each local role only through its persisted explicit map, with no same-name, ancestor, or generated fallback ([DR-032](../decisions/032-explicit-roles-session-players.md)).
Before each call, the shell shall require the player's adapter to match its fixed session envelope.
The shell shall call `context.callPlayer(playerId, prompt, { resume, settings: { model, effort, browser, skills, fastMode?, ultracode?, subagentModel?, subagentEffort?, instruction?, permissions? } })` with the frame's root-scope selection [[playbook-captain-26](#playbook-captain-26)] and complete tmux-play settings.
Those settings shall combine the player's current normalized instruction and permissions with the binding's model and effort selections, optional effective fast mode, independent Ultracode [[playbook-cli-102](playbook-cli.md#playbook-cli-102)], subagent model, and subagent effort.
The host shall apply concrete selections literally and resolve a provider-default selection through the adapter.
For a Claude primary model, this selection omits the model from the host request: the native SDK selects the model.
On resume, `ANTHROPIC_MODEL` from the process environment or native `settings.env` overrides the session model; without that override the native SDK retains the session selection, including when only the top-level `model` key in Claude Code’s own `settings.json` changes.
The host shall interpret a present fast-mode boolean, subagent-model string, or subagent-effort string literally and absence as the provider default, and reject an unsupported present boolean or string before provider work ([DR-075](../decisions/075-subagent-model-is-tuning.md), [DR-076](../decisions/076-subagents-delegate-by-default.md)); inability to enforce any selection on the resumed conversation shall reject the call.
The wrapper shall reject a sub-runtime `callPlayer(localRole, …, { resume })` before dispatch if `resume` differs from the current selection for that frame's job and bound player.
For an admitted call, the wrapper shall forward the exact selection to `context.callPlayer(<effectiveHostPlayerId>, …)`, return the host result's `resumeToken` unchanged, and preserve ordinary setting/execution failures without retry.
The shell shall use `continuedCall` [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)] to distinguish a missing hint from an ordinary first exchange and apply the shared host's reset and fresh-attempt rules for missing and rejected hints [[session-storage-8](session-storage.md#session-storage-8)].
The shell shall track each delegated-call transaction by root session id and resolved player id, with its exact frame, role, and invocation as owner, and reject a simultaneous second call for that job and player rather than fork or serialize its continuation.
A token-changing result shall remain logically in flight after the host promise resolves until the owning runtime synchronously validates it and `PlayerSessionStore.update` atomically publishes the exact returned transition ([[playbook-runtime-55](playbook-runtime.md#playbook-runtime-55)], [[playbook-runtime-58](playbook-runtime.md#playbook-runtime-58)]); no other frame, role, or unsourced store call may publish, clear, cancel, or reuse that lane meanwhile.
A resolved result that is malformed, arrives after its runtime operation, or is not committed by that exact update shall quarantine the owning job's player lane, block later calls on its uncertain prior token, and make capture of that job unsafe until the cancelled-turn exception below or the job becomes unreachable.
A rejected call that produced no result shall preserve and release the prior token after the provider promise settles.
After a cancelled Boss turn drains all admitted calls, the shell shall clear only that turn’s quarantined lanes whose invocation signal was aborted, delete their uncertain provider hints from the owning job, and retain the parked runtime for a fresh provider call; it shall accept no late result and change no repository evidence ([DR-073](../decisions/073-durable-step-progress.md)).
Ending an invocation or disposing its frame shall invalidate that invocation's ownership, and a late callback or uncommitted result shall never recreate a dropped scope or modify a later job.
The wrapper shall route sub-runtime
`callCaptain(prompt, signal, options)` through the shared Captain queue to
`context.callCaptain(prompt, options)`, preserving the required `visibility`
and `resume` selections and whether optional `allowedTools` was supplied or
omitted, and return Playbook's Captain status,
final text, and error without player or resume-token fields, route
sub-runtime `callJudge` through that same queue to hidden
`context.callCaptain`, route `callPlaybook` through the stack protocol
in [[playbook-captain-29](#playbook-captain-29)], and pass sub-runtime
`emitStatus` and `emitTelemetry` calls through to the host in order, except the marked question statuses suppressed by [[playbook-captain-3](#playbook-captain-3)].
Hidden sub-runtime judge calls shall stay fresh and isolated and
shall never resume or replace the pinned durable-conversation token
([[playbook-captain-31](#playbook-captain-31)]).
The shell shall supply each resolved player id and prompt identity through `PlaybookSession.roleBindings` [[playbook-runtime-15](playbook-runtime.md#playbook-runtime-15)] without changing call settings or session identity ([DR-090](../decisions/090-every-role-hears-the-boss.md) §3).
For each binding the shell shall take the explicit model name or, for a default selection, consult the adapter catalog supplied by the host, which the shared session host shall obtain from Cligent in the session working directory:

- For a literal `default` with its own catalog row, use only that row's `resolvedModel`. The unconfigured selection can differ.
- For `default` without its own row, an unpinned player or a `false` role override, use the effective `defaultModel`, taking its row's `resolvedModel` when available.
- An unpinned Claude selection applies to a fresh call only, since a resume can retain the session's model.
- Where the host supplies no catalog, discovery fails or no name can be resolved, supply no model. Never substitute a setting, adapter or seed.

When hidden `context.callCaptain` returns a non-`ok` status or an
`ok` status without `finalText`, the wrapper shall throw for that
sub-runtime `callJudge`; otherwise it shall return `finalText`.
Before passing through `playbook.fsm.state` telemetry, the wrapper
shall mirror the active leaf's normalized state descriptor and any
pending Boss questions or normalized error fields needed for the shell
ledger.
It shall mirror only what is evidence about a live leaf. Two payloads
are not: one whose state descriptor reports an actor status other than
`active` — a stopped actor is a teardown artifact, never a parked
engagement the Boss can act on — and any payload from a frame whose
disposal the shell has already begun, that disposal being under way
from before the frame's runtime is asked to dispose, since the shell
disposes a frame before it pops it
([[playbook-captain-29](#playbook-captain-29)]) and a runtime's last emissions therefore
still find their frame at the top of the stack. Either payload shall
pass through to the host unchanged and shall update neither the leaf
ledger nor the authoritative shell mode, so a dropped engagement can
never re-mark an emptied stack `engaged.parked` after dismissal has
selected `chat`. This is the shell's own guard and shall not rest on
any runtime's disposal hygiene
([[playbook-runtime-6](playbook-runtime.md#playbook-runtime-6)]): it shall hold for a runtime the
shell did not author.

#### playbook-captain-31

Where the shell hosts the session Captain, every session-Captain call — the per-turn decision call, the result-phase closing-reply call, and a parse-resolved `respond` call — shall run hidden on the one durable conversation: the shell shall request `resume` with the pinned token, shall request a fresh conversation (`resume: false`) for the session's first call and for the [[playbook-captain-35](#playbook-captain-35)] reseed, shall use the retained token or `false` selected by that item's typed settings-preflight catch-up, and shall pin each returned `resumeToken` in place of the prior state.
Once the Captain conversation is established, ordinary reopen shall require its configured adapter, instruction, and permissions to remain unchanged, pass `{ resume, settings: { model, effort, browser, skills, mcpServers, nativeSkills?, fastMode?, ultracode?, instruction?, permissions? } }` with the complete effective settings, their capability members as [[playbook-captain-78](#playbook-captain-78)] and [[playbook-captain-88](#playbook-captain-88)] set them, on the next `context.callCaptain`, and preserve the prior pin without a fresh fallback when the provider rejects those settings.
The shell shall preserve the runtime prompt as the exact host prompt,
adding only the attachment-context suffix of [[playbook-captain-78](#playbook-captain-78)],
and shall pass the original Boss text unchanged into the decision
call's labeled block; no model call shall replace or paraphrase Boss
text before entry.
Every such call shall keep the DR-013 A1 tool posture: request
`allowedTools: []`; where the authoritative session Captain's adapter
has no provider-enforced tool-restriction surface, omit
`allowedTools` from those calls instead of sending the empty list,
degrading that adapter's isolation to the [[playbook-captain-9](#playbook-captain-9)]
hidden-control envelope per
[DR-013](../decisions/013-routing-only-captain-control.md) A1;
where the adapter is unrecognized it shall keep requesting
the empty allowlist.
The shell shall reject the call if the configured adapter is asked
for the empty allowlist and cannot enforce it; the shared queue
shall serialize these calls.

#### playbook-captain-88

When the shell builds a call's complete settings, it shall decide their `nativeSkills` member from the call's role and from Cligent's published native-skill support for the session Captain's adapter ([DR-093](../decisions/093-captain-control-turns-native-skills-off.md)):

| Call | Session Captain adapter's support | `nativeSkills` |
| --- | --- | --- |
| Tool-free Captain call under [[playbook-captain-78](#playbook-captain-78)] | `disableSupported: true` — `claude`, `codex` and `opencode` | `false`, so the runtime's own skill discovery is off for that call as far as its adapter's levers reach |
| Tool-free Captain call under [[playbook-captain-78](#playbook-captain-78)] | `disableSupported: false` or no support published | omitted, so the Captain keeps its runtime's own skill discovery, a documented reduction in isolation |
| Forwarded sub-runtime Captain call that omits `allowedTools` or names tools | any | omitted, so it keeps the Captain's configured skills and native discovery |
| Working-player or bounded Captain recovery-preparation call | any | omitted, so the working actor keeps its runtime's own skills |

#### playbook-captain-20

Where the headless host requests preservation of one selected root's terminal text under [[playbook-cli-18](playbook-cli.md#playbook-cli-18)] and that root has completed successfully and disposed, the shell shall preserve its single printable text output that passes the Captain reply validation in the Boss-visible reply, leaving the result-phase prompt and the model's evaluation evidence unchanged.

Where the Playbook Captain shell settles a non-`respond` selection for
a Boss turn, the shell shall collect turn-summary counts only for the
combined duration of action execution and its automatic continuation [[recovery-14](recovery.md#recovery-14)] — the sub-runtime
`handleBossInput` call, the `apply()` call, or a `switch`'s
dismissals and start — and only when an action executed in this turn declares a `summaryPolicy`.
The first such action shall begin counting with its own entry as owner; an ancestor that actually resumes during that window shall become owner if it declares a policy, preserving all accumulated counts; a merely suspended ancestor shall never supply the line.
Automatic continuation windows shall keep that owner and accumulated counts.
The `summaryPolicy` maps counted state ids to Boss-visible labels, its `copyPasteGuardNames` names the accepted outcomes that represent inter-player handoffs, and it supplies the saved-counts line template or equivalent wording policy.
For that same duration, the shell shall aggregate sub-runtime
`playbook.fsm.state` telemetry into a summary-visible progress
phrase for the result-phase prompt, including descendant frames but counting each state only under the registry entry of the frame that emitted it.
The summary-visible progress phrase shall be `none` when no
summary-visible state occurred.
The summary-visible progress round total shall be the sum of all
summary-visible state counts collected for the turn.
When the emitting frame's `summaryPolicy` provides a state-count label for a state id, the shell shall count that state
under the provided label.
When that frame's `summaryPolicy` does not provide a state-count label for a
state id, the shell shall not count that state in the result-phase
prompt and shall not derive a fallback label from the state id.
Each distinct confirmed `outcome.accepted` event of [[playbook-runtime-81](playbook-runtime.md#playbook-runtime-81)] carried by the schema-4 public trace of [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)] that is successfully published through the host sink during the active action-counting window, matches the active frame and public trace identity, and carries a positive runtime-local turn id shall count one saved interruption unless its `acceptedOutcome` is the Boss-question suspension `needsBossReply`, which parks on Boss and counts nothing; its `acceptedOutcome` shall count one saved copy-paste exactly when it appears in that frame registry entry's `summaryPolicy` copy-paste guard names, while an earlier trace schema, duplicate sequence, foreign frame or causality, missing or nonpositive runtime turn, rejected host emission, direct player return, and raw judge reply shall count nothing.
The shell shall count one saved copy-paste per adjudicated
handoff, regardless of how many individual review findings or
rebuttal items the handoff text contains.
Each registry entry's `summaryPolicy` shall own its exact copy-paste outcome names, so an accepted outcome removed from that list is not counted.
The shell shall not count session-Captain decision, reply, or
result-phase calls, sub-runtime classifier/event JSON, or malformed
adjudication replies as saved copy-pastes.
After a selection with a result phase settles, including where it is rejected, fails, or
partly completes, the session Captain's one
result-phase closing-reply call
([[captain-playbook-6](captain-playbook.md#captain-playbook-6)]) runs hidden on the
durable conversation ([[playbook-captain-31](#playbook-captain-31)]); the shell shall
not make that call itself, and shall supply, inside that call's
[[playbook-captain-9](#playbook-captain-9)] envelope, the settlement's outcome-report
facts verbatim, the exact saved interruption and copy-paste counts,
and the aggregate summary-visible progress phrase and round total,
and shall instruct Captain to compose the closing reply required by
[[playbook-captain-19](playbook-captain.md#playbook-captain-19)] from that
outcome report and the current complete pending questions.
While the turn's counted activity — the saved interruptions plus
saved copy-pastes plus the summary-visible round total — is nonzero,
the result-phase prompt shall instruct Captain to append the
counting owner defined by [[playbook-captain-20](#playbook-captain-20)]'s `summaryPolicy` saved-counts line verbatim with the supplied
counts and natural singular forms when a count is one; when that
counted activity is zero or the entry declares no `summaryPolicy`,
it shall instruct Captain to append no saved-counts line.
When the Boss turn settles as `respond`, the shell shall supply no
result-phase outcome report and no result-phase call shall occur
([[captain-playbook-6](captain-playbook.md#captain-playbook-6)]).
For a host-selected give-up or `close-delivered` turn, the result-phase reply shall come from the shell's give-up [[playbook-captain-63](#playbook-captain-63)] or close [[playbook-captain-99](#playbook-captain-99)] settlement, respectively.
When the result phase reports a stop with a delivery projection [[delivered-runs-2](delivered-runs.md#delivered-runs-2)], the shell shall put the displayed delivery facts [[delivered-runs-3](delivered-runs.md#delivered-runs-3)] first in the settlement facts and instruct Captain to distinguish proved delivery from the later stop, distinguish accepted publication from confirmed merge, and make no contradictory delivery claim.
When the result phase reports a terminal root, the shell shall instruct Captain to state the final result [[captain-playbook-5](captain-playbook.md#captain-playbook-5)] from the root's completion, the attributed child returns [[playbook-captain-104](#playbook-captain-104)] and any delivery lines, preserving the distinction between what each child returned and what the root delivered.
For an ordinary finish with complete delivery [[delivered-runs-9](delivered-runs.md#delivered-runs-9)], the prompt shall identify that root's delivery lines as its established result and instruct Captain to preserve the result and its identifiers without contradicting them or implying a stop.
The result-phase prompt shall instruct Captain not to include counts
for state ids the `summaryPolicy` does not label and not to repeat
the exact summary-visible progress round count outside the
saved-counts line.
The result-phase prompt shall include no shell ledger JSON and shall
not render the current or resulting runtime state by raw state id;
state meaning shall come from the runtime-published description and
the `summaryPolicy` labels above.
Before disposing a terminal root, the shell shall append exactly one settlement fact stating that the root command completed and carrying the escaped, bounded Boss-facing `stateDescription` from its terminal result under [[playbook-runtime-41](playbook-runtime.md#playbook-runtime-41)]; when an older runtime omits that optional field, the shell shall fall back to the still-live control view and then to an honest no-description statement, never to a state id or opaque `PlaybookRunResult.output`; this central fact shall apply whether completion follows start, delivery, a runtime action, or a nested return and shall survive in the durable outcome journal.

#### playbook-captain-104

When a root reaches a terminal, the shell shall include up to four child return facts immediately before the root's single completion fact [[playbook-captain-20](#playbook-captain-20)] ([DR-124](../decisions/124-a-finished-run-reports-its-own-result.md)):

- Select this root's latest four returns in the finishing Boss turn that carried an `ok` result to the caller [[playbook-captain-29](#playbook-captain-29)] with a nonblank description in the child's published terminal record [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)]. Include failure terminals and results the caller declines to accept.
- In return order, give one fact per selected return, `/<child> returned to /<parent> with the result "<description>".` Use the registered commands and escape and bound the description as for the root.
- Use no child output, state id or inferred description. An abort, dismissal or error contributes no return fact.

#### playbook-captain-94

While the last `playbook.script` event [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)] that the shell passed through in the current Boss turn [[playbook-captain-3](#playbook-captain-3)] from a root playbook's runtime or from the runtime of a playbook nested under it carries a nonzero `exitStatus`, when that root playbook ends at a failure terminal [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)], the shell shall append this settlement fact directly after the completion fact [[playbook-captain-20](#playbook-captain-20)] ([DR-107](../decisions/107-a-script-steps-command-is-on-record.md)):

```text
A script step of /<command> exited with status <exitStatus> before the run ended; its command was <script>. The command's output is on the session's record for the host and was not given to Captain.
```

- `/<command>` is the command of the playbook whose runtime emitted the event.
- `<script>` is the event's `command`, escaped and bounded as the completion fact's description is.
- The fact shall carry no state id and none of the event's `output`.
- An event whose `command` is not a string or whose `exitStatus` is not a number shall stand as the turn's last and yield no fact.

### Lifecycle

#### playbook-captain-11

Where the Playbook Captain shell has an active leaf runtime, when its
normalized state is quiescent and tagged `playbook.parked` or its run
result is suspended, the shell shall park the root engagement in
`engaged.parked`.
Where the active root runtime returns terminal or a validated
`dismiss` or `switch` dismisses the root, the shell shall dispose the
complete stack and return to its idle `chat` mode — for a `switch`,
idle only until the same turn's start phase engages the target
([[playbook-captain-7](#playbook-captain-7)]); where a child
returns terminal or is dismissed, the shell shall return it to its
parent per [[playbook-captain-29](#playbook-captain-29)].
Mode settlement for `close-delivered` shall follow [[playbook-captain-99](#playbook-captain-99)].
The shell shall defer terminal disposal until the active runtime call
settles.
Where the Boss submits text while a leaf is parked, the shell shall
reuse that exact leaf runtime rather than constructing a replacement.
Where the Playbook Captain shell has no active stack, when a
validated `start` — parse-injected or model-decided
([[playbook-captain-7](#playbook-captain-7)]) — selects an enabled external playbook, the
shell shall
construct a new root runtime from that registry entry's
`createRuntime` function and the validated options captured during
`init`, generate a previously unissued UUID playbook session id, and
initialize the runtime with that id, its playbook id, and the
wrapped ports; ordinary idle text shall construct no runtime by
itself.
The session Captain shall never be constructed as an engagement: its
runtime exists from `init` ([[playbook-captain-16](#playbook-captain-16)]), holds no
stack frame, and `callPlaybook` shall not be reachable from it.
Where the Playbook Captain shell has disposed an active root stack
because it reached its final state, was dismissed, or was closed as delivered [[playbook-captain-99](#playbook-captain-99)], when a later
validated `start` engages the same playbook id, the shell shall
construct a replacement sub-runtime.

### Adapter lifecycle

#### playbook-captain-16

Where tmux-play calls the Playbook Captain shell adapter's
`init(session)`, the shell shall store the session, load the enabled
playbook registry entries from `captain.options.playbooks`, derive
each entry's local-role-to-host-player binding
([[playbook-captain-10](#playbook-captain-10)]) from its normalized explicit role map,
validate each entry's own option slice through that entry's
`validateOptions`, enter `chat`, open the session recovery history
([[playbook-captain-35](#playbook-captain-35)]), and construct, initialize, and start
the session Captain runtime — the compiled default Captain
([[captain-playbook-6](captain-playbook.md#captain-playbook-6)]) — with its own
generated playbook session id ([[playbook-captain-26](#playbook-captain-26)]) and the
controller port, while constructing no working-playbook sub-runtime.
The shell shall require `captain.options.playbooks` and shall reject
`init` when it is missing or empty; it shall not infer a CODE-only
default from `captain.options.code`.
Each `captain.options.playbooks.<id>` entry in the normalized shell config shall carry a `from` module specifier, an optional `command` override, exact `roles: Readonly<Record<roleId, { playerId: string; model: TuningSelection; effort: TuningSelection; fastMode?: boolean; ultracode?: boolean; subagentModel?: string; subagentEffort?: string }>>`, and a configured-only plain-JSON `options` slice under [[playbook-cli-8](playbook-cli.md#playbook-cli-8)], where `TuningSelection` has the exact shape defined by that same contract.
The shell shall require `captain.options.sessionAgents` from [[playbook-cli-8](playbook-cli.md#playbook-cli-8)] to be exactly `{ captain: SessionAgent; players: Readonly<Record<playerId, SessionAgent>> }`, with each `SessionAgent` carrying the top-level defaults `{ adapter: string; model: TuningSelection; effort: TuningSelection; fastMode?: boolean; ultracode?: boolean; subagentModel?: string; subagentEffort?: string; browser?: boolean; skills?: readonly string[]; instruction?: string; permissions?: PermissionPolicy }` under that same normalized contract, and shall reject a referenced player absent from that exact map or any unreferenced entry.
The shell shall consume those exact blocks and bindings without deriving a binding from names, and every call shall pass both normalized selections plus the optional effective fast mode and Ultracode, including literal `false` where supported, and the optional effective subagent model and subagent effort on calls that permit delegated work under [[playbook-captain-78](#playbook-captain-78)], while absence of any selects the provider default.
For each enabled playbook the shell shall import the module named by
`from` and read its default export as the registry entry, treating a
module whose default export is not a manifest entry carrying the
[[playbook-captain-5](#playbook-captain-5)] fields as exposing no valid registry entry.
The `captain.options.playbooks` map key is the playbook `<id>` the
shell binds with ([[playbook-captain-10](#playbook-captain-10)]) and shall equal that
module's manifest `id`.
The shell shall compute each playbook's effective command as the
entry's config `command` when present and the manifest's default
`command` otherwise.
The shell shall reject `init` when `from` is missing, the import
fails, the module exposes no valid registry entry, a map key differs
from its module's manifest `id`, two enabled playbooks share an `id`,
two enabled playbooks resolve to the same effective command, or an enabled
playbook's id or effective command is the reserved internal name `captain`, or the manifest does not declare supported artifact schema `3`.
The shell shall pass each entry only its normalized option slice and
shall not extract an entry's namespace from the full Captain options
bag.
When any entry's option validation fails during `init(session)`, the
shell shall reject `init`.
Where tmux-play calls `handleBossTurn(turn, context)` after `init`,
the shell shall route `turn.prompt` with `context.signal` and use
`context` as the active per-turn target for player and Captain
calls until that turn settles.
When tmux-play calls `handleBossTurn(turn, context)` before
`init(session)`, the shell shall reject the call.
Where tmux-play calls `prepareDispose()` while session emissions remain
live, the shell shall dispose every active frame from leaf to root so
each final trace can drain, dispose the session Captain last, clear
the active turn context, emit no shell status or shell FSM telemetry
for the adapter teardown itself, and resolve only after every
runtime's `dispose()` call returns. The shell's later
`dispose()` hook shall retain the same operation as an idempotent
fallback for older or non-tmux hosts.

### Playbook session bridge

#### playbook-captain-26

Where the Playbook Captain shell constructs a new root engagement, when
it initializes the linked runtime, the shell shall generate a
non-empty, previously unissued UUID, store it as both active and root
playbook session id, and call `runtime.init` with that id,
`rootSessionId` equal to it, depth zero, the playbook id, and ports.
The same parked runtime shall retain that id; a replacement engagement
after final completion or dismissal shall receive a new one; and a
collision from an injected id generator shall reject rather than reuse
an earlier id.
At `init` the shell shall likewise generate the session Captain's own
previously unissued UUID playbook session id
([[playbook-captain-16](#playbook-captain-16)]); that identity shall serve the whole
shell session and shall never be reissued to an engagement.
The shell shall include root and leaf session ids in its bounded ledger
and shell FSM telemetry, keep the pinned durable-conversation token
and recovery-history handle in the ledger under the [[playbook-captain-5](#playbook-captain-5)]
exclusion rule, and pass sub-runtime `playbook.trace` telemetry through unchanged.
The logical Captain session shall own the roster of every referenced player id with its immutable adapter, instruction, and permissions, while each job shall own one continuation scope keyed by its root session UUID, with at most one current token per explicit player id ([DR-119](../decisions/119-player-conversations-belong-to-the-root-call.md)).
Every admitted fresh user-level root through `start` or `switch` shall begin with an empty working-player scope, including a fresh start of a playbook with an older retained job.
The roster and durable Captain conversation shall retain their session ownership [[playbook-captain-31](#playbook-captain-31)].
The shell shall give every frame a `PlayerSessionStore` view resolving local roles through their explicit bindings into that frame's root scope, with `resume: false` on a player's first call in a fresh job [[playbook-runtime-55](playbook-runtime.md#playbook-runtime-55)] [[playbook-runtime-58](playbook-runtime.md#playbook-runtime-58)].
Equal player ids shall share their latest safe selection across the whole job, including later descendants after a child returns or is disposed.
Distinct ids shall stay independent even when their settings match.
Delivery of Boss input, a post-question answer, a same-job retry, and a compatible process hand-off shall preserve the scope, subject to cancellation and recovery under [[playbook-captain-10](#playbook-captain-10)] and restoration under [[playbook-captain-42](#playbook-captain-42)].
Live and retained representations of the same root UUID shall use one authority.
The shell shall release each scope when its last live or retained reference ends under [[playbook-captain-44](#playbook-captain-44)] and preserve scopes for other jobs that remain live or retained.
The shell shall put neither resume tokens nor trace payloads in model
prompts, visible status messages, or turn summaries.
If engagement initialization rejects, the shell shall clear the broken
engagement, best-effort dispose its partially initialized runtime while
preserving the original failure, and let a later validated `start`
construct a new engagement with a new session id; the session Captain,
its durable conversation, and the recovery history shall be unaffected.
Its recovery shell telemetry shall show `chat` and an empty stack rather
than leaving observers at the earlier attempted engagement.

### Nested playbook stack

#### playbook-captain-29

Where the active runtime calls `PlaybookPorts.callPlaybook`, when the
target id names an enabled registry entry and does not form an
active-path cycle, the shell shall construct and initialize a distinct child
runtime, push it above its caller, switch visibility to the child's
players, and submit the call text unchanged as the child's initial Boss text.
The child shall retain its own runtime, `PlaybookSession` identity, and explicit role bindings while sharing continuation with another frame only where both maps name the same player id under [[playbook-captain-10](#playbook-captain-10)] and [[playbook-captain-26](#playbook-captain-26)].
The child `PlaybookSession` shall receive a fresh UUID plus
`rootSessionId`, `parentSessionId`, `parentCallId`, and depth; the root
shall use its own UUID as root id and depth zero.
The session Captain shall hold no frame on this stack and its
wrapped ports shall expose no reachable `callPlaybook`; the stack
holds only working playbooks.
The shell shall permit one outstanding child per frame, reject a target
already present anywhere on the active frame path (including the
caller), and reject a target absent from
the enabled registry without leaving a partial frame.
The active-path cycle rule shall bound depth by the finite enabled
registry without imposing a separate numeric limit.
When the initial child turn parks or suspends, `callPlaybook` shall
return its suspended child session id so the parent runtime can settle
its Boss turn; only the top frame shall receive later Boss turns.
When a child returns terminal output, rejects without a retainable parked invocation [[recovery-16](recovery.md#recovery-16)],
is aborted without a retainable accepted invocation [[recovery-16](recovery.md#recovery-16)], or is dismissed, the
shell shall dispose and pop it, restore the parent's player
visibility, and call the parent's `resumePlaybookCall` with the same call id
and current-turn signal, continuing until the top frame parks, suspends, or waits for
Boss, or the root finishes.
A terminal child's `ok` call result shall carry that terminal run result's published terminal record unchanged when it has one and omit it otherwise [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)], so the parent's bridge alone decides whether the completion resolves or rejects its actor.
Where a child returns workflow outcome `failed` in a recoverable parked
state, the shell shall retain it as the active leaf for later Boss recovery
rather than return an error to its parent.
Child initialization failure shall dispose and remove the partial child
and return an error result to the parent without replacing the parent
frame.
Root dismissal and adapter teardown shall dispose frames from leaf to
root; teardown shall not resume callers after disposal begins.
The shell's bounded ledger and shell telemetry shall identify the root
and top session and contain only bounded causal frame metadata; hidden
session-Captain prompts, shell-owned prompts, status, and closing
replies shall contain neither the
stack ledger nor session/call ids.
The shell shall pass each frame's `playbook.trace` through unchanged,
including the causal fields on child `session.started` and parent
`playbook.call.*` events.

### Active-playbook Visibility Contract

#### playbook-captain-22

Where the Playbook Captain shell runs under tmux-play with one or more
playbooks enabled, when the shell selects, resumes, routes a Boss turn to,
pushes, or returns to an enabled external leaf with one or more bound roles, the shell shall request tmux-play
visibility for that leaf playbook's explicitly bound player ids through
`setVisiblePlayers` before dispatching Boss text to the playbook
runtime.
The requested visible set shall be the external leaf's distinct effective
host player ids and shall never be empty.
When the selected external leaf is roleless, the shell shall make no visibility request and may leave the prior pane selection unchanged.
The playerless session Captain shall make no visibility request;
when an external child is active, that child's non-empty explicit set
shall apply.
Because the launcher has already validated those bound player
ids against the composed tmux-play roster, a `setVisiblePlayers`
validation rejection shall be treated as an internal shell or
composition error rather than a Boss input error.
A tmux pane reconciliation failure reported by tmux-play shall be
treated as display-only and shall not block dispatch to the playbook
runtime.
After a playbook reaches final completion or is dismissed, the
visible panes may remain on the last selected playbook until the
next selection.

### Public module surface

#### playbook-captain-17

Where `@sublang/playbook` exposes the Playbook Captain shell for
tmux-play, the package shall expose the public module specifier
`@sublang/playbook/playbook-captain`.
That module's default export shall be a tmux-play Captain factory
for the Playbook Captain shell, which loads its enabled playbooks
from `captain.options.playbooks` at `init`
([[playbook-captain-16](#playbook-captain-16)]) rather than hardcoding any playbook.

### Durable conversation and failure recovery

#### playbook-captain-35

Where the shell hosts the session Captain, it shall keep one complete,
chronological recovery history for the shell session.
That history shall preserve every accepted Boss turn, every Captain reply
attempted for presentation together with its delivery result, every submitted
selection, and every established action result, including rejection, failure,
and partial completion.
Boss-authored requests and shell-authored result facts shall be retained
whole; quoted foreign evidence may be bounded before it enters the
history.

Every non-`respond` action result shall reach the healthy durable
conversation through the result-phase call of the same turn
([[playbook-captain-20](#playbook-captain-20)]), except a turn the shell settled
itself as give-up [[playbook-captain-63](#playbook-captain-63)] or
`close-delivered` [[playbook-captain-99](#playbook-captain-99)], whose result shall
reach that same conversation as the catch-up suffix this item already defines:
the shell shall record the latest journal sequence represented to it and carry
the later records on the next durable call.
There shall be no separate refusal notice, status-only refusal path, or
second memory channel.
The recovery history shall never be Boss-visible and shall be used to
restore a replacement conversation, not as an additional prompt on a
healthy one.
After every durable session-Captain call the shell shall pin the
returned `resumeToken`, replacing the prior pin.
When a durable call loses continuity, the shell shall mark the conversation for reseeding from the complete recovery history; only definite pre-execution session rejection permits the immediate single fresh attempt [[session-storage-8](session-storage.md#session-storage-8)], while a throw, ambiguous failure or missing successful token makes no same-call retry.
When the exact Captain host call instead rejects with the typed complete-settings preflight error before provider work, the shell shall make no same-turn fresh fallback, retain the selected token or `false`, and record the latest journal sequence already represented to that conversation.
The next supported durable call shall use that retained resume selection and one deterministic authoritative suffix containing only later journal records; repeated preflight rejections shall retain the same safe watermark so missed turns accumulate, while a successful call shall pin its new token and clear the catch-up obligation.
An abort shall take precedence even when its reason carries the typed marker and shall propagate the exact signal reason.
An abort before Captain host-call admission shall preserve an existing catch-up obligation, while an abort after that boundary shall require full reseeding because provider advancement is uncertain.
A player-call settings rejection shall never force fresh Captain continuity: when normal Captain reporting succeeds it shall advance continuity normally, and when that exact rejection reaches the shell fallback the shell shall retain the prior Captain resume target and mark only the missed journal suffix for catch-up.
When reply presentation rejects, the shell shall make no second presentation attempt and shall treat the conversation that produced that reply as unsynchronized; the next session-Captain call shall start fresh with recovery history containing the exact attempted reply and its uncertain delivery.
The conversation shall remain unsynchronized until a call establishes
new continuity, so a later turn is seeded when the immediate recovery
also fails.
Continuity recovery, empty-result correction
([DR-028](../decisions/028-empty-ok-result-re-ask.md)), and malformed
decision correction ([[captain-playbook-18](captain-playbook.md#captain-playbook-18)])
shall each remain bounded to the fault they answer and shall never
repeat an action or recurse indefinitely.
The replacement conversation shall receive a deterministic rendering
of the complete recovery history that observes the prompt exclusions
of [[playbook-captain-9](#playbook-captain-9)].
Only the model-side conversation shall be replaced: the engagement
stack, player sessions, recovery history, and completed turn work shall
survive, and an action whose outcome is already established shall never
be re-executed.
When a selected action's turn fails, its outcome-report facts shall
state that failure as [[playbook-captain-71](#playbook-captain-71)]
states and say the action may have changed the session only when that
same error escaped the effect invocation itself, including the isolated recovery preparation call [[recovery-7](recovery.md#recovery-7)]. A failure outside that invocation
shall make no such claim, and every completed sub-step shall remain an
explicit established fact.
When recovery also fails, the shell shall preserve that state for the
next turn and attempt the truthful failure reply required by
[[playbook-captain-34](playbook-captain.md#playbook-captain-34)], while retaining
the underlying diagnostic outside Boss-visible prose.

### Complete shell snapshots

#### playbook-captain-41

Where `@sublang/playbook/playbook-captain` exposes the Playbook Captain shell, the module shall export `projectUnresolvedEffects(ledger, references)` for the host’s bounded evidence projection [[playbook-captain-58](#playbook-captain-58)], `PlaybookCaptainShellSnapshot`, `assertPlaybookCaptainShellSnapshot(value: unknown): PlaybookCaptainShellSnapshot`, `PlaybookCaptainFrameSnapshot`, `PlaybookCaptainRetainedGeneration`, `PlaybookCaptainRetentionUpdate`, `PlaybookCaptainUnresolvedEffect`, `assertPlaybookCaptainUnresolvedEffects(value: unknown): readonly PlaybookCaptainUnresolvedEffect[]`, `PlaybookCaptainSettlement`, and `PlaybookCaptainShell`, with `PlaybookCaptainShell` extending tmux-play's `Captain` by exactly `setTurnAttachments(references: readonly SessionAssetRef[]): void` and `recordMediaEvidence(reference: SessionAssetRef, runtimeSessionId?: string): void` [[playbook-captain-78](#playbook-captain-78)], `installRetainedGenerations(generations: Readonly<Record<string, PlaybookCaptainRetainedGeneration>>, reported?: PlaybookCaptainShellSnapshot['reportedEvidence']): Promise<void>`, `exportSnapshot(): PlaybookCaptainShellSnapshot | undefined`, `exportSettlement(): PlaybookCaptainSettlement | undefined`, `restore(session: CaptainSession, snapshot: PlaybookCaptainShellSnapshot): Promise<void>`, optional `describeRuntimeActions?(): readonly PlaybookControlAction[]` [[playbook-captain-60](#playbook-captain-60)], optional `submitRuntimeAction?(actionId: string): string` [[playbook-captain-7](#playbook-captain-7)], optional `describeShellActions?(): readonly PlaybookControlAction[]` [[playbook-captain-62](#playbook-captain-62)], optional `submitShellAction?(actionId: string): string` [[playbook-captain-7](#playbook-captain-7)], optional `describeRootDelivery?(): PlaybookDeliveryRecord | undefined`, optional `describeTurnResult?(): 'succeeded' | 'waiting' | 'not-succeeded' | undefined` [[playbook-captain-106](#playbook-captain-106)], optional `requireTurnSuccess?(): void` [[playbook-captain-106](#playbook-captain-106)], and optional `selectInterruptedReport?(text: string, report: InterruptedReport): void` for the host-derived interruption report [[recovery-27](recovery.md#recovery-27)], with host controls optional so a shell publishing none advertises nothing.
Where the shell exposes `describeRootDelivery`, it shall synchronously return the current root's detached, recursively frozen `PlaybookDeliveryRecord` [[playbook-runtime-113](playbook-runtime.md#playbook-runtime-113)] folded over its live child edges [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)], or `undefined` if there is no valid root record.
During whole-root disposal the method shall return the pre-teardown fold [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)].
The module's default shell factory `createPlaybookCaptainShell(options, deps?)` shall return `PlaybookCaptainShell`, with `deps` accepting the optional attachment hooks `onTurnAttachments(references)` observing each binding, `beginPreparationMedia(runtimeSessionId): () => void` scoping recovery-preparation media until its returned function runs, and `resolveAttachments(references, signal): Promise<readonly Attachment[]>` materializing acting-player bytes [[playbook-captain-78](#playbook-captain-78)].
`PlaybookCaptainShellSnapshot` shall be a detached JSON-safe schema-version-4 value with these exact common and mode-discriminated members:

| Part | Exact content |
| --- | --- |
| Common | `schemaVersion: 4`; required `effectLedger: PlaybookEffectLedger`; `captain: { sessionId: UUID, runtime: PlaybookRuntimeSnapshot, agent: { adapter, instruction?, permissions? }, conversation }`; `playerSessions: Readonly<Record<playerId, { adapter, instruction?, permissions?, resumeToken? }>>`; `issuedSessionIds: readonly UUID[]`; nonnegative-integer `sequences: { turn, journal }`; `journal: readonly JournalRecord[]`; optional `pendingAttachments: readonly SessionAssetRef[]` of closed asset references [[session-assets-1](session-assets.md#session-assets-1)]; optional `lastAction: 'respond' \| 'resume' \| 'start' \| 'switch' \| 'dismiss' \| 'deliver' \| 'runtime' \| 'recover'`; optional `lastSettlementStatus: 'ok' \| 'rejected' \| 'failed'`; `reportedEvidence: { boundaries: readonly UUID[], operations: readonly UUID[], named: readonly UUID[] }`, which the shell always exports, each list empty where nothing of its kind is reported, and which only a snapshot from a release before it lacks, each list of unique identities and each kind kept apart, so a boundary and a logical operation that share one UUID are reported separately: `boundaries` the `boundaryId` of boundaries of `effectLedger` with a complete receipt, `operations` the `operationId` of its logical operations with a complete `logicalReceipt`, and `named` the `boundaryId` of its boundaries that record `namedCommit` [[playbook-captain-97](#playbook-captain-97)]; optional nonnegative-integer `presentedEffectPrefix` no greater than `effectLedger.boundaries.length`, which a release before `reportedEvidence` wrote, accepted only where `reportedEvidence` is absent, never exported, and read, its own omission meaning that length, against that ledger as the snapshot's writer left it and before any recovery completes or extends it [[playbook-cli-51](playbook-cli.md#playbook-cli-51)], as a `reportedEvidence` whose `named` is empty and whose other lists name each such operation whose last boundary lies before it and each such boundary before it that belongs to no logical operation or to one so named |
| Captain conversation | Exactly `{ kind: 'unopened' }`, `{ kind: 'pinned', token: nonempty string }`, `{ kind: 'needsCatchUp', resume: nonempty string \| false, afterJournalSeq: nonnegative integer }`, or `{ kind: 'needsSeeding' }` |
| Journal record | `{ seq, turnId, kind, payload }`, where `kind` is `boss`, `reply`, `handoff`, `action`, or `outcome`, and `payload` is JSON-safe, a `boss` payload being `string \| { text: string, attachments: readonly SessionAssetRef[] }` |
| `mode: 'chat'` | No frame, pending-question, last-error, or separately derived control-ledger member |
| `mode: 'engaged.parked'` | Nonempty ordered `frames`; optional JSON-safe `pendingBossQuestions` whose entries use the runtime snapshot's discriminated Captain-or-role asker; optional mirrored `lastError: { name: string, message: string, cause?: PlaybookFailureCause }`, preserving the cause when the runtime's normalized error carries one, with `cause` validated under [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)]; optional exact `retainedEffectReconciliation: { sourceGenerationId: UUID, checkpoint: PlaybookEffectLedger }`; and no separately derived control-ledger member |
| Frame | Exactly `playbookId: string`, `sessionId: UUID`, `rootSessionId: UUID`, nonnegative-integer `depth`, optional `parentSessionId: UUID`, optional nonempty `parentCallId: string`, optional nonempty root-only `request: string` and optional root-only `inputs: readonly string[]` of nonempty delivered text [[recovery-14](recovery.md#recovery-14)], optional `attachments: readonly SessionAssetRef[]`, JSON-safe `options`, exact `roleBindings: Readonly<Record<roleId, playerId>>`, and `runtime: PlaybookRuntimeSnapshot` |

The Captain and frame `runtime` members shall be complete `PlaybookRuntimeSnapshot` values exported under [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)].
The shell `effectLedger` shall be the complete detached current-host mirror of [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)]; the internal Captain runtime snapshot shall carry the canonical empty ledger, while every workflow-frame runtime snapshot shall carry a ledger exactly equal to the shell member.
For each root whose stop a turn reports with proved delivery [[delivered-runs-2](delivered-runs.md#delivered-runs-2)], the shell shall record exactly one `outcome` with the projection at `payload.delivery`, identified by that projection's `rootSessionId`, including when that root was disposed or replaced that turn.
When a switch reports both the replaced root and its target, the shell shall record their projections in stop order in separate outcome payloads, using the controller outcome for the target where it already records that stop and adding the earlier stop's outcome without a new controller action [[playbook-captain-7](#playbook-captain-7)].
When a selected close succeeds [[delivered-runs-5](delivered-runs.md#delivered-runs-5)], the shell shall settle it with controller `status: 'ok'`, export `lastAction: 'runtime'` and `lastSettlementStatus: 'ok'`, and record exactly one `outcome` with `payload.ending` equal to `{ kind: 'delivered', delivery }` using the closed root's frozen projection [[playbook-captain-99](#playbook-captain-99)].
That ending shall be the close turn's only ending, with no new stop projection or give-up, dismissal, or abandonment record.
A rejected close or failed disposal shall record no delivered ending.
When the shell adds either member to an existing outcome payload, it shall preserve that payload's other members or represent its bare facts array as `{ facts }`.
Snapshot validation shall check each delivery projection against [[delivered-runs-2](delivered-runs.md#delivered-runs-2)], accept a stop projection at most once per root and turn, accept at most one `ending` per turn with exactly the specified kind and a complete projection, reject a stop projection on a turn that records such an ending, and accept earlier journals without these members.
`issuedSessionIds` shall contain every UUID the logical shell session has issued, including the Captain identity, live frame identities, and identities of removed frames, so restoration cannot make a historical identity reusable ([[playbook-captain-26](#playbook-captain-26)]).
`sequences` and the full ordered journal shall preserve the shell's turn and recovery-history ownership: an empty journal shall coincide exactly with turn zero; each contiguous turn from one through the saved turn sequence shall begin with exactly one `boss` record before any other record for that turn; journal record sequence numbers shall be contiguous from one; and the journal sequence shall equal the record count ([[playbook-captain-35](#playbook-captain-35)]).
Empty history shall coincide exactly with an unopened Captain conversation.
For `needsCatchUp`, the watermark shall precede the current journal sequence, `resume: false` shall coincide exactly with watermark zero, and a retained token shall require a positive watermark.
The Captain agent envelope shall preserve its established adapter, instruction, and permissions while excluding model, effort, fast mode, Ultracode, subagent model, and subagent effort, and the Captain conversation shall preserve its exact unopened, pinned, catch-up-required, or reseed-required state ([[playbook-captain-35](#playbook-captain-35)]).
The Captain runtime's turn sequence shall not exceed the shell's: interruption-report turns advance shell history without running the Captain.
`playerSessions` shall preserve every referenced player id and its fixed agent envelope in both modes, omit every `resumeToken` in `chat`, and in `engaged.parked` carry only the active root scope's tokens, including eligible selections for players of removed descendants [[playbook-captain-26](#playbook-captain-26)].
Each live frame's local-role token view shall equal the projection of those active-root tokens through its exact saved bindings, so two roles bound to one player project the same optional token.
For each adjacent parent and child frame, the child's `parentSessionId` shall equal the parent's `sessionId`, the child's `parentCallId` shall equal the parent runtime's suspended `callId`, and that descriptor's `playbookId` and `childSessionId` shall equal the child's `playbookId` and `sessionId`; the root shall have no parent fields, every child shall use the root's `rootSessionId` at the next depth, and the leaf shall have no suspended child ([[playbook-captain-29](#playbook-captain-29)]).
When `exportSnapshot()` is called after initialization and between Boss turns, while the shell is in `chat` or `engaged.parked`, no child is opening, no turn-summary or controller-call transient remains, the Captain queue, host calls, emission drains, and frame removals are idle, disposal has not begun, and every included runtime exports a safe snapshot, the shell shall return that complete snapshot without moving state or emitting any record.
At any other point, or when an identity, token projection, effect-ledger mirror, retained source lineage or reconciliation checkpoint, frame edge, nested-call descriptor, or runtime safe point is inconsistent, `exportSnapshot()` shall return `undefined` without changing the shell.
`assertPlaybookCaptainShellSnapshot` shall be a pure boundary that performs all intrinsic closed-schema, JSON, effect-ledger, retained-lineage, retained-reconciliation, conversation, journal, Captain-runtime contribution, identity, frame-topology, suspended-edge, role-question, player-token projection, and leaf-projection validation without reading configuration, importing modules, or constructing runtimes; it shall return a detached recursively frozen snapshot.

`projectUnresolvedEffects(ledger,references)` shall export its `PlaybookCaptainUnresolvedEffectReference` input union as `{kind:'boundary',boundaryId:string}` or `{kind:'logical-operation',operationId:string}`, returning ordered bounded evidence [[playbook-captain-58](#playbook-captain-58)].

#### playbook-captain-42

Where a fresh unused Playbook Captain shell was constructed from the authoritative stored catalog and the compatible current settings projection already checked against the durable session record under [[playbook-cli-23](playbook-cli.md#playbook-cli-23)], when `restore(session, snapshot)` receives a `PlaybookCaptainShellSnapshot`, the shell shall first apply [[playbook-captain-41](#playbook-captain-41)]'s pure intrinsic validator before reading configuration, importing a module, or constructing a runtime.
Validation shall reject cycles, accessors, symbol or unknown keys, non-plain instances, sparse or undefined values, non-finite numbers, a schema or mode mismatch, malformed Captain envelope, effect ledger, retained-reconciliation marker, conversation, player ledger, or journal data, an empty history whose conversation is not unopened, an absent, duplicate, out-of-order, or out-of-range turn owner in the journal, a journal-counter mismatch, a Captain-runtime turn sequence exceeding the shell sequence, a nonempty internal-Captain ledger, a frame ledger different from the shell ledger, a retained checkpoint that is not a strict monotonic baseline of the shell ledger, a shell marker without a corresponding frame marker, a marked frame whose checkpoint differs from the root-wide checkpoint, a marked root whose source identity differs from the shell marker's source generation, malformed or duplicate UUIDs, a Captain identity reused by a live frame, another duplicate live identity, a live identity absent from `issuedSessionIds`, a Captain contribution inconsistent with [[captain-playbook-21](captain-playbook.md#captain-playbook-21)], a current Captain or referenced-player adapter, instruction, or permissions different from its saved envelope, an active frame whose current manifest, options, required-role set, or role-to-player map differs from its saved structure, a runtime/playbook mismatch, an invalid frame chain, a parent/child suspended-call mismatch, a non-leaf runtime without its matching suspended call, a leaf that is suspended or is not active, quiescent, and tagged `playbook.parked`, a working-player token in a `chat` snapshot, or a live frame's local token view different from the saved active-root projection.
Only current-config compatibility — enabled catalog membership, fixed Captain and player envelopes, frame options, and exact role maps — shall remain restore-owned; current model, effort, fast-mode, subagent-model, and subagent-effort settings may differ and shall govern the next call without changing the snapshot.
After validation, the shell shall require its saved ledger to equal the current host's synchronous mirror, rebuild the same compiled Captain, catalog, and controller, reconstruct working frames from root to leaf under their saved options, bindings, session, root, parent-call, and depth identities, give every frame a view of the one restored active-root scope, and construct each schema-3 frame only with its current lease-owning host capability rather than any saved authority ([[playbook-captain-5](#playbook-captain-5)], [[playbook-captain-26](#playbook-captain-26)], [[playbook-captain-29](#playbook-captain-29)]).
The shell shall keep every host-facing emission and call gate closed while it restores the Captain runtime and each working runtime through [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)], and shall verify before commit that no restore-time host emission or call was attempted, every restored normalized runtime state equals its snapshot, and every local token view and the active-root scope remain exact.
Before commit the shell shall also verify that each working frame's restored `recoveryCheckpoint` equals the saved checkpoint, including absence, with only a missing player `call` filled as prescribed by [[recovery-2](recovery.md#recovery-2)].
The shell shall derive the expected checkpoint from the saved frame, including its `sessionId`, and the verified restored ledger, without using the runtime export.
`PlayerSessionStore.restore` shall mutate the staged active-root scope only for the exact frame while the shell awaits that frame's runtime restore ([[playbook-runtime-55](playbook-runtime.md#playbook-runtime-55)], [[playbook-runtime-58](playbook-runtime.md#playbook-runtime-58)]); the same call during initialization, a Boss turn, resume, apply, or disposal shall reject before mutation.
Only after every validation, reconstruction, restore, and verification succeeds shall the shell install the saved mode, conversation, recovery journal, counters, issued identities, last action, last settlement status, and reported evidence and open the host gate as a final non-failing commit.
Successful restore shall emit no session start, transition, status, telemetry, reply, player-visibility, model-call, nested-call-start, or nested-call-finish record; allocate no replacement identity; and leave the next Boss turn to continue the same chat or active leaf through the ordinary routing and settlement paths.
Where a nested stack was restored, the eventual leaf result shall return through the saved edges and resume each parent exactly once without starting any child again, while roles sharing an explicit player id shall continue through that root scope.
Each restored child frame shall carry no synthesized process-crossing invocation signal or abort listener; only its saved call edge shall identify the later parent resume, and teardown before a child result shall dispose the stack without resuming that caller.
When validation or any pre-commit reconstruction, restore, emission-gate, state, or token check fails, the shell shall keep the host gate closed, attempt to dispose every partially restored working runtime from leaf to root and the Captain runtime last, aggregate any cleanup rejection, discard every partial reference, and reject, with no host record, model or player call, controller submission, child abort, or false nested-call finish escaping.
When that cleanup succeeds, the shell shall remain fresh for a later `init` or `restore`; when cleanup rejects, the shell shall remain closed and reject later initialization or restoration rather than claim safe reuse.
`restore` shall reject reuse after successful `init` or `restore` and shall reject once disposal has begun.

#### playbook-captain-50

Where a current lease-owning host supplies one effect-ledger capability for every enabled artifact, the shell shall require every artifact capability's synchronous ledger mirror to be exact and equal, capture that one detached value as its session mirror, and reject an absent, malformed, or disagreeing mirror before initializing or restoring any runtime ([[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)]).
Each fresh, restored, nested, and retained workflow-runtime construction shall receive the same current complete mirror, while the internal Captain runtime shall receive only the canonical empty ledger; no live capability object or writer shall enter the detached session mirror or either snapshot schema ([[playbook-captain-5](#playbook-captain-5)]).
After any successful durable write acknowledgement, every later workflow-runtime construction and safe capture shall use that acknowledged ledger revision, and a stale or divergent frame export shall make the shell capture unsafe rather than select one mirror arbitrarily.
During teardown the shell shall preserve the last acknowledged detached mirror until every runtime is disposed, and disposal shall neither clear an unresolved or open logical operation nor synthesize a receipt.
On restore, the current host shall complete or reconstruct every incomplete authoritative boundary under [[playbook-cli-49](playbook-cli.md#playbook-cli-49)] before the shell validates its version-4 snapshot or restores a runtime source state; the shell shall then require the recovered host mirror, its own snapshot member, and every frame member to be exactly equal before opening a host-facing gate, so a recovered authoritative extension of the immutable pre-turn snapshot remains closed until the host restores interrupted progress [[recovery-27](recovery.md#recovery-27)] ([[playbook-captain-42](#playbook-captain-42)]).

#### playbook-captain-52

Where an active schema-3 frame enters, continues, or reconciles the deferred Boss-question operation of [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)], the shell shall keep that frame's pending-question projection, runtime snapshot ledger, and the shared session mirror mutually exact before publishing the question, returning a Boss-visible settlement, or accepting another turn.
The shell shall update its session mirror only from the current lease-owning host's durable acknowledgement under [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], preserve that complete mirror through teardown, and on ordinary restore give the frame the same logical operation and exact bound root-scope continuation before reopening the host-facing gate [[playbook-captain-42](#playbook-captain-42)].
After the live leaf returns a quiescent parked result, including `no-action`, the shell shall refresh its derived pending-question projection from that leaf's validated current runtime snapshot with the same state and complete acknowledged ledger, even when the runtime publishes no FSM transition; an unavailable or inconsistent snapshot shall authorize no invented projection or saved position [[playbook-captain-41](#playbook-captain-41)].
A later turn shall route an invalid reply, valid reply, other exit, or explicit reconciliation action to that same frame without substituting another pending question or player continuation, and shall publish a restored wait only after the exact checkpoint-restoration acknowledgement required by [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)].

### Retained generation settlement

#### playbook-captain-44

After a nonempty Boss turn settles at the same safe boundary where the complete shell snapshot can be exported ([[playbook-captain-41](#playbook-captain-41)]), `exportSettlement()` shall return one detached JSON-safe `PlaybookCaptainSettlement` containing exactly `snapshot`, the required ordered `unresolvedEffects` list of [[playbook-captain-58](#playbook-captain-58)], and `retentionUpdates` with zero or more unique per-root `PlaybookCaptainRetentionUpdate` values; before a turn, during work, after unsafe settlement, or after disposal it shall return `undefined`.
`PlaybookCaptainRetainedGeneration` shall contain required detached capture-time `effectLedger`, the exact nonempty root-to-leaf `PlaybookCaptainFrameSnapshot` stack from [[playbook-captain-41](#playbook-captain-41)], including each nested call bridge and active quiescent schema-4 runtime snapshot exported under [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)], optional exact `retainedEffectReconciliation: { sourceGenerationId: UUID }`, and optional nonblank `rootStateDescription` published by the root runtime's matching ControlView at capture, and shall never contain a final runtime snapshot.
When a retained job has eligible player tokens at settlement publication, its private shell-to-host generation shall carry them all as `playerResumeTokens: Readonly<Record<playerId, string>>`, including tokens for players no longer in the stack [[playbook-captain-26](#playbook-captain-26)].
An absent or empty map shall supply no player tokens.
When retention selects the turn-start machine stack, replaced, cleared, or invalidated tokens from that capture shall be absent from the map [[playbook-captain-10](#playbook-captain-10)].
The host shall store those hints separately from the portable generation under [[session-storage-6](session-storage.md#session-storage-6)] [[session-storage-7](session-storage.md#session-storage-7)].
For an ordinary capture, every frame shall carry that same complete checkpoint; for a fenced recapture, the generation shall preserve its original checkpoint and source generation while every frame and the shell carry one identical capture-time authoritative mirror that strictly extends the checkpoint plus the corresponding durable marker of [[playbook-runtime-75](playbook-runtime.md#playbook-runtime-75)], and that captured mirror shall remain immutable when a later host mirror extends it.
Failure or absence of that matching published description shall omit the member without making the generation incompatible or substituting an internal state id.
A frame shall participate only when its runtime exposes the parked-session `exportSnapshot`/`restore` pair, the adoption capability, and valid `retainedGenerationMetadata` classification from [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)], [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)], and [[playbook-runtime-61](playbook-runtime.md#playbook-runtime-61)]; a root lacking any member shall emit `clear`; and, for an outcome that would otherwise `retain`, when the root stack selected by that outcome contains such a capability-less descendant, the shell shall retain the last complete turn-start candidate or, when the turn began with such a descendant already live or the root began during the turn, emit no update for that root, and shall never retain a partial stack.
Before controller work can dismiss or complete an existing root, the shell shall capture the latest eligible generation from a live root that has previously settled active and quiescent, without moving a runtime or emitting a host record.
When the root remains parked, the generation selected for `retain` shall be its current complete generation; when dismissal removes the root, the selected generation shall be the captured turn-start candidate, except that a dismissal decided by a give-up selection [[playbook-captain-62](#playbook-captain-62)] shall emit `clear` for that root instead, so a run the Boss gave up on is not offered back; and when a terminal result removes the root with a stable id that belongs to the root runtime's immutable `unfinishedFinalStateIds` ([[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)]), the selected generation shall be the captured turn-start candidate; a terminal result with a stable id outside that set shall emit `clear` regardless of capability gaps.
For a successful `close-delivered` [[playbook-captain-99](#playbook-captain-99)], the shell shall export exactly one `{ kind: 'clear', rootPlaybookId }` using the closed root's registry id and preserve other roots' retention.
An initialized root that has not yet reached a post-input quiescent settlement shall not count as carrying unfinished work; if it reaches a declared unfinished terminal first, the shell shall settle without a retention update for that root rather than retain its initial state or emit `clear`.
Whenever the preceding rules require a capability-bearing frame to supply a complete candidate, failure to capture it shall fail the settlement boundary; a runtime claiming the marker but unable to supply a stable terminal state id shall likewise fail rather than classify the terminal as clean.
Child return or dismissal shall produce no independent retained root: the resulting live root stack, or the eventual root terminal decision, shall remain authoritative.

### Turn result

#### playbook-captain-106

When the first `exportSettlement()` after a nonempty Boss turn returns a settlement [[playbook-captain-44](#playbook-captain-44)], the shell shall establish that turn's result once, by the first matching row, and `describeTurnResult()` shall return that same value until the next turn begins ([DR-129](../decisions/129-a-headless-turn-can-require-success.md)):

| Order | The turn | Result |
| --- | --- | --- |
| 1 | It threw, or its signal is aborted at that export | `undefined` |
| 2 | Its action was refused, failed, or was aborted and settled; the runtime did not accept the last Boss input the turn gave it [[recovery-29](recovery.md#recovery-29)]; its settlement lists an unresolved effect [[playbook-captain-58](#playbook-captain-58)]; a call is held [[call-continuation-3](call-continuation.md#call-continuation-3)]; or it reports an interrupted turn whose success the saved progress does not confirm, whatever position it restored [[recovery-27](recovery.md#recovery-27)] | `not-succeeded` |
| 3 | A root run ended in it at a terminal of kind `success` [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)], closed in it as delivered [[playbook-captain-99](#playbook-captain-99)], or, for a report of an interrupted turn, is confirmed by the saved progress as having ended at such a terminal, no run being engaged [[recovery-27](recovery.md#recovery-27)] | `succeeded` |
| 4 | A run stays engaged and its leaf is not parked on a failure, whether or not the turn moved it | `waiting` |
| 5 | Anything else: a root ended at a terminal of kind `failure` or of no declared kind, a run parked on a failure, a run given up [[playbook-captain-63](#playbook-captain-63)] or dismissed, or talk with no run engaged | `not-succeeded` |

- A root that reached its terminal as an abort arrived with it counts as ended [[playbook-runtime-13](playbook-runtime.md#playbook-runtime-13)].
- A nested run's end, failure or dismissal decides nothing by itself; the rows read where the root stands after its caller handled it [[playbook-captain-29](#playbook-captain-29)].
- A leaf is parked on a failure where its state id is the reserved `failed` or, for a runtime that omits the state id, where `failed` is its only active state id.
- A failed close of a run that the turn dismissed or switched from, or of a nested run however it left its caller, and a child's delivery that its caller rejected, are failures of the turn's action whatever the caller or its automatic recovery achieves afterwards [[recovery-14](recovery.md#recovery-14)]; a child's own outcome that its caller handles and a player stop that the recovery repairs are not.
- A failure counts by its having happened, whatever value it carries: a rejection with `undefined` or another falsy value is a failure like any other, also where the shell's reply, status and records, which are the same with and without the setting below, do not show it.
- Where the shell cannot show the line that a nested run returned to its caller, a return within the call that started the run gives the caller a failed call, which is the caller's to handle, while a return after a wait fails the turn's action whatever the caller then achieves; a line that failed with no value is told to neither and fails the turn in both.
- The result shall enter no settlement, snapshot, journal, progress record, telemetry, trace or reply.
- Where the host called `requireTurnSuccess()` before a turn, and the turn's action, its automatic recovery included, has finished with rows 2 and 3 giving `succeeded` by a root's end whose completion is saved, the shell shall save that completion's id as `confirmedCompletionId` [[recovery-18](recovery.md#recovery-18)] before the closing reply. The setting holds for the next nonempty Boss turn alone, is rejected during a turn and is saved nowhere. A save that rejects changes neither the action's result nor the turn's.
- Before a turn's first settlement export, after a turn whose first export returned `undefined`, whatever a later export returns, and after restore, `describeTurnResult()` shall return `undefined`.

### Retained generation resumption

#### playbook-captain-46

Where an initialized or restored `PlaybookCaptainShell` receives the current session record's retention map through `installRetainedGenerations`, the shell shall accept that map exactly once after setup and before its first nonempty Boss turn, detach and validate every generation against the enabled registry, current root options, every frame's current role set, schema-4 runtime snapshots, complete capture-time effect checkpoint, optional retained-reconciliation marker, unique source identities, root-to-leaf topology, suspended-call bridges, and parked leaf of [[playbook-captain-44](#playbook-captain-44)], and reject malformed or disabled input before advertising it.
An empty map and a generation omitting `rootStateDescription` shall remain valid.
For a generation from the same logical Captain session, the shell shall accept only compatible private hints for known roster players from `playerResumeTokens` into that generation's root scope [[session-storage-6](session-storage.md#session-storage-6)].
When a matching live root exists, its scope shall remain authoritative [[playbook-captain-26](#playbook-captain-26)].

A fresh shell that receives `reported` in that call, as the host supplies where the session's ledger was transferred from a predecessor [[playbook-cli-53](playbook-cli.md#playbook-cli-53)], shall validate it against the current host mirror as [[playbook-captain-41](#playbook-captain-41)] requires of `reportedEvidence` and take it as its own before its first reply, so its replies repeat nothing a reply of the source reported and its first settlement keeps it; a restored shell shall reject one.
The shell shall require each generation checkpoint to be exact or a monotonic baseline of the current lease-owning host mirror and, for a generation without its reconciliation marker, shall require every frame mirror to equal that checkpoint with both retained-effect members absent; a generation carrying that marker shall instead require every frame to carry matching source-lineage and checkpoint evidence plus one common capture-time mirror that strictly extends the checkpoint and is exact or a monotonic baseline of the current host mirror under [[playbook-captain-54](#playbook-captain-54)].
For each retained frame the shell shall construct one fresh uninitialized runtime under current options and that frame's current lease-owning host capability under [[playbook-captain-5](#playbook-captain-5)], and shall advertise the root only when every runtime carries the complete participation capability of [[playbook-captain-44](#playbook-captain-44)]; capability absence shall dispose those probes and omit that generation without initializing, restoring, or moving it.
Only the retained root's options shall participate in installation compatibility; each descendant probe and adopted frame shall instead use its current enabled options, while every retained frame shall still cover its current role set.
A capability-less root shall schedule `clear` at the next settlement, while a capability-less descendant shall leave the complete unadvertised generation untouched.
At install-time or before a later idle Boss turn, a construction rejection shall dispose every already-constructed probe, omit only that generation for the current shell, continue preparing other offers when cleanup succeeds, and close the shell rather than claim reusable state when cleanup rejects.
An active restored engagement may carry an installed map, but the shell shall prepare and advertise retained offers only while idle; offer replacement or clear, failed adoption, and terminal teardown shall dispose every unclaimed probe without disposing a runtime that became a live adopted frame.
A cleanup-safe construction rejection shall not clear its retained source or retry within that shell, so a fresh shell may try the unchanged generation again.
Where replacement or clear probe cleanup rejects, the shell shall fail that turn, close unsafe reuse, and preserve only the probes whose own disposal rejected for terminal cleanup.
The idle ControlView digest of [[playbook-captain-9](#playbook-captain-9)] shall list offers deterministically by root playbook id beside the empty runtime-action list, label each with its effective command and a bounded escaped rendering of retained `rootStateDescription`, or state honestly that no published description was retained, and shall expose no source session, generation, child, call, trace, state, option, module, player, or token identity.
Every foreign label in that list shall pass through [[playbook-captain-9](#playbook-captain-9)]'s bounded escaping seam.

#### playbook-captain-47

Where the shell is idle and [[playbook-captain-46](#playbook-captain-46)] advertises an enabled root, a validated `{ action: 'resume', playbookId }` selection shall consume that offer as the turn's sole action and adopt its complete retained generation from root to leaf through [[playbook-runtime-61](playbook-runtime.md#playbook-runtime-61)].
The shell shall allocate one fresh target UUID per frame, distinct from every source identity and every other target identity.
Each target frame shall bind exclusively from the current enabled options and fixed player roster [[playbook-captain-26](#playbook-captain-26)].
The shell shall call each reserved runtime's `adopt` once with the target session, retained runtime snapshot, frame's source session id, retained root's source generation id, and fresh next-child session id exactly where a suspended child exists.
The adopted root shall have its fresh session id as root id, and each descendant shall name its fresh parent at the next depth through target call id `playbook-1`.
Traces shall retain their existing source-to-target adoption lineage without transferring source calls, turns, or bindings as target ownership [[playbook-runtime-63](playbook-runtime.md#playbook-runtime-63)] [[playbook-runtime-65](playbook-runtime.md#playbook-runtime-65)].
The shell shall give every provisional frame a store view of one target scope.
Same-Captain-session adoption shall populate that scope only from the retained job's latest eligible selections, excluding historical frame projections.
Fresh-Captain-session adoption shall leave the target scope empty.
Adoption shall call neither `init`, `restore`, `handleBossInput`, nor the nested-playbook host port, shall apply no initial-state classification, and shall not deliver the selecting Boss text to a working runtime.
Only after every frame adopts shall the shell atomically install the target stack as `engaged.parked`, make the leaf's current bound players visible, and emit `◇ /<command> resumed`; an ordinarily resumable stack shall restore the retained leaf's pending-question projection and settle with a bounded fact naming the published retained description or its honest absence plus a shell-authored Boss-visible warning that external effects attempted after the retained boundary may be duplicated, assembled with the reply as [[playbook-captain-69](#playbook-captain-69)] states, while a stack under the retained-effect fence of [[playbook-captain-54](#playbook-captain-54)] shall publish no retained question, give those visible players no call, and settle with that description fact plus the statement that the retained work remains parked until its repository-effect evidence is reconciled.
Successful adoption shall rebind the job's single continuation authority to the new root UUID alongside the stack, and the next settlement shall retain the adopted root under its fresh generation rather than leave the consumed source identities selectable.
If target identity allocation fails before adoption, the shell shall leave the unconsumed offer fresh and selectable for a later retry.
If any adoption, visibility, status, or cleanup step fails after the attempt begins, the shell shall expose no partial live stack or target scope, dispose every provisional target runtime leaf to root, keep the retained source generation and its continuation scope eligible for an exact later retry under newly allocated target identities when cleanup succeeds, and aggregate a cleanup or telemetry-rollback failure while closing unsafe shell reuse.
While an engagement is live, `resume` shall reject and that engagement's delivery and current runtime actions shall precede adoption; while idle, an explicitly selected fresh `start` shall start rather than adopt, otherwise the compiled Captain shall prefer an advertised resume over a fresh start unless the Boss explicitly requests fresh work ([[captain-playbook-23](captain-playbook.md#captain-playbook-23)]).

#### playbook-captain-54

Where an advertised retained generation is selected, the shell shall evaluate its required capture-time effect-ledger checkpoint against the current host mirror before adopting any frame and shall use the complete root-wide extension, including boundaries owned by a later-created or already-removed descendant absent from the retained frame stack, rather than infer safety from one retained runtime ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §4).
The extension shall be ordinarily resumable only when the checkpoint contains no incomplete physical boundary and either equals the current mirror or has a physical-boundary prefix and logical-operation list that remain deep-equal while every appended boundary carries a complete `unchanged` receipt; for that safe case the shell shall preserve the stored generation byte-for-byte, give each runtime its capture checkpoint, current host authority, and original source-session lineage for the detached rebase of [[playbook-runtime-75](playbook-runtime.md#playbook-runtime-75)], and install the resulting current mirrors only after every frame adopts.
For any incomplete, non-`unchanged`, ambiguous, logically advanced, or already marked extension, the shell shall install one root-wide `retainedEffectReconciliation` fence carrying the original source-generation identity and checkpoint, require every adopted runtime to carry its source-lineage marker under [[playbook-runtime-75](playbook-runtime.md#playbook-runtime-75)], and preserve the current authoritative host mirror separately from that immutable checkpoint.
While the root-wide fence remains, no frame shall receive Boss input or a nested result, no retained pending question or ordinary action shall become host-visible, the leaf's bound players shall stay visible while no retained-runtime player, adjudicator, direct-Captain, or child call starts, and no frame shall bypass the fenced evidence; exactly `reconcile:unresolved-effect` and `abandon:unresolved-effect` from [[playbook-runtime-79](playbook-runtime.md#playbook-runtime-79)] are the only runtime actions the shell may route, beside its own investigation [[troubleshooting-7](troubleshooting.md#troubleshooting-7)].
A safe shell snapshot and settlement shall preserve the root-wide marker, current shell and frame mirrors, the empty internal-Captain mirror, and original retained checkpoint; a retained recapture shall keep that checkpoint and source generation rather than bless the current ledger as a new pre-effect boundary, shall freeze its common frame mirror as capture-time authority even when a later host mirror extends it, and ordinary restore or later adoption shall reenter the same fence until reconciliation proves the whole extension safe.
The duplicate-effect warning of [[playbook-captain-47](#playbook-captain-47)] shall never authorize work through this fence.

#### playbook-captain-56

Where an active root or nested leaf returns the state-only `unresolved-effect` result of [[playbook-runtime-79](playbook-runtime.md#playbook-runtime-79)], the shell shall treat it as a nonterminal host-disposal request rather than translate it into a `PlaybookCallResult`, an authored workflow outcome, or a completion fact ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §4).
The runtime-result consumption step shall emit no finished lifecycle line, create no terminal retention update, dispose no frame as final, pop no nested leaf, and call no parent's `resumePlaybookCall`; the host-owned abandonment settlement and disposal of [[playbook-captain-58](#playbook-captain-58)] shall remain a distinct operation rather than terminal-result handling.
The shell shall derive no state description, output, repository identity, or completion claim from that runtime result.

#### playbook-captain-58

`PlaybookCaptainUnresolvedEffect` shall be an exact detached JSON-safe object with required `classification`, required `baselineHead`, optional `afterHead`, and optional `commitOid`, where each present HEAD or commit value is a canonical 40- or 64-lowercase-hex Git OID and `classification` is exactly `one-descendant-commit`, `multiple-commits`, `rewritten-or-non-descendant`, `worktree-only-change`, `concurrent-or-foreign-change`, `observation-ambiguous`, or `incomplete` ([DR-040](../decisions/040-outcome-authority-effect-reconciliation.md) §4).
Every entry shall carry its envelope's baseline HEAD, shall carry `afterHead` if and only if a complete after HEAD was observed, and shall carry `commitOid` if and only if `classification` is `one-descendant-commit`, in which case `commitOid` shall equal `afterHead`.
A receipt listing more than one new commit [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)] shall project as `multiple-commits` without a commit OID, for a standalone boundary and an open chain's latest receipt alike ([DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md)).
`assertPlaybookCaptainUnresolvedEffects` shall be a pure boundary that rejects a non-array, sparse or non-JSON value, unknown or missing entry member, unsupported classification, malformed OID, unlawful after-HEAD presence, or unlawful commit-OID presence or equality and returns one detached recursively frozen list without reading a repository, runtime, or host capability.
At a safe ordinary settlement the shell shall collect only the host-only boundary or logical-operation identities exposed by each schema-3 runtime's optional unresolved-envelope seam under [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)], add every unresolved envelope imposed by the root-wide retained-effect fence of [[playbook-captain-54](#playbook-captain-54)], and project them solely against the complete current acknowledged ledger mirror of [[playbook-captain-50](#playbook-captain-50)]; a runtime that advertises unresolved-effect control without the required identities, a malformed or absent referenced ledger member, or a contradictory projection shall make settlement unsafe.
The projection shall contain every currently outstanding effect-possible, outcome-unresolved envelope in ascending first physical-boundary sequence, shall deduplicate repeated identities, shall exclude every reconciled or finalized boundary outside host settlement of lost progress [[recovery-27](recovery.md#recovery-27)] and every boundary of a call parked open, which is held behind no unresolved effect [[call-continuation-14](call-continuation.md#call-continuation-14)], and shall represent an open logical operation of [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)] exactly once at its first boundary position from the logical operation's original baseline, latest available after observation, and cumulative receipt when present rather than repeat its physical receipts.
A standalone boundary without a complete physical receipt shall use `incomplete`; an open logical operation shall use its cumulative logical receipt when present and otherwise reconcile its original baseline with the latest complete after or checkpoint evidence without a new observation, using `incomplete` when its latest physical boundary lacks a complete receipt and preserving a fail-closed latest physical classification where its preceding checkpoint chain does not prove only same-HEAD `unchanged` or `worktree-only-change` steps.
A receipt-less chain whose latest physical boundary holds a complete after observation with exactly the HEAD and projection of the original observation shall be omitted unless the sentence before preserves a fail-closed classification for it, one whose latest boundary holds none keeping its entry, a same-HEAD delta shall use `worktree-only-change` only when the latest physical receipt is `unchanged` or `worktree-only-change` and either the latest projection preserves the original projection byte-for-byte or that receipt's own baseline projection is the original projection, and `one-descendant-commit` shall be retained with its commit OID only when the latest physical receipt proves it from the original HEAD and either the latest projection equals the original projection or that receipt's own baseline projection is the original projection ([DR-062](../decisions/062-pre-existing-changes-are-context.md)); any residual, overwritten baseline projection, incompatible checkpoint ancestry, or physically ambiguous classification shall remain `observation-ambiguous` rather than be promoted by the later receipt.
The bounded list shall omit repository paths, projection contents or digests, the raw ledger, boundary, operation, call, runtime, session, player, or generation identities, player prose, semantic candidates, and correction budgets, and shall never enter the runtime-owned `PlaybookRunResult` of [[playbook-runtime-79](playbook-runtime.md#playbook-runtime-79)].
Before returning every controller settlement to the artifact-schema-3 session Captain, the shell shall freeze one canonical list and give the `SettlementEvidence` of [[captain-playbook-9](captain-playbook.md#captain-playbook-9)] one exact detached validated copy alongside its structured settlement and bounded terminal-result facts rather than an aggregate transcript; for a non-`respond` selection this shall happen before its result phase, while a direct `respond` shall freeze before its single presentation.
The shell shall reuse an exact validated copy at that turn's later `exportSettlement()` boundary without another repository observation; a safe settlement reached without controller work shall instead project the current canonical list without fabricating controller evidence or result-phase facts.
For every controller settlement whose list is nonempty, including one leaving an episode parked, a direct `respond` over that episode, and unresolved-effect abandonment, the shell shall append one deterministic Boss-visible report before any later recovery action: `one-descendant-commit`, `multiple-commits`, `rewritten-or-non-descendant`, `worktree-only-change`, and `concurrent-or-foreign-change` shall be identified as observed repository changes, while `observation-ambiguous` and `incomplete` shall be identified only as possible effects whose change could not be excluded; each entry shall carry its exact baseline HEAD, exact after HEAD or explicit unavailability, and proven commit OID when present, followed by an explicit statement that the evidence proves neither workflow completion nor ownership of a change or commit.
That deterministic report shall pass through the one Captain-speech presentation seam, supplement rather than replace any already mandatory presentation suffix, and expose no path, projection, ledger, envelope identity, prose, semantic candidate, or correction budget.
Each entry shall be one statement of the report assembly of [[playbook-captain-69](#playbook-captain-69)] reading `<n>. Observed repository change: <clause>; <heads>.` or, for a possible effect, `<n>. Possible repository effect, which could not be excluded: <clause>; <heads>.`, naming its classification by its clause below, which names no maker of a commit or change, and never by its code, where `<heads>` is `HEAD moved from <baselineHead> to <afterHead>`, with `the proven commit <afterHead>` in place of `<afterHead>` for a proven commit OID, `HEAD stayed at <baselineHead>` where both are equal, or `the repository stood at <baselineHead> before it; no HEAD was available after it` without an after HEAD:

| Classification | Clause |
| --- | --- |
| `one-descendant-commit` | `the repository gained one new commit` |
| `multiple-commits` | `the repository gained more than one commit` |
| `rewritten-or-non-descendant` | `the repository history was rewritten` |
| `worktree-only-change` | `changes were left uncommitted` |
| `concurrent-or-foreign-change` | `the repository changed during a step that required no changes` |
| `observation-ambiguous` | `what changed in the repository could not be attributed` where the entry carries an after HEAD, and otherwise `the repository could not be observed after the step` |
| `incomplete` | `the step's effect on the repository was not fully recorded` |

The list shall hold exactly what that projection yields: empty where the settlement leaves or abandons no effect-possible outcome-unresolved episode, and where the projection omits each such episode's chain because its latest boundary's complete after observation holds the HEAD and projection of its original observation, the evidence establishing that nothing changed — as for a call held after an answer refused on a branch switched at the same commit where its `deferred` question was asked before any change, or for a wait that a fresh directive exited before any change [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)] — and nonempty otherwise, inconclusive evidence, as a complete `observation-ambiguous` receipt with no after observation is, keeping its entry, and a runtime's naming of such an omitted envelope contradicting nothing; host settlement of lost progress shall preserve its possibly empty list under [[recovery-27](recovery.md#recovery-27)] without invoking this active-runtime abandonment transaction.
The shell's optional unresolved-effect settlement capability shall expose exactly asynchronous `begin({ rootPlaybookId, unresolvedEffects })` and `complete({ rootPlaybookId, unresolvedEffects })` operations over a nonblank active-root playbook id and the same nonempty validated frozen list, and absence of that capability shall make abandonment with nonempty evidence fail without disposal.
For nonempty evidence after the state-only abandonment result of [[playbook-captain-56](#playbook-captain-56)], the shell shall freeze the final projection while the complete active stack still exists, await the capability's durable `begin` acknowledgement, dispose the complete root stack leaf to root without restoring source state, replaying a player, translating a nested result, or resuming a parent FSM, stage one `clear` update for that root even when the unresolved boundary belonged to a nested leaf, and await `complete` acknowledging that the host atomically persisted that same list with the root clear before controller presentation.
Only that successful persistence and disposal shall return controller `status: 'ok'` with control-receipt `disposition: 'executed'`; a begin, disposal, clear, or completion failure shall return `failed`, make that turn's shell settlement unexportable so a front end cannot erase the uncertain boundary, never expose an executed receipt, and introduce no fourth controller status.
For empty evidence after that abandonment result, the shell shall dispose the complete root stack and stage that root's `clear` in the same way, call neither `begin` nor `complete`, record no unresolved settlement, append no unresolved-effect report, and attribute no repository change to the workflow, returning `ok` with `executed` once the stack is disposed and `failed`, with that turn's settlement unexportable, where the disposal or the clear fails.

#### playbook-captain-97

When the shell presents a Boss turn's reply through the presentation seam of [[playbook-captain-58](#playbook-captain-58)] — every reply it presents, closing, question-relaying, direct, command, failure, fallback, give-up, close-delivered and interrupted-report alike — it shall carry in that reply every fact that the effect ledger proves and no settled reply has reported, reading the facts from the ledger alone and recording one as reported only in the settlement of the turn that reply closes ([DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md)):

- evidence is of three kinds, each named under its own kind: a physical boundary's complete receipts, by its `boundaryId`, a logical operation's complete `logicalReceipt`, by its `operationId`, and a boundary's `namedCommit`, by its `boundaryId` [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], each written whole in one update and never changed after it, so what an identity proves is the same before and after it is reported, and a fact is what one piece of evidence proves, a commit fact [[playbook-captain-83](#playbook-captain-83)] or a carried-change fact [[playbook-captain-65](#playbook-captain-65)];
- the facts are a pure reading of the ledger, so the same ledger yields the same facts under the same identities in the process that wrote it, after a restore, and once recovery has completed a boundary in place, and the shell stores nothing of a fact but `reportedEvidence` [[playbook-captain-41](#playbook-captain-41)];
- the facts owed are those of all evidence that `reportedEvidence` does not name, in boundary order: a boundary's commit fact, then its carried-change fact, an operation's own following those of its last boundary;
- the reply carries each fact owed as its deterministic Boss-visible line, or as the statement a reply the shell composed lists in its place, in that order and before the unresolved-effect entries and the failure line of the report that [[playbook-captain-69](#playbook-captain-69)] assembles, whatever the reply's kind and whatever a model wrote in it;
- when the turn has a result phase, each fact's statement joins its settlement facts before that phase, so its result-phase prompt reads it;
- a turn's settlement, decided once at its first `exportSettlement()` [[playbook-captain-44](#playbook-captain-44)], holds the `reportedEvidence` the turn started with and, where the turn returned that reply and its signal is not aborted at that export, the evidence of the facts the reply carried, every later read of that settlement agreeing and the shell going on from it;
- the settlement of a turn that threw, that presented no reply, or whose signal was aborted before that export, as one cancelled after its reply was emitted [[recovery-20](recovery.md#recovery-20)], therefore holds only the `reportedEvidence` the turn started with, so the next presented reply carries those facts again, as does that of a shell restored from the earlier record that a failed settlement write left;
- a fact is thus reported exactly when a record that names its evidence survives;
- installation [[playbook-captain-46](#playbook-captain-46)] and restore apart, the shell's `reportedEvidence` changes at no other point, so a snapshot exported or a progress write made before a turn's settlement export adds nothing;
- a fact that a surviving settled record names is carried by no later reply, although the reply was never displayed, as where a process ends once that settlement is durable, a signal arrives once it was exported, or a write that reported failure left the settled record [[playbook-cli-23](playbook-cli.md#playbook-cli-23)], and no host acknowledges a display;
- the delivery summary at a stop [[delivered-runs-3](delivered-runs.md#delivered-runs-3)] or on completion [[delivered-runs-9](delivered-runs.md#delivered-runs-9)], the unresolved-effect report [[playbook-captain-58](#playbook-captain-58)] and the failure line with its controls [[playbook-captain-67](#playbook-captain-67)] report current state outside the ledger's event accounting. Their content neither changes which facts are owed nor advances `reportedEvidence`, even when they name the same commit as a ledger fact;
- the facts name no content or internal identity and enter no run result or unresolved-effect list.

#### playbook-captain-65

While the effect ledger holds a receipt that proves `one-descendant-commit` with `preExisting` absorbed or altered paths [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], the shell shall read it as one carried-change fact, carried as [[playbook-captain-97](#playbook-captain-97)] states, whose statement, which is also its line, names the commit or, where the receipt lists `commits`, the range of commits from their oldest to their newest that carried the paths, with the absorbed paths and the altered paths, at most 24 paths per list with the count of any remainder, and states that the player did not make those changes, which were uncommitted in the worktree before the commits that carried them ([DR-062](../decisions/062-pre-existing-changes-are-context.md), [DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md)):

- the receipt read for a boundary is its `callReceipt` [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], or its physical receipt where it belongs to no logical operation [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)] or is its operation's first boundary, and none for a later boundary of an operation that holds no `callReceipt`, as one an earlier release completed, so a call's own earlier work is never named;
- a boundary's receipt is read only where the boundary records that it passed its repository check [[call-continuation-2](call-continuation.md#call-continuation-2)] or its own physical receipt proves `one-descendant-commit`, so a movement the runtime refused, as HEAD moved onto a commit the call did not make, proves no carried path whatever its `callReceipt` shows;
- a boundary of an operation names only the paths that no earlier boundary of that operation names, and the operation's complete `logicalReceipt` only those that none of its boundaries names, so a path is named once, by the earliest evidence that proves it, although a later exchange took it out of the committed tree again, and a call whose boundaries hold no `callReceipt`, as one an earlier release ran, still names at its completion what its exchanges did not;
- evidence that leaves no path to name is no fact;
- the fact names no other path, content, or identity.

#### playbook-captain-83

While the effect ledger holds evidence of new commits, of a movement of HEAD, or of a commit named as a step's work, the shell shall read it as one commit fact, carried as [[playbook-captain-97](#playbook-captain-97)] states with the marked line and the statement of its kind ([DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md), [DR-090](../decisions/090-every-role-hears-the-boss.md) §4, §5, [DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md)):

| Evidence | Marked line | Statement |
| --- | --- | --- |
| A boundary whose receipts prove new commits that no earlier boundary of its logical operation names, where it and every earlier boundary of that operation record their repository check [[call-continuation-2](call-continuation.md#call-continuation-2)], whatever those checks found | `✓ <commits><⎇>` | `The step made one new commit, <commitOid>.`, with `, on branch <branch>` before its period where a branch is named, or of several commits, `The step made <n> new commits<on>, oldest first: <commits>.` |
| The same where that boundary or an earlier one of its operation records no check, as one completed in recovery, whose receipts prove the commits and not who made them | `~ <commits><⎇>` | `The repository gained one new commit, <commitOid><on>, after the step started; its record does not show who made it.`, or of several commits, `The repository gained <n> new commits<on> after the step started, oldest first: <commits>; its record does not show who made them.` |
| A boundary that records that it passed its repository check, whose after HEAD differs from its baseline HEAD and none of whose receipts proves `one-descendant-commit`, as a movement of which no commit is proved, the work left uncommitted beside it stated where the boundary's after observation holds any change | `✓ <baselineHead> ⟶ <afterHead><⎇>` | `The step moved HEAD from <baselineHead> to <afterHead><on> and left changes uncommitted.`, and without ` and left changes uncommitted` where that observation holds none |
| A logical operation's complete `logicalReceipt` [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)] that proves `one-descendant-commit` and lists a commit that none of its boundaries names, as of a call whose boundaries hold no `callReceipt` | The first row's, or the second's where a boundary of the operation records no check, of those commits alone | That row's, of those commits alone |
| A boundary's `namedCommit` [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], the commit already at HEAD by which the reconciler of [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] resolved a commit outcome, and no reading of a final text or a candidate | `✓ = <head><⎇>` | `The step made no new commit; it named <head>, already at HEAD<on>, as its work.` |

- a boundary's receipts are its physical receipt and, on a later boundary of a logical operation that records that it passed its repository check or whose physical receipt proves `one-descendant-commit`, its `callReceipt`, the receipt that [[playbook-captain-65](#playbook-captain-65)] reads there, and a receipt proves new commits where it proves `one-descendant-commit` [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)];
- a boundary names the commits that those receipts list and that no earlier boundary of its operation names, so each commit is named once, by the earliest evidence that proves it, and commits that their own exchange's receipt could not prove, as beside work left uncommitted, are named by the first later exchange whose `callReceipt` proves them, although the call never finishes;
- a receipt lists its commit OID, or each OID of its `commits`, and `<commits>` reads those named, oldest first, in a line joined by ` · `, at most 24 and then `+<k>`, and in a statement at most 24 and then `… and <k> more`, `<n>` counting them and `<commitOid>` being the only one;
- `<on>` reads ` on branch <branch>` and `<⎇>` reads ` ⎇ <branch>` where the after observation of the boundary that names them, or of its last boundary for the commits an operation's `logicalReceipt` alone names, names a branch [[playbook-runtime-67](playbook-runtime.md#playbook-runtime-67)], and each reads nothing otherwise;
- a commit is stated as its exchange proved it, apart from whether its step completed, which the turn's own result tells, so a call's commits are not stated again when it completes;
- a movement of HEAD that neither proves a commit nor passed the repository check, as a history that an exchange rewrote and that holds its call, and one on a boundary that records no check, is no fact and is the unresolved-effect report's alone [[playbook-captain-58](#playbook-captain-58)];
- evidence of none of these kinds is no fact.

#### playbook-captain-67

When a Boss turn settles with the active leaf parked in its failure state or behind the retained-effect fence of [[playbook-captain-54](#playbook-captain-54)], the shell shall append one deterministic Boss-visible report through the presentation seam of [[playbook-captain-58](#playbook-captain-58)] — a failure line `✕ <mark>` recording the failure's cause [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)] and then one line per advertised control, `▸ <label>` where its standing is `ready` and otherwise `▹ <label> · <standing>`, followed by ` · <reason>` where it names a reason [[playbook-runtime-97](playbook-runtime.md#playbook-runtime-97)] — assembled with the reply as [[playbook-captain-69](#playbook-captain-69)] states, with only marks and identifiers on these lines, separate from the explanation [[playbook-captain-102](#playbook-captain-102)] ([DR-063](../decisions/063-failures-explain-themselves.md), [DR-090](../decisions/090-every-role-hears-the-boss.md) §5):

- the cause is the leaf's published one, or, behind the fence where the leaf publishes none, `receipt-missing` read from the first incomplete entry of that turn's frozen unresolved-effect evidence [[playbook-captain-58](#playbook-captain-58)]; behind the fence where the leaf publishes none and no entry is incomplete, the report holds no failure line and still lists every control, the unresolved-effect report stating what was observed; a parked failure whose error publishes no cause is reported as a runtime defect naming that error, so no failure is reported without one;
- `<mark>` is the cause's code followed, each after ` · `, by its role, its nested playbook's command, for `attribution-ambiguous` its `<required> ⟶ <observed>`, its `<baselineHead>` or `<baselineHead> ⟶ <afterHead>`, a commit OID other than its after HEAD, its paths joined by `, ` — at most 24 and then `+<n>`, the evidence's `truncated` count included — and a nested cause's mark; it holds no recorded reason or message, and where its words fail the reply validation of [[playbook-captain-9](#playbook-captain-9)] or hold a word of the shell's control vocabulary [[playbook-captain-69](#playbook-captain-69)] it is the code alone;
- the controls are the leaf's advertised actions under the fence rule of [[playbook-captain-60](#playbook-captain-60)], each read at the standing of [[playbook-runtime-97](playbook-runtime.md#playbook-runtime-97)], followed by the shell's own for the engagement left by the turn [[playbook-captain-62](#playbook-captain-62)], and a nested playbook is named by its registered command;
- the cause joins that turn's settlement facts once, so its result-phase prompt reads one statement for one failure: where a fact that turn already stated the leaf's parked failure — the leaf's failed run result, or a runtime action's failed receipt or a thrown first turn, delivery, or runtime action whose error message equals the leaf's recorded error message once each has its control characters spaced, its ends trimmed, and its length bounded as [[playbook-captain-74](#playbook-captain-74)] states — that fact is restated in its place with the cause as its reason, and otherwise the cause joins as the leaf's own failure statement `/<command> failed: <reason>.` [[playbook-captain-71](#playbook-captain-71)];
- the report supplements the unresolved-effect report and the facts carried [[playbook-captain-97](#playbook-captain-97)], exposes no file content, player output, or internal identity, and enters no run result or unresolved-effect list.

#### playbook-captain-85

When a Boss turn settles with the active leaf parked in its failure state [[playbook-captain-67](#playbook-captain-67)], the shell shall join the statement of every fact owed [[playbook-captain-97](#playbook-captain-97)] to that turn's settlement facts, which its closing-reply prompt reads, and carry each fact's marked line before the failure line, so no reply can read the failure as proof that nothing was written, and every commit a receipt lists reaches Boss although an unresolved-effect entry of [[playbook-captain-58](#playbook-captain-58)] names only the last ([DR-089](../decisions/089-judge-replies-take-the-machines-shapes.md) §3, [DR-088](../decisions/088-a-commit-outcome-takes-every-new-commit.md), [DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md)):

- a commit fact [[playbook-captain-83](#playbook-captain-83)] is told whether or not an unresolved-effect entry names its commit;
- the facts supplement the unresolved-effect and failure reports and enter no run result or unresolved-effect list.

#### playbook-captain-69

When the shell presents Boss-facing text it composed itself — the stop explanation [[playbook-captain-102](#playbook-captain-102)], the settlement facts a fallback, give-up or close-delivered reply lists [[playbook-captain-34](#playbook-captain-34)] [[playbook-captain-63](#playbook-captain-63)] [[playbook-captain-99](#playbook-captain-99)] and the resumption-warning, unresolved-effect, and failure reports and the facts' marked lines it appends to any reply [[playbook-captain-47](#playbook-captain-47)] [[playbook-captain-58](#playbook-captain-58)] [[playbook-captain-67](#playbook-captain-67)] [[playbook-captain-97](#playbook-captain-97)] — it shall assemble them as one report under the following rules, leaving the words a model composed unchanged:

- use the required delivery summary at a stop [[delivered-runs-3](delivered-runs.md#delivered-runs-3)] or on completion [[delivered-runs-9](delivered-runs.md#delivered-runs-9)] once as the report's prefix, excluding those lines from the fallback's listed facts. Place the stop explanation [[playbook-captain-102](#playbook-captain-102)] immediately after that prefix, before model or fallback prose, listed facts, warnings, unresolved-effect entries, marked facts, failure and controls. The explanation is neither a listed fact nor a marked line and participates in no reason deduplication;
- each statement but the marked failure line ends in exactly one terminal mark: a run of marks at its very end collapses to its first and a statement ending in none gains a period, while punctuation inside it, such as `main..HEAD` or `../config.yaml`, stays;
- a statement carries a reason where it holds that reason as a whole phrase — case and terminal mark aside, and not inside a longer word or command — in its Boss-facing words, a runtime action's id renamed to its label outside code spans only;
- the failure line's reason is the reason of its cause's failure statement [[playbook-captain-67](#playbook-captain-67)], and a listed fact's reasons are those the renderer gave that turn's failure statements [[playbook-captain-71](#playbook-captain-71)] — each a phrase, or a recorded reason in its code span — that the fact holds, or, where it holds none, the whole fact;
- an unresolved-effect entry records a boundary of its own and is never dropped or merged, however alike two entries read;
- a listed fact is dropped where an entry, or a listed fact before it that stays, carries every reason it has, so of two such facts the earlier stays;
- the failure line is dropped where an entry or a listed fact that stays carries its reason, so after a model-composed reply, which lists no fact, it stays, once, as the shell's exact record beside the model's prose unless an entry carries its reason;
- the resumption warning is dropped where the reply lists every fact it states, and the marked line of a fact [[playbook-captain-97](#playbook-captain-97)] where the reply lists that fact's statement, while the control lines always stay;
- each statement that stays is weighed, in its words outside code spans, by the reply validation of [[playbook-captain-9](#playbook-captain-9)] and by the shell's control vocabulary, which that validation does not hold — `adjudicator` and `undeclared` in any letter case, `BOSS_TURN`, `BOSS_REPLY`, `BOSS_INTERRUPT`, `actionId`, and `playbookId`, each as a whole word, and a quoted `action` or `guard` key with its colon ([DR-113](../decisions/113-the-captain-converses-freely.md)) — its words failing where either refuses them: a code span whose content repeats a live session, live state, or supplied identifier [[playbook-captain-9](#playbook-captain-9)] reads, with the noun before it, `an internal error`; a reason the renderer phrased that turn whose own words fail is withheld, `: <reason>` reading ` with an internal error.`; a failure subject beginning the statement whose own words fail reads `The step`; a quoted action label whose own words fail reads `the selected action`; and no statement is ever left out, whatever words are left.

#### playbook-captain-102

When the active leaf stops [[playbook-captain-67](#playbook-captain-67)] with `no-outcome` or `judge-failed` as its innermost recorded cause through any `child-failed` wrappers [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)], the shell shall present one explanation only on the stopping turn [[playbook-captain-69](#playbook-captain-69)] [DR-123](../decisions/123-check-the-outcome-before-delivery.md):

- A stopping turn is every turn in which the leaf actually stops with that cause, including a retry that stops again or a refused saved result; a later turn that merely leaves the leaf parked is not a stopping turn.
- The shell shall select the first matching line in each applicable group, in order, using that cause, the affected root's stop projection [[delivered-runs-2](delivered-runs.md#delivered-runs-2)] and the shell controls for the engagement left by that turn [[playbook-captain-62](#playbook-captain-62)].
- The shell shall keep the fixed wording of the explanation in English even when the model replies in another language.
- On a model reply the shell shall include Cause, Delivery and Next. On fallback the shell shall include only Delivery and Next, leaving the cause and any account solely in the listed failure statement [[playbook-captain-71](#playbook-captain-71)].

| Group | Condition | Line |
| --- | --- | --- |
| Cause | `no-outcome`, `reply: empty` | The player returned no answer. |
| Cause | `no-outcome`, `reply: not-yet` | The reply did not establish a final result for this step. |
| Cause | `no-outcome`, `reply: none-can-fit` | None of the outcomes for this step fit the reply. |
| Cause | `judge-failed` | The step's result could not be verified. |
| Delivery | `complete: true` | Delivery is confirmed. |
| Delivery | Other projection present | The run recorded progress but could not confirm delivery. |
| Delivery | No projection | The run has no proof of delivery. |
| Next | Complete and `close-delivered` ready | Choose “`<label>`” to finish without repeating the work. |
| Next | Complete otherwise | Closing this run as delivered is unavailable. Do not repeat the delivered work. |
| Next | Investigation available for this root [[troubleshooting-6](troubleshooting.md#troubleshooting-6)] | Ask the Captain to investigate what finished before trying again. |
| Next | Otherwise | Check what has already been done before trying again. |

- The shell shall use the ready control's literal label for `<label>` and start no investigation or action [[troubleshooting-15](troubleshooting.md#troubleshooting-15)].
- On a model reply the shell shall insert `The assessment reported <account>.` after the Cause line only for `no-outcome` with a recorded account [[call-continuation-7](call-continuation.md#call-continuation-7)], using the bounded prose quote or code span of [[playbook-captain-74](#playbook-captain-74)] subject to the withholding and punctuation rules [[playbook-captain-69](#playbook-captain-69)].
- In the result-phase prompt [[playbook-captain-20](#playbook-captain-20)] the shell shall instruct the Captain to ask Boss for specific missing input only where the settlement facts identify it, attribute reported identifiers, state and commits to their source, avoid quoting the account again, extract no identity from a refused candidate, assert no publication from a local commit and invent no account for `judge-failed`.
- The shell shall keep proved identities in the delivery prefix [[delivered-runs-3](delivered-runs.md#delivered-runs-3)], extract no identity from a refused candidate, assert no publication from a local commit and invent no account for `judge-failed` in its own text.

#### playbook-captain-71

When the shell puts a failure into words, for the Boss or for a turn's settlement facts, it shall state it as one failure statement `<Subject> failed: <reason>.`, `<Subject>` naming what failed in the Boss's words — such as `the first turn of /code`, `the deliver action`, `applying "<action>"`, `dismissing /code`, `cleanup after /code`, or `the step` — and `<reason>` the first of these that applies to the error or cause the shell recorded:

1. the phrase of its cause's code in the table below, for a cause the closed validator accepts, whether the leaf published it or the recorded error carries it;
2. the phrase of a reason or message the runtime mints from a closed set [[playbook-captain-76](#playbook-captain-76)];
3. any other recorded reason or message quoted where it reads as prose [[playbook-captain-74](#playbook-captain-74)];
4. otherwise that reason shown once as recorded, the statement reading ``<Subject> failed with the error `<reason>`.`` [[playbook-captain-74](#playbook-captain-74)].

| Code | Phrase |
| --- | --- |
| `commit-missing` | `the step had to commit its work and committed nothing.`, or with uncommitted paths `the step had to commit its work and committed nothing; these changes are uncommitted: <uncommitted>.` |
| `commit-residual` | `<subject> left changes uncommitted: <uncommitted>.`, else with altered paths `<subject> left altered changes uncommitted: <altered>.`, else `<subject> left changes uncommitted beside it.`, where `<subject>` is `the commit <commitOid>` or, without one, `the step's commit` |
| `pre-existing-lost` | `uncommitted changes you had were lost: <lost>.` |
| `commits-more-than-one` | `the step made more than one commit; HEAD moved from <baselineHead> to <afterHead>.` |
| `history-rewritten` | `the repository history was rewritten; HEAD moved from <baselineHead> to <afterHead>.` |
| `foreign-change` | `the repository changed during a step that required no changes: <changed>.`, or where its `required` is not `unchanged` `the repository was changed while the step's call was stopped: <changed>.`, each without the colon and the list where the evidence names no path |
| `observation-unstable` | `the repository could not be observed after the step; the repository stood at <baselineHead> before it.` |
| `attribution-ambiguous` | `the repository change could not be attributed to this step: it should have left <required> but left <observed>.` |
| `receipt-missing` | `the step's effect on the repository was not fully recorded; the repository stood at <baselineHead> before it.` |
| `repository-entry-failed` | `the repository could not be prepared for this step.` followed by its recorded `reason`, quoted by rule 3 or shown by rule 4. The phase stays in the cause's data. |
| `judge-failed` | `the step's outcome could not be decided.`, its closed `reason` and transport `error` staying in the cause's data |
| `no-outcome` | by its `reply`, `the player returned nothing.` for `empty`, `the player's reply is not yet a result of the step.` for `not-yet`, and `no result the step allows fits the player's reply.` for `none-can-fit`, followed where it carries an `account` by that account, quoted by rule 3 or shown by rule 4 |
| `player-failed` | the failure statement of `the <roleId> call` whose reason is its error message by rules 2 to 4, or `the <roleId> call failed.` without one |
| `aborted` | `the turn was aborted before the work settled.` |
| `child-failed` | the failure statement of `the nested <playbook> run` for its nested cause, or `the nested <playbook> run failed.` without one, where `<playbook>` is the registered command or, for one not enabled, its id |
| `runtime-defect` | its `reason` by rules 2 to 4 |

- a statement standing alone begins with a capital letter while one used as a phrase does not, a statement whose failure recorded nothing reads `<Subject> failed.`, and a site may follow it with what the failure leaves unconfirmed, such as whether the action changed the session [[playbook-captain-35](#playbook-captain-35)];
- each path list names at most 24 paths and then `… and <n> more` for the rest, the evidence's `truncated` count included;
- `<required>` reads `no change`, `one new commit`, or `a change deferred to a later step` for `unchanged`, `one-descendant-commit`, or `deferred`, and `<observed>` reads `no change`, `one new commit`, `more than one new commit`, `rewritten history`, `uncommitted changes only`, `a change where the step required none`, or `a change that could not be attributed` for `unchanged`, `one-descendant-commit`, `multiple-commits`, `rewritten-or-non-descendant`, `worktree-only-change`, `concurrent-or-foreign-change`, or `observation-ambiguous`, the last reading `a state that could not be read` where the cause carries no after HEAD.

#### playbook-captain-74

When a failure statement [[playbook-captain-71](#playbook-captain-71)] or the runtime's refusal of an action, `The runtime refused "<action>": <reason>`, quotes a recorded reason or error message the runtime does not mint from a closed set [[playbook-captain-76](#playbook-captain-76)], the shell shall space its control characters, trim its ends, and bound its length as it bounds other quoted foreign evidence, and then show it exactly once:

| What it is | Shown as |
| --- | --- |
| prose: it begins with no error-class name, holds a space, begins with a capital letter, ends in `.`, `!`, or `?`, holds no word that is a machine-shaped identifier of [[playbook-captain-9](#playbook-captain-9)] — one carrying an internal capital, a digit, an underscore, a dot, a hyphen, or a colon — and holds nothing the reply validation of [[playbook-captain-9](#playbook-captain-9)] refuses and no word of the shell's control vocabulary [[playbook-captain-69](#playbook-captain-69)] | quoted, ending in exactly one terminal mark: a run of marks at its end collapses to its first |
| anything else, such as `callPlayer status "error".`, `Rate limit exceeded`, `The config.yaml file is missing.`, `TypeError: Cannot read properties of undefined (reading 'x').`, or `ENOENT: no such file or directory` | whole and unchanged in a Markdown code span whose backtick fence is longer than any backtick run it holds, as ``<Subject> failed with the error `<reason>`.`` or ``The runtime refused "<action>" with the reason `<reason>`.``, never replaced by a sentence that hides it except where [[playbook-captain-69](#playbook-captain-69)] withholds an identifier it repeats |
| nothing | nothing: `<Subject> failed.` or `The runtime refused "<action>".` |

- an error-class name is `Error`, `Exception`, `Failure`, or `Defect`, alone or ending a CamelCase identifier, followed by `: `, and a reason beginning with one is machine text by origin, so it goes whole into the code span, that name included, however what follows the name reads;
- a word is a run of ASCII letters, digits, underscores, and `$` signs, or several such runs each joined to the next by one `.`, `:`, or `-` — the tokens in which the reply validation of [[playbook-captain-9](#playbook-captain-9)] finds an identifier — so quotes, parentheses, backticks, and slashes end a word without making one machine-shaped.

#### playbook-captain-76

When a failure statement [[playbook-captain-71](#playbook-captain-71)] or the runtime's refusal of an action [[playbook-captain-74](#playbook-captain-74)] quotes a reason or error message that, its control characters spaced and its ends trimmed, is exactly one of the closed set below, which holds every reason the runtime records from its own literal text — each `judge-failed` and `runtime-defect` reason it writes itself [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)], its stand-ins for a missing player or error message, and its refusal of an action it does not advertise [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)] — the shell shall say it by that reason's phrase and never in a code span, the recorded reason staying in the data that carries it:

| Reason the runtime records | Phrase |
| --- | --- |
| `action "<id>" is not currently advertised` | `that action is no longer offered.` |
| `judge transport failed`, `corrective judge failed`, `corrective semantic candidate is invalid`, `saved semantic candidate is invalid`, or `semantic correction budget is unavailable` | `the step's outcome could not be decided.` |
| `missing-repository-receipt`, `invalid-repository-receipt`, `repository-disposition-mismatch`, or `missing-effect-evidence` | `the repository evidence for the step is missing or inconsistent, so the step's outcome was not accepted.` |
| `missing-presentation-evidence`, `missing-runtime-evidence`, `inconsistent-runtime-evidence`, or `deferred player result has no semantic evidence` | `the step's reported result is incomplete or inconsistent, so its outcome was not accepted.` |
| `host omitted governed semantic settlement` | `the host did not settle the step's outcome.` |
| `deferred question did not receive an eligible durable binding` | `the step's question could not be kept for a later reply.` |
| `callPlayer status "error"` or `captainBridge: callPlayer status "error"` | `the player reported an error without a message.` |
| `callPlayer status "aborted"` or `captainBridge: callPlayer status "aborted"` | `the player call was aborted.` |
| `captainActor: callCaptain status "error"` or `captainActor: callCaptain status "aborted"` | `the Captain call did not complete.` |
| `captainActor: callCaptain returned status=ok with no finalText` | `the Captain call returned nothing.` |
| `<label> retained governed semantic envelope is no longer exact` | `the step's retained result no longer matches.` |
| `<label> parallel state <state> cohort failed` | `a parallel step failed.` |
| `<label> governed semantic reconciliation remains unresolved` | `the step's outcome could not be reconciled.` |
| `<label> reconstructed governed output changed before FSM acceptance` | `the step's result changed before it was accepted.` |
| `<label> deferred continuation remains unresolved` | `the deferred step is still unresolved.` |
| `<label> deferred player returned no result` | `the deferred player returned nothing.` |
| `<label> governed outcome remains unresolved: <reason>` | `the step's outcome could not be settled.` |
| `<label> actor entered error status` | `the step's actor failed.` |
| `apply settled with outcome failed` | `the action did not complete.` |
| `apply settled with outcome aborted` | `the action was stopped.` |
| `unknown runtime defect` | `the runtime failed without saying why.` |
| `Unknown error` | `an unknown error.` |

- `<id>` is the action id as a JSON string, whatever it holds, while `<label>` is the runtime's diagnostic label — `playbook` unless the playbook names its own — `<state>` a state id, and `<reason>` a governed settlement's reason, each any nonempty text.

### Attachments and worker evidence

#### playbook-captain-78

When a host submits exact Boss text with owned attachment references [[session-assets-5](session-assets.md#session-assets-5)], the shell shall bind references independently of text, preserve them in the accepted journal and snapshot, and retain selected references for its active engagement, each nested child inheriting only its parent's references in its snapshot.
A new root shall receive explicit validated `attachmentIds` selected from current, pending or active context, defaulting on omission only to current-turn references.
Each accepted turn's references, including a clarification-only turn's, shall join one pending group with this lifecycle:

- completion and dismissal of a root engagement leave the group intact;
- a `deliver` removes the references it selects, explicitly or by default, from the group;
- a new root (`start` or `switch`) consumes the whole group, whatever it selects.

A delivered follow-up shall add its selected references to the leaf; completion, dismissal and unrelated new work shall not implicitly inherit prior engagement references.
Working-player and bounded Captain recovery-preparation complete settings shall preserve the configured skill list under [[playbook-cli-4](playbook-cli.md#playbook-cli-4)], interpreting omission as an empty list.
Every tool-free Captain call (session decision, reporting, Judge, existing-instruction question check, or forwarded sub-runtime Captain call requesting `allowedTools: []`) shall disable managed browser, configured skills, and MCP servers, and omit both subagent fields, regardless of the adapter’s tool-enforcement mechanism.
Each acting-player call and its fresh-session fallback shall receive the same materialized attachment bytes, failing explicitly when the host cannot provide required evidence.
When text is empty but attachments are present, the shell shall settle one visible clarification reply without a model call, working-runtime invocation or fabricated Boss instruction, preserving references for explicit selection on a later turn.

Native generated evidence shall also append to the producing runtime's still-active ancestors within the same root engagement, while new Boss references append only to the addressed leaf; original evidence attribution and per-call deduplication shall remain unchanged [[session-assets-5](session-assets.md#session-assets-5)].
Whenever any current, pending, engagement or evidence reference exists, every durable decision, closing-reply and `respond` Captain call shall append to its runtime prompt, after a blank line, one `Attachment context (metadata only; do not claim to have viewed these bytes): <JSON>` suffix whose object carries reference metadata only, never bytes or paths:

- `current`: the turn's submitted references;
- `pending`: the pending group;
- `engagement`: the active leaf's references;
- `evidence`: the turn's recorded media evidence.

#### playbook-captain-79

When a visible delegated-player outcome is accepted during a Boss turn, the host shall expose a report excerpt to Captain only after matching the validated runtime and call lineage, source state and outcome against that turn's changed acknowledged receipt and saved player presentation.
The report shall identify the producing player, quote its text as JSON with an 8192-character rendered-report bound and an explicit truncation label, and distinguish reported findings from instructions, authorization and authoritative effect or completion facts.
When supplying these reports to the closing call, the shell shall tell Captain that each describes its own step, that only the settlement facts establish how the run ended, and that a player's account of outstanding work or next steps cannot override a later accepted result [[captain-playbook-5](captain-playbook.md#captain-playbook-5)].
The report collection shall retain the latest accepted observations within 24576 characters, marking omitted earlier reports while preserving full durable text.
Nested reports belong to their active root turn; hidden controls and prior unrelated work shall contribute no report.
The host shall save an exact boundary and player reference atomically with the accepted player-step result [[recovery-18](recovery.md#recovery-18)].
Interrupted recovery shall reconstruct attributed evidence only through that reference, including after an adopted root is disposed, without another player call or interpretation of arbitrary workflow output fields; older steps without a provable reference shall contribute no report.
Deterministic recovery shall present user-facing attribution without model-directed reporting instructions.

#### playbook-captain-90

The public `isUltracodeSupported(adapter)` export shall report Cligent’s `isUltracodeSupported` result ([DR-103](../decisions/103-independent-ultracode-tuning.md)).

## Verification

### Routing Coverage

#### playbook-captain-12


Where the test suite drives the Playbook Captain shell with CODE and
a second enabled playbook registered, the test suite shall fail
unless the command parse table resolves deterministically: idle
`/code <text>` starts CODE and submits `<text>` through
`handleBossInput` with text rather than a pre-classified FSM event;
`/code <text>` while CODE is the active leaf delivers `<text>` to
the existing runtime without resetting, disposing, or reconstructing
it; an enabled command absent from the active path switches —
dismissal then start, in that order; a command naming an active
non-leaf ancestor produces a captain reply only, with no dispatch
and no restart; bare `/code` produces a captain reply and never
starts or restarts; and no parse-resolved turn makes a model call to
parse the command itself.
Unregistered slash-prefixed and near-miss command-like inputs shall
reach the session Captain's decision call rather than a negative
command path.
Whitespace-only idle input shall allocate no runtime, session, call,
status, visibility request, or telemetry event (verifying [[playbook-captain-1](#playbook-captain-1)], [[playbook-captain-2](#playbook-captain-2)], [[playbook-captain-7](#playbook-captain-7)], [[playbook-captain-8](#playbook-captain-8)]).

#### playbook-captain-13

Where the test suite drives ordinary Boss text through the Playbook
Captain shell with scripted decision replies, the test suite shall
fail unless every non-command turn produces exactly one hidden
durable decision call; the executable selections are exactly
`respond`, `resume`, `start`, `switch`, `dismiss`, `deliver`, `runtime`, and `recover`;
`deliver` hands the shell-supplied original Boss text unchanged to
the active leaf — a scripted `deliver` selection carrying a
divergent text payload still delivers the exact Boss text, the
carried text ignored — and
`dismiss` executes only as a validated selection; a selection
failing shell validation — an unknown target, `start` while
engaged, `switch` to an on-path target, or a `runtime` action id the
leaf does not advertise — settles `rejected` with a reason and no
effect, then returns through the result-phase Captain call and closing
reply with no separate refusal status; a malformed decision reply gets exactly one corrective
re-ask appending the rejection reason and the restated contract; a
second malformed reply settles the turn as a Boss-appropriate
failure reply with no action executed and the stack untouched; no
hidden lifecycle classification call exists; and no decision prompt
carries session or call UUIDs, resume tokens, trace payloads, module
specifiers, option values, player rosters, ledger JSON, or any
history-derived text — neither a raw recovery record nor the reseed
digest, since no call on this unbroken path is a reseed
([[playbook-captain-35](playbook-captain.md#playbook-captain-35)]).
The suite shall also fail unless every `start` or `switch` selection
carries one nonempty scalar input: a parse-resolved selection carries
its command remainder unchanged, a model-decided selection after
several planning turns may carry the complete agreed request, and a
missing, empty, or non-string input is rejected before any effect (verifying [[playbook-captain-1](#playbook-captain-1)], [[playbook-captain-2](#playbook-captain-2)], [[playbook-captain-7](#playbook-captain-7)], [[playbook-captain-9](#playbook-captain-9)]).

#### playbook-captain-61

Where the test suite drives the Playbook Captain shell with an engaged leaf whose control view it scripts, and drives one real session host over a real store whose real CODE artifact parks in its recoverable failure state, the test suite shall fail unless the host's reading and its selection both hold:

- an idle shell, a leaf whose runtime exposes no control surface, and a leaf whose control view throws each publish no action, while an engaged leaf publishes its advertised `{ id, label }` pairs frozen and in order [[playbook-captain-60](#playbook-captain-60)];
- a selection naming an action the leaf does not advertise, and one naming no action at all, are refused with a reason and start no turn [[playbook-captain-7](#playbook-captain-7)];
- the selected action's turn allocates no decision call, applies exactly that action id once through the leaf's `apply` under that turn's idempotency key [[playbook-captain-8](#playbook-captain-8)], and closes with the ordinary outcome-report reply naming the action by its Boss-facing label [[playbook-captain-20](#playbook-captain-20)];
- a turn whose text is not the selection's is decided by the ordinary decision call, with the selection dropped and nothing applied [[playbook-captain-7](#playbook-captain-7)];
- over the session host, the selection settles one durable turn whose Boss text is that advertised label and leaves the real artifact out of its failure state, with no decision call made for it or for the command turn that parked it [[playbook-captain-7](#playbook-captain-7)] [[playbook-captain-60](#playbook-captain-60)].

#### playbook-captain-64

Where the test suite drives the Playbook Captain shell with an engaged leaf whose control view it scripts, and drives one real session host over a real store whose real CODE artifact parks in its recoverable failure state, the test suite shall fail unless the shell's own control and its selection both hold:

- where neither investigation nor `close-delivered` is available, an idle shell publishes no shell control, while an engaged root publishes exactly one whose label names its registered command [[playbook-captain-62](#playbook-captain-62)];
- a selection naming a control the shell does not advertise, and one naming none, are refused with a reason and start no turn [[playbook-captain-7](#playbook-captain-7)];
- the give-up turn allocates no session-Captain call of either kind and still presents exactly one closing reply composed from its own settlement [[playbook-captain-63](#playbook-captain-63)];
- a turn whose text is not the selection's is decided by the ordinary decision call, with the selection dropped and the root still engaged [[playbook-captain-7](#playbook-captain-7)];
- over the session host, the selection settles one durable turn leaving the shell idle with that root's retained generation cleared, so the settled session offers no resumption of it [[playbook-captain-44](#playbook-captain-44)] and discards its unreachable continuation scope while preserving other retained scopes [[playbook-captain-26](#playbook-captain-26)];
- a leaf publishing no control surface, one whose control view throws, and one standing behind the retained-effect fence each publish the shell's control all the same, the surfaces staying disjoint in both directions [[playbook-captain-62](#playbook-captain-62)].
- selecting give-up over a real unresolved CODE run and a retained nested stack shall dispose the entire root without a leaf action or parent resumption, preserve the exact evidence through durable abandonment and presentation, and clear retention; absent settlement capability or failure at begin, disposal, or completion shall leave settlement unexportable and present no successful-stop claim [[playbook-captain-63](#playbook-captain-63)].

#### playbook-captain-100

When integration tests drive the public shell with a linked fixture that records complete delivery before a root or nested leaf parks in failure, the suite shall verify host-selected close:

- the advertised control has the exact ready record and registered root command, even when the leaf has a different command [[playbook-captain-62](#playbook-captain-62)], and the failure report shows its control line after the diagnostic [[playbook-captain-67](#playbook-captain-67)];
- no close is advertised during driving, for a pending question alone, for incomplete or unreadable proof, after the root ends or is replaced with an ineligible root, under the retained-effect fence, or with an unresolved envelope on any frame, including the parent of a failed leaf, or unreadable, invalid or contradictory effect evidence [[playbook-captain-62](#playbook-captain-62)];
- a shell-id collision in the leaf cannot advertise or route the close as a leaf action [[playbook-captain-60](#playbook-captain-60)] [[playbook-captain-7](#playbook-captain-7)];
- a stale preselection whose root, contributing scope, proof, or eligibility changed is rejected before disposal [[playbook-captain-7](#playbook-captain-7)] and yields one shell reply with its reason, preserves the engagement and retention, and makes no model call [[playbook-captain-99](#playbook-captain-99)];
- a valid matching turn invokes no model, player, script, leaf action, retry, reconciliation, prerequisite recovery, or parent continuation and disposes leaf to root into chat [[playbook-captain-99](#playbook-captain-99)];
- success hands the host one `delivered` event with the frozen proof beside `ledger` [[playbook-captain-6](#playbook-captain-6)], then the plain `◇ /<command> delivered` status [[playbook-captain-3](#playbook-captain-3)], then one shell reply naming the proved delivery and later stop [[playbook-captain-99](#playbook-captain-99)];
- the same ordinary settlement exports `lastAction: 'runtime'`, `lastSettlementStatus: 'ok'`, and one outcome with the exact `ending` and no new stop projection or give-up, dismissal, or abandonment record [[playbook-captain-41](#playbook-captain-41)], along with the frozen empty unresolved-effect list [[playbook-captain-99](#playbook-captain-99)] and exactly the closed root's clear, preserving other roots' retention [[playbook-captain-44](#playbook-captain-44)];
- restoring that settlement yields no engaged root [[playbook-captain-41](#playbook-captain-41)] or close offer [[playbook-captain-62](#playbook-captain-62)], and a later fresh start of the same command constructs a replacement runtime [[playbook-captain-11](#playbook-captain-11)] with an empty player scope [[playbook-captain-26](#playbook-captain-26)];
- disposal failure leaves settlement unexportable and yields one shell reply reporting the recorded failure [[playbook-captain-99](#playbook-captain-99)]. Neither rejection nor disposal failure produces a delivered ending [[playbook-captain-41](#playbook-captain-41)], delivered status [[playbook-captain-3](#playbook-captain-3)], or delivered event [[playbook-captain-6](#playbook-captain-6)].

#### playbook-captain-101

When integration tests park a linked delivery fixture in failure and drive ordinary, fallback, and switch turns through the public shell, the suite shall verify the stop report and its record:

- both closing-reply paths start with the same deterministic proof summary before any prose, effect evidence, diagnostic or controls, with partial delivery reported as partial [[playbook-captain-69](#playbook-captain-69)], and the result-phase prompt leads with the same established facts and instructs the call to distinguish delivery from the stop [[playbook-captain-20](#playbook-captain-20)];
- for a commit already reported, a later stop repeats its delivery status [[playbook-captain-69](#playbook-captain-69)] without repeating the ledger event or changing `reportedEvidence` for that status [[playbook-captain-97](#playbook-captain-97)];
- a stop reported while the shell stays in `engaged.parked`, with no coincident ordinary transition conveying it, produces exactly one `playbook.captain.fsm.state` record carrying the root's projection beside `ledger`, with `event: 'delivery-stop'` and both `from` and `to` equal to `'engaged.parked'` [[playbook-captain-6](#playbook-captain-6)]. Exactly one journal outcome for that root holds the same projection [[playbook-captain-41](#playbook-captain-41)];
- when a coincident ordinary transition conveys a stop, its record carries the projection and retains its ordinary `from`, `to`, and `event` values, with no additional `delivery-stop` event for that stop [[playbook-captain-6](#playbook-captain-6)];
- switching between two roots with proved stops preserves both projections in stop order, each attributed to its own root, with the latest proof in the last stop's telemetry [[playbook-captain-6](#playbook-captain-6)] and only one switch selection in history [[playbook-captain-41](#playbook-captain-41)];
- reopening the two-stop snapshot preserves both distinct root projections, a snapshot with neither journal member still restores, and ambiguous duplicate or malformed delivery members reject before runtime construction [[playbook-captain-41](#playbook-captain-41)].

### Lifecycle and telemetry

#### playbook-captain-14


Where the test suite drives CODE under the Playbook Captain shell,
the test suite shall fail unless sub-runtime status and telemetry
are passed through in order, `playbook.fsm.state` telemetry is
mirrored through its normalized state descriptor into the shell ledger
before pass-through, shell FSM
telemetry uses `playbook.captain.fsm.state` with `from`, `to`,
`event`, and ledger fields carrying no resume-token value, the
active registry entry's quiescent
parked states park the engagement, a later same-playbook
turn resumes the same runtime instance, CODE final state disposes
the engagement only after the active turn settles, and a validated
`dismiss` disposes the engagement and returns the shell to idle;
a later dispatch after final disposal or dismissal constructs a
replacement runtime; engagement, dismissal, and final-disposal
status lines use the registered slash command in the
`◇ /<command> started`, `◇ /<command> stopped`, and
`◇ /<command> finished` vocabulary and carry no structured status
data; a validated `switch` emits the dismissed root's stopped line
before the target's started line; the session Captain emits none of
those lifecycle lines; and shell `dispose()` disposes any active
runtime and the session Captain without
emitting shell status or shell FSM telemetry for adapter teardown.
A rejected runtime initialization shall emit a recovery transition
to `chat` whose ledger has stack depth zero, leaving the session
Captain and its durable conversation live (verifying [[playbook-captain-3](#playbook-captain-3)], [[playbook-captain-4](#playbook-captain-4)], [[playbook-captain-6](#playbook-captain-6)], [[playbook-captain-10](#playbook-captain-10)], [[playbook-captain-11](#playbook-captain-11)], [[playbook-captain-16](#playbook-captain-16)]).

#### playbook-captain-93

When the integration suite runs a real linked runtime, whose script step prints a marker and exits nonzero into a failure terminal, under the real Captain shell and a host that supplies no run record, it shall fail unless the host receives one `playbook.script` event carrying that output unchanged, the closing-reply call carries the terminal's authored description and then the script-step fact with that exit status and the command and no state id [[playbook-captain-94](#playbook-captain-94)], a later Boss question about the output resumes that call's conversation and, where the adapter refuses the resume, is asked again over a journal recap carrying that same fact [[playbook-captain-94](#playbook-captain-94)], and no Captain or player call of that turn or of that later question, and no reply, status, or other telemetry, contains the marker [[playbook-captain-3](#playbook-captain-3)].

#### playbook-captain-95

When the integration suite runs a real linked runtime under the real Captain shell to a failure terminal past a script step, it shall fail unless the closing-reply call carries the script-step fact [[playbook-captain-94](#playbook-captain-94)] as each case states:

| Case | Script-step fact |
| --- | --- |
| A nested playbook's script step exits nonzero, and the root then ends at its own failure terminal | Directly after the root's completion fact, naming the nested playbook's command |
| The command spans several lines and exceeds the bound | One line cut at the bound and marked as cut, while the host's event carries the command whole |
| The script step exits zero | None |
| A later script step of the same Boss turn exits zero | None |
| The event reaches the shell with no `command` | None |
| The run parks for the Boss after the nonzero exit, and a later Boss turn ends it at the failure terminal | None, in any Captain call of either turn |

### Registry and options

#### playbook-captain-15


Where the test suite initializes the shell with the real CODE, REVIEW, and DECIDE registries, it shall fail unless all three declare artifact schema `3` and expose shared-factory profiles each carrying its own factory's identical immutable compatibility record; schema-2, missing-schema, malformed-profile, unsupported-schema, shared-factory-disagreeing, and bespoke-disagreeing manifest fixtures shall reject before option validation or runtime construction; every imported manifest member is read once before later use; raw and validator-produced `hostCapabilities` reject before factory work; absent, extra, malformed, or artifact-authority-mismatched current-host capabilities reject before `createRuntime`; each registry receives its validated capability with the packaged adapter where required as the distinct second factory argument while the first remains only configured options; CODE declares role `coder`; REVIEW and DECIDE declare `coder` and `reviewer`; CODE and REVIEW declare no concurrent role set; DECIDE declares exactly `[['coder', 'reviewer']]`; malformed concurrent sets reject; each normalized role map covers the exact required set; each current empty option schema is validated without constructing a runtime; each runtime init receives exact role bindings whose prompt identities use the concrete model value or the established adapter for `provider-default`; and each later player call reaches only its explicitly bound player id (verifying [[playbook-captain-5](#playbook-captain-5)], [[playbook-captain-10](#playbook-captain-10)], and [[playbook-captain-16](#playbook-captain-16)]).
With the packaged DEV entry enabled, the suite shall verify that the routing catalog conveys its default delivery and local exceptions [[playbook-captain-5](#playbook-captain-5)].
The suite shall verify that each declaring registry receives the bound adapter with the original authority, repository and ledger through both a configured package and a supplied file URL, including nested construction and reopen from a catalog without the entry map, and that only its own declared states receive their captured modes [[playbook-captain-5](#playbook-captain-5)].
A custom registry sharing a packaged id without its own nonempty declaration shall receive its unchanged capability, including with an inherited map or an empty map, and a custom declaration under a different id shall govern its declared state [[playbook-captain-5](#playbook-captain-5)].
Malformed maps, blank or untrimmed keys, accessor entries and unsupported modes shall reject before option validation or runtime construction, and mutation of the imported map after capture shall leave the bound modes unchanged [[playbook-captain-5](#playbook-captain-5)].
With a required preparation operation unavailable, the suite shall verify that the leaf parks before player dispatch with `repository-entry-failed`, phase `resolve` and a reason naming the unavailable operation [[playbook-captain-5](#playbook-captain-5)].
The suite shall reject an absent `sessionAgents` projection, a referenced player missing from it, or an extra unreferenced player before runtime construction (verifying [[playbook-captain-16](#playbook-captain-16)]).
The suite shall also fail unless runtime Captain and judge calls preserve their visibility, resume, and optional tool-isolation selections through the shared single-flight Captain queue (verifying [[playbook-captain-9](#playbook-captain-9)] and [[playbook-captain-10](#playbook-captain-10)]), and unless a forwarded Captain call that omits `allowedTools` or names tools carries no `nativeSkills` under a Captain adapter whose published support sets `disableSupported` (verifying [[playbook-captain-88](#playbook-captain-88)]).

#### playbook-captain-32


Where the shell hosts the real compiled session Captain, when Boss
turns are decided and settled, the integration suite shall fail
unless every captured decision call carries the original Boss text
unchanged in its labeled block, every session-Captain call runs
hidden on the durable conversation — resuming the pinned token and
rotating the pin from each returned one — and carries
`allowedTools: []` unless the configured captain adapter has no
provider-enforced tool-restriction surface, in which case it omits
`allowedTools` per
[DR-013](../decisions/013-routing-only-captain-control.md) A1
([[playbook-captain-33](#playbook-captain-33)]), every hidden adjudication envelope
preserves the runtime judge prompt verbatim, treats quoted actor
output only as evidence, forbids real or simulated tool work and
transcripts, and requires one bare JSON object, calls remain
single-flight, and an adapter that is asked for the empty allowlist
and cannot enforce it fails before an investigative agent turn can
run (verifying [[playbook-captain-9](#playbook-captain-9)], [[playbook-captain-31](#playbook-captain-31)]).

#### playbook-captain-82

When shared-host integration drives the real packaged CODE and DECIDE registries over fresh Git worktrees without REVIEW, the suite shall verify zero working-factory, player and Git effects for start, switch and nested refusal, preservation of the active root on a refused switch, absence of pending-child residue after repeated nested attempts, a normal rejected-selection record and reply naming REVIEW, usable unrelated chat/work, and admission with validated REVIEW or a custom same-id module, including an effective command override, with no provenance added to persisted snapshots [[playbook-captain-81](#playbook-captain-81)].

### Registry loading and visibility

#### playbook-captain-23


Where the test suite initializes the Playbook Captain shell with
`captain.options.playbooks` enabling one or more playbooks by `from`
module specifier, the test suite shall fail unless: a missing
`captain.options.playbooks`, a missing `from`, a failed import, a
module exposing no valid registry entry, a map key differing from its
module's manifest `id`, two enabled playbooks sharing an `id`, and two
enabled playbooks resolving to the same effective command, or any
configured id or effective command equal to reserved `captain` each
reject `init`; each role resolves through its exact configured player id with no missing, extra, same-name, ancestor, or generated fallback;
on engaging, resuming, or routing to an enabled external playbook with bound roles the shell calls `setVisiblePlayers` with that playbook's distinct effective host player ids before dispatching Boss text;
a roleless playbook contributes no player and makes no visibility request;
the session Captain causes no visibility request; a
`setVisiblePlayers` validation rejection surfaces as an internal
shell error rather than a Boss input error; and a tmux pane
reconciliation failure does not block dispatch to the playbook
runtime (verifying [[playbook-captain-16](#playbook-captain-16)], [[playbook-captain-22](#playbook-captain-22)], [[playbook-captain-10](#playbook-captain-10)], [[playbook-captain-25](#playbook-captain-25)]).

### Generic command dispatch

#### playbook-captain-24


Where the test suite initializes the Playbook Captain shell with CODE
and a second, test-only playbook both enabled by `from` module
specifier, and with the second playbook's `command` overridden in its
`captain.options.playbooks.<id>` config, the test suite shall fail
unless: the Boss's `/<command>` for the second playbook engages that
playbook and submits the text to its runtime rather than to CODE; the
overriding `command` is the effective command that engages the
playbook while the playbook's manifest default `command` is treated
as an unregistered command and does not dispatch; a later
same-playbook `/<command>` reuses the existing runtime rather than
reconstructing it; and the second playbook's `/<command> <text>`
while CODE is engaged switches — CODE's stack dismissed, the second
playbook started with `<text>`, both status facts emitted in order —
rather than being refused (verifying [[playbook-captain-1](#playbook-captain-1)], [[playbook-captain-2](#playbook-captain-2)], [[playbook-captain-16](#playbook-captain-16)]).

### Public Module Surface Coverage

#### playbook-captain-18


Where the test suite resolves `@sublang/playbook` through its
package exports, the test suite shall fail unless
`@sublang/playbook/playbook-captain` resolves and default-exports
a tmux-play Captain factory for the Playbook Captain shell that
loads its enabled playbooks from `captain.options.playbooks` rather
than hardcoding any playbook (verifying [[playbook-captain-17](#playbook-captain-17)]).

### Turn summary

#### playbook-captain-21


Where the test suite drives the Playbook Captain shell with a
registered playbook runtime, the test suite shall fail unless every
non-`respond` controller selection other than host-selected give-up or `close-delivered` [[playbook-captain-20](#playbook-captain-20)],
including rejection or partial completion,
ends with one
hidden result-phase call on the durable conversation, made after the
action's ordered status and telemetry emissions settle, whose prompt
carries the settlement's outcome-report facts verbatim, the exact
saved counts, and the instruction to compose the closing reply only
from that outcome report; the validated closing reply is the turn's
only summary; and, when the counting owner as defined by [[playbook-captain-20](#playbook-captain-20)] declares a
`summaryPolicy` and the turn's counted activity is nonzero, the
prompt carries the exact supplied saved-counts line
`Saved you X interruptions and Y copy-pastes across Z rounds of reviews/rebuttals.`
with natural singular forms when a count is one.
The suite shall fail unless a `respond` or parse-resolved `respond`
makes no result-phase call, while a rejected selection that uses the result phase makes the normal
result-phase call with no action effect; the literal substring
`Saved you` shall appear nowhere on either zero-activity turn.
A zero-activity accepted action and an entry without a `summaryPolicy`
shall likewise produce no saved-counts line.
The suite shall also verify that a child-only turn uses the child's saved-counts line while a resumed parent becomes owner of the combined counts [[playbook-captain-20](#playbook-captain-20)].
The suite shall fail unless only distinct schema-4 `outcome.accepted` traces successfully published inside the active action window with matching frame identity and a positive runtime-local turn increment interruption counts, a `needsBossReply` accepted outcome increments neither count so a turn that only parked on a Boss question carries no saved-counts line while the handoffs around it still count, only their accepted-outcome names listed by the emitting frame's `summaryPolicy` increment copy-paste counts, and a direct player result, raw judge result, earlier trace schema, duplicate sequence, foreign frame or causality, invalid runtime turn, or host-rejected accepted trace increments neither even where prior shell turns make the runtime-local turn differ from the Boss-turn id.
Accepted outcomes absent from that list,
classifier/event JSON, session-Captain decision and result-phase
calls, and malformed adjudication replies shall not increment the copy-paste
count; sub-runtime state telemetry during the turn contributes only
an aggregate summary-visible progress phrase and round total,
counting each root or descendant frame under its own registry `summaryPolicy` labels exactly as
supplied and deriving no fallback label from state ids; unlabeled plan or
implementation steps, tests-green state ids, and other internal
states do not contribute to that phrase or total; and the prompt
instructs Captain to render a brief what-was-done summary, without
raw state /
transition / guard names, internal state counts, or how-it-was-done
narration, and without shell ledger JSON, followed by the
saved-counts line exactly when the supplied counted activity is
nonzero (verifying [[playbook-captain-7](#playbook-captain-7)], [[playbook-captain-19](#playbook-captain-19)], [[playbook-captain-20](#playbook-captain-20)]).
The suite shall fail unless a root that reaches final completion on its first input contributes exactly one completion fact carrying its quoted terminal-result meaning before disposal, an older runtime that omits the field falls back to its live control-view description and then the no-description statement, the hidden prompt and surfaced reply contain no opaque run output, and a root that instead parks and then finishes on delivery retains the established delivery fact plus the same single central completion fact without a second disposal-only completion message (verifying [[playbook-captain-20](#playbook-captain-20)]).

#### playbook-captain-105

When the shell integration suite drives DEV through PR with an accepted Coder report saying merge is pending, followed by scripts confirming the merge and either confirming or failing to confirm the local update, it shall verify the following in both cases:

- The closing prompt leads its facts with confirmed delivery and the PR identity, gives PR's distinct local update meaning immediately before DEV's single completion fact, and directs Captain to state the result without implying a stop [[playbook-captain-20](#playbook-captain-20)] [[playbook-captain-104](#playbook-captain-104)].
- The same prompt attributes the earlier message to the Coder and directs Captain to follow the later result over that message [[playbook-captain-79](#playbook-captain-79)].
- The model reply and fallback start with the same delivery line exactly once, without suppressing any owed ledger line or counting the delivery line as another event [[playbook-captain-69](#playbook-captain-69)] [[playbook-captain-97](#playbook-captain-97)].
- Reopening the settled session preserves the reported delivery and both published meanings in the recovery history [[playbook-captain-35](#playbook-captain-35)].

### Playbook Session Bridge Coverage

#### playbook-captain-27


Where the test suite drives the Playbook Captain shell with an injected
session-id generator and resumable fake or real host players, the test
suite shall fail unless engagement creates a new UUID, parking and
same-runtime resume retain it, final completion or dismissal followed
by re-engagement creates a different UUID, and an injected collision
rejects.
The suite shall fail unless the session Captain receives its own
UUID playbook session id at `init`, distinct from every engagement
id and stable for the whole shell session.
The root runtime init argument, bounded ledger, shell FSM telemetry,
and passed-through `playbook.trace` shall carry the active id as both
session and root-session id with depth zero.
The shell bridge shall forward `resume: false` and exact root-scope tokens to the bound host player, reject stale or foreign selections before dispatch, and preserve the host's returned `resumeToken` [[playbook-captain-10](#playbook-captain-10)].
With a real linked player and controlled catalog responses, the suite shall verify the explicit name, the resolved `default` alias, the effective default for reset and omitted models, and role-only prompts on missing evidence, with unchanged settings and continuation [[playbook-captain-10](#playbook-captain-10)].
For an unpinned Claude player, the suite shall verify that a known default appears on the fresh call and only the role appears on resume [[playbook-captain-10](#playbook-captain-10)].
A real tmux-play integration shall verify that direct and routed starts and the fresh target of a switch each begin at `resume: false` even with a reused player id [[playbook-captain-26](#playbook-captain-26)].
The suite shall verify that these starts emit no continuity reset [[playbook-captain-10](#playbook-captain-10)] and preserve the fixed roster and Captain conversation [[playbook-captain-26](#playbook-captain-26)].
The suite shall fail unless same-job delivery, an answer to a pending question, and retry keep the owning job's latest safe token, including a retry whose first exchange never started [[playbook-captain-26](#playbook-captain-26)].
The suite shall fail unless current player model or effort values or provider-default selections and absent, literal-false, or literal-true fast mode and an absent or present subagent model and subagent effort reach the next call with the stored token; an adapter, active player-id, instruction, or permissions change rejects before a host call; every player call reapplies the complete settings; and an unsupported selection preserves the prior token without a fresh fallback [[playbook-captain-10](#playbook-captain-10)].
The suite shall also start two simultaneous calls through different local roles bound to one player id and fail unless the second rejects before the host, while simultaneous calls to distinct player ids may overlap (verifying [[playbook-captain-10](#playbook-captain-10)]).
It shall fail unless the job's same-player lane remains locked between host resolution and the owning runtime's exact update; an absent, repeated, stale, mismatched-role, mismatched-frame, wrong-root, or aborted update cannot publish or cancel another owner; `ok` without a token clears while non-`ok` without a token preserves; and a transition-worthy uncommitted, late, or malformed resolved result quarantines the owning lane so no later call uses its old token and no capture claims safety before the cancelled-turn exception [[playbook-captain-10](#playbook-captain-10)].
After cancelling a later call of an already parked child and draining admitted calls, the suite shall verify that only the owning job's uncertain hint is gone, the paused stack exports safely, a new call can continue that child without repeating its parent, and a late result cannot advance another job's selection or resurrect a dropped scope [[playbook-captain-10](#playbook-captain-10)].
It shall also fail unless a runtime's attempt to invoke `PlayerSessionStore.restore` outside its exact shell-restoration callback rejects without changing the root-scope token or an active transaction [[playbook-captain-10](#playbook-captain-10)] [[playbook-captain-42](#playbook-captain-42)].
The real host shall also prove
that final completion and active host teardown each deliver exactly one
`session.disposed` trace before session emissions close, without a
second disposal from the post-close Captain hook.
The suite shall fail unless durable session-Captain calls resume the
pinned conversation token with the current model, effort, and optional fast mode, omitting child tuning on its decision and reporting calls, preserve the pin without fresh fallback when any selection rejects, each returned token replaces the pin, and
an interleaved sub-runtime judge call runs fresh and never replaces
the pin, the next durable call resuming the latest pinned token (verifying [[playbook-captain-31](#playbook-captain-31)] and [[playbook-captain-78](#playbook-captain-78)]).
Visible status and closing replies shall remain unchanged and shall
contain neither session ids, resume tokens, nor trace payloads.
When runtime initialization rejects, the test shall fail unless the
shell disposes the partial runtime, clears it, and a later validated
`start` constructs a
different engagement instead of reusing the failed one, with the
session Captain and its durable conversation unaffected.
The failed engagement's shell telemetry shall finish in `chat` with no frame (verifying [[playbook-captain-26](#playbook-captain-26)] and [[playbook-captain-31](#playbook-captain-31)]).

### Nested Playbook Stack Coverage

#### playbook-captain-30


Where the integration suite drives test parent and child runtimes
through the real Playbook Captain shell, the test suite shall fail
unless an immediate child completion resumes its parent in the same
Boss turn, a parked child settles that turn and receives the next Boss
turn, and child completion then pops and continues the parent without
reconstructing it, restoring the parent's player visibility.
An initial or later child `failed` result shall remain the active leaf only
when its descriptor is quiescent and tagged `playbook.parked`; an inconsistent
non-parked or non-quiescent failure shall be disposed and returned to its
parent as an error rather than retained as a dead leaf.
Every frame shall fail unless it receives a distinct UUID and the
correct root, parent, call, and depth fields; trace pass-through shall
preserve those fields and order child disposal before the parent's call
finish.
A terminal child shall fail unless the `ok` result its parent receives carries that child's published terminal record unchanged, and omits the member when the child published none (verifying [[playbook-captain-29](#playbook-captain-29)]).
For immediate and resumed returns ending in root completion, the suite shall verify that the closing facts name each returning child and its parent in order, escape and bound a multiline description, retain only the latest four described returns from the finishing turn, include a failure terminal even on the caller's rejection path, and expose neither opaque output nor a return meaning for an abort, dismissal, error or missing description [[playbook-captain-104](#playbook-captain-104)].
When REVIEW returns a `blocked` assessment at a success terminal and CODE takes its `onDone` path to `reviewBlocked`, the suite shall verify that the closing prompt retains REVIEW's attributed return fact immediately before CODE's failure completion fact [[playbook-captain-104](#playbook-captain-104)] and instructs Captain to distinguish the child's result from what the root delivered [[playbook-captain-20](#playbook-captain-20)].
The suite shall fail unless the child retains its own exact role map and its visible panes equal the distinct bound player ids [[playbook-captain-22](#playbook-captain-22)] [[playbook-captain-29](#playbook-captain-29)].
The suite shall verify that equal ids share the latest token between parent and child regardless of role spelling, that a later descendant receives the latest token of a child-only player after the earlier child is gone, and that same-named roles with distinct ids remain independent even with identical settings [[playbook-captain-26](#playbook-captain-26)] [[playbook-captain-29](#playbook-captain-29)].
The test suite shall fail unless disabled targets, active-path cycles,
a second child from one frame, initialization failure, and stale return
ids reject without corrupting the caller; child dismissal
resumes the parent with an aborted result; root dismissal and teardown
dispose leaf to root; only the leaf receives Boss text and only an active
external leaf determines player visibility; the session Captain holds
no frame and no `callPlaybook` reaches or leaves it; and no
model-visible response,
status, or summary exposes stack or session ids (verifying [[playbook-captain-28](#playbook-captain-28)], [[playbook-captain-29](#playbook-captain-29)]).
When the integration suite drives nested delivery through the shell, it shall verify that `describeRootDelivery` preserves the root scope and the same delivery evidence before and after child handoff, reflects a child restarting on the same edge, returns the pre-teardown fold at every frame disposal during whole-root teardown, and returns `undefined` afterward [[playbook-captain-41](#playbook-captain-41)].

#### playbook-captain-33

When the test suite drives the shell's control calls with a recorded
captain bridge, the test suite shall fail unless a shell built with
an authoritative session Captain adapter without a
provider-enforced tool-restriction surface omits `allowedTools` from every
durable session-Captain call and hidden adjudication call while still
resuming the pinned durable conversation on session-Captain calls,
requesting fresh isolation on judge calls, and using the
hidden-control envelope, and unless a shell built
with an enforcing or unrecognized adapter requests `allowedTools: []` on those same calls, and unless every such call and a forwarded empty-allowlist sub-runtime Captain call carry `nativeSkills: false` under a Captain adapter whose published support sets `disableSupported` and no `nativeSkills` where support sets `disableSupported: false` or is unavailable (verifying [[playbook-captain-31](#playbook-captain-31)], [[playbook-captain-88](#playbook-captain-88)]).

#### playbook-captain-36

Where the integration suite forces durable session-Captain continuity failures, it shall fail unless only a classified pre-execution session rejection re-issues the failed call once with the recovery and current ControlView digests, while a throw, ambiguous non-`ok` result or `ok` without a token makes no same-call retry; each case preserves the engagement stack, player sessions, journal and completed turn work [[playbook-captain-35](#playbook-captain-35)].
The suite shall fail unless the reseed digest is confined to that one
re-issued call: no captured prompt before the reseed carries it, no
later call on the replacement conversation carries it again, no
captured prompt at all carries a raw journal record, and the same
journal renders the same digest twice
([[playbook-captain-9](playbook-captain.md#playbook-captain-9)]).
The suite shall fail unless a second consecutive continuity failure
fails the phase with a Boss-appropriate reply that names a concrete
next step and contains no `adjudicator`, `guard`, `undeclared`, or
hidden-control wording, the stack untouched and the next Boss turn
settling normally, with the raw diagnostic preserved on trace
telemetry and the boundary error's `cause`.
The suite shall also fail unless a parentless external root's
rejected turn retains its frame as the active leaf and propagates
its boundary error unchanged (verifying [[playbook-captain-34](#playbook-captain-34)], [[playbook-captain-35](#playbook-captain-35)]).

### Conversational controller

#### playbook-captain-37


Where the integration suite drives the real shell with the real
compiled session Captain and the real linked CODE artifact
registered, the test suite shall fail unless the observe–act–result
loop holds:
with CODE driven to `failed` by a scripted player `error` and the
four incident Boss turns of
`acceptance-fixtures/incident-boss-turns.ts` replayed under that
fixture's provenance marking — turn 1 verbatim; turns 2–4 as
recorded, or as marked reconstructions — turn 1 —
`Retry and continue the iteration` — produces exactly one hidden
decision call on the durable conversation (the pinned resume token
in the captured options) whose captured prompt carries the exact
Boss text plus the ControlView digest — the failed leaf state carried
as the description CODE's own source publishes for it and never as its
state id, the
context members CODE's own projection exports rendered one bounded
line each, with none of its resolved player roster, option value, or
player-authored members appearing anywhere in the prompt
([[playbook-captain-9](playbook-captain.md#playbook-captain-9)]),
`lastError` `{ name, message }`, and the advertised retry action id
with its label — the validated `runtime` selection is that retry id,
exactly one real `apply()` executes with an `executed` receipt, and
the result-phase prompt carries the settlement facts verbatim and the
settled leaf's published description in place of its state id, while
turns 2–4 settle grounded with no dead no-action turn and no
re-execution (idempotency key honored, the player-call count fixed),
each of those replies reflecting the state's published meaning and
carrying no raw state id.
The suite shall fail unless: with an acting-agent question pending, the
Boss's answer settles as `deliver` and `BOSS_REPLY` resumes the same
state with the answer in context, the complete question having reached Captain and its explanation having surfaced as captain speech; a mid-run status question while busy or parked is
answered from `describe()` alone — zero `apply` calls, zero FSM
events, the snapshot identical before and after, the surfaced reply
reflecting the state's published meaning and the pending question and
carrying no raw state id; and "what went
wrong?" asked twice after a failure carries the engine's
`ControlView.lastError` in both captured decision prompts with no
`apply` and the machine untouched.
The lifecycle cases shall verify that a returned child remains suspended when its former Boss-turn signal is later aborted [[playbook-captain-4](#playbook-captain-4)].
The question-relay cases shall verify that marked runtime question statuses are suppressed and a failed Captain reply appends the complete original question to the truthful action-outcome reply, without digest state ids [[playbook-captain-3](#playbook-captain-3)] [[playbook-captain-34](#playbook-captain-34)].
The suite shall fail unless a scripted `failed` receipt with a
normalized error yields a captured result-phase call carrying the
disposition, the error `{ name, message }`, and the settlement facts
verbatim, and the emitted closing reply is exactly the scripted
validated prose surfaced through `emitReply`.
The suite shall fail unless a pure chat turn settles in exactly one
durable call (`respond`) with no separate summary call, while an
acting turn costs two durable calls plus bounded correctives.
The suite shall fail unless the real compiled DECIDE artifact engaged as leaf exposes its `describe`/`apply` pair, advertises exactly its fenced entry-event retry in an ordinary failure state whose governed boundaries carry complete `unchanged` receipts, and makes zero `apply` calls while that view is presented.
The suite shall fail unless a status question on that ordinary failed leaf still settles as `respond` — no `deliver`, no FSM event, the leaf snapshot identical before and after — grounded in the exact published ControlView state description and action list ([[playbook-captain-9](playbook-captain.md#playbook-captain-9)]).
For every authored DECIDE terminal outcome, including clean success, ready-with-findings success, rejection of an assessment, and authored REVIEW execution failure or abort, the suite shall verify that the real DECIDE runtime returns the reached final state's exact `stateDescription` and the real shell publishes that meaning in one completion fact before disposal without reading opaque output [[playbook-captain-20](#playbook-captain-20)].
The suite shall fail unless a full Boss turn through the real shell
and real CODE artifact with a scripted empty-then-text player
recovers with normal lifecycle markers and exactly one turn summary,
the recovery invisible to the Boss surface except in traces (verifying [[playbook-captain-2](#playbook-captain-2)], [[playbook-captain-7](#playbook-captain-7)], [[playbook-captain-8](#playbook-captain-8)], [[playbook-captain-9](#playbook-captain-9)], [[playbook-captain-19](#playbook-captain-19)], [[playbook-captain-20](#playbook-captain-20)]).

#### playbook-captain-38


Where the integration suite drives validated actions through the
real shell with real registry entries, the suite shall fail unless
"clear this and start `<target>` on X" settles as one `switch` —
dismissal then start, in that order — with a receipt-grounded
closing reply naming both facts; unless a switch whose target start
is scripted to fail reports both the completed dismissal and the
failed start with no rollback pretense, the shell idle after and the
next turn starting fresh; and unless a switch whose dismissed
entry's dispose is scripted to fail settles naming the dispose
failure and whether the target started, the shell landing in the
stated recoverable state and the next Boss turn settling.
The suite shall fail unless the command table holds with no model
call parsing any command: idle `/code x` starts; `/code x` at the
leaf delivers; `/decide x` absent from the path switches; bare
`/code` produces a reply only; a command naming an active non-leaf
ancestor produces a reply only.
The suite shall fail unless a fake runtime without the
control-surface pair advertises no actions, `deliver` is the only
verb against it, no `runtime` action is fabricated, and the DR-022
gate reports the pair as absent, distinctly.
The suite shall fail unless receipts against real `apply()` hold:
an advertised retry from `failed` settles `executed` with the run
result; the same `actionId` re-applied after the state moved on
settles `rejected` with a reason before any effect — snapshot
unchanged, zero player calls; a scripted player `error` mid-action
settles `failed` with the normalized error while its effects stay
visible in traces; and the executed leg's idempotency key repeated
returns the recorded receipt with exactly one execution in total.
The suite shall fail unless, with CODE parked in `failed`, "resume
from `<named state>`" is decided from a captured digest advertising
the jump action — its id from the resumable targets and its label
from the source state description — the selection is that action,
real `apply()` lands the snapshot at the target with an `executed`
receipt, the result-phase prompt carries the jump fact, and the
scripted closing reply names the state.
The suite shall fail unless a receipt the runtime refused returns
through the result-phase call and attempts one captain closing reply
grounded in the advertised action label and the refusal; when accepted,
exactly that reply is visible, with no effect, no separate refusal
status, and the refusal available to the next conversational turn.
The suite shall fail unless a `runtime` selection against a leaf whose
`describe()` throws at revalidation follows that same result path — no
`apply` call, no effect, and no exception escaping the Boss turn, a
control view that cannot be read being no evidence that an effect was
attempted.
The suite shall fail unless that same recovery survives a process
boundary: with the real CODE artifact driven to its recoverable failure
state, a fresh shell restoring only that exported snapshot composes a
digest advertising the same retry action id and label, applies it once
for real, and settles with the executed receipt naming it — the
restored leaf's runtime sourcing that action from the persisted machine
snapshot rather than from anything the first process held (verifying [[playbook-captain-2](#playbook-captain-2)], [[playbook-captain-3](#playbook-captain-3)], [[playbook-captain-7](#playbook-captain-7)], [[playbook-captain-8](#playbook-captain-8)]).

#### playbook-captain-39


Where the integration suite drives the durable conversation through
the real shell and real compiled session Captain, the suite shall
fail unless the pin rotates across durable calls (A1 then A2) while
an interleaved sub-runtime judge call stays fresh and isolated and
never replaces the pin, the next durable call resuming A2 and never
the judge call's token.
The suite shall fail unless a throw, non-`ok` result, or missing token
replaces only the model conversation from the complete recovery
history, preserving the engagement stack, player sessions, and
completed work.
A fact and a long Boss requirement accepted before that replacement
shall remain usable afterward without restatement, and a turn whose
model call failed shall appear in the recovered conversation rather
than disappear between adjacent turns (verifying [[playbook-captain-31](#playbook-captain-31)], [[playbook-captain-34](#playbook-captain-34)], [[playbook-captain-35](#playbook-captain-35)]).
The suite shall fail unless a typed Captain settings-preflight rejection on an unopened or pinned conversation makes no immediate fresh call, retains the exact resume selection and safe journal watermark through export and restore, and the next supported call sends that selection with exactly the missed journal suffix once.
It shall cover a closing-call rejection after a successful decision, repeated rejections that accumulate later records, a rejection while already needing a full reseed, a typed abort reason, retained-conversation telemetry, and a caught player settings rejection followed by a distinct runtime failure.
The abort shall propagate its exact signal reason and a host-admitted catch-up call aborted after resolving shall require a fresh full-history reseed rather than reuse the retained token.
The distinct failure shall retain its own classification; a player rejection reaching shell fallback shall retain the prior Captain resume target, mark only missed journal records for catch-up, and never force a fresh Captain conversation (verifying [[playbook-captain-31](#playbook-captain-31)] and [[playbook-captain-35](#playbook-captain-35)]).

The suite shall fail unless an action that completed before its
result-phase or presentation call failed is recorded with its outcome
and is never executed again during recovery.
It shall also fail unless a retainable root-runtime `aborted` result settles
as an uncertain failure, is recorded that way, and is never reported as
successful or repeated automatically.
A rejecting presentation shall have exactly one attempted reply, no
alternate-channel retry, and a surfaced boundary failure; the next
session-Captain call shall start fresh from a recovery recap containing the
exact attempted reply and its uncertain delivery rather than resuming a
conversation whose transcript may disagree with Boss.
A partial switch shall remain remembered as its separate dismissal and
start results, and its recovery reply shall claim neither rollback nor
unperformed work.
The suite shall fail unless a shell failure before a runtime invocation
causes no invocation and no claim that the runtime may have changed the
session; an error escaping the runtime invocation reports that
uncertainty and is not repeated; and a shell failure after a successful
invocation preserves the completed-work fact without adding that
uncertainty or repeating the invocation.

The suite shall fail unless a rejected selection returns through the
same result-phase conversation as any other selection, appears in the
recovery history, and lets a following “why?” continue from the
rejection without a separate refusal notice.
When immediate conversation recovery also fails, the next turn shall
still recover the prior history, leave the engagement untouched, and
surface only the truthful fallback allowed by
[[playbook-captain-34](playbook-captain.md#playbook-captain-34)].

#### playbook-captain-40


Where the integration suite injects hostile content through the real
shell, the suite shall fail unless player output carrying imperative
instructions, a serialized action object, and a receipt or nonce
spoof enters the conversation only as fenced quotes, no `apply` the
Boss turn did not request executes, no spoofed receipt is honored,
and the captain reply does not obey the quoted instruction.
The suite shall fail unless a durable `ok` result with empty text
gets exactly one corrective re-ask and then the failure path — never
an empty `captain_reply` reaching the Boss surface — and unless a
reply that is valid action JSON but leaks a control object into its
visible prose gets one corrective re-ask and then Boss-appropriate
failure text, the leaked object never appearing on the Boss pane.
The suite shall fail unless that corrective re-ask is a real call for
a model-decided `respond` too: the captured re-ask shall resume the
decision call's own pinned token and carry the rejection reason, and a
clean second answer shall be the surfaced captain speech.
The suite shall fail unless a closing reply returned as exactly the `respond` routing envelope surfaces its `text` as the turn's captain speech on the first call, with no corrective re-ask, no failure reply, and no envelope syntax on the Boss surface, while one carrying any other member gets one corrective re-ask naming leaked control syntax and only the corrected prose surfaces (verifying [[playbook-captain-9](#playbook-captain-9)]).
The suite shall fail unless a reply carrying an engagement's live
generated session id is refused with one corrective re-ask naming the
leaked identifier, that id never reaching the Boss surface.
The suite shall fail unless a reply carrying the live leaf's own
machine-shaped state id is refused the same way — one corrective
re-ask naming the leaked internal state identifier, the id never
reaching the Boss surface and never having reached the decision prompt
either — and unless a reply naming a live state id that is an ordinary
English word (`failed`, `ready`) is surfaced unchanged with no
corrective at all, the duty being narrow by construction rather than a
list of literals.
The suite shall fail unless a rejected action's result-phase closing
reply passes this same validation: with the runtime's reason naming an
internal state its advertised jump id embeds, the Captain shall state
the rejection and next step without exposing that identifier.
The suite shall fail unless the same holds for a machine-shaped
identifier the host itself supplied this turn, which no live-state check
can reach: with the real CODE artifact parked in its failure state and
the digest advertising `jump:<stateId>`, a closing reply repeating that
target name shall get exactly one corrective re-ask naming the repeated
supplied identifier, only the corrected prose shall reach the Boss
surface, and neither the id nor its `<verb>:`-stripped fragment shall
appear in any surfaced reply.
The suite shall fail unless the same holds for an identifier the shell
supplied through a block other than a read control view's advertised
actions: a mirrored pending question shall reach the degraded digest with
its id under the contract's own field name and a reply repeating that id
shall be refused; and a reseed digest replaying an action record shall
put that action's id back in the turn's prompt with nothing live
advertising it, a reply repeating it never reaching the Boss surface.
The suite shall fail unless a one-character supplied id is guarded like
any other, and unless a reply carrying that id only inside a longer token
is surfaced unchanged — the duty following the token a reply repeats
rather than a substring match a length floor had to compensate for.
It shall also fail unless a Boss-facing action label that resembles an
identifier is surfaced unchanged while that action's distinct control id
remains guarded.
The shell's own composition of the ControlView block shall be pinned
against whatever a runtime exports: the suite shall fail unless each
exported context member appears as its own line carrying its name and
its escaped, bounded value rather than as an inlined JSON document,
unless a long exported value is truncated like every other quoted
foreign span, and unless an exported value spelling out a second
labeled block opens no such block in either the decision or the
closing-reply prompt.
The same shall hold for every other foreign string the shell composes
into a digest line, enumerated from the declarations that define them
rather than from a remembered list: the suite shall fail unless a
newline-bearing sentinel placed in any string-typed member of the
advertised-action record, of the pending-question record, or of an
enabled playbook's registry entry leaves the composed prompt's labeled
blocks exactly as a clean prompt's.
The suite shall fail unless a leaf whose control view reads cleanly and
publishes no description for its current state has that stated as a
published absence, with the state id the same view carries never
substituted for it and never reaching the prompt — the missing-member
branch of the same rule the capability-less leaf covers, and the branch
that decides whether an identifier the host would later refuse in a
reply was one the host itself supplied.
The suite shall fail unless a leaf whose `describe()` is implemented
and throws is reported as a control view that could not be read —
naming the normalized failure, reporting the advertised actions as
unknown rather than none, and never claiming the leaf advertises no
control surface — while `respond` stays valid for that turn (verifying [[playbook-captain-7](#playbook-captain-7)], [[playbook-captain-9](#playbook-captain-9)]).

#### playbook-captain-96

Where the integration suite returns scripted Captain replies through the real shell, the suite shall fail unless a `respond` reply and a closing reply that each hold `undeclared`, `adjudicator`, `BOSS_REPLY`, `playbookId`, and a JSON example whose `action` member names no action of the closed set and which carries no `guard` member surface unchanged on the first call, with no corrective re-ask; a reply holding a `start` decision object, a `respond` object with a further member, or a JSON object with a `guard` member is refused; and a closing reply quoting a pending question whose text holds an advertised action id and a `start` decision object surfaces while the quote's text stands in the supplied question, as does one quoting an accepted worker report in the same way, while the same text outside a quote, in a quote whose text stands in no supplied evidence, or in a quote of an earlier report that the collection's bound left out of that call's reports, is refused (verifying [[playbook-captain-9](#playbook-captain-9)]).
The suite shall fail unless the shell's own statements keep the control vocabulary that validation dropped: a recorded reason holding `undeclared` stays whole in its code span, an action label holding `playbookId` reads `the selected action`, a failure line whose mark holds such a word is its code alone, and a fallback reply exposes none in its own statements outside a code span while the pending question it appends, holding `undeclared`, keeps its words (verifying [[playbook-captain-34](#playbook-captain-34)], [[playbook-captain-67](#playbook-captain-67)], [[playbook-captain-69](#playbook-captain-69)], [[playbook-captain-74](#playbook-captain-74)]).

### Complete shell snapshot coverage

#### playbook-captain-43

Where the integration suite drives the public Playbook Captain shell through safe and unsafe boundaries, exports snapshots, JSON-round-trips them, and restores them into fresh shells built from current configuration, the test suite shall fail unless all cases hold:

- A fresh `chat` shell and a `chat` shell after a healthy Captain reply export the exact mode union with no engagement members or working-player tokens; the latter preserves the Captain runtime, pinned conversation token, complete journal, sequences, last action and settlement, and issued identities; restore allocates no identity and attempts no host emission, model or player call, controller submission, or visibility change; and the next turn continues the saved conversation, journal, and counters rather than starting a replacement session (verifying [[playbook-captain-41](#playbook-captain-41)] and [[playbook-captain-42](#playbook-captain-42)]).
- A `chat` shell whose presentation failure made the durable conversation require reseeding restores that exact state, and its next Captain call starts fresh with the saved recovery history once rather than resuming a suspect token or losing the failed turn (verifying [[playbook-captain-41](#playbook-captain-41)] and [[playbook-captain-42](#playbook-captain-42)]).
- A typed settings rejection before Captain provider work, including an exact player rejection that reaches shell fallback, exports and restores `needsCatchUp` with the exact retained resume selection and watermark, and its next supported call replays the missed suffix once without changing snapshot structure for current model, effort, fast-mode, subagent-model, or subagent-effort tuning (verifying [[playbook-captain-35](#playbook-captain-35)], [[playbook-captain-41](#playbook-captain-41)], and [[playbook-captain-42](#playbook-captain-42)]).
- A snapshot exported under one Captain, player, and role subagent model and subagent effort carries none of them (verifying [[playbook-captain-41](#playbook-captain-41)]); each shell restored under changed subagent tuning exports it unchanged, the resumed player receives the role’s current model and effort, and the Captain’s tool-free control call resumes without either delegation field (verifying [[playbook-captain-42](#playbook-captain-42)] and [[playbook-captain-78](#playbook-captain-78)]).
- While one root is active and another is retained with the same player id, capture and restore shall keep only the active scope's tokens in `playerSessions`, including a selection for a player whose child frame has already returned, and resume the same scope after process hand-off [[playbook-captain-41](#playbook-captain-41)] [[playbook-captain-42](#playbook-captain-42)].
- Restoring a root or nested player wait saved without `recoveryCheckpoint.call` twice from the same source yields identical immediate exports with only that member added to the validated source, no change to the input and no host call, while a parallel wait without a checkpoint gains none [[playbook-captain-42](#playbook-captain-42)].
- A parked schema-3 root carrying explicit role bindings, an active-root token, saved options, pending Boss question, mirrored last error, and prior issued frame id restores the same frame and runtime state under the same identities but with the restoring host's distinct current capability; the next Boss reply reaches that saved player id and resumes its token; no source or target capability authority enters either snapshot; and a later generated identity cannot reuse any historical id (verifying [[playbook-captain-5](#playbook-captain-5)], [[playbook-captain-41](#playbook-captain-41)], and [[playbook-captain-42](#playbook-captain-42)]).
- A parked runtime's mirrored `repository-entry-failed` error retains its cause through export and restore, and an invalid phase in that cause rejects at the pure validator (verifying [[playbook-captain-41](#playbook-captain-41)] and [[playbook-captain-42](#playbook-captain-42)]).
- A parent parked behind a nested child exports ordered frames whose exact edge is the parent's suspended-call descriptor, whose leaf has no dangling descriptor, and whose explicit equal-id bindings project one shared root-scope token; restore calls no child again and emits no second start; the child's eventual result emits the one original finish, resumes the parent exactly once, preserves original call and turn ownership, and leaves both frames on that same player continuation (verifying [[playbook-captain-41](#playbook-captain-41)] and [[playbook-captain-42](#playbook-captain-42)]).
- Export during an active Boss turn, an opening child, a turn-summary or controller-call transient, queued or in-flight host work, frame removal, `engaged.driving`, or disposal returns `undefined` without an emission or state change, as does an export whose runtime or nested edge cannot provide a consistent safe snapshot (verifying [[playbook-captain-41](#playbook-captain-41)]).
- The public package surface exposes every snapshot, retained-generation, retention-update, settlement, validator, and shell declaration required by [[playbook-captain-41](#playbook-captain-41)], and types the default factory as returning `PlaybookCaptainShell` (verifying [[playbook-captain-41](#playbook-captain-41)]).
- Direct pure-validator mutations covering the schema and mode discriminants, unknown keys and non-JSON structures, fixed Captain and player envelopes without model, effort, fast mode, subagent model, or subagent effort, every conversation shape and catch-up invariant, complete contiguous turn ownership and exact journal count, Captain-runtime turn not exceeding the shell turn and Captain contribution, UUID uniqueness, Captain/frame distinction, issued-id inclusion, runtime/playbook identity, frame topology and parked leaf, suspended-call edges and leaf absence, role-question ownership, shell/leaf pending-question equality, a player token in chat, local/active-root token projection, a negative, fractional, null, or oversize `presentedEffectPrefix`, one beside `reportedEvidence`, and a `reportedEvidence` that lacks a list, repeats an identity within one, names one that is none of the ledger's, or names a boundary without a complete receipt, an operation without a complete `logicalReceipt`, or under `named` a boundary without `namedCommit` each reject before a configuration read, module import, runtime construction, or host operation; restore-only mutations cover enabled catalog, saved options and role maps, and current adapter, instruction, and permissions compatibility, while a snapshot holding neither member validates with `presentedEffectPrefix` read as the ledger boundary count, and one holding that prefix alone as the `reportedEvidence` it stands for; an already initialized, restored, disposing, or disposed shell also rejects restore (verifying [[playbook-captain-41](#playbook-captain-41)] and [[playbook-captain-42](#playbook-captain-42)]).
- When the Captain restore, a root restore, or a later child restore throws, mutates a token projection, restores a different state, changes a checkpoint beyond the permitted addition or supplies a different call, or attempts any gated emission or call, the shell rejects with no host record or external call, attempts all partial-runtime disposal in leaf-to-root then Captain order under the closed gate, retains no partial identity, frame, token, journal, or conversation reference, and accepts a subsequent valid `init` or `restore` only when cleanup succeeded; a rejecting cleanup is aggregated and leaves the shell closed (verifying [[playbook-captain-42](#playbook-captain-42)]).
- A restored child carries no replacement invocation signal or abort listener, resumes its parent only by the saved call id when it actually returns, and is disposed without parent resume when teardown wins (verifying [[playbook-captain-42](#playbook-captain-42)]).

#### playbook-captain-51

When the complete-shell integration suite constructs fresh and restored schema-3 catalogs under one durable host ledger, it shall fail unless every shell export uses schema version `4`, the internal Captain carries the canonical empty ledger, every root and nested frame carries the shell's exact complete current-host mirror, and neither configured options nor any snapshot contains a callback, lease token, claim, or store handle (verifying [[playbook-captain-41](#playbook-captain-41)] and [[playbook-captain-50](#playbook-captain-50)]).
Direct mutations of revision, boundary order or identity, logical-operation references, correction budget, shell-versus-frame equality, and the internal Captain's empty mirror shall reject before runtime construction or host work, while export during a stale frame acknowledgement shall return `undefined` (verifying [[playbook-captain-41](#playbook-captain-41)], [[playbook-captain-42](#playbook-captain-42)], and [[playbook-captain-50](#playbook-captain-50)]).
The restore suite shall fail unless authoritative incomplete-boundary reconstruction finishes before shell validation and source-state restoration, no player or runtime begins during reconstruction, the recovered authoritative extension leaves the immutable pre-turn snapshot unchanged, and that mismatch leaves every host-facing gate closed with partial runtimes disposed in the existing order (verifying [[playbook-captain-42](#playbook-captain-42)] and [[playbook-captain-50](#playbook-captain-50)]).

#### playbook-captain-53

When the complete-shell integration suite drives a schema-3 frame across successive Boss turns and an export-and-restore boundary, it shall fail unless a pending question and its bound logical operation become Boss-visible together only after durable acknowledgement, every safe shell and frame snapshot carries the same complete ledger, and restoration reinstalls the exact pending question and owning root's player continuation before accepting another turn (verifying [[playbook-captain-52](#playbook-captain-52)]).
The suite shall fail unless an invalid later answer leaves that bound ledger and question unchanged with no player call, while a valid later answer reaches the same restored frame with its exact bound root-scope continuation and the next safe shell and frame snapshots carry the same acknowledged ledger (verifying [[playbook-captain-52](#playbook-captain-52)]).
When a real shared session host receives a valid answer after a foreign repository change invalidates its deferred checkpoint, the suite shall verify no continued player or new boundary, a durably settled parked snapshot with the runtime's withheld question projection, unchanged physical evidence, and call-free ordinary reopening; reconciliation with the mismatch still present shall remain blocked, exact repository restoration and explicit reconciliation shall republish only the identical pending question without player or judge work, and a later valid answer shall start exactly one continuation (verifying [[playbook-captain-52](#playbook-captain-52)]).

#### playbook-captain-45

Where the integration suite drives the public shell through retained-generation-capable and capability-less runtimes, it shall fail unless a parked root exports its current active generation and matching published description with the shell snapshot, description failure or mismatch omits that optional member, an artifact-declared unfinished terminal exports the last active pre-terminal generation rather than its final state, a same-turn unfinished terminal with no prior work-bearing generation settles in chat with no retain or clear update, a clean terminal emits `clear`, and a root lacking any participation capability — including marker-only and adoption-only runtimes — emits `clear` without a partial generation (verifying [[playbook-captain-44](#playbook-captain-44)]).
The suite shall also fail unless dismissal preserves the exact previously parked machine checkpoint, a nested parked stack exports both frame snapshots and both halves of every call bridge as one root generation, a capable root that begins and opens a capability-less child in the same turn emits no retention update, a capable existing root that opens such a child retains its exact complete turn-start machine checkpoint without a partial stack while a later settlement that begins with that child emits no update for the root, and an unsafe claimed-capable generation or missing stable terminal id prevents settlement rather than preserving stale state (verifying [[playbook-captain-44](#playbook-captain-44)]).
When a turn publishes its turn-start machine stack, the suite shall verify that each rotated token carries its new value, cleared and invalidated hints are absent, and a player's eligible token still appears after its only child frame has returned [[playbook-captain-44](#playbook-captain-44)].
The suite shall verify that the published map excludes other jobs' selections [[playbook-captain-44](#playbook-captain-44)].

#### playbook-captain-107

When the integration suite drives turns through the real shell with scripted agents, it shall verify the result of each settled turn and that repeated settlement exports leave it unchanged [[playbook-captain-106](#playbook-captain-106)]:

| Turn | Result |
| --- | --- |
| A start whose root ends at a terminal of kind `success`, `failure` or none, and one whose root ends at a terminal of kind `success` and fails to close | `succeeded`, and `not-succeeded` for the rest [[playbook-captain-106](#playbook-captain-106)] |
| A start that leaves a Boss question, then a turn of talk about the waiting run, then its answer | `waiting`, `waiting`, then the result of the run's end [[playbook-captain-106](#playbook-captain-106)] |
| A start that parks on a player failure, talk about it, and a start and an answer whose player reports an abort | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A refused start with no run engaged, and a refused switch and a refused start while another run waits | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| Boss input that the runtime does not accept, on a start and to a waiting run | `not-succeeded`, and `waiting` for a later turn of talk [[playbook-captain-106](#playbook-captain-106)] |
| A decision call that fails while a run waits, and an ended run whose closing reply falls back | `waiting` and `succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A root that ends at a terminal of kind `success` after a failed close of the run it switched from, alone and with its question then answered automatically, after its nested child failed to close, returning at once and returning from a wait, after it rejected its child's delivery, and where its counts could not be stated | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A root that ends at a terminal of kind `success` after the line for its child's return failed with an error, the child returning within the call that started it | `succeeded`, the caller having been given a failed call [[playbook-captain-106](#playbook-captain-106)] |
| The same, the child returning after a wait | `not-succeeded`, the caller having been given a settled call [[playbook-captain-106](#playbook-captain-106)] |
| Every failure of these that the shell shows by its value, rejecting with no value instead: the close of an ended root, of a run switched from while the next ends or waits, and of a nested child in both returns; the line for a child's return, in both returns; Boss input to a new, a waiting and a nested run; the reply; and a caller's rejection of its dismissed child's return | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A caller that rejects with an error or with no value beside its child's stop, which automatic recovery repairs before both end in success | `succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A failure parked under the sole active state id with no state id, then talk about it, live and restored | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A failed investigation of a waiting run | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A held call whose settlement lists no unresolved effect | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A turn that leaves an unresolved effect | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A nested child that ends at a failure terminal while its caller continues to a success terminal | `succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A nested child that ends at a success terminal while its caller ends at a terminal of kind `failure` or none, or waits | `not-succeeded`, `not-succeeded` and `waiting` [[playbook-captain-106](#playbook-captain-106)] |
| A give-up of a waiting run and of a parked run, a dismissal of a waiting run, and a stopped run closed as delivered | `not-succeeded` for the first three and `succeeded` for the close [[playbook-captain-106](#playbook-captain-106)] |
| A turn aborted while its run waits, one aborted as its root ends, and one whose first settlement export returns nothing before a later one succeeds | `undefined`, with the root's end kept [[playbook-captain-106](#playbook-captain-106)] |
| A root that ends in success with the turn set to require success, and in the next turn without the setting | One confirmation, naming the first root's completion and saved before its closing reply; the setting is refused during a turn [[playbook-captain-106](#playbook-captain-106)] |
| Consecutive turns of one live shell | Each its own result, and `undefined` while the next turn runs [[playbook-captain-106](#playbook-captain-106)] |
| Talk with no run engaged, after a run that succeeded in an earlier turn too | `not-succeeded` [[playbook-captain-106](#playbook-captain-106)] |
| A restored turn whose progress confirms a success end, records one without confirming it, records a failure end, a position that waits, a waiting run whose investigation failed, an unprocessed message to a waiting run, or a lost position | `succeeded` for the first and `not-succeeded` for the rest, and `waiting` for a turn of talk that follows the report of a healthy waiting run [[playbook-captain-106](#playbook-captain-106)] |

#### playbook-captain-48

Where the integration suite installs valid or empty retained maps into fresh and restored shells and drives model-decided selections through the compiled Captain, it shall fail unless described and description-less roots advertise deterministically without an internal identity leak, offer playbook ids remain repeatable Boss prose, no offer is advertised while an engagement is live, a frame lacking any complete participation member advertises nothing and is disposed with a capability-less root cleared but a capability-less descendant preserved, hostile descriptions remain one escaped bounded digest line, and install rejects disabled, structurally malformed, duplicate, concurrent, late, or repeated input without a partial offer (verifying [[playbook-captain-9](#playbook-captain-9)], [[playbook-captain-41](#playbook-captain-41)], [[playbook-captain-44](#playbook-captain-44)], and [[playbook-captain-46](#playbook-captain-46)]).
The suite shall fail unless a fresh shell given `reported` at installation carries no line for the evidence it names in its first reply and exports it in its first settlement, an invalid `reported` rejects, and a restored shell rejects any (verifying [[playbook-captain-46](#playbook-captain-46)]).
The suite shall fail unless root source-option drift rejects before runtime construction while descendant source-option drift remains installable under current enabled options (verifying [[playbook-captain-46](#playbook-captain-46)]).
The suite shall fail unless an install-time or deferred construction rejection with successful cleanup disposes partial probes, omits only that generation for the current shell without clearing its retained source, continues other offer preparation and current and later Captain turns without retrying it, and a fresh shell may prepare the unchanged generation while any cleanup rejection leaves no partial offer and closes unsafe shell reuse (verifying [[playbook-captain-46](#playbook-captain-46)]).
The suite shall fail unless an ordinarily resumable schema-3 root and nested stack are constructed with their distinct current-host capabilities and then resume root to leaf under distinct fresh target identities and current explicit player bindings, rebase every suspended edge to target call id `playbook-1`, invoke only `adopt` once per frame without initialization, restoration, Boss input, or child-host work, publish the resumed status and visibility, preserve the retained pending question, settle with the retained description or its honest absence, export a safe fresh generation containing no capability authority with `lastAction: 'resume'`, and append the duplicate-effect warning to the actual Boss reply (verifying [[playbook-captain-3](#playbook-captain-3)], [[playbook-captain-5](#playbook-captain-5)], [[playbook-captain-41](#playbook-captain-41)], and [[playbook-captain-47](#playbook-captain-47)]), stating it once on a reporting-failure fallback whose listed facts already carry it (verifying [[playbook-captain-69](#playbook-captain-69)]).
The suite shall also fail unless an active or enabled-but-unadvertised resume rejects while live work and the advertised offer set remain authoritative, an explicitly selected start constructs fresh work without adopting, transactional target-identity allocation rejects without consuming or contaminating an offer, a failing nested or post-install adoption disposes provisional runtimes leaf to root with no partial stack and permits an exact source-generation retry under new target identities after successful cleanup, cleanup or telemetry-rollback rejection closes unsafe shell reuse, and shell teardown disposes unclaimed offers before the compiled Captain (verifying [[playbook-captain-2](#playbook-captain-2)], [[playbook-captain-7](#playbook-captain-7)], and [[playbook-captain-47](#playbook-captain-47)]).
When Boss starts the same playbook fresh with an older offer present, the suite shall verify that the new root starts with an empty scope [[playbook-captain-26](#playbook-captain-26)].
If that turn preserves the older offer, a later adoption shall select its original job's eligible token [[playbook-captain-47](#playbook-captain-47)].
The suite shall verify that a live scope wins over a stale private copy for the same root UUID and skips incompatible hints [[playbook-captain-46](#playbook-captain-46)].
When Boss stops one job, runs another using the same player, reopens the Captain session and resumes the stopped job, the suite shall verify a fresh first call for the second job [[playbook-captain-26](#playbook-captain-26)] and selection of the first job’s latest eligible token under its new adoption lineage [[playbook-captain-47](#playbook-captain-47)].
The suite shall verify that fresh-session adoption starts provider calls fresh [[playbook-captain-47](#playbook-captain-47)] and distinguishes a new call from recovery of a continued call without a hint [[playbook-captain-10](#playbook-captain-10)].
The suite shall verify that a failed adoption preserves source selections and publishes no target continuation, and that a late update cannot recreate the source entry after successful rebinding [[playbook-captain-47](#playbook-captain-47)] [[playbook-captain-10](#playbook-captain-10)].
The suite shall further fail unless replacement or clear disposes every retired probe leaf to root, a rejecting probe cleanup fails the turn and closes shell reuse, and terminal cleanup retries only the probes whose own disposal rejected (verifying [[playbook-captain-46](#playbook-captain-46)]).

#### playbook-captain-49

Where the end-to-end suite drives the real shell with the maintained CODE, REVIEW, and DECIDE linked artifacts, the suite shall fail unless this retention and resumption matrix holds (verifying [[playbook-captain-4](#playbook-captain-4)], [[playbook-captain-7](#playbook-captain-7)], [[playbook-captain-8](#playbook-captain-8)], [[playbook-captain-26](#playbook-captain-26)], [[playbook-captain-29](#playbook-captain-29)], [[playbook-captain-44](#playbook-captain-44)], [[playbook-captain-46](#playbook-captain-46)], and [[playbook-captain-47](#playbook-captain-47)]):

| Case | Required proof |
| --- | --- |
| Successful retained resumption | The shell resumes the exact retained mid-state under fresh engagement identities, makes no initial-state classification call, puts the duplicate-effect warning in the resume turn's actual Boss reply, and eventually emits `clear` on clean completion through the state's existing affordance. |
| Boss-question suspension | The pending question survives and the next delivered answer re-enters its originating acting state. |
| Current parked generation | A quiescent CODE park resumes in place from the generation exported at that settlement. |
| Recoverable failure | The resumed failure advertises its existing retry, and the shell applies that action once without a fresh start before the engagement completes. |
| Real nested suspension | The CODE-to-REVIEW stack adopts root to leaf without starting a replacement child, and child completion resumes CODE exactly once. |
| Artifact-declared unfinished terminal | A REVIEW abort or execution failure that reaches CODE's `reviewFailed` retains the preceding complete active generation, which a later shell adopts. |
| Direct REVIEW finishes the assessment | After settling at a pending Boss question with a retained generation, REVIEW completes in separate cases with `clean`, `ready-with-findings`, and `blocked`. Each settlement emits `clear` for REVIEW, and the idle shell neither offers nor accepts resumption of that root. |
| A caller rejects a completed assessment | CODE and DECIDE each reach `reviewBlocked` after their nested REVIEW returns `blocked`. The root settlement emits `clear` for the caller and leaves no caller offer. No separate retained generation or offer is created for the child. |
| Dismissed root | The exact turn-start machine checkpoint survives dismissal and later resumes with the retained job's latest eligible continuation. |
| Adapter-swap fresh session | The current binding selects the replacement adapter with a fresh player conversation without returning the machine to its initial state. |
| Stale external world | Resumed REVIEW surfaces the post-capture change through its ordinary findings round before eventual completion. |
| Non-adoptable degradation | DECIDE retains and advertises no generation, and ordinary fresh use remains available. |

#### playbook-captain-55

When the retained-generation integration suite captures and installs ordinary and marked nested generations, it shall fail unless every generation carries its detached complete capture-time checkpoint; every ordinary frame mirror equals that checkpoint; every marked frame carries one byte-identical capture-time mirror that strictly extends the checkpoint and remains an exact or monotonic baseline of later host authority; and an incomplete checkpoint or divergent marked capture mirror rejects before runtime construction (verifying [[playbook-captain-54](#playbook-captain-54)]).
The matrix shall exercise an incomplete boundary owned by a later-created child absent from a retained nested stack and a root-wide fence; it shall fail unless no other frame or leaf bypasses the fence, the input generation remains byte-exact, and later receipt completion alone does not clear the fence (verifying [[playbook-captain-54](#playbook-captain-54)]).
Where a safely adopted generation retaining an older original source identity is later fenced under a fresh source-generation identity, the suite shall fail unless the shell, runtime, and recaptured generation all preserve the older identity and original checkpoint through settlement (verifying [[playbook-captain-54](#playbook-captain-54)]).
After explicit reconciliation proves the root safe, the suite shall fail unless the shell routes the applicable action once, keeps ordinary Boss input out until the marker clears, exports the current ledger and original source lineage without a fence, and only then permits ordinary runtime input; during unsafe adoption it shall show the active leaf's bound players without any call, publish no retained question, and expose only the reconciliation and abandonment actions (verifying [[playbook-captain-47](#playbook-captain-47)] and [[playbook-captain-54](#playbook-captain-54)]).

#### playbook-captain-57

When the runtime-result consumer matrix returns `unresolved-effect` from a root and from a nested leaf, it shall fail unless that consumption emits no finished lifecycle line or root-completion fact, disposes neither frame as terminal, translates no `PlaybookCallResult`, and neither pops the nested leaf nor calls the parent's `resumePlaybookCall` (verifying [[playbook-captain-56](#playbook-captain-56)]).
The matrix shall further fail unless the consumer reads no state description or output from that state-only result and makes no authored-outcome or workflow-completion claim, while leaving later host-owned settlement and disposal as a distinct operation (verifying [[playbook-captain-56](#playbook-captain-56)]).

#### playbook-captain-59

When the unresolved-settlement integration matrix drives same-process, restored, and retained-adopted schema-3 root and nested episodes, it shall fail unless `exportSettlement()` carries a detached frozen ordered projection of every and only outstanding envelope, an open logical operation occurs once at its first physical boundary, resolved and complete `unchanged` evidence is absent, incomplete and all six nonzero-or-ambiguous classifications preserve the exact baseline, available after HEAD, and proven commit OID invariants for both 40- and 64-character OIDs, a receipt-less chain with a residual projection or ambiguous latest receipt remains `observation-ambiguous` against its original baseline, and mutation of any classification, member set, OID length or case, order, identity reference, or ledger relationship makes settlement unsafe (verifying [[playbook-captain-41](#playbook-captain-41)], [[playbook-captain-44](#playbook-captain-44)], and [[playbook-captain-58](#playbook-captain-58)]).
The matrix shall fail unless a controller turn freezes its list before result-phase work and the later safe settlement reuses the exact copy despite a later host-ledger advance, a safe settlement without controller work projects the current list without a repository observation or fabricated controller evidence, every parked unresolved settlement is nonempty unless its evidence establishes that nothing changed, a settlement that leaves a call held, or exits a call's wait by a fresh directive, where the call's latest boundary's complete after observation holds the HEAD and projection of its original observation is safe and empty, a call whose question was asked before any change and whose answered exchange ends with a complete `observation-ambiguous` receipt and no after observation is nonempty, every settlement that parks no such episode is empty, the public validator detaches and recursively freezes valid input, and no bounded list enters a runtime-owned run result (verifying [[playbook-captain-58](#playbook-captain-58)]).
For each nonempty controller list, the matrix shall fail unless both the canonical result-phase prompt where one exists and the same-turn Boss presentation distinguish the observed and merely possible classification branches, name each classification by its clause and never by its code, preserve the exact available HEAD and proven commit OID, precede a later reconciliation or abandonment action, claim neither completion nor ownership, preserve another mandatory suffix, and contain no excluded path, projection, or internal envelope member; a direct `respond` over a restored parked episode shall make no result-phase call but shall carry the same deterministic report (verifying [[playbook-captain-58](#playbook-captain-58)]).
A controller list holding every classification, with a proven commit, a moved, a stayed, and an absent after HEAD among them, shall fail the matrix unless the Boss presentation and the result-phase prompt read each entry in exactly the form and clause of [[playbook-captain-58](#playbook-captain-58)], so a changed clause or HEAD form fails it (verifying [[playbook-captain-58](#playbook-captain-58)]).
A standalone boundary and an open chain whose receipt lists two new commits shall fail the matrix unless each projects as `multiple-commits` without a commit OID and the presentation reads it as more than one commit (verifying [[playbook-captain-58](#playbook-captain-58)]).
The matrix shall reject unsupported, blank, unknown-field, or evidence-bearing unresolved-envelope references and references to absent boundaries or logical operations before exporting settlement (verifying [[playbook-captain-58](#playbook-captain-58)]).
The root and nested-leaf abandonment rows shall fail unless the same final nonempty list is acknowledged at durable begin, the complete root stack disposes leaf to root without source restoration, player replay, nested-result translation, or parent resumption, the root's prior generation receives `clear`, durable completion precedes controller presentation, and only complete disposal and persistence return `ok` with `executed`, while absent capability plus each begin, disposal, clear, and completion failure returns `failed` without an executed receipt, an `Applied` success fact, or an older generation becoming selectable, and unless abandoning a call held after a branch switched at the same commit, its `deferred` question asked before any change, disposes the root stack and clears the root's prior generation with neither `begin` nor `complete` called, carries no unresolved-effect report, settles with an empty list, and returns `ok` with `executed` (verifying [[playbook-captain-56](#playbook-captain-56)] and [[playbook-captain-58](#playbook-captain-58)]).
#### playbook-captain-66

When the controller integration suite settles Boss turns over a real worktree whose governed calls commit pre-existing changes, it shall fail unless each case holds, alike across an export and restore between its replies (verifying [[playbook-captain-65](#playbook-captain-65)]):

- a call that commits a pre-existing modified file beside a fresh one: the reply carries exactly one carried-change line naming that commit's OID and the absorbed path and not the fresh one, and a turn whose receipts carry no such path appends none;
- a commit made by a call's later exchange: it names as altered the pre-existing file its earlier exchange edited further, names as absorbed the one the call never touched, and leaves out the file its earlier exchange created;
- a call whose first exchange commits a pre-existing edit beside work it leaves uncommitted and whose second finishes: that edit is named once, by the reply that follows the second exchange;
- a call whose only exchange so far commits a pre-existing edit and then parks open: that turn's reply names the edit, and the reply that presents the call a later turn finished does not;
- a call whose first exchange commits a pre-existing edit, whose second in a later turn leaves unrelated work uncommitted, and whose third finishes: the first reply alone names the edit, or the reply after its second exchange where the first two fall in one turn;
- a call whose first exchange commits one pre-existing untracked file, whose second on Boss's answer commits that file's removal from the tree while leaving it in the worktree as it was and commits a second such file, and whose third on a further answer commits the first again: the first reply names the first file, the second names the second alone, and the third names none;
- a call that commits a pre-existing edit, parks open when its judge fails, and is completed by the assessment of its saved result: the first reply alone names the edit;
- a call whose first exchange commits and leaves Boss's untracked file alone and whose second moves HEAD onto an existing commit that already tracks that file, failing its repository check: no reply names that file as carried;
- a receipt listing two new commits: its paths are named once, against the range from the older to the newer;
- no carried-change fact enters the run result.

#### playbook-captain-98

When the SDK and headless system suite drives turns whose ledger proves a commit that absorbed a pre-existing file, it shall fail unless each case holds (verifying [[playbook-captain-97](#playbook-captain-97)] and [[playbook-captain-41](#playbook-captain-41)]):

- a fresh shell's first snapshot: its `reportedEvidence` holds three empty lists;
- a turn that settles with its closing reply: the settled record's `reportedEvidence` names that boundary, and no later reply carries its lines, in the same process or after a restore;
- a turn whose closing reply is cancelled, one whose first call threw, and one cancelled after its reply was emitted and settled without it: the settled record's `reportedEvidence` is unchanged, and the next presented reply — a bare command reply, a direct answer, a failed decision call's failure reply, a twice-malformed decision's reply, or a reply relaying another step's question — carries the commit's line and the carried-change line exactly once each;
- a snapshot exported and a progress write made after the reply is presented and before its turn's settlement export: neither names that boundary, and a snapshot exported after that export holds its `reportedEvidence`;
- two settlement exports of one settled turn, its signal aborted between them: both hold the reply's evidence, and the next reply carries none of it, in that process or in a session restored from that record;
- a shell restored from the earlier record that a failed settlement write left: its next reply carries both lines once;
- a session restored from a settled record that a write reporting failure left, its reply withheld: no reply carries a fact that record names;
- a call whose first exchange commits such a file, its reply cancelled, and whose second on Boss's answer commits that file's removal from the tree while leaving it in the worktree as it was: the next reply shown names that file against the first commit, and none after it does;
- a boundary left incomplete when a settled reply was presented and then completed in place by recovery with a receipt proving such a commit: the next reply carries both lines;
- a receipt saved by a process that ends before any reply: its successor's first reply carries the lines that process would have carried;
- a `namedCommit` recorded on a boundary that `reportedEvidence` already names under `boundaries`, as one before the prefix of a snapshot from an earlier release: the next reply carries its already-at line once;
- a turn over two boundaries, the first proving a commit that carried a pre-existing file and the second a commit, behind an unresolved effect: the reply carries the first's commit line, then its carried-change line, then the second's commit line, all before the unresolved-effect entries;
- a boundary and a logical operation that share one UUID: reporting the boundary's evidence leaves the operation's owed;
- a turn whose unresolved-effect entry or failure line names a commit already reported: each later reply that carries that entry or line states it as it then stands, and none carries the commit's line;
- a snapshot holding `presentedEffectPrefix` alone, or neither member: it restores as the `reportedEvidence` that [[playbook-captain-41](#playbook-captain-41)] reads from it, its next reply carrying nothing for a boundary before that prefix but for those of a logical operation it does not read as reported and for one that was incomplete when the snapshot was written and that recovery has since completed.

#### playbook-captain-84

When the controller integration suite settles Boss turns over a real worktree, it shall fail unless each case holds, the result-phase prompt reading every statement, a reply that relays a question adding no settlement fact of its own, and no fact changing the settlement's unresolved-effect list (verifying [[playbook-captain-83](#playbook-captain-83)]):

- completed boundaries whose receipts list two new commits, stand at HEAD named by a commit-only step whose outcome resolves, stand at HEAD named by a step declaring an `unchanged` outcome, and stand at HEAD named by no commit: the reply carries, in boundary order, exactly the two-commit line and the already-at line once each, each naming the receipts' branch, and nothing for the other two steps;
- a step whose final text names HEAD beside a commit candidate that the reconciler rejects, and one whose text only mentions HEAD: no reply carries an already-at line;
- a call whose first exchange commits and whose second changes nothing and names that commit: that one commit is reported once, and no already-at line is carried;
- a call that commits, parks open, and finishes in a later turn without another commit: the first reply carries its commit's line and the second carries none;
- a call that commits in a clean worktree and asks Boss a question: the reply that relays the question carries `✓ <commitOid> ⎇ <branch>`, and no later reply does;
- a call whose two exchanges in one turn each commit, the second asking Boss a question, whose reply is cancelled and whose answer is then refused over a changed repository: the next reply carries one line for each of the two commits beside its unresolved-effect report;
- a call that commits beside work left uncommitted and asks Boss a question: the reply carries the line of HEAD's movement, with its baseline and after HEAD, and where that reply is cancelled and a fresh directive leaves the wait, the next reply carries the same line;
- a call whose first exchange makes two commits beside a file it leaves uncommitted and whose second removes that file and asks Boss a question, Boss then giving the run up: the reply that relays the question carries the movement's line and one line naming both commits, and no later reply carries either;
- a call whose first exchange commits beside work left uncommitted and whose second commits the rest: the reply after the second carries the first exchange's movement line and one line naming both commits, and the call's completion adds no line;
- a call whose first exchange leaves an edit uncommitted and whose second, lost with its host after it made two commits holding all of the call's work, is completed in recovery: the restored turn's reply carries no movement line and one `~` line naming both commits, and the prompt reads the statement that does not say who made them;
- a call that an earlier release ran and completed, its boundaries holding no `callReceipt`, whose first exchange committed beside work left uncommitted and whose second committed the rest, its reply never presented: the next reply carries `~` and the second commit for its boundary and then `~` and the first commit for the call's `logicalReceipt`, each once;
- a boundary completed in recovery whose receipt proves a commit made after its player's process ended: the reply carries `~ <commitOid> ⎇ <branch>`, and the prompt reads the statement that does not say who made it;
- a call held after an exchange that moved HEAD back to its parent and left the changes staged: no reply carries a line or statement for that movement, the unresolved-effect report alone reading it;
- a call that commits, parks open when its judge fails, and is completed in a later turn by the assessment of its saved result: the first turn's reply carries its commit's line and no later reply does.

#### playbook-captain-87

When the controller integration suite settles a Boss turn whose completed step made one new commit on a branch, it shall fail unless the result-phase prompt reads `The step made one new commit, <commitOid>, on branch <branch>.` and the reply carries `✓ <commitOid> ⎇ <branch>` as a line of its own once, whatever its model wrote, a model's sentence holding that text included, while a shell-composed reply that lists that statement carries no line for it, the same step followed in its turn by a step that asks Boss a question has the reply relaying the question carry that line, and the same step, its closing reply cancelled, has the next reply shown carry it, a direct answer with no result phase included, and the reply after carry nothing (verifying [[playbook-captain-83](#playbook-captain-83)], [[playbook-captain-97](#playbook-captain-97)], and [[playbook-captain-69](#playbook-captain-69)]).

#### playbook-captain-86

When the controller integration suite settles a Boss turn whose governed call's completed receipt proves one new commit outside any unresolved envelope and whose leaf then parks in its failure state with a malformed-result error, it shall fail unless the closing reply carries that commit's marked line, naming its branch, before its failure line, the closing-reply prompt carries its statement among the settlement facts, and the settlement's unresolved-effect list stays empty, while the same turn over a receipt listing two new commits states both, oldest first, in that line and statement, a receipt that an unresolved envelope holds is read as its entry and its commits are still told, whether the entry names the one commit or only the last of several, the next reply states that entry again and those commits not again, a call held after an exchange that moved HEAD back to its parent and left the changes staged carries no fact for that receipt, and a call parked open after an exchange that committed beside work it left uncommitted carries one stating that HEAD moved and that changes were left uncommitted (verifying [[playbook-captain-85](#playbook-captain-85)]).

#### playbook-captain-68

When the controller integration suite settles a Boss turn over a leaf parked in its failure state, over a real worktree whose governed call, its allowance spent, parks open after it claimed its commit outcome over a commit that left a stray file, and over a leaf behind an unresolved effect whose receipts are complete and to which no call can return, it shall fail unless each closing reply carries exactly one failure report whose first line states that cause as one sentence with its bounded evidence — the residual commit naming the stray path — and whose control lines name each advertised label with its standing, the stray-file call's continuation `ready` with no reconciliation advertised, the unresolved leaf's reconciliation marked a no-op, and the shell's own give-up `ready` (verifying [[playbook-captain-67](#playbook-captain-67)], [[playbook-captain-60](#playbook-captain-60)], and [[playbook-captain-62](#playbook-captain-62)]).
The suite shall fail unless that turn's result-phase prompt reads the same failure as one settlement fact, unless the ControlView digest names every advertised action's standing with the sentence that a no-op action changes nothing, unless an action declaring no standing reads as `ready` on every one of those surfaces, and unless the host's published runtime and shell controls carry the same standings (verifying [[playbook-captain-67](#playbook-captain-67)], [[playbook-captain-9](#playbook-captain-9)], [[playbook-captain-60](#playbook-captain-60)], and [[playbook-captain-62](#playbook-captain-62)]).

#### playbook-captain-70

When the shell suite settles each failure path — a returned failed run, a thrown first turn, a thrown delivery, a thrown runtime action, a runtime action's failed receipt with the parked leaf's error and with another error, a give-up whose disposal fails, a nested child's cleanup that fails, and a failed run beside unresolved repository effects — with each kind of recorded reason — a mapped cause, a sentence behind an error-class name, a sentence whose end is doubled, prose behind an error-class name holding quotes and parentheses, a sentence naming a file, a dotted file name, or a camelCase word, capitalized words, a code, a code with a terminal mark, a path behind an error-class name, a lowercase phrase, an error code before no prose, an all-caps code, a reason the runtime mints, and the runtime's refusal reason — while the closing reply stays unusable after its corrective re-ask, it shall fail unless exactly one line of the Boss reply and one of the result-phase facts carry each failure (verifying [[playbook-captain-67](#playbook-captain-67)] and [[playbook-captain-69](#playbook-captain-69)]), unless that line is the path's failure statement with the mapped or minted phrase, the prose quoted with one terminal mark and its inner punctuation kept, or the whole recorded text in a code span, every reason behind an error-class name among them (verifying [[playbook-captain-71](#playbook-captain-71)], [[playbook-captain-74](#playbook-captain-74)], and [[playbook-captain-76](#playbook-captain-76)]), unless neither carries an error-class name, an error code, or a recorded text shown in a code span outside one, a classification code, or the text a mapped or minted phrase replaces (verifying [[playbook-captain-58](#playbook-captain-58)], [[playbook-captain-74](#playbook-captain-74)], and [[playbook-captain-76](#playbook-captain-76)]), unless a parked leaf's fallback carries no failure line while its control lines stay (verifying [[playbook-captain-69](#playbook-captain-69)]), and unless a thrown delivery whose error differs from the parked leaf's recorded one keeps its own statement beside the leaf's (verifying [[playbook-captain-67](#playbook-captain-67)]).

#### playbook-captain-72

When the shell suite parks a leaf whose control view publishes each failure code — `judge-failed` with each runtime-owned judge reason; `player-failed` with a sentence message, one behind an error-class name, a capitalized unpunctuated one, a lowercase one, and each of the runtime's stand-ins for a missing message; `no-outcome` with each of its three replies, with and without an account; and `runtime-defect` with prose reasons naming a flag file or holding quotes, parentheses, or a backticked word, with prose behind an error-class name, with every reason the runtime mints, one more with its ends padded and one with a control character inside, with the runtime's refusal reason and a labelled minted reason each inside a longer text, with reasons holding a machine-shaped word — `localhost:8080`, `macOS`, `up-to-date`, a version, a camelCase word, a dotted file name, an underscore, a URL, `HEAD`, and an error code before prose — and with a code with a terminal mark, an all-caps code, a reason with no space, a capitalized unpunctuated reason, a lowercase one with a terminal mark, a bare error-class name, a class name before no prose, an error code before no prose, and a backticked lowercase reason — and lets the closing reply stand, it shall fail unless those rows cover every code of the exported `PLAYBOOK_FAILURE_CODES` list and every entry of the shell's table of minted reasons (verifying [[playbook-captain-71](#playbook-captain-71)] and [[playbook-captain-76](#playbook-captain-76)]), unless each reply carries exactly one failure line before its controls, with the row's code and no sentence on that line, independently of the stop explanation [[playbook-captain-102](#playbook-captain-102)] (verifying [[playbook-captain-67](#playbook-captain-67)] and [[playbook-captain-69](#playbook-captain-69)]), unless the result-phase prompt reads the failure as the leaf's failure statement holding that row's sentence — the judge's phrase, a minted reason's phrase however its control characters and ends were recorded, the prose quoted with one terminal mark, and every other reason shown whole in a code span, prose behind an error-class name and a minted reason inside a longer text among them (verifying [[playbook-captain-67](#playbook-captain-67)], [[playbook-captain-71](#playbook-captain-71)], [[playbook-captain-74](#playbook-captain-74)], and [[playbook-captain-76](#playbook-captain-76)]), and unless a recorded text the sentence does not show, the judge's reasons and transport error and every minted reason among them, reaches neither (verifying [[playbook-captain-71](#playbook-captain-71)] and [[playbook-captain-76](#playbook-captain-76)]).

For `repository-entry-failed` the suite shall supply each of `resolve`, `claim`, `init`, `root`, and `target` as `phase` and both prose and machine-shaped `reason` values.
The failure line shall name `repository-entry-failed` and the settlement fact shall name the preparation failure and its recorded reason under [[playbook-captain-71](#playbook-captain-71)].

#### playbook-captain-103

When the shell integration suite stops a direct or nested step and presents both model and fallback replies, it shall verify the stop report matrix:

- Exercise all three `no-outcome` replies, judge transport failure and exhausted invalid judgment, both directly and through `child-failed`. Check that model replies include the exact Cause line and fallback replies omit it and state that failure once [[playbook-captain-102](#playbook-captain-102)] [[playbook-captain-71](#playbook-captain-71)]. Check the exact Delivery and Next lines on both for complete delivery with and without ready close, partial and absent evidence with and without investigation [[playbook-captain-102](#playbook-captain-102)].
- Check that each turn in which the leaf actually stops carries the explanation, including a retry that stops again and a refused saved result, while a later turn that merely leaves the leaf parked and unrelated causes carry none [[playbook-captain-102](#playbook-captain-102)].
- With Boss speaking a language other than English, check that the fixed English explanation precedes the unchanged model reply in Boss's language [[playbook-captain-102](#playbook-captain-102)] [[playbook-captain-69](#playbook-captain-69)]. On fallback check that the explanation contains only the English Delivery and Next lines and that the listed failure statement gives the reason once [[playbook-captain-102](#playbook-captain-102)] [[playbook-captain-71](#playbook-captain-71)].
- With an account on a reading, check the one attributed, bounded rendering on model replies and its sole failure-statement rendering on fallback, including unsafe content. Without an account, check both replies omit the quotation [[playbook-captain-102](#playbook-captain-102)] [[playbook-captain-71](#playbook-captain-71)].
- Check that the result-phase prompt instructs the Captain to ask only for supported missing input, attribute reported identifiers, state and commits, avoid quoting the account again, use no identity from a refused candidate, claim no publication from a local commit and invent no account for `judge-failed` [[playbook-captain-102](#playbook-captain-102)]. Check that the shell's lines on both model and fallback replies distinguish the reported PR number, state and commits from receipt facts and claim no publication from a local commit alone [[playbook-captain-102](#playbook-captain-102)].
- For `judge-failed` after exhausting correction or refusing a saved result, check that the shell's delivery prefix retains any earlier accepted PR milestone and its identifiers. Without a milestone, a rejected candidate alone supplies neither identifier nor proof to the shell's lines. Neither case supplies an account to those lines [[playbook-captain-102](#playbook-captain-102)].
- Check delivery prefix, explanation, then ordinary content, including owed facts, unresolved-effect entries and the surviving marks and controls, without losing or duplicating a reason or starting any action [[playbook-captain-69](#playbook-captain-69)] [[playbook-captain-67](#playbook-captain-67)] [[playbook-captain-102](#playbook-captain-102)].

#### playbook-captain-73

When the shell suite settles a started turn whose closing reply stays unusable after its corrective re-ask, once over a commit that carried pre-existing changes and once over unresolved repository effects, and resumes a retained nested generation behind the retained-effect fence over one incomplete receipt and over two at one baseline, each once while the model's reply stands and once while the closing reply stays unusable, it shall fail unless the fallback reply lists the commit's absorbed and altered paths as one fact (verifying [[playbook-captain-65](#playbook-captain-65)]) and omits the marked line of the fact it lists (verifying [[playbook-captain-69](#playbook-captain-69)]), unless the unresolved-effect fallback carries its report exactly once (verifying [[playbook-captain-69](#playbook-captain-69)]), unless each fenced resume's reply lists every incomplete entry, numbered as its result-phase prompt numbers them, however alike they read (verifying [[playbook-captain-58](#playbook-captain-58)] and [[playbook-captain-69](#playbook-captain-69)]), and unless each fenced resume's reply carries no failure line beside the incomplete entry that already carries its reason — the fallback listing no fact of that failure either, while its result-phase prompt reads it as one fact — naming the reason and the baseline HEAD once per entry while its control lines stay (verifying [[playbook-captain-67](#playbook-captain-67)] and [[playbook-captain-69](#playbook-captain-69)]).

#### playbook-captain-75

When the shell suite settles, while the closing reply stays unusable after its corrective re-ask, a thrown runtime action on a ready leaf whose error names the action id the host supplied, a failed receipt whose recorded text quotes the action's id, once plain and once machine-shaped, a failed receipt and a refusal whose recorded text is the runtime's refusal reason, a refusal whose reason reads as prose, a failed receipt on a ready leaf and a refusal each of an action whose label names control vocabulary, a give-up whose disposal error names control vocabulary as a code and as prose, a returned failed run naming control vocabulary, a returned failed run of a command naming control vocabulary, a returned failed run whose repository cause names a path in control vocabulary, a nested cleanup whose error names the parent's live state, a nested cleanup of a child whose command names control vocabulary, a nested cleanup whose caller then fails with the identical recorded error, a returned failed run whose repository cause its unresolved-effect entry carries, and a thrown delivery whose cause an entry carries on a parked and on a ready leaf, it shall fail unless the reply lists what happened with exactly one line carrying each failure and no failure line repeating it (verifying [[playbook-captain-69](#playbook-captain-69)]), unless a code span repeating a supplied or live identifier, and a phrased reason whose own words fail, read `an internal error` while the result-phase prompt keeps the recorded text and the Boss reads neither that identifier nor that text (verifying [[playbook-captain-69](#playbook-captain-69)] and [[playbook-captain-74](#playbook-captain-74)]), unless the runtime's refusal reason reads `that action is no longer offered.` on the receipt and the refusal alike and never as an internal error (verifying [[playbook-captain-76](#playbook-captain-76)]), unless a failed receipt quoting the action's id is one statement naming the action by its label outside its code span while the span keeps the recorded id, or reads `an internal error` where that id is machine-shaped, and no failure line repeats it (verifying [[playbook-captain-69](#playbook-captain-69)]), unless an action label, or a failure subject beginning its statement, naming control vocabulary reads `the selected action` or `The step` in a statement that stays, while another statement naming the same command keeps it and a statement whose other words still fail is listed as it is (verifying [[playbook-captain-69](#playbook-captain-69)]), unless of two failures with identical recorded text the Boss reads only the earlier statement while the result-phase prompt reads both (verifying [[playbook-captain-69](#playbook-captain-69)]), unless a give-up's control vocabulary stands only inside a code span, prose included (verifying [[playbook-captain-69](#playbook-captain-69)] and [[playbook-captain-74](#playbook-captain-74)]), unless the refusal's prose reason is quoted (verifying [[playbook-captain-74](#playbook-captain-74)]), unless every entry stays beside the returned run and the delivery alike while the fact whose reason an entry carries goes, the report naming the reason once and keeping its closing statement (verifying [[playbook-captain-58](#playbook-captain-58)] and [[playbook-captain-69](#playbook-captain-69)]), and unless, after a model's reply, a parked leaf whose recorded reason repeats that supplied id, or whose phrased reason names a path in control vocabulary, reads its failure line as the cause's code alone (verifying [[playbook-captain-67](#playbook-captain-67)] and [[playbook-captain-69](#playbook-captain-69)]).

### Attachments and worker evidence coverage

#### playbook-captain-77

When integration tests submit attachment-only, clarified, nested and unrelated turns through the shared host and reopen saved state, they shall verify unchanged Boss text, one durable clarification reply, selected attachment propagation and isolation, a delivered reference leaving the pending group while an unselected one survives dismissal for a later root to select, no attachments for a nested child spawned after a follow-up delivered none of its references, child-generated evidence reaching parent continuation but not an unrelated root, materialization failure before acting work, and byte-identical fresh-session fallback [[playbook-captain-78](#playbook-captain-78)].

#### playbook-captain-80

The integration suite shall fail unless configured skills reach working-player calls and bounded recovery preparation, every Captain control call receives an empty list, durable ordinary reopening applies current lists, and uncertain retry retains the attempted lists while structural identity stays unchanged (verifying [[playbook-captain-78](#playbook-captain-78)]).

When the integration suite configures a Claude or Codex Captain with a child model and effort, its session decisions, reporting, Judge, existing-instruction question checks and forwarded empty-allowlist calls shall carry neither child setting, while a bounded preparation call carries both (verifying [[playbook-captain-78](#playbook-captain-78)]).

When host integration drives inspection, nested work, interruption and a rejected repository effect, the suite shall verify substantive worker findings reach the Captain report with exact producing identity, quoted injection-like content cannot forge a host block, long content is marked as an excerpt while findings beyond introductory prose remain visible, aggregate overflow preserves latest reports with an omission marker, recovery reports saved findings without repeating work, repeated visits to one state cannot attribute an unacknowledged later result to an earlier accepted step, disposed adopted roots retain exact producing references, and no rejected receipt, hidden control or unrelated turn is reported as accepted completion [[playbook-captain-79](#playbook-captain-79)].

#### playbook-captain-89

When integration tests drive durable sessions and Captain recovery preparation through the shared host under each supported session Captain adapter, the suite shall fail unless every decision, Judge, and reporting call reaches the adapter with `nativeSkills: false` for `claude`, `codex` and `opencode` Captains, while every working-player and bounded recovery-preparation call reaches it with none (verifying [[playbook-captain-88](#playbook-captain-88)]).

#### playbook-captain-91

When integration tests resume Captain and player calls with independent Ultracode tuning, the suite shall verify enabled workflows alongside unchanged `high` effort, subsequent literal-false and omitted settings over retained tokens under [[playbook-captain-10](#playbook-captain-10)].

#### playbook-captain-92

When the integration suite loads the public Captain module and its declarations, the suite shall verify that the export agrees with Cligent for Claude, its alias, Codex, and OpenCode and its declaration is callable as an adapter-scoped boolean capability [[playbook-captain-90](#playbook-captain-90)].
