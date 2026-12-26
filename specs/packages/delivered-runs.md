<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# delivered-runs: Report and close work that shipped

## Intent

Show Boss what a request delivered on success or at a stop, and allow closing proved delivery without repeating the work ([DR-117](../decisions/117-close-a-delivered-run.md), [DR-124](../decisions/124-a-finished-run-reports-its-own-result.md)).

## External Behavior

### delivered-runs-1

For each request, Boss and hosts shall see only milestones established on the path actually taken, from declared arms [[playbook-runtime-112](playbook-runtime.md#playbook-runtime-112)] in each contributing runtime's current scope [[playbook-runtime-113](playbook-runtime.md#playbook-runtime-113)], including child milestones attributed through declared calls [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)].

### delivered-runs-2

For each stop below, the shell shall make the affected root's delivery projection available to hosts live [[playbook-captain-6](playbook-captain.md#playbook-captain-6)] and on journal replay [[playbook-captain-41](playbook-captain.md#playbook-captain-41)]:

| Counts as a stop | Does not |
| --- | --- |
| An engaged leaf parked in failure; a root reaching an authored failure terminal; root dismissal (including by switch) or give-up | A live invocation, ordinary quiescence or pending Boss question alone, a child's normal return, ordinary success, or adapter teardown |

- The projection is exactly `{ rootSessionId, command, complete, milestones }`: the shell root's session UUID and registered slash command including its slash, the boolean “at least one current milestone proves complete”, and the ordered list below. Omit the projection exactly when that list is empty. Keep the stop diagnostic separate.
- `milestones` contains the path's ordered milestones [[playbook-runtime-113](playbook-runtime.md#playbook-runtime-113)] [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)]. Take the projection at the stop before releasing or replacing frames.

### delivered-runs-3

When a reply reports a stop listed in [[delivered-runs-2](#delivered-runs-2)], the shell shall prepend the following plain-text block for each affected root with a nonempty projection, in stop order, before model or fallback prose, failure or control lines [[playbook-captain-69](playbook-captain.md#playbook-captain-69)]:

| Line | Rendering |
| --- | --- |
| Milestones | Latest complete milestone first if present, then the others newest first, up to four: `Delivered /<command>: <meaning>` for a complete milestone, `Progress /<command>: <meaning>` otherwise. Append each of its first eight identifiers as ` · <name>=<value>`. |

- In these templates `/<command>` is the registered command including its slash. After a limited list append ` · +<n> more` if entries were omitted, on a separate line for omitted milestones. Render fields as literal text, never Markdown or terminal markup: replace control characters and line separators with spaces and take the first 160 Unicode scalar values of each field plus `…` if shortened. Limits apply to display, not identity matching.
- Apply the same block to model and shell replies, including fallback, on each reported stop even if Boss has seen these facts before.

### delivered-runs-9

When a root reaches a terminal other than a declared failure [[playbook-runtime-83](playbook-runtime.md#playbook-runtime-83)], the shell shall take the root's current milestones [[delivered-runs-1](#delivered-runs-1)] before disposal and lead both the result-phase facts [[playbook-captain-20](playbook-captain.md#playbook-captain-20)] and the model or fallback reply [[playbook-captain-69](playbook-captain.md#playbook-captain-69)] with the same delivery lines ([DR-124](../decisions/124-a-finished-run-reports-its-own-result.md)):

- Select only complete milestones, then apply the `Delivered` format, root command, order, limits and omission counts of [[delivered-runs-3](#delivered-runs-3)]. With none, add nothing. Include no `Progress` line for this root.
- On a switch, keep any prefix for the replaced root's stop [[delivered-runs-3](#delivered-runs-3)] first.
- Ordinary completion shall add no stop projection [[delivered-runs-2](#delivered-runs-2)] to telemetry or the journal and create no host-selected ending [[delivered-runs-5](#delivered-runs-5)].

### delivered-runs-4

When the shell advertises closing the run as delivered [[playbook-captain-62](playbook-captain.md#playbook-captain-62)], Boss shall see that control after the stop explanation alongside the existing choices, and may select it through the host in the same way as give-up [[playbook-captain-7](playbook-captain.md#playbook-captain-7)].

### delivered-runs-5

When Boss closes the run as delivered [[delivered-runs-4](#delivered-runs-4)], Boss and hosts shall see one successful ending for that root:

- Its terminal meaning is the proved complete milestone, with the later step's failure preserved as a diagnostic and no further model call or repeated work [[playbook-captain-99](playbook-captain.md#playbook-captain-99)].
- The durable `delivered` ending identifies that success on reopen [[playbook-captain-41](playbook-captain.md#playbook-captain-41)] [[playbook-cli-114](playbook-cli.md#playbook-cli-114)].

### delivered-runs-6

The CODE, DECIDE, PR and DEV sources shall declare the following milestones and relay, and their shipped artifacts carry them on the specified workflow arms, without adding actions or outcomes solely for reporting [[playbook-runtime-112](playbook-runtime.md#playbook-runtime-112)] [[playbook-runtime-114](playbook-runtime.md#playbook-runtime-114)]:

| Artifact and boundary | Key, Boss-facing meaning, completeness and ordered identifiers |
| --- | --- |
| CODE's REVIEW call, validated `clean` verdict [[playbook-24](playbook.md#playbook-24)] | `code`, “Reviewed work committed”, complete: `evaluatedRevision` from the validated REVIEW result. |
| CODE's REVIEW call, validated `ready-with-findings` verdict [[playbook-24](playbook.md#playbook-24)] | `code`, “Work committed, review findings remain”, complete: `evaluatedRevision` from the validated REVIEW result. |
| DECIDE's REVIEW call, validated `clean` verdict [[playbook-25](playbook.md#playbook-25)] | `decide`, “Reviewed decision committed”, complete: `evaluatedRevision` from the validated REVIEW result. |
| DECIDE's REVIEW call, validated `ready-with-findings` verdict [[playbook-25](playbook.md#playbook-25)] | `decide`, “Decision committed, review findings remain”, complete: `evaluatedRevision` from the validated REVIEW result. |
| DEV `branchCall`, either validated BRANCH success arm [[playbook-48](playbook.md#playbook-48)] | `branch`, “Local branch prepared”, partial: `branch`, `baseRevision` from the accepted branch result. |
| DEV `codeCall` or `codeAfterDecideCall`, validated clean CODE success [[playbook-38](playbook.md#playbook-38)] | `code`, “Reviewed local work”, complete on `codedOnPlainPath`, partial on `codedOnPullRequestPath`: `finalEvaluatedRevision` from the validated CODE output. The plain arm goes directly to success; no artificial stop. The PR arm goes to `checkHead`, the check of HEAD, whose refusal leaves this milestone as it is. |
| PR `opening`, accepted `opened`, to `checkWait` [[playbook-49](playbook.md#playbook-49)] | `pr`, “PR opening reported and accepted”, partial: `pullRequestUrl` from the accepted opening. |
| PR `opening`, accepted `reportedMerged`, to `confirmMerge` [[playbook-49](playbook.md#playbook-49)] | `pr`, “Merge reported, awaiting confirmation”, partial: `pullRequestUrl` from the accepted opening. |
| PR `publishFix`, declared zero exit `fixPublished` to `checkWait` [[playbook-46](playbook.md#playbook-46)] | Replace `pr` with “Repaired PR head confirmed”, partial: `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `publishedHead` from the same-named context pins, after assigning the remotely confirmed new head. |
| PR `confirmMerge`, declared zero exit `merged` to `localUpdate` [[playbook-47](playbook.md#playbook-47)] | Replace `pr` with “Pull request merged”, complete, the same pins for the exact GitHub-confirmed merge before attempting the local update. Opening, green checks, queuing, submission alone, a mismatch or an unconfirmed observation cannot select this arm. |
| DEV `prCall`, the correlated call to PR on its PR route [[playbook-38](playbook.md#playbook-38)] | Declare `relay: true`: keep the called PR's milestones, including their pins and completeness, independently of the caller's later routing. No other call relays child milestones. |

## Verification

### delivered-runs-7

When integration tests drive the shipped artifacts against Git and a controlled GitHub remote, and the shell against fault-injected linked fixtures for later stops, they shall verify this boundary matrix:

| Execution | Assertions |
| --- | --- |
| Finish DEV on its local and PR paths and PR as a root, with either local update outcome after merge, through a model reply and through fallback | The facts and reply start with the same single `Delivered` line for that root, identifying the reviewed revision or the confirmed merge with the exact PR number, URL and remaining pins. Partial work does not enter that prefix. Live telemetry and journal replay show no stop projection or host-selected ending for the finish [[delivered-runs-9](#delivered-runs-9)]. |
| Finish with only partial milestones, with more than four complete milestones mixed with newer partial ones, and as the target of a switch from a stopped root | Verify the absent, bounded and ordered prefixes respectively, counting only complete milestones toward the finish limits and preserving the replaced root's own prefix [[delivered-runs-9](#delivered-runs-9)] [[delivered-runs-3](#delivered-runs-3)]. |
| Shipped plain and PR paths, opening and confirmed repair; open, green, queued, mismatched, unconfirmed and exact merged head | Conformance and execution establish the declared keys, literal meanings, pins, order and extent at the actual arms, never by prose or exit alone [[delivered-runs-1](#delivered-runs-1)] [[delivered-runs-6](#delivered-runs-6)]; plain CODE goes straight to success, as do normal PR returns, and a nonzero local-update exit after merge is still successful delivery. |
| Opening reports a merge, the wait observes a merge, or a repair ends after the original head merged | Preserve partial progress through the report or wait, including on reopen. Only exact confirmation replaces it with complete delivery, relayed before any local or caller failure [[delivered-runs-6](#delivered-runs-6)] [[delivered-runs-2](#delivered-runs-2)]. |
| HEAD moved after clean CODE on DEV's PR path | The stop shows the partial `code` milestone with the revision CODE returned, and nothing of PR [[delivered-runs-6](#delivered-runs-6)] [[delivered-runs-2](#delivered-runs-2)]. |
| Conditional CODE success delivered to DEV's plain path or PR path | DEV establishes no `code` milestone [[delivered-runs-6](#delivered-runs-6)]. |
| CODE by itself, its REVIEW ending clean or ready with findings, each also after REVIEW committed fixes, or ending blocked, failed or without a valid result; the same CODE called by DEV | Each success establishes its own complete milestone with the revision REVIEW evaluated, and every other ending none [[delivered-runs-6](#delivered-runs-6)]. Under DEV the finish shows DEV's own milestone alone [[delivered-runs-1](#delivered-runs-1)]. |
| DECIDE by itself, its REVIEW ending clean or ready with findings, blocked, failed or without a valid result, or its check refusing to the end; the same DECIDE called by DEV | Each success establishes its own complete milestone with the revision REVIEW evaluated, and every other ending or stop none [[delivered-runs-6](#delivered-runs-6)]. DEV shows none of DECIDE's, whatever follows it [[delivered-runs-1](#delivered-runs-1)]. |
| Inject a control-plane exception at local-update invocation after real merge confirmation, not a negative local-update result; separately let PR return to a declaring fixture caller that then runs a governed player step with no matching outcome | A live nested stop and a later caller stop expose the same PR proof plus the real diagnostic in telemetry and journal, including on reopen without optional investigation data [[delivered-runs-2](#delivered-runs-2)]. |
| Accepted opening, merge, no milestone; fresh, restored and adopted roots; model reply and shell fallback; dismissal/switch and failure terminal | Check the exact first lines, bounds and remainder counts, partial versus complete wording and order before diagnostic and choices; previously reported milestones still appear as status [[delivered-runs-2](#delivered-runs-2)] [[delivered-runs-3](#delivered-runs-3)]. |
| Retry the same position, restart a called run, reject its returned call at the bridge, replan in the same root or start a fresh root; include an uncorrelated or non-relaying child's merge | Only the declared invocation in the still-current scope supplies milestones; an earlier scope cannot authorize close, and a transport or routing failure cannot destroy already established correlated proof [[delivered-runs-1](#delivered-runs-1)] [[delivered-runs-2](#delivered-runs-2)]. |

### delivered-runs-8

When a host integration suite exercises the close boundary with providers unavailable, it shall verify the following cases:

- Only the eligible parked root offers the exact ready label after the failure; partial, idle, question-only, busy, stale and repeated selections cannot close a run [[delivered-runs-4](#delivered-runs-4)].
- A successful selection presents the proved meaning and the later step's diagnostic with one successful ending, makes no calls, and reopens as delivered [[delivered-runs-5](#delivered-runs-5)].
- A refusal, disposal fault or interrupted write leaves Boss with the prior stop or the durable delivered ending on reopen, without repeating work or reporting a success that was never saved [[delivered-runs-5](#delivered-runs-5)].
