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

Both entry modes wait for overlapping setup so an `existing-work` caller cannot mistake an initialization in progress for a missing repository or commit [[playbook-cli-112](../packages/playbook-cli.md#playbook-cli-112)].
Give each scope a place in the namespace that identifies its physical path independently of its owner record [[playbook-cli-116](../packages/playbook-cli.md#playbook-cli-116)].
An unreadable owner proves neither disjointness nor death.
Ignore disjoint scopes, apply the malformed-claim refusal of [[playbook-cli-59](../packages/playbook-cli.md#playbook-cli-59)] to damaged overlapping scopes and require the holder to prove ownership before publishing Git changes.

Keep the short admission lock that serializes scope selection and changes [[playbook-cli-117](../packages/playbook-cli.md#playbook-cli-117)].
Initialize an absent state atomically, including after idle cleanup, so a delayed initializer cannot create a second lock.
Keep held ownership identifiable even if cleanup removes every file inside the admission directory.
Bind retirement to the observed generation and fresh owner token even across reinitialization.
A reclaimer can pause after its last token check, so checking again before moving a reusable active path would still let it move a successor.
Atomically detach each token-specific scope before deleting its contents so an interrupted retirement cannot leave an ownerless claim.
If damaged admission prevents a failed publisher from regaining the lock, it can still withdraw its own verified scope because no successor can use that token and the publisher has not begun Git work.
Leave branch pruning and disposal to the next admission in that case.
Both kinds of entry claim can therefore retire without permanent guards.
The released worktree protocol still needs those guards at its reusable active path [[playbook-cli-59](../packages/playbook-cli.md#playbook-cli-59)].

Use the macOS account cache, which avoids routine temporary-file cleanup [[1]], and the Windows profile's local application data directory outside `Temp`.
Other Unix hosts use the private per-user runtime directory when present and a private directory under `/tmp` otherwise.
Neither location requires a passwd home.

## Consequences

Stop all hosts using the unreleased entry layout before switching the account to the new layout.
An empty legacy scope has no recoverable coverage, and hosts using separate layouts cannot exclude each other.
Leave the old store untouched.
Detached scopes no longer claim a path.
Retry failed deletions without blocking entry or retirement, retaining only debris that cleanup has yet to remove.
Missing idle admission state recovers automatically.
Contradictory or malformed admission state requires repair.
If cleanup removes an active scope's owner record, the holder fails its next ownership check and overlapping entries fail until the scope is repaired.
Exclusion requires hosts to see the same parent throughout entry, including the same availability of the Unix runtime directory.
If a cleaner erases the entire live claim, the namespace can no longer guarantee exclusion.

## References

[1]: https://github.com/apple-oss-distributions/Libc/blob/main/gen/confstr.3 "Apple confstr(3), Darwin user temporary and cache directories"
