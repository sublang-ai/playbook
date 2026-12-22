// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// The hosted release audit (release-30, release-54, DR-126): the workflow's
// structure, then its own steps against a scripted GitHub and npm.

import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import {
  checkSource,
  createRelease,
  createTag,
  publishPackage,
} from '../scripts/release.mjs';

type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, string> };
type Job = { if?: unknown; needs?: string | string[]; uses?: string; permissions?: Record<string, string>; steps?: Step[] };

const workflowsDir = fileURLToPath(new URL('../.github/workflows', import.meta.url));
const read = (name: string) => readFileSync(join(workflowsDir, name), 'utf8');
const workflow = parse(read('release.yml'));
const jobs = workflow.jobs as Record<string, Job>;

describe('hosted release workflow', () => {
  it('starts only by dispatch, and no workflow starts from a tag', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    expect(workflow.on.workflow_dispatch.inputs.tag.required).toBe(true);
    expect(workflow.concurrency).toEqual({
      group: 'release',
      'cancel-in-progress': false,
    });
    for (const name of readdirSync(workflowsDir)) {
      const { on } = parse(read(name));
      expect(Object.keys(on), name).not.toContain('create');
      // A push trigger without a branch filter also fires for tags.
      if ('push' in on) expect(on.push, name).toEqual({ branches: ['main'] });
    }
  });

  it('publishes only after the source check and the full checks', () => {
    expect(Object.keys(jobs)).toEqual(['prepare', 'full-checks', 'release']);
    expect(jobs['full-checks']).toEqual({
      needs: 'prepare',
      uses: './.github/workflows/full-checks.yml',
    });
    expect(jobs.release.needs).toEqual(['prepare', 'full-checks']);
    expect(read('release.yml')).not.toMatch(/^\s*(?:- )?(?:if|continue-on-error):/m);
  });

  it('checks out nothing but the dispatched commit', () => {
    for (const name of ['ci.yml', 'full-checks.yml', 'release.yml']) {
      for (const job of Object.values(parse(read(name)).jobs) as Job[]) {
        const checkouts = (job.steps ?? []).filter((step) =>
          step.uses?.startsWith('actions/checkout@'),
        );
        expect(checkouts).toHaveLength(job.steps ? 1 : 0);
        for (const step of checkouts) {
          expect(step.with?.ref).toBeUndefined();
          expect(step.with?.repository).toBeUndefined();
        }
      }
    }
  });

  it('checks the metadata, source and exact notes before the full checks', () => {
    expect(jobs.prepare.steps!.flatMap(({ run }) => run ?? [])).toEqual([
      'node scripts/check-release-metadata.mjs "$TAG" "$RUNNER_TEMP/release-notes.md"',
      'node scripts/release.mjs check',
      'node scripts/artifact-policy.mjs release-file "$GITHUB_SHA" "$RUNNER_TEMP/release-notes.md"',
    ]);
    expect(jobs.prepare.steps!.at(-1)).toMatchObject({
      uses: expect.stringMatching(/^actions\/upload-artifact@/),
      with: { name: 'release-notes' },
    });
  });

  it('publishes the checked tarball and notes, tag first', () => {
    const { steps } = jobs.release as { steps: Step[] };
    expect(steps.flatMap(({ run }) => run ?? [])).toEqual([
      'npm install -g npm@11.8.0',
      'echo "$PACKAGE_SHA256  $RUNNER_TEMP/npm-package/package.tgz" | sha256sum --check --strict',
      'node scripts/release.mjs tag',
      'node scripts/release.mjs npm "$RUNNER_TEMP/npm-package/package.tgz"',
      'node scripts/release.mjs github "$RUNNER_TEMP/release-notes/release-notes.md"',
    ]);
    expect(
      steps
        .filter(({ uses }) => uses?.startsWith('actions/download-artifact@'))
        .map((step) => step.with),
    ).toEqual([
      { name: 'npm-package', path: '${{ runner.temp }}/npm-package' },
      { name: 'release-notes', path: '${{ runner.temp }}/release-notes' },
    ]);
    expect(
      steps.find(({ run }) => run?.includes('sha256sum'))?.env,
    ).toEqual({
      PACKAGE_SHA256: '${{ needs.full-checks.outputs.package-sha256 }}',
    });

    const full = parse(read('full-checks.yml'));
    expect(full.on.workflow_call.outputs['package-sha256'].value).toBe(
      '${{ jobs.package.outputs.sha256 }}',
    );
    const kept = full.jobs.package.steps.at(-1);
    expect(kept.uses).toMatch(/^actions\/upload-artifact@/);
    expect(kept.with).toMatchObject({
      name: 'npm-package',
      path: '${{ runner.temp }}/npm-package/package.tgz',
    });
  });

  it('gives write access and OIDC to the publishing job alone', () => {
    for (const name of ['ci.yml', 'full-checks.yml', 'release.yml']) {
      const parsed = parse(read(name));
      expect(parsed.permissions, name).toEqual({ contents: 'read' });
      const writers = Object.entries(parsed.jobs as Record<string, Job>)
        .filter(([, job]) => Object.values(job.permissions ?? {}).includes('write'))
        .map(([id]) => id);
      expect(writers, name).toEqual(name === 'release.yml' ? ['release'] : []);
      expect(read(name), name).not.toMatch(/NODE_AUTH_TOKEN|NPM_TOKEN|secrets\./i);
      for (const job of Object.values(parsed.jobs) as Job[]) {
        for (const step of job.steps ?? []) {
          expect(step.run ?? '', name).not.toMatch(/\$\{\{\s*(?:inputs|github)\b/);
        }
      }
    }
    expect(jobs.release.permissions).toEqual({
      contents: 'write',
      'id-token': 'write',
    });
  });
});

describe('release steps', () => {
  const sha = 'a'.repeat(40);
  const other = 'b'.repeat(40);
  const repo = 'sublang-ai/playbook';
  const stable = { tag: 'v6.2.1', repo, sha, ref: 'refs/heads/main' };
  const candidate = { tag: 'v6.3.0-rc.1', repo, sha, ref: 'refs/heads/feat' };
  const pull = {
    state: 'open',
    base: { ref: 'main', repo: { full_name: repo } },
    head: { ref: 'feat', sha, repo: { full_name: repo } },
  };
  let dir: string;
  let tarball: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'playbook-release-'));
    tarball = join(dir, 'package.tgz');
    writeFileSync(tarball, 'checked bytes');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const integrity = (bytes: string) =>
    `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

  /** GitHub and npm as one release sees them; writes land in the records. */
  const services = (state: {
    records?: Record<string, unknown>;
    npm?: string;
  } = {}) => {
    const records: Record<string, unknown> = { ...state.records };
    let onNpm = state.npm;
    const writes: string[] = [];
    return {
      writes,
      github: async (path: string, body?: Record<string, unknown>) => {
        if (body === undefined) return records[path];
        writes.push(path);
        if (path === 'git/refs') {
          records[`git/ref/tags/${String(body.ref).replace('refs/tags/', '')}`] = {
            object: { type: 'commit', sha: body.sha },
          };
        } else records[`releases/tags/${String(body.tag_name)}`] = body;
        return body;
      },
      published: async () =>
        onNpm === undefined ? undefined : { dist: { integrity: integrity(onNpm) } },
      npm: (args: string[]) => {
        writes.push(`npm ${args.filter((arg) => arg !== tarball).join(' ')}`);
        onNpm = readFileSync(args[1], 'utf8');
      },
      records,
    };
  };
  const taggedAt = (tag: string, commit: string) => ({
    [`git/ref/tags/${tag}`]: { object: { type: 'commit', sha: commit } },
  });

  it('admits a stable release from main and a candidate from its PR branch', async () => {
    await checkSource(services(), stable);
    await checkSource(
      services({ records: { [`commits/${sha}/pulls?per_page=100`]: [pull] } }),
      candidate,
    );
  });

  it.each([
    ['another branch', { ref: 'refs/heads/feat' }],
    ['a tag', { ref: 'refs/tags/v6.2.1' }],
  ])('refuses a stable release from %s', async (_label, source) => {
    await expect(
      checkSource(services(), { ...stable, ...source }),
    ).rejects.toThrow('must be dispatched from main');
  });

  it.each([
    ['no pull request', []],
    ['a closed one', [{ ...pull, state: 'closed' }]],
    ['one with a later head', [{ ...pull, head: { ...pull.head, sha: other } }]],
    ['one from another branch', [{ ...pull, head: { ...pull.head, ref: 'other' } }]],
    ['one into another base', [{ ...pull, base: { ...pull.base, ref: 'next' } }]],
    ['a fork', [{ ...pull, head: { ...pull.head, repo: { full_name: 'x/playbook' } } }]],
  ])('refuses a candidate with %s', async (_label, pulls) => {
    await expect(
      checkSource(
        services({ records: { [`commits/${sha}/pulls?per_page=100`]: pulls } }),
        candidate,
      ),
    ).rejects.toThrow(/open same-repository PR into main/);
  });

  it('refuses a tag at another commit, before the checks and at publication', async () => {
    const lightweight = services({ records: taggedAt(stable.tag, other) });
    const annotated = services({
      records: {
        [`git/ref/tags/${stable.tag}`]: { object: { type: 'tag', sha: 'c'.repeat(40) } },
        [`git/tags/${'c'.repeat(40)}`]: { object: { type: 'commit', sha: other } },
      },
    });
    for (const service of [lightweight, annotated]) {
      await expect(checkSource(service, stable)).rejects.toThrow(/another commit/);
      await expect(createTag(service, stable)).rejects.toThrow(/another commit/);
      await expect(
        publishPackage(service, { ...stable, tarball }),
      ).rejects.toThrow(/not at the checked commit/);
      await expect(
        createRelease(service, { ...stable, notes: 'notes' }),
      ).rejects.toThrow(/not at the checked commit/);
      expect(service.writes).toEqual([]);
    }
  });

  it('refuses a version already released, or on npm without its tag', async () => {
    await expect(
      checkSource(
        services({
          records: {
            ...taggedAt(stable.tag, sha),
            [`releases/tags/${stable.tag}`]: {},
          },
        }),
        stable,
      ),
    ).rejects.toThrow('already released');
    await expect(
      checkSource(services({ npm: 'checked bytes' }), stable),
    ).rejects.toThrow('already on npm');
  });

  it.each([
    [stable, 'latest', false],
    [candidate, 'rc-global-cli', true],
  ])('publishes $tag once, however often its steps run', async (release, channel, prerelease) => {
    const service = services();
    for (const outcome of ['created', 'kept']) {
      expect(await createTag(service, release)).toBe(outcome);
      expect(await publishPackage(service, { ...release, tarball })).toBe(outcome);
      expect(await createRelease(service, { ...release, notes: 'notes' })).toBe(outcome);
    }
    expect(service.writes).toEqual([
      'git/refs',
      `npm publish --provenance --access public --tag ${channel}`,
      'releases',
    ]);
    expect(service.records[`releases/tags/${release.tag}`]).toEqual({
      tag_name: release.tag,
      name: release.tag,
      body: 'notes',
      prerelease,
    });
  });

  it('lets a partly finished release resume and refuses other bytes on npm', async () => {
    const partial = { records: taggedAt(stable.tag, sha), npm: 'other bytes' };
    await checkSource(services(partial), stable);
    await expect(
      publishPackage(services(partial), { ...stable, tarball }),
    ).rejects.toThrow('other bytes');
  });
});
