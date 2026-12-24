<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-129: A headless turn can require that its work succeeded

## Status

Accepted (2026-12-24).
Amends [DR-031](031-shared-captain-session-front-ends.md).

## Context

`playbook run` submits one Boss turn to a Captain session and prints the Captain's reply ([DR-031](031-shared-captain-session-front-ends.md)).
Its exit status reports the turn and nothing of the work [[playbook-cli-18](../packages/playbook-cli.md#playbook-cli-18)]:

| Exit | Meaning for a turn |
| --- | --- |
| `0` | The turn settled and its reply was printed, or `--retry-uncertain` restored a turn and reported it. |
| `1` | The turn could not start: arguments, config, catalog, readiness or setup. |
| `2` | The started turn, its saved record, a lease release or its output failed. |

A turn that leaves a run parked on a failure, one that ends a run at a failure terminal, one whose action was refused and one that leaves a run waiting for Boss's answer all exit `0`.
So does a turn that started nothing: the Captain may answer an unknown command with talk, or ask what a bare one should do.

The command's first form exited `0`, `2`, `3` and `1` for a terminal, a failure, a suspension and an argument error.
It lost that when it became a front end to the Captain session, where a turn may be plain talk and start no run.
The current contract rules the outcome out: `--json` prints `sessionId` and `reply` and no outcome envelope [[playbook-cli-18](../packages/playbook-cli.md#playbook-cli-18)].

A program that starts a run learns its outcome only by reading the Captain's words or the session's stored record.
A shell script or a continuous-integration job that runs a playbook passes when the playbook failed.
The settled record is no full answer either.
It shows a waiting question and an unresolved effect, and a parked failure by the reserved state name `failed`.
A run that ended at a failure terminal leaves the same record as one that succeeded ([DR-048](048-typed-terminal-outcomes.md)).
Only the shell sees the terminal's kind, before it disposes the root run.
A caller that needs it reads the session's trace.

Two designs were weighed.

| Design | Finding |
| --- | --- |
| Every turn exits by where the work stands, `0` where no run is engaged | A breaking change, and `0` would still not mean success: talk, a give-up and a final state with no declared kind all leave no run engaged. |
| A turn exits by its work's result only where the caller asks | No caller of the command changes, and `0` can mean that success was established. |

## Decision

- **The command's contract is unchanged by default.**
  Without the option below, its exit statuses, its stdout and what it saves stay as today.
- **`--require-success` makes the exit say whether the turn's work succeeded.**
  One ordered rule decides for a new turn and for a restored one, and the first matching row holds:

  | Order | Exit | Result | The turn |
  | --- | --- | --- | --- |
  | 1 | `1`, `2` or a signal | none | The command, the host, the saved record or the output failed, or a signal ended the process, as today. |
  | 2 | `4` | `not-succeeded` | The turn's action was refused, failed or was aborted and settled, or the run did not accept Boss's words. An effect stands unresolved or a call is held. An interrupted message never ran, or a position was lost with no record that the run ended. |
  | 3 | `0` | `succeeded` | The root run ended at a success terminal in this turn, or closed as delivered ([DR-117](117-close-a-delivered-run.md)). For a restored turn, the saved progress records that end and gives no ground to think that the turn's action failed. |
  | 4 | `3` | `waiting` | A run stays engaged with no failure, waiting for Boss's answer or next instruction. A turn that only reports on it leaves it so. |
  | 5 | `4` | `not-succeeded` | Anything else: a failure terminal, a final state that declares no kind, a run parked on a failure, a run Boss gave up ([DR-052](052-host-selected-give-up.md)), or talk with no run engaged. |

- A root run that ended keeps its end where an abort arrives with it ([DR-036](036-coherent-abort-settlement.md)), before this rule is applied.
- **A nested call's failure is its caller's to handle.**
  Only the root run's end decides the result ([DR-048](048-typed-terminal-outcomes.md)).
- **A restored turn claims success only without doubt.**
  The saved progress records a root's end and no failure met beside it: that a run switched away from did not close, or that a nested call did not return cleanly.
  A restored turn that ended a root after either therefore exits `4`, though it may have succeeded.
  Saving those failures would change what a session holds without the option, so nothing is added.
- `--require-success` is refused with `--discard-uncertain`, which presents no turn.
- **`--json` names the same result.**
  Under the option the object gains the key `result` beside `sessionId` and `reply`, with the value `succeeded`, `waiting` or `not-succeeded`.
  It carries no playbook id, state id, control result or player output.
- **The shell establishes the result once, for the turn it settles.**
  It alone sees the root run's terminal kind and what a held call still owes.
  The command reads that value and derives nothing from the trace.
- **The result is not saved.**
  It describes the turn that just settled, and the saved record keeps its form ([DR-049](049-portable-session-contract.md)).

## Consequences

- A script or a job passes `--require-success` and branches on a playbook's result.
- No existing caller of the command changes.
  An embedding host that calls `driveHeadlessCaptainTurn()` finds one more member, `result`, in what it returns.
- A caller that continues a waiting run accepts `3` and replies with `--session` or `--continue` under the same option.
- A turn of plain talk with no run engaged exits `4` under the option, after a run that succeeded in an earlier turn too.
  The option asks about this turn's work.
- The option says how the root run ended, not which playbook the Captain chose for the caller's words.
- A run that delivered and then stopped exits `4` while it stays stopped.
  The command gains no way to close it or to give it up.
- A later process cannot learn from the saved record that a run ended at a failure terminal.
  It reads the trace as today, and so does a host that draws each run and each nested call.
- A caller that must prove more than the result, such as the trace of the root run's end, still reads the trace.
