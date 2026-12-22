// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertPlaybookEffectLedger,
  emptyPlaybookEffectLedger,
} from '../../../src/xstate-runtime.js';
import createPlaybookRuntime, {
  type JsonValue,
  type PlaybookCallResult,
  type PlaybookCallStart,
  type PlaybookPorts,
  type PlaybookSession,
  type PlayerResult,
} from '../../dev/playbooks/dev/dev.playbook/dev.playbook.js';
import devPlaybookRegistryEntry, {
  devCopyPasteGuardNames,
  devStateCountLabels,
  validateDevOptions,
} from '../../dev/playbooks/dev/dev.playbook/dev.registry.js';
import { createRepositoryEffectCapabilities } from '../code.playbook/bin/repository-effects.js';

const DECIDE_COMMIT = '1'.repeat(40);
const DESIGN_REVISION = '2'.repeat(64);
const CODE_COMMIT = '3'.repeat(40);
const IMPLEMENTATION_REVISION = '4'.repeat(64);
const BASE_REVISION = '5'.repeat(40);

const CODE_COMPLETE = {
  status: 'complete',
  lastCodeCommit: CODE_COMMIT,
  finalEvaluatedRevision: IMPLEMENTATION_REVISION,
  allReviewsPassed: true,
} as const;

const DECIDE_COMPLETE = {
  decideCommit: DECIDE_COMMIT,
  evaluatedRevision: DESIGN_REVISION,
  status: 'complete',
} as const;

const DESIGN_REPORT = {
  evaluatedRevision: DESIGN_REVISION,
  reviewerOutput: 'D1 — 修正 the citation to `#retry-1`.\n> Verify the destination.\nSDLC-Review/9 marker in the report\n',
} as const;

const DECIDE_WITH_FINDINGS = {
  status: 'ready-with-findings',
  decideCommit: DECIDE_COMMIT,
  ...DESIGN_REPORT,
} as const;

const IMPLEMENTATION_REPORT = {
  sourceReviewId: '61000000-0000-4000-8000-000000000002',
  evaluatedRevision: IMPLEMENTATION_REVISION,
  reviewerOutput: 'I1 — Corriger **le lien** in the guide.\n> Check its rendered target.\nSDLC-Review/1 {"kind":"literal"}\n',
} as const;

const CODE_WITH_FINDINGS = {
  status: 'ready-with-findings',
  lastCodeCommit: CODE_COMMIT,
  finalEvaluatedRevision: IMPLEMENTATION_REVISION,
  reviewerOutput: IMPLEMENTATION_REPORT.reviewerOutput,
} as const;

const VERIFIED_DESIGN = {
  sourceReviewId: IMPLEMENTATION_REPORT.sourceReviewId,
  designRevision: DESIGN_REVISION,
  firstImplementationCommit: '6'.repeat(40),
} as const;

const REVIEWED_REQUEST = 'SDLC-Review/1 {"kind":"literal"}\nRepair the `réessai` flow.\n> Preserve the current interface.\n';
const REVIEW_PLANNING_NOTE = 'The recovery decision is open.\nDestination: origin, example/repo, main where authorized.';

// DR-050: BRANCH's canonical success output. `baseRevision` is the unchanged
// receipt's observed HEAD, injected by BRANCH's own reconciler; DEV consumes
// the three fields by name and never takes them from prose.
const BRANCH_COMPLETE = {
  status: 'branched',
  branch: 'issue-12-flaky-retry',
  baseRevision: BASE_REVISION,
  issueSummary: 'Issue #12: the retry loops forever on a closed socket.',
} as const;

const ISSUELESS_REQUEST = 'Show a status line on a cold cache.';
const ISSUELESS_BRANCH = {
  status: 'branched',
  branch: 'show-cold-cache-status',
  issueSummary: 'Report a cold cache in the command status.',
} as const;

const PR_COMPLETE = {
  status: 'merged',
  pullRequest: '34',
  pullRequestUrl: 'https://github.com/example/repo/pull/34',
  localDefaultUpdated: true,
} as const;

const REQUIRE_INTENT_RECORD =
  '> Implementation requirement: Create or continue an IR for this change, even for a single task.';
const DELIVERY_USE =
  '> Use: The change must be ready for delivery by the planned route. Require a clean independent review of the full scope and passing evidence at the final evaluated revision for every required check in the request or IR.';
const DESIGN_USE =
  '> Use: The decision will guide implementation. Corrections whose intent is already settled can go in the first implementation task. A missing, wrong or contradictory decision blocks implementation.';
const DESIGN_CORRECTIONS =
  '> Design corrections: Record these findings in the IR and settle them in the first implementation task. Verify each correction independently at that commit and at the final evaluated revision: <design-findings>';

function scopeLine(baseRevision?: string, withDesign = false): string {
  return '> Delivery scope: The entire authorized change.' +
    (baseRevision ? ' For this pull request, include the full change from the merge base with the planned target ' +
      `through the candidate, including authorized commits already present at branch entry (${baseRevision}).` : '') +
    (withDesign ? ` Include the decision commit ${DECIDE_COMMIT} and its review fixes through ${DESIGN_REVISION}.` : '');
}

type RepositoryEffect = 'unchanged' | 'commit' | 'worktree';

type PlayerFixture = PlayerResult & {
  readonly repositoryEffect?: RepositoryEffect;
};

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
  const repo = await mkdtemp(join(tmpdir(), 'dev-authority-'));
  tempDirs.push(repo);
  await git(repo, 'init', '--quiet', '--initial-branch=main');
  await git(repo, 'config', 'user.name', 'DEV Authority Test');
  await git(repo, 'config', 'user.email', 'dev@example.invalid');
  await writeFile(join(repo, 'base.txt'), 'base\n', 'utf8');
  await git(repo, 'add', '--all');
  await git(repo, 'commit', '--quiet', '-m', 'base');
  return repo;
}

async function addGitHubRemote(
  repo: string,
  remote = 'origin',
  destination = 'example/repo',
): Promise<void> {
  // Install the local facts Analyst would find without contacting GitHub.
  await git(repo, 'remote', 'add', remote, `https://github.com/${destination}.git`);
  const defaultRef = `refs/remotes/${remote}/main`;
  await git(repo, 'update-ref', defaultRef, 'HEAD');
  await git(repo, 'symbolic-ref', `refs/remotes/${remote}/HEAD`, defaultRef);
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
              throw new Error('DEV test effect-ledger replacement is stale');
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
              throw new Error('DEV test logical-operation replacement is stale');
            }
            logicalOperations[index] = replacement.next;
          }
          continue;
        }
        throw new Error(`unsupported DEV test ledger command ${command.kind}`);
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

async function harness(fixtures: Partial<Fixtures> = {}, repository?: string) {
  const repo = repository ?? (await initRepository());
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
    await git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'planning');
  };
  const ports: PlaybookPorts = {
    async callPlayer(playerId, prompt, _signal, options) {
      playerCalls.push({ playerId, prompt, resume: options.resume, ...(options.freshPrompt === undefined ? {} : { freshPrompt: options.freshPrompt }) });
      const fixture = players.shift();
      if (fixture === undefined) throw new Error('missing player fixture');
      // DEV owns no repository commit, so planning fixtures default to the
      // unchanged repository the governed disposition requires.
      const { repositoryEffect = 'unchanged', ...result } = fixture;
      await applyRepositoryEffect(repositoryEffect);
      return result;
    },
    async callCaptain() {
      throw new Error('DEV has no direct Captain state');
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
      dev: {
        id: 'dev',
        artifactSchema: 3,
        requiredRoleIds: ['analyst'],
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
    ports,
    playerCalls,
    judgePrompts,
    childRequests,
    statuses,
    telemetry,
    effectLedger: ledgerService,
    hostCapabilities: capabilities.dev,
  };
}

type DevHarness = Awaited<ReturnType<typeof harness>>;

function linkedRuntime(host: DevHarness, options: unknown = {}) {
  return createPlaybookRuntime({
    configuredOptions: options,
    hostCapabilities: host.hostCapabilities,
  });
}

function acceptedOutcomes(host: DevHarness): unknown[] {
  return host.telemetry
    .filter(({ topic }) => topic === 'playbook.trace')
    .map(({ payload }) => payload as { type?: string; payload?: unknown })
    .filter(({ type }) => type === 'outcome.accepted')
    .map(({ payload }) => payload);
}

function rootSession(ports: PlaybookPorts): PlaybookSession {
  return {
    sessionId: '40000000-0000-4000-8000-000000000001',
    playbookId: 'dev',
    rootSessionId: '40000000-0000-4000-8000-000000000001',
    depth: 0,
    roleBindings: {
      analyst: { playerId: 'dev.analyst', promptIdentity: 'Claude Opus 5' },
    },
    ports,
  };
}

type ChildPlaybookId = 'code' | 'decide' | 'branch' | 'pr';

function settledChild(
  playbookId: ChildPlaybookId,
  index: number,
  output: unknown,
  terminalState?: string,
): PlaybookCallStart {
  return {
    state: 'settled',
    result: {
      status: 'ok',
      playbookId,
      childSessionId: `${playbookId}-${index}`,
      output: output as never,
      ...(terminalState === undefined ? {} : {
        terminal: {
          stateId: terminalState,
          kind: 'success',
          description: `${playbookId.toUpperCase()} reports ${terminalState}.`,
        },
      }),
    },
  };
}

function codeSuccessResult(
  childSessionId = 'code-1',
  output: JsonValue = CODE_COMPLETE,
): Extract<PlaybookCallResult, { status: 'ok' }> {
  return {
    status: 'ok',
    playbookId: 'code',
    childSessionId,
    output,
    terminal: {
      stateId: 'done',
      kind: 'success',
      description: "CODE completed: the intent's review passed with no unsettled findings.",
    },
  };
}

function preparedBranchMilestone({ branch, baseRevision }: { branch: string; baseRevision: string }) {
  return {
    key: 'dev/branch',
    meaning: 'Local branch prepared',
    complete: false,
    identifiers: [
      { name: 'branch', value: branch },
      { name: 'baseRevision', value: baseRevision },
    ],
  };
}

function reviewedCodeMilestone(complete: boolean) {
  return {
    key: 'dev/code',
    meaning: 'Reviewed local work',
    complete,
    identifiers: [{ name: 'finalEvaluatedRevision', value: CODE_COMPLETE.finalEvaluatedRevision }],
  };
}

// DR-048: a child that completed at its own authored failure terminal. The
// bridge rejects the caller's actor with this result, so DEV learns the
// failure from the child's machine and relays the child's own output.
function failedTerminalChild(
  playbookId: ChildPlaybookId,
  stateId: string,
  output: unknown,
): PlaybookCallStart {
  return {
    state: 'settled',
    result: {
      status: 'ok',
      playbookId,
      childSessionId: `${playbookId}-${stateId}`,
      output: output as never,
      terminal: {
        stateId,
        kind: 'failure',
        description: `${playbookId.toUpperCase()} reports ${stateId}.`,
      },
    },
  };
}

const CHILD_FAILURE_DESCRIPTION =
  "DEV ended by relaying a child playbook's authored abort, failure, or result that did not prove the required success.";

async function runReviewedDevelopment(
  viaPullRequest: boolean,
  children: PlaybookCallStart[],
  withDecision = true,
) {
  const repo = await initRepository();
  if (viaPullRequest) await addGitHubRemote(repo);
  const host = await harness({
    players: [{
      status: 'ok',
      finalText: withDecision
        ? REVIEW_PLANNING_NOTE
        : 'The retry rule is settled. Destination: origin, example/repo, main where authorized.',
    }],
    judges: [{ guard: withDecision
      ? (viaPullRequest ? 'decideThenCodeViaPullRequest' : 'decideThenCode')
      : (viaPullRequest ? 'codeViaPullRequest' : 'code') }],
    children: [
      ...(viaPullRequest ? [settledChild('branch', 1, BRANCH_COMPLETE)] : []),
      ...children,
    ],
  }, repo);
  const runtime = linkedRuntime(host);
  await runtime.init(rootSession(host.ports));
  try {
    const result = await runtime.handleBossInput({
      text: REVIEWED_REQUEST,
      signal: new AbortController().signal,
    });
    return { result, childRequests: host.childRequests, milestones: runtime.describeDelivery!().record.milestones };
  } finally {
    await runtime.dispose();
  }
}

describe('linked DEV runtime', () => {
  it('labels only the planning rounds DEV itself owns', () => {
    expect(devStateCountLabels).toEqual({ planAnalysis: 'planning round' });
    expect(devCopyPasteGuardNames).toEqual([
      'code',
      'decideThenCode',
      'codeViaPullRequest',
      'decideThenCodeViaPullRequest',
    ]);
  });

  it('advertises the schema-3 local-role manifest', async () => {
    const host = await harness();
    expect(devPlaybookRegistryEntry).toMatchObject({
      id: 'dev',
      command: 'dev',
      artifactSchema: 3,
      runtimeProfile: {
        kind: 'shared-factory',
        compat: { artifactSchema: 3, runtimeAbi: 1 },
      },
      requiredRoleIds: ['analyst'],
      concurrentRoleSets: [],
    });
    expect(devPlaybookRegistryEntry.runtimeProfile.compat).toBe(
      createPlaybookRuntime.compat,
    );
    expect(validateDevOptions(undefined)).toEqual({});
    expect(() => validateDevOptions({ extra: 1 })).toThrow(
      'captain.options.playbooks.dev.options.extra',
    );
    expect(
      devPlaybookRegistryEntry.createRuntime(
        validateDevOptions({}),
        host.hostCapabilities,
      ),
    ).toBeDefined();
  });

  it.each([
    {
      condition: 'when Boss explicitly requests local work despite a GitHub remote',
      hasRemote: true,
      request: 'Add the new command locally only.\nKeep the CLI stable.',
      reason: 'Boss requested local work.',
    },
    {
      condition: 'when the repository has no remote',
      hasRemote: false,
      request: 'Add the new command.\nKeep the CLI stable.',
      reason: 'The repository has no remote.',
    },
    {
      condition: 'on unrelated nested entry when the repository has no remote',
      hasRemote: false,
      nested: true,
      request: 'Add the new command.\nKeep the CLI stable.',
      reason: 'The repository has no remote.',
    },
  ])('finishes at CODE under an unchanged receipt $condition', async ({ hasRemote, nested = false, request, reason }) => {
    const repo = await initRepository();
    if (hasRemote) await addGitHubRemote(repo);
    const planningNote = `Code: the existing decisions settle the command contract. ${reason}`;
    const requestRelay = `> Original request: ${request.replaceAll('\n', '\n> ')}`;
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: planningNote,
          resumeToken: 'analyst-1',
        },
      ],
      judges: [{ guard: 'code' }],
      children: [{ state: 'settled', result: codeSuccessResult() }],
    }, repo);
    const runtime = devPlaybookRegistryEntry.createRuntime(validateDevOptions({}), host.hostCapabilities);
    const session = rootSession(host.ports);
    const parentSessionId = '50000000-0000-4000-8000-000000000001';
    await runtime.init(nested ? {
      ...session,
      rootSessionId: parentSessionId,
      parentSessionId,
      parentCallId: 'unrelated-caller-dev',
      depth: 1,
    } : session);
    const idle = runtime.describeDelivery!().record;
    expect(idle.milestones).toEqual([]);

    const result = await runtime.handleBossInput({
      text: request,
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(
      "The selected development path completed with its final child playbook's successful result.",
    );
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'complete',
      childPlaybookId: 'code',
      childOutput: CODE_COMPLETE,
    });
    expect(host.playerCalls).toHaveLength(1);
    // The port receives the canonical local role id; the host binding maps
    // it to the stable `dev.analyst` player.
    expect(host.playerCalls[0]).toMatchObject({
      playerId: 'analyst',
      resume: false,
    });
    expect(host.playerCalls[0]?.prompt).toContain(requestRelay);
    expect(host.playerCalls[0]?.prompt).toContain(
      'Do not change files or commit while planning or discussing the request.',
    );
    expect(host.childRequests).toEqual([
      {
        callId: expect.any(String),
        playbookId: 'code',
        text: [
          requestRelay,
          `> Planning result: ${planningNote}`,
          scopeLine(),
          REQUIRE_INTENT_RECORD,
          DELIVERY_USE,
        ].join('\n'),
      },
    ]);
    expect(host.statuses).toContain('→ code');
    expect(acceptedOutcomes(host)).toContainEqual({
      source: 'planAnalysis',
      target: 'callCode',
      acceptedOutcome: 'code',
    });
    expect(
      host.effectLedger.snapshot().boundaries[0]?.physicalReceipt,
    ).toMatchObject({ classification: 'unchanged' });
    expect(host.effectLedger.snapshot().logicalOperations).toEqual([]);
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('done');
    expect(view.stateDescription).toBe(
      "The selected development path completed with its final child playbook's successful result.",
    );
    const delivery = runtime.describeDelivery!().record;
    expect(delivery).toEqual({
      scopeId: expect.any(String),
      milestones: [reviewedCodeMilestone(true)],
      boundaryIds: host.effectLedger.snapshot().boundaries.map(({ boundaryId }) => boundaryId),
    });
    expect(delivery.scopeId).not.toBe(idle.scopeId);
    await runtime.dispose();
  });

  // Under DEV's all-`unchanged` authority, any repository delta during a
  // planning call — a commit or a bare worktree edit alike — is change the
  // declared disposition cannot own, so it classifies as foreign.
  it.each([
    ['commit', 'concurrent-or-foreign-change'],
    ['worktree', 'concurrent-or-foreign-change'],
  ] as const)(
    'parks planning that mutates the repository (%s) as unresolved',
    async (repositoryEffect, classification) => {
      const host = await harness({
        players: [
          {
            status: 'ok',
            finalText: 'Planned and edited files.',
            repositoryEffect,
          },
        ],
        judges: [{ guard: 'code' }],
      });
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));

      const result = await runtime.handleBossInput({
        text: 'Plan the request.',
        signal: new AbortController().signal,
      });

      expect(result).toMatchObject({
        outcome: 'failed',
        state: { stateId: 'failed' },
      });
      expect(runtime.describe?.().actions.map(({ id }) => id)).toEqual([
        ...(repositoryEffect === 'worktree' ? ['retry:restored-step'] : []),
        'reconcile:unresolved-effect',
        'abandon:unresolved-effect',
      ]);
      expect(host.childRequests).toEqual([]);
      expect(
        host.effectLedger.snapshot().boundaries[0]?.physicalReceipt,
      ).toMatchObject({ classification });
      expect(host.statuses).not.toContain('→ code');
      await runtime.dispose();
    },
  );

  it('sequences decide then code and quotes the decide identities', async () => {
    const planningNote = 'Decide then code: the retention rule is open. The repository has no remote.';
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: planningNote,
          resumeToken: 'analyst-1',
        },
      ],
      judges: [{ guard: 'decideThenCode' }],
      children: [
        settledChild('decide', 1, DECIDE_COMPLETE),
        { state: 'settled', result: codeSuccessResult() },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Introduce a new workflow.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'complete',
      childPlaybookId: 'code',
      childOutput: CODE_COMPLETE,
    });
    expect(
      host.childRequests.map(({ playbookId }) => playbookId),
    ).toEqual(['decide', 'code']);
    expect(host.childRequests[0]?.text).toBe(
      `> Original request: Introduce a new workflow.\n> Planning result: ${planningNote}\n${DESIGN_USE}`,
    );
    expect(host.childRequests[1]?.text).toBe(
      [
        '> Original request: Introduce a new workflow.',
        `> Planning result: ${planningNote}`,
        `> DECIDE commit: ${DECIDE_COMMIT}`,
        `> Evaluated revision: ${DESIGN_REVISION}`,
        scopeLine(undefined, true),
        REQUIRE_INTENT_RECORD,
        DELIVERY_USE,
      ].join('\n'),
    );
    expect(host.playerCalls).toHaveLength(1);
    expect(acceptedOutcomes(host)).toContainEqual({
      source: 'planAnalysis',
      target: 'callDecide',
      acceptedOutcome: 'decideThenCode',
    });
    expect(runtime.describe!().state.stateId).toBe('done');
    expect(runtime.describeDelivery!().record.milestones).toEqual([reviewedCodeMilestone(true)]);
    await runtime.dispose();
  });

  it.each([true, false])('preserves Analyst clarification context (resumed=%s)', async (resumed) => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Should the analysis cover rendering or storage?',
          ...(resumed ? { resumeToken: 'analyst-scope' } : {}),
        },
        {
          status: 'ok',
          finalText: 'Should this wait for the release freeze?',
          ...(resumed ? { resumeToken: 'analyst-question' } : {}),
        },
        {
          status: 'ok',
          finalText: 'Understood, no repository work follows.',
          resumeToken: 'analyst-2',
        },
      ],
      judges: [
        { guard: 'needsBossReply' },
        { type: 'BOSS_REPLY' },
        { guard: 'needsBossReply' },
        { type: 'BOSS_REPLY' },
        { guard: 'discussionComplete' },
      ],
    });
    const runtime = linkedRuntime(host, { runResults: 'Trace integration checks passed.' });
    await runtime.init(rootSession(host.ports));

    const parked = await runtime.handleBossInput({
      text: 'Should we redesign the trace format?',
      signal: new AbortController().signal,
    });
    expect(parked.outcome).toBe('quiescent');
    expect(parked.state.stateId).toBe('awaitBossReply');
    // The Analyst question is governed `unchanged`, not `deferred`: no
    // checkpoint-bound logical operation opens for it.
    expect(host.effectLedger.snapshot().logicalOperations).toEqual([]);

    const parkedAgain = await runtime.handleBossInput({
      text: 'Cover storage only; leave rendering unchanged.',
      signal: new AbortController().signal,
    });
    expect(parkedAgain.outcome).toBe('quiescent');
    expect(parkedAgain.state.stateId).toBe('awaitBossReply');

    const result = await runtime.handleBossInput({
      text: 'Yes, wait for the freeze and stop planning.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(
      'After a Boss reply, the planning discussion concluded with no child call or repository change.',
    );
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'discussion-complete',
    });
    expect(host.playerCalls.map(({ resume }) => resume)).toEqual([
      false,
      resumed ? 'analyst-scope' : false,
      resumed ? 'analyst-question' : false,
    ]);
    const prompt = host.playerCalls[2]!.prompt;
    expect(prompt).toContain('Boss ⟶\nYes, wait for the freeze and stop planning.');
    expect(prompt).toContain('> Original request: Should we redesign the trace format?');
    expect(prompt.split('Should we redesign the trace format?')).toHaveLength(2);
    expect(prompt.includes('Should this wait for the release freeze?')).toBe(!resumed);
    expect(prompt).not.toContain('Boss question:');
    const priorDiscussion = '> Prior discussion: Analyst question: Should the analysis cover rendering or storage?\n> Boss reply: Cover storage only; leave rendering unchanged.';
    expect(prompt).toContain(priorDiscussion);
    // DR-090 §1: the run's first exchange leads the call too, beside the
    // Source's own retained discussion.
    expect(prompt).toContain(
      '? ⟶\nShould the analysis cover rendering or storage?\n\nBoss ⟶\nCover storage only; leave rendering unchanged.\n\n',
    );
    expect(prompt.split('Should the analysis cover rendering or storage?')).toHaveLength(3);
    expect(prompt).toContain('> Run results: Trace integration checks passed.');
    const full = host.playerCalls[2]!.freshPrompt ?? prompt;
    expect(full).toContain(priorDiscussion);
    expect(full.split('Should the analysis cover rendering or storage?')).toHaveLength(3);
    expect(full).toContain('> Run results: Trace integration checks passed.');
    expect(full).toContain('? ⟶\nShould this wait for the release freeze?');
    expect(full.split('Should we redesign the trace format?')).toHaveLength(2);
    const calls = host.telemetry.filter(({ topic }) => topic === 'playbook.trace').map(({ payload }) => payload as any).filter(({ type }) => type === 'player.call.started');
    expect(calls[2]?.payload.prompt).toBe(prompt);
    if (!resumed) expect(prompt).toContain('? ⟶\nShould this wait for the release freeze?');
    expect(host.childRequests).toEqual([]);
    await runtime.dispose();
  });

  it.each([
    {
      obstacle: 'two possible GitHub destinations',
      async question(repo: string) {
        await addGitHubRemote(repo, 'alternate', 'example/alternate');
        return 'Both GitHub remotes have a main branch. Should I deliver to origin (example/repo) or alternate (example/alternate)?';
      },
      reply: 'Use origin, example/repo, with main as the base.',
      route: 'codeViaPullRequest',
      planningNote: 'Code via pull request. The command contract is settled. Destination: origin, example/repo, main.',
    },
    {
      obstacle: 'missing GitHub access',
      question() {
        return 'GitHub access to origin (example/repo) is unavailable. Can you restore access or should I complete the change locally?';
      },
      reply: 'Complete the change locally only.',
      route: 'code',
      planningNote: 'Code. The command contract is settled. Boss chose local work because GitHub access is unavailable.',
    },
    {
      obstacle: 'a pre-existing commit outside the authorized scope',
      async question(repo: string) {
        await git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'Try experimental logging');
        const commit = await git(repo, 'rev-parse', 'HEAD');
        return `The current branch would deliver ${commit} (Try experimental logging). Should I include that commit or keep the fix local?`;
      },
      reply: 'Include the experimental logging commit in the pull request.',
      route: 'codeViaPullRequest',
      planningNote: 'Code via pull request. The command contract is settled. Boss authorized the existing logging commit. Destination: origin, example/repo, main.',
    },
  ])('resumes the same Analyst conversation after one question about $obstacle', async ({ question, reply, route, planningNote }) => {
    const repo = await initRepository();
    await addGitHubRemote(repo);
    const questionText = await question(repo);
    const baseRevision = await git(repo, 'rev-parse', 'HEAD');
    const viaPullRequest = route === 'codeViaPullRequest';
    const host = await harness({
      players: [
        { status: 'ok', finalText: questionText, resumeToken: 'analyst-delivery' },
        { status: 'ok', finalText: planningNote },
      ],
      judges: [
        { guard: 'needsBossReply' },
        { type: 'BOSS_REPLY' },
        { guard: route },
      ],
      children: viaPullRequest
        ? [
            settledChild('branch', 1, { ...ISSUELESS_BRANCH, baseRevision }),
            settledChild('code', 1, CODE_COMPLETE),
            settledChild('pr', 1, PR_COMPLETE),
          ]
        : [settledChild('code', 1, CODE_COMPLETE)],
    }, repo);
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const signal = new AbortController().signal;

    const parked = await runtime.handleBossInput({ text: ISSUELESS_REQUEST, signal });
    expect(parked).toMatchObject({
      outcome: 'quiescent',
      state: { stateId: 'awaitBossReply' },
    });
    expect(runtime.describe!().pendingQuestions).toMatchObject([
      { asker: { kind: 'role', roleId: 'analyst' }, question: questionText },
    ]);
    expect(host.childRequests).toEqual([]);
    expect(host.playerCalls).toHaveLength(1);
    expect(acceptedOutcomes(host)).toEqual([{
      source: 'planAnalysis',
      target: 'awaitBossReply',
      acceptedOutcome: 'needsBossReply',
    }]);

    const result = await runtime.handleBossInput({ text: reply, signal });
    expect(host.playerCalls).toMatchObject([
      { playerId: 'analyst', resume: false },
      { playerId: 'analyst', resume: 'analyst-delivery' },
    ]);
    expect(host.playerCalls[1]?.prompt).toContain(`Boss ⟶\n${reply}`);
    expect(host.playerCalls[1]?.prompt).toContain(`> Original request: ${ISSUELESS_REQUEST}`);
    expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(
      viaPullRequest ? ['branch', 'code', 'pr'] : ['code'],
    );
    expect(host.childRequests[0]?.text).toContain(
      `> Prior discussion: Analyst question: ${questionText}\n> Boss reply: ${reply}\n> Planning result: ${planningNote}`,
    );
    expect(result).toMatchObject({
      outcome: 'terminal',
      output: {
        status: 'complete',
        childPlaybookId: viaPullRequest ? 'pr' : 'code',
        childOutput: viaPullRequest ? PR_COMPLETE : CODE_COMPLETE,
      },
    });
    expect(runtime.describe!().pendingQuestions).toEqual([]);
    expect(
      host.effectLedger.snapshot().boundaries.map(({ physicalReceipt }) => physicalReceipt?.classification),
    ).toEqual(['unchanged', 'unchanged']);
    await runtime.dispose();
  });

  it('relays an authored DECIDE failure without starting CODE', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'A durable decision is required first.',
        },
      ],
      judges: [{ guard: 'decideThenCode' }],
      children: [
        {
          state: 'settled',
          result: {
            status: 'error',
            playbookId: 'decide',
            childSessionId: 'decide-error',
            error: { name: 'DecideError', message: 'review rejected' },
          },
        },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Introduce a new workflow.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(
      "DEV ended by relaying a child playbook's authored abort, failure, or result that did not prove the required success.",
    );
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: {
        playbookId: 'decide',
        status: 'error',
        error: { name: 'DecideError', message: 'review rejected' },
      },
    });
    expect(host.childRequests).toHaveLength(1);
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('reportedChildFailure');
    await runtime.dispose();
  });

  it.each<{ reason: string; output: JsonValue; kind: 'success' | 'failure' }>([
    {
      reason: 'a success terminal with an unverified output',
      output: { ...CODE_COMPLETE, allReviewsPassed: false },
      kind: 'success',
    },
    {
      reason: 'a reported review failure',
      output: { status: 'review-failed', lastCodeCommit: CODE_COMMIT, error: { name: 'Error', message: 'unsettled findings' } },
      kind: 'success',
    },
    {
      reason: 'a failure terminal with a seemingly valid output',
      output: CODE_COMPLETE,
      kind: 'failure',
    },
  ])('withholds CODE delivery for $reason', async ({ output, kind }) => {
    const host = await harness({
      players: [
        { status: 'ok', finalText: 'Proceed under the existing decisions.' },
      ],
      judges: [{ guard: 'code' }],
      children: [kind === 'success'
        ? { state: 'settled', result: codeSuccessResult('code-1', output) }
        : failedTerminalChild('code', 'reviewFailed', output)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Implement it.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'code', status: 'ok', output },
    });
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(
      "DEV ended by relaying a child playbook's authored abort, failure, or result that did not prove the required success.",
    );
    expect(runtime.describeDelivery!().record.milestones).toEqual([]);
    await runtime.dispose();
  });

  it('suspends on a nested child and resumes from its canonical result', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'A durable decision is required first.',
        },
      ],
      judges: [{ guard: 'decideThenCode' }],
      children: [
        { state: 'suspended', childSessionId: 'decide-suspended' },
        settledChild('code', 1, CODE_COMPLETE),
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const suspended = await runtime.handleBossInput({
      text: 'Introduce a new workflow.',
      signal: new AbortController().signal,
    });
    expect(suspended.outcome).toBe('suspended');
    if (suspended.outcome !== 'suspended') {
      throw new Error('expected suspension');
    }
    expect(suspended.pendingCall.playbookId).toBe('decide');

    const resumed = await runtime.resumePlaybookCall({
      callId: suspended.pendingCall.callId,
      signal: new AbortController().signal,
      result: {
        status: 'ok',
        playbookId: 'decide',
        childSessionId: 'decide-suspended',
        output: DECIDE_COMPLETE,
      },
    });
    expect(resumed.outcome).toBe('terminal');
    expect(resumed.outcome === 'terminal' ? resumed.output : undefined).toEqual(
      {
        status: 'complete',
        childPlaybookId: 'code',
        childOutput: CODE_COMPLETE,
      },
    );
    expect(host.childRequests[1]?.text).toContain(`> DECIDE commit: ${DECIDE_COMMIT}\n> Evaluated revision: ${DESIGN_REVISION}`);
    await runtime.dispose();
  });

  it.each(['branched', 'continued'] as const)('delivers an issue-less request after BRANCH %s via CODE and PR', async (status) => {
    const repo = await initRepository();
    await addGitHubRemote(repo);
    const request = status === 'continued'
      ? `Finish the delivery on branch feature/cold-cache. ${ISSUELESS_REQUEST}`
      : ISSUELESS_REQUEST;
    const planningNote = [
      ...(status === 'continued' ? ['Continue feature/cold-cache; earlier status commits are in scope.'] : []),
      'Code via pull request: the existing status contract settles the behavior.',
      'Scope: the cache status line. Destination: origin, example/repo, main.',
    ].join('\n');
    const branch = {
      ...ISSUELESS_BRANCH,
      status,
      branch: status === 'continued' ? 'feature/cold-cache' : ISSUELESS_BRANCH.branch,
      baseRevision: await git(repo, 'rev-parse', 'HEAD'),
    };
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: planningNote,
          resumeToken: 'analyst-1',
        },
      ],
      judges: [{ guard: 'codeViaPullRequest' }],
      children: [
        { state: 'suspended', childSessionId: 'branch-suspended' },
        { state: 'suspended', childSessionId: 'code-suspended' },
        settledChild('pr', 1, PR_COMPLETE),
      ],
    }, repo);
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const suspended = await runtime.handleBossInput({
      text: request,
      signal: new AbortController().signal,
    });
    if (suspended.outcome !== 'suspended') {
      throw new Error('expected BRANCH suspension');
    }
    expect(suspended.pendingCall.playbookId).toBe('branch');
    expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(['branch']);
    expect(host.playerCalls).toHaveLength(1);
    expect(runtime.describe!().pendingQuestions).toEqual([]);
    const { record: beforeBranch, relay: branchRelay } = runtime.describeDelivery!();
    expect(branchRelay).toBeUndefined();
    expect(beforeBranch.milestones).toEqual([]);

    const awaitingCode = await runtime.resumePlaybookCall({
      callId: suspended.pendingCall.callId,
      signal: new AbortController().signal,
      result: {
        status: 'ok',
        playbookId: 'branch',
        childSessionId: 'branch-suspended',
        output: branch,
      },
    });
    if (awaitingCode.outcome !== 'suspended') {
      throw new Error('expected CODE suspension');
    }
    expect(awaitingCode.pendingCall.playbookId).toBe('code');
    expect(runtime.describeDelivery!()).toEqual({
      record: { ...beforeBranch, milestones: [preparedBranchMilestone(branch)] },
    });

    const result = await runtime.resumePlaybookCall({
      callId: awaitingCode.pendingCall.callId,
      signal: new AbortController().signal,
      result: codeSuccessResult('code-suspended'),
    });

    expect(result.outcome).toBe('terminal');
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(
      "The selected development path completed with its final child playbook's successful result.",
    );
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'complete',
      childPlaybookId: 'pr',
      childOutput: PR_COMPLETE,
    });
    const planningRelay = [
      `> Original request: ${request}`,
      `> Planning result: ${planningNote.replaceAll('\n', '\n> ')}`,
    ].join('\n');
    expect(host.childRequests).toEqual([
      { callId: expect.any(String), playbookId: 'branch', text: planningRelay },
      {
        callId: expect.any(String),
        playbookId: 'code',
        text: [planningRelay, scopeLine(branch.baseRevision), REQUIRE_INTENT_RECORD, DELIVERY_USE].join('\n'),
      },
      {
        callId: expect.any(String),
        playbookId: 'pr',
        text: [
          planningRelay,
          `> Issue summary: ${branch.issueSummary}`,
          `> Branch: ${branch.branch}`,
          `> Base revision: ${branch.baseRevision}`,
          scopeLine(branch.baseRevision),
          `> CODE commit: ${CODE_COMMIT}`,
          '> CODE review: passed',
          `> Evaluated revision: ${IMPLEMENTATION_REVISION}`,
        ].join('\n'),
      },
    ]);
    expect(host.playerCalls).toHaveLength(1);
    expect(runtime.describe!().pendingQuestions).toEqual([]);
    expect(host.statuses).toContain('→ codeViaPullRequest');
    expect(acceptedOutcomes(host)).toContainEqual({
      source: 'planAnalysis',
      target: 'createBranch',
      acceptedOutcome: 'codeViaPullRequest',
    });
    expect(
      host.effectLedger.snapshot().boundaries[0]?.physicalReceipt,
    ).toMatchObject({ classification: 'unchanged' });
    expect(host.effectLedger.snapshot().logicalOperations).toEqual([]);
    expect(runtime.describe!().state.stateId).toBe('done');
    expect(runtime.describeDelivery!().record).toEqual({
      ...beforeBranch,
      milestones: [preparedBranchMilestone(branch), reviewedCodeMilestone(false)],
    });
    await runtime.dispose();
  });

  it.each(['branched', 'continued'] as const)('carries issue comments and the destination after BRANCH %s through DECIDE, CODE, and PR', async (status) => {
    const repo = await initRepository();
    await addGitHubRemote(repo);
    const baseRevision = await git(repo, 'rev-parse', 'HEAD');
    const branch = {
      ...BRANCH_COMPLETE, status, baseRevision,
      branch: status === 'continued' ? 'feature/retry' : BRANCH_COMPLETE.branch,
    };
    const request = status === 'continued' ? 'Finish the delivery on branch feature/retry for #12.' : 'Resolve #12.';
    const planningNote = [
      'Decide then code via pull request: the retry policy leaves recovery after EOF open.',
      'Destination: origin, example/repo, main.',
      ...(status === 'continued' ? ['Continue feature/retry; earlier retry commits are in scope.'] : []),
      'Issue #12 comment: the socket is already closed when EOF is reported.',
      'The comment cites a superseded draft with branch old-retry, base old-base, last commit old-code and reviewed revision old-review.',
      'The draft cites design commit old-decision and its review at old-decision-review.',
    ].join('\n');
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: planningNote,
          resumeToken: 'analyst-1',
        },
      ],
      judges: [{ guard: 'decideThenCodeViaPullRequest' }],
      children: [
        settledChild('branch', 1, branch),
        settledChild('decide', 1, DECIDE_COMPLETE),
        { state: 'settled', result: codeSuccessResult() },
        { state: 'suspended', childSessionId: 'pr-suspended' },
      ],
    }, repo);
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const awaitingPr = await runtime.handleBossInput({
      text: request,
      signal: new AbortController().signal,
    });
    if (awaitingPr.outcome !== 'suspended') {
      throw new Error('expected PR suspension');
    }
    expect(awaitingPr.pendingCall.playbookId).toBe('pr');
    const { record: beforePr, relay } = runtime.describeDelivery!();
    expect(relay).toEqual(awaitingPr.pendingCall);
    expect(beforePr.milestones).toEqual([
      preparedBranchMilestone(branch),
      reviewedCodeMilestone(false),
    ]);

    const result = await runtime.resumePlaybookCall({
      callId: awaitingPr.pendingCall.callId,
      signal: new AbortController().signal,
      result: {
        status: 'ok',
        playbookId: 'pr',
        childSessionId: 'pr-suspended',
        output: PR_COMPLETE,
      },
    });
    expect(result.outcome).toBe('terminal');
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'complete',
      childPlaybookId: 'pr',
      childOutput: PR_COMPLETE,
    });
    expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual([
      'branch',
      'decide',
      'code',
      'pr',
    ]);
    expect(host.playerCalls).toHaveLength(1);
    expect(runtime.describe!().pendingQuestions).toEqual([]);
    const planningRelay = `> Original request: ${request}\n> Planning result: ${planningNote.replaceAll('\n', '\n> ')}`;
    expect(host.childRequests[0]?.text).toBe(planningRelay);
    expect(host.childRequests[1]?.text).toBe(`${planningRelay}\n${DESIGN_USE}`);
    expect(host.childRequests[2]?.text).toBe(
      [
        planningRelay,
        `> DECIDE commit: ${DECIDE_COMMIT}`,
        `> Evaluated revision: ${DESIGN_REVISION}`,
        scopeLine(baseRevision, true),
        REQUIRE_INTENT_RECORD,
        DELIVERY_USE,
      ].join('\n'),
    );
    expect(host.childRequests[3]?.text).toBe(
      [
        planningRelay,
        '> Issue summary: Issue #12: the retry loops forever on a closed socket.',
        `> Branch: ${branch.branch}`,
        `> Base revision: ${baseRevision}`,
        scopeLine(baseRevision, true),
        `> CODE commit: ${CODE_COMMIT}`,
        '> CODE review: passed',
        `> Evaluated revision: ${IMPLEMENTATION_REVISION}`,
      ].join('\n'),
    );
    expect(host.statuses).toContain('→ decideThenCodeViaPullRequest');
    expect(acceptedOutcomes(host)).toContainEqual({
      source: 'planAnalysis',
      target: 'createBranch',
      acceptedOutcome: 'decideThenCodeViaPullRequest',
    });
    expect(host.effectLedger.snapshot().boundaries[0]?.physicalReceipt).toMatchObject({
      classification: 'unchanged',
    });
    expect(runtime.describeDelivery!().record).toEqual(beforePr);
    await runtime.dispose();
  });

  describe.each([
    { route: 'local', viaPullRequest: false },
    { route: 'PR', viaPullRequest: true },
  ])('$route review handoffs', ({ viaPullRequest }) => {
    it('passes design corrections verbatim to CODE and accepts its clean result', async () => {
      const codeOutput = CODE_COMPLETE;
      const { result, childRequests, milestones } = await runReviewedDevelopment(viaPullRequest, [
        settledChild('decide', 1, DECIDE_WITH_FINDINGS, 'passedWithFindings'),
        settledChild('code', 1, codeOutput, 'done'),
        ...(viaPullRequest ? [settledChild('pr', 1, PR_COMPLETE)] : []),
      ]);

      expect(result).toMatchObject({
        outcome: 'terminal',
        terminal: { stateId: 'done', kind: 'success' },
      });
      expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
        status: 'complete',
        childPlaybookId: viaPullRequest ? 'pr' : 'code',
        childOutput: viaPullRequest ? PR_COMPLETE : codeOutput,
      });
      expect(milestones).toEqual([
        ...(viaPullRequest ? [preparedBranchMilestone(BRANCH_COMPLETE)] : []),
        reviewedCodeMilestone(!viaPullRequest),
      ]);
      expect(childRequests.map(({ playbookId }) => playbookId)).toEqual(
        viaPullRequest ? ['branch', 'decide', 'code', 'pr'] : ['decide', 'code'],
      );

      const planningRelay = [
        `> Original request: ${REVIEWED_REQUEST.replaceAll('\n', '\n> ')}`,
        `> Planning result: ${REVIEW_PLANNING_NOTE.replaceAll('\n', '\n> ')}`,
      ].join('\n');
      expect(childRequests.find(({ playbookId }) => playbookId === 'decide')?.text).toBe(`${planningRelay}\n${DESIGN_USE}`);
      const codeRequest = childRequests.find(({ playbookId }) => playbookId === 'code')!.text;
      const reviewedScope = scopeLine(viaPullRequest ? BASE_REVISION : undefined, true);
      const ordinaryCodeRequest = [
        planningRelay,
        `> DECIDE commit: ${DECIDE_COMMIT}`,
        `> Evaluated revision: ${DESIGN_REVISION}`,
        DESIGN_CORRECTIONS.replace('<design-findings>', () => DESIGN_REPORT.reviewerOutput.replaceAll('\n', '\n> ')),
        reviewedScope,
        REQUIRE_INTENT_RECORD,
        DELIVERY_USE,
      ].join('\n');
      expect(codeRequest).toBe(ordinaryCodeRequest);

      if (viaPullRequest) {
        const prRequest = childRequests.find(({ playbookId }) => playbookId === 'pr')!.text;
        expect(prRequest).toBe([
          planningRelay,
          `> Issue summary: ${BRANCH_COMPLETE.issueSummary}`,
          `> Branch: ${BRANCH_COMPLETE.branch}`,
          `> Base revision: ${BASE_REVISION}`,
          reviewedScope,
          `> CODE commit: ${CODE_COMMIT}`,
          '> CODE review: passed',
          `> Evaluated revision: ${IMPLEMENTATION_REVISION}`,
        ].join('\n'));
      }
    });

    it.each([
      { design: 'without DECIDE', decision: [] },
      { design: 'after clean DECIDE', decision: [settledChild('decide', 1, DECIDE_COMPLETE)] },
      { design: 'after conditional DECIDE', decision: [
        settledChild('decide', 1, DECIDE_WITH_FINDINGS, 'passedWithFindings'),
      ] },
    ])('relays conditional CODE $design without delivering', async ({ decision }) => {
      const output = CODE_WITH_FINDINGS;
      const { result, childRequests, milestones } = await runReviewedDevelopment(viaPullRequest, [
        ...decision,
        settledChild('code', 1, output, 'passedWithFindings'),
      ], decision.length > 0);

      expect(result).toMatchObject({
        outcome: 'terminal',
        terminal: { stateId: 'reportedChildFailure', kind: 'failure' },
        output: { status: 'child-failed', childResult: { playbookId: 'code', status: 'ok', output } },
      });
      expect(childRequests.map(({ playbookId }) => playbookId)).toEqual([
        ...(viaPullRequest ? ['branch'] : []),
        ...(decision.length > 0 ? ['decide'] : []),
        'code',
      ]);
      expect(milestones).toEqual(viaPullRequest ? [preparedBranchMilestone(BRANCH_COMPLETE)] : []);
    });

    describe('clean CODE result', () => {
      it.each([
        { label: 'a retired witness', fields: { verifiedDesign: VERIFIED_DESIGN } },
        { label: 'a missing passing result', fields: { allReviewsPassed: false } },
      ])('stops for $label', async ({ fields }) => {
        const output = { ...CODE_COMPLETE, ...fields };
        const { result, childRequests } = await runReviewedDevelopment(viaPullRequest, [
          settledChild('decide', 1, DECIDE_WITH_FINDINGS, 'passedWithFindings'),
          settledChild('code', 1, output),
        ]);

        expect(result).toMatchObject({
          outcome: 'terminal',
          terminal: { stateId: 'reportedChildFailure', kind: 'failure' },
        });
        expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
          status: 'child-failed',
          childResult: { playbookId: 'code', status: 'ok', output },
        });
        expect(childRequests.map(({ playbookId }) => playbookId)).toEqual(
          viaPullRequest ? ['branch', 'decide', 'code'] : ['decide', 'code'],
        );
      });
    });
  });

  it.each([
    { label: 'an unexpected source UUID', changes: { sourceReviewId: 'review-child' } },
    { label: 'a blank report', changes: { reviewerOutput: ' \n\t' } },
    { label: 'a nontext report', changes: { reviewerOutput: ['D1'] } },
    { label: 'a conflicting clean flag', changes: { noUnsettledFindings: true } },
    { label: 'a short decision commit', changes: { decideCommit: 'abc123' } },
    { label: 'a short reviewed revision', changes: { evaluatedRevision: 'def456' } },
  ])('relays a conditional DECIDE result with $label without invoking CODE', async ({ changes }) => {
    const output = { ...DECIDE_WITH_FINDINGS, ...changes };
    const { result, childRequests } = await runReviewedDevelopment(false, [
      settledChild('decide', 1, output, 'passedWithFindings'),
    ]);

    expect(result).toMatchObject({
      outcome: 'terminal',
      terminal: { stateId: 'reportedChildFailure', kind: 'failure' },
    });
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'decide', status: 'ok', output },
    });
    expect(childRequests.map(({ playbookId }) => playbookId)).toEqual(['decide']);
  });

  it.each([
    { label: 'an extra source UUID', changes: { sourceReviewId: IMPLEMENTATION_REPORT.sourceReviewId } },
    { label: 'an extra report', changes: { reviewerOutput: IMPLEMENTATION_REPORT.reviewerOutput } },
    { label: 'an unset clean flag', changes: { allReviewsPassed: false } },
    { label: 'a short implementation commit', changes: { lastCodeCommit: 'abc123' } },
    { label: 'a short reviewed revision', changes: { finalEvaluatedRevision: 'def456' } },
    { label: 'an unrequested design witness', changes: { verifiedDesign: VERIFIED_DESIGN } },
  ])('relays a purported clean CODE result with $label without invoking PR', async ({ changes }) => {
    const output = { ...CODE_COMPLETE, ...changes };
    const { result, childRequests } = await runReviewedDevelopment(true, [
      settledChild('decide', 1, DECIDE_COMPLETE, 'done'),
      settledChild('code', 1, output),
    ]);

    expect(result).toMatchObject({
      outcome: 'terminal',
      terminal: { stateId: 'reportedChildFailure', kind: 'failure' },
    });
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'code', status: 'ok', output },
    });
    expect(childRequests.map(({ playbookId }) => playbookId)).toEqual(['branch', 'decide', 'code']);
  });

  it('relays a typed CODE review failure after conditional DECIDE without invoking PR', async () => {
    const output = {
      status: 'review-failed',
      lastCodeCommit: CODE_COMMIT,
      error: { name: 'ReviewFailure', message: 'D1 was reversed before delivery.' },
    };
    const { result, childRequests, milestones } = await runReviewedDevelopment(true, [
      settledChild('decide', 1, DECIDE_WITH_FINDINGS, 'passedWithFindings'),
      failedTerminalChild('code', 'reviewFailed', output),
    ]);

    expect(result).toMatchObject({
      outcome: 'terminal',
      terminal: { stateId: 'reportedChildFailure', kind: 'failure' },
    });
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'code', status: 'ok', output },
    });
    expect(childRequests.map(({ playbookId }) => playbookId)).toEqual(['branch', 'decide', 'code']);
    expect(milestones).toEqual([preparedBranchMilestone(BRANCH_COMPLETE)]);
  });

  it('relays an authored BRANCH failure without starting CODE', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Deliver issue #12 through a pull request.',
        },
      ],
      judges: [{ guard: 'codeViaPullRequest' }],
      children: [
        {
          state: 'settled',
          result: {
            status: 'error',
            playbookId: 'branch',
            childSessionId: 'branch-error',
            error: {
              name: 'BranchError',
              message: 'branch issue-12-flaky-retry already exists',
            },
          },
        },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Fix #12.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(CHILD_FAILURE_DESCRIPTION);
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: {
        playbookId: 'branch',
        status: 'error',
        error: {
          name: 'BranchError',
          message: 'branch issue-12-flaky-retry already exists',
        },
      },
    });
    expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual([
      'branch',
    ]);
    expect(runtime.describe!().state.stateId).toBe('reportedChildFailure');
    await runtime.dispose();
  });

  // BRANCH's `refused` is a declared failure terminal (DR-048), so the real
  // bridge rejects DEV's actor with BRANCH's own result and DEV relays the
  // Coder's report as its failure evidence without starting CODE.
  it('relays a BRANCH refusal terminal through the error path', async () => {
    const refused = {
      status: 'refused',
      coderOutput: 'The delivery remote points to a different GitHub repository. No branch was created.',
    };
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Deliver issue #12 through a pull request.',
        },
      ],
      judges: [{ guard: 'codeViaPullRequest' }],
      children: [failedTerminalChild('branch', 'refused', refused)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Fix #12.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(CHILD_FAILURE_DESCRIPTION);
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'branch', status: 'ok', output: refused },
    });
    expect(host.childRequests).toHaveLength(1);
    await runtime.dispose();
  });

  it.each((['branched', 'continued'] as const).flatMap((status) => [
    { status, defect: 'a missing summary', incomplete: {
      status, branch: BRANCH_COMPLETE.branch, baseRevision: BASE_REVISION,
    } },
    { status, defect: 'an extra field', incomplete: {
      ...BRANCH_COMPLETE, status, coderOutput: 'Proceed despite this unexpected field.',
    } },
  ]))('relays BRANCH $status with $defect without starting a later child', async ({ incomplete }) => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Issue #12 needs a durable decision before the fix.',
        },
      ],
      judges: [{ guard: 'decideThenCodeViaPullRequest' }],
      children: [settledChild('branch', 1, incomplete)],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Resolve #12.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'branch', status: 'ok', output: incomplete },
    });
    expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual([
      'branch',
    ]);
    expect(runtime.describeDelivery!().record.milestones).toEqual([]);
    await runtime.dispose();
  });

  it('relays a PR failure terminal after branch and code succeeded', async () => {
    const stillFailing = {
      status: 'not-merged',
      reason: 'checks-failed',
      pullRequest: '34',
      pullRequestUrl: 'https://github.com/example/repo/pull/34',
    };
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Deliver issue #12 through a pull request.',
        },
      ],
      judges: [{ guard: 'codeViaPullRequest' }],
      children: [
        settledChild('branch', 1, BRANCH_COMPLETE),
        settledChild('code', 1, CODE_COMPLETE),
        failedTerminalChild('pr', 'checksFailed', stillFailing),
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Fix #12.',
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    expect(
      result.outcome === 'terminal' ? result.stateDescription : undefined,
    ).toBe(CHILD_FAILURE_DESCRIPTION);
    expect(result.outcome === 'terminal' ? result.output : undefined).toEqual({
      status: 'child-failed',
      childResult: { playbookId: 'pr', status: 'ok', output: stillFailing },
    });
    expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual([
      'branch',
      'code',
      'pr',
    ]);
    expect(runtime.describe!().state.stateId).toBe('reportedChildFailure');
    await runtime.dispose();
  });

  it('suspends on the pr child and completes from its resumed canonical result', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Deliver issue #12 through a pull request.',
        },
      ],
      judges: [{ guard: 'codeViaPullRequest' }],
      children: [
        settledChild('branch', 1, BRANCH_COMPLETE),
        settledChild('code', 1, CODE_COMPLETE),
        { state: 'suspended', childSessionId: 'pr-suspended' },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const suspended = await runtime.handleBossInput({
      text: 'Fix #12.',
      signal: new AbortController().signal,
    });
    expect(suspended.outcome).toBe('suspended');
    if (suspended.outcome !== 'suspended') {
      throw new Error('expected suspension');
    }
    expect(suspended.pendingCall.playbookId).toBe('pr');

    const resumed = await runtime.resumePlaybookCall({
      callId: suspended.pendingCall.callId,
      signal: new AbortController().signal,
      result: {
        status: 'ok',
        playbookId: 'pr',
        childSessionId: 'pr-suspended',
        output: PR_COMPLETE,
      },
    });
    expect(resumed.outcome).toBe('terminal');
    expect(resumed.outcome === 'terminal' ? resumed.output : undefined).toEqual(
      {
        status: 'complete',
        childPlaybookId: 'pr',
        childOutput: PR_COMPLETE,
      },
    );
    await runtime.dispose();
  });

  it('parks a raw nested-call rejection and scopes delivery to the next admitted request', async () => {
    const repo = await initRepository();
    await addGitHubRemote(repo);
    const branch = { ...BRANCH_COMPLETE, baseRevision: await git(repo, 'rev-parse', 'HEAD') };
    const host = await harness({
      players: [
        { status: 'ok', finalText: 'Deliver issue #12 through a pull request.' },
        { status: 'ok', finalText: 'Boss requested local work.' },
      ],
      judges: [{ guard: 'codeViaPullRequest' }, { guard: 'code' }],
      children: [
        settledChild('branch', 1, branch),
        new Error('nested CODE bridge failed'),
        { state: 'settled', result: codeSuccessResult() },
      ],
    }, repo);
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    await expect(
      runtime.handleBossInput({
        text: 'Fix #12.',
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('nested CODE bridge failed');
    expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(['branch', 'code']);
    expect(runtime.describe!().state.stateId).toBe('failed');
    const failedDelivery = runtime.describeDelivery!().record;
    expect(failedDelivery.milestones).toEqual([preparedBranchMilestone(branch)]);

    const result = await runtime.handleBossInput({
      text: 'Implement it locally only.',
      signal: new AbortController().signal,
    });
    expect(result).toMatchObject({ outcome: 'terminal', state: { stateId: 'done' } });
    expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(['branch', 'code', 'code']);
    const delivery = runtime.describeDelivery!().record;
    expect(delivery).toEqual({
      scopeId: expect.any(String),
      milestones: [reviewedCodeMilestone(true)],
      boundaryIds: [host.effectLedger.snapshot().boundaries[1]?.boundaryId],
    });
    expect(delivery.scopeId).not.toBe(failedDelivery.scopeId);
    await runtime.dispose();
  });
});
