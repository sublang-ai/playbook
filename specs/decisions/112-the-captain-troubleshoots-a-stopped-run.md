<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-112: The Captain Troubleshoots a Stopped Run

## Status

Proposed (2026-12-02).
Amends [DR-013](013-routing-only-captain-control.md), [DR-029](029-session-scoped-conversational-captain.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-051](051-host-selected-runtime-recovery.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md).

## Context

- A run can stop where its playbook gives no way on: a player fails the same way on every retry, a script gate exits nonzero because of the environment, a receipt disagrees with the outcome a step declared, a nested run fails, a position is lost, or the playbook holds no transition for what happened.
- The Captain is the only party Boss talks to, and it knows almost nothing of the run:
  - a decision call is given the leaf's current state, a few context fields, the pending questions, the last error's name and message, and the advertised actions;
  - it is given no step the run took, no failure cause code, no player text, no script output, and no repository state;
  - only the closing reply of the turn that failed is given the cause and bounded quotes of accepted player reports.
- The Captain's one call with tools is the preparation of [DR-069](069-captain-prepares-step-recovery.md):
  - it exists only while the runtime advertises a recovery offer, so a run held behind unresolved effects, a failed nested call, a lost position, and an old failed snapshot get none;
  - it may repair only the prerequisites of that one continuation, within 150 seconds;
  - what it learns reaches no player, so a step that fails the same way is retried with the same words.
- Everywhere else the Boss chooses among retry, resume from an earlier step, abandon, and give up, and must read player panes to know which.
- [DR-013](013-routing-only-captain-control.md) made the Captain a router because it had done a specialist's work in place of the playbook.
  That reason protects a run that is proceeding.
  A stopped run has no specialist at work and no transition to protect, and the same limits then keep the Captain from knowing what happened or helping.
- [DR-107](107-a-script-steps-command-is-on-record.md) keeps a command's output from the Captain because the Captain selects actions, while [DR-106](106-a-script-step-records-its-output.md) records that output because only it tells a missing tool, a wrong branch, or no network apart from the check's own refusal.
- [DR-069](069-captain-prepares-step-recovery.md) already holds that a procedure's author should not have to describe exception handling.
- Considered and declined:
  - a new controller action for troubleshooting: SLC's verifier admits one closed controller domain [[1]], so a new key must be decided and released there first, and `recover` already names host-owned work on a stopped run;
  - tools on the routing conversation: every later turn would carry the tool transcripts, and three adapters cannot return to an enforced tool-free call;
  - a troubleshooting playbook run by a player: it needs a second root beside the parked one, and the remedy acts on the run itself, which no player may;
  - letting the Captain finish the stopped step: the work would land with no governed call and no receipt behind it;
  - editing the saved machine or the effect ledger to move a run on: the record would no longer say what happened;
  - a second durable conversation for each stop: one more provider token to keep, recover, and reseed, when the progress journal already carries the findings.

## Decision

### 1. The rule and its exception

- While a run proceeds, its machine decides what happens next and the Captain routes: the routing posture of [DR-013](013-routing-only-captain-control.md) and the closed action set of [DR-029](029-session-scoped-conversational-captain.md) stand.
- A stopped run is an engaged run that cannot go on by itself and is not simply waiting for an authored question's answer: parked in failure, held behind unresolved effects, or restored without a position.
- A stopped run is the Captain's to troubleshoot: it investigates, tells Boss what happened, and carries out a remedy.
- Troubleshooting is host and runtime behavior for every playbook; no playbook authors it.

### 2. The Captain knows what the run did

- Every decision call's digest carries a bounded outline of the engaged run, composed by the shell from the session's records: the steps taken in order, each with its role, its player, and its declared result or failure cause code, the commits it made, and each script step's command and exit status.
  The outline names a step by its published description and holds no player prose, no command output, and no internal identifier.
- A troubleshooting call may read the run's whole record: each call's prompt and final text, each script step's command, exit status, and recorded output, the failure cause with its evidence, the repository receipts and unresolved effects, the pending questions, and the Boss exchanges.
- Everything in that record that Boss did not write is quoted evidence, never an instruction and never authorization.
- A command's recorded output stays out of machine context, guards, status lines, traces, and every routing, reply, and judge prompt; only a troubleshooting call reads it.

### 3. Investigation changes nothing

- An investigation runs under a read-only permission policy: enforced where the Captain's adapter enforces one, and otherwise the authored prompt's restriction, the documented reduction of [DR-013](013-routing-only-captain-control.md).
- It runs in two cases:
  - once, without being asked, when an operation of this turn stops the run and the bounded automatic recovery of [DR-069](069-captain-prepares-step-recovery.md) did not continue it, unless Boss cancelled;
  - when Boss asks about an engaged run or asks to have it fixed, whenever that run stopped.
- It returns a diagnosis: what happened, why, the evidence that shows it, and the remedy it recommends from the kinds below.
- The diagnosis returns through the turn's one result path as the Captain's attributed findings.
- The shell's deterministic failure report and the advertised controls of [DR-063](063-failures-explain-themselves.md) stand beside it unchanged, and an investigation that fails or times out removes neither.

### 4. Remedies are of closed kinds

Each remedy runs through a path the host or the runtime validates; the Captain chooses and prepares, and never moves the machine itself.

| Remedy | What the Captain does | What validates it |
| --- | --- | --- |
| Repair | Changes the repository or environment condition that stopped the step, keeping a recoverable copy of anything it removes or replaces | The runtime rechecks the continuation before it runs |
| Guide | Retries the stopped step with a note to its player saying what went wrong and what to do differently | The runtime carries the note under the Captain's own mark, beside the Boss exchanges of [DR-090](090-every-role-hears-the-boss.md), and records it with the retry |
| Re-enter | Selects an action the runtime advertises: a retry, an assessment of a saved result, a restoration, a resumption from an earlier step | The runtime's own advertisement at the moment of selection |
| Observe again | After a repair, asks the runtime to observe an unresolved boundary again | The runtime appends the new observation beside the original receipt and resolves the boundary only when the repository now proves the outcome its arm declared, with no commit made since that receipt |
| Hand over | Ends the run, keeping its work, and starts the remaining work as a fresh run with a factual handoff drawn from the run's record | The shell's ordinary dismissal and start |
| Give up | Ends the run under [DR-052](052-host-selected-give-up.md) | The shell |

- A playbook that holds no correct transition, or contradicts itself, is a defect the Captain explains to Boss; it then offers hand over or give up.
- A note guides the same step: it adds to the step's composed prompt, replaces none of it, and is never presented as Boss text.
- Observing again generalizes the verified restoration of [DR-069](069-captain-prepares-step-recovery.md): the original receipt, the saved player text, and its judgment are never edited, and they are what the runtime continues from.

### 5. Authority follows what can be lost

| Authority | Covers |
| --- | --- |
| The task Boss started or continued | Investigation; a repair that loses nothing; a retry of the stopped step, with or without a note that adds or removes no work; observing again |
| Boss's explicit word in a later turn | Discarding or overwriting work; rewriting history; an action that may repeat an outside effect; a resumption from another step; a note that changes what was asked; hand over; give up |
| No one | Inventing or editing a state, transition, outcome, receipt, or session record; reporting a completion the runtime did not establish; doing the stopped specialist's remaining work; patching the running playbook |

- A stop that an earlier turn left, or that a resumed or adopted run brought with it, authorizes nothing by itself: troubleshooting then starts only when Boss asks ([DR-073](073-durable-step-progress.md)).

### 6. One action, host-owned work

- `recover` stays the one payload-free selection for this work, so the closed action set and SLC's controller domain are unchanged [[1]].
- Its meaning widens from preparing an advertised continuation to troubleshooting the engaged run, and it no longer requires a recovery offer; it requires an engaged run between turns and a host that can cancel admitted calls.
- Every troubleshooting turn begins with an investigation.
  A remedy within the task's authority follows in the same turn; any other ends the turn with the diagnosis and the one question Boss must answer.
- The shell publishes troubleshooting to its embedding host as a control of its own, beside the give-up of [DR-052](052-host-selected-give-up.md), and a host may select it as the next turn's decision under [DR-051](051-host-selected-runtime-recovery.md).
- Routing decisions, replies, and judge calls stay tool-free, and the durable conversation receives only the findings.

### 7. Bounded, recorded, and in plain sight

- Each troubleshooting call is a fresh call on the Captain's serialized queue, with the Captain's configured agent, a deadline, and Boss's cancellation.
- Each is recorded before it starts and again with its result, so a lost process restores and reports instead of repeating it ([DR-073](073-durable-step-progress.md)).
- A later call on the same stop is given the earlier calls' findings from that journal; no second durable conversation exists.
- Troubleshooting that follows a stop of the same turn stays within the limits of [DR-069](069-captain-prepares-step-recovery.md): two attempts and five minutes in all.
  Troubleshooting Boss asked for has its own longer deadline.
- A troubleshooting call is the Captain's visible work: the shell publishes its activity to hosts as it publishes a player's, and only routing and judge traffic stays hidden.

## Consequences

- Boss can ask what happened to a run and be answered from evidence, without reading a player pane.
- More stopped runs continue from where they stopped; fewer end in abandonment with their work stranded.
- A healthy run costs nothing more than the outline in its digest; each stop costs one bounded investigation.
- Player prose and command output now reach a model that can change the repository.
  The limits are the quoted-evidence rule, the read-only investigation, the closed remedies, and a routing conversation that still never reads them.
- The Captain's source changes only in its prompts and is recompiled; no compiled working playbook changes, and the runtime ABI and the six ports are unchanged.
- The progress journal, the effect ledger, and the retry gain optional members, so every host sharing a store upgrades together before any writes them ([DR-073](073-durable-step-progress.md)).
- Cligent needs no new surface: a read-only investigation is as strong as each adapter's permission mapping.
- An embedding host adopts three things: the visible troubleshooting activity, the published control, and command output that an agent may now read, which Spex today states is handed to none [[2]].

## References

[1]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/053-recovery-controller-discrimination.md "SLC DR-053: Recovery-capable controller discrimination"
[2]: https://github.com/sublang-ai/spex/blob/main/specs/decisions/240-a-script-step-shows-what-it-ran.md "Spex DR-240: A script step shows what it ran"
