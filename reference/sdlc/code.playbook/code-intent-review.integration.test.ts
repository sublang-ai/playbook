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
import { assign, createMachine } from 'xstate';
import { decodeReviewHandoff, encodeReviewHandoff, type ReviewReport } from '../../../src/review-handoff.js';
import { createXStatePlaybookRuntime, RUNTIME_ABI } from '../../../src/xstate-runtime.js';
import codeEntry from './code.registry.js';
import reviewEntry from '../review.playbook/review.registry.js';
import { loadLaunchPlan } from './bin/launch-config.js';
import { executionConfigFromPlan } from './bin/run.js';
import type { PlaybookCaptainFrameSnapshot, PlaybookCaptainRegistryEntry } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
import { openSessionHost, type SessionHostController } from './session-host.js';

const exec = promisify(execFile);
const git = async (cwd: string, ...args: string[]) =>
  (await exec('git', ['-c', 'commit.gpgsign=false', ...args], { cwd })).stdout.trim();
type Scenario = 'pass' | 'restore' | 'transport-failed' | 'malformed-child' | 'record-maintenance'
  | 'standalone-verification' | 'dev-verification' | 'design-handoff' | 'standalone-follow-up';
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
  review: 'clean' | 'conditional' | 'reversed' | 'missing-witness' | 'mismatched-witness';
  restore?: true;
}

interface DesignEvidence extends DesignCase {
  report?: ReviewReport;
  designRounds: number;
  implementationReport?: string;
}

interface Evidence {
  cwd: string; scenario: Scenario; marker: string; baselineCount: number;
  taskCommits: string[]; reviewRevision?: string;
  coderPrompts: string[]; allCoderPrompts: string[]; reviewerPrompts: string[];
  verifiedTree?: string; finalCoderOutput?: string;
  intentCheckRuns: { check: 'feature' | 'target'; tree?: string; exitCode: number }[];
  reviewers: number; subsequentCalls: number; records: any[];
  design?: DesignEvidence;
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
    if (design.review === 'conditional') {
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
    if (design.review === 'conditional' && evidence.reviewers === 1) {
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

function adapterFor(evidence: Evidence) {
  const useDevIr = evidence.scenario === 'dev-verification';
  const verifyReview = evidence.scenario === 'pass';
  const localFollowUp = evidence.scenario === 'standalone-follow-up';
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
        };
        result = JSON.stringify(outcomes[evidence.marker]);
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
          evidence.marker = evidence.reviewers === 3 ? 'READY' : 'FINDINGS';
          result = `Observed the committed greeting and its passing verification.\n${IMPLEMENTATION_FOLLOW_UP}`;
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
          onDone: 'done',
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

async function fixture(scenario: Scenario, run: (f: {
  evidence: Evidence; controller: SessionHostController; reopen(): Promise<SessionHostController>;
}) => Promise<void>, design?: DesignCase) {
  const dir = await mkdtemp(join(tmpdir(), 'code-intent-review-flow-'));
  const cwd = join(dir, 'repository');
  await mkdir(cwd);
  await git(cwd, 'init', '--quiet');
  await git(cwd, 'config', 'user.name', 'Fixture');
  await git(cwd, 'config', 'user.email', 'fixture@example.invalid');
  await writeFile(join(cwd, 'base.txt'), 'baseline\n');
  const verifyGreeting = scenario === 'standalone-verification' || scenario === 'dev-verification' || scenario === 'standalone-follow-up';
  if (scenario !== 'standalone-verification') await mkdir(join(cwd, 'specs', 'intents'), { recursive: true });
  if (design !== undefined) {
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
    if (scenario === 'standalone-follow-up') {
      await writeFile(join(cwd, 'delivery.md'), 'See [policy](old-policy.md).\n');
      await writeFile(join(cwd, 'display-policy.md'), 'The approved greeting policy.\n');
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
  };
  const caller = design === undefined ? undefined : nestedCodeCaller(evidence);
  const loadModule = async (specifier: string) => {
    if (specifier === 'mod://design-caller' && caller !== undefined) return { default: caller };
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
  await writeFile(configPath, `captain: { adapter: claude, model: synthetic-captain }\nplayers:\n  dev.coder: { adapter: claude, model: synthetic-coder }\n  dev.reviewer: { adapter: claude, model: synthetic-reviewer }\nplaybooks:\n  code:\n    from: "@sublang/playbook/code/registry"\n    roles: { coder: dev.coder }\n  review:\n    from: "@sublang/playbook/review/registry"\n    roles: { coder: dev.coder, reviewer: dev.reviewer }\n${callerConfig}`);
  const plan = await loadLaunchPlan({
    userConfigPath: configPath, loadModule, prepareRegistryModule: undefined, selectedMembers: undefined, modules: undefined,
  });
  const config = executionConfigFromPlan(plan);
  const store = createSessionStore({ sessionsDir: join(dir, 'sessions') });
  const adapterImports = { claude: async () => adapterFor(evidence) };
  const observers = [{ onRecord(record: any) { evidence.records.push(record); } }];
  let controller = await openSessionHost({ store, mode: 'new', cwd, config, loadModule, adapterImports, observers });
  try {
    await run({ evidence, controller, async reopen() {
      const sessionId = controller.sessionId; await controller.dispose();
      controller = await openSessionHost({ store, mode: 'continue', sessionId, config, loadModule, adapterImports, observers });
      return controller;
    } });
  } finally {
    try {
      const evidenceDir = process.env.PLAYBOOK_INTENT_REVIEW_EVIDENCE_DIR;
      if (evidenceDir) {
        await mkdir(evidenceDir, { recursive: true });
        const name = design === undefined ? scenario : `${scenario}-${design.path}-${design.review}`;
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
      expect(evidence.reviewerPrompts[0]).toContain(`namely ${head}, and its resulting repository state`);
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
        `> Review scope: every commit of this coding intent, namely ${evidence.taskCommits.join(', ')}, and its resulting repository state.`,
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
        expect(prompt).toContain(`namely ${first}, ${second}, and its resulting repository state`);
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
      expect(evidence.reviewerPrompts[0]).toContain(`namely ${first}, ${second}, and its resulting repository state`);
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
    { path: 'existing-ir', review: 'clean', restore: true },
    { path: 'existing-ir', review: 'reversed' },
    { path: 'direct', review: 'missing-witness' },
    { path: 'direct', review: 'mismatched-witness' },
  ] as const)('settles the inherited design on the $path path with $review REVIEW', async (design: DesignCase) => {
    await fixture('design-handoff', async ({ controller, evidence, reopen }) => {
      const { cwd } = evidence;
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
      expect(handoff.request).toContain(`namely ${evidence.taskCommits.join(', ')}, and its resulting repository state`);
      expect(handoff.request).not.toContain(DESIGN_REPORT);

      const finalReview = result.effectLedger.boundaries.at(-1)!;
      expect(finalReview).toMatchObject({
        playbookId: 'review', roleId: 'reviewer',
        sourceStateId: design.review === 'conditional' || design.review === 'reversed' ? 'reviewAfterRejection' : 'firstReview',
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
      } else if (design.review === 'conditional') {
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
      if (design.review === 'clean' || design.review === 'conditional') {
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
