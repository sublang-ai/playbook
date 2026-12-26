// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, vi } from 'vitest';
import { setupDeliveryRemote } from '../fixtures/dev-delivery-github.mjs';

type PlayerReply = { text: string; outcome: object };
export type PrDeliveryPath = 'opened' | 'reported-merged' | 'wait-merged' | 'repair-race';
type EntryFixture<Step extends string> = {
  cwd: string;
  git: (...args: string[]) => string;
  head: () => string | undefined;
  capture: {
    replyForPlayer: ((step: Step, prompt: string) => PlayerReply | undefined | Promise<PlayerReply | undefined>) | undefined;
  };
};

export async function preparePrDeliveryScenario<Step extends string>(
  { cwd, git, head, capture }: EntryFixture<Step>,
  { blockLocalUpdate = false, refuseMerge = false, conditionalReview = false, localDelivery = false, path = 'opened' }:
  { blockLocalUpdate?: boolean; refuseMerge?: boolean; conditionalReview?: boolean; localDelivery?: boolean;
    path?: PrDeliveryPath } = {},
) {
  const base = head();
  if (!base) throw new Error('PR delivery requires an existing commit on main.');
  const root = await mkdtemp(join(dirname(cwd), 'github-'));
  const github = setupDeliveryRemote({ cwd, root, env: process.env, refuseMerge,
    mergeOnChecks: path === 'wait-merged', failInitialChecks: path === 'repair-race' });
  for (const [key, value] of Object.entries(github.env)) {
    if (value !== process.env[key]) vi.stubEnv(key, value);
  }

  const request = `Write READY to the retry status file. Record the work in an intent record.${localDelivery ? ' Work locally only.' : ''}`;
  const irPath = 'specs/intents/001-retry-status.md';
  const ir = [
    '# IR-001: Retry status', '## Status', 'In progress.', '## Intent', request,
    '## Deliverables', '- [ ] A ready status file.', '## Tasks', '1. [ ] Write the retry status.',
    '## Verification', '- Read retry-status.txt and verify its exact contents are READY followed by a newline.', '',
  ].join('\n');
  const passing = 'IR-001 Verification: retry-status.txt contains exactly READY followed by a newline.';
  const finding = 'F1 · Coder: update the README.md example to READY and compare it with retry-status.txt.';
  const conditionalReport = [
    'The requested behavior and verification pass. The README correction can be made separately.',
    finding,
  ].join('\n');
  let irCommit: string | undefined;
  let evaluatedHead: string | undefined;
  let repairedHead: string | undefined;
  let reviewRounds = 0;
  let reviewDispositions = 0;

  capture.replyForPlayer = async (step, prompt) => {
    if (step === 'afterPr') {
      return {
        text: 'The follow-up needs a policy choice before any further work can proceed.',
        outcome: { reading: 'none-can-fit', account: 'The step offers no outcome for an unresolved policy choice.' },
      };
    }
    switch (step) {
      case 'analyst': {
        if (localDelivery) {
          return {
            text: 'Use the local CODE route as requested. The retry status is specified.',
            outcome: { guard: 'code' },
          };
        }
        const destination = JSON.parse(github.runGh('repo', 'view', '--json', 'url,defaultBranchRef'));
        expect(destination).toEqual({ url: `https://${github.repository}`, defaultBranchRef: { name: github.baseBranch } });
        expect(github.remote('rev-parse', github.baseBranch)).toBe(base);
        return {
          text: `Code via pull request. The requested status is specified. Deliver to ${github.repository} on ${github.baseBranch}.`,
          outcome: { guard: 'codeViaPullRequest' },
        };
      }
      case 'branch':
        expect(head()).toBe(base);
        expect(git('branch', '--show-current')).toBe(github.baseBranch);
        return {
          text: `Use new branch ${github.branch}. ${request}`,
          outcome: { guard: 'newBranch', branch: github.branch, issueSummary: request, issueNumber: '0',
            deliveryRemote: 'origin', deliveryRepository: github.repository, deliveryBase: github.baseBranch },
        };
      case 'code':
        if (evaluatedHead) {
          expect(path).toBe('repair-race');
          expect(prompt).toContain(`Published head: ${evaluatedHead}`);
          expect(head()).toBe(evaluatedHead);
          // Another actor merges the published original while CODE is repairing.
          github.mergeExternally();
          await writeFile(join(cwd, 'check-repair.txt'), 'Refresh the retry status check configuration.\n');
          git('add', '--', 'check-repair.txt');
          git('commit', '-qm', 'Refresh the check configuration', '-m', passing, '--only', '--', 'check-repair.txt');
          repairedHead = head();
          return { text: `Repaired the check configuration at ${repairedHead}. ${passing}`, outcome: { guard: 'directImplementation' } };
        }
        expect(prompt).toContain('Record the work in an intent record.');
        if (!localDelivery) {
          expect(git('branch', '--show-current')).toBe(github.branch);
          if (blockLocalUpdate) git('worktree', 'add', '-q', join(root, 'default-worktree'), github.baseBranch);
        }
        await mkdir(join(cwd, 'specs/intents'), { recursive: true });
        await writeFile(join(cwd, irPath), ir);
        git('add', '--', irPath);
        git('commit', '-qm', 'Record IR-001', '--only', '--', irPath);
        irCommit = git('rev-parse', 'HEAD');
        return { text: `Created IR-001 at ${irCommit}.`, outcome: { guard: 'newIr', irNumber: '001' } };
      case 'task':
        expect(head()).toBe(irCommit);
        await writeFile(join(cwd, irPath), ir.replaceAll('[ ]', '[x]').replace('In progress.', 'Complete.'));
        await writeFile(join(cwd, 'retry-status.txt'), 'READY\n');
        expect(await readFile(join(cwd, 'retry-status.txt'), 'utf8')).toBe('READY\n');
        const paths = [irPath, 'retry-status.txt'];
        if (conditionalReview) {
          await writeFile(join(cwd, 'README.md'), 'The retry status example is WAITING.\n');
          paths.push('README.md');
        }
        git('add', '--', ...paths);
        git('commit', '-qm', 'Complete IR-001 task 1', '-m', passing, '--only', '--', ...paths);
        evaluatedHead = git('rev-parse', 'HEAD');
        return {
          text: `Finished task 1 of IR-001 at ${evaluatedHead}. ${passing}`,
          outcome: { guard: 'finalTask', irNumber: '001', irTask: '1' },
        };
      case 'review':
        expect(prompt).toContain(repairedHead === undefined ? `the commits after ${base} up to ${evaluatedHead}`
          : `the commits after ${evaluatedHead} up to ${repairedHead}`);
        if (conditionalReview) {
          reviewRounds++;
          return { text: `Round 1 found a stale example. ${finding}`, outcome: { guard: 'hasFindings' } };
        }
        return { text: `Reviewed ${repairedHead ?? evaluatedHead} with no findings. ${passing}`, outcome: { guard: 'noFindings' } };
      case 'reviewDisposition':
        expect(conditionalReview).toBe(true);
        expect(prompt).toContain(finding);
        reviewDispositions++;
        return {
          text: `Round ${reviewDispositions}: leave the README correction open. ${passing}`,
          outcome: { guard: 'rejectedAll' },
        };
      case 'reviewAgain':
        expect(conditionalReview).toBe(true);
        expect(prompt).toContain(finding);
        expect(head()).toBe(evaluatedHead);
        reviewRounds++;
        expect(reviewRounds).toBeLessThanOrEqual(3);
        return reviewRounds === 3
          ? { text: conditionalReport, outcome: { guard: 'readyWithFindings' } }
          : { text: `Round 2 confirmed the remaining finding. ${finding}`, outcome: { guard: 'hasFindings' } };
      case 'pr': {
        if (!evaluatedHead) throw new Error('PR delivery requires the completed task commit.');
        expect(prompt).toContain(`Evaluated revision: ${evaluatedHead}`);
        expect(prompt).toContain(`Base revision: ${base}`);
        // PR read the commit itself, whatever the caller supplied.
        expect(prompt).toMatch(new RegExp(`^> Candidate: ${evaluatedHead}$`, 'm'));
        expect(git('rev-parse', `refs/heads/${github.branch}`)).toBe(evaluatedHead);
        github.local('push', '-qu', 'origin', github.branch);
        expect(github.runGh('pr', 'create', '--repo', github.repository, '--base', github.baseBranch,
          '--head', github.branch, '--title', 'Report retry status', '--body', passing)).toBe(github.pullRequestUrl);
        const published = JSON.parse(github.runGh('pr', 'view', github.pullRequest, '--repo', github.repository,
          '--json', 'state,headRefName,headRefOid,baseRefName'));
        expect(published).toEqual({
          state: 'OPEN', headRefName: github.branch, headRefOid: evaluatedHead, baseRefName: github.baseBranch,
        });
        if (path === 'reported-merged') github.mergeExternally();
        return {
          text: `${path === 'reported-merged' ? 'GitHub already merged' : 'Opened'} ${github.pullRequestUrl} for ${github.branch} at reviewed ${evaluatedHead} against ${github.baseBranch}. ${passing}`,
          outcome: { guard: path === 'reported-merged' ? 'reportedMerged' : 'opened', pullRequest: github.pullRequest, pullRequestUrl: github.pullRequestUrl,
            pullRequestRepository: github.repository, pullRequestBase: github.baseBranch,
            deliveryBranch: github.branch, ...(path !== 'reported-merged' && { mergePolicy: 'repository' }) },
        };
      }
      case 'diagnosis':
        expect(path).toBe('repair-race');
        expect(prompt).toContain(evaluatedHead);
        expect(JSON.parse(github.runGh('pr', 'view', github.pullRequest, '--repo', github.repository, '--json', 'state')))
          .toEqual({ state: 'OPEN' });
        return {
          text: `The ${github.checkName} check failed on ${evaluatedHead}. Refresh the repository check configuration and review the repair.`,
          outcome: { guard: 'actionable' },
        };
      default:
        throw new Error(`Unexpected player step during PR delivery: ${step}`);
    }
  };

  return {
    request, base, github, conditionalReport,
    get irCommit() { return irCommit; }, get evaluatedHead() { return evaluatedHead; },
    get repairedHead() { return repairedHead; },
    get reviewRounds() { return reviewRounds; }, get reviewDispositions() { return reviewDispositions; },
  };
}
