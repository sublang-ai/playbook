// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// CAPTAIN-83, -85, -97, DR-115: what a reply and a closing-reply prompt carry
// about commits, across the exchanges and turns of one real call. The shared
// factory runs a governed player step over a real worktree, the real
// reconciler checks each exchange, and the real Captain shell presents each
// reply under the durable session host; only the agents are scripted.

import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  commitLine,
  commits,
  guard,
  notYet,
  withLedgerReports,
  type LedgerReportHarness,
} from './ledger-report-harness.js';

const T = 60_000;
const LOSS = fileURLToPath(new URL('./fixtures/ledger-report-loss.mjs', import.meta.url));

/**
 * Runs `scenario` of the loss fixture in a child process killed during its
 * last exchange, lets `between` act on the worktree while no process runs,
 * then opens the same session again here, as Boss's next launch does.
 */
async function afterProcessLoss(
  scenario: string,
  between: (git: (...args: string[]) => string, cwd: string) => Promise<void> | void,
  body: (h: LedgerReportHarness) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'playbook-ledger-loss-'));
  const sessionId = randomUUID();
  try {
    await expect(promisify(execFile)(process.execPath, [LOSS, root, sessionId, scenario])).rejects.toMatchObject({ signal: 'SIGKILL' });
    const cwd = join(root, 'repo');
    await between((...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim(), cwd);
    await withLedgerReports({ root, sessionId, mode: 'retry' }, body);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const QUESTION = 'Which name should the file take?';
const respond = () => JSON.stringify({ action: 'respond', text: 'It stands as reported.' });
/** Every marked commit line (`✓`/`~`) in `reply`. */
const marked = (reply: string) => reply.split('\n').filter((line) => /^[✓~] /.test(line));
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

describe('commit facts across one real call (playbook-captain-84)', () => {
  it('carries the commit of a call that commits in a clean worktree and asks Boss on the reply relaying the question, and on no later reply', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      h.players.push(commits('a.txt', QUESTION), () => 'Named it a.txt as asked.');
      h.judges.push(guard('needsBossReply'), guard('committed'));
      const asked = await h.turn('/flow make the file');
      expect(asked.snapshot.mode).toBe('engaged.parked');
      const commit = h.git('rev-parse', 'HEAD');
      expect(h.replies).toHaveLength(1);
      expect(marked(h.replies[0]!)).toEqual([commitLine([commit])]);
      // The relay adds no settlement fact of its own: the prompt reads the
      // commit's statement once.
      const statement = `The step made one new commit, ${commit}, on branch main.`;
      expect(h.closingPrompts[0]!.split(statement)).toHaveLength(2);

      expect((await h.turn('Keep the name a.txt.')).snapshot.mode).toBe('chat');
      expect(h.git('rev-parse', 'HEAD')).toBe(commit);
      expect(marked(h.replies[1]!)).toEqual([]);
      expect(h.closingPrompts[1]).not.toContain(commit);
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it('reports a commit followed in its call by an exchange that changes nothing and names it once, with no already-at line', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      let commit = '';
      h.players.push(commits('a.txt', 'Committed; verifying the result.'), ({ git }) => {
        commit = git('rev-parse', 'HEAD');
        return `Verified. The work is commit ${commit}.`;
      });
      h.judges.push(notYet('The result is not verified yet.', 'Verify the commit and report it.'), guard('committed'));
      expect((await h.turn('/flow make the file')).snapshot.mode).toBe('chat');
      expect(h.git('rev-parse', 'HEAD')).toBe(commit);
      expect(h.replies).toHaveLength(1);
      expect(marked(h.replies[0]!)).toEqual([commitLine([commit])]);
      expect(h.replies[0]).not.toContain('✓ =');
      expect(h.closingPrompts[0]).not.toContain('already at HEAD');
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it('reports the movement and both commits of a call that commits beside uncommitted work and then commits the rest, and nothing more at its completion', async () => {
    await withLedgerReports({}, async (h) => {
      const base = h.git('rev-parse', 'HEAD');
      h.players.push(
        async ({ git, file }) => {
          await file('a.txt', 'a\n');
          await file('b.txt', 'b\n');
          git('add', 'a.txt');
          git('commit', '-qm', 'a');
          return 'Committed a.txt; b.txt is still in progress.';
        },
        commits('b.txt', 'Committed b.txt too.'),
      );
      h.judges.push(notYet('b.txt is not committed.', 'Commit b.txt and report.'), guard('committed'));
      expect((await h.turn('/flow make both files')).snapshot.mode).toBe('chat');
      const second = h.git('rev-parse', 'HEAD');
      const first = h.git('rev-parse', 'HEAD~1');
      expect(h.replies).toHaveLength(1);
      expect(marked(h.replies[0]!)).toEqual([
        `✓ ${base} ⟶ ${first} ⎇ main`,
        commitLine([first, second]),
      ]);
      expect(h.closingPrompts[0]).toContain(
        `The step moved HEAD from ${base} to ${first} on branch main and left changes uncommitted.`,
      );
      expect(h.closingPrompts[0]).toContain(
        `The step made 2 new commits on branch main, oldest first: ${first}, ${second}.`,
      );
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it.each([
    ['names HEAD where the call declares an unchanged outcome, so the reconciler rejects the candidate', 'unchanged', true],
    ['only mentions HEAD', 'deferred', false],
  ] as const)('carries no already-at line for a step whose final text %s', async (_label, question, names) => {
    await withLedgerReports({ steps: [{ id: 'work', question }] }, async (h) => {
      const head = h.git('rev-parse', 'HEAD');
      const text = names
        ? `The work was already committed as ${head.slice(0, 7)}.`
        : 'The work is already at HEAD.';
      h.players.push(() => text, () => text);
      h.judges.push(guard('committed'), guard('committed'));
      await h.turn('/flow keep the commit');
      const report = h.replies.at(-1)!;
      expect(report).toContain('✕ commit-missing');
      expect(await laterReply(h)).not.toContain('✓ =');
      for (const reply of h.replies) {
        expect(reply).not.toContain('✓ =');
        expect(marked(reply)).toEqual([]);
      }
      for (const prompt of h.closingPrompts) expect(prompt).not.toContain('already at HEAD');
    });
  }, T);

  // The control of the case above: where the call declares no unchanged
  // outcome, the same text resolves the outcome and the line is carried once.
  it('carries the already-at line once where a step’s named HEAD resolves its commit outcome', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      const head = h.git('rev-parse', 'HEAD');
      h.players.push(() => `The work was already committed as ${head.slice(0, 7)}.`);
      h.judges.push(guard('committed'));
      expect((await h.turn('/flow keep the commit')).snapshot.mode).toBe('chat');
      expect(marked(h.replies[0]!)).toEqual([`✓ = ${head} ⎇ main`]);
      expect(h.closingPrompts[0]).toContain(
        `The step made no new commit; it named ${head}, already at HEAD on branch main, as its work.`,
      );
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it('carries the commit of a call that parks open on the first reply and nothing when it finishes in a later turn', async () => {
    await withLedgerReports({}, async (h) => {
      h.players.push(
        commits('a.txt', 'Committed; checking the result.'),
        () => {
          throw new Error('the player process stopped');
        },
        () => 'Checked: the commit holds the file.',
      );
      h.judges.push(notYet('The result is not checked.', 'Check the result and report.'), guard('committed'));
      const parked = await h.turn('/flow make the file');
      expect(parked.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      const commit = h.git('rev-parse', 'HEAD');
      expect(h.replies).toHaveLength(1);
      expect(marked(h.replies[0]!)).toEqual([commitLine([commit])]);
      expect(h.replies[0]!.indexOf(commitLine([commit]))).toBeLessThan(h.replies[0]!.indexOf('✕ '));
      const retry = h.controller.listRuntimeActions().find(({ id }) => id.startsWith('retry:'))!;
      expect((await h.controller.submitRuntimeAction(retry.id)).snapshot.mode).toBe('chat');
      expect(h.git('rev-parse', 'HEAD')).toBe(commit);
      expect(h.replies).toHaveLength(2);
      expect(marked(h.replies[1]!)).toEqual([]);
      expect(h.closingPrompts[1]).not.toContain(commit);
    });
  }, T);

  it('carries the commit of a call that parks open when its judge fails on the first reply, and nothing when the saved result is assessed later', async () => {
    await withLedgerReports({}, async (h) => {
      h.players.push(commits('a.txt', 'Committed the file.'));
      h.judges.push(() => {
        throw new Error('assessment network interruption');
      });
      const parked = await h.turn('/flow make the file');
      expect(parked.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      const commit = h.git('rev-parse', 'HEAD');
      expect(marked(h.replies[0]!)).toEqual([commitLine([commit])]);
      const ids = h.controller.listRuntimeActions().map(({ id }) => id);
      expect(ids).toContain('retry:adjudication');
      h.judges.push(guard('committed'));
      expect((await h.controller.submitRuntimeAction('retry:adjudication')).snapshot.mode).toBe('chat');
      // The saved result was assessed: no player ran again.
      expect(h.playerPrompts).toHaveLength(1);
      expect(marked(h.replies[1]!)).toEqual([]);
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it('carries the movement of a call that commits beside uncommitted work and asks Boss, and again after that reply is cancelled and a fresh directive leaves the wait', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      const base = h.git('rev-parse', 'HEAD');
      h.players.push(async ({ git, file }) => {
        await file('a.txt', 'a\n');
        await file('b.txt', 'b\n');
        git('add', 'a.txt');
        git('commit', '-qm', 'a');
        return QUESTION;
      });
      h.judges.push(guard('needsBossReply'));
      // The reply relaying the question is cancelled once emitted.
      h.cancelNextReply = true;
      await h.turn('/flow make both files').catch(() => undefined);
      const after = h.git('rev-parse', 'HEAD');
      const movement = `✓ ${base} ⟶ ${after} ⎇ main`;
      expect(h.replies).toHaveLength(1);
      expect(marked(h.replies[0]!)).toEqual([movement]);
      expect(h.closingPrompts[0]).toContain(
        `The step moved HEAD from ${base} to ${after} on branch main and left changes uncommitted.`,
      );
      expect((await h.controller.read())?.snapshot.reportedEvidence).toEqual({ boundaries: [], operations: [], named: [] });
      // A fresh directive leaves the wait; its reply carries the line again.
      h.classify = () => JSON.stringify({ type: 'START' });
      // playbook-runtime: the exit starts no player, clears the bound
      // question and enters unresolved reconciliation.
      await h.turn('Start over: make c.txt instead.');
      expect(h.playerPrompts).toHaveLength(1);
      expect(h.closingPrompts[1]).toContain('Pending Boss questions: none.');
      expect(h.replies).toHaveLength(2);
      expect(h.replies[1]).toContain('Repository-effect evidence:');
      expect(h.replies[1]!.indexOf(movement)).toBeLessThan(h.replies[1]!.indexOf('Repository-effect evidence:'));
      expect(marked(h.replies[1]!)).toEqual([movement]);
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it('carries the movement and both commits of a call whose later exchange tidies up and asks Boss, and neither again after Boss gives the run up', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      const base = h.git('rev-parse', 'HEAD');
      h.players.push(
        async ({ git, file }) => {
          for (const name of ['a.txt', 'b.txt']) {
            await file(name, `${name}\n`);
            git('add', name);
            git('commit', '-qm', name);
          }
          await file('scratch.txt', 'notes\n');
          return 'Committed a.txt and b.txt; scratch notes remain.';
        },
        ({ git }) => {
          git('clean', '-qf', '--', 'scratch.txt');
          return QUESTION;
        },
      );
      h.judges.push(notYet('Scratch notes are left uncommitted.', 'Tidy up and report.'), guard('needsBossReply'));
      const asked = await h.turn('/flow make the files');
      expect(asked.snapshot.mode).toBe('engaged.parked');
      const second = h.git('rev-parse', 'HEAD');
      const first = h.git('rev-parse', 'HEAD~1');
      const lines = [`✓ ${base} ⟶ ${second} ⎇ main`, commitLine([first, second])];
      expect(h.replies).toHaveLength(1);
      expect(marked(h.replies[0]!)).toEqual(lines);
      expect(h.closingPrompts[0]).toContain(QUESTION);
      const giveUp = h.controller.listShellActions()[0]!;
      await h.controller.submitShellAction(giveUp.id);
      expect(h.replies).toHaveLength(2);
      expect(marked(h.replies[1]!)).toEqual([]);
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it('carries both commits of a call whose two exchanges in one turn commit, the second asking Boss, after the relay is cancelled and the answer is refused over a changed repository', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      h.players.push(commits('a.txt', 'Committed a.txt; b.txt is next.'), commits('b.txt', QUESTION));
      h.judges.push(notYet('b.txt is not made yet.', 'Make b.txt and report.'), guard('needsBossReply'));
      h.cancelNextReply = true;
      await h.turn('/flow make the files').catch(() => undefined);
      const second = h.git('rev-parse', 'HEAD');
      const first = h.git('rev-parse', 'HEAD~1');
      const lines = [commitLine([first]), commitLine([second])];
      expect(h.replies).toHaveLength(1);
      expect(marked(h.replies[0]!)).toEqual(lines);
      // The repository changes before Boss answers, so the answer is refused.
      await h.file('c.txt', 'c\n');
      h.git('add', 'c.txt');
      h.git('commit', '-qm', 'someone else');
      await h.turn('Name it b.txt.');
      expect(h.playerPrompts).toHaveLength(2);
      expect(h.replies).toHaveLength(2);
      const refused = h.replies[1]!;
      expect(marked(refused)).toEqual(lines);
      expect(refused).toContain('Repository-effect evidence:');
      expect(refused.indexOf(lines[1]!)).toBeLessThan(refused.indexOf('Repository-effect evidence:'));
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it.each(['playbook-captain-84', 'playbook-captain-86'])('carries no line or statement for a call held after an exchange that moved HEAD back to its parent and left the changes staged (%s)', async () => {
    await withLedgerReports(
      {
        prepare: async (h) => {
          await h.file('second.txt', 'second\n');
          h.git('add', 'second.txt');
          h.git('commit', '-qm', 'second');
        },
      },
      async (h) => {
        const base = h.git('rev-parse', 'HEAD');
        const parent = h.git('rev-parse', 'HEAD~1');
        h.players.push(({ git }) => {
          git('reset', '-q', '--soft', 'HEAD~1');
          return 'Committed the change.';
        });
        h.judges.push(guard('committed'));
        await h.turn('/flow make the file');
        expect(h.git('rev-parse', 'HEAD')).toBe(parent);
        expect(h.git('diff', '--cached', '--name-only')).toBe('second.txt');
        const reply = h.replies.at(-1)!;
        // The unresolved-effect report alone reads the movement.
        expect(reply).toContain('Repository-effect evidence:');
        expect(reply).toContain(base);
        expect(marked(reply)).toEqual([]);
        expect(reply).not.toContain('⟶');
        const prompt = h.closingPrompts.at(-1)!;
        const facts = prompt.slice(prompt.indexOf('Outcome report facts (verbatim):'), prompt.indexOf('Resulting leaf state:'));
        expect(facts).not.toMatch(/The step (moved HEAD|made)|The repository gained/);
        expect(marked(await laterReply(h))).toEqual([]);
      },
    );
  }, T);

  it('tells what a call an earlier release ran and completed proved, its boundary’s commit and then its operation’s, once each', async () => {
    await withLedgerReports({}, async (h) => {
      // An earlier release stored no check and no call receipt: the ledger is
      // written without them while this process's runtime still reads them.
      const kept = new Map<string, Record<string, unknown>>();
      const strip = (boundary: any) => {
        const { check, callReceipt, ...rest } = boundary;
        return { rest, dropped: { ...(check === undefined ? {} : { check }), ...(callReceipt === undefined ? {} : { callReceipt }) } };
      };
      h.ledgerCommands = (commands: any[]) =>
        commands.map((command) =>
          command.kind !== 'replace-boundaries'
            ? command
            : {
                ...command,
                replacements: command.replacements.map(({ expected, next }: any) => {
                  const { rest, dropped } = strip(next);
                  kept.set(next.boundaryId, { ...kept.get(next.boundaryId), ...dropped });
                  return { expected: strip(expected).rest, next: rest };
                }),
              },
        );
      const storedBoundaries = (value: any): any =>
        Array.isArray(value)
          ? value.map(storedBoundaries)
          : value !== null && typeof value === 'object'
            ? Object.fromEntries(
                Object.entries(typeof value.boundaryId === 'string' && value.sequence !== undefined ? strip(value).rest : value)
                  .map(([key, member]) => [key, storedBoundaries(member)]),
              )
            : value;
      h.stored = storedBoundaries;
      h.ledgerView = (ledger: any) => ({
        ...ledger,
        boundaries: ledger.boundaries.map((boundary: any) => ({ ...boundary, ...kept.get(boundary.boundaryId) })),
      });
      h.players.push(
        async ({ git, file }) => {
          await file('a.txt', 'a\n');
          await file('b.txt', 'b\n');
          git('add', 'a.txt');
          git('commit', '-qm', 'a');
          return 'Committed a.txt; b.txt is still in progress.';
        },
        commits('b.txt', 'Committed b.txt too.'),
      );
      h.judges.push(notYet('b.txt is not committed.', 'Commit b.txt and report.'), guard('committed'));
      // The process is lost as the closing reply is composed: no reply is presented.
      h.close = () => {
        h.crashed = true;
        return 'The work is committed.';
      };
      // The lost process's reply is composed but its settlement is never stored.
      await h.turn('/flow make both files').catch(() => undefined);
      const second = h.git('rev-parse', 'HEAD');
      const first = h.git('rev-parse', 'HEAD~1');
      h.ledgerCommands = undefined;
      h.ledgerView = undefined;
      h.stored = undefined;
      await h.reopen('retry');
      h.close = () => 'The turn has settled.';
      await h.controller.recover();
      expect(marked(h.replies.at(-1)!)).toEqual([commitLine([second], 'main', '~'), commitLine([first], 'main', '~')]);
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);
});

// playbook-captain-87: a step's one commit reaches the reply that relays the
// next step's question in the same turn.
describe('a commit and a question in one turn (playbook-captain-87)', () => {
  it('carries the earlier step’s commit on the reply relaying the later step’s question', async () => {
    await withLedgerReports(
      { steps: [{ id: 'work' }, { id: 'ask', committed: 'unchanged' }] },
      async (h) => {
        h.players.push(commits('a.txt'), () => QUESTION);
        h.judges.push(guard('committed'), guard('needsBossReply'));
        const asked = await h.turn('/flow make the file');
        expect(asked.snapshot.mode).toBe('engaged.parked');
        const commit = h.git('rev-parse', 'HEAD');
        expect(h.replies).toHaveLength(1);
        expect(h.closingPrompts[0]).toContain(QUESTION);
        expect(marked(h.replies[0]!)).toEqual([commitLine([commit])]);
        expect(h.closingPrompts[0]).toContain(`The step made one new commit, ${commit}, on branch main.`);
        expect(marked(await laterReply(h))).toEqual([]);
      },
    );
  }, T);
});

// playbook-captain-86: what a failure's closing reply and its prompt state
// about the commits beside the failure.
describe('commit facts beside a failure (playbook-captain-86)', () => {
  it.each([
    ['names the one commit', 1],
    ['names only the last of several commits', 2],
  ] as const)('tells the commits of a receipt that an unresolved envelope holds, whose entry %s, once', async (_label, count) => {
    await withLedgerReports({}, async (h) => {
      h.players.push(async (exchange) => {
        await commits('a.txt')(exchange);
        if (count === 2) await commits('b.txt')(exchange);
        // The process is lost before the outcome is assessed.
        h.crashed = true;
        h.controller.host.abortActiveTurn();
        return 'Committed.';
      });
      await expect(h.turn('/flow make the files')).rejects.toThrow();
      expect(h.replies).toEqual([]);
      const head = h.git('rev-parse', 'HEAD');
      const all = count === 1 ? [head] : [h.git('rev-parse', 'HEAD~1'), head];
      await h.reopen('retry');
      await h.controller.recover();
      expect(h.replies).toHaveLength(1);
      const reply = h.replies[0]!;
      // The receipt is read as its entry, and its commits are still told.
      const entry = count === 1
        ? `the repository gained one new commit; HEAD moved from ${h.git('rev-parse', `HEAD~${count}`)} to the proven commit ${head}.`
        : `the repository gained more than one commit; HEAD moved from ${h.git('rev-parse', `HEAD~${count}`)} to ${head}.`;
      expect(reply).toContain(entry);
      expect(marked(reply)).toEqual([commitLine(all)]);
      expect(reply.indexOf(commitLine(all))).toBeLessThan(reply.indexOf('Repository-effect evidence:'));
      // The commits are told once.
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  it('states the movement of a call parked open after an exchange that committed beside work it left uncommitted', async () => {
    await withLedgerReports({}, async (h) => {
      const base = h.git('rev-parse', 'HEAD');
      h.players.push(
        async ({ git, file }) => {
          await file('a.txt', 'a\n');
          await file('b.txt', 'b\n');
          git('add', 'a.txt');
          git('commit', '-qm', 'a');
          return 'Committed a.txt; b.txt is still in progress.';
        },
        () => {
          throw new Error('the player process stopped');
        },
      );
      h.judges.push(notYet('b.txt is not committed.', 'Commit b.txt and report.'));
      const parked = await h.turn('/flow make both files');
      expect(parked.snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
      const after = h.git('rev-parse', 'HEAD');
      const reply = h.replies.at(-1)!;
      const line = `✓ ${base} ⟶ ${after} ⎇ main`;
      expect(marked(reply)).toEqual([line]);
      expect(reply.indexOf(line)).toBeLessThan(reply.indexOf('✕ '));
      const prompt = h.closingPrompts.at(-1)!;
      const statement = `The step moved HEAD from ${base} to ${after} on branch main and left changes uncommitted.`;
      expect(prompt.slice(prompt.indexOf('Outcome report facts (verbatim):'))).toContain(`- ${statement}`);
      expect(prompt.split(statement)).toHaveLength(2);
      expect((await h.controller.read())?.unresolvedEffects).toEqual([]);
    });
  }, T);
});

// A boundary completed in recovery records no check, so its receipts prove
// the commits and not who made them (CAPTAIN-83's second row).
describe('commits a boundary completed in recovery proves (playbook-captain-84)', () => {
  it('marks a commit made after the player’s process ended as gained, on the reply and as the prompt’s statement', async () => {
    let commit = '';
    await afterProcessLoss(
      'lost-before-commit',
      async (git, cwd) => {
        await writeFile(join(cwd, 'late.txt'), 'late\n');
        git('add', 'late.txt');
        git('commit', '-qm', 'made after the player stopped');
        commit = git('rev-parse', 'HEAD');
      },
      async (h) => {
        // The restored report is cancelled once shown, so the fact stays owed
        // to the next turn's result phase.
        h.cancelNextReply = true;
        await h.controller.recover().catch(() => undefined);
        expect(h.replies).toHaveLength(1);
        const gained = commitLine([commit], 'main', '~');
        expect(marked(h.replies[0]!)).toEqual([gained]);
        const ledger: any = (await h.controller.read())?.effectLedger;
        expect(ledger.boundaries).toHaveLength(1);
        expect(ledger.boundaries[0]).not.toHaveProperty('check');
        expect(ledger.boundaries[0].physicalReceipt).toMatchObject({ classification: 'one-descendant-commit', commitOid: commit });
        await h.controller.submitRuntimeAction('reconcile:unresolved-effect');
        expect(h.replies).toHaveLength(2);
        expect(marked(h.replies[1]!)).toEqual([gained]);
        const statement = `The repository gained one new commit, ${commit} on branch main, after the step started; its record does not show who made it.`;
        expect(h.closingPrompts.at(-1)).toContain(statement);
        expect(h.closingPrompts.at(-1)).not.toContain('The step made');
        expect(marked(await laterReply(h))).toEqual([]);
      },
    );
  }, T);
});
