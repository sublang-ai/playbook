<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-027: Runtime Compatibility from Cligent

## Status

Accepted.
Amended by [DR-103](103-independent-ultracode-tuning.md), [DR-120](120-playbook-installs-the-agent-sdks.md).

## Context

Cligent owns the adapters, their loaders, and their runtime compatibility policy [[1]].
A second set of version ranges in Playbook can drift from the versions the adapters actually admit.
A resolution check can miss an installed SDK or overlook a missing native executable.
A boolean probe loses the difference between an absent runtime and one below the supported floor.

## Decision

### 1. Delivery

Playbook supplies its default SDKs under [DR-120](120-playbook-installs-the-agent-sdks.md).
Cligent owns runtime identity, supported floors and tested versions.

### 2. A readiness gate before work

Both front ends use the running Cligent's verdicts for the configured adapters before work starts [[playbook-cli-39](../packages/playbook-cli.md#playbook-cli-39)].
Credential presence is an independent check [[playbook-cli-12](../packages/playbook-cli.md#playbook-cli-12)].

### 3. Remedies

Cligent determines the remedy for the actual installation.
Playbook reports the affected runtimes and their guidance with the launch context specified by [DR-120](120-playbook-installs-the-agent-sdks.md).

### 4. Agent-setting capability

Playbook validates every present `fastMode` boolean through Cligent's public capability contract before registry preparation, import, readiness or host work, without maintaining its own adapter support list.
The same rule governs independent Ultracode ([DR-103](103-independent-ultracode-tuning.md)).

## Consequences

Cligent can change floors, repairs and supported settings without requiring Playbook to mirror them.
A blocked launch identifies each runtime at fault, including its installed and required versions where available.

## References

[1]: https://github.com/sublang-ai/cligent/blob/v0.41.0/specs/decisions/013-cligent-owned-runtime-compatibility.md "Cligent DR-013 — Runtime compatibility ownership"
