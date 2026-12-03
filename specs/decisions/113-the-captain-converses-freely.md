<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-113: The Captain Converses Freely

## Status

Proposed (2026-12-02).
Amends [DR-013](013-routing-only-captain-control.md), [DR-063](063-failures-explain-themselves.md), [DR-077](077-portable-assets-and-inspection.md).

## Context

- A newcomer often opens by talking: a greeting, a question about what this is or what it can do, an idea that is not yet a task.
- The Captain's prompt begins by asking it to chat naturally and then reads every turn as a routing attempt:
  - it decides from the labeled blocks and the conversation only;
  - where the evidence selects no route, it asks the smallest question whose answer selects one ([DR-013](013-routing-only-captain-control.md));
  - it keeps every reply to 60 words, gives the answer or the question first, and omits routine status.
- Talk is therefore answered as a failed routing attempt: tersely, with a pointer to a command or a routing question.
- The brevity and facts-only rules were written for reports of work and are applied to conversation as well.
- The shell refuses any reply that holds one of a fixed list of words, `undeclared` among them, so a reply explaining a compiler's "undeclared identifier" is refused whatever the prompt says.
- [DR-013](013-routing-only-captain-control.md) made the Captain a router because it had investigated and finished a task itself.
  The harm was unreviewed work, not talk.
- A conversational turn costs one Captain call today.
- Considered and declined:
  - a separate chat agent or a mode Boss switches: two voices and a split memory, and Boss must know which one he is addressing;
  - tools on the conversational call so the Captain can read the project: the session conversation would carry the transcripts into every later turn, three adapters cannot enforce a tool list, so a restriction to reading would rest there on a permission policy alone, which one of them does not accept, and an inspecting worker already exists;
  - a second call to write the conversational reply: it doubles the cost of the most common turn;
  - lifting the reply bounds everywhere: a report of work must stay short and exact.

## Decision

1. **Conversation is a use of the session in its own right.**
   - A Boss turn that asks for no work on the project is answered as the Captain's underlying agent would answer it in plain chat: a greeting, small talk, what the Captain and the enabled playbooks can do, general knowledge, an explanation, brainstorming, weighing a plan, a draft or an example written in the reply.
   - The Captain does not turn such a turn toward a playbook, and it asks a question only when it needs the answer to reply.
2. **Talk changes nothing.**
   - In conversation the Captain uses no tools and changes no file and no outside system, under the control posture of item 6.
   - Work on the project — changing it, reviewing a change, recording a decision, inspecting what it holds — stays with the playbooks and their players.
   - The Captain never ends a request for work by doing that work itself; [DR-013](013-routing-only-captain-control.md) stands for work.
3. **Talk becomes work when Boss asks for the work.**
   - When a conversation arrives at work, the Captain says which playbook fits and starts it once Boss has asked for that work, handing over the complete agreed request ([DR-029](029-session-scoped-conversational-captain.md)).
   - Boss's stated wish is the authorization: the Captain requires no command and starts nothing on a passing remark.
   - Where it is unclear whether Boss wants talk or work, the Captain answers what it can and asks.
   - While a run is engaged, other work would replace it: the Captain starts none without Boss's explicit request to replace that run [[captain-playbook-4](../packages/captain-playbook.md#captain-playbook-4)].
4. **What the Captain has not seen, a worker finds.**
   - The Captain answers about the project only from what the session established: the conversation, the reported outcomes, and the engaged run's digest, its outline included ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)).
   - A question about a run — what it did, why it stopped or ended — is answered from those; where they do not answer it, or where Boss asks to look again, the Captain selects the investigation of [DR-112](112-the-captain-troubleshoots-a-stopped-run.md) where one is advertised for that run, and otherwise says what the session recorded and that it cannot look further.
     It never starts an inspection for such a question.
   - A question whose answer lies in the project's content is answered from what the session established where that answers it, and never from a guess.
     Only where it does not, or where Boss asks to look again, is it inspection:

     | State | The Captain |
     | --- | --- |
     | No run engaged, an enabled playbook serves the question | Starts that playbook on the question without a preliminary exchange |
     | A run engaged, an enabled playbook serves the question, a switch to it is admitted, and Boss explicitly asks to replace the run with the inspection | Switches to that playbook on the question, as the shell's contract already does |
     | A run engaged, an enabled playbook serves the question, and no such request or no switch admitted | Starts no inspection: without that request it would end a run Boss has not asked to end, and without an admitted switch the shell refuses one; says that the answer needs an inspection, which can start once no run is engaged or, where a switch is admitted, on Boss's word to replace the run |
     | No enabled playbook serves the question | Says that it cannot look |

5. **Two kinds of reply keep two sets of rules.**

   | Reply | Rule |
   | --- | --- |
   | Conversation | As long as the question deserves, in Markdown, with no word limit |
   | Report of work | Brief and exact as today: the facts as reported, the pending questions relayed as today |
   | Report of work whose product is an answer for Boss: a worker's answer, or a diagnosis ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)) | That answer as the supplied evidence holds it, attributed, not a summary of it; where that evidence is an excerpt, the reply says that it is one |

   - No reply claims work that was not done, and a reply that rests on something the Captain has not seen says so.
   - The evidence supplied to a report keeps its bounds ([DR-077](077-portable-assets-and-inspection.md)); the Captain relays what it was given and never completes an excerpt from memory.
   - Outside evidence it quotes, as below, no reply exposes an internal identifier or control data: reply validation keeps refusing a reply that carries a control object — a controller decision, other than the `respond` envelope it already reads as prose, or a judge reply — and the identifiers it refuses today — live session identifiers, live state identifiers, and the action and question identifiers supplied for selection.
   - Reply validation drops its fixed word list, event and field names included: no reply is refused for a word, a phrase, or a JSON example that is neither of those objects.
   - The same forms inside evidence for relay — a pending question, a worker's answer or a diagnosis the shell supplied in the session ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)) — are evidence, not control data: where a reply reproduces such text as a quote, nothing inside that quote is refused, neither a control object nor an identifier.
     The shell admits a quote only where its text stands in the pending question, in the worker's answer it supplied, or in a quote of a diagnosis it supplied.
     A diagnosis's own quotes are admitted, when it is produced, only from the entries of its run's record that [DR-112](112-the-captain-troubleshoots-a-stopped-run.md) lets a diagnosis quote: a text is not admitted for standing somewhere in a record, and of hidden controller or judge traffic only the judge reply behind the judge's failure that stopped the step is such an entry.
   - Wherever a pending question is quoted to Boss, in a normal reply or in the shell's fallback, the quote is its own words; the Captain's explanation of it stays as [DR-070](070-captain-relays-player-questions.md) decides, and the runtime keeps the original and delivers Boss's answer to it unchanged.
   - The shell's own statements keep their rules and the fixed word list that reply validation drops for the Captain's replies: what the shell says itself is weighed as [DR-063](063-failures-explain-themselves.md) decides, so a recorded reason or an action label that holds one of those words stays in its code span or reads neutrally.
     The failure text of a session-Captain control call names no internal control vocabulary ([DR-025](025-resilient-captain-control-adjudication.md)).
6. **A conversational turn stays one control call.**
   - It is the existing decision call on the session conversation, under the control posture that already governs Captain calls ([DR-013](013-routing-only-captain-control.md), [DR-093](093-captain-control-turns-native-skills-off.md)).
   - Configured skills, the managed browser, and configured MCP servers are off on every adapter.
   - Tools are off as far as the Captain's adapter can enforce it, and otherwise by the authored restriction alone ([DR-013](013-routing-only-captain-control.md)).
   - The runtime's own skill discovery is off where the adapter can turn it off, and otherwise stays ([DR-093](093-captain-control-turns-native-skills-off.md)).
   - No classifier decides between talk and work before the Captain reads the exact Boss text.
   - Conversation leaves an engaged run, its parked state, and its pending questions untouched.
7. **What changes in the records amended.**

   | Record | Change |
   | --- | --- |
   | [DR-013](013-routing-only-captain-control.md) | A turn that asks for no work is answered rather than routed, and a question to Boss is asked only where the reply needs its answer; routing stands for work |
   | [DR-063](063-failures-explain-themselves.md) | The shell's own statements are weighed with the fixed word list, which the validation of the Captain's replies no longer holds |
   | [DR-077](077-portable-assets-and-inspection.md) | A report whose product is an answer relays the accepted worker report as supplied instead of summarizing it |

## Consequences

- A newcomer can talk before naming a task, and the Captain reads less like a command router.
- The closed action set, the control posture, the SLC controller domain, and Cligent are unchanged.
- The change reaches beyond the Captain's prompts, which are recompiled: the reply rules in the spec items, the shell's reply validation and the correction it sends, and the guidance the shell gives the closing call about worker reports.
- The Captain may talk where routing was wanted, or route where talk was wanted; the suite gains conversational openers against real providers beside its task-shaped first turns.
- Long replies spend output tokens on the session conversation.
- A question about the project that the session cannot answer still costs a worker's run, started while no run is engaged or on Boss's explicit request to replace the engaged one; the reply carries that worker's answer as far as the bounded evidence holds it, and says where it is an excerpt.
- An inspection is a run: one that ends short of success becomes the run an investigation reaches ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)), in place of an earlier one.
- Boss still cannot talk to the Captain while a turn is running: hosts accept Boss messages only between turns ([DR-070](070-captain-relays-player-questions.md)), and this record does not change that.
- An embedding host changes no contract; copy that presents the Captain as a task-only router may be revisited there.
