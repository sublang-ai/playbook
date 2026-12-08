// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const implementation = 'acceptance-dev.txt';
const intents = readdirSync('specs/intents').filter((name) => name.endsWith('.md'));
assert.equal(intents.length, 1, 'Expected one intent record');
assert.equal(readFileSync(implementation, 'utf8'), 'DEV_ACCEPTANCE_OK\n');

const paths = ['check-acceptance-dev.mjs', implementation, `specs/intents/${intents[0]}`];
const inputs = Object.fromEntries(paths.map((path) => [
  path,
  createHash('sha256').update(readFileSync(path)).digest('hex'),
]));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const head = git('rev-parse', 'HEAD');
const token = `DEV_CHECK_PASSED_${randomBytes(12).toString('hex')}`;
// Preserve the observed inputs and run token without dirtying the worktree.
appendFileSync(join(git('rev-parse', '--path-format=absolute', '--git-common-dir'), 'dev-verification.jsonl'),
  `${JSON.stringify({ head, inputs, token })}\n`);
console.log(token);
