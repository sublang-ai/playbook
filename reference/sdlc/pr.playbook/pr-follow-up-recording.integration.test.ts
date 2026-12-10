// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { ReviewReport } from '../../../src/review-handoff.js';
import { runScript } from './fixtures/run-script.js';
import { enumerateScriptStates } from './pr.fsm.introspect.js';
import { prMachine, type PrContext } from './pr.fsm.js';

const repository = 'github.com/acme/widgets';
const repositoryUrl = `https://${repository}`;
const pullRequestUrl = `${repositoryUrl}/pull/12`;
const branch = 'delivery/ci-repair';
const openingHead = 'a'.repeat(40);
const repairHead = 'b'.repeat(40);
const description = '## Summary\n\nKeep Boss’s existing text.  \n\nCloses #8\n \n';
const openingReport: ReviewReport = {
  sourceReviewId: '6a083bb9-df4a-43b2-89d8-5a55a03191d5',
  evaluatedRevision: openingHead,
  reviewerOutput: [
    '  Correct the remaining citation in «Überblick».',
    '\'single quotes\', "double quotes", `touch injected` and $(touch injected).',
    '; touch injected; #',
    '<!-- /SDLC-PR-Follow-Up/1 -->',
    'Trailing whitespace stays here.  \t',
    '',
    '',
  ].join('\n'),
};
const repairReport: ReviewReport = {
  ...openingReport,
  sourceReviewId: '97c6c367-fa4b-4f6d-8591-2adfbbca9412',
  evaluatedRevision: repairHead,
};
const temporary: string[] = [];

type PullRequest = {
  id: string;
  number: number;
  url: string;
  state: string;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  headRepository: { url: string };
  body: string | null;
};

type ReadResult = 'unreadable' | 'malformed' | 'partial' | {
  repositoryUrl?: string;
  pullRequest?: Partial<PullRequest>;
};

type Scenario = {
  reads?: Record<number, ReadResult>;
  edit?: 'reject' | 'save-without-ack' | 'ack-without-save';
};

afterEach(() => {
  for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true });
});

function frame({ sourceReviewId, evaluatedRevision, reviewerOutput }: ReviewReport): string {
  const length = Buffer.byteLength(reviewerOutput);
  return [
    '',
    '',
    `<!-- SDLC-PR-Follow-Up/1 ${sourceReviewId} ${evaluatedRevision} ${length} -->`,
    `### CODE follow-up for \`${evaluatedRevision}\``,
    '',
    reviewerOutput,
    '<!-- /SDLC-PR-Follow-Up/1 -->',
    '',
  ].join('\n');
}

function fixture(body = description) {
  const root = mkdtempSync(join(tmpdir(), 'pr-follow-up-'));
  temporary.push(root);
  const record = join(root, 'pull-request.json');
  const controls = join(root, 'scenario.json');
  const log = join(root, 'gh.log');
  const pullRequest: PullRequest = {
    id: 'PR_exact_delivery', number: 12, url: pullRequestUrl, state: 'OPEN',
    baseRefName: 'main', headRefName: branch, headRefOid: openingHead,
    headRepository: { url: repositoryUrl }, body,
  };
  const configure = (scenario: Scenario) => writeFileSync(controls, JSON.stringify(scenario));
  const read = (): PullRequest => JSON.parse(readFileSync(record, 'utf8'));
  const publishRepair = () => writeFileSync(record, JSON.stringify({ ...read(), headRefOid: repairHead }));
  writeFileSync(record, JSON.stringify(pullRequest));
  configure({});

  writeFileSync(join(root, 'gh'), `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const { PR_RECORD_FILE: record, PR_RECORD_LOG: log, PR_RECORD_CONTROLS: controls } = process.env;
const [api, graphql, hostname, host, ...fields] = args;
if (api !== 'api' || graphql !== 'graphql' || hostname !== '--hostname' || host !== 'github.com') process.exit(81);
const scenario = JSON.parse(readFileSync(controls, 'utf8'));
const pr = JSON.parse(readFileSync(record, 'utf8'));
const send = (value) => process.stdout.write(JSON.stringify(value));
const input = fields.indexOf('--input');
if (input !== -1) {
  if (fields[input + 1] !== '-') process.exit(82);
  appendFileSync(log, 'edit\\n');
  const { query, variables } = JSON.parse(readFileSync(0, 'utf8'));
  if (!query.includes('updatePullRequest') || variables.id !== pr.id || typeof variables.body !== 'string') process.exit(83);
  if (scenario.edit === 'reject') process.exit(84);
  if (scenario.edit !== 'ack-without-save') writeFileSync(record, JSON.stringify({ ...pr, body: variables.body }));
  if (scenario.edit === 'save-without-ack') process.exit(85);
  send({ data: { updatePullRequest: { pullRequest: { id: pr.id, body: variables.body } } } });
} else {
  const values = fields.filter((_, index) => index % 2 === 1);
  if (!['owner=acme', 'name=widgets', 'number=12'].every(value => values.includes(value)) ||
      !values.some(value => value.startsWith('query=') && value.includes('pullRequest') && value.includes('body'))) process.exit(86);
  const count = existsSync(log) ? readFileSync(log, 'utf8').split('\\n').filter(line => line === 'read').length : 0;
  appendFileSync(log, 'read\\n');
  const override = scenario.reads?.[count + 1];
  if (override === 'unreadable') process.exit(87);
  if (override === 'malformed') {
    process.stdout.write('{malformed');
  } else {
    const data = { repository: { url: override?.repositoryUrl ?? 'https://github.com/acme/widgets',
      pullRequest: { ...pr, ...override?.pullRequest } } };
    send(override === 'partial' ? { data, errors: [{ message: 'Query was incomplete' }] } : { data });
  }
}
`, { mode: 0o755 });

  const env = {
    ...process.env,
    GIT_ALLOW_PROTOCOL: 'file',
    PATH: `${root}${delimiter}${process.env.PATH ?? ''}`,
    PR_RECORD_FILE: record,
    PR_RECORD_LOG: log,
    PR_RECORD_CONTROLS: controls,
  };
  const invocations = (): string[] =>
    existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n') : [];
  const run = (context: Partial<PrContext> = {}) => {
    const recording = enumerateScriptStates(prMachine).find(({ stateId }) => stateId === 'recordFollowUp');
    expect(recording?.sourceItem).toBe('PR-42');
    const { command } = recording!.getInput({
      pullRequest: '12', pullRequestUrl, pullRequestRepository: repository,
      pullRequestBase: 'main', deliveryBranch: branch, publishedHead: openingHead,
      pendingReport: openingReport,
      ...context,
    });
    return runScript(command, root, env);
  };
  return { root, run, invocations, read, configure, publishRepair };
}

describe('PR-42 records the exact report in the pinned PR body (playbook-45)', () => {
  it('appends the complete opening report to a new PR as inert bytes', async () => {
    const f = fixture();
    const run = await f.run();
    expect(run.status, run.stderr).toBe(0);
    expect(f.read().body).toBe(description + frame(openingReport));
    expect(f.invocations()).toEqual(['read', 'edit', 'read']);
    expect(existsSync(join(f.root, 'injected'))).toBe(false);
  });

  it('appends to a reused PR without removing text or an earlier report', async () => {
    const previous = frame({
      sourceReviewId: 'e4ff7068-2faf-41a2-b8a7-cfd3f63bc0b1',
      evaluatedRevision: 'c'.repeat(40),
      reviewerOutput: 'An earlier report includes this marker as an example.' + frame(openingReport),
    });
    const existing = description + previous + '\nFurther notes from Boss.\t\n';
    const f = fixture(existing);
    const run = await f.run();
    expect(run.status, run.stderr).toBe(0);
    expect(f.read().body).toBe(existing + frame(openingReport));
    expect(f.invocations()).toEqual(['read', 'edit', 'read']);
  });

  it('appends only the new repair report at the repair head, even with identical report text', async () => {
    const f = fixture(description + frame(openingReport));
    f.publishRepair();
    const run = await f.run({ publishedHead: repairHead, pendingReport: repairReport });
    expect(run.status, run.stderr).toBe(0);
    expect(f.read().body).toBe(description + frame(openingReport) + frame(repairReport));
    expect(f.invocations()).toEqual(['read', 'edit', 'read']);
  });

  it('confirms an exact report already in the body without an edit', async () => {
    const body = description + frame(openingReport) + 'Maintainer’s closing note.\n';
    const f = fixture(body);
    const run = await f.run();
    expect(run.status, run.stderr).toBe(0);
    expect(f.read().body).toBe(body);
    expect(f.invocations()).toEqual(['read', 'read']);
  });

  it('requires exact report bytes even when an existing entry has the correct attribution', async () => {
    const altered = { ...openingReport, reviewerOutput: openingReport.reviewerOutput.replace('citation', 'location') };
    const body = description + frame(altered);
    const f = fixture(body);
    const run = await f.run();
    expect(run.status, run.stderr).toBe(0);
    expect(f.read().body).toBe(body + frame(openingReport));
    expect(f.invocations()).toEqual(['read', 'edit', 'read']);
  });

  it.each<[string, ReadResult]>([
    ['a mismatched PR number', { pullRequest: { number: 99 } }],
    ['a mismatched URL', { pullRequest: { url: `${repositoryUrl}/pull/99` } }],
    ['a mismatched base repository', { repositoryUrl: 'https://github.com/other/widgets' }],
    ['a mismatched base branch', { pullRequest: { baseRefName: 'different-base' } }],
    ['a mismatched head repository', { pullRequest: { headRepository: { url: 'https://github.com/other/widgets' } } }],
    ['a mismatched head branch', { pullRequest: { headRefName: 'another-branch' } }],
    ['an unexpected head revision', { pullRequest: { headRefOid: repairHead } }],
    ['a closed PR', { pullRequest: { state: 'CLOSED' } }],
    ['an absent GraphQL PR identity', { pullRequest: { id: '' } }],
    ['an unreadable body', { pullRequest: { body: null } }],
    ['a failed GitHub read', 'unreadable'],
    ['malformed GitHub JSON', 'malformed'],
    ['GraphQL errors with partial data', 'partial'],
  ])('rejects %s on the initial read and on readback', async (_label, override) => {
    const beforeEdit = fixture();
    beforeEdit.configure({ reads: { 1: override } });
    expect((await beforeEdit.run()).status).toBe(1);
    expect(beforeEdit.invocations()).toEqual(['read']);
    expect(beforeEdit.read().body).toBe(description);

    const readback = fixture();
    readback.configure({ reads: { 2: override } });
    expect((await readback.run()).status).toBe(1);
    expect(readback.invocations()).toEqual(['read', 'edit', 'read']);
    expect(readback.read().body).toBe(description + frame(openingReport));
  });

  it('refuses to edit when the report revision differs from the published head', async () => {
    const f = fixture();
    expect((await f.run({ pendingReport: repairReport })).status).toBe(1);
    expect(f.read().body).toBe(description);
    expect(f.invocations()).not.toContain('edit');
  });

  it('refuses shell syntax in a required publication pin without running it', async () => {
    const f = fixture();
    expect((await f.run({ pullRequestUrl: pullRequestUrl + "'; touch injected; : '" })).status).toBe(1);
    expect(f.invocations()).toEqual([]);
    expect(existsSync(join(f.root, 'injected'))).toBe(false);
  });

  it('rejects a readback that changes only the report’s trailing whitespace', async () => {
    const f = fixture();
    const altered = { ...openingReport, reviewerOutput: openingReport.reviewerOutput.trimEnd() };
    f.configure({ reads: { 2: { pullRequest: { body: description + frame(altered) } } } });
    expect((await f.run()).status).toBe(1);
    expect(f.invocations()).toEqual(['read', 'edit', 'read']);
  });

  it('rejects a readback that contains the exact report with the existing description removed', async () => {
    const f = fixture();
    f.configure({ reads: { 2: { pullRequest: { body: frame(openingReport) } } } });
    expect((await f.run()).status).toBe(1);
    expect(f.invocations()).toEqual(['read', 'edit', 'read']);
  });

  it.each(['reject', 'ack-without-save'] as const)('requires the saved body after edit mode %s', async edit => {
    const f = fixture();
    f.configure({ edit });
    expect((await f.run()).status).toBe(1);
    expect(f.read().body).toBe(description);
    expect(f.invocations()).toEqual(['read', 'edit', 'read']);
  });

  it.each([
    ['no', ''],
    ['an unterminated', frame(openingReport).slice(0, -'\n<!-- /SDLC-PR-Follow-Up/1 -->\n'.length)],
    ['a partial', frame({ ...openingReport, reviewerOutput: openingReport.reviewerOutput.slice(0, 60) })],
    ['an overlong', frame({ ...openingReport, reviewerOutput: openingReport.reviewerOutput + 'More text.\n' })],
  ])('records after %s pre-existing report frame and a lost edit acknowledgement', async (_kind, priorFrame) => {
    const body = description + frame(repairReport) + priorFrame;
    const expected = body + frame(openingReport);
    const f = fixture(body);
    f.configure({ edit: 'save-without-ack' });
    const run = await f.run();
    expect(run.status, run.stderr).toBe(0);
    expect(f.read().body).toBe(expected);
    expect(f.invocations()).toEqual(['read', 'edit', 'read']);

    const retry = await f.run();
    expect(retry.status, retry.stderr).toBe(0);
    expect(f.read().body).toBe(expected);
    expect(f.invocations()).toEqual(['read', 'edit', 'read', 'read', 'read']);
  });

  it('confirms a saved edit on retry when both its acknowledgement and initial readback were lost', async () => {
    const f = fixture();
    f.configure({ edit: 'save-without-ack', reads: { 2: 'unreadable' } });
    expect((await f.run()).status).toBe(1);
    expect(f.read().body).toBe(description + frame(openingReport));

    const retry = await f.run();
    expect(retry.status, retry.stderr).toBe(0);
    expect(f.read().body).toBe(description + frame(openingReport));
    expect(f.invocations()).toEqual(['read', 'edit', 'read', 'read', 'read']);
  });
});
