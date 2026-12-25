<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-128: Git belongs to the playbooks that need it

## Status

Proposed (2026-12-24).

## Context

Playbook compiles a procedure written in plain language into a workflow and runs it.
Nothing in that purpose is about Git.
Yet every step a player performs must declare what it does to a Git repository, and the engine accepts no reply without a repository receipt [[playbook-runtime-50](../packages/playbook-runtime.md#playbook-runtime-50)], [DR-040](040-outcome-authority-effect-reconciliation.md).
A player that writes a report file and commits nothing cannot finish its step.
The `git` program must be installed for a conversation that runs no playbook.
Retry, follow-up, recovery and the reports to Boss all rest on repository evidence.

The repository check is itself a procedure: note a starting point, let the player work, look again, compare, decide.
It runs inside the runtime, beside the authored workflow and out of its author's sight.
BRANCH and PR already perform much of their Git and GitHub work as their own script steps [DR-050](050-pull-request-delivery.md), [DR-122](122-pr-follows-github.md).

## Decision

### The runtime

- **The language, the compiler definitions, the engine and the shared host know nothing of a repository.**
  A player's step declares no repository outcome.
  The runtime makes no observation, keeps no receipt, takes no claim and reports no repository fact.
  Launching and running need no `git` program.
  The host gives every step the session's working directory, whatever the process's own.
- **The runtime answers for what it ran, not for what that changed.**
  It knows which steps and exchanges started, which replies it saved and which results it accepted, each saved before the next act [DR-073](073-durable-step-progress.md).
  From that record alone it decides what may happen without Boss:

  | Act | Allowed by itself |
  | --- | --- |
  | Use an accepted result, or judge a saved reply again | Always: neither calls the player |
  | Ask the same player to go on, in the same conversation, after a reply of its that was saved | Within today's bounds [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md) |
  | Send a step's instruction after an exchange that ended with no saved reply, or to another conversation | Never: Boss chooses |
  | Run again a script step that had started and has no saved result | Never: Boss chooses |

  A step the Captain performs itself with tools is held to the rows for a player's.
  A saved reply not yet judged is kept until it is judged or replaced, also past the end of its turn.
  Where its step has no saved place to go on from, as a member of a parallel group has none, it is kept for the report alone.
- **What a player said is shown on the saved reply's own authority.**
  A report of a worker's reply needs no repository evidence.

### The script step

- **A Source can state a command to run and keep its output as a value of the workflow.**
  Such a step is run by the runtime in every compile, never left to a player or to an optional pass; a compile that cannot make it so is refused.
  The optimize pass still derives script steps from prose where a compile asks for it [DR-016](016-script-actors-and-optimize-pass.md).
- **The value is the step's complete standard output.**
  A step whose output cannot be read whole, or exceeds a stated bound, fails; a partial output never becomes a value.
  The value is kept with the step's saved result and is usable wherever a player's reply is.
  It is apart from the output recorded for diagnosis [DR-106](106-a-script-step-records-its-output.md), which for such a step records standard error alone.
- This is the one means added.
  With it a playbook reads the facts it needs and keeps them across questions and restarts.

### The playbooks

- **A playbook that needs Git does its Git work in its own steps.**
  It observes and checks with script steps and routes on what they find.
  What counts as success is its own to state.
  Scripts that several playbooks share live with those playbooks.
- **An observation is kept apart from the judgment of it**, so that a repeated judgment reads the same observation.
- **A playbook that sends a player back after a failed check bounds that loop itself** and keeps the observation it started from.
- **The reference playbooks keep these guarantees by their own steps, and return what they return today:**

  | Rule | Holds for |
  | --- | --- |
  | A step that must commit is accepted on one or more new commits after the revision observed before it, where every change uncommitted before it is still there or is in those commits, as it was or built upon, and nothing new that Git sees is left uncommitted | CODE's phases, DECIDE's synthesis, a REVIEW fix that commits |
  | A step that must change nothing leaves the revision, the index and the files as observed before it | DECIDE's proposals, REVIEW's Reviewer steps and a fix that rejects every finding, the player steps of BRANCH and PR, DEV's planning, INSPECT where there is a repository |
  | A revision a playbook returns or pins is the one observed, never the one reported | REVIEW, BRANCH, PR, and the commit of every committing step |
  | A folder with no repository, or a repository with no commit, gets an empty first commit, with staged content kept | CODE, DECIDE |
  | An existing commit is required | BRANCH, REVIEW, PR |

- **PR and DEV declare their delivery milestones in their own Sources** [DR-117](117-close-a-delivered-run.md); the compiler definitions name no playbook.
- **Retired:** acceptance of a commit already present that the player's text names [DR-088](088-a-commit-outcome-takes-every-new-commit.md).
  A revision observed before the step and kept across a retry covers a commit made during the step.
  Work already committed when the step first began no longer satisfies a step that must commit.
- **These playbooks assume they are the only writer in their worktree while they run.**
  Nothing enforces it.

## Consequences

- A playbook may leave files uncommitted, work where there is no Git, or use another tool, with no word about Git.
- The reason a run stopped, and what counts as success, can be read in the playbook.
- A playbook checks where it has steps.
  Within a player's step, and while a step waits for Boss, nothing checks.
  A later step can find some of what went wrong there; it cannot prevent it.
  These are given up:

  | Given up | What it allowed the runtime to do |
  | --- | --- |
  | A look at the repository before a player continues after Boss's answer | Hold a call that kept a starting point when files changed during the wait |
  | A look between the exchanges of one step | Stop a player that rewrote its own commit or moved to another branch |
  | One claim per worktree | Keep the overlapping calls of cooperating sessions out of one worktree |
  | Going on within a turn on repository evidence | Send a failed exchange's instruction again by itself where the repository showed no change |
  | Correction within the same call | Tell a player that the repository contradicts its reply; the playbook routes back to it |
  | Commits listed for Boss by the shell | Report commits whatever the playbook says, also for a run that stopped midway; a playbook's result and milestones report what it established [DR-117](117-close-a-delivered-run.md) |
  | Unresolved effects and their controls | Fence a run until Boss reconciled or abandoned a change of unknown origin |

- The change is breaking: a new artifact schema, artifacts compiled again, and the repository members gone from the public types, the session record, the failure causes and the controls.
  It lands as one switch: no version runs both contracts.
- A session saved under the earlier contract keeps its history and can be read.
  It cannot be continued, restored or adopted.
- On acceptance the records that define the repository check are rewritten or removed with their items, and [DR-016](016-script-actors-and-optimize-pass.md) and [DR-106](106-a-script-step-records-its-output.md) admit the kept output.
