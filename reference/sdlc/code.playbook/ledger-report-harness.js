// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Test support, never shipped: one real Git worktree, one shared-factory
// playbook of player steps, the real repository reconciler and the real
// Captain shell under the durable session host. Only the agents are scripted:
// each player exchange is a function that acts on the worktree and returns the
// player's reply, and the Captain's decisions, judges and closing replies are
// read from scripts. Each presented reply and each closing-reply prompt is
// collected, so a test reads what Boss was told turn by turn (CAPTAIN-97).
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent } from '@sublang/cligent';
import { assign, createMachine } from 'xstate';
import { createXStatePlaybookRuntime, emptyPlaybookEffectLedger, RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import { createSessionStore } from './session-store.js';
import { executionConfigFromPlan, loadLaunchPlan, openSessionHost } from './session-host.js';
export const CLOSING = 'An action just settled';
export const DECISION = 'Select exactly one action from the closed set';
export const CLASSIFIER = 'Classify the following Boss message';
export const PREPARATION = 'You are Captain preparing an interrupted playbook';
export const QUESTION_CHECK = 'Check whether existing instructions already answer';
export const JUDGE = 'This is hidden control work.';
const meta = (stateId, description, role) => ({
    playbook: { stateId, description, ...(role ? { role } : {}) },
});
const OUTCOMES = {
    committed: "The step's work is committed.",
    needsBossReply: 'The player asked Boss a question. Output shall include `question: <verbatim question>`.',
};
/**
 * A registry entry for `flow`: its steps run in order, each a governed player
 * call of role `worker` that ends `committed` or asks Boss a question, and a
 * failure parks in `failed` keeping a JSON-safe `lastError`.
 */
export function reportFlowEntry(steps) {
    const states = {
        ready: {
            tags: ['playbook.parked'],
            meta: meta('ready', 'Waiting'),
            on: { START: { target: steps[0].id, actions: assign({ task: ({ event }) => event.text }) } },
        },
        failed: {
            tags: ['playbook.parked'],
            meta: meta('failed', 'The step needs recovery'),
            on: { START: steps[0].id },
        },
        done: { type: 'final', meta: meta('done', 'Finished') },
        // The runtime reads a pending question in this one wait state, which
        // resumes the step that asked.
        awaitBossReply: {
            tags: ['playbook.parked'],
            meta: meta('awaitBossReply', 'Waiting for Boss'),
            on: {
                BOSS_REPLY: steps.map(({ id }) => ({
                    guard: ({ context }) => context.pendingBossQuestion?.resumeStateId === id,
                    target: id,
                    actions: assign({ bossReply: ({ event }) => event.answer }),
                })),
                // A fresh directive leaves the wait and starts the flow again.
                START: {
                    target: steps[0].id,
                    actions: assign({
                        task: ({ event }) => event.text,
                        pendingBossQuestion: () => undefined,
                        bossReply: () => undefined,
                    }),
                },
            },
        },
    };
    steps.forEach((step, index) => {
        const next = steps[index + 1]?.id ?? 'done';
        const wait = 'awaitBossReply';
        states[step.id] = {
            tags: ['playbook.busy'],
            meta: meta(step.id, `Do ${step.id}`, 'worker'),
            invoke: {
                src: 'player',
                input: ({ context }) => ({
                    stateId: step.id,
                    role: 'worker',
                    sourceItem: `FLOW-${index + 1}`,
                    prompt: `${step.id}: ${context.task}`,
                    ...(context.pendingBossQuestion?.resumeStateId === step.id && context.bossReply !== undefined
                        ? { pendingBossQuestion: context.pendingBossQuestion, bossReply: context.bossReply }
                        : {}),
                    result: OUTCOMES,
                }),
                onDone: [
                    {
                        guard: ({ event }) => event.output.guard === 'needsBossReply',
                        target: wait,
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: step.id, target: wait, acceptedOutcome: 'needsBossReply' } },
                            assign({
                                pendingBossQuestion: ({ event }) => ({
                                    questionId: step.id,
                                    resumeStateId: step.id,
                                    sourceItem: `FLOW-${index + 1}`,
                                    asker: { kind: 'role', roleId: 'worker' },
                                    question: event.output.question,
                                }),
                            }),
                        ],
                    },
                    {
                        target: next,
                        actions: [
                            { type: 'playbook.acceptedOutcome', params: { source: step.id, target: next, acceptedOutcome: 'committed' } },
                            assign({ pendingBossQuestion: () => undefined, bossReply: () => undefined }),
                        ],
                    },
                ],
                onError: {
                    target: 'failed',
                    actions: assign({
                        lastError: ({ event }) => ({
                            name: event.error?.name ?? 'Error',
                            message: String(event.error?.message ?? event.error),
                        }),
                    }),
                },
            },
        };
    });
    const machine = createMachine({
        id: 'report-flow',
        initial: 'ready',
        context: { task: '', pendingBossQuestion: undefined, bossReply: undefined, lastError: undefined },
        states,
    }, { actions: { 'playbook.acceptedOutcome': () => undefined } });
    const factory = createXStatePlaybookRuntime(machine, {
        label: 'flow',
        compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
        snapshotOptions: () => ({}),
        unfinishedFinalStateIds: new Set(),
        resumableStateIds: new Set(steps.map(({ id }) => id)),
        entryEvent: { type: 'START', textField: 'text' },
        roleStates: Object.fromEntries(steps.map(({ id }) => [id, { role: 'worker', label: `Do ${id}` }])),
        outcomeAuthority: {
            governedPlayerStates: Object.fromEntries(steps.map(({ id, committed, question }) => [
                id,
                {
                    committed: { fields: {}, repositoryDisposition: committed ?? 'one-descendant-commit' },
                    needsBossReply: { fields: { question: 'presentation' }, repositoryDisposition: question ?? 'unchanged' },
                },
            ])),
        },
    });
    return {
        id: 'flow',
        command: 'flow',
        intent: 'flow task',
        artifactSchema: 3,
        runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
        requiredRoleIds: ['worker'],
        concurrentRoleSets: [],
        validateOptions: (options) => options ?? {},
        createRuntime: (configuredOptions, hostCapabilities) => factory({ configuredOptions, hostCapabilities }),
    };
}
/** Runs `body` over one fresh worktree and session, cleaning up after it. */
export async function withLedgerReports(options, body) {
    const root = options.root ?? (await mkdtemp(join(tmpdir(), 'playbook-ledger-report-')));
    const cwd = join(root, 'repo');
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    const file = (path, text) => writeFile(join(cwd, path), text);
    const h = {
        cwd,
        git,
        file,
        players: [],
        judges: [],
        decide: () => JSON.stringify({ action: 'deliver' }),
        classify: () => JSON.stringify({ type: 'BOSS_REPLY', questionId: (options.steps ?? [{ id: 'work' }])[0].id }),
        close: () => 'The turn has settled.',
        prepare: () => JSON.stringify({ status: 'blocked', summary: 'Waiting for Boss.' }),
        playerPrompts: [],
        closingPrompts: [],
        abandonmentCalls: [],
        replies: [],
        shellStates: [],
        crashed: false,
        cancelNextReply: false,
        since(from) {
            return h.replies.slice(from);
        },
    };
    class Adapter {
        agent = 'claude-code';
        async *run(prompt, runOptions) {
            let result;
            if (prompt.includes(QUESTION_CHECK))
                result = '{"instructionIndex":null}';
            else if (prompt.includes(PREPARATION))
                result = h.prepare(prompt);
            else if (prompt.includes(CLASSIFIER))
                result = h.classify(prompt);
            else if (prompt.includes(DECISION))
                result = h.decide(prompt);
            else if (prompt.includes(CLOSING)) {
                h.closingPrompts.push(prompt);
                result = h.close(prompt);
            }
            else if (prompt.includes(JUDGE)) {
                const next = h.judges.shift();
                if (next === undefined)
                    throw new Error(`unexpected judge call: ${prompt.slice(0, 300)}`);
                result = next(prompt);
            }
            else {
                const body = prompt.replace(/^Role: [^\n]*\n[^\n]*\n\n/, '');
                h.playerPrompts.push(body);
                const next = h.players.shift();
                if (next === undefined)
                    throw new Error(`unexpected player call: ${body.slice(0, 300)}`);
                result = await next({ body, cwd, git, file });
            }
            yield createEvent('done', this.agent, {
                status: 'success',
                result,
                resumeToken: runOptions?.resume ?? randomUUID(),
                usage: { toolUses: 0 },
                durationMs: 1,
            });
        }
    }
    try {
        const fresh = !existsSync(cwd);
        if (fresh)
            await mkdir(cwd);
        if (fresh)
            git('init', '-q', '-b', 'main');
        if (fresh) {
            git('config', 'user.name', 'Test');
            git('config', 'user.email', 'test@example.invalid');
            git('config', 'commit.gpgsign', 'false');
            await file('file.txt', 'initial\n');
            git('add', '.');
            git('commit', '-qm', 'baseline');
            await options.prepare?.(h);
        }
        const configPath = join(root, 'config.yaml');
        await writeFile(configPath, 'captain: { adapter: claude, model: captain }\nplayers:\n  worker: { adapter: claude, model: worker }\nplaybooks:\n  flow: { from: "mod://flow", roles: { worker: worker } }\n');
        const entry = reportFlowEntry(options.steps ?? [{ id: 'work' }]);
        const loadModule = async () => ({ default: entry });
        const config = executionConfigFromPlan(await loadLaunchPlan({ userConfigPath: configPath, loadModule }));
        const base = createSessionStore({ sessionsDir: join(root, 'sessions') });
        // Each opened controller is one process: once it is lost, nothing it
        // still runs reaches the store, even after a later process opens.
        let generation = 0;
        const lost = (mine) => h.crashed || mine !== generation;
        const store = {
            ...base,
            async acquire(id) {
                const lease = await base.acquire(id);
                const mine = generation;
                return {
                    ...lease,
                    ...(options.includeRunRecord === false ? { readStream: undefined } : {}),
                    async recordProgress(change) {
                        if (lost(mine))
                            throw new Error('process lost');
                        await lease.recordProgress(h.stored?.(change) ?? change);
                        h.afterProgress?.(change);
                    },
                    async settle(point) {
                        if (lost(mine))
                            throw new Error('process lost before settlement');
                        return lease.settle(h.stored?.(point) ?? point);
                    },
                    // The durable unresolved-effect abandonment operations, each call
                    // recorded by its name.
                    async beginUnresolvedEffectAbandonment(input) {
                        h.abandonmentCalls.push('begin');
                        return lease.beginUnresolvedEffectAbandonment(input);
                    },
                    async completeUnresolvedEffectAbandonment(input) {
                        h.abandonmentCalls.push('complete');
                        return lease.completeUnresolvedEffectAbandonment(input);
                    },
                };
            },
        };
        const sessionOptions = {
            store,
            cwd,
            config,
            loadModule,
            adapterImports: { claude: async () => Adapter },
            // The ledger's write-ahead through the session lease, as the host's
            // own, failing once the process is lost and passing each batch through
            // `ledgerCommands`.
            async createEffectLedgerWriteAhead(lease) {
                const mine = generation;
                const view = (ledger) => h.ledgerView?.(ledger) ?? ledger;
                let mirror = view((await lease.read())?.effectLedger ?? emptyPlaybookEffectLedger());
                return {
                    snapshot: () => mirror,
                    async refresh() {
                        mirror = view((await lease.read())?.effectLedger ?? emptyPlaybookEffectLedger());
                        return mirror;
                    },
                    async writeAhead(authority, commands) {
                        if (lost(mine))
                            throw new Error('process lost before the ledger write');
                        mirror = view(await lease.writeEffectLedger(authority, h.ledgerCommands?.(commands) ?? commands));
                        return mirror;
                    },
                };
            },
            observers: [
                {
                    onRecord(record) {
                        if (record.type === 'captain_telemetry' && record.topic === 'playbook.captain.fsm.state') {
                            h.shellStates.push(record.payload);
                        }
                        if (record.type !== 'captain_reply')
                            return;
                        h.replies.push(record.text);
                        // recovery-20: the turn is cancelled once its reply was emitted.
                        if (h.cancelNextReply) {
                            h.cancelNextReply = false;
                            h.controller.host.abortActiveTurn();
                        }
                    },
                },
            ],
        };
        h.controller = await openSessionHost({
            ...sessionOptions,
            mode: options.mode ?? 'new',
            ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
        });
        h.turn = (text) => h.controller.handleBossTurn(text);
        h.reopen = async (mode) => {
            const sessionId = h.controller.sessionId;
            await h.controller.dispose();
            generation += 1;
            h.crashed = false;
            h.controller = await openSessionHost({ ...sessionOptions, mode, sessionId });
        };
        try {
            await body(h);
        }
        finally {
            await h.controller.dispose();
        }
    }
    finally {
        if (options.root === undefined)
            await rm(root, { recursive: true, force: true });
    }
}
/** The `✓`/`~` commit line for `commits` on `branch` (CAPTAIN-83). */
export const commitLine = (commits, branch = 'main', mark = '✓') => `${mark} ${commits.join(' · ')} ⎇ ${branch}`;
/** A player exchange that writes `path` and commits it, replying `reply`. */
export const commits = (path, reply = 'Committed the change.') => async ({ git, file }) => {
    await file(path, `${path}\n`);
    git('add', path);
    git('commit', '-qm', `add ${path}`);
    return reply;
};
export const guard = (name, fields = {}) => () => JSON.stringify({ guard: name, ...fields });
export const notYet = (account, followUp) => () => JSON.stringify({ reading: 'not-yet', account, ...(followUp === undefined ? {} : { followUp }) });
