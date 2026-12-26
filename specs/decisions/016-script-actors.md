<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-016: Script Actors

## Status

Accepted (2026-07-17); revised (2026-12-25).
Amended by [DR-019](019-shared-linked-runtime-factory.md), [DR-050](050-pull-request-delivery.md), [DR-106](106-a-script-step-records-its-output.md), [DR-108](108-compiled-gears-is-a-spec-package.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

Every working state a compiled playbook reaches today runs an agent: direct Captain work through `callCaptain`, delegated work through `callPlayer`, nested calls through `callPlaybook` ([slc/gears2fsm.md "Setup"](../../slc/gears2fsm.md#setup)).
Some compiled behaviors need none of that.
A check or a setup step may be a fixed shell command with a success/failure outcome — no judgment, no language, no context.
Running it through an LLM burns tokens and latency on a deterministic action, and makes the playbook's cheapest step its least reliable one.

A Source can state such a command itself, and may need what it prints.
That needs an execution primitive the definitions do not have: a state kind that runs without any agent.

## Decision

### 1. A fourth actor kind: `script`

- GEARS gains an item kind, written `Captain shall run:` with a blockquoted POSIX shell script and exactly two `Results:` guards — first zero exit status, second nonzero ([slc/text2gears.md "Script behaviors"](../../slc/text2gears.md#script-behaviors)).
  It arises only from a command the Source states: `text2gears` emits the script item in every compile, never leaving the step to a player, and a compile that cannot make it so is refused ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
  The compiler infers no command from a step written as prose: such a command would run outside any agent's permissions, and nobody would have written it.
  The script is static apart from `<placeholder>`s relaying runtime values the machine retains; each occupies a single-quoted shell word and binds as a single-quoted literal, so reported text stays data, and the script still reads no conversation and produces no prose ([DR-050](050-pull-request-delivery.md)).
  The runtime binds them: the machine hands over the command as written and its values, and the runtime refuses the step, before it runs, where a value is absent or cannot be a shell word.
- A step whose command the Source states may keep its output as a value of the workflow ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)):
  - the value is the step's complete standard output, kept with the step's saved result and usable wherever a player's reply is;
  - a step whose output cannot be read whole, or exceeds a stated bound, fails, and a partial output never becomes a value.
- `gears2fsm` compiles a script item to a `script` actor invocation with typed `ScriptInput` (`stateId`, `sourceItem`, `command`, `values`, `result`) and discriminated `ScriptOutput` carrying `exitStatus` and, where the step keeps it, its output ([slc/gears2fsm.md "Setup"](../../slc/gears2fsm.md#setup)).
  Script states are not agent-invoking: no `needsBossReply`, no resume registration.
- The shared linked-runtime factory provides the `script` actor implementation, so the linker emits no executor inside a factory-backed module ([DR-019](019-shared-linked-runtime-factory.md)): `sh -c` execution in the session's working directory (§3), mechanical exit-status-to-guard mapping, no player or adjudication, abort by child termination ([slc/link.md "Script execution"](../../slc/link.md#script-execution)).

### 2. Observability without new trace types

- Script execution emits one status line (`Executed script for <stateId> (exit <status>).`) and one telemetry event under the `playbook.script` topic, carrying the command as executed, the step's duration, and a bounded tail of its output for hosts and people ([DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md)).
- No `*.call.*` trace pair is added: trace consumers ([DR-010](010-playbook-session-tracing-and-resume.md)) are unaffected; the FSM transition trace plus the `playbook.script` topic record the step.
- What a script prints enters no machine context, guard, prompt, status line, or trace, except the standard output a step keeps as a value (§1); the diagnostic record of such a step holds its standard error alone ([DR-106](106-a-script-step-records-its-output.md)).

### 3. Contract impact

- The shared engine imports `node:child_process` for its internal `script` actor and uses the existing runtime ports and methods.
- The host gives the working directory with the session, nested ones included, whatever the process's own ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
  A runtime whose machine has a script step refuses a session that names none, and nothing falls back to the process's directory.
  It is no linked option.

## Consequences

- A step whose command its author states costs no agent call: it runs in milliseconds with a mechanical outcome.
- A step written as prose that a fixed command could perform stays an agent's step, slower and costlier, until its author states the command.
- A playbook can read the facts it needs by its own commands and route on them.
- Hosts and trace consumers need no changes; a checker can observe scripted execution through the `playbook.script` telemetry topic and the status line.
- The GEARS item-syntax contract now has four behavior kinds; conformance tooling that parses acting clauses adds one literal form (`Captain shall run:`).
