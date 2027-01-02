<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-040: Outcome Authority

## Status

Accepted; revised (2026-12-25).
Amends [DR-009](009-generic-playbook-cli-and-registry.md), [DR-010](010-playbook-session-tracing-and-resume.md), [DR-022](022-runtime-compatibility-contract.md), [DR-025](025-resilient-captain-control-adjudication.md), [DR-029](029-session-scoped-conversational-captain.md).
Amended by [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md), [DR-123](123-check-the-outcome-before-delivery.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md), [DR-129](129-a-steps-work-may-be-done-outside-the-host.md).

## Context

- A player reply served at once as human presentation and as evidence for a hidden adjudicator, and the workflow parsed its prose for facts.
- A transport may preserve the complete player messages yet join their text without a separator, so correct work and a correct semantic judgment could fail a prose parser.
- The default status emitted the guard claimed by an actor output before proving which guarded arm the FSM accepted, and Captain saved-count telemetry reparsed the judge reply instead of consuming settled runtime evidence.
- XState snapshot inspection proves the resulting public state but does not expose a stable public identifier for the selected guarded arm.
- No repository layout or informal intent-progress notation is a generic fact of a run ([DR-020](020-spec-layout-agnostic-code-prompts.md)).
- What a step did to its environment is outside this record: a playbook that needs such a fact observes it in its own steps ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).

## Decision

### 1. Three authority planes stay separate

| Plane | Owns | Does not establish |
| --- | --- | --- |
| Presentation | The player's exact optional `finalText` and other human-facing prose | A transition or a fact about the environment |
| Semantic | One schema-valid declared outcome and its semantic fields, including CODE's direct-versus-intent and remaining-task judgments | A fact about the environment |
| Runtime | Validation of the semantic candidate, the transition the FSM accepts, and the canonical settlement or terminal result | New facts inferred from presentation text |

`finalText` shall remain opaque to FSM guards; the hidden adjudicator may read it as semantic evidence, and presentation may relay it.
Every delegated-player outcome field shall declare exactly one authority in versioned artifact metadata, and the runtime shall reject a missing required, extra, wrongly owned, or mutually inconsistent field before FSM delivery.
`irNumber`, `irTask`, and `moreTasks` versus `finalTask` are semantic and shall not be inferred from an informal task-completion marker.

### 2. Semantic adjudication is exact and bounded

The hidden adjudicator shall return exactly one declared semantic outcome in its closed schema, with every required semantic field and no undeclared field, or one of the readings that are no outcome ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)); a semantic field's schema is the value shape the compiled machine admits ([DR-089](089-judge-replies-take-the-machines-shapes.md)).
For a marked outcome, including a recovered one, the structural check includes machine admission under [DR-123](123-check-the-outcome-before-delivery.md).
For a step the host deferred there is no adjudicator: its worker states the semantic outcome, which passes the same field-ownership and admission checks, the guards alone judging value shapes ([DR-129](129-a-steps-work-may-be-done-outside-the-host.md) §3).
Whether a reply is judged live or judged again when saved, a first structurally invalid adjudication reply shall make one corrective hidden judge call eligible with the schema and validation error restated over the same retained evidence.
A second structurally invalid reply or an abort before the corrective call begins shall fail closed.
Neither the spent correction nor a refused candidate is saved, since a saved reply may always be judged again ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)): a restart can cost one more corrective judge call, and the first refused candidate cannot be inspected later.
A judge transport failure or non-`ok` result shall not trigger another corrective call, and a player abort, error, non-`ok` result, or missing `finalText` shall trigger no adjudication.
This extends [DR-025](025-resilient-captain-control-adjudication.md)'s bounded structural correction to delegated-player adjudication without turning transport recovery into another player call.

### 3. Canonical runtime evidence grounds status, metrics, and Captain control

Each adjudicated outcome arm of a delegated-player call shall carry stable linker- or artifact-authored acceptance instrumentation naming its declared outcome independently of the internal guard-function name.
Only instrumentation executed by the selected arm and confirmed by the corresponding public root-machine snapshot shall produce an accepted-outcome record `{ source, target, acceptedOutcome }`; ordinary non-outcome state changes need no such record.
The runtime shall implement that contract through public XState surfaces or explicit artifact instrumentation, not underscore-prefixed inspection members.
It shall publish and drain accepted-outcome evidence before the public boundary settles, derive default `→ <outcome>` status from it, and emit neither an accepted-outcome record nor claimed-outcome status when stricter validation selects a fallback with no declared outcome.
Captain saved-count metrics shall consume accepted outcomes rather than raw judge JSON.
Session-Captain control shall consume canonical structured settlement and terminal-result facts; an aggregate transcript may remain conversation or presentation context but shall not establish an action result.

### 4. Compatibility

Artifact schemas and runtime ABI follow [DR-022](022-runtime-compatibility-contract.md), and session formats follow [DR-111](111-a-session-is-a-manifest-and-a-replay-log.md).
An older persisted artifact, snapshot, retained generation, or session record that lacks an authority fact shall reject before work rather than have it fabricated.
Consumption and packed acceptance of the upstream message-boundary repair require a published Cligent release, gated under [[release-14](../packages/release.md#release-14)].

## Consequences

- Equivalent semantic answers select the same outcome regardless of how the reply is formatted.
- Missing semantic evidence stops a step instead of claiming success.
- Status, summary counts, and Captain control agree with the outcome the machine accepted.
