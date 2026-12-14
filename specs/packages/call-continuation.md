<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# call-continuation: A player step's call continues until it has an outcome

## Intent

Keep a step's call of a player open across exchanges until the step has an outcome, with the runtime deciding whether an exchange may start and the Captain deciding what a reply is and what to say ([DR-114](../decisions/114-a-call-continues-until-its-step-has-an-outcome.md)).

## External Behavior

### call-continuation-1

Where a step calls a player, the runtime shall treat that call as one logical operation that stays open until a declared outcome is accepted, Boss ends it by an existing ending or a return to an earlier step, it would park in a step whose invocation has no checkpoint or no description for a retry [[call-continuation-26](#call-continuation-26)], or its cohort fails [[call-continuation-17](#call-continuation-17)]:

- the call is made of exchanges, each one message to the player and the reply to it, and each recorded as a call with its own prompt, text, and trace events [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)];
- the machine advances only on an accepted outcome and stands meanwhile where the compiled machine puts it: at the step while an exchange runs, in the authored wait while Boss is asked, and in its failure state once the call stops or parks [[call-continuation-14](#call-continuation-14)] or is held while the machine stands at the step [[call-continuation-3](#call-continuation-3)];
- while every exchange of the call has left the repository exactly `unchanged` and none has asked Boss a `deferred` question, the call keeps no baseline: its next exchange starts from the repository as it then is, under a baseline of its own, and is proved by its own receipt;
- from its first exchange that leaves a change, or that asks Boss a question under a `deferred` outcome, the call keeps that exchange's baseline, and only the cumulative receipt from it through the last observation proves an outcome, which the effect ledger keeps as one logical operation [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)];
- what the call's own earlier exchanges left in the repository is told to the player as that call's work, never as changes that were there before it.

### call-continuation-2

When an exchange ends, before its reply is read, and again before any exchange of the call starts, whoever asks for it, the runtime shall let the call go on only where all of these hold:

- the exchange that ended has a complete after observation;
- from the baseline in force, the one the call keeps or else the exchange's own [[call-continuation-1](#call-continuation-1)], that observation shows only commits that descend from the baseline and changes in the worktree, and those only where the step declares an outcome that changes the repository;
- it shows no rewritten history, no change another party made but a preparation's admitted one [[call-continuation-4](#call-continuation-4)], and no loss of content that was there at the baseline;
- history is rewritten wherever that exchange started at a commit and HEAD neither equals it nor descends from it, so a commit the call made earlier never leaves HEAD's history, whatever descends from the baseline;
- so a commit not yet made, edits not yet committed, and a commit with work left beside it pass in a step that may change the repository, whatever class their receipt takes [[playbook-runtime-67](playbook-runtime.md#playbook-runtime-67)];
- where the call keeps a baseline, the repository still equals the call's last observation, and HEAD names the branch that observation recorded, or none where it recorded none;
- where it keeps none, nothing is compared between exchanges: the observation made before the next exchange passes and is that exchange's baseline, and where it or its branch is not as the call last observed, the exchange's message, Boss's answer to a pending question included, says so in fixed words, names the branch HEAD now names, and asks the player to verify again whatever it relies on;
- what the check finds at an exchange's end is recorded on that exchange's boundary, `passed` where the call may go on and `failed` otherwise [[playbook-runtime-69](playbook-runtime.md#playbook-runtime-69)], and nothing reads it from other evidence afterwards ([DR-115](../decisions/115-boss-is-told-what-the-ledger-proves.md));
- the Captain's reading has no part in this check and cannot waive it.

### call-continuation-3

While a call fails the check of [[call-continuation-2](#call-continuation-2)], the runtime shall read nothing, start no exchange, and hold the call behind unresolved effects under the cause that failure has, where reconciliation and abandonment are Boss's to select:

| When the runtime has verified that the repository, the branch HEAD names included, again equals the last of the call's observations that passed the check, its baseline where none did | The call |
| --- | --- |
| After the restoration a preparation makes and records for a step that may change nothing [[recovery-12](recovery.md#recovery-12)] | Goes on with the continuation that asked for the restoration, whose message tells the player that the repository was returned to that state |
| In the reconciliation Boss selects, which restores nothing and starts no player | Waits on its question again, published again and needing a fresh answer, or where it waited on none is parked open [[call-continuation-14](#call-continuation-14)], whether or not it was parked before |

- The check before an exchange that would take the machine out of its wait or its failure state shall be made before it leaves that state, and a failure there shall leave it in that state; a failure while the machine stands at the step, at a running exchange's end or before a further exchange of the same turn, shall settle it in its failure state through its error path, as a failed step leaves it, the call still open.
- The last observation that passed shall be the one from which the exchange whose end failed the check started, and the call's last observation in every other hold, a preparation's [[call-continuation-4](#call-continuation-4)] included.
- The reply of the exchange that failed the check shall stay unread and unaccepted.
- The cause of a hold shall be the one its failed exchange's receipt proves, and for a hold made before an exchange, which has no receipt, `foreign-change` [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)], kept with the call's checkpoint [[recovery-1](recovery.md#recovery-1)] so that it stands across a restart and ends with the hold.
- A held call that belongs to no logical operation shall return by either row only where its failed boundary admits restoration evidence [[recovery-12](recovery.md#recovery-12)]: one whose exchange moved a commit or left no complete receipt stays held, and its attempt is Boss's to abandon.
- A message from Boss to a held call shall start no player, and the Captain shall tell him why and what the run advertises.

### call-continuation-4

When a preparation [[recovery-7](recovery.md#recovery-7)] runs for an open call, the runtime shall run it under the worktree's claim and keep what it changed, other than a restoration [[call-continuation-3](#call-continuation-3)], apart from the call's receipt:

- for a call that keeps no baseline [[call-continuation-1](#call-continuation-1)] and is not held, nothing is observed or recorded: the change is part of the baseline its next exchange takes, listed to the player as the Boss's or a preparation's [[playbook-runtime-94](playbook-runtime.md#playbook-runtime-94)];
- for a call that keeps a baseline and is not held, the repository is observed before and after the preparation under that claim, and the preparation call starts only where the observation before it equals the call's last observation, its branch included, as [[call-continuation-2](#call-continuation-2)] requires before an exchange, and otherwise no preparation call is made, the call is held [[call-continuation-3](#call-continuation-3)], and the turn settles on that hold;
- for one that keeps a baseline, the change is admitted only where the call is not held, HEAD neither moved nor names another branch, and nothing was altered or removed that the call's last observation showed as changed, whether before the call or by it;
- any other change holds the call [[call-continuation-3](#call-continuation-3)];
- a kept baseline stays, and the observation after an admitted change takes the place of the one before it as the call's last observation [[call-continuation-2](#call-continuation-2)];
- the receipt, still drawn from the baseline, counts an admitted change as present before the player's work, never as the player's;
- a preparation for a call that waits on a question still preserves that call's tracked and non-ignored checkpoint [[recovery-7](recovery.md#recovery-7)].

### call-continuation-5

While an exchange's start is on record without its result, the runtime shall treat the exchange as unfinished whatever the repository shows, and restore and report it for Boss's choice [[recovery-27](recovery.md#recovery-27)] without repeating it or following it up.

### call-continuation-6

When an exchange ends, the runtime shall settle it by the first row that applies:

| The exchange | Then | Cause, where the call then parks or is held |
| --- | --- | --- |
| Fails the check of [[call-continuation-2](#call-continuation-2)] | The call is held [[call-continuation-3](#call-continuation-3)] | The cause that failure has |
| Ended aborted, by Boss's cancellation or as its provider reported it | Nothing is read and nothing starts by itself; the call parks open | `aborted` |
| Ended in error or returned no result | Nothing is read, and the call stops | The cause that failure has, such as `player-failed` |
| Gave an empty reply | The runtime asks the player, in fixed words, to go on with the step and reply with its result; after a second one in the turn of Boss the call stops | `no-outcome` |
| Holds text the adjudication could not read, by a failed call or a reply still invalid after its one correction | Nothing is accepted, and the call stops | The cause that failure has, `judge-failed` |
| Is read as a declared outcome that the receipt bears out and that passes any required machine check [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] | The outcome is accepted | |
| Has a receipt-compatible candidate refused by the live guard check [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] | Apply the existing correction and settle its reply by this table. A second invalid candidate stops the call | `judge-failed` |
| Is read as a declared outcome whose effect the receipt contradicts | The runtime states its finding, in fixed words, and asks for the step's result; after a second one in the turn of Boss the call stops | The cause that contradiction has, such as `commit-missing` |
| Is read as a question only Boss can answer | Boss is asked; the call waits open, whatever it has already committed or edited, and his answer is its next exchange | |
| Is read as not yet an outcome: unfinished or promised work, a malformed reply, work left uncommitted | The Captain's follow-up is the next exchange [[call-continuation-9](#call-continuation-9)]; where the reading wrote none, the call stops with the reading's account | `no-outcome` |
| Is read as one that no declared outcome can fit, whatever more the player does | The call parks open with the reading's account | `no-outcome` |

Where a row would have the runtime or the Captain start an exchange and the call's allowance is spent [[call-continuation-12](#call-continuation-12)], the call shall park open under that row's cause instead.

- The fixed request after an empty reply reads `Go on with the step and reply with its result.`
- The stated finding reads `The repository does not bear out your reply: the step should have left <required> and the repository shows <observed>.` followed by that request, with `<required>` and `<observed>` read as [[playbook-captain-71](playbook-captain.md#playbook-captain-71)] reads them.

### call-continuation-7

Where a call stops or parks open under `no-outcome`, the failure cause [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)] shall carry as evidence `reply`, one of `empty`, `not-yet`, and `none-can-fit` for a last reply that was empty, read as not yet an outcome, or read as one no outcome can fit, and `account`, the reading's account, where there was a reading:

- `runtime-defect` names no empty reply and no reply that fits no outcome.

### call-continuation-8

When a reply that holds text passes the check, the runtime shall have it read by one fresh, tool-free Captain adjudication whose single reply gives a declared outcome or a reading that is none [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)] and, for a reply read as not yet an outcome, the follow-up or none:

- the adjudication is given the step's instruction as the player received it, the declared outcomes, this call's exchanges in order, the run's exchanges with Boss, the runtime's finding from the cumulative receipt as facts, the work the player's runtime reported that the turn left running where it reported any, and what is left of the call's allowance in this turn;
- the finding states the commits the call made, whether it left work uncommitted, and whether the step may change the repository;
- where the call's earlier exchanges exceed the evidence's bound of 24,000 characters, or some belong to an earlier turn of Boss [[call-continuation-16](#call-continuation-16)], the evidence keeps the step's instruction and outcomes, the reply being read, Boss's latest words to the call in this turn, the finding, the account the call kept [[call-continuation-14](#call-continuation-14)], and the latest exchanges of this turn that fit, and states how many earlier exchanges it leaves out;
- the reading decides no repository fact, and an outcome's effect is proved by the receipt alone;
- a structurally invalid adjudication receives only the existing correction [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
- for `not-yet` and `none-can-fit`, instruct the reader to explain in the `account` what was done, what remains uncertain and what would allow progress. Attribute reports of external work with their identifiers, state, branch and carried commits where given. Distinguish them from verified facts [DR-123](../decisions/123-check-the-outcome-before-delivery.md).

### call-continuation-9

When the adjudication writes a follow-up, it shall write it under this instruction, the same for every playbook:

> Tell the player whatever helps it finish this step as its playbook wrote it: what its reply lacks against the outcomes the step declares, what the supplied evidence shows that its reply does not, and that it must finish in this turn and report what it verified.
> Speak as the Captain, never as Boss.
> State nothing about the player's runtime, its subagents, or the repository that the supplied evidence does not show.
> Add no work, change no requirement, name no outcome for it to claim, answer no question that is Boss's to answer, and tell it to undo or discard nothing.
> Where an earlier follow-up shown in the evidence did not change the reply, do not repeat it.
> Where no message within these lines would move the step, write none and say what would.

### call-continuation-10

When an exchange after the first is composed, other than Boss's answer to a pending question, which continues as [[playbook-runtime-7](playbook-runtime.md#playbook-runtime-7)] states, the runtime shall build its message by the session it runs on, carrying a follow-up, the runtime's fixed words included, under the Captain's own mark, a `Captain ⟶` line followed by its text, and recording it with the exchange:

| The exchange runs on | Its message is |
| --- | --- |
| The player's own session, where the call's exchange before it returned a reply | The role block [[playbook-runtime-105](playbook-runtime.md#playbook-runtime-105)], the run's exchanges with Boss, then the follow-up, without the step's prompt again |
| A new session, or the player's own session where the call's exchange before it ended in error or aborted and returned no reply | The step's composed prompt, then what the cumulative receipt shows this call has already done, then the follow-up |

- The runtime's fixed words for a repository that is not as the call last observed it [[call-continuation-2](#call-continuation-2)] shall come first in the message.
- No follow-up shall ask a player to repeat what the step did outside the repository, and a session given the step's prompt for a later exchange shall be told that it may already have been done.
- An exchange that returned no reply does not show that its session received the step's prompt, so the next exchange gives it again, whichever session it runs on.

### call-continuation-11

When the Captain routes Boss's own words to an open call, the runtime shall deliver them to its player unchanged as a Boss exchange with no question before it, whatever they ask, wherever [[call-continuation-2](#call-continuation-2)] allows, and, where the call is parked open, by the continuation it advertises [[call-continuation-15](#call-continuation-15)], whose next exchange they are in place of its follow-up:

- talk that asks nothing of the call starts no exchange.

### call-continuation-12

While one turn of Boss runs, the runtime shall let the Captain's side start at most two exchanges of a call by itself, spending the allowance on record before the exchange it pays for [[call-continuation-16](#call-continuation-16)]:

- a follow-up, the runtime's fixed words, and a continuation that automatic recovery starts each count as one, the shell marking that continuation `automatic` where it applies it [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)];
- an exchange that Boss's message starts, or his or a host's selection of an action [[playbook-captain-7](playbook-captain.md#playbook-captain-7)], applied without that mark, is his and opens a turn.

### call-continuation-13

When a call stops with allowance left, unless [[call-continuation-26](#call-continuation-26)] ends it, the shell shall offer it to automatic recovery [[recovery-14](recovery.md#recovery-14)], whose preparation is given the stop's cause and account and whose continuation is the call's next exchange:

- where the assessment of the call's saved result is advertised [[recovery-10](recovery.md#recovery-10)], the offer continues by it instead, and the call's next exchange waits for a later selection;
- automatic recovery never continues a call whose allowance is spent, whose exchange ended aborted [[call-continuation-6](#call-continuation-6)], or that no outcome can fit.

### call-continuation-14

When a call's allowance is spent, when no declared outcome can fit, when its exchange ended aborted, when it stopped and automatic recovery did not continue it, or when it returns from a hold waiting on no question [[call-continuation-3](#call-continuation-3)], the runtime shall park the call open, the machine in its failure state as a failed step leaves it and the call still open, unless [[call-continuation-26](#call-continuation-26)] ends it:

- it is shown to Boss as a failure with the cause of its last exchange [[call-continuation-6](#call-continuation-6)], which the runtime attaches and publishes as it does every failure's [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)];
- it keeps the account of that exchange: the reading's, or the runtime's cause and evidence where the exchange was not read;
- a call that stops stands in the same failure state, advertising the same continuation, while automatic recovery is offered it [[call-continuation-13](#call-continuation-13)];
- it advertises its continuation [[call-continuation-15](#call-continuation-15)], the assessment of its saved result where [[recovery-10](recovery.md#recovery-10)] offers one, the return to an earlier step wherever [[playbook-runtime-71](playbook-runtime.md#playbook-runtime-71)] offers one, which ends the call, and the existing endings, and no reconciliation: a call parked open passed its check, so the evidence kept of it is no unresolved effect, and none of its boundaries is listed as one.

### call-continuation-15

When a retry of a player step whose open call has started an exchange is applied, the runtime shall return the machine to that step from its invocation checkpoint and continue the call there, subject to [[call-continuation-2](#call-continuation-2)], never starting the step over:

| Case | The next exchange |
| --- | --- |
| The player's session can be resumed | Runs on that session, carrying as its follow-up what a preparation found for the player, its reply's `followUp` [[recovery-7](recovery.md#recovery-7)], else the reading's kept account, else the fixed request to go on with the step and reply with its result |
| The player holds no token, or the provider definitely rejected the one held | Runs on a new session, with the same follow-up [[call-continuation-10](#call-continuation-10)] |

- The continuation is advertised under the retry identities and labels of [[recovery-3](recovery.md#recovery-3)].
- A retry needs no `unchanged` boundaries, and a call that left a commit unmade or its own work uncommitted is not fenced for that.
- The assessment of a saved result without another exchange [[recovery-10](recovery.md#recovery-10)] stays, for a call's only exchange as for a boundary that stands alone, and is no exchange of the call.
- A call whose settings its adapter cannot enforce on the resumed session is refused, and opens no new session.

### call-continuation-16

Before each exchange starts, where its host has admitted it, and again with its result, the runtime shall record the exchange and the allowance it spends in the progress journal [[recovery-18](recovery.md#recovery-18)], and before each start shall keep the call's stable UUID and the count of its exchanges on the step's invocation checkpoint [[recovery-1](recovery.md#recovery-1)], which outlives the turn's journal:

- a later turn of Boss or a restarted host takes the call's identity and its next exchange's place from that member;
- the checkpoint names the call from its first exchange's placement, at a count of zero until its host admits one, so a step whose first exchange never started is retried as a step entered afresh and continues no call [[recovery-2](recovery.md#recovery-2)];
- before its host admits an exchange the runtime saves, starting no step, the position that exchange starts from, the exchange not counted in it [[recovery-18](recovery.md#recovery-18)], so a host that stops between its own record of the exchange and the exchange's start record is restored to the step [[recovery-27](recovery.md#recovery-27)], that exchange never started;
- the exchange that Boss's answer to a `deferred` question starts is no exception: its position is saved before its host's ledger takes the exchange's boundary and consumes the bound question, and again, with Boss's answer, as the exchange starts, so a host that stops after that write is restored to the step that asked: from the earlier position, which predates the answer, its operation is the nonrestorable unresolved exit that the consumed question leaves [[playbook-runtime-73](playbook-runtime.md#playbook-runtime-73)], and from the later one, where its host completed the boundary unchanged, the call continues by its retry with Boss's answer;
- that saved position already reserves the identifier the exchange's player call takes, so an identifier its host has recorded for the exchange is given to no later call, the step's retry included;
- an exchange that the check before it refuses [[call-continuation-3](#call-continuation-3)], the runtime's own or the one its host makes as it admits the exchange, has not started: it is not recorded, takes no place in the count, and Boss's words it would have carried are not accepted [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)];
- the exchanges of an earlier turn of Boss are not kept past it, and a later reading counts them among those its evidence leaves out [[call-continuation-8](#call-continuation-8)].

### call-continuation-17

Where a step's player calls run as one parallel cohort, the runtime shall treat each member as a call of its own until the cohort settles:

- the members' first exchanges run together, and a member's later exchange runs exclusively, within that member's own allowance;
- a member may change nothing, so [[call-continuation-2](#call-continuation-2)] admits no repository change by it;
- with no checkpoint to keep a member's identity [[recovery-1](recovery.md#recovery-1)], the exchange that Boss's answer to a member's question starts is recorded under a new UUID, its count beginning again;
- a member whose call is held [[call-continuation-3](#call-continuation-3)], stops, or parks fails the cohort as a whole, its accepted members included, as a member's failure does [[playbook-runtime-90](playbook-runtime.md#playbook-runtime-90)];
- the cohort's failure ends every member's call: a group has no checkpoint to return to [[recovery-1](recovery.md#recovery-1)], so a failed cohort advertises no continuation.

### call-continuation-26

Where a player step outside a cohort [[call-continuation-17](#call-continuation-17)] has an invocation with no valid checkpoint to return to [[recovery-3](recovery.md#recovery-3)], or a source state that publishes no description to label its retry [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)], the runtime shall end its call wherever [[call-continuation-14](#call-continuation-14)] would park it open, the step failing as a failed step does today:

- until then the call is followed up within its allowance and held as any other [[call-continuation-6](#call-continuation-6)] [[call-continuation-3](#call-continuation-3)], and a return from a hold that would park it ends it;
- a stop ends it, and is not offered to automatic recovery [[call-continuation-13](#call-continuation-13)];
- once it has ended, no further exchange of it is advertised, the assessment of its saved result staying where [[recovery-10](recovery.md#recovery-10)] offers one, and no words of Boss are routed to it;
- a logical operation it was bound to stays open in the ledger, where it fences new entry [[playbook-runtime-71](playbook-runtime.md#playbook-runtime-71)] until an existing ending closes it.

### call-continuation-18

When composing any player prompt, the runtime shall place in the block that names the player's role [[playbook-runtime-105](playbook-runtime.md#playbook-runtime-105)] an instruction, claiming nothing of any agent runtime, to finish the step and report its result in this reply, and to wait for and verify any work it starts, a subagent or a background command, before replying:

> Finish this step and report its result in this reply.
> Before you reply, wait for any work you start, such as a subagent or a background command, and verify it.

- the two sentences follow the role line on one line of their own, joined by one space.

### call-continuation-19

Where a player call's result carries the optional `backgroundTasks` observation of work its turn left running, the player result contract and the host's bridge that validates each result shall admit it, a nonempty list of exact `{ kind, description, subagentType? }` entries whose `kind` and `subagentType` are nonempty strings and whose `description` is a string, and its absence shall change nothing.

## Verification

### call-continuation-20

When integration tests give a writable step a player whose first reply promises unfinished work, in one run leaving an edit uncommitted and in another changing nothing, and whose second reply commits and reports, they shall observe one follow-up on the player's own session carrying the run's Boss exchanges and no second copy of the step's prompt [[call-continuation-10](#call-continuation-10)], written within the authored instruction [[call-continuation-9](#call-continuation-9)], the outcome accepted on the cumulative receipt from the first exchange's baseline where the first reply left the edit and on the second exchange's own receipt where it changed nothing [[call-continuation-1](#call-continuation-1)], the reading given the call's exchanges and the runtime's finding [[call-continuation-8](#call-continuation-8)], and the instruction to finish, wait, and verify in every player prompt [[call-continuation-18](#call-continuation-18)].

### call-continuation-21

When integration tests end an exchange in each row's condition, they shall observe that row's result and cause [[call-continuation-6](#call-continuation-6)]: an aborted exchange followed by none, an error stopping the call unread, one fixed request after an empty reply and a stop after the second, one stated finding after a contradicted outcome, a question admitted after the call's own commit with an edit left beside it and Boss's answer as the next exchange, an answer to a question that changed nothing continuing the call under its identity at its next exchange's place [[call-continuation-16](#call-continuation-16)], a `no-outcome` cause whose evidence names each of its three cases [[call-continuation-7](#call-continuation-7)], and a call parked under the row's cause where its allowance was already spent.
For `not-yet` and `none-can-fit`, the tests shall verify the reading instruction requires an account distinguishing attributed reported state, branch and commits from verified work, naming missing verification or input and what permits progress, with no inferred success [[call-continuation-8](#call-continuation-8)].
A receipt-compatible candidate refused by the live machine shall receive the structural correction and, after its exhaustion, stop that exchange without acceptance [[call-continuation-6](#call-continuation-6)].

### call-continuation-22

When integration tests change the repository between and during exchanges, they shall observe the check [[call-continuation-2](#call-continuation-2)] record on each exchange's boundary what it found at that exchange's end, refuse a HEAD moved onto a commit that descends from the kept baseline and not from the commit at which the exchange started, pass a player's own uncommitted work, refuse for any call a rewritten history, a lost earlier change, and a read-only step's stray file, refuse between the exchanges of a call that keeps a baseline, for work it left and for a `deferred` question alone, a foreign edit and a branch switched at the same commit, and let a call that keeps none go on past both, its player told with the next exchange that the repository is not as last observed and which branch HEAD names; a held call, the machine settled in its failure state with reconciliation and abandonment advertised where the check failed at a running exchange's end or before a further exchange of the turn, and left in its wait or its failure state where it failed before an exchange started from there, record no exchange for the one refused, by the runtime's check or by its host as it admits the exchange, and so skip no place [[call-continuation-16](#call-continuation-16)], start no player on Boss's message, which is not accepted, and return to its question, or be parked open where it waited on none, only after a restoration or reconciliation verified against the observation its failed exchange started from, a reconciliation tried while HEAD names another branch at that observation's commit returning none [[call-continuation-3](#call-continuation-3)]; a preparation's tracked repair admitted, recorded apart, and counted as present before the player's work, a preparation's file for a call that keeps no baseline listed to its next exchange as the Boss's or a preparation's, a root file named `__proto__` kept among a preparation's admitted paths, one that alters the call's work or switches the branch refused, and none started, the call held instead, where a branch was switched since the call's last observation [[call-continuation-4](#call-continuation-4)]; and an exchange killed after its recorded start restored and reported without a repeat [[call-continuation-5](#call-continuation-5)].

### call-continuation-23

When integration tests drive a player that never reaches an outcome, they shall observe at most two exchanges started by the Captain's side in one turn of Boss, each recorded with its spent allowance before it starts, and a call parked across a settled turn and a restarted host continued under the same identity at its next exchange's place, its reading there told how many earlier exchanges are left out [[call-continuation-12](#call-continuation-12)] [[call-continuation-16](#call-continuation-16)] [[call-continuation-8](#call-continuation-8)]; the position an exchange starts from saved before its host admits it with the exchange uncounted, a host stopped between its record of a step's first exchange and that exchange's start record restored to the step and continuing it as a step entered afresh under a call identifier other than the one its host recorded for the lost exchange, the position of the exchange that Boss's answer to a `deferred` question starts saved, with that exchange's call identifier counted, before its host's ledger takes the exchange's boundary, a host stopped after that write restored to the step that asked, its operation unresolved from the position that predates the answer and its call continued by its retry with Boss's answer from the exchange's own, and one stopped before it restored to the pending question, and a step whose first exchange its host refused retried after a restart as a step entered afresh [[call-continuation-16](#call-continuation-16)]; automatic recovery taking on a stopped call only with allowance left and never one that no outcome can fit or whose exchange its provider reported aborted [[call-continuation-13](#call-continuation-13)]; the call parked open in the machine's failure state with its account, its continuation, no reconciliation, and no unresolved-effect entry [[call-continuation-14](#call-continuation-14)]; a selected retry and a routed Boss message each running as the call's next exchange on the resumed session, or on a new one with the receipt's account of the call's work [[call-continuation-15](#call-continuation-15)] [[call-continuation-11](#call-continuation-11)]; a retry after an exchange that ended in error and returned no reply giving the step's prompt again on the resumed session [[call-continuation-10](#call-continuation-10)]; a step whose invocation has no checkpoint to return to, and one whose state publishes no description, each failing where its call would park, with no further exchange advertised [[call-continuation-26](#call-continuation-26)]; and Boss's talk starting none.

### call-continuation-24

When integration tests give a DECIDE cohort a member whose first reply promises unfinished work and a member that never reaches an outcome, they shall observe the first member's follow-up run exclusively and its outcome accepted, the cohort fail as a whole under the second member's cause once that member's allowance is spent, no continuation advertised, and the exchange Boss's answer to a member's question starts recorded under a new UUID at the first place [[call-continuation-17](#call-continuation-17)].

### call-continuation-25

When integration tests return a player result carrying the observation of work left running, and one without it, the bridge shall admit both and the reading shall be given the observation only where it was reported [[call-continuation-19](#call-continuation-19)].
