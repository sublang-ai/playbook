<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-114: A Call Continues Until Its Step Has an Outcome

## Status

Accepted (2026-12-05); revised (2026-12-25).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-028](028-empty-ok-result-re-ask.md), [DR-034](034-durable-failure-retry-continuity.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-063](063-failures-explain-themselves.md), [DR-067](067-parallel-proposals-through-the-shared-factory.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md).
Amended by [DR-123](123-check-the-outcome-before-delivery.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md), [DR-129](129-a-steps-work-may-be-done-outside-the-host.md).

## Context

- A step speaks to its player once, and a retry says the same words again:
  - a retry is a new invocation of the state from its checkpoint: the same prompt, on the player's same session, with no word of what went wrong;
  - within a step the runtime speaks again in three places only, each in words fixed in advance: the same prompt after an empty reply ([DR-028](028-empty-ok-result-re-ask.md)), Boss's answer to a question ([DR-005](005-boss-reply-suspension-path.md)), and the saved request that answers a question for him ([DR-069](069-captain-prepares-step-recovery.md)).
- The player could be told more: it keeps its provider session across the steps of a run, across a retry, and across a result that ended in error.
  The session is lost only when a successful result carries no token, the provider rejects the one held, or Boss's cancellation drops the hint of a result that was not accepted ([DR-036](036-coherent-abort-settlement.md)).
- The Captain reads every reply and can answer none:
  - the adjudication is a hidden, fresh, tool-free Captain call, given the player's latest text and the declared outcomes, and nothing of an earlier exchange;
  - it must pick a declared outcome or answer that none fits, and that answer parks the run for Boss as a runtime defect.
- Each earlier fix handled one more shape of unusable reply: an empty one, a judge reply without a guard, a judge reply of the wrong shape.
- A reply such as "subagents are on it and I will report back" fits none of them.
  Cligent 0.41.0 requests foreground execution for new Claude Agent and Task calls, with a query-level background-task switch in auto mode, while documented exceptions can still leave work running [[2]].
  OpenCode may deliver delayed work to the same session later [[3]].
  A player must still wait for and verify work it starts before reporting the step's result.
- Two facts of today shape the design:
  - every step that calls a player can ask Boss, because the compiler adds the asking outcome and its wait to each one ([DR-038](038-universal-run-resumption.md));
  - the working calls of a parallel state run as one group in which a member's failure cancels its siblings ([DR-067](067-parallel-proposals-through-the-shared-factory.md)).
- Considered and declined:
  - Boss's approval of each follow-up before it is sent: it needs a kept proposal with an identity, a shell statement, and a published control, for words that only help finish the step as written and whose result is still judged against the declared outcomes;
  - a controller action for a follow-up: the controller's domain is closed and has no player surface [[1]], and the adjudication already reads every reply;
  - a list of the kinds of follow-up: every earlier fix was one more kind;
  - composing each follow-up with tools: the adjudication already holds the reply and the declared outcomes, and a look with tools is the preparation's ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md));
  - steering a player in mid-turn, or waiting for its background work: no agent runtime offers the first, and none promises that a later turn can reach work an earlier one left;
  - an unbounded exchange: a player that repeats itself is not moved by more of the same words;
  - standing instructions that Boss writes ahead in configuration: his word in the conversation covers the case until a need shows;
  - a new session opened on the Captain's judgment that the old one's content is at fault: the accepted records permit a fresh attempt only on a definite rejection ([DR-049](049-portable-session-contract.md)), a reading without tools cannot establish that fault, and a session that keeps failing stays Boss's to end;
  - parking a stopped call with the machine still at its working step, or one region of a group alone, a step the host deferred being the one call that waits there ([DR-129](129-a-steps-work-may-be-done-outside-the-host.md) §1): every rule that settles a turn or saves a position reads a machine that has left its working states, and a group has no checkpoint to return to.

## Decision

### 1. The model

- A step's call of a player is one logical operation that stays open until a declared outcome is accepted, Boss ends it by one of the existing endings or a return to an earlier step, it would park in a step whose invocation has no checkpoint or no description for a retry (§5), or its parallel group fails (§7).
  The machine advances only on an accepted outcome, and stands meanwhile where the compiled machine puts it today: at the step while an exchange runs, in the authored wait while Boss is asked, and in its failure state once the call stops or parks (§5).
- A call is made of exchanges: one message to the player and the reply to it.
  Each exchange is a call on record as today, with its own prompt, text, and trace entries.
- Three parties each decide one thing:

  | Who | Decides | On what |
  | --- | --- | --- |
  | The runtime | Whether an exchange may start by itself | Its own record of exchanges started and replies saved (§3) |
  | The Captain | What a reply is, and what to say to the player | A reading without tools, of bounded evidence, under one authored scope (§4) |
  | Boss | What is wider: his own words to the player, going back, an ending | His message, or his or a host's selection of an advertised action |

- By itself the Captain's side starts at most two exchanges of a call under one allowance (§5).

### 2. What happens when an exchange ends

- What the runtime itself knows of the exchange comes first and the reading second, in one fixed order [[call-continuation-6](../packages/call-continuation.md#call-continuation-6)]:

  | The exchange | Is | By |
  | --- | --- | --- |
  | Ended aborted, ended in error, or returned no result | Not read: the call parks open or stops, under the cause each has today | The runtime |
  | Gave an empty reply | Answered once in a turn of Boss, in fixed words | The runtime |
  | Gave any other reply | Read as a declared outcome, a question only Boss can answer, not yet an outcome, or one that no declared outcome can fit | The Captain (§4) |

- A reply the adjudication cannot read, its call failing or its reply staying invalid after one correction, stops the call under the cause that failure has today.
- A declared outcome requires the applicable live guard check under [DR-123](123-check-the-outcome-before-delivery.md).
- A reply read as not yet an outcome, such as unfinished or promised work, or a malformed reply, is followed up, or stops the call where the reading writes no follow-up; one that no outcome can fit parks the call (§5).
- A question for Boss is admitted whatever the call has already done, and his answer is the call's next exchange.
- `no-outcome` is a new cause, for a call that stops or parks after an empty reply, a reply not yet an outcome, or one no outcome can fit [[call-continuation-7](../packages/call-continuation.md#call-continuation-7)].
  `runtime-defect` keeps to a failed invariant of the runtime or host ([DR-063](063-failures-explain-themselves.md)).

### 3. What may start by itself is read from the runtime's own record

- The runtime saves that an exchange started before it starts, and the reply before it is read ([DR-073](073-durable-step-progress.md)).
- After a saved reply, the call's next exchange may start by itself in the same conversation, within the allowance of §5.
- After an exchange that ended with no saved reply, the step's instruction is sent again only in an exchange Boss starts, and so is anything sent to another conversation ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
- An exchange whose start is on record without its result is unfinished: its worker may outlive its host ([DR-073](073-durable-step-progress.md)) [[call-continuation-5](../packages/call-continuation.md#call-continuation-5)].
- A saved reply is judged again without calling the player.
- The runtime observes nothing of what an exchange changed; a playbook that needs a check makes it in its own steps, and sends the player back by its own route.

### 4. The reading and the follow-up are the Captain's

- The adjudication makes the reading in its one reply and, where it reads a reply as not yet an outcome, writes the follow-up there [[call-continuation-8](../packages/call-continuation.md#call-continuation-8)].
  The last two readings of §2 replace its answer that no outcome fits ([DR-089](089-judge-replies-take-the-machines-shapes.md)).
- It stays a fresh, tool-free call: it reads what the player reported and proves nothing of the work's effect.
- It is given bounded evidence, and is told what the bound leaves out: the step's instruction and declared outcomes, the call's exchanges, the run's exchanges with Boss, any optional observation of work the turn left running, and what is left of the allowance.
- The scope of a follow-up is one authored instruction, the runtime's for every playbook, and not a list of permitted messages [[call-continuation-9](../packages/call-continuation.md#call-continuation-9)]:
  - it may say whatever helps the player finish the step as its playbook wrote it;
  - it speaks as the Captain, and states nothing the supplied evidence does not show;
  - it adds no work, changes no requirement, names no outcome to claim, answers nothing that is Boss's to answer, and undoes nothing;
  - it does not repeat a follow-up that the evidence shows left the reply unchanged, and where no message would move the step it writes none and says what would.
- A follow-up is carried under the Captain's own mark: on the player's own session without the step's prompt again, and on a new session after the prompt and what the call's record shows of its earlier exchanges [[call-continuation-10](../packages/call-continuation.md#call-continuation-10)].
  After an exchange that ended in error or aborted and returned no reply, nothing shows that the player's session received the step's prompt, so the next exchange is composed as for a new session even where it resumes that session.
- Boss's own words are the wider scope: those the Captain routes to an open call reach its player unchanged as a Boss exchange, whatever they ask [[call-continuation-11](../packages/call-continuation.md#call-continuation-11)].
- Every player prompt carries an instruction that claims nothing of any runtime: finish the step and report its result in this reply, and wait for and verify any work it starts before replying [[call-continuation-18](../packages/call-continuation.md#call-continuation-18)].

### 5. The allowance, and a call parked open

- Under one allowance the Captain's side starts at most two exchanges of a call by itself: a follow-up, the runtime's fixed words, and a continuation that automatic recovery starts each count as one [[call-continuation-12](../packages/call-continuation.md#call-continuation-12)].
  A turn of Boss opens an allowance, and so does his own request, given once as the answer to a question ([DR-073](073-durable-step-progress.md)): one turn of Boss holds at most four such exchanges of a call.
- An exchange that Boss's message starts, or his or a host's selection of an action, is his and opens a turn.
- The shell marks the continuation that automatic recovery starts when it applies it, since only the shell knows a turn of Boss; the runtime counts it against the allowance and refuses it where the allowance is spent or no outcome can fit.
- A call that stops with allowance left is automatic recovery's to take on as [DR-069](069-captain-prepares-step-recovery.md) decides, and its continuation is the call's next exchange [[call-continuation-13](../packages/call-continuation.md#call-continuation-13)].
- A call parks open when its allowance is spent, when no declared outcome can fit, when an exchange ended aborted, or when it stopped and automatic recovery did not continue it [[call-continuation-14](../packages/call-continuation.md#call-continuation-14)]:
  - the machine parks in its failure state, as a failed step leaves it today, and the call stays open, unless its invocation has no checkpoint to return to or its state publishes no description to label a retry, where the failure ends it as today and no further exchange of it is offered [[call-continuation-26](../packages/call-continuation.md#call-continuation-26)];
  - it is shown to Boss as a failure with the cause and account of its last exchange;
  - it advertises its continuation (§6), the return to an earlier step wherever §6 offers one, which ends the call, and the existing endings;
  - a message from Boss that the Captain routes to it is its next exchange, by that continuation.
- Each exchange, with the allowance it spends, is recorded before it starts and again with its result ([DR-073](073-durable-step-progress.md)) [[call-continuation-16](../packages/call-continuation.md#call-continuation-16)].
  The journal ends with its turn, so the step's invocation checkpoint keeps the call's identity and the count of its exchanges for a later turn or a restarted host, whose reading is told how many earlier exchanges it is not shown and does not see them.

### 6. What retry becomes

| What was called retry | Is | When |
| --- | --- | --- |
| Continue | The next exchange of the open call, on the player's own session, carrying as its follow-up what a preparation found for the player ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)), else the reading's kept account, else the fixed request to go on with the step and reply with its result | An exchange started and the session can be resumed; by itself only after a saved reply (§3) |
| Call afresh | The next exchange of the same call on a new session (§4), by Boss's choice alone | An exchange started and the player holds no token or the provider definitely rejected the one held |
| Start a call | The first exchange of a fresh call at the same step, with its original prompt | Zero exchanges started |
| Run again | The same invocation once more; by Boss's choice alone where a script step had started or the Captain's step has tools | The step calls no player, and no result of it is saved |
| Go back | A new invocation of an earlier step | A saved position offers it and Boss chooses it |

- A retry of a player step returns the machine to that step from its invocation checkpoint.
  It starts a fresh call where no exchange started [[call-continuation-16](../packages/call-continuation.md#call-continuation-16)] and continues the existing call once an exchange has started [[call-continuation-15](../packages/call-continuation.md#call-continuation-15)].
  A parked call advertises its continuation under today's retry identities and labels, and applying one continues the call.
- What falls away for a player step: any rule over a retry, or over Boss's return to an earlier step, that rests on what the step changed.
  Boss may go past a failed attempt that did work, and is not told that by the engine.
- What stays:
  - the journal;
  - the assessment of a saved result without another exchange ([DR-069](069-captain-prepares-step-recovery.md)), offered for a call's only exchange too, and what automatic recovery continues by where it is offered;
  - the refusal of a call whose settings its adapter cannot enforce on the resumed session, which opens no new session ([DR-032](032-explicit-roles-session-players.md));
  - the caution over what a step already did: no follow-up asks a player to repeat it, and a new session is told that it may already have been done.

### 7. A member of a parallel group

- Each member of a group is a call of its own until the group settles [[call-continuation-17](../packages/call-continuation.md#call-continuation-17)].
  The members' first exchanges run together as today; a member's later exchange runs the same way, within its own allowance, so later exchanges of two members may overlap ([DR-067](067-parallel-proposals-through-the-shared-factory.md)).
- A member whose call stops or parks fails the group as a whole, as a member's failure does today, its accepted members included.
- The failure ends every member's call: a group has no checkpoint to return to [[recovery-1](../packages/recovery.md#recovery-1)], so a failed group offers what it offers today and no continuation, and a member's saved reply is kept for the report alone.

### 8. Adoption

- The player result contract, and the host's bridge that validates each result of a player call, admit an optional observation of work left running before adopting a runtime that emits it.
  Where it is absent, nothing else changes [[call-continuation-19](../packages/call-continuation.md#call-continuation-19)].
- The linker definition that states the runtime's re-ask, adjudication reply, and retry changes with them, and SLC adopts the release that carries it before it compiles against that release [[4]].

### 9. What changes in the records amended

| Record | Change |
| --- | --- |
| [DR-005](005-boss-reply-suspension-path.md) | A Boss message routed to an open call continues it as his answer does, with no question pending (§4) |
| [DR-028](028-empty-ok-result-re-ask.md) | A player's empty reply is followed up once in a turn of Boss, as an exchange of its call, and a second one stops the call under `no-outcome`; the re-ask of a Captain call without tools is unchanged |
| [DR-034](034-durable-failure-retry-continuity.md) | A retry of a player step returns to it from the invocation checkpoint and continues a started call, by itself only after a saved reply (§3) |
| [DR-040](040-outcome-authority-effect-reconciliation.md) | The adjudication gains evidence (§4), and a reply may be read as not yet an outcome |
| [DR-063](063-failures-explain-themselves.md) | The closed causes gain `no-outcome`, and `runtime-defect` narrows: it no longer names a twice-empty reply or one that fits no outcome |
| [DR-067](067-parallel-proposals-through-the-shared-factory.md) | A member's later exchanges run within its own allowance, and a member whose call stops or parks fails the group |
| [DR-069](069-captain-prepares-step-recovery.md) | A retry of a player step continues a started call; automatic recovery takes on a stopped call within its allowance, and never one that no outcome can fit (§5) |
| [DR-073](073-durable-step-progress.md) | The journal records each exchange and the allowance it spends, and the invocation checkpoint keeps the call's identity and exchange count past the turn |
| [DR-089](089-judge-replies-take-the-machines-shapes.md) | The adjudication's reply gains the readings of §2 in place of its answer that none fits |
| [DR-090](090-every-role-hears-the-boss.md) | A prompt may carry Captain-marked follow-ups after the exchanges, and its first block the instruction to finish, wait, and verify (§4); Boss's words routed to an open call are an exchange with no question before them |

## Consequences

- A player that replies "subagents are on it" is asked, on its own session, to check the work it delegated, collect what results there are, finish what remains, and report what it verified.
  The Captain claims nothing about what became of that work, which the promise does not show.
- The Captain may misread a reply:
  - a finished reply read as unfinished costs one bounded exchange;
  - an unfinished reply read as an outcome is caught only by the steps that follow, where the playbook has a check;
  - a reply read as a question for Boss costs him one answer;
  - a follow-up can steer only within a step whose outcomes are not its to change.
- A stubborn failure costs at most two more turns of a player under one allowance before it parks.
- The session Captain's controller and its closed actions are unchanged [[1]], and no working playbook's source changes.
- The change is in the runtime and the shell: the adjudication's instruction, evidence, and reply, the player prompt's blocks, the continuation of a call, the journal, the result contract, the linker definition, and the published cause.
- A host sees each follow-up as another call of the same step by the same player, a parked call as the failed step it sees today, and one new cause; Spex's catalogue of causes gains it.
- The checkpoint and the journal gain members, so every host sharing a store upgrades together before any writes them ([DR-073](073-durable-step-progress.md)).
- An optional runtime observation of work left running can inform the reading, and neither that observation nor its absence shows what finished.

## References

[1]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/053-recovery-controller-discrimination.md "SLC DR-053: Recovery-capable controller discrimination"
[2]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/057-foreground-claude-subagents.md "Cligent DR-057: Foreground Claude Subagents"
[3]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/packages/adapters/opencode.md#opencode-6 "Cligent opencode-6: delayed background work from an earlier invocation"
[4]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/028-contract-based-adoption-without-recompilation.md "SLC DR-028: Contract-based adoption without recompilation"
