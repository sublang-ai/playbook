<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# DR-113: The Captain Converses Freely

## Status

Proposed (2026-12-02).
Amends [DR-013](013-routing-only-captain-control.md), [DR-029](029-session-scoped-conversational-captain.md).

## Context

- A newcomer often opens by talking: a greeting, a question about what this is or what it can do, an idea that is not yet a task.
- The Captain's prompt begins by asking it to chat naturally and then reads every turn as a routing attempt:
  - it decides from the labeled blocks and the conversation only;
  - where the evidence selects no route, it asks the smallest question whose answer selects one ([DR-013](013-routing-only-captain-control.md));
  - it keeps every reply to 60 words, gives the answer or the question first, and omits routine status.
- Talk is therefore answered as a failed routing attempt: tersely, with a pointer to a command or a routing question.
- The brevity and facts-only rules were written for reports of work and are applied to conversation as well.
- [DR-013](013-routing-only-captain-control.md) made the Captain a router because it had investigated and finished a task itself.
  The harm was unreviewed work, not talk.
- A conversational turn costs one Captain call today.
- Considered and declined:
  - a separate chat agent or a mode Boss switches: two voices and a split memory, and Boss must know which one he is addressing;
  - tools on the conversational call so the Captain can read the project: the session conversation would carry the transcripts into every later turn, three adapters cannot enforce a restriction so read access would be write access there, and an inspecting worker already exists;
  - a second call to write the conversational reply: it doubles the cost of the most common turn;
  - lifting the reply bounds everywhere: a report of work must stay short and exact.

## Decision

1. **Conversation is a use of the session in its own right.**
   - A Boss turn that asks for no work on the project is answered as the Captain's underlying agent would answer it in plain chat: a greeting, small talk, what the Captain and the enabled playbooks can do, general knowledge, an explanation, brainstorming, weighing a plan, a draft or an example written in the reply.
   - The Captain does not turn such a turn toward a playbook, and it asks a question only when it needs the answer to reply.
2. **Talk changes nothing.**
   - In conversation the Captain uses no tools and changes no file and no outside system.
   - Work on the project — changing it, reviewing a change, recording a decision, inspecting what it holds — stays with the playbooks and their players.
   - The Captain never ends a request for work by doing that work itself; [DR-013](013-routing-only-captain-control.md) stands for work.
3. **Talk becomes work when Boss asks for the work.**
   - When a conversation arrives at work, the Captain says which playbook fits and starts it once Boss has asked for that work, handing over the complete agreed request ([DR-029](029-session-scoped-conversational-captain.md)).
   - Boss's stated wish is the authorization: the Captain requires no command and starts nothing on a passing remark.
   - Where it is unclear whether Boss wants talk or work, the Captain answers what it can and asks.
4. **What the Captain has not seen, a worker finds.**
   - The Captain answers about the project only from what the session established: the conversation, the reported outcomes, and the engaged run's outline ([DR-112](112-the-captain-troubleshoots-a-stopped-run.md)).
   - A question whose answer lies in the project's content is inspection: where an enabled playbook serves it, the Captain starts that playbook on the question without a preliminary exchange; where none does, it says that it cannot look.
   - It never answers such a question from a guess.
5. **Two kinds of reply keep two sets of rules.**

   | Reply | Rule |
   | --- | --- |
   | Conversation | As long as the question deserves, in Markdown, with no word limit |
   | Report of work | Brief and exact as today: the facts as reported, the pending questions relayed whole |
   | Report of work whose product is an answer for Boss | The worker's answer in full and attributed, within the bounds of [DR-077](077-portable-assets-and-inspection.md), not a summary of it |

   Every reply claims no work that was not done, says what the Captain did not look at, and exposes no internal identifier or control data.
6. **A conversational turn stays one tool-free call.**
   - It runs on the session conversation with tools, skills, browser, and MCP servers off.
   - No classifier decides between talk and work before the Captain reads the exact Boss text.
   - Conversation leaves an engaged run, its parked state, and its pending questions untouched.

## Consequences

- A newcomer can talk before naming a task, and the Captain reads less like a command router.
- The closed action set, the tool-free control posture, the SLC controller domain, and Cligent are unchanged; the Captain's source changes in its prompts and is recompiled.
- The Captain may talk where routing was wanted, or route where talk was wanted; the suite gains conversational openers against real providers beside its task-shaped first turns.
- Long replies spend output tokens on the session conversation.
- A question about the project still costs a worker's run; the reply now carries that worker's answer whole.
- Boss still cannot talk to the Captain while a turn is running: hosts accept Boss messages only between turns ([DR-070](070-captain-relays-player-questions.md)), and this record does not change that.
- An embedding host changes no contract; copy that presents the Captain as a task-only router may be revisited there.
