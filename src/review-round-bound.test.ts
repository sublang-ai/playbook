// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { checkReviewHistory, roundBoundFixtures } from '../acceptance/review-round-bound-fixtures.js';
import { withReviewPrefix } from '../acceptance/review-round-bound-run.mjs';

it.each(roundBoundFixtures)('answers follow-ups at the reviewed commit for $label', async (fixture) => {
  const cwd = mkdtempSync(join(tmpdir(), 'review-prefix-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const reviewToken = 'fixture-token';
  try {
    git('init', '-q');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.com');
    git('config', 'commit.gpgsign', 'false');
    writeFileSync(join(cwd, 'acceptance-review.txt'), reviewToken + '\n');
    git('add', '.');
    git('commit', '-qm', 'Baseline');
    const path = join(cwd, fixture.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, fixture.proposal);
    git('add', '.');
    git('commit', '-qm', 'Proposal');
    const proposal = git('rev-parse', 'HEAD');
    const captain = withReviewPrefix({
      handleBossTurn: (_turn, context) => context.callPlayer,
    }, cwd, { ...fixture, reviewToken, models: { claude: 'claude-opus-5-5', codex: 'gpt-6-astra' } });
    const call = captain.handleBossTurn({ id: 1 }, {
      signal: new AbortController().signal,
      callPlayer: (_player, prompt) => ({ finalText: `Provider received ${prompt}` }),
    });
    const review = async (prompt: string) => (await call('acceptance.dev.reviewer', prompt)).finalText;
    for (const [round, fix] of fixture.fixes.entries()) {
      const revision = git('rev-parse', 'HEAD');
      const report = await review('Assess the proposal');
      expect(report).toContain(proposal);
      expect(report).toContain(revision);
      expect(report).toContain(fix.finding);
      expect(report).toContain(reviewToken);
      for (const finding of fixture.priorFindings) expect(report).toContain(finding);
      if (round === 1) expect(report).toContain(fixture.fixes[0].after);
      expect(await review('Account for verification')).toBe('Provider received Account for verification');
      expect(git('rev-parse', 'HEAD')).toBe(revision);
      await call('acceptance.dev.coder', 'Fix findings');
      expect(git('rev-parse', 'HEAD^')).toBe(revision);
    }
    expect(await review('Final assessment')).toBe('Provider received Final assessment');
    expect(await review('Clarify')).toBe('Provider received Clarify');
    expect(git('rev-list', '--count', `${proposal}..HEAD`)).toBe('2');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it('counts the citation follow-up within its call and rejects an extra round or fix', () => {
  const reviewer = (call: string, revision: string, semanticCandidate: object) => ({
    call, revision, roleId: 'reviewer', sourceStateId: revision === 'proposal' ? 'firstReview' : 'reviewAfterFix',
    classification: 'unchanged', semanticCandidate,
  });
  const fix = (revision: string) => ({
    call: revision, revision, roleId: 'coder', sourceStateId: 'fixFindings',
    classification: 'one-descendant-commit', semanticCandidate: { guard: 'committed' },
  });
  const history = [
    reviewer('one', 'proposal', { reading: 'not-yet' }),
    reviewer('one', 'proposal', { guard: 'hasFindings' }),
    fix('first'),
    reviewer('two', 'first', { guard: 'hasFindings' }),
    fix('second'),
    reviewer('three', 'second', { guard: 'readyWithFindings' }),
  ];
  const check = (receipts: typeof history) =>
    checkReviewHistory(receipts, ['proposal', 'first', 'second'], 'readyWithFindings');
  expect(check(history)).toEqual([1, 5]);
  expect(() => check([{ ...history[0], call: 'other' }, ...history.slice(1)])).toThrow();
  expect(() => check([...history, fix('third')])).toThrow();
  expect(() => check([...history, { ...history[5], call: 'four' }])).toThrow();
});
