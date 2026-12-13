<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-121: Repository Entry Claims

## Status

Accepted (2026-12-13).

## Context

The CLI and embedding hosts share one entry namespace per OS account [[playbook-cli-112](../packages/playbook-cli.md#playbook-cli-112)].
Looking up every scope's owner to discover its coverage let two empty directories block entry across the account and cause 36 test failures.
The cause of the missing files is unconfirmed.

An entry can wait indefinitely for worktree ownership after closing its scope record, without refreshing it.
On macOS, routine cleanup can remove temporary files after three days without access, even while the owner lives [[1]].
An owner check just before publication cannot by itself prevent a cleanup between that check and publication.

## Decision

Give each scope a place in the namespace that identifies its physical path independently of its owner record [[playbook-cli-116](../packages/playbook-cli.md#playbook-cli-116)].
An unreadable owner proves neither disjointness nor death.
Ignore disjoint scopes, fail closed on damaged overlapping scopes and require the holder to prove ownership before publishing Git changes.

Keep the short admission lock that serializes scope selection and publication.
Give each acquisition a distinct generation so retirement can act atomically on the observed generation alone [[playbook-cli-117](../packages/playbook-cli.md#playbook-cli-117)].
A reclaimer can pause after its last token check, so checking again before moving a reusable active path would still let it move a successor.
Scope paths already distinguish owners by token.
Both kinds of entry claim can therefore retire without permanent guards.
The released worktree protocol still needs those guards at its reusable active path [[playbook-cli-59](../packages/playbook-cli.md#playbook-cli-59)].

Use the private macOS account cache directory, which avoids routine temporary-file cleanup [[1]] and preserves the shared location without a passwd home.
Keep the existing parent locations on other systems.

## Consequences

Stop all hosts using the unreleased entry layout before switching the account to the new layout.
An empty legacy scope has no recoverable coverage, and hosts using separate layouts cannot exclude each other.
Leave the old store untouched.
Entry history no longer consumes one directory per retirement.
Damage to the shared admission state still requires repair before entry can proceed.

## References

[1]: https://github.com/apple-oss-distributions/Libc/blob/main/gen/confstr.3 "Apple confstr(3), Darwin user temporary and cache directories"
