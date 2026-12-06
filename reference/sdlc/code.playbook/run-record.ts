// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { PlaybookEffectLedger } from '../../../src/runtime.js';
import { readLedgerFacts } from './ledger-facts.js';

/**
 * DR-112 §2–§3: a run's record read from the session's replay record
 * (troubleshooting-1), scoped to one run (troubleshooting-2), and the bounded
 * outline every decision digest carries (troubleshooting-5).
 *
 * The module is pure. The index folds replay envelopes incrementally and
 * keeps only what the outline needs — identities, state ids, roles, players,
 * results, causes, and script commands and exit statuses — never a prompt, a
 * final text, a player event, or a command's output.
 */

/** One replay envelope as the host's record read returns it (playbook-cli-74). */
export interface RunRecordEntry {
  readonly seq: number;
  readonly role?: string;
  readonly record: unknown;
}

/** What the host's read-only record dependency returns (troubleshooting-1). */
export interface RunRecordRead {
  readonly entries: readonly RunRecordEntry[];
  readonly incomplete?: boolean;
}

type CallPhase = 'started' | 'finished';

/** One event of one runtime session the outline reads. */
export type RunRecordEvent =
  | {
      readonly kind: 'player';
      readonly seq: number;
      readonly sequence: number;
      readonly phase: CallPhase;
      readonly callId: string;
      readonly stateId?: string;
      readonly roleId?: string;
      readonly playerId?: string;
    }
  | {
      readonly kind: 'captain';
      readonly seq: number;
      readonly sequence: number;
      readonly phase: CallPhase;
      readonly callId: string;
      readonly stateId?: string;
      readonly visible: boolean;
    }
  | {
      readonly kind: 'nested';
      readonly seq: number;
      readonly sequence: number;
      readonly phase: CallPhase;
      readonly callId: string;
      readonly stateId?: string;
      readonly playbookId: string;
      readonly status?: string;
      readonly terminalKind?: string;
    }
  | {
      readonly kind: 'outcome';
      readonly seq: number;
      readonly sequence: number;
      readonly source: string;
      readonly acceptedOutcome: string;
    }
  | {
      readonly kind: 'transition';
      readonly seq: number;
      readonly sequence: number;
      readonly failed: boolean;
      readonly causeCode?: string;
      readonly waiting: boolean;
    }
  | {
      readonly kind: 'script';
      readonly seq: number;
      /** The trace sequence of the run's status event for this step. */
      readonly sequence: number;
      readonly stateId: string;
      readonly command?: string;
      readonly exitStatus: number;
    };

/** One runtime session as its trace identifies it. */
export interface RunRecordSession {
  readonly sessionId: string;
  readonly rootSessionId: string;
  readonly parentSessionId?: string;
  readonly parentCallId?: string;
  readonly depth: number;
  readonly playbookId: string;
  stateDescriptions?: Readonly<Record<string, string>>;
  adoption?: { readonly sourceSessionId: string; readonly sourceSequence?: number };
  readonly events: RunRecordEvent[];
}

export interface RunRecordIndex {
  /** Fold `read`'s entries; an entry at or below `lastSeq` is skipped. */
  add(read: RunRecordRead): void;
  /** The last envelope sequence folded, the next read's `afterSeq`. */
  readonly lastSeq: number;
  /** Whether the latest read reported the record incomplete. */
  readonly incomplete: boolean;
  /** Entries carrying no run identity that no run's event places. */
  readonly unattributed: number;
  readonly sessions: ReadonlyMap<string, RunRecordSession>;
}

const SCRIPT_STATUS = /^Executed script for (.+) \(exit (-?\d+)\)\.$/;

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function descriptionsOf(value: unknown): Record<string, string> | undefined {
  const record = recordOf(value);
  if (record === undefined) return undefined;
  const descriptions: Record<string, string> = {};
  for (const [stateId, description] of Object.entries(record)) {
    if (typeof description === 'string' && description.length > 0) {
      descriptions[stateId] = description;
    }
  }
  return Object.keys(descriptions).length === 0 ? undefined : descriptions;
}

export function createRunRecordIndex(): RunRecordIndex {
  const sessions = new Map<string, RunRecordSession>();
  let lastSeq = 0;
  let incomplete = false;
  let unattributed = 0;
  // The latest trace event in the record, read by the script record that
  // follows its status event (playbook-runtime-108).
  let lastTrace:
    | { sessionId: string; sequence: number; script?: { stateId: string; exitStatus: number } }
    | undefined;

  const sessionOf = (event: Record<string, unknown>): RunRecordSession | undefined => {
    const sessionId = text(event.sessionId);
    const rootSessionId = text(event.rootSessionId);
    if (sessionId === undefined || rootSessionId === undefined) return undefined;
    let session = sessions.get(sessionId);
    if (session === undefined) {
      const parentSessionId = text(event.parentSessionId);
      const parentCallId = text(event.parentCallId);
      session = {
        sessionId,
        rootSessionId,
        ...(parentSessionId === undefined ? {} : { parentSessionId }),
        ...(parentCallId === undefined ? {} : { parentCallId }),
        depth: typeof event.depth === 'number' ? event.depth : 0,
        playbookId: text(event.playbookId) ?? '',
        events: [],
      };
      sessions.set(sessionId, session);
    }
    return session;
  };

  const foldTrace = (seq: number, event: Record<string, unknown>): void => {
    const session = sessionOf(event);
    if (session === undefined) return;
    const sequence = typeof event.sequence === 'number' ? event.sequence : 0;
    const payload = recordOf(event.payload) ?? {};
    const callId = text(event.callId) ?? '';
    const stateId = text(payload.stateId);
    const type = event.type;
    lastTrace = { sessionId: session.sessionId, sequence };
    const push = (value: RunRecordEvent): void => {
      session.events.push(value);
    };
    switch (type) {
      case 'session.started': {
        const descriptions = descriptionsOf(payload.stateDescriptions);
        if (descriptions !== undefined) session.stateDescriptions = descriptions;
        const adoption = recordOf(payload.adoption);
        const sourceSessionId = text(adoption?.sourceSessionId);
        if (sourceSessionId !== undefined) {
          const sourceSequence = adoption?.sourceSequence;
          session.adoption = {
            sourceSessionId,
            ...(typeof sourceSequence === 'number' &&
            Number.isSafeInteger(sourceSequence) &&
            sourceSequence > 0
              ? { sourceSequence }
              : {}),
          };
        }
        return;
      }
      case 'player.call.started':
      case 'player.call.finished': {
        const roleId = text(payload.roleId);
        const playerId = text(payload.playerId);
        push({
          kind: 'player',
          seq,
          sequence,
          phase: type === 'player.call.started' ? 'started' : 'finished',
          callId,
          ...(stateId === undefined ? {} : { stateId }),
          ...(roleId === undefined ? {} : { roleId }),
          ...(playerId === undefined ? {} : { playerId }),
        });
        return;
      }
      case 'captain.call.started':
      case 'captain.call.finished':
        push({
          kind: 'captain',
          seq,
          sequence,
          phase: type === 'captain.call.started' ? 'started' : 'finished',
          callId,
          ...(stateId === undefined ? {} : { stateId }),
          visible: payload.visibility === 'visible',
        });
        return;
      case 'playbook.call.started':
      case 'playbook.call.finished': {
        const result = recordOf(payload.result);
        const status = text(result?.status);
        const terminalKind = text(recordOf(result?.terminal)?.kind);
        push({
          kind: 'nested',
          seq,
          sequence,
          phase: type === 'playbook.call.started' ? 'started' : 'finished',
          callId,
          ...(stateId === undefined ? {} : { stateId }),
          playbookId: text(payload.playbookId) ?? '',
          ...(status === undefined ? {} : { status }),
          ...(terminalKind === undefined ? {} : { terminalKind }),
        });
        return;
      }
      case 'outcome.accepted': {
        const source = text(payload.source);
        const acceptedOutcome = text(payload.acceptedOutcome);
        if (source !== undefined && acceptedOutcome !== undefined) {
          push({ kind: 'outcome', seq, sequence, source, acceptedOutcome });
        }
        return;
      }
      case 'fsm.transition': {
        const state = recordOf(payload.state);
        const failed = state?.stateId === 'failed';
        const causeCode = text(recordOf(recordOf(payload.lastError)?.cause)?.code);
        const plural = payload.pendingBossQuestions;
        const waiting =
          recordOf(payload.pendingBossQuestion) !== undefined ||
          (Array.isArray(plural) && plural.length > 0);
        push({
          kind: 'transition',
          seq,
          sequence,
          failed,
          ...(failed && causeCode !== undefined ? { causeCode } : {}),
          waiting,
        });
        return;
      }
      case 'status.emitted': {
        const match = typeof payload.message === 'string'
          ? SCRIPT_STATUS.exec(payload.message)
          : null;
        if (match !== null) {
          lastTrace.script = { stateId: match[1]!, exitStatus: Number(match[2]) };
        }
        return;
      }
      default:
        return;
    }
  };

  // troubleshooting-2: a script record carries no run identity; it is the
  // run's only at that run's status event for the step, which immediately
  // precedes it among the trace events.
  const foldScript = (seq: number, payload: Record<string, unknown>): void => {
    const stateId = text(payload.stateId);
    const exitStatus = payload.exitStatus;
    const owner = lastTrace?.script;
    if (
      lastTrace === undefined ||
      owner === undefined ||
      stateId !== owner.stateId ||
      exitStatus !== owner.exitStatus
    ) {
      unattributed += 1;
      return;
    }
    const command = text(payload.command);
    sessions.get(lastTrace.sessionId)!.events.push({
      kind: 'script',
      seq,
      sequence: lastTrace.sequence,
      stateId,
      ...(command === undefined ? {} : { command }),
      exitStatus: owner.exitStatus,
    });
    lastTrace.script = undefined;
  };

  return {
    add(read) {
      for (const entry of read.entries) {
        if (typeof entry.seq !== 'number' || entry.seq <= lastSeq) continue;
        lastSeq = entry.seq;
        const record = recordOf(entry.record);
        if (record?.type !== 'captain_telemetry') continue;
        const payload = recordOf(record.payload);
        if (payload === undefined) continue;
        if (record.topic === 'playbook.trace') foldTrace(entry.seq, payload);
        else if (record.topic === 'playbook.script') foldScript(entry.seq, payload);
      }
      incomplete = read.incomplete === true;
    },
    get lastSeq() {
      return lastSeq;
    },
    get incomplete() {
      return incomplete;
    },
    get unattributed() {
      return unattributed;
    },
    sessions,
  };
}

/** One run's sessions, each with the last trace sequence that is the run's. */
export interface ScopedRun {
  readonly rootSessionId: string;
  readonly index: RunRecordIndex;
  /** By session id, the last of its trace sequences the run admits. */
  readonly bounds: ReadonlyMap<string, number>;
  /** An adoption named a source without a capture point. */
  readonly unattributableSource: boolean;
  /** An adoption named a source the record does not hold. */
  readonly missingSource: boolean;
}

/**
 * troubleshooting-2: the sessions that are one run's — the root's and its
 * descendants' entirely; an adoption's source up to its capture point, with
 * the source's own sources and the descendants whose call into them started
 * within that bound; a source named without a capture point is not the run's.
 */
export function scopeRun(index: RunRecordIndex, rootSessionId: string): ScopedRun {
  const bounds = new Map<string, number>();
  const queue: string[] = [];
  let unattributableSource = false;
  let missingSource = false;
  for (const session of index.sessions.values()) {
    if (session.rootSessionId === rootSessionId) {
      bounds.set(session.sessionId, Infinity);
      queue.push(session.sessionId);
    }
  }
  const childrenOf = (parentSessionId: string): RunRecordSession[] =>
    [...index.sessions.values()].filter(
      (session) => session.parentSessionId === parentSessionId,
    );
  while (queue.length > 0) {
    const sessionId = queue.shift()!;
    const session = index.sessions.get(sessionId);
    if (session === undefined) continue;
    const bound = bounds.get(sessionId)!;
    const adoption = session.adoption;
    if (adoption !== undefined && !bounds.has(adoption.sourceSessionId)) {
      if (adoption.sourceSequence === undefined) {
        unattributableSource = true;
      } else if (!index.sessions.has(adoption.sourceSessionId)) {
        missingSource = true;
      } else {
        bounds.set(adoption.sourceSessionId, adoption.sourceSequence);
        queue.push(adoption.sourceSessionId);
      }
    }
    for (const child of childrenOf(sessionId)) {
      if (bounds.has(child.sessionId)) continue;
      const call = session.events.find(
        (event) =>
          event.kind === 'nested' &&
          event.phase === 'started' &&
          event.callId === child.parentCallId,
      );
      if (call !== undefined && call.sequence <= bound) {
        bounds.set(child.sessionId, Infinity);
        queue.push(child.sessionId);
      }
    }
  }
  return { rootSessionId, index, bounds, unattributableSource, missingSource };
}

/** The ledger facts' commits, or their absence, are the effect ledger's alone. */
export interface RunOutlineOptions {
  readonly ledger: PlaybookEffectLedger;
  /** The leaf's current failure cause code; it prevails for the run's last step. */
  readonly liveFailure?: { readonly code: string; readonly sessionId?: string };
  /** The bounded, escaped one-line rendering of a value the shell did not author. */
  readonly quote: (value: string) => string;
  /** How a called playbook is named, by its id. */
  readonly describePlaybook?: (playbookId: string) => string;
}

/** The outline's bound in rendered characters (troubleshooting-5). */
export const RUN_OUTLINE_LIMIT = 8192;

export const NO_PUBLISHED_DESCRIPTION = 'a step with no published description';

interface OutlineStep {
  readonly kind: 'player' | 'captain' | 'nested' | 'script';
  readonly seq: number;
  readonly session: RunRecordSession;
  readonly stateId?: string;
  readonly roleId?: string;
  readonly playerId?: string;
  readonly calls: string[];
  readonly playbookId?: string;
  status?: string;
  terminalKind?: string;
  readonly command?: string;
  readonly exitStatus?: number;
  result?: string;
  settled?: string;
}

function stepsOf(session: RunRecordSession, bound: number): OutlineStep[] {
  const steps: OutlineStep[] = [];
  let current: OutlineStep | undefined;
  const begin = (step: OutlineStep): void => {
    steps.push(step);
    current = step;
  };
  for (const event of session.events) {
    if (event.sequence > bound) break;
    switch (event.kind) {
      case 'player':
        if (event.phase === 'finished') continue;
        // A call's exchanges: consecutive calls of one state and role.
        if (
          current?.kind === 'player' &&
          current.stateId === event.stateId &&
          current.roleId === event.roleId
        ) {
          current.calls.push(event.callId);
          current.result = undefined;
          current.settled = undefined;
          continue;
        }
        begin({
          kind: 'player',
          seq: event.seq,
          session,
          ...(event.stateId === undefined ? {} : { stateId: event.stateId }),
          ...(event.roleId === undefined ? {} : { roleId: event.roleId }),
          ...(event.playerId === undefined ? {} : { playerId: event.playerId }),
          calls: [event.callId],
        });
        continue;
      case 'captain':
        if (event.phase === 'started' && event.visible) {
          begin({
            kind: 'captain',
            seq: event.seq,
            session,
            ...(event.stateId === undefined ? {} : { stateId: event.stateId }),
            calls: [event.callId],
          });
        }
        continue;
      case 'nested':
        if (event.phase === 'started') {
          begin({
            kind: 'nested',
            seq: event.seq,
            session,
            ...(event.stateId === undefined ? {} : { stateId: event.stateId }),
            calls: [event.callId],
            playbookId: event.playbookId,
          });
        } else {
          const step = steps.find(
            (candidate) =>
              candidate.kind === 'nested' && candidate.calls[0] === event.callId,
          );
          if (step !== undefined) {
            step.status = event.status ?? 'not recorded';
            if (event.terminalKind !== undefined) step.terminalKind = event.terminalKind;
          }
        }
        continue;
      case 'script':
        begin({
          kind: 'script',
          seq: event.seq,
          session,
          stateId: event.stateId,
          calls: [],
          ...(event.command === undefined ? {} : { command: event.command }),
          exitStatus: event.exitStatus,
        });
        continue;
      case 'outcome':
        if (current !== undefined && event.source === current.stateId) {
          current.result = `result ${event.acceptedOutcome}`;
          current.settled = current.result;
        }
        continue;
      case 'transition':
        if (current === undefined) continue;
        if (event.failed) {
          current.result =
            event.causeCode === undefined
              ? 'failed: no cause code recorded'
              : `failed: ${event.causeCode}`;
          current.settled = current.result;
        } else if (event.waiting) {
          current.result = 'waiting on Boss';
        } else if (current.result === 'waiting on Boss') {
          current.result = current.settled;
        }
        continue;
    }
  }
  return steps;
}

/** By `${sessionId}\u0000${callId}`, the commit lines the ledger proves for that call. */
function commitsByCall(
  index: RunRecordIndex,
  ledger: PlaybookEffectLedger,
): Map<string, string[]> {
  // An adopted runtime's boundaries name its original source session as their
  // effect owner, while its call ids start afresh; so a boundary is matched to
  // the call of the same owner, call id, state, and role, in order.
  const ownerOf = (sessionId: string, seen = new Set<string>()): string => {
    const source = index.sessions.get(sessionId)?.adoption?.sourceSessionId;
    if (source === undefined || seen.has(source)) return sessionId;
    seen.add(sessionId);
    return ownerOf(source, seen);
  };
  const key = (owner: string, callId: string, stateId?: string, roleId?: string) =>
    [owner, callId, stateId ?? '', roleId ?? ''].join('\u0000');
  const calls = new Map<string, string[]>();
  const starts: { seq: number; key: string; call: string }[] = [];
  for (const session of index.sessions.values()) {
    const owner = ownerOf(session.sessionId);
    for (const event of session.events) {
      if (event.kind !== 'player' || event.phase !== 'started') continue;
      starts.push({
        seq: event.seq,
        key: key(owner, event.callId, event.stateId, event.roleId),
        call: `${session.sessionId}\u0000${event.callId}`,
      });
    }
  }
  starts.sort((a, b) => a.seq - b.seq);
  for (const start of starts) {
    const list = calls.get(start.key) ?? [];
    list.push(start.call);
    calls.set(start.key, list);
  }
  const boundaryCall = new Map<string, string>();
  const taken = new Map<string, number>();
  const ordered = [...ledger.boundaries].sort((a, b) => a.sequence - b.sequence);
  for (const boundary of ordered) {
    const boundaryKey = key(
      boundary.runtimeSessionId,
      boundary.callId,
      boundary.sourceStateId,
      boundary.roleId,
    );
    const position = taken.get(boundaryKey) ?? 0;
    taken.set(boundaryKey, position + 1);
    const call = calls.get(boundaryKey)?.[position];
    if (call !== undefined) boundaryCall.set(boundary.boundaryId, call);
  }
  const operations = new Map(
    ledger.logicalOperations.map((operation) => [operation.operationId, operation]),
  );
  const lines = new Map<string, string[]>();
  for (const fact of readLedgerFacts(ledger)) {
    if (fact.kind !== 'commit') continue;
    const boundaryId =
      fact.evidence.kind === 'operations'
        ? operations.get(fact.evidence.id)?.boundaryIds.at(-1)
        : fact.evidence.id;
    const call = boundaryId === undefined ? undefined : boundaryCall.get(boundaryId);
    if (call === undefined) continue;
    const list = lines.get(call) ?? [];
    list.push(fact.line);
    lines.set(call, list);
  }
  return lines;
}

/**
 * troubleshooting-5: the run's steps in record order, one line each — name,
 * who acted, result or failure cause code, and the commits the effect ledger
 * proves — with what the record lacks stated in fixed words
 * (troubleshooting-4). `undefined` while the run has no step and nothing is
 * missing.
 */
export function renderRunOutline(
  scoped: ScopedRun,
  options: RunOutlineOptions,
): string | undefined {
  const { index, bounds } = scoped;
  const steps: OutlineStep[] = [];
  for (const [sessionId, bound] of bounds) {
    const session = index.sessions.get(sessionId);
    if (session !== undefined) steps.push(...stepsOf(session, bound));
  }
  steps.sort((a, b) => a.seq - b.seq);

  // troubleshooting-3: the leaf's own failure cause prevails for its last step.
  const live = options.liveFailure;
  if (live !== undefined && steps.length > 0) {
    const lineage = new Set<string>();
    for (
      let id: string | undefined = live.sessionId;
      id !== undefined && !lineage.has(id);
      id = index.sessions.get(id)?.adoption?.sourceSessionId
    ) {
      lineage.add(id);
    }
    const last =
      [...steps].reverse().find((step) => lineage.has(step.session.sessionId)) ??
      steps.at(-1)!;
    last.result = `failed: ${live.code}`;
  }

  const commits = commitsByCall(index, options.ledger);
  const quote = options.quote;
  const describe = options.describePlaybook ?? ((playbookId: string) => playbookId);
  const rootDepth = index.sessions.get(scoped.rootSessionId)?.depth ?? 0;
  const lines = steps.map((step) => {
    const indent = '  '.repeat(Math.max(0, step.session.depth - rootDepth));
    const description =
      step.stateId === undefined
        ? undefined
        : step.session.stateDescriptions?.[step.stateId];
    const name = description === undefined ? NO_PUBLISHED_DESCRIPTION : quote(description);
    let actor: string;
    switch (step.kind) {
      case 'player':
        actor = `role ${quote(step.roleId ?? 'not recorded')}, player ${quote(
          step.playerId ?? 'not recorded',
        )}${step.calls.length > 1 ? `, ${step.calls.length} exchanges` : ''}`;
        break;
      case 'captain':
        actor = 'the Captain';
        break;
      case 'script':
        actor = `script ${
          step.command === undefined
            ? '(command not recorded)'
            : `\`${quote(step.command)}\``
        } exited ${step.exitStatus}`;
        break;
      case 'nested':
        actor = `nested run of ${quote(describe(step.playbookId ?? ''))}, ${
          step.status === undefined
            ? 'not returned'
            : `returned ${quote(step.status)}${
                step.terminalKind === 'failure' ? ' at a failure terminal' : ''
              }`
        }`;
        break;
    }
    const proven = step.calls.flatMap(
      (callId) => commits.get(`${step.session.sessionId}\u0000${callId}`) ?? [],
    );
    // A script's exit status and a nested run's return already say how the
    // step ended; only an agent's step states that no result is on record.
    const result =
      step.result ??
      (step.kind === 'script' || step.kind === 'nested' ? undefined : 'no result recorded');
    return `${indent}- ${name} — ${actor}${result === undefined ? '' : `; ${result}`}${
      proven.length === 0 ? '' : `; commits ${proven.join('; ')}`
    }`;
  });

  const closing: string[] = [];
  if (index.incomplete) {
    closing.push('The record is incomplete: what followed its last complete entry is missing.');
  }
  if (scoped.unattributableSource) {
    closing.push(
      'The steps before this run was resumed or adopted are not attributable: its adoption recorded no capture point.',
    );
  }
  if (scoped.missingSource) {
    closing.push('The steps before this run was resumed or adopted are missing from the record.');
  }
  if (index.unattributed > 0) {
    closing.push(
      index.unattributed === 1
        ? '1 record entry could not be attributed to a run.'
        : `${index.unattributed} record entries could not be attributed to a run.`,
    );
  }
  if (lines.length === 0 && closing.length === 0) return undefined;

  const render = (kept: readonly string[], omitted: number): string =>
    [
      ...(omitted === 0
        ? []
        : [
            omitted === 1
              ? '1 earlier step is left out.'
              : `${omitted} earlier steps are left out.`,
          ]),
      ...(kept.length === 0 ? ['No step is recorded.'] : kept),
      ...closing,
    ].join('\n');
  let omitted = 0;
  let outline = render(lines, 0);
  while (outline.length > RUN_OUTLINE_LIMIT && omitted < lines.length) {
    omitted += 1;
    outline = render(lines.slice(omitted), omitted);
  }
  return outline.length > RUN_OUTLINE_LIMIT
    ? outline.slice(0, RUN_OUTLINE_LIMIT)
    : outline;
}
