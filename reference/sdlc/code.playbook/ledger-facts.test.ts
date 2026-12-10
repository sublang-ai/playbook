// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { describe, expect, it } from 'vitest';
import type {
  JsonValue,
  PlaybookDeliveryRecord,
  PlaybookEffectBoundary,
  PlaybookEffectLedger,
  PlaybookEffectLogicalOperation,
  PlaybookRepositoryReceipt,
} from '../../../src/runtime.js';
import {
  addReportedEvidence,
  assertReportedEvidence,
  emptyReportedEvidence,
  isReportedEvidence,
  latestCommitsLine,
  legacyReportedEvidence,
  projectDelivery,
  readLedgerFacts,
  renderDelivery,
} from './ledger-facts.js';

// DR-115: the facts the effect ledger proves, read from hand-built ledgers
// for every evidence row of CAPTAIN-83 and every bullet of CAPTAIN-65.

const oid = (seed: string) => seed.repeat(40 / seed.length);
const BASE = oid('a');
const C1 = oid('c1');
const C2 = oid('c2');
const C3 = oid('c3');
const BRANCH = 'feature/work';
const uuid = (n: number) => `9a000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** `projection` holds the worktree's uncommitted entries; none by default. */
const observation = (head: string, branch?: string, projection: Record<string, JsonValue> = {}) => ({
  worktree: '/w',
  gitDir: '/w/.git',
  head,
  ...(branch === undefined ? {} : { branch }),
  projection,
  projectionDigest: 'sha256:00',
});
/** An after observation's projection holding work left uncommitted. */
const UNCOMMITTED = { 'notes.txt': { kind: 'file', digest: 'sha256:11' } };

function commitReceipt(
  baseHead: string,
  commits: readonly string[],
  options: { branch?: string; absorbed?: string[]; altered?: string[] } = {},
): PlaybookRepositoryReceipt {
  const after = observation(commits.at(-1)!, options.branch);
  const absorbed = options.absorbed ?? [];
  const altered = options.altered ?? [];
  return {
    classification: 'one-descendant-commit',
    baseline: observation(baseHead),
    after,
    commitOid: commits.at(-1)!,
    ...(commits.length > 1 ? { commits } : {}),
    ...(absorbed.length + altered.length > 0
      ? { preExisting: { absorbed, altered, lost: [] } }
      : {}),
  };
}

function otherReceipt(
  classification: PlaybookRepositoryReceipt['classification'],
  baseHead: string,
  afterHead: string,
  branch?: string,
  afterProjection?: Record<string, JsonValue>,
): PlaybookRepositoryReceipt {
  return {
    classification,
    baseline: observation(baseHead),
    after: observation(afterHead, branch, afterProjection),
  } as PlaybookRepositoryReceipt;
}

interface BoundaryInput {
  readonly id: number;
  readonly receipt?: PlaybookRepositoryReceipt;
  readonly check?: 'passed' | 'failed';
  readonly callReceipt?: PlaybookRepositoryReceipt;
  readonly namedCommit?: string;
  readonly operation?: number;
}

function ledger(
  boundaries: readonly BoundaryInput[],
  operations: readonly { id: number; boundaries: number[]; logicalReceipt?: PlaybookRepositoryReceipt }[] = [],
): PlaybookEffectLedger {
  return {
    schemaVersion: 1,
    revision: 1,
    boundaries: boundaries.map((input, index): PlaybookEffectBoundary => ({
      sequence: index + 1,
      boundaryId: uuid(input.id),
      attemptId: uuid(900),
      attemptNumber: 1,
      playbookId: 'code',
      runtimeSessionId: uuid(901),
      turnId: 1,
      callId: `code:coder:${input.id}`,
      roleId: 'coder',
      sourceStateId: 'working',
      sourceOutcomeSchema: {},
      dispositions: ['one-descendant-commit'],
      canonicalWorktree: { worktree: '/w', gitDir: '/w/.git' },
      baseline: input.receipt?.baseline ?? observation(BASE),
      ...(input.receipt?.after === undefined ? {} : { after: input.receipt.after }),
      ...(input.receipt === undefined ? {} : { physicalReceipt: input.receipt }),
      ...(input.check === undefined ? {} : { check: input.check }),
      ...(input.callReceipt === undefined ? {} : { callReceipt: input.callReceipt }),
      ...(input.namedCommit === undefined ? {} : { namedCommit: input.namedCommit }),
      ...(input.operation === undefined ? {} : { logicalOperationId: uuid(input.operation) }),
      correctionBudget: { limit: 1, spent: false },
    })),
    logicalOperations: operations.map((operation, index): PlaybookEffectLogicalOperation => ({
      sequence: index + 1,
      operationId: uuid(operation.id),
      playbookId: 'code',
      runtimeSessionId: uuid(901),
      boundaryIds: operation.boundaries.map(uuid),
      originalBaseline: observation(BASE),
      checkpointRestorationEligible: false,
      ...(operation.logicalReceipt === undefined ? {} : { logicalReceipt: operation.logicalReceipt }),
    })),
  };
}

const view = (value: PlaybookEffectLedger) =>
  readLedgerFacts(value).map(({ evidence, kind, line, statement }) => ({
    evidence: `${evidence.kind}:${evidence.id}`,
    kind,
    line,
    statement,
  }));

describe('commit facts (CAPTAIN-83)', () => {
  it('states a checked boundary\'s one commit with its branch, and without one where none is named', () => {
    expect(view(ledger([{ id: 1, receipt: commitReceipt(BASE, [C1], { branch: BRANCH }), check: 'passed' }]))).toEqual([
      {
        evidence: `boundaries:${uuid(1)}`,
        kind: 'commit',
        line: `✓ ${C1} ⎇ ${BRANCH}`,
        statement: `The step made one new commit, ${C1}, on branch ${BRANCH}.`,
      },
    ]);
    expect(view(ledger([{ id: 1, receipt: commitReceipt(BASE, [C1]), check: 'failed' }]))).toEqual([
      expect.objectContaining({ line: `✓ ${C1}`, statement: `The step made one new commit, ${C1}.` }),
    ]);
  });

  it('states several commits oldest first, at most 24 in a line or a statement', () => {
    expect(view(ledger([{ id: 1, receipt: commitReceipt(BASE, [C1, C2], { branch: BRANCH }), check: 'passed' }]))).toEqual([
      expect.objectContaining({
        line: `✓ ${C1} · ${C2} ⎇ ${BRANCH}`,
        statement: `The step made 2 new commits on branch ${BRANCH}, oldest first: ${C1}, ${C2}.`,
      }),
    ]);
    const many = Array.from({ length: 26 }, (_, index) => index.toString(16).padStart(2, '0').repeat(20));
    const [fact] = readLedgerFacts(ledger([{ id: 1, receipt: commitReceipt(BASE, many), check: 'passed' }]));
    expect(fact!.line).toBe(`✓ ${many.slice(0, 24).join(' · ')} · +2`);
    expect(fact!.statement).toBe(`The step made 26 new commits, oldest first: ${many.slice(0, 24).join(', ')}, … and 2 more.`);
  });

  it('states commits a boundary recorded no check for as gained, their maker not shown', () => {
    expect(view(ledger([{ id: 1, receipt: commitReceipt(BASE, [C1], { branch: BRANCH }) }]))).toEqual([
      expect.objectContaining({
        line: `~ ${C1} ⎇ ${BRANCH}`,
        statement: `The repository gained one new commit, ${C1} on branch ${BRANCH}, after the step started; its record does not show who made it.`,
      }),
    ]);
    expect(view(ledger([{ id: 1, receipt: commitReceipt(BASE, [C1, C2]) }]))).toEqual([
      expect.objectContaining({
        line: `~ ${C1} · ${C2}`,
        statement: `The repository gained 2 new commits after the step started, oldest first: ${C1}, ${C2}; its record does not show who made them.`,
      }),
    ]);
  });

  it('states only the movement of a checked boundary that committed beside uncommitted work, and nothing for a refused or unjudged one', () => {
    const moved = otherReceipt('observation-ambiguous', BASE, C1, BRANCH, UNCOMMITTED);
    expect(view(ledger([{ id: 1, receipt: moved, check: 'passed' }]))).toEqual([
      {
        evidence: `boundaries:${uuid(1)}`,
        kind: 'commit',
        line: `✓ ${BASE} ⟶ ${C1} ⎇ ${BRANCH}`,
        statement: `The step moved HEAD from ${BASE} to ${C1} on branch ${BRANCH} and left changes uncommitted.`,
      },
    ]);
    expect(view(ledger([{ id: 1, receipt: moved, check: 'failed' }]))).toEqual([]);
    expect(view(ledger([{ id: 1, receipt: moved }]))).toEqual([]);
    expect(view(ledger([{ id: 1, receipt: otherReceipt('rewritten-or-non-descendant', BASE, C3), check: 'failed' }]))).toEqual([]);
    expect(view(ledger([{ id: 1, receipt: otherReceipt('unchanged', BASE, BASE), check: 'passed' }]))).toEqual([]);
    expect(view(ledger([{ id: 1, receipt: otherReceipt('worktree-only-change', BASE, BASE), check: 'passed' }]))).toEqual([]);
  });

  it('states a movement of HEAD as leaving changes uncommitted only where its after observation holds any, and lists no commit for it', () => {
    const facts = (projection: Record<string, JsonValue>, named = true) =>
      readLedgerFacts(ledger([{ id: 1, receipt: otherReceipt('observation-ambiguous', BASE, C1, named ? BRANCH : undefined, projection), check: 'passed' }]));
    const [clean] = facts({});
    expect(clean).toEqual({
      evidence: { kind: 'boundaries', id: uuid(1) },
      kind: 'commit',
      line: `✓ ${BASE} ⟶ ${C1} ⎇ ${BRANCH}`,
      statement: `The step moved HEAD from ${BASE} to ${C1} on branch ${BRANCH}.`,
    });
    expect(clean!.commits).toBeUndefined();
    expect(facts({}, false)[0]!.statement).toBe(`The step moved HEAD from ${BASE} to ${C1}.`);
    const [left] = facts(UNCOMMITTED);
    expect(left!.line).toBe(clean!.line);
    expect(left!.statement).toBe(`The step moved HEAD from ${BASE} to ${C1} on branch ${BRANCH} and left changes uncommitted.`);
    expect(left!.commits).toBeUndefined();
    expect(facts(UNCOMMITTED, false)[0]!.statement).toBe(`The step moved HEAD from ${BASE} to ${C1} and left changes uncommitted.`);
  });

  it('names a call\'s commits once, by the earliest exchange whose receipts prove them, its later commits by the first callReceipt that proves them', () => {
    // First exchange: a commit beside uncommitted work, a movement only.
    // Second: commits the rest; its callReceipt proves both commits.
    const facts = view(
      ledger(
        [
          { id: 1, receipt: otherReceipt('observation-ambiguous', BASE, C1, BRANCH), check: 'passed', operation: 10 },
          {
            id: 2,
            receipt: commitReceipt(C1, [C2], { branch: BRANCH }),
            check: 'passed',
            callReceipt: commitReceipt(BASE, [C1, C2], { branch: BRANCH }),
            operation: 10,
          },
        ],
        [{ id: 10, boundaries: [1, 2], logicalReceipt: commitReceipt(BASE, [C1, C2], { branch: BRANCH }) }],
      ),
    );
    expect(facts.map(({ line }) => line)).toEqual([
      `✓ ${BASE} ⟶ ${C1} ⎇ ${BRANCH}`,
      `✓ ${C1} · ${C2} ⎇ ${BRANCH}`,
    ]);
    // A call whose first exchange commits names only the later commit next.
    expect(
      view(
        ledger(
          [
            { id: 1, receipt: commitReceipt(BASE, [C1]), check: 'passed', operation: 10 },
            { id: 2, receipt: commitReceipt(C1, [C2]), check: 'passed', callReceipt: commitReceipt(BASE, [C1, C2]), operation: 10 },
            { id: 3, receipt: otherReceipt('unchanged', C2, C2), check: 'passed', callReceipt: commitReceipt(BASE, [C1, C2]), operation: 10 },
          ],
          [{ id: 10, boundaries: [1, 2, 3], logicalReceipt: commitReceipt(BASE, [C1, C2]) }],
        ),
      ).map(({ line }) => line),
    ).toEqual([`✓ ${C1}`, `✓ ${C2}`]);
  });

  it('reads no callReceipt where its boundary failed the check and its own receipt proves no commit', () => {
    expect(
      view(
        ledger(
          [
            { id: 1, receipt: otherReceipt('worktree-only-change', BASE, BASE), check: 'passed', operation: 10 },
            { id: 2, receipt: otherReceipt('rewritten-or-non-descendant', BASE, C3), check: 'failed', callReceipt: commitReceipt(BASE, [C3]), operation: 10 },
          ],
          [{ id: 10, boundaries: [1, 2] }],
        ),
      ),
    ).toEqual([]);
  });

  it('marks a call\'s commits gained where an earlier boundary of it records no check', () => {
    expect(
      view(
        ledger(
          [
            { id: 1, receipt: otherReceipt('worktree-only-change', BASE, BASE), check: 'passed', operation: 10 },
            { id: 2, receipt: otherReceipt('observation-ambiguous', BASE, C1), callReceipt: otherReceipt('observation-ambiguous', BASE, C1), operation: 10 },
            { id: 3, receipt: commitReceipt(C1, [C2]), check: 'passed', callReceipt: commitReceipt(BASE, [C1, C2]), operation: 10 },
          ],
          [{ id: 10, boundaries: [1, 2, 3] }],
        ),
      ).map(({ line }) => line),
    ).toEqual([`~ ${C1} · ${C2}`]);
  });

  it('states what a finished call of an earlier release proved beyond its boundaries, after its last boundary', () => {
    const facts = view(
      ledger(
        [
          { id: 1, receipt: otherReceipt('observation-ambiguous', BASE, C1, BRANCH), operation: 10 },
          { id: 2, receipt: commitReceipt(C1, [C2], { branch: BRANCH }), operation: 10 },
          { id: 3, receipt: commitReceipt(BASE, [C3]), check: 'passed' },
        ],
        [{ id: 10, boundaries: [1, 2], logicalReceipt: commitReceipt(BASE, [C1, C2], { branch: BRANCH }) }],
      ),
    );
    expect(facts.map(({ evidence, line }) => [evidence, line])).toEqual([
      [`boundaries:${uuid(2)}`, `~ ${C2} ⎇ ${BRANCH}`],
      [`operations:${uuid(10)}`, `~ ${C1} ⎇ ${BRANCH}`],
      [`boundaries:${uuid(3)}`, `✓ ${C3}`],
    ]);
  });

  it('states the commit a boundary named at HEAD under its own evidence, and reads no final text', () => {
    const atHead = otherReceipt('unchanged', C1, C1, BRANCH);
    expect(view(ledger([{ id: 1, receipt: atHead, check: 'passed', namedCommit: C1 }]))).toEqual([
      {
        evidence: `named:${uuid(1)}`,
        kind: 'commit',
        line: `✓ = ${C1} ⎇ ${BRANCH}`,
        statement: `The step made no new commit; it named ${C1}, already at HEAD on branch ${BRANCH}, as its work.`,
      },
    ]);
    // It names one commit, as the outline counts it.
    expect(readLedgerFacts(ledger([{ id: 1, receipt: atHead, check: 'passed', namedCommit: C1 }]))[0]!.commits).toEqual([C1]);
    expect(view(ledger([{ id: 1, receipt: atHead, check: 'passed' }]))).toEqual([]);
  });

  it('reads nothing from an incomplete boundary', () => {
    expect(view(ledger([{ id: 1 }]))).toEqual([]);
  });
});

describe('carried-change facts (CAPTAIN-65)', () => {
  it('names the commit, the absorbed and the altered paths, its statement being its line', () => {
    const [commit, carried] = readLedgerFacts(
      ledger([{ id: 1, receipt: commitReceipt(BASE, [C1], { absorbed: ['a.txt'], altered: ['b.md'] }), check: 'passed' }]),
    );
    expect(commit!.kind).toBe('commit');
    expect(carried).toEqual({
      evidence: { kind: 'boundaries', id: uuid(1) },
      kind: 'carried',
      line: `The commit ${C1} carried changes the player did not make, which were uncommitted in the worktree before it: absorbed as found a.txt; altered before committing b.md.`,
      statement: `The commit ${C1} carried changes the player did not make, which were uncommitted in the worktree before it: absorbed as found a.txt; altered before committing b.md.`,
    });
  });

  it('names the range of a receipt listing several commits, and at most 24 paths per list', () => {
    const paths = Array.from({ length: 27 }, (_, index) => `f${String(index).padStart(2, '0')}.txt`);
    const [, carried] = readLedgerFacts(
      ledger([{ id: 1, receipt: commitReceipt(BASE, [C1, C2], { absorbed: paths }), check: 'passed' }]),
    );
    expect(carried!.statement).toBe(
      `The commits from ${C1} to ${C2} carried changes the player did not make, which were uncommitted in the worktree before them: absorbed as found ${paths.slice(0, 24).join(', ')}, … and 3 more.`,
    );
  });

  it('names a path once for a call, by the earliest evidence, although a later exchange took it out of the tree again', () => {
    // First exchange commits one.txt; second commits its removal and two.txt;
    // third commits one.txt again.
    const facts = readLedgerFacts(
      ledger(
        [
          { id: 1, receipt: commitReceipt(BASE, [C1], { absorbed: ['one.txt'] }), check: 'passed', operation: 10 },
          { id: 2, receipt: commitReceipt(C1, [C2]), check: 'passed', callReceipt: commitReceipt(BASE, [C1, C2], { absorbed: ['two.txt'] }), operation: 10 },
          { id: 3, receipt: commitReceipt(C2, [C3]), check: 'passed', callReceipt: commitReceipt(BASE, [C1, C2, C3], { absorbed: ['one.txt', 'two.txt'] }), operation: 10 },
        ],
        [{ id: 10, boundaries: [1, 2, 3], logicalReceipt: commitReceipt(BASE, [C1, C2, C3], { absorbed: ['one.txt', 'two.txt'] }) }],
      ),
    ).filter(({ kind }) => kind === 'carried');
    expect(facts.map(({ evidence, statement }) => [evidence.id, statement])).toEqual([
      [uuid(1), `The commit ${C1} carried changes the player did not make, which were uncommitted in the worktree before it: absorbed as found one.txt.`],
      [uuid(2), `The commits from ${C1} to ${C2} carried changes the player did not make, which were uncommitted in the worktree before them: absorbed as found two.txt.`],
    ]);
  });

  it('reads no carried path where a later exchange failed its check without proving a commit itself', () => {
    expect(
      readLedgerFacts(
        ledger(
          [
            { id: 1, receipt: commitReceipt(BASE, [C1]), check: 'passed', operation: 10 },
            { id: 2, receipt: otherReceipt('rewritten-or-non-descendant', C1, C3), check: 'failed', callReceipt: commitReceipt(BASE, [C3], { absorbed: ['boss.txt'] }), operation: 10 },
          ],
          [{ id: 10, boundaries: [1, 2] }],
        ),
      ).filter(({ kind }) => kind === 'carried'),
    ).toEqual([]);
  });

  it('names at an earlier release\'s call completion what its exchanges did not', () => {
    const facts = readLedgerFacts(
      ledger(
        [
          { id: 1, receipt: commitReceipt(BASE, [C1], { absorbed: ['one.txt'] }), operation: 10 },
          { id: 2, receipt: commitReceipt(C1, [C2]), operation: 10 },
        ],
        [{ id: 10, boundaries: [1, 2], logicalReceipt: commitReceipt(BASE, [C1, C2], { absorbed: ['one.txt'], altered: ['two.md'] }) }],
      ),
    ).filter(({ kind }) => kind === 'carried');
    expect(facts.map(({ evidence, statement }) => [evidence.kind, statement])).toEqual([
      ['boundaries', `The commit ${C1} carried changes the player did not make, which were uncommitted in the worktree before it: absorbed as found one.txt.`],
      ['operations', `The commits from ${C1} to ${C2} carried changes the player did not make, which were uncommitted in the worktree before them: altered before committing two.md.`],
    ]);
  });

  it('orders each boundary\'s commit fact, then its carried-change fact, in boundary order', () => {
    const facts = readLedgerFacts(
      ledger([
        { id: 1, receipt: commitReceipt(BASE, [C1], { absorbed: ['boss.txt'] }), check: 'passed' },
        { id: 2, receipt: commitReceipt(C1, [C2]), check: 'passed' },
      ]),
    );
    expect(facts.map(({ evidence, kind }) => [evidence.id, kind])).toEqual([
      [uuid(1), 'commit'],
      [uuid(1), 'carried'],
      [uuid(2), 'commit'],
    ]);
  });
});

describe('boundaries a reader cannot place (troubleshooting-2)', () => {
  // One call of two exchanges: the first commits C1, the second C2, its
  // callReceipt proving both, and the call as a whole C1 to C3.
  const call = (second: PlaybookRepositoryReceipt) =>
    ledger(
      [
        { id: 1, receipt: commitReceipt(BASE, [C1], { branch: BRANCH }), check: 'passed', operation: 10 },
        { id: 2, receipt: second, check: 'passed', callReceipt: commitReceipt(BASE, [C1, C2], { branch: BRANCH }), operation: 10 },
      ],
      [{ id: 10, boundaries: [1, 2], logicalReceipt: commitReceipt(BASE, [C1, C2, C3], { branch: BRANCH }) }],
    );
  const lines = (value: PlaybookEffectLedger, unplaced?: ReadonlySet<string>) =>
    readLedgerFacts(value, unplaced).map(({ evidence, line }) => [`${evidence.kind}:${evidence.id}`, line]);

  it('reads every fact where no boundary is named, as with no second argument', () => {
    const value = call(commitReceipt(C1, [C2], { branch: BRANCH }));
    const all = [
      [`boundaries:${uuid(1)}`, `✓ ${C1} ⎇ ${BRANCH}`],
      [`boundaries:${uuid(2)}`, `✓ ${C2} ⎇ ${BRANCH}`],
      [`operations:${uuid(10)}`, `✓ ${C3} ⎇ ${BRANCH}`],
    ];
    expect(lines(value)).toEqual(all);
    expect(lines(value, new Set())).toEqual(all);
    expect(readLedgerFacts(value, new Set())).toEqual(readLedgerFacts(value));
  });

  it('states a later exchange\'s own commits while an earlier one is unplaced, and neither its callReceipt nor the call\'s own receipt', () => {
    expect(lines(call(commitReceipt(C1, [C2], { branch: BRANCH })), new Set([uuid(1)]))).toEqual([
      [`boundaries:${uuid(2)}`, `✓ ${C2} ⎇ ${BRANCH}`],
    ]);
  });

  it('states a later exchange\'s own movement of HEAD while an earlier one is unplaced, where its callReceipt would have proved commits', () => {
    const moved = otherReceipt('observation-ambiguous', C1, C2, BRANCH);
    expect(lines(call(moved), new Set([uuid(1)]))).toEqual([
      [`boundaries:${uuid(2)}`, `✓ ${C1} ⟶ ${C2} ⎇ ${BRANCH}`],
    ]);
    // Its after observation is clean: the statement claims the movement alone.
    const [fact] = readLedgerFacts(call(moved), new Set([uuid(1)]));
    expect(fact!.statement).toBe(`The step moved HEAD from ${C1} to ${C2} on branch ${BRANCH}.`);
    expect(fact!.commits).toBeUndefined();
    const [dirty] = readLedgerFacts(call(otherReceipt('observation-ambiguous', C1, C2, BRANCH, UNCOMMITTED)), new Set([uuid(1)]));
    expect(dirty!.statement).toBe(`The step moved HEAD from ${C1} to ${C2} on branch ${BRANCH} and left changes uncommitted.`);
    // Placed, its callReceipt names the call's later commit instead.
    expect(lines(call(moved))).toEqual([
      [`boundaries:${uuid(1)}`, `✓ ${C1} ⎇ ${BRANCH}`],
      [`boundaries:${uuid(2)}`, `✓ ${C2} ⎇ ${BRANCH}`],
      [`operations:${uuid(10)}`, `✓ ${C3} ⎇ ${BRANCH}`],
    ]);
  });

  it('states nothing for an unplaced boundary, the earlier exchanges still stating their own', () => {
    const value = call(commitReceipt(C1, [C2], { branch: BRANCH }));
    // The last exchange unplaced: neither its commits nor the call's own receipt.
    expect(lines(value, new Set([uuid(2)]))).toEqual([[`boundaries:${uuid(1)}`, `✓ ${C1} ⎇ ${BRANCH}`]]);
    expect(lines(value, new Set([uuid(1), uuid(2)]))).toEqual([]);
    const named = ledger([{ id: 3, receipt: otherReceipt('unchanged', C1, C1, BRANCH), check: 'passed', namedCommit: C1 }]);
    expect(lines(named)).toHaveLength(1);
    expect(lines(named, new Set([uuid(3)]))).toEqual([]);
  });
});

describe('delivery projection and rendering', () => {
  const rootSessionId = uuid(902);
  const command = '/dev';
  const project = (
    value: PlaybookEffectLedger,
    ids: readonly number[],
    milestones: PlaybookDeliveryRecord['milestones'] = [],
  ) => projectDelivery(rootSessionId, command, {
    scopeId: uuid(903),
    milestones,
    boundaryIds: ids.map(uuid),
  }, value);

  it('omits a projection without milestones or attributable commit proof', () => {
    const value = ledger([
      { id: 1, receipt: commitReceipt(BASE, [C1]), check: 'passed' },
      { id: 2, receipt: otherReceipt('observation-ambiguous', C1, C2), check: 'passed' },
      { id: 3 },
    ]);
    expect(projectDelivery(rootSessionId, command, undefined, value)).toBeUndefined();
    expect(project(value, [2, 3])).toBeUndefined();
    expect(project(value, [])).toBeUndefined();
  });

  it('requires every contributing boundary for call and logical receipts', () => {
    const value = ledger([
      { id: 1, receipt: otherReceipt('observation-ambiguous', BASE, C1), check: 'passed', operation: 10 },
      { id: 2, receipt: commitReceipt(C1, [C2]), check: 'passed', callReceipt: commitReceipt(BASE, [C1, C2]), operation: 10 },
      { id: 3, receipt: otherReceipt('observation-ambiguous', BASE, C3), operation: 20 },
      { id: 4, receipt: otherReceipt('unchanged', C3, C3, BRANCH), check: 'passed', operation: 20 },
    ], [
      { id: 10, boundaries: [1, 2] },
      { id: 20, boundaries: [3, 4], logicalReceipt: commitReceipt(BASE, [C3]) },
    ]);
    const own = { oid: C2, standing: 'made' };
    expect(project(value, [2, 4])?.commits).toEqual([own]);
    expect(project(value, [1, 3])).toBeUndefined();
    expect(project(value, [1, 2, 3, 4])?.commits).toEqual([
      { oid: C1, standing: 'made' },
      own,
      { oid: C3, standing: 'gained', branch: BRANCH },
    ]);
  });

  it('keeps the first exact commit tuple in receipt order independently of event reporting', () => {
    const receipt = commitReceipt(BASE, [C2], { branch: BRANCH });
    const value = ledger([
      { id: 1, receipt: commitReceipt(BASE, [C1, C2], { branch: BRANCH }), check: 'passed' },
      { id: 2, receipt, check: 'passed' },
      { id: 3, receipt },
      { id: 4, receipt: commitReceipt(BASE, [C2], { branch: 'other' }), check: 'passed' },
      { id: 5, receipt: otherReceipt('unchanged', C2, C2, BRANCH), check: 'passed', namedCommit: C2 },
      { id: 6, receipt: commitReceipt(BASE, [C2]), check: 'passed' },
    ]);
    const facts = readLedgerFacts(value);
    const reported = addReportedEvidence(emptyReportedEvidence(), facts.map(({ evidence }) => evidence));
    const projection = project(value, [6, 5, 4, 3, 2, 1]);
    expect(projection).toEqual({
      rootSessionId, command, complete: false, milestones: [],
      commits: [
        { oid: C1, standing: 'made', branch: BRANCH },
        { oid: C2, standing: 'made', branch: BRANCH },
        { oid: C2, standing: 'gained', branch: BRANCH },
        { oid: C2, standing: 'made', branch: 'other' },
        { oid: C2, standing: 'already-at', branch: BRANCH },
        { oid: C2, standing: 'made' },
      ],
    });
    expect(renderDelivery(projection!)).toEqual([
      `Commits /dev: made ${C1} ⎇ ${BRANCH} · made ${C2} ⎇ ${BRANCH} · gained ${C2} (maker unknown) ⎇ ${BRANCH} · made ${C2} ⎇ other · already at ${C2} ⎇ ${BRANCH} · made ${C2}`,
    ]);
    expect(readLedgerFacts(value)).toEqual(facts);
    expect(readLedgerFacts(value).every(({ evidence }) => isReportedEvidence(reported, evidence))).toBe(true);
  });

  it('keeps full proof and displays the latest complete milestone first within the list limits', () => {
    const identifiers = Array.from({ length: 10 }, (_, i) => ({ name: `id${i}`, value: `value${i}` }));
    const milestones = Array.from({ length: 7 }, (_, i) => ({
      key: `dev/milestone-${i}`,
      meaning: `Milestone ${i}`,
      complete: i < 2,
      identifiers: i === 1 ? identifiers : [{ name: 'step', value: String(i) }],
    }));
    const commits = Array.from({ length: 26 }, (_, i) => i.toString(16).padStart(40, '0'));
    const value = ledger([{ id: 1, receipt: commitReceipt(BASE, commits), check: 'passed' }]);
    const projection = project(value, [1], milestones)!;
    expect(projection.complete).toBe(true);
    expect(projection.milestones).toEqual(milestones);
    expect(projection.commits.map(({ oid }) => oid)).toEqual(commits);
    expect(renderDelivery(projection)).toEqual([
      `Delivered /dev: Milestone 1 · ${identifiers.slice(0, 8).map(({ name, value }) => `${name}=${value}`).join(' · ')} · +2 more`,
      'Progress /dev: Milestone 6 · step=6',
      'Progress /dev: Milestone 5 · step=5',
      'Progress /dev: Milestone 4 · step=4',
      '· +3 more',
      `Commits /dev: ${commits.slice(-8).map((oid) => `made ${oid}`).join(' · ')} · +18 more`,
    ]);
  });

  it('renders literal single-line fields bounded by Unicode scalar values', () => {
    const exact = '😀'.repeat(160);
    const rawBranch = `${exact}\u2029tail`;
    const otherBranch = `${exact}\u2029other`;
    const milestones = [{
      key: 'dev/pr',
      meaning: '*accepted*\t`PR`\nhead\rready\u2028now\u202e!',
      complete: false,
      identifiers: [{ name: 'pin\u007f', value: exact }, { name: 'other', value: '\ud800\u001b[31m' }],
    }];
    const value = ledger([
      { id: 1, receipt: commitReceipt(BASE, [C1], { branch: rawBranch }), check: 'passed' },
      { id: 2, receipt: commitReceipt(BASE, [C1], { branch: otherBranch }), check: 'passed' },
    ]);
    const projection = project(value, [1, 2], milestones)!;
    expect(projection.milestones).toEqual(milestones);
    expect(projection.commits.map(({ branch }) => branch)).toEqual([rawBranch, otherBranch]);
    expect(renderDelivery(projection)).toEqual([
      `Progress /dev: *accepted* \`PR\` head ready now ! · pin =${exact} · other=  [31m`,
      `Commits /dev: made ${C1} ⎇ ${exact}… · made ${C1} ⎇ ${exact}…`,
    ]);
    expect(renderDelivery(project(ledger([]), [], milestones)!)).toHaveLength(1);
  });
});

describe('a commit fact\'s latest commits (troubleshooting-2)', () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, index) => (index + 1).toString(16).padStart(2, '0').repeat(20));

  it('keeps the line where the count reaches the commits, and lists only the latest count oldest first otherwise', () => {
    const commits = many(10);
    const [fact] = readLedgerFacts(ledger([{ id: 1, receipt: commitReceipt(BASE, commits, { branch: BRANCH }), check: 'passed' }]));
    expect(fact!.commits).toEqual(commits);
    expect(latestCommitsLine(fact!, 10)).toBe(fact!.line);
    expect(latestCommitsLine(fact!, 11)).toBe(fact!.line);
    expect(latestCommitsLine(fact!, 8)).toBe(`✓ ${commits.slice(-8).join(' · ')} ⎇ ${BRANCH}`);
    expect(latestCommitsLine(fact!, 1)).toBe(`✓ ${commits.at(-1)} ⎇ ${BRANCH}`);
    const [gained] = readLedgerFacts(ledger([{ id: 1, receipt: commitReceipt(BASE, commits) }]));
    expect(latestCommitsLine(gained!, 2)).toBe(`~ ${commits.slice(-2).join(' · ')}`);
  });

  it('lists the latest count of a fact whose line is cut at the list limit', () => {
    const commits = many(30);
    const [fact] = readLedgerFacts(ledger([{ id: 1, receipt: commitReceipt(BASE, commits, { branch: BRANCH }), check: 'passed' }]));
    expect(fact!.line).toBe(`✓ ${commits.slice(0, 24).join(' · ')} · +6 ⎇ ${BRANCH}`);
    expect(latestCommitsLine(fact!, 8)).toBe(`✓ ${commits.slice(-8).join(' · ')} ⎇ ${BRANCH}`);
  });

  it('keeps the line of a fact that lists no commits', () => {
    const [moved] = readLedgerFacts(ledger([{ id: 1, receipt: otherReceipt('observation-ambiguous', BASE, C1, BRANCH), check: 'passed' }]));
    expect(moved!.commits).toBeUndefined();
    expect(latestCommitsLine(moved!, 1)).toBe(moved!.line);
  });
});

describe('reported evidence (CAPTAIN-41)', () => {
  const shared = ledger(
    [
      { id: 1, receipt: commitReceipt(BASE, [C1]), check: 'passed', operation: 1 },
      { id: 2, receipt: commitReceipt(C1, [C2]), check: 'passed', callReceipt: commitReceipt(BASE, [C1, C2]), operation: 1 },
      { id: 3, receipt: otherReceipt('unchanged', C2, C2), check: 'passed', namedCommit: C2 },
      { id: 4 },
    ],
    [{ id: 1, boundaries: [1, 2], logicalReceipt: commitReceipt(BASE, [C1, C2], { absorbed: ['x.txt'] }) }],
  );

  it('keeps kinds apart, so a boundary and an operation sharing one UUID are reported separately', () => {
    const reported = addReportedEvidence(emptyReportedEvidence(), [{ kind: 'boundaries', id: uuid(1) }]);
    expect(isReportedEvidence(reported, { kind: 'boundaries', id: uuid(1) })).toBe(true);
    expect(isReportedEvidence(reported, { kind: 'operations', id: uuid(1) })).toBe(false);
    expect(readLedgerFacts(shared).filter(({ evidence }) => !isReportedEvidence(reported, evidence)).map(({ evidence }) => evidence)).toEqual([
      { kind: 'boundaries', id: uuid(2) },
      { kind: 'operations', id: uuid(1) },
      { kind: 'named', id: uuid(3) },
    ]);
  });

  it('accepts only unique identities of complete evidence of its own kind', () => {
    expect(assertReportedEvidence({ boundaries: [uuid(1), uuid(3)], operations: [uuid(1)], named: [uuid(3)] }, shared)).toEqual({
      boundaries: [uuid(1), uuid(3)],
      operations: [uuid(1)],
      named: [uuid(3)],
    });
    for (const value of [
      { boundaries: [uuid(4)], operations: [], named: [] },
      { boundaries: [uuid(1), uuid(1)], operations: [], named: [] },
      { boundaries: [], operations: [uuid(2)], named: [] },
      { boundaries: [], operations: [], named: [uuid(1)] },
      { boundaries: [], operations: [] },
      { boundaries: [], operations: [], named: [], other: [] },
      [],
    ]) {
      expect(() => assertReportedEvidence(value, shared)).toThrow(TypeError);
    }
  });

  it('reads a legacy prefix as its complete operations and the boundaries of no operation or of one so read, naming no commit', () => {
    expect(legacyReportedEvidence(shared, 1)).toEqual({ boundaries: [], operations: [], named: [] });
    expect(legacyReportedEvidence(shared, 2)).toEqual({ boundaries: [uuid(1), uuid(2)], operations: [uuid(1)], named: [] });
    expect(legacyReportedEvidence(shared)).toEqual({ boundaries: [uuid(1), uuid(2), uuid(3)], operations: [uuid(1)], named: [] });
  });

  it('reads the same facts from the same ledger, before and after a copy', () => {
    expect(readLedgerFacts(structuredClone(shared))).toEqual(readLedgerFacts(shared));
  });
});
