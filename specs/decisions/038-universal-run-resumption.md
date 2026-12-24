<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-038: Universal Run Resumption from Retained Snapshots

## Status

Accepted (2026-08-27); revised (2026-12-24).
Amends [DR-034](034-durable-failure-retry-continuity.md).
Amended by [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-073](073-durable-step-progress.md), [DR-112](112-the-captain-troubleshoots-a-stopped-run.md), [DR-117](117-close-a-delivered-run.md), [DR-119](119-player-conversations-belong-to-the-root-call.md).

## Context

Playbook authors describe only the normal procedure; GEARS sources carry no interruption states, and universal concerns are synthesized below the authored text rather than written per playbook — Boss-question suspension reaches every captain-invoking state that way per [DR-005](005-boss-reply-suspension-path.md), and a parked failure already retries from durable state per [DR-034](034-durable-failure-retry-continuity.md), which this decision extends to every retained pre-terminal generation.
Every quiescent state is durably persisted and provably re-enterable: restore depends on it per [DR-010](010-playbook-session-tracing-and-resume.md) and [DR-031](031-shared-captain-session-front-ends.md).
Resumption nevertheless exists only while an engagement lives: when a root completes on a reported failure, is dismissed, or a structural player change forces a fresh session per [DR-032](032-explicit-roles-session-players.md), the final runtime snapshot is dropped with its frame, and re-entry must pass through the procedure's initial state.
An initial state's outcome vocabulary describes only the normal first phase (CODE: a direct commit or a new intent record), so a continuation input has no truthful classification: adjudication must stretch an outcome over the continuation report, re-entry into mid-procedure loops varies with the acting model's report style, and each interruption costs one Boss turn per remaining unit of work plus hand-written recovery instructions.
Half-settled work compounds this: an interruption between a commit and its review settlement leaves re-review dependent on the Boss remembering to ask for it.
Final states cannot host this recovery: terminal actors export no snapshot, a final state has no continuation edge, and a terminal result's authored meaning per [DR-037](037-terminal-result-meaning.md) is Boss-facing prose, not a machine discriminator.

## Decision

Resumption is a machine property synthesized below GEARS; authored sources continue to describe only the normal procedure, and no per-playbook resume outcome is added.

1. **Adoption is an optional public runtime capability.**
   Like the optional control-surface pair, a runtime may implement snapshot adoption — constructing a fresh runtime from a retained snapshot under a new engagement — and the shared linked-runtime factory implements it for every artifact it hosts.
   A runtime without the capability retains nothing and advertises nothing, and the shell degrades exactly as it does for a capability-less control surface.

2. **Retention captures the last unfinished pre-terminal generation, atomically with its nested stack.**
   At each settlement — abort settlement included per [DR-036](036-coherent-abort-settlement.md) — the Captain session record retains, per enabled root playbook id, the latest quiescent generation that carries unfinished work: the root frame's snapshot together with every nested descendant frame's snapshot and the call bridges between them, as one indivisible generation.
   Final-state snapshots are never retained; a root that completes terminally retains the generation captured before completion when its final state is artifact-declared unfinished, and clears retention otherwise.
   A capability-less root clears its retained generation.
   For an outcome that would otherwise retain, when the root stack selected by that outcome contains a capability-less descendant, Captain retains the last complete turn-start generation or, when the turn began with such a descendant already live or the root began during the turn, emits no update, and Captain never retains the partial stack; clean completion still clears retention.
   When a root starts and reaches a declared unfinished terminal in the same turn, before any work-bearing generation can settle, the Captain settles without a retention update for that root rather than retain the initialized state or clear unfinished retention.
   An existing root whose turn-start stack is fully capability-bearing but whose previous generation cannot be captured safely still leaves a boundary that requires that previous candidate unsettled.
   The linked artifact declares its unfinished final-state ids as link-time metadata beside the resumable-state registry — mechanical metadata, not procedure text.
   A later settlement that retains a generation for the same root playbook replaces it in place.
   Clean runtime completion clears retention, and a successful host-selected close as delivered clears the closed run’s retained generation ([DR-117](117-close-a-delivered-run.md)).
   Host settlement of lost progress clears only the retained generations containing a runtime that owns the changed evidence, never attributing session-level evidence to a workflow merely because it was active earlier ([DR-073](073-durable-step-progress.md)).

3. **A retained generation may cross sessions under an exact structural envelope and single-transfer ownership.**
   A fresh session's launch may adopt the retained generation from its predecessor: the newest settled session record with the same working directory, read under the store's lease discipline; adoption moves the generation into the adopting record and clears it at the source in the same guarded exchange, so no generation is adopted twice.
   A store may hold sessions another computer owns, and adoption rewrites the predecessor, so an embedding host may supply the choice of which sessions a fresh one adopts from.
   The host knows the owner and the store does not: the store selects among the admitted sessions as if the others were absent, asks again under the predecessor's lease, and fails the launch rather than guess when the choice gives no answer.
   Without a choice every session is admitted, as in both CLIs.
   The fresh target remains absent until that exchange deliberately publishes either an empty turn-zero boundary when adoption is unavailable or declined, or the transferred generation after its source clear; a fatal failure while target publication is definitively absent leaves no target boundary to shadow the predecessor, while a target whose complete visibility may already have occurred follows the store's existing no-rollback durability posture.
   A newest predecessor proved to have a live lease declines adoption for that launch without falling through to older work or blocking the fresh session, while ambiguous ownership remains fail-closed.
   A fully validated nonresumable record preserves a trustworthy ordering boundary: only a settled same-working-directory boundary participates, a newest such boundary declines adoption without falling through, and an older or different-directory boundary does not prevent adoption from a newer resumable predecessor.
   A store-owned record that fresh discovery cannot validate leaves its working directory and predecessor order unproved, so the launch diagnoses and preserves it, publishes an empty target after every valid settled same-working-directory predecessor boundary it can observe, and does not fall through to older work.
   A nominated predecessor that disappears or is superseded by another newest valid boundary during authoritative reread likewise declines adoption without retrying or falling through.
   Adoption validates an exact envelope: working directory, root playbook id and its complete catalog-entry structure — registry module identity, manifest command, options, and role set — and the artifact schema of every frame in the generation.
   Deterministic envelope drift declines adoption and starts with an empty map rather than blocking unrelated fresh work.
   A referenced player's own structural members may differ, and tuning may change as ordinary continuation allows.

4. **Retained runtime snapshots carry no conversation authority.**
   Adoption treats retained role-token projections as inert and follows the root job's provider-hint ownership under [DR-119](119-player-conversations-belong-to-the-root-call.md).

5. **Adoption starts a new trace lineage.**
   An adopted generation runs under fresh runtime session UUIDs and fresh counters, and the adoption boundary is traced with the source session and generation identity, so no trace begins mid-sequence and causal lineage stays explicit.

6. **The shell advertises resumption and the Captain selects it as one validated action.**
   A retained generation is advertised beside runtime-advertised actions, labeled by the retained root state's published description per [DR-035](035-truthful-terminal-meaning.md); the Captain's closed action set per [DR-029](029-session-scoped-conversational-captain.md) gains a distinct resume selection validated like a start.
   Arbitration is fixed: headless uncertain retry precedes all host work; a live engagement's advertised actions precede adoption; adoption precedes fresh start; explicit Boss intent overrides, and a bare continuation request for a playbook with a retained generation selects resumption.
   An adopted state advances through its class's existing affordances — a Boss question awaits its answer, a failure advertises retry per [DR-034](034-durable-failure-retry-continuity.md), a suspended parent continues through its restored child — with no initial-state classification anywhere.

7. **Unresolved effects fence adoption.**
   An adopted generation preserves and reenters an unresolved reconciliation state; adopted work neither resumes nor exposes ordinary actions until every outstanding effect boundary resolves, no duplicate-effect replay runs from an unresolved generation, and explicit unresolved abandonment clears the root's prior retained generation rather than preserve a dismissal candidate ([DR-040](040-outcome-authority-effect-reconciliation.md)).
   The shell's own investigation stays available behind that fence, and an adoption records the point at which its source's retained generation was captured ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)).

8. **Durable facts belong to the world, not to conversations.**
   A procedure whose effects are externalized (commits, records, files) resumes losslessly; this is the stated authoring principle rather than a per-procedure corner case.

## Consequences

- Author burden is unchanged; interruption recovery becomes uniform across playbooks, front ends, and sessions, and no longer depends on outcome classification or the acting model's report style.
- A resumed run re-enters mid-procedure states directly, so an interrupted review re-runs from its own state and half-settled work needs no Boss-side instructions.
- The session record grows by at most one retained generation per enabled root playbook id, bounded and replaced in place; nested descendants ride inside their root's generation and cannot dangle.
- A root that reaches an unfinished terminal before it has a work-bearing generation still settles and preserves its terminal meaning; the absent retention update leaves any earlier generation untouched.
- A capability-less descendant can prevent the current stack from becoming a retained generation but does not itself erase an earlier complete generation or block ordinary same-session snapshot continuation; clean completion still clears retention.
- Runtimes without the adoption capability keep today's behavior; universality is the mechanism and its gating, not a claim about bespoke runtimes.
- A retained generation can be stale against a world that moved on; the resumed state's own first act observes the world, so staleness surfaces through normal review and failure paths rather than silently.
- Like uncertain retry, resumption may duplicate external effects attempted in the interrupted span, and the shell's warnings say so; the runtime's at-most-once apply semantics are unchanged.
