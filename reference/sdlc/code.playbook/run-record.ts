// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import type { PlaybookEffectLedger } from '../../../src/runtime.js';
import { latestCommitsLine, readLedgerFacts, type LedgerFact } from './ledger-facts.js';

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
      /** The call this exchange is one of, where the runtime names it. */
      readonly call?: string;
      /** The effect boundary this exchange ran under, where the runtime names it. */
      readonly boundary?: string;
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
      readonly kind: 'judge';
      readonly seq: number;
      readonly sequence: number;
      readonly phase: CallPhase;
      readonly callId: string;
      readonly stateId?: string;
      readonly purpose?: string;
    }
  | {
      readonly kind: 'transition';
      readonly seq: number;
      readonly sequence: number;
      readonly failed: boolean;
      readonly causeCode?: string;
      /** The failure cause as the transition recorded it, for its one renderer. */
      readonly cause?: unknown;
      /** The state the transition left, where it names one. */
      readonly from?: string;
      readonly waiting: boolean;
      /** The states whose questions wait, where each question names its own. */
      readonly asking?: readonly string[];
      /** The states active after the transition: several where steps run together. */
      readonly active: readonly string[];
      /** The state of the member whose failure failed its group, where the runtime names it. */
      readonly failedStateId?: string;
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
  adoption?: {
    readonly sourceSessionId: string;
    readonly sourceSequence?: number;
    /** The nested call the source was suspended in, under its source and target ids. */
    readonly sourceCallId?: string;
    readonly targetCallId?: string;
  };
  readonly events: RunRecordEvent[];
  /** The envelope sequence of this session's latest trace entry. */
  lastSeq: number;
  /** The state this session was last recorded in. */
  lastStateId?: string;
  /** This session's last settlement: a Boss input's, or an executed action's. */
  lastSettlement?: { readonly outcome: string; readonly terminalKind?: string };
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
  /** Root session ids in order of first appearance in the record. */
  readonly roots: readonly string[];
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
  const roots: string[] = [];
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
        lastSeq: 0,
      };
      sessions.set(sessionId, session);
      if (sessionId === rootSessionId) roots.push(sessionId);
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
    session.lastSeq = seq;
    const settled = (result: Record<string, unknown> | undefined): void => {
      const outcome = text(result?.outcome);
      if (outcome === undefined) return;
      const terminalKind = text(recordOf(result?.terminal)?.kind);
      session.lastSettlement = {
        outcome,
        ...(terminalKind === undefined ? {} : { terminalKind }),
      };
      const settledState = text(recordOf(result?.state)?.stateId);
      if (settledState !== undefined) session.lastStateId = settledState;
    };
    const push = (value: RunRecordEvent): void => {
      session.events.push(value);
    };
    switch (type) {
      case 'session.started': {
        const startState = text(recordOf(payload.state)?.stateId);
        if (startState !== undefined) session.lastStateId = startState;
        const descriptions = descriptionsOf(payload.stateDescriptions);
        if (descriptions !== undefined) session.stateDescriptions = descriptions;
        const adoption = recordOf(payload.adoption);
        const sourceSessionId = text(adoption?.sourceSessionId);
        if (sourceSessionId !== undefined) {
          const sourceSequence = adoption?.sourceSequence;
          const sourceCallId = text(adoption?.sourceCallId);
          const targetCallId = text(adoption?.targetCallId);
          session.adoption = {
            sourceSessionId,
            ...(typeof sourceSequence === 'number' &&
            Number.isSafeInteger(sourceSequence) &&
            sourceSequence > 0
              ? { sourceSequence }
              : {}),
            ...(sourceCallId === undefined || targetCallId === undefined
              ? {}
              : { sourceCallId, targetCallId }),
          };
        }
        return;
      }
      case 'player.call.started':
      case 'player.call.finished': {
        const roleId = text(payload.roleId);
        const playerId = text(payload.playerId);
        const call = text(payload.call);
        const boundary = text(payload.boundary);
        push({
          kind: 'player',
          seq,
          sequence,
          phase: type === 'player.call.started' ? 'started' : 'finished',
          callId,
          ...(stateId === undefined ? {} : { stateId }),
          ...(roleId === undefined ? {} : { roleId }),
          ...(playerId === undefined ? {} : { playerId }),
          ...(call === undefined ? {} : { call }),
          ...(boundary === undefined ? {} : { boundary }),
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
      case 'judge.call.started':
      case 'judge.call.finished': {
        const purpose = text(payload.purpose);
        push({
          kind: 'judge',
          seq,
          sequence,
          phase: type === 'judge.call.started' ? 'started' : 'finished',
          callId,
          ...(stateId === undefined ? {} : { stateId }),
          ...(purpose === undefined ? {} : { purpose }),
        });
        return;
      }
      case 'boss.input.settled':
        settled(payload);
        return;
      case 'apply.finished':
        settled(recordOf(payload.run));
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
        const cause = recordOf(payload.lastError)?.cause;
        const causeCode = text(recordOf(cause)?.code);
        const from =
          text(recordOf(payload.previousState)?.stateId) ?? text(payload.from);
        const to = text(state?.stateId);
        if (to !== undefined) session.lastStateId = to;
        const plural = payload.pendingBossQuestions;
        const waiting =
          recordOf(payload.pendingBossQuestion) !== undefined ||
          (Array.isArray(plural) && plural.length > 0);
        const asking = Array.isArray(plural)
          ? plural.flatMap((question) => text(recordOf(question)?.questionId) ?? [])
          : [];
        const active = Array.isArray(state?.activeStateIds)
          ? state.activeStateIds.flatMap((id) => text(id) ?? [])
          : [];
        push({
          kind: 'transition',
          seq,
          sequence,
          failed,
          ...(failed && causeCode !== undefined ? { causeCode, cause } : {}),
          ...(from === undefined ? {} : { from }),
          waiting,
          ...(asking.length === 0 ? {} : { asking }),
          active,
          ...(failed && text(payload.failedStateId) !== undefined
            ? { failedStateId: text(payload.failedStateId)! }
            : {}),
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
    roots,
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

/** One root of the record, as an investigation's reach reads it (troubleshooting-6). */
export interface RecordRoot {
  readonly sessionId: string;
  readonly playbookId: string;
  /** One-based, among the record's roots in order of first appearance. */
  readonly ordinal: number;
  /** The envelope sequence of the run's latest trace entry, its sessions' latest. */
  readonly lastSeq: number;
  readonly lastStateId?: string;
  readonly lastSettlement?: { readonly outcome: string; readonly terminalKind?: string };
  /** A later session's adoption names this root as its source. */
  readonly adopted: boolean;
}

/**
 * The record's roots in order of first appearance, each with its ordinal and
 * the facts an investigation's reach reads; a root `exclude` names — the
 * session Captain's own, by its reserved playbook id — is neither listed nor
 * counted.
 */
export function recordRoots(
  index: RunRecordIndex,
  exclude: (root: RunRecordSession) => boolean = () => false,
): readonly RecordRoot[] {
  const adoptedSources = new Set<string>();
  const lastSeqByRoot = new Map<string, number>();
  for (const session of index.sessions.values()) {
    if (session.adoption !== undefined) adoptedSources.add(session.adoption.sourceSessionId);
    lastSeqByRoot.set(
      session.rootSessionId,
      Math.max(lastSeqByRoot.get(session.rootSessionId) ?? 0, session.lastSeq),
    );
  }
  const roots: RecordRoot[] = [];
  for (const sessionId of index.roots) {
    const session = index.sessions.get(sessionId);
    if (session === undefined || exclude(session)) continue;
    roots.push({
      sessionId,
      playbookId: session.playbookId,
      ordinal: roots.length + 1,
      lastSeq: lastSeqByRoot.get(sessionId) ?? session.lastSeq,
      ...(session.lastStateId === undefined ? {} : { lastStateId: session.lastStateId }),
      ...(session.lastSettlement === undefined ? {} : { lastSettlement: session.lastSettlement }),
      adopted: adoptedSources.has(sessionId),
    });
  }
  return roots;
}

/**
 * troubleshooting-6: while no run is engaged, the run that last ended in this
 * record short of success — among the roots, not one whose run went on under
 * an adopter, reached a success terminal, or was closed as delivered in the
 * shell journal, the one whose last trace entry is latest.
 */
export function endedRunWithinReach(
  roots: readonly RecordRoot[],
  deliveredRoots?: ReadonlySet<string>,
): RecordRoot | undefined {
  let reached: RecordRoot | undefined;
  for (const root of roots) {
    if (root.adopted || deliveredRoots?.has(root.sessionId)) continue;
    const settlement = root.lastSettlement;
    if (settlement?.outcome === 'terminal' && settlement.terminalKind !== 'failure') continue;
    if (reached === undefined || root.lastSeq > reached.lastSeq) reached = root;
  }
  return reached;
}

/** The roots one run's adoption lineage names: the root and each source it was adopted from. */
export function adoptionLineage(index: RunRecordIndex, rootSessionId: string): ReadonlySet<string> {
  const lineage = new Set<string>();
  for (
    let id: string | undefined = rootSessionId;
    id !== undefined && !lineage.has(id);
    id = index.sessions.get(id)?.adoption?.sourceSessionId
  ) {
    lineage.add(id);
  }
  return lineage;
}

/**
 * troubleshooting-8: the failure the scoped run stands stopped on — the cause
 * of its latest transition, where that transition failed. A failure the run
 * went on from is its history, never why it stopped.
 */
export function lastRecordedFailure(scoped: ScopedRun): { readonly cause?: unknown } | undefined {
  let latest: { seq: number; failed: boolean; cause?: unknown } | undefined;
  for (const [sessionId, bound] of scoped.bounds) {
    for (const event of scoped.index.sessions.get(sessionId)?.events ?? []) {
      if (event.sequence > bound) break;
      if (event.kind === 'transition' && (latest === undefined || event.seq > latest.seq)) {
        latest = event;
      }
    }
  }
  if (latest === undefined || !latest.failed) return undefined;
  return latest.cause === undefined ? {} : { cause: latest.cause };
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

/** One call within a step, in the order the record holds them. */
interface StepCall {
  readonly kind: 'player' | 'captain' | 'judge' | 'nested';
  readonly callId: string;
  /** The record order of the call's start, which no other entry shares. */
  readonly seq: number;
  /** The record order of its finish, where the record holds one. */
  end?: number;
  readonly visible?: boolean;
  readonly purpose?: string;
  /** The role and player of a player call's exchange, as its own start names them. */
  readonly roleId?: string;
  readonly playerId?: string;
}

/** The result of each step of a failed group the record ties to no member. */
const GROUP_FAILED = 'its group failed';

interface OutlineStep {
  readonly kind: 'player' | 'captain' | 'nested' | 'script' | 'outside';
  readonly seq: number;
  readonly session: RunRecordSession;
  readonly stateId?: string;
  readonly roleId?: string;
  /** The player of a player step's latest exchange. */
  playerId?: string;
  /** The call a player step's exchanges are of, where the runtime names it. */
  call?: string;
  readonly calls: string[];
  /** The record order of each of a player step's call starts. */
  readonly starts?: number[];
  readonly playbookId?: string;
  status?: string;
  terminalKind?: string;
  readonly command?: string;
  readonly exitStatus?: number;
  result?: string;
  /** The step's call is over: its outcome was accepted, or its group failed. */
  closed?: boolean;
  /** The steps it runs together with share this: the record order of their first. */
  group?: number;
  /** Its group failed and the record ties the failure to no member of it. */
  groupFailed?: boolean;
  /** The record order of the step's latest call or failure. */
  latest: number;
  /** Every call of the step, the hidden controller and judge calls included. */
  readonly traffic: StepCall[];
}

/** A machine's sessions, oldest first, each with the last trace sequence that is the run's. */
type Machine = readonly { readonly session: RunRecordSession; readonly bound: number }[];

/**
 * The steps of one machine: a session and, before it, the sources it was
 * adopted from, each within its bound. An adopter goes on from where its
 * source was captured, so the steps under way, a call's identity and the
 * pending questions carry across the adoption. Hidden controller and judge
 * calls before the first step are gathered on an `outside` step, returned
 * only where any.
 *
 * A player call's exchanges are one step (troubleshooting-5): a start joins
 * the step of the call it names, whatever came between — a question
 * accepted, Boss's answer, an adoption — and a start that names another call
 * is another step. Where the record names no call, a call's exchanges are the
 * calls of one state and role until an outcome is accepted.
 *
 * Steps that run together — player steps whose states the record shows
 * active together — stay open together: each takes its own later exchanges,
 * its own accepted outcome, its own hidden calls and its own waiting question
 * by the state it names, until a step outside them begins. Their group's
 * failure ends every member's call (call-continuation-17), so a member entered
 * again is a step of its own.
 *
 * Waiting on Boss is no result a step keeps: it is read once, from the
 * machine's latest transition, whatever was traced after it, so a step waits
 * exactly while its question is pending and none does once the machine has
 * failed.
 */
function stepsOf(machine: Machine): OutlineStep[] {
  const steps: OutlineStep[] = [];
  /** The steps under way: one, or the members that run together. */
  let open: OutlineStep[] = [];
  /** The step of the latest call, where an event names no state. */
  let current: OutlineStep | undefined;
  let outside: OutlineStep | undefined;
  /** The states the latest transition left active. */
  let active: ReadonlySet<string> = new Set();
  /** The states whose questions the latest transition left pending. */
  let asking: readonly string[] = [];
  /** The step that asked, where the latest transition's question names no state. */
  let asker: OutlineStep | undefined;
  /** Each call id's latest start that has no finish yet, by session and kind. */
  const unfinished = new Map<string, StepCall>();
  // A call starts and finishes in one session, and an adopter's ids start afresh.
  const callKey = (session: RunRecordSession, kind: string, callId: string): string =>
    `${session.sessionId}\u0000${kind}\u0000${callId}`;
  /**
   * The step of a nested call a session finishes: the call it started under
   * that id, or the one its source was suspended in, which the adoption
   * names under both sessions' ids.
   */
  const nestedStep = (
    session: RunRecordSession,
    callId: string,
    seen = new Set<string>(),
  ): OutlineStep | undefined => {
    const own = [...steps]
      .reverse()
      .find(
        (candidate) =>
          candidate.kind === 'nested' &&
          candidate.session === session &&
          candidate.calls[0] === callId,
      );
    if (own !== undefined) return own;
    const adoption = session.adoption;
    if (
      adoption?.targetCallId !== callId ||
      adoption.sourceCallId === undefined ||
      seen.has(session.sessionId)
    ) {
      return undefined;
    }
    seen.add(session.sessionId);
    const source = machine.find(
      (member) => member.session.sessionId === adoption.sourceSessionId,
    )?.session;
    return source === undefined ? undefined : nestedStep(source, adoption.sourceCallId, seen);
  };
  /** A call's finish is its latest start's that has none: a call id may start again. */
  const finish = (key: string, seq: number): void => {
    const call = unfinished.get(key);
    if (call === undefined) return;
    call.end = seq;
    unfinished.delete(key);
  };
  const enter = (step: OutlineStep): void => {
    current = step;
    if (open.includes(step)) return;
    // The steps a player step runs together with: those under way of the
    // other states active with its own. A step that has ended — its outcome
    // accepted, or its group failed — belongs to an earlier visit.
    const together =
      step.kind === 'player' && step.stateId !== undefined && active.has(step.stateId)
        ? open.filter(
            (other) =>
              other.kind === 'player' &&
              other.closed !== true &&
              other.stateId !== undefined &&
              other.stateId !== step.stateId &&
              active.has(other.stateId),
          )
        : [];
    if (together.length > 0 && step.group === undefined) {
      step.group = together[0]!.group ?? together[0]!.seq;
      together[0]!.group = step.group;
    }
    open = [...together, step];
  };
  const begin = (step: OutlineStep): void => {
    steps.push(step);
    enter(step);
  };
  const latestOpen = (
    matches: (step: OutlineStep) => boolean,
  ): OutlineStep | undefined => [...open].reverse().find(matches);
  const openAt = (stateId: string | undefined): OutlineStep | undefined =>
    stateId === undefined
      ? undefined
      : latestOpen((step) => step.stateId === stateId);
  const hidden = (
    session: RunRecordSession,
    seq: number,
    stateId: string | undefined,
    call: StepCall,
  ): void => {
    const step = openAt(stateId) ?? current;
    if (step !== undefined) {
      step.traffic.push(call);
      return;
    }
    if (outside === undefined) {
      outside = { kind: 'outside', seq, latest: seq, session, calls: [], traffic: [] };
      steps.push(outside);
    }
    outside.traffic.push(call);
  };
  // The machine's events in order: each session's within its bound, a source's
  // before its adopter's.
  const events = machine.flatMap(({ session, bound }) => {
    const beyond = session.events.findIndex((event) => event.sequence > bound);
    return (beyond < 0 ? session.events : session.events.slice(0, beyond)).map((event) => ({
      session,
      event,
    }));
  });
  for (const { session, event } of events) {
    switch (event.kind) {
      case 'judge': {
        const key = callKey(session, 'judge', event.callId);
        if (event.phase === 'finished') {
          finish(key, event.seq);
          continue;
        }
        const call: StepCall = {
          kind: 'judge',
          callId: event.callId,
          seq: event.seq,
          ...(event.purpose === undefined ? {} : { purpose: event.purpose }),
        };
        unfinished.set(key, call);
        hidden(session, event.seq, event.stateId, call);
        continue;
      }
      case 'player': {
        const key = callKey(session, 'player', event.callId);
        if (event.phase === 'finished') {
          finish(key, event.seq);
          continue;
        }
        const call: StepCall = {
          kind: 'player',
          callId: event.callId,
          seq: event.seq,
          ...(event.roleId === undefined ? {} : { roleId: event.roleId }),
          ...(event.playerId === undefined ? {} : { playerId: event.playerId }),
        };
        unfinished.set(key, call);
        const step =
          (event.call === undefined
            ? undefined
            : [...steps].reverse().find((candidate) => candidate.call === event.call)) ??
          latestOpen(
            (candidate) =>
              candidate.kind === 'player' &&
              candidate.closed !== true &&
              candidate.stateId === event.stateId &&
              candidate.roleId === event.roleId &&
              (candidate.call === undefined || event.call === undefined),
          );
        if (step !== undefined) {
          step.calls.push(event.callId);
          step.starts?.push(event.seq);
          step.traffic.push(call);
          // A step begun by an exchange that named no call is the call's that
          // a later exchange of it names; an adopter may bind the role to
          // another player, and one that names none leaves none recorded.
          step.call ??= event.call;
          step.playerId = event.playerId;
          // The call goes on: what its earlier exchange ended with is no
          // longer the step's result.
          step.result = undefined;
          step.closed = false;
          step.latest = event.seq;
          enter(step);
          continue;
        }
        begin({
          kind: 'player',
          seq: event.seq,
          latest: event.seq,
          session,
          ...(event.stateId === undefined ? {} : { stateId: event.stateId }),
          ...(event.roleId === undefined ? {} : { roleId: event.roleId }),
          ...(event.playerId === undefined ? {} : { playerId: event.playerId }),
          ...(event.call === undefined ? {} : { call: event.call }),
          calls: [event.callId],
          starts: [event.seq],
          traffic: [call],
        });
        continue;
      }
      case 'captain': {
        const key = callKey(session, 'captain', event.callId);
        if (event.phase !== 'started') {
          finish(key, event.seq);
          continue;
        }
        const call: StepCall = {
          kind: 'captain',
          callId: event.callId,
          seq: event.seq,
          visible: event.visible,
        };
        unfinished.set(key, call);
        if (event.visible) {
          begin({
            kind: 'captain',
            seq: event.seq,
            latest: event.seq,
            session,
            ...(event.stateId === undefined ? {} : { stateId: event.stateId }),
            calls: [event.callId],
            traffic: [call],
          });
        } else {
          hidden(session, event.seq, event.stateId, call);
        }
        continue;
      }
      case 'nested':
        if (event.phase === 'started') {
          begin({
            kind: 'nested',
            seq: event.seq,
            latest: event.seq,
            session,
            ...(event.stateId === undefined ? {} : { stateId: event.stateId }),
            calls: [event.callId],
            traffic: [{ kind: 'nested', callId: event.callId, seq: event.seq }],
            playbookId: event.playbookId,
          });
        } else {
          const step = nestedStep(session, event.callId);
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
          latest: event.seq,
          session,
          stateId: event.stateId,
          calls: [],
          traffic: [],
          ...(event.command === undefined ? {} : { command: event.command }),
          exitStatus: event.exitStatus,
        });
        continue;
      case 'outcome': {
        const step = openAt(event.source);
        if (step !== undefined) {
          step.result = `result ${event.acceptedOutcome}`;
          step.closed = true;
        }
        continue;
      }
      case 'transition': {
        active = new Set(event.active);
        // The current stop governs who waits on Boss: the states the latest
        // transition's pending questions name, and none once the run has
        // failed. A question that names no state is the question of the
        // latest call's step.
        asking = event.failed ? [] : (event.asking ?? []);
        asker =
          !event.failed && event.waiting === true && asking.length === 0
            ? current
            : undefined;
        if (current === undefined) continue;
        if (event.failed) {
          // The step that failed: among the steps under way, the member the
          // runtime names, else the role the cause names. Steps that run
          // together and that neither names fail as their group; a step
          // under way alone is the step of the latest call.
          const roleId = text(recordOf(recordOf(event.cause)?.evidence)?.roleId);
          const under = (matches: (step: OutlineStep) => boolean): OutlineStep | undefined =>
            latestOpen((candidate) => candidate.closed !== true && matches(candidate));
          const named =
            (event.failedStateId === undefined
              ? undefined
              : under((candidate) => candidate.stateId === event.failedStateId)) ??
            (roleId === undefined
              ? undefined
              : under((candidate) => candidate.roleId === roleId));
          const members = open.filter((candidate) => candidate.closed !== true);
          // Where every member has ended, the failure is the latest call's step's.
          const together = named === undefined && open.length > 1 && members.length > 0;
          const failed = named !== undefined ? [named] : together ? members : [current];
          const code = event.causeCode ?? 'no cause code recorded';
          for (const step of failed) {
            step.result = `${together ? GROUP_FAILED : 'failed'}: ${code}`;
            step.latest = event.seq;
            if (together) step.groupFailed = true;
          }
          // A group's failure ends every member's call.
          if (open.length > 1) for (const step of open) step.closed = true;
        }
        continue;
      }
    }
  }
  const latestFirst = [...steps].reverse();
  for (const stateId of asking) {
    const step = latestFirst.find((candidate) => candidate.stateId === stateId);
    if (step !== undefined) step.result = 'waiting on Boss';
  }
  if (asker !== undefined) asker.result = 'waiting on Boss';
  return steps;
}

/** The player call start the record holds for a ledger boundary. */
interface BoundaryStart {
  readonly sessionId: string;
  readonly callId: string;
  /** The start's trace sequence within its session. */
  readonly sequence: number;
  /** The start's place in the record, which no other entry shares. */
  readonly seq: number;
}

/**
 * troubleshooting-2: receipts the record cannot place in this run or in the
 * other run that shares its session are counted, and what they prove is not
 * stated as this run's.
 */
export const unplacedReceiptsStatement = (count: number): string =>
  `${count === 1 ? '1 receipt' : `${count} receipts`} on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what ${count === 1 ? 'it proves' : 'they prove'} is not listed here.`;

/** What the effect ledger proves for one run, as every surface states it. */
export interface RunReceipts {
  /**
   * The ledger's facts that are the run's, each with the call the record
   * holds for the receipt that proves it, where it holds one.
   */
  readonly facts: readonly {
    readonly fact: LedgerFact;
    readonly start?: BoundaryStart;
  }[];
  /** The receipts under the run's sessions that the record cannot place. */
  readonly unplaced: number;
}

/**
 * troubleshooting-2: the one decision of which ledger facts are a run's.
 *
 * A receipt is that of the exchange whose start names its boundary, and the
 * run's where that start is within the run's bounds; one whose start is in a
 * source the run adopted with no capture point cannot be placed.
 *
 * A receipt no start names is read by its owner alone, and stated for the
 * run, with no call. An adopted run's receipts are recorded under the first
 * source of its adoptions, so an owner a source and its adopter share does
 * not tell which of them a receipt is: it is placed with neither. A source
 * the record does not hold is that owner where the ledger holds receipts
 * under it; where it holds none, the owner is a source of that source, which
 * the record cannot name, and any owner of that playbook on the ledger may
 * be it: no such receipt of that playbook is placed, with that run or with
 * the run its owner names. Nothing is inferred from the order or the count
 * of calls and receipts.
 *
 * A fact is the run's where the receipt that states it is. A receipt of a
 * call's later exchange also carries what the call proved up to it, and the
 * call's own facts what its exchanges proved together: such a fact is the
 * run's that holds the last of those exchanges, and is not read while any of
 * them cannot be placed. What an exchange's own receipt states — its
 * commits, the movement of HEAD between its own observations, or the commit
 * it names at HEAD — is stated whatever the placement of the others.
 */
export function runReceipts(scoped: ScopedRun, ledger: PlaybookEffectLedger): RunReceipts {
  const { index, bounds } = scoped;
  const ledgerOwners = new Set(ledger.boundaries.map((boundary) => boundary.runtimeSessionId));
  const ownerOf = (sessionId: string, seen = new Set<string>()): string | undefined => {
    const source = index.sessions.get(sessionId)?.adoption?.sourceSessionId;
    if (source === undefined || seen.has(source)) return sessionId;
    seen.add(sessionId);
    if (!index.sessions.has(source)) return ledgerOwners.has(source) ? source : undefined;
    return ownerOf(source, seen);
  };
  /** The start that names each boundary. */
  const links = new Map<string, BoundaryStart>();
  /** The owners a source and its adopters record under. */
  const shared = new Set<string>();
  /** The playbooks of the sessions whose owner the record cannot name. */
  const unnamed = new Set<string>();
  for (const session of index.sessions.values()) {
    const owner = ownerOf(session.sessionId);
    if (owner === undefined) unnamed.add(session.playbookId);
    else if (owner !== session.sessionId) shared.add(owner);
    for (const event of session.events) {
      if (event.kind !== 'player' || event.phase !== 'started' || event.boundary === undefined) {
        continue;
      }
      links.set(event.boundary, {
        sessionId: session.sessionId,
        callId: event.callId,
        sequence: event.sequence,
        seq: event.seq,
      });
    }
  }
  /** The owners the run's sessions record under, and its playbooks whose owner has no name. */
  const owners = new Set<string>();
  const ownerless = new Set<string>();
  for (const sessionId of bounds.keys()) {
    const owner = ownerOf(sessionId);
    if (owner !== undefined) owners.add(owner);
    else ownerless.add(index.sessions.get(sessionId)?.playbookId ?? '');
  }
  /** The sources the run's sessions were adopted from, at every remove. */
  const lineage = new Set<string>();
  for (const sessionId of bounds.keys()) {
    for (const member of adoptionLineage(index, sessionId)) lineage.add(member);
  }
  const placed = new Map<string, { own: boolean; start?: BoundaryStart }>();
  const unplaced = new Set<string>();
  for (const boundary of ledger.boundaries) {
    const start = links.get(boundary.boundaryId);
    if (start !== undefined) {
      const bound = bounds.get(start.sessionId);
      if (bound !== undefined) {
        placed.set(boundary.boundaryId, { own: start.sequence <= bound, start });
      } else if (lineage.has(start.sessionId)) {
        unplaced.add(boundary.boundaryId);
      }
      continue;
    }
    const owner = boundary.runtimeSessionId;
    if (!owners.has(owner) && !ownerless.has(boundary.playbookId)) continue;
    if (shared.has(owner) || unnamed.has(boundary.playbookId)) {
      unplaced.add(boundary.boundaryId);
    } else {
      placed.set(boundary.boundaryId, { own: true });
    }
  }

  const operations = new Map(
    ledger.logicalOperations.map((operation) => [operation.operationId, operation]),
  );
  const facts: { fact: LedgerFact; start?: BoundaryStart }[] = [];
  // The reading leaves out what an unplaced receipt states and what a call's
  // exchanges prove together while one of them is unplaced, so each fact
  // read rests on placed receipts alone and is the run's that holds the last.
  for (const fact of readLedgerFacts(ledger, unplaced)) {
    const boundaryId =
      fact.evidence.kind === 'operations'
        ? operations.get(fact.evidence.id)?.boundaryIds.at(-1)
        : fact.evidence.id;
    const last = boundaryId === undefined ? undefined : placed.get(boundaryId);
    if (last?.own !== true) continue;
    facts.push({ fact, ...(last.start === undefined ? {} : { start: last.start }) });
  }
  return { facts, unplaced: unplaced.size };
}

/** The most commits the outline states for calls the record does not hold. */
const STEPLESS_COMMITS = 8;

/**
 * The latest eight of a step's commit facts, or of the run's that no step
 * holds, counted by commit: one receipt may prove many, and a movement of
 * HEAD that names none counts as one, so neither a step's line nor the
 * closing words can outgrow the outline's bound and crowd the steps out.
 */
function latestEight(facts: readonly LedgerFact[]): string {
  const shown: string[] = [];
  let room = STEPLESS_COMMITS;
  let earlier = 0;
  for (const fact of [...facts].reverse()) {
    const count = fact.commits?.length ?? 1;
    if (room > 0) shown.unshift(latestCommitsLine(fact, room));
    earlier += Math.max(0, count - room);
    room = Math.max(0, room - count);
  }
  return `${shown.join('; ')}${earlier === 0 ? '' : `; ${earlier} earlier left out`}`;
}

interface Outline {
  /** Every step in record order, an `outside` step included, each with its line. */
  readonly steps: readonly { readonly step: OutlineStep; readonly line?: string }[];
  /** What the record lacks, in fixed words (troubleshooting-4). */
  readonly closing: readonly string[];
}

function outlineOf(scoped: ScopedRun, options: RunOutlineOptions): Outline {
  const { index, bounds } = scoped;
  // troubleshooting-5: a machine adopted from a source goes on as its
  // adopter, so each of the run's sessions is folded once, with the sources
  // it was adopted from before it.
  const adopted = new Set(
    [...bounds.keys()].flatMap(
      (sessionId) => index.sessions.get(sessionId)?.adoption?.sourceSessionId ?? [],
    ),
  );
  const folded = new Set<string>();
  const all: OutlineStep[] = [];
  for (const sessionId of bounds.keys()) {
    if (adopted.has(sessionId)) continue;
    const machine = [...adoptionLineage(index, sessionId)]
      .reverse()
      .flatMap((id) => {
        const session = index.sessions.get(id);
        const bound = bounds.get(id);
        return session === undefined || bound === undefined || folded.has(id)
          ? []
          : [{ session, bound }];
      });
    for (const { session } of machine) folded.add(session.sessionId);
    all.push(...stepsOf(machine));
  }
  all.sort((a, b) => a.seq - b.seq);
  const steps = all.filter((step) => step.kind !== 'outside');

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
    // The run's last step: the one its latest call or failure belongs to.
    const latest = (candidates: readonly OutlineStep[]): OutlineStep | undefined =>
      candidates.reduce<OutlineStep | undefined>(
        (last, step) => (last === undefined || step.latest >= last.latest ? step : last),
        undefined,
      );
    const last =
      latest(steps.filter((step) => lineage.has(step.session.sessionId))) ??
      latest(steps)!;
    // Among steps that run together the live cause goes to the member the
    // record names, and to the group where it names none.
    const group =
      last.group === undefined || last.result?.startsWith('failed: ') === true
        ? []
        : steps.filter((member) => member.group === last.group);
    const recorded = group.filter((member) => member.groupFailed === true);
    const members =
      recorded.length > 0 ? recorded : group.filter((member) => member.closed !== true);
    for (const step of members) step.result = `${GROUP_FAILED}: ${live.code}`;
    if (members.length === 0) last.result = `failed: ${live.code}`;
  }

  // troubleshooting-2: the commits a step shows are the run's own facts, each
  // on the step that holds the start naming the boundary of the receipt that
  // proves it. One whose receipt no start names is stated after the steps.
  const receipts = runReceipts(scoped, options.ledger);
  const commits = new Map<number, LedgerFact[]>();
  /** The run's commit facts whose calls the record does not hold. */
  const stepless: LedgerFact[] = [];
  for (const { fact, start } of receipts.facts) {
    if (fact.kind !== 'commit') continue;
    if (start === undefined) {
      stepless.push(fact);
      continue;
    }
    commits.set(start.seq, [...(commits.get(start.seq) ?? []), fact]);
  }
  const quote = options.quote;
  const describe = options.describePlaybook ?? ((playbookId: string) => playbookId);
  const rootDepth = index.sessions.get(scoped.rootSessionId)?.depth ?? 0;
  const lineOf = (step: OutlineStep): string | undefined => {
    if (step.kind === 'outside') return undefined;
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
    const proven = (step.starts ?? []).flatMap((seq) => commits.get(seq) ?? []);
    // A script's exit status and a nested run's return already say how the
    // step ended; only an agent's step states that no result is on record.
    const result =
      step.result ??
      (step.kind === 'script' || step.kind === 'nested' ? undefined : 'no result recorded');
    return `${indent}- ${name} — ${actor}${result === undefined ? '' : `; ${result}`}${
      proven.length === 0 ? '' : `; commits ${latestEight(proven)}`
    }`;
  };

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
  if (stepless.length > 0) {
    closing.push(
      `Commits of this run whose calls the record does not hold: ${latestEight(stepless)}`,
    );
  }
  if (receipts.unplaced > 0) closing.push(unplacedReceiptsStatement(receipts.unplaced));
  if (index.unattributed > 0) {
    closing.push(
      index.unattributed === 1
        ? '1 record entry could not be attributed to a run.'
        : `${index.unattributed} record entries could not be attributed to a run.`,
    );
  }
  return {
    steps: all.map((step) => {
      const line = lineOf(step);
      return line === undefined ? { step } : { step, line };
    }),
    closing,
  };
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
  const { steps, closing } = outlineOf(scoped, options);
  const lines = steps.flatMap(({ line }) => (line === undefined ? [] : [line]));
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
      ...(kept.length === 0 && omitted === 0 ? ['No step is recorded.'] : kept),
      ...closing,
    ].join('\n');
  let omitted = 0;
  let outline = render(lines, 0);
  // The latest step is never left out: its line is bounded, as the closing is.
  while (outline.length > RUN_OUTLINE_LIMIT && omitted < lines.length - 1) {
    omitted += 1;
    outline = render(lines.slice(omitted), omitted);
  }
  return outline.length > RUN_OUTLINE_LIMIT
    ? outline.slice(0, RUN_OUTLINE_LIMIT)
    : outline;
}

/** Each text of the record keeps its end within this bound (troubleshooting-8). */
export const RUN_RECORD_TEXT_LIMIT = 4000;

/** The `[Run record]` block's bound in characters. */
export const RUN_RECORD_LIMIT = 60000;

export interface RunRecordOptions extends RunOutlineOptions {
  /**
   * The reached run stopped on a judge's failure (troubleshooting-11): the
   * judge replies the trace records for that step's failed adjudication may
   * be quoted.
   */
  readonly judgeFailure?: boolean;
}

/** An investigation's evidence drawn from one whole read of the record. */
export interface RunRecordEvidence {
  /** The `[Run record]` block's body. */
  readonly text: string;
  /**
   * Every full text a diagnosis may quote (troubleshooting-11): a player
   * call's prompt and final text, a visible Captain step's, a script's command
   * and output, and the stopped step's judge replies under a judge's failure.
   */
  readonly quotable: readonly string[];
  /** Each session, state, and call identifier the scoped record names. */
  readonly identifiers: {
    readonly sessions: readonly string[];
    readonly states: readonly string[];
    readonly calls: readonly string[];
  };
  /** What Boss told the run, oldest first, as `boss.input.received` holds it. */
  readonly boss: readonly string[];
}

const JUDGE_PURPOSES: Readonly<Record<string, string>> = {
  'boss-input-classification': "classifying Boss's words",
  'player-output-adjudication': "judging the player's reply",
  'captain-output-adjudication': "judging the Captain step's reply",
};

/** The end of a text within the bound, headed by what it leaves out, as one quoted line. */
export function boundedRecordText(value: string, limit = RUN_RECORD_TEXT_LIMIT): string {
  if (value.length <= limit) return JSON.stringify(value);
  const kept = value.slice(value.length - limit);
  return `(${value.length - limit} earlier characters left out) ${JSON.stringify(kept)}`;
}

/**
 * troubleshooting-1, -2, -8: the bounded rendering of one run's record for an
 * investigation, from a whole read of the host's record. The steps stand
 * latest first, each headed by its outline line, then each of its calls in
 * order — its prompt and its final text or error, labeled by whose it is —
 * and a script step's command, exit status, and recorded output. An entry is
 * admitted by the scope's session and trace-sequence bound; a script record by
 * the index's attribution. No session, call, or state identifier is rendered
 * outside an entry's own text.
 */
export function renderRunRecord(
  read: RunRecordRead,
  scoped: ScopedRun,
  options: RunRecordOptions,
): RunRecordEvidence {
  const { index, bounds } = scoped;
  const quote = options.quote;
  /** Each call entry's payload, by its place in the record: a call id may start again. */
  const payloads = new Map<number, Record<string, unknown>>();
  const scripts = new Map<number, Record<string, unknown>>();
  const boss: string[] = [];
  const scriptSeqs = new Set<number>();
  for (const [sessionId, bound] of bounds) {
    for (const event of index.sessions.get(sessionId)?.events ?? []) {
      if (event.kind === 'script' && event.sequence <= bound) scriptSeqs.add(event.seq);
    }
  }
  for (const entry of read.entries) {
    const record = recordOf(entry.record);
    if (record?.type !== 'captain_telemetry') continue;
    const payload = recordOf(record.payload);
    if (payload === undefined) continue;
    if (record.topic === 'playbook.script') {
      if (scriptSeqs.has(entry.seq)) scripts.set(entry.seq, payload);
      continue;
    }
    if (record.topic !== 'playbook.trace') continue;
    const sessionId = text(payload.sessionId);
    const bound = sessionId === undefined ? undefined : bounds.get(sessionId);
    const sequence = typeof payload.sequence === 'number' ? payload.sequence : 0;
    if (sessionId === undefined || bound === undefined || sequence > bound) continue;
    const type = text(payload.type) ?? '';
    const inner = recordOf(payload.payload) ?? {};
    if (type === 'boss.input.received') {
      if (typeof inner.text === 'string') boss.push(inner.text);
      continue;
    }
    if (text(payload.callId) !== undefined) payloads.set(entry.seq, inner);
  }

  const outline = outlineOf(scoped, options);
  const quotable: string[] = [];
  const sessions = [...bounds.keys()];
  const states = new Set<string>();
  const calls = new Set<string>();
  for (const sessionId of sessions) {
    const session = index.sessions.get(sessionId);
    for (const stateId of Object.keys(session?.stateDescriptions ?? {})) states.add(stateId);
    if (session?.lastStateId !== undefined) states.add(session.lastStateId);
    if (session?.parentCallId !== undefined) calls.add(session.parentCallId);
    for (const event of session?.events ?? []) {
      if ('callId' in event && event.callId.length > 0) calls.add(event.callId);
      if ('stateId' in event && event.stateId !== undefined) states.add(event.stateId);
      if (event.kind === 'transition' && event.from !== undefined) states.add(event.from);
      if (event.kind === 'outcome') states.add(event.source);
    }
  }

  // troubleshooting-11: the stopped step of a judge's failure, whose judge
  // replies after its last own call are the ones a diagnosis may quote. The
  // current stop governs: it is the step the failure names with no step of
  // the run begun since, so never one an earlier visit stopped in, and none
  // where the failure is a group's.
  let judgeStep: OutlineStep | undefined;
  if (options.judgeFailure === true) {
    const lastBegun = outline.steps.reduce(
      (last, { step }) => (step.kind === 'outside' ? last : Math.max(last, step.seq)),
      0,
    );
    judgeStep = [...outline.steps]
      .reverse()
      .find(
        ({ step }) => step.result === 'failed: judge-failed' && step.latest >= lastBegun,
      )?.step;
  }

  const textLine = (label: string, value: unknown): string =>
    typeof value === 'string'
      ? `  ${label}: ${boundedRecordText(value)}`
      : `  ${label}: not recorded`;
  const errorText = (value: unknown): string | undefined => {
    const error = recordOf(value);
    if (error === undefined) return typeof value === 'string' ? value : undefined;
    const name = text(error.name);
    const message = typeof error.message === 'string' ? error.message : undefined;
    return message === undefined ? name : name === undefined ? message : `${name}: ${message}`;
  };

  const blocks: string[][] = [];
  // Latest first; among steps that run together, the one whose call or
  // failure is latest first, so the step the run stopped in leads its group.
  const latestFirst = [...outline.steps].reverse();
  for (let at = 0; at < latestFirst.length; ) {
    const { group } = latestFirst[at]!.step;
    let end = at + 1;
    if (group !== undefined) {
      while (end < latestFirst.length && latestFirst[end]!.step.group === group) {
        end += 1;
      }
      latestFirst.splice(
        at,
        end - at,
        ...latestFirst.slice(at, end).sort((a, b) => b.step.latest - a.step.latest),
      );
    }
    at = end;
  }
  for (const { step, line } of latestFirst) {
    const lines = [line ?? '- Calls outside any step'];
    const lastOwnCall = step.traffic.reduce(
      (last, call, at) =>
        call.kind === 'judge' || (call.kind === 'captain' && call.visible !== true) ? last : at,
      -1,
    );
    let exchange = 0;
    step.traffic.forEach((call, at) => {
      // Each call's own entries: its start's, and the finish the record
      // pairs with that start.
      const started = payloads.get(call.seq);
      const finished = call.end === undefined ? undefined : payloads.get(call.end);
      switch (call.kind) {
        case 'player': {
          exchange += 1;
          const who = `Player ${quote(call.roleId ?? step.roleId ?? 'role not recorded')} (${quote(
            call.playerId ?? 'player not recorded',
          )})${step.traffic.filter(({ kind }) => kind === 'player').length > 1 ? `, exchange ${exchange}` : ''}`;
          lines.push(textLine(`${who} prompt`, started?.prompt));
          if (typeof started?.prompt === 'string') quotable.push(started.prompt);
          if (typeof finished?.finalText === 'string') {
            lines.push(textLine(`${who} final text`, finished.finalText));
            quotable.push(finished.finalText);
          } else {
            const error = errorText(finished?.error);
            lines.push(
              error === undefined
                ? `  ${who}: ${finished === undefined ? 'no finish recorded' : `ended ${quote(String(finished.status ?? 'without a status'))} with no final text`}`
                : textLine(`${who} error`, error),
            );
          }
          return;
        }
        case 'captain': {
          const who = call.visible === true
            ? "The playbook's visible Captain step"
            : 'Hidden controller call (not quotable)';
          lines.push(textLine(`${who} prompt`, started?.prompt));
          if (call.visible === true && typeof started?.prompt === 'string') quotable.push(started.prompt);
          if (typeof finished?.finalText === 'string') {
            lines.push(textLine(`${who} final text`, finished.finalText));
            if (call.visible === true) quotable.push(finished.finalText);
          } else {
            const error = errorText(finished?.error);
            lines.push(
              error === undefined
                ? `  ${who}: ${finished === undefined ? 'no finish recorded' : 'no final text recorded'}`
                : textLine(`${who} error`, error),
            );
          }
          return;
        }
        case 'judge': {
          const failed = judgeStep === step && at > lastOwnCall &&
            call.purpose !== 'boss-input-classification';
          const who = `Judge ${JUDGE_PURPOSES[call.purpose ?? ''] ?? 'call'} (${
            failed ? "behind the step's judge failure, quotable" : 'hidden, not quotable'
          })`;
          lines.push(textLine(`${who} prompt`, started?.prompt));
          if (typeof finished?.reply === 'string') {
            lines.push(textLine(`${who} reply`, finished.reply));
            if (failed) quotable.push(finished.reply);
          } else {
            const error = errorText(finished?.error);
            lines.push(
              error === undefined
                ? `  ${who}: ${finished === undefined ? 'no finish recorded' : 'returned no reply'}`
                : textLine(`${who} error`, error),
            );
          }
          return;
        }
        case 'nested': {
          lines.push(textLine('Request to the nested run', started?.text));
          return;
        }
      }
    });
    if (step.kind === 'script') {
      const script = scripts.get(step.seq);
      lines.push(
        step.command === undefined
          ? '  Script command: not recorded'
          : textLine('Script command', step.command),
      );
      if (step.command !== undefined) quotable.push(step.command);
      lines.push(`  Script exit status: ${step.exitStatus}`);
      const output = script?.output;
      if (typeof output === 'string') {
        lines.push(textLine('Script output', output));
        quotable.push(output);
        if (script?.outputTruncated === true) {
          lines.push('  The engine recorded only the end of this output: its earlier part is missing.');
        }
      } else {
        lines.push('  Script output: not recorded');
      }
    }
    blocks.push(lines);
  }

  const room = RUN_RECORD_LIMIT;
  const kept: string[] = [];
  let used = outline.closing.join('\n').length;
  let omitted = 0;
  const stepsLeftOut = (count: number): string =>
    count === 1 ? '1 earlier step is left out.' : `${count} earlier steps are left out.`;
  const entriesLeftOut = (count: number): string =>
    count === 1
      ? '  1 earlier entry of this step is left out.'
      : `  ${count} earlier entries of this step are left out.`;
  for (const [at, lines] of blocks.entries()) {
    const block = lines.join('\n');
    const tail = blocks.length - at - 1;
    const leftOut = tail === 0 ? '' : stepsLeftOut(tail);
    if (used + block.length + 1 + leftOut.length + 1 <= room) {
      kept.push(block);
      used += block.length + 1;
      continue;
    }
    omitted = blocks.length - at;
    if (at === 0) {
      // troubleshooting-8: the latest step — the one the run stopped in — is
      // never left out whole. Where it alone exceeds the bound it keeps its
      // heading and its latest entries, the count of the rest stated.
      const [heading = '', ...entries] = lines;
      let size =
        used + heading.length + 1 +
        entriesLeftOut(entries.length).length + 1 +
        (tail === 0 ? 0 : leftOut.length + 1);
      let from = entries.length;
      while (from > 0 && size + entries[from - 1]!.length + 1 <= room) {
        from -= 1;
        size += entries[from]!.length + 1;
      }
      kept.push(
        [heading, ...(from === 0 ? [] : [entriesLeftOut(from)]), ...entries.slice(from)].join('\n'),
      );
      omitted -= 1;
    }
    break;
  }
  const textLines = [
    ...(kept.length === 0 && omitted === 0 ? ['No step is recorded.'] : kept),
    ...(omitted === 0 ? [] : [stepsLeftOut(omitted)]),
    ...outline.closing,
  ];
  let body = textLines.join('\n');
  if (body.length > room) body = body.slice(0, room);
  return {
    text: body,
    quotable,
    identifiers: { sessions, states: [...states], calls: [...calls] },
    boss,
  };
}
