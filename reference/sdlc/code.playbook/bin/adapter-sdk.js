// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getAgentRuntimeReadiness } from '@sublang/cligent';

const manifestPath = fileURLToPath(new URL('../../../../package.json', import.meta.url));

export function detectEphemeralNpxInstall(moduleUrl = import.meta.url) {
  return fileURLToPath(moduleUrl).split(sep).includes('_npx');
}

export function shellQuote(value) {
  if (/^[a-zA-Z0-9_./:=@-]+$/.test(value)) {
    return value;
  }
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

// Keep the successful verdicts too. A new npm exec package set can use a
// different tree, so it needs all the lineup's externally supplied SDKs.
export async function runtimeFailureLines(adapters, {
  getAgentRuntimeReadiness: probe = getAgentRuntimeReadiness,
  ephemeralNpx = detectEphemeralNpxInstall(),
  invocation,
}) {
  const results = await Promise.all([...new Set(adapters)].map(async (adapter) => {
    try {
      return { adapter, verdicts: await probe(adapter) };
    } catch (error) {
      return { adapter, error: error instanceof Error ? error.message : String(error) };
    }
  }));

  const lines = [];
  const hosts = [];
  for (const { adapter, verdicts, error } of results) {
    if (error !== undefined) {
      lines.push(`  ${adapter}: runtime probe failed: ${error}`);
      continue;
    }
    for (const verdict of verdicts) {
      if (verdict.state !== 'missing' && verdict.state !== 'unsupported') continue;
      // Cligent's diagnostic already includes the exact installation-specific
      // instructions, including cases where installing a package cannot help.
      lines.push(`  ${adapter}: ${verdict.diagnostic}`);
      if (verdict.repair.guidance.kind === 'host') hosts.push(verdict.repair.guidance);
    }
  }
  if (lines.length === 0) return [];

  lines.unshift('Adapter runtimes not usable:');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const self = `${manifest.name}@${manifest.version}`;
  const repairSelf = hosts.some(({ owner, path }) =>
    owner === manifest.name && resolve(path) === dirname(manifestPath));
  if (repairSelf) lines.push(`  Running package to repair: ${self}`);

  if (ephemeralNpx || repairSelf) {
    const command = ephemeralNpx
      ? ['npx', '-y', '-p', self]
      : ['node', fileURLToPath(new URL('./playbook.js', import.meta.url))];
    if (ephemeralNpx) {
      const peers = new Set();
      for (const { verdicts } of results) {
        for (const { target, repair } of verdicts ?? []) {
          if (target.kind === 'peer' && !Object.hasOwn(manifest.dependencies, target.package)) {
            peers.add(repair.spec);
          }
        }
      }
      for (const peer of peers) command.push('-p', peer);
      command.push('playbook');
    }
    lines.push('  After repair, re-run:', `    ${[...command, ...invocation].map(shellQuote).join(' ')}`);
  }
  return [...lines, ''];
}
