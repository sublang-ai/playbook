// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';
import type {
  PlaybookEffectBoundary,
  PlaybookEffectLedger,
} from '../../../src/runtime.js';
import {
  createRunRecordIndex,
  renderRunOutline,
  RUN_OUTLINE_LIMIT,
  scopeRun,
  type RunRecordEntry,
} from './run-record.js';

// DR-112 §2–§3: a run's record scoped by troubleshooting-2, and its outline
// by troubleshooting-4 and -5, over hand-built replay entries.

const uuid = (n: number) => `9b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ROOT = uuid(1);
const CHILD = uuid(2);
const OTHER = uuid(3);
const SOURCE = uuid(4);
const SOURCE_CHILD = uuid(5);
const SOURCE_LATE_CHILD = uuid(6);
const TARGET = uuid(7);
const TARGET2 = uuid(8);
const PROMPT = 'PLANTED-PROMPT-do the secret thing';
const FINAL = 'PLANTED-FINAL-I committed deadbeef';
const OUTPUT = 'PLANTED-OUTPUT-npm ERR! missing tool';
const COMMIT = 'c1'.repeat(20);
const quote = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

interface Session {
  id: string;
  root: string;
  parent?: string;
  parentCall?: string;
  depth: number;
  playbookId: string;
  sequence: number;
}

class Record {
  entries: RunRecordEntry[] = [];
  seq = 0;
  push(record: unknown): void {
    this.entries.push({ seq: ++this.seq, record });
  }
  trace(session: Session, type: string, payload: object, callId?: string): void {
    this.push({
      type: 'captain_telemetry',
      topic: 'playbook.trace',
      payload: {
        schemaVersion: 4,
        sessionId: session.id,
        playbookId: session.playbookId,
        rootSessionId: session.root,
        ...(session.parent === undefined
          ? {}
          : { parentSessionId: session.parent, parentCallId: session.parentCall }),
        depth: session.depth,
        sequence: ++session.sequence,
        timestamp: 0,
        type,
        ...(callId === undefined ? {} : { callId }),
        payload,
      },
    });
  }
  start(session: Session, descriptions?: object, adoption?: object): void {
    this.trace(session, 'session.started', {
      state: { stateId: 'ready' },
      ...(descriptions === undefined ? {} : { stateDescriptions: descriptions }),
      ...(adoption === undefined ? {} : { adoption }),
    });
  }
  player(session: Session, callId: string, stateId: string, roleId: string, playerId: string): void {
    this.trace(session, 'player.call.started', { stateId, sourceItem: 'code-4', roleId, playerId, resume: false, prompt: PROMPT }, callId);
    this.push({ type: 'player_prompt', playerId, prompt: PROMPT });
    this.push({ type: 'player_event', playerId, event: { type: 'text', content: FINAL } });
    this.trace(session, 'player.call.finished', { stateId, sourceItem: 'code-4', roleId, playerId, status: 'ok', finalText: FINAL }, callId);
  }
  accept(session: Session, source: string, acceptedOutcome: string, target = 'next'): void {
    this.trace(session, 'fsm.transition', { from: source, to: target, event: null, previousState: { stateId: source }, state: { stateId: target } });
    this.trace(session, 'outcome.accepted', { source, target, acceptedOutcome });
  }
  fail(session: Session, from: string, code: string): void {
    this.trace(session, 'fsm.transition', {
      from,
      to: 'failed',
      event: null,
      previousState: { stateId: from },
      state: { stateId: 'failed' },
      lastError: { name: 'Error', message: 'boom', cause: { code, evidence: {} } },
    });
  }
  script(session: Session | undefined, stateId: string, exitStatus: number, command?: string): void {
    if (session !== undefined) {
      this.trace(session, 'status.emitted', {
        message: `Executed script for ${stateId} (exit ${exitStatus}).`,
        state: { stateId },
        stateId,
      });
      this.push({ type: 'captain_status', message: `Executed script for ${stateId} (exit ${exitStatus}).` });
    }
    this.push({
      type: 'captain_telemetry',
      topic: 'playbook.script',
      payload: {
        stateId,
        sourceItem: 'code-9',
        ...(command === undefined ? {} : { command }),
        exitStatus,
        durationMs: 10,
        output: OUTPUT,
        outputTruncated: false,
      },
    });
  }
  nested(session: Session, callId: string, stateId: string, playbookId: string, child: Session, body: () => void, status = 'ok'): void {
    this.trace(session, 'playbook.call.started', { stateId, playbookId, text: PROMPT }, callId);
    body();
    this.trace(session, 'playbook.call.finished', {
      stateId,
      playbookId,
      text: PROMPT,
      result: { status, playbookId, childSessionId: child.id },
    }, callId);
  }
}

const root = (id: string, playbookId = 'code'): Session => ({ id, root: id, depth: 0, playbookId, sequence: 0 });
const child = (id: string, parent: Session, parentCall: string, playbookId = 'review'): Session => ({
  id,
  root: parent.root,
  parent: parent.id,
  parentCall,
  depth: parent.depth + 1,
  playbookId,
  sequence: 0,
});

function boundary(runtimeSessionId: string, callId: string, sourceStateId: string, roleId: string, sequence: number, commitOid = COMMIT): PlaybookEffectBoundary {
  return {
    sequence,
    boundaryId: uuid(100 + sequence),
    attemptId: uuid(200 + sequence),
    attemptNumber: 1,
    playbookId: 'code',
    runtimeSessionId,
    turnId: 1,
    callId,
    roleId,
    sourceStateId,
    sourceOutcomeSchema: null,
    dispositions: ['one-descendant-commit'],
    canonicalWorktree: { worktree: '/w', gitDir: '/w/.git' },
    baseline: { head: 'a'.repeat(40), branch: 'main' },
    after: { head: commitOid, branch: 'main' },
    physicalReceipt: { classification: 'one-descendant-commit', commitOid, commits: [commitOid] },
    check: 'passed',
    correctionBudget: { limit: 1, spent: false },
  } as unknown as PlaybookEffectBoundary;
}

const ledgerOf = (...boundaries: PlaybookEffectBoundary[]): PlaybookEffectLedger =>
  ({ schemaVersion: 1, boundaries, logicalOperations: [] }) as unknown as PlaybookEffectLedger;

const EMPTY = ledgerOf();

function outline(record: Record, rootSessionId: string, ledger = EMPTY, extra: object = {}): string | undefined {
  const index = createRunRecordIndex();
  index.add({ entries: record.entries });
  return renderRunOutline(scopeRun(index, rootSessionId), { ledger, quote, ...extra });
}

const DESCRIPTIONS = { intent: 'Implement the intent', review: 'Review the change' };

function expectNoInternals(text: string, extra: readonly string[] = []): void {
  for (const planted of [PROMPT, FINAL, OUTPUT, 'deadbeef', 'code-4', 'code-9', 'player-1', 'playbook-1', ...extra]) {
    expect(text).not.toContain(planted);
  }
  expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/);
}

function freshRun(): { record: Record; r: Session; c: Session } {
  const record = new Record();
  const r = root(ROOT);
  const c = child(CHILD, r, 'playbook-1');
  record.start(r, { stImplement: 'Implement the intent', stReview: 'Review the change' });
  record.player(r, 'player-1', 'stImplement', 'coder', 'dev.coder');
  record.player(r, 'player-2', 'stImplement', 'coder', 'dev.coder');
  record.accept(r, 'stImplement', 'committed', 'stCheck');
  record.script(r, 'stCheck', 1, 'npm test -- --run');
  record.accept(r, 'stCheck', 'checkFailed', 'stReview');
  record.nested(r, 'playbook-1', 'stReview', 'review', c, () => {
    record.start(c, { stAssess: 'Assess the change' });
    record.player(c, 'player-1', 'stAssess', 'reviewer', 'dev.reviewer');
    record.accept(c, 'stAssess', 'noFindings', 'done');
  });
  record.fail(r, 'stReview', 'child-failed');
  return { record, r, c };
}

describe('the run record index and outline (troubleshooting-2, -4, -5)', () => {
  it('outlines a fresh run with a nested child in record order with role, player, result, commits, and the script', () => {
    const { record } = freshRun();
    const text = outline(record, ROOT, ledgerOf(boundary(ROOT, 'player-2', 'stImplement', 'coder', 1)), {
      describePlaybook: (id: string) => `/${id}`,
    });
    expect(text).toBe(
      [
        `- Implement the intent — role coder, player dev.coder, 2 exchanges; result committed; commits ✓ ${COMMIT} ⎇ main`,
        '- a step with no published description — script `npm test -- --run` exited 1; result checkFailed',
        '- Review the change — nested run of /review, returned ok; failed: child-failed',
        '  - Assess the change — role reviewer, player dev.reviewer; result noFindings',
      ].join('\n'),
    );
    expectNoInternals(text!, ['stImplement', 'stCheck', 'stReview', 'stAssess']);
  });

  it('folds incrementally from the last sequence and skips what it already folded', () => {
    const { record } = freshRun();
    const once = createRunRecordIndex();
    once.add({ entries: record.entries });
    const twice = createRunRecordIndex();
    twice.add({ entries: record.entries.slice(0, 9) });
    expect(twice.lastSeq).toBe(9);
    twice.add({ entries: record.entries });
    expect(twice.lastSeq).toBe(record.seq);
    const render = (index: typeof once) => renderRunOutline(scopeRun(index, ROOT), { ledger: EMPTY, quote });
    expect(render(twice)).toBe(render(once));
  });

  it('excludes another run and counts a script record no run event places as not attributable', () => {
    const { record } = freshRun();
    const o = root(OTHER, 'decide');
    record.start(o, { weigh: 'Weigh the options' });
    record.player(o, 'player-1', 'weigh', 'proposer', 'dev.proposer');
    record.script(undefined, 'orphan', 2, 'make orphan');
    const text = outline(record, ROOT)!;
    expect(text).not.toContain('Weigh the options');
    expect(text).not.toContain('make orphan');
    expect(text.split('\n').at(-1)).toBe('1 record entry could not be attributed to a run.');
    expect(outline(record, OTHER)).toContain('Weigh the options');
  });

  it('says so where a script step recorded no command and where the record is incomplete', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r);
    record.script(r, 'gate', 3);
    const index = createRunRecordIndex();
    index.add({ entries: record.entries, incomplete: true });
    expect(renderRunOutline(scopeRun(index, ROOT), { ledger: EMPTY, quote })).toBe(
      [
        '- a step with no published description — script (command not recorded) exited 3',
        'The record is incomplete: what followed its last complete entry is missing.',
      ].join('\n'),
    );
  });

  it('is undefined while the run has no step and nothing is missing', () => {
    const record = new Record();
    record.start(root(ROOT), DESCRIPTIONS);
    expect(outline(record, ROOT)).toBeUndefined();
  });

  it('marks a step waiting on Boss and lets the leaf\'s live cause prevail for the last step', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    record.trace(r, 'fsm.transition', {
      from: 'intent',
      to: 'awaitBossReply',
      event: null,
      previousState: null,
      state: { stateId: 'awaitBossReply' },
      pendingBossQuestion: { questionId: 'q1', question: 'Which?' },
    });
    expect(outline(record, ROOT)).toBe(
      '- Implement the intent — role coder, player dev.coder; waiting on Boss',
    );
    record.fail(r, 'intent', 'no-outcome');
    expect(outline(record, ROOT)).toContain('; failed: no-outcome');
    expect(outline(record, ROOT, EMPTY, { liveFailure: { code: 'judge-failed', sessionId: ROOT } })).toBe(
      '- Implement the intent — role coder, player dev.coder; failed: judge-failed',
    );
  });

  it('scopes an adopted run to its source up to the capture point, the source\'s completed child, and a chained adoption', () => {
    const record = new Record();
    const s = root(SOURCE);
    const sc = child(SOURCE_CHILD, s, 'playbook-1');
    const late = child(SOURCE_LATE_CHILD, s, 'playbook-2');
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder');
    record.accept(s, 'intent', 'committed', 'review');
    record.nested(s, 'playbook-1', 'review', 'review', sc, () => {
      record.start(sc, { assess: 'Assess the change' });
      record.player(sc, 'player-1', 'assess', 'reviewer', 'dev.reviewer');
      record.accept(sc, 'assess', 'noFindings', 'done');
    });
    record.fail(s, 'review', 'script-failed');
    const capture = s.sequence;
    // What the source did after the capture is not the run's history.
    record.player(s, 'player-2', 'fixup', 'coder', 'dev.coder');
    record.nested(s, 'playbook-2', 'review', 'review', late, () => {
      record.start(late, { assess: 'Assess again' });
      record.player(late, 'player-1', 'assess', 'reviewer', 'dev.reviewer');
    });
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: capture });
    record.player(t, 'player-1', 'intent', 'coder', 'dev.coder');
    const targetCapture = t.sequence;
    record.player(t, 'player-2', 'after', 'coder', 'dev.coder');
    const t2 = root(TARGET2);
    record.start(t2, DESCRIPTIONS, { sourceSessionId: TARGET, sourceGenerationId: TARGET, sourceSequence: targetCapture });
    record.player(t2, 'player-1', 'review', 'coder', 'dev.coder');

    // The source's player-1 and the target's player-1 share one effect owner
    // and one call id; each boundary meets its own call, in order.
    const ledger = ledgerOf(
      boundary(SOURCE, 'player-1', 'intent', 'coder', 1, 'd1'.repeat(20)),
      boundary(SOURCE, 'player-1', 'intent', 'coder', 2, 'd2'.repeat(20)),
    );
    const text = outline(record, TARGET2, ledger)!;
    expect(text).toBe(
      [
        `- Implement the intent — role coder, player dev.coder; result committed; commits ✓ ${'d1'.repeat(20)} ⎇ main`,
        '- Review the change — nested run of review, returned ok; failed: script-failed',
        '  - Assess the change — role reviewer, player dev.reviewer; result noFindings',
        `- Implement the intent — role coder, player dev.coder; no result recorded; commits ✓ ${'d2'.repeat(20)} ⎇ main`,
        '- Review the change — role coder, player dev.coder; no result recorded',
      ].join('\n'),
    );
    expect(text).not.toContain('Assess again');
    expect(text).not.toContain('fixup');
    expectNoInternals(text);
  });

  it('reports an adoption that recorded no capture point, or whose source the record lacks, and includes none of the source', () => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder');
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE });
    record.player(t, 'player-1', 'review', 'coder', 'dev.coder');
    expect(outline(record, TARGET)).toBe(
      [
        '- Review the change — role coder, player dev.coder; no result recorded',
        'The steps before this run was resumed or adopted are not attributable: its adoption recorded no capture point.',
      ].join('\n'),
    );
    const lacking = new Record();
    const t2 = root(TARGET2);
    lacking.start(t2, DESCRIPTIONS, { sourceSessionId: OTHER, sourceGenerationId: OTHER, sourceSequence: 4 });
    expect(outline(lacking, TARGET2)).toBe(
      'No step is recorded.\nThe steps before this run was resumed or adopted are missing from the record.',
    );
  });

  it('takes commits from the ledger alone: a call the ledger proves nothing for shows none whatever its text claims', () => {
    const { record } = freshRun();
    const text = outline(record, ROOT, ledgerOf(boundary(ROOT, 'player-1', 'stAssess', 'reviewer', 1, 'e1'.repeat(20))))!;
    // The boundary names the root session, not the child's call: no match.
    expect(text).not.toContain('commits');
    expect(text).not.toContain('deadbeef');
  });

  it('keeps the latest steps within 8192 characters and states how many earlier ones it leaves out', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { work: 'Do one unit of work' });
    for (let n = 1; n <= 400; n += 1) {
      record.player(r, `player-${n}`, 'work', 'coder', 'dev.coder');
      record.accept(r, 'work', `unit${n}`, 'work');
      record.script(r, 'gate', 0, `check ${n}`);
    }
    const text = outline(record, ROOT)!;
    expect(text.length).toBeLessThanOrEqual(RUN_OUTLINE_LIMIT);
    const lines = text.split('\n');
    const omitted = Number(/^(\d+) earlier steps are left out\.$/.exec(lines[0]!)![1]);
    expect(omitted + lines.length - 1).toBe(800);
    expect(lines.at(-1)).toBe(
      '- a step with no published description — script `check 400` exited 0',
    );
    expect(lines.at(-2)).toContain('result unit400');
  });
});
