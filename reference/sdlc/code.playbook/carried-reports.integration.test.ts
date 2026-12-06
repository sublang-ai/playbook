// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// playbook-captain-66 and playbook-captain-98 (DR-062, DR-115): what replies
// carry about pre-existing changes a call's commits carried, and what counts
// as already reported, across the exchanges and turns of one real call. The
// shared factory runs a governed player step over a real worktree, the real
// reconciler checks each exchange, and the real Captain shell presents each
// reply under the durable session host; only the agents are scripted.

import { describe, expect, it } from 'vitest';
import {
  commitLine,
  commits,
  guard,
  notYet,
  withLedgerReports,
  type CaptainScript,
  type LedgerReportHarness,
  type PlayerScript,
} from './ledger-report-harness.js';

const T = 60_000;
const QUESTION = 'Which name should the file take?';
const CARRIED = 'carried changes the player did not make';
const respond = () => JSON.stringify({ action: 'respond', text: 'It stands as reported.' });
const noneCanFit = (account: string): CaptainScript => () =>
  JSON.stringify({ reading: 'none-can-fit', account });

/** CAPTAIN-65: the carried-change line of a receipt's commits. */
function carriedLine(
  commitIds: readonly string[],
  absorbed: readonly string[],
  altered: readonly string[] = [],
): string {
  const subject =
    commitIds.length === 1
      ? `The commit ${commitIds[0]} carried`
      : `The commits from ${commitIds[0]} to ${commitIds.at(-1)} carried`;
  const lists = [
    ...(absorbed.length === 0 ? [] : [`absorbed as found ${absorbed.join(', ')}`]),
    ...(altered.length === 0 ? [] : [`altered before committing ${altered.join(', ')}`]),
  ];
  return `${subject} changes the player did not make, which were uncommitted in the worktree before ${
    commitIds.length === 1 ? 'it' : 'them'
  }: ${lists.join('; ')}.`;
}

/** Every carried-change line in `reply`. */
const carriedLines = (reply: string) => reply.split('\n').filter((line) => line.includes(CARRIED));
/** Every marked commit line (`✓`/`~`) in `reply`. */
const marked = (reply: string) => reply.split('\n').filter((line) => /^[✓~] /.test(line));
/** How many replies of the session carry `line`, and how often in all. */
const told = (h: LedgerReportHarness, line: string) =>
  h.replies.reduce((sum, reply) => sum + reply.split(line).length - 1, 0);

/** One later turn of talk, whose reply carries what is still owed. */
async function laterReply(h: LedgerReportHarness): Promise<string> {
  const from = h.replies.length;
  const decide = h.decide;
  h.decide = respond;
  await h.turn('Where does it stand?');
  h.decide = decide;
  const replies = h.since(from);
  expect(replies).toHaveLength(1);
  return replies[0]!;
}

/** Boss's own uncommitted edit of a tracked file, made before the session opens. */
const bossEdits =
  (...paths: string[]) =>
  async (h: LedgerReportHarness) => {
    for (const path of paths) await h.file(path, `${path} as committed\n`);
    h.git('add', ...paths);
    h.git('commit', '-qm', 'tracked files');
    for (const path of paths) await h.file(path, `${path} as Boss edited it\n`);
  };

/** Boss's own untracked files, written before the session opens. */
const bossWrites =
  (...paths: string[]) =>
  async (h: LedgerReportHarness) => {
    for (const path of paths) await h.file(path, `${path} by Boss\n`);
  };

/** A player exchange that commits `paths` as they stand, replying `reply`. */
const commitsAsFound =
  (paths: readonly string[], reply = 'Committed the change.'): PlayerScript =>
  ({ git }) => {
    git('add', '--', ...paths);
    git('commit', '-qm', `commit ${paths.join(' ')}`);
    return reply;
  };

/** The open call's retry action. */
const retryOf = (h: LedgerReportHarness) =>
  h.controller.listRuntimeActions().find(({ id }) => id.startsWith('retry:'))!;

describe('pre-existing changes a real call carried (playbook-captain-66)', () => {
  it('names as altered the file an earlier exchange edited further, as absorbed the one never touched, and not the file it created, at the later exchange’s commit', async () => {
    await withLedgerReports({ prepare: bossEdits('p.txt', 'q.txt') }, async (h) => {
      h.players.push(
        async ({ file }) => {
          await file('p.txt', 'p.txt as Boss edited it\nand the player went on\n');
          await file('n.txt', 'new\n');
          return 'Edited p.txt and wrote n.txt; nothing is committed yet.';
        },
        ({ git }) => {
          git('add', '-A');
          git('commit', '-qm', 'everything');
          return 'Committed everything.';
        },
      );
      h.judges.push(notYet('Nothing is committed.', 'Commit the work and report.'), guard('committed'));
      expect((await h.turn('/flow edit p.txt and add n.txt')).snapshot.mode).toBe('chat');
      const commit = h.git('rev-parse', 'HEAD');
      expect(h.git('show', '--name-only', '--format=', commit).split('\n').sort()).toEqual(['n.txt', 'p.txt', 'q.txt']);
      const line = carriedLine([commit], ['q.txt'], ['p.txt']);
      expect(h.replies).toHaveLength(1);
      expect(carriedLines(h.replies[0]!)).toEqual([line]);
      // The commit's line comes first, then the change it carried.
      expect(h.replies[0]).toContain(`${commitLine([commit])}\n${line}`);
      expect(h.replies[0]).not.toContain('n.txt');
      expect(h.closingPrompts[0]).toContain(line);
      // Named once, alike across a restore.
      await h.reopen('continue');
      expect(carriedLines(await laterReply(h))).toEqual([]);
      expect(told(h, line)).toBe(1);
    });
  }, T);

  it.each([
    ['in one turn', false],
    ['the first parked open in an earlier turn', true],
  ] as const)(
    'names once, after the second exchange, a pre-existing edit the first committed beside work it left uncommitted (%s)',
    async (_label, parks) => {
      await withLedgerReports({ prepare: bossEdits('p.txt') }, async (h) => {
        const base = h.git('rev-parse', 'HEAD');
        h.players.push(
          async (exchange) => {
            await exchange.file('b.txt', 'b\n');
            return commitsAsFound(['p.txt'], 'Committed p.txt; b.txt is still in progress.')(exchange);
          },
          commits('b.txt', 'Committed b.txt too.'),
        );
        h.judges.push(
          parks ? noneCanFit('The reply fits no outcome.') : notYet('b.txt is not committed.', 'Commit b.txt and report.'),
          guard('committed'),
        );
        await h.turn('/flow commit p.txt and add b.txt');
        if (parks) {
          const first = h.git('rev-parse', 'HEAD');
          expect(h.replies).toHaveLength(1);
          expect(marked(h.replies[0]!)).toEqual([`✓ ${base} ⟶ ${first} ⎇ main`]);
          expect(carriedLines(h.replies[0]!)).toEqual([]);
          await h.reopen('continue');
          expect((await h.controller.submitRuntimeAction(retryOf(h).id)).snapshot.mode).toBe('chat');
        }
        const second = h.git('rev-parse', 'HEAD');
        const first = h.git('rev-parse', 'HEAD~1');
        const line = carriedLine([first, second], ['p.txt']);
        const last = h.replies.at(-1)!;
        expect(carriedLines(last)).toEqual([line]);
        expect(h.closingPrompts.at(-1)).toContain(line);
        expect(carriedLines(await laterReply(h))).toEqual([]);
        expect(told(h, CARRIED)).toBe(1);
      });
    },
    T,
  );

  it('names a pre-existing edit on the reply of the turn whose only exchange committed it and parked open, and not when a later turn finishes the call', async () => {
    await withLedgerReports({ prepare: bossEdits('p.txt') }, async (h) => {
      h.players.push(commitsAsFound(['p.txt'], 'Committed p.txt.'), () => 'The commit holds p.txt; done.');
      h.judges.push(noneCanFit('The reply fits no outcome.'), guard('committed'));
      const parked = await h.turn('/flow commit p.txt');
      expect(parked.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      const commit = h.git('rev-parse', 'HEAD');
      const line = carriedLine([commit], ['p.txt']);
      expect(h.replies).toHaveLength(1);
      expect(carriedLines(h.replies[0]!)).toEqual([line]);
      await h.reopen('continue');
      expect((await h.controller.submitRuntimeAction(retryOf(h).id)).snapshot.mode).toBe('chat');
      expect(h.playerPrompts).toHaveLength(2);
      expect(h.replies).toHaveLength(2);
      expect(carriedLines(h.replies[1]!)).toEqual([]);
      expect(h.closingPrompts[1]).not.toContain(CARRIED);
      expect(told(h, line)).toBe(1);
    });
  }, T);

  it.each([
    ['the second in a later turn', false],
    ['the first two in one turn', true],
  ] as const)(
    'names a pre-existing edit once across three exchanges, the second leaving unrelated work uncommitted (%s)',
    async (_label, together) => {
      await withLedgerReports(
        { prepare: bossEdits('p.txt'), steps: [{ id: 'work', question: 'deferred' }] },
        async (h) => {
          h.players.push(
            commitsAsFound(['p.txt'], together ? 'Committed p.txt; u.txt is next.' : QUESTION),
            async ({ file }) => {
              await file('u.txt', 'unrelated\n');
              return together ? QUESTION : 'Wrote u.txt; not committed yet.';
            },
            commits('u.txt', 'Committed u.txt.'),
          );
          h.judges.push(
            together ? notYet('u.txt is not made.', 'Make u.txt and report.') : guard('needsBossReply'),
            together ? guard('needsBossReply') : notYet('u.txt is not committed.', 'Commit u.txt and report.'),
            guard('committed'),
          );
          expect((await h.turn('/flow commit p.txt and add u.txt')).snapshot.mode).toBe('engaged.parked');
          const first = h.git('rev-parse', 'HEAD');
          const line = carriedLine([first], ['p.txt']);
          expect(h.replies).toHaveLength(1);
          expect(h.playerPrompts).toHaveLength(together ? 2 : 1);
          if (together) expect(h.git('status', '--porcelain', '--', 'u.txt')).toBe('?? u.txt');
          // The first reply, after the first exchange or the first two.
          expect(carriedLines(h.replies[0]!)).toEqual([line]);
          await h.reopen('continue');
          // Boss's answer is the next exchange; where the second exchange had
          // not yet run, it leaves u.txt uncommitted and a follow-up finishes.
          expect((await h.turn('Name it u.txt.')).snapshot.mode).toBe('chat');
          expect(h.playerPrompts).toHaveLength(3);
          const second = h.git('rev-parse', 'HEAD');
          expect(second).not.toBe(first);
          expect(h.replies).toHaveLength(2);
          expect(carriedLines(h.replies[1]!)).toEqual([]);
          expect(marked(h.replies[1]!)).toEqual([commitLine([second])]);
          expect(carriedLines(await laterReply(h))).toEqual([]);
          expect(told(h, CARRIED)).toBe(1);
        },
      );
    },
    T,
  );

  it('names an untracked file a first exchange committed, a second file alone after a second exchange took the first out of the tree, and none after a third committed the first again', async () => {
    await withLedgerReports(
      { prepare: bossWrites('u1.txt', 'u2.txt'), steps: [{ id: 'work', question: 'deferred' }] },
      async (h) => {
        h.players.push(
          commitsAsFound(['u1.txt'], QUESTION),
          ({ git }) => {
            git('rm', '-q', '--cached', 'u1.txt');
            git('add', 'u2.txt');
            git('commit', '-qm', 'swap');
            return 'Which one should stay?';
          },
          commitsAsFound(['u1.txt'], 'Committed u1.txt again.'),
        );
        h.judges.push(guard('needsBossReply'), guard('needsBossReply'), guard('committed'));
        expect((await h.turn('/flow commit u1.txt')).snapshot.mode).toBe('engaged.parked');
        const c1 = h.git('rev-parse', 'HEAD');
        expect(carriedLines(h.replies[0]!)).toEqual([carriedLine([c1], ['u1.txt'])]);
        await h.reopen('continue');
        expect((await h.turn('Take u2.txt in instead.')).snapshot.mode).toBe('engaged.parked');
        const c2 = h.git('rev-parse', 'HEAD');
        // u1.txt left the tree but stayed in the worktree as Boss wrote it.
        expect(h.git('ls-tree', '--name-only', c2).split('\n')).not.toContain('u1.txt');
        expect(h.git('status', '--porcelain', '--', 'u1.txt')).toBe('?? u1.txt');
        expect(h.replies).toHaveLength(2);
        expect(carriedLines(h.replies[1]!)).toEqual([carriedLine([c1, c2], ['u2.txt'])]);
        await h.reopen('continue');
        expect((await h.turn('Keep both.')).snapshot.mode).toBe('chat');
        const c3 = h.git('rev-parse', 'HEAD');
        expect(h.git('ls-tree', '--name-only', c3).split('\n')).toContain('u1.txt');
        expect(h.replies).toHaveLength(3);
        expect(carriedLines(h.replies[2]!)).toEqual([]);
        expect(marked(h.replies[2]!)).toEqual([commitLine([c3])]);
        expect(carriedLines(await laterReply(h))).toEqual([]);
        expect(told(h, CARRIED)).toBe(2);
      },
    );
  }, T);

  it('names a pre-existing edit on the first reply alone where the call parked when its judge failed and the saved result was assessed later', async () => {
    await withLedgerReports({ prepare: bossEdits('p.txt') }, async (h) => {
      h.players.push(commitsAsFound(['p.txt'], 'Committed p.txt.'));
      h.judges.push(() => {
        throw new Error('assessment network interruption');
      });
      const parked = await h.turn('/flow commit p.txt');
      expect(parked.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      const commit = h.git('rev-parse', 'HEAD');
      const line = carriedLine([commit], ['p.txt']);
      expect(carriedLines(h.replies[0]!)).toEqual([line]);
      await h.reopen('continue');
      expect(h.controller.listRuntimeActions().map(({ id }) => id)).toContain('retry:adjudication');
      h.judges.push(guard('committed'));
      expect((await h.controller.submitRuntimeAction('retry:adjudication')).snapshot.mode).toBe('chat');
      // The saved result was assessed: no player ran again.
      expect(h.playerPrompts).toHaveLength(1);
      expect(carriedLines(h.replies[1]!)).toEqual([]);
      expect(carriedLines(await laterReply(h))).toEqual([]);
      expect(told(h, line)).toBe(1);
    });
  }, T);

  it('names no untracked file as carried where a later exchange moved HEAD onto an existing commit tracking it and failed its check', async () => {
    await withLedgerReports(
      {
        prepare: async (h) => {
          // An existing commit, descending from the baseline, that tracks
          // u.txt exactly as Boss then writes it untracked on main.
          h.git('checkout', '-qb', 'side');
          await h.file('u.txt', 'u.txt by Boss\n');
          h.git('add', 'u.txt');
          h.git('commit', '-qm', 'side tracks u.txt');
          h.git('checkout', '-q', 'main');
          await h.file('u.txt', 'u.txt by Boss\n');
        },
      },
      async (h) => {
        const side = h.git('rev-parse', 'side');
        h.players.push(commits('a.txt', 'Committed a.txt; checking the result.'), ({ git }) => {
          git('reset', '-q', '--hard', side);
          return 'Committed the change.';
        });
        h.judges.push(notYet('The result is not checked.', 'Check the result and report.'));
        await h.turn('/flow make a.txt');
        expect(h.git('rev-parse', 'HEAD')).toBe(side);
        const ledger: any = (await h.controller.read())?.effectLedger;
        expect(ledger.boundaries).toHaveLength(2);
        expect(ledger.boundaries[1].check).toBe('failed');
        // The call's cumulative receipt would show u.txt absorbed by `side`;
        // the refused movement proves no carried path.
        expect(ledger.boundaries[1].callReceipt?.preExisting?.absorbed ?? []).toContain('u.txt');
        expect(h.replies.at(-1)).toContain('Repository-effect evidence:');
        expect(await laterReply(h)).toContain('Repository-effect evidence:');
        for (const reply of h.replies) {
          expect(carriedLines(reply)).toEqual([]);
          expect(reply).not.toContain('absorbed as found');
        }
        for (const prompt of h.closingPrompts) expect(prompt).not.toContain(CARRIED);
      },
    );
  }, T);

  it('names the paths of a receipt listing two new commits once, against the range from the older to the newer', async () => {
    await withLedgerReports({ prepare: bossEdits('p.txt') }, async (h) => {
      h.players.push(async (exchange) => {
        await commitsAsFound(['p.txt'])(exchange);
        return commits('a.txt', 'Committed p.txt and a.txt.')(exchange);
      });
      h.judges.push(guard('committed'));
      expect((await h.turn('/flow commit p.txt and add a.txt')).snapshot.mode).toBe('chat');
      const second = h.git('rev-parse', 'HEAD');
      const first = h.git('rev-parse', 'HEAD~1');
      const line = carriedLine([first, second], ['p.txt']);
      expect(marked(h.replies[0]!)).toEqual([commitLine([first, second])]);
      expect(carriedLines(h.replies[0]!)).toEqual([line]);
      await h.reopen('continue');
      expect(carriedLines(await laterReply(h))).toEqual([]);
      expect(told(h, CARRIED)).toBe(1);
    });
  }, T);

  it('puts no carried-change fact into the run result', async () => {
    await withLedgerReports({ prepare: bossEdits('p.txt') }, async (h) => {
      h.players.push(commitsAsFound(['p.txt'], 'Committed p.txt.'));
      h.judges.push(guard('committed'));
      const settled = await h.turn('/flow commit p.txt');
      expect(settled.snapshot.mode).toBe('chat');
      const commit = h.git('rev-parse', 'HEAD');
      const line = carriedLine([commit], ['p.txt']);
      expect(carriedLines(h.replies[0]!)).toEqual([line]);
      expect(h.closingPrompts[0]).toContain(line);
      const record: any = await h.controller.read();
      // The journaled reply is the fact's one appearance in the record: no
      // outcome, action or handoff record, which carry the run result, holds it.
      const holding = record.snapshot.journal.filter((entry: any) => JSON.stringify(entry).includes(CARRIED));
      expect(holding.map(({ kind }: any) => kind)).toEqual(['reply']);
      const outcomes = record.snapshot.journal.filter(({ kind }: any) => kind === 'outcome');
      expect(outcomes.length).toBeGreaterThan(0);
      expect(JSON.stringify(record.unresolvedEffects ?? [])).not.toContain(CARRIED);
      const { journal: _journal, ...rest } = record.snapshot;
      expect(JSON.stringify(rest)).not.toContain(CARRIED);
    });
  }, T);
});

describe('a carried file whose first reply was cancelled (playbook-captain-98)', () => {
  it('names the file against the first commit on the next reply shown after a second exchange took it out of the tree, and on none after it', async () => {
    await withLedgerReports(
      { prepare: bossWrites('u1.txt'), steps: [{ id: 'work', question: 'deferred' }] },
      async (h) => {
        h.players.push(commitsAsFound(['u1.txt'], QUESTION), ({ git }) => {
          git('rm', '-q', '--cached', 'u1.txt');
          git('commit', '-qm', 'untrack u1.txt');
          return 'Took u1.txt out of the tree.';
        });
        h.judges.push(guard('needsBossReply'), guard('committed'));
        h.cancelNextReply = true;
        await h.turn('/flow commit u1.txt').catch(() => undefined);
        const c1 = h.git('rev-parse', 'HEAD');
        const line = carriedLine([c1], ['u1.txt']);
        expect(h.replies).toHaveLength(1);
        expect((await h.controller.read())?.snapshot.reportedEvidence).toEqual({ boundaries: [], operations: [], named: [] });
        await h.reopen('continue');
        expect((await h.turn('Leave it untracked.')).snapshot.mode).toBe('chat');
        const c2 = h.git('rev-parse', 'HEAD');
        expect(h.git('status', '--porcelain', '--', 'u1.txt')).toBe('?? u1.txt');
        expect(h.replies).toHaveLength(2);
        expect(carriedLines(h.replies[1]!)).toEqual([line]);
        expect(marked(h.replies[1]!)).toEqual([commitLine([c1]), commitLine([c2])]);
        expect(h.replies[1]).toContain(`${commitLine([c1])}\n${line}`);
        await h.reopen('continue');
        expect(carriedLines(await laterReply(h))).toEqual([]);
        expect(told(h, line)).toBe(2);
      },
    );
  }, T);
});
