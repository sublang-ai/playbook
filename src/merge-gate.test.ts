// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// The merge-gate and full-checks audits (release-44, release-57; DR-095,
// DR-126).

import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { fullChecksOnly } from '../vitest.merge.config.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const { prepush } = scripts;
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

type Step = Record<string, unknown> & {
  name?: string;
  if?: unknown;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
};
type Job = Record<string, unknown> & {
  name?: string;
  uses?: string;
  'runs-on'?: string;
  strategy?: { matrix?: Record<string, unknown> };
  steps?: Step[];
};
type Workflow = { on: Record<string, unknown>; jobs: Record<string, Job> };

const readWorkflow = (name: string): Workflow =>
  parse(readFileSync(join(root, '.github/workflows', name), 'utf8'));

/** The commands a job runs, in order. */
const commands = (job: Job): string[] =>
  (job.steps ?? []).flatMap((step) => (step.run === undefined ? [] : [step.run]));

/** Where a job runs: its runner and the Node version it sets up. */
const platform = (job: Job): unknown[] => [
  job['runs-on'],
  ...(job.steps ?? [])
    .filter((step) => step.uses?.startsWith('actions/setup-node@'))
    .map((step) => step.with?.['node-version']),
];

/** Every place a job or step may be skipped, or may fail unnoticed. */
const loopholes = (workflow: Workflow): string[] =>
  Object.entries(workflow.jobs).flatMap(([id, job]) =>
    [job, ...(job.steps ?? [])].flatMap((part) =>
      ['if', 'continue-on-error']
        .filter((key) => key in part)
        .map((key) => `${id}: ${part === job ? 'job' : part.name}: ${key}`),
    ),
  );

/** The test files a Vitest command line selects, relative and sorted. */
const testFiles = (...args: string[]): string[] =>
  execFileSync(
    join(root, 'node_modules/.bin/vitest'),
    ['list', '--filesOnly', ...args],
    { cwd: root, encoding: 'utf8' },
  )
    .trim()
    .split('\n')
    .sort();

describe('merge gate (release-44)', () => {
  const workflow = readWorkflow('ci.yml') as Workflow & { concurrency: unknown };

  it('runs one run per pull-request head, cancelled by its next push and never for main (release-41)', () => {
    expect(workflow.concurrency).toEqual({
      group:
        'ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.run_id }}',
      'cancel-in-progress': "${{ github.event_name == 'pull_request' }}",
    });
    expect(Object.keys(workflow.on)).toContain('pull_request');
  });

  it('reports one check, which skips and tolerates nothing (release-40)', () => {
    expect(
      Object.entries(workflow.jobs).map(([id, job]) => job.name ?? id),
    ).toEqual(['checks']);
    expect(workflow.jobs.checks.strategy).toBeUndefined();
    expect(platform(workflow.jobs.checks)).toEqual(['ubuntu-latest', 22]);
    expect(loopholes(workflow)).toEqual([]);
  });

  it('runs the static checks, the build and the fast tests (release-55)', () => {
    const run = commands(workflow.jobs.checks);
    expect(run).toEqual(
      expect.arrayContaining([
        'bash scripts/check-spdx.sh',
        'pnpm exec spex lint',
        'pnpm build',
        'node scripts/check-reference-packages.mjs',
        'pnpm test:merge',
      ]),
    );
    const unchanged = run.findIndex((command) =>
      command.includes('git status --porcelain --untracked-files=all'),
    );
    expect(unchanged).toBe(run.indexOf('pnpm build') + 1);
    expect(run[unchanged]).toMatch(/^\s*exit 1$/m);
    expect(scripts['test:merge']).toBe(
      'vitest run --config vitest.merge.config.ts',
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

describe('full checks (release-57)', () => {
  const full = readWorkflow('full-checks.yml');

  it('can be called and dispatched, and call the merge checks whole', () => {
    expect(Object.keys(full.on).sort()).toEqual([
      'workflow_call',
      'workflow_dispatch',
    ]);
    expect(full.jobs['merge-checks']).toEqual({
      uses: './.github/workflows/ci.yml',
    });
    expect(Object.keys(readWorkflow('ci.yml').on)).toContain('workflow_call');
    // A check in another such workflow would gate merging only.
    expect(
      readdirSync(join(root, '.github/workflows')).filter((name) =>
        ['pull_request', 'push'].some((event) => event in readWorkflow(name).on),
      ),
    ).toEqual(['ci.yml']);
  });

  it('let no job be skipped or fail unnoticed', () => {
    expect(loopholes(full)).toEqual([
      // This step only keeps the receipts of a smoke that may have failed.
      'package: Retain SDK installation receipts: if',
    ]);
  });

  it('run every check the merge checks skip', () => {
    const { test, package: pack, 'windows-storage': windows } = full.jobs;
    expect(Object.keys(full.jobs).sort()).toEqual([
      'merge-checks',
      'package',
      'test',
      'windows-storage',
    ]);

    expect(test.strategy?.matrix).toEqual({ 'node-version': [20, 22] });
    expect(platform(test)).toEqual([
      'ubuntu-latest',
      '${{ matrix.node-version }}',
    ]);
    expect(commands(test)).toEqual(
      expect.arrayContaining(['pnpm test', 'pnpm build']),
    );

    expect(platform(pack)).toEqual(['ubuntu-latest', 22]);
    expect(commands(pack)).toEqual([
      expect.stringMatching(/^npm pack /m),
      'node scripts/smoke-sdk-installation.mjs "$RUNNER_TEMP/npm-package/package.tgz"',
    ]);

    expect(platform(windows)).toEqual(['windows-latest', '22.19.0']);
    const native = [
      'windows-storage',
      'private-paths',
      'repository-entry-namespace',
      'repository-entry-admission',
      'repository-entry-scopes',
      'repository-entry-retirement',
      'repository-entry',
    ].map((name) => `reference/sdlc/code.playbook/${name}.integration.test.ts`);
    expect(
      commands(windows)
        .filter((command) => command.startsWith('pnpm exec vitest run '))
        .flatMap((command) => command.trim().split(/\s+/).slice(4)),
    ).toEqual(native);
  });

  it('run every test file, those the merge checks leave out included', () => {
    const tracked = execFileSync(
      'git',
      // Compilation evidence is a frozen record, not a suite.
      ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'src', 'reference', ':!reference/compilation-evidence'],
      { cwd: root, encoding: 'utf8' },
    )
      .split('\n')
      .filter((file) => file.endsWith('.test.ts'))
      .sort();
    const alone = 'src/cligent-release-capabilities.test.ts';
    expect(scripts.test).toBe(
      `spex lint && vitest run --exclude ${alone} && vitest run ${alone}`,
    );
    expect(
      [...testFiles('--exclude', alone), ...testFiles(alone)].sort(),
    ).toEqual(tracked);

    expect(
      [
        ...testFiles('--config', 'vitest.merge.config.ts'),
        ...fullChecksOnly,
      ].sort(),
    ).toEqual(tracked);
  });
});
