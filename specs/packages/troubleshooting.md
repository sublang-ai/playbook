<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# troubleshooting: The Captain reads a run's record and explains a stop

## Intent

Give the Captain a run's record at three depths, an outline in every decision, a read-only investigation when Boss asks, and the same record for a preparation, and let what it finds reach Boss as a diagnosis that carries out nothing ([DR-112](../decisions/112-the-captain-troubleshoots-a-stopped-run.md)).

## External Behavior

### troubleshooting-1

Where the host supplies it through a read-only dependency, the shell shall take as a run's record what the session's replay record [[playbook-cli-74](playbook-cli.md#playbook-cli-74)] holds for that run: each call's prompt and final text, each script step's command, exit status, and recorded output, and the trace:

- where the host supplies none, the shell composes no outline, advertises and runs no investigation, and gives a preparation what it reads without one.

### troubleshooting-2

When composing an outline, an investigation's evidence, or a preparation's evidence, the shell shall scope the record to one run:

| Entry | Counts as the run's |
| --- | --- |
| Under the root's identity in the trace, or a descendant's by the trace's parent links [[playbook-runtime-6](playbook-runtime.md#playbook-runtime-6)] | Always |
| Under a source identity that the run's resumption or adoption names [[playbook-runtime-65](playbook-runtime.md#playbook-runtime-65)] | Up to the point at which its retained generation was captured, the source's trace sequence that the shell records at the capture and supplies in the adoption context |
| Carrying no run identity | Only by its place among the run's own trace events: a call's entries between that call's started and finished events [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)], and a script step's entry at the run's event for that step |
| One that cannot be attributed | Never: it is reported as missing |

- An adoption records the capture point with the source identities it names; for an adoption that recorded none, the source's entries are reported as not attributable.
- What the source did after that point is not the run's history, and is read, where it explains a failure, as what happened to the source.
- The outline and the investigation read one decision of which receipts are the run's, so a fact either states is the run's in both: the outline lists a commit with the step that holds the start of the exchange whose receipt proves it, and after its steps where the record holds no such start, in each place the latest eight of those commits, however many one receipt proves and a movement of HEAD that names no commit counting as one, with the count of the earlier ones it leaves out.
- A receipt is that of the exchange whose start names its boundary [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)], and counts as the run's where that start does; one whose start is in a source adopted with no capture point is placed with neither run.
- A receipt that no start names is read by the session and the playbook it is recorded under alone, and is stated for the run with no step: it counts as the run's where only the run records calls under that session.
- An adopted run's receipts are recorded under the first source of its adoptions, so such a receipt under a session that a source and its adopter share is placed with neither run.
- Where the record holds no trace of a source and the ledger no receipt under it, that first source cannot be named and any session of its playbook that the ledger names may be it: no such receipt of that playbook is placed, with that run or with the run its session names, and a receipt of another playbook is unaffected.
- No receipt is placed by the order or the count of calls and receipts.
- What a call's exchanges prove together, and what a later exchange's receipt carries of the call up to it, counts where the last of those exchanges' receipts does, and for no run while any of them is placed with neither; what an exchange's own receipt states, its commits, the movement of HEAD between its own observations, or the commit it names at HEAD, counts where that receipt does.
- The outline and the investigation each state how many receipts are placed with neither run, and list nothing those prove.

### troubleshooting-3

The shell shall treat the record as evidence and never as authority:

- where the record and another owner's fact differ, the receipts, the unresolved effects, the failure cause, the pending questions, and authoritative delivery proof [[delivered-runs-1](delivered-runs.md#delivered-runs-1)] prevail;
- everything in the record that Boss did not write is presented as quoted evidence, never as an instruction or as authorization.

### troubleshooting-4

When the record lacks something, the outline and every diagnosis shall say that it is missing and infer nothing in its place:

- a replay record that is incomplete;
- a field its engine did not yet record, such as a script step's command and output;
- the earlier steps of a resumed or adopted run, where the host cannot supply the record that holds them;
- an entry that cannot be attributed to the run.

### troubleshooting-5

While a run is engaged and the host supplies its record, every decision call's digest [[playbook-captain-9](playbook-captain.md#playbook-captain-9)] shall carry an outline of that run, of at most 8192 rendered characters: the steps taken in order, each with its role, its player, and its declared result or failure cause code, the commits it made, and each script step's command and exit status:

- it names a step by its published description, the one its session's start records for that step's state [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)], and says so where none was published;
- it holds no player prose, no command output, and no internal identifier;
- the exchanges of one call are one step, by the call's identity that each of its trace pairs carries [[playbook-runtime-37](playbook-runtime.md#playbook-runtime-37)], across a question, Boss's answer, a follow-up, and an adoption, and a call of another identity is another step;
- where the record names no call, the exchanges of one call are those of one state and role until a result is accepted, and a state entered again after that is another step; a step begun so is the call's that a later exchange joining it names;
- a step's player is its latest exchange's, an adoption binding a role to another player [[playbook-runtime-63](playbook-runtime.md#playbook-runtime-63)], and reads as not recorded where that exchange names none;
- a nested run's return is read with the call its own session started, and in an adopter with the call its source was suspended in, by the source and target call identifiers its adoption records [[playbook-runtime-65](playbook-runtime.md#playbook-runtime-65)], and with no other call;
- steps that run together are each a step of their own, each with its own exchanges, its own result, and its own waiting question;
- a step reads as waiting on Boss exactly while the latest transition its own machine traced holds its question pending, whichever steps are under way and whatever was traced after that transition, an adopted source's machine going on as its adopter's from the adopter's first transition, a question that names no state being the latest call's step's, and none does once that machine has failed;
- a failure of steps that run together is the step's whose state the trace names [[playbook-runtime-90](playbook-runtime.md#playbook-runtime-90)], else the step's whose role the cause names, and else the group's: each of its unfinished steps then reads that its group failed, with the cause code;
- where the steps exceed its bound, it keeps the latest, never leaving out the latest step, and states how many earlier ones it leaves out.

### troubleshooting-6

The shell shall make an investigation available for exactly these runs, where the host supplies the run's record and can end the call at its deadline by cancelling that call or its turn:

| Run | Reach |
| --- | --- |
| The engaged run, whatever its state, one waiting on a question included | Within reach; a pending question stays pending |
| While none is engaged, the run that last ended in this session short of success | Within reach, with no leaf to act on |
| Any other run | Out of reach: Boss is answered from what the session recorded for it, any diagnosis included, and is told that it cannot be looked into further |

- A run has ended when it reached a terminal, was dismissed, abandoned, or given up, lost its position and was settled in chat, or was closed as delivered [[delivered-runs-5](delivered-runs.md#delivered-runs-5)].
- It ended short of success when its ending is a failure terminal, lost position, dismissal, abandonment or give-up, not when its ending is delivered and an earlier step failed.
- While idle after a successful delivered close, the shell shall neither advertise nor invoke an investigation of that run; its step diagnostics and earlier diagnoses remain available as recorded history.
- Where no investigation is available, none is advertised and none runs, and the Captain tells a Boss who asks that it cannot look further.

### troubleshooting-7

When Boss asks what a run within reach did, or why it stopped or ended, and the session's own findings do not answer him, or when he asks to look again, the Captain shall select the investigation:

- the shell advertises it among its own actions [[playbook-captain-62](playbook-captain.md#playbook-captain-62)], with a label, a standing, and an identity disjoint from every leaf action's [[playbook-captain-60](playbook-captain.md#playbook-captain-60)];
- the action names the run it reaches, and a selection made for one run is refused once another run is the one within reach;
- the Captain selects it by its id, and a host may select it as the next turn's decision [[playbook-captain-7](playbook-captain.md#playbook-captain-7)];
- for a run that ended short of success it is advertised while the shell is idle, and selecting it needs no engaged leaf;
- behind a retained generation's fence the shell also routes it, and the leaf's own reconciliation and abandonment stay Boss's to select;
- an investigation never runs by itself, and a turn that stops a run starts none: it ends with the deterministic report [[troubleshooting-15](#troubleshooting-15)], including the failure line where due [[playbook-captain-67](playbook-captain.md#playbook-captain-67)] and the open call's kept account [[call-continuation-14](call-continuation.md#call-continuation-14)].

### troubleshooting-8

While an investigation runs, it shall change no file, move no machine, and consume no pending question:

- it runs on the Captain's configured agent, model, and effort, with the managed browser, configured skills, and configured MCP servers off and no subagent delegation requested, as on a control call [[playbook-captain-78](playbook-captain.md#playbook-captain-78)];
- its tools are limited to reading, by a read-only permission policy where the Captain's adapter accepts one and by a tool list where the adapter enforces one;
- what the adapter cannot enforce, natively configured servers and the runtime's own delegation included, rests on the authored prompt's restriction alone;
- the failure cause it is given is the one its run stands stopped on, an engaged run's leaf's, and for a run that has ended the cause of the latest transition the record holds for it where that transition failed: a failure the run went on from is among its steps, and is never given as why it ended;
- it may read its run's record as the shell supplies it, with that failure cause and its evidence, the run's receipts [[troubleshooting-2](#troubleshooting-2)], the unresolved effects, the pending questions, the Boss exchanges, an engaged run's attachment references, of which the shell keeps none once a run has ended and says so, and the earlier diagnoses of that run;
- the shell shall give it the reached run's authorized delivery projection where proved [[delivered-runs-2](delivered-runs.md#delivered-runs-2)] and whether the host currently offers close for that run [[playbook-captain-62](playbook-captain.md#playbook-captain-62)]; absent that projection, it shall infer no delivery proof from the record;
- the shell supplies that record within 60000 characters, the latest step first and each text keeping its end within 4000 characters: the latest step is always present, with its latest entries where it alone exceeds the bound, and the record states how many earlier steps, entries, and characters it leaves out;
- each call's start is shown with its own finish, a finish being that of the latest start of its call identifier in its own session that has none, and a start the record holds no finish for is shown as unfinished;
- each exchange of a player call is shown under the role and player its own start names.

### troubleshooting-9

The shell shall run each investigation as one fresh hidden call on the Captain's serialized queue, under a deadline of its own, the 150 seconds of a preparation [[recovery-7](recovery.md#recovery-7)], and Boss's cancellation, never retried in its turn:

| Host | At the deadline |
| --- | --- |
| Can cancel one admitted Captain call and drain it while its turn goes on | That call alone ends and the turn goes on to its report; a call that settled with its result as the deadline fell is a completed investigation |
| Cannot | The turn is aborted as a preparation's deadline aborts it and settles as an aborted turn does, and nothing of the run it reached has changed |

- It is recorded before it starts and again with its result [[recovery-18](recovery.md#recovery-18)], so a lost process restores and reports instead of repeating it.
- Its output is never shown to Boss as it came: what it found reaches him only through the validated closing reply, and the durable conversation receives only its diagnosis, never its tool activity.
- Its events, tool activity included, reach the host's observers as every hidden call's do.

### troubleshooting-10

When an investigation completes, it shall return a diagnosis, stating what happened, why, the evidence that shows it, and what the Captain recommends:

- it holds at most 8192 characters, a longer one ending in an explicit truncation label;
- the closing reply relays it to Boss as it stands, attributed to the investigation, and not as a summary of it;
- the failure line and the advertised controls stand beside it unchanged, and an investigation that fails or times out removes neither;
- it enters the shell's recovery history as the outcome of its turn and reaches the durable conversation through the one result path, as every turn's outcome does [[playbook-captain-35](playbook-captain.md#playbook-captain-35)], and a later investigation or preparation of the same run is given the earlier diagnoses from that history;
- one saved with its step [[troubleshooting-9](#troubleshooting-9)] whose turn a lost process never settled enters that history, as that outcome, where the restored session reports it;
- a run adopted from another session brings none.

### troubleshooting-11

A diagnosis shall state its evidence in the Captain's own words, name a step as the outline does, hold no internal identifier and no control object [[playbook-captain-9](playbook-captain.md#playbook-captain-9)] outside its quotes, and quote the record only as bounded, attributed evidence, as an accepted worker report is quoted [[playbook-captain-79](playbook-captain.md#playbook-captain-79)]:

| Text in the record | Quoted |
| --- | --- |
| The text of a player call, or of a playbook's own visible Captain step | Yes |
| A script step's command or its recorded output [[playbook-runtime-108](playbook-runtime.md#playbook-runtime-108)] | Yes |
| A judge reply | Only where the failure cause of the stopped step is a judge's failure: the excerpt that shows the cause from each judge reply the trace records for that step's failed adjudication, named as the judge's; none where the failure is a group's with no step named [[troubleshooting-5](#troubleshooting-5)], and none of a step that failed so before a later step of the run began |
| Any other hidden controller or judge traffic | No |

- The shell admits a quote in a diagnosis, when the diagnosis is produced, only where the quote's text stands in an entry this table lets a diagnosis quote: a text is not admitted for standing elsewhere in the record, and a quote not admitted is weighed as the Captain's own words [[playbook-captain-9](playbook-captain.md#playbook-captain-9)].
- A diagnosis that holds an internal identifier or a control object outside an admitted quote reaches no one: its investigation is reported as failed, and nothing of it enters the recovery history.
- A follow-up to a player, and a request the Captain composes from a diagnosis for a fresh run, are the Captain's own words and quote nothing from the record.

### troubleshooting-12

When a diagnosis recommends an act, the shell shall carry out nothing until Boss's next word, and then only by a way that exists:

| Recommended | Carried out when |
| --- | --- |
| An action the run's leaf advertises: a continuation, a return to an earlier step, a reconciliation, an ending | The Captain selects the advertised action Boss asks for, or a host selects it |
| Closing a delivered run | The host selects the advertised `close-delivered` control [[playbook-captain-7](playbook-captain.md#playbook-captain-7)]. Prose follow-ups use the Captain's response path [[captain-playbook-1](captain-playbook.md#captain-playbook-1)]. |
| What Boss could tell the stopped step's player | His words to the player of an open call are delivered as his [[call-continuation-11](call-continuation.md#call-continuation-11)] |
| A fresh run | An ordinary start, or a switch where one is admitted, which the Captain requests from the diagnosis, adding no work Boss did not ask for |

- A question from Boss about a run starts only an investigation.

### troubleshooting-13

Where a diagnosed run cannot go on, the diagnosis shall explain what stopped, what the record establishes and what remains, even when the requested work is complete:

- explain a missing transition or contradiction in plain words, distinguishing verified progress [[delivered-runs-2](delivered-runs.md#delivered-runs-2)] from attributed reports [[troubleshooting-11](#troubleshooting-11)]. Identify the work and its last known state before recommending another action. A rejected reply alone establishes neither a defect in the playbook nor a failure of the reported work.
- where delivery is proved complete [[delivered-runs-2](delivered-runs.md#delivered-runs-2)], recommend selecting the host's close control if eligible [[playbook-captain-62](playbook-captain.md#playbook-captain-62)] and otherwise explain why it is unavailable to the extent known; do not recommend giving up or repeating delivered work;
- where delivery is not proved complete, recommend ending the defective run and, where work remains, starting a fresh one;
- a writable call's uncommitted work is left as it is by an ending, a fresh run meets it as pre-existing changes, which it may build on or commit and may not discard, and where the diagnosis finds it wrong it says so and leaves removing it to Boss before the start;
- where the run held attachments, or has ended so that the shell no longer holds what it held, a diagnosis that recommends a fresh run tells Boss that attachments do not carry over.

### troubleshooting-14

When a preparation [[recovery-7](recovery.md#recovery-7)] runs where the host supplies the run's record, it shall be given the outline and may read what an investigation may read [[troubleshooting-8](#troubleshooting-8)], and where its continuation is the retry that continues a player step's call, what it found that the player needs, its reply's `followUp`, shall be that exchange's follow-up [[call-continuation-15](call-continuation.md#call-continuation-15)].

### troubleshooting-15

When a turn stops a run, the shell shall keep this order:

1. the open call's own follow-ups and fixed requests run within their allowance [[call-continuation-12](call-continuation.md#call-continuation-12)];
2. automatic recovery runs within its own bounds [[recovery-14](recovery.md#recovery-14)] and within that allowance [[call-continuation-13](call-continuation.md#call-continuation-13)];
3. the deterministic report and the closing reply end the turn, with the failed-run report order [[delivered-runs-3](delivered-runs.md#delivered-runs-3)].

## Verification

### troubleshooting-16

When integration tests stop a run after a player step, a script step, and a nested run, each decision digest shall carry an outline listing those steps in order with role, player, result or cause code, commits, and the script's command and exit status, naming steps by description, listing the exchanges of one call as one step across a question, Boss's answer, a follow-up, and an adoption, under the player of its latest exchange, a step begun by an exchange naming no call taking the call a later one names, a call of another identity and a state entered again after its accepted result each as a step of its own, a suspended nested run's return in its adopter read with the call its source started and never with an earlier one of the same identifier, and each of two steps that run together with its own exchanges and result, giving a failure of such steps to the step the trace names, else to the step whose role the cause names, and else to the group, reading as waiting on Boss exactly the steps whose questions the latest transition holds pending — each of two that asked, the one left unanswered while the other's call goes on, none once that call has failed, and an adopted source's step only while its adopter's latest transition does — and holding no player prose, command output, or internal identifier [[troubleshooting-5](#troubleshooting-5)], and a host that supplies no record shall yield no outline and no advertised investigation [[troubleshooting-1](#troubleshooting-1)].

### troubleshooting-17

When integration tests build records for a fresh run, a resumed run, an adopted run with and without a recorded capture point, and a record holding another run's entries and entries with no run identity, the scoped record shall hold exactly the entries each row admits and report the rest as missing or not attributable [[troubleshooting-2](#troubleshooting-2)] [[troubleshooting-4](#troubleshooting-4)], an adopted run's outline and investigation shall each leave out the commit its source made after the capture point, count what a call's exchanges prove together by the last of them and list it with that exchange's step alone, list each commit with the step of the exchange whose start names its receipt's boundary, two playbooks' calls of one identifier, state and role included, state after the steps the commits of receipts no start names, the latest eight where one receipt proves more and a movement of HEAD counting as one of them, every step kept where such movements outnumber the bound and a step that proved more than eight commits listing its latest eight, and leave out, with their count stated in both, the receipts the record cannot place in either run and what a call proves through one of them, a later exchange's own proof still stated — a receipt no start names under a session a source and its adopter share or of a playbook whose first source cannot be named, a source between two adoptions included, a receipt of another playbook unaffected, and one whose start is in a source adopted with no capture point [[troubleshooting-2](#troubleshooting-2)], a receipt that differs from the record shall prevail in the diagnosis [[troubleshooting-3](#troubleshooting-3)], a record whose latest step alone exceeds the bound shall keep that step's heading and latest entries and state how many of its entries and how many earlier steps it leaves out, two starts of one call identifier shall each show its own texts, the later as unfinished where the record holds no finish for it, the exchanges of a call continued by another player shall each show their own player, a step whose latest exchange names no player reading as not recorded in the outline [[troubleshooting-5](#troubleshooting-5)], and a run that ended on Boss's stop after a failure it went on from shall be given no failure cause [[troubleshooting-8](#troubleshooting-8)].

### troubleshooting-18

When the integration suite drives the real shell, it shall verify investigation reach and selection in each case [[troubleshooting-6](#troubleshooting-6)] [[troubleshooting-7](#troubleshooting-7)]:

| Case | Required proof |
| --- | --- |
| Parked run, run that reached a failure terminal, and earlier run | Boss's question selects the investigation by id for the first two and is refused for the third. A selection made for one run is refused once another is within reach. A host selection decides its turn. The turn that stops a run starts no investigation. An investigation leaves a pending question pending. |
| Caller ends at a failure terminal after its nested REVIEW returns `blocked`, then a direct REVIEW waits on a question and completes with `blocked` | The direct run is within reach while its question is pending. Once idle, the shell offers the caller root's investigation. A question about the completed direct assessment is answered from the session's recorded history, with no investigation of that run advertised or invoked. |

### troubleshooting-19

When integration tests run an investigation against a real adapter with a writable worktree, they shall verify:

- no file, machine, or question changed, the managed browser, configured skills, and configured MCP servers off, no delegation requested, tools limited to reading by the policy or tool list its adapter enforces, and the authored prompt alone restricting what that adapter cannot [[troubleshooting-8](#troubleshooting-8)];
- in the live case with an unavailable worker, one attempt and at most one automatic retry in the turn that stopped the run [[troubleshooting-15](#troubleshooting-15)] and no worker call during the investigation [[troubleshooting-8](#troubleshooting-8)];
- one hidden call recorded before it starts and with its result, its output shown only through the closing reply, and a deadline set to 150 seconds that ends the call alone where the host can cancel one call and aborts the turn where it cannot, the run unchanged either way [[troubleshooting-9](#troubleshooting-9)].

### troubleshooting-20

When integration tests complete investigations of a failed script step, a failed adjudication, and a run with no correct transition, each diagnosis shall reach Boss beside the unchanged failure line and controls and enter the recovery history given to the next investigation, as shall one a restored session reports after its turn was lost [[troubleshooting-10](#troubleshooting-10)]; quote the script's output and each judge reply the trace records behind a judge's failure, none where the judge's call returned no reply, attributed and bounded, and no other hidden traffic, a quote that holds an internal identifier being admitted only where its text stands in an entry a diagnosis may quote, and a diagnosis holding a control object outside such a quote reaching Boss in no reply, the fallback reply included [[troubleshooting-11](#troubleshooting-11)]; carry out nothing until Boss's next word selects an advertised action, addresses the player, or asks for a fresh run [[troubleshooting-12](#troubleshooting-12)]; and state what was done, what remains, the uncommitted work a fresh run will meet, and the attachments that do not carry over, an ended run's included [[troubleshooting-13](#troubleshooting-13)].

### troubleshooting-21

When integration tests stop a run on a player's missing prerequisite, they shall observe the call's follow-ups, then one prepared continuation whose message carries what the preparation found from the record, then the report, in that order and within the call's allowance [[troubleshooting-14](#troubleshooting-14)] [[troubleshooting-15](#troubleshooting-15)].

### troubleshooting-22

When integration tests investigate a defective run with complete proof and an eligible host close, complete proof with close unavailable, and partial or missing proof despite a host record claiming completion, they shall verify the investigation flow:

- The turn that stopped each run neither invokes an investigation nor puts its failure or controls ahead of proved delivery [[troubleshooting-7](#troubleshooting-7)] [[troubleshooting-15](#troubleshooting-15)].
- The investigation receives the reached run's authorized delivery projection where present and current close availability, and derives no proof from the host's claim [[troubleshooting-3](#troubleshooting-3)] [[troubleshooting-8](#troubleshooting-8)].
- The diagnosis identifies completed work even when nothing remains, distinguishes reports from proof and explains the missing transition without treating a rejected reply as proof of a defect [[troubleshooting-13](#troubleshooting-13)].
- The diagnosis recommends host close in the eligible case, explains its unavailability where proved delivery cannot be closed, and preserves the ordinary recommendation for a defective run without complete proof [[troubleshooting-13](#troubleshooting-13)].
- Recommending close leaves the run untouched, including after a prose follow-up, until the host selects the control [[troubleshooting-12](#troubleshooting-12)].
- When Boss then asks to investigate the successfully closed run while idle, no investigation of it is advertised or invoked and the reply uses its retained diagnostic history [[troubleshooting-6](#troubleshooting-6)] [[troubleshooting-7](#troubleshooting-7)].
