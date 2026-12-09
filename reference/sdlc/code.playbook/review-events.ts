// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { isDeepStrictEqual } from 'node:util';
import type { PlaybookEffectBoundary, PlaybookEffectLedger, PlaybookRecoveryCheckpoint, PlaybookScriptConfirmation } from '../../../src/runtime.js';
import { snapshotJsonValue } from '../../../src/xstate-runtime.js';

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
