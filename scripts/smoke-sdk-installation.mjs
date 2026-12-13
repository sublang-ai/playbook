#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync, renameSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const scriptRoot = dirname(fileURLToPath(import.meta.url));
// Run the actual installed front end. The two launch hooks are tripwires,
// never substitutes for the real runtime or credential checks.
const faultDriver = `
import { fileURLToPath } from 'node:url';
import { runPlaybookCli } from './reference/sdlc/code.playbook/bin/playbook.js';
const home = process.argv[2];
let stderr = '';
let launches = 0;
function forbidden() {
  launches++;
  throw Error('PRE_AGENT_BOUNDARY_CROSSED');
}
const result = await runPlaybookCli({
  argv: ['--no-provision'], homeDir: home, userConfigPath: home + '/playbook.config.yaml',
  env: { PATH: process.env.PATH, HOME: home },
  stdout: { write() { return true; } }, stderr: { write(text) { stderr += text; return true; } },
  spawn: forbidden, launchManagedTmuxPlay: forbidden,
});
console.log(JSON.stringify({ code: result.code, stderr, launches,
  cligent: fileURLToPath(import.meta.resolve('@sublang/cligent')) }));
`;

export function verifySdkInstallShapes(tarball, root, existingGlobalPrefix, sharedCache = join(root, 'npm-cache'), environment = process.env) {
  mkdirSync(root, { recursive: true });
  let sequence = 0;
  function run(command, args, cwd = root) {
    const start = Date.now();
    console.log(`[SDK installation ${sequence + 1}] ${command} ${args.join(' ')}`);
    const env = { ...environment, NODE_PATH: '', npm_config_fund: 'false', npm_config_cache: sharedCache };
    delete env.npm_config_prefix;
    delete env.NPM_CONFIG_PREFIX;
    const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
      timeout: command === 'npm' ? 300000 : 30000, env });
    writeFileSync(join(root, String(++sequence).padStart(3, '0') + '.json'), JSON.stringify({
      command, args, cwd, startedAt: new Date(start).toISOString(), elapsedMs: Date.now() - start,
      exitCode: result.status, stdout: result.stdout, stderr: result.stderr, error: result.error?.message,
    }, null, 2));
    if (result.error || result.status !== 0) throw Error(`SDK installation check failed: ${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
    return result.stdout.trim();
  }
  function probe(owner, allowedRoot, expectation = 'available') {
    writeFileSync(join(owner, 'smoke-adapters.mjs'), readFileSync(join(scriptRoot, 'smoke-adapters.mjs')));
    return JSON.parse(run('node', ['./smoke-adapters.mjs', expectation, allowedRoot], owner));
  }
  function frontendFault(playbook, owner, record, shape, damaged) {
    const home = mkdtempSync(join(root, 'fault-home-'));
    // For the native fault, let both credential predicates pass without keys.
    // For the absent SDK, require both independent credential failures too.
    if (damaged === 'native') {
      mkdirSync(join(home, '.claude'));
      mkdirSync(join(home, '.codex'));
    }
    writeFileSync(join(home, 'playbook.config.yaml'), JSON.stringify({
      captain: { adapter: 'claude', model: 'claude-fable-5-2' },
      players: {
        'sdk.coder': { adapter: 'claude', model: 'claude-fable-5-2' },
        'sdk.reviewer': { adapter: 'codex', model: 'gpt-6.1-sol' },
      },
      playbooks: {
        code: { from: '@sublang/playbook/code/registry', roles: { coder: 'sdk.coder' } },
        review: { from: '@sublang/playbook/review/registry', roles: { coder: 'sdk.coder', reviewer: 'sdk.reviewer' } },
      },
    }));
    const driver = join(playbook, '.sdk-fault-guard.mjs');
    writeFileSync(driver, faultDriver);
    const { code, stderr, cligent, launches } = JSON.parse(run('node', [driver, home], playbook));
    assert(realpathSync(cligent).startsWith(realpathSync(owner) + '/'), cligent);
    assert.equal(launches, 0, stderr);
    assert(code > 0 && code !== 127, stderr);
    const { id, readiness } = record;
    assert(stderr.includes(id + ': ' + readiness.diagnostic), stderr);
    assert.equal(stderr.includes('Adapters not ready: claude, codex'), damaged === 'sdk', stderr);
    const pkg = JSON.parse(readFileSync(join(playbook, 'package.json')));
    const spec = pkg.name + '@' + pkg.version;
    const guidance = readiness.repair.guidance;
    if (guidance.kind === 'host' && guidance.owner === pkg.name) {
      assert.equal(realpathSync(guidance.path), realpathSync(playbook));
      assert(stderr.includes('Running package to repair: ' + spec), stderr);
      if (shape !== 'exec') assert(stderr.includes('playbook.js --no-provision'), stderr);
    }
    if (shape === 'exec') assert(stderr.includes('npx -y -p ' + spec + ' playbook --no-provision'), stderr);
    return { id, damaged, guidance, code, launches };
  }

  function verifyShape(shape, playbook, modules, siblings) {
    const owner = join(modules, '@sublang/cligent');
    const allowed = shape === 'exec' ? modules : playbook;
    const manifest = JSON.parse(readFileSync(join(playbook, 'package.json')));
    assert(manifest.dependencies['@sublang/cligent']);
    for (const name of ['@opencode-ai/sdk', 'opencode-ai', '@sublang/slc']) {
      assert(!existsSync(join(modules, name)), 'Unexpected dependency: ' + name);
    }
    const first = probe(owner, allowed);
    const decoys = [];
    try {
      for (const { sdk } of first.records) {
        assert.equal(manifest.dependencies[sdk], '*');
        for (const group of ['devDependencies', 'optionalDependencies', 'peerDependencies'])
          assert.equal(manifest[group]?.[sdk], undefined);
        const decoy = join(siblings, sdk);
        mkdirSync(dirname(decoy), { recursive: true });
        mkdirSync(decoy);
        decoys.push(decoy);
        writeFileSync(join(decoy, 'package.json'), JSON.stringify({ name: sdk, version: '0.0.1', main: 'index.js' }));
        writeFileSync(join(decoy, 'index.js'), "throw Error('Unrelated SDK loaded');");
      }
      const shadow = probe(owner, allowed);
      assert.deepEqual(shadow.records, first.records, shape + ' sibling changed SDK resolution');
    } finally {
      for (const decoy of decoys) rmSync(decoy, { recursive: true });
    }

    const faults = [];
    for (const { id, sdkRoot, native } of first.records) {
      for (const [damaged, path] of [['sdk', sdkRoot], ['native', native.path]]) {
        const held = path + '.smoke-held';
        renameSync(path, held);
        try {
          const failed = probe(owner, allowed, 'missing-' + id).records.find(item => item.id === id);
          assert.equal(Boolean(failed.readiness.installed), damaged === 'native');
          faults.push(frontendFault(playbook, owner, failed, shape, damaged));
        } finally {
          renameSync(held, path);
        }
      }
    }
    assert.deepEqual(probe(owner, allowed).records, first.records);
    return { ...first, siblingSdkIgnored: true, faults };
  }

  const globalPrefix = existingGlobalPrefix ?? join(root, 'global');
  if (!existingGlobalPrefix) run('npm', ['install', '-g', '--prefix', globalPrefix,
    '--no-audit', '--no-fund', '--prefer-offline', tarball]);
  const playbook = join(globalPrefix, 'lib/node_modules/@sublang/playbook');
  const global = verifyShape('global', playbook, join(playbook, 'node_modules'), join(globalPrefix, 'lib/node_modules'));

  const nested = join(root, 'nested'); mkdirSync(nested, { recursive: true });
  writeFileSync(join(nested, 'package.json'), '{"private":true}');
  run('npm', ['install', '--install-strategy=nested', '--omit=dev', '--no-audit', '--no-fund', '--prefer-offline', tarball], nested);
  const consumer = join(nested, 'node_modules/@sublang/playbook');
  const nestedReport = verifyShape('nested', consumer, join(consumer, 'node_modules'), join(nested, 'node_modules'));

  const ephemeral = join(root, 'ephemeral'); mkdirSync(ephemeral, { recursive: true });
  writeFileSync(join(ephemeral, 'package.json'), '{"private":true}');
  const bin = run('npm', ['exec', '--yes', '--package=' + tarball, '--call', 'command -v playbook'], ephemeral);
  const cacheRelative = relative(realpathSync(sharedCache), realpathSync(bin));
  if (cacheRelative === '..' || cacheRelative.startsWith('../') || isAbsolute(cacheRelative))
    throw Error('Ephemeral command was not acquired in the isolated npm cache');
  const execModules = dirname(dirname(bin));
  const execPlaybook = join(execModules, '@sublang/playbook');
  // npm exec hoists the SDKs beside Cligent. A copy private to Playbook
  // would fool a harness importing from Playbook instead of Cligent.
  const execReport = verifyShape('exec', execPlaybook, execModules, join(execPlaybook, 'node_modules'));
  const agentCalls = [global, nestedReport, execReport]
    .flatMap(report => report.faults)
    .reduce((sum, fault) => sum + fault.launches, 0);
  const result = { global, nested: nestedReport, ephemeral: { ...execReport, bin }, agentCalls };
  writeFileSync(join(root, 'result.json'), JSON.stringify(result, null, 2));
  return ['global, nested and ephemeral tarball-only SDK acquisition verified',
    'both SDKs and native executables verified in each shape, with sibling checks and 12 pre-agent refusals'];
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tarball = resolve(process.argv[2]);
  const root = process.env.PLAYBOOK_SDK_SMOKE_EVIDENCE_DIR ?? mkdtempSync(join(tmpdir(), 'playbook-sdk-installation-'));
  console.log('SDK installation evidence: ' + root);
  console.log(verifySdkInstallShapes(tarball, root).join('\n'));
}
