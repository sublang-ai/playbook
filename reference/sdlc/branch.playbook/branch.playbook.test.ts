// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';
import { assertWorkflowTerminal } from '../../../scripts/test-support/workflow-contracts.mjs';

import {
  assertPlaybookEffectLedger,
  emptyPlaybookEffectLedger,
} from '../../../src/xstate-runtime.js';
import createPlaybookRuntime, {
  type PlaybookPorts,
  type PlaybookSession,
  type PlayerResult,
} from './branch.playbook.js';
import branchPlaybookRegistryEntry, {
  branchCopyPasteGuardNames,
  branchStateCountLabels,
  validateBranchOptions,
} from './branch.registry.js';
import { createRepositoryEffectCapabilities } from '../code.playbook/bin/repository-effects.js';

const BRANCH_NAME = 'issue-12-fix-retry';
const GITHUB_REPO = 'github.com/example/retry-cli';
const ISSUE_SUMMARY =
  'Issue #12: the retry loop never backs off; two comments ask for jitter.';
const BRANCHED_REPLY = {
  guard: 'branched',
  branch: BRANCH_NAME,
  issueSummary: ISSUE_SUMMARY,
} as const;
const BRANCHED_DESCRIPTION =
  'A new branch for the request was created at the current commit and checked out; the workflow returns its exact name, the exact base revision taken from repository authority, and the issue summary.';
const REFUSED_DESCRIPTION =
  "No branch was created: Coder reported the failure with its reason, and the workflow fails and reports Coder's complete result to its caller.";

type RepositoryEffect = 'unchanged' | 'branch' | 'commit' | 'worktree';

type PlayerFixture = PlayerResult & {
  readonly repositoryEffect?: RepositoryEffect;
};

interface Fixtures {
  players: PlayerFixture[];
  judges: unknown[];
  /** A partially staged tracked file and an untracked file. */
  dirty: boolean;
  branchName: string;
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
  const repo = await mkdtemp(join(tmpdir(), 'branch-authority-'));
  tempDirs.push(repo);
  await git(repo, 'init', '--quiet', '--initial-branch=main');
  await git(repo, 'config', 'user.name', 'BRANCH Authority Test');
  await git(repo, 'config', 'user.email', 'branch@example.invalid');
  await writeFile(join(repo, 'base.txt'), 'base\n', 'utf8');
  await git(repo, 'add', '--all');
  await git(repo, 'commit', '--quiet', '-m', 'base');
  await git(repo, 'remote', 'add', 'origin', `https://${GITHUB_REPO}.git`);
  return repo;
}

async function addRemoteCollision(repo: string): Promise<void> {
  const remote = await mkdtemp(join(tmpdir(), 'branch-remote-'));
  tempDirs.push(remote);
  await git(remote, 'init', '--quiet', '--bare', '--initial-branch=main');
  await git(repo, 'remote', 'set-url', 'origin', remote);
  await git(repo, 'push', '--quiet', 'origin', `HEAD:refs/heads/${BRANCH_NAME}`);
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
              throw new Error('BRANCH test effect-ledger replacement is stale');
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
                'BRANCH test logical-operation replacement is stale',
              );
            }
            logicalOperations[index] = replacement.next;
          }
          continue;
        }
        throw new Error(`unsupported BRANCH test ledger command ${command.kind}`);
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
  if (fixtures.dirty === true) {
    await writeFile(join(repo, 'base.txt'), 'staged contents\n', 'utf8');
    await git(repo, 'add', 'base.txt');
    await writeFile(join(repo, 'base.txt'), 'unstaged contents\n', 'utf8');
    await writeFile(join(repo, 'scratch.txt'), 'untracked contents\n', 'utf8');
  }
  const baseCommit = await git(repo, 'rev-parse', 'HEAD');
  const ledgerService = effectLedgerService();
  const players = [...(fixtures.players ?? [])];
  const judges = [...(fixtures.judges ?? [])];
  const playerCalls: Array<{
    playerId: string;
    prompt: string;
    resume: string | false;
    freshPrompt?: string;
  }> = [];
  const judgePrompts: string[] = [];
  const statuses: string[] = [];
  const telemetry: Array<{ topic: string; payload: unknown }> = [];
  let effectIndex = 0;
  const applyRepositoryEffect = async (
    effect: RepositoryEffect,
  ): Promise<void> => {
    effectIndex += 1;
    if (effect === 'unchanged') return;
    if (effect === 'branch') {
      // The real branching effect: a new branch at HEAD, checked out. It
      // moves only the symbolic ref, so the receipt must still prove
      // `unchanged` (DR-040 compares HEAD by OID and excludes Git
      // administrative data from the projection).
      await git(
        repo,
        'checkout',
        '--quiet',
        '-b',
        fixtures.branchName ?? BRANCH_NAME,
      );
      return;
    }
    if (effect === 'worktree') {
      await writeFile(join(repo, `effect-${effectIndex}.txt`), 'changed\n');
      return;
    }
    await git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'branching');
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
      // BRANCH owns no repository commit, so fixtures default to the
      // unchanged repository the governed disposition requires.
      const { repositoryEffect = 'unchanged', ...result } = fixture;
      await applyRepositoryEffect(repositoryEffect);
      return result;
    },
    async callCaptain() {
      throw new Error('BRANCH has no direct Captain state');
    },
    async callJudge(prompt) {
      judgePrompts.push(prompt);
      if (judges.length === 0) throw new Error('missing judge fixture');
      return JSON.stringify(judges.shift());
    },
    async callPlaybook() {
      throw new Error('BRANCH must not call another playbook');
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
      branch: {
        id: 'branch',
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
    baseCommit,
    ports,
    playerCalls,
    judgePrompts,
    statuses,
    telemetry,
    effectLedger: ledgerService,
    hostCapabilities: capabilities.branch,
  };
}

type BranchHarness = Awaited<ReturnType<typeof harness>>;

function linkedRuntime(host: BranchHarness, options: unknown = {}) {
  return createPlaybookRuntime({
    configuredOptions: options,
    hostCapabilities: host.hostCapabilities,
  });
}

function acceptedOutcomes(host: BranchHarness): unknown[] {
  return host.telemetry
    .filter(({ topic }) => topic === 'playbook.trace')
    .map(({ payload }) => payload as { type?: string; payload?: unknown })
    .filter(({ type }) => type === 'outcome.accepted')
    .map(({ payload }) => payload);
}

function receiptClassifications(host: BranchHarness): readonly (string | undefined)[] {
  return host.effectLedger
    .snapshot()
    .boundaries.map(({ physicalReceipt }) => physicalReceipt?.classification);
}

function rootSession(ports: PlaybookPorts): PlaybookSession {
  return {
    sessionId: '40000000-0000-4000-8000-000000000001',
    playbookId: 'branch',
    rootSessionId: '40000000-0000-4000-8000-000000000001',
    depth: 0,
    roleBindings: {
      coder: { playerId: 'dev.coder', promptIdentity: 'GPT-5.6 Sol' },
    },
    ports,
  };
}

describe('linked BRANCH runtime', () => {
  it('labels only the branching round BRANCH itself owns', () => {
    expect(branchStateCountLabels).toEqual({ createBranch: 'branching round' });
    expect(branchCopyPasteGuardNames).toEqual(['branched']);
  });

  it('advertises the schema-3 local-role manifest', async () => {
    const host = await harness();
    expect(branchPlaybookRegistryEntry).toMatchObject({
      id: 'branch',
      command: 'branch',
      artifactSchema: 3,
      runtimeProfile: {
        kind: 'shared-factory',
        compat: { artifactSchema: 3, runtimeAbi: 1 },
      },
      requiredRoleIds: ['coder'],
      concurrentRoleSets: [],
    });
    expect(branchPlaybookRegistryEntry.runtimeProfile.compat).toBe(
      createPlaybookRuntime.compat,
    );
    expect(validateBranchOptions(undefined)).toEqual({});
    expect(() => validateBranchOptions({ extra: 1 })).toThrow(
      'captain.options.playbooks.branch.options.extra',
    );
    expect(
      branchPlaybookRegistryEntry.createRuntime(
        validateBranchOptions({}),
        host.hostCapabilities,
      ),
    ).toBeDefined();
    expect(() => linkedRuntime(host, { cwd: host.repo })).toThrow(
      /runtime options\.cwd is not declared/,
    );
  });

  it.each<{
    tree: string;
    dirty: boolean;
    nested?: boolean;
    request?: string;
    branchName?: string;
    issueSummary?: string;
  }>([
    { tree: 'a clean tree', dirty: false },
    { tree: 'the same clean tree on nested entry', dirty: false, nested: true },
    { tree: 'a tree with staged, unstaged, and untracked changes', dirty: true },
    {
      tree: 'a clean tree with no issue named',
      dirty: false,
      request: 'Add jitter to CLI retries.\nKeep the CLI stable.',
      branchName: 'jitter-cli-retries',
      issueSummary: 'Add jitter to CLI retries while preserving CLI behavior.',
    },
  ])(
    'branches under an unchanged receipt over $tree and returns the receipt-observed base revision',
    async ({
      dirty,
      nested = false,
      request = `Fix #12 for ${GITHUB_REPO} against main.\nKeep the CLI stable.`,
      branchName = BRANCH_NAME,
      issueSummary = ISSUE_SUMMARY,
    }) => {
      const candidate = { guard: 'branched', branch: branchName, issueSummary };
      const host = await harness({
        dirty,
        branchName,
        players: [
          {
            status: 'ok',
            finalText:
              `Created and checked out ${branchName} from the current commit.\n${issueSummary}`,
            resumeToken: 'coder-1',
            repositoryEffect: 'branch',
          },
        ],
        judges: [candidate],
      });
      const runtime = linkedRuntime(host);
      const session = rootSession(host.ports);
      const parentId = '50000000-0000-4000-8000-000000000002';
      await runtime.init(nested ? {
        ...session, rootSessionId: parentId, parentSessionId: parentId,
        parentCallId: 'issue-triage', depth: 1,
      } : session);

      const status = await git(host.repo, 'status', '--porcelain=v1');
      expect(status).toBe(dirty ? 'MM base.txt\n?? scratch.txt' : '');
      const index = await git(host.repo, 'ls-files', '--stage');
      expect(await git(host.repo, 'show', ':base.txt')).toBe(
        dirty ? 'staged contents' : 'base',
      );
      const worktreePaths = dirty ? ['base.txt', 'scratch.txt'] : ['base.txt'];
      const contents = await Promise.all(
        worktreePaths.map((path) => readFile(join(host.repo, path))),
      );
      const refs = (await git(host.repo, 'show-ref')).split('\n');

      const result = await runtime.handleBossInput({
        text: request,
        signal: new AbortController().signal,
      });

      expect(result.outcome).toBe('terminal');
      assertWorkflowTerminal('branch', result);
      if (result.outcome !== 'terminal') throw new Error('expected terminal');
      expect(result.stateDescription).toBe(BRANCHED_DESCRIPTION);
      // DR-048: the reached final state's compiled kind is the run's
      // published outcome, read from the artifact rather than any reply.
      expect(result.terminal).toEqual({
        stateId: 'branched',
        kind: 'success',
        description: BRANCHED_DESCRIPTION,
      });
      // DR-045: the base revision is the unchanged receipt's observed HEAD —
      // the judge reply named no revision, so only the receipt can supply it.
      expect(result.output).toEqual({
        status: 'branched',
        branch: branchName,
        baseRevision: host.baseCommit,
        issueSummary,
      });
      expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(
        branchName,
      );
      expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(host.baseCommit);
      expect((await git(host.repo, 'show-ref')).split('\n').sort()).toEqual(
        [...refs, `${host.baseCommit} refs/heads/${branchName}`].sort(),
      );
      expect(await git(host.repo, 'status', '--porcelain=v1')).toBe(status);
      expect(await git(host.repo, 'ls-files', '--stage')).toBe(index);
      expect(
        await Promise.all(
          worktreePaths.map((path) => readFile(join(host.repo, path))),
        ),
      ).toEqual(contents);
      expect(host.playerCalls).toHaveLength(1);
      // The port receives the canonical local role id; the host binding maps
      // it to the stable `dev.coder` player.
      expect(host.playerCalls[0]).toMatchObject({
        playerId: 'coder',
        resume: false,
      });
      const prompt = host.playerCalls[0]?.prompt;
      expect(prompt).toContain(
        `> Original request: ${request.replaceAll('\n', '\n> ')}`,
      );
      expect(prompt).toContain(
        '`gh repo view HOST/OWNER/REPO --json nameWithOwner,defaultBranchRef`',
      );
      expect(prompt).toContain(
        'resolve a bare issue number in the confirmed repository with `--repo`',
      );
      expect(prompt).not.toContain('Output shall include');
      // The judge is asked for the guard and the two semantic fields only;
      // the effect-owned base revision is named as runtime-supplied.
      expect(host.judgePrompts).toHaveLength(1);
      expect(host.judgePrompts[0]).toContain(
        '{ "guard": "branched", "branch": <exact branch name>, "issueSummary": <concise summary of the issue and its comments, or of the request when no issue is named> }',
      );
      expect(host.judgePrompts[0]).toContain('`baseRevision` (effect-owned)');
      expect(host.judgePrompts[0]).toContain('`coderOutput` (presentation-owned)');
      expect(host.statuses).toContain('→ branched');
      expect(acceptedOutcomes(host)).toEqual([
        {
          source: 'createBranch',
          target: 'branched',
          acceptedOutcome: 'branched',
        },
      ]);
      expect(receiptClassifications(host)).toEqual(['unchanged']);
      expect(host.effectLedger.snapshot().boundaries[0]).toMatchObject({
        semanticCandidate: candidate,
        physicalReceipt: { after: { head: host.baseCommit } },
      });
      expect(host.effectLedger.snapshot().logicalOperations).toEqual([]);
      const view = runtime.describe!();
      expect(view.state.stateId).toBe('branched');
      expect(view.stateDescription).toBe(BRANCHED_DESCRIPTION);
      await runtime.dispose();
    },
  );

  it.each<{
    obstacle: string;
    request?: string;
    report: string;
    collision?: 'local' | 'remote';
  }>([
    {
      obstacle: 'unauthenticated gh',
      report: 'GitHub CLI has no authenticated account for github.com.\nI created no branch.',
    },
    {
      obstacle: 'a repository mismatch',
      request: 'Fix #12 for github.com/example/another-repo against main.',
      report: `The delivery remote points to ${GITHUB_REPO}, but the request names github.com/example/another-repo.\nI created no branch.`,
    },
    {
      obstacle: 'a default-base mismatch',
      request: `Fix #12 for ${GITHUB_REPO} against stable.`,
      report: `The request names stable, but the default branch for ${GITHUB_REPO} is main.\nI created no branch.`,
    },
    {
      obstacle: 'an unreadable issue',
      request: `Fix the retry bug described at https://${GITHUB_REPO}/issues/12`,
      report: 'GitHub denied access to issue #12 and its comments.\nNo branch was created.',
    },
    {
      obstacle: 'a local branch collision',
      report: `The local branch ${BRANCH_NAME} already exists.\nNo branch was created.`,
      collision: 'local',
    },
    {
      obstacle: 'a remote branch collision',
      report: `Origin already has the branch ${BRANCH_NAME}.\nNo branch was created.`,
      collision: 'remote',
    },
  ])("refuses $obstacle and relays Coder's complete report", async ({
    request = 'Fix #12.',
    report,
    collision,
  }) => {
    const host = await harness({
      players: [{ status: 'ok', finalText: report, resumeToken: 'coder-1' }],
      judges: [{ guard: 'refused' }],
    });
    if (collision === 'local') await git(host.repo, 'branch', BRANCH_NAME);
    if (collision === 'remote') await addRemoteCollision(host.repo);
    const refs = await git(host.repo, 'show-ref');
    const remoteRefs = collision === 'remote'
      ? await git(host.repo, 'ls-remote', '--heads', 'origin')
      : undefined;
    if (collision === 'local') {
      expect(refs).toContain(`${host.baseCommit} refs/heads/${BRANCH_NAME}`);
    }
    if (collision === 'remote') {
      expect(refs).not.toContain(`refs/heads/${BRANCH_NAME}`);
      expect(remoteRefs).toContain(`${host.baseCommit}\trefs/heads/${BRANCH_NAME}`);
    }
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: request,
      signal: new AbortController().signal,
    });

    expect(result.outcome).toBe('terminal');
    assertWorkflowTerminal('branch', result);
    if (result.outcome !== 'terminal') throw new Error('expected terminal');
    expect(result.stateDescription).toBe(REFUSED_DESCRIPTION);
    expect(result.terminal).toEqual({
      stateId: 'refused',
      kind: 'failure',
      description: REFUSED_DESCRIPTION,
    });
    // The verbatim report is runtime-owned: the judge reply carried the
    // guard alone and the player's canonical final text fills the field.
    expect(result.output).toEqual({ status: 'refused', coderOutput: report });
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(host.baseCommit);
    expect(await git(host.repo, 'show-ref')).toBe(refs);
    if (collision === 'remote') {
      expect(await git(host.repo, 'ls-remote', '--heads', 'origin')).toBe(remoteRefs);
    }
    expect(host.playerCalls).toHaveLength(1);
    expect(host.playerCalls[0]?.prompt).toContain(`> Original request: ${request}`);
    expect(host.judgePrompts).toHaveLength(1);
    expect(host.judgePrompts[0]).toContain('{ "guard": "refused" }');
    expect(host.statuses).toContain('→ refused');
    expect(acceptedOutcomes(host)).toEqual([
      { source: 'createBranch', target: 'refused', acceptedOutcome: 'refused' },
    ]);
    expect(receiptClassifications(host)).toEqual(['unchanged']);
    expect(runtime.describe!().state.stateId).toBe('refused');
    await runtime.dispose();
  });

  // Under BRANCH's all-`unchanged` authority, any repository delta during the
  // branching call — a commit or a bare worktree edit alike — is change the
  // declared disposition cannot own, so it classifies as foreign and parks.
  it.each([
    ['commit', 'concurrent-or-foreign-change'],
    ['worktree', 'concurrent-or-foreign-change'],
  ] as const)(
    'parks a branching call that mutates the repository (%s) as unresolved',
    async (repositoryEffect, classification) => {
      const host = await harness({
        players: [
          {
            status: 'ok',
            finalText: `Created ${BRANCH_NAME} and touched files.`,
            repositoryEffect,
          },
        ],
        judges: [BRANCHED_REPLY],
      });
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));

      const result = await runtime.handleBossInput({
        text: 'Fix #12.',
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
      expect(receiptClassifications(host)).toEqual([classification]);
      expect(acceptedOutcomes(host)).toEqual([]);
      expect(host.statuses).not.toContain('→ branched');
      await runtime.dispose();
    },
  );

  it('rejects a judge-authored base revision instead of trusting prose', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: `Created ${BRANCH_NAME} from deadbeef.`,
          resumeToken: 'coder-1',
          repositoryEffect: 'branch',
        },
      ],
      // The candidate may carry only the guard plus semantic-owned fields; a
      // judge-supplied baseRevision is a structural error, and the one
      // corrective adjudication repeats it, so no outcome is accepted.
      judges: [
        { ...BRANCHED_REPLY, baseRevision: 'deadbeef' },
        { ...BRANCHED_REPLY, baseRevision: 'deadbeef' },
      ],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: 'Fix #12.',
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({
      outcome: 'failed',
      state: { stateId: 'failed' },
    });
    expect(host.playerCalls).toHaveLength(1);
    expect(host.judgePrompts).toHaveLength(2);
    expect(acceptedOutcomes(host)).toEqual([]);
    expect(host.statuses).not.toContain('→ branched');
    // The receipt proves `unchanged`, so the unresolved adjudication is an
    // ordinary retryable failure rather than a parked effect envelope.
    expect(receiptClassifications(host)).toEqual(['unchanged']);
    expect(runtime.unresolvedEffectEnvelopes?.()).toEqual([]);
    expect(runtime.describe?.().actions.map(({ id }) => id)).toEqual([
      'retry:START_BRANCH',
    ]);
    await runtime.dispose();
  });

  it.each([true, false])(
    'asks Boss once about the destination and continues the original request (resumed=%s)',
    async (resumed) => {
      const alternateRepo = 'github.com/example/retry-cli-mirror';
      const request = `Fix #12 for ${GITHUB_REPO} or ${alternateRepo}.`;
      const question = `Which repository should receive the branch for issue #12, ${GITHUB_REPO} or ${alternateRepo}?`;
      const answer = `Use ${GITHUB_REPO} against main.`;
      const host = await harness({
        players: [
          {
            status: 'ok',
            finalText: question,
            ...(resumed ? { resumeToken: 'coder-question' } : {}),
          },
          {
            status: 'ok',
            finalText: `Created and checked out ${BRANCH_NAME}.\n${ISSUE_SUMMARY}`,
            resumeToken: 'coder-branched',
            repositoryEffect: 'branch',
          },
        ],
        judges: [
          { guard: 'needsBossReply' },
          { type: 'BOSS_REPLY' },
          BRANCHED_REPLY,
        ],
      });
      await git(host.repo, 'remote', 'add', 'mirror', `https://${alternateRepo}.git`);
      const refs = await git(host.repo, 'show-ref');
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));

      const parked = await runtime.handleBossInput({
        text: request,
        signal: new AbortController().signal,
      });
      expect(parked.outcome).toBe('quiescent');
      expect(parked.state.stateId).toBe('awaitBossReply');
      expect(host.playerCalls).toHaveLength(1);
      expect(host.playerCalls[0]?.prompt).toContain(
        'If the destination, issue, or work is ambiguous, ask Boss one specific question before creating anything.',
      );
      expect(host.playerCalls[0]?.prompt).toContain(`> Original request: ${request}`);
      expect(runtime.exportSnapshot!()?.pendingBossQuestions).toEqual([
        {
          questionId: 'createBranch',
          asker: { kind: 'role', roleId: 'coder' },
          question,
          sourceItem: 'BRANCH-1',
        },
      ]);
      expect(host.statuses.filter((status) => status.includes(question))).toEqual([
        `coder asks: ${question}`,
      ]);
      expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
      expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(host.baseCommit);
      expect(await git(host.repo, 'show-ref')).toBe(refs);
      expect(acceptedOutcomes(host)).toEqual([
        {
          source: 'createBranch',
          target: 'awaitBossReply',
          acceptedOutcome: 'needsBossReply',
        },
      ]);
      // The Coder question is governed `unchanged`, not `deferred`: no
      // checkpoint-bound logical operation opens for it.
      expect(host.effectLedger.snapshot().logicalOperations).toEqual([]);
      expect(receiptClassifications(host)).toEqual(['unchanged']);

      const result = await runtime.handleBossInput({
        text: answer,
        signal: new AbortController().signal,
      });

      expect(result.outcome).toBe('terminal');
      assertWorkflowTerminal('branch', result);
      if (result.outcome !== 'terminal') throw new Error('expected terminal');
      expect(result.output).toEqual({
        status: 'branched',
        branch: BRANCH_NAME,
        baseRevision: host.baseCommit,
        issueSummary: ISSUE_SUMMARY,
      });
      expect(host.playerCalls.map(({ resume }) => resume)).toEqual([
        false,
        resumed ? 'coder-question' : false,
      ]);
      const prompt = host.playerCalls[1]!.prompt;
      expect(prompt).toContain(`Boss ⟶\n${answer}`);
      expect(prompt).toContain(`> Original request: ${request}`);
      expect(prompt.split(request)).toHaveLength(2);
      expect(prompt.includes(`? ⟶\n${question}`)).toBe(
        !resumed,
      );
      const full = host.playerCalls[1]!.freshPrompt ?? prompt;
      expect(full).toContain(`? ⟶\n${question}`);
      expect(full).toContain(`> Original request: ${request}`);
      expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH_NAME);
      expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(host.baseCommit);
      expect(host.statuses.filter((status) => status.includes(question))).toEqual([
        `coder asks: ${question}`,
      ]);
      expect(host.statuses).toContain('→ branched');
      expect(acceptedOutcomes(host)).toEqual([
        {
          source: 'createBranch',
          target: 'awaitBossReply',
          acceptedOutcome: 'needsBossReply',
        },
        {
          source: 'createBranch',
          target: 'branched',
          acceptedOutcome: 'branched',
        },
      ]);
      // The answer continuation is its own separately governed unchanged
      // boundary that keeps the original baseline.
      expect(receiptClassifications(host)).toEqual(['unchanged', 'unchanged']);
      expect(host.effectLedger.snapshot().logicalOperations).toEqual([]);
      await runtime.dispose();
    },
  );

  it('restarts a failed branching call with fresh caller context', async () => {
    const host = await harness({
      players: [
        { status: 'error', error: 'coder transport failed' },
        {
          status: 'ok',
          finalText: `Created and checked out ${BRANCH_NAME}.\n${ISSUE_SUMMARY}`,
          resumeToken: 'coder-restarted',
          repositoryEffect: 'branch',
        },
      ],
      // The stopped Coder call is parked open, so the failure state takes no
      // deterministic entry (PBRT-2): the classifier selects the fresh entry
      // past it, then the restarted Coder's adjudication follows.
      judges: [{ type: 'START_BRANCH' }, BRANCHED_REPLY],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const failed = await runtime.handleBossInput({
      text: 'Branch for the old issue.',
      signal: new AbortController().signal,
    });
    expect(failed.outcome).toBe('failed');
    expect(runtime.describe!().lastError).toMatchObject({
      message: 'coder transport failed',
    });
    expect(runtime.describe!().actions.map(({ id }) => id)).toEqual([
      'retry:START_BRANCH',
    ]);

    const completed = await runtime.handleBossInput({
      text: 'Fix #12 instead.',
      signal: new AbortController().signal,
    });
    expect(host.judgePrompts[0]).toContain('Call parked open: ');
    expect(host.judgePrompts[0]).toContain('{ "type": "CONTINUE_CALL" }');
    expect(completed.outcome).toBe('terminal');
    assertWorkflowTerminal('branch', completed);
    expect(completed.outcome === 'terminal' ? completed.output : undefined).toEqual({
      status: 'branched',
      branch: BRANCH_NAME,
      baseRevision: host.baseCommit,
      issueSummary: ISSUE_SUMMARY,
    });
    expect(host.playerCalls[1]?.prompt).toContain(
      '> Original request: Fix #12 instead.',
    );
    expect(host.playerCalls[1]?.prompt).not.toContain('old issue');
    expect(runtime.describe!().lastError).toBeUndefined();
    await runtime.dispose();
  });

  // DR-063: the compiled machine keeps a JSON-safe `{ name, message }`
  // record as its `lastError`, not the value the Coder's call threw, and the
  // runtime still publishes the cause it decided for that failure.
  it.each([
    ['a rejected Coder port', 'reject'],
    ['a non-`ok` Coder result', 'error'],
  ] as const)(
    'publishes %s as `player-failed` naming the Coder role and its player',
    async (_label, failure) => {
      const host = await harness();
      const failedStatusData: unknown[] = [];
      const ports: PlaybookPorts = {
        ...host.ports,
        async callPlayer() {
          if (failure === 'reject') throw new Error('coder is down');
          return { status: 'error', error: 'coder is down' };
        },
        async emitStatus(message, data) {
          host.statuses.push(message);
          if (message.startsWith('◆ workflow failed')) failedStatusData.push(data);
        },
      };
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(ports));

      const settled = await runtime
        .handleBossInput({
          text: 'Fix #12.',
          signal: new AbortController().signal,
        })
        .then(
          (result) => ({ result }),
          (rejection: unknown) => ({ rejection }),
        );

      const cause = {
        code: 'player-failed',
        evidence: {
          roleId: 'coder',
          playerId: 'dev.coder',
          error: { name: 'Error', message: 'coder is down' },
        },
      };
      // A thrown port is a control-plane error, so that boundary rejects; a
      // non-`ok` result settles `failed` and carries the cause itself.
      if (failure === 'reject') {
        expect(settled).toMatchObject({
          rejection: { message: 'coder is down' },
        });
      } else {
        expect(settled).toMatchObject({
          result: { outcome: 'failed', error: { cause } },
        });
      }
      const view = runtime.describe!();
      expect(view.state.stateId).toBe('failed');
      expect(view.lastError).toMatchObject({
        name: 'Error',
        message: 'coder is down',
        cause,
      });
      expect(failedStatusData).toMatchObject([{ lastError: { cause } }]);
      const snapshot = runtime.exportSnapshot!()!;
      expect(snapshot.machine).toMatchObject({
        context: { lastError: { name: 'Error', message: 'coder is down', cause } },
      });
      await runtime.dispose();
    },
  );
});
