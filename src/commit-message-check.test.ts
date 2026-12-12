// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { execFileSync, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const checker = fileURLToPath(
  new URL('../scripts/check-commit-messages.sh', import.meta.url),
);
const sessionPrefixes = [
  ...Object.entries({
    'claude.ai': ['code', 'chat', 'share'],
    'chatgpt.com': ['codex', 'c', 'share'],
    'chat.openai.com': ['codex', 'c', 'share'],
  }).flatMap(([host, routes]) => routes.map((route) => `https://${host}/${route}/`)),
  'codex://threads/',
];
const directories: string[] = [];
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  ),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Fixture Author',
  GIT_AUTHOR_EMAIL: 'author@example.com',
  GIT_COMMITTER_NAME: 'Fixture Author',
  GIT_COMMITTER_EMAIL: 'author@example.com',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
  LC_ALL: 'C',
};

function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'playbook-commit-messages-'));
  directories.push(dir);
  return dir;
}

function git(dir: string, args: string[], input?: string) {
  return execFileSync('git', args, {
    cwd: dir,
    env,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

function check(dir: string, base: string, head: string) {
  return spawnSync('bash', [checker, base, head], { cwd: dir, env, encoding: 'utf8' });
}

function repository(baseMessage = 'chore: Start fixture') {
  const dir = directory();
  git(dir, ['init', '-q', '--template=']);
  const tree = git(dir, ['mktree'], '');
  const commit = (message: string, parents: string[] = []) =>
    git(dir, ['commit-tree', tree, ...parents.flatMap((p) => ['-p', p])], message);
  const base = commit(baseMessage);
  return { dir, base, commit, check: (head: string, from = base) => check(dir, from, head) };
}

function expectViolations(
  run: SpawnSyncReturns<string>,
  violations: Record<string, string[]>,
) {
  expect(run.status).toBe(1);
  const diagnostics = run.stderr.split('\n');
  for (const [hash, lines] of Object.entries(violations)) {
    for (const line of lines) {
      expect(
        diagnostics.some((diagnostic) => diagnostic.includes(hash) && diagnostic.includes(line)),
        `missing diagnostic for ${hash}: ${line}`,
      ).toBe(true);
    }
  }
}

function expectError(run: SpawnSyncReturns<string>) {
  expect(run.status).toBe(2);
  expect(run.stderr.trim()).not.toBe('');
}

afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('commit message check (git-10)', () => {
  it('accepts no credits and multiple exact versioned or role-only credits', () => {
    const repo = repository();
    const uncredited = repo.commit('An unconstrained subject.\n\nNo IR is required.', [repo.base]);
    const head = repo.commit(
      [
        'chore: Credit contributors',
        '',
        'Co-authored-by: gpt-6.3-astra (coder) <cligent@sublang.ai>',
        'Co-authored-by: Claude Fable 5.2 (reviewer) <cligent@sublang.ai>',
        'Co-authored-by: Claude-Opus-4.8[1m] (maintainer) <cligent@sublang.ai>',
        'Co-authored-by: Model_2.0-Alpha[A1] (coder) <cligent@sublang.ai>',
        'Co-authored-by: coder <cligent@sublang.ai>',
        'Co-authored-by: reviewer <cligent@sublang.ai>',
        'Co-authored-by: maintainer <cligent@sublang.ai>',
      ].join('\n'),
      [uncredited],
    );
    expect(repo.check(head).status).toBe(0);
  });

  it('reports every malformed credit even outside the trailer block', () => {
    const repo = repository();
    const aliases = ['default', 'inherit', 'fable', 'opus', 'sonnet', 'codex', 'claude', 'unknown'];
    const models = [
      ...aliases.flatMap((alias) => [alias, alias.toUpperCase()]),
      'opus[1m]', 'Claude[1m]', '6-gpt', 'Model', 'gpt  6', 'gpt/6',
      'Claudé-5', 'gpt-6[1-m]',
    ];
    const lines = [
      ...models.map((model) => `Co-authored-by: ${model} (coder) <cligent@sublang.ai>`),
      'Co-authored-by: gpt-6 (author) <cligent@sublang.ai>',
      'Co-authored-by: gpt-6 (Coder) <cligent@sublang.ai>',
      'Co-authored-by: coder <other@example.com>',
      'Co-authored-by: gpt-6 (coder) <cligent@SUBLANG.ai>',
      'Co-authored-by:  coder <cligent@sublang.ai>',
      'Co-authored-by coder <cligent@sublang.ai>',
      'Co-authored-by: coder <cligent@sublang.ai> extra',
      'co-AUTHORED-by: coder <cligent@sublang.ai>',
      '  Co-authored-by: coder <cligent@sublang.ai>',
      '\tco-AUTHORED-by: coder <cligent@sublang.ai>',
      'Co-authored-by-other: coder <cligent@sublang.ai>',
    ];
    const head = repo.commit(
      `chore: Credit fixture\n\n${lines.join('\n')}\n\nExplanatory prose ends the message.`,
      [repo.base],
    );
    expectViolations(repo.check(head), { [head]: lines });
  });

  it('uses colon-only Git trailer parsing and rejects continued credits', () => {
    const repo = repository();
    git(repo.dir, ['config', 'trailer.separators', '=']);
    const clean = repo.commit(
      'chore: Explain context\n\nThis is prose: it explains why.\n\nReviewed-by=ordinary text',
      [repo.base],
    );
    expect(repo.check(clean).status).toBe(0);
    const trailers = [
      'Signed-off-by: Fixture <author@example.com>',
      'Claude-Session: fixture',
      'Claude-Session: https://claude.ai/code/trailer-session',
    ];
    const head = repo.commit(
      `chore: Trailer fixture\n\n${trailers.join('\n')}\nCo-authored-by: coder <cligent@sublang.ai>\n continued credit`,
      [clean],
    );
    expectViolations(repo.check(head, clean), { [head]: [...trailers, ' continued credit'] });
  });

  it('exempts only a lone GitHub title on a real two-parent merge', () => {
    const repo = repository();
    const left = repo.commit('chore: Left parent', [repo.base]);
    const right = repo.commit('chore: Right parent', [repo.base]);
    const subject = 'Merge pull request #123 from example/topic';
    const title = 'feat: Improve the fixture';
    const merge = repo.commit(`${subject}\n\n${title}`, [left, right]);
    expect(repo.check(merge).status).toBe(0);

    const cases = [
      { message: `${subject}\n\n${title}`, parents: [left], line: title },
      { message: `Merge branch topic\n\n${title}`, parents: [left, right], line: title },
      {
        message: `${subject}\n\n${title}\n\nSigned-off-by: Fixture <author@example.com>`,
        parents: [left, right],
        line: 'Signed-off-by: Fixture <author@example.com>',
      },
    ];
    for (const { message, parents, line } of cases) {
      const hash = repo.commit(message, parents);
      expectViolations(repo.check(hash), { [hash]: [line] });
    }
  });

  it('rejects every session route, case-insensitively, throughout messages', () => {
    const repo = repository();
    const urls = [
      ...sessionPrefixes.map((prefix) => `${prefix}abc`),
      'http://claude.ai/chat/abc',
      'HTTPS://APP.CLAUDE.AI/CHAT/abc',
      'https://user@claude.ai:443/code/abc',
      'http://chatgpt.com/c/abc',
      'https://app.chatgpt.com/codex/abc',
      'HTTP://APP.CHAT.OPENAI.COM/SHARE/abc',
      'CODEX://THREADS/abc',
    ];
    const lines = [
      'chore: Inspect https://claude.ai/code/subject',
      ...urls.map((url) => `See (${url}) for the agent conversation.`),
      'Session-Link: https://chatgpt.com/c/trailer',
    ];
    const head = repo.commit(lines.join('\n\n'), [repo.base]);
    expectViolations(repo.check(head), { [head]: lines });

    const title = 'feat: Inspect https://chatgpt.com/c/merge-session';
    const left = repo.commit('chore: Left parent', [repo.base]);
    const right = repo.commit('chore: Right parent', [repo.base]);
    const merge = repo.commit(`Merge pull request #124 from example/topic\n\n${title}`, [left, right]);
    expectViolations(repo.check(merge), { [merge]: [title] });
  });

  it('accepts ordinary links, query parameters, and empty session route prefixes', () => {
    const repo = repository();
    const links = [
      ...sessionPrefixes, 'https://claude.ai/code/?session=abc',
      'https://chatgpt.com/c/#section', 'https://claude.ai/code//abc',
      'https://github.com/example/repo/blob/main/session/README.md',
      'https://github.com/example/repo/tree/main/sessions/abc',
      ...['session', 'session_id', 'sessionId'].map((key) => `https://docs.example.com/page?${key}=abc`),
      'https://claude.ai.evil.example/chat/abc', 'https://chatgpt.com/chat/abc',
      'https://claude.ai/c/abc', 'ftp://claude.ai/chat/abc',
    ];
    const head = repo.commit(
      `chore: Link documentation\n\n${links.map((url) => `Read (${url}) for context.`).join('\n')}`,
      [repo.base],
    );
    expect(repo.check(head).status).toBe(0);
  });

  it('reports both bad commits including one reachable only through the second parent', () => {
    const repo = repository();
    const firstLine = 'Co-authored-by: default (reviewer) <cligent@sublang.ai>';
    const secondLine = 'Read https://claude.ai/chat/second-parent for context.';
    const first = repo.commit(`chore: First parent\n\n${firstLine}`, [repo.base]);
    const second = repo.commit(`chore: Second parent\n\n${secondLine}`, [repo.base]);
    const merge = repo.commit('Merge pull request #125 from example/topic\n\nfeat: Join parents', [first, second]);
    expectViolations(repo.check(merge), { [first]: [firstLine], [second]: [secondLine] });
  });

  it('ignores violations in the base history for clean and empty ranges', () => {
    const repo = repository('chore: Base https://claude.ai/chat/old-session');
    const clean = repo.commit('chore: Clean descendant', [repo.base]);
    for (const run of [repo.check(clean), repo.check(repo.base)]) {
      expect(run.status).toBe(0);
    }
  });

  it('returns error status and diagnostics for either unresolved revision', () => {
    const repo = repository();
    for (const run of [repo.check('missing-head'), repo.check(repo.base, 'missing-base')]) {
      expectError(run);
    }
  });

  it('refuses shallow history even for an empty range', () => {
    const repo = repository();
    const head = repo.commit('chore: Clone tip', [repo.base]);
    git(repo.dir, ['update-ref', 'refs/heads/fixture', head]);
    git(repo.dir, ['symbolic-ref', 'HEAD', 'refs/heads/fixture']);
    const clone = directory();
    git(repo.dir, ['clone', '-q', '--depth=1', '--no-checkout', `file://${repo.dir}`, clone]);
    expectError(check(clone, head, head));
  });

  it('reports a Git failure outside a repository', () => {
    expectError(check(directory(), 'HEAD', 'HEAD'));
  });
});
