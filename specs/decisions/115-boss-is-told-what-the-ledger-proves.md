<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-115: Boss is told what the ledger proves

## Status

Accepted (2026-12-06); revised (2026-12-07).
Amends [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-062](062-pre-existing-changes-are-context.md), [DR-073](073-durable-step-progress.md), [DR-088](088-a-commit-outcome-takes-every-new-commit.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md), [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md).
Amended by [DR-117](117-close-a-delivered-run.md).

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
- A later boundary of a call that keeps a baseline also records `callReceipt`, the receipt from that baseline to what was observed after its own exchange, so what the call had proved at each exchange is read without the repository.
- The repository check refuses, as rewritten history, a HEAD that neither equals nor descends from the commit at which the exchange started.
- A boundary whose commit outcome the reconciler resolved by the commit already at HEAD ([DR-088](088-a-commit-outcome-takes-every-new-commit.md) §2) records that commit as `namedCommit`, written before the outcome is delivered and never changed.
- A boundary completed in recovery records no `check`, and one completed by a release before this decision records none of these members: its exchange is unjudged, and only what its receipts prove is known of it.
- No report works a result out again, from a checkpoint, a later baseline, a receipt's class, a final text, or a candidate.

### 2. A fact is what one piece of evidence proves

- Evidence is of three kinds, each named under its own kind: a boundary's complete receipts, a call's complete cumulative receipt, and a boundary's `namedCommit`.
- Each piece of evidence is written whole in one update and never changed, so what an identity proves is the same before and after it is reported.
- The facts are a closed set:

| Fact | Evidence that proves it |
| --- | --- |
| New commits | The earliest of a call's receipts that proves them: a boundary's own receipt, whatever its check found, or its `callReceipt` at a boundary that passed its check or whose own receipt proves commits too |
| HEAD moved with no such proof | A boundary that passed its check with HEAD moved and no such proof; only the movement is stated, with work left uncommitted where its after observation holds any, and no commit is listed or claimed |
| A commit already at HEAD, named as the step's work | The boundary's `namedCommit` |
| Boss's uncommitted changes carried into commits | The receipt from the baseline in force that proves descendant commits, at a boundary that passed its check or whose own receipt proves them too |
| What a finished call's exchanges did not prove | The call's cumulative receipt, for the commits and paths that no boundary of the call established |

- A fact is read from the ledger alone, by one rule, and nothing about it is stored elsewhere.
  Evidence that is durable therefore yields the same fact under the same identity in the process that saved it, in a successor, and after recovery completes a boundary in place.
- A fact claims no more than its evidence: commits proved where the boundary or an earlier one of its call records no check are stated as gained by the repository after the step started, their maker not shown, since a boundary completed in recovery cannot tell the player's commit from one made after its process ended.
- A commit and a carried change are each stated once for a call, by the earliest evidence that proves them, and a carried change against the commit or range of commits its receipt proves, never a narrower one.
- A commit is stated as its exchange proved it, apart from whether the step completed.
  The turn's result tells completion, and a call's completion states only what its exchanges did not, as for a call that an earlier release ran.
- A movement of HEAD that proves no commit and did not pass its check, refused or unjudged, is no fact; it stays an unresolved effect ([DR-040](040-outcome-authority-effect-reconciliation.md) §4).

### 3. A fact is reported when its turn settles

- The shell keeps `reportedEvidence`, the identities, by kind, of the evidence whose facts a settled reply carried, in place of the boundary counter and the per-call records beside it.
- The facts owed are those of all evidence it does not name, wherever that evidence lies in the ledger.
- A fact counts as reported when its line, or the statement a reply the shell composed lists in its place, is included in the final Boss reply and that reply's turn settles durably: the settlement of that turn names its evidence, decided once and read alike every time.
- Saving progress, or settling an interrupted turn without that reply, leaves the fact pending, and the next reply carries it.
- A crash after settlement can prevent display and does not trigger automatic redelivery.
  No host acknowledges a display, and this decision promises nothing about what a screen showed.
- A ledger moved to a new session takes its source's reported evidence with it, into the target's record and into the running shell before its first reply.
- A record from an earlier release is read by the counter of its last settled snapshot, against that snapshot's own ledger and before any recovery changes it, so a boundary that an interrupted turn or the upgrading host itself completed is still owed.

### 4. Every reply reports the same way

- Every reply the shell presents — closing, question-relaying, direct, command, failure, fallback, give-up, and interrupted-report alike — appends one deterministic line for each fact owed, in ledger order: a mark for a commit fact, and for a carried change its statement, which stays English ([DR-090](090-every-role-hears-the-boss.md)).
- This revises [DR-090](090-every-role-hears-the-boss.md) §4: a step's one new commit is always appended as `✓ <commitOid> ⎇ <branch>`, whether or not a model's reply also names it, so no rule rests on what a model wrote or on the kind of a reply.
- A model's reply that relays a pending question adds no settlement fact ([DR-070](070-captain-relays-player-questions.md)) and names no commit itself; the appended line reports it.
- Where a model composes the reply from settlement facts, each fact's statement joins them as before, and a reply the shell composes that lists a statement carries no second line for it.
- One statement and one mark for each kind of fact replace the separate forms for a completed step, an unfinished call, and a failed turn.

### 5. State is stated again, and a fact is reported once

- Unresolved effects, the failure line, and the available controls are state: each reply that carries them states them as they then stand, so a hold that still stands is shown again.
- A stopped run's delivery summary is also state: it can name a previously reported commit and does not change which events are owed ([DR-117](117-close-a-delivered-run.md)).
- An unresolved-effect entry names no maker of a commit or change, as its evidence proves no ownership.
- A fact is an event: it is reported once, whatever state names the same commit, and no report leaves a commit out because another names it.

## Consequences

- One rule explains the cases the earlier reports missed:
  - a path proved carried, its reply cancelled, and then taken out of the committed tree is still owed, as its boundary's evidence is not reported;
  - a completed step's commit reaches Boss in the reply that relays the next step's question, as the shell appends its line to every reply;
  - an exchange that committed beside uncommitted work is reported from its recorded check, although a fresh directive cleared its call's checkpoint, and its commits by the first later exchange whose `callReceipt` proves them, although the call never finishes;
  - HEAD moved onto a commit that does not descend from where the exchange started proves no carried path and no commit, as that exchange failed its check and its own receipt proves nothing;
  - a boundary completed in recovery after a reply passed it is evidence not yet reported, so its commits and paths are owed.
- A commit can appear twice in one reply, as a fact's line and in an unresolved-effect entry or a model's sentence, and a movement reported at one exchange can be followed by the line of the commits it made.
- A call's commits are reported as its exchanges prove them and are not stated again when its step completes.
- No host carries a delivery duty: a reply whose turn settled and whose process ended, or was signalled once that settlement was exported, before displaying it is not repeated, while a settlement write that reports failure leaves whichever complete record survived: the earlier one, from which the turn's facts are carried again, or the settled one, which counts them as reported although its reply was withheld.
- A descendant commit that someone else made while a live exchange ran is still stated as the step's, as cooperative observation cannot tell it apart.
- Declined: an acknowledgment after display, which needs a second durable write in every host, an identity for each reply, and a rule for each way that write can fail, to guard a window in which the reply itself was always lost.
- A snapshot from an earlier release counts what lay before its counter as reported, except a boundary still incomplete when it was written and the boundaries of a call whose cumulative receipt the counter had not passed, whose facts are reported once more at most.
  What an earlier release's own process recovered before it wrote that counter is not knowable and counts as reported.
- The effect ledger gains three optional members and the shell snapshot exchanges two members for one, so hosts that share a session upgrade together ([DR-073](073-durable-step-progress.md)).
