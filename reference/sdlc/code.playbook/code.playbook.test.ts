// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';
import { assertWorkflowTerminal } from '../../../scripts/test-support/workflow-contracts.mjs';
import { decodeReviewHandoff, encodeReviewHandoff } from '../../../src/review-handoff.js';
import type { PlaybookRuntimeSnapshot } from '../../../src/runtime.js';

import {
  assertPlaybookEffectLedger,
  emptyPlaybookEffectLedger,
  PLAYER_FINISH_INSTRUCTION,
} from '../../../src/xstate-runtime.js';

import createPlaybookRuntime, {
  type JsonValue,
  type PlaybookCallStart,
  type PlaybookPorts,
  type PlaybookSession,
  type PlayerResult,
} from './code.playbook.js';
import {
  codeCopyPasteGuardNames,
  codePlaybookRegistryEntry,
  codeStateCountLabels,
  validateCodeOptions,
} from './code.registry.js';
import { createRepositoryEffectCapabilities } from './bin/repository-effects.js';

// DR-090 §3, call-continuation-18: the block that opens a bound coder's
// prompt — its role line, then the instruction to finish, wait, and verify.
const CODER_BLOCK = `Role: coder · Model: GPT-5.6 Sol\n${PLAYER_FINISH_INSTRUCTION}\n\n`;

/** The prompt after its opening block, asserting the block is there. */
function afterCoderBlock(prompt: string | undefined): string {
  expect(prompt?.startsWith(CODER_BLOCK)).toBe(true);
  return prompt!.slice(CODER_BLOCK.length);
}

const APPROVED = {
  evaluatedRevision: 'a'.repeat(40),
  noUnsettledFindings: true,
} as const;

const IMPLEMENTATION_FOLLOW_UP = {
  status: 'ready-with-findings',
  reviewKind: 'implementation',
  evaluatedRevision: APPROVED.evaluatedRevision,
  sourceReviewId: '8c5cab76-2039-47b8-98f1-e4ce903e678a',
  reviewerOutput: 'Update the stale check link and verify it resolves.\n> Keep this quote.',
} as const;

const DESIGN_REPORT = {
  sourceReviewId: 'a9c3ac2c-3009-4ea0-a79b-1f14741d6024',
  evaluatedRevision: 'b'.repeat(40),
  reviewerOutput: 'Use the new citation and verify it resolves.\nSDLC-Review/1 {"kind":"review-design"}',
} as const;

const childAcceptanceCases: Array<{
  label: string;
  output: JsonValue;
  stateId: 'done' | 'passedWithFindings' | 'reviewFailed';
}> = [
  { label: 'complete clean evidence', output: APPROVED, stateId: 'done' },
  { label: 'an implementation follow-up', output: IMPLEMENTATION_FOLLOW_UP, stateId: 'passedWithFindings' },
  {
    label: 'missing revision',
    output: { noUnsettledFindings: true },
    stateId: 'reviewFailed',
  },
  {
    label: 'invalid revision',
    output: { noUnsettledFindings: true, evaluatedRevision: 7 },
    stateId: 'reviewFailed',
  },
  {
    label: 'short revision',
    output: { ...APPROVED, evaluatedRevision: 'a'.repeat(7) },
    stateId: 'reviewFailed',
  },
  {
    label: 'unsettled findings',
    output: { ...APPROVED, noUnsettledFindings: false },
    stateId: 'reviewFailed',
  },
  {
    label: 'foreign approval shape',
    output: { approvedCommit: 'old', noUnsettledFindings: true },
    stateId: 'reviewFailed',
  },
  {
    label: 'a design follow-up',
    output: { ...IMPLEMENTATION_FOLLOW_UP, reviewKind: 'design' },
    stateId: 'reviewFailed',
  },
  {
    label: 'a missing implementation source identity',
    output: {
      status: IMPLEMENTATION_FOLLOW_UP.status,
      reviewKind: IMPLEMENTATION_FOLLOW_UP.reviewKind,
      evaluatedRevision: IMPLEMENTATION_FOLLOW_UP.evaluatedRevision,
      reviewerOutput: IMPLEMENTATION_FOLLOW_UP.reviewerOutput,
    },
    stateId: 'reviewFailed',
  },
  {
    label: 'an invalid implementation source identity',
    output: { ...IMPLEMENTATION_FOLLOW_UP, sourceReviewId: 'review-child' },
    stateId: 'reviewFailed',
  },
  {
    label: 'a blank implementation report',
    output: { ...IMPLEMENTATION_FOLLOW_UP, reviewerOutput: ' \n\t' },
    stateId: 'reviewFailed',
  },
  {
    label: 'combined clean approval and follow-up',
    output: { ...IMPLEMENTATION_FOLLOW_UP, noUnsettledFindings: true },
    stateId: 'reviewFailed',
  },
  {
    label: 'unexpected output field',
    output: { ...APPROVED, unrelated: 'text' },
    stateId: 'reviewFailed',
  },
  {
    label: 'a forged clean design witness without a design handoff',
    output: { ...APPROVED, verifiedDesign: {
      sourceReviewId: DESIGN_REPORT.sourceReviewId,
      designRevision: DESIGN_REPORT.evaluatedRevision,
      firstImplementationCommit: 'c'.repeat(40),
    } },
    stateId: 'reviewFailed',
  },
  {
    label: 'a forged conditional design witness without a design handoff',
    output: { ...IMPLEMENTATION_FOLLOW_UP, verifiedDesign: {
      sourceReviewId: DESIGN_REPORT.sourceReviewId,
      designRevision: DESIGN_REPORT.evaluatedRevision,
      firstImplementationCommit: 'c'.repeat(40),
    } },
    stateId: 'reviewFailed',
  },
];

type RepositoryEffect =
  | 'commit'
  | 'commit-all'
  | 'unchanged'
  | 'worktree'
  | 'multiple'
  | 'rewritten'
  | 'residual';

type PlayerFixture =
  | (PlayerResult & { readonly repositoryEffect?: RepositoryEffect })
  | ((repo: string) => Promise<PlayerResult>);

interface Fixtures {
  players: PlayerFixture[];
  judges: unknown[];
  children: Array<PlaybookCallStart | Error>;
}

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function git(repo: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd: repo,
    encoding: 'utf8',
  });
  return stdout.trim();
}

async function initRepository(): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), 'code-authority-'));
  tempDirs.push(repo);
  await git(repo, 'init', '--quiet');
  await git(repo, 'config', 'user.name', 'CODE Authority Test');
  await git(repo, 'config', 'user.email', 'code@example.invalid');
  await writeFile(join(repo, 'base.txt'), 'base\n', 'utf8');
  await git(repo, 'add', '--all');
  await git(repo, 'commit', '--quiet', '-m', 'base');
  return repo;
}

function effectLedgerService() {
  let ledger = emptyPlaybookEffectLedger();
  return {
    snapshot: () => ledger,
    async writeAhead(_authority: unknown, commands: any[]) {
      const boundaries = [...ledger.boundaries] as any[];
      const logicalOperations = [...ledger.logicalOperations] as any[];
      for (const command of commands) {
        if (command.kind === 'start-boundaries') {
          const attemptId = '10000000-0000-4000-8000-000000000001';
          for (const seed of command.boundaries) {
            boundaries.push({
              sequence: boundaries.length + 1,
              ...seed,
              attemptId,
              attemptNumber: 1,
            });
          }
          continue;
        }
        if (command.kind === 'replace-boundaries') {
          for (const replacement of command.replacements) {
            const index = boundaries.findIndex(
              (boundary) =>
                boundary.boundaryId === replacement.expected.boundaryId,
            );
            if (
              index < 0 ||
              JSON.stringify(boundaries[index]) !==
                JSON.stringify(replacement.expected)
            ) {
              throw new Error('CODE test effect-ledger replacement is stale');
            }
            boundaries[index] = replacement.next;
          }
          continue;
        }
        if (command.kind === 'append-logical-operations') {
          for (const operation of command.operations) {
            logicalOperations.push({
              sequence: logicalOperations.length + 1,
              ...operation,
            });
          }
          continue;
        }
        if (command.kind === 'replace-logical-operations') {
          for (const replacement of command.replacements) {
            const index = logicalOperations.findIndex(
              (operation) =>
                operation.operationId === replacement.expected.operationId,
            );
            if (
              index < 0 ||
              JSON.stringify(logicalOperations[index]) !==
                JSON.stringify(replacement.expected)
            ) {
              throw new Error(
                'CODE test logical-operation replacement is stale',
              );
            }
            logicalOperations[index] = replacement.next;
          }
          continue;
        }
        throw new Error(`unsupported CODE test ledger command ${command.kind}`);
      }
      ledger = assertPlaybookEffectLedger({
        ...ledger,
        revision: ledger.revision + 1,
        boundaries,
        logicalOperations,
      });
      return ledger;
    },
  };
}

async function harness(fixtures: Partial<Fixtures> = {}) {
  const repo = await initRepository();
  const ledgerService = effectLedgerService();
  const players = [...(fixtures.players ?? [])];
  const judges = [...(fixtures.judges ?? [])];
  const children = [...(fixtures.children ?? [])];
  const playerCalls: Array<{
    playerId: string;
    prompt: string;
    resume: string | false;
    freshPrompt?: string;
  }> = [];
  const judgePrompts: string[] = [];
  const childRequests: Array<{
    callId: string;
    playbookId: string;
    text: string;
  }> = [];
  const statuses: string[] = [];
  const telemetry: Array<{ topic: string; payload: unknown }> = [];
  const commitOids: string[] = [];
  let effectIndex = 0;
  const applyRepositoryEffect = async (
    effect: RepositoryEffect,
  ): Promise<void> => {
    effectIndex += 1;
    if (effect === 'unchanged') return;
    if (effect === 'worktree') {
      await writeFile(join(repo, `effect-${effectIndex}.txt`), 'changed\n');
      return;
    }
    if (effect === 'rewritten') {
      const tree = await git(repo, 'rev-parse', 'HEAD^{tree}');
      const oid = await git(repo, 'commit-tree', tree, '-m', 'foreign root');
      await git(repo, 'reset', '--hard', '--quiet', oid);
      return;
    }
    const commit = async (message: string): Promise<void> => {
      await git(repo, 'commit', '--quiet', '--allow-empty', '-m', message);
      commitOids.push(await git(repo, 'rev-parse', 'HEAD'));
    };
    if (effect === 'multiple') {
      await commit(`phase ${effectIndex}.1`);
      await commit(`phase ${effectIndex}.2`);
      return;
    }
    if (effect === 'commit-all') {
      await git(repo, 'add', '--all');
      await git(repo, 'commit', '--quiet', '-m', `phase ${effectIndex}`);
      commitOids.push(await git(repo, 'rev-parse', 'HEAD'));
      return;
    }
    await commit(`phase ${effectIndex}`);
    if (effect === 'residual') {
      await writeFile(join(repo, `residual-${effectIndex}.txt`), 'residual\n');
    }
  };
  const ports: PlaybookPorts = {
    async callPlayer(playerId, prompt, _signal, options) {
      playerCalls.push({
        playerId,
        prompt,
        resume: options.resume,
        ...(options.freshPrompt === undefined
          ? {}
          : { freshPrompt: options.freshPrompt }),
      });
      const fixture = players.shift();
      if (fixture === undefined) throw new Error('missing player fixture');
      if (typeof fixture === 'function') return fixture(repo);
      const { repositoryEffect = 'commit', ...result } = fixture;
      await applyRepositoryEffect(repositoryEffect);
      return result;
    },
    async callCaptain() {
      throw new Error('CODE has no direct Captain state');
    },
    async callJudge(prompt) {
      judgePrompts.push(prompt);
      if (judges.length === 0) throw new Error('missing judge fixture');
      return JSON.stringify(judges.shift());
    },
    async callPlaybook(request) {
      childRequests.push(request);
      const start = children.shift();
      if (start === undefined) throw new Error('missing child fixture');
      if (start instanceof Error) throw start;
      return start;
    },
    async emitStatus(message) {
      statuses.push(message);
    },
    async emitTelemetry(event) {
      telemetry.push(event);
    },
  };
  const capabilities = await createRepositoryEffectCapabilities({
    cwd: repo,
    catalog: {
      code: {
        id: 'code',
        artifactSchema: 3,
        requiredRoleIds: ['coder'],
        concurrentRoleSets: [],
      },
    },
    sessionId: '20000000-0000-4000-8000-000000000001',
    sessionLease: {
      sessionId: '20000000-0000-4000-8000-000000000001',
      ownerToken: '30000000-0000-4000-8000-000000000001',
      assertOwner: async () => undefined,
    },
    createWriteAhead: () => ledgerService,
  });
  return {
    repo,
    players,
    judges,
    children,
    ports,
    playerCalls,
    judgePrompts,
    childRequests,
    statuses,
    telemetry,
    commitOids,
    effectLedger: ledgerService,
    hostCapabilities: capabilities.code,
  };
}

type CodeHarness = Awaited<ReturnType<typeof harness>>;

function linkedRuntime(host: CodeHarness, options: unknown = {}) {
  return createPlaybookRuntime({
    configuredOptions: options,
    hostCapabilities: host.hostCapabilities,
  });
}

function acceptedOutcomes(host: CodeHarness): unknown[] {
  return host.telemetry
    .filter(({ topic }) => topic === 'playbook.trace')
    .map(({ payload }) => payload as { type?: string; payload?: unknown })
    .filter(({ type }) => type === 'outcome.accepted')
    .map(({ payload }) => payload);
}

function rootSession(ports: PlaybookPorts): PlaybookSession {
  return {
    sessionId: '40000000-0000-4000-8000-000000000001',
    playbookId: 'code',
    rootSessionId: '40000000-0000-4000-8000-000000000001',
    depth: 0,
    roleBindings: {
      coder: { playerId: 'coder', promptIdentity: 'GPT-5.6 Sol' },
    },
    ports,
  };
}

function nestedSession(ports: PlaybookPorts): PlaybookSession {
  return {
    ...rootSession(ports),
    rootSessionId: '50000000-0000-4000-8000-000000000001',
    parentSessionId: '50000000-0000-4000-8000-000000000001',
    parentCallId: 'code-child',
    depth: 1,
  };
}

function approvedChild(
  index: number,
  evaluatedRevision: string = APPROVED.evaluatedRevision,
): PlaybookCallStart {
  return {
    state: 'settled',
    result: {
      status: 'ok',
      playbookId: 'review',
      childSessionId: `review-${index}`,
      output: { ...APPROVED, evaluatedRevision },
    },
  };
}

describe('linked CODE runtime', () => {
  it('leaves review-round counting to the nested REVIEW playbook', () => {
    expect(codeStateCountLabels).toEqual({});
    expect(codeCopyPasteGuardNames).toEqual([
      'directCommit',
      'irCommit',
      'moreTasks',
      'finalTask',
    ]);
  });

  it('advertises the schema-3 local-role manifest', async () => {
    const host = await harness();
    expect(codePlaybookRegistryEntry).toMatchObject({
      artifactSchema: 3,
      runtimeProfile: {
        kind: 'shared-factory',
        compat: { artifactSchema: 3, runtimeAbi: 1 },
      },
      requiredRoleIds: ['coder'],
      concurrentRoleSets: [],
    });
    expect(codePlaybookRegistryEntry.runtimeProfile.compat).toBe(
      createPlaybookRuntime.compat,
    );
    expect(
      codePlaybookRegistryEntry.createRuntime(
        validateCodeOptions({}),
        host.hostCapabilities,
      ),
    ).toBeDefined();
  });

  it('runs one direct commit and calls REVIEW with exact quoted context', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Tests passed.',
          resumeToken: 'coder-1',
        },
      ],
      judges: [{ guard: 'directCommit' }],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Fix the bug.\nPreserve compatibility.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    assertWorkflowTerminal('code', result);
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(
      "CODE completed: the intent's review passed with no unsettled findings.",
    );
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'complete',
      lastCodeCommit: host.commitOids[0],
      finalEvaluatedRevision: APPROVED.evaluatedRevision,
      allReviewsPassed: true,
    });
    expect(host.playerCalls).toHaveLength(1);
    expect(host.playerCalls[0]).toMatchObject({
      playerId: 'coder',
      resume: false,
    });
    // DR-065: the prompt leads with its instructions after the role line
    // (DR-090 §3); the relayed request follows the last instruction line.
    expect(afterCoderBlock(host.playerCalls[0]?.prompt)).toMatch(
      /^First determine whether the request starts a new change intent/,
    );
    expect(host.playerCalls[0]?.prompt).toContain(
      'Credit every AI that contributed to this commit: Coder GPT-5.6 Sol.\n\n' +
        '> Original request: Fix the bug.\n> Preserve compatibility.',
    );
    expect(host.playerCalls[0]?.prompt).not.toContain('`Commit: `');
    expect(host.childRequests).toHaveLength(1);
    expect(host.childRequests[0]?.playbookId).toBe('review');
    const review = decodeReviewHandoff('review', host.childRequests[0]!.text);
    expect(review.handoff).toEqual({ kind: 'review-implementation' });
    expect(review.request.endsWith(
        '\n\n> Original intent: Fix the bug.\n' +
        '> Preserve compatibility.\n' +
        `> Review scope: all requested work, including ${host.commitOids[0]} and the resulting repository state.\n` +
        '> Coder output: Tests passed.',
    )).toBe(true);
    expect(host.statuses).toContain('→ directCommit');
    expect(acceptedOutcomes(host)).toContainEqual({
      source: 'firstPhase',
      target: 'reviewIntent',
      acceptedOutcome: 'directCommit',
    });
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('done');
    expect(view.stateDescription).toBe(
      "CODE completed: the intent's review passed with no unsettled findings.",
    );
    await runtime.dispose();
  });

  it.each([
    ['missing', 'Finished successfully.'],
    ['glued', 'Finished. Commit:abc123'],
    ['fenced', '```\nCommit: abc123\n```'],
    ['quoted', '> Commit: abc123'],
    ['duplicated', 'Commit: first\nCommit: second'],
    ['misleading', 'Commit: definitely-not-the-observed-oid'],
  ])(
    'ignores %s Commit prose when effect evidence proves the commit',
    async (_label, finalText) => {
      const host = await harness({
        players: [{ status: 'ok', finalText }],
        judges: [{ guard: 'directCommit' }],
        children: [approvedChild(1)],
      });
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));

      const result = await runtime.handleBossInput({
        text: 'Fix it.',
        signal: new AbortController().signal,
      });

      expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
        status: 'complete',
        lastCodeCommit: host.commitOids[0],
        finalEvaluatedRevision: APPROVED.evaluatedRevision,
        allReviewsPassed: true,
      });
      expect(host.commitOids[0]).toMatch(/^[0-9a-f]{40}$/);
      expect(host.childRequests).toHaveLength(1);
      await runtime.dispose();
    },
  );

  it.each([
    ['resolved interim question', 'Which target should I use?\nThe target is now confirmed. This direct coding phase is implemented and tested, and its one commit is complete.'],
    ['later-stage owner prerequisites', '请补充正式发布所需的产品负责人确认。\n当前直接编码阶段已实现、验证并完成一个提交，交回绑定 REVIEW；产品验收和正式发布仍属于后续阶段。'],
  ])('adjudicates current-call completion with %s without dropping worker text', async (_label, finalText) => {
    const host = await harness({
      players: [{ status: 'ok', finalText }],
      judges: [{ guard: 'directCommit' }],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({ text: 'Implement one direct phase.', signal: new AbortController().signal });
      const prompt = host.judgePrompts[0]!;
      expect(prompt).toContain(finalText);
      expect(prompt).toContain("Classify the invoked role's current call");
      expect(prompt).toContain('a prerequisite only for a later workflow stage');
      expect(prompt).toContain('A genuinely unanswered question needed to finish the current call remains outstanding.');
      expect(prompt).toContain("The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone.");
      expect(host.playerCalls).toHaveLength(1);
      expect(host.judgePrompts).toHaveLength(1);
      expect(host.childRequests).toHaveLength(1);
      expect(host.childRequests[0]?.text).toContain(`> Review scope: all requested work, including ${host.commitOids[0]} and the resulting repository state.`);
      expect(host.childRequests[0]?.text).toContain(finalText.replace(/\n/g, '\n> '));
      expect(host.effectLedger.snapshot().boundaries[0]?.finalText).toBe(finalText);
      expect(host.effectLedger.snapshot().boundaries[0]?.physicalReceipt).toMatchObject({ classification: 'one-descendant-commit', commitOid: host.commitOids[0] });
      expect(result).toMatchObject({ outcome: 'terminal', output: { lastCodeCommit: host.commitOids[0], allReviewsPassed: true } });
    } finally {
      await runtime.dispose();
    }
  });

  it('preserves a genuine unanswered current-call question as the authored wait', async () => {
    const finalText = 'Which destination is required? I cannot finish this coding phase without that answer.';
    const host = await harness({
      players: [{ status: 'ok', finalText, repositoryEffect: 'unchanged' }],
      judges: [{ guard: 'needsBossReply' }],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({ text: 'Implement the change.', signal: new AbortController().signal });
      expect(host.judgePrompts[0]).toContain(finalText);
      expect(host.judgePrompts[0]).toContain('genuinely unanswered question');
      expect(result).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
      expect(runtime.describe?.().pendingQuestions).toMatchObject([{ question: finalText, asker: { kind: 'role', roleId: 'coder' } }]);
      expect(host.effectLedger.snapshot().boundaries[0]?.physicalReceipt).toMatchObject({ classification: 'unchanged' });
      expect(host.commitOids).toEqual([]);
      expect(host.childRequests).toEqual([]);
      expect(host.playerCalls).toHaveLength(1);
      expect(host.judgePrompts).toHaveLength(1);
    } finally {
      await runtime.dispose();
    }
  });

  it('requests ordinary-prose IR task finality in first and later Coder calls', async () => {
    const outputs = [
      'IR-009 task 1 Coder work is implemented and committed. Task 2 has unfinished Coder work and is next; independent REVIEW is pending.',
      'IR-009 task 2 Coder work is implemented and committed. No IR task has unfinished Coder work; this was its final IR task. Independent REVIEW, owner acceptance and workshop delivery are pending separately.',
    ];
    const host = await harness({
      players: outputs.map((finalText) => ({ status: 'ok' as const, finalText })),
      judges: [
        { guard: 'moreTasks', irNumber: '009', irTask: '1' },
        { guard: 'finalTask', irNumber: '009', irTask: '2' },
      ],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({ text: 'Continue IR-009 with its next unfinished task.', signal: new AbortController().signal });
      expect(host.playerCalls).toHaveLength(2);
      for (const call of host.playerCalls) {
        expect(call.prompt).toContain('After implementing an IR task, identify it and state whether any IR task still has unfinished Coder work;');
        expect(call.prompt).toContain('they imply an unfinished IR task only when the IR assigns that work to a remaining task.');
        expect(call.prompt).toContain('Report what the IR and completed work establish in ordinary prose.');
      }
      expect(host.judgePrompts).toHaveLength(2);
      outputs.forEach((output, index) => expect(host.judgePrompts[index]).toContain(output));
      expect(acceptedOutcomes(host)).toMatchObject([{ acceptedOutcome: 'moreTasks' }, { acceptedOutcome: 'finalTask' }]);
      expect(host.effectLedger.snapshot().boundaries.map(({ semanticCandidate }) => semanticCandidate)).toEqual([
        { guard: 'moreTasks', irNumber: '009', irTask: '1' },
        { guard: 'finalTask', irNumber: '009', irTask: '2' },
      ]);
      // DR-102: both tasks precede the one REVIEW, whose scope names both.
      expect(host.childRequests).toHaveLength(1);
      expect(host.childRequests[0]?.text).toContain(`> Review scope: all requested work, including ${host.commitOids[0]}, ${host.commitOids[1]} and the resulting repository state.`);
      expect(host.childRequests[0]?.text).toContain('> IR number: 009');
      expect(result).toMatchObject({ outcome: 'terminal', output: { lastCodeCommit: host.commitOids[1], allReviewsPassed: true } });
    } finally {
      await runtime.dispose();
    }
  });

  describe.each([
    { label: 'numeric IR and ordinal', irNumber: 48, irTask: 2, earlierIr: '48', retainedIr: '048', retainedTask: '2' },
    { label: 'zero IR and numeric ordinal', irNumber: 0, irTask: 2, earlierIr: '0', retainedIr: '000', retainedTask: '2' },
    { label: 'padded IR and full task name', irNumber: '048', irTask: 'Preserve the legacy CLI alias', earlierIr: '48', retainedIr: '048', retainedTask: 'Preserve the legacy CLI alias' },
    { label: 'verbatim IR and task spelling', irNumber: '00048', irTask: '  Preserve the legacy CLI alias  ', earlierIr: '48', retainedIr: '00048', retainedTask: '  Preserve the legacy CLI alias  ' },
  ])('CODE references from $label', ({ irNumber, irTask, earlierIr, retainedIr, retainedTask }) => {
    it.each([
      { source: 'firstPhase', guard: 'irCommit', target: 'irTaskPhase' },
      { source: 'firstPhase', guard: 'moreTasks', target: 'irTaskPhase' },
      { source: 'firstPhase', guard: 'finalTask', target: 'reviewIntent' },
      { source: 'irTaskPhase', guard: 'moreTasks', target: 'irTaskPhase' },
      { source: 'irTaskPhase', guard: 'finalTask', target: 'reviewIntent' },
    ])('accepts $guard in $source on the first Judge reply', async ({ source, guard, target }) => {
      const isFinal = guard === 'finalTask';
      const earlier = source === 'firstPhase' ? [] : [
        { guard: 'moreTasks', irNumber: earlierIr, irTask: 'Add the new CLI command' },
      ];
      const candidate = { guard, irNumber, ...(guard === 'irCommit' ? {} : { irTask }) };
      const remaining = isFinal ? [] : [
        { guard: 'finalTask', irNumber: retainedIr, irTask: 'Document the CLI usage' },
      ];
      const judges = [...earlier, candidate, ...remaining];
      const outputs = [
        ...earlier.map(() => 'Added the CLI command and committed it. The compatibility task is next.'),
        guard === 'irCommit' ? `Created and committed IR-${retainedIr}.` :
          `Preserved the legacy CLI alias and committed the task. ${isFinal ? 'No Coder tasks remain.' : 'The documentation task is next.'}`,
        ...remaining.map(() => 'Documented the CLI usage and committed it. No Coder tasks remain.'),
      ];
      const host = await harness({
        players: outputs.map((finalText) => ({ status: 'ok' as const, finalText })),
        judges,
        children: [{ state: 'suspended', childSessionId: 'review-references' }],
      });
      const checkpoints: Array<JsonValue | undefined> = [];
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession({
        ...host.ports,
        async recordStep(step, position) {
          if (step.result === undefined) checkpoints.push(position?.recoveryCheckpoint?.machine);
        },
      }));
      try {
        const signal = new AbortController().signal;
        const text = guard === 'irCommit' ? 'Plan and implement the CLI change.' :
          `Continue IR ${earlierIr} with its next unfinished task.`;
        const result = await runtime.handleBossInput({ text, signal });
        expect(result).toMatchObject({ outcome: 'suspended', state: { stateId: 'reviewIntent' } });
        if (result.outcome !== 'suspended') throw new Error('Expected suspended REVIEW');

        const index = earlier.length;
        expect(host.playerCalls).toHaveLength(judges.length);
        expect(host.judgePrompts).toHaveLength(judges.length);
        expect(acceptedOutcomes(host)).toHaveLength(judges.length);
        expect(acceptedOutcomes(host)[index]).toEqual({ source, target, acceptedOutcome: guard });
        const boundaries = host.effectLedger.snapshot().boundaries;
        expect(boundaries.map(({ semanticCandidate }) => semanticCandidate)).toEqual(judges);
        expect(boundaries).toMatchObject(judges.map((_, phase) => ({
          correctionBudget: { limit: 1, spent: false },
          physicalReceipt: { classification: 'one-descendant-commit', commitOid: host.commitOids[phase] },
        })));
        // A Coder checkpoint captures the accepted context before the next task overwrites it.
        const machine = isFinal ? runtime.exportSnapshot?.()?.machine : checkpoints[index + 1];
        expect(machine).toMatchObject({
          context: {
            phaseOutcome: guard,
            irNumber: retainedIr,
            ...(guard === 'irCommit' ? {} : { irTask: retainedTask }),
            codeCommit: host.commitOids[index],
          },
        });
        if (!isFinal) {
          expect(host.playerCalls[index + 1]?.prompt.split('\n')).toContain(`> IR number: ${retainedIr}`);
        }
        expect(host.childRequests).toHaveLength(1);
        expect(host.childRequests[0]?.playbookId).toBe('review');
        expect(host.childRequests[0]?.text.split('\n')).toContain(`> IR number: ${retainedIr}`);
        expect(host.childRequests[0]?.text).toContain(
          `> Review scope: all requested work, including ${host.commitOids.join(', ')} and the resulting repository state.`,
        );

        const evaluatedRevision = host.commitOids.at(-1)!;
        const completed = await runtime.resumePlaybookCall({
          callId: result.pendingCall.callId,
          signal,
          result: {
            status: 'ok', playbookId: 'review', childSessionId: 'review-references',
            output: { ...APPROVED, evaluatedRevision },
          },
        });
        expect(completed).toMatchObject({
          outcome: 'terminal',
          output: { status: 'complete', lastCodeCommit: evaluatedRevision, finalEvaluatedRevision: evaluatedRevision, allReviewsPassed: true },
        });
      } finally {
        await runtime.dispose();
      }
    });
  });

  it.each([
    { label: 'negative IR', candidate: { guard: 'irCommit', irNumber: -1 } },
    { label: 'unsafe IR', candidate: { guard: 'irCommit', irNumber: Number.MAX_SAFE_INTEGER + 1 } },
    { label: 'fractional IR', candidate: { guard: 'moreTasks', irNumber: 48.5, irTask: 2 } },
    { label: 'zero ordinal', candidate: { guard: 'moreTasks', irNumber: 48, irTask: 0 } },
    { label: 'fractional ordinal', candidate: { guard: 'finalTask', irNumber: 48, irTask: 1.5 } },
    { label: 'unsafe ordinal', candidate: { guard: 'finalTask', irNumber: 48, irTask: Number.MAX_SAFE_INTEGER + 1 } },
  ])('rejects invalid CODE references for $label', async ({ candidate }) => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Completed the coding phase and committed it.' }],
      judges: [candidate],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({ text: 'Implement the CLI change.', signal: new AbortController().signal });
      expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
      expect(host.playerCalls).toHaveLength(1);
      expect(host.judgePrompts).toHaveLength(1);
      expect(host.childRequests).toEqual([]);
      expect(acceptedOutcomes(host)).toEqual([]);
      expect(host.effectLedger.snapshot().boundaries[0]).toMatchObject({
        semanticCandidate: candidate,
        correctionBudget: { limit: 1, spent: false },
        physicalReceipt: { classification: 'one-descendant-commit', commitOid: host.commitOids[0] },
      });
    } finally {
      await runtime.dispose();
    }
  });

  it.each([
    ['contradictory completion no outcome can fit', { reading: 'none-can-fit', account: 'A commit is reported, but current-phase completion remains contradictory.' }, 'no declared outcome can fit'],
  ])('parks %s open despite current-call guidance', async (_label, candidate, reason) => {
    const finalText = 'I committed the candidate, but still need Boss to decide the required behavior before this current coding phase can be complete.';
    const host = await harness({ players: [{ status: 'ok', finalText }], judges: [candidate] });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({ text: 'Implement the change.', signal: new AbortController().signal });
      expect(host.judgePrompts[0]).toContain(finalText);
      expect(host.judgePrompts[0]).toContain('A commit statement alone does not establish semantic completion');
      expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
      expect(runtime.describe?.().lastError?.message).toContain(reason);
      // call-continuation-14: the call parks open over its commit, which
      // passed its check: its continuation, no reconciliation.
      expect(runtime.describe?.().actions.map(({ id }) => id)).toEqual(['retry:START_CODE']);
      expect(runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
      expect(host.effectLedger.snapshot().logicalOperations[0]?.logicalReceipt).toBeUndefined();
      expect(host.effectLedger.snapshot().boundaries[0]).toMatchObject({ finalText, semanticCandidate: candidate, correctionBudget: { spent: false }, physicalReceipt: { classification: 'one-descendant-commit', commitOid: host.commitOids[0] } });
      expect(host.playerCalls).toHaveLength(1);
      expect(host.judgePrompts).toHaveLength(1);
      expect(host.childRequests).toEqual([]);
      expect(acceptedOutcomes(host)).toEqual([]);
    } finally {
      await runtime.dispose();
    }
  });

  it.each(['omitted', 'failed', 'local-only'] as const)(
    'holds the final IR task open on a qualifying commit when a required pass is %s',
    async (evidence) => {
      const command = 'git grep -q ready -- base.txt';
      const host = await harness();
      const { repo } = host;
      await writeFile(join(repo, 'IR-009.md'), `# IR-009\n\n1. [ ] Mark base ready.\n\n## Verification\n\nRun \`${command}\`.\n`);
      await git(repo, 'add', 'IR-009.md');
      await git(repo, 'commit', '-qm', 'Plan IR-009');
      if (evidence === 'local-only') await writeFile(join(repo, 'base.txt'), 'ready\n');

      const account = {
        omitted: 'The required check was omitted.',
        failed: 'The required check failed.',
        'local-only': 'The pass depended on an uncommitted change.',
      }[evidence];
      host.players.push(async () => {
        if (evidence !== 'omitted') {
          const run = git(repo, 'grep', '-q', 'ready', '--', 'base.txt');
          if (evidence === 'failed') await expect(run).rejects.toMatchObject({ code: 1 });
          else await run;
        }
        await git(repo, 'commit', '--allow-empty', '-qm', `Implement IR-009\n\n${account}`);
        return { status: 'ok', finalText: `IR-009 final task: ${command}. ${account}` };
      });
      host.judges.push({ reading: 'not-yet', account });
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));
      try {
        const result = await runtime.handleBossInput({ text: 'Complete the final task of IR-009.md.', signal: new AbortController().signal });
        const head = await git(repo, 'rev-parse', 'HEAD');
        expect(await git(repo, 'show', 'HEAD:base.txt')).toBe('base');
        expect(host.judgePrompts[0]).toContain('Every required check has a recorded passing result on inputs matching the commit');
        expect(host.judgePrompts[0]).toContain(account);
        expect(result).toMatchObject({ outcome: 'failed' });
        expect(runtime.describe?.().lastError?.message).toContain(account);
        expect(host.effectLedger.snapshot().boundaries[0]?.physicalReceipt).toMatchObject({ classification: 'one-descendant-commit', commitOid: head });
        expect(host.effectLedger.snapshot().logicalOperations[0]?.logicalReceipt).toBeUndefined();
        expect(acceptedOutcomes(host)).toEqual([]);
        expect(host.childRequests).toEqual([]);
      } finally {
        await runtime.dispose();
      }
    },
  );

  // call-continuation-6 / -21: a question only Boss can answer is asked
  // whatever the call has already committed; the call waits open on it.
  it('asks Boss a question after the call\'s own commit and keeps its baseline', async () => {
    const finalText = 'I committed the candidate, but still need Boss to decide the required behavior before this current coding phase can be complete.';
    const host = await harness({ players: [{ status: 'ok', finalText }], judges: [{ guard: 'needsBossReply' }] });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({ text: 'Implement the change.', signal: new AbortController().signal });
      expect(host.judgePrompts[0]).toContain('A commit statement alone does not establish semantic completion');
      expect(result).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
      const ledger = host.effectLedger.snapshot();
      expect(ledger.boundaries[0]).toMatchObject({ finalText, semanticCandidate: { guard: 'needsBossReply' }, check: 'passed', physicalReceipt: { classification: 'one-descendant-commit', commitOid: host.commitOids[0] } });
      expect(ledger.logicalOperations[0]).toMatchObject({ boundaryIds: [ledger.boundaries[0]!.boundaryId], pendingQuestion: { question: finalText }, checkpoint: ledger.boundaries[0]!.after });
      expect(runtime.unresolvedEffectEnvelopes?.() ?? []).toEqual([]);
      expect(host.playerCalls).toHaveLength(1);
      expect(host.childRequests).toEqual([]);
      expect(acceptedOutcomes(host)).toMatchObject([{ acceptedOutcome: 'needsBossReply' }]);
    } finally {
      await runtime.dispose();
    }
  });

  it('asks for a later IR task\'s required owner answer after its partial commit', async () => {
    const finalText = 'Task 7 remains incomplete because its required owner decision has not arrived. I committed the available incident materials, but still need Boss to decide whether to reject this incomplete candidate.';
    const host = await harness({
      players: [
        { status: 'ok', finalText: 'Created IR-009.' },
        { status: 'ok', finalText },
      ],
      judges: [{ guard: 'irCommit', irNumber: '009' }, { guard: 'needsBossReply' }],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({ text: 'Implement the incident workflow.', signal: new AbortController().signal });
      expect(host.playerCalls[1]?.prompt).toContain('do not create a partial or blocker-only commit to meet the one-commit requirement.');
      expect(host.judgePrompts[1]).toContain(finalText);
      // call-continuation-6: the question waits open on Boss, whatever the
      // call already committed.
      expect(result).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
      expect(host.effectLedger.snapshot().boundaries[1]).toMatchObject({
        sourceStateId: 'irTaskPhase', finalText,
        semanticCandidate: { guard: 'needsBossReply' },
        correctionBudget: { spent: false },
        check: 'passed',
        physicalReceipt: { classification: 'one-descendant-commit', commitOid: host.commitOids[1] },
      });
      expect(host.playerCalls).toHaveLength(2);
      expect(host.judgePrompts).toHaveLength(2);
      // DR-102: no review ran between the new-IR phase and its first task.
      expect(host.childRequests).toHaveLength(0);
      expect(acceptedOutcomes(host)).toMatchObject([{ acceptedOutcome: 'irCommit' }, { acceptedOutcome: 'needsBossReply' }]);
      expect(host.commitOids).toHaveLength(2);
    } finally {
      await runtime.dispose();
    }
  });

  // playbook-33 (verifying playbook-32): a required current-task question
  // asked after a partial commit waits with its call open and its baseline
  // kept, reaching no later phase or REVIEW until the answer's continuation
  // finishes the phase, which the cumulative receipt from that baseline proves.
  it('finishes a later IR task after its partial commit only through the answer\'s continuation, proven by the cumulative receipt from the kept baseline', async () => {
    const question = 'Task 2 needs Boss to decide the retention period before it can be complete. I committed the schema so far.';
    const host = await harness({
      players: [
        { status: 'ok', finalText: 'Created IR-009 and implemented task 1; task 2 is next.', resumeToken: 'coder-1' },
        { status: 'ok', finalText: question, resumeToken: 'coder-2' },
        { status: 'ok', finalText: 'Task 2 is complete with the 30-day retention; it was the final IR task.', resumeToken: 'coder-3' },
      ],
      judges: [
        { guard: 'moreTasks', irNumber: '009', irTask: '1' },
        { guard: 'needsBossReply' },
        { type: 'BOSS_REPLY' },
        { guard: 'finalTask', irNumber: '009', irTask: '2' },
      ],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const waiting = await runtime.handleBossInput({ text: 'Implement IR-009.', signal: new AbortController().signal });
      expect(waiting).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
      const [, partial] = host.effectLedger.snapshot().boundaries;
      expect(partial).toMatchObject({
        sourceStateId: 'irTaskPhase',
        check: 'passed',
        physicalReceipt: { classification: 'one-descendant-commit', commitOid: host.commitOids[1] },
      });
      // The call waits open, its baseline kept from before the partial commit.
      const open = host.effectLedger.snapshot().logicalOperations;
      expect(open).toHaveLength(1);
      expect(open[0]).toMatchObject({
        boundaryIds: [partial!.boundaryId],
        originalBaseline: { head: host.commitOids[0] },
        checkpoint: partial!.after,
        pendingQuestion: { question },
      });
      expect(open[0]!.logicalReceipt).toBeUndefined();
      expect(host.childRequests).toEqual([]);
      expect(acceptedOutcomes(host).map(({ acceptedOutcome }) => acceptedOutcome)).toEqual(['moreTasks', 'needsBossReply']);

      const finished = await runtime.handleBossInput({ text: 'Keep it for 30 days.', signal: new AbortController().signal });
      expect(finished.outcome).toBe('terminal');
      // The continuation is the same call's next exchange on its session.
      expect(host.playerCalls).toHaveLength(3);
      expect(host.playerCalls[2]?.resume).toBe('coder-2');
      expect(host.playerCalls[2]?.prompt).toContain('Boss ⟶\nKeep it for 30 days.');
      const ledger = host.effectLedger.snapshot();
      const continuation = ledger.boundaries[2]!;
      expect(ledger.logicalOperations).toHaveLength(1);
      expect(ledger.logicalOperations[0]).toMatchObject({
        operationId: open[0]!.operationId,
        boundaryIds: [partial!.boundaryId, continuation.boundaryId],
        originalBaseline: open[0]!.originalBaseline,
        logicalReceipt: {
          baseline: { head: host.commitOids[0] },
          after: { head: host.commitOids[2] },
          commitOid: host.commitOids[2],
          commits: [host.commitOids[1], host.commitOids[2]],
        },
      });
      // Only then the phase ends and the one REVIEW runs, naming each phase's
      // commit, the second phase's taken from its cumulative receipt (DR-088 §1).
      expect(acceptedOutcomes(host).map(({ acceptedOutcome }) => acceptedOutcome)).toEqual(['moreTasks', 'needsBossReply', 'finalTask']);
      expect(host.childRequests).toHaveLength(1);
      expect(host.childRequests[0]?.text).toContain(`including ${host.commitOids[0]}, ${host.commitOids[2]} and the resulting repository state.`);
      expect(finished).toMatchObject({ output: { lastCodeCommit: host.commitOids[2] } });
    } finally {
      await runtime.dispose();
    }
  });

  it('rejects a semantic attempt to supply effect-owned latestCommit', async () => {
    const forged = { guard: 'directCommit', latestCommit: 'f'.repeat(40) };
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Finished.' }],
      judges: [forged, forged],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Fix it.',
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
    });
    // call-continuation-6 / -14: an unreadable reply stops the call, which
    // passed its check, so it parks open with its continuation.
    expect(runtime.describe?.().actions.map(({ id }) => id)).toEqual([
      'retry:START_CODE',
    ]);
    expect(runtime.describe?.().lastError?.cause?.code).toBe('judge-failed');
    expect(host.judgePrompts).toHaveLength(2);
    expect(host.childRequests).toEqual([]);
    expect(host.statuses).not.toContain('→ directCommit');
    await runtime.dispose();
  });

  // DR-040 §4 / PBRT-77: an `unchanged` receipt excludes any effect, so a
  // claimed commit over it is an ordinary failure with the ordinary retry —
  // never a parked reconciliation, whose reconcile would be a no-op and
  // whose abandonment would have no effect evidence to record.
  it('fails a directCommit candidate over unchanged repository evidence into the ordinary retryable failure', async () => {
    const host = await harness({
      players: [
        { status: 'ok', finalText: 'Finished.', repositoryEffect: 'unchanged' },
        { status: 'ok', finalText: 'Finished, really.', repositoryEffect: 'unchanged' },
      ],
      judges: [{ guard: 'directCommit' }, { guard: 'directCommit' }],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Fix it.',
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
    });
    // call-continuation-6: the first contradiction is stated to the player
    // once under the Captain's mark; the second stops the call under its
    // own cause.
    expect(host.playerCalls).toHaveLength(2);
    expect(host.playerCalls[1]?.prompt).toContain(
      'Captain ⟶\nThe repository does not bear out your reply: the step should have left one new commit and the repository shows no change.\nGo on with the step and reply with its result.',
    );
    expect(runtime.describe?.().lastError?.cause).toMatchObject({
      code: 'commit-missing',
    });
    // The complete `unchanged` receipt passes the PBRT-71 replay fence, so
    // the root interrupt's jump back to the first phase is offered with the
    // retry; both restart the same work.
    expect(runtime.describe?.().actions.map(({ id }) => id)).toEqual([
      'retry:START_CODE',
      'jump:firstPhase',
    ]);
    expect(runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
    expect(host.childRequests).toEqual([]);
    expect(host.effectLedger.snapshot().boundaries.map(({ physicalReceipt }) => physicalReceipt?.classification))
      .toEqual(['unchanged', 'unchanged']);
    expect(host.statuses).not.toContain('→ directCommit');
    await runtime.dispose();
  });

  // DR-088 §1: a phase that made two commits takes the last as its commit
  // and is reviewed from there; the receipt lists both.
  it('accepts a directCommit candidate over two new commits', async () => {
    const host = await harness({
      players: [
        { status: 'ok', finalText: 'Finished.', repositoryEffect: 'multiple' },
      ],
      judges: [{ guard: 'directCommit' }],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({
        text: 'Fix it.',
        signal: new AbortController().signal,
      });
      expect(host.commitOids).toHaveLength(2);
      expect(host.effectLedger.snapshot().boundaries[0]?.physicalReceipt)
        .toMatchObject({
          classification: 'one-descendant-commit',
          commitOid: host.commitOids[1],
          commits: host.commitOids,
        });
      expect(host.childRequests[0]?.text).toContain(
        `> Review scope: all requested work, including ${host.commitOids[1]} and the resulting repository state.`,
      );
      expect(host.statuses).toContain('→ directCommit');
      expect(result).toMatchObject({
        outcome: 'terminal',
        output: { lastCodeCommit: host.commitOids[1], allReviewsPassed: true },
      });
    } finally {
      await runtime.dispose();
    }
  });

  // DR-088 §2: CODE's Coder declares no unchanged outcome, so a phase whose
  // work already stands at HEAD takes that commit when the Coder names it.
  it('accepts a directCommit candidate naming the commit already at HEAD', async () => {
    const host = await harness({ children: [approvedChild(1)] });
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    host.players.push({
      status: 'ok',
      finalText: `The fix was already committed as ${head.slice(0, 8)}; nothing more to change.`,
      repositoryEffect: 'unchanged',
    });
    host.judges.push({ guard: 'directCommit' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({
        text: 'Fix it.',
        signal: new AbortController().signal,
      });
      expect(host.commitOids).toEqual([]);
      expect(host.effectLedger.snapshot().boundaries[0]?.physicalReceipt)
        .toMatchObject({ classification: 'unchanged' });
      expect(host.childRequests[0]?.text).toContain(
        `> Review scope: all requested work, including ${head} and the resulting repository state.`,
      );
      expect(result).toMatchObject({
        outcome: 'terminal',
        output: { lastCodeCommit: head, allReviewsPassed: true },
      });
    } finally {
      await runtime.dispose();
    }
  });

  // call-continuation-6: where the exchange passed its repository check the
  // call keeps its baseline and the contradiction is stated once; a second
  // contradiction stops it. A rewritten history fails the check and starts
  // no further exchange.
  it.each([
    ['worktree', 'worktree-only-change', true],
    ['rewritten', 'rewritten-or-non-descendant', false],
    ['residual', 'observation-ambiguous', true],
  ] as const)(
    'parks a directCommit candidate for %s repository evidence',
    async (repositoryEffect, classification, followedUp) => {
      const host = await harness({
        players: [
          { status: 'ok', finalText: 'Finished.', repositoryEffect },
          ...(followedUp
            ? [{ status: 'ok' as const, finalText: 'Finished.', repositoryEffect: 'unchanged' as const }]
            : []),
        ],
        judges: [
          { guard: 'directCommit' },
          ...(followedUp ? [{ guard: 'directCommit' }] : []),
        ],
      });
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));

      const result = await runtime.handleBossInput({
        text: 'Fix it.',
        signal: new AbortController().signal,
      });

      expect(result).toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      // call-continuation-14: a call stopped after its check passed parks
      // open and advertises its continuation; a held call is reconciled.
      expect(runtime.describe?.().actions.map(({ id }) => id)).toEqual(
        followedUp
          ? ['retry:START_CODE']
          : ['reconcile:unresolved-effect', 'abandon:unresolved-effect'],
      );
      expect(host.childRequests).toEqual([]);
      expect(host.effectLedger.snapshot().boundaries[0]?.physicalReceipt)
        .toMatchObject({ classification });
      expect(host.playerCalls).toHaveLength(followedUp ? 2 : 1);
      if (followedUp) {
        expect(host.playerCalls[1]?.prompt).toContain('The repository does not bear out your reply');
        expect(host.effectLedger.snapshot().logicalOperations[0]?.boundaryIds).toHaveLength(2);
      }
      expect(host.statuses).not.toContain('→ directCommit');
      await runtime.dispose();
    },
  );

  it('keeps one Coder conversation through an IR-task Boss question', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Created IR-040.',
          resumeToken: 'coder-1',
        },
        {
          status: 'ok',
          finalText: 'Which compatibility boundary should I use?',
          resumeToken: 'coder-question',
          repositoryEffect: 'worktree',
        },
        {
          status: 'ok',
          finalText: 'Completed task 1.',
          resumeToken: 'coder-2',
          repositoryEffect: 'commit-all',
        },
        {
          status: 'ok',
          finalText: 'Completed task 2.',
          resumeToken: 'coder-3',
        },
      ],
      judges: [
        {
          guard: 'irCommit',
          irNumber: '040',
        },
        {
          guard: 'needsBossReply',
        },
        { type: 'BOSS_REPLY' },
        {
          guard: 'moreTasks',
          irNumber: '040',
          irTask: 'Implement task 1.',
        },
        {
          guard: 'finalTask',
          irNumber: '040',
          irTask: 'Implement task 2.',
        },
      ],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const parked = await runtime.handleBossInput({
      text: 'Implement the large change.',
      signal: new AbortController().signal,
    });
    expect(parked.outcome).toBe('quiescent');
    expect(host.playerCalls[1]?.prompt).toContain('If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.');
    expect(host.playerCalls[1]?.prompt).toContain('Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.');
    expect(host.playerCalls[1]?.prompt).toContain('After the answer allows completion, make exactly one phase-owned commit.');
    expect(host.commitOids).toHaveLength(1);
    // DR-102: the new-IR phase continues to the task with no review between.
    expect(host.childRequests).toHaveLength(0);
    expect(host.effectLedger.snapshot().logicalOperations[0]).toMatchObject({
      pendingQuestion: {
        question: 'Which compatibility boundary should I use?',
      },
    });

    const result = await runtime.handleBossInput({
      text: 'Preserve the narrow compatibility boundary.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    assertWorkflowTerminal('code', result);
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(
      "CODE completed: the intent's review passed with no unsettled findings.",
    );
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'complete',
      lastCodeCommit: host.commitOids[2],
      finalEvaluatedRevision: APPROVED.evaluatedRevision,
      allReviewsPassed: true,
    });
    expect(host.playerCalls.map(({ resume }) => resume)).toEqual([
      false,
      'coder-1',
      'coder-question',
      'coder-2',
    ]);
    expect(afterCoderBlock(host.playerCalls[1]?.prompt)).toMatch(
      /^Read the identified IR[\s\S]*Coder GPT-5\.6 Sol\.\n\n> Original request: Implement the large change\.\n> IR number: 040/,
    );
    expect(host.playerCalls[2]?.prompt).not.toContain('Which compatibility boundary should I use?');
    expect(host.playerCalls[2]?.prompt).toContain(
      CODER_BLOCK + 'Boss ⟶\nPreserve the narrow compatibility boundary.\n\n',
    );
    for (const prompt of [
      host.playerCalls[2]?.prompt,
      host.playerCalls[2]?.freshPrompt,
    ]) {
      expect(prompt).toContain('> Original request: Implement the large change.');
      expect(prompt).toContain('> IR number: 040');
    }
    // DR-090 §1: the later task's call hears the run's Boss exchange.
    expect(afterCoderBlock(host.playerCalls[3]?.prompt)).toMatch(
      /^\? ⟶\nWhich compatibility boundary should I use\?\n\nBoss ⟶\nPreserve the narrow compatibility boundary\.\n\nRead the identified IR[\s\S]*Coder GPT-5\.6 Sol\.\n\n> Original request: Implement the large change\.\n> IR number: 040/,
    );
    // DR-102: one REVIEW after the final task names every phase commit oldest
    // first and relays the IR number; the reentered IR-task leaf ran the
    // second task as its own governed player call before it.
    expect(host.childRequests).toHaveLength(1);
    const review = decodeReviewHandoff('review', host.childRequests[0]!.text);
    expect(review.handoff).toEqual({ kind: 'review-implementation' });
    expect(review.request.endsWith(
      '\n\n> Original intent: Implement the large change.\n' +
        `> Review scope: all requested work, including ${host.commitOids.join(', ')} and the resulting repository state.\n` +
        '> Coder output: Completed task 2.\n' +
        '\n' +
        '> IR number: 040',
    )).toBe(true);
    expect(host.commitOids).toHaveLength(3);
    for (const call of host.playerCalls) {
      expect(call.prompt).not.toContain('Previous phase review');
    }
    expect(host.playerCalls[3]?.prompt).toContain(
      'The earlier phases of this intent await the one REVIEW that follows its final task; do not ask Boss to review or approve them.',
    );
    expect(acceptedOutcomes(host)).toEqual([
      {
        source: 'firstPhase',
        target: 'irTaskPhase',
        acceptedOutcome: 'irCommit',
      },
      {
        source: 'irTaskPhase',
        target: 'awaitBossReply',
        acceptedOutcome: 'needsBossReply',
      },
      {
        source: 'irTaskPhase',
        target: 'irTaskPhase',
        acceptedOutcome: 'moreTasks',
      },
      {
        source: 'irTaskPhase',
        target: 'reviewIntent',
        acceptedOutcome: 'finalTask',
      },
    ]);
    const view = runtime.describe!();
    expect(view.context).toMatchObject({ codeCommit: host.commitOids[2] });
    expect(view.context).not.toHaveProperty('codeCommits');
    await runtime.dispose();
  });

  it('suspends on REVIEW and validates its exact approval on resume', async () => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Committed.' }],
      judges: [{ guard: 'directCommit' }],
      children: [
        { state: 'suspended', childSessionId: 'review-suspended' },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const suspended = await runtime.handleBossInput({
      text: 'Fix it.',
      signal: new AbortController().signal,
    });
    expect(suspended.outcome).toBe('suspended');
    if (suspended.outcome !== 'suspended') throw new Error('expected suspension');

    const resumed = await runtime.resumePlaybookCall({
      callId: suspended.pendingCall.callId,
      signal: new AbortController().signal,
      result: {
        status: 'ok',
        playbookId: 'review',
        childSessionId: 'review-suspended',
        output: APPROVED,
      },
    });
    expect(resumed.outcome).toBe('terminal');
    assertWorkflowTerminal('code', resumed);
    await runtime.dispose();
  });

  it.each([
    ['clean approval', APPROVED, 'done'],
    ['an implementation follow-up', IMPLEMENTATION_FOLLOW_UP, 'reviewFailed'],
  ] as const)('restores a historical plain REVIEW and settles %s without replay', async (_label, output, stateId) => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Committed.' }],
      judges: [{ guard: 'directCommit' }],
      children: [{ state: 'suspended', childSessionId: 'review-historical' }],
    });
    const runtime = linkedRuntime(host);
    const restored = linkedRuntime(host);
    const session = rootSession(host.ports);
    const signal = new AbortController().signal;
    try {
      await runtime.init(session);
      const result = await runtime.handleBossInput({ text: 'Fix it.', signal });
      expect(result).toMatchObject({ outcome: 'suspended', state: { stateId: 'reviewIntent' } });
      const snapshot = runtime.exportSnapshot?.();
      if (snapshot?.suspendedCall === undefined) throw new Error('Expected a suspended CODE snapshot');
      await runtime.dispose();

      const historical = JSON.parse(JSON.stringify(snapshot)) as PlaybookRuntimeSnapshot;
      const savedCall = historical.suspendedCall!;
      const { request, handoff } = decodeReviewHandoff('review', savedCall.text);
      expect(handoff).toEqual({ kind: 'review-implementation' });
      const historicalRequest = request.slice(request.indexOf('> Original intent:'));
      const machine = historical.machine as unknown as {
        context: { reviewDeclared?: true; firstImplementationCommit?: string };
        children: Record<string, { snapshot: { input?: { text?: string } } }>;
      };
      const invocation = Object.values(machine.children).find(({ snapshot }) => snapshot.input?.text === savedCall.text);
      if (invocation?.snapshot.input === undefined) throw new Error('Expected the persisted REVIEW invocation');
      delete machine.context.reviewDeclared;
      delete machine.context.firstImplementationCommit;
      invocation.snapshot.input.text = historicalRequest;
      historical.suspendedCall = { ...savedCall, text: historicalRequest };

      if (restored.restore === undefined) throw new Error('Expected CODE snapshot restore');
      await restored.restore(session, historical);
      expect(restored.exportSnapshot?.()?.suspendedCall).toEqual(historical.suspendedCall);
      const resumed = await restored.resumePlaybookCall({
        callId: savedCall.callId,
        signal,
        result: { status: 'ok', playbookId: 'review', childSessionId: 'review-historical', output },
      });
      assertWorkflowTerminal('code', resumed);
      expect(resumed).toMatchObject({
        outcome: 'terminal',
        terminal: { stateId, kind: stateId === 'done' ? 'success' : 'failure' },
        output: { lastCodeCommit: host.commitOids[0] },
      });
      expect(host.playerCalls).toHaveLength(1);
      expect(host.childRequests).toHaveLength(1);
    } finally {
      await restored.dispose();
      await runtime.dispose();
    }
  });

  it('reports valid REVIEW abort/error results with the last CODE evidence', async () => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Committed.' }],
      judges: [{ guard: 'directCommit' }],
      children: [
        {
          state: 'settled',
          result: {
            status: 'error',
            playbookId: 'review',
            childSessionId: 'review-error',
            error: { name: 'ReviewError', message: 'Reviewer unavailable.' },
          },
        },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const result = await runtime.handleBossInput({
      text: 'Fix it.',
      signal: new AbortController().signal,
    });
    expect(result.outcome).toBe('terminal');
    assertWorkflowTerminal('code', result);
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(
      "CODE stopped because review did not pass the intent's commits and reports the failure with its last code-owned commit.",
    );
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'review-failed',
      lastCodeCommit: host.commitOids[0],
      error: { name: 'ReviewError', message: 'Reviewer unavailable.' },
    });
    expect(host.playerCalls).toHaveLength(1);
    // A host with no access to the run output quotes this published meaning to
    // report the outcome, so it must not read as an approval.
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('reviewFailed');
    expect(view.stateDescription).toBe(
      "CODE stopped because review did not pass the intent's commits and reports the failure with its last code-owned commit.",
    );
    await runtime.dispose();
  });

  it('parks a raw nested-call rejection with the committed phase visible', async () => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Committed.' }],
      judges: [{ guard: 'directCommit' }],
      children: [new Error('nested REVIEW bridge failed')],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    await expect(
      runtime.handleBossInput({
        text: 'Fix it.',
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('nested REVIEW bridge failed');
    expect(host.playerCalls).toHaveLength(1);
    expect(host.childRequests).toHaveLength(1);
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('failed');
    expect(view.lastError).toMatchObject({
      name: 'Error',
      message: 'nested REVIEW bridge failed',
    });
    expect(view.context).toEqual({
      phaseOutcome: 'directCommit',
      codeCommit: host.commitOids[0],
    });
    await runtime.dispose();
  });

  it('starts the first task after the new-IR commit without a review between', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Created IR-041.',
          resumeToken: 'coder-ir',
        },
        {
          status: 'ok',
          finalText: 'Completed the only task.',
          resumeToken: 'coder-task-1',
        },
      ],
      judges: [
        {
          guard: 'irCommit',
          irNumber: '041',
        },
        {
          guard: 'finalTask',
          irNumber: '041',
          irTask: 'Implement task 1.',
        },
      ],
      children: [
        {
          state: 'settled',
          result: {
            status: 'error',
            playbookId: 'review',
            childSessionId: 'review-ir-error',
            error: { name: 'ReviewError', message: 'IR review failed.' },
          },
        },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Implement a large change.',
      signal: new AbortController().signal,
    });

    // DR-102: the one REVIEW follows the final task; its failure reports the
    // last code-owned commit, and the new-IR commit was never reviewed alone.
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'review-failed',
      lastCodeCommit: host.commitOids[1],
      error: { name: 'ReviewError', message: 'IR review failed.' },
    });
    expect(host.playerCalls).toHaveLength(2);
    expect(host.childRequests).toHaveLength(1);
    expect(host.childRequests[0]?.text).toContain(
      `including ${host.commitOids[0]}, ${host.commitOids[1]} and the resulting repository state.`,
    );
    expect(host.childRequests[0]?.text).toContain('> IR number: 041');
    await runtime.dispose();
  });

  it('reports every task commit and starts nothing after the one REVIEW fails', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Completed task 1.',
          resumeToken: 'coder-task-1',
        },
        {
          status: 'ok',
          finalText: 'Completed task 2.',
          resumeToken: 'coder-task-2',
        },
      ],
      judges: [
        {
          guard: 'moreTasks',
          irNumber: '041',
          irTask: 'Implement task 1.',
        },
        {
          guard: 'finalTask',
          irNumber: '041',
          irTask: 'Implement task 2.',
        },
      ],
      children: [
        {
          state: 'settled',
          result: {
            status: 'error',
            playbookId: 'review',
            childSessionId: 'review-task-error',
            error: { name: 'ReviewError', message: 'Task review failed.' },
          },
        },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Continue IR-041.',
      signal: new AbortController().signal,
    });

    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'review-failed',
      lastCodeCommit: host.commitOids[1],
      error: { name: 'ReviewError', message: 'Task review failed.' },
    });
    expect(host.playerCalls).toHaveLength(2);
    expect(host.childRequests).toHaveLength(1);
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('reviewFailed');
    expect(view.context).toMatchObject({ codeCommit: host.commitOids[1] });
    await runtime.dispose();
  });

  it.each(
    [false, true].flatMap((declaredTerminal) =>
      childAcceptanceCases.map((row) => ({ ...row, declaredTerminal })),
    ),
  )(
    'checks caller-owned $label after bridge delivery (terminal declared: $declaredTerminal)',
    async ({ declaredTerminal, output, stateId }) => {
      const child: PlaybookCallStart = {
        state: 'settled',
        result: {
          status: 'ok',
          playbookId: 'review',
          childSessionId: 'review-evidence',
          ...(declaredTerminal
            ? {
                terminal: {
                  stateId: output && typeof output === 'object' && 'status' in output ? 'passedWithFindings' : 'done',
                  kind: 'success' as const,
                },
              }
            : {}),
          output,
        },
      };
      const originalChild = JSON.stringify(child);
      const host = await harness({
        players: [{ status: 'ok', finalText: 'Committed.' }],
        judges: [{ guard: 'directCommit' }],
        children: [child],
      });
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));
      const result = await runtime.handleBossInput({
        text: 'Fix it.',
        signal: new AbortController().signal,
      });
      expect(result.outcome).toBe('terminal');
      assertWorkflowTerminal('code', result);
      if (result.outcome !== 'terminal')
        throw new Error('Expected CODE terminal result');
      expect(result.terminal).toMatchObject({
        stateId,
        kind: stateId === 'reviewFailed' ? 'failure' : 'success',
      });
      if (stateId === 'done') {
        expect(result.output).toEqual({
          status: 'complete',
          lastCodeCommit: host.commitOids[0],
          finalEvaluatedRevision: APPROVED.evaluatedRevision,
          allReviewsPassed: true,
        });
      } else if (stateId === 'passedWithFindings') {
        expect(result.output).toEqual({
          status: 'ready-with-findings',
          lastCodeCommit: host.commitOids[0],
          finalEvaluatedRevision: IMPLEMENTATION_FOLLOW_UP.evaluatedRevision,
          sourceReviewId: IMPLEMENTATION_FOLLOW_UP.sourceReviewId,
          reviewerOutput: IMPLEMENTATION_FOLLOW_UP.reviewerOutput,
        });
      } else {
        expect(result.output).toMatchObject({
          status: 'review-failed',
          lastCodeCommit: host.commitOids[0],
          error: { name: 'ReviewNotPassed' },
        });
      }
      expect(host.playerCalls).toHaveLength(1);
      expect(host.childRequests).toHaveLength(1);
      expect(host.childRequests[0]?.text).toContain(
        `> Review scope: all requested work, including ${host.commitOids[0]} and the resulting repository state.`,
      );
      expect(JSON.stringify(child)).toBe(originalChild);
      await runtime.dispose();
    },
  );

  it.each([
    { phase: 'direct one-commit implementation', guard: 'directCommit', request: 'Implement this change in one commit.' },
    { phase: 'nonfinal task of an existing IR', guard: 'moreTasks', request: 'Continue IR-009.md with its next unfinished task.' },
    { phase: 'final task of an existing IR', guard: 'finalTask', request: 'Complete the final task of IR-009.md.' },
  ])('stops $phase when the commit omits an inherited design finding', async ({ guard, request }) => {
    const host = await harness();
    const { repo } = host;
    const verification = 'git grep -q ready -- base.txt';
    const ir = [
      '# IR-009',
      '',
      '1. [x] Commit the design.',
      '2. [ ] Implement the change and settle its inherited findings.',
      ...(guard === 'moreTasks' ? ['3. [ ] Add integration examples.'] : []),
      '',
      '## Verification',
      '',
      `Run \`${verification}\`.`,
    ].join('\n');
    if (guard !== 'directCommit') {
      await writeFile(join(repo, 'IR-009.md'), ir);
      await git(repo, 'add', 'IR-009.md');
      await git(repo, 'commit', '-qm', 'Plan IR-009');
    }
    const report = {
      sourceReviewId: DESIGN_REPORT.sourceReviewId,
      evaluatedRevision: await git(repo, 'rev-parse', 'HEAD'),
      reviewerOutput: 'C-1: Mark base.txt ready and verify the marker.\nC-2: Record the build procedure in instructions.txt.',
    };
    const finalText = `C-1: base.txt is ready. ${verification} passed. I committed the change.`;
    const reading = { reading: 'not-yet', account: 'The implementation commit accounts for C-1 but omits C-2.' };
    host.players.push(async () => {
      await writeFile(join(repo, 'base.txt'), 'ready\n');
      if (guard !== 'directCommit') await writeFile(join(repo, 'IR-009.md'), ir.replace('2. [ ]', '2. [x]'));
      await git(repo, 'add', '--all');
      await git(repo, 'grep', '-q', 'ready', '--', 'base.txt');
      await git(repo, 'commit', '-qm', guard === 'directCommit' ? 'Implement the change' : 'Implement IR-009 task 2', '-m', finalText);
      return { status: 'ok', finalText };
    });
    host.judges.push(reading);

    const runtime = linkedRuntime(host);
    await runtime.init(nestedSession(host.ports));
    try {
      const result = await runtime.handleBossInput({
        text: encodeReviewHandoff('code', request, { kind: 'design', report }),
        signal: new AbortController().signal,
      });
      const head = await git(repo, 'rev-parse', 'HEAD');
      expect(await git(repo, 'show', `${head}:base.txt`)).toBe('ready');
      expect(await git(repo, 'ls-tree', head, '--', 'instructions.txt')).toBe('');
      expect(host.playerCalls).toHaveLength(1);
      expect(host.playerCalls[0]?.prompt).toContain(`> Inherited design findings: ${report.reviewerOutput.replaceAll('\n', '\n> ')}`);
      expect(host.judgePrompts).toHaveLength(1);
      const offeredOutcome = host.judgePrompts[0]?.split('\n').find(line => line.startsWith(`- \`${guard}\` — `));
      expect(offeredOutcome).toContain("The commit accounts for every obligation due in this phase, including any inherited design findings, with each correction's location or evidence that it already holds. Coder's result reports each disposition.");
      expect(host.judgePrompts[0]).toContain(finalText);
      expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
      expect(runtime.describe?.().lastError?.message).toContain(reading.account);
      expect(host.effectLedger.snapshot().boundaries).toMatchObject([{
        sourceStateId: 'firstPhase', finalText, semanticCandidate: reading, check: 'passed',
        physicalReceipt: { classification: 'one-descendant-commit', commitOid: head, baseline: { head: report.evaluatedRevision } },
      }]);
      expect(acceptedOutcomes(host)).toEqual([]);
      expect(host.childRequests).toEqual([]);
      const machine = runtime.exportSnapshot?.()?.machine;
      expect(machine).toMatchObject({ context: { designReport: report, codeCommits: [] } });
      expect(machine).not.toHaveProperty('context.firstImplementationCommit');
      expect(machine).not.toHaveProperty('context.verifiedDesign');
    } finally {
      await runtime.dispose();
    }
  });

  it.each([
    { mode: 'matching', expected: true, witness: (matching: JsonValue) => ({ verifiedDesign: matching }) },
    { mode: 'missing', expected: false, witness: () => ({}) },
    { mode: 'malformed', expected: false, witness: () => ({ verifiedDesign: ['not a witness'] }) },
    { mode: 'extra field', expected: false, witness: (matching: object) => ({ verifiedDesign: { ...matching, status: 'verified' } }) },
    { mode: 'forged source', expected: false, witness: (matching: object) => ({ verifiedDesign: { ...matching, sourceReviewId: IMPLEMENTATION_FOLLOW_UP.sourceReviewId } }) },
    { mode: 'wrong design revision', expected: false, witness: (matching: object) => ({ verifiedDesign: { ...matching, designRevision: APPROVED.evaluatedRevision } }) },
    { mode: 'wrong first implementation commit', expected: false, witness: (matching: object) => ({ verifiedDesign: { ...matching, firstImplementationCommit: APPROVED.evaluatedRevision } }) },
  ].flatMap((row) => (['clean', 'conditional'] as const).map((verdict) => ({ ...row, verdict }))))(
    'checks a $mode inherited design witness on $verdict approval',
    async ({ witness, expected, verdict }) => {
      const host = await harness({
        players: [{ status: 'ok', finalText: 'Updated the citation and checked the link.' }],
        judges: [{ guard: 'directCommit' }],
        children: [{ state: 'suspended', childSessionId: 'review-design-witness' }],
      });
      const runtime = linkedRuntime(host);
      try {
        await runtime.init(nestedSession(host.ports));
        const signal = new AbortController().signal;
        const request = 'Make the one-commit change.\n> Keep the scope narrow.';
        const suspended = await runtime.handleBossInput({
          text: encodeReviewHandoff('code', request, { kind: 'design', report: DESIGN_REPORT }),
          signal,
        });
        if (suspended.outcome !== 'suspended') throw new Error('Expected suspended REVIEW');

        const receipt = host.effectLedger.snapshot().boundaries[0]?.physicalReceipt;
        expect(receipt).toMatchObject({ classification: 'one-descendant-commit', commitOid: host.commitOids[0] });
        const firstImplementationCommit = host.commitOids[0];
        expect(host.playerCalls[0]?.prompt).toContain('> Original request: Make the one-commit change.\n> > Keep the scope narrow.');
        expect(host.playerCalls[0]?.prompt).toContain(`> Inherited design findings: ${DESIGN_REPORT.reviewerOutput.replace(/\n/g, '\n> ')}`);
        expect(host.childRequests).toHaveLength(1);
        const review = decodeReviewHandoff('review', host.childRequests[0]!.text);
        expect(review.handoff).toEqual({ kind: 'verify-design', report: DESIGN_REPORT, firstImplementationCommit });
        expect(review.request).toContain(`including ${firstImplementationCommit} and the resulting repository state.`);

        const matching = {
          sourceReviewId: DESIGN_REPORT.sourceReviewId,
          designRevision: DESIGN_REPORT.evaluatedRevision,
          firstImplementationCommit,
        };
        const approval = verdict === 'clean' ? APPROVED : IMPLEMENTATION_FOLLOW_UP;
        const result = await runtime.resumePlaybookCall({
          callId: suspended.pendingCall.callId,
          result: {
            status: 'ok', playbookId: 'review', childSessionId: 'review-design-witness',
            output: { ...approval, ...witness(matching) },
          },
          signal,
        });
        assertWorkflowTerminal('code', result);
        if (result.outcome !== 'terminal') throw new Error('Expected terminal CODE');
        if (expected) {
          expect(result.state.stateId).toBe(verdict === 'clean' ? 'done' : 'passedWithFindings');
          expect(result.output).toEqual({
            lastCodeCommit: firstImplementationCommit,
            finalEvaluatedRevision: approval.evaluatedRevision,
            verifiedDesign: matching,
            ...(verdict === 'clean'
              ? { status: 'complete', allReviewsPassed: true }
              : {
                  status: 'ready-with-findings',
                  sourceReviewId: IMPLEMENTATION_FOLLOW_UP.sourceReviewId,
                  reviewerOutput: IMPLEMENTATION_FOLLOW_UP.reviewerOutput,
                }),
          });
        } else {
          expect(result.state.stateId).toBe('reviewFailed');
          expect(result.output).toMatchObject({
            status: 'review-failed',
            lastCodeCommit: firstImplementationCommit,
            error: { name: 'ReviewNotPassed' },
          });
        }
        expect(host.playerCalls).toHaveLength(1);
        expect(host.childRequests).toHaveLength(1);
      } finally {
        await runtime.dispose();
      }
    },
  );

  const apparentHeader = encodeReviewHandoff('code', 'This is ordinary request text.', { kind: 'design', report: DESIGN_REPORT });
  const ordinaryRequest = [
    'Add the flag and keep the existing default. Review the full parser change since the merge base.',
    'Require `pnpm test` at the final revision and verify the default at the first implementation commit.',
    'Use the assessment to decide whether to start a documentation pilot.',
  ].join('\n');
  it.each([
    ['a direct request with an apparent header', false, apparentHeader, apparentHeader],
    ['an ordinary direct request', false, ordinaryRequest, ordinaryRequest],
    ['an ordinary nested request', true, ordinaryRequest, ordinaryRequest],
    ['an escaped nested request', true, encodeReviewHandoff('code', apparentHeader), apparentHeader],
  ] as const)('preserves %s as ordinary text', async (_label, nested, text, request) => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Committed.' }],
      judges: [{ guard: 'directCommit' }],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    try {
      await runtime.init(nested ? nestedSession(host.ports) : rootSession(host.ports));
      const result = await runtime.handleBossInput({ text, signal: new AbortController().signal });
      expect(result).toMatchObject({ outcome: 'terminal', terminal: { stateId: 'done', kind: 'success' } });
      const quotedRequest = request.replace(/\n/g, '\n> ');
      expect(host.playerCalls[0]?.prompt).toContain(`> Original request: ${quotedRequest}`);
      expect(host.playerCalls[0]?.prompt).not.toContain('> Inherited design findings:');
      expect(host.childRequests).toHaveLength(1);
      const review = decodeReviewHandoff('review', host.childRequests[0]!.text);
      expect(review.handoff).toEqual({ kind: 'review-implementation' });
      expect(review.request).toContain(`> Original intent: ${quotedRequest}`);
      expect(review.request).toContain(`> Review scope: all requested work, including ${host.commitOids[0]} and the resulting repository state.`);
      expect(review.request).toContain('meets the stated acceptance and review criteria.');
      expect(review.request).toContain('Count a pass only while the check definition and repository inputs match the evaluated revision.');
      expect(review.request).toContain('When making a review fix, rerun required checks whose definitions or inputs changed');
      expect(review.request).toContain('Verify any correction at the commit or revisions specified in the request. Assess remaining findings against the intended use if the original request states one.');
    } finally {
      await runtime.dispose();
    }
  });

  it.each([
    ['a corrupt header', 'SDLC-Review/1 {"kind":\nImplement the request.'],
    ['an unknown version', apparentHeader.replace('SDLC-Review/1', 'SDLC-Review/2')],
    ['a design report missing its receipt pin', 'SDLC-Review/1 {"kind":"design","report":{"sourceReviewId":"a9c3ac2c-3009-4ea0-a79b-1f14741d6024","reviewerOutput":"Fix this."}}\nImplement the request.'],
    ['a REVIEW declaration', encodeReviewHandoff('review', 'Review the implementation.', { kind: 'review-implementation' })],
    ['a delivery report', encodeReviewHandoff('pr', 'Deliver the implementation.', { kind: 'implementation', report: DESIGN_REPORT })],
  ])('rejects %s on nested entry before any acting call', async (_label, text) => {
    const host = await harness();
    const runtime = linkedRuntime(host);
    try {
      await runtime.init(nestedSession(host.ports));
      const result = await runtime.handleBossInput({ text, signal: new AbortController().signal });
      expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
      expect(host.playerCalls).toEqual([]);
      expect(host.judgePrompts).toEqual([]);
      expect(host.childRequests).toEqual([]);
      expect(host.effectLedger.snapshot().boundaries).toEqual([]);
    } finally {
      await runtime.dispose();
    }
  });

  it('resumes the same Coder state with a quoted Boss answer', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Which branch should I use?',
          resumeToken: 'coder-question',
          repositoryEffect: 'worktree',
        },
        {
          status: 'ok',
          finalText: 'Committed after the answer.',
          resumeToken: 'coder-done',
          repositoryEffect: 'commit-all',
        },
      ],
      judges: [
        { guard: 'needsBossReply' },
        { type: 'BOSS_REPLY' },
        { guard: 'directCommit' },
      ],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const parked = await runtime.handleBossInput({
      text: 'Implement it.',
      signal: new AbortController().signal,
    });
    expect(parked.outcome).toBe('quiescent');
    expect(host.playerCalls[0]?.prompt).toContain('If a required Boss answer prevents completion of the current phase or IR task, ask that question and return without committing.');
    expect(host.playerCalls[0]?.prompt).toContain('Preserve permitted uncommitted work for the deferred continuation; do not create a partial or blocker-only commit to meet the one-commit requirement.');
    expect(host.playerCalls[0]?.prompt).toContain('After the answer allows completion, make exactly one phase-owned commit.');
    expect(host.commitOids).toEqual([]);
    const openOperation = host.effectLedger.snapshot().logicalOperations[0];
    expect(openOperation).toMatchObject({
      originalBaseline: { projection: {} },
      checkpoint: {
        projection: {
          'effect-1.txt': expect.any(Object),
        },
      },
      pendingQuestion: { question: 'Which branch should I use?' },
    });
    expect(host.childRequests).toEqual([]);

    const completed = await runtime.handleBossInput({
      text: 'Use the narrow branch.',
      signal: new AbortController().signal,
    });
    expect(completed.outcome).toBe('terminal');
    assertWorkflowTerminal('code', completed);
    expect(
      completed.outcome === 'terminal' ? completed.output : undefined,
    ).toMatchObject({ lastCodeCommit: host.commitOids[0] });
    expect(host.playerCalls.map(({ resume }) => resume)).toEqual([
      false,
      'coder-question',
    ]);
    expect(host.playerCalls[1]?.prompt).not.toContain('Which branch should I use?');
    expect(host.playerCalls[1]?.prompt).toContain(
      'Boss ⟶\nUse the narrow branch.',
    );
    for (const prompt of [
      host.playerCalls[1]?.prompt,
      host.playerCalls[1]?.freshPrompt,
    ]) {
      expect(prompt).toContain('> Original request: Implement it.');
    }
    expect(host.effectLedger.snapshot().logicalOperations[0]).toMatchObject({
      operationId: openOperation?.operationId,
      originalBaseline: openOperation?.originalBaseline,
      logicalReceipt: {
        classification: 'one-descendant-commit',
        commitOid: host.commitOids[0],
      },
    });
    expect(host.statuses).toEqual(
      expect.arrayContaining(['→ needsBossReply', '→ directCommit']),
    );
    expect(acceptedOutcomes(host)).toEqual([
      {
        source: 'firstPhase',
        target: 'awaitBossReply',
        acceptedOutcome: 'needsBossReply',
      },
      {
        source: 'firstPhase',
        target: 'reviewIntent',
        acceptedOutcome: 'directCommit',
      },
    ]);
    await runtime.dispose();
  });

  it('repairs CI in one resumed direct phase and relays the completed IR verification to REVIEW', async () => {
    const host = await harness({
      judges: [
        { guard: 'needsBossReply' },
        { type: 'BOSS_REPLY' },
        { guard: 'directCommit' },
      ],
    });
    const { repo } = host;
    const originalIr = 'specs/intents/017-retry-policy.md';
    const originalChecks = ['retry-limit', 'backoff'];
    const originalIrText = [
      '# IR-017: Configure retries',
      '## Status', 'Completed.',
      '## Tasks', '1. [x] Configure application retries.',
      '## Verification', ...originalChecks.map((check) => `- Run \`node verify.cjs ${check}\`.`),
    ].join('\n\n');
    const runCheck = async (cwd: string, check: string) => {
      const { stdout } = await execFileAsync(process.execPath, ['verify.cjs', check], { cwd });
      return `node verify.cjs ${check} passed (${stdout.trim()})`;
    };
    const branch = 'delivery/retry-policy';
    await git(repo, 'switch', '--quiet', '-c', branch);
    await mkdir(join(repo, 'specs/intents'), { recursive: true });
    await writeFile(join(repo, originalIr), originalIrText);
    await writeFile(join(repo, 'retry.json'), '{"retries":1,"backoffMs":100}');
    await writeFile(join(repo, 'verify.cjs'), [
      "const assert = require('node:assert/strict');",
      "const { retries, backoffMs } = require('./retry.json');",
      'const checks = {',
      "  'retry-limit': () => assert(Number.isInteger(retries) && retries > 0),",
      '  backoff: () => assert(backoffMs >= 100),',
      "  'offline-ci': () => assert(retries >= 2, 'offline CI requires two attempts'),",
      '};',
      'checks[process.argv[2]]();',
      'console.log(`${retries} retries, ${backoffMs} ms backoff`);',
    ].join('\n'));
    const originalResults = await Promise.all(originalChecks.map((check) => runCheck(repo, check)));
    await git(repo, 'add', originalIr, 'retry.json', 'verify.cjs');
    await git(repo, 'commit', '-qm', 'Implement completed IR-017', '-m', originalResults.join('\n'));
    const publishedHead = await git(repo, 'rev-parse', 'HEAD');

    await writeFile(join(repo, 'boss-notes.txt'), 'staged owner notes\n');
    await git(repo, 'add', 'boss-notes.txt');
    await writeFile(join(repo, 'local-ide.txt'), 'untracked IDE settings\n');
    const unrelatedStatus = await git(repo, 'status', '--porcelain=v1');
    const stagedDiff = await git(repo, 'diff', '--cached', '--binary');
    const bossSettings = '{"retries":1,"backoffMs":200}';
    await writeFile(join(repo, 'retry.json'), bossSettings);
    const parkedStatus = await git(repo, 'status', '--porcelain=v1');

    const request = [
      `Repair PR #17 on ${branch} at its published head ${publishedHead}.`,
      'Offline CI fails because retry.json allows only one attempt. Fix that cause directly.',
      'Confirm the pinned checkout before editing and again after a suspension.',
      `The original evaluated revision is ${publishedHead}. IR-017 (${originalIr}) is complete.`,
      'Carry forward these original Verification checks and record their new results.',
      ...originalResults,
    ].join('\n');
    const question = 'Should I include your local backoff adjustment in retry.json with the retry fix, ' +
      'or leave retry.json untouched and use a CI-only retry override?';
    const answer = 'Include my backoff adjustment in the retry.json repair.';
    const irReference = `Verification from completed IR-017 (${originalIr}).`;
    const reproducedFailure = `node verify.cjs offline-ci failed at ${publishedHead} (exit 1).`;
    const repairedSettings = '{"retries":2,"backoffMs":200}';
    const repairChecks = [...originalChecks, 'offline-ci'];
    const repairResults = repairChecks.map((check) =>
      `node verify.cjs ${check} passed (2 retries, 200 ms backoff)`,
    );
    host.players.push({
      status: 'ok', finalText: question, resumeToken: 'retry-repair', repositoryEffect: 'unchanged',
    });
    host.players.push(async () => {
      expect(await git(repo, 'branch', '--show-current')).toBe(branch);
      expect(await git(repo, 'rev-parse', 'HEAD')).toBe(publishedHead);
      expect(await readFile(join(repo, 'retry.json'), 'utf8')).toBe(bossSettings);
      const inputs = await mkdtemp(join(tmpdir(), 'code-repair-checks-'));
      tempDirs.push(inputs);
      await writeFile(join(inputs, 'verify.cjs'), await git(repo, 'show', 'HEAD:verify.cjs'));
      await writeFile(join(inputs, 'retry.json'), await git(repo, 'show', 'HEAD:retry.json'));
      await expect(runCheck(inputs, 'offline-ci')).rejects.toMatchObject({
        code: 1, stderr: expect.stringContaining('offline CI requires two attempts'),
      });
      const settings = JSON.parse(await readFile(join(repo, 'retry.json'), 'utf8'));
      await writeFile(join(repo, 'retry.json'), JSON.stringify({ ...settings, retries: 2 }));
      await git(repo, 'add', 'retry.json');
      await writeFile(join(inputs, 'retry.json'), await git(repo, 'show', ':retry.json'));
      const results = await Promise.all(repairChecks.map((check) => runCheck(inputs, check)));
      expect(results).toEqual(repairResults);
      const verification = [irReference, reproducedFailure, ...results];
      await git(repo, 'commit', '--quiet', '--only',
        '-m', 'Fix offline CI and carry the approved backoff in retry.json',
        '-m', verification.join('\n'), '--', 'retry.json');
      const head = await git(repo, 'rev-parse', 'HEAD');
      for (const path of ['verify.cjs', 'retry.json']) {
        expect(await git(repo, 'show', `${head}:${path}`)).toBe(await readFile(join(inputs, path), 'utf8'));
      }
      host.children.push(approvedChild(1, head));
      return {
        status: 'ok',
        resumeToken: 'retry-repair-done',
        finalText: ['Repaired offline CI in one commit and included the approved retry.json backoff.', ...verification].join('\n'),
      };
    });

    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const signal = new AbortController().signal;
    try {
      const parked = await runtime.handleBossInput({ text: request, signal });
      expect(parked).toMatchObject({ outcome: 'quiescent', state: { stateId: 'awaitBossReply' } });
      expect(runtime.describe?.().pendingQuestions).toMatchObject([
        { question, asker: { kind: 'role', roleId: 'coder' } },
      ]);
      expect(host.playerCalls).toHaveLength(1);
      const firstPrompt = host.playerCalls[0]?.prompt;
      expect(firstPrompt).toContain('ask one question naming the affected paths and the alternatives before acting on them');
      expect(firstPrompt).toContain('also run every required check supplied in the request and retain any supplied IR reference');
      for (const line of [
        ...request.split('\n'), '- modified: retry.json', '- staged: boss-notes.txt', '- untracked: local-ide.txt',
      ]) {
        expect(firstPrompt).toContain(line);
      }
      expect(await readFile(join(repo, 'retry.json'), 'utf8')).toBe(bossSettings);
      expect(await git(repo, 'rev-parse', 'HEAD')).toBe(publishedHead);
      expect(await git(repo, 'status', '--porcelain=v1')).toBe(parkedStatus);
      expect(host.childRequests).toEqual([]);
      const [openOperation] = host.effectLedger.snapshot().logicalOperations;
      expect(openOperation).toMatchObject({
        originalBaseline: { head: publishedHead },
        checkpoint: { head: publishedHead },
        pendingQuestion: { question },
      });

      const completed = await runtime.handleBossInput({ text: answer, signal });
      const head = await git(repo, 'rev-parse', 'HEAD');
      assertWorkflowTerminal('code', completed);
      expect(completed).toMatchObject({
        outcome: 'terminal',
        output: {
          status: 'complete', lastCodeCommit: head, finalEvaluatedRevision: head, allReviewsPassed: true,
        },
      });
      expect(host.playerCalls.map(({ resume }) => resume)).toEqual([false, 'retry-repair']);
      expect(host.playerCalls[1]?.prompt).toContain(`Boss ⟶\n${answer}`);
      expect(host.effectLedger.snapshot().logicalOperations[0]).toMatchObject({
        operationId: openOperation?.operationId,
        originalBaseline: openOperation?.originalBaseline,
        logicalReceipt: {
          classification: 'one-descendant-commit',
          commitOid: head,
          preExisting: { altered: ['retry.json'], lost: [] },
        },
      });
      expect(acceptedOutcomes(host)).toEqual([
        { source: 'firstPhase', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' },
        { source: 'firstPhase', target: 'reviewIntent', acceptedOutcome: 'directCommit' },
      ]);
      expect(await git(repo, 'rev-parse', 'HEAD^')).toBe(publishedHead);
      expect(await git(repo, 'diff', '--name-only', publishedHead, head)).toBe('retry.json');
      expect(await git(repo, 'show', 'HEAD:retry.json')).toBe(repairedSettings);
      expect(await readFile(join(repo, originalIr), 'utf8')).toBe(originalIrText);
      expect(await git(repo, 'status', '--porcelain=v1')).toBe(unrelatedStatus);
      expect(await git(repo, 'diff', '--cached', '--binary')).toBe(stagedDiff);
      expect(await readFile(join(repo, 'local-ide.txt'), 'utf8')).toBe('untracked IDE settings\n');

      expect(host.childRequests).toHaveLength(1);
      const review = host.childRequests[0];
      expect(review?.playbookId).toBe('review');
      expect(review?.text).toContain(`including ${head} and the resulting repository state`);
      expect(review?.text).toContain('> Coder output: Repaired offline CI in one commit');
      const message = await git(repo, 'show', '-s', '--format=%B', head);
      for (const line of [irReference, reproducedFailure, ...repairResults]) {
        expect(message).toContain(line);
        expect(review?.text).toContain(`> ${line}`);
      }
    } finally {
      await runtime.dispose();
    }
  });

  it('validates and snapshots the small runtime option surface', async () => {
    const host = await harness();
    expect(() => linkedRuntime(host, { extra: true })).toThrow(
      'CODE runtime options.extra is not declared',
    );
    expect(() => linkedRuntime(host, { runResults: 5 })).toThrow(
      'CODE runtime options.runResults must be a string',
    );
    const mutable = { runResults: 'previous verification' };
    const runtime = linkedRuntime(host, mutable);
    mutable.runResults = 'changed';
    expect(runtime).toBeDefined();
  });

  it('emits a complete trace pair around every nested REVIEW call', async () => {
    const host = await harness({
      players: [{ status: 'ok', finalText: 'Committed.' }],
      judges: [{ guard: 'directCommit' }],
      children: [approvedChild(1)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    await runtime.handleBossInput({
      text: 'Fix it.',
      signal: new AbortController().signal,
    });
    const trace = host.telemetry
      .filter(({ topic }) => topic === 'playbook.trace')
      .map(({ payload }) => payload as { type?: string; payload?: JsonValue });
    expect(trace.filter(({ type }) => type === 'playbook.call.started')).toHaveLength(1);
    expect(trace.filter(({ type }) => type === 'playbook.call.finished')).toHaveLength(1);
    await runtime.dispose();
  });
});
