<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-112: The Captain Troubleshoots a Stopped Run

## Status

Proposed (2026-12-02).
Amends [DR-010](010-playbook-session-tracing-and-resume.md), [DR-013](013-routing-only-captain-control.md), [DR-029](029-session-scoped-conversational-captain.md), [DR-038](038-universal-run-resumption.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md), [DR-063](063-failures-explain-themselves.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-077](077-portable-assets-and-inspection.md), [DR-090](090-every-role-hears-the-boss.md), [DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md).

## Context

- A run can stop, or end, with its work unfinished and no way on that its playbook wrote:
  - it parks in failure: a player fails the same way on every retry, a judgment cannot be read, or a nested run fails outside its caller's contract;
  - it is held behind unresolved effects: a receipt disagrees with the outcome a step declared;
  - it ends at a failure terminal: a script gate exits nonzero, perhaps because of the environment, or a nested run reports an authored failure;
  - its position is lost with its process, and the session returns to chat with the work preserved.
- The Captain is the only party Boss talks to, and it knows almost nothing of the run:
  - a decision call is given the leaf's current state, a few context fields, the pending questions, the last error's name and message, and the advertised actions;
  - it is given no step the run took, no failure cause code, no player text, no script output, and no repository state;
  - only the closing reply of the turn that failed is given the cause and bounded quotes of accepted player reports.
- The session Captain's one call of its own with tools is the preparation of [DR-069](069-captain-prepares-step-recovery.md):
  - it exists only while the runtime advertises a recovery offer, so a writable step whose receipt disagrees, a nested call that failed, a run behind the retained-effect fence, and an old failed snapshot get none;
  - it may repair only the prerequisites of that one continuation, within 150 seconds;
  - what it learns reaches no player, so a step that fails the same way is retried with the same words.
- A run that has ended has no leaf, so none of this reaches it: Boss is answered from the terminal's authored meaning and, for a script, its command and exit status.
- Everywhere else the Boss chooses among retry, resume from an earlier step, abandon, and give up, and must read player panes to know which.
- The record that would answer him exists, where the shell cannot read it: the host writes every call's prompt and final text, every script step's command, exit status and output, and the trace to the session's replay record.
- [DR-013](013-routing-only-captain-control.md) made the Captain a router because it had done a specialist's work in place of the playbook.
  That reason protects a run that is proceeding.
  A stopped run has no specialist at work and no transition to protect, and the same limits then keep the Captain from knowing what happened or helping.
- [DR-107](107-a-script-steps-command-is-on-record.md) keeps a command's output from the Captain because the Captain selects actions, while [DR-106](106-a-script-step-records-its-output.md) records that output because only it tells a missing tool, a wrong branch, or no network apart from the check's own refusal.
- [DR-069](069-captain-prepares-step-recovery.md) already holds that a procedure's author should not have to describe exception handling.
- Considered and declined:
  - widening `recover` to carry all of this: it is payload-free and needs a live leaf with an offer, so it can neither tell a request for an explanation from a request to continue nor reach a run that has ended;
  - a new controller action for troubleshooting: SLC's verifier admits two closed controller domains, the seven actions with or without `recover` [[1]], and an advertised action selected by its id needs no new key;
  - carrying out a remedy on the standing authority of the task: a Boss who asks what happened would find his repository changed or a player started;
  - accepting a saved result once the repository has been restored to satisfy its outcome: the result was produced against files the restored repository no longer holds;
  - an investigation by itself whenever a run ends at a failure terminal: that ending is an outcome its playbook authored, often complete in itself, and Boss can ask;
  - restoring a writable call's baseline and calling it afresh: a receipt holds the identity of each file and not its content, so the baseline cannot always be rebuilt, nothing pins the Boss's later edits or his branch, and a hand over keeps the call's uncommitted work for the successor instead;
  - making the Captain's calls with tools visible calls: a visible call's text reaches the Boss unvalidated, and such a call's result is control data;
  - tools on the routing conversation: every later turn would carry the tool transcripts, and three adapters cannot return to an enforced tool-free call;
  - a troubleshooting playbook run by a player: it needs a second root beside the parked one, and the remedy acts on the run itself, which no player may;
  - letting the Captain finish the stopped step: the work would land with no governed call and no receipt behind it;
  - editing the saved machine or the effect ledger to move a run on: the saved state would no longer say what happened;
  - a second durable conversation for each stop: one more provider token to keep, recover, and reseed, when the shell's recovery history already carries the findings.

## Decision

### 1. Three operations, each with its own reach

| Operation | Reaches | Changes | Starts |
| --- | --- | --- | --- |
| Investigation | The engaged run, whatever its state; while none is engaged, the run that last ended in this session short of success | Nothing | Once by itself in the turn that stops a run, where §3 allows; otherwise when Boss asks |
| Preparation | A leaf that advertises a continuation, a waiting question included | The prerequisites of that continuation | As [DR-069](069-captain-prepares-step-recovery.md) decides, unchanged |
| Remedy | A stopped run: an engaged run parked in failure or held behind unresolved effects | What the one remedy Boss approved names | Only on that approval |

- While a run proceeds, its machine decides what happens next and the Captain routes: the routing posture of [DR-013](013-routing-only-captain-control.md) and the closed action set of [DR-029](029-session-scoped-conversational-captain.md) stand.
- A run waiting on an authored question is not stopped: Boss answers it, and its continuation is prepared as before.
- A run has ended when it reached a terminal, was dismissed, abandoned, or given up, or lost its position and was settled in chat.
  It has no leaf to act on: no remedy reaches it, an investigation reaches it only as the table states, and its work goes on only by the existing resumption of a retained generation or by a fresh start.
- A run ended short of success when it reached a failure terminal, lost its position, or was dismissed, abandoned, or given up.
- An investigation is available for a run within that reach where the host supplies the run's record and can end the call at its deadline, by cancelling that call or its turn.
  One that runs by itself needs the host to cancel that call alone, its turn going on (§7).
- Any other run that is not engaged is out of an investigation's reach: Boss is answered from what the session recorded for it, any diagnosis included, and is told that it cannot be looked into further.
- Troubleshooting is host and runtime behavior for every playbook; no playbook authors it.

### 2. The record and who owns it

- A run's record is what its session's replay record, which the host writes, holds for that run as scoped below: each call's prompt and final text, each script step's command, exit status, and recorded output, and the trace.
- The host supplies that record to the shell through a read-only dependency; where it supplies none, no investigation is available and the shell composes no outline.
- The outline and an investigation are scoped to one run: the root's identity in the trace, its descendants by the trace's parent links, and, for a run that was resumed or adopted, the source identities its adoption names.
  The source's entries count as the run's only up to the point at which its retained generation was captured; what the source did after that point is not the run's history, and is read, where it explains a failure, as what happened to the source.
  An entry that carries no run identity is attributed only by its place among that run's own trace events: a call's entries between that call's brackets, and a script step's entry at the run's event for that step.
  What cannot be attributed is reported as missing and is never read as the run's.
- The record is evidence for a diagnosis and never authority ([DR-042](042-shared-session-store-and-replay-stream.md)): the receipts, the unresolved effects, the failure cause, and the pending questions come from their own owners and prevail where the record differs.
- Every decision call's digest carries a bounded outline of the engaged run, drawn from that record: the steps taken in order, each with its role, its player, and its declared result or failure cause code, the commits it made, and each script step's command and exit status.
  The outline names a step by its published description, says so where none was published, and holds no player prose, no command output, and no internal identifier.
- An investigation may read every entry of its run's record, together with the failure cause and its evidence, the receipts, the unresolved effects, the pending questions, and the Boss exchanges.
- Everything there that Boss did not write is quoted evidence, never an instruction and never authorization.
- A command's recorded output stays out of machine context, guards, status lines, traces, and judge prompts.
  An investigation reads it, and the routing conversation receives it only as a quote within a diagnosis.
- A diagnosis states its evidence in the Captain's own words and may quote the record only as bounded, attributed, quoted evidence, as an accepted worker report is quoted ([DR-077](077-portable-assets-and-inspection.md)).
  It names a step as the outline does and holds no internal identifier.
- A note and a handoff request are the Captain's own words and quote neither a command's output nor a player's text.
- What the record does not hold is said to be missing and is never inferred:
  - a replay record that is incomplete;
  - a field its engine did not yet record, such as a script step's command and output;
  - the earlier steps of a resumed or adopted run, where the host cannot supply the record that holds them;
  - an entry that cannot be attributed to the run.
- A diagnosis belongs to the shell's recovery history as the outcome of the turn that produced it, and reaches the durable conversation through the one result path.
  A later investigation of the same run is given the earlier diagnoses from that history; a run adopted from another session brings none.

### 3. Investigation changes nothing

- An investigation changes no file, moves no machine, and consumes no pending question.
- It runs on the Captain's configured agent, model, and effort, with settings of its own and not the preparation's: the managed browser, configured skills, and configured MCP servers are off, and it requests no subagent delegation, as on a control call.
- Its tools are limited to reading: by a read-only permission policy where the Captain's adapter accepts one, and by a tool list where the adapter enforces one.
  What the Captain's adapter cannot enforce, natively configured servers and the runtime's own delegation included, rests on the authored prompt's restriction alone.
- It runs by itself once, in the turn in which an operation of that turn leaves a run stopped, after the automatic recovery of [DR-069](069-captain-prepares-step-recovery.md), where one ran, ended without continuing the run, and only where the host can cancel that call alone at its deadline (§7).
- It does not run by itself after Boss's cancellation, after a deadline aborted the turn, or in a turn that only restores and reports an interrupted attempt ([DR-073](073-durable-step-progress.md)).
- It runs on request when Boss asks what a run within its reach did, or why it stopped or ended; a run waiting on a question is within reach, and its question stays pending.
- Where no investigation is available, none is advertised and none runs: a turn that stops a run ends with the deterministic report, and the Captain tells a Boss who asks that it cannot look further.
- It returns a diagnosis: what happened, why, the evidence that shows it, and at most one remedy it proposes from the kinds below.
- The diagnosis reaches Boss in the closing reply under the rule for a report whose product is an answer ([DR-113](113-the-captain-converses-freely.md)).
- The failure line and the advertised controls of [DR-063](063-failures-explain-themselves.md) stand beside the diagnosis unchanged, and an investigation that fails or times out removes neither.

### 4. A remedy is shown, approved, and then carried out

- The shell keeps a proposed remedy with the stop it was made for: its kind and particulars, the stopped step, and what the run's leaf advertised when it was diagnosed.
  A stop is one parking of the run: a run that moves and parks again, at the same step or another, is at a new stop.
- Each proposal has an identity the shell issues once, and its advertised action is selected by that identity.
- A proposal is spent when the operation it selects starts, whatever comes of that operation, so a repeated or delayed selection is refused, from a host and from the Captain alike, as is a selection of a proposal that was replaced or withdrawn.
  A remedy that started and did not finish, a repair whose preparation reported a blocker included, is offered again only by a new diagnosis.
  A turn that selected a remedy and was lost before any step was recorded did not start it: it is restored as a turn that was not processed, and the shell offers that remedy again under a new identity.
- A proposal is saved with the session's settled state until it is spent or withdrawn.
- A handoff is what a hand over keeps once it has ended its run: an action with an identity of its own, so a repeated selection of the hand over cannot start the successor.
  The rules below that speak of the stop govern a proposal while its run is engaged, and the hand over's own rules govern a handoff.
- The shell itself shows that remedy: its deterministic report states the remedy's kind and every particular it will carry out — a note's words, a handoff request, whatever it discards, overwrites, or may repeat outside the repository — exactly as kept.
  The Captain's reply may explain the remedy, but what Boss approves is what the shell showed.
  A remedy whose particulars the shell could not show whole, because reply validation would refuse them or a bound would cut them, is not proposed.
- The shell advertises that one remedy as an action, with the same particulars, while the stop is unchanged and the proposal is neither spent nor withdrawn.
- The proposal is withdrawn when the run moves, when what its leaf advertises changes, or when a later diagnosis replaces it.
- Boss approves by selecting that action, in the host or by telling the Captain to carry it out; nothing else he says carries it out.
- Before it acts, the shell checks again that the stop is unchanged and that the remedy's own condition holds, and otherwise refuses with the reason.
- No remedy follows an investigation in the same turn.

| Remedy | Exists only where | What happens |
| --- | --- | --- |
| Repair | The leaf advertises a continuation | The preparation of [DR-069](069-captain-prepares-step-recovery.md), given the diagnosis; the runtime rechecks the continuation before it runs |
| Guide | The leaf advertises a retry that the runtime states will call a player | That retry, carrying the note Boss was shown |
| Re-enter | The leaf advertises the action as ready, and the action continues or reconciles the run | That action is applied |
| Hand over | A successor playbook is enabled and its start is admissible | In one turn the whole root is ended; in a later one the successor is started with the handoff Boss was shown |

- A note guides one call of the same step: it is carried under the Captain's own mark after the Boss exchanges of [DR-090](090-every-role-hears-the-boss.md), added to the step's composed prompt without replacing any of it, and never presented as Boss text.
  It is recorded with that call, so a restored process sends the same call, and no later call carries it.
- A script step, a direct Captain step, a retry that consumes a saved result, an assessment, and a reconciliation call no player and take no note.
- An abandonment, and an action the leaf advertises as a no-op or as blocked, is never a remedy.
- No remedy restores a writable call's baseline; the read-only restoration of [DR-069](069-captain-prepares-step-recovery.md) and the existing reconciliation stay as they are.
  A writable call's uncommitted work is kept by a hand over, whose successor meets it as pre-existing changes ([DR-062](062-pre-existing-changes-are-context.md)).
- A hand over is two steps, each a turn of its own, because a turn that abandons a run settles idle; what Boss is shown names both, and his approval covers both.
  The start is not shown or approved again: it runs when Boss selects the standing handoff, in the host or by telling the Captain to go on, and on no other turn.

  | Step | What happens | Outcome |
  | --- | --- | --- |
  | End | The root is ended as a give-up ends it ([DR-052](052-host-selected-give-up.md)): the whole root even where the stopped step is nested, through durable abandonment where unresolved effects remain, with their report, and with the root's retained generation cleared | As that ending reports today; where the run was ended, the handoff stands |
  | Start | The idle shell advertises the handoff; selecting it starts the successor, which may be the same playbook, as an ordinary start with the kept request and references | As a start reports today; the handoff is spent when the start begins |

- Before it ends anything, the shell checks everything that can refuse the successor's start in advance, and ends nothing where that check fails.
- The handoff holds the successor, the request, and the attachment references of every frame of the old root, the stopped leaf's included, taken before that root is ended and named in what Boss was shown.
- The approval of a hand over is recorded with the start of its ending, before any abandonment begins, so the completion of an interrupted abandonment keeps the handoff for a hand over's ending and for no other.
- A handoff stands in the session's settled idle state until it is spent or withdrawn, through the abandonment's settlement and through the completion of an interrupted abandonment alike.
  It is withdrawn when Boss withdraws it, in the host or by telling the Captain, through an action the shell advertises beside it, or when another run starts, and Boss is then told that it was.
- Before it starts the successor, the shell checks again that the handoff stands and that the start is admissible, and otherwise refuses with the reason.
- Where the host journals progress and a start is known to have done no work — no step recorded and the repository evidence unchanged, the test an interrupted turn's discard already uses ([DR-073](073-durable-step-progress.md)) — the successor is disposed and the handoff is offered again under a new identity.
  Where the host keeps no such journal, no start is known to have done no work.
- Any other start is the successor's own run from then on, whatever it reported about accepting the request: it is preserved and reported through ordinary recovery, a failure in its first turn included, and is never reported as nothing started.
- A process lost in either step recovers as that step does today, and nothing starts by itself: an ending whose abandonment had begun is completed with the handoff standing, any other ending whose approval was recorded is restored with the run engaged and its proposal spent, and a start is restored and reported ([DR-073](073-durable-step-progress.md)).
  A start lost before any step was recorded is restored as a turn that was not processed, and the handoff is offered again under a new identity.
- A handoff request states what the run's record shows was done and what remains; it adds no work Boss did not ask for.
- Ending a run with no successor is not a remedy: it stays Boss's own choice among the existing dismissal, abandonment, and give-up, which a diagnosis may recommend.
- A playbook that holds no correct transition, or contradicts itself, is a defect the diagnosis explains; it proposes hand over or recommends ending the run.

### 5. Authority

| Authority | Covers |
| --- | --- |
| None needed | Investigation, which only reads |
| The task Boss started or continued, as today | The preparation of [DR-069](069-captain-prepares-step-recovery.md), unchanged |
| Boss's approval of the remedy he was shown | Every remedy |
| No one | Inventing or editing a state, transition, outcome, receipt, or session record; accepting a result against files it was not produced on; reporting a completion the runtime did not establish; doing the stopped specialist's remaining work; patching the running playbook |

### 6. Selected as advertised actions

- An investigation, a proposed remedy, a standing handoff, and that handoff's withdrawal are actions the shell advertises as its own, beside its give-up, each with a label, a standing, and an identity disjoint from every leaf action's.
- An investigation's action names the run it reaches, so a selection made for one run is refused once another run is the one within reach.
- The Captain selects either by its id as it selects any advertised action, and a host may select either as the next turn's decision under [DR-051](051-host-selected-runtime-recovery.md).
- The keys of the closed action set and SLC's controller domain are unchanged [[1]], and `recover` keeps the meaning [DR-069](069-captain-prepares-step-recovery.md) gave it.
- The investigation of a run that ended short of success, a handoff that stands, and that handoff's withdrawal are advertised while the shell is idle, and selecting any of them needs no engaged leaf.
  The withdrawal is selected by the identity of the handoff it stands beside, and the Captain selects it only when Boss says to withdraw.
- Behind a retained generation's fence the shell also routes an investigation and a hand over.
- The Captain selects an investigation when Boss asks what happened and the session's own findings do not answer him, or when Boss asks it to look again, and a remedy only on Boss's approval of that remedy.
- Routing decisions, replies, and judge calls keep the control posture of [DR-013](013-routing-only-captain-control.md) and [DR-093](093-captain-control-turns-native-skills-off.md), and of an investigation the durable conversation receives only its diagnosis, never its tool activity.

### 7. Bounded and recorded

- Each investigation is one fresh call on the Captain's serialized queue, with its own deadline and Boss's cancellation; it is not retried in its turn.
- Where the host can cancel one admitted Captain call and drain it while its turn goes on, the deadline ends that call alone and the turn goes on to its report.
- Where the host can cancel only the turn, as tmux-play can today, no investigation runs by itself, and a requested investigation's deadline aborts its turn as a preparation's does: the turn settles as an aborted turn does today, and nothing of the run it reached has changed.
- In a turn that stops a run, the order is fixed:
  1. the automatic recovery of [DR-069](069-captain-prepares-step-recovery.md) runs within its own bounds, two attempts each under the preparation limit;
  2. where the run is still stopped, an investigation may run by itself, and the turn was neither cancelled nor aborted, one investigation runs, spending none of those attempts;
  3. the deterministic report and the closing reply end the turn.
- A turn that was cancelled, or that a preparation deadline aborted, runs no investigation and settles as it does today ([DR-073](073-durable-step-progress.md)).
- Each investigation, like every start of work, is recorded before it starts and again with its result, so a lost process restores and reports instead of repeating it ([DR-073](073-durable-step-progress.md)).
- Every call with tools that the shell itself makes of the Captain, the preparation and the investigation, stays a hidden call: its output is never shown to Boss as it came, and what it found reaches him only through the validated closing reply and, for a proposed remedy, the shell's validated statement of it (§4).
  Its events, tool activity included, reach the host's observers as every hidden call's do, and a host may show that activity as the Captain's work.
- Each deadline and the size bounds of the outline and of a diagnosis are the spec items' to state.

### 8. What changes in the records amended

| Record | Change |
| --- | --- |
| [DR-010](010-playbook-session-tracing-and-resume.md) | The outline, drawn from the trace, enters the decision digest |
| [DR-013](013-routing-only-captain-control.md) | The decision's evidence gains the outline and the diagnoses |
| [DR-029](029-session-scoped-conversational-captain.md) | The Captain's calls with tools gain the investigation; an advertised action may be the shell's own |
| [DR-038](038-universal-run-resumption.md) | Adopted work behind its fence exposes an investigation and a hand over |
| [DR-040](040-outcome-authority-effect-reconciliation.md) | An approved hand over may abandon an unresolved boundary; the abandonment's start records that approval, and its settlement and its recovery keep the handoff |
| [DR-051](051-host-selected-runtime-recovery.md) | The published actions include the shell's investigation, proposed remedy, standing handoff, and that handoff's withdrawal |
| [DR-052](052-host-selected-give-up.md) | The shell's own controls gain the investigation and the proposed remedy beside the give-up on an engaged root, and an investigation, a standing handoff, and that handoff's withdrawal while idle; a hand over ends a root as a give-up does and keeps the handoff |
| [DR-063](063-failures-explain-themselves.md) | The deterministic report gains the proposed remedy's statement, in the words kept |
| [DR-069](069-captain-prepares-step-recovery.md) | A retry may carry a note; an approved repair's preparation is given the diagnosis |
| [DR-073](073-durable-step-progress.md) | The progress journal records an investigation's start and result |
| [DR-077](077-portable-assets-and-inspection.md) | A diagnosis may quote a call's text that no accepted outcome carries; a hand over's successor starts with the ended root's attachment references, its nested frames' included, that Boss was shown |
| [DR-090](090-every-role-hears-the-boss.md) | The remedy's statement is a shell line that carries sentences; a guided call's prompt gains the Captain-marked note after the exchanges |
| [DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md) | An investigation reads a command's output, and a diagnosis may quote it; every decision's outline states each script step's command and exit status |

## Consequences

- Boss can ask what happened to the engaged run, or to the one that last ended short of success, and be answered from evidence, without reading a player pane.
- A Boss who asks only for the cause gets only the cause: no remedy runs until he approves the one the shell showed him.
  The investigation itself is asked to change nothing, and is prevented from it as far as the Captain's adapter enforces a read-only policy and a tool list.
- More stopped runs continue from where they stopped or hand their work on; fewer end in abandonment with their work stranded.
- A healthy run costs nothing more than the outline in its digest; each stop costs at most one bounded investigation, where one may run by itself, and otherwise one only when Boss asks.
- Command output and the text of every call, beyond the stopped step's saved text that preparation already reads, now reach a model that has tools.
  The limits are the quoted-evidence rule, the read-only investigation, the bounded quotes of a diagnosis, and a remedy that Boss sees before it runs.
- The change reaches beyond the Captain's prompts:
  - the Captain source's host contract for an advertised action, and the items compiled from it;
  - the shell's validation, digest, deterministic report, published controls, and saved state, and its new read-only dependency on the host's record;
  - the runtime's retry, which gains a note and states whether it calls a player;
  - the compiler instructions that describe that control surface.
- `recover`, every compiled working playbook, and the six ports are unchanged.
- The shell's saved state, the run's saved state, the session record's abandonment marker, and the progress journal gain optional members, so every host sharing a store upgrades together before any writes them ([DR-073](073-durable-step-progress.md)).
- Cligent needs one new surface, for the investigation that runs by itself: a Captain call in tmux-play that can be cancelled alone and drained while its turn goes on, proposed there [[3]].
  Until it exists only a requested investigation runs.
- A read-only investigation is as strong as each adapter's permission and tool mapping.
- An embedding host adopts the coordinated store upgrade, the shell's further published controls — an investigation, a proposed remedy, a standing handoff, and its withdrawal — and command output that an agent may now read, which Spex today states is handed to none [[2]].
  To have investigations it supplies the record and can end an investigation at its deadline, by cancelling the call or its turn; to have one run by itself it can cancel one admitted Captain call alone.
  It may also show the Captain's tool activity from the events it already receives.

## References

[1]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/053-recovery-controller-discrimination.md "SLC DR-053: Recovery-capable controller discrimination"
[2]: https://github.com/sublang-ai/spex/blob/main/specs/decisions/240-a-script-step-shows-what-it-ran.md "Spex DR-240: A script step shows what it ran"
[3]: https://github.com/sublang-ai/cligent/blob/main/specs/decisions/051-call-scoped-captain-cancellation.md "Cligent DR-051: Call-scoped Captain cancellation"
