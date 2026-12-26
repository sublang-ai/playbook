// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/**
 * Makes `folder` a repository with one commit, as CODE, DECIDE and REVIEW run
 * in. The identity is the repository's own: a hosted machine may have none.
 */
export function initWorktree(
  folder = mkdtempSync(join(realpathSync(tmpdir()), 'playbook-worktree-')),
): string {
  mkdirSync(folder, { recursive: true });
  git(folder, 'init', '--quiet', '--initial-branch=main');
  for (const [key, value] of [
    ['user.name', 'Test'], ['user.email', 'test@example.invalid'],
    ['commit.gpgsign', 'false'], ['core.autocrlf', 'false'],
  ]) git(folder, 'config', key!, value!);
  writeFileSync(join(folder, 'base.txt'), 'base\n');
  git(folder, 'add', 'base.txt');
  git(folder, 'commit', '--quiet', '-m', 'base');
  return folder;
}

/** Brings lost changes back with the command that a refused check printed. */
export function bringBack(folder: string, printed: string, ...names: string[]): void {
  const command = /"git (--literal-pathspecs restore --source=\S+ --worktree --)"/.exec(printed);
  if (command === null) throw new Error(`no way back in: ${printed}`);
  git(folder, ...command[1]!.split(' '), ...names);
}

/** Leaves the new commit that a phase of Coder ends with, and returns it. */
export function commitWork(folder: string, message = 'work'): string {
  git(folder, 'commit', '--quiet', '--allow-empty', '-m', message);
  return git(folder, 'rev-parse', 'HEAD');
}
