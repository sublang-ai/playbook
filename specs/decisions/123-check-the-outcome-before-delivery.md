<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-123: Check the outcome before delivery

## Status

Accepted (2026-12-14), revised (2026-12-25).
Amends [DR-040](040-outcome-authority-effect-reconciliation.md), [DR-063](063-failures-explain-themselves.md), [DR-089](089-judge-replies-take-the-machines-shapes.md), [DR-090](090-every-role-hears-the-boss.md), [DR-091](091-an-unrevealed-shape-is-the-machines-to-judge.md), [DR-112](112-the-captain-troubleshoots-a-stopped-run.md), [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md).
Amended by [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

The opening step accepts numeric pull request identifiers, but a construction-time sample cannot establish every value a live guard will admit.
An otherwise valid judge reply could still reach the machine's fallback after the work stood.
Boss then saw a generic error with no useful account of what remained.

## Decision

- For an outcome marked in a player completion arm's declared actions, check the complete result against the invocation's guards before acceptance or delivery.
  Where a reply is judged, live or again when saved, selecting no arm for that outcome is a validation error within the existing single judge correction.
  A corrected reading may say that no outcome fits.
  A second invalid candidate is a judge failure.
- The same guard decides admission on replay of an undelivered result.
  A refusal leaves the result parked as a judge failure, without a corrective call.
  Returning to an existing checkpoint delivers no new outcome.
- Guard selection proves no acceptance: the executed transition's marker does.
  Neither the player nor its external work is repeated to correct a judge reply.
- When the innermost cause of a stop is `no-outcome` or `judge-failed`, tell Boss what stands, what could not be established and what to do next, including when the closing model is unavailable.
  A fixed explanation precedes the prose, separate from the marks of [DR-090](090-every-role-hears-the-boss.md).
  Use the recorded cause, delivery evidence and available controls, leaving judgments about missing input to the reading and closing reply.
  Distinguish the player's report from the run's proof both immediately and in a later diagnosis.
  A refused candidate alone cannot establish a defect in the playbook.
  Keep delivery first and recommend closing eligible delivered work under [DR-117](117-close-a-delivered-run.md).

## Consequences

The runtime needs no workflow vocabulary to check a result or explain a stop.
An outcome with no marked arm keeps its existing routing.
A real guard fault remains a runtime fault.
The shell's fixed explanation stays in English even when it precedes a model reply in Boss's language.
