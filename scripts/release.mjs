// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// The release workflow's own steps (release-7): `check` before the full
// checks, then `tag`, `npm` and `github` once they pass. Each publishing
// step leaves what an earlier attempt already completed as it is.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateReleaseTag } from './check-release-metadata.mjs';

const PACKAGE = '@sublang/playbook';

export function releaseChannel(tag) {
  return tag.includes('-rc.') ? 'rc-global-cli' : 'latest';
}

export function authorizedCandidatePull(pulls, { repo, sha, ref }) {
  return pulls.find(
    (pr) =>
      pr.state === 'open' &&
      pr.base?.ref === 'main' &&
      pr.base?.repo?.full_name === repo &&
      pr.head?.repo?.full_name === repo &&
      pr.head?.sha === sha &&
      ref === `refs/heads/${pr.head?.ref}`,
  );
}

/** The commit the tag names, or undefined when there is no such tag. */
async function tagCommit(github, tag) {
  let object = (await github(`git/ref/tags/${tag}`))?.object;
  while (object?.type === 'tag') {
    object = (await github(`git/tags/${object.sha}`))?.object;
    if (!object) throw new Error(`cannot read what tag ${tag} names`);
  }
  return object?.sha;
}

async function requireTag(github, { tag, sha }) {
  if ((await tagCommit(github, tag)) !== sha)
    throw new Error(`tag ${tag} is not at the checked commit ${sha}`);
}

/** Refuse a source or version that may not be released. */
export async function checkSource(services, release) {
  const { github, published } = services;
  const { tag, repo, sha, ref } = release;
  if (releaseChannel(tag) === 'latest') {
    if (ref !== 'refs/heads/main')
      throw new Error('a stable release must be dispatched from main');
  } else if (
    !authorizedCandidatePull(
      (await github(`commits/${sha}/pulls?per_page=100`)) ?? [],
      { repo, sha, ref },
    )
  )
    throw new Error(
      'a candidate must be dispatched from the branch of an open same-repository PR into main, at its current head',
    );
  const tagged = await tagCommit(github, tag);
  if (tagged !== undefined && tagged !== sha)
    throw new Error(`tag ${tag} already names another commit, ${tagged}`);
  if (await github(`releases/tags/${tag}`))
    throw new Error(`${tag} is already released`);
  if (tagged === undefined && (await published(tag.slice(1))))
    throw new Error(`${PACKAGE}@${tag.slice(1)} is already on npm without its tag`);
}

/** Create the tag at the checked commit; never move one. */
export async function createTag({ github }, { tag, sha }) {
  const tagged = await tagCommit(github, tag);
  if (tagged === sha) return 'kept';
  if (tagged !== undefined)
    throw new Error(`tag ${tag} already names another commit, ${tagged}`);
  await github('git/refs', { ref: `refs/tags/${tag}`, sha });
  return 'created';
}

/** Publish the checked tarball, or confirm that npm already holds it. */
export async function publishPackage(services, release) {
  const { github, published, npm } = services;
  const { tag, tarball } = release;
  await requireTag(github, release);
  const existing = await published(tag.slice(1));
  if (existing) {
    const sha512 = createHash('sha512')
      .update(await readFile(tarball))
      .digest('base64');
    if (existing.dist?.integrity !== `sha512-${sha512}`)
      throw new Error(`npm holds other bytes as ${PACKAGE}@${tag.slice(1)}`);
    return 'kept';
  }
  npm([
    'publish',
    tarball,
    '--provenance',
    '--access',
    'public',
    '--tag',
    releaseChannel(tag),
  ]);
  return 'created';
}

export async function createRelease({ github }, release) {
  const { tag, notes } = release;
  await requireTag(github, release);
  if (await github(`releases/tags/${tag}`)) return 'kept';
  await github('releases', {
    tag_name: tag,
    name: tag,
    body: notes,
    prerelease: releaseChannel(tag) !== 'latest',
  });
  return 'created';
}

async function main([command, ...args]) {
  const env = (name) => {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  const release = {
    tag: env('TAG'),
    repo: env('GITHUB_REPOSITORY'),
    sha: env('GITHUB_SHA'),
    ref: env('GITHUB_REF'),
  };
  const token = env('GH_TOKEN');
  /** Read a path, or post a body to it; a missing record reads as undefined. */
  const github = async (path, body) => {
    const response = await fetch(
      `https://api.github.com/repos/${release.repo}/${path}`,
      {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
        },
        body: body && JSON.stringify(body),
      },
    );
    if (response.status === 404 && !body) return undefined;
    if (!response.ok)
      throw new Error(
        `GitHub ${path}: HTTP ${response.status} ${await response.text()}`,
      );
    return response.json();
  };
  const published = async (version) => {
    const response = await fetch(
      `https://registry.npmjs.org/${PACKAGE.replace('/', '%2F')}/${version}`,
    );
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`npm registry: HTTP ${response.status}`);
    return response.json();
  };
  const npm = (npmArgs) => execFileSync('npm', npmArgs, { stdio: 'inherit' });
  const services = { github, published, npm };

  validateReleaseTag({
    tag: release.tag,
    manifestText: await readFile('package.json', 'utf8'),
  });
  if (command === 'check' && args.length === 0)
    await checkSource(services, release);
  else if (command === 'tag' && args.length === 0)
    console.log(`tag ${release.tag}: ${await createTag(services, release)}`);
  else if (command === 'npm' && args.length === 1)
    console.log(
      `npm package: ${await publishPackage(services, {
        ...release,
        tarball: resolve(args[0]),
      })}`,
    );
  else if (command === 'github' && args.length === 1)
    console.log(
      `GitHub release: ${await createRelease(services, {
        ...release,
        notes: await readFile(args[0], 'utf8'),
      })}`,
    );
  else throw new Error('usage: release.mjs check | tag | npm <tarball> | github <notes>');
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
