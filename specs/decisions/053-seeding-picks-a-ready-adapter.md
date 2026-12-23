<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-053: Seeding Picks an Adapter You Have

## Status

Accepted.
Amends [DR-044](044-dev-planning-workflow.md).
Amended by [DR-074](074-seeds-name-the-latest-models.md), [DR-096](096-a-second-adapter-reviews.md), [DR-097](097-readiness-reads-each-agents-token-forms.md), [DR-099](099-seeds-run-at-medium-effort.md), [DR-105](105-runtime-owned-seed-and-delegation.md), [DR-120](120-playbook-installs-the-agent-sdks.md), [DR-127](127-a-subagent-model-is-the-users-choice.md).

## Context

The bundled starter carried a fixed agent lineup, and seeding was a byte copy: nothing about the machine reached it, including the seeded lineup of [DR-044](044-dev-planning-workflow.md).
A starter that names an adapter the user never set up therefore installs cleanly and fails on the first run, at the launcher's readiness gate ([[playbook-cli-12](../packages/playbook-cli.md#playbook-cli-12)]).

Seeding can use present credentials to choose an adapter the user has configured.
Credential presence means any of the agent's documented environment credential forms or its sign-in folder in the home ([DR-097](097-readiness-reads-each-agents-token-forms.md)).
This synchronous selection is independent of Cligent's runtime preflight.
Credential presence establishes neither provider access nor runtime readiness.

## Decision

- Seeding shall choose the seeded agents' adapter from the adapters whose credentials the launcher can already see, using the credential predicate of [[playbook-cli-12](../packages/playbook-cli.md#playbook-cli-12)] for each agent's documented environment credential forms and sign-in folder ([DR-097](097-readiness-reads-each-agents-token-forms.md)).
- Runtime probes, including Cligent runtime preflight, shall take no part in seeding. Credential checks remain shared with the launcher, so file creation stays synchronous and selection is independent of the installed runtimes.
- Where several adapters have present credentials, one fixed documented order decides, highest first, so the same machine seeds the same file twice.
- Where no adapter has present credentials, seeding shall write the documented default lineup and say on stderr that no adapter probed ready and what it wrote, leaving a config the user can edit.
- Each selected adapter seeds the primary model Cligent returns for the effective provider, an empty result leaving the model unset ([DR-105](105-runtime-owned-seed-and-delegation.md)), and no subagent model ([DR-127](127-a-subagent-model-is-the-users-choice.md)); a seeded model remains tunable in place [[playbook-cli-6](../packages/playbook-cli.md#playbook-cli-6)].
- The default seeded effort is `medium` ([DR-099](099-seeds-run-at-medium-effort.md)).
- Where both adapters have present credentials, only `dev.reviewer` seeds on the second adapter, at effort `high`, so a different adapter reviews ([DR-096](096-a-second-adapter-reviews.md), [DR-099](099-seeds-run-at-medium-effort.md)).
- The bundled template stays the one source of the starter's structure, comments, and documented default lineup. Selection rewrites only the seeded agents' settings, so the comments a reader needs survive the seed.
- The selection ships as the public subpath `@sublang/playbook/seed-config`, which the launcher seeds through too, so a host seeding through it selects the same agent settings under the same credentials and home ([DR-096](096-a-second-adapter-reviews.md)).
- Seeding stays one exclusive create. A selected lineup is written in the same single atomic step that a copy was, so two seeding calls in one invocation cannot race or disagree.

## Consequences

- A fresh install on a machine with one configured adapter seeds that adapter.
- A fresh install on a machine with no credentials seeds the documented default and says so.
- The launcher checks installed runtimes separately. Only a provider call can establish whether a credential works.
- Seeding becomes a function of the environment, so every test that asserts a seeded lineup must pin the environment it seeds under. The tests already inject a home directory and an explicit environment, so each case is stateable. A clean continuous-integration runner has no credential for any adapter and therefore exercises the none-ready case by default.
- A host that seeds through the public export selects the same lineup as the launcher. Hosts may still choose their own file paths and transform the text.
