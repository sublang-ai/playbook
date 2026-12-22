// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
//
// FSM object artifact compiled from ./review.gears.md by gears2fsm.
// It declares only the machine, its actor contracts, and typed inputs; the
// linked runtime supplies the `player` actor implementation.

import { assign, fromPromise, setup } from 'xstate';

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
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export interface FirstReviewPlayerInput extends PlayerInputBase {
  readonly stateId: 'firstReview';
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
  readonly dispositionFindings?: string;
  /** `<latest-commit>`: the receipt-owned latest review-fix commit. */
  readonly latestCommit?: string;
  /** `<coder-output>`: Coder's verbatim final text of the latest fix round. */
  readonly coderOutput?: string;
}

export interface ReviewAfterRejectionPlayerInput extends PlayerInputBase {
  readonly stateId: 'reviewAfterRejection';
  readonly role: 'reviewer';
  readonly sourceItem: 'REVIEW-4';
  readonly dispositionFindings?: string;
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
      readonly guard: 'hasFindings' | 'readyWithFindings' | 'noFindings';
      readonly reviewerOutput: string;
      /** Effect-owned: the HEAD observed by the unchanged receipt. */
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
export interface ReviewOutput {
  readonly verdict: 'clean' | 'ready-with-findings' | 'blocked';
  readonly evaluatedRevision: string;
  readonly reviewerOutput: string;
}

/** The machine reads no input: the caller input arrives on `START_REVIEW`. */
export type ReviewInput = Readonly<Record<never, never>>;

export interface ReviewContext {
  /** `<caller-input>`: the caller's intent, review scope, and context. */
  readonly callerInput?: string;
  /** The current round's completed assessment, when present. */
  readonly assessment?: ReviewOutput;
  /** Older checkpoints kept their current or preceding report in this slot. */
  readonly reviewerOutput?: string;
  /** `<disposition-findings>`: the findings supplied for the accepted disposition. */
  readonly dispositionFindings?: string;
  /** `<coder-output>`: Coder's verbatim final text of the latest fix round. */
  readonly coderOutput?: string;
  /** `<latest-commit>`: the accepted, receipt-owned latest review-fix commit. */
  readonly latestCommit?: string;
  /** Coder's accepted disposition of the latest findings. */
  readonly coderOutcome?: CoderOutcome;
  /** The Reviewer round in progress: 1 at the first review, +1 per Coder disposition. */
  readonly round?: number;
  readonly lastError?: ErrorRecord;
  readonly pendingBossQuestion?: PendingBossQuestion;
  readonly bossReply?: string;
}

export type ReviewEvent =
  | { readonly type: 'START_REVIEW'; readonly callerInput: string }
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
  "Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.",
  "Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.",
  "Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.",
  "Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.",
  "For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.",
  "Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.",
].join('\n');

const FIRST_REVIEW_PROMPT = [
  "Begin the review. Read the commit messages in scope for context and rationale.",
  "",
  REVIEW_INSTRUCTIONS,
  "",
  "> Original request: <caller-input>",
].join('\n');

const FIX_FINDINGS_PROMPT = [
  "Accept or rebut each finding against the request. Rebut any that asks for work beyond it. Fix the root cause of every accepted finding in the simplest reliable way, including other material instances in scope. If fixes keep adding exceptions or patches, replace the design instead. Give concrete evidence for each rebuttal. Keep the resolved scope and every disposition in your report.",
  "Preserve unrelated existing changes. If a fix requires a decision about Boss's changes, ask one question naming the affected paths and alternatives before acting.",
  "Rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale required checks on inputs matching the review-fix commit. Reuse passes whose definitions and inputs still match. Record the procedures and results in the disposition and commit message, with any applicable reference from the request.",
  "For accepted findings, make one new review-fix commit following @specs/packages/git.md. Explain the changes and verification and credit Coder <coder-llm> and Reviewer <reviewer-llm> as contributors.",
  "If rebutting every finding, leave the repository unchanged and report the supporting evidence.",
  "",
  "> Original request: <caller-input>",
  "> Reviewer findings: <reviewer-output>",
].join('\n');

const REVIEW_AFTER_FIX_PROMPT = [
  "Review the cumulative committed scope, paying particular attention to the latest review-fix commit and its message.",
  "",
  REVIEW_INSTRUCTIONS,
  "",
  "> Original request: <caller-input>",
  "> Previous findings: <disposition-findings>",
  "> Coder output: <coder-output>",
  "> Latest commit: <latest-commit>",
].join('\n');

const REVIEW_AFTER_REJECTION_PROMPT = [
  "Review the same committed scope with Coder's rebuttals in view.",
  "",
  REVIEW_INSTRUCTIONS,
  "",
  "> Original request: <caller-input>",
  "> Previous findings: <disposition-findings>",
  "> Coder output: <coder-output>",
].join('\n');

const COMPLETED_ASSESSMENT =
  "The requested assessment must be complete. A progress report, status update or promise of later work supports no review outcome. Finding numbering and presentation format do not determine the verdict. Output shall include `reviewerOutput: <verbatim final text>` and `evaluatedRevision: <matching unchanged receipt’s observed HEAD>`.";

const NEEDS_BOSS_REPLY_DESCRIPTION =
  "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

const REVIEW_RESULT = {
  hasFindings:
    "Reviewer resolved the scope and reported remaining findings without affirmative evidence that every finding permits the stated use. This includes any blocking finding, missing, failed or stale required check evidence (including a pass on uncommitted inputs), unexplained or disputed findings without resolving evidence, and findings with no stated use. " +
    COMPLETED_ASSESSMENT,
  readyWithFindings:
    "Reviewer resolved the scope, accounted for prior findings and affirmed that every remaining finding permits the use stated in the request under its criteria, explaining the action and evidence that would settle each. All required checks have passing evidence at the evaluated revision. " +
    COMPLETED_ASSESSMENT,
  noFindings:
    "Reviewer resolved the scope, affirmatively completed the requested assessment and reported no remaining findings. Every prior finding is settled by evidence and every required check has passing evidence at the evaluated revision. " +
    COMPLETED_ASSESSMENT,
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const FIX_FINDINGS_RESULT = {
  committed:
    "Coder disposed of every finding and made one new review-fix commit. The commit and disposition record the passing results for changed or previously unproved required checks on the fix inputs and any applicable request reference. Output shall include `coderOutput: <verbatim final text>` and `latestCommit: <receipt-owned commit identity>`.",
  rejectedAll:
    "Coder rebutted every finding with evidence, changed nothing and made no commit. Output shall include `coderOutput: <verbatim final text>`.",
  needsBossReply: NEEDS_BOSS_REPLY_DESCRIPTION,
} as const;

const STATE_DESCRIPTIONS = {
  ready: 'Waiting for a caller to start a review.',
  passedWithFindings: "Review complete. The reviewed scope is ready for the stated use with the reported findings.",
  firstReview: "Reviewer identifies the requested committed scope and evaluates it in the first round.",
  fixFindings: "Coder accepts or rebuts each of Reviewer's findings and commits any accepted fixes.",
  reviewAfterFix: "Reviewer runs the next review round over the cumulative committed scope after a review-fix commit.",
  reviewAfterRejection: "Reviewer runs the next review round after Coder rebutted every finding without a commit.",
  awaitBossReply: "Waiting for Boss to answer the acting agent's question.",
  failed:
    'REVIEW parked after a failure and waits for Boss to restart or resume it.',
  done: "Review complete. No findings remain at the evaluated revision.",
  unsettled: "Review complete after three rounds. Remaining findings block readiness at the evaluated revision.",
} as const;

type StateKey = keyof typeof STATE_DESCRIPTIONS;

const RESUME_METADATA = {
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

const isFullGitOid = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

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
    case 'noFindings':
      return isNonEmptyString(output.reviewerOutput) && isFullGitOid(output.evaluatedRevision)
        ? {
            guard: output.guard,
            reviewerOutput: output.reviewerOutput,
            evaluatedRevision: output.evaluatedRevision,
          }
        : undefined;
    case 'committed':
      return isNonEmptyString(output.coderOutput) &&
        isFullGitOid(output.latestCommit)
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

function findingsAtBound(outcome: 'hasFindings' | 'readyWithFindings', atBound: boolean) {
  return ({ context, event }: ContextEventArgs): boolean =>
    playerOutputOf(event)?.guard === outcome &&
    (roundOf(context) >= MAX_REVIEW_ROUNDS) === atBound;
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

type LaterReviewerStateId = 'reviewAfterFix' | 'reviewAfterRejection';

function findingsForLaterReviewer(context: ReviewContext, stateId: LaterReviewerStateId): string | undefined {
  if (context.dispositionFindings !== undefined) return context.dispositionFindings;
  // Older parked waits kept their invocation's findings in reviewerOutput.
  // Use that slot only to continue the same wait with its answer.
  const matchesDisposition = stateId === 'reviewAfterFix'
    ? context.coderOutcome === 'committed' && isFullGitOid(context.latestCommit)
    : context.coderOutcome === 'rejectedAll';
  if (context.pendingBossQuestion?.resumeStateId === stateId && context.bossReply !== undefined &&
      matchesDisposition && isNonEmptyString(context.coderOutput)) {
    return context.reviewerOutput;
  }
  return undefined;
}

/** Typed context each jumpable working leaf needs to be entered safely. */
const INTERRUPT_PRECONDITIONS = {
  firstReview: (context: ReviewContext) => isNonEmptyString(context.callerInput),
  fixFindings: (context: ReviewContext) =>
    roundOf(context) < MAX_REVIEW_ROUNDS &&
    isNonEmptyString(context.callerInput) &&
    isNonEmptyString(context.assessment?.reviewerOutput ??
      (roundOf(context) === 1 && context.coderOutcome === undefined
        ? context.reviewerOutput : undefined)),
  reviewAfterFix: (context: ReviewContext) =>
    isNonEmptyString(context.callerInput) &&
    context.coderOutcome === 'committed' &&
    isFullGitOid(context.latestCommit) &&
    isNonEmptyString(context.dispositionFindings) &&
    isNonEmptyString(context.coderOutput),
  reviewAfterRejection: (context: ReviewContext) =>
    isNonEmptyString(context.callerInput) &&
    context.coderOutcome === 'rejectedAll' &&
    isNonEmptyString(context.dispositionFindings) &&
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

type ReviewerStateId = Exclude<WorkingStateId, 'fixFindings'>;

const VERDICTS = {
  hasFindings: 'blocked',
  readyWithFindings: 'ready-with-findings',
  noFindings: 'clean',
} as const satisfies Record<Exclude<ReviewerOutput['guard'], 'needsBossReply'>, ReviewOutput['verdict']>;

const reviewerArm = <
  Guard extends 'acceptHasFindings' | 'acceptReady' | 'acceptHasFindingsBeforeBound' |
    'acceptHasFindingsAtBound' | 'acceptReadyBeforeBound' | 'acceptReadyAtBound' | 'acceptNoFindings',
  Target extends 'done' | 'unsettled' | 'passedWithFindings' | 'fixFindings',
>(
  source: ReviewerStateId,
  target: Target,
  outcome: keyof typeof VERDICTS,
  guard: Guard,
) => ({
  guard,
  target: `#${target}` as const,
  actions: [
    acceptedOutcome(source, target, outcome),
    'rememberAssessment',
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
  target: '#firstReview',
  actions: 'startReview',
} as const;

const meta = (stateId: Exclude<StateKey, 'done' | 'passedWithFindings' | 'unsettled'>, role?: ReviewRole) => ({
  playbook: {
    stateId,
    description: STATE_DESCRIPTIONS[stateId],
    ...(role === undefined ? {} : { role }),
  },
});

const finalMeta = (stateId: 'done' | 'passedWithFindings' | 'unsettled') => ({
  playbook: {
    stateId,
    description: STATE_DESCRIPTIONS[stateId],
    terminal: 'success' as const,
  },
});

// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------

const clearAssessment = {
  assessment: undefined,
  reviewerOutput: undefined,
  evaluatedRevision: undefined,
  verdict: undefined,
};

function newReview(callerInput: string): ReviewContext {
  return {
    ...clearAssessment,
    callerInput,
    round: 1,
    dispositionFindings: undefined,
    coderOutput: undefined,
    latestCommit: undefined,
    coderOutcome: undefined,
    lastError: undefined,
    pendingBossQuestion: undefined,
    bossReply: undefined,
  };
}

function reviewerTransitions(state: ReviewerStateId) {
  const findings = state === 'firstReview' ? [
    reviewerArm(state, 'fixFindings', 'hasFindings', 'acceptHasFindings'),
    reviewerArm(state, 'fixFindings', 'readyWithFindings', 'acceptReady'),
  ] : [
    reviewerArm(state, 'fixFindings', 'hasFindings', 'acceptHasFindingsBeforeBound'),
    reviewerArm(state, 'unsettled', 'hasFindings', 'acceptHasFindingsAtBound'),
    reviewerArm(state, 'fixFindings', 'readyWithFindings', 'acceptReadyBeforeBound'),
    reviewerArm(state, 'passedWithFindings', 'readyWithFindings', 'acceptReadyAtBound'),
  ];
  return [
    ...findings,
    reviewerArm(state, 'done', 'noFindings', 'acceptNoFindings'),
    suspendArm(state),
    malformedPlayerOutputArm,
  ] as const;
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
    resetForInterrupt: assign(({ context, event }) => {
      if (event.type !== 'BOSS_INTERRUPT') return {};
      if (event.targetId === 'firstReview' && context.callerInput !== undefined) {
        return newReview(context.callerInput);
      }
      return {
        ...(event.targetId === 'fixFindings' ? {} : clearAssessment),
        lastError: undefined,
        pendingBossQuestion: undefined,
        bossReply: undefined,
      };
    }),
    rememberAssessment: assign(({ event }) => {
      const output = playerOutputOf(event);
      if (output?.guard !== 'hasFindings' && output?.guard !== 'readyWithFindings' &&
          output?.guard !== 'noFindings') return {};
      return {
        ...clearAssessment,
        assessment: {
          verdict: VERDICTS[output.guard],
          reviewerOutput: output.reviewerOutput,
          evaluatedRevision: output.evaluatedRevision,
        },
        lastError: undefined,
      };
    }),
    rememberCoderDisposition: assign(({ context, event }) => {
      const output = playerOutputOf(event);
      if (output?.guard !== 'committed' && output?.guard !== 'rejectedAll') return {};
      return {
        ...clearAssessment,
        dispositionFindings: context.assessment?.reviewerOutput ?? context.reviewerOutput,
        coderOutput: output.coderOutput,
        latestCommit: output.guard === 'committed' ? output.latestCommit : undefined,
        coderOutcome: output.guard,
        round: roundOf(context) + 1,
        lastError: undefined,
      };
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
    acceptReady: acceptsOutcome('readyWithFindings'),
    acceptHasFindingsBeforeBound: findingsAtBound('hasFindings', false),
    acceptHasFindingsAtBound: findingsAtBound('hasFindings', true),
    acceptReadyBeforeBound: findingsAtBound('readyWithFindings', false),
    acceptReadyAtBound: findingsAtBound('readyWithFindings', true),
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
    const { verdict, evaluatedRevision, reviewerOutput } = context.assessment ?? {};
    if (verdict === undefined || !isFullGitOid(evaluatedRevision) || !isNonEmptyString(reviewerOutput)) {
      throw new Error('REVIEW finished without a complete receipt-backed assessment');
    }
    return { verdict, evaluatedRevision, reviewerOutput };
  },
  on: {
    BOSS_INTERRUPT: bossInterrupts([
      'firstReview',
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
      },
    },
    firstReview: {
      id: 'firstReview',
      tags: 'playbook.busy',
      description: STATE_DESCRIPTIONS.firstReview,
      meta: { playbook: { ...meta('firstReview', 'reviewer').playbook, result: REVIEW_RESULT } },
      invoke: {
        src: 'player',
        input: ({ context }): FirstReviewPlayerInput => ({
          stateId: 'firstReview',
          role: 'reviewer',
          sourceItem: 'REVIEW-1',
          prompt: FIRST_REVIEW_PROMPT,
          result: REVIEW_RESULT,
          callerInput: context.callerInput,
          ...bossReplyFields(context),
        }),
        onDone: reviewerTransitions('firstReview'),
        onError: playerOnError,
      },
    },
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
          callerInput: context.callerInput,
          reviewerOutput: context.assessment?.reviewerOutput ?? context.reviewerOutput,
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
      meta: { playbook: { ...meta('reviewAfterFix', 'reviewer').playbook, result: REVIEW_RESULT } },
      invoke: {
        src: 'player',
        input: ({ context }): ReviewAfterFixPlayerInput => ({
          stateId: 'reviewAfterFix',
          role: 'reviewer',
          sourceItem: 'REVIEW-3',
          prompt: REVIEW_AFTER_FIX_PROMPT,
          result: REVIEW_RESULT,
          dispositionFindings: findingsForLaterReviewer(context, 'reviewAfterFix'),
          callerInput: context.callerInput,
          ...(context.latestCommit !== undefined
            ? { latestCommit: context.latestCommit }
            : {}),
          ...(context.coderOutput !== undefined
            ? { coderOutput: context.coderOutput }
            : {}),
          ...bossReplyFields(context),
        }),
        onDone: reviewerTransitions('reviewAfterFix'),
        onError: playerOnError,
      },
    },
    reviewAfterRejection: {
      id: 'reviewAfterRejection',
      tags: 'playbook.busy',
      description: STATE_DESCRIPTIONS.reviewAfterRejection,
      meta: { playbook: { ...meta('reviewAfterRejection', 'reviewer').playbook, result: REVIEW_RESULT } },
      invoke: {
        src: 'player',
        input: ({ context }): ReviewAfterRejectionPlayerInput => ({
          stateId: 'reviewAfterRejection',
          role: 'reviewer',
          sourceItem: 'REVIEW-4',
          prompt: REVIEW_AFTER_REJECTION_PROMPT,
          result: REVIEW_RESULT,
          dispositionFindings: findingsForLaterReviewer(context, 'reviewAfterRejection'),
          callerInput: context.callerInput,
          ...(context.coderOutput !== undefined
            ? { coderOutput: context.coderOutput }
            : {}),
          ...bossReplyFields(context),
        }),
        onDone: reviewerTransitions('reviewAfterRejection'),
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
      meta: finalMeta('done'),
    },
    passedWithFindings: {
      id: 'passedWithFindings',
      type: 'final',
      description: STATE_DESCRIPTIONS.passedWithFindings,
      meta: finalMeta('passedWithFindings'),
    },
    unsettled: {
      id: 'unsettled',
      type: 'final',
      description: STATE_DESCRIPTIONS.unsettled,
      meta: finalMeta('unsettled'),
    },
  },
});

export default reviewMachine;
