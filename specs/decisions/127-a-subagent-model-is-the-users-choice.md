<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-127: A subagent model is the user's choice

## Status

Accepted (2026-12-23).
Amends [DR-053](053-seeding-picks-a-ready-adapter.md), [DR-075](075-subagent-model-is-tuning.md), [DR-076](076-subagents-delegate-by-default.md), [DR-105](105-runtime-owned-seed-and-delegation.md).

## Context

Playbook supplied a subagent model in two places where the user had chosen none.
The seed copied the child model that Cligent's `defaultAgentModels` returned beside the primary model, so a fresh config pinned a subagent model on every agent.
The launcher resolved an unset `subagentModel` on a Claude agent to `inherit`, so every working call of that agent carried Cligent's delegation directive, a forced subagent model and registered subagent definitions.

Four faults followed.

- A pinned child is a choice the user never made, yet the directive tells the agent "Your caller identifies this subagent model as cheaper per token than yours" [[1]].
- A version pin goes stale at every model release.
- The implicit `inherit` forced every Claude subagent onto the main model and removed a subagent model the user had set natively, while an unset Codex agent received nothing, so the two adapters that serve a subagent model differed for no recorded reason.
- A Claude agent whose user had chosen nothing still received the directive on every working call.

On 2026-12-23 the owner decided that the delegation directive goes to an agent with the subagent model its user chose, never a pinned one, and that nothing is sent when the user chose nothing, on every adapter.

## Decision

- **No host supplies a subagent model the user did not choose.**
  The seed names a primary model and no `subagentModel` or `subagentEffort` on any agent [[playbook-cli-11](../packages/playbook-cli.md#playbook-cli-11)].
  Playbook reads the primary model alone from Cligent's `defaultAgentModels`, so the rule holds on a Cligent release that still returns a child model and on one that returns none.
  The release-capability guard requires the primary model and accepts a result with or without a child model [[release-28](../packages/release.md#release-28)].
- **With no choice, nothing is sent.**
  Where neither a subagent model nor a subagent effort is set for a call, the launcher resolves no subagent model on any adapter [[playbook-cli-8](../packages/playbook-cli.md#playbook-cli-8)].
  Cligent then adds no delegation directive, forces no model and registers no subagent definitions, and the runtime delegates by its own defaults.
- **A choice is delivered unchanged.**
  A named model, or `inherit` for the agent's own model, reaches Cligent as written, with the directive.
- **A subagent effort alone is a delegation choice.**
  Cligent refuses an effort without a subagent model.
  Where a subagent effort is set and no subagent model is, the launcher resolves `inherit` on every adapter the installed Cligent serves a subagent model for.
  On any other adapter the effort is passed alone and Cligent refuses it.
- **`false` stays an explicit Off.**
  It selects the runtime's own order with no directive.
  It equals omission only where no other tier supplies a value and no subagent effort is set.
  On a role binding it clears the player's value, and in a `--with` overlay it clears the base config's value.
  Beside a subagent effort it is still refused, because it leaves the effort without a model.
- **Existing configs are never rewritten.**
  A `subagentModel` already written stays, including a pin an earlier release seeded, because the file does not tell a seeded pin from a choice.
- The tuning surfaces, the projections, the tool-free Captain calls that omit both fields, the primary-model defaults and the Cligent floor are unchanged.

## Consequences

- An agent whose user chose nothing no longer receives delegation guidance, on any adapter.
- A fresh config no longer delegates to a cheaper model until the user names one.
- On Claude the subagent definitions go with the setting.
  The subagents of an untuned Claude agent follow the runtime's own model order and run at the agent's own effort again unless their own definition sets one, the case [DR-076](076-subagents-delegate-by-default.md) closed, until the user sets a subagent model or a subagent effort.
- A Claude agent of an existing config that sets neither a subagent model nor a subagent effort stops receiving the directive on upgrade.
  `subagentModel: inherit` restores the earlier behavior, and the changelog says so.
- A config seeded by an earlier release keeps its pinned subagent models and their directive until the user removes those lines.
- Hosts that share a config with an older Playbook differ on Claude agents that set neither field until both upgrade.
- An ordinary reopen applies the current config under this rule, and an uncertain retry keeps the settings its attempt recorded.

## References

[1]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/packages/adapters/claude-code.md#claude-code-61 "Cligent claude-code-61: the delegation directive"
