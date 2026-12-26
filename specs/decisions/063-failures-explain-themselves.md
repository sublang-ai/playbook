<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-063: Failures Explain Themselves

## Status

Accepted (2026-09-17); revised (2026-12-25).
Amends [DR-051](051-host-selected-runtime-recovery.md), [DR-052](052-host-selected-give-up.md).
Amended by [DR-090](090-every-role-hears-the-boss.md), [DR-113](113-the-captain-converses-freely.md), [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md), [DR-117](117-close-a-delivered-run.md), [DR-123](123-check-the-outcome-before-delivery.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

- A `/code` run parked with the runtime's whole diagnosis reduced to one reason string.
  The Boss saw "workflow failed; awaiting Boss recovery" and a closing reply that hedged.
- Every host reinvents the explanation: the CLI Boss reads the closing reply, the desktop Boss reads a notice, and both depend on a model composing prose from facts it may drop.
- This record adds a structured cause to every failure and one report to every host; everything else of DR-051 and DR-052 stands.
- The facts already exist as data at the moment each failure is decided: the player or judge error, the aborted signal, the child's own failure.

## Decision

1. **One closed cause contract.**
   A failure cause is `{ code, evidence }` with `code` from one exported closed list and `evidence` a closed JSON object whose members depend on the code:

   | Code | Meaning | Evidence |
   | --- | --- | --- |
   | `judge-failed` | adjudication transport failed or its candidate stayed invalid | `reason`, `error?` |
   | `no-outcome` | a player's call stopped or parked after an empty reply, a reply read as not yet an outcome, or one no outcome can fit ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)) | `reply`, `account?` |
   | `player-failed` | a player call errored or reported an `error` result | `roleId`, `playerId?`, `error`, `errorCode?` |
   | `aborted` | the turn's signal aborted the work, or a player or Captain call reported an `aborted` result | none |
   | `child-failed` | a nested playbook failed | `playbookId`, `cause?` |
   | `runtime-defect` | a runtime or host invariant failed, or the workflow parked with a failure its author wrote | `reason` |

   The runtime has no repository cause: a check that a playbook makes in its own steps fails as that playbook authored it ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
   There is no unknown code: an unrecognized failure is `runtime-defect` with its message as `reason`.
2. **Attached where the failure is decided.**
   The runtime attaches the cause to the error it marks as the FSM failure, so it reaches the artifact's `lastError`, the failed-state status line's data, the transition and settled-input telemetry, and the control view; a normalized error carries `cause` exactly when the underlying error carries a valid one.
   A nested call's failure carries the child's cause inside `child-failed`.
   A rejection matching the active invocation's abort reason carries `aborted`.
3. **A control action is its id and label.**
   Every action the runtime and the shell advertise may be selected, a retry of a failed call included.
   None says whether running it would change anything, since the runtime cannot see whether the Boss changed the outside world.
4. **Every host sees the same report.**
   When a Boss turn settles with the leaf parked in its failure state, the shell appends one deterministic Boss-visible report through the presentation seam: the cause as one failure line, its mark and then why it failed, and each advertised action as one marked control line of its label, in the marks of [DR-090](090-every-role-hears-the-boss.md) §5.
   The same words stand in the turn's settlement facts for the closing model, which may leave them out; the line may not.
   The failure line and the available controls are state: each reply that carries them states them as they then stand.
   Beyond the recorded reason, the report exposes no file content, player output, or internal identity.
   It says each thing once, in Boss's words, by rules that hold by construction rather than by heuristics:
   - one renderer puts every failure into words, for the Boss and for the turn's facts, as `<Subject> failed: <reason>.`, the reason being the phrase of its cause code, else the phrase of a reason the runtime mints from its own literal text — its refusal of an action it no longer advertises, the judge's, and the player and Captain calls' reasons, its own invariant reasons behind its diagnostic label, and its stand-ins for a missing player or error message, each listed with its phrase in a closed set — else any other recorded reason, a player's or script's message included, quoted where it reads as prose, else that whole reason shown once as recorded in a code span, never replaced by a sentence that hides it; prose begins with no error-class name, holds a space, begins with a capital letter, ends in a terminal mark, holds no word the reply validation's own identifier grammar tells apart from English, and passes that validation and the fixed word list below, while a reason behind an error-class name is machine text by origin, shown whole in a code span however the rest reads; and the leaf's cause restates in place the fact that already stated its failure;
   - the delivery summary, where the run has evidence for one, precedes even the closing prose ([DR-117](117-close-a-delivered-run.md));
   - where the step has no usable outcome the shell explains what stands and how to proceed under [DR-123](123-check-the-outcome-before-delivery.md);
   - one report assembly composes listed facts and the failure line, and drops a fact or the failure line where an earlier fact carries its reason;
   - each statement is weighed on its own, outside its code spans, by the reply validation and by the fixed word list that the validation of the Captain's replies no longer holds ([DR-113](113-the-captain-converses-freely.md)): a code span naming a live or supplied identifier reads `an internal error`, a phrased reason whose own words fail is withheld the same way, and a failure subject or action label whose own words fail reads `The step` or `the selected action`, and no statement is ever left out, whatever words are left;
   - after a model-composed reply the failure line stays, once, as the shell's exact record beside the model's prose, since the shell cannot tell whether that prose stated the failure faithfully.

   One residual is accepted by design: two different failures with an identical reason, the same phrase or the same recorded text, are said once, since the assembly weighs reasons and not their sources.

## Consequences

- A host can say what failed and why without a model composing it, and a host without a phrase catalogue still gets the shell's sentence.
- A host may offer every advertised action, each by its label.
- The cause enters stored session records inside `lastError`, so a parked failure explains itself after a restart.
- The closed code list is the contract a host catalogue is tested against; adding a failure kind means adding a code, never an unexplained failure.
- The cost is one closed validator and one evidence builder per decision site.
