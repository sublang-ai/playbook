// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { isDeepStrictEqual } from 'node:util';
import type { AcceptedOutcomeReceipt } from '../../../src/accepted-outcome.js';
import type { ReviewHandoff, ReviewReport } from '../../../src/review-handoff.js';
import type {
  PlaybookEffectBoundary,
  PlaybookEffectLedger,
  PlaybookRecoveryCheckpoint,
  PlaybookRunResult,
  PlaybookScriptConfirmation,
  PlaybookStepRecord,
} from '../../../src/runtime.js';
import { defaultExtractRequiredFields, snapshotJsonValue } from '../../../src/xstate-runtime.js';
import type { CodeOutput } from './code.fsm.js';

interface ReviewRevision {
  readonly evaluatedRevision: string;
}

interface ReviewSource extends ReviewRevision {
  readonly reviewerOutput: string;
}

type ReviewEventFields = {
  'design-open': ReviewSource;
  'implementation-open': ReviewSource;
  blocked: ReviewSource;
  'design-verified': {
    readonly firstImplementationCommit: string;
    readonly finalEvaluatedRevision: string;
  };
  'pr-recorded': ReviewRevision & {
    readonly pullRequestUrl: string;
    readonly publishedHead: string;
  };
  'local-due': ReviewRevision;
  'local-recorded': ReviewRevision;
};

type ReviewEventKind = keyof ReviewEventFields;

export interface ReviewEventIdentity {
  readonly sourceReviewId: string;
  readonly kind: ReviewEventKind;
  readonly producerId: string;
}

export type ReviewEvent = {
  [Kind in ReviewEventKind]: ReviewEventIdentity & { readonly kind: Kind } & ReviewEventFields[Kind];
}[ReviewEventKind];

export function isRecordingStep(step: { kind: string; playbookId: string; stateId: string }): boolean {
  return step.kind === 'script' && step.playbookId === 'pr' && step.stateId === 'recordFollowUp';
}

/** A recording step confirms one publication, across recovery and adoption. */
export function savedPublication(events: readonly ReviewEvent[], stepId: string): PlaybookScriptConfirmation | undefined {
  const event = events.find((entry) => entry.kind === 'pr-recorded' && entry.producerId === stepId);
  if (event?.kind !== 'pr-recorded') return undefined;
  const { producerId: _producer, ...confirmation } = event;
  return confirmation;
}

export function assertPublicationCheckpoint(
  playbookId: string,
  checkpoint: PlaybookRecoveryCheckpoint | undefined,
  events: readonly ReviewEvent[],
): void {
  if (checkpoint?.confirmation === undefined) return;
  if (!isRecordingStep({ playbookId, stateId: checkpoint.stateId, kind: 'script' }) ||
      checkpoint.id === undefined || !isDeepStrictEqual(savedPublication(events, checkpoint.id), checkpoint.confirmation)) {
    throw new TypeError('A confirmed script checkpoint requires its acknowledged publication event');
  }
}

interface ReviewState {
  readonly reviewEvents: readonly ReviewEvent[];
  readonly reportedReviewEvents: readonly ReviewEventIdentity[];
}

type ReviewSourceEvent = Extract<ReviewEvent, { kind: 'design-open' | 'implementation-open' | 'blocked' }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const FINAL_ROUND_STATE = /^(?:reviewAfterFix|reviewAfterRejection)$/;
const IDENTITY_FIELDS = ['sourceReviewId', 'kind', 'producerId'] as const;
const EVENT_FIELDS = {
  'design-open': ['evaluatedRevision', 'reviewerOutput'],
  'implementation-open': ['evaluatedRevision', 'reviewerOutput'],
  blocked: ['evaluatedRevision', 'reviewerOutput'],
  'design-verified': ['firstImplementationCommit', 'finalEvaluatedRevision'],
  'pr-recorded': ['evaluatedRevision', 'pullRequestUrl', 'publishedHead'],
  'local-due': ['evaluatedRevision'],
  'local-recorded': ['evaluatedRevision'],
} as const satisfies { [Kind in ReviewEventKind]: readonly (keyof ReviewEventFields[Kind])[] };

function reviewEventKey({ sourceReviewId, kind, producerId }: ReviewEventIdentity): string {
  return JSON.stringify([sourceReviewId, kind, producerId]);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function reviewList(value: unknown, label: string): readonly unknown[] {
  if (value === undefined) return [];
  const list = snapshotJsonValue(value, label);
  if (!Array.isArray(list)) throw new TypeError(`${label} must be an array`);
  return list;
}

function requireFields(record: Readonly<Record<string, unknown>>, fields: readonly string[], label: string): void {
  if (Object.keys(record).length !== fields.length || !fields.every((field) => Object.hasOwn(record, field))) {
    throw new TypeError(`${label} must contain exactly ${fields.join(', ')}`);
  }
}

function readIdentity(record: Readonly<Record<string, unknown>>, label: string): ReviewEventIdentity {
  const { sourceReviewId, kind, producerId } = record;
  if (typeof sourceReviewId !== 'string' || !UUID.test(sourceReviewId)) {
    throw new TypeError(`${label}.sourceReviewId must be a canonical UUID`);
  }
  if (typeof producerId !== 'string' || !UUID.test(producerId)) {
    throw new TypeError(`${label}.producerId must be a canonical UUID`);
  }
  if (typeof kind !== 'string' || !Object.hasOwn(EVENT_FIELDS, kind)) {
    throw new TypeError(`${label}.kind must be a review event kind`);
  }
  return { sourceReviewId, kind: kind as ReviewEventKind, producerId };
}

function requireRevision(value: unknown, label: string): void {
  if (typeof value !== 'string' || !OID.test(value)) {
    throw new TypeError(`${label} must be a full lowercase Git OID`);
  }
}

function requireNonblank(value: unknown, label: string): void {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} must be nonblank text`);
  }
}

function readEvent(value: unknown, label: string): ReviewEvent {
  if (!isRecord(value)) throw new TypeError(`${label} must be an object`);
  const { kind } = readIdentity(value, label);
  requireFields(value, [...IDENTITY_FIELDS, ...EVENT_FIELDS[kind]], label);
  if (kind === 'design-verified') {
    requireRevision(value.firstImplementationCommit, `${label}.firstImplementationCommit`);
    requireRevision(value.finalEvaluatedRevision, `${label}.finalEvaluatedRevision`);
  } else {
    requireRevision(value.evaluatedRevision, `${label}.evaluatedRevision`);
  }
  switch (kind) {
    case 'design-open':
    case 'implementation-open':
    case 'blocked':
      requireNonblank(value.reviewerOutput, `${label}.reviewerOutput`);
      break;
    case 'pr-recorded':
      requireNonblank(value.pullRequestUrl, `${label}.pullRequestUrl`);
      if (value.publishedHead !== value.evaluatedRevision) {
        throw new TypeError(`${label}.publishedHead must equal the evaluated revision`);
      }
      break;
  }
  return value as unknown as ReviewEvent;
}

function requireSourceBoundary(
  event: ReviewSourceEvent,
  boundary: PlaybookEffectBoundary | undefined,
  label: string,
): void {
  const guard = event.kind === 'blocked' ? 'hasFindings' : 'readyWithFindings';
  const receipt = boundary?.callReceipt ?? boundary?.physicalReceipt;
  if (
    event.sourceReviewId !== event.producerId ||
    boundary?.playbookId !== 'review' ||
    boundary.roleId !== 'reviewer' ||
    !FINAL_ROUND_STATE.test(boundary.sourceStateId) ||
    !boundary.dispositions.includes('unchanged') ||
    boundary.check === 'failed' ||
    boundary.physicalReceipt === undefined ||
    receipt?.classification !== 'unchanged' ||
    receipt.after?.head !== event.evaluatedRevision ||
    !isRecord(boundary.sourceOutcomeSchema) ||
    !Object.hasOwn(boundary.sourceOutcomeSchema, guard) ||
    !isRecord(boundary.semanticCandidate) ||
    boundary.semanticCandidate.guard !== guard ||
    boundary.finalText?.trim() !== event.reviewerOutput
  ) {
    throw new TypeError(`${label} does not match a producing Reviewer boundary and unchanged receipt`);
  }
}

type TerminalResult = Extract<PlaybookRunResult, { outcome: 'terminal' }>;
type CodeSuccess = Extract<CodeOutput, { status: 'complete' | 'ready-with-findings' }>;
type VerifiedDesign = NonNullable<CodeSuccess['verifiedDesign']>;
type ReviewKind = 'design' | 'implementation';
type ReviewerStep = PlaybookStepRecord & {
  readonly runtimeSessionId: string;
  readonly playbookId: string;
  readonly workerEvidence?: { readonly boundaryId: string; readonly playerId: string };
  readonly operationId?: string;
};

export interface ReviewTerminalEvidence {
  readonly playbookId: string;
  readonly runtimeSessionId: string;
  readonly effectOwnerSessionId?: string;
  readonly root: boolean;
  readonly result: TerminalResult;
  readonly reviewKind?: ReviewKind;
  readonly reviewerPlayerId?: string;
  readonly acceptedTransition?: AcceptedOutcomeReceipt & { readonly runtimeSessionId: string };
  readonly workerStep?: ReviewerStep;
  /** The handoff CODE sent to its independent REVIEW, including the first commit pin. */
  readonly verifyDesign?: Extract<ReviewHandoff, { kind: 'verify-design' }>;
  readonly events: readonly ReviewEvent[];
  readonly ledger: PlaybookEffectLedger;
}

interface RestoredReviewerFrame {
  readonly reviewWorkerEvidence?: ReviewerStep['workerEvidence'];
  readonly sessionId: string;
  readonly playbookId: string;
  readonly roleBindings: Readonly<Record<string, string>>;
  readonly runtime: {
    readonly recoveryCheckpoint?: Pick<PlaybookRecoveryCheckpoint, 'id' | 'stateId' | 'result' | 'call'>;
    readonly effectLedger: PlaybookEffectLedger;
    readonly retainedEffectSourceSessionId?: string;
  };
}

/** Recover the original acknowledged step, without claiming its result reached a terminal. */
export function restoredReviewWorkerStep(frame: RestoredReviewerFrame): ReviewerStep | undefined {
  const evidence = frame.reviewWorkerEvidence;
  if (evidence === undefined) return undefined;
  const label = 'Restored Reviewer step';
  if (!isRecord(evidence)) throw new TypeError(`${label} evidence must be an object`);
  requireFields(evidence, ['boundaryId', 'playerId'], `${label} evidence`);
  const { boundaryId, playerId } = evidence;
  const { recoveryCheckpoint: checkpoint, effectLedger, retainedEffectSourceSessionId = frame.sessionId } = frame.runtime;
  const result = checkpoint?.result;
  if (frame.playbookId !== 'review' || !UUID.test(frame.sessionId) || !UUID.test(retainedEffectSourceSessionId) ||
      checkpoint?.id === undefined || !UUID.test(checkpoint.id) || !FINAL_ROUND_STATE.test(checkpoint.stateId) ||
      !isRecord(result) || (result.guard !== 'hasFindings' && result.guard !== 'readyWithFindings') ||
      typeof playerId !== 'string' || playerId.trim() === '' || playerId !== frame.roleBindings.reviewer ||
      result.sourceReviewId !== boundaryId) {
    throw new TypeError(`${label} does not match its checkpoint and bound Reviewer`);
  }
  const boundary = effectLedger.boundaries.find((entry) => entry.boundaryId === boundaryId);
  const candidate = readEvent({
    kind: result.guard === 'hasFindings' ? 'blocked' : 'implementation-open',
    sourceReviewId: boundaryId,
    producerId: boundaryId,
    evaluatedRevision: result.evaluatedRevision,
    reviewerOutput: result.reviewerOutput,
  }, label) as ReviewSourceEvent;
  requireSourceBoundary(candidate, boundary, label);
  const operationId = checkpoint.call?.operationId;
  if (!boundary || !boundary.callId || boundary.runtimeSessionId !== retainedEffectSourceSessionId ||
      boundary.sourceStateId !== checkpoint.stateId || (operationId !== undefined && !UUID.test(operationId)) ||
      (boundary.logicalOperationId !== undefined && boundary.logicalOperationId !== operationId)) {
    throw new TypeError(`${label} does not match its producing call and runtime`);
  }
  return {
    id: checkpoint.id, kind: 'player', stateId: checkpoint.stateId, result: checkpoint.result,
    runtimeSessionId: frame.sessionId, playbookId: frame.playbookId, workerEvidence: evidence,
    ...(operationId === undefined ? {} : { operationId }),
  };
}

function inferredReviewKind(ledger: PlaybookEffectLedger, source: PlaybookEffectBoundary): ReviewKind | undefined {
  for (let index = source.sequence - 2; index >= 0; index--) {
    const boundary = ledger.boundaries[index];
    const receipt = boundary.callReceipt ?? boundary.physicalReceipt;
    const candidate = boundary.semanticCandidate;
    if (boundary.runtimeSessionId === source.runtimeSessionId && boundary.playbookId === 'review' &&
        boundary.roleId === 'reviewer' && boundary.sourceStateId === 'firstReviewUnclassified' &&
        boundary.check !== 'failed' && boundary.physicalReceipt !== undefined && receipt?.classification === 'unchanged' &&
        isRecord(candidate) && candidate.guard === 'hasFindings' &&
        (candidate.reviewKind === 'design' || candidate.reviewKind === 'implementation')) {
      return candidate.reviewKind;
    }
  }
  return undefined;
}

function requireTerminal(result: TerminalResult, stateId: string, kind: 'success' | 'failure', label: string): void {
  if (result.state.status !== 'done' || result.state.stateId !== stateId ||
      result.state.activeStateIds.length !== 1 || result.state.activeStateIds[0] !== stateId ||
      result.terminal?.stateId !== stateId || result.terminal.kind !== kind) {
    throw new TypeError(`${label} conflicts with the reached terminal state or kind`);
  }
}

function readVerifiedDesign(value: unknown, label: string): VerifiedDesign {
  if (!isRecord(value)) throw new TypeError(`${label} must be an object`);
  requireFields(value, ['sourceReviewId', 'designRevision', 'firstImplementationCommit'], label);
  if (typeof value.sourceReviewId !== 'string' || !UUID.test(value.sourceReviewId)) {
    throw new TypeError(`${label}.sourceReviewId must be a canonical UUID`);
  }
  requireRevision(value.designRevision, `${label}.designRevision`);
  requireRevision(value.firstImplementationCommit, `${label}.firstImplementationCommit`);
  return value as unknown as VerifiedDesign;
}

function terminalReviewSource(evidence: ReviewTerminalEvidence): ReviewSourceEvent | undefined {
  const { result, runtimeSessionId, effectOwnerSessionId = runtimeSessionId, reviewerPlayerId, acceptedTransition, workerStep, ledger } = evidence;
  const output = isRecord(result.output) ? result.output : {};
  const target = result.terminal?.stateId ?? result.state.stateId;
  const blocked = target === 'unsettled' || result.state.stateId === 'unsettled' || output.noUnsettledFindings === false;
  const conditional = target === 'passedWithFindings' || result.state.stateId === 'passedWithFindings' || output.status === 'ready-with-findings';
  if (!blocked && !conditional && !Object.hasOwn(output, 'sourceReviewId')) {
    return undefined;
  }
  const label = 'REVIEW findings terminal';
  requireTerminal(result, blocked ? 'unsettled' : 'passedWithFindings', blocked ? 'failure' : 'success', label);
  if (blocked && output.noUnsettledFindings === false && !Object.hasOwn(output, 'sourceReviewId') &&
      !Object.hasOwn(output, 'evaluatedRevision')) {
    requireFields(output, ['noUnsettledFindings', 'reviewerOutput'], label);
    requireNonblank(output.reviewerOutput, `${label}.reviewerOutput`);
    // The historical blocked shape has no witness. A current Reviewer arm
    // declares the required runtime field even when its step proof is lost.
    const modern = ledger.boundaries.some((boundary) => {
      if (boundary.playbookId !== 'review' || boundary.runtimeSessionId !== effectOwnerSessionId ||
          boundary.roleId !== 'reviewer' || !FINAL_ROUND_STATE.test(boundary.sourceStateId) ||
          !isRecord(boundary.sourceOutcomeSchema)) return false;
      const declaration = boundary.sourceOutcomeSchema.hasFindings;
      return Object.hasOwn(boundary.sourceOutcomeSchema, 'readyWithFindings') ||
        (typeof declaration === 'string' && defaultExtractRequiredFields(declaration).includes('sourceReviewId'));
    });
    if (modern || (isRecord(workerStep?.result) && Object.hasOwn(workerStep.result, 'sourceReviewId'))) {
      throw new TypeError(`${label} lacks its required source witness`);
    }
    return undefined;
  }

  const reportFields = ['sourceReviewId', 'evaluatedRevision', 'reviewerOutput'];
  let kind: ReviewSourceEvent['kind'];
  if (blocked && output.noUnsettledFindings === false) {
    requireFields(output, ['noUnsettledFindings', ...reportFields], label);
    kind = 'blocked';
  } else if (!blocked && output.status === 'ready-with-findings' &&
      (output.reviewKind === 'design' || output.reviewKind === 'implementation')) {
    const fields = ['status', 'reviewKind', ...reportFields];
    if (output.reviewKind === 'implementation' && Object.hasOwn(output, 'verifiedDesign')) {
      fields.push('verifiedDesign');
      readVerifiedDesign(output.verifiedDesign, `${label}.verifiedDesign`);
    }
    requireFields(output, fields, label);
    kind = output.reviewKind === 'design' ? 'design-open' : 'implementation-open';
  } else {
    throw new TypeError(`${label} lacks its canonical verdict`);
  }

  const { sourceReviewId, evaluatedRevision, reviewerOutput } = output;
  const event = readEvent({ kind, sourceReviewId, producerId: sourceReviewId, evaluatedRevision, reviewerOutput }, label) as ReviewSourceEvent;
  const guard = blocked ? 'hasFindings' : 'readyWithFindings';
  const boundary = ledger.boundaries.find((entry) => entry.boundaryId === sourceReviewId);
  requireSourceBoundary(event, boundary, label);
  if (!boundary || boundary.runtimeSessionId !== effectOwnerSessionId || !boundary.callId ||
      acceptedTransition?.runtimeSessionId !== runtimeSessionId || acceptedTransition.target !== target ||
      acceptedTransition.source !== boundary.sourceStateId || acceptedTransition.acceptedOutcome !== guard ||
      reviewerPlayerId === undefined) {
    throw new TypeError(`${label} does not match its accepted Reviewer transition`);
  }
  if (!blocked && (evidence.reviewKind ?? inferredReviewKind(ledger, boundary)) !== output.reviewKind) {
    throw new TypeError(`${label} does not match the accepted review kind`);
  }
  const prior = evidence.events.find((entry) => entry.sourceReviewId === sourceReviewId &&
    (entry.kind === 'design-open' || entry.kind === 'implementation-open' || entry.kind === 'blocked'));
  if (prior !== undefined && !isDeepStrictEqual(prior, event)) {
    throw new TypeError(`${label} conflicts with the saved source report`);
  }
  // An acknowledged copy already survived qualification before it was
  // written. Restoring it can replay the transition without a new player step.
  if (prior !== undefined && workerStep === undefined) return event;
  const stepResult = workerStep?.result;
  if (workerStep?.kind !== 'player' || workerStep.playbookId !== 'review' ||
      (workerStep.runtimeSessionId !== runtimeSessionId && workerStep.runtimeSessionId !== effectOwnerSessionId) ||
      workerStep.stateId !== boundary.sourceStateId || workerStep.workerEvidence?.boundaryId !== sourceReviewId ||
      workerStep.workerEvidence?.playerId !== reviewerPlayerId ||
      (boundary.logicalOperationId !== undefined &&
        (workerStep.operationId ?? workerStep.exchange?.operationId) !== boundary.logicalOperationId) ||
      !isRecord(stepResult) || stepResult.guard !== guard || stepResult.sourceReviewId !== sourceReviewId ||
      stepResult.evaluatedRevision !== evaluatedRevision || stepResult.reviewerOutput !== reviewerOutput) {
    throw new TypeError(`${label} does not match its accepted transition and saved Reviewer step`);
  }
  return event;
}

function readCodeSuccess(value: unknown, label: string): CodeSuccess {
  if (!isRecord(value)) throw new TypeError(`${label} lacks its canonical CODE success`);
  const fields = ['status', 'lastCodeCommit', 'finalEvaluatedRevision'];
  requireRevision(value.lastCodeCommit, `${label}.lastCodeCommit`);
  requireRevision(value.finalEvaluatedRevision, `${label}.finalEvaluatedRevision`);
  if (Object.hasOwn(value, 'verifiedDesign')) {
    fields.push('verifiedDesign');
    readVerifiedDesign(value.verifiedDesign, `${label}.verifiedDesign`);
  }
  if (value.status === 'complete' && value.allReviewsPassed === true) {
    fields.push('allReviewsPassed');
  } else if (value.status === 'ready-with-findings') {
    fields.push('sourceReviewId', 'reviewerOutput');
    requireNonblank(value.reviewerOutput, `${label}.reviewerOutput`);
  } else {
    throw new TypeError(`${label} lacks its canonical CODE success`);
  }
  requireFields(value, fields, label);
  return value as unknown as CodeSuccess;
}

function requireSavedReport(events: readonly ReviewEvent[], kind: 'design-open' | 'implementation-open', report: ReviewReport, label: string): void {
  const source = events.find((event) => event.sourceReviewId === report.sourceReviewId && event.kind === kind);
  if (source?.kind !== kind || source.evaluatedRevision !== report.evaluatedRevision || source.reviewerOutput !== report.reviewerOutput) {
    throw new TypeError(`${label} does not match the saved ${kind === 'design-open' ? 'design' : 'implementation'} report`);
  }
}

function localDue(evidence: ReviewTerminalEvidence, output: Extract<CodeSuccess, { status: 'ready-with-findings' }>): ReviewEvent {
  return readEvent({
    kind: 'local-due',
    sourceReviewId: output.sourceReviewId,
    producerId: evidence.runtimeSessionId,
    evaluatedRevision: output.finalEvaluatedRevision,
  }, 'local delivery');
}

function requireImplementationReport(evidence: ReviewTerminalEvidence, output: Extract<CodeSuccess, { status: 'ready-with-findings' }>, label: string): void {
  requireSavedReport(evidence.events, 'implementation-open', {
    sourceReviewId: output.sourceReviewId,
    evaluatedRevision: output.finalEvaluatedRevision,
    reviewerOutput: output.reviewerOutput,
  }, label);
}

/** Qualify a maintained workflow's terminal before the host returns or disposes it. */
export function qualifyReviewTerminal(evidence: ReviewTerminalEvidence): readonly ReviewEvent[] {
  const { result, playbookId, runtimeSessionId, root, events, verifyDesign } = evidence;
  if (playbookId === 'review') {
    const source = terminalReviewSource(evidence);
    return source === undefined ? [] : [source];
  }
  const output = isRecord(result.output) ? result.output : {};
  if (playbookId === 'code') {
    const target = result.terminal?.stateId ?? result.state.stateId;
    const conditional = target === 'passedWithFindings' || result.state.stateId === 'passedWithFindings' || output.status === 'ready-with-findings';
    const expectedVerification = verifyDesign !== undefined &&
      (target === 'done' || result.state.stateId === 'done' || output.status === 'complete' || result.terminal?.kind === 'success');
    if (!conditional && !expectedVerification && !Object.hasOwn(output, 'verifiedDesign')) return [];
    const label = 'CODE review success';
    const code = readCodeSuccess(output, label);
    requireTerminal(result, code.status === 'complete' ? 'done' : 'passedWithFindings', 'success', label);
    const verified = code.verifiedDesign;
    const accepted: ReviewEvent[] = [];
    if (verifyDesign === undefined) {
      if (verified !== undefined) throw new TypeError(`${label} has an unrequested design witness`);
    } else {
      const { report, firstImplementationCommit } = verifyDesign;
      requireSavedReport(events, 'design-open', report, label);
      if (verified === undefined || verified.sourceReviewId !== report.sourceReviewId ||
          verified.designRevision !== report.evaluatedRevision || verified.firstImplementationCommit !== firstImplementationCommit) {
        throw new TypeError(`${label} lacks its matching verifiedDesign witness`);
      }
      accepted.push(readEvent({
        kind: 'design-verified', sourceReviewId: verified.sourceReviewId, producerId: runtimeSessionId,
        firstImplementationCommit, finalEvaluatedRevision: code.finalEvaluatedRevision,
      }, label));
    }
    if (code.status === 'ready-with-findings') {
      requireImplementationReport(evidence, code, label);
      if (root) accepted.push(localDue(evidence, code));
    }
    return accepted;
  }
  if (playbookId === 'dev' && root && output.status === 'complete' && output.childPlaybookId === 'code' &&
      isRecord(output.childOutput) && output.childOutput.status === 'ready-with-findings') {
    const label = 'DEV local delivery';
    requireTerminal(result, 'done', 'success', label);
    requireFields(output, ['status', 'childPlaybookId', 'childOutput'], label);
    const code = readCodeSuccess(output.childOutput, label);
    if (code.status === 'ready-with-findings') {
      requireImplementationReport(evidence, code, label);
      return [localDue(evidence, code)];
    }
  }
  return [];
}

interface ReviewHistory {
  readonly events: Map<string, ReviewEvent>;
  readonly publicationSteps: Set<string>;
  readonly sources: Map<string, ReviewSourceEvent>;
  readonly findBoundary: (id: string) => PlaybookEffectBoundary | undefined;
}

function createReviewHistory(ledger: PlaybookEffectLedger): ReviewHistory {
  let boundaries: ReadonlyMap<string, PlaybookEffectBoundary> | undefined;
  return {
    events: new Map(),
    publicationSteps: new Set(),
    sources: new Map(),
    findBoundary(id) {
      boundaries ??= new Map(ledger.boundaries.map((boundary) => [boundary.boundaryId, boundary]));
      return boundaries.get(id);
    },
  };
}

function requirePriorEvidence(event: ReviewEvent, history: ReviewHistory, label: string): void {
  const source = history.sources.get(event.sourceReviewId);
  switch (event.kind) {
    case 'design-open':
    case 'implementation-open':
    case 'blocked':
      if (source !== undefined) throw new TypeError(`${label} conflicts with an existing source report`);
      requireSourceBoundary(event, history.findBoundary(event.sourceReviewId), label);
      history.sources.set(event.sourceReviewId, event);
      return;
    case 'design-verified':
      if (source?.kind !== 'design-open') throw new TypeError(`${label} requires a prior design report`);
      return;
    case 'pr-recorded':
    case 'local-due':
    case 'local-recorded': {
      if (source?.kind !== 'implementation-open' || source.evaluatedRevision !== event.evaluatedRevision) {
        throw new TypeError(`${label} requires a prior implementation report at the evaluated revision`);
      }
      if (event.kind === 'pr-recorded') {
        if (history.publicationSteps.has(event.producerId)) throw new TypeError(`${label} conflicts with a prior publication for the same script step`);
        history.publicationSteps.add(event.producerId);
      }
      if (event.kind === 'local-recorded') {
        const due = history.events.get(localDueKey(event));
        if (due?.kind !== 'local-due' || due.evaluatedRevision !== event.evaluatedRevision) {
          throw new TypeError(`${label} requires a matching prior local-due event`);
        }
      }
    }
  }
}

function localDueKey({ sourceReviewId, producerId }: ReviewEventIdentity): string {
  return reviewEventKey({ sourceReviewId, kind: 'local-due', producerId });
}

function appendEvents(history: ReviewHistory, value: unknown, label: string, allowExactRepeats: boolean): void {
  for (const [index, entry] of reviewList(value, label).entries()) {
    const path = `${label}[${index}]`;
    const event = readEvent(entry, path);
    const key = reviewEventKey(event);
    const previous = history.events.get(key);
    if (previous !== undefined) {
      if (allowExactRepeats && isDeepStrictEqual(previous, event)) continue;
      throw new TypeError(`${path} repeats or conflicts with a review event identity`);
    }
    requirePriorEvidence(event, history, path);
    history.events.set(key, event);
  }
}

/** Validate saved review history and the identities a settled reply delivered. */
export function validateReviewState(
  events: unknown,
  reported: unknown,
  ledger: PlaybookEffectLedger,
): ReviewState {
  const history = createReviewHistory(ledger);
  appendEvents(history, events, 'reviewEvents', false);
  const reportedEvents = new Map<string, ReviewEventIdentity>();
  for (const [index, entry] of reviewList(reported, 'reportedReviewEvents').entries()) {
    const label = `reportedReviewEvents[${index}]`;
    if (!isRecord(entry)) throw new TypeError(`${label} must be an object`);
    requireFields(entry, IDENTITY_FIELDS, label);
    const identity = readIdentity(entry, label);
    const key = reviewEventKey(identity);
    if (identity.kind === 'local-due' || !history.events.has(key) || reportedEvents.has(key)) {
      throw new TypeError(`${label} must name a distinct existing reportable event`);
    }
    reportedEvents.set(key, Object.freeze(identity));
  }
  for (const [key, event] of history.events) {
    if (event.kind === 'local-recorded' && !reportedEvents.has(key)) {
      throw new TypeError('A local-recorded event must be reported by its settlement');
    }
  }
  return {
    reviewEvents: Object.freeze([...history.events.values()]),
    reportedReviewEvents: Object.freeze([...reportedEvents.values()]),
  };
}

/** Omit empty review fields when writing a snapshot or transfer. */
export function compactReviewState({ reviewEvents, reportedReviewEvents }: ReviewState): Partial<ReviewState> {
  return {
    ...(reviewEvents.length > 0 ? { reviewEvents } : {}),
    ...(reportedReviewEvents.length > 0 ? { reportedReviewEvents } : {}),
  };
}

/** Append immutable attempt events in order, acknowledging exact repeats. */
export function mergeReviewEvents(
  base: readonly ReviewEvent[],
  batch: unknown,
  ledger: PlaybookEffectLedger,
): readonly ReviewEvent[] {
  const history = createReviewHistory(ledger);
  appendEvents(history, base, 'reviewEvents', false);
  appendEvents(history, batch, 'review event batch', true);
  return Object.freeze([...history.events.values()]);
}

/** Keep the outstanding evidence in acceptance order, including due local delivery. */
export function owedReviewEvents(
  events: readonly ReviewEvent[],
  reported: readonly ReviewEventIdentity[],
): readonly ReviewEvent[] {
  const covered = new Set(reported.map(reviewEventKey));
  for (const event of events) {
    if (event.kind === 'local-recorded') covered.add(localDueKey(event));
  }
  return events.filter((event) => !covered.has(reviewEventKey(event)));
}
