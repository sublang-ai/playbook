// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// One process of a host that runs an installed REVIEW package on a real
// repository: `node installed-review.mjs <registry> <repository> <saved>`.
// The first process ends in the middle of the fix, with only the position it
// saved left. The next one takes the review up from there and finishes it.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { provisionEngine } from '../code.playbook/bin/provision.js';

const [registry, cwd, saved] = process.argv.slice(2);
await provisionEngine({ modulePath: registry });
const { default: entry } = await import(pathToFileURL(registry).href);

const resumed = existsSync(saved);
const report = { calls: [], scripts: [] };
const players = resumed
  ? [
      ['coder', () => 'Committed the fix.', { guard: 'committed' }],
      ['coder', () => {
        execFileSync('git', ['add', '--', 'fix.txt'], { cwd });
        execFileSync('git', ['commit', '--quiet', '-m', 'fix', '--', 'fix.txt'], { cwd });
        return 'Committed fix.txt.';
      }, { guard: 'replied' }],
      ['reviewer', () => 'No findings remain.', { guard: 'noFindings' }],
    ]
  : [
      ['reviewer', () => 'F1: the fix is missing.', { guard: 'hasFindings' }],
      ['coder', () => {
        writeFileSync(join(cwd, 'fix.txt'), 'fix\n');
        process.exit(0);
      }],
    ];
let judgment;
const unexpected = async () => { throw new Error('unexpected call'); };
const sessionId = resumed ? JSON.parse(readFileSync(saved, 'utf8')).sessionId : randomUUID();
const session = {
  playbookId: 'review', sessionId, rootSessionId: sessionId, depth: 0, cwd,
  roleBindings: {
    coder: { playerId: 'dev.coder', promptIdentity: 'Coder' },
    reviewer: { playerId: 'dev.reviewer', promptIdentity: 'Reviewer' },
  },
  ports: {
    callCaptain: unexpected,
    callPlaybook: unexpected,
    async callPlayer(role, prompt) {
      report.calls.push({ role, prompt });
      const [expected, act, judged] = players.shift() ?? [];
      if (role !== expected) throw new Error(`unexpected call of ${role}`);
      judgment = judged;
      return { status: 'ok', finalText: act() };
    },
    callJudge: async () => JSON.stringify(judgment),
    async recordStep(_step, position) {
      if (position && !resumed) writeFileSync(saved, JSON.stringify({ sessionId, position }));
    },
    emitStatus: async () => {},
    async emitTelemetry({ topic, payload }) {
      if (topic !== 'playbook.script') return;
      const { sourceItem: item, exitStatus, output } = payload;
      report.scripts.push({ item, exitStatus, ...(exitStatus === 0 ? {} : { output }) });
    },
  },
};

const runtime = entry.createRuntime(entry.validateOptions({}));
const { signal } = new AbortController();
if (resumed) {
  await runtime.restore(session, JSON.parse(readFileSync(saved, 'utf8')).position);
  const actionId = runtime.describe().actions.map(({ id }) => id).find((id) => id.startsWith('retry:'));
  report.run = (await runtime.apply({ actionId, key: randomUUID(), signal })).run;
} else {
  await runtime.init(session);
  report.run = await runtime.handleBossInput({ text: 'Review the committed change.', signal });
}
await runtime.dispose();
process.stdout.write(JSON.stringify(report));
