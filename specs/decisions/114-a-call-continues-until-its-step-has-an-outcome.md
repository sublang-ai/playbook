<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-114: A Call Continues Until Its Step Has an Outcome

## Status

Accepted (2026-12-05); revised (2026-12-13).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-028](028-empty-ok-result-re-ask.md), [DR-034](034-durable-failure-retry-continuity.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-062](062-pre-existing-changes-are-context.md), [DR-063](063-failures-explain-themselves.md), [DR-067](067-parallel-proposals-through-the-shared-factory.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-088](088-a-commit-outcome-takes-every-new-commit.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md).
Amended by [DR-115](115-boss-is-told-what-the-ledger-proves.md), [DR-123](123-check-the-outcome-before-delivery.md).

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
  Cligent 0.41.0 requests foreground execution for new Claude Agent and Task calls, with a query-level background-task switch in auto mode, while documented exceptions can still leave work running [[2]].
  OpenCode may deliver delayed work to the same session later [[3]].
  A player must still wait for and verify work it starts before reporting the step's result.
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
  - a new session opened on the Captain's judgment that the old one's content is at fault: the accepted records permit a fresh attempt only on a definite rejection ([DR-049](049-portable-session-contract.md)), a reading without tools cannot establish that fault, and a session that keeps failing stays Boss's to end;
  - holding a call that keeps no baseline because the checkout changed while it waited: nothing of the call is there to protect, and Boss would have to undo his own edit before he could answer;
  - parking a call with the machine still at its working step, or one region of a cohort alone: every rule that settles a turn, saves a position, or fences a return reads a machine that has left its working states, and a group has no checkpoint to return to.

A 20.0.0 host can leave a player waiting for Boss with no call identity or exchange count in its checkpoint.
Reconstructing those fields only in the runtime makes an unchanged job fail the host's comparison before Boss can answer.
Assigning a fresh identity on each read would also make two readings of the same checkpoint disagree.

## Decision

### 1. The model

- A step's call of a player is one logical operation that stays open until a declared outcome is accepted, Boss ends it by one of the existing endings or a return to an earlier step, it would park in a step whose invocation has no checkpoint or no description for a retry (§5), or its cohort fails (§7).
  The machine advances only on an accepted outcome, and stands meanwhile where the compiled machine puts it today: at the step while an exchange runs, in the authored wait while Boss is asked, and in its failure state once the call stops or parks (§5) or is held while it stands at the step (§3).
- A call is made of exchanges: one message to the player and the reply to it.
  Each exchange is a call on record as today, with its own prompt, text, and trace entries.
- From its first exchange that leaves a change, or that asks Boss a `deferred` question, it keeps one baseline [[call-continuation-1](../packages/call-continuation.md#call-continuation-1)], and only the cumulative receipt from that baseline through the last observation proves an outcome: the proof an answered question already has ([DR-040](040-outcome-authority-effect-reconciliation.md)), now every such call's.
  Until then the call has left nothing to keep: each exchange starts from the repository as it then is, and is proved by its own receipt.
  What the call's own earlier exchanges left in the repository is told to the player as that call's work, never as changes that were there before it ([DR-062](062-pre-existing-changes-are-context.md)).
- Three parties each decide one thing:

  | Who | Decides | On what |
  | --- | --- | --- |
  | The runtime | Whether an exchange may start, and whether the receipt proves an outcome | Its own repository evidence (§3) |
  | The Captain | What a reply is, and what to say to the player | A reading without tools, of bounded evidence, under one authored scope (§4) |
  | Boss | What is wider: his own words to the player, going back, an ending | His message, or his or a host's selection of an advertised action |

- By itself the Captain's side starts at most two exchanges of a call in one turn of Boss (§5).

### 2. What happens when an exchange ends

- The runtime's evidence is taken first and the reading second, in one fixed order [[call-continuation-6](../packages/call-continuation.md#call-continuation-6)]:

  | The exchange | Is | By |
  | --- | --- | --- |
  | Fails the repository check (§3), ended aborted, ended in error, or returned no result | Not read: the call is held, parks open, or stops, under the cause each has today | The runtime |
  | Gave an empty reply | Answered once in a turn of Boss, in fixed words | The runtime |
  | Gave any other reply | Read as a declared outcome, a question only Boss can answer, not yet an outcome, or one that no declared outcome can fit | The Captain (§4) |

- A reply the adjudication cannot read, its call failing or its reply staying invalid after one correction, stops the call under the cause that failure has today.
- A declared outcome requires a matching receipt and the applicable live guard check under [DR-123](123-check-the-outcome-before-delivery.md).
  Where the receipt contradicts it, the runtime states its finding to the player in fixed words, once in a turn of Boss.
- A reply read as not yet an outcome, such as unfinished or promised work, a malformed reply, or work left uncommitted, is followed up, or stops the call where the reading writes no follow-up; one that no outcome can fit parks the call (§5).
- A question for Boss is admitted whatever the call has already committed or edited, and his answer is the call's next exchange.
  The reply that relays it tells Boss what the call has committed, as every reply tells the facts he is still owed, so no commit waits for the call's end to be seen ([DR-115](115-boss-is-told-what-the-ledger-proves.md)).
- `no-outcome` is a new cause, for a call that stops or parks after an empty reply, a reply not yet an outcome, or one no outcome can fit [[call-continuation-7](../packages/call-continuation.md#call-continuation-7)].
  `runtime-defect` keeps to a failed invariant of the runtime or host ([DR-063](063-failures-explain-themselves.md)).

### 3. The repository check is the runtime's

- The runtime makes the check when an exchange ends, before its reply is read, and again before the next exchange starts, whoever asks for that exchange [[call-continuation-2](../packages/call-continuation.md#call-continuation-2)].
- It passes only what this call may do from its baseline.
  A player's own unfinished work therefore passes: a commit not yet made, edits not yet committed, or a commit with work left beside it, in a step that may change the repository.
- Between exchanges it compares only where the call keeps a baseline (§1): the repository must still be as last observed, the branch included ([DR-090](090-every-role-hears-the-boss.md)).
  A call that keeps none goes on from the repository as it is, and its player is told in fixed words that it differs and which branch HEAD names, to verify again whatever it relies on.
- Where it fails, the call is held and no exchange starts: reconciliation and abandonment are Boss's to select ([DR-040](040-outcome-authority-effect-reconciliation.md)), and a message from him starts no player.
  Held before an exchange takes the machine out of its wait or its failure state, it stays there; held while it stands at the step, at an exchange's end or before a further exchange of the turn, it settles in its failure state as a failed step leaves it, where those controls are advertised.
  A hold made before an exchange has no receipt to read its cause from: the cause is `foreign-change`, read from the call's last observation and the one the check made, and Boss is told that the repository was changed while the step's call was stopped ([DR-063](063-failures-explain-themselves.md)).
- A held call returns to its question, or is parked open where it waited on none, only once the runtime has verified the repository, the branch HEAD names included, against the call's last passing observation, by a read-only step's recorded restoration ([DR-069](069-captain-prepares-step-recovery.md)) or by the reconciliation Boss selects, which restores nothing and starts no player [[call-continuation-3](../packages/call-continuation.md#call-continuation-3)].
- A held call whose saved evidence establishes that nothing changed, its latest exchange's complete after observation holding the HEAD and content of its first, as after an answer refused on a branch switched at the same commit where the question was asked before any change, lists no unresolved effect, and Boss's abandonment ends it with no unresolved settlement and no change attributed to the player [[playbook-captain-58](../packages/playbook-captain.md#playbook-captain-58)].
- Any other change a preparation makes is the Captain's own, kept apart from the receipt and counted as present before the player's work ([DR-062](062-pre-existing-changes-are-context.md)), for a call that is not held: where the call keeps no baseline nothing is observed or recorded, the change being part of the baseline its next exchange takes; under a kept baseline it is observed and recorded on the call, and admitted only where it moves no commit, switches no branch, and alters nothing the call's last observation showed as changed.
  Under a kept baseline no preparation starts unless the repository is still as the call last observed it, and the call is held instead [[call-continuation-4](../packages/call-continuation.md#call-continuation-4)].
- An exchange whose start is on record without its result is unfinished, never passed by this check: its worker may outlive its host, so equal files do not show that it stopped ([DR-073](073-durable-step-progress.md)) [[call-continuation-5](../packages/call-continuation.md#call-continuation-5)].
- The Captain's reading has no part in the check and cannot waive it.

### 4. The reading and the follow-up are the Captain's

- The adjudication makes the reading in its one reply and, where it reads a reply as not yet an outcome, writes the follow-up there [[call-continuation-8](../packages/call-continuation.md#call-continuation-8)].
  The last two readings of §2 replace its answer that no outcome fits ([DR-089](089-judge-replies-take-the-machines-shapes.md)).
- It stays a fresh, tool-free call, and decides no repository fact: an outcome's effect is still proved by the receipt alone.
- It is given bounded evidence, and is told what the bound leaves out: the step's instruction and declared outcomes, the call's exchanges, the run's exchanges with Boss, the runtime's finding from the cumulative receipt, any optional observation of work the turn left running, and what is left of the allowance.
- The scope of a follow-up is one authored instruction, the runtime's for every playbook, and not a list of permitted messages [[call-continuation-9](../packages/call-continuation.md#call-continuation-9)]:
  - it may say whatever helps the player finish the step as its playbook wrote it;
  - it speaks as the Captain, and states nothing the supplied evidence does not show;
  - it adds no work, changes no requirement, names no outcome to claim, answers nothing that is Boss's to answer, and undoes nothing;
  - it does not repeat a follow-up that the evidence shows left the reply unchanged, and where no message would move the step it writes none and says what would.
- A follow-up is carried under the Captain's own mark: on the player's own session without the step's prompt again, and on a new session after the prompt and what the receipt shows the call has already done [[call-continuation-10](../packages/call-continuation.md#call-continuation-10)].
  After an exchange that ended in error or aborted and returned no reply, nothing shows that the player's session received the step's prompt, so the next exchange is composed as for a new session even where it resumes that session.
- Boss's own words are the wider scope: those the Captain routes to an open call reach its player unchanged as a Boss exchange, whatever they ask, wherever §3 allows [[call-continuation-11](../packages/call-continuation.md#call-continuation-11)].
- Every player prompt carries an instruction that claims nothing of any runtime: finish the step and report its result in this reply, and wait for and verify any work it starts before replying [[call-continuation-18](../packages/call-continuation.md#call-continuation-18)].

### 5. The allowance, and a call parked open

- In one turn of Boss the Captain's side starts at most two exchanges of a call by itself: a follow-up, the runtime's fixed words, and a continuation that automatic recovery starts each count as one [[call-continuation-12](../packages/call-continuation.md#call-continuation-12)].
- An exchange that Boss's message starts, or his or a host's selection of an action, is his and opens a turn.
- The shell marks the continuation that automatic recovery starts when it applies it, since only the shell knows a turn of Boss; the runtime counts it against the allowance and refuses it where the allowance is spent or no outcome can fit.
- A call that stops with allowance left is automatic recovery's to take on as [DR-069](069-captain-prepares-step-recovery.md) decides, and its continuation is the call's next exchange [[call-continuation-13](../packages/call-continuation.md#call-continuation-13)].
- A call parks open when its allowance is spent, when no declared outcome can fit, when an exchange ended aborted, when it stopped and automatic recovery did not continue it, or when it returns from a hold waiting on no question (§3) [[call-continuation-14](../packages/call-continuation.md#call-continuation-14)]:
  - the machine parks in its failure state, as a failed step leaves it today, and the call stays open, unless its invocation has no checkpoint to return to or its state publishes no description to label a retry, where the failure ends it as today and no further exchange of it is offered [[call-continuation-26](../packages/call-continuation.md#call-continuation-26)];
  - it is shown to Boss as a failure with the cause and account of its last exchange;
  - it advertises its continuation (§6), the return to an earlier step wherever §6 offers one, which ends the call, and the existing endings, and no reconciliation;
  - a message from Boss that the Captain routes to it is its next exchange, by that continuation.
- Each exchange, with the allowance it spends, is recorded before it starts and again with its result ([DR-073](073-durable-step-progress.md)) [[call-continuation-16](../packages/call-continuation.md#call-continuation-16)].
  The journal ends with its turn, so the step's invocation checkpoint keeps the call's identity and the count of its exchanges for a later turn or a restarted host, whose reading is told how many earlier exchanges it is not shown.
- On restore or adoption, the runtime and host read a missing call from the same evidence under one rule [[recovery-2](../packages/recovery.md#recovery-2)].
  An operation named by the invocation's boundary supplies its identity and count while it lacks a final logical receipt.
  Otherwise the saved invocation identifies one exchange under a stable UUID derived with the frame's session id, using the source session on adoption.
  Once the ledger and any interrupted position are established, the host takes this reading on the validated source before restoring the shell and compares the whole export against it before work [[playbook-cli-119](../packages/playbook-cli.md#playbook-cli-119)].
  The export supplies no part of the expected snapshot.

### 6. What retry becomes

| What was called retry | Is | When |
| --- | --- | --- |
| Continue | The next exchange of the open call, on the player's own session, carrying as its follow-up what a preparation found for the player ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)), else the reading's kept account, else the fixed request to go on with the step and reply with its result | An exchange started and the session can be resumed |
| Call afresh | The next exchange of the same call on a new session (§4) | An exchange started and the player holds no token or the provider definitely rejected the one held |
| Start a call | The first exchange of a fresh call at the same step, with its original prompt | Zero exchanges started |
| Run again | The same invocation once more, as today | The step calls no player: a script step, or a direct Captain step |
| Go back | A new invocation of an earlier step | The call keeps no baseline, today's rules offer it, which they do not once the attempt changed the repository, and Boss chooses it |

- A retry of a player step returns the machine to that step from its invocation checkpoint.
  It starts a fresh call where no exchange started [[call-continuation-16](../packages/call-continuation.md#call-continuation-16)] and continues the existing call once an exchange has started [[call-continuation-15](../packages/call-continuation.md#call-continuation-15)].
  A parked call advertises its continuation under today's retry identities and labels, and applying one continues the call, subject to §3.
- Neither a return to an earlier step nor a fresh directive passes a call parked open that keeps a baseline, which Boss continues or ends: today's check reads only the failed attempt's boundaries, and the call's work may lie in an earlier one [[playbook-runtime-71](../packages/playbook-runtime.md#playbook-runtime-71)].
- What falls away for a player step: the rule that a retry needs unchanged boundaries, and the fence over a call that left a commit unmade or its own work uncommitted.
- What stays:
  - receipts, the repository claim, and the journal;
  - the fence wherever §3 refuses an exchange, and the restoration of a step that may change nothing, which the call's next exchange now follows;
  - the assessment of a saved result without another exchange ([DR-069](069-captain-prepares-step-recovery.md)), offered for a call's only exchange too, and what automatic recovery continues by where it is offered;
  - the refusal of a call whose settings its adapter cannot enforce on the resumed session, which opens no new session ([DR-032](032-explicit-roles-session-players.md));
  - the caution over what a step did outside the repository: no follow-up asks a player to repeat it, and a new session is told that it may already have been done.

### 7. A member of a parallel cohort

- Each member of a cohort is a call of its own until the cohort settles [[call-continuation-17](../packages/call-continuation.md#call-continuation-17)].
  The members' first exchanges run together as today; a member's later exchange runs exclusively, within its own allowance, as its re-ask and its resumption after an answer run today ([DR-067](067-parallel-proposals-through-the-shared-factory.md)).
- A member may change nothing, so §3 admits no repository change by it.
- A member whose call is held, stops, or parks fails the cohort as a whole, as a member's failure does today, its accepted members included.
- The failure ends every member's call: a group has no checkpoint to return to [[recovery-1](../packages/recovery.md#recovery-1)], so a failed cohort offers what it offers today and no continuation.

### 8. Adoption

- The player result contract, and the host's bridge that validates each result of a player call, admit an optional observation of work left running before adopting a runtime that emits it.
  Where it is absent, nothing else changes [[call-continuation-19](../packages/call-continuation.md#call-continuation-19)].
- The linker definition that states the runtime's re-ask, adjudication reply, and retry changes with them, and SLC adopts the release that carries it before it compiles against that release [[4]].

### 9. What changes in the records amended

| Record | Change |
| --- | --- |
| [DR-005](005-boss-reply-suspension-path.md) | A Boss message routed to an open call continues it as his answer does, with no question pending (§4) |
| [DR-028](028-empty-ok-result-re-ask.md) | A player's empty reply is followed up once in a turn of Boss, as an exchange of its call, wherever §3 allows, and a second one stops the call under `no-outcome`; the re-ask of a Captain call is unchanged |
| [DR-034](034-durable-failure-retry-continuity.md) | A retry of a player step returns to it from the invocation checkpoint and continues a started call, whatever its boundaries show |
| [DR-040](040-outcome-authority-effect-reconciliation.md) | One baseline and cumulative receipt serve every continuation of a call that keeps a baseline, each gated by §3; the adjudication gains evidence and still decides no repository fact (§4); a call's own unfinished work is continued, not fenced; a question is admitted after the call's own commits (§2); a reconciliation returns any held call, to its question or parked open, not only one with a pending question, and a held call whose saved evidence establishes that nothing changed lists no unresolved effect and is abandoned without the durable mark, its receipt issued once its stack is disposed and its `clear` staged and a later failure to publish that receipt changing none, inconclusive evidence keeping its entry (§3) |
| [DR-062](062-pre-existing-changes-are-context.md) | Within a call, its own earlier work is the call's, and a preparation's change counts as present before the player's work (§3); the prompt and the report to Boss claim of such changes only that the player did not make them |
| [DR-063](063-failures-explain-themselves.md) | The closed causes gain `no-outcome`, and `runtime-defect` narrows: it no longer names a twice-empty reply or one that fits no outcome; `foreign-change` also names a kept call's repository found changed before its next exchange (§3) |
| [DR-067](067-parallel-proposals-through-the-shared-factory.md) | A member's later exchanges run exclusively within its own allowance, and a member whose call stops or parks fails the cohort |
| [DR-069](069-captain-prepares-step-recovery.md) | A retry of a player step continues a started call; automatic recovery takes on a stopped call within its allowance, and never one that no outcome can fit (§5); a read-only step's restoration is followed by the call's next exchange, and a preparation's own change is admitted only for a call that is not held: part of the next exchange's baseline, unrecorded, where the call keeps none, and under a kept baseline observed, recorded apart from the receipt, and admitted only where no commit moves and nothing its last observation showed as changed is altered, no preparation starting there unless the repository is still as last observed (§3) |
| [DR-073](073-durable-step-progress.md) | The journal records each exchange and the allowance it spends, and the invocation checkpoint keeps the call's identity and exchange count past the turn |
| [DR-088](088-a-commit-outcome-takes-every-new-commit.md) | A commit claimed and not borne out by the receipt is stated to the player before it fails as `commit-missing` (§2); the retry fence it cites no longer bars a player step's continuation |
| [DR-089](089-judge-replies-take-the-machines-shapes.md) | The adjudication's reply gains the readings of §2 in place of its answer that none fits |
| [DR-090](090-every-role-hears-the-boss.md) | A prompt may carry Captain-marked follow-ups after the exchanges, and its first block the instruction to finish, wait, and verify (§4); §3's check reads the branch an observation recorded, for a call that keeps a baseline, a call that keeps none is told the branch, and no receipt reads it; Boss's words routed to an open call are an exchange with no question before them |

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
- The change is in the runtime and the shell: the adjudication's instruction, evidence, and reply, the player prompt's blocks, the gate and continuation of a logical operation, the journal, the result contract, the linker definition, and the published cause.
- A host sees each follow-up as another call of the same step by the same player, a parked call as the failed step it sees today, and one new cause; Spex's catalogue of causes gains it.
- The saved logical operation and the journal gain members, so every host sharing a store upgrades together before any writes them ([DR-073](073-durable-step-progress.md)).
- A waiting job can take Boss's answer across the upgrade under its recorded definitions.
  Changing a recorded definition can still block continuation [[playbook-cli-22](../packages/playbook-cli.md#playbook-cli-22)].
  The player continues from the full task and Boss's answer in a fresh conversation because an earlier unscoped player hint cannot identify the job [[session-storage-6](../packages/session-storage.md#session-storage-6)].
- A retryable 20.0.0 player failure with no unfinished logical operation counts as one started exchange [[recovery-2](../packages/recovery.md#recovery-2)], so retry continues that call [[recovery-3](../packages/recovery.md#recovery-3)].
  Each nested frame keeps its position and the leaf returns through the saved edges once [[playbook-captain-42](../packages/playbook-captain.md#playbook-captain-42)].
  A parallel cohort keeps its pending questions [[playbook-runtime-88](../packages/playbook-runtime.md#playbook-runtime-88)] without gaining a group checkpoint [[recovery-1](../packages/recovery.md#recovery-1)].
- Recovery reports the saved position before Boss chooses whether to continue [[recovery-27](../packages/recovery.md#recovery-27)].
  If an exchange consumed a deferred question and left unresolved effects without a restorable checkpoint, reconciliation cannot reopen the call [[playbook-runtime-73](../packages/playbook-runtime.md#playbook-runtime-73)].
  Boss can select `Abandon unresolved workflow attempt` [[playbook-runtime-79](../packages/playbook-runtime.md#playbook-runtime-79)] to end the run and keep the files.
- An optional runtime observation of work left running can inform the reading, and neither that observation nor its absence shows what finished.

## References

[1]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/053-recovery-controller-discrimination.md "SLC DR-053: Recovery-capable controller discrimination"
[2]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/057-foreground-claude-subagents.md "Cligent DR-057: Foreground Claude Subagents"
[3]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/packages/adapters/opencode.md#opencode-6 "Cligent opencode-6: delayed background work from an earlier invocation"
[4]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/028-contract-based-adoption-without-recompilation.md "SLC DR-028: Contract-based adoption without recompilation"
