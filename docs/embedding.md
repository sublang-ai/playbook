<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# Embedding the runtime in your own host

The playbook runtime is host-agnostic; cligent's `tmux-play` adapter is
one host, and [spex](https://github.com/sublang-ai/spex) (the desktop
app) is another. This guide shows how to wire a playbook runtime into
your own host.

> **Release note:** this guide targets the current semver-stable six-port
> contract; see the [CHANGELOG](https://github.com/sublang-ai/playbook/blob/main/CHANGELOG.md) for migration details.

## The runtime contract

The port and runtime contracts live in the type-only module
[`@sublang/playbook/runtime`](../src/runtime.ts) — a public,
semver-stable surface (`PlayerResult`, `PlaybookPorts`,
`PlaybookRuntime`, `PlaybookSession`, `PlaybookRoleBinding`,
`PlayerCallOptions`, `PlayerSessionStore`, `CaptainCallOptions`, `CaptainResult`,
`PlaybookTraceEvent`, `PlaybookPendingStep`, `PlaybookStepRefusal`,
and `PlaybookRuntimeFactory`) that imports no CODE
or FSM types, so a host satisfies it once and inherits every playbook.
The generated CODE, REVIEW, DECIDE, DEV, BRANCH, PR and INSPECT modules re-export their shared
runtime contract types from their public `playbook` subpaths;
`PlaybookRuntimeFactory` is available from `@sublang/playbook/runtime`.

Generated linked runtimes reuse the XState integration engine exposed
as `@sublang/playbook/xstate-runtime`, including strict JSON
validation, normalized snapshots, quiescence waiting, and the
nested-playbook bridge.

## Constructing a runtime against your own ports

`p-queue` is your host's own dependency here — declare it in your
application's `dependencies` (the same library `@sublang/playbook` itself
depends on) rather than relying on it resolving through the package's
tree, which pnpm's strict linking will not allow.

```ts
import createPlaybookRuntime from '@sublang/playbook/review/playbook';
import type {
  CaptainCallOptions,
  CaptainResult,
  PlaybookPorts,
  PlaybookRoleBinding,
  PlayerResult,
  PlayerSessionStore,
} from '@sublang/playbook/runtime';
import { randomUUID } from 'node:crypto';
import PQueue from 'p-queue';

declare const captainAdapter: {
  run(
    prompt: string,
    options: {
      signal: AbortSignal;
      visibility: 'visible' | 'hidden';
      resume: string | false;
      allowedTools?: readonly string[];
    },
  ): Promise<CaptainResult>;
};

declare const playerAdapter: {
  run(
    playerId: string,
    prompt: string,
    options: { signal: AbortSignal; resume: string | false },
  ): Promise<PlayerResult>;
};

// Roles are local workflow identities. Players are stable provider
// conversations within a root job. Rebuild promptIdentity from the current
// model selection on restore. Use promptModelScope: 'fresh' for a model
// known only for fresh calls, or the role id with promptModelScope: 'none'
// when no model is known.
const roleBindings = {
  coder: {
    playerId: 'team.coder',
    promptIdentity: 'claude-fable-5-2',
  },
  reviewer: {
    playerId: 'team.reviewer',
    promptIdentity: 'gpt-6.1-sol',
  },
} satisfies Readonly<Record<string, PlaybookRoleBinding>>;

// Supply a frame-local role view over this root job's player ledger.
// Equal player IDs share a token within this job.
declare const playerSessions: PlayerSessionStore;

// Construct one host-wide lane and reuse it for every runtime. Passing each
// call's signal to both the lane and adapter cancels queued and active work.
const captainLane = new PQueue({ concurrency: 1 });

async function runCaptain(
  prompt: string,
  signal: AbortSignal,
  options: CaptainCallOptions,
): Promise<CaptainResult> {
  return await captainLane.add(
    () => captainAdapter.run(prompt, { signal, ...options }),
    { signal },
  );
}

const ports: PlaybookPorts = {
  callPlayer: async (roleId, prompt, signal, { resume }) => {
    const binding = roleBindings[roleId as keyof typeof roleBindings];
    if (binding === undefined) throw new Error(`Unknown role: ${roleId}`);
    // `resume === false` starts fresh; a string selects that player's
    // prior backend conversation. Return the adapter's next token; the
    // runtime updates `playerSessions` only after validating this result.
    return await playerAdapter.run(binding.playerId, prompt, {
      signal,
      resume,
    });
  },
  callCaptain: async (prompt, signal, options) => {
    // Forward every option exactly: omission preserves configured tools, while
    // an explicit empty allowlist requests a tool-free call and must fail closed
    // when the adapter cannot enforce it.
    return await runCaptain(prompt, signal, options);
  },
  callJudge: async (prompt, signal) => {
    // Judge work is hidden control work: run it fresh and tool-free.
    const result = await runCaptain(prompt, signal, {
      visibility: 'hidden',
      resume: false,
      allowedTools: [],
    });
    if (result.status !== 'ok' || result.finalText === undefined) {
      throw new Error(result.error ?? 'Judge call failed');
    }
    return result.finalText;
  },
  callPlaybook: async (request, signal) => {
    throw new Error('No nested playbook host configured');
  },
  emitStatus: async (message, data) => {
    /* … */
  },
  emitTelemetry: async ({ topic, payload }) => {
    /* … */
  },
};

const playbookSessionId = randomUUID();

// The factory takes the playbook's configured options and nothing else.
const runtime = createPlaybookRuntime({});

await runtime.init({
  sessionId: playbookSessionId,
  playbookId: 'review',
  rootSessionId: playbookSessionId,
  depth: 0,
  // The absolute folder the playbook works in. Script steps run there; give
  // your player adapter the same one.
  cwd: '/absolute/path/to/project',
  roleBindings,
  playerSessions,
  ports,
});
await runtime.handleBossInput({
  text: 'Review the latest commit against the requested intent',
  signal: new AbortController().signal,
});
await runtime.dispose();
```

## Sessions and traces

Every init-to-dispose lifecycle is one playbook session. Schema-4
`playbook.trace` telemetry carries that immutable ID plus a contiguous
sequence across exact Boss input, judge/player calls, FSM transitions, visible
Captain work, nested playbook calls, status, settlement, and disposal. A
shell-hosted player boundary keeps both identities: `roleId` says which local
workflow role made the call, while `playerId` says which configured player
owned it. The root UUID identifies its conversation scope. A standalone
runtime retains the role without inventing host player identity.

Without `PlaybookSession.playerSessions`, a standalone runtime starts each
local role fresh and privately retains the latest opaque `resumeToken` its
adapter returned. A composing host instead supplies a frame-local
`PlayerSessionStore` view over the root job's ledger and explicit
`roleBindings`. The store's methods receive local role IDs; the view resolves
them to the configured stable player IDs. Equal IDs share one token and
sequential call lane across every frame in that job that names them, while
distinct IDs remain isolated. Child return preserves the latest acknowledged
token for later siblings, including players used only by a returned child.
New roots start with `resume: false`. Answering, retrying, reopening, or
resuming the same job keeps its scope. The shell supplies the scope through
the frame store, so Source and instructions stay independent of the caller.
Captain keeps one session-long conversation across jobs.

Runtime and complete shell snapshots are schema 5. The shared store projects
provider continuations out of nested snapshots and writes logical schema-8
manifests inside schema-9 manifest files.
Checkpoint-bound v2 local hints rehydrate the active job and each retained
job separately. A live root and its retained copy share one consumable hint.
Same-session adoption moves eligible hints to the new root UUID. Last release
clears that job's tokens. Cross-session adoption carries only portable work
and starts provider conversations fresh. Convert earlier sessions with `playbook sessions upgrade`
instead of guessing identity. On a compatible
restore, rebuild `promptIdentity` from the current model selection, so
invocation identity never comes from stale machine state. Trace data and
tokens never enter Boss-visible status text or configured options. Because trace observers do receive opaque resume tokens, persisted
traces should be protected as sensitive data.

For default selections the shared host passes the shell a `discoverModels`
callback backed by Cligent's `discoverAgentModels` in the session working
directory. A literal `default` row names its model through `resolvedModel`.
An unpinned call uses the catalog's `defaultModel`, resolving its row when
available. An unpinned Claude resume can retain a different model, so a
fresh default cannot identify it. Without a known model the prompt names
only the role. These facts never change the selection sent to the adapter.

A script step leaves its record on `playbook.script` telemetry, emitted once
the command exits, at a zero or nonzero status alike:

| Field | Meaning |
| --- | --- |
| `stateId`, `sourceItem` | the step that ran |
| `command` | the command as the shell ran it, every value in place |
| `exitStatus` | the shell's exit status |
| `durationMs` | whole milliseconds from spawn to the shell's exit |
| `output` | the last 16 KiB the command wrote to stdout and stderr, as one text in the order written; stderr alone for a step that keeps its stdout |
| `outputTruncated` | whether earlier output was dropped |

`output` is decoded as UTF-8, with U+FFFD for each invalid sequence and NUL
removed. On a Windows system that has one code page for both its ANSI and OEM
forms — 874, 932, 936, 949, 950, or 1258 — a line that is not UTF-8 is decoded
in that code page instead, so a tool's localized messages stay readable. It
is untrusted text for people: show it as inert text beside the
exit status, and hand it to no agent on the run's behalf. The runtime and the
Captain shell place it in no prompt, machine context, status line, or trace.
`command` is the playbook's own text with the machine's values put in:
show it as inert text too. Where a run ends at a failure terminal and the
last script step of that Boss turn exited nonzero, the Captain shell tells
the session Captain that step's exit status and command, and that the output
is on the session's record for the host — never the output itself — so the
Captain's reply can point the Boss to where the host shows it.

The input of every script step carries `values`, a record from placeholder
name to text, which is empty where the command names no value. The runtime
puts each value in place of `'<name>'`, quotes included, wherever that text
stands in the command, as one single-quoted literal. The value is data only
where the shell reads `'<name>'` as a quoted word, as in `name='<name>'` on a
line of its own: within double quotes, a comment or a here-document it can run
as shell code. Where the record is missing, or a value the command names is
absent, is not a string or holds a NUL, the step fails before anything runs
and leaves no such record.

A step whose input carries `keepStdout: true` returns its complete stdout, at
most 16 KiB of UTF-8 text, as a value of the workflow. Its command writes that
stdout by descriptor: on Linux it cannot open `/dev/stdout` by path. That
value is no part of `output`: it is saved with the step's result and appears
in traces as a player's reply does, so treat it as you treat one.
The event is stored with the session's other telemetry and is not redacted:
`output` holds whatever the command printed, and `command` holds the values
put in at run time. A host that must not retain them drops `command`, `output`,
and `outputTruncated` in its own `emitTelemetry` port. That keeps them out of
the host's own store only: the Captain shell reads `command` from the event
itself, so the Captain is still told it.
A process the command leaves running keeps a working stdout and stderr after
the step, and after the host process exits; what it writes then is discarded.
A stdout that the step keeps is the exception: it closes with the step.

## The working directory

A session has one working directory, given to the engine as
`PlaybookSession.cwd`. `createPlaybookCaptainShell(options, { cwd })` requires
it as an absolute path and sets it on every playbook it starts, nests, restores
or adopts, whatever the process's own directory. Playbook reads nothing from
that folder and starts no program there of its own accord: it need not be a Git
repository. A playbook that works with Git runs `git` in its own steps, so an
absent repository, an existing local change or a missing committer identity is
that playbook's to handle and to report.

Nothing prevents two sessions from working in one folder. A host that wants one
at a time must see to it.

## Doing a step's work outside your program

Your `callPlayer` need not do the work itself. Return `{ status: 'deferred' }`,
with nothing else in it, and hand the step to whoever does it, such as the
agent that called your program or a person. The turn then ends with the outcome
`step`, whose `steps` list every waiting step. Save the run, exit, and let
another process deliver what came back. The playbook's own rules decide what
follows, as for a player of yours, and no playbook needs recompiling.

Every process builds the session the same way and ends its turn the same way:
it saves the new position first and only then hands out the work that
position holds. `ports` and `roleBindings` are those of the
[example above](#constructing-a-runtime-against-your-own-ports):

```ts
import createPlaybookRuntime from '@sublang/playbook/review/playbook';
import type {
  PlaybookRunResult,
  PlaybookRuntime,
  PlaybookSession,
} from '@sublang/playbook/runtime';
import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';

const openSession = (sessionId: string): PlaybookSession => ({
  sessionId,
  playbookId: 'review',
  rootSessionId: sessionId,
  depth: 0,
  cwd: '/absolute/path/to/project',
  roleBindings,
  ports: { ...ports, callPlayer: async () => ({ status: 'deferred' }) },
});

async function handOver(
  runtime: PlaybookRuntime,
  sessionId: string,
  run: PlaybookRunResult,
): Promise<void> {
  if (run.refusal !== undefined) {
    // Nothing changed: correct what you sent and send it again.
    console.error(run.refusal.code, run.refusal.detail);
    return;
  }
  if (run.outcome === 'terminal') {
    console.log(run.stateDescription, run.output);
    await rm('run.json', { force: true });
    return;
  }
  // Save the position before anyone can act on what it holds.
  const snapshot = runtime.exportSnapshot!();
  await writeFile('run.json', JSON.stringify({ sessionId, snapshot }));
  if (run.outcome === 'step') {
    // Give the worker each step's prompt, and its outcomes to choose from.
    for (const { stepId, prompt, outcomes } of run.steps) {
      console.log(stepId, prompt, JSON.stringify(outcomes, null, 2));
    }
  }
  // A question the run now waits on, to answer by its id.
  for (const { questionId, question } of runtime.describe!().pendingQuestions) {
    console.log(questionId, question);
  }
  if (run.outcome === 'failed') console.error(run.error);
}

export async function start(text: string): Promise<void> {
  const sessionId = randomUUID();
  const runtime = createPlaybookRuntime({});
  await runtime.init(openSession(sessionId));
  const run = await runtime.handleBossInput({
    text,
    signal: new AbortController().signal,
  });
  await handOver(runtime, sessionId, run);
}
```

Each entry of `outcomes` has the `outcome` name, its `meaning` and its
`fields`. A field with `from: 'reply'` is the worker's reply itself, so you do
not pass it. Pass a value for each field with `from: 'fields'`, and only for
those.

A later process restores the run, in place of `init`, under the same session
id, options and working directory. It then submits what the worker returned,
or answers a question, and hands over whatever comes next:

```ts
async function resume(): Promise<{ runtime: PlaybookRuntime; sessionId: string }> {
  const { sessionId, snapshot } = JSON.parse(await readFile('run.json', 'utf8'));
  const runtime = createPlaybookRuntime({});
  await runtime.restore!(openSession(sessionId), snapshot);
  return { runtime, sessionId };
}

export async function submit(
  stepId: string,
  outcome: string,
  reply: string,
): Promise<void> {
  const { runtime, sessionId } = await resume();
  const run = await runtime.submitStep!({
    stepId,
    outcome,
    reply,
    // fields: { … } where the outcome asks for any
    signal: new AbortController().signal,
  });
  await handOver(runtime, sessionId, run);
}

export async function answer(questionId: string, text: string): Promise<void> {
  const { runtime, sessionId } = await resume();
  const run = await runtime.answerQuestion!({
    questionId,
    answer: text,
    signal: new AbortController().signal,
  });
  await handOver(runtime, sessionId, run);
}
```

An accepted submission runs the playbook on to its next stop, its script steps
included. Replace the saved snapshot every time, and delete it when the run
finishes. An old one still holds the step you submitted, and submitting to it
repeats the work that followed.

**One call at a time.** `submit` and `answer` each restore the saved snapshot,
make their call and replace the snapshot. For one run, let each finish, from
its restore to its save, before the next begins, whichever of the two it is.
Two that overlap both start from the same snapshot, and the one saved last
discards what the other had accepted. A question can wait beside a step, so
this holds for an answer and a submission as much as for two submissions.

**Refusals.** Any result can carry `refusal`, whose `code` says what was wrong
and whose `detail` is text you can show the worker. The workflow may not admit
an outcome at that moment although the step lists it: that is `not-admitted`.

**Steps that run together.** A playbook such as DECIDE starts two steps at
once, and `steps` lists both. Submit them in any order. The first accepted
submission returns `step` again with the one still waiting, and the run goes
on when both are in; a question one of them asks appears only then. You can
defer one and serve the other yourself.

**Questions.** When the worker needs an answer, it states the step's question
outcome, and the run stops with a pending question, which
`runtime.describe!().pendingQuestions` lists. Answer it by its id with
`answerQuestion`, as `answer` does above. The answer reaches the workflow word
for word, without a judge call, and the next prompt includes it.
`handleBossInput` also takes an answer, but has the judge read it, and while a
step is waiting it refuses any nonblank text with `steps-pending`. Only a
signal that is already aborted comes first: the turn then ends `aborted`, as
it would at any other time.

**How a waiting step ends.** It waits for as long as you keep the snapshot. In
a running runtime it ends when its submission is accepted or when a step
running beside it fails; submitting to it after that returns `unknown-step`.
`dispose()` ends the runtime, which then takes no more calls, and reports the
step as aborted on the trace. Your saved snapshot stays good and still holds
the step, so a process that hands the run over can exit without disposing. To
drop a run, delete the snapshot.

**Nested playbooks.** When a child's turn ends with `step`, return
`{ state: 'suspended', childSessionId }` from `callPlaybook`, and give the
child's result to the parent's `resumePlaybookCall` once it has finished.

Only a player's step can be deferred. The `playbook` command and the hosts of
`@sublang/playbook/session-host` run their players themselves and never defer.

## Sharing the CLI session store

`@sublang/playbook/session-store` provides the shared lifecycle and management
API. Its existing `openSessionStore()` facade remains available for narrow
summary/replay consumers:

```ts
import {
  defaultSessionsDir,
  openSessionStore,
} from '@sublang/playbook/session-store';

const store = openSessionStore(defaultSessionsDir());
const { sessions, skipped } = await store.list();

const sessionId = sessions[0]?.sessionId;
if (sessionId !== undefined) {
  const summary = await store.read(sessionId);
  console.log(summary.sessionId, summary.state, summary.cwd);

  const first = await store.readStream(sessionId);
  const next = await store.readStream(sessionId, {
    afterSeq: first.lastReadableSeq,
  });
  console.log(next.entries, skipped);
}
```

`list()` reports valid summaries and separately reports skipped canonical
manifests with their validation or cutover reason. A summary has exactly
`schemaVersion`, `sessionId`, `state`, `cwd`, and `updatedAt`. A lease-free
`readStream()` returns complete envelopes and `lastReadableSeq` only: it makes
no claim that another process has durably checkpointed the observed bytes or
that its live writer remains complete. An absent stream reads as empty, and
acquiring its lease does not require a manifest; only `read()` requires a
canonical session summary. Pass an absolute path to `openSessionStore()` when
using a directory other than the environment-derived default.

Writing requires the one exclusive session lease. The writer assigns envelope
version and sequence, serializes overlapping appends in invocation order, and
strips provider resume credentials from every accepted record:

```ts
const lease = await store.acquire(
  '4f2c0000-0000-4000-8000-000000009ab1',
);
try {
  await lease.append({ type: 'host_notice', message: 'attached' });
  const status = lease.streamStatus();
  console.log(status);
  if (status.lastReadableSeq !== null) {
    const replay = await lease.readStream();
    console.log(replay.lastReadableSeq, replay.lastDurableSeq);
  }
} finally {
  const finalStatus = await lease.release();
  console.log(finalStatus);
}
```

`streamStatus()` synchronously returns the current live status. If initialization
could not establish a trustworthy whole-stream boundary, it returns
`{ lastReadableSeq: null, lastDurableSeq: null, incomplete: true }`, and
`lease.readStream()` rejects rather than return partial history.
An `append()` suppressed before release by either unavailable initialization or
a numeric incomplete latch resolves `undefined` without recording the supplied
record, so fulfillment alone does not prove persistence.

Always release a successfully acquired lease. Release drains admitted work,
saves newly detected incompleteness and retires ownership. A failed save or
unproved ownership leaves the lease held. The facade owns no presentation;
embedding hosts decide how to display recording failures.

For control flow, a missing canonical manifest from `read()` uses
`Error.code === 'PLAYBOOK_SESSION_NOT_FOUND'`, and a competing live or foreign
lease uses `Error.code === 'PLAYBOOK_SESSION_LEASE_ACTIVE'`. Do not match error
messages or assume those codes for malformed input, unsafe storage, an
indeterminate owner probe, or another storage failure
([[playbook-cli-73](https://github.com/sublang-ai/playbook/blob/main/specs/packages/playbook-cli.md#playbook-cli-73)]).

For complete sessions, use `createSessionStore()` and `openSessionHost()`:

```ts
import { createSessionStore } from '@sublang/playbook/session-store';
import { openSessionHost } from '@sublang/playbook/session-host';

const shared = createSessionStore();
await shared.prepare();
const controller = await openSessionHost({
  store: shared,
  sessionId,
  mode: 'continue',
});
try {
  await controller.handleBossTurn('Continue the recorded work.');
} finally {
  await controller.dispose();
}
```

A new host supplies a validated `SessionExecutionProjection` as `config`, or a
plan from `loadLaunchPlan()`, and the working directory. Resolve a configured
`sessions` path with `resolveLaunchSessionsDir()` and pass that store explicitly.
The controller owns uncertainty, reconciliation, settlement and lease release;
observers receive presentation events or exact appended envelopes through
`onStoredRecord`. Keep the controller open for successive turns.

A fresh session takes over the unfinished runs of the newest settled session in
the same working directory, which rewrites that session's manifest. If your
store also holds sessions that another computer owns, such as copies synced
with Git, pass `mayAdoptFrom` to say which ones it may take over:

```ts
const fresh = await openSessionHost({
  store: shared,
  mode: 'new',
  cwd,
  config,
  mayAdoptFrom: (sessionId) => isOwnedHere(sessionId),
});
```

Return or resolve `true` to admit the session or `false` to skip it for the next
older one. Without the option every session is admitted, as in the CLI.

- The store asks before it takes a lease, and again about the chosen session
  while holding that session's lease. It waits for the answer each time, so
  settle promptly and do not call the lease being opened, which would wait
  forever.
- It asks about every unreadable session in the store, whatever its working
  directory. Return `false` for a session you do not recognize rather than throw.
  Admitting an unreadable session leaves the fresh one empty.
- A session refused at the first question is neither leased nor changed. One
  admitted and then refused keeps its unfinished runs and the fresh session
  starts empty, but it was leased, which may have repaired a torn end of its
  replay log or marked the log incomplete.
- If the callback throws, rejects or returns anything but a boolean,
  `openSessionHost()` rejects and nothing is taken over. The fresh session is not
  created, but its replay folder may remain; remove it with
  `store.delete(freshId)`. Pass your own `sessionId` so that you know the id.

`driveHeadlessCaptainTurn()` does not take this option. `mayAdoptFrom` needs
Playbook 22.0.0 or later: earlier versions ignore it without an error
([session-storage-28](https://github.com/sublang-ai/playbook/blob/main/specs/packages/session-storage.md#session-storage-28)).

`loadLaunchPlan()` and `normalizeLaunchPlan()` accept an optional `modules`
option, a read-only record from playbook id to module specifier. A host that
keeps each playbook installed somewhere of its own hands the module locations
there instead of writing them into the shared config, whose
`playbooks.<id>.from` may then be left out:

```ts
import { loadLaunchPlan } from '@sublang/playbook/session-host';

const plan = await loadLaunchPlan({
  userConfigPath,
  modules: { code: '/opt/env/code/registry.mjs', review: '@sublang/playbook/review/registry' },
});
```

Each enabled playbook takes `modules[id]` ahead of its `from`. An absolute
path becomes a file URL, while a file URL or package specifier is kept; a
relative path is refused, so resolve it against your own working directory
first. On a new launch, a module naming no enabled playbook is refused before
any import; with `selectedMembers`, one for a current playbook outside the
selection is skipped, while one naming no current playbook is still refused.
These loaders hold no stored session record, so they refuse a playbook with
neither a supplied module nor `from`, with or without `selectedMembers`; only
the CLI's reopen of a recorded session falls back to the module that record
holds. The preparation hook, single import, registry checks and the plan's
canonical `from` are unchanged, and a supplied module is never written back to
your config files
([DR-083](https://github.com/sublang-ai/playbook/blob/main/specs/decisions/083-module-locations-supplied-at-launch.md)).

`shared.readLeaseState(sessionId)` reports `active`, `idle` or `unknown` without
changing files. Use it for presentation; mutations still require a lease.

The store reads only schema-9 sessions. It lists a session saved in an earlier
format as skipped with an unsupported reason and leaves its files unchanged;
present it as you choose and point users to `playbook sessions upgrade`, which
converts it by hand. Exclude `.legacy-sessions/`, where that command keeps the
former files, from any sync. A session whose logical manifest is schema 7, a
converted one included, is read as history: it can be listed, read, exported and
deleted, and every act that would continue it or write to it is refused with the
reason in its manifest view. `openSessionHost()` does not discover old profiles.

Captain may answer a player from the original task when it already answers the question and the player's conversation is still held. It reports what it reused, respects later Boss instructions and never sends that original answer twice automatically.

If a process loses the exact stopping point, retry settles the attempt in chat without repeating player work. Files and recorded evidence remain; unrelated saved workflows remain available. This also works when the attempt began from chat or used a custom runtime.

A single recovery entry point handles either a paused step or an uncertain attempt:

```ts
const controller = await openSessionHost({ store: shared, sessionId, mode: 'recover' });
try {
  const record = await controller.read();
  await controller.recover(record?.state === 'uncertain' ? undefined : bossInstruction);
} finally { await controller.dispose(); }
```

For uncertainty it restores the saved position and reports the recorded work using the attempted settings. It runs no player, script or preparation. Boss then chooses an available action or supplies input. Completed results are reused; before repeating unfinished work, Boss must stop any old worker and check outside actions. A runtime without a saved position returns to Captain with work preserved. It never chooses discard. For an already settled pause, `recover(bossInstruction)` requires Boss's instruction or answer and passes it through the same Captain turn as CLI input; an ordinary answer does not force preparation. New input cannot replace an uncertain instruction before recovery.

If a turn fails and leaves this open controller uncertain, dispose it and reopen with `mode:'recover'` before calling `recover()` without new input.

Explicit `mode:'retry'` and `retry()` remain supported. Module-free
`discardSessionUncertain(shared, sessionId)` restores and returns the prior recovery
only when `isUncertainTurnDiscardable(record)` returns true: the turn is uncertain and recorded no step. Use the same exported predicate to enable a Discard control.

`readHistory()` returns readable history and a damaged boundary.
`validate()` separates byte integrity from resumability.
`readManifest()` may return an object of an unknown version; use
`validateSessionManifest()` before interpreting logical schema-8 recovery.
The store reads the schema-9 manifest file; do not parse it as a recovery
snapshot. `exportBundle().manifest` contains its exact bytes, and
`exportBundle().files` lists the session's portable files — the manifest, every
replay segment, referenced blob parts and asset files — relative to `sessionsDir`. Copy that closure as one session unit. The
`replay` result remains its checkpoint-proven logical prefix.

Each manifest, replay segment and blob part is at most 8 MiB. Total retained disk
usage and hydrated memory can exceed that limit. Stop all old writers and upgrade
the CLI and embedded hosts together before creating or converting sessions.
Before saving v2 job hints, stop and upgrade every CLI,
Spex SDK, embedded host, and synced device sharing the store. A sidecar of any
other version is ignored. Missing hints retain saved steps and clarifications. A logical call that already admitted an
exchange records `missing_hint`, while a new player call starts fresh without
a reset. Such a call goes on only when Boss answers it or selects its retry,
whose label names the new conversation.
`playbook sessions upgrade` preserves the original files in `.legacy-sessions/`.
`delete()` removes the
bundle under the shared lease, with the manifest last. Management needs no
playbook module. A coordination-only `acquireManagement()` lease reserves even
an absent ID and never checkpoints or rewrites selected bytes on release.

The [storage contract](https://github.com/sublang-ai/playbook/blob/main/specs/packages/session-storage.md)
defines the files, versions and compatibility rules.

## Closing a stopped run as delivered

Show proved delivery before the stop diagnostic and
available actions. The Captain reply already leads with the bounded delivery
summary, including partial progress. For a structured view, use
`observers[].onRecord` to read the optional `payload.delivery` on
`captain_telemetry` records with topic `playbook.captain.fsm.state`. A stop can
attach it to an ordinary transition or emit a same-mode `delivery-stop` event.
The matching journal `outcome` stores it at `payload.delivery`. Each projection carries `rootSessionId`, the slash
`command`, `complete` and ordered `milestones`. Keep the stop
diagnostic visible and use `rootSessionId` to distinguish stops reported by
the same turn.

Between turns, render `Close /<command> as delivered` only when
`controller.listShellActions()` advertises `close-delivered`. Use the returned label and show it alongside the other
available choices. Eligibility requires an engaged root with a failure-parked
leaf and complete proof for the current request. The shell revalidates the selection.
On Boss's selection, call `await controller.submitShellAction(action.id)` with
the advertised ID. The close makes no model call and repeats no workflow work.

The shared host saves the `delivered` journal ending and clears the closed
root's retained generation in one lease-owned settlement. After durable
acknowledgement it releases, in order, the `playbook.captain.fsm.state` event
with `payload.event: 'delivered'` and `payload.to: 'chat'`, the
`◇ /<command> delivered` status line, and the Captain reply. Observers,
`onStoredRecord` and readable replay receive those success records only after
acknowledgement. Later observer records wait behind the held success records.
A refused selection reports its reason. A disposal, validation, write or
acknowledgement failure suppresses buffered success and reports the error.

Use the settled session returned by `submitShellAction()`, or `read()` on the
reopened controller, to render durable success. Find the `outcome` in
`snapshot.journal` with `payload.ending` equal to `{ kind: 'delivered', delivery }`
and `ending.delivery.rootSessionId` matching the affected root. The latest
complete milestone supplies the proved meaning. The stopped step's diagnostic
stays in history. If acknowledgement
or display is lost after replacement, reopening still exposes that ending,
even with no success record in replay. If replacement never committed, use
ordinary interrupted-turn recovery to restore and report the prior stop.
Recover the display by rereading the session without submitting another close.

Stop older writers and upgrade the CLI, Spex and every embedded host and synced
device sharing the store before any upgraded writer saves a session. An older
reader refuses a schema-8 manifest, and an upgraded one reads a schema-7
manifest as history alone. Finish or give up open work before upgrading.

## Reading the published spec contracts

The compiler definitions and supporting assets ship in the package and are exposed
as a public, semver-stable surface under `@sublang/playbook/slc/*`.
Resolve and read one with `import.meta.resolve` plus `fs`:

```ts
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const url = import.meta.resolve('@sublang/playbook/slc/link.md');
const link = await readFile(fileURLToPath(url), 'utf8');
```

The four specs are [`slc/text2gears.md`](../slc/text2gears.md),
[`slc/gears2fsm.md`](../slc/gears2fsm.md),
[`slc/link.md`](../slc/link.md) — the FSM-to-runtime contract that
`@sublang/playbook/runtime` projects into TypeScript —
and [`slc/prefix.md`](../slc/prefix.md).

Five supporting assets use the same resolution mechanism:

| Asset | Purpose |
| --- | --- |
| [`slc/materialize-link.mjs`](../slc/materialize-link.mjs) | Optional CLI that emits a thin linked module of artifact schema 4 from a supported FSM and JSON descriptor, for an installed engine that lists that schema; see the profiles and invocation in `slc/link.md`. |
| [`slc/scaffold-fsm.mjs`](../slc/scaffold-fsm.mjs) | Optional CLI that initializes an incomplete typed FSM from supported GEARS source. |
| [`slc/prefix-prompts.mjs`](../slc/prefix-prompts.mjs) | CLI that performs the prompt-prefix pass's rewrite of a GEARS package exactly; see the invocation in `slc/prefix.md`. |
| [`slc/experiments/fsm-scaffold-guidance.md`](../slc/experiments/fsm-scaffold-guidance.md) | Opt-in compiler guidance for the initializer, outside ordinary phase discovery. |
| [`slc/slc.pin-inputs.json`](../slc/slc.pin-inputs.json) | SLC semantic-input closures for `gears2fsm`, `prefix`, and `link`, including the prefix tool and, for `link`, the materializer. Other phases use SLC's inline-input discovery. |

What a packaged playbook returns, its own Source states, such as
`reference/pr/playbooks/pr/pr.md`. Execute the `.mjs` helpers with Node and their
documented CLI arguments: their supported public interfaces are their resolvable paths and CLI
contracts. Their JavaScript module exports are internal implementation details
and carry no SemVer compatibility guarantee.
The initializer requires further semantic compilation and verification
before its output is runnable.

## Attachments and captured evidence

The shared host accepts `handleBossTurn({ text, attachments })` as well as a plain
string. Keep the user's text exact. Import uploads through the controller's
existing lease before submitting the turn; portable references contain a content
hash, MIME type, byte count and optional display name, never a machine path.

```ts
const reference = await controller.lease.importAsset({
  path: stagedUploadPath,
  mimeType: 'image/png',
  name: 'Reference screen.png',
});
await controller.handleBossTurn({
  text: 'Compare the running interface with this reference.',
  attachments: [reference],
});
```

An empty text with attachments is accepted, recorded and answered with a host-owned
clarification. It makes no model call and fabricates no instruction. Captain can
then explicitly select the pending attachment IDs for the clarified request.
Omitted selection means only uploads from the current turn. Working engagements
retain selected references, and nested calls inherit their parent's snapshot;
finishing, dismissing or starting unrelated work does not implicitly reuse them.
Captain decisions, judges and closing replies see metadata only. A capable worker
receives the actual selected files; unavailable required evidence fails that call
explicitly, without requiring the controller's provider to support the same media.

Observe the `SessionRecord` union from `@sublang/playbook/session-assets` or
`@sublang/playbook/session-host`. `turn_started.turn.attachments` preserves input
references. A `playbook_evidence` record carries a saved output asset with its turn,
call and player or preparation origin; present it in the main conversation.
Duplicate content is promoted once per call. Native worker `media` events remain
in the worker lane, using `playbook-asset:<assetId>` URIs after persistence. Hidden
controller traffic is never promoted as visible evidence. URI-only native media
is preserved without fetching remote URLs or reading arbitrary local files.

Tool-result output JSON larger than 4096 UTF-8 bytes becomes
`{ type: 'asset_reference', asset }`; retrieve and decode the original JSON when a
user opens its details. Base64 media is stored outside replay lines. An unavailable
or oversized output is reported explicitly instead of being replayed inline.
These host projections do not alter the native agent's own tool-result reasoning.

Use `shared.openAsset(sessionId, reference)` for verified bounded reads and close
the returned reader in `finally`. `shared.readAsset()` reads a whole asset, and
`describeAsset()` looks up a descriptor by ID. The default per-asset maximum is
100 MiB; hosts may impose smaller upload or turn limits. `exportBundle()` returns
exact manifest bytes, the checkpoint's exact replay prefix and verified relative
asset entries. Copy all of them together. Session deletion removes only that
session's asset owner; copies in other owners remain independent. All hosts sharing
the store must support the optional asset inventory before writing it.

For uploads awaiting a session, draft work or direct authoring calls, use
`createAssetStore({ directory })` from `@sublang/playbook/session-assets` under your
own owner lifetime and writer coordination. Its `prepare()` validates ownership
and tightens Git-restored permissions without changing bytes. `copyAsset()` imports
verified content into another owner. `externalizeAgentEvent(store, event)` shares
the same native-media and large-tool-result ingestion boundary with authoring;
it returns the projected event and, for native media, its asset reference. Handle
persistence failures explicitly, and never save the original large payload as a
fallback.

Captured native media also becomes evidence for still-active parent workflows in the same engagement, so a parent can continue reasoning about a child's figure. Newly submitted Boss attachments stay scoped to the addressed worker; neither kind is implicitly inherited by unrelated later work.

Before adopting asset-bearing sessions, upgrade every Playbook CLI and embedded SDK that shares the store and stop all older writers. Older readers tolerating unknown replay records does not make older writers compatible: they may discard additive asset metadata on save.

Accepted visible worker prose also reaches Captain as attributed, quoted observations, separately from completion facts. Reports keep up to 8192 rendered characters each and 24576 across the latest accepted observations, labeling truncated or omitted content; full text stays in the durable replay. Interrupted reporting takes a report from the saved step whose player wrote it, and recovery never reruns a worker merely to recreate its prose.

## Live tool approvals

`openSessionHost` and `createCaptainSessionHost` accept an ephemeral
`approvalHandler(envelope, { signal })` callback. Its exported
`TmuxPlayApprovalRequest` envelope contains the original native `request`, the
persisted `turnId`, the concrete `actorId`, and a fresh `invocationId` for that
working call. Return `allow_once` or `deny`; an application should bind its own
session or draft identity in the callback closure and stop showing a request
when its signal aborts. Hidden control and tool-free calls receive no callback.

The callback is never configuration or model input. Native request/response
events remain historical actor records, and reopening does not make an old
request actionable. Native provider limits and OS dialogs still apply; a tool
approval cannot grant an operating-system permission. Controller disposal denies
pending requests before draining work and releasing the session lease. Without a
handler, adapters retain their native fail-closed behavior.

This callback handles tool consent independently of tool or application names.
Native questions, forms, and URL authentication require separate typed response
transports; a later Boss reply cannot answer a native callback still waiting
inside the current call. A workflow can instead return its declared Boss-question
outcome and resume after a reply, including a request to perform an external
prerequisite. The reply is an acknowledgement; the working agent must check the
prerequisite before claiming that it is satisfied.
