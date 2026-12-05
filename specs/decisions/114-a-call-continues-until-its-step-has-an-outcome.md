<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-114: A Call Continues Until Its Step Has an Outcome

## Status

Proposed (2026-12-05).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-028](028-empty-ok-result-re-ask.md), [DR-034](034-durable-failure-retry-continuity.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-062](062-pre-existing-changes-are-context.md), [DR-063](063-failures-explain-themselves.md), [DR-067](067-parallel-proposals-through-the-shared-factory.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-088](088-a-commit-outcome-takes-every-new-commit.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md).

## Context

- A step speaks to its player once, and a retry says the same words again:
  - a retry is a new invocation of the state from its checkpoint: the same prompt, on the player's same session, with no word of what went wrong;
  - within a step the runtime speaks again in three places only, each in words fixed in advance: the same prompt after an empty reply ([DR-028](028-empty-ok-result-re-ask.md)), Boss's answer to a question ([DR-005](005-boss-reply-suspension-path.md)), and the saved request that answers a question for him ([DR-069](069-captain-prepares-step-recovery.md)).
- The player could be told more: it keeps its provider session across the steps of a run, across a retry, and across a result that ended in error.
  The session is lost only when a successful result carries no token, the provider rejects the one held, or Boss's cancellation drops the hint of a result that was not accepted ([DR-036](036-coherent-abort-settlement.md)).
- A retry's re-entry rules protect the repository proof, not the player's context:
  - a new invocation takes a new baseline, and a baseline cannot tell the work the failed call left from changes that were there before it;
  - so a retry is offered only where every boundary since the checkpoint is `unchanged` or restored, and a call that left uncommitted work is fenced behind reconciliation and abandonment, where no player may be called.
- One case already escapes both limits: where the step may change the repository, a call that asked Boss a question is one logical operation of several exchanges, which keeps its original baseline and is proved only by the cumulative receipt from it ([DR-040](040-outcome-authority-effect-reconciliation.md)).
- The Captain reads every reply and can answer none:
  - the adjudication is a hidden, fresh, tool-free Captain call, given the player's latest text and the declared outcomes, and nothing of the repository or of an earlier exchange;
  - it must pick a declared outcome or answer that none fits, and that answer parks the run for Boss as a runtime defect.
- Each earlier fix handled one more shape of unusable reply: an empty one, a judge reply without a guard, a commit claimed and not made, more than one commit, a commit that carried earlier changes, a judge reply of the wrong shape.
- A reply such as "subagents are on it and I will report back" fits none of them.
  Claude's runtime starts subagents in the background by default, and what becomes of such work when the turn ends is each provider's: a one-shot Claude run kills the tasks it held its result for [[2]], and OpenCode may deliver delayed work to the same session later [[3]].
- Two facts of today shape the design:
  - every step that calls a player can ask Boss, because the compiler adds the asking outcome and its wait to each one ([DR-038](038-universal-run-resumption.md));
  - the working calls of a parallel state run as one cohort in which a member's failure cancels its siblings ([DR-067](067-parallel-proposals-through-the-shared-factory.md)).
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

### 1. The model

- A step's call of a player is one logical operation that stays open until a declared outcome is accepted, or Boss ends it by one of the existing endings.
  The machine stays at the step meanwhile, and advances only on an accepted outcome.
- A call is made of exchanges: one message to the player and the reply to it.
  Each exchange is a call on record as today, with its own prompt, text, and trace entries.
- It keeps one baseline, observed before its first exchange, and only the cumulative receipt from that baseline through the last observation proves an outcome: the proof an answered question already has ([DR-040](040-outcome-authority-effect-reconciliation.md)), now every call's.
  What the call's own earlier exchanges left in the repository is told to the player as that call's work, never as changes that were there before it ([DR-062](062-pre-existing-changes-are-context.md)).
- Three parties each decide one thing:

  | Who | Decides | On what |
  | --- | --- | --- |
  | The runtime | Whether an exchange may start, and whether the receipt proves an outcome | Its own repository evidence (§3) |
  | The Captain | What a reply is, and what to say to the player | A reading without tools, of bounded evidence, under one authored scope (§4) |
  | Boss | What is wider: his own words to the player, going back, an ending | His message, or his or a host's selection of an advertised action |

- By itself the Captain's side starts at most two exchanges of a call in one turn of Boss (§5).

### 2. What happens when an exchange ends

- The first row that applies decides:

  | The exchange | Then | Cause, where the call then parks or is held |
  | --- | --- | --- |
  | Fails the repository check (§3) | Nothing is read, and the call is held behind unresolved effects as today | The cause it has today |
  | Ended aborted, by Boss's cancellation or as its provider reported it | Nothing is read and nothing starts by itself; the call stays open, and whether it may go on is §3's to say | `aborted`, as today |
  | Ended in error or returned no result | Nothing is read, and the call stops (§5) | The cause it has today, such as `player-failed` |
  | Gave an empty reply | The runtime asks the player, in fixed words, to go on with the step and reply with its result; after a second one in the turn the call stops (§5) | `no-outcome` |
  | Is read as a declared outcome that the receipt bears out | The outcome is accepted, as today | |
  | Is read as a declared outcome whose effect the receipt contradicts | The runtime states its finding, in fixed words, and asks for the step's result; after a second one in the turn the call stops (§5) | The cause that contradiction has today, such as `commit-missing` |
  | Is read as a question only Boss can answer | Boss is asked, as today ([DR-005](005-boss-reply-suspension-path.md), [DR-070](070-captain-relays-player-questions.md)); the call waits open, whatever it has already committed or edited, and his answer is its next exchange | |
  | Is read as not yet an outcome: unfinished or promised work, a malformed reply, work left uncommitted | The Captain follows up (§4); where no message within its scope would move the step it writes none, and the call stops with the reading's account (§5) | `no-outcome` |
  | Is read as one that no declared outcome can fit, whatever more the player does | The call parks open with the reading's account (§5) | `no-outcome` |

- Where a row would have the Captain's side start an exchange and the call's allowance is spent (§5), the call parks open under that row's cause instead.
- `no-outcome` is new: its evidence says which it was, an empty reply, a reply not yet an outcome, or one no outcome can fit, and gives the reading's account where there was a reading.
  `runtime-defect` keeps to a failed invariant of the runtime or host, and no longer names an empty reply or one that fits no outcome ([DR-063](063-failures-explain-themselves.md)).

### 3. The repository check is the runtime's

- The runtime makes the check when an exchange ends, before its reply is read, and again before the next exchange starts, whoever asks for that exchange: the Captain, the runtime's fixed words, Boss, a retry, or a prepared continuation.
- It passes only where all of these hold:
  - the exchange that ended has a complete after observation;
  - from the call's baseline, that observation shows only what this call may do: commits that descend from the baseline and changes in the worktree, and those only where the step declares an outcome that changes the repository;
  - it shows no rewritten history, no change another party made but a preparation's admitted one (below), and no loss of content that was there before the call;
  - the repository still equals it, and HEAD names the branch that observation recorded, or none where it recorded none ([DR-090](090-every-role-hears-the-boss.md)).
- A player's own unfinished work therefore passes: a commit not yet made, or edits not yet committed, in a step that may change the repository.
- Where it fails, no exchange starts: reconciliation and abandonment are Boss's to select ([DR-040](040-outcome-authority-effect-reconciliation.md)), and a message from him to the held call starts no player, the Captain telling him why and what the run advertises.
- A held call returns to where it stood only once the runtime has verified that the repository again equals the last of the call's observations that passed the check, its baseline where none did:

  | Verified by | For | The call then |
  | --- | --- | --- |
  | The restoration a preparation makes and records, as today ([DR-069](069-captain-prepares-step-recovery.md)) | A step that may change nothing | Goes on with the continuation that asked for the restoration, which tells the player that the repository was returned to that state |
  | The reconciliation Boss selects, which observes it so, restores nothing itself, and starts no player ([DR-040](040-outcome-authority-effect-reconciliation.md)) | Any held call | Waits on its question again, which is published again and needs a fresh answer as today, or is parked open again |

  The reply of the exchange that failed the check stays unread and unaccepted.
- Any other change a preparation makes is the Captain's own, and is set apart from the player's:
  - the runtime observes the repository before and after a preparation, under the preparation's claim, and records what it changed on the call, apart from the receipt;
  - it admits that change only for a call that is not held, and only where HEAD did not move and nothing was altered or removed that the call's last observation showed as changed, whether before the call or by it; otherwise the call is held;
  - the baseline stays: the observation after an admitted change takes the place of the one before it in the check's last condition, and the receipt, still drawn from the baseline, counts that change as present before the player's work ([DR-062](062-pre-existing-changes-are-context.md)), never as the player's;
  - a preparation for a call that waits on a question still preserves that call's tracked and non-ignored checkpoint, as today.
- An exchange whose start is on record without its result is unfinished, never passed by this check: its worker may outlive its host, so equal files do not show that it stopped, and it is restored and reported for Boss's choice as today ([DR-073](073-durable-step-progress.md)).
- The Captain's reading has no part in the check and cannot waive it.

### 4. The reading and the follow-up are the Captain's

- The adjudication makes the reading in its one reply and, where it reads a reply as not yet an outcome, writes the follow-up there.
  The last two readings of §2 replace its answer that no outcome fits, and a structurally invalid adjudication is still corrected once ([DR-089](089-judge-replies-take-the-machines-shapes.md)).
- It stays a fresh, tool-free call, and decides no repository fact: an outcome's effect is still proved by the receipt alone.
- It is given bounded evidence:
  - the step's instruction as the player received it, and the declared outcomes;
  - this call's exchanges in order, each message and each reply, follow-ups included;
  - the run's exchanges with Boss;
  - the runtime's finding from the cumulative receipt, as facts: the commits the call made, whether it left work uncommitted, and whether the step may change the repository;
  - the work the player's runtime reported that the turn left running, where it reported any [[2]];
  - what is left of the call's allowance in this turn (§5).
- Where the call's exchanges exceed that bound, the evidence keeps the step's instruction and outcomes, the reply being read, Boss's latest words to the call, the runtime's finding, and the latest exchanges that fit, and states how many earlier exchanges it leaves out.
- The scope of a follow-up is one authored instruction, the runtime's for every playbook, and not a list of permitted messages:

  > Tell the player whatever helps it finish this step as its playbook wrote it: what its reply lacks against the outcomes the step declares, what the supplied evidence shows that its reply does not, and that it must finish in this turn and report what it verified.
  > Speak as the Captain, never as Boss.
  > State nothing about the player's runtime, its subagents, or the repository that the supplied evidence does not show.
  > Add no work, change no requirement, name no outcome for it to claim, answer no question that is Boss's to answer, and tell it to undo or discard nothing.
  > Where an earlier follow-up of this call did not change the reply, do not repeat it.
  > Where no message within these lines would move the step, write none and say what would.

- A follow-up is carried under the Captain's own mark and recorded with its exchange:

  | The exchange runs on | Its message is |
  | --- | --- |
  | The player's own session | The run's exchanges with Boss, which every call of a player carries whatever its session ([DR-090](090-every-role-hears-the-boss.md)), then the follow-up, without the step's prompt again |
  | A new session | The step's composed prompt, then what the cumulative receipt shows this call has already done, then the follow-up |

- Boss's own words are the wider scope: those the Captain routes to an open call, as it routes an answer or an instruction today, reach its player unchanged as a Boss exchange, whatever they ask, wherever §3 allows.
  The Captain adds nothing to them, and talk that asks nothing of the call stays talk ([DR-113](113-the-captain-converses-freely.md)).
- Every player prompt carries, in the block that names its role ([DR-090](090-every-role-hears-the-boss.md)), an instruction that claims nothing of any runtime: finish the step and report its result in this reply, and wait for and verify any work it starts, a subagent or a background command, before replying.

### 5. The allowance, and a call parked open

- In one turn of Boss the Captain's side starts at most two exchanges of a call by itself.
  A follow-up, the runtime's fixed words, and a continuation that automatic recovery starts each count as one, and the allowance is spent on record before the exchange it pays for.
- An exchange that Boss's message starts, or his or a host's selection of an action, is his and opens a turn.
- A call that stops with allowance left is automatic recovery's to take on as [DR-069](069-captain-prepares-step-recovery.md) decides: its preparation is given the stop's cause and account, and its continuation is the call's next exchange (§6).
- A call parks open, the machine at its step, when its allowance is spent, when no declared outcome can fit, or when it stopped and automatic recovery did not continue it.
  Automatic recovery therefore never continues a call whose allowance is spent or that no outcome can fit.
- A call parked open:
  - is shown to Boss as a failure with the cause of its last exchange (§2);
  - keeps the account of that exchange: the reading's, or the runtime's cause and evidence where the exchange was not read;
  - advertises its continuation (§6), the return to an earlier step wherever today's rules offer one, and the existing endings, and no reconciliation;
  - takes a message from Boss that the Captain routes to it as its next exchange.
- Each exchange is recorded before it starts and again with its result ([DR-073](073-durable-step-progress.md)).

### 6. What retry becomes

| What was called retry | Is | When |
| --- | --- | --- |
| Continue | The next exchange of the open call, on the player's own session, carrying as its follow-up what a preparation found for the player ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)), else the reading's kept account, else the fixed request to go on with the step and reply with its result | The session can be resumed |
| Call afresh | The next exchange of the same call on a new session (§4) | The player holds no token, or the provider definitely rejected the one held, as today |
| Run again | The same invocation once more, as today | The step calls no player: a script step, or a direct Captain step |
| Go back | A new invocation of an earlier step | Today's rules offer it, which they do not once the attempt changed the repository, and Boss chooses it |

- A retry of a player step is never a new invocation of its state.
  A parked call advertises its continuation under today's retry identities and labels, a cohort member's under an identity of its own (§7), and applying one continues the call, subject to §3.
- What falls away for a player step: the rule that a retry needs unchanged boundaries, and the fence over a call that left a commit unmade or its own work uncommitted.
- What stays:
  - receipts, the repository claim, and the journal;
  - the fence wherever §3 refuses an exchange, and the restoration of a step that may change nothing, which the call's next exchange now follows;
  - the assessment of a saved result without another exchange ([DR-069](069-captain-prepares-step-recovery.md));
  - the refusal of a call whose settings its adapter cannot enforce on the resumed session, which opens no new session ([DR-032](032-explicit-roles-session-players.md));
  - the caution over what a step did outside the repository: no follow-up asks a player to repeat it, and a new session is told that it may already have been done.

### 7. A member of a parallel cohort

- Each member of a cohort is a call of its own.
  The members' first exchanges run together as today; a member's later exchange runs exclusively, as its re-ask and its resumption after an answer run today ([DR-067](067-parallel-proposals-through-the-shared-factory.md)).
- A member that parks open parks its own region, as a region waiting on a question does, and cancels no sibling.
- A member's accepted outcome stands while a sibling's call is open or parked open.
- A message from Boss names the member's call by its step wherever more than one call or question of the run is open, as a pending question is named among several.
- A member's continuation is advertised under an identity bound to its step and distinct from every other advertised action's, and applying it is refused unless that member's call is still parked open at that step.
- A member may change nothing, so §3 admits no repository change by it.
- What fails a cohort today still fails it as a whole, its accepted members included: a member held by §3, a call that returned no result, and Boss's cancellation.

### 8. Adoption

- The player result contract, and the host's bridge that validates each result of a player call, admit the optional observation of work left running [[2]] before a Cligent that emits it is adopted; where it is absent, nothing else changes.
- The linker definition that states the runtime's re-ask, adjudication reply, and retry changes with them, and SLC adopts the release that carries it before it compiles against that release [[4]].

### 9. What changes in the records amended

| Record | Change |
| --- | --- |
| [DR-005](005-boss-reply-suspension-path.md) | A Boss message routed to an open call continues it as his answer does, with no question pending (§4) |
| [DR-028](028-empty-ok-result-re-ask.md) | A player's empty reply is followed up once in a turn of Boss, as an exchange of its call, wherever §3 allows, and a second one stops the call under `no-outcome`; the re-ask of a Captain call is unchanged |
| [DR-034](034-durable-failure-retry-continuity.md) | A retry of a player step continues its call; the invocation checkpoint serves steps that call no player and steps gone back to |
| [DR-040](040-outcome-authority-effect-reconciliation.md) | One baseline and cumulative receipt serve every continuation, each gated by §3; the adjudication gains evidence and still decides no repository fact (§4); a call's own unfinished work is continued, not fenced; a question is admitted after the call's own commits (§2); a reconciliation returns any held call to where it stood, not only one with a pending question (§3) |
| [DR-062](062-pre-existing-changes-are-context.md) | Within a call, its own earlier work is the call's, and a preparation's change counts as present before the player's work (§3) |
| [DR-063](063-failures-explain-themselves.md) | The closed causes gain `no-outcome`, and `runtime-defect` narrows: it no longer names a twice-empty reply or one that fits no outcome |
| [DR-067](067-parallel-proposals-through-the-shared-factory.md) | A cohort member that parks open parks its region alone and cancels no sibling, its later exchanges run exclusively, and its continuation has an identity bound to its step |
| [DR-069](069-captain-prepares-step-recovery.md) | A retry of a player step continues its call; automatic recovery takes on a stopped call within its allowance, and never one that no outcome can fit (§5); a read-only step's restoration is followed by the call's next exchange, and a preparation's own change is observed, recorded apart from the receipt, and admitted only where the call is not held, no commit moves, and nothing its last observation showed as changed is altered (§3) |
| [DR-073](073-durable-step-progress.md) | The journal records each exchange and the allowance it spends |
| [DR-088](088-a-commit-outcome-takes-every-new-commit.md) | A commit claimed and not borne out by the receipt is followed up before it fails as `commit-missing` (§2); the retry fence it cites no longer bars a player step's continuation |
| [DR-089](089-judge-replies-take-the-machines-shapes.md) | The adjudication's reply gains the readings of §2 in place of its answer that none fits |
| [DR-090](090-every-role-hears-the-boss.md) | A prompt may carry Captain-marked follow-ups after the exchanges, and its first block the instruction to finish, wait, and verify (§4); §3's check reads the branch an observation recorded, for every step, and no receipt does; Boss's words routed to an open call are an exchange with no question before them |

## Consequences

- A player that replies "subagents are on it" is asked, on its own session, to check the work it delegated, collect what results there are, finish what remains, and report what it verified.
  The Captain claims nothing about what became of that work, which the promise does not show.
- The Captain may misread a reply:
  - a finished reply read as unfinished costs one bounded exchange;
  - an unfinished reply read as an outcome is caught as today, by the receipt for a commit and by the steps that follow;
  - a reply read as a question for Boss costs him one answer;
  - a follow-up can steer only within a step whose outcomes and receipt are not its to change.
- A stubborn failure costs at most two more turns of a player in a turn of Boss before it parks.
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
