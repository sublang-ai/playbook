// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 SubLang International <https://sublang.ai>

import { privatePermissions, mkdirPrivate, renameWithRetry } from "./private-paths.js";
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  rmdir,
} from 'node:fs/promises';
import { hostname as systemHostname, tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  assertPlaybookEffectLedger,
  emptyPlaybookEffectLedger,
  snapshotJsonValue,
} from '../../../../src/xstate-runtime.js';
import {
  baselineWithAdmittedEntries,
  preparationAdmittedEntries,
} from '../../../../src/preparation-change.js';
import { applyEffectLedgerCommands } from './session-store.js';
import {
  classifyOwnerMachine,
  describeOwnerMachine,
  isMachineIdentity,
  lazyMachineIdentity,
  resolveMachineIdentity,
} from './machine-identity.js';

const CLAIM_SCHEMA = 1;
const CLAIM_OWNER_FILE = 'owner.json';
const CLAIM_ROOT_NAME = 'playbook-effect-claims';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OID_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// The HEAD of a worktree whose HEAD names no commit yet (an unborn branch) or
// of a directory that is not a repository yet: the all-zero OID Git itself
// reports for "no object". Exactly one root commit descends from it.
export const NULL_GIT_OID = '0'.repeat(40);
const CLAIM_COLLISION_CODES = new Set(['EEXIST', 'ENOTEMPTY']);
const processClaims = new Map();
const capabilityLedgerServices = new WeakMap();
const processClaimEntries = new WeakMap();

export const REPOSITORY_RECEIPT_CLASSIFICATIONS = Object.freeze([
  'unchanged',
  'one-descendant-commit',
  'multiple-commits',
  'rewritten-or-non-descendant',
  'worktree-only-change',
  'concurrent-or-foreign-change',
  'observation-ambiguous',
]);

export class RepositoryObservationAmbiguousError extends Error {
  constructor(
    message = 'repository observation changed while it was sampled',
    options,
  ) {
    super(message, options);
    this.name = 'RepositoryObservationAmbiguousError';
  }
}

function errorCode(error) {
  return typeof error === 'object' && error !== null ? error.code : undefined;
}

function processClaimKey(identity) {
  return `${identity.gitDir}\0${identity.worktree}`;
}

function registerProcessClaim(claim, local) {
  const key = processClaimKey(claim.identity);
  const entry = { claim, key, state: 'active', local };
  processClaims.set(key, entry);
  processClaimEntries.set(claim, entry);
}

function quarantineProcessClaim(claim, recovery) {
  const entry = processClaimEntries.get(claim);
  if (entry === undefined) return;
  entry.state = 'quarantined';
  if (recovery !== undefined) entry.recovery = recovery;
}

function processClaimRecovery(claim) {
  return processClaimEntries.get(claim)?.recovery;
}

function sameProcessRecovery(left, right) {
  return (
    left !== undefined &&
    right !== undefined &&
    left.sessionId === right.sessionId &&
    left.playbookId === right.playbookId &&
    sameOrderedSet(left.boundaryIds, right.boundaryIds)
  );
}

function forgetProcessClaim(claim) {
  const entry = processClaimEntries.get(claim);
  if (entry === undefined) return;
  if (processClaims.get(entry.key) === entry) processClaims.delete(entry.key);
  processClaimEntries.delete(claim);
}

async function acquireRecoveryClaim(coordinator, identity, recovery) {
  const key = processClaimKey(identity);
  const entry = processClaims.get(key);
  if (entry === undefined) {
    return coordinator.acquire(identity.worktree);
  }
  if (entry.state !== 'quarantined') {
    throw new Error('repository claim is not available for recovery');
  }
  if (!sameProcessRecovery(entry.recovery, recovery)) {
    throw new Error(
      'repository claim belongs to another live reconciliation boundary',
    );
  }
  entry.state = 'recovering';
  try {
    await entry.claim.assertOwner();
    return entry.claim;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      forgetProcessClaim(entry.claim);
      return coordinator.acquire(identity.worktree);
    }
    entry.state = 'quarantined';
    throw error;
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const member of Object.values(value)) deepFreeze(member);
    Object.freeze(value);
  }
  return value;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function assertOid(value, label) {
  if (typeof value !== 'string' || !OID_PATTERN.test(value)) {
    throw new TypeError(`${label} must be a Git commit OID`);
  }
}

function assertSignal(signal) {
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new TypeError('repository claim signal must be an AbortSignal');
  }
}

function assertAllowedDispositions(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError('allowedDispositions must be a nonempty array');
  }
  const allowed = new Set([
    'unchanged',
    'one-descendant-commit',
    'deferred',
  ]);
  for (const disposition of value) {
    if (typeof disposition !== 'string' || !allowed.has(disposition)) {
      throw new TypeError(
        'allowedDispositions entries must be unchanged, one-descendant-commit, or deferred',
      );
    }
  }
  return Object.freeze([...new Set(value)]);
}

function runCommand(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = execFile(
      command,
      args,
      {
        cwd: options.cwd,
        encoding: 'buffer',
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: '0',
          LC_ALL: 'C',
          ...options.env,
        },
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          Object.defineProperties(error, {
            stdout: { value: stdout },
            stderr: { value: stderr },
          });
          rejectPromise(error);
          return;
        }
        resolvePromise(Buffer.from(stdout));
      },
    );
    if (options.input !== undefined) child.stdin.end(options.input);
  });
}

function runGit(cwd, args, options = {}) {
  return runCommand('git', ['--literal-pathspecs', ...args], {
    ...options,
    cwd,
  });
}

async function runGitText(cwd, args, options = {}) {
  const raw = await runGit(cwd, args, options);
  const content = raw.at(-1) === 0x0a ? raw.subarray(0, -1) : raw;
  const value = content.toString('utf8');
  if (!Buffer.from(value, 'utf8').equals(content)) {
    throw new RepositoryObservationAmbiguousError(
      'Git returned text that is not lossless UTF-8',
    );
  }
  return value;
}

async function syncDirectory(path) {
  if (process.platform === 'win32') return;
  let directory;
  try {
    directory = await open(path, 'r');
    await directory.sync();
  } finally {
    await directory?.close();
  }
}

function containsPath(root, path) {
  const suffix = relative(root, path);
  return suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix);
}

// HOME, TMPDIR and XDG settings can differ between hosts. The private
// resolver lets fixtures supply a scratch parent even in a child process.
const entryPaths = {
  async parent(system = {}) {
    const platform = system.platform ?? process.platform;
    if (platform === 'darwin') {
      const output = await (system.run ?? runCommand)('/usr/bin/getconf', ['DARWIN_USER_CACHE_DIR']);
      return physicalDirectory(output.toString().trimEnd());
    }
    if (platform === 'win32') {
      const profile = await physicalDirectory(system.profile ?? userInfo().homedir);
      return join(profile, 'AppData', 'Local');
    }
    const uid = process.getuid();
    const runtime = join(system.runUser ?? '/run/user', String(uid));
    try {
      await assertPrivateDirectory(runtime, 'user runtime directory');
      return runtime;
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error;
    }
    const temp = await realpath(system.tmp ?? '/tmp');
    for (let slot = 0; ; slot++) {
      const parent = join(temp, `playbook-entry-${uid}-${slot}`);
      try {
        await ensureClaimRoot(parent);
        return parent;
      } catch (error) {
        // A different account may already own this name in the sticky directory.
        const occupied = await (system.lstat ?? lstat)(parent);
        if (occupied.uid === uid) throw error;
      }
    }
  },
};

async function entryClaimDirectory(worktree) {
  const root = join(await entryPaths.parent(), '.playbook-repository-entry-v2');
  if (containsPath(worktree, root)) throw new Error('no external repository entry location');
  return root;
}

// Encode one physical component per level. Keep branch names distinct from
// UUIDs and independent of case folding and name limits on the store volume.
function entryScopeBranches(root, worktree) {
  const branches = [join(root, 'scopes')];
  const path = process.platform === 'win32' ? worktree.toLowerCase() : worktree;
  for (const part of path.split(sep).filter(Boolean)) {
    const key = Buffer.byteLength(part) < 32
      ? Buffer.from(part).toString('hex')
      : createHash('sha256').update(part).digest('hex');
    branches.push(join(branches.at(-1), `p-${key}`));
  }
  return branches;
}

function entryScopeBranch(root, worktree) {
  return entryScopeBranches(root, worktree).at(-1);
}

async function readEntryScope(root, path, expected) {
  try {
    // Re-check the containing directories when using a previously observed
    // claim. The initial walk already checked them before following each edge.
    if (expected) {
      for (const part of entryScopeBranches(root, expected.worktree)) {
        await assertPrivateDirectory(part, `repository entry branch ${part}`);
      }
    }
    const owner = await readClaimOwner(path, true);
    if (join(entryScopeBranch(root, owner.worktree), owner.ownerToken) !== path ||
        (expected && !isDeepStrictEqual(owner, expected))) {
      throw new Error('scope path or ownership mismatch');
    }
    return owner;
  } catch (error) {
    throw new Error(`repository entry scope ${path}: ${error.message}`, { cause: error });
  }
}

// Admission serializes this walk with all changes to the published tree.
// Never even stat a sibling branch. A token directory is a claim even if
// its owner file is gone, whereas an empty branch has no owner.
async function overlappingScopes(root, target) {
  const found = [];
  async function visit(branch) {
    await assertPrivateDirectory(branch, `repository entry branch ${branch}`);
    for (const name of await readdir(branch)) {
      const path = join(branch, name);
      if (/^p-(?:[0-9a-f]{2}){1,32}$/i.test(name)) {
        if (containsPath(path, target) || containsPath(target, path)) await visit(path);
      } else if (UUID_PATTERN.test(name)) {
        found.push({ path, owner: await readEntryScope(root, path) });
      }
    }
  }
  const scopes = join(root, 'scopes');
  await ensureClaimRoot(scopes, `repository entry scopes ${scopes}`);
  await visit(scopes);
  return found;
}

async function pruneScopeBranches(branches) {
  for (let i = branches.length - 1; i > 0; --i) {
    try { await rmdir(branches[i]); }
    catch { break; } // A sibling or another scope may still need this branch.
  }
}

async function physicalDirectory(path) {
  // getcwd resolves macOS firmlinks the same way Git does.
  if (process.platform === 'darwin') {
    const output = await runCommand('/bin/pwd', ['-P'], { cwd: path });
    return output.toString().replace(/\n$/, '');
  }
  return realpath(path);
}

function pathInside(root, path) {
  const absolute = resolve(root, path);
  const suffix = relative(root, absolute);
  if (suffix === '' || (!suffix.startsWith(`..${sep}`) && suffix !== '..' && !isAbsolute(suffix))) {
    return absolute;
  }
  throw new RepositoryObservationAmbiguousError(
    `Git reported a path outside the canonical worktree: ${JSON.stringify(path)}`,
  );
}

function splitFixedFields(record, count) {
  const fields = [];
  let offset = 0;
  for (let index = 0; index < count; index += 1) {
    const separator = record.indexOf(' ', offset);
    if (separator < 0) {
      throw new RepositoryObservationAmbiguousError(
        'Git returned a malformed porcelain-v2 record',
      );
    }
    fields.push(record.slice(offset, separator));
    offset = separator + 1;
  }
  fields.push(record.slice(offset));
  return fields;
}

function splitNulRecords(raw) {
  if (raw.length === 0) return [];
  if (raw.at(-1) !== 0) {
    throw new RepositoryObservationAmbiguousError(
      'Git returned an unterminated porcelain-v2 record',
    );
  }
  const records = [];
  let offset = 0;
  for (let index = 0; index < raw.length; index += 1) {
    if (raw[index] !== 0) continue;
    records.push(raw.subarray(offset, index));
    offset = index + 1;
  }
  return records;
}

function decodeGitRecord(raw) {
  const value = raw.toString('utf8');
  if (!Buffer.from(value, 'utf8').equals(raw)) {
    throw new RepositoryObservationAmbiguousError(
      'Git returned a path that is not lossless UTF-8',
    );
  }
  return value;
}

function parseStatusRecords(raw) {
  const tokens = splitNulRecords(raw).map(decodeGitRecord);
  const records = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const record = tokens[index];
    if (record.startsWith('? ')) {
      records.push({ kind: 'untracked', path: record.slice(2) });
      continue;
    }
    if (record.startsWith('1 ')) {
      const fields = splitFixedFields(record, 8);
      records.push({
        kind: 'ordinary',
        xy: fields[1],
        submodule: fields[2],
        headMode: fields[3],
        indexMode: fields[4],
        worktreeMode: fields[5],
        headOid: fields[6],
        indexOid: fields[7],
        path: fields[8],
      });
      continue;
    }
    if (record.startsWith('2 ')) {
      const fields = splitFixedFields(record, 9);
      const originalPath = tokens[index + 1];
      if (originalPath === undefined) {
        throw new RepositoryObservationAmbiguousError(
          'Git returned a rename without its original path',
        );
      }
      index += 1;
      records.push({
        kind: 'rename-or-copy',
        xy: fields[1],
        submodule: fields[2],
        headMode: fields[3],
        indexMode: fields[4],
        worktreeMode: fields[5],
        headOid: fields[6],
        indexOid: fields[7],
        score: fields[8],
        path: fields[9],
        originalPath,
      });
      continue;
    }
    if (record.startsWith('u ')) {
      const fields = splitFixedFields(record, 10);
      records.push({
        kind: 'unmerged',
        xy: fields[1],
        submodule: fields[2],
        stage1Mode: fields[3],
        stage2Mode: fields[4],
        stage3Mode: fields[5],
        worktreeMode: fields[6],
        stage1Oid: fields[7],
        stage2Oid: fields[8],
        stage3Oid: fields[9],
        path: fields[10],
      });
      continue;
    }
    throw new RepositoryObservationAmbiguousError(
      `Git returned an unsupported porcelain-v2 record ${JSON.stringify(record)}`,
    );
  }
  return records;
}

async function worktreePathIdentity(worktree, path, modeHint, allowMissing) {
  const absolute = pathInside(worktree, path);
  let before;
  try {
    before = await lstat(absolute, { bigint: true });
  } catch (error) {
    if (errorCode(error) === 'ENOENT' && allowMissing) {
      return Object.freeze({ kind: 'missing' });
    }
    throw new RepositoryObservationAmbiguousError(
      `cannot inspect reported repository path: ${JSON.stringify(path)}`,
      { cause: error },
    );
  }

  let identity;
  if (before.isFile()) {
    let bytes;
    try {
      bytes = await readFile(absolute);
    } catch (error) {
      throw new RepositoryObservationAmbiguousError(
        `cannot read reported repository file: ${JSON.stringify(path)}`,
        { cause: error },
      );
    }
    identity = {
      kind: 'file',
      mode: (before.mode & 0o111n) === 0n ? '100644' : '100755',
      content: `sha256:${sha256(bytes)}`,
    };
  } else if (before.isSymbolicLink()) {
    let target;
    try {
      target = await readlink(absolute, { encoding: 'buffer' });
    } catch (error) {
      throw new RepositoryObservationAmbiguousError(
        `cannot read reported repository symlink: ${JSON.stringify(path)}`,
        { cause: error },
      );
    }
    identity = {
      kind: 'symlink',
      mode: '120000',
      content: `sha256:${sha256(target)}`,
    };
  } else if (before.isDirectory()) {
    let nested;
    try {
      const nestedIdentity = await resolveCanonicalGitWorktree(absolute);
      if (nestedIdentity.worktree !== (await realpath(absolute))) {
        throw new Error('directory is not a nested Git worktree root');
      }
      nested = await observeResolvedWorktree(nestedIdentity);
    } catch (error) {
      throw new RepositoryObservationAmbiguousError(
        `cannot address repository directory content: ${JSON.stringify(path)}`,
        { cause: error },
      );
    }
    identity = {
      kind: 'directory',
      mode: modeHint === '160000' ? '160000' : '040000',
      content: `sha256:${sha256(
        JSON.stringify([nested.head, nested.projectionDigest]),
      )}`,
    };
  } else {
    throw new RepositoryObservationAmbiguousError(
      `cannot address special repository path content: ${JSON.stringify(path)}`,
    );
  }

  let after;
  try {
    after = await lstat(absolute, { bigint: true });
  } catch (error) {
    throw new RepositoryObservationAmbiguousError(
      `repository path changed while sampled: ${JSON.stringify(path)}`,
      { cause: error },
    );
  }
  if (
    before.dev !== after.dev ||
    before.ino !== after.ino ||
    before.mode !== after.mode ||
    before.size !== after.size ||
    before.mtimeNs !== after.mtimeNs ||
    before.ctimeNs !== after.ctimeNs
  ) {
    throw new RepositoryObservationAmbiguousError(
      `repository path changed while sampled: ${JSON.stringify(path)}`,
    );
  }
  return Object.freeze(identity);
}

async function projectionFromStatus(worktree, rawStatus) {
  const records = parseStatusRecords(rawStatus);
  const entries = [];
  for (const record of records) {
    if (typeof record.path !== 'string' || record.path.length === 0) {
      throw new RepositoryObservationAmbiguousError(
        'Git returned an empty repository path',
      );
    }
    const base = { ...record };
    delete base.path;
    const needsWorktreeIdentity =
      record.kind === 'untracked' ||
      record.kind === 'unmerged' ||
      record.xy?.[1] !== '.' ||
      (record.submodule !== undefined && record.submodule !== 'N...');
    entries.push([
      record.path,
      {
        ...base,
        ...(needsWorktreeIdentity
          ? {
              worktree: await worktreePathIdentity(
                worktree,
                record.path,
                record.worktreeMode,
                record.xy?.[1] === 'D',
              ),
            }
          : {}),
      },
    ]);
  }
  entries.sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const projection = Object.create(null);
  for (const [path, entry] of entries) {
    if (Object.prototype.hasOwnProperty.call(projection, path)) {
      throw new RepositoryObservationAmbiguousError(
        `Git returned duplicate status for ${JSON.stringify(path)}`,
      );
    }
    projection[path] = deepFreeze(entry);
  }
  return Object.freeze(projection);
}

function projectionText(projection) {
  return JSON.stringify(projection);
}

function hasPath(projection, path) {
  return Object.prototype.hasOwnProperty.call(projection, path);
}

// DR-062 §1: a rename, an unmerged path, a submodule, or a nested worktree is
// preserved when byte-equal and otherwise lost, because no content matching is
// attempted for them.
function nonComparableBaselineEntry(entry) {
  return (
    entry.kind === 'rename-or-copy' ||
    entry.kind === 'unmerged' ||
    (entry.submodule !== undefined && entry.submodule !== 'N...') ||
    entry.worktree?.kind === 'directory'
  );
}

// The entry the baseline HEAD tree held for a path: an ordinary porcelain-v2
// record carries its HEAD mode and OID, `000000` means the path did not exist
// there, an untracked path never did, and an unborn baseline HEAD holds none.
function baselineHeadEntry(baseline, entry) {
  if (baseline.head === NULL_GIT_OID) return undefined;
  if (entry.kind !== 'ordinary') return undefined;
  if (entry.headMode === undefined || entry.headMode === '000000') {
    return undefined;
  }
  return { mode: entry.headMode, oid: entry.headOid };
}

function sameTreeEntry(left, right) {
  if (left === undefined || right === undefined) return left === right;
  return left.mode === right.mode && left.oid === right.oid;
}

// The entry records nothing at the path: a deleted worktree entry, or a
// staged deletion whose index holds no object.
function entryIsDeletion(entry) {
  return entry.worktree === undefined
    ? entry.indexMode === '000000'
    : entry.worktree.kind === 'missing';
}

// The entry one commit's tree holds for an exact path, or undefined when that
// tree holds none.
async function afterTreeEntry(worktree, head, path) {
  const raw = await runGitText(worktree, [
    'ls-tree',
    '-z',
    '--full-tree',
    head,
    '--',
    path,
  ]);
  for (const record of raw.split('\0')) {
    if (record.length === 0) continue;
    const tab = record.indexOf('\t');
    const fields = tab < 0 ? [] : record.slice(0, tab).split(' ');
    if (fields.length !== 3) {
      throw new RepositoryObservationAmbiguousError(
        'Git returned a malformed tree record',
      );
    }
    if (record.slice(tab + 1) !== path) continue;
    return { mode: fields[0], oid: fields[2] };
  }
  return undefined;
}

// A blob addressed exactly as `worktreePathIdentity` addresses the same bytes
// in the working tree, so a committed object and the Boss's own content are
// comparable by the projection's content addressing rather than by Git OID.
async function blobContentIdentity(worktree, mode, oid) {
  const bytes = await runGit(worktree, ['cat-file', 'blob', oid]);
  return {
    kind: mode === '120000' ? 'symlink' : 'file',
    mode,
    content: `sha256:${sha256(bytes)}`,
  };
}

function baselineContentIdentity(worktree, entry) {
  return entry.worktree === undefined
    ? blobContentIdentity(worktree, entry.indexMode, entry.indexOid)
    : entry.worktree;
}

function sameContentIdentity(left, right) {
  return (
    left.kind === right.kind &&
    left.mode === right.mode &&
    left.content === right.content
  );
}

// A worktree deletion loses the Boss's content only when neither the after
// index nor the after HEAD tree holds it; content the after HEAD cannot
// produce fails closed as lost.
async function deletionRetainsContent(baseline, after, path, entry, afterEntry) {
  try {
    const baselineIdentity = await baselineContentIdentity(after.worktree, entry);
    if (
      afterEntry.kind === 'ordinary' &&
      afterEntry.indexMode !== undefined &&
      afterEntry.indexMode !== '000000'
    ) {
      const indexIdentity = await blobContentIdentity(
        after.worktree,
        afterEntry.indexMode,
        afterEntry.indexOid,
      );
      if (sameContentIdentity(baselineIdentity, indexIdentity)) return true;
    }
    if (baseline.head === after.head) return false;
    const treeEntry = await afterTreeEntry(after.worktree, after.head, path);
    if (treeEntry === undefined || treeEntry.mode === '160000') return false;
    const treeIdentity = await blobContentIdentity(
      after.worktree,
      treeEntry.mode,
      treeEntry.oid,
    );
    return sameContentIdentity(baselineIdentity, treeIdentity);
  } catch {
    return false;
  }
}

// DR-062 §1: the fate of one baseline projection entry at the end of a
// governed call — `preserved`, `altered-uncommitted`, `altered-committed`,
// `absorbed`, or `lost`. Loss is decided before alteration: a kind that
// admits no content matching, a worktree deletion whose content survives in
// neither the index nor the new HEAD, and a commit that dropped the path all
// leave the Boss's content nowhere.
async function baselineEntryFate(baseline, after, path, entry) {
  if (hasPath(after.projection, path)) {
    const afterEntry = after.projection[path];
    if (JSON.stringify(afterEntry) === JSON.stringify(entry)) {
      return 'preserved';
    }
    if (nonComparableBaselineEntry(entry)) return 'lost';
    if (entryIsDeletion(afterEntry) && !entryIsDeletion(entry)) {
      return (await deletionRetainsContent(baseline, after, path, entry, afterEntry))
        ? 'altered-uncommitted'
        : 'lost';
    }
    return 'altered-uncommitted';
  }
  // The entry left the working tree, so only a commit this call made can hold
  // the Boss's content; a call that moved no HEAD made none.
  if (baseline.head === after.head) return 'lost';
  if (nonComparableBaselineEntry(entry)) return 'lost';
  try {
    const treeEntry = await afterTreeEntry(after.worktree, after.head, path);
    if (sameTreeEntry(treeEntry, baselineHeadEntry(baseline, entry))) {
      // The commit left the path exactly as the baseline HEAD held it, so it
      // carried no change of the Boss's and his content is nowhere.
      return 'lost';
    }
    if (entryIsDeletion(entry)) {
      return treeEntry === undefined ? 'absorbed' : 'lost';
    }
    // A commit that dropped the path, or replaced it with a gitlink, carries
    // no content of the Boss's to compare.
    if (treeEntry === undefined || treeEntry.mode === '160000') return 'lost';
    const [baselineIdentity, treeIdentity] = await Promise.all([
      baselineContentIdentity(after.worktree, entry),
      blobContentIdentity(after.worktree, treeEntry.mode, treeEntry.oid),
    ]);
    return sameContentIdentity(baselineIdentity, treeIdentity)
      ? 'absorbed'
      : 'altered-committed';
  } catch {
    // Content the after HEAD cannot produce leaves the baseline entry
    // unaccounted for, which fails closed exactly as a lost entry does.
    return 'lost';
  }
}

async function baselineEntryFates(baseline, after) {
  const fates = [];
  for (const [path, entry] of Object.entries(baseline.projection)) {
    fates.push([path, await baselineEntryFate(baseline, after, path, entry)]);
  }
  return fates;
}

// DR-062 §3: the accounting a receipt records, present exactly when one list
// is nonempty so that an all-preserved call keeps today's receipt shape.
function preExistingFromFates(fates) {
  const absorbed = [];
  const altered = [];
  const lost = [];
  for (const [path, fate] of fates) {
    if (fate === 'absorbed') absorbed.push(path);
    else if (fate === 'altered-uncommitted' || fate === 'altered-committed') {
      altered.push(path);
    } else if (fate === 'lost') lost.push(path);
  }
  if (absorbed.length + altered.length + lost.length === 0) return undefined;
  return {
    absorbed: absorbed.sort(),
    altered: altered.sort(),
    lost: lost.sort(),
  };
}

async function rawRepositoryStatus(worktree, env) {
  return runGit(
    worktree,
    [
      '-c',
      'core.fileMode=true',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.ignoreStat=false',
      '-c',
      'core.trustctime=true',
      '-c',
      'core.checkStat=default',
      'status',
      '--porcelain=v2',
      '-z',
      '--untracked-files=all',
      '--ignored=no',
      '--ignore-submodules=none',
      '--no-renames',
    ],
    { env },
  );
}

async function rawIndexVisibility(worktree, env) {
  return runGit(worktree, ['ls-files', '-v', '-z'], { env });
}

// The commit HEAD names, or the null OID when HEAD names none: `--verify
// --quiet` exits 1 without output for an unborn branch, and every other
// failure stays a failure.
async function resolveHead(worktree, env) {
  try {
    const head = await runGitText(
      worktree,
      ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'],
      { env },
    );
    assertOid(head, 'repository HEAD');
    return head;
  } catch (error) {
    if (error?.code === 1 && error.stdout?.length === 0) return NULL_GIT_OID;
    throw error;
  }
}

// DR-090 §4: the branch HEAD names, or undefined when HEAD is detached:
// `symbolic-ref --quiet` exits 1 without output for a detached HEAD, and
// every other failure stays a failure.
async function resolveBranch(worktree, env) {
  try {
    const branch = await runGitText(
      worktree,
      ['symbolic-ref', '--quiet', '--short', 'HEAD'],
      { env },
    );
    return branch.length === 0 ? undefined : branch;
  } catch (error) {
    if (error?.code === 1 && error.stdout?.length === 0) return undefined;
    throw error;
  }
}

function gitFailureSays(error, exitCode, text) {
  return (
    typeof error === 'object' &&
    error !== null &&
    error.code === exitCode &&
    Buffer.isBuffer(error.stderr) &&
    error.stderr.toString('utf8').includes(text)
  );
}

function assertIndexVisibility(raw) {
  for (const record of splitNulRecords(raw)) {
    if (record.length < 3 || record[1] !== 0x20) {
      throw new RepositoryObservationAmbiguousError(
        'Git returned malformed index-visibility data',
      );
    }
    const tag = record[0];
    if (tag === 0x53 || (tag >= 0x61 && tag <= 0x7a)) {
      throw new RepositoryObservationAmbiguousError(
        'Git index flags suppress exact tracked-worktree observation',
      );
    }
  }
}

// The governed worktree of a working directory, resolved afresh at every
// binding: the canonical root of the nearest Git worktree containing `cwd`
// when one exists (`repository: true`), otherwise the prospective root `cwd`
// itself with the `.git` a later `git init` there creates (`repository:
// false`). A prospective identity therefore equals the identity `git init`
// binds, so a boundary that initializes its own directory keeps one identity.
async function resolveGovernedWorktree(cwd, env) {
  if (typeof cwd !== 'string' || cwd.length === 0) {
    throw new TypeError('repository working directory must be a nonempty string');
  }
  let report;
  try {
    report = await runGitText(cwd, [
      'rev-parse',
      '--is-inside-work-tree',
      '--show-toplevel',
      '--absolute-git-dir',
    ], { env });
  } catch (error) {
    if (gitFailureSays(error, 128, 'must be run in a work tree')) {
      throw new Error(`${JSON.stringify(cwd)} is not inside a Git worktree`, {
        cause: error,
      });
    }
    if (!gitFailureSays(error, 128, 'not a git repository')) throw error;
    const worktree = await physicalDirectory(cwd);
    if (!(await lstat(worktree)).isDirectory()) {
      throw new Error(`${JSON.stringify(cwd)} is not a directory`);
    }
    return Object.freeze({
      identity: Object.freeze({ worktree, gitDir: join(worktree, '.git') }),
      repository: false,
    });
  }
  const [inside, reportedRoot, reportedGitDir, ...rest] = report.split('\n');
  if (inside !== 'true' || reportedGitDir === undefined || rest.length > 0) {
    throw new Error(`${JSON.stringify(cwd)} is not inside a Git worktree`);
  }
  const [worktree, gitDir] = await Promise.all([
    physicalDirectory(reportedRoot),
    realpath(reportedGitDir),
  ]);
  return Object.freeze({
    identity: Object.freeze({ worktree, gitDir }),
    repository: true,
  });
}

async function resolveEntryWorktree(cwd) {
  const result = await resolveGovernedWorktree(cwd);
  // Discovery can skip an invalid .git directory and even find a valid
  // ancestor. Neither result authorizes replacing that metadata.
  const ceilings = (process.env.GIT_CEILING_DIRECTORIES ?? '').split(delimiter).filter(Boolean);
  let path = cwd;
  while (!result.repository || path !== result.identity.worktree) {
    try {
      await lstat(join(path, '.git'));
      throw new Error(`broken Git metadata at ${join(path, '.git')}`);
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error;
    }
    if (dirname(path) === path) {
      if (result.repository) throw new Error('Git worktree does not enclose the working directory');
      break;
    }
    if (!result.repository && ceilings.includes(dirname(path))) break;
    path = dirname(path);
  }
  return result;
}

async function entryHead(worktree) {
  const head = await resolveHead(worktree);
  if (head !== NULL_GIT_OID) return { head };
  // Force Git to read the real index before authorizing a root. The
  // reserved path bounds the output even in a large pre-staged project.
  await runGit(worktree, ['ls-files', '--', '.git']);
  const branch = await runGitText(worktree, ['symbolic-ref', 'HEAD']);
  if (!branch.startsWith('refs/heads/')) throw new Error('HEAD does not name an unborn branch');
  await runGit(worktree, ['check-ref-format', branch]);
  // A missing commit can also mean a broken loose ref, or an existing
  // ref pointing at a missing/non-commit object. Neither is an unborn HEAD.
  const refPath = await runGitText(worktree, ['rev-parse', '--git-path', branch]);
  try {
    await lstat(resolve(worktree, refPath));
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
    try {
      await runGit(worktree, ['rev-parse', '--verify', '--quiet', branch]);
    } catch (refError) {
      if (errorCode(refError) === 1 && !refError.stderr?.length) return { branch };
      throw refError;
    }
  }
  throw new Error(`broken Git ref ${branch} does not name a commit`);
}

export async function prepareRepositoryEntry(options) {
  if (!isPlainObject(options) || Reflect.ownKeys(options).some((key) => !['cwd', 'mode', 'signal'].includes(key))) {
    throw new TypeError('repository entry requires only cwd, mode and optional signal');
  }
  const { cwd, mode, signal } = options;
  if (typeof cwd !== 'string' || !cwd.trim()) throw new TypeError('repository entry cwd must be nonblank');
  if (mode !== 'new-work' && mode !== 'existing-work') throw new TypeError('invalid repository entry mode');
  assertSignal(signal);

  const effects = { initialized: false };
  const coordinator = createRepositoryEffectCoordinator();
  let phase = 'resolve';
  let scope;
  let claim;
  let result;
  const checkPublication = async (mutation) => {
    phase = 'claim';
    if (await physicalDirectory(cwd) !== scope.worktree) {
      throw new Error('repository entry directory changed before publication');
    }
    await claim.assertOwner();
    await scope.assertOwner();
    signal?.throwIfAborted();
    phase = mutation;
  };
  const failed = (error) => ({
    status: 'failed',
    cause: {
      phase: signal?.aborted && Object.is(error, signal.reason) ? 'cancelled' : phase,
      reason: String(error?.message || error || 'repository entry failed'),
    },
    effects,
  });
  try {
    signal?.throwIfAborted();
    const directory = await physicalDirectory(cwd);
    if (!(await lstat(directory)).isDirectory()) throw new Error(`${cwd} is not a directory`);
    phase = 'claim';
    scope = await coordinator.acquireEntryScope(directory, signal);
    phase = 'resolve';
    signal?.throwIfAborted();
    let resolved = await resolveEntryWorktree(directory);
    const requireCommit = () => {
      phase = 'target';
      throw new Error('repository entry requires an existing worktree and HEAD commit');
    };
    if (!resolved.repository) {
      if (mode === 'existing-work') requireCommit();
      // An ordinary governed call may already hold a process-local claim
      // and initialize this directory itself. Inspect again after it settles.
      phase = 'claim';
      claim = await coordinator.acquireResolved(resolved, signal);
      phase = 'resolve';
      resolved = await resolveEntryWorktree(directory);
    }
    if (!resolved.repository) {
      phase = 'init';
      signal?.throwIfAborted();
      // Build metadata privately; a failed init may have written half a
      // repository. Publish only the completed directory on the same volume.
      const stage = await mkdtemp(join(directory, '.playbook-init-'));
      try {
        await runGit(stage, ['init', '--quiet', '--template=', '.']);
        await checkPublication('init');
        await rename(join(stage, '.git'), join(directory, '.git'));
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
      Object.assign(effects, { initialized: true, worktree: directory });
      resolved = await resolveEntryWorktree(directory);
      if (!resolved.repository || resolved.identity.worktree !== directory) {
        throw new Error('git init did not establish the requested worktree');
      }
    }
    phase = 'claim';
    await claim?.release();
    claim = undefined;
    signal?.throwIfAborted();
    claim = await coordinator.acquireResolved(resolved, signal);

    phase = 'resolve';
    const { identity } = resolved;
    const checkIdentity = async () => {
      const current = await resolveEntryWorktree(directory);
      if (!current.repository || !isDeepStrictEqual(identity, current.identity)) {
        throw new Error('repository worktree changed during entry');
      }
    };
    await checkIdentity();
    let { head, branch } = await entryHead(identity.worktree);
    if (!head) {
      if (mode === 'existing-work') requireCommit();
      phase = 'root';
      const worktree = identity.worktree;
      signal?.throwIfAborted();
      const tree = await runGitText(worktree, ['mktree'], { input: '' });
      assertOid(tree, 'empty tree');
      signal?.throwIfAborted();
      const root = await runGitText(worktree, ['-c', 'user.useConfigOnly=true', 'commit-tree', tree, '--no-gpg-sign', '-m', 'Initialize worktree']);
      assertOid(root, 'empty root');
      await checkIdentity();
      if ((await entryHead(worktree)).branch !== branch) throw new Error('unborn branch changed during entry');
      await checkPublication('root');
      await runGit(worktree, ['-c', 'core.hooksPath=/dev/null', 'update-ref', branch, root, '0'.repeat(root.length)]);
      head = await resolveHead(worktree);
      if (head !== root) throw new Error('installed empty root is no longer HEAD');
      Object.assign(effects, { worktree, emptyRoot: head });
    }
    signal?.throwIfAborted();
    result = { status: 'ready', identity, head, effects };
  } catch (error) {
    result = failed(error);
  } finally {
    phase = 'claim';
    for (const held of [claim, scope]) {
      try {
        await held?.release();
      } catch (error) {
        if (result.status === 'failed') {
          result.cause.reason += ` (claim release failed: ${error.message})`;
        } else {
          result = failed(error);
        }
      }
    }
  }
  if (result.status === 'ready' && signal?.aborted) return failed(signal.reason);
  return result;
}

export async function resolveCanonicalGitWorktree(cwd) {
  const resolved = await resolveGovernedWorktree(cwd);
  if (!resolved.repository) {
    throw new Error(`${JSON.stringify(cwd)} is not inside a Git worktree`);
  }
  return resolved.identity;
}

async function sampleWorktree(worktree, env) {
  // A directory that is not a repository yet names no branch: its scratch
  // repository's HEAD is not the worktree's.
  const [headResult, branchResult, visibilityResult, statusResult] = await Promise.allSettled([
    resolveHead(worktree, env),
    env === undefined ? resolveBranch(worktree, env) : Promise.resolve(undefined),
    rawIndexVisibility(worktree, env),
    rawRepositoryStatus(worktree, env),
  ]);
  if (headResult.status === 'rejected') throw headResult.reason;
  if (branchResult.status === 'rejected') throw branchResult.reason;
  if (visibilityResult.status === 'rejected') throw visibilityResult.reason;
  const head = headResult.value;
  const branch = branchResult.value;
  const indexVisibility = visibilityResult.value;
  assertIndexVisibility(indexVisibility);
  if (statusResult.status === 'rejected') throw statusResult.reason;
  const status = statusResult.value;
  const projection = await projectionFromStatus(worktree, status);
  return { head, branch, indexVisibility, status, projection };
}

async function observeWorktreeSamples(identity, env, options) {
  const before = await sampleWorktree(identity.worktree, env);
  await options.afterFirstSample?.();
  const after = await sampleWorktree(identity.worktree, env);
  const beforeText = projectionText(before.projection);
  if (
    before.head !== after.head ||
    before.branch !== after.branch ||
    !before.indexVisibility.equals(after.indexVisibility) ||
    !before.status.equals(after.status) ||
    beforeText !== projectionText(after.projection)
  ) {
    throw new RepositoryObservationAmbiguousError();
  }
  return deepFreeze({
    worktree: identity.worktree,
    gitDir: identity.gitDir,
    head: before.head,
    ...(before.branch === undefined ? {} : { branch: before.branch }),
    projection: before.projection,
    projectionDigest: `sha256:${sha256(beforeText)}`,
  });
}

// A directory that is not a repository yet is observed exactly as `git init`
// would then see it — the null HEAD over every non-ignored path as untracked
// content — by pointing Git's own status at it from an empty scratch
// repository, so initializing the directory in place changes nothing.
async function observeGovernedWorktree(resolved, options = {}) {
  if (resolved.repository) {
    return observeWorktreeSamples(resolved.identity, undefined, options);
  }
  const scratch = await mkdtemp(join(tmpdir(), 'playbook-effect-observe-'));
  try {
    await runGit(scratch, ['init', '--quiet', '--bare'], {
      env: { GIT_DIR: scratch },
    });
    return await observeWorktreeSamples(
      resolved.identity,
      { GIT_DIR: scratch, GIT_WORK_TREE: resolved.identity.worktree },
      options,
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

// Every observation of a known identity re-binds it first, so a `.git` that
// appeared in or vanished from the worktree since is observed, and a root
// that moved elsewhere fails closed.
async function observeResolvedWorktree(identity, options = {}) {
  const resolved = await resolveGovernedWorktree(identity.worktree);
  if (!isDeepStrictEqual(resolved.identity, identity)) {
    throw new RepositoryObservationAmbiguousError(
      'repository canonical worktree identity changed since it was bound',
    );
  }
  return observeGovernedWorktree(resolved, options);
}

export async function observeGitRepository(cwd, options = {}) {
  return observeGovernedWorktree(await resolveGovernedWorktree(cwd), options);
}

function assertObservation(value, label) {
  if (!isPlainObject(value)) {
    throw new TypeError(`${label} must be a repository observation`);
  }
  if (typeof value.worktree !== 'string' || typeof value.gitDir !== 'string') {
    throw new TypeError(`${label} must carry canonical worktree identity`);
  }
  assertOid(value.head, `${label}.head`);
  if (!isPlainObject(value.projection)) {
    throw new TypeError(`${label}.projection must be path-keyed`);
  }
  if (
    typeof value.projectionDigest !== 'string' ||
    value.projectionDigest !== `sha256:${sha256(projectionText(value.projection))}`
  ) {
    throw new TypeError(`${label}.projectionDigest does not match its projection`);
  }
}

async function isAncestor(worktree, baselineHead, afterHead) {
  try {
    await runGit(worktree, [
      'merge-base',
      '--is-ancestor',
      baselineHead,
      afterHead,
    ]);
    return true;
  } catch (error) {
    if (typeof error === 'object' && error !== null && error.code === 1) {
      return false;
    }
    throw error;
  }
}

// DR-088 §1: the commits reachable from the after HEAD and not from the
// baseline HEAD — every reachable commit for the null HEAD — oldest first, so
// the last is the after HEAD itself.
async function newCommits(worktree, baselineHead, afterHead) {
  const raw = await runGitText(worktree, [
    'rev-list',
    '--topo-order',
    '--reverse',
    baselineHead === NULL_GIT_OID ? afterHead : `${baselineHead}..${afterHead}`,
  ]);
  const commits = raw.length === 0 ? [] : raw.split('\n');
  if (
    commits.some((oid) => !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(oid)) ||
    new Set(commits).size !== commits.length ||
    (commits.length > 0 && commits.at(-1) !== afterHead)
  ) {
    throw new RepositoryObservationAmbiguousError(
      'Git returned an invalid list of new commits',
    );
  }
  return commits;
}

function receipt(
  classification,
  baseline,
  after,
  commitOid,
  preExisting,
  commits,
) {
  return deepFreeze({
    classification,
    baseline,
    ...(after === undefined ? {} : { after }),
    ...(commitOid === undefined ? {} : { commitOid }),
    ...(commits === undefined ? {} : { commits }),
    ...(preExisting === undefined ? {} : { preExisting }),
  });
}

export async function classifyRepositoryReceipt(
  baseline,
  after,
  options = {},
) {
  assertObservation(baseline, 'baseline');
  assertObservation(after, 'after');
  if (baseline.worktree !== after.worktree || baseline.gitDir !== after.gitDir) {
    throw new TypeError('repository observations name different worktrees');
  }
  const allowed = assertAllowedDispositions(options.allowedDispositions);
  const sameProjection =
    baseline.projectionDigest === after.projectionDigest &&
    projectionText(baseline.projection) === projectionText(after.projection);
  const sameHead = baseline.head === after.head;
  if (sameHead && sameProjection) {
    return receipt('unchanged', baseline, after);
  }
  if (options.cohort === true) {
    return receipt('observation-ambiguous', baseline, after);
  }
  if (allowed.every((value) => value === 'unchanged')) {
    return receipt('concurrent-or-foreign-change', baseline, after);
  }
  // DR-062 §2: a same-HEAD delta admits altered pre-existing entries beside
  // new ones; only an entry whose change is nowhere keeps it ambiguous.
  if (sameHead) {
    const fates = await baselineEntryFates(baseline, after);
    const lost = fates.some(([, fate]) => fate === 'lost');
    return receipt(
      !lost && allowed.includes('one-descendant-commit')
        ? 'worktree-only-change'
        : 'observation-ambiguous',
      baseline,
      after,
      undefined,
      preExistingFromFates(fates),
    );
  }
  // A HEAD that stopped naming a commit lost its history; every commit
  // descends from the null HEAD, so a first root commit is one descendant.
  if (
    after.head === NULL_GIT_OID ||
    (baseline.head !== NULL_GIT_OID &&
      !(await isAncestor(after.worktree, baseline.head, after.head)))
  ) {
    return receipt('rewritten-or-non-descendant', baseline, after);
  }
  // DR-088 §1: HEAD advanced by one or more new commits; a receipt of more
  // than one lists every one, oldest first.
  const commits = await newCommits(after.worktree, baseline.head, after.head);
  if (commits.length === 0) {
    return receipt('rewritten-or-non-descendant', baseline, after);
  }
  // DR-062 §2: the advance proves itself when every baseline entry is
  // preserved, absorbed, or altered and carried by it, and the after
  // projection holds nothing else.
  const fates = await baselineEntryFates(baseline, after);
  const unattributable =
    fates.some(
      ([, fate]) => fate === 'lost' || fate === 'altered-uncommitted',
    ) ||
    Object.keys(after.projection).some(
      (path) => !hasPath(baseline.projection, path),
    );
  return receipt(
    unattributable ? 'observation-ambiguous' : 'one-descendant-commit',
    baseline,
    after,
    unattributable ? undefined : after.head,
    preExistingFromFates(fates),
    unattributable || commits.length === 1 ? undefined : commits,
  );
}

export async function captureRepositoryReceipt(baseline, options = {}) {
  assertObservation(baseline, 'baseline');
  try {
    const after = await observeResolvedWorktree(
      Object.freeze({
        worktree: baseline.worktree,
        gitDir: baseline.gitDir,
      }),
      options.observation,
    );
    return classifyRepositoryReceipt(baseline, after, options);
  } catch (error) {
    if (error instanceof RepositoryObservationAmbiguousError) {
      return receipt('observation-ambiguous', baseline);
    }
    throw error;
  }
}

function ownerPath(activePath) {
  return join(activePath, CLAIM_OWNER_FILE);
}

function assertOwnerShape(value, scoped) {
  if (!isPlainObject(value)) {
    throw new Error('repository claim owner must be an object');
  }
  const keys = Object.keys(value).sort();
  const members = scoped ? 'hostname,ownerToken,pid,schema,worktree' : 'hostname,ownerToken,pid,schema';
  if (keys.join(',') !== members || (scoped && (typeof value.worktree !== 'string' || !isAbsolute(value.worktree)))) {
    throw new Error('repository claim owner has malformed members');
  }
  if (value.schema !== CLAIM_SCHEMA) {
    throw new Error('repository claim owner schema is not supported');
  }
  if (typeof value.ownerToken !== 'string' || !UUID_PATTERN.test(value.ownerToken)) {
    throw new Error('repository claim owner token is malformed');
  }
  if (!Number.isSafeInteger(value.pid) || value.pid <= 0) {
    throw new Error('repository claim owner PID is malformed');
  }
  if (typeof value.hostname !== 'string' || value.hostname.length === 0) {
    throw new Error('repository claim owner hostname is malformed');
  }
  return Object.freeze({ ...value });
}

async function assertPrivateDirectory(path, label) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() ||
      (process.getuid && info.uid !== process.getuid())) {
    throw new Error(`${label} is not a private directory`);
  }
  if (!privatePermissions(info, 0o700, path)) {
    throw new Error(`${label} permissions must be 0700`);
  }
  return info;
}

async function ensureClaimRoot(path, label = 'repository claim root') {
  let created = false;
  try {
    await mkdirPrivate(path, { mkdir, lstat });
    created = true;
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
  }
  if (created) {
    await chmod(path, 0o700);
    await syncDirectory(resolve(path, '..'));
  }
  await assertPrivateDirectory(path, label);
}

// Publish the whole nonempty container. A late initializer can neither
// replace an occupied directory nor add a second free generation to it.
async function initializeAdmission(root, directory) {
  const stage = join(root, `.admission-${randomUUID()}`);
  await mkdirPrivate(stage, { mkdir, lstat });
  try {
    await ensureClaimRoot(join(stage, 'free-0'));
    // Windows cannot rename over even an empty directory. rmdir can only
    // succeed while the destination is still empty.
    if (process.platform === 'win32') {
      try { await rmdir(directory); }
      catch (error) {
        if (CLAIM_COLLISION_CODES.has(errorCode(error))) return;
        if (errorCode(error) !== 'ENOENT') throw error;
      }
    }
    try {
      await rename(stage, directory);
    } catch (error) {
      if (CLAIM_COLLISION_CODES.has(errorCode(error))) return;
      if (process.platform === 'win32' && errorCode(error) === 'EPERM' &&
          (await readdir(directory)).length) return;
      throw error;
    }
    await syncDirectory(root);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function readAdmission(directory) {
  let entries;
  try {
    await assertPrivateDirectory(directory, `repository admission ${directory}`);
    entries = await readdir(directory);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
  if (!entries.length) return null;
  if (entries.length !== 1) throw new Error(`conflicting repository admission at ${directory}`);
  const name = entries[0];
  const path = join(directory, name);
  try {
    await assertPrivateDirectory(path, `repository admission ${path}`);
  } catch (error) {
    // The generation moved between listing it and checking its permissions.
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
  const free = /^free-(0|[1-9]\d*)$/.exec(name);
  if (free) return { path, generation: free[1] };
  const held = /^held-(0|[1-9]\d*)-([1-9]\d*)-(.+)$/.exec(name);
  if (!held || Number(held[2]) > 0x7fffffff || !UUID_PATTERN.test(held[3])) {
    throw new Error(`malformed repository admission at ${path}`);
  }
  return { path, generation: held[1], pid: Number(held[2]) };
}

// The source name is the ownership check at the instant of the rename.
// Even a reinitialized generation cannot reuse a successor's fresh token.
async function moveAdmission(from, to) {
  try {
    await renameWithRetry(from, to, { rename });
    return true;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false;
    throw error;
  }
}

async function acquireEntryAdmission(root, options = {}) {
  const { signal, probeProcess = defaultProbeProcess, pollIntervalMs = 10 } = options;
  assertSignal(signal);
  signal?.throwIfAborted();
  await ensureClaimRoot(root, `repository entry namespace ${root}`);
  const directory = join(root, 'admission');
  while (true) {
    signal?.throwIfAborted();
    const state = await readAdmission(directory);
    if (state === undefined) continue;
    if (state === null) {
      await options._testBeforeInitialize?.();
      signal?.throwIfAborted();
      await initializeAdmission(root, directory);
      continue;
    }
    const next = join(directory, `free-${BigInt(state.generation) + 1n}`);
    if (state.pid !== undefined) {
      let result;
      try {
        result = await probeProcess(state.pid);
      } catch (error) {
        throw new Error(`cannot probe repository admission at ${state.path}: ${error.message}`, { cause: error });
      }
      if (result === 'live') {
        await waitForRetry(pollIntervalMs, signal);
        continue;
      }
      if (result !== 'dead') throw new Error(`cannot prove owner dead at ${state.path}`);
      await options._testBeforeReclaim?.();
      signal?.throwIfAborted();
      if (await moveAdmission(state.path, next)) await syncDirectory(directory);
      continue;
    }
    const held = join(directory, `held-${state.generation}-${process.pid}-${randomUUID()}`);
    signal?.throwIfAborted();
    if (!(await moveAdmission(state.path, held))) continue;
    const release = async () => {
      if ((await readAdmission(directory))?.path !== held || !(await moveAdmission(held, next))) {
        throw new Error(`repository admission changed at ${held}`);
      }
      await syncDirectory(directory);
    };
    try {
      await options._testAfterClaimPublished?.({ activePath: held });
      await syncDirectory(directory);
      signal?.throwIfAborted();
      return { held, release };
    } catch (error) {
      await release();
      throw error;
    }
  }
}

async function readClaimOwner(activePath, scoped = false) {
  await assertPrivateDirectory(activePath, 'repository active claim');
  const names = await readdir(activePath);
  if (names.length !== 1 || names[0] !== CLAIM_OWNER_FILE) {
    throw new Error('repository active claim has malformed contents');
  }
  const filePath = ownerPath(activePath);
  const pathInfo = await lstat(filePath);
  if (
    !pathInfo.isFile() ||
    pathInfo.isSymbolicLink() ||
    !privatePermissions(pathInfo, 0o600, filePath)
  ) {
    throw new Error('repository claim owner is not a private regular file');
  }
  let handle;
  let source;
  try {
    handle = await open(
      filePath,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    const info = await handle.stat();
    if (
      !info.isFile() ||
      !privatePermissions(info, 0o600, filePath) ||
      info.dev !== pathInfo.dev ||
      info.ino !== pathInfo.ino
    ) {
      throw new Error('repository claim owner changed during validation');
    }
    source = await handle.readFile('utf8');
  } finally {
    await handle?.close();
  }
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    throw new Error('repository claim owner is malformed JSON', { cause: error });
  }
  return assertOwnerShape(parsed, scoped);
}

async function createClaimStage(root, owner) {
  const stagePath = join(root, `.stage-${owner.ownerToken}`);
  await mkdirPrivate(stagePath, { mkdir, lstat });
  await chmod(stagePath, 0o700);
  let handle;
  try {
    handle = await open(ownerPath(stagePath), 'wx', 0o600);
    await handle.chmod(0o600);
    await handle.writeFile(`${JSON.stringify(owner)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await syncDirectory(stagePath);
    return stagePath;
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(stagePath, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

function defaultProbeProcess(pid) {
  try {
    process.kill(pid, 0);
    return 'live';
  } catch (error) {
    if (errorCode(error) === 'ESRCH') return 'dead';
    if (errorCode(error) === 'EPERM') return 'unknown';
    throw error;
  }
}

function waitForRetry(milliseconds, signal) {
  assertSignal(signal);
  if (signal?.aborted) return Promise.reject(signal.reason);
  let timeout;
  let onAbort;
  return new Promise((resolvePromise, rejectPromise) => {
    const settle = () => {
      signal?.removeEventListener('abort', onAbort);
      resolvePromise();
    };
    timeout = setTimeout(settle, milliseconds);
    onAbort = () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
      rejectPromise(signal.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal !== undefined) {
      void Promise.resolve().then(() => {
        if (signal.aborted) onAbort();
      });
    }
  });
}

async function retireClaim(root, activePath, owner) {
  const retiredPath = join(root, `retired-${owner.ownerToken}`);
  try {
    await rename(activePath, retiredPath);
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || CLAIM_COLLISION_CODES.has(errorCode(error))) return false;
    throw error;
  }
  const retired = await readClaimOwner(retiredPath, owner.worktree !== undefined);
  if (retired.ownerToken !== owner.ownerToken) {
    throw new Error('repository retired claim owner token changed');
  }
  await syncDirectory(root);
  return true;
}

async function assertOwnerTokenAvailable(root, ownerToken) {
  try {
    await lstat(join(root, `retired-${ownerToken}`));
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  throw new Error('repository claim owner token was already retired');
}

function sameOrderedSet(left, right) {
  return (
    left.length === right.length && left.every((value, index) => value === right[index])
  );
}

function validateCohort(options) {
  if (typeof options.invocationId !== 'string' || options.invocationId.length === 0) {
    throw new TypeError('cohort invocationId must be a nonempty string');
  }
  const roleIds = options.roleIds;
  if (
    !Array.isArray(roleIds) ||
    roleIds.length < 2 ||
    roleIds.some((role) => typeof role !== 'string' || role.length === 0) ||
    new Set(roleIds).size !== roleIds.length
  ) {
    throw new TypeError('cohort roleIds must be distinct nonempty strings');
  }
  if (
    !Array.isArray(options.concurrentRoleSets) ||
    !options.concurrentRoleSets.some(
      (candidate) => Array.isArray(candidate) && sameOrderedSet(candidate, roleIds),
    )
  ) {
    throw new TypeError('cohort roleIds are not one declared concurrent role set');
  }
  if (!isPlainObject(options.dispositionsByRole)) {
    throw new TypeError('cohort dispositionsByRole must be an object');
  }
  if (!isPlainObject(options.operations)) {
    throw new TypeError('cohort operations must be an object');
  }
  const dispositionKeys = Object.keys(options.dispositionsByRole).sort();
  const operationKeys = Object.keys(options.operations).sort();
  const expected = [...roleIds].sort();
  if (
    !sameOrderedSet(dispositionKeys, expected) ||
    !sameOrderedSet(operationKeys, expected)
  ) {
    throw new TypeError('cohort members must exactly match roles, dispositions, and operations');
  }
  for (const role of roleIds) {
    const dispositions = assertAllowedDispositions(options.dispositionsByRole[role]);
    if (!dispositions.every((value) => value === 'unchanged')) {
      throw new TypeError('cohort roles must declare exclusively unchanged outcomes');
    }
    if (typeof options.operations[role] !== 'function') {
      throw new TypeError(`cohort operation ${role} must be a function`);
    }
  }
  return Object.freeze([...roleIds]);
}

export function createRepositoryEffectCoordinator(options = {}) {
  // DR-087: the claim owner's `hostname` carries this machine's identity,
  // read at the first claim and kept once read, while a refusal is read
  // again at the next (playbook-cli-97); an explicit value stands in for
  // it (tests). An untagged owner is a legacy host name compared with the
  // current one — or with an explicit untagged value, which then names
  // this machine both ways.
  const explicitHostname = options.hostname;
  const legacyHostname =
    options.legacyHostname ??
    (typeof explicitHostname === 'string' && !isMachineIdentity(explicitHostname)
      ? explicitHostname
      : systemHostname());
  const currentIdentity = lazyMachineIdentity(() =>
    explicitHostname !== undefined
      ? explicitHostname
      : resolveMachineIdentity({
          ...(options.env !== undefined ? { env: options.env } : {}),
          ...(options.homeDir !== undefined ? { homeDir: options.homeDir } : {}),
        }));
  const currentPid = options.pid ?? process.pid;
  const pollIntervalMs = options.pollIntervalMs ?? 10;
  const probeProcess = options.probeProcess ?? defaultProbeProcess;
  const createOwnerToken = options.createOwnerToken ?? randomUUID;
  const afterClaimPublished = options._testAfterClaimPublished;
  if (
    explicitHostname !== undefined &&
    (typeof explicitHostname !== 'string' || explicitHostname.length === 0)
  ) {
    throw new TypeError('repository coordinator hostname must be nonempty');
  }
  if (!Number.isSafeInteger(currentPid) || currentPid <= 0) {
    throw new TypeError('repository coordinator PID must be positive');
  }
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 0) {
    throw new TypeError('repository coordinator poll interval must be nonnegative');
  }
  if (typeof probeProcess !== 'function') {
    throw new TypeError('repository coordinator process probe must be a function');
  }
  if (typeof createOwnerToken !== 'function') {
    throw new TypeError('repository coordinator owner-token generator must be a function');
  }
  if (
    afterClaimPublished !== undefined &&
    typeof afterClaimPublished !== 'function'
  ) {
    throw new TypeError('repository coordinator publication hook must be a function');
  }

  const issueClaim = (identity, ownerToken, { assertActive, retire, local }) => {
    let released = false;
    let operationInProgress = false;
    let claim;
    const assertOwnerUnserialized = async () => {
      if (released) throw new Error('repository claim was already released');
      await assertActive(claim);
    };
    const runClaimOperation = async (operation) => {
      if (released) throw new Error('repository claim was already released');
      if (operationInProgress) {
        throw new Error('repository claim operation is already in progress');
      }
      operationInProgress = true;
      try {
        return await operation();
      } finally {
        operationInProgress = false;
      }
    };
    const assertOwner = () => runClaimOperation(assertOwnerUnserialized);
    const observe = (observationOptions = {}) =>
      runClaimOperation(async () => {
        await assertOwnerUnserialized();
        const observation = await observeResolvedWorktree(
          identity,
          observationOptions,
        );
        await assertOwnerUnserialized();
        return observation;
      });
    const capture = (baseline, receiptOptions = {}) =>
      runClaimOperation(async () => {
        await assertOwnerUnserialized();
        assertObservation(baseline, 'baseline');
        if (
          baseline.worktree !== identity.worktree ||
          baseline.gitDir !== identity.gitDir
        ) {
          throw new TypeError(
            'repository receipt baseline does not match the active claim',
          );
        }
        const result = await captureRepositoryReceipt(baseline, receiptOptions);
        await assertOwnerUnserialized();
        return result;
      });
    const release = () =>
      runClaimOperation(async () => {
        await assertOwnerUnserialized();
        await retire();
        released = true;
        forgetProcessClaim(claim);
      });
    claim = Object.freeze({
      identity,
      ownerToken,
      assertOwner,
      observe,
      capture,
      release,
    });
    registerProcessClaim(claim, local);
    return claim;
  };

  const newOwner = async (machineLocal = false) => {
    const ownerToken = createOwnerToken();
    if (typeof ownerToken !== 'string' || !UUID_PATTERN.test(ownerToken)) {
      throw new TypeError('repository coordinator owner-token generator returned an invalid token');
    }
    return Object.freeze({
      schema: CLAIM_SCHEMA,
      ownerToken,
      pid: currentPid,
      hostname: machineLocal ? 'machine-local' : await currentIdentity(),
    });
  };

  const ownerIsLive = async (activeOwner, owner) => {
    const machine = classifyOwnerMachine(activeOwner.hostname, owner.hostname, legacyHostname);
    if (machine === 'foreign') {
      throw new Error(
        `repository claim is owned by ${describeOwnerMachine(activeOwner.hostname)}`,
      );
    }
    if (machine !== 'local') {
      throw new Error(
        `repository claim owner machine ${JSON.stringify(activeOwner.hostname)} cannot be verified`,
      );
    }
    return processIsLive(activeOwner);
  };

  const processIsLive = async (activeOwner) => {
    const state = await probeProcess(activeOwner.pid);
    if (state === 'unknown') {
      throw new Error('repository claim owner process cannot be ruled dead');
    }
    if (state !== 'live' && state !== 'dead') {
      throw new Error('repository process probe returned an invalid state');
    }
    return state === 'live';
  };

  const acquireDisk = async (root, owner, signal, identity) => {
    await ensureClaimRoot(root);
    const activePath = join(root, 'active');
    while (true) {
      if (signal?.aborted) throw signal.reason;
      let activeOwner;
      try {
        activeOwner = await readClaimOwner(activePath);
      } catch (error) {
        if (errorCode(error) !== 'ENOENT') throw error;
      }
      if (activeOwner !== undefined) {
        if (activeOwner.ownerToken === owner.ownerToken) {
          throw new Error('repository claim owner token was reused');
        }
        if (await ownerIsLive(activeOwner, owner)) {
          await waitForRetry(pollIntervalMs, signal);
          continue;
        }
        if (!(await retireClaim(root, activePath, activeOwner))) continue;
        continue;
      }

      await assertOwnerTokenAvailable(root, owner.ownerToken);
      const stagePath = await createClaimStage(root, owner);
      let published = false;
      try {
        try {
          await rename(stagePath, activePath);
          published = true;
        } catch (error) {
          if (CLAIM_COLLISION_CODES.has(errorCode(error))) {
            await rm(stagePath, { recursive: true, force: true });
            continue;
          }
          throw error;
        }
        await afterClaimPublished?.({ activePath, identity, owner });
        await syncDirectory(root);
        const publishedOwner = await readClaimOwner(activePath);
        if (publishedOwner.ownerToken !== owner.ownerToken) {
          throw new Error('repository claim owner token changed during publication');
        }
      } catch (error) {
        let cleanupError;
        try {
          if (published) {
            const activeOwner = await readClaimOwner(activePath);
            if (activeOwner.ownerToken !== owner.ownerToken) {
              throw new Error(
                'repository claim owner changed before failed publication cleanup',
              );
            }
            if (!(await retireClaim(root, activePath, owner))) {
              throw new Error(
                'repository claim could not retire after publication failure',
              );
            }
          } else {
            await rm(stagePath, { recursive: true, force: true });
          }
        } catch (cleanupCause) {
          cleanupError = cleanupCause;
        }
        if (cleanupError !== undefined) {
          throw new AggregateError(
            [error, cleanupError],
            'repository claim publication failed and ownership could not be retired',
          );
        }
        throw error;
      }
      break;
    }

    return {
      assertActive: async () => {
        const activeOwner = await readClaimOwner(activePath);
        if (activeOwner.ownerToken !== owner.ownerToken) {
          throw new Error('repository claim is owned by a different token');
        }
      },
      retire: async () => {
        if (!(await retireClaim(root, activePath, owner))) {
          throw new Error('repository claim retirement target is occupied');
        }
      },
    };
  };

  const acquireResolved = async ({ identity, repository }, signal) => {
    const owner = await newOwner();
    // A directory that is not a repository yet has no `.git` to publish a
    // claim in, so its claim is process-local: every same-process acquisition
    // of that identity waits for it, including the repository claim that
    // follows a `git init` inside it. Repository claims exclude one another
    // through the published owner below, as they always have.
    const key = processClaimKey(identity);
    while (true) {
      if (signal?.aborted) throw signal.reason;
      const entry = processClaims.get(key);
      if (entry === undefined || (repository && !entry.local)) break;
      await waitForRetry(pollIntervalMs, signal);
    }
    if (!repository) {
      return issueClaim(identity, owner.ownerToken, {
        local: true,
        assertActive: (claim) => {
          if (processClaims.get(key)?.claim !== claim) {
            throw new Error('repository claim is owned by a different token');
          }
        },
        retire: async () => {},
      });
    }

    const disk = await acquireDisk(join(identity.gitDir, CLAIM_ROOT_NAME), owner, signal, identity);
    return issueClaim(identity, owner.ownerToken, { ...disk, local: false });
  };

  const acquireEntryScope = async (worktree, signal) => {
    const owner = { ...(await newOwner(true)), worktree };
    const root = await entryClaimDirectory(worktree);
    const branches = entryScopeBranches(root, worktree);
    const branch = branches.at(-1);
    const path = join(branch, owner.ownerToken);
    const detached = join(root, 'detached');
    const dispose = async (item) => {
      try {
        if (options._testRemoveDetached) await options._testRemoveDetached(item);
        else await rm(item, { recursive: true, force: true });
      } catch { /* The next admission retries this detached token. */ }
    };

    // A crash can leave a detached record and its now empty branches.
    // Nothing in this directory confers ownership or gates a new claim.
    const retryCleanup = async () => {
      let tokens;
      try {
        await assertPrivateDirectory(detached, 'detached repository scopes');
        tokens = await readdir(detached);
      } catch { return; }
      for (const token of tokens) {
        if (!UUID_PATTERN.test(token)) continue;
        const item = join(detached, token);
        try {
          const previous = await readClaimOwner(item, true);
          const spent = entryScopeBranches(root, previous.worktree);
          for (const part of spent) await assertPrivateDirectory(part, 'repository scope branch');
          await pruneScopeBranches(spent);
        } catch { /* Already pruned or partly deleted. */ }
        await dispose(item);
      }
    };

    const detach = async (activePath, active) => {
      await ensureClaimRoot(detached, `detached repository scopes ${detached}`);
      const item = join(detached, active.ownerToken);
      await readEntryScope(root, activePath, active);
      await options._testBeforeScopeDetach?.(activePath);
      await renameWithRetry(activePath, item, { rename });
      await options._testAfterScopeDetach?.(item);
      return item;
    };

    const retire = async (activePath, active) => {
      const item = await detach(activePath, active);
      await pruneScopeBranches(entryScopeBranches(root, active.worktree));
      await dispose(item);
    };

    const admit = (signal) => acquireEntryAdmission(root, { signal, probeProcess, pollIntervalMs });
    const recoverRelease = async (admission, published) => {
      // A release can fail before the rename or after it (sync). Never
      // wait on our own admission or roll back under a successor's lock.
      let lock;
      try {
        const current = await readAdmission(dirname(admission.held));
        if (current?.path === admission.held) lock = admission;
        else if (published) lock = await admit();
      } catch {
        // Broken admission permits only withdrawing our unused token.
        // Leave shared branches and disposal to a later admission.
        if (published) await detach(path, owner);
        return;
      }
      try {
        if (published) await retire(path, owner);
      } finally {
        await lock?.release();
      }
    };

    const underAdmission = async (action, waitSignal) => {
      const admission = await admit(waitSignal);
      let published = false;
      try {
        await retryCleanup();
        published = (await action()) === true;
        return published;
      } finally {
        try {
          await admission.release();
        } catch (error) {
          await recoverRelease(admission, published);
          throw error;
        }
      }
    };

    const publish = async () => {
      signal?.throwIfAborted();
      const overlaps = await overlappingScopes(root, branch);
      for (const { path: activePath, owner: active } of overlaps) {
        if (active.ownerToken === owner.ownerToken) {
          throw new Error(`repository entry token reused at ${activePath}`);
        }
        try {
          if (await processIsLive(active)) return false;
        } catch (error) {
          throw new Error(`repository entry scope ${activePath}: ${error.message}`, { cause: error });
        }
        signal?.throwIfAborted();
        await retire(activePath, active);
      }

      signal?.throwIfAborted();
      const stage = await createClaimStage(root, owner);
      let published = false;
      try {
        for (const part of branches.slice(1)) await ensureClaimRoot(part, `repository entry branch ${part}`);
        signal?.throwIfAborted();
        await renameWithRetry(stage, path, { rename });
        published = true;
        await options._testAfterScopePublished?.(path);
        await syncDirectory(branch);
        await readEntryScope(root, path, owner);
        signal?.throwIfAborted();
        return true;
      } catch (error) {
        if (published) await retire(path, owner);
        else {
          await rm(stage, { recursive: true, force: true });
          await pruneScopeBranches(branches);
        }
        throw error;
      }
    };

    // Release admission before waiting. Recheck coverage on every retry,
    // including if a live blocker loses its record while we wait.
    while (!(await underAdmission(publish, signal))) await waitForRetry(pollIntervalMs, signal);
    return {
      worktree,
      assertOwner: async () => { await readEntryScope(root, path, owner); },
      release: () => underAdmission(() => retire(path, owner)),
    };
  };

  const acquire = async (cwd, claimOptions = {}) => {
    assertSignal(claimOptions.signal);
    return acquireResolved(await resolveGovernedWorktree(cwd), claimOptions.signal);
  };

  const runExclusive = async (runOptions) => {
    if (!isPlainObject(runOptions) || typeof runOptions.operation !== 'function') {
      throw new TypeError('exclusive repository operation must be a function');
    }
    const allowedDispositions = assertAllowedDispositions(
      runOptions.allowedDispositions,
    );
    const claim = await acquire(runOptions.cwd, { signal: runOptions.signal });
    let primaryError;
    try {
      const baseline = await claim.observe(runOptions.observation);
      let operation;
      try {
        operation = Object.freeze({
          status: 'fulfilled',
          value: await runOptions.operation({
            baseline,
            identity: claim.identity,
          }),
        });
      } catch (error) {
        operation = Object.freeze({ status: 'rejected', reason: error });
      }
      const effectReceipt = await claim.capture(baseline, {
        allowedDispositions,
        observation: runOptions.afterObservation,
      });
      return Object.freeze({ baseline, operation, receipt: effectReceipt });
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      try {
        await claim.release();
      } catch (releaseError) {
        if (primaryError === undefined) throw releaseError;
        throw new AggregateError(
          [primaryError, releaseError],
          'repository operation failed and its claim could not be released',
        );
      }
    }
  };

  const runCohort = async (runOptions) => {
    if (!isPlainObject(runOptions)) {
      throw new TypeError('repository cohort options must be an object');
    }
    const roleIds = validateCohort(runOptions);
    const claim = await acquire(runOptions.cwd, { signal: runOptions.signal });
    let primaryError;
    try {
      const baseline = await claim.observe(runOptions.observation);
      const settled = await Promise.allSettled(
        roleIds.map((roleId) =>
          Promise.resolve().then(() =>
            runOptions.operations[roleId]({
              baseline,
              identity: claim.identity,
              invocationId: runOptions.invocationId,
              roleId,
            }),
          ),
        ),
      );
      const effectReceipt = await claim.capture(baseline, {
        allowedDispositions: ['unchanged'],
        cohort: true,
        observation: runOptions.afterObservation,
      });
      const operations = Object.create(null);
      const receipts = Object.create(null);
      for (const [index, roleId] of roleIds.entries()) {
        operations[roleId] = settled[index];
        receipts[roleId] = effectReceipt;
      }
      return Object.freeze({
        baseline,
        invocationId: runOptions.invocationId,
        operations: Object.freeze(operations),
        receipts: Object.freeze(receipts),
      });
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      try {
        await claim.release();
      } catch (releaseError) {
        if (primaryError === undefined) throw releaseError;
        throw new AggregateError(
          [primaryError, releaseError],
          'repository cohort failed and its claim could not be released',
        );
      }
    }
  };

  return Object.freeze({ acquire, acquireResolved, acquireEntryScope, runExclusive, runCohort });
}

function detachedSchema3CatalogEntries(catalog) {
  if (!isPlainObject(catalog)) {
    throw new TypeError('repository capability catalog must be an object');
  }
  const entries = [];
  for (const [playbookId, item] of Object.entries(catalog)) {
    if (!isPlainObject(item) || item.artifactSchema !== 3) {
      throw new TypeError(
        `repository capability catalog ${JSON.stringify(playbookId)} must declare artifact schema 3`,
      );
    }
    if (
      typeof playbookId !== 'string' ||
      playbookId.length === 0 ||
      item.id !== playbookId
    ) {
      throw new TypeError(
        'schema-3 repository capability catalog keys must equal playbook ids',
      );
    }
    if (
      !Array.isArray(item.requiredRoleIds) ||
      item.requiredRoleIds.some(
        (roleId) => typeof roleId !== 'string' || roleId.length === 0,
      ) ||
      new Set(item.requiredRoleIds).size !== item.requiredRoleIds.length
    ) {
      throw new TypeError(
        `schema-3 repository capability ${JSON.stringify(playbookId)} has invalid required roles`,
      );
    }
    const requiredRoleIds = Object.freeze([...item.requiredRoleIds]);
    const required = new Set(requiredRoleIds);
    if (
      !Array.isArray(item.concurrentRoleSets) ||
      item.concurrentRoleSets.some(
        (set) =>
          !Array.isArray(set) ||
          set.length < 2 ||
          set.some(
            (roleId) => typeof roleId !== 'string' || !required.has(roleId),
          ) ||
          new Set(set).size !== set.length,
      ) ||
      new Set(item.concurrentRoleSets.map((set) => JSON.stringify(set))).size !==
        item.concurrentRoleSets.length
    ) {
      throw new TypeError(
        `schema-3 repository capability ${JSON.stringify(playbookId)} has invalid concurrent roles`,
      );
    }
    entries.push(
      Object.freeze({
        playbookId,
        requiredRoleIds,
        concurrentRoleSets: Object.freeze(
          item.concurrentRoleSets.map((set) => Object.freeze([...set])),
        ),
      }),
    );
  }
  return Object.freeze(entries);
}

function rejectBoundRepositoryOverride(options, member, forbiddenKeys) {
  if (!isPlainObject(options)) {
    throw new TypeError(`repository capability ${member} options must be an object`);
  }
  for (const key of forbiddenKeys) {
    if (Object.prototype.hasOwnProperty.call(options, key)) {
      throw new TypeError(
        `repository capability ${member} cannot override host-owned ${key}`,
      );
    }
  }
}

function assertEffectLedgerService(value) {
  if (
    !isPlainObject(value) ||
    typeof value.snapshot !== 'function' ||
    typeof value.writeAhead !== 'function'
  ) {
    throw new TypeError(
      'schema-3 repository capability write-ahead factory must return snapshot and writeAhead operations',
    );
  }
  const initial = assertPlaybookEffectLedger(value.snapshot());
  let mirror = initial;
  return Object.freeze({
    snapshot() {
      const current = assertPlaybookEffectLedger(value.snapshot());
      if (!isDeepStrictEqual(current, mirror)) mirror = current;
      return mirror;
    },
    async writeAhead(authority, commands) {
      const next = assertPlaybookEffectLedger(
        await value.writeAhead(authority, commands),
      );
      mirror = next;
      return next;
    },
    async refresh(authoritative) {
      const next = assertPlaybookEffectLedger(
        authoritative ??
          (typeof value.refresh === 'function'
            ? await value.refresh()
            : mirror),
      );
      mirror = next;
      return next;
    },
  });
}

function effectBoundarySeed(value, authority, baseline) {
  if (!isPlainObject(value)) {
    throw new TypeError(
      'repository operation effectBoundary must be an object',
    );
  }
  for (const key of [
    'sequence',
    'attemptId',
    'attemptNumber',
    'playbookId',
    'canonicalWorktree',
    'baseline',
    'after',
    'physicalReceipt',
    'cohortId',
  ]) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      throw new TypeError(
        `repository operation effectBoundary cannot override host-owned ${key}`,
      );
    }
  }
  return {
    ...value,
    playbookId: authority.playbookId,
    canonicalWorktree: authority.canonicalWorktree,
    baseline,
  };
}

function boundaryById(ledger, boundaryId) {
  const boundary = ledger.boundaries.find(
    (candidate) => candidate.boundaryId === boundaryId,
  );
  if (boundary === undefined) {
    throw new Error(
      `effect-ledger write did not publish boundary ${JSON.stringify(boundaryId)}`,
    );
  }
  return boundary;
}

function logicalOperationById(ledger, operationId) {
  const operation = ledger.logicalOperations.find(
    (candidate) => candidate.operationId === operationId,
  );
  if (operation === undefined) {
    throw new Error(
      `effect-ledger write did not publish logical operation ${JSON.stringify(operationId)}`,
    );
  }
  return operation;
}

function withoutDeferredBinding(operation, boundaryIds = operation.boundaryIds) {
  return {
    sequence: operation.sequence,
    operationId: operation.operationId,
    playbookId: operation.playbookId,
    runtimeSessionId: operation.runtimeSessionId,
    boundaryIds,
    originalBaseline: operation.originalBaseline,
    checkpointRestorationEligible: false,
    ...(operation.logicalReceipt === undefined
      ? {}
      : { logicalReceipt: operation.logicalReceipt }),
  };
}

// A bound call keeps its checkpoint and player continuation; a pending
// question is bound with them only where the call waits on one.
function hasBoundCall(operation) {
  return (
    operation.checkpoint !== undefined &&
    Object.prototype.hasOwnProperty.call(operation, 'playerContinuation')
  );
}

// call-continuation-2: what the repository check finds at an exchange's end.
// `receiptInForce` is the receipt from the baseline the call keeps, the
// exchange's own physical receipt where it keeps none.
function repositoryCheck({
  dispositions,
  physicalReceipt,
  receiptInForce = physicalReceipt,
  cohort = false,
}) {
  if (physicalReceipt.after === undefined) return 'failed';
  if (cohort || !dispositions.includes('one-descendant-commit')) {
    return physicalReceipt.classification === 'unchanged' ? 'passed' : 'failed';
  }
  // HEAD neither equals nor descends from the commit this exchange started at.
  if (physicalReceipt.classification === 'rewritten-or-non-descendant') {
    return 'failed';
  }
  if (
    receiptInForce.after === undefined ||
    receiptInForce.classification === 'rewritten-or-non-descendant' ||
    (receiptInForce.preExisting?.lost.length ?? 0) > 0
  ) {
    return 'failed';
  }
  return 'passed';
}

// A binding without a question keeps a baseline for a call whose step may
// change the repository; a question keeps the existing deferred authority.
function assertDeferredBindingAuthority(deferred, dispositions) {
  if (Object.prototype.hasOwnProperty.call(deferred, 'pendingQuestion')) {
    if (!dispositions.includes('deferred')) {
      throw new TypeError(
        'repository completion cannot bind a deferred operation for a boundary without deferred authority',
      );
    }
    return;
  }
  if (!dispositions.includes('one-descendant-commit')) {
    throw new TypeError(
      'repository completion cannot keep a baseline for a boundary that may change nothing',
    );
  }
}

function boundCallGroup(checkpoint, deferred) {
  return {
    checkpoint,
    ...(Object.prototype.hasOwnProperty.call(deferred, 'pendingQuestion')
      ? { pendingQuestion: deferred.pendingQuestion }
      : {}),
    playerContinuation: deferred.playerContinuation,
  };
}

// The call-continuation-2 comparison: the repository and the branch HEAD
// names both equal the call's last observation.
function checkpointMatches(checkpoint, observation) {
  return (
    checkpoint.worktree === observation.worktree &&
    checkpoint.gitDir === observation.gitDir &&
    checkpoint.head === observation.head &&
    (checkpoint.branch ?? null) === (observation.branch ?? null) &&
    checkpoint.projectionDigest === observation.projectionDigest &&
    projectionText(checkpoint.projection) ===
      projectionText(observation.projection)
  );
}

// DR-115 / playbook-runtime-67: the receipt from a logical operation's
// original baseline through the exchange of `boundaryId`, every preparation's
// admitted change before that exchange's end counted as part of the baseline
// projection (call-continuation-4), so it reads as present before the
// player's work and never as the player's.
async function cumulativeLogicalReceipt(
  ledger,
  operation,
  boundaryId,
  physicalReceipt,
  dispositions,
) {
  const chain = [];
  for (const id of operation.boundaryIds) {
    chain.push(boundaryById(ledger, id));
    if (id === boundaryId) break;
  }
  const baseline = baselineWithAdmittedEntries(
    operation.originalBaseline,
    preparationAdmittedEntries(chain),
  );
  if (physicalReceipt.after === undefined) {
    return receipt('observation-ambiguous', baseline);
  }
  return classifyRepositoryReceipt(baseline, physicalReceipt.after, {
    allowedDispositions: dispositions,
  });
}

// DR-115: `check` and `callReceipt` are written with the physical receipt.
function completedBoundary(boundary, effectReceipt, recorded = {}) {
  return {
    ...boundary,
    ...(effectReceipt.after === undefined
      ? {}
      : { after: effectReceipt.after }),
    physicalReceipt: effectReceipt,
    ...(recorded.check === undefined ? {} : { check: recorded.check }),
    ...(recorded.callReceipt === undefined
      ? {}
      : { callReceipt: recorded.callReceipt }),
  };
}

function effectCompletionCallback(options, label) {
  const callback = options.completeEffectBoundary;
  if (callback !== undefined && typeof callback !== 'function') {
    throw new TypeError(`${label} completeEffectBoundary must be a function`);
  }
  return callback;
}

async function effectCompletion({
  callback,
  boundary,
  operation,
  receipt: effectReceipt,
  outcomeReceipt = effectReceipt,
  check,
  roleId,
}) {
  if (callback === undefined) {
    return { evidence: {}, commands: [] };
  }
  const value = await callback(
    Object.freeze({
      boundary,
      operation,
      receipt: effectReceipt,
      outcomeReceipt,
      ...(check === undefined ? {} : { check }),
      ...(roleId === undefined ? {} : { roleId }),
    }),
  );
  if (!isPlainObject(value)) {
    throw new TypeError(
      'repository completeEffectBoundary must return an evidence object',
    );
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const allowed = new Set([
    'finalText',
    'semanticCandidate',
    'logicalOperationId',
    'commands',
    'deferred',
    'unresolved',
  ]);
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (
      !allowed.has(key) ||
      descriptor.get !== undefined ||
      descriptor.set !== undefined ||
      !Object.prototype.hasOwnProperty.call(descriptor, 'value')
    ) {
      throw new TypeError(
        `repository completeEffectBoundary returned unsupported member ${JSON.stringify(key)}`,
      );
    }
  }
  if (
    Object.prototype.hasOwnProperty.call(value, 'finalText') &&
    typeof value.finalText !== 'string'
  ) {
    throw new TypeError(
      'repository completeEffectBoundary finalText must be a string',
    );
  }
  if (
    Object.prototype.hasOwnProperty.call(value, 'commands') &&
    (!Array.isArray(value.commands) || value.commands.length === 0)
  ) {
    throw new TypeError(
      'repository completeEffectBoundary commands must be a nonempty array',
    );
  }
  if (
    Object.prototype.hasOwnProperty.call(value, 'unresolved') &&
    value.unresolved !== true
  ) {
    throw new TypeError(
      'repository completeEffectBoundary unresolved must be true',
    );
  }
  let deferred;
  if (Object.prototype.hasOwnProperty.call(value, 'deferred')) {
    if (!isPlainObject(value.deferred)) {
      throw new TypeError(
        'repository completeEffectBoundary deferred must be an object',
      );
    }
    const deferredKeys = Object.keys(value.deferred);
    if (
      deferredKeys.some(
        (key) =>
          key !== 'operationId' &&
          key !== 'pendingQuestion' &&
          key !== 'playerContinuation',
      ) ||
      !Object.prototype.hasOwnProperty.call(value.deferred, 'playerContinuation')
    ) {
      throw new TypeError(
        'repository completeEffectBoundary deferred has unsupported or missing members',
      );
    }
    if (
      Object.prototype.hasOwnProperty.call(value.deferred, 'operationId') &&
      (typeof value.deferred.operationId !== 'string' ||
        !UUID_PATTERN.test(value.deferred.operationId))
    ) {
      throw new TypeError(
        'repository completeEffectBoundary deferred operationId must be a UUID',
      );
    }
    deferred = snapshotJsonValue(
      value.deferred,
      'repository completeEffectBoundary deferred',
    );
  }
  if (
    deferred !== undefined &&
    (value.unresolved === true ||
      Object.prototype.hasOwnProperty.call(value, 'logicalOperationId') ||
      Object.prototype.hasOwnProperty.call(value, 'commands'))
  ) {
    throw new TypeError(
      'repository completeEffectBoundary deferred cannot be combined with unresolved, logicalOperationId, or commands',
    );
  }
  const evidence = {
    ...(Object.prototype.hasOwnProperty.call(value, 'finalText')
      ? { finalText: value.finalText }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(value, 'semanticCandidate')
      ? { semanticCandidate: value.semanticCandidate }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(value, 'logicalOperationId')
      ? { logicalOperationId: value.logicalOperationId }
      : {}),
  };
  return {
    evidence,
    commands: value.commands ?? [],
    ...(deferred === undefined ? {} : { deferred }),
    ...(value.unresolved === true ? { unresolved: true } : {}),
  };
}

function rebaseEffectCompletion(boundary, effectReceipt, evidence, recorded) {
  // DR-115: `check` and `callReceipt` go only with the replacement that first
  // writes the physical receipt. A mapper that already wrote it (a spent
  // semantic correction) leaves the boundary as it completed it.
  const receiptMembers =
    boundary.physicalReceipt === undefined
      ? recorded
      : { check: boundary.check, callReceipt: boundary.callReceipt };
  const candidateChanged =
    Object.prototype.hasOwnProperty.call(boundary, 'semanticCandidate') &&
    Object.prototype.hasOwnProperty.call(evidence, 'semanticCandidate') &&
    !isDeepStrictEqual(
      snapshotJsonValue(
        boundary.semanticCandidate,
        'durable boundary semanticCandidate',
      ),
      snapshotJsonValue(
        evidence.semanticCandidate,
        'completion boundary semanticCandidate',
      ),
    );
  if (
    candidateChanged &&
    (boundary.correctionBudget.spent !== true ||
      Object.prototype.hasOwnProperty.call(
        boundary,
        'initialSemanticCandidate',
      ))
  ) {
    throw new Error(
      'repository completion conflicts with durable boundary field semanticCandidate',
    );
  }
  const next = completedBoundary(
    {
      ...boundary,
      ...evidence,
      ...(candidateChanged
        ? { initialSemanticCandidate: boundary.semanticCandidate }
        : {}),
    },
    effectReceipt,
    receiptMembers,
  );
  for (const key of [
    'after',
    'physicalReceipt',
    'finalText',
    'initialSemanticCandidate',
    'logicalOperationId',
    'check',
    'callReceipt',
  ]) {
    if (
      Object.prototype.hasOwnProperty.call(boundary, key) &&
      !isDeepStrictEqual(
        snapshotJsonValue(boundary[key], `durable boundary ${key}`),
        snapshotJsonValue(next[key], `completion boundary ${key}`),
      )
    ) {
      throw new Error(
        `repository completion conflicts with durable boundary field ${key}`,
      );
    }
  }
  return next;
}

function assertEffectCommandBatchResult(ledger, commands) {
  const boundaryResults = new Map();
  const logicalResults = new Map();
  for (const command of commands) {
    if (command.kind === 'start-boundaries') {
      for (const expected of command.boundaries) {
        boundaryResults.set(expected.boundaryId, {
          generated: ['sequence', 'attemptId', 'attemptNumber'],
          value: expected,
        });
      }
      continue;
    }
    if (command.kind === 'replace-boundaries') {
      for (const { next } of command.replacements) {
        boundaryResults.set(next.boundaryId, { generated: [], value: next });
      }
      continue;
    }
    if (command.kind === 'append-logical-operations') {
      for (const expected of command.operations) {
        logicalResults.set(expected.operationId, {
          generated: ['sequence'],
          value: expected,
        });
      }
      continue;
    }
    if (command.kind === 'replace-logical-operations') {
      for (const { next } of command.replacements) {
        logicalResults.set(next.operationId, { generated: [], value: next });
      }
      continue;
    }
    throw new Error('repository recovery completion batch has an unknown command');
  }

  const assertResults = (values, results, identityKey, label) => {
    for (const [identity, expected] of results) {
      const current = values.find((value) => value[identityKey] === identity);
      if (current === undefined) {
        throw new Error(
          `repository recovery completion batch did not publish ${label} ${JSON.stringify(identity)}`,
        );
      }
      const payload = { ...current };
      for (const key of expected.generated) delete payload[key];
      if (!isDeepStrictEqual(payload, expected.value)) {
        throw new Error(
          `repository recovery completion batch published unexpected ${label} ${JSON.stringify(identity)}`,
        );
      }
    }
  };
  assertResults(
    ledger.boundaries,
    boundaryResults,
    'boundaryId',
    'boundary',
  );
  assertResults(
    ledger.logicalOperations,
    logicalResults,
    'operationId',
    'logical operation',
  );
}

async function releaseRepositoryClaim(claim, primaryError) {
  try {
    await claim.release();
  } catch (releaseError) {
    if (primaryError === undefined) throw releaseError;
    throw new AggregateError(
      [primaryError, releaseError],
      'repository effect operation failed and its claim could not be released',
    );
  }
}

// A host binds the governed worktree identity for each durable call —
// resolved afresh from `cwd` by both the Captain host and the worktree host
// capability — and derives the schema-3 authority naming it.
function bindHostWorktree(host) {
  return host.resolveIdentity().then((identity) => ({
    identity,
    authority: host.authorityFor(identity),
  }));
}

async function acquireBoundClaim(coordinator, identity, signal) {
  const claim = await coordinator.acquire(identity.worktree, { signal });
  if (!isDeepStrictEqual(claim.identity, identity)) {
    const error = new Error(
      'repository canonical worktree identity changed before its claim was acquired',
    );
    await releaseRepositoryClaim(claim, error);
    throw error;
  }
  return claim;
}

async function runDurableExclusive({ coordinator, host, ledgerService, options }) {
  if (!isPlainObject(options) || typeof options.operation !== 'function') {
    throw new TypeError('exclusive repository operation must be a function');
  }
  const completeEffectBoundary = effectCompletionCallback(
    options,
    'exclusive repository operation',
  );
  rejectBoundRepositoryOverride(options, 'runExclusive', ['cwd']);
  const { identity, authority } = await bindHostWorktree(host);
  const claim = await acquireBoundClaim(coordinator, identity, options.signal);
  let effectPossible = false;
  let recovery;
  try {
    const baseline = await claim.observe(options.observation);
    const seed = effectBoundarySeed(
      options.effectBoundary,
      authority,
      baseline,
    );
    const startCommands = snapshotJsonValue([
      {
        kind: 'start-boundaries',
        boundaries: [seed],
      },
    ], 'exclusive repository start commands');
    recovery = {
      sessionId: authority.sessionId,
      playbookId: authority.playbookId,
      boundaryIds: [seed.boundaryId],
      startCommands,
      operationStarted: false,
    };
    effectPossible = true;
    const started = await ledgerService.writeAhead(authority, startCommands);
    const current = boundaryById(started, seed.boundaryId);
    recovery = { ...recovery, operationStarted: true };
    let operation;
    try {
      operation = Object.freeze({
        status: 'fulfilled',
        value: await options.operation({
          baseline,
          identity: claim.identity,
        }),
      });
    } catch (error) {
      operation = Object.freeze({ status: 'rejected', reason: error });
    }
    const effectReceipt = snapshotJsonValue(
      await claim.capture(baseline, {
        allowedDispositions: current.dispositions,
        observation: options.afterObservation,
      }),
      'exclusive repository receipt',
    );
    const check = repositoryCheck({
      dispositions: current.dispositions,
      physicalReceipt: effectReceipt,
    });
    let latest = boundaryById(
      ledgerService.snapshot(),
      seed.boundaryId,
    );
    const completion = await effectCompletion({
      callback: completeEffectBoundary,
      boundary: latest,
      operation,
      receipt: effectReceipt,
      outcomeReceipt: effectReceipt,
      check,
    });
    latest = boundaryById(ledgerService.snapshot(), seed.boundaryId);
    let completedBoundaryValue = rebaseEffectCompletion(
      latest,
      effectReceipt,
      completion.evidence,
      { check },
    );
    let deferredStatus;
    let deferredCommands = [];
    if (completion.deferred !== undefined) {
      assertDeferredBindingAuthority(completion.deferred, current.dispositions);
      const operationId = completion.deferred.operationId;
      if (typeof operationId !== 'string' || !UUID_PATTERN.test(operationId)) {
        throw new TypeError(
          'initial deferred repository completion requires an operationId UUID',
        );
      }
      const eligible = check === 'passed';
      // call-continuation-3 / playbook-runtime-73: a call that keeps its
      // baseline and whose exchange failed the check at its end is held
      // there, bound with the observation the exchange started from as its
      // checkpoint, its restoration eligible.
      const held =
        !eligible &&
        !Object.prototype.hasOwnProperty.call(
          completion.deferred,
          'pendingQuestion',
        );
      completedBoundaryValue = {
        ...completedBoundaryValue,
        logicalOperationId: operationId,
      };
      deferredCommands = [
        {
          kind: 'append-logical-operations',
          operations: [
            {
              operationId,
              playbookId: authority.playbookId,
              runtimeSessionId: latest.runtimeSessionId,
              boundaryIds: [latest.boundaryId],
              originalBaseline: latest.baseline,
              ...(eligible
                ? boundCallGroup(effectReceipt.after, completion.deferred)
                : held
                  ? boundCallGroup(latest.baseline, completion.deferred)
                  : {}),
              checkpointRestorationEligible: held,
            },
          ],
        },
      ];
      deferredStatus = eligible ? 'bound' : 'unresolved';
    }
    const commands = snapshotJsonValue([
      {
        kind: 'replace-boundaries',
        replacements: [
          {
            expected: latest,
            next: completedBoundaryValue,
          },
        ],
      },
      ...deferredCommands,
      ...completion.commands,
    ], 'exclusive repository completion commands');
    recovery = { ...recovery, commands, commandsAcknowledged: false };
    const completed = await ledgerService.writeAhead(authority, commands);
    assertEffectCommandBatchResult(completed, commands);
    const completedRecord = boundaryById(completed, seed.boundaryId);
    const completedReceipt = completedRecord.physicalReceipt;
    recovery = { ...recovery, commandsAcknowledged: true };
    await releaseRepositoryClaim(claim);
    return Object.freeze({
      baseline,
      operation,
      receipt: completedReceipt,
      ...(completedRecord.check === undefined
        ? {}
        : { check: completedRecord.check }),
      effectLedger: completed,
      ...(deferredStatus === undefined ? {} : { deferredStatus }),
    });
  } catch (error) {
    if (!effectPossible) {
      await releaseRepositoryClaim(claim, error);
    } else {
      quarantineProcessClaim(claim, recovery);
    }
    throw error;
  }
}

function deferredOperationForAuthority(ledger, operationId, authority) {
  if (typeof operationId !== 'string' || !UUID_PATTERN.test(operationId)) {
    throw new TypeError('deferred repository operationId must be a UUID');
  }
  const operation = logicalOperationById(ledger, operationId);
  if (
    operation.playbookId !== authority.playbookId ||
    operation.logicalReceipt !== undefined
  ) {
    throw new Error(
      `deferred logical operation ${JSON.stringify(operationId)} is not open under the current host authority`,
    );
  }
  const firstBoundary = boundaryById(ledger, operation.boundaryIds[0]);
  if (
    firstBoundary.runtimeSessionId !== operation.runtimeSessionId ||
    !isDeepStrictEqual(
      firstBoundary.canonicalWorktree,
      authority.canonicalWorktree,
    )
  ) {
    throw new Error(
      `deferred logical operation ${JSON.stringify(operationId)} does not match the current host worktree`,
    );
  }
  return operation;
}

function replaceLogicalOperationCommand(expected, next) {
  return {
    kind: 'replace-logical-operations',
    replacements: [{ expected, next }],
  };
}

async function runDurableDeferred({ coordinator, host, ledgerService, options }) {
  if (!isPlainObject(options)) {
    throw new TypeError('deferred repository operation options must be an object');
  }
  rejectBoundRepositoryOverride(options, 'runDeferred', ['cwd']);
  const mode = options.mode;
  if (mode !== 'continue' && mode !== 'park' && mode !== 'restore') {
    throw new TypeError(
      'deferred repository operation mode must be continue, park, or restore',
    );
  }
  const operationId = options.operationId;
  const { identity, authority } = await bindHostWorktree(host);
  deferredOperationForAuthority(
    ledgerService.snapshot(),
    operationId,
    authority,
  );
  if (
    mode === 'continue' &&
    (typeof options.operation !== 'function' ||
      typeof options.completeEffectBoundary !== 'function')
  ) {
    throw new TypeError(
      'deferred repository continuation requires operation and completeEffectBoundary functions',
    );
  }
  if (
    mode !== 'continue' &&
    (Object.prototype.hasOwnProperty.call(options, 'operation') ||
      Object.prototype.hasOwnProperty.call(options, 'effectBoundary') ||
      Object.prototype.hasOwnProperty.call(options, 'completeEffectBoundary'))
  ) {
    throw new TypeError(
      `deferred repository ${mode} cannot carry continuation members`,
    );
  }

  const claim = await acquireBoundClaim(coordinator, identity, options.signal);
  let effectPossible = false;
  let recovery;
  try {
    let ledger = ledgerService.snapshot();
    let logicalOperation = deferredOperationForAuthority(
      ledger,
      operationId,
      authority,
    );

    if (mode === 'park') {
      if (!hasBoundCall(logicalOperation)) {
        await releaseRepositoryClaim(claim);
        return Object.freeze({ status: 'parked', effectLedger: ledger });
      }
      const next = withoutDeferredBinding(logicalOperation);
      const commands = snapshotJsonValue(
        [replaceLogicalOperationCommand(logicalOperation, next)],
        'deferred repository park commands',
      );
      recovery = {
        sessionId: authority.sessionId,
        playbookId: authority.playbookId,
        boundaryIds: [],
        commands,
        logicalOperationReplacement: { operationId, next },
      };
      effectPossible = true;
      ledger = await ledgerService.writeAhead(authority, commands);
      logicalOperationById(ledger, operationId);
      await releaseRepositoryClaim(claim);
      return Object.freeze({ status: 'parked', effectLedger: ledger });
    }

    if (!hasBoundCall(logicalOperation)) {
      await releaseRepositoryClaim(claim);
      return Object.freeze({ status: 'ineligible', effectLedger: ledger });
    }
    if (
      mode === 'continue' &&
      logicalOperation.checkpointRestorationEligible
    ) {
      await releaseRepositoryClaim(claim);
      return Object.freeze({ status: 'ineligible', effectLedger: ledger });
    }
    if (
      mode === 'restore' &&
      !logicalOperation.checkpointRestorationEligible
    ) {
      await releaseRepositoryClaim(claim);
      return Object.freeze({ status: 'ineligible', effectLedger: ledger });
    }

    let checkpointObservation;
    try {
      checkpointObservation = await claim.observe(options.observation);
    } catch (error) {
      if (!(error instanceof RepositoryObservationAmbiguousError)) throw error;
    }
    const checkpointExact =
      checkpointObservation !== undefined &&
      checkpointMatches(logicalOperation.checkpoint, checkpointObservation);

    if (mode === 'restore') {
      if (!checkpointExact) {
        await releaseRepositoryClaim(claim);
        return Object.freeze({
          status: 'checkpoint-mismatch',
          effectLedger: ledger,
        });
      }
      const next = {
        ...logicalOperation,
        checkpointRestorationEligible: false,
      };
      const commands = snapshotJsonValue(
        [replaceLogicalOperationCommand(logicalOperation, next)],
        'deferred repository restoration commands',
      );
      recovery = {
        sessionId: authority.sessionId,
        playbookId: authority.playbookId,
        boundaryIds: [],
        commands,
        logicalOperationReplacement: { operationId, next },
      };
      effectPossible = true;
      ledger = await ledgerService.writeAhead(authority, commands);
      logicalOperationById(ledger, operationId);
      await releaseRepositoryClaim(claim);
      return Object.freeze({ status: 'restored', effectLedger: ledger });
    }

    if (!checkpointExact) {
      const next = {
        ...logicalOperation,
        checkpointRestorationEligible: true,
      };
      const commands = snapshotJsonValue(
        [replaceLogicalOperationCommand(logicalOperation, next)],
        'deferred repository checkpoint-mismatch commands',
      );
      recovery = {
        sessionId: authority.sessionId,
        playbookId: authority.playbookId,
        boundaryIds: [],
        commands,
        logicalOperationReplacement: { operationId, next },
      };
      effectPossible = true;
      ledger = await ledgerService.writeAhead(authority, commands);
      logicalOperationById(ledger, operationId);
      await releaseRepositoryClaim(claim);
      return Object.freeze({
        status: 'checkpoint-mismatch',
        effectLedger: ledger,
      });
    }

    if (!isPlainObject(options.effectBoundary)) {
      throw new TypeError(
        'deferred repository continuation effectBoundary must be an object',
      );
    }
    if (
      Object.prototype.hasOwnProperty.call(
        options.effectBoundary,
        'logicalOperationId',
      )
    ) {
      throw new TypeError(
        'deferred repository continuation cannot override host-owned logicalOperationId',
      );
    }
    const seed = {
      ...effectBoundarySeed(
        options.effectBoundary,
        authority,
        checkpointObservation,
      ),
      logicalOperationId: operationId,
    };
    if (seed.runtimeSessionId !== logicalOperation.runtimeSessionId) {
      throw new Error(
        'deferred repository continuation runtime session does not match its logical operation',
      );
    }
    const boundPlayerContinuation = logicalOperation.playerContinuation;
    const startingOperation = withoutDeferredBinding(logicalOperation, [
      ...logicalOperation.boundaryIds,
      seed.boundaryId,
    ]);
    const startCommands = snapshotJsonValue(
      [
        { kind: 'start-boundaries', boundaries: [seed] },
        replaceLogicalOperationCommand(logicalOperation, startingOperation),
      ],
      'deferred repository continuation start commands',
    );
    recovery = {
      sessionId: authority.sessionId,
      playbookId: authority.playbookId,
      boundaryIds: [seed.boundaryId],
      startCommands,
      operationStarted: false,
    };
    effectPossible = true;
    ledger = await ledgerService.writeAhead(authority, startCommands);
    const currentBoundary = boundaryById(ledger, seed.boundaryId);
    logicalOperation = logicalOperationById(ledger, operationId);
    recovery = { ...recovery, operationStarted: true };

    let operation;
    try {
      operation = Object.freeze({
        status: 'fulfilled',
        value: await options.operation({
          baseline: checkpointObservation,
          identity: claim.identity,
          // The start transition intentionally clears the bound group. Pass
          // the detached pre-start continuation captured while the claim was
          // held, never a later player-ledger selection.
          playerContinuation: boundPlayerContinuation,
        }),
      });
    } catch (error) {
      operation = Object.freeze({ status: 'rejected', reason: error });
    }
    const effectReceipt = snapshotJsonValue(
      await claim.capture(checkpointObservation, {
        allowedDispositions: currentBoundary.dispositions,
        observation: options.afterObservation,
      }),
      'deferred repository receipt',
    );
    const beforeCompletion = ledgerService.snapshot();
    let latestBoundary = boundaryById(beforeCompletion, seed.boundaryId);
    let latestOperation = logicalOperationById(beforeCompletion, operationId);
    const logicalReceipt = await cumulativeLogicalReceipt(
      beforeCompletion,
      latestOperation,
      seed.boundaryId,
      effectReceipt,
      latestBoundary.dispositions,
    );
    const check = repositoryCheck({
      dispositions: currentBoundary.dispositions,
      physicalReceipt: effectReceipt,
      receiptInForce: logicalReceipt,
    });
    const completion = await effectCompletion({
      callback: options.completeEffectBoundary,
      boundary: latestBoundary,
      operation,
      receipt: effectReceipt,
      outcomeReceipt: logicalReceipt,
      check,
    });
    const afterCompletion = ledgerService.snapshot();
    latestBoundary = boundaryById(afterCompletion, seed.boundaryId);
    latestOperation = logicalOperationById(afterCompletion, operationId);
    const completedBoundaryValue = rebaseEffectCompletion(
      latestBoundary,
      effectReceipt,
      completion.evidence,
      { check, callReceipt: logicalReceipt },
    );
    if (
      completion.commands.length > 0 ||
      completedBoundaryValue.logicalOperationId !== operationId ||
      (completion.deferred?.operationId !== undefined &&
        completion.deferred.operationId !== operationId)
    ) {
      throw new TypeError(
        'deferred repository continuation completion cannot override its host-owned logical operation',
      );
    }
    if (completion.deferred !== undefined) {
      assertDeferredBindingAuthority(
        completion.deferred,
        currentBoundary.dispositions,
      );
    }
    const eligibleDeferred =
      completion.deferred !== undefined && check === 'passed';
    // call-continuation-3 / playbook-runtime-73: an exchange whose end failed
    // the check holds the call, its player continuation bound again with the
    // observation the exchange started from as the checkpoint, however its
    // completion reads, and its restoration eligible as for a refused answer.
    const nextOperation =
      check === 'failed'
        ? {
            ...withoutDeferredBinding(latestOperation),
            checkpoint: checkpointObservation,
            playerContinuation: boundPlayerContinuation,
            checkpointRestorationEligible: true,
          }
        : completion.deferred !== undefined && eligibleDeferred
          ? {
              ...withoutDeferredBinding(latestOperation),
              ...boundCallGroup(effectReceipt.after, completion.deferred),
              checkpointRestorationEligible: false,
            }
          : completion.deferred !== undefined || completion.unresolved === true
            ? latestOperation
            : { ...latestOperation, logicalReceipt };
    const commands = snapshotJsonValue(
      [
        {
          kind: 'replace-boundaries',
          replacements: [
            { expected: latestBoundary, next: completedBoundaryValue },
          ],
        },
        replaceLogicalOperationCommand(latestOperation, nextOperation),
      ],
      'deferred repository continuation completion commands',
    );
    recovery = { ...recovery, commands, commandsAcknowledged: false };
    ledger = await ledgerService.writeAhead(authority, commands);
    assertEffectCommandBatchResult(ledger, commands);
    const completedRecord = boundaryById(ledger, seed.boundaryId);
    const completedReceipt = completedRecord.physicalReceipt;
    const completedLogicalReceipt =
      completion.deferred !== undefined || completion.unresolved === true
        ? undefined
        : logicalOperationById(ledger, operationId).logicalReceipt;
    recovery = { ...recovery, commandsAcknowledged: true };
    await releaseRepositoryClaim(claim);
    return Object.freeze({
      status: 'continued',
      baseline: checkpointObservation,
      operation,
      receipt: completedReceipt,
      ...(completedRecord.check === undefined
        ? {}
        : { check: completedRecord.check }),
      ...(completion.deferred !== undefined || completion.unresolved === true
        ? {}
        : { logicalReceipt: completedLogicalReceipt }),
      effectLedger: ledger,
      ...(completion.deferred === undefined
        ? {}
        : {
            deferredStatus: eligibleDeferred ? 'bound' : 'unresolved',
          }),
    });
  } catch (error) {
    if (!effectPossible) {
      await releaseRepositoryClaim(claim, error);
    } else {
      quarantineProcessClaim(claim, recovery);
    }
    throw error;
  }
}

async function runDurableCohort({
  coordinator,
  host,
  concurrentRoleSets,
  ledgerService,
  options,
}) {
  rejectBoundRepositoryOverride(options, 'runCohort', [
    'cwd',
    'concurrentRoleSets',
  ]);
  const completeEffectBoundary = effectCompletionCallback(
    options,
    'repository cohort',
  );
  const roleIds = validateCohort({ ...options, concurrentRoleSets });
  if (!isPlainObject(options.effectBoundaries)) {
    throw new TypeError(
      'repository cohort effectBoundaries must be an object',
    );
  }
  const effectKeys = Object.keys(options.effectBoundaries).sort();
  if (!sameOrderedSet(effectKeys, [...roleIds].sort())) {
    throw new TypeError(
      'repository cohort effect boundaries must exactly match its roles',
    );
  }
  const { identity, authority } = await bindHostWorktree(host);
  const claim = await acquireBoundClaim(coordinator, identity, options.signal);
  let effectPossible = false;
  let recovery;
  try {
    const baseline = await claim.observe(options.observation);
    const cohortId = randomUUID();
    const seeds = roleIds.map((roleId) => ({
      ...effectBoundarySeed(
        options.effectBoundaries[roleId],
        authority,
        baseline,
      ),
      cohortId,
    }));
    const startCommands = snapshotJsonValue([
      {
        kind: 'start-boundaries',
        boundaries: seeds,
      },
    ], 'repository cohort start commands');
    recovery = {
      sessionId: authority.sessionId,
      playbookId: authority.playbookId,
      boundaryIds: seeds.map((seed) => seed.boundaryId),
      startCommands,
      operationStarted: false,
    };
    effectPossible = true;
    const started = await ledgerService.writeAhead(authority, startCommands);
    for (const seed of seeds) boundaryById(started, seed.boundaryId);
    recovery = { ...recovery, operationStarted: true };
    const settled = await Promise.allSettled(
      roleIds.map((roleId) =>
        Promise.resolve().then(() =>
          options.operations[roleId]({
            baseline,
            identity: claim.identity,
            invocationId: options.invocationId,
            roleId,
          }),
        ),
      ),
    );
    const effectReceipt = snapshotJsonValue(
      await claim.capture(baseline, {
        allowedDispositions: ['unchanged'],
        cohort: true,
        observation: options.afterObservation,
      }),
      'repository cohort receipt',
    );
    const check = repositoryCheck({
      dispositions: ['unchanged'],
      physicalReceipt: effectReceipt,
      cohort: true,
    });
    const beforeCompletion = ledgerService.snapshot();
    const callbackBoundaries = seeds.map((seed) =>
      boundaryById(beforeCompletion, seed.boundaryId),
    );
    const completionSettlements = await Promise.allSettled(
      callbackBoundaries.map((boundary, index) =>
        effectCompletion({
          callback: completeEffectBoundary,
          boundary,
          operation: settled[index],
          receipt: effectReceipt,
          outcomeReceipt: effectReceipt,
          check,
          roleId: roleIds[index],
        }),
      ),
    );
    const failedCompletion = completionSettlements.find(
      (completion) => completion.status === 'rejected',
    );
    if (failedCompletion !== undefined) throw failedCompletion.reason;
    const completions = completionSettlements.map(
      (completion) => completion.value,
    );
    const afterCompletion = ledgerService.snapshot();
    const latest = seeds.map((seed) =>
      boundaryById(afterCompletion, seed.boundaryId),
    );
    const completedBoundaries = latest.map((boundary, index) =>
      rebaseEffectCompletion(
        boundary,
        effectReceipt,
        completions[index].evidence,
        { check },
      ),
    );
    const commands = snapshotJsonValue([
      {
        kind: 'replace-boundaries',
        replacements: latest.map((boundary, index) => ({
          expected: boundary,
          next: completedBoundaries[index],
        })),
      },
      ...completions.flatMap((completion) => completion.commands),
    ], 'repository cohort completion commands');
    recovery = { ...recovery, commands, commandsAcknowledged: false };
    const completed = await ledgerService.writeAhead(authority, commands);
    assertEffectCommandBatchResult(completed, commands);
    recovery = { ...recovery, commandsAcknowledged: true };
    await releaseRepositoryClaim(claim);
    const operations = Object.create(null);
    const receipts = Object.create(null);
    for (const [index, roleId] of roleIds.entries()) {
      operations[roleId] = settled[index];
      receipts[roleId] = boundaryById(
        completed,
        seeds[index].boundaryId,
      ).physicalReceipt;
    }
    return Object.freeze({
      baseline,
      invocationId: options.invocationId,
      operations: Object.freeze(operations),
      receipts: Object.freeze(receipts),
      ...(boundaryById(completed, seeds[0].boundaryId).check === undefined
        ? {}
        : { check: boundaryById(completed, seeds[0].boundaryId).check }),
      effectLedger: completed,
    });
  } catch (error) {
    if (!effectPossible) {
      await releaseRepositoryClaim(claim, error);
    } else {
      quarantineProcessClaim(claim, recovery);
    }
    throw error;
  }
}

export async function recoverIncompleteRepositoryEffects({
  catalog,
  capabilities,
} = {}) {
  const entries = detachedSchema3CatalogEntries(catalog);
  if (entries.length === 0) return emptyPlaybookEffectLedger();
  const first = capabilities[entries[0].playbookId];
  if (first === undefined) {
    throw new Error('repository recovery has no current-host capability');
  }
  const coordinator = createRepositoryEffectCoordinator();
  let ledger = first.effectLedger.snapshot();
  for (const capability of Object.values(capabilities)) {
    const entry = processClaims.get(
      processClaimKey(capability.authority.canonicalWorktree),
    );
    let recovery = entry?.recovery;
    if (
      entry?.state !== 'quarantined' ||
      recovery?.sessionId !== capability.authority.sessionId ||
      recovery.playbookId !== capability.authority.playbookId
    ) {
      continue;
    }
    if (recovery.logicalOperationReplacement !== undefined) {
      const replacement = recovery.logicalOperationReplacement;
      const current = ledger.logicalOperations.find(
        (operation) => operation.operationId === replacement.operationId,
      );
      const commandReplacement = recovery.commands?.[0]?.replacements?.[0];
      const claim = await acquireRecoveryClaim(
        coordinator,
        capability.authority.canonicalWorktree,
        recovery,
      );
      try {
        if (!isDeepStrictEqual(current, replacement.next)) {
          if (
            commandReplacement === undefined ||
            !isDeepStrictEqual(current, commandReplacement.expected)
          ) {
            throw new Error(
              'deferred repository recovery does not match the durable logical operation',
            );
          }
          ledger = await capability.effectLedger.writeAhead(recovery.commands);
          if (
            !isDeepStrictEqual(
              logicalOperationById(ledger, replacement.operationId),
              replacement.next,
            )
          ) {
            throw new Error(
              'deferred repository recovery did not publish its logical operation replacement',
            );
          }
        }
        await releaseRepositoryClaim(claim);
      } catch (error) {
        quarantineProcessClaim(claim, recovery);
        throw error;
      }
      continue;
    }
    const savedBoundaries = recovery.boundaryIds.map((boundaryId) =>
      ledger.boundaries.find((boundary) => boundary.boundaryId === boundaryId),
    );
    if (
      recovery.startCommands !== undefined &&
      savedBoundaries.some((boundary) => boundary === undefined)
    ) {
      const claim = await acquireRecoveryClaim(
        coordinator,
        capability.authority.canonicalWorktree,
        recovery,
      );
      try {
        ledger = await capability.effectLedger.writeAhead(
          recovery.startCommands,
        );
        for (const boundaryId of recovery.boundaryIds) {
          boundaryById(ledger, boundaryId);
        }
        quarantineProcessClaim(claim, recovery);
      } catch (error) {
        quarantineProcessClaim(claim, recovery);
        throw error;
      }
    }
    if (recovery.commands === undefined && recovery.operationStarted === true) {
      throw new Error(
        'live post-operation repository claim has no exact completion batch; process death is required before reconstruction',
      );
    }
    if (recovery.commands !== undefined) {
      const claim = await acquireRecoveryClaim(
        coordinator,
        capability.authority.canonicalWorktree,
        recovery,
      );
      try {
        if (recovery.commandsAcknowledged !== true) {
          ledger = await capability.effectLedger.writeAhead(recovery.commands);
          assertEffectCommandBatchResult(ledger, recovery.commands);
          recovery = { ...recovery, commandsAcknowledged: true };
        } else {
          assertEffectCommandBatchResult(ledger, recovery.commands);
        }
        await releaseRepositoryClaim(claim);
      } catch (error) {
        quarantineProcessClaim(claim, recovery);
        throw error;
      }
      continue;
    }
    const currentBoundaries = recovery.boundaryIds.map((boundaryId) =>
      ledger.boundaries.find((boundary) => boundary.boundaryId === boundaryId),
    );
    if (
      currentBoundaries.every(
        (boundary) => boundary?.physicalReceipt !== undefined,
      )
    ) {
      const claim = await acquireRecoveryClaim(
        coordinator,
        capability.authority.canonicalWorktree,
        recovery,
      );
      try {
        await releaseRepositoryClaim(claim);
      } catch (error) {
        quarantineProcessClaim(claim, recovery);
        throw error;
      }
    }
  }
  ledger = first.effectLedger.snapshot();
  for (let index = 0; index < ledger.boundaries.length; index += 1) {
    const saved = ledger.boundaries[index];
    if (saved.physicalReceipt !== undefined) continue;
    const capability = capabilities[saved.playbookId];
    if (capability === undefined) {
      throw new Error(
        `effect ledger names unavailable playbook ${JSON.stringify(saved.playbookId)}`,
      );
    }
    const cohort = incompleteRecoveryCohort(
      ledger.boundaries,
      index,
      capability.authority.concurrentRoleSets,
    );
    let recovery = {
      sessionId: capability.authority.sessionId,
      playbookId: capability.authority.playbookId,
      boundaryIds: cohort.map((boundary) => boundary.boundaryId),
    };
    if (
      !isDeepStrictEqual(
        saved.canonicalWorktree,
        capability.authority.canonicalWorktree,
      )
    ) {
      throw new Error(
        'effect ledger canonical worktree does not match current host authority',
      );
    }
    const claim = await acquireRecoveryClaim(
      coordinator,
      capability.authority.canonicalWorktree,
      recovery,
    );
    try {
      if (!isDeepStrictEqual(claim.identity, saved.canonicalWorktree)) {
        throw new Error(
          'effect ledger canonical worktree changed before recovery',
        );
      }
      const pending = processClaimRecovery(claim);
      if (pending !== undefined) {
        if (!sameProcessRecovery(pending, recovery)) {
          throw new Error(
            'repository recovery batch does not match the incomplete boundaries',
          );
        }
        recovery = pending;
      }
      if (recovery.commands === undefined && recovery.operationStarted === true) {
        throw new Error(
          'live post-operation repository claim has no exact completion batch; process death is required before reconstruction',
        );
      }
      if (recovery.commands === undefined) {
        const effectReceipt = await claim.capture(saved.baseline, {
          allowedDispositions:
            cohort.length > 1 ? ['unchanged'] : saved.dispositions,
          ...(cohort.length > 1 ? { cohort: true } : {}),
        });
        // DR-115: recovery records no check, but a later boundary of a
        // logical operation still records its call's receipt.
        const owningOperation =
          saved.logicalOperationId === undefined
            ? undefined
            : ledger.logicalOperations.find(
                (operation) =>
                  operation.operationId === saved.logicalOperationId,
              );
        const callReceipt =
          owningOperation === undefined ||
          owningOperation.boundaryIds[0] === saved.boundaryId
            ? undefined
            : snapshotJsonValue(
                await cumulativeLogicalReceipt(
                  ledger,
                  owningOperation,
                  saved.boundaryId,
                  effectReceipt,
                  saved.dispositions,
                ),
                'repository recovery call receipt',
              );
        recovery = {
          ...recovery,
          commands: [
            {
              kind: 'replace-boundaries',
              replacements: cohort.map((boundary) => ({
                expected: boundary,
                next: completedBoundary(boundary, effectReceipt, {
                  callReceipt,
                }),
              })),
            },
          ],
        };
      }
      ledger = await capability.effectLedger.writeAhead(recovery.commands);
      for (const boundaryId of recovery.boundaryIds) {
        if (boundaryById(ledger, boundaryId).physicalReceipt === undefined) {
          throw new Error(
            `repository recovery did not complete boundary ${JSON.stringify(boundaryId)}`,
          );
        }
      }
      await releaseRepositoryClaim(claim);
      index += cohort.length - 1;
    } catch (error) {
      // This boundary was already durably started. Capture or persistence
      // failure leaves the claim active for authoritative or dead-owner
      // recovery.
      quarantineProcessClaim(claim, recovery);
      throw error;
    }
  }
  return ledger;
}

function incompleteRecoveryCohort(
  boundaries,
  startIndex,
  concurrentRoleSets,
) {
  const first = boundaries[startIndex];
  if (first.cohortId === undefined) return [first];
  const commonKeys = [
    'attemptId',
    'attemptNumber',
    'playbookId',
    'runtimeSessionId',
    'turnId',
    'canonicalWorktree',
    'baseline',
  ];
  const candidates = [];
  for (const boundary of boundaries.slice(startIndex)) {
    if (boundary.cohortId !== first.cohortId) break;
    candidates.push(boundary);
  }
  if (
    candidates.length < 2 ||
    candidates.some(
      (boundary) =>
        boundary.physicalReceipt !== undefined ||
        !boundary.dispositions.every((value) => value === 'unchanged') ||
        !commonKeys.every((key) =>
          isDeepStrictEqual(boundary[key], first[key]),
        ),
    ) ||
    !concurrentRoleSets.some((roles) =>
      sameOrderedSet(
        roles,
        candidates.map((boundary) => boundary.roleId),
      ),
    )
  ) {
    throw new Error(
      `effect ledger cohort ${JSON.stringify(first.cohortId)} does not match current host authority`,
    );
  }
  return candidates;
}

// PBCLI-20/49: assemble live schema-3 facilities only after the caller owns
// the durable Captain session and has selected its compatible working
// directory.
export async function createRepositoryEffectCapabilities({
  cwd,
  catalog,
  sessionId,
  sessionLease,
  createWriteAhead,
} = {}) {
  const schema3Entries = detachedSchema3CatalogEntries(catalog);

  if (typeof cwd !== 'string' || cwd.length === 0) {
    throw new TypeError(
      'schema-3 repository capability working directory must be nonempty',
    );
  }
  if (
    typeof sessionId !== 'string' ||
    !UUID_PATTERN.test(sessionId) ||
    !isPlainObject(sessionLease) ||
    typeof sessionLease.sessionId !== 'string' ||
    !UUID_PATTERN.test(sessionLease.sessionId) ||
    typeof sessionLease.ownerToken !== 'string' ||
    !UUID_PATTERN.test(sessionLease.ownerToken) ||
    typeof sessionLease.assertOwner !== 'function'
  ) {
    throw new TypeError(
      'schema-3 repository capability requires an active lease for its logical Captain session',
    );
  }
  if (sessionLease.sessionId !== sessionId) {
    throw new TypeError(
      'schema-3 Captain host lease authority does not match its logical session',
    );
  }
  if (typeof createWriteAhead !== 'function') {
    throw new TypeError(
      'schema-3 repository capability requires an effect-ledger write-ahead factory',
    );
  }

  await sessionLease.assertOwner();
  const createdWriteAhead = await createWriteAhead(sessionLease);
  const ledgerService = assertEffectLedgerService(createdWriteAhead);
  // The governed worktree is bound afresh from `cwd` at every governed call
  // and observation, so a working directory that is not a repository yet is
  // governed from launch as its own prospective root. Initializing that
  // root during repository entry preserves its identity.
  const resolveIdentity = async () => (await resolveGovernedWorktree(cwd)).identity;
  const identity = await resolveIdentity();
  await sessionLease.assertOwner();
  const coordinator = createRepositoryEffectCoordinator();
  const prepareEntry = async (mode, signal) => {
    await sessionLease.assertOwner();
    return prepareRepositoryEntry({ cwd, mode, signal });
  };

  const capabilities = schema3Entries.map(
    ({ playbookId, requiredRoleIds, concurrentRoleSets }) => {
      const authorityNaming = (canonicalWorktree) =>
        deepFreeze({
          playbookId,
          artifactSchema: 3,
          cwd,
          sessionId,
          leaseOwnerToken: sessionLease.ownerToken,
          canonicalWorktree,
          requiredRoleIds,
          concurrentRoleSets,
        });
      const authority = authorityNaming(identity);
      const host = Object.freeze({
        resolveIdentity,
        authorityFor: (canonicalWorktree) =>
          isDeepStrictEqual(canonicalWorktree, identity)
            ? authority
            : authorityNaming(canonicalWorktree),
      });
      const observe = async (options = {}) => {
        rejectBoundRepositoryOverride(options, 'observe', ['cwd']);
        return observeGovernedWorktree(await resolveGovernedWorktree(cwd), options);
      };
      const acquire = async (options = {}) => {
        rejectBoundRepositoryOverride(options, 'acquire', ['cwd']);
        return coordinator.acquire(cwd, options);
      };
      const runExclusive = async (options) => {
        return runDurableExclusive({
          coordinator,
          host,
          ledgerService,
          options,
        });
      };
      const runCohort = async (options) => {
        return runDurableCohort({
          coordinator,
          host,
          concurrentRoleSets,
          ledgerService,
          options,
        });
      };
      const runDeferred = async (options) => {
        return runDurableDeferred({
          coordinator,
          host,
          ledgerService,
          options,
        });
      };
      return [
        playbookId,
        deepFreeze({
          authority,
          repository: {
            identity,
            prepareEntry,
            observe,
            acquire,
            runExclusive,
            runCohort,
            runDeferred,
          },
          effectLedger: {
            snapshot: () => ledgerService.snapshot(),
            writeAhead: async (commands) =>
              ledgerService.writeAhead(authority, commands),
          },
        }),
      ];
    },
  );
  const result = Object.freeze(Object.fromEntries(capabilities));
  capabilityLedgerServices.set(result, ledgerService);
  return result;
}

export async function refreshRepositoryEffectCapabilities(capabilities) {
  const ledgerService = capabilityLedgerServices.get(capabilities);
  if (ledgerService === undefined) {
    if (Object.keys(capabilities).length === 0) {
      return emptyPlaybookEffectLedger();
    }
    throw new Error(
      'repository capabilities do not belong to the current host',
    );
  }
  return ledgerService.refresh();
}

const WORKTREE_HOST_CAPABILITY_OPTION_KEYS = new Set([
  'cwd',
  'playbookId',
  'requiredRoleIds',
  'concurrentRoleSets',
  'effectLedger',
]);

function assertWorktreeSeedLedger(seed, playbookId, identity) {
  const ledger = assertPlaybookEffectLedger(
    seed,
    'worktree host capability effect ledger seed',
  );
  for (const boundary of ledger.boundaries) {
    if (
      boundary.playbookId !== playbookId ||
      !isDeepStrictEqual(boundary.canonicalWorktree, identity)
    ) {
      throw new TypeError(
        'worktree host capability effect ledger seed names another playbook or worktree',
      );
    }
  }
  for (const operation of ledger.logicalOperations) {
    if (operation.playbookId !== playbookId) {
      throw new TypeError(
        'worktree host capability effect ledger seed names another playbook',
      );
    }
  }
  return ledger;
}

// The host-owned in-memory ledger behind a worktree host capability. Every
// write applies the exact command semantics the durable Captain record
// applies; each construction is one attempt over its seed.
function createMemoryEffectLedgerService(seed) {
  let mirror = seed;
  const attempt = Object.freeze({
    attemptId: randomUUID(),
    attemptNumber:
      seed.boundaries.reduce(
        (highest, boundary) => Math.max(highest, boundary.attemptNumber),
        0,
      ) + 1,
  });
  return Object.freeze({
    snapshot: () => mirror,
    async writeAhead(authority, commands) {
      mirror = applyEffectLedgerCommands(mirror, authority, attempt, commands);
      return mirror;
    },
  });
}

async function assertExistingDirectory(cwd, label) {
  try {
    if ((await lstat(await realpath(cwd))).isDirectory()) return;
  } catch (error) {
    throw new Error(`${label} ${JSON.stringify(cwd)} is not an existing directory`, {
      cause: error,
    });
  }
  throw new Error(`${label} ${JSON.stringify(cwd)} is not an existing directory`);
}

// DR-046: the lease-free worktree capability an embedding host constructs
// through `@sublang/playbook/host-capabilities`. It runs the same claim,
// observation, receipt, completion, and deferred-operation path as the
// Captain-hosted capability above, over one host-owned in-memory ledger, and
// binds its worktree the same lazy way: `cwd` need not be a repository yet,
// and every governed call and observation re-resolves the governed worktree
// of `cwd`, so a `git init` there — inside a governed call or between calls —
// is observed rather than hidden behind a stale identity.
export async function createWorktreeHostCapabilities(options = {}) {
  if (!isPlainObject(options)) {
    throw new TypeError('worktree host capability options must be an object');
  }
  for (const key of Object.keys(options)) {
    if (!WORKTREE_HOST_CAPABILITY_OPTION_KEYS.has(key)) {
      throw new TypeError(
        `worktree host capability option ${JSON.stringify(key)} is not supported`,
      );
    }
  }
  const {
    cwd,
    playbookId,
    requiredRoleIds,
    concurrentRoleSets = [],
    effectLedger: seed = emptyPlaybookEffectLedger(),
  } = options;
  if (typeof cwd !== 'string' || cwd.length === 0) {
    throw new TypeError(
      'worktree host capability working directory must be nonempty',
    );
  }
  if (typeof playbookId !== 'string' || playbookId.length === 0) {
    throw new TypeError('worktree host capability playbookId must be nonempty');
  }
  const [entry] = detachedSchema3CatalogEntries({
    [playbookId]: {
      id: playbookId,
      artifactSchema: 3,
      requiredRoleIds,
      concurrentRoleSets,
    },
  });
  await assertExistingDirectory(cwd, 'worktree host capability working directory');
  const resolveIdentity = async () => (await resolveGovernedWorktree(cwd)).identity;
  const identity = await resolveIdentity();
  const ledgerService = assertEffectLedgerService(
    createMemoryEffectLedgerService(
      assertWorktreeSeedLedger(seed, playbookId, identity),
    ),
  );
  const coordinator = createRepositoryEffectCoordinator();
  const authorityFor = (canonicalWorktree) =>
    deepFreeze({
      playbookId,
      artifactSchema: 3,
      cwd,
      canonicalWorktree,
      requiredRoleIds: entry.requiredRoleIds,
      concurrentRoleSets: entry.concurrentRoleSets,
    });
  const host = Object.freeze({ resolveIdentity, authorityFor });
  return deepFreeze({
    repository: {
      identity,
      prepareEntry: (mode, signal) => prepareRepositoryEntry({ cwd, mode, signal }),
      observe: async (observationOptions = {}) => {
        rejectBoundRepositoryOverride(observationOptions, 'observe', ['cwd']);
        return observeGovernedWorktree(
          await resolveGovernedWorktree(cwd),
          observationOptions,
        );
      },
      acquire: (options = {}) => coordinator.acquire(cwd, options),
      runExclusive: (runOptions) =>
        runDurableExclusive({
          coordinator,
          host,
          ledgerService,
          options: runOptions,
        }),
      runDeferred: (runOptions) =>
        runDurableDeferred({
          coordinator,
          host,
          ledgerService,
          options: runOptions,
        }),
    },
    effectLedger: {
      snapshot: () => ledgerService.snapshot(),
      writeAhead: async (commands) =>
        ledgerService.writeAhead(authorityFor(await resolveIdentity()), commands),
    },
  });
}

// DR-046: the capability for a host that runs no governed player state. Every
// repository operation and effect-ledger write rejects, and the ledger stays
// the canonical empty ledger.
export function createFailClosedHostCapabilities() {
  const rejectRepository = () =>
    Promise.reject(
      new Error(
        'fail-closed host capabilities run no governed repository operation',
      ),
    );
  const rejectWrite = () =>
    Promise.reject(
      new Error('fail-closed host capabilities accept no effect-ledger write'),
    );
  return deepFreeze({
    repository: {
      prepareEntry: rejectRepository,
      runExclusive: rejectRepository,
      runDeferred: rejectRepository,
    },
    effectLedger: {
      snapshot: () => emptyPlaybookEffectLedger(),
      writeAhead: rejectWrite,
    },
  });
}

export const _internal = Object.freeze({
  claimRootName: CLAIM_ROOT_NAME,
  entryPaths,
  entryClaimDirectory,
  entryScopeBranch,
  acquireEntryAdmission,
});
