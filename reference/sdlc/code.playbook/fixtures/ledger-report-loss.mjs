// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// A process lost during a player exchange (CAPTAIN-83, CAPTAIN-97): the
// scenario's exchanges run under the ledger-report harness in this process,
// whose last exchange acts on the worktree and then kills the process before
// the runtime observes it, so a later process completes that boundary in
// recovery. Usage: ledger-report-loss.mjs <root> <sessionId> <scenario>.

import { withLedgerReports } from '../ledger-report-harness.js';

const [root, sessionId, scenario] = process.argv.slice(2);
const die = () => process.kill(process.pid, 'SIGKILL');

await withLedgerReports({ root, sessionId }, async (h) => {
  if (scenario === 'lost-before-commit') {
    // The player's process ends before any commit.
    h.players.push(() => die());
  } else throw new Error(`unknown scenario ${scenario}`);
  await h.turn('/flow make the files');
});
