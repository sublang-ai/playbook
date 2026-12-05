<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-114: A Call Continues Until Its Step Has an Outcome

## Status

Proposed (2026-12-05).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-010](010-playbook-session-tracing-and-resume.md), [DR-028](028-empty-ok-result-re-ask.md), [DR-034](034-durable-failure-retry-continuity.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-062](062-pre-existing-changes-are-context.md), [DR-063](063-failures-explain-themselves.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md).

## Context

- A player keeps its provider session across the steps of a run, across a retry, and across a result that ended in error or was aborted; the session is lost only when a successful result carries no token or the provider rejects the one held.
- A retry today is a new invocation of the state from its checkpoint: the same prompt, on that same session, with no word of what went wrong.
- Its re-entry rules protect the repository proof, not the player's context:
  - a new invocation takes a new baseline, and a baseline cannot tell the work the failed call left from changes that were there before it;
  - so a retry is offered only where every boundary since the checkpoint is `unchanged` or restored, and a call that left uncommitted work is fenced behind reconciliation and abandonment, where no player may be called.
- The runtime already speaks to a player again within a step in three places, each with words fixed in advance: the same prompt once more after an empty reply ([DR-028](028-empty-ok-result-re-ask.md)), Boss's answer to a question ([DR-005](005-boss-reply-suspension-path.md)), and the saved request that answers a question for him ([DR-069](069-captain-prepares-step-recovery.md)).
- Where the step may change the repository, the second of these already proves a call of several exchanges: one logical operation keeps its original baseline, and only the cumulative receipt from that baseline proves the outcome ([DR-040](040-outcome-authority-effect-reconciliation.md)).
- The adjudication of a reply is a hidden, tool-free Captain call that must pick a declared outcome or answer that none fits; that answer parks the run for Boss as a runtime defect.
- Each earlier fix handled one more shape of unusable reply: an empty one, a judge reply without a guard, a commit claimed and not made, more than one commit, a commit that carried earlier changes, a judge reply of the wrong shape.
  The Captain can say nothing to a player in any of them.
- A reply such as "subagents are on it and I will report back" fits none of these.
  Claude's runtime starts subagents in the background by default and tells the agent to end its turn while they run; a one-shot run then ends at that turn's result, and the background work ends with it.
- Considered and declined:
  - Boss's approval of each follow-up before it is sent: it needs a kept proposal with an identity, a shell statement, and a published control, for words that only help finish the step as written and whose result is still judged against the declared outcomes and proved by a receipt;
  - a controller action for a follow-up: the controller's domain is closed and has no player surface [[1]], and the adjudication already reads every reply;
  - a list of the kinds of follow-up: every earlier fix was one more kind;
  - composing each follow-up with tools: the adjudication already holds the reply and the declared outcomes, and a look with tools is the preparation's ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md));
  - steering a player in mid-turn, or waiting for its background work: no agent runtime offers the first, and a later turn cannot reattach to work that ended with the earlier one;
  - an unbounded exchange: a player that repeats itself is not moved by more of the same words;
  - standing instructions that Boss writes ahead in configuration: his word in the conversation covers the case until a need shows.

## Decision

### 1. A call is a conversation with one player

- A step's call of a player is one logical operation that stays open until a declared outcome is accepted, or Boss ends it by one of the existing endings.
- It is made of exchanges: one message to the player and the reply to it.
  Each exchange is a call on record as today, with its own prompt, text, and trace entries.
- The repository proof is the one the answered question already has ([DR-040](040-outcome-authority-effect-reconciliation.md)), no longer reserved for it:
  - the operation keeps the baseline observed before its first exchange;
  - a later exchange starts only where the repository is as the previous exchange left it, and otherwise none starts;
  - only the cumulative receipt, from that baseline through the last observation, proves an outcome.
- What the call's own earlier exchanges left in the repository is told to the player as that call's work, and never as changes that were there before it ([DR-062](062-pre-existing-changes-are-context.md)).

### 2. Every reply is read one of four ways

| The reply is | Then |
| --- | --- |
| A declared outcome that the receipt bears out | It is accepted, as today |
| A question only Boss can answer | Boss is asked, as today ([DR-005](005-boss-reply-suspension-path.md), [DR-070](070-captain-relays-player-questions.md)) |
| Not yet an outcome: unfinished or promised work, an empty or malformed reply, a turn that ended in error, a claim the receipt contradicts, work left uncommitted | The Captain follows up, within §4 |
| Beyond words: the repository shows a change no player made, rewritten history, or lost earlier content, or no declared outcome could ever fit | The call parks with that explanation |

- The adjudication makes this reading in its one reply, and where the reading is the third it writes the follow-up there.
  Its answer that no outcome fits is replaced by the third and fourth readings.
- An empty reply and a turn that ended in error are followed up without an adjudication, in fixed words that ask the player to go on with the step and reply with its result.
- A call that returned no result, and a turn that Boss cancelled, are not followed up.
- Where the player's runtime reports that the turn left work running [[2]], the adjudication is told so as a fact about the turn.
- A commit fact still comes only from the receipt, and a structurally invalid adjudication is still corrected once ([DR-089](089-judge-replies-take-the-machines-shapes.md)).

### 3. What the Captain may tell a player

- The scope is one authored instruction, the runtime's for every playbook, and not a list of permitted messages:

  > Tell the player whatever helps it finish this step as its playbook wrote it: what its reply lacks against the outcomes the step declares, what the repository shows that its reply does not, what this run has already established, and that it must finish in this turn and report.
  > Speak as the Captain, never as Boss.
  > Add no work, change no requirement, name no outcome for it to claim, answer no question that is Boss's to answer, and tell it to undo or discard nothing.
  > Where your last follow-up did not change the reply, do not repeat it.
  > Where only a message outside these lines would move the step, say so for Boss instead of writing one.

- A follow-up is carried under the Captain's own mark, after the Boss exchanges ([DR-090](090-every-role-hears-the-boss.md)), and is recorded with its exchange.
- On the player's own session the message is the follow-up alone.
  On a new session it is the step's composed prompt, then what the cumulative receipt shows this call has already done, then the follow-up.
- Boss's own words to an open call reach its player as a Boss exchange, as an answer does, whatever they ask: his instruction is the wider scope.
  The Captain delivers them unchanged and adds nothing to them.
- Every player prompt states, in the block that names its role ([DR-090](090-every-role-hears-the-boss.md)), that its reply ends the call, and that work it leaves running, a subagent or a background command, ends with it.

### 4. Bounded

- After each act from outside the call — its start, a message from Boss, a continuation that Boss, a host, or a preparation starts — the Captain follows up at most twice by itself.
- When that allowance is spent, or the reading is the fourth, the call parks open, and keeps the last reading's account of what is missing.
- Boss's cancellation ends the exchange in progress and starts no other.
- Each exchange is recorded before it starts and again with its result, and the allowance is spent on record before the exchange it pays for ([DR-073](073-durable-step-progress.md)).

### 5. Retry

| What was called retry | Is | When |
| --- | --- | --- |
| Continue | The next exchange of the open call, on the player's own session, carrying the kept account as its follow-up | The session can be resumed |
| Call afresh | The next exchange of the same call on a new session (§3) | The player holds no token or the provider rejected the one held, or the Captain's reading or its preparation finds the fault in what the session has come to hold and says so |
| Run again | The same invocation once more, as today | The step calls no player: a script step, or a direct Captain step |
| Go back | A new invocation of an earlier step, under today's rules | Boss chooses it |

- A parked call advertises its continuation under today's retry identities and labels, and applying one continues the call.
- A new session becomes that player's session from then on, on record with the exchange that opened it.
- A retry of a player step is never a new invocation of its state.
  The rule that a retry needs unchanged boundaries, the restoration of a read-only step, and the fence over a call that left a commit unmade or work uncommitted therefore fall away for that step.
- What stays:
  - receipts, the repository claim, and the journal;
  - the fence where the reading is beyond words, which stays Boss's to reconcile or abandon;
  - the assessment of a saved result without another exchange ([DR-069](069-captain-prepares-step-recovery.md));
  - the refusal of a call whose settings its adapter cannot enforce on the resumed session, which opens no new session ([DR-032](032-explicit-roles-session-players.md));
  - the caution over what a step did outside the repository: no follow-up asks a player to repeat it, and a new session is told that it may already have been done.

### 6. Causes

- A call that parks with its allowance spent has the cause `no-outcome`, whose evidence is the last reading's account.
- `runtime-defect` keeps to a failed invariant of the runtime or host, and no longer names a reply that fits no outcome ([DR-063](063-failures-explain-themselves.md)).

### 7. What changes in the records amended

| Record | Change |
| --- | --- |
| [DR-005](005-boss-reply-suspension-path.md) | Boss's message to an open call continues it as his answer does, with no question pending |
| [DR-010](010-playbook-session-tracing-and-resume.md) | A player's call may go on in a new session, which the ledger then holds for that player, where its own cannot be resumed or the Captain finds the fault in what it holds |
| [DR-028](028-empty-ok-result-re-ask.md) | A player's empty reply, and a player's turn that ended in error, are followed up within the call's allowance, whatever the receipt; the re-ask of a Captain call is unchanged |
| [DR-034](034-durable-failure-retry-continuity.md), [DR-069](069-captain-prepares-step-recovery.md) | A retry of a player step continues its call; the invocation checkpoint serves steps that call no player and steps gone back to |
| [DR-040](040-outcome-authority-effect-reconciliation.md) | The chain of exchanges under one baseline serves every continuation; a reply that fits no outcome is read as §2 states; an open call whose reading is the third is continued, not fenced |
| [DR-062](062-pre-existing-changes-are-context.md) | Within a call, its own earlier work is the call's |
| [DR-063](063-failures-explain-themselves.md) | The closed causes gain `no-outcome`, and `runtime-defect` narrows |
| [DR-073](073-durable-step-progress.md) | The journal records each exchange and the allowance it spends |
| [DR-089](089-judge-replies-take-the-machines-shapes.md) | The adjudication's reply gains the third and fourth readings |
| [DR-090](090-every-role-hears-the-boss.md) | A prompt may carry Captain-marked follow-ups after the exchanges, and its first block states that the reply ends the call |

## Consequences

- A player that replies "subagents are on it" is told, on its own session, that its turn ended that work, and to check what was left, finish in this turn, wait for whatever it starts, and report the step's outcome.
- A commit claimed and not made, and work left uncommitted, are followed up where they parked or were fenced.
- The Captain may misread a reply:
  - a finished reply read as unfinished costs one bounded exchange;
  - an unfinished reply read as an outcome is caught as today, by the receipt for a commit and by the steps that follow;
  - a follow-up can steer only within a step whose outcomes and receipt are not its to change.
- A stubborn failure costs at most two more turns of a player before it parks, where it cost none.
- The session Captain's controller, its closed actions, every compiled playbook, and SLC are unchanged [[1]].
- The change is in the runtime and the shell: the adjudication's instruction and reply, the player prompt's blocks, the continuation of a logical operation, the journal, and the published cause.
- A host sees each follow-up as another call of the same step by the same player, and one new cause; Spex's catalogue of causes gains it.
- The saved logical operation and the journal gain members, so every host sharing a store upgrades together before any writes them ([DR-073](073-durable-step-progress.md)).
- Every call of a parallel cohort is read the same way; its calls are all `unchanged` ([DR-067](067-parallel-proposals-through-the-shared-factory.md)), so only the order of exchanges is new there.
- Cligent can make the unfinished case a fact instead of a reading, by reporting work a turn left running [[2]]; nothing here waits for it.

## References

[1]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/053-recovery-controller-discrimination.md "SLC DR-053: Recovery-capable controller discrimination"
[2]: https://github.com/sublang-ai/cligent/blob/main/specs/decisions/053-a-turn-reports-the-work-it-left-running.md "Cligent DR-053: A turn reports the work it left running"
