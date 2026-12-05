<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-114: A Call Continues Until Its Step Has an Outcome

## Status

Proposed (2026-12-05).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-028](028-empty-ok-result-re-ask.md), [DR-034](034-durable-failure-retry-continuity.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-062](062-pre-existing-changes-are-context.md), [DR-063](063-failures-explain-themselves.md), [DR-067](067-parallel-proposals-through-the-shared-factory.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-088](088-a-commit-outcome-takes-every-new-commit.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md).

## Context

- A player keeps its provider session across the steps of a run, across a retry, and across a result that ended in error; the session is lost only when a successful result carries no token, the provider rejects the one held, or Boss's cancellation drops the hint of a result that was not accepted ([DR-036](036-coherent-abort-settlement.md)).
- A retry today is a new invocation of the state from its checkpoint: the same prompt, on that same session, with no word of what went wrong.
- Its re-entry rules protect the repository proof, not the player's context:
  - a new invocation takes a new baseline, and a baseline cannot tell the work the failed call left from changes that were there before it;
  - so a retry is offered only where every boundary since the checkpoint is `unchanged` or restored, and a call that left uncommitted work is fenced behind reconciliation and abandonment, where no player may be called.
- The runtime already speaks to a player again within a step in three places, each with words fixed in advance: the same prompt once more after an empty reply ([DR-028](028-empty-ok-result-re-ask.md)), Boss's answer to a question ([DR-005](005-boss-reply-suspension-path.md)), and the saved request that answers a question for him ([DR-069](069-captain-prepares-step-recovery.md)).
- Where the step may change the repository, the second of these already proves a call of several exchanges: one logical operation keeps its original baseline, and only the cumulative receipt from that baseline proves the outcome ([DR-040](040-outcome-authority-effect-reconciliation.md)).
- The adjudication of a reply is a hidden, tool-free Captain call that must pick a declared outcome or answer that none fits; that answer parks the run for Boss as a runtime defect.
  It is a fresh call that is given the player's latest text and the declared outcomes, and nothing of the repository or of an earlier exchange.
- Every step that calls a player can ask Boss: the compiler adds the asking outcome and its wait to each one ([DR-038](038-universal-run-resumption.md)).
- The working calls of a parallel state run as one cohort in which a member's failure cancels its siblings ([DR-067](067-parallel-proposals-through-the-shared-factory.md)).
- Each earlier fix handled one more shape of unusable reply: an empty one, a judge reply without a guard, a commit claimed and not made, more than one commit, a commit that carried earlier changes, a judge reply of the wrong shape.
  The Captain can say nothing to a player in any of them.
- A reply such as "subagents are on it and I will report back" fits none of these.
  Claude's runtime starts subagents in the background by default, and what becomes of such work when the turn ends is each provider's: a one-shot Claude run kills the tasks it held its result for [[2]], and OpenCode may deliver delayed work to the same session later [[3]].
- Considered and declined:
  - Boss's approval of each follow-up before it is sent: it needs a kept proposal with an identity, a shell statement, and a published control, for words that only help finish the step as written and whose result is still judged against the declared outcomes and proved by a receipt;
  - a controller action for a follow-up: the controller's domain is closed and has no player surface [[1]], and the adjudication already reads every reply;
  - a list of the kinds of follow-up: every earlier fix was one more kind;
  - composing each follow-up with tools: the adjudication already holds the reply and the declared outcomes, and a look with tools is the preparation's ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md));
  - steering a player in mid-turn, or waiting for its background work: no agent runtime offers the first, and none promises that a later turn can reach work an earlier one left;
  - an unbounded exchange: a player that repeats itself is not moved by more of the same words;
  - standing instructions that Boss writes ahead in configuration: his word in the conversation covers the case until a need shows;
  - a new session opened on the Captain's judgment that the old one's content is at fault: the accepted records permit a fresh attempt only on a definite rejection ([DR-049](049-portable-session-contract.md)), a reading without tools cannot establish that fault, and a session that keeps failing stays Boss's to end.

## Decision

### 1. A call is a conversation with one player

- A step's call of a player is one logical operation that stays open until a declared outcome is accepted, or Boss ends it by one of the existing endings.
- The machine stays at the step while its call is open, and advances only on an accepted outcome.
- A call is made of exchanges: one message to the player and the reply to it.
  Each exchange is a call on record as today, with its own prompt, text, and trace entries.
- The repository proof is the one the answered question already has ([DR-040](040-outcome-authority-effect-reconciliation.md)), no longer reserved for it: the operation keeps the baseline observed before its first exchange, and only the cumulative receipt, from that baseline through the last observation, proves an outcome.
- What the call's own earlier exchanges left in the repository is told to the player as that call's work, and never as changes that were there before it ([DR-062](062-pre-existing-changes-are-context.md)).
- Two decisions stay apart: the runtime decides whether another exchange may start (§2), and the Captain decides only what a reply is and what to say (§3, §4).

### 2. The runtime decides whether an exchange may start

- The runtime judges its own repository evidence when an exchange ends, before its reply is read, and again before the next exchange starts, whoever asks for that exchange: the Captain's follow-up, the runtime's fixed words, Boss's message, a retry, or a prepared continuation.
- A call goes on, to a reading or to another exchange, only where all of these hold:
  - the exchange that ended has a complete after observation;
  - from the call's baseline, that observation shows only what this call may do: commits that descend from the baseline and changes in the worktree, and those only where the step declares an outcome that changes the repository;
  - it shows no rewritten history, no change another party made, and no loss of content that was there before the call;
  - the repository still equals it, and, where the step may change the repository, HEAD still names the branch that observation recorded ([DR-090](090-every-role-hears-the-boss.md)).
- Otherwise nothing is read and no exchange starts: the call is held behind unresolved effects as today, under today's causes, with reconciliation and abandonment Boss's to select ([DR-040](040-outcome-authority-effect-reconciliation.md)).
- A call so held goes on only once the runtime has verified that the repository again equals the last of the call's observations that passed this check, its baseline where none did: after the restoration a preparation makes and records for a step that may change nothing, as today ([DR-069](069-captain-prepares-step-recovery.md)), or where the reconciliation Boss selects observes it so, restoring nothing itself ([DR-040](040-outcome-authority-effect-reconciliation.md)).
  Its next exchange then starts under the same baseline and receipt, and tells the player that the repository was returned to that state.
  The reply of the exchange that failed the check stays unread and unaccepted.
- A message from Boss to a call so held starts no player, and the Captain tells him why and what the run advertises.
- A player's own unfinished work passes: a commit not yet made, or edits not yet committed, in a step that may change the repository.
- The Captain's reading has no part in this check and cannot waive it.

### 3. The Captain reads each reply

| The reply is | Then |
| --- | --- |
| A declared outcome that the receipt bears out | It is accepted, as today |
| A question only Boss can answer | Boss is asked, as today ([DR-005](005-boss-reply-suspension-path.md), [DR-070](070-captain-relays-player-questions.md)) |
| Not yet an outcome: unfinished or promised work, a malformed reply, a claim the runtime's finding contradicts, work left uncommitted | The Captain follows up (§4) within §5, or, where no message that §4 allows would move the step, writes none and the call stops with that account (§5) |
| One that no declared outcome can fit, whatever more the player does | The call parks open with that account (§5) |

- The adjudication makes this reading in its one reply, and where the reading is the third it writes the follow-up there.
  Its answer that no outcome fits is replaced by the last two readings.
- A question suspends the call wherever §2 lets it go on, whatever the call has already committed or edited: the call waits open, Boss's answer is its next exchange, and the cumulative receipt keeps what was done before the question.
- It stays a fresh, tool-free call, and is given bounded evidence:
  - the step's instruction as the player received it, and the declared outcomes;
  - this call's exchanges in order, each message and each reply, follow-ups included;
  - the run's exchanges with Boss;
  - the runtime's finding from the cumulative receipt, as facts: the commits the call made, whether it left work uncommitted, and whether the step may change the repository;
  - the work the player's runtime reported that the turn left running, where it reported any [[2]];
  - what is left of the call's allowance in this turn (§5).
- The reading decides no repository fact: an outcome's effect is still proved by the receipt alone.
- The runtime itself follows up, in fixed words and without a reading, each at most once in a call in one turn of Boss:

  | After | The fixed words |
  | --- | --- |
  | An empty reply | Ask the player to go on with the step and reply with its result |
  | A reading that chose an outcome whose effect the receipt contradicts | State the runtime's finding and ask for the step's result |

- A turn that ended in error, a call that returned no result, and a reply that is empty again are neither read nor followed up: the call stops under today's cause and its evidence (§5).
- A turn that ended aborted, by Boss's cancellation or as its provider reported it, is neither read nor followed up (§5).
- A structurally invalid adjudication is still corrected once ([DR-089](089-judge-replies-take-the-machines-shapes.md)).

### 4. What the Captain may tell a player

- The scope is one authored instruction, the runtime's for every playbook, and not a list of permitted messages:

  > Tell the player whatever helps it finish this step as its playbook wrote it: what its reply lacks against the outcomes the step declares, what the supplied evidence shows that its reply does not, and that it must finish in this turn and report what it verified.
  > Speak as the Captain, never as Boss.
  > State nothing about the player's runtime, its subagents, or the repository that the supplied evidence does not show.
  > Add no work, change no requirement, name no outcome for it to claim, answer no question that is Boss's to answer, and tell it to undo or discard nothing.
  > Where an earlier follow-up of this call did not change the reply, do not repeat it.
  > Where no message within these lines would move the step, write none and say what would.

- A follow-up is carried under the Captain's own mark, after the Boss exchanges ([DR-090](090-every-role-hears-the-boss.md)), and is recorded with its exchange.
- On the player's own session the message is those exchanges, which every call of a player carries whatever its session, and the follow-up, without the step's prompt again.
  On a new session it is the step's composed prompt, then what the cumulative receipt shows this call has already done, then the follow-up.
- Boss's own words that the Captain routes to an open call, as it routes an answer or an instruction today, reach its player as a Boss exchange, whatever they ask and where §2 allows: his instruction is the wider scope.
  The Captain delivers them unchanged and adds nothing to them, and talk that asks nothing of the call stays talk ([DR-113](113-the-captain-converses-freely.md)).
- Every player prompt carries, in the block that names its role ([DR-090](090-every-role-hears-the-boss.md)), an instruction that claims nothing of any runtime: finish the step and report its result in this reply, and wait for and verify any work it starts, a subagent or a background command, before replying.

### 5. Bounded, and parked open

- In one turn of Boss, the Captain's side starts at most two exchanges of a call by itself: a follow-up, the runtime's fixed words, and a continuation that automatic recovery starts ([DR-069](069-captain-prepares-step-recovery.md)) each count as one.
- An exchange that Boss's message starts, or his or a host's selection of an action, is his and opens a turn.
- A call that stops with allowance left, on a turn that ended in error, a call that returned no result, a reply that is empty again, or a reading that wrote no follow-up, is automatic recovery's to take on as [DR-069](069-captain-prepares-step-recovery.md) decides: its preparation is given the stop's cause and account, and its continuation is the call's next exchange (§6).
- A call parks open, the machine at its step, when its allowance is spent, when no declared outcome can fit, or when it stopped and automatic recovery did not continue it, and is shown to Boss as a failure with its cause (§8).
- It keeps the account of its last exchange: the reading's, or the runtime's cause and evidence where that exchange was not read.
- A call parked open advertises its continuation (§6), the return to an earlier step wherever today's rules offer one (§6), and the existing endings, and no reconciliation.
- A message from Boss that the Captain routes to a call parked open is its next exchange.
- Automatic recovery therefore never continues a call whose allowance is spent, and it never continues one that no outcome can fit.
- An exchange that ended aborted, by Boss's cancellation or as its provider reported it, starts no other by itself; the call stays open under today's cause, and whether it may go on is §2's to say.
- Each exchange is recorded before it starts and again with its result, and the allowance is spent on record before the exchange it pays for ([DR-073](073-durable-step-progress.md)).

### 6. Retry

| What was called retry | Is | When |
| --- | --- | --- |
| Continue | The next exchange of the open call, on the player's own session, carrying as its follow-up what a preparation found for the player ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)), else the reading's kept account, else the fixed request to go on with the step and reply with its result | The session can be resumed |
| Call afresh | The next exchange of the same call on a new session (§4) | The player holds no token, or the provider definitely rejected the one held, as today |
| Run again | The same invocation once more, as today | The step calls no player: a script step, or a direct Captain step |
| Go back | A new invocation of an earlier step | Today's rules offer it, which they do not once the attempt changed the repository, and Boss chooses it |

- A parked call advertises its continuation under today's retry identities and labels, a cohort member's under an identity of its own (§7), and applying one continues the call, subject to §2.
- A retry of a player step is never a new invocation of its state.
  The rule that a retry needs unchanged boundaries, and the fence over a call that left a commit unmade or its own work uncommitted, therefore fall away for that step.
- What stays:
  - receipts, the repository claim, and the journal;
  - the fence wherever §2 refuses an exchange, and the restoration of a step that may change nothing, which the call's next exchange now follows (§2);
  - the assessment of a saved result without another exchange ([DR-069](069-captain-prepares-step-recovery.md));
  - the refusal of a call whose settings its adapter cannot enforce on the resumed session, which opens no new session ([DR-032](032-explicit-roles-session-players.md));
  - the caution over what a step did outside the repository: no follow-up asks a player to repeat it, and a new session is told that it may already have been done.

### 7. A member of a parallel cohort

- Each member of a cohort is a call of its own.
  The members' first exchanges run together as today; a member's later exchange runs exclusively, as its re-ask and its resumption after an answer run today ([DR-067](067-parallel-proposals-through-the-shared-factory.md)).
- A member's accepted outcome stands while a sibling's call is open or parked open.
- A member that parks open parks its own region, as a region waiting on a question does, and cancels no sibling.
- A message from Boss names the member's call by its step wherever more than one call or question of the run is open, as a pending question is named among several.
- A member's continuation is advertised under an identity bound to its step and distinct from every other advertised action's, and applying it is refused unless that member's call is still parked open at that step.
- A member may change nothing, so §2 admits no repository change by it.
- What fails a cohort today still fails it as a whole, its accepted members included: a member held by §2, a call that returned no result, and Boss's cancellation.

### 8. Causes

- A call parked open takes its cause from its last exchange:

  | The last exchange | Cause |
  | --- | --- |
  | Was read as not yet an outcome, or as one no outcome can fit | `no-outcome`, whose evidence says which and gives the reading's account |
  | Was not read: it ended in error, returned no result, was empty again, or ended aborted | The cause it has today, such as `player-failed` or `aborted` |
  | Was read as an outcome whose effect the receipt contradicts | The cause that contradiction has today, such as `commit-missing` |

- A call held by §2 keeps the cause it has today.
- `runtime-defect` keeps to a failed invariant of the runtime or host, and no longer names a reply that fits no outcome ([DR-063](063-failures-explain-themselves.md)).

### 9. Adoption

- The player result contract, and the host's bridge that validates each result of a player call, admit the optional observation of work left running [[2]] before a Cligent that emits it is adopted; where it is absent, nothing else changes.
- The linker definition that states the runtime's re-ask, adjudication reply, and retry changes with them, and SLC adopts the release that carries it before it compiles against that release [[4]].

### 10. What changes in the records amended

| Record | Change |
| --- | --- |
| [DR-005](005-boss-reply-suspension-path.md) | Boss's message that the Captain routes to an open call continues it as his answer does, with no question pending |
| [DR-028](028-empty-ok-result-re-ask.md) | A player's empty reply is followed up once in a turn of Boss, as an exchange of its call, wherever §2 allows; the re-ask of a Captain call is unchanged |
| [DR-034](034-durable-failure-retry-continuity.md) | A retry of a player step continues its call; the invocation checkpoint serves steps that call no player and steps gone back to |
| [DR-040](040-outcome-authority-effect-reconciliation.md) | The chain of exchanges under one baseline serves every continuation, each gated by §2; the adjudication is given the call's exchanges and the runtime's receipt finding and still decides no repository fact; a call whose own work is unfinished is continued, not fenced; a question is admitted after the call's own commits; a reconciliation that verifies the last admitted observation reopens any held call, not only one with a pending question |
| [DR-062](062-pre-existing-changes-are-context.md) | Within a call, its own earlier work is the call's |
| [DR-063](063-failures-explain-themselves.md) | The closed causes gain `no-outcome`, and `runtime-defect` narrows |
| [DR-067](067-parallel-proposals-through-the-shared-factory.md) | A cohort member that parks open parks its region alone and cancels no sibling, its later exchanges run exclusively, and its continuation has an identity bound to its step |
| [DR-069](069-captain-prepares-step-recovery.md) | A retry of a player step continues its call; automatic recovery takes on a call that stopped with allowance left, its continuation spends that allowance, and none continues a call that no outcome can fit; the restoration of a read-only step is followed by the call's next exchange |
| [DR-073](073-durable-step-progress.md) | The journal records each exchange and the allowance it spends |
| [DR-088](088-a-commit-outcome-takes-every-new-commit.md) | A commit claimed and not borne out by the receipt is followed up within the allowance before it fails as `commit-missing`; the retry fence it cites no longer bars a player step's continuation |
| [DR-089](089-judge-replies-take-the-machines-shapes.md) | The adjudication's reply gains the readings of §3 in place of its answer that none fits |
| [DR-090](090-every-role-hears-the-boss.md) | A prompt may carry Captain-marked follow-ups after the exchanges, and its first block carries the instruction to finish, wait, and verify; the check before an exchange of a call that may change the repository reads the branch an observation recorded, and no receipt does; Boss's words routed to an open call are an exchange with no question before them |

## Consequences

- A player that replies "subagents are on it" is asked, on its own session, to check the work it delegated, collect what results there are, finish what remains, and report what it verified.
  The Captain claims nothing about what became of that work, which the promise does not show.
- A commit claimed and not made, and a player's own work left uncommitted, are followed up where they parked or were fenced.
- A playbook whose outcomes cannot fit is explained with the controls of a parked call, and is neither fenced nor called a runtime defect.
- The Captain may misread a reply:
  - a finished reply read as unfinished costs one bounded exchange;
  - an unfinished reply read as an outcome is caught as today, by the receipt for a commit and by the steps that follow;
  - a reply read as a question for Boss costs him one answer;
  - a follow-up can steer only within a step whose outcomes and receipt are not its to change.
- A stubborn failure costs at most two more turns of a player in a turn of Boss before it parks.
- A player's error spends no exchange on fixed words, and a reading may leave one unspent, so a prerequisite the Captain may repair reaches the preparation while an exchange remains.
- A branch switched under a call that may change the repository holds that call until HEAD names its branch again.
- The session Captain's controller and its closed actions are unchanged [[1]], and no working playbook's source changes.
- The change is in the runtime and the shell: the adjudication's instruction, evidence, and reply, the player prompt's blocks, the gate and continuation of a logical operation, a region parked open, the journal, the result contract, the linker definition, and the published cause.
- A host sees each follow-up as another call of the same step by the same player, and one new cause; Spex's catalogue of causes gains it.
- The saved logical operation and the journal gain members, so every host sharing a store upgrades together before any writes them ([DR-073](073-durable-step-progress.md)).
- Cligent can make the unfinished case a fact instead of a reading, by reporting work a turn left running [[2]]; nothing here waits for it, and neither that report nor its absence shows what finished.

## References

[1]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/053-recovery-controller-discrimination.md "SLC DR-053: Recovery-capable controller discrimination"
[2]: https://github.com/sublang-ai/cligent/blob/main/specs/decisions/053-a-turn-reports-the-work-it-left-running.md "Cligent DR-053: A turn reports the work it left running"
[3]: https://github.com/sublang-ai/cligent/blob/main/specs/packages/adapters/opencode.md#opencode-6 "Cligent opencode-6: delayed background work from an earlier invocation"
[4]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/028-contract-based-adoption-without-recompilation.md "SLC DR-028: Contract-based adoption without recompilation"
