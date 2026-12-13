<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-120: Playbook Installs the Agent SDKs

## Status

Accepted (2026-12-12).
Amends [DR-027](027-runtime-compatibility-from-cligent.md), [DR-053](053-seeding-picks-a-ready-adapter.md), [DR-093](093-captain-control-turns-native-skills-off.md), [DR-099](099-seeds-run-at-medium-effort.md), [DR-105](105-runtime-owned-seed-and-delegation.md), [DR-110](110-managed-artifact-environments.md).

## Context

A fresh global installation of `playbook` must supply both default agent stacks, even at the cost of a larger download for single-provider users.
Cligent 0.41.0 declares its SDKs as optional peers and resolves them from the installation running the adapter [[1]].
A separate global SDK can be unreachable from that copy of Cligent.

## Decision

Require `@sublang/cligent` at `^0.41.0` and declare `@anthropic-ai/claude-agent-sdk` and `@openai/codex-sdk` alongside it in Playbook's ordinary `dependencies` at `*` [[release-12](../packages/release.md#release-12)].
An optional dependency can be omitted from a successful install.
A peer leaves delivery to the consumer or its package manager and does not identify Playbook as the host responsible for repair.
Ordinary dependencies make both SDKs part of Playbook's install contract, replacing the delivery rule in [DR-110](110-managed-artifact-environments.md).
The wildcard leaves compatibility floors with Cligent, replacing the separate development floors in [DR-099](099-seeds-run-at-medium-effort.md) and [DR-105](105-runtime-owned-seed-and-delegation.md).

Cligent maintains Claude Code, Codex and OpenCode [[2]].
OpenCode users supply its SDK and, for managed servers, its CLI.
Use Cligent's config validation without aliases or migration for retired adapters.
Keep [DR-093](093-captain-control-turns-native-skills-off.md)'s capability check for native skill isolation and drop its adapter-specific exception.

Keep [DR-053](053-seeding-picks-a-ready-adapter.md)'s synchronous credential selection independent of runtime availability.
For the launch gate of [DR-027](027-runtime-compatibility-from-cligent.md), use the running Cligent's per-runtime verdicts and installation-specific guidance [[3]].
Only the host knows the running Playbook package and the invocation to repeat after repair [[playbook-cli-40](../packages/playbook-cli.md#playbook-cli-40)].
Because changing the package set can give `npm exec` a different dependency tree, the re-run copies Cligent's `repair.spec` for every required peer SDK Playbook does not supply, even one available in the original tree.
Playbook supplies that context without guessing an SDK installation command.

## Consequences

- The repository lock pins development and CI versions. A fresh registry install can select newer usable SDKs that Cligent reports as `untested` [[1]].
- Users of a retired adapter must select a maintained adapter and start a new session.
  A stored session whose Captain or player projection names a retired adapter fails validation, blocking bare `--continue` from every working directory using that store [[playbook-cli-23](../packages/playbook-cli.md#playbook-cli-23)].
  The invalid record also leaves predecessor order unproved, so fresh sessions start without adopting prior work [[playbook-cli-53](../packages/playbook-cli.md#playbook-cli-53)].
  Archive or remove each invalid record from the store to restore normal discovery.
- Cligent requests foreground Claude subagents when delegation is available. In the seeded `auto` mode this also disables background commands for that query [[4]]. Players still wait for and verify the work they start [[call-continuation-18](../packages/call-continuation.md#call-continuation-18)].

## References

[1]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/055-separately-installed-agent-sdks.md "Cligent DR-055 — Separately Installed Agent SDKs"
[2]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/053-maintained-adapter-set.md "Cligent DR-053 — Maintained Adapter Set"
[3]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/packages/engine.md#engine-26 "Cligent engine-26 — Runtime readiness"
[4]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/057-foreground-claude-subagents.md "Cligent DR-057 — Foreground Claude Subagents"
