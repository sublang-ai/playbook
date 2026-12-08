// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';
import type {
  PlaybookEffectBoundary,
  PlaybookEffectLedger,
} from '../../../src/runtime.js';
import {
  adoptionLineage,
  createRunRecordIndex,
  endedRunWithinReach,
  lastRecordedFailure,
  recordRoots,
  renderRunOutline,
  renderRunRecord,
  RUN_OUTLINE_LIMIT,
  RUN_RECORD_LIMIT,
  RUN_RECORD_TEXT_LIMIT,
  runReceipts,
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
/** The state a parallel group leaves the machine in: its members active together. */
const GROUP = { activeStateIds: ['askCoder', 'askReviewer', 'proposals'] };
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
  /**
   * `call` is the identity of the call this exchange is one of, and `boundary`
   * the effect boundary it ran under, where the trace names them; the runtime
   * names both on the start and on the finish alike.
   */
  player(session: Session, callId: string, stateId: string, roleId: string, playerId: string, call?: string, boundary?: string): void {
    const named = { ...(call === undefined ? {} : { call }), ...(boundary === undefined ? {} : { boundary }) };
    this.trace(session, 'player.call.started', { stateId, sourceItem: 'code-4', roleId, playerId, resume: false, prompt: PROMPT, ...named }, callId);
    this.push({ type: 'player_prompt', playerId, prompt: PROMPT });
    this.push({ type: 'player_event', playerId, event: { type: 'text', content: FINAL } });
    this.trace(session, 'player.call.finished', { stateId, sourceItem: 'code-4', roleId, playerId, status: 'ok', finalText: FINAL, ...named }, callId);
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
    this.nestedStart(session, callId, stateId, playbookId);
    body();
    this.nestedFinish(session, callId, stateId, playbookId, child.id, status);
  }
  /** A nested call's start alone, as a run captured while suspended in it records. */
  nestedStart(session: Session, callId: string, stateId: string, playbookId: string): void {
    this.trace(session, 'playbook.call.started', { stateId, playbookId, text: PROMPT }, callId);
  }
  /** A nested call's finish alone, as an adopter finishing its source's call records. */
  nestedFinish(session: Session, callId: string, stateId: string, playbookId: string, childSessionId: string, status = 'ok'): void {
    this.trace(session, 'playbook.call.finished', {
      stateId,
      playbookId,
      text: PROMPT,
      result: { status, playbookId, childSessionId },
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

/** The identity of the boundary `boundary(…)` makes at `sequence`, which a start may name. */
const boundaryIdOf = (sequence: number) => uuid(100 + sequence);

function boundary(
  runtimeSessionId: string,
  callId: string,
  sourceStateId: string,
  roleId: string,
  sequence: number,
  commitOid = COMMIT,
  options: { playbookId?: string; projection?: object } = {},
): PlaybookEffectBoundary {
  return {
    sequence,
    boundaryId: boundaryIdOf(sequence),
    attemptId: uuid(200 + sequence),
    attemptNumber: 1,
    playbookId: options.playbookId ?? 'code',
    runtimeSessionId,
    turnId: 1,
    callId,
    roleId,
    sourceStateId,
    sourceOutcomeSchema: null,
    dispositions: ['one-descendant-commit'],
    canonicalWorktree: { worktree: '/w', gitDir: '/w/.git' },
    baseline: { head: 'a'.repeat(40), branch: 'main' },
    after: { head: commitOid, branch: 'main', ...(options.projection === undefined ? {} : { projection: options.projection }) },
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

/** The run's outline and its receipts, as every surface reads them. */
function viewOf(record: Record, rootSessionId: string, ledger: PlaybookEffectLedger) {
  const index = createRunRecordIndex();
  index.add({ entries: record.entries });
  const scoped = scopeRun(index, rootSessionId);
  const receipts = runReceipts(scoped, ledger);
  return {
    receipts,
    lines: receipts.facts.map(({ fact }) => fact.line),
    text: renderRunOutline(scoped, { ledger, quote })!,
    evidence: renderRunRecord({ entries: record.entries }, scoped, { ledger, quote }),
  };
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
  // The second exchange ran under the boundary `boundary(…, 1)` makes.
  record.player(r, 'player-2', 'stImplement', 'coder', 'dev.coder', undefined, boundaryIdOf(1));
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
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(1));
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
    record.player(t, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(2));
    const targetCapture = t.sequence;
    record.player(t, 'player-2', 'after', 'coder', 'dev.coder');
    const t2 = root(TARGET2);
    record.start(t2, DESCRIPTIONS, { sourceSessionId: TARGET, sourceGenerationId: TARGET, sourceSequence: targetCapture });
    record.player(t2, 'player-1', 'review', 'coder', 'dev.coder');

    // The source's player-1 and the target's player-1 share one effect owner
    // and one call id; each boundary meets the start that names it.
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
    // No start names this boundary, and it is under the root, not the child:
    // it is the run's, on no step, and the child's call shows no commit.
    const text = outline(record, ROOT, ledgerOf(boundary(ROOT, 'player-1', 'stAssess', 'reviewer', 5, 'e1'.repeat(20))))!;
    expect(text.split('\n').filter((line) => line.startsWith('- ') || line.startsWith('  - ')).join('\n')).not.toContain('commits');
    expect(text.split('\n').at(-1)).toBe(`Commits of this run whose calls the record does not hold: ✓ ${'e1'.repeat(20)} ⎇ main`);
    expect(text).not.toContain('deadbeef');
    // Nor does a receipt of another owner show anything for it.
    const other = outline(record, ROOT, ledgerOf(boundary(OTHER, 'player-1', 'stAssess', 'reviewer', 5, 'e1'.repeat(20))))!;
    expect(other).not.toContain('e1'.repeat(20));
    expect(other).not.toContain('deadbeef');
  });

  it('troubleshooting-2: counts in its closing words the receipts no start names under the owner an adopted run shares with its source, and lists no commit of theirs', () => {
    const run = (linked: boolean) => {
      const record = new Record();
      const s = root(SOURCE);
      record.start(s, DESCRIPTIONS);
      // Two calls, each the trace names: the adopter's is a call of its own.
      record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', uuid(60), linked ? boundaryIdOf(1) : undefined);
      const t = root(TARGET);
      record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: s.sequence });
      record.player(t, 'player-1', 'intent', 'coder', 'dev.coder', uuid(61), linked ? boundaryIdOf(2) : undefined);
      return record;
    };
    // Three receipts under the owner the two runs share.
    const ledger = ledgerOf(
      boundary(SOURCE, 'player-1', 'intent', 'coder', 1, 'd1'.repeat(20)),
      boundary(SOURCE, 'player-1', 'intent', 'coder', 2, 'd2'.repeat(20)),
      boundary(SOURCE, 'player-1', 'intent', 'coder', 3, 'd3'.repeat(20)),
    );
    // No start names any: the owner does not tell whose each is, in either run.
    for (const rootSessionId of [SOURCE, TARGET]) {
      const text = outline(run(false), rootSessionId, ledger)!;
      expect(text.split('\n').at(-1)).toBe(
        "3 receipts on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what they prove is not listed here.",
      );
      for (const commit of ['d1', 'd2', 'd3']) expect(text).not.toContain(commit.repeat(20));
    }
    // The starts name the first two: each on its own call's step; the third is counted.
    expect(outline(run(true), TARGET, ledger)).toBe(
      [
        `- Implement the intent — role coder, player dev.coder; no result recorded; commits ✓ ${'d1'.repeat(20)} ⎇ main`,
        `- Implement the intent — role coder, player dev.coder; no result recorded; commits ✓ ${'d2'.repeat(20)} ⎇ main`,
        "1 receipt on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what it proves is not listed here.",
      ].join('\n'),
    );
    // The source's view: its own call's commit; the adopter's is not its own.
    const source = outline(run(true), SOURCE, ledger)!;
    expect(source).toBe(
      [
        `- Implement the intent — role coder, player dev.coder; no result recorded; commits ✓ ${'d1'.repeat(20)} ⎇ main`,
        "1 receipt on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what it proves is not listed here.",
      ].join('\n'),
    );
    expect(source).not.toContain('d2'.repeat(20));
  });

  it('troubleshooting-5: keeps a failure of steps that ran together and have all ended, on the step of the latest call', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
    record.trace(r, 'outcome.accepted', { source: 'askCoder', target: 'join', acceptedOutcome: 'proposed' });
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
    record.trace(r, 'outcome.accepted', { source: 'askReviewer', target: 'join', acceptedOutcome: 'proposed' });
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'failed', activeStateIds: ['failed'] },
      lastError: { name: 'Error', message: 'boom', cause: { code: 'runtime-defect', evidence: {} } },
    });
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; result proposed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; failed: runtime-defect',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: lists a state entered again after its accepted result as a step of its own, one call\'s exchanges as one step', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { work: 'Do one unit of work' });
    record.player(r, 'player-1', 'work', 'coder', 'dev.coder');
    record.accept(r, 'work', 'again', 'work');
    record.player(r, 'player-2', 'work', 'coder', 'dev.coder');
    record.player(r, 'player-3', 'work', 'coder', 'dev.coder');
    record.fail(r, 'work', 'no-outcome');
    expect(outline(record, ROOT)).toBe(
      [
        '- Do one unit of work — role coder, player dev.coder; result again',
        '- Do one unit of work — role coder, player dev.coder, 2 exchanges; failed: no-outcome',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: gives each of two steps that run together its own result and the question that waits on its own state', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    // Both states are active together; the Reviewer's call is recorded only
    // after the Coder's exchange finished, and they are one group all the same.
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
    record.trace(r, 'outcome.accepted', { source: 'askReviewer', target: 'join', acceptedOutcome: 'proposed' });
    // The Coder's question waits; the Reviewer, started last, asked none.
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'proposals' },
      pendingBossQuestions: [{ questionId: 'askCoder', question: 'Which store?' }],
    });
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; waiting on Boss',
        '- Reviewer proposes — role reviewer, player dev.reviewer; result proposed',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: marks the failure on the step whose role its cause names, not the step started last', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'error' }, 'player-1');
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'failed' },
      lastError: { name: 'Error', message: 'boom', cause: { code: 'player-failed', evidence: { roleId: 'coder' } } },
    });
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; failed: player-failed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; no result recorded',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: gives a group\'s failure whose cause names no role to the member the trace names, not the member started last', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    // The Coder starts first, the Reviewer last; the Coder's failure is the group's.
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'failed', activeStateIds: ['failed'] },
      lastError: { name: 'Error', message: 'boom', cause: { code: 'judge-failed', evidence: {} } },
      failedStateId: 'askCoder',
    });
    const text = outline(record, ROOT)!;
    expect(text).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; failed: judge-failed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; no result recorded',
      ].join('\n'),
    );
    expect(text).not.toContain('waiting on Boss');
    expect(text).not.toContain('its group failed');
  });

  it('troubleshooting-5: gives a failure neither the trace nor the cause ties to a member to the group, each unfinished member reading that its group failed', () => {
    const groupRun = (coderAccepted: boolean) => {
      const record = new Record();
      const r = root(ROOT);
      record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
      record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
      record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
      record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
      record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
      if (coderAccepted) {
        record.trace(r, 'outcome.accepted', { source: 'askCoder', target: 'join', acceptedOutcome: 'proposed' });
      }
      record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
      // No failedStateId, and a cause that names no role.
      record.trace(r, 'fsm.transition', {
        event: null,
        previousState: null,
        state: { stateId: 'failed', activeStateIds: ['failed'] },
        lastError: { name: 'Error', message: 'boom', cause: { code: 'judge-failed', evidence: {} } },
      });
      return outline(record, ROOT)!;
    };
    const both = groupRun(false);
    expect(both).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; its group failed: judge-failed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; its group failed: judge-failed',
      ].join('\n'),
    );
    expect(both).not.toMatch(/; failed: /);
    // A member whose outcome was already accepted keeps its result.
    const one = groupRun(true);
    expect(one).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; result proposed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; its group failed: judge-failed',
      ].join('\n'),
    );
    expect(one).not.toMatch(/; failed: /);
  });

  it('troubleshooting-5: leaves no member of a failed group waiting on Boss, whether the trace names its sibling or no member', () => {
    const waitingRun = (failedStateId?: string) => {
      const record = new Record();
      const r = root(ROOT);
      record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
      record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
      record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
      record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
      record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
      // The Reviewer asks Boss; its sibling is still under way.
      record.trace(r, 'fsm.transition', {
        event: null,
        previousState: null,
        state: GROUP,
        pendingBossQuestions: [{ questionId: 'askReviewer', question: 'Which store?' }],
      });
      const before = outline(record, ROOT)!;
      record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
      record.trace(r, 'fsm.transition', {
        event: null,
        previousState: null,
        state: { stateId: 'failed', activeStateIds: ['failed'] },
        lastError: { name: 'Error', message: 'boom', cause: { code: 'judge-failed', evidence: {} } },
        ...(failedStateId === undefined ? {} : { failedStateId }),
      });
      return { before, after: outline(record, ROOT)! };
    };
    const named = waitingRun('askCoder');
    expect(named.before).toContain('- Reviewer proposes — role reviewer, player dev.reviewer; waiting on Boss');
    expect(named.after).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; failed: judge-failed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; no result recorded',
      ].join('\n'),
    );
    const unnamed = waitingRun();
    expect(unnamed.after).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; its group failed: judge-failed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; its group failed: judge-failed',
      ].join('\n'),
    );
    expect(unnamed.after).not.toContain('waiting on Boss');
  });

  // The order a real DECIDE run records: both members ask, each question's
  // transition traced before its `needsBossReply` outcome; Boss answers the
  // Coder alone, and its resumed exchange starts with the Reviewer's question
  // still pending, the Reviewer no longer among the steps under way.
  const bothAskedCoderResumed = () => {
    const record = new Record();
    const r = root(ROOT);
    const asking = (active: string[], ...questions: string[]) =>
      record.trace(r, 'fsm.transition', {
        event: null,
        previousState: null,
        state: { stateId: active[0], activeStateIds: active },
        pendingBossQuestions: questions.map((questionId) => ({ questionId, question: 'Which store?' })),
      });
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
    record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'askCoder', prompt: 'JUDGE PROMPT' }, 'judge-1');
    record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'askCoder', status: 'ok', reply: '{"guard":"needsBossReply"}' }, 'judge-1');
    record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'askReviewer', prompt: 'JUDGE PROMPT' }, 'judge-2');
    record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'askReviewer', status: 'ok', reply: '{"guard":"needsBossReply"}' }, 'judge-2');
    asking(['askReviewer', 'awaitCoder', 'proposals'], 'askCoder');
    record.trace(r, 'outcome.accepted', { source: 'askCoder', target: 'awaitCoder', acceptedOutcome: 'needsBossReply' });
    asking(['awaitCoder', 'awaitReviewer', 'proposals'], 'askCoder', 'askReviewer');
    record.trace(r, 'outcome.accepted', { source: 'askReviewer', target: 'awaitReviewer', acceptedOutcome: 'needsBossReply' });
    // Boss answers the Coder alone.
    record.trace(r, 'judge.call.started', { purpose: 'boss-input-classification', prompt: 'CLASSIFY' }, 'judge-3');
    record.trace(r, 'judge.call.finished', { purpose: 'boss-input-classification', status: 'ok', reply: '{"type":"BOSS_REPLY"}' }, 'judge-3');
    asking(['askCoder', 'awaitReviewer', 'proposals'], 'askReviewer');
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-3');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'error' }, 'player-3');
    return { record, r, asking };
  };

  it('troubleshooting-5: keeps a step waiting on Boss while the latest transition\'s pending questions name its state, though another step began since, and no longer once a failed transition stops the run', () => {
    const { record, r } = bothAskedCoderResumed();
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; result needsBossReply',
        '- Reviewer proposes — role reviewer, player dev.reviewer; waiting on Boss',
        '- Coder proposes — role coder, player dev.coder; no result recorded',
      ].join('\n'),
    );
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'failed', activeStateIds: ['failed'] },
      lastError: { name: 'Error', message: 'boom', cause: { code: 'player-failed', evidence: { roleId: 'coder' } } },
    });
    const text = outline(record, ROOT)!;
    expect(text).not.toContain('waiting on Boss');
    expect(text).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; result needsBossReply',
        '- Reviewer proposes — role reviewer, player dev.reviewer; result needsBossReply',
        '- Coder proposes — role coder, player dev.coder; failed: player-failed',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: takes waiting on Boss from a step no longer under way once a later transition\'s pending questions no longer name its state', () => {
    const { record, asking } = bothAskedCoderResumed();
    // The Coder's resumed exchange asks again; the Reviewer's question is gone.
    asking(['awaitCoder', 'reviewerStaged', 'proposals'], 'askCoder');
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; result needsBossReply',
        '- Reviewer proposes — role reviewer, player dev.reviewer; result needsBossReply',
        '- Coder proposes — role coder, player dev.coder; waiting on Boss',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: keeps waiting on Boss on a step whose `needsBossReply` outcome is traced after the transition that names its question', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
    // The real order: each question's transition, then its accepted outcome.
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'askReviewer', activeStateIds: ['askReviewer', 'awaitCoder', 'proposals'] },
      pendingBossQuestions: [{ questionId: 'askCoder', question: 'Which store?' }],
    });
    record.trace(r, 'outcome.accepted', { source: 'askCoder', target: 'awaitCoder', acceptedOutcome: 'needsBossReply' });
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'awaitCoder', activeStateIds: ['awaitCoder', 'awaitReviewer', 'proposals'] },
      pendingBossQuestions: [
        { questionId: 'askCoder', question: 'Which store?' },
        { questionId: 'askReviewer', question: 'Which queue?' },
      ],
    });
    record.trace(r, 'outcome.accepted', { source: 'askReviewer', target: 'awaitReviewer', acceptedOutcome: 'needsBossReply' });
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; waiting on Boss',
        '- Reviewer proposes — role reviewer, player dev.reviewer; waiting on Boss',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: gives the failure to the member the trace names over the role its cause names', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'error' }, 'player-1');
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'error' }, 'player-2');
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'failed', activeStateIds: ['failed'] },
      lastError: { name: 'Error', message: 'boom', cause: { code: 'player-failed', evidence: { roleId: 'reviewer' } } },
      failedStateId: 'askCoder',
    });
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; failed: player-failed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; no result recorded',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: lets a live cause prevail on the member the record names, and on the group where it names none', () => {
    const run = (failedStateId?: string) => {
      const record = new Record();
      const r = root(ROOT);
      record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
      record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
      record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
      record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
      record.trace(r, 'fsm.transition', {
        event: null,
        previousState: null,
        state: { stateId: 'failed', activeStateIds: ['failed'] },
        lastError: { name: 'Error', message: 'boom', cause: { code: 'judge-failed', evidence: {} } },
        ...(failedStateId === undefined ? {} : { failedStateId }),
      });
      return outline(record, ROOT, EMPTY, { liveFailure: { code: 'aborted', sessionId: ROOT } });
    };
    expect(run('askCoder')).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; failed: aborted',
        '- Reviewer proposes — role reviewer, player dev.reviewer; no result recorded',
      ].join('\n'),
    );
    expect(run()).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; its group failed: aborted',
        '- Reviewer proposes — role reviewer, player dev.reviewer; its group failed: aborted',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: gives a live cause naming no member to the group the run stopped in, not to an earlier failed visit of that group', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    // The first visit fails as its group: no member named.
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'failed', activeStateIds: ['failed'] },
      lastError: { name: 'Error', message: 'boom', cause: { code: 'judge-failed', evidence: {} } },
    });
    // The group is entered again and the run stops in it under a live cause.
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-3');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-4');
    expect(outline(record, ROOT, EMPTY, { liveFailure: { code: 'aborted', sessionId: ROOT } })).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; its group failed: judge-failed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; its group failed: judge-failed',
        '- Coder proposes — role coder, player dev.coder; its group failed: aborted',
        '- Reviewer proposes — role reviewer, player dev.reviewer; its group failed: aborted',
      ].join('\n'),
    );
  });

  // troubleshooting-2: a nested frame adopted with no capture point leaves
  // the receipt its source's call start names unplaced — counted, its commit
  // listed nowhere — while the frame's own call keeps its commit.
  it('troubleshooting-2: counts the receipt a start names in the source of a nested frame adopted with no capture point, and lists the frame\'s own commit', () => {
    const record = new Record();
    const s = root(SOURCE);
    const c1 = child(uuid(10), s, 'playbook-1');
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder');
    record.accept(s, 'intent', 'committed', 'review');
    const capture = s.sequence;
    // After the capture point, the source calls a nested run: its frame C1.
    record.nested(s, 'playbook-1', 'review', 'review', c1, () => {
      record.start(c1, { assess: 'Assess the change' });
      record.player(c1, 'player-1', 'assess', 'reviewer', 'dev.reviewer', undefined, boundaryIdOf(1));
    });
    const t = root(TARGET);
    const c2 = child(uuid(11), t, 'playbook-1');
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: capture });
    // The adopter's nested frame C2 adopts C1 with no capture point.
    record.nested(t, 'playbook-1', 'review', 'review', c2, () => {
      record.start(c2, { fix: 'Fix the finding' }, { sourceSessionId: c1.id, sourceGenerationId: c1.id });
      record.player(c2, 'player-1', 'fix', 'reviewer', 'dev.reviewer', undefined, boundaryIdOf(2));
    });
    const SOURCE_COMMIT = 'e1'.repeat(20);
    const OWN = 'e2'.repeat(20);
    // Both receipts keep C1 as effect owner; each start names its own.
    const ledger = ledgerOf(
      boundary(c1.id, 'player-1', 'assess', 'reviewer', 1, SOURCE_COMMIT),
      boundary(c1.id, 'player-1', 'fix', 'reviewer', 2, OWN),
    );
    const index = createRunRecordIndex();
    index.add({ entries: record.entries });
    const scoped = scopeRun(index, TARGET);
    const receipts = runReceipts(scoped, ledger);
    expect(receipts.unplaced).toBe(1);
    expect(receipts.facts.map(({ fact }) => fact.line)).toEqual([`✓ ${OWN} ⎇ main`]);
    const text = renderRunOutline(scoped, { ledger, quote })!;
    expect(text).toBe(
      [
        '- Implement the intent — role coder, player dev.coder; result committed',
        '- Review the change — nested run of review, returned ok',
        `  - Fix the finding — role reviewer, player dev.reviewer; no result recorded; commits ✓ ${OWN} ⎇ main`,
        'The steps before this run was resumed or adopted are not attributable: its adoption recorded no capture point.',
        "1 receipt on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what it proves is not listed here.",
      ].join('\n'),
    );
    expect(text).not.toContain(SOURCE_COMMIT);
    expect(text).not.toContain('Assess the change');
  });

  // troubleshooting-2: a retry after a restore from a saved position can
  // record a second start under the trace sequence of the first; each start
  // keeps its own place in the record, so the step lists the commit once.
  it('troubleshooting-2: lists once the commit of one of two exchanges whose starts share a trace sequence', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    const saved = r.sequence;
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(1));
    // Restored to the saved position: the retry's trace sequences repeat.
    r.sequence = saved;
    record.player(r, 'player-2', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(2));
    const starts = record.entries.flatMap(({ record: entry }) => {
      const payload = (entry as { topic?: string; payload?: { type?: string; sequence?: number } }).payload;
      return payload?.type === 'player.call.started' ? [payload.sequence] : [];
    });
    expect(starts).toEqual([saved + 1, saved + 1]);
    const unchanged = {
      ...boundary(ROOT, 'player-1', 'intent', 'coder', 1),
      dispositions: ['unchanged'],
      after: { head: 'a'.repeat(40), branch: 'main' },
      physicalReceipt: { classification: 'unchanged' },
    } as unknown as PlaybookEffectBoundary;
    const ledger = ledgerOf(unchanged, boundary(ROOT, 'player-2', 'intent', 'coder', 2));
    const text = outline(record, ROOT, ledger)!;
    expect(text).toBe(
      `- Implement the intent — role coder, player dev.coder, 2 exchanges; no result recorded; commits ✓ ${COMMIT} ⎇ main`,
    );
    expect(text.split(COMMIT)).toHaveLength(2);
  });

  // troubleshooting-5: a source captured while its step waited on Boss goes on
  // as its adopter; the step waits exactly while the adopter's latest
  // transition leaves that question pending, and a failure the adopter traces
  // before any call of its own is that step's, as in one session.
  it.each([
    ['the adopter traced no transition yet', 'none'],
    ['the adopter\'s latest transition still names the question', 'pending'],
    ['the adopter answered and started a call of its own', 'answered'],
    ['the adopter\'s latest transition failed', 'failed'],
  ] as const)('troubleshooting-5: reads a source step captured while it waited on Boss where %s', (_name, variant) => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', uuid(60));
    const ask = (session: Session) =>
      record.trace(session, 'fsm.transition', {
        from: 'intent',
        to: 'awaitBossReply',
        event: null,
        previousState: { stateId: 'intent' },
        state: { stateId: 'awaitBossReply' },
        pendingBossQuestions: [{ questionId: 'intent', question: 'Which store?' }],
      });
    ask(s);
    const capture = s.sequence;
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: capture });
    if (variant === 'pending') ask(t);
    if (variant === 'answered') {
      record.trace(t, 'fsm.transition', { from: 'awaitBossReply', to: 'intent', event: null, previousState: { stateId: 'awaitBossReply' }, state: { stateId: 'intent' } });
      // A call of its own: the trace names another call than the source's.
      record.player(t, 'player-1', 'intent', 'coder', 'dev.coder', uuid(61));
      record.accept(t, 'intent', 'committed', 'review');
    }
    if (variant === 'failed') {
      ask(t);
      record.fail(t, 'awaitBossReply', 'judge-failed');
    }
    const text = outline(record, TARGET)!;
    const sourceStep = '- Implement the intent — role coder, player dev.coder';
    expect(text).toBe(
      {
        none: `${sourceStep}; waiting on Boss`,
        pending: `${sourceStep}; waiting on Boss`,
        answered: [`${sourceStep}; no result recorded`, `${sourceStep}; result committed`].join('\n'),
        failed: `${sourceStep}; failed: judge-failed`,
      }[variant],
    );
    if (variant === 'answered' || variant === 'failed') expect(text).not.toContain('waiting on Boss');
  });

  // troubleshooting-5: a scalar question names no state; it is the question
  // of the latest step, so a source captured while waiting on one goes on
  // waiting under an adopter whose latest transition still waits on one.
  it.each([
    ['still waits on an unnamed question, waits on Boss', true],
    ['no longer waits, no longer waits on Boss', false],
  ] as const)('troubleshooting-5: reads a source step captured while it waited on a scalar question, where the adopter\'s latest transition %s', (_name, waiting) => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder');
    const ask = (session: Session) =>
      record.trace(session, 'fsm.transition', {
        from: 'intent',
        to: 'awaitBossReply',
        event: null,
        previousState: { stateId: 'intent' },
        state: { stateId: 'awaitBossReply' },
        pendingBossQuestion: { question: 'Which store?' },
      });
    ask(s);
    const capture = s.sequence;
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: capture });
    // Before any step of its own, the adopter traces the question still pending.
    ask(t);
    if (!waiting) {
      record.trace(t, 'fsm.transition', { from: 'awaitBossReply', to: 'intent', event: null, previousState: { stateId: 'awaitBossReply' }, state: { stateId: 'intent' } });
    }
    expect(outline(record, TARGET)).toBe(
      `- Implement the intent — role coder, player dev.coder; ${waiting ? 'waiting on Boss' : 'no result recorded'}`,
    );
  });

  // troubleshooting-5: the identity of the call each player trace pair names.
  const CALL_A = uuid(70);
  const CALL_B = uuid(71);
  const STEP = '- Implement the intent — role coder, player dev.coder';
  const askAndAccept = (record: Record, session: Session) => {
    record.trace(session, 'fsm.transition', {
      from: 'intent',
      to: 'awaitBossReply',
      event: null,
      previousState: { stateId: 'intent' },
      state: { stateId: 'awaitBossReply' },
      pendingBossQuestions: [{ questionId: 'intent', question: 'Which store?' }],
    });
    record.trace(session, 'outcome.accepted', { source: 'intent', target: 'awaitBossReply', acceptedOutcome: 'needsBossReply' });
  };
  const answered = (record: Record, session: Session) =>
    record.trace(session, 'fsm.transition', { from: 'awaitBossReply', to: 'intent', event: null, previousState: { stateId: 'awaitBossReply' }, state: { stateId: 'intent' } });

  it('troubleshooting-5: lists a question, Boss\'s answer and a follow-up of one call as one step, and without call identity a new step after the accepted question', () => {
    const run = (call?: string) => {
      const record = new Record();
      const r = root(ROOT);
      record.start(r, DESCRIPTIONS);
      record.player(r, 'player-1', 'intent', 'coder', 'dev.coder', call);
      askAndAccept(record, r);
      answered(record, r);
      // Boss's answer is the call's next exchange; the Captain's follow-up its third.
      record.player(r, 'player-2', 'intent', 'coder', 'dev.coder', call);
      record.player(r, 'player-3', 'intent', 'coder', 'dev.coder', call);
      record.accept(r, 'intent', 'committed', 'review');
      return outline(record, ROOT)!;
    };
    const named = run(CALL_A);
    expect(named).toBe(`${STEP}, 3 exchanges; result committed`);
    expectNoInternals(named, [CALL_A]);
    // The record names no call: the state and role's exchanges until an outcome is accepted.
    expect(run()).toBe(
      [`${STEP}; result needsBossReply`, `${STEP}, 2 exchanges; result committed`].join('\n'),
    );
  });

  it('troubleshooting-5: lists two calls of one state and role as two steps where their identities differ, with no outcome between them', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder', CALL_A);
    record.player(r, 'player-2', 'intent', 'coder', 'dev.coder', CALL_B);
    expect(outline(record, ROOT)).toBe(
      [`${STEP}; no result recorded`, `${STEP}; no result recorded`].join('\n'),
    );
    // Control: the same record naming no call reads one call's two exchanges.
    const plain = new Record();
    const p = root(ROOT);
    plain.start(p, DESCRIPTIONS);
    plain.player(p, 'player-1', 'intent', 'coder', 'dev.coder');
    plain.player(p, 'player-2', 'intent', 'coder', 'dev.coder');
    expect(outline(plain, ROOT)).toBe(`${STEP}, 2 exchanges; no result recorded`);
  });

  it.each([
    ['goes on with the source\'s call, one step counting its exchanges across the adoption', 'same'],
    ['starts a call of its own, a step of its own', 'fresh'],
  ] as const)('troubleshooting-5: reads a source captured while its call waited on Boss where the adopter %s', (_name, variant) => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', CALL_A);
    askAndAccept(record, s);
    const capture = s.sequence;
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: capture });
    answered(record, t);
    // The adopter's call ids start afresh; the call identity tells.
    record.player(t, 'player-1', 'intent', 'coder', 'dev.coder', variant === 'same' ? CALL_A : CALL_B);
    record.accept(t, 'intent', 'committed', 'review');
    const text = outline(record, TARGET)!;
    expect(text).toBe(
      variant === 'same'
        ? `${STEP}, 2 exchanges; result committed`
        : [`${STEP}; result needsBossReply`, `${STEP}; result committed`].join('\n'),
    );
    expect(text).not.toContain('waiting on Boss');
  });

  // troubleshooting-2: a call's first exchange recorded in a source adopted
  // with no capture point cannot be placed; the later exchange's own commit
  // still stands, while what the call proves through the first does not.
  it.each([
    ['states the later exchange\'s own commit and withholds what the call proves through the unplaced first', false],
    ['states every exchange\'s and the call\'s commits where each exchange is placed', true],
  ] as const)('troubleshooting-2: %s, alike in the outline and the receipts', (_name, captured) => {
    const C1 = 'f1'.repeat(20);
    const C2 = 'f2'.repeat(20);
    const C3 = 'f3'.repeat(20);
    const committed = (commits: string[]) => ({ classification: 'one-descendant-commit', commitOid: commits.at(-1), commits });
    const OPERATION = uuid(300);
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', CALL_A, boundaryIdOf(1));
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, {
      sourceSessionId: SOURCE,
      sourceGenerationId: SOURCE,
      ...(captured ? { sourceSequence: s.sequence } : {}),
    });
    record.player(t, 'player-2', 'intent', 'coder', 'dev.coder', CALL_A, boundaryIdOf(2));
    const first = { ...boundary(SOURCE, 'player-1', 'intent', 'coder', 1, C1), logicalOperationId: OPERATION };
    const second = {
      ...boundary(SOURCE, 'player-2', 'intent', 'coder', 2, C2),
      baseline: { head: C1, branch: 'main' },
      callReceipt: committed([C1, C2]),
      logicalOperationId: OPERATION,
    };
    const ledger = {
      schemaVersion: 1,
      boundaries: [first, second],
      logicalOperations: [{
        sequence: 1,
        operationId: OPERATION,
        playbookId: 'code',
        runtimeSessionId: SOURCE,
        boundaryIds: [first.boundaryId, second.boundaryId],
        logicalReceipt: committed([C1, C2, C3]),
      }],
    } as unknown as PlaybookEffectLedger;
    const index = createRunRecordIndex();
    index.add({ entries: record.entries });
    const scoped = scopeRun(index, TARGET);
    const receipts = runReceipts(scoped, ledger);
    const text = renderRunOutline(scoped, { ledger, quote })!;
    const lines = receipts.facts.map(({ fact }) => fact.line);
    if (captured) {
      expect(receipts.unplaced).toBe(0);
      expect(lines).toEqual([`✓ ${C1} ⎇ main`, `✓ ${C2} ⎇ main`, `✓ ${C3} ⎇ main`]);
      expect(text).toBe(`${STEP}, 2 exchanges; no result recorded; commits ${lines.join('; ')}`);
      return;
    }
    expect(receipts.unplaced).toBe(1);
    expect(lines).toEqual([`✓ ${C2} ⎇ main`]);
    expect(text).toBe(
      [
        `${STEP}; no result recorded; commits ${lines[0]}`,
        'The steps before this run was resumed or adopted are not attributable: its adoption recorded no capture point.',
        "1 receipt on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what it proves is not listed here.",
      ].join('\n'),
    );
    for (const withheld of [C1, C3]) expect(text).not.toContain(withheld);
  });

  // troubleshooting-2: the ledger stamps a chain's receipts with its first
  // source; where the record lacks the source between two adoptions, the
  // first source cannot be named. A receipt a start names is that start's
  // run's; one no start names, of the playbook whose owner has no name, is
  // placed with no run.
  const S_OWN = 'b1'.repeat(20);
  const MIDDLE = 'b2'.repeat(20);
  const LATEST = 'b3'.repeat(20);
  const chainLackingItsMiddle = () => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(1));
    // TARGET adopted SOURCE, and TARGET2 adopted TARGET; TARGET's trace is missing.
    const b = root(TARGET2);
    record.start(b, DESCRIPTIONS, { sourceSessionId: TARGET, sourceGenerationId: TARGET, sourceSequence: 3 });
    record.player(b, 'player-1', 'review', 'coder', 'dev.coder', undefined, boundaryIdOf(3));
    const ledger = ledgerOf(
      boundary(SOURCE, 'player-1', 'intent', 'coder', 1, S_OWN),
      // The missing middle source's call: no start in the record names it.
      boundary(SOURCE, 'player-1', 'fix', 'coder', 2, MIDDLE),
      boundary(SOURCE, 'player-1', 'review', 'coder', 3, LATEST),
    );
    const index = createRunRecordIndex();
    index.add({ entries: record.entries });
    return (rootSessionId: string) => {
      const scoped = scopeRun(index, rootSessionId);
      return { receipts: runReceipts(scoped, ledger), text: renderRunOutline(scoped, { ledger, quote })! };
    };
  };

  it('troubleshooting-2: drops no receipt of a chain whose middle source the record lacks, and credits its first source only with what its own start names', () => {
    const view = chainLackingItsMiddle();
    // The first source: credited only with what its own start names; the
    // middle source's receipt, which no start names, is counted, and the
    // latest adopter's is that adopter's.
    const first = view(SOURCE);
    expect(first.receipts.facts.map(({ fact }) => fact.line)).toEqual([`✓ ${S_OWN} ⎇ main`]);
    expect(first.receipts.unplaced).toBe(1);
    expect(first.text).toBe(
      [
        `${STEP}; no result recorded; commits ✓ ${S_OWN} ⎇ main`,
        "1 receipt on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what it proves is not listed here.",
      ].join('\n'),
    );
    for (const other of [MIDDLE, LATEST]) expect(first.text).not.toContain(other);
  });

  it('troubleshooting-2: places the latest adopter\'s receipt on the step whose start names it, where the middle source of its chain is missing, and counts the one no start names', () => {
    const latest = chainLackingItsMiddle()(TARGET2);
    expect(latest.receipts.facts.map(({ fact }) => fact.line)).toEqual([`✓ ${LATEST} ⎇ main`]);
    expect(latest.receipts.unplaced).toBe(1);
    expect(latest.text).toBe(
      [
        `- Review the change — role coder, player dev.coder; no result recorded; commits ✓ ${LATEST} ⎇ main`,
        'The steps before this run was resumed or adopted are missing from the record.',
        "1 receipt on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what it proves is not listed here.",
      ].join('\n'),
    );
    for (const other of [MIDDLE, S_OWN]) expect(latest.text).not.toContain(other);
  });

  // troubleshooting-2: one call identity — call id, state and role — in an
  // unrelated run and in a chain whose middle source the record lacks. Each
  // start names its own boundary; nothing is paired by order or count.
  const X_OWN = 'a1'.repeat(20);
  const S_INTENT = 'a2'.repeat(20);
  const MIDDLE_INTENT = 'a3'.repeat(20);
  const B_INTENT = 'a4'.repeat(20);
  const SHARED_UNPLACED = (count: number) =>
    `${count === 1 ? '1 receipt' : `${count} receipts`} on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what ${count === 1 ? 'it proves' : 'they prove'} is not listed here.`;
  const MISSING = 'The steps before this run was resumed or adopted are missing from the record.';
  const chainBesideAnotherRun = (middleReceipt: boolean) => {
    const record = new Record();
    const x = root(OTHER);
    record.start(x, DESCRIPTIONS);
    record.player(x, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(1));
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(2));
    // TARGET adopted SOURCE, and TARGET2 adopted TARGET; TARGET's trace is missing.
    const b = root(TARGET2);
    record.start(b, DESCRIPTIONS, { sourceSessionId: TARGET, sourceGenerationId: TARGET, sourceSequence: 3 });
    record.player(b, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(4));
    const ledger = ledgerOf(
      boundary(OTHER, 'player-1', 'intent', 'coder', 1, X_OWN),
      boundary(SOURCE, 'player-1', 'intent', 'coder', 2, S_INTENT),
      // The missing middle source's call: a receipt no start in the record names.
      ...(middleReceipt ? [boundary(SOURCE, 'player-1', 'intent', 'coder', 3, MIDDLE_INTENT)] : []),
      boundary(SOURCE, 'player-1', 'intent', 'coder', 4, B_INTENT),
    );
    const index = createRunRecordIndex();
    index.add({ entries: record.entries });
    return (rootSessionId: string) => {
      const scoped = scopeRun(index, rootSessionId);
      return { receipts: runReceipts(scoped, ledger), text: renderRunOutline(scoped, { ledger, quote })! };
    };
  };

  it('troubleshooting-2: places each receipt with the start that names it across an unrelated run and a chain whose middle source the record lacks, each view listing only its own commit', () => {
    const view = chainBesideAnotherRun(false);
    const all = [X_OWN, S_INTENT, B_INTENT];
    for (const [rootSessionId, own, closing] of [
      [OTHER, X_OWN, []],
      [SOURCE, S_INTENT, []],
      [TARGET2, B_INTENT, [MISSING]],
    ] as const) {
      const { receipts, text } = view(rootSessionId);
      const lines = receipts.facts.map(({ fact }) => fact.line);
      expect(lines).toEqual([`✓ ${own} ⎇ main`]);
      expect(receipts.unplaced).toBe(0);
      // The outline states on the run's step exactly what its receipts do.
      expect(text).toBe([`${STEP}; no result recorded; commits ${lines[0]}`, ...closing].join('\n'));
      for (const other of all.filter((commit) => commit !== own)) expect(text).not.toContain(other);
    }
  });

  it('troubleshooting-2: counts a receipt no start names, of the playbook a session of unnameable owner runs, in the view of its named owner and of that session, and not in an unrelated run\'s', () => {
    const view = chainBesideAnotherRun(true);
    // The linked receipts stay each run's own; the middle source's receipt,
    // which no start names, is the first source's or the latest adopter's.
    for (const [rootSessionId, own, unplaced, closing] of [
      [OTHER, X_OWN, 0, []],
      [SOURCE, S_INTENT, 1, [SHARED_UNPLACED(1)]],
      [TARGET2, B_INTENT, 1, [MISSING, SHARED_UNPLACED(1)]],
    ] as const) {
      const { receipts, text } = view(rootSessionId);
      expect(receipts.facts.map(({ fact }) => fact.line)).toEqual([`✓ ${own} ⎇ main`]);
      expect(receipts.unplaced).toBe(unplaced);
      expect(text).toBe([`${STEP}; no result recorded; commits ✓ ${own} ⎇ main`, ...closing].join('\n'));
      expect(text).not.toContain(MIDDLE_INTENT);
    }
  });

  // troubleshooting-2: the closing line lists the latest eight commits whose
  // calls the record does not hold, however many one receipt proves.
  it.each([
    [[10], 2],
    [[30], 22],
    [[5, 6], 3],
  ] as const)('troubleshooting-2: lists after the steps the latest eight of the commits of receipts proving %j whose calls the record does not hold, and counts %i earlier', (sizes, earlier) => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    let made = 0;
    const receipts = sizes.map((size, at) => {
      const commits = Array.from({ length: size }, () => (made += 1).toString(16).padStart(2, '0').repeat(20));
      return {
        ...boundary(ROOT, `player-${9 + at}`, 'intent', 'coder', at + 1, commits.at(-1)!),
        physicalReceipt: { classification: 'one-descendant-commit', commitOid: commits.at(-1), commits },
      } as unknown as PlaybookEffectBoundary;
    });
    const all = receipts.flatMap((receipt) => (receipt.physicalReceipt as { commits: string[] }).commits);
    const text = outline(record, ROOT, ledgerOf(...receipts))!;
    const lines = text.split('\n');
    expect(lines[0]).toBe(`${STEP}; no result recorded`);
    // The latest eight, oldest first, in the lines of the receipts that prove them.
    const latest = all.slice(-8);
    const shown = sizes.length === 1
      ? `✓ ${latest.join(' · ')} ⎇ main`
      : `✓ ${latest.slice(0, 2).join(' · ')} ⎇ main; ✓ ${latest.slice(2).join(' · ')} ⎇ main`;
    expect(lines.at(-1)).toBe(`Commits of this run whose calls the record does not hold: ${shown}; ${earlier} earlier left out`);
    for (const left of all.slice(0, -8)) expect(text).not.toContain(left);
  });

  // troubleshooting-2: a start names the boundary its exchange ran under, so
  // a receipt is placed by that name alone, whatever other run records a
  // call of the same id, state and role.
  it('troubleshooting-2: lists in each of two runs of different playbooks exactly its own commit on its own step where the starts name their boundaries, one run a chain whose middle source is missing', () => {
    const X = 'c4'.repeat(20);
    const B = 'c5'.repeat(20);
    const record = new Record();
    const x = root(OTHER, 'review');
    record.start(x, DESCRIPTIONS);
    record.player(x, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(1));
    // TARGET2 adopted TARGET, which adopted SOURCE; neither source is in the
    // record and the ledger holds no receipt under TARGET: no owner can be named.
    const b = root(TARGET2);
    record.start(b, DESCRIPTIONS, { sourceSessionId: TARGET, sourceGenerationId: TARGET, sourceSequence: 3 });
    record.player(b, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(2));
    const ledger = ledgerOf(
      boundary(OTHER, 'player-1', 'intent', 'coder', 1, X, { playbookId: 'review' }),
      boundary(SOURCE, 'player-1', 'intent', 'coder', 2, B),
    );
    for (const [rootSessionId, own, other, closing] of [
      [OTHER, X, B, []],
      [TARGET2, B, X, ['The steps before this run was resumed or adopted are missing from the record.']],
    ] as const) {
      const view = viewOf(record, rootSessionId, ledger);
      expect(view.receipts.unplaced).toBe(0);
      expect(view.lines).toEqual([`✓ ${own} ⎇ main`]);
      expect(view.receipts.facts[0]!.start?.sessionId).toBe(rootSessionId);
      expect(view.text).toBe([`${STEP}; no result recorded; commits ✓ ${own} ⎇ main`, ...closing].join('\n'));
      expect(view.text).not.toContain(other);
    }
  });

  it('troubleshooting-2: lists a linked call\'s commit in its own playbook\'s run beside another playbook\'s receipt no start names and a session of that playbook whose owner has no name, and counts that receipt only for its playbook', () => {
    const A = 'c6'.repeat(20);
    const B = 'c7'.repeat(20);
    const run = (linked: boolean) => {
      const record = new Record();
      // Playbook `code`: a run whose chain's middle source is missing, its own
      // call recorded with no boundary named.
      const a = root(TARGET2);
      record.start(a, DESCRIPTIONS, { sourceSessionId: TARGET, sourceGenerationId: TARGET, sourceSequence: 3 });
      record.player(a, 'player-1', 'intent', 'coder', 'dev.coder');
      // Playbook `review`: the same call id, state and role, fully recorded.
      const o = root(OTHER, 'review');
      record.start(o, DESCRIPTIONS);
      record.player(o, 'player-1', 'intent', 'coder', 'dev.coder', undefined, linked ? boundaryIdOf(2) : undefined);
      return record;
    };
    const ledger = ledgerOf(
      // `code`'s receipt under its first source, which the record lacks; no start names it.
      boundary(SOURCE, 'player-1', 'intent', 'coder', 1, A),
      boundary(OTHER, 'player-1', 'intent', 'coder', 2, B, { playbookId: 'review' }),
    );
    const other = viewOf(run(true), OTHER, ledger);
    expect(other.receipts.unplaced).toBe(0);
    expect(other.lines).toEqual([`✓ ${B} ⎇ main`]);
    expect(other.text).toBe(`${STEP}; no result recorded; commits ✓ ${B} ⎇ main`);
    expect(other.text).not.toContain(A);
    const adopter = viewOf(run(true), TARGET2, ledger);
    expect(adopter.receipts.facts).toEqual([]);
    expect(adopter.receipts.unplaced).toBe(1);
    expect(adopter.text).toBe(
      [
        `${STEP}; no result recorded`,
        'The steps before this run was resumed or adopted are missing from the record.',
        "1 receipt on the ledger may be this run's or the run's that shares its session: the record does not hold the calls that would tell, so what it proves is not listed here.",
      ].join('\n'),
    );
    for (const commit of [A, B]) expect(adopter.text).not.toContain(commit);
    // An older record of the `review` call names no boundary: its receipt is
    // read by its owner, the run's alone, and stated after the steps.
    const older = viewOf(run(false), OTHER, ledger);
    expect(older.receipts.unplaced).toBe(0);
    expect(older.receipts.facts.map(({ fact, start }) => [fact.line, start])).toEqual([[`✓ ${B} ⎇ main`, undefined]]);
    expect(older.text).toBe(
      [`${STEP}; no result recorded`, `Commits of this run whose calls the record does not hold: ✓ ${B} ⎇ main`].join('\n'),
    );
    expect(viewOf(run(false), TARGET2, ledger).receipts.unplaced).toBe(1);
  });

  it('troubleshooting-2: states after the steps, on no step, a receipt no start names under an owner only its run records under, whatever another playbook\'s session of unnameable owner', () => {
    const OWN = 'c8'.repeat(20);
    const record = new Record();
    const r = root(OTHER, 'review');
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    // A `code` run whose owner cannot be named.
    const b = root(TARGET2);
    record.start(b, DESCRIPTIONS, { sourceSessionId: TARGET, sourceGenerationId: TARGET, sourceSequence: 3 });
    record.player(b, 'player-1', 'intent', 'coder', 'dev.coder');
    const ledger = ledgerOf(boundary(OTHER, 'player-1', 'intent', 'coder', 1, OWN, { playbookId: 'review' }));
    const own = viewOf(record, OTHER, ledger);
    expect(own.receipts.unplaced).toBe(0);
    expect(own.receipts.facts.map(({ fact, start }) => [fact.line, start])).toEqual([[`✓ ${OWN} ⎇ main`, undefined]]);
    expect(own.text).toBe(
      [`${STEP}; no result recorded`, `Commits of this run whose calls the record does not hold: ✓ ${OWN} ⎇ main`].join('\n'),
    );
    // The `code` run neither lists nor counts it.
    const unnamed = viewOf(record, TARGET2, ledger);
    expect(unnamed.receipts.facts).toEqual([]);
    expect(unnamed.receipts.unplaced).toBe(0);
    expect(unnamed.text).not.toContain(OWN);
    expect(unnamed.text).not.toContain('may be this run');
  });

  it('troubleshooting-2: gives an adopted run a receipt whose start in its source is within the capture point, and not one whose start is after it, which stays the source\'s', () => {
    const BEFORE = 'c9'.repeat(20);
    const AFTER = 'ca'.repeat(20);
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(1));
    record.accept(s, 'intent', 'committed', 'review');
    const capture = s.sequence;
    // After the capture point: not the adopter's history.
    record.player(s, 'player-2', 'review', 'coder', 'dev.coder', undefined, boundaryIdOf(2));
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: capture });
    const ledger = ledgerOf(
      boundary(SOURCE, 'player-1', 'intent', 'coder', 1, BEFORE),
      boundary(SOURCE, 'player-2', 'review', 'coder', 2, AFTER),
    );
    const adopter = viewOf(record, TARGET, ledger);
    expect(adopter.receipts.unplaced).toBe(0);
    expect(adopter.lines).toEqual([`✓ ${BEFORE} ⎇ main`]);
    expect(adopter.text).toBe(`${STEP}; result committed; commits ✓ ${BEFORE} ⎇ main`);
    expect(adopter.text).not.toContain(AFTER);
    const source = viewOf(record, SOURCE, ledger);
    expect(source.receipts.unplaced).toBe(0);
    expect(source.lines).toEqual([`✓ ${BEFORE} ⎇ main`, `✓ ${AFTER} ⎇ main`]);
    expect(source.text).toBe(
      [
        `${STEP}; result committed; commits ✓ ${BEFORE} ⎇ main`,
        `- Review the change — role coder, player dev.coder; no result recorded; commits ✓ ${AFTER} ⎇ main`,
      ].join('\n'),
    );
  });

  // troubleshooting-5, -8: an adopter may bind the call's role to another
  // player; each exchange is labeled with its own player, the step with its latest.
  it('troubleshooting-5: shows a call an adopter continued under another player as one step with the replacement player, each exchange labeled with its own', () => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder', CALL_A);
    askAndAccept(record, s);
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: s.sequence });
    answered(record, t);
    record.player(t, 'player-1', 'intent', 'coder', 'dev.replacement', CALL_A);
    record.accept(t, 'intent', 'committed', 'review');
    const { text, evidence } = viewOf(record, TARGET, EMPTY);
    const line = '- Implement the intent — role coder, player dev.replacement, 2 exchanges; result committed';
    expect(text).toBe(line);
    expect(evidence.text.split('\n')).toEqual([
      line,
      `  Player coder (dev.coder), exchange 1 prompt: ${JSON.stringify(PROMPT)}`,
      `  Player coder (dev.coder), exchange 1 final text: ${JSON.stringify(FINAL)}`,
      `  Player coder (dev.replacement), exchange 2 prompt: ${JSON.stringify(PROMPT)}`,
      `  Player coder (dev.replacement), exchange 2 final text: ${JSON.stringify(FINAL)}`,
    ]);
  });

  // troubleshooting-5: the step names the player of its latest exchange,
  // and none where that exchange recorded none.
  it('troubleshooting-5: reads a call\'s step whose latest exchange recorded no player as player not recorded, not the earlier exchange\'s', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'p1', CALL_A);
    askAndAccept(record, r);
    answered(record, r);
    record.trace(r, 'player.call.started', { stateId: 'intent', sourceItem: 'code-4', roleId: 'coder', resume: true, prompt: PROMPT, call: CALL_A }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'intent', sourceItem: 'code-4', roleId: 'coder', status: 'ok', finalText: FINAL, call: CALL_A }, 'player-2');
    record.accept(r, 'intent', 'committed', 'review');
    const text = outline(record, ROOT)!;
    expect(text).toBe('- Implement the intent — role coder, player not recorded, 2 exchanges; result committed');
    expect(text).not.toContain('p1');
  });

  // troubleshooting-5: a record of mixed versions — a call's first exchange
  // names no call, a later one does — keeps the call's exchanges one step.
  it.each([
    ['in one session', false],
    ['across an adoption', true],
  ] as const)('troubleshooting-5: reads a step begun by an exchange that named no call as the call a later exchange joining it names, through an accepted question and its answer, %s', (_name, adopted) => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder');
    let session = s;
    if (adopted) {
      session = root(TARGET);
      record.start(session, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: s.sequence });
    }
    // Joins the step by its state and role, naming the call.
    record.player(session, 'player-2', 'intent', 'coder', 'dev.coder', CALL_A);
    askAndAccept(record, session);
    answered(record, session);
    // After the accepted question, only the call's identity joins it.
    record.player(session, 'player-3', 'intent', 'coder', 'dev.coder', CALL_A);
    record.accept(session, 'intent', 'committed', 'review');
    expect(outline(record, session.id)).toBe(`${STEP}, 3 exchanges; result committed`);
  });

  // troubleshooting-5: an adopter's call ids start afresh; a nested call's
  // finish in it matches its own start, or the call its source was suspended
  // in where the adoption maps that call's id to the finishing one.
  it.each([
    ['returns the source\'s suspended call with the adopter\'s status where the adoption maps its id, the earlier child keeping its own', true],
    ['leaves the source\'s suspended call not returned, and the earlier child its own, where the adoption maps no id', false],
  ] as const)('troubleshooting-5: a nested call\'s finish in an adopter %s', (_name, mapped) => {
    const record = new Record();
    const s = root(SOURCE);
    const first = child(SOURCE_CHILD, s, 'playbook-1');
    const second = child(SOURCE_LATE_CHILD, s, 'playbook-2');
    record.start(s, DESCRIPTIONS);
    record.nested(s, 'playbook-1', 'review', 'review', first, () => {
      record.start(first, { assess: 'Assess the change' });
      record.player(first, 'player-1', 'assess', 'reviewer', 'dev.reviewer');
      record.accept(first, 'assess', 'noFindings', 'done');
    });
    // Captured while suspended in its second child.
    record.nestedStart(s, 'playbook-2', 'review', 'review');
    record.start(second, { assess: 'Assess again' });
    record.player(second, 'player-1', 'assess', 'reviewer', 'dev.reviewer');
    const t = root(TARGET);
    const targetChild = uuid(12);
    record.start(t, DESCRIPTIONS, {
      sourceSessionId: SOURCE,
      sourceGenerationId: SOURCE,
      sourceSequence: s.sequence,
      ...(mapped
        ? { sourceCallId: 'playbook-2', sourceChildSessionId: second.id, targetCallId: 'playbook-1', targetChildSessionId: targetChild }
        : {}),
    });
    // The adopter's own id for the call it goes on with.
    record.nestedFinish(t, 'playbook-1', 'review', 'review', targetChild, 'failed');
    expect(outline(record, TARGET)).toBe(
      [
        '- Review the change — nested run of review, returned ok',
        '  - Assess the change — role reviewer, player dev.reviewer; result noFindings',
        `- Review the change — nested run of review, ${mapped ? 'returned failed' : 'not returned'}`,
        '  - Assess again — role reviewer, player dev.reviewer; no result recorded',
      ].join('\n'),
    );
  });

  it('troubleshooting-8: closes no start of a player or judge call in a source with a finish of the same call id an adopter records', () => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    // The source's exchange and its judging are under way when it is captured.
    record.trace(s, 'player.call.started', { stateId: 'intent', roleId: 'coder', playerId: 'dev.coder', prompt: 'SOURCE-PROMPT' }, 'player-1');
    record.trace(s, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'intent', prompt: 'JUDGE PROMPT' }, 'judge-1');
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: s.sequence });
    // The adopter's own ids start afresh: these finishes are of no call it started.
    record.trace(t, 'player.call.finished', { stateId: 'intent', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: 'ADOPTER-FINAL' }, 'player-1');
    record.trace(t, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'intent', status: 'ok', reply: 'ADOPTER-REPLY' }, 'judge-1');
    const { evidence } = viewOf(record, TARGET, EMPTY);
    expect(evidence.text.split('\n')).toEqual([
      `${STEP}; no result recorded`,
      '  Player coder (dev.coder) prompt: "SOURCE-PROMPT"',
      '  Player coder (dev.coder): no finish recorded',
      '  Judge judging the player\'s reply (hidden, not quotable) prompt: "JUDGE PROMPT"',
      '  Judge judging the player\'s reply (hidden, not quotable): no finish recorded',
    ]);
    for (const text of ['ADOPTER-FINAL', 'ADOPTER-REPLY']) {
      expect(evidence.text).not.toContain(text);
      expect(evidence.quotable).not.toContain(text);
    }
  });

  // troubleshooting-2: the latest eight commits after the steps are counted
  // by commit; a movement of HEAD names none and counts as one.
  const HEAD_AT = (n: number) => n.toString(16).padStart(2, '0').repeat(20);
  const steplessRun = (commits: number, last: 'moved' | 'named') => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    const receipts = Array.from({ length: commits }, (_, at) =>
      boundary(ROOT, `player-${9 + at}`, 'intent', 'coder', at + 1, HEAD_AT(at + 1)),
    );
    const base = 'a'.repeat(40);
    const lastSequence = commits + 1;
    const final = last === 'moved'
      // HEAD moved and no receipt proves the commits: a movement only.
      ? ({
          ...boundary(ROOT, 'player-99', 'intent', 'coder', lastSequence, HEAD_AT(lastSequence)),
          physicalReceipt: { classification: 'observation-ambiguous' },
        } as unknown as PlaybookEffectBoundary)
      // The commit named at HEAD, nothing new made.
      : ({
          ...boundary(ROOT, 'player-99', 'intent', 'coder', lastSequence, base),
          dispositions: ['unchanged'],
          physicalReceipt: { classification: 'unchanged' },
          namedCommit: HEAD_AT(lastSequence),
        } as unknown as PlaybookEffectBoundary);
    const text = outline(record, ROOT, ledgerOf(...receipts, final))!;
    return { closing: text.split('\n').at(-1)!, text, base, head: HEAD_AT(lastSequence) };
  };

  it.each([
    [7, 0],
    [8, 1],
    [9, 2],
  ] as const)('troubleshooting-2: counts a movement of HEAD after %i commits after the steps as one of the latest eight, the latest commits beside it and %i earlier left out', (commits, earlier) => {
    const { closing, text, base, head } = steplessRun(commits, 'moved');
    const shown = Array.from({ length: commits }, (_, at) => `✓ ${HEAD_AT(at + 1)} ⎇ main`).slice(-7);
    expect(closing).toBe(
      `Commits of this run whose calls the record does not hold: ${[...shown, `✓ ${base} ⟶ ${head} ⎇ main`].join('; ')}${
        earlier === 0 ? '' : `; ${earlier} earlier left out`
      }`,
    );
    if (earlier === 0) expect(text).not.toContain('left out');
    else for (let at = 1; at <= earlier; at += 1) expect(text).not.toContain(HEAD_AT(at));
  });

  it('troubleshooting-2: keeps every step within the outline\'s bound beside many movements of HEAD after them, stating the latest eight and how many earlier it leaves out', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    record.accept(r, 'intent', 'committed', 'review');
    record.player(r, 'player-2', 'review', 'reviewer', 'dev.reviewer');
    record.fail(r, 'review', 'no-outcome');
    // A hundred movements of HEAD on the ledger whose calls the record does not
    // hold: printed whole, they would outrun the outline's bound.
    const movements = Array.from({ length: 100 }, (_, at) => ({
      ...boundary(ROOT, `player-${100 + at}`, 'intent', 'coder', at + 1, HEAD_AT(at + 1)),
      physicalReceipt: { classification: 'observation-ambiguous' },
    }) as unknown as PlaybookEffectBoundary);
    const text = outline(record, ROOT, ledgerOf(...movements))!;
    expect(text.length).toBeLessThanOrEqual(RUN_OUTLINE_LIMIT);
    const lines = text.split('\n');
    expect(lines[0]).toBe('- Implement the intent — role coder, player dev.coder; result committed');
    expect(lines[1]).toBe('- Review the change — role reviewer, player dev.reviewer; failed: no-outcome');
    expect(lines).toHaveLength(3);
    expect(text).not.toContain('No step is recorded.');
    expect(text).not.toContain('earlier step');
    const base = 'a'.repeat(40);
    const shown = Array.from({ length: 8 }, (_, at) => `✓ ${base} ⟶ ${HEAD_AT(93 + at)} ⎇ main`);
    expect(lines.at(-1)).toBe(
      `Commits of this run whose calls the record does not hold: ${shown.join('; ')}; 92 earlier left out`,
    );
    expect(text).not.toContain(HEAD_AT(92));
  });

  it('troubleshooting-2: counts a commit named at HEAD after the steps as one of the latest eight', () => {
    const { closing, head } = steplessRun(8, 'named');
    const shown = Array.from({ length: 8 }, (_, at) => `✓ ${HEAD_AT(at + 1)} ⎇ main`).slice(-7);
    expect(closing).toBe(
      `Commits of this run whose calls the record does not hold: ${[...shown, `✓ = ${head} ⎇ main`].join('; ')}; 1 earlier left out`,
    );
  });

  // troubleshooting-4: a step's own commits are bounded as the closing list
  // is — the latest eight, counted by commit — and the latest step is never
  // left out of the outline.
  const OID_AT = (n: number) => n.toString(16).padStart(4, '0').repeat(10);
  /** One step of `exchanges` exchanges of one call, each linked to its own single-commit receipt. */
  const linkedRun = (exchanges: number) => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    const receipts: PlaybookEffectBoundary[] = [];
    for (let n = 1; n <= exchanges; n += 1) {
      record.player(r, `player-${n}`, 'intent', 'coder', 'dev.coder', CALL_A, boundaryIdOf(n));
      receipts.push(boundary(ROOT, `player-${n}`, 'intent', 'coder', n, OID_AT(n)));
    }
    record.accept(r, 'intent', 'committed', 'review');
    return outline(record, ROOT, ledgerOf(...receipts))!;
  };

  it('troubleshooting-4: keeps a one-step run whose step is linked to more commits than the bound holds as that step\'s line, its latest eight commits and how many earlier it leaves out', () => {
    // Two hundred linked receipts: listed whole, the step's line alone would
    // outrun the outline's bound and the run would read as no step at all.
    const text = linkedRun(200);
    expect(text.length).toBeLessThanOrEqual(RUN_OUTLINE_LIMIT);
    const lines = text.split('\n');
    expect(lines).toHaveLength(1);
    const shown = Array.from({ length: 8 }, (_, at) => `✓ ${OID_AT(193 + at)} ⎇ main`);
    expect(text).toBe(`${STEP}, 200 exchanges; result committed; commits ${shown.join('; ')}; 192 earlier left out`);
    expect(text).not.toContain(OID_AT(192));
    expect(text).not.toContain('earlier step');
    expect(text).not.toContain('No step is recorded.');
  });

  it.each([
    [8, ''],
    [9, '; 1 earlier left out'],
  ] as const)('troubleshooting-4: lists on a step linked to %i commits its latest eight%s', (count, trailer) => {
    const shown = Array.from({ length: count }, (_, at) => `✓ ${OID_AT(at + 1)} ⎇ main`).slice(-8);
    expect(linkedRun(count)).toBe(`${STEP}, ${count} exchanges; result committed; commits ${shown.join('; ')}${trailer}`);
  });

  it('troubleshooting-4: lists on a step one receipt proving nine commits as its latest eight and one earlier left out', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder', undefined, boundaryIdOf(1));
    record.accept(r, 'intent', 'committed', 'review');
    const commits = Array.from({ length: 9 }, (_, at) => OID_AT(at + 1));
    const receipt = {
      ...boundary(ROOT, 'player-1', 'intent', 'coder', 1, commits.at(-1)!),
      physicalReceipt: { classification: 'one-descendant-commit', commitOid: commits.at(-1), commits },
    } as unknown as PlaybookEffectBoundary;
    expect(outline(record, ROOT, ledgerOf(receipt))).toBe(
      `${STEP}; result committed; commits ✓ ${commits.slice(1).join(' · ')} ⎇ main; 1 earlier left out`,
    );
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

describe('the run record rendering and the roots within reach (troubleshooting-2, -4, -6, -8, -11)', () => {
  const render = (record: Record, rootSessionId: string, extra: object = {}) => {
    const index = createRunRecordIndex();
    index.add({ entries: record.entries });
    return renderRunRecord({ entries: record.entries }, scopeRun(index, rootSessionId), {
      ledger: EMPTY,
      quote,
      ...extra,
    });
  };
  // Every JSON-quoted entry text removed: what the shell itself rendered.
  const outsideEntries = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"/g, '""');

  it('renders the steps latest first under their outline lines, each call labeled, with the script output and no identifier outside an entry', () => {
    const { record } = freshRun();
    const evidence = render(record, ROOT, { describePlaybook: (id: string) => `/${id}` });
    const lines = evidence.text.split('\n');
    const headers = lines.filter((line) => /^\s*- /.test(line));
    expect(headers).toEqual([
      '  - Assess the change — role reviewer, player dev.reviewer; result noFindings',
      '- Review the change — nested run of /review, returned ok; failed: child-failed',
      '- a step with no published description — script `npm test -- --run` exited 1; result checkFailed',
      '- Implement the intent — role coder, player dev.coder, 2 exchanges; result committed',
    ]);
    expect(evidence.text).toContain(`  Player coder (dev.coder), exchange 1 prompt: ${JSON.stringify(PROMPT)}`);
    expect(evidence.text).toContain(`  Player coder (dev.coder), exchange 2 final text: ${JSON.stringify(FINAL)}`);
    expect(evidence.text).toContain('  Script command: "npm test -- --run"');
    expect(evidence.text).toContain('  Script exit status: 1');
    expect(evidence.text).toContain(`  Script output: ${JSON.stringify(OUTPUT)}`);
    expect(evidence.text).toContain(`  Request to the nested run: ${JSON.stringify(PROMPT)}`);
    expect(evidence.quotable).toEqual(expect.arrayContaining([PROMPT, FINAL, OUTPUT, 'npm test -- --run']));
    const shellWords = outsideEntries(evidence.text);
    for (const id of [ROOT, CHILD, 'player-1', 'player-2', 'playbook-1', 'stImplement', 'stCheck', 'stReview', 'stAssess', 'code-4', 'code-9']) {
      expect(shellWords).not.toContain(id);
    }
    expect(evidence.identifiers.sessions).toEqual(expect.arrayContaining([ROOT, CHILD]));
    expect(evidence.identifiers.states).toEqual(expect.arrayContaining(['stImplement', 'stCheck', 'stReview', 'stAssess']));
    expect(evidence.identifiers.calls).toEqual(expect.arrayContaining(['player-1', 'player-2', 'playbook-1']));
  });

  it('labels judge and hidden controller traffic, and admits a judge reply only behind the stopped step\'s judge failure', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.trace(r, 'judge.call.started', { purpose: 'boss-input-classification', prompt: 'CLASSIFY' }, 'judge-1');
    record.trace(r, 'judge.call.finished', { purpose: 'boss-input-classification', status: 'ok', reply: '{"guard":"start"}' }, 'judge-1');
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'intent', prompt: 'JUDGE PROMPT' }, 'judge-2');
    record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'intent', status: 'ok', reply: 'UNREADABLE JUDGE REPLY' }, 'judge-2');
    record.trace(r, 'captain.call.started', { stateId: 'intent', visibility: 'hidden', prompt: 'HIDDEN PROMPT' }, 'captain-1');
    record.trace(r, 'captain.call.finished', { stateId: 'intent', visibility: 'hidden', status: 'ok', finalText: 'HIDDEN TEXT' }, 'captain-1');
    record.fail(r, 'intent', 'judge-failed');
    const plain = render(record, ROOT);
    expect(plain.text).toContain('- Calls outside any step');
    expect(plain.text).toContain('  Judge classifying Boss\'s words (hidden, not quotable) reply: "{\\"guard\\":\\"start\\"}"');
    expect(plain.text).toContain('  Judge judging the player\'s reply (hidden, not quotable) reply: "UNREADABLE JUDGE REPLY"');
    expect(plain.text).toContain('  Hidden controller call (not quotable) final text: "HIDDEN TEXT"');
    expect(plain.quotable).not.toContain('UNREADABLE JUDGE REPLY');
    const judged = render(record, ROOT, { judgeFailure: true });
    expect(judged.text).toContain('  Judge judging the player\'s reply (behind the step\'s judge failure, quotable) reply: "UNREADABLE JUDGE REPLY"');
    expect(judged.quotable).toContain('UNREADABLE JUDGE REPLY');
    for (const hidden of ['HIDDEN PROMPT', 'HIDDEN TEXT', 'JUDGE PROMPT', 'CLASSIFY', '{"guard":"start"}']) {
      expect(judged.quotable).not.toContain(hidden);
    }
    expect(lastRecordedFailure(scopeRun((() => { const i = createRunRecordIndex(); i.add({ entries: record.entries }); return i; })(), ROOT))).toEqual({
      cause: { code: 'judge-failed', evidence: {} },
    });
  });

  it('troubleshooting-5: lists the members of a failed group entered again as steps of their own, whichever starts first', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'error' }, 'player-2');
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'failed', activeStateIds: ['failed'] },
      lastError: { name: 'Error', message: 'boom', cause: { code: 'player-failed', evidence: { roleId: 'reviewer' } } },
    });
    // The group is entered again and the member that failed starts first: its
    // call ended with the group, so this is no further exchange of it.
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-3');
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-4');
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder proposes — role coder, player dev.coder; no result recorded',
        '- Reviewer proposes — role reviewer, player dev.reviewer; failed: player-failed',
        '- Reviewer proposes — role reviewer, player dev.reviewer; no result recorded',
        '- Coder proposes — role coder, player dev.coder; no result recorded',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: keeps later steps apart from a call whose end the record never held', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { implement: 'Coder implements', check: 'Reviewer checks' });
    const at = (stateId: string) => ({ event: null, previousState: null, state: { stateId, activeStateIds: [stateId] } });
    record.trace(r, 'fsm.transition', at('implement'));
    // The process was lost during this call: the record holds no end of it.
    record.trace(r, 'player.call.started', { stateId: 'implement', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'fsm.transition', at('check'));
    record.trace(r, 'player.call.started', { stateId: 'check', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'check', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
    record.trace(r, 'fsm.transition', at('implement'));
    record.trace(r, 'player.call.started', { stateId: 'implement', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-3');
    expect(outline(record, ROOT)).toBe(
      [
        '- Coder implements — role coder, player dev.coder; no result recorded',
        '- Reviewer checks — role reviewer, player dev.reviewer; no result recorded',
        '- Coder implements — role coder, player dev.coder; no result recorded',
      ].join('\n'),
    );
  });

  it('troubleshooting-5: renders a hidden judge call under the step of the state it names among steps that run together', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
    record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
    record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
    // The Coder's reply is judged after the Reviewer's call, the latest, started.
    record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'askCoder', prompt: 'JUDGE PROMPT' }, 'judge-1');
    record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'askCoder', status: 'ok', reply: 'CODER JUDGE REPLY' }, 'judge-1');
    record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
    const lines = render(record, ROOT).text.split('\n');
    const coder = lines.findIndex((line) => line.startsWith('- Coder proposes'));
    const reviewer = lines.findIndex((line) => line.startsWith('- Reviewer proposes'));
    const judge = lines.findIndex((line) => line.includes('"CODER JUDGE REPLY"'));
    expect(lines[judge]).toBe('  Judge judging the player\'s reply (hidden, not quotable) reply: "CODER JUDGE REPLY"');
    // Latest first: the judge call sits in the Coder's step, not the Reviewer's.
    expect(reviewer).toBeLessThan(coder);
    expect(judge).toBeGreaterThan(coder);
  });

  it('troubleshooting-11: among steps that run together, quotes only the judge reply of the member the trace names, and none for a group\'s failure', () => {
    const judgedGroup = (failedStateId?: string) => {
      const record = new Record();
      const r = root(ROOT);
      record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
      record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
      record.trace(r, 'player.call.started', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', prompt: PROMPT }, 'player-1');
      record.trace(r, 'player.call.started', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', prompt: PROMPT }, 'player-2');
      record.trace(r, 'player.call.finished', { stateId: 'askCoder', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: FINAL }, 'player-1');
      record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'askCoder', prompt: 'CODER JUDGE PROMPT' }, 'judge-1');
      record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'askCoder', status: 'ok', reply: 'CODER JUDGE REPLY' }, 'judge-1');
      record.trace(r, 'player.call.finished', { stateId: 'askReviewer', roleId: 'reviewer', playerId: 'dev.reviewer', status: 'ok', finalText: FINAL }, 'player-2');
      record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'askReviewer', prompt: 'REVIEWER JUDGE PROMPT' }, 'judge-2');
      record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'askReviewer', status: 'ok', reply: 'REVIEWER JUDGE REPLY' }, 'judge-2');
      record.trace(r, 'fsm.transition', {
        event: null,
        previousState: null,
        state: { stateId: 'failed', activeStateIds: ['failed'] },
        lastError: { name: 'Error', message: 'boom', cause: { code: 'judge-failed', evidence: {} } },
        ...(failedStateId === undefined ? {} : { failedStateId }),
      });
      return render(record, ROOT, { judgeFailure: true });
    };
    // The Coder, started first, is the member the trace names.
    const named = judgedGroup('askCoder');
    expect(named.quotable).toContain('CODER JUDGE REPLY');
    expect(named.quotable).not.toContain('REVIEWER JUDGE REPLY');
    expect(named.text).toContain('  Judge judging the player\'s reply (behind the step\'s judge failure, quotable) reply: "CODER JUDGE REPLY"');
    expect(named.text).toContain('  Judge judging the player\'s reply (hidden, not quotable) reply: "REVIEWER JUDGE REPLY"');
    // The Reviewer, started last, is the member the trace names.
    const reviewer = judgedGroup('askReviewer');
    expect(reviewer.quotable).toContain('REVIEWER JUDGE REPLY');
    expect(reviewer.quotable).not.toContain('CODER JUDGE REPLY');
    // No member named: the group failed, and no judge reply is quotable.
    const group = judgedGroup();
    for (const reply of ['CODER JUDGE REPLY', 'REVIEWER JUDGE REPLY']) {
      expect(group.quotable).not.toContain(reply);
    }
    expect(group.text).toContain('  Judge judging the player\'s reply (hidden, not quotable) reply: "CODER JUDGE REPLY"');
    expect(group.text).toContain('  Judge judging the player\'s reply (hidden, not quotable) reply: "REVIEWER JUDGE REPLY"');
    expect(group.text).not.toContain("behind the step's judge failure");
  });

  it('troubleshooting-11: quotes no judge reply of an earlier visit\'s named judge failure once the group entered again failed with no member named', () => {
    const JUDGED = { purpose: 'player-output-adjudication' };
    const judge = (record: Record, r: Session, callId: string, stateId: string, reply: string) => {
      record.trace(r, 'judge.call.started', { ...JUDGED, stateId, prompt: 'JUDGE PROMPT' }, callId);
      record.trace(r, 'judge.call.finished', { ...JUDGED, stateId, status: 'ok', reply }, callId);
    };
    const failed = (record: Record, r: Session, failedStateId?: string) =>
      record.trace(r, 'fsm.transition', {
        event: null,
        previousState: null,
        state: { stateId: 'failed', activeStateIds: ['failed'] },
        lastError: { name: 'Error', message: 'boom', cause: { code: 'judge-failed', evidence: {} } },
        ...(failedStateId === undefined ? {} : { failedStateId }),
      });
    const call = (record: Record, r: Session, callId: string, stateId: string, roleId: string) => {
      record.trace(r, 'player.call.started', { stateId, roleId, playerId: `dev.${roleId}`, prompt: PROMPT }, callId);
      record.trace(r, 'player.call.finished', { stateId, roleId, playerId: `dev.${roleId}`, status: 'ok', finalText: FINAL }, callId);
    };
    const visits = (second: false | { failedStateId?: string }) => {
      const record = new Record();
      const r = root(ROOT);
      record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
      // Visit 1: the trace names the Coder's judge failure.
      record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
      call(record, r, 'player-1', 'askCoder', 'coder');
      call(record, r, 'player-2', 'askReviewer', 'reviewer');
      judge(record, r, 'judge-1', 'askCoder', 'OLD-JUDGE-REPLY');
      failed(record, r, 'askCoder');
      if (second !== false) {
        // Visit 2: the group entered again, both members called again.
        record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
        call(record, r, 'player-3', 'askCoder', 'coder');
        call(record, r, 'player-4', 'askReviewer', 'reviewer');
        judge(record, r, 'judge-2', 'askCoder', 'NEW-CODER-JUDGE-REPLY');
        judge(record, r, 'judge-3', 'askReviewer', 'NEW-JUDGE-REPLY');
        failed(record, r, second.failedStateId);
      }
      return render(record, ROOT, { judgeFailure: true });
    };
    const label = (quotable: boolean, reply: string) =>
      `  Judge judging the player's reply (${quotable ? "behind the step's judge failure, quotable" : 'hidden, not quotable'}) reply: "${reply}"`;

    // The current stop is the group's, naming no member: no judge quote.
    const unnamed = visits({});
    for (const reply of ['OLD-JUDGE-REPLY', 'NEW-CODER-JUDGE-REPLY', 'NEW-JUDGE-REPLY']) {
      expect(unnamed.quotable).not.toContain(reply);
      expect(unnamed.text).toContain(label(false, reply));
    }
    expect(unnamed.text).not.toContain("behind the step's judge failure");

    // Control: visit 1 alone stopped on the Coder's named judge failure.
    const first = visits(false);
    expect(first.quotable).toContain('OLD-JUDGE-REPLY');
    expect(first.text).toContain(label(true, 'OLD-JUDGE-REPLY'));

    // Control: visit 2 names the Reviewer; only its judge reply of that visit.
    const reviewer = visits({ failedStateId: 'askReviewer' });
    expect(reviewer.quotable).toContain('NEW-JUDGE-REPLY');
    expect(reviewer.text).toContain(label(true, 'NEW-JUDGE-REPLY'));
    for (const reply of ['OLD-JUDGE-REPLY', 'NEW-CODER-JUDGE-REPLY']) {
      expect(reviewer.quotable).not.toContain(reply);
      expect(reviewer.text).toContain(label(false, reply));
    }
  });

  it('troubleshooting-11: quotes only the judge reply after the latest own call of a step retried after its judge failure and failed again', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    const at = (stateId: string) => ({ event: null, previousState: null, state: { stateId, activeStateIds: [stateId] } });
    record.trace(r, 'fsm.transition', at('intent'));
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'intent', prompt: 'JUDGE PROMPT' }, 'judge-1');
    record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'intent', status: 'ok', reply: 'FIRST-JUDGE-REPLY' }, 'judge-1');
    record.fail(r, 'intent', 'judge-failed');
    // Retried: out of `failed` into the same state, a new call of its own.
    record.trace(r, 'fsm.transition', at('intent'));
    record.player(r, 'player-2', 'intent', 'coder', 'dev.coder');
    record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'intent', prompt: 'JUDGE PROMPT' }, 'judge-2');
    record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'intent', status: 'ok', reply: 'SECOND-JUDGE-REPLY' }, 'judge-2');
    record.fail(r, 'intent', 'judge-failed');
    const judged = render(record, ROOT, { judgeFailure: true });
    expect(judged.text).toContain('- Implement the intent — role coder, player dev.coder, 2 exchanges; failed: judge-failed');
    expect(judged.quotable).toContain('SECOND-JUDGE-REPLY');
    expect(judged.quotable).not.toContain('FIRST-JUDGE-REPLY');
    expect(judged.text).toContain('  Judge judging the player\'s reply (behind the step\'s judge failure, quotable) reply: "SECOND-JUDGE-REPLY"');
    expect(judged.text).toContain('  Judge judging the player\'s reply (hidden, not quotable) reply: "FIRST-JUDGE-REPLY"');
  });

  it('troubleshooting-8: leads a failed group with the member the run stopped in, and keeps that member under a tight bound', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { askCoder: 'Coder proposes', askReviewer: 'Reviewer proposes' });
    record.trace(r, 'fsm.transition', { event: null, previousState: null, state: GROUP });
    const big = (label: string, n: number) => `${label}-${n}-${'z'.repeat(RUN_RECORD_TEXT_LIMIT - 20)}`;
    const exchange = (stateId: string, roleId: string, n: number) => {
      const callId = `player-${roleId}-${n}`;
      record.trace(r, 'player.call.started', { stateId, roleId, playerId: `dev.${roleId}`, prompt: big(roleId.toUpperCase(), n) }, callId);
      record.trace(r, 'player.call.finished', { stateId, roleId, playerId: `dev.${roleId}`, status: 'ok', finalText: big(roleId.toUpperCase(), n) }, callId);
    };
    // The Coder starts first; every later call, the Reviewer's last of all,
    // comes after it, so the Reviewer is the member started and called last.
    exchange('askCoder', 'coder', 1);
    for (let n = 2; n <= 5; n += 1) exchange('askCoder', 'coder', n);
    for (let n = 1; n <= 5; n += 1) exchange('askReviewer', 'reviewer', n);
    record.trace(r, 'fsm.transition', {
      event: null,
      previousState: null,
      state: { stateId: 'failed', activeStateIds: ['failed'] },
      lastError: { name: 'Error', message: 'boom', cause: { code: 'judge-failed', evidence: {} } },
      failedStateId: 'askCoder',
    });
    const evidence = render(record, ROOT);
    expect(evidence.text.length).toBeLessThanOrEqual(RUN_RECORD_LIMIT);
    const lines = evidence.text.split('\n');
    expect(lines[0]).toBe('- Coder proposes — role coder, player dev.coder, 5 exchanges; failed: judge-failed');
    expect(evidence.text).toContain('CODER-5-');
    // The Reviewer's block does not fit beside it and is the step left out.
    expect(evidence.text).not.toContain('Reviewer proposes');
    expect(evidence.text).not.toContain('REVIEWER-');
    expect(lines.at(-1)).toBe('1 earlier step is left out.');
  });

  it('troubleshooting-20: admits nothing from a judge call that returned no reply, even behind the step\'s judge failure', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'intent', prompt: 'JUDGE PROMPT' }, 'judge-2');
    record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'intent', status: 'error', error: { name: 'Error', message: 'JUDGE TRANSPORT FAILED' } }, 'judge-2');
    record.trace(r, 'judge.call.started', { purpose: 'player-output-adjudication', stateId: 'intent', prompt: 'JUDGE PROMPT 2' }, 'judge-3');
    record.trace(r, 'judge.call.finished', { purpose: 'player-output-adjudication', stateId: 'intent', status: 'aborted' }, 'judge-3');
    record.fail(r, 'intent', 'judge-failed');
    const judged = render(record, ROOT, { judgeFailure: true });
    expect(judged.text).toContain('JUDGE TRANSPORT FAILED');
    expect(judged.text).toContain('returned no reply');
    for (const hidden of ['JUDGE PROMPT', 'JUDGE PROMPT 2', 'JUDGE TRANSPORT FAILED', 'Error: JUDGE TRANSPORT FAILED']) {
      expect(judged.quotable).not.toContain(hidden);
    }
    expect(judged.quotable).toEqual([PROMPT, FINAL]);
  });

  it('keeps each text\'s end within its bound, marks an engine-truncated output, and states the left-out steps and what is missing', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { work: 'Do one unit of work' });
    const long = `${'x'.repeat(RUN_RECORD_TEXT_LIMIT + 10)}THE END`;
    record.trace(r, 'player.call.started', { stateId: 'work', roleId: 'coder', playerId: 'dev.coder', prompt: long }, 'player-1');
    record.trace(r, 'player.call.finished', { stateId: 'work', roleId: 'coder', playerId: 'dev.coder', status: 'error', error: { name: 'Error', message: 'player crashed' } }, 'player-1');
    record.trace(r, 'status.emitted', { message: 'Executed script for gate (exit 2).', stateId: 'gate' });
    record.push({ type: 'captain_telemetry', topic: 'playbook.script', payload: { stateId: 'gate', command: 'make', exitStatus: 2, durationMs: 1, output: 'tail of output', outputTruncated: true } });
    record.script(undefined, 'orphan', 2, 'make orphan');
    const index = createRunRecordIndex();
    index.add({ entries: record.entries, incomplete: true });
    const evidence = renderRunRecord({ entries: record.entries }, scopeRun(index, ROOT), { ledger: EMPTY, quote });
    expect(evidence.text).toContain(`prompt: (17 earlier characters left out) ${JSON.stringify(long.slice(17))}`);
    expect(evidence.text).toContain('  Player coder (dev.coder) error: "Error: player crashed"');
    expect(evidence.text).toContain('  The engine recorded only the end of this output: its earlier part is missing.');
    expect(evidence.text.split('\n').slice(-2)).toEqual([
      'The record is incomplete: what followed its last complete entry is missing.',
      '1 record entry could not be attributed to a run.',
    ]);
    expect(evidence.quotable).toContain(long);

    const many = new Record();
    const m = root(ROOT);
    many.start(m, { work: 'Do one unit of work' });
    for (let n = 1; n <= 40; n += 1) many.player(m, `player-${n}`, n % 2 === 0 ? 'work' : 'other', 'coder', 'dev.coder');
    // Long texts so the block overflows its bound.
    for (const entry of many.entries) {
      const payload = (entry.record as { payload?: { payload?: { prompt?: string } } }).payload?.payload;
      if (payload?.prompt !== undefined) payload.prompt = 'p'.repeat(RUN_RECORD_TEXT_LIMIT);
    }
    const bounded = render(many, ROOT);
    expect(bounded.text.length).toBeLessThanOrEqual(RUN_RECORD_LIMIT);
    const last = bounded.text.split('\n').at(-1)!;
    const omitted = Number(/^(\d+) earlier steps are left out\.$/.exec(last)![1]);
    expect(omitted).toBeGreaterThan(0);
    expect(bounded.text.split('\n').filter((line) => line.startsWith('- ')).length + omitted).toBe(40);
  });

  it('troubleshooting-8: never leaves out the latest step whole: its heading, the count of its earlier entries, and its latest entries', () => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, { early: 'Early step', late: 'Late step' });
    record.player(r, 'player-early', 'early', 'coder', 'dev.coder');
    record.accept(r, 'early', 'done', 'late');
    for (let n = 1; n <= 9; n += 1) {
      const text = `LATE-${n}-${'y'.repeat(RUN_RECORD_TEXT_LIMIT - 10)}`;
      record.trace(r, 'player.call.started', { stateId: 'late', roleId: 'coder', playerId: 'dev.coder', prompt: text }, `player-late-${n}`);
      record.trace(r, 'player.call.finished', { stateId: 'late', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText: text }, `player-late-${n}`);
    }
    record.fail(r, 'late', 'no-outcome');
    const evidence = render(record, ROOT);
    expect(evidence.text.length).toBeLessThanOrEqual(RUN_RECORD_LIMIT);
    const lines = evidence.text.split('\n');
    expect(lines[0]).toBe('- Late step — role coder, player dev.coder, 9 exchanges; failed: no-outcome');
    const entries = Number(/^ {2}(\d+) earlier entries of this step are left out\.$/.exec(lines[1]!)![1]);
    // The rest of the step's entries follow, latest last; only the early step is left out whole.
    expect(lines.slice(2, -1).length + entries).toBe(18);
    expect(lines.at(-2)).toContain('exchange 9 final text: "LATE-9-');
    expect(lines.at(-1)).toBe('1 earlier step is left out.');
    expect(evidence.text).not.toContain('Early step');
    expect(evidence.text).not.toContain('LATE-1-');
    // A record that fits is rendered whole, with nothing stated as left out.
    expect(render(freshRun().record, ROOT).text).not.toContain('left out');
  });

  it('states missing and not attributable entries in the outline\'s fixed words for adopted runs (troubleshooting-2 rows)', () => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder');
    const capture = s.sequence;
    record.player(s, 'player-2', 'review', 'coder', 'dev.coder');
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: capture });
    record.player(t, 'player-1', 'review', 'coder', 'dev.coder');
    const t2 = root(TARGET2);
    record.start(t2, DESCRIPTIONS, { sourceSessionId: OTHER, sourceGenerationId: OTHER });
    const adopted = render(record, TARGET);
    // The source's entries up to the capture point are the run's; after it, not.
    expect(adopted.text.split('\n').filter((line) => line.startsWith('- '))).toEqual([
      '- Review the change — role coder, player dev.coder; no result recorded',
      '- Implement the intent — role coder, player dev.coder; no result recorded',
    ]);
    expect(adopted.identifiers.sessions).toEqual(expect.arrayContaining([TARGET, SOURCE]));
    expect(render(record, TARGET2).text).toBe(
      'No step is recorded.\nThe steps before this run was resumed or adopted are not attributable: its adoption recorded no capture point.',
    );
  });

  // troubleshooting-8: a call id may start again, as after a restore; each
  // start is shown with its own prompt and the finish the record pairs with it.
  it.each([
    ['each with its own reply', true],
    ['the later as unfinished where the record holds no finish for it', false],
  ] as const)('troubleshooting-8: shows two starts of one call identifier each with its own texts, %s', (_name, finishedAgain) => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    const call = (prompt: string, finalText?: string) => {
      record.trace(r, 'player.call.started', { stateId: 'intent', roleId: 'coder', playerId: 'dev.coder', prompt }, 'player-1');
      if (finalText !== undefined) {
        record.trace(r, 'player.call.finished', { stateId: 'intent', roleId: 'coder', playerId: 'dev.coder', status: 'ok', finalText }, 'player-1');
      }
    };
    call('FIRST-PROMPT', 'FIRST-REPLY');
    call('SECOND-PROMPT', finishedAgain ? 'SECOND-REPLY' : undefined);
    const evidence = render(record, ROOT);
    const who = (n: number) => `  Player coder (dev.coder), exchange ${n}`;
    expect(evidence.text.split('\n')).toEqual([
      '- Implement the intent — role coder, player dev.coder, 2 exchanges; no result recorded',
      `${who(1)} prompt: "FIRST-PROMPT"`,
      `${who(1)} final text: "FIRST-REPLY"`,
      `${who(2)} prompt: "SECOND-PROMPT"`,
      finishedAgain ? `${who(2)} final text: "SECOND-REPLY"` : `${who(2)}: no finish recorded`,
    ]);
    expect(evidence.text.split('FIRST-REPLY')).toHaveLength(2);
    expect(evidence.quotable).toEqual(
      finishedAgain
        ? ['FIRST-PROMPT', 'FIRST-REPLY', 'SECOND-PROMPT', 'SECOND-REPLY']
        : ['FIRST-PROMPT', 'FIRST-REPLY', 'SECOND-PROMPT'],
    );
  });

  // troubleshooting-8: the failure cause given is the one the run stands
  // stopped on: its latest transition's, where that transition failed.
  it.each([
    ['gives no cause where a later transition went on from the failure', 'recovered'],
    ['gives the cause of a latest transition that failed with one', 'cause'],
    ['gives an empty failure where the latest transition failed with no cause', 'bare'],
    ['gives no cause where the run traced no transition', 'none'],
  ] as const)('troubleshooting-8: %s', (_name, variant) => {
    const record = new Record();
    const r = root(ROOT);
    record.start(r, DESCRIPTIONS);
    record.player(r, 'player-1', 'intent', 'coder', 'dev.coder');
    if (variant !== 'none') record.fail(r, 'intent', 'no-outcome');
    if (variant === 'recovered') {
      // Retried out of `failed`, the run went on and Boss stopped it later.
      record.trace(r, 'fsm.transition', { from: 'failed', to: 'intent', event: null, previousState: { stateId: 'failed' }, state: { stateId: 'intent' } });
      record.player(r, 'player-2', 'intent', 'coder', 'dev.coder');
    }
    if (variant === 'bare') {
      record.trace(r, 'fsm.transition', { from: 'intent', to: 'failed', event: null, previousState: { stateId: 'intent' }, state: { stateId: 'failed' }, lastError: { name: 'Error', message: 'boom' } });
    }
    const index = createRunRecordIndex();
    index.add({ entries: record.entries });
    expect(lastRecordedFailure(scopeRun(index, ROOT))).toEqual(
      {
        recovered: undefined,
        cause: { cause: { code: 'no-outcome', evidence: {} } },
        bare: {},
        none: undefined,
      }[variant],
    );
  });

  it('troubleshooting-8: gives no cause to an adopted run whose source failed and that went on from the failure', () => {
    const record = new Record();
    const s = root(SOURCE);
    record.start(s, DESCRIPTIONS);
    record.player(s, 'player-1', 'intent', 'coder', 'dev.coder');
    record.fail(s, 'intent', 'no-outcome');
    const t = root(TARGET);
    record.start(t, DESCRIPTIONS, { sourceSessionId: SOURCE, sourceGenerationId: SOURCE, sourceSequence: s.sequence });
    const failure = () => {
      const index = createRunRecordIndex();
      index.add({ entries: record.entries });
      return lastRecordedFailure(scopeRun(index, TARGET));
    };
    // Before the adopter traced a transition, the run stands on the source's failure.
    expect(failure()).toEqual({ cause: { code: 'no-outcome', evidence: {} } });
    record.trace(t, 'fsm.transition', { from: 'failed', to: 'intent', event: null, previousState: { stateId: 'failed' }, state: { stateId: 'intent' } });
    expect(failure()).toBeUndefined();
  });

  it('lists the roots with their ordinals and last settlements, excluding the Captain\'s own, and reaches the latest ended short of success', () => {
    const record = new Record();
    const captain = root(uuid(50), 'captain');
    record.start(captain);
    const first = root(SOURCE);
    record.start(first, DESCRIPTIONS);
    record.trace(first, 'boss.input.received', { text: 'start it' });
    record.trace(first, 'boss.input.settled', { outcome: 'terminal', state: { stateId: 'done', status: 'done' }, terminal: { stateId: 'done', kind: 'success' }, stateId: 'done' });
    const second = root(TARGET);
    record.start(second, DESCRIPTIONS);
    record.fail(second, 'intent', 'no-outcome');
    record.trace(second, 'boss.input.settled', { outcome: 'quiescent', state: { stateId: 'failed', status: 'active' }, stateId: 'failed' });
    const adopter = root(TARGET2);
    record.start(adopter, DESCRIPTIONS, { sourceSessionId: TARGET, sourceGenerationId: TARGET, sourceSequence: 2 });
    record.trace(adopter, 'apply.finished', { actionId: 'retry', key: 'k', disposition: 'executed', run: { outcome: 'terminal', state: { stateId: 'gateFailed', status: 'done' }, terminal: { stateId: 'gateFailed', kind: 'failure' } } });
    const index = createRunRecordIndex();
    index.add({ entries: record.entries });
    const roots = recordRoots(index, (session) => session.playbookId === 'captain');
    expect(roots.map(({ sessionId, ordinal, adopted, lastSettlement, lastStateId }) => ({ sessionId, ordinal, adopted, lastSettlement, lastStateId }))).toEqual([
      { sessionId: SOURCE, ordinal: 1, adopted: false, lastSettlement: { outcome: 'terminal', terminalKind: 'success' }, lastStateId: 'done' },
      { sessionId: TARGET, ordinal: 2, adopted: true, lastSettlement: { outcome: 'quiescent' }, lastStateId: 'failed' },
      { sessionId: TARGET2, ordinal: 3, adopted: false, lastSettlement: { outcome: 'terminal', terminalKind: 'failure' }, lastStateId: 'gateFailed' },
    ]);
    // The success is not short of success; the adoption's source went on under its adopter.
    expect(endedRunWithinReach(roots)?.sessionId).toBe(TARGET2);
    expect(endedRunWithinReach(roots.slice(0, 2))).toBeUndefined();
    expect([...adoptionLineage(index, TARGET2)]).toEqual([TARGET2, TARGET]);
    expect(render(record, SOURCE).boss).toEqual(['start it']);
  });
});
