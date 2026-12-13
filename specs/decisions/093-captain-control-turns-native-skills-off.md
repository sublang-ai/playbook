<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-093: Captain Control Turns Native Skills Off

## Status

Accepted (2026-10-20).
Amended by [DR-105](105-runtime-owned-seed-and-delegation.md), [DR-120](120-playbook-installs-the-agent-sdks.md).

## Context

[DR-092](092-skills-follow-working-agents.md) gives routing, Judge and reporting calls an empty skill list, but each runtime still discovers skills by itself in its project and user skill folders and offers them to every run [[1]].
Environment managers now install persistent skills into exactly those folders [[2]].
Such a skill reaches a Captain's routing decision or a Judge's adjudication as instructions no Boss gave, and where tool isolation is prompt-only ([DR-013](013-routing-only-captain-control.md)) the Captain can even invoke it.

Cligent's per-run `nativeSkills: false` setting suppresses native skill discovery to the extent each adapter permits [[1]].
Tmux-play carries it in complete call settings and validates its boolean value before the prompt record [[3]].
Claude Code, Codex and managed OpenCode support disabling native discovery, with run-specific refusals where an adapter cannot honor the switch [[4]].
A resumed conversation keeps the skill listings and bodies already in its history [[1]].

## Decision

- Every decision, Judge and reporting call, and every forwarded sub-runtime Captain call requesting an empty allowlist, carries `nativeSkills: false` where `getNativeSkillSupport` reports `disableSupported` for the session Captain's adapter.
- Where support does not set `disableSupported` or is unavailable, those calls omit `nativeSkills`, and the Captain keeps its runtime's own skill discovery.
- Working-player and bounded recovery-preparation calls omit it: they are working actors, which DR-092 already gives their configured skills.
- The same tool-free calls also omit child model and effort, so delegation settings never reach them ([DR-105](105-runtime-owned-seed-and-delegation.md)).
- The durable session-Captain conversation keeps resuming ([[playbook-captain-31](../packages/playbook-captain.md#playbook-captain-31)]); Judge and sub-runtime control calls already start fresh.
- The switch is fixed host behavior: no configuration field, durable execution field or structural-projection member, so ordinary reopening applies it at once.

## Consequences

- On adapters whose published support sets `disableSupported`, the switch suppresses native skills as far as each runtime's levers reach, with the documented retained sources and policy limits [[4]].
- A durable Captain conversation pinned before adoption keeps the listings its history already holds for as long as it stays pinned; only a reseed ([[playbook-captain-35](../packages/playbook-captain.md#playbook-captain-35)]) clears them, and its new turns add none.
- On Claude Code the switch also drops, for control calls, any plugin placed in a project or user skill folder with its agents, hooks, MCP servers and commands; Codex lists every disabled skill path in its process arguments [[4]].
- A control call Cligent rejects under the switch fails like any other provider failure, including Codex with an unreadable native skill root or too many disabled paths for its process arguments, and OpenCode in external server mode [[4]].

## References

[1]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/037-per-run-native-skill-switch.md "Cligent DR-037: Per-Run Native Skill Switch"
[2]: https://github.com/sublang-ai/spex/blob/main/specs/decisions/124-skills-reach-every-agent.md "Spex DR-124: Skills Reach Every Agent"
[3]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/038-native-skills-in-tmux-play-call-settings.md "Cligent DR-038: Native Skills in tmux-play Call Settings"
[4]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/packages/skills.md#skills-11 "Cligent skills-11: native-skill support per adapter"
