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

import type { PlaybookDeliveryMilestone } from '../../../src/runtime.js';
import {
  assertJsonSafe,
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
} from '../../pr/playbooks/pr/pr.playbook/pr.playbook.js';
import { prMachine } from '../../pr/playbooks/pr/pr.playbook/pr.fsm.js';
import { createPrCaller } from './fixtures/pr-caller.js';
import prPlaybookRegistryEntry, {
  prCopyPasteGuardNames,
  prStateCountLabels,
  validatePrOptions,
} from '../../pr/playbooks/pr/pr.playbook/pr.registry.js';
import { createRepositoryEffectCapabilities } from '../code.playbook/bin/repository-effects.js';

// Every test drives the real linked runtime against a fresh temporary Git
// repository with a bare "origin" remote. Git uses that repository through
// a local SSH transport, and shims for gh and sleep keep all polling local.
vi.setConfig({ testTimeout: 60_000 });

const REPOSITORY = 'github.com/acme/widgets';
const REPOSITORY_URL = `https://${REPOSITORY}`;
const PULL_REQUEST_URL = `${REPOSITORY_URL}/pull/12`;
const PULL_REQUEST_ID = 'PR_widgets12';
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

const OPENING_ACCEPTED = 'PR opening reported and accepted';

function prMilestone(publishedHead: string, meaning: string, complete: boolean): PlaybookDeliveryMilestone {
  return {
    key: 'pr/pr',
    meaning,
    complete,
    identifiers: [
      { name: 'pullRequest', value: OPENED.pullRequest },
      { name: 'pullRequestUrl', value: OPENED.pullRequestUrl },
      { name: 'pullRequestRepository', value: OPENED.pullRequestRepository },
      { name: 'pullRequestBase', value: OPENED.pullRequestBase },
      { name: 'deliveryBranch', value: OPENED.deliveryBranch },
      { name: 'publishedHead', value: publishedHead },
    ],
  };
}

const mergeUnconfirmed = {
  status: 'merge-unconfirmed',
  pullRequest: '12',
  pullRequestUrl: PULL_REQUEST_URL,
} as const;

function merged(localDefaultUpdated = true) {
  return {
    status: 'merged',
    pullRequest: '12',
    pullRequestUrl: PULL_REQUEST_URL,
    localDefaultUpdated,
  };
}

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
  pullRequestNumber: number;
  enableResponse: 'accepted' | 'refused' | 'lost';
}

type CheckRollup = 'SUCCESS' | 'FAILURE' | 'PENDING' | 'EXPECTED' | null;
type CheckContext = {
  name?: string;
  context?: string;
  creator?: { __typename: string; login: string };
  isRequired: boolean;
  __typename?: 'StatusContext' | 'CheckRun';
  state?: string;
  status?: string;
  conclusion?: string | null;
};

function checkContexts(checks: CheckContext[], rollup: CheckRollup) {
  return checks.map((check) => check.context !== undefined
    ? { __typename: 'StatusContext', state: rollup ?? 'SUCCESS', ...check }
    : {
        __typename: 'CheckRun',
        status: rollup === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED',
        conclusion: rollup === 'PENDING' ? null : rollup ?? 'SUCCESS',
        ...check,
      });
}

type CheckObservation =
  | 'network failure'
  | 'query failure'
  | (Exclude<MergeObservation, string> & {
      requiredCheck?: 'branch protection' | 'ruleset';
      integrationId?: number;
      reviewRequired?: boolean;
      blocked?: boolean;
      checkCount?: number;
      checksNext?: string;
      rulesNext?: string;
      after?: string;
    });

function checkReply(observation: CheckObservation, currentHead: string) {
  if (observation === 'network failure') return observation;
  const {
    head = currentHead,
    rollupHead = head,
    rollup = 'SUCCESS',
    requiredCheck, integrationId = null,
    reviewRequired = false,
    blocked = requiredCheck !== undefined || reviewRequired,
    checks = [{ name: 'lint', isRequired: false }],
    checkCount = checks.length,
    checksNext = null,
    rulesNext = null,
    ...policy
  } = observation === 'query failure' ? {} : observation;
  const reviewRule = { type: 'PULL_REQUEST', parameters: { allowedMergeMethods: ['MERGE', 'SQUASH', 'REBASE'] } };
  const rules = rulesNext === null ? [...(policy.rules ?? [])] : Array.from({ length: 100 }, () => reviewRule);
  if (reviewRequired) rules.push(reviewRule);
  if (requiredCheck === 'ruleset') {
    rules.push({
      type: 'REQUIRED_STATUS_CHECKS',
      parameters: { requiredStatusChecks: [{ context: 'ci', integrationId }] },
    });
  }
  const merge = JSON.parse(mergeReply({
    head, state: policy.complete ? 'MERGED' : 'OPEN',
    mergeState: blocked ? 'BLOCKED' : 'CLEAN',
    reviewDecision: reviewRequired ? 'REVIEW_REQUIRED' : undefined,
    ...policy,
  })).data.repository;
  return JSON.stringify({
    ...(observation === 'query failure'
      ? { errors: [{ message: 'repository query failed' }] }
      : {}),
    data: {
      repository: {
        ...merge,
        pullRequest: {
          ...merge.pullRequest,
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
                        nodes: checkContexts(checks, rollup),
                        pageInfo: { hasNextPage: checksNext !== null, endCursor: checksNext },
                      },
                    },
              },
            }],
          },
          baseRef: {
            refUpdateRule: requiredCheck === 'branch protection'
              ? { requiredStatusCheckContexts: ['ci'], requiresLinearHistory: false }
              : merge.pullRequest.baseRef.refUpdateRule,
            rules: {
              nodes: rules,
              pageInfo: { hasNextPage: rulesNext !== null, endCursor: rulesNext },
            },
          },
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

type MergeMethod = 'MERGE' | 'SQUASH' | 'REBASE';
type MergeAction = 'merge' | 'acknowledgement lost' | 'acknowledge' | 'refuse';

type MergeObservation =
  | 'network failure'
  | {
      repositoryUrl?: string;
      number?: number;
      url?: string;
      base?: string;
      defaultBranch?: string;
      headRepositoryUrl?: string;
      branch?: string;
      head?: string;
      state?: string;
      draft?: boolean;
      mergeState?: string;
      reviewDecision?: string;
      allowed?: MergeMethod[];
      rules?: { type: string; parameters: unknown }[];
      linearHistory?: boolean;
      queueMethod?: MergeMethod;
      queueEntry?: { state: string; head?: string; pullRequestId?: string };
      autoMergeMethod?: MergeMethod;
      dequeuedHead?: string;
      autoDisabled?: boolean;
      complete?: MergeMethod;
      autoMergeAllowed?: boolean;
      rollup?: CheckRollup;
      rollupHead?: string;
      checks?: CheckContext[];
    };

function mergeReply(observation: Exclude<MergeObservation, string>): string {
  const {
    repositoryUrl = REPOSITORY_URL,
    number = 12,
    url = PULL_REQUEST_URL,
    base = 'main',
    defaultBranch = 'main',
    headRepositoryUrl = REPOSITORY_URL,
    branch = BRANCH,
    head = '@head@',
    state = '@state@',
    draft = false,
    mergeState = 'CLEAN',
    reviewDecision = null,
    allowed = ['MERGE', 'SQUASH', 'REBASE'],
    rules = [],
    linearHistory = false,
    queueMethod,
    queueEntry,
    autoMergeMethod,
    dequeuedHead, autoDisabled,
    autoMergeAllowed = false,
    rollup = 'SUCCESS',
    rollupHead = head,
    checks = [{ name: 'lint', isRequired: false }],
  } = observation;
  return JSON.stringify({
    data: {
      repository: {
        url: repositoryUrl,
        defaultBranchRef: { name: defaultBranch },
        mergeCommitAllowed: allowed.includes('MERGE'),
        squashMergeAllowed: allowed.includes('SQUASH'),
        rebaseMergeAllowed: allowed.includes('REBASE'),
        autoMergeAllowed,
        pullRequest: {
          id: PULL_REQUEST_ID,
          number,
          url,
          state,
          baseRefName: base,
          headRepository: { url: headRepositoryUrl },
          headRefName: branch,
          headRefOid: head,
          isDraft: draft,
          mergeStateStatus: mergeState,
          reviewDecision,
          isMergeQueueEnabled: queueMethod !== undefined,
          mergeQueue: queueMethod ? { configuration: { mergeMethod: queueMethod } } : null,
          mergeQueueEntry: queueEntry
            ? {
                state: queueEntry.state,
                pullRequest: { id: queueEntry.pullRequestId ?? PULL_REQUEST_ID, headRefOid: queueEntry.head ?? head },
              }
            : null,
          autoMergeRequest: autoMergeMethod ? { mergeMethod: autoMergeMethod } : null,
          commits: {
            nodes: [{ commit: {
              oid: rollupHead,
              statusCheckRollup: rollup === null ? null : {
                state: rollup,
                contexts: {
                  totalCount: checks.length,
                  nodes: checkContexts(checks, rollup),
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            } }],
          },
          baseRef: {
            refUpdateRule: linearHistory ? { requiresLinearHistory: true, requiredStatusCheckContexts: [] } : null,
            rules: { nodes: rules, pageInfo: { hasNextPage: false, endCursor: null } },
          },
          timelineItems: { nodes: autoDisabled ? [{ __typename: 'AutoMergeDisabledEvent' }] : dequeuedHead === undefined ? [] : [{
            __typename: 'RemovedFromMergeQueueEvent',
            beforeCommit: { oid: dequeuedHead },
          }] },
        },
      },
    },
  });
}

// This stands in for GitHub's write and touches only the bare origin. The
// linked PR workflow owns the real local checkout, fast-forward and cleanup.
function mergeOnServerScript(remote: string, control: string): string {
  return [
    '#!/bin/sh',
    'set -e',
    `export GIT_DIR='${remote}'`,
    `head=$(git rev-parse --verify 'refs/heads/${BRANCH}')`,
    '[ "$head" = "$2" ] || { echo "fake gh: head moved" >&2; exit 1; }',
    'main=$(git rev-parse --verify refs/heads/main)',
    'set -- "$1" -p "$main"',
    'case "$1" in',
    '  MERGE) method=$1; shift; set -- "$@" -p "$head" ;;',
    '  SQUASH|REBASE) method=$1; shift ;;',
    '  *) exit 64 ;;',
    'esac',
    'commit=$(git -c user.name=GitHub -c user.email=noreply@github.invalid commit-tree "$head^{tree}" "$@" -m "$method pull request #12")',
    'git update-ref refs/heads/main "$commit" "$main"',
    `printf '%s\n' "$head" > '${control}/merge.head'`,
    `printf '%s\n' "$commit" > '${control}/merge.oid'`,
    `echo MERGED > '${control}/pr.state'`,
    '',
  ].join('\n');
}

async function harness(fixtures: Partial<Fixtures> = {}) {
  const pullRequestNumber = fixtures.pullRequestNumber ?? 12;
  const pullRequestUrl = `${REPOSITORY_URL}/pull/${pullRequestNumber}`;
  const { root, repo, remote } = await initRepository();
  const control = join(root, 'control');
  const shim = join(root, 'bin');
  await mkdir(control);
  await mkdir(shim);
  const serverMerge = join(shim, 'server-merge');
  await writeExecutable(serverMerge, mergeOnServerScript(remote, control));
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
      'log() { printf "%s\\t%s\\n" "$(pwd -P)" "$*" >> "$control/gh.log"; }',
      'case "$1 $2" in',
      "  'api --hostname') [ \"$3/$4\" = github.com/apps/ci ] || exit 64; echo '{\"slug\":\"ci\",\"id\":17}'; exit 0 ;;",
      "  'api graphql')",
      '    case "$*" in',
      "      *'mutation EnableAutoMerge'*|*'mutation EnqueueChecked'*|*'mutation MergeChecked'*)",
      "        case \"$*\" in *' --hostname github.com '*) ;; *) exit 64 ;; esac",
      "        case \"$*\" in *'expectedHeadOid: $head'*|*'expectedHeadOid:$head'*) ;; *) exit 64 ;; esac",
      '        pr= head= method=',
      '        for argument do',
      '          case "$argument" in',
      '            pr=*) pr=${argument#pr=} ;;',
      '            head=*) head=${argument#head=} ;;',
      '            method=*) method=${argument#method=} ;;',
      '          esac',
      '        done',
      '        case "$*" in',
      "          *'mutation EnableAutoMerge'*)",
      "            case \"$*\" in *'enablePullRequestAutoMerge('*'pullRequestId:$pr'*'mergeMethod:$method'*) ;; *) log 'invalid mutation'; exit 64 ;; esac",
      '            log enablePullRequestAutoMerge "$pr" "$head" "$method" ;;',
      "          *'mutation EnqueueChecked'*) log enqueuePullRequest \"$pr\" \"$head\" ;;",
      '          *) log mergePullRequest "$pr" "$head" "$method" ;;',
      '        esac',
      `        [ "$pr" = '${PULL_REQUEST_ID}' ] || exit 64`,
      `        current=$(git --git-dir='${remote}' rev-parse --verify 'refs/heads/${BRANCH}') || exit 64`,
      '        [ "$head" = "$current" ] || exit 1',
      "        case \"$*\" in *'mutation EnableAutoMerge'*)",
      `          printf 'enable %s %s\\n' "$head" "$method" >> "$control/wait.log"`,
      `          case '${fixtures.enableResponse ?? 'accepted'}' in`,
      '            lost) exit 1 ;;',
      `            refused) echo '{"errors":[{"message":"Auto-merge refused"}]}'; exit 1 ;;`,
      `            accepted) echo '{"data":{"enablePullRequestAutoMerge":{"pullRequest":{"id":"${PULL_REQUEST_ID}"}}}}'; exit 0 ;;`,
      '          esac ;;',
      '        esac',
      '        case "$(cat "$control/merge.action")" in',
      `          merge) '${serverMerge}' "$method" "$head" || exit $? ;;`,
      `          'acknowledgement lost') '${serverMerge}' "$method" "$head"; exit 1 ;;`,
      '          acknowledge) ;;',
      '          refuse) exit 1 ;;',
      '          *) exit 64 ;;',
      '        esac',
      `        echo '{"data":{}}'`,
      '        exit 0 ;;',
      "      *'mutation '*) log 'unexpected mutation'; exit 64 ;;",
      "      *'pullRequests('*'baseRefName: $branch'*|*'pullRequests('*'baseRefName:$branch'*)",
      `        case "$*" in *' --hostname github.com -f owner=acme -f name=widgets '*'branch=${BRANCH}'*) ;; *) exit 64 ;; esac`,
      "        log 'api graphql (branch dependents)'",
      `        echo '{"data":{"repository":{"url":"${REPOSITORY_URL}","pullRequests":{"totalCount":0}}}}'`,
      '        exit 0 ;;',
      '    esac',
      '    case " $* " in',
      "      *' --jq '*|*' -q '*) exit 64 ;;",
      `      *' --hostname github.com -f owner=acme -f name=widgets -F number=${pullRequestNumber} -f query='*) ;;`,
      '      *) exit 64 ;;',
      '    esac',
      `    remote_head=$(git --git-dir='${remote}' rev-parse --verify 'refs/heads/${BRANCH}' 2>/dev/null || cat "$control/merge.head") || exit 64`,
      '    case "$*" in',
      "      *'query ObserveMerge'*)",
      "        log 'api graphql (merge observation)'",
      '        index=$(cat "$control/merge.index") || exit 64',
      '        reply=$(sed -n "${index}p" "$control/merge.jsonl")',
      '        [ -n "$reply" ] || reply=$(tail -n 1 "$control/merge.jsonl")',
      `        printf '%s\\n' "$((index + 1))" > "$control/merge.index"`,
      '        [ "$reply" != "network failure" ] || exit 1',
      `        tab=$(printf '\\t')`,
      '        finish=${reply%%"$tab"*}',
      `        if [ -n "$finish" ] && [ ! -f "$control/merge.oid" ]; then '${serverMerge}' "$finish" "$remote_head" || exit $?; fi`,
      '        state=$(cat "$control/pr.state") || exit 64',
      '        head=$remote_head',
      '        if [ -f "$control/merge.head" ]; then head=$(cat "$control/merge.head"); fi',
      `        printf '%s\\n' "\${reply#*"$tab"}" | sed -e "s/@state@/$state/g" -e "s/@head@/$head/g"`,
      '        exit 0 ;;',
      "      *'mergeCommit { oid }'*)",
      "        log 'api graphql (local update)'",
      '        head=$(cat "$control/merge.head") || exit 64',
      '        commit=$(cat "$control/merge.oid") || exit 64',
      '        state=$(cat "$control/pr.state") || exit 64',
      `        printf '{"data":{"repository":{"url":"${REPOSITORY_URL}","defaultBranchRef":{"name":"main"},"pullRequest":{"number":${pullRequestNumber},"url":"${pullRequestUrl}","state":"%s","baseRefName":"main","headRepository":{"url":"${REPOSITORY_URL}"},"headRefName":"${BRANCH}","headRefOid":"%s","mergeCommit":{"oid":"%s"}}}}}\\n' "$state" "$head" "$commit"`,
      '        exit 0 ;;',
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
      '        state=$(cat "$control/pr.state") || exit 64',
      '        base=$(cat "$control/pr.base") || exit 64',
      `        printf '{"data":{"repository":{"url":"${REPOSITORY_URL}","pullRequest":{"number":${pullRequestNumber},"url":"${pullRequestUrl}","state":"%s","baseRefName":"%s","headRepository":{"url":"${REPOSITORY_URL}"},"headRefName":"${BRANCH}","headRefOid":"%s"}}}}\\n' "$state" "$base" "$head"`,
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
      '    finish=${reply%%"$tab"*}',
      '    reply=${reply#*"$tab"}',
      `    if [ -n "$finish" ] && [ ! -f "$control/merge.oid" ]; then '${serverMerge}' "$finish" "$remote_head" || exit $?; fi`,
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
      `if [ -p '${control}/hold-'"$1" ]; then`,
      `  echo polling > '${control}/merge.waiting'`,
      `  read -r release < '${control}/hold-'"$1"`,
      'fi',
      'exit 0',
      '',
    ].join('\n'),
  );
  const setChecks = async (...observations: CheckObservation[]): Promise<void> => {
    const head = await git(repo, 'rev-parse', 'HEAD');
    const sequence: CheckObservation[] = observations.length === 0 ? [{}] : observations;
    const replies = sequence.map((observation) => {
      const cursor = typeof observation === 'string' ? '' : observation.after ?? '';
      const finish = typeof observation === 'string' ? '' : observation.complete ?? '';
      return `${cursor}\t${finish}\t${checkReply(typeof observation === 'string' ? observation : { number: pullRequestNumber, url: pullRequestUrl, ...observation }, head)}`;
    });
    await writeFile(join(control, 'checks.jsonl'), `${replies.join('\n')}\n`, 'utf8');
    await writeFile(join(control, 'check.index'), '1\n', 'utf8');
  };
  const setMergeAction = async (action: MergeAction): Promise<void> => {
    await writeFile(join(control, 'merge.action'), `${action}\n`, 'utf8');
  };
  const setMergeObservations = async (...observations: MergeObservation[]): Promise<void> => {
    const replies = observations.map((observation) => typeof observation === 'string'
      ? observation
      : `${observation.complete ?? ''}\t${mergeReply({ number: pullRequestNumber, url: pullRequestUrl, ...observation })}`);
    await writeFile(join(control, 'merge.jsonl'), `${replies.join('\n')}\n`, 'utf8');
    await writeFile(join(control, 'merge.index'), '1\n', 'utf8');
  };
  // This base is used by the publication query, independently of the checks and merge observations.
  const setPullRequestBase = async (base: string): Promise<void> => {
    await writeFile(join(control, 'pr.base'), `${base}\n`, 'utf8');
  };
  const setObservedPullRequestHead = async (head: string, observations?: number): Promise<void> => {
    await writeFile(join(control, 'head.oid'), `${head}\n`, 'utf8');
    if (observations !== undefined) {
      await writeFile(join(control, 'head.count'), `${observations}\n`, 'utf8');
    }
  };
  await writeFile(join(control, 'pr.state'), 'OPEN\n');
  await setPullRequestBase('main');
  await setChecks();
  await setMergeAction('merge');
  await setMergeObservations({});

  process.env.PATH = `${shim}${delimiter}${ORIGINAL_ENV.PATH ?? ''}`;
  // The spawned shells and the observer's git ignore the developer's global
  // configuration (signing, push defaults), so the suite is hermetic.
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_SSH_COMMAND = 'test-ssh';
  process.env.GIT_SSH_VARIANT = 'simple';
  await git(repo, 'remote', 'set-url', 'origin', 'git@github.com:acme/widgets.git');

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
    setMergeAction,
    setMergeObservations,
    async confirmMerge(head: string, method: MergeMethod = 'MERGE') {
      await execFileAsync(serverMerge, [method, head], { cwd: repo });
    },
    setPullRequestBase,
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

async function mergeSubmissions(host: PrHarness): Promise<string[]> {
  return (await ghCommands(host)).filter((command) => !command.startsWith('api graphql'));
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
  stateId: 'waitForChecks' | 'waitForFixChecks' | 'publishFix' | 'mergePullRequest',
  { occurrence = 1, afterEffect = false, duringEffect }: {
    occurrence?: number;
    afterEffect?: boolean;
    duringEffect?: (signal: AbortSignal, runtime: PlaybookRuntime) => Promise<void>;
  } = {},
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
      if (!afterEffect && !duringEffect) interrupt();
    },
  }));
  try {
    const interruption = duringEffect?.(controller.signal, runtime);
    const running = runtime.handleBossInput({ text: CALLER_INPUT, signal: controller.signal });
    if (interruption) {
      try {
        await Promise.race([
          interruption,
          running.then(() => { throw new Error('script settled before the interruption'); }),
        ]);
      } finally {
        controller.abort();
        await running;
      }
    } else {
      await running;
    }
  } finally {
    await runtime.dispose();
  }
  expect(saved?.recoveryCheckpoint).toMatchObject({ stateId });
  expect(saved?.recoveryCheckpoint?.result).toBeUndefined();
  if (!saved) throw new Error('expected a saved script position');
  return saved;
}

function terminalOf(result: Awaited<ReturnType<PlaybookRuntime['handleBossInput']>>, host: PrHarness) {
  expect(result.outcome).toBe('terminal');
  assertWorkflowTerminal('pr', result);
  if (result.outcome !== 'terminal') throw new Error('expected a terminal result');
  const stateId = result.terminal.stateId as keyof typeof prMachine.config.states;
  expect(result.stateDescription).toBe(prMachine.config.states[stateId].description);
  const meaning: Record<string, RegExp> = {
    notPublished: /publication.*refused|not published/i,
    checksFailed: /check(?:s| diagnosis).*(?:blocked|fail|stopped delivery)/i,
    fixFailed: /CODE.*(?:fail|did not).*repair/i,
    fixNotPublished: /repair.*not.*publish/i,
    mergeUnconfirmed: /merge.*not.*confirm/i,
    mergedLocalUpdated: /merged.*local.*default.*updated/i,
    mergedLocalNotUpdated: /merged.*local.*default.*not.*(?:updated|confirmed)/i,
  };
  expect(result.stateDescription).toMatch(meaning[stateId]!);
  if (['checksFailed', 'fixFailed', 'fixNotPublished'].includes(stateId)) {
    expect(result.stateDescription).toMatch(/merge.*not confirmed/i);
    const confirmations = host.telemetry
      .filter(({ topic }) => topic === 'playbook.script')
      .map(({ payload }) => payload as { stateId: string; command: string; exitStatus: number })
      .filter(({ stateId }) => stateId === 'mergePullRequest');
    expect(confirmations).toHaveLength(1);
    expect(confirmations[0]).toMatchObject({ exitStatus: 1 });
    expect(confirmations[0]?.command).toContain("'confirm-only'");
  }
  return result;
}

async function runDelivery(host: PrHarness, ports = host.ports) {
  const runtime = linkedRuntime(host);
  await runtime.init(rootSession(ports));
  try {
    return terminalOf(await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    }), host);
  } finally {
    await runtime.dispose();
  }
}

async function retryMerge(host: PrHarness, saved: PlaybookRuntimeSnapshot) {
  const runtime = linkedRuntime(host);
  await runtime.restore!(rootSession(host.ports), saved);
  try {
    const replay = await runtime.apply!({ actionId: 'retry:step', key: 'retry-merge', signal: new AbortController().signal });
    if (replay.disposition !== 'executed') throw new Error('expected a retried merge');
    return terminalOf(replay.run, host);
  } finally {
    await runtime.dispose();
  }
}

async function runThroughCaller(host: PrHarness) {
  const child = linkedRuntime(host);
  const caller = await createPrCaller(child, {
    ...rootSession(host.ports),
    rootSessionId: '40000000-0000-4000-8000-000000000002',
  }, host.hostCapabilities);
  try {
    const result = await caller.send(CALLER_INPUT, new AbortController().signal);
    const terminal = terminalOf(result.child, host);
    expect(result.caller).toMatchObject({ outcome: 'terminal', terminal: { kind: terminal.terminal.kind } });
    return terminal;
  } finally {
    await child.dispose();
    await caller.runtime.dispose();
  }
}

type OpeningArm = 'opened' | 'reportedMerged';

function openingCandidate(guard: OpeningArm, pullRequest: unknown) {
  const { mergePolicy, ...pins } = OPENED;
  return {
    ...pins,
    guard,
    pullRequest,
    pullRequestUrl: `${REPOSITORY_URL}/pull/108`,
    ...(guard === 'opened' ? { mergePolicy } : {}),
  };
}

async function openingIdentifierFixture(guard: OpeningArm, judges: unknown[]) {
  const report = guard === 'opened'
    ? `Reused the published delivery ${REPOSITORY_URL}/pull/108 on ${BRANCH} targeting main. Independent review is clean and current verification passed. Nothing remains to push; use the repository merge policy.`
    : `GitHub reports the exact delivery ${REPOSITORY_URL}/pull/108 on ${BRANCH} targeting main as merged. No publication or merge was requested. Original review evidence is unavailable.`;
  const host = await harness({
    pullRequestNumber: 108,
    players: [{ status: 'ok', finalText: report, repositoryEffect: 'unchanged' }],
    judges,
  });
  // Establish prior publication outside the governed Coder call. Every test
  // can then distinguish opening/confirmation from a duplicate publication.
  await git(host.repo, 'push', '--quiet', '-u', 'origin', BRANCH);
  const head = await git(host.repo, 'rev-parse', 'HEAD');
  const pushes = await host.pushLog();
  // An authoritative unmerged observation makes confirmation refuse at once.
  // It must never turn a reported merge into permission to submit one.
  await host.setMergeObservations({ state: 'CLOSED' });
  return { host, head, pushes, report };
}

describe('linked PR runtime', () => {
  describe.each<OpeningArm>(['opened', 'reportedMerged'])('opening identifier (%s)', (guard) => {
    const target = guard === 'opened' ? 'waitForChecks' : 'mergePullRequest';

    async function assertAcceptedOpening(
      fixture: Awaited<ReturnType<typeof openingIdentifierFixture>>,
      candidate: ReturnType<typeof openingCandidate>,
      initialCandidate?: ReturnType<typeof openingCandidate>,
    ) {
      const { host, head, pushes, report } = fixture;
      const runtime = linkedRuntime(host);
      let firstScriptPosition: PlaybookRuntimeSnapshot | undefined;
      await runtime.init(rootSession({
        ...host.ports,
        async callJudge(prompt, signal) {
          if (host.judgePrompts.length === 1) {
            // Guard admission and its durable correction happen before either
            // script, with the original report and repository receipt intact.
            expect(scriptEvents(host)).toEqual([]);
            expect(await host.ghLog()).toEqual([]);
            expect(host.effectLedger.snapshot().boundaries[0]).toMatchObject({
              semanticCandidate: initialCandidate,
              finalText: report,
              correctionBudget: { limit: 1, spent: true },
              physicalReceipt: { classification: 'unchanged', after: { head } },
            });
          }
          return host.ports.callJudge(prompt, signal);
        },
        async recordStep(step, position) {
          if (step.kind === 'script' && step.result === undefined && firstScriptPosition === undefined) {
            expect(step.stateId).toBe(target);
            expect(position).toBeDefined();
            firstScriptPosition = JSON.parse(JSON.stringify(position));
          }
        },
      }));
      try {
        const result = terminalOf(await runtime.handleBossInput({
          text: `${CALLER_INPUT}\nFinal evaluated revision: ${head}\nDestination: ${REPOSITORY}, base main.`,
          signal: new AbortController().signal,
        }), host);
        expect(result.output).toEqual({
          status: 'merge-unconfirmed', pullRequest: '108', pullRequestUrl: `${REPOSITORY_URL}/pull/108`,
        });
        expect(host.judgePrompts).toHaveLength(initialCandidate === undefined ? 1 : 2);
        expect(host.playerCalls).toHaveLength(1);
        const ledger = host.effectLedger.snapshot();
        expect(ledger.boundaries).toHaveLength(1);
        expect(ledger.logicalOperations).toEqual([]);
        expect(ledger.boundaries[0]).toMatchObject({
          semanticCandidate: candidate,
          finalText: report,
          correctionBudget: { limit: 1, spent: initialCandidate !== undefined },
          physicalReceipt: { classification: 'unchanged', after: { head } },
        });
        if (initialCandidate !== undefined) {
          expect(ledger.boundaries[0]?.initialSemanticCandidate).toEqual(initialCandidate);
          expect(host.judgePrompts[1]).toContain(host.judgePrompts[0]!);
          expect(host.judgePrompts[1]).toContain(JSON.stringify(initialCandidate));
        }
        const context = {
          pullRequest: '108',
          pullRequestUrl: `${REPOSITORY_URL}/pull/108`,
          pullRequestRepository: REPOSITORY,
          pullRequestBase: 'main',
          deliveryBranch: BRANCH,
          publishedHead: head,
          originalEvaluatedRevision: head,
          openingReport: report,
          ...(guard === 'reportedMerged' ? { mergeAction: 'confirm-only' } : { mergePolicy: 'repository' }),
        };
        expect(firstScriptPosition?.recoveryCheckpoint).toMatchObject({ stateId: target, machine: { context } });
        const commands = host.telemetry
          .filter(({ topic }) => topic === 'playbook.script')
          .map(({ payload }) => payload as { stateId: string; command: string });
        expect(commands[0]?.stateId).toBe(target);
        expect(commands[0]?.command).toMatch(/(?:^|[\s=])'108'(?:[\s;]|$)/);
        expect(commands[0]?.command).not.toContain("'00108'");
        expect(acceptedOutcomes(host)).toEqual([{ source: 'openPullRequest', target, acceptedOutcome: guard }]);
        expect(host.statuses).toContain(`→ ${guard}`);
        expect(scriptEvents(host)).toEqual(guard === 'opened'
          ? [
              { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 0 },
              { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
            ]
          : [{ stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 }]);
        if (guard === 'reportedMerged') {
          expect(commands[0]?.command).toContain("'confirm-only'");
          expect((firstScriptPosition?.recoveryCheckpoint?.machine as { context?: Record<string, unknown> })?.context?.mergePolicy)
            .toBeUndefined();
          expect(await ghCommands(host)).toEqual(['api graphql (merge observation)']);
        }
        expect(await mergeSubmissions(host)).toEqual([]);
        expect(await host.pushLog()).toEqual(pushes);
        expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(head);
        expect(await remoteBranchHead(host)).toBe(head);
      } finally {
        await runtime.dispose();
      }
    }

    it.each([108, '108', '00108'])(
      'admits %j once, retains the original candidate, and carries canonical 108 to the next command',
      async (pullRequest) => {
        const candidate = openingCandidate(guard, pullRequest);
        await assertAcceptedOpening(await openingIdentifierFixture(guard, [candidate]), candidate);
      },
    );

    const invalidNumbers = [0, -108, 108.5, 2_147_483_648, true, '#108'];
    it.each(invalidNumbers)('corrects refused identifier %j once without replacing delivery evidence', async (pullRequest) => {
      const refused = openingCandidate(guard, pullRequest);
      const corrected = openingCandidate(guard, '00108');
      await assertAcceptedOpening(await openingIdentifierFixture(guard, [refused, corrected]), corrected, refused);
    });

    it.each(invalidNumbers)('parks two refused identifiers starting with %j before the malformed-output fallback', async (pullRequest) => {
      const refused = openingCandidate(guard, pullRequest);
      const second = openingCandidate(guard, pullRequest === '#108' ? 0 : '#108');
      const { host, head, pushes, report } = await openingIdentifierFixture(guard, [refused, second]);
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));
      try {
        expect(await runtime.handleBossInput({ text: CALLER_INPUT, signal: new AbortController().signal }))
          .toMatchObject({
            outcome: 'failed', state: { stateId: 'failed' },
            error: { cause: { code: 'judge-failed', evidence: { reason: 'corrective semantic candidate is invalid' } } },
          });
        expect(host.judgePrompts).toHaveLength(2);
        expect(host.playerCalls).toHaveLength(1);
        expect(host.effectLedger.snapshot().boundaries[0]).toMatchObject({
          initialSemanticCandidate: refused, semanticCandidate: second,
          finalText: report, correctionBudget: { limit: 1, spent: true },
          physicalReceipt: { classification: 'unchanged', after: { head } },
        });
        expect(acceptedOutcomes(host)).toEqual([]);
        expect(host.statuses.filter((status) => status.startsWith('→ '))).toEqual([]);
        expect(scriptEvents(host)).toEqual([]);
        expect(await host.ghLog()).toEqual([]);
        expect(await host.pushLog()).toEqual(pushes);
      } finally {
        await runtime.dispose();
      }
    });

    it.each(['not-yet', 'none-can-fit'] as const)('parks a correction read as %s without running a delivery script', async (reading) => {
      const refused = openingCandidate(guard, '#108');
      const account = 'The report does not identify an admissible pull request number.';
      const { host, head, pushes, report } = await openingIdentifierFixture(guard, [refused, { reading, account }]);
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));
      try {
        expect(await runtime.handleBossInput({ text: CALLER_INPUT, signal: new AbortController().signal }))
          .toMatchObject({
            outcome: 'failed', state: { stateId: 'failed' },
            error: { cause: { code: 'no-outcome', evidence: { reply: reading, account } } },
          });
        expect(host.judgePrompts).toHaveLength(2);
        expect(host.playerCalls).toHaveLength(1);
        expect(host.effectLedger.snapshot().boundaries[0]).toMatchObject({
          finalText: report, correctionBudget: { limit: 1, spent: true },
          physicalReceipt: { classification: 'unchanged', after: { head } },
        });
        expect(acceptedOutcomes(host)).toEqual([]);
        expect(scriptEvents(host)).toEqual([]);
        expect(await host.ghLog()).toEqual([]);
        expect(await host.pushLog()).toEqual(pushes);
      } finally {
        await runtime.dispose();
      }
    });
  });

  it('confirms an opening reportedMerged independently without publication, check wait or merge submission', async () => {
    const candidate = openingCandidate('reportedMerged', '00108');
    const { host, head, pushes } = await openingIdentifierFixture('reportedMerged', [candidate]);
    await host.confirmMerge(head);
    await host.setMergeObservations({});
    expect((await runDelivery(host)).output).toEqual({
      status: 'merged', pullRequest: '108', pullRequestUrl: `${REPOSITORY_URL}/pull/108`, localDefaultUpdated: true,
    });
    expect(host.playerCalls).toHaveLength(1);
    expect(host.judgePrompts).toHaveLength(1);
    expect(await ghCommands(host)).toEqual([
      'api graphql (merge observation)', 'api graphql (local update)', 'api graphql (branch dependents)',
    ]);
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(await host.pushLog()).toEqual(pushes);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 0 },
      { stateId: 'updateLocalDefault', sourceItem: 'PR-7', exitStatus: 0 },
    ]);
  });

  it.each<[string, MergeObservation]>([
    ['no acceptance', {}],
    ['unreadable state', 'network failure'],
    ['a different merged head', { state: 'MERGED', head: 'a'.repeat(40) }],
  ])('reports an unconfirmed merge when a submitted mutation returns zero with %s', async (_scenario, observation) => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    const main = await git(host.repo, 'rev-parse', 'main');
    await host.setMergeAction('acknowledge');
    await host.setMergeObservations({}, observation);
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = terminalOf(await runtime.handleBossInput({
        text: CALLER_INPUT, signal: new AbortController().signal,
      }), host);
      expect(result.output).toEqual(mergeUnconfirmed);
      // delivered-runs-6: a submitted mutation and a different merged head leave opening proof partial.
      expect(runtime.describeDelivery!().record.milestones).toEqual([prMilestone(head, OPENING_ACCEPTED, false)]);
    } finally {
      await runtime.dispose();
    }
    expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${head} MERGE`]);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 0 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await git(host.repo, 'branch', '--show-current')).toBe(BRANCH);
    expect(await git(host.repo, 'rev-parse', 'main')).toBe(main);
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

  it('publishes under an unchanged receipt and delivers with a numeric Judge reply', async () => {
    const opened = { ...OPENED, pullRequest: 12 };
    const host = await harness({
      players: [publishedCoder],
      judges: [opened],
    });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
      host,
    );

    expect(result.stateDescription).toBe(prMachine.config.states.mergedLocalUpdated.description);
    expect(result.output).toEqual(merged());
    // The port receives the canonical local role id; the host binding maps
    // it to the stable `dev.coder` player. The whole caller input is quoted.
    expect(host.playerCalls).toHaveLength(1);
    expect(host.playerCalls[0]).toMatchObject({ playerId: 'coder', resume: false });
    // The prefix pass puts the instructions first and the relay last (DR-065).
    expect(host.playerCalls[0]?.prompt.startsWith('Role: coder · Model: Claude Opus 5\n' + PLAYER_FINISH_INSTRUCTION + '\n\nIdentify the delivery on GitHub.')).toBe(true);
    expect(host.playerCalls[0]?.prompt).toContain(
      `> Original request: ${CALLER_INPUT.replaceAll('\n', '\n> ')}`,
    );
    expect(host.playerCalls[0]?.prompt).toContain('never force-push.');
    // The judge retains exact delivery identities and policy. The receipt owns the head.
    expect(host.judgePrompts).toHaveLength(1);
    for (const field of Object.keys(opened).filter((key) => key !== 'guard')) {
      expect(host.judgePrompts[0]).toContain(field);
    }
    expect(host.judgePrompts[0]).toContain('`publishedHead` (effect-owned)');
    expect(host.childRequests).toEqual([]);

    // Pushing the branch changed neither HEAD nor the worktree projection:
    // the one governed boundary proves `unchanged`, and the scripts hold none.
    const ledger = host.effectLedger.snapshot();
    expect(ledger.boundaries).toHaveLength(1);
    expect(ledger.boundaries[0]).toMatchObject({
      correctionBudget: { limit: 1, spent: false },
      physicalReceipt: { classification: 'unchanged', after: { head: branchHead } },
    });
    expect(ledger.boundaries[0]?.semanticCandidate).toEqual(opened);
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
      'api graphql (merge observation)',
      `mergePullRequest ${PULL_REQUEST_ID} ${branchHead} MERGE`,
      'api graphql (merge observation)',
      'api graphql (local update)',
      'api graphql (branch dependents)',
    ]);
    expect(await host.sleepLog()).toEqual([]);

    // The default branch was checked out and advanced to the GitHub merge.
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    const remoteMain = await git(host.remote, 'rev-parse', 'main');
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(remoteMain);
    expect(await git(host.repo, 'rev-list', '--count', `${branchHead}..HEAD`)).toBe('1');
    expect(await git(host.repo, 'branch', '--list', BRANCH)).toBe('');
    expect(await remoteBranchHead(host)).toBe(branchHead);
    const view = runtime.describe!();
    expect(view.state.stateId).toBe('mergedLocalUpdated');
    expect(view.stateDescription).toBe(prMachine.config.states.mergedLocalUpdated.description);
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
      host,
    );

    expect(result.output).toMatchObject({ status: 'merged', localDefaultUpdated: true });
    expect(await ghCommands(host)).toContain('api graphql (local update)');
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    await runtime.dispose();
  });

  it('reports the merge when checking out default would displace local work', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    const defaultHead = await git(host.repo, 'rev-parse', 'main');
    const featureHead = await git(host.repo, 'rev-parse', 'HEAD');
    await writeFile(join(host.repo, 'retry.txt'), 'staged change\n');
    await git(host.repo, 'add', 'retry.txt');
    await writeFile(join(host.repo, 'retry.txt'), 'unstaged change\n');
    await writeFile(join(host.repo, '.ide-notes'), 'untracked work\n');
    const before = await git(host.repo, 'status', '--porcelain');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
      host,
    );

    expect(result.stateDescription).toBe(
      prMachine.config.states.mergedLocalNotUpdated.description,
    );
    expect(result.output).toEqual(merged(false));
    expect(scriptEvents(host).at(-1)).toMatchObject({
      stateId: 'updateLocalDefault',
      sourceItem: 'PR-7',
    });
    expect((scriptEvents(host).at(-1) as { exitStatus: number }).exitStatus).not.toBe(0);
    expect(await git(host.repo, 'branch', '--show-current')).toBe(BRANCH);
    expect(await git(host.repo, 'rev-parse', 'main')).toBe(defaultHead);
    expect(await git(host.remote, 'rev-parse', 'main')).not.toBe(defaultHead);
    expect(await git(host.repo, 'rev-parse', BRANCH)).toBe(featureHead);
    expect(await git(host.repo, 'status', '--porcelain')).toBe(before);
    expect(await git(host.repo, 'show', ':retry.txt')).toBe('staged change');
    expect(await readFile(join(host.repo, 'retry.txt'), 'utf8')).toBe('unstaged change\n');
    expect(await readFile(join(host.repo, '.ide-notes'), 'utf8')).toBe('untracked work\n');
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
      host,
    );

    expect(result.output).toMatchObject({ status: 'merged' });
    const commands = await ghCommands(host);
    expect(commands.filter((command) => command === 'api graphql')).toHaveLength(6);
    expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${branchHead} MERGE`]);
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
    }), host);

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

    expect(terminalOf(result, host).output).toEqual(checksFailed(BLOCKED_REPORT));
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await ghCommands(host)).toEqual(['api graphql', 'api graphql (merge observation)']);
    expect(await host.sleepLog()).toEqual([]);
    await runtime.dispose();
  });

  it.each([['branch protection', null], ['ruleset', null], ['branch protection', 'SUCCESS']] as const)('diagnoses an outstanding check required by %s with rollup %s', async (requiredCheck, rollup) => {
    const host = await harness({
      ...diagnose(blocked),
    });
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({ rollup, requiredCheck, ...(rollup ? { checks: [{ name: 'early', isRequired: false }] } : {}) });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    });

    expect(terminalOf(result, host).output).toEqual(checksFailed(BLOCKED_REPORT));
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await ghCommands(host)).toEqual([...Array.from({ length: 6 }, () => 'api graphql'), 'api graphql (merge observation)']);
    expect(await host.waitLog()).toEqual([
      `poll ${branchHead}`,
      ...Array.from({ length: 5 }, () => ['sleep 10', `poll ${branchHead}`]).flat(),
    ]);
    await runtime.dispose();
  });

  it('accepts a green rollup with the required check on the pinned head', async () => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    await host.setChecks(
      { requiredCheck: 'branch protection', checks: [{ name: 'early', isRequired: false }] },
      { requiredCheck: 'ruleset', integrationId: 17, checks: [{ context: 'ci', creator: { __typename: 'Bot', login: 'ci' }, isRequired: true }] },
    );
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    }), host);

    expect(result.output).toMatchObject({ status: 'merged' });
    expect((await ghCommands(host)).filter((command) => command === 'api graphql')).toEqual(['api graphql', 'api graphql']);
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
    await host.setChecks(...Array.from({ length: 6 }, () => [emptyPage, {
      rollup: null,
      requiredCheck: 'ruleset' as const,
      after: 'rulesAfter=next-rules',
    }]).flat());
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = await runtime.handleBossInput({
      text: CALLER_INPUT, signal: new AbortController().signal,
    });

    expect(terminalOf(result, host).output).toEqual(checksFailed(BLOCKED_REPORT));
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await host.waitLog()).toEqual([
      ...Array.from({ length: 6 }, (_, index) => [
        ...(index === 0 ? [] : ['sleep 10']),
        `poll ${branchHead}`,
        `poll ${branchHead} rulesAfter=next-rules`,
      ]).flat(),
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
      host,
    );

    expect(result.stateDescription).toBe(
      prMachine.config.states.notPublished.description,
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
      host,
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
      host,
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
            checksAfterFix: [...Array<CheckObservation>(6).fill('network failure'), { rollup: 'FAILURE', checks: [{ name: 'retry-docs', isRequired: true }] }],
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
    await host.setChecks(...Array<CheckObservation>(6).fill('network failure'), { rollup: 'FAILURE', checks: [{ name: 'retry-integration', isRequired: true }] });

    const runtime = linkedRuntime(host);
    const deliveryAtScriptStart: Array<[string, readonly PlaybookDeliveryMilestone[]]> = [];
    await runtime.init(rootSession({
      ...host.ports,
      async recordStep(step) {
        if (step.kind === 'script' && step.result === undefined) {
          deliveryAtScriptStart.push([step.stateId, runtime.describeDelivery!().record.milestones]);
        }
      },
    }));
    const result = terminalOf(await runtime.handleBossInput({
      text: input, signal: new AbortController().signal,
    }), host);

    expect(result.stateDescription).toBe(prMachine.config.states.mergedLocalUpdated.description);
    expect(result.output).toEqual({
      status: 'merged',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      localDefaultUpdated: true,
    });
    // delivered-runs-6: each accepted arm replaces the proof before its next script starts.
    const opened = [prMilestone(originalHead, OPENING_ACCEPTED, false)];
    const firstRepair = [prMilestone(firstReviewedHead, 'Repaired PR head confirmed', false)];
    const secondRepair = [prMilestone(secondReviewedHead, 'Repaired PR head confirmed', false)];
    const confirmedMerge = [prMilestone(secondReviewedHead, 'Pull request merged', true)];
    expect(deliveryAtScriptStart).toEqual([
      ['waitForChecks', opened],
      ['waitForChecks', opened],
      ['publishFix', opened],
      ['waitForFixChecks', firstRepair],
      ['waitForChecks', firstRepair],
      ['publishFix', firstRepair],
      ['waitForFixChecks', secondRepair],
      ['mergePullRequest', secondRepair],
      ['updateLocalDefault', confirmedMerge],
    ]);
    expect(runtime.describeDelivery!().record.milestones).toEqual(confirmedMerge);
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
      expect(text).toContain('Require clean independent review of the full proposed delivery from the merge base with the pinned target branch through the final repaired revision.');
      expect(text).toContain('Fix only the diagnosed repository cause, in the simplest reliable way within the original request.');
      expect(text).toContain('Preserve the original IR reference and Verification obligations.');
      expect(text).toContain('Run all original and repair verification checks at that revision, including checks whose inputs changed during review.');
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
      [
        ...[originalHead, firstReviewedHead].flatMap((head) => [
          `poll ${head}`, ...Array.from({ length: 5 }, () => ['sleep 5', `poll ${head}`]).flat(), `poll ${head}`,
        ]),
        `poll ${secondReviewedHead}`,
      ],
    );
    expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${secondReviewedHead} MERGE`]);
    expect(await git(host.repo, 'merge-base', '--is-ancestor', secondReviewedHead, 'HEAD')).toBe('');
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(await git(host.remote, 'rev-parse', 'main'));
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
    expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${fixCommit} MERGE`]);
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
      host,
    );

    expect(result.stateDescription).toBe(
      prMachine.config.states.fixFailed.description,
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
    expect(await ghCommands(host)).toEqual(['api graphql', 'api graphql (merge observation)']);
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
      host,
    );

    expect(result.output).toEqual({
      status: 'not-merged',
      reason: 'fix-failed',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
      childResult: { playbookId: 'code', status: 'ok', output: insufficient },
    });
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    await runtime.dispose();
  });

  it.each(['review-blocked', 'review-failed'] as const)('relays a resolved %s CODE result', async (status) => {
    const lastCodeCommit = 'f'.repeat(40);
    const insufficient = status === 'review-blocked'
      ? { status, lastCodeCommit, assessment: { verdict: 'blocked', evaluatedRevision: lastCodeCommit, reviewerOutput: 'The required check failed.' } }
      : { status, lastCodeCommit, error: { name: 'AbortError', message: 'Review interrupted.' } };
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
      host,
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

  it.each(['conditional review', 'unsolicited design witness', 'abbreviated revision'] as const)(
    'stops a repair with %s before pushing the committed and verified change', async (scenario) => {
      let repairHead = '';
      let output: Record<string, unknown> | undefined;
      const host = await harness({
        ...diagnose(actionable),
        children: [async () => {
          repairHead = await simulateFix(host);
          output = scenario === 'conditional review' ? {
            status: 'ready-with-findings',
            lastCodeCommit: repairHead,
            finalEvaluatedRevision: repairHead,
            reviewerOutput: 'A remaining finding needs a correction.',
          } : scenario === 'unsolicited design witness' ? {
            ...codeComplete(repairHead),
            verifiedDesign: {
              sourceReviewId: '10000000-0000-4000-8000-000000000002',
              designRevision: originalHead,
              firstImplementationCommit: repairHead,
            },
          } : {
            ...codeComplete(repairHead),
            finalEvaluatedRevision: repairHead.slice(0, 8),
          };
          return settledCode(1, output);
        }],
      });
      const originalHead = await git(host.repo, 'rev-parse', 'HEAD');
      await host.setChecks({ rollup: 'FAILURE' });
      const runtime = linkedRuntime(host);
      await runtime.init(rootSession(host.ports));
      try {
        const result = terminalOf(await runtime.handleBossInput({
          text: CALLER_INPUT, signal: new AbortController().signal,
        }), host);
        expect(result.terminal).toMatchObject({ stateId: 'fixFailed', kind: 'failure' });
        expect(result.output).toStrictEqual({
          status: 'not-merged', reason: 'fix-failed', pullRequest: '12', pullRequestUrl: PULL_REQUEST_URL,
          childResult: { playbookId: 'code', status: 'ok', output },
        });
        expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(repairHead);
        expect(await git(host.repo, 'log', '-1', '--format=%B')).toContain(VERIFICATION_RESULT);
        expect(await remoteBranchHead(host)).toBe(originalHead);
        expect(await host.pushLog()).toHaveLength(1);
        expect(await host.waitLog()).toEqual([`poll ${originalHead}`]);
        expect(await mergeSubmissions(host)).toEqual([]);
        expect(scriptEvents(host)).toEqual([
          { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
          { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
        ]);
        expect(runtime.describeDelivery!().record.milestones).toEqual([
          prMilestone(originalHead, OPENING_ACCEPTED, false),
        ]);
      } finally {
        await runtime.dispose();
      }
    },
  );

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
      host,
    );

    expect(result.stateDescription).toBe(
      prMachine.config.states.fixNotPublished.description,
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
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await host.pushLog()).toHaveLength(2);
    expect(await remoteBranchHead(host)).toBe(priorHead);
    expect(await host.waitLog()).toEqual([`poll ${priorHead}`]);
    expect(await mergeSubmissions(host)).toEqual([]);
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
    const publishedHead = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
      host,
    );

    expect(result.output).toEqual({
      status: 'not-merged',
      reason: 'fix-not-published',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    // delivered-runs-6: a pushed candidate without GitHub confirmation leaves the prior proof intact.
    expect(runtime.describeDelivery!().record.milestones).toEqual([prMilestone(publishedHead, OPENING_ACCEPTED, false)]);
    const commands = await ghCommands(host);
    // The initial pin check precedes twelve confirmation queries.
    expect(commands.filter((command) => command === 'api graphql (publication)')).toHaveLength(13);
    expect(await host.sleepLog()).toEqual(Array.from({ length: 11 }, () => '5'));
    expect(await mergeSubmissions(host)).toEqual([]);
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
      host,
    );

    expect(result.output).toEqual(checksFailed(report));
    expect(host.childRequests).toHaveLength(1);
    expect(host.playerCalls[2]?.prompt).toContain(ACTIONABLE_REPORT);
    expect(host.playerCalls[2]?.prompt).toContain(fixHead);
    expect(acceptedOutcomes(host).at(-1)).toEqual({
      source: 'diagnoseChecks', target: 'mergePullRequest', acceptedOutcome: 'blocked',
    });
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'publishFix', sourceItem: 'PR-4', exitStatus: 0 },
      { stateId: 'waitForFixChecks', sourceItem: 'PR-5', exitStatus: 1 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await host.waitLog()).toEqual([`poll ${priorHead}`, `poll ${fixHead}`]);
    expect(await mergeSubmissions(host)).toEqual([]);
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
    const pushes = await host.pushLog();
    const failedWait = [`poll ${head}`, ...Array.from({ length: 5 }, () => ['sleep 5', `poll ${head}`]).flat()];
    expect(await host.waitLog()).toEqual(failedWait);

    const runtime = linkedRuntime(host);
    await runtime.restore!(rootSession(host.ports), saved);
    try {
      expect(runtime.describe!().actions).toContainEqual(expect.objectContaining({ id: 'retry:step', standing: 'ready' }));
      const receipt = await runtime.apply!({
        actionId: 'retry:step', key: 'resume-wait', signal: new AbortController().signal,
      });
      expect(receipt.disposition).toBe('executed');
      if (receipt.disposition !== 'executed') throw new Error('expected a retried step');
      expect(terminalOf(receipt.run, host).output).toEqual(checksFailed(exhaustedReport));
      expect(await host.waitLog()).toEqual([...failedWait, ...failedWait]);
      expect(host.playerCalls.map(({ playerId }) => playerId)).toEqual(['coder', 'coder', 'coder']);
      expect(host.childRequests).toEqual([]);
      expect(await mergeSubmissions(host)).toEqual([]);
      expect(await host.pushLog()).toEqual(pushes);
      expect(acceptedOutcomes(host).at(-1)).toEqual({
        source: 'diagnoseChecks', target: 'mergePullRequest', acceptedOutcome: 'waitAgain',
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
        expect(await mergeSubmissions(host)).toEqual([]);
        if (scenario === 'changed PR base' || scenario === 'divergent remote') {
          expect(receipt.disposition).toBe('executed');
          if (receipt.disposition !== 'executed') throw new Error('expected a retried step');
          expect(terminalOf(receipt.run, host).output).toEqual({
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
      }), host);
      expect(result.output).toEqual(checksFailed(report));
      expect(host.playerCalls[1]?.prompt).toContain(publishedHead);
      expect(host.effectLedger.snapshot().boundaries.at(-1)?.physicalReceipt).toMatchObject({
        classification: 'unchanged', after: { head: localMain },
      });
      expect(host.childRequests).toEqual([]);
      expect(await ghCommands(host)).toEqual(['api graphql', 'api graphql (merge observation)']);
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
    await host.setMergeAction('refuse');
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    const remoteMain = await git(host.repo, 'rev-parse', 'origin/main');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    const result = terminalOf(
      await runtime.handleBossInput({
        text: CALLER_INPUT,
        signal: new AbortController().signal,
      }),
      host,
    );

    expect(result.stateDescription).toBe(prMachine.config.states.mergeUnconfirmed.description);
    expect(result.output).toEqual(mergeUnconfirmed);
    expect(await ghCommands(host)).toEqual([
      'api graphql',
      'api graphql (merge observation)',
      `mergePullRequest ${PULL_REQUEST_ID} ${branchHead} MERGE`,
      'api graphql (merge observation)',
    ]);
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

  it.each<[
    string,
    'repository' | 'squash' | 'rebase',
    Exclude<MergeObservation, string>,
    MergeMethod,
  ]>([
    ['squash before rebase', 'repository', { allowed: ['REBASE', 'SQUASH'] }, 'SQUASH'],
    ['rebase when it is the only allowed option', 'repository', { allowed: ['REBASE'] }, 'REBASE'],
    ['the fixed squash method', 'squash', {}, 'SQUASH'],
    ['squash on a linear-history base', 'repository', { linearHistory: true }, 'SQUASH'],
    ['rebase when a base rule excludes the other methods', 'repository', {
      rules: [{ type: 'PULL_REQUEST', parameters: { allowedMergeMethods: ['REBASE'] } }],
    }, 'REBASE'],
  ])('submits %s and updates default even when the feature branch is kept', async (_label, mergePolicy, observation, method) => {
    const host = await harness({ players: [publishedCoder], judges: [{ ...OPENED, mergePolicy }] });
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setMergeObservations(observation);
    expect((await runDelivery(host)).output).toEqual(merged());
    expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${head} ${method}`]);
    expect(await git(host.repo, 'branch', '--show-current')).toBe('main');
    expect(await git(host.repo, 'rev-parse', 'main')).toBe(await git(host.remote, 'rev-parse', 'main'));
    expect(await git(host.repo, 'rev-parse', BRANCH)).toBe(head);
    expect(await remoteBranchHead(host)).toBe(head);
  });

  it('reconciles a merge that completed when the submission acknowledgement was lost', async () => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setMergeAction('acknowledgement lost');
    expect((await runDelivery(host)).output).toEqual(merged());
    expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${head} MERGE`]);
  });

  const queue = { queueMethod: 'MERGE', mergeState: 'BLOCKED' } as const;
  const queued = { ...queue, queueEntry: { state: 'AWAITING_CHECKS' } } as const;

  const enabled = { autoMergeAllowed: true } as const;
  const standing = { ...enabled, autoMergeMethod: 'MERGE' } as const;
  const required = [{ name: 'ci', isRequired: true }];
  const running = { rollup: 'PENDING', checks: required } as const;
  const failed = { rollup: 'FAILURE', checks: required } as const;
  const enable = (head: string, method: MergeMethod = 'MERGE') =>
    `enablePullRequestAutoMerge ${PULL_REQUEST_ID} ${head} ${method}`;

  describe.each(['direct', 'called'])('observed PR delivery (%s, playbook-71)', (entry) => {
    const deliver = entry === 'called' ? runThroughCaller : runDelivery;

    it.each<[string, CheckObservation[], string[]]>([
      ['registering', [{ rollup: null }, {}], ['10']],
      ['running', [running, {}], ['10']],
      ['green', [{}], []],
      ['failed', [failed], []],
      ['merged before the wait', [{ complete: 'MERGE' }], []],
      ['merged during the wait', [running, { complete: 'MERGE', ...failed }], ['10']],
    ])('follows the same opening report when checks are %s', async (state, observations, sleeps) => {
      const host = await harness(diagnose(blocked));
      const head = await git(host.repo, 'rev-parse', 'HEAD');
      await host.setChecks(...observations);
      const failure = state === 'failed';
      expect((await deliver(host)).output).toEqual(failure ? checksFailed(BLOCKED_REPORT) : merged());
      expect(await host.sleepLog()).toEqual(sleeps);
      expect(await mergeSubmissions(host)).toEqual(failure || state.startsWith('merged') ? [] :
        [`mergePullRequest ${PULL_REQUEST_ID} ${head} MERGE`]);
      expect(host.childRequests).toEqual([]);
      expect(await remoteBranchHead(host)).toBe(head);
    });

    it.each<[string, string, Exclude<CheckObservation, string>, MergeMethod]>([
      ['published', 'squash', {}, 'SQUASH'],
      ['reused', 'repository', { linearHistory: true }, 'SQUASH'],
      ['queued', 'repository', { queueMethod: 'REBASE' }, 'REBASE'],
    ])('requests the permitted method before waiting on a %s delivery', async (scenario, policy, rules, method) => {
      const reused = scenario === 'reused';
      const host = await harness({
        players: [reused ? {
          ...publishedCoder, repositoryEffect: 'unchanged',
          finalText: `Everything up-to-date. Verified ${PULL_REQUEST_URL} at the reviewed revision on ${BRANCH} into main. Use repository policy.`,
        } : { ...publishedCoder, finalText: publishedCoder.finalText!.replace('policy is repository', 'policy is ' + policy) }],
        judges: [{ ...OPENED, mergePolicy: policy }],
      });
      if (reused) await git(host.repo, 'push', '--quiet', '-u', 'origin', BRANCH);
      const head = await git(host.repo, 'rev-parse', 'HEAD');
      const published = await host.pushLog();
      const accepted = scenario === 'queued'
        ? { ...rules, queueEntry: { state: 'QUEUED' } }
        : { ...rules, autoMergeMethod: method };
      await host.setChecks({ ...enabled, ...rules, ...running }, { ...accepted, ...running }, {
        ...accepted, rollup: 'FAILURE', checks: [
          { name: 'ci', isRequired: true, conclusion: 'SUCCESS' },
          { name: 'optional', isRequired: false, conclusion: 'FAILURE' },
        ],
      });
      await host.setMergeObservations(accepted, { complete: method });
      expect((await deliver(host)).output).toEqual(merged());
      expect((await host.waitLog()).slice(0, 4)).toEqual([
        `poll ${head}`, `enable ${head} ${method}`, `poll ${head}`, 'sleep 10',
      ]);
      expect(await mergeSubmissions(host)).toEqual([enable(head, method)]);
      expect(await host.sleepLog()).toEqual(['10', '5']);
      expect(host.childRequests).toEqual([]);
      if (reused) expect(await host.pushLog()).toEqual(published);
    });

    it('enables the repaired head independently and recognizes a merge during its wait', async () => {
      let repaired = '';
      const host = await harness({
        ...diagnose(actionable),
        children: [async () => {
          repaired = await simulateFix(host, { checksAfterFix: [
            { ...enabled, ...running }, { ...standing, ...running }, { complete: 'MERGE' },
          ] });
          return settledCode(1, codeComplete(repaired));
        }],
      });
      const initial = await git(host.repo, 'rev-parse', 'HEAD');
      await host.setChecks({ ...enabled, ...failed }, { ...standing, ...failed });
      expect((await deliver(host)).output).toEqual(merged());
      expect(await mergeSubmissions(host)).toEqual([enable(initial), enable(repaired)]);
      expect(await remoteBranchHead(host)).toBe(repaired);
      expect(await host.sleepLog()).toEqual(['10']);
      expect(scriptEvents(host)).toContainEqual({ stateId: 'waitForFixChecks', sourceItem: 'PR-5', exitStatus: 0 });
    });
  });

  it.each(['disabled', 'refused', 'draft', 'ready'] as const)(
    'respects auto-merge eligibility and keeps the checked fallback (%s)', async (scenario) => {
      const host = await harness({
        players: [publishedCoder], judges: [OPENED],
        enableResponse: scenario === 'refused' ? 'refused' : 'accepted',
      });
      const head = await git(host.repo, 'rev-parse', 'HEAD');
      const ready = scenario === 'ready';
      const open = { autoMergeAllowed: scenario !== 'disabled', draft: scenario === 'draft' };
      await host.setChecks({ ...open, ...running }, { ...(ready ? standing : open), ...running }, ready ? standing : {});
      if (ready) await host.setMergeObservations(standing, { complete: 'MERGE' });
      expect((await runDelivery(host)).output).toEqual(merged());
      expect(await mergeSubmissions(host)).toEqual([
        ...((ready || scenario === 'refused') ? [enable(head)] : []),
        ...(ready ? [] : [`mergePullRequest ${PULL_REQUEST_ID} ${head} MERGE`]),
      ]);
      const commands = await ghCommands(host);
      if (!ready) {
        const checked = commands.indexOf('api graphql (merge observation)');
        expect(checked).toBeGreaterThan(commands.lastIndexOf('api graphql'));
        expect(checked).toBeLessThan(commands.findIndex((command) => command.startsWith('mergePullRequest ')));
      }
    },
  );

  describe.each(['initial', 'repaired'])('acceptance on the %s head', (stage) => {
    describe.each(['direct', 'called'])('required workflow and scanning rules (%s)', (entry) => {
      const deliver = entry === 'called' ? runThroughCaller : runDelivery;

      async function registrationWait(observations: CheckObservation[], succeeds: boolean) {
        const repair = stage === 'repaired';
        // A required failure after the authored sequence bounds an incorrect
        // extra poll by evidence, including after the sixth empty observation.
        const bounded = [...observations, { ...standing, ...failed }];
        const host = await harness({
          ...diagnose(...(repair ? [actionable, blocked] : [blocked])),
          children: [async () => settledCode(1, codeComplete(await simulateFix(host, { checksAfterFix: bounded })))],
        });
        const initial = await git(host.repo, 'rev-parse', 'HEAD');
        await host.setChecks(...(repair ? [failed] : bounded));
        // Even a premature transition settles by evidence, so a regression
        // reports the wrong result instead of waiting on a time limit.
        await host.setMergeObservations(standing, { complete: 'MERGE' });

        expect((await deliver(host)).output).toEqual(succeeds ? merged() : checksFailed(BLOCKED_REPORT));
        const head = await remoteBranchHead(host);
        expect(await host.waitLog()).toEqual([
          ...(repair ? [`poll ${initial}`] : []), `poll ${head}`,
          ...observations.slice(1).flatMap(() => ['sleep 10', `poll ${head}`]),
          ...(succeeds && !observations.some((observation) => typeof observation !== 'string' && observation.complete)
            ? ['sleep 5'] : []),
        ]);
        expect(await mergeSubmissions(host)).toEqual([]);
        expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(repair ? ['code'] : []);
        expect(scriptEvents(host)).toContainEqual({
          stateId: repair ? 'waitForFixChecks' : 'waitForChecks', sourceItem: repair ? 'PR-5' : 'PR-2',
          exitStatus: succeeds ? 0 : 1,
        });
      }

      const registrationCases = [
        ['WORKFLOWS', 'optional running under failure', {
          rollup: 'FAILURE', checks: [
            { name: 'optional-failure', isRequired: false, conclusion: 'FAILURE' },
            { name: 'optional-running', isRequired: false, status: 'IN_PROGRESS', conclusion: null },
          ],
        }, null],
        ['REQUIRED_WORKFLOW_STATUS_CHECKS', 'pending empty rollup', { rollup: 'PENDING', checks: [] }, 'SUCCESS'],
        ['CODE_SCANNING', 'expected empty rollup', { rollup: 'EXPECTED', checks: [] }, 'SUCCESS'],
      ] as const;

      it.each(registrationCases)(
        'registration wait holds %s with %s until a later required failure', async (rule, _activity, pending) => {
          const policy = { ...standing, mergeState: 'BLOCKED', rules: [{ type: rule, parameters: {} }] };
          await registrationWait([
            ...Array<CheckObservation>(8).fill({ ...policy, ...pending, checks: [...pending.checks] }),
            { ...policy, ...failed },
          ], false);
        },
      );

      it.each(registrationCases)(
        'registration wait resets absence after %s resumes with %s and requires six absences', async (rule, _activity, pending, rollup) => {
          const policy = { ...standing, mergeState: 'BLOCKED', rules: [{ type: rule, parameters: {} }] };
          const absent: CheckObservation = { ...policy, rollup: null, checks: [] };
          await registrationWait([
            ...Array<CheckObservation>(5).fill(absent),
            ...Array<CheckObservation>(8).fill({ ...policy, ...pending, checks: [...pending.checks] }),
            ...Array<CheckObservation>(6).fill({ ...policy, rollup, checks: [] }),
          ], true);
        },
      );

      it('registration wait preserves exact merge precedence over missing and failed requirements', async () => {
        await registrationWait([{
          ...standing, complete: 'MERGE', requiredCheck: 'ruleset',
          rules: [{ type: 'WORKFLOWS', parameters: {} }],
          rollup: 'FAILURE', checks: [{ name: 'different-required-check', isRequired: true, conclusion: 'FAILURE' }],
        }], true);
      });

      it.each([
        ['WORKFLOWS', 'BLOCKED', 'auto-merge'],
        ['REQUIRED_WORKFLOW_STATUS_CHECKS', 'BEHIND', 'auto-merge'],
        ['CODE_SCANNING', 'UNSTABLE', 'auto-merge'],
        ['WORKFLOWS', 'BLOCKED', 'queue'],
      ] as const)('continues green checks into merge with %s rules and %s mergeability under %s', async (rule, mergeState, acceptance) => {
        const repair = stage === 'repaired';
        const observation = {
          ...(acceptance === 'queue' ? queued : standing), mergeState, rules: [{ type: rule, parameters: {} }],
          checks: required,
        };
        const host = await harness({
          ...diagnose(...(repair ? [actionable, blocked] : [blocked])),
          children: [async () => settledCode(1, codeComplete(await simulateFix(host, { checksAfterFix: [observation] })))],
        });
        const initial = await git(host.repo, 'rev-parse', 'HEAD');
        await host.setChecks(...(repair ? [failed] : [observation]));
        await host.setMergeObservations(...Array<MergeObservation>(8).fill(observation), { complete: 'MERGE' });

        expect((await deliver(host)).output).toEqual(merged());
        const head = await remoteBranchHead(host);
        expect(await host.waitLog()).toEqual([
          ...(repair ? [`poll ${initial}`] : []), `poll ${head}`, ...Array<string>(8).fill('sleep 5'),
        ]);
        expect(await host.sleepLog()).toEqual(Array<string>(8).fill('5'));
        expect(await mergeSubmissions(host)).toEqual([]);
        expect(acceptedOutcomes(host)).toMatchObject([
          { acceptedOutcome: 'opened' }, ...(repair ? [{ acceptedOutcome: 'actionable' }] : []),
        ]);
        expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(repair ? ['code'] : []);
        expect(scriptEvents(host)).toContainEqual({
          stateId: repair ? 'waitForFixChecks' : 'waitForChecks', sourceItem: repair ? 'PR-5' : 'PR-2', exitStatus: 0,
        });
      });

      it.each(['branch protection', 'ruleset', 'no acceptance'] as const)(
        'diagnoses six idle observations with unresolved requirements (%s)', async (scenario) => {
          const repair = stage === 'repaired';
          const missing: CheckObservation = {
            ...(scenario === 'no acceptance' ? {} : { ...standing, requiredCheck: scenario }),
            mergeState: 'BLOCKED', rules: [{ type: 'WORKFLOWS', parameters: {} }],
            checks: [{ name: 'other', isRequired: false }],
          };
          const host = await harness({
            ...diagnose(...(repair ? [actionable, blocked] : [blocked])),
            children: [async () => settledCode(1, codeComplete(await simulateFix(host, { checksAfterFix: [missing] })))],
          });
          const initial = await git(host.repo, 'rev-parse', 'HEAD');
          await host.setChecks(...(repair ? [failed] : [missing]));
          await host.setMergeObservations(scenario === 'no acceptance' ? {} : standing);

          expect((await deliver(host)).output).toEqual(checksFailed(BLOCKED_REPORT));
          const head = await remoteBranchHead(host);
          expect(await host.waitLog()).toEqual([
            ...(repair ? [`poll ${initial}`] : []), `poll ${head}`,
            ...Array.from({ length: 5 }, () => ['sleep 10', `poll ${head}`]).flat(),
          ]);
          expect(await host.sleepLog()).toEqual(Array<string>(5).fill('10'));
          expect(await mergeSubmissions(host)).toEqual([]);
          expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(repair ? ['code'] : []);
          expect(scriptEvents(host).slice(-2)).toEqual([
            { stateId: repair ? 'waitForFixChecks' : 'waitForChecks', sourceItem: repair ? 'PR-5' : 'PR-2', exitStatus: 1 },
            { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
          ]);
        },
      );
    });

    it.each(['before observation', 'lost enable reply', 'readable reset', 'six network failures', 'six query failures'] as const)(
      'retries unreadable check evidence five seconds apart (%s)', async (scenario) => {
        const repair = stage === 'repaired';
        const exhausted = scenario.startsWith('six');
        const fault: CheckObservation = scenario === 'six query failures' || scenario === 'lost enable reply'
          ? 'query failure' : 'network failure';
        const outage = Array<CheckObservation>(exhausted ? 6 : 5).fill(fault);
        const pending = { ...standing, ...running };
        const observations: CheckObservation[] = scenario === 'before observation'
          ? [...outage, standing]
          : scenario === 'lost enable reply'
            ? [{ ...enabled, ...running }, ...outage, standing]
            : [pending, ...outage, ...(scenario === 'readable reset'
              ? [pending, ...Array<CheckObservation>(5).fill('query failure')] : []), standing];
        const host = await harness({
          ...diagnose(...(repair ? [actionable, blocked] : [blocked])),
          enableResponse: 'lost',
          children: [async () => settledCode(1, codeComplete(await simulateFix(host, { checksAfterFix: observations })))],
        });
        const initial = await git(host.repo, 'rev-parse', 'HEAD');
        const localMain = await git(host.repo, 'rev-parse', 'main');
        await host.setChecks(...(repair ? [failed] : observations));
        await host.setMergeObservations(standing, { complete: 'MERGE' });

        expect((await (repair ? runThroughCaller : runDelivery)(host)).output).toEqual(
          exhausted ? checksFailed(BLOCKED_REPORT) : merged(),
        );
        const head = await remoteBranchHead(host);
        const polling: string[] = [
          ...(repair ? [`poll ${initial}`] : []),
          `poll ${head}`,
          ...(scenario === 'lost enable reply' ? [`enable ${head} MERGE`, `poll ${head}`] : []),
          ...(scenario === 'before observation' || scenario === 'lost enable reply' ? [] : ['sleep 10', `poll ${head}`]),
          ...Array.from({ length: 5 }, () => ['sleep 5', `poll ${head}`]).flat(),
          ...(scenario === 'readable reset' ? [
            'sleep 10', `poll ${head}`, ...Array.from({ length: 5 }, () => ['sleep 5', `poll ${head}`]).flat(),
          ] : []),
          ...(exhausted ? [] : ['sleep 5']),
        ];
        expect(await host.waitLog()).toEqual(polling);
        expect(await host.sleepLog()).toEqual([
          ...(scenario === 'before observation' || scenario === 'lost enable reply' ? [] : ['10']),
          ...Array<string>(5).fill('5'),
          ...(scenario === 'readable reset' ? ['10', ...Array<string>(5).fill('5')] : []),
          ...(exhausted ? [] : ['5']),
        ]);
        expect(await mergeSubmissions(host)).toEqual(scenario === 'lost enable reply' ? [enable(head)] : []);
        expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(repair ? ['code'] : []);
        expect(scriptEvents(host)).toContainEqual({
          stateId: repair ? 'waitForFixChecks' : 'waitForChecks', sourceItem: repair ? 'PR-5' : 'PR-2', exitStatus: exhausted ? 1 : 0,
        });
        expect(await git(host.repo, 'rev-parse', 'main')).toBe(exhausted ? localMain : await git(host.remote, 'rev-parse', 'main'));
      },
    );

    it.each(['branch protection', 'ruleset', 'inconclusive result'] as const)(
      'keeps observing a pending requirement beyond six reads (%s)', async (scenario) => {
        const repair = stage === 'repaired';
        const requiredCheck = scenario === 'inconclusive result' ? 'ruleset' : scenario;
        // An optional failure can mask a still-running check in the rollup.
        const registering: CheckObservation = scenario === 'inconclusive result'
          ? { ...standing, requiredCheck, checks: [{ name: 'ci', isRequired: true, conclusion: null }] }
          : requiredCheck === 'branch protection'
          ? { ...standing, requiredCheck, rollup: 'PENDING', checks: [{ name: 'other', isRequired: false }] }
          : { ...standing, requiredCheck, rollup: 'FAILURE', checks: [
              { name: 'optional', isRequired: false },
              { name: 'other', isRequired: false, status: 'IN_PROGRESS', conclusion: null },
            ] };
        const observations: CheckObservation[] = [
          ...Array<CheckObservation>(8).fill(registering),
          { ...standing, requiredCheck, checks: [{ name: 'ci', isRequired: true }] },
        ];
        const host = await harness({
          ...diagnose(...(repair ? [actionable, blocked] : [blocked])),
          children: [async () => settledCode(1, codeComplete(await simulateFix(host, { checksAfterFix: observations })))],
        });
        const initial = await git(host.repo, 'rev-parse', 'HEAD');
        await host.setChecks(...(repair ? [failed] : observations));
        await host.setMergeObservations(standing, { complete: 'MERGE' });
        expect((await runThroughCaller(host)).output).toEqual(merged());
        const head = await remoteBranchHead(host);
        expect(await host.waitLog()).toEqual([
          ...(repair ? [`poll ${initial}`] : []),
          `poll ${head}`, ...Array.from({ length: 8 }, () => ['sleep 10', `poll ${head}`]).flat(),
          'sleep 5',
        ]);
        expect(await host.sleepLog()).toEqual([...Array<string>(8).fill('10'), '5']);
        expect(await mergeSubmissions(host)).toEqual([]);
        expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(repair ? ['code'] : []);
      },
    );

    it.each<[string, CheckObservation]>([
      ['withdrawn', { ...enabled, autoDisabled: true }],
      ['disappeared', enabled],
      ['incompatible', { ...standing, allowed: ['REBASE'] }],
      ['replaced by a different head', { ...standing, head: 'f'.repeat(40) }],
    ])('confirms without submitting when acceptance is %s during the wait', async (_label, observation) => {
      const repair = stage === 'repaired';
      const checks = [{ ...standing, ...running }, observation];
      const host = await harness({
        ...diagnose(...(repair ? [actionable, blocked] : [blocked])),
        children: [async () => settledCode(1, codeComplete(await simulateFix(host, { checksAfterFix: checks })))],
      });
      await host.setChecks(...(repair ? [failed] : checks));
      expect((await (repair ? runThroughCaller : runDelivery)(host)).output).toEqual(checksFailed(BLOCKED_REPORT));
      expect(await mergeSubmissions(host)).toEqual([]);
      expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(repair ? ['code'] : []);
      expect(scriptEvents(host).slice(-2)).toEqual([
        { stateId: repair ? 'waitForFixChecks' : 'waitForChecks', sourceItem: repair ? 'PR-5' : 'PR-2', exitStatus: 1 },
        { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
      ]);
      expect(await host.sleepLog()).toEqual(['10']);
    });
  });

  it.each<[string, string, Exclude<CheckObservation, string>]>([
    ['fixed method', 'merge', { ...enabled, allowed: ['REBASE'] }],
    ['repository method', 'repository', { ...enabled, allowed: [] }],
    ['queue method', 'repository', { ...enabled, queueMethod: 'SQUASH', allowed: ['MERGE'] }],
    ['required queue unavailable', 'repository', {
      ...enabled, rules: [{ type: 'MERGE_QUEUE', parameters: { mergeMethod: 'MERGE' } }],
    }],
  ])('skips auto-merge for incompatible %s without standing acceptance and refuses the checked merge', async (_scenario, mergePolicy, observation) => {
    const host = await harness({ ...diagnose(blocked), judges: [{ ...OPENED, mergePolicy }, { guard: 'blocked' }] });
    await host.setChecks({ ...observation, ...running }, observation);
    await host.setMergeObservations(observation);
    expect((await runDelivery(host)).output).toEqual(mergeUnconfirmed);
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 0 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await host.sleepLog()).toEqual(['10']);
    expect(await ghCommands(host)).not.toContain('api graphql (local update)');
  });

  it.each<[string, CheckObservation, string[]]>([
    ['uncertain required checks', { ...standing, requiredCheck: 'ruleset' }, Array(5).fill('10')],
    ['failed required checks', { ...standing, ...failed }, []],
    ['prior withdrawal', { ...enabled, autoDisabled: true }, []],
    ['queue for a different revision', { ...enabled, ...queue, queueEntry: { state: 'QUEUED', head: 'b'.repeat(40) } }, []],
  ])('diagnoses %s without a new request or repair', async (_scenario, observation, sleeps) => {
    const host = await harness(diagnose(blocked));
    await host.setChecks(observation);
    expect((await runThroughCaller(host)).output).toEqual(checksFailed(BLOCKED_REPORT));
    expect(await host.sleepLog()).toEqual(sleeps);
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(host.childRequests).toEqual([]);
  });

  it.each(['initial', 'repaired'] as const)(
    'observes the %s accepted head on restart after a lost enable reply', async (stage) => {
      const repair = stage === 'repaired';
      const pending = [{ ...enabled, ...running }, { ...standing, ...running }];
      const host = await harness({
        ...diagnose(actionable), enableResponse: 'lost',
        children: [async () => settledCode(1, codeComplete(await simulateFix(host, { checksAfterFix: pending })))],
      });
      await host.setChecks(...(repair ? [failed] : pending));
      const hold = join(host.control, 'hold-10');
      const ready = join(host.control, 'merge.waiting');
      await execFileAsync('mkfifo', [hold, ready]);
      const saved = await interruptScript(host, repair ? 'waitForFixChecks' : 'waitForChecks', {
        async duringEffect(signal) {
          await execFileAsync('cat', [ready], { signal });
        },
      });
      await rm(hold);
      const head = await remoteBranchHead(host);
      const pushes = await host.pushLog();
      expect(await mergeSubmissions(host)).toEqual([enable(head)]);
      expect(saved.recoveryCheckpoint?.machine).toMatchObject({ context: { publishedHead: head } });
      await host.setChecks(standing);
      await host.setMergeObservations(standing, queued, { complete: 'MERGE' });
      const runtime = linkedRuntime(host);
      await runtime.restore!(rootSession(host.ports), saved);
      try {
        const replay = await runtime.apply!({ actionId: 'retry:step', key: 'resume-wait', signal: new AbortController().signal });
        if (replay.disposition !== 'executed') throw new Error('expected a retried check wait');
        expect(terminalOf(replay.run, host).output).toEqual(merged());
        expect(await mergeSubmissions(host)).toEqual([enable(head)]);
        expect(await host.pushLog()).toEqual(pushes);
        expect(runtime.describeDelivery!().record.milestones).toEqual([prMilestone(head, 'Pull request merged', true)]);
      } finally {
        await runtime.dispose();
      }
    },
  );

  it('keeps a standing request through review, changes, a strict base and a switch to the queue', async () => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    await host.setChecks(standing);
    await host.setMergeObservations(
      { ...standing, mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' },
      { ...standing, mergeState: 'BLOCKED', reviewDecision: 'CHANGES_REQUESTED' },
      { ...standing, mergeState: 'BEHIND' },
      ...Array(7).fill({ ...standing, mergeState: 'UNKNOWN' }),
      { ...queued, ...running },
      { ...queued, queueEntry: { state: 'LOCKED' } },
      { complete: 'MERGE' },
    );
    expect((await runThroughCaller(host)).output).toEqual(merged());
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(await host.sleepLog()).toEqual(Array(12).fill('5'));
  });

  it.each<[string, MergeObservation]>([
    ['a draft', { ...standing, draft: true }],
    ['a merge conflict', { ...standing, mergeState: 'DIRTY' }],
    ['a closed PR', { state: 'CLOSED' }],
    ['a changed delivery', { ...standing, head: 'b'.repeat(40) }],
    ['a changed default branch', { ...standing, defaultBranch: 'release' }],
    ['an incompatible method', { ...standing, allowed: ['REBASE'] }],
    ['a missing required queue', { ...standing, rules: [{ type: 'MERGE_QUEUE', parameters: { mergeMethod: 'MERGE' } }] }],
    ['a malformed queue entry', { ...queued, queueEntry: { state: 'REMOVED' } }],
    ['a withdrawn request', { autoDisabled: true }],
    ['a missing request', {}],
    ['incomplete policy evidence', { ...standing, mergeState: '' }],
    ['a late required failure', { ...standing, ...failed }],
    ['an exact merge despite a late required failure', { complete: 'MERGE', ...failed }],
  ])('rechecks pending acceptance on %s', async (_label, observation) => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    const main = await git(host.repo, 'rev-parse', 'main');
    await host.setChecks({ ...standing, checks: required });
    await host.setMergeObservations(standing, observation);
    const complete = typeof observation === 'object' && !!observation.complete;
    expect((await runDelivery(host)).output).toEqual(complete ? merged() : mergeUnconfirmed);
    expect(await host.sleepLog()).toEqual(['5']);
    expect(await mergeSubmissions(host)).toEqual([]);
    expect((await ghCommands(host)).includes('api graphql (local update)')).toBe(complete);
    if (!complete) expect(await git(host.repo, 'rev-parse', 'main')).toBe(main);
  });

  describe.each(['before submission', 'lost acknowledgement', 'pending acceptance', 'merge report', 'retained failure'])(
    'unreadable evidence at merge (%s)', (stage) => {
      it.each([5, 6])('rechecks after %i consecutive failures without submitting again', async (failures) => {
        const lost = stage === 'lost acknowledgement';
        const pending = stage === 'pending acceptance';
        const retain = stage === 'retained failure';
        const report = stage === 'merge report';
        const { mergePolicy: _policy, ...pins } = OPENED;
        const host = await harness(report ? {
          players: [{ status: 'ok', finalText: `Already merged ${PULL_REQUEST_URL} from ${BRANCH} to main.`, repositoryEffect: 'unchanged' }],
          judges: [{ ...pins, guard: 'reportedMerged' }],
        } : diagnose(blocked));
        if (report) await git(host.repo, 'push', '--quiet', '-u', 'origin', BRANCH);
        if (retain) await host.setChecks(failed);
        if (lost) await host.setMergeAction('acknowledgement lost');
        if (pending) await host.setChecks(standing);
        const head = await git(host.repo, 'rev-parse', 'HEAD');
        const main = await git(host.repo, 'rev-parse', 'main');
        const resume = pending && failures === 5;
        const outage = Array(failures).fill('network failure');
        await host.setMergeObservations(
          ...(lost ? [{}] : pending ? [standing] : []),
          ...outage, ...(resume ? [standing, ...outage] : []), { complete: 'MERGE' },
        );
        const confirmed = failures === 5;
        const result = await (report || pending ? runThroughCaller : runDelivery)(host);
        expect(result.output).toEqual(confirmed ? merged() : retain ? checksFailed(BLOCKED_REPORT) : mergeUnconfirmed);
        expect(await mergeSubmissions(host)).toEqual(lost ? [`mergePullRequest ${PULL_REQUEST_ID} ${head} MERGE`] : []);
        expect(await host.sleepLog()).toEqual(Array(resume ? 12 : pending ? 6 : 5).fill('5'));
        expect((await ghCommands(host)).includes('api graphql (local update)')).toBe(confirmed);
        expect(await git(host.repo, 'rev-parse', 'main')).toBe(confirmed ? await git(host.remote, 'rev-parse', 'main') : main);
      });
    },
  );

  it('recovers a merged repair after losing the publication result and the remote branch', async () => {
    let repaired = '';
    const host = await harness({
      ...diagnose(actionable),
      children: [async () => {
        repaired = await simulateFix(host);
        return settledCode(1, codeComplete(repaired));
      }],
    });
    await host.setChecks(failed);
    const saved = await interruptScript(host, 'publishFix', { afterEffect: true });
    expect(await remoteBranchHead(host)).toBe(repaired);
    const pushes = await host.pushLog();
    await host.confirmMerge(repaired);
    await git(host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`, repaired);
    await host.setChecks({ state: 'MERGED', ...enabled });
    const runtime = linkedRuntime(host);
    await runtime.restore!(rootSession(host.ports), saved);
    try {
      const replay = await runtime.apply!({ actionId: 'retry:step', key: 'repair-merged', signal: new AbortController().signal });
      if (replay.disposition !== 'executed') throw new Error('expected repair publication retry');
      expect(terminalOf(replay.run, host).output).toEqual(merged());
      expect(scriptEvents(host).slice(-4)).toEqual([
        { stateId: 'publishFix', sourceItem: 'PR-4', exitStatus: 0 },
        { stateId: 'waitForFixChecks', sourceItem: 'PR-5', exitStatus: 0 },
        { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 0 },
        { stateId: 'updateLocalDefault', sourceItem: 'PR-7', exitStatus: 0 },
      ]);
      expect(runtime.describeDelivery!().record.milestones).toEqual([prMilestone(repaired, 'Pull request merged', true)]);
      expect(await mergeSubmissions(host)).toEqual([]);
      expect(await host.pushLog()).toEqual(pushes);
    } finally {
      await runtime.dispose();
    }
  });

  it('uses the required queue for the fixed method and waits for the exact head to merge', async () => {
    const host = await harness({ players: [publishedCoder], judges: [{ ...OPENED, mergePolicy: 'merge' }] });
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setMergeAction('acknowledge');
    await host.setMergeObservations(
      { mergeState: 'UNKNOWN' }, { ...queue, dequeuedHead: 'a'.repeat(40) }, queued,
      { ...queued, queueEntry: { state: 'LOCKED' } }, { complete: 'MERGE' },
    );
    expect((await runDelivery(host)).output).toEqual(merged());
    expect(await ghCommands(host)).toEqual([
      'api graphql',
      'api graphql (merge observation)',
      'api graphql (merge observation)',
      `enqueuePullRequest ${PULL_REQUEST_ID} ${head}`,
      'api graphql (merge observation)',
      'api graphql (merge observation)',
      'api graphql (merge observation)',
      'api graphql (local update)',
      'api graphql (branch dependents)',
    ]);
    expect(await host.sleepLog()).toEqual(['5', '5', '5']);
  });

  it('observes compatible auto-merge through required external review without another submission', async () => {
    const host = await harness({ players: [publishedCoder], judges: [{ ...OPENED, mergePolicy: 'squash' }] });
    await host.setMergeObservations({ autoMergeMethod: 'SQUASH', mergeState: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }, { complete: 'SQUASH' });
    expect((await runDelivery(host)).output).toEqual(merged());
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(await host.sleepLog()).toEqual(['5']);
  });

  it('reports loss of observed queue acceptance without resubmission or local update', async () => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setMergeAction('acknowledge');
    await host.setMergeObservations(queue, queued, queue);
    expect((await runDelivery(host)).output).toEqual(mergeUnconfirmed);
    expect(await mergeSubmissions(host)).toEqual([`enqueuePullRequest ${PULL_REQUEST_ID} ${head}`]);
    expect(await host.sleepLog()).toEqual(['5']);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 0 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await git(host.repo, 'branch', '--show-current')).toBe(BRANCH);
  });

  it.each([
    'fresh submission',
    'already merged',
    'merge with acknowledgement lost',
    'still queued',
    'removed from queue',
    'closed unmerged',
    'different merged head',
  ] as const)(
    'restores an interrupted merge (%s)', async (scenario) => {
      const host = await harness({ players: [publishedCoder], judges: [OPENED] });
      const head = await git(host.repo, 'rev-parse', 'HEAD');
      const main = await git(host.repo, 'rev-parse', 'main');
      const wasQueued = scenario === 'still queued' || scenario === 'removed from queue';
      const unconfirmed = ['removed from queue', 'closed unmerged', 'different merged head'].includes(scenario);
      const mutation = `mergePullRequest ${PULL_REQUEST_ID} ${head} MERGE`;
      let saved: PlaybookRuntimeSnapshot;
      if (wasQueued) {
        await host.setMergeAction('acknowledge');
        await host.setMergeObservations(queue, queued);
        // The first queue poll signals readiness and stays blocked until cancellation.
        const hold = join(host.control, 'hold-5');
        const ready = join(host.control, 'merge.waiting');
        await execFileAsync('mkfifo', [hold, ready]);
        saved = await interruptScript(host, 'mergePullRequest', {
          async duringEffect(signal, runtime) {
            await execFileAsync('cat', [ready], { signal });
            // delivered-runs-6: a live queue entry for the exact head leaves opening proof partial.
            expect(runtime.describeDelivery!().record.milestones).toEqual([prMilestone(head, OPENING_ACCEPTED, false)]);
          },
        });
        await rm(hold);
        expect(await host.sleepLog()).toEqual(['5']);
        expect(await mergeSubmissions(host)).toEqual([`enqueuePullRequest ${PULL_REQUEST_ID} ${head}`]);
        if (scenario === 'still queued') {
          await host.setMergeObservations(queued, { complete: 'MERGE' });
        } else {
          await host.setMergeObservations({ ...queue, dequeuedHead: head });
        }
      } else {
        const lostAcknowledgement = scenario === 'merge with acknowledgement lost';
        if (lostAcknowledgement) await host.setMergeAction('acknowledgement lost');
        saved = await interruptScript(host, 'mergePullRequest', { afterEffect: lostAcknowledgement });
        expect(await mergeSubmissions(host)).toEqual(lostAcknowledgement ? [mutation] : []);
        if (scenario === 'already merged') {
          await host.confirmMerge(head);
          await git(host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`, head);
        }
        if (scenario === 'closed unmerged') await host.setMergeObservations({ state: 'CLOSED' });
        if (scenario === 'different merged head') {
          await host.setMergeObservations({ state: 'MERGED', head: 'a'.repeat(40) });
        }
      }
      expect(saved.recoveryCheckpoint?.machine).toMatchObject({ context: { publishedHead: head } });
      expect(await git(host.repo, 'rev-parse', 'main')).toBe(main);
      expect(await git(host.repo, 'branch', '--show-current')).toBe(BRANCH);

      const runtime = linkedRuntime(host);
      await runtime.restore!(rootSession(host.ports), saved);
      try {
        const replay = await runtime.apply!({
          actionId: 'retry:step', key: 'resume-merge', signal: new AbortController().signal,
        });
        expect(replay.disposition).toBe('executed');
        if (replay.disposition !== 'executed') throw new Error('expected a retried merge');
        expect(terminalOf(replay.run, host).output).toEqual(unconfirmed ? mergeUnconfirmed : merged());
        expect(await mergeSubmissions(host)).toEqual(wasQueued
          ? [`enqueuePullRequest ${PULL_REQUEST_ID} ${head}`]
          : ['fresh submission', 'merge with acknowledgement lost'].includes(scenario) ? [mutation] : []);
        expect(host.playerCalls).toHaveLength(1);
        expect((await ghCommands(host)).filter((command) => command === 'api graphql')).toHaveLength(1);
        if (unconfirmed) {
          expect(scriptEvents(host)).not.toContainEqual(expect.objectContaining({ stateId: 'updateLocalDefault' }));
          expect(await git(host.repo, 'rev-parse', 'main')).toBe(main);
        } else {
          expect(await git(host.repo, 'rev-parse', 'main')).toBe(await git(host.remote, 'rev-parse', 'main'));
        }
      } finally {
        await runtime.dispose();
      }
    },
  );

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

    // Boss switches to a different branch while the nested call is suspended.
    const branchHead = await git(host.repo, 'rev-parse', 'HEAD');
    await git(host.repo, 'checkout', '--quiet', '-b', 'issue-99-other');
    await git(host.repo, 'push', '--quiet', '-u', 'origin', 'issue-99-other');
    const otherHead = await git(host.repo, 'rev-parse', 'origin/issue-99-other');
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

    // The fix publication refuses the changed checkout before pushing.
    expect(terminalOf(resumed, host).output).toEqual({
      status: 'not-merged',
      reason: 'fix-not-published',
      pullRequest: '12',
      pullRequestUrl: PULL_REQUEST_URL,
    });
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'publishFix', sourceItem: 'PR-4', exitStatus: 1 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    await git(host.repo, 'fetch', '--quiet', 'origin');
    expect(await git(host.repo, 'rev-parse', 'origin/' + BRANCH)).toBe(branchHead);
    // Neither branch received the fix: the drifted branch's remote head is
    // exactly where it was before `code` ran.
    expect(await git(host.repo, 'rev-parse', 'origin/issue-99-other')).toBe(otherHead);
    expect(await git(host.repo, 'rev-parse', 'origin/issue-99-other')).not.toBe(fixCommit);
    await runtime.dispose();
  });

  it('submits the checked head even if the local checkout changes after checks', async () => {
    const host = await harness({
      players: [publishedCoder],
      judges: [OPENED],
    });
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    const sideHead = await git(host.repo, 'rev-parse', 'main');
    await git(host.repo, 'branch', 'side', sideHead);
    const result = await runDelivery(host, {
      ...host.ports,
      async recordStep(step) {
        if (step.kind === 'script' && step.stateId === 'mergePullRequest' && step.result === undefined) {
          await git(host.repo, 'switch', '--quiet', 'side');
        }
      },
    });
    expect(result.output).toEqual(merged(false));
    expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${head} MERGE`]);
    expect(await git(host.repo, 'branch', '--show-current')).toBe('side');
    expect(await git(host.repo, 'rev-parse', 'side')).toBe(sideHead);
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
    expect(terminalOf(result, host).output).toEqual({ ...checksFailed(BLOCKED_REPORT), pullRequestUrl: hostile });
    expect(host.childRequests).toEqual([]);
    expect(scriptEvents(host)).toEqual([
      { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
      { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
    ]);
    expect(await ghCommands(host)).toEqual([]);
    expect(await git(host.repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(BRANCH);
    await git(host.repo, 'fetch', '--quiet', 'origin');
    expect(await git(host.repo, 'rev-parse', 'origin/main')).toBe(remoteMain);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(branchHead);
    await runtime.dispose();
  });

  it.each<[string, MergeObservation, ('merge' | 'squash')?]>([
    ['base repository changes', { repositoryUrl: 'https://github.com/acme/other' }],
    ['base branch changes', { base: 'release' }],
    ['default branch changes', { defaultBranch: 'release' }],
    ['head repository changes', { headRepositoryUrl: 'https://github.com/fork/widgets' }],
    ['head branch changes', { branch: 'some-other-branch' }],
    ['checked head changes', { head: 'a'.repeat(40) }],
    ['PR number changes', { number: 99 }],
    ['PR URL changes', { url: `${REPOSITORY_URL}/pull/99` }],
    ['PR closes unmerged', { state: 'CLOSED' }],
    ['GitHub requires review', { reviewDecision: 'REVIEW_REQUIRED' }],
    ['GitHub reports a blocked direct merge', { mergeState: 'BLOCKED' }],
    ['auto-merge was withdrawn', { autoDisabled: true }],
    ['queue rule requires an unavailable queue', { rules: [{ type: 'MERGE_QUEUE', parameters: { mergeMethod: 'MERGE' } }] }],
    ['mergeability remains unknown', { mergeState: 'UNKNOWN' }],
    ['GitHub reports a draft', { draft: true }],
    ['repository stops allowing the fixed method', { allowed: ['MERGE', 'REBASE'] }, 'squash'],
    ['queue requires a different method', { ...queue, queueMethod: 'SQUASH' }, 'merge'],
    ['existing queue entry belongs to another head', { ...queued, queueEntry: { state: 'QUEUED', head: 'a'.repeat(40) } }],
    ['existing queue entry belongs to another PR', { ...queued, queueEntry: { state: 'QUEUED', pullRequestId: 'PR_widgets99' } }],
    ['queue removal applies to the checked head without later acceptance', { ...queue, dequeuedHead: '@head@' }],
    ['auto-merge acceptance uses a different method', { autoMergeMethod: 'REBASE' }, 'squash'],
  ])('leaves delivery untouched when %s after checks pass', async (_label, observation, mergePolicy = 'merge') => {
    const host = await harness({
      players: [publishedCoder],
      judges: [{ ...OPENED, mergePolicy }],
    });
    await host.setMergeObservations(observation);
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    const main = await git(host.repo, 'rev-parse', 'main');
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));
    try {
      const result = terminalOf(await runtime.handleBossInput({
        text: CALLER_INPUT, signal: new AbortController().signal,
      }), host);
      expect(result.output).toEqual(mergeUnconfirmed);
      const count = typeof observation === 'object' && observation.mergeState === 'UNKNOWN' ? 6 : 1;
      expect(await ghCommands(host)).toEqual(['api graphql', ...Array(count).fill('api graphql (merge observation)')]);
      expect(scriptEvents(host)).toEqual([
        { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 0 },
        { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
      ]);
      expect(await git(host.repo, 'branch', '--show-current')).toBe(BRANCH);
      expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(head);
      expect(await git(host.repo, 'rev-parse', 'main')).toBe(main);
      expect(await git(host.remote, 'rev-parse', 'main')).toBe(main);
    } finally {
      await runtime.dispose();
    }
  });

  it.each([
    ['open', { state: 'OPEN' }, false],
    ['closed unmerged', { state: 'CLOSED' }, false],
    ['a different merged head', { state: 'MERGED', head: 'a'.repeat(40) }, false],
    ['open after restoration', { state: 'OPEN' }, true],
  ] as const)('confirmation matrix refuses a false reported merge that is %s', async (_label, observation, restore) => {
    const { mergePolicy: _policy, guard: _guard, ...pins } = OPENED;
    const report = 'GitHub says this exact delivery already merged; no further publication is needed.';
    const host = await harness({
      players: [{ status: 'ok', finalText: report, repositoryEffect: 'unchanged' }],
      judges: [{ ...pins, guard: 'reportedMerged' }],
    });
    await git(host.repo, 'push', '--quiet', '-u', 'origin', BRANCH);
    const pushes = await host.pushLog();
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    const main = await git(host.repo, 'rev-parse', 'main');
    await host.setMergeObservations(observation);
    if (restore) {
      const saved = await interruptScript(host, 'mergePullRequest');
      expect(saved.recoveryCheckpoint?.machine).toMatchObject({ context: {
        mergeAction: 'confirm-only', publishedHead: head, openingReport: report,
      } });
      const context = (saved.recoveryCheckpoint!.machine as { context: Record<string, unknown> }).context;
      expect(context.mergePolicy).toBeUndefined();
      expect(context.retainedFailure).toBeUndefined();
      expect((await retryMerge(host, saved)).output).toEqual(mergeUnconfirmed);
    } else {
      expect((await runDelivery(host)).output).toEqual(mergeUnconfirmed);
    }
    expect(await ghCommands(host)).toEqual(['api graphql (merge observation)']);
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(await host.pushLog()).toEqual(pushes);
    expect(await git(host.repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(await git(host.repo, 'rev-parse', 'main')).toBe(main);
    expect(host.childRequests).toEqual([]);
  });

  it.each(['blocked', 'reportedMerged'] as const)('restores read-only confirmation after %s with a retained policy', async (guard) => {
    const retainFailure = guard === 'blocked';
    const report = retainFailure ? BLOCKED_REPORT : 'GitHub now reports this exact PR merged. Confirm it without requesting another merge.';
    const host = await harness({
      players: [publishedCoder, { status: 'ok', finalText: report, repositoryEffect: 'unchanged' }],
      judges: [OPENED, { guard }],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const saved = await interruptScript(host, 'mergePullRequest');
    const context = (saved.recoveryCheckpoint!.machine as { context: Record<string, unknown> }).context;
    expect(context).toMatchObject({ mergeAction: 'confirm-only', mergePolicy: 'repository', diagnosis: report });
    expect(context.retainedFailure).toBe(retainFailure ? 'checksFailed' : undefined);
    await host.setMergeObservations({ autoMergeMethod: 'MERGE' });
    expect((await retryMerge(host, saved)).output).toEqual(retainFailure ? checksFailed(report) : mergeUnconfirmed);
    const commands = host.telemetry.filter(({ topic }) => topic === 'playbook.script')
      .map(({ payload }) => payload as { stateId: string; command: string });
    expect(commands.find(({ stateId }) => stateId === 'mergePullRequest')?.command).toContain("'confirm-only'");
    expect(await ghCommands(host)).toEqual(['api graphql', 'api graphql (merge observation)']);
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(await host.sleepLog()).toEqual([]);
    expect(host.childRequests).toEqual([]);
  });

  it.each(['repository', 'merge', 'squash', 'rebase'] as const)(
    'retains policy %s across interruption and checks the same head', async (mergePolicy) => {
      const host = await harness({
        players: [{ ...publishedCoder, finalText: publishedCoder.finalText!.replace('policy is repository', 'policy is ' + mergePolicy) }],
        judges: [{ ...OPENED, mergePolicy }],
      });
      const head = await git(host.repo, 'rev-parse', 'HEAD');
      const saved = await interruptScript(host, 'mergePullRequest');
      expect(saved.recoveryCheckpoint?.machine).toMatchObject({ context: { mergePolicy, mergeAction: mergePolicy, publishedHead: head } });
      expect(saved.recoveryCheckpoint?.prompt.trimEnd().endsWith(`'${head}' '${mergePolicy}'`)).toBe(true);
      expect(await mergeSubmissions(host)).toEqual([]);
      const result = await retryMerge(host, saved);
      expect(result.output).toEqual(merged());
      const method = mergePolicy === 'repository' ? 'MERGE' : mergePolicy.toUpperCase();
      expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${head} ${method}`]);
    },
  );

  it.each([undefined, 'unknown-action'] as const)('confirmation matrix rejects an interrupted merge with action %s despite a valid policy', async (mergeAction) => {
    const host = await harness({ players: [publishedCoder], judges: [OPENED] });
    const saved = await interruptScript(host, 'mergePullRequest');
    const context = (saved.recoveryCheckpoint!.machine as { context: Record<string, unknown> }).context;
    expect(context).toMatchObject({ mergeAction: 'repository', mergePolicy: 'repository' });
    if (mergeAction === undefined) delete context.mergeAction;
    else context.mergeAction = mergeAction;
    // Rebind the persisted script input through the shipped FSM. Changing
    // context alone would leave the original, valid invocation intact.
    const { children } = saved.recoveryCheckpoint!.machine as {
      children: Record<string, { snapshot: { input: { stateId: string; command: string } } }>;
    };
    const invocation = Object.values(children).find(({ snapshot }) => snapshot.input?.stateId === 'mergePullRequest');
    if (!invocation) throw new Error('missing interrupted merge invocation');
    const binding = prMachine.config.states.mergePullRequest.invoke.input;
    invocation.snapshot.input = binding({ context });
    expect(invocation.snapshot.input.command.trimEnd()).toMatch(mergeAction ? /'unknown-action'$/ : /'<merge-action>'$/);
    const main = await git(host.repo, 'rev-parse', 'main');
    expect((await retryMerge(host, saved)).output).toEqual(mergeUnconfirmed);
    expect(await ghCommands(host)).toEqual(['api graphql']);
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(await git(host.repo, 'rev-parse', 'main')).toBe(main);
    expect(scriptEvents(host)).toContainEqual({ stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 });
  });

  it.each(['blocked', 'reportedMerged'] as const)('confirmation matrix honors an exact merge observed during a %s diagnosis', async (guard) => {
    const report = guard === 'blocked' ? BLOCKED_REPORT : 'GitHub now shows the exact delivery merged; confirm it before doing anything else.';
    const host = await harness({
      players: [publishedCoder, { status: 'ok', finalText: report, repositoryEffect: 'unchanged' }],
      judges: [OPENED, { guard }],
    });
    const head = await git(host.repo, 'rev-parse', 'HEAD');
    await host.setChecks({ rollup: 'FAILURE' });
    const result = await runDelivery(host, {
      ...host.ports,
      async callPlayer(...args) {
        const reply = await host.ports.callPlayer(...args);
        if (reply.finalText === report) await host.confirmMerge(head);
        return reply;
      },
    });
    expect(result.output).toEqual(merged());
    expect(await mergeSubmissions(host)).toEqual([]);
    expect(host.childRequests).toEqual([]);
    expect(await ghCommands(host)).toEqual([
      'api graphql', 'api graphql (merge observation)', 'api graphql (local update)', 'api graphql (branch dependents)',
    ]);
  });

  it.each([
    ['blocked diagnosis', 'original'],
    ['blocked diagnosis', 'open'],
    ['insufficient repair', 'original'],
    ['authored repair failure', 'open'],
    ['rejected repair push', 'original'],
    ['rejected repair push', 'candidate'],
    ['rejected repair push', 'open'],
  ] as const)('confirmation matrix restores %s when GitHub shows %s, preserving the published-head authority and payload', async (failure, observed) => {
    const childOutput = { status: 'review-blocked', lastCodeCommit: 'f'.repeat(40), assessment: {
      verdict: 'blocked', evaluatedRevision: 'f'.repeat(40), reviewerOutput: 'The proposed repair still fails the original verification.',
    } };
    const childError = { name: 'CodeError', message: 'Independent review could not establish a safe repair.' };
    let candidate: string | undefined;
    const host = await harness({
      ...diagnose(failure === 'blocked diagnosis' ? blocked : actionable),
      children: failure === 'blocked diagnosis' ? [] : [async () => {
        if (failure === 'authored repair failure') return {
          state: 'settled', result: { status: 'error', playbookId: 'code', childSessionId: 'code-error', error: childError },
        };
        if (failure === 'insufficient repair') return settledCode(1, childOutput);
        candidate = await simulateFix(host);
        await writeExecutable(join(host.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n');
        return settledCode(1, codeComplete(candidate));
      }],
    });
    const publishedHead = await git(host.repo, 'rev-parse', 'HEAD');
    const main = await git(host.repo, 'rev-parse', 'main');
    await host.setChecks({ rollup: 'FAILURE' });
    // Open cases lose the confirmation result after the read completed;
    // the other cases stop before the independent observation starts.
    const saved = await interruptScript(host, 'mergePullRequest', { afterEffect: observed === 'open' });
    const retainedFailure = failure === 'blocked diagnosis' ? 'checksFailed'
      : failure === 'rejected repair push' ? 'fixNotPublished' : 'fixFailed';
    const childResult = failure === 'insufficient repair' ? { playbookId: 'code', status: 'ok', output: childOutput }
      : { playbookId: 'code', status: 'error', error: childError };
    const failureOutput = failure === 'blocked diagnosis' ? checksFailed(BLOCKED_REPORT) : {
      status: 'not-merged', reason: retainedFailure === 'fixNotPublished' ? 'fix-not-published' : 'fix-failed',
      pullRequest: '12', pullRequestUrl: PULL_REQUEST_URL,
      ...(retainedFailure === 'fixFailed' ? { childResult } : {}),
    };
    expect(saved.recoveryCheckpoint?.machine).toMatchObject({ context: {
      mergeAction: 'confirm-only', retainedFailure, publishedHead,
      ...(retainedFailure === 'fixFailed' ? { childResult } : {}),
    } });
    const pushes = await host.pushLog();
    if (observed === 'candidate') {
      expect(candidate).toBeDefined();
      await rm(join(host.remote, 'hooks', 'pre-receive'));
      await git(host.repo, 'push', '--quiet', 'origin', `${candidate}:refs/heads/${BRANCH}`);
      await host.confirmMerge(candidate!);
    } else if (observed === 'original') {
      await host.confirmMerge(publishedHead);
      // The exact merge remains authoritative even with a deleted head ref.
      await git(host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`, publishedHead);
    }
    const runtime = linkedRuntime(host);
    await runtime.restore!(rootSession(host.ports), saved);
    try {
      const replay = await runtime.apply!({ actionId: 'retry:step', key: 'retained-failure-confirmation', signal: new AbortController().signal });
      expect(replay.disposition).toBe('executed');
      if (replay.disposition !== 'executed') throw new Error('expected retained-failure confirmation');
      assertWorkflowTerminal('pr', replay.run);
      expect(replay.run).toMatchObject({
        outcome: 'terminal',
        stateDescription: prMachine.config.states[observed === 'original' ? 'mergedLocalUpdated' : retainedFailure].description,
      });
      expect(replay.run.outcome === 'terminal' ? replay.run.output : undefined).toEqual(observed === 'original' ? merged() : failureOutput);
      expect(await mergeSubmissions(host)).toEqual([]);
      const commands = await ghCommands(host);
      expect(commands).toContain('api graphql (merge observation)');
      if (observed === 'original') {
        expect(commands).toContain('api graphql (local update)');
        expect(await git(host.repo, 'rev-parse', 'main')).toBe(await git(host.remote, 'rev-parse', 'main'));
      } else {
        expect(commands).not.toContain('api graphql (local update)');
        expect(await git(host.repo, 'rev-parse', 'main')).toBe(main);
      }
      expect(await host.pushLog()).toEqual(observed === 'candidate' ? [...pushes, 'push'] : pushes);
      expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(failure === 'blocked diagnosis' ? [] : ['code']);
    } finally {
      await runtime.dispose();
    }
  });

  // The bridge validates the child result before it can reach invoke.onDone.
  it.each([
    ['a raw nested-call rejection', new Error('nested CODE bridge failed'), 'nested CODE bridge failed'],
    ['non-JSON CODE output', settledCode(1, { status: 'review-failed', score: Number.NaN }), 'finite JSON number'],
  ] as const)('parks %s as a control-plane failure', async (_label, child, message) => {
    const host = await harness({
      ...diagnose(actionable),
      children: [child],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const runtime = linkedRuntime(host);
    await runtime.init(rootSession(host.ports));

    try {
      await expect(runtime.handleBossInput({
        text: CALLER_INPUT, signal: new AbortController().signal,
      })).rejects.toThrow(message);
      expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(['code']);
      expect(runtime.describe!().state.stateId).toBe('failed');
      const { context } = runtime.exportSnapshot!()!.machine as { context: Record<string, unknown> };
      assertJsonSafe(context.lastError);
      expect(context.lastError).toMatchObject({
        name: child instanceof Error ? 'Error' : 'TypeError', message: expect.stringContaining(message),
      });
      expect(context.terminalOutput).toBeUndefined();
      expect(scriptEvents(host)).toEqual([{ stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 }]);
    } finally {
      await runtime.dispose();
    }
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

describe('Boss jumps during PR confirmation', () => {
  async function interruptForJump(
    host: PrHarness,
    throughCaller: boolean,
    stopAt: 'publishFix' | 'waitForFixChecks' | 'mergePullRequest',
    afterResult = false,
  ) {
    const initial = new AbortController();
    const mergeContexts: Record<string, unknown>[] = [];
    const openingContexts: Record<string, unknown>[] = [];
    const waitContexts: Record<string, unknown>[] = [];
    let jumpTarget: string | undefined;
    const ports: PlaybookPorts = {
      ...host.ports,
      async callJudge(prompt, ...args) {
        if (prompt.startsWith('Classify the following Boss message')) {
          if (!jumpTarget) throw new Error('missing scripted Boss jump');
          return JSON.stringify({ type: 'BOSS_INTERRUPT', targetId: jumpTarget });
        }
        return host.ports.callJudge(prompt, ...args);
      },
      async recordStep(step, position) {
        if (step.kind !== 'script' && step.kind !== 'player') return;
        if (step.result === undefined && position?.recoveryCheckpoint) {
          const { context } = position.recoveryCheckpoint.machine as { context: Record<string, unknown> };
          if (step.stateId === 'mergePullRequest') mergeContexts.push(structuredClone(context));
          if (step.stateId === 'waitForFixChecks') waitContexts.push(structuredClone(context));
          if (step.stateId === 'openPullRequest' && initial.signal.aborted) openingContexts.push(structuredClone(context));
        }
        if (!initial.signal.aborted && step.stateId === stopAt && (step.result !== undefined) === afterResult) {
          initial.abort();
          initial.signal.throwIfAborted();
        }
      },
    };
    const runtime = linkedRuntime(host);
    const caller = throughCaller ? await createPrCaller(runtime, {
      ...rootSession(ports), rootSessionId: '40000000-0000-4000-8000-000000000002',
    }, host.hostCapabilities) : undefined;
    if (!caller) await runtime.init(rootSession(ports));
    const stopped = caller
      ? (await caller.send(CALLER_INPUT, initial.signal)).child
      : await runtime.handleBossInput({ text: CALLER_INPUT, signal: initial.signal });
    expect(stopped.outcome).toBe('aborted');
    // Script targets are reached by the shipped Boss classifier from a reply
    // wait; the runtime's explicit jump controls advertise player states only.
    async function askAgain() {
      const parked = await runtime.apply!({
        actionId: 'jump:diagnoseChecks', key: 'ask-again', signal: new AbortController().signal,
      });
      expect(parked.disposition).toBe('executed');
      expect(runtime.describe!().state.stateId).toBe('awaitBossReply');
      const { context } = runtime.exportSnapshot!()!.machine as { context: Record<string, unknown> };
      for (const field of ['mergeAction', 'retainedFailure']) expect(context).not.toHaveProperty(field);
      return context;
    }
    return {
      host, runtime, mergeContexts, openingContexts, waitContexts, askAgain,
      async jump(target: string) {
        const signal = new AbortController().signal;
        jumpTarget = target;
        const text = `Resume delivery from ${target}.`;
        if (!caller) return runtime.handleBossInput({ text, signal });
        const returned = await caller.send(text, signal);
        if (returned.child.outcome === 'terminal') {
          expect(returned.caller).toMatchObject({
            outcome: 'terminal', terminal: { kind: returned.child.terminal.kind },
            state: { stateId: returned.child.terminal.kind === 'success' ? 'done' : 'failed' },
            stateDescription: returned.child.terminal.kind === 'success' ? 'PR delivery completed.' : 'PR delivery stopped.',
          });
        }
        return returned.child;
      },
      async dispose() {
        await runtime.dispose();
        await caller?.runtime.dispose();
      },
    };
  }

  async function retainedRepairFailure(
    throughCaller: boolean,
    reportFrom?: 'openPullRequest' | 'diagnoseChecks' | 'directOpening',
  ) {
    const directOpening = reportFrom === 'directOpening';
    const childOutput = {
      status: 'review-blocked', lastCodeCommit: 'f'.repeat(40),
      assessment: {
        verdict: 'blocked', evaluatedRevision: 'f'.repeat(40),
        reviewerOutput: 'The repair still fails independent review.',
      },
    };
    const diagnosis = diagnose(actionable);
    const question: PlayerFixture = {
      status: 'ok', finalText: 'Should I wait for the pinned checks again or stop this delivery?',
      repositoryEffect: 'unchanged',
    };
    const { mergePolicy: _policy, ...pins } = OPENED;
    const host = await harness({
      players: [...diagnosis.players, ...(directOpening ? [] : [question]), {
        status: 'ok', finalText: 'GitHub now reports this exact PR merged.', repositoryEffect: 'unchanged',
      }],
      judges: [...diagnosis.judges, ...(directOpening ? [] : [{ guard: 'needsBossReply' }]), {
        ...(directOpening || reportFrom === 'openPullRequest' ? pins : {}), guard: 'reportedMerged',
      }],
      children: [settledCode(1, childOutput)],
    });
    await host.setChecks({ rollup: 'FAILURE' });
    const h = await interruptForJump(host, throughCaller, 'mergePullRequest');
    const { mergeContexts, runtime } = h;
    expect(mergeContexts).toHaveLength(1);
    expect(mergeContexts[0]).toMatchObject({
      mergeAction: 'confirm-only', retainedFailure: 'fixFailed',
      childResult: { playbookId: 'code', status: 'ok', output: childOutput },
    });
    expect(runtime.describe!().actions.map(({ id }) => id)).toContain('retry:step');
    expect(await mergeSubmissions(host)).toEqual([]);
    if (!directOpening) expect(await h.askAgain()).not.toHaveProperty('childResult');
    return h;
  }

  it('directly applies an opening jump from a retained repair failure before the player runs', async () => {
    const h = await retainedRepairFailure(false, 'directOpening');
    try {
      const commands = await ghCommands(h.host);
      const pushes = await h.host.pushLog();
      const receipt = await h.runtime.apply!({
        actionId: 'jump:openPullRequest', key: 'reopen-directly', signal: new AbortController().signal,
      });
      expect(receipt.disposition).toBe('executed');
      if (receipt.disposition !== 'executed') throw new Error('expected the direct opening jump');
      expect(terminalOf(receipt.run, h.host).output).toEqual(mergeUnconfirmed);
      expect(h.openingContexts).toHaveLength(1);
      for (const field of ['mergeAction', 'retainedFailure', 'childResult']) {
        expect(h.openingContexts[0]).not.toHaveProperty(field);
      }
      expect(h.mergeContexts[1]).toMatchObject({ mergeAction: 'confirm-only' });
      expect(h.mergeContexts[1]).not.toHaveProperty('retainedFailure');
      expect(h.mergeContexts[1]).not.toHaveProperty('childResult');
      expect(acceptedOutcomes(h.host)).toMatchObject([
        { source: 'openPullRequest', acceptedOutcome: 'opened' },
        { source: 'diagnoseChecks', acceptedOutcome: 'actionable' },
        { source: 'openPullRequest', acceptedOutcome: 'reportedMerged' },
      ]);
      expect(await ghCommands(h.host)).toEqual([...commands, 'api graphql (merge observation)']);
      expect(await mergeSubmissions(h.host)).toEqual([]);
      expect(await h.host.pushLog()).toEqual(pushes);
      expect(scriptEvents(h.host)).toEqual([
        { stateId: 'waitForChecks', sourceItem: 'PR-2', exitStatus: 1 },
        { stateId: 'mergePullRequest', sourceItem: 'PR-6', exitStatus: 1 },
      ]);
    } finally {
      await h.dispose();
    }
  });

  describe.each([false, true])('through authored caller: %s', (throughCaller) => {
    it.each(['before publication', 'lost publication reply', 'retained publication failure', 'confirmed publication'] as const)(
      'allows a publication jump only for an unpublished reviewed candidate: %s', async scenario => {
        let candidate = '';
        const diagnosis = diagnose(actionable);
        const host = await harness({
          players: [...diagnosis.players, {
            status: 'ok', finalText: 'Which step should delivery continue from?', repositoryEffect: 'unchanged',
          }],
          judges: [...diagnosis.judges, { guard: 'needsBossReply' }],
          children: [async () => {
            candidate = await simulateFix(host);
            if (scenario === 'retained publication failure') await host.setPullRequestBase('release');
            return settledCode(1, codeComplete(candidate));
          }],
        });
        await host.setChecks({ rollup: 'FAILURE' });
        const prior = await git(host.repo, 'rev-parse', 'HEAD');
        const stopAt = scenario === 'confirmed publication' ? 'waitForFixChecks'
          : scenario === 'retained publication failure' ? 'mergePullRequest' : 'publishFix';
        const h = await interruptForJump(host, throughCaller, stopAt, scenario === 'lost publication reply');
        const { runtime, waitContexts } = h;
        try {
          const { context } = runtime.exportSnapshot!()!.machine as { context: Record<string, unknown> };
          expect(context).toMatchObject({
            reviewedFixHead: candidate, publishedHead: scenario === 'confirmed publication' ? candidate : prior,
            ...(scenario === 'retained publication failure' ? { retainedFailure: 'fixNotPublished', mergeAction: 'confirm-only' } : {}),
          });
          expect(await remoteBranchHead(host)).toBe(
            scenario === 'confirmed publication' || scenario === 'lost publication reply' ? candidate : prior,
          );
          await host.setPullRequestBase('main');
          await h.askAgain();
          const pushes = await host.pushLog();
          const commands = await ghCommands(host);
          const result = await h.jump('publishFix');
          if (scenario === 'confirmed publication') {
            expect(result).toMatchObject({ outcome: 'no-action', state: { stateId: 'awaitBossReply' } });
            const { context: refused } = runtime.exportSnapshot!()!.machine as { context: Record<string, unknown> };
            expect(refused).toMatchObject({ publishedHead: candidate, reviewedFixHead: candidate,
              pendingBossQuestion: { resumeStateId: 'diagnoseChecks' } });
            expect(await ghCommands(host)).toEqual(commands);
            expect(await host.pushLog()).toEqual(pushes);
            expect(terminalOf(await h.jump('waitForFixChecks'), host).output).toEqual(merged());
          } else {
            expect(terminalOf(result, host).output).toEqual(merged());
          }
          expect(waitContexts.at(-1)).toMatchObject({ publishedHead: candidate, reviewedFixHead: candidate });
          expect(waitContexts.at(-1)).not.toHaveProperty('retainedFailure');
          expect(waitContexts.at(-1)).not.toHaveProperty('mergeAction');
          expect(await host.pushLog()).toEqual(
            scenario === 'before publication' || scenario === 'retained publication failure' ? [...pushes, 'push'] : pushes,
          );
          expect(host.childRequests.map(({ playbookId }) => playbookId)).toEqual(['code']);
          expect(await mergeSubmissions(host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${candidate} MERGE`]);
          expect(scriptEvents(host)).toContainEqual({ stateId: 'waitForFixChecks', sourceItem: 'PR-5', exitStatus: 0 });
          expect(await git(host.repo, 'rev-parse', 'main')).toBe(await git(host.remote, 'rev-parse', 'main'));
        } finally {
          await h.dispose();
        }
      },
    );

    it.each([
      ['waitForChecks', 'merge'], ['waitForChecks', 'refuse'],
      ['waitForFixChecks', 'merge'], ['waitForFixChecks', 'refuse'],
    ] as const)('clears the old repair result after a jump to %s before GitHub can %s', async (wait, action) => {
      const h = await retainedRepairFailure(throughCaller);
      try {
        const main = await git(h.host.repo, 'rev-parse', 'main');
        const head = await git(h.host.repo, 'rev-parse', 'HEAD');
        const pushes = await h.host.pushLog();
        await h.host.setChecks({});
        await h.host.setMergeAction(action);
        const result = terminalOf(await h.jump(wait), h.host);
        expect(result.output).toEqual(action === 'merge' ? merged() : mergeUnconfirmed);
        expect(h.mergeContexts).toHaveLength(2);
        expect(h.mergeContexts[1]).toMatchObject({ mergeAction: 'repository', publishedHead: head });
        expect(h.mergeContexts[1]).not.toHaveProperty('retainedFailure');
        expect(h.mergeContexts[1]).not.toHaveProperty('childResult');
        expect(await mergeSubmissions(h.host)).toEqual([`mergePullRequest ${PULL_REQUEST_ID} ${head} MERGE`]);
        expect(await h.host.pushLog()).toEqual(pushes);
        expect(acceptedOutcomes(h.host)).toMatchObject([
          { acceptedOutcome: 'opened' }, { acceptedOutcome: 'actionable' }, { acceptedOutcome: 'needsBossReply' },
        ]);
        expect(h.host.childRequests.map(({ playbookId }) => playbookId)).toEqual(['code']);
        expect(scriptEvents(h.host)).toContainEqual({
          stateId: wait, sourceItem: wait === 'waitForChecks' ? 'PR-2' : 'PR-5', exitStatus: 0,
        });
        const commands = await ghCommands(h.host);
        if (action === 'refuse') {
          expect(commands).not.toContain('api graphql (local update)');
          expect(await git(h.host.repo, 'rev-parse', 'main')).toBe(main);
          expect(await git(h.host.remote, 'rev-parse', 'main')).toBe(main);
          expect(await git(h.host.repo, 'branch', '--show-current')).toBe(BRANCH);
        } else {
          expect(commands).toContain('api graphql (local update)');
          expect(await git(h.host.repo, 'rev-parse', 'main')).toBe(await git(h.host.remote, 'rev-parse', 'main'));
        }
      } finally {
        await h.dispose();
      }
    });

    it.each(['openPullRequest', 'diagnoseChecks'] as const)('confirms a new merge report at %s read-only', async target => {
      const h = await retainedRepairFailure(throughCaller, target);
      try {
        const commands = await ghCommands(h.host);
        const pushes = await h.host.pushLog();
        expect(terminalOf(await h.jump(target), h.host).output).toEqual(mergeUnconfirmed);
        expect(h.mergeContexts).toHaveLength(2);
        expect(h.mergeContexts[1]).toMatchObject({ mergeAction: 'confirm-only' });
        expect(h.mergeContexts[1]).not.toHaveProperty('retainedFailure');
        expect(h.mergeContexts[1]).not.toHaveProperty('childResult');
        expect(await ghCommands(h.host)).toEqual([...commands, 'api graphql (merge observation)']);
        expect(await h.host.pushLog()).toEqual(pushes);
      } finally {
        await h.dispose();
      }
    });

    it('refuses a second jump to merge while a fresh diagnosis awaits Boss', async () => {
      const h = await retainedRepairFailure(throughCaller);
      try {
        const commands = await ghCommands(h.host);
        const forbidden = await h.jump('mergePullRequest');
        expect(forbidden).toMatchObject({ outcome: 'no-action', state: { stateId: 'awaitBossReply' } });
        expect(h.mergeContexts).toHaveLength(1);
        expect(await ghCommands(h.host)).toEqual(commands);
      } finally {
        await h.dispose();
      }
    });
  });
});
