<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Configuring agents

Fresh launches and ordinary reopens read one config at
`${SPEX_HOME:-$HOME/.spex}/config/playbook.config.yaml`. The
first launch seeds it from the bundled starter and prints the path;
later launches reuse it untouched.

On the first launching command after upgrading Playbook, it moves a config from
either former location when the canonical path is absent — the root's
`playbook/playbook.config.yaml` first, then
`${XDG_CONFIG_HOME:-$HOME/.config}/playbook/playbook.config.yaml`. Exactly one
file moves; the one-time move preserves bytes and permissions, takes the former
file's directory with it when that leaves it empty, and leaves no compatibility
alias, so running an older Spex host afterward could seed a second file at the
path it still resolves.

The current guard rejects relocation when a former relative skill path, `sessions` value
or relative filesystem `playbooks.<id>.from` would resolve differently below
the new directory. It leaves the former file unchanged and names every
target-preserving absolute replacement. Apply those replacements and retry;
Playbook does not rewrite the user-authored file. `config/` sits at the depth
the root's `playbook/` did, so a relative locator reaching outside the directory
keeps its target across that move; only one pointing into the directory is
refused as above.

```sh
$EDITOR "${SPEX_HOME:-$HOME/.spex}/config/playbook.config.yaml"
```

## Anatomy

The config is top-level (no `config:` wrapper): a `captain` agent, one flat
`players` map of stable Captain-session agents, a `playbooks` map of enabled
workflows and their explicit role bindings, an optional `sessions` storage
locator, an optional `workflowCaptains` map for dedicated headless sessions, and optional `layout` / `notifications` / `theme`. The Captain runs
hidden control and judge calls and writes the replies you see in the Captain
pane or on headless stdout. The three presentation fields apply only to
interactive tmux; headless runs ignore them.

A **role** is local to a playbook artifact: CODE's `coder` and REVIEW's `coder`
have the same semantic name but remain separate declarations. A **player** is
a stable configured agent with an exact ID such as
`dev.coder`. A role uses only the player named by its binding; matching role
names, nesting, and ancestry never infer a binding.

Each `captain` or `players.<player-id>` value is either an adapter shorthand
(`claude`, `codex`, `opencode`) or a block carrying that agent's own `adapter`, `model`,
`effort`, `fastMode`, `ultracode`, `subagentModel`, `subagentEffort`, `instruction`, and
`permissions`. Settings are inline per stable agent
([DR-021](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/021-inline-agent-settings.md)).
Dots in a player ID are literal characters, not YAML hierarchy. Claude Code,
Codex, and OpenCode are the supported adapters. OpenCode receives a credential
warning because Playbook checks its runtime but cannot verify its credentials.
Other adapter IDs fail config validation without aliases or migration.
Playbook supplies both Claude and Codex SDKs directly. OpenCode users supply its
SDK and managed-server CLI. See [Installing agent SDKs](cli.md#installing-agent-sdks).

Within a `playbooks.<id>` block, `from` (the registry module), `command` (an
optional slash-command override), and `roles` are launcher-owned; every other
key is that playbook's option slice. `from` is required unless the launch
supplies that playbook's module with `--module <id>=<specifier>` (or an
embedding host's `modules` option), or a reopened session already records
one; see [Modules supplied at launch](#modules-supplied-at-launch). Every
manifest role must be present exactly once. The launcher injects the rest — you do not write host wiring by
hand.

The launcher seeds the Captain and all stable players from locally visible
credentials (an API key in the environment, or `~/.claude` / `~/.codex`):

| Credentials | Seeded agents |
| --- | --- |
| Claude only, or neither | every agent on Claude (with a notice when neither is configured) |
| Codex only | every agent on Codex |
| both | `dev.reviewer` on Codex, every other agent on Claude |

On official services, Cligent’s model defaults select Claude Fable 5.2 or GPT-6 Astra. The seed names no subagent model or subagent effort, so delegated work follows each runtime’s own defaults until you set one. Cligent takes account of provider overrides in the supplied environment, local Claude user settings, and local Codex `config.toml`. A custom route keeps its provider’s models. For Claude project or managed settings, an embedding host can supply its resolved environment.

Every agent runs at `medium` effort, except a `dev.reviewer` seeded on Codex
beside Claude agents, which runs at `high`. Credentials do not prove SDK availability or remaining quota; launch
still checks the configured adapter. Existing configs are left unchanged.
Embedding hosts seed the same agent settings through
`seedConfigText({ env, homeDir })` from `@sublang/playbook/seed-config`. A host that has already resolved the provider environment for its user can pass it as `modelEnv` independently of the credentials used to select adapters. With that option, pass `modelHome` to consult the local user home or `{ codexHome }` to consult a server seat’s approved Codex settings directory.

The example below shows an official Claude setup with Cligent’s model defaults. Each Codex agent also carries
`permissions.writablePaths: ['.git']`:

```yaml
captain:
  adapter: claude
  model: claude-fable-5-2
  effort: medium
  permissions:
    mode: auto # protected auto mode for the Claude Captain

players:
  dev.coder:
    adapter: claude
    model: claude-fable-5-2
    effort: medium
    permissions:
      mode: auto # protected auto mode for the Claude Coder

  dev.reviewer:
    adapter: claude
    model: claude-fable-5-2
    effort: medium
    permissions:
      mode: auto # protected auto mode for the Claude Reviewer

  dev.analyst:
    adapter: claude
    model: claude-fable-5-2
    effort: medium
    permissions:
      mode: auto # protected auto mode for the Claude Analyst

  inspect.inspector:
    adapter: claude
    model: claude-fable-5-2
    effort: medium
    permissions:
      mode: auto

playbooks:
  code:
    from: '@sublang/playbook/code/registry'
    roles:
      coder: dev.coder

  review:
    from: '@sublang/playbook/review/registry'
    roles:
      coder: dev.coder
      reviewer: dev.reviewer

  decide:
    from: '@sublang/playbook/decide/registry'
    roles:
      coder: dev.coder
      reviewer: dev.reviewer

  dev:
    from: '@sublang/playbook/dev/registry'
    roles:
      analyst: dev.analyst

  # Pull-request delivery for DEV. BRANCH and PR bind Coder to the same
  # dev.coder player as CODE and REVIEW on purpose: the Coder that read the
  # issue and named the branch makes the commits and then describes them in
  # the pull request. Change an id to isolate its conversation.
  branch:
    from: '@sublang/playbook/branch/registry'
    roles:
      coder: dev.coder

  pr:
    from: '@sublang/playbook/pr/registry'
    roles:
      coder: dev.coder

  inspect:
    from: '@sublang/playbook/inspect/registry'
    roles:
      inspector: inspect.inspector
```

The current bundled workflows accept no workflow-specific options.
Each role's per-call prompt names its current `model`, else its player's
`adapter`
([[playbook-runtime-4](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-runtime.md#playbook-runtime-4)]),
so commit trailers credit the concrete model rather than the adapter
family.

## Role binding forms

The shortest binding is a scalar stable player ID:

```yaml
roles:
  coder: dev.coder
```

Use a block to override only that role invocation's model, effort, fast mode,
subagent model, or subagent effort:

```yaml
roles:
  coder:
    player: dev.coder
    model: claude-sonnet-5-5
    effort: false # explicitly reset to this provider's default
    fastMode: false # literal disabled request, not a default sentinel
  reviewer:
    player: dev.reviewer
    subagentModel: inherit # inherit | <model> | false
    subagentEffort: medium # <effort> | false
```

Omitting any override inherits that player's top-level default. For `model`,
`effort`, `subagentModel`, and `subagentEffort`, boolean `false` selects the
provider default for that field instead of inheriting the player's setting.
A role that sets `model` to `false`, or inherits from a player with no `model`,
sends no model to Claude.
On resume, `ANTHROPIC_MODEL` from the environment or native `settings.env`
overrides the session model. Changing only the top-level `model` key in Claude Code’s own `settings.json`
preserves the session selection. A concrete model explicitly switches it.
Roles sharing a player within a job share that conversation.
For `fastMode`, `false` is a literal request to
disable fast mode; omitting the top-level setting selects the provider default.
A present fast-mode boolean, subagent model, or subagent effort is accepted
only for adapters Cligent reports as supporting it. A role binding cannot override adapter, instruction,
permissions, workspace, or tool posture; those define the stable player
envelope, so an overriding model must be one that player's adapter serves.

`ultracode: true` independently enables Claude Ultracode while retaining the
chosen `effort`. Captain, player, and role blocks accept it; a role inherits
its player's setting unless it supplies `true` or `false`. Enabling it requires
an adapter for which Cligent reports Ultracode support. Other adapters accept explicit `false` and reject `true`. Legacy `effort: ultracode` remains
supported.

`subagentModel` selects the model for delegated work and tells
the agent to hand well-defined, fine-grained tasks to its subagents while
keeping the deep thinking, reasoning, and design work itself, without lowering
the quality of what it delivers. `inherit` names the agent's own model and a
model name pins another
([DR-075](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/075-subagent-model-is-tuning.md)).
With neither `subagentModel` nor `subagentEffort` set, Playbook sends no
delegation setting on any adapter: the agent receives no delegation
instruction, and its runtime delegates by its own defaults. Set
`subagentModel: inherit` to have an agent delegate on its own model, as Claude
agents did by default in earlier releases. An existing config
is never rewritten, so a `subagentModel` already in your file stays in effect
([DR-127](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/127-a-subagent-model-is-the-users-choice.md)).
`subagentModel: false` is an explicit off, with the same effect as setting
neither field. Use it on a role binding to clear the player's value, or in a
`--with` overlay to clear the base config's value. `false` beside a
`subagentEffort` is refused, so where the player or base config also sets a
`subagentEffort`, clear that too: `subagentEffort: false` on a role binding,
or remove the line from an agent block.
`subagentEffort`, any effort the adapter accepts other than `ultracode`, pins
the effort the agent's delegated work runs at. Set without a `subagentModel`,
it selects `inherit` on Claude and Codex. With a `subagentModel` and no
`subagentEffort`, the agent chooses an effort per task. On Claude, a pinned
effort governs Cligent's `delegate`
subagent and the `general-purpose` one it replaces, while an unpinned agent's
choice runs through `delegate-<effort>` subagents and a call naming no type
runs `general-purpose` at `medium`; `Explore` and `Plan` are never replaced and
keep the agent's own effort
([Cligent DR-029](https://github.com/sublang-ai/cligent/blob/main/specs/decisions/029-subagent-effort.md)).
With neither field set, a Claude agent's subagents run at its own effort unless
their own definition sets one.
When Claude delegation is available, Cligent requests foreground subagents.
In the seeded `auto` permission mode, this also disables background commands
for that query. Players wait for and verify the work they start.
On Codex, these fields set native subagent defaults.
`subagentEffort` accepts `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`.
Explicit spawn settings and custom role definitions follow the model and history rules of the native spawn tool.
Tool-free Captain control calls carry neither setting.


## Sharing, isolation, and concurrency

Two bindings that name the same player ID share one sequential provider
conversation within a root playbook job, across nested calls and returns.
Every new root start or switch starts fresh player conversations. The Captain
keeps its conversation across jobs. CODE's, REVIEW's, BRANCH's, and
PR's `coder` roles therefore share `dev.coder` in the starter — so on a `/dev`
pull-request path the Coder that read the issue and named the branch makes the
commits and then describes them in the pull request — and DECIDE and its
nested REVIEW share both starter players. DEV's `analyst` instead binds the
distinct `dev.analyst` player, so planning context does not bleed into the
shared review conversation. Returning from a child preserves its players'
context for later siblings. The shell supplies this scope through explicit
bindings, so a playbook's instructions do not depend on who called it.
Reopening, answering, or retrying the same job keeps its eligible continuations.
Clean completion or releasing its last live or retained copy clears them.

Two distinct player IDs stay isolated even when their agent blocks are
byte-for-byte equal. To give REVIEW a distinct configured Coder, define a
second top-level player and change only its binding:

```yaml
players:
  review.coder:
    adapter: codex
    model: gpt-6-astra
    effort: ultra
    permissions:
      mode: auto
      writablePaths: ['.git'] # lets the Codex Coder commit its review fixes

playbooks:
  review:
    from: '@sublang/playbook/review/registry'
    roles:
      coder: review.coder
      reviewer: dev.reviewer
```

Roles a manifest may run concurrently must bind to distinct IDs. DECIDE's
`coder` and `reviewer` are concurrent, so aliasing both to one player rejects
before registry import, host creation, or agent work.

## Choosing the Captain agent

Ordinary Captain decisions, replies, question checks and adjudication are hidden and tool-free.
Claude enforces the tool restriction at the
provider level. The Codex and OpenCode adapters cannot — they
reject any tool list — so a `captain:` using one of them falls back to a
prompt-level restriction
([DR-013](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/013-routing-only-captain-control.md)).
Those adapters remain good choices for *players*, where full tools are wanted.

Recovery preparation is separate: Captain may use its configured tools and permissions to repair prerequisites for the paused step, within the existing task.
It may not finish the specialist’s task or invent a decision; discarding work or rewriting history requires your explicit instruction.
Preparation has a 150-second limit.

The starter config uses the same credential checks as both launchers.
For `claude`, Playbook looks for `~/.claude/`, `ANTHROPIC_API_KEY`,
`ANTHROPIC_AUTH_TOKEN` or `CLAUDE_CODE_OAUTH_TOKEN`. For `codex`, it looks
for `~/.codex/`, `OPENAI_API_KEY`, `CODEX_API_KEY` or `CODEX_ACCESS_TOKEN`.
Only presence counts. Playbook does not validate tokens or probe installed
runtimes when seeding. At launch it checks each selected runtime and reports
missing credentials alongside any runtime faults.

## Skills across agents

Set a shared `skills` list to let working agents use the same native skill:

```yaml
skills:
  - ../skills/project-conventions
captain:
  adapter: claude
  skills: []
players:
  dev.coder: codex
  dev.reviewer: claude
```

Entries name a skill directory or its `SKILL.md`. Relative entries resolve from
whichever config or `--with` overlay file declares them. An agent's own list
replaces the shared list; `[]` opts out. Playbook preserves absolute locators
through interactive and headless launches, and Cligent stages them for the native
agent without changing its permissions. Role bindings do not override skills.

Reopening a settled session uses the current lists for the next turn. Recovery
of an uncertain turn keeps its attempted lists. Skill sources remain external
files, so keep their locations available for resumed runs. Ordinary Captain
routing, judging and replies receive `skills: []`; bounded recovery preparation
can use the Captain's configured skills.

Agents also find skills by themselves in their project and user skill folders,
such as `.claude/skills` and `.agents/skills`. Captain routing, judging and
replies turn that discovery off as far as the agent allows, so a skill
installed there no longer steers them; what an agent keeps regardless stays,
such as OpenCode's configuration-directory skills and plugin or extension
skills. Working players and recovery preparation keep native discovery.

A session whose Captain conversation began before Captain control turned this
discovery off, with the Playbook release that requires Cligent 0.36.0, keeps the
skill listings already in that conversation; start a new session for full
isolation. A Captain whose agent offers the switch but cannot apply it where it
runs now fails its control calls with an error, for example a Codex Captain with
an unreadable skill root.

## Browser capability

A Captain or player agent block may set `browser: true` to make Cligent's managed
browser tools available to working calls. Existing configurations default to
false. This is an execution capability: reopening the same settled session with a
changed value applies it to the next accepted turn. Recovery of an uncertain turn
uses that attempt's recorded value. Agent permissions remain fixed and retain
their native precedence.

Ordinary Captain decisions, replies, question checks and judges always receive
`browser: false`, `skills: []` and an empty MCP configuration. Enabling Browser does not turn
them into working actors. A working player, or bounded recovery preparation when
needed, can use the capability explicitly configured for its agent. An embedding
application should use Cligent's capability and browser-preparation APIs before
enabling its Browser control and report setup failures; Playbook does not invent a
successful setup or change permissions to make it succeed.

For browser inspection, enable `browser: true` on `players.inspect.inspector`
and ask `/inspect Open http://localhost:3000, capture a screenshot, and explain
the navigation.` Keep the application running and give its exact address. The
Inspector uses actual tool results and native images, asks about missing targets,
and reports unavailable evidence explicitly. Browser capture supports web pages;
it does not grant arbitrary operating-system desktop control.

## Per-launch overlays

To retune one launch without editing the file, overlay a fragment in
the same format with `--with` (repeatable, later files win; maps merge
recursively, other values replace):

```sh
playbook --with fast-lineup.yaml
playbook run --with fast-lineup.yaml "/code implement the approved change"
```

```yaml
# fast-lineup.yaml — retune the shared Coder; nothing is written back.
players:
  dev.coder:
    model: claude-sonnet-5-5
    effort: medium
    fastMode: false
```

Fragments merge into the agent block rather than replacing it, so
settings the base defines and the fragment omits — here the adapter,
instruction, and permissions — survive. Retuning a top-level player affects
every bound role that does not override that field. To retune only one role,
overlay its binding instead:

```yaml
playbooks:
  code:
    roles:
      coder:
        player: dev.coder
        effort: low
        subagentEffort: high # its delegates still run at high effort
```

The global file is never modified, and `--with` is not forwarded to
`tmux-play` ([[playbook-cli-25](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-25)]).
Overlays apply when creating a fresh session and as current-config input for a
compatible ordinary reopen. A selected session keeps its stored catalog,
player roster, role bindings, adapter, instruction, permissions, and working
directory; only model, effort, fast mode, subagent model, and subagent effort
may change. The next call reapplies both complete model and effort selections,
the optional effective fast-mode boolean, and the optional effective subagent
model and subagent effort. An uncertain retry accepts no tuning overlay and only restores and reports the recorded attempt. Later turns use the current compatible settings.
A Claude player whose primary selection is provider default delegates the resumed
selection to the native SDK, including the `ANTHROPIC_MODEL` override described
above. Set a named model to switch that conversation explicitly.

## Session storage

Both front ends select canonical session manifests and write replay streams in
one directory, shared with embedding hosts. Set the
optional top-level `sessions` key to move that shared store:

```yaml
sessions: ./state/playbook-sessions
```

The value must be a nonempty filesystem path. When the key is absent, the
directory is
`${SPEX_HOME:-$HOME/.spex}/sessions`. An absolute path is
used as given; `~` and `~/...` expand from the home directory, while `~user`
is rejected. Every other value, including a bare relative path such as the one
above, resolves against the primary config file's directory rather than the
invocation directory. A `sessions` value in a `--with` overlay replaces the
primary value, with later overlays winning.

Launch validates that the resolved path can serve as the mode-`0700`, real,
non-symlink session store before selecting a record or starting agent work and
fails closed when it cannot. The non-launching `playbook --list` command still
validates the locator's syntax but does not inspect that directory's filesystem
usability. The resolved locator is launch configuration only: it never enters
a persisted structural or execution projection
([[playbook-cli-78](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-78)]).

## Durable shared configuration

Fresh interactive and headless sessions use the same top-level Captain,
players, role bindings, and playbooks. Both persist the same logical-session
record, shell snapshot, player ledger, normalized catalog, structural agent
envelopes, last-applied tuning, and absolute working directory. A session
created by either front end can reopen through either front end with the same
public UUID. Presentation-only fields are inert headlessly.

An ordinary reopen reads current config and opening overlays, but first
projects them to the stored playbooks and referenced players. An unrelated new
entry cannot enter or invalidate the session. Structural drift fails closed;
compatible model, effort, fast-mode, subagent-model, or subagent-effort
changes apply on the next provider call. Legacy record, shell, runtime-snapshot, and trace schemas are rejected
rather than having role or player identity guessed.

## Upgrading from a retired adapter

Select a supported adapter in the config and start a new session. Adapter
identity is structural, so changing it cannot reopen an existing session.
A stored record whose Captain or player projection names a retired adapter
fails validation. It blocks bare `--continue` from every working directory
using that store and prevents fresh sessions from adopting prior work because
predecessor order cannot be proved. Archive or remove each invalid record from
the store to restore normal discovery.

## External playbooks

`slc playbook my-workflow.md` emits `my-workflow.mjs` beside its artifact
directory. Register it with
`playbook add ./my-workflow.mjs --agent codex --model gpt-6.2-sol`.
The command uses the entry's declared id, command and roles and preserves
the shared Captain. It writes the dedicated agent block under `workflowCaptains.<workflow-id>`. An explicit headless run of its slash command starts a session using that Captain and the workflow's bound players. Nested calls still use the called workflow's existing role bindings. Fresh sessions for other workflows use their own configured Captain or the top-level `captain`. For custom workflow options or handpicked role bindings,
configure the registry under `playbooks`:

```yaml
players:
  my.worker: claude

playbooks:
  my-workflow:
    from: /absolute/path/to/my-workflow.mjs
    roles:
      worker: my.worker
```

```sh
playbook run "/my-workflow perform the task"
```

Importing a legacy `.ts` registry uses Node's native type stripping, available
unflagged on Node 22.18+ and 23.6+; on the older Node versions this
package supports (>= 20.6), compile the registry and point `from` at the
emitted `.js` module instead.

A relative path-shaped `from` is resolved relative to the primary config
file, not the invocation directory; an absolute path is clearest for an SLC
entry emitted in a project working tree.
Before either front end imports a filesystem registry, the shared launcher
checks and, unless `--no-provision` is set, provisions its runtime engine
links as described in [Using the CLI](cli.md#external-playbooks-and-engine-provisioning).

### Modules supplied at launch

A config may leave `playbooks.<id>.from` out when the launch supplies the
module instead, so the shared file names no machine-specific path:

```yaml
playbooks:
  my-workflow:
    roles:
      worker: my.worker
```

```sh
playbook run --module my-workflow=/opt/env/my-workflow.js "/my-workflow perform the task"
```

A supplied module wins over a `from` the file does carry, and it is never
written back to your config files. A playbook with neither is refused before any import:
`playbooks.<id> names no module: set playbooks.<id>.from or supply a module for
<id> (--module <id>=<specifier>)`. A malformed `from` is still refused even
when a module is supplied. Reopening a recorded session needs neither: with
no `from` and no `--module`, it uses the module the session already records.
Otherwise the module so taken — the supplied one, else a present `from` — must
equal the stored module; a present `from` beside a supplied module is checked
for form only
([DR-083](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/083-module-locations-supplied-at-launch.md)).

## Migrating per-playbook players

The former `playbooks.<id>.players` shape made agent configuration and local
workflow roles the same thing. It is removed. For example, this legacy config
gave CODE and REVIEW two separately configured `coder` entries:

```yaml
playbooks:
  code:
    from: '@sublang/playbook/code/registry'
    players:
      coder: { adapter: claude, model: claude-fable-5-2 }
  review:
    from: '@sublang/playbook/review/registry'
    players:
      coder: { adapter: claude, model: claude-fable-5-2 }
      reviewer: { adapter: codex, model: gpt-6-astra }
```

Move each provider agent into the flat top-level map, choose stable IDs, and
bind the local roles explicitly:

```yaml
players:
  dev.coder: { adapter: claude, model: claude-fable-5-2 }
  dev.reviewer: { adapter: codex, model: gpt-6-astra }

playbooks:
  code:
    from: '@sublang/playbook/code/registry'
    roles: { coder: dev.coder }
  review:
    from: '@sublang/playbook/review/registry'
    roles:
      coder: dev.coder
      reviewer: dev.reviewer
```

The launcher intentionally does **not** perform this migration for you. It
cannot know whether the two old `coder` blocks were meant to share one
conversation within a job or remain isolated. Reusing `dev.coder` above
chooses sharing within that job. Using `code.coder` and `review.coder`
would choose isolation. The launcher rejects a surviving per-playbook
`players` block before profile migration, registry preparation, or agent work.

## Migrating direct runs from 6.x

The top-level `run:` block is deliberately rejected rather than silently
ignored or rewritten, because doing otherwise could change the agents after
an upgrade. Re-express `run.captain`, `run.players`, and former `--player`
bindings as top-level stable player blocks and explicit role bindings above;
the old `run.player` catch-all has no shared equivalent, so configure every
required role at `playbooks.<id>.roles.<role>`. Use a `--with` fragment for
temporary compatible tuning changes. Move former `--option` values into their `playbooks.<id>`
block, run from the desired directory instead of passing `--cwd`, enable a
former positional `<from>` as a configured registry, and quote or pipe one
`/command task` Boss message. Replace `resume` and `--last` with `--continue`
or `--session`.

The JSON response is now exactly `{ "sessionId": "…", "reply": "…" }`.
Released direct-run session records are not complete Captain sessions and
cannot be continued by the new host ([[playbook-cli-19](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-19)],
[[playbook-cli-22](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-22)],
[[playbook-cli-28](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-28)]).

## Migrating from `profiles`

Configs written before 3.0.0 carried a top-level `profiles` map. The
launcher rewrites such a config on the next launch — inlining each
profile's settings into the agent that named it, keeping your comments,
and saving the original as `<config>.bak` — then continues. Nothing to
do by hand.

## Using a raw tmux-play config

For a one-off, pass a raw `tmux-play` config explicitly. This bypasses
the seed, composition, and readiness gate, forwarding arguments to
`tmux-play` verbatim ([[playbook-cli-1](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-1)]):

```sh
playbook --config ./tmux-play.config.yaml
```
