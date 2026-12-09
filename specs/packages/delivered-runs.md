<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# delivered-runs: Report and close work that shipped

## Intent

Let Boss distinguish what a request delivered from what stopped its workflow, and close proved delivery without repeating the work ([DR-117](../decisions/117-close-a-delivered-run.md)).

## External Behavior

### delivered-runs-1

Where a workflow declares a delivery milestone, its compiled artifact shall identify the accepted outcome that proves it, its Boss-facing meaning, the validated result identities to report, and whether it completes delivery on the selected path:

- Source, GEARS and artifact shall agree on the milestone or explicit child relay under the maintained workflow conformance rule [[playbook-1](playbook.md#playbook-1)]; compilation shall neither infer delivery from a state name nor require a hand-added declaration after compilation.
- A milestone shall stand only on the recorded acceptance of its declared outcome for this request and destination; a child outcome shall count toward the caller's delivery only at a call declared for that path and only to the extent declared, not merely because a child succeeded [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)].
- Missing declarations, missing required identities, contradictory or unattributable evidence, model prose, command output, and present-day repository state shall establish no milestone in their place.

### delivered-runs-2

When a delivery outcome is accepted, the runtime and shell shall preserve its meaning, extent and confirmed identities with the owning run and call before subsequent work, child disposal or caller routing can lose it [[delivered-runs-1](#delivered-runs-1)]:

- The stopped root's record shall include the milestones of its selected path, including those already established in a still-engaged or returned child; a later failure shall not erase them. Keep accepted milestones in the persisted machine context [[playbook-runtime-45](playbook-runtime.md#playbook-runtime-45)] and preserve the stopped root's projection in its shell journal outcome [[playbook-captain-41](playbook-captain.md#playbook-captain-41)] even if its last frame is disposed.
- Restore of the same run and adoption of its captured generation shall preserve exactly the evidence as of that position, scoped by the root, descendants and adoption boundary [[troubleshooting-2](troubleshooting.md#troubleshooting-2)]; a fresh request shall inherit none.
- On a technical stop the shell shall publish the same `delivery` projection in shell state telemetry [[playbook-captain-6](playbook-captain.md#playbook-captain-6)] and the root's journal outcome: `rootSessionId`, registered `command`, boolean `complete`, authored `meaning` and confirmed `identifiers`. It accompanies, not replaces, the step's diagnostic; reopening the same stop shall expose the same information without invoking a model, querying GitHub or requiring a host-supplied investigation record. Where no milestone is proved, omit the projection.

### delivered-runs-3

When the shell reports a run stopped or ended short of success, the Boss-visible reply shall begin with a deterministic summary of the delivery proved for that request [[delivered-runs-2](#delivered-runs-2)], ahead of model or fallback prose, the failure and the controls [[playbook-captain-67](playbook-captain.md#playbook-captain-67)]:

- Name the most advanced proved result first, in words that distinguish a confirmed merge from an opened PR; include the PR number and URL, branch and confirmed head where known, and the run's attributable commits with the branch and ownership their receipts actually prove [[playbook-captain-83](playbook-captain.md#playbook-captain-83)] [[troubleshooting-2](troubleshooting.md#troubleshooting-2)].
- Report partial progress as partial; if nothing is proved, make no delivery claim and keep the existing report. Treat external identifiers as bounded, escaped data; do not expose arbitrary context, actor text or script output.
- Restate delivery even if an earlier reply reported its evidence; this status neither consumes nor reissues a ledger event, whose ordinary once-reported accounting still applies [[playbook-captain-97](playbook-captain.md#playbook-captain-97)].

### delivered-runs-4

Between Boss turns the shell shall offer a ready shell control `close-delivered`, labelled `Close /<command> as delivered`, exactly for a stopped root whose selected path is proved complete [[delivered-runs-1](#delivered-runs-1)] and which has no unresolved repository effects [[playbook-captain-56](playbook-captain.md#playbook-captain-56)]:

- Its subject is the engaged root stopped by a failure, or, while idle, the most recent root if it ended unsuccessfully without a Boss decision to end it and its attributed proof survives; a pending question alone, a running turn, a newer root or an already closed run cannot authorize a selection.
- Publish and accept the identified selection through the same between-turn host control interface as give-up [[playbook-captain-62](playbook-captain.md#playbook-captain-62)] [[playbook-captain-7](playbook-captain.md#playbook-captain-7)], as a preselected `runtime` action owned by the shell and bound to that root and proof; revalidate before acting and reject a stale or ineligible selection without changing the run.
- Show the eligible control among Boss's choices after the stop explanation [[delivered-runs-3](#delivered-runs-3)]; a diagnostic, typed label or inferred intent shall not select it. Partial delivery changes neither retry nor give-up, and a fence still requires its existing resolution or explicit abandonment.

### delivered-runs-5

When Boss selects the valid close control [[delivered-runs-4](#delivered-runs-4)], the shell shall settle the root and its whole stack once as a success of machine-readable ending kind `delivered`:

- Its terminal meaning shall be the recorded meaning of completed delivery with its confirmed identities [[delivered-runs-2](#delivered-runs-2)]; keep any later failure as a step diagnostic, and do not claim an unproved follow-up succeeded.
- Make no model call, run no script or leaf action, resume no parent, and synthesize no runtime final state, terminal record or child result [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)].
- Dispose remaining frames and clear that root's retained generation without dismissal or abandonment; persist the successful ending with its meaning before acknowledging it. A failed close shall not publish success; reopening after an interrupted close shall yield the prior recoverable stop or the complete settlement, never a partly cleared success or repeated work.
- Record controller status `ok` and an `ending` of `{ kind: 'delivered', delivery }` in the root's settlement journal outcome, available through the exported settlement snapshot [[playbook-captain-44](playbook-captain.md#playbook-captain-44)]; this is the durable run ending, independent of the latest turn's status. Emit the matching shell state event `delivered` with that proof, the plain lifecycle line `◇ /<command> delivered`, and the shell's own closing reply. Reopening shall show the same ending, not failed, given up or resumable.

### delivered-runs-6

On the maintained delivery paths the workflow shall declare these proof points [[delivered-runs-1](#delivered-runs-1)]:

| Path | Recorded proof and its meaning |
| --- | --- |
| DEV branch preparation | The accepted BRANCH result proves the named local branch at its base revision [[playbook-48](playbook.md#playbook-48)], not publication. |
| DEV local delivery | Acceptance of the selected CODE call's canonical verified and reviewed result proves the requested local work delivered at its final evaluated revision [[playbook-38](playbook.md#playbook-38)]; the same result on a PR path does not prove publication or merge. |
| PR publication or repair | The accepted opening pins identify the published PR, its base, branch and head [[playbook-44](playbook.md#playbook-44)]; only confirmed publication of a repair replaces the published head [[playbook-46](playbook.md#playbook-46)]. |
| PR delivery, direct or called by DEV on its PR path | The successful merge observation for that exact repository, PR, base, branch and checked head proves the PR merged, before local update or caller routing [[playbook-47](playbook.md#playbook-47)]. DEV counts that PR milestone as its own [[playbook-38](playbook.md#playbook-38)]. An open, green, queued, unconfirmed or different PR does not satisfy it. |

## Verification

### delivered-runs-7

When an integration suite drives the maintained DEV and PR workflows through Git and a controlled GitHub remote and stops them at delivery boundaries, it shall verify this case matrix:

| Stop | Required observation |
| --- | --- |
| Local verified CODE result; the same result on a PR path; branch only; PR open; green or queued; confirmed repair head; exact merge before local update; mismatched or unconfirmed merge | The compiled declarations and their execution agree on each path's meaning, current identities and completeness [[delivered-runs-1](#delivered-runs-1)] [[delivered-runs-6](#delivered-runs-6)]; only complete stopped requests offer close [[delivered-runs-4](#delivered-runs-4)]. |
| A later no-outcome failure, once while PR is on the stack and once after its return; prior turn already reported the commit | Live and reopened state retain the same attributed proof and diagnostic [[delivered-runs-2](#delivered-runs-2)]; the first visible text reports that delivery and its commits before the failure and choices in model and fallback replies, without changing ledger accounting [[delivered-runs-3](#delivered-runs-3)]. |
| Adopt a captured generation, start another request, or restore a record lacking proof; supply an unrelated child's merge or a persuasive final text | Only the captured run's established evidence survives; neither a new request nor a missing declaration or uncorrelated result inherits a delivery claim [[delivered-runs-1](#delivered-runs-1)] [[delivered-runs-2](#delivered-runs-2)]. |

### delivered-runs-8

When a host integration suite selects close on a stopped, proved delivery with providers unavailable, it shall verify the closure boundary:

- Only the current, unfenced, run-bound selection is honored, including while idle after automatic unsuccessful disposal; premature, fenced, superseded and repeated selections do nothing [[delivered-runs-4](#delivered-runs-4)].
- Successful closure and interruption on either side of durable settlement yield the specified live and reopened ending and meaning, retain the diagnostic, and make no abandonment record, model call, script invocation, parent resumption or replay [[delivered-runs-5](#delivered-runs-5)].
