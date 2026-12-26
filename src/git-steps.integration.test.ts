// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

// Proves the command texts under reference/git-steps/ on real repositories,
// each run through `sh -c` in a fresh process from a folder outside this
// checkout, as a playbook's script step runs them.

import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { reviewMachine } from '../reference/review/playbooks/review/review.playbook/review.fsm.js';
import { machineSteps } from '../reference/sdlc/code.playbook/test-support/machine-items.js';

// A checkout on Windows may end its lines with CRLF; a machine holds LF alone.
const read = (path: string): string =>
  readFileSync(new URL(`../reference/${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const text = (name: string): string => read(`git-steps/${name}.sh`);
const texts = {
  observe: text('observe'),
  reviewed: text('observe-reviewed'),
  committed: text('committed'),
  unchanged: text('unchanged'),
  setup: text('setup'),
};

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'playbook-git-steps-')));
afterAll(() => rm(scratch, { recursive: true, force: true }), 300_000);
// The commands run synchronously, and Vitest gives up on a worker that stays
// silent for a minute: let it report between tests and within a long one.
const report = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
afterEach(report);

// A home of its own, so that no user's configuration decides a result, nor Git's
// housekeeping, which goes on in the background after a commit.
const configured = join(scratch, 'gitconfig');
writeFileSync(
  configured,
  '[user]\n\tname = Step Test\n\temail = step@example.invalid\n[init]\n\tdefaultBranch = main\n[protocol "file"]\n\tallow = always\n[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n',
);
const anonymous = join(scratch, 'gitconfig-anonymous');
writeFileSync(anonymous, '[init]\n\tdefaultBranch = main\n');
const environment = (config = configured): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: '1',
  };
  for (const name of Object.keys(env)) {
    if (/^GIT_(AUTHOR|COMMITTER)_|^GIT_(DIR|WORK_TREE|INDEX_FILE)$|^EMAIL$/.test(name)) {
      delete env[name];
    }
  }
  return env;
};

interface Result {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function run(command: string, cwd: string, env = environment()): Result {
  const { status, stdout, stderr } = spawnSync('sh', ['-c', command], {
    cwd,
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { status, stdout, stderr };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: environment(),
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

function write(repo: string, path: string, content: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

function commit(repo: string, message = 'work'): string {
  git(repo, 'add', '--all');
  git(repo, 'commit', '--quiet', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

/** Commits these paths alone, whatever else is staged. */
function only(repo: string, ...paths: string[]): void {
  git(repo, 'add', '--', ...paths);
  git(repo, 'commit', '--quiet', '-m', 'work', '--', ...paths);
}

/** Commits a file of the work's own, beside whatever else has changed. */
function own(repo: string): void {
  write(repo, 'own.txt', 'own\n');
  only(repo, 'own.txt');
}

const folder = (): string => mkdtempSync(join(scratch, 'folder-'));

/** A repository with one commit holding a.txt, b.txt, gone.txt and an ignore rule. */
function repository(): string {
  const repo = folder();
  git(repo, 'init', '--quiet');
  write(repo, 'a.txt', 'a\n');
  write(repo, 'b.txt', 'b\n');
  write(repo, 'gone.txt', 'gone\n');
  write(repo, '.gitignore', '*.log\n');
  commit(repo, 'base');
  return repo;
}

function observe(repo: string): string {
  const result = run(texts.observe, repo);
  expect(result).toMatchObject({ status: 0 });
  return result.stdout;
}

/** Puts in a value as the runtime does: as a whole single-quoted word. */
const word = (value: string) => (): string => `'${value.replaceAll("'", `'\\''`)}'`;
const check = (before: string): string => texts.committed.replace("'<before>'", word(before));
const committed = (repo: string, before: string): Result => run(check(before), repo);
const still = (before: string): string => texts.unchanged.replace("'<before>'", word(before));
/** REVIEW's observation, for this commit under review. */
const observeAt = (reviewed: string): string => texts.reviewed.replace("'<evaluated-revision>'", word(reviewed));
const unchanged = (repo: string, before: string): Result => run(still(before), repo);

function expectAccepted(result: Result, repo: string): void {
  expect(result).toMatchObject({
    status: 0,
    stdout: git(repo, 'rev-parse', 'HEAD'),
  });
}

/** A refusal prints its reason, on standard error too. */
function expectRefused(result: Result, ...reasons: string[]): void {
  for (const reason of reasons) {
    expect(result.stdout).toContain(reason);
    expect(result.stderr).toContain(reason);
  }
  expect(result.status).not.toBe(0);
}

/** What the check says of the paths, and of the commit, before it says how to put them right. */
function reasons({ stdout }: Result): string[] {
  const lines = stdout.split('\n');
  return lines.slice(0, lines.findIndex((line) => /^(A lost file was|Commit the work on top of) /.test(line)));
}

/** Of a long reason standard output has the end, in whole lines, well within the 16 KiB a step may print. */
function expectShort({ stdout, stderr }: Result): void {
  const mark = '(and more)\n';
  expect(stdout.startsWith(mark)).toBe(true);
  expect(stderr.endsWith(`\n${stdout.slice(mark.length)}`)).toBe(true);
  expect(stdout).toContain('Commit the work on top of');
  expect(Buffer.byteLength(stdout)).toBeLessThan(8_100);
  expect(Buffer.byteLength(stdout)).toBeGreaterThan(7_000);
}

/** Puts the folder back as it was observed, on a commit of the work's own. */
function putRight(repo: string, before: string): void {
  const [head, files] = before.split(' ');
  git(repo, 'reset', '--quiet', '--soft', head!);
  for (const name of readdirSync(repo)) {
    if (name !== '.git') rmSync(join(repo, name), { recursive: true });
  }
  git(repo, 'read-tree', '--reset', '-u', files!);
  git(repo, 'read-tree', head!);
  own(repo);
}

/** Every byte and time of the Git files that say what a repository holds. */
function gitState(repo: string): unknown {
  const directory = join(repo, '.git');
  return {
    entries: readdirSync(directory).sort(),
    index: readFileSync(join(directory, 'index')).toString('base64'),
    indexTime: statSync(join(directory, 'index')).mtimeMs,
    refs: git(repo, 'for-each-ref'),
    head: readFileSync(join(directory, 'HEAD'), 'utf8'),
    status: git(repo, '--no-optional-locks', 'status', '--porcelain=v2', '--untracked-files=all'),
  };
}

it('the texts hold their placeholders and nothing else that reads as one', () => {
  const placeholders = (command: string): string[] =>
    command.split('\n').filter((line) => !line.startsWith('#')).join('\n').match(/<[^<>\n]+>/g) ?? [];
  expect(placeholders(texts.observe)).toEqual([]);
  expect(placeholders(texts.reviewed)).toEqual(['<evaluated-revision>']);
  expect(placeholders(texts.setup)).toEqual([]);
  expect(placeholders(texts.committed)).toEqual(['<before>']);
  expect(placeholders(texts.unchanged)).toEqual(['<before>']);
});

it('each Source holds the texts as they stand here', () => {
  for (const [id, names] of [
    ['code', ['setup', 'observe', 'committed']],
    ['decide', ['setup', 'observe', 'committed']],
    ['review', ['reviewed', 'committed', 'unchanged']],
  ] as const) {
    const source = read(`${id}/playbooks/${id}/${id}.md`);
    for (const name of names) {
      const [, body] = texts[name].split(/^# SPDX.*\n# SPDX.*\n\n/);
      expect(source).toContain(body!.trimEnd().split('\n').map((line) => `> ${line}`.trimEnd()).join('\n'));
    }
  }
});

it('the checks take the folder and tell their reasons as observe.sh does', () => {
  const [start, end] = texts.observe.split('printf %s "$head $tree"\n');
  // Between reading HEAD and staging the files, a check also takes in the files that were untracked at the observation.
  const [open, staged] = start!.slice(start!.indexOf('tmp=')).split('git add --all\n');
  const staging = (text: string): string =>
    text.slice(text.indexOf('# The files as "git add --all"'), text.indexOf('tree=$(git write-tree)'));
  for (const check of [texts.committed, texts.unchanged]) {
    expect(check).toContain(open!.slice(0, open!.indexOf('# The files as')));
    expect(check).toContain(`git add --all\n${staged}`);
    expect(check.endsWith(`printf %s "$head"\n${end}`)).toBe(true);
    expect(staging(check)).toContain('export GIT_INDEX_FILE="$tmp/index"\n');
    expect(staging(check)).toBe(staging(texts.committed));
  }
});

it("REVIEW's observation is observe.sh, and compares the commit it read before it reads a file", () => {
  const read = "head=$(git rev-parse -q --verify 'HEAD^{commit}') || fail 'Git can read no commit at HEAD.'\n";
  expect(texts.observe.split(read)).toHaveLength(2);
  expect(texts.reviewed).toBe(
    texts.observe
      .replace('\n\n', "\n\nreviewed='<evaluated-revision>'\n\n")
      .replace(read, `${read}[ "$head" = "$reviewed" ] || fail "HEAD is at $head, not at the commit under review, $reviewed."\n`),
  );
});

describe('observe', () => {
  it('prints the commit and the tree of the files, staged or not', () => {
    // Windows takes no such name.
    const odd = process.platform === 'win32' ? 'odd name/é $x.txt' : 'odd "name"\n\tin a folder/é $x.txt';
    const repo = repository();
    const head = git(repo, 'rev-parse', 'HEAD');
    expect(observe(repo)).toBe(`${head} ${git(repo, 'rev-parse', 'HEAD^{tree}')}`);

    write(repo, 'a.txt', 'staged\n');
    git(repo, 'add', 'a.txt');
    write(repo, 'a.txt', 'edited\n');
    write(repo, odd, 'new\n');
    write(repo, 'noise.log', 'ignored\n');
    const files = observe(repo).split(' ')[1]!;
    expect(git(repo, 'show', `${files}:a.txt`)).toBe('edited');
    expect(git(repo, 'ls-tree', '-r', '-z', '--name-only', files).split('\0')).toEqual([
      '.gitignore', 'a.txt', 'b.txt', 'gone.txt', odd, '',
    ]);
  });

  it("for REVIEW prints the same at the commit under review, and elsewhere refuses before it reads a file", () => {
    const repo = repository();
    const reviewed = git(repo, 'rev-parse', 'HEAD');
    write(repo, 'a.txt', 'boss\n');
    write(repo, 'seed.txt', 'seed\n');
    expect(run(observeAt(reviewed), repo)).toEqual({ status: 0, stdout: observe(repo), stderr: '' });
    // HEAD moves on, back, and to a branch without a commit, beside a file that no observation has stored.
    own(repo);
    const later = git(repo, 'rev-parse', 'HEAD');
    write(repo, 'new.txt', 'new\n');
    const stored = git(repo, 'count-objects', '-v');
    for (const [at, head] of [[reviewed, later], [later, reviewed]] as const) {
      git(repo, 'reset', '--quiet', '--soft', head);
      const reason = `HEAD is at ${head}, not at the commit under review, ${at}.\n`;
      expect(run(observeAt(at), repo)).toEqual({ status: 1, stdout: reason, stderr: reason });
    }
    git(repo, 'checkout', '--quiet', '--orphan', 'empty');
    expectRefused(run(observeAt(reviewed), repo), 'Git can read no commit at HEAD.');
    expect(git(repo, 'count-objects', '-v')).toBe(stored);
    // A retry observes once HEAD is back.
    git(repo, 'checkout', '--quiet', '-f', 'main');
    git(repo, 'reset', '--quiet', '--soft', reviewed);
    write(repo, 'a.txt', 'boss\n');
    expect(run(observeAt(reviewed), repo)).toEqual({ status: 0, stdout: observe(repo), stderr: '' });
    expect(observe(repo).split(' ')[0]).toBe(reviewed);
  });

  it('writes objects and leaves refs, the index and files alone', () => {
    const repo = repository();
    write(repo, 'a.txt', 'edited\n');
    git(repo, 'add', 'a.txt');
    write(repo, 'new.txt', 'new\n');
    const state = gitState(repo);
    const line = observe(repo);
    expectRefused(committed(repo, line), 'There is no new commit.');
    expect(gitState(repo)).toEqual(state);
    expect(git(repo, 'cat-file', '-t', line.split(' ')[1]!)).toBe('tree');
  });

  it('observes the whole worktree from a folder within it', () => {
    const repo = repository();
    write(repo, 'deep/er/c.txt', 'c\n');
    commit(repo);
    write(repo, 'a.txt', 'edited\n');
    write(repo, 'new.txt', 'new\n');
    const within = join(repo, 'deep', 'er');
    const line = observe(repo);
    expect(observe(within)).toBe(line);
    commit(repo);
    expectAccepted(committed(within, line), repo);
  });

  it('prints one line of the same length, and a short reason, however much has changed', async () => {
    const repo = repository();
    const clean = observe(repo);
    for (let i = 0; i < 3000; i += 1) {
      write(repo, `many/${i % 50}/a file whose name is not short ${i}.txt`, `${i}\n`);
      if (i % 500 === 0) await report();
    }
    const line = observe(repo);
    expect(line).toHaveLength(clean.length);
    expect(line).toMatch(/^[0-9a-f]{40} [0-9a-f]{40}$/);
    await report();
    write(repo, 'a.txt', 'work\n');
    git(repo, 'commit', '--quiet', '-m', 'one file of many', '--', 'a.txt');
    expectAccepted(committed(repo, line), repo);
    await report();
    for (let i = 0; i < 3000; i += 1) write(repo, `many/${i % 50}/a file whose name is not short ${i}.txt`, 'more\n');
    const lost = committed(repo, line);
    // Each file, how to bring them back, and what to do.
    expect(lost.stderr.trimEnd().split('\n')).toHaveLength(3002);
    expectShort(lost);
    await report();
    // Names that are no ASCII, of three bytes a character: the cut falls between lines, in no character.
    const wide = observe(repo);
    const long = `${'很长的文件夹名字'.repeat(4)}/${'文件夹'.repeat(8)}`;
    for (let i = 0; i < 120; i += 1) write(repo, `${long}/${i}.txt`, 'left\n');
    own(repo);
    const cut = committed(repo, wide);
    expect(Buffer.byteLength(cut.stderr)).toBeGreaterThan(16_384);
    expectShort(cut);
    for (const reason of reasons(cut).slice(1)) expect(reason).toMatch(new RegExp(`^Left uncommitted: ${long}/\\d+\\.txt$`));
  }, 300_000);

  it('is not moved by a file\'s time or an ignored file, and sees a change that kept size and time', () => {
    const repo = repository();
    const then = new Date(0);
    write(repo, 'a.txt', '1\n');
    utimesSync(join(repo, 'a.txt'), then, then);
    git(repo, 'add', 'a.txt');
    const before = observe(repo);
    write(repo, 'noise.log', 'ignored\n');
    utimesSync(join(repo, 'b.txt'), then, then);
    expect(observe(repo)).toBe(before);
    write(repo, 'a.txt', '2\n');
    utimesSync(join(repo, 'a.txt'), then, then);
    expect(git(repo, 'show', `${observe(repo).split(' ')[1]}:a.txt`)).toBe('2');
  });

  it('refuses in Git\'s own words where there is no worktree, and where there is no commit to read', () => {
    const plain = folder();
    expectRefused(run(texts.observe, plain), 'not a git repository');
    // Git's words for a `.git` file that names no repository differ between its versions.
    write(plain, '.git', 'gitdir: gone\n');
    const named = run(texts.observe, plain);
    expectRefused(named, 'fatal: ');
    expect(named.stdout).toMatch(/not a git repository|does not point to a valid/i);
    const bare = folder();
    git(bare, 'init', '--quiet', '--bare');
    expectRefused(run(texts.observe, bare), 'must be run in a work tree');

    const unread = 'Git can read no commit at HEAD.';
    const repo = folder();
    git(repo, 'init', '--quiet');
    expectRefused(run(texts.observe, repo), unread);
    write(repo, 'a.txt', 'a\n');
    const head = commit(repo);
    const before = observe(repo);
    expectRefused(run(texts.observe, join(repo, '.git')), 'must be run in a work tree');
    rmSync(join(repo, '.git', 'objects', head.slice(0, 2), head.slice(2)));
    expectRefused(run(texts.observe, repo), unread);
    expectRefused(committed(repo, before), unread);
    rmSync(join(repo, '.git'), { recursive: true });
    expectRefused(committed(repo, before), 'not a git repository');
  });

  it('says why where there is no room for temporary files, and leaves none behind', () => {
    const repo = repository();
    const line = observe(repo);
    const rooms = folder();
    // A stand-in that the text finds before any program, whatever the system puts first on PATH.
    const with_ = (body: string, command: string): string => `mktemp() { ${body}; }\n${command}`;
    for (const command of [texts.observe, check(line), still(line)]) {
      expect(run(with_('return 1', command), repo)).toMatchObject({
        status: 1, stdout: 'No temporary folder can be made: make room for one.\n',
      });
    }
    // A folder that takes no file: whatever fails, there is a reason and no pass.
    const closed = `mkdir '${rooms}/gone'; echo '${rooms}/gone/nowhere'`;
    const result = run(with_(closed, check(line)), repo);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('make room for temporary files');
    rmSync(join(rooms, 'gone'), { recursive: true });
    const kept = `mkdir '${rooms}/one' && echo '${rooms}/one'`;
    expect(run(with_(kept, texts.observe), repo)).toMatchObject({ status: 0, stdout: line });
    expect(run(with_(kept, check(line)), repo).status).toBe(1);
    expect(run(with_(kept, still(line)), repo)).toMatchObject({ status: 0 });
    expect(readdirSync(rooms)).toEqual([]);
  });

  it('never passes where a tool of the comparison fails, whichever of its calls that is', () => {
    const repo = repository();
    write(repo, 'a.txt', 'boss\n');
    write(repo, 'seed.txt', 'seed\n');
    const before = observe(repo);
    own(repo);
    const after = observe(repo);
    // A folder that passes both checks, so that a refusal below is the failed call's doing.
    const head = git(repo, 'rev-parse', 'HEAD');
    const passing = { status: 0, stdout: head, stderr: '' };
    const calls: Record<string, number[]> = {};
    for (const tool of ['comm', 'sort', 'sed']) {
      calls[tool] = [check(before), still(after)].map((text) => {
        expect(run(text, repo)).toEqual(passing);
        // The stand-in fails at one call, counted from where the comparison has its first file.
        for (let failing = 0; ; failing += 1) {
          const standIn = `${tool}() {
  [ -e "$tmp/raw" ] || { command ${tool} "$@"; return; }
  calls=$(cat "$tmp/calls" 2>/dev/null || echo 0)
  echo $((calls + 1)) >"$tmp/calls"
  [ "$calls" != ${failing} ] || return 2
  command ${tool} "$@"
}\n`;
          const result = run(standIn + text, repo);
          if (result.status === 0) {
            // No call was left to fail.
            expect(result).toEqual(passing);
            return failing;
          }
          expect(result.stdout).not.toBe('');
          expect(result.stdout).not.toContain(head);
        }
      });
    }
    // Every call there is: the check of committed work sorts four lists and compares five times.
    expect(calls).toEqual({ comm: [5, 0], sort: [4, 0], sed: [3, 2] });
  });

  it('waits for no process that Git leaves running', () => {
    const repo = repository();
    // As the monitor of `core.fsmonitor` goes on: with none of the three usual streams.
    const filter = join(folder(), 'filter');
    writeFileSync(filter, '#!/bin/sh\nsleep 30 </dev/null >/dev/null 2>&1 &\ncat\n');
    chmodSync(filter, 0o755);
    git(repo, 'config', 'filter.slow.clean', filter.replaceAll('\\', '/'));
    write(repo, '.gitattributes', 'a.txt filter=slow\n');
    const from = Date.now();
    observe(repo);
    expect(Date.now() - from).toBeLessThan(20_000);
  });
});

describe('committed', () => {
  interface Case {
    readonly before?: (repo: string) => void;
    readonly step: (repo: string) => void;
    /** What the refusal says before its last line; accepted where absent. */
    readonly refused?: readonly string[];
    /** Needs modes and links. */
    readonly posix?: boolean;
  }
  const left = (path: string): string => `Left uncommitted: ${path}`;
  const lost = (path: string): string => `Lost: ${path}`;
  const none = 'There is no new commit.';
  const elsewhere = 'HEAD does not descend from ';
  const boss = (repo: string): void => write(repo, 'a.txt', 'boss\n');
  const toFolder = (repo: string): void => { rmSync(join(repo, 'a.txt')); write(repo, 'a.txt/in', 'in\n'); };
  const toFile = (repo: string): void => { rmSync(join(repo, 'in/d'), { recursive: true }); write(repo, 'in/d', 'd\n'); };
  const cases: Record<string, Case> = {
    // One or more new commits.
    'one commit': { step: (repo) => { write(repo, 'own.txt', 'own\n'); commit(repo); } },
    'several commits': {
      step: (repo) => {
        for (const n of ['1', '2', '3']) { write(repo, 'own.txt', n); commit(repo, n); }
      },
    },
    'a merge': {
      step: (repo) => {
        git(repo, 'switch', '--quiet', '-c', 'side');
        write(repo, 'own.txt', 'own\n');
        commit(repo);
        git(repo, 'switch', '--quiet', 'main');
        write(repo, 'b.txt', 'other\n');
        commit(repo);
        git(repo, 'merge', '--quiet', '--no-edit', 'side');
      },
    },
    'an empty commit': {
      step: (repo) => { git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'x'); },
    },
    'no commit': { step: () => undefined, refused: [none] },
    'work left uncommitted, and no commit': {
      step: (repo) => write(repo, 'own.txt', 'own\n'), refused: [left('own.txt'), none],
    },
    // A stated limit: descent does not tell when a commit was made.
    'a branch that was already further on': {
      before: (repo) => {
        git(repo, 'switch', '--quiet', '-c', 'side');
        own(repo);
        git(repo, 'switch', '--quiet', 'main');
      },
      step: (repo) => { git(repo, 'switch', '--quiet', 'side'); },
    },
    'an amended commit': {
      step: (repo) => { git(repo, 'commit', '--quiet', '--amend', '--allow-empty', '-m', 'other'); },
      refused: [elsewhere],
    },
    'an earlier commit': {
      before: (repo) => { write(repo, 'c.txt', 'c\n'); commit(repo); },
      step: (repo) => { git(repo, 'reset', '--quiet', '--hard', 'HEAD~1'); },
      refused: [elsewhere],
    },

    // Changes from before the work: each is as it was, or a commit has changed its file.
    'one of two changed files committed, one left alone': {
      before: (repo) => { boss(repo); write(repo, 'b.txt', 'boss b\n'); },
      step: (repo) => only(repo, 'a.txt'),
    },
    'a changed file changed further and committed': {
      before: boss,
      step: (repo) => { write(repo, 'a.txt', 'boss and step\n'); commit(repo); },
    },
    'a changed file discarded': {
      before: boss,
      step: (repo) => { git(repo, 'checkout', '--', 'a.txt'); write(repo, 'own.txt', 'own\n'); commit(repo); },
      refused: [lost('a.txt')],
    },
    'changed, staged and untracked files stashed away': {
      before: (repo) => { boss(repo); write(repo, 'b.txt', 'boss b\n'); git(repo, 'add', 'b.txt'); write(repo, 'seed.txt', 'seed\n'); },
      step: (repo) => { git(repo, 'stash', '--quiet', '--include-untracked'); own(repo); },
      refused: [lost('a.txt'), lost('b.txt'), lost('seed.txt')],
    },
    'a changed file reset, an untracked one cleaned away': {
      before: (repo) => { boss(repo); write(repo, 'seed.txt', 'seed\n'); },
      step: (repo) => { git(repo, 'reset', '--quiet', '--hard'); git(repo, 'clean', '--quiet', '-fd'); own(repo); },
      refused: [lost('a.txt'), lost('seed.txt')],
    },
    'a changed file discarded, its file committed otherwise and then as it was': {
      before: boss,
      step: (repo) => {
        git(repo, 'checkout', '--', 'a.txt');
        write(repo, 'a.txt', 'other\n');
        commit(repo);
        write(repo, 'a.txt', 'a\n');
        commit(repo);
      },
      refused: [lost('a.txt')],
    },
    'a changed file discarded, and no commit': {
      before: boss,
      step: (repo) => { git(repo, 'checkout', '--', 'a.txt'); },
      refused: [lost('a.txt'), none],
    },
    'a changed file deleted and committed': {
      before: boss,
      step: (repo) => { rmSync(join(repo, 'a.txt')); commit(repo); },
    },
    'a changed file changed further and left uncommitted': {
      before: boss,
      step: (repo) => { own(repo); write(repo, 'a.txt', 'more\n'); },
      refused: [lost('a.txt')],
    },
    'a changed file committed, then changed again': {
      before: boss,
      step: (repo) => { commit(repo); write(repo, 'a.txt', 'more\n'); },
      refused: [left('a.txt')],
    },
    'a changed file committed differently, then changed again': {
      before: boss,
      step: (repo) => { write(repo, 'a.txt', 'boss 2\n'); commit(repo); write(repo, 'a.txt', 'more\n'); },
      refused: [left('a.txt')],
    },
    'a changed file deleted by the commit, still there as it was': {
      before: boss,
      step: (repo) => { git(repo, 'rm', '--quiet', '--cached', 'a.txt'); git(repo, 'commit', '--quiet', '-m', 'x'); },
    },
    'a changed file committed in part, the rest as it was': {
      before: boss,
      step: (repo) => { write(repo, 'a.txt', 'part\n'); commit(repo); boss(repo); },
    },
    'an untracked file left alone': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'),
      step: (repo) => { own(repo); },
    },
    'an untracked file committed': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'), step: (repo) => { commit(repo); },
    },
    'an untracked file deleted': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'),
      step: (repo) => { rmSync(join(repo, 'seed.txt')); write(repo, 'own.txt', 'own\n'); commit(repo); },
      refused: [lost('seed.txt')],
    },
    'an untracked file moved and committed': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'),
      step: (repo) => { rmSync(join(repo, 'seed.txt')); write(repo, 'moved.txt', 'seed\n'); commit(repo); },
      refused: [lost('seed.txt')],
    },
    'an untracked file hidden by a new ignore rule': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'),
      step: (repo) => { write(repo, '.gitignore', '*.log\nseed.txt\n'); commit(repo); },
    },
    'an untracked file overwritten and hidden by a new ignore rule': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'),
      step: (repo) => { write(repo, 'seed.txt', 'other\n'); write(repo, '.gitignore', '*.log\nseed.txt\n'); commit(repo); },
      refused: [lost('seed.txt')],
    },
    'a built file from before the work, built again and hidden by a new ignore rule': {
      before: (repo) => write(repo, 'out/built.js', 'one\n'),
      step: (repo) => { write(repo, 'out/built.js', 'two\n'); write(repo, '.gitignore', '*.log\nout/\n'); commit(repo); },
      refused: [lost('out/built.js')],
    },
    'an overwritten file committed though a new rule ignores it': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'),
      step: (repo) => {
        write(repo, 'seed.txt', 'other\n'); write(repo, '.gitignore', '*.log\nseed.txt\n');
        git(repo, 'add', '--force', 'seed.txt'); commit(repo);
      },
    },
    'a tracked file taken out of Git, kept in the folder and hidden by a new ignore rule': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'),
      step: (repo) => { git(repo, 'rm', '--quiet', '--cached', 'b.txt'); write(repo, '.gitignore', '*.log\nb.txt\n'); commit(repo); },
    },
    'a changed tracked file taken out of Git and hidden by a new ignore rule': {
      before: (repo) => write(repo, 'b.txt', 'changed\n'),
      step: (repo) => { git(repo, 'rm', '--quiet', '--cached', 'b.txt'); write(repo, '.gitignore', '*.log\nb.txt\n'); commit(repo); },
    },
    'an untracked file hidden by a new ignore rule, and deleted': {
      before: (repo) => write(repo, 'seed.txt', 'seed\n'),
      step: (repo) => { write(repo, '.gitignore', '*.log\nseed.txt\n'); commit(repo); rmSync(join(repo, 'seed.txt')); },
      refused: [lost('seed.txt')],
    },
    'a file replaced by a folder of its name': {
      before: (repo) => write(repo, 'seed', 'seed\n'),
      step: (repo) => { rmSync(join(repo, 'seed')); write(repo, 'seed/own.txt', 'own\n'); commit(repo); },
      refused: [lost('seed')],
    },
    'a deletion left alone': {
      before: (repo) => rmSync(join(repo, 'gone.txt')),
      step: (repo) => { own(repo); },
    },
    'a deletion committed': {
      before: (repo) => rmSync(join(repo, 'gone.txt')), step: (repo) => { commit(repo); },
    },
    'a deletion undone': {
      before: (repo) => rmSync(join(repo, 'gone.txt')),
      step: (repo) => { git(repo, 'checkout', '--', 'gone.txt'); write(repo, 'own.txt', 'own\n'); commit(repo); },
      refused: [lost('gone.txt')],
    },
    'a deletion replaced by a new file': {
      before: (repo) => rmSync(join(repo, 'gone.txt')),
      step: (repo) => { write(repo, 'gone.txt', 'other\n'); commit(repo); },
    },
    'two changed files discarded, one by the commit and one with a new mode': {
      before: (repo) => { boss(repo); write(repo, 'b.txt', 'boss b\n'); },
      step: (repo) => {
        write(repo, 'a.txt', 'a\n');
        write(repo, 'b.txt', 'b\n');
        chmodSync(join(repo, 'b.txt'), 0o755);
        own(repo);
        commit(repo);
      },
      refused: [lost('a.txt')],
      posix: true,
    },
    'a changed file changed further, with a new mode': {
      before: boss,
      step: (repo) => { write(repo, 'a.txt', 'more\n'); chmodSync(join(repo, 'a.txt'), 0o755); commit(repo); },
      posix: true,
    },
    // As on a file system that keeps no modes: the folder never shows the mode that a commit holds.
    'a changed file and an untracked one committed with a mode that the folder does not show': {
      before: (repo) => { git(repo, 'config', 'core.fileMode', 'false'); boss(repo); write(repo, 'seed.sh', 'seed\n'); },
      step: (repo) => {
        write(repo, 'a.txt', 'more\n');
        git(repo, 'add', '--all');
        git(repo, 'update-index', '--chmod=+x', 'a.txt', 'seed.sh');
        git(repo, 'commit', '--quiet', '-m', 'work');
      },
    },
    'a changed mode committed': {
      before: (repo) => chmodSync(join(repo, 'a.txt'), 0o755), step: (repo) => { commit(repo); }, posix: true,
    },
    'a changed mode undone beside new content': {
      before: (repo) => chmodSync(join(repo, 'a.txt'), 0o755),
      step: (repo) => { chmodSync(join(repo, 'a.txt'), 0o644); write(repo, 'a.txt', 'step\n'); commit(repo); },
      posix: true,
    },
    'a changed mode undone, of a file whose content had changed too': {
      before: (repo) => { boss(repo); chmodSync(join(repo, 'a.txt'), 0o755); },
      step: (repo) => { chmodSync(join(repo, 'a.txt'), 0o644); commit(repo); },
      posix: true,
    },
    'a changed mode kept beside further content': {
      before: (repo) => { boss(repo); chmodSync(join(repo, 'a.txt'), 0o755); },
      step: (repo) => { write(repo, 'a.txt', 'more\n'); commit(repo); },
      posix: true,
    },
    'a changed file replaced by a repository of its name': {
      before: boss,
      step: (repo) => {
        rmSync(join(repo, 'a.txt'));
        mkdirSync(join(repo, 'a.txt'));
        git(join(repo, 'a.txt'), 'init', '--quiet');
        git(join(repo, 'a.txt'), 'commit', '--quiet', '--allow-empty', '-m', 'x');
        commit(repo);
      },
    },
    'a changed file replaced by a link': {
      before: boss,
      step: (repo) => { rmSync(join(repo, 'a.txt')); symlinkSync('b.txt', join(repo, 'a.txt')); commit(repo); },
      posix: true,
    },

    // A path that turns from a file into a folder, or the reverse.
    'a file turned into a folder': {
      step: (repo) => { toFolder(repo); commit(repo); },
    },
    'a folder turned into a file': {
      before: (repo) => { write(repo, 'in/d/x.txt', 'x\n'); commit(repo); },
      step: (repo) => { toFile(repo); commit(repo); },
    },
    'a file turned into a folder by a merge': {
      step: (repo) => {
        git(repo, 'switch', '--quiet', '-c', 'side');
        toFolder(repo);
        commit(repo);
        git(repo, 'switch', '--quiet', 'main');
        own(repo);
        git(repo, 'merge', '--quiet', '--no-edit', 'side');
      },
    },
    'a file turned into a folder, left uncommitted': {
      step: (repo) => { own(repo); toFolder(repo); }, refused: [left('a.txt'), left('a.txt/in')],
    },
    'a file turned into a folder before, left alone': {
      before: (repo) => toFolder(repo), step: (repo) => { own(repo); },
    },
    'a file turned into a folder before, committed': {
      before: (repo) => toFolder(repo), step: (repo) => { commit(repo); },
    },
    'a file turned into a folder before, turned back': {
      before: (repo) => toFolder(repo),
      step: (repo) => { rmSync(join(repo, 'a.txt'), { recursive: true }); git(repo, 'checkout', '--', 'a.txt'); own(repo); },
      refused: [lost('a.txt'), lost('a.txt/in')],
    },
    'a folder turned into a file before, left alone': {
      before: (repo) => { write(repo, 'in/d/x.txt', 'x\n'); commit(repo); toFile(repo); },
      step: (repo) => { own(repo); },
    },
    'a folder turned into a file before, committed': {
      before: (repo) => { write(repo, 'in/d/x.txt', 'x\n'); commit(repo); toFile(repo); },
      step: (repo) => { commit(repo); },
    },
    'a changed file turned into a folder': {
      before: boss, step: (repo) => { toFolder(repo); commit(repo); },
    },

    // The index: only the files count.
    'a staged change swept into the commit': {
      before: (repo) => { boss(repo); git(repo, 'add', 'a.txt'); },
      step: (repo) => { write(repo, 'own.txt', 'own\n'); git(repo, 'add', 'own.txt'); git(repo, 'commit', '--quiet', '-m', 'x'); },
    },
    'a staged change left staged': {
      before: (repo) => { boss(repo); git(repo, 'add', 'a.txt'); },
      step: (repo) => { own(repo); },
    },
    'a staged change unstaged': {
      before: (repo) => { boss(repo); git(repo, 'add', 'a.txt'); },
      step: (repo) => { git(repo, 'reset', '--quiet'); own(repo); },
    },
    'a change from before staged but not committed': {
      before: boss,
      step: (repo) => { own(repo); git(repo, 'add', 'a.txt'); },
    },
    'a file staged in part, its staged part committed': {
      before: (repo) => { write(repo, 'a.txt', 'one\n'); git(repo, 'add', 'a.txt'); write(repo, 'a.txt', 'one\ntwo\n'); },
      step: (repo) => { git(repo, 'commit', '--quiet', '-m', 'x'); },
    },
    'a file staged in part, committed whole': {
      before: (repo) => { write(repo, 'a.txt', 'one\n'); git(repo, 'add', 'a.txt'); write(repo, 'a.txt', 'one\ntwo\n'); },
      step: (repo) => { commit(repo); },
    },
    // A stated limit: nothing of the file had changed before the work.
    'a file removed from the index alone, committed so': {
      before: (repo) => { git(repo, 'rm', '--quiet', '--cached', 'a.txt'); },
      step: (repo) => { git(repo, 'commit', '--quiet', '-m', 'x'); },
      refused: [left('a.txt')],
    },

    // Nothing new that Git sees is left.
    'a new untracked file left behind': {
      step: (repo) => { own(repo); write(repo, 'left.txt', 'left\n'); }, refused: [left('left.txt')],
    },
    'a new edit left behind': {
      step: (repo) => { own(repo); write(repo, 'b.txt', 'left\n'); }, refused: [left('b.txt')],
    },
    'a committed file put back as it was': {
      step: (repo) => { write(repo, 'b.txt', 'own\n'); commit(repo); write(repo, 'b.txt', 'b\n'); },
      refused: [left('b.txt')],
    },
    'a new mode left behind': {
      step: (repo) => { own(repo); chmodSync(join(repo, 'b.txt'), 0o755); }, refused: [left('b.txt')], posix: true,
    },
    'a link pointed elsewhere, left behind': {
      before: (repo) => { symlinkSync('a.txt', join(repo, 'link')); commit(repo); },
      step: (repo) => { own(repo); rmSync(join(repo, 'link')); symlinkSync('b.txt', join(repo, 'link')); },
      refused: [left('link')],
      posix: true,
    },
    'work left both in the index and in the files': {
      step: (repo) => { own(repo); write(repo, 'a.txt', 'left\n'); git(repo, 'add', 'a.txt'); write(repo, 'b.txt', 'left\n'); },
      refused: [left('a.txt'), left('b.txt')],
    },
    'several things wrong at once, all told': {
      before: (repo) => { boss(repo); write(repo, 'seed.txt', 'seed\n'); },
      step: (repo) => {
        git(repo, 'commit', '--quiet', '--amend', '--allow-empty', '-m', 'other');
        rmSync(join(repo, 'seed.txt'));
        write(repo, 'left.txt', 'left\n');
      },
      refused: [lost('seed.txt'), left('left.txt'), elsewhere],
    },
    'an ignored file left behind': {
      step: (repo) => { own(repo); write(repo, 'left.log', 'left\n'); },
    },
  };
  const names = Object.keys(cases).filter((name) => !cases[name]!.posix || process.platform !== 'win32');
  it.each(names)('judges %s, asked again alike, and passes once the folder is put right', (name) => {
    const { before, step, refused } = cases[name]!;
    const repo = repository();
    before?.(repo);
    const line = observe(repo);
    step(repo);
    const result = committed(repo, line);
    if (refused === undefined) expectAccepted(result, repo);
    else {
      expectRefused(result, ...refused);
      const [head] = line.split(' ');
      expect(reasons(result)).toEqual(refused.map((reason) => (reason === elsewhere ? `${reason}${head}.` : reason)));
      expect(result.stdout.split('\n').at(-2)).toBe(
        `Commit the work on top of ${head} and leave nothing of it uncommitted.`,
      );
      // Only a lost change is told how to bring back, from the files observed.
      expect(result.stdout.includes(`"git --literal-pathspecs restore --source=${line.split(' ')[1]} --worktree --"`)).toBe(
        refused.some((reason) => reason.startsWith('Lost: ')),
      );
    }
    expect(committed(repo, line)).toEqual(result);
    if (refused === undefined) return;
    putRight(repo, line);
    expectAccepted(committed(repo, line), repo);
  });

  it('names a command that brings back a file overwritten and then ignored', () => {
    const repo = repository();
    write(repo, 'built.txt', 'from before\n');
    const line = observe(repo);
    write(repo, 'built.txt', 'built again\n');
    write(repo, '.gitignore', '*.log\nbuilt.txt\n');
    git(repo, 'add', '--all');
    git(repo, 'commit', '--quiet', '-m', 'ignore what is built');
    const refused = committed(repo, line);
    expectRefused(refused, lost('built.txt'));
    const named = /"(git --literal-pathspecs restore --source=[0-9a-f]+ --worktree --)"/.exec(refused.stdout)![1]!;
    expect(run(`${named} built.txt`, repo)).toMatchObject({ status: 0 });
    expect(readFileSync(join(repo, 'built.txt'), 'utf8')).toBe('from before\n');
    expect(git(repo, 'check-ignore', 'built.txt')).toBe('built.txt');
    expectAccepted(committed(repo, line), repo);
  });

  it('refuses an earlier change that the work lost, until the command it names has brought each back', () => {
    const repo = repository();
    boss(repo);
    write(repo, 'seed.txt', 'seed\n');
    rmSync(join(repo, 'gone.txt'));
    const line = observe(repo);
    git(repo, 'stash', '--quiet', '--include-untracked');
    own(repo);
    const refused = committed(repo, line);
    expectRefused(refused);
    expect(reasons(refused)).toEqual(['Lost: a.txt', 'Lost: gone.txt', 'Lost: seed.txt']);
    const [, named] = /Bring each back from the top folder of the worktree with "([^"]+)" and the name of the file, written as it is on disk, or commit the file where the work builds on what it held\./.exec(refused.stdout)!;
    // The command as it is printed, with each name: a changed file, a deleted one and an untracked one.
    for (const [index, name] of ['a.txt', 'gone.txt', 'seed.txt'].entries()) {
      expect(run(`${named} ${name}`, repo)).toMatchObject({ status: 0 });
      if (index < 2) expectRefused(committed(repo, line), 'Lost: seed.txt');
    }
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('boss\n');
    expect(readFileSync(join(repo, 'seed.txt'), 'utf8')).toBe('seed\n');
    expect(existsSync(join(repo, 'gone.txt'))).toBe(false);
    expect(git(repo, 'status', '--porcelain').split('\n')).toEqual([' M a.txt', ' D gone.txt', '?? seed.txt']);
    expectAccepted(committed(repo, line), repo);
  });

  it.runIf(process.platform !== 'win32')('names a command that brings back the file of that exact name and no other', () => {
    const repo = repository();
    write(repo, 'sub/a.txt', 'sub\n');
    commit(repo);
    boss(repo);
    write(repo, '*.txt', 'boss star\n');
    const line = observe(repo);
    git(repo, 'checkout', '--', 'a.txt');
    rmSync(join(repo, '*.txt'));
    write(repo, 'b.txt', 'own\n');
    write(repo, 'sub/a.txt', 'own\n');
    commit(repo);
    const refused = committed(repo, line);
    expect(reasons(refused)).toEqual(['Lost: *.txt', 'Lost: a.txt']);
    const [, named] = /with "([^"]+)" and the name of the file/.exec(refused.stdout)!;
    // A name is no pattern: the file the work committed stays as committed.
    expect(run(`${named} '*.txt'`, repo)).toMatchObject({ status: 0 });
    expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('own\n');
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('a\n');
    // From the top folder a name is the file there, not one of that name further down.
    expect(run(`${named} a.txt`, repo)).toMatchObject({ status: 0 });
    expect(readFileSync(join(repo, 'sub/a.txt'), 'utf8')).toBe('own\n');
    expect(readFileSync(join(repo, '*.txt'), 'utf8')).toBe('boss star\n');
    expectAccepted(committed(repo, line), repo);
  });

  it('passes an earlier change that the work brought back itself, and one in a file that a commit changed', () => {
    const repo = repository();
    boss(repo);
    write(repo, 'b.txt', 'boss b\n');
    const line = observe(repo);
    git(repo, 'stash', '--quiet');
    own(repo);
    git(repo, 'stash', 'pop', '--quiet');
    expectAccepted(committed(repo, line), repo);
    // A stated limit: the commit changes the file, and whether it kept the earlier change is not judged.
    git(repo, 'checkout', '--', 'b.txt');
    write(repo, 'b.txt', 'other\n');
    only(repo, 'b.txt');
    expectAccepted(committed(repo, line), repo);
    expect(git(repo, 'show', `${line.split(' ')[1]}:b.txt`)).toBe('boss b');
  });

  it('names a file as it is written, each on one line, whatever the repository sets', () => {
    const repo = repository();
    git(repo, 'config', 'core.quotePath', 'true');
    write(repo, '早先.md', 'there before the work\n');
    const line = observe(repo);
    own(repo);
    write(repo, '文档.md', 'left\n');
    write(repo, '设计/说明 v2.md', 'left\n');
    // A control character, a quote or a backslash is written as Git quotes it; Windows takes no such name.
    const odd = process.platform === 'win32' ? [] : ['"表\\t格\\n\\"一\\".md"'];
    if (odd.length > 0) write(repo, '表\t格\n"一".md', 'left\n');
    const refused = committed(repo, line);
    expectRefused(refused);
    expect(reasons(refused)).toEqual([...odd, '文档.md', '设计/说明 v2.md'].map(left));
    commit(repo);
    expectAccepted(committed(repo, line), repo);
    if (process.platform === 'win32') return;

    // A name that is no UTF-8 is written as its bytes. No step keeps such an
    // output (playbook-runtime-116): the reason is whole on standard error.
    const again = observe(repo);
    expect(run(
      String.raw`printf '100644 %s\tgbk-\316\304\265\265.txt\n' "$(git hash-object -w a.txt)" | git update-index --index-info && git commit --quiet -m work`,
      repo,
    )).toMatchObject({ status: 0 });
    const bytes = spawnSync('sh', ['-c', check(again)], { cwd: repo, env: environment(), stdio: ['ignore', 'pipe', 'pipe'] });
    expect(bytes.status).toBe(1);
    expect(bytes.stdout.equals(bytes.stderr)).toBe(true);
    expect(bytes.stderr.includes(Buffer.from('Left uncommitted: gbk-\xce\xc4\xb5\xb5.txt\n', 'latin1'))).toBe(true);
  });

  it('refuses what is no observation, and one whose objects are gone', () => {
    const repo = repository();
    write(repo, 'a.txt', 'boss\n');
    const line = observe(repo);
    own(repo);
    for (const bad of ['', '*', line.split(' ')[0]!, `${line} x`, line.replace(' ', ' 0')]) {
      expectRefused(committed(repo, bad), 'The observation from before the work cannot be read');
    }
    // A newline kept with a saved value does not matter.
    expectAccepted(committed(repo, `${line}\n`), repo);
    const [head, files] = line.split(' ').map((id) => join(repo, '.git', 'objects', id.slice(0, 2), id.slice(2)));
    const kept = readFileSync(files!);
    rmSync(files!);
    expectRefused(committed(repo, line), 'The observation from before the work cannot be read');
    writeFileSync(files!, kept);
    rmSync(head!);
    expectRefused(committed(repo, line), line.split(' ')[0]!);
  });
});

describe('unchanged', () => {
  const changed = (path: string): string => `Changed: ${path}`;
  const last = 'Nothing was to change: put the folder back as it was.';
  /** A folder with a staged change, an unstaged one, two deletions, one of a file that a rule ignores, an untracked file and an ignored one. */
  function busy(): string {
    const repo = repository();
    write(repo, 'kept.log', 'kept\n');
    git(repo, 'add', '--force', 'kept.log');
    git(repo, 'commit', '--quiet', '-m', 'kept');
    rmSync(join(repo, 'kept.log'));
    write(repo, 'a.txt', 'staged\n');
    git(repo, 'add', 'a.txt');
    write(repo, 'b.txt', 'boss\n');
    rmSync(join(repo, 'gone.txt'));
    write(repo, 'seed.txt', 'seed\n');
    write(repo, 'noise.log', 'ignored\n');
    return repo;
  }

  it('passes on a folder that is as it was observed, and changes nothing of the repository', () => {
    const repo = busy();
    const line = observe(repo);
    const state = gitState(repo);
    expectAccepted(unchanged(repo, line), repo);
    // What Git ignores is no change, and a file rewritten with what it held is none.
    write(repo, 'more.log', 'ignored\n');
    write(repo, 'noise.log', 'other\n');
    write(repo, 'b.txt', 'boss\n');
    expect(unchanged(repo, line)).toEqual({ status: 0, stdout: git(repo, 'rev-parse', 'HEAD'), stderr: '' });
    expect(gitState(repo)).toEqual(state);
    mkdirSync(join(repo, 'within'));
    expectAccepted(run(still(line), join(repo, 'within')), repo);
  });

  const cases: Record<string, { step: (repo: string) => void; refused: readonly string[] }> = {
    'a file from before changed further': {
      step: (repo) => write(repo, 'b.txt', 'boss and more\n'), refused: [changed('b.txt')],
    },
    'a change from before dropped': {
      step: (repo) => git(repo, 'checkout', '--quiet', '--', 'b.txt'), refused: [changed('b.txt')],
    },
    'an untracked file from before deleted': {
      step: (repo) => rmSync(join(repo, 'seed.txt')), refused: [changed('seed.txt')],
    },
    'a deletion from before undone': {
      step: (repo) => write(repo, 'gone.txt', 'gone\n'), refused: [changed('gone.txt')],
    },
    'a deletion from before undone, of a file that Git tracks and a rule ignores': {
      step: (repo) => git(repo, 'checkout', '--quiet', '--', 'kept.log'), refused: [changed('kept.log')],
    },
    'a new file': {
      step: (repo) => write(repo, 'new.txt', 'new\n'), refused: [changed('new.txt')],
    },
    'everything stashed': {
      step: (repo) => git(repo, 'stash', '--quiet', '--include-untracked'),
      refused: [changed('a.txt'), changed('b.txt'), changed('gone.txt'), changed('kept.log'), changed('seed.txt')],
    },
    'an untracked file from before overwritten and hidden by a new ignore rule': {
      step: (repo) => { write(repo, 'seed.txt', 'other\n'); write(repo, '.gitignore', '*.log\nseed.txt\n'); },
      refused: [changed('.gitignore'), changed('seed.txt')],
    },
    'a commit of a new file': {
      step: (repo) => own(repo), refused: [changed('own.txt'), 'HEAD is at '],
    },
    'an empty commit': {
      step: (repo) => git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'empty'), refused: ['HEAD is at '],
    },
    'a commit of what was uncommitted': {
      step: (repo) => { commit(repo); }, refused: ['HEAD is at '],
    },
  };
  it.each(Object.keys(cases))('refuses %s, asked again alike, and passes once the folder is put back', (name) => {
    const { step, refused } = cases[name]!;
    const repo = busy();
    const line = observe(repo);
    const [head, files] = line.split(' ');
    step(repo);
    const result = unchanged(repo, line);
    expectRefused(result, ...refused, last);
    const lines = result.stdout.trimEnd().split('\n');
    expect(lines.at(-1)).toBe(last);
    expect(lines.filter((text) => /^(Changed: |HEAD is at )/.test(text))).toEqual(refused.map((reason) =>
      reason === 'HEAD is at ' ? `HEAD is at ${git(repo, 'rev-parse', 'HEAD')} and was at ${head}.` : reason,
    ));
    // Only a changed file is told how to bring back, from the files observed.
    expect(result.stdout.includes(`"git --literal-pathspecs restore --source=${files} --worktree --"`)).toBe(
      refused.some((reason) => reason.startsWith('Changed: ')),
    );
    expect(unchanged(repo, line)).toEqual(result);
    git(repo, 'reset', '--quiet', '--soft', head!);
    for (const entry of readdirSync(repo)) {
      if (entry !== '.git') rmSync(join(repo, entry), { recursive: true });
    }
    git(repo, 'read-tree', '--reset', '-u', files!);
    git(repo, 'read-tree', head!);
    expectAccepted(unchanged(repo, line), repo);
  });

  it('brings a changed file back with the command it names', () => {
    const repo = busy();
    const line = observe(repo);
    write(repo, 'b.txt', 'other\n');
    rmSync(join(repo, 'seed.txt'));
    const refused = unchanged(repo, line);
    expectRefused(refused, changed('b.txt'), changed('seed.txt'));
    const named = /"(git --literal-pathspecs restore --source=[0-9a-f]+ --worktree --)"/.exec(refused.stdout)![1]!;
    expect(run(`${named} b.txt seed.txt`, repo)).toMatchObject({ status: 0 });
    expectAccepted(unchanged(repo, line), repo);
  });

  it('refuses an observation that cannot be read, and a folder without a commit to read', () => {
    const repo = repository();
    const head = git(repo, 'rev-parse', 'HEAD');
    for (const line of ['', head, `${head} ${'0'.repeat(40)}`, `${head} ${head} ${head}`]) {
      expectRefused(unchanged(repo, line), 'The observation cannot be read: start the work anew.');
    }
    expectRefused(run(still(observe(repo)), folder()), 'fatal: ');
  });
});

describe('every kind of path', () => {
  // Before the work a file is tracked and clean, changed or deleted, each also under an ignore rule; untracked;
  // ignored; or not there. The work leaves it, changes it, removes it, moves it, makes it a folder, a link or
  // executable, or puts back what HEAD holds, and a rule it adds ignores the file or not.
  const kinds = {
    clean: { tracked: true, suffix: '' },
    changed: { tracked: true, suffix: '' },
    deleted: { tracked: true, suffix: '' },
    untracked: { tracked: false, suffix: '' },
    'clean-ruled': { tracked: true, suffix: '.gen' },
    'changed-ruled': { tracked: true, suffix: '.gen' },
    'deleted-ruled': { tracked: true, suffix: '.gen' },
    ignored: { tracked: false, suffix: '.log' },
    new: { tracked: false, suffix: '' },
  } as const;
  type Kind = keyof typeof kinds;
  const actions = ['none', 'change', 'remove', 'move', 'folder', 'link', 'mode', 'restore'] as const;
  type Action = (typeof actions)[number];
  interface Row { readonly kind: Kind; readonly action: Action; readonly path: string; readonly also?: string }
  const state = (kind: Kind): string => kind.split('-')[0]!;
  const applies = (kind: Kind, action: Action): boolean => {
    if (state(kind) === 'deleted') return ['none', 'change', 'folder', 'link', 'restore'].includes(action);
    if (kind === 'new') return ['change', 'folder', 'link'].includes(action);
    return action !== 'restore' || state(kind) === 'changed';
  };
  const rows = (modes: boolean): Row[] =>
    (Object.keys(kinds) as Kind[]).flatMap((kind) =>
      actions
        .filter((action) => applies(kind, action))
        .filter((action) => (action !== 'link' || process.platform !== 'win32') && (action !== 'mode' || modes))
        .flatMap((action) => ['', '.hidden'].map((hidden) => {
          const path = `${kind}.${action}${hidden}${kinds[kind].suffix}`;
          return { kind, action, path, also: { move: `moved.${path}`, folder: `${path}/inner` }[action as string] };
        })));
  const ignores = (path: string): boolean =>
    path.split('/').some((part) => /\.(gen|log)$/.test(part) || part.includes('.hidden'));
  const wasUncommitted = (kind: Kind): boolean => ['changed', 'deleted', 'untracked'].includes(state(kind));
  // A deleted file whose name becomes a folder is still not there as a file.
  const stillGone = ({ kind, action }: Row): boolean => state(kind) === 'deleted' && action === 'folder';

  /** What the check of committed work says of a path, the work having committed it or not. */
  function ofCommitted(row: Row, committed: boolean): string[] {
    const { kind, action, path, also } = row;
    if (kind === 'ignored' || action === 'none') return [];
    const said: string[] = [];
    if (wasUncommitted(kind)) {
      // No commit holds the removal of a file that HEAD never held, and none holds a file put back as HEAD has it.
      const never = kind === 'untracked' && ['remove', 'move', 'folder'].includes(action);
      if ((!committed || action === 'restore' || never) && !stillGone(row)) said.push(`Lost: ${path}`);
    } else if (kinds[kind].tracked) {
      if (!committed) said.push(`Left uncommitted: ${path}`);
    } else if (!committed && !ignores(path) && action !== 'folder') said.push(`Left uncommitted: ${path}`);
    if (also !== undefined && !committed && !ignores(also)) said.push(`Left uncommitted: ${also}`);
    return said;
  }

  /** What the check of an unchanged folder says of a path. */
  function ofUnchanged(row: Row): string[] {
    const { kind, action, path, also } = row;
    if (kind === 'ignored' || action === 'none') return [];
    const said: string[] = [];
    if (kind === 'new' ? !ignores(path) && action !== 'folder' : !stillGone(row)) said.push(`Changed: ${path}`);
    if (also !== undefined && !ignores(also)) said.push(`Changed: ${also}`);
    return said;
  }

  function build(table: readonly Row[], modes: boolean): string {
    const repo = folder();
    git(repo, 'init', '--quiet');
    git(repo, 'config', 'core.fileMode', String(modes));
    write(repo, '.gitignore', '*.log\n');
    for (const { kind, path } of table) if (kinds[kind].tracked) write(repo, path, 'head\n');
    commit(repo, 'base');
    write(repo, '.gitignore', '*.log\n*.gen\n');
    commit(repo, 'rule');
    for (const { kind, path } of table) {
      if (state(kind) === 'changed' || kind === 'untracked' || kind === 'ignored') write(repo, path, 'boss\n');
      if (state(kind) === 'deleted') rmSync(join(repo, path));
    }
    return repo;
  }

  function work(repo: string, table: readonly Row[]): void {
    for (const { action, path, also } of table) {
      const at = join(repo, path);
      if (['change', 'remove', 'folder', 'link', 'restore'].includes(action)) rmSync(at, { force: true });
      if (action === 'change') write(repo, path, 'work\n');
      if (action === 'restore') write(repo, path, 'head\n');
      if (action === 'move') renameSync(at, join(repo, also!));
      if (action === 'folder') write(repo, also!, 'work\n');
      if (action === 'link') symlinkSync('work.txt', at);
      if (action === 'mode') chmodSync(at, 0o755);
    }
    appendFileSync(join(repo, '.gitignore'), '*.hidden*\n');
  }

  const said = ({ stdout }: Result, mark: RegExp): string[] => stdout.split('\n').filter((line) => mark.test(line)).sort();

  const modes = process.platform === 'win32' ? [false] : [true, false];
  it.each(modes)('is judged as the rules say by both checks, where the folder shows modes: %s', async (shown) => {
    const table = rows(shown);
    for (const committing of [false, true]) {
      const repo = build(table, shown);
      const line = observe(repo);
      work(repo, table);
      write(repo, 'work.txt', 'work\n');
      git(repo, 'add', '.gitignore', 'work.txt');
      if (committing) {
        // Every path that a commit can take: not a file that was never in HEAD and is gone.
        const paths = table.flatMap(({ kind, action, path, also }) => {
          if (action === 'none') return [];
          const gone = !kinds[kind].tracked && ['remove', 'move'].includes(action);
          return [...(gone ? [] : [path]), ...(action === 'move' ? [also!] : [])];
        });
        git(repo, 'add', '--force', '--all', '--', ...paths);
      }
      git(repo, 'commit', '--quiet', '-m', 'work');
      const result = committed(repo, line);
      const expected = table.flatMap((row) => ofCommitted(row, committing)).sort();
      expect(said(result, /^(Lost|Left uncommitted): /)).toEqual(expected);
      expect(expected.length).toBeGreaterThan(0);
      expect(result.status).toBe(1);
      await report();
    }
    const repo = build(table, shown);
    const line = observe(repo);
    expectAccepted(unchanged(repo, line), repo);
    work(repo, table);
    const result = unchanged(repo, line);
    expect(said(result, /^Changed: /)).toEqual(['Changed: .gitignore', ...table.flatMap(ofUnchanged)].sort());
    expect(result.status).toBe(1);
  }, 300_000);
});

describe('repositories in an unusual state', () => {
  it('works at a detached HEAD', () => {
    const repo = repository();
    git(repo, 'switch', '--quiet', '--detach');
    const before = observe(repo);
    write(repo, 'own.txt', 'own\n');
    commit(repo);
    expectAccepted(committed(repo, before), repo);
  });

  it('works in a linked worktree', () => {
    const repo = repository();
    const linked = join(folder(), 'linked');
    git(repo, 'worktree', 'add', '--quiet', '-b', 'side', linked);
    write(repo, 'elsewhere.txt', 'not here\n');
    const before = observe(linked);
    write(linked, 'own.txt', 'own\n');
    commit(linked);
    expectAccepted(committed(linked, before), linked);
  });

  it('works in a shallow clone, and refuses once later history is cut short', () => {
    const origin = repository();
    own(origin);
    const repo = folder();
    git(repo, 'clone', '--quiet', '--depth', '1', pathToFileURL(origin).href, '.');
    const before = observe(repo);
    write(repo, 'a.txt', 'step\n');
    commit(repo);
    expectAccepted(committed(repo, before), repo);
    git(repo, 'push', '--quiet', 'origin', 'HEAD:refs/heads/work');
    git(repo, 'fetch', '--quiet', '--depth', '1', 'origin', 'work');
    expectRefused(committed(repo, before), 'HEAD does not descend from');
  });

  it('takes files unmerged or added with intent only as they stand', () => {
    const repo = repository();
    git(repo, 'switch', '--quiet', '-c', 'side');
    write(repo, 'a.txt', 'side\n');
    commit(repo);
    git(repo, 'switch', '--quiet', 'main');
    write(repo, 'a.txt', 'main\n');
    commit(repo);
    expect(() => git(repo, 'merge', '--quiet', 'side')).toThrow();
    const before = observe(repo);
    expect(git(repo, 'show', `${before.split(' ')[1]}:a.txt`)).toContain('<<<<<<<');
    git(repo, 'commit', '--quiet', '-am', 'merge');
    write(repo, 'seed.txt', 'seed\n');
    git(repo, 'add', '--intent-to-add', 'seed.txt');
    expectRefused(committed(repo, before), 'Left uncommitted: seed.txt');
    commit(repo);
    expectAccepted(committed(repo, before), repo);
  });

  it('sees a file whatever mark on the index hides it from Git', () => {
    for (const mark of ['--assume-unchanged', '--skip-worktree']) {
      const repo = repository();
      const before = observe(repo);
      git(repo, 'update-index', mark, 'b.txt');
      own(repo);
      write(repo, 'b.txt', 'hidden\n');
      expectRefused(committed(repo, before), 'Left uncommitted: b.txt');
    }
  });

  it('sees which commit a submodule or a nested repository is at, not its own changes', () => {
    const repo = repository();
    git(repo, 'submodule', '--quiet', 'add', repository(), 'library');
    commit(repo);
    const nested = join(repo, 'nested');
    mkdirSync(nested);
    git(nested, 'init', '--quiet');
    expectRefused(run(texts.observe, repo), "'nested/' does not have a commit checked out");
    write(nested, 'x.txt', 'x\n');
    commit(nested);
    const before = observe(repo);
    own(repo);
    for (const path of ['library', 'nested']) {
      write(join(repo, path), 'new.txt', 'inside\n');
      expectAccepted(committed(repo, before), repo);
      commit(join(repo, path));
      const result = committed(repo, before);
      expect(result.status).not.toBe(0);
      // The nested repository was there, uncommitted, before the work; the submodule was committed.
      expect(result.stdout).toContain(`${path === 'nested' ? 'Lost' : 'Left uncommitted'}: ${path}\n`);
      git(repo, '-c', 'advice.addEmbeddedRepo=false', 'add', path);
      git(repo, 'commit', '--quiet', '-m', path);
      expectAccepted(committed(repo, before), repo);
    }
  });

  it('runs the clean filters the repository configures, and fails with a required one', () => {
    const repo = repository();
    git(repo, 'config', 'filter.upper.clean', 'tr a-z A-Z');
    write(repo, '.gitattributes', 'a.txt filter=upper\n');
    write(repo, 'a.txt', 'boss\n');
    expect(git(repo, 'show', `${observe(repo).split(' ')[1]}:a.txt`)).toBe('BOSS');
    git(repo, 'config', 'filter.upper.clean', 'false');
    git(repo, 'config', 'filter.upper.required', 'true');
    expectRefused(run(texts.observe, repo), 'a.txt');
  });

  it('passes over what Git only warns of, with the warning on the record', () => {
    const repo = repository();
    git(repo, 'config', 'core.autocrlf', 'true');
    git(repo, 'config', 'core.safecrlf', 'warn');
    const { status, stdout, stderr } = run(texts.observe, repo);
    expect(status).toBe(0);
    expect(stderr).toContain('LF will be replaced by CRLF');
    own(repo);
    expect(committed(repo, stdout)).toMatchObject({ status: 0, stdout: git(repo, 'rev-parse', 'HEAD') });
  });

  it('observes work in a sparse checkout, and refuses a new file outside it', () => {
    const repo = repository();
    write(repo, 'in/x.txt', 'x\n');
    write(repo, 'out/y.txt', 'y\n');
    commit(repo);
    git(repo, 'switch', '--quiet', '-c', 'side');
    write(repo, 'out/z.txt', 'z\n');
    commit(repo);
    git(repo, 'switch', '--quiet', 'main');
    git(repo, 'sparse-checkout', 'set', '--cone', 'in');
    expect(existsSync(join(repo, 'out'))).toBe(false);
    write(repo, 'in/x.txt', 'boss\n');
    const before = observe(repo);
    expect(git(repo, 'diff', '--name-only', ...before.split(' '))).toBe('in/x.txt');
    // What the checkout leaves out is as it was, for the check of an unchanged folder too.
    expectAccepted(unchanged(repo, before), repo);
    write(repo, 'in/new.txt', 'new\n');
    only(repo, 'in/new.txt');
    expectAccepted(committed(repo, before), repo);
    // A merge that brings a file outside it leaves nothing uncommitted.
    git(repo, 'merge', '--quiet', '--no-edit', 'side');
    expect(existsSync(join(repo, 'out'))).toBe(false);
    expectAccepted(committed(repo, before), repo);
    write(repo, 'out/new.txt', 'new\n');
    expectRefused(committed(repo, before), 'outside of your sparse-checkout definition', 'out/new.txt');
    rmSync(join(repo, 'out'), { recursive: true });
    expectAccepted(committed(repo, before), repo);
    // An earlier change that is lost comes back from the observation here too.
    git(repo, 'checkout', '--', 'in/x.txt');
    expectRefused(committed(repo, before), 'Lost: in/x.txt');
    git(repo, 'restore', `--source=${before.split(' ')[1]}`, '--worktree', '--', 'in/x.txt');
    expectAccepted(committed(repo, before), repo);
  });

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
    'refuses a file that cannot be read, and only warns of such a folder',
    () => {
      const repo = repository();
      write(repo, 'secret.txt', 'x\n');
      const before = observe(repo);
      own(repo);
      chmodSync(join(repo, 'secret.txt'), 0);
      expectRefused(run(texts.observe, repo), 'secret.txt');
      expectRefused(committed(repo, before), 'secret.txt');
      chmodSync(join(repo, 'secret.txt'), 0o644);
      write(repo, 'folder/x.txt', 'x\n');
      chmodSync(join(repo, 'folder'), 0);
      const result = committed(repo, before);
      chmodSync(join(repo, 'folder'), 0o755);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain('folder/');
      expectRefused(committed(repo, before), 'Left uncommitted: folder/x.txt');
    },
  );
});

describe('setup', () => {
  const emptyFirstCommit = (repo: string, result: Result): void => {
    expectAccepted(result, repo);
    expect(git(repo, 'rev-list', '--count', 'HEAD')).toBe('1');
    expect(git(repo, 'ls-tree', '-r', 'HEAD')).toBe('');
    expect(git(repo, 'symbolic-ref', 'HEAD')).toBe('refs/heads/main');
  };

  it('makes a repository with an empty first commit in an empty folder', () => {
    const plain = folder();
    emptyFirstCommit(plain, run(texts.setup, plain));
    expect(git(plain, 'status', '--porcelain')).toBe('');
    // What the commit steps then start from.
    const before = observe(plain);
    own(plain);
    expectAccepted(committed(plain, before), plain);
  });

  it('makes no repository in a folder that holds files: it says to run "git init", and goes on from there', () => {
    for (const name of ['draft.txt', '.env', 'src/app.js']) {
      const plain = folder();
      write(plain, name, 'draft\n');
      const entries = readdirSync(plain);
      expectRefused(run(texts.setup, plain), 'This folder holds files and is in no Git repository', 'run "git init" in it');
      expect(readdirSync(plain)).toEqual(entries);
      git(plain, 'init', '--quiet');
      emptyFirstCommit(plain, run(texts.setup, plain));
      expect(git(plain, 'status', '--porcelain', '--untracked-files=all')).toBe(`?? ${name}`);
      // What the commit steps then start from.
      const before = observe(plain);
      commit(plain);
      expectAccepted(committed(plain, before), plain);
    }
  });

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
    'takes for empty no folder that holds a file with a line break for its name, and none that it cannot list',
    () => {
      const odd = folder();
      writeFileSync(join(odd, '\n'), '');
      expectRefused(run(texts.setup, odd), 'This folder holds files and is in no Git repository');
      expect(readdirSync(odd)).toEqual(['\n']);
      const closed = folder();
      write(closed, 'draft.txt', 'draft\n');
      chmodSync(closed, 0o300);
      try {
        expectRefused(run(texts.setup, closed), 'The files of this folder cannot be listed.');
      } finally {
        chmodSync(closed, 0o700);
      }
      expect(readdirSync(closed)).toEqual(['draft.txt']);
    },
  );

  it('says so where there is no git program', () => {
    const repo = repository();
    const bin = join(folder(), 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'probe'), '');
    for (const at of [repo, folder()]) {
      const result = run(`PATH='${bin}'\n${texts.setup}`, at);
      expectRefused(result, 'There is no git program to run');
    }
  });

  it('gives an empty repository its first commit and keeps what is staged', () => {
    const repo = folder();
    git(repo, 'init', '--quiet');
    write(repo, 'staged.txt', 'staged\n');
    git(repo, 'add', 'staged.txt');
    write(repo, 'staged.txt', 'edited\n');
    write(repo, 'loose.txt', 'loose\n');
    emptyFirstCommit(repo, run(texts.setup, repo));
    expect(git(repo, 'status', '--porcelain').split('\n')).toEqual(['AM staged.txt', '?? loose.txt']);
    expect(git(repo, 'show', ':staged.txt')).toBe('staged');
  });

  it('leaves a repository that has a commit as it is, however often it runs', () => {
    const repo = repository();
    write(repo, 'a.txt', 'boss\n');
    const state = gitState(repo);
    expectAccepted(run(texts.setup, repo), repo);
    expectAccepted(run(texts.setup, repo), repo);
    expect(gitState(repo)).toEqual(state);
    const plain = folder();
    const first = run(texts.setup, plain);
    expect(run(texts.setup, plain)).toEqual({ ...first, stderr: '' });
  });

  it('uses the repository a folder is within', () => {
    const repo = repository();
    mkdirSync(join(repo, 'within'));
    expect(run(texts.setup, join(repo, 'within')).stdout).toBe(git(repo, 'rev-parse', 'HEAD'));
    expect(existsSync(join(repo, 'within', '.git'))).toBe(false);
  });

  it('knows its folder by another spelling', (context) => {
    const repo = repository();
    const other = join(dirname(repo), repo.slice(dirname(repo).length + 1).toUpperCase());
    if (!existsSync(other)) return context.skip();
    const env = { ...environment(), PWD: other };
    expect(run(texts.setup, other, env)).toMatchObject({ status: 0, stdout: git(repo, 'rev-parse', 'HEAD') });
    expect(run(texts.observe, other, env).stdout).toBe(observe(repo));
  });

  it('refuses without an identity, and succeeds once there is one', () => {
    const plain = folder();
    expectRefused(run(texts.setup, plain, environment(anonymous)), 'name and an email');
    expect(git(plain, 'for-each-ref')).toBe('');
    emptyFirstCommit(plain, run(texts.setup, plain));
  });

  it('replaces no repository that Git cannot use', () => {
    const outer = folder();
    mkdirSync(join(outer, '.git'));
    mkdirSync(join(outer, 'within'));
    expectRefused(run(texts.setup, outer), 'Git cannot use the repository at');
    expectRefused(run(texts.setup, join(outer, 'within')), 'Git cannot use the repository at');
    expect(readdirSync(join(outer, '.git'))).toEqual([]);
    expect(readdirSync(join(outer, 'within'))).toEqual([]);

    const pruned = folder();
    writeFileSync(join(pruned, '.git'), `gitdir: ${join(scratch, 'nowhere')}\n`);
    expectRefused(run(texts.setup, pruned), 'Git cannot use the repository at');

    const repo = repository();
    expectRefused(run(texts.setup, join(repo, '.git')), 'Git cannot use the repository at');
    const bare = folder();
    git(bare, 'init', '--quiet', '--bare');
    expectRefused(run(texts.setup, bare), 'without a worktree');
    expect(existsSync(join(bare, '.git'))).toBe(false);
  });

  it('writes to no repository beyond the nearest, also one with no commit yet', () => {
    const parent = folder();
    git(parent, 'init', '--quiet');
    const broken: Record<string, (path: string) => void> = {
      folder: (path) => { mkdirSync(path); },
      file: (path) => writeFileSync(path, `gitdir: ${join(scratch, 'nowhere')}\n`),
      ...(process.platform === 'win32' ? {} : { link: (path: string) => symlinkSync('nowhere', path) }),
    };
    for (const [name, make] of Object.entries(broken)) {
      mkdirSync(join(parent, name, 'within'), { recursive: true });
      make(join(parent, name, '.git'));
      for (const at of [join(parent, name), join(parent, name, 'within')]) {
        // On Windows the shell names the folder its own way.
        expectRefused(run(texts.setup, at), 'Git cannot use the repository at', process.platform === 'win32' ? `/${name} ` : `${join(parent, name)} `);
      }
    }
    expect(git(parent, 'for-each-ref')).toBe('');
    // Nor to one the environment names, in whole or in part. An observation agrees.
    const other = join(parent, '.git');
    for (const variables of [
      { GIT_DIR: other },
      { GIT_COMMON_DIR: other },
      { GIT_DIR: other, GIT_WORK_TREE: parent, GIT_INDEX_FILE: join(other, 'index') },
      { GIT_OBJECT_DIRECTORY: join(other, 'objects') },
    ]) {
      const plain = folder();
      const named = { ...environment(), ...variables };
      expectAccepted(run(texts.setup, plain, named), plain);
      expect(git(parent, 'for-each-ref')).toBe('');
      const before = observe(plain);
      expect(run(texts.observe, plain, named)).toEqual({ status: 0, stdout: before, stderr: '' });
      own(plain);
      expectAccepted(run(check(before), plain, named), plain);
    }
    // A usable parent gets its own commit from a plain folder within it.
    mkdirSync(join(parent, 'plain'));
    emptyFirstCommit(parent, run(texts.setup, join(parent, 'plain')));
  });

  it('gives no first commit to a branch whose commit is missing', () => {
    const repo = repository();
    const head = git(repo, 'rev-parse', 'HEAD');
    rmSync(join(repo, '.git', 'objects', head.slice(0, 2), head.slice(2)));
    expectRefused(run(texts.setup, repo), 'HEAD names a commit that Git cannot read.');
    expect(readFileSync(join(repo, '.git', 'refs', 'heads', 'main'), 'utf8')).toBe(`${head}\n`);
  });
});

it('REVIEW reads the commit at HEAD of its own folder, whatever the environment names', () => {
  const { command } = machineSteps(reviewMachine).find(({ sourceItem }) => sourceItem === 'review-28')!.input({});
  const repo = repository();
  const other = repository();
  own(other);
  mkdirSync(join(repo, 'within'));
  for (const variables of [
    { GIT_DIR: join(other, '.git') },
    { GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, '.git', 'index') },
  ]) {
    const named = { ...environment(), ...variables };
    expect(run('git rev-parse HEAD', repo, named).stdout.trim()).toBe(git(other, 'rev-parse', 'HEAD'));
    for (const at of [repo, join(repo, 'within')]) {
      expect(run(command, at, named)).toEqual({ status: 0, stdout: git(repo, 'rev-parse', 'HEAD'), stderr: '' });
    }
  }
});

it('an installed package keeps the observation when its process ends in the middle of the work', async () => {
  // The package as Spex installs it: its files alone, away from this checkout.
  const installed = join(folder(), 'review');
  cpSync(fileURLToPath(new URL('../reference/review', import.meta.url)), installed, {
    recursive: true, filter: (path) => !/\.test\.ts$|\.slc-verify$/.test(path),
  });
  const repo = repository();
  write(repo, 'a.txt', 'changed by Boss\n');
  const saved = join(folder(), 'saved.json');
  const once = async (): Promise<string> => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [
      fileURLToPath(new URL('../reference/sdlc/review.playbook/installed-review.mjs', import.meta.url)),
      join(installed, 'playbooks/review/review.playbook/review.registry.js'), repo, saved,
    ], { cwd: scratch, encoding: 'utf8', env: environment() });
    expect({ status, stderr }).toEqual({ status: 0, stderr: '' });
    await report();
    return stdout;
  };

  const before = observe(repo);
  expect(await once()).toBe('');
  expect(readFileSync(saved, 'utf8')).toContain(before);
  expect(git(repo, 'status', '--porcelain')).toBe(' M a.txt\n?? fix.txt');

  // Observed anew, the folder would have the fix among what was there before.
  const { calls, scripts, run: result } = JSON.parse(await once());
  const refusal = `Left uncommitted: fix.txt\nThere is no new commit.\nCommit the work on top of ${before.split(' ')[0]} and leave nothing of it uncommitted.`;
  expect(calls.map(({ role }: { role: string }) => role)).toEqual(['coder', 'coder', 'reviewer']);
  expect(calls[1].prompt).toContain(refusal.replaceAll('\n', '\n> '));
  const head = git(repo, 'rev-parse', 'HEAD');
  expect(scripts).toEqual([
    { item: 'review-30', exitStatus: 1, output: expect.stringContaining(refusal) },
    { item: 'review-30', exitStatus: 0 },
  ]);
  expect(result).toMatchObject({
    outcome: 'terminal', output: { verdict: 'clean', evaluatedRevision: head, reviewerOutput: 'No findings remain.' },
  });
  expect(git(repo, 'status', '--porcelain')).toBe(' M a.txt');
}, 120_000);
