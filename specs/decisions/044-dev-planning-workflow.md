<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-044: DEV Planning Workflow

## Status

Accepted (2026-09-01).
Amended by [DR-050](050-pull-request-delivery.md), [DR-053](053-seeding-picks-a-ready-adapter.md), [DR-061](061-dev-analyst-plans-the-path.md), [DR-074](074-seeds-name-the-latest-models.md), [DR-116](116-end-to-end-development.md), [DR-125](125-reference-playbooks-are-spec-packages.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

The maintained set contains CODE, REVIEW, and DECIDE, and [DR-009](009-generic-playbook-cli-and-registry.md) enables exactly those through the starter registry.
Boss-level development requests often need repository-aware analysis before choosing a path: direct implementation, or a durable decision first.
Routing that judgment to the session Captain is wrong — [DR-013](013-routing-only-captain-control.md) keeps the Captain routing-only — and forcing Boss to pick `code` versus `decide` by hand forfeits the analysis a planner can supply.
The authored source `reference/dev/playbooks/dev/dev.md` defines that planner: one Analyst role, standard Boss-question suspension, and composition of the existing `code` and `decide` playbooks.

## Decision

DEV joins CODE, REVIEW, and DECIDE as a maintained workflow compiled from `reference/dev/playbooks/dev/dev.md` into the `dev.playbook` folder beside it under the current artifact schema ([DR-022](022-runtime-compatibility-contract.md)) and the shared flat runtime factory.

- DEV declares exactly one local role, `Analyst`, and no concurrent role set.
- DEV owns no repository commit: its Analyst is told to change nothing, and no step checks that ([DR-128](128-git-belongs-to-the-playbooks-that-need-it.md)).
- The planning result has six semantic outcomes — needs Boss reply, discussion complete, code, decide then code, code via pull request, and decide then code via pull request — each requiring affirmative support in the Analyst’s result under [DR-116](116-end-to-end-development.md).
- The Analyst returns a path and a bounded planning note or asks one question to settle whether work is wanted, the path, the delivery destination or the commits to publish under [DR-061](061-dev-analyst-plans-the-path.md). The called playbooks own analysis, design and implementation. Boss-question suspension and reentry follow [DR-005](005-boss-reply-suspension-path.md) within one Analyst conversation.
- DEV acts on the accepted outcome itself: it calls playbook `code`, or playbook `decide` and then `code`, preceded by `branch` and followed by `pr` on a pull-request outcome ([DR-050](050-pull-request-delivery.md)), as function-style nested literal calls through the shared bridge per [DR-011](011-composable-playbook-execution.md), consumes commit and revision identities only from each child's canonical structured result, and never returns to the session Captain for another routing decision.
- Terminal meaning follows [DR-035](035-truthful-terminal-meaning.md): distinct final states for discussion complete, completion through the final child's success, and an authored child abort, failure, or insufficient terminal result relayed as DEV's own failure outcome; a child failure outside its authored contract parks DEV recoverable with the control-plane error.
- The host surface adopts DEV completely: public `./dev/playbook` and `./dev/registry` subpaths, packaged artifact files, and starter-config enablement binding `analyst` to a new seeded `dev.analyst` player whose adapter and model the seed selects like the rest of the lineup ([DR-053](053-seeding-picks-a-ready-adapter.md), [DR-074](074-seeds-name-the-latest-models.md)).
- `dev.analyst` is a distinct player rather than a reuse of `dev.reviewer`: equal player ids deliberately share conversation continuity, and planning context must not bleed into review conversations.

Recompiling CODE, REVIEW, and DECIDE artifacts to their current authored sources is ordinary maintenance under the existing decisions and needs no decision here.

## Consequences

- The conformance, registry, CLI, and release specs extend their maintained-workflow sets to include DEV.
- Boss reaches the entire development workflow as `/dev`.
  Its registry intent describes delivery as well as the initial planning choice.
- DEV inherits every authority, suspension, resumption, and settlement guarantee without new runtime machinery.
