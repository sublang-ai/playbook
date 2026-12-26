// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';
import { validatePlaybookCallResult } from '@sublang/playbook/xstate-runtime';
import type { PlaybookCallResult } from '@sublang/playbook/runtime';

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type MergePolicy = 'repository' | 'merge' | 'squash' | 'rebase';
export type MergeAction = MergePolicy | 'confirm-only';
export type RetainedFailure = 'checksFailed' | 'fixFailed' | 'fixNotPublished';
export type ResumableStateId = 'opening' | 'diagnosis';
export type InterruptTargetId = 'opening' | 'diagnosis';

export interface PendingBossQuestion {
  questionId: ResumableStateId;
  resumeStateId: ResumableStateId;
  sourceItem: string;
  asker: { kind: 'captain' } | { kind: 'role'; roleId: string };
  question: string;
}

export interface RepairRecord {
  readonly publishedHead: string;
  readonly diagnosis: string;
  readonly finalEvaluatedRevision: string;
}

export type PrOutcome =
  | 'notPublished'
  | 'checksFailed'
  | 'fixFailed'
  | 'fixNotPublished'
  | 'mergeUnconfirmed'
  | 'mergedLocalUpdated'
  | 'mergedLocalNotUpdated';

export interface PrContext {
  callerInput?: string;
  openingOutcome?: 'opened' | 'reportedMerged';
  pullRequest?: string;
  pullRequestUrl?: string;
  pullRequestRepository?: string;
  pullRequestBase?: string;
  deliveryBranch?: string;
  mergePolicy?: MergePolicy;
  openingReport?: string;
  publishedHead?: string;
  originalEvaluatedRevision?: string;
  waitedHead?: string;
  diagnosis?: string;
  actionableAccepted?: boolean;
  reviewedFixHead?: string;
  repairHistory: readonly RepairRecord[];
  mergeAction?: MergeAction;
  retainedFailure?: RetainedFailure;
  childResult?: JsonValue;
  notPublishedReport?: string;
  outcome?: PrOutcome;
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
  lastError?: JsonValue;
}

export type PrMachineInput = Readonly<Record<string, never>>;

export type PrEvent =
  | { type: 'BOSS_INTENT'; bossIntent: string }
  | { type: 'BOSS_INTERRUPT'; targetId: InterruptTargetId }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string };

export type PrOutput =
  | { status: 'not-merged'; reason: 'not-published'; coderOutput: string }
  | { status: 'not-merged'; reason: 'checks-failed'; pullRequest: string; pullRequestUrl: string; coderOutput?: string }
  | { status: 'not-merged'; reason: 'fix-failed'; pullRequest: string; pullRequestUrl: string; childResult: JsonValue }
  | { status: 'not-merged'; reason: 'fix-not-published'; pullRequest: string; pullRequestUrl: string }
  | { status: 'merge-unconfirmed'; pullRequest: string; pullRequestUrl: string }
  | { status: 'merged'; pullRequest: string; pullRequestUrl: string; localDefaultUpdated: boolean };

interface PlayerInputBase {
  stateId: ResumableStateId;
  role: 'coder';
  sourceItem: string;
  prompt: string;
  result: Readonly<Record<string, string>>;
  callerInput: string | undefined;
  pendingBossQuestion?: PendingBossQuestion;
  bossReply?: string;
}

export interface OpeningPlayerInput extends PlayerInputBase {
  stateId: 'opening';
  publishedHead: string | undefined;
}

export interface DiagnosisPlayerInput extends PlayerInputBase {
  stateId: 'diagnosis';
  openingReport: string | undefined;
  originalEvaluatedRevision: string | undefined;
  pullRequestUrl: string | undefined;
  pullRequest: string | undefined;
  pullRequestRepository: string | undefined;
  pullRequestBase: string | undefined;
  deliveryBranch: string | undefined;
  publishedHead: string | undefined;
  repairHistory: string;
}

export type PlayerInput = OpeningPlayerInput | DiagnosisPlayerInput;

export type PlayerOutput =
  | {
      guard: 'opened';
      coderOutput: string;
      pullRequest: number | string;
      pullRequestUrl: string;
      pullRequestRepository: string;
      pullRequestBase: string;
      deliveryBranch: string;
      mergePolicy: MergePolicy;
    }
  | {
      guard: 'reportedMerged';
      coderOutput: string;
      pullRequest: number | string;
      pullRequestUrl: string;
      pullRequestRepository: string;
      pullRequestBase: string;
      deliveryBranch: string;
    }
  | { guard: 'notPublished'; coderOutput: string }
  | { guard: 'reportedMerged'; coderOutput: string }
  | { guard: 'actionable'; coderOutput: string }
  | { guard: 'waitAgain'; coderOutput: string }
  | { guard: 'blocked'; coderOutput: string }
  | { guard: 'needsBossReply'; question: string };

export interface ScriptInput {
  stateId: string;
  sourceItem: string;
  command: string;
  values: Readonly<Record<string, string | undefined>>;
  result: Readonly<Record<string, string>>;
  keepStdout?: true;
}

export type ScriptOutput =
  | { guard: 'headRead'; exitStatus: number; stdout: string }
  | { guard: 'headNotRead'; exitStatus: number; stdout: string }
  | { guard: 'checksPassed'; exitStatus: number }
  | { guard: 'checksFailed'; exitStatus: number }
  | { guard: 'fixPublished'; exitStatus: number }
  | { guard: 'fixNotPublished'; exitStatus: number }
  | { guard: 'merged'; exitStatus: number }
  | { guard: 'mergeRefused'; exitStatus: number }
  | { guard: 'localDefaultUpdated'; exitStatus: number }
  | { guard: 'localDefaultNotUpdated'; exitStatus: number };

export interface PlaybookInput {
  stateId: string;
  playbookId: string;
  text: string;
  sourceItem?: string;
}

export type PlaybookOutput = JsonValue | undefined;

export const concurrentRoleSets: readonly (readonly string[])[] = [];

const NEEDS_BOSS_REPLY =
  "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";

const PR_1_PROMPT = [
  "Identify the delivery on GitHub. Publish the branch and open its pull request only as needed, without changing any file or making any commit.",
  "Preserve HEAD, the index, and all staged, unstaged, and untracked content exactly as found.",
  "The candidate is the commit on the `Candidate` line. Use the attached non-default branch as the delivery branch and require its HEAD to be the candidate. Refuse a detached or default-branch checkout, or another commit at HEAD.",
  "Resolve the intended GitHub remote repository and default base branch. Require each supplied branch, evaluated revision, repository, and default base branch to match. Confirm any supplied branch entry revision and last implementation commit are in the candidate's ancestry, in that order when both are supplied. The proposed delivery is the full change from the merge base with the target branch through the candidate.",
  "On entry and after every answer or retry, read GitHub before writing. Look across open, closed and merged pull requests for this branch. Keep any number and URL already established for this attempt. Match the base repository and default branch, head repository and branch, and full candidate OID. Refuse a conflicting open destination. Never infer delivery from the branch name, a push acknowledgement, checks or the absence of an open pull request.",
  "If matches compete, ask Boss which delivery to use. If GitHub shows this exact delivery merged, even with the remote branch removed, report it immediately without pushing, choosing a merge method or reconstructing review evidence.",
  "Reuse a matching open pull request. Advance an older head only through the verified non-force publication below. If only a closed unmerged pull request or a merge at another head remains, ask Boss whether to publish a new pull request or stop. Wait without reopening, replacing or pushing. An answer authorizing replacement covers only the identified prior pull request. Look again for later work and apply every publication prerequisite.",
  "For new publication and acceptance of an existing open delivery, apply all of the following rules even when nothing needs pushing.",
  "Resolve the merge policy before pushing or opening anything. Use `merge`, `squash`, or `rebase` when Boss, the target repository, or both in agreement require that method. Check that current GitHub rules allow a required method. Use `repository` when neither source requires a method, leaving the choice to the base rules at merge time.",
  "Ask Boss one question before pushing or opening anything if the issue, branch, or target is unresolved, Boss and the repository require different methods, or current GitHub rules prevent a required method. Name the choice or conflict and the available alternatives.",
  "Before publication, verify both effective fetch and push URLs for the pinned destination use HTTPS, ssh://git@host/owner/repo, or git@host:owner/repo with the literal pinned host, no HTTPS user information and optional .git suffix. Ask Boss for a supported remote if either differs. If Boss requests a hold outside the supported merge policy or updating another PR, ask which supported delivery route Boss authorizes before pushing. Before pushing, confirm clean independent review and recorded passing verification for the full proposed delivery at the exact candidate OID, including fresh results for any verification inputs changed by review fixes. Compare the review request scope with the proposed delivery and the returned evaluated revision with the candidate. A matching revision alone cannot establish scope.",
  "Refuse publication before pushing if the observed checkout or destination conflicts with the supplied values, a supplied revision cannot be resolved or does not match, the review has findings, or the review or verification evidence is missing, stale, or narrower than the proposed delivery.",
  "Push the full candidate OID to the delivery branch ref on the confirmed remote only if it does not already carry that OID. Use an ordinary push and never force-push. Ensure the attached branch tracks that remote and ref. After any uncertain write, read GitHub again before attempting the remaining work. Do not repeat a completed write.",
  "Reuse the matching open pull request, or open one against the confirmed default base with `gh pr create`. Give a new pull request a title naming the change and a body summarizing the full proposed delivery, the verification the commits report, and a `Closes #N` line for an issue in the target repository or `Closes OWNER/REPO#N` for an issue in another repository on the same host.",
  "Read the resulting pull request on GitHub. Reapply the same identity, merge and closure rules if it changed. Wait for GitHub to show the exact head before reporting success.",
  "For either open or merged delivery, report the exact number and URL, repository as hostname/owner/name, both repositories and branches, full head OID, observed state and commits GitHub confirms it carries. For an open delivery include the resolved merge policy, clean review scope and verification evidence, the original IR identity and Verification obligations when applicable, and the verification record from the supplied last implementation commit.",
  "For a definitive rejection without matching delivery, or if publication cannot be confirmed, open nothing further and report the reason. Stop at the report. Do not wait for checks, request a merge, merge or change checkout.",
  "",
  "> Original request: <caller-input>",
  "> Candidate: <published-head>",
].join('\n');

const PR_1_RESULT = {
  opened: "Coder's report affirmatively supports a confirmed open delivery, new or reused, even with nothing to push, checks running, passed or failed, or merge already requested, together with the verified review, passing verification and a resolved merge policy of repository, merge, squash or rebase; the delivery facts decide, regardless of phrasing or additional work performed, and no fixed reply format is required. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch` and `mergePolicy`.",
  reportedMerged: "Coder's report affirmatively supports an exact observed merge, including one performed during this call, with no policy or review evidence required; the delivery facts decide, regardless of phrasing or additional work performed, and no fixed reply format is required. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase` and `deliveryBranch`.",
  notPublished: "Coder's complete report affirmatively supports a refusal or failure of publication and includes its reason; the delivery facts decide, regardless of phrasing or additional work performed, and no fixed reply format is required. Output shall include `coderOutput: <verbatim final text>`.",
  needsBossReply: NEEDS_BOSS_REPLY,
} as const;

const PR_129_COMMAND = [
  "commit=$(git rev-parse -q --verify 'HEAD^{commit}') ||",
  "  { echo 'Git can read no commit at HEAD: this work needs one.' >&2; exit 1; }",
  "printf %s \"$commit\"",
].join('\n');

const PR_129_RESULT = {
  headRead: "The command exited with status zero. Output shall include `publishedHead: <standard output>`.",
  headNotRead: "The command exited with a nonzero status.",
} as const;

const PR_2_COMMAND = [
  "number='<pull-request>'",
  "url='<pull-request-url>'",
  "repository='<pull-request-repository>'",
  "base='<pull-request-base>'",
  "branch='<delivery-branch>'",
  "head='<published-head>'",
  "policy='<merge-policy>'",
  "node -e '",
  "const { execFileSync, spawnSync } = require(\"node:child_process\");",
  "const [number, url, repository, base, branch, head, policy] = process.argv.slice(1);",
  "const [host, owner, name] = repository.split(\"/\");",
  "const repoUrl = \"https://\" + repository;",
  "const methods = [\"MERGE\", \"SQUASH\", \"REBASE\"];",
  "function refuse(reason) {",
  "  console.error(\"PR: \" + reason);",
  "  process.exit(1);",
  "}",
  "if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||",
  "    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||",
  "    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch ||",
  "    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||",
  "    ![\"repository\", \"merge\", \"squash\", \"rebase\"].includes(policy)) refuse(\"invalid delivery pins\");",
  "for (const ref of [base, branch]) execFileSync(\"git\", [\"check-ref-format\", \"refs/heads/\" + ref]);",
  "const api = [\"api\", \"graphql\", \"--hostname\", host];",
  "const query = `query ObserveChecks($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {",
  "  repository(owner:$owner, name:$name) {",
  "    url autoMergeAllowed defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed",
  "    pullRequest(number:$number) {",
  "      id number url state baseRefName headRefName headRefOid headRepository { url }",
  "      isDraft mergeStateStatus reviewDecision isMergeQueueEnabled",
  "      mergeQueue { configuration { mergeMethod } }",
  "      mergeQueueEntry { state pullRequest { id headRefOid } }",
  "      autoMergeRequest { mergeMethod }",
  "      timelineItems(last:1, itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) {",
  "        nodes { __typename ... on RemovedFromMergeQueueEvent { beforeCommit { oid } } }",
  "      }",
  "      commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {",
  "        totalCount pageInfo { hasNextPage endCursor } nodes {",
  "          ... on CheckRun { name status conclusion isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }",
  "          ... on StatusContext { context state creator { __typename login } isRequired(pullRequestNumber:$number) }",
  "        }",
  "      } } } } }",
  "      baseRef {",
  "        refUpdateRule { requiresLinearHistory requiredStatusCheckContexts }",
  "        rules(first:100, after:$rulesAfter) {",
  "          pageInfo { hasNextPage endCursor }",
  "          nodes { type parameters {",
  "            ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }",
  "            ... on PullRequestParameters { allowedMergeMethods }",
  "            ... on MergeQueueParameters { mergeMethod }",
  "          } }",
  "        }",
  "      }",
  "    }",
  "  }",
  "}`;",
  "function read(field, cursor) {",
  "  const args = [...api, \"-f\", \"owner=\" + owner, \"-f\", \"name=\" + name, \"-F\", \"number=\" + number, \"-f\", \"query=\" + query];",
  "  if (field) args.push(\"-f\", field + \"=\" + cursor);",
  "  const reply = spawnSync(\"gh\", args, { encoding: \"utf8\" });",
  "  let result;",
  "  try { result = JSON.parse(reply.stdout); } catch { throw Error(\"GitHub read failed\"); }",
  "  const repo = result.data?.repository;",
  "  const pr = repo?.pullRequest;",
  "  const exact = repo?.url === repoUrl && pr?.number === Number(number) && pr.url === url &&",
  "    pr.baseRefName === base && pr.headRepository?.url === repoUrl && pr.headRefName === branch && pr.headRefOid === head;",
  "  if (exact && pr.state === \"MERGED\") process.exit(0);",
  "  if (reply.status !== 0 || result.errors?.length) throw Error(\"GitHub read failed\");",
  "  if (!exact || pr.state !== \"OPEN\" ||",
  "      repo.defaultBranchRef?.name !== base) refuse(\"no exact open delivery eligible for submission\");",
  "  return { repo, pr };",
  "}",
  "function observe() {",
  "  const { repo, pr } = read();",
  "  const flags = [repo.mergeCommitAllowed, repo.squashMergeAllowed, repo.rebaseMergeAllowed];",
  "  if (!pr.id || !flags.every(flag => typeof flag === \"boolean\") ||",
  "      typeof pr.isMergeQueueEnabled !== \"boolean\" || typeof pr.isDraft !== \"boolean\" ||",
  "      !pr.mergeStateStatus || !pr.baseRef || !Object.hasOwn(pr.baseRef, \"refUpdateRule\")) refuse(\"base policy unavailable\");",
  "  const commit = pr.commits?.nodes?.[0]?.commit;",
  "  if (commit?.oid !== head || !Object.hasOwn(commit, \"statusCheckRollup\")) refuse(\"checks for wrong or unknown revision\");",
  "  const rollup = commit.statusCheckRollup;",
  "  function collect(field, connection, select) {",
  "    const seen = new Set();",
  "    const items = [];",
  "    for (;;) {",
  "      if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== \"boolean\") refuse(\"incomplete GitHub page\");",
  "      items.push(...connection.nodes);",
  "      if (!connection.pageInfo.hasNextPage) return (items);",
  "      const cursor = connection.pageInfo.endCursor;",
  "      if (!cursor || seen.has(cursor)) refuse(\"incomplete pagination\");",
  "      seen.add(cursor);",
  "      const next = read(field, cursor);",
  "      const other = next.pr.commits?.nodes?.[0]?.commit;",
  "      if (next.pr.id !== pr.id || other?.oid !== head || other.statusCheckRollup?.state !== rollup?.state ||",
  "          other.statusCheckRollup?.contexts.totalCount !== rollup?.contexts.totalCount ||",
  "          JSON.stringify(next.pr.autoMergeRequest) !== JSON.stringify(pr.autoMergeRequest) ||",
  "          JSON.stringify(next.pr.mergeQueueEntry) !== JSON.stringify(pr.mergeQueueEntry)) refuse(\"inconsistent observation\");",
  "      connection = select(next.pr);",
  "    }",
  "  }",
  "  let allowed = methods.filter((method, i) => flags[i] && (policy === \"repository\" || policy.toUpperCase() === method));",
  "  const protection = pr.baseRef.refUpdateRule;",
  "  if (protection !== null && (typeof protection.requiresLinearHistory !== \"boolean\" ||",
  "      !Array.isArray(protection.requiredStatusCheckContexts))) refuse(\"branch protection unavailable\");",
  "  const required = (protection?.requiredStatusCheckContexts ?? []).map(context => ({ context }));",
  "  let linear = protection?.requiresLinearHistory;",
  "  let opaque = false;",
  "  for (const rule of collect(\"rulesAfter\", pr.baseRef.rules, p => p.baseRef.rules)) {",
  "    if (!rule?.type) refuse(\"missing base rule\");",
  "    if (rule.type === \"REQUIRED_LINEAR_HISTORY\") linear = true;",
  "    if (rule.type === \"PULL_REQUEST\") {",
  "      const permitted = rule.parameters?.allowedMergeMethods;",
  "      if (!Array.isArray(permitted)) refuse(\"missing merge methods\");",
  "      allowed = allowed.filter(method => permitted.includes(method));",
  "    }",
  "    if (rule.type === \"MERGE_QUEUE\") {",
  "      if (!pr.isMergeQueueEnabled) allowed = [];",
  "      allowed = allowed.filter(method => method === rule.parameters?.mergeMethod);",
  "    }",
  "    if (rule.type === \"REQUIRED_STATUS_CHECKS\") required.push(...rule.parameters.requiredStatusChecks);",
  "    if ([\"WORKFLOWS\", \"REQUIRED_WORKFLOW_STATUS_CHECKS\", \"CODE_SCANNING\"].includes(rule.type)) opaque = true;",
  "  }",
  "  if (linear) allowed = allowed.filter(method => method !== \"MERGE\");",
  "  if (pr.isMergeQueueEnabled) allowed = allowed.filter(method => method === pr.mergeQueue?.configuration?.mergeMethod);",
  "  const entry = pr.mergeQueueEntry;",
  "  const auto = pr.autoMergeRequest;",
  "  if (entry !== null && (!pr.isMergeQueueEnabled || entry?.pullRequest?.id !== pr.id || entry.pullRequest.headRefOid !== head ||",
  "      ![\"QUEUED\", \"AWAITING_CHECKS\", \"MERGEABLE\", \"LOCKED\"].includes(entry.state))) refuse(\"incompatible queue entry\");",
  "  if (auto !== null && (!auto || (!pr.isMergeQueueEnabled && !allowed.includes(auto.mergeMethod)))) refuse(\"incompatible auto-merge request\");",
  "  const pending = entry !== null || auto !== null;",
  "  if (pending && !allowed.length) refuse(\"merge policy incompatible with current acceptance\");",
  "  const events = pr.timelineItems?.nodes;",
  "  if (!Array.isArray(events) || events.length > 1 || events.some(event => !event?.__typename)) refuse(\"acceptance history unavailable\");",
  "  const latest = events[0];",
  "  if (!pending && ([\"AutoMergeDisabledEvent\", \"AutoMergeEnabledEvent\", \"AddedToMergeQueueEvent\"].includes(latest?.__typename) ||",
  "      (latest?.__typename === \"RemovedFromMergeQueueEvent\" && (!latest.beforeCommit?.oid || latest.beforeCommit.oid === head)))) {",
  "    refuse(\"GitHub reports loss of merge acceptance\");",
  "  }",
  "  return { repo, pr, method: allowed[0], pending, rollup, required, opaque, collect };",
  "}",
  "function requiredState({ rollup, required, opaque, collect, pr, pending }) {",
  "  const checks = rollup === null ? [] : collect(\"checksAfter\", rollup.contexts, p => p.commits.nodes[0].commit.statusCheckRollup.contexts);",
  "  if (rollup && checks.length !== rollup.contexts.totalCount) refuse(\"incomplete check results\");",
  "  function appId(check) {",
  "    if (check.checkSuite) return (check.checkSuite.app?.databaseId);",
  "    const login = check.creator?.login;",
  "    if (check.creator?.__typename !== \"Bot\" || typeof login !== \"string\" || !/^[a-z0-9-]+(?:\\[bot\\])?$/i.test(login)) return;",
  "    const slug = login.replace(/\\[bot\\]$/i, \"\");",
  "    const app = JSON.parse(execFileSync(\"gh\", [\"api\", \"--hostname\", host, \"apps/\" + slug], { encoding: \"utf8\" }));",
  "    return (app.slug === slug ? app.id : undefined);",
  "  }",
  "  let running = false;",
  "  let registering = [\"PENDING\", \"EXPECTED\"].includes(rollup?.state);",
  "  let unknown = !pending && opaque && pr.mergeStateStatus !== \"CLEAN\";",
  "  for (const check of checks) {",
  "    const status = check?.state ?? (check?.status === \"COMPLETED\" ? check.conclusion : check?.status);",
  "    const active = [\"PENDING\", \"EXPECTED\", \"QUEUED\", \"IN_PROGRESS\", \"WAITING\", \"REQUESTED\"].includes(status);",
  "    if (active) registering = true;",
  "    if (check?.isRequired === false) continue;",
  "    if (check?.isRequired !== true) refuse(\"required status unavailable\");",
  "    if ([\"FAILURE\", \"ERROR\", \"TIMED_OUT\", \"CANCELLED\", \"ACTION_REQUIRED\", \"STARTUP_FAILURE\", \"STALE\"].includes(status)) return (\"failed\");",
  "    if (active) running = true;",
  "    else if (![\"SUCCESS\", \"SKIPPED\", \"NEUTRAL\"].includes(status)) unknown = true;",
  "    required = required.filter(({ context, integrationId }) =>",
  "      context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));",
  "  }",
  "  if (running || (registering && (unknown || required.length || (pending && opaque)))) return (\"pending\");",
  "  if (pending && unknown && !required.length) return (\"pending\");",
  "  return (unknown || required.length ? \"unknown\" : \"passed\");",
  "}",
  "const enable = `mutation EnableAutoMerge($pr:ID!, $head:GitObjectID!, $method:PullRequestMergeMethod!) {",
  "  enablePullRequestAutoMerge(input:{pullRequestId:$pr, expectedHeadOid: $head, mergeMethod:$method}) { pullRequest { id } }",
  "}`;",
  "let first = true;",
  "let accepted = false;",
  "let empty = 0;",
  "let uncertain = 0;",
  "let unreadable = 0;",
  "for (;;) {",
  "  let observation, required;",
  "  try {",
  "    observation = observe();",
  "    const { repo, pr, method, pending } = observation;",
  "    if (accepted && !pending) refuse(\"merge acceptance lost\");",
  "    accepted = pending;",
  "    if (first) {",
  "      first = false;",
  "      if (method && !pending && !pr.isDraft && repo.autoMergeAllowed === true && pr.mergeStateStatus !== \"DIRTY\") {",
  "        unreadable = 0;",
  "        spawnSync(\"gh\", [...api, \"-f\", \"pr=\" + pr.id, \"-f\", \"head=\" + head, \"-f\", \"method=\" + method,",
  "          \"-f\", \"query=\" + enable], { stdio: [\"ignore\", \"ignore\", \"inherit\"] });",
  "        continue;",
  "      }",
  "    }",
  "    required = requiredState(observation);",
  "    unreadable = 0;",
  "  } catch {",
  "    if (++unreadable === 6) refuse(\"GitHub evidence unavailable\");",
  "    execFileSync(\"sleep\", [\"5\"]);",
  "    continue;",
  "  }",
  "  const { pending, rollup, opaque } = observation;",
  "  if (required === \"failed\") refuse(\"required check failed\");",
  "  const absent = rollup === null || (rollup.state === \"SUCCESS\" && rollup.contexts.totalCount === 0);",
  "  if (!pending && !absent && ![\"SUCCESS\", \"PENDING\", \"EXPECTED\"].includes(rollup.state)) refuse(\"checks failed\");",
  "  if (pending && required === \"passed\" && !(opaque && absent)) process.exit(0);",
  "  if (!pending && !absent && rollup.state === \"SUCCESS\" && required === \"passed\") process.exit(0);",
  "  empty = absent && (!pending || required === \"passed\") ? empty + 1 : 0;",
  "  if (empty === 6) process.exit(required === \"passed\" ? 0 : 1);",
  "  uncertain = (pending || (!absent && rollup.state === \"SUCCESS\")) && required === \"unknown\" ? uncertain + 1 : 0;",
  "  if (uncertain === 6) refuse(\"required checks not established\");",
  "  execFileSync(\"sleep\", [\"10\"]);",
  "}",
  "' -- \"$number\" \"$url\" \"$repository\" \"$base\" \"$branch\" \"$head\" \"$policy\"",
].join('\n');

const PR_2_RESULT = {
  checksPassed: "The command exited with status zero.",
  checksFailed: "The command exited with a nonzero status.",
} as const;

const PR_40_PROMPT = [
  "Diagnose the check wait on the pinned pull request and published head. Preserve HEAD, the index, and the working tree.",
  "First check GitHub for an exact intervening merge of this delivery. If merged, report it immediately for independent confirmation without starting a repair. Otherwise check standing requests, queue entries and withdrawal history for this head. Report incompatible or lost acceptance, or acceptance still unverifiable after six consecutive failed reads in the wait, as blocked. Never repair a nonrequired failure alone while compatible acceptance stands.",
  "Inspect GitHub's current check results and logs for that exact commit. Confirm the open pull request number, URL, base and head repositories and branches, and the matching attached local branch and HEAD. Consult the opening verification report and prior repairs.",
  "Report the failing check, its repository cause, and a concrete new remedy when the evidence supports a repair on this checkout. Choose the simplest remedy that reliably fixes the cause within the original request. Compare the remedy with earlier attempts and explain what new evidence warrants trying it.",
  "Report pending same-head checks or a cleared transient cause only with evidence that another wait can progress. Otherwise report the blocker, including mismatched pins, unavailable evidence, an external requirement, or an exhausted remedy. Name the check when known.",
  "",
  "> Original request: <caller-input>",
  "> Opening verification report: <opening-report>",
  "> Original evaluated revision: <original-evaluated-revision>",
  "> Pull request: <pull-request-url>",
  "> Pull request number: <pull-request>",
  "> Repository: <pull-request-repository>",
  "> Base branch: <pull-request-base>",
  "> Delivery branch: <delivery-branch>",
  "> Published head: <published-head>",
  "> Prior repairs: <repair-history>",
].join('\n');

const PR_40_RESULT = {
  reportedMerged: "Coder reports an exact intervening merge of this delivery. Output shall include `coderOutput: <verbatim final text>`.",
  actionable: "Coder reports the failing check, its repository cause and a concrete new remedy for a repair on the matching open delivery. Output shall include `coderOutput: <verbatim final text>`.",
  waitAgain: "Coder reports pending checks or a cleared transient cause, so that another wait can progress. Output shall include `coderOutput: <verbatim final text>`.",
  blocked: "Coder reports a blocker to delivery. Output shall include `coderOutput: <verbatim final text>`.",
  needsBossReply: NEEDS_BOSS_REPLY,
} as const;

const PR_3_TEMPLATE = [
  "> Original request: <caller-input>",
  "> Opening verification report: <opening-report>",
  "> Original evaluated revision: <original-evaluated-revision>",
  "> Pull request: <pull-request-url>",
  "> Pull request number: <pull-request>",
  "> Repository: <pull-request-repository>",
  "> Base branch: <pull-request-base>",
  "> Delivery branch: <delivery-branch>",
  "> Published head: <published-head>",
  "> Prior repairs: <repair-history>",
  "> Diagnosis: <diagnosis>",
  "> Coding request: Reconfirm the pinned pull request, attached delivery branch and published HEAD before changing files, including after suspension. Fix only the diagnosed repository cause, in the simplest reliable way within the original request. Preserve the original IR reference and Verification obligations. Require clean independent review of the full proposed delivery from the merge base with the pinned target branch through the final repaired revision. Run all original and repair verification checks at that revision, including checks whose inputs changed during review. Return the canonical clean CODE result for that revision.",
] as const;

const PR_4_COMMAND = [
  "number='<pull-request>'",
  "url='<pull-request-url>'",
  "repository='<pull-request-repository>'",
  "base='<pull-request-base>'",
  "branch='<delivery-branch>'",
  "prior='<published-head>'",
  "candidate='<reviewed-fix-head>'",
  "node -e '",
  "const { execFileSync, spawnSync } = require(\"node:child_process\");",
  "const [number, url, repository, base, branch, prior, candidate] = process.argv.slice(1);",
  "const [host, owner, name] = repository.split(\"/\");",
  "const repoUrl = \"https://\" + repository;",
  "const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;",
  "function refuse(message) {",
  "  console.error(\"PR fix publication: \" + message);",
  "  process.exit(1);",
  "}",
  "if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||",
  "    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||",
  "    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch ||",
  "    !oid.test(prior) || !oid.test(candidate) || prior.length !== candidate.length || prior === candidate) {",
  "  refuse(\"invalid delivery pins or reviewed revision\");",
  "}",
  "const gitOptions = { encoding: \"utf8\", env: { ...process.env, GIT_TERMINAL_PROMPT: \"0\", GIT_NO_REPLACE_OBJECTS: \"1\", GIT_GRAFT_FILE: \"/dev/null\" } };",
  "const git = args => execFileSync(\"git\", args, gitOptions);",
  "const ref = \"refs/heads/\" + branch;",
  "for (const branchRef of [\"refs/heads/\" + base, ref]) git([\"check-ref-format\", branchRef]);",
  "for (const commit of [prior, candidate]) {",
  "  if (git([\"rev-parse\", \"--verify\", commit + \"^{commit}\"]) !== commit + \"\\n\") refuse(\"revision is not an exact commit\");",
  "}",
  "git([\"merge-base\", \"--is-ancestor\", prior, candidate]);",
  "",
  "const query = `query($owner:String!, $name:String!, $number:Int!) {",
  "  repository(owner:$owner, name:$name) {",
  "    url",
  "    pullRequest(number:$number) {",
  "      number url state baseRefName headRefName headRefOid headRepository { url }",
  "    }",
  "  }",
  "}`;",
  "function pullRequestHead() {",
  "  const args = [\"api\", \"graphql\", \"--hostname\", host, \"-f\", \"owner=\" + owner, \"-f\", \"name=\" + name,",
  "    \"-F\", \"number=\" + number, \"-f\", \"query=\" + query];",
  "  const response = JSON.parse(execFileSync(\"gh\", args, { encoding: \"utf8\" }));",
  "  const repo = response.data?.repository;",
  "  const pr = repo?.pullRequest;",
  "  if (response.errors?.length || repo?.url !== repoUrl || pr?.number !== Number(number) || pr.url !== url ||",
  "      pr.baseRefName !== base || pr.headRepository?.url !== repoUrl || pr.headRefName !== branch ||",
  "      (pr.headRefOid !== prior && pr.headRefOid !== candidate)) refuse(\"the pull request no longer matches the delivery pins\");",
  "  if (pr.state === \"MERGED\" && pr.headRefOid === candidate) process.exit(0);",
  "  if (pr.state !== \"OPEN\") refuse(\"the pull request is not open at a repairable head\");",
  "  return (pr.headRefOid);",
  "}",
  "const initialHead = pullRequestHead();",
  "",
  "function config(args) {",
  "  const result = spawnSync(\"git\", [\"config\", \"--null\", ...args], gitOptions);",
  "  if (result.status === 1 && result.stdout === \"\" && result.stderr === \"\") return [];",
  "  if (result.status !== 0 || !result.stdout.endsWith(\"\\0\")) refuse(\"could not read Git configuration\");",
  "  return (result.stdout.slice(0, -1).split(\"\\0\"));",
  "}",
  "function pushUrls(args, remote) {",
  "  const prefix = remote + \"\\t\";",
  "  const suffix = \" (push)\";",
  "  return git([...args, \"remote\", \"-v\"]).split(\"\\n\")",
  "    .filter(line => line.startsWith(prefix) && line.endsWith(suffix))",
  "    .map(line => line.slice(prefix.length, -suffix.length));",
  "}",
  "const upstreams = config([\"--get-all\", \"branch.\" + branch + \".remote\"]);",
  "if (upstreams.length > 1 || upstreams[0] === \"\") refuse(\"ambiguous delivery branch remote\");",
  "const upstream = upstreams[0];",
  "const remote = \"playbook-fix-\" + process.pid;",
  "if (config([\"--get-regexp\", \"^remote\\\\.\" + remote + \"\\\\.\"]).length) refuse(\"temporary remote name is already configured\");",
  "const fallback = [\"-c\", \"remote.\" + remote + \".url=\" + repoUrl + \".git\"];",
  "const named = git([\"remote\"]).trimEnd().split(\"\\n\");",
  "const targets = upstream && !named.includes(upstream) ? [upstream] :",
  "  upstream ? pushUrls([], upstream) : pushUrls(fallback, remote);",
  "const sshPath = host + \"/\" + owner + \"/\" + name;",
  "const scpPath = \"git@\" + host + \":\" + owner + \"/\" + name;",
  "const target = targets[0];",
  "if (targets.length !== 1 ||",
  "    ![repoUrl, \"ssh://git@\" + sshPath, scpPath].some(path => target.toLowerCase() === path.toLowerCase() || target.toLowerCase() === path.toLowerCase() + \".git\")) {",
  "  refuse(\"Git push does not resolve to exactly one URL for the pinned repository\");",
  "}",
  "",
  "const transport = [\"-c\", \"remote.\" + remote + \".url=\" + target, \"-c\", \"remote.\" + remote + \".pushurl=\" + target];",
  "if (target.startsWith(\"https://\")) transport.push(\"-c\", \"http.\" + target + \".followRedirects=false\");",
  "const effective = pushUrls(transport, remote);",
  "if (effective.length !== 1 || effective[0] !== target ||",
  "    git([...transport, \"ls-remote\", \"--get-url\", \"--\", remote]) !== target + \"\\n\") {",
  "  refuse(\"Git rewrites the confirmed repository URL\");",
  "}",
  "function remoteHead() {",
  "  const result = spawnSync(\"git\", [...transport, \"ls-remote\", \"--exit-code\", \"--refs\", \"--\", remote, ref], gitOptions);",
  "  if (result.status !== 0) {",
  "    pullRequestHead();",
  "    refuse(\"the remote ref is unavailable\");",
  "  }",
  "  const row = result.stdout;",
  "  if (row === prior + \"\\t\" + ref + \"\\n\") return (prior);",
  "  if (row === candidate + \"\\t\" + ref + \"\\n\") return (candidate);",
  "  refuse(\"the remote head ref is ambiguous or has moved\");",
  "}",
  "const initialRemoteHead = remoteHead();",
  "if (initialHead === candidate) {",
  "  if (initialRemoteHead !== candidate) refuse(\"the pull request and remote head ref disagree\");",
  "  process.exit(0);",
  "}",
  "if (initialRemoteHead === prior) {",
  "  if (git([\"symbolic-ref\", \"--quiet\", \"HEAD\"]) !== ref + \"\\n\" ||",
  "      git([\"rev-parse\", \"--verify\", \"HEAD\"]) !== candidate + \"\\n\") refuse(\"checkout does not match the reviewed branch and revision\");",
  "  const args = [...transport, \"-c\", \"push.pushOption=\", \"push\", \"--porcelain\", \"--no-follow-tags\",",
  "    \"--recurse-submodules=no\", \"--\", remote, candidate + \":\" + ref];",
  "  const pushed = spawnSync(\"git\", args, { ...gitOptions, stdio: [\"ignore\", \"pipe\", \"inherit\"] });",
  "  if (pushed.stdout) process.stdout.write(pushed.stdout);",
  "  if (pushed.status !== 0) {",
  "    pullRequestHead();",
  "    const observed = remoteHead();",
  "    if (/^!\\t[^\\t]+\\t\\[(?:remote )?rejected\\]/m.test(pushed.stdout ?? \"\") || observed !== candidate) {",
  "      refuse(\"Git push was refused or its result could not be established\");",
  "    }",
  "  }",
  "}",
  "for (let poll = 0; poll < 12; poll++) {",
  "  if (poll) execFileSync(\"sleep\", [\"5\"]);",
  "  const head = pullRequestHead();",
  "  const remote = remoteHead();",
  "  if (remote !== candidate) refuse(\"the remote no longer shows the reviewed revision\");",
  "  if (head === candidate) process.exit(0);",
  "}",
  "refuse(\"GitHub did not confirm the reviewed revision\");",
  "' -- \"$number\" \"$url\" \"$repository\" \"$base\" \"$branch\" \"$prior\" \"$candidate\"",
].join('\n');

const PR_4_RESULT = {
  fixPublished: "The command exited with status zero.",
  fixNotPublished: "The command exited with a nonzero status.",
} as const;

const PR_6_COMMAND = [
  "number='<pull-request>'",
  "url='<pull-request-url>'",
  "repository='<pull-request-repository>'",
  "base='<pull-request-base>'",
  "branch='<delivery-branch>'",
  "head='<published-head>'",
  "action='<merge-action>'",
  "node -e '",
  "const { execFileSync, spawnSync } = require(\"node:child_process\");",
  "const [number, url, repository, base, branch, head, policy] = process.argv.slice(1);",
  "const [host, owner, name] = repository.split(\"/\");",
  "const repoUrl = \"https://\" + repository;",
  "const methods = [\"MERGE\", \"SQUASH\", \"REBASE\"];",
  "function refuse(reason) {",
  "  console.error(\"PR: \" + reason);",
  "  process.exit(1);",
  "}",
  "if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||",
  "    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||",
  "    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch ||",
  "    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||",
  "    ![\"repository\", \"merge\", \"squash\", \"rebase\", \"confirm-only\"].includes(policy)) refuse(\"invalid delivery pins\");",
  "for (const ref of [base, branch]) execFileSync(\"git\", [\"check-ref-format\", \"refs/heads/\" + ref]);",
  "const api = [\"api\", \"graphql\", \"--hostname\", host];",
  "const query = policy === \"confirm-only\" ? `query ObserveMerge($owner:String!, $name:String!, $number:Int!) {",
  "  repository(owner:$owner, name:$name) {",
  "    url pullRequest(number:$number) { number url state baseRefName headRefName headRefOid headRepository { url } }",
  "  }",
  "}` : `query ObserveMerge($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {",
  "  repository(owner:$owner, name:$name) {",
  "    url autoMergeAllowed defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed",
  "    pullRequest(number:$number) {",
  "      id number url state baseRefName headRefName headRefOid headRepository { url }",
  "      isDraft mergeStateStatus reviewDecision isMergeQueueEnabled",
  "      mergeQueue { configuration { mergeMethod } }",
  "      mergeQueueEntry { state pullRequest { id headRefOid } }",
  "      autoMergeRequest { mergeMethod }",
  "      timelineItems(last:1, itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) {",
  "        nodes { __typename ... on RemovedFromMergeQueueEvent { beforeCommit { oid } } }",
  "      }",
  "      commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {",
  "        totalCount pageInfo { hasNextPage endCursor } nodes {",
  "          ... on CheckRun { name status conclusion isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }",
  "          ... on StatusContext { context state creator { __typename login } isRequired(pullRequestNumber:$number) }",
  "        }",
  "      } } } } }",
  "      baseRef {",
  "        refUpdateRule { requiresLinearHistory requiredStatusCheckContexts }",
  "        rules(first:100, after:$rulesAfter) {",
  "          pageInfo { hasNextPage endCursor }",
  "          nodes { type parameters {",
  "            ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }",
  "            ... on PullRequestParameters { allowedMergeMethods }",
  "            ... on MergeQueueParameters { mergeMethod }",
  "          } }",
  "        }",
  "      }",
  "    }",
  "  }",
  "}`;",
  "function read(field, cursor) {",
  "  const args = [...api, \"-f\", \"owner=\" + owner, \"-f\", \"name=\" + name, \"-F\", \"number=\" + number, \"-f\", \"query=\" + query];",
  "  if (field) args.push(\"-f\", field + \"=\" + cursor);",
  "  const reply = spawnSync(\"gh\", args, { encoding: \"utf8\" });",
  "  let result;",
  "  try { result = JSON.parse(reply.stdout); } catch { throw Error(\"GitHub read failed\"); }",
  "  const repo = result.data?.repository;",
  "  const pr = repo?.pullRequest;",
  "  const exact = repo?.url === repoUrl && pr?.number === Number(number) && pr.url === url &&",
  "    pr.baseRefName === base && pr.headRepository?.url === repoUrl && pr.headRefName === branch && pr.headRefOid === head;",
  "  if (exact && pr.state === \"MERGED\") process.exit(0);",
  "  if (reply.status !== 0 || result.errors?.length) throw Error(\"GitHub read failed\");",
  "  if (!exact || pr.state !== \"OPEN\" || policy === \"confirm-only\" ||",
  "      repo.defaultBranchRef?.name !== base) refuse(\"no exact open delivery eligible for submission\");",
  "  return { repo, pr };",
  "}",
  "function observe() {",
  "  const { repo, pr } = read();",
  "  const flags = [repo.mergeCommitAllowed, repo.squashMergeAllowed, repo.rebaseMergeAllowed];",
  "  if (!pr.id || !flags.every(flag => typeof flag === \"boolean\") ||",
  "      typeof pr.isMergeQueueEnabled !== \"boolean\" || typeof pr.isDraft !== \"boolean\" ||",
  "      !pr.mergeStateStatus || !pr.baseRef || !Object.hasOwn(pr.baseRef, \"refUpdateRule\")) refuse(\"base policy unavailable\");",
  "  const commit = pr.commits?.nodes?.[0]?.commit;",
  "  if (commit?.oid !== head || !Object.hasOwn(commit, \"statusCheckRollup\")) refuse(\"checks for wrong or unknown revision\");",
  "  const rollup = commit.statusCheckRollup;",
  "  function collect(field, connection, select) {",
  "    const seen = new Set();",
  "    const items = [];",
  "    for (;;) {",
  "      if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== \"boolean\") refuse(\"incomplete GitHub page\");",
  "      items.push(...connection.nodes);",
  "      if (!connection.pageInfo.hasNextPage) return (items);",
  "      const cursor = connection.pageInfo.endCursor;",
  "      if (!cursor || seen.has(cursor)) refuse(\"incomplete pagination\");",
  "      seen.add(cursor);",
  "      const next = read(field, cursor);",
  "      const other = next.pr.commits?.nodes?.[0]?.commit;",
  "      if (next.pr.id !== pr.id || other?.oid !== head || other.statusCheckRollup?.state !== rollup?.state ||",
  "          other.statusCheckRollup?.contexts.totalCount !== rollup?.contexts.totalCount ||",
  "          JSON.stringify(next.pr.autoMergeRequest) !== JSON.stringify(pr.autoMergeRequest) ||",
  "          JSON.stringify(next.pr.mergeQueueEntry) !== JSON.stringify(pr.mergeQueueEntry)) refuse(\"inconsistent observation\");",
  "      connection = select(next.pr);",
  "    }",
  "  }",
  "  let allowed = methods.filter((method, i) => flags[i] && (policy === \"repository\" || policy.toUpperCase() === method));",
  "  const protection = pr.baseRef.refUpdateRule;",
  "  if (protection !== null && (typeof protection.requiresLinearHistory !== \"boolean\" ||",
  "      !Array.isArray(protection.requiredStatusCheckContexts))) refuse(\"branch protection unavailable\");",
  "  const required = (protection?.requiredStatusCheckContexts ?? []).map(context => ({ context }));",
  "  let linear = protection?.requiresLinearHistory;",
  "  let opaque = false;",
  "  for (const rule of collect(\"rulesAfter\", pr.baseRef.rules, p => p.baseRef.rules)) {",
  "    if (!rule?.type) refuse(\"missing base rule\");",
  "    if (rule.type === \"REQUIRED_LINEAR_HISTORY\") linear = true;",
  "    if (rule.type === \"PULL_REQUEST\") {",
  "      const permitted = rule.parameters?.allowedMergeMethods;",
  "      if (!Array.isArray(permitted)) refuse(\"missing merge methods\");",
  "      allowed = allowed.filter(method => permitted.includes(method));",
  "    }",
  "    if (rule.type === \"MERGE_QUEUE\") {",
  "      if (!pr.isMergeQueueEnabled) refuse(\"required queue unavailable\");",
  "      allowed = allowed.filter(method => method === rule.parameters?.mergeMethod);",
  "    }",
  "    if (rule.type === \"REQUIRED_STATUS_CHECKS\") required.push(...rule.parameters.requiredStatusChecks);",
  "    if ([\"WORKFLOWS\", \"REQUIRED_WORKFLOW_STATUS_CHECKS\", \"CODE_SCANNING\"].includes(rule.type)) opaque = true;",
  "  }",
  "  if (linear) allowed = allowed.filter(method => method !== \"MERGE\");",
  "  if (pr.isMergeQueueEnabled) allowed = allowed.filter(method => method === pr.mergeQueue?.configuration?.mergeMethod);",
  "  if (!allowed.length) refuse(\"merge policy incompatible with current base\");",
  "  const entry = pr.mergeQueueEntry;",
  "  const auto = pr.autoMergeRequest;",
  "  if (entry !== null && (!pr.isMergeQueueEnabled || entry?.pullRequest?.id !== pr.id || entry.pullRequest.headRefOid !== head ||",
  "      ![\"QUEUED\", \"AWAITING_CHECKS\", \"MERGEABLE\", \"LOCKED\"].includes(entry.state))) refuse(\"incompatible queue entry\");",
  "  if (auto !== null && (!auto || (!pr.isMergeQueueEnabled && !allowed.includes(auto.mergeMethod)))) refuse(\"incompatible auto-merge request\");",
  "  const pending = entry !== null || auto !== null;",
  "  const events = pr.timelineItems?.nodes;",
  "  if (!Array.isArray(events) || events.length > 1 || events.some(event => !event?.__typename)) refuse(\"acceptance history unavailable\");",
  "  const latest = events[0];",
  "  if (!pending && ([\"AutoMergeDisabledEvent\", \"AutoMergeEnabledEvent\", \"AddedToMergeQueueEvent\"].includes(latest?.__typename) ||",
  "      (latest?.__typename === \"RemovedFromMergeQueueEvent\" && (!latest.beforeCommit?.oid || latest.beforeCommit.oid === head)))) {",
  "    refuse(\"GitHub reports loss of merge acceptance\");",
  "  }",
  "  return { repo, pr, method: allowed[0], pending, rollup, required, opaque, collect };",
  "}",
  "function requiredState({ rollup, required, opaque, collect, pr }) {",
  "  const checks = rollup === null ? [] : collect(\"checksAfter\", rollup.contexts, p => p.commits.nodes[0].commit.statusCheckRollup.contexts);",
  "  if (rollup && checks.length !== rollup.contexts.totalCount) refuse(\"incomplete check results\");",
  "  function appId(check) {",
  "    if (check.checkSuite) return (check.checkSuite.app?.databaseId);",
  "    const login = check.creator?.login;",
  "    if (check.creator?.__typename !== \"Bot\" || typeof login !== \"string\" || !/^[a-z0-9-]+(?:\\[bot\\])?$/i.test(login)) return;",
  "    const slug = login.replace(/\\[bot\\]$/i, \"\");",
  "    const app = JSON.parse(execFileSync(\"gh\", [\"api\", \"--hostname\", host, \"apps/\" + slug], { encoding: \"utf8\" }));",
  "    return (app.slug === slug ? app.id : undefined);",
  "  }",
  "  let running = false;",
  "  let unknown = opaque && pr.mergeStateStatus !== \"CLEAN\";",
  "  for (const check of checks) {",
  "    if (check?.isRequired === false) continue;",
  "    if (check?.isRequired !== true) refuse(\"required status unavailable\");",
  "    const status = check.state ?? (check.status === \"COMPLETED\" ? check.conclusion : check.status);",
  "    if ([\"FAILURE\", \"ERROR\", \"TIMED_OUT\", \"CANCELLED\", \"ACTION_REQUIRED\", \"STARTUP_FAILURE\", \"STALE\"].includes(status)) return (\"failed\");",
  "    if ([\"PENDING\", \"EXPECTED\", \"QUEUED\", \"IN_PROGRESS\", \"WAITING\", \"REQUESTED\"].includes(status)) running = true;",
  "    else if (![\"SUCCESS\", \"SKIPPED\", \"NEUTRAL\"].includes(status)) unknown = true;",
  "    required = required.filter(({ context, integrationId }) =>",
  "      context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));",
  "  }",
  "  if (running) return (\"pending\");",
  "  return (unknown || required.length ? \"unknown\" : \"passed\");",
  "}",
  "const enqueue = `mutation EnqueueChecked($pr:ID!, $head:GitObjectID!) {",
  "  enqueuePullRequest(input:{pullRequestId:$pr, expectedHeadOid: $head}) { mergeQueueEntry { id } }",
  "}`;",
  "const merge = `mutation MergeChecked($pr:ID!, $head:GitObjectID!, $method:PullRequestMergeMethod!) {",
  "  mergePullRequest(input:{pullRequestId:$pr, expectedHeadOid: $head, mergeMethod:$method}) { pullRequest { id } }",
  "}`;",
  "let submitted = false;",
  "let accepted = false;",
  "let unknown = 0;",
  "let unreadable = 0;",
  "for (;;) {",
  "  let observation;",
  "  try {",
  "    observation = observe();",
  "    if (requiredState(observation) === \"failed\") refuse(\"required check failed\");",
  "    unreadable = 0;",
  "  } catch {",
  "    if (++unreadable === 6) refuse(\"GitHub evidence unavailable\");",
  "    execFileSync(\"sleep\", [\"5\"]);",
  "    continue;",
  "  }",
  "  const { pr, method, pending } = observation;",
  "  if (pr.isDraft || pr.mergeStateStatus === \"DIRTY\") refuse(\"draft or conflict\");",
  "  if (pending) {",
  "    accepted = true;",
  "    execFileSync(\"sleep\", [\"5\"]);",
  "    continue;",
  "  }",
  "  if (accepted || submitted) refuse(\"merge acceptance lost or submission unconfirmed\");",
  "  if (pr.mergeStateStatus === \"UNKNOWN\" && ++unknown < 6) {",
  "    execFileSync(\"sleep\", [\"5\"]);",
  "    continue;",
  "  }",
  "  const eligible = [\"CLEAN\", \"HAS_HOOKS\"].includes(pr.mergeStateStatus) ||",
  "    (pr.isMergeQueueEnabled && [\"BLOCKED\", \"BEHIND\"].includes(pr.mergeStateStatus));",
  "  if (!eligible || ![null, \"APPROVED\"].includes(pr.reviewDecision)) refuse(\"merge requirements are outstanding\");",
  "  const args = [...api, \"-f\", \"pr=\" + pr.id, \"-f\", \"head=\" + head, \"-f\", \"query=\" + (pr.isMergeQueueEnabled ? enqueue : merge)];",
  "  if (!pr.isMergeQueueEnabled) args.push(\"-f\", \"method=\" + method);",
  "  submitted = true;",
  "  spawnSync(\"gh\", args, { stdio: [\"ignore\", \"ignore\", \"inherit\"] });",
  "}",
  "' -- \"$number\" \"$url\" \"$repository\" \"$base\" \"$branch\" \"$head\" \"$action\"",
].join('\n');

const PR_6_RESULT = {
  merged: "The command exited with status zero.",
  mergeRefused: "The command exited with a nonzero status.",
} as const;

const PR_7_COMMAND = [
  "number='<pull-request>'",
  "url='<pull-request-url>'",
  "repository='<pull-request-repository>'",
  "base='<pull-request-base>'",
  "branch='<delivery-branch>'",
  "head='<published-head>'",
  "node -e '",
  "const { execFileSync, spawnSync } = require(\"node:child_process\");",
  "const { randomUUID } = require(\"node:crypto\");",
  "const { existsSync } = require(\"node:fs\");",
  "const [number, url, repository, base, branch, head] = process.argv.slice(1);",
  "const [host, owner, name] = repository.split(\"/\");",
  "const repoUrl = \"https://\" + repository;",
  "const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;",
  "const baseRef = \"refs/heads/\" + base;",
  "const branchRef = \"refs/heads/\" + branch;",
  "const remote = \"playbook-local-update-\" + randomUUID();",
  "const gitOptions = { encoding: \"utf8\", maxBuffer: 32 * 1024 * 1024,",
  "  env: { ...process.env, GIT_OPTIONAL_LOCKS: \"0\", GIT_NO_REPLACE_OBJECTS: \"1\", GIT_GRAFT_FILE: \"/dev/null\" } };",
  "const gitArgs = args => [\"-c\", \"core.hooksPath=/dev/null\", ...args];",
  "const git = (args, input) => execFileSync(\"git\", gitArgs(args), { ...gitOptions, input });",
  "const gitResult = args => spawnSync(\"git\", gitArgs(args), gitOptions);",
  "const fail = message => { throw new Error(message); };",
  "const ancestor = (older, newer) => gitResult([\"merge-base\", \"--is-ancestor\", older, newer]).status === 0;",
  "function github(query, ...fields) {",
  "  const out = execFileSync(\"gh\", [\"api\", \"graphql\", \"--hostname\", host, \"-f\", \"owner=\" + owner,",
  "    \"-f\", \"name=\" + name, ...fields, \"-f\", \"query=\" + query], { encoding: \"utf8\" });",
  "  const response = JSON.parse(out);",
  "  const repo = response.data?.repository;",
  "  if (response.errors?.length || repo?.url !== repoUrl) fail(\"GitHub repository could not be verified\");",
  "  return (repo);",
  "}",
  "function mergedCommit() {",
  "  const repo = github(`query($owner:String!, $name:String!, $number:Int!) {",
  "    repository(owner:$owner, name:$name) {",
  "      url defaultBranchRef { name }",
  "      pullRequest(number:$number) {",
  "        number url state baseRefName headRefName headRefOid headRepository { url } mergeCommit { oid }",
  "      }",
  "    }",
  "  }`, \"-F\", \"number=\" + number);",
  "  const pr = repo.pullRequest;",
  "  const merge = pr?.mergeCommit?.oid;",
  "  if (repo.defaultBranchRef?.name !== base || pr?.number !== Number(number) || pr.url !== url ||",
  "      pr.state !== \"MERGED\" || pr.baseRefName !== base || pr.headRefName !== branch ||",
  "      pr.headRepository?.url !== repoUrl || pr.headRefOid !== head || !oid.test(merge) || merge.length !== head.length) {",
  "    fail(\"GitHub did not confirm the same merged delivery and current default branch\");",
  "  }",
  "  return (merge);",
  "}",
  "function config(key) {",
  "  const result = gitResult([\"config\", \"--null\", \"--get-all\", key]);",
  "  if (result.status === 1 && result.stdout === \"\" && result.stderr === \"\") return (undefined);",
  "  if (result.status !== 0 || !/^[^\\0]+\\0$/.test(result.stdout)) fail(\"ambiguous Git configuration for \" + key);",
  "  return (result.stdout.slice(0, -1));",
  "}",
  "function transportForDefault() {",
  "  const tracking = config(\"branch.\" + base + \".remote\") ?? config(\"branch.\" + branch + \".remote\");",
  "  const named = git([\"remote\"]).trimEnd().split(\"\\n\");",
  "  const target = tracking && !named.includes(tracking) ? tracking : tracking ? git([\"remote\", \"get-url\", \"--all\", \"--\", tracking]).slice(0, -1)",
  "    : repoUrl + \".git\";",
  "  const paths = [repoUrl, \"ssh://git@\" + repository, \"git@\" + host + \":\" + owner + \"/\" + name];",
  "  if (!paths.some(path => target.toLowerCase() === path.toLowerCase() || target.toLowerCase() === path.toLowerCase() + \".git\")) fail(\"Git fetch does not resolve to the pinned repository\");",
  "  const transport = [\"-c\", \"remote.\" + remote + \".url=\" + target];",
  "  if (target.startsWith(\"https://\")) transport.push(\"-c\", \"http.\" + target + \".followRedirects=false\");",
  "  if (git([...transport, \"ls-remote\", \"--get-url\", \"--\", remote]) !== target + \"\\n\") {",
  "    fail(\"Git rewrites the confirmed repository URL\");",
  "  }",
  "  return (transport);",
  "}",
  "function directCommit(ref, allowMissing = false) {",
  "  if (gitResult([\"symbolic-ref\", \"--quiet\", ref]).status !== 1) fail(\"expected a direct branch ref\");",
  "  if (allowMissing && gitResult([\"show-ref\", \"--verify\", \"--quiet\", \"--\", ref]).status === 1) return (undefined);",
  "  const commit = git([\"show-ref\", \"--verify\", \"--hash\", \"--\", ref]).trim();",
  "  if (!oid.test(commit) || git([\"rev-parse\", \"--verify\", commit + \"^{commit}\"]) !== commit + \"\\n\") {",
  "    fail(\"could not verify a branch commit\");",
  "  }",
  "  return (commit);",
  "}",
  "const worktrees = () => git([\"worktree\", \"list\", \"--porcelain\", \"-z\"]).split(\"\\0\");",
  "function operationInProgress() {",
  "  return [\"MERGE_HEAD\", \"CHERRY_PICK_HEAD\", \"REVERT_HEAD\", \"rebase-apply\", \"rebase-merge\", \"sequencer\", \"BISECT_START\"]",
  "    .some(marker => existsSync(git([\"rev-parse\", \"--path-format=absolute\", \"--git-path\", marker]).slice(0, -1)));",
  "}",
  "function pathAndParents(path) {",
  "  const parts = path.replace(/\\/$/, \"\").normalize(\"NFC\").toLowerCase().split(\"/\");",
  "  return (parts.map((_, index) => parts.slice(0, index + 1).join(\"/\")));",
  "}",
  "function checkWork(from, localBase, target) {",
  "  const status = git([\"status\", \"--porcelain=v1\", \"-z\", \"--no-renames\", \"--untracked-files=all\", \"--ignored=matching\",",
  "    \"--ignore-submodules=none\"]).split(\"\\0\").filter(Boolean);",
  "  const hidden = git([\"ls-files\", \"-v\", \"-z\"]).split(\"\\0\").filter(line => /^[a-zS] /.test(line));",
  "  const protectedPaths = [...status.map(row => pathAndParents(row.slice(3))),",
  "    ...hidden.map(row => pathAndParents(row.slice(2)))];",
  "  const protectedExact = new Set(protectedPaths.map(paths => paths.at(-1)));",
  "  const protectedPrefixes = new Set(protectedPaths.flat());",
  "  for (const [before, after] of [[from, localBase], [localBase, target]]) {",
  "    if (before === after) continue;",
  "    const changed = git([\"diff-tree\", \"-r\", \"--name-only\", \"--no-renames\", \"--no-relative\", \"-z\", before, after, \"--\"]);",
  "    for (const path of changed.split(\"\\0\").filter(Boolean)) {",
  "      const parents = pathAndParents(path);",
  "      if (protectedPrefixes.has(parents.at(-1)) || parents.some(parent => protectedExact.has(parent))) {",
  "        fail(\"a checkout or fast-forward would affect a path with local work\");",
  "      }",
  "    }",
  "  }",
  "}",
  "function update(target) {",
  "  const checkout = git([\"symbolic-ref\", \"--quiet\", \"HEAD\"]).trim();",
  "  if (checkout !== baseRef && checkout !== branchRef) fail(\"the active checkout is unrelated to the delivery\");",
  "  const baseUses = worktrees().filter(row => row === \"branch \" + baseRef).length;",
  "  if (baseUses !== Number(checkout === baseRef)) fail(\"the default branch is in use by another worktree\");",
  "  if (operationInProgress()) fail(\"a Git operation is already in progress\");",
  "  const from = directCommit(checkout);",
  "  const localBase = checkout === baseRef ? from : directCommit(baseRef, true);",
  "  const switchTip = localBase ?? target;",
  "  let finalTip = target;",
  "  if (localBase && !ancestor(localBase, target)) {",
  "    if (!ancestor(target, localBase)) fail(\"the local default branch cannot fast-forward to the fetched tip\");",
  "    finalTip = localBase;",
  "  }",
  "  checkWork(from, switchTip, finalTip);",
  "  if (checkout !== baseRef) {",
  "    const args = [\"switch\", \"--no-guess\", \"--no-overwrite-ignore\", \"--no-recurse-submodules\"];",
  "    if (localBase) git([...args, \"--\", base]);",
  "    else git([...args, \"--no-track\", \"--create\", base, \"--\", target]);",
  "  }",
  "  if (git([\"symbolic-ref\", \"--quiet\", \"HEAD\"]) !== baseRef + \"\\n\" || directCommit(baseRef) !== switchTip) {",
  "    fail(\"the default checkout changed during the update\");",
  "  }",
  "  if (finalTip !== switchTip) {",
  "    git([\"-c\", \"submodule.recurse=false\", \"-c\", \"branch.\" + base + \".mergeOptions=\",",
  "      \"merge\", \"--ff-only\", \"--no-overwrite-ignore\", \"--no-autostash\", \"--no-edit\", finalTip]);",
  "  }",
  "  if (git([\"symbolic-ref\", \"--quiet\", \"HEAD\"]) !== baseRef + \"\\n\" || directCommit(baseRef) !== finalTip) {",
  "    fail(\"the local default branch did not include the fetched tip\");",
  "  }",
  "}",
  "function cleanup(transport) {",
  "  if (directCommit(branchRef, true) !== head) return;",
  "  const localBase = directCommit(baseRef);",
  "  if (!ancestor(head, localBase)) return;",
  "  const reflog = git([\"reflog\", \"show\", \"--format=%H\", branchRef]).trim().split(\"\\n\").filter(Boolean);",
  "  if (reflog.some(commit => !oid.test(commit)) ||",
  "      git([\"rev-list\", \"--max-count=1\", head, ...new Set(reflog), \"--not\", localBase]) !== \"\") return;",
  "  const remoteHead = gitResult([...transport, \"ls-remote\", \"--exit-code\", \"--refs\", \"--\", remote, branchRef]);",
  "  if (!(remoteHead.status === 0 && remoteHead.stdout === head + \"\\t\" + branchRef + \"\\n\") &&",
  "      !(remoteHead.status === 2 && remoteHead.stdout === \"\" && remoteHead.stderr === \"\")) return;",
  "  const repo = github(`query($owner:String!, $name:String!, $branch:String!) {",
  "    repository(owner:$owner, name:$name) {",
  "      url pullRequests(states:OPEN, baseRefName:$branch, first:1) { totalCount }",
  "    }",
  "  }`, \"-f\", \"branch=\" + branch);",
  "  if (repo.pullRequests?.totalCount !== 0) return;",
  "  if (worktrees().some(row => row === \"branch \" + branchRef || row === \"detached\" || row.startsWith(\"prunable\"))) return;",
  "  git([\"update-ref\", \"--stdin\"], [",
  "    \"start\",",
  "    \"option no-deref\",",
  "    \"verify \" + baseRef + \" \" + localBase,",
  "    \"option no-deref\",",
  "    \"delete \" + branchRef + \" \" + head,",
  "    \"commit\",",
  "    \"\",",
  "  ].join(\"\\n\"));",
  "  // Only remove configuration for a branch that is still absent.",
  "  if (!directCommit(branchRef, true)) {",
  "    const removed = gitResult([\"config\", \"--local\", \"--remove-section\", \"branch.\" + branch]);",
  "    if (removed.status !== 0 && !removed.stderr.includes(\"no such section\")) fail(\"branch configuration cleanup failed\");",
  "  }",
  "}",
  "if (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||",
  "    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||",
  "    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch || !oid.test(head)) {",
  "  console.error(\"PR local update: invalid delivery pins\");",
  "  process.exit(1);",
  "}",
  "let updated = false;",
  "try {",
  "  for (const ref of [baseRef, branchRef]) git([\"check-ref-format\", ref]);",
  "  gitOptions.cwd = git([\"rev-parse\", \"--show-toplevel\"]).slice(0, -1);",
  "  const merge = mergedCommit();",
  "  const transport = transportForDefault();",
  "  const advertised = git([...transport, \"ls-remote\", \"--exit-code\", \"--refs\", \"--\", remote, baseRef]);",
  "  const fetched = advertised.split(\"\\t\")[0];",
  "  if (!oid.test(fetched) || fetched.length !== head.length || advertised !== fetched + \"\\t\" + baseRef + \"\\n\") {",
  "    fail(\"Git did not advertise one exact tip for the pinned default branch\");",
  "  }",
  "  git([...transport, \"fetch\", \"--no-tags\", \"--no-recurse-submodules\", \"--no-prune\", \"--no-prune-tags\",",
  "    \"--no-auto-maintenance\", \"--no-write-commit-graph\", \"--no-write-fetch-head\", \"--refmap=\", \"--\",",
  "    remote, fetched]);",
  "  if (git([\"rev-parse\", \"--verify\", fetched + \"^{commit}\"]) !== fetched + \"\\n\") fail(\"the fetched tip is not an exact commit\");",
  "  if (!ancestor(merge, fetched)) fail(\"the fetched default branch does not contain the verified merge\");",
  "  try {",
  "    update(fetched);",
  "    updated = true;",
  "  } finally {",
  "    try {",
  "      cleanup(transport);",
  "    } catch (error) {",
  "      console.error(\"PR branch cleanup: \" + error.message);",
  "    }",
  "  }",
  "} catch (error) {",
  "  console.error(\"PR local update: \" + error.message);",
  "}",
  "process.exit(updated ? 0 : 1);",
  "' -- \"$number\" \"$url\" \"$repository\" \"$base\" \"$branch\" \"$head\"",
].join('\n');

const PR_7_RESULT = {
  localDefaultUpdated: "The command exited with status zero.",
  localDefaultNotUpdated: "The command exited with a nonzero status.",
} as const;

const MERGE_POLICIES: readonly string[] = ['repository', 'merge', 'squash', 'rebase'];
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HEAD_READ_FAILURE = "Git can read no commit at HEAD in this folder, and this work needs one. Make a commit, or start in the folder of your repository, then retry.";
const MILESTONE_IDENTIFIERS = [
  'pullRequest',
  'pullRequestUrl',
  'pullRequestRepository',
  'pullRequestBase',
  'deliveryBranch',
  'publishedHead',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonblank(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function isMergePolicy(value: unknown): value is MergePolicy {
  return typeof value === 'string' && MERGE_POLICIES.includes(value);
}

function isJsonValue(value: unknown, path: readonly object[] = []): value is JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object') return false;
  if (path.includes(value)) return false;
  const next = [...path, value];
  const keys = Reflect.ownKeys(value);
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return false;
    if (keys.length !== value.length + 1) return false;
    const length = Object.getOwnPropertyDescriptor(value, 'length');
    if (!length || length.configurable || length.enumerable || length.value !== value.length) return false;
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return false;
      if (!isJsonValue(descriptor.value, next)) return false;
    }
    return true;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  for (const key of keys) {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return false;
    if (!isJsonValue(descriptor.value, next)) return false;
  }
  return true;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  if (!isJsonValue(value)) return false;
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function doneOutput(event: unknown): unknown {
  return isRecord(event) ? event.output : undefined;
}

function errorOf(event: unknown): unknown {
  return isRecord(event) ? event.error : undefined;
}

function normalizeControlError(error: unknown): JsonValue {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(typeof error.stack === 'string' ? { stack: error.stack } : {}),
    };
  }
  return { name: 'Error', message: typeof error === 'string' ? error : 'Unknown error' };
}

function malformedOutput(stateId: string): JsonValue {
  return { name: 'Error', message: `The ${stateId} step returned a result that this workflow cannot accept.` };
}

function normalizePullRequest(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 && value <= 2147483647 ? String(value) : undefined;
  }
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) return undefined;
  const digits = value.replace(/^0+/, '');
  if (digits === '' || digits.length > 10 || Number(digits) > 2147483647) return undefined;
  return digits;
}

function isRepository(value: unknown): value is string {
  if (typeof value !== 'string' || /\s/.test(value)) return false;
  const parts = value.split('/');
  return parts.length === 3 && parts.every((part) => part !== '');
}

interface AcceptedOpening {
  outcome: 'opened' | 'reportedMerged';
  coderOutput: string;
  pullRequest: string;
  pullRequestUrl: string;
  pullRequestRepository: string;
  pullRequestBase: string;
  deliveryBranch: string;
  mergePolicy?: MergePolicy;
}

const OPENING_FIELDS = [
  'guard',
  'coderOutput',
  'pullRequest',
  'pullRequestUrl',
  'pullRequestRepository',
  'pullRequestBase',
  'deliveryBranch',
] as const;

function acceptedOpening(event: unknown): AcceptedOpening | undefined {
  const output = doneOutput(event);
  if (!isRecord(output)) return undefined;
  const outcome = output.guard;
  if (outcome !== 'opened' && outcome !== 'reportedMerged') return undefined;
  const keys = outcome === 'opened' ? [...OPENING_FIELDS, 'mergePolicy'] : OPENING_FIELDS;
  if (!hasExactKeys(output, keys)) return undefined;
  const pullRequest = normalizePullRequest(output.pullRequest);
  const { coderOutput, pullRequestUrl, pullRequestRepository, pullRequestBase, deliveryBranch, mergePolicy } = output;
  if (
    pullRequest === undefined ||
    !isNonblank(coderOutput) ||
    !isNonblank(pullRequestUrl) ||
    !isRepository(pullRequestRepository) ||
    !isNonblank(pullRequestBase) ||
    !isNonblank(deliveryBranch)
  ) {
    return undefined;
  }
  const opening: AcceptedOpening = {
    outcome,
    coderOutput,
    pullRequest,
    pullRequestUrl,
    pullRequestRepository,
    pullRequestBase,
    deliveryBranch,
  };
  if (outcome === 'reportedMerged') return opening;
  return isMergePolicy(mergePolicy) ? { ...opening, mergePolicy } : undefined;
}

function openingPatch(event: unknown): Partial<PrContext> {
  const accepted = acceptedOpening(event);
  if (!accepted) return {};
  return {
    openingOutcome: accepted.outcome,
    pullRequest: accepted.pullRequest,
    pullRequestUrl: accepted.pullRequestUrl,
    pullRequestRepository: accepted.pullRequestRepository,
    pullRequestBase: accepted.pullRequestBase,
    deliveryBranch: accepted.deliveryBranch,
    mergePolicy: accepted.mergePolicy,
    openingReport: accepted.coderOutput,
    mergeAction: accepted.outcome === 'reportedMerged' ? 'confirm-only' : undefined,
    pendingBossQuestion: undefined,
    bossReply: undefined,
  };
}

function finalText(event: unknown, guard: string): string | undefined {
  const output = doneOutput(event);
  if (!isRecord(output) || output.guard !== guard || !hasExactKeys(output, ['guard', 'coderOutput'])) return undefined;
  return isNonblank(output.coderOutput) ? output.coderOutput : undefined;
}

function bossQuestion(event: unknown): string | undefined {
  const output = doneOutput(event);
  if (!isRecord(output) || !hasExactKeys(output, ['guard', 'question']) || output.guard !== 'needsBossReply') return undefined;
  return isNonblank(output.question) ? output.question : undefined;
}

function scriptExit(event: unknown, guard: string, zero: boolean): boolean {
  const output = doneOutput(event);
  if (!isRecord(output) || output.guard !== guard) return false;
  if ((guard === 'headRead' || guard === 'headNotRead') && typeof output.stdout !== 'string') return false;
  const status = output.exitStatus;
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 0) return false;
  return zero ? status === 0 : status !== 0;
}

function headRead(event: unknown): string | undefined {
  const output = doneOutput(event);
  if (!scriptExit(event, 'headRead', true) || !isRecord(output)) return undefined;
  return typeof output.stdout === 'string' ? output.stdout : undefined;
}

function headPatch(event: unknown): Partial<PrContext> {
  const head = headRead(event);
  return head === undefined ? {} : { publishedHead: head, originalEvaluatedRevision: head };
}

function hasPins(context: PrContext): boolean {
  return (
    isNonblank(context.pullRequest) && normalizePullRequest(context.pullRequest) === context.pullRequest &&
    isNonblank(context.pullRequestUrl) &&
    isRepository(context.pullRequestRepository) &&
    isNonblank(context.pullRequestBase) &&
    isNonblank(context.deliveryBranch)
  );
}

function hasPullRequest(context: PrContext): boolean {
  return isNonblank(context.pullRequest) && isNonblank(context.pullRequestUrl);
}

function canEnterOpening(context: PrContext): boolean {
  return isNonblank(context.callerInput) && typeof context.publishedHead === 'string';
}

function canJumpToOpening(context: PrContext): boolean {
  return canEnterOpening(context) &&
    context.actionableAccepted !== true &&
    context.repairHistory.length === 0 &&
    context.reviewedFixHead === undefined &&
    context.retainedFailure !== 'fixFailed';
}

function canEnterDiagnosis(context: PrContext): boolean {
  return (
    isNonblank(context.callerInput) &&
    context.openingOutcome === 'opened' &&
    hasPins(context) &&
    typeof context.publishedHead === 'string' &&
    isMergePolicy(context.mergePolicy) &&
    isNonblank(context.openingReport) &&
    typeof context.originalEvaluatedRevision === 'string'
  );
}

interface CleanCodeResult {
  lastCodeCommit: string;
  finalEvaluatedRevision: string;
}

function cleanCodeResult(output: unknown, publishedHead: string | undefined): CleanCodeResult | undefined {
  if (!isRecord(output) || !isJsonValue(output)) return undefined;
  if (!hasExactKeys(output, ['status', 'allReviewsPassed', 'lastCodeCommit', 'finalEvaluatedRevision'])) return undefined;
  const { status, allReviewsPassed, lastCodeCommit, finalEvaluatedRevision } = output;
  if (status !== 'complete' || allReviewsPassed !== true) return undefined;
  if (typeof lastCodeCommit !== 'string' || !OID.test(lastCodeCommit)) return undefined;
  if (typeof finalEvaluatedRevision !== 'string' || !OID.test(finalEvaluatedRevision)) return undefined;
  if (typeof publishedHead !== 'string' || finalEvaluatedRevision === publishedHead) return undefined;
  return { lastCodeCommit, finalEvaluatedRevision };
}

function unprovenChildOutput(event: unknown): boolean {
  const output = doneOutput(event);
  return output === undefined || isJsonValue(output);
}

function completedChildRecord(playbookId: string, output: unknown): JsonValue {
  return output !== undefined && isJsonValue(output)
    ? { playbookId, status: 'ok', output }
    : { playbookId, status: 'ok' };
}

export function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined {
  if (!(error instanceof Error)) return undefined;
  try {
    const result = validatePlaybookCallResult(
      (error as Error & { result?: unknown }).result,
      expectedPlaybookId,
    );
    return result.status !== 'ok' || result.terminal?.kind === 'failure' ? result : undefined;
  } catch {
    return undefined;
  }
}

function rejectedChildRecord(playbookId: string, error: unknown): JsonValue | undefined {
  const result = authoredChildResult(error, playbookId);
  if (!result) return undefined;
  if (result.status === 'ok') return completedChildRecord(playbookId, result.output);
  if (result.error) {
    return { playbookId, status: result.status, error: { name: result.error.name, message: result.error.message } };
  }
  return { playbookId, status: result.status, error: { name: 'AbortError', message: 'The nested playbook call was aborted.' } };
}

function relayValues(context: PrContext): Readonly<Record<string, string | undefined>> {
  return {
    'caller-input': context.callerInput,
    'opening-report': context.openingReport,
    'original-evaluated-revision': context.originalEvaluatedRevision,
    'pull-request-url': context.pullRequestUrl,
    'pull-request': context.pullRequest,
    'pull-request-repository': context.pullRequestRepository,
    'pull-request-base': context.pullRequestBase,
    'delivery-branch': context.deliveryBranch,
    'published-head': context.publishedHead,
    'repair-history': JSON.stringify(context.repairHistory),
    diagnosis: context.diagnosis,
  };
}

function composeQuotedRelay(
  template: readonly string[],
  values: Readonly<Record<string, string | undefined>>,
): string {
  const lines: string[] = [];
  for (const line of template) {
    const match = /<([a-z][a-z0-9-]*)>/.exec(line);
    if (!match) {
      lines.push(line);
      continue;
    }
    const value = values[match[1]];
    if (value === undefined || value === '') continue;
    const [first, ...rest] = value.split('\n');
    lines.push(line.slice(0, match.index) + first + line.slice(match.index + match[0].length));
    for (const more of rest) lines.push(more.trim() === '' ? '>' : `> ${more}`);
  }
  return lines.join('\n');
}

function pinValues(context: PrContext): Record<string, string | undefined> {
  return {
    'pull-request': context.pullRequest,
    'pull-request-url': context.pullRequestUrl,
    'pull-request-repository': context.pullRequestRepository,
    'pull-request-base': context.pullRequestBase,
    'delivery-branch': context.deliveryBranch,
  };
}

function continuation(
  context: PrContext,
  stateId: ResumableStateId,
): { pendingBossQuestion?: PendingBossQuestion; bossReply?: string } {
  const pending = context.pendingBossQuestion;
  if (!pending || pending.resumeStateId !== stateId) return {};
  return typeof context.bossReply === 'string' ? { pendingBossQuestion: pending, bossReply: context.bossReply } : { pendingBossQuestion: pending };
}

function setPendingBossQuestion(
  stateId: ResumableStateId,
  sourceItem: string,
  roleId: string,
  question: string | undefined,
): Partial<PrContext> {
  if (question === undefined) return {};
  return {
    pendingBossQuestion: { questionId: stateId, resumeStateId: stateId, sourceItem, asker: { kind: 'role', roleId }, question },
    bossReply: undefined,
  };
}

function clearBossReplyContext(): Partial<PrContext> {
  return { pendingBossQuestion: undefined, bossReply: undefined };
}

function discardedMergeContext(): Partial<PrContext> {
  return { mergeAction: undefined, retainedFailure: undefined, childResult: undefined };
}

function freshContext(callerInput: string | undefined): PrContext {
  return { callerInput, repairHistory: [] };
}

function clearedContext(callerInput: string): PrContext {
  return {
    callerInput,
    openingOutcome: undefined,
    pullRequest: undefined,
    pullRequestUrl: undefined,
    pullRequestRepository: undefined,
    pullRequestBase: undefined,
    deliveryBranch: undefined,
    mergePolicy: undefined,
    openingReport: undefined,
    publishedHead: undefined,
    originalEvaluatedRevision: undefined,
    waitedHead: undefined,
    diagnosis: undefined,
    actionableAccepted: undefined,
    reviewedFixHead: undefined,
    repairHistory: [],
    mergeAction: undefined,
    retainedFailure: undefined,
    childResult: undefined,
    notPublishedReport: undefined,
    outcome: undefined,
    pendingBossQuestion: undefined,
    bossReply: undefined,
    lastError: undefined,
  };
}

function retainedChecksFailure(text: string | undefined): Partial<PrContext> {
  return {
    diagnosis: text,
    retainedFailure: 'checksFailed',
    childResult: undefined,
    mergeAction: 'confirm-only',
    ...clearBossReplyContext(),
  };
}

function machineOutput(context: PrContext): PrOutput {
  const pullRequest = context.pullRequest ?? '';
  const pullRequestUrl = context.pullRequestUrl ?? '';
  switch (context.outcome) {
    case 'notPublished':
      return { status: 'not-merged', reason: 'not-published', coderOutput: context.notPublishedReport ?? '' };
    case 'checksFailed':
      return {
        status: 'not-merged',
        reason: 'checks-failed',
        pullRequest,
        pullRequestUrl,
        ...(typeof context.diagnosis === 'string' ? { coderOutput: context.diagnosis } : {}),
      };
    case 'fixFailed':
      return { status: 'not-merged', reason: 'fix-failed', pullRequest, pullRequestUrl, childResult: context.childResult ?? null };
    case 'fixNotPublished':
      return { status: 'not-merged', reason: 'fix-not-published', pullRequest, pullRequestUrl };
    case 'mergedLocalUpdated':
      return { status: 'merged', pullRequest, pullRequestUrl, localDefaultUpdated: true };
    case 'mergedLocalNotUpdated':
      return { status: 'merged', pullRequest, pullRequestUrl, localDefaultUpdated: false };
    default:
      return { status: 'merge-unconfirmed', pullRequest, pullRequestUrl };
  }
}

function accepted(source: ResumableStateId, target: string, acceptedOutcome: string) {
  return { type: 'playbook.acceptedOutcome', params: { source, target, acceptedOutcome } } as const;
}

function openingMilestone(meaning: string) {
  return {
    type: 'playbook.deliveryMilestone',
    params: {
      key: 'pr',
      meaning,
      complete: false,
      identifiers: [{ name: 'pullRequestUrl', from: 'result', path: ['pullRequestUrl'] }],
    },
  } as const;
}

function deliveryMilestone(meaning: string, complete: boolean) {
  return {
    type: 'playbook.deliveryMilestone',
    params: {
      key: 'pr',
      meaning,
      complete,
      scriptExit: 0,
      identifiers: MILESTONE_IDENTIFIERS.map((name) => ({ name, from: 'context', path: [name] })),
    },
  } as const;
}

function bossInterrupts<const T extends readonly InterruptTargetId[]>(ids: T) {
  return ids.map(
    (id) =>
      ({
        guard: { type: 'canInterrupt', params: { targetId: id } },
        target: `#${id}`,
        reenter: true,
        actions: 'prepareInterrupt',
      }) as const,
  );
}

function resumableStates<const T extends readonly ResumableStateId[]>(ids: T) {
  return ids.map(
    (id) =>
      ({
        guard: { type: 'canResume', params: { stateId: id } },
        target: `#${id}`,
        actions: 'rememberBossReply',
      }) as const,
  );
}

function stateMeta(stateId: string, description: string) {
  return { playbook: { stateId, description } };
}

function finalMeta(stateId: string, description: string, terminal: 'success' | 'failure') {
  return { playbook: { stateId, description, terminal } };
}

const D = {
  ready: 'Waiting for the caller to give its input.',
  opening: 'Coder identifies the delivery on GitHub, publishing the branch and opening its pull request only as needed.',
  readHead: 'Reading the candidate commit at HEAD.',
  checkWait: "Waiting for the pull request's checks.",
  diagnosis: 'Coder diagnoses the check wait on the pinned pull request and published head.',
  repair: 'Calling the code playbook to repair the diagnosed repository cause.',
  publishFix: 'Publishing the reviewed fix to the pull request.',
  confirmMerge: 'Confirming the merge of the pinned pull request.',
  localUpdate: 'Updating the local default branch after the confirmed merge.',
  awaitBossReply: "Waiting for Boss to answer the acting agent's question.",
  failed: 'The workflow parked as failed and awaits Boss recovery.',
  notPublished: 'The delivery was not published and Coder reported the refusal or failure reason.',
  checksFailed: 'Check diagnosis stopped delivery and the exact merge was not confirmed.',
  fixFailed: 'The code repair failed and the exact merge was not confirmed.',
  fixNotPublished: 'The reviewed fix was not published and the exact merge was not confirmed.',
  mergeUnconfirmed: 'The exact merge was not confirmed.',
  mergedLocalUpdated: 'The pull request merged and the local default branch was updated.',
  mergedLocalNotUpdated: 'The pull request merged and the local default branch was not updated.',
} as const;

export const prMachine = setup({
  types: {
    context: {} as PrContext,
    events: {} as PrEvent,
    input: {} as PrMachineInput,
    output: {} as PrOutput,
  },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => {
      throw new Error('player actor must be provided by the runner');
    }),
    playbook: fromPromise<PlaybookOutput, PlaybookInput>(async () => {
      throw new Error('playbook actor must be provided by the runner');
    }),
    script: fromPromise<ScriptOutput, ScriptInput>(async () => {
      throw new Error('script actor must be provided by the runner');
    }),
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
    'playbook.deliveryMilestone': (_args, _params: JsonValue) => undefined,
    rememberError: assign(({ event }) => ({
      lastError: normalizeControlError(errorOf(event)),
      ...clearBossReplyContext(),
    })),
    discardMergeContext: assign(() => discardedMergeContext()),
    startRun: assign(({ event }) =>
      event.type === 'BOSS_INTENT' ? clearedContext(event.bossIntent) : {},
    ),
    prepareInterrupt: assign(() => ({
      ...discardedMergeContext(),
      ...clearBossReplyContext(),
      lastError: undefined,
    })),
    rememberBossReply: assign(({ event }) => (event.type === 'BOSS_REPLY' ? { bossReply: event.answer } : {})),
  },
  guards: {
    canInterrupt: ({ context, event }, params: { targetId: InterruptTargetId }) =>
      event.type === 'BOSS_INTERRUPT' &&
      event.targetId === params.targetId &&
      (params.targetId === 'opening' ? canJumpToOpening(context) : canEnterDiagnosis(context)),
    canResume: ({ context, event }, params: { stateId: ResumableStateId }) =>
      event.type === 'BOSS_REPLY' &&
      isNonblank(event.answer) &&
      context.pendingBossQuestion?.resumeStateId === params.stateId &&
      (event.questionId === undefined || event.questionId === context.pendingBossQuestion.questionId) &&
      (params.stateId === 'opening' ? canEnterOpening(context) : canEnterDiagnosis(context)),
    hasIntent: ({ event }) => event.type === 'BOSS_INTENT' && isNonblank(event.bossIntent),
  },
}).createMachine({
  id: 'pr',
  description: 'Delivers a reviewed branch into the repository default branch through a GitHub pull request.',
  context: () => freshContext(undefined),
  initial: 'ready',
  on: {
    BOSS_INTERRUPT: bossInterrupts(['opening', 'diagnosis']),
  },
  output: ({ context }) => machineOutput(context),
  states: {
    ready: {
      id: 'ready',
      description: D.ready,
      tags: ['playbook.parked'],
      meta: stateMeta('ready', D.ready),
      on: {
        BOSS_INTENT: { guard: 'hasIntent', target: 'readHead', actions: 'startRun' },
      },
    },
    opening: {
      id: 'opening',
      description: D.opening,
      tags: ['playbook.busy'],
      meta: { playbook: { stateId: 'opening', description: D.opening, role: 'coder' } },
      entry: 'discardMergeContext',
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'opening',
          role: 'coder',
          sourceItem: 'pr-1',
          prompt: PR_1_PROMPT,
          result: PR_1_RESULT,
          callerInput: context.callerInput,
          publishedHead: context.publishedHead,
          ...continuation(context, 'opening'),
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              typeof context.publishedHead === 'string' && acceptedOpening(event)?.outcome === 'opened',
            target: 'checkWait',
            actions: [
              accepted('opening', 'checkWait', 'opened'),
              assign(({ event }) => openingPatch(event)),
              openingMilestone('PR opening reported and accepted'),
            ],
          },
          {
            guard: ({ context, event }) =>
              typeof context.publishedHead === 'string' && acceptedOpening(event)?.outcome === 'reportedMerged',
            target: 'confirmMerge',
            actions: [
              accepted('opening', 'confirmMerge', 'reportedMerged'),
              assign(({ event }) => openingPatch(event)),
              openingMilestone('Merge reported, awaiting confirmation'),
            ],
          },
          {
            guard: ({ event }) => finalText(event, 'notPublished') !== undefined,
            target: 'notPublished',
            actions: [
              accepted('opening', 'notPublished', 'notPublished'),
              assign(({ event }) => ({
                notPublishedReport: finalText(event, 'notPublished'),
                outcome: 'notPublished' as const,
                ...clearBossReplyContext(),
              })),
            ],
          },
          {
            guard: ({ event }) => bossQuestion(event) !== undefined,
            target: 'awaitBossReply',
            actions: [
              accepted('opening', 'awaitBossReply', 'needsBossReply'),
              assign(({ event }) => setPendingBossQuestion('opening', 'pr-1', 'coder', bossQuestion(event))),
            ],
          },
          {
            target: 'failed',
            actions: assign(() => ({ lastError: malformedOutput('opening'), ...clearBossReplyContext() })),
          },
        ],
        onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    readHead: {
      id: 'readHead',
      description: D.readHead,
      tags: ['playbook.busy'],
      meta: stateMeta('readHead', D.readHead),
      entry: 'discardMergeContext',
      invoke: {
        src: 'script',
        input: (): ScriptInput => ({
          stateId: 'readHead',
          sourceItem: 'pr-129',
          command: PR_129_COMMAND,
          values: {},
          result: PR_129_RESULT,
          keepStdout: true,
        }),
        onDone: [
          {
            guard: ({ event }) => headRead(event) !== undefined,
            target: 'opening',
            actions: assign(({ event }) => headPatch(event)),
          },
          {
            guard: ({ event }) => scriptExit(event, 'headNotRead', false),
            target: 'failed',
            actions: assign(() => ({ lastError: { name: 'Error', message: HEAD_READ_FAILURE } })),
          },
          { target: 'failed', actions: assign(() => ({ lastError: malformedOutput('readHead') })) },
        ],
        onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    checkWait: {
      id: 'checkWait',
      description: D.checkWait,
      tags: ['playbook.busy'],
      meta: stateMeta('checkWait', D.checkWait),
      entry: 'discardMergeContext',
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'checkWait',
          sourceItem: 'pr-2',
          command: PR_2_COMMAND,
          values: {
            ...pinValues(context),
            'published-head': context.publishedHead,
            'merge-policy': context.mergePolicy,
          },
          result: PR_2_RESULT,
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              scriptExit(event, 'checksPassed', true) && isMergePolicy(context.mergePolicy) && hasPins(context),
            target: 'confirmMerge',
            actions: assign(({ context }) => ({
              mergeAction: context.mergePolicy,
              retainedFailure: undefined,
              childResult: undefined,
            })),
          },
          {
            guard: ({ context, event }) => scriptExit(event, 'checksFailed', false) && canEnterDiagnosis(context),
            target: 'diagnosis',
          },
          { target: 'failed', actions: assign(() => ({ lastError: malformedOutput('checkWait') })) },
        ],
        onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    diagnosis: {
      id: 'diagnosis',
      description: D.diagnosis,
      tags: ['playbook.busy'],
      meta: { playbook: { stateId: 'diagnosis', description: D.diagnosis, role: 'coder' } },
      entry: 'discardMergeContext',
      invoke: {
        src: 'player',
        input: ({ context }): PlayerInput => ({
          stateId: 'diagnosis',
          role: 'coder',
          sourceItem: 'pr-40',
          prompt: PR_40_PROMPT,
          result: PR_40_RESULT,
          callerInput: context.callerInput,
          openingReport: context.openingReport,
          originalEvaluatedRevision: context.originalEvaluatedRevision,
          pullRequestUrl: context.pullRequestUrl,
          pullRequest: context.pullRequest,
          pullRequestRepository: context.pullRequestRepository,
          pullRequestBase: context.pullRequestBase,
          deliveryBranch: context.deliveryBranch,
          publishedHead: context.publishedHead,
          repairHistory: JSON.stringify(context.repairHistory),
          ...continuation(context, 'diagnosis'),
        }),
        onDone: [
          {
            guard: ({ context, event }) => finalText(event, 'reportedMerged') !== undefined && hasPins(context),
            target: 'confirmMerge',
            actions: [
              accepted('diagnosis', 'confirmMerge', 'reportedMerged'),
              assign(({ event }) => ({
                diagnosis: finalText(event, 'reportedMerged'),
                mergeAction: 'confirm-only' as const,
                retainedFailure: undefined,
                childResult: undefined,
                ...clearBossReplyContext(),
              })),
            ],
          },
          {
            guard: ({ context, event }) =>
              finalText(event, 'actionable') !== undefined && canEnterDiagnosis(context),
            target: 'repair',
            actions: [
              accepted('diagnosis', 'repair', 'actionable'),
              assign(({ event }) => ({ actionableAccepted: true, diagnosis: finalText(event, 'actionable'), ...clearBossReplyContext() })),
            ],
          },
          {
            guard: ({ context, event }) =>
              finalText(event, 'waitAgain') !== undefined &&
              canEnterDiagnosis(context) &&
              context.waitedHead !== context.publishedHead,
            target: 'checkWait',
            actions: [
              accepted('diagnosis', 'checkWait', 'waitAgain'),
              assign(({ context, event }) => ({
                diagnosis: finalText(event, 'waitAgain'),
                waitedHead: context.publishedHead,
                ...clearBossReplyContext(),
              })),
            ],
          },
          {
            guard: ({ context, event }) => finalText(event, 'waitAgain') !== undefined && hasPins(context),
            target: 'confirmMerge',
            actions: [
              accepted('diagnosis', 'confirmMerge', 'waitAgain'),
              assign(({ event }) => retainedChecksFailure(finalText(event, 'waitAgain'))),
            ],
          },
          {
            guard: ({ context, event }) => finalText(event, 'blocked') !== undefined && hasPins(context),
            target: 'confirmMerge',
            actions: [
              accepted('diagnosis', 'confirmMerge', 'blocked'),
              assign(({ event }) => retainedChecksFailure(finalText(event, 'blocked'))),
            ],
          },
          {
            guard: ({ event }) => bossQuestion(event) !== undefined,
            target: 'awaitBossReply',
            actions: [
              accepted('diagnosis', 'awaitBossReply', 'needsBossReply'),
              assign(({ event }) => setPendingBossQuestion('diagnosis', 'pr-40', 'coder', bossQuestion(event))),
            ],
          },
          {
            target: 'failed',
            actions: assign(() => ({ lastError: malformedOutput('diagnosis'), ...clearBossReplyContext() })),
          },
        ],
        onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    repair: {
      id: 'repair',
      description: D.repair,
      tags: ['playbook.suspended'],
      meta: stateMeta('repair', D.repair),
      entry: 'discardMergeContext',
      invoke: {
        src: 'playbook',
        input: ({ context }): PlaybookInput => ({
          stateId: 'repair',
          sourceItem: 'pr-3',
          playbookId: 'code',
          text: composeQuotedRelay(PR_3_TEMPLATE, relayValues(context)),
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              cleanCodeResult(doneOutput(event), context.publishedHead) !== undefined && hasPins(context),
            target: 'publishFix',
            actions: assign(({ context, event }) => ({
              reviewedFixHead: cleanCodeResult(doneOutput(event), context.publishedHead)?.finalEvaluatedRevision,
            })),
          },
          {
            guard: ({ context, event }) => unprovenChildOutput(event) && hasPins(context),
            target: 'confirmMerge',
            actions: assign(({ event }) => ({
              retainedFailure: 'fixFailed' as const,
              childResult: completedChildRecord('code', doneOutput(event)),
              mergeAction: 'confirm-only' as const,
            })),
          },
          {
            target: 'failed',
            actions: assign(() => ({
              lastError: { name: 'TypeError', message: 'The code playbook returned output that is not JSON-safe.' },
            })),
          },
        ],
        onError: [
          {
            guard: ({ context, event }) => rejectedChildRecord('code', errorOf(event)) !== undefined && hasPins(context),
            target: 'confirmMerge',
            actions: assign(({ event }) => ({
              retainedFailure: 'fixFailed' as const,
              childResult: rejectedChildRecord('code', errorOf(event)),
              mergeAction: 'confirm-only' as const,
            })),
          },
          { target: 'failed', actions: 'rememberError' },
        ],
      },
    },
    publishFix: {
      id: 'publishFix',
      description: D.publishFix,
      tags: ['playbook.busy'],
      meta: stateMeta('publishFix', D.publishFix),
      entry: 'discardMergeContext',
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'publishFix',
          sourceItem: 'pr-4',
          command: PR_4_COMMAND,
          values: {
            ...pinValues(context),
            'published-head': context.publishedHead,
            'reviewed-fix-head': context.reviewedFixHead,
          },
          result: PR_4_RESULT,
        }),
        onDone: [
          {
            guard: ({ context, event }) =>
              scriptExit(event, 'fixPublished', true) &&
              canEnterDiagnosis(context) &&
              typeof context.reviewedFixHead === 'string' &&
              typeof context.diagnosis === 'string',
            target: 'checkWait',
            actions: [
              assign(({ context }) => ({
                repairHistory: [
                  ...context.repairHistory,
                  {
                    publishedHead: context.publishedHead ?? '',
                    diagnosis: context.diagnosis ?? '',
                    finalEvaluatedRevision: context.reviewedFixHead ?? '',
                  },
                ],
                publishedHead: context.reviewedFixHead,
              })),
              deliveryMilestone('Repaired PR head confirmed', false),
            ],
          },
          {
            guard: ({ context, event }) => scriptExit(event, 'fixNotPublished', false) && hasPins(context),
            target: 'confirmMerge',
            actions: assign(() => ({
              retainedFailure: 'fixNotPublished' as const,
              childResult: undefined,
              mergeAction: 'confirm-only' as const,
            })),
          },
          { target: 'failed', actions: assign(() => ({ lastError: malformedOutput('publishFix') })) },
        ],
        onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    confirmMerge: {
      id: 'confirmMerge',
      description: D.confirmMerge,
      tags: ['playbook.busy'],
      meta: stateMeta('confirmMerge', D.confirmMerge),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'confirmMerge',
          sourceItem: 'pr-6',
          command: PR_6_COMMAND,
          values: {
            ...pinValues(context),
            'published-head': context.publishedHead,
            'merge-action': context.mergeAction,
          },
          result: PR_6_RESULT,
        }),
        onDone: [
          {
            guard: ({ context, event }) => scriptExit(event, 'merged', true) && hasPins(context),
            target: 'localUpdate',
            actions: [
              assign(() => ({ retainedFailure: undefined, childResult: undefined })),
              deliveryMilestone('Pull request merged', true),
            ],
          },
          {
            guard: ({ context, event }) =>
              scriptExit(event, 'mergeRefused', false) && hasPullRequest(context) && context.retainedFailure === 'checksFailed',
            target: 'checksFailed',
            actions: assign(() => ({ outcome: 'checksFailed' as const })),
          },
          {
            guard: ({ context, event }) =>
              scriptExit(event, 'mergeRefused', false) &&
              hasPullRequest(context) &&
              context.retainedFailure === 'fixFailed' &&
              context.childResult !== undefined,
            target: 'fixFailed',
            actions: assign(() => ({ outcome: 'fixFailed' as const })),
          },
          {
            guard: ({ context, event }) =>
              scriptExit(event, 'mergeRefused', false) && hasPullRequest(context) && context.retainedFailure === 'fixNotPublished',
            target: 'fixNotPublished',
            actions: assign(() => ({ outcome: 'fixNotPublished' as const })),
          },
          {
            guard: ({ context, event }) =>
              scriptExit(event, 'mergeRefused', false) && hasPullRequest(context) && context.retainedFailure === undefined,
            target: 'mergeUnconfirmed',
            actions: assign(() => ({ outcome: 'mergeUnconfirmed' as const })),
          },
          { target: 'failed', actions: assign(() => ({ lastError: malformedOutput('confirmMerge') })) },
        ],
        onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    localUpdate: {
      id: 'localUpdate',
      description: D.localUpdate,
      tags: ['playbook.busy'],
      meta: stateMeta('localUpdate', D.localUpdate),
      invoke: {
        src: 'script',
        input: ({ context }): ScriptInput => ({
          stateId: 'localUpdate',
          sourceItem: 'pr-7',
          command: PR_7_COMMAND,
          values: { ...pinValues(context), 'published-head': context.publishedHead },
          result: PR_7_RESULT,
        }),
        onDone: [
          {
            guard: ({ context, event }) => scriptExit(event, 'localDefaultUpdated', true) && hasPullRequest(context),
            target: 'mergedLocalUpdated',
            actions: assign(() => ({ outcome: 'mergedLocalUpdated' as const })),
          },
          {
            guard: ({ context, event }) => scriptExit(event, 'localDefaultNotUpdated', false) && hasPullRequest(context),
            target: 'mergedLocalNotUpdated',
            actions: assign(() => ({ outcome: 'mergedLocalNotUpdated' as const })),
          },
          { target: 'failed', actions: assign(() => ({ lastError: malformedOutput('localUpdate') })) },
        ],
        onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply',
      description: D.awaitBossReply,
      tags: ['playbook.parked'],
      meta: stateMeta('awaitBossReply', D.awaitBossReply),
      on: {
        BOSS_REPLY: [
          ...resumableStates(['opening', 'diagnosis']),
          {
            target: 'failed',
            actions: assign(() => ({
              lastError: { name: 'Error', message: 'The Boss reply was empty or matched no pending question.' },
              ...clearBossReplyContext(),
            })),
          },
        ],
      },
    },
    failed: {
      id: 'failed',
      description: D.failed,
      tags: ['playbook.parked'],
      meta: stateMeta('failed', D.failed),
      on: {
        BOSS_INTENT: { guard: 'hasIntent', target: 'readHead', actions: 'startRun' },
      },
    },
    notPublished: {
      id: 'notPublished',
      type: 'final',
      description: D.notPublished,
      meta: finalMeta('notPublished', D.notPublished, 'failure'),
    },
    checksFailed: {
      id: 'checksFailed',
      type: 'final',
      description: D.checksFailed,
      meta: finalMeta('checksFailed', D.checksFailed, 'failure'),
    },
    fixFailed: {
      id: 'fixFailed',
      type: 'final',
      description: D.fixFailed,
      meta: finalMeta('fixFailed', D.fixFailed, 'failure'),
    },
    fixNotPublished: {
      id: 'fixNotPublished',
      type: 'final',
      description: D.fixNotPublished,
      meta: finalMeta('fixNotPublished', D.fixNotPublished, 'failure'),
    },
    mergeUnconfirmed: {
      id: 'mergeUnconfirmed',
      type: 'final',
      description: D.mergeUnconfirmed,
      meta: finalMeta('mergeUnconfirmed', D.mergeUnconfirmed, 'failure'),
    },
    mergedLocalUpdated: {
      id: 'mergedLocalUpdated',
      type: 'final',
      description: D.mergedLocalUpdated,
      meta: finalMeta('mergedLocalUpdated', D.mergedLocalUpdated, 'success'),
    },
    mergedLocalNotUpdated: {
      id: 'mergedLocalNotUpdated',
      type: 'final',
      description: D.mergedLocalNotUpdated,
      meta: finalMeta('mergedLocalNotUpdated', D.mergedLocalNotUpdated, 'success'),
    },
  },
});
