// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { assign, fromPromise, setup } from 'xstate';
import { validatePlaybookCallResult } from '@sublang/playbook/xstate-runtime';
import type { PlaybookCallResult } from '@sublang/playbook/runtime';

const openPullRequestPrompt = "Identify the delivery on GitHub. Publish the branch and open its pull request only as needed, without changing any file or making any commit.\nPreserve HEAD, the index, and all staged, unstaged, and untracked content exactly as found.\nUse the attached non-default branch and its full HEAD OID as the candidate. Refuse a detached or default-branch checkout.\nResolve the intended GitHub remote repository and default base branch. Require each supplied branch, evaluated revision, repository, and default base branch to match. Confirm any supplied branch entry revision and last implementation commit are in the candidate's ancestry, in that order when both are supplied. The proposed delivery is the full change from the merge base with the target branch through the candidate.\nOn entry and after every answer or retry, read GitHub before writing. Look across open, closed and merged pull requests for this branch. Keep any number and URL already established for this attempt. Match the base repository and default branch, head repository and branch, and full candidate OID. Refuse a conflicting open destination. Never infer delivery from the branch name, a push acknowledgement, checks or the absence of an open pull request.\nIf matches compete, ask Boss which delivery to use. If GitHub shows this exact delivery merged, even with the remote branch removed, report it immediately without pushing, choosing a merge method or reconstructing review evidence.\nReuse a matching open pull request. Advance an older head only through the verified non-force publication below. If only a closed unmerged pull request or a merge at another head remains, ask Boss whether to publish a new pull request or stop. Wait without reopening, replacing or pushing. An answer authorizing replacement covers only the identified prior pull request. Look again for later work and apply every publication prerequisite.\nFor new publication and acceptance of an existing open delivery, apply all of the following rules even when nothing needs pushing.\nResolve the merge policy before pushing or opening anything. Use `merge`, `squash`, or `rebase` when Boss, the target repository, or both in agreement require that method. Check that current GitHub rules allow a required method. Use `repository` when neither source requires a method, leaving the choice to the base rules at merge time.\nAsk Boss one question before pushing or opening anything if the issue, branch, or target is unresolved, Boss and the repository require different methods, or current GitHub rules prevent a required method. Name the choice or conflict and the available alternatives.\nBefore publication, verify both effective fetch and push URLs for the pinned destination use HTTPS, ssh://git@host/owner/repo, or git@host:owner/repo with the literal pinned host, no HTTPS user information and optional .git suffix. Ask Boss for a supported remote if either differs. If Boss requests a hold outside the supported merge policy or updating another PR, ask which supported delivery route Boss authorizes before pushing. Before pushing, confirm clean independent review and recorded passing verification for the full proposed delivery at the exact candidate OID, including fresh results for any verification inputs changed by review fixes. Compare the review request scope with the proposed delivery and the returned evaluated revision with the candidate. A matching revision alone cannot establish scope.\nRefuse publication before pushing if the observed checkout or destination conflicts with the supplied values, a supplied revision cannot be resolved or does not match, the review has findings, or the review or verification evidence is missing, stale, or narrower than the proposed delivery.\nPush the full candidate OID to the delivery branch ref on the confirmed remote only if it does not already carry that OID. Use an ordinary push and never force-push. Ensure the attached branch tracks that remote and ref. After any uncertain write, read GitHub again before attempting the remaining work. Do not repeat a completed write.\nReuse the matching open pull request, or open one against the confirmed default base with `gh pr create`. Give a new pull request a title naming the change and a body summarizing the full proposed delivery, the verification the commits report, and a `Closes #N` line for an issue in the target repository or `Closes OWNER/REPO#N` for an issue in another repository on the same host.\nRead the resulting pull request on GitHub. Reapply the same identity, merge and closure rules if it changed. Wait for GitHub to show the exact head before reporting success.\nFor either open or merged delivery, report the exact number and URL, repository as hostname/owner/name, both repositories and branches, full head OID, observed state and commits GitHub confirms it carries. For an open delivery include the resolved merge policy, clean review scope and verification evidence, the original IR identity and Verification obligations when applicable, and the verification record from the supplied last implementation commit.\nFor a definitive rejection without matching delivery, or if publication cannot be confirmed, open nothing further and report the reason. Stop at the report. Do not wait for checks, request a merge, merge or change checkout.\n\n> Original request: <caller-input>";

const openPullRequestResults = {
  "opened": "Coder affirmatively confirms an open delivery, new or reused, even with nothing to push, checks running, passed or failed, or merge already requested, preserving HEAD, index and worktree; verified review, passing verification and a resolved merge policy of repository, merge, squash or rebase are required. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch`, `publishedHead: <receipt-owned observed HEAD from the unchanged receipt>` and `mergePolicy`.",
  "reportedMerged": "Coder affirmatively reports an exact observed merge, including one performed during this call, preserving HEAD, index and worktree; no policy or review evidence is required. Output shall include `coderOutput: <verbatim final text>`, `pullRequest`, `pullRequestUrl`, `pullRequestRepository`, `pullRequestBase`, `deliveryBranch` and `publishedHead: <receipt-owned observed HEAD from the unchanged receipt>`.",
  "notPublished": "Coder affirmatively reports definitive rejection without matching delivery or publication that cannot be confirmed, including the refusal or failure reason and preserving HEAD, index and worktree. Output shall include `coderOutput: <verbatim final text>`."
} as const;

const waitForChecksPrompt = "node -e '\nconst { execFileSync, spawnSync } = require(\"node:child_process\");\nconst [number, url, repository, base, branch, head, policy] = process.argv.slice(1);\nconst [host, owner, name] = repository.split(\"/\");\nconst repoUrl = \"https://\" + repository;\nconst methods = [\"MERGE\", \"SQUASH\", \"REBASE\"];\nfunction refuse(reason) {\n  console.error(\"PR: \" + reason);\n  process.exit(1);\n}\nif (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||\n    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||\n    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch ||\n    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||\n    ![\"repository\", \"merge\", \"squash\", \"rebase\"].includes(policy)) refuse(\"invalid delivery pins\");\nfor (const ref of [base, branch]) execFileSync(\"git\", [\"check-ref-format\", \"refs/heads/\" + ref]);\nconst api = [\"api\", \"graphql\", \"--hostname\", host];\nconst query = `query ObserveChecks($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {\n  repository(owner:$owner, name:$name) {\n    url autoMergeAllowed defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed\n    pullRequest(number:$number) {\n      id number url state baseRefName headRefName headRefOid headRepository { url }\n      isDraft mergeStateStatus reviewDecision isMergeQueueEnabled\n      mergeQueue { configuration { mergeMethod } }\n      mergeQueueEntry { state pullRequest { id headRefOid } }\n      autoMergeRequest { mergeMethod }\n      timelineItems(last:1, itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) {\n        nodes { __typename ... on RemovedFromMergeQueueEvent { beforeCommit { oid } } }\n      }\n      commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {\n        totalCount pageInfo { hasNextPage endCursor } nodes {\n          ... on CheckRun { name status conclusion isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }\n          ... on StatusContext { context state creator { __typename login } isRequired(pullRequestNumber:$number) }\n        }\n      } } } } }\n      baseRef {\n        refUpdateRule { requiresLinearHistory requiredStatusCheckContexts }\n        rules(first:100, after:$rulesAfter) {\n          pageInfo { hasNextPage endCursor }\n          nodes { type parameters {\n            ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }\n            ... on PullRequestParameters { allowedMergeMethods }\n            ... on MergeQueueParameters { mergeMethod }\n          } }\n        }\n      }\n    }\n  }\n}`;\nfunction read(field, cursor) {\n  const args = [...api, \"-f\", \"owner=\" + owner, \"-f\", \"name=\" + name, \"-F\", \"number=\" + number, \"-f\", \"query=\" + query];\n  if (field) args.push(\"-f\", field + \"=\" + cursor);\n  const reply = spawnSync(\"gh\", args, { encoding: \"utf8\" });\n  let result;\n  try { result = JSON.parse(reply.stdout); } catch { throw Error(\"GitHub read failed\"); }\n  const repo = result.data?.repository;\n  const pr = repo?.pullRequest;\n  const exact = repo?.url === repoUrl && pr?.number === Number(number) && pr.url === url &&\n    pr.baseRefName === base && pr.headRepository?.url === repoUrl && pr.headRefName === branch && pr.headRefOid === head;\n  if (exact && pr.state === \"MERGED\") process.exit(0);\n  if (reply.status !== 0 || result.errors?.length) throw Error(\"GitHub read failed\");\n  if (!exact || pr.state !== \"OPEN\" ||\n      repo.defaultBranchRef?.name !== base) refuse(\"no exact open delivery eligible for submission\");\n  return { repo, pr };\n}\nfunction observe() {\n  const { repo, pr } = read();\n  const flags = [repo.mergeCommitAllowed, repo.squashMergeAllowed, repo.rebaseMergeAllowed];\n  if (!pr.id || !flags.every(flag => typeof flag === \"boolean\") ||\n      typeof pr.isMergeQueueEnabled !== \"boolean\" || typeof pr.isDraft !== \"boolean\" ||\n      !pr.mergeStateStatus || !pr.baseRef || !Object.hasOwn(pr.baseRef, \"refUpdateRule\")) refuse(\"base policy unavailable\");\n  const commit = pr.commits?.nodes?.[0]?.commit;\n  if (commit?.oid !== head || !Object.hasOwn(commit, \"statusCheckRollup\")) refuse(\"checks for wrong or unknown revision\");\n  const rollup = commit.statusCheckRollup;\n  function collect(field, connection, select) {\n    const seen = new Set();\n    const items = [];\n    for (;;) {\n      if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== \"boolean\") refuse(\"incomplete GitHub page\");\n      items.push(...connection.nodes);\n      if (!connection.pageInfo.hasNextPage) return (items);\n      const cursor = connection.pageInfo.endCursor;\n      if (!cursor || seen.has(cursor)) refuse(\"incomplete pagination\");\n      seen.add(cursor);\n      const next = read(field, cursor);\n      const other = next.pr.commits?.nodes?.[0]?.commit;\n      if (next.pr.id !== pr.id || other?.oid !== head || other.statusCheckRollup?.state !== rollup?.state ||\n          other.statusCheckRollup?.contexts.totalCount !== rollup?.contexts.totalCount ||\n          JSON.stringify(next.pr.autoMergeRequest) !== JSON.stringify(pr.autoMergeRequest) ||\n          JSON.stringify(next.pr.mergeQueueEntry) !== JSON.stringify(pr.mergeQueueEntry)) refuse(\"inconsistent observation\");\n      connection = select(next.pr);\n    }\n  }\n  let allowed = methods.filter((method, i) => flags[i] && (policy === \"repository\" || policy.toUpperCase() === method));\n  const protection = pr.baseRef.refUpdateRule;\n  if (protection !== null && (typeof protection.requiresLinearHistory !== \"boolean\" ||\n      !Array.isArray(protection.requiredStatusCheckContexts))) refuse(\"branch protection unavailable\");\n  const required = (protection?.requiredStatusCheckContexts ?? []).map(context => ({ context }));\n  let linear = protection?.requiresLinearHistory;\n  let opaque = false;\n  for (const rule of collect(\"rulesAfter\", pr.baseRef.rules, p => p.baseRef.rules)) {\n    if (!rule?.type) refuse(\"missing base rule\");\n    if (rule.type === \"REQUIRED_LINEAR_HISTORY\") linear = true;\n    if (rule.type === \"PULL_REQUEST\") {\n      const permitted = rule.parameters?.allowedMergeMethods;\n      if (!Array.isArray(permitted)) refuse(\"missing merge methods\");\n      allowed = allowed.filter(method => permitted.includes(method));\n    }\n    if (rule.type === \"MERGE_QUEUE\") {\n      if (!pr.isMergeQueueEnabled) allowed = [];\n      allowed = allowed.filter(method => method === rule.parameters?.mergeMethod);\n    }\n    if (rule.type === \"REQUIRED_STATUS_CHECKS\") required.push(...rule.parameters.requiredStatusChecks);\n    if ([\"WORKFLOWS\", \"REQUIRED_WORKFLOW_STATUS_CHECKS\", \"CODE_SCANNING\"].includes(rule.type)) opaque = true;\n  }\n  if (linear) allowed = allowed.filter(method => method !== \"MERGE\");\n  if (pr.isMergeQueueEnabled) allowed = allowed.filter(method => method === pr.mergeQueue?.configuration?.mergeMethod);\n  const entry = pr.mergeQueueEntry;\n  const auto = pr.autoMergeRequest;\n  if (entry !== null && (!pr.isMergeQueueEnabled || entry?.pullRequest?.id !== pr.id || entry.pullRequest.headRefOid !== head ||\n      ![\"QUEUED\", \"AWAITING_CHECKS\", \"MERGEABLE\", \"LOCKED\"].includes(entry.state))) refuse(\"incompatible queue entry\");\n  if (auto !== null && (!auto || (!pr.isMergeQueueEnabled && !allowed.includes(auto.mergeMethod)))) refuse(\"incompatible auto-merge request\");\n  const pending = entry !== null || auto !== null;\n  if (pending && !allowed.length) refuse(\"merge policy incompatible with current acceptance\");\n  const events = pr.timelineItems?.nodes;\n  if (!Array.isArray(events) || events.length > 1 || events.some(event => !event?.__typename)) refuse(\"acceptance history unavailable\");\n  const latest = events[0];\n  if (!pending && ([\"AutoMergeDisabledEvent\", \"AutoMergeEnabledEvent\", \"AddedToMergeQueueEvent\"].includes(latest?.__typename) ||\n      (latest?.__typename === \"RemovedFromMergeQueueEvent\" && (!latest.beforeCommit?.oid || latest.beforeCommit.oid === head)))) {\n    refuse(\"GitHub reports loss of merge acceptance\");\n  }\n  return { repo, pr, method: allowed[0], pending, rollup, required, opaque, collect };\n}\nfunction requiredState({ rollup, required, opaque, collect, pr, pending }) {\n  const checks = rollup === null ? [] : collect(\"checksAfter\", rollup.contexts, p => p.commits.nodes[0].commit.statusCheckRollup.contexts);\n  if (rollup && checks.length !== rollup.contexts.totalCount) refuse(\"incomplete check results\");\n  function appId(check) {\n    if (check.checkSuite) return (check.checkSuite.app?.databaseId);\n    const login = check.creator?.login;\n    if (check.creator?.__typename !== \"Bot\" || typeof login !== \"string\" || !/^[a-z0-9-]+(?:\\[bot\\])?$/i.test(login)) return;\n    const slug = login.replace(/\\[bot\\]$/i, \"\");\n    const app = JSON.parse(execFileSync(\"gh\", [\"api\", \"--hostname\", host, \"apps/\" + slug], { encoding: \"utf8\" }));\n    return (app.slug === slug ? app.id : undefined);\n  }\n  let running = false;\n  let registering = [\"PENDING\", \"EXPECTED\"].includes(rollup?.state);\n  let unknown = !pending && opaque && pr.mergeStateStatus !== \"CLEAN\";\n  for (const check of checks) {\n    const status = check?.state ?? (check?.status === \"COMPLETED\" ? check.conclusion : check?.status);\n    const active = [\"PENDING\", \"EXPECTED\", \"QUEUED\", \"IN_PROGRESS\", \"WAITING\", \"REQUESTED\"].includes(status);\n    if (active) registering = true;\n    if (check?.isRequired === false) continue;\n    if (check?.isRequired !== true) refuse(\"required status unavailable\");\n    if ([\"FAILURE\", \"ERROR\", \"TIMED_OUT\", \"CANCELLED\", \"ACTION_REQUIRED\", \"STARTUP_FAILURE\", \"STALE\"].includes(status)) return (\"failed\");\n    if (active) running = true;\n    else if (![\"SUCCESS\", \"SKIPPED\", \"NEUTRAL\"].includes(status)) unknown = true;\n    required = required.filter(({ context, integrationId }) =>\n      context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));\n  }\n  if (running || (registering && (unknown || required.length || (pending && opaque)))) return (\"pending\");\n  if (pending && unknown && !required.length) return (\"pending\");\n  return (unknown || required.length ? \"unknown\" : \"passed\");\n}\nconst enable = `mutation EnableAutoMerge($pr:ID!, $head:GitObjectID!, $method:PullRequestMergeMethod!) {\n  enablePullRequestAutoMerge(input:{pullRequestId:$pr, expectedHeadOid: $head, mergeMethod:$method}) { pullRequest { id } }\n}`;\nlet first = true;\nlet accepted = false;\nlet empty = 0;\nlet uncertain = 0;\nlet unreadable = 0;\nfor (;;) {\n  let observation, required;\n  try {\n    observation = observe();\n    const { repo, pr, method, pending } = observation;\n    if (accepted && !pending) refuse(\"merge acceptance lost\");\n    accepted = pending;\n    if (first) {\n      first = false;\n      if (method && !pending && !pr.isDraft && repo.autoMergeAllowed === true && pr.mergeStateStatus !== \"DIRTY\") {\n        unreadable = 0;\n        spawnSync(\"gh\", [...api, \"-f\", \"pr=\" + pr.id, \"-f\", \"head=\" + head, \"-f\", \"method=\" + method,\n          \"-f\", \"query=\" + enable], { stdio: [\"ignore\", \"ignore\", \"inherit\"] });\n        continue;\n      }\n    }\n    required = requiredState(observation);\n    unreadable = 0;\n  } catch {\n    if (++unreadable === 6) refuse(\"GitHub evidence unavailable\");\n    execFileSync(\"sleep\", [\"5\"]);\n    continue;\n  }\n  const { pending, rollup, opaque } = observation;\n  if (required === \"failed\") refuse(\"required check failed\");\n  const absent = rollup === null || (rollup.state === \"SUCCESS\" && rollup.contexts.totalCount === 0);\n  if (!pending && !absent && ![\"SUCCESS\", \"PENDING\", \"EXPECTED\"].includes(rollup.state)) refuse(\"checks failed\");\n  if (pending && required === \"passed\" && !(opaque && absent)) process.exit(0);\n  if (!pending && !absent && rollup.state === \"SUCCESS\" && required === \"passed\") process.exit(0);\n  empty = absent && (!pending || required === \"passed\") ? empty + 1 : 0;\n  if (empty === 6) process.exit(required === \"passed\" ? 0 : 1);\n  uncertain = (pending || (!absent && rollup.state === \"SUCCESS\")) && required === \"unknown\" ? uncertain + 1 : 0;\n  if (uncertain === 6) refuse(\"required checks not established\");\n  execFileSync(\"sleep\", [\"10\"]);\n}\n' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-policy>'";

const waitForChecksResults = {
  "checksPassed": "The command exited with status zero.",
  "checksFailed": "The command exited with a nonzero status."
} as const;

const diagnoseChecksPrompt = "Diagnose the check wait on the pinned pull request and published head. Preserve HEAD, the index, and the working tree.\nFirst check GitHub for an exact intervening merge of this delivery. If merged, report it immediately for independent confirmation without starting a repair. Otherwise check standing requests, queue entries and withdrawal history for this head. Report incompatible or lost acceptance, or acceptance still unverifiable after six consecutive failed reads in the wait, as blocked. Never repair a nonrequired failure alone while compatible acceptance stands.\nInspect GitHub's current check results and logs for that exact commit. Confirm the open pull request number, URL, base and head repositories and branches, and the matching attached local branch and HEAD. Consult the opening verification report and prior repairs.\nReport the failing check, its repository cause, and a concrete new remedy when the evidence supports a repair on this checkout. Choose the simplest remedy that reliably fixes the cause within the original request. Compare the remedy with earlier attempts and explain what new evidence warrants trying it.\nReport pending same-head checks or a cleared transient cause only with evidence that another wait can progress. Otherwise report the blocker, including mismatched pins, unavailable evidence, an external requirement, or an exhausted remedy. Name the check when known.\n\n> Original request: <caller-input>\n> Opening verification report: <opening-report>\n> Original evaluated revision: <original-evaluated-revision>\n> Pull request: <pull-request-url>\n> Pull request number: <pull-request>\n> Repository: <pull-request-repository>\n> Base branch: <pull-request-base>\n> Delivery branch: <delivery-branch>\n> Published head: <published-head>\n> Prior repairs: <repair-history>";

const diagnoseChecksResults = {
  "reportedMerged": "Coder reports affirmative evidence of an exact intervening merge of this delivery, preserving HEAD, index and worktree. Output shall include `coderOutput: <verbatim final text>`.",
  "actionable": "Coder supports repair only on the matching open delivery with the failing check, its repository cause, a concrete new remedy and new evidence compared with earlier attempts, preserving HEAD, index and worktree. A nonrequired failure alone while compatible acceptance stands does not support repair. Output shall include `coderOutput: <verbatim final text>`.",
  "waitAgain": "Coder supports pending same-head checks or a cleared transient cause with evidence that another wait can progress, preserving HEAD, index and worktree. Output shall include `coderOutput: <verbatim final text>`.",
  "blocked": "Coder reports a blocker, including mismatched pins, unavailable evidence, an external requirement, an exhausted remedy, incompatible or lost acceptance, or acceptance still unverifiable after six consecutive failed reads in the wait, naming the check when known and preserving HEAD, index and worktree. A nonrequired failure alone while compatible acceptance stands does not support repair. Output shall include `coderOutput: <verbatim final text>`."
} as const;

const fixChecksPrompt = "> Original request: <caller-input>\n> Opening verification report: <opening-report>\n> Original evaluated revision: <original-evaluated-revision>\n> Pull request: <pull-request-url>\n> Pull request number: <pull-request>\n> Repository: <pull-request-repository>\n> Base branch: <pull-request-base>\n> Delivery branch: <delivery-branch>\n> Published head: <published-head>\n> Prior repairs: <repair-history>\n> Diagnosis: <diagnosis>\n> Coding request: Reconfirm the pinned pull request, attached delivery branch and published HEAD before changing files, including after suspension. Fix only the diagnosed repository cause, in the simplest reliable way within the original request. Preserve the original IR reference and Verification obligations. Require clean independent review of the full proposed delivery from the merge base with the pinned target branch through the final repaired revision. Run all original and repair verification checks at that revision, including checks whose inputs changed during review. Return the canonical clean CODE result for that revision.";

const publishFixPrompt = "node -e '\nconst { execFileSync, spawnSync } = require(\"node:child_process\");\nconst [number, url, repository, base, branch, prior, candidate] = process.argv.slice(1);\nconst [host, owner, name] = repository.split(\"/\");\nconst repoUrl = \"https://\" + repository;\nconst oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;\nfunction refuse(message) {\n  console.error(\"PR fix publication: \" + message);\n  process.exit(1);\n}\nif (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||\n    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||\n    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch ||\n    !oid.test(prior) || !oid.test(candidate) || prior.length !== candidate.length || prior === candidate) {\n  refuse(\"invalid delivery pins or reviewed revision\");\n}\nconst gitOptions = { encoding: \"utf8\", env: { ...process.env, GIT_TERMINAL_PROMPT: \"0\", GIT_NO_REPLACE_OBJECTS: \"1\", GIT_GRAFT_FILE: \"/dev/null\" } };\nconst git = args => execFileSync(\"git\", args, gitOptions);\nconst ref = \"refs/heads/\" + branch;\nfor (const branchRef of [\"refs/heads/\" + base, ref]) git([\"check-ref-format\", branchRef]);\nfor (const commit of [prior, candidate]) {\n  if (git([\"rev-parse\", \"--verify\", commit + \"^{commit}\"]) !== commit + \"\\n\") refuse(\"revision is not an exact commit\");\n}\ngit([\"merge-base\", \"--is-ancestor\", prior, candidate]);\n\nconst query = `query($owner:String!, $name:String!, $number:Int!) {\n  repository(owner:$owner, name:$name) {\n    url\n    pullRequest(number:$number) {\n      number url state baseRefName headRefName headRefOid headRepository { url }\n    }\n  }\n}`;\nfunction pullRequestHead() {\n  const args = [\"api\", \"graphql\", \"--hostname\", host, \"-f\", \"owner=\" + owner, \"-f\", \"name=\" + name,\n    \"-F\", \"number=\" + number, \"-f\", \"query=\" + query];\n  const response = JSON.parse(execFileSync(\"gh\", args, { encoding: \"utf8\" }));\n  const repo = response.data?.repository;\n  const pr = repo?.pullRequest;\n  if (response.errors?.length || repo?.url !== repoUrl || pr?.number !== Number(number) || pr.url !== url ||\n      pr.baseRefName !== base || pr.headRepository?.url !== repoUrl || pr.headRefName !== branch ||\n      (pr.headRefOid !== prior && pr.headRefOid !== candidate)) refuse(\"the pull request no longer matches the delivery pins\");\n  if (pr.state === \"MERGED\" && pr.headRefOid === candidate) process.exit(0);\n  if (pr.state !== \"OPEN\") refuse(\"the pull request is not open at a repairable head\");\n  return (pr.headRefOid);\n}\nconst initialHead = pullRequestHead();\n\nfunction config(args) {\n  const result = spawnSync(\"git\", [\"config\", \"--null\", ...args], gitOptions);\n  if (result.status === 1 && result.stdout === \"\" && result.stderr === \"\") return [];\n  if (result.status !== 0 || !result.stdout.endsWith(\"\\0\")) refuse(\"could not read Git configuration\");\n  return (result.stdout.slice(0, -1).split(\"\\0\"));\n}\nfunction pushUrls(args, remote) {\n  const prefix = remote + \"\\t\";\n  const suffix = \" (push)\";\n  return git([...args, \"remote\", \"-v\"]).split(\"\\n\")\n    .filter(line => line.startsWith(prefix) && line.endsWith(suffix))\n    .map(line => line.slice(prefix.length, -suffix.length));\n}\nconst upstreams = config([\"--get-all\", \"branch.\" + branch + \".remote\"]);\nif (upstreams.length > 1 || upstreams[0] === \"\") refuse(\"ambiguous delivery branch remote\");\nconst upstream = upstreams[0];\nconst remote = \"playbook-fix-\" + process.pid;\nif (config([\"--get-regexp\", \"^remote\\\\.\" + remote + \"\\\\.\"]).length) refuse(\"temporary remote name is already configured\");\nconst fallback = [\"-c\", \"remote.\" + remote + \".url=\" + repoUrl + \".git\"];\nconst named = git([\"remote\"]).trimEnd().split(\"\\n\");\nconst targets = upstream && !named.includes(upstream) ? [upstream] :\n  upstream ? pushUrls([], upstream) : pushUrls(fallback, remote);\nconst sshPath = host + \"/\" + owner + \"/\" + name;\nconst scpPath = \"git@\" + host + \":\" + owner + \"/\" + name;\nconst target = targets[0];\nif (targets.length !== 1 ||\n    ![repoUrl, \"ssh://git@\" + sshPath, scpPath].some(path => target.toLowerCase() === path.toLowerCase() || target.toLowerCase() === path.toLowerCase() + \".git\")) {\n  refuse(\"Git push does not resolve to exactly one URL for the pinned repository\");\n}\n\nconst transport = [\"-c\", \"remote.\" + remote + \".url=\" + target, \"-c\", \"remote.\" + remote + \".pushurl=\" + target];\nif (target.startsWith(\"https://\")) transport.push(\"-c\", \"http.\" + target + \".followRedirects=false\");\nconst effective = pushUrls(transport, remote);\nif (effective.length !== 1 || effective[0] !== target ||\n    git([...transport, \"ls-remote\", \"--get-url\", \"--\", remote]) !== target + \"\\n\") {\n  refuse(\"Git rewrites the confirmed repository URL\");\n}\nfunction remoteHead() {\n  const result = spawnSync(\"git\", [...transport, \"ls-remote\", \"--exit-code\", \"--refs\", \"--\", remote, ref], gitOptions);\n  if (result.status !== 0) {\n    pullRequestHead();\n    refuse(\"the remote ref is unavailable\");\n  }\n  const row = result.stdout;\n  if (row === prior + \"\\t\" + ref + \"\\n\") return (prior);\n  if (row === candidate + \"\\t\" + ref + \"\\n\") return (candidate);\n  refuse(\"the remote head ref is ambiguous or has moved\");\n}\nconst initialRemoteHead = remoteHead();\nif (initialHead === candidate) {\n  if (initialRemoteHead !== candidate) refuse(\"the pull request and remote head ref disagree\");\n  process.exit(0);\n}\nif (initialRemoteHead === prior) {\n  if (git([\"symbolic-ref\", \"--quiet\", \"HEAD\"]) !== ref + \"\\n\" ||\n      git([\"rev-parse\", \"--verify\", \"HEAD\"]) !== candidate + \"\\n\") refuse(\"checkout does not match the reviewed branch and revision\");\n  const args = [...transport, \"-c\", \"push.pushOption=\", \"push\", \"--porcelain\", \"--no-follow-tags\",\n    \"--recurse-submodules=no\", \"--\", remote, candidate + \":\" + ref];\n  const pushed = spawnSync(\"git\", args, { ...gitOptions, stdio: [\"ignore\", \"pipe\", \"inherit\"] });\n  if (pushed.stdout) process.stdout.write(pushed.stdout);\n  if (pushed.status !== 0) {\n    pullRequestHead();\n    const observed = remoteHead();\n    if (/^!\\t[^\\t]+\\t\\[(?:remote )?rejected\\]/m.test(pushed.stdout ?? \"\") || observed !== candidate) {\n      refuse(\"Git push was refused or its result could not be established\");\n    }\n  }\n}\nfor (let poll = 0; poll < 12; poll++) {\n  if (poll) execFileSync(\"sleep\", [\"5\"]);\n  const head = pullRequestHead();\n  const remote = remoteHead();\n  if (remote !== candidate) refuse(\"the remote no longer shows the reviewed revision\");\n  if (head === candidate) process.exit(0);\n}\nrefuse(\"GitHub did not confirm the reviewed revision\");\n' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<reviewed-fix-head>'";

const publishFixResults = {
  "fixPublished": "The command exited with status zero.",
  "fixNotPublished": "The command exited with a nonzero status."
} as const;

const waitForFixChecksPrompt = "node -e '\nconst { execFileSync, spawnSync } = require(\"node:child_process\");\nconst [number, url, repository, base, branch, head, policy] = process.argv.slice(1);\nconst [host, owner, name] = repository.split(\"/\");\nconst repoUrl = \"https://\" + repository;\nconst methods = [\"MERGE\", \"SQUASH\", \"REBASE\"];\nfunction refuse(reason) {\n  console.error(\"PR: \" + reason);\n  process.exit(1);\n}\nif (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||\n    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||\n    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch ||\n    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||\n    ![\"repository\", \"merge\", \"squash\", \"rebase\"].includes(policy)) refuse(\"invalid delivery pins\");\nfor (const ref of [base, branch]) execFileSync(\"git\", [\"check-ref-format\", \"refs/heads/\" + ref]);\nconst api = [\"api\", \"graphql\", \"--hostname\", host];\nconst query = `query ObserveChecks($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {\n  repository(owner:$owner, name:$name) {\n    url autoMergeAllowed defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed\n    pullRequest(number:$number) {\n      id number url state baseRefName headRefName headRefOid headRepository { url }\n      isDraft mergeStateStatus reviewDecision isMergeQueueEnabled\n      mergeQueue { configuration { mergeMethod } }\n      mergeQueueEntry { state pullRequest { id headRefOid } }\n      autoMergeRequest { mergeMethod }\n      timelineItems(last:1, itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) {\n        nodes { __typename ... on RemovedFromMergeQueueEvent { beforeCommit { oid } } }\n      }\n      commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {\n        totalCount pageInfo { hasNextPage endCursor } nodes {\n          ... on CheckRun { name status conclusion isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }\n          ... on StatusContext { context state creator { __typename login } isRequired(pullRequestNumber:$number) }\n        }\n      } } } } }\n      baseRef {\n        refUpdateRule { requiresLinearHistory requiredStatusCheckContexts }\n        rules(first:100, after:$rulesAfter) {\n          pageInfo { hasNextPage endCursor }\n          nodes { type parameters {\n            ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }\n            ... on PullRequestParameters { allowedMergeMethods }\n            ... on MergeQueueParameters { mergeMethod }\n          } }\n        }\n      }\n    }\n  }\n}`;\nfunction read(field, cursor) {\n  const args = [...api, \"-f\", \"owner=\" + owner, \"-f\", \"name=\" + name, \"-F\", \"number=\" + number, \"-f\", \"query=\" + query];\n  if (field) args.push(\"-f\", field + \"=\" + cursor);\n  const reply = spawnSync(\"gh\", args, { encoding: \"utf8\" });\n  let result;\n  try { result = JSON.parse(reply.stdout); } catch { throw Error(\"GitHub read failed\"); }\n  const repo = result.data?.repository;\n  const pr = repo?.pullRequest;\n  const exact = repo?.url === repoUrl && pr?.number === Number(number) && pr.url === url &&\n    pr.baseRefName === base && pr.headRepository?.url === repoUrl && pr.headRefName === branch && pr.headRefOid === head;\n  if (exact && pr.state === \"MERGED\") process.exit(0);\n  if (reply.status !== 0 || result.errors?.length) throw Error(\"GitHub read failed\");\n  if (!exact || pr.state !== \"OPEN\" ||\n      repo.defaultBranchRef?.name !== base) refuse(\"no exact open delivery eligible for submission\");\n  return { repo, pr };\n}\nfunction observe() {\n  const { repo, pr } = read();\n  const flags = [repo.mergeCommitAllowed, repo.squashMergeAllowed, repo.rebaseMergeAllowed];\n  if (!pr.id || !flags.every(flag => typeof flag === \"boolean\") ||\n      typeof pr.isMergeQueueEnabled !== \"boolean\" || typeof pr.isDraft !== \"boolean\" ||\n      !pr.mergeStateStatus || !pr.baseRef || !Object.hasOwn(pr.baseRef, \"refUpdateRule\")) refuse(\"base policy unavailable\");\n  const commit = pr.commits?.nodes?.[0]?.commit;\n  if (commit?.oid !== head || !Object.hasOwn(commit, \"statusCheckRollup\")) refuse(\"checks for wrong or unknown revision\");\n  const rollup = commit.statusCheckRollup;\n  function collect(field, connection, select) {\n    const seen = new Set();\n    const items = [];\n    for (;;) {\n      if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== \"boolean\") refuse(\"incomplete GitHub page\");\n      items.push(...connection.nodes);\n      if (!connection.pageInfo.hasNextPage) return (items);\n      const cursor = connection.pageInfo.endCursor;\n      if (!cursor || seen.has(cursor)) refuse(\"incomplete pagination\");\n      seen.add(cursor);\n      const next = read(field, cursor);\n      const other = next.pr.commits?.nodes?.[0]?.commit;\n      if (next.pr.id !== pr.id || other?.oid !== head || other.statusCheckRollup?.state !== rollup?.state ||\n          other.statusCheckRollup?.contexts.totalCount !== rollup?.contexts.totalCount ||\n          JSON.stringify(next.pr.autoMergeRequest) !== JSON.stringify(pr.autoMergeRequest) ||\n          JSON.stringify(next.pr.mergeQueueEntry) !== JSON.stringify(pr.mergeQueueEntry)) refuse(\"inconsistent observation\");\n      connection = select(next.pr);\n    }\n  }\n  let allowed = methods.filter((method, i) => flags[i] && (policy === \"repository\" || policy.toUpperCase() === method));\n  const protection = pr.baseRef.refUpdateRule;\n  if (protection !== null && (typeof protection.requiresLinearHistory !== \"boolean\" ||\n      !Array.isArray(protection.requiredStatusCheckContexts))) refuse(\"branch protection unavailable\");\n  const required = (protection?.requiredStatusCheckContexts ?? []).map(context => ({ context }));\n  let linear = protection?.requiresLinearHistory;\n  let opaque = false;\n  for (const rule of collect(\"rulesAfter\", pr.baseRef.rules, p => p.baseRef.rules)) {\n    if (!rule?.type) refuse(\"missing base rule\");\n    if (rule.type === \"REQUIRED_LINEAR_HISTORY\") linear = true;\n    if (rule.type === \"PULL_REQUEST\") {\n      const permitted = rule.parameters?.allowedMergeMethods;\n      if (!Array.isArray(permitted)) refuse(\"missing merge methods\");\n      allowed = allowed.filter(method => permitted.includes(method));\n    }\n    if (rule.type === \"MERGE_QUEUE\") {\n      if (!pr.isMergeQueueEnabled) allowed = [];\n      allowed = allowed.filter(method => method === rule.parameters?.mergeMethod);\n    }\n    if (rule.type === \"REQUIRED_STATUS_CHECKS\") required.push(...rule.parameters.requiredStatusChecks);\n    if ([\"WORKFLOWS\", \"REQUIRED_WORKFLOW_STATUS_CHECKS\", \"CODE_SCANNING\"].includes(rule.type)) opaque = true;\n  }\n  if (linear) allowed = allowed.filter(method => method !== \"MERGE\");\n  if (pr.isMergeQueueEnabled) allowed = allowed.filter(method => method === pr.mergeQueue?.configuration?.mergeMethod);\n  const entry = pr.mergeQueueEntry;\n  const auto = pr.autoMergeRequest;\n  if (entry !== null && (!pr.isMergeQueueEnabled || entry?.pullRequest?.id !== pr.id || entry.pullRequest.headRefOid !== head ||\n      ![\"QUEUED\", \"AWAITING_CHECKS\", \"MERGEABLE\", \"LOCKED\"].includes(entry.state))) refuse(\"incompatible queue entry\");\n  if (auto !== null && (!auto || (!pr.isMergeQueueEnabled && !allowed.includes(auto.mergeMethod)))) refuse(\"incompatible auto-merge request\");\n  const pending = entry !== null || auto !== null;\n  if (pending && !allowed.length) refuse(\"merge policy incompatible with current acceptance\");\n  const events = pr.timelineItems?.nodes;\n  if (!Array.isArray(events) || events.length > 1 || events.some(event => !event?.__typename)) refuse(\"acceptance history unavailable\");\n  const latest = events[0];\n  if (!pending && ([\"AutoMergeDisabledEvent\", \"AutoMergeEnabledEvent\", \"AddedToMergeQueueEvent\"].includes(latest?.__typename) ||\n      (latest?.__typename === \"RemovedFromMergeQueueEvent\" && (!latest.beforeCommit?.oid || latest.beforeCommit.oid === head)))) {\n    refuse(\"GitHub reports loss of merge acceptance\");\n  }\n  return { repo, pr, method: allowed[0], pending, rollup, required, opaque, collect };\n}\nfunction requiredState({ rollup, required, opaque, collect, pr, pending }) {\n  const checks = rollup === null ? [] : collect(\"checksAfter\", rollup.contexts, p => p.commits.nodes[0].commit.statusCheckRollup.contexts);\n  if (rollup && checks.length !== rollup.contexts.totalCount) refuse(\"incomplete check results\");\n  function appId(check) {\n    if (check.checkSuite) return (check.checkSuite.app?.databaseId);\n    const login = check.creator?.login;\n    if (check.creator?.__typename !== \"Bot\" || typeof login !== \"string\" || !/^[a-z0-9-]+(?:\\[bot\\])?$/i.test(login)) return;\n    const slug = login.replace(/\\[bot\\]$/i, \"\");\n    const app = JSON.parse(execFileSync(\"gh\", [\"api\", \"--hostname\", host, \"apps/\" + slug], { encoding: \"utf8\" }));\n    return (app.slug === slug ? app.id : undefined);\n  }\n  let running = false;\n  let registering = [\"PENDING\", \"EXPECTED\"].includes(rollup?.state);\n  let unknown = !pending && opaque && pr.mergeStateStatus !== \"CLEAN\";\n  for (const check of checks) {\n    const status = check?.state ?? (check?.status === \"COMPLETED\" ? check.conclusion : check?.status);\n    const active = [\"PENDING\", \"EXPECTED\", \"QUEUED\", \"IN_PROGRESS\", \"WAITING\", \"REQUESTED\"].includes(status);\n    if (active) registering = true;\n    if (check?.isRequired === false) continue;\n    if (check?.isRequired !== true) refuse(\"required status unavailable\");\n    if ([\"FAILURE\", \"ERROR\", \"TIMED_OUT\", \"CANCELLED\", \"ACTION_REQUIRED\", \"STARTUP_FAILURE\", \"STALE\"].includes(status)) return (\"failed\");\n    if (active) running = true;\n    else if (![\"SUCCESS\", \"SKIPPED\", \"NEUTRAL\"].includes(status)) unknown = true;\n    required = required.filter(({ context, integrationId }) =>\n      context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));\n  }\n  if (running || (registering && (unknown || required.length || (pending && opaque)))) return (\"pending\");\n  if (pending && unknown && !required.length) return (\"pending\");\n  return (unknown || required.length ? \"unknown\" : \"passed\");\n}\nconst enable = `mutation EnableAutoMerge($pr:ID!, $head:GitObjectID!, $method:PullRequestMergeMethod!) {\n  enablePullRequestAutoMerge(input:{pullRequestId:$pr, expectedHeadOid: $head, mergeMethod:$method}) { pullRequest { id } }\n}`;\nlet first = true;\nlet accepted = false;\nlet empty = 0;\nlet uncertain = 0;\nlet unreadable = 0;\nfor (;;) {\n  let observation, required;\n  try {\n    observation = observe();\n    const { repo, pr, method, pending } = observation;\n    if (accepted && !pending) refuse(\"merge acceptance lost\");\n    accepted = pending;\n    if (first) {\n      first = false;\n      if (method && !pending && !pr.isDraft && repo.autoMergeAllowed === true && pr.mergeStateStatus !== \"DIRTY\") {\n        unreadable = 0;\n        spawnSync(\"gh\", [...api, \"-f\", \"pr=\" + pr.id, \"-f\", \"head=\" + head, \"-f\", \"method=\" + method,\n          \"-f\", \"query=\" + enable], { stdio: [\"ignore\", \"ignore\", \"inherit\"] });\n        continue;\n      }\n    }\n    required = requiredState(observation);\n    unreadable = 0;\n  } catch {\n    if (++unreadable === 6) refuse(\"GitHub evidence unavailable\");\n    execFileSync(\"sleep\", [\"5\"]);\n    continue;\n  }\n  const { pending, rollup, opaque } = observation;\n  if (required === \"failed\") refuse(\"required check failed\");\n  const absent = rollup === null || (rollup.state === \"SUCCESS\" && rollup.contexts.totalCount === 0);\n  if (!pending && !absent && ![\"SUCCESS\", \"PENDING\", \"EXPECTED\"].includes(rollup.state)) refuse(\"checks failed\");\n  if (pending && required === \"passed\" && !(opaque && absent)) process.exit(0);\n  if (!pending && !absent && rollup.state === \"SUCCESS\" && required === \"passed\") process.exit(0);\n  empty = absent && (!pending || required === \"passed\") ? empty + 1 : 0;\n  if (empty === 6) process.exit(required === \"passed\" ? 0 : 1);\n  uncertain = (pending || (!absent && rollup.state === \"SUCCESS\")) && required === \"unknown\" ? uncertain + 1 : 0;\n  if (uncertain === 6) refuse(\"required checks not established\");\n  execFileSync(\"sleep\", [\"10\"]);\n}\n' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-policy>'";

const waitForFixChecksResults = {
  "checksPassed": "The command exited with status zero.",
  "checksFailed": "The command exited with a nonzero status."
} as const;

const mergePullRequestPrompt = "node -e '\nconst { execFileSync, spawnSync } = require(\"node:child_process\");\nconst [number, url, repository, base, branch, head, policy] = process.argv.slice(1);\nconst [host, owner, name] = repository.split(\"/\");\nconst repoUrl = \"https://\" + repository;\nconst methods = [\"MERGE\", \"SQUASH\", \"REBASE\"];\nfunction refuse(reason) {\n  console.error(\"PR: \" + reason);\n  process.exit(1);\n}\nif (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||\n    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||\n    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch ||\n    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||\n    ![\"repository\", \"merge\", \"squash\", \"rebase\", \"confirm-only\"].includes(policy)) refuse(\"invalid delivery pins\");\nfor (const ref of [base, branch]) execFileSync(\"git\", [\"check-ref-format\", \"refs/heads/\" + ref]);\nconst api = [\"api\", \"graphql\", \"--hostname\", host];\nconst query = policy === \"confirm-only\" ? `query ObserveMerge($owner:String!, $name:String!, $number:Int!) {\n  repository(owner:$owner, name:$name) {\n    url pullRequest(number:$number) { number url state baseRefName headRefName headRefOid headRepository { url } }\n  }\n}` : `query ObserveMerge($owner:String!, $name:String!, $number:Int!, $rulesAfter:String, $checksAfter:String) {\n  repository(owner:$owner, name:$name) {\n    url autoMergeAllowed defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed\n    pullRequest(number:$number) {\n      id number url state baseRefName headRefName headRefOid headRepository { url }\n      isDraft mergeStateStatus reviewDecision isMergeQueueEnabled\n      mergeQueue { configuration { mergeMethod } }\n      mergeQueueEntry { state pullRequest { id headRefOid } }\n      autoMergeRequest { mergeMethod }\n      timelineItems(last:1, itemTypes:[ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT, AUTO_MERGE_ENABLED_EVENT, AUTO_MERGE_DISABLED_EVENT, PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT]) {\n        nodes { __typename ... on RemovedFromMergeQueueEvent { beforeCommit { oid } } }\n      }\n      commits(last:1) { nodes { commit { oid statusCheckRollup { state contexts(first:100, after:$checksAfter) {\n        totalCount pageInfo { hasNextPage endCursor } nodes {\n          ... on CheckRun { name status conclusion isRequired(pullRequestNumber:$number) checkSuite { app { databaseId } } }\n          ... on StatusContext { context state creator { __typename login } isRequired(pullRequestNumber:$number) }\n        }\n      } } } } }\n      baseRef {\n        refUpdateRule { requiresLinearHistory requiredStatusCheckContexts }\n        rules(first:100, after:$rulesAfter) {\n          pageInfo { hasNextPage endCursor }\n          nodes { type parameters {\n            ... on RequiredStatusChecksParameters { requiredStatusChecks { context integrationId } }\n            ... on PullRequestParameters { allowedMergeMethods }\n            ... on MergeQueueParameters { mergeMethod }\n          } }\n        }\n      }\n    }\n  }\n}`;\nfunction read(field, cursor) {\n  const args = [...api, \"-f\", \"owner=\" + owner, \"-f\", \"name=\" + name, \"-F\", \"number=\" + number, \"-f\", \"query=\" + query];\n  if (field) args.push(\"-f\", field + \"=\" + cursor);\n  const reply = spawnSync(\"gh\", args, { encoding: \"utf8\" });\n  let result;\n  try { result = JSON.parse(reply.stdout); } catch { throw Error(\"GitHub read failed\"); }\n  const repo = result.data?.repository;\n  const pr = repo?.pullRequest;\n  const exact = repo?.url === repoUrl && pr?.number === Number(number) && pr.url === url &&\n    pr.baseRefName === base && pr.headRepository?.url === repoUrl && pr.headRefName === branch && pr.headRefOid === head;\n  if (exact && pr.state === \"MERGED\") process.exit(0);\n  if (reply.status !== 0 || result.errors?.length) throw Error(\"GitHub read failed\");\n  if (!exact || pr.state !== \"OPEN\" || policy === \"confirm-only\" ||\n      repo.defaultBranchRef?.name !== base) refuse(\"no exact open delivery eligible for submission\");\n  return { repo, pr };\n}\nfunction observe() {\n  const { repo, pr } = read();\n  const flags = [repo.mergeCommitAllowed, repo.squashMergeAllowed, repo.rebaseMergeAllowed];\n  if (!pr.id || !flags.every(flag => typeof flag === \"boolean\") ||\n      typeof pr.isMergeQueueEnabled !== \"boolean\" || typeof pr.isDraft !== \"boolean\" ||\n      !pr.mergeStateStatus || !pr.baseRef || !Object.hasOwn(pr.baseRef, \"refUpdateRule\")) refuse(\"base policy unavailable\");\n  const commit = pr.commits?.nodes?.[0]?.commit;\n  if (commit?.oid !== head || !Object.hasOwn(commit, \"statusCheckRollup\")) refuse(\"checks for wrong or unknown revision\");\n  const rollup = commit.statusCheckRollup;\n  function collect(field, connection, select) {\n    const seen = new Set();\n    const items = [];\n    for (;;) {\n      if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== \"boolean\") refuse(\"incomplete GitHub page\");\n      items.push(...connection.nodes);\n      if (!connection.pageInfo.hasNextPage) return (items);\n      const cursor = connection.pageInfo.endCursor;\n      if (!cursor || seen.has(cursor)) refuse(\"incomplete pagination\");\n      seen.add(cursor);\n      const next = read(field, cursor);\n      const other = next.pr.commits?.nodes?.[0]?.commit;\n      if (next.pr.id !== pr.id || other?.oid !== head || other.statusCheckRollup?.state !== rollup?.state ||\n          other.statusCheckRollup?.contexts.totalCount !== rollup?.contexts.totalCount ||\n          JSON.stringify(next.pr.autoMergeRequest) !== JSON.stringify(pr.autoMergeRequest) ||\n          JSON.stringify(next.pr.mergeQueueEntry) !== JSON.stringify(pr.mergeQueueEntry)) refuse(\"inconsistent observation\");\n      connection = select(next.pr);\n    }\n  }\n  let allowed = methods.filter((method, i) => flags[i] && (policy === \"repository\" || policy.toUpperCase() === method));\n  const protection = pr.baseRef.refUpdateRule;\n  if (protection !== null && (typeof protection.requiresLinearHistory !== \"boolean\" ||\n      !Array.isArray(protection.requiredStatusCheckContexts))) refuse(\"branch protection unavailable\");\n  const required = (protection?.requiredStatusCheckContexts ?? []).map(context => ({ context }));\n  let linear = protection?.requiresLinearHistory;\n  let opaque = false;\n  for (const rule of collect(\"rulesAfter\", pr.baseRef.rules, p => p.baseRef.rules)) {\n    if (!rule?.type) refuse(\"missing base rule\");\n    if (rule.type === \"REQUIRED_LINEAR_HISTORY\") linear = true;\n    if (rule.type === \"PULL_REQUEST\") {\n      const permitted = rule.parameters?.allowedMergeMethods;\n      if (!Array.isArray(permitted)) refuse(\"missing merge methods\");\n      allowed = allowed.filter(method => permitted.includes(method));\n    }\n    if (rule.type === \"MERGE_QUEUE\") {\n      if (!pr.isMergeQueueEnabled) refuse(\"required queue unavailable\");\n      allowed = allowed.filter(method => method === rule.parameters?.mergeMethod);\n    }\n    if (rule.type === \"REQUIRED_STATUS_CHECKS\") required.push(...rule.parameters.requiredStatusChecks);\n    if ([\"WORKFLOWS\", \"REQUIRED_WORKFLOW_STATUS_CHECKS\", \"CODE_SCANNING\"].includes(rule.type)) opaque = true;\n  }\n  if (linear) allowed = allowed.filter(method => method !== \"MERGE\");\n  if (pr.isMergeQueueEnabled) allowed = allowed.filter(method => method === pr.mergeQueue?.configuration?.mergeMethod);\n  if (!allowed.length) refuse(\"merge policy incompatible with current base\");\n  const entry = pr.mergeQueueEntry;\n  const auto = pr.autoMergeRequest;\n  if (entry !== null && (!pr.isMergeQueueEnabled || entry?.pullRequest?.id !== pr.id || entry.pullRequest.headRefOid !== head ||\n      ![\"QUEUED\", \"AWAITING_CHECKS\", \"MERGEABLE\", \"LOCKED\"].includes(entry.state))) refuse(\"incompatible queue entry\");\n  if (auto !== null && (!auto || (!pr.isMergeQueueEnabled && !allowed.includes(auto.mergeMethod)))) refuse(\"incompatible auto-merge request\");\n  const pending = entry !== null || auto !== null;\n  const events = pr.timelineItems?.nodes;\n  if (!Array.isArray(events) || events.length > 1 || events.some(event => !event?.__typename)) refuse(\"acceptance history unavailable\");\n  const latest = events[0];\n  if (!pending && ([\"AutoMergeDisabledEvent\", \"AutoMergeEnabledEvent\", \"AddedToMergeQueueEvent\"].includes(latest?.__typename) ||\n      (latest?.__typename === \"RemovedFromMergeQueueEvent\" && (!latest.beforeCommit?.oid || latest.beforeCommit.oid === head)))) {\n    refuse(\"GitHub reports loss of merge acceptance\");\n  }\n  return { repo, pr, method: allowed[0], pending, rollup, required, opaque, collect };\n}\nfunction requiredState({ rollup, required, opaque, collect, pr }) {\n  const checks = rollup === null ? [] : collect(\"checksAfter\", rollup.contexts, p => p.commits.nodes[0].commit.statusCheckRollup.contexts);\n  if (rollup && checks.length !== rollup.contexts.totalCount) refuse(\"incomplete check results\");\n  function appId(check) {\n    if (check.checkSuite) return (check.checkSuite.app?.databaseId);\n    const login = check.creator?.login;\n    if (check.creator?.__typename !== \"Bot\" || typeof login !== \"string\" || !/^[a-z0-9-]+(?:\\[bot\\])?$/i.test(login)) return;\n    const slug = login.replace(/\\[bot\\]$/i, \"\");\n    const app = JSON.parse(execFileSync(\"gh\", [\"api\", \"--hostname\", host, \"apps/\" + slug], { encoding: \"utf8\" }));\n    return (app.slug === slug ? app.id : undefined);\n  }\n  let running = false;\n  let unknown = opaque && pr.mergeStateStatus !== \"CLEAN\";\n  for (const check of checks) {\n    if (check?.isRequired === false) continue;\n    if (check?.isRequired !== true) refuse(\"required status unavailable\");\n    const status = check.state ?? (check.status === \"COMPLETED\" ? check.conclusion : check.status);\n    if ([\"FAILURE\", \"ERROR\", \"TIMED_OUT\", \"CANCELLED\", \"ACTION_REQUIRED\", \"STARTUP_FAILURE\", \"STALE\"].includes(status)) return (\"failed\");\n    if ([\"PENDING\", \"EXPECTED\", \"QUEUED\", \"IN_PROGRESS\", \"WAITING\", \"REQUESTED\"].includes(status)) running = true;\n    else if (![\"SUCCESS\", \"SKIPPED\", \"NEUTRAL\"].includes(status)) unknown = true;\n    required = required.filter(({ context, integrationId }) =>\n      context !== (check.name ?? check.context) || (integrationId != null && appId(check) !== integrationId));\n  }\n  if (running) return (\"pending\");\n  return (unknown || required.length ? \"unknown\" : \"passed\");\n}\nconst enqueue = `mutation EnqueueChecked($pr:ID!, $head:GitObjectID!) {\n  enqueuePullRequest(input:{pullRequestId:$pr, expectedHeadOid: $head}) { mergeQueueEntry { id } }\n}`;\nconst merge = `mutation MergeChecked($pr:ID!, $head:GitObjectID!, $method:PullRequestMergeMethod!) {\n  mergePullRequest(input:{pullRequestId:$pr, expectedHeadOid: $head, mergeMethod:$method}) { pullRequest { id } }\n}`;\nlet submitted = false;\nlet accepted = false;\nlet unknown = 0;\nlet unreadable = 0;\nfor (;;) {\n  let observation;\n  try {\n    observation = observe();\n    if (requiredState(observation) === \"failed\") refuse(\"required check failed\");\n    unreadable = 0;\n  } catch {\n    if (++unreadable === 6) refuse(\"GitHub evidence unavailable\");\n    execFileSync(\"sleep\", [\"5\"]);\n    continue;\n  }\n  const { pr, method, pending } = observation;\n  if (pr.isDraft || pr.mergeStateStatus === \"DIRTY\") refuse(\"draft or conflict\");\n  if (pending) {\n    accepted = true;\n    execFileSync(\"sleep\", [\"5\"]);\n    continue;\n  }\n  if (accepted || submitted) refuse(\"merge acceptance lost or submission unconfirmed\");\n  if (pr.mergeStateStatus === \"UNKNOWN\" && ++unknown < 6) {\n    execFileSync(\"sleep\", [\"5\"]);\n    continue;\n  }\n  const eligible = [\"CLEAN\", \"HAS_HOOKS\"].includes(pr.mergeStateStatus) ||\n    (pr.isMergeQueueEnabled && [\"BLOCKED\", \"BEHIND\"].includes(pr.mergeStateStatus));\n  if (!eligible || ![null, \"APPROVED\"].includes(pr.reviewDecision)) refuse(\"merge requirements are outstanding\");\n  const args = [...api, \"-f\", \"pr=\" + pr.id, \"-f\", \"head=\" + head, \"-f\", \"query=\" + (pr.isMergeQueueEnabled ? enqueue : merge)];\n  if (!pr.isMergeQueueEnabled) args.push(\"-f\", \"method=\" + method);\n  submitted = true;\n  spawnSync(\"gh\", args, { stdio: [\"ignore\", \"ignore\", \"inherit\"] });\n}\n' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>' '<merge-action>'";

const mergePullRequestResults = {
  "merged": "The command exited with status zero.",
  "mergeRefused": "The command exited with a nonzero status."
} as const;

const updateLocalDefaultPrompt = "node -e '\nconst { execFileSync, spawnSync } = require(\"node:child_process\");\nconst { randomUUID } = require(\"node:crypto\");\nconst { existsSync } = require(\"node:fs\");\nconst [number, url, repository, base, branch, head] = process.argv.slice(1);\nconst [host, owner, name] = repository.split(\"/\");\nconst repoUrl = \"https://\" + repository;\nconst oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;\nconst baseRef = \"refs/heads/\" + base;\nconst branchRef = \"refs/heads/\" + branch;\nconst remote = \"playbook-local-update-\" + randomUUID();\nconst gitOptions = { encoding: \"utf8\", maxBuffer: 32 * 1024 * 1024,\n  env: { ...process.env, GIT_OPTIONAL_LOCKS: \"0\", GIT_NO_REPLACE_OBJECTS: \"1\", GIT_GRAFT_FILE: \"/dev/null\" } };\nconst gitArgs = args => [\"-c\", \"core.hooksPath=/dev/null\", ...args];\nconst git = (args, input) => execFileSync(\"git\", gitArgs(args), { ...gitOptions, input });\nconst gitResult = args => spawnSync(\"git\", gitArgs(args), gitOptions);\nconst fail = message => { throw new Error(message); };\nconst ancestor = (older, newer) => gitResult([\"merge-base\", \"--is-ancestor\", older, newer]).status === 0;\nfunction github(query, ...fields) {\n  const out = execFileSync(\"gh\", [\"api\", \"graphql\", \"--hostname\", host, \"-f\", \"owner=\" + owner,\n    \"-f\", \"name=\" + name, ...fields, \"-f\", \"query=\" + query], { encoding: \"utf8\" });\n  const response = JSON.parse(out);\n  const repo = response.data?.repository;\n  if (response.errors?.length || repo?.url !== repoUrl) fail(\"GitHub repository could not be verified\");\n  return (repo);\n}\nfunction mergedCommit() {\n  const repo = github(`query($owner:String!, $name:String!, $number:Int!) {\n    repository(owner:$owner, name:$name) {\n      url defaultBranchRef { name }\n      pullRequest(number:$number) {\n        number url state baseRefName headRefName headRefOid headRepository { url } mergeCommit { oid }\n      }\n    }\n  }`, \"-F\", \"number=\" + number);\n  const pr = repo.pullRequest;\n  const merge = pr?.mergeCommit?.oid;\n  if (repo.defaultBranchRef?.name !== base || pr?.number !== Number(number) || pr.url !== url ||\n      pr.state !== \"MERGED\" || pr.baseRefName !== base || pr.headRefName !== branch ||\n      pr.headRepository?.url !== repoUrl || pr.headRefOid !== head || !oid.test(merge) || merge.length !== head.length) {\n    fail(\"GitHub did not confirm the same merged delivery and current default branch\");\n  }\n  return (merge);\n}\nfunction config(key) {\n  const result = gitResult([\"config\", \"--null\", \"--get-all\", key]);\n  if (result.status === 1 && result.stdout === \"\" && result.stderr === \"\") return (undefined);\n  if (result.status !== 0 || !/^[^\\0]+\\0$/.test(result.stdout)) fail(\"ambiguous Git configuration for \" + key);\n  return (result.stdout.slice(0, -1));\n}\nfunction transportForDefault() {\n  const tracking = config(\"branch.\" + base + \".remote\") ?? config(\"branch.\" + branch + \".remote\");\n  const named = git([\"remote\"]).trimEnd().split(\"\\n\");\n  const target = tracking && !named.includes(tracking) ? tracking : tracking ? git([\"remote\", \"get-url\", \"--all\", \"--\", tracking]).slice(0, -1)\n    : repoUrl + \".git\";\n  const paths = [repoUrl, \"ssh://git@\" + repository, \"git@\" + host + \":\" + owner + \"/\" + name];\n  if (!paths.some(path => target.toLowerCase() === path.toLowerCase() || target.toLowerCase() === path.toLowerCase() + \".git\")) fail(\"Git fetch does not resolve to the pinned repository\");\n  const transport = [\"-c\", \"remote.\" + remote + \".url=\" + target];\n  if (target.startsWith(\"https://\")) transport.push(\"-c\", \"http.\" + target + \".followRedirects=false\");\n  if (git([...transport, \"ls-remote\", \"--get-url\", \"--\", remote]) !== target + \"\\n\") {\n    fail(\"Git rewrites the confirmed repository URL\");\n  }\n  return (transport);\n}\nfunction directCommit(ref, allowMissing = false) {\n  if (gitResult([\"symbolic-ref\", \"--quiet\", ref]).status !== 1) fail(\"expected a direct branch ref\");\n  if (allowMissing && gitResult([\"show-ref\", \"--verify\", \"--quiet\", \"--\", ref]).status === 1) return (undefined);\n  const commit = git([\"show-ref\", \"--verify\", \"--hash\", \"--\", ref]).trim();\n  if (!oid.test(commit) || git([\"rev-parse\", \"--verify\", commit + \"^{commit}\"]) !== commit + \"\\n\") {\n    fail(\"could not verify a branch commit\");\n  }\n  return (commit);\n}\nconst worktrees = () => git([\"worktree\", \"list\", \"--porcelain\", \"-z\"]).split(\"\\0\");\nfunction operationInProgress() {\n  return [\"MERGE_HEAD\", \"CHERRY_PICK_HEAD\", \"REVERT_HEAD\", \"rebase-apply\", \"rebase-merge\", \"sequencer\", \"BISECT_START\"]\n    .some(marker => existsSync(git([\"rev-parse\", \"--path-format=absolute\", \"--git-path\", marker]).slice(0, -1)));\n}\nfunction pathAndParents(path) {\n  const parts = path.replace(/\\/$/, \"\").normalize(\"NFC\").toLowerCase().split(\"/\");\n  return (parts.map((_, index) => parts.slice(0, index + 1).join(\"/\")));\n}\nfunction checkWork(from, localBase, target) {\n  const status = git([\"status\", \"--porcelain=v1\", \"-z\", \"--no-renames\", \"--untracked-files=all\", \"--ignored=matching\",\n    \"--ignore-submodules=none\"]).split(\"\\0\").filter(Boolean);\n  const hidden = git([\"ls-files\", \"-v\", \"-z\"]).split(\"\\0\").filter(line => /^[a-zS] /.test(line));\n  const protectedPaths = [...status.map(row => pathAndParents(row.slice(3))),\n    ...hidden.map(row => pathAndParents(row.slice(2)))];\n  const protectedExact = new Set(protectedPaths.map(paths => paths.at(-1)));\n  const protectedPrefixes = new Set(protectedPaths.flat());\n  for (const [before, after] of [[from, localBase], [localBase, target]]) {\n    if (before === after) continue;\n    const changed = git([\"diff-tree\", \"-r\", \"--name-only\", \"--no-renames\", \"--no-relative\", \"-z\", before, after, \"--\"]);\n    for (const path of changed.split(\"\\0\").filter(Boolean)) {\n      const parents = pathAndParents(path);\n      if (protectedPrefixes.has(parents.at(-1)) || parents.some(parent => protectedExact.has(parent))) {\n        fail(\"a checkout or fast-forward would affect a path with local work\");\n      }\n    }\n  }\n}\nfunction update(target) {\n  const checkout = git([\"symbolic-ref\", \"--quiet\", \"HEAD\"]).trim();\n  if (checkout !== baseRef && checkout !== branchRef) fail(\"the active checkout is unrelated to the delivery\");\n  const baseUses = worktrees().filter(row => row === \"branch \" + baseRef).length;\n  if (baseUses !== Number(checkout === baseRef)) fail(\"the default branch is in use by another worktree\");\n  if (operationInProgress()) fail(\"a Git operation is already in progress\");\n  const from = directCommit(checkout);\n  const localBase = checkout === baseRef ? from : directCommit(baseRef, true);\n  const switchTip = localBase ?? target;\n  let finalTip = target;\n  if (localBase && !ancestor(localBase, target)) {\n    if (!ancestor(target, localBase)) fail(\"the local default branch cannot fast-forward to the fetched tip\");\n    finalTip = localBase;\n  }\n  checkWork(from, switchTip, finalTip);\n  if (checkout !== baseRef) {\n    const args = [\"switch\", \"--no-guess\", \"--no-overwrite-ignore\", \"--no-recurse-submodules\"];\n    if (localBase) git([...args, \"--\", base]);\n    else git([...args, \"--no-track\", \"--create\", base, \"--\", target]);\n  }\n  if (git([\"symbolic-ref\", \"--quiet\", \"HEAD\"]) !== baseRef + \"\\n\" || directCommit(baseRef) !== switchTip) {\n    fail(\"the default checkout changed during the update\");\n  }\n  if (finalTip !== switchTip) {\n    git([\"-c\", \"submodule.recurse=false\", \"-c\", \"branch.\" + base + \".mergeOptions=\",\n      \"merge\", \"--ff-only\", \"--no-overwrite-ignore\", \"--no-autostash\", \"--no-edit\", finalTip]);\n  }\n  if (git([\"symbolic-ref\", \"--quiet\", \"HEAD\"]) !== baseRef + \"\\n\" || directCommit(baseRef) !== finalTip) {\n    fail(\"the local default branch did not include the fetched tip\");\n  }\n}\nfunction cleanup(transport) {\n  if (directCommit(branchRef, true) !== head) return;\n  const localBase = directCommit(baseRef);\n  if (!ancestor(head, localBase)) return;\n  const reflog = git([\"reflog\", \"show\", \"--format=%H\", branchRef]).trim().split(\"\\n\").filter(Boolean);\n  if (reflog.some(commit => !oid.test(commit)) ||\n      git([\"rev-list\", \"--max-count=1\", head, ...new Set(reflog), \"--not\", localBase]) !== \"\") return;\n  const remoteHead = gitResult([...transport, \"ls-remote\", \"--exit-code\", \"--refs\", \"--\", remote, branchRef]);\n  if (!(remoteHead.status === 0 && remoteHead.stdout === head + \"\\t\" + branchRef + \"\\n\") &&\n      !(remoteHead.status === 2 && remoteHead.stdout === \"\" && remoteHead.stderr === \"\")) return;\n  const repo = github(`query($owner:String!, $name:String!, $branch:String!) {\n    repository(owner:$owner, name:$name) {\n      url pullRequests(states:OPEN, baseRefName:$branch, first:1) { totalCount }\n    }\n  }`, \"-f\", \"branch=\" + branch);\n  if (repo.pullRequests?.totalCount !== 0) return;\n  if (worktrees().some(row => row === \"branch \" + branchRef || row === \"detached\" || row.startsWith(\"prunable\"))) return;\n  git([\"update-ref\", \"--stdin\"], [\n    \"start\",\n    \"option no-deref\",\n    \"verify \" + baseRef + \" \" + localBase,\n    \"option no-deref\",\n    \"delete \" + branchRef + \" \" + head,\n    \"commit\",\n    \"\",\n  ].join(\"\\n\"));\n  // Only remove configuration for a branch that is still absent.\n  if (!directCommit(branchRef, true)) {\n    const removed = gitResult([\"config\", \"--local\", \"--remove-section\", \"branch.\" + branch]);\n    if (removed.status !== 0 && !removed.stderr.includes(\"no such section\")) fail(\"branch configuration cleanup failed\");\n  }\n}\nif (!/^[1-9][0-9]*$/.test(number) || Number(number) > 2147483647 ||\n    !/^[a-z0-9.-]+\\/[\\w.-]+\\/[\\w.-]+$/i.test(repository) ||\n    url !== repoUrl + \"/pull/\" + number || !base || !branch || base === branch || !oid.test(head)) {\n  console.error(\"PR local update: invalid delivery pins\");\n  process.exit(1);\n}\nlet updated = false;\ntry {\n  for (const ref of [baseRef, branchRef]) git([\"check-ref-format\", ref]);\n  gitOptions.cwd = git([\"rev-parse\", \"--show-toplevel\"]).slice(0, -1);\n  const merge = mergedCommit();\n  const transport = transportForDefault();\n  const advertised = git([...transport, \"ls-remote\", \"--exit-code\", \"--refs\", \"--\", remote, baseRef]);\n  const fetched = advertised.split(\"\\t\")[0];\n  if (!oid.test(fetched) || fetched.length !== head.length || advertised !== fetched + \"\\t\" + baseRef + \"\\n\") {\n    fail(\"Git did not advertise one exact tip for the pinned default branch\");\n  }\n  git([...transport, \"fetch\", \"--no-tags\", \"--no-recurse-submodules\", \"--no-prune\", \"--no-prune-tags\",\n    \"--no-auto-maintenance\", \"--no-write-commit-graph\", \"--no-write-fetch-head\", \"--refmap=\", \"--\",\n    remote, fetched]);\n  if (git([\"rev-parse\", \"--verify\", fetched + \"^{commit}\"]) !== fetched + \"\\n\") fail(\"the fetched tip is not an exact commit\");\n  if (!ancestor(merge, fetched)) fail(\"the fetched default branch does not contain the verified merge\");\n  try {\n    update(fetched);\n    updated = true;\n  } finally {\n    try {\n      cleanup(transport);\n    } catch (error) {\n      console.error(\"PR branch cleanup: \" + error.message);\n    }\n  }\n} catch (error) {\n  console.error(\"PR local update: \" + error.message);\n}\nprocess.exit(updated ? 0 : 1);\n' -- '<pull-request>' '<pull-request-url>' '<pull-request-repository>' '<pull-request-base>' '<delivery-branch>' '<published-head>'";

const updateLocalDefaultResults = {
  "localDefaultUpdated": "The command exited with status zero.",
  "localDefaultNotUpdated": "The command exited with a nonzero status."
} as const;

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type PrInput = Readonly<Record<string, never>>;
export type MergePolicy = 'repository' | 'merge' | 'squash' | 'rebase';
export type MergeAction = MergePolicy | 'confirm-only';
type CompactError = { name: string; message: string };
export type CompletedCodeResult =
  | { playbookId: 'code'; status: 'ok'; output?: JsonValue }
  | { playbookId: 'code'; status: 'aborted' | 'error'; error: CompactError };
export type PrPlaybookOutput =
  | { status: 'merged'; pullRequest: string; pullRequestUrl: string; localDefaultUpdated: boolean }
  | { status: 'not-merged'; reason: 'not-published'; coderOutput: string }
  | { status: 'not-merged'; reason: 'checks-failed'; pullRequest: string; pullRequestUrl: string; coderOutput?: string }
  | { status: 'not-merged'; reason: 'fix-failed'; pullRequest: string; pullRequestUrl: string; childResult: CompletedCodeResult }
  | { status: 'not-merged'; reason: 'fix-not-published'; pullRequest: string; pullRequestUrl: string }
  | { status: 'merge-unconfirmed'; pullRequest: string; pullRequestUrl: string };
export type ResumableStateId = 'openPullRequest' | 'diagnoseChecks';
export type PendingBossQuestion = {
  questionId: ResumableStateId; resumeStateId: ResumableStateId; sourceItem: 'PR-1' | 'PR-40';
  asker: { kind: 'role'; roleId: 'coder' }; question: string;
};
export type PrEvent =
  | { type: 'START_PR'; callerInput: string }
  | { type: 'BOSS_REPLY'; answer: string; questionId?: string }
  | { type: 'BOSS_INTERRUPT'; targetId: JumpableStateId };
type Pins = {
  pullRequest: number | string; pullRequestUrl: string; pullRequestRepository: string;
  pullRequestBase: string; deliveryBranch: string; publishedHead: string;
};
type QuestionOutput = { guard: 'needsBossReply'; question: string };
type OpeningOutput =
  | (Pins & { guard: 'opened'; coderOutput: string; mergePolicy: MergePolicy })
  | (Pins & { guard: 'reportedMerged'; coderOutput: string })
  | { guard: 'notPublished'; coderOutput: string };
type DiagnosisOutput = { [Guard in 'reportedMerged' | 'actionable' | 'waitAgain' | 'blocked']: { guard: Guard; coderOutput: string } }['reportedMerged' | 'actionable' | 'waitAgain' | 'blocked'];
export type PlayerOutput = OpeningOutput | DiagnosisOutput | QuestionOutput;
export type PlayerInput = {
  stateId: ResumableStateId; sourceItem: 'PR-1' | 'PR-40'; role: 'coder'; prompt: string;
  result: Readonly<Record<string, string>>; callerInput: string;
  openingReport?: string; originalEvaluatedRevision?: string; pullRequest?: string;
  pullRequestUrl?: string; pullRequestRepository?: string; pullRequestBase?: string;
  deliveryBranch?: string; publishedHead?: string; repairHistory?: string;
  pendingBossQuestion?: PendingBossQuestion; bossReply?: string;
};
export type PlaybookInput = { stateId: 'fixChecks'; sourceItem?: string; playbookId: 'code'; text: string };
export type PlaybookOutput = JsonValue | undefined;
export type ScriptInput = { stateId: ScriptStateId; sourceItem: string; command: string; result: Readonly<Record<string, string>> };
export type ScriptOutput = { [Guard in 'checksPassed' | 'fixPublished' | 'merged' | 'localDefaultUpdated' | 'checksFailed' | 'fixNotPublished' | 'mergeRefused' | 'localDefaultNotUpdated']: { guard: Guard; exitStatus: number } }['checksPassed' | 'fixPublished' | 'merged' | 'localDefaultUpdated' | 'checksFailed' | 'fixNotPublished' | 'mergeRefused' | 'localDefaultNotUpdated'];
type RepairHistoryEntry = { publishedHead: string; diagnosis: string; finalEvaluatedRevision: string };
export type PrContext = {
  callerInput?: string; openingReport?: string; originalEvaluatedRevision?: string;
  pullRequest?: string; pullRequestUrl?: string; pullRequestRepository?: string;
  pullRequestBase?: string; deliveryBranch?: string; publishedHead?: string; mergePolicy?: MergePolicy;
  waitedHead?: string; diagnosis?: string; reviewedFixHead?: string; mergeAction?: MergeAction;
  repairHistory: readonly RepairHistoryEntry[]; mergeConfirmed?: boolean;
  retainedFailure?: 'checksFailed' | 'fixFailed' | 'fixNotPublished';
  childResult?: CompletedCodeResult; coderOutput?: string;
  pendingBossQuestion?: PendingBossQuestion; bossReply?: string;
  lastResult?: JsonValue; lastError?: JsonValue; terminalOutput?: PrPlaybookOutput;
};
type ScriptStateId = 'waitForChecks' | 'publishFix' | 'waitForFixChecks' | 'mergePullRequest' | 'updateLocalDefault';
type JumpableStateId = ResumableStateId | ScriptStateId | 'ready' | 'failed';
export const concurrentRoleSets: readonly (readonly string[])[] = [];
const needsBossReply = "The acting agent's prose surfaces a clarifying question for Boss that the agent cannot answer alone. Output shall include `question: <verbatim question text from the acting agent's prose>`.";
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const nonblank = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const policy = (value: unknown): value is MergePolicy => ['repository', 'merge', 'squash', 'rebase'].includes(value as string);
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isJsonValue(value: unknown, path = new Set<object>()): value is JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || path.has(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    if (proto !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) return false;
    const length = Object.getOwnPropertyDescriptor(value, 'length');
    if (!length || length.enumerable || length.configurable || !('value' in length) || length.value !== value.length) return false;
    path.add(value);
    for (let i = 0; i < value.length; i++) {
      const d = Object.getOwnPropertyDescriptor(value, String(i));
      if (!d || !d.enumerable || !('value' in d) || !isJsonValue(d.value, path)) { path.delete(value); return false; }
    }
    path.delete(value); return true;
  }
  if (proto !== Object.prototype && proto !== null) return false;
  path.add(value);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') { path.delete(value); return false; }
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !d.enumerable || !('value' in d) || !isJsonValue(d.value, path)) { path.delete(value); return false; }
  }
  path.delete(value); return true;
}
function outputOf(event: unknown): unknown { return record(event) ? event.output : undefined; }
function errorOf(event: unknown): unknown { return record(event) ? event.error : undefined; }
function normalError(error: unknown): JsonValue {
  if (error instanceof Error) return { name: error.name, message: error.message, ...(typeof error.stack === 'string' ? { stack: error.stack } : {}) };
  return { name: 'Error', message: typeof error === 'string' ? error : 'Malformed actor output or control error.' };
}
export function authoredChildResult(error: unknown, expectedPlaybookId: string): PlaybookCallResult | undefined {
  if (!(error instanceof Error)) return undefined;
  try {
    const result = validatePlaybookCallResult((error as Error & { result?: unknown }).result, expectedPlaybookId);
    return result.status !== 'ok' || result.terminal?.kind === 'failure' ? result : undefined;
  } catch { return undefined; }
}
function normalizeNumber(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 && value <= 2147483647 ? String(value) : undefined;
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) return undefined;
  const n = Number(value); return Number.isInteger(n) && n > 0 && n <= 2147483647 ? String(n) : undefined;
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function opening(event: unknown, guard: 'opened' | 'reportedMerged'): boolean {
  const out = outputOf(event);
  return record(out) && isJsonValue(out) && exactKeys(out, ['guard', 'coderOutput', 'pullRequest', 'pullRequestUrl', 'pullRequestRepository', 'pullRequestBase', 'deliveryBranch', 'publishedHead', ...(guard === 'opened' ? ['mergePolicy'] : [])]) && out.guard === guard && normalizeNumber(out.pullRequest) !== undefined &&
    nonblank(out.coderOutput) && nonblank(out.pullRequestUrl) && nonblank(out.pullRequestBase) && nonblank(out.deliveryBranch) &&
    typeof out.pullRequestRepository === 'string' && /^[^\s/]+\/[^\s/]+\/[^\s/]+$/.test(out.pullRequestRepository) &&
    typeof out.publishedHead === 'string' && oid.test(out.publishedHead) && (guard !== 'opened' || policy(out.mergePolicy));
}
function playerGuard(event: unknown, guard: string): boolean {
  const out = outputOf(event);
  return record(out) && isJsonValue(out) && exactKeys(out, ['guard', guard === 'needsBossReply' ? 'question' : 'coderOutput']) && out.guard === guard && nonblank(guard === 'needsBossReply' ? out.question : out.coderOutput);
}
function scriptGuard(event: unknown, guard: string, success: boolean): boolean {
  const out = outputOf(event);
  return record(out) && isJsonValue(out) && exactKeys(out, ['guard', 'exitStatus']) && out.guard === guard && typeof out.exitStatus === 'number' &&
    Number.isInteger(out.exitStatus) && out.exitStatus >= 0 && (success ? out.exitStatus === 0 : out.exitStatus !== 0);
}
function cleanReply(context: PrContext): PrContext {
  const { pendingBossQuestion: _q, bossReply: _a, ...rest } = context;
  return rest;
}
function validPins(context: PrContext): boolean {
  return typeof context.pullRequest === 'string' && normalizeNumber(context.pullRequest) === context.pullRequest && nonblank(context.pullRequestUrl) &&
    typeof context.pullRequestRepository === 'string' && /^[^\s/]+\/[^\s/]+\/[^\s/]+$/.test(context.pullRequestRepository) && nonblank(context.pullRequestBase) && nonblank(context.deliveryBranch) &&
    typeof context.publishedHead === 'string' && oid.test(context.publishedHead);
}
function hasDiagnosisContext(context: PrContext): boolean {
  return validPins(context) && nonblank(context.callerInput) && nonblank(context.openingReport) && typeof context.originalEvaluatedRevision === 'string' && oid.test(context.originalEvaluatedRevision);
}
function enterable(context: PrContext, id: JumpableStateId): boolean {
  switch (id) {
    case 'ready': case 'failed': return true;
    case 'openPullRequest': return nonblank(context.callerInput);
    case 'diagnoseChecks': return hasDiagnosisContext(context);
    case 'waitForChecks': case 'waitForFixChecks': return validPins(context) && policy(context.mergePolicy);
    case 'publishFix': return hasDiagnosisContext(context) && nonblank(context.diagnosis) && typeof context.reviewedFixHead === 'string' && oid.test(context.reviewedFixHead) && context.reviewedFixHead !== context.publishedHead;
    case 'mergePullRequest': return validPins(context) && (context.mergeAction === 'confirm-only' || policy(context.mergeAction));
    case 'updateLocalDefault': return validPins(context) && context.mergeConfirmed === true;
  }
}
function bossInterrupts(ids: readonly JumpableStateId[]) {
  return ids.map(id => ({
    guard: ({ context, event }: { context: PrContext; event: PrEvent }) => event.type === 'BOSS_INTERRUPT' && event.targetId === id && enterable(context, id),
    target: '#' + id, reenter: true, actions: 'clearBossReplyContext' as const,
  }));
}
function matchingQuestion(value: unknown, id: ResumableStateId): value is PendingBossQuestion {
  return record(value) && isJsonValue(value) && value.resumeStateId === id && value.questionId === id &&
    exactKeys(value, ['questionId', 'resumeStateId', 'sourceItem', 'asker', 'question']) &&
    value.sourceItem === (id === 'openPullRequest' ? 'PR-1' : 'PR-40') && nonblank(value.question) &&
    record(value.asker) && exactKeys(value.asker, ['kind', 'roleId']) && value.asker.kind === 'role' && value.asker.roleId === 'coder';
}
function resumableStates(ids: readonly ResumableStateId[]) {
  return ids.map(id => ({
    guard: ({ context, event }: { context: PrContext; event: PrEvent }) => event.type === 'BOSS_REPLY' && nonblank(event.answer) &&
      matchingQuestion(context.pendingBossQuestion, id) &&
      (event.questionId === undefined || event.questionId === id) && enterable(context, id),
    target: '#' + id, actions: 'rememberBossReply' as const,
  }));
}
function setPendingBossQuestion(context: PrContext, event: unknown, stateId: ResumableStateId): PrContext {
  const out = outputOf(event) as QuestionOutput;
  return { ...cleanReply(context), pendingBossQuestion: { questionId: stateId, resumeStateId: stateId,
    sourceItem: stateId === 'openPullRequest' ? 'PR-1' : 'PR-40', asker: { kind: 'role', roleId: 'coder' }, question: out.question } };
}
export function bindScript(template: string, values: Readonly<Record<string, string | undefined>>): string {
  return template.replace(/'<([^<>]+)>'/g, (word, key: string) => {
    const value = values[key];
    if (value === undefined) return word;
    if (value.includes('\0')) return "''";
    return "'" + value.replace(/'/g, "'\\''") + "'";
  });
}
function bindings(context: PrContext): Readonly<Record<string, string | undefined>> {
  return { 'pull-request': context.pullRequest, 'pull-request-url': context.pullRequestUrl,
    'pull-request-repository': context.pullRequestRepository, 'pull-request-base': context.pullRequestBase,
    'delivery-branch': context.deliveryBranch, 'published-head': context.publishedHead,
    'merge-policy': context.mergePolicy, 'merge-action': context.mergeAction, 'reviewed-fix-head': context.reviewedFixHead,
    'final-evaluated-revision': context.reviewedFixHead };
}
function scriptInput(context: PrContext, stateId: ScriptStateId, sourceItem: string, template: string, result: Readonly<Record<string, string>>): ScriptInput {
  return { stateId, sourceItem, command: bindScript(template, bindings(context)), result };
}
function playerInput(context: PrContext, stateId: ResumableStateId): PlayerInput {
  const diagnosis = stateId === 'diagnoseChecks';
  return { stateId, role: 'coder', sourceItem: diagnosis ? 'PR-40' : 'PR-1',
    prompt: diagnosis ? diagnoseChecksPrompt : openPullRequestPrompt,
    result: { ...(diagnosis ? diagnoseChecksResults : openPullRequestResults), needsBossReply },
    callerInput: context.callerInput!,
    ...(diagnosis ? {
      openingReport: context.openingReport!, originalEvaluatedRevision: context.originalEvaluatedRevision!,
      pullRequest: context.pullRequest!, pullRequestUrl: context.pullRequestUrl!, pullRequestRepository: context.pullRequestRepository!,
      pullRequestBase: context.pullRequestBase!, deliveryBranch: context.deliveryBranch!, publishedHead: context.publishedHead!,
      repairHistory: JSON.stringify(context.repairHistory),
    } : {}),
    ...(matchingQuestion(context.pendingBossQuestion, stateId) ? { pendingBossQuestion: context.pendingBossQuestion } : {}),
    ...(matchingQuestion(context.pendingBossQuestion, stateId) && context.bossReply !== undefined ? { bossReply: context.bossReply } : {}),
  };
}
function codeText(context: PrContext): string {
  const values: Readonly<Record<string, string | undefined>> = { ...bindings(context),
    'caller-input': context.callerInput, 'opening-report': context.openingReport,
    'original-evaluated-revision': context.originalEvaluatedRevision, 'repair-history': JSON.stringify(context.repairHistory), diagnosis: context.diagnosis };
  return fixChecksPrompt.split('\n').flatMap(line => {
    const match = line.match(/^> (.*)<([^<>]+)>(.*)$/);
    if (!match) return [line];
    const value = values[match[2]];
    if (value === undefined || value === '') return [];
    return value.split('\n').map((part, i) => '> ' + (i === 0 ? match[1] : '') + part + (i === 0 ? match[3] : ''));
  }).join('\n');
}
function isCleanCode(context: PrContext, event: unknown): boolean {
  const out = outputOf(event);
  return isJsonValue(out) && record(out) && Object.keys(out).length === 4 && out.status === 'complete' && out.allReviewsPassed === true &&
    typeof out.lastCodeCommit === 'string' && oid.test(out.lastCodeCommit) && typeof out.finalEvaluatedRevision === 'string' && oid.test(out.finalEvaluatedRevision) && out.finalEvaluatedRevision !== context.publishedHead;
}
function completedCode(event: unknown): CompletedCodeResult {
  const output = outputOf(event);
  return { playbookId: 'code', status: 'ok', ...(output === undefined ? {} : { output: output as JsonValue }) };
}
function rejectedCode(error: unknown): CompletedCodeResult {
  const result = authoredChildResult(error, 'code')!;
  if (result.status === 'ok') return { playbookId: 'code', status: 'ok', ...(result.output === undefined ? {} : { output: result.output as JsonValue }) };
  const e = result.error;
  return { playbookId: 'code', status: result.status, error: e ? { name: e.name, message: e.message } : { name: 'AbortError', message: 'The child call was aborted.' } };
}
function prDelivery(outcome: 'opened' | 'reportedMerged' | 'fixPublished' | 'merged') {
  const meaning = { opened: 'PR opening reported and accepted', reportedMerged: 'Merge reported, awaiting confirmation', fixPublished: 'Repaired PR head confirmed', merged: 'Pull request merged' }[outcome];
  return { type: 'playbook.deliveryMilestone', params: {
    key: 'pr', meaning, complete: outcome === 'merged',
    identifiers: ['pullRequest', 'pullRequestUrl', 'pullRequestRepository', 'pullRequestBase', 'deliveryBranch', 'publishedHead'].map(name => ({ name, from: 'context', path: [name] })),
    ...(outcome === 'fixPublished' || outcome === 'merged' ? { scriptExit: 0 } : {}),
  } } as const;
}
function accepted(source: ResumableStateId, target: string, acceptedOutcome: string) {
  return { type: 'playbook.acceptedOutcome', params: { source, target, acceptedOutcome } } as const;
}
function stateMeta(stateId: string, description: string, extra: { role?: 'coder'; terminal?: 'success' | 'failure' } = {}) {
  return { playbook: { stateId, description, ...extra } };
}

// XState assign merges partial records; this adapter replaces context immutably so
// optional question and stale delivery fields can be absent rather than undefined.
function replaceContext(update: (args: { context: PrContext; event: PrEvent }) => PrContext) {
  const action = assign<PrContext, PrEvent, undefined, PrEvent, never>(({ context }) => context);
  type Snapshot = { context: PrContext };
  type Resolver = (scope: unknown, snapshot: Snapshot, args: { event: PrEvent }, params: unknown, action: unknown) => [Snapshot, unknown, unknown];
  const resolve = (action as unknown as { resolve: Resolver }).resolve;
  return Object.assign(action, {
    resolve(...args: Parameters<Resolver>): ReturnType<Resolver> {
      const resolved = resolve(...args);
      return [{ ...resolved[0], context: update({ context: args[1].context, event: args[2].event }) }, resolved[1], resolved[2]];
    },
  });
}

const machineSetup = setup({
  types: {
    context: {} as PrContext,
    events: {} as PrEvent,
    input: {} as PrInput,
    output: {} as PrPlaybookOutput,
  },
  actors: {
    player: fromPromise<PlayerOutput, PlayerInput>(async () => { throw new Error('player actor must be provided by the runner'); }),
    playbook: fromPromise<PlaybookOutput, PlaybookInput>(async () => { throw new Error('playbook actor must be provided by the runner'); }),
    script: fromPromise<ScriptOutput, ScriptInput>(async () => { throw new Error('script actor must be provided by the runner'); }),
  },
  actions: {
    'playbook.acceptedOutcome': (_args, _params: { source: string; target: string; acceptedOutcome: string }) => undefined,
    'playbook.deliveryMilestone': (_args, _params: JsonValue) => undefined,
    startPr: replaceContext(({ context, event }) => event.type === 'START_PR' ? { callerInput: event.callerInput, repairHistory: [] } : context),
    clearPreConfirmationContext: replaceContext(({ context }) => {
      const { mergeAction: _action, retainedFailure: _failure, ...rest } = context;
      if (context.retainedFailure === 'fixFailed') {
        const { childResult: _child, ...withoutFailurePayload } = rest;
        return withoutFailurePayload;
      }
      return rest;
    }),
    clearBossReplyContext: replaceContext(({ context }) => cleanReply(context)),
    rememberBossReply: replaceContext(({ context, event }) => event.type === 'BOSS_REPLY' ? { ...context, bossReply: event.answer } : context),
    askOpeningQuestion: replaceContext(({ context, event }) => setPendingBossQuestion(context, event, 'openPullRequest')),
    askDiagnosisQuestion: replaceContext(({ context, event }) => setPendingBossQuestion(context, event, 'diagnoseChecks')),
    rememberError: replaceContext(({ context, event }) => ({ ...cleanReply(context), lastError: normalError(errorOf(event) ?? 'Malformed actor output.') })),
    rememberMalformedReply: replaceContext(({ context }) => ({ ...cleanReply(context), lastError: { name: 'Error', message: 'Invalid Boss reply.' } })),
    rememberOpening: replaceContext(({ context, event }) => {
      const out = outputOf(event) as Pins & { coderOutput: string; guard: 'opened' | 'reportedMerged'; mergePolicy?: MergePolicy };
      const { mergePolicy: _oldPolicy, mergeAction: _oldAction, retainedFailure: _failure, childResult: _child, terminalOutput: _terminal, mergeConfirmed: _confirmed, reviewedFixHead: _reviewed, ...rest } = cleanReply(context);
      return { ...rest, pullRequest: normalizeNumber(out.pullRequest)!, pullRequestUrl: out.pullRequestUrl,
        pullRequestRepository: out.pullRequestRepository, pullRequestBase: out.pullRequestBase, deliveryBranch: out.deliveryBranch,
        publishedHead: out.publishedHead, originalEvaluatedRevision: out.publishedHead, openingReport: out.coderOutput,
        coderOutput: out.coderOutput, lastResult: out as unknown as JsonValue,
        ...(out.guard === 'opened' ? { mergePolicy: out.mergePolicy! } : { mergeAction: 'confirm-only' as const }),
      };
    }),
    rememberNotPublished: replaceContext(({ context, event }) => {
      const out = outputOf(event) as { coderOutput: string };
      return { ...cleanReply(context), coderOutput: out.coderOutput, terminalOutput: { status: 'not-merged' as const, reason: 'not-published' as const, coderOutput: out.coderOutput } };
    }),
    rememberDiagnosis: replaceContext(({ context, event }) => {
      const out = outputOf(event) as { coderOutput: string };
      return { ...cleanReply(context), diagnosis: out.coderOutput, coderOutput: out.coderOutput, lastResult: out as unknown as JsonValue };
    }),
    recordWait: replaceContext(({ context }) => ({ ...cleanReply(context), waitedHead: context.publishedHead! })),
    retainChecksFailed: replaceContext(({ context }) => {
      const { childResult: _child, ...rest } = cleanReply(context);
      return { ...rest, retainedFailure: 'checksFailed' as const, mergeAction: 'confirm-only' as const };
    }),
    confirmationOnly: replaceContext(({ context }) => {
      const { retainedFailure: _failure, childResult: _child, ...rest } = cleanReply(context);
      return { ...rest, mergeAction: 'confirm-only' as const };
    }),
    mergeWithPolicy: replaceContext(({ context }) => {
      const { retainedFailure: _failure, childResult: _child, ...rest } = cleanReply(context);
      return { ...rest, mergeAction: context.mergePolicy! };
    }),
    rememberCleanCode: assign(({ context, event }) => {
      const out = outputOf(event) as { finalEvaluatedRevision: string };
      return { ...context, reviewedFixHead: out.finalEvaluatedRevision, childResult: completedCode(event) };
    }),
    retainInsufficientCode: assign(({ context, event }) => ({ ...context, retainedFailure: 'fixFailed' as const,
      childResult: completedCode(event), mergeAction: 'confirm-only' as const })),
    retainRejectedCode: assign(({ context, event }) => ({ ...context, retainedFailure: 'fixFailed' as const,
      childResult: rejectedCode(errorOf(event)), mergeAction: 'confirm-only' as const })),
    fixPublished: assign(({ context }) => ({ ...context, publishedHead: context.reviewedFixHead!,
      repairHistory: [...context.repairHistory, { publishedHead: context.publishedHead!, diagnosis: context.diagnosis!, finalEvaluatedRevision: context.reviewedFixHead! }] })),
    retainUnpublishedFix: replaceContext(({ context }) => {
      const { childResult: _child, ...rest } = context;
      return { ...rest, retainedFailure: 'fixNotPublished' as const, mergeAction: 'confirm-only' as const };
    }),
    confirmMerge: replaceContext(({ context }) => {
      const { retainedFailure: _failure, childResult: _child, ...rest } = context;
      return { ...rest, mergeConfirmed: true };
    }),
    finishChecksFailed: assign(({ context }) => ({ terminalOutput: { status: 'not-merged' as const, reason: 'checks-failed' as const,
      pullRequest: context.pullRequest!, pullRequestUrl: context.pullRequestUrl!, ...(context.diagnosis === undefined ? {} : { coderOutput: context.diagnosis }) } })),
    finishFixFailed: assign(({ context }) => ({ terminalOutput: { status: 'not-merged' as const, reason: 'fix-failed' as const,
      pullRequest: context.pullRequest!, pullRequestUrl: context.pullRequestUrl!, childResult: context.childResult! } })),
    finishFixNotPublished: assign(({ context }) => ({ terminalOutput: { status: 'not-merged' as const, reason: 'fix-not-published' as const,
      pullRequest: context.pullRequest!, pullRequestUrl: context.pullRequestUrl! } })),
    finishMergeUnconfirmed: assign(({ context }) => ({ terminalOutput: { status: 'merge-unconfirmed' as const,
      pullRequest: context.pullRequest!, pullRequestUrl: context.pullRequestUrl! } })),
    finishMergedUpdated: assign(({ context }) => ({ terminalOutput: { status: 'merged' as const,
      pullRequest: context.pullRequest!, pullRequestUrl: context.pullRequestUrl!, localDefaultUpdated: true } })),
    finishMergedNotUpdated: assign(({ context }) => ({ terminalOutput: { status: 'merged' as const,
      pullRequest: context.pullRequest!, pullRequestUrl: context.pullRequestUrl!, localDefaultUpdated: false } })),
  },
});

export const prMachine = machineSetup.createMachine({
  id: 'pr', description: 'Deliver a reviewed branch through a GitHub pull request and confirm its exact merge.',
  initial: 'ready',
  context: () => ({ repairHistory: [] }),
  output: ({ context }) => context.terminalOutput!,
  on: { BOSS_INTERRUPT: bossInterrupts(['ready', 'openPullRequest', 'waitForChecks', 'diagnoseChecks', 'publishFix', 'waitForFixChecks', 'mergePullRequest', 'updateLocalDefault', 'failed']) },
  states: {
    ready: {
      id: 'ready', description: 'Ready to receive a pull request delivery request.', tags: 'playbook.parked',
      meta: stateMeta('ready', 'Ready to receive a pull request delivery request.'),
      on: { START_PR: [
        { guard: ({ event }) => nonblank(event.callerInput), target: 'openPullRequest', actions: 'startPr' },
        { target: 'failed', actions: 'rememberError' },
      ] },
    },
    openPullRequest: {
      id: 'openPullRequest', description: 'Identify or publish the reviewed delivery on GitHub.', tags: 'playbook.busy',
      entry: 'clearPreConfirmationContext',
      meta: stateMeta('openPullRequest', 'Identify or publish the reviewed delivery on GitHub.', { role: 'coder' }),
      invoke: { src: 'player', input: ({ context }) => playerInput(context, 'openPullRequest'),
        onDone: [
          { guard: ({ event }) => opening(event, 'opened'), target: 'waitForChecks', actions: [accepted('openPullRequest', 'waitForChecks', 'opened'), 'rememberOpening', prDelivery('opened')] },
          { guard: ({ event }) => opening(event, 'reportedMerged'), target: 'mergePullRequest', actions: [accepted('openPullRequest', 'mergePullRequest', 'reportedMerged'), 'rememberOpening', prDelivery('reportedMerged')] },
          { guard: ({ event }) => playerGuard(event, 'notPublished'), target: 'notPublished', actions: [accepted('openPullRequest', 'notPublished', 'notPublished'), 'rememberNotPublished'] },
          { guard: ({ event }) => playerGuard(event, 'needsBossReply'), target: 'awaitBossReply', actions: [accepted('openPullRequest', 'awaitBossReply', 'needsBossReply'), 'askOpeningQuestion'] },
          { target: 'failed', actions: 'rememberError' },
        ], onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    waitForChecks: {
      id: 'waitForChecks', description: 'Observe checks and eligible merge acceptance for the pinned delivery.', tags: 'playbook.busy',
      entry: 'clearPreConfirmationContext',
      meta: stateMeta('waitForChecks', 'Observe checks and eligible merge acceptance for the pinned delivery.'),
      invoke: { src: 'script', input: ({ context }) => scriptInput(context, 'waitForChecks', 'PR-2', waitForChecksPrompt, waitForChecksResults),
        onDone: [
          { guard: ({ event }) => scriptGuard(event, 'checksPassed', true), target: 'mergePullRequest', actions: 'mergeWithPolicy' },
          { guard: ({ event }) => scriptGuard(event, 'checksFailed', false), target: 'diagnoseChecks' },
          { target: 'failed', actions: 'rememberError' },
        ], onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    diagnoseChecks: {
      id: 'diagnoseChecks', description: 'Diagnose failed check observation on the pinned published head.', tags: 'playbook.busy',
      entry: 'clearPreConfirmationContext',
      meta: stateMeta('diagnoseChecks', 'Diagnose failed check observation on the pinned published head.', { role: 'coder' }),
      invoke: { src: 'player', input: ({ context }) => playerInput(context, 'diagnoseChecks'),
        onDone: [
          { guard: ({ event }) => playerGuard(event, 'reportedMerged'), target: 'mergePullRequest', actions: [accepted('diagnoseChecks', 'mergePullRequest', 'reportedMerged'), 'rememberDiagnosis', 'confirmationOnly'] },
          { guard: ({ event }) => playerGuard(event, 'actionable'), target: 'fixChecks', actions: [accepted('diagnoseChecks', 'fixChecks', 'actionable'), 'rememberDiagnosis'] },
          { guard: ({ context, event }) => playerGuard(event, 'waitAgain') && context.waitedHead !== context.publishedHead, target: 'waitForChecks', actions: [accepted('diagnoseChecks', 'waitForChecks', 'waitAgain'), 'rememberDiagnosis', 'recordWait'] },
          { guard: ({ context, event }) => playerGuard(event, 'waitAgain') && context.waitedHead === context.publishedHead, target: 'mergePullRequest', actions: [accepted('diagnoseChecks', 'mergePullRequest', 'waitAgain'), 'rememberDiagnosis', 'retainChecksFailed'] },
          { guard: ({ event }) => playerGuard(event, 'blocked'), target: 'mergePullRequest', actions: [accepted('diagnoseChecks', 'mergePullRequest', 'blocked'), 'rememberDiagnosis', 'retainChecksFailed'] },
          { guard: ({ event }) => playerGuard(event, 'needsBossReply'), target: 'awaitBossReply', actions: [accepted('diagnoseChecks', 'awaitBossReply', 'needsBossReply'), 'askDiagnosisQuestion'] },
          { target: 'failed', actions: 'rememberError' },
        ], onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    fixChecks: {
      id: 'fixChecks', description: 'Call CODE to repair the supported repository cause.', tags: 'playbook.suspended',
      entry: 'clearPreConfirmationContext',
      meta: stateMeta('fixChecks', 'Call CODE to repair the supported repository cause.'),
      invoke: { src: 'playbook', input: ({ context }): PlaybookInput => ({ stateId: 'fixChecks', sourceItem: 'PR-3', playbookId: 'code', text: codeText(context) }),
        onDone: [
          { guard: ({ context, event }) => isCleanCode(context, event), target: 'publishFix', actions: 'rememberCleanCode' },
          { guard: ({ event }) => outputOf(event) === undefined || isJsonValue(outputOf(event)), target: 'mergePullRequest', actions: 'retainInsufficientCode' },
        ],
        onError: [
          { guard: ({ event }) => authoredChildResult(errorOf(event), 'code') !== undefined, target: 'mergePullRequest', actions: 'retainRejectedCode' },
          { target: 'failed', actions: 'rememberError' },
        ],
      },
    },
    publishFix: {
      id: 'publishFix', description: 'Publish and confirm the exact independently reviewed repaired revision.', tags: 'playbook.busy',
      entry: 'clearPreConfirmationContext',
      meta: stateMeta('publishFix', 'Publish and confirm the exact independently reviewed repaired revision.'),
      invoke: { src: 'script', input: ({ context }) => scriptInput(context, 'publishFix', 'PR-4', publishFixPrompt, publishFixResults),
        onDone: [
          { guard: ({ event }) => scriptGuard(event, 'fixPublished', true), target: 'waitForFixChecks', actions: ['fixPublished', prDelivery('fixPublished')] },
          { guard: ({ event }) => scriptGuard(event, 'fixNotPublished', false), target: 'mergePullRequest', actions: 'retainUnpublishedFix' },
          { target: 'failed', actions: 'rememberError' },
        ], onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    waitForFixChecks: {
      id: 'waitForFixChecks', description: 'Observe checks and eligible merge acceptance for the repaired published head.', tags: 'playbook.busy',
      entry: 'clearPreConfirmationContext',
      meta: stateMeta('waitForFixChecks', 'Observe checks and eligible merge acceptance for the repaired published head.'),
      invoke: { src: 'script', input: ({ context }) => scriptInput(context, 'waitForFixChecks', 'PR-5', waitForFixChecksPrompt, waitForFixChecksResults),
        onDone: [
          { guard: ({ event }) => scriptGuard(event, 'checksPassed', true), target: 'mergePullRequest', actions: 'mergeWithPolicy' },
          { guard: ({ event }) => scriptGuard(event, 'checksFailed', false), target: 'diagnoseChecks' },
          { target: 'failed', actions: 'rememberError' },
        ], onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    mergePullRequest: {
      id: 'mergePullRequest', description: 'Confirm the exact merge, submitting only under the retained merge action.', tags: 'playbook.busy',
      meta: stateMeta('mergePullRequest', 'Confirm the exact merge, submitting only under the retained merge action.'),
      invoke: { src: 'script', input: ({ context }) => scriptInput(context, 'mergePullRequest', 'PR-6', mergePullRequestPrompt, mergePullRequestResults),
        onDone: [
          { guard: ({ event }) => scriptGuard(event, 'merged', true), target: 'updateLocalDefault', actions: ['confirmMerge', prDelivery('merged')] },
          { guard: ({ context, event }) => scriptGuard(event, 'mergeRefused', false) && context.retainedFailure === 'checksFailed', target: 'checksFailed', actions: 'finishChecksFailed' },
          { guard: ({ context, event }) => scriptGuard(event, 'mergeRefused', false) && context.retainedFailure === 'fixFailed', target: 'fixFailed', actions: 'finishFixFailed' },
          { guard: ({ context, event }) => scriptGuard(event, 'mergeRefused', false) && context.retainedFailure === 'fixNotPublished', target: 'fixNotPublished', actions: 'finishFixNotPublished' },
          { guard: ({ context, event }) => scriptGuard(event, 'mergeRefused', false) && context.retainedFailure === undefined, target: 'mergeUnconfirmed', actions: 'finishMergeUnconfirmed' },
          { target: 'failed', actions: 'rememberError' },
        ], onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    updateLocalDefault: {
      id: 'updateLocalDefault', description: 'Safely update the local default branch after exact merge confirmation.', tags: 'playbook.busy',
      meta: stateMeta('updateLocalDefault', 'Safely update the local default branch after exact merge confirmation.'),
      invoke: { src: 'script', input: ({ context }) => scriptInput(context, 'updateLocalDefault', 'PR-7', updateLocalDefaultPrompt, updateLocalDefaultResults),
        onDone: [
          { guard: ({ event }) => scriptGuard(event, 'localDefaultUpdated', true), target: 'mergedLocalUpdated', actions: 'finishMergedUpdated' },
          { guard: ({ event }) => scriptGuard(event, 'localDefaultNotUpdated', false), target: 'mergedLocalNotUpdated', actions: 'finishMergedNotUpdated' },
          { target: 'failed', actions: 'rememberError' },
        ], onError: { target: 'failed', actions: 'rememberError' },
      },
    },
    awaitBossReply: {
      id: 'awaitBossReply', description: "Waiting for Boss to answer the acting agent's question.", tags: 'playbook.parked',
      meta: stateMeta('awaitBossReply', "Waiting for Boss to answer the acting agent's question."),
      on: {
        BOSS_REPLY: [...resumableStates(['openPullRequest', 'diagnoseChecks']), { target: 'failed', actions: 'rememberMalformedReply' }],
        START_PR: [
          { guard: ({ event }) => nonblank(event.callerInput), target: 'openPullRequest', actions: 'startPr' },
          { target: 'failed', actions: 'rememberError' },
        ],
      },
    },
    failed: {
      id: 'failed', description: 'The workflow is parked after a control-plane or malformed-result failure.', tags: 'playbook.parked',
      meta: stateMeta('failed', 'The workflow is parked after a control-plane or malformed-result failure.'),
      on: { START_PR: [
        { guard: ({ event }) => nonblank(event.callerInput), target: 'openPullRequest', actions: 'startPr' },
        { target: 'failed', actions: 'rememberError' },
      ] },
    },
    notPublished: { id: 'notPublished', type: 'final', description: 'Publication was refused or could not be confirmed.', meta: stateMeta('notPublished', 'Publication was refused or could not be confirmed.', { terminal: 'failure' }) },
    checksFailed: { id: 'checksFailed', type: 'final', description: 'Check diagnosis stopped delivery and the exact merge was not confirmed.', meta: stateMeta('checksFailed', 'Check diagnosis stopped delivery and the exact merge was not confirmed.', { terminal: 'failure' }) },
    fixFailed: { id: 'fixFailed', type: 'final', description: 'CODE did not establish clean repair success and the exact merge was not confirmed.', meta: stateMeta('fixFailed', 'CODE did not establish clean repair success and the exact merge was not confirmed.', { terminal: 'failure' }) },
    fixNotPublished: { id: 'fixNotPublished', type: 'final', description: 'The repaired revision was not confirmed published and the exact merge was not confirmed.', meta: stateMeta('fixNotPublished', 'The repaired revision was not confirmed published and the exact merge was not confirmed.', { terminal: 'failure' }) },
    mergeUnconfirmed: { id: 'mergeUnconfirmed', type: 'final', description: 'The exact pull request merge was not confirmed.', meta: stateMeta('mergeUnconfirmed', 'The exact pull request merge was not confirmed.', { terminal: 'failure' }) },
    mergedLocalUpdated: { id: 'mergedLocalUpdated', type: 'final', description: 'The exact pull request merged and the local default branch was updated.', meta: stateMeta('mergedLocalUpdated', 'The exact pull request merged and the local default branch was updated.', { terminal: 'success' }) },
    mergedLocalNotUpdated: { id: 'mergedLocalNotUpdated', type: 'final', description: 'The exact pull request merged but the local default update was not confirmed.', meta: stateMeta('mergedLocalNotUpdated', 'The exact pull request merged but the local default update was not confirmed.', { terminal: 'success' }) },
  },
});

export default prMachine;
