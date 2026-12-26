#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// The package check of reference-packages-5: every reference playbook is one
// publishable spec package that loads from this checkout and from a project
// that adds it by path. Needs an installed checkout, npm and the network.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { parse, stringify } from 'yaml';

// The first major of the packages for an artifact schema: 1.x declares schema 3, which this engine refuses.
const FIRST_MAJOR = { 4: 2 };
const IDS = ['branch', 'code', 'decide', 'dev', 'inspect', 'pr', 'review'];
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const reference = join(root, 'reference');
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'playbook-reference-packages-')));
// Neither tool may read or write the caller's own Spex or playbook settings.
const env = { ...process.env, HOME: join(scratch, 'home'), SPEX_HOME: join(scratch, 'home/.spex') };
const run = (command, args, cwd) => execFileSync(command, args, { cwd, env, encoding: 'utf8' });
const spex = (args, cwd) => run('npx', ['--yes', '@sublang/spex@8.0.0-beta.4', ...args], cwd);

const bundle = (id) => `playbooks/${id}/${id}.playbook`;
const registry = (id) => `${id}/${bundle(id)}/${id}.registry.js`;
const compiled = (id) => ['fsm', 'playbook', 'registry'].flatMap((part) =>
  ['ts', 'js', 'd.ts'].map((extension) => `${bundle(id)}/${id}.${part}.${extension}`));
const maintained = (id) => [`playbooks/${id}/${id}.md`, `${bundle(id)}/${id}.gears.md`, ...compiled(id)];
const published = (id) => ['meta.yaml', `playbooks/${id}/package.json`, ...maintained(id)].sort();
const generated = (id, path) =>
  path.startsWith(`${bundle(id)}/.slc-verify/`) ||
  ['fsm.coverage', 'fsm.introspect', 'gears-fsm', 'prompt-contract']
    .some((check) => path === `${bundle(id)}/${id}.${check}.test.ts`);

const read = (id, path) => readFileSync(join(reference, id, path), 'utf8');
const manifests = Object.fromEntries(IDS.map((id) => [id, parse(read(id, 'meta.yaml'))]));

function checkManifest(id) {
  const { version, description, dependencies = {}, ...rest } = manifests[id];
  assert.deepEqual(rest, {
    format: 3, org: 'sublang', name: id, license: 'Apache-2.0', main: [`playbooks/${id}`],
  }, `${id}: meta.yaml`);
  assert.match(version, /^\d+\.\d+\.\d+/, `${id}: version`);
  assert.ok(description, `${id}: description`);
  const calls = read(id, `${bundle(id)}/${id}.gears.md`).matchAll(/Captain shall call playbook `([^`]+)`/g);
  assert.deepEqual(
    Object.keys(dependencies).sort(),
    [...new Set([...calls].map(([, called]) => `sublang/${called}`))].sort(),
    `${id}: dependencies are not the playbooks it calls`,
  );
  // Installing the packages together checks that each range admits its version.
  for (const range of Object.values(dependencies)) assert.match(range, /^\^/, `${id}: dependency range`);
}

function checkFiles(id, tracked) {
  const folder = `reference/${id}/`;
  const others = tracked
    .filter((path) => path.startsWith(folder))
    .map((path) => path.slice(folder.length))
    .filter((path) => !generated(id, path));
  assert.deepEqual(others.sort(), published(id), `${id}: tracked files`);
  const names = new Set(maintained(id).map((path) => basename(path)));
  assert.deepEqual(
    tracked.filter((path) => names.has(basename(path)) &&
      !path.startsWith(folder) && !path.startsWith('reference/compilation-evidence/')),
    [], `${id}: second copy`,
  );
  const preview = spex(['publish', `sublang/${id}`, '--dry-run'], reference);
  const listed = preview.slice(preview.indexOf('Files (')).split('\n').slice(1).map((line) => line.trim()).filter(Boolean);
  assert.deepEqual(listed.sort(), published(id), `${id}: published files`);
}

function checkImports(id) {
  for (const path of compiled(id)) {
    for (const { fileName } of ts.preProcessFile(read(id, path)).importedFiles) {
      const inside = fileName.startsWith('.') &&
        published(id).includes(relative(join(reference, id), resolve(reference, id, dirname(path), fileName)));
      const engine = /^@sublang\/playbook\/(?!(?:[^/]+)\/(?:playbook|registry)$)/.test(fileName);
      assert.ok(inside || engine || fileName === 'xstate', `${id}: ${path} imports ${fileName}`);
    }
  }
}

async function checkCheckoutLoads(id) {
  const path = join(reference, registry(id));
  assert.equal(
    realpathSync(createRequire(path).resolve('@sublang/playbook/playbook-captain')),
    join(reference, 'sdlc/code.playbook/playbook-captain.js'),
    `${id}: @sublang/playbook is not this checkout`,
  );
  const { default: entry } = await import(pathToFileURL(path).href);
  assert.equal(entry.id, id, `${id}: registry`);
  assert.ok(Number.parseInt(manifests[id].version, 10) >= FIRST_MAJOR[entry.artifactSchema],
    `${id}: version ${manifests[id].version} is of an earlier artifact schema than ${entry.artifactSchema}`);
}

function checkInstalledLoads() {
  const project = join(scratch, 'project');
  mkdirSync(project);
  for (const id of IDS) cpSync(join(reference, id), join(project, id), { recursive: true });
  writeFileSync(join(project, 'package.json'), '{"private":true,"type":"commonjs"}\n');
  writeFileSync(join(project, 'spex.yaml'), stringify({
    format: 2,
    registry: 'https://spex.sublang.ai',
    packages: Object.fromEntries(IDS.map((id) => [`sublang/${id}`, { path: id }])),
  }));
  spex(['install'], project);
  const listed = run(process.execPath, [
    join(reference, 'sdlc/code.playbook/bin/playbook.js'), '--list',
    ...IDS.flatMap((id) => ['--module', `${id}=./${registry(id)}`]),
  ], project);
  for (const id of IDS) assert.match(listed, new RegExp(`^/${id}  `, 'm'), `${id}: not loaded by playbook`);
}

try {
  mkdirSync(env.SPEX_HOME, { recursive: true });
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0');
  for (const id of IDS) {
    checkManifest(id);
    checkFiles(id, tracked);
    checkImports(id);
    await checkCheckoutLoads(id);
  }
  checkInstalledLoads();
  console.log(`reference packages: ${IDS.length} publish and load`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
