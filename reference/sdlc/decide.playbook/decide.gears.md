<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# decide: Decide

## Intent

`decide` settles a caller's topic as decision records (DRs) and/or spec items: Coder and Reviewer each propose a design without seeing the other's, Coder synthesizes both proposals into one commit, and `review` examines that commit.
It returns the reviewed revision on success, a complete blocking assessment when readiness is blocked, or a failure to obtain an assessment.

Roles:

- Coder
- Reviewer

## External Behavior

### decide-5

When a caller starts `decide`, the caller shall supply the topic including any specific context.

### decide-6

When `review` [[decide-4](#decide-4)] returns the exact `{verdict,evaluatedRevision,reviewerOutput}` assessment with a full lowercase Git OID and a nonblank report, `decide` shall route by `verdict`, using its receipt-owned commit [[decide-14](#decide-14)] and copying returned review evidence verbatim:

- `clean` succeeds with `{status:'complete',decideCommit,evaluatedRevision}`.
- `ready-with-findings` succeeds with `{status:'ready-with-findings',decideCommit,evaluatedRevision,reviewerOutput}`.
- `blocked` fails with `{status:'review-blocked',lastDecideCommit,assessment}` and the complete assessment.

### decide-7

When `review` [[decide-4](#decide-4)] aborts, returns an authored failure or returns invalid output [[decide-6](#decide-6)], `decide` shall return `{status:'review-failed',lastDecideCommit,reviewStatus,error?}` with its receipt-owned commit [[decide-14](#decide-14)] and a compact error, omitting the error for an abort without one.
The `reviewStatus` shall be `aborted` for a child abort and `error` otherwise.

### decide-8

When the nested `review` call [[decide-4](#decide-4)] fails outside its authored result contract, `decide` shall park as failed and retain the control-plane error.

### decide-9

While the parallel proposal pair [[decide-1](#decide-1)] [[decide-2](#decide-2)] is under way, when Boss interrupts, `decide` shall restart the whole pair so both players receive the same new topic and remain independent [[decide-11](#decide-11)].

## Internal Behavior

### decide-1

Parallel group: independent-proposals

When the caller gives a topic [[decide-5](#decide-5)] or a Boss interrupt restarts the parallel proposal pair with a new topic [[decide-9](#decide-9)], Captain shall relay the complete topic to Coder in quotes and prompt Coder:

> Propose a concise design and identify the necessary spec items or DRs.
> Choose the simplest design that reliably meets the request, and design nothing beyond it.
> If each caller or case needs its own exception, replace the underlying design and remove the exceptions.
> Consult @specs/map.md and @specs/meta.md as needed.
> Do not change any files.
>
> > Original topic: <caller-topic>

Results:
- `proposed`: Coder affirmatively provided a complete design proposal; a progress report, status update, or promise of a later proposal supports no proposal outcome. Output shall include `coderProposal: <verbatim final text>`.

### decide-2

Parallel group: independent-proposals

When the caller gives a topic [[decide-5](#decide-5)] or a Boss interrupt restarts the parallel proposal pair with a new topic [[decide-9](#decide-9)], Captain shall relay the complete topic to Reviewer in quotes and prompt Reviewer:

> Propose a concise design and identify the necessary spec items or DRs.
> Choose the simplest design that reliably meets the request, and design nothing beyond it.
> If each caller or case needs its own exception, replace the underlying design and remove the exceptions.
> Consult @specs/map.md and @specs/meta.md as needed.
> Do not change any files.
>
> > Original topic: <caller-topic>

Results:
- `proposed`: Reviewer affirmatively provided a complete design proposal; a progress report, status update, or promise of a later proposal supports no proposal outcome. Output shall include `reviewerProposal: <verbatim final text>`.

### decide-3

When both proposals are complete [[decide-1](#decide-1)] [[decide-2](#decide-2)], Captain shall relay the complete topic and Reviewer's complete proposal to Coder under their own labels in quotes and prompt Coder:

> Synthesize your independent proposal with Reviewer's proposal below.
> Use the sound, essential parts to write only the DRs and spec items the topic requires.
> Choose the simplest design that reliably meets the request, and design nothing beyond it.
> If each caller or case needs its own exception, replace the underlying design and remove the exceptions.
> Follow @specs/meta.md and update @specs/map.md when needed.
> Do not change code or implement the design.
>
> Make one new commit following @specs/packages/git.md. Explain what changed and why, and identify the commit.
> Credit every AI that contributed to this commit: Coder <coder-llm> and Reviewer <reviewer-llm>, whose proposal it carries.
>
> > Original topic: <caller-topic>
> > Reviewer's independent proposal: <reviewer-proposal>

Results:
- `committed`: Coder synthesized the proposals into the necessary DRs and/or spec items and committed the result as one new commit. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <commit identity>`.

### decide-4

When Coder commits the synthesized result [[decide-3](#decide-3)], Captain shall call playbook `review`:

> Independently assess whether the decision meets the original intent, accounts for the supplied proposal and settles the choices the topic requires.
> Apply any criteria and required checks in the original intent and assess readiness for its stated use, if supplied.
>
> > Original intent: <caller-topic>
> > Review scope: the `decide`-owned commit <decide-commit> and its resulting repository state.
> > Coder's independent proposal: <coder-proposal>
> > Coder output: <coder-output>

### decide-10

`decide` shall request Coder's proposal [[decide-1](#decide-1)] and Reviewer's proposal [[decide-2](#decide-2)] concurrently and independently [[decide-11](#decide-11)], not waiting for either proposal before requesting the other.

### decide-11

Neither role's player shall receive the other role's proposal [[decide-1](#decide-1)] [[decide-2](#decide-2)] until both proposals are complete [[decide-12](#decide-12)].

### decide-12

`decide` shall treat a proposal as complete only when its player affirmatively provides a complete design proposal [[decide-1](#decide-1)] [[decide-2](#decide-2)]: a progress report, status update, or promise of a later proposal supports no proposal outcome.

### decide-13

`decide` shall let what follows either player's reply depend on no fixed presentation format of that reply [[decide-1](#decide-1)] [[decide-2](#decide-2)] [[decide-3](#decide-3)].

### decide-14

`decide` shall use the repository-effect receipt as the authoritative identity of Coder's new `decide`-owned commit [[decide-3](#decide-3)].

### decide-15

`decide` shall declare only the `review-failed` final [[decide-7](#decide-7)] as unfinished for retained resumption.

## Verification

### decide-16

While both players have provided complete proposals and Coder has committed the synthesis, when `review` returns a valid assessment, a `decide` run shall:

- relay the caller's complete topic to Coder and to Reviewer [[decide-5](#decide-5)] [[decide-1](#decide-1)] [[decide-2](#decide-2)], requesting each proposal without waiting for the other [[decide-10](#decide-10)];
- give neither player the other's proposal before both proposals are complete [[decide-11](#decide-11)];
- prompt Coder to synthesize with the topic and Reviewer's complete proposal [[decide-3](#decide-3)];
- call `review` once with the ordinary request naming the receipt-owned commit and relaying any criteria, checks and intended use in the caller's topic [[decide-4](#decide-4)] [[decide-14](#decide-14)];
- return the commit and evaluated revision for `clean`, add the complete report for `ready-with-findings`, or return the commit and complete blocking assessment for `blocked`, including after a restored wait [[decide-6](#decide-6)].

### decide-17

While one proposal is complete and the other is still pending, when Boss interrupts with a new topic, a `decide` run shall prompt Coder and Reviewer again [[decide-1](#decide-1)] [[decide-2](#decide-2)], each with the same new topic and neither with the other's earlier proposal [[decide-9](#decide-9)].

### decide-18

When a player replies, a `decide` run shall treat the reply as follows:

- a proposal reply that is a progress report, a status update, or a promise of a later proposal leaves that proposal incomplete and Coder unprompted to synthesize [[decide-12](#decide-12)];
- replies that differ only in presentation format lead to the same next step [[decide-13](#decide-13)].

### decide-19

When `review` returns an authored failure, abort or invalid assessment, a `decide` run shall return the failure status, last decision commit and error when available [[decide-7](#decide-7)], reaching its only unfinished final [[decide-15](#decide-15)].

### decide-20

When the nested `review` call fails outside its authored result contract, a `decide` run shall park as failed, retaining the control-plane error and reporting no authored review outcome [[decide-8](#decide-8)].
