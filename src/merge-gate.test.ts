// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// The merge-gate audit (release-44, DR-095).

import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('..', import.meta.url));
const prepush = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  .scripts.prepush;
const fixtureDirs: string[] = [];
afterEach(() => {
  for (const dir of fixtureDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Keep Git and npm real; only the checks after commit messages are sentinels. */
const prepushRepo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'playbook-prepush-'));
  fixtureDirs.push(dir);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Prepush Test',
    GIT_AUTHOR_EMAIL: 'prepush@example.test',
    GIT_COMMITTER_NAME: 'Prepush Test',
    GIT_COMMITTER_EMAIL: 'prepush@example.test',
  };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
  const commit = (message: string) => {
    git('commit', '--allow-empty', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '--initial-branch=work');
  mkdirSync(join(dir, 'scripts'));
  for (const script of ['prepush.sh', 'artifact-policy.mjs']) {
    copyFileSync(join(root, 'scripts', script), join(dir, 'scripts', script));
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { prepush } }));
  writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
  mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true });
  for (const tool of ['spex', 'tsc']) {
    writeFileSync(
      join(dir, 'node_modules/.bin', tool),
      `#!/bin/sh\nprintf 'fixture: ${tool} %s\\n' "$*"\n`,
      { mode: 0o755 },
    );
  }
  git('add', '-A');
  commit('chore: initialize fixture');
  return {
    dir, git, commit,
    run: (...args: string[]) => spawnSync('npm', ['run', 'prepush', '--', ...args], {
      cwd: dir, env, encoding: 'utf8',
    }),
  };
};

/** The required status checks the operator sets on `main` (release-40). */
const REQUIRED_CHECKS = [
  'playbook (Node 20)',
  'playbook (Node 22)',
  'SPDX headers (LIC-3, LIC-4)',
  'Smoke install (global tarball)',
  'Windows storage (Node 22.19)',
];

type Matrix = Record<string, unknown> & {
  exclude?: Record<string, unknown>[];
};
type Job = { name?: string; strategy?: { matrix?: Matrix } };

/** The check name of every job the workflow runs for a pull request. */
const checkNames = (jobs: Record<string, Job>): string[] =>
  Object.entries(jobs).flatMap(([id, job]) => {
    const { exclude = [], ...axes } = job.strategy?.matrix ?? {};
    let rows: Record<string, unknown>[] = [{}];
    for (const [axis, values] of Object.entries(axes)) {
      rows = rows.flatMap((row) =>
        (values as unknown[]).map((value) => ({ ...row, [axis]: value })),
      );
    }
    rows = rows.filter(
      (row) =>
        !exclude.some((rule) =>
          Object.entries(rule).every(([axis, value]) => row[axis] === value),
        ),
    );
    return rows.map((row) =>
      job.name === undefined
        ? Object.keys(row).length === 0
          ? id
          : `${id} (${Object.values(row).join(', ')})`
        : job.name.replace(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g, (_, axis) =>
            String(row[axis]),
          ),
    );
  });

describe('merge gate (release-44)', () => {
  const workflow = parse(
    readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'),
  );

  it('runs one run per pull-request head, cancelled by its next push and never for main (release-41)', () => {
    expect(workflow.concurrency).toEqual({
      group:
        'ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.run_id }}',
      'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
    });
    expect(Object.keys(workflow.on)).toContain('pull_request');
  });

  it('requires exactly the checks of the jobs a pull request runs (release-40)', () => {
    expect(
      Object.values(workflow.jobs as Record<string, { if?: unknown }>).every(
        (job) => job.if === undefined,
      ),
    ).toBe(true);
    expect(checkNames(workflow.jobs).sort()).toEqual(
      [...REQUIRED_CHECKS].sort(),
    );
  });

  it('refuses a tree holding a conflict marker before any other check (release-42)', () => {
    expect(prepush).toBe('bash scripts/prepush.sh');

    const { dir, git, run } = prepushRepo();
    writeFileSync(
      join(dir, 'left.ts'),
      'const a = 1;\n<<<<<<< HEAD\nconst b = 2;\n=======\nconst b = 3;\n>>>>>>> origin/main\n',
    );
    git('add', '-A');

    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/conflict markers left in the tree/);
    expect(result.stderr).toMatch(/^left\.ts:2:<<<<<<< HEAD$/m);
    expect(result.stdout).not.toMatch(/checking commit messages|prepush: spex lint|fixture:|prepush: clean/);
  });

  it.each([
    ['existing branch', 'refs/remotes/origin/work', []],
    ['new branch', 'refs/remotes/origin/main', []],
    ['explicit base', 'refs/heads/destination', ['refs/heads/destination']],
  ] as const)('uses the %s and stops bad commits before lint (release-51)', (_label, base, args) => {
    const { git, commit, run } = prepushRepo();
    const common = git('rev-parse', 'HEAD');
    const badLine = 'Co-authored-by: unknown <cligent@sublang.ai>';
    const badBase = commit(`chore: existing history\n\n${badLine}`);
    // Any wrong fallback/override includes the bad base commit and fails.
    git('update-ref', 'refs/remotes/origin/main', common);
    if (args.length > 0) git('update-ref', 'refs/remotes/origin/work', common);
    git('update-ref', base, badBase);
    commit('chore: clean outgoing message');

    const clean = run(...args);
    expect(clean.status, clean.stderr).toBe(0);
    expect(clean.stdout).toMatch(/fixture: spex lint[\s\S]*fixture: tsc --noEmit[\s\S]*prepush: clean/);

    const badHead = commit(`chore: bad outgoing credit\n\n${badLine}`);
    const bad = run(...args);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain(badHead);
    expect(bad.stderr).toMatch(/actual versioned model/);
    expect(bad.stdout).not.toMatch(/prepush: spex lint|fixture:|prepush: clean/);
  });

  it.each([
    ['default base', 'refs/remotes/origin/main', []],
    ['explicit base', 'missing-destination', ['missing-destination']],
  ] as const)('refuses an unavailable %s before lint (release-51)', (_label, base, args) => {
    const { git, run } = prepushRepo();
    if (args.length > 0) git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    const result = run(...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(base);
    expect(result.stdout).not.toMatch(/prepush: spex lint|fixture:|prepush: clean/);
  });

  it('checks PR metadata on the trusted default branch instead of in package CI', () => {
    const policy = parse(readFileSync(join(root, '.github/workflows/artifact-policy.yml'), 'utf8'));
    expect(policy.on.pull_request_target.types).toEqual([
      'opened', 'reopened', 'synchronize', 'edited',
      'closed',
    ]);
    const [checkout, check] = policy.jobs['check-pr'].steps;
    expect(checkout.with).toEqual({
      ref: 'refs/heads/${{ github.event.repository.default_branch }}',
      'persist-credentials': false,
    });
    expect(policy.jobs['check-pr'].permissions.statuses).toBe('write');
    expect(check.run).toBe('node scripts/artifact-policy.mjs pr-status "$PR_HEAD"');
    expect(policy.on.release.types).toEqual(['published', 'edited']);
    expect(policy.jobs['release-text-audit'].steps.map((step: { run?: string }) => step.run)).toContain(
      'node scripts/artifact-policy.mjs release-event',
    );
    expect(JSON.stringify(workflow.jobs)).not.toMatch(/check-commit-messages|commit-range|pr-status/);
  });
});
