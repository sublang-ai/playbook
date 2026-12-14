// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, vi } from 'vitest';
import { parse } from 'yaml';
import { attachSessionHints, validateSessionHints } from '../bin/portable-codec.js';
import { runPlaybookCli } from '../bin/playbook.js';
import * as captain from '../playbook-captain.js';
import { readFixtureManifest } from './session-persistence.js';
import { turn } from './upgrade-cli.mjs';

const require = createRequire(import.meta.url);
const published = resolve(dirname(require.resolve('playbook-v20/runtime')), '..');
const current = fileURLToPath(new URL('../../../../', import.meta.url));
const driver = fileURLToPath(new URL('./upgrade-cli.mjs', import.meta.url));

export async function createFixture(root: string, command: string, { review = false, bundled = false } = {}) {
  expect(JSON.parse(await readFile(join(published, 'package.json'), 'utf8'))).toMatchObject({
    name: '@sublang/playbook', version: '20.0.0',
  });
  const cwd = join(root, 'repo');
  await mkdir(cwd);
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd });
  execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd });
  execFileSync('git', ['commit', '--allow-empty', '-qm', 'baseline'], { cwd });
  const engine = join(root, 'node_modules/@sublang/playbook');
  await mkdir(dirname(engine), { recursive: true });
  await symlink(published, engine, 'junction');
  await symlink(await realpath(join(current, 'node_modules/xstate')), join(root, 'node_modules/xstate'), 'junction');
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  // The saved catalog binds the definition and path. Keep both unchanged.
  const playbooks: Record<string, unknown> = {};
  const names = bundled ? [] : review ? [command, 'review'] : [command];
  for (const name of names) {
    if (name !== 'custom') {
      for (const suffix of ['fsm', 'playbook', 'registry']) {
        const file = name + '.' + suffix + '.js';
        await copyFile(join(published, 'reference/sdlc', name + '.playbook', file), join(root, file));
      }
    }
    const roles = name === 'custom' ? {} : name === 'code'
      ? { coder: 'coder' } : { coder: 'coder', reviewer: 'reviewer' };
    playbooks[name] = { from: join(root, name + '.registry.js'), roles };
  }
  const config = bundled ? parse(await readFile(join(published,
    'reference/sdlc/code.playbook/playbook.config.template.yaml'), 'utf8')) : {
    captain: { adapter: 'claude', model: 'captain-model' },
    players: {
      coder: { adapter: 'claude', model: 'coder-model' },
      reviewer: { adapter: 'claude', model: 'reviewer-model' },
    },
    playbooks,
  };
  if (bundled) {
    // Preserve the shipped catalog, package specifiers and bindings. Only the
    // provider model names change so the scripted transport can identify calls.
    config.captain.model = 'captain-model';
    config.players['dev.coder'].model = 'coder-model';
    config.players['dev.reviewer'].model = 'reviewer-model';
  }
  await writeFile(join(root, 'config.yaml'), JSON.stringify(config));

  type Options = {
    sessionId?: string;
    number?: number;
    scenario?: 'nested' | 'cohort' | 'fail-player' | 'fail-captain' | 'interrupt';
    text?: string;
    action?: object;
    recover?: boolean;
  };
  function installed(installation: string, options: Options) {
    const child = spawnSync(process.execPath, [driver, installation, root, command, JSON.stringify(options)], {
      cwd, encoding: 'utf8', maxBuffer: 2 ** 22,
      env: { ...process.env, SPEX_HOME: root, HOME: root, XDG_STATE_HOME: join(root, '.local/state') },
    });
    if (child.error) throw child.error;
    if (options.scenario === 'interrupt') {
      expect(child.signal, child.stderr).toBe('SIGKILL');
      return;
    }
    expect(child.status, child.stderr).toBe(0);
    return JSON.parse(child.stdout);
  }
  return {
    write: (options: Options = {}) => installed(published, options),
    // Recover a killed writer under the same scratch machine identity.
    reopen: (sessionId: string, options: Options) => installed(current, { ...options, sessionId }),
    read: (id: string) => readFixtureManifest(join(root, 'sessions', id + '.json')),
    async source(record: Awaited<ReturnType<typeof readFixtureManifest>>) {
      const file = join(root, 'sessions', record.sessionId);
      const hints = JSON.parse(await readFile(file + '.hints.json', 'utf8'));
      const source = captain.assertPlaybookCaptainShellSnapshot(attachSessionHints(
        record.snapshot, validateSessionHints(hints, await readFile(file + '.json'), record),
      ));
      if (source.mode !== 'engaged.parked') throw new Error('expected a parked job');
      expect(source.frames.at(-1)!.runtime.recoveryCheckpoint).not.toHaveProperty('call');
      return { hints, source };
    },
    // The child has exited. Keep the saved files, paths and definitions in place.
    async upgrade() {
      await rm(engine);
      await symlink(current, engine, 'junction');
    },
    run: (id: string, options: Options = {}) =>
      turn(runPlaybookCli, root, command, id, options.number ?? 2, options),
  };
}

// Intercept only the boundary between the real shell and the host. In
// particular a rejected export must have already passed shell verification.
type Snapshot = captain.PlaybookCaptainShellSnapshot;
export function interceptExport(change: (snapshot: Snapshot) => Snapshot | undefined, directSource?: Snapshot) {
  const create = captain.createPlaybookCaptainShell;
  return vi.spyOn(captain, 'createPlaybookCaptainShell').mockImplementation((...args) => {
    const shell = create(...args);
    return {
      ...shell,
      restore: (session, saved) => shell.restore(session, directSource ?? saved),
      exportSnapshot() {
        const snapshot = shell.exportSnapshot();
        return snapshot && change(snapshot);
      },
    };
  });
}
