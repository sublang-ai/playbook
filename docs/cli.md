<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Using the CLI

`playbook` has two presentations of one configured Captain session: an
interactive tmux-play UI and a headless `playbook run` turn for scripts and
CI. Both use the same compiled Captain, enabled catalog, players, nested
stack, and [config](configuration.md); only presentation differs.

The interactive form requires tmux 3.3 or newer and `glow` on `PATH`;
the headless form requires neither presentation tool.

## Installing agent SDKs

Playbook directly declares both `@anthropic-ai/claude-agent-sdk` and
`@openai/codex-sdk` as ordinary dependencies. Installing Playbook alone supplies
both SDKs and their native executables on supported hosts. Authenticate the
selected provider separately.
Cligent owns supported floors, tested targets, runtime lookup and diagnostics.

```sh
npm install -g @sublang/playbook
```

The maintained adapters are Claude Code (`claude`), Codex (`codex`), and
OpenCode (`opencode`). OpenCode users supply `@opencode-ai/sdk` where the running
Cligent can resolve it and, for managed servers, the `opencode-ai` CLI on `PATH`.

Both front ends check every required runtime and collect runtime and credential
failures before agent work. Usable versions above the tested target or with an
unreadable version are admitted. Missing, unusable or unsupported runtimes and
failed probes block launch. Follow each runtime's reported installation-specific
guidance, which may require commands, host repair, manual steps, a restart or a
compatible host. A damaged SDK or native component must be repaired in the tree
that the running Cligent resolves.
When Playbook owns the repair, the report names its running version and shows
the invocation to repeat after repair. Playbook does not run repairs for you.

When upgrading from a retired adapter, select a supported adapter and start a
new session. For details on restoring session discovery and adoption, see
[Upgrading from a retired adapter](configuration.md#upgrading-from-a-retired-adapter).

## Register a local workflow

```sh
playbook add "./orders and reports/flow.mjs" --agent codex --model gpt-6.2-sol
playbook --list
playbook run "/flow /absolute/path/to/orders.csv"
```

Run `playbook add` with the JavaScript entry emitted by SLC. A relative path
is resolved from the current directory and saved as an absolute path in the
[primary config](configuration.md). The workflow supplies its own id,
command, and role ids. Each role gets a dedicated player.

`--agent` and `--model` configure the new workflow's dedicated Captain and each of its execution roles. A fresh `playbook run "/flow …"` uses that Captain for the session, including review of the results, and uses those role bindings for `flow`. The existing shared Captain, players, and other workflows are preserved.
Registration validates the catalog without launching a workflow or calling
a model. Agent login and SDK readiness are checked when starting a run. Repeating the same registration reports that it already exists.
Conflicts and invalid entries leave the config unchanged.
If the selected workflow succeeds with a single printable text result, the
reply includes that result on its own line. Provider errors during the run
report the adapter's reason on stderr.

## Interactive

```sh
playbook                         # fresh durable session in this directory
playbook --cwd /path/to/repo     # fresh session in an explicit directory
playbook --session <id>          # reopen either front end's settled session
playbook --list                  # ids, slash commands, and intents; no launch
playbook --help                  # config path, auth pointers, binding recipe
```

Without a global install, the same included Claude/Codex dependency closure
is available to a single-package invocation:

```sh
npx -y @sublang/playbook
```

An optional SDK must be reachable from that invocation's Cligent tree. For
OpenCode, the failure report supplies a re-run pinned to the running Playbook
version and every required user-supplied SDK, including one already available
in the original tree. Complete the reported prerequisites first. Changing the
package set can select a different dependency tree. An unrelated global SDK is
not a substitute. Re-runs preserve arguments and consumed headless stdin as
quoted Boss text.

For a managed launch, the outer command resolves current config (seeding it on
first use), prepares the complete stored catalog and presenter, waits for the
pane child to acquire the session lease and publish its settled turn-zero
record, prints the verified session ID, and then attaches. A normal outer
detach exits `0`; the pane child keeps owning the durable session and accepting
turns until it shuts down. Preparation, attachment, or required cleanup
failure prints its diagnostics and exits nonzero.

Before native-client hand-off, SIGHUP, SIGINT, or SIGTERM aborts activation,
joins the child, retires the lease, and only then re-raises the signal. At the
synchronous native-client hand-off, ownership transfers before tmux starts, so
later signals use native client detach or termination semantics and do not
retire the pane child's session. Only `--config` and composed
`--theme-diagnostics` use the stock subprocess boundary: those forms mirror
its exit status or signal and exit `127` when it cannot be spawned
([[playbook-cli-1](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-1)],
[[playbook-cli-2](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-2)]).

### Running a Boss turn

The Boss pane starts at the Playbook Captain shell, where the session
Captain runs for the whole session and sees every turn. Use `/code`,
`/review`, `/decide`, `/dev`, `/branch`, or `/pr` followed by a task to
select one of the bundled playbooks explicitly. A registered command resolves deterministically,
with no model call parsing it: at idle it starts that playbook, at its
own leaf it delivers the rest of the line, an enabled command absent
from the active path switches to it, and a bare command answers with
status or a clarification instead of restarting anything. Type ordinary
text and the session Captain decides the turn instead: it chats back,
starts or switches a playbook, hands the text to the working playbook,
dismisses it, or applies one recovery action the running playbook
currently offers. It never does the specialized work itself, and a
conversational turn — including a progress or status question — leaves
the engagement, its parked state, and any pending player question
untouched
([[playbook-captain-1](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-captain.md#playbook-captain-1)],
[[playbook-captain-2](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-captain.md#playbook-captain-2)]).

Local role names do not imply continuity: each frame
uses the exact stable player IDs configured under its `roles` map. Equal IDs
share one pane and, within a root playbook job, one provider conversation
across nested calls and returns. A fresh root start or switch starts every
player fresh while Captain keeps its session-long conversation. Reopening,
answering, and retrying the same job retain its eligible conversations.
Distinct IDs remain isolated even when their agent settings are identical.
The shell supplies this scope without exposing the caller to a playbook.
When a player surfaces a
clarifying question, the playbook pauses and Captain explains the complete question briefly.
Answer or ask for clarification through Captain; reading a player pane is unnecessary.
A request to explain preserves the pending question, while an answer or explicit player follow-up reaches the waiting player
([[playbook-runtime-2](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-runtime.md#playbook-runtime-2)]).

The Captain pane shows start/stop/finished status with `◇` lines and
streams progress; Captain relays pending questions in its reply
([[playbook-runtime-3](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-runtime.md#playbook-runtime-3)]), while player
prompts ride their own panes. A turn that actually did something ends
with one Captain reply summarizing what changed, grounded in that turn's reported outcome and current pending questions; a turn that changed nothing ends with an
ordinary reply and no saved-counts line
([[playbook-captain-19](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-captain.md#playbook-captain-19)]).

### Developing and delivering a change

Use `/dev <goal>` to take a development request through implementation, verification,
review, and delivery. In a repository with a remote, authorizing development is
enough to select the pull request path. If you name a GitHub issue, DEV reads it
and its comments for context. DEV works locally when you request local work or
the repository has no remote. Discussion alone leaves the repository untouched.
DEV asks one question when a routing decision is needed, such as whether you
want repository work, which destination to use, or whether to include existing
commits outside the request. When the configured remote cannot support delivery,
DEV names the obstacle and asks you to choose among the available alternatives,
such as restoring access or proceeding locally.

On the pull request path, DEV starts with BRANCH at the current commit. On either
path, DEV calls DECIDE when the work requires a design decision and then calls
CODE. CODE implements a one-commit change directly. It creates an intent record
(IR) when you ask for one or the work needs several commits, and continues an
existing unfinished IR. The final implementation commit identifies the IR, if
any, and records passing results for every required check, using inputs that
match the committed change. CODE calls REVIEW once over all its implementation commits.
If a review fix changes a check or its inputs, REVIEW requires a fresh passing
result before completing. DECIDE runs its own design review.

On the pull request path, PR resolves the merge method before pushing and asks
you if your instructions conflict with the repository's rules. It publishes the
exact reviewed revision and opens or reuses the intended pull request. When
opening a PR for a named issue, it includes `Closes #N` for the target repository or `Closes OWNER/REPO#N` for another repository on the same host.
PR waits for checks on that head and confirms whether any required check remains
outstanding when none appear. It diagnoses a failed wait and calls CODE for a
new actionable remedy. Each repair carries the original verification requirements
and goes through its own review before PR publishes it and confirms the new head
on GitHub. If the checks remain blocked and no new remedy remains, PR reports the
blocker and pull request URL. PR uses the merge queue where required and reports
success once GitHub confirms the merge. It reports separately whether it could
update the local default branch while preserving your work. [DR-116](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/116-end-to-end-development.md)

Use `/branch <issue or request>` to create and check out `issue-N-slug` or a
request slug at the current commit. Use `/pr` on an attached non-default branch
whose HEAD has recorded passing verification and an independent review for the
scope being delivered. Both preserve staged, unstaged, and untracked changes.
If the task leaves a genuine choice about using existing local edits, the
workflow asks about the affected paths before acting on them.
BRANCH, PR, and DEV's GitHub issue lookup and delivery require `gh`
authenticated for the repository's GitHub remote.

## Headless

`playbook run [input]` submits one exact Boss turn to the same Captain that
the interactive pane hosts, without constructing tmux. The shared config
selects the Captain, enabled playbooks, players, options, provisioning, and
readiness; a slash command selects a playbook through Captain, and ordinary
text remains a conversational Captain turn.

```sh
cd ./my-repo
playbook run "/review review the latest commit"
playbook run "/code implement the approved specification"
playbook run "/dev implement the approved specification locally"
printf '%s\n' 'Summarize the current work and propose the next step.' | playbook run
```

When `[input]` is absent, stdin is read to EOF as verbatim UTF-8 text.
Use `--` before one flag-shaped input. Plain stdout is exactly the one
Boss-visible Captain reply plus a line feed; status and diagnostics use
stderr, and `--verbose` adds only telemetry topic names to stderr.
`--json` instead prints exactly `{"sessionId":"…","reply":"…"}`; only
`--require-success` adds a `result` key.

| Flag | Meaning |
| --- | --- |
| `--with <path>` | overlay current config for a fresh session or compatible ordinary reopen; repeatable |
| `--module <id>=<specifier>` | supply playbook `<id>`'s registry module ahead of its `playbooks.<id>.from`; repeatable, one per id; a relative path resolves against the current directory |
| `--no-provision` | do not create missing engine links for configured filesystem registries |
| `--json` | print exactly one `sessionId` / `reply` object, with `result` under `--require-success` |
| `--require-success` | exit by whether the turn's work succeeded; see [Requiring success](#requiring-success) |
| `--verbose` | add Captain telemetry topic names to stderr |
| `--continue` | continue the newest Captain session stored for this working directory, or the reported global fallback |
| `--session <id>` | continue one durable Captain session explicitly |
| `--retry-uncertain` | with `--session`, restore and report interrupted work; then choose a continuation |
| `--discard-uncertain` | with `--session`, discard an attempt only if no work was recorded |
| `--` | end options before one literal input or reply |
| `-h`, `--help` | print the complete grammar without reading stdin or config |

Exit `0` means the Captain turn and its durable hand-off were presented,
even when the selected action reported rejection or failure through the
Captain reply; pass `--require-success` to tell those apart. Argument, config, catalog, readiness, or pre-turn setup errors
exit `1`; a started-turn, persistence, lease-release, or presentation failure
exits `2` with stdout empty. SIGINT, SIGTERM, and SIGHUP withhold stdout, preserve uncertainty unless stopped recovery can save its current work, and are re-raised after lease retirement
([[playbook-cli-18](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-18)]).

### Requiring success

Pass `--require-success` when a script or a CI job must know whether the work
succeeded. The reply is printed as usual, and the exit status, with `--json`
also the key `result`, names the first of these that holds:

| Exit | `result` | The turn |
| --- | --- | --- |
| `1`, `2` or a signal | none | the command, session record or output failed, as without the option |
| `4` | `not-succeeded` | its action was refused, failed or aborted; the run did not accept your message; repository work is unresolved or a player's call is held; or it reports an interrupted turn whose success was not confirmed |
| `0` | `succeeded` | the run you started ended in success, or was closed as delivered |
| `3` | `waiting` | a run is still engaged with no failure and waits for your answer or next message |
| `4` | `not-succeeded` | anything else: the run ended in failure, stopped on a failure or was given up, or no run was engaged |

```sh
playbook run --require-success --json "/code implement the approved specification"
case $? in
  0) echo "succeeded" ;;
  3) echo "waiting: answer with playbook run --require-success --continue" ;;
  4) echo "not succeeded: read the reply" ;;
  *) echo "the command itself failed" ;;
esac
```

- The option reads this turn only. Plain talk with no run engaged exits `4`,
  even after a run that succeeded in an earlier turn.
- A playbook called by another decides nothing by itself: only the end of the
  run you started counts.
- A run that already delivered and then stopped exits `4` while it stays stopped.
- Pass the option on the first attempt too, not only with `--retry-uncertain`. A
  turn run under it saves a confirmation once its run has ended in success and
  the turn's action has finished, just before the closing reply. If the process
  is lost after that, `--retry-uncertain` exits `0`. Without a valid
  confirmation in the saved session, it exits `4`, whatever position it
  restores: the run may have finished, or may be waiting for you. Read the
  reply. A later turn that leaves the run waiting without a failure exits `3`.
- If a close as delivered is interrupted before settlement, recovery restores
  the previous stopped run and does not claim success.
- Upgrade every host that shares a session store together. An older Playbook
  refuses an interrupted session that holds this confirmation.
- `--discard-uncertain` presents no turn and refuses the option.
- The settled session holds neither the result nor the confirmation.

([[playbook-cli-121](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-121)],
[DR-129](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/129-a-headless-turn-can-require-success.md)).

### Removed options

The former positional `<from>`, `resume`, `--player`, `--captain`,
`--option`, `--cwd`, `--last`, run-only `--config`, and top-level `run:`
config are removed from `playbook run`. Enable a registry under `playbooks`,
declare provider agents once under top-level `players`, bind every local role
under `playbooks.<id>.roles`, tune compatible model, effort, fast mode,
subagent model, and subagent effort in a `--with` overlay, invoke the effective `/command`, and run from the working directory
you want agents to use. Legacy `playbooks.<id>.players` blocks are rejected and
are not auto-migrated because choosing equal or distinct new player IDs chooses
conversation sharing or isolation; see [Migrating per-playbook
players](configuration.md#migrating-per-playbook-players).

### Piping a Spex update prompt

`spex scaffold --update` refreshes its scaffold before printing guidance and
a fenced reconciliation prompt. Force Spex's non-interactive agent-file
selection, capture its successful output, extract the first fenced prompt,
and pass only that prompt to Captain:

```sh
update_output="$(spex scaffold --update </dev/null)" &&
printf '%s\n' "$update_output" |
  awk '/^```$/{if (++n==2) exit; next} n==1' |
  playbook run
```

The capture prevents a failed Spex command from launching Playbook. Without
`--lang`, the first fenced block is the sole structure reconciliation or
legacy-migration prompt; a language switch adds a second translation prompt.

### External playbooks and engine provisioning

Enable an external registry in the shared config and invoke its effective
slash command; a path-shaped `playbooks.<id>.from` is resolved relative to
the primary config file. Before either front end imports a configured
filesystem registry, the shared launcher checks whether that module can
resolve `xstate` and `@sublang/playbook/xstate-runtime`. When needed, it
creates engine symlinks beside the module and prints one provisioning line
([[playbook-cli-36](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-36)],
[DR-024](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/024-runtime-engine-provisioning.md)).

A directory where both imports already resolve is untouched, and
`--no-provision` disables new links for either fresh front end. If the
module's directory is a git repository, add `node_modules/` to its
`.gitignore` so provisioned links never enter player commits.

A launch can also supply a playbook's module, which is never written back to
your config files, for example when an embedding host keeps each playbook
installed in an environment of its own. `--module <id>=<specifier>` (or
`--module=<id>=<specifier>`) is accepted by `playbook`, `playbook --session`,
`--list`, `--theme-diagnostics`, and fresh or continuing `playbook run`, and
wins over that playbook's `from` the way a `--with` fragment wins over the
file. An absolute path becomes a file URL, a relative path resolves against
the directory where you run the command, and a file URL or package specifier
is kept. The flag is never forwarded to tmux-play or sent as Boss input; it is
refused beside a raw `--config`, during uncertain-turn recovery, for an id
given twice, and for an id the config does not enable
([[playbook-cli-94](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-94)],
[[playbook-cli-96](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-96)],
[DR-083](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/083-module-locations-supplied-at-launch.md)).

```sh
playbook --module code=/opt/env/code/registry.mjs
playbook run --module review=@sublang/playbook/review/registry "/review the last commit"
```

### Continuing a Captain session

Interactive and headless commands write the same logical-session records in
the configured [`sessions` directory](configuration.md#session-storage), whose
default is `${SPEX_HOME:-$HOME/.spex}/sessions/`. A fresh
interactive child persists turn zero before printing `playbook: session <id>`
and opening Boss input; a fresh headless turn returns the same kind of ID in
`--json`. After the current writer exits or explicitly hands off, either
presentation can reopen either origin:

```sh
# Reopen the newest session stored for this working directory headlessly:
playbook run --continue "keep the scope small; skip the docs"

# Reopen one exact session in either presentation:
playbook --session 4f2c0000-0000-4000-8000-000000009ab1
playbook run --session 4f2c0000-0000-4000-8000-000000009ab1
```

Bare `--continue` prefers the newest durable record whose stored working
directory equals the directory where the command is invoked. If none matches,
it reports that absence on stderr and selects the globally newest record,
naming that session and its stored working directory. Use `--session <id>` to
select one exact session without applying the directory preference. The
uncertainty rules below still apply to whichever record is selected
([DR-041](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/041-working-directory-aware-continuation.md)).

A missing headless reply is read verbatim from stdin. Reopening restores the
Captain recovery journal, engagement stack, nested child boundary,
stable-player ledger, and absolute working directory without replaying a
settled or pending child start. One exclusive writer owns the session, so a
detached interactive pane child remains the owner until it shuts down; a
competing front end fails closed instead of forking the history.

An ordinary reopen reads current config and any opening `--with` fragments,
projects them to the stored catalog and player roster, and requires the stored
role bindings plus every structural setting to remain exact. A playbook whose
current config names no `from` and receives no `--module` keeps the module the
session records. Otherwise the module so taken — the supplied one, else a
present `from` — must equal the stored module; a present `from` beside a
supplied module is checked for form only. A `--module` for a playbook your
config enables but the session does not hold is ignored, while one naming no
playbook of your config is refused. Compatible current `model`, `effort`, and
optional `fastMode`, `ultracode`, `subagentModel`, and `subagentEffort` settings apply to
the next call. Boolean `false` explicitly
removes the role’s configured model, effort, subagent model, or subagent effort pin.
An omitted Claude primary model delegates to the native SDK: on resume,
`ANTHROPIC_MODEL` from the environment or native `settings.env` overrides the
session model. Changing only the top-level `model` key in Claude Code’s own `settings.json`
preserves the session selection.
A concrete model switches it. `fastMode: false` is a literal
disabled request; omission selects the provider default or inherits the player
value at a role binding.
Provider conversations are local hints. Missing hints start fresh from stored
context; a definite pre-execution rejection permits one fresh attempt.
Unsupported settings and ambiguous failures do not trigger that fallback
([[playbook-cli-22](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-22)],
[DR-032](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/032-explicit-roles-session-players.md)).

### Following replay history

Both front ends record observed host records in order through the shared store.
A session is one schema-9 `<session-id>.json` manifest file and a replay log of
append-only segments in `<session-id>.replay/`, sealed at 1 MiB and at each
settled turn. The manifest, segments and blob parts are each at most 8 MiB.
Large values, segment lists and records can span multiple verified parts in
`<session-id>.blobs/`. Attachments keep their configured size limit. Use `readHistory()` or
`readStream()` rather than reading the segments. Logical replay still contains
version-1 envelopes with contiguous writer-assigned sequences and optional
local roles.

The hydrated manifest remains logical schema 7 and contains token-free recovery.
Replay carries immutable configuration and graph records, so history does not
require installed modules. Provider continuation hints live separately in
`<session-id>.hints.json` and stay local. Its v2 `jobs` map holds separate
player tokens for each live or retained root UUID, alongside the optional
session-long Captain hint. A hint is consumed before use and accepted only for
its own job, player, session, and exact checkpoint. Completing a job releases
its hints. Adopting a retained job into another Captain session starts its
provider conversations fresh from the saved work.

Before an upgraded writer saves job-scoped hints, stop every older writer and
upgrade the CLI, Spex, embedded hosts, and synced devices sharing the store
together. A matching v1 sidecar preserves only its Captain hint. Unscoped
legacy player tokens are discarded even for an active job. The saved step,
clarifications, and effect evidence remain available. A new call without a
hint starts fresh normally. An already admitted call or durable Captain
conversation records a continuity reset when its hint is missing.

The file bound does not cap total disk usage or in-memory session size.
At settlement the writer removes blob parts that the manifest and replay no
longer reference. Sealed replay segments stay with the session.

The manifest hashes its exact durable replay prefix. Missing or changed bytes,
saved incompleteness, or unsupported required context block continuation while
preserving readable history. A partial final line waits for completion; valid
unknown record kinds are skipped for presentation. New session creation fails
if its required context cannot be saved before work.

After work begins, replay failure stops recording and reports an incomplete
history warning without authorizing a repeated action. Recovery and uncertainty
remain durable; the incomplete marker persists across process restarts.
Release retains the lease if that marker cannot be saved.

Copy the complete file inventory from `exportBundle().files`, including replay
segments, blob parts and assets. Do not copy hints or leases, or serialize the hydrated manifest
back into one large file.
Continuation also requires matching working-directory/module paths and
compatible runtimes; changed paths allow history only. Prompts, replies and
tool content remain sensitive even after structured continuation fields have
been removed. See the [shared storage contract](https://github.com/sublang-ai/playbook/blob/main/specs/packages/session-storage.md).

### Converting earlier sessions

This version reads only schema-9 sessions. Sessions saved by earlier versions —
schema 8 (`<session-id>.chunks/`) and schema 7 (`<session-id>.records.jsonl`) —
are listed as unsupported and left unchanged until you convert them. Quit every
app and host using the sessions, upgrade every device that syncs them, then run:

```sh
playbook sessions upgrade [<dir>] [--recursive] [--dry-run] [--with <path>]...
```

Without a directory it converts the configured sessions directory. With
`--recursive` it finds every directory named `sessions` under the given one,
following no link and skipping `.git`, `node_modules` and `.legacy-sessions`.
`--dry-run` lists what it would convert. Each session is verified completely,
written in schema 9 under its lease, and switched only when its logical manifest,
exact replay bytes and replay digest match; the former files then move to
`.legacy-sessions/<session-id>/` beside the sessions directory, outside sync.
Sessions already converted, in another format or in use are skipped; a stopped
run can be run again. Records older than schema 7 and desktop sidecars are not
converted: migrate them with an earlier Playbook version first.

### Reconciling possible repository effects

Git entry works the same when these workflows run directly or as nested calls.
At the first authorized CODE authoring step or DECIDE synthesis step, Playbook
initializes Git if no enclosing worktree exists and creates an empty root commit
if there is no HEAD commit. This uses your configured Git author and committer
identity and preserves the files and index. Playbook reports that setup
separately before the player starts. BRANCH, REVIEW, and PR require an existing
commit. Planning, discussion, and inspection can run in a folder without commits.
If Git entry fails, Playbook reports the phase and reason and parks at that step
so it can retry after the prerequisite is restored. [DR-116](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/116-end-to-end-development.md)

For each governed player call, Playbook records a Git baseline before the call
and a durable receipt afterward. CODE and DECIDE commit arms, and REVIEW's
Coder commit arm, take the last new commit in the receipt. CODE and DECIDE also accept the existing HEAD when the final text names it. These arms confirm that remaining local work matches the baseline. REVIEW's
Reviewer calls, DECIDE's proposal calls, every DEV Analyst planning call,
BRANCH's Coder call, and PR's opening and diagnosis calls require the current
commit, index, and worktree contents to stay the same. BRANCH takes its base
revision from the receipt. PR's check waits, fix publication, merge, and local
checkout and update are script steps. After an interruption during a fix push
or merge, PR checks GitHub before retrying the operation.

If interruption, missing semantic evidence, concurrent work, or an ambiguous
repository delta prevents those facts from agreeing, the workflow parks
without replaying the player. Captain reports whether a change was observed or
could not be excluded, with the available baseline, after-HEAD, and proven
commit identity but no repository paths. While parked, ask Captain either to
retry reconciliation from the retained evidence or to abandon the unresolved
attempt. Reconciliation may complete the saved evidence or restore an exact
deferred Boss-question checkpoint, but it starts no replacement player call;
abandonment disposes the complete engagement without claiming an authored
workflow outcome. The same restricted recovery survives process restart
([DR-040](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/040-outcome-authority-effect-reconciliation.md)).

### Preparing a stopped step

Captain automatically tries to prepare and resume a step stopped by an operation in the current turn. You can also supply a missing answer or ask for a repair:

```sh
playbook run --session <id> "Install the missing dependency and continue."
```

This also works in the interactive Boss pane. Captain may inspect prerequisites, prepare local tools, put generated files aside, and adjust local ignore settings. It preserves user work and the task's scope. It cannot do the remaining specialist work, change saved session data, invent a result, or skip a step.

The runtime checks the continuation. It retries the interrupted step, keeps earlier commits, and uses saved output when only its assessment was interrupted. If a read-only check left unwanted files, retry requires restoring its original files and HEAD; the original failure stays recorded. A waiting player's repository checkpoint must remain intact.

Captain asks Boss for a real missing decision, uncertain permission, or a missing or contradictory playbook transition. Repository checks alone cannot prove that publishing or another outside action is safe to repeat; Captain must check that separately.

Preparation allows at most two automatic attempts, each following a stop produced by work in this turn. Resuming saved work or refusing new text does not start preparation. Each preparation has a 150-second deadline. When a turn with recorded progress throws and its calls drain safely, the latest stopped step is saved and accepts a new instruction; the interactive pane stays open. Before every player, script or preparation step, the runner saves its position; it saves the result before advancing. After process loss, Retry only restores and reports. Boss chooses what happens next. Custom hosts must provide cancellation before preparation is available.

Custom runtimes can provide the same recovery offer: step prompt, optional preparation conditions and evidence, and a continuation they will validate. Captain needs no list of repair tools or error strings. Failed checkpoints without an invocation position have no step retry; restarting the whole playbook could repeat completed work.

Captain may answer a player from the original task when it already answers the question. It reports what it reused, respects later Boss instructions and never sends that original answer twice automatically.

If a process loses the exact stopping point, retry settles the attempt in chat without repeating player work. Files and recorded evidence remain; unrelated saved workflows remain available. This also works when the attempt began from chat or used a custom runtime.

Stop and upgrade all applications sharing a session store, including Spex and the CLI, before running this version. Every saved shell snapshot now carries `reportedEvidence`. Hosts through 20.0.0 reject that field as unknown and cannot reopen those snapshots. This version still reads the older `presentedEffectPrefix` when `reportedEvidence` is absent.

### Recovering an uncertain turn

Before model work, the runner takes one exclusive session lease and writes an
uncertain marker. If the process is interrupted after effects may
have begun but before settlement is durable, ordinary continuation refuses
to guess. Retry restores the saved position and reports what happened, without running any work. Discard is a separate explicit request:

```sh
playbook run --session 4f2c0000-0000-4000-8000-000000009ab1 --retry-uncertain
playbook run --session 4f2c0000-0000-4000-8000-000000009ab1 --discard-uncertain
```

Retry reads no input and restores the recorded attempt only to report it. It runs no model work. Later turns use the current compatible configuration. A completed step can use its saved result without running again. Before repeating an unfinished step, Boss must confirm that the old worker has stopped and check any outside actions; unchanged files do not prove nothing happened. A runtime that cannot save its position returns to Captain with the work preserved. Discard
reads no input and runs no model: it restores the exact prior settled boundary,
or deletes a never-settled fresh session, while abandoning the attempted work.
An interrupted interactive turn that could not save a normal pause uses the same uncertain record and these headless recovery commands. Discard preserves the attempt's replay history and
refuses if the effect ledger has advanced beyond the prior checkpoint or any step was recorded. It does not undo files or commits. Captain never selects discard automatically.

The CLI no longer imports sessions from the former
`${XDG_STATE_HOME:-$HOME/.local/state}/playbook/sessions` default; those files
stay where they are. Ordinary continuation never guesses missing identity or
effects.
