// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
//
// FSM object artifact compiled from ./review.gears.md by gears2fsm.
// It declares only the machine, its actor contracts, and typed inputs; the
// linked runtime supplies the `player` actor implementation.

import { assign, fromPromise, setup } from 'xstate';
import { decodeReviewHandoff, type ReviewHandoff, type ReviewReport } from '@sublang/playbook/xstate-runtime';

type ReviewKind = 'design' | 'implementation';
type DesignVerification = Extract<ReviewHandoff, { kind: 'verify-design' }>;
type VerifiedDesign = {
  readonly sourceReviewId: string;
  readonly designRevision: string;
  readonly firstImplementationCommit: string;
};

// ---------------------------------------------------------------------------
// Identities
// ---------------------------------------------------------------------------

/** Canonical lowercase local ids of the source roles Coder and Reviewer. */
export type ReviewRole = 'coder' | 'reviewer';

/** One role-id array per parallel group; REVIEW declares no parallel group. */
export const concurrentRoleSets: readonly (readonly ReviewRole[])[] = [];

/** Delegated-player working leaves (REVIEW-1 through REVIEW-4). */
export type WorkingStateId =
  | 'firstReview'
  | 'firstReviewUnclassified'
  | 'fixFindings'
  | 'reviewAfterFix'
  | 'reviewAfterRejection';

/** Working leaves that may suspend for, and resume from, a Boss reply. */
export type ResumableStateId = WorkingStateId;

/** Root `BOSS_INTERRUPT` targets. */
export type JumpableStateId = WorkingStateId;

export type ReviewSourceItem = 'REVIEW-1' | 'REVIEW-2' | 'REVIEW-3' | 'REVIEW-4';

/** Coder's accepted disposition of the latest findings. */
export type CoderOutcome = 'committed' | 'rejectedAll';

// ---------------------------------------------------------------------------
// Boss-reply suspension (scalar form: one active player task at a time)
// ---------------------------------------------------------------------------

export interface PendingBossQuestion {
  readonly questionId: ResumableStateId;
  readonly resumeStateId: ResumableStateId;
  readonly sourceItem: ReviewSourceItem;
  readonly asker: { readonly kind: 'role'; readonly roleId: ReviewRole };
  readonly question: string;
}

// ---------------------------------------------------------------------------
// Delegated player actor contract
// ---------------------------------------------------------------------------

interface PlayerInputBase {
  /** The source item's full final prompt, verbatim. */
  readonly prompt: string;
  /** This state's local result contract: guard name → description. */
  readonly result: Readonly<Record<string, string>>;
  /** `<caller-input>`: the caller's complete review request. */
  readonly callerInput?: string;
  readonly reviewerOutput?: string;
  readonly nextStep: string;
  readonly designFindings: string;
  readonly firstImplementationCommit: string;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export interface FirstReviewPlayerInput extends PlayerInputBase {
  readonly stateId: 'firstReview' | 'firstReviewUnclassified';
  readonly role: 'reviewer';
  readonly sourceItem: 'REVIEW-1';
}

export interface FixFindingsPlayerInput extends PlayerInputBase {
  readonly stateId: 'fixFindings';
  readonly role: 'coder';
  readonly sourceItem: 'REVIEW-2';
  /** `<reviewer-output>`: Reviewer's verbatim final text of the latest round. */
  readonly reviewerOutput?: string;
}

export interface ReviewAfterFixPlayerInput extends PlayerInputBase {
  readonly stateId: 'reviewAfterFix';
  readonly role: 'reviewer';
  readonly sourceItem: 'REVIEW-3';
  /** `<latest-commit>`: the receipt-owned latest review-fix commit. */
  readonly latestCommit?: string;
  /** `<coder-output>`: Coder's verbatim final text of the latest fix round. */
  readonly coderOutput?: string;
}

export interface ReviewAfterRejectionPlayerInput extends PlayerInputBase {
  readonly stateId: 'reviewAfterRejection';
  readonly role: 'reviewer';
  readonly sourceItem: 'REVIEW-4';
  /** `<coder-output>`: Coder's verbatim final text of the latest fix round. */
  readonly coderOutput?: string;
}

export type PlayerInput =
  | FirstReviewPlayerInput
  | FixFindingsPlayerInput
  | ReviewAfterFixPlayerInput
  | ReviewAfterRejectionPlayerInput;

export type NeedsBossReplyOutput = {
  readonly guard: 'needsBossReply';
  readonly question: string;
};

/** Reviewer outcomes (REVIEW-1, REVIEW-3, REVIEW-4). */
export type ReviewerOutput =
  | {
      readonly guard: 'hasFindings';
      readonly reviewerOutput: string;
      readonly reviewKind?: ReviewKind;
      readonly sourceReviewId?: never;
      readonly evaluatedRevision?: never;
    }
  | {
      readonly guard: 'hasFindings' | 'readyWithFindings';
      readonly reviewerOutput: string;
      readonly sourceReviewId: string;
      readonly evaluatedRevision: string;
      readonly reviewKind?: never;
    }
  | {
      readonly guard: 'noFindings';
      /** Effect-owned: the exact revision taken from repository authority. */
      readonly evaluatedRevision: string;
    }
  | NeedsBossReplyOutput;

/** Coder outcomes (REVIEW-2). */
export type CoderOutput =
  | {
      readonly guard: 'committed';
      readonly coderOutput: string;
      /** Effect-owned: the runtime fills it from the repository receipt. */
      readonly latestCommit: string;
    }
  | { readonly guard: 'rejectedAll'; readonly coderOutput: string }
  | NeedsBossReplyOutput;

export type PlayerOutput = ReviewerOutput | CoderOutput;

type PlayerGuard = PlayerOutput['guard'];

export interface ErrorRecord {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
}

// ---------------------------------------------------------------------------
// Machine input, context, events, and output
// ---------------------------------------------------------------------------

/** Reviewer rounds REVIEW runs at most: the first and one after each of two Coder dispositions. */
export const MAX_REVIEW_ROUNDS = 3;

/** Public output interface of the packaged builtin `review`. */
export type ReviewOutput =
  | {
      readonly noUnsettledFindings: true;
      readonly evaluatedRevision: string;
      readonly verifiedDesign?: VerifiedDesign;
    }
  | (ReviewReport & {
      readonly status: 'ready-with-findings';
      readonly reviewKind: 'design';
    })
  | (ReviewReport & {
      readonly status: 'ready-with-findings';
      readonly reviewKind: 'implementation';
      readonly verifiedDesign?: VerifiedDesign;
    })
  | (ReviewReport & { readonly noUnsettledFindings: false })
  // Historical failures lacked both the source identity and evaluated revision.
  | { readonly noUnsettledFindings: false; readonly reviewerOutput: string };

/** The machine reads no input: the caller input arrives on `START_REVIEW`. */
export type ReviewInput = Readonly<Record<never, never>>;

export interface ReviewContext {
  /** Caller declaration retained when a first-round restart drops any inference. */
  readonly declaredReviewKind?: ReviewKind;
  /** Kind currently used in round prompts and terminal output. */
  readonly reviewKind?: ReviewKind;
  readonly verifyDesign?: DesignVerification;
  readonly sourceReviewId?: string;
  readonly passedWithFindings?: true;
  /** `<caller-input>`: the caller's intent, review scope, and context. */
  readonly callerInput?: string;
  /** `<reviewer-output>`: Reviewer's verbatim final text with findings. */
  readonly reviewerOutput?: string;
  /** `<coder-output>`: Coder's verbatim final text of the latest fix round. */
  readonly coderOutput?: string;
  /** `<latest-commit>`: the accepted, receipt-owned latest review-fix commit. */
  readonly latestCommit?: string;
  /** Coder's accepted disposition of the latest findings. */
  readonly coderOutcome?: CoderOutcome;
  /** Revision supplied by the terminal Reviewer’s unchanged receipt. */
  readonly evaluatedRevision?: string;
  /** The Reviewer round in progress: 1 at the first review, +1 per Coder disposition. */
  readonly round?: number;
  /** Set when the third round ended with findings still unsettled. */
  readonly findingsUnsettled?: true;
  readonly lastError?: ErrorRecord;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export type ReviewEvent =
  | { readonly type: 'START_REVIEW'; readonly callerInput: string }
  | { readonly type: 'START_NESTED_REVIEW'; readonly wire: string }
  | { readonly type: 'BOSS_INTERRUPT'; readonly targetId: JumpableStateId }
  | {
      readonly type: 'BOSS_REPLY';
      readonly answer: string;
      readonly questionId?: ResumableStateId;
    };

// ---------------------------------------------------------------------------
// Prompts and result contracts (verbatim from review.gears.md)
// ---------------------------------------------------------------------------

const REVIEW_INSTRUCTIONS = [
  "Understand the full picture and think systematically about the underlying design.",
  "Use Git history and any clarification from Boss to identify the requested commits or committed changes. If the scope is still unclear, ask Boss one question identifying the ambiguity before reporting findings or completion.",
  "Evaluate the resolved scope in its cumulative committed state, including each review-fix commit. Name the resolved scope when handing findings to Coder.",
  "For DECIDE's independent design review, evaluate the design commit against its intent and the supplied proposal.",
  "",
  "For CODE's implementation review, trace each required check from the original request, the IR's Verification when present, and the implementation and review-fix commit messages and reports. Include checks inherited from a CI repair and retain the original IR reference.",
  "Carry forward a passing result only when the check's definition and repository inputs match the revision under review. Treat missing, failed or stale required verification as a finding, including a pass that depended on uncommitted content.",
  "Missing, failed or stale required verification blocks delivery. Approve an implementation review only when every required check has passing evidence for the evaluated revision.",
  "When inherited design findings are supplied, independently compare every item with its disposition in the first implementation commit and with the final evaluated revision. Affirm that each holds at both revisions. An omitted, unproved or reversed correction blocks delivery.",
  "",
  "Continue to identify issues or improvements, if any, without duplication.",
  "Number the findings consistently across rounds.",
  "Flag only what materially affects correctness, behavior, or spec quality — not style, equally valid alternatives, or theoretical threats.",
  "For specs, flag stale, missing, over-specified, or under-specified ones, if any.",
  "Avoid unnecessary complexity in code or tests, but flag any fundamental design flaw when leaving it would cost more in later patches than fixing it now.",
  "",
  "If an issue represents a class of defect, find every instance within the review scope worth fixing rather than surfacing one or two per round, which drags out the review.",
  "For any rebuttal, accept or challenge it.",
  "Account for each previous finding against Coder's disposition. A fix or an evidenced rebuttal settles it only if it resolves the concern. Keep every unaccounted-for or disputed blocker in the report.",
  "State the next step. For each remaining finding, keep its reference stable, say whether the next step can proceed, and give the action and evidence that would settle it. For each finding that can proceed, name its receiver and explain why that action suffices.",
  "A design can go to CODE with a self-contained correction to an already clear decision, such as a stale citation or an untestable clause whose intended rule is clear. A missing, wrong or contradictory decision blocks implementation.",
  "An implementation can go to delivery with a known self-contained follow-up only if deferral preserves intended behavior, interfaces, explicit acceptance requirements and all required verification. Name the open correction and its check for recording in the PR description or local delivery report.",
  "Affirm readiness for the named next step only when every remaining finding qualifies. An unclassified or mixed report, a severity label or a falling count cannot establish readiness.",
  "",
  "Do not re-run tests or builds whose inputs have not changed since any previous reported run.",
  "Do not edit files or commit; report findings only.",
  "",
  "Consult @specs/map.md for context if needed; verify it remains accurate.",
  "Consult @specs/meta.md for spec requirements if needed; verify affected specs follow it.",
].join('\n');

const FIRST_REVIEW_PROMPT = [
  "A new review begins for the review scope.",
  "Keep to the original intent and follow what it asks.",
  "Read the commit messages in scope for context and rationale.",
  "",
  REVIEW_INSTRUCTIONS,
  "",
  "> Original request: <caller-input>",
  "> Next step: <next-step>",
  "> Inherited design findings: <design-findings>",
  "> First implementation commit: <first-implementation-commit>",
].join('\n');

const FIX_FINDINGS_PROMPT = [
  "For each review item, accept or reject it. Apply the same standard to findings the next step could receive.",
  "Before deciding, understand the full picture and think systematically about the underlying design.",
  "Keep to the original intent and follow what it asks.",
  "Reject anything that is not essential or is not worth fixing now.",
  "If you accept an item, fix its root cause, including any fundamental design flaw — do not patch around it; if it represents a class of defect, find every instance within the review scope worth fixing rather than addressing one or two per round, which drags out the review.",
  "If you reject an item, give the reasoning and cite code or test output that supports it.",
  "Reuse previously reported passing tests or builds when their definitions and inputs are unchanged.",
  "",
  "Keep the resolved review scope in your disposition. If a fix needs a choice about Boss's existing changes, ask one question naming the affected paths and alternatives before acting on them.",
  "For a CODE implementation fix, rerun each required check whose definition or inputs changed and obtain a passing result for any check with missing, failed or stale evidence. Run it on inputs matching the review-fix commit, isolating unrelated local edits. Fix failures before committing.",
  "Record the commands or procedures and their results in both the review-fix commit message and your disposition. Identify the earlier passes carried forward on unchanged inputs and retain any original IR reference.",
  "",
  "If you accept any item, make minimal changes and add one new review-fix commit; never rewrite any existing commit.",
  "Follow @specs/packages/git.md.",
  "Make the commit message explain concisely what changed and why, including relevant verification.",
  "Identify every new commit you make.",
  "Credit every AI that contributed to this commit: Coder <coder-llm> and Reviewer <reviewer-llm>, whose findings it answers.",
  "",
  "If you reject every item, change nothing and make no commit.",
  "Report every disposition, all relevant run results, and every rebuttal.",
  "",
  "> Original request: <caller-input>",
  "> Next step: <next-step>",
  "> Inherited design findings: <design-findings>",
  "> First implementation commit: <first-implementation-commit>",
  "> Reviewer findings: <reviewer-output>",
].join('\n');

const REVIEW_AFTER_FIX_PROMPT = [
  "A new review round begins for the review scope in the cumulative committed state, with particular attention to the latest review-fix commit.",
  "Keep to the original intent and follow what it asks.",
  "Read the latest review-fix commit's message and see Coder's feedback below.",
  "",
  REVIEW_INSTRUCTIONS,
  "",
  "> Original request: <caller-input>",
  "> Next step: <next-step>",
  "> Inherited design findings: <design-findings>",
  "> First implementation commit: <first-implementation-commit>",
  "> Latest commit: <latest-commit>",
  "> Previous findings: <reviewer-output>",
  "> Coder output: <coder-output>",
].join('\n');

const REVIEW_AFTER_REJECTION_PROMPT = [
  "No new commit was made because Coder rejected every finding.",
  "See Coder's feedback below.",
  "",
  REVIEW_INSTRUCTIONS,
  "",
  "> Original request: <caller-input>",
  "> Next step: <next-step>",
  "> Inherited design findings: <design-findings>",
  "> First implementation commit: <first-implementation-commit>",
  "> Previous findings: <reviewer-output>",
  "> Coder output: <coder-output>",
].join('\n');

const NEEDS_BOSS_REPLY_DESCRIPTION =
  "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

const FIRST_FINDINGS_CRITERIA =
  'Reviewer resolved the requested scope and reported findings. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict.';

const FIRST_REVIEW_RESULT = {
  hasFindings: FIRST_FINDINGS_CRITERIA + ' Output shall include `reviewerOutput: <verbatim final text>`.',
  noFindings: "Reviewer resolved the requested scope and affirmatively completed the review with no unsettled findings. All previous findings are accounted for and every required check passes on this revision. When the step's instruction supplies inherited design findings, Reviewer explicitly checked every item at the first implementation commit and the evaluated revision. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `evaluatedRevision: <repository revision>`.",
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const UNCLASSIFIED_REVIEW_RESULT = {
  ...FIRST_REVIEW_RESULT,
  hasFindings: FIRST_FINDINGS_CRITERIA +
    ' Reviewer resolved the next step as design for implementation or implementation for delivery.' +
    ' Output shall include `reviewKind: <design or implementation>` and `reviewerOutput: <verbatim final text>`.',
} as const;

const FIX_FINDINGS_RESULT = {
  committed:
    "Coder made one new review-fix commit. For a CODE implementation fix, the commit message and disposition record passing results on the fix inputs for each affected check and identify any earlier passes carried forward and original IR. The outcome does not depend on finding numbering or any fixed presentation format of Coder's reply. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <commit identity>`.",
  rejectedAll:
    "Coder rejected every finding, changed nothing, and made no commit; the outcome does not depend on finding numbering or any fixed presentation format of Coder's reply. Output shall include `coderOutput: <verbatim final text>`.",
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const LATER_REVIEW_RESULT = {
  hasFindings: "Reviewer completed the inspection with findings and did not establish a safe handoff for every item. This includes a mixed or unclassified verdict, a prior finding left unaccounted for, a disputed blocker, or missing, failed or stale required verification. An inherited design finding without an affirmative check at both commits blocks delivery. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>`, `sourceReviewId: <accepted physical boundary ID>` and `evaluatedRevision: <repository revision>`.",
  readyWithFindings: "Reviewer affirmatively finds the resolved scope otherwise ready for the named next step. Every previous finding is accounted for and every remaining finding explicitly permits the step, with a named receiver, a sufficient action and a check. Intended behavior, interfaces, explicit acceptance requirements and required passing verification are intact. When the step's instruction supplies inherited design findings, Reviewer explicitly checked every item at the first implementation commit and the evaluated revision. A progress report, status update or promise of a later result supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>`, `sourceReviewId: <accepted physical boundary ID>` and `evaluatedRevision: <repository revision>`.",
  noFindings: FIRST_REVIEW_RESULT.noFindings,
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const STATE_DESCRIPTIONS = {
  ready: 'Waiting for a caller to start a review.',
  checkEntry: 'Checking the nested review request.',
  firstReviewUnclassified: 'Reviewer identifies the committed scope and its next step.',
  passedWithFindings: 'The reviewed scope is ready for the next step with the reported findings.',
  firstReview: 'Reviewer identifies the requested committed scope and evaluates it in the first round.',
  fixFindings:
    "Coder accepts or rejects each of Reviewer's findings and commits any accepted fixes.",
  reviewAfterFix:
    'Reviewer runs the next review round over the cumulative committed state after a review-fix commit.',
  reviewAfterRejection:
    'Reviewer runs the next review round after Coder rejected every finding without a commit.',
  awaitBossReply: "Waiting for Boss to answer the acting agent's question.",
  failed:
    'REVIEW parked after a failure and waits for Boss to restart or resume it.',
  done: 'REVIEW completed: the review scope was evaluated at the returned revision and no unsettled findings remain.',
  unsettled:
    'REVIEW stopped after its third round: findings remain unsettled within the review scope, and no further fix round runs.',
} as const;

type StateKey = keyof typeof STATE_DESCRIPTIONS;

const RESUME_METADATA = {
  firstReviewUnclassified: { sourceItem: 'REVIEW-1', role: 'reviewer' },
  firstReview: { sourceItem: 'REVIEW-1', role: 'reviewer' },
  fixFindings: { sourceItem: 'REVIEW-2', role: 'coder' },
  reviewAfterFix: { sourceItem: 'REVIEW-3', role: 'reviewer' },
  reviewAfterRejection: { sourceItem: 'REVIEW-4', role: 'reviewer' },
} as const satisfies Record<
  ResumableStateId,
  { readonly sourceItem: ReviewSourceItem; readonly role: ReviewRole }
>;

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

/** Narrows a player done event to the declared player output contract. */
function playerOutputOf(event: unknown): PlayerOutput | undefined {
  const output = doneOutputOf(event);
  if (!isRecord(output)) return undefined;
  switch (output.guard) {
    case 'hasFindings':
    case 'readyWithFindings':
      if (!isNonEmptyString(output.reviewerOutput)) return undefined;
      if (output.guard === 'readyWithFindings' || 'sourceReviewId' in output || 'evaluatedRevision' in output) {
        if (!isNonEmptyString(output.sourceReviewId) || !isNonEmptyString(output.evaluatedRevision) ||
            output.reviewKind !== undefined) return undefined;
        return {
          guard: output.guard, reviewerOutput: output.reviewerOutput,
          sourceReviewId: output.sourceReviewId, evaluatedRevision: output.evaluatedRevision,
        };
      }
      if (output.reviewKind !== undefined && output.reviewKind !== 'design' && output.reviewKind !== 'implementation') return undefined;
      return { guard: 'hasFindings', reviewerOutput: output.reviewerOutput, reviewKind: output.reviewKind };
    case 'noFindings':
      return isNonEmptyString(output.evaluatedRevision)
        ? { guard: 'noFindings', evaluatedRevision: output.evaluatedRevision }
        : undefined;
    case 'committed':
      return isNonEmptyString(output.coderOutput) &&
        isNonEmptyString(output.latestCommit)
        ? {
            guard: 'committed',
            coderOutput: output.coderOutput,
            latestCommit: output.latestCommit,
          }
        : undefined;
    case 'rejectedAll':
      return isNonEmptyString(output.coderOutput)
        ? { guard: 'rejectedAll', coderOutput: output.coderOutput }
        : undefined;
    case 'needsBossReply':
      return isNonEmptyString(output.question)
        ? { guard: 'needsBossReply', question: output.question }
        : undefined;
    default:
      return undefined;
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
// Guards
// ---------------------------------------------------------------------------

type EventArgs = { readonly event: unknown };
type MachineArgs = {
  readonly context: ReviewContext;
  readonly event: ReviewEvent;
};

const acceptsOutcome =
  (outcome: PlayerGuard) =>
  ({ event }: EventArgs): boolean =>
    playerOutputOf(event)?.guard === outcome;

type ContextEventArgs = {
  readonly context: ReviewContext;
  readonly event: unknown;
};

/** The round in progress; a context from before the bound counts as the first. */
const roundOf = (context: ReviewContext): number => context.round ?? 1;

function laterFindings(outcome: 'hasFindings' | 'readyWithFindings', atBound: boolean) {
  return ({ context, event }: ContextEventArgs): boolean => {
    const output = playerOutputOf(event);
    return output?.guard === outcome && !!output.sourceReviewId && !!output.evaluatedRevision &&
      (outcome !== 'readyWithFindings' || context.reviewKind !== undefined) &&
      (roundOf(context) >= MAX_REVIEW_ROUNDS) === atBound;
  };
}

// The entry guard validates the text the current event supplies, before the
// entry action copies it into context.
const validStartReview = ({ event }: MachineArgs): boolean =>
  event.type === 'START_REVIEW' && isNonEmptyString(event.callerInput);

const repliesToPendingQuestion = ({ context, event }: MachineArgs): boolean =>
  event.type === 'BOSS_REPLY' &&
  context.pendingBossQuestion !== undefined &&
  (event.questionId === undefined ||
    event.questionId === context.pendingBossQuestion.questionId);

const emptyBossReply = (args: MachineArgs): boolean =>
  repliesToPendingQuestion(args) &&
  args.event.type === 'BOSS_REPLY' &&
  !isNonEmptyString(args.event.answer);

/** Typed context each jumpable working leaf needs to be entered safely. */
const INTERRUPT_PRECONDITIONS = {
  firstReview: (context: ReviewContext) => isNonEmptyString(context.callerInput) && context.declaredReviewKind !== undefined,
  firstReviewUnclassified: (context: ReviewContext) => isNonEmptyString(context.callerInput) && context.declaredReviewKind === undefined,
  fixFindings: (context: ReviewContext) =>
    isNonEmptyString(context.callerInput) &&
    isNonEmptyString(context.reviewerOutput),
  reviewAfterFix: (context: ReviewContext) =>
    isNonEmptyString(context.callerInput) &&
    context.coderOutcome === 'committed' &&
    isNonEmptyString(context.latestCommit) &&
    isNonEmptyString(context.coderOutput),
  reviewAfterRejection: (context: ReviewContext) =>
    isNonEmptyString(context.callerInput) &&
    context.coderOutcome === 'rejectedAll' &&
    isNonEmptyString(context.coderOutput),
} as const satisfies Record<
  JumpableStateId,
  (context: ReviewContext) => boolean
>;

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

const bossReplyFields = (context: ReviewContext) => ({
  ...(context.pendingBossQuestion !== undefined
    ? { pendingBossQuestion: context.pendingBossQuestion }
    : {}),
  ...(context.bossReply !== undefined ? { bossReply: context.bossReply } : {}),
});

const acceptedOutcome = (
  source: WorkingStateId,
  target: StateKey,
  outcome: PlayerGuard,
) =>
  ({
    type: 'playbook.acceptedOutcome',
    params: { source, target, acceptedOutcome: outcome },
  }) as const;

/** Reviewer found unsettled findings: Coder answers them next (REVIEW-2). */
const hasFindingsArm = (
  source: 'firstReview' | 'firstReviewUnclassified' | 'reviewAfterFix' | 'reviewAfterRejection',
  guard: 'acceptHasFindings' | 'acceptInferredFindings' | 'acceptHasFindingsBeforeBound' = 'acceptHasFindings',
) =>
  ({
    guard,
    target: '#fixFindings',
    actions: [
      acceptedOutcome(source, 'fixFindings', 'hasFindings'),
      'rememberFindings',
      'clearBossReplyContext',
    ],
  }) as const;

/** Reviewer kept findings at the third round: they stay unsettled (DR-102). */
const unsettledArm = (source: 'reviewAfterFix' | 'reviewAfterRejection') =>
  ({
    guard: 'acceptHasFindingsAtBound',
    target: '#unsettled',
    actions: [
      acceptedOutcome(source, 'unsettled', 'hasFindings'),
      'rememberTerminalFindings',
      'clearBossReplyContext',
    ],
  }) as const;

/** Every eligible finding still goes to Coder before the bound. */
const readyArm = (source: 'reviewAfterFix' | 'reviewAfterRejection', atBound: boolean) => {
  const target = atBound ? 'passedWithFindings' : 'fixFindings';
  return {
    guard: atBound ? 'acceptReadyAtBound' : 'acceptReadyBeforeBound',
    target: `#${target}`,
    actions: [
      acceptedOutcome(source, target, 'readyWithFindings'),
      atBound ? 'rememberTerminalFindings' : 'rememberFindings',
      'clearBossReplyContext',
    ],
  } as const;
};

/** Reviewer affirmed a complete review with no unsettled findings. */
const noFindingsArm = (source: 'firstReview' | 'firstReviewUnclassified' | 'reviewAfterFix' | 'reviewAfterRejection') =>
  ({
    guard: 'acceptNoFindings',
    target: '#done',
    actions: [
      acceptedOutcome(source, 'done', 'noFindings'),
      'rememberEvaluatedRevision',
      'clearBossReplyContext',
    ],
  }) as const;

const suspendArm = (source: WorkingStateId) =>
  ({
    guard: 'acceptNeedsBossReply',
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

const startReviewArm = {
  guard: 'validStartReview',
  target: '#firstReviewUnclassified',
  actions: 'startReview',
} as const;

const meta = (stateId: Exclude<StateKey, 'done' | 'passedWithFindings' | 'unsettled'>, role?: ReviewRole) => ({
  playbook: {
    stateId,
    description: STATE_DESCRIPTIONS[stateId],
    ...(role === undefined ? {} : { role }),
  },
});

const finalMeta = (stateId: 'done' | 'passedWithFindings' | 'unsettled', terminal: 'success' | 'failure') => ({
  playbook: {
    stateId,
    description: STATE_DESCRIPTIONS[stateId],
    terminal,
  },
});

// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------

function newReview(callerInput: string): ReviewContext {
  return {
    callerInput, round: 1, declaredReviewKind: undefined, reviewKind: undefined, verifyDesign: undefined,
    reviewerOutput: undefined, coderOutput: undefined, latestCommit: undefined,
    coderOutcome: undefined, sourceReviewId: undefined, evaluatedRevision: undefined,
    findingsUnsettled: undefined, passedWithFindings: undefined,
    lastError: undefined, pendingBossQuestion: undefined, bossReply: undefined,
  };
}

function reviewRelays(context: ReviewContext) {
  const nextStep = context.reviewKind === 'design' ? "Design for CODE's first implementation task."
    : context.reviewKind === 'implementation' ? 'Implementation for delivery.'
    : "Identify whether the scope is design for CODE's first implementation task or implementation for delivery; ask Boss if unclear.";
  return {
    callerInput: context.callerInput, nextStep,
    designFindings: context.verifyDesign?.report.reviewerOutput ?? '',
    firstImplementationCommit: context.verifyDesign?.firstImplementationCommit ?? '',
  };
}

function firstReviewState(id: 'firstReview' | 'firstReviewUnclassified') {
  const inferred = id === 'firstReviewUnclassified';
  return {
    id, tags: 'playbook.busy', description: STATE_DESCRIPTIONS[id], meta: meta(id, 'reviewer'),
    invoke: {
      src: 'player',
      input: ({ context }: { context: ReviewContext }): FirstReviewPlayerInput => ({
        stateId: id, role: 'reviewer', sourceItem: 'REVIEW-1', prompt: FIRST_REVIEW_PROMPT,
        result: inferred ? UNCLASSIFIED_REVIEW_RESULT : FIRST_REVIEW_RESULT,
        ...reviewRelays(context), ...bossReplyFields(context),
      }),
      onDone: [
        hasFindingsArm(id, inferred ? 'acceptInferredFindings' : 'acceptHasFindings'),
        noFindingsArm(id), suspendArm(id), malformedPlayerOutputArm,
      ],
      onError: playerOnError,
    },
  } as const;
}

export const reviewMachine = setup({
  types: {
    context: {} as ReviewContext,
    events: {} as ReviewEvent,
    input: {} as ReviewInput,
    output: {} as ReviewOutput,
  },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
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
    startReview: assign(({ event }) =>
      event.type === 'START_REVIEW' ? newReview(event.callerInput) : {},
    ),
    readNestedReview: assign(({ event }) => {
      if (event.type !== 'START_NESTED_REVIEW') return {};
      try {
        const { request, handoff } = decodeReviewHandoff('review', event.wire);
        if (!isNonEmptyString(request)) throw new Error('The review request is empty');
        const declaredReviewKind: ReviewKind | undefined = handoff === undefined
          ? undefined : handoff.kind === 'review-design' ? 'design' : 'implementation';
        return {
          ...newReview(request),
          declaredReviewKind,
          reviewKind: declaredReviewKind,
          verifyDesign: handoff?.kind === 'verify-design' ? handoff : undefined,
        };
      } catch (error) {
        return { ...newReview(''), lastError: errorRecord(error) };
      }
    }),
    resetForInterrupt: assign(({ context, event }) => {
      const restart = event.type === 'BOSS_INTERRUPT' &&
        (event.targetId === 'firstReview' || event.targetId === 'firstReviewUnclassified');
      return {
        ...(restart ? {
          round: 1,
          reviewKind: context.declaredReviewKind,
          reviewerOutput: undefined,
          coderOutput: undefined,
          coderOutcome: undefined,
          latestCommit: undefined,
        } : {}),
        sourceReviewId: undefined, evaluatedRevision: undefined, findingsUnsettled: undefined,
        passedWithFindings: undefined,
        lastError: undefined, pendingBossQuestion: undefined, bossReply: undefined,
      };
    }),
    rememberFindings: assign(({ context, event }) => {
      const output = playerOutputOf(event);
      return output?.guard === 'hasFindings' || output?.guard === 'readyWithFindings'
        ? { reviewerOutput: output.reviewerOutput, reviewKind: context.reviewKind ?? output.reviewKind, lastError: undefined }
        : {};
    }),
    rememberCoderDisposition: assign(({ context, event }) => {
      const output = playerOutputOf(event);
      // Each disposition opens the next Reviewer round.
      const round = roundOf(context) + 1;
      if (output?.guard === 'committed') {
        return {
          coderOutput: output.coderOutput,
          latestCommit: output.latestCommit,
          coderOutcome: 'committed' as const,
          round,
          lastError: undefined,
        };
      }
      if (output?.guard === 'rejectedAll') {
        return {
          coderOutput: output.coderOutput,
          coderOutcome: 'rejectedAll' as const,
          round,
          lastError: undefined,
        };
      }
      return {};
    }),
    rememberTerminalFindings: assign(({ event }) => {
      const output = playerOutputOf(event);
      if (output?.guard !== 'hasFindings' && output?.guard !== 'readyWithFindings') return {};
      return {
        reviewerOutput: output.reviewerOutput, sourceReviewId: output.sourceReviewId,
        evaluatedRevision: output.evaluatedRevision,
        ...(output.guard === 'hasFindings' ? { findingsUnsettled: true as const } : { passedWithFindings: true as const }),
        lastError: undefined,
      };
    }),
    rememberEvaluatedRevision: assign(({ event }) => {
      const output = playerOutputOf(event);
      return output?.guard === 'noFindings'
        ? { evaluatedRevision: output.evaluatedRevision, lastError: undefined }
        : {};
    }),
    setPendingBossQuestion: assign(
      ({ event }, params: { readonly resumeStateId: ResumableStateId }) => {
        const output = playerOutputOf(event);
        if (output?.guard !== 'needsBossReply') return {};
        const metadata = RESUME_METADATA[params.resumeStateId];
        const pendingBossQuestion: PendingBossQuestion = {
          questionId: params.resumeStateId,
          resumeStateId: params.resumeStateId,
          sourceItem: metadata.sourceItem,
          asker: { kind: 'role', roleId: metadata.role },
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
              ? 'Player output declared needsBossReply without a question.'
              : 'Player output did not match an outcome declared for the working state.',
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
    acceptHasFindings: acceptsOutcome('hasFindings'),
    acceptInferredFindings: ({ event }) => {
      const output = playerOutputOf(event);
      return output?.guard === 'hasFindings' && output.reviewKind !== undefined;
    },
    acceptHasFindingsBeforeBound: laterFindings('hasFindings', false),
    acceptHasFindingsAtBound: laterFindings('hasFindings', true),
    acceptReadyBeforeBound: laterFindings('readyWithFindings', false),
    acceptReadyAtBound: laterFindings('readyWithFindings', true),
    acceptNoFindings: acceptsOutcome('noFindings'),
    acceptCommitted: acceptsOutcome('committed'),
    acceptRejectedAll: acceptsOutcome('rejectedAll'),
    acceptNeedsBossReply: acceptsOutcome('needsBossReply'),
    validStartReview,
    emptyBossReply,
  },
}).createMachine({
  id: 'review',
  initial: 'ready',
  context: {},
  output: ({ context }): ReviewOutput => {
    const { evaluatedRevision, reviewerOutput, sourceReviewId, verifyDesign } = context;
    // A retained terminal from before the bound carried only the report.
    // Return that historical failure without inventing provenance.
    if (context.findingsUnsettled && !sourceReviewId && !evaluatedRevision && isNonEmptyString(reviewerOutput)) {
      return { noUnsettledFindings: false, reviewerOutput };
    }
    if (!isNonEmptyString(evaluatedRevision)) throw new Error('REVIEW lacks an evaluated revision');
    const verification = verifyDesign === undefined ? {} : {
      verifiedDesign: {
        sourceReviewId: verifyDesign.report.sourceReviewId,
        designRevision: verifyDesign.report.evaluatedRevision,
        firstImplementationCommit: verifyDesign.firstImplementationCommit,
      },
    };
    if (context.findingsUnsettled || context.passedWithFindings) {
      if (!isNonEmptyString(reviewerOutput) || !sourceReviewId) throw new Error('REVIEW lacks the final findings or their source');
      const report = { reviewerOutput, sourceReviewId, evaluatedRevision };
      if (context.findingsUnsettled) return { noUnsettledFindings: false, ...report };
      if (!context.reviewKind) throw new Error('REVIEW lacks the next step for the findings');
      if (context.reviewKind === 'design') return { status: 'ready-with-findings', reviewKind: 'design', ...report };
      return { status: 'ready-with-findings', reviewKind: 'implementation', ...report, ...verification };
    }
    return { noUnsettledFindings: true, evaluatedRevision, ...verification };
  },
  on: {
    BOSS_INTERRUPT: bossInterrupts([
      'firstReview',
      'firstReviewUnclassified',
      'fixFindings',
      'reviewAfterFix',
      'reviewAfterRejection',
    ] as const),
  },
  states: {
    ready: {
      id: 'ready',
      tags: 'playbook.parked',
      description: STATE_DESCRIPTIONS.ready,
      meta: meta('ready'),
      on: {
        START_REVIEW: startReviewArm,
        START_NESTED_REVIEW: { target: 'checkEntry', actions: 'readNestedReview' },
      },
    },
    checkEntry: {
      meta: meta('checkEntry'),
      description: STATE_DESCRIPTIONS.checkEntry,
      always: [
        { guard: ({ context }) => context.lastError !== undefined, target: 'failed' },
        { guard: ({ context }) => context.declaredReviewKind !== undefined, target: 'firstReview' },
        { target: 'firstReviewUnclassified' },
      ],
    },
    firstReview: firstReviewState('firstReview'),
    firstReviewUnclassified: firstReviewState('firstReviewUnclassified'),
    fixFindings: {
      id: 'fixFindings',
      tags: 'playbook.busy',
      description: STATE_DESCRIPTIONS.fixFindings,
      meta: meta('fixFindings', 'coder'),
      invoke: {
        src: 'player',
        input: ({ context }): FixFindingsPlayerInput => ({
          stateId: 'fixFindings',
          role: 'coder',
          sourceItem: 'REVIEW-2',
          prompt: FIX_FINDINGS_PROMPT,
          result: FIX_FINDINGS_RESULT,
          ...reviewRelays(context),
          ...(context.reviewerOutput !== undefined
            ? { reviewerOutput: context.reviewerOutput }
            : {}),
          ...bossReplyFields(context),
        }),
        onDone: [
          {
            guard: 'acceptCommitted',
            target: '#reviewAfterFix',
            actions: [
              acceptedOutcome('fixFindings', 'reviewAfterFix', 'committed'),
              'rememberCoderDisposition',
              'clearBossReplyContext',
            ],
          },
          {
            guard: 'acceptRejectedAll',
            target: '#reviewAfterRejection',
            actions: [
              acceptedOutcome('fixFindings', 'reviewAfterRejection', 'rejectedAll'),
              'rememberCoderDisposition',
              'clearBossReplyContext',
            ],
          },
          suspendArm('fixFindings'),
          malformedPlayerOutputArm,
        ],
        onError: playerOnError,
      },
    },
    reviewAfterFix: {
      id: 'reviewAfterFix',
      tags: 'playbook.busy',
      description: STATE_DESCRIPTIONS.reviewAfterFix,
      meta: { playbook: { ...meta('reviewAfterFix', 'reviewer').playbook, result: LATER_REVIEW_RESULT } },
      invoke: {
        src: 'player',
        input: ({ context }): ReviewAfterFixPlayerInput => ({
          stateId: 'reviewAfterFix',
          role: 'reviewer',
          sourceItem: 'REVIEW-3',
          prompt: REVIEW_AFTER_FIX_PROMPT,
          result: LATER_REVIEW_RESULT,
          reviewerOutput: context.reviewerOutput,
          ...reviewRelays(context),
          ...(context.latestCommit !== undefined
            ? { latestCommit: context.latestCommit }
            : {}),
          ...(context.coderOutput !== undefined
            ? { coderOutput: context.coderOutput }
            : {}),
          ...bossReplyFields(context),
        }),
        onDone: [
          hasFindingsArm('reviewAfterFix', 'acceptHasFindingsBeforeBound'),
          unsettledArm('reviewAfterFix'),
          readyArm('reviewAfterFix', false),
          readyArm('reviewAfterFix', true),
          noFindingsArm('reviewAfterFix'),
          suspendArm('reviewAfterFix'),
          malformedPlayerOutputArm,
        ],
        onError: playerOnError,
      },
    },
    reviewAfterRejection: {
      id: 'reviewAfterRejection',
      tags: 'playbook.busy',
      description: STATE_DESCRIPTIONS.reviewAfterRejection,
      meta: { playbook: { ...meta('reviewAfterRejection', 'reviewer').playbook, result: LATER_REVIEW_RESULT } },
      invoke: {
        src: 'player',
        input: ({ context }): ReviewAfterRejectionPlayerInput => ({
          stateId: 'reviewAfterRejection',
          role: 'reviewer',
          sourceItem: 'REVIEW-4',
          prompt: REVIEW_AFTER_REJECTION_PROMPT,
          result: LATER_REVIEW_RESULT,
          reviewerOutput: context.reviewerOutput,
          ...reviewRelays(context),
          ...(context.coderOutput !== undefined
            ? { coderOutput: context.coderOutput }
            : {}),
          ...bossReplyFields(context),
        }),
        onDone: [
          hasFindingsArm('reviewAfterRejection', 'acceptHasFindingsBeforeBound'),
          unsettledArm('reviewAfterRejection'),
          readyArm('reviewAfterRejection', false),
          readyArm('reviewAfterRejection', true),
          noFindingsArm('reviewAfterRejection'),
          suspendArm('reviewAfterRejection'),
          malformedPlayerOutputArm,
        ],
        onError: playerOnError,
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
          ...resumableStates([
            'firstReview',
            'firstReviewUnclassified',
            'fixFindings',
            'reviewAfterFix',
            'reviewAfterRejection',
          ] as const),
        ],
        START_REVIEW: startReviewArm,
      },
    },
    failed: {
      id: 'failed',
      tags: 'playbook.parked',
      description: STATE_DESCRIPTIONS.failed,
      meta: meta('failed'),
      on: {
        START_REVIEW: startReviewArm,
      },
    },
    done: {
      id: 'done',
      type: 'final',
      description: STATE_DESCRIPTIONS.done,
      meta: finalMeta('done', 'success'),
    },
    passedWithFindings: {
      id: 'passedWithFindings', type: 'final', description: STATE_DESCRIPTIONS.passedWithFindings,
      meta: finalMeta('passedWithFindings', 'success'),
    },
    unsettled: {
      id: 'unsettled',
      type: 'final',
      description: STATE_DESCRIPTIONS.unsettled,
      meta: finalMeta('unsettled', 'failure'),
    },
  },
});

export default reviewMachine;
