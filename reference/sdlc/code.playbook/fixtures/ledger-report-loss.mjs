// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// A process lost during a player exchange (CAPTAIN-83, CAPTAIN-97): the
// scenario's exchanges run under the ledger-report harness in this process,
// whose last exchange acts on the worktree and then kills the process before
// the runtime observes it, so a later process completes that boundary in
// recovery. Usage: ledger-report-loss.mjs <root> <sessionId> <scenario>.

import { commits, guard, withLedgerReports } from '../ledger-report-harness.js';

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
  } else throw new Error(`unknown scenario ${scenario}`);
  await h.turn('/flow make the files');
});
