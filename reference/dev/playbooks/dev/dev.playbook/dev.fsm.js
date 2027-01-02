// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
import { assign, fromPromise, setup } from 'xstate';
import { validatePlaybookCallResult } from '@sublang/playbook/xstate-runtime';
export const concurrentRoleSets = [];
// ---------------------------------------------------------------------------
// Prompt and result contracts
// ---------------------------------------------------------------------------
const NEEDS_BOSS_REPLY = "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";
const PLANNING_PROMPT = [
    'Plan which playbooks run for this request. The called playbooks do the work.',
    'The original request is both the goal and the limit. The plan and its note add no work to it.',
    'Read the specs and inspect the repository only as far as the routing choice requires.',
    'Do not change files or commit while planning or discussing the request.',
    'If the request names a GitHub issue, read the issue and its comments with `gh issue view --comments` and the issue number.',
    '',
    'For authorized work, choose CODE if existing decisions and spec items settle the design. Decisions Boss states in the request are settled too, also where the specs say otherwise: CODE brings the specs in line. Choose DECIDE then CODE if the work depends on a design decision that remains open or contradicted. The size of the change does not determine the path.',
    'Use `code via pull request` or `decide then code via pull request` by default when the repository has a remote, including when the request names no issue and says nothing about publication.',
    'Use `code` or `decide then code` only when Boss requests local work or the repository has no remote.',
    'A PR path prepares a delivery branch, opens or reuses its matching pull request and merges on green.',
    'Plan a new branch by default. Only when Boss explicitly asks to continue on a named existing branch, carry that request and the exact branch name in the plan. A branch mention or the current checkout alone does not authorize reuse.',
    'If Boss asks to hold the merge or update an existing PR that this route cannot deliver, ask which route is authorized before branch preparation.',
    'For PR delivery, resolve the GitHub repository and its default base read-only. Check access and which commits the PR would publish from the current HEAD.',
    'If the destination is ambiguous, the remote is unsupported, the default base or local HEAD is missing, or access is unavailable, name the obstacle and ask which viable route Boss wants. If publication would include pre-existing commits outside the request, identify those commits and ask whether to include them or take another route. On either branch path, earlier commits within scope need no additional authorization.',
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
const DECIDE_USE_LINE = '> Use: The decision will guide implementation. A design finding whose resolution the report states goes in the first implementation task. Among design findings, only a choice that Boss must make blocks implementation.';
const CODE_USE_LINE = '> Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.';
const DESIGN_CORRECTIONS_LABEL = 'Design corrections: Settle these findings in the first implementation task. Verify each correction independently at that commit and at the final evaluated revision';
// ---------------------------------------------------------------------------
// Structural helpers
// ---------------------------------------------------------------------------
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isNonBlank(value) {
    return typeof value === 'string' && value.trim().length > 0;
}
function hasExactKeys(record, keys) {
    const own = Object.keys(record);
    return (own.length === keys.length &&
        keys.every((key) => Object.prototype.hasOwnProperty.call(record, key)));
}
function isGitOid(value) {
    return typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
}
function eventOutput(event) {
    return isRecord(event) ? event.output : undefined;
}
function eventError(event) {
    return isRecord(event) ? event.error : undefined;
}
function eventField(event, field) {
    return isRecord(event) ? event[field] : undefined;
}
const PLAN_GUARDS = [
    'code',
    'decideThenCode',
    'codeViaPullRequest',
    'decideThenCodeViaPullRequest',
];
function readPlanningOutput(event) {
    const output = eventOutput(event);
    if (!isRecord(output) || !isJsonValue(output))
        return undefined;
    const guard = output.guard;
    if (guard === 'discussionComplete')
        return { guard };
    if (guard === 'needsBossReply') {
        return isNonBlank(output.question) ? { guard, question: output.question } : undefined;
    }
    for (const plan of PLAN_GUARDS) {
        if (guard === plan) {
            return isNonBlank(output.planningResult)
                ? { guard: plan, planningResult: output.planningResult }
                : undefined;
        }
    }
    return undefined;
}
function readPlan(event, guard) {
    const output = readPlanningOutput(event);
    return output !== undefined && output.guard === guard ? output.planningResult : undefined;
}
function readBranchResult(event) {
    const output = eventOutput(event);
    if (!isRecord(output) || !isJsonValue(output))
        return undefined;
    if (!hasExactKeys(output, ['status', 'branch', 'issueSummary', 'baseRevision']))
        return undefined;
    const { status, branch, issueSummary, baseRevision } = output;
    if (status !== 'branched' && status !== 'continued')
        return undefined;
    if (!isNonBlank(branch) || !isNonBlank(issueSummary) || !isGitOid(baseRevision))
        return undefined;
    return { status, branch, issueSummary, baseRevision };
}
function readDecideResult(event) {
    const output = eventOutput(event);
    if (!isRecord(output) || !isJsonValue(output))
        return undefined;
    const { status, decideCommit, evaluatedRevision, reviewerOutput } = output;
    if (!isGitOid(decideCommit) || !isGitOid(evaluatedRevision))
        return undefined;
    if (status === 'complete') {
        if (!hasExactKeys(output, ['status', 'decideCommit', 'evaluatedRevision']))
            return undefined;
        return { status, decideCommit, evaluatedRevision };
    }
    if (status === 'ready-with-findings') {
        if (!hasExactKeys(output, ['status', 'decideCommit', 'evaluatedRevision', 'reviewerOutput'])) {
            return undefined;
        }
        if (!isNonBlank(reviewerOutput))
            return undefined;
        return { status, decideCommit, evaluatedRevision, designFindings: reviewerOutput };
    }
    return undefined;
}
function readCodeResult(event) {
    const output = eventOutput(event);
    if (!isRecord(output) || !isJsonValue(output))
        return undefined;
    if (!hasExactKeys(output, ['status', 'lastCodeCommit', 'finalEvaluatedRevision', 'allReviewsPassed'])) {
        return undefined;
    }
    const { status, lastCodeCommit, finalEvaluatedRevision, allReviewsPassed } = output;
    if (status !== 'complete' || allReviewsPassed !== true)
        return undefined;
    if (!isGitOid(lastCodeCommit) || !isGitOid(finalEvaluatedRevision))
        return undefined;
    return { lastCodeCommit, finalEvaluatedRevision };
}
function headCheckOutcome(event) {
    const output = eventOutput(event);
    if (!isRecord(output) || !isJsonValue(output) || !hasExactKeys(output, ['guard', 'exitStatus'])) {
        return undefined;
    }
    const { guard, exitStatus } = output;
    if (typeof exitStatus !== 'number' || !Number.isInteger(exitStatus) || exitStatus < 0) {
        return undefined;
    }
    const expected = exitStatus === 0 ? 'passed' : 'refused';
    return guard === expected ? expected : undefined;
}
function isPrResult(event) {
    const output = eventOutput(event);
    if (!isRecord(output) || !isJsonValue(output))
        return false;
    if (!hasExactKeys(output, ['status', 'pullRequest', 'pullRequestUrl', 'localDefaultUpdated'])) {
        return false;
    }
    const { status, pullRequest, pullRequestUrl, localDefaultUpdated } = output;
    return (status === 'merged' &&
        typeof pullRequest === 'string' &&
        /^[1-9][0-9]*$/.test(pullRequest) &&
        isNonBlank(pullRequestUrl) &&
        typeof localDefaultUpdated === 'boolean');
}
function isJsonValue(value, path = []) {
    if (value === null || typeof value === 'boolean' || typeof value === 'string')
        return true;
    if (typeof value === 'number')
        return Number.isFinite(value);
    if (typeof value !== 'object')
        return false;
    if (path.includes(value))
        return false;
    const nextPath = [...path, value];
    const keys = Reflect.ownKeys(value);
    if (Array.isArray(value)) {
        if (Object.getPrototypeOf(value) !== Array.prototype)
            return false;
        if (keys.length !== value.length + 1)
            return false;
        const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
        if (lengthDescriptor === undefined ||
            lengthDescriptor.configurable !== false ||
            lengthDescriptor.enumerable !== false ||
            lengthDescriptor.value !== value.length) {
            return false;
        }
        for (let index = 0; index < value.length; index += 1) {
            const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
            if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor))
                return false;
            if (!isJsonValue(descriptor.value, nextPath))
                return false;
        }
        return true;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
        return false;
    for (const key of keys) {
        if (typeof key !== 'string')
            return false;
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor))
            return false;
        if (!isJsonValue(descriptor.value, nextPath))
            return false;
    }
    return true;
}
export function authoredChildResult(error, expectedPlaybookId) {
    if (!(error instanceof Error))
        return undefined;
    try {
        const result = validatePlaybookCallResult(error.result, expectedPlaybookId);
        return result.status !== 'ok' || result.terminal?.kind === 'failure' ? result : undefined;
    }
    catch {
        return undefined;
    }
}
function okChildRecord(playbookId, output) {
    return output !== undefined && isJsonValue(output)
        ? { playbookId, status: 'ok', output }
        : { playbookId, status: 'ok' };
}
function rejectedChildRecord(result) {
    if (result.status === 'ok')
        return okChildRecord(result.playbookId, result.output);
    const error = result.error;
    if (error === undefined) {
        return {
            playbookId: result.playbookId,
            status: result.status,
            error: { name: 'AbortError', message: 'The playbook call was aborted.' },
        };
    }
    return {
        playbookId: result.playbookId,
        status: result.status,
        error: { name: String(error.name), message: String(error.message) },
    };
}
function normalizeControlError(error) {
    if (error instanceof Error) {
        return typeof error.stack === 'string'
            ? { name: error.name, message: error.message, stack: error.stack }
            : { name: error.name, message: error.message };
    }
    return { name: 'Error', message: typeof error === 'string' ? error : 'Unknown error' };
}
function appendBlock(existing, block) {
    return existing.length === 0 ? block : `${existing}\n${block}`;
}
// Persist the consumed question and reply as prior discussion before they are cleared.
function discussionAfterExchange(context) {
    const question = context.pendingBossQuestion;
    const reply = context.bossReply;
    if (question === undefined || typeof reply !== 'string')
        return context.discussionContext;
    return appendBlock(context.discussionContext, `Analyst question: ${question.question}\nBoss reply: ${reply}`);
}
function deliveryScopeFor(path, decide, baseRevision) {
    const parts = ['The entire authorized change.'];
    if (decide !== undefined) {
        parts.push(`It includes the decision commit ${decide.decideCommit} and its review fixes through its evaluated revision ${decide.evaluatedRevision}.`);
    }
    if (path === 'codeViaPullRequest' || path === 'decideThenCodeViaPullRequest') {
        parts.push(baseRevision === undefined
            ? 'For PR delivery it includes the full change from the merge base with the planned target through the candidate, including authorized commits already present at branch entry.'
            : `For PR delivery it includes the full change from the merge base with the planned target through the candidate, including authorized commits already present at branch entry ${baseRevision}.`);
    }
    return parts.join(' ');
}
function isPullRequestPath(path) {
    return path === 'codeViaPullRequest' || path === 'decideThenCodeViaPullRequest';
}
function isPlainPath(path) {
    return path === 'code' || path === 'decideThenCode';
}
// Quoted relay: an empty value contributes no line; a multi-line value is quoted line by line.
function quotedRelay(label, value) {
    if (typeof value !== 'string' || value.length === 0)
        return [];
    return value.split('\n').map((line, index) => {
        if (index === 0)
            return `> ${label}: ${line}`;
        return line === '' || line === '\r' ? `>${line}` : `> ${line}`;
    });
}
function joinBlocks(blocks) {
    return blocks
        .filter((block) => block.length > 0)
        .map((block) => block.join('\n'))
        .join('\n\n');
}
function commonContext(context) {
    return [
        ...quotedRelay('Original request', context.developmentRequest),
        ...quotedRelay('Prior discussion', context.discussionContext),
        ...quotedRelay('Planning result', context.planningResult),
    ];
}
function branchRequest(context) {
    return joinBlocks([commonContext(context)]);
}
function decideRequest(context) {
    return joinBlocks([commonContext(context), [DECIDE_USE_LINE]]);
}
function codeRequest(context) {
    return joinBlocks([
        commonContext(context),
        [...quotedRelay('Delivery scope', context.deliveryScope), CODE_USE_LINE],
    ]);
}
function codeAfterDecideRequest(context) {
    return joinBlocks([
        commonContext(context),
        [
            ...quotedRelay('DECIDE commit', context.decideCommit),
            ...quotedRelay('Evaluated revision', context.evaluatedRevision),
            // dev-36: the design corrections line only for ready-with-findings, with the complete report.
            ...quotedRelay(DESIGN_CORRECTIONS_LABEL, context.designFindings),
        ],
        [...quotedRelay('Delivery scope', context.deliveryScope), CODE_USE_LINE],
    ]);
}
function prRequest(context) {
    return joinBlocks([
        commonContext(context),
        [
            ...quotedRelay('Issue summary', context.issueSummary),
            ...quotedRelay('Branch', context.branch),
            ...quotedRelay('Base revision', context.baseRevision),
            ...quotedRelay('Delivery scope', context.deliveryScope),
            ...quotedRelay('CODE commit', context.lastCodeCommit),
            '> CODE review: passed',
            ...quotedRelay('Evaluated revision', context.finalEvaluatedRevision),
        ],
    ]);
}
function freshRunContext(developmentRequest, runResults) {
    return {
        developmentRequest,
        discussionContext: '',
        runResults,
        bossReplyReceived: false,
        path: undefined,
        planningResult: undefined,
        deliveryScope: undefined,
        issueSummary: undefined,
        branch: undefined,
        baseRevision: undefined,
        decideCommit: undefined,
        evaluatedRevision: undefined,
        designFindings: undefined,
        lastCodeCommit: undefined,
        finalEvaluatedRevision: undefined,
        result: undefined,
        pendingBossQuestion: undefined,
        bossReply: undefined,
        lastError: undefined,
    };
}
function entryRequest(context, event) {
    const supplied = eventField(event, 'bossIntent');
    if (supplied === undefined) {
        return isNonBlank(context.developmentRequest) ? context.developmentRequest : undefined;
    }
    return isNonBlank(supplied) ? supplied : undefined;
}
// ---------------------------------------------------------------------------
// Transition helpers
// ---------------------------------------------------------------------------
function matchesPlanningQuestion(pending) {
    return pending?.questionId === 'planning' && pending.resumeStateId === 'planning' &&
        pending.sourceItem === 'dev-1' && pending.asker?.kind === 'role' &&
        pending.asker.roleId === 'analyst' && isNonBlank(pending.question);
}
function clearBossReplyContext() {
    return { pendingBossQuestion: undefined, bossReply: undefined };
}
function setPendingBossQuestion(question) {
    return {
        questionId: 'planning',
        resumeStateId: 'planning',
        sourceItem: 'dev-1',
        asker: { kind: 'role', roleId: 'analyst' },
        question,
    };
}
function resumableStates(ids) {
    return ids.map((id) => ({
        guard: { type: 'isReplyFor', params: { stateId: id } },
        target: `#${id}`,
        actions: 'rememberBossReply',
    }));
}
// ---------------------------------------------------------------------------
// Machine
// ---------------------------------------------------------------------------
export const devMachine = setup({
    types: {
        context: {},
        events: {},
        input: {},
        output: {},
    },
    actors: {
        script: fromPromise(async () => {
            throw new Error('script actor must be provided by the runner');
        }),
        player: fromPromise(async () => {
            throw new Error('player actor must be provided by the runner');
        }),
        playbook: fromPromise(async () => {
            throw new Error('playbook actor must be provided by the runner');
        }),
    },
    guards: {
        canStart: ({ context, event }) => entryRequest(context, event) !== undefined,
        hasNewRequest: ({ event }) => isNonBlank(eventField(event, 'bossIntent')),
        isReplyFor: ({ context, event }, params) => {
            const pending = context.pendingBossQuestion;
            if (!matchesPlanningQuestion(pending) || !isNonBlank(context.developmentRequest) || pending.resumeStateId !== params.stateId)
                return false;
            if (!isNonBlank(eventField(event, 'answer')))
                return false;
            const questionId = eventField(event, 'questionId');
            return questionId === undefined || questionId === pending.questionId;
        },
        asksBoss: ({ event }) => readPlanningOutput(event)?.guard === 'needsBossReply',
        // dev-22: discussion complete is available only after a Boss reply.
        discussionCompleteAfterReply: ({ context, event }) => context.bossReplyReceived === true && matchesPlanningQuestion(context.pendingBossQuestion) &&
            isNonBlank(context.bossReply) && readPlanningOutput(event)?.guard === 'discussionComplete',
        plansCode: ({ context, event }) => isNonBlank(context.developmentRequest) && readPlan(event, 'code') !== undefined,
        plansDecideThenCode: ({ context, event }) => isNonBlank(context.developmentRequest) && readPlan(event, 'decideThenCode') !== undefined,
        plansCodeViaPullRequest: ({ context, event }) => isNonBlank(context.developmentRequest) && readPlan(event, 'codeViaPullRequest') !== undefined,
        plansDecideThenCodeViaPullRequest: ({ context, event }) => isNonBlank(context.developmentRequest) &&
            readPlan(event, 'decideThenCodeViaPullRequest') !== undefined,
        branchedForCode: ({ context, event }) => context.path === 'codeViaPullRequest' && readBranchResult(event) !== undefined,
        branchedForDecide: ({ context, event }) => context.path === 'decideThenCodeViaPullRequest' && readBranchResult(event) !== undefined,
        decided: ({ context, event }) => context.path !== undefined && readDecideResult(event) !== undefined,
        codedOnPlainPath: ({ context, event }) => isPlainPath(context.path) && readCodeResult(event) !== undefined,
        codedOnPullRequestPath: ({ context, event }) => isPullRequestPath(context.path) &&
            isNonBlank(context.issueSummary) &&
            isNonBlank(context.branch) &&
            isGitOid(context.baseRevision) &&
            readCodeResult(event) !== undefined,
        headMatches: ({ context, event }) => headCheckOutcome(event) === 'passed' &&
            isPullRequestPath(context.path) &&
            isNonBlank(context.developmentRequest) &&
            typeof context.discussionContext === 'string' &&
            isNonBlank(context.planningResult) &&
            isNonBlank(context.deliveryScope) &&
            isNonBlank(context.issueSummary) &&
            isNonBlank(context.branch) &&
            isGitOid(context.baseRevision) &&
            isGitOid(context.lastCodeCommit) &&
            isGitOid(context.finalEvaluatedRevision),
        headRefused: ({ event }) => headCheckOutcome(event) === 'refused',
        merged: ({ event }) => isPrResult(event),
        isAuthoredChildFailure: ({ event }, params) => authoredChildResult(eventError(event), params.playbookId) !== undefined,
    },
    actions: {
        'playbook.acceptedOutcome': (_args, _params) => undefined,
        'playbook.deliveryMilestone': (_args, _params) => undefined,
        startFreshRun: assign(({ context, event }) => freshRunContext(entryRequest(context, event) ?? '', context.runResults)),
        rememberBossReply: assign(({ event }) => {
            const answer = eventField(event, 'answer');
            return {
                bossReply: typeof answer === 'string' ? answer : undefined,
                bossReplyReceived: true,
            };
        }),
        rememberInvalidReply: assign(() => ({
            ...clearBossReplyContext(),
            lastError: {
                name: 'BossReplyError',
                message: 'BOSS_REPLY carried no answer for the pending question.',
            },
        })),
        askBoss: assign(({ context, event }) => {
            const output = readPlanningOutput(event);
            return {
                discussionContext: discussionAfterExchange(context),
                bossReply: undefined,
                pendingBossQuestion: output !== undefined && output.guard === 'needsBossReply'
                    ? setPendingBossQuestion(output.question)
                    : undefined,
            };
        }),
        acceptDiscussionComplete: assign(({ context }) => ({
            discussionContext: discussionAfterExchange(context),
            ...clearBossReplyContext(),
            result: { status: 'discussion-complete' },
        })),
        acceptPlan: assign(({ context, event }) => {
            const output = readPlanningOutput(event);
            const cleared = {
                discussionContext: discussionAfterExchange(context),
                ...clearBossReplyContext(),
            };
            if (output === undefined ||
                output.guard === 'needsBossReply' ||
                output.guard === 'discussionComplete') {
                return cleared;
            }
            return {
                ...cleared,
                path: output.guard,
                planningResult: output.planningResult,
                deliveryScope: output.guard === 'code' ? deliveryScopeFor('code', undefined, undefined) : undefined,
            };
        }),
        rememberMalformedPlanning: assign(({ context }) => ({
            discussionContext: discussionAfterExchange(context),
            ...clearBossReplyContext(),
            lastError: {
                name: 'MalformedOutputError',
                message: 'Analyst planning output matched no acceptable outcome.',
            },
        })),
        rememberPlayerError: assign(({ context, event }) => ({
            discussionContext: discussionAfterExchange(context),
            ...clearBossReplyContext(),
            lastError: normalizeControlError(eventError(event)),
        })),
        acceptBranch: assign(({ context, event }) => {
            const branch = readBranchResult(event);
            if (branch === undefined)
                return {};
            return {
                issueSummary: branch.issueSummary,
                branch: branch.branch,
                baseRevision: branch.baseRevision,
                deliveryScope: context.path === 'codeViaPullRequest'
                    ? deliveryScopeFor('codeViaPullRequest', undefined, branch.baseRevision)
                    : undefined,
            };
        }),
        acceptDecide: assign(({ context, event }) => {
            const decide = readDecideResult(event);
            if (decide === undefined || context.path === undefined)
                return {};
            return {
                decideCommit: decide.decideCommit,
                evaluatedRevision: decide.evaluatedRevision,
                designFindings: decide.designFindings,
                deliveryScope: deliveryScopeFor(context.path, decide, context.baseRevision),
            };
        }),
        acceptCode: assign(({ event }) => {
            const code = readCodeResult(event);
            if (code === undefined)
                return {};
            return {
                lastCodeCommit: code.lastCodeCommit,
                finalEvaluatedRevision: code.finalEvaluatedRevision,
            };
        }),
        // dev-8: dev completes with its final child's successful result.
        completeWithChildResult: assign(({ context, event }) => {
            const output = eventOutput(event);
            const result = {
                status: 'complete',
                childPlaybookId: isPullRequestPath(context.path) ? 'pr' : 'code',
                ...(isJsonValue(output) ? { childOutput: output } : {}),
            };
            return { result };
        }),
        relayInsufficientSuccess: assign(({ event }, params) => ({
            result: {
                status: 'child-failed',
                childResult: okChildRecord(params.playbookId, eventOutput(event)),
            },
        })),
        relayAuthoredFailure: assign(({ event }, params) => {
            const result = authoredChildResult(eventError(event), params.playbookId);
            if (result === undefined)
                return {};
            return { result: { status: 'child-failed', childResult: rejectedChildRecord(result) } };
        }),
        rememberHeadRefusal: assign(() => ({
            lastError: {
                name: 'HeadCheckRefused',
                message: "The commit at HEAD is not the commit that was reviewed, so nothing was published. Put the branch back at the reviewed commit and retry, or end this run and ask again, so that the commits made since are reviewed too.",
            },
        })),
        rememberInvalidHeadCheck: assign(() => ({
            lastError: { name: 'InvalidHeadCheck', message: 'Invalid HEAD check result or PR context.' },
        })),
        rememberControlError: assign(({ event }) => ({
            lastError: normalizeControlError(eventError(event)),
        })),
    },
}).createMachine({
    id: 'dev',
    description: 'DEV: Analyst plans the path and destination, then dev calls branch, decide, code and pr along it.',
    context: ({ input }) => ({
        developmentRequest: input?.developmentRequest,
        discussionContext: '',
        runResults: input?.runResults ?? '',
        bossReplyReceived: false,
    }),
    initial: 'ready',
    output: ({ context }) => context.result,
    states: {
        ready: {
            id: 'ready',
            description: 'Waiting for a development request.',
            tags: ['playbook.parked'],
            meta: {
                playbook: { stateId: 'ready', description: 'Waiting for a development request.' },
            },
            on: {
                BOSS_INTENT: { guard: 'canStart', target: 'planning', actions: 'startFreshRun' },
            },
        },
        planning: {
            id: 'planning',
            description: 'Analyst plans which playbooks run for the request.',
            tags: ['playbook.busy'],
            meta: {
                playbook: {
                    stateId: 'planning',
                    description: 'Analyst plans which playbooks run for the request.',
                    role: 'analyst',
                },
            },
            invoke: {
                src: 'player',
                input: ({ context }) => ({
                    stateId: 'planning',
                    role: 'analyst',
                    sourceItem: 'dev-1',
                    prompt: PLANNING_PROMPT,
                    result: {
                        discussionComplete: "After a Boss reply that settles that no repository work should follow, Analyst's result affirmatively supports discussion complete; absence of a reason to choose another outcome is not support.",
                        code: "Analyst's result affirmatively supports the code outcome; absence of a reason to choose another outcome is not support. Output shall include `planningResult: <verbatim final text>`.",
                        decideThenCode: "Analyst's result affirmatively supports the decide then code outcome; absence of a reason to choose another outcome is not support. Output shall include `planningResult: <verbatim final text>`.",
                        codeViaPullRequest: "Analyst's result affirmatively supports the code via pull request outcome; absence of a reason to choose another outcome is not support. Output shall include `planningResult: <verbatim final text>`.",
                        decideThenCodeViaPullRequest: "Analyst's result affirmatively supports the decide then code via pull request outcome; absence of a reason to choose another outcome is not support. Output shall include `planningResult: <verbatim final text>`.",
                        needsBossReply: NEEDS_BOSS_REPLY,
                    },
                    developmentRequest: context.developmentRequest ?? '',
                    discussionContext: context.discussionContext,
                    runResults: context.runResults,
                    ...(context.pendingBossQuestion !== undefined && typeof context.bossReply === 'string'
                        ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply }
                        : {}),
                }),
                onDone: [
                    {
                        guard: 'asksBoss',
                        target: 'awaitBossReply',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'planning',
                                    target: 'awaitBossReply',
                                    acceptedOutcome: 'needsBossReply',
                                },
                            },
                            'askBoss',
                        ],
                    },
                    {
                        guard: 'discussionCompleteAfterReply',
                        target: 'discussionComplete',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'planning',
                                    target: 'discussionComplete',
                                    acceptedOutcome: 'discussionComplete',
                                },
                            },
                            'acceptDiscussionComplete',
                        ],
                    },
                    {
                        guard: 'plansCode',
                        target: 'codeCall',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: { source: 'planning', target: 'codeCall', acceptedOutcome: 'code' },
                            },
                            'acceptPlan',
                        ],
                    },
                    {
                        guard: 'plansDecideThenCode',
                        target: 'decideCall',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'planning',
                                    target: 'decideCall',
                                    acceptedOutcome: 'decideThenCode',
                                },
                            },
                            'acceptPlan',
                        ],
                    },
                    {
                        guard: 'plansCodeViaPullRequest',
                        target: 'branchCall',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'planning',
                                    target: 'branchCall',
                                    acceptedOutcome: 'codeViaPullRequest',
                                },
                            },
                            'acceptPlan',
                        ],
                    },
                    {
                        guard: 'plansDecideThenCodeViaPullRequest',
                        target: 'branchCall',
                        actions: [
                            {
                                type: 'playbook.acceptedOutcome',
                                params: {
                                    source: 'planning',
                                    target: 'branchCall',
                                    acceptedOutcome: 'decideThenCodeViaPullRequest',
                                },
                            },
                            'acceptPlan',
                        ],
                    },
                    { target: 'failed', actions: 'rememberMalformedPlanning' },
                ],
                onError: { target: 'failed', actions: 'rememberPlayerError' },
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
                BOSS_INTENT: { guard: 'hasNewRequest', target: 'planning', actions: 'startFreshRun' },
                BOSS_REPLY: [
                    ...resumableStates(['planning']),
                    { target: 'failed', actions: 'rememberInvalidReply' },
                ],
            },
        },
        branchCall: {
            id: 'branchCall',
            description: 'BRANCH prepares the delivery branch for the planned destination.',
            tags: ['playbook.suspended'],
            meta: {
                playbook: {
                    stateId: 'branchCall',
                    description: 'BRANCH prepares the delivery branch for the planned destination.',
                },
            },
            invoke: {
                src: 'playbook',
                input: ({ context }) => ({
                    stateId: 'branchCall',
                    sourceItem: 'dev-5',
                    playbookId: 'branch',
                    text: branchRequest(context),
                }),
                onDone: [
                    {
                        guard: 'branchedForCode',
                        target: 'codeCall',
                        actions: [
                            'acceptBranch',
                            {
                                type: 'playbook.deliveryMilestone',
                                params: {
                                    key: 'branch',
                                    meaning: 'Local branch prepared',
                                    complete: false,
                                    identifiers: [
                                        { name: 'branch', from: 'result', path: ['branch'] },
                                        { name: 'baseRevision', from: 'result', path: ['baseRevision'] },
                                    ],
                                },
                            },
                        ],
                    },
                    {
                        guard: 'branchedForDecide',
                        target: 'decideCall',
                        actions: [
                            'acceptBranch',
                            {
                                type: 'playbook.deliveryMilestone',
                                params: {
                                    key: 'branch',
                                    meaning: 'Local branch prepared',
                                    complete: false,
                                    identifiers: [
                                        { name: 'branch', from: 'result', path: ['branch'] },
                                        { name: 'baseRevision', from: 'result', path: ['baseRevision'] },
                                    ],
                                },
                            },
                        ],
                    },
                    {
                        target: 'stopped',
                        actions: { type: 'relayInsufficientSuccess', params: { playbookId: 'branch' } },
                    },
                ],
                onError: [
                    {
                        guard: { type: 'isAuthoredChildFailure', params: { playbookId: 'branch' } },
                        target: 'stopped',
                        actions: { type: 'relayAuthoredFailure', params: { playbookId: 'branch' } },
                    },
                    {
                        target: 'failed',
                        actions: 'rememberControlError',
                    },
                ],
            },
        },
        decideCall: {
            id: 'decideCall',
            description: 'DECIDE settles the design decision that will guide implementation.',
            tags: ['playbook.suspended'],
            meta: {
                playbook: {
                    stateId: 'decideCall',
                    description: 'DECIDE settles the design decision that will guide implementation.',
                },
            },
            invoke: {
                src: 'playbook',
                input: ({ context }) => ({
                    stateId: 'decideCall',
                    sourceItem: 'dev-3',
                    playbookId: 'decide',
                    text: decideRequest(context),
                }),
                onDone: [
                    { guard: 'decided', target: 'codeAfterDecideCall', actions: 'acceptDecide' },
                    {
                        target: 'stopped',
                        actions: { type: 'relayInsufficientSuccess', params: { playbookId: 'decide' } },
                    },
                ],
                onError: [
                    {
                        guard: { type: 'isAuthoredChildFailure', params: { playbookId: 'decide' } },
                        target: 'stopped',
                        actions: { type: 'relayAuthoredFailure', params: { playbookId: 'decide' } },
                    },
                    {
                        target: 'failed',
                        actions: 'rememberControlError',
                    },
                ],
            },
        },
        codeAfterDecideCall: {
            id: 'codeAfterDecideCall',
            description: 'CODE implements the change under the DECIDE result.',
            tags: ['playbook.suspended'],
            meta: {
                playbook: {
                    stateId: 'codeAfterDecideCall',
                    description: 'CODE implements the change under the DECIDE result.',
                },
            },
            invoke: {
                src: 'playbook',
                input: ({ context }) => ({
                    stateId: 'codeAfterDecideCall',
                    sourceItem: 'dev-4',
                    playbookId: 'code',
                    text: codeAfterDecideRequest(context),
                }),
                onDone: [
                    {
                        guard: 'codedOnPlainPath',
                        target: 'done',
                        actions: [
                            'acceptCode',
                            'completeWithChildResult',
                            {
                                type: 'playbook.deliveryMilestone',
                                params: {
                                    key: 'code',
                                    meaning: 'Reviewed local work',
                                    complete: true,
                                    identifiers: [
                                        {
                                            name: 'finalEvaluatedRevision',
                                            from: 'result',
                                            path: ['finalEvaluatedRevision'],
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                    {
                        guard: 'codedOnPullRequestPath',
                        target: 'checkHead',
                        actions: [
                            'acceptCode',
                            {
                                type: 'playbook.deliveryMilestone',
                                params: {
                                    key: 'code',
                                    meaning: 'Reviewed local work',
                                    complete: false,
                                    identifiers: [
                                        {
                                            name: 'finalEvaluatedRevision',
                                            from: 'result',
                                            path: ['finalEvaluatedRevision'],
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                    {
                        target: 'stopped',
                        actions: { type: 'relayInsufficientSuccess', params: { playbookId: 'code' } },
                    },
                ],
                onError: [
                    {
                        guard: { type: 'isAuthoredChildFailure', params: { playbookId: 'code' } },
                        target: 'stopped',
                        actions: { type: 'relayAuthoredFailure', params: { playbookId: 'code' } },
                    },
                    {
                        target: 'failed',
                        actions: 'rememberControlError',
                    },
                ],
            },
        },
        codeCall: {
            id: 'codeCall',
            description: 'CODE implements the change whose design is already settled.',
            tags: ['playbook.suspended'],
            meta: {
                playbook: {
                    stateId: 'codeCall',
                    description: 'CODE implements the change whose design is already settled.',
                },
            },
            invoke: {
                src: 'playbook',
                input: ({ context }) => ({
                    stateId: 'codeCall',
                    sourceItem: 'dev-2',
                    playbookId: 'code',
                    text: codeRequest(context),
                }),
                onDone: [
                    {
                        guard: 'codedOnPlainPath',
                        target: 'done',
                        actions: [
                            'acceptCode',
                            'completeWithChildResult',
                            {
                                type: 'playbook.deliveryMilestone',
                                params: {
                                    key: 'code',
                                    meaning: 'Reviewed local work',
                                    complete: true,
                                    identifiers: [
                                        {
                                            name: 'finalEvaluatedRevision',
                                            from: 'result',
                                            path: ['finalEvaluatedRevision'],
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                    {
                        guard: 'codedOnPullRequestPath',
                        target: 'checkHead',
                        actions: [
                            'acceptCode',
                            {
                                type: 'playbook.deliveryMilestone',
                                params: {
                                    key: 'code',
                                    meaning: 'Reviewed local work',
                                    complete: false,
                                    identifiers: [
                                        {
                                            name: 'finalEvaluatedRevision',
                                            from: 'result',
                                            path: ['finalEvaluatedRevision'],
                                        },
                                    ],
                                },
                            },
                        ],
                    },
                    {
                        target: 'stopped',
                        actions: { type: 'relayInsufficientSuccess', params: { playbookId: 'code' } },
                    },
                ],
                onError: [
                    {
                        guard: { type: 'isAuthoredChildFailure', params: { playbookId: 'code' } },
                        target: 'stopped',
                        actions: { type: 'relayAuthoredFailure', params: { playbookId: 'code' } },
                    },
                    {
                        target: 'failed',
                        actions: 'rememberControlError',
                    },
                ],
            },
        },
        // dev-55: the runtime retries the checkpoint of this invocation alone.
        checkHead: {
            id: 'checkHead',
            description: 'Check that HEAD is the commit reviewed by CODE before calling PR.',
            tags: ['playbook.busy'],
            meta: {
                playbook: {
                    stateId: 'checkHead',
                    description: 'Check that HEAD is the commit reviewed by CODE before calling PR.',
                },
            },
            invoke: {
                src: 'script',
                input: ({ context }) => ({
                    stateId: 'checkHead',
                    sourceItem: 'dev-53',
                    command: "reviewed='<final-evaluated-revision>'\n\nhead=$(git rev-parse -q --verify 'HEAD^{commit}') || head='no commit'\n[ \"$head\" = \"$reviewed\" ] ||\n  { echo \"HEAD is at $head, not at the reviewed commit $reviewed.\" >&2; exit 1; }",
                    values: { 'final-evaluated-revision': context.finalEvaluatedRevision },
                    result: {
                        passed: 'The command exited with status zero.',
                        refused: 'The command exited with a nonzero status.',
                    },
                }),
                onDone: [
                    { guard: 'headMatches', target: 'prCall' },
                    { guard: 'headRefused', target: 'failed', actions: 'rememberHeadRefusal' },
                    { target: 'failed', actions: 'rememberInvalidHeadCheck' },
                ],
                onError: { target: 'failed', actions: 'rememberControlError' },
            },
        },
        prCall: {
            id: 'prCall',
            description: 'PR opens or reuses the pull request and merges the reviewed work.',
            tags: ['playbook.suspended'],
            meta: {
                playbook: {
                    stateId: 'prCall',
                    description: 'PR opens or reuses the pull request and merges the reviewed work.',
                    delivery: { relay: true },
                },
            },
            invoke: {
                src: 'playbook',
                input: ({ context }) => ({
                    stateId: 'prCall',
                    sourceItem: 'dev-6',
                    playbookId: 'pr',
                    text: prRequest(context),
                }),
                onDone: [
                    { guard: 'merged', target: 'done', actions: 'completeWithChildResult' },
                    {
                        target: 'stopped',
                        actions: { type: 'relayInsufficientSuccess', params: { playbookId: 'pr' } },
                    },
                ],
                onError: [
                    {
                        guard: { type: 'isAuthoredChildFailure', params: { playbookId: 'pr' } },
                        target: 'stopped',
                        actions: { type: 'relayAuthoredFailure', params: { playbookId: 'pr' } },
                    },
                    {
                        target: 'failed',
                        actions: 'rememberControlError',
                    },
                ],
            },
        },
        failed: {
            id: 'failed',
            description: 'DEV parked after a control-plane error or a refused HEAD check.',
            tags: ['playbook.parked'],
            meta: {
                playbook: {
                    stateId: 'failed',
                    description: 'DEV parked after a control-plane error or a refused HEAD check.',
                },
            },
            on: {
                BOSS_INTENT: { guard: 'hasNewRequest', target: 'planning', actions: 'startFreshRun' },
            },
        },
        done: {
            id: 'done',
            type: 'final',
            description: "DEV completed with its final child's successful result.",
            meta: {
                playbook: {
                    stateId: 'done',
                    description: "DEV completed with its final child's successful result.",
                    terminal: 'success',
                },
            },
        },
        discussionComplete: {
            id: 'discussionComplete',
            type: 'final',
            description: 'DEV completed without a child call: a Boss reply settled that no repository work should follow.',
            meta: {
                playbook: {
                    stateId: 'discussionComplete',
                    description: 'DEV completed without a child call: a Boss reply settled that no repository work should follow.',
                    terminal: 'success',
                },
            },
        },
        stopped: {
            id: 'stopped',
            type: 'final',
            description: "DEV stopped the path on a child's abort, failure or insufficient success and relayed that child's canonical result.",
            meta: {
                playbook: {
                    stateId: 'stopped',
                    description: "DEV stopped the path on a child's abort, failure or insufficient success and relayed that child's canonical result.",
                    terminal: 'failure',
                },
            },
        },
    },
});
