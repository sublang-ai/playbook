// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { candidateInstallArgs, verifyInstalledRuntimes } from '../acceptance/installed-candidate.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function moduleAt(root: string, name: string, source: string): string {
  const dir = join(root, 'node_modules', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, type: 'module', exports: { '.': { import: './index.js' } } }));
  writeFileSync(join(dir, 'index.js'), source);
  return dir;
}

function fixture(state = 'satisfied') {
  const root = mkdtempSync(join(tmpdir(), 'playbook-acceptance-install-'));
  roots.push(root);
  const install = join(root, 'consumer');
  const playbook = moduleAt(install, '@sublang/playbook', '');
  const probe = `
    import { dirname } from 'node:path';
    import { fileURLToPath } from 'node:url';
    export async function getAgentRuntimeReadiness(agent) {
      const sdk = agent === 'claude' ? '@anthropic-ai/claude-agent-sdk' : '@openai/codex-sdk';
      const entry = import.meta.resolve(sdk);
      await import(sdk);
      return [{ target: { package: sdk }, state: ${JSON.stringify(state)},
        resolvedFrom: dirname(dirname(dirname(fileURLToPath(entry)))), diagnostic: 'fixture native executable refused; repair this installation' }];
    }
  `;
  return { root, install, playbook, probe };
}

function sdks(root: string) {
  for (const sdk of ['@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk']) {
    moduleAt(root, sdk, 'export const loaded = true;');
  }
}

it('installs only the candidate in both acceptance installation shapes', () => {
  expect(candidateInstallArgs('/candidate.tgz')).toEqual([
    'install', '--no-package-lock', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', '/candidate.tgz',
  ]);
  expect(candidateInstallArgs('/candidate.tgz', '/prefix')).toEqual([
    'install', '-g', '--prefix', '/prefix', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', '/candidate.tgz',
  ]);
});

it.each(['satisfied', 'untested', 'unknown'])('probes Playbook-resolved import-only Cligent and SDKs with %s verdicts', (state) => {
  const f = fixture(state);
  moduleAt(f.install, '@sublang/cligent', `throw new Error('wrong sibling Cligent');`);
  moduleAt(f.playbook, '@sublang/cligent', f.probe);
  sdks(f.playbook);
  expect(() => verifyInstalledRuntimes(f.install, f.playbook, true)).not.toThrow();
});

it('admits the consumer-hoisted Cligent but refuses it for the global nested-copy requirement', () => {
  const f = fixture();
  moduleAt(f.install, '@sublang/cligent', f.probe);
  sdks(f.install);
  expect(() => verifyInstalledRuntimes(f.install, f.playbook)).not.toThrow();
  expect(() => verifyInstalledRuntimes(f.install, f.playbook, true)).toThrow('Playbook resolved Cligent outside its installation');
});

it('does not let global sibling SDKs stand in for Playbook dependencies', () => {
  const f = fixture();
  moduleAt(f.playbook, '@sublang/cligent', f.probe);
  sdks(f.install);
  expect(() => verifyInstalledRuntimes(f.install, f.playbook, true)).toThrow('resolved outside the candidate installation');
});

it('rejects SDKs loaded from above the isolated installation', () => {
  const f = fixture();
  moduleAt(f.playbook, '@sublang/cligent', f.probe);
  sdks(f.root);
  expect(() => verifyInstalledRuntimes(f.install, f.playbook)).toThrow('resolved outside the candidate installation');
});

it('rejects a symlink to an SDK outside the installation even in a local module tree', () => {
  const f = fixture();
  moduleAt(f.playbook, '@sublang/cligent', f.probe);
  const sdk = '@openai/codex-sdk';
  sdks(f.root);
  moduleAt(f.playbook, '@anthropic-ai/claude-agent-sdk', '');
  mkdirSync(join(f.playbook, 'node_modules/@openai'));
  symlinkSync(join(f.root, 'node_modules', sdk), join(f.playbook, 'node_modules', sdk), 'dir');
  expect(() => verifyInstalledRuntimes(f.install, f.playbook)).toThrow('resolved outside the candidate installation');
});

it('rejects a Cligent selected outside the isolated installation', () => {
  const f = fixture();
  moduleAt(f.root, '@sublang/cligent', f.probe);
  sdks(f.root);
  expect(() => verifyInstalledRuntimes(f.install, f.playbook)).toThrow('Playbook resolved Cligent outside its installation');
});

it.each(['missing', 'unsupported'])('refuses %s readiness with the installed Cligent diagnostic', (state) => {
  const f = fixture(state);
  moduleAt(f.playbook, '@sublang/cligent', f.probe);
  sdks(f.playbook);
  expect(() => verifyInstalledRuntimes(f.install, f.playbook)).toThrow('fixture native executable refused; repair this installation');
});

it('does not mistake a present but unloadable SDK for a ready runtime', () => {
  const f = fixture();
  moduleAt(f.playbook, '@sublang/cligent', f.probe);
  sdks(f.playbook);
  writeFileSync(join(f.playbook, 'node_modules/@openai/codex-sdk/index.js'), `throw new Error('damaged Codex SDK');`);
  expect(() => verifyInstalledRuntimes(f.install, f.playbook)).toThrow('damaged Codex SDK');
});
