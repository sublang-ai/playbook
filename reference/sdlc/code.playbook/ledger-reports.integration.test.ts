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
import { readFixtureManifest, writeFixtureFile } from './test-support/session-persistence.js';
import { retainedBeforeStart } from './fixtures/retained-before-start.mjs';
import type { PlaybookCaptainShellSnapshot } from './playbook-captain.js';
import { createSessionStore } from './session-store.js';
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

  // playbook-captain-97: the line is the shell's own, whatever the model wrote.
  it('appends the commit\'s line once as a line of its own where the model\'s sentence holds its text', async () => {
    await withLedgerReports({ steps: [{ id: 'work' }] }, async (h) => {
      h.players.push(commits('a.txt', 'Committed the file.'));
      h.judges.push(guard('committed'));
      h.close = () => `The step finished as ${commitLine([h.git('rev-parse', 'HEAD')])} according to the worker.`;
      expect((await h.turn('/flow make the file')).snapshot.mode).toBe('chat');
      const commit = h.git('rev-parse', 'HEAD');
      expect(h.replies).toHaveLength(1);
      expect(h.replies[0]).toContain(`The step finished as ${commitLine([commit])} according to the worker.`);
      expect(h.replies[0]!.split('\n').filter((line) => line === commitLine([commit]))).toHaveLength(1);
      expect(marked(h.replies[0]!)).toEqual([commitLine([commit])]);
      expect(marked(await laterReply(h))).toEqual([]);
    });
  }, T);

  // playbook-captain-97 / -69: the report block is the shell's own; text the
  // model wrote never stands in for it.
  it('appends after the model\'s words the commit\'s line and then its own failure and control lines where the model\'s reply holds the whole report block', async () => {
    const DEFAULT = 'The turn has settled.';
    /** A step that commits and whose call then parks open on a lost player. */
    const parked = async (close?: (prompt: string) => string) => {
      let out = { reply: '', line: '' };
      await withLedgerReports({}, async (h) => {
        if (close) h.close = close;
        h.players.push(commits('a.txt', 'Committed; checking the result.'), () => { throw new Error('the player process stopped'); });
        h.judges.push(notYet('The result is not checked.', 'Check the result and report.'));
        expect((await h.turn('/flow make the file')).snapshot.frames.at(-1).runtime.state.stateId).toBe('failed');
        expect(h.replies).toHaveLength(1);
        // This test compares the model text and appended reports after the stop prefix.
        const reply = h.replies[0]!.replace(/^Commits \/flow: [^\n]*\n+/, '');
        out = { reply, line: commitLine([h.git('rev-parse', 'HEAD')]) };
      });
      return out;
    };
    const plain = await parked();
    expect(plain.reply.startsWith(DEFAULT)).toBe(true);
    // What the shell appends: the commit's line, then the failure line and
    // the control lines.
    const appended = plain.reply.slice(DEFAULT.length);
    const block = plain.reply.slice(plain.reply.indexOf('✕ '));
    expect(appended.indexOf(plain.line)).toBeGreaterThan(-1);
    expect(appended.indexOf(plain.line)).toBeLessThan(appended.indexOf(block));
    expect(block).not.toContain(plain.line);
    const words = `The step stopped.\n\n${block}`;
    const echoed = await parked(() => words);
    // The model's words stand unchanged, and the shell's block follows them
    // whole, its commit's line first.
    expect(echoed.reply).toBe(words + appended.replace(plain.line, echoed.line));
  }, 3 * T);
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

describe('commit-only stop reports (delivered-runs-2, delivered-runs-3, playbook-captain-101)', () => {
  const journalDeliveries = (journal: PlaybookCaptainShellSnapshot['journal'], turnId: number) =>
    journal.flatMap((entry) => {
      const { payload } = entry;
      return entry.turnId === turnId && entry.kind === 'outcome' &&
        payload !== null && typeof payload === 'object' && 'delivery' in payload
        ? [payload.delivery]
        : [];
    });
  const proofLines = (reply: string) => reply.split('\n').filter((line) => /^(Commits|Delivered|Progress) \//.test(line));

  it.each(['model reply', 'fallback'] as const)('repeats already-reported commits as stop status with a %s and on a later parked turn', async (replyKind) => {
    await withLedgerReports({
      steps: [{ id: 'work', question: 'deferred' }, { id: 'verify' }],
      includeRunRecord: false,
    }, async (h) => {
      const failVerification = () => { throw new Error('the verification process stopped'); };
      h.players.push(
        async (exchange) => {
          await commits('a.txt')(exchange);
          return commits('b.txt', QUESTION)(exchange);
        },
        () => 'Kept both files as committed.',
        failVerification,
        failVerification,
      );
      h.judges.push(guard('needsBossReply'), guard('committed'));
      const asked = await h.turn('/flow make both files');
      const rootSessionId = asked.snapshot.frames[0].sessionId;
      const oids = h.git('rev-list', '--reverse', 'HEAD~2..HEAD').split('\n');
      const reported = asked.snapshot.reportedEvidence;
      const boundaryId = asked.effectLedger.boundaries[0].boundaryId;
      expect(asked.snapshot.frames[0].runtime.state.stateId).toBe('awaitBossReply');
      expect(asked.snapshot.frames[0].runtime.delivery).toMatchObject({ milestones: [], boundaryIds: [boundaryId] });
      expect(marked(h.replies[0]!)).toEqual([commitLine(oids)]);
      expect(reported).toEqual({ boundaries: [boundaryId], operations: [], named: [] });
      expect(proofLines(h.replies[0]!)).toEqual([]);
      expect(journalDeliveries(asked.snapshot.journal, asked.snapshot.sequences.turn)).toEqual([]);
      expect(h.shellStates.filter((state) => 'delivery' in state)).toEqual([]);

      const prefix = `Commits /flow: ${oids.map((oid) => `made ${oid} ⎇ main`).join(' · ')}`;
      const delivery = {
        rootSessionId,
        command: '/flow',
        complete: false,
        milestones: [],
        commits: oids.map((oid) => ({ oid, standing: 'made', branch: 'main' })),
      };
      const modelText = 'The follow-up stopped.';
      h.close = () => replyKind === 'fallback' ? '' : modelText;
      const closingCount = h.closingPrompts.length;

      const stopped = await h.turn('Keep both files.');
      expect(stopped.snapshot.mode).toBe('engaged.parked');
      expect(stopped.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(stopped.snapshot.reportedEvidence).toEqual(reported);
      const reply = h.replies[1]!;
      const [first, ...body] = reply.split('\n');
      expect(first).toBe(prefix);
      expect(proofLines(reply)).toEqual([prefix]);
      expect(marked(reply)).toEqual([]);
      const controlsAt = body.findIndex((line) => /^[▸▹] /.test(line));
      expect(controlsAt).toBeGreaterThan(0);
      if (replyKind === 'model reply') {
        expect(body.find((line) => line.trim())).toBe(modelText);
        expect(body.slice(0, controlsAt).some((line) => line.startsWith('✕ '))).toBe(true);
      } else {
        expect(body.join('\n').trimStart()).toMatch(/^I could not finish reporting that turn/);
        expect(body.slice(0, controlsAt).join('\n')).toContain('the verification process stopped');
      }
      const closingPrompts = h.closingPrompts.slice(closingCount);
      expect(closingPrompts).toHaveLength(replyKind === 'fallback' ? 2 : 1);
      for (const prompt of closingPrompts) {
        expect(prompt).toContain(`Outcome report facts (verbatim):\n- ${prefix}\n`);
        expect(prompt).toMatch(/(?:distinguish|separate)[^\n]*delivery[^\n]*(?:stop|fail)/i);
      }
      expect(journalDeliveries(stopped.snapshot.journal, stopped.snapshot.sequences.turn)).toEqual([delivery]);
      const stopStates = h.shellStates.filter((state) => 'delivery' in state);
      expect(stopStates).toHaveLength(1);
      expect(stopStates[0]).toMatchObject({ to: 'engaged.parked', ledger: { rootSessionId } });
      expect(stopStates[0]?.delivery).toEqual(delivery);

      const stateCount = h.shellStates.length;
      h.close = () => modelText;
      const retry = h.controller.listRuntimeActions().find(({ id }) => id.startsWith('retry:'))!;
      const repeated = await h.controller.submitRuntimeAction(retry.id);
      const repeatedReply = h.replies[2]!;
      expect(repeated.snapshot.mode).toBe('engaged.parked');
      expect(repeated.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(repeatedReply.split('\n')[0]).toBe(prefix);
      expect(proofLines(repeatedReply)).toEqual([prefix]);
      expect(marked(repeatedReply)).toEqual([]);
      expect(repeated.snapshot.reportedEvidence).toEqual(reported);
      const repeatedStates = h.shellStates.slice(stateCount).filter((state) => 'delivery' in state);
      expect(repeatedStates).toHaveLength(1);
      expect(repeatedStates[0]).toMatchObject({
        from: 'engaged.parked', to: 'engaged.parked', event: 'delivery-stop', ledger: { rootSessionId },
      });
      expect(repeatedStates[0]?.delivery).toEqual(delivery);
      expect(h.playerPrompts).toHaveLength(4);

      await h.reopen('continue');
      const reopened = h.controller.shell.exportSnapshot()!;
      expect(reopened.reportedEvidence).toEqual(reported);
      expect(journalDeliveries(reopened.journal, stopped.snapshot.sequences.turn)).toEqual([delivery]);
      expect(journalDeliveries(reopened.journal, repeated.snapshot.sequences.turn)).toEqual([delivery]);
    });
  }, T);

  it('omits stop delivery for an unrelated receipt from an earlier root of the same command', async () => {
    await withLedgerReports({ includeRunRecord: false }, async (h) => {
      h.players.push(commits('a.txt'), () => { throw new Error('the player process stopped'); });
      h.judges.push(guard('committed'));
      const finished = await h.turn('/flow make the first file');
      const oid = h.git('rev-parse', 'HEAD');
      const unrelated = finished.effectLedger.boundaries[0];
      expect(finished.snapshot.mode).toBe('chat');
      expect(marked(h.replies[0]!)).toEqual([commitLine([oid])]);

      const stopped = await h.turn('/flow make a different file');
      expect(stopped.snapshot.frames[0].runtime.state.stateId).toBe('failed');
      expect(stopped.snapshot.frames[0].sessionId).not.toBe(unrelated.runtimeSessionId);
      expect(stopped.effectLedger.boundaries).toContainEqual(unrelated);
      expect(stopped.snapshot.reportedEvidence).toEqual(finished.snapshot.reportedEvidence);
      expect(h.replies[1]).toContain('✕ ');
      expect(h.replies[1]).not.toContain(oid);
      expect(proofLines(h.replies[1]!)).toEqual([]);
      expect(h.closingPrompts.at(-1)).not.toContain('Commits /flow:');
      expect(journalDeliveries(stopped.snapshot.journal, stopped.snapshot.sequences.turn)).toEqual([]);
      expect(h.shellStates.filter((state) => 'delivery' in state)).toEqual([]);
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

  it('marks a call’s two commits gained on one line, with no movement line, where its second exchange, lost with its host, is completed in recovery', async () => {
    await afterProcessLoss(
      'edit-then-two-commits',
      () => undefined,
      async (h) => {
        const first = h.git('rev-parse', 'HEAD~1');
        const second = h.git('rev-parse', 'HEAD');
        expect(h.git('status', '--porcelain')).toBe('');
        const gained = commitLine([first, second], 'main', '~');
        // The restored report is cancelled once shown, so the fact stays owed
        // to the next turn's result phase, whose prompt reads its statement.
        h.cancelNextReply = true;
        await h.controller.recover().catch(() => undefined);
        expect(h.replies).toHaveLength(1);
        expect(h.replies[0]).toContain('exchange 2 started; no result was saved.');
        expect(marked(h.replies[0]!)).toEqual([gained]);
        expect(h.replies[0]).not.toContain('⟶');
        const ledger: any = (await h.controller.read())?.effectLedger;
        expect(ledger.boundaries).toHaveLength(2);
        expect(ledger.boundaries[1]).not.toHaveProperty('check');
        // call-continuation-5, playbook-runtime-79: the unfinished exchange is
        // Boss's to reconcile or abandon; no retry continues the call.
        expect(h.controller.listRuntimeActions().map(({ id }) => id)).toEqual([
          'reconcile:unresolved-effect',
          'abandon:unresolved-effect',
        ]);
        await h.controller.submitRuntimeAction('reconcile:unresolved-effect');
        expect(h.replies).toHaveLength(2);
        expect(marked(h.replies[1]!)).toEqual([gained]);
        expect(h.replies[1]).not.toContain('⟶');
        const statement = `The repository gained 2 new commits on branch main after the step started, oldest first: ${first}, ${second}; its record does not show who made them.`;
        expect(h.closingPrompts.at(-1)).toContain(statement);
        expect(h.closingPrompts.at(-1)).not.toContain('The step made');
        expect(h.closingPrompts.at(-1)).not.toContain('The step moved HEAD');
        expect(marked(await laterReply(h))).toEqual([]);
      },
    );
  }, T);

  it('reports a first exchange lost after a commit as started with no result saved, marks its commit gained, and offers reconciliation and abandonment but no retry', async () => {
    await afterProcessLoss(
      'commit-then-lost',
      () => undefined,
      async (h) => {
        const commit = h.git('rev-parse', 'HEAD');
        await h.controller.recover();
        expect(h.replies).toHaveLength(1);
        expect(h.replies[0]).toContain('exchange 1 started; no result was saved.');
        expect(marked(h.replies[0]!)).toEqual([commitLine([commit], 'main', '~')]);
        // call-continuation-5, playbook-runtime-79.
        expect(h.controller.listRuntimeActions()).toEqual([
          { id: 'reconcile:unresolved-effect', label: 'Retry unresolved effect reconciliation', standing: 'no-op', reason: 'receipt-complete' },
          { id: 'abandon:unresolved-effect', label: 'Abandon unresolved workflow attempt', standing: 'ready' },
        ]);
        expect(marked(await laterReply(h))).toEqual([]);
      },
    );
  }, T);
});

// playbook-captain-96: a closing reply may quote a worker report only as the
// call supplied it; a report the collection's bound left out of the closing
// prompt is no supplied evidence (playbook-captain-9, playbook-captain-79).
describe('a quote of a worker report the bound left out (playbook-captain-96)', () => {
  const QUOTED = 'The old judge printed {"guard": "ok"} for this step.';
  const filler = (tag: string) => `${tag} ${'The worker checked the file and it holds. '.repeat(185)}`;
  it.each([
    ['refuses a quote of the first report, omitted from the prompt', 0],
    ['surfaces a quote of the latest report, supplied in the prompt', 3],
  ] as const)('%s', async (_label, holder) => {
    await withLedgerReports({ steps: ['s1', 's2', 's3', 's4'].map((id) => ({ id })) }, async (h) => {
      h.players.push(...['a', 'b', 'c', 'd'].map((name, index) =>
        commits(`${name}.txt`, index === holder ? `${QUOTED} ${filler(name)}` : filler(name))));
      h.judges.push(guard('committed'), guard('committed'), guard('committed'), guard('committed'));
      const relay = `The worker reported:\n\n> ${QUOTED}`;
      let closings = 0;
      h.close = () => (closings++ === 0 ? relay : 'The flow finished.');
      await h.turn('/flow make the files');
      const prompt = h.closingPrompts[0]!;
      expect(prompt).toContain('[Earlier worker reports omitted to keep the reporting context bounded; full observations remain saved.]');
      expect(prompt.includes('The old judge printed')).toBe(holder !== 0);
      if (holder === 0) {
        expect(h.closingPrompts).toHaveLength(2);
        expect(h.closingPrompts[1]).toContain('Your previous reply was not surfaced to Boss: the reply carried a control object.');
        expect(h.replies[0]!.startsWith('The flow finished.')).toBe(true);
        expect(h.replies[0]).not.toContain('{"guard"');
      } else {
        expect(h.closingPrompts).toHaveLength(1);
        expect(h.replies[0]!.startsWith(relay)).toBe(true);
      }
    });
  }, T);
});

// playbook-cli-63: the store's recovery of a settled chat record admits the
// call receipt a later boundary of a call takes when it completes.
describe('a settled record whose incomplete boundary takes a call receipt (playbook-cli-63)', () => {
  it('opens the record and completes the boundary with its physical receipt and its call\'s receipt', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-ledger-settled-'));
    const sessionId = randomUUID();
    try {
      await expect(promisify(execFile)(process.execPath, [LOSS, root, sessionId, 'edit-then-two-commits'])).rejects.toMatchObject({ signal: 'SIGKILL' });
      const path = join(root, 'sessions', `${sessionId}.json`);
      const manifest = await readFixtureManifest(path);
      // The call's second boundary was started and holds no receipt.
      expect(manifest.effectLedger.boundaries.map(({ physicalReceipt }: any) => physicalReceipt?.classification))
        .toEqual(['worktree-only-change', undefined]);
      expect(manifest.effectLedger.boundaries[1]).not.toHaveProperty('callReceipt');
      // A settled chat record that keeps the run it left retained.
      manifest.state = 'settled';
      manifest.snapshot.effectLedger = manifest.effectLedger;
      manifest.retainedGenerations = { flow: retainedBeforeStart(manifest.uncertain.progress.snapshot) };
      delete manifest.uncertain;
      await writeFixtureFile(path, JSON.stringify(manifest));
      expect((await createSessionStore({ sessionsDir: join(root, 'sessions') }).validate(sessionId)).integrityValid).toBe(true);
      await withLedgerReports({ root, sessionId, mode: 'continue', steps: [{ id: 'work' }] }, async (h) => {
        const first = h.git('rev-parse', 'HEAD~1');
        const second = h.git('rev-parse', 'HEAD');
        const recovered: any = await h.controller.read();
        expect(recovered?.state).toBe('settled');
        const boundary = recovered?.effectLedger.boundaries[1];
        expect(boundary.physicalReceipt).toMatchObject({ classification: 'one-descendant-commit' });
        expect(boundary.callReceipt).toMatchObject({ classification: 'one-descendant-commit', commits: [first, second] });
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, T);
});

// playbook-captain-68: a leaf behind an unresolved effect whose receipts are
// complete and to which no call can return reads its reconciliation as a
// no-op on the closing reply's control lines.
describe('the controls of a leaf behind a complete unresolved receipt (playbook-captain-68)', () => {
  it('marks the reconciliation a no-op on the closing reply, beside the ready abandonment and give-up', async () => {
    await afterProcessLoss(
      'lost-before-commit',
      async (git, cwd) => {
        await writeFile(join(cwd, 'late.txt'), 'late\n');
        git('add', 'late.txt');
        git('commit', '-qm', 'made after the player stopped');
      },
      async (h) => {
        const controls = [
          '▹ Retry unresolved effect reconciliation · no-op · receipt-complete',
          '▸ Abandon unresolved workflow attempt',
          '▸ Stop /flow',
          '▸ Investigate /flow',
        ];
        const controlLines = (reply: string) => reply.split('\n').filter((line) => /^[▸▹] /.test(line));
        await h.controller.recover();
        expect(h.replies).toHaveLength(1);
        expect(h.controller.listRuntimeActions()).toEqual([
          { id: 'reconcile:unresolved-effect', label: 'Retry unresolved effect reconciliation', standing: 'no-op', reason: 'receipt-complete' },
          { id: 'abandon:unresolved-effect', label: 'Abandon unresolved workflow attempt', standing: 'ready' },
        ]);
        expect(h.replies[0]).toContain('Repository-effect evidence:');
        expect(h.replies[0]!.split('\n').filter((line) => line.startsWith('✕ '))).toHaveLength(1);
        expect(controlLines(h.replies[0]!)).toEqual(controls);
        // Running it changes nothing: the next closing reply reads it alike.
        await h.controller.submitRuntimeAction('reconcile:unresolved-effect');
        expect(h.replies).toHaveLength(2);
        expect(controlLines(h.replies[1]!)).toEqual(controls);
      },
    );
  }, T);
});

// playbook-captain-59: the unresolved list of a settlement over a call whose
// `deferred` question was asked before any change, by what its evidence
// establishes; and (playbook-cli-72) a leaf abandonment over empty evidence
// passes as one ordinary safe settlement.
describe('unresolved settlements of a call that asked before any change (playbook-captain-59)', () => {
  const settledWithout = (record: any) => {
    expect(record.state).toBe('settled');
    expect(record).not.toHaveProperty('uncertain');
    expect(record).not.toHaveProperty('abandonment');
    expect(record).not.toHaveProperty('settledAbandonment');
  };

  it('settles empty a call held after a branch switched at the same commit, and abandons it with neither begin nor complete, settling empty and executed (playbook-cli-72)', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      h.players.push(() => QUESTION);
      h.judges.push(guard('needsBossReply'));
      const asked = await h.turn('/flow make the file');
      expect(asked.unresolvedEffects).toEqual([]);
      const head = h.git('rev-parse', 'HEAD');
      h.git('switch', '-q', '-c', 'elsewhere');
      expect(h.git('rev-parse', 'HEAD')).toBe(head);
      // The answer is refused over the switched branch: the call is held,
      // and its latest after observation holds the original HEAD and
      // projection, so nothing changed.
      const held = await h.turn('Name it a.txt.');
      expect(h.playerPrompts).toHaveLength(1);
      settledWithout(held);
      expect(held.snapshot.frames.at(-1).runtime.state.stateId).toBe('awaitBossReply');
      expect(held.unresolvedEffects).toEqual([]);
      expect(held.retainedGenerations?.flow).toBeDefined();
      expect(h.replies.at(-1)).not.toContain('Repository-effect evidence:');
      expect(h.controller.listRuntimeActions().map(({ id }) => id)).toContain('abandon:unresolved-effect');

      const replies = h.replies.length;
      const abandoned = await h.controller.submitRuntimeAction('abandon:unresolved-effect');
      // No durable abandonment: neither `begin` nor `complete` was called.
      expect(h.abandonmentCalls).toEqual([]);
      settledWithout(abandoned);
      expect(abandoned.unresolvedEffects).toEqual([]);
      // The root stack is disposed and the root's prior generation cleared.
      expect(abandoned.snapshot.mode).toBe('chat');
      expect(abandoned.snapshot.frames ?? []).toHaveLength(0);
      expect(abandoned.retainedGenerations?.flow).toBeUndefined();
      expect(await h.controller.read()).toEqual(abandoned);
      // No unresolved-effect report, and the action returned `ok` with `executed`.
      expect(h.replies).toHaveLength(replies + 1);
      expect(h.replies.at(-1)).not.toContain('Repository-effect evidence:');
      const prompt = h.closingPrompts.at(-1)!;
      expect(prompt).toContain('Settlement status: ok');
      expect(prompt).toContain('- Applied "abandon:unresolved-effect" on /flow.');
      expect(prompt).toContain('Runtime action receipt: executed');
      expect(prompt).not.toContain('Possible repository effect');
      expect(prompt).not.toContain('Observed repository change');
    });
  }, T);

  it('settles empty when a fresh directive exits the wait of a call that changed nothing', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      h.players.push(() => QUESTION);
      h.judges.push(guard('needsBossReply'));
      await h.turn('/flow make the file');
      h.classify = () => JSON.stringify({ type: 'START' });
      const exited = await h.turn('Start over: make c.txt instead.');
      expect(h.playerPrompts).toHaveLength(1);
      settledWithout(exited);
      // The exit entered unresolved reconciliation, its evidence establishing
      // that nothing changed.
      expect(h.controller.listRuntimeActions().map(({ id }) => id)).toEqual([
        'reconcile:unresolved-effect',
        'abandon:unresolved-effect',
      ]);
      expect(exited.unresolvedEffects).toEqual([]);
      expect(h.replies.at(-1)).not.toContain('Repository-effect evidence:');
    });
  }, T);

  it('settles nonempty an answered exchange whose receipt is observation-ambiguous with no after observation', async () => {
    await withLedgerReports({ steps: [{ id: 'work', question: 'deferred' }] }, async (h) => {
      h.players.push(() => QUESTION, async ({ git, file }) => {
        // The after observer must reject an index flag that hides tracked changes.
        git('update-index', '--assume-unchanged', '--', 'file.txt');
        await file('file.txt', 'b\n');
        return 'Updated the file.';
      });
      h.judges.push(guard('needsBossReply'));
      await h.turn('/flow make the file');
      const base = h.git('rev-parse', 'HEAD');
      const answered = await h.turn('Name it b.txt.');
      expect(h.playerPrompts).toHaveLength(2);
      const latest = answered.effectLedger.boundaries.at(-1);
      expect(latest.physicalReceipt.classification).toBe('observation-ambiguous');
      expect(latest.physicalReceipt).not.toHaveProperty('after');
      expect(answered.unresolvedEffects).toEqual([
        { classification: 'observation-ambiguous', baselineHead: base },
      ]);
      expect(h.replies.at(-1)).toContain(
        `- 1. Possible repository effect, which could not be excluded: the repository could not be observed after the step; the repository stood at ${base} before it; no HEAD was available after it.`,
      );
    });
  }, T);
});

// playbook-cli-54: a fresh session that takes a predecessor's ledger takes the
// evidence a reply of that predecessor reported, so its first reply repeats
// none of it and its first settlement keeps it.
describe('a predecessor’s reported evidence across sessions (playbook-cli-54)', () => {
  it('carries no line in the target’s first reply for a commit a source reply told, and keeps the source’s reportedEvidence', async () => {
    const root = await mkdtemp(join(tmpdir(), 'playbook-ledger-transfer-'));
    try {
      let reported: unknown;
      let commit = '';
      let sourceId = '';
      await withLedgerReports({ root, steps: [{ id: 'work' }, { id: 'ask', committed: 'unchanged' }] }, async (h) => {
        h.players.push(commits('a.txt'), () => QUESTION);
        h.judges.push(guard('committed'), guard('needsBossReply'));
        const asked = await h.turn('/flow make the file');
        commit = h.git('rev-parse', 'HEAD');
        expect(marked(h.replies.at(-1)!)).toEqual([commitLine([commit])]);
        expect(asked.retainedGenerations?.flow).toBeDefined();
        reported = asked.snapshot.reportedEvidence;
        expect(reported).toEqual({
          boundaries: [asked.effectLedger.boundaries[0].boundaryId],
          operations: [],
          named: [],
        });
        sourceId = h.controller.sessionId;
      });
      await withLedgerReports({ root, steps: [{ id: 'work' }, { id: 'ask', committed: 'unchanged' }], mode: 'new' }, async (h) => {
        expect(h.controller.sessionId).not.toBe(sourceId);
        const target = await h.controller.read();
        // The predecessor's map and ledger moved whole into the target.
        expect(target?.retainedGenerations?.flow).toBeDefined();
        expect(JSON.stringify(target?.effectLedger)).toContain(commit);
        expect(target?.snapshot.reportedEvidence).toEqual(reported);
        h.decide = respond;
        await h.turn('Where does it stand?');
        expect(h.replies).toHaveLength(1);
        expect(h.replies[0]).not.toContain(commit);
        expect(marked(h.replies[0]!)).toEqual([]);
        const settled = await h.controller.read();
        expect(settled?.snapshot.reportedEvidence).toEqual(reported);
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, T);
});

// playbook-cli-64: records an earlier release wrote, before `reportedEvidence`,
// carried through the real store and session host to the first reply after
// recovery. The release's record is the current one with the newer members
// taken out of its manifest.
describe('records written before reported evidence (playbook-cli-64)', () => {
  const EMPTY = { boundaries: [], operations: [], named: [] };

  async function legacyAfterLoss(
    scenario: string,
    steps: readonly { id: string }[],
    rewrite: (manifest: any) => void,
    between: (git: (...args: string[]) => string, cwd: string) => Promise<void> | void,
    mode: 'continue' | 'retry',
    body: (h: LedgerReportHarness) => Promise<void>,
  ): Promise<void> {
    const root = await mkdtemp(join(tmpdir(), 'playbook-ledger-legacy-'));
    const sessionId = randomUUID();
    try {
      await expect(promisify(execFile)(process.execPath, [LOSS, root, sessionId, scenario])).rejects.toMatchObject({ signal: 'SIGKILL' });
      const path = join(root, 'sessions', `${sessionId}.json`);
      const manifest = await readFixtureManifest(path);
      rewrite(manifest);
      await writeFixtureFile(path, JSON.stringify(manifest));
      expect((await createSessionStore({ sessionsDir: join(root, 'sessions') }).validate(sessionId)).integrityValid).toBe(true);
      const cwd = join(root, 'repo');
      await between((...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim(), cwd);
      await withLedgerReports({ root, sessionId, mode, steps }, body);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  const commitLate = async (git: (...args: string[]) => string, cwd: string) => {
    await writeFile(join(cwd, 'late.txt'), 'late\n');
    git('add', 'late.txt');
    git('commit', '-qm', 'made after the player stopped');
  };

  it('gives a settled chat record whose prefix passed an incomplete boundary reported evidence omitting it, so the first reply after recovery carries its line', async () => {
    let boundaryId = '';
    await legacyAfterLoss(
      'lost-before-commit',
      [{ id: 'work' }],
      (manifest) => {
        // A settled chat record whose ledger holds one started boundary, its
        // prefix passing that boundary while it was incomplete.
        boundaryId = manifest.effectLedger.boundaries[0].boundaryId;
        expect(manifest.effectLedger.boundaries[0]).not.toHaveProperty('physicalReceipt');
        expect(manifest.snapshot.mode).toBe('chat');
        manifest.state = 'settled';
        manifest.snapshot.effectLedger = manifest.effectLedger;
        // The run it left stays retained, so the chat record is a recovery
        // boundary the store completes.
        manifest.retainedGenerations = { flow: retainedBeforeStart(manifest.uncertain.progress.snapshot) };
        delete manifest.uncertain;
        delete manifest.snapshot.reportedEvidence;
        manifest.snapshot.presentedEffectPrefix = 1;
      },
      commitLate,
      'continue',
      async (h) => {
        const commit = h.git('rev-parse', 'HEAD');
        // The recovery batch completed the boundary and gave the record
        // reported evidence that omits it.
        const recovered = await h.controller.read();
        expect(recovered?.effectLedger.boundaries[0].boundaryId).toBe(boundaryId);
        expect(recovered?.effectLedger.boundaries[0].physicalReceipt).toMatchObject({ classification: 'one-descendant-commit', commitOid: commit });
        expect(recovered?.snapshot.reportedEvidence).toEqual(EMPTY);
        expect(recovered?.snapshot).not.toHaveProperty('presentedEffectPrefix');
        h.decide = respond;
        await h.turn('Where does it stand?');
        expect(h.replies).toHaveLength(1);
        expect(marked(h.replies[0]!)).toEqual([commitLine([commit], 'main', '~')]);
        expect((await h.controller.read())?.snapshot.reportedEvidence).toEqual({ ...EMPTY, boundaries: [boundaryId] });
        expect(marked(await laterReply(h))).toEqual([]);
      },
    );
  }, T);

  // The record without an incomplete boundary is the comparison the clause
  // names: its one boundary's line and identity, as the other's two.
  it.each([
    ['one boundary complete and one incomplete', 'lost-after-commit', [{ id: 'work' }, { id: 'next' }]],
    ['only that complete boundary', 'lost-at-closing', [{ id: 'work' }]],
  ] as const)('carries in the retried report of an uncertain record holding %s the lines of each and names each in the settled reportedEvidence', async (_label, scenario, steps) => {
    const incomplete = scenario === 'lost-after-commit';
    let ids: string[] = [];
    await legacyAfterLoss(
      scenario,
      steps,
      (manifest) => {
        ids = manifest.effectLedger.boundaries.map(({ boundaryId }: any) => boundaryId);
        expect(manifest.effectLedger.boundaries.map(({ physicalReceipt }: any) => physicalReceipt?.classification))
          .toEqual(incomplete ? ['one-descendant-commit', undefined] : ['one-descendant-commit']);
        // The progress snapshot was saved after the first boundary completed;
        // where it was saved with the start of the exchange the loss cut
        // short, it holds that exchange's boundary started, without a receipt.
        const progress = manifest.uncertain.progress.snapshot;
        expect(progress.effectLedger.boundaries.map(({ boundaryId }: any) => boundaryId)).toEqual(ids);
        expect(progress.effectLedger.boundaries.map(({ physicalReceipt }: any) => physicalReceipt?.classification))
          .toEqual(incomplete ? ['one-descendant-commit', undefined] : ['one-descendant-commit']);
        // That release wrote neither member in either snapshot.
        for (const snapshot of [manifest.snapshot, progress]) {
          delete snapshot.reportedEvidence;
          expect(snapshot).not.toHaveProperty('presentedEffectPrefix');
        }
      },
      incomplete ? commitLate : () => undefined,
      'retry',
      async (h) => {
        await h.controller.recover();
        expect(h.replies).toHaveLength(1);
        const report = h.replies[0]!;
        expect(report).toContain('no work was repeated');
        const late = h.git('rev-parse', 'HEAD');
        const first = incomplete ? h.git('rev-parse', 'HEAD~1') : late;
        expect(marked(report)).toEqual(
          incomplete ? [commitLine([first]), commitLine([late], 'main', '~')] : [commitLine([first])],
        );
        const settled = await h.controller.read();
        expect(settled?.state).toBe('settled');
        expect(settled?.snapshot.reportedEvidence).toEqual({ ...EMPTY, boundaries: ids });
        expect(marked(await laterReply(h))).toEqual([]);
      },
    );
  }, T);
});
