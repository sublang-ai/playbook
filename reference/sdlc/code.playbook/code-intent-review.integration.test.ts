// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>
// Deterministic provider boundary; real CODE, REVIEW, host and Git effects.

import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { createEvent, type AgentAdapter, type AgentEvent, type AgentOptions } from '@sublang/cligent';
import { describe, expect, it } from 'vitest';
import { assign, createMachine, type DoneActorEvent } from 'xstate';
import { decodeReviewHandoff, encodeReviewHandoff, type ReviewReport } from '../../../src/review-handoff.js';
import type { PlaybookTraceEvent } from '../../../src/runtime.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import codeEntry from './code.registry.js';
import decideEntry from '../decide.playbook/decide.registry.js';
import devEntry from '../dev.playbook/dev.registry.js';
import reviewEntry from '../review.playbook/review.registry.js';
import { loadLaunchPlan } from './bin/launch-config.js';
import { executionConfigFromPlan } from './bin/run.js';
import { assertPlaybookCaptainShellSnapshot, type PlaybookCaptainFrameSnapshot, type PlaybookCaptainRegistryEntry } from './playbook-captain.js';
import { createSessionStore, type SessionProgressChange } from './session-store.js';
import { openSessionHost, type SessionHostController } from './session-host.js';

const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
  (await exec('git', ['-c', 'commit.gpgsign=false', ...args], { cwd })).stdout.trim();
type Scenario = 'pass' | 'restore' | 'transport-failed' | 'malformed-child' | 'record-maintenance'
  | 'standalone-verification' | 'dev-verification' | 'design-handoff' | 'standalone-follow-up'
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
const AWAIT_ONE_REVIEW = 'The earlier phases of this intent await the one REVIEW that follows its final task';
const DEV_IR_REQUIREMENT = 'Create or continue an IR for this change, even for a single task.';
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

const DESIGN_REQUEST = 'Review the approved display policy in design.md for its first implementation task.';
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
const FINAL_REVIEW_QUESTION = 'Which approved page should the follow-up cite, display-policy.md or recipient-policy.md?';
const FINAL_REVIEW_ANSWER = 'Use display-policy.md as the approved target for the local delivery follow-up.';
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
  review: 'clean' | 'conditional' | 'conditional-legacy' | 'reversed' | 'missing-witness' | 'mismatched-witness';
  restore?: true;
}

interface DesignEvidence extends DesignCase {
  report?: ReviewReport;
  designRounds: number;
  implementationReport?: string;
}

const INCIDENT_IR = 'specs/intents/043-implement-design.md';
const INCIDENT_CHECK = 'node check-incident.cjs';
const INCIDENT_CHECK_RESULT = `${INCIDENT_CHECK} exited 0 on the staged inputs.`;
const INCIDENT_DRAFT_PATH = 'design.md';
const STALE_CLOSE_RULE = '[[delivered-runs-4](delivered-runs.md#delivered-runs-4)]';
const CLOSE_ELIGIBILITY_RULE = '[[playbook-captain-62](playbook-captain.md#playbook-captain-62)]';
const UNTESTABLE_ADOPTION_CLAUSE = 'Adoption acceptance shall reject a semantic change presented under the same identifier.';
const OBSERVABLE_ADOPTION_CASES = [
  'Accept v1 when both definitions declare the supported identifier.',
  'Leave v1 unadopted when neither definition declares it.',
  'Refuse v1 when only one definition declares it or the identifiers differ.',
].join('\n');
const DELIVERY_CITATION = 'See [delivery rules](old-policy.md).';
const MISSING_DELIVERY_RECORD = 'F0 · Document the approved local delivery destination.';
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
  outcome: 'clean' | 'follow-up' | 'mixed-blocker' | 'unclassified' | 'disputed';
};

interface IncidentEvidence extends IncidentCase {
  designReviews: number;
  designDispositions: number;
  designCommits: string[];
  implementationDispositions: number;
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

function lastBossReply(evidence: Evidence): string {
  return evidence.records.filter(({ type }) => type === 'captain_reply').at(-1)?.text;
}

function reviewQuotes(reply: string): string[] {
  return reply.split('\n').flatMap((line) => {
    const quoted = /^Reviewer \(exchange [\da-f-]+\) reported (".*")$/u.exec(line);
    return quoted === null ? [] : [JSON.parse(quoted[1])];
  });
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

async function scriptDesignHandoff(evidence: Evidence, design: DesignEvidence, body: string, prompt: string, model?: string) {
  const { cwd } = evidence;
  if (design.report === undefined) {
    expect(evidence.taskCommits).toEqual([]);
    if (model === 'synthetic-reviewer') {
      design.designRounds++;
      evidence.marker = ['DESIGN_FINDINGS', 'FINDINGS', 'READY'][design.designRounds - 1];
      return [
        'The design notes omit the agreed locale and audience. Record both before CODE can proceed.',
        'The locale is recorded. Record the agreed audience before CODE can proceed.',
        DESIGN_REPORT,
      ][design.designRounds - 1];
    }
    expect(body).toMatch(/^For each review item/);
    const notes = design.designRounds === 1 ? 'Locale: en-US.' : 'Locale: en-US. Audience: internal.';
    await writeFile(join(cwd, 'design-notes.md'), `${notes}\n`);
    await git(cwd, 'add', 'design-notes.md');
    await git(cwd, 'commit', '-qm', `docs: record design decision ${design.designRounds}`);
    evidence.marker = 'FIXED';
    return `Committed the agreed design metadata. ${notes}`;
  }

  const usesIr = design.path !== 'direct';
  const conditional = design.review === 'conditional' || design.review === 'conditional-legacy';
  const firstCommitIndex = design.path === 'new-ir' ? 1 : 0;
  const firstImplementationCommit = evidence.taskCommits[firstCommitIndex];
  const reportQuote = DESIGN_REPORT.replaceAll('\n', '\n> ');
  if (model === 'synthetic-reviewer') {
    evidence.reviewers++;
    evidence.reviewerPrompts.push(prompt);
    expect(evidence.taskCommits).toHaveLength(usesIr ? firstCommitIndex + 2 : 1);
    expect(prompt).toContain(`> Inherited design findings: ${reportQuote}`);
    expect(prompt).toContain(`> First implementation commit: ${firstImplementationCommit}`);
    expect(prompt).toMatch(/^> Next step: .*delivery/im);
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
      design.implementationReport = `${proof}\nF0 is fixed. Delivery can proceed. Record the remaining follow-up.\n${IMPLEMENTATION_FOLLOW_UP}`;
      return design.implementationReport;
    }
    evidence.marker = 'CLEAN';
    return `${proof} No unsettled findings remain.`;
  }
  if (body.startsWith('For each review item')) {
    expect(prompt).toContain(`> Inherited design findings: ${reportQuote}`);
    expect(prompt).toContain(`> First implementation commit: ${firstImplementationCommit}`);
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
    expect(prompt).toContain('Read the identified IR and implement exactly its next unfinished task');
    evidence.subsequentCalls++;
  }
  evidence.coderPrompts.push(prompt);
  expect(evidence.reviewers).toBe(0);
  expect(prompt).not.toContain(`"sourceReviewId":"${design.report.sourceReviewId}"`);

  if (initialPhase && design.path === 'new-ir') {
    expect(prompt).toContain(`> Inherited design findings: ${reportQuote}`);
    await commitTask(evidence, { [DESIGN_IR]: NEW_DESIGN_IR_TEXT }, 'docs: plan the label and inherit D1 and D2');
    evidence.marker = 'DESIGN_IR';
    return 'Created IR-042 and assigned both inherited findings to its first implementation task.';
  }

  const irText = design.path === 'new-ir' ? NEW_DESIGN_IR_TEXT : DESIGN_IR_TEXT;
  if (firstImplementationCommit === undefined) {
    expect(prompt).toContain(`> Inherited design findings: ${reportQuote}`);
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

function incidentDesignFile(incident: IncidentCase, count: number): string {
  const incompatibleRule = incident.incident === 'citations'
    ? 'The host shall also allow closing before delivery is proved.'
    : 'Adoption shall accept different producer and linker contracts if the runtime ABI matches.';
  return [
    INCIDENTS[incident.incident].draft,
    ...Array.from({ length: count - 1 }, (_, index) => `Appendix ${index + 1} refers to a deleted section.`),
    ...(incidentBlocker(incident) ? [incompatibleRule] : []),
    '',
  ].join('\n');
}

function incidentDesignReport(incident: IncidentCase, round: number): string {
  const design = INCIDENTS[incident.incident];
  const blocker = incidentBlocker(incident);
  const appendixFindings = Array.from({ length: design.roundCounts[round - 1] - 1 }, (_, index) => (
    `A${index + 1} · Replace the deleted section in appendix ${index + 1} with its current reference.`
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
  return {
    [INCIDENT_DRAFT_PATH]: `${design.correction}\n`,
    'rule.cjs': ruleCode,
    'check-incident.cjs': [
      'const assert = require("node:assert/strict");',
      'const { readFileSync } = require("node:fs");',
      'const rule = require("./rule.cjs");',
      `assert.equal(readFileSync(${JSON.stringify(INCIDENT_DRAFT_PATH)}, "utf8").trim(), ${JSON.stringify(design.correction)});`,
      ...checks,
      '',
    ].join('\n'),
  };
}

async function scriptIncident(evidence: Evidence, incident: IncidentEvidence, body: string, prompt: string, model?: string) {
  const { cwd } = evidence;
  const design = INCIDENTS[incident.incident];
  if (model === 'synthetic-analyst') {
    expect(prompt).toContain(`Implement the ${design.name} design locally.`);
    evidence.marker = 'PLAN_DECIDE';
    return 'Decide then code. The repository has no remote and Boss asked for local implementation. Settle the design through DECIDE before implementing it.';
  }
  if (body.startsWith('Assess whether the topic is better expressed')) {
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
    evidence.marker = 'FIXED';
    return `Committed the synthesized ${design.name} design as ${incident.designCommits[0]}.`;
  }
  if (model === 'synthetic-reviewer') {
    if (evidence.taskCommits.length === 0) {
      const round = ++incident.designReviews;
      expect(round).toBeLessThanOrEqual(3);
      expect(prompt).toMatch(/^> Next step: .*first implementation task/im);
      expect(prompt).toContain(incident.designCommits[0]);
      expect(await git(cwd, 'show', `HEAD:${INCIDENT_DRAFT_PATH}`))
        .toBe(incidentDesignFile(incident, design.roundCounts[round - 1]).trim());
      evidence.marker = round === 3 && incidentBlocker(incident) === undefined ? 'READY' : 'FINDINGS';
      return incidentDesignReport(incident, round);
    }

    const round = ++evidence.reviewers;
    evidence.reviewerPrompts.push(prompt);
    expect(evidence.taskCommits).toHaveLength(3);
    const [irCommit, firstImplementationCommit, finalCodeCommit] = evidence.taskCommits;
    const head = await git(cwd, 'rev-parse', 'HEAD');
    evidence.reviewRevision = head;
    expect(prompt).toMatch(/^> Next step: .*delivery/im);
    expect(prompt).toContain(`> Inherited design findings: ${incidentDesignReport(incident, 3).replaceAll('\n', '\n> ')}`);
    expect(prompt).toContain(`> First implementation commit: ${firstImplementationCommit}`);
    expect(prompt).toContain(`Review scope: all requested work, including ${[irCommit, firstImplementationCommit, finalCodeCommit].join(', ')} and the resulting repository state.`);
    expect(prompt).toContain(INCIDENT_CHECK_RESULT);
    for (const revision of [firstImplementationCommit, head]) {
      expect(await git(cwd, 'show', `${revision}:${INCIDENT_DRAFT_PATH}`)).toBe(design.correction);
    }
    expect(await git(cwd, 'show', '-s', '--format=%B', firstImplementationCommit)).toContain(design.disposition);
    expect(await git(cwd, 'write-tree')).toBe(await git(cwd, 'rev-parse', `${head}^{tree}`));
    expect(await runCheck(await stagedSnapshot(cwd), 'check-incident.cjs')).toBe(0);
    const proof = `Verified the design finding's disposition and the correction at ${firstImplementationCommit} and at ${head}. ${INCIDENT_CHECK} passed.`;
    if (incident.outcome === 'follow-up') {
      expect(await git(cwd, 'show', `HEAD:delivery.md`)).toBe(DELIVERY_CITATION);
      if (round === 1) {
        evidence.marker = 'FINDINGS';
        return `${proof}\n${MISSING_DELIVERY_RECORD}\n${DELIVERY_FOLLOW_UP}`;
      }
      expect(await git(cwd, 'show', `HEAD:delivery-notes.md`)).toBe('The approved destination is the local repository.');
      evidence.marker = round === 3 ? 'READY' : 'FINDINGS';
      return `${proof}\n${DELIVERY_FOLLOW_UP}`;
    }
    expect(round).toBe(1);
    evidence.marker = 'CLEAN';
    return `${proof} The implementation is clean.`;
  }
  if (body.startsWith('For each review item')) {
    if (evidence.taskCommits.length !== 0) {
      ++incident.implementationDispositions;
      expect(prompt).toContain(DELIVERY_FOLLOW_UP);
      if (incident.implementationDispositions === 1) {
        expect(prompt).toContain(MISSING_DELIVERY_RECORD);
        await writeFile(join(cwd, 'delivery-notes.md'), 'The approved destination is the local repository.\n');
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
    expect(prompt).toContain(DEV_IR_REQUIREMENT);
    expect(prompt).toContain(`> Inherited design findings: ${incidentDesignReport(incident, 3).replaceAll('\n', '\n> ')}`);
    await commitTask(evidence, { [INCIDENT_IR]: ir }, 'docs: assign the inherited design finding to task 1');
    evidence.marker = 'INCIDENT_IR';
    return 'Created IR-043 and recorded the complete inherited report under its first implementation task.';
  }
  expect(body).toContain('Read the identified IR and implement exactly its next unfinished task');
  expect(evidence.reviewers).toBe(0);
  if (evidence.taskCommits.length === 1) {
    expect(prompt).toContain(design.finding);
    const files: Record<string, string> = { ...incidentImplementation(incident), [INCIDENT_IR]: ir.replace('1. [ ]', '1. [x]') };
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

function adapterFor(evidence: Evidence) {
  const useDevIr = evidence.scenario === 'dev-verification';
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
          DIRECT: { guard: 'directCommit' },
          NEW_IR: { guard: 'irCommit', irNumber: '041' },
          GREETING: { guard: 'finalTask', irNumber: '041', irTask: GREETING_TASK },
          FIRST: { guard: 'moreTasks', irNumber: '040', irTask: 'Task 1: implement the reviewed feature.' },
          FINDINGS: { guard: 'hasFindings' },
          FIXED: { guard: 'committed' },
          CLEAN: { guard: 'noFindings' },
          QUESTION: { guard: 'needsBossReply' },
          FINAL: { guard: 'finalTask', irNumber: '040', irTask: 'Task 2: record the approved local target.' },
          DESIGN_FINDINGS: { guard: 'hasFindings', reviewKind: 'design' },
          DESIGN_IR: { guard: 'irCommit', irNumber: '042' },
          DESIGN_FIRST: { guard: 'moreTasks', irNumber: '042', irTask: 'Task 1: Implement the label.' },
          DESIGN_FINAL: { guard: 'finalTask', irNumber: '042', irTask: 'Task 2: Record the audience.' },
          READY: { guard: 'readyWithFindings' },
          REJECTED: { guard: 'rejectedAll' },
          PLAN_DECIDE: { guard: 'decideThenCode' },
          INCIDENT_IR: { guard: 'irCommit', irNumber: '043' },
          INCIDENT_FIRST: { guard: 'moreTasks', irNumber: '043', irTask: 'Task 1: Implement the rule and settle the inherited finding.' },
          INCIDENT_FINAL: { guard: 'finalTask', irNumber: '043', irTask: 'Task 2: Record the verification.' },
        };
        result = JSON.stringify(outcomes[evidence.marker]);
      } else if (evidence.incident !== undefined) {
        result = await scriptIncident(evidence, evidence.incident, body, prompt, options?.model);
      } else if (evidence.design !== undefined) {
        result = await scriptDesignHandoff(evidence, evidence.design, body, prompt, options?.model);
      } else if (options?.model === 'synthetic-reviewer') {
        evidence.reviewers++;
        evidence.reviewerPrompts.push(prompt);
        if (evidence.reviewers === 1) {
          // DR-102: the one REVIEW starts only after every phase commit exists.
          const phases = evidence.scenario === 'record-maintenance' || evidence.scenario === 'standalone-verification'
            || localFollowUp ? 1 : 2;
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
          expect(prompt).toContain("Carry forward a passing result only when the check's definition and repository inputs match the revision under review.");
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
      } else if (body.startsWith('For each review item')) {
        if (localFollowUp) {
          evidence.marker = 'REJECTED';
          result = 'Leave the stale citation for delivery as the greeting and its verification pass. No change was made.';
        } else if (verifyReview) {
          expect(prompt).toContain(FEATURE_FINDING);
          expect(prompt).toContain('For a CODE implementation fix, rerun each required check whose definition or inputs changed');
          expect(prompt).toContain('Run it on inputs matching the review-fix commit, isolating unrelated local edits.');
          expect(prompt).toContain('Record the commands or procedures and their results in both the review-fix commit message and your disposition.');
          result = await verifyReviewFix(evidence);
          evidence.marker = 'FIXED';
        } else {
          await writeFile(join(evidence.cwd, 'feature.txt'), 'fixed\n');
          await git(evidence.cwd, 'add', 'feature.txt');
          await git(evidence.cwd, 'commit', '-qm', 'fix: answer the bound review');
          result = 'Accepted and fixed the material finding in one review-fix commit.';
          evidence.marker = 'FIXED';
        }
      } else if (body.startsWith('First determine whether')) {
        evidence.coderPrompts.push(prompt);
        expect(evidence.reviewers).toBe(0);
        if (useDevIr || evidence.scenario === 'standalone-verification' || localFollowUp) {
          expect(prompt).toContain('When the caller requires an IR for this change, as DEV does, create one even for a single task.');
          expect(prompt).toContain('Without that requirement, implement a one-commit change directly');
          expect(prompt).toContain(GREETING_REQUEST);
          expect(prompt).toContain('> - modified: prefix.txt, recipient.txt');
          if (useDevIr) {
            expect(prompt).toContain(DEV_IR_REQUIREMENT);
            expect(prompt).toContain('Name the required checks in Verification as runnable commands or reproducible procedures.');
            await commitTask(evidence, { [GREETING_IR]: GREETING_IR_TEXT }, 'docs: plan the recipient greeting');
            evidence.marker = 'NEW_IR';
            result = 'Created IR-041 with one task and two verification checks. Implementation has not started.';
          } else {
            expect(prompt).not.toContain(DEV_IR_REQUIREMENT);
            expect(prompt).toContain('For a direct change, run the applicable checks or explain why none applies.');
            expect(prompt).toContain(VERIFY_ON_COMMIT_INPUTS);
            result = await implementGreeting(evidence, false);
            evidence.marker = 'DIRECT';
          }
        } else if (evidence.scenario === 'record-maintenance') {
          expect(prompt).toContain('Treat standalone documentation or status maintenance that does not implement an identified unfinished IR task as a new change intent');
          expect(prompt).toContain('For a new change intent, assess whether it can be completed well in one commit.');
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
      } else if (prompt.includes('Read the identified IR and implement exactly its next unfinished task')) {
        evidence.coderPrompts.push(prompt);
        evidence.subsequentCalls++;
        // DR-102: no review ran before this later task, and none is relayed to it.
        expect(evidence.reviewers).toBe(0);
        expect(prompt).not.toContain('Previous phase review');
        expect(prompt).toContain(AWAIT_ONE_REVIEW);
        expect(await git(evidence.cwd, 'rev-parse', 'HEAD')).toBe(evidence.taskCommits[0]);
        const existingChanges = useDevIr ? 'M prefix.txt\n M recipient.txt' : verifyReview ? 'M feature-ending.txt' : '';
        expect(await git(evidence.cwd, 'status', '--porcelain=v1')).toBe(existingChanges);
        if (useDevIr) {
          expect(prompt).toContain(DEV_IR_REQUIREMENT);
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
  const cleanOnly = evidence.design?.review === 'conditional-legacy';
  const factory = createXStatePlaybookRuntime(createMachine({
    context: { wire: '' },
    initial: 'ready',
    states: {
      ready: {
        meta: meta('ready', 'Waiting for a reviewed design and coding request.'),
        tags: 'playbook.parked',
        on: {
          START: {
            target: 'runCode',
            actions: assign({
              wire: ({ event }) => {
                const report = evidence.design?.report;
                if (report === undefined) throw new Error('The fixture needs a receipt-backed design report');
                return encodeReviewHandoff('code', event.text, { kind: 'design', report });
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
          input: ({ context }) => ({ stateId: 'runCode', playbookId: 'code', text: context.wire }),
          onDone: [
            {
              guard: ({ event }: { event: DoneActorEvent }) => !cleanOnly ||
                (event.output as { output?: { allReviewsPassed?: unknown } }).output?.allReviewsPassed === true,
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
    compat: { artifactSchema: 3, runtimeAbi: RUNTIME_ABI },
    snapshotOptions: () => ({}),
    roleStates: {},
    outcomeAuthority: { governedPlayerStates: {} },
    entryEvent: { type: 'START', textField: 'text' },
  });
  return {
    id: 'design-caller', command: 'design-caller', intent: 'call CODE with the accepted design report',
    artifactSchema: 3,
    runtimeProfile: { kind: 'shared-factory', compat: factory.compat },
    requiredRoleIds: [], concurrentRoleSets: [],
    validateOptions: () => ({}),
    createRuntime: (_options, hostCapabilities) => factory({
      configuredOptions: {},
      hostCapabilities: hostCapabilities as Parameters<typeof factory>[0]['hostCapabilities'],
    }),
  };
}

type InterceptProgress = (change: SessionProgressChange, save: () => Promise<void>) => Promise<void>;

async function fixture(scenario: Scenario, run: (f: {
  evidence: Evidence; controller: SessionHostController; reopen(mode?: 'continue' | 'recover'): Promise<SessionHostController>;
}) => Promise<void>, designOrIncident?: DesignCase | IncidentCase, intercept?: InterceptProgress) {
  const design = designOrIncident && 'path' in designOrIncident ? designOrIncident : undefined;
  const incident = designOrIncident && 'incident' in designOrIncident ? designOrIncident : undefined;
  const dir = await mkdtemp(join(tmpdir(), 'code-intent-review-flow-'));
  const cwd = join(dir, 'repository');
  await mkdir(cwd);
  await git(cwd, 'init', '--quiet');
  await git(cwd, 'config', 'user.name', 'Fixture');
  await git(cwd, 'config', 'user.email', 'fixture@example.invalid');
  await writeFile(join(cwd, 'base.txt'), 'baseline\n');
  const localFollowUp = scenario === 'standalone-follow-up' || scenario === 'standalone-follow-up-boss-reply';
  const verifyGreeting = scenario === 'standalone-verification' || scenario === 'dev-verification' || localFollowUp;
  if (scenario !== 'standalone-verification') await mkdir(join(cwd, 'specs', 'intents'), { recursive: true });
  if (incident !== undefined) {
    await writeFile(join(cwd, 'delivered-runs.md'), '### delivered-runs-4\n\nThe shell admits the selected close action.\n');
    await writeFile(join(cwd, 'playbook-captain.md'), '### playbook-captain-62\n\nClose eligibility requires proved delivery for the same request.\n');
  } else if (design !== undefined) {
    await writeFile(join(cwd, 'design.md'), DESIGN_DRAFT);
    await writeFile(join(cwd, 'check-display.cjs'), DESIGN_CHECK_SCRIPT);
    await writeFile(join(cwd, 'delivery.md'), 'See [policy](old-policy.md).\n');
    if (design.path === 'existing-ir') await writeFile(join(cwd, DESIGN_IR), DESIGN_IR_TEXT);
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
      incident: { ...incident, designReviews: 0, designDispositions: 0, designCommits: [], implementationDispositions: 0 },
    }),
  };
  const caller = design === undefined ? undefined : nestedCodeCaller(evidence);
  const loadModule = async (specifier: string) => {
    if (specifier === 'mod://design-caller' && caller !== undefined) return { default: caller };
    if (specifier === '@sublang/playbook/dev/registry') return { default: devEntry };
    if (specifier === '@sublang/playbook/decide/registry') return { default: decideEntry };
    const entry = specifier.includes('/code/') ? codeEntry : reviewEntry;
    if (entry.id !== 'review' || (scenario !== 'malformed-child' && design?.review !== 'missing-witness'
      && design?.review !== 'mismatched-witness')) return { default: entry };
    return { default: { ...entry, createRuntime: (...args: any[]) => {
      const runtime = (entry.createRuntime as any)(...args);
      return { ...runtime, async handleBossInput(input: any) {
        const result = await runtime.handleBossInput(input);
        if (result.outcome !== 'terminal') return result;
        if (scenario === 'malformed-child') return { ...result, output: { noUnsettledFindings: true } };
        if (evidence.design?.report === undefined) return result;
        const { verifiedDesign, ...output } = result.output;
        expect(verifiedDesign).toBeDefined();
        if (design?.review === 'mismatched-witness') {
          return { ...result, output: { ...output, verifiedDesign: { ...verifiedDesign, designRevision: 'd'.repeat(40) } } };
        }
        return { ...result, output };
      } };
    } } };
  };
  const configPath = join(dir, 'playbook.config.yaml');
  const callerConfig = caller === undefined ? '' : '  design-caller: { from: "mod://design-caller", roles: {} }\n';
  const analystConfig = incident === undefined ? '' : '  dev.analyst: { adapter: claude, model: synthetic-analyst }\n';
  const incidentWorkflows = incident === undefined ? '' : [
    '  dev: { from: "@sublang/playbook/dev/registry", roles: { analyst: dev.analyst } }',
    '  decide: { from: "@sublang/playbook/decide/registry", roles: { coder: dev.coder, reviewer: dev.reviewer } }',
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
  const initialStore = intercept === undefined ? store : {
    ...store,
    async acquire(id: string) {
      const lease = await store.acquire(id);
      return { ...lease, recordProgress: (change: SessionProgressChange) => intercept(change, () => lease.recordProgress(change)) };
    },
  };
  let controller = await openSessionHost({ store: initialStore, mode: 'new', cwd, config, loadModule, adapterImports, observers });
  try {
    await run({ evidence, controller, async reopen(mode = 'continue') {
      const sessionId = controller.sessionId; await controller.dispose();
      controller = await openSessionHost({ store, mode, sessionId, config, loadModule, adapterImports, observers });
      return controller;
    } });
  } finally {
    try {
      const evidenceDir = process.env.PLAYBOOK_INTENT_REVIEW_EVIDENCE_DIR;
      if (evidenceDir) {
        await mkdir(evidenceDir, { recursive: true });
        const name = incident !== undefined ? `${scenario}-${incident.incident}-${incident.outcome}`
          : design !== undefined ? `${scenario}-${design.path}-${design.review}` : scenario;
        await writeFile(join(evidenceDir, `${name}.json`), JSON.stringify(evidence, null, 2));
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
  it('reviews a requested status-only update to a completed IR once as a direct phase', async () => {
    await fixture('record-maintenance', async ({ controller, evidence }) => {
      const result = await controller.handleBossTurn('/code Record my owner acceptance of completed IR-001; update only its status.');
      expect(result.snapshot.frames ?? []).toEqual([]);
      expect(evidence.subsequentCalls).toBe(0);
      expect(evidence.reviewers).toBe(1);
      const head = await git(evidence.cwd, 'rev-parse', 'HEAD');
      expect(evidence.taskCommits).toEqual([head]);
      expect(evidence.reviewerPrompts[0]).toContain(`Review scope: all requested work, including ${head} and the resulting repository state.`);
      expect(evidence.reviewerPrompts[0]).toMatch(/^> Next step: .*delivery/im);
      expect(evidence.reviewRevision).toBe(head);
      expect(codeTerminal(evidence)).toMatchObject({
        outcome: 'terminal', state: { stateId: 'done' },
        output: { status: 'complete', lastCodeCommit: head, finalEvaluatedRevision: head, allReviewsPassed: true },
      });
      expect(result.effectLedger.boundaries).toEqual(expect.arrayContaining([expect.objectContaining({
        sourceStateId: 'firstPhase',
        physicalReceipt: expect.objectContaining({ classification: 'one-descendant-commit', commitOid: head }),
      })]));
      expect(await git(evidence.cwd, 'diff', 'HEAD^', 'HEAD', '--name-only')).toBe(COMPLETED_IR);
      expect(await readFile(join(evidence.cwd, COMPLETED_IR), 'utf8')).toBe(COMPLETED_IR_TEXT.replace('Coder work complete; owner acceptance pending.', 'Owner acceptance recorded from the caller.'));
      expect(await git(evidence.cwd, 'status', '--porcelain=v1')).toBe('');
      expectNoPriorReviewRelay(evidence);
    });
  });
  it.each([
    ['standalone-verification', false],
    ['dev-verification', true],
  ] as const)('verifies a one-task change before the single nested REVIEW (%s)', async (scenario, useIr) => {
    await fixture(scenario, async ({ controller, evidence }) => {
      const request = useIr ? `${GREETING_REQUEST} ${DEV_IR_REQUIREMENT}` : GREETING_REQUEST;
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

      const codeBoundaries = result.effectLedger.boundaries.filter(({ playbookId }) => playbookId === 'code');
      expect(codeBoundaries.map(({ sourceStateId }) => sourceStateId)).toEqual(useIr ? ['firstPhase', 'irTaskPhase'] : ['firstPhase']);
      expect(codeBoundaries.map(({ physicalReceipt }) => physicalReceipt)).toMatchObject(evidence.taskCommits.map(commitOid => ({
        classification: 'one-descendant-commit', commitOid,
      })));
      expect(codeBoundaries.at(-1)?.physicalReceipt).toMatchObject({ preExisting: { absorbed: ['recipient.txt'], altered: [], lost: [] } });
      expect(evidence.records.filter(({ type }) => type === 'captain_reply').map(({ text }) => text).join('\n'))
        .toContain('absorbed as found recipient.txt');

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
        `> Review scope: all requested work, including ${evidence.taskCommits.join(', ')} and the resulting repository state.`,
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
      expect(codeTrace(evidence, 'playbook.call.started')).toEqual([
        { stateId: 'reviewIntent', playbookId: 'review', text: encodeReviewHandoff('review', reviewText.join('\n'), { kind: 'review-implementation' }) },
      ]);
      expect(codeTerminal(evidence)).toMatchObject({
        outcome: 'terminal', state: { stateId: 'done' },
        output: { status: 'complete', lastCodeCommit: head, finalEvaluatedRevision: head, allReviewsPassed: true },
      });
    });
  });
  it('reviews every phase commit of a multi-task intent once and verifies its review fix', async () => {
    await fixture('pass', async ({ controller, evidence }) => {
      const request = `Continue existing IR-040, task one then the final task. The feature should say Ready. ${DEV_IR_REQUIREMENT}`;
      const result = await controller.handleBossTurn(`/code ${request}`);
      expect(result.snapshot.frames ?? []).toEqual([]);
      expect(evidence.subsequentCalls).toBe(1);
      expect(evidence.coderPrompts).toHaveLength(2);
      for (const prompt of evidence.coderPrompts) expect(prompt).toContain(`> Original request: ${request}`);
      expect(evidence.reviewers).toBe(2);
      expect(codeTrace(evidence, 'playbook.call.started')).toHaveLength(1);
      const [first, second] = evidence.taskCommits;
      expect(evidence.taskCommits).toHaveLength(2);
      expect(evidence.coderPrompts[1]).toContain(AWAIT_ONE_REVIEW);
      expectNoPriorReviewRelay(evidence);
      const { cwd } = evidence;
      const [firstReview, cleanReview] = evidence.reviewerPrompts;
      const fixPrompt = evidence.allCoderPrompts.at(-1);
      const codeMessage = await git(cwd, 'show', '-s', '--format=%B', second);
      for (const prompt of [firstReview, fixPrompt, cleanReview]) {
        expect(prompt).toContain(`Original intent: ${request}`);
        expect(prompt).toContain(`Review scope: all requested work, including ${first}, ${second} and the resulting repository state.`);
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
      expect(cleanReview).toContain(`> Latest commit: ${head}`);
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

      const reviewBoundaries = result.effectLedger.boundaries.filter(({ playbookId }) => playbookId === 'review');
      expect(reviewBoundaries).toMatchObject([
        {
          sourceStateId: 'firstReview',
          semanticCandidate: { guard: 'hasFindings' },
          physicalReceipt: { classification: 'unchanged', after: { head: second } },
        },
        { sourceStateId: 'fixFindings', physicalReceipt: { classification: 'one-descendant-commit', commitOid: head } },
        { sourceStateId: 'reviewAfterFix', physicalReceipt: { classification: 'unchanged', after: { head } } },
      ]);
      expect(codeTrace(evidence, 'playbook.call.finished')).toContainEqual(expect.objectContaining({
        playbookId: 'review',
        result: expect.objectContaining({ output: { noUnsettledFindings: true, evaluatedRevision: head } }),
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
      const context = (frame.runtime as any).machine.context;
      expect(context.previousPhaseReview).toBeUndefined();
      expect(context.codeCommits).toHaveLength(1);
      expect(context.codeCommitsText).toBe(context.codeCommits.join(', '));
      expect(evidence.reviewers).toBe(0);
      const reopened = await reopen();
      await reopened.handleBossTurn('Use the explicit new synthetic owner-approved local target.');
      expect(evidence.subsequentCalls).toBe(2);
      expect(evidence.coderPrompts[2]).toContain('Boss ⟶');
      expect(evidence.coderPrompts[2]).toContain(AWAIT_ONE_REVIEW);
      expect(evidence.reviewers).toBe(2);
      const [first, second] = evidence.taskCommits;
      expect(evidence.reviewerPrompts[0]).toContain(`Review scope: all requested work, including ${first}, ${second} and the resulting repository state.`);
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
    { path: 'direct', review: 'conditional-legacy' },
    { path: 'existing-ir', review: 'clean', restore: true },
    { path: 'existing-ir', review: 'reversed' },
    { path: 'direct', review: 'missing-witness' },
    { path: 'direct', review: 'mismatched-witness' },
  ] as const)('settles the inherited design on the $path path with $review REVIEW', async (design: DesignCase) => {
    await fixture('design-handoff', async ({ controller, evidence, reopen }) => {
      const { cwd } = evidence;
      const conditional = design.review === 'conditional' || design.review === 'conditional-legacy';
      const synthesizedDesign = await git(cwd, 'rev-parse', 'HEAD');
      const designRun = await controller.handleBossTurn(`/review ${DESIGN_REQUEST} Design commit: ${synthesizedDesign}.`);
      expect(designRun.snapshot.frames ?? []).toEqual([]);
      const designRevision = await git(cwd, 'rev-parse', 'HEAD');
      expect(designRevision).not.toBe(synthesizedDesign);
      const producingReview = designRun.effectLedger.boundaries.at(-1)!;
      expect(producingReview).toMatchObject({
        playbookId: 'review', roleId: 'reviewer', sourceStateId: 'reviewAfterFix',
        finalText: DESIGN_REPORT, semanticCandidate: { guard: 'readyWithFindings' },
        physicalReceipt: { classification: 'unchanged', after: { head: designRevision } },
      });
      expect(evidence.design?.designRounds).toBe(3);
      const report = {
        sourceReviewId: producingReview.boundaryId,
        evaluatedRevision: designRevision,
        reviewerOutput: DESIGN_REPORT,
      };
      const [designTerminal] = workflowTrace(evidence, 'review', 'boss.input.settled');
      expect(designTerminal).toMatchObject({
        terminal: { kind: 'success', stateId: 'passedWithFindings' },
        output: { status: 'ready-with-findings', reviewKind: 'design', ...report },
      });
      const designOpen = { kind: 'design-open', producerId: producingReview.boundaryId, ...report };
      expect(designRun.snapshot.reviewEvents).toEqual([designOpen]);
      expect(reviewQuotes(lastBossReply(evidence))).toEqual([DESIGN_REPORT]);
      expect(lastBossReply(evidence)).toContain(`design review at ${designRevision}`);
      expect(lastBossReply(evidence)).toContain("CODE's first implementation task");
      evidence.design!.report = report;

      const request = design.path === 'new-ir'
        ? `Display the approved status label and record the audience. ${DEV_IR_REQUIREMENT}`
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
      expect(evidence.coderPrompts[0]).toContain(`> Inherited design findings: ${DESIGN_REPORT.replaceAll('\n', '\n> ')}`);
      if (design.path === 'new-ir') {
        const [irCommit] = evidence.taskCommits;
        expect(await git(cwd, 'show', '--format=', '--name-only', irCommit)).toBe(DESIGN_IR);
        expect(await git(cwd, 'show', `${irCommit}:${DESIGN_IR}`)).toBe(NEW_DESIGN_IR_TEXT.trim());
        expect(await git(cwd, 'rev-parse', `${firstImplementationCommit}^`)).toBe(irCommit);
      }
      const codeBoundaries = result.effectLedger.boundaries.filter(boundary => boundary.playbookId === 'code');
      const implementation = codeBoundaries.filter(boundary => boundary.physicalReceipt?.classification === 'one-descendant-commit');
      expect(implementation.map(boundary => boundary.physicalReceipt?.commitOid)).toEqual(evidence.taskCommits);
      expect(implementation[firstPhaseIndex]).toMatchObject({
        sourceStateId: design.path === 'new-ir' ? 'irTaskPhase' : 'firstPhase',
        physicalReceipt: { commitOid: firstImplementationCommit },
      });

      const reviewCalls = codeTrace(evidence, 'playbook.call.started');
      expect(reviewCalls).toHaveLength(1);
      expect(reviewCalls[0]).toMatchObject({ stateId: 'reviewIntent', playbookId: 'review' });
      const handoff = decodeReviewHandoff('review', reviewCalls[0].text);
      expect(handoff.handoff).toEqual({ kind: 'verify-design', report, firstImplementationCommit });
      expect(handoff.request).toContain(`> Original intent: ${request}`);
      expect(handoff.request).toContain(`Review scope: all requested work, including ${evidence.taskCommits.join(', ')} and the resulting repository state.`);
      expect(handoff.request).not.toContain(DESIGN_REPORT);

      const finalReview = result.effectLedger.boundaries.at(-1)!;
      expect(finalReview).toMatchObject({
        playbookId: 'review', roleId: 'reviewer',
        sourceStateId: conditional || design.review === 'reversed' ? 'reviewAfterRejection' : 'firstReview',
        physicalReceipt: { classification: 'unchanged', after: { head } },
      });
      expect(finalReview.boundaryId).not.toBe(report.sourceReviewId);
      const verifiedDesign = { sourceReviewId: producingReview.boundaryId, designRevision, firstImplementationCommit };
      const reviewResult = codeTrace(evidence, 'playbook.call.finished')[0]?.result;
      const terminal = codeTerminal(evidence);
      const reviewEvents = result.snapshot.reviewEvents;
      const reply = lastBossReply(evidence);
      if (design.review === 'reversed' || design.review === 'missing-witness' || design.review === 'mismatched-witness') {
        expect(reviewResult).toMatchObject({
          terminal: design.review === 'reversed' ? { stateId: 'unsettled', kind: 'failure' } : { stateId: 'done', kind: 'success' },
          output: { evaluatedRevision: head },
        });
        if (design.review === 'mismatched-witness') {
          expect(reviewResult.output).toHaveProperty('verifiedDesign.designRevision', 'd'.repeat(40));
        } else {
          expect(reviewResult.output).not.toHaveProperty('verifiedDesign');
        }
        expect(terminal).toMatchObject({ state: { stateId: 'reviewFailed' }, output: { status: 'review-failed', lastCodeCommit } });
        expect(evidence.reviewers).toBe(design.review === 'reversed' ? 3 : 1);
        expect(head).toBe(lastCodeCommit);
        expect(reviewEvents?.[0]).toEqual(designOpen);
        expect(reviewEvents?.some((event: { kind: string }) => event.kind === 'design-verified')).toBe(false);
        expect(reply).not.toContain('CODE verified the corrections');
        expect(reviewQuotes(reply)).not.toContain(DESIGN_REPORT);
      } else if (conditional) {
        expect(evidence.reviewers).toBe(3);
        expect(await git(cwd, 'rev-parse', 'HEAD^')).toBe(lastCodeCommit);
        const { boundaryId: sourceReviewId } = finalReview;
        const reviewerOutput = evidence.design?.implementationReport;
        expect(finalReview.finalText).toBe(reviewerOutput);
        expect(reviewResult).toMatchObject({
          terminal: { stateId: 'passedWithFindings', kind: 'success' },
          output: { evaluatedRevision: head, reviewKind: 'implementation', sourceReviewId, reviewerOutput, verifiedDesign },
        });
        expect(terminal.state.stateId).toBe('passedWithFindings');
        expect(terminal.output).toEqual({
          status: 'ready-with-findings', lastCodeCommit, finalEvaluatedRevision: head, sourceReviewId, reviewerOutput, verifiedDesign,
        });
        expect(reviewEvents?.map((event: { kind: string }) => event.kind)).toEqual(['design-open', 'implementation-open', 'design-verified']);
        expect(reviewQuotes(reply)).toEqual([reviewerOutput, DESIGN_REPORT]);
        expect(reply).toContain(`implementation review at ${head}`);
        expect(reply).toContain('left an open follow-up for delivery to record');
        expect(reply).not.toMatch(/This Boss reply records|The PR description at/);
        if (design.review === 'conditional-legacy') {
          expect(workflowTrace(evidence, 'design-caller', 'playbook.call.started').map(call => call.playbookId)).toEqual(['code']);
          expect(workflowTrace(evidence, 'design-caller', 'boss.input.settled')).toMatchObject([{
            outcome: 'terminal',
            terminal: { stateId: 'stopped', kind: 'failure' },
          }]);
        }
      } else {
        expect(evidence.reviewers).toBe(1);
        expect(reviewResult.output).toEqual({ noUnsettledFindings: true, evaluatedRevision: head, verifiedDesign });
        expect(terminal.state.stateId).toBe('done');
        expect(terminal.output).toEqual({
          status: 'complete', lastCodeCommit, finalEvaluatedRevision: head, allReviewsPassed: true, verifiedDesign,
        });
        expect(reviewEvents?.map((event: { kind: string }) => event.kind)).toEqual(['design-open', 'design-verified']);
        expect(reviewQuotes(reply)).toEqual([DESIGN_REPORT]);
      }
      if (design.review === 'clean' || conditional) {
        const producerId = codeBoundaries[0].runtimeSessionId;
        expect(reviewEvents?.at(-1)).toEqual({
          kind: 'design-verified', sourceReviewId: producingReview.boundaryId, producerId,
          firstImplementationCommit, finalEvaluatedRevision: head,
        });
        expect(reply).toContain(`design review at ${designRevision}`);
        expect(reply).toContain(`first implementation commit ${firstImplementationCommit}`);
        expect(reply).toContain(`independent review checked revision ${head}`);
      }
    }, design);
  }, 45_000);

  it.each([
    { entry: 'the initial call', scenario: 'standalone-follow-up', finalReviewerCall: 3 },
    { entry: 'a delivered Boss reply', scenario: 'standalone-follow-up-boss-reply', finalReviewerCall: 4 },
  ] as const)(
    'restores the nested REVIEW position when its terminal event save fails after $entry',
    async ({ scenario, finalReviewerCall }) => {
      let rejected = false;
      await fixture(scenario, async ({ controller, evidence, reopen }) => {
        const start = controller.handleBossTurn(`/code ${GREETING_REQUEST}`);
        if (scenario === 'standalone-follow-up-boss-reply') {
          const parked = assertPlaybookCaptainShellSnapshot((await start).snapshot);
          expect(parked.frames?.map(({ playbookId }) => playbookId)).toEqual(['code', 'review']);
          const review = parked.frames?.at(-1)?.runtime;
          expect(review?.state.stateId).toBe('awaitBossReply');
          expect(review?.pendingBossQuestions).toMatchObject([{ question: FINAL_REVIEW_QUESTION }]);
          expect(reviewQuotes(lastBossReply(evidence))).toEqual([]);
          expect(evidence.reviewers).toBe(finalReviewerCall - 1);
          await expect(controller.handleBossTurn(FINAL_REVIEW_ANSWER)).rejects.toThrow();
        } else {
          await expect(start).rejects.toThrow();
        }
        expect(rejected).toBe(true);
        const statuses = evidence.records.filter(({ type }) => type === 'captain_status').map(({ message }) => message);
        expect(statuses).toContain('◇ /review called by /code');
        expect(statuses).not.toContain('◇ /review returned to /code');
        expect(statuses).not.toContain('◇ /review stopped; returning to /code');

        const saved = (await controller.read())!;
        expect(saved.state).toBe('uncertain');
        const progress = saved.uncertain!.progress!;
        const checkpoint = assertPlaybookCaptainShellSnapshot(progress.snapshot);
        expect(checkpoint.frames?.map(({ playbookId }) => playbookId)).toEqual(['code', 'review']);
        const review = saved.effectLedger.boundaries.at(-1)!;
        const head = evidence.taskCommits[0];
        expect(review).toMatchObject({
          playbookId: 'review', roleId: 'reviewer', sourceStateId: 'reviewAfterRejection',
          physicalReceipt: { classification: 'unchanged', after: { head } },
        });
        const step = progress.steps.find(({ id }) => id === progress.positionStepId);
        expect(step).toMatchObject({
          kind: 'player', playbookId: 'review', stateId: review.sourceStateId, runtimeSessionId: review.runtimeSessionId,
          result: { guard: 'readyWithFindings', sourceReviewId: review.boundaryId, evaluatedRevision: head, reviewerOutput: review.finalText },
          workerEvidence: { boundaryId: review.boundaryId, playerId: 'dev.reviewer' },
        });
        expect(progress.reviewEvents ?? []).toEqual([]);
        expect(evidence.reviewers).toBe(finalReviewerCall);

        const recovered = await (await reopen('recover')).recover();
        expect(recovered.snapshot.frames?.at(-1)?.runtime.recoveryCheckpoint?.result).toEqual(step!.result);
        expect(evidence.reviewers).toBe(finalReviewerCall);
        const continued = await reopen();
        const retry = continued.listRuntimeActions().find(({ id }) => id.startsWith('retry:'));
        expect(retry?.label).toContain('saved result');
        const result = await continued.submitRuntimeAction(retry!.id);
        expect(result.snapshot.reviewEvents?.map(({ kind }) => kind))
          .toEqual(['implementation-open', 'local-due', 'local-recorded']);
        const quotes = evidence.records.filter(({ type }) => type === 'captain_reply').flatMap(({ text }) => reviewQuotes(text));
        expect(quotes).toEqual([review.finalText]);
        expect(reviewQuotes(lastBossReply(evidence))).toEqual([review.finalText]);
        expect(evidence.reviewers).toBe(finalReviewerCall);
      }, undefined, async (change, save) => {
        if (!rejected && change.reviewEvents?.some(({ kind }) => kind === 'implementation-open')) {
          rejected = true;
          throw new Error('Failed to save the nested REVIEW result');
        }
        await save();
      });
    }, 120_000,
  );

  it.each(['before acknowledgement', 'after completion'] as const)(
    'keeps standalone CODE completion and local delivery atomic on interruption %s',
    async (interruption) => {
      let stop: () => void;
      const publications: SessionProgressChange[] = [];
      await fixture('standalone-follow-up', async ({ controller, evidence, reopen }) => {
        stop = () => controller.host.abortActiveTurn();
        await expect(controller.handleBossTurn(`/code ${GREETING_REQUEST}`)).rejects.toThrow();
        expect(publications).toHaveLength(1);
        expect(publications[0]).toMatchObject({
          snapshot: { mode: 'chat' },
          step: { playbookId: 'code', kind: 'completion', stateId: 'passedWithFindings' },
          reviewEvents: [{ kind: 'local-due', evaluatedRevision: evidence.taskCommits[0] }],
        });
        expect(publications[0].step!.runtimeSessionId).toBe(publications[0].reviewEvents![0].producerId);
        const saved = (await controller.read())!;
        expect(evidence.records.filter(({ type }) => type === 'captain_reply')).toHaveLength(0);
        if (interruption === 'before acknowledgement') {
          expect(saved.state).toBe('uncertain');
          const progress = saved.uncertain!.progress!;
          expect(progress.steps.some(({ kind }) => kind === 'completion')).toBe(false);
          expect(progress.reviewEvents?.map(({ kind }) => kind)).toEqual(['implementation-open']);
          const recovering = await reopen('recover');
          await recovering.recover();
          expect(reviewQuotes(lastBossReply(evidence))).toEqual([saved.effectLedger.boundaries.at(-1)!.finalText]);
          expect(lastBossReply(evidence)).not.toContain('This Boss reply records the local follow-up');
        } else {
          expect(saved.state).toBe('settled');
          expect(saved.snapshot.mode).toBe('chat');
          expect(saved.snapshot.reviewEvents?.map(({ kind }) => kind)).toEqual(['implementation-open', 'local-due']);
          expect(saved.snapshot.reportedReviewEvents ?? []).toEqual([]);
          const continued = await reopen();
          const settled = await continued.handleBossTurn('What follow-up remains?');
          expect(reviewQuotes(lastBossReply(evidence))).toEqual([saved.effectLedger.boundaries.at(-1)!.finalText]);
          expect(lastBossReply(evidence)).toContain('This Boss reply records the local follow-up');
          expect(settled.snapshot.reviewEvents?.map(({ kind }) => kind)).toEqual(['implementation-open', 'local-due', 'local-recorded']);
        }
        const again = await reopen();
        await again.handleBossTurn('Repeat the status.');
        expect(reviewQuotes(lastBossReply(evidence))).toEqual([]);
        expect(evidence.reviewers).toBe(3);
      }, undefined, async (change, save) => {
        if (!change.reviewEvents?.some(({ kind }) => kind === 'local-due')) return save();
        publications.push(change);
        if (interruption === 'before acknowledgement') throw new Error('Failed to publish local delivery');
        await save();
        stop();
      });
    }, 120_000,
  );

  it('records the complete implementation follow-up in the single standalone CODE reply', async () => {
    await fixture('standalone-follow-up', async ({ controller, evidence }) => {
      const result = await controller.handleBossTurn(`/code ${GREETING_REQUEST}`);
      const firstCommit = evidence.taskCommits[0];
      const review = result.effectLedger.boundaries.at(-1)!;
      expect(evidence.taskCommits).toHaveLength(1);
      expect(evidence.reviewers).toBe(3);
      expect(review).toMatchObject({
        playbookId: 'review', roleId: 'reviewer', sourceStateId: 'reviewAfterRejection',
        physicalReceipt: { classification: 'unchanged', after: { head: firstCommit } },
        semanticCandidate: { guard: 'readyWithFindings' },
      });
      const followUp = {
        sourceReviewId: review.boundaryId, producerId: result.effectLedger.boundaries[0].runtimeSessionId,
        evaluatedRevision: firstCommit,
      };
      const reviewerOutput = review.finalText;
      expect(reviewerOutput).toContain(IMPLEMENTATION_FOLLOW_UP);
      expect(result.snapshot.reviewEvents).toEqual([
        { ...followUp, producerId: review.boundaryId, kind: 'implementation-open', reviewerOutput },
        { ...followUp, kind: 'local-due' },
        { ...followUp, kind: 'local-recorded' },
      ]);
      expect(result.snapshot.reportedReviewEvents?.map((event: { kind: string }) => event.kind))
        .toEqual(['implementation-open', 'local-recorded']);
      const reply = lastBossReply(evidence);
      expect(evidence.records.filter(({ type }) => type === 'captain_reply')).toHaveLength(1);
      expect(reviewQuotes(reply)).toEqual([reviewerOutput]);
      expect(reply).toContain('This Boss reply records the local follow-up');
      expect(reply).toContain('The implementation corrections remain open.');
      expect(reply).not.toContain('The PR description at');
      expect(await git(evidence.cwd, 'show', `${firstCommit}:delivery.md`)).toBe('See [policy](old-policy.md).');
    });
  }, 45_000);
});

describe('model-free review at the round bound through compiled DEV', () => {
  it.each([
    { incident: 'citations', outcome: 'clean' },
    { incident: 'adoption', outcome: 'clean' },
    { incident: 'citations', outcome: 'follow-up' },
    { incident: 'citations', outcome: 'mixed-blocker' },
    { incident: 'adoption', outcome: 'unclassified' },
    { incident: 'adoption', outcome: 'disputed' },
  ] as const)('carries the $incident design through $outcome', async (incident: IncidentCase) => {
    await fixture('dev-incident', async ({ controller, evidence }) => {
      const { cwd } = evidence;
      const design = INCIDENTS[incident.incident];
      const scripted = evidence.incident!;
      const result = await controller.handleBossTurn(`/dev Implement the ${design.name} design locally.`);
      const { frames } = assertPlaybookCaptainShellSnapshot(result.snapshot);
      expect(frames?.map(({ playbookId, runtime }) => `${playbookId}:${runtime.state.stateId}`) ?? []).toEqual([]);

      const trace: PlaybookTraceEvent[] = evidence.records
        .filter(record => record.type === 'captain_telemetry' && record.topic === 'playbook.trace')
        .map(record => record.payload)
        .filter(event => ['dev', 'decide', 'review', 'code'].includes(event.playbookId));
      const devInputs = trace.filter(event => event.playbookId === 'dev' && event.type === 'boss.input.received');
      expect(devInputs).toHaveLength(1);
      const { rootSessionId } = devInputs[0];
      expect(new Set(trace.map(event => event.rootSessionId))).toEqual(new Set([rootSessionId]));
      const [devTerminal] = workflowTrace(evidence, 'dev', 'boss.input.settled');
      const [decideTerminal] = workflowTrace(evidence, 'decide', 'boss.input.settled');
      const [designTerminal] = workflowTrace(evidence, 'review', 'boss.input.settled');
      const decideCalls = workflowTrace(evidence, 'decide', 'playbook.call.started');
      expect(decideCalls).toHaveLength(1);
      const designHandoff = decodeReviewHandoff('review', decideCalls[0].text);
      expect(designHandoff.handoff).toEqual({ kind: 'review-design' });

      const [decideCommit, firstDisposition, secondDisposition] = scripted.designCommits;
      const designRevision = secondDisposition ?? firstDisposition;
      expect(designHandoff.request).toContain(decideCommit);
      expect(designRevision).not.toBe(decideCommit);
      const blocked = incidentBlocker(incident) !== undefined;
      const boundaries = result.effectLedger.boundaries;
      const designBoundaries = boundaries.filter(boundary => boundary.playbookId === 'review').slice(0, 5);
      expect(designBoundaries).toMatchObject([
        { roleId: 'reviewer', physicalReceipt: { classification: 'unchanged', after: { head: decideCommit } } },
        { roleId: 'coder', semanticCandidate: { guard: 'committed' }, physicalReceipt: { commitOid: firstDisposition } },
        { roleId: 'reviewer', physicalReceipt: { classification: 'unchanged', after: { head: firstDisposition } } },
        secondDisposition === undefined
          ? { roleId: 'coder', semanticCandidate: { guard: 'rejectedAll' }, physicalReceipt: { classification: 'unchanged' } }
          : { roleId: 'coder', semanticCandidate: { guard: 'committed' }, physicalReceipt: { commitOid: secondDisposition } },
        { roleId: 'reviewer', semanticCandidate: { guard: blocked ? 'hasFindings' : 'readyWithFindings' }, physicalReceipt: { classification: 'unchanged', after: { head: designRevision } } },
      ]);
      expect(scripted.designReviews).toBe(3);
      expect(scripted.designDispositions).toBe(2);
      const designReviews = designBoundaries.filter(boundary => boundary.roleId === 'reviewer');
      expect(designReviews.map(boundary => boundary.finalText?.match(/^\w+ · /gm)?.length)).toEqual(
        design.roundCounts.map(count => count + Number(blocked)),
      );
      const producingDesignReview = designReviews.at(-1)!;
      const report: ReviewReport = {
        sourceReviewId: producingDesignReview.boundaryId,
        evaluatedRevision: designRevision,
        reviewerOutput: incidentDesignReport(incident, 3),
      };
      expect(producingDesignReview.finalText).toBe(report.reviewerOutput);
      const reviewerExchanges = workflowTrace(evidence, 'review', 'player.call.finished').filter(exchange => exchange.roleId === 'reviewer');
      expect(reviewerExchanges[2]).toMatchObject({ playerId: 'dev.reviewer', boundary: report.sourceReviewId });
      const designSource = { ...report, producerId: report.sourceReviewId };
      const reply = lastBossReply(evidence);
      expect(evidence.records.filter(record => record.type === 'captain_reply')).toHaveLength(1);
      expect(reply).toContain(`Reviewer (exchange ${report.sourceReviewId}) reported `);
      expect(reply).not.toContain('\nSDLC-Review/1 ');
      const devCalls = workflowTrace(evidence, 'dev', 'playbook.call.started');
      if (blocked) {
        expect(designTerminal).toMatchObject({
          terminal: { kind: 'failure', stateId: 'unsettled' },
          output: { noUnsettledFindings: false, ...report },
        });
        expect(decideTerminal).toMatchObject({ terminal: { kind: 'failure', stateId: 'reportedReviewFailure' } });
        expect(devTerminal).toMatchObject({
          terminal: { kind: 'failure', stateId: 'reportedChildFailure' },
          output: { status: 'child-failed', childResult: { playbookId: 'decide', output: decideTerminal.output } },
        });
        expect(devCalls.map(call => call.playbookId)).toEqual(['decide']);
        expect(trace.filter(event => event.playbookId === 'code')).toEqual([]);
        expect(boundaries.filter(boundary => boundary.playbookId === 'review')).toEqual(designBoundaries);
        expect(evidence.taskCommits).toEqual([]);
        expect(await git(cwd, 'rev-parse', 'HEAD')).toBe(designRevision);
        expect(result.snapshot.reviewEvents).toEqual([{ kind: 'blocked', ...designSource }]);
        expect(reply).toContain(`Findings from the review at ${designRevision} (exchange ${report.sourceReviewId}) blocked the next step.`);
        expect(reviewQuotes(reply)).toEqual([report.reviewerOutput]);
        expect(controller.listShellActions().map(({ id }) => id)).not.toContain('close-delivered');
        return;
      }

      expect(designTerminal).toMatchObject({
        terminal: { kind: 'success', stateId: 'passedWithFindings' },
        output: { status: 'ready-with-findings', reviewKind: 'design', ...report },
      });
      expect(decideTerminal).toMatchObject({
        terminal: { kind: 'success', stateId: 'passedWithFindings' },
        output: { status: 'ready-with-findings', decideCommit, ...report },
      });
      expect(devCalls.map(call => call.playbookId)).toEqual(['decide', 'code']);
      const codeHandoff = decodeReviewHandoff('code', devCalls[1].text);
      expect(codeHandoff.handoff).toEqual({ kind: 'design', report });
      expect(codeHandoff.request).toContain(`> DECIDE commit: ${decideCommit}`);
      expect(codeHandoff.request).toContain(`> Evaluated revision: ${designRevision}`);
      const deliveryScope = 'Delivery scope: The entire authorized change. ' +
        `Include the decision commit ${decideCommit} and its review fixes through ${designRevision}.`;
      expect(codeHandoff.request).toContain(deliveryScope);

      const [irCommit, firstImplementationCommit, lastCodeCommit] = evidence.taskCommits;
      expect(evidence.taskCommits).toHaveLength(3);
      const finalEvaluatedRevision = await git(cwd, 'rev-parse', 'HEAD');
      expect(await git(cwd, 'rev-parse', `${irCommit}^`)).toBe(designRevision);
      expect(await git(cwd, 'rev-parse', `${firstImplementationCommit}^`)).toBe(irCommit);
      expect(await git(cwd, 'show', '--format=', '--name-only', irCommit)).toBe(INCIDENT_IR);
      expect(await git(cwd, 'show', `${irCommit}:${INCIDENT_IR}`)).toBe(incidentIr(incident).trim());
      expect(await git(cwd, 'show', `${irCommit}:${INCIDENT_DRAFT_PATH}`)).toBe(design.draft);
      expect(await git(cwd, 'show', `${firstImplementationCommit}:${INCIDENT_DRAFT_PATH}`)).toBe(design.correction);
      expect(await git(cwd, 'show', `${finalEvaluatedRevision}:${INCIDENT_DRAFT_PATH}`)).toBe(design.correction);
      const codeBoundaries = boundaries.filter(boundary => boundary.playbookId === 'code');
      expect(codeBoundaries.map(boundary => boundary.physicalReceipt?.commitOid)).toEqual(evidence.taskCommits);
      const independentReviews = codeTrace(evidence, 'playbook.call.started');
      expect(independentReviews).toHaveLength(1);
      const implementationHandoff = decodeReviewHandoff('review', independentReviews[0].text);
      expect(implementationHandoff.handoff).toEqual({ kind: 'verify-design', report, firstImplementationCommit });
      expect(implementationHandoff.request).toContain(deliveryScope);

      const verifiedDesign = { sourceReviewId: report.sourceReviewId, designRevision, firstImplementationCommit };
      const designOpen = { kind: 'design-open', ...designSource };
      const designVerified = {
        kind: 'design-verified', sourceReviewId: report.sourceReviewId, producerId: codeBoundaries[0].runtimeSessionId,
        firstImplementationCommit, finalEvaluatedRevision,
      };
      const codeResult = codeTerminal(evidence);
      const independentResult = codeTrace(evidence, 'playbook.call.finished')[0]?.result;
      const producingImplementationReview = boundaries.at(-1)!;
      expect(producingImplementationReview).toMatchObject({
        playbookId: 'review', roleId: 'reviewer',
        physicalReceipt: { classification: 'unchanged', after: { head: finalEvaluatedRevision } },
      });
      expect(reviewerExchanges.at(-1)).toMatchObject({ playerId: 'dev.reviewer', boundary: producingImplementationReview.boundaryId });
      expect(independentResult.output).toMatchObject({ evaluatedRevision: finalEvaluatedRevision, verifiedDesign });
      expect(reply).toContain(`The design review at ${designRevision} (exchange ${report.sourceReviewId}) assigned the remaining corrections to CODE's first implementation task.`);
      expect(reply).toContain(`CODE verified the corrections from the design review at ${designRevision} (exchange ${report.sourceReviewId}) in its first implementation commit ${firstImplementationCommit}. The independent review checked revision ${finalEvaluatedRevision}.`);
      const codePins = { lastCodeCommit, finalEvaluatedRevision, verifiedDesign };
      if (incident.outcome === 'follow-up') {
        expect(evidence.reviewers).toBe(3);
        expect(scripted.implementationDispositions).toBe(2);
        expect(finalEvaluatedRevision).not.toBe(lastCodeCommit);
        const { boundaryId: sourceReviewId, finalText: reviewerOutput } = producingImplementationReview;
        expect(reviewerOutput).toContain(DELIVERY_FOLLOW_UP);
        expect(codeResult.output).toEqual({ status: 'ready-with-findings', ...codePins, sourceReviewId, reviewerOutput });
        expect(devTerminal).toMatchObject({
          terminal: { kind: 'failure', stateId: 'reportedChildFailure' },
          output: { status: 'child-failed', childResult: { playbookId: 'code', status: 'ok', output: codeResult.output } },
        });
        const stop = result.snapshot.journal.findLast(entry => entry.kind === 'outcome')?.payload;
        expect(stop?.delivery).toMatchObject({ command: '/dev', complete: false, milestones: [] });
        expect(controller.listShellActions().map(({ id }) => id)).not.toContain('close-delivered');
        expect(result.snapshot.reviewEvents).toEqual([
          designOpen,
          { kind: 'implementation-open', sourceReviewId, evaluatedRevision: finalEvaluatedRevision,
            producerId: sourceReviewId, reviewerOutput },
          designVerified,
        ]);
        expect(result.snapshot.reportedReviewEvents?.map(event => event.kind))
          .toEqual(['design-open', 'implementation-open', 'design-verified']);
        expect(reviewQuotes(reply)).toEqual([report.reviewerOutput, reviewerOutput]);
        expect(reply).toContain(`Reviewer (exchange ${sourceReviewId}) reported `);
        expect(await git(cwd, 'show', `${finalEvaluatedRevision}:delivery.md`)).toBe(DELIVERY_CITATION);
      } else {
        expect(evidence.reviewers).toBe(1);
        expect(finalEvaluatedRevision).toBe(lastCodeCommit);
        expect(codeResult.output).toEqual({ status: 'complete', ...codePins, allReviewsPassed: true });
        expect(devTerminal).toMatchObject({
          terminal: { kind: 'success', stateId: 'done' },
          output: { status: 'complete', childPlaybookId: 'code', childOutput: codeResult.output },
        });
        expect(result.snapshot.reviewEvents).toEqual([designOpen, designVerified]);
        expect(reviewQuotes(reply)).toEqual([report.reviewerOutput]);
      }
      expect(await git(cwd, 'status', '--porcelain=v1')).toBe('');
    }, incident);
  }, 90_000);
});
