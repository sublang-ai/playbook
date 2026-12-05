<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-112: The Captain Troubleshoots a Stopped Run

## Status

Proposed (2026-12-02); revised (2026-12-05).
Amends [DR-007](007-hidden-judge-captain-pane.md), [DR-010](010-playbook-session-tracing-and-resume.md), [DR-013](013-routing-only-captain-control.md), [DR-029](029-session-scoped-conversational-captain.md), [DR-038](038-universal-run-resumption.md), [DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md), [DR-069](069-captain-prepares-step-recovery.md), [DR-073](073-durable-step-progress.md), [DR-077](077-portable-assets-and-inspection.md), [DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md).

## Context

- A run can stop, or end, with its work unfinished and no way on that its playbook wrote:
  - it parks in failure: a player's call ends without an outcome, a judgment cannot be read, a script step fails, or a nested run fails outside its caller's contract;
  - it is held behind unresolved effects: a receipt disagrees with the outcome a step declared;
  - it ends at a failure terminal: a script gate exits nonzero, perhaps because of the environment, or a nested run reports an authored failure;
  - its position is lost with its process, and the session returns to chat with the work preserved.
- The Captain is the only party Boss talks to, and it knows almost nothing of the run:
  - a decision call is given the leaf's current state, a few context fields, the pending questions, the last error's name and message, and the advertised actions;
  - it is given no step the run took, no failure cause code, no player text, no script output, and no repository state;
  - only the closing reply of the turn that failed is given the cause and bounded quotes of accepted player reports.
- The session Captain's one call of its own with tools is the preparation of [DR-069](069-captain-prepares-step-recovery.md):
  - of the run it is given the stopped step alone: its prompt, saved text, declared results, receipts, failure, and pending question;
  - it may repair only the prerequisites of one continuation, within 150 seconds;
  - what it learns reaches no player.
- A run that has ended has no leaf, so none of this reaches it: Boss is answered from the terminal's authored meaning and, for a script, its command and exit status.
- Everywhere else Boss chooses among retry, resume from an earlier step, abandon, and give up, and must read player panes to know which.
- The record that would answer him exists, where the shell cannot read it: the host writes every call's prompt and final text, every script step's command, exit status and output, and the trace to the session's replay record.
- [DR-013](013-routing-only-captain-control.md) made the Captain a router because it had done a specialist's work in place of the playbook.
  That reason protects a run that is proceeding.
  A stopped run has no specialist at work and no transition to protect, and the same limits then keep the Captain from knowing what happened or helping.
- [DR-107](107-a-script-steps-command-is-on-record.md) keeps a command's output from the Captain because the Captain selects actions, while [DR-106](106-a-script-step-records-its-output.md) records that output because only it tells a missing tool, a wrong branch, or no network apart from the check's own refusal.
- A reply of a player that is not yet an outcome is followed up inside its call ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)); this record covers what the Captain knows of a run and what it does once a run has stopped.
- Considered and declined:
  - a remedy that the Captain proposes and Boss approves before it runs: it needs a kept proposal with an identity, rules for when it is spent or withdrawn, a shell statement of it, and an action of its own, where every act it covered is either the Captain's on the standing authority of the task ([DR-069](069-captain-prepares-step-recovery.md), [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)) or an action the run already advertises for Boss to select;
  - an investigation by itself in every turn that stops a run: it needs a host that can cancel one Captain call while its turn goes on, for a diagnosis that the failure line, the call's kept account ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)), and the preparation's own report largely give, and Boss can ask;
  - widening `recover` to carry an investigation: it is payload-free and needs a live leaf with an offer, so it can neither tell a request for an explanation from a request to continue nor reach a run that has ended;
  - a new controller action for troubleshooting: SLC's verifier admits two closed controller domains, the seven actions with or without `recover` [[1]], and an advertised action selected by its id needs no new key;
  - restoring a writable call's baseline: a receipt holds the identity of each file and not its content, so the baseline cannot always be rebuilt, and a call is continued over what it left instead ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md));
  - making the Captain's calls with tools visible calls: a visible call's text reaches Boss unvalidated, and such a call's result is control data;
  - tools on the routing conversation: every later turn would carry the tool transcripts, and three adapters cannot return to an enforced tool-free call;
  - a troubleshooting playbook run by a player: it needs a second root beside the parked one, and it would act on the run itself, which no player may;
  - letting the Captain finish the stopped step: the work would land with no governed call and no receipt behind it;
  - editing the saved machine or the effect ledger to move a run on: the saved state would no longer say what happened;
  - a second durable conversation for each stop: one more provider token to keep, recover, and reseed, when the shell's recovery history already carries the findings.

## Decision

### 1. The Captain is given the run's record, at three depths

| Reader | Is given | Reaches | May change | Starts |
| --- | --- | --- | --- | --- |
| Every decision call | A bounded outline (§3) | The engaged run | What a decision changes today | Wherever the host supplies the record (§2) |
| An investigation (§4) | The run's record (§2) | The engaged run, whatever its state; while none is engaged, the run that last ended in this session short of success | Nothing | When Boss asks |
| A preparation | The outline and the same record | A leaf that advertises a continuation, a waiting question included | The prerequisites of that continuation | As [DR-069](069-captain-prepares-step-recovery.md) decides, unchanged |

- What an investigation finds reaches Boss as a diagnosis, which carries out nothing (§5).
- While a run proceeds, its machine decides what happens next and the Captain routes: the routing posture of [DR-013](013-routing-only-captain-control.md) and the closed action set of [DR-029](029-session-scoped-conversational-captain.md) stand.
- A run waiting on an authored question is not stopped: Boss answers it, and its continuation is prepared as before.
- Troubleshooting is host and runtime behavior for every playbook; no playbook authors it.

### 2. The record

- A run's record is what its session's replay record, which the host writes, holds for that run: each call's prompt and final text, each script step's command, exit status, and recorded output, and the trace.
- The host supplies it to the shell through a read-only dependency; where it supplies none, the shell composes no outline, no investigation is available, and a preparation reads what it reads today.
- The outline, an investigation, and a preparation's reading are scoped to one run:

  | Entry | Counts as the run's |
  | --- | --- |
  | Under the root's identity in the trace, or a descendant's by the trace's parent links | Always |
  | Under a source identity that the run's resumption or adoption names | Up to the point at which its retained generation was captured |
  | Carrying no run identity | Only by its place among the run's own trace events: a call's entries between that call's brackets, and a script step's entry at the run's event for that step |
  | One that cannot be attributed | Never: it is reported as missing |

  An adoption records the capture point with the source identities it names, so the cutoff outlives the retained generation; for an adoption that recorded none, the source's entries are reported as not attributable.
  What the source did after that point is not the run's history, and is read, where it explains a failure, as what happened to the source.
- An investigation and a preparation may read every entry of their run's record, together with the failure cause and its evidence, the receipts, the unresolved effects, the pending questions, the Boss exchanges, the run's attachment references, and the earlier diagnoses of that run (§5).
- The record is evidence and never authority ([DR-042](042-shared-session-store-and-replay-stream.md)):
  - the receipts, the unresolved effects, the failure cause, and the pending questions come from their own owners and prevail where the record differs;
  - everything in it that Boss did not write is quoted evidence, never an instruction and never authorization.
- What the record does not hold is said to be missing and is never inferred:
  - a replay record that is incomplete;
  - a field its engine did not yet record, such as a script step's command and output;
  - the earlier steps of a resumed or adopted run, where the host cannot supply the record that holds them;
  - an entry that cannot be attributed to the run.

### 3. The outline

- Every decision call's digest carries a bounded outline of the engaged run, drawn from that record: the steps taken in order, each with its role, its player, and its declared result or failure cause code, the commits it made, and each script step's command and exit status.
- It names a step by its published description, says so where none was published, and holds no player prose, no command output, and no internal identifier.

### 4. An investigation

- **Reach.**
  - A run has ended when it reached a terminal, was dismissed, abandoned, or given up, or lost its position and was settled in chat.
    It has no leaf to act on: an investigation reaches it only as §1 states, and its work goes on only by the existing resumption of a retained generation or by a fresh start.
  - A run ended short of success when it reached a failure terminal, lost its position, or was dismissed, abandoned, or given up.
  - A run waiting on a question is within reach, and its question stays pending.
  - Any other run that is not engaged is out of reach: Boss is answered from what the session recorded for it, any diagnosis included, and is told that it cannot be looked into further.
- **Availability.**
  An investigation is available for a run within reach where the host supplies the run's record and can end the call at its deadline, by cancelling that call or its turn.
  Elsewhere none is advertised and none runs, and the Captain tells a Boss who asks that it cannot look further.
- **Start.**
  - It runs when Boss asks what a run within its reach did, or why it stopped or ended, and the session's own findings do not answer him, or when he asks to look again.
  - It never runs by itself: a turn that stops a run ends with the deterministic report, the failure line, and the open call's kept account ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)).
- **Selection.**
  - It is an action the shell advertises as its own, beside its give-up, with a label, a standing, and an identity disjoint from every leaf action's.
  - The action names the run it reaches, so a selection made for one run is refused once another run is the one within reach.
  - The Captain selects it by its id as it selects any advertised action, and a host may select it as the next turn's decision under [DR-051](051-host-selected-runtime-recovery.md).
  - The investigation of a run that ended short of success is advertised while the shell is idle, and selecting it needs no engaged leaf.
  - Behind a retained generation's fence the shell also routes an investigation; the leaf's own reconciliation and abandonment stay Boss's to select.
  - The keys of the closed action set and SLC's controller domain are unchanged [[1]], and `recover` keeps the meaning [DR-069](069-captain-prepares-step-recovery.md) gave it.
- **It changes nothing.**
  - It changes no file, moves no machine, and consumes no pending question.
  - It runs on the Captain's configured agent, model, and effort, with settings of its own and not the preparation's: the managed browser, configured skills, and configured MCP servers are off, and it requests no subagent delegation, as on a control call.
  - Its tools are limited to reading: by a read-only permission policy where the Captain's adapter accepts one, and by a tool list where the adapter enforces one.
    What the Captain's adapter cannot enforce, natively configured servers and the runtime's own delegation included, rests on the authored prompt's restriction alone.
- **Bounds.**
  - Each investigation is one fresh call on the Captain's serialized queue, with its own deadline and Boss's cancellation; it is not retried in its turn.
  - Where the host can cancel one admitted Captain call and drain it while its turn goes on [[3]], the deadline ends that call alone and the turn goes on to its report.
    A call that settled with its result as the deadline fell is a completed investigation.
  - Elsewhere, as in tmux-play today, the deadline aborts its turn as a preparation's does: the turn settles as an aborted turn does today, and nothing of the run it reached has changed.
  - Like every start of work, it is recorded before it starts and again with its result, so a lost process restores and reports instead of repeating it ([DR-073](073-durable-step-progress.md)).
- **Hidden.**
  - Every call with tools that the shell itself makes of the Captain, the preparation and the investigation, stays a hidden call: its output is never shown to Boss as it came, and what it found reaches him only through the validated closing reply.
  - Its events, tool activity included, reach the host's observers as every hidden call's do, and a host may show that activity as the Captain's work.
  - Of an investigation the durable conversation receives only its diagnosis, never its tool activity.
  - Routing decisions, replies, and judge calls keep the control posture of [DR-013](013-routing-only-captain-control.md) and [DR-093](093-captain-control-turns-native-skills-off.md).

### 5. A diagnosis

- **What it is.**
  - An investigation returns a diagnosis: what happened, why, the evidence that shows it, and what the Captain recommends.
  - It reaches Boss in the closing reply under the rule for a report whose product is an answer ([DR-113](113-the-captain-converses-freely.md)).
  - The failure line and the advertised controls of [DR-063](063-failures-explain-themselves.md) stand beside it unchanged, and an investigation that fails or times out removes neither.
  - It belongs to the shell's recovery history as the outcome of the turn that produced it, and reaches the durable conversation through the one result path.
    A later investigation or preparation of the same run is given the earlier diagnoses from that history; a run adopted from another session brings none.
- **What it may show.**
  It states its evidence in the Captain's own words, names a step as the outline does, holds no internal identifier outside its quotes, and may quote the record only as bounded, attributed, quoted evidence, as an accepted worker report is quoted ([DR-077](077-portable-assets-and-inspection.md)):

  | Text in the record | Quoted |
  | --- | --- |
  | The text of a player call, or of a playbook's own visible Captain step | Yes |
  | A script step's command or its output | Yes |
  | A judge reply | Only where the failure cause of the stopped step is a judge's failure ([DR-063](063-failures-explain-themselves.md)): the excerpt that shows the cause from each judge reply the trace records for that step's failed adjudication, named as the judge's |
  | Any other hidden controller or judge traffic | No |

  - What may be shown depends on where a text came from and why it is shown: standing somewhere in the record does not by itself make a text quotable.
  - A command's recorded output stays out of machine context, guards, status lines, judge prompts, and the trace of the run that ran it.
    An investigation and a preparation read it, and the routing conversation, with the trace of the Captain's own calls on it, receives it only as a quote within a diagnosis.
  - A follow-up to a player ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)), and a request the Captain composes from a diagnosis for a fresh run, are the Captain's own words and quote nothing from the record.
- **It carries out nothing.**
  Asking is not instructing: a question from Boss about a run starts only an investigation, and his next word decides, by ways that exist:

  | A diagnosis may recommend | Carried out when |
  | --- | --- |
  | An action the run's leaf advertises: a continuation, a return to an earlier step, a reconciliation, an ending | The Captain selects the advertised action Boss asks for, or a host selects it ([DR-051](051-host-selected-runtime-recovery.md)) |
  | What Boss could tell the stopped step's player | His words to the player of an open call are delivered as his ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)) |
  | A fresh run | An ordinary start, or a switch where one is admitted, which the Captain requests from the diagnosis in its conversation, adding no work Boss did not ask for ([DR-029](029-session-scoped-conversational-captain.md)) |

- **Where the run cannot go on.**
  - Where work remains, the diagnosis says what the run's record shows was done and what remains.
  - A playbook that holds no correct transition, or contradicts itself, is a defect the diagnosis explains; it recommends ending the run and, where work remains, a fresh one.
  - A writable call's uncommitted work is left as it is by an ending, and a fresh run meets it as pre-existing changes ([DR-062](062-pre-existing-changes-are-context.md)).
    The fresh run may build on that work or commit it and may not discard it; where the diagnosis finds it wrong, it says so, and removing it is Boss's to do before the start.
  - The ended run's attachment references end with it ([DR-077](077-portable-assets-and-inspection.md)), and a fresh run has those Boss attaches or selects at its start.
    Where the run held attachments, a diagnosis that recommends a fresh run tells Boss that they do not carry over.
- **A preparation's findings.**
  A preparation repairs the prerequisites of its one continuation as before.
  Where that continuation goes on with a player's call, what the preparation found that the player needs is that exchange's follow-up, within the scope [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md) authors.

### 6. Authority

| Authority | Covers |
| --- | --- |
| The task Boss started or continued | Reading the run's record; following up a player's reply and calling it afresh ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)); the preparation of [DR-069](069-captain-prepares-step-recovery.md) |
| Boss's word in the conversation | What he tells a player, delivered as his; each ending, reconciliation, and return to an earlier step that the run advertises; a fresh run |
| No one | Inventing or editing a state, transition, outcome, receipt, or session record; accepting a result against files it was not produced on; reporting a completion the runtime did not establish; doing the stopped specialist's remaining work; patching the running playbook |

### 7. A turn that stops a run

- The order is fixed:
  1. the open call's own follow-ups run within their allowance, and end where an exchange is not read or its reading writes none ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md));
  2. the automatic recovery of [DR-069](069-captain-prepares-step-recovery.md) runs within its own bounds, two attempts each under the preparation limit, and within the call's allowance, never for a call whose allowance is spent or that no outcome can fit ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md));
  3. the deterministic report and the closing reply end the turn.
- Each deadline and the size bounds of the outline and of a diagnosis are the spec items' to state.

### 8. What changes in the records amended

| Record | Change |
| --- | --- |
| [DR-007](007-hidden-judge-captain-pane.md) | A diagnosis may show Boss, as attributed quoted evidence, the excerpt of the judge reply behind a judge's failure, and carries that quote into the session conversation; every other judge reply stays off the visible pane |
| [DR-010](010-playbook-session-tracing-and-resume.md) | The outline, drawn from the trace, enters the decision digest; a diagnosis may quote to Boss the judge reply the trace records |
| [DR-013](013-routing-only-captain-control.md) | The decision's evidence gains the outline and the diagnoses; a diagnosis's quote of a judge reply may carry control schema, as quoted evidence, into the prompt of a reply and into the reply |
| [DR-029](029-session-scoped-conversational-captain.md) | The Captain's calls with tools gain the investigation; an advertised action may be the shell's own; a diagnosis may show the judge reply behind a judge's failure |
| [DR-038](038-universal-run-resumption.md) | Adopted work behind its fence exposes an investigation; an adoption records the source's capture point |
| [DR-051](051-host-selected-runtime-recovery.md) | The published actions include the shell's investigation |
| [DR-052](052-host-selected-give-up.md) | The shell's own controls gain the investigation beside the give-up on an engaged root, and an investigation while idle |
| [DR-069](069-captain-prepares-step-recovery.md) | A preparation is given the run's outline, record, and earlier diagnoses, and may hand what it found to the continued call's player as a follow-up |
| [DR-073](073-durable-step-progress.md) | The progress journal records an investigation's start and result |
| [DR-077](077-portable-assets-and-inspection.md) | A diagnosis may quote the text of a player call or of a playbook's visible Captain step that no accepted outcome carries, and the judge reply behind a judge's failure |
| [DR-106](106-a-script-step-records-its-output.md), [DR-107](107-a-script-steps-command-is-on-record.md) | An investigation and a preparation read a command's output, and a diagnosis may quote it, which carries the quote into the routing conversation and the trace of the Captain's own calls; every decision's outline states each script step's command and exit status |

## Consequences

- Boss can ask what happened to the engaged run, or to the one that last ended short of success, and be answered from evidence, without reading a player pane.
- A healthy run costs nothing more than the outline in its digest, this record adds no call to a stop, and an investigation costs one bounded call on each request §4 admits.
- Command output and the text of every call, beyond the stopped step's saved text that preparation already reads, now reach a model that has tools.
  The limits are the quoted-evidence rule, the read-only investigation, the preparation's existing bounds, and the bounded quotes of a diagnosis.
- The change reaches beyond the Captain's prompts:
  - the Captain source's host contract for an advertised action, and the items compiled from it;
  - the shell's validation, digest, and published controls, and its new read-only dependency on the host's record;
  - the preparation's instruction and what it is given;
  - the compiler instructions that describe that control surface.
- `recover`, every compiled working playbook, and the six ports are unchanged.
- The adoption's trace record and the progress journal gain optional members, so every host sharing a store upgrades together before any writes them ([DR-073](073-durable-step-progress.md)).
- Cligent needs no new surface: an investigation ends at its deadline as a preparation does, and a Captain call that can be cancelled alone, proposed there [[3]], would keep that turn's report.
- A read-only investigation is as strong as each adapter's permission and tool mapping.
- An embedding host adopts the coordinated store upgrade, one more published control, and command output that an agent may now read, which Spex today states is handed to none [[2]].
  To have investigations it supplies the record and can end one at its deadline, by cancelling the call or its turn.
  It may also show the Captain's tool activity from the events it already receives.

## References

[1]: https://github.com/sublang-ai/slc/blob/main/specs/decisions/053-recovery-controller-discrimination.md "SLC DR-053: Recovery-capable controller discrimination"
[2]: https://github.com/sublang-ai/spex/blob/main/specs/decisions/240-a-script-step-shows-what-it-ran.md "Spex DR-240: A script step shows what it ran"
[3]: https://github.com/sublang-ai/cligent/blob/main/specs/decisions/051-call-scoped-captain-cancellation.md "Cligent DR-051: Call-scoped Captain cancellation"
