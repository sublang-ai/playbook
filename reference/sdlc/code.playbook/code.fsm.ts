// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
//
// FSM object artifact compiled from ./code.gears.md by gears2fsm.
// It declares only the machine, its actor contracts, and typed inputs; the
// linked runtime supplies the `player` and `playbook` actor implementations.

import { assign, fromPromise, setup } from 'xstate';
import { validatePlaybookCallResult } from '@sublang/playbook/xstate-runtime';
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

type ReviewVerdict = 'clean' | 'ready-with-findings' | 'blocked';

type ReviewAssessment = {
  readonly evaluatedRevision: string;
  readonly reviewerOutput: string;
} & (
  | { readonly verdict: 'clean' }
  | { readonly verdict: 'ready-with-findings' }
  | { readonly verdict: 'blocked' }
);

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
    }
  | {
      readonly status: 'ready-with-findings';
      readonly lastCodeCommit: string;
      readonly finalEvaluatedRevision: string;
      readonly reviewerOutput: string;
    }
  | {
      readonly status: 'review-blocked';
      readonly lastCodeCommit: string;
      readonly assessment: Extract<ReviewAssessment, { verdict: 'blocked' }>;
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

export interface CodeContext {
  /** `<run-results>`: relevant run results relayed to every phase. */
  readonly runResults: string;
  /** `<caller-input>`: the caller's coding request and relevant context. */
  readonly callerInput?: string;
  readonly assessment?: ReviewAssessment;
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
  | { readonly type: 'BOSS_INTERRUPT'; readonly targetId: JumpableStateId }
  | {
      readonly type: 'BOSS_REPLY';
      readonly answer: string;
      readonly questionId?: ResumableStateId;
    };

// ---------------------------------------------------------------------------
// Prompts and result contracts (verbatim from code.gears.md)
// ---------------------------------------------------------------------------

const IR_TASK_INSTRUCTIONS = [
  'Read the identified IR when implementing an IR task. Implement exactly its next unfinished task, including corresponding tests or specs, and mark progress and deliverables as applicable.',
  "After implementing an IR task, identify it and state whether any IR task still has unfinished Coder work; name the next task or state that Coder's IR work is complete.",
  'Report pending review, owner acceptance and later milestones separately; they imply an unfinished IR task only when the IR assigns that work to a remaining task.',
  'Report what the IR and completed work establish in ordinary prose. In the final task, check every acceptance criterion.',
] as const;

const PHASE_INSTRUCTIONS = [
  'The original request is both the goal and the limit. Unrequested work is a defect, just like missing work.',
  'Choose the simplest solution that reliably does what was asked. If a design keeps needing exceptions or patches, replace it instead of adding another.',
  "Preserve unrelated staged, unstaged and untracked changes. Build on Boss's changes where the task requires them and name the paths your commit carries. If scope is genuinely unclear, ask one question naming the affected paths and the alternatives before acting on them.",
  '',
  "In a new IR, record the requested obligations and their task assignments. Settle each obligation due in this implementation phase. Record the correction's location or evidence that it already holds in the phase commit, and report each disposition in your final output.",
  '',
  'For a direct change, run the applicable checks or explain why none applies. For the final IR task, execute every test named in Verification, including prose procedures and assertions. Leave owner decisions and later milestones pending until they occur.',
  'In either phase, also run every required check supplied in the request and retain any supplied IR reference with the verification record. Keep completed IRs closed.',
  'Fix failures before completing implementation. Count a passing run only when the check and its repository inputs match the intended commit. Isolate those inputs if unrelated local changes could affect the result. For checks and builds the phase does not require you to execute again, reuse reported results only while their inputs are unchanged.',
  'Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW. Identify the IR in the final IR-task commit.',
  'If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.',
  'Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.',
  'After the answer allows completion, make exactly one phase-owned commit.',
  'When the phase is complete, make its minimal changes and then one new commit, following @specs/packages/git.md; never amend an existing commit.',
  'Make the commit message explain concisely what changed and why, including relevant verification.',
  'Identify every new commit you make.',
  'Credit every AI that contributed to this commit: Coder <coder-llm>.',
] as const;

const FIRST_PHASE_PROMPT = [
  'First determine whether the request starts a new change intent or continues an existing IR with unfinished work.',
  'If the request may continue an existing IR but does not identify it unambiguously, ask Boss before changing files.',
  '',
  'Treat standalone documentation or status maintenance that does not implement an identified unfinished IR task as a new change intent, even when it refers to an IR with no unfinished task.',
  'Do not invent or reopen an IR task, claim unperformed work complete, or infer an owner decision.',
  '',
  'For a new change, create an IR whenever the request requires one, even for a single task. Otherwise implement a one-commit change directly and create an IR for a larger change.',
  'When creating an IR, add it under @specs/intents, use the fewest tasks the request needs, size each to one commit, and leave implementation to the task phases. Name the required checks in Verification as runnable commands or reproducible procedures.',
  'For a direct change, update the affected specs and keep @specs/map.md accurate.',
  'Plan affected spec updates before, with, or after their corresponding code changes, either as standalone IR tasks or as explicit work within related tasks.',
  '',
  'Consult @specs/map.md for relevant context and @specs/meta.md for spec requirements, if needed.',
  '',
  ...IR_TASK_INSTRUCTIONS,
  '',
  ...PHASE_INSTRUCTIONS,
  '',
  '> Original request: <caller-input>',
  '> Run results: <run-results>',
].join('\n');

const IR_TASK_PHASE_PROMPT = [
  ...IR_TASK_INSTRUCTIONS,
  '',
  'The earlier phases of this intent await the one REVIEW that follows its final task; do not ask Boss to review or approve them.',
  '',
  ...PHASE_INSTRUCTIONS,
  '',
  '> Original request: <caller-input>',
  '> IR number: <ir-number>',
  '> Run results: <run-results>',
].join('\n');

const REVIEW_INTENT_TEMPLATE = [
  'Review the full requested scope and all phase commits in the cumulative committed state. Check that the implementation fulfills the original intent, preserves required behavior and interfaces, and meets the stated acceptance and review criteria.',
  'Trace required checks from the request, IR Verification, commit messages and Coder reports. Keep any supplied original IR reference with that evidence. Count a pass only while the check definition and repository inputs match the evaluated revision. Missing, failed or stale required evidence, including a pass dependent on uncommitted inputs, blocks approval.',
  'When making a review fix, rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale checks on inputs matching the fix commit. Record the commands or procedures, results and applicable IR reference in the fix commit and disposition.',
  'Verify any correction at the commit or revisions specified in the request. Assess remaining findings against the intended use if the original request states one.',
  '',
  '> Original intent: <caller-input>',
  '> Review scope: all requested work, including <code-commits> and the resulting repository state.',
  '> Coder output: <coder-output>',
  '',
  '> IR number: <ir-number>',
].join('\n');

const NEEDS_BOSS_REPLY_DESCRIPTION =
  "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

const FIRST_PHASE_RESULT = {
  directCommit:
    "Coder completed a one-commit change with no requirement to use an IR for this change, including standalone documentation or status maintenance that does not implement an identified unfinished IR task (even when it refers to an IR with no unfinished task). Every required check has a recorded passing result on inputs matching the commit, or Coder explains why none applies. The commit message and report record the commands or procedures and results, including all required checks and any original IR reference supplied in the request. The commit accounts for every obligation due in this phase with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <commit identity>`.",
  irCommit:
    "Coder made one new commit creating an IR with one or more tasks and runnable commands or reproducible procedures in Verification. No task was implemented. The IR records the requested obligations and their task assignments. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, and `irNumber: <created IR identifier as a nonblank string or a nonnegative JSON safe integer>`.",
  moreTasks:
    "Coder continued an existing IR, implemented exactly its next unfinished task, made its one new commit, and at least one IR task remains unfinished. The commit accounts for every obligation due in this phase with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.",
  finalTask:
    "Coder continued an existing IR and completed its final unfinished task in one new commit. Every required check has a recorded passing result on inputs matching the commit, covering all tests in Verification and any required checks supplied in the request. The commit message and report identify the IR, commands or procedures, and results, retaining any supplied original IR reference. The commit accounts for every obligation due in this phase with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.",
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const IR_TASK_PHASE_RESULT = {
  moreTasks:
    "Coder implemented exactly the IR's next unfinished task, made its one new commit, and at least one IR task remains unfinished. The commit accounts for every obligation due in this phase with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.",
  finalTask:
    "Coder continued an existing IR and completed its final unfinished task in one new commit. Every required check has a recorded passing result on inputs matching the commit, covering all tests in Verification and any required checks supplied in the request. The commit message and report identify the IR, commands or procedures, and results, retaining any supplied original IR reference. The commit accounts for every obligation due in this phase with each correction's location or evidence that it already holds. Coder's result reports each disposition. Coder's result affirmatively supports this outcome, and no fixed presentation format of the reply is required. Output shall include `coderOutput: <verbatim final text>`, `latestCommit: <commit identity>`, `irNumber: <continued IR identifier as a nonblank string or a nonnegative JSON safe integer>`, and `irTask: <implemented task name as a nonblank string or task ordinal as a positive JSON safe integer>`.",
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const STATE_DESCRIPTIONS = {
  ready: 'Waiting for a coding request.',
  firstPhase:
    'Coder runs the first phase: a direct change, a new IR, or an existing IR\'s next unfinished task.',
  irTaskPhase: "Coder implements the next IR task and verifies the completed implementation before REVIEW.",
  reviewIntent: 'REVIEW assesses the requested scope and every phase commit.',
  awaitBossReply: "Waiting for Boss to answer the acting agent's question.",
  failed:
    'CODE parked after a control-plane failure and waits for Boss to restart or resume it.',
  reviewBlocked: 'CODE stopped because the final review found a blocker.',
  reviewFailed: 'CODE stopped without a valid final review assessment.',
  done: 'CODE completed with a clean final review.',
  passedWithFindings: 'CODE completed with remaining findings that permit the stated use.',
} as const;

type StateKey = keyof typeof STATE_DESCRIPTIONS;

const RESUME_METADATA = {
  firstPhase: { sourceItem: 'CODE-1' },
  irTaskPhase: { sourceItem: 'CODE-2' },
} as const satisfies Record<
  ResumableStateId,
  { readonly sourceItem: PendingBossQuestion['sourceItem'] }
>;

const INVALID_REVIEW_ASSESSMENT: CompactError = {
  name: 'MalformedReviewAssessment',
  message: 'REVIEW returned an invalid assessment.',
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

function isReviewAssessment(value: unknown): value is ReviewAssessment {
  if (!isRecord(value) || Object.keys(value).length !== 3 ||
      !Object.hasOwn(value, 'verdict') || !Object.hasOwn(value, 'evaluatedRevision') ||
      !Object.hasOwn(value, 'reviewerOutput')) {
    return false;
  }
  const { verdict, evaluatedRevision, reviewerOutput } = value;
  return (verdict === 'clean' || verdict === 'ready-with-findings' || verdict === 'blocked') &&
    typeof evaluatedRevision === 'string' &&
    (evaluatedRevision.length === 40 || evaluatedRevision.length === 64) &&
    GIT_OID.test(evaluatedRevision) &&
    isNonEmptyString(reviewerOutput);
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

function newCode(callerInput: string, runResults: string): CodeContext {
  return {
    callerInput,
    runResults,
    codeCommit: undefined,
    codeCommits: [],
    codeCommitsText: '',
    coderOutput: undefined,
    irNumber: undefined,
    irTask: undefined,
    phaseOutcome: undefined,
    assessment: undefined,
    reviewError: undefined,
    reviewEvidence: undefined,
    lastError: undefined,
    pendingBossQuestion: undefined,
    bossReply: undefined,
  };
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

type EventArgs = { readonly event: unknown };
type MachineArgs = {
  readonly context: CodeContext;
  readonly event: CodeEvent;
};

const acceptsOutcome =
  (outcome: PhaseOutcome) =>
  ({ event }: EventArgs): boolean => playerOutputOf(event)?.guard === outcome;

const needsBossReplyWithQuestion = ({ event }: EventArgs): boolean =>
  playerOutputOf(event)?.guard === 'needsBossReply';

const hasReviewVerdict =
  (verdict: ReviewVerdict) =>
  ({ event }: EventArgs): boolean => {
    const assessment = doneOutputOf(event);
    return isReviewAssessment(assessment) && assessment.verdict === verdict;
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
  stateId: 'reviewBlocked' | 'reviewFailed' | 'done' | 'passedWithFindings',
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
    resetForInterrupt: assign({
      phaseOutcome: undefined,
      assessment: undefined,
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
    rememberAssessment: assign(({ event }) => {
      const assessment = doneOutputOf(event);
      return isReviewAssessment(assessment) ? { assessment, lastError: undefined } : {};
    }),
    rememberInvalidAssessment: assign(({ event }) => {
      const output = doneOutputOf(event);
      const reviewEvidence: CompletedReviewResult = {
        playbookId: REVIEW_PLAYBOOK_ID,
        status: 'ok',
        ...(isJsonValue(output) ? { output } : {}),
      };
      return { reviewEvidence, reviewError: INVALID_REVIEW_ASSESSMENT, lastError: undefined };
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
    reviewPassed: hasReviewVerdict('clean'),
    reviewReadyWithFindings: hasReviewVerdict('ready-with-findings'),
    reviewBlocked: hasReviewVerdict('blocked'),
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
    const { assessment, codeCommit: lastCodeCommit } = context;
    if (assessment === undefined) {
      throw new Error('CODE completed without a final review assessment');
    }
    if (assessment.verdict === 'blocked') {
      return { status: 'review-blocked', lastCodeCommit, assessment };
    }
    const finalEvaluatedRevision = assessment.evaluatedRevision;
    if (assessment.verdict === 'ready-with-findings') {
      return {
        status: 'ready-with-findings',
        lastCodeCommit,
        finalEvaluatedRevision,
        reviewerOutput: assessment.reviewerOutput,
      };
    }
    return {
      status: 'complete',
      lastCodeCommit,
      finalEvaluatedRevision,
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
      },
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
          text: composeReviewText(REVIEW_INTENT_TEMPLATE, {
            '<caller-input>': context.callerInput,
            '<code-commits>': context.codeCommitsText ?? (context.codeCommits ?? []).join(', '),
            '<coder-output>': context.coderOutput,
            // An IR relays its number; a direct intent contributes no line.
            '<ir-number>': context.irNumber ?? '',
          }),
        }),
        onDone: [
          {
            guard: 'reviewPassed',
            target: 'done',
            actions: 'rememberAssessment',
          },
          {
            guard: 'reviewReadyWithFindings',
            target: 'passedWithFindings',
            actions: 'rememberAssessment',
          },
          {
            guard: 'reviewBlocked',
            target: 'reviewBlocked',
            actions: 'rememberAssessment',
          },
          { target: 'reviewFailed', actions: 'rememberInvalidAssessment' },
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
    reviewBlocked: {
      id: 'reviewBlocked',
      type: 'final',
      description: STATE_DESCRIPTIONS.reviewBlocked,
      meta: finalMeta('reviewBlocked', 'failure'),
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
