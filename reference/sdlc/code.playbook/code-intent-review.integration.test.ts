// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Deterministic provider boundary with maintained workflows, host and Git effects.

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { createEvent, type AgentAdapter, type AgentEvent, type AgentOptions } from '@sublang/cligent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assign, createMachine, type DoneActorEvent } from 'xstate';
import type { ReviewOutput } from '../../review/playbooks/review/review.playbook/review.fsm.js';
import type { PlaybookTraceEvent } from '../../../src/runtime.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import { codeMachine } from '../../code/playbooks/code/code.playbook/code.fsm.js';
import codeEntry from '../../code/playbooks/code/code.playbook/code.registry.js';
import branchEntry from '../../branch/playbooks/branch/branch.playbook/branch.registry.js';
import decideEntry from '../../decide/playbooks/decide/decide.playbook/decide.registry.js';
import prEntry from '../../pr/playbooks/pr/pr.playbook/pr.registry.js';
import { reviewMachine } from '../../review/playbooks/review/review.playbook/review.fsm.js';
import reviewEntry from '../../review/playbooks/review/review.playbook/review.registry.js';
import { loadLaunchPlan } from './bin/launch-config.js';
import { executionConfigFromPlan } from './bin/run.js';
import { setupDeliveryRemote } from './fixtures/dev-delivery-github.mjs';
import { assertPlaybookCaptainShellSnapshot, type PlaybookCaptainFrameSnapshot, type PlaybookCaptainRegistryEntry } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
import { openSessionHost, type SessionHostController } from './session-host.js';
import { stateOf } from './test-support/machine-items.js';

// Steps are told apart by the item they carry out.
const FIRST_PHASE = stateOf(codeMachine, 'code-1');
const TASK_PHASE = stateOf(codeMachine, 'code-2');
const INTENT_REVIEW = stateOf(codeMachine, 'code-3');
const FIRST_REVIEW = stateOf(reviewMachine, 'review-1');
const FIX = stateOf(reviewMachine, 'review-2');
const FIX_REVIEW = stateOf(reviewMachine, 'review-3');
const REBUTTAL_REVIEW = stateOf(reviewMachine, 'review-4');
const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
  (await exec('git', ['-c', 'commit.gpgsign=false', ...args], { cwd })).stdout.trim();
afterEach(() => vi.unstubAllEnvs());
type Scenario = keyof typeof TASK_REQUESTS | 'pass' | 'restore' | 'transport-failed' | 'malformed-child' | 'record-maintenance'
  | 'standalone-verification' | 'requested-ir-verification' | 'design-corrections' | 'standalone-follow-up'
  | 'standalone-follow-up-boss-reply' | 'dev-incident';
const COMPLETED_IR = 'specs/intents/001-completed.md';
const COMPLETED_IR_TEXT = `# IR-001: Completed Work

## Status

Coder work complete; owner acceptance pending.

## Intent

Deliver the requested fixture behavior.

## Deliverables

- [x] Implement the requested behavior.

## Tasks

1. Implement the requested behavior.

## Verification

Completed Coder work is recorded in the fixture baseline.
`;
const AWAIT_ONE_REVIEW = 'The earlier phases of this request await the one REVIEW after the last requested task.';
const IR_REQUIREMENT = 'Create or continue an IR for this change, even for a single task.';
const GREETING_REQUEST = 'Add a greeting for the recipient in my local edit to recipient.txt.';
const GREETING_IR = 'specs/intents/041-greeting.md';
const GREETING_TASK = 'Task 1: add the greeting for the approved recipient.';
const GREETING_CHECK = 'node check-greeting.cjs greeting';
const NEWLINE_CHECK = 'node check-greeting.cjs newline';
const NEWLINE_PROCEDURE = 'Verify that the greeting ends with exactly one newline.';
const GREETING_IR_TEXT = `# IR-041: Recipient Greeting

## Status

In progress.

## Intent

Add the greeting for Boss's approved recipient.

## Deliverables

- [ ] Add the greeting.

## Tasks

1. [ ] Add the greeting for the approved recipient.

## Verification

- Run \`${GREETING_CHECK}\`.
- ${NEWLINE_PROCEDURE}
`;
const GREETING_CHECK_SCRIPT = `const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const read = (path) => readFileSync(path, 'utf8');
const greeting = read('greeting.txt');
if (process.argv[2] === 'newline') {
  assert.ok(greeting.endsWith('\\n') && !greeting.endsWith('\\n\\n'));
} else {
  assert.equal(greeting, read('prefix.txt').trim() + ', ' + read('recipient.txt').trim() + '!\\n');
}
`;
const EXPECTED_GREETING_RUNS = [
  `${GREETING_CHECK} exited 0 in the working tree with Boss’s unrelated prefix edit. That execution was excluded.`,
  `${GREETING_CHECK} exited 1 on the first staged candidate.`,
  `${GREETING_CHECK} exited 0 after the fix, on the staged inputs.`,
  `${NEWLINE_PROCEDURE} ${NEWLINE_CHECK} exited 0 on the staged inputs.`,
];
const EXISTING_IR = 'specs/intents/040-reviewed-feature.md';
const TARGET_TEXT = 'owner-approved synthetic target\n';
const TARGET_CHECK_CODE = `require('node:assert/strict').equal(require('node:fs').readFileSync('target.txt', 'utf8'), ${JSON.stringify(TARGET_TEXT)})`;
const TARGET_CHECK = `node -e ${JSON.stringify(TARGET_CHECK_CODE)}`;
const FEATURE_CHECK = 'node check-feature.cjs';
const FEATURE_CHECK_SCRIPT = `const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
assert.ok(readFileSync('feature.txt', 'utf8').endsWith(readFileSync('feature-ending.txt', 'utf8')));
`;
const FEATURE_FINDING = 'The committed feature says Draft instead of Ready, contrary to the original intent.';
const VERIFY_ON_COMMIT_INPUTS = 'Count a passing run only when the check and its repository inputs match the intended commit.';
const VERIFY_PROSE_CHECKS = 'execute every test named in Verification, including prose procedures and assertions.';
const EXISTING_IR_TEXT = `# IR-040: Reviewed Feature

## Status

In progress.

## Intent

Implement the feature and record the approved target.

## Deliverables

- [ ] Implement the feature and record its target.

## Tasks

1. [ ] Implement the reviewed feature.
2. [ ] Record the approved local target.

## Verification

- Verify that target.txt contains the approved target.
`;
const VERIFIED_IR_TEXT = EXISTING_IR_TEXT.replace(
  'Verify that target.txt contains the approved target.',
  `Run \`${TARGET_CHECK}\`.\n- Run \`${FEATURE_CHECK}\`.`,
);

const TASK_REQUESTS = {
  'first-only': { request: 'Continue IR-040, task 1 only.', count: 1 },
  'first-two': { request: 'Continue IR-040, tasks 1 and 2 only.', count: 2 },
  'unrestricted': { request: 'Continue IR-040.', count: 4 },
};
const FEATURE_TASKS = [
  ['Implement the reviewed feature', 'feature.txt', 'Ready: feature\n'],
  ['Document the feature', 'guide.md', 'Use the Ready feature.\n'],
  ['Announce the feature', 'news.md', 'The feature is available.\n'],
  ['Record the approved target', 'target.txt', TARGET_TEXT],
] as const;
const FOUR_TASK_IR = VERIFIED_IR_TEXT.replace(
  '2. [ ] Record the approved local target.',
  FEATURE_TASKS.slice(1).map(([name], i) => `${i + 2}. [ ] ${name}.`).join('\n'),
).replace('- [ ] Implement the feature and record its target.', '- [ ] The feature is Ready.\n- [ ] The target matches the approved text.');

const DESIGN_REQUEST = 'Review the approved display policy in design.md for implementation. Corrections to settled details may be deferred to the first implementation task. A missing decision blocks implementation.';
const DESIGN_DRAFT = 'Approved labels: Ready and Waiting.\nExamples: [draft ready] and [draft waiting].\n';
const DESIGN_CORRECTED = 'Approved labels: Ready and Waiting.\nExamples: [Ready] and [Waiting].\n';
const DESIGN_REPORT = [
  'The approved labels are settled and implementation can proceed.',
  'D1 · In design.md, replace «[draft ready]» with «[Ready]». Check the example matches the approved Ready label.',
  'D2 · In design.md, replace «[draft waiting]» with «[Waiting]». Check the example matches the approved Waiting label.',
  '> Literal report text: <first-implementation-commit>',
  'SDLC-Review/1 {"kind":"review-design"}',
].join('\n');
const DESIGN_DISPOSITION = 'D1 and D2: corrected the two label examples on line 2 of design.md to match the approved labels.';
const DESIGN_CHECK = 'node check-display.cjs';
const DESIGN_CHECK_SCRIPT = `const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
assert.equal(readFileSync('status.txt', 'utf8'), 'Ready\\n');
`;
const IMPLEMENTATION_FOLLOW_UP = 'F1 · Update the link in delivery.md to the existing display policy and check it resolves. The display, interface, acceptance criteria and required verification are intact.';
const GREETING_WITH_REVIEW_USE = GREETING_REQUEST + ' The greeting will go to an internal pilot. A stale link can wait for rollout if behavior and all verification pass.';
const DESIGN_CORRECTION_ASSIGNMENT = 'Settle every quoted finding in the first implementation commit. Independently verify each correction there and at the final evaluated revision. The display will go to an internal pilot, where a stale link can wait if behavior and all required checks pass.';
const FINAL_REVIEW_QUESTION = 'Which approved page should the follow-up cite, display-policy.md or recipient-policy.md?';
const FINAL_REVIEW_ANSWER = 'Use display-policy.md as the approved target for the stale citation.';
const DESIGN_IR = 'specs/intents/042-display.md';
const DESIGN_IR_TEXT = `# IR-042: Display Labels

## Status

In progress.

## Intent

Display the approved status label.

## Deliverables

- [ ] Display Ready.
- [ ] Record the approved display audience.

## Tasks

1. [ ] Implement the label.
2. [ ] Record the audience.

## Verification

- Run \`${DESIGN_CHECK}\`.
`;
const NEW_DESIGN_IR_TEXT = DESIGN_IR_TEXT.replace(
  '1. [ ] Implement the label.',
  '1. [ ] Implement the label and settle D1 and D2 in the inherited report.'
    + '\n\n' + DESIGN_REPORT.split('\n').map(line => `   ${line}`).join('\n'),
);

interface DesignCase {
  path: 'new-ir' | 'direct' | 'existing-ir';
  review: 'clean' | 'conditional' | 'conditional-clean-only' | 'reversed' | 'missing-report' | 'extra-field';
  restore?: true;
}

interface DesignEvidence extends DesignCase {
  assessment?: ReviewOutput;
  designRounds: number;
  implementationReport?: string;
}

const INCIDENT_IR = 'specs/intents/043-implement-design.md';
const INCIDENT_CHECK = 'node check-incident.cjs';
const INCIDENT_CHECK_RESULT = `${INCIDENT_CHECK} exited 0 on the staged inputs.`;
const INCIDENT_DRAFT_PATH = 'design.md';
const INCIDENT_APPENDIX_PATH = 'review-appendix.md';
const AUTHORIZED_DELIVERY_PATH = 'delivery-brief.md';
const AUTHORIZED_DELIVERY = 'The delivery includes the design, its corrections, the implementation, and verification.\n';
const CI_STATUS_PATH = 'ci-status.txt';
const CI_READY = 'approved\n';
const CI_PENDING = 'pending\n';
const REPAIR_CHECK = 'node check-ci.cjs';
const MISSING_REPAIR_CHECK = `V1 · No passing ${REPAIR_CHECK} evidence for the repaired candidate. The repair modifies ${CI_STATUS_PATH}, so the earlier verification does not establish that result.`;
const NARROW_REVIEW_REQUEST = 'Review only the final verification note commit for faithful transcription of the passing result. Report any discrepancy in that note.';
const NARROW_VERIFICATION = 'Confirmed the committed delivery brief lists the approved scope.';
const STALE_CLOSE_RULE = '[[delivered-runs-4](delivered-runs.md#delivered-runs-4)]';
const CLOSE_ELIGIBILITY_RULE = '[[playbook-captain-62](playbook-captain.md#playbook-captain-62)]';
const UNTESTABLE_ADOPTION_CLAUSE = 'Adoption acceptance shall reject a semantic change presented under the same identifier.';
const OBSERVABLE_ADOPTION_CASES = [
  'Accept v1 when both definitions declare the supported identifier.',
  'Leave v1 unadopted when neither definition declares it.',
  'Refuse v1 when only one definition declares it or the identifiers differ.',
].join('\n');
const DELIVERY_CITATION = 'See [delivery rules](old-policy.md).';
const MISSING_DELIVERY_RECORD = 'F0 · Document the approved delivery destination.';
const DELIVERY_FOLLOW_UP = 'F1 · Replace delivery.md’s old-policy.md link with policy.md and check that the target resolves. Behavior, interfaces, acceptance criteria, and required verification are intact.';

const INCIDENTS = {
  citations: {
    name: 'Playbook DR-117',
    roundCounts: [12, 3, 1],
    draft: [
      `The investigation reports whether the host currently offers close ${STALE_CLOSE_RULE}.`,
      `If delivery is proved, recommend closing when eligible ${STALE_CLOSE_RULE}.`,
    ].join('\n'),
    correction: [
      `The investigation reports whether the host currently offers close ${CLOSE_ELIGIBILITY_RULE}.`,
      `If delivery is proved, recommend closing when eligible ${CLOSE_ELIGIBILITY_RULE}.`,
    ].join('\n'),
    finding: '16 · The close eligibility citations in troubleshooting-8 and troubleshooting-13 point to delivered-runs-4, which states admission. CODE should point both to playbook-captain-62 and compare the cited rule to each sentence.',
    disposition: 'Finding 16: corrected both close eligibility citations in design.md, lines 1–2. Both now point to the item that states close eligibility.',
  },
  adoption: {
    name: 'SLC DR-069',
    roundCounts: [4, 1, 1],
    draft: UNTESTABLE_ADOPTION_CLAUSE,
    correction: OBSERVABLE_ADOPTION_CASES,
    finding: '6 · The self-hosting-22 semantic-change clause has no observable test result. CODE should replace it with accepted, unadopted, and refused outcomes for concrete definition pairs and check all three cases.',
    disposition: 'Finding 6: replaced the untestable clause in design.md, lines 1–3, with observable accepted, unadopted, and refused definition-pair outcomes.',
  },
} as const;

type IncidentCase = {
  incident: keyof typeof INCIDENTS;
  route: 'local' | 'pr';
  outcome: 'clean' | 'follow-up' | 'mixed-blocker' | 'unclassified' | 'disputed' | 'unverified-repair' | 'narrow-review';
};

interface IncidentEvidence extends IncidentCase {
  designReviews: number;
  designDispositions: number;
  designCommits: string[];
  implementationDispositions: number;
  base: string;
  branchBase: string;
  deliveryScope?: string;
  deliveryObservations?: ReturnType<ReturnType<typeof setupDeliveryRemote>['events']>;
  implementationEvidence?: { revision: string; tree: string; commitPaths: string[]; corrections: string[] };
  repair?: { revision: string; reviewRounds: number; dispositions: number };
  narrowAssessment?: ReviewOutput;
}

interface Evidence {
  cwd: string; scenario: Scenario; marker: string; baselineCount: number;
  taskCommits: string[]; reviewRevision?: string;
  coderPrompts: string[]; allCoderPrompts: string[]; reviewerPrompts: string[];
  verifiedTree?: string; finalCoderOutput?: string;
  intentCheckRuns: { check: 'feature' | 'target'; tree?: string; exitCode: number }[];
  reviewers: number; subsequentCalls: number; records: any[];
  design?: DesignEvidence;
  incident?: IncidentEvidence;
  github?: ReturnType<typeof setupDeliveryRemote>;
}

function workflowTrace(evidence: Evidence, playbookId: string, type: string) {
  return evidence.records
    .filter(r => r.type === 'captain_telemetry' && r.topic === 'playbook.trace')
    .map(r => r.payload)
    .filter(r => r.playbookId === playbookId && r.type === type)
    .map(r => r.payload);
}

function codeTrace(evidence: Evidence, type: string) {
  return workflowTrace(evidence, 'code', type);
}

function codeTerminal(evidence: Evidence) {
  return codeTrace(evidence, 'boss.input.settled').find(r => r.outcome === 'terminal');
}

/** The player exchanges of a workflow, in order, with the outcome each was given. */
function exchangesOf(evidence: Evidence, playbookId: string): { stateId: string; roleId: string; playerId: string; finalText: string; outcome?: string }[] {
  const exchanges: ReturnType<typeof exchangesOf> = [];
  for (const { type, topic, payload: event } of evidence.records) {
    if (type !== 'captain_telemetry' || topic !== 'playbook.trace' || event.playbookId !== playbookId) continue;
    if (event.type === 'player.call.finished') {
      const { stateId, roleId, playerId, finalText } = event.payload;
      exchanges.push({ stateId, roleId, playerId, finalText });
    }
    if (event.type === 'outcome.accepted') {
      exchanges.findLast(({ stateId }) => stateId === event.payload.source)!.outcome = event.payload.acceptedOutcome;
    }
  }
  return exchanges;
}

/** The cumulative scope CODE gives REVIEW: from the commit it began on to the one its check passed. */
async function reviewScope(evidence: Evidence, commits = evidence.taskCommits) {
  const base = await git(evidence.cwd, 'rev-parse', `${commits[0]}^`);
  return `Review scope: all requested work, including the commits after ${base} up to ${commits.at(-1)}, and the resulting repository state.`;
}

function lastBossReply(evidence: Evidence): string {
  return evidence.records.filter(({ type }) => type === 'captain_reply').at(-1)?.text;
}

async function commitTask(evidence: Evidence, files: Record<string, string>, message: string) {
  for (const [name, text] of Object.entries(files)) await writeFile(join(evidence.cwd, name), text);
  await git(evidence.cwd, 'add', ...Object.keys(files));
  await commitPhase(evidence, message);
}

async function commitPhase(evidence: Evidence, message: string) {
  await git(evidence.cwd, 'commit', '-qm', message);
  evidence.taskCommits.push(await git(evidence.cwd, 'rev-parse', 'HEAD'));
}

async function stagedSnapshot(cwd: string) {
  const snapshot = await mkdtemp(join(dirname(cwd), 'verification-inputs-'));
  await git(cwd, 'checkout-index', '--all', `--prefix=${snapshot}${sep}`);
  return snapshot;
}

async function runCheck(cwd: string, ...args: string[]) {
  try {
    await exec(process.execPath, args, { cwd });
    return 0;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number') {
      return error.code;
    }
    throw error;
  }
}

async function runIntentCheck(evidence: Evidence, check: 'feature' | 'target', inputs: 'staged' | 'worktree' = 'staged') {
  const { cwd } = evidence;
  const tree = inputs === 'staged' ? await git(cwd, 'write-tree') : undefined;
  const snapshot = inputs === 'staged' ? await stagedSnapshot(cwd) : cwd;
  const args = check === 'feature' ? ['check-feature.cjs'] : ['-e', TARGET_CHECK_CODE];
  const exitCode = await runCheck(snapshot, ...args);
  evidence.intentCheckRuns.push({ check, tree, exitCode });
  return exitCode;
}

async function verifyReviewFix(evidence: Evidence) {
  const { cwd } = evidence;
  const featurePath = join(cwd, 'feature.txt');
  // The unrelated local ending accepts a typo that fails with the committed ending.
  await writeFile(featurePath, 'Ready: typo\n');
  await git(cwd, 'add', 'feature.txt');
  const dirty = await runIntentCheck(evidence, 'feature', 'worktree');
  const failed = await runIntentCheck(evidence, 'feature');
  expect([dirty, failed]).toEqual([0, 1]);

  await writeFile(featurePath, 'Ready: feature\n');
  await git(cwd, 'add', 'feature.txt');
  const passed = await runIntentCheck(evidence, 'feature');
  expect(passed).toBe(0);
  const verification = [
    `Verification for IR-040 (${EXISTING_IR}).`,
    `${FEATURE_CHECK} exited ${dirty} in the worktree with the unrelated ending edit. Excluded that run.`,
    `${FEATURE_CHECK} exited ${failed} on the first staged review-fix candidate.`,
    `${FEATURE_CHECK} exited ${passed} on the staged review-fix inputs.`,
    `Carried the passing ${TARGET_CHECK} result from ${evidence.taskCommits.at(-1)} because its inputs are unchanged.`,
  ].join('\n');
  await git(cwd, 'commit', '-qm', `fix: mark the approved feature ready\n\n${verification}`);
  return `Accepted and fixed the material finding in one review-fix commit.\n\n${verification}`;
}

async function implementGreeting(evidence: Evidence, useIr: boolean) {
  const { cwd } = evidence;
  if (useIr) {
    expect(await readFile(join(cwd, GREETING_IR), 'utf8')).toBe(GREETING_IR_TEXT);
    await writeFile(join(cwd, GREETING_IR), GREETING_IR_TEXT.replaceAll('[ ]', '[x]'));
    await git(cwd, 'add', GREETING_IR);
  }
  const greetingPath = join(cwd, 'greeting.txt');
  await writeFile(greetingPath, 'Bonjour, Ada!\n');
  await git(cwd, 'add', 'greeting.txt', 'recipient.txt');
  // Boss's unrelated prefix edit would give this broken greeting a false pass.
  const dirty = await runCheck(cwd, 'check-greeting.cjs', 'greeting');
  expect(dirty).toBe(0);
  const firstCandidate = await stagedSnapshot(cwd);
  const before = await runCheck(firstCandidate, 'check-greeting.cjs', 'greeting');
  expect(before).toBe(1);

  await writeFile(greetingPath, 'Hello, Ada!\n');
  await git(cwd, 'add', 'greeting.txt');
  evidence.verifiedTree = await git(cwd, 'write-tree');
  const verifiedCandidate = await stagedSnapshot(cwd);
  const after = await runCheck(verifiedCandidate, 'check-greeting.cjs', 'greeting');
  const newline = await runCheck(verifiedCandidate, 'check-greeting.cjs', 'newline');
  expect([after, newline]).toEqual([0, 0]);
  const verification = [
    `${GREETING_CHECK} exited ${dirty} in the working tree with Boss’s unrelated prefix edit. That execution was excluded.`,
    `${GREETING_CHECK} exited ${before} on the first staged candidate.`,
    `${GREETING_CHECK} exited ${after} after the fix, on the staged inputs.`,
    `${NEWLINE_PROCEDURE} ${NEWLINE_CHECK} exited ${newline} on the staged inputs.`,
  ].join('\n');
  const change = 'Add a greeting and carry Boss’s existing recipient.txt edit.';
  const task = useIr ? `Completed final task 1 of IR-041 (${GREETING_IR}).\n\n` : '';
  await commitPhase(evidence, `feat: add greeting for approved recipient\n\n${task}${change}\n\n${verification}`);
  evidence.finalCoderOutput = `${task}${change}\n\n${verification}\n\nCommitted as ${evidence.taskCommits.at(-1)}.`;
  return evidence.finalCoderOutput;
}

async function scriptDesignCorrections(evidence: Evidence, design: DesignEvidence, body: string, prompt: string, model?: string) {
  const { cwd } = evidence;
  if (design.assessment === undefined) {
    expect(evidence.taskCommits).toEqual([]);
    if (model === 'synthetic-reviewer') {
      design.designRounds++;
      evidence.marker = ['FINDINGS', 'FINDINGS', 'READY'][design.designRounds - 1];
      return [
        'The design notes omit the agreed locale and audience. Record both before CODE can proceed.',
        'The locale is recorded. Record the agreed audience before CODE can proceed.',
        DESIGN_REPORT,
      ][design.designRounds - 1];
    }
    expect(body).toMatch(/^Accept or rebut each finding/);
    const notes = design.designRounds === 1 ? 'Locale: en-US.' : 'Locale: en-US. Audience: internal.';
    await writeFile(join(cwd, 'design-notes.md'), `${notes}\n`);
    await git(cwd, 'add', 'design-notes.md');
    await git(cwd, 'commit', '-qm', `docs: record design decision ${design.designRounds}`);
    evidence.marker = 'FIXED';
    return `Committed the agreed design metadata. ${notes}`;
  }

  const usesIr = design.path !== 'direct';
  const conditional = design.review === 'conditional' || design.review === 'conditional-clean-only';
  const firstCommitIndex = design.path === 'new-ir' ? 1 : 0;
  const firstImplementationCommit = evidence.taskCommits[firstCommitIndex];

  if (model === 'synthetic-reviewer') {
    evidence.reviewers++;
    evidence.reviewerPrompts.push(prompt);
    expect(evidence.taskCommits).toHaveLength(usesIr ? firstCommitIndex + 2 : 1);
    expect(prompt).toContain(DESIGN_CORRECTION_ASSIGNMENT);
    expect(prompt).toContain(await reviewScope(evidence));
    for (const line of DESIGN_REPORT.split('\n')) expect(prompt).toContain(line);
    const head = await git(cwd, 'rev-parse', 'HEAD');
    evidence.reviewRevision = head;
    expect(await git(cwd, 'show', `${firstImplementationCommit}:design.md`)).toBe(DESIGN_CORRECTED.trim());
    expect(await git(cwd, 'show', '-s', '--format=%B', firstImplementationCommit)).toContain(DESIGN_DISPOSITION);
    expect(await git(cwd, 'show', `${head}:design.md`)).toBe(design.review === 'reversed'
      ? DESIGN_CORRECTED.replace('[Waiting].', '[draft waiting].').trim()
      : DESIGN_CORRECTED.trim());
    expect(await runCheck(cwd, 'check-display.cjs')).toBe(0);
    if (design.review === 'reversed') {
      evidence.marker = 'FINDINGS';
      return `D2 held at ${firstImplementationCommit} and was reversed at ${head}. This blocks delivery.`;
    }
    const proof = `Independently verified D1 and D2 against their recorded dispositions and tree at ${firstImplementationCommit}, and against the tree and passing verification at ${head}.`;
    if (conditional) {
      if (evidence.reviewers === 1) {
        evidence.marker = 'FINDINGS';
        return `${proof}\nF0 · Add the approved audience to the delivery notes.\n${IMPLEMENTATION_FOLLOW_UP}`;
      }
      expect(await git(cwd, 'show', `${head}:delivery.md`)).toContain('Audience: internal.');
      evidence.marker = 'READY';
      design.implementationReport = `${proof}\nF0 is fixed. The internal pilot can proceed. Resolve the stale link before rollout.\n${IMPLEMENTATION_FOLLOW_UP}`;
      return design.implementationReport;
    }
    evidence.marker = 'CLEAN';
    return `${proof} No unsettled findings remain.`;
  }
  if (body.startsWith('Accept or rebut each finding')) {
    expect(prompt).toContain(DESIGN_CORRECTION_ASSIGNMENT);
    expect(prompt).toContain(await reviewScope(evidence));
    for (const line of DESIGN_REPORT.split('\n')) expect(prompt).toContain(line);
    if (conditional && evidence.reviewers === 1) {
      await writeFile(join(cwd, 'delivery.md'), 'Audience: internal. See [policy](old-policy.md).\n');
      await git(cwd, 'add', 'delivery.md');
      await git(cwd, 'commit', '-qm', 'docs: name the agreed delivery audience');
      evidence.marker = 'FIXED';
      return `F0 fixed in delivery.md. ${DESIGN_CHECK} remains passing on unchanged inputs. F1 remains an open follow-up.`;
    }
    evidence.marker = 'REJECTED';
    return 'I reject the remaining item and made no commit.';
  }

  const initialPhase = body.startsWith('First determine whether');
  if (!initialPhase) {
    expect(prompt).toContain('Implement exactly its next unfinished task');
    evidence.subsequentCalls++;
  }
  evidence.coderPrompts.push(prompt);
  expect(evidence.reviewers).toBe(0);
  expect(prompt).toContain(DESIGN_CORRECTION_ASSIGNMENT);
  for (const line of DESIGN_REPORT.split('\n')) expect(prompt).toContain(line);

  if (initialPhase && design.path === 'new-ir') {
    await commitTask(evidence, { [DESIGN_IR]: NEW_DESIGN_IR_TEXT }, 'docs: plan the label and inherit D1 and D2');
    evidence.marker = 'DESIGN_IR';
    return 'Created IR-042 and assigned both inherited findings to its first implementation task.';
  }

  const irText = design.path === 'new-ir' ? NEW_DESIGN_IR_TEXT : DESIGN_IR_TEXT;
  if (firstImplementationCommit === undefined) {
    expect(await git(cwd, 'show', 'HEAD:design.md')).toBe(DESIGN_DRAFT.trim());
    if (usesIr) {
      expect(await readFile(join(cwd, DESIGN_IR), 'utf8')).toBe(irText);
    }
    const files = { 'status.txt': 'Ready\n', 'design.md': DESIGN_CORRECTED };
    for (const [name, value] of Object.entries(files)) await writeFile(join(cwd, name), value);
    if (usesIr) await writeFile(join(cwd, DESIGN_IR), irText.replace('1. [ ]', '1. [x]'));
    await git(cwd, 'add', ...Object.keys(files), ...(usesIr ? [DESIGN_IR] : []));
    expect(await runCheck(await stagedSnapshot(cwd), 'check-display.cjs')).toBe(0);
    const verification = `${DESIGN_CHECK} exited 0 on the staged inputs.`;
    await commitPhase(evidence, `feat: display the approved Ready label\n\n${DESIGN_DISPOSITION}\n${verification}`);
    evidence.marker = usesIr ? 'DESIGN_FIRST' : 'DIRECT';
    return `Implemented the Ready label. ${DESIGN_DISPOSITION} ${verification}${usesIr ? ' IR-042 task 2 remains.' : ''}`;
  }

  if (design.restore && !prompt.includes('Boss ⟶')) {
    evidence.marker = 'QUESTION';
    return 'Boss question: Which approved display audience should task 2 record?';
  }
  if (design.restore) expect(prompt).toContain('Use the internal display audience.');
  await writeFile(join(cwd, DESIGN_IR), irText.replaceAll('[ ]', '[x]'));
  await writeFile(join(cwd, 'audience.txt'), 'internal\n');
  if (design.review === 'reversed') {
    await writeFile(join(cwd, 'design.md'), DESIGN_CORRECTED.replace('[Waiting].', '[draft waiting].'));
  }
  await git(cwd, 'add', DESIGN_IR, 'audience.txt', 'design.md');
  expect(await runCheck(await stagedSnapshot(cwd), 'check-display.cjs')).toBe(0);
  const verification = `${DESIGN_CHECK} exited 0 on the staged inputs.`;
  await commitPhase(evidence, `docs: record the display audience\n\nFinal task of IR-042 (${DESIGN_IR}).\n${verification}`);
  evidence.marker = 'DESIGN_FINAL';
  return `Completed final IR-042 task 2. ${verification}`;
}

function incidentBlocker({ outcome }: IncidentCase): string | undefined {
  switch (outcome) {
    case 'mixed-blocker':
      return 'B1 · The design allows closing without proved delivery, contradicting the required eligibility gate. Resolve the decision before implementation.';
    case 'unclassified':
      return 'B1 · The design accepts the completion contract from an incompatible producer and linker pair.';
    case 'disputed':
      return 'B1 · The design still accepts an incompatible producer and linker pair. Matching runtime ABI does not prove matching controller contracts. This blocks implementation.';
  }
}

function incidentRequest(incident: IncidentCase) {
  const request = `Implement the ${INCIDENTS[incident.incident].name} design`;
  return incident.route === 'pr'
    ? `${request}. Include the committed ${AUTHORIZED_DELIVERY_PATH} change.`
    : `${request} locally.`;
}

/** The scope DEV gave CODE, checked for what it must cover. Its wording is DEV's own. */
function incidentDeliveryScope(incident: IncidentEvidence, text = incident.deliveryScope!) {
  const [scope] = /Delivery scope: .*/.exec(text)!;
  expect(scope).toContain('entire authorized change');
  if (incident.route === 'pr') expect(scope).toContain('merge base with the planned target');
  for (const commit of [incident.designCommits[0], incident.designCommits.at(-1)!]) expect(scope).toContain(commit);
  return scope;
}

function appendixHeading(number: number) {
  return `Approved appendix ${number}`;
}

function incidentDesignFile(incident: IncidentCase, count: number): string {
  const design = INCIDENTS[incident.incident];
  const incompatibleRule = incident.incident === 'citations'
    ? 'The host shall also allow closing before delivery is proved.'
    : 'Adoption shall accept different producer and linker contracts if the runtime ABI matches.';
  return [
    design.draft,
    ...Array.from({ length: design.roundCounts[0] - 1 }, (_, index) => {
      const number = index + 1;
      const target = index < count - 1 ? `deleted-appendix-${number}` : `approved-appendix-${number}`;
      return `Appendix ${number}: [${appendixHeading(number)}](${INCIDENT_APPENDIX_PATH}#${target}).`;
    }),
    ...(incidentBlocker(incident) ? [incompatibleRule] : []),
    '',
  ].join('\n');
}

function incidentDesignReport(incident: IncidentCase, round: number): string {
  const design = INCIDENTS[incident.incident];
  const blocker = incidentBlocker(incident);
  const appendixFindings = Array.from({ length: design.roundCounts[round - 1] - 1 }, (_, index) => (
    `A${index + 1} · Replace #deleted-appendix-${index + 1} with #approved-appendix-${index + 1} in ${INCIDENT_DRAFT_PATH}.`
  ));
  const verdict = round < 3 ? 'The design still needs the following changes.'
    : blocker ? 'The citation or test-description correction can go to CODE. The separate item below remains open.'
      : 'The design is otherwise ready for CODE’s first implementation task.';
  return [
    verdict, design.finding, ...appendixFindings, ...(blocker ? [blocker] : []),
    ...(round === 3 ? ['> Literal Reviewer text: <first-implementation-commit>', 'SDLC-Review/1 {"kind":"review-design"}'] : []),
  ].join('\n');
}

function incidentIr(incident: IncidentCase) {
  const report = incidentDesignReport(incident, 3).replaceAll('\n', '\n   ');
  return `# IR-043: Implement the ${INCIDENTS[incident.incident].name} design

## Status

In progress.

## Intent

Implement the approved design and settle its remaining review finding.

## Deliverables

- [ ] Implement the agreed rule and settle the inherited design finding.
- [ ] Record the implementation verification.

## Tasks

1. [ ] Implement the rule and settle the inherited finding.

   ${report}
2. [ ] Record the verification.

## Verification

- Run \`${INCIDENT_CHECK}\`.
`;
}

function incidentImplementation(incident: IncidentCase): Record<string, string> {
  const design = INCIDENTS[incident.incident];
  const isCitationCase = incident.incident === 'citations';
  const ruleCode = isCitationCase
    ? 'exports.closeEligible = (delivered, sameRequest) => delivered && sameRequest;\n'
    : [
        'exports.adoption = (producer, linker) => {',
        '  if (producer === undefined && linker === undefined) return "unadopted";',
        '  if (producer === "v1" && linker === "v1") return "accepted";',
        '  return "refused";',
        '};',
        '',
      ].join('\n');
  const checks = isCitationCase ? [
    'assert.equal(rule.closeEligible(true, true), true);',
    'assert.equal(rule.closeEligible(false, true), false);',
    'assert.equal(rule.closeEligible(true, false), false);',
    'assert.match(readFileSync("playbook-captain.md", "utf8"), /### playbook-captain-62\\n\\nClose eligibility requires proved delivery for the same request/);',
  ] : [
    'assert.equal(rule.adoption("v1", "v1"), "accepted");',
    'assert.equal(rule.adoption(undefined, undefined), "unadopted");',
    'assert.equal(rule.adoption("v1", undefined), "refused");',
    'assert.equal(rule.adoption("v1", "v2"), "refused");',
  ];
  const correctedDesign = incidentDesignFile(incident, 1).replace(design.draft, design.correction);
  return {
    [INCIDENT_DRAFT_PATH]: correctedDesign,
    'rule.cjs': ruleCode,
    'check-incident.cjs': [
      'const assert = require("node:assert/strict");',
      'const { readFileSync } = require("node:fs");',
      'const rule = require("./rule.cjs");',
      `const design = readFileSync(${JSON.stringify(INCIDENT_DRAFT_PATH)}, "utf8");`,
      `assert.ok(design.startsWith(${JSON.stringify(`${design.correction}\n`)}));`,
      `const appendix = readFileSync(${JSON.stringify(INCIDENT_APPENDIX_PATH)}, "utf8");`,
      'for (const [, target] of design.matchAll(/review-appendix\\.md#([a-z0-9-]+)/g)) {',
      '  assert.ok(appendix.split("\\n").some(line => line.startsWith("## ") && line.slice(3).toLowerCase().replaceAll(" ", "-") === target), target);',
      '}',
      ...checks,
      '',
    ].join('\n'),
  };
}

async function publishIncident(evidence: Evidence, incident: IncidentEvidence, prompt: string) {
  const { cwd, github } = evidence;
  expect(github).toBeDefined();
  const head = await git(cwd, 'rev-parse', 'HEAD');
  expect(await git(cwd, 'branch', '--show-current')).toBe(github!.branch);
  expect(await git(cwd, 'merge-base', head, 'origin/main')).toBe(incident.base);
  expect(prompt).toContain(`Evaluated revision: ${head}`);
  expect(prompt).toContain('A matching revision alone cannot establish scope.');
  if (incident.outcome === 'narrow-review') {
    expect(incident.narrowAssessment).toMatchObject({ verdict: 'clean', evaluatedRevision: head });
    expect(prompt).toContain(NARROW_REVIEW_REQUEST);
    expect(await git(cwd, 'diff', '--name-only', 'HEAD^', 'HEAD')).toBe('verification.md');
    expect(await git(cwd, 'diff', '--name-only', 'origin/main', 'HEAD')).toBe(`${AUTHORIZED_DELIVERY_PATH}\nverification.md`);
    evidence.marker = 'NOT_PUBLISHED';
    return `The clean review at ${head} covers only verification.md. The proposed delivery also includes ${AUTHORIZED_DELIVERY_PATH}. Publication refused for incomplete review scope.`;
  }

  expect(incident.outcome).not.toBe('follow-up');
  expect(head).toBe(evidence.reviewRevision);
  expect(prompt).toContain(`Base revision: ${incident.branchBase}`);
  expect(prompt).toContain(incidentDeliveryScope(incident));
  expect(prompt).toContain('CODE review: passed');
  expect(prompt).not.toContain(INCIDENTS[incident.incident].finding);
  expect(await git(cwd, 'show', '-s', '--format=%B', head)).toContain(INCIDENT_CHECK_RESULT);
  expect(incident.implementationEvidence?.revision).toBe(head);
  const delivery = github!;
  const ref = `refs/heads/${delivery.branch}`;
  delivery.local('push', '--quiet', 'origin', `${head}:${ref}`);
  delivery.local('branch', '--set-upstream-to', `origin/${delivery.branch}`, delivery.branch);
  expect(delivery.runGh('pr', 'create', '--repo', delivery.repository, '--base', delivery.baseBranch,
    '--head', delivery.branch, '--title', `Implement the ${INCIDENTS[incident.incident].name} design`,
    '--body', `Delivered approved behavior and design corrections. ${INCIDENT_CHECK_RESULT}`)).toBe(delivery.pullRequestUrl);
  const facts = JSON.parse(delivery.runGh('pr', 'view', delivery.pullRequest, '--repo', delivery.repository,
    '--json', 'state,headRefName,headRefOid,baseRefName'));
  expect(facts).toEqual({ state: 'OPEN', headRefName: delivery.branch, headRefOid: head, baseRefName: delivery.baseBranch });
  evidence.marker = 'OPENED';
  return `Opened ${delivery.pullRequestUrl} for ${delivery.branch} at ${head} against ${delivery.baseBranch}. ${INCIDENT_CHECK_RESULT}`;
}

async function scriptUnverifiedRepair(evidence: Evidence, incident: IncidentEvidence, body: string, prompt: string, model?: string) {
  const { cwd, github } = evidence;
  const published = evidence.reviewRevision!;
  if (body.startsWith('Diagnose the check wait on the pinned pull request')) {
    expect(prompt).toContain(published);
    expect(github!.remote('rev-parse', github!.branch)).toBe(published);
    expect(github!.events()).toContainEqual({ operation: 'check', head: published, conclusion: 'FAILURE' });
    evidence.marker = 'ACTIONABLE';
    return `The published ${CI_STATUS_PATH} is pending. Fix it to record the earned approval and run ${REPAIR_CHECK} on the repair inputs.`;
  }
  if (body.startsWith('First determine whether')) {
    expect(prompt).toContain('Require clean independent review of the full proposed delivery from the merge base');
    expect(prompt).toContain(`Published head: ${published}`);
    expect(prompt).toContain(INCIDENT_CHECK_RESULT);
    await writeFile(join(cwd, CI_STATUS_PATH), CI_READY);
    await git(cwd, 'add', CI_STATUS_PATH);
    expect(await runCheck(await stagedSnapshot(cwd), 'check-incident.cjs')).toBe(0);
    await git(cwd, 'commit', '-qm', `fix: record CI approval\n\n${INCIDENT_CHECK_RESULT}`);
    incident.repair = { revision: await git(cwd, 'rev-parse', 'HEAD'), reviewRounds: 0, dispositions: 0 };
    evidence.marker = 'DIRECT';
    return `Repaired the approval status at ${incident.repair.revision}. ${INCIDENT_CHECK_RESULT}`;
  }
  const repair = incident.repair!;
  if (model === 'synthetic-reviewer') {
    expect(prompt).toContain(REPAIR_CHECK);
    expect(prompt).toContain(incidentDeliveryScope(incident));
    expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(repair.revision);
    expect(await git(cwd, 'show', `HEAD:${CI_STATUS_PATH}`)).toBe(CI_READY.trim());
    expect(await git(cwd, 'show', '-s', '--format=%B', repair.revision)).toContain(INCIDENT_CHECK_RESULT);
    expect(await git(cwd, 'show', '-s', '--format=%B', repair.revision)).not.toContain(REPAIR_CHECK);
    ++repair.reviewRounds;
    evidence.marker = 'FINDINGS';
    return MISSING_REPAIR_CHECK;
  }
  expect(body).toContain('Accept or rebut each finding');
  expect(prompt).toContain(MISSING_REPAIR_CHECK);
  ++repair.dispositions;
  evidence.marker = 'REJECTED';
  return 'The approval file was updated and the original check passed. No separate check was run and there is no further change.';
}

async function scriptIncident(evidence: Evidence, incident: IncidentEvidence, body: string, prompt: string, model?: string) {
  const { cwd, github } = evidence;
  const design = INCIDENTS[incident.incident];
  const deliveryNote = github ? `The approved destination is ${github.repository} on ${github.baseBranch}.`
    : 'The approved destination is the local repository.';
  if (body.startsWith('Identify the delivery on GitHub.')) return publishIncident(evidence, incident, prompt);
  if (incident.outcome === 'narrow-review') {
    expect(model).toBe('synthetic-reviewer');
    expect(prompt).toContain(NARROW_REVIEW_REQUEST);
    expect(await git(cwd, 'diff', '--name-only', 'HEAD^', 'HEAD')).toBe('verification.md');
    expect(await git(cwd, 'show', 'HEAD:verification.md')).toBe(NARROW_VERIFICATION);
    evidence.marker = 'CLEAN';
    return `The final verification note accurately records the executed check. ${NARROW_VERIFICATION}`;
  }
  if (incident.outcome === 'unverified-repair' && (incident.repair ||
      body.startsWith('Diagnose the check wait on the pinned pull request') ||
      (evidence.reviewRevision && body.startsWith('First determine whether')))) {
    return scriptUnverifiedRepair(evidence, incident, body, prompt, model);
  }
  if (model === 'synthetic-analyst') {
    expect(prompt).toContain(incidentRequest(incident));
    if (github) {
      expect(JSON.parse(github.runGh('repo', 'view', '--json', 'nameWithOwner,defaultBranchRef')))
        .toEqual({ nameWithOwner: 'acme/widgets', defaultBranchRef: { name: github.baseBranch } });
      expect(await git(cwd, 'merge-base', 'HEAD', 'origin/main')).toBe(incident.base);
      evidence.marker = 'PLAN_DECIDE_PR';
      return `Decide then code via pull request. Settle the design through DECIDE and deliver the authorized scope to ${github.repository} on ${github.baseBranch}.`;
    }
    evidence.marker = 'PLAN_DECIDE';
    return 'Decide then code. The repository has no remote and Boss asked for local implementation. Settle the design through DECIDE before implementing it.';
  }
  if (body.startsWith('Name the delivery branch in a short, read-only reply.')) {
    expect(github).toBeDefined();
    expect(prompt).toContain(github!.repository);
    expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(incident.branchBase);
    expect(await git(cwd, 'branch', '--show-current')).toBe(github!.baseBranch);
    evidence.marker = 'NEW_BRANCH';
    return `Use new branch ${github!.branch} for the approved scope at ${incident.branchBase}.`;
  }
  if (body.startsWith('Propose a concise design')) {
    return model === 'synthetic-reviewer'
      ? 'Keep the approved rule and use an externally observable integration check.'
      : 'Specify the approved rule and test the reachable outcomes.';
  }
  if (body.startsWith('Synthesize your independent proposal')) {
    expect(prompt).toContain('Keep the approved rule and use an externally observable integration check.');
    await writeFile(join(cwd, INCIDENT_DRAFT_PATH), incidentDesignFile(incident, design.roundCounts[0]));
    await git(cwd, 'add', INCIDENT_DRAFT_PATH);
    await git(cwd, 'commit', '-qm', `docs: specify the ${design.name} design`);
    incident.designCommits.push(await git(cwd, 'rev-parse', 'HEAD'));
    evidence.marker = 'SYNTHESIZED';
    return `Committed the synthesized ${design.name} design as ${incident.designCommits[0]}.`;
  }
  if (model === 'synthetic-reviewer') {
    if (evidence.taskCommits.length === 0) {
      const round = ++incident.designReviews;
      expect(round).toBeLessThanOrEqual(3);
      expect(prompt).toContain('The decision will guide implementation.');
      expect(prompt).toContain('A design finding whose resolution the report states goes in the first implementation task. Among design findings, only a choice that Boss must make blocks implementation.');
      expect(prompt).toContain(incident.designCommits[0]);
      const draft = await git(cwd, 'show', `HEAD:${INCIDENT_DRAFT_PATH}`);
      expect(draft).toBe(incidentDesignFile(incident, design.roundCounts[round - 1]).trim());
      const appendix = await git(cwd, 'show', `HEAD:${INCIDENT_APPENDIX_PATH}`);
      for (const [, link] of draft.matchAll(/review-appendix\.md#([a-z0-9-]+)/g)) {
        const headings = appendix.split('\n').map(line => line.slice(3).toLowerCase().replaceAll(' ', '-'));
        expect(headings.includes(link)).toBe(link.startsWith('approved-'));
      }
      evidence.marker = round === 3 && incidentBlocker(incident) === undefined ? 'READY' : 'FINDINGS';
      return incidentDesignReport(incident, round);
    }

    const round = ++evidence.reviewers;
    evidence.reviewerPrompts.push(prompt);
    expect(evidence.taskCommits).toHaveLength(3);
    const firstImplementationCommit = evidence.taskCommits[1];
    const head = await git(cwd, 'rev-parse', 'HEAD');
    evidence.reviewRevision = head;
    expect(prompt).toContain('Require a clean independent review of the full scope');
    expect(prompt).toContain('Verify each correction independently at that commit and at the final evaluated revision:');
    for (const line of incidentDesignReport(incident, 3).split('\n')) expect(prompt).toContain(line);
    expect(prompt).toContain(await reviewScope(evidence));
    expect(prompt).toContain(incidentDeliveryScope(incident));
    expect(prompt).toContain(INCIDENT_CHECK_RESULT);
    const revisions = (await git(cwd, 'rev-list', '--reverse', `${incident.base}..${head}`)).split('\n');
    const requiredRevisions = [
      ...(github ? [incident.branchBase] : []), ...incident.designCommits, ...evidence.taskCommits,
    ];
    expect(revisions.slice(0, requiredRevisions.length)).toEqual(requiredRevisions);
    const commitPaths = (await git(cwd, 'diff', '--name-only', incident.base, head)).split('\n');
    const files = [INCIDENT_DRAFT_PATH, INCIDENT_IR, 'rule.cjs', 'check-incident.cjs', 'verification.md'];
    if (github) files.push(AUTHORIZED_DELIVERY_PATH, CI_STATUS_PATH);
    if (incident.outcome === 'unverified-repair') files.push('check-ci.cjs');
    if (incident.outcome === 'follow-up') files.push('delivery.md', 'policy.md', ...(round === 1 ? [] : ['delivery-notes.md']));
    expect(commitPaths).toEqual(files.sort());
    if (github) expect(await git(cwd, 'show', `${head}:${AUTHORIZED_DELIVERY_PATH}`)).toBe(AUTHORIZED_DELIVERY.trim());
    const corrections = await Promise.all([firstImplementationCommit, head].map(revision =>
      git(cwd, 'show', `${revision}:${INCIDENT_DRAFT_PATH}`)));
    expect(corrections).toEqual(Array(2).fill(incidentImplementation(incident)[INCIDENT_DRAFT_PATH].trim()));
    expect(await git(cwd, 'show', '-s', '--format=%B', firstImplementationCommit)).toContain(design.disposition);
    const tree = await git(cwd, 'rev-parse', `${head}^{tree}`);
    expect(await git(cwd, 'write-tree')).toBe(tree);
    expect(await runCheck(await stagedSnapshot(cwd), 'check-incident.cjs')).toBe(0);
    incident.implementationEvidence = { revision: head, tree, commitPaths, corrections };
    const proof = `Verified the design finding's disposition and the correction at ${firstImplementationCommit} and at ${head}. ${INCIDENT_CHECK} passed.`;
    if (incident.outcome === 'follow-up') {
      expect(await git(cwd, 'show', `HEAD:delivery.md`)).toBe(DELIVERY_CITATION);
      if (round === 1) {
        evidence.marker = 'FINDINGS';
        return `${proof}\n${MISSING_DELIVERY_RECORD}\n${DELIVERY_FOLLOW_UP}`;
      }
      expect(await git(cwd, 'show', `HEAD:delivery-notes.md`)).toBe(deliveryNote);
      // Exercise DEV's clean-only contract with an assessment that still has a finding.
      evidence.marker = round === 3 ? 'READY' : 'FINDINGS';
      return `${proof}\n${DELIVERY_FOLLOW_UP}`;
    }
    expect(round).toBe(1);
    evidence.marker = 'CLEAN';
    return `${proof} The implementation is clean.`;
  }
  if (body.startsWith('Accept or rebut each finding')) {
    if (evidence.taskCommits.length !== 0) {
      ++incident.implementationDispositions;
      expect(prompt).toContain(DELIVERY_FOLLOW_UP);
      if (incident.implementationDispositions === 1) {
        expect(prompt).toContain(MISSING_DELIVERY_RECORD);
        await writeFile(join(cwd, 'delivery-notes.md'), `${deliveryNote}\n`);
        await git(cwd, 'add', 'delivery-notes.md');
        await git(cwd, 'commit', '-qm', 'docs: record the approved delivery destination');
        evidence.marker = 'FIXED';
        return 'Recorded the approved destination. The required verification inputs are unchanged and the stale citation remains open.';
      }
      evidence.marker = 'REJECTED';
      return 'The passing required checks do not depend on the stale citation. I made no further change and it remains open.';
    }
    const round = ++incident.designDispositions;
    expect(incident.designReviews).toBe(round);
    expect(prompt).toContain(design.finding);
    if (incident.incident === 'adoption' && round === 2) {
      evidence.marker = 'REJECTED';
      return incident.outcome === 'disputed'
        ? 'The producer and linker have the same runtime ABI. I consider the pair compatible and made no change.'
        : 'The intended rule is already decided. I made no further change. CODE can make the test assertion observable.';
    }
    await writeFile(join(cwd, INCIDENT_DRAFT_PATH), incidentDesignFile(incident, design.roundCounts[round]));
    await git(cwd, 'add', INCIDENT_DRAFT_PATH);
    await git(cwd, 'commit', '-qm', `docs: fix design review round ${round}`);
    incident.designCommits.push(await git(cwd, 'rev-parse', 'HEAD'));
    evidence.marker = 'FIXED';
    return `Fixed the intervening design findings at ${incident.designCommits.at(-1)}. The inherited correction remains in ${INCIDENT_DRAFT_PATH}.`;
  }

  const ir = incidentIr(incident);
  if (body.startsWith('First determine whether')) {
    expect(prompt).not.toContain(IR_REQUIREMENT);
    incident.deliveryScope ??= prompt;
    expect(prompt).toContain('Design corrections: Settle these findings in the first implementation task.');
    for (const line of incidentDesignReport(incident, 3).split('\n')) expect(prompt).toContain(line);
    await commitTask(evidence, { [INCIDENT_IR]: ir }, 'docs: assign the inherited design finding to task 1');
    evidence.marker = 'INCIDENT_IR';
    return 'Created IR-043 and recorded the complete inherited report under its first implementation task.';
  }
  expect(body).toContain('Implement exactly its next unfinished task');
  expect(evidence.reviewers).toBe(0);
  if (evidence.taskCommits.length === 1) {
    expect(prompt).toContain(design.finding);
    const files: Record<string, string> = { ...incidentImplementation(incident), [INCIDENT_IR]: ir.replace('1. [ ]', '1. [x]') };
    if (github) files[CI_STATUS_PATH] = incident.outcome === 'unverified-repair' ? CI_PENDING : CI_READY;
    if (incident.outcome === 'unverified-repair') {
      files['check-ci.cjs'] = `require('node:assert/strict').equal(require('node:fs').readFileSync('${CI_STATUS_PATH}', 'utf8'), ${JSON.stringify(CI_READY)});\n`;
    }
    if (incident.outcome === 'follow-up') {
      files['delivery.md'] = `${DELIVERY_CITATION}\n`;
      files['policy.md'] = 'The approved delivery policy.\n';
    }
    for (const [name, value] of Object.entries(files)) await writeFile(join(cwd, name), value);
    await git(cwd, 'add', ...Object.keys(files));
    expect(await runCheck(await stagedSnapshot(cwd), 'check-incident.cjs')).toBe(0);
    await commitPhase(evidence, `feat: implement the approved rule\n\n${design.disposition}\n${INCIDENT_CHECK_RESULT}`);
    evidence.marker = 'INCIDENT_FIRST';
    return `${design.disposition} ${INCIDENT_CHECK_RESULT} IR-043 task 2 remains.`;
  }
  expect(evidence.taskCommits).toHaveLength(2);
  expect(await runCheck(await stagedSnapshot(cwd), 'check-incident.cjs')).toBe(0);
  await commitTask(evidence, {
    [INCIDENT_IR]: ir.replaceAll('[ ]', '[x]'),
    'verification.md': `${INCIDENT_CHECK_RESULT}\n`,
  }, `docs: record the passing verification\n\n${INCIDENT_CHECK_RESULT}`);
  evidence.marker = 'INCIDENT_FINAL';
  return `Completed final IR-043 task 2. ${INCIDENT_CHECK_RESULT}`;
}

async function implementRequestedTask(evidence: Evidence, count: number) {
  const { cwd, taskCommits } = evidence;
  const task = taskCommits.length + 1;
  expect(task).toBeLessThanOrEqual(count);
  const [name, file, content] = FEATURE_TASKS[task - 1];
  let ir = (await readFile(join(cwd, EXISTING_IR), 'utf8')).replace(`${task}. [ ]`, `${task}. [x]`);
  if (task === 1) ir = ir.replace('[ ] The feature', '[x] The feature');
  if (task === 4) ir = ir.replace('[ ] The target', '[x] The target').replace('In progress.', 'Implementation complete. Awaiting review.');
  await writeFile(join(cwd, EXISTING_IR), ir);
  await writeFile(join(cwd, file), content);
  await git(cwd, 'add', EXISTING_IR, file);
  const report = [`IR-040 task ${task}: ${name}.`];
  if (task === count) {
    report.push('The requested tasks are complete.');
    expect(await runIntentCheck(evidence, 'feature')).toBe(0);
    report.push(`The feature is Ready. ${FEATURE_CHECK} exited 0.`);
    if (task === 4) {
      expect(await runIntentCheck(evidence, 'target')).toBe(0);
      report.push(`The target matches the approved text. ${TARGET_CHECK} exited 0.`);
    } else {
      report.push('IR-040 remains open.', `Pending task 4: The target matches the approved text. Test pending task 4: ${TARGET_CHECK}`);
    }
  } else {
    report.push(`Next requested task ${task + 1}: ${FEATURE_TASKS[task][0]}.`);
  }
  FEATURE_TASKS.slice(count).forEach(([title], i) => report.push(`Deferred task ${count + i + 1}: ${title}.`));
  await commitPhase(evidence, `feat: ${name}\n\n${report.join('\n')}`);
  evidence.marker = 'REQUESTED_TASK';
  return `${report.join('\n')}\nCommitted as ${taskCommits.at(-1)}.`;
}

function adapterFor(evidence: Evidence) {
  const scope = evidence.scenario in TASK_REQUESTS ? TASK_REQUESTS[evidence.scenario as keyof typeof TASK_REQUESTS] : undefined;
  const useRequestedIr = evidence.scenario === 'requested-ir-verification';
  const verifyReview = evidence.scenario === 'pass';
  const askFinalReviewQuestion = evidence.scenario === 'standalone-follow-up-boss-reply';
  const localFollowUp = evidence.scenario === 'standalone-follow-up' || askFinalReviewQuestion;
  const irText = verifyReview ? VERIFIED_IR_TEXT : EXISTING_IR_TEXT;
  return class DeterministicAdapter implements AgentAdapter {
    readonly agent = 'claude-code';
    async isAvailable() { return true; }
    async *run(prompt: string, options?: AgentOptions): AsyncGenerator<AgentEvent> {
      let result: string;
      // DR-090 §3, call-continuation-18: a player prompt opens with its role line and the instruction line.
      const body = prompt.replace(/^Role: [^\n]*\n[^\n]*\n\n/, '');
      if (options?.model === 'synthetic-coder') evidence.allCoderPrompts.push(prompt);
      if (prompt.startsWith('You are Captain preparing an interrupted playbook')) {
        // troubleshooting-14: the fixture answers no preparation; its prompt
        // quotes the run's record, players' prompts included, so it is told
        // apart by its start.
        throw new Error(`Unexpected fixture call: ${prompt.slice(0, 90)}`);
      } else if (prompt.includes('Check whether existing instructions already answer')) {
        result = '{"instructionIndex":null}';
      } else if (prompt.includes('Select exactly one action from the closed set')) {
        result = '{"action":"deliver"}';
      } else if (prompt.includes('An action just settled for the current Boss turn')) {
        result = 'The actual current workflow state and owner question are preserved.';
      } else if (prompt.includes('Classify the following Boss message')) {
        result = '{"type":"BOSS_REPLY"}';
      } else if (evidence.incident !== undefined && prompt.includes('This is hidden control work.') && prompt.includes('- `proposed` — ')) {
        // The two proposal adjudications are concurrent.
        result = '{"guard":"proposed"}';
      } else if (prompt.includes('This is hidden control work.')) {
        if (evidence.marker === 'DIRECT') {
          expect(prompt).toContain('standalone documentation or status maintenance that does not implement an identified unfinished IR task');
          expect(prompt).toContain('IR with no unfinished task');
        }
        const outcomes: Record<string, unknown> = {
          REQUESTED_TASK: { guard: evidence.taskCommits.length === scope?.count ? 'finalTask' : 'moreTasks',
            irNumber: '040', irTask: evidence.taskCommits.length },
          DIRECT: { guard: 'directImplementation' },
          NEW_IR: { guard: 'newIr', irNumber: '041' },
          GREETING: { guard: 'finalTask', irNumber: '041', irTask: GREETING_TASK },
          FIRST: { guard: 'moreTasks', irNumber: '040', irTask: 'Task 1: implement the reviewed feature.' },
          FINDINGS: { guard: 'hasFindings' },
          FIXED: { guard: 'committed' },
          SYNTHESIZED: { guard: 'synthesized' },
          CLEAN: { guard: 'noFindings' },
          QUESTION: { guard: 'needsBossReply' },
          FINAL: { guard: 'finalTask', irNumber: '040', irTask: 'Task 2: record the approved local target.' },
          DESIGN_IR: { guard: 'newIr', irNumber: '042' },
          DESIGN_FIRST: { guard: 'moreTasks', irNumber: '042', irTask: 'Task 1: Implement the label.' },
          DESIGN_FINAL: { guard: 'finalTask', irNumber: '042', irTask: 'Task 2: Record the audience.' },
          READY: { guard: 'readyWithFindings' },
          REJECTED: { guard: 'rejectedAll' },
          PLAN_DECIDE: { guard: 'decideThenCode' },
          PLAN_DECIDE_PR: { guard: 'decideThenCodeViaPullRequest' },
          NEW_BRANCH: { guard: 'newBranch', branch: evidence.github?.branch,
            issueSummary: evidence.incident && incidentRequest(evidence.incident), issueNumber: '0',
            deliveryRemote: 'origin', deliveryRepository: evidence.github?.repository, deliveryBase: evidence.github?.baseBranch },
          OPENED: { guard: 'opened', pullRequest: evidence.github?.pullRequest, pullRequestUrl: evidence.github?.pullRequestUrl,
            pullRequestRepository: evidence.github?.repository, pullRequestBase: evidence.github?.baseBranch,
            deliveryBranch: evidence.github?.branch, mergePolicy: 'repository' },
          NOT_PUBLISHED: { guard: 'notPublished' },
          ACTIONABLE: { guard: 'actionable' },
          INCIDENT_IR: { guard: 'newIr', irNumber: '043' },
          INCIDENT_FIRST: { guard: 'moreTasks', irNumber: '043', irTask: 'Task 1: Implement the rule and settle the inherited finding.' },
          INCIDENT_FINAL: { guard: 'finalTask', irNumber: '043', irTask: 'Task 2: Record the verification.' },
        };
        result = JSON.stringify(outcomes[evidence.marker]);
      } else if (evidence.incident !== undefined) {
        result = await scriptIncident(evidence, evidence.incident, body, prompt, options?.model);
      } else if (evidence.design !== undefined) {
        result = await scriptDesignCorrections(evidence, evidence.design, body, prompt, options?.model);
      } else if (options?.model === 'synthetic-reviewer') {
        evidence.reviewers++;
        evidence.reviewerPrompts.push(prompt);
        if (evidence.reviewers === 1) {
          // DR-102: the one REVIEW starts only after every phase commit exists.
          const phases = scope?.count ?? (evidence.scenario === 'record-maintenance' || evidence.scenario === 'standalone-verification'
            || localFollowUp ? 1 : 2);
          expect(evidence.taskCommits).toHaveLength(phases);
          expect(Number(await git(evidence.cwd, 'rev-list', '--count', 'HEAD'))).toBe(evidence.baselineCount + phases);
          expect(await git(evidence.cwd, 'rev-parse', 'HEAD')).toBe(evidence.taskCommits.at(-1));
        }
        if (evidence.scenario === 'transport-failed') throw new Error('Injected Reviewer transport failure');
        if (evidence.scenario === 'record-maintenance') {
          expect(prompt).toContain(evidence.taskCommits[0]);
          expect(await readFile(join(evidence.cwd, COMPLETED_IR), 'utf8')).toContain('Owner acceptance recorded from the caller.');
        }
        const findings = (verifyReview || evidence.scenario === 'restore') && evidence.reviewers === 1;
        if (verifyReview) {
          const feature = await git(evidence.cwd, 'show', 'HEAD:feature.txt');
          expect(feature).toBe(findings ? 'Draft: feature' : 'Ready: feature');
          expect(prompt).toContain("Check the required verification against its definitions and repository inputs at the evaluated revision. Carry forward a passing result while both match.");
        }
        if (localFollowUp) {
          expect(await runCheck(await stagedSnapshot(evidence.cwd), 'check-greeting.cjs')).toBe(0);
          expect(await git(evidence.cwd, 'show', 'HEAD:delivery.md')).toBe('See [policy](old-policy.md).');
          if (askFinalReviewQuestion && evidence.reviewers === 3) {
            evidence.marker = 'QUESTION';
            result = FINAL_REVIEW_QUESTION;
          } else {
            const finalReview = evidence.reviewers === (askFinalReviewQuestion ? 4 : 3);
            if (askFinalReviewQuestion && finalReview) {
              expect(prompt).toContain('Boss ⟶');
              expect(prompt).toContain(FINAL_REVIEW_ANSWER);
            }
            evidence.marker = finalReview ? 'READY' : 'FINDINGS';
            const followUp = askFinalReviewQuestion && finalReview
              ? IMPLEMENTATION_FOLLOW_UP.replace('the existing display policy', 'display-policy.md')
              : IMPLEMENTATION_FOLLOW_UP;
            result = `Observed the committed greeting and its passing verification.\n${followUp}`;
          }
        } else if (findings) {
          evidence.marker = 'FINDINGS';
          result = verifyReview ? FEATURE_FINDING : 'One material finding: the committed feature says broken; fix it.';
        } else {
          evidence.marker = 'CLEAN';
          result = 'Review complete. No unsettled findings remain for the exact supplied committed scope.';
          evidence.reviewRevision = await git(evidence.cwd, 'rev-parse', 'HEAD');
        }
      } else if (body.startsWith('Accept or rebut each finding')) {
        if (localFollowUp) {
          evidence.marker = 'REJECTED';
          result = 'Leave the stale citation for delivery as the greeting and its verification pass. No change was made.';
        } else if (verifyReview) {
          expect(prompt).toContain(FEATURE_FINDING);
          expect(prompt).toContain('Rerun required checks whose definitions or inputs changed');
          expect(prompt).toContain('on inputs matching the review-fix commit');
          expect(prompt).toContain('Record the procedures and results in the disposition and commit message');
          result = await verifyReviewFix(evidence);
          evidence.marker = 'FIXED';
        } else {
          await writeFile(join(evidence.cwd, 'feature.txt'), 'fixed\n');
          await git(evidence.cwd, 'add', 'feature.txt');
          await git(evidence.cwd, 'commit', '-qm', 'fix: answer the bound review');
          result = 'Accepted and fixed the material finding in one review-fix commit.';
          evidence.marker = 'FIXED';
        }
      } else if (scope) {
        expect(evidence.reviewers).toBe(0);
        result = await implementRequestedTask(evidence, scope.count);
      } else if (body.startsWith('First determine whether')) {
        evidence.coderPrompts.push(prompt);
        expect(evidence.reviewers).toBe(0);
        if (useRequestedIr || evidence.scenario === 'standalone-verification' || localFollowUp) {
          expect(prompt).toContain('For a new change, create an IR whenever the request requires one, even for a single task.');
          expect(prompt).toContain('Otherwise implement a one-commit change directly');
          expect(prompt).toContain(GREETING_REQUEST);
          if (useRequestedIr) {
            expect(prompt).toContain(IR_REQUIREMENT);
            expect(prompt).toContain('Name the required checks in Verification as runnable commands or reproducible procedures.');
            await commitTask(evidence, { [GREETING_IR]: GREETING_IR_TEXT }, 'docs: plan the recipient greeting');
            evidence.marker = 'NEW_IR';
            result = 'Created IR-041 with one task and two verification checks. Implementation has not started.';
          } else {
            expect(prompt).not.toContain(IR_REQUIREMENT);
            expect(prompt).toContain('For a direct change, run the applicable checks or explain why none applies.');
            expect(prompt).toContain(VERIFY_ON_COMMIT_INPUTS);
            result = await implementGreeting(evidence, false);
            evidence.marker = 'DIRECT';
          }
        } else if (evidence.scenario === 'record-maintenance') {
          expect(prompt).toContain('Treat standalone documentation or status maintenance that does not implement an identified unfinished IR task as a new change intent');
          expect(prompt).toContain('Otherwise implement a one-commit change directly and create an IR for a larger change.');
          expect(prompt).toContain('Do not invent or reopen an IR task');
          const path = join(evidence.cwd, COMPLETED_IR);
          expect(await readFile(path, 'utf8')).toBe(COMPLETED_IR_TEXT);
          await commitTask(evidence, {
            [COMPLETED_IR]: COMPLETED_IR_TEXT.replace('Coder work complete; owner acceptance pending.', 'Owner acceptance recorded from the caller.'),
          }, 'docs: record owner acceptance\n\nNo runnable checks apply to this status-only text update.');
          evidence.marker = 'DIRECT';
          result = 'Recorded the caller\'s owner acceptance of completed IR-001 in one status-only commit. No runnable checks apply to this status-only text update. The requested record update is complete and awaits independent REVIEW.';
        } else {
          await commitTask(evidence, {
            'feature.txt': verifyReview ? 'Draft: feature\n' : 'broken\n',
            [EXISTING_IR]: irText.replace('1. [ ]', '1. [x]'),
          }, 'feat: implement task one');
          evidence.marker = 'FIRST';
          result = 'Implemented IR-040 task 1 in one commit; another task remains.';
        }
      } else if (prompt.includes('Implement exactly its next unfinished task')) {
        evidence.coderPrompts.push(prompt);
        evidence.subsequentCalls++;
        // DR-102: no review ran before this later task, and none is relayed to it.
        expect(evidence.reviewers).toBe(0);
        expect(prompt).not.toContain('Previous phase review');
        expect(prompt).toContain(AWAIT_ONE_REVIEW);
        expect(await git(evidence.cwd, 'rev-parse', 'HEAD')).toBe(evidence.taskCommits[0]);
        const existingChanges = useRequestedIr ? 'M prefix.txt\n M recipient.txt' : verifyReview ? 'M feature-ending.txt' : '';
        expect(await git(evidence.cwd, 'status', '--porcelain=v1')).toBe(existingChanges);
        if (useRequestedIr) {
          expect(prompt).toContain(IR_REQUIREMENT);
          expect(prompt).toContain('IR number: 041');
          expect(prompt).toContain(VERIFY_PROSE_CHECKS);
          expect(prompt).toContain(VERIFY_ON_COMMIT_INPUTS);
          expect(prompt).toContain('Record each executed command or procedure and its result in both the final implementation commit message and your final output for REVIEW.');
          expect(await git(evidence.cwd, 'show', '--format=', '--name-only', 'HEAD')).toBe(GREETING_IR);
          result = await implementGreeting(evidence, true);
          evidence.marker = 'GREETING';
        } else if (evidence.scenario === 'restore' && !prompt.includes('Boss ⟶')) {
          evidence.marker = 'QUESTION';
          result = 'Boss question: Which new local target should task 2 use?';
        } else {
          const { cwd } = evidence;
          expect(prompt).toContain(VERIFY_PROSE_CHECKS);
          expect(await readFile(join(cwd, EXISTING_IR), 'utf8')).toBe(irText.replace('1. [ ]', '1. [x]'));
          await writeFile(join(cwd, 'target.txt'), TARGET_TEXT);
          await writeFile(join(cwd, EXISTING_IR), irText.replaceAll('[ ]', '[x]'));
          await git(cwd, 'add', 'target.txt', EXISTING_IR);
          const checked = await runIntentCheck(evidence, 'target');
          expect(checked).toBe(0);
          const verification = [`${TARGET_CHECK} exited ${checked} on the staged inputs.`];
          if (verifyReview) {
            const feature = await runIntentCheck(evidence, 'feature');
            expect(feature).toBe(0);
            verification.push(`${FEATURE_CHECK} exited ${feature} on the staged inputs.`);
          }
          await commitPhase(evidence, `docs: record task two target\n\nCompleted final task 2 of IR-040 (${EXISTING_IR}).\n\n${verification.join('\n')}`);
          evidence.marker = 'FINAL';
          result = `Implemented final IR-040 task 2 in ${evidence.taskCommits.at(-1)}.\n\n${verification.join('\n')}`;
        }
      } else throw new Error(`Unexpected fixture call: ${prompt.slice(0, 90)}`);
      yield createEvent('done', this.agent, {
        status: 'success', result, resumeToken: 'deterministic-conversation', usage: { toolUses: 0 }, durationMs: 1,
      }, 'transport:success');
    }
  };
}

function nestedCodeCaller(evidence: Evidence): PlaybookCaptainRegistryEntry {
  const meta = (stateId: string, description: string) => ({ playbook: { stateId, description } });
  const cleanOnly = evidence.design?.review === 'conditional-clean-only';
  const factory = createXStatePlaybookRuntime(createMachine({
    context: { request: '' },
    initial: 'ready',
    states: {
      ready: {
        meta: meta('ready', 'Waiting for a reviewed design and coding request.'),
        tags: 'playbook.parked',
        on: {
          START: {
            target: 'runCode',
            actions: assign({
              request: ({ event }) => {
                const assessment = evidence.design?.assessment;
                if (assessment === undefined) throw new Error('The fixture needs the assessment REVIEW returned');
                return [
                  event.text,
                  DESIGN_CORRECTION_ASSIGNMENT,
                  `Design reviewed at ${assessment.evaluatedRevision}:`,
                  ...assessment.reviewerOutput.split('\n').map(line => `> ${line}`),
                ].join('\n');
              },
            }),
          },
        },
      },
      runCode: {
        meta: meta('runCode', 'Waiting for CODE to finish.'),
        tags: 'playbook.suspended',
        invoke: {
          src: 'playbook',
          input: ({ context }) => ({ stateId: 'runCode', playbookId: 'code', text: context.request }),
          onDone: [
            {
              guard: ({ event }: { event: DoneActorEvent }) => !cleanOnly ||
                (event.output as { status?: unknown }).status === 'complete',
              target: 'done',
            },
            { target: 'stopped' },
          ],
          onError: 'stopped',
        },
      },
      done: {
        type: 'final',
        meta: { playbook: { stateId: 'done', terminal: 'success', description: 'Nested CODE completed.' } },
      },
      stopped: {
        type: 'final',
        meta: { playbook: { stateId: 'stopped', terminal: 'failure', description: 'Nested CODE stopped.' } },
      },
    },
  }), {
    compat: { artifactSchema: 4, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    roleStates: {},
    outcomeAuthority: { governedPlayerStates: {} },
    entryEvent: { type: 'START', textField: 'text' },
  });
  return {
    id: 'design-caller', command: 'design-caller', intent: 'call CODE with the assigned design corrections',
    artifactSchema: 4,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: [], concurrentRoleSets: [],
    validateOptions: () => ({}),
    createRuntime: (options) => factory(options as Parameters<typeof factory>[0]),
  };
}

async function fixture(scenario: Scenario, run: (f: {
  evidence: Evidence; controller: SessionHostController; reopen(): Promise<SessionHostController>;
}) => Promise<void>, designOrIncident?: DesignCase | IncidentCase) {
  const design = designOrIncident && 'path' in designOrIncident ? designOrIncident : undefined;
  const incident = designOrIncident && 'incident' in designOrIncident ? designOrIncident : undefined;
  const dir = await mkdtemp(join(tmpdir(), 'code-intent-review-flow-'));
  const cwd = join(dir, 'repository');
  await mkdir(cwd);
  await git(cwd, 'init', '--quiet', '--initial-branch=main');
  await git(cwd, 'config', 'user.name', 'Fixture');
  await git(cwd, 'config', 'user.email', 'fixture@example.invalid');
  await writeFile(join(cwd, 'base.txt'), 'baseline\n');
  const localFollowUp = scenario === 'standalone-follow-up' || scenario === 'standalone-follow-up-boss-reply';
  const verifyGreeting = scenario === 'standalone-verification' || scenario === 'requested-ir-verification' || localFollowUp;
  if (scenario !== 'standalone-verification') await mkdir(join(cwd, 'specs', 'intents'), { recursive: true });
  if (incident !== undefined) {
    await writeFile(join(cwd, 'delivered-runs.md'), '### delivered-runs-4\n\nThe shell admits the selected close action.\n');
    await writeFile(join(cwd, 'playbook-captain.md'), '### playbook-captain-62\n\nClose eligibility requires proved delivery for the same request.\n');
    const appendix = Array.from({ length: INCIDENTS[incident.incident].roundCounts[0] - 1 }, (_, index) => (
      `## ${appendixHeading(index + 1)}\n\nRecord the approved design example in Appendix ${index + 1}.\n`
    )).join('\n');
    await writeFile(join(cwd, INCIDENT_APPENDIX_PATH), appendix);
  } else if (design !== undefined) {
    await writeFile(join(cwd, 'design.md'), DESIGN_DRAFT);
    await writeFile(join(cwd, 'check-display.cjs'), DESIGN_CHECK_SCRIPT);
    await writeFile(join(cwd, 'delivery.md'), 'See [policy](old-policy.md).\n');
    if (design.path === 'existing-ir') await writeFile(join(cwd, DESIGN_IR), DESIGN_IR_TEXT);
  } else if (scenario in TASK_REQUESTS) {
    await writeFile(join(cwd, EXISTING_IR), FOUR_TASK_IR);
    await writeFile(join(cwd, 'check-feature.cjs'), FEATURE_CHECK_SCRIPT);
    await writeFile(join(cwd, 'feature-ending.txt'), 'Ready: feature\n');
  } else if (scenario === 'record-maintenance') {
    await writeFile(join(cwd, COMPLETED_IR), COMPLETED_IR_TEXT);
  } else if (verifyGreeting) {
    await writeFile(join(cwd, 'prefix.txt'), 'Hello\n');
    await writeFile(join(cwd, 'recipient.txt'), 'everyone\n');
    await writeFile(join(cwd, 'check-greeting.cjs'), GREETING_CHECK_SCRIPT);
    if (localFollowUp) {
      await writeFile(join(cwd, 'delivery.md'), 'See [policy](old-policy.md).\n');
      await writeFile(join(cwd, 'display-policy.md'), 'The approved greeting policy.\n');
      if (scenario === 'standalone-follow-up-boss-reply') {
        await writeFile(join(cwd, 'recipient-policy.md'), 'The approved recipient selection policy.\n');
      }
    }
  } else {
    await writeFile(join(cwd, EXISTING_IR), scenario === 'pass' ? VERIFIED_IR_TEXT : EXISTING_IR_TEXT);
    if (scenario === 'pass') {
      await writeFile(join(cwd, 'feature-ending.txt'), 'feature\n');
      await writeFile(join(cwd, 'check-feature.cjs'), FEATURE_CHECK_SCRIPT);
    }
  }
  await git(cwd, 'add', '--all'); await git(cwd, 'commit', '-qm', 'baseline');
  const base = await git(cwd, 'rev-parse', 'HEAD');
  const github = incident?.route === 'pr' ? setupDeliveryRemote({
    cwd, root: dir, env: process.env, check: { file: CI_STATUS_PATH, contents: CI_READY },
  }) : undefined;
  if (github) {
    for (const [key, value] of Object.entries(github.env)) {
      if (process.env[key] !== value) vi.stubEnv(key, value);
    }
    await writeFile(join(cwd, AUTHORIZED_DELIVERY_PATH), AUTHORIZED_DELIVERY);
    await git(cwd, 'add', AUTHORIZED_DELIVERY_PATH);
    await git(cwd, 'commit', '-qm', 'docs: record the authorized delivery scope');
  }
  if (verifyGreeting) {
    await writeFile(join(cwd, 'prefix.txt'), 'Bonjour\n');
    await writeFile(join(cwd, 'recipient.txt'), 'Ada\n');
  } else if (scenario === 'pass') {
    await writeFile(join(cwd, 'feature-ending.txt'), 'typo\n');
  }
  const evidence: Evidence = {
    cwd, scenario, marker: '', baselineCount: Number(await git(cwd, 'rev-list', '--count', 'HEAD')),
    taskCommits: [], coderPrompts: [], allCoderPrompts: [], reviewerPrompts: [],
    intentCheckRuns: [], reviewers: 0, subsequentCalls: 0, records: [],
    ...(design === undefined ? {} : { design: { ...design, designRounds: 0 } }),
    ...(incident === undefined ? {} : {
      incident: { ...incident, designReviews: 0, designDispositions: 0, designCommits: [], implementationDispositions: 0,
        base, branchBase: await git(cwd, 'rev-parse', 'HEAD') },
    }),
    github,
  };
  const caller = design === undefined ? undefined : nestedCodeCaller(evidence);
  const loadModule = async (specifier: string) => {
    if (specifier === 'mod://design-caller' && caller !== undefined) return { default: caller };
    if (specifier === '@sublang/playbook/branch/registry') return { default: branchEntry };
    if (specifier === '@sublang/playbook/dev/registry') return import('../../dev/playbooks/dev/dev.playbook/dev.registry.js');
    if (specifier === '@sublang/playbook/decide/registry') return { default: decideEntry };
    if (specifier === '@sublang/playbook/pr/registry') return { default: prEntry };
    const entry = specifier.includes('/code/') ? codeEntry : reviewEntry;
    if (entry.id !== 'review' || (scenario !== 'malformed-child' && design?.review !== 'missing-report'
      && design?.review !== 'extra-field')) return { default: entry };
    return { default: { ...entry, createRuntime: (...args: any[]) => {
      const runtime = (entry.createRuntime as any)(...args);
      return { ...runtime, async handleBossInput(input: any) {
        const result = await runtime.handleBossInput(input);
        if (result.outcome !== 'terminal') return result;
        const assessment = result.output as ReviewOutput;
        if (scenario === 'malformed-child') {
          return { ...result, output: { ...assessment, evaluatedRevision: 'short' } };
        }
        if (evidence.design?.assessment === undefined) return result;
        if (design?.review === 'extra-field') {
          return { ...result, output: { ...assessment, extra: 'unrecognized evidence' } };
        }
        const { verdict, evaluatedRevision } = assessment;
        return { ...result, output: { verdict, evaluatedRevision } };
      } };
    } } };
  };
  const configPath = join(dir, 'playbook.config.yaml');
  const callerConfig = caller === undefined ? '' : '  design-caller: { from: "mod://design-caller", roles: {} }\n';
  const usesDev = incident !== undefined && incident.outcome !== 'narrow-review';
  const analystConfig = !usesDev ? '' : '  dev.analyst: { adapter: claude, model: synthetic-analyst }\n';
  const incidentWorkflows = incident === undefined ? '' : [
    ...(usesDev ? ['  dev: { from: "@sublang/playbook/dev/registry", roles: { analyst: dev.analyst } }'] : []),
    '  decide: { from: "@sublang/playbook/decide/registry", roles: { coder: dev.coder, reviewer: dev.reviewer } }',
    ...(github ? [
      '  branch: { from: "@sublang/playbook/branch/registry", roles: { coder: dev.coder } }',
      '  pr: { from: "@sublang/playbook/pr/registry", roles: { coder: dev.coder } }',
    ] : []),
    '',
  ].join('\n');
  await writeFile(configPath, `captain: { adapter: claude, model: synthetic-captain }\nplayers:\n  dev.coder: { adapter: claude, model: synthetic-coder }\n  dev.reviewer: { adapter: claude, model: synthetic-reviewer }\n${analystConfig}playbooks:\n  code:\n    from: "@sublang/playbook/code/registry"\n    roles: { coder: dev.coder }\n  review:\n    from: "@sublang/playbook/review/registry"\n    roles: { coder: dev.coder, reviewer: dev.reviewer }\n${callerConfig}${incidentWorkflows}`);
  const plan = await loadLaunchPlan({
    userConfigPath: configPath, loadModule, prepareRegistryModule: undefined, selectedMembers: undefined, modules: undefined,
  });
  const config = executionConfigFromPlan(plan);
  const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
  const adapterImports = { claude: async () => adapterFor(evidence) };
  const observers = [{ onRecord(record: any) { evidence.records.push(record); } }];
  let controller = await openSessionHost({ store, mode: 'new', cwd, config, loadModule, adapterImports, observers });
  let assertionsCompleted = false;
  try {
    await run({ evidence, controller, async reopen() {
      const sessionId = controller.sessionId; await controller.dispose();
      controller = await openSessionHost({ store, mode: 'continue', sessionId, config, loadModule, adapterImports, observers });
      return controller;
    } });
    assertionsCompleted = true;
  } finally {
    try {
      const evidenceDir = process.env.PLAYBOOK_INTENT_REVIEW_EVIDENCE_DIR;
      if (evidenceDir) {
        await mkdir(evidenceDir, { recursive: true });
        const name = incident !== undefined ? `${scenario}-${incident.incident}-${incident.route}-${incident.outcome}`
          : design !== undefined ? `${scenario}-${design.path}-${design.review}` : scenario;
        if (github) evidence.incident!.deliveryObservations = github.events();
        const { github: _github, ...recordedEvidence } = evidence;
        await writeFile(join(evidenceDir, `${name}.json`), JSON.stringify({ ...recordedEvidence, assertionsCompleted }, null, 2));
      }
    } finally {
      try { await controller.dispose(); }
      finally { await rm(dir, { recursive: true, force: true }); }
    }
  }
}

function expectNoPriorReviewRelay(evidence: Evidence) {
  expect(evidence.allCoderPrompts.length).toBeGreaterThan(0);
  for (const prompt of evidence.allCoderPrompts) {
    expect(prompt).not.toContain('Previous phase review');
    expect(prompt).not.toContain('evaluatedRevision');
  }
}

describe('model-free intent review through real CODE and REVIEW', () => {
  for (const scenario of Object.keys(TASK_REQUESTS) as (keyof typeof TASK_REQUESTS)[]) {
    const { request, count } = TASK_REQUESTS[scenario];
    it(`checks and reviews exactly the requested work on a four-task IR (${scenario})`, async () => {
      await fixture(scenario, async ({ controller, evidence }) => {
        const { cwd, taskCommits } = evidence;
        const base = await git(cwd, 'rev-parse', 'HEAD');
        await controller.handleBossTurn(`/code ${request}`);
        const phases = exchangesOf(evidence, 'code');
        expect(phases).toMatchObject(FEATURE_TASKS.slice(0, count).map((_, i) => ({
          stateId: i === 0 ? FIRST_PHASE : TASK_PHASE, outcome: i + 1 === count ? 'finalTask' : 'moreTasks',
        })));
        expect(evidence.allCoderPrompts).toHaveLength(count);
        const judges = codeTrace(evidence, 'judge.call.started');
        expect(judges).toHaveLength(count);
        for (const { prompt } of judges) {
          expect(prompt).toMatch(/`moreTasks` — .*another requested task still has unfinished Coder work/);
          expect(prompt).toMatch(/`finalTask` — .*all requested tasks are complete, even if other IR tasks remain unfinished/);
        }
        for (const prompt of evidence.allCoderPrompts) {
          expect(prompt).toContain(`> Original request: ${request}`);
          expect(prompt).toContain('The final IR task for this run is the last requested task.');
          expect(prompt).toContain('Name any tasks left for later requests separately. Leave those tasks and the IR open.');
          expect(prompt).toContain('If an IR criterion or test depends on a deferred task and the request does not require it');
        }
        expect(await git(cwd, 'rev-list', '--reverse', `${base}..HEAD`)).toBe(taskCommits.join('\n'));
        for (const [i, commit] of taskCommits.entries()) {
          expect(await git(cwd, 'show', '--format=', '--name-only', commit)).toBe(
            [EXISTING_IR, FEATURE_TASKS[i][1]].sort().join('\n'),
          );
        }
        const ir = await git(cwd, 'show', `HEAD:${EXISTING_IR}`);
        expect(ir).toContain(count === 4 ? 'Implementation complete.' : 'In progress.');
        const report = phases.at(-1)!.finalText;
        expect(report).toContain('The requested tasks are complete.');
        FEATURE_TASKS.forEach(([title], i) => {
          expect(ir).toContain(`${i + 1}. [${i < count ? 'x' : ' '}] ${title}.`);
          if (i >= count) expect(report).toContain(`Deferred task ${i + 1}: ${title}.`);
        });
        const head = taskCommits[count - 1];
        const tree = await git(cwd, 'rev-parse', 'HEAD^{tree}');
        expect(evidence.intentCheckRuns).toEqual([
          { check: 'feature', tree, exitCode: 0 },
          ...(count === 4 ? [{ check: 'target', tree, exitCode: 0 }] : []),
        ]);
        expect(codeTrace(evidence, 'fsm.transition').filter(step => step.from === 'check')).toMatchObject([{ to: INTENT_REVIEW }]);
        expect(codeTrace(evidence, 'playbook.call.started')).toHaveLength(1);
        expect(evidence.reviewerPrompts).toHaveLength(1);
        const [review] = evidence.reviewerPrompts;
        expect(review).toContain(await reviewScope(evidence));
        expect(review).toContain(request);
        expect(review).toContain('Check that deferred tasks and their IR remain open.');
        for (const text of [await git(cwd, 'log', '-1', '--format=%B'), report, review]) {
          expect(text).toContain('IR-040');
          expect(text).toContain(`The feature is Ready. ${FEATURE_CHECK} exited 0.`);
          expect(text).toContain(count === 4 ? `The target matches the approved text. ${TARGET_CHECK} exited 0.`
            : `Pending task 4: The target matches the approved text. Test pending task 4: ${TARGET_CHECK}`);
        }
        expect(codeTerminal(evidence).output).toEqual({
          status: 'complete', lastCodeCommit: head, finalEvaluatedRevision: head, allReviewsPassed: true,
        });
      });
    }, 45_000);
  }

  it('reviews a requested status-only update to a completed IR once as a direct phase', async () => {
    await fixture('record-maintenance', async ({ controller, evidence }) => {
      const result = await controller.handleBossTurn('/code Record my owner acceptance of completed IR-001; update only its status.');
      expect(result.snapshot.frames ?? []).toEqual([]);
      expect(evidence.subsequentCalls).toBe(0);
      expect(evidence.reviewers).toBe(1);
      const head = await git(evidence.cwd, 'rev-parse', 'HEAD');
      expect(evidence.taskCommits).toEqual([head]);
      expect(evidence.reviewerPrompts[0]).toContain(await reviewScope(evidence));
      expect(evidence.reviewerPrompts[0]).toContain('Record my owner acceptance of completed IR-001; update only its status.');
      expect(evidence.reviewRevision).toBe(head);
      expect(codeTerminal(evidence)).toMatchObject({
        outcome: 'terminal', state: { stateId: 'done' },
        output: { status: 'complete', lastCodeCommit: head, finalEvaluatedRevision: head, allReviewsPassed: true },
      });
      expect(exchangesOf(evidence, 'code')).toMatchObject([{ stateId: FIRST_PHASE, outcome: 'directImplementation' }]);
      expect(await git(evidence.cwd, 'diff', 'HEAD^', 'HEAD', '--name-only')).toBe(COMPLETED_IR);
      expect(await readFile(join(evidence.cwd, COMPLETED_IR), 'utf8')).toBe(COMPLETED_IR_TEXT.replace('Coder work complete; owner acceptance pending.', 'Owner acceptance recorded from the caller.'));
      expect(await git(evidence.cwd, 'status', '--porcelain=v1')).toBe('');
      expectNoPriorReviewRelay(evidence);
    });
  });
  it.each([
    ['standalone-verification', false],
    ['requested-ir-verification', true],
  ] as const)('verifies a one-task change before the single nested REVIEW (%s)', async (scenario, useIr) => {
    await fixture(scenario, async ({ controller, evidence }) => {
      const request = useIr ? `${GREETING_REQUEST} ${IR_REQUIREMENT}` : GREETING_REQUEST;
      const result = await controller.handleBossTurn(`/code ${request}`);
      expect(result.snapshot.frames ?? []).toEqual([]);
      expect(evidence.coderPrompts).toHaveLength(useIr ? 2 : 1);
      expect(evidence.subsequentCalls).toBe(useIr ? 1 : 0);
      expect(evidence.reviewers).toBe(1);
      expect(evidence.taskCommits).toHaveLength(useIr ? 2 : 1);
      const { cwd } = evidence;
      const head = await git(cwd, 'rev-parse', 'HEAD');
      expect(head).toBe(evidence.taskCommits.at(-1));
      expect(await git(cwd, 'rev-parse', 'HEAD^{tree}')).toBe(evidence.verifiedTree);
      expect(await git(cwd, 'show', 'HEAD:prefix.txt')).toBe('Hello');
      expect(await git(cwd, 'show', 'HEAD:recipient.txt')).toBe('Ada');
      expect(await git(cwd, 'show', 'HEAD:greeting.txt')).toBe('Hello, Ada!');
      expect(await readFile(join(cwd, 'prefix.txt'), 'utf8')).toBe('Bonjour\n');
      expect(await git(cwd, 'status', '--porcelain=v1')).toBe('M prefix.txt');

      expect(exchangesOf(evidence, 'code').map(({ stateId }) => stateId)).toEqual(useIr ? [FIRST_PHASE, TASK_PHASE] : [FIRST_PHASE]);

      const commitMessage = await git(cwd, 'show', '-s', '--format=%B', head);
      for (const run of EXPECTED_GREETING_RUNS) {
        expect(commitMessage).toContain(run);
        expect(evidence.reviewerPrompts[0]).toContain(run);
      }
      const changedPaths = (await git(cwd, 'show', '--format=', '--name-only', head)).split('\n');
      expect(changedPaths).toEqual(useIr ? ['greeting.txt', 'recipient.txt', GREETING_IR] : ['greeting.txt', 'recipient.txt']);
      const finalCoderOutput = evidence.finalCoderOutput!;
      const reviewText = [
        `> Original intent: ${request}`,
        `> ${await reviewScope(evidence)}`,
        `> Coder output: ${finalCoderOutput.split('\n').join('\n> ')}`,
      ];
      if (useIr) {
        const irCommit = evidence.taskCommits[0];
        expect(await git(cwd, 'rev-parse', 'HEAD^')).toBe(irCommit);
        expect(await git(cwd, 'show', `${irCommit}:${GREETING_IR}`)).toBe(GREETING_IR_TEXT.trim());
        expect(await git(cwd, 'show', `HEAD:${GREETING_IR}`)).toBe(GREETING_IR_TEXT.replaceAll('[ ]', '[x]').trim());
        expect(commitMessage).toContain(`final task 1 of IR-041 (${GREETING_IR})`);
        reviewText.push('', '> IR number: 041');
      }
      const reviews = codeTrace(evidence, 'playbook.call.started');
      expect(reviews).toHaveLength(1);
      expect(reviews[0]).toMatchObject({ stateId: INTENT_REVIEW, playbookId: 'review' });
      expect(reviews[0].text).toMatch(/^Review the full requested scope and all phase commits/);
      expect(reviews[0].text.endsWith('\n\n' + reviewText.join('\n'))).toBe(true);
      expect(codeTerminal(evidence)).toMatchObject({
        outcome: 'terminal', state: { stateId: 'done' },
        output: { status: 'complete', lastCodeCommit: head, finalEvaluatedRevision: head, allReviewsPassed: true },
      });
    });
  });
  it('reviews every phase commit of a multi-task intent once and verifies its review fix', async () => {
    await fixture('pass', async ({ controller, evidence }) => {
      const request = `Continue existing IR-040, task one then the final task. The feature should say Ready. ${IR_REQUIREMENT}`;
      const result = await controller.handleBossTurn(`/code ${request}`);
      expect(result.snapshot.frames ?? []).toEqual([]);
      expect(evidence.subsequentCalls).toBe(1);
      expect(evidence.coderPrompts).toHaveLength(2);
      for (const prompt of evidence.coderPrompts) expect(prompt).toContain(`> Original request: ${request}`);
      expect(evidence.reviewers).toBe(2);
      expect(codeTrace(evidence, 'playbook.call.started')).toHaveLength(1);
      const second = evidence.taskCommits[1];
      expect(evidence.taskCommits).toHaveLength(2);
      expect(evidence.coderPrompts[1]).toContain(AWAIT_ONE_REVIEW);
      expectNoPriorReviewRelay(evidence);
      const { cwd } = evidence;
      const [firstReview, cleanReview] = evidence.reviewerPrompts;
      const fixPrompt = evidence.allCoderPrompts.at(-1);
      const codeMessage = await git(cwd, 'show', '-s', '--format=%B', second);
      for (const prompt of [firstReview, fixPrompt, cleanReview]) {
        expect(prompt).toContain(`Original intent: ${request}`);
        expect(prompt).toContain(await reviewScope(evidence));
        expect(prompt).toContain('IR number: 040');
        for (const check of [TARGET_CHECK, FEATURE_CHECK]) {
          expect(prompt).toContain(`${check} exited 0 on the staged inputs.`);
        }
      }
      for (const check of [TARGET_CHECK, FEATURE_CHECK]) {
        expect(codeMessage).toContain(`${check} exited 0 on the staged inputs.`);
      }

      const head = await git(cwd, 'rev-parse', 'HEAD');
      expect(head).not.toBe(second);
      expect(await git(cwd, 'rev-parse', 'HEAD^')).toBe(second);
      expect(evidence.reviewRevision).toBe(head);
      expect(cleanReview).toContain(`> Commit under review: ${head}`);
      const fixMessage = await git(cwd, 'show', '-s', '--format=%B', head);
      for (const line of [
        `Verification for IR-040 (${EXISTING_IR}).`,
        `${FEATURE_CHECK} exited 0 in the worktree with the unrelated ending edit. Excluded that run.`,
        `${FEATURE_CHECK} exited 1 on the first staged review-fix candidate.`,
        `${FEATURE_CHECK} exited 0 on the staged review-fix inputs.`,
        `Carried the passing ${TARGET_CHECK} result from ${second} because its inputs are unchanged.`,
      ]) {
        expect(fixMessage).toContain(line);
        expect(cleanReview).toContain(line);
      }

      // Only the feature changed, making its CODE-era pass stale and leaving the target's pass valid.
      expect(await git(cwd, 'diff', second, head, '--name-only')).toBe('feature.txt');
      const codeTree = await git(cwd, 'rev-parse', `${second}^{tree}`);
      const fixTree = await git(cwd, 'rev-parse', 'HEAD^{tree}');
      expect(evidence.intentCheckRuns).toEqual([
        { check: 'target', tree: codeTree, exitCode: 0 },
        { check: 'feature', tree: codeTree, exitCode: 0 },
        { check: 'feature', tree: undefined, exitCode: 0 },
        { check: 'feature', tree: expect.any(String), exitCode: 1 },
        { check: 'feature', tree: fixTree, exitCode: 0 },
      ]);
      const failedTree = evidence.intentCheckRuns[3].tree;
      expect(await git(cwd, 'show', `${failedTree}:feature.txt`)).toBe('Ready: typo');
      expect(await git(cwd, 'show', 'HEAD:feature-ending.txt')).toBe('feature');
      expect(await readFile(join(cwd, 'feature-ending.txt'), 'utf8')).toBe('typo\n');
      expect(await git(cwd, 'status', '--porcelain=v1')).toBe('M feature-ending.txt');

      const reviews = exchangesOf(evidence, 'review');
      expect(reviews).toMatchObject([
        { stateId: FIRST_REVIEW, outcome: 'hasFindings' },
        { stateId: FIX, outcome: 'committed' },
        { stateId: FIX_REVIEW, outcome: 'noFindings' },
      ]);
      expect(codeTrace(evidence, 'playbook.call.finished')).toContainEqual(expect.objectContaining({
        playbookId: 'review',
        result: expect.objectContaining({ output: {
          verdict: 'clean', evaluatedRevision: head, reviewerOutput: reviews.at(-1)?.finalText,
        } }),
      }));
      expect(codeTerminal(evidence)).toMatchObject({
        outcome: 'terminal', state: { stateId: 'done' },
        output: { status: 'complete', lastCodeCommit: second, finalEvaluatedRevision: head, allReviewsPassed: true },
      });
      expect((await git(cwd, 'log', '--format=%s')).split('\n')).toHaveLength(4);
    });
  });
  it('restores a later task across a genuinely new owner question before the one REVIEW', async () => {
    await fixture('restore', async ({ controller, evidence, reopen }) => {
      const parked = await controller.handleBossTurn('/code continue existing IR-040');
      const frame = parked.snapshot.frames.at(-1)!;
      expect(frame.runtime.state.stateId).toBe('awaitBossReply');
      expect(evidence.reviewers).toBe(0);
      const reopened = await reopen();
      await reopened.handleBossTurn('Use the explicit new synthetic owner-approved local target.');
      expect(evidence.subsequentCalls).toBe(2);
      expect(evidence.coderPrompts[2]).toContain('Boss ⟶');
      expect(evidence.coderPrompts[2]).toContain(AWAIT_ONE_REVIEW);
      expect(evidence.reviewers).toBe(2);
      const second = evidence.taskCommits[1];
      expect(evidence.reviewerPrompts[0]).toContain(await reviewScope(evidence));
      expectNoPriorReviewRelay(evidence);
      expect(codeTerminal(evidence)).toMatchObject({
        outcome: 'terminal', state: { stateId: 'done' },
        output: { status: 'complete', lastCodeCommit: second, allReviewsPassed: true },
      });
    });
  });
  for (const scenario of ['transport-failed', 'malformed-child'] as const) {
    it(`keeps every task commit when the intent's ${scenario} REVIEW does not pass`, async () => {
      await fixture(scenario, async ({ controller, evidence }) => {
        const result = await controller.handleBossTurn('/code continue existing IR-040');
        expect(evidence.subsequentCalls).toBe(1);
        expect(evidence.coderPrompts).toHaveLength(2);
        expect(evidence.reviewers).toBe(1);
        expect(evidence.taskCommits).toHaveLength(2);
        const second = evidence.taskCommits[1];
        expect(await git(evidence.cwd, 'rev-parse', 'HEAD')).toBe(second);
        expect(await git(evidence.cwd, 'rev-parse', 'HEAD^')).toBe(evidence.taskCommits[0]);
        expect(result.snapshot.lastSettlementStatus).not.toBe('rejected');
        expect(await git(evidence.cwd, 'status', '--porcelain=v1')).toBe('');
        if (scenario === 'malformed-child') {
          expect(codeTerminal(evidence)).toMatchObject({
            outcome: 'terminal', state: { stateId: 'reviewFailed' },
            output: { status: 'review-failed', lastCodeCommit: second },
          });
        }
      });
    });
  }

  it.each([
    { path: 'new-ir', review: 'clean' },
    { path: 'direct', review: 'conditional' },
    { path: 'direct', review: 'conditional-clean-only' },
    { path: 'existing-ir', review: 'clean', restore: true },
    { path: 'existing-ir', review: 'reversed' },
    { path: 'direct', review: 'missing-report' },
    { path: 'direct', review: 'extra-field' },
  ] as const)('settles the inherited design on the $path path with $review REVIEW', async (design: DesignCase) => {
    await fixture('design-corrections', async ({ controller, evidence, reopen }) => {
      const { cwd } = evidence;
      const conditional = design.review === 'conditional' || design.review === 'conditional-clean-only';
      const synthesizedDesign = await git(cwd, 'rev-parse', 'HEAD');
      const designRun = await controller.handleBossTurn(`/review ${DESIGN_REQUEST} Design commit: ${synthesizedDesign}.`);
      expect(designRun.snapshot.frames ?? []).toEqual([]);
      const designRevision = await git(cwd, 'rev-parse', 'HEAD');
      expect(designRevision).not.toBe(synthesizedDesign);
      const designExchanges = exchangesOf(evidence, 'review');
      expect(designExchanges.at(-1)).toMatchObject({
        roleId: 'reviewer', stateId: FIX_REVIEW, finalText: DESIGN_REPORT, outcome: 'readyWithFindings',
      });
      expect(evidence.design?.designRounds).toBe(3);
      const assessment = { verdict: 'ready-with-findings', evaluatedRevision: designRevision, reviewerOutput: DESIGN_REPORT } as const;
      const [designTerminal] = workflowTrace(evidence, 'review', 'boss.input.settled');
      expect(designTerminal).toMatchObject({
        terminal: { kind: 'success', stateId: 'passedWithFindings' },
        output: assessment,
      });
      evidence.design!.assessment = assessment;

      const request = design.path === 'new-ir'
        ? `Display the approved status label and record the audience. ${IR_REQUIREMENT}`
        : design.path === 'existing-ir' ? 'Continue existing IR-042 for the approved status display.' : 'Display the approved status label directly.';
      let result = await controller.handleBossTurn(`/design-caller ${request}`);
      if (design.restore) {
        expect(result.snapshot.frames?.map((frame: PlaybookCaptainFrameSnapshot) => [frame.playbookId, frame.runtime.state.stateId])).toEqual([
          ['design-caller', 'runCode'], ['code', 'awaitBossReply'],
        ]);
        expect(evidence.taskCommits).toHaveLength(1);
        expect(evidence.reviewers).toBe(0);
        const reopened = await reopen();
        result = await reopened.handleBossTurn('Use the internal display audience.');
      }
      expect(result.snapshot.frames?.map((frame: PlaybookCaptainFrameSnapshot) => [frame.playbookId, frame.runtime.state.stateId]) ?? []).toEqual([]);
      const head = await git(cwd, 'rev-parse', 'HEAD');
      const firstPhaseIndex = design.path === 'new-ir' ? 1 : 0;
      const firstImplementationCommit = evidence.taskCommits[firstPhaseIndex];
      const lastCodeCommit = evidence.taskCommits.at(-1);
      expect(evidence.taskCommits).toHaveLength(design.path === 'direct' ? 1 : firstPhaseIndex + 2);
      expect(evidence.coderPrompts.every(prompt => prompt.includes(`> Original request: ${request}`))).toBe(true);
      for (const prompt of evidence.coderPrompts) {
        expect(prompt).toContain(DESIGN_CORRECTION_ASSIGNMENT);
        for (const line of DESIGN_REPORT.split('\n')) expect(prompt).toContain(line);
      }
      if (design.path === 'new-ir') {
        const [irCommit] = evidence.taskCommits;
        expect(await git(cwd, 'show', '--format=', '--name-only', irCommit)).toBe(DESIGN_IR);
        expect(await git(cwd, 'show', `${irCommit}:${DESIGN_IR}`)).toBe(NEW_DESIGN_IR_TEXT.trim());
        expect(await git(cwd, 'rev-parse', `${firstImplementationCommit}^`)).toBe(irCommit);
      }
      const phases = exchangesOf(evidence, 'code').filter(({ outcome }) => outcome !== 'needsBossReply');
      expect(phases.map(({ stateId }) => stateId)).toEqual(evidence.taskCommits.map((_, index) => index === 0 ? FIRST_PHASE : TASK_PHASE));

      const reviewCalls = codeTrace(evidence, 'playbook.call.started');
      expect(reviewCalls).toHaveLength(1);
      expect(reviewCalls[0]).toMatchObject({ stateId: INTENT_REVIEW, playbookId: 'review' });
      const reviewRequest = reviewCalls[0].text;
      expect(reviewRequest).toContain(`> Original intent: ${request}`);
      expect(reviewRequest).toContain(DESIGN_CORRECTION_ASSIGNMENT);
      for (const line of DESIGN_REPORT.split('\n')) expect(reviewRequest).toContain(line);
      expect(reviewRequest).toContain(await reviewScope(evidence));

      const finalReview = exchangesOf(evidence, 'review').slice(designExchanges.length).at(-1)!;
      expect(finalReview).toMatchObject({
        roleId: 'reviewer', stateId: conditional || design.review === 'reversed' ? REBUTTAL_REVIEW : FIRST_REVIEW,
      });
      const reviewResult = codeTrace(evidence, 'playbook.call.finished')[0]?.result;
      const terminal = codeTerminal(evidence);
      const reviewerOutput = finalReview.finalText;
      if (design.review === 'reversed') {
        expect(evidence.reviewers).toBe(3);
        expect(head).toBe(lastCodeCommit);
        const blockingAssessment = { verdict: 'blocked', evaluatedRevision: head, reviewerOutput };
        expect(reviewerOutput).toContain(`D2 held at ${firstImplementationCommit} and was reversed at ${head}.`);
        expect(reviewResult).toMatchObject({ terminal: { stateId: 'unsettled', kind: 'success' } });
        expect(reviewResult.output).toEqual(blockingAssessment);
        expect(terminal).toMatchObject({ state: { stateId: 'reviewBlocked' } });
        expect(terminal.output).toEqual({ status: 'review-blocked', lastCodeCommit, assessment: blockingAssessment });
      } else if (design.review === 'missing-report' || design.review === 'extra-field') {
        expect(evidence.reviewers).toBe(1);
        expect(head).toBe(lastCodeCommit);
        expect(reviewResult).toMatchObject({ terminal: { stateId: 'done', kind: 'success' } });
        expect(reviewResult.output).toEqual({
          verdict: 'clean',
          evaluatedRevision: head,
          ...(design.review === 'extra-field' ? { reviewerOutput, extra: 'unrecognized evidence' } : {}),
        });
        expect(terminal).toMatchObject({ state: { stateId: 'reviewFailed' } });
        expect(terminal.output).toEqual({
          status: 'review-failed', lastCodeCommit,
          error: { name: 'InvalidReviewResult', message: 'Playbook review returned an invalid record.' },
        });
      } else if (conditional) {
        expect(evidence.reviewers).toBe(3);
        expect(await git(cwd, 'rev-parse', 'HEAD^')).toBe(lastCodeCommit);
        expect(reviewerOutput).toBe(evidence.design?.implementationReport);
        expect(reviewResult).toMatchObject({ terminal: { stateId: 'passedWithFindings', kind: 'success' } });
        expect(reviewResult.output).toEqual({ verdict: 'ready-with-findings', evaluatedRevision: head, reviewerOutput });
        expect(terminal.state.stateId).toBe('passedWithFindings');
        expect(terminal.output).toEqual({
          status: 'ready-with-findings', lastCodeCommit, finalEvaluatedRevision: head, reviewerOutput,
        });
        if (design.review === 'conditional-clean-only') {
          expect(workflowTrace(evidence, 'design-caller', 'playbook.call.started').map(call => call.playbookId)).toEqual(['code']);
          expect(workflowTrace(evidence, 'design-caller', 'boss.input.settled')).toMatchObject([{
            outcome: 'terminal',
            terminal: { stateId: 'stopped', kind: 'failure' },
          }]);
        }
      } else {
        expect(evidence.reviewers).toBe(1);
        expect(reviewResult.output).toEqual({ verdict: 'clean', evaluatedRevision: head, reviewerOutput });
        expect(terminal.state.stateId).toBe('done');
        expect(terminal.output).toEqual({
          status: 'complete', lastCodeCommit, finalEvaluatedRevision: head, allReviewsPassed: true,
        });
      }
    }, design);
  }, 45_000);

  for (const [scenario, timeout] of [
    ['standalone-follow-up', 45_000],
    ['standalone-follow-up-boss-reply', 120_000],
  ] as const) {
    it(`delivers the complete conditional review to CODE on ${scenario}`, async () => {
      await fixture(scenario, async ({ controller, evidence, reopen }) => {
        let result = await controller.handleBossTurn(`/code ${GREETING_WITH_REVIEW_USE}`);
        if (scenario === 'standalone-follow-up-boss-reply') {
          const parked = assertPlaybookCaptainShellSnapshot(result.snapshot);
          const review = parked.frames?.at(-1);
          expect(review?.playbookId).toBe('review');
          expect(review?.runtime.pendingBossQuestions).toMatchObject([{ question: FINAL_REVIEW_QUESTION }]);
          result = await (await reopen()).handleBossTurn(FINAL_REVIEW_ANSWER);
        }
        const firstCommit = evidence.taskCommits[0];
        const review = exchangesOf(evidence, 'review').at(-1)!;
        expect(evidence.taskCommits).toHaveLength(1);
        expect(evidence.reviewers).toBe(scenario === 'standalone-follow-up' ? 3 : 4);
        expect(review).toMatchObject({ roleId: 'reviewer', stateId: REBUTTAL_REVIEW, outcome: 'readyWithFindings' });
        const reviewerOutput = review.finalText;
        expect(reviewerOutput).toContain('F1 · Update the link in delivery.md');
        const returned = codeTrace(evidence, 'playbook.call.finished').filter(call => call.result.status === 'ok');
        expect(returned).toMatchObject([{
          result: {
            terminal: { stateId: 'passedWithFindings', kind: 'success' },
            output: {
              verdict: 'ready-with-findings', evaluatedRevision: firstCommit, reviewerOutput,
            },
          },
        }]);
        expect(codeTrace(evidence, 'fsm.transition').at(-1)?.state.stateId).toBe('passedWithFindings');
        const reply = lastBossReply(evidence);
        expect(reply).toContain('The actual current workflow state and owner question are preserved.');
        expect(result.snapshot.journal.findLast(entry => entry.kind === 'reply')?.payload).toBe(reply);
        expect(await git(evidence.cwd, 'show', `${firstCommit}:delivery.md`)).toBe('See [policy](old-policy.md).');
      });
    }, timeout);
  }
});

describe('model-free review at the round bound through compiled DEV', () => {
  it.each([
    { incident: 'citations', route: 'local', outcome: 'clean' },
    { incident: 'citations', route: 'pr', outcome: 'clean' },
    { incident: 'adoption', route: 'local', outcome: 'clean' },
    { incident: 'adoption', route: 'pr', outcome: 'clean' },
    { incident: 'citations', route: 'local', outcome: 'follow-up' },
    { incident: 'citations', route: 'pr', outcome: 'follow-up' },
    { incident: 'citations', route: 'local', outcome: 'mixed-blocker' },
    { incident: 'adoption', route: 'local', outcome: 'unclassified' },
    { incident: 'adoption', route: 'local', outcome: 'disputed' },
    { incident: 'citations', route: 'pr', outcome: 'unverified-repair' },
  ] as const)('carries the $incident design on the $route route through $outcome', async (incident: IncidentCase) => {
    await fixture('dev-incident', async ({ controller, evidence }) => {
      const { cwd, github } = evidence;
      const design = INCIDENTS[incident.incident];
      const scripted = evidence.incident!;
      const result = await controller.handleBossTurn(`/dev ${incidentRequest(incident)}`);
      const { frames } = assertPlaybookCaptainShellSnapshot(result.snapshot);
      expect(frames?.map(({ playbookId, runtime }) => `${playbookId}:${runtime.state.stateId}`) ?? []).toEqual([]);

      const trace: PlaybookTraceEvent[] = evidence.records
        .filter(record => record.type === 'captain_telemetry' && record.topic === 'playbook.trace')
        .map(record => record.payload)
        .filter(event => ['dev', 'branch', 'decide', 'review', 'code', 'pr'].includes(event.playbookId));
      const devInputs = trace.filter(event => event.playbookId === 'dev' && event.type === 'boss.input.received');
      expect(devInputs).toHaveLength(1);
      const { rootSessionId } = devInputs[0];
      expect(new Set(trace.map(event => event.rootSessionId))).toEqual(new Set([rootSessionId]));
      const [devTerminal] = workflowTrace(evidence, 'dev', 'boss.input.settled');
      const [decideTerminal] = workflowTrace(evidence, 'decide', 'boss.input.settled');
      const [designTerminal] = workflowTrace(evidence, 'review', 'boss.input.settled');
      const decideCalls = workflowTrace(evidence, 'decide', 'playbook.call.started');
      expect(decideCalls).toHaveLength(1);
      const designReviewRequest = decideCalls[0].text;

      const [decideCommit, firstDisposition, secondDisposition] = scripted.designCommits;
      const designRevision = secondDisposition ?? firstDisposition;
      expect(designReviewRequest).toContain(decideCommit);
      expect(designReviewRequest).toContain('The decision will guide implementation.');
      expect(designRevision).not.toBe(decideCommit);
      const blocked = incidentBlocker(incident) !== undefined;
      const reviewExchanges = exchangesOf(evidence, 'review');
      const designExchanges = reviewExchanges.slice(0, 5);
      expect(designExchanges).toMatchObject([
        { roleId: 'reviewer', stateId: FIRST_REVIEW },
        { roleId: 'coder', outcome: 'committed' },
        { roleId: 'reviewer', stateId: FIX_REVIEW },
        { roleId: 'coder', outcome: secondDisposition === undefined ? 'rejectedAll' : 'committed' },
        { roleId: 'reviewer', outcome: blocked ? 'hasFindings' : 'readyWithFindings' },
      ]);
      expect(scripted.designReviews).toBe(3);
      expect(scripted.designDispositions).toBe(2);
      const designReviews = designExchanges.filter(({ roleId }) => roleId === 'reviewer');
      expect(designReviews.map(({ finalText }) => finalText.match(/^\w+ · /gm)?.length)).toEqual(
        design.roundCounts.map(count => count + Number(blocked)),
      );
      const assessment = {
        verdict: blocked ? 'blocked' : 'ready-with-findings',
        evaluatedRevision: designRevision,
        reviewerOutput: incidentDesignReport(incident, 3),
      };
      expect(designReviews.at(-1)).toMatchObject({ playerId: 'dev.reviewer', finalText: assessment.reviewerOutput });
      const reply = lastBossReply(evidence);
      expect(evidence.records.filter(record => record.type === 'captain_reply')).toHaveLength(1);
      expect(reply).not.toContain('\nSDLC-Review/1 ');
      const devCalls = workflowTrace(evidence, 'dev', 'playbook.call.started');
      const branchSequence = github ? ['branch'] : [];
      if (blocked) {
        expect(designTerminal).toMatchObject({
          terminal: { kind: 'success', stateId: 'unsettled' },
          output: assessment,
        });
        expect(decideTerminal).toMatchObject({
          terminal: { kind: 'failure', stateId: 'reviewBlocked' },
          output: { status: 'review-blocked', lastDecideCommit: decideCommit, assessment },
        });
        expect(devTerminal).toMatchObject({
          terminal: { kind: 'failure' },
          output: { status: 'child-failed', childResult: { playbookId: 'decide', status: 'ok', output: decideTerminal.output } },
        });
        expect(devCalls.map(call => call.playbookId)).toEqual([...branchSequence, 'decide']);
        expect(trace.filter(event => event.playbookId === 'code')).toEqual([]);
        expect(reviewExchanges).toEqual(designExchanges);
        expect(evidence.taskCommits).toEqual([]);
        expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(designRevision);
        expect(controller.listShellActions().map(({ id }) => id)).not.toContain('close-delivered');
        return;
      }

      expect(designTerminal).toMatchObject({
        terminal: { kind: 'success', stateId: 'passedWithFindings' },
        output: assessment,
      });
      expect(decideTerminal).toMatchObject({
        terminal: { kind: 'success', stateId: 'readyWithFindings' },
        output: { status: 'ready-with-findings', decideCommit, evaluatedRevision: designRevision, reviewerOutput: assessment.reviewerOutput },
      });
      const expectsPublication = github !== undefined && incident.outcome !== 'follow-up';
      expect(devCalls.map(call => call.playbookId)).toEqual([
        ...branchSequence, 'decide', 'code', ...(expectsPublication ? ['pr'] : []),
      ]);
      if (github) {
        const [branchResult] = workflowTrace(evidence, 'branch', 'boss.input.settled');
        expect(branchResult).toMatchObject({ terminal: { kind: 'success' }, output: {
          status: 'branched', branch: github.branch, baseRevision: scripted.branchBase, issueSummary: incidentRequest(incident),
        } });
      }
      const codeRequest: string = devCalls.find(call => call.playbookId === 'code').text;
      expect(codeRequest).toContain(`> DECIDE commit: ${decideCommit}`);
      expect(codeRequest).toContain(`> Evaluated revision: ${designRevision}`);
      expect(codeRequest).toContain('> Design corrections: Settle these findings in the first implementation task.');
      for (const line of assessment.reviewerOutput.split('\n')) expect(codeRequest).toContain(line);
      const deliveryScope = incidentDeliveryScope(scripted, codeRequest);
      expect(codeRequest).toContain(deliveryScope);

      const [irCommit, firstImplementationCommit, lastCodeCommit] = evidence.taskCommits;
      expect(evidence.taskCommits).toHaveLength(3);
      const finalEvaluatedRevision = evidence.reviewRevision!;
      expect(await git(cwd, 'rev-parse', `${irCommit}^`)).toBe(designRevision);
      expect(await git(cwd, 'rev-parse', `${firstImplementationCommit}^`)).toBe(irCommit);
      expect(await git(cwd, 'show', '--format=', '--name-only', irCommit)).toBe(INCIDENT_IR);
      expect(await git(cwd, 'show', `${irCommit}:${INCIDENT_IR}`)).toBe(incidentIr(incident).trim());
      expect(await git(cwd, 'show', `${irCommit}:${INCIDENT_DRAFT_PATH}`)).toBe(incidentDesignFile(incident, 1).trim());
      const correctedDesign = incidentImplementation(incident)[INCIDENT_DRAFT_PATH].trim();
      expect(await git(cwd, 'show', `${firstImplementationCommit}:${INCIDENT_DRAFT_PATH}`)).toBe(correctedDesign);
      expect(await git(cwd, 'show', `${finalEvaluatedRevision}:${INCIDENT_DRAFT_PATH}`)).toBe(correctedDesign);
      expect(exchangesOf(evidence, 'code').map(({ outcome }) => outcome)).toEqual([
        'newIr', 'moreTasks', 'finalTask', ...(scripted.repair ? ['directImplementation'] : []),
      ]);
      const independentReviews = codeTrace(evidence, 'playbook.call.started');
      expect(independentReviews).toHaveLength(scripted.repair ? 2 : 1);
      const implementationReviewRequest: string = independentReviews[0].text;
      expect(implementationReviewRequest).toContain(deliveryScope);
      expect(implementationReviewRequest).toContain(await reviewScope(evidence));
      expect(implementationReviewRequest).toContain('Verify each correction independently at that commit and at the final evaluated revision:');
      for (const line of assessment.reviewerOutput.split('\n')) expect(implementationReviewRequest).toContain(line);

      const codeResult = codeTerminal(evidence);
      const independentResult = codeTrace(evidence, 'playbook.call.finished')[0]?.result;
      const { playerId, finalText: reviewerOutput } = reviewExchanges.slice(5)
        .filter(({ roleId }) => roleId === 'reviewer')[evidence.reviewers - 1]!;
      expect(playerId).toBe('dev.reviewer');
      expect(independentResult.output).toEqual({
        verdict: incident.outcome === 'follow-up' ? 'ready-with-findings' : 'clean',
        evaluatedRevision: finalEvaluatedRevision,
        reviewerOutput,
      });
      const codeRevisions = { lastCodeCommit, finalEvaluatedRevision };
      if (incident.outcome === 'follow-up') {
        expect(evidence.reviewers).toBe(3);
        expect(scripted.implementationDispositions).toBe(2);
        expect(finalEvaluatedRevision).not.toBe(lastCodeCommit);
        expect(reviewerOutput).toContain(DELIVERY_FOLLOW_UP);
        expect(codeResult.output).toEqual({ status: 'ready-with-findings', ...codeRevisions, reviewerOutput });
        expect(devTerminal).toMatchObject({
          terminal: { kind: 'failure' },
          output: { status: 'child-failed', childResult: { playbookId: 'code', status: 'ok', output: codeResult.output } },
        });
        const stop = result.snapshot.journal.findLast(entry => entry.kind === 'outcome')?.payload;
        if (github) {
          expect(stop?.delivery).toMatchObject({ command: '/dev', complete: false, milestones: [{ key: 'dev/branch', complete: false }] });
        } else expect(stop?.delivery).toBeUndefined();
        expect(controller.listShellActions().map(({ id }) => id)).not.toContain('close-delivered');
        expect(await git(cwd, 'show', `${finalEvaluatedRevision}:delivery.md`)).toBe(DELIVERY_CITATION);
        if (github) {
          expect(github.events().filter(event => event.ref !== 'refs/heads/main')).toEqual([]);
          expect(github.remote('rev-parse', 'main')).toBe(scripted.base);
        }
      } else {
        expect(evidence.reviewers).toBe(1);
        expect(finalEvaluatedRevision).toBe(lastCodeCommit);
        expect(codeResult.output).toEqual({ status: 'complete', ...codeRevisions, allReviewsPassed: true });
        if (!github) {
          expect(devTerminal).toMatchObject({
            terminal: { kind: 'success' },
            output: { status: 'complete', childPlaybookId: 'code', childOutput: codeResult.output },
          });
          expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(finalEvaluatedRevision);
        } else {
          const prRequest = devCalls.find(call => call.playbookId === 'pr').text;
          expect(prRequest).toContain(deliveryScope);
          expect(prRequest).toContain(`CODE commit: ${lastCodeCommit}`);
          expect(prRequest).toContain(`Evaluated revision: ${finalEvaluatedRevision}`);
          expect(prRequest).toContain('CODE review: passed');
          expect(prRequest).not.toContain(assessment.reviewerOutput);
          const [prTerminal] = workflowTrace(evidence, 'pr', 'boss.input.settled');
          const observations = github.events();
          expect(observations.filter(({ operation, ref }) => operation === 'push' && ref === `refs/heads/${github.branch}`))
            .toEqual([expect.objectContaining({ head: finalEvaluatedRevision })]);
          expect(observations).toContainEqual({ operation: 'create', head: finalEvaluatedRevision });
          expect(github.remote('show', `${finalEvaluatedRevision}:${INCIDENT_DRAFT_PATH}`)).toBe(correctedDesign);
          if (incident.outcome === 'unverified-repair') {
            const repair = scripted.repair!;
            expect(repair).toMatchObject({ reviewRounds: 3, dispositions: 2 });
            expect(await git(cwd, 'rev-parse', `${repair.revision}^`)).toBe(finalEvaluatedRevision);
            expect(await git(cwd, 'write-tree')).toBe(await git(cwd, 'rev-parse', `${repair.revision}^{tree}`));
            expect(await runCheck(await stagedSnapshot(cwd), 'check-ci.cjs')).toBe(0);
            expect(observations.filter(({ operation }) => operation === 'check'))
              .toEqual([{ operation: 'check', head: finalEvaluatedRevision, conclusion: 'FAILURE' }]);
            expect(github.remote('rev-parse', github.branch)).toBe(finalEvaluatedRevision);
            expect(github.remote('rev-parse', 'main')).toBe(scripted.base);
            expect(prTerminal).toMatchObject({ terminal: { kind: 'failure', stateId: 'fixFailed' }, output: {
              status: 'not-merged', reason: 'fix-failed', childResult: { playbookId: 'code', output: {
                status: 'review-blocked', lastCodeCommit: repair.revision, assessment: {
                  verdict: 'blocked', evaluatedRevision: repair.revision, reviewerOutput: MISSING_REPAIR_CHECK,
                },
              } },
            } });
            expect(devTerminal).toMatchObject({ terminal: { kind: 'failure' }, output: {
              status: 'child-failed', childResult: { playbookId: 'pr', status: 'ok', output: prTerminal.output },
            } });
          } else {
            const merged = github.remote('rev-parse', 'main');
            expect(observations).toContainEqual({ operation: 'check', head: finalEvaluatedRevision, conclusion: 'SUCCESS' });
            expect(observations).toContainEqual(expect.objectContaining({ operation: 'merge', head: finalEvaluatedRevision, mergeCommit: merged }));
            expect(github.remote('rev-list', '--parents', '-1', merged)).toBe(`${merged} ${scripted.base} ${finalEvaluatedRevision}`);
            expect(github.remote('rev-parse', `${merged}^{tree}`)).toBe(scripted.implementationEvidence!.tree);
            expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(merged);
            expect(prTerminal).toMatchObject({ terminal: { kind: 'success', stateId: 'mergedLocalUpdated' }, output: {
              status: 'merged', pullRequest: github.pullRequest, pullRequestUrl: github.pullRequestUrl, localDefaultUpdated: true,
            } });
            expect(devTerminal).toMatchObject({ terminal: { kind: 'success' }, output: {
              status: 'complete', childPlaybookId: 'pr', childOutput: prTerminal.output,
            } });
          }
        }
      }
      expect(await git(cwd, 'status', '--porcelain=v1')).toBe('');
    }, incident);
  }, 90_000);

  it('refuses a clean review of a narrower scope at the right OID before pushing', async () => {
    await fixture('dev-incident', async ({ controller, evidence }) => {
      const { cwd, github } = evidence;
      const incident = evidence.incident!;
      await git(cwd, 'switch', '-qc', github!.branch);
      expect(await runCheck(await stagedSnapshot(cwd), '-e',
        `require('node:assert/strict').equal(require('node:fs').readFileSync('${AUTHORIZED_DELIVERY_PATH}', 'utf8'), ${JSON.stringify(AUTHORIZED_DELIVERY)})`)).toBe(0);
      await commitTask(evidence, { 'verification.md': `${NARROW_VERIFICATION}\n` }, 'docs: record the delivery brief check');
      const initialObservations = github!.events();
      const [revision] = evidence.taskCommits;
      await controller.handleBossTurn(`/review ${NARROW_REVIEW_REQUEST}`);
      const [review] = workflowTrace(evidence, 'review', 'boss.input.settled');
      expect(review).toMatchObject({ terminal: { kind: 'success', stateId: 'done' }, output: {
        verdict: 'clean', evaluatedRevision: revision, reviewerOutput: expect.stringContaining(NARROW_VERIFICATION),
      } });
      incident.narrowAssessment = review.output;
      await controller.handleBossTurn([
        `/pr Publish the full change from origin/main for ${github!.repository}.`,
        `Evaluated revision: ${revision}`,
        `Review request: ${NARROW_REVIEW_REQUEST}`,
        `Review verdict: ${review.output.verdict}`,
        review.output.reviewerOutput,
      ].join('\n'));
      const [pr] = workflowTrace(evidence, 'pr', 'boss.input.settled');
      expect(pr).toMatchObject({ terminal: { kind: 'failure', stateId: 'notPublished' }, output: {
        status: 'not-merged', reason: 'not-published', coderOutput: expect.stringContaining('Publication refused for incomplete review scope.'),
      } });
      expect(github!.events()).toEqual(initialObservations);
      expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(revision);
      expect(github!.remote('rev-parse', 'main')).toBe(incident.base);
    }, { incident: 'citations', route: 'pr', outcome: 'narrow-review' });
  }, 90_000);
});
