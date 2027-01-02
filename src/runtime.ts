// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
//
// Public runtime contract for @sublang/playbook — the type-only single
// source for the PlaybookPorts / PlaybookRuntime contract authored in
// slc/link.md. It imports no CODE or FSM types, so the dependency runs
// one way: linked playbook runtimes (e.g. code.playbook.ts) import and
// re-export these names rather than redefining them
// (PBRT-5, PBRT-34, DR-004 Addendum A4).

/**
 * One piece of work a player's turn left running when it ended, as the host's
 * agent runtime reported it (call-continuation-19). The runtime relays it to
 * the reading and decides nothing from it.
 */
export interface PlayerBackgroundTask {
  readonly kind: string;
  readonly description: string;
  readonly subagentType?: string;
}

export interface PlayerResult {
  /**
   * `deferred`, with no other member, asks the runtime to hold the step
   * pending for work done outside the host (DR-129 §1).
   */
  status: 'ok' | 'aborted' | 'error' | 'deferred';
  resumeToken?: string;
  finalText?: string;
  error?: string;
  /** Present, and nonempty, only where the agent runtime reported any. */
  backgroundTasks?: readonly PlayerBackgroundTask[];
}

export interface PlayerCallOptions {
  resume: string | false;
  /** This fresh selection recovers a logical call with a prior exchange. */
  continuedCall?: true;
}

// DR-032: a composing host may supply one frame-local role view of the
// root call's player continuation. The runtime selects through this store
// before tracing/calling and updates it from the validated result. Hosts that
// omit it retain the runtime's private per-session store.
export interface PlayerSessionStore {
  select(roleId: string): string | false;
  update(roleId: string, resumeToken?: string): void;
  snapshot(): Readonly<Record<string, string>>;
  restore(tokens: Readonly<Record<string, string>>): void;
}

export interface PlaybookRoleBinding {
  readonly playerId: string;
  readonly promptIdentity: string;
  /** Absent for a known model. With 'none', promptIdentity is the role id. */
  readonly promptModelScope?: 'fresh' | 'none';
}

export interface CaptainCallOptions {
  visibility: 'visible' | 'hidden';
  resume: string | false;
  allowedTools?: readonly string[];
}

export interface CaptainResult {
  status: 'ok' | 'aborted' | 'error';
  finalText?: string;
  error?: string;
}

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

// DR-063 §1: the closed list of failure codes. There is no unknown code — an
// unrecognized failure is `runtime-defect` carrying its message as `reason` —
// so a host catalogue is complete exactly when it covers this list.
export const PLAYBOOK_FAILURE_CODES = [
  'judge-failed',
  'no-outcome',
  'player-failed',
  'aborted',
  'child-failed',
  'runtime-defect',
] as const;

/**
 * What a player's last reply was when its call stopped or parked without an
 * outcome (call-continuation-7).
 */
export const PLAYBOOK_NO_OUTCOME_REPLIES = [
  'empty',
  'not-yet',
  'none-can-fit',
] as const;

export type PlaybookNoOutcomeReply =
  (typeof PLAYBOOK_NO_OUTCOME_REPLIES)[number];

export type PlaybookFailureCode = (typeof PLAYBOOK_FAILURE_CODES)[number];

/** The bounded error record a failure cause may carry (DR-063 §1). */
export interface PlaybookFailureErrorEvidence {
  readonly name: string;
  readonly message: string;
}

/** The closed evidence object of one failure cause (DR-063 §1). */
export interface PlaybookFailureEvidence {
  readonly reason?: string;
  /** `no-outcome`: what the call's last reply was. */
  readonly reply?: PlaybookNoOutcomeReply;
  /** `no-outcome`: the reading's account of that reply, where it was read. */
  readonly account?: string;
  readonly error?: PlaybookFailureErrorEvidence;
  readonly errorCode?: string;
  readonly roleId?: string;
  readonly playerId?: string;
  readonly playbookId?: string;
  readonly cause?: PlaybookFailureCause;
}

/**
 * Why a parked workflow failed (DR-063 §1): one code from the closed list and
 * the closed evidence object that code names. Evidence never holds file content,
 * player prose, or an internal call or session identity.
 */
export interface PlaybookFailureCause {
  readonly code: PlaybookFailureCode;
  readonly evidence: PlaybookFailureEvidence;
}

/** Evidence members admitted for each code, in the order a sentence reads them. */
const FAILURE_EVIDENCE_MEMBERS: Readonly<
  Record<
    PlaybookFailureCode,
    {
      readonly required: readonly string[];
      readonly optional: readonly string[];
    }
  >
> = {
  'judge-failed': { required: ['reason'], optional: ['error'] },
  'no-outcome': { required: ['reply'], optional: ['account'] },
  'player-failed': {
    required: ['roleId', 'error'],
    optional: ['playerId', 'errorCode'],
  },
  aborted: { required: [], optional: [] },
  'child-failed': { required: ['playbookId'], optional: ['cause'] },
  'runtime-defect': { required: ['reason'], optional: [] },
};

const FAILURE_CAUSE_DEPTH_LIMIT = 4;

function failureCauseRecord(
  value: unknown,
  path: string,
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null)
  ) {
    throw new TypeError(`${path} must be a plain object`);
  }
  return value as Record<string, unknown>;
}

function failureCauseString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${path} must be a nonempty string`);
  }
  return value;
}

function failureCauseErrorEvidence(
  value: unknown,
  path: string,
): PlaybookFailureErrorEvidence {
  const record = failureCauseRecord(value, path);
  for (const key of Object.keys(record)) {
    if (key !== 'name' && key !== 'message') {
      throw new TypeError(`${path} must not carry ${JSON.stringify(key)}`);
    }
  }
  if (typeof record.message !== 'string') {
    throw new TypeError(`${path}.message must be a string`);
  }
  return Object.freeze({
    name: failureCauseString(record.name, `${path}.name`),
    message: record.message,
  });
}

function validateFailureCause(
  value: unknown,
  path: string,
  depth: number,
): PlaybookFailureCause {
  if (depth > FAILURE_CAUSE_DEPTH_LIMIT) {
    throw new TypeError(
      `${path} must nest at most ${FAILURE_CAUSE_DEPTH_LIMIT} causes`,
    );
  }
  const record = failureCauseRecord(value, path);
  for (const key of Object.keys(record)) {
    if (key !== 'code' && key !== 'evidence') {
      throw new TypeError(`${path} must not carry ${JSON.stringify(key)}`);
    }
  }
  const code = record.code;
  if (
    typeof code !== 'string' ||
    !(PLAYBOOK_FAILURE_CODES as readonly string[]).includes(code)
  ) {
    throw new TypeError(`${path}.code must be one of the declared codes`);
  }
  const spec = FAILURE_EVIDENCE_MEMBERS[code as PlaybookFailureCode];
  const evidenceRecord = failureCauseRecord(record.evidence, `${path}.evidence`);
  const allowed = new Set<string>([...spec.required, ...spec.optional]);
  for (const key of Object.keys(evidenceRecord)) {
    if (!allowed.has(key)) {
      throw new TypeError(
        `${path}.evidence must not carry ${JSON.stringify(key)}`,
      );
    }
  }
  const evidence: Record<string, unknown> = {};
  for (const member of [...spec.required, ...spec.optional]) {
    const required = spec.required.includes(member);
    if (!Object.hasOwn(evidenceRecord, member)) {
      if (required) {
        throw new TypeError(`${path}.evidence.${member} is required`);
      }
      continue;
    }
    const memberValue = evidenceRecord[member];
    const memberPath = `${path}.evidence.${member}`;
    if (member === 'reply') {
      if (!PLAYBOOK_NO_OUTCOME_REPLIES.includes(memberValue as never)) {
        throw new TypeError(
          `${memberPath} must be one of ${PLAYBOOK_NO_OUTCOME_REPLIES.join(', ')}`,
        );
      }
      evidence[member] = memberValue;
    } else if (member === 'error') {
      evidence[member] = failureCauseErrorEvidence(memberValue, memberPath);
    } else if (member === 'cause') {
      evidence[member] = validateFailureCause(
        memberValue,
        memberPath,
        depth + 1,
      );
    } else {
      evidence[member] = failureCauseString(memberValue, memberPath);
    }
  }
  return Object.freeze({
    code: code as PlaybookFailureCode,
    evidence: Object.freeze(evidence) as PlaybookFailureEvidence,
  });
}

/**
 * Validate, detach, and freeze one failure cause (DR-063 §1). The check is
 * closed per code: exactly the evidence members that code names, nothing else,
 * and a `child-failed` cause nests at most four deep. A value this rejects is
 * not a cause, so a caller omits it rather than publishing an invented one.
 */
export function assertPlaybookFailureCause(
  value: unknown,
): PlaybookFailureCause {
  return validateFailureCause(value, 'playbook failure cause', 1);
}

export interface NormalizedError {
  name: string;
  message: string;
  stack?: string;
  /** DR-063 §2: present exactly when the underlying error carried a valid one. */
  cause?: PlaybookFailureCause;
}

export type PlaybookStateValue =
  | string
  | { readonly [key: string]: PlaybookStateValue };

export interface PlaybookState {
  value: PlaybookStateValue;
  activeStateIds: readonly string[];
  tags: readonly string[];
  status: 'active' | 'done' | 'error' | 'stopped';
  quiescent: boolean;
  stateId?: string;
}

export interface PlaybookPendingCall {
  callId: string;
  playbookId: string;
  childSessionId: string;
}

export interface PlaybookChildDelivery extends PlaybookPendingCall {
  readonly delivery: PlaybookDeliveryRecord;
}

// DR-031 §5: complete durable identity for one nested call whose start
// boundary has already been published and whose child remains suspended.
// `turnId` is absent when the call was opened outside a Boss-turn boundary.
export interface PlaybookSuspendedCall extends PlaybookPendingCall {
  stateId: string;
  text: string;
  turnId?: number;
}

export interface PlaybookCallRequest {
  callId: string;
  playbookId: string;
  text: string;
}

// DR-048: the reached final state's compiled terminal meaning. `kind` is
// authored metadata read from the artifact, never from an agent reply, and
// `description` repeats that state's authored description when it declares
// one. An artifact whose final states declare no kind carries no such record.
export interface PlaybookTerminalOutcome {
  stateId: string;
  kind: 'success' | 'failure';
  description?: string;
}

export type PlaybookCallResult =
  | {
      status: 'ok';
      playbookId: string;
      childSessionId: string;
      state?: PlaybookState;
      output?: JsonValue;
      terminal?: PlaybookTerminalOutcome;
    }
  | {
      status: 'aborted';
      playbookId: string;
      childSessionId?: string;
      state?: PlaybookState;
      error?: NormalizedError;
    }
  | {
      status: 'error';
      playbookId: string;
      childSessionId?: string;
      state?: PlaybookState;
      error: NormalizedError;
    };

export type PlaybookCallStart =
  | { state: 'settled'; result: PlaybookCallResult }
  | { state: 'suspended'; childSessionId: string };

export type PlaybookRunResult = (
  | { outcome: 'quiescent' | 'no-action'; state: PlaybookState }
  | {
      outcome: 'failed' | 'aborted';
      state: PlaybookState;
      error?: NormalizedError;
    }
  | {
      outcome: 'terminal';
      state: PlaybookState;
      stateDescription?: string;
      terminal?: PlaybookTerminalOutcome;
      output?: JsonValue;
    }
  | {
      outcome: 'suspended';
      state: PlaybookState;
      pendingCall: PlaybookPendingCall;
    }
  | {
      outcome: 'step';
      state: PlaybookState;
      steps: readonly PlaybookPendingStep[];
    }
) & { refusal?: PlaybookStepRefusal };

/**
 * Why a submission, an answer or Boss text changed nothing (DR-129 §3): the
 * result beside it is what the unchanged machine settles as.
 */
export interface PlaybookStepRefusal {
  readonly code:
    | 'unknown-step'
    | 'blank-reply'
    | 'undeclared-outcome'
    | 'invalid-fields'
    | 'not-admitted'
    | 'guard-fault'
    | 'blank-answer'
    | 'unknown-question'
    | 'steps-pending';
  readonly detail: string;
  /** The pending step a refused submission named. */
  readonly stepId?: string;
}

/** One field of a pending step's outcome and where its value comes from (DR-129 §2). */
export interface PlaybookPendingStepField {
  readonly name: string;
  /** `reply`: the worker's reply text itself; `fields`: stated beside it. */
  readonly from: 'reply' | 'fields';
  /** The placeholder or guidance the outcome's description authors for it. */
  readonly guidance?: string;
}

/** One outcome a pending step declares, as the host's judge is offered it. */
export interface PlaybookPendingStepOutcome {
  readonly outcome: string;
  readonly meaning: string;
  readonly fields: readonly PlaybookPendingStepField[];
}

/** A player step the host deferred, held open for outside work (DR-129). */
export interface PlaybookPendingStep {
  readonly stepId: string;
  readonly stateId: string;
  readonly roleId: string;
  /** Complete for a conversation that holds nothing earlier. */
  readonly prompt: string;
  readonly outcomes: readonly PlaybookPendingStepOutcome[];
}

/** A pending step as a snapshot carries it, with what its later records pair with. */
export interface PlaybookPendingStepEntry {
  readonly step: PlaybookPendingStep;
  readonly call: {
    readonly operationId: string;
    readonly exchanges: number;
  };
  /** The exchange's start record; absent where the host records no steps. */
  readonly stepRecord?: {
    readonly id: string;
    readonly allowance: boolean;
  };
  readonly trace: {
    readonly callId: string;
    readonly turnId?: number;
  };
}

/** One unreleased group of a parallel state's working leaves (DR-067 §1). */
export interface PlaybookStepGroup {
  /** The working states entered together, in entry order. */
  readonly members: readonly string[];
  /** Accepted results the group still holds, in acceptance order. */
  readonly held: readonly {
    readonly stateId: string;
    readonly result: JsonValue;
  }[];
}

export interface PlaybookPorts {
  /**
   * Acknowledge the durable start, and the position it starts from, before
   * work, a player's reply before its judgment and the result before transition.
   */
  recordStep?(step: PlaybookStepRecord, position?: PlaybookRuntimeSnapshot): Promise<void>;
  callPlayer(
    roleId: string,
    prompt: string,
    signal: AbortSignal,
    options: PlayerCallOptions,
  ): Promise<PlayerResult>;
  callCaptain(
    prompt: string,
    signal: AbortSignal,
    options: CaptainCallOptions,
  ): Promise<CaptainResult>;
  callJudge(prompt: string, signal: AbortSignal): Promise<string>;
  callPlaybook(
    request: PlaybookCallRequest,
    signal: AbortSignal,
  ): Promise<PlaybookCallStart>;
  /** Read the actual owned child frame's current identity and record synchronously at handoff. */
  readChildDelivery?(callId: string): PlaybookChildDelivery | undefined;
  /** Mark question presentation with data.kind = "boss-question"; Captain relays it from pendingQuestions. */
  emitStatus(message: string, data?: unknown): Promise<void>;
  emitTelemetry(event: { topic: string; payload: unknown }): Promise<void>;
}

export interface PlaybookSession {
  sessionId: string;
  playbookId: string;
  rootSessionId: string;
  parentSessionId?: string;
  parentCallId?: string;
  depth: number;
  /** The absolute folder the session works in; required where the playbook runs a command. */
  cwd?: string;
  roleBindings?: Readonly<Record<string, PlaybookRoleBinding>>;
  playerSessions?: PlayerSessionStore;
  ports: PlaybookPorts;
}

// DR-038 §5: the source identities and, for a suspended nested call, the
// fresh target child identity that let adoption start one explicit target
// trace lineage without carrying source-session counters or child UUIDs
// forward.
export interface PlaybookAdoptionContext {
  readonly sourceSessionId: string;
  readonly sourceGenerationId: string;
  readonly targetChildSessionId?: string;
  /**
   * The source session's trace sequence at which the adopted generation was
   * captured, a positive safe integer (troubleshooting-2).
   */
  readonly sourceSequence?: number;
}

export type PlaybookTraceType =
  | 'session.started'
  | 'boss.input.received'
  | 'judge.call.started'
  | 'judge.call.finished'
  | 'player.call.started'
  | 'player.call.finished'
  | 'captain.call.started'
  | 'captain.call.finished'
  | 'playbook.call.started'
  | 'playbook.call.finished'
  | 'apply.started'
  | 'apply.finished'
  | 'fsm.transition'
  | 'outcome.accepted'
  | 'status.emitted'
  | 'boss.input.settled'
  | 'session.disposed';

export interface PlaybookTraceEvent {
  schemaVersion: 4;
  sessionId: string;
  playbookId: string;
  rootSessionId: string;
  parentSessionId?: string;
  parentCallId?: string;
  depth: number;
  sequence: number;
  timestamp: number;
  type: PlaybookTraceType;
  turnId?: number;
  callId?: string;
  payload: JsonValue;
}

export interface PlaybookPendingBossQuestion {
  questionId: string;
  asker: { kind: 'captain' } | { kind: 'role'; roleId: string };
  question: string;
  sourceItem?: string;
}

/** One Boss exchange of a run: the question as asked, none for words routed to a call that asked nothing, and the reply verbatim (DR-090 §1). */
export interface PlaybookBossExchange {
  readonly question?: string;
  readonly reply: string;
}

export interface PlaybookDeliveryIdentifier {
  readonly name: string;
  readonly value: string;
}

export interface PlaybookDeliveryMilestone {
  readonly key: string;
  readonly meaning: string;
  readonly complete: boolean;
  readonly identifiers: readonly PlaybookDeliveryIdentifier[];
}

export interface PlaybookDeliveryRecord {
  readonly scopeId: string;
  readonly milestones: readonly PlaybookDeliveryMilestone[];
}

export interface PlaybookDeliveryView {
  readonly record: PlaybookDeliveryRecord;
  readonly relay?: PlaybookPendingCall;
}

// DR-031 §5, §7 / DR-032: JSON-safe capture of a parked or nested-call
// suspended session. `machine` is the opaque XState persisted snapshot;
// pending Boss questions and a suspended call are first-class so a
// host never has to reconstruct durable ownership from presentation records.
export interface PlaybookRuntimeSnapshot {
  schemaVersion: 5;
  playbookId: string;
  machine: JsonValue;
  roleResumeTokens: { readonly [roleId: string]: string };
  sequences: {
    trace: number;
    turn: number;
    judgeCall: number;
    playerCall: number;
    playbookCall: number;
    captainCall?: number;
  };
  state: PlaybookState;
  pendingBossQuestions: readonly PlaybookPendingBossQuestion[];
  readonly delivery?: PlaybookDeliveryRecord;
  /** Interrupted invocation, captured before its external call (DR-069). */
  recoveryCheckpoint?: PlaybookRecoveryCheckpoint;
  suspendedCall?: PlaybookSuspendedCall;
  /** The run's Boss exchanges so far, in order; absent when there are none (DR-090 §1). */
  bossExchanges?: readonly PlaybookBossExchange[];
  /** Steps held open for outside work, in the order deferred; absent when there are none (DR-129 §4). */
  pendingSteps?: readonly PlaybookPendingStepEntry[];
  /** The unreleased parallel groups, in the order entered; absent when there are none. */
  stepGroups?: readonly PlaybookStepGroup[];
}

export interface PlaybookRecoveryCheckpoint {
  readonly id?: string;
  readonly stateId: string;
  readonly prompt: string;
  readonly machine: JsonValue;
  /** Completed actor output supplied by the execution journal on restore. */
  readonly result?: JsonValue;
  /**
   * recovery-1: the player's reply as returned by the latest exchange of
   * `call`, until a result is accepted from it; absent where that exchange
   * returned none.
   */
  readonly reply?: string;
  /** recovery-1: the work reported left running with `reply`; only beside it. */
  readonly backgroundTasks?: readonly PlayerBackgroundTask[];
  readonly delivered?: true;
  /**
   * call-continuation-16 / recovery-1: a player invocation's call — its
   * stable UUID and the count of its exchanges started. Absent before the
   * first one starts.
   */
  readonly call?: {
    readonly operationId: string;
    readonly exchanges: number;
  };
}

export interface PlaybookStepRecord {
  readonly id: string;
  readonly kind: 'player' | 'captain' | 'script';
  readonly stateId: string;
  readonly result?: JsonValue;
  /**
   * recovery-1: the player's reply as returned, recorded once, before
   * anything judges it; only on a step that names its `exchange`.
   */
  readonly reply?: string;
  /** recovery-1: the work reported left running with `reply`; only beside it. */
  readonly backgroundTasks?: readonly PlayerBackgroundTask[];
  /**
   * call-continuation-16: the exchange of a player step's call this record
   * starts, and whether the Captain's side spent its allowance on it.
   */
  readonly exchange?: {
    readonly operationId: string;
    readonly ordinal: number;
    readonly allowance: boolean;
  };
}

// DR-029: one currently valid, runtime-advertised control action. The id
// is stable within the returned view; the label is runtime-written,
// Boss-appropriate text derived from source state descriptions.
export interface PlaybookControlAction {
  id: string;
  label: string;
}

// DR-029: the sanitized control view `describe()` returns — current
// state and the runtime-written description of what that state means,
// the authored context projection, pending Boss questions, the last
// recorded error, and the currently valid actions. `stateDescription` is
// the Boss-appropriate grounding a host may speak from; the state id is
// internal and is absent from it whenever the runtime's source declares
// no description for the state it is in.
export interface PlaybookRecoveryOffer {
  prompt: string;
  description?: string;
  /** The declared results and the saved reply, for diagnosing the stopped step. */
  evidence?: JsonValue;
  continuation: { kind: 'reply' } | { kind: 'runtime'; actionId: string };
}

export interface PlaybookControlView {
  state: PlaybookState;
  stateDescription?: string;
  context?: JsonValue;
  pendingQuestions: readonly PlaybookPendingBossQuestion[];
  /** Steps held open for outside work; absent when there are none (DR-129 §4). */
  pendingSteps?: readonly PlaybookPendingStep[];
  lastError?: NormalizedError;
  actions: readonly PlaybookControlAction[];
  readonly delivery?: PlaybookDeliveryView;
  /** Context only for an explicitly authorized Captain preparation call. */
  recovery?: PlaybookRecoveryOffer;
}

// DR-029: the receipt `apply()` returns says which of three things
// happened — rejected before any effect, executed with the settled run
// result, or failed after effects may exist.
export type PlaybookControlReceipt =
  | { disposition: 'rejected'; reason: string }
  | { disposition: 'executed'; run: PlaybookRunResult }
  | { disposition: 'failed'; error: NormalizedError; run?: PlaybookRunResult };

// DR-038 §2: link-authored metadata the Captain uses to decide whether a
// quiescent generation is eligible for retention and whether a root terminal
// outcome preserves its pre-terminal generation. Presence is classification
// data, independent from the optional adoption operation; an explicitly empty
// final-state list is meaningful.
export interface PlaybookRetainedGenerationMetadata {
  readonly unfinishedFinalStateIds: readonly string[];
}

export interface PlaybookRuntime {
  init(session: PlaybookSession): Promise<void>;
  // DR-031 §7 optional durable-session capability: a runtime implements
  // both members or neither. `exportSnapshot` returns undefined outside
  // a safe capture point (parked quiescence between public boundaries);
  // `restore` is an alternative to `init` that rehydrates the exported
  // snapshot under the same immutable session identity.
  exportSnapshot?(checkpoint?: { child?: PlaybookPendingCall }): PlaybookRuntimeSnapshot | undefined;
  restore?(
    session: PlaybookSession,
    snapshot: PlaybookRuntimeSnapshot,
  ): Promise<void>;
  // DR-038 §1 optional generation-adoption capability: a distinct
  // initialization path that rehydrates a retained snapshot under a fresh
  // engagement identity. Presence is feature-detected independently from
  // retained-generation classification metadata.
  adopt?(
    session: PlaybookSession,
    snapshot: PlaybookRuntimeSnapshot,
    context: PlaybookAdoptionContext,
  ): Promise<void>;
  readonly retainedGenerationMetadata?: PlaybookRetainedGenerationMetadata;
  // DR-029 optional control-surface capability: a runtime implements
  // both members or neither. `describe` is side-effect free and valid at
  // parked quiescence outside an active boundary; `apply` revalidates the
  // named action against the live state, executes it at most once per
  // idempotency key within that runtime instance, and returns a receipt. A
  // runtime lacking the pair advertises no actions; plain text delivery is
  // the only verb against it.
  describe?(): PlaybookControlView;
  /** Host-only view of the current run's committed local evidence and suspended relay edge. */
  describeDelivery?(): PlaybookDeliveryView;
  /** Host-only admission of the departing child's current delivery record before return routing. */
  acceptChildDelivery?(input: PlaybookChildDelivery): void;
  apply?(input: {
    actionId: string;
    key: string;
    signal: AbortSignal;
    /** call-continuation-15: the follow-up a continued call's next exchange carries. */
    followUp?: string;
    /** call-continuation-12: a continuation that automatic recovery starts. */
    automatic?: true;
  }): Promise<PlaybookControlReceipt>;
  handleBossInput(turn: {
    text: string;
    signal: AbortSignal;
    /** Called synchronously just before accepting the event, at most once. */
    onAccepted?: () => void;
  }): Promise<PlaybookRunResult>;
  resumePlaybookCall(input: {
    callId: string;
    result: PlaybookCallResult;
    signal: AbortSignal;
  }): Promise<PlaybookRunResult>;
  /**
   * DR-129 §3: deliver the outcome of a pending step done outside the host.
   * The machine's guards admit it or the result carries a `refusal`.
   */
  submitStep?(input: {
    stepId: string;
    outcome: string;
    reply: string;
    fields?: Record<string, JsonValue>;
    signal: AbortSignal;
  }): Promise<PlaybookRunResult>;
  /** DR-129 §5: answer an identified pending Boss question without a judge. */
  answerQuestion?(input: {
    questionId: string;
    answer: string;
    signal: AbortSignal;
  }): Promise<PlaybookRunResult>;
  dispose(): Promise<void>;
}

export type PlaybookRuntimeFactory<Options = unknown> = (
  options: Options,
) => PlaybookRuntime;
