<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# delivered-runs: Report and close work that shipped

## Intent

Let Boss distinguish what a request delivered from what stopped its workflow, and close proved delivery without repeating the work ([DR-117](../decisions/117-close-a-delivered-run.md)).

## External Behavior

### delivered-runs-1

Where an artifact declares delivery under schema 3, the runtime shall record only a milestone that its declared arm establishes for this request: an accepted governed outcome with its matching receipt, a script's declared exit branch, a validated child-return arm [[playbook-runtime-112](playbook-runtime.md#playbook-runtime-112)], or evidence from the particular child call explicitly declared to relay it [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)]:

- The selected path is the sequence of arms actually taken since this root's latest fresh start, not the planned command, a state's name, or a branch inferred by the host.
- Bind the milestone's meaning, completeness and named identifier values at that boundary, after its assignments, before a later invocation or disposal; never promote free text, a raw exit code without its matching invocation and guard, a current GitHub lookup or an unrelated child result.
- No declaration, missing required pins, or an invalid or mismatched handoff proves no milestone; do not suppress independently established earlier progress.

### delivered-runs-2

When the shell reports one of the following stops, it shall capture the affected root's delivery before popping or replacing any frame, publish it as optional `delivery` beside the shell telemetry payload's ledger [[playbook-captain-6](playbook-captain.md#playbook-captain-6)], and attach it to that stop's root-attributed journal outcome [[playbook-captain-41](playbook-captain.md#playbook-captain-41)]:

| Counts as a stop | Does not |
| --- | --- |
| An engaged leaf parked in failure or at an unresolved effect; a root reaching an authored failure terminal; lost position settled in chat; root dismissal (including by switch), abandonment or give-up | A live invocation, ordinary quiescence or pending Boss question alone, a child's normal return, ordinary success, or adapter teardown |

- The projection is exactly `{ rootSessionId, command, complete, milestones, commits }`: the shell root's session UUID and registered slash command including its slash, the boolean “at least one current milestone proves complete”, and the two ordered lists below. Omit `delivery` only if both lists are empty. Retain the diagnostic separately. Reopen reads the captured projection without new execution.
- `milestones` is the ordered list of the root's scoped record [[playbook-runtime-113](playbook-runtime.md#playbook-runtime-113)], folded over its live child edges as it would be on return [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)]; an ordinary failure does not revoke proof. Restore or adoption keeps exactly the captured scope, not later changes in its source; starting over, including a fresh start in the same runtime, resets it.
- `commits` lists `{ oid, standing, branch? }` in receipt order, oldest first within a receipt. Use the existing ledger commit-fact rule [[playbook-captain-83](playbook-captain.md#playbook-captain-83)] over the request's recorded exchange-boundary identities, including descendants whether or not they relay a milestone. Admit a cumulative fact only if all contributing boundaries belong to the scope. Use `made`, `gained` (maker unknown) or `already-at` according to the evidence; HEAD movement alone is not a commit. Keep the first of identical entries. No host-supplied investigation record, candidate or guess from turn order is required; omit evidence whose ownership cannot be established.

### delivered-runs-3

When a reply reports a stop listed in [[delivered-runs-2](#delivered-runs-2)], the shell shall prepend the following plain-text block for each affected root with a nonempty projection, in stop order, before model or fallback prose, unresolved-effect, failure or control lines [[playbook-captain-69](playbook-captain.md#playbook-captain-69)]:

| Line | Rendering |
| --- | --- |
| Milestones | Latest complete milestone first if present, then the others newest first, up to four: `Delivered /<command>: <meaning>` for a complete milestone, `Progress /<command>: <meaning>` otherwise. Append each of its first eight identifiers as ` · <name>=<value>`. |
| Commit evidence, even without a milestone | One line `Commits /<command>: <entries>`, omitting the line for an empty list. Show the latest eight entries in their original order, separated by ` · `: `made <oid>`, `gained <oid> (maker unknown)`, or `already at <oid>`, each followed by ` ⎇ <branch>` if known. |

- In these templates `/<command>` is the registered command including its slash. After each limited list append ` · +<n> more` if entries were omitted, on a separate line for omitted milestones. Render fields as literal text, never Markdown or terminal markup: replace control characters and line separators with spaces and take the first 160 Unicode scalar values of each field plus `…` if shortened. Limits apply to display, not identity matching.
- Supply the displayed facts, including the difference between accepted publication and confirmed merge, to any result-phase call as the first settlement facts; its reply shall not contradict them. Preserve the block on a shell-composed or fallback reply. A pending question without a stop gets no block.
- Restate current delivery irrespective of `reportedEvidence`; the block neither consumes nor reissues a repository event, and the existing marked lines and their order remain unchanged [[playbook-captain-97](playbook-captain.md#playbook-captain-97)].

### delivered-runs-4

Between Boss turns the shell shall advertise `close-delivered` as `ready` with label `Close /<command> as delivered` only for an engaged root whose leaf is parked in failure [[playbook-captain-67](playbook-captain.md#playbook-captain-67)], whose current delivery projection is complete [[delivered-runs-2](#delivered-runs-2)], and whose entire stack is free of both the retained-effect fence [[playbook-captain-54](playbook-captain.md#playbook-captain-54)] and any outcome-unresolved envelope [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)]:

- Offer it whenever these conditions hold; show it among the choices after the stop explanation. An unreadable required proof or effect check cannot authorize closure. No such control while idle, during a turn or for a question alone; do not reclassify or close an already ended run.
- The host preselects the shell action through the same interface as give-up [[playbook-captain-62](playbook-captain.md#playbook-captain-62)] and submits its returned label as the next turn's decision [[playbook-captain-7](playbook-captain.md#playbook-captain-7)]. Bind selection to the root, current contributing scope IDs [[playbook-runtime-113](playbook-runtime.md#playbook-runtime-113)] and exact evidence; revalidate before disposing. Refuse an unavailable selection before the turn; reject a selection that went stale during admission without changing work or retention.
- Ordinary prose, even the exact label without the host selection, is not consent to close or dismiss. Leave retry, reconciliation and give-up unchanged.

### delivered-runs-5

When a valid selected close [[delivered-runs-4](#delivered-runs-4)] settles, the shell and its host shall record exactly one successful ending for the root without manufacturing a runtime final state, terminal record or child result [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)]:

- Dispose the stack leaf first without resuming a parent; do not run a model, script, retry or reconciliation. Preserve the stopped step's diagnostic; the run's terminal meaning is that of the proved complete milestone, not success of a later step.
- Stage controller status `ok`, `lastAction: 'runtime'`, idle snapshot, empty unresolved effects and a clear for precisely this root [[playbook-captain-44](playbook-captain.md#playbook-captain-44)]; the close turn's outcome carries `ending: { kind: 'delivered', delivery }` with the frozen complete projection [[delivered-runs-2](#delivered-runs-2)]. No give-up, dismissal or abandonment record.
- The shell composes both the successful and rejected selected turn's reply, including the refusal reason on rejection [[playbook-captain-99](playbook-captain.md#playbook-captain-99)]. On success it states the complete milestone's meaning and identities and that the later step remained stopped; it does not claim a local update, cleanup or merge commit without proof.
- The host releases the staged `delivered` telemetry, plain `◇ /<command> delivered` lifecycle line and reply only across the durable settlement gate [[playbook-cli-114](playbook-cli.md#playbook-cli-114)]. Rereading the journal ending, not the status of a later turn, identifies success. Neither a failed disposal nor a rejected close can publish success.

### delivered-runs-6

The shipped PR and DEV schema-3 artifacts shall declare the following milestones and relay at existing workflow boundaries, without requiring new Source actions or GEARS outcomes [[delivered-runs-1](#delivered-runs-1)]:

| Artifact and boundary | Key, Boss-facing meaning, completeness and ordered identifiers |
| --- | --- |
| DEV `createBranch`, either validated BRANCH success arm [[playbook-48](playbook.md#playbook-48)] | `branch`, “Local branch prepared”, partial: `branch`, `baseRevision` from the accepted branch result. |
| DEV `callCode` or `callCodeAfterDecide`, validated CODE success [[playbook-38](playbook.md#playbook-38)] | `code`, “Reviewed local work”, complete on `codeSucceededOnPlainPath`, partial on `codeSucceededOnPullRequestPath`: `finalEvaluatedRevision` from the validated CODE output. The plain arm goes directly to success; no artificial stop. |
| PR `openPullRequest`, accepted `opened` arm to `waitForChecks` [[playbook-49](playbook.md#playbook-49)] | `pr`, “PR opening reported and accepted”, partial. Bind these identity names to the same-named context pins after assignment: `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `publishedHead`. Only the head is supplied by the unchanged receipt; the remaining pins are accepted semantic fields. |
| PR `publishFix`, declared zero exit `fixPublished` to `waitForFixChecks` [[playbook-46](playbook.md#playbook-46)] | Replace `pr` with “Repaired PR head confirmed”, partial, the same pins after assigning the remotely confirmed new head. |
| PR `mergePullRequest`, declared zero exit `merged` to `updateLocalDefault` [[playbook-47](playbook.md#playbook-47)] | Replace `pr` with “Pull request merged”, complete, the same pins for the exact GitHub-confirmed merge before attempting the local update. Opening, green checks, queuing, submission alone, a mismatch or an unconfirmed observation cannot select this arm. |
| DEV `openPullRequest`, the correlated call to PR on its PR route [[playbook-38](playbook.md#playbook-38)] | Declare `relay: true`: keep the called PR's milestones, including their pins and completeness, independently of the caller's later routing. No other DEV or PR call relays child milestones. |

## Verification

### delivered-runs-7

When integration tests drive the shipped artifacts against Git and a controlled GitHub remote, and the shell against fault-injected linked fixtures for later stops, they shall verify this boundary matrix:

| Execution | Assertions |
| --- | --- |
| Shipped plain and PR paths, opening and confirmed repair; open, green, queued, mismatched, unconfirmed and exact merged head | Conformance and execution establish the declared keys, literal meanings, pins, order and extent at the actual arms, never by prose or exit alone [[delivered-runs-1](#delivered-runs-1)] [[delivered-runs-6](#delivered-runs-6)]; plain CODE goes straight to success, as do normal PR returns, and a nonzero local-update exit after merge is still successful delivery. |
| Inject a control-plane exception at local-update invocation after real merge confirmation, not a negative local-update result; separately let PR return to a declaring fixture caller that then runs a governed player step with no matching outcome | A live nested stop and a later caller stop expose the same PR proof plus the real diagnostic in telemetry and journal, including on reopen without optional investigation data [[delivered-runs-2](#delivered-runs-2)]. |
| Commit-only, accepted opening, merge, no evidence; fresh, restored and adopted roots; model reply and shell fallback; dismissal/switch, failure terminal and lost position | Check the exact first lines, bounds and remainder counts, partial versus complete wording, unavailable attribution, prompt facts and order before diagnostic and choices; previously reported receipts still appear as status without advancing event accounting [[delivered-runs-2](#delivered-runs-2)] [[delivered-runs-3](#delivered-runs-3)]. |
| Retry the same position, restart a called run, reject its returned call at the bridge, replan in the same root or start a fresh root; include an uncorrelated or non-relaying child's merge | Only the declared invocation in the still-current scope supplies milestones; an earlier scope cannot authorize close, and a transport or routing failure cannot destroy already established correlated proof [[delivered-runs-1](#delivered-runs-1)] [[delivered-runs-2](#delivered-runs-2)]. |

### delivered-runs-8

When a host integration suite exercises the close boundary with providers unavailable, it shall verify the following cases:

- Only the eligible parked root offers the exact ready label after the failure; partial, idle, question-only, busy, fenced, stale and repeated selections cannot close a run [[delivered-runs-4](#delivered-runs-4)].
- A successful selection disposes without another invocation, clears only the selected root, records the delivered meaning and diagnostic but no abandonment, and publishes precisely one successful lifecycle line, event and reply after persistence; reopen reads that same ending [[delivered-runs-5](#delivered-runs-5)].
- A refusal, disposal fault and interrupted write expose no successful close before durability; recovery reads the complete old or new boundary without rerunning work, and a failure to display an already durable ending cannot undo it [[delivered-runs-5](#delivered-runs-5)].
