<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai> -->

# compiler-nested-calls: Nested-Call Compilation Duties

## Intent

This package specifies compiler-definition duties for nested playbook call syntax, typed text handoffs, and child-output routing.

## External Behavior

### compiler-nested-calls-1

When Source requires a literal or dynamic nested playbook call, text2gears shall emit the exact behavior verb phrase `Captain shall call playbook ...:`, whose colon immediately follows the literal target or dynamic selection, placing required sequencing in the `When` or `While` clause or in a requirement item that cites the call [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md).

### compiler-nested-calls-4

When Source routes more than one path into one nested playbook call whose input it authors once, with the same target and the same input template — a later path made "with the same input as" an earlier path's — text2gears shall emit one nested-call action item whose one `When` clause lists the entry paths and state each path's continuation as a requirement item citing it [DR-108](../decisions/108-compiled-gears-is-a-spec-package.md), not one action item per path, so the compiled FSM keeps one call state entered from each path [[playbook-39](playbook.md#playbook-39)].

### compiler-nested-calls-2

When gears2fsm emits nested-call routing, after preserving Source-authored success acceptance and recovery cases plus the public control-error `onError` fallback [[playbook-runtime-84](playbook-runtime.md#playbook-runtime-84)], it shall omit an `onDone` transition whose guard cannot be reached from any legal predecessor/context after the prior ordered `onDone` arms, without requiring arbitrary finite enumeration, dropping valid failure behavior, or relaxing verifier obligations.

### compiler-nested-calls-5

Where Source declares a typed text handoff on a nested call, the SLC definitions for text2gears, gears2fsm, and link shall require compiled artifacts to preserve the declared wire and authority rules [[playbook-68](playbook.md#playbook-68)]:

- text2gears states the handoff variants, required sender paths, data sources, and receiver checks as requirements binding the call and entry, with the ordinary request still in the call's blockquote [[compiler-nested-calls-1](#compiler-nested-calls-1)].
- gears2fsm emits the declared encoding from typed state reached through the authored result checks, including literal escaping for an entry that recognizes the protocol. It compiles a typed nested entry that applies the declared decoding and validation before reading the request's quote layer [[compiler-prompt-relays-9](compiler-prompt-relays.md#compiler-prompt-relays-9)].
- Generated FSMs use the stateless `encodeReviewHandoff` and `decodeReviewHandoff` exports and the `ReviewHandoff` and `ReviewReport` types from the selected `@sublang/playbook/xstate-runtime` for this protocol.
- The FSM owns routing, admission, and mutation from the handoff. The host may decode the caller's frame only to retain evidence for comparison with a later typed result [[playbook-captain-104](playbook-captain.md#playbook-captain-104)] [[playbook-captain-105](playbook-captain.md#playbook-captain-105)], without changing the text it delivers.
- Link declares the FSM's distinct private initial event and raw text field as `nestedEntryEvent: { type, textField }` in the shared-factory spec. The Boss classifier cannot select that event.
- link selects that entry only for the first text delivery to a freshly initialized child whose host-bound `PlaybookSession` has `parentSessionId`, `parentCallId`, and positive depth [[playbook-captain-29](playbook-captain.md#playbook-captain-29)]. Root deliveries and later Boss turns on a child use the ordinary Boss-input mapping [[playbook-runtime-34](playbook-runtime.md#playbook-runtime-34)]. Restored or adopted children continue from their saved position [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)] [[playbook-runtime-65](playbook-runtime.md#playbook-runtime-65)]. The existing nested call port relays the whole text unchanged [[playbook-runtime-42](playbook-runtime.md#playbook-runtime-42)].

## Verification

### compiler-nested-calls-3

When the integration suite inspects the text2gears and gears2fsm definitions and maintained workflow GEARS, it shall verify exact nested-call verb syntax for literal and dynamic forms, forbidden sequencing words within the verb phrase or between its target and colon, canonical nested-call clauses across every maintained workflow GEARS artifact, the one-item-per-shared-call rule with the maintained DEV GEARS carrying exactly six action items whose `code`, `decide`, and `branch` calls each list their paths in one `When` clause, and unreachable nested-call `onDone` omission after authored routes and the control-error fallback are preserved [[compiler-nested-calls-1](#compiler-nested-calls-1)], [[compiler-nested-calls-4](#compiler-nested-calls-4)], [[compiler-nested-calls-2](#compiler-nested-calls-2)].

### compiler-nested-calls-6

When the integration suite inspects the shipped text2gears, gears2fsm, and link definitions and drives handoff-capable artifacts through the shared runtime and nested-call bridge, it shall verify the following cases [[compiler-nested-calls-5](#compiler-nested-calls-5)]:

- The definitions require the authored sender and receiver checks. The caller uses accepted typed values despite conflicting prose, and the receiver decodes exactly once before quote processing, preserving a marker exposed by removing a quote layer as request content.
- Both gears2fsm and link assign handoff routing, admission and mutation to the FSM and allow the host to decode caller-declared fields solely to compare evidence with a later typed result, while delivering the original text unchanged.
- First delivery to a fresh child selects the typed nested entry. Identical root text and later Boss text follow the ordinary mapping. A restored or adopted child retains its already-decoded values.
- An ordinary call to a target without the protocol retains its original text even when it starts with the reserved prefix.
