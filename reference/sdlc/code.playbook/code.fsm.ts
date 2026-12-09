// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
//
// FSM object artifact compiled from ./code.gears.md by gears2fsm.
// It declares only the machine, its actor contracts, and typed inputs; the
// linked runtime supplies the `player` and `playbook` actor implementations.

import { assign, fromPromise, setup } from 'xstate';
import {
  decodeReviewHandoff,
  encodeReviewHandoff,
  validatePlaybookCallResult,
  type ReviewHandoff,
  type ReviewReport,
} from '@sublang/playbook/xstate-runtime';
import type { PlaybookCallResult } from '@sublang/playbook/runtime';

// ---------------------------------------------------------------------------
// Shared JSON value type (exact readonly variance of the shared boundary)
// ---------------------------------------------------------------------------

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

// ---------------------------------------------------------------------------
// Identities
// ---------------------------------------------------------------------------

/** Canonical lowercase local id of the source role Coder. */
export type CodeRole = 'coder';

/** One role-id array per parallel group; CODE declares no parallel group. */
export const concurrentRoleSets: readonly (readonly CodeRole[])[] = [];

/** Delegated-player working leaves (CODE-1, CODE-2). */
export type WorkingStateId = 'firstPhase' | 'irTaskPhase';

/** Working leaves that may suspend for, and resume from, a Boss reply. */
export type ResumableStateId = WorkingStateId;

/** Root `BOSS_INTERRUPT` targets. */
export type JumpableStateId = WorkingStateId;

/** The one nested `review` call state (CODE-3). */
export type ReviewStateId = 'reviewIntent';

export type CodeSourceItem = 'CODE-1' | 'CODE-2' | 'CODE-3';

/** The accepted phase outcome whose `review` call decides the next step. */
export type PhaseOutcome =
  | 'directCommit'
  | 'irCommit'
  | 'moreTasks'
  | 'finalTask';

/** The literal nested-call target shared by both call states and guards. */
const REVIEW_PLAYBOOK_ID = 'review';

// ---------------------------------------------------------------------------
// Boss-reply suspension (scalar form: one active player task at a time)
// ---------------------------------------------------------------------------

export interface PendingBossQuestion {
  readonly questionId: ResumableStateId;
  readonly resumeStateId: ResumableStateId;
  readonly sourceItem: 'CODE-1' | 'CODE-2';
  readonly asker: { readonly kind: 'role'; readonly roleId: CodeRole };
  readonly question: string;
}

// ---------------------------------------------------------------------------
// Delegated player actor contract
// ---------------------------------------------------------------------------

interface PlayerInputBase {
  readonly role: CodeRole;
  /** The source item's full final prompt, verbatim. */
  readonly prompt: string;
  /** This state's local result contract: guard name → description. */
  readonly result: Readonly<Record<string, string>>;
  /** `<caller-input>`: the caller's complete coding request. */
  readonly callerInput?: string;
  /** `<run-results>`: relevant run results; empty when none were supplied. */
  readonly runResults: string;
  /** Quoted while the first actual implementation commit still owes these findings. */
  readonly designFindings?: string;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export interface FirstPhasePlayerInput extends PlayerInputBase {
  readonly stateId: 'firstPhase';
  readonly sourceItem: 'CODE-1';
}

export interface IrTaskPhasePlayerInput extends PlayerInputBase {
  readonly stateId: 'irTaskPhase';
  readonly sourceItem: 'CODE-2';
  /** `<ir-number>`: the IR whose next unfinished task this phase implements. */
  readonly irNumber?: string;
}

export type PlayerInput = FirstPhasePlayerInput | IrTaskPhasePlayerInput;

export type PlayerOutput<IrReference extends string | number = string | number> =
  | {
      readonly guard: 'directCommit';
      readonly coderOutput: string;
      readonly latestCommit: string;
    }
  | {
      readonly guard: 'irCommit';
      readonly coderOutput: string;
      readonly latestCommit: string;
      readonly irNumber: IrReference;
    }
  | {
      readonly guard: 'moreTasks';
      readonly coderOutput: string;
      readonly latestCommit: string;
      readonly irNumber: IrReference;
      readonly irTask: IrReference;
    }
  | {
      readonly guard: 'finalTask';
      readonly coderOutput: string;
      readonly latestCommit: string;
      readonly irNumber: IrReference;
      readonly irTask: IrReference;
    }
  | { readonly guard: 'needsBossReply'; readonly question: string };

// ---------------------------------------------------------------------------
// Nested playbook actor contract
// ---------------------------------------------------------------------------

export interface PlaybookInput {
  readonly stateId: ReviewStateId;
  readonly sourceItem: 'CODE-3';
  readonly playbookId: typeof REVIEW_PLAYBOOK_ID;
  readonly text: string;
}

/** A successful call yields the child's own JSON-safe machine output. */
export type PlaybookOutput = JsonValue | undefined;

/** Clean approval from REVIEW. */
export interface ReviewPassOutput {
  readonly noUnsettledFindings: true;
  readonly evaluatedRevision: string;
  readonly verifiedDesign?: VerifiedDesign;
}

type VerifiedDesign = {
  readonly sourceReviewId: string;
  readonly designRevision: string;
  readonly firstImplementationCommit: string;
};

interface ApprovedReview {
  readonly evaluatedRevision: string;
  readonly verifiedDesign?: VerifiedDesign;
  readonly implementationFindings?: Pick<ReviewReport, 'sourceReviewId' | 'reviewerOutput'>;
}

export interface CompactError {
  readonly name: string;
  readonly message: string;
}

export interface ErrorRecord {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
}

/** Sanitized completed-result evidence of the `review` call that ended CODE. */
export type CompletedReviewResult =
  | {
      readonly playbookId: typeof REVIEW_PLAYBOOK_ID;
      readonly status: 'ok';
      readonly output?: JsonValue;
    }
  | {
      readonly playbookId: typeof REVIEW_PLAYBOOK_ID;
      readonly status: 'aborted' | 'error';
      readonly error: CompactError;
    };

// ---------------------------------------------------------------------------
// Machine input, context, events, and output
// ---------------------------------------------------------------------------

/** Public output interface of the packaged builtin `code`. */
export type CodeOutput =
  | {
      readonly status: 'complete';
      readonly lastCodeCommit: string;
      readonly finalEvaluatedRevision: string;
      readonly allReviewsPassed: true;
      readonly verifiedDesign?: VerifiedDesign;
    }
  | {
      readonly status: 'ready-with-findings';
      readonly lastCodeCommit: string;
      readonly finalEvaluatedRevision: string;
      readonly sourceReviewId: string;
      readonly reviewerOutput: string;
      readonly verifiedDesign?: VerifiedDesign;
    }
  | {
      readonly status: 'review-failed';
      readonly lastCodeCommit: string;
      readonly error: CompactError;
    };

export interface CodeInput {
  /** Optional seed for `<run-results>`; `START_CODE` may supply its own. */
  readonly runResults?: string;
}

export interface CodeContext extends Partial<ApprovedReview> {
  /** `<run-results>`: relevant run results relayed to every phase. */
  readonly runResults: string;
  /** `<caller-input>`: the caller's coding request and relevant context. */
  readonly callerInput?: string;
  readonly designReport?: ReviewReport;
  readonly firstImplementationCommit?: string;
  /** Absent on historical calls already suspended at REVIEW without a declaration. */
  readonly reviewDeclared?: true;
  /** The accepted `latestCommit` of the latest phase: the last `code`-owned commit. */
  readonly codeCommit?: string;
  /** `<code-commits>`: every phase's accepted commit of this run, oldest first. */
  readonly codeCommits: readonly string[];
  /** Derived comma-separated review text; older retained contexts may omit it. */
  readonly codeCommitsText?: string;
  /** `<coder-output>`: Coder's verbatim final text for the latest phase. */
  readonly coderOutput?: string;
  /** `<ir-number>`: the created or continued IR. */
  readonly irNumber?: string;
  /** `<ir-task>`: the IR task the latest IR-task phase implemented. */
  readonly irTask?: string;
  /** The accepted outcome of the latest phase. */
  readonly phaseOutcome?: PhaseOutcome;
  /** Compact failure CODE reports when review did not pass a phase. */
  readonly reviewError?: CompactError;
  /** Sanitized evidence of the review result that ended CODE. */
  readonly reviewEvidence?: CompletedReviewResult;
  readonly lastError?: ErrorRecord;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export type CodeEvent =
  | {
      readonly type: 'START_CODE';
      readonly callerInput: string;
      readonly runResults?: string;
    }
  | { readonly type: 'START_NESTED_CODE'; readonly wire: string }
  | { readonly type: 'BOSS_INTERRUPT'; readonly targetId: JumpableStateId }
  | {
      readonly type: 'BOSS_REPLY';
      readonly answer: string;
      readonly questionId?: ResumableStateId;
    };

// ---------------------------------------------------------------------------
// Prompts and result contracts (verbatim from code.gears.md)
// ---------------------------------------------------------------------------

const FIRST_PHASE_PROMPT = [
  'First determine whether the request starts a new change intent or continues an existing IR with unfinished work.',
  'If the request may continue an existing IR but does not identify it unambiguously, ask Boss before changing files.',
  '',
  'Treat standalone documentation or status maintenance that does not implement an identified unfinished IR task as a new change intent, even when it refers to an IR with no unfinished task.',
  'Do not invent or reopen an IR task, claim unperformed work complete, or infer an owner decision not supplied by the caller.',
  '',
  'For a new change intent, assess whether it can be completed well in one commit.',
  'When the caller requires an IR for this change, as DEV does, create one even for a single task. Without that requirement, implement a one-commit change directly and create an IR for a larger change.',
  'When creating an IR, add it under @specs/intents, size each task to one commit, and leave implementation to the task phases. Name the required checks in Verification as runnable commands or reproducible procedures.',
  'For a direct change, update the affected specs and keep @specs/map.md accurate.',
  'Plan affected spec updates before, with, or after their corresponding code changes, either as standalone IR tasks or as explicit work within related tasks.',
  '',
  'For an existing IR with unfinished work, read the identified IR and implement exactly its next unfinished task, including corresponding tests or specs if any.',
  'Do not implement a later task in this phase.',
  "Mark the IR's progress and deliverables when relevant.",
  "After implementing an IR task, identify it and state whether any IR task still has unfinished Coder work; if so identify the next unfinished task, otherwise state this was the final IR task's Coder work.",
  'Report pending independent REVIEW, owner acceptance and later delivery/workshop steps separately; they imply an unfinished IR task only when the IR assigns that work to a remaining task.',
  'Report only what the IR and completed work establish, in ordinary prose without a required marker.',
  'If the IR will be finished after this phase, double-check that all acceptance criteria are met.',
  '',
  'Consult @specs/map.md for relevant context and @specs/meta.md for spec requirements, if needed.',
  '',
  'Keep to the original intent and follow what it asks.',
  "Preserve unrelated staged, unstaged and untracked changes. Build on Boss's changes where the task requires them and name the paths your commit carries. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.",
  '',
  "If this phase creates an IR, record every supplied design finding in the IR and assign settlement to its first implementation task. If this phase implements a direct change or an IR task, settle every design finding supplied for this phase. Identify each correction's location or the evidence that the condition already holds in the implementation commit, and report each disposition in your final output.",
  '',
  'For a direct change, run the applicable checks or explain why none applies. For the final IR task, execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later delivery milestones pending until they occur.',
  "In the direct or final phase of a CI repair, also execute the original change's relayed checks and retain its IR reference in the verification record. A completed original IR stays closed. A repair that fits one direct phase needs no repair IR.",
  'Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.',
  'Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.',
  'If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.',
  'Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.',
  'After the answer allows completion, make exactly one phase-owned commit.',
  'When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.',
  'Make the commit message explain concisely what changed and why, including relevant verification.',
  'Identify every new commit you make.',
  'Credit every AI that contributed to this commit: Coder <coder-llm>.',
  '',
  '> Original request: <caller-input>',
  '> Inherited design findings: <design-findings>',
  '> Run results: <run-results>',
].join('\n');

const IR_TASK_PHASE_PROMPT = [
  'Read the identified IR and implement exactly its next unfinished task, including corresponding tests or specs if any.',
  'Do not implement a later task in this phase.',
  "Mark the IR's progress and deliverables when relevant.",
  "After implementing an IR task, identify it and state whether any IR task still has unfinished Coder work; if so identify the next unfinished task, otherwise state this was the final IR task's Coder work.",
  'Report pending independent REVIEW, owner acceptance and later delivery/workshop steps separately; they imply an unfinished IR task only when the IR assigns that work to a remaining task.',
  'Report only what the IR and completed work establish, in ordinary prose without a required marker.',
  'If the IR will be finished after this phase, double-check that all acceptance criteria are met.',
  'The earlier phases of this intent await the one REVIEW that follows its final task; do not ask Boss to review or approve them.',
  '',
  'Keep to the original intent and follow what it asks.',
  "Preserve unrelated staged, unstaged and untracked changes. Build on Boss's changes where the task requires them and name the paths your commit carries. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.",
  '',
  "If this phase creates an IR, record every supplied design finding in the IR and assign settlement to its first implementation task. If this phase implements a direct change or an IR task, settle every design finding supplied for this phase. Identify each correction's location or the evidence that the condition already holds in the implementation commit, and report each disposition in your final output.",
  '',
  'For a direct change, run the applicable checks or explain why none applies. For the final IR task, execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later delivery milestones pending until they occur.',
  "In the direct or final phase of a CI repair, also execute the original change's relayed checks and retain its IR reference in the verification record. A completed original IR stays closed. A repair that fits one direct phase needs no repair IR.",
  'Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.',
  'Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.',
  'If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.',
  'Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.',
  'After the answer allows completion, make exactly one phase-owned commit.',
  'When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.',
  'Make the commit message explain concisely what changed and why, including relevant verification.',
  'Identify every new commit you make.',
  'Credit every AI that contributed to this commit: Coder <coder-llm>.',
  '',
  '> Original request: <caller-input>',
  '> IR number: <ir-number>',
  '> Inherited design findings: <design-findings>',
  '> Run results: <run-results>',
].join('\n');

const REVIEW_INTENT_TEMPLATE = [
  '> Original intent: <caller-input>',
  '> Review scope: every commit of this coding intent, namely <code-commits>, and its resulting repository state.',
  '> Coder output: <coder-output>',
  '',
  '> IR number: <ir-number>',
].join('\n');

const NEEDS_BOSS_REPLY_DESCRIPTION =
  "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

const FIRST_PHASE_RESULT = {
  directCommit:
    "Coder completed a one-commit change with no requirement to use an IR for this change, including standalone documentation or status maintenance that does not implement an identified unfinished IR task (even when it refers to an IR with no unfinished task). Every required check has a recorded passing result on inputs matching the commit, or Coder explains why none applies. The commit message and report record the commands or procedures and results, including the inherited checks and original IR reference when supplied for a CI repair. If inherited design findings are supplied for this phase, its commit accounts for every finding with the correction's location or evidence that the stated condition already holds, and Coder's result reports every disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <commit identity>`.",
  irCommit:
    "Coder made one new commit creating an IR with one or more tasks and runnable commands or reproducible procedures in Verification. No task was implemented. If inherited design findings are supplied, the new IR records every obligation and assigns settlement to its first implementation task. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, and `irNumber: <created IR identifier as a nonblank string or a nonnegative JSON safe integer>`.",
  moreTasks:
    "Coder continued an existing IR, implemented exactly its next unfinished task, made its one new commit, and at least one IR task remains unfinished. If inherited design findings are supplied for this phase, its commit accounts for every finding with the correction's location or evidence that the stated condition already holds, and Coder's result reports every disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.",
  finalTask:
    "Coder continued an existing IR and completed its final unfinished task in one new commit. Every required check has a recorded passing result on inputs matching the commit, covering all tests in Verification and any inherited CI-repair checks. The commit message and report identify the IR, commands or procedures, and results, retaining any original IR reference supplied for a repair. If inherited design findings are supplied for this phase, its commit accounts for every finding with the correction's location or evidence that the stated condition already holds, and Coder's result reports every disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.",
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const IR_TASK_PHASE_RESULT = {
  moreTasks:
    "Coder implemented exactly the IR's next unfinished task, made its one new commit, and at least one IR task remains unfinished. If inherited design findings are supplied for this phase, its commit accounts for every finding with the correction's location or evidence that the stated condition already holds, and Coder's result reports every disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.",
  finalTask:
    "Coder continued an existing IR and completed its final unfinished task in one new commit. Every required check has a recorded passing result on inputs matching the commit, covering all tests in Verification and any inherited CI-repair checks. The commit message and report identify the IR, commands or procedures, and results, retaining any original IR reference supplied for a repair. If inherited design findings are supplied for this phase, its commit accounts for every finding with the correction's location or evidence that the stated condition already holds, and Coder's result reports every disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.",
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const STATE_DESCRIPTIONS = {
  ready: 'Waiting for a coding request.',
  checkEntry: 'Checking the nested coding request.',
  firstPhase:
    'Coder runs the first phase: a direct change, a new IR, or an existing IR\'s next unfinished task.',
  irTaskPhase: "Coder implements the next IR task and verifies the completed implementation before REVIEW.",
  reviewIntent: 'REVIEW examines every commit of this coding intent.',
  awaitBossReply: "Waiting for Boss to answer the acting agent's question.",
  failed:
    'CODE parked after a control-plane failure and waits for Boss to restart or resume it.',
  reviewFailed:
    "CODE stopped because review did not pass the intent's commits and reports the failure with its last code-owned commit.",
  done: "CODE completed: the intent's review passed with no unsettled findings.",
  passedWithFindings: 'The implementation is ready for delivery with a follow-up to record.',
} as const;

type StateKey = keyof typeof STATE_DESCRIPTIONS;

const RESUME_METADATA = {
  firstPhase: { sourceItem: 'CODE-1' },
  irTaskPhase: { sourceItem: 'CODE-2' },
} as const satisfies Record<
  ResumableStateId,
  { readonly sourceItem: PendingBossQuestion['sourceItem'] }
>;

const REVIEW_NOT_PASSED: CompactError = {
  name: 'ReviewNotPassed',
  message:
    'The implementation review did not establish readiness for delivery with the required evidence.',
};

// ---------------------------------------------------------------------------
// Structural helpers
// ---------------------------------------------------------------------------

const isRecord = (
  value: unknown,
): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const doneOutputOf = (event: unknown): unknown =>
  isRecord(event) ? event.output : undefined;

const actorErrorOf = (event: unknown): unknown =>
  isRecord(event) ? event.error : undefined;

function retainedIrReference(field: 'irNumber' | 'irTask', value: unknown): string | undefined {
  if (isNonEmptyString(value)) return value;
  const minimum = field === 'irNumber' ? 0 : 1;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
    return undefined;
  }
  const decimal = String(value);
  return field === 'irNumber' ? decimal.padStart(3, '0') : decimal;
}

/** Validate the actor output and return the references CODE carries onward. */
function playerOutputOf(event: unknown): PlayerOutput<string> | undefined {
  const output = doneOutputOf(event);
  if (!isRecord(output)) return undefined;
  const { guard } = output;
  if (guard === 'needsBossReply') {
    return isNonEmptyString(output.question) ? { guard, question: output.question } : undefined;
  }

  const { coderOutput, latestCommit } = output;
  if (!isNonEmptyString(coderOutput) || !isNonEmptyString(latestCommit)) return undefined;
  if (guard === 'directCommit') return { guard, coderOutput, latestCommit };
  if (guard !== 'irCommit' && guard !== 'moreTasks' && guard !== 'finalTask') return undefined;

  const irNumber = retainedIrReference('irNumber', output.irNumber);
  if (irNumber === undefined) return undefined;
  if (guard === 'irCommit') return { guard, coderOutput, latestCommit, irNumber };

  const irTask = retainedIrReference('irTask', output.irTask);
  return irTask === undefined ? undefined : { guard, coderOutput, latestCommit, irNumber, irTask };
}

/**
 * Strict JSON validation: null, booleans, finite numbers, strings, exact
 * arrays, and plain records of enumerable own data properties. Cycle
 * detection tracks only the active recursion path.
 */
function isJsonValue(value: unknown, path: Set<object> = new Set()): value is JsonValue {
  if (value === null) return true;
  switch (typeof value) {
    case 'boolean':
    case 'string':
      return true;
    case 'number':
      return Number.isFinite(value);
    case 'object':
      break;
    default:
      return false;
  }
  const container = value as object;
  if (path.has(container)) return false;
  path.add(container);
  try {
    if (Array.isArray(container)) {
      if (Object.getPrototypeOf(container) !== Array.prototype) return false;
      const keys = Reflect.ownKeys(container);
      if (keys.length !== container.length + 1) return false;
      const lengthDescriptor = Object.getOwnPropertyDescriptor(container, 'length');
      if (
        lengthDescriptor === undefined ||
        lengthDescriptor.configurable !== false ||
        lengthDescriptor.enumerable !== false ||
        lengthDescriptor.value !== container.length
      ) {
        return false;
      }
      for (let index = 0; index < container.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(container, String(index));
        if (
          descriptor === undefined ||
          !descriptor.enumerable ||
          !('value' in descriptor) ||
          !isJsonValue(descriptor.value, path)
        ) {
          return false;
        }
      }
      return true;
    }
    const prototype = Object.getPrototypeOf(container);
    if (prototype !== Object.prototype && prototype !== null) return false;
    for (const key of Reflect.ownKeys(container)) {
      if (typeof key !== 'string') return false;
      const descriptor = Object.getOwnPropertyDescriptor(container, key);
      if (
        descriptor === undefined ||
        !descriptor.enumerable ||
        !('value' in descriptor) ||
        !isJsonValue(descriptor.value, path)
      ) {
        return false;
      }
    }
    return true;
  } finally {
    path.delete(container);
  }
}

/** Normalizes any thrown or malformed value to a JSON-safe error record. */
function errorRecord(value: unknown): ErrorRecord {
  if (value instanceof Error) {
    return {
      name: value.name || 'Error',
      message: value.message,
      ...(typeof value.stack === 'string' ? { stack: value.stack } : {}),
    };
  }
  if (isRecord(value) && typeof value.message === 'string') {
    return {
      name: isNonEmptyString(value.name) ? value.name : 'Error',
      message: value.message,
    };
  }
  return { name: 'Error', message: String(value) };
}

// ---------------------------------------------------------------------------
// Nested `review` results
// ---------------------------------------------------------------------------

const GIT_OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function isRevision(value: unknown): value is string {
  return typeof value === 'string' && GIT_OID.test(value);
}

function hasExactFields(record: Readonly<Record<string, unknown>>, ...fields: string[]): boolean {
  return Object.keys(record).length === fields.length && fields.every((field) => Object.hasOwn(record, field));
}

/** The shared bridge correlates the REVIEW call. Its final receipt owns the revision. */
function reviewPassOf({ context, event }: ContextEventArgs): ApprovedReview | undefined {
  const output = doneOutputOf(event);
  if ((context.phaseOutcome !== 'directCommit' && context.phaseOutcome !== 'finalTask') ||
      !isNonEmptyString(context.codeCommit) || !isRecord(output) || !isRevision(output.evaluatedRevision)) {
    return undefined;
  }
  const { evaluatedRevision, verifiedDesign, ...verdict } = output;
  let witness: VerifiedDesign | undefined;
  if (context.designReport !== undefined) {
    const { sourceReviewId, evaluatedRevision: designRevision } = context.designReport;
    const firstImplementationCommit = context.firstImplementationCommit;
    if (!context.reviewDeclared || !isRevision(firstImplementationCommit) ||
        !isRecord(verifiedDesign) || !hasExactFields(verifiedDesign, 'sourceReviewId', 'designRevision', 'firstImplementationCommit') ||
        verifiedDesign.sourceReviewId !== sourceReviewId || verifiedDesign.designRevision !== designRevision ||
        verifiedDesign.firstImplementationCommit !== firstImplementationCommit) {
      return undefined;
    }
    witness = { sourceReviewId, designRevision, firstImplementationCommit };
  } else if (Object.hasOwn(output, 'verifiedDesign')) {
    return undefined;
  }

  const approval = { evaluatedRevision, ...(witness && { verifiedDesign: witness }) };
  if (verdict.noUnsettledFindings === true && hasExactFields(verdict, 'noUnsettledFindings')) return approval;
  if (context.reviewDeclared && hasExactFields(verdict, 'status', 'reviewKind', 'sourceReviewId', 'reviewerOutput') &&
      verdict.status === 'ready-with-findings' && verdict.reviewKind === 'implementation' &&
      typeof verdict.sourceReviewId === 'string' && SOURCE_ID.test(verdict.sourceReviewId) &&
      isNonEmptyString(verdict.reviewerOutput)) {
    return {
      ...approval,
      implementationFindings: { sourceReviewId: verdict.sourceReviewId, reviewerOutput: verdict.reviewerOutput },
    };
  }
  return undefined;
}

/**
 * Recognizes an authored rejected child result: an aborted or error call, or
 * a child that completed at its own authored failure terminal.
 */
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

/** Compact evidence and reported error for an authored review failure. */
function authoredReviewFailureOf(
  event: unknown,
):
  | { readonly evidence: CompletedReviewResult; readonly error: CompactError }
  | undefined {
  const result = authoredChildResult(actorErrorOf(event), REVIEW_PLAYBOOK_ID);
  if (result === undefined) return undefined;
  if (result.status === 'ok') {
    const description = result.terminal?.description;
    return {
      evidence: {
        playbookId: REVIEW_PLAYBOOK_ID,
        status: 'ok',
        ...(result.output === undefined ? {} : { output: result.output }),
      },
      error: {
        name: 'ReviewFailed',
        message: isNonEmptyString(description)
          ? `review ended at its authored failure terminal: ${description}`
          : 'review ended at its authored failure terminal.',
      },
    };
  }
  const error: CompactError =
    result.error !== undefined
      ? { name: result.error.name, message: result.error.message }
      : { name: 'AbortError', message: 'The review call was aborted.' };
  return {
    evidence: { playbookId: REVIEW_PLAYBOOK_ID, status: result.status, error },
    error,
  };
}

// ---------------------------------------------------------------------------
// Nested call text composition (quoted relays)
// ---------------------------------------------------------------------------

const REVIEW_PLACEHOLDER =
  /<caller-input>|<code-commits>|<coder-output>|<ir-number>/g;

/**
 * Composes review call text in one callback pass per template line: a quoted
 * relay line whose value is empty contributes no line, a multi-line value is
 * quoted line by line, and an absent value keeps its placeholder literal.
 */
function composeReviewText(
  template: string,
  values: Readonly<Record<string, string | undefined>>,
): string {
  const lines: string[] = [];
  for (const line of template.split('\n')) {
    const quoted = line.startsWith('> ');
    const tokens = line.match(REVIEW_PLACEHOLDER) ?? [];
    if (quoted && tokens.some((token) => values[token] === '')) continue;
    lines.push(
      line.replace(REVIEW_PLACEHOLDER, (token: string) => {
        const value = values[token];
        if (value === undefined) return token;
        return quoted ? value.split('\n').join('\n> ') : value;
      }),
    );
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

function reviewHandoff(context: CodeContext): ReviewHandoff | undefined {
  if (context.designReport) {
    if (!context.reviewDeclared || !isRevision(context.firstImplementationCommit)) {
      throw new Error('CODE cannot verify the design without its first implementation receipt');
    }
    return { kind: 'verify-design', report: context.designReport, firstImplementationCommit: context.firstImplementationCommit };
  }
  return context.reviewDeclared ? { kind: 'review-implementation' } : undefined;
}

function pendingDesignFindings(context: CodeContext): string {
  return context.firstImplementationCommit === undefined ? context.designReport?.reviewerOutput ?? '' : '';
}

function newCode(callerInput: string, runResults: string, designReport?: ReviewReport): CodeContext {
  return {
    callerInput,
    runResults,
    designReport,
    codeCommit: undefined,
    codeCommits: [],
    codeCommitsText: '',
    coderOutput: undefined,
    irNumber: undefined,
    irTask: undefined,
    phaseOutcome: undefined,
    firstImplementationCommit: undefined,
    reviewDeclared: undefined,
    evaluatedRevision: undefined,
    reviewError: undefined,
    reviewEvidence: undefined,
    implementationFindings: undefined,
    verifiedDesign: undefined,
    lastError: undefined,
    pendingBossQuestion: undefined,
    bossReply: undefined,
  };
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

type EventArgs = { readonly event: unknown };
type ContextEventArgs = {
  readonly context: CodeContext;
  readonly event: unknown;
};
type MachineArgs = {
  readonly context: CodeContext;
  readonly event: CodeEvent;
};

const acceptsOutcome =
  (outcome: PhaseOutcome) =>
  ({ context, event }: ContextEventArgs): boolean => {
    const output = playerOutputOf(event);
    return output?.guard === outcome && (context.designReport === undefined || outcome === 'irCommit' ||
      isRevision(context.firstImplementationCommit ?? output.latestCommit));
  };

const needsBossReplyWithQuestion = ({ event }: EventArgs): boolean =>
  playerOutputOf(event)?.guard === 'needsBossReply';

const reviewPassed = (args: ContextEventArgs): boolean => {
  const approval = reviewPassOf(args);
  return approval !== undefined && approval.implementationFindings === undefined;
};

const authoredReviewFailure = ({ event }: EventArgs): boolean =>
  authoredReviewFailureOf(event) !== undefined;

const validStartCode = ({ event }: MachineArgs): boolean =>
  event.type === 'START_CODE' &&
  isNonEmptyString(event.callerInput) &&
  (event.runResults === undefined || typeof event.runResults === 'string');

const repliesToPendingQuestion = ({ context, event }: MachineArgs): boolean =>
  event.type === 'BOSS_REPLY' &&
  context.pendingBossQuestion !== undefined &&
  (event.questionId === undefined ||
    event.questionId === context.pendingBossQuestion.questionId);

const emptyBossReply = (args: MachineArgs): boolean =>
  repliesToPendingQuestion(args) &&
  args.event.type === 'BOSS_REPLY' &&
  !isNonEmptyString(args.event.answer);

const INTERRUPT_PRECONDITIONS = {
  firstPhase: (context: CodeContext) => isNonEmptyString(context.callerInput),
  irTaskPhase: (context: CodeContext) =>
    isNonEmptyString(context.callerInput) &&
    isNonEmptyString(context.irNumber),
} as const satisfies Record<JumpableStateId, (context: CodeContext) => boolean>;

// ---------------------------------------------------------------------------
// Transition helpers
// ---------------------------------------------------------------------------

/** One guarded root transition per jumpable state. */
function bossInterrupts<const Ids extends readonly JumpableStateId[]>(
  ids: Ids,
) {
  return ids.map((id) => ({
    guard: ({ context, event }: MachineArgs) =>
      event.type === 'BOSS_INTERRUPT' &&
      event.targetId === id &&
      INTERRUPT_PRECONDITIONS[id](context),
    target: `#${id}` as const,
    reenter: true,
    actions: 'resetForInterrupt' as const,
  }));
}

/** One guarded `BOSS_REPLY` resume transition per suspended working leaf. */
function resumableStates<const Ids extends readonly ResumableStateId[]>(
  ids: Ids,
) {
  return ids.map((id) => ({
    guard: (args: MachineArgs) =>
      repliesToPendingQuestion(args) &&
      args.event.type === 'BOSS_REPLY' &&
      isNonEmptyString(args.event.answer) &&
      args.context.pendingBossQuestion?.resumeStateId === id,
    target: `#${id}` as const,
    reenter: true,
    actions: 'rememberBossReply' as const,
  }));
}

const bossReplyFields = (context: CodeContext) => ({
  ...(context.pendingBossQuestion !== undefined
    ? { pendingBossQuestion: context.pendingBossQuestion }
    : {}),
  ...(context.bossReply !== undefined ? { bossReply: context.bossReply } : {}),
});

const acceptedOutcome = (
  source: WorkingStateId,
  target: string,
  outcome: PhaseOutcome | 'needsBossReply',
) =>
  ({
    type: 'playbook.acceptedOutcome',
    params: { source, target, acceptedOutcome: outcome },
  }) as const;

// A nonfinal phase continues to the next IR task; the direct phase and the
// final task reach the one review. The IR-task leaf reenters itself so its
// player actor restarts for the next task.
const acceptPhaseArm = (
  source: WorkingStateId,
  outcome: PhaseOutcome,
  guard: 'acceptDirectCommit' | 'acceptIrCommit' | 'acceptMoreTasks' | 'acceptFinalTask',
  target: ReviewStateId | 'irTaskPhase',
) =>
  ({
    guard,
    target: `#${target}`,
    ...(target === source ? { reenter: true } : {}),
    actions: [
      acceptedOutcome(source, target, outcome),
      'rememberPhaseCommit',
      'clearBossReplyContext',
    ],
  }) as const;

const suspendArm = (source: WorkingStateId) =>
  ({
    guard: 'needsBossReplyWithQuestion',
    target: '#awaitBossReply',
    actions: [
      acceptedOutcome(source, 'awaitBossReply', 'needsBossReply'),
      { type: 'setPendingBossQuestion', params: { resumeStateId: source } },
    ],
  }) as const;

const malformedPlayerOutputArm = {
  target: '#failed',
  actions: ['rememberMalformedPlayerOutput', 'clearBossReplyContext'],
} as const;

const playerOnError = {
  target: '#failed',
  actions: ['rememberActorError', 'clearBossReplyContext'],
} as const;

const reviewOnError = [
  {
    guard: 'authoredReviewFailure',
    target: '#reviewFailed',
    actions: 'rememberAuthoredReviewFailure',
  },
  { target: '#failed', actions: 'rememberActorError' },
] as const;

const meta = (stateId: StateKey, role?: CodeRole) => ({
  playbook: {
    stateId,
    description: STATE_DESCRIPTIONS[stateId],
    ...(role === undefined ? {} : { role }),
  },
});

const finalMeta = (
  stateId: 'reviewFailed' | 'done' | 'passedWithFindings',
  terminal: 'success' | 'failure',
) => ({
  playbook: {
    stateId,
    description: STATE_DESCRIPTIONS[stateId],
    terminal,
  },
});

// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------

export const codeMachine = setup({
  types: {
    context: {} as CodeContext,
    events: {} as CodeEvent,
    input: {} as CodeInput,
    output: {} as CodeOutput,
  },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
    playbook: fromPromise<PlaybookOutput, PlaybookInput>(async () => {
      throw new Error('playbook actor must be provided by the runner');
    }),
  },
  actions: {
    'playbook.acceptedOutcome': (
      _args,
      _params: {
        readonly source: string;
        readonly target: string;
        readonly acceptedOutcome: string;
      },
    ) => undefined,
    startCode: assign(({ context, event }) =>
      event.type === 'START_CODE'
        ? newCode(event.callerInput, event.runResults ?? context.runResults)
        : {},
    ),
    readNestedCode: assign(({ context, event }) => {
      if (event.type !== 'START_NESTED_CODE') return {};
      try {
        const { request, handoff } = decodeReviewHandoff('code', event.wire);
        if (!isNonEmptyString(request)) throw new Error('The coding request is empty');
        return newCode(request, context.runResults, handoff?.kind === 'design' ? handoff.report : undefined);
      } catch (error) {
        return { ...newCode('', context.runResults), lastError: errorRecord(error) };
      }
    }),
    resetForInterrupt: assign({
      phaseOutcome: undefined,
      evaluatedRevision: undefined,
      reviewDeclared: undefined,
      implementationFindings: undefined,
      verifiedDesign: undefined,
      reviewError: undefined,
      reviewEvidence: undefined,
      lastError: undefined,
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
    rememberPhaseCommit: assign(({ context, event }) => {
      const output = playerOutputOf(event);
      if (output === undefined || output.guard === 'needsBossReply') return {};
      const codeCommits = [...(context.codeCommits ?? []), output.latestCommit];
      return {
        codeCommit: output.latestCommit,
        codeCommits,
        codeCommitsText: codeCommits.join(', '),
        ...(context.designReport && context.firstImplementationCommit === undefined && output.guard !== 'irCommit'
          ? { firstImplementationCommit: output.latestCommit } : {}),
        reviewDeclared: output.guard === 'directCommit' || output.guard === 'finalTask' ? true as const : undefined,
        coderOutput: output.coderOutput,
        phaseOutcome: output.guard,
        irNumber: output.guard === 'directCommit' ? undefined : output.irNumber,
        irTask:
          output.guard === 'moreTasks' || output.guard === 'finalTask'
            ? output.irTask
            : undefined,
        lastError: undefined,
      };
    }),
    setPendingBossQuestion: assign(
      ({ event }, params: { readonly resumeStateId: ResumableStateId }) => {
        const output = playerOutputOf(event);
        if (output?.guard !== 'needsBossReply') return {};
        const pendingBossQuestion: PendingBossQuestion = {
          questionId: params.resumeStateId,
          resumeStateId: params.resumeStateId,
          sourceItem: RESUME_METADATA[params.resumeStateId].sourceItem,
          asker: { kind: 'role', roleId: 'coder' },
          question: output.question,
        };
        return { pendingBossQuestion, bossReply: undefined, lastError: undefined };
      },
    ),
    rememberBossReply: assign(({ event }) =>
      event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {},
    ),
    clearBossReplyContext: assign({
      pendingBossQuestion: undefined,
      bossReply: undefined,
    }),
    rememberReviewPass: assign((args) => ({ ...reviewPassOf(args), lastError: undefined })),
    rememberReviewNotPassed: assign(({ event }) => {
      const output = doneOutputOf(event);
      const reviewEvidence: CompletedReviewResult = {
        playbookId: REVIEW_PLAYBOOK_ID,
        status: 'ok',
        ...(isJsonValue(output) ? { output } : {}),
      };
      return { reviewEvidence, reviewError: REVIEW_NOT_PASSED, lastError: undefined };
    }),
    rememberAuthoredReviewFailure: assign(({ event }) => {
      const failure = authoredReviewFailureOf(event);
      return failure === undefined
        ? {}
        : {
            reviewEvidence: failure.evidence,
            reviewError: failure.error,
            lastError: undefined,
          };
    }),
    rememberActorError: assign(({ event }) => ({
      lastError: errorRecord(actorErrorOf(event)),
    })),
    rememberMalformedPlayerOutput: assign(({ event }) => {
      const output = doneOutputOf(event);
      return {
        lastError: {
          name: 'MalformedPlayerOutput',
          message:
            isRecord(output) && output.guard === 'needsBossReply'
              ? 'Coder output declared needsBossReply without a question.'
              : 'Coder output did not match an outcome declared for the working state.',
        },
      };
    }),
    rememberMalformedBossReply: assign({
      lastError: {
        name: 'MalformedBossReply',
        message: 'BOSS_REPLY carried an empty answer.',
      },
    }),
  },
  guards: {
    needsBossReplyWithQuestion,
    acceptDirectCommit: acceptsOutcome('directCommit'),
    acceptIrCommit: acceptsOutcome('irCommit'),
    acceptMoreTasks: acceptsOutcome('moreTasks'),
    acceptFinalTask: acceptsOutcome('finalTask'),
    reviewPassed,
    reviewReadyWithFindings: (args) => reviewPassOf(args)?.implementationFindings !== undefined,
    authoredReviewFailure,
    validStartCode,
    emptyBossReply,
  },
}).createMachine({
  id: 'code',
  initial: 'ready',
  context: ({ input }): CodeContext => ({
    runResults: typeof input?.runResults === 'string' ? input.runResults : '',
    codeCommits: [],
    codeCommitsText: '',
  }),
  output: ({ context }): CodeOutput => {
    if (!isNonEmptyString(context.codeCommit)) {
      throw new Error(
        'CODE reached a final state without its last code-owned commit',
      );
    }
    if (context.reviewError !== undefined) {
      return {
        status: 'review-failed',
        lastCodeCommit: context.codeCommit,
        error: context.reviewError,
      };
    }
    if (!isNonEmptyString(context.evaluatedRevision)) {
      throw new Error('CODE completed without the final evaluated revision');
    }
    const checked = {
      lastCodeCommit: context.codeCommit,
      finalEvaluatedRevision: context.evaluatedRevision,
      ...(context.verifiedDesign && { verifiedDesign: context.verifiedDesign }),
    };
    if (context.implementationFindings) {
      return { status: 'ready-with-findings', ...checked, ...context.implementationFindings };
    }
    return {
      status: 'complete',
      ...checked,
      allReviewsPassed: true,
    };
  },
  on: {
    BOSS_INTERRUPT: bossInterrupts(['firstPhase', 'irTaskPhase'] as const),
  },
  states: {
    ready: {
      id: 'ready',
      tags: 'playbook.parked',
      description: STATE_DESCRIPTIONS.ready,
      meta: meta('ready'),
      on: {
        START_CODE: {
          guard: 'validStartCode',
          target: 'firstPhase',
          actions: 'startCode',
        },
        START_NESTED_CODE: { target: 'checkEntry', actions: 'readNestedCode' },
      },
    },
    checkEntry: {
      description: STATE_DESCRIPTIONS.checkEntry,
      meta: meta('checkEntry'),
      always: [
        { guard: ({ context }) => context.lastError !== undefined, target: 'failed' },
        { target: 'firstPhase' },
      ],
    },
    firstPhase: {
      id: 'firstPhase',
      tags: 'playbook.busy',
      description: STATE_DESCRIPTIONS.firstPhase,
      meta: meta('firstPhase', 'coder'),
      invoke: {
        src: 'player',
        input: ({ context }): FirstPhasePlayerInput => ({
          stateId: 'firstPhase',
          role: 'coder',
          sourceItem: 'CODE-1',
          prompt: FIRST_PHASE_PROMPT,
          result: FIRST_PHASE_RESULT,
          ...(context.callerInput !== undefined
            ? { callerInput: context.callerInput }
            : {}),
          runResults: context.runResults,
          designFindings: pendingDesignFindings(context),
          ...bossReplyFields(context),
        }),
        onDone: [
          suspendArm('firstPhase'),
          acceptPhaseArm(
            'firstPhase',
            'directCommit',
            'acceptDirectCommit',
            'reviewIntent',
          ),
          acceptPhaseArm(
            'firstPhase',
            'irCommit',
            'acceptIrCommit',
            'irTaskPhase',
          ),
          acceptPhaseArm(
            'firstPhase',
            'moreTasks',
            'acceptMoreTasks',
            'irTaskPhase',
          ),
          acceptPhaseArm(
            'firstPhase',
            'finalTask',
            'acceptFinalTask',
            'reviewIntent',
          ),
          malformedPlayerOutputArm,
        ],
        onError: playerOnError,
      },
    },
    irTaskPhase: {
      id: 'irTaskPhase',
      tags: 'playbook.busy',
      description: STATE_DESCRIPTIONS.irTaskPhase,
      meta: meta('irTaskPhase', 'coder'),
      invoke: {
        src: 'player',
        input: ({ context }): IrTaskPhasePlayerInput => ({
          stateId: 'irTaskPhase',
          role: 'coder',
          sourceItem: 'CODE-2',
          prompt: IR_TASK_PHASE_PROMPT,
          result: IR_TASK_PHASE_RESULT,
          ...(context.callerInput !== undefined
            ? { callerInput: context.callerInput }
            : {}),
          ...(context.irNumber !== undefined
            ? { irNumber: context.irNumber }
            : {}),
          runResults: context.runResults,
          designFindings: pendingDesignFindings(context),
          ...bossReplyFields(context),
        }),
        onDone: [
          suspendArm('irTaskPhase'),
          acceptPhaseArm(
            'irTaskPhase',
            'moreTasks',
            'acceptMoreTasks',
            'irTaskPhase',
          ),
          acceptPhaseArm(
            'irTaskPhase',
            'finalTask',
            'acceptFinalTask',
            'reviewIntent',
          ),
          malformedPlayerOutputArm,
        ],
        onError: playerOnError,
      },
    },
    reviewIntent: {
      id: 'reviewIntent',
      tags: 'playbook.suspended',
      description: STATE_DESCRIPTIONS.reviewIntent,
      meta: meta('reviewIntent'),
      invoke: {
        src: 'playbook',
        input: ({ context }): PlaybookInput => ({
          stateId: 'reviewIntent',
          sourceItem: 'CODE-3',
          playbookId: REVIEW_PLAYBOOK_ID,
          text: encodeReviewHandoff(REVIEW_PLAYBOOK_ID, composeReviewText(REVIEW_INTENT_TEMPLATE, {
            '<caller-input>': context.callerInput,
            '<code-commits>': context.codeCommitsText ?? (context.codeCommits ?? []).join(', '),
            '<coder-output>': context.coderOutput,
            // An IR relays its number; a direct intent contributes no line.
            '<ir-number>': context.irNumber ?? '',
          }), reviewHandoff(context)),
        }),
        onDone: [
          {
            guard: 'reviewPassed',
            target: 'done',
            actions: 'rememberReviewPass',
          },
          {
            guard: 'reviewReadyWithFindings',
            target: 'passedWithFindings',
            actions: 'rememberReviewPass',
          },
          { target: 'reviewFailed', actions: 'rememberReviewNotPassed' },
        ],
        onError: reviewOnError,
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      tags: 'playbook.parked',
      description: STATE_DESCRIPTIONS.awaitBossReply,
      meta: meta('awaitBossReply'),
      on: {
        BOSS_REPLY: [
          {
            guard: 'emptyBossReply',
            target: 'failed',
            actions: ['rememberMalformedBossReply', 'clearBossReplyContext'],
          },
          ...resumableStates(['firstPhase', 'irTaskPhase'] as const),
        ],
        START_CODE: {
          guard: 'validStartCode',
          target: 'firstPhase',
          actions: 'startCode',
        },
      },
    },
    failed: {
      id: 'failed',
      tags: 'playbook.parked',
      description: STATE_DESCRIPTIONS.failed,
      meta: meta('failed'),
      on: {
        START_CODE: {
          guard: 'validStartCode',
          target: 'firstPhase',
          actions: 'startCode',
        },
      },
    },
    reviewFailed: {
      id: 'reviewFailed',
      type: 'final',
      description: STATE_DESCRIPTIONS.reviewFailed,
      meta: finalMeta('reviewFailed', 'failure'),
    },
    done: {
      id: 'done',
      type: 'final',
      description: STATE_DESCRIPTIONS.done,
      meta: finalMeta('done', 'success'),
    },
    passedWithFindings: {
      id: 'passedWithFindings',
      type: 'final',
      description: STATE_DESCRIPTIONS.passedWithFindings,
      meta: finalMeta('passedWithFindings', 'success'),
    },
  },
});

export default codeMachine;
