// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertWorkflowTerminal } from '../../../scripts/test-support/workflow-contracts.mjs';

import {
  assertPlaybookEffectLedger,
  emptyPlaybookEffectLedger,
  PLAYER_FINISH_INSTRUCTION,
} from '../../../src/xstate-runtime.js';
import createPlaybookRuntime, {
  type PlaybookCallRequest,
  type PlaybookCallStart,
  type PlaybookPorts,
  type PlaybookRuntime,
  type PlaybookRuntimeSnapshot,
  type PlaybookSession,
  type PlayerResult,
} from './pr.playbook.js';
import prPlaybookRegistryEntry, {
  prCopyPasteGuardNames,
  prStateCountLabels,
  validatePrOptions,
} from './pr.registry.js';
import { createRepositoryEffectCapabilities } from '../code.playbook/bin/repository-effects.js';

// Every test drives the real linked runtime against a fresh temporary Git
// repository with a bare "origin" remote. Git uses that repository through
// a local SSH transport, and shims for gh and sleep keep all polling local.
vi.setConfig({ testTimeout: 60_000 });

const REPOSITORY = 'github.com/acme/widgets';
const REPOSITORY_URL = `https://${REPOSITORY}`;
const PULL_REQUEST_URL = `${REPOSITORY_URL}/pull/12`;
const BRANCH = 'issue-12-fix-retry';
const OPENED = {
  guard: 'opened',
  pullRequest: '12',
  pullRequestUrl: PULL_REQUEST_URL,
  pullRequestRepository: REPOSITORY,
  pullRequestBase: 'main',
  deliveryBranch: BRANCH,
  mergePolicy: 'repository',
} as const;
const CALLER_INPUT = [
  'Original request: fix #12 — the retry loop gives up after one attempt.',
  'Issue summary: retries must back off three times before failing.',
  `Branch: ${BRANCH}`,
].join('\n');
const ACTIONABLE_REPORT =
  'CI check retry-integration failed: the retry loop sleeps after the last attempt. Skip that final sleep.';
const BLOCKED_REPORT =
  'GitHub did not establish passing checks on the pinned delivery. No repository remedy can be established.';
const RETRY_REPORT = 'GitHub is reachable again and the checks on this exact head are still pending.';
const ORIGINAL_IR = 'specs/intents/042-retry-with-backoff.md';
const VERIFICATION_COMMAND = 'test -s retry.txt';
const VERIFICATION_RESULT = `Verification: ${VERIFICATION_COMMAND} PASS`;

const MERGED_DESCRIPTION =
  'The pull request is merged and the local default branch was fast-forwarded to the merged head.';

type RepositoryEffect = 'publish' | 'unchanged' | 'commit' | 'worktree';

type PlayerFixture = PlayerResult & {
  readonly repositoryEffect?: RepositoryEffect;
};

type ChildFixture =
  | PlaybookCallStart
  | Error
  | ((request: PlaybookCallRequest) => Promise<PlaybookCallStart | Error>);

interface Fixtures {
  players: PlayerFixture[];
  judges: unknown[];
  children: ChildFixture[];
}

type CheckRollup = 'SUCCESS' | 'FAILURE' | 'PENDING' | null;

type CheckObservation =
  | 'network failure'
  | 'query failure'
  | {
      repositoryUrl?: string;
      number?: number;
      url?: string;
      base?: string;
      headRepositoryUrl?: string;
      branch?: string;
      head?: string;
      rollupHead?: string;
      rollup?: CheckRollup;
      requiredCheck?: 'branch protection' | 'ruleset';
      reviewRequired?: boolean;
      blocked?: boolean;
      checks?: { name: string; isRequired: boolean }[];
      checkCount?: number;
      checksNext?: string;
      rulesNext?: string;
      after?: string;
    };

function checkReply(observation: CheckObservation, currentHead: string) {
  if (observation === 'network failure') return observation;
  const {
    repositoryUrl = REPOSITORY_URL,
    number = 12,
    url = PULL_REQUEST_URL,
    base = 'main',
    headRepositoryUrl = REPOSITORY_URL,
    branch = BRANCH,
    head = currentHead,
    rollupHead = head,
    rollup = 'SUCCESS',
    requiredCheck,
    reviewRequired = false,
    blocked = requiredCheck !== undefined || reviewRequired,
    checks = [{ name: 'lint', isRequired: false }],
    checkCount = checks.length,
    checksNext = null,
    rulesNext = null,
  } = observation === 'query failure' ? {} : observation;
  const reviewRule = { type: 'PULL_REQUEST', parameters: {} };
  const rules = rulesNext === null ? [] : Array.from({ length: 100 }, () => reviewRule);
  if (reviewRequired) rules.push(reviewRule);
  if (requiredCheck === 'ruleset') {
    rules.push({
      type: 'REQUIRED_STATUS_CHECKS',
      parameters: { requiredStatusChecks: [{ context: 'ci', integrationId: null }] },
    });
  }
  return JSON.stringify({
    ...(observation === 'query failure'
      ? { errors: [{ message: 'repository query failed' }] }
      : {}),
    data: {
      repository: {
        url: repositoryUrl,
        pullRequest: {
          number,
          url,
          state: 'OPEN',
          baseRefName: base,
          headRepository: { url: headRepositoryUrl },
          headRefName: branch,
          headRefOid: head,
          commits: {
            nodes: [{
              commit: {
                oid: rollupHead,
                statusCheckRollup: rollup === null
                  ? null
                  : {
                      state: rollup,
                      contexts: {
                        totalCount: checkCount,
                        nodes: checks,
                        pageInfo: { hasNextPage: checksNext !== null, endCursor: checksNext },
                      },
                    },
              },
            }],
          },
          baseRef: {
            refUpdateRule: requiredCheck === 'branch protection'
              ? { requiredStatusCheckContexts: ['ci'] }
              : null,
            rules: {
              nodes: rules,
              pageInfo: { hasNextPage: rulesNext !== null, endCursor: rulesNext },
            },
          },
          mergeStateStatus: blocked ? 'BLOCKED' : 'CLEAN',
        },
      },
    },
  });
}

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];
const ORIGINAL_ENV = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
  GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND,
  GIT_SSH_VARIANT: process.env.GIT_SSH_VARIANT,
};

afterEach(async () => {
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await Promise.all(
    tempDirs.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function git(repo: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(
    'git',
    ['-c', 'commit.gpgsign=false', ...args],
    { cwd: repo, encoding: 'utf8' },
  );
  return stdout.trim();
}

async function readLines(path: string): Promise<string[]> {
  try {
    return (await readFile(path, 'utf8')).split('\n').filter((line) => line !== '');
  } catch {
    return [];
  }
}

async function writeExecutable(path: string, body: string): Promise<void> {
  await writeFile(path, body, 'utf8');
  await chmod(path, 0o755);
}

// A working repository on the feature branch with one reviewed commit past
// `main`, and a bare remote holding `main` — the state CODE leaves for PR.
async function initRepository(): Promise<{
  root: string;
  repo: string;
  remote: string;
}> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pr-delivery-')));
  tempDirs.push(root);
  const remote = join(root, 'origin.git');
  const repo = join(root, 'work');
  await mkdir(repo);
  await git(root, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
  await git(repo, 'init', '--quiet', '--initial-branch=main');
  await git(repo, 'config', 'user.name', 'PR Delivery Test');
  await git(repo, 'config', 'user.email', 'pr@example.invalid');
  await writeFile(join(repo, 'base.txt'), 'base\n', 'utf8');
  await git(repo, 'add', '--all');
  await git(repo, 'commit', '--quiet', '-m', 'base');
  await git(repo, 'remote', 'add', 'origin', remote);
  await git(repo, 'push', '--quiet', '-u', 'origin', 'main');
  await git(repo, 'checkout', '--quiet', '-b', BRANCH);
  await writeFile(join(repo, 'retry.txt'), 'retry three times\n', 'utf8');
  await git(repo, 'add', '--all');
  await git(repo, 'commit', '--quiet', '-m', 'Retry three times before failing');
  return { root, repo, remote };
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
              throw new Error('PR test effect-ledger replacement is stale');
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
              throw new Error('PR test logical-operation replacement is stale');
            }
            logicalOperations[index] = replacement.next;
          }
          continue;
        }
        throw new Error(`unsupported PR test ledger command ${command.kind}`);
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

// The fake GitHub merge performs, against the temporary remote, what
// `gh pr merge --merge --delete-branch --match-head-commit` does: it refuses
// a moved head, merges the branch into `main` with a merge commit, switches
// the local checkout to `main` (left behind, as gh leaves it when its own
// fast-forward is only a warning), and deletes the local and remote branch.
function successfulMergeScript(repo: string, remote: string): string {
  return [
    '#!/bin/sh',
    'set -e',
    `[ "$(git rev-parse --show-toplevel)" = '${repo}' ] || { echo 'fake gh: wrong worktree' >&2; exit 70; }`,
    '[ "$6" = "$(git rev-parse HEAD)" ] || { echo "fake gh: head moved" >&2; exit 1; }',
    'branch=$(git rev-parse --abbrev-ref HEAD)',
    'scratch=$(mktemp -d)',
    `git clone -q '${remote}' "$scratch"`,
    'git -C "$scratch" -c user.name=GitHub -c user.email=noreply@github.invalid merge -q --no-ff -m "Merge pull request #12 from acme/$branch" "origin/$branch"',
    'git -C "$scratch" push -q origin HEAD:main',
    'rm -rf "$scratch"',
    'git checkout -q main',
    'git branch -q -D "$branch"',
    'git push -q origin --delete "$branch"',
    `echo MERGED > '${repo}/../control/pr.state'`,
    '',
  ].join('\n');
}

const REFUSED_MERGE_SCRIPT = [
  '#!/bin/sh',
  "echo 'X Pull request acme/widgets#12 is not mergeable: the base branch requires a review.' >&2",
  'exit 1',
  '',
].join('\n');

async function harness(fixtures: Partial<Fixtures> = {}) {
  const { root, repo, remote } = await initRepository();
  const control = join(root, 'control');
  const shim = join(root, 'bin');
  await mkdir(control);
  await mkdir(shim);
  await writeExecutable(
    join(shim, 'test-ssh'),
    [
      '#!/bin/sh',
      '[ "$1" = "git@github.com" ] || exit 64',
      'case "$2" in',
      `  "git-upload-pack 'acme/widgets.git'") exec git-upload-pack '${remote}' ;;`,
      `  "git-receive-pack 'acme/widgets.git'")`,
      `    printf 'push\\n' >> '${control}/push.log'`,
      `    exec git-receive-pack '${remote}' ;;`,
      '  *) exit 64 ;;',
      'esac',
      '',
    ].join('\n'),
  );
  await writeExecutable(
    join(shim, 'gh'),
    [
      '#!/bin/sh',
      '# Fake GitHub CLI for the PR conformance suite: records every call with',
      '# its working directory and answers from the control files the harness',
      '# wrote. It never reaches GitHub.',
      `control='${control}'`,
      'case "$1 $2" in',
      "  'api graphql')",
      '    case " $* " in',
      "      *' --jq '*|*' -q '*) exit 64 ;;",
      "      *' --hostname github.com -f owner=acme -f name=widgets -F number=12 -f query='*) ;;",
      '      *) exit 64 ;;',
      '    esac',
      `    remote_head=$(git --git-dir='${remote}' rev-parse --verify 'refs/heads/${BRANCH}') || exit 64`,
      '    case "$*" in',
      "      *commits*) ;;",
      '      *)',
      `        printf '%s\\t%s\\n' "$(pwd -P)" 'api graphql (publication)' >> "$control/gh.log"`,
      '        head=$remote_head',
      '        if [ -f "$control/head.oid" ]; then',
      '          head=$(cat "$control/head.oid") || exit 64',
      '          if [ -f "$control/head.count" ]; then',
      '            count=$(cat "$control/head.count") || exit 64',
      '            if [ "$count" -le 1 ]; then rm "$control/head.oid" "$control/head.count"',
      '            else printf "%s\\n" "$((count - 1))" > "$control/head.count"; fi',
      '          fi',
      '        fi',
      '        url=$(cat "$control/pr.url") || exit 64',
      '        state=$(cat "$control/pr.state") || exit 64',
      '        base=$(cat "$control/pr.base") || exit 64',
      `        printf '{"data":{"repository":{"url":"${REPOSITORY_URL}","pullRequest":{"number":12,"url":"%s","state":"%s","baseRefName":"%s","headRepository":{"url":"${REPOSITORY_URL}"},"headRefName":"${BRANCH}","headRefOid":"%s"}}}}\\n' "$url" "$state" "$base" "$head"`,
      '        exit 0 ;;',
      '    esac',
      `    printf '%s\\t%s\\n' "$(pwd -P)" 'api graphql' >> "$control/gh.log"`,
      '    shift 12 || exit 64',
      '    cursor=',
      '    while [ "$#" -gt 0 ]; do',
      '      [ "$#" -ge 2 ] && [ "$1" = "-f" ] || exit 64',
      '      cursor="${cursor:+$cursor }$2"',
      '      shift 2',
      '    done',
      "    printf 'poll %s%s\\n' \"$remote_head\" \"${cursor:+ $cursor}\" >> \"$control/wait.log\"",
      '    index=$(cat "$control/check.index")',
      '    reply=$(sed -n "${index}p" "$control/checks.jsonl")',
      '    if [ -z "$reply" ]; then',
      '      reply=$(tail -n 1 "$control/checks.jsonl")',
      '    fi',
      `    tab=$(printf '\\t')`,
      '    [ "$cursor" = "${reply%%"$tab"*}" ] || exit 64',
      '    reply=${reply#*"$tab"}',
      `    printf '%s\\n' "$((index + 1))" > "$control/check.index"`,
      '    if [ "$reply" = "network failure" ]; then',
      '      echo "fake gh: network unavailable" >&2',
      '      exit 1',
      '    fi',
      `    printf '%s\\n' "$reply"`,
      '    exit 0',
      '    ;;',
      'esac',
      `printf '%s\\t%s\\n' "$(pwd -P)" "$*" >> "$control/gh.log"`,
      'case "$1 $2" in',
      "  'repo view')",
      '    echo main; exit 0',
      '    ;;',
      "  'pr view')",
      '    case "$*" in',
      `      *'--json url'*) cat "$control/pr.url"; exit $? ;;`,
      `      *'--json state'*) cat "$control/pr.state"; exit $? ;;`,
      `      *'--json baseRefName'*) cat "$control/pr.base"; exit $? ;;`,
      '    esac',
      '    if [ -f "$control/head.oid" ]; then cat "$control/head.oid"; else git rev-parse HEAD; fi',
      '    exit 0',
      '    ;;',
      "  'pr merge')",
      '    exec sh "$control/merge.sh" "$@"',
      '    ;;',
      'esac',
      `printf 'fake gh: unexpected invocation: %s\\n' "$*" >&2`,
      'exit 64',
      '',
    ].join('\n'),
  );
  await writeExecutable(
    join(shim, 'sleep'),
    [
      '#!/bin/sh',
      '# Fake sleep: the wait scripts poll instantly; each call is recorded so a',
      '# test can assert how many polls a loop made before its bound.',
      `printf '%s\\n' "$*" >> '${control}/sleep.log'`,
      `printf 'sleep %s\\n' "$*" >> '${control}/wait.log'`,
      'exit 0',
      '',
    ].join('\n'),
  );
  const setChecks = async (...observations: CheckObservation[]): Promise<void> => {
    const head = await git(repo, 'rev-parse', 'HEAD');
    const sequence: CheckObservation[] = observations.length === 0 ? [{}] : observations;
    const replies = sequence.map((observation) => {
      const cursor = typeof observation === 'string' ? '' : observation.after ?? '';
      return `${cursor}\t${checkReply(observation, head)}`;
    });
    await writeFile(join(control, 'checks.jsonl'), `${replies.join('\n')}\n`, 'utf8');
    await writeFile(join(control, 'check.index'), '1\n', 'utf8');
  };
  const setMerge = async (script: string): Promise<void> => {
    await writeFile(join(control, 'merge.sh'), script, 'utf8');
  };
  // The branch the pull request targets, as `gh pr view` reports it.
  const setPullRequestBase = async (base: string): Promise<void> => {
    await writeFile(join(control, 'pr.base'), `${base}\n`, 'utf8');
  };
  // The pull request `gh` infers from the checked-out branch. A test changes
  // it to model a checkout that moved to another branch mid-run.
  const setInferredPullRequest = async (url: string): Promise<void> => {
    await writeFile(join(control, 'pr.url'), `${url}\n`, 'utf8');
  };
  const setObservedPullRequestHead = async (head: string, observations?: number): Promise<void> => {
    await writeFile(join(control, 'head.oid'), `${head}\n`, 'utf8');
    if (observations !== undefined) {
      await writeFile(join(control, 'head.count'), `${observations}\n`, 'utf8');
    }
  };
  await writeFile(join(control, 'pr.state'), 'OPEN\n');
  await setPullRequestBase('main');
  await setInferredPullRequest(PULL_REQUEST_URL);
  await setChecks();
  await setMerge(successfulMergeScript(repo, remote));

  process.env.PATH = `${shim}${delimiter}${ORIGINAL_ENV.PATH ?? ''}`;
  // The spawned shells and the observer's git ignore the developer's global
  // configuration (signing, push defaults), so the suite is hermetic.
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_SSH_COMMAND = 'test-ssh';
  process.env.GIT_SSH_VARIANT = 'simple';
  await git(repo, 'remote', 'set-url', '--push', 'origin', 'git@github.com:acme/widgets.git');

  const ledgerService = effectLedgerService();
  const players = [...(fixtures.players ?? [])];
  const judges = [...(fixtures.judges ?? [])];
  const children = [...(fixtures.children ?? [])];
  const playerCalls: Array<{
    playerId: string;
    prompt: string;
    resume: string | false;
  }> = [];
  const judgePrompts: string[] = [];
  const childRequests: Array<{
    callId: string;
    playbookId: string;
    text: string;
  }> = [];
  const statuses: string[] = [];
  const telemetry: Array<{ topic: string; payload: unknown }> = [];
  const applyRepositoryEffect = async (
    effect: RepositoryEffect,
  ): Promise<void> => {
    if (effect === 'unchanged') return;
    if (effect === 'publish') {
      // What PR-1 asks of Coder: push the branch with its upstream set. That
      // moves remote-tracking refs and branch configuration only.
      await git(repo, 'push', '--quiet', '-u', 'origin', BRANCH);
      return;
    }
    if (effect === 'worktree') {
      await writeFile(join(repo, 'stray.txt'), 'changed\n', 'utf8');
      return;
    }
    await git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'publication');
  };
  const ports: PlaybookPorts = {
    async callPlayer(playerId, prompt, _signal, options) {
      playerCalls.push({ playerId, prompt, resume: options.resume });
      const fixture = players.shift();
      if (fixture === undefined) throw new Error('missing player fixture');
      const { repositoryEffect = 'publish', ...result } = fixture;
      await applyRepositoryEffect(repositoryEffect);
      return result;
    },
    async callCaptain() {
      throw new Error('PR has no direct Captain state');
    },
    async callJudge(prompt) {
      judgePrompts.push(prompt);
      if (judges.length === 0) throw new Error('missing judge fixture');
      return JSON.stringify(judges.shift());
    },
    async callPlaybook(request) {
      childRequests.push(request);
      const fixture = children.shift();
      if (fixture === undefined) throw new Error('missing child fixture');
      const start = typeof fixture === 'function' ? await fixture(request) : fixture;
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
      pr: {
        id: 'pr',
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
    remote,
    control,
    ports,
    playerCalls,
    judgePrompts,
    childRequests,
    statuses,
    telemetry,
    effectLedger: ledgerService,
    hostCapabilities: capabilities.pr,
    setChecks,
    setMerge,
    setPullRequestBase,
    setInferredPullRequest,
    setObservedPullRequestHead,
    ghLog: () => readLines(join(control, 'gh.log')),
    pushLog: () => readLines(join(control, 'push.log')),
    sleepLog: () => readLines(join(control, 'sleep.log')),
    waitLog: () => readLines(join(control, 'wait.log')),
  };
}

type PrHarness = Awaited<ReturnType<typeof harness>>;

function linkedRuntime(host: PrHarness): PlaybookRuntime {
  return createPlaybookRuntime({
    configuredOptions: { cwd: host.repo },
    hostCapabilities: host.hostCapabilities,
  });
}

function acceptedOutcomes(host: PrHarness): unknown[] {
  return host.telemetry
    .filter(({ topic }) => topic === 'playbook.trace')
    .map(({ payload }) => payload as { type?: string; payload?: unknown })
    .filter(({ type }) => type === 'outcome.accepted')
    .map(({ payload }) => payload);
}

// Which script ran and how it exited. The duration and output each event also
// records (DR-106) are the shared factory's concern, verified there.
function scriptEvents(host: PrHarness): unknown[] {
  return host.telemetry
    .filter(({ topic }) => topic === 'playbook.script')
    .map(({ payload }) => {
      const { stateId, sourceItem, exitStatus } = payload as Record<
        string,
        unknown
      >;
      return { stateId, sourceItem, exitStatus };
    });
}

// The gh log records `<pwd>\t<args>`; the commands each script ran, in order.
async function ghCommands(host: PrHarness): Promise<string[]> {
  const lines = await host.ghLog();
  for (const line of lines) {
    expect(line.split('\t')[0]).toBe(host.repo);
  }
  return lines.map((line) => line.split('\t')[1]!);
}

function rootSession(ports: PlaybookPorts): PlaybookSession {
  return {
    sessionId: '40000000-0000-4000-8000-000000000001',
    playbookId: 'pr',
    rootSessionId: '40000000-0000-4000-8000-000000000001',
    depth: 0,
    roleBindings: {
      coder: { playerId: 'dev.coder', promptIdentity: 'Claude Opus 5' },
    },
    ports,
  };
}

const publishedCoder: PlayerFixture = {
  status: 'ok',
  finalText: `Pushed ${BRANCH} with upstream origin/${BRANCH} and confirmed pull request #12: ${PULL_REQUEST_URL} in ${REPOSITORY}, targeting main. The published head is current and the merge policy is repository.`,
  resumeToken: 'coder-1',
};

type Diagnosis = {
  guard: 'actionable' | 'waitAgain' | 'blocked';
  report: string;
  effect?: RepositoryEffect;
};

const actionable = { guard: 'actionable', report: ACTIONABLE_REPORT } as const;
const blocked = { guard: 'blocked', report: BLOCKED_REPORT } as const;

function diagnose(...diagnoses: Diagnosis[]): Pick<Fixtures, 'players' | 'judges'> {
  return {
    players: [
      publishedCoder,
      ...diagnoses.map(({ report, effect = 'unchanged' }, index): PlayerFixture => ({
        status: 'ok',
        finalText: report,
        resumeToken: `diagnosis-${index + 1}`,
        repositoryEffect: effect,
      })),
    ],
    judges: [OPENED, ...diagnoses.map(({ guard }) => ({ guard }))],
  };
}

function settledCode(index: number, output: unknown): PlaybookCallStart {
  return {
    state: 'settled',
    result: {
      status: 'ok',
      playbookId: 'code',
      childSessionId: `code-${index}`,
      output: output as never,
    },
  };
}

function codeComplete(lastCodeCommit: string) {
  return {
    status: 'complete',
    lastCodeCommit,
    finalEvaluatedRevision: lastCodeCommit,
    allReviewsPassed: true,
  };
}

// A CODE repair leaves a committed change and passing local verification.
// Subsequent GitHub checks can report a different failure.
async function simulateFix(
  host: PrHarness,
  {
    checksAfterFix = [{}],
    path = 'retry.txt',
    content = 'retry three times, backing off\n',
  }: { checksAfterFix?: CheckObservation[]; path?: string; content?: string } = {},
): Promise<string> {
  await writeFile(join(host.repo, path), content, 'utf8');
  await execFileAsync('sh', ['-c', VERIFICATION_COMMAND], { cwd: host.repo });
  await git(host.repo, 'add', '--', path);
  await git(host.repo, 'commit', '--quiet', '-m', `Repair ${path}`, '-m', `${ORIGINAL_IR}\n\n${VERIFICATION_RESULT}`);
  await host.setChecks(...checksAfterFix);
  return git(host.repo, 'rev-parse', 'HEAD');
}

function checksFailed(coderOutput: string) {
  return {
    status: 'not-merged',
    reason: 'checks-failed',
    pullRequest: '12',
    pullRequestUrl: PULL_REQUEST_URL,
    coderOutput,
  };
}

function remoteBranchHead(host: PrHarness) {
  return git(host.remote, 'rev-parse', `refs/heads/${BRANCH}`);
}

async function interruptScript(
  host: PrHarness,
  stateId: 'waitForChecks' | 'publishFix',
  { occurrence = 1, afterEffect = false } = {},
): Promise<PlaybookRuntimeSnapshot> {
  const runtime = linkedRuntime(host);
  const controller = new AbortController();
  let saved: PlaybookRuntimeSnapshot | undefined;
  let interruptedStep: string | undefined;
  const interrupt = () => {
    controller.abort();
    controller.signal.throwIfAborted();
  };
  await runtime.init(rootSession({
    ...host.ports,
    async recordStep(step, position) {
      if (step.kind !== 'script' || step.stateId !== stateId) return;
      if (step.result !== undefined) {
        if (step.id === interruptedStep) interrupt();
        return;
      }
      if (--occurrence !== 0) return;
      if (!position) throw new Error('missing script start position');
      saved = JSON.parse(JSON.stringify(position));
      interruptedStep = step.id;
      if (!afterEffect) interrupt();
    },
  }));
  try {
    await runtime.handleBossInput({ text: CALLER_INPUT, signal: controller.signal });
  } finally {
    await runtime.dispose();
  }
  expect(saved?.recoveryCheckpoint).toMatchObject({ stateId });
  expect(saved?.recoveryCheckpoint?.result).toBeUndefined();
  if (!saved) throw new Error('expected a saved script position');
  return saved;
}

function terminalOf(result: Awaited<ReturnType<PlaybookRuntime['handleBossInput']>>) {
  expect(result.outcome).toBe('terminal');
  assertWorkflowTerminal('pr', result);
  if (result.outcome !== 'terminal') throw new Error('expected a terminal result');
  return result;
}

describe('linked PR runtime', () => {
  it.each(['queued', 'unreadable state', 'unchanged checkout'] as const)(
    'refuses a zero-exit merge with %s', async (scenario) => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    const merge = successfulMergeScript(host.repo, host.remote);
    await host.setMerge(scenario === 'queued'
      ? '#!/bin/sh\necho "Already queued to merge" >&2\nexit 0\n'
      : scenario === 'unreadable state'
        ? `${merge}rm '${host.control}/pr.state'\n`
        : merge.replace('git checkout -q main', `echo MERGED > '${host.control}/pr.state'\nexit 0\ngit checkout -q main`));
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const result = terminalOf(await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    }));
    expect(result.output).toEqual({
      status: 'merge-unconfirmed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    expect(scriptEvents(host)).not.toContainEqual(expect.objectContaining({ stateId: 'updateLocalDefault' }));
    expect(await git(host.repo, 'branch', '--show-current')).toBe(scenario === 'unreadable state' ? 'main' : BRANCH);
    await runtime.dispose();
  });

  it('labels only the publication round PR itself owns', () => {
    expect(prStateCountLabels).toEqual({ openPullRequest: 'publication round' });
    expect(prCopyPasteGuardNames).toEqual(['opened']);
  });

  it('advertises the schema-3 local-role manifest', async () => {
    const host = await harness();
    expect(prPlaybookRegistryEntry).toMatchObject({
      id: 'pr',
      command: 'pr',
      artifactSchema: 3,
      runtimeProfile: {
        kind: 'shared-factory',
        compat: { artifactSchema: 3, runtimeAbi: 1 },
      },
      requiredRoleIds: ['coder'],
      concurrentRoleSets: [],
    });
    expect(prPlaybookRegistryEntry.intent).toContain('pull request');
    expect(prPlaybookRegistryEntry.runtimeProfile.compat).toBe(
      createPlaybookRuntime.compat,
    );
    expect(validatePrOptions(undefined)).toEqual({});
    expect(() => validatePrOptions({ cwd: '/elsewhere' })).toThrow(
      'captain.options.playbooks.pr.options.cwd',
    );
    expect(() =>
      createPlaybookRuntime({
        configuredOptions: { extra: 1 },
        hostCapabilities: host.hostCapabilities,
      }),
    ).toThrow('PR runtime options.extra is not declared');
    expect(
      prPlaybookRegistryEntry.createRuntime(
        validatePrOptions({}),
        host.hostCapabilities,
      ),
    ).toBeDefined();
  });

  it('publishes under an unchanged receipt, waits, merges, and fast-forwards the local default branch', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.stateDescription).toBe(MERGED_DESCRIPTION);
    expect(result.output).toEqual({
      status: 'merged',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      localDefaultUpdated: true,
    });
    // The port receives the canonical local role id; the host binding maps
    // it to the stable `dev.coder` player. The whole caller input is quoted.
    expect(host.playerCalls).toHaveLength(1);
    expect(host.playerCalls[0]).toMatchObject({ playerId: 'coder', resume: false });
    // The prefix pass puts the instructions first and the relay last (DR-065).
    expect(host.playerCalls[0]?.prompt.startsWith('Role: coder · Model: Claude Opus 5\n' + PLAYER_FINISH_INSTRUCTION + '\n\nPublish the branch')).toBe(true);
    expect(host.playerCalls[0]?.prompt).toContain(
      `with its reason.\n\n> Original request: ${CALLER_INPUT.replaceAll('\n', '\n> ')}`,
    );
    expect(host.playerCalls[0]?.prompt).toContain('never force-push.');
    // The judge retains exact delivery identities and policy. The receipt owns the head.
    expect(host.judgePrompts).toHaveLength(1);
    for (const field of Object.keys(OPENED).filter((key) => key !== 'guard')) {
      expect(host.judgePrompts[0]).toContain(field);
    }
    expect(host.judgePrompts[0]).toContain('`publishedHead` (effect-owned)');
    expect(host.childRequests).toEqual([]);

    // Pushing the branch changed neither HEAD nor the worktree projection:
    // the one governed boundary proves `unchanged`, and the scripts hold none.
    const ledger = host.effectLedger.snapshot();
    expect(ledger.boundaries).toHaveLength(1);
    expect(ledger.boundaries[0]).toMatchObject({
      semanticCandidate: OPENED,
      physicalReceipt: { classification: 'unchanged', after: { head: branchHead } },
    });
    expect(ledger.logicalOperations).toEqual([]);
    expect(host.statuses).toContain('→ opened');
    expect(acceptedOutcomes(host)).toEqual([
      {
        source: 'openPullRequest',
        target: 'waitForChecks',
        acceptedOutcome: 'opened',
      },
    ]);

    // The three mechanical steps ran as scripts: one status line and one
    // telemetry event each, no agent call, no adjudication.
    expect(
      host.statuses.filter((line) => line.startsWith('Executed script')),
    ).toEqual([
      'Executed script for waitForChecks (exit 0).',
      'Executed script for mergePullRequest (exit 0).',
      'Executed script for updateLocalDefault (exit 0).',
    ]);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 0 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 0 },
      { stateId: 'updateLocalDefault', sourceItem: 'PR-7', exitStatus: 0 },
    ]);
    expect(await ghCommands(host)).toEqual([
      'api graphql',
      'pr view --json url --jq .url',
      'repo view --json defaultBranchRef --jq .defaultBranchRef.name',
      `pr view ${PULL_REQUEST_URL} --json baseRefName --jq .baseRefName`,
      `pr merge --merge --delete-branch --match-head-commit ${branchHead}`,
      `pr view ${PULL_REQUEST_URL} --json state --jq .state`,
    ]);
    expect(await host.sleepLog()).toEqual([]);

    // The repository ends where the source says: default branch checked out
    // and fast-forwarded to the merged head, both branches gone.
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    const remoteMain = await git(host.repo, 'rev-parse', 'origin/main');
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(remoteMain);
    expect(await git(host.repo, 'rev-list', '--count', `${branchHead}..HEAD`)).toBe('1');
    expect(await git(host.repo, 'branch', '--list', BRANCH)).toBe('');
    expect(await git(host.repo, 'ls-remote', '--heads', 'origin', BRANCH)).toBe('');
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('mergedLocalUpdated');
    expect(view.stateDescription).toBe(MERGED_DESCRIPTION);
    await runtime.dispose();
  });

  it('runs its scripts in the host authority working directory when created through the registry', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    const runtime = prPlaybookRegistryEntry.createRuntime(
      validatePrOptions(undefined),
      host.hostCapabilities,
    );
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toMatchObject({ status: 'merged', localDefaultUpdated: true });
    // Every gh invocation ran in the governed repository, not the process cwd.
    expect((await host.ghLog()).map((line) => line.split('\t')[0])).toEqual(
      Array.from({ length: 6 }, () => host.repo),
    );
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    await runtime.dispose();
  });

  it('reports a merged pull request whose local default branch stayed behind', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    // GitHub merged, but the local default branch diverged meanwhile.
    await host.setMerge(
      successfulMergeScript(host.repo, host.remote) +
        'git -c user.name=Local -c user.email=local@example.invalid commit -q --allow-empty -m "local divergence"\n',
    );
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.stateDescription).toBe(
      'The pull request is merged, but the local default branch was not fast-forwarded to the merged head.',
    );
    expect(result.output).toEqual({
      status: 'merged',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      localDefaultUpdated: false,
    });
    expect(scriptEvents(host).at(-1)).toMatchObject({
      stateId: 'updateLocalDefault',
      sourceItem: 'PR-7',
    });
    expect((scriptEvents(host).at(-1) as { exitStatus: number }).exitStatus).not.toBe(0);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(await git(host.repo, 'rev-parse', 'HEAD')).not.toBe(
      await git(host.repo, 'rev-parse', 'origin/main'),
    );
    await runtime.dispose();
  });

  it('passes check registration after six empty observations ten seconds apart', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({ rollup: null });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toMatchObject({ status: 'merged' });
    const commands = await ghCommands(host);
    expect(commands.filter((command) => command === 'api graphql')).toHaveLength(6);
    expect(commands.at(-2)).toMatch(/^pr merge /);
    expect(commands.at(-1)).toBe(`pr view ${PULL_REQUEST_URL} --json state --jq .state`);
    expect(await host.waitLog()).toEqual([
      `poll ${branchHead}`,
      ...Array.from({ length: 5 }, () => ['sleep 10', `poll ${branchHead}`]).flat(),
    ]);
    await runtime.dispose();
  });

  it('waits for pending checks to pass on the same published head', async () => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({ rollup: 'PENDING' }, { rollup: 'SUCCESS' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    }));

    expect(result.output).toMatchObject({ status: 'merged' });
    expect((await ghCommands(host)).slice(0, 2)).toEqual(['api graphql', 'api graphql']);
    expect(await host.waitLog()).toEqual([`poll ${branchHead}`, 'sleep 10', `poll ${branchHead}`]);
    await runtime.dispose();
  });

  it.each<[string, CheckObservation]>([
    ['base repository', { repositoryUrl: 'https://github.com/acme/another' }],
    ['base branch', { base: 'release' }],
    ['head repository', { headRepositoryUrl: 'https://github.com/another/widgets' }],
    ['head branch', { branch: 'other-branch' }],
    ['head OID', { head: 'a'.repeat(40) }],
    ['PR number', { number: 13 }],
    ['PR URL', { url: `${REPOSITORY_URL}/pull/13` }],
    ['rollup commit', { rollupHead: 'a'.repeat(40) }],
    ['passing optional check with a missing required check', { requiredCheck: 'branch protection' }],
    ['network response', 'network failure'],
    ['GraphQL response', 'query failure'],
  ])('refuses success when the check observation has an invalid %s', async (_label, observation) => {
    const host = await harness({
      ...diagnose(blocked),
    });
    await host.setChecks(observation);
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    });

    expect(terminalOf(result).output).toEqual(checksFailed(BLOCKED_REPORT));
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([{ stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 }]);
    expect(await ghCommands(host)).toEqual(['api graphql']);
    expect(await host.sleepLog()).toEqual([]);
    await runtime.dispose();
  });

  it.each(['branch protection', 'ruleset'] as const)('refuses empty observations with an outstanding check required by %s', async (requiredCheck) => {
    const host = await harness({
      ...diagnose(blocked),
    });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({ rollup: null, requiredCheck });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    });

    expect(terminalOf(result).output).toEqual(checksFailed(BLOCKED_REPORT));
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([{ stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 }]);
    expect(await ghCommands(host)).toEqual(Array.from({ length: 6 }, () => 'api graphql'));
    expect(await host.waitLog()).toEqual([
      `poll ${branchHead}`,
      ...Array.from({ length: 5 }, () => ['sleep 10', `poll ${branchHead}`]).flat(),
    ]);
    await runtime.dispose();
  });

  it('accepts a green rollup with the required check on the pinned head', async () => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    await host.setChecks({ requiredCheck: 'branch protection', checks: [{ name: 'ci', isRequired: true }] });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    }));

    expect(result.output).toMatchObject({ status: 'merged' });
    expect((await ghCommands(host)).filter((command) => command === 'api graphql')).toEqual(['api graphql']);
    await runtime.dispose();
  });

  it.each([
    {
      scenario: 'accepts the required check on the second page of the pinned head',
      secondPageUrl: PULL_REQUEST_URL,
      expectedOutcome: { outcome: 'terminal', output: { status: 'merged' } },
      exitStatus: 0,
    },
    {
      scenario: 'refuses a required check on a second page with a mismatched pull request',
      secondPageUrl: `${REPOSITORY_URL}/pull/13`,
      expectedOutcome: { outcome: 'terminal', output: checksFailed(BLOCKED_REPORT) },
      exitStatus: 1,
    },
  ])('$scenario', async ({ secondPageUrl, expectedOutcome, exitStatus }) => {
    const host = await harness({
      ...diagnose(blocked),
    });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({
      requiredCheck: 'branch protection',
      reviewRequired: true,
      checks: Array.from({ length: 100 }, (_, index) => ({ name: `lint-${index}`, isRequired: false })),
      checkCount: 101,
      checksNext: 'next-checks',
    }, {
      requiredCheck: 'branch protection',
      reviewRequired: true,
      url: secondPageUrl,
      checks: [{ name: 'ci', isRequired: true }],
      checkCount: 101,
      after: 'checksAfter=next-checks',
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    });

    expect(result).toMatchObject(expectedOutcome);
    expect(scriptEvents(host)[0]).toEqual({ stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus });
    expect(await host.waitLog()).toEqual([`poll ${branchHead}`, `poll ${branchHead} checksAfter=next-checks`]);
    await runtime.dispose();
  });

  it('refuses six empty observations when the second rules page requires a check', async () => {
    const host = await harness({
      ...diagnose(blocked),
    });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const emptyPage = { rollup: null, blocked: true, rulesNext: 'next-rules' };
    await host.setChecks(...Array.from({ length: 6 }, () => emptyPage), {
      rollup: null,
      requiredCheck: 'ruleset',
      after: 'rulesAfter=next-rules',
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    });

    expect(terminalOf(result).output).toEqual(checksFailed(BLOCKED_REPORT));
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([{ stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 }]);
    expect(await host.waitLog()).toEqual([
      `poll ${branchHead}`,
      ...Array.from({ length: 5 }, () => ['sleep 10', `poll ${branchHead}`]).flat(),
      `poll ${branchHead} rulesAfter=next-rules`,
    ]);
    await runtime.dispose();
  });

  it('reports an unpublished branch with the Coder result verbatim and runs no script', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText:
            'Passing verification predates the reviewed revision. Nothing was pushed and no pull request was opened.',
          repositoryEffect: 'unchanged',
        },
      ],
      judges: [{ guard: 'notPublished' }],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.stateDescription).toBe(
      "The branch or its pull request was not published; the workflow failed with Coder's complete result and its reason.",
    );
    expect(result.output).toEqual({
      status: 'not-merged',
      reason: 'not-published',
      coderOutput:
        'Passing verification predates the reviewed revision. Nothing was pushed and no pull request was opened.',
    });
    expect(host.statuses).toContain('→ notPublished');
    expect(acceptedOutcomes(host)).toEqual([
      {
        source: 'openPullRequest',
        target: 'notPublished',
        acceptedOutcome: 'notPublished',
      },
    ]);
    expect(await host.ghLog()).toEqual([]);
    expect(scriptEvents(host)).toEqual([]);
    expect(host.childRequests).toEqual([]);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    await runtime.dispose();
  });

  // Under PR's all-`unchanged` authority, any repository delta during the
  // publication call — a commit or a bare worktree edit alike — is change the
  // declared disposition cannot own, so it classifies as foreign and no
  // mechanical step runs on an unproven publication.
  it.each([
    ['commit', 'concurrent-or-foreign-change'],
    ['worktree', 'concurrent-or-foreign-change'],
  ] as const)(
    'parks a publication that mutates the repository (%s) as unresolved',
    async (repositoryEffect, classification) => {
      const host = await harness({
        players: [{ ...publishedCoder, repositoryEffect }],
        judges: [OPENED],
      });
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));

      const result = await runtime.handleBossInput({
        text: CALLER_INPUT,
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
      expect(
        host.effectLedger.snapshot().boundaries[0]?.physicalReceipt,
      ).toMatchObject({ classification });
      expect(host.statuses).not.toContain('→ opened');
      expect(await host.ghLog()).toEqual([]);
      expect(scriptEvents(host)).toEqual([]);
      await runtime.dispose();
    },
  );

  it.each([
    { ...OPENED, pullRequestRepository: undefined },
    { ...OPENED, publishedHead: 'f'.repeat(40) },
  ])('corrects an invalid opening candidate %# before starting the check wait', async (candidate) => {
    const host = await harness({
      players: [publishedCoder],
      judges: [candidate, OPENED],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toMatchObject({
      status: 'merged',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    expect(host.judgePrompts).toHaveLength(2);
    expect(host.playerCalls).toHaveLength(1);
    expect(host.effectLedger.snapshot().boundaries[0]?.semanticCandidate).toEqual(OPENED);
    await runtime.dispose();
  });

  it('starts no wait when adjudication supplies an unsupported merge policy', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [{ ...OPENED, mergePolicy: 'fast-forward' }],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: CALLER_INPUT,
      signal: new AbortController().signal,
    });

    expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
    expect(acceptedOutcomes(host)).toEqual([]);
    expect(scriptEvents(host)).toEqual([]);
    expect(await host.ghLog()).toEqual([]);
    await runtime.dispose();
  });

  it('parks for a Boss reply and resumes the publication with the answer in the same conversation', async () => {
    const host = await harness({
      players: [
        {
          status: 'ok',
          finalText: 'Two GitHub remotes are configured, origin and upstream. Which one should receive the branch?',
          resumeToken: 'coder-question',
          repositoryEffect: 'unchanged',
        },
        { ...publishedCoder, resumeToken: 'coder-2' },
      ],
      judges: [{ guard: 'needsBossReply' }, { type: 'BOSS_REPLY' }, OPENED],
    });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const parked = await runtime.handleBossInput({
      text: CALLER_INPUT,
      signal: new AbortController().signal,
    });
    expect(parked.outcome).toBe('quiescent');
    expect(parked.state.stateId).toBe('awaitBossReply');
    // The Coder question is governed `unchanged`, not `deferred`: no
    // checkpoint-bound logical operation opens for it.
    expect(host.effectLedger.snapshot().logicalOperations).toEqual([]);
    expect(await host.ghLog()).toEqual([]);

    const result = terminalOf(
      await runtime.handleBossInput({
        text: 'Push to origin.',
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toMatchObject({ status: 'merged', localDefaultUpdated: true });
    expect(host.playerCalls.map(({ resume }) => resume)).toEqual([
      false,
      'coder-question',
    ]);
    const prompt = host.playerCalls[1]!.prompt;
    expect(prompt).toContain('Boss ⟶\nPush to origin.');
    expect(prompt).toContain(`> Original request: ${CALLER_INPUT.replaceAll('\n', '\n> ')}`);
    expect(prompt.split(CALLER_INPUT.split('\n')[0]!)).toHaveLength(2);
    expect(acceptedOutcomes(host)).toEqual([
      {
        source: 'openPullRequest',
        target: 'awaitBossReply',
        acceptedOutcome: 'needsBossReply',
      },
      {
        source: 'openPullRequest',
        target: 'waitForChecks',
        acceptedOutcome: 'opened',
      },
    ]);
    expect(host.effectLedger.snapshot().boundaries).toHaveLength(2);
    await runtime.dispose();
  });

  it('diagnoses and publishes successive repairs while preserving verification and each head’s wait allowance', async () => {
    const secondFailure = 'CI check retry-docs failed after the first repair: update the committed retry instructions to match.';
    const openingReport = `${publishedCoder.finalText} Independent review passed. ${ORIGINAL_IR} records ${VERIFICATION_RESULT}.`;
    const fixtures = diagnose(
      { guard: 'waitAgain', report: RETRY_REPORT },
      actionable,
      { guard: 'waitAgain', report: 'The retry-docs check is still pending on the first repaired revision.' },
      { guard: 'actionable', report: secondFailure },
    );
    fixtures.players[0] = { ...publishedCoder, finalText: openingReport };

    let firstCodeCommit = '';
    let firstReviewedHead = '';
    let secondReviewedHead = '';
    const host = await harness({
      ...fixtures,
      children: [
        async () => {
          firstCodeCommit = await simulateFix(host, { content: 'retry without the final sleep\n' });
          firstReviewedHead = await simulateFix(host, {
            content: 'retry with backoff, without the final sleep\n',
            checksAfterFix: ['network failure', { rollup: 'FAILURE', checks: [{ name: 'retry-docs', isRequired: true }] }],
          });
          expect(await remoteBranchHead(host)).toBe(originalHead);
          return settledCode(1, { ...codeComplete(firstCodeCommit), finalEvaluatedRevision: firstReviewedHead });
        },
        async () => {
          expect(await remoteBranchHead(host)).toBe(firstReviewedHead);
          secondReviewedHead = await simulateFix(host, {
            path: 'retry-notes.txt',
            content: 'All attempts except the last back off.\n',
          });
          return settledCode(2, codeComplete(secondReviewedHead));
        },
      ],
    });
    await mkdir(join(host.repo, 'specs', 'intents'), { recursive: true });
    const codeCommit = await simulateFix(host, {
      path: ORIGINAL_IR,
      content: `## Verification\n\n- \`${VERIFICATION_COMMAND}\`\n`,
    });
    const originalHead = await simulateFix(host, { content: 'reviewed retry implementation\n' });
    const input = [
      '> Original request: Fix issue #12 and publish the change.',
      '> Issue summary: The following attempts must back off before failing.',
      `> Branch: ${BRANCH}`,
      `> Base revision: ${await git(host.repo, 'rev-parse', 'main')}`,
      `> CODE commit: ${codeCommit}`,
      `> Evaluated revision: ${originalHead}`,
    ].join('\n');
    await host.setChecks('network failure', { rollup: 'FAILURE', checks: [{ name: 'retry-integration', isRequired: true }] });

    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    const result = terminalOf(await runtime.handleBossInput({
      text: input, signal: new AbortController().signal,
    }));

    expect(result.stateDescription).toBe(MERGED_DESCRIPTION);
    expect(result.output).toEqual({
      status: 'merged',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      localDefaultUpdated: true,
    });
    expect(host.playerCalls).toHaveLength(5);
    for (const [index, head] of [originalHead, originalHead, firstReviewedHead, firstReviewedHead].entries()) {
      const { prompt } = host.playerCalls[index + 1]!;
      for (const pin of [PULL_REQUEST_URL, REPOSITORY, BRANCH, head]) expect(prompt).toContain(pin);
      expect(prompt).not.toContain('fake gh: network unavailable');
    }
    const secondDiagnosis = host.playerCalls[4]!.prompt;
    for (const evidence of [ACTIONABLE_REPORT, originalHead, firstReviewedHead]) expect(secondDiagnosis).toContain(evidence);

    expect(host.childRequests).toHaveLength(2);
    for (const { playbookId, text } of host.childRequests) {
      expect(playbookId).toBe('code');
      for (const evidence of [
        'issue #12', 'The following attempts must back off before failing.',
        PULL_REQUEST_URL, BRANCH, originalHead, codeCommit, ORIGINAL_IR, VERIFICATION_RESULT,
      ]) expect(text).toContain(evidence);
    }
    expect(host.childRequests[0]!.text).toContain(ACTIONABLE_REPORT);
    for (const evidence of [secondFailure, ACTIONABLE_REPORT, firstReviewedHead]) {
      expect(host.childRequests[1]!.text).toContain(evidence);
    }
    expect(host.statuses).toEqual(expect.arrayContaining(['→ opened', '→ waitAgain', '→ actionable']));
    expect(acceptedOutcomes(host)).toEqual([
      { source: 'openPullRequest', target: 'waitForChecks', acceptedOutcome: 'opened' },
      { source: 'diagnoseChecks', target: 'waitForChecks', acceptedOutcome: 'waitAgain' },
      { source: 'diagnoseChecks', target: 'fixChecks', acceptedOutcome: 'actionable' },
      { source: 'diagnoseChecks', target: 'waitForChecks', acceptedOutcome: 'waitAgain' },
      { source: 'diagnoseChecks', target: 'fixChecks', acceptedOutcome: 'actionable' },
    ]);
    expect(host.effectLedger.snapshot().boundaries.map(({ physicalReceipt }) => physicalReceipt)).toEqual(
      [originalHead, originalHead, originalHead, firstReviewedHead, firstReviewedHead].map((head) =>
        expect.objectContaining({ classification: 'unchanged', after: expect.objectContaining({ head }) }),
      ),
    );
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'publishFix', sourceItem: 'PR-4', exitStatus: 0 },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5', exitStatus: 1 },
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'publishFix', sourceItem: 'PR-4', exitStatus: 0 },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5', exitStatus: 0 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 0 },
      { stateId: 'updateLocalDefault', sourceItem: 'PR-7', exitStatus: 0 },
    ]);
    expect(firstReviewedHead).not.toBe(firstCodeCommit);
    expect(await host.waitLog()).toEqual(
      [originalHead, originalHead, firstReviewedHead, firstReviewedHead, secondReviewedHead].map((head) => `poll ${head}`),
    );
    expect(await ghCommands(host)).toContain(`pr merge --merge --delete-branch --match-head-commit ${secondReviewedHead}`);
    expect(await git(host.repo, 'merge-base', '--is-ancestor', secondReviewedHead, 'HEAD')).toBe('');
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(await git(host.repo, 'rev-parse', 'origin/main'));
    await runtime.dispose();
  });

  it('suspends on the nested CODE call and resumes from its canonical result', async () => {
    const host = await harness({
      ...diagnose(actionable),
      children: [{ state: 'suspended', childSessionId: 'code-suspended' }],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const suspended = await runtime.handleBossInput({
      text: CALLER_INPUT,
      signal: new AbortController().signal,
    });
    expect(suspended.outcome).toBe('suspended');
    if (suspended.outcome !== 'suspended') throw new Error('expected suspension');
    expect(suspended.pendingCall.playbookId).toBe('code');
    expect(suspended.pendingCall.childSessionId).toBe('code-suspended');
    expect(host.childRequests[0]?.text).toContain(`> Pull request: ${PULL_REQUEST_URL}`);
    expect(await ghCommands(host)).toEqual(['api graphql']);

    const fixCommit = await simulateFix(host);
    const resumed = await runtime.resumePlaybookCall({
      callId: suspended.pendingCall.callId,
      signal: new AbortController().signal,
      result: {
        status: 'ok',
        playbookId: 'code',
        childSessionId: 'code-suspended',
        output: codeComplete(fixCommit),
      },
    });

    expect(resumed.outcome).toBe('terminal');
    assertWorkflowTerminal('pr', resumed);
    expect(resumed.outcome === 'terminal' ? resumed.output : undefined).toEqual({
      status: 'merged',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      localDefaultUpdated: true,
    });
    expect((await ghCommands(host)).at(-1)).toBe(
      `pr view ${PULL_REQUEST_URL} --json state --jq .state`,
    );
    await runtime.dispose();
  });

  it('relays an authored CODE failure and leaves the pull request open', async () => {
    const host = await harness({
      ...diagnose(actionable),
      children: [
        {
          state: 'settled',
          result: {
            status: 'error',
            playbookId: 'code',
            childSessionId: 'code-error',
            error: { name: 'CodeError', message: 'review rejected the fix' },
          },
        },
      ],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.stateDescription).toBe(
      "CODE's repair ended in an authored abort or failure, or a terminal result that did not prove its success; the workflow failed relaying that result and left the pull request open.",
    );
    expect(result.output).toEqual({
      status: 'not-merged',
      reason: 'fix-failed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      childResult: {
        playbookId: 'code',
        status: 'error',
        error: { name: 'CodeError', message: 'review rejected the fix' },
      },
    });
    expect(host.childRequests).toHaveLength(1);
    expect(await ghCommands(host)).toEqual(['api graphql']);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(branchHead);
    expect(runtime.describe!().state.stateId).toBe('fixFailed');
    await runtime.dispose();
  });

  // DR-048: CODE's `reviewFailed` is a declared failure terminal, so
  // the bridge rejects PR's actor with the child's own public result and PR
  // relays that output without reading CODE's fields for success.
  it('relays a CODE failure terminal delivered through the error path', async () => {
    const insufficient = {
      status: 'review-failed',
      lastCodeCommit: 'fix123',
      error: { name: 'Error', message: 'unsettled findings' },
    };
    const host = await harness({
      ...diagnose(actionable),
      children: [
        {
          state: 'settled',
          result: {
            status: 'ok',
            playbookId: 'code',
            childSessionId: 'code-1',
            output: insufficient,
            terminal: {
              stateId: 'reviewFailed',
              kind: 'failure',
              description: 'CODE reports the review failure.',
            },
          },
        },
      ],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toEqual({
      status: 'not-merged',
      reason: 'fix-failed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      childResult: { playbookId: 'code', status: 'ok', output: insufficient },
    });
    expect(scriptEvents(host)).toHaveLength(1);
    await runtime.dispose();
  });

  it('relays a resolved CODE result that does not prove success', async () => {
    const insufficient = {
      status: 'review-failed',
      lastCodeCommit: 'fix123',
      error: { name: 'Error', message: 'unsettled findings' },
    };
    const host = await harness({
      ...diagnose(actionable),
      children: [settledCode(1, insufficient)],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toEqual({
      status: 'not-merged',
      reason: 'fix-failed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      childResult: { playbookId: 'code', status: 'ok', output: insufficient },
    });
    expect(runtime.describe!().state.stateId).toBe('fixFailed');
    await runtime.dispose();
  });

  it('reports a fix whose push was rejected', async () => {
    const host = await harness({
      ...diagnose(actionable),
      children: [
        async () => {
          const fixCommit = await simulateFix(host);
          await writeExecutable(join(host.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n');
          return settledCode(1, codeComplete(fixCommit));
        },
      ],
    });
    const priorHead = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.stateDescription).toBe(
      'The fix was not published; the workflow failed and left the pull request open.',
    );
    expect(result.output).toEqual({
      status: 'not-merged',
      reason: 'fix-not-published',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'publishFix', sourceItem: 'PR-4', exitStatus: 1 },
    ]);
    expect(await host.pushLog()).toHaveLength(2);
    expect(await remoteBranchHead(host)).toBe(priorHead);
    expect(await host.waitLog()).toEqual([`poll ${priorHead}`]);
    expect(await ghCommands(host)).not.toContainEqual(expect.stringMatching(/^pr merge /));
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    await runtime.dispose();
  });

  it('reports a fix whose pull request head never advanced within the poll bound', async () => {
    const host = await harness({
      ...diagnose(actionable),
      children: [
        async () => {
          const priorHead = await remoteBranchHead(host);
          const fixCommit = await simulateFix(host);
          await host.setObservedPullRequestHead(priorHead);
          return settledCode(1, codeComplete(fixCommit));
        },
      ],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toEqual({
      status: 'not-merged',
      reason: 'fix-not-published',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    const commands = await ghCommands(host);
    // The initial pin check precedes twelve confirmation queries.
    expect(commands.filter((command) => command === 'api graphql (publication)')).toHaveLength(13);
    expect(await host.sleepLog()).toEqual(Array.from({ length: 11 }, () => '5'));
    expect(commands).not.toContainEqual(expect.stringMatching(/^pr merge /));
    expect(await host.pushLog()).toHaveLength(2);
    expect(await remoteBranchHead(host)).toBe(
      await git(host.repo, 'rev-parse', 'HEAD'),
    );
    await runtime.dispose();
  });

  it.each(['failing checks', 'a passing rollup from the prior head'] as const)('refuses %s after fix publication', async (scenario) => {
    let priorHead = '';
    let fixHead = '';
    const report = scenario === 'failing checks'
      ? 'The same retry-integration check is red after the diagnosed remedy; its logs support no further repository fix.'
      : 'GitHub returned a rollup for the prior revision. There is no trustworthy check evidence for the repaired revision.';
    const host = await harness({
      ...diagnose(actionable, { guard: 'blocked', report }),
      children: [
        async () => {
          const checksAfterFix: CheckObservation = scenario === 'failing checks'
            ? { rollup: 'FAILURE' }
            : { rollup: 'SUCCESS', rollupHead: priorHead };
          fixHead = await simulateFix(host, { checksAfterFix: [checksAfterFix] });
          return settledCode(1, codeComplete(fixHead));
        },
      ],
    });
    priorHead = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toEqual(checksFailed(report));
    expect(host.childRequests).toHaveLength(1);
    expect(host.playerCalls[2]?.prompt).toContain(ACTIONABLE_REPORT);
    expect(host.playerCalls[2]?.prompt).toContain(fixHead);
    expect(acceptedOutcomes(host).at(-1)).toEqual({
      source: 'diagnoseChecks', target: 'checksFailed', acceptedOutcome: 'blocked',
    });
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'publishFix', sourceItem: 'PR-4', exitStatus: 0 },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5', exitStatus: 1 },
    ]);
    expect(await host.waitLog()).toEqual([`poll ${priorHead}`, `poll ${fixHead}`]);
    expect(await ghCommands(host)).not.toContainEqual(expect.stringMatching(/^pr merge /));
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    await runtime.dispose();
  });

  it('preserves the spent wait allowance in a restored runtime', async () => {
    const exhaustedReport = 'GitHub still cannot read the checks for this head. There is no new repair to attempt.';
    const host = await harness(diagnose(
      { guard: 'waitAgain', report: RETRY_REPORT },
      { guard: 'waitAgain', report: exhaustedReport },
    ));
    await host.setChecks('network failure');
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    const saved = await interruptScript(host, 'waitForChecks', { occurrence: 2 });
    expect(saved.recoveryCheckpoint?.machine).toMatchObject({ context: { publishedHead: head, waitedHead: head } });
    expect(await host.waitLog()).toEqual([`poll ${head}`]);

    const runtime = linkedRuntime(host);
    await runtime.restore!(rootSession(host.ports), saved);
    try {
      expect(runtime.describe!().actions).toContainEqual(expect.objectContaining({ id: 'retry:step', standing: 'ready' }));
      const receipt = await runtime.apply!({
        actionId: 'retry:step', key: 'resume-wait', signal: new AbortController().signal,
      });
      expect(receipt.disposition).toBe('executed');
      if (receipt.disposition !== 'executed') throw new Error('expected a retried step');
      expect(terminalOf(receipt.run).output).toEqual(checksFailed(exhaustedReport));
      expect(await host.waitLog()).toEqual([`poll ${head}`, `poll ${head}`]);
      expect(host.playerCalls).toHaveLength(3);
      expect(host.childRequests).toEqual([]);
      expect(await ghCommands(host)).toEqual(['api graphql', 'api graphql']);
      expect(await host.pushLog()).toHaveLength(1);
      expect(acceptedOutcomes(host).at(-1)).toEqual({
        source: 'diagnoseChecks', target: 'checksFailed', acceptedOutcome: 'waitAgain',
      });
      expect(await readFile(join(host.control, 'pr.state'), 'utf8')).toBe('OPEN\n');
    } finally {
      await runtime.dispose();
    }
  });

  it.each(['prior head', 'confirmed candidate', 'lagging PR head', 'changed PR base', 'divergent remote'] as const)(
    'reconciles interrupted fix publication with %s',
    async (scenario) => {
      let candidate = '';
      const host = await harness({
        ...diagnose(actionable),
        children: [async () => {
          candidate = await simulateFix(host);
          return settledCode(1, codeComplete(candidate));
        }],
      });
      await host.setChecks({ rollup: 'FAILURE' });
      const priorHead = await git(host.repo, 'rev-parse', 'HEAD');
      const afterEffect = scenario === 'confirmed candidate' || scenario === 'lagging PR head';
      const saved = await interruptScript(host, 'publishFix', { afterEffect });
      expect(await remoteBranchHead(host)).toBe(afterEffect ? candidate : priorHead);
      expect(saved.recoveryCheckpoint?.machine).toMatchObject({
        context: { publishedHead: priorHead, reviewedFixHead: candidate },
      });
      if (scenario === 'lagging PR head') await host.setObservedPullRequestHead(priorHead, 2);
      if (scenario === 'changed PR base') await host.setPullRequestBase('release');
      if (scenario === 'divergent remote') {
        const tree = await git(host.repo, 'rev-parse', `${priorHead}^{tree}`);
        const divergent = await git(host.repo, 'commit-tree', tree, '-p', priorHead, '-m', 'Another contributor updated the delivery branch');
        await git(host.repo, 'push', '-q', 'origin', `${divergent}:refs/heads/${BRANCH}`);
      }
      const headBeforeRetry = await remoteBranchHead(host);
      const pushesBeforeRetry = (await host.pushLog()).length;
      const queriesBeforeRetry = (await ghCommands(host)).filter((command) => command === 'api graphql (publication)').length;
      const controller = new AbortController();
      const runtime = linkedRuntime(host);
      let nextWait: PlaybookRuntimeSnapshot | undefined;
      await runtime.restore!(rootSession({
        ...host.ports,
        async recordStep(step, position) {
          if (step.kind !== 'script' || step.stateId !== 'waitForFixChecks' || !position) return;
          nextWait = position;
          controller.abort();
          controller.signal.throwIfAborted();
        },
      }), saved);
      try {
        const receipt = await runtime.apply!({
          actionId: 'retry:step', key: 'resume-publication', signal: controller.signal,
        });
        expect(await host.waitLog()).toEqual(
          scenario === 'lagging PR head' ? [`poll ${priorHead}`, 'sleep 5'] : [`poll ${priorHead}`],
        );
        expect(host.childRequests).toHaveLength(1);
        expect(host.playerCalls).toHaveLength(2);
        expect(await host.pushLog()).toHaveLength(pushesBeforeRetry + Number(scenario === 'prior head'));
        const commands = await ghCommands(host);
        expect(commands).not.toContainEqual(expect.stringMatching(/^pr merge /));
        if (scenario === 'changed PR base' || scenario === 'divergent remote') {
          expect(receipt.disposition).toBe('executed');
          if (receipt.disposition !== 'executed') throw new Error('expected a retried step');
          expect(terminalOf(receipt.run).output).toEqual({
            status: 'not-merged', reason: 'fix-not-published', pullRequest: '12', pullRequestUrl: PULL_REQUEST_URL,
          });
          expect(await remoteBranchHead(host)).toBe(headBeforeRetry);
          expect(nextWait).toBeUndefined();
          return;
        }
        expect(await remoteBranchHead(host)).toBe(candidate);
        expect(nextWait?.recoveryCheckpoint).toMatchObject({
          stateId: 'waitForFixChecks',
          machine: { context: { publishedHead: candidate, pullRequestUrl: PULL_REQUEST_URL, pullRequestBase: 'main' } },
        });
        expect(commands.filter((command) => command === 'api graphql (publication)')).toHaveLength(
          queriesBeforeRetry + ({ 'confirmed candidate': 1, 'lagging PR head': 3, 'prior head': 2 })[scenario],
        );
      } finally {
        await runtime.dispose();
      }
    },
  );

  it.each(['commit', 'worktree'] as const)('holds a diagnosis that mutates the repository (%s)', async (effect) => {
    const host = await harness(diagnose({ ...actionable, effect }));
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = await runtime.handleBossInput({ text: CALLER_INPUT, signal: new AbortController().signal });
      expect(result).toMatchObject({ outcome: 'failed', state: { stateId: 'failed' } });
      expect(host.effectLedger.snapshot().boundaries.at(-1)?.physicalReceipt).toMatchObject({
        classification: 'concurrent-or-foreign-change',
      });
      expect(acceptedOutcomes(host)).toEqual([
        { source: 'openPullRequest', target: 'waitForChecks', acceptedOutcome: 'opened' },
      ]);
      expect(host.statuses).not.toContain('→ actionable');
      expect(host.childRequests).toEqual([]);
      expect(await ghCommands(host)).toEqual(['api graphql']);
      expect(await host.pushLog()).toHaveLength(1);
    } finally {
      await runtime.dispose();
    }
  });

  it('leaves the pinned pull request open when diagnosis finds a stale local checkout', async () => {
    const report = 'The pinned retry-integration check failed. The checkout moved to main, so the delivery branch must be restored before a repair.';
    const host = await harness(diagnose({ guard: 'blocked', report }));
    const publishedHead = await git(host.repo, 'rev-parse', 'HEAD');
    const localMain = await git(host.repo, 'rev-parse', 'main');
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession({
      ...host.ports,
      async recordStep(step) {
        if (step.kind === 'script' && step.stateId === 'waitForChecks' && step.result !== undefined) {
          await git(host.repo, 'switch', '--quiet', 'main');
        }
      },
    }));
    try {
      const result = terminalOf(await runtime.handleBossInput({
        text: CALLER_INPUT, signal: new AbortController().signal,
      }));
      expect(result.output).toEqual(checksFailed(report));
      expect(host.playerCalls[1]?.prompt).toContain(publishedHead);
      expect(host.effectLedger.snapshot().boundaries.at(-1)?.physicalReceipt).toMatchObject({
        classification: 'unchanged', after: { head: localMain },
      });
      expect(host.childRequests).toEqual([]);
      expect(await ghCommands(host)).toEqual(['api graphql']);
      expect(await remoteBranchHead(host)).toBe(publishedHead);
      expect(await readFile(join(host.control, 'pr.state'), 'utf8')).toBe('OPEN\n');
    } finally {
      await runtime.dispose();
    }
  });

  it('reports a refused merge and leaves the branch checked out', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    await host.setMerge(REFUSED_MERGE_SCRIPT);
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const remoteMain = await git(host.repo, 'rev-parse', 'origin/main');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.stateDescription).toBe(
      'The merge was refused or could not be confirmed; the workflow failed with an unconfirmed merge, leaving the pull request in the state GitHub reports.',
    );
    // The merge command ran, so the result claims no merged state either way.
    expect(result.output).toEqual({
      status: 'merge-unconfirmed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 0 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(branchHead);
    await git(host.repo, 'fetch', '--quiet', 'origin');
    expect(await git(host.repo, 'rev-parse', 'origin/main')).toBe(remoteMain);
    await runtime.dispose();
  });

  it('publishes no fix when the suspended CODE call left another branch checked out', async () => {
    const host = await harness({
      ...diagnose(actionable),
      children: [{ state: 'suspended', childSessionId: 'code-suspended' }],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const suspended = await runtime.handleBossInput({
      text: CALLER_INPUT,
      signal: new AbortController().signal,
    });
    expect(suspended.outcome).toBe('suspended');
    if (suspended.outcome !== 'suspended') throw new Error('expected suspension');

    // The nested call spans Boss turns. Boss checks out another branch at the
    // same commit meanwhile, so `gh` now infers that branch's pull request.
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    await git(host.repo, 'checkout', '--quiet', '-b', 'issue-99-other');
    await git(host.repo, 'push', '--quiet', '-u', 'origin', 'issue-99-other');
    const otherHead = await git(host.repo, 'rev-parse', 'origin/issue-99-other');
    await host.setInferredPullRequest('https://github.com/acme/widgets/pull/99');
    const fixCommit = await simulateFix(host);

    const resumed = await runtime.resumePlaybookCall({
      callId: suspended.pendingCall.callId,
      signal: new AbortController().signal,
      result: {
        status: 'ok',
        playbookId: 'code',
        childSessionId: 'code-suspended',
        output: codeComplete(fixCommit),
      },
    });

    // PR-4 refuses: it pushed nothing and never reached the merge, so the
    // other branch's pull request was neither published to nor merged.
    expect(terminalOf(resumed).output).toEqual({
      status: 'not-merged',
      reason: 'fix-not-published',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    expect(await ghCommands(host)).not.toContainEqual(expect.stringMatching(/^pr merge /));
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'publishFix', sourceItem: 'PR-4', exitStatus: 1 },
    ]);
    await git(host.repo, 'fetch', '--quiet', 'origin');
    expect(await git(host.repo, 'rev-parse', 'origin/' + BRANCH)).toBe(branchHead);
    // Neither branch received the fix: the drifted branch's remote head is
    // exactly where it was before `code` ran.
    expect(await git(host.repo, 'rev-parse', 'origin/issue-99-other')).toBe(otherHead);
    expect(await git(host.repo, 'rev-parse', 'origin/issue-99-other')).not.toBe(fixCommit);
    await runtime.dispose();
  });

  it('never merges when the checkout no longer infers the published pull request', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    await host.setInferredPullRequest('https://github.com/acme/widgets/pull/99');
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const remoteMain = await git(host.repo, 'rev-parse', 'origin/main');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toEqual({
      status: 'merge-unconfirmed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    // The identity check precedes the base check and the merge itself.
    const commands = await ghCommands(host);
    expect(commands.at(-1)).toBe('pr view --json url --jq .url');
    expect(commands.some((command) => command.startsWith('pr merge'))).toBe(false);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(branchHead);
    await git(host.repo, 'fetch', '--quiet', 'origin');
    expect(await git(host.repo, 'rev-parse', 'origin/main')).toBe(remoteMain);
    await runtime.dispose();
  });

  it('binds a Coder-reported pull request URL as data, never as shell syntax', async () => {
    // The URL is Coder's reported text. This one carries a command
    // substitution that would run `touch` and expand to nothing, leaving the
    // comparison equal to the pull request the checkout really infers.
    const hostile = `${PULL_REQUEST_URL}'$(touch pwned.txt)'`;
    const host = await harness({
      players: [
        {
          ...publishedCoder,
          finalText: `Pushed ${BRANCH} and opened pull request #12: ${hostile}`,
        },
        ...diagnose(blocked).players.slice(1),
      ],
      judges: [{ ...OPENED, pullRequestUrl: hostile }, { guard: 'blocked' }],
    });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const remoteMain = await git(host.repo, 'rev-parse', 'origin/main');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: CALLER_INPUT,
      signal: new AbortController().signal,
    });

    // The value reaches the script as data and fails before polling GitHub.
    await expect(access(join(host.repo, 'pwned.txt'))).rejects.toThrow();
    expect(terminalOf(result).output).toEqual({ ...checksFailed(BLOCKED_REPORT), pullRequestUrl: hostile });
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([{ stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 }]);
    expect(await ghCommands(host)).toEqual([]);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    await git(host.repo, 'fetch', '--quiet', 'origin');
    expect(await git(host.repo, 'rev-parse', 'origin/main')).toBe(remoteMain);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(branchHead);
    await runtime.dispose();
  });

  it('never merges when the base changes after passing checks', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    // The check observation still has the pinned base. The merge query sees it moved.
    await host.setPullRequestBase('release');
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const remoteMain = await git(host.repo, 'rev-parse', 'origin/main');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    );

    expect(result.output).toEqual({
      status: 'merge-unconfirmed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    // The base check precedes the irreversible merge, so `gh pr merge` never
    // ran and nothing was merged into the branch the pull request targets.
    const commands = await ghCommands(host);
    expect(commands.at(-1)).toBe(
      `pr view ${PULL_REQUEST_URL} --json baseRefName --jq .baseRefName`,
    );
    expect(commands.some((command) => command.startsWith('pr merge'))).toBe(false);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 0 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(branchHead);
    await git(host.repo, 'fetch', '--quiet', 'origin');
    expect(await git(host.repo, 'rev-parse', 'origin/main')).toBe(remoteMain);
    await runtime.dispose();
  });

  it('parks a raw nested-call rejection as a control-plane failure', async () => {
    const host = await harness({
      ...diagnose(actionable),
      children: [new Error('nested CODE bridge failed')],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    await expect(
      runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('nested CODE bridge failed');
    expect(host.childRequests).toHaveLength(1);
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('failed');
    expect(scriptEvents(host)).toHaveLength(1);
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
          text: CALLER_INPUT,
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
      expect(scriptEvents(host)).toEqual([]);
      await runtime.dispose();
    },
  );
});
