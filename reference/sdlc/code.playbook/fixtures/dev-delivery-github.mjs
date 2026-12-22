// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const host = 'github.com';
const owner = 'acme';
const name = 'widgets';
const repository = `${host}/${owner}/${name}`;
const repoUrl = `https://${repository}`;
const remoteUrl = `git@${host}:${owner}/${name}.git`;
const baseBranch = 'main';
const branch = 'retry-status';
const baseRef = `refs/heads/${baseBranch}`;
const headRef = `refs/heads/${branch}`;
const pullRequest = '12';
const pullRequestUrl = `${repoUrl}/pull/${pullRequest}`;
const pullRequestId = 'PR_widgets_12';
const checkName = 'retry-status-contract';
const fixtureFile = fileURLToPath(import.meta.url);

/**
 * @typedef {{ operation: string, head: string, ref?: string, prior?: string,
 *   conclusion?: string, state?: string, method?: string, baseHead?: string,
 *   mergeCommit?: string | null }} DeliveryEvent
 */

/**
 * Attach a local bare origin to an initialized worktree on main.
 * @param {{ cwd: string, root: string, env?: NodeJS.ProcessEnv, refuseMerge?: boolean,
 *   mergeOnChecks?: boolean, failInitialChecks?: boolean,
 *   check?: { file: string, contents: string } }} options
 */
export function setupDeliveryRemote({ cwd, root, env = {}, refuseMerge = false,
  mergeOnChecks = false, failInitialChecks = false, check }) {
  const fixtureRoot = join(root, 'delivery-remote');
  const origin = join(fixtureRoot, 'origin.git');
  const bin = join(fixtureRoot, 'bin');
  const stateFile = join(fixtureRoot, 'pull-request.json');
  const eventsFile = join(fixtureRoot, 'events.jsonl');
  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  const baseEnv = { ...cleanEnv, ...env };
  const realGit = execFileSync('sh', ['-c', 'command -v git'], {
    env: baseEnv, encoding: 'utf8',
  }).trim();
  const fixtureEnv = {
    ...baseEnv,
    PATH: `${bin}${delimiter}${baseEnv.PATH ?? ''}`,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL ?? '/dev/null',
    GIT_ALLOW_PROTOCOL: 'file:ssh',
    GIT_SSH_COMMAND: 'dev-delivery-ssh',
    GIT_SSH_VARIANT: 'simple',
    DEV_DELIVERY_GIT: realGit,
    DEV_DELIVERY_NODE: process.execPath,
    DEV_DELIVERY_FIXTURE: fixtureFile,
    DEV_DELIVERY_ORIGIN: origin,
    DEV_DELIVERY_STATE: stateFile,
    DEV_DELIVERY_EVENTS: eventsFile,
    DEV_DELIVERY_REFUSE_MERGE: refuseMerge ? '1' : '0',
    DEV_DELIVERY_MERGE_ON_CHECKS: mergeOnChecks ? '1' : '0',
    DEV_DELIVERY_FAIL_INITIAL_CHECKS: failInitialChecks ? '1' : '0',
    DEV_DELIVERY_CHECK_FILE: check?.file ?? 'retry-status.txt',
    DEV_DELIVERY_CHECK_CONTENTS: check?.contents ?? 'READY\n',
  };
  /** @param {string} directory @param {...string} args */
  const git = (directory, ...args) =>
    execFileSync(realGit, args, { cwd: directory, env: fixtureEnv, encoding: 'utf8' }).trimEnd();
  const local = git.bind(null, cwd);
  const remote = git.bind(null, origin);
  const script = (path, lines) =>
    writeFileSync(path, ['#!/bin/sh', ...lines, ''].join('\n'), { mode: 0o755 });

  mkdirSync(bin, { recursive: true });
  writeFileSync(eventsFile, '');
  git(fixtureRoot, 'init', '-q', '--bare', `--initial-branch=${baseBranch}`, origin);
  mkdirSync(join(origin, 'hooks'), { recursive: true });
  // Preserve actual Git ref advertisement, object transfer and receive status.
  script(join(bin, 'dev-delivery-ssh'), [
    '[ "$#" = 2 ] && [ "$1" = "git@github.com" ] || exit 82',
    'case "$2" in',
    '  "git-upload-pack \'acme/widgets.git\'") exec "$DEV_DELIVERY_GIT" upload-pack "$DEV_DELIVERY_ORIGIN" ;;',
    '  "git-receive-pack \'acme/widgets.git\'") exec "$DEV_DELIVERY_GIT" receive-pack "$DEV_DELIVERY_ORIGIN" ;;',
    '  *) exit 83 ;;',
    'esac',
  ]);
  script(join(bin, 'gh'), ['exec "$DEV_DELIVERY_NODE" "$DEV_DELIVERY_FIXTURE" gh "$@"']);
  script(join(origin, 'hooks', 'post-receive'), [
    'while read -r prior head ref; do',
    '  printf \'{"operation":"push","ref":"%s","prior":"%s","head":"%s"}\\n\' "$ref" "$prior" "$head" >> "$DEV_DELIVERY_EVENTS"',
    'done',
  ]);
  local('remote', 'add', 'origin', remoteUrl);
  local('push', '-qu', 'origin', baseBranch);

  return {
    env: fixtureEnv,
    repository,
    branch,
    baseBranch,
    pullRequest,
    pullRequestUrl,
    checkName,
    origin,
    local,
    remote,
    mergeExternally() {
      execFileSync(process.execPath, [fixtureFile, 'merge'], { cwd, env: fixtureEnv, encoding: 'utf8' });
    },
    /** @returns {DeliveryEvent[]} */
    events() {
      return readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
    },
    /** @param {...string} args */
    runGh(...args) {
      return execFileSync(join(bin, 'gh'), args, { cwd, env: fixtureEnv, encoding: 'utf8' }).trimEnd();
    },
  };
}

function requireFixture(condition, message) {
  if (!condition) throw new Error(message);
}

function record(operation, facts) {
  appendFileSync(process.env.DEV_DELIVERY_EVENTS, JSON.stringify({ operation, ...facts }) + '\n');
}

function remoteGit(...args) {
  return execFileSync(process.env.DEV_DELIVERY_GIT, args, {
    cwd: process.env.DEV_DELIVERY_ORIGIN, encoding: 'utf8',
  }).trimEnd();
}

function readPullRequest() {
  const path = process.env.DEV_DELIVERY_STATE;
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

function writePullRequest(state) {
  writeFileSync(process.env.DEV_DELIVERY_STATE, JSON.stringify(state));
}

function conclusionAt(head) {
  const result = spawnSync(process.env.DEV_DELIVERY_GIT, ['show', `${head}:${process.env.DEV_DELIVERY_CHECK_FILE}`], {
    cwd: process.env.DEV_DELIVERY_ORIGIN, encoding: 'utf8',
  });
  return result.status === 0 && result.stdout === process.env.DEV_DELIVERY_CHECK_CONTENTS ? 'SUCCESS' : 'FAILURE';
}

function pullRequestFacts(state) {
  requireFixture(state, 'The Coder has not opened the pull request');
  if (state.mergeCommit) {
    requireFixture(remoteGit('rev-parse', baseRef) === state.mergeCommit, 'Default ref does not match the merge');
  }
  return {
    id: pullRequestId,
    number: Number(pullRequest),
    url: pullRequestUrl,
    state: state.mergeCommit ? 'MERGED' : 'OPEN',
    baseRefName: baseBranch,
    headRefName: branch,
    headRefOid: state.mergedHead ?? remoteGit('rev-parse', '--verify', headRef),
    headRepository: { url: repoUrl, name, nameWithOwner: `${owner}/${name}` },
    mergeCommit: state.mergeCommit ? { oid: state.mergeCommit } : null,
  };
}

function mergePullRequest(state, fields, query) {
  const pr = pullRequestFacts(state);
  const head = fields.head;
  requireFixture(pr.state === 'OPEN' && fields.pr === pullRequestId && fields.method === 'MERGE' &&
    head === pr.headRefOid && /expectedHeadOid:\s*\$head/.test(query) && conclusionAt(head) === 'SUCCESS',
  'Merge requires the exact green head and a merge commit');
  const baseHead = remoteGit('rev-parse', baseRef);
  remoteGit('merge-base', '--is-ancestor', state.initialHead, head);
  remoteGit('merge-base', '--is-ancestor', baseHead, head);
  if (process.env.DEV_DELIVERY_REFUSE_MERGE === '1') {
    record('merge-refused', { head, method: fields.method, baseHead });
    throw new Error('Repository policy refused the merge submission');
  }
  mergeExactHead(state, 'merge');
  return { data: { mergePullRequest: { pullRequest: { id: pullRequestId } } } };
}

function mergeExactHead(state, operation) {
  const head = pullRequestFacts(state).headRefOid;
  requireFixture(!state.mergeCommit, 'The pull request is already merged');
  const baseHead = remoteGit('rev-parse', baseRef);
  remoteGit('merge-base', '--is-ancestor', baseHead, head);
  // Since the default tip is an ancestor, Git can use the head's tree for a two-parent merge.
  const mergeCommit = remoteGit(
    '-c', 'user.name=Delivery Test', '-c', 'user.email=delivery-test@example.invalid',
    'commit-tree', `${head}^{tree}`, '-p', baseHead, '-p', head, '-m', `Merge pull request #${pullRequest}`,
  );
  remoteGit('update-ref', baseRef, mergeCommit, baseHead);
  writePullRequest({ ...state, mergedHead: head, mergeCommit });
  record(operation, { head, method: 'MERGE', baseHead, mergeCommit });
}

function options(args, allowed, fieldMode = false) {
  const fields = {};
  requireFixture(args.length % 2 === 0, 'Expected values for command options');
  for (let i = 0; i < args.length; i += 2) {
    let [key, value] = args.slice(i, i + 2);
    if (fieldMode) {
      requireFixture(['-f', '-F'].includes(key) && value.includes('='), 'Invalid GraphQL field');
      const equal = value.indexOf('=');
      [key, value] = [value.slice(0, equal), value.slice(equal + 1)];
    }
    requireFixture(allowed.includes(key) && !Object.hasOwn(fields, key), `Unexpected option ${key}`);
    fields[key] = value;
  }
  return fields;
}

function graphQl(args) {
  requireFixture(args[0] === '--hostname' && args[1] === host, 'Unexpected GitHub GraphQL host');
  const fields = options(args.slice(2), ['query', 'owner', 'name', 'number', 'branch', 'pr', 'head', 'method'], true);
  const { query } = fields;
  requireFixture(query, 'GraphQL query is required');
  let state = readPullRequest();
  if (query.startsWith('mutation MergeChecked(')) return mergePullRequest(state, fields, query);

  if (query.startsWith('query ObserveChecks(') && process.env.DEV_DELIVERY_MERGE_ON_CHECKS === '1' && !state.mergeCommit) {
    mergeExactHead(state, 'external-merge');
    state = readPullRequest();
  }

  requireFixture(fields.owner === owner && fields.name === name, 'Unexpected GraphQL repository');
  const repo = { url: repoUrl, defaultBranchRef: { name: baseBranch } };
  const pr = pullRequestFacts(state);
  const head = pr.headRefOid;
  if (query.includes('pullRequests(states:OPEN')) {
    requireFixture(fields.branch === branch && pr.state === 'MERGED', 'Cleanup requires the merged delivery branch');
    record('cleanup', { head });
    return { data: { repository: { ...repo, pullRequests: { totalCount: 0 } } } };
  }

  requireFixture(fields.number === pullRequest && query.includes('pullRequest(number:$number)'), 'Unexpected GraphQL pull request');
  const mergeCommit = pr.mergeCommit?.oid ?? null;
  const observesMerge = query.startsWith('query ObserveMerge(');
  if (query.includes('statusCheckRollup') || observesMerge) {
    Object.assign(repo, {
      autoMergeAllowed: false,
      mergeCommitAllowed: true, squashMergeAllowed: false, rebaseMergeAllowed: false,
    });
    Object.assign(pr, {
      isDraft: false,
      mergeStateStatus: conclusionAt(head) === 'SUCCESS' ? 'CLEAN' : 'BLOCKED',
      reviewDecision: null,
      isMergeQueueEnabled: false,
      mergeQueueEntry: null,
      autoMergeRequest: null,
      timelineItems: { nodes: [{ __typename: 'PullRequestCommit' }] },
    });
  }
  if (observesMerge) record('observe-merge', { head, state: pr.state, mergeCommit });
  if (query.includes('statusCheckRollup')) {
    const conclusion = process.env.DEV_DELIVERY_FAIL_INITIAL_CHECKS === '1' && !state.mergeCommit && head === state.initialHead
      ? 'FAILURE' : conclusionAt(head);
    if (!observesMerge) record('check', { head, conclusion });
    const pageInfo = { hasNextPage: false, endCursor: null };
    pr.mergeStateStatus = conclusion === 'SUCCESS' ? 'CLEAN' : 'BLOCKED';
    pr.baseRef = {
      refUpdateRule: { requiresLinearHistory: false, requiredStatusCheckContexts: [checkName] },
      rules: { nodes: [], pageInfo },
    };
    pr.commits = { nodes: [{ commit: { oid: head, statusCheckRollup: {
      state: conclusion,
      contexts: { totalCount: 1, pageInfo, nodes: [{ name: checkName, isRequired: true,
        status: 'COMPLETED', conclusion }] },
    } } }] };
  } else if (observesMerge) {
    pr.baseRef = { refUpdateRule: null, rules: { nodes: [], pageInfo: { hasNextPage: false } } };
  } else if (query.includes('mergeCommit { oid }')) {
    requireFixture(pr.state === 'MERGED', 'Local update requires the merged pull request');
    record('local-update', { head, state: pr.state, mergeCommit });
  } else {
    requireFixture(query.includes('headRefOid headRepository { url }'), 'Unexpected publication query');
    record('publication', { head });
  }
  return { data: { repository: { ...repo, pullRequest: pr } } };
}

function emitJson(value) {
  process.stdout.write(JSON.stringify(value) + '\n');
}

function selectFields(facts, csv) {
  const fields = csv.split(',');
  requireFixture(fields.every(field => Object.hasOwn(facts, field)), `Unknown fields: ${csv}`);
  return Object.fromEntries(fields.map(field => [field, facts[field]]));
}

function gh([area, action, ...args]) {
  if (area === 'api' && action === 'graphql') {
    emitJson(graphQl(args));
    return;
  }
  if (area === 'auth' && action === 'status') {
    requireFixture(args.join(' ') === `--hostname ${host}`, 'Unexpected authentication host');
    return;
  }
  if (area === 'repo' && action === 'view') {
    if (args[0] && !args[0].startsWith('--')) {
      requireFixture(args.shift() === repository, 'Unexpected repository destination');
    }
    const flags = options(args, ['--json']);
    emitJson(selectFields({ nameWithOwner: `${owner}/${name}`, url: repoUrl, defaultBranchRef: { name: baseBranch } },
      flags['--json']));
    return;
  }
  if (area === 'pr' && action === 'create') {
    const flags = options(args, ['--repo', '--head', '--base', '--title', '--body']);
    requireFixture(!readPullRequest() && flags['--repo'] === repository && flags['--head'] === branch &&
      flags['--base'] === baseBranch && flags['--title'] && flags['--body'], 'Unexpected pull request creation');
    const head = remoteGit('rev-parse', '--verify', headRef);
    const baseHead = remoteGit('rev-parse', '--verify', baseRef);
    requireFixture(head !== baseHead, 'The delivery branch has not been pushed with changes');
    remoteGit('merge-base', '--is-ancestor', baseHead, head);
    writePullRequest({ initialHead: head });
    record('create', { head });
    process.stdout.write(pullRequestUrl + '\n');
    return;
  }
  if (area === 'pr' && ['view', 'checks'].includes(action)) {
    const [number, ...rest] = args;
    const flags = options(rest, ['--repo', '--json']);
    requireFixture(number === pullRequest && flags['--repo'] === repository, 'Unexpected pull request');
    const pr = pullRequestFacts(readPullRequest());
    if (action === 'view') {
      record('view', { head: pr.headRefOid, state: pr.state });
      emitJson(selectFields(pr, flags['--json']));
    } else {
      const conclusion = conclusionAt(pr.headRefOid);
      record('diagnosis-check', { head: pr.headRefOid, conclusion });
      emitJson([selectFields({ name: checkName, state: conclusion, bucket: conclusion === 'SUCCESS' ? 'pass' : 'fail' },
        flags['--json'])]);
      if (conclusion === 'FAILURE') process.exitCode = 1;
    }
    return;
  }
  throw new Error(`Unexpected gh command: ${[area, action, ...args].join(' ')}`);
}

if (process.argv[1] === fixtureFile && process.argv[2] === 'gh') {
  try {
    gh(process.argv.slice(3));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fixtureFile && process.argv[2] === 'merge') {
  mergeExactHead(readPullRequest(), 'external-merge');
}
