<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-115: Boss is told what the ledger proves

## Status

Accepted (2026-12-05).
Amends [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-062](062-pre-existing-changes-are-context.md), [DR-073](073-durable-step-progress.md), [DR-088](088-a-commit-outcome-takes-every-new-commit.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md), [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md).

## Context

- Three reports told Boss what a run did to his repository: the uncommitted changes of his that a commit carried ([DR-062](062-pre-existing-changes-are-context.md) §5), what each step committed ([DR-088](088-a-commit-outcome-takes-every-new-commit.md) §3, [DR-090](090-every-role-hears-the-boss.md) §4), and the commits made before a failure ([DR-089](089-judge-replies-take-the-machines-shapes.md) §3).
- Each read the effect ledger as it stood when a reply was shown, and one counter, the number of boundaries a shown reply had read, stood for what Boss had seen ([DR-073](073-durable-step-progress.md)).
- A call that continues across exchanges ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)) breaks what that design assumed:
  - evidence changes behind the counter: recovery completes a boundary the counter has passed, and a call's cumulative receipt gains and loses paths between replies;
  - replies differ in what they convey: one that relays a question carries no settlement fact, and a direct answer has no result phase;
  - the shell worked out again what the runtime had decided, such as whether an exchange passed its repository check, from members that a later directive clears.
- Each counterexample was met with one more record or exception, and pairwise rules decided which report names a commit.
- The player-call model of [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md) is sound and stays; this decision replaces how its history is reported and delivered.

## Decision

### 1. The runtime records what it decided

- Each physical boundary records the result of the repository check at its exchange's end ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md) §3) as `check`, `passed` or `failed`, written with its receipt in one update and never changed.
- A later boundary of a call that keeps a baseline also records `callReceipt`, the receipt from that baseline to its own observation, so what the call had proved at each exchange is read without the repository.
- That check refuses, as rewritten history, a HEAD that neither equals nor descends from the commit at which the exchange started.
- A boundary completed in recovery records no `check`, and one completed by a release before this decision records neither member: its exchange is unjudged, and only what its receipts prove is known of it.
- No report works that result out again, from a checkpoint, a later baseline, or a receipt's class.

### 2. A fact is what one piece of evidence proves

- Evidence is a boundary with a complete receipt, or a call's complete cumulative receipt, and a fact carries its evidence's identity.
- The facts are a closed set:

| Fact | Evidence that proves it |
| --- | --- |
| New commits | A boundary's own receipt that proves descendant commits, whatever its check found |
| HEAD moved beside work left uncommitted | A boundary that passed its check with HEAD moved and no such proof; only the movement is stated, and no commit is listed or claimed |
| A commit already at HEAD, named as the step's work | The `unchanged` receipt that [DR-088](088-a-commit-outcome-takes-every-new-commit.md) §2 reconciles |
| Boss's uncommitted changes carried into commits | The receipt from the baseline in force that proves descendant commits, at a boundary that passed its check or whose own receipt proves them too |
| What a finished call's exchanges did not prove | The call's cumulative receipt, for the commits and paths that no boundary of the call established |

- A fact is read from the ledger alone, by one rule, and nothing about it is stored elsewhere.
  Evidence that is durable therefore yields the same fact under the same identity in the process that saved it, in a successor, and after recovery completes a boundary in place.
- A carried change is stated against the commit or range of commits its receipt proves, never a narrower one, and once for a call, by the earliest evidence that proves it.
- A commit is told as its exchange proved it, apart from whether the step completed.
  The turn's result tells completion, and a call completed without a further exchange, as by the assessment of its saved result, tells only what its exchanges did not.
- A movement of HEAD that proves no commit and did not pass its check, refused or unjudged, is no fact; it stays an unresolved effect ([DR-040](040-outcome-authority-effect-reconciliation.md) §4).

### 3. The shell records what Boss was told

- The shell keeps `toldEvidence`, the identities of the evidence whose facts an acknowledged reply told, in place of the boundary counter and the per-call records beside it.
- The facts owed are those of all evidence it does not name, wherever that evidence lies in the ledger.
- A reply offers the evidence of the facts it carries, the host acknowledges the reply once it has presented it, and only then is that evidence told.
- The shell always exports `toldEvidence`, empty where nothing is told, and a ledger moved to a new session takes its source's with it.
- A cancelled reply, a prompt that carried the fact, a turn without a reply, a progress write, and a process that ends before the acknowledgment is durable leave the fact owed.
  The next reply tells it again: a line shown twice is preferred to a fact never shown.
- The interactive front end acknowledges after its reply is released, in one further write that changes nothing else of its settled record but its update time, and an application acknowledges after its own presentation.
  The headless command alone acknowledges earlier, in the settled record that precedes its one write to stdout, because it has retired its lease by then.

### 4. Every reply tells the same way

- Every reply the shell presents — closing, question-relaying, direct, command, failure, fallback, give-up, and interrupted-report alike — appends one deterministic line for each fact owed, in ledger order: a mark for a commit fact, and for a carried change its statement, which stays English ([DR-090](090-every-role-hears-the-boss.md)).
- This revises [DR-090](090-every-role-hears-the-boss.md) §4: a step's one new commit is always appended as `✓ <commitOid> ⎇ <branch>`, whether or not a model's reply also names it, so no rule rests on what a model wrote or on the kind of a reply.
- A model's reply that relays a pending question adds no settlement fact ([DR-070](070-captain-relays-player-questions.md)) and names no commit itself; the appended line tells it.
- Where a model composes the reply from settlement facts, each fact's statement joins them as before, and a reply the shell composes that lists a statement carries no second line for it.
- One statement and one mark for each kind of fact replace the separate forms for a completed step, an unfinished call, and a failed turn.

### 5. State is stated again, and a fact is told once

- Unresolved effects, the failure line, and the available controls are state: each reply that carries them states them as they then stand, so a hold that still stands is shown again.
- A fact is an event: it is told once, whatever state names the same commit, and no report leaves a commit out because another names it.

## Consequences

- One rule explains the cases the earlier reports missed:
  - a path proved carried, its reply cancelled, and then taken out of the committed tree is still owed, as its boundary's evidence is untold;
  - a completed step's commit reaches Boss in the reply that relays the next step's question, as the shell appends its line to every reply;
  - an exchange that committed beside uncommitted work is told from its recorded check, although a fresh directive cleared its call's checkpoint;
  - HEAD moved onto a commit the call did not make proves no carried path and no commit, as that exchange failed its check and its own receipt proves nothing;
  - a boundary completed in recovery after a reply passed it is evidence not yet told, so its commit and paths are owed.
- A commit can appear twice in one reply, as a fact's line and in an unresolved-effect entry or a model's sentence, and a line can repeat after a process ends between presentation and the durable acknowledgment.
- A call's commits are told as its exchanges make them and are not stated again when its step completes; a movement told at one exchange is told as a commit only once the call's cumulative receipt proves it.
- Acknowledgment joins the host contract: a host that presents replies and never acknowledges them is shown every fact owed again in each reply.
- A headless reply whose write to stdout fails, or whose process ends before that write, after its record is settled leaves the reply, its lines included, in the session's replay record alone, as it always left the reply itself; an acknowledgment after that write would need the lease the command has already retired.
- A snapshot from an earlier release is read by its counter: what lay before it counts as told, except the boundaries of a call whose cumulative receipt the counter had not passed, whose facts are told once more at most.
  It cannot tell a boundary that the counter passed while incomplete and that recovery completed before this release first restored it; that boundary counts as told.
- The effect ledger gains two optional members and the shell snapshot exchanges two members for one, so hosts that share a session upgrade together ([DR-073](073-durable-step-progress.md)).
