// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const checker = fileURLToPath(new URL('../scripts/artifact-policy.mjs', import.meta.url));
const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repository() {
  const cwd = mkdtempSync(join(tmpdir(), 'artifact-policy-range-'));
  directories.push(cwd);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Policy Test',
    GIT_AUTHOR_EMAIL: 'policy@example.test',
    GIT_COMMITTER_NAME: 'Policy Test',
    GIT_COMMITTER_EMAIL: 'policy@example.test',
  };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

  git('init', '-q');
  const tree = git('write-tree');
  const commit = (message: string, parents: string[] = []) =>
    git('commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', message);
  const base = commit('chore: initialize fixture');
  return {
    base,
    commit,
    check: (head: string, from = base) =>
      spawnSync(process.execPath, [checker, 'commit-range', from, head], {
        cwd,
        env,
        encoding: 'utf8',
      }),
  };
}

describe('artifact policy commit range (git-10)', () => {
  it('accepts specific model credits alongside ordinary Git trailers', () => {
    const repo = repository();
    const head = repo.commit(
      'chore: amend credits\n\nCo-authored-by: GPT-6.2 Sol (coder) <cligent@sublang.ai>\nCo-authored-by: Claude Martin <human@example.test>\nSigned-off-by: Dana <dana@example.test>',
      [repo.base],
    );
    expect(repo.check(head).status).toBe(0);
  });

  it('reports violations on the main line and a second merge parent', () => {
    const repo = repository();
    const first = repo.commit('chore: first\n\nCo-authored-by: default (reviewer) <cligent@sublang.ai>', [repo.base]);
    const second = repo.commit('chore: second\n\nClaude-Session: placeholder', [repo.base]);
    const merge = repo.commit('Merge prior work', [first, second]);
    const result = repo.check(merge);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(first);
    expect(result.stderr).toContain(second);
  });

  it('ignores violations already contained in the base', () => {
    const repo = repository();
    const base = repo.commit('chore: previous attribution\n\nCo-authored-by: reviewer <cligent@sublang.ai>', [repo.base]);
    const head = repo.commit('chore: new work', [base]);
    expect(repo.check(head, base).status).toBe(0);
    expect(repo.check(base, base).status).toBe(0);
  });
});
