<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-061: DEV Analyst Plans the Path

## Status

Accepted (2026-09-17); revised (2027-01-02).
Amends [DR-044](044-dev-planning-workflow.md).
Amended by [DR-116](116-end-to-end-development.md).

## Context

DEV's one Analyst role exists to choose which playbooks run for a development request.
Three consecutive `/dev` requests in an embedding host session showed it doing those playbooks' work instead.

- Every planning reply was a multi-page analysis of three to five thousand characters: a state model read out of the code, design proposals, a proposed vocabulary, file-level findings, and instructions phrased for the coder.
- Two of the three parked on a Boss question that changed no routing: the Analyst's own text named `decide then code` whichever way Boss answered, and the question asked Boss to settle a design choice that `decide` exists to settle.
- The Analyst's whole final text is relayed verbatim as the planning result into `code` and into `decide`, so DECIDE's two independent proposals both received that design agenda inside their topic, and the coder received a repository reading it would redo.

The authored instruction is the cause.
It opened by inviting a useful response and one material question before any repository work, bounded inspection only by "only as needed", never said what the planning result must and must not contain, and tied a Boss question to no routing criterion.
Because that reply is the children's instruction, the Analyst writes for the coder.

## Decision

- The Analyst returns the chosen path and a planning note of at most ten lines giving the decisions and spec items that settle the work or the open point a decision must settle, the request's scope, and any fact from a named GitHub issue the playbooks need.
- That note holds no design, proposal, implementation instruction, or file-level finding: the playbooks own those.
- The Analyst reads the specs and the repository only as far as the routing choice requires.
- The Analyst asks Boss one short question only when the answer determines which workflow path runs, where the change is delivered, which commits Boss authorizes for delivery, or whether Boss wants repository work.
  The question states the alternatives and any obstacle that makes the choice necessary.
  The called playbooks settle choices within the selected path, with DECIDE handling an open rule, concept, term, shape, or trade-off and CODE handling implementation.
- Decisions Boss states in the request are settled, also where the specs say otherwise: the Analyst chooses DECIDE only for a design decision that remains open or contradicted, and CODE brings the specs in line.
- A reply that chooses a path asks Boss nothing; a reply that asks Boss chooses no path.
- The planning note identifies the intended delivery destination or the reason for local work under [DR-116](116-end-to-end-development.md).
- DEV relays the accepted planning result verbatim to the called playbooks under the outcomes of [DR-044](044-dev-planning-workflow.md).

## Consequences

- Planning turns become shorter and cheaper, because the Analyst stops producing what its children produce.
- DECIDE's independent proposals receive the request and the open point rather than a design, which is the independence DECIDE is built on.
- Boss questions resolve routing choices, and open design points reach DECIDE.
- The maintained DEV source, GEARS, FSM, runtime siblings, tests, and docs change together, with no package release required.
- A request that only asks for an explanation now yields the question whether work is wanted rather than an analysis.
