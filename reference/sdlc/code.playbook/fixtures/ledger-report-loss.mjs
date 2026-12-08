// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// A process lost during a player exchange (CAPTAIN-83, CAPTAIN-97): the
// scenario's exchanges run under the ledger-report harness in this process,
// whose last exchange acts on the worktree and then kills the process before
// the runtime observes it, so a later process completes that boundary in
// recovery. Usage: ledger-report-loss.mjs <root> <sessionId> <scenario>.

import { commits, guard, notYet, withLedgerReports } from '../ledger-report-harness.js';

const [root, sessionId, scenario] = process.argv.slice(2);
const die = () => process.kill(process.pid, 'SIGKILL');
// playbook-cli-64: a first step's boundary completes before the process is lost.
const steps = scenario === 'lost-after-commit' ? [{ id: 'work' }, { id: 'next' }] : [{ id: 'work' }];

await withLedgerReports({ root, sessionId, steps }, async (h) => {
  if (scenario === 'lost-before-commit') {
    // The player's process ends before any commit.
    h.players.push(() => die());
  } else if (scenario === 'lost-after-commit') {
    // The first step commits; the second step's player is lost, its
    // boundary started and left incomplete.
    h.players.push(commits('a.txt'), () => die());
    h.judges.push(guard('committed'));
  } else if (scenario === 'lost-at-closing') {
    // The one step commits; the process is lost composing the reply, its
    // boundary complete and none incomplete.
    h.players.push(commits('a.txt'));
    h.judges.push(guard('committed'));
    h.close = () => die();
  } else if (scenario === 'commit-then-lost') {
    // The call's one exchange commits in a clean worktree and is lost before
    // its reply is recorded.
    h.players.push(async ({ git, file }) => {
      await file('a.txt', 'a\n');
      git('add', 'a.txt');
      git('commit', '-qm', 'a');
      die();
    });
  } else if (scenario === 'edit-then-two-commits') {
    // Exchange 1 leaves an edit uncommitted and is read not yet; exchange 2,
    // the follow-up, makes two commits that hold all of the call's work,
    // leaving the worktree clean, and is lost before its reply is recorded.
    h.players.push(
      async ({ file }) => {
        await file('a.txt', 'a\n');
        return 'a.txt is drafted; still working.';
      },
      async ({ git, file }) => {
        git('add', 'a.txt');
        git('commit', '-qm', 'a');
        await file('b.txt', 'b\n');
        git('add', 'b.txt');
        git('commit', '-qm', 'b');
        die();
      },
    );
    h.judges.push(notYet('Nothing is committed yet.', 'Commit the work and report.'));
  } else throw new Error(`unknown scenario ${scenario}`);
  await h.turn('/flow make the files');
});
