<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# call-continuation: A player step's call continues until it has an outcome

## Intent

Keep a step's call of a player open across exchanges until the step has an outcome, with the Captain deciding what a reply is and what to say ([DR-114](../decisions/114-a-call-continues-until-its-step-has-an-outcome.md)).

## External Behavior

### call-continuation-1

Where a step calls a player, the runtime shall treat that call as one logical operation that stays open until a declared outcome is accepted, Boss ends it by an existing ending or a return to an earlier step, it would park in a step whose invocation has no checkpoint or no description for a retry [[call-continuation-26](#call-continuation-26)], or its parallel group fails [[call-continuation-17](#call-continuation-17)]:

- the call is made of exchanges, each one message to the player and the reply to it, and each recorded as a call with its own prompt, text, and trace events [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)];
- the machine advances only on an accepted outcome and stands meanwhile where the compiled machine puts it: at the step while an exchange runs, in the authored wait while Boss is asked, and in its failure state once the call stops or parks [[call-continuation-14](#call-continuation-14)].

### call-continuation-5

While an exchange's start is on record without its result, the runtime shall treat the exchange as unfinished, and restore and report it for Boss's choice [[recovery-27](recovery.md#recovery-27)] without repeating it or following it up, unless the restored snapshot holds it as a pending step [[external-steps-4](external-steps.md#external-steps-4)].

### call-continuation-6

When an exchange ends, the runtime shall settle it by the first row that applies, an exchange the host deferred ending when its submitted outcome is accepted [[external-steps-5](external-steps.md#external-steps-5)] or, as aborted, when its step is dropped [[external-steps-7](external-steps.md#external-steps-7)]:

| The exchange | Then | Cause, where the call then parks |
| --- | --- | --- |
| Ended aborted, by Boss's cancellation or as its provider reported it | Nothing is read and nothing starts by itself; the call parks open | `aborted` |
| Ended in error or returned no result | Nothing is read, and the call stops | The cause that failure has, such as `player-failed` |
| Gave an empty reply | The runtime asks the player, in fixed words, to go on with the step and reply with its result; after a second one in the turn of Boss the call stops | `no-outcome` |
| Holds text the adjudication could not read, by a failed call or a reply still invalid or refused by the machine after its one correction [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)] | Nothing is accepted, and the call stops | The cause that failure has, `judge-failed` |
| Is read as a declared outcome that the machine admits [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)], or was deferred and given one by an accepted submission | The outcome is accepted | |
| Is read as a question only Boss can answer | Boss is asked; the call waits open, and his answer is its next exchange | |
| Is read as not yet an outcome: unfinished or promised work, a malformed reply | The Captain's follow-up is the next exchange [[call-continuation-9](#call-continuation-9)]; where the reading wrote none, the call stops with the reading's account | `no-outcome` |
| Is read as one that no declared outcome can fit, whatever more the player does | The call parks open with the reading's account | `no-outcome` |

Where a row would have the runtime or the Captain start an exchange and the call's allowance is spent [[call-continuation-12](#call-continuation-12)], or the reply came without the token that continues the player's conversation, the call shall park open under that row's cause instead, since only Boss may begin a new conversation ([DR-128](../decisions/128-git-belongs-to-the-playbooks-that-need-it.md)).

The fixed request after an empty reply reads `Go on with the step and reply with its result.`

### call-continuation-7

Where a call stops or parks open under `no-outcome`, the failure cause [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)] shall carry as evidence `reply`, one of `empty`, `not-yet`, and `none-can-fit` for a last reply that was empty, read as not yet an outcome, or read as one no outcome can fit, and `account`, the reading's account, where there was a reading:

- `runtime-defect` names no empty reply and no reply that fits no outcome.

### call-continuation-8

When an exchange returns a reply that holds text, the runtime shall have it read by one fresh, tool-free Captain adjudication whose single reply gives a declared outcome or a reading that is none [[playbook-runtime-10](playbook-runtime.md#playbook-runtime-10)] and, for a reply read as not yet an outcome, the follow-up or none:

- the adjudication is given the step's instruction as the player received it, the declared outcomes, this call's exchanges in order, the run's exchanges with Boss, the work the player's runtime reported that the turn left running where it reported any, and what is left of the call's allowance in this turn;
- where the call's earlier exchanges exceed the evidence's bound of 24,000 characters, or some belong to an earlier turn of Boss or came before a restart [[call-continuation-16](#call-continuation-16)], the evidence keeps the step's instruction and outcomes, the reply being read, Boss's latest words to the call in this turn, the account the call kept [[call-continuation-14](#call-continuation-14)], and the latest exchanges of this turn that fit, and states how many earlier exchanges it leaves out;
- a structurally invalid adjudication receives only the existing correction [[playbook-runtime-77](playbook-runtime.md#playbook-runtime-77)].
- for `not-yet` and `none-can-fit`, instruct the reader to explain in the `account` what was done, what remains uncertain and what would allow progress. Attribute reports of external work with their identifiers and state where given. Distinguish them from verified facts [DR-123](../decisions/123-check-the-outcome-before-delivery.md).

### call-continuation-9

When the adjudication writes a follow-up, it shall write it under this instruction, the same for every playbook:

> Tell the player whatever helps it finish this step as its playbook wrote it: what its reply lacks against the outcomes the step declares, what the supplied evidence shows that its reply does not, and that it must finish in this turn and report what it verified.
> Speak as the Captain, never as Boss.
> State nothing about the player's runtime or its subagents that the supplied evidence does not show.
> Add no work, change no requirement, name no outcome for it to claim, answer no question that is Boss's to answer, and tell it to undo or discard nothing.
> Where an earlier follow-up shown in the evidence did not change the reply, do not repeat it.
> Where no message within these lines would move the step, write none and say what would.

### call-continuation-10

When an exchange after the first is composed, other than Boss's answer to a pending question, which continues as [[playbook-runtime-7](playbook-runtime.md#playbook-runtime-7)] states, the runtime shall build its message by the session it runs on, carrying a follow-up, the runtime's fixed words included, under the Captain's own mark, a `Captain ⟶` line followed by its text, and recording it with the exchange:

| The exchange runs on | Its message is |
| --- | --- |
| The player's own session, where the reply of the call's exchange before it was saved | The role block [[playbook-runtime-105](playbook-runtime.md#playbook-runtime-105)], the run's exchanges with Boss, then the follow-up, without the step's prompt again |
| A new session, which only an exchange Boss started begins, or the player's own session where the call's exchange before it has no saved reply [[recovery-1](recovery.md#recovery-1)] | The step's composed prompt, then how many exchanges the call already ran, then the follow-up |

- No follow-up shall ask a player to repeat what the step did, and a session given the step's prompt for a later exchange shall be told that it may already have been done.
- An exchange that returned no reply does not show that its session received the step's prompt, so the next exchange gives it again, whichever session it runs on.

### call-continuation-11

When the Captain routes Boss's own words to an open call, the runtime shall deliver them to its player unchanged as a Boss exchange with no question before it, whatever they ask, and, where the call is parked open, by the continuation it advertises [[call-continuation-15](#call-continuation-15)], whose next exchange they are in place of its follow-up:

- talk that asks nothing of the call starts no exchange.

### call-continuation-12

The runtime shall let the Captain's side start by itself at most two exchanges of a call under one allowance, spending the allowance on record before the exchange it pays for [[call-continuation-16](#call-continuation-16)]:

- a follow-up, the runtime's fixed words, and a continuation that automatic recovery starts each count as one, the shell marking that continuation `automatic` where it applies it [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)];
- an exchange that Boss's message starts, or his or a host's selection of an action [[playbook-captain-7](playbook-captain.md#playbook-captain-7)], applied without that mark, is his and opens a turn, and with it a new allowance;
- his request that automatic recovery delivers as the answer to a question is his words too and opens a new allowance, at most once for a request [[recovery-14](recovery.md#recovery-14)], so that one turn of Boss holds at most four such exchanges of a call.

### call-continuation-13

When a call stops with allowance left, unless [[call-continuation-26](#call-continuation-26)] ends it, the shell shall offer it to automatic recovery [[recovery-14](recovery.md#recovery-14)], whose preparation is given the stop's cause and account and whose continuation is the call's next exchange:

- where the assessment of the call's saved reply is advertised [[recovery-10](recovery.md#recovery-10)], the offer continues by it instead, and the call's next exchange waits for a later selection;
- automatic recovery never continues a call whose allowance is spent, or one that waits for Boss [[recovery-33](recovery.md#recovery-33)].

### call-continuation-14

When a call's allowance is spent, when no declared outcome can fit, when its exchange ended aborted, or when it stopped and automatic recovery did not continue it, the runtime shall park the call open, the machine in its failure state as a failed step leaves it and the call still open, unless [[call-continuation-26](#call-continuation-26)] ends it:

- it is shown to Boss as a failure with the cause of its last exchange [[call-continuation-6](#call-continuation-6)], which the runtime attaches and publishes as it does every failure's [[playbook-runtime-96](playbook-runtime.md#playbook-runtime-96)];
- it keeps the account of that exchange: the reading's, or the runtime's cause and evidence where the exchange was not read;
- a call that stops stands in the same failure state, advertising the same continuation, while automatic recovery is offered it [[call-continuation-13](#call-continuation-13)];
- it advertises its continuation [[call-continuation-15](#call-continuation-15)], the assessment of its saved reply where [[recovery-10](recovery.md#recovery-10)] offers one, a return to an earlier step [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)], which ends the call, and the existing endings.

### call-continuation-15

When a retry of a player step whose open call has started an exchange is applied, the runtime shall return the machine to that step from its invocation checkpoint and continue the call there, never starting the step over:

| Case | The next exchange |
| --- | --- |
| The player's session can be resumed, and does not refuse | Runs on that session, carrying as its follow-up what a preparation found for the player, its reply's `followUp` [[recovery-7](recovery.md#recovery-7)], else the reading's kept account, else the fixed request to go on with the step and reply with its result |
| The player holds no token, as after the provider definitely rejected it, and Boss started the exchange | Runs on a new session, with the same follow-up [[call-continuation-10](#call-continuation-10)] |
| The player holds no token, and Boss did not start the exchange | None: the call stays parked open [[recovery-33](recovery.md#recovery-33)] |
| The provider definitely rejects the token held | Ends there under `player-failed`, whoever started it, and the call parks open without a token [[session-storage-8](session-storage.md#session-storage-8)] |

- The continuation is advertised under the retry identities and labels of [[recovery-3](recovery.md#recovery-3)], which say where it would begin a new session.
- The assessment of a saved reply [[recovery-10](recovery.md#recovery-10)] is no exchange of the call.
- A call whose settings its adapter cannot enforce on the resumed session is refused, and opens no new session.

### call-continuation-16

Before each exchange starts, the runtime shall count it on the step's invocation checkpoint beside the call's stable UUID [[recovery-1](recovery.md#recovery-1)] and save its start, the allowance it spends and the position it starts from in one write to the progress journal [[recovery-18](recovery.md#recovery-18)], saving again the reply it returned, before that reply is read [[recovery-1](recovery.md#recovery-1)], and its result:

- a start that cannot be saved calls no player;
- Boss's words routed to a parked call [[call-continuation-11](#call-continuation-11)] are then not accepted, while his answer to a question, which the machine took before the exchange began, stays accepted, the step failed and its retry carrying that answer [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)];
- the exchange stays counted then, since the write may have landed, so its place and its call's identifiers go to no later exchange;
- a later turn of Boss or a restarted host takes the call's identity and its next exchange's place from the checkpoint, which outlives the turn's journal;
- a checkpoint that names no call means that no exchange of the step started, so its retry enters the step afresh [[recovery-3](recovery.md#recovery-3)];
- the exchange that Boss's answer to a question starts continues the call that asked, under its identity;
- the exchanges of an earlier turn of Boss are not kept past it, and a later reading counts them among those its evidence leaves out [[call-continuation-8](#call-continuation-8)].

### call-continuation-17

Where a step's player calls run as one parallel group [[playbook-runtime-90](playbook-runtime.md#playbook-runtime-90)], the runtime shall treat each member as a call of its own until the group settles:

- a member's later exchange runs within that member's own allowance, beside its siblings' calls as its first one does ([DR-114](../decisions/114-a-call-continues-until-its-step-has-an-outcome.md) §5);
- a member has no checkpoint [[recovery-1](recovery.md#recovery-1)], so its call's identity and count stand in the journal and, while its step is pending, in the snapshot's `pendingSteps` [[external-steps-4](external-steps.md#external-steps-4)], and the exchange that Boss's answer to its question starts is recorded under a new UUID, its count beginning again;
- a member's accepted result is saved when it is accepted [[recovery-1](recovery.md#recovery-1)] and delivered only when the group releases it [[playbook-runtime-90](playbook-runtime.md#playbook-runtime-90)];
- a member whose call stops or parks fails the group as a whole, its accepted members included;
- the group's failure ends every member's call, so a failed group advertises no continuation.

### call-continuation-26

Where a player step outside a parallel group [[call-continuation-17](#call-continuation-17)] has an invocation with no valid checkpoint to return to [[recovery-3](recovery.md#recovery-3)], or a source state that publishes no description to label its retry [[playbook-runtime-52](playbook-runtime.md#playbook-runtime-52)], the runtime shall end its call wherever [[call-continuation-14](#call-continuation-14)] would park it open, the step failing as a failed step does today:

- until then the call is followed up within its allowance as any other [[call-continuation-6](#call-continuation-6)];
- a stop ends it, and is not offered to automatic recovery [[call-continuation-13](#call-continuation-13)];
- once it has ended, no further exchange of it is advertised, the assessment of its saved reply staying where [[recovery-10](recovery.md#recovery-10)] offers one, and no words of Boss are routed to it.

### call-continuation-18

When composing any player prompt, the runtime shall place in the block that names the player's role [[playbook-runtime-105](playbook-runtime.md#playbook-runtime-105)] an instruction, claiming nothing of any agent runtime, to finish the step and report its result in this reply, and to wait for and verify any work it starts, a subagent or a background command, before replying:

> Finish this step and report its result in this reply.
> Before you reply, wait for any work you start, such as a subagent or a background command, and verify it.

- the two sentences follow the role line on one line of their own, joined by one space.

### call-continuation-19

Where a player call's result carries the optional `backgroundTasks` observation of work its turn left running, the player result contract and the host's bridge that validates each result shall admit it, a nonempty list of exact `{ kind, description, subagentType? }` entries whose `kind` and `subagentType` are nonempty strings and whose `description` is a string, and its absence shall change nothing.

## Verification

### call-continuation-20

When integration tests give a step a player whose first reply promises unfinished work and whose second reply reports the finished step, they shall observe one follow-up on the player's own session carrying the run's Boss exchanges and no second copy of the step's prompt [[call-continuation-10](#call-continuation-10)], written within the authored instruction [[call-continuation-9](#call-continuation-9)], the outcome accepted from the second reply [[call-continuation-1](#call-continuation-1)], the reading given the call's exchanges [[call-continuation-8](#call-continuation-8)], and the instruction to finish, wait, and verify in every player prompt [[call-continuation-18](#call-continuation-18)].

### call-continuation-21

When integration tests end an exchange in each row's condition, they shall observe that row's result and cause [[call-continuation-6](#call-continuation-6)]:

- an aborted exchange followed by none, an error stopping the call unread, and one fixed request after an empty reply with a stop after the second;
- a question put to Boss and his answer continuing the call under its identity at its next exchange's place [[call-continuation-16](#call-continuation-16)];
- a `no-outcome` cause whose evidence names each of its three cases [[call-continuation-7](#call-continuation-7)];
- an outcome that the machine refuses receiving the one correction and then stopping the call without acceptance;
- a call parked under the row's cause, with no further exchange, where its allowance was already spent or its reply came without a token;
- for `not-yet` and `none-can-fit`, a reading instruction that requires an account attributing reported work and distinguishing it from verified facts, naming the missing verification or input and what permits progress [[call-continuation-8](#call-continuation-8)].

### call-continuation-23

When integration tests drive a player that never reaches an outcome, they shall observe:

- at most two exchanges started by the Captain's side under one allowance, each saved with its spent allowance before it starts [[call-continuation-12](#call-continuation-12)] [[call-continuation-16](#call-continuation-16)];
- no player call and a counted exchange where the save of a first exchange, of a follow-up, of the exchange carrying Boss's words or of the one carrying his answer fails, the words not accepted, and the answer accepted once and given by the retry, in the same process and in a restarted one [[call-continuation-16](#call-continuation-16)];
- a call followed up twice before its question given two more follow-ups after the automatic answer, and stopped then [[call-continuation-12](#call-continuation-12)];
- a retry from the position saved with the start of the exchange carrying Boss's words giving the player those words [[call-continuation-11](#call-continuation-11)] [[call-continuation-16](#call-continuation-16)];
- a call parked across a settled turn and a restarted host continued under the same identity at its next exchange's place, its reading there told how many earlier exchanges are left out [[call-continuation-16](#call-continuation-16)] [[call-continuation-8](#call-continuation-8)];
- automatic recovery taking on a stopped call only with allowance left and never one that no outcome can fit, whose exchange returned no reply or whose player holds no conversation [[call-continuation-13](#call-continuation-13)];
- the call parked open in the machine's failure state with its account and its continuation [[call-continuation-14](#call-continuation-14)];
- a selected retry and a routed Boss message each running as the call's next exchange on the resumed session, or on a new one, which the retry's label names before he selects it [[call-continuation-15](#call-continuation-15)] [[call-continuation-11](#call-continuation-11)], and Boss's talk starting none [[call-continuation-11](#call-continuation-11)];
- a retry after an exchange that returned no reply giving the step's prompt again on the resumed session [[call-continuation-10](#call-continuation-10)];
- a step whose invocation has no checkpoint to return to, and one whose state publishes no description, each failing where its call would park, with no further exchange advertised [[call-continuation-26](#call-continuation-26)].

### call-continuation-24

When integration tests give a parallel group a member whose first reply promises unfinished work and a member that never reaches an outcome, they shall observe the first member's follow-up accepted and its result saved but not delivered, the group fail as a whole under the second member's cause once that member's allowance is spent, no continuation advertised, and the exchange Boss's answer to a member's question starts recorded under a new UUID at the first place [[call-continuation-17](#call-continuation-17)].

### call-continuation-25

When integration tests return a player result carrying the observation of work left running, and one without it, the bridge shall admit both and the reading shall be given the observation only where it was reported [[call-continuation-19](#call-continuation-19)].
