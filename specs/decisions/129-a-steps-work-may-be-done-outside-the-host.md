<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-129: A step's work may be done outside the host

## Status

Accepted (2027-01-01).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-036](036-coherent-abort-settlement.md), [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md).

## Context

- A host runs a compiled playbook by serving its ports, and `callPlayer` must return the player's reply before the turn ends.
- Some programs cannot do that: they hand each step to whoever called them and receive its result in a later process.
- With no supported way, such a program fakes an aborted player call, writes the result into the recovery checkpoint, reads the prompt and outcomes from the saved machine, probes guards with sample values to guess which outcomes a step allows, answers the Boss-input judge with a canned reply, and imports `_internal`.
- Probing guesses: it can hide an outcome the machine would accept.
- Recovery means an interrupted step that Boss decides about, so a step that merely waits for its worker is shown as a failure, and a parallel group, which has no checkpoint, cannot wait at all.
- Considered and rejected:
  - supporting the recovery route as the interface: it needs a failure state and a single checkpoint, so every machine shape outside the flat one becomes an exception;
  - a separate external mode of the compiler or a new artifact schema: one compiled output must serve both ways, already compiled playbooks included;
  - having the engine tell which outcomes are available by evaluating guards: a guard reads state and values together, so any such reading is the guess this record removes;
  - listing every outcome a state can ever declare: it offers an outcome the workflow already forbids, such as one open only after a Boss reply or within a retry limit;
  - a result map that omits an unavailable outcome: the released engine requires the map to equal the outcome authority and would fail at the step, past the load-time check of [DR-022](022-runtime-compatibility-contract.md);
  - a new artifact schema for it: every registry, stored session and reference artifact pins the schema, and the condition can be stated without one;
  - a single call that starts, submits and answers over an opaque continuation: the existing entry, snapshot and restore already do the starting and saving, so two added calls are the smaller surface;
  - limiting the interface to sequential workflows: holding a step open is one rule for a flat machine, a parallel group and a nested child alike.

## Decision

### 1. A host may defer a player step

- `callPlayer` may resolve `deferred` for an exchange, and the runtime then holds that exchange open as a pending step at its working state.
- A pending step is neither a failure nor a recovery position: nothing is read, judged or followed up, and the step no longer follows the signal of the turn that started it.
- This is the one call that waits with the machine at its working step, which [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md) otherwise declines: a machine whose every working call is pending counts as quiescent, so the rules that settle a turn and save a position read it as they read a suspended nested call.
- A turn that settles there ends as `step` and lists every pending step, one for a flat machine and one per deferred member for a parallel group.
- The host chooses per call, so one run may mix deferred and in-process players, and no artifact, schema or compiler output differs between the two ways.
- A direct-Captain step cannot be deferred: its call and its judging stay the host's.

### 2. The step is described completely and without guessing

- A pending step carries a fresh identity, its state and role, the complete prompt for a player holding no earlier conversation, and the outcomes its invocation declares.
- The compiled step states what it allows: its result map stays complete, and where an outcome's availability is knowable from execution state, the invocation input names it in `unavailableOutcomes` while it is unavailable, by the one condition that also guards its acceptance.
- The member is an addition to the invocation input, which the artifact schema does not close, so schema `4` and ABI `1` stand: an engine released earlier ignores it and offers its judge every outcome as before, the guards refusing, and no load-time declaration changes.
- The host's judge and an outside worker read the same outcomes, those the member does not name, and the outline is fixed when the step is invoked, so a restore changes nothing in it.
- Each outcome carries its authored meaning and, per field, whether the field comes from the reply or is stated beside it, with the guidance its description authors.
- The runtime leaves out only what the invocation names, evaluates no guard to describe a step, and infers no value shape: the machine's guards judge a submission when it is made.

### 3. The worker states the outcome and the machine admits it

- A submission names the step, one declared outcome, the reply, and the outcome's semantic fields.
- This is the semantic plane of [DR-040](040-outcome-authority-effect-reconciliation.md) stated by whoever did the work instead of read by the adjudicator; presentation fields still come from the reply alone, and the runtime plane is unchanged.
- The runtime checks the submission's form and then the invocation's guards exactly as for a judged outcome ([DR-123](123-check-the-outcome-before-delivery.md)), and only an admitted outcome is saved and delivered.
- A refused submission changes nothing, names its reason by a closed code, and leaves the step pending for another submission, with no correction call.
- A guard that throws on the submitted values is a refusal with its own code, distinct from an outcome the guards do not admit.
- In a parallel group an accepted result is held and released with the group, as every member's result is ([DR-067](067-parallel-proposals-through-the-shared-factory.md)).

### 4. The run is saved and continued by the existing snapshot

- With steps pending and no boundary active, `exportSnapshot` returns a snapshot that carries them, and `restore` brings them back without calling the player.
- The host keeps the snapshot and supplies the same session identity, options and working directory, as for any restore ([DR-031](031-shared-captain-session-front-ends.md) §7).
- A submission is checked against the pending steps the runtime holds, so replacing its saved state once per step is the host's duty.
- Adoption into a fresh session refuses a snapshot with pending steps.

### 5. An identified answer needs no classification

- The host may deliver Boss's answer to one pending question by its identity, and the runtime sends that question's `BOSS_REPLY` with the answer verbatim and the same exchange record as a classified reply, calling no judge.
- Free Boss text is still classified as [DR-005](005-boss-reply-suspension-path.md) states, except that text arriving while a step is pending is refused unchanged: redirecting a run whose work is outside the host is done by disposing it.

### 6. What stays as it is

- Script steps run in the engine, nested calls go through `callPlaybook`, and a child whose turn ends with pending steps is suspended to its parent like any child that waits.
- Terminal results, parked failures, control actions, step records, traces and accepted-outcome evidence are those of an in-process call.
- An accepted result that leaves a working state with nothing running and nothing pending is a control error, never an endless wait.

## Consequences

- The types `PlayerResult`, `PlaybookRunResult` and `PlaybookRuntime` gain members, which is a breaking change for consumers that match them exhaustively.
- A host that never defers observes no change.
- `skillc` can drop each of its workarounds: an exhausted outcome disappears because the workflow itself names it unavailable, and a constrained valid one stays.
- A reference playbook whose outcome depends on execution state, such as DEV's discussion complete, is recompiled to name it; an artifact compiled earlier keeps describing every outcome, its guards refusing as before.
- The bundled shell and CLI keep serving their players in-process and never defer.
- A workflow with a direct-Captain step needs a host that serves `callCaptain` and `callJudge`.
- An older engine refuses a snapshot that carries pending steps, since it admits no undeclared member.
