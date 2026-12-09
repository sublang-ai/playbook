<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-046: Public Worktree Host Capabilities

## Status

Accepted (2026-09-01).
Amended by [DR-087](087-leases-name-the-machine.md), [DR-116](116-end-to-end-development.md).

## Context

Schema-3 governance under [DR-040](040-outcome-authority-effect-reconciliation.md) requires every host to supply live repository and effect-ledger capabilities: observe the Git worktree around a governed call, classify what the call did, and hand the engine a receipt it validates.
The package publishes only the interfaces; the one correct implementation lives inside the CLI host at `reference/sdlc/code.playbook/bin/repository-effects.js`.
Two more implementations therefore grew outside it — the SubLang Compiler's demo host and its compiled-phase executor — and an adversarial review found the compiler's copy diverging from the engine in seven confirmed ways, one of which silently accepted uncommitted edits as `unchanged`.
[DR-042](042-shared-session-store-and-replay-stream.md) already established the pattern for sharing a CLI-host facility with external hosts: a narrow, self-contained, typed facade over the host's own module, published as a semver-stable subpath.

## Decision

The package publishes `@sublang/playbook/host-capabilities`: a narrow self-contained JavaScript and TypeScript facade over the CLI host's repository-effect module, so every embedding host constructs live worktree capabilities and classifies receipts through the same implementation the engine ships with.

- An embedding host can use the facade to construct live schema-3 `{ repository, effectLedger }` capabilities for a Git worktree from a host-owned ledger seed, observe a worktree, capture and classify a receipt against declared dispositions, select fail-closed capabilities for ungoverned workflows, and prepare repository entry under [DR-116](116-end-to-end-development.md).
- Lease, session-record, and Captain-lifecycle members stay private to the CLI host; the facade carries no resume credential and no manifest access.
- A repository claim's owner names its machine by the published machine identity carried in its `hostname` field, a legacy host name reclaimable under the old rule ([DR-087](087-leases-name-the-machine.md)).
- `bin/repository-effects.js` remains the single implementation; the facade re-exports it and declares its types, and the CLI host keeps consuming the module directly.
- Every live capability binds the governed worktree lazily at each governed call and observation to the nearest enclosing worktree or its prospective root, and the shared observer reports a HEAD naming no commit as the null OID.
  An embedding host's own workflow may still initialize its repository and make its first commit under raw governance, and construction, observation and receipt capture perform no automatic entry setup.
- The subpath joins the packed and pinned public surfaces under the same release gates as `./session-store`, including the packed external-consumer type-check.

## Consequences

- Hosts that copied the classifier delete their copies at their next adoption and inherit every engine-contract change, such as [DR-045](045-unchanged-receipt-revision-authority.md), automatically.
- Any change to receipt classification is made once and verified once.
- Removing or renaming the facade is a breaking release under the package's SemVer policy.
