<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-066: A Playbook States Its Own Output

## Status

Accepted (2026-09-24); revised (2026-12-25).
Amended by [DR-082](082-retain-input-owned-boss-replies.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

A caller reads a called playbook's output by property name, so both must use the same names.
Two compiles once chose names of their own for returns that a Source described only in prose, and broke the callers.
A catalog of the reference playbooks' interfaces beside the compiler definitions then held both sides to one spelling.
It was one more copy of what each Source can say itself, it put one repository's playbooks and their Git words into the input of every compile, and one changed interface re-pinned them all.
The same compiles also declared properties that nothing read, for an adjudicator to extract.

## Decision

- A playbook's own Source states what it returns: every variant, by exact property names and discriminator values.
- A caller's Source states what it reads from a called playbook, by those names.
  The compiled caller reads nothing else of the output, and a name it needs and lacks is a question to the Source's author, never a name the compiler invents.
- No compile reads a catalog of interfaces, and the compiler definitions know no playbook by name.
- A result declares an output property only where some consumer requires it.
  A detail the acting agent reports only within its final text travels in the result's verbatim final-text property.

## Consequences

- An interface is changed in the Source that owns it and in the Sources that read it, and only those are compiled again.
- A disagreement between a playbook and its caller is not refused at compile time.
  The suites that run DEV with every real playbook below it find it [[playbook-40](../packages/playbook.md#playbook-40)], and an output the caller's conditions do not accept takes its failure path.
- An adjudicator is never asked to extract a value nothing reads.
