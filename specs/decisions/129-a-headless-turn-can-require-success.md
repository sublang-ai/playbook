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
  | 2 | `4` | `not-succeeded` | The turn's action was refused, failed or was aborted and settled, or the run did not accept Boss's words. An effect stands unresolved or a call is held. It reports an interrupted turn whose success the saved progress does not confirm, whatever run it restored. |
  | 3 | `0` | `succeeded` | The root run ended at a success terminal in this turn, or closed as delivered ([DR-117](117-close-a-delivered-run.md)). For a restored turn, the saved progress confirms that end. |
  | 4 | `3` | `waiting` | A run stays engaged with no failure, waiting for Boss's answer or next instruction. A turn that only reports on it leaves it so. |
  | 5 | `4` | `not-succeeded` | Anything else: a failure terminal, a final state that declares no kind, a run parked on a failure, a run Boss gave up ([DR-052](052-host-selected-give-up.md)), or talk with no run engaged. |

- A root run that ended keeps its end where an abort arrives with it ([DR-036](036-coherent-abort-settlement.md)), before this rule is applied.
- **A nested call's failure is its caller's to handle.**
  Only the root run's end decides the result ([DR-048](048-typed-terminal-outcomes.md)).
- **A failure beside the root's end stays the turn's.**
  A run that did not close when Boss switched away from it, a nested run that did not close however it left its caller, and a child's delivery that its caller rejected, still fail the turn after automatic recovery finishes the root.
  A player's stop that automatic recovery repairs does not.
- **A restored turn claims success only on a saved confirmation.**
  A root's end is saved before the turn's action has finished ([DR-073](073-durable-step-progress.md)), so that record alone does not say that the action succeeded.
  A turn run under the option therefore saves one more fact with its uncertain progress, `confirmedCompletionId`, which names the record of the root's successful end.
  The shell saves it after the action has finished with nothing in row 2 against it, and before the closing reply.
  Every row above still applies to the restored turn.
- **A settled report of an interrupted turn exits `0` or `4`, never `3`.**
  Without the confirmation nothing establishes that the interrupted action ended well: a failed close or a failed count leaves the same healthy waiting run as a clean start.
  Such a report exits `4` whatever position it restored, though the run may have succeeded or may wait.
  A later live turn is read by the rule above, and exits `3` where it leaves the run waiting without a failure.
- **Recovery goes by the valid confirmation found in storage.**
  A process lost before the save, a save that fails before it replaces the record, and an attempt run without the option leave none.
  A save that reports a failure after it replaced the record leaves one, and it holds.
- **An interrupted close as delivered is not a success.**
  Its ending is recorded only as the turn settles ([DR-117](117-close-a-delivered-run.md)), so recovery restores the stopped run.
- **The confirmation lasts as long as the uncertain attempt.**
  Settling or discarding the attempt drops it, and an attempt run without the option saves what it saved before.
  An earlier host refuses an uncertain record that holds it, so hosts that share a store upgrade together ([DR-049](049-portable-session-contract.md)).
- `--require-success` is refused with `--discard-uncertain`, which presents no turn.
- **`--json` names the same result.**
  Under the option the object gains the key `result` beside `sessionId` and `reply`, with the value `succeeded`, `waiting` or `not-succeeded`.
  It carries no playbook id, state id, control result or player output.
- **The shell establishes the result once, for the turn it settles.**
  It alone sees the root run's terminal kind and what a held call still owes.
  The command tells the shell that the turn requires success, reads that value and derives nothing from the trace.
- **The result is not saved.**
  It describes the turn that just settled.
  A settled record keeps its form and holds neither the result, the confirmation nor the option ([DR-049](049-portable-session-contract.md)).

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
