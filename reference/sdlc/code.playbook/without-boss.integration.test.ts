// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

// recovery-34: the calls that the agents and the shell really received, where
// a run stops for Boss and after he chooses the retry it offers.
const exec = promisify(execFile);
const fixture = fileURLToPath(new URL('./fixtures/without-boss.mjs', import.meta.url));

const NEW = "retry:step | Retry in a new conversation with the step's whole instruction: second";
const SAME = 'retry:step | Retry: second';
// Every run begins with its first step, judged.
const BEGUN = ['first new', 'judge'];
const ASKED = 'second held whole';
const FOLLOWED = 'second held follow-up';
const FRESH = 'second new whole';
const CHECK = 'question-check';

async function inFolder<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'without-boss-')));
  try { return await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
const play = async (dir: string, scenario: string, phase: string) =>
  JSON.parse((await exec(process.execPath, [fixture, dir, scenario, phase])).stdout);
const stop = (calls: string[], actions: string[], extra = {}) =>
  ({ calls: [...BEGUN, ...calls], mode: 'engaged.parked', actions, ...extra });
const done = (calls: string[]) => ({ calls: [...BEGUN, ...calls], mode: 'chat', actions: [] });

it.each([
  // An exchange with no saved reply; the provider still names the conversation.
  { scenario: 'no-reply', stopped: stop([ASKED], [SAME]), chosen: done([ASKED, ASKED, 'judge']) },
  // A later step's conversation refused; Boss's retry begins a new one.
  { scenario: 'refused', stopped: stop([ASKED], [NEW]), chosen: done([ASKED, FRESH, 'judge']) },
  // Refused under Boss's own retry, which stops for him again.
  { scenario: 'refused-retry', stopped: stop([ASKED], [SAME]), chosen: stop([ASKED, ASKED], [NEW]) },
  { scenario: 'refused-follow-up', stopped: stop([ASKED, 'judge', FOLLOWED], [NEW]), chosen: done([ASKED, 'judge', FOLLOWED, FRESH, 'judge']) },
  // A reply that is no outcome, and an empty one, with no conversation held.
  { scenario: 'missing', stopped: stop([ASKED, 'judge'], [NEW]), chosen: done([ASKED, 'judge', FRESH, 'judge']) },
  { scenario: 'empty-missing', stopped: stop([ASKED], [NEW]), chosen: done([ASKED, FRESH, 'judge']) },
  // Followed up in the same conversation, within the allowance.
  { scenario: 'not-yet', stopped: done([ASKED, 'judge', FOLLOWED, 'judge']) },
  // The answer Captain selects from the task, in the same conversation only.
  { scenario: 'question', stopped: done([ASKED, 'judge', CHECK, ASKED, 'judge']) },
  { scenario: 'question-missing', stopped: stop([ASKED, 'judge'], [], { delivered: true,
    reply: expect.stringContaining("Your answer begins a new conversation with the step's whole instruction") }), chosen: done([ASKED, 'judge', FRESH, 'judge']) },
  { scenario: 'question-refused', stopped: stop([ASKED, 'judge', CHECK, ASKED], [NEW]), chosen: done([ASKED, 'judge', CHECK, ASKED, FRESH, 'judge']) },
  // That answer opens the call's allowance once more, as Boss's own would.
  { scenario: 'question-spent', stopped: stop([ASKED, 'judge', FOLLOWED, 'judge', FOLLOWED, 'judge', CHECK, ASKED, 'judge', FOLLOWED, 'judge', FOLLOWED, 'judge'], [SAME]),
    chosen: stop([ASKED, 'judge', FOLLOWED, 'judge', FOLLOWED, 'judge', CHECK, ASKED, 'judge', ...Array(5).fill([FOLLOWED, 'judge']).flat()], [SAME]) },
  // A result accepted before the run failed.
  { scenario: 'accepted-then-failed', stopped: stop([ASKED, 'judge'], [SAME], { delivered: true }),
    chosen: stop([ASKED, 'judge', ASKED, 'judge'], [SAME], { delivered: true }) },
  // A script step and a step that Captain performs itself.
  { scenario: 'script', stopped: stop(['script'], [SAME]), chosen: stop(['script', 'script'], [SAME]) },
  { scenario: 'captain-error', stopped: stop(['captain'], [SAME]), chosen: stop(['captain', 'captain'], [SAME]) },
  { scenario: 'captain-empty', stopped: stop(['captain'], [SAME]), chosen: done(['captain', 'captain', 'judge']) },
])('repeats nothing by itself in a live turn: $scenario', async ({ scenario, stopped, chosen }) => {
  await inFolder(async (dir) => {
    expect(await play(dir, scenario, 'start')).toEqual({ stopped, ...(chosen === undefined ? {} : { chosen }) });
  });
}, 60_000);

it.each([
  { scenario: 'started-loss', calls: [ASKED], actions: [NEW], chosen: stop([ASKED, FRESH], [NEW]) },
  { scenario: 'reply-loss', calls: [ASKED, 'judge'], actions: ['retry:adjudication | Retry assessment of the saved result', NEW], chosen: done([ASKED, 'judge', 'judge']) },
  // A reply read as no outcome is not read again; its account goes on.
  { scenario: 'none-can-fit-loss', calls: [ASKED, 'judge'], actions: [NEW], read: { reply: 'none-can-fit', account: 'The step is not possible here.' }, chosen: done([ASKED, 'judge', FRESH, 'judge']) },
  { scenario: 'not-yet-loss', calls: [ASKED, 'judge'], actions: [NEW], read: { reply: 'not-yet', account: 'The work goes on.' }, chosen: done([ASKED, 'judge', FRESH, 'judge']) },
  { scenario: 'result-loss', calls: [ASKED, 'judge'], actions: ['retry:step | Continue from saved result: second'], chosen: done([ASKED, 'judge']) },
  { scenario: 'script-loss', calls: ['script'], actions: [SAME], chosen: done(['script', 'script']) },
  { scenario: 'captain-loss', calls: ['captain'], actions: [SAME], chosen: done(['captain', 'captain', 'judge']) },
])('starts nothing when the process dies and the session reopens: $scenario', async ({ scenario, calls, actions, read, chosen }) => {
  await inFolder(async (dir) => {
    await expect(play(dir, scenario, 'start')).rejects.toMatchObject({ signal: 'SIGKILL' });
    expect(await play(dir, scenario, 'reopen')).toEqual({ reopened: stop(calls, actions, read === undefined ? {} : { read }), chosen });
  });
}, 60_000);

it.each([
  { hint: 'kept', action: SAME, next: FOLLOWED },
  { hint: 'missing', action: NEW, next: FRESH },
])('continues a reopened call as its label says with the conversation hint $hint', async ({ hint, action, next }) => {
  await inFolder(async (dir) => {
    const spent = [ASKED, 'judge', FOLLOWED, 'judge', FOLLOWED, 'judge'];
    expect(await play(dir, 'spent', 'stop')).toEqual({ stopped: stop(spent, [SAME]) });
    if (hint === 'missing') await rm(join(dir, 'sessions', '98000000-0000-4000-8000-000000000001.hints.json'));
    expect(await play(dir, 'spent', 'reopen')).toEqual({ reopened: stop(spent, [action], { read: { reply: 'not-yet', account: 'The work goes on.' } }), chosen: done([...spent, next, 'judge']) });
  });
}, 60_000);
