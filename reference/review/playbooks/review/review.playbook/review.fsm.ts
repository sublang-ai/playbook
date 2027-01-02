// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';

export type JsonValue =
    | null
    | boolean
    | number
    | string
    | readonly JsonValue[]
    | { readonly [key: string]: JsonValue };

export type ReviewVerdict = 'clean' | 'ready-with-findings' | 'blocked';

export type ReviewerStateId = 'firstReview' | 'fixReview' | 'rebuttalReview';
export type ResumableStateId = ReviewerStateId | 'disposition' | 'correction';
export type JumpTargetId = ReviewerStateId | 'disposition';
export type DispositionKind = 'committed' | 'rejectedAll';

export type BossQuestionAsker = { readonly kind: 'captain' } | { readonly kind: 'role'; readonly roleId: string };

export interface PendingBossQuestion {
    readonly questionId: string;
    readonly resumeStateId: string;
    readonly sourceItem: string;
    readonly asker: BossQuestionAsker;
    readonly question: string;
}

export interface ReviewError {
    readonly name: string;
    readonly message: string;
    readonly stack?: string;
}

export interface ReviewMachineInput {
    readonly callerInput?: string;
}

export interface ReviewOutput {
    readonly verdict: ReviewVerdict;
    readonly evaluatedRevision: string;
    readonly reviewerOutput: string;
}

export interface ReviewContext {
    callerInput: string | undefined;
    round: number;
    evaluatedRevision: string | undefined;
    observed?: string | undefined;
    before: string | undefined;
    checkResult: string | undefined;
    rebuttalCheck?: string | undefined;
    reviewerOutput: string | undefined;
    findingsRound: number | undefined;
    coderOutput: string | undefined;
    dispositionFindings: string | undefined;
    dispositionKind: DispositionKind | undefined;
    correctionSent: boolean;
    verdict: ReviewVerdict | undefined;
    failureReport: string | undefined;
    pendingBossQuestion: PendingBossQuestion | undefined;
    bossReply: string | undefined;
    lastError: ReviewError | undefined;
}

export type ReviewEvent =
    | { type: 'BOSS_TASK'; callerInput?: string }
    | { type: 'BOSS_INTERRUPT'; targetId: JumpTargetId }
    | { type: 'BOSS_REPLY'; answer: string; questionId?: string };

export interface PlayerInput {
    readonly stateId: ResumableStateId;
    readonly role: 'coder' | 'reviewer';
    readonly sourceItem: string;
    readonly prompt: string;
    readonly result: Readonly<Record<string, string>>;
    readonly callerInput?: string;
    readonly reviewerOutput?: string;
    readonly dispositionFindings?: string;
    readonly coderOutput?: string;
    readonly evaluatedRevision?: string;
    readonly checkResult?: string;
    readonly pendingBossQuestion?: PendingBossQuestion;
    readonly bossReply?: string;
}

export type PlayerOutput =
    | { readonly guard: 'noFindings'; readonly reviewerOutput: string }
    | { readonly guard: 'readyWithFindings'; readonly reviewerOutput: string }
    | { readonly guard: 'hasFindings'; readonly reviewerOutput: string }
    | { readonly guard: 'committed'; readonly coderOutput: string }
    | { readonly guard: 'rejectedAll'; readonly coderOutput: string }
    | { readonly guard: 'replied' }
    | { readonly guard: 'needsBossReply'; readonly question: string };

export interface ScriptInput {
    readonly stateId: 'readHead' | 'observeFolder' | 'checkFix' | 'checkRebuttal';
    readonly sourceItem: string;
    readonly command: string;
    readonly values: Readonly<Record<string, string | undefined>>;
    readonly result: Readonly<Record<string, string>>;
    readonly keepStdout?: true;
}

export type ScriptOutput =
    | { readonly guard: 'read'; readonly exitStatus: number; readonly stdout: string }
    | { readonly guard: 'failed'; readonly exitStatus: number; readonly stdout: string }
    | { readonly guard: 'observed'; readonly exitStatus: number; readonly stdout: string }
    | { readonly guard: 'passed'; readonly exitStatus: number; readonly stdout: string }
    | { readonly guard: 'refused'; readonly exitStatus: number; readonly stdout: string };

export const concurrentRoleSets: readonly (readonly string[])[] = [];

const THIRD_ROUND = 3;

function isNonblank(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

function closedOutput(event: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
    if (typeof event !== 'object' || event === null) return undefined;
    const output = (event as { output?: unknown }).output;
    if (typeof output !== 'object' || output === null || Array.isArray(output)) return undefined;
    const prototype = Object.getPrototypeOf(output);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const own = Reflect.ownKeys(output);
    if (own.length !== keys.length) return undefined;
    for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(output, key);
        if (!descriptor?.enumerable || !('value' in descriptor)) return undefined;
    }
    return output as Record<string, unknown>;
}

function scriptOutput(event: unknown): ScriptOutput | undefined {
    const output = closedOutput(event, ['guard', 'exitStatus', 'stdout']);
    if (!output) return undefined;
    const { guard, exitStatus, stdout } = output;
    if (typeof stdout !== 'string') return undefined;
    if (typeof exitStatus !== 'number' || !Number.isInteger(exitStatus) || exitStatus < 0) return undefined;
    if ((guard === 'read' || guard === 'passed') && !isRevision(stdout)) return undefined;
    if (guard === 'read' || guard === 'observed' || guard === 'passed') {
        return exitStatus === 0 ? { guard, exitStatus, stdout } : undefined;
    }
    if (guard === 'failed' || guard === 'refused') {
        return exitStatus > 0 ? { guard, exitStatus, stdout } : undefined;
    }
    return undefined;
}

function assessmentOutput(event: unknown): { guard: 'noFindings' | 'readyWithFindings' | 'hasFindings'; reviewerOutput: string } | undefined {
    const output = closedOutput(event, ['guard', 'reviewerOutput']);
    if (!output) return undefined;
    const { guard, reviewerOutput } = output;
    if (guard !== 'noFindings' && guard !== 'readyWithFindings' && guard !== 'hasFindings') return undefined;
    return isNonblank(reviewerOutput) ? { guard, reviewerOutput } : undefined;
}

function dispositionOutput(event: unknown): { guard: DispositionKind; coderOutput: string } | undefined {
    const output = closedOutput(event, ['guard', 'coderOutput']);
    if (!output) return undefined;
    const { guard, coderOutput } = output;
    if (guard !== 'committed' && guard !== 'rejectedAll') return undefined;
    return isNonblank(coderOutput) ? { guard, coderOutput } : undefined;
}

function questionOutput(event: unknown): string | undefined {
    const output = closedOutput(event, ['guard', 'question']);
    if (!output || output.guard !== 'needsBossReply') return undefined;
    return isNonblank(output.question) ? output.question : undefined;
}

function normalizeError(event: unknown): ReviewError {
    const error = typeof event === 'object' && event !== null ? (event as { error?: unknown }).error : undefined;
    if (error instanceof Error) {
        return typeof error.stack === 'string'
            ? { name: error.name, message: error.message, stack: error.stack }
            : { name: error.name, message: error.message };
    }
    return { name: 'Error', message: typeof error === 'string' ? error : 'The invoked actor failed.' };
}

function isRevision(value: unknown): value is string {
    return typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
}

function dueReview(context: ReviewContext): ReviewerStateId | undefined {
    if (!isNonblank(context.callerInput)) return undefined;
    if (context.dispositionKind === undefined) return context.round === 1 ? 'firstReview' : undefined;
    if (context.round !== 2 && context.round !== THIRD_ROUND) return undefined;
    if (typeof context.dispositionFindings !== 'string' || typeof context.coderOutput !== 'string') return undefined;
    if (context.dispositionKind === 'committed') return 'fixReview';
    return context.dispositionKind === 'rejectedAll' ? 'rebuttalReview' : undefined;
}

const questionSources = {
    firstReview: 'review-1',
    fixReview: 'review-3',
    rebuttalReview: 'review-4',
    disposition: 'review-2',
    correction: 'review-31',
} as const;

function canEnter(context: ReviewContext, targetId: unknown): boolean {
    if (targetId === 'correction') {
        return typeof context.checkResult === 'string' && typeof context.before === 'string' &&
            context.correctionSent === true && dueReview(context) === 'fixReview';
    }
    if (targetId !== 'disposition' && context.before !== undefined) return false;
    if (targetId === 'firstReview') {
        return isNonblank(context.callerInput) && isRevision(context.evaluatedRevision);
    }
    if (targetId === 'fixReview' || targetId === 'rebuttalReview') {
        return isRevision(context.evaluatedRevision) && dueReview(context) === targetId;
    }
    if (targetId === 'disposition') {
        return (
            isNonblank(context.callerInput) &&
            typeof context.before === 'string' &&
            typeof context.reviewerOutput === 'string' &&
            context.findingsRound === context.round &&
            (context.round === 1 || context.round === 2)
        );
    }
    return false;
}

function freshContext(callerInput: string | undefined): ReviewContext {
    return {
        callerInput,
        round: 1,
        evaluatedRevision: undefined,
        observed: undefined,
        before: undefined,
        checkResult: undefined,
        rebuttalCheck: undefined,
        reviewerOutput: undefined,
        findingsRound: undefined,
        coderOutput: undefined,
        dispositionFindings: undefined,
        dispositionKind: undefined,
        correctionSent: false,
        verdict: undefined,
        failureReport: undefined,
        pendingBossQuestion: undefined,
        bossReply: undefined,
        lastError: undefined,
    };
}

function terminalOutput(context: ReviewContext): ReviewOutput {
    const { verdict, evaluatedRevision, reviewerOutput } = context;
    if (verdict === undefined || typeof evaluatedRevision !== 'string' || typeof reviewerOutput !== 'string') {
        throw new Error('review reached a terminal without an accepted assessment');
    }
    return { verdict, evaluatedRevision, reviewerOutput };
}

function bossInterrupts<const T extends readonly JumpTargetId[]>(ids: T) {
    return ids.map(
        (targetId) =>
            ({
                guard: { type: 'canInterruptTo', params: { targetId } },
                target: `#${targetId}`,
                reenter: true,
                actions: [{ type: 'prepareJump', params: { targetId } }],
            }) as const,
    );
}

function resumableStates<const T extends readonly ResumableStateId[]>(ids: T) {
    return ids.map(
        (stateId) =>
            ({
                guard: { type: 'canResume', params: { stateId } },
                target: `#${stateId}`,
                reenter: true,
                actions: [{ type: 'recordBossReply' }],
            }) as const,
    );
}

const entryTask = {
    guard: 'entryHasRequest',
    target: '#readHead',
    actions: 'startReview',
} as const;

export const reviewMachine = setup({
    types: {
        context: {} as ReviewContext,
        events: {} as ReviewEvent,
        input: {} as ReviewMachineInput | undefined,
        output: {} as ReviewOutput,
    },
    actors: {
        player: fromPromise<PlayerOutput, PlayerInput>(async () => {
            throw new Error('player actor must be provided by the runner');
        }),
        script: fromPromise<ScriptOutput, ScriptInput>(async () => {
            throw new Error('script actor must be provided by the runner');
        }),
    },
    guards: {
        entryHasRequest: ({ context, event }) =>
            event.type === 'BOSS_TASK' &&
            (event.callerInput === undefined ? isNonblank(context.callerInput) : isNonblank(event.callerInput)),
        headRead: ({ context, event }, params: { due: ReviewerStateId }) =>
            scriptOutput(event)?.guard === 'read' && dueReview(context) === params.due,
        scriptExitedNonzero: ({ event }, params: { guard: 'failed' | 'refused' }) =>
            scriptOutput(event)?.guard === params.guard,
        folderObserved: ({ context, event }) =>
            scriptOutput(event)?.guard === 'observed' &&
            isNonblank(context.callerInput) &&
            typeof context.reviewerOutput === 'string' &&
            context.findingsRound === context.round &&
            context.round < THIRD_ROUND,
        rebuttalPassed: ({ context, event }) =>
            scriptOutput(event)?.guard === 'passed' && dueReview(context) === 'rebuttalReview' &&
            typeof context.before === 'string' && isRevision(context.evaluatedRevision),
        fixPassed: ({ context, event }) =>
            scriptOutput(event)?.guard === 'passed' && dueReview(context) === 'fixReview' &&
            typeof context.before === 'string',
        fixRefused: ({ context, event }, params: { correctionSent: boolean }) =>
            scriptOutput(event)?.guard === 'refused' && context.correctionSent === params.correctionSent,
        reviewerOutcome: (
            { context, event },
            params: { guard: 'noFindings' | 'readyWithFindings' | 'hasFindings'; bound: 'any' | 'before' | 'at' },
        ) => {
            if (assessmentOutput(event)?.guard !== params.guard) return false;
            if (!isRevision(context.evaluatedRevision)) return false;
            if (!Number.isInteger(context.round) || context.round < 1 || context.round > THIRD_ROUND) return false;
            if (params.bound === 'before') return context.round < THIRD_ROUND;
            if (params.bound === 'at') return context.round === THIRD_ROUND;
            return true;
        },
        coderDisposed: ({ context, event }, params: { guard: DispositionKind }) =>
            dispositionOutput(event)?.guard === params.guard &&
            canEnter(context, 'disposition') &&
            (params.guard === 'committed' || isRevision(context.evaluatedRevision)),
        coderReplied: ({ context, event }) =>
            closedOutput(event, ['guard'])?.guard === 'replied' && typeof context.before === 'string',
        asksBoss: ({ event }) => questionOutput(event) !== undefined,
        canInterruptTo: ({ context, event }, params: { targetId: JumpTargetId }) =>
            event.type === 'BOSS_INTERRUPT' && event.targetId === params.targetId && canEnter(context, params.targetId),
        canResume: ({ context, event }, params: { stateId: ResumableStateId }) =>
            event.type === 'BOSS_REPLY' &&
            isNonblank(event.answer) &&
            canEnter(context, params.stateId) &&
            context.pendingBossQuestion?.questionId === params.stateId &&
            context.pendingBossQuestion.sourceItem === questionSources[params.stateId] &&
            context.pendingBossQuestion.asker?.kind === 'role' &&
            context.pendingBossQuestion.asker.roleId ===
                (params.stateId === 'disposition' || params.stateId === 'correction' ? 'coder' : 'reviewer') &&
            isNonblank(context.pendingBossQuestion.question) &&
            context.pendingBossQuestion.resumeStateId === params.stateId &&
            (event.questionId === undefined || event.questionId === context.pendingBossQuestion.questionId),
        replyMatches: ({ context, event }) =>
            event.type === 'BOSS_REPLY' &&
            (event.questionId === undefined || event.questionId === context.pendingBossQuestion?.questionId),
        replyIsBlank: ({ event }) => event.type === 'BOSS_REPLY' && !isNonblank(event.answer),
    },
    actions: {
        'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
        startReview: assign(({ context, event }) =>
            freshContext(event.type === 'BOSS_TASK' && event.callerInput !== undefined ? event.callerInput : context.callerInput),
        ),
        prepareJump: assign(({ context }, params: { targetId: JumpTargetId }) =>
            params.targetId === 'firstReview'
                ? { ...freshContext(context.callerInput), evaluatedRevision: context.evaluatedRevision, before: context.before }
                : {
                      observed: context.before === undefined ? undefined : context.observed,
                      verdict: undefined,
                      failureReport: undefined,
                      pendingBossQuestion: undefined,
                      bossReply: undefined,
                      lastError: undefined,
                  },
        ),
        discardBefore: assign({ observed: undefined, before: undefined }),
        keepEvaluatedRevision: assign(({ context, event }) => {
            const output = scriptOutput(event);
            return { evaluatedRevision: output ? output.stdout : context.evaluatedRevision };
        }),
        keepObservation: assign(({ event }) => {
            const output = scriptOutput(event);
            return {
                observed: output?.stdout,
                before: output?.guard === 'observed' ? output.stdout : undefined,
            };
        }),
        keepRebuttalCheck: assign(({ event }) => ({ rebuttalCheck: scriptOutput(event)?.stdout })),
        keepCheckResult: assign(({ context, event }) => {
            const output = scriptOutput(event);
            return { checkResult: output ? output.stdout : context.checkResult };
        }),
        keepRefusalForCorrection: assign(({ context, event }) => {
            const output = scriptOutput(event);
            return { checkResult: output ? output.stdout : context.checkResult, correctionSent: true };
        }),
        acceptAssessment: assign(({ context, event }, params: { verdict: ReviewVerdict }) => {
            const output = assessmentOutput(event);
            return {
                reviewerOutput: output ? output.reviewerOutput : context.reviewerOutput,
                findingsRound: undefined,
                verdict: params.verdict,
            };
        }),
        acceptFindings: assign(({ context, event }) => {
            const output = assessmentOutput(event);
            return {
                reviewerOutput: output ? output.reviewerOutput : context.reviewerOutput,
                findingsRound: context.round,
                verdict: undefined,
            };
        }),
        acceptDisposition: assign(({ context, event }, params: { kind: DispositionKind }) => {
            const output = dispositionOutput(event);
            return {
                coderOutput: output ? output.coderOutput : context.coderOutput,
                dispositionFindings: context.reviewerOutput,
                dispositionKind: params.kind,
                round: context.round + 1,
                correctionSent: false,
                checkResult: undefined,
                rebuttalCheck: undefined,
            };
        }),
        setPendingBossQuestion: assign(
            ({ event }, params: { stateId: ResumableStateId; sourceItem: string; roleId: 'coder' | 'reviewer' }) => {
                const question = questionOutput(event);
                return {
                    pendingBossQuestion:
                        question === undefined
                            ? undefined
                            : {
                                  questionId: params.stateId,
                                  resumeStateId: params.stateId,
                                  sourceItem: params.sourceItem,
                                  asker: { kind: 'role' as const, roleId: params.roleId },
                                  question,
                              },
                    bossReply: undefined,
                };
            },
        ),
        recordBossReply: assign(({ context, event }) => ({
            bossReply: event.type === 'BOSS_REPLY' ? event.answer : context.bossReply,
        })),
        clearBossReplyContext: assign({ pendingBossQuestion: undefined, bossReply: undefined }),
        rememberActorError: assign(({ event }) => ({ lastError: normalizeError(event) })),
        rememberMalformedOutput: assign((_args, params: { stateId: string }) => ({
            lastError: { name: 'MalformedOutput', message: `State ${params.stateId} received output outside its result contract.` },
        })),
        rememberBlankReply: assign({
            lastError: { name: 'MalformedBossReply', message: 'BOSS_REPLY carried an empty answer.' },
            pendingBossQuestion: undefined,
            bossReply: undefined,
        }),
        reportFailure: assign((_args, params: { report: string }) => ({
            failureReport: params.report,
            lastError: { name: 'ReviewFailure', message: params.report },
        })),
    },
}).createMachine({
    id: 'review',
    description: 'Reviewer rounds over the requested committed scope, with Coder dispositions between them.',
    context: ({ input }) => freshContext(input?.callerInput),
    initial: 'ready',
    output: ({ context }) => terminalOutput(context),
    on: {
        BOSS_INTERRUPT: bossInterrupts(['firstReview', 'fixReview', 'rebuttalReview', 'disposition']),
    },
    states: {
        ready: {
            id: 'ready',
            description: 'Waiting for a review request.',
            tags: ['playbook.parked'],
            meta: { playbook: { stateId: 'ready', description: 'Waiting for a review request.' } },
            on: { BOSS_TASK: entryTask },
        },
        readHead: {
            id: 'readHead',
            description: "Captain reads the commit at HEAD for the Reviewer round that is due.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'readHead', description: "Captain reads the commit at HEAD for the Reviewer round that is due." } },
            invoke: {
                src: 'script',
                input: (): ScriptInput => ({
                    stateId: 'readHead',
                    sourceItem: 'review-28',
                    command: [
                        "# The repository is the one this folder is in, whatever the environment names.",
                        "unset $(git rev-parse --local-env-vars | sed /CONFIG/d)",
                        "commit=$(git rev-parse -q --verify 'HEAD^{commit}') ||",
                        "  { echo 'Git can read no commit at HEAD: this work needs one.' >&2; exit 1; }",
                        "printf %s \"$commit\"",
                    ].join('\n'),
                    values: {},
                    result: {
                        read: "The command exited with status zero. Output shall include `evaluatedRevision: <standard output>`.",
                        failed: "The command exited with a nonzero status.",
                    },
                    keepStdout: true,
                }),
                onDone: [
                    {
                        guard: { type: 'headRead', params: { due: 'firstReview' } },
                        target: 'firstReview',
                        actions: [
                            'keepEvaluatedRevision',
                        ],
                    },
                    {
                        guard: { type: 'scriptExitedNonzero', params: { guard: 'failed' } },
                        target: 'failed',
                        actions: [
                            { type: 'reportFailure', params: { report: "Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry." } },
                        ],
                    },
                    { target: 'failed', actions: { type: 'rememberMalformedOutput', params: { stateId: 'readHead' } } },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        firstReview: {
            id: 'firstReview',
            description: "Reviewer assesses the requested committed scope in the first round.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'firstReview', description: "Reviewer assesses the requested committed scope in the first round.", role: 'reviewer' } },
            invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                    stateId: 'firstReview',
                    role: 'reviewer',
                    sourceItem: 'review-1',
                    prompt: [
                        "Begin the review. Read the commit messages in scope for context and rationale.",
                        "",
                        "The evaluated revision is the commit on the `Commit under review` line. Review the committed scope as it stands at that commit, whatever HEAD has become.",
                        "Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.",
                        "Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Where the request is met without what a finding faults, ask for its removal, not its repair. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.",
                        "Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.",
                        "Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.",
                        "For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.",
                        "Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.",
                        "",
                        "> Original request: <caller-input>",
                        "> Commit under review: <evaluated-revision>",
                    ].join('\n'),
                    result: {
                        noFindings: "Reviewer reported a complete assessment with every finding settled and passing evidence for all required checks. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        readyWithFindings: "Reviewer reported a complete assessment affirming that every remaining finding permits the stated use and explaining what would settle each. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        hasFindings: "Reviewer reported any other completed assessment with remaining findings. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
                    },
                    callerInput: context.callerInput,
                    evaluatedRevision: context.evaluatedRevision,
                    ...(context.pendingBossQuestion === undefined ? {} : { pendingBossQuestion: context.pendingBossQuestion }),
                    ...(context.bossReply === undefined ? {} : { bossReply: context.bossReply }),
                }),
                onDone: [
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'noFindings', bound: 'any' } },
                        target: 'done',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'firstReview', target: 'done', acceptedOutcome: 'noFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'clean' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'readyWithFindings', bound: 'before' } },
                        target: 'observeFolder',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'firstReview', target: 'observeFolder', acceptedOutcome: 'readyWithFindings' } },
                            { type: 'acceptFindings' },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'readyWithFindings', bound: 'at' } },
                        target: 'passedWithFindings',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'firstReview', target: 'passedWithFindings', acceptedOutcome: 'readyWithFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'ready-with-findings' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'hasFindings', bound: 'before' } },
                        target: 'observeFolder',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'firstReview', target: 'observeFolder', acceptedOutcome: 'hasFindings' } },
                            { type: 'acceptFindings' },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'hasFindings', bound: 'at' } },
                        target: 'unsettled',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'firstReview', target: 'unsettled', acceptedOutcome: 'hasFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'blocked' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'firstReview', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
                            { type: 'setPendingBossQuestion', params: { stateId: 'firstReview', sourceItem: 'review-1', roleId: 'reviewer' } },
                        ],
                    },
                    { target: 'failed', actions: [{ type: 'rememberMalformedOutput', params: { stateId: 'firstReview' } }, 'clearBossReplyContext'] },
                ],
                onError: { target: 'failed', actions: ['rememberActorError', 'clearBossReplyContext'] },
            },
        },
        fixReview: {
            id: 'fixReview',
            description: "Reviewer assesses the cumulative committed scope after a review-fix commit.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'fixReview', description: "Reviewer assesses the cumulative committed scope after a review-fix commit.", role: 'reviewer' } },
            invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                    stateId: 'fixReview',
                    role: 'reviewer',
                    sourceItem: 'review-3',
                    prompt: [
                        "Review the cumulative committed scope, paying particular attention to the latest review-fix commit and its message.",
                        "",
                        "The evaluated revision is the commit on the `Commit under review` line. Review the committed scope as it stands at that commit, whatever HEAD has become.",
                        "Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.",
                        "Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Where the request is met without what a finding faults, ask for its removal, not its repair. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.",
                        "Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.",
                        "Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.",
                        "For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.",
                        "Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.",
                        "",
                        "> Original request: <caller-input>",
                        "> Commit under review: <evaluated-revision>",
                        "",
                        "> Previous findings: <disposition-findings>",
                        "> Coder output: <coder-output>",
                    ].join('\n'),
                    result: {
                        noFindings: "Reviewer reported a complete assessment with every finding settled and passing evidence for all required checks. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        readyWithFindings: "Reviewer reported a complete assessment affirming that every remaining finding permits the stated use and explaining what would settle each. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        hasFindings: "Reviewer reported any other completed assessment with remaining findings. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
                    },
                    callerInput: context.callerInput,
                    evaluatedRevision: context.evaluatedRevision,
                    dispositionFindings: context.dispositionFindings,
                    coderOutput: context.coderOutput,
                    ...(context.pendingBossQuestion === undefined ? {} : { pendingBossQuestion: context.pendingBossQuestion }),
                    ...(context.bossReply === undefined ? {} : { bossReply: context.bossReply }),
                }),
                onDone: [
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'noFindings', bound: 'any' } },
                        target: 'done',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'fixReview', target: 'done', acceptedOutcome: 'noFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'clean' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'readyWithFindings', bound: 'before' } },
                        target: 'observeFolder',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'fixReview', target: 'observeFolder', acceptedOutcome: 'readyWithFindings' } },
                            { type: 'acceptFindings' },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'readyWithFindings', bound: 'at' } },
                        target: 'passedWithFindings',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'fixReview', target: 'passedWithFindings', acceptedOutcome: 'readyWithFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'ready-with-findings' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'hasFindings', bound: 'before' } },
                        target: 'observeFolder',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'fixReview', target: 'observeFolder', acceptedOutcome: 'hasFindings' } },
                            { type: 'acceptFindings' },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'hasFindings', bound: 'at' } },
                        target: 'unsettled',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'fixReview', target: 'unsettled', acceptedOutcome: 'hasFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'blocked' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'fixReview', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
                            { type: 'setPendingBossQuestion', params: { stateId: 'fixReview', sourceItem: 'review-3', roleId: 'reviewer' } },
                        ],
                    },
                    { target: 'failed', actions: [{ type: 'rememberMalformedOutput', params: { stateId: 'fixReview' } }, 'clearBossReplyContext'] },
                ],
                onError: { target: 'failed', actions: ['rememberActorError', 'clearBossReplyContext'] },
            },
        },
        rebuttalReview: {
            id: 'rebuttalReview',
            description: "Reviewer assesses the same committed scope with Coder's rebuttals in view.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'rebuttalReview', description: "Reviewer assesses the same committed scope with Coder's rebuttals in view.", role: 'reviewer' } },
            invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                    stateId: 'rebuttalReview',
                    role: 'reviewer',
                    sourceItem: 'review-4',
                    prompt: [
                        "Review the same committed scope with Coder's rebuttals in view.",
                        "",
                        "The evaluated revision is the commit on the `Commit under review` line. Review the committed scope as it stands at that commit, whatever HEAD has become.",
                        "Use the request and Git history to establish the committed scope. If ambiguity prevents review, ask Boss one specific question before reporting a result. Resume that round with the answer.",
                        "Evaluate the cumulative scope against the requested intent and criteria. Report material issues affecting correctness, behavior or spec quality, including all material instances of a defect in scope. Work beyond the requested intent and needless complexity in design, code or tests are findings, just like missing work. No finding may ask for work beyond the request. Where the request is met without what a finding faults, ask for its removal, not its repair. Flag fundamental design flaws when postponing the fix would cost more. For affected specs, check correctness and coherence, appropriate behavioral scope, minimality, organization, @specs/map.md accuracy and @specs/meta.md conformance.",
                        "Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match. Missing, failed or stale evidence, including a pass that depended on uncommitted inputs, is a blocking finding.",
                        "Identify the resolved scope and use stable references for findings. Account for every previous finding against Coder's disposition. A fix or rebuttal settles a finding only when evidence resolves it.",
                        "For each remaining finding, explain its effect on the stated use and the action and evidence that would settle it. Affirm readiness only if the request's use and criteria permit proceeding with every remaining finding. A finding with no stated use or no evidence supporting deferral blocks readiness. Severity labels, counts and repeated rebuttals supply no evidence.",
                        "Report the completed assessment without editing files or committing. Reuse applicable verification from prior runs.",
                        "",
                        "> Original request: <caller-input>",
                        "> Commit under review: <evaluated-revision>",
                        "",
                        "> Previous findings: <disposition-findings>",
                        "> Coder output: <coder-output>",
                    ].join('\n'),
                    result: {
                        noFindings: "Reviewer reported a complete assessment with every finding settled and passing evidence for all required checks. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        readyWithFindings: "Reviewer reported a complete assessment affirming that every remaining finding permits the stated use and explaining what would settle each. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        hasFindings: "Reviewer reported any other completed assessment with remaining findings. A progress report, status update or promise of later work supports no guard. Finding numbering and presentation format do not determine a verdict. Output shall include `reviewerOutput: <verbatim final text>`.",
                        needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
                    },
                    callerInput: context.callerInput,
                    evaluatedRevision: context.evaluatedRevision,
                    dispositionFindings: context.dispositionFindings,
                    coderOutput: context.coderOutput,
                    ...(context.pendingBossQuestion === undefined ? {} : { pendingBossQuestion: context.pendingBossQuestion }),
                    ...(context.bossReply === undefined ? {} : { bossReply: context.bossReply }),
                }),
                onDone: [
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'noFindings', bound: 'any' } },
                        target: 'done',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'rebuttalReview', target: 'done', acceptedOutcome: 'noFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'clean' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'readyWithFindings', bound: 'before' } },
                        target: 'observeFolder',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'rebuttalReview', target: 'observeFolder', acceptedOutcome: 'readyWithFindings' } },
                            { type: 'acceptFindings' },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'readyWithFindings', bound: 'at' } },
                        target: 'passedWithFindings',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'rebuttalReview', target: 'passedWithFindings', acceptedOutcome: 'readyWithFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'ready-with-findings' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'hasFindings', bound: 'before' } },
                        target: 'observeFolder',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'rebuttalReview', target: 'observeFolder', acceptedOutcome: 'hasFindings' } },
                            { type: 'acceptFindings' },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'reviewerOutcome', params: { guard: 'hasFindings', bound: 'at' } },
                        target: 'unsettled',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'rebuttalReview', target: 'unsettled', acceptedOutcome: 'hasFindings' } },
                            { type: 'acceptAssessment', params: { verdict: 'blocked' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'rebuttalReview', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
                            { type: 'setPendingBossQuestion', params: { stateId: 'rebuttalReview', sourceItem: 'review-4', roleId: 'reviewer' } },
                        ],
                    },
                    { target: 'failed', actions: [{ type: 'rememberMalformedOutput', params: { stateId: 'rebuttalReview' } }, 'clearBossReplyContext'] },
                ],
                onError: { target: 'failed', actions: ['rememberActorError', 'clearBossReplyContext'] },
            },
        },
        observeFolder: {
            id: 'observeFolder',
            description: "Captain observes the folder before the Coder disposition.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'observeFolder', description: "Captain observes the folder before the Coder disposition." } },
            invoke: {
                src: 'script',
                input: ({ context }): ScriptInput => ({
                    stateId: 'observeFolder',
                    sourceItem: 'review-29',
                    command: [
                        "reviewed='<evaluated-revision>'",
                        "",
                        "tmp=$(mktemp -d) || { echo 'No temporary folder can be made: make room for one.'; exit 1; }",
                        "trap 'rm -rf \"$tmp\"; exit 1' HUP INT TERM",
                        "fail() { printf '%s\\n' \"$@\" >&2; exit 1; }",
                        "(",
                        "set -e",
                        "# The repository is the one this folder is in, whatever the environment names.",
                        "unset $(git rev-parse --local-env-vars | sed /CONFIG/d)",
                        "top=$(git rev-parse --show-toplevel)",
                        "cd \"$top\"",
                        "head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'",
                        "[ \"$head\" = \"$reviewed\" ] || fail \"HEAD is at $head, not at the commit under review, $reviewed.\"",
                        "# The files as \"git add --all\" would stage them over HEAD, in an index of their own.",
                        "export GIT_INDEX_FILE=\"$tmp/index\"",
                        "git read-tree \"$head\"",
                        "git add --all",
                        "tree=$(git write-tree)",
                        "printf %s \"$head $tree\"",
                        ") 2>\"$tmp/said\"",
                        "code=$?",
                        "# What was said of a failure, by Git too, goes whole to standard error, and to standard output as far as a step may keep it.",
                        "cat \"$tmp/said\" >&2",
                        "if [ $code = 0 ]; then :",
                        "elif [ ! -s \"$tmp/said\" ]; then echo 'A command failed and did not say why: make room for temporary files.'",
                        "elif [ \"$(wc -c <\"$tmp/said\")\" -le 8000 ]; then cat \"$tmp/said\"",
                        "else echo '(and more)'; tail -c 8000 \"$tmp/said\" | LC_ALL=C sed 1d; fi",
                        "rm -rf \"$tmp\"",
                        "exit $code",
                    ].join('\n'),
                    values: { 'evaluated-revision': context.evaluatedRevision },
                    result: {
                        observed: "The command exited with status zero. Output shall include `observed: <standard output>`.",
                        refused: "The command exited with a nonzero status. Output shall include `observed: <standard output>`.",
                    },
                    keepStdout: true,
                }),
                onDone: [
                    {
                        guard: 'folderObserved',
                        target: 'disposition',
                        actions: [
                            'keepObservation',
                        ],
                    },
                    {
                        guard: { type: 'scriptExitedNonzero', params: { guard: 'refused' } },
                        target: 'failed',
                        actions: [
                            'keepObservation',
                            {
                                type: 'reportFailure',
                                params: ({ context }) => ({
                                    report: "The folder was not observed, so no fix was started. Where the reason below says that HEAD is not at the commit under review, put the branch back at that commit and retry, or ask for a new review, which reviews the commit at HEAD.\n" + context.observed,
                                }),
                            },
                        ],
                    },
                    { target: 'failed', actions: { type: 'rememberMalformedOutput', params: { stateId: 'observeFolder' } } },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        disposition: {
            id: 'disposition',
            description: "Coder accepts or rebuts each of Reviewer's findings.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'disposition', description: "Coder accepts or rebuts each of Reviewer's findings.", role: 'coder' } },
            invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                    stateId: 'disposition',
                    role: 'coder',
                    sourceItem: 'review-2',
                    prompt: [
                        "Accept or rebut each finding against the request. Rebut any that asks for work beyond it. Fix the root cause of every accepted finding in the simplest reliable way, including other material instances in scope. Prefer a fix that removes a rule, case or check to one that adds one. If fixes keep adding exceptions or patches, replace the design instead. Give concrete evidence for each rebuttal. Keep the resolved scope and every disposition in your report.",
                        "What is uncommitted when you begin was there before you: leave it as it is, or commit it where the work builds on it and name it. When you are done, leave nothing of yours uncommitted. If a fix requires a decision about Boss's changes, ask one question naming the affected paths and alternatives before acting.",
                        "Rerun required checks whose definitions or inputs changed and obtain passing evidence for missing, failed or stale required checks on inputs matching the review-fix commit. Reuse passes whose definitions and inputs still match. Record the procedures and results in the disposition and commit message, with any applicable reference from the request.",
                        "For accepted findings, make one new review-fix commit following @specs/packages/git.md. Explain the changes and verification and credit Coder <coder-llm> and Reviewer <reviewer-llm> as contributors.",
                        "If rebutting every finding, leave the folder as it was, without a file that your checks made or changed, and report the supporting evidence.",
                        "After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.",
                        "",
                        "> Original request: <caller-input>",
                        "> Reviewer findings: <reviewer-output>",
                    ].join('\n'),
                    result: {
                        committed: "Coder made one new review-fix commit for the accepted findings. Output shall include `coderOutput: <verbatim final text>`.",
                        rejectedAll: "Coder rebutted every finding without a commit. Output shall include `coderOutput: <verbatim final text>`.",
                        needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
                    },
                    callerInput: context.callerInput,
                    reviewerOutput: context.reviewerOutput,
                    ...(context.pendingBossQuestion === undefined ? {} : { pendingBossQuestion: context.pendingBossQuestion }),
                    ...(context.bossReply === undefined ? {} : { bossReply: context.bossReply }),
                }),
                onDone: [
                    {
                        guard: { type: 'coderDisposed', params: { guard: 'committed' } },
                        target: 'checkFix',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'disposition', target: 'checkFix', acceptedOutcome: 'committed' } },
                            { type: 'acceptDisposition', params: { kind: 'committed' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: { type: 'coderDisposed', params: { guard: 'rejectedAll' } },
                        target: 'checkRebuttal',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'disposition', target: 'checkRebuttal', acceptedOutcome: 'rejectedAll' } },
                            { type: 'acceptDisposition', params: { kind: 'rejectedAll' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'disposition', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
                            { type: 'setPendingBossQuestion', params: { stateId: 'disposition', sourceItem: 'review-2', roleId: 'coder' } },
                        ],
                    },
                    { target: 'failed', actions: [{ type: 'rememberMalformedOutput', params: { stateId: 'disposition' } }, 'clearBossReplyContext'] },
                ],
                onError: { target: 'failed', actions: ['rememberActorError', 'clearBossReplyContext'] },
            },
        },
        checkFix: {
            id: 'checkFix',
            description: "Captain checks that the review fix is committed.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'checkFix', description: "Captain checks that the review fix is committed." } },
            invoke: {
                src: 'script',
                input: ({ context }): ScriptInput => ({
                    stateId: 'checkFix',
                    sourceItem: 'review-30',
                    command: [
                        "before='<before>'",
                        "",
                        "# The folder as it is now, taken as before the work.",
                        "tmp=$(mktemp -d) || { echo 'No temporary folder can be made: make room for one.'; exit 1; }",
                        "trap 'rm -rf \"$tmp\"; exit 1' HUP INT TERM",
                        "fail() { printf '%s\\n' \"$@\" >&2; exit 1; }",
                        "(",
                        "set -e",
                        "# The repository is the one this folder is in, whatever the environment names.",
                        "unset $(git rev-parse --local-env-vars | sed /CONFIG/d)",
                        "top=$(git rev-parse --show-toplevel)",
                        "cd \"$top\"",
                        "head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'",
                        "# Unquoted, to split the observation into its two words.",
                        "set -f",
                        "set -- $before",
                        "[ $# = 2 ] && git cat-file -e \"$2^{tree}\" || fail 'The observation from before the work cannot be read: start the work anew.'",
                        "# The files as \"git add --all\" would stage them over HEAD, in an index of their own.",
                        "# A file that was untracked at the observation starts in that index, under what HEAD holds, and so is taken as it is now also where Git has come to ignore it.",
                        "export GIT_INDEX_FILE=\"$tmp/index\"",
                        "git diff-tree -r --no-renames --diff-filter=A \"$1\" \"$2\" >\"$tmp/raw\"",
                        "LC_ALL=C sed 's/^:[0-7]* \\([0-7]*\\) [0-9a-f]* \\([0-9a-f]*\\) A/\\1 \\2/' \"$tmp/raw\" >\"$tmp/entries\"",
                        "git update-index --add --index-info <\"$tmp/entries\"",
                        "git read-tree \"$(git write-tree)\" \"$head\"",
                        "git add --all",
                        "tree=$(git write-tree)",
                        "",
                        "paths() { git -c core.quotePath=false diff-tree -r --no-renames --name-only \"$2\" \"$3\" >\"$tmp/raw\" && LC_ALL=C sort \"$tmp/raw\" >\"$tmp/$1\"; }",
                        "paths was \"$1\" \"$2\"",
                        "paths since \"$2\" \"$tree\"",
                        "paths open \"$head\" \"$tree\"",
                        "paths made \"$1\" \"$head\"",
                        "# Lost: a file that was uncommitted before the work is not as it was, while HEAD holds of it what it held before the work.",
                        "LC_ALL=C comm -12 \"$tmp/was\" \"$tmp/since\" >\"$tmp/changed\"",
                        "LC_ALL=C comm -23 \"$tmp/changed\" \"$tmp/made\" >\"$tmp/lost\"",
                        "# Left uncommitted: any other file that is uncommitted, unless it was so before the work and is as it was.",
                        "LC_ALL=C comm -23 \"$tmp/was\" \"$tmp/since\" >\"$tmp/kept\"",
                        "LC_ALL=C comm -23 \"$tmp/open\" \"$tmp/kept\" >\"$tmp/rest\"",
                        "LC_ALL=C comm -23 \"$tmp/rest\" \"$tmp/lost\" >\"$tmp/left\"",
                        "{",
                        "  LC_ALL=C sed 's/^/Lost: /' \"$tmp/lost\"",
                        "  LC_ALL=C sed 's/^/Left uncommitted: /' \"$tmp/left\"",
                        "  [ \"$1\" != \"$head\" ] || echo 'There is no new commit.'",
                        "  git merge-base --is-ancestor \"$1\" \"$head\" || echo \"HEAD does not descend from $1.\"",
                        "  [ ! -s \"$tmp/lost\" ] || echo \"A lost file was uncommitted before the work and is not as it was, while HEAD holds of that file what it held before the work. Bring each back from the top folder of the worktree with \\\"git --literal-pathspecs restore --source=$2 --worktree --\\\" and the name of the file, written as it is on disk, or commit the file where the work builds on what it held.\"",
                        "} >\"$tmp/wrong\"",
                        "[ ! -s \"$tmp/wrong\" ] || fail \"$(cat \"$tmp/wrong\")\" \"Commit the work on top of $1 and leave nothing of it uncommitted.\"",
                        "printf %s \"$head\"",
                        ") 2>\"$tmp/said\"",
                        "code=$?",
                        "# What was said of a failure, by Git too, goes whole to standard error, and to standard output as far as a step may keep it.",
                        "cat \"$tmp/said\" >&2",
                        "if [ $code = 0 ]; then :",
                        "elif [ ! -s \"$tmp/said\" ]; then echo 'A command failed and did not say why: make room for temporary files.'",
                        "elif [ \"$(wc -c <\"$tmp/said\")\" -le 8000 ]; then cat \"$tmp/said\"",
                        "else echo '(and more)'; tail -c 8000 \"$tmp/said\" | LC_ALL=C sed 1d; fi",
                        "rm -rf \"$tmp\"",
                        "exit $code",
                    ].join('\n'),
                    values: { before: context.before },
                    result: {
                        passed: "The command exited with status zero. Output shall include `checkResult: <standard output>`.",
                        refused: "The command exited with a nonzero status. Output shall include `checkResult: <standard output>`.",
                    },
                    keepStdout: true,
                }),
                onDone: [
                    {
                        guard: 'fixPassed',
                        target: 'fixReview',
                        actions: [
                            'keepCheckResult',
                            'keepEvaluatedRevision',
                            'discardBefore',
                        ],
                    },
                    {
                        guard: { type: 'fixRefused', params: { correctionSent: false } },
                        target: 'correction',
                        actions: [
                            'keepRefusalForCorrection',
                        ],
                    },
                    {
                        guard: { type: 'fixRefused', params: { correctionSent: true } },
                        target: 'failed',
                        actions: [
                            'keepCheckResult',
                            {
                                type: 'reportFailure',
                                params: ({ context }) => ({
                                    report: "The check of the committed fix refused it again. Where the reason below is cut, this step's record holds more of it.\n" + context.checkResult,
                                }),
                            },
                        ],
                    },
                    { target: 'failed', actions: { type: 'rememberMalformedOutput', params: { stateId: 'checkFix' } } },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        checkRebuttal: {
            id: 'checkRebuttal',
            description: "Captain checks that the folder is unchanged after Coder rebutted every finding.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'checkRebuttal', description: "Captain checks that the folder is unchanged after Coder rebutted every finding." } },
            invoke: {
                src: 'script',
                input: ({ context }): ScriptInput => ({
                    stateId: 'checkRebuttal',
                    sourceItem: 'review-55',
                    command: [
                        "before='<before>'",
                        "",
                        "# The folder as it is now, against the observation.",
                        "tmp=$(mktemp -d) || { echo 'No temporary folder can be made: make room for one.'; exit 1; }",
                        "trap 'rm -rf \"$tmp\"; exit 1' HUP INT TERM",
                        "fail() { printf '%s\\n' \"$@\" >&2; exit 1; }",
                        "(",
                        "set -e",
                        "# The repository is the one this folder is in, whatever the environment names.",
                        "unset $(git rev-parse --local-env-vars | sed /CONFIG/d)",
                        "top=$(git rev-parse --show-toplevel)",
                        "cd \"$top\"",
                        "head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'",
                        "# Unquoted, to split the observation into its two words.",
                        "# Unquoted, to split the observation into its two words.",
                        "set -f",
                        "set -- $before",
                        "[ $# = 2 ] && git cat-file -e \"$2^{tree}\" || fail 'The observation cannot be read: start the work anew.'",
                        "# The files as \"git add --all\" would stage them over HEAD, in an index of their own.",
                        "# A file that was untracked at the observation starts in that index, under what HEAD holds, and so is taken as it is now also where Git has come to ignore it.",
                        "export GIT_INDEX_FILE=\"$tmp/index\"",
                        "git diff-tree -r --no-renames --diff-filter=A \"$1\" \"$2\" >\"$tmp/raw\"",
                        "LC_ALL=C sed 's/^:[0-7]* \\([0-7]*\\) [0-9a-f]* \\([0-9a-f]*\\) A/\\1 \\2/' \"$tmp/raw\" >\"$tmp/entries\"",
                        "git update-index --add --index-info <\"$tmp/entries\"",
                        "git read-tree \"$(git write-tree)\" \"$head\"",
                        "git add --all",
                        "tree=$(git write-tree)",
                        "git -c core.quotePath=false diff-tree -r --no-renames --name-only \"$2\" \"$tree\" >\"$tmp/raw\"",
                        "{",
                        "  LC_ALL=C sed 's/^/Changed: /' \"$tmp/raw\"",
                        "  [ \"$1\" = \"$head\" ] || echo \"HEAD is at $head and was at $1.\"",
                        "  [ ! -s \"$tmp/raw\" ] || echo \"A changed file that was there before comes back as it was, from the top folder of the worktree, with \\\"git --literal-pathspecs restore --source=$2 --worktree --\\\" and the name of the file, written as it is on disk. A changed file that was not there before is new.\"",
                        "} >\"$tmp/wrong\"",
                        "[ ! -s \"$tmp/wrong\" ] || fail \"$(cat \"$tmp/wrong\")\" 'Nothing was to change: put the folder back as it was.'",
                        "printf %s \"$head\"",
                        ") 2>\"$tmp/said\"",
                        "code=$?",
                        "# What was said of a failure, by Git too, goes whole to standard error, and to standard output as far as a step may keep it.",
                        "cat \"$tmp/said\" >&2",
                        "if [ $code = 0 ]; then :",
                        "elif [ ! -s \"$tmp/said\" ]; then echo 'A command failed and did not say why: make room for temporary files.'",
                        "elif [ \"$(wc -c <\"$tmp/said\")\" -le 8000 ]; then cat \"$tmp/said\"",
                        "else echo '(and more)'; tail -c 8000 \"$tmp/said\" | LC_ALL=C sed 1d; fi",
                        "rm -rf \"$tmp\"",
                        "exit $code",
                    ].join('\n'),
                    values: { before: context.before },
                    result: {
                        passed: "The command exited with status zero. Output shall include `rebuttalCheck: <standard output>`.",
                        refused: "The command exited with a nonzero status. Output shall include `rebuttalCheck: <standard output>`.",
                    },
                    keepStdout: true,
                }),
                onDone: [
                    {
                        guard: 'rebuttalPassed',
                        target: 'rebuttalReview',
                        actions: [
                            'keepRebuttalCheck',
                            'discardBefore',
                        ],
                    },
                    {
                        guard: { type: 'scriptExitedNonzero', params: { guard: 'refused' } },
                        target: 'failed',
                        actions: [
                            'keepRebuttalCheck',
                            {
                                type: 'reportFailure',
                                params: ({ context }) => ({
                                    report: "The check after Coder's rebuttal of every finding refused. Where the reason below is cut, this step's record holds more of it.\n" + context.rebuttalCheck,
                                }),
                            },
                        ],
                    },
                    { target: 'failed', actions: { type: 'rememberMalformedOutput', params: { stateId: 'checkRebuttal' } } },
                ],
                onError: { target: 'failed', actions: 'rememberActorError' },
            },
        },
        correction: {
            id: 'correction',
            description: "Coder puts right what the refused check found.",
            tags: ['playbook.busy'],
            meta: { playbook: { stateId: 'correction', description: "Coder puts right what the refused check found.", role: 'coder' } },
            invoke: {
                src: 'player',
                input: ({ context }): PlayerInput => ({
                    stateId: 'correction',
                    role: 'coder',
                    sourceItem: 'review-31',
                    prompt: [
                        "The check of this work refused it. Put right what this run left, and nothing else: bring back each file that the reason calls lost, as it was, or commit it where the work builds on what it held; commit what belongs to the work in a new commit; and remove only what you made yourself and the work does not need. Otherwise leave every file you did not make untouched. Start no other work. Then say what you did.",
                        "After committing locally, stop and report. Do not push, open a pull request, enable auto-merge or merge, even if the original request or a Boss reply asks you to. Report any requested delivery as pending.",
                        "",
                        "> Reason: <check-result>",
                    ].join('\n'),
                    result: {
                        replied: "Apart from a question, Coder replied, whatever the reply says.",
                        needsBossReply: "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.",
                    },
                    checkResult: context.checkResult,
                    ...(context.pendingBossQuestion === undefined ? {} : { pendingBossQuestion: context.pendingBossQuestion }),
                    ...(context.bossReply === undefined ? {} : { bossReply: context.bossReply }),
                }),
                onDone: [
                    {
                        guard: 'coderReplied',
                        target: 'checkFix',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'correction', target: 'checkFix', acceptedOutcome: 'replied' } },
                            'clearBossReplyContext',
                        ],
                    },
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: 'correction', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' } },
                            { type: 'setPendingBossQuestion', params: { stateId: 'correction', sourceItem: 'review-31', roleId: 'coder' } },
                        ],
                    },
                    { target: 'failed', actions: [{ type: 'rememberMalformedOutput', params: { stateId: 'correction' } }, 'clearBossReplyContext'] },
                ],
                onError: { target: 'failed', actions: ['rememberActorError', 'clearBossReplyContext'] },
            },
        },
        awaitBossReply: {
            id: 'awaitBossReply',
            description: "Waiting for Boss to answer the acting agent's question.",
            tags: ['playbook.parked'],
            meta: {
                playbook: {
                    stateId: 'awaitBossReply',
                    description: "Waiting for Boss to answer the acting agent's question.",
                },
            },
            on: {
                BOSS_REPLY: [
                    ...resumableStates(['firstReview', 'fixReview', 'rebuttalReview', 'disposition', 'correction']),
                    { guard: 'replyIsBlank', target: '#failed', actions: 'rememberBlankReply' },
                    {
                        guard: 'replyMatches',
                        target: '#failed',
                        actions: [
                            { type: 'rememberMalformedOutput', params: { stateId: 'awaitBossReply' } },
                            'clearBossReplyContext',
                        ],
                    },
                ],
                BOSS_TASK: entryTask,
            },
        },
        failed: {
            id: 'failed',
            description: 'The review is parked as failed; the reason is on the failed step\'s record.',
            tags: ['playbook.parked'],
            meta: {
                playbook: {
                    stateId: 'failed',
                    description: 'The review is parked as failed; the reason is on the failed step\'s record.',
                },
            },
            on: { BOSS_TASK: entryTask },
        },
        done: {
            id: 'done',
            type: 'final',
            description: 'The review ended with verdict clean: Reviewer left no findings.',
            meta: {
                playbook: {
                    stateId: 'done',
                    description: 'The review ended with verdict clean: Reviewer left no findings.',
                    terminal: 'success',
                },
            },
        },
        passedWithFindings: {
            id: 'passedWithFindings',
            type: 'final',
            description: 'The review ended in the third round with verdict ready-with-findings.',
            meta: {
                playbook: {
                    stateId: 'passedWithFindings',
                    description: 'The review ended in the third round with verdict ready-with-findings.',
                    terminal: 'success',
                },
            },
        },
        unsettled: {
            id: 'unsettled',
            type: 'final',
            description: 'The review ended in the third round with verdict blocked: findings remain unsettled.',
            meta: {
                playbook: {
                    stateId: 'unsettled',
                    description: 'The review ended in the third round with verdict blocked: findings remain unsettled.',
                    terminal: 'success',
                },
            },
        },
    },
});
