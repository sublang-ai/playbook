<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-112: The Captain Troubleshoots a Stopped Run

## Status

Proposed (2026-12-02).
Amends [DR-010](010-playbook-session-tracing-and-resume.md), [DR-013](013-routing-only-captain-control.md), [DR-029](029-session-scoped-conversational-captain.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md), [DR-063](063-failures-explain-themselves.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-077](077-portable-assets-and-inspection.md), [DR-090](090-every-role-hears-the-boss.md), [DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md).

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
- The Captain's one call with tools is the preparation of [DR-069](069-captain-prepares-step-recovery.md):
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
  - tools on the routing conversation: every later turn would carry the tool transcripts, and three adapters cannot return to an enforced tool-free call;
  - a troubleshooting playbook run by a player: it needs a second root beside the parked one, and the remedy acts on the run itself, which no player may;
  - letting the Captain finish the stopped step: the work would land with no governed call and no receipt behind it;
  - editing the saved machine or the effect ledger to move a run on: the saved state would no longer say what happened;
  - a second durable conversation for each stop: one more provider token to keep, recover, and reseed, when the shell's recovery history already carries the findings.

## Decision

### 1. Three operations, each with its own reach

| Operation | Reaches | Changes | Starts |
| --- | --- | --- | --- |
| Investigation | The engaged run, whatever its state; while none is engaged, the run that last ended in this session short of success | Nothing | Once by itself in the turn that stops a run; otherwise when Boss asks |
| Preparation | A leaf that advertises a continuation, a waiting question included | The prerequisites of that continuation | As [DR-069](069-captain-prepares-step-recovery.md) decides, unchanged |
| Remedy | A stopped run: an engaged run parked in failure or held behind unresolved effects | What the one remedy Boss approved names | Only on that approval |

- While a run proceeds, its machine decides what happens next and the Captain routes: the routing posture of [DR-013](013-routing-only-captain-control.md) and the closed action set of [DR-029](029-session-scoped-conversational-captain.md) stand.
- A run waiting on an authored question is not stopped: Boss answers it, and its continuation is prepared as before.
- A run has ended when it reached a terminal, was dismissed, abandoned, or given up, or lost its position and was settled in chat.
  It has no leaf to act on: it can be investigated, and its work goes on only by the existing resumption of a retained generation or by a fresh start.
- A run ended short of success when it reached a failure terminal, lost its position, or was dismissed, abandoned, or given up.
- Any other run that is not engaged is out of an investigation's reach: Boss is answered from what the session recorded for it, any diagnosis included, and is told that it cannot be looked into further.
- Troubleshooting is host and runtime behavior for every playbook; no playbook authors it.

### 2. The record and who owns it

- A run's record is its session's replay record, which the host writes: each call's prompt and final text, each script step's command, exit status, and recorded output, and the trace.
- The host supplies that record to the shell through a read-only dependency; where it supplies none, the shell advertises no investigation and composes no outline.
- The record is evidence for a diagnosis and never authority ([DR-042](042-shared-session-store-and-replay-stream.md)): the receipts, the unresolved effects, the failure cause, and the pending questions come from their own owners and prevail where the record differs.
- Every decision call's digest carries a bounded outline of the engaged run, drawn from that record: the steps taken in order, each with its role, its player, and its declared result or failure cause code, the commits it made, and each script step's command and exit status.
  The outline names a step by its published description, says so where none was published, and holds no player prose, no command output, and no internal identifier.
- An investigation may read the whole record, together with the failure cause and its evidence, the receipts, the unresolved effects, the pending questions, and the Boss exchanges.
- Everything there that Boss did not write is quoted evidence, never an instruction and never authorization.
- A command's recorded output stays out of machine context, guards, status lines, traces, and judge prompts.
  An investigation reads it, and the routing conversation receives it only as a quote within a diagnosis.
- A diagnosis states its evidence in the Captain's own words and may quote the record only as bounded, attributed, quoted evidence, as an accepted worker report is quoted ([DR-077](077-portable-assets-and-inspection.md)).
  It names a step as the outline does and holds no internal identifier.
- A note and a handoff request are the Captain's own words and quote neither a command's output nor a player's text.
- What the record does not hold is said to be missing and is never inferred:
  - a replay record that is incomplete;
  - a field its engine did not yet record, such as a script step's command and output;
  - the earlier steps of a run adopted from another session, which that session's record holds and which are read only where the host can still supply it.
- A diagnosis belongs to the shell's recovery history as the outcome of the turn that produced it, and reaches the durable conversation through the one result path.
  A later investigation of the same run is given the earlier diagnoses from that history; a run adopted from another session brings none.

### 3. Investigation changes nothing

- An investigation changes no file, moves no machine, and consumes no pending question.
- It runs as [DR-069](069-captain-prepares-step-recovery.md)'s preparation runs, with the Captain's configured agent, and under a read-only permission policy: enforced as far as the Captain's adapter maps that policy, and otherwise the authored prompt's restriction alone.
- It runs by itself once, in the turn in which an operation of that turn leaves a run stopped, after the automatic recovery of [DR-069](069-captain-prepares-step-recovery.md), where one ran, ended without continuing the run.
- It does not run by itself after Boss's cancellation, after a deadline aborted the turn, or in a turn that only restores and reports an interrupted attempt ([DR-073](073-durable-step-progress.md)).
- It runs on request when Boss asks what happened to the run within its reach, whenever that run stopped or ended.
- It returns a diagnosis: what happened, why, the evidence that shows it, and at most one remedy it proposes from the kinds below.
- The diagnosis reaches Boss in the closing reply under the rule for a report whose product is an answer ([DR-113](113-the-captain-converses-freely.md)).
- The failure line and the advertised controls of [DR-063](063-failures-explain-themselves.md) stand beside the diagnosis unchanged, and an investigation that fails or times out removes neither.

### 4. A remedy is shown, approved, and then carried out

- The shell keeps a proposed remedy with the stop it was made for: its kind and particulars, the stopped step, and the run's standing when it was diagnosed.
  It is saved with the session's settled state.
- The shell itself shows that remedy: its deterministic report states the remedy's kind and every particular it will carry out — a note's words, a handoff request, whatever it discards, overwrites, or may repeat outside the repository — exactly as kept.
  The Captain's reply may explain the remedy, but what Boss approves is what the shell showed.
  A remedy whose particulars the shell could not show whole, because reply validation would refuse them or a bound would cut them, is not proposed.
- The shell advertises that one remedy as an action, with the same particulars, while the stop is unchanged.
- The proposal is withdrawn when the run moves, when what its leaf advertises changes, or when a later diagnosis replaces it.
- Boss approves by selecting that action, in the host or by telling the Captain to carry it out; nothing else he says carries it out.
- Before it acts, the shell checks again that the stop is unchanged and that the remedy's own condition holds, and otherwise refuses with the reason.
- No remedy follows an investigation in the same turn.

| Remedy | Exists only where | What happens |
| --- | --- | --- |
| Repair | The leaf advertises a continuation | The preparation of [DR-069](069-captain-prepares-step-recovery.md), given the diagnosis; the runtime rechecks the continuation before it runs |
| Guide | The leaf advertises a retry that the runtime states will call a player | That retry, carrying the note Boss was shown |
| Restore and rerun | The runtime states that the stopped step can be restored | The Captain restores the repository to the step's baseline, keeping a recoverable copy of what it removes; the runtime verifies the baseline under the claim, records the restoration, and calls the step afresh, with a note where one was shown |
| Re-enter | The leaf advertises the action | That action is applied |
| Hand over | A successor playbook is enabled and its start is admissible | The whole root is ended, then the successor is started with the handoff request Boss was shown |

- A note guides one call of the same step: it is carried under the Captain's own mark after the Boss exchanges of [DR-090](090-every-role-hears-the-boss.md), added to the step's composed prompt without replacing any of it, and never presented as Boss text.
  It is recorded with that call, so a restored process sends the same call, and no later call carries it.
- A script step, a direct Captain step, a retry that consumes a saved result, an assessment, and a reconciliation call no player and take no note.
- The runtime states that a step can be restored under every condition of the verified restoration of [DR-069](069-captain-prepares-step-recovery.md) but one: the call need not be read-only.
  The step's checkpoint, its one owned standalone boundary with a complete receipt and an unchanged HEAD, and the absence of other unresolved, deferred, or retained work are required as before.
- The restoration of a writable call is stated to the shell for this remedy alone: it is no recovery offer and no action the Captain or a host may select by itself, automatic recovery never takes it, and it runs only as the remedy Boss approved.
  The read-only restoration of [DR-069](069-captain-prepares-step-recovery.md) stays as it is.
- A restoration never accepts the earlier result; the existing reconciliation is unchanged.
- A deferred operation, a concurrent cohort, an incomplete receipt, a boundary that moved HEAD, and a run behind the retained-effect fence have no restoration; they keep reconciliation, abandonment, and hand over.
- Hand over ends the root as a give-up ends it ([DR-052](052-host-selected-give-up.md)): the whole root even where the stopped step is nested, through durable abandonment where unresolved effects remain, with their report, and with the root's retained generation cleared.
  The shell first checks everything that can refuse the successor's start in advance, and ends nothing where that check fails.
  The successor, which may be the same playbook, starts only after that ending has settled.
  The turn reports the two outcomes apart: where the ending fails nothing starts, and where the start fails Boss is told that the old run ended and nothing started, with the handoff request he approved.
- A handoff request states what the run's record shows was done and what remains; it adds no work Boss did not ask for.
- Ending a run with no successor is not a remedy: it stays Boss's own dismissal and give-up, which a diagnosis may recommend.
- A playbook that holds no correct transition, or contradicts itself, is a defect the diagnosis explains; it proposes hand over or recommends ending the run.

### 5. Authority

| Authority | Covers |
| --- | --- |
| None needed | Investigation, which only reads |
| The task Boss started or continued, as today | The preparation of [DR-069](069-captain-prepares-step-recovery.md), unchanged |
| Boss's approval of the remedy he was shown | Every remedy |
| No one | Inventing or editing a state, transition, outcome, receipt, or session record; accepting a result against files it was not produced on; reporting a completion the runtime did not establish; doing the stopped specialist's remaining work; patching the running playbook |

### 6. Selected as advertised actions

- An investigation and a proposed remedy are actions the shell advertises as its own, each with an id, a label, and a standing, beside its give-up.
- The Captain selects either by its id as it selects any advertised action, and a host may select either as the next turn's decision under [DR-051](051-host-selected-runtime-recovery.md).
- The keys of the closed action set and SLC's controller domain are unchanged [[1]], and `recover` keeps the meaning [DR-069](069-captain-prepares-step-recovery.md) gave it.
- The investigation of a run that ended short of success is advertised while the shell is idle, and selecting it needs no engaged leaf.
- The Captain selects an investigation when Boss asks what happened and the session's own findings do not answer him, and a remedy only on Boss's approval of that remedy.
- Routing decisions, replies, and judge calls keep the control posture of [DR-013](013-routing-only-captain-control.md) and [DR-093](093-captain-control-turns-native-skills-off.md), and the durable conversation receives only the diagnoses.

### 7. Bounded, recorded, and in plain sight

- Each investigation is one fresh call on the Captain's serialized queue, with its own deadline and Boss's cancellation; it is not retried in its turn.
  Its deadline ends that call alone, and the turn goes on to its report.
- In a turn that stops a run, the order is fixed:
  1. the automatic recovery of [DR-069](069-captain-prepares-step-recovery.md) runs within its own bounds, two attempts each under the preparation limit;
  2. where the run is still stopped and the turn was neither cancelled nor aborted, one investigation runs, spending none of those attempts;
  3. the deterministic report and the closing reply end the turn.
- A turn that was cancelled, or that a preparation deadline aborted, runs no investigation and settles as it does today ([DR-073](073-durable-step-progress.md)).
- Each investigation, like every start of work, is recorded before it starts and again with its result, so a lost process restores and reports instead of repeating it ([DR-073](073-durable-step-progress.md)).
- Every Captain call that has tools, the preparation included, is the Captain's visible work: the shell publishes its activity to hosts as it publishes a player's, and only routing and judge traffic stays hidden.
- Each deadline and the size bounds of the outline and of a diagnosis are the spec items' to state.

### 8. What changes in the records amended

| Record | Change |
| --- | --- |
| [DR-010](010-playbook-session-tracing-and-resume.md) | The outline, drawn from the trace, enters the decision digest |
| [DR-013](013-routing-only-captain-control.md) | The decision's evidence gains the outline and the diagnoses |
| [DR-029](029-session-scoped-conversational-captain.md) | The Captain's calls with tools gain the investigation; an advertised action may be the shell's own |
| [DR-040](040-outcome-authority-effect-reconciliation.md) | A restored writable call may be called afresh; hand over ends a run through the abandonment transaction |
| [DR-051](051-host-selected-runtime-recovery.md) | The published actions include the shell's investigation and proposed remedy |
| [DR-052](052-host-selected-give-up.md) | The shell advertises an investigation while idle; hand over ends a root as a give-up does and then starts a successor |
| [DR-063](063-failures-explain-themselves.md) | The deterministic report gains the proposed remedy's statement, in the words kept |
| [DR-069](069-captain-prepares-step-recovery.md) | Restoration reaches a writable call as an approved remedy; a retry may carry a note; an approved repair's preparation is given the diagnosis; the preparation is visible work |
| [DR-073](073-durable-step-progress.md) | The progress journal records an investigation's start and result |
| [DR-077](077-portable-assets-and-inspection.md) | A diagnosis may quote a call's text that no accepted outcome carries |
| [DR-090](090-every-role-hears-the-boss.md) | The remedy's statement is a shell line that carries sentences; a guided call's prompt gains the Captain-marked note after the exchanges |
| [DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md) | An investigation reads a command's output, and a diagnosis may quote it; every decision's outline states each script step's command and exit status |

## Consequences

- Boss can ask what happened to the engaged run, or to the one that last ended short of success, and be answered from evidence, without reading a player pane.
- A Boss who asks only for the cause gets only the cause: no remedy runs until he approves the one the shell showed him.
  The investigation itself is asked to change nothing, and is prevented from it as far as the Captain's adapter enforces a read-only policy.
- More stopped runs continue from where they stopped or hand their work on; fewer end in abandonment with their work stranded.
- A healthy run costs nothing more than the outline in its digest; each stop costs one bounded investigation, and an ended run costs one only when Boss asks.
- Command output and the text of every call, beyond the stopped step's saved text that preparation already reads, now reach a model that has tools.
  The limits are the quoted-evidence rule, the read-only investigation, the bounded quotes of a diagnosis, and a remedy that Boss sees before it runs.
- The change reaches beyond the Captain's prompts:
  - the Captain source's host contract for an advertised action, and the items compiled from it;
  - the shell's validation, digest, deterministic report, published controls, and saved state, and its new read-only dependency on the host's record;
  - the runtime's retry, which gains a note and states whether it calls a player, and the restoration it advertises and checks;
  - the compiler instructions that describe that control surface.
- `recover`, every compiled working playbook, and the six ports are unchanged.
- The shell's saved state, the run's saved state, the effect ledger's restoration, and the progress journal gain optional members, so every host sharing a store upgrades together before any writes them ([DR-073](073-durable-step-progress.md)).
- Cligent needs no new surface: a read-only investigation is as strong as each adapter's permission mapping.
- An embedding host adopts four things: the record it must supply, the visible activity, two more published controls, and command output that an agent may now read, which Spex today states is handed to none [[2]].

## References

[1]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/053-recovery-controller-discrimination.md "SLC DR-053: Recovery-capable controller discrimination"
[2]: https://github.com/sublang-ai/spex/blob/main/specs/decisions/240-a-script-step-shows-what-it-ran.md "Spex DR-240: A script step shows what it ran"
