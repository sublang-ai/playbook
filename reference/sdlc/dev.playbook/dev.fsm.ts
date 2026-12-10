// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
//
// FSM object artifact compiled from ./dev.gears.md by gears2fsm.
// It defines only the machine, actor contracts, and typed inputs; the linked
// runtime supplies the `player` and `playbook` actor implementations.

import { assign, fromPromise, setup } from 'xstate';
import {
  encodeReviewHandoff,
  validatePlaybookCallResult,
  type ReviewReport,
} from '@sublang/playbook/xstate-runtime';
import type { PlaybookCallResult } from '@sublang/playbook/runtime';

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/** DEV declares no parallel group. */
export const concurrentRoleSets: readonly (readonly string[])[] = [];

export type DevRole = 'analyst';

export type DevChildPlaybookId = 'code' | 'decide' | 'branch' | 'pr';

export type DevCallStateId =
  | 'callCode'
  | 'callDecide'
  | 'callCodeAfterDecide'
  | 'createBranch'
  | 'openPullRequest';

export type DevCallSourceItem = 'DEV-2' | 'DEV-3' | 'DEV-4' | 'DEV-5' | 'DEV-6';

type ResumableStateId = 'planAnalysis';

/**
 * The development path a pull-request planning outcome selected. It routes
 * the `branch` success into the `code` call (DEV-2) or the `decide` call
 * (DEV-3); its absence means a plain path that calls neither `branch` nor `pr`.
 */
export type DevPullRequestPath = 'code' | 'decide-then-code';

export interface PendingBossQuestion {
  readonly questionId: ResumableStateId;
  readonly resumeStateId: ResumableStateId;
  readonly sourceItem: 'DEV-1';
  readonly asker: { readonly kind: 'role'; readonly roleId: DevRole };
  readonly question: string;
}

type PendingBossQuestionParams = Omit<
  PendingBossQuestion,
  'questionId' | 'question'
>;

export interface PlayerInput {
  readonly stateId: ResumableStateId;
  readonly role: DevRole;
  readonly sourceItem: 'DEV-1';
  readonly prompt: string;
  readonly result: Readonly<Record<string, string>>;
  /** Substitutes `<development-request>`. */
  readonly developmentRequest: string;
  /** Substitutes `<discussion-context>`. */
  readonly discussionContext: string;
  /** Substitutes `<run-results>`. */
  readonly runResults: string;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export type PlayerOutput =
  | { readonly guard: 'discussionComplete' }
  | { readonly guard: 'code'; readonly planningResult: string }
  | { readonly guard: 'decideThenCode'; readonly planningResult: string }
  | { readonly guard: 'codeViaPullRequest'; readonly planningResult: string }
  | {
      readonly guard: 'decideThenCodeViaPullRequest';
      readonly planningResult: string;
    }
  | { readonly guard: 'needsBossReply'; readonly question: string };

export interface PlaybookInput {
  readonly stateId: DevCallStateId;
  readonly sourceItem: DevCallSourceItem;
  readonly playbookId: DevChildPlaybookId;
  readonly text: string;
}

/** The child's JSON-safe machine output itself, delivered on `onDone`. */
export type PlaybookOutput = JsonValue | undefined;

export interface CompactError {
  readonly name: string;
  readonly message: string;
}

/** A control-plane error retained for inspection while DEV is parked. */
export interface ControlError {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
}

/** Sanitized canonical child result that DEV relays as its own outcome. */
export type CompletedChildResult =
  | {
      readonly playbookId: DevChildPlaybookId;
      readonly status: 'ok';
      readonly output?: JsonValue;
    }
  | {
      readonly playbookId: DevChildPlaybookId;
      readonly status: 'aborted' | 'error';
      readonly error: CompactError;
    };

export type DevPlaybookOutput =
  | { readonly status: 'discussion-complete' }
  | {
      readonly status: 'complete';
      /** The final child of the selected path: `pr` on a pull-request path. */
      readonly childPlaybookId: 'code' | 'pr';
      /** The successful result of that final child call, when it has one. */
      readonly childOutput?: JsonValue;
    }
  | {
      readonly status: 'child-failed';
      /** The relayed canonical child result that ended the selected path. */
      readonly childResult: CompletedChildResult;
    };

type DevCompletion =
  | { readonly kind: 'discussion-complete' }
  | {
      readonly kind: 'complete';
      readonly childPlaybookId: 'code' | 'pr';
      readonly childOutput?: JsonValue;
    }
  | { readonly kind: 'child-failed'; readonly childResult: CompletedChildResult };

export interface DevInput {
  /** Optional seed for `<run-results>`; absent means no relevant run results. */
  readonly runResults?: string;
}

export interface DevContext {
  readonly runResults: string;
  readonly developmentRequest?: string;
  /** Consumed Analyst Q&A for `<discussion-context>`; empty before any reply. */
  readonly discussionContext: string;
  readonly planningResult?: string;
  readonly pullRequestPath?: DevPullRequestPath;
  readonly decideCommit?: string;
  readonly evaluatedRevision?: string;
  readonly designReport?: ReviewReport;
  readonly branch?: string;
  readonly baseRevision?: string;
  readonly issueSummary?: string;
  readonly lastCodeCommit?: string;
  readonly finalEvaluatedRevision?: string;
  readonly completion?: DevCompletion;
  readonly lastError?: ControlError;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export type DevEvent =
  | { readonly type: 'START_DEV'; readonly developmentRequest: string }
  | {
      readonly type: 'BOSS_REPLY';
      readonly answer: string;
      readonly questionId?: string;
    };

// DEV-1: the item's blockquote, verbatim, with the outer GEARS marker removed.
const PLAN_ANALYSIS_PROMPT = [
  'Plan which playbooks run for this request. The called playbooks do the work.',
  'Read the specs and inspect the repository only as far as the routing choice requires.',
  'Do not change files or commit while planning or discussing the request.',
  'If the request names a GitHub issue, read the issue and its comments with `gh issue view --comments` and the issue number.',
  '',
  'For authorized work, choose CODE if existing decisions and spec items settle the design. Choose DECIDE then CODE if the work depends on an open or contradicted design decision. The size of the change does not determine the path.',
  'Use `code via pull request` or `decide then code via pull request` by default when the repository has a remote, including when the request names no issue and says nothing about publication.',
  'Use `code` or `decide then code` only when Boss requests local work or the repository has no remote.',
  'A PR path creates a delivery branch, opens or reuses its matching pull request and merges on green. If Boss asks to hold the merge or update an existing PR that this route cannot deliver, ask which route is authorized before branching. For PR delivery, resolve the GitHub repository and its default base read-only. Check access and which commits branching at the current HEAD would publish.',
  'If the destination is ambiguous, the remote is unsupported, the default base or local HEAD is missing, or access is unavailable, name the obstacle and ask which viable route Boss wants. If publication would include pre-existing commits outside the request, identify those commits and ask whether to include them or take another route.',
  '',
  'Ask one short question only when the answer determines the workflow path, delivery destination, authorized scope of commits, or whether Boss wants work. State the alternatives and any obstacle. Leave design choices to DECIDE and implementation choices to CODE.',
  'A question or exploratory discussion alone authorizes no repository work. Choose `discussion complete` only after a Boss reply settles that no repository work should follow.',
  'A reply that chooses a path asks Boss nothing. A reply that asks Boss chooses no path.',
  '',
  'Give the chosen path and a planning note of at most ten lines. Name the decisions and spec items that settle the work or the open point DECIDE must settle, the scope, the delivery destination (GitHub repository and default base) or reason for local work, and any facts from a named issue and its comments the playbooks need.',
  'Leave design, proposals, implementation instructions and file-level findings to the called playbooks.',
  'Consult @specs/map.md for relevant context and @specs/meta.md for spec requirements, if needed.',
  '',
  '> Original request: <development-request>',
  '> Prior discussion: <discussion-context>',
  '> Run results: <run-results>',
].join('\n');

const NEEDS_BOSS_REPLY_DESCRIPTION =
  "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

// DEV-1 local result contract: the authored `Results:` bullets in declared
// order, plus the universal Boss-reply suspension.
const PLAN_ANALYSIS_RESULT = {
  discussionComplete:
    'After a Boss reply that settles that no repository work should follow, Analyst concluded the discussion; dev completes without a child call or repository change.',
  code: 'Analyst chose local CODE for a settled design because Boss requested local work or the repository has no remote. Output shall include `planningResult: <verbatim final text>`.',
  decideThenCode:
    'Analyst chose local DECIDE then CODE for an open or contradicted design decision because Boss requested local work or the repository has no remote. Output shall include `planningResult: <verbatim final text>`.',
  codeViaPullRequest:
    'Analyst chose CODE for a settled design and identified the GitHub repository and default base for authorized PR delivery. Output shall include `planningResult: <verbatim final text>`.',
  decideThenCodeViaPullRequest:
    'Analyst chose DECIDE then CODE for an open or contradicted design decision and identified the GitHub repository and default base for authorized PR delivery. Output shall include `planningResult: <verbatim final text>`.',
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

// Every child request starts with the accepted planning context.
const PLANNED_CALL_TEMPLATE = [
  '> Original request: <development-request>',
  '> Prior discussion: <discussion-context>',
  '> Planning result: <planning-result>',
] as const;

const DECIDE_CALL_TEMPLATE = [
  ...PLANNED_CALL_TEMPLATE,
  '> Use: The decision will guide implementation. Corrections whose intent is already settled can go in the first implementation task. A missing, wrong or contradictory decision blocks implementation.',
] as const;

const DELIVERY_SCOPE = '> Delivery scope: <delivery-scope>';
const CODE_REQUIREMENTS = [
  DELIVERY_SCOPE,
  '> Implementation requirement: Create or continue an IR for this change, even for a single task.',
  '> Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.',
] as const;
const CODE_CALL_TEMPLATE = [...PLANNED_CALL_TEMPLATE, ...CODE_REQUIREMENTS] as const;

// DEV-4.
const CODE_AFTER_DECIDE_CALL_TEMPLATE = [
  ...PLANNED_CALL_TEMPLATE,
  '> DECIDE commit: <decide-commit>',
  '> Evaluated revision: <evaluated-revision>',
  '> Design corrections: If a design report accompanies this request, record every remaining correction in the IR and settle it in the first implementation task. Require independent verification of the corrections at that commit and at the final evaluated revision.',
  ...CODE_REQUIREMENTS,
] as const;

// DEV-6.
const PULL_REQUEST_CALL_TEMPLATE = [
  ...PLANNED_CALL_TEMPLATE,
  '> Issue summary: <issue-summary>',
  '> Branch: <branch>',
  '> Base revision: <base-revision>',
  DELIVERY_SCOPE,
  '> CODE commit: <last-code-commit>',
  '> CODE review: passed',
  '> Evaluated revision: <final-evaluated-revision>',
] as const;

const STATE_DESCRIPTIONS = {
  ready: 'Waiting for a development request.',
  planAnalysis: 'Analyst chooses the development path and delivery destination.',
  awaitBossReply: "Waiting for Boss to answer the acting agent's question.",
  createBranch:
    'The BRANCH playbook prepares the branch for the pull-request delivery path.',
  callCode: 'The CODE playbook implements the planned development path.',
  callDecide:
    'The DECIDE playbook settles the decision the planned development path requires.',
  callCodeAfterDecide:
    'The CODE playbook implements the development path DECIDE settled.',
  openPullRequest:
    'The PR playbook delivers the implemented branch through a pull request.',
  failed:
    'DEV failed outside a child result contract and waits for a new development request.',
  discussionComplete:
    'After a Boss reply, the planning discussion concluded with no child call or repository change.',
  done: "The selected development path completed with its final child playbook's successful result.",
  reportedChildFailure:
    "DEV ended by relaying a child playbook's authored abort, failure, or result that did not prove the required success.",
} as const;

type DevStateKey = keyof typeof STATE_DESCRIPTIONS;

function playbookMeta<const Key extends DevStateKey>(stateId: Key) {
  return {
    playbook: { stateId, description: STATE_DESCRIPTIONS[stateId] },
  } as const;
}

function roleMeta<const Key extends DevStateKey>(stateId: Key, role: DevRole) {
  return {
    playbook: { stateId, description: STATE_DESCRIPTIONS[stateId], role },
  } as const;
}

function terminalMeta<const Key extends DevStateKey>(
  stateId: Key,
  terminal: 'success' | 'failure',
) {
  return {
    playbook: { stateId, description: STATE_DESCRIPTIONS[stateId], terminal },
  } as const;
}

const PLAN_ANALYSIS_QUESTION: PendingBossQuestionParams = {
  resumeStateId: 'planAnalysis',
  sourceItem: 'DEV-1',
  asker: { kind: 'role', roleId: 'analyst' },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

// ---------------------------------------------------------------------------
// Player output (DEV-1), narrowed structurally from an unknown done event.

function playerOutputOf(event: unknown): Record<string, unknown> | undefined {
  if (!isRecord(event)) return undefined;
  return isRecord(event.output) ? event.output : undefined;
}

function hasGuard(event: unknown, guard: PlayerOutput['guard']): boolean {
  return playerOutputOf(event)?.guard === guard;
}

function outputText(event: unknown, field: string): string | undefined {
  const value = playerOutputOf(event)?.[field];
  return isNonEmptyString(value) ? value : undefined;
}

function plannedPath(
  guard: 'code' | 'decideThenCode' | 'codeViaPullRequest' | 'decideThenCodeViaPullRequest',
): (args: { event: unknown }) => boolean {
  return ({ event }) =>
    hasGuard(event, guard) && outputText(event, 'planningResult') !== undefined;
}

// Discussion complete is available only after a Boss reply: the Analyst
// invocation that returns it must have been resumed with Boss's answer.
function discussionCompleteAfterBossReply({
  context,
  event,
}: {
  context: DevContext;
  event: unknown;
}): boolean {
  return (
    hasGuard(event, 'discussionComplete') &&
    context.pendingBossQuestion !== undefined &&
    isNonEmptyString(context.bossReply)
  );
}

function needsBossReplyWithQuestion({ event }: { event: unknown }): boolean {
  return (
    hasGuard(event, 'needsBossReply') && outputText(event, 'question') !== undefined
  );
}

function needsBossReplyWithoutQuestion({ event }: { event: unknown }): boolean {
  return (
    hasGuard(event, 'needsBossReply') && outputText(event, 'question') === undefined
  );
}

// ---------------------------------------------------------------------------
// Child outputs, read only from each child's canonical structured result and
// checked against the packaged public output interfaces.

function childOutputOf(event: unknown): PlaybookOutput {
  return isRecord(event) ? (event.output as PlaybookOutput) : undefined;
}

function childErrorOf(event: unknown): unknown {
  return isRecord(event) ? event.error : undefined;
}

interface BranchSuccess {
  readonly branch: string;
  readonly baseRevision: string;
  readonly issueSummary: string;
}

function branchSuccessOf(value: unknown): BranchSuccess | undefined {
  if (
    !isRecord(value) ||
    value.status !== 'branched' ||
    !isNonEmptyString(value.branch) ||
    !isRevision(value.baseRevision) ||
    !isNonEmptyString(value.issueSummary)
  ) {
    return undefined;
  }
  return {
    branch: value.branch,
    baseRevision: value.baseRevision,
    issueSummary: value.issueSummary,
  };
}

const GIT_OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function isRevision(value: unknown): value is string {
  return typeof value === 'string' && GIT_OID.test(value);
}

function hasExactFields(record: Record<string, unknown>, ...fields: string[]): boolean {
  return Object.keys(record).length === fields.length && fields.every((key) => Object.hasOwn(record, key));
}

function conditionalReport(
  verdict: Record<string, unknown>,
  evaluatedRevision: string,
): ReviewReport | undefined {
  const { sourceReviewId, reviewerOutput } = verdict;
  if (
    verdict.status !== 'ready-with-findings' ||
    !hasExactFields(verdict, 'status', 'sourceReviewId', 'reviewerOutput') ||
    typeof sourceReviewId !== 'string' || !SOURCE_ID.test(sourceReviewId) ||
    !isNonEmptyString(reviewerOutput)
  ) return undefined;
  return { sourceReviewId, evaluatedRevision, reviewerOutput };
}

interface DecideSuccess {
  readonly decideCommit: string;
  readonly evaluatedRevision: string;
  readonly designReport?: ReviewReport;
}

function decideSuccessOf(value: unknown): DecideSuccess | undefined {
  if (!isRecord(value)) return undefined;
  const { decideCommit, evaluatedRevision, ...verdict } = value;
  if (!isRevision(decideCommit) || !isRevision(evaluatedRevision)) return undefined;
  if (hasExactFields(verdict, 'noUnsettledFindings') && verdict.noUnsettledFindings === true) {
    return { decideCommit, evaluatedRevision };
  }
  const designReport = conditionalReport(verdict, evaluatedRevision);
  return designReport && { decideCommit, evaluatedRevision, designReport };
}

interface CodeSuccess {
  readonly lastCodeCommit: string;
  readonly finalEvaluatedRevision: string;
}

function codeSuccessOf(value: unknown, design?: ReviewReport): CodeSuccess | undefined {
  if (!isRecord(value)) return undefined;
  const { lastCodeCommit, finalEvaluatedRevision, verifiedDesign, ...verdict } = value;
  if (
    !isRevision(lastCodeCommit) ||
    !isRevision(finalEvaluatedRevision) ||
    !hasExactFields(verdict, 'status', 'allReviewsPassed') ||
    verdict.status !== 'complete' ||
    verdict.allReviewsPassed !== true
  ) return undefined;
  if (design) {
    if (
      !isRecord(verifiedDesign) ||
      !hasExactFields(verifiedDesign, 'sourceReviewId', 'designRevision', 'firstImplementationCommit') ||
      verifiedDesign.sourceReviewId !== design.sourceReviewId ||
      verifiedDesign.designRevision !== design.evaluatedRevision ||
      !isRevision(verifiedDesign.firstImplementationCommit)
    ) return undefined;
  } else if (Object.hasOwn(value, 'verifiedDesign')) {
    return undefined;
  }
  return { lastCodeCommit, finalEvaluatedRevision };
}

function prSucceeded({ event }: { event: unknown }): boolean {
  const output = childOutputOf(event);
  return (
    isRecord(output) &&
    output.status === 'merged' &&
    isNonEmptyString(output.pullRequest) &&
    isNonEmptyString(output.pullRequestUrl) &&
    typeof output.localDefaultUpdated === 'boolean'
  );
}

function branchSucceededFor(
  path: DevPullRequestPath,
): (args: { context: DevContext; event: unknown }) => boolean {
  return ({ context, event }) =>
    context.pullRequestPath === path &&
    branchSuccessOf(childOutputOf(event)) !== undefined;
}

function decideSucceeded({ event }: { event: unknown }): boolean {
  return decideSuccessOf(childOutputOf(event)) !== undefined;
}

function codeSucceededOnPullRequestPath({
  context,
  event,
}: {
  context: DevContext;
  event: unknown;
}): boolean {
  return (
    context.pullRequestPath !== undefined &&
    codeSuccessOf(childOutputOf(event), context.designReport) !== undefined
  );
}

function codeSucceededOnPlainPath({
  context,
  event,
}: {
  context: DevContext;
  event: unknown;
}): boolean {
  return (
    context.pullRequestPath === undefined &&
    codeSuccessOf(childOutputOf(event), context.designReport) !== undefined
  );
}

// ---------------------------------------------------------------------------
// Authored rejected child results.

export function authoredChildResult(
  error: unknown,
  expectedPlaybookId: string,
): PlaybookCallResult | undefined {
  if (!(error instanceof Error)) return undefined;
  try {
    const result = validatePlaybookCallResult(
      (error as Error & { result?: unknown }).result,
      expectedPlaybookId,
    );
    return result.status !== 'ok' || result.terminal?.kind === 'failure'
      ? result
      : undefined;
  } catch {
    return undefined;
  }
}

function authoredResultFrom(
  playbookId: DevChildPlaybookId,
): (args: { event: unknown }) => boolean {
  return ({ event }) =>
    authoredChildResult(childErrorOf(event), playbookId) !== undefined;
}

function relayedChildResult(
  event: unknown,
  playbookId: DevChildPlaybookId,
): CompletedChildResult | undefined {
  const result = authoredChildResult(childErrorOf(event), playbookId);
  if (result === undefined) return undefined;
  if (result.status === 'ok') {
    // A child that completed at its own authored failure terminal relays its
    // own output; an absent output is omitted rather than stored.
    return {
      playbookId,
      status: 'ok',
      ...(result.output === undefined ? {} : { output: result.output }),
    };
  }
  const error: CompactError =
    result.error === undefined
      ? {
          name: 'AbortError',
          message: `The ${playbookId} playbook call was aborted.`,
        }
      : { name: result.error.name, message: result.error.message };
  return { playbookId, status: result.status, error };
}

function insufficientChildResult(
  event: unknown,
  playbookId: DevChildPlaybookId,
): CompletedChildResult {
  const output = childOutputOf(event);
  return {
    playbookId,
    status: 'ok',
    ...(output === undefined ? {} : { output }),
  };
}

function normalizedControlError(error: unknown): ControlError {
  if (error instanceof Error) {
    return {
      name: error.name.length > 0 ? error.name : 'Error',
      message: error.message,
      ...(typeof error.stack === 'string' ? { stack: error.stack } : {}),
    };
  }
  return {
    name: 'Error',
    message: typeof error === 'string' ? error : 'Actor failed with a non-Error value.',
  };
}

// ---------------------------------------------------------------------------
// Discussion history and quoted-relay composition.

/** One consumed Analyst question and Boss reply, as relayed discussion. */
export function renderDiscussionExchange(question: string, answer: string): string {
  return `Analyst question: ${question}\nBoss reply: ${answer}`;
}

// Persists the answered pending Q&A pair into the typed discussion context
// before the pending fields are replaced or cleared, so later calls relay it.
function archivedDiscussion(context: DevContext): string {
  if (
    context.pendingBossQuestion === undefined ||
    !isNonEmptyString(context.bossReply)
  ) {
    return context.discussionContext;
  }
  const exchange = renderDiscussionExchange(
    context.pendingBossQuestion.question,
    context.bossReply,
  );
  return context.discussionContext.length > 0
    ? `${context.discussionContext}\n\n${exchange}`
    : exchange;
}

const RELAY_TOKEN = /<[a-z][a-z0-9-]*>/g;

// Quoted-relay composition: an empty value contributes no line, every
// continuation line of a multi-line value is quoted with `> ` (keeping LF/CRLF
// separators), and no quoted line is inserted. Substitution is single-pass and
// literal; a missing value keeps its placeholder literal.
function composeRelay(
  template: readonly string[],
  values: Readonly<Record<string, string | undefined>>,
): string {
  const lines: string[] = [];
  for (const line of template) {
    const tokens = line.match(RELAY_TOKEN) ?? [];
    if (tokens.some((token) => values[token] === '')) continue;
    const composed = line.replace(RELAY_TOKEN, (token) => {
      const value = values[token];
      return value === undefined
        ? token
        : value.replace(/\r?\n/g, (separator) => `${separator}> `);
    });
    lines.push(composed);
  }
  return lines.join('\n');
}

function plannedCallValues(
  context: DevContext,
): Readonly<Record<string, string | undefined>> {
  return {
    '<development-request>': context.developmentRequest,
    '<discussion-context>': context.discussionContext,
    '<planning-result>': context.planningResult,
  };
}

function deliveryScope(context: DevContext): string {
  const scope = ['The entire authorized change.'];
  if (context.baseRevision) {
    scope.push(
      'For this pull request, include the full change from the merge base with the planned target through the candidate, ' +
        `including authorized commits already present at branch creation (${context.baseRevision}).`,
    );
  }
  if (context.decideCommit && context.evaluatedRevision) {
    scope.push(
      `Include the decision commit ${context.decideCommit} and its review fixes through ${context.evaluatedRevision}.`,
    );
  }
  return scope.join(' ');
}

function codeCallText(context: DevContext): string {
  return composeRelay(CODE_CALL_TEMPLATE, {
    ...plannedCallValues(context),
    '<delivery-scope>': deliveryScope(context),
  });
}

function codeAfterDecideCallText(context: DevContext): string {
  return composeRelay(CODE_AFTER_DECIDE_CALL_TEMPLATE, {
    ...plannedCallValues(context),
    '<delivery-scope>': deliveryScope(context),
    '<decide-commit>': context.decideCommit,
    '<evaluated-revision>': context.evaluatedRevision,
  });
}

function pullRequestCallText(context: DevContext): string {
  return composeRelay(PULL_REQUEST_CALL_TEMPLATE, {
    ...plannedCallValues(context),
    '<issue-summary>': context.issueSummary,
    '<branch>': context.branch,
    '<base-revision>': context.baseRevision,
    '<delivery-scope>': deliveryScope(context),
    '<last-code-commit>': context.lastCodeCommit,
    '<final-evaluated-revision>': context.finalEvaluatedRevision,
  });
}

// ---------------------------------------------------------------------------
// Boss entry and reply surfaces.

function startsDev({ event }: { event: DevEvent }): boolean {
  return (
    event.type === 'START_DEV' &&
    typeof event.developmentRequest === 'string' &&
    event.developmentRequest.trim().length > 0
  );
}

function emptyBossReply({ event }: { event: DevEvent }): boolean {
  return (
    event.type === 'BOSS_REPLY' &&
    (typeof event.answer !== 'string' || event.answer.trim().length === 0)
  );
}

function resumableStates<const Id extends ResumableStateId>(
  ids: readonly Id[],
) {
  return ids.map((id) => ({
    guard: ({ context, event }: { context: DevContext; event: DevEvent }) =>
      event.type === 'BOSS_REPLY' &&
      typeof event.answer === 'string' &&
      event.answer.trim().length > 0 &&
      context.pendingBossQuestion?.resumeStateId === id &&
      (event.questionId === undefined || event.questionId === id),
    target: `#${id}` as const,
    reenter: true as const,
    actions: 'rememberBossReply' as const,
  }));
}

// DR-117 annotations on the maintained artifact. Each call state owns its
// action objects so the shared runtime can bind them to that invocation.
const branchDelivery = {
  type: 'playbook.deliveryMilestone',
  params: {
    key: 'branch', meaning: 'Local branch prepared', complete: false,
    identifiers: [
      { name: 'branch', from: 'result', path: ['branch'] },
      { name: 'baseRevision', from: 'result', path: ['baseRevision'] },
    ],
  },
} as const;

function reviewedCode(complete: boolean) {
  return {
    type: 'playbook.deliveryMilestone',
    params: {
      key: 'code', meaning: 'Reviewed local work', complete,
      identifiers: [
        { name: 'finalEvaluatedRevision', from: 'result', path: ['finalEvaluatedRevision'] },
      ],
    },
  } as const;
}

const machineSetup = setup({
  types: {} as {
    context: DevContext;
    events: DevEvent;
    input: DevInput;
    output: DevPlaybookOutput;
  },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
    playbook: fromPromise<PlaybookOutput, PlaybookInput>(async () => {
      throw new Error('playbook actor must be provided by the runner');
    }),
  },
  guards: {
    startsDev,
    emptyBossReply,
    discussionCompleteAfterBossReply,
    codePlanned: plannedPath('code'),
    decideThenCodePlanned: plannedPath('decideThenCode'),
    codeViaPullRequestPlanned: plannedPath('codeViaPullRequest'),
    decideThenCodeViaPullRequestPlanned: plannedPath(
      'decideThenCodeViaPullRequest',
    ),
    needsBossReplyWithQuestion,
    needsBossReplyWithoutQuestion,
    branchSucceededForCode: branchSucceededFor('code'),
    branchSucceededForDecide: branchSucceededFor('decide-then-code'),
    decideSucceeded,
    codeSucceededOnPullRequestPath,
    codeSucceededOnPlainPath,
    authoredBranchResult: authoredResultFrom('branch'),
    authoredDecideResult: authoredResultFrom('decide'),
    authoredCodeResult: authoredResultFrom('code'),
    prSucceeded,
    authoredPrResult: authoredResultFrom('pr'),
  },
  actions: {
    'playbook.deliveryMilestone': (_args, _params: JsonValue) => undefined,
    'playbook.acceptedOutcome': (
      _args,
      _params: {
        readonly source: string;
        readonly target: string;
        readonly acceptedOutcome: string;
      },
    ) => undefined,
    startDev: assign(({ event }) => ({
      developmentRequest:
        event.type === 'START_DEV' ? event.developmentRequest : undefined,
      discussionContext: '',
      planningResult: undefined,
      pullRequestPath: undefined,
      decideCommit: undefined,
      designReport: undefined,
      evaluatedRevision: undefined,
      branch: undefined,
      baseRevision: undefined,
      issueSummary: undefined,
      lastCodeCommit: undefined,
      finalEvaluatedRevision: undefined,
      completion: undefined,
      lastError: undefined,
      pendingBossQuestion: undefined,
      bossReply: undefined,
    })),
    completeDiscussion: assign(({ context }) => ({
      discussionContext: archivedDiscussion(context),
      completion: { kind: 'discussion-complete' } as const,
      pendingBossQuestion: undefined,
      bossReply: undefined,
    })),
    acceptPlainPlan: assign(({ context, event }) => ({
      planningResult: outputText(event, 'planningResult'),
      discussionContext: archivedDiscussion(context),
      pendingBossQuestion: undefined,
      bossReply: undefined,
    })),
    acceptPullRequestPlan: assign(
      ({ context, event }, params: { readonly path: DevPullRequestPath }) => ({
        planningResult: outputText(event, 'planningResult'),
        pullRequestPath: params.path,
        discussionContext: archivedDiscussion(context),
        pendingBossQuestion: undefined,
        bossReply: undefined,
      }),
    ),
    setPendingBossQuestion: assign(
      ({ context, event }, params: PendingBossQuestionParams) => ({
        discussionContext: archivedDiscussion(context),
        pendingBossQuestion: {
          ...params,
          questionId: params.resumeStateId,
          question: outputText(event, 'question') ?? '',
        },
        bossReply: undefined,
      }),
    ),
    rememberBossReply: assign(({ event }) =>
      event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {},
    ),
    clearBossReplyContext: assign({
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
    rememberBranchResult: assign(({ event }) => {
      const success = branchSuccessOf(childOutputOf(event));
      return success === undefined ? {} : { ...success };
    }),
    rememberDecideResult: assign(({ event }) => {
      const success = decideSuccessOf(childOutputOf(event));
      return success === undefined ? {} : { ...success };
    }),
    rememberCodeResult: assign(({ context, event }) => {
      const success = codeSuccessOf(childOutputOf(event), context.designReport);
      return success === undefined ? {} : { ...success };
    }),
    completeWithChildSuccess: assign(
      ({ event }, params: { readonly childPlaybookId: 'code' | 'pr' }) => {
        const output = childOutputOf(event);
        return {
          completion: {
            kind: 'complete',
            childPlaybookId: params.childPlaybookId,
            ...(output === undefined ? {} : { childOutput: output }),
          } as const,
        };
      },
    ),
    completeWithInsufficientResult: assign(
      ({ event }, params: { readonly playbookId: DevChildPlaybookId }) => ({
        completion: {
          kind: 'child-failed',
          childResult: insufficientChildResult(event, params.playbookId),
        } as const,
      }),
    ),
    completeWithAuthoredChildResult: assign(
      ({ event }, params: { readonly playbookId: DevChildPlaybookId }) => {
        const childResult = relayedChildResult(event, params.playbookId);
        return childResult === undefined
          ? {}
          : { completion: { kind: 'child-failed', childResult } as const };
      },
    ),
    rememberActorError: assign(({ event }) => ({
      lastError: normalizedControlError(childErrorOf(event)),
    })),
    rememberMalformedPlayerOutput: assign({
      lastError: {
        name: 'MalformedActorOutput',
        message:
          'Analyst output for DEV-1 did not match an available declared result.',
      },
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
    rememberMalformedBossReply: assign({
      lastError: {
        name: 'MalformedBossReply',
        message: 'BOSS_REPLY carried an empty or whitespace-only answer.',
      },
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
  },
});

export const devMachine = machineSetup.createMachine({
  id: 'dev',
  description:
    'Plans the development path for a request and runs the child playbooks it selects.',
  initial: 'ready',
  context: ({ input }): DevContext => ({
    runResults: typeof input?.runResults === 'string' ? input.runResults : '',
    discussionContext: '',
  }),
  output: ({ context }): DevPlaybookOutput => {
    const completion = context.completion;
    if (completion === undefined) {
      throw new Error('DEV reached a final state without a recorded completion');
    }
    switch (completion.kind) {
      case 'discussion-complete':
        return { status: 'discussion-complete' };
      case 'complete':
        return {
          status: 'complete',
          childPlaybookId: completion.childPlaybookId,
          ...(completion.childOutput === undefined
            ? {}
            : { childOutput: completion.childOutput }),
        };
      case 'child-failed':
        return { status: 'child-failed', childResult: completion.childResult };
    }
  },
  states: {
    ready: {
      id: 'ready',
      description: STATE_DESCRIPTIONS.ready,
      meta: playbookMeta('ready'),
      tags: ['playbook.parked'],
      on: {
        START_DEV: {
          guard: 'startsDev',
          target: 'planAnalysis',
          actions: 'startDev',
        },
      },
    },
    planAnalysis: {
      id: 'planAnalysis',
      description: STATE_DESCRIPTIONS.planAnalysis,
      meta: roleMeta('planAnalysis', 'analyst'),
      tags: ['playbook.busy'],
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'planAnalysis',
          role: 'analyst',
          sourceItem: 'DEV-1',
          prompt: PLAN_ANALYSIS_PROMPT,
          result: PLAN_ANALYSIS_RESULT,
          developmentRequest: context.developmentRequest ?? '',
          discussionContext: context.discussionContext,
          runResults: context.runResults,
          ...(context.pendingBossQuestion === undefined
            ? {}
            : { pendingBossQuestion: context.pendingBossQuestion }),
          ...(context.bossReply === undefined
            ? {}
            : { bossReply: context.bossReply }),
        }),
        onDone: [
          {
            guard: 'needsBossReplyWithQuestion',
            target: 'awaitBossReply',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'planAnalysis',
                  target: 'awaitBossReply',
                  acceptedOutcome: 'needsBossReply',
                },
              },
              { type: 'setPendingBossQuestion', params: PLAN_ANALYSIS_QUESTION },
            ],
          },
          {
            guard: 'needsBossReplyWithoutQuestion',
            target: 'failed',
            actions: 'rememberMalformedPlayerOutput',
          },
          {
            guard: 'discussionCompleteAfterBossReply',
            target: 'discussionComplete',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'planAnalysis',
                  target: 'discussionComplete',
                  acceptedOutcome: 'discussionComplete',
                },
              },
              'completeDiscussion',
            ],
          },
          {
            guard: 'codePlanned',
            target: 'callCode',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'planAnalysis',
                  target: 'callCode',
                  acceptedOutcome: 'code',
                },
              },
              'acceptPlainPlan',
            ],
          },
          {
            guard: 'decideThenCodePlanned',
            target: 'callDecide',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'planAnalysis',
                  target: 'callDecide',
                  acceptedOutcome: 'decideThenCode',
                },
              },
              'acceptPlainPlan',
            ],
          },
          {
            guard: 'codeViaPullRequestPlanned',
            target: 'createBranch',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'planAnalysis',
                  target: 'createBranch',
                  acceptedOutcome: 'codeViaPullRequest',
                },
              },
              { type: 'acceptPullRequestPlan', params: { path: 'code' } },
            ],
          },
          {
            guard: 'decideThenCodeViaPullRequestPlanned',
            target: 'createBranch',
            actions: [
              {
                type: 'playbook.acceptedOutcome',
                params: {
                  source: 'planAnalysis',
                  target: 'createBranch',
                  acceptedOutcome: 'decideThenCodeViaPullRequest',
                },
              },
              {
                type: 'acceptPullRequestPlan',
                params: { path: 'decide-then-code' },
              },
            ],
          },
          {
            target: 'failed',
            actions: 'rememberMalformedPlayerOutput',
          },
        ],
        onError: {
          target: 'failed',
          actions: ['rememberActorError', 'clearBossReplyContext'],
        },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      description: STATE_DESCRIPTIONS.awaitBossReply,
      meta: playbookMeta('awaitBossReply'),
      tags: ['playbook.parked'],
      on: {
        BOSS_REPLY: [
          {
            guard: 'emptyBossReply',
            target: 'failed',
            actions: 'rememberMalformedBossReply',
          },
          ...resumableStates(['planAnalysis']),
        ],
        START_DEV: {
          guard: 'startsDev',
          target: 'planAnalysis',
          actions: 'startDev',
        },
      },
    },
    createBranch: {
      id: 'createBranch',
      description: STATE_DESCRIPTIONS.createBranch,
      meta: playbookMeta('createBranch'),
      tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }): PlaybookInput => ({
          stateId: 'createBranch',
          sourceItem: 'DEV-5',
          playbookId: 'branch',
          text: composeRelay(PLANNED_CALL_TEMPLATE, plannedCallValues(context)),
        }),
        onDone: [
          {
            guard: 'branchSucceededForCode',
            target: 'callCode',
            actions: ['rememberBranchResult', branchDelivery],
          },
          {
            guard: 'branchSucceededForDecide',
            target: 'callDecide',
            actions: ['rememberBranchResult', branchDelivery],
          },
          {
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithInsufficientResult',
              params: { playbookId: 'branch' },
            },
          },
        ],
        onError: [
          {
            guard: 'authoredBranchResult',
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithAuthoredChildResult',
              params: { playbookId: 'branch' },
            },
          },
          { target: 'failed', actions: 'rememberActorError' },
        ],
      },
    },
    callCode: {
      id: 'callCode',
      description: STATE_DESCRIPTIONS.callCode,
      meta: playbookMeta('callCode'),
      tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }): PlaybookInput => ({
          stateId: 'callCode',
          sourceItem: 'DEV-2',
          playbookId: 'code',
          text: codeCallText(context),
        }),
        onDone: [
          {
            guard: 'codeSucceededOnPullRequestPath',
            target: 'openPullRequest',
            actions: ['rememberCodeResult', reviewedCode(false)],
          },
          {
            guard: 'codeSucceededOnPlainPath',
            target: 'done',
            actions: [
              { type: 'completeWithChildSuccess', params: { childPlaybookId: 'code' } },
              reviewedCode(true),
            ],
          },
          {
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithInsufficientResult',
              params: { playbookId: 'code' },
            },
          },
        ],
        onError: [
          {
            guard: 'authoredCodeResult',
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithAuthoredChildResult',
              params: { playbookId: 'code' },
            },
          },
          { target: 'failed', actions: 'rememberActorError' },
        ],
      },
    },
    callDecide: {
      id: 'callDecide',
      description: STATE_DESCRIPTIONS.callDecide,
      meta: playbookMeta('callDecide'),
      tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }): PlaybookInput => ({
          stateId: 'callDecide',
          sourceItem: 'DEV-3',
          playbookId: 'decide',
          text: composeRelay(DECIDE_CALL_TEMPLATE, plannedCallValues(context)),
        }),
        onDone: [
          {
            guard: 'decideSucceeded',
            target: 'callCodeAfterDecide',
            actions: 'rememberDecideResult',
          },
          {
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithInsufficientResult',
              params: { playbookId: 'decide' },
            },
          },
        ],
        onError: [
          {
            guard: 'authoredDecideResult',
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithAuthoredChildResult',
              params: { playbookId: 'decide' },
            },
          },
          { target: 'failed', actions: 'rememberActorError' },
        ],
      },
    },
    callCodeAfterDecide: {
      id: 'callCodeAfterDecide',
      description: STATE_DESCRIPTIONS.callCodeAfterDecide,
      meta: playbookMeta('callCodeAfterDecide'),
      tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }): PlaybookInput => ({
          stateId: 'callCodeAfterDecide',
          sourceItem: 'DEV-4',
          playbookId: 'code',
          text: encodeReviewHandoff('code', codeAfterDecideCallText(context),
            context.designReport && { kind: 'design', report: context.designReport }),
        }),
        onDone: [
          {
            guard: 'codeSucceededOnPullRequestPath',
            target: 'openPullRequest',
            actions: ['rememberCodeResult', reviewedCode(false)],
          },
          {
            guard: 'codeSucceededOnPlainPath',
            target: 'done',
            actions: [
              { type: 'completeWithChildSuccess', params: { childPlaybookId: 'code' } },
              reviewedCode(true),
            ],
          },
          {
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithInsufficientResult',
              params: { playbookId: 'code' },
            },
          },
        ],
        onError: [
          {
            guard: 'authoredCodeResult',
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithAuthoredChildResult',
              params: { playbookId: 'code' },
            },
          },
          { target: 'failed', actions: 'rememberActorError' },
        ],
      },
    },
    openPullRequest: {
      id: 'openPullRequest',
      description: STATE_DESCRIPTIONS.openPullRequest,
      meta: { playbook: { ...playbookMeta('openPullRequest').playbook, delivery: { relay: true } } },
      tags: ['playbook.suspended'],
      invoke: {
        src: 'playbook',
        input: ({ context }): PlaybookInput => ({
          stateId: 'openPullRequest',
          sourceItem: 'DEV-6',
          playbookId: 'pr',
          text: pullRequestCallText(context),
        }),
        onDone: [
          {
            guard: 'prSucceeded',
            target: 'done',
            actions: {
              type: 'completeWithChildSuccess',
              params: { childPlaybookId: 'pr' },
            },
          },
          {
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithInsufficientResult',
              params: { playbookId: 'pr' },
            },
          },
        ],
        onError: [
          {
            guard: 'authoredPrResult',
            target: 'reportedChildFailure',
            actions: {
              type: 'completeWithAuthoredChildResult',
              params: { playbookId: 'pr' },
            },
          },
          { target: 'failed', actions: 'rememberActorError' },
        ],
      },
    },
    failed: {
      id: 'failed',
      description: STATE_DESCRIPTIONS.failed,
      meta: playbookMeta('failed'),
      tags: ['playbook.parked'],
      on: {
        START_DEV: {
          guard: 'startsDev',
          target: 'planAnalysis',
          actions: 'startDev',
        },
      },
    },
    discussionComplete: {
      id: 'discussionComplete',
      type: 'final',
      description: STATE_DESCRIPTIONS.discussionComplete,
      meta: terminalMeta('discussionComplete', 'success'),
    },
    done: {
      id: 'done',
      type: 'final',
      description: STATE_DESCRIPTIONS.done,
      meta: terminalMeta('done', 'success'),
    },
    reportedChildFailure: {
      id: 'reportedChildFailure',
      type: 'final',
      description: STATE_DESCRIPTIONS.reportedChildFailure,
      meta: terminalMeta('reportedChildFailure', 'failure'),
    },
  },
});

export default devMachine;
