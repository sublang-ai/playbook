<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-090: Every Role Hears the Boss

## Status

Accepted (2026-10-12), revised (2026-12-25).
Amends [DR-005](005-boss-reply-suspension-path.md), [DR-063](063-failures-explain-themselves.md).
Amended by [DR-114](114-a-call-continues-until-its-step-has-an-outcome.md), [DR-123](123-check-the-outcome-before-delivery.md), [DR-128](128-git-belongs-to-the-playbooks-that-need-it.md).

## Context

A walk of ten teams through the 17.8.1 build (2026-10-12) found gaps in what a player and Boss are told:

- A reviewing role never saw the Boss's answers.
  One team's Lead said "第一轮我手上只有分析师自己的说法，没看到产品经理的答复"; another's said "That answer's text isn't in my input".
  A reply reached only the asking role's continuation, and a later role only where the Source asked to retain it; neither team's Source did, and each lost a review round.
- In a Chinese run the continuation reached the player as English sentences: "Continue the same task using Boss’s reply below.", "Your previous question:", "Boss reply:".
- A player's commit trailer named its model "GPT-6 (coder)" for `gpt-6.1-sol` in an analyst's step: nothing told the player its role or its model.
- A Chinese team's failed run ended its Chinese closing reply with the shell's fixed English lines: "Failure: The acting player returned an unrecognized or incomplete result.", "Controls:", "- Stop /sprint-plan (ready)".

This record changes [DR-005](005-boss-reply-suspension-path.md) §2's resumed-call blocks to carry language-neutral markers and every later call of the run to carry the run's exchanges, and the failure and control lines of [DR-063](063-failures-explain-themselves.md) §4 to begin with marks.
Source-required retention under [[compiler-source-state-2](../packages/compiler-source-state.md#compiler-source-state-2)] stands as the stronger guarantee.

Considered and declined:

- Leaving Boss context to Source authors: two of ten Sources did not ask, and a reviewer cannot ask for what it was never told.
- Relaying only the latest exchange: a second review round needs the first round's answer.
- Translating the labels into the run's language: the runtime does not know that language, and markers need none.

## Decision

1. **Every player call hears the run's Boss exchanges.**
   - A run begins when the runtime sends the artifact's deterministic or classified initial entry event or restarts a finished machine. A classified entry from failure resets the exchanges; a reply, a global interrupt alone, or a refused event does not.
   - Each Boss reply the machine receives for a pending question appends one exchange: the question as asked and the reply verbatim.
   - Boss's words that the Captain routes to an open call that asked nothing append one exchange with no question before it ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)).
   - A later exchange of a call may carry, after the exchanges, a follow-up under the Captain's own mark ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)).
   - Every player call after the run's first exchange carries every exchange so far, in order, after its role line and before its body, whatever its role and whatever its Source retains.
   - The asking role's continuation keeps its own question and reply blocks and reads that exchange there, not twice.
   - The exchanges travel in the runtime snapshot, so a restored or adopted run keeps them; a snapshot without them heard none.
   - They are runtime context, not Source history: Source-required retention keeps its own relevance, format and lifecycle.
2. **Markers, not sentences.**
   A line `? ⟶` precedes each question and a line `Boss ⟶` each reply, in the exchange block and the continuation blocks alike, with no other framing words.
   A Chinese or an English player reads them as structure, not as a foreign instruction.
3. **The prompt names the role and, when known, the running model.**
   Every player prompt opens with `Role: <role>` for the machine's local role, followed by ` · Model: <model>` only when the model is known before the call.
   Keep an explicit model name.
   For `default`, a reset (`false`) or no effective pin, use Cligent's model catalog for the player's adapter and working directory, resolving the selected alias to its reported model.
   The defaults for seeding a configuration do not establish a call's model, and the call's own initialization report comes too late for its prompt.
   A fresh default cannot establish a retained Claude session's model ([DR-105](105-runtime-owned-seed-and-delegation.md)).
   Without a known model, including without bindings, give the role alone and credit the contributor by role alone where Git attribution is required.
   A setting, adapter or placeholder never counts as a model.
   These names affect only prompt composition, leaving call settings and session continuity unchanged.
4. **The prompt asks for a finished step.**
   The first block of every player prompt then tells the player to finish the step and report its result in this reply, and to wait for and verify any work it starts ([DR-114](114-a-call-continues-until-its-step-has-an-outcome.md)).
5. **The shell's own lines begin with a mark.**
   They remain separate from the stop explanation of [DR-123](123-check-the-outcome-before-delivery.md), each on one line whose mark reads as structure in any language, while the model's closing reply explains them in the Boss's language from the settlement facts:
   - the failure line reads `✕ <code>` and the identities its cause carries — role, nested playbook — joined by ` · `, then `: ` and why it failed in the words of [DR-063](063-failures-explain-themselves.md) §4, withheld where any statement of the shell withholds them;
   - each control reads `▸ <label>`.

## Consequences

- Every player prompt begins with the role line, and calls after a Boss reply grow by the run's exchanges.
- Compiled artifacts need no recompilation: their composers call the shared continuation helper, and the runtime adds the role line and the exchanges around their result.
- A Playbook release before this one rejects a runtime snapshot carrying `bossExchanges`; hosts sharing a session store upgrade together.
- Source-owned retention, such as DEV's discussion history, keeps its own words; only the runtime's framing changes.
- A compiled artifact's composer keeps the labelled continuation slc's prompt-contract verifier pins; the runtime hands a composer no question and reply and marks them itself, so the verifier of an installed slc keeps passing.
- A nested playbook runs its own run: the parent's exchanges reach it only through the text the parent hands off.
- The Boss reads why a run stopped on every report of it, whatever the closing model leaves out; where that model says it too, it is said twice.
- The failure line gives a reason in English or as it was recorded, whatever the run's language, and a shell-composed fallback reply lists the facts in English.
- Still English after this decision: the resumption reports, the fallback and give-up replies, the shell's own `Stop <command>` label and the runtime's action labels such as `Retry: …`.
