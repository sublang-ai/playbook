#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Copied into the installed Cligent. Resolve each SDK from the same module
// scope as the adapter, then its native package from the SDK's own scope.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { accessSync, constants, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAgentRuntimeReadiness, locateAgentExecutable } from '@sublang/cligent';

const [expectation, allowedRoot] = process.argv.slice(2);
const root = realpathSync(allowedRoot);
const owner = realpathSync(dirname(fileURLToPath(import.meta.url)));
function owned(path, parent = root) {
  const real = realpathSync(path);
  assert(real.startsWith(parent + sep), `${real} escaped ${parent}`);
  return real;
}
owned(owner);

function sdkExecutable(id, entry, sdk) {
  // Constructing the Codex client selects its executable without starting
  // a thread. Compare that actual selection, even if the platform package
  // contains other executables.
  if (id === 'codex') return new sdk.Codex().exec.executablePath;
  const musl = process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime;
  const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}${musl ? '-musl' : ''}`;
  return createRequire(entry).resolve(pkg + (process.platform === 'win32' ? '/claude.exe' : '/claude'));
}

const records = [];
for (const [id, name] of [
  ['claude', '@anthropic-ai/claude-agent-sdk'],
  ['codex', '@openai/codex-sdk'],
]) {
  const verdicts = await getAgentRuntimeReadiness(id);
  assert.equal(verdicts.length, 1);
  const [readiness] = verdicts;
  assert.equal(readiness.target.package, name);
  if (expectation === 'missing-' + id) {
    assert.equal(readiness.state, 'missing', JSON.stringify(readiness));
    assert(readiness.diagnostic && readiness.repair.guidance.kind);
    records.push({ id, sdk: name, readiness });
    continue;
  }
  assert(['satisfied', 'untested'].includes(readiness.state), JSON.stringify(readiness));
  const sdkRoot = owned(join(readiness.resolvedFrom, name));
  const entry = owned(fileURLToPath(import.meta.resolve(name)), sdkRoot);
  const sdk = await import(name);
  assert.equal(JSON.parse(readFileSync(join(sdkRoot, 'package.json'))).version, readiness.installed);
  const native = locateAgentExecutable(id);
  assert.equal(native.state, 'present', JSON.stringify(native));
  const path = owned(native.path);
  assert.equal(path, realpathSync(sdkExecutable(id, entry, sdk)), id + ' executable identity');
  accessSync(path, constants.X_OK);
  records.push({ id, sdk: name, sdkRoot, native, readiness,
    nativeSHA256: createHash('sha256').update(readFileSync(path)).digest('hex') });
}
console.log(JSON.stringify({ owner, cligentVersion: JSON.parse(readFileSync(join(owner, 'package.json'))).version,
  allowedRoot: root, expectation, records }));
